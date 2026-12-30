import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ENGINE_DIR, FIXTURES, delegating, freeze, freezePatch, git, gitScratch, readDashboard, readState, scratch, started, verb, walkTo, write } from '../helpers.mjs';

// Two commands on one run never lose each other's entries: every write of the
// state takes the run's lock. The commands of a race are processes of their
// own, since the suite's warm engine shares this process's id.

const LIB = name => pathToFileURL(path.join(ENGINE_DIR, 'scripts/lib', name)).href;
const { assertHeld, lockTrouble, withStateLock } = await import(LIB('state-lock.mjs'));
const { writeState } = await import(LIB('state.mjs'));
const { replaceFile } = await import(LIB('../../../../lib/canonical.mjs'));

const OPTIONAL = path.join(FIXTURES, 'definitions/optional-step.yml');
const DEVELOPMENT = path.join(ENGINE_DIR, 'workflows/development.yml');
const GATE = 'specification-approval';
const WINDOWS = process.platform === 'win32';
/** Root may write anywhere, so a read-only folder stops nothing there. */
const NO_MODES = WINDOWS || process.getuid?.() === 0;

const displayOf = run => path.join(run.dir, 'display');
const lockOf = run => path.join(displayOf(run), 'state.lock');
/** What is left of any lock or claim in the run's display folder. */
const leftovers = run => fs.readdirSync(displayOf(run)).filter(name => name.startsWith('state.lock'));
const bytes = run => fs.readFileSync(run.state);
const send = (run, patch, { env = {}, flags = [] } = {}) => started(['write-state', `--state=${run.state}`, ...flags], patch, env);
const QUICK = { MAISTER_STATE_WAIT_MS: '300' };

let own = null;

/** The lock this process makes, read once off one that is held. */
function ownLock(run) {
  own ??= withStateLock(run.state, () => JSON.parse(fs.readFileSync(lockOf(run), 'utf8')));
  return own;
}

/** A lock left on `run`, `more` over the one this process would make, last touched `age` ms ago. */
function leave(run, more, { age = 0 } = {}) {
  const lock = { ...ownLock(run), token: crypto.randomBytes(8).toString('hex'), ...more };
  fs.writeFileSync(lockOf(run), `${JSON.stringify(lock)}\n`);
  touched(run, age);
  return lock;
}

function touched(run, age) {
  const at = new Date(Date.now() - age);
  fs.utimesSync(lockOf(run), at, at);
}

/** The id of a process that has ended. */
const gonePid = () => spawnSync(process.execPath, ['-e', '']).pid;

function frozen(t, options = {}) {
  const run = scratch(t);
  freeze(run, options);
  return run;
}

const MINUTE = 60_000;
const YEAR = 365 * 24 * 60 * MINUTE;

// ---------------------------------------------------------------------------
// two writes at once
// ---------------------------------------------------------------------------

test('writes sent at the same moment are all in the state, the dashboard and the clock with them', async t => {
  const run = frozen(t);
  const ids = Object.keys(readState(run).workflow.nodes).slice(0, 8);
  const results = await Promise.all(ids.map(id => send(run, { node_summaries: { [id]: { summary: `Said by ${id}.` } } })));
  for (const { code, stderr } of results) assert.equal(code, 0, stderr);
  const { node_summaries: held } = readState(run);
  assert.deepEqual(ids.filter(id => held[id]?.summary !== `Said by ${id}.`), []);
  assert.deepEqual(leftovers(run), []);
  // The last page drawn is of the last state written.
  const drawn = fs.readFileSync(path.join(run.dir, 'dashboard-data.js'), 'utf8');
  for (const id of ids) assert.ok(drawn.includes(`Said by ${id}.`), id);
  assert.ok(readDashboard(run));
});

test('groups of a wave that return at the same moment are all marked, logged and recorded', async t => {
  const run = frozen(t);
  const dir = path.join(run.dir, 'implementation');
  fs.mkdirSync(dir, { recursive: true });
  const plan = path.join(dir, 'implementation-plan.md');
  const groups = [1, 2, 3, 4, 5];
  fs.writeFileSync(plan, `# Implementation Plan\n\n${groups.map(id => `### Task Group ${id}: Part ${id}\n\n- [ ] ${id}.1 Build it\n`).join('\n')}`);
  fs.writeFileSync(path.join(dir, 'work-log.md'), '# Work Log\n');
  const wave = verb(['wave-start', `--plan=${plan}`, '--wave=1', '--groups=1,2,3,4,5']);
  assert.equal(wave.code, 0, wave.stderr);
  // Through the module, since the verb reads its entry from one fixed file.
  const script = `import(${JSON.stringify(LIB('plan-progress.mjs'))}).then(({ groupDone }) => { const r = groupDone({ plan: process.argv[1], groups: [process.argv[2]], entry: 'Built part ' + process.argv[2] }); if (!r.ok) { console.error(JSON.stringify(r.errors)); process.exit(1); } })`;
  const codes = await Promise.all(groups.map(id => new Promise(resolve => {
    const child = spawn(process.execPath, ['-e', script, plan, String(id)], { stdio: ['ignore', 'ignore', 'inherit'] });
    child.on('close', resolve);
  })));
  assert.deepEqual(codes, groups.map(() => 0));
  const marked = fs.readFileSync(plan, 'utf8');
  const log = fs.readFileSync(path.join(dir, 'work-log.md'), 'utf8');
  for (const id of groups) {
    assert.ok(marked.includes(`- [x] ${id}.1`), `the plan marks Group ${id}`);
    assert.ok(log.includes(`Built part ${id}`), `the log has Group ${id}`);
  }
});

test('a revise keeps what another command writes at that moment', async t => {
  for (let round = 0; round < 3; round += 1) {
    const run = frozen(t, { definition: OPTIONAL });
    write(run, { nodes: { specification: { status: 'completed' } }, node_summaries: { specification: { summary: 'Written.' } } });
    const [revised, ...others] = await Promise.all([
      started(['gate-revise', `--state=${run.state}`, `--node=${GATE}`, '--option=revise-specification'], { note: 'Name the limits.' }),
      send(run, { node_summaries: { specification: { headline: 'Kept headline.' } } }), send(run, { context: { kept: 'yes' } }),
    ]);
    assert.equal(revised.code, 0, revised.stderr);
    for (const { code, stderr } of others) assert.equal(code, 0, stderr);
    const state = readState(run);
    assert.equal(state.node_summaries.specification.headline, 'Kept headline.');
    assert.equal(state.node_summaries[GATE].decisions.filter(item => item.option === 'revise-specification').length, 1);
  }
});

// ---------------------------------------------------------------------------
// a lock that is held, and one that was left
// ---------------------------------------------------------------------------

test('a write waits for a live command, then refuses with its own code, the state as it was and the patch kept', async t => {
  const run = frozen(t);
  // This process lives; the lock is years old by its stamp, or stamped in the future.
  for (const age of [0, 5 * YEAR, -5 * YEAR]) {
    leave(run, {}, { age });
    const before = bytes(run);
    const patchFile = path.join(run.dir, '.state-patch.json');
    fs.writeFileSync(patchFile, JSON.stringify({ context: { a: 1 } }));
    const result = await started(['write-state', `--state=${run.state}`, `--patch-file=${patchFile}`], undefined, QUICK);
    assert.equal(result.code, 1);
    assert.equal(result.stderr.split('\n')[0], `state-locked: another command (process ${process.pid}) has been writing this run's state, and it did not finish within 1 seconds. `
      + `Nothing was written. Run the same command again. If it is refused again and process ${process.pid} is no maister command, delete ${lockOf(run)} and run it once more`);
    assert.deepEqual(bytes(run), before);
    assert.ok(fs.existsSync(patchFile), 'the patch file stays');
    assert.deepEqual(leftovers(run), ['state.lock']);
  }
  fs.rmSync(lockOf(run));
  assert.equal((await send(run, { context: { a: 1 } })).code, 0);
});

test('a write goes on as soon as the other command is done', async t => {
  const run = frozen(t);
  leave(run, {});
  const waiting = send(run, { node_summaries: { specification: { summary: 'Waited.' } } });
  await new Promise(resolve => { setTimeout(resolve, 400); });
  assert.notEqual(readState(run).node_summaries?.specification?.summary, 'Waited.');
  fs.rmSync(lockOf(run));
  const { code, stderr } = await waiting;
  assert.equal(code, 0, stderr);
  assert.equal(readState(run).node_summaries.specification.summary, 'Waited.');
});

test('a lock whose process is gone is taken at once, by one of the writes that find it', async t => {
  const run = frozen(t);
  const ids = Object.keys(readState(run).workflow.nodes).slice(0, 6);
  leave(run, { pid: gonePid() });
  const results = await Promise.all(ids.map(id => send(run, { node_summaries: { [id]: { summary: `Said by ${id}.` } } })));
  for (const { code, stderr } of results) assert.equal(code, 0, stderr);
  assert.deepEqual(ids.filter(id => readState(run).node_summaries[id]?.summary !== `Said by ${id}.`), []);
  assert.deepEqual(leftovers(run), []);
});

test('a write lands while another process has the state open to read it', async t => {
  const run = frozen(t);
  const reader = spawn(process.execPath, ['-e', 'const fd = require("fs").openSync(process.argv[1], "r"); console.log("open"); setTimeout(() => require("fs").closeSync(fd), 400)', run.state]);
  t.after(() => reader.kill());
  await new Promise(resolve => reader.stdout.once('data', resolve));
  const { code, stderr } = await send(run, { node_summaries: { specification: { summary: 'Written meanwhile.' } } });
  assert.equal(code, 0, stderr);
  assert.equal(readState(run).node_summaries.specification.summary, 'Written meanwhile.');
});

test('a rename Windows refuses for a moment is tried again; one refused for good, or anywhere else, is not hidden', () => {
  const refusing = (times, code) => {
    const calls = [];
    return { calls, rename: (...paths) => { calls.push(paths); if (calls.length <= times) throw Object.assign(new Error(code), { code }); } };
  };
  for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
    const twice = refusing(2, code);
    replaceFile('a.tmp', 'a', { platform: 'win32', rename: twice.rename });
    assert.deepEqual(twice.calls, [['a.tmp', 'a'], ['a.tmp', 'a'], ['a.tmp', 'a']]);
    const always = refusing(Infinity, code);
    assert.throws(() => replaceFile('a.tmp', 'a', { platform: 'win32', rename: always.rename, wait: 60 }), { code });
    assert.ok(always.calls.length > 1);
  }
  for (const [platform, code] of [['win32', 'ENOENT'], ['linux', 'EPERM'], ['darwin', 'EACCES']]) {
    const once = refusing(1, code);
    assert.throws(() => replaceFile('a.tmp', 'a', { platform, rename: once.rename }), { code });
    assert.equal(once.calls.length, 1, `${platform} ${code}`);
  }
});

test('a claim left by a process that died while it took a dead lock is taken too', async t => {
  const run = frozen(t);
  const lock = leave(run, { pid: gonePid() });
  fs.writeFileSync(`${lockOf(run)}.${lock.token}`, `${JSON.stringify({ ...lock, pid: gonePid(), token: crypto.randomBytes(8).toString('hex') })}\n`);
  const { code, stderr } = await send(run, { context: { a: 1 } }, { env: QUICK });
  assert.equal(code, 0, stderr);
  assert.deepEqual(leftovers(run), []);
});

test('only a lower uptime tells a restart: the process id may be another\'s by now', async t => {
  const run = frozen(t);
  // Made on this machine when it had been up for longer than it is now.
  leave(run, { uptime: Math.floor(os.uptime()) + 3600 });
  assert.equal((await send(run, { context: { a: 1 } }, { env: QUICK })).code, 0);
  // Up for as long, or longer since: a live process's, whatever the clock says of the file.
  for (const uptime of [Math.floor(os.uptime()) + 1, Math.floor(os.uptime()), 0]) {
    for (const age of [0, YEAR, -YEAR]) {
      leave(run, { uptime }, { age });
      const result = await send(run, { context: { a: 2 } }, { env: QUICK });
      assert.match(result.stderr, /^state-locked: /, JSON.stringify({ uptime, age }));
    }
  }
});

test('where a sandbox refuses to tell the uptime, a write lands, and a lock is known by its process and its age', async t => {
  const run = frozen(t);
  const refuses = path.join(run.dir, 'no-uptime.mjs');
  fs.writeFileSync(refuses, "import os from 'node:os';\nos.uptime = () => { throw Object.assign(new Error('uv_uptime returned EPERM'), { code: 'ERR_SYSTEM_ERROR' }); };\n");
  const env = { ...QUICK, NODE_OPTIONS: `--import=${pathToFileURL(refuses).href}` };
  const patch = { orchestrator: { options: { sandboxed: true } } };
  const landed = await send(run, patch, { env });
  assert.equal(landed.code, 0, landed.stderr);
  assert.deepEqual(leftovers(run), []);
  // Its own kind of lock, and one of a command that could tell.
  for (const uptime of [null, Math.floor(os.uptime()) + 3600]) {
    leave(run, { uptime });
    assert.match((await send(run, patch, { env })).stderr, /^state-locked: /, `${uptime}, live`);
    leave(run, { uptime }, { age: 11 * MINUTE });
    assert.equal((await send(run, patch, { env })).code, 0, `${uptime}, old`);
    leave(run, { uptime, pid: gonePid() });
    assert.equal((await send(run, patch, { env })).code, 0, `${uptime}, gone`);
  }
  // And read by a command outside the sandbox.
  leave(run, { uptime: null });
  assert.match((await send(run, patch, { env: QUICK })).stderr, /^state-locked: /);
  leave(run, { uptime: null }, { age: 11 * MINUTE });
  assert.equal((await send(run, patch, { env: QUICK })).code, 0);
});

test('a lock of another machine, or one that says nothing, is taken only by its age', async t => {
  const run = frozen(t);
  for (const [text, words] of [[null, /^state-locked: a command on another machine or in a container has been/], ['', /^state-locked: another command has been/]]) {
    for (const age of [0, 9 * MINUTE]) {
      leave(run, { machine: '0123456789abcdef', pid: gonePid() });
      if (text !== null) fs.writeFileSync(lockOf(run), text);
      touched(run, age);
      const refused = await send(run, { context: { a: 1 } }, { env: QUICK });
      assert.match(refused.stderr, words);
      assert.match(refused.stderr, /and no other command works on this run, delete /);
    }
    touched(run, 11 * MINUTE);
    const { code, stderr } = await send(run, { context: { a: 1 } }, { env: QUICK });
    assert.equal(code, 0, stderr);
    assert.deepEqual(leftovers(run), []);
  }
});

test('a write whose lock another command took over writes nothing', t => {
  const run = frozen(t);
  const before = bytes(run);
  let other;
  const result = withStateLock(run.state, () => {
    const lock = JSON.parse(fs.readFileSync(lockOf(run), 'utf8'));
    other = `${JSON.stringify({ ...lock, token: '00112233445566ff' })}\n`;
    fs.writeFileSync(lockOf(run), other);
    assert.throws(() => assertHeld(run.state), { code: 'state-locked' });
    return writeState({ state: run.state, patch: { context: { a: 1 } } });
  });
  assert.equal(result.ok, false);
  assert.equal(result.errors[0].code, 'state-locked');
  assert.deepEqual(bytes(run), before);
  assert.equal(fs.readFileSync(lockOf(run), 'utf8'), other, 'the other command keeps its lock');
});

// ---------------------------------------------------------------------------
// a verb that calls another, and what a call leaves
// ---------------------------------------------------------------------------

test('a process that holds the lock does not wait for itself, and lets go of it once', t => {
  const run = frozen(t);
  const inside = withStateLock(run.state, () => {
    const result = writeState({ state: run.state, patch: { context: { a: 1 } } });
    assert.ok(fs.existsSync(lockOf(run)), 'still held after the inner write');
    return result;
  });
  assert.equal(inside.ok, true);
  assert.deepEqual(leftovers(run), []);
  assert.throws(() => withStateLock(run.state, () => { throw new Error('broken'); }), /broken/);
  assert.deepEqual(leftovers(run), [], 'a throw lets go too');
  assert.equal(writeState({ state: run.state, patch: { unknown_key: 1 } }).ok, false);
  assert.deepEqual(leftovers(run), [], 'and a refusal');
});

test('a refused first write leaves no folder where there was none', t => {
  const run = scratch(t);
  const state = path.join(run.dir, 'deeper/still/orchestrator-state.yml');
  assert.equal(writeState({ state, patch: { nodes: { a: { status: 'running' } } } }).ok, false);
  assert.ok(!fs.existsSync(path.join(run.dir, 'deeper')));
  // A folder that was there stays, with nothing added.
  assert.equal(writeState({ state: run.state, patch: { nodes: { a: { status: 'running' } } } }).ok, false);
  assert.deepEqual(fs.readdirSync(run.dir), []);
});

test('a step\'s brief prints whether or not its start can be recorded, and does not wait as long', async t => {
  const run = frozen(t);
  const [first] = Object.keys(readState(run).workflow.nodes);
  leave(run, {});
  const before = bytes(run);
  const from = performance.now();
  const { code, stdout, stderr } = await started(['node-brief', `--state=${run.state}`, `--node=${first}`]);
  const took = performance.now() - from;
  assert.equal(code, 0, stderr);
  assert.match(stdout, /^start: refused — state-locked: /m);
  assert.match(stderr, /^warning: node-brief-start-unrecorded: state-locked$/m);
  assert.ok(took < 10_000, `${took} ms`);
  assert.deepEqual(bytes(run), before);
});

// ---------------------------------------------------------------------------
// where no lock can be made
// ---------------------------------------------------------------------------

test('a write that can make no lock lands as before, with a warning', async t => {
  const run = frozen(t);
  fs.rmSync(displayOf(run), { recursive: true });
  fs.writeFileSync(displayOf(run), 'a file where the folder belongs');
  const { code, stderr } = await send(run, { node_summaries: { specification: { summary: 'Landed.' } } });
  assert.equal(code, 0, stderr);
  assert.equal(readState(run).node_summaries.specification.summary, 'Landed.');
  assert.match(stderr, /^warning: state-unlocked — no lock file could be made in the run's display folder \([^)]+\), so nothing kept a second command from writing at the same moment; this write landed$/m);
});

test('a read-only display folder does not stop a write, and a read-only run is refused as before', { skip: NO_MODES && 'no file modes here' }, async t => {
  const run = frozen(t);
  let landed;
  let refused;
  let before;
  try {
    fs.chmodSync(displayOf(run), 0o555);
    landed = await send(run, { context: { a: 1 } });
    fs.chmodSync(run.dir, 0o555);
    before = bytes(run);
    refused = await send(run, { context: { a: 2 } });
  } finally {
    fs.chmodSync(run.dir, 0o755);
    fs.chmodSync(displayOf(run), 0o755);
  }
  assert.equal(landed.code, 0, landed.stderr);
  assert.match(landed.stderr, /^warning: state-unlocked — .*\(EACCES\)/m);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /^state-unwritable: /);
  assert.deepEqual(bytes(run), before);
});

test('a lock left in a folder that is read-only by now, or a link to nothing in its place, does not stop a write', { skip: NO_MODES && 'no file modes here' }, async t => {
  const run = frozen(t);
  leave(run, { pid: gonePid() });
  let landed;
  try {
    fs.chmodSync(displayOf(run), 0o555);
    landed = await send(run, { context: { a: 1 } }, { env: QUICK });
  } finally {
    fs.chmodSync(displayOf(run), 0o755);
  }
  assert.equal(landed.code, 0, landed.stderr);
  assert.match(landed.stderr, /^warning: state-unlocked — .*\(EACCES\)/m);
  fs.rmSync(lockOf(run));
  fs.symlinkSync(path.join(run.dir, 'nothing-here'), lockOf(run));
  const linked = await send(run, { context: { a: 2 } }, { env: QUICK });
  assert.equal(linked.code, 0, linked.stderr);
  assert.match(linked.stderr, /^warning: state-unlocked — .*\(EEXIST\)/m);
});

// ---------------------------------------------------------------------------
// git
// ---------------------------------------------------------------------------

test('neither a held lock nor one a killed write left ever shows in git', async t => {
  const run = gitScratch(t, { 'a.txt': 'a\n' });
  const { patch } = freezePatch();
  const staged = () => {
    git(run.root, ['add', '-A', '--', run.path]);
    const names = `${git(run.root, ['ls-files'])}\n${git(run.root, ['status', '--porcelain', '--untracked-files=all'])}`;
    assert.match(names, /orchestrator-state\.yml|a\.txt/);
    assert.doesNotMatch(names, /state\.lock|display/);
  };
  // The very first write: the folder's .gitignore is there before the lock is.
  withStateLock(run.state, () => {
    assert.ok(fs.existsSync(lockOf(run)));
    assert.equal(fs.readFileSync(path.join(displayOf(run), '.gitignore'), 'utf8').trim(), '*');
    staged();
    assert.equal(writeState({ state: run.state, patch }).ok, true);
    staged();
  });
  // A process killed while it held the lock, and one killed while it took a dead one.
  const script = `import(${JSON.stringify(LIB('state-lock.mjs'))}).then(({ withStateLock }) => withStateLock(process.argv[1], () => { console.log('held'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000); }))`;
  const child = spawn(process.execPath, ['-e', script, run.state], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise(resolve => { child.stdout.once('data', resolve); });
  staged();
  const ended = new Promise(resolve => { child.on('close', resolve); });
  child.kill('SIGKILL');
  await ended;
  assert.deepEqual(leftovers(run), ['state.lock']);
  fs.copyFileSync(lockOf(run), `${lockOf(run)}.0123456789abcdef`);
  staged();
  assert.equal((await send(run, { context: { a: 1 } }, { env: QUICK })).code, 0);
  assert.ok(!fs.existsSync(lockOf(run)));
});

test('git is never asked under the lock', { skip: WINDOWS && 'the stand-in git is a shell script' }, async t => {
  const run = gitScratch(t, { 'a.txt': 'a\n' });
  const bin = path.join(run.root, '.bin');
  const calls = path.join(run.root, '.calls');
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\nif [ -e '${lockOf(run)}' ]; then echo "HELD $*" >> '${calls}'; else echo "free $*" >> '${calls}'; fi\nexec '${real}' "$@"\n`, { mode: 0o755 });
  const env = { PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  const asked = async (what, promise) => {
    fs.writeFileSync(calls, '');
    const { code, stderr } = await promise();
    assert.equal(code, 0, `${what}: ${stderr}`);
    const seen = fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean);
    assert.ok(seen.length > 0, `${what} asks git`);
    assert.deepEqual(seen.filter(line => line.startsWith('HELD')), [], what);
  };
  const { patch, graph } = freezePatch({ definition: DEVELOPMENT, inputs: { task_description: 'Add a filter' } });
  await asked('the freeze', () => send(run, patch, { env }));
  const before = [];
  for (const node of graph.nodes) {
    if (node.id === 'e2e-verification') break;
    before.push(node.id);
  }
  write(run, delegating({ nodes: Object.fromEntries(before.map(id => [id, { status: 'completed' }])) }, run));
  await asked('an answer with no name', () => send(run, { node_summaries: { 'verification-approval': { decisions: [{ option: 'continue-to-browser-checks' }] } } }, { env }));
  write(run, { nodes: { 'e2e-verification': { status: 'running' } } });
  fs.mkdirSync(path.join(run.dir, 'verification'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, 'verification/e2e-verification-report.md'), '# Report\n\nIt works.\n');
  await asked('the browser checks\' step', () => send(run, { nodes: { 'e2e-verification': { status: 'completed' } }, node_summaries: { 'e2e-verification': { summary: 'Checked.' } } }, { env }));
  assert.ok(fs.existsSync(path.join(run.dir, 'verification/browser-checks.json')));
  await asked('a revise', () => started(['gate-revise', `--state=${run.state}`, '--node=e2e-approval', '--option=revise-browser-checks'], { note: 'Look again.' }, env));
});

test('a brief that records a checkpoint the project config continues asks git nothing under the lock', { skip: WINDOWS && 'the stand-in git is a shell script' }, async t => {
  const run = gitScratch(t, { '.maister/config.yml': 'workflows:\n  config-workflow:\n    auto_continue: [plan-approval]\n' }, { type: 'config-workflow', name: '2026-01-05-config' });
  const bin = path.join(run.root, '.bin');
  const calls = path.join(run.root, '.calls');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\n[ -e '${lockOf(run)}' ] && echo "$*" >> '${calls}'\nexit 1\n`, { mode: 0o755 });
  const { patch } = freezePatch({ definition: path.join(FIXTURES, 'definitions/config-workflow.yml'), inputs: { publish: false } });
  assert.equal((await send(run, patch, { env: { CLAUDE_PROJECT_DIR: run.root } })).code, 0);
  walkTo(run, ['plan-approval']);
  write(run, { node_summaries: { plan: { summary: 'Planned.' } } });
  fs.writeFileSync(calls, '');
  const { code, stdout, stderr } = await started(['node-brief', `--state=${run.state}`, `--node=plan-approval`], undefined, { PATH: `${bin}${path.delimiter}${process.env.PATH}` });
  assert.equal(code, 0, stderr);
  assert.equal(readState(run).workflow.nodes['plan-approval'].status, 'completed', stdout);
  assert.equal(readState(run).node_summaries['plan-approval'].decisions[0].by, 'config');
  assert.equal(fs.readFileSync(calls, 'utf8'), '');
});

// ---------------------------------------------------------------------------
// the digest
// ---------------------------------------------------------------------------

const sha = run => `sha256:${crypto.createHash('sha256').update(bytes(run)).digest('hex')}`;
const digest = run => verb(['state-digest', `--state=${run.state}`]);

test('state-digest prints the digest of the file\'s bytes and writes nothing', t => {
  const run = frozen(t);
  for (const change of [text => text, text => text.replace(/\n/g, '\r\n'), text => `${text}\n`]) {
    fs.writeFileSync(run.state, change(fs.readFileSync(run.state, 'utf8')));
    const before = bytes(run);
    assert.deepEqual(digest(run), { code: 0, stdout: `${sha(run)}\n`, stderr: '' });
    assert.deepEqual(bytes(run), before);
  }
  const gone = verb(['state-digest', `--state=${path.join(run.dir, 'none.yml')}`]);
  assert.equal(gone.code, 1);
  assert.match(gone.stderr, /^state-digest-unreadable: .*none\.yml cannot be read/);
});

test('a write based on the state as it is lands, and one based on an older state is refused with a code of its own', async t => {
  const run = frozen(t);
  const first = digest(run).stdout.trim();
  const patch = { node_summaries: { specification: { summary: 'Based on it.' } } };
  assert.equal(verb(['write-state', `--state=${run.state}`, `--based-on=${first}`], patch).code, 0);
  const before = bytes(run);
  const stale = verb(['write-state', `--state=${run.state}`, `--based-on=${first}`], patch);
  assert.equal(stale.code, 1);
  assert.equal(stale.stderr.split('\n')[0], `state-changed: the run's state has changed since the one this write was based on (${first} then, ${sha(run)} now). `
    + 'Nothing was written. Read the state again, check that the write still holds, and send it with the digest state-digest prints now');
  assert.deepEqual(bytes(run), before);
  // The code at the start of the line is what tells the two refusals apart.
  leave(run, {});
  const locked = await send(run, patch, { env: QUICK, flags: [`--based-on=${sha(run)}`] });
  assert.equal(locked.code, 1);
  assert.deepEqual([stale, locked].map(each => each.stderr.split(':')[0]), ['state-changed', 'state-locked']);
  assert.deepEqual(bytes(run), before);
});

test('of several writes based on one state, one lands', async t => {
  const run = frozen(t);
  const from = sha(run);
  const results = await Promise.all([1, 2, 3, 4].map(n => send(run, { context: { by: n } }, { flags: [`--based-on=${from}`] })));
  assert.equal(results.filter(each => each.code === 0).length, 1);
  assert.equal(results.filter(each => each.stderr.startsWith('state-changed: ')).length, 3);
});

test('a digest of another shape is a usage error, and a missing state has none', t => {
  const run = frozen(t);
  const before = bytes(run);
  for (const wrong of ['1f0c', `sha256:${'A'.repeat(64)}`, `${sha(run)} `]) {
    const result = verb(['write-state', `--state=${run.state}`, `--based-on=${wrong}`], { context: { a: 1 } });
    assert.equal(result.code, 2);
    assert.match(result.stderr, /^usage: --based-on is a digest as state-digest prints it/);
  }
  assert.deepEqual(bytes(run), before);
  const none = verb(['write-state', `--state=${path.join(run.dir, 'none/orchestrator-state.yml')}`, `--based-on=${sha(run)}`], { context: { a: 1 } });
  assert.match(none.stderr, /^state-changed: .*then, no state that can be read now\)/);
  assert.equal(lockTrouble(run.state), null);
});
