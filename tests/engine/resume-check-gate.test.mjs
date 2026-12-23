import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ENGINE, FIXTURES, freeze, run as runScript, scratch, scratchPlugin, sibling, variantRoot, verb, write } from '../helpers.mjs';
import { shellPath } from '../../plugins/maister/lib/shell-path.mjs';
import { refreshIndex } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-index.mjs';

// What `resume-check` tells a session about a waiting gate, and how it finds the
// runs waiting with no state named. A session given no stamped line goes by this
// report, so which answer file can be used is judged here and pinned by running it.

const OPTIONAL = path.join(FIXTURES, 'definitions/optional-step.yml');
const GATE = 'specification-approval';
const ASKED_AT = '2026-01-05T09:00:00Z';
const LATER = '2026-01-05T09:05:00Z';
const EARLIER = '2026-01-05T08:00:00Z';

/** Freeze `run` under a driver and suspend it on its gate, the request file in place. */
function suspended(run, { kind = 'cockpit', title } = {}) {
  freeze(run, { definition: OPTIONAL, orchestrator: { driver: { kind, cwd: '/work' } }, ...(title ? { task: { title } } : {}) });
  write(run, {
    nodes: { specification: { status: 'completed' } },
    node_summaries: { specification: { summary: 'Wrote the specification.' } },
  });
  const gates = path.join(run.dir, 'gates');
  fs.mkdirSync(gates, { recursive: true });
  fs.writeFileSync(path.join(gates, `${GATE}.request.yml`), [
    'version: 1',
    `node: ${GATE}`,
    'kind: approval',
    'question: "Specification complete. Continue?"',
    'multiple: false',
    'options:',
    '  - {id: continue-to-audit, label: "Continue to the audit"}',
    `asked_at: "${ASKED_AT}"`,
    'answer: null',
    '',
  ].join('\n'));
  refreshIndex(run.dir);
  write(run, {
    orchestrator: { gate_pending: { node: GATE, request: `gates/${GATE}.request.yml`, since: ASKED_AT } },
    nodes: { [GATE]: { status: 'suspended' } },
  });
  return run;
}

/** Write an answer file beside the request, as the driver does. */
function answerFile(run, actor, body, node = GATE) {
  const file = path.join(run.dir, 'gates', `${node}.answer.${actor}.yml`);
  fs.writeFileSync(file, body);
  return file;
}

/** An answer block by `actor`, at `at`, choosing `option`. */
const answered = (actor, at = LATER, option = 'continue-to-audit') =>
  `answer:\n  option: ${option}\n  answered_by: ${actor}\n  at: "${at}"\n  via: cockpit\n`;

function check(run, env) {
  const result = verb(['resume-check', `--state=${run.state}`], undefined, env);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  return jsonPart(result.stdout);
}

/** The JSON part of a stdout: a waiting gate adds a blank line and a section, or the line that points at it, after it. */
function jsonPart(stdout) {
  const at = stdout.indexOf('\n\n');
  return JSON.parse(at === -1 ? stdout : stdout.slice(0, at));
}

/** `resume-check` with no state, from `cwd`. */
function find(cwd, env) {
  const result = runScript(ENGINE, ['resume-check'], undefined, env, cwd);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.equal(result.stderr, '');
  return JSON.parse(result.stdout);
}

/** Every file under a directory with its bytes, so "nothing was written" is a comparison. */
function snapshot(dir) {
  const files = {};
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath ?? entry.path, entry.name);
    files[path.relative(dir, file)] = fs.readFileSync(file, 'utf8');
  }
  return files;
}

/** The directory as a child running there names it: the temp folder may be a symlink. */
const real = (run, dir) => path.join(fs.realpathSync(run.root), path.relative(run.root, dir));

test('resume-check gate: a run with no gate pending reports none, and its driver', t => {
  const run = scratch(t);
  freeze(run, { orchestrator: { driver: { kind: 'dispatch', cwd: '/work' } } });
  const report = check(run);
  assert.equal(report.driver_kind, 'dispatch');
  assert.ok(!Object.hasOwn(report, 'gate'));
  const plain = scratch(t, { name: '2026-01-06-plain' });
  freeze(plain);
  assert.equal(check(plain).driver_kind, null);
});

test('resume-check gate: pending with no answer file reads none, every earlier field kept', t => {
  const run = suspended(scratch(t), { title: 'Waiting run' });
  const report = check(run);
  assert.deepEqual(report.gate, {
    node: GATE,
    request: `gates/${GATE}.request.yml`,
    asked_at: ASKED_AT,
    answer_state: 'none',
    answer_files: [],
  });
  assert.equal(report.ok, true);
  assert.equal(report.driver_kind, 'cockpit');
  assert.equal(report.title, 'Waiting run');
  assert.equal(report.task_path, run.dir);
  assert.equal(report.root, run.root);
  assert.ok(Object.hasOwn(report, 'dashboard'));
  assert.equal(report.workflow.name.length > 0, true);
});

test('resume-check gate: one usable file reads one and names the file, its path and what it holds', t => {
  const run = suspended(scratch(t));
  const file = answerFile(run, 'dana', answered('dana'));
  const { gate } = check(run);
  assert.equal(gate.answer_state, 'one');
  assert.deepEqual(gate.answer_files, [{
    file: `${GATE}.answer.dana.yml`,
    path: file,
    usable: true,
    option: 'continue-to-audit',
    answered_by: 'dana',
    at: LATER,
  }]);
});

test('resume-check gate: an answer to open choices carries what it answers, and the two keys beside another option are left out', t => {
  const run = suspended(scratch(t));
  const body = option => answered('dana', LATER, option).replace('  answered_by:', '  picks:\n    choice-a-12345678: way-1\n  ask_first: ["choice-b-12345678"]\n  answered_by:');
  const file = answerFile(run, 'dana', body('choices'));
  assert.deepEqual(check(run).gate.answer_files, [{
    file: `${GATE}.answer.dana.yml`, path: file, usable: true, option: 'choices',
    picks: { 'choice-a-12345678': 'way-1' }, ask_first: ['choice-b-12345678'], answered_by: 'dana', at: LATER,
  }]);
  answerFile(run, 'dana', body('continue-to-audit'));
  assert.deepEqual(Object.keys(check(run).gate.answer_files[0]).filter(key => ['picks', 'ask_first'].includes(key)), []);
});

test('resume-check gate: an answer stamped exactly when the question was asked is usable', t => {
  const run = suspended(scratch(t));
  answerFile(run, 'dana', answered('dana', ASKED_AT));
  assert.equal(check(run).gate.answer_state, 'one');
});

test('resume-check gate: a file earlier than asked_at is not usable, and says so', t => {
  const run = suspended(scratch(t));
  answerFile(run, 'dana', answered('dana', EARLIER));
  const { gate } = check(run);
  assert.equal(gate.answer_state, 'unusable');
  const [only] = gate.answer_files;
  assert.equal(only.usable, false);
  assert.equal(only.reason, 'it is earlier than the question now being asked');
  assert.equal(only.at, EARLIER, 'what it holds is still reported');
  assert.equal(only.option, 'continue-to-audit');
});

test('resume-check gate: a usable file beside an earlier round\'s reads one', t => {
  const run = suspended(scratch(t));
  answerFile(run, 'dana', answered('dana', EARLIER));
  answerFile(run, 'lee', answered('lee'));
  const { gate } = check(run);
  assert.equal(gate.answer_state, 'one');
  assert.deepEqual(gate.answer_files.map(each => [each.answered_by, each.usable]), [['dana', false], ['lee', true]]);
});

test('resume-check gate: several usable files read several, and none is chosen', t => {
  const run = suspended(scratch(t));
  answerFile(run, 'dana', answered('dana'));
  answerFile(run, 'lee', answered('lee', '2026-01-05T09:06:00Z', 'stop-here'));
  const { gate } = check(run);
  assert.equal(gate.answer_state, 'several');
  assert.deepEqual(gate.answer_files.map(each => each.usable), [true, true]);
});

for (const [label, at] of [['a date alone', '2026-01-05'], ['a local time', '2026-01-05T09:05:00+01:00'], ['words', 'just now']]) {
  test(`resume-check gate: a file whose at is ${label} is not usable`, t => {
    const run = suspended(scratch(t));
    answerFile(run, 'dana', answered('dana', at));
    const { gate } = check(run);
    assert.equal(gate.answer_state, 'unusable');
    assert.equal(gate.answer_files[0].reason, 'it does not say when it was answered, as a UTC time');
  });
}

test('resume-check gate: a file with no at is not usable', t => {
  const run = suspended(scratch(t));
  answerFile(run, 'dana', 'answer:\n  option: continue-to-audit\n  answered_by: dana\n');
  const { gate } = check(run);
  assert.equal(gate.answer_state, 'unusable');
  assert.ok(!Object.hasOwn(gate.answer_files[0], 'at'));
});

test('resume-check gate: a question set\'s answers are usable and reported whole', t => {
  const run = suspended(scratch(t));
  answerFile(run, 'dana', [
    'answer:',
    '  answers:',
    '    scope: narrow',
    '    areas: [api, ui]',
    '    words: {other: "Keep it small"}',
    '  answered_by: dana',
    `  at: "${LATER}"`,
    '',
  ].join('\n'));
  const { gate } = check(run);
  assert.equal(gate.answer_state, 'one');
  const [only] = gate.answer_files;
  assert.deepEqual(only.answers, { scope: 'narrow', areas: ['api', 'ui'], words: { other: 'Keep it small' } });
  assert.ok(!Object.hasOwn(only, 'option'));
});

test('resume-check gate: a malformed file is not usable and carries nothing', t => {
  const run = suspended(scratch(t));
  answerFile(run, 'dana', 'answer:\n  option: continue-to-audit\n: : :\n');
  const { gate } = check(run);
  assert.equal(gate.answer_state, 'unusable');
  assert.deepEqual(Object.keys(gate.answer_files[0]).sort(), ['file', 'path', 'reason', 'usable']);
  assert.equal(gate.answer_files[0].reason, 'it cannot be read');
});

for (const [label, body, reason] of [
  ['an answer cut off mid-line', 'answer: {option: continue-to-audit\n', 'it holds no answer'],
  ['a flat answer, not the block the writer uses', `option: continue-to-audit\nanswered_by: dana\nat: "${LATER}"\n`, 'it holds no answer'],
  ['no answered_by', `answer:\n  option: continue-to-audit\n  at: "${LATER}"\n`, 'it does not say who answered'],
  ['no option and no answers', `answer:\n  answered_by: dana\n  at: "${LATER}"\n`, 'it holds no choice'],
  ['an empty answers map', `answer:\n  answers: {}\n  answered_by: dana\n  at: "${LATER}"\n`, 'it holds no choice'],
]) {
  test(`resume-check gate: a file with ${label} is not usable`, t => {
    const run = suspended(scratch(t));
    answerFile(run, 'dana', body);
    const { gate } = check(run);
    assert.equal(gate.answer_state, 'unusable');
    assert.equal(gate.answer_files[0].reason, reason);
  });
}

test('resume-check gate: with the request gone nothing can be judged, and a file says why', t => {
  const run = suspended(scratch(t));
  answerFile(run, 'dana', answered('dana'));
  fs.rmSync(path.join(run.dir, 'gates', `${GATE}.request.yml`));
  const { gate } = check(run);
  assert.equal(gate.asked_at, null);
  assert.equal(gate.answer_state, 'unusable');
  assert.equal(gate.answer_files[0].reason, 'the question it answers cannot be read');
});

test('resume-check gate: another node\'s answer file is no answer to this gate', t => {
  const run = suspended(scratch(t));
  answerFile(run, 'dana', answered('dana'), 'specification');
  answerFile(run, 'lee', answered('lee'), `${GATE}-more`);
  assert.equal(check(run).gate.answer_state, 'none');
});

test('resume-check gate: the check writes nothing in a run whose pages are current, a session\'s pointer staying outside it', t => {
  const run = suspended(scratch(t));
  answerFile(run, 'dana', answered('dana'));
  const before = snapshot(run.dir);
  check(run, { CLAUDE_CODE_SESSION_ID: 'session-new' });
  assert.deepEqual(snapshot(run.dir), before);
  assert.ok(fs.existsSync(path.join(run.root, '.maister/display/sessions/session-new.json')));
});

/** The request's `answer: null` replaced by what a fold writes first. */
function answerBlockWritten(run, node = GATE) {
  const file = path.join(run.dir, 'gates', `${node}.request.yml`);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('answer: null\n',
    `answer:\n  option: continue-to-audit\n  answered_by: dana\n  at: "${LATER}"\n`));
}

/** The gate's status set with an editor tool, as a fold does while the marker is set. */
function statusWritten(run, status) {
  fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8')
    .replace(new RegExp(`^( {4}${GATE}: \\{kind: gate, status: )suspended`, 'm'), `$1${status}`));
}

test('resume-check gate: a marker set beside an answer block is part-way through', t => {
  const run = suspended(scratch(t));
  answerBlockWritten(run);
  assert.deepEqual(check(run).gate.part_recorded, ['answer-block']);
});

test('resume-check gate: a marker set beside a completed node is part-way through', t => {
  const run = suspended(scratch(t));
  statusWritten(run, 'completed');
  assert.deepEqual(check(run).gate.part_recorded, ['node-completed']);
});

test('resume-check gate: a fold denied its last write reads as both, every other field still reported', t => {
  const run = suspended(scratch(t));
  const file = answerFile(run, 'dana', answered('dana'));
  answerBlockWritten(run);
  statusWritten(run, 'completed');
  const before = snapshot(run.dir);
  const { gate } = check(run);
  assert.deepEqual(gate.part_recorded, ['answer-block', 'node-completed']);
  assert.equal(gate.node, GATE);
  assert.equal(gate.asked_at, ASKED_AT);
  assert.equal(gate.answer_state, 'one');
  assert.equal(gate.answer_files[0].path, file);
  assert.deepEqual(snapshot(run.dir), before, 'it is reported, never repaired');
});

test('resume-check gate: a question set\'s fold, its node running again, is part-way through by its answer block', t => {
  const run = suspended(scratch(t));
  answerBlockWritten(run);
  statusWritten(run, 'running');
  assert.deepEqual(check(run).gate.part_recorded, ['answer-block']);
});

test('resume-check gate: an answer file, a suspended node and answer: null are no part-way record', t => {
  const run = suspended(scratch(t));
  answerFile(run, 'dana', answered('dana'));
  assert.ok(!Object.hasOwn(check(run).gate, 'part_recorded'));
});

test('resume-check gate: a request that cannot be read says nothing of a part-way record', t => {
  const run = suspended(scratch(t));
  fs.writeFileSync(path.join(run.dir, 'gates', `${GATE}.request.yml`), 'answer: {option: x\n: : :\n');
  const { gate } = check(run);
  assert.equal(gate.asked_at, null);
  assert.ok(!Object.hasOwn(gate, 'part_recorded'));
});

test('resume-check find: a part-way run is still found, and carries the field', t => {
  const run = suspended(scratch(t));
  answerBlockWritten(run);
  statusWritten(run, 'completed');
  const [only] = find(run.root).waiting;
  assert.deepEqual(only.gate.part_recorded, ['answer-block', 'node-completed']);
});

test('resume-check find: a project with no runs, or none waiting, finds none and exits 0', t => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-engine-'));
  t.after(() => fs.rmSync(empty, { recursive: true, force: true }));
  assert.deepEqual(find(empty), { ok: true, root: fs.realpathSync(empty), waiting: [] });

  const run = scratch(t);
  freeze(run, { orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } });
  assert.deepEqual(find(run.root).waiting, []);
});

test('resume-check find: one run found carries the whole gate, so no second call is needed', t => {
  const run = suspended(scratch(t), { title: 'Waiting run' });
  const not = sibling(run, { type: 'development', name: '2026-01-06-not-waiting' });
  freeze(not);
  answerFile(run, 'dana', answered('dana'));
  const report = find(run.root);
  assert.equal(report.root, fs.realpathSync(run.root));
  assert.equal(report.waiting.length, 1);
  const [only] = report.waiting;
  assert.equal(only.task_path, real(run, run.dir));
  assert.equal(only.state, real(run, run.state));
  assert.equal(only.title, 'Waiting run');
  assert.equal(only.status, 'in_progress');
  assert.equal(only.driver_kind, 'cockpit');
  assert.equal(only.gate.node, GATE);
  assert.equal(only.gate.answer_state, 'one');
  assert.equal(only.gate.answer_files[0].path, path.join(real(run, run.dir), 'gates', `${GATE}.answer.dana.yml`));
  assert.ok(!Object.hasOwn(report, 'unreadable'));
});

test('resume-check find: several runs are all listed, under either root and any type', t => {
  const first = suspended(scratch(t));
  const second = suspended(sibling(first, { type: 'research', name: '2026-01-06-second' }));
  const dir = path.join(first.root, '.maister/umbrella/runs/r-0001');
  fs.mkdirSync(dir, { recursive: true });
  const umbrella = suspended({ root: first.root, dir, state: path.join(dir, 'orchestrator-state.yml') }, { kind: 'dispatch' });
  const { waiting } = find(first.root);
  assert.deepEqual(waiting.map(each => each.task_path).sort(), [first, second, umbrella].map(run => real(first, run.dir)).sort());
});

test('resume-check find: a run nested under an umbrella run is found, and a set-aside copy on either level is not', t => {
  const first = suspended(scratch(t));
  const nestedAt = rel => {
    const dir = path.join(first.root, '.maister/umbrella/runs', rel);
    fs.mkdirSync(dir, { recursive: true });
    return suspended({ root: first.root, dir, state: path.join(dir, 'orchestrator-state.yml') }, { kind: 'dispatch' });
  };
  const nested = nestedAt('r-0001/runs/m-0001');
  nestedAt('r-0001/runs/m-0002.moved-42');
  nestedAt('r-0002.failed-2/runs/m-0001');
  const { waiting } = find(first.root);
  assert.deepEqual(waiting.map(each => each.task_path).sort(), [first, nested].map(run => real(first, run.dir)).sort());
});

test('resume-check find: a set-aside copy of a waiting run is left out', t => {
  const run = suspended(scratch(t));
  for (const suffix of ['moved-42', 'failed-2']) fs.cpSync(run.dir, `${run.dir}.${suffix}`, { recursive: true });
  assert.deepEqual(find(run.root).waiting.map(each => each.task_path), [real(run, run.dir)]);
});

test('resume-check find: a 2.x directory is passed over unparsed, with no complaint', t => {
  const run = scratch(t, { fixture: 'prose-2x' });
  const report = find(run.root);
  assert.deepEqual(report.waiting, []);
  assert.ok(!Object.hasOwn(report, 'unreadable'));
});

test('resume-check find: a folder with no state is not a run', t => {
  const run = suspended(scratch(t));
  fs.mkdirSync(path.join(run.root, '.maister/tasks/development/2026-01-06-empty'), { recursive: true });
  const report = find(run.root);
  assert.equal(report.waiting.length, 1);
  assert.ok(!Object.hasOwn(report, 'unreadable'));
});

test('resume-check find: a run waiting at a gate no engine named is unreadable, not waiting, and the name is not repeated', t => {
  const run = suspended(scratch(t));
  fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replaceAll(GATE, `${GATE}$(id)`));
  const report = find(run.root);
  assert.deepEqual(report.waiting, []);
  assert.deepEqual(report.unreadable.map(each => each.task_path), [real(run, run.dir)]);
  assert.match(report.unreadable[0].message, /cannot be read: a step id under workflow\.nodes is not one the engine writes/);
  assert.ok(!JSON.stringify(report).includes('$(id)'));
});

test('resume-check find: a state it cannot read is named, not taken as not waiting', t => {
  const run = scratch(t);
  fs.mkdirSync(run.dir, { recursive: true });
  fs.writeFileSync(run.state, 'workflow:\n  name: a\n: : :\n');
  const report = find(run.root);
  assert.deepEqual(report.waiting, []);
  assert.equal(report.unreadable.length, 1);
  assert.equal(report.unreadable[0].task_path, real(run, run.dir));
  assert.match(report.unreadable[0].message, /cannot be read/);
});

test('resume-check find: writes nothing anywhere, the session pointer included, and ignores --no-open', t => {
  const run = suspended(scratch(t));
  answerFile(run, 'dana', answered('dana'));
  const before = snapshot(run.root);
  const env = { CLAUDE_CODE_SESSION_ID: 'session-new' };
  const plain = find(run.root, env);
  const flagged = runScript(ENGINE, ['resume-check', '--no-open'], undefined, env, run.root);
  assert.equal(flagged.code, 0, flagged.stderr);
  assert.deepEqual(JSON.parse(flagged.stdout), plain);
  assert.deepEqual(snapshot(run.root), before);
  assert.equal(fs.existsSync(path.join(run.root, '.maister/display')), false);
});

test('resume-check find: starts no dashboard opener, where naming the same run does', async t => {
  // A terminal driver is the one whose named check opens its page.
  const run = suspended(scratch(t), { kind: 'terminal' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-opener-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const script = path.join(dir, 'opener.mjs');
  const log = path.join(dir, 'opened.log');
  fs.writeFileSync(script, "import fs from 'node:fs';\nfs.appendFileSync(process.argv[2], `${process.argv[3]}\\n`);\n");
  const env = { MAISTER_NO_OPEN: '', MAISTER_OPENER: JSON.stringify([process.execPath, script, log]) };

  assert.equal(find(run.root, env).waiting.length, 1);
  await new Promise(resolve => setTimeout(resolve, 750));
  assert.equal(fs.existsSync(log), false, 'finding runs opens nothing');

  check(run, env);
  const deadline = Date.now() + 10000;
  while (!fs.existsSync(log) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(fs.existsSync(log), true, 'the control: naming the run opens its page');
});

test('resume-check find: an unknown flag is still a usage error', () => {
  assert.equal(verb(['resume-check', '--node=y']).code, 2);
});

test('resume-check gate: a pending gate closes `next` with the driver-suspended clause, after the dashboard clause', t => {
  const run = suspended(scratch(t));
  const { next } = check(run);
  assert.match(next, /^show Dashboard: file:\/\/\S+ once; run no opener; a gate is pending: take the first line through references\/gates\.md § Driver-suspended mode — resume$/);
  fs.rmSync(path.join(run.dir, 'dashboard.html'), { force: true });
  assert.match(check(run).next, /^show Dashboard: file:\/\/\S+ once; run no opener; show Pages drawn again: the dashboard once; a gate is pending: take the first line through references\/gates\.md § Driver-suspended mode — resume$/, 'a page gone missing is copied again and said once');
});

test('resume-check gate: the listing form carries no `next`, on the report or on a run it lists', t => {
  const run = suspended(scratch(t));
  const report = find(run.root);
  assert.ok(!Object.hasOwn(report, 'next'));
  assert.ok(report.waiting.every(entry => !Object.hasOwn(entry, 'next')));
});

// ---------------------------------------------------------------------------
// the section printed after the JSON while a gate waits
// ---------------------------------------------------------------------------

const RESUME_HEADING = '== skills/workflow-engine/references/gates.md § Driver-suspended mode — resume';

/** The JSON part and the section part of a resume-check stdout that holds both. */
function parts(stdout) {
  const at = stdout.indexOf('\n\n== ');
  assert.notEqual(at, -1, 'a blank line and the section follow the JSON');
  return { json: JSON.parse(stdout.slice(0, at)), section: stdout.slice(at + 2) };
}

test('resume-check gate: the JSON, a blank line, then the resuming section with its own heading', t => {
  const run = suspended(scratch(t));
  const before = snapshot(run.dir);
  for (const engine of [ENGINE, path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs')]) {
    const result = runScript(engine, ['resume-check', `--state=${run.state}`, '--no-open']);
    assert.equal(result.code, 0, result.stderr);
    const { json, section } = parts(result.stdout);
    assert.equal(json.gate.node, GATE);
    assert.equal(json.step, null);
    assert.equal(json.section_call, null);
    assert.ok(section.startsWith(`${RESUME_HEADING}\n`), section.slice(0, 120));
    assert.ok(result.stdout.length <= 20000, `${result.stdout.length} characters`);
  }
  assert.deepEqual(snapshot(run.dir), before);
});

test('resume-check gate: a section that cannot be printed leaves the JSON, one warning and the exit code', t => {
  const run = suspended(scratch(t));
  const engine = scratchPlugin(t);
  fs.rmSync(path.join(path.dirname(engine), '../references/gates.md'));
  const result = runScript(engine, ['resume-check', `--state=${run.state}`, '--no-open']);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).gate.node, GATE, 'the JSON alone, nothing after it');
  const warnings = result.stderr.split('\n').filter(line => line.startsWith('warning: reference-'));
  assert.equal(warnings.length, 1, result.stderr);
  assert.ok(warnings[0].includes('the resuming section could not be printed; print it with node '), warnings[0]);
  assert.ok(warnings[0].includes("reference --at='references/gates.md § Driver-suspended mode — resume'"), warnings[0]);
});

// ---------------------------------------------------------------------------
// the section printed once per session, a pointer to it after
// ---------------------------------------------------------------------------

const RESUME_AT = 'references/gates.md § Driver-suspended mode — resume';
const POST_COMPACT = path.join(path.dirname(ENGINE), '../../../hooks/post-compact-reminder.mjs');


/** The line that stands in for the section once this session was printed it whole. */
const pointerTo = engine => `resuming section: printed whole by an earlier resume-check of this session; follow it as printed there, or when it is no longer in this context print it with node ${shellPath(engine)} reference --at='${RESUME_AT}'`;

/** What follows the JSON and its blank line on a resume-check stdout. */
function afterJson(stdout) {
  const at = stdout.indexOf('\n\n');
  assert.notEqual(at, -1, 'a blank line follows the JSON');
  JSON.parse(stdout.slice(0, at));
  return stdout.slice(at + 2);
}

/** `resume-check` on `run` as the session `session` of the host `variable` names, on `engine`, run from `cwd`, the session's folder (the run's project unless named). */
function resumed(run, session, { engine = ENGINE, variable = 'CLAUDE_CODE_SESSION_ID', cwd = run.root } = {}) {
  const result = runScript(engine, ['resume-check', `--state=${run.state}`, '--no-open'], undefined, session ? { [variable]: session } : {}, cwd);
  assert.equal(result.code, 0, result.stderr);
  return result;
}

const sectionMarker = (run, session) => path.join(run.root, '.maister/display/sessions', `${session}.sections`);

test('resume-check gate: a session is printed the resuming section whole once, and one line that points at it after', t => {
  const run = suspended(scratch(t));
  const before = snapshot(run.dir);

  const first = resumed(run, 'session-one');
  assert.ok(afterJson(first.stdout).startsWith(`${RESUME_HEADING}\n`), 'the first check of a session prints the section whole');
  assert.equal(first.stderr, '');
  assert.deepEqual(JSON.parse(fs.readFileSync(sectionMarker(run, 'session-one'), 'utf8')), { version: 1, sections: [RESUME_AT] });

  for (const label of ['the second check', 'the third check']) {
    const again = resumed(run, 'session-one');
    assert.equal(afterJson(again.stdout), `${pointerTo(ENGINE)}\n`, label);
    assert.deepEqual(jsonPart(again.stdout), jsonPart(first.stdout), `${label} reports the same JSON`);
    assert.ok(again.stdout.length <= 3000, `${label}: ${again.stdout.length} characters`);
    assert.equal(again.stderr, '');
  }

  // Another session has been printed nothing; with no session id every check prints it whole.
  assert.ok(afterJson(resumed(run, 'session-two').stdout).startsWith(`${RESUME_HEADING}\n`), 'another session gets the section whole');
  for (let i = 0; i < 2; i += 1) assert.ok(afterJson(resumed(run, null).stdout).startsWith(`${RESUME_HEADING}\n`), 'no session id: whole every time');
  assert.equal(afterJson(resumed(run, 'session-one').stdout), `${pointerTo(ENGINE)}\n`, 'the first session is still pointed at its own print');

  assert.deepEqual(snapshot(run.dir), before, 'nothing in the run is written');
  assert.deepEqual(fs.readdirSync(path.join(run.root, '.maister/display/sessions')).filter(name => name.endsWith('.sections')).sort(),
    ['session-one.sections', 'session-two.sections'], 'one marker per session, beside its pointer');
});

test('resume-check gate: the marker follows the host\'s own session id, never MAISTER_SESSION_ID', t => {
  const run = suspended(scratch(t));
  const env = { CLAUDE_CODE_SESSION_ID: 'own-session', MAISTER_SESSION_ID: 'handed-session' };
  const first = runScript(ENGINE, ['resume-check', `--state=${run.state}`, '--no-open'], undefined, env, run.root);
  assert.equal(first.code, 0, first.stderr);
  assert.ok(fs.existsSync(sectionMarker(run, 'own-session')));
  assert.ok(!fs.existsSync(sectionMarker(run, 'handed-session')));
  assert.equal(afterJson(resumed(run, 'own-session').stdout), `${pointerTo(ENGINE)}\n`);
});

test('resume-check gate: after a compaction the section is printed whole again', t => {
  const run = suspended(scratch(t));
  resumed(run, 'session-one');
  resumed(run, 'session-two');
  assert.equal(afterJson(resumed(run, 'session-one').stdout), `${pointerTo(ENGINE)}\n`);

  const compacted = runScript(POST_COMPACT, [], { source: 'compact', session_id: 'session-one', cwd: run.root }, { CLAUDE_PROJECT_DIR: '' });
  assert.equal(compacted.code, 0, compacted.stderr);
  assert.match(compacted.stdout, /Post-Compaction/, 'the reminder still prints');
  assert.ok(!fs.existsSync(sectionMarker(run, 'session-one')), 'the hook removed the compacted session\'s marker');
  assert.ok(fs.existsSync(sectionMarker(run, 'session-two')), 'and no other session\'s');

  assert.ok(afterJson(resumed(run, 'session-one').stdout).startsWith(`${RESUME_HEADING}\n`), 'the first check after a compaction prints the section whole');
  assert.equal(afterJson(resumed(run, 'session-one').stdout), `${pointerTo(ENGINE)}\n`, 'and the next points at that print');
  assert.equal(afterJson(resumed(run, 'session-two').stdout), `${pointerTo(ENGINE)}\n`, 'a session that was not compacted keeps its pointer');
});

test('resume-check gate (copilot build): no marker is kept, so every check prints the section whole', t => {
  const run = suspended(scratch(t));
  const engine = path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs');
  for (let i = 0; i < 3; i += 1) {
    const result = resumed(run, 'copilot-session-1', { engine, variable: 'COPILOT_AGENT_SESSION_ID' });
    assert.ok(afterJson(result.stdout).startsWith(`${RESUME_HEADING}\n`), `check ${i + 1} prints the section whole`);
  }
  const sessions = path.join(run.root, '.maister/display/sessions');
  assert.deepEqual(fs.readdirSync(sessions).filter(name => name !== '.gitignore'), ['copilot-session-1.json'], 'the pointer and nothing else');
});

test('resume-check gate: a section that could not be printed is not marked as shown', t => {
  const run = suspended(scratch(t));
  const engine = scratchPlugin(t);
  const gatesPage = path.join(path.dirname(engine), '../references/gates.md');
  const page = fs.readFileSync(gatesPage, 'utf8');
  fs.rmSync(gatesPage);
  const failed = resumed(run, 'session-one', { engine });
  assert.equal(JSON.parse(failed.stdout).gate.node, GATE, 'the JSON alone');
  assert.ok(!fs.existsSync(sectionMarker(run, 'session-one')), 'nothing was printed, so nothing is marked');
  fs.writeFileSync(gatesPage, page);
  assert.ok(afterJson(resumed(run, 'session-one', { engine }).stdout).startsWith(`${RESUME_HEADING}\n`), 'the next check prints it whole');
  assert.equal(afterJson(resumed(run, 'session-one', { engine }).stdout), `${pointerTo(engine)}\n`);
});

test('resume-check gate: a marker that cannot be written is one warning, and the section is printed whole each time', t => {
  const run = suspended(scratch(t));
  const first = resumed(run, 'session-one');
  assert.ok(fs.existsSync(sectionMarker(run, 'session-one')));
  // A folder where the marker belongs: it can be neither read as a marker nor replaced by one.
  fs.rmSync(sectionMarker(run, 'session-one'));
  fs.mkdirSync(sectionMarker(run, 'session-one'));
  for (let i = 0; i < 2; i += 1) {
    const result = resumed(run, 'session-one');
    assert.equal(result.stdout, first.stdout, 'the section whole, the JSON unchanged');
    const warnings = result.stderr.split('\n').filter(Boolean);
    assert.equal(warnings.length, 1, result.stderr);
    assert.match(warnings[0], /^warning: \.maister\/display\/sessions\/session-one\.sections was not written \(display-[a-z-]+: .+\); the resume check is unaffected$/);
  }
});

// ---------------------------------------------------------------------------
// the markers sit under the session's folder, the one its compaction hook clears
// ---------------------------------------------------------------------------

/** A session folder apart from the run's checkout, holding `.maister` and no `.maister/tasks`, as a workspace root may. */
function sessionFolder(t) {
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maister session ')));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  fs.mkdirSync(path.join(folder, '.maister'));
  return folder;
}

test('resume-check gate: a session started in another folder than the run\'s checkout keeps its marker there, and a compaction prints the section whole again', t => {
  const run = suspended(scratch(t));
  const folder = sessionFolder(t);
  const marker = path.join(folder, '.maister/display/sessions/session-one.sections');

  assert.ok(afterJson(resumed(run, 'session-one', { cwd: folder }).stdout).startsWith(`${RESUME_HEADING}\n`), 'the first check prints the section whole');
  assert.ok(fs.existsSync(marker), 'the marker sits under the session\'s folder');
  assert.ok(!fs.existsSync(sectionMarker(run, 'session-one')), 'and not under the run\'s checkout');
  assert.ok(fs.existsSync(path.join(folder, '.maister/display/sessions/session-one.json')), 'the pointer sits beside it');
  assert.ok(!fs.existsSync(path.join(run.root, '.maister/display')), 'and none under the run\'s checkout');
  assert.equal(afterJson(resumed(run, 'session-one', { cwd: folder }).stdout), `${pointerTo(ENGINE)}\n`, 'the next check points at that print');

  // The hook knows the session's start folder and not the run; its payload's cwd is the run's checkout here.
  const compacted = runScript(POST_COMPACT, [], { source: 'compact', session_id: 'session-one', cwd: run.root }, { CLAUDE_PROJECT_DIR: folder });
  assert.equal(compacted.code, 0, compacted.stderr);
  assert.equal(compacted.stdout, '', 'a folder with no .maister/tasks gets no reminder');
  assert.ok(!fs.existsSync(marker), 'the hook removed the marker all the same');

  assert.ok(afterJson(resumed(run, 'session-one', { cwd: folder }).stdout).startsWith(`${RESUME_HEADING}\n`), 'the first check after the compaction prints the section whole');
  assert.equal(afterJson(resumed(run, 'session-one', { cwd: folder }).stdout), `${pointerTo(ENGINE)}\n`);
});

test('resume-check gate: a session started in a subfolder keeps its marker at the nearest .maister above, and a compaction there clears it', t => {
  const run = suspended(scratch(t));
  const deep = path.join(run.root, 'packages/store');
  fs.mkdirSync(deep, { recursive: true });
  const marker = sectionMarker(run, 'session-one');
  assert.ok(afterJson(resumed(run, 'session-one', { cwd: deep }).stdout).startsWith(`${RESUME_HEADING}\n`));
  assert.ok(fs.existsSync(marker));
  assert.equal(afterJson(resumed(run, 'session-one', { cwd: deep }).stdout), `${pointerTo(ENGINE)}\n`);
  const compacted = runScript(POST_COMPACT, [], { source: 'compact', session_id: 'session-one', cwd: deep }, { CLAUDE_PROJECT_DIR: deep });
  assert.equal(compacted.code, 0, compacted.stderr);
  assert.ok(!fs.existsSync(marker), 'the hook removed it');
  assert.ok(fs.existsSync(path.join(run.root, '.maister/display/sessions/session-one.json')), 'the pointer outlives a compaction');
  assert.ok(afterJson(resumed(run, 'session-one', { cwd: deep }).stdout).startsWith(`${RESUME_HEADING}\n`));
});

test('resume-check gate: a session folder with no .maister keeps no marker, so every check prints the section whole and nothing is created there', t => {
  const run = suspended(scratch(t));
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maister bare ')));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  for (let i = 0; i < 2; i += 1) {
    const result = resumed(run, 'session-one', { cwd: folder });
    assert.ok(afterJson(result.stdout).startsWith(`${RESUME_HEADING}\n`), `check ${i + 1} prints the section whole`);
    assert.equal(result.stderr, '');
  }
  assert.deepEqual(fs.readdirSync(folder), [], 'nothing written in the folder');
  assert.ok(!fs.existsSync(sectionMarker(run, 'session-one')), 'nor beside the run\'s pointer');
});

test('node-brief: the conventions marker sits under the session\'s folder too, and the compaction there prints the rows whole again', t => {
  const run = suspended(scratch(t));
  const folder = sessionFolder(t);
  const marker = path.join(folder, '.maister/display/sessions/session-one.conventions');
  const brief = () => {
    const result = runScript(ENGINE, ['node-brief', `--state=${run.state}`, '--node=specification'], undefined, { CLAUDE_CODE_SESSION_ID: 'session-one' }, folder);
    assert.equal(result.code, 0, result.stderr);
    return result.stdout.slice(0, result.stdout.indexOf('\n\n')).split('\n');
  };
  const whole = lines => lines.some(line => line.startsWith('convention (feeds a checkpoint): '));
  assert.ok(whole(brief()), 'the first brief prints the rows whole');
  assert.ok(fs.existsSync(marker), 'the marker sits under the session\'s folder');
  assert.ok(!fs.existsSync(path.join(run.root, '.maister/display/sessions/session-one.conventions')), 'and not under the run\'s checkout');
  assert.ok(!whole(brief()), 'the next brief names them');

  const compacted = runScript(POST_COMPACT, [], { source: 'compact', session_id: 'session-one', cwd: folder }, { CLAUDE_PROJECT_DIR: folder });
  assert.equal(compacted.code, 0, compacted.stderr);
  assert.ok(!fs.existsSync(marker), 'the hook removed it');
  assert.ok(whole(brief()), 'the first brief after the compaction prints the rows whole');

  // A resume from the same folder clears it there as well.
  assert.ok(!whole(brief()));
  resumed(run, 'session-one', { cwd: folder });
  assert.ok(whole(brief()), 'the first brief after a resume prints the rows whole');
});
