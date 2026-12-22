import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

import { FIXTURES, freeze, freezePatch, readState, scratch, sibling, verb, withoutDelegation, write } from '../helpers.mjs';
import { PANEL_ROWS, questionPanelOf, rowsOf } from '../../plugins/maister/skills/workflow-engine/scripts/lib/checkpoint.mjs';
import { displayStamp } from '../../plugins/maister/skills/workflow-engine/scripts/lib/display-files.mjs';
import { ENGINE_DIR } from '../helpers.mjs';
import { hostOwnSession, hostSession } from '../../plugins/maister/skills/workflow-engine/scripts/lib/display-files.mjs';
import { SHIPPED_HOST, sessionHost } from '../../plugins/maister/lib/host.mjs';

// The display files are what a screen beside the session draws — a status
// line, the start banner, a gate's panel — written by the engine so a reader
// draws them as they stand. Every state write publishes the status and the
// session's run pointer, the freeze the banner; each is a projection of a write
// that already landed, so a failure is a warning and never a refusal.

const REVISE = path.join(FIXTURES, 'definitions/revise.yml');

function display(run, name) {
  return JSON.parse(fs.readFileSync(path.join(run.dir, 'display', name), 'utf8'));
}

/** When the state records the node went running: what `phase.started` holds while it is under way. */
function startOf(run, id) {
  return readState(run).workflow.nodes[id].started;
}

function pointer(run, session) {
  const file = path.join(run.root, '.maister/display/sessions', `${session}.json`);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}

/** A write sent as a session sends it: the session's id in the environment. */
function writeAs(run, session, patch) {
  const result = verb(['write-state', `--state=${run.state}`], patch, { CLAUDE_CODE_SESSION_ID: session });
  assert.equal(result.code, 0, result.stderr);
  return result;
}

// ---------------------------------------------------------------------------
// the freeze: banner and status
// ---------------------------------------------------------------------------

test('display: the freeze writes the banner it prints, without the line addressed to the model', t => {
  const run = scratch(t);
  const { patch } = freezePatch();
  const result = verb(['write-state', `--state=${run.state}`], patch);
  assert.equal(result.code, 0, result.stderr);

  const banner = display(run, 'banner.json');
  const printed = result.stdout.split('\n');
  assert.match(printed[0], /^Show the person the lines below as text before your next tool call/);
  assert.deepEqual(banner.lines, printed.slice(1, 1 + banner.lines.length));
  assert.equal(banner.lines[0], 'Maister run started: Development');
  assert.ok(banner.lines.every(line => !line.includes('\n')));
  assert.equal(banner.version, 1);
  assert.equal(banner.frozen, display(run, 'status.json').updated, 'the freeze is the write the status describes');
});

test('display: the status counts phases, not gates, and composes the line', t => {
  const run = scratch(t);
  freeze(run);
  const status = display(run, 'status.json');
  // analysis, approval (a gate), implementation, research: three phases.
  assert.deepEqual(status.phase, { index: 1, total: 3, title: 'Scope analysis', skipped: [], started: null });
  assert.equal(status.workflow, 'Development');
  assert.equal(status.task, 'Sample run');
  assert.equal(status.status, 'in_progress');
  assert.equal(status.line, 'Development · phase 1/3 · Scope analysis · Sample run');
  assert.equal(status.run_dir, run.dir);
  assert.equal(status.run_url, pathToFileURL(run.dir).href);
  assert.equal(status.dashboard, pathToFileURL(path.join(run.dir, 'dashboard.html')).href);
  assert.equal(status.version, 1);
});

test('display: a later write moves the phase; the gate never counts, a skipped node keeps its place', t => {
  const run = scratch(t);
  freeze(run);
  // The line read below is the one a run that recorded no delegation shows.
  withoutDelegation(run);
  write(run, { nodes: { analysis: { status: 'running' } } });
  assert.deepEqual(display(run, 'status.json').phase, { index: 1, total: 3, title: 'Scope analysis', skipped: [], started: startOf(run, 'analysis') });

  // Waiting at the checkpoint: the phase just finished, never the pending one a guard may yet skip.
  write(run, { nodes: { analysis: { status: 'completed' } } });
  assert.deepEqual(display(run, 'status.json').phase, { index: 1, total: 3, title: 'Scope analysis', skipped: [], started: null });

  write(run, { nodes: { approval: { status: 'completed' }, implementation: { status: 'running' } } });
  assert.deepEqual(display(run, 'status.json').phase, { index: 2, total: 3, title: 'Implementation', skipped: [], started: startOf(run, 'implementation') });

  // A skip leaves the total as it was and names the place it left.
  write(run, { nodes: { research: { status: 'skipped' } } });
  assert.deepEqual(display(run, 'status.json').phase, { index: 2, total: 3, title: 'Implementation', skipped: [3], started: startOf(run, 'implementation') });

  write(run, { nodes: { implementation: { status: 'completed' } } });
  const done = display(run, 'status.json');
  assert.deepEqual(done.phase, { index: 2, total: 3, title: 'Implementation', skipped: [3], started: null });
  assert.equal(done.line, 'Development · phase 2/3 · Implementation · Sample run');
});

test('display: a freeze naming no host records the shipped host\'s delegation, so the executor\'s phase shows nested', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { nodes: { analysis: { status: 'completed' }, approval: { status: 'completed' }, implementation: { status: 'running' } } });
  assert.equal(display(run, 'status.json').line, 'Development · phase 2/3 · Implementation · nested · Sample run');
});

test('display: a run whose first phase was skipped starts at the first one it runs', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { nodes: { analysis: { status: 'skipped' } } });
  assert.deepEqual(display(run, 'status.json').phase, { index: 2, total: 3, title: 'Implementation', skipped: [1], started: null });
});

test('display: the phase\'s start is its own node\'s, never the run\'s, and only while it is under way', async t => {
  const run = scratch(t);
  freeze(run);
  write(run, { nodes: { analysis: { status: 'running' } } });
  const first = display(run, 'status.json');
  assert.equal(first.phase.started, startOf(run, 'analysis'));
  assert.equal(typeof first.started, 'string', 'the run keeps its own start beside the phase\'s');

  write(run, { nodes: { analysis: { status: 'completed' } } });
  await new Promise(resolve => setTimeout(resolve, 1100));
  write(run, { nodes: { approval: { status: 'completed' }, implementation: { status: 'running' } } });
  const later = display(run, 'status.json');
  assert.equal(later.phase.title, 'Implementation');
  assert.equal(later.phase.started, startOf(run, 'implementation'));
  assert.notEqual(later.phase.started, first.phase.started, 'a later phase starting moves the clock to it');
  assert.equal(later.started, first.started, 'the run\'s start stays where it was');

  write(run, { nodes: { implementation: { status: 'completed' }, research: { status: 'completed' } }, task: { status: 'completed' } });
  assert.equal(display(run, 'status.json').phase.started, null, 'no phase under way, no phase clock');
});

test('display: the banner file carries its facts as fields beside the lines', t => {
  const run = scratch(t);
  freeze(run);
  const banner = display(run, 'banner.json');
  assert.equal(banner.workflow, 'Development');
  assert.equal(banner.task, 'Sample run');
  assert.equal(banner.checkpoints, 1);
  assert.equal(banner.first_phase, 'Scope analysis');
  assert.equal(banner.run_dir, run.dir);
  assert.equal(banner.run_url, pathToFileURL(run.dir).href);
  assert.equal(banner.dashboard, pathToFileURL(path.join(run.dir, 'dashboard.html')).href);
});

test('display: the status keeps the freeze as the run\'s start through later writes', t => {
  const run = scratch(t);
  freeze(run);
  const frozen = display(run, 'banner.json').frozen;
  assert.equal(display(run, 'status.json').started, frozen);
  write(run, { nodes: { analysis: { status: 'running' } } });
  const later = display(run, 'status.json');
  assert.equal(later.started, frozen);
  assert.notEqual(later.updated, undefined);
});

test('display: without a banner file the start is the earliest node start the state records', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { nodes: { analysis: { status: 'running' } } });
  fs.rmSync(path.join(run.dir, 'display/banner.json'));
  write(run, { nodes: { analysis: { status: 'completed' } } });
  assert.equal(display(run, 'status.json').started, readState(run).workflow.nodes.analysis.started);
});

test('display: the status names the next checkpoint, numbered as the gate brief numbers it', t => {
  const run = scratch(t);
  freeze(run);
  assert.deepEqual(display(run, 'status.json').checkpoint, { index: 1, total: 1, title: 'Approve the scope' });
  write(run, { nodes: { analysis: { status: 'completed' }, approval: { status: 'completed' } } });
  assert.equal(display(run, 'status.json').checkpoint, null, 'no gate is left');
});

test('display: the status lists what this write changed, and whether a gate is under way', t => {
  const run = scratch(t);
  freeze(run);
  const frozen = display(run, 'status.json');
  assert.deepEqual(frozen.saved, [], 'the freeze has nothing to compare with');
  assert.deepEqual(frozen.nodes.analysis, { title: 'Scope analysis', status: 'pending' });
  assert.equal(frozen.gate_open, false);

  write(run, { nodes: { analysis: { status: 'running' } } });
  assert.deepEqual(display(run, 'status.json').saved, [{ node: 'analysis', title: 'Scope analysis', status: 'running' }]);

  write(run, { nodes: { analysis: { status: 'completed' }, approval: { status: 'running' } } });
  const atGate = display(run, 'status.json');
  assert.deepEqual(atGate.saved, [
    { node: 'analysis', title: 'Scope analysis', status: 'completed' },
    { node: 'approval', title: 'Approve the scope', status: 'running' },
  ]);
  assert.equal(atGate.gate_open, true);

  write(run, {});
  assert.deepEqual(display(run, 'status.json').saved, [], 'a write that changes no node saves none');
});

test('display: the status lists the artifact paths the nodes declare, a sub-run\'s only once it has a folder', t => {
  const run = scratch(t);
  freeze(run, { definition: path.join(FIXTURES, 'definitions/declared-outputs.yml'), inputs: { subject: 'the store' } });
  assert.deepEqual(display(run, 'status.json').artifacts, ['analysis/evidence', 'analysis/notes.md']);
});

test('display: an ended run says how it ended instead of a phase', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { task: { status: 'stopped' } });
  assert.equal(display(run, 'status.json').line, 'Development · stopped · Sample run');
  write(run, { task: { status: 'completed' } });
  assert.equal(display(run, 'status.json').line, 'Development · completed · Sample run');
});

test('display: a long task is cut in the status line and kept whole in the field', t => {
  const run = scratch(t);
  const title = `Add ${'a very long task title '.repeat(6).trim()}`;
  freeze(run, { task: { title } });
  const status = display(run, 'status.json');
  assert.equal(status.task, title);
  assert.ok(status.line.endsWith('…'));
  assert.ok(status.line.length < title.length + 40);
});

test('display: a revise republishes the status from the rerun node', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  write(run, {
    nodes: { draft: { status: 'completed', values: { needs_figures: true } } },
    node_summaries: { draft: { summary: 'Drafted the guide.' } },
  });
  write(run, { nodes: { figures: { status: 'completed' }, 'side-note': { status: 'completed' } } });
  write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed it.' } } });
  const before = display(run, 'status.json');
  fs.rmSync(path.join(run.dir, 'display/status.json'));

  const result = verb(['gate-revise', `--state=${run.state}`, '--node=review-approval', '--option=send-back'], { note: 'Tighten the intro' });
  assert.equal(result.code, 0, result.stderr);
  const after = display(run, 'status.json');
  assert.equal(after.phase.total, before.phase.total, 'the revise is a write, and the status follows it');

  write(run, { nodes: { draft: { status: 'running' } } });
  assert.deepEqual(display(run, 'status.json').phase, { index: 1, total: before.phase.total, title: 'Draft', skipped: [], started: startOf(run, 'draft') });
});

test('display: a state write removes a gate panel the write has answered', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { nodes: { analysis: { status: 'completed' } } });
  const next = path.join(run.dir, 'display/next.json');
  fs.writeFileSync(next, '{"version":1}\n');
  write(run, { nodes: { approval: { status: 'completed' } } });
  assert.equal(fs.existsSync(next), false);
});

/** A running step under a driver that carries question sets, and its set's brief run with `questions`. */
function questionBriefOf(t, questions) {
  const run = scratch(t);
  freeze(run, { orchestrator: { driver: { kind: 'cockpit', cwd: '/work', features: ['question-sets'] } } });
  write(run, { nodes: { analysis: { status: 'running' } } });
  const file = path.join(run.dir, '.state-patch.json');
  fs.writeFileSync(file, JSON.stringify({ questions }));
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=analysis', '--request', `--patch-file=${file}`]);
  assert.equal(result.code, 0, result.stderr);
  return run;
}

const SET = [
  { id: 'tag-filter', header: 'Tag filter', question: 'Which notes does the tag filter keep?', options: [{ id: 'all', label: 'All of them', recommended: true }, { id: 'tagged', label: 'Only the tagged ones' }] },
  { id: 'tag-case', question: 'Does a tag match whatever its case?', options: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }] },
  { id: 'csv-extras', question: 'What else goes in the CSV?', multi_select: true, options: [{ id: 'timestamp', label: 'The timestamp' }, { id: 'operator', label: 'The operator' }] },
];

test('display: a question set writes a panel too — the step and its place, the first header and the count, no option or answer', t => {
  const run = questionBriefOf(t, SET);
  const next = display(run, 'next.json');
  const { phase } = display(run, 'status.json');
  assert.equal(next.version, 1);
  assert.equal(next.kind, 'question');
  assert.equal(next.node, 'analysis');
  assert.equal(next.question, 'Which notes does the tag filter keep?');
  assert.deepEqual(next.position, { index: phase.index, total: phase.total }, 'the place the status line gives the step');
  assert.deepEqual(next.glance, [`Phase ${phase.index} of ${phase.total} · ${phase.title}`, 'Tag filter · 3 questions']);
  assert.deepEqual(next.parts, [
    { key: 'title', label: `Phase ${phase.index} of ${phase.total}`, text: phase.title },
    { key: 'questions', label: 'Tag filter', text: '3 questions', count: 3 },
  ]);
  assert.doesNotMatch(JSON.stringify(next), /All of them|Only the tagged|options|answer/);

  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'Scoped.' } } });
  assert.equal(fs.existsSync(path.join(run.dir, 'display/next.json')), false, 'the next state write removes it');
});

test('display: a question set\'s panel holds to the panel\'s rows, however long its texts', () => {
  const words = 'Long words that run on and on. '.repeat(12).trim();
  const checkpoint = { header: 'Scope', ask: words, questions: Array.from({ length: 12 }, (_, index) => ({ id: `q${index}`, header: 'Tag filter', question: words })) };
  const panel = questionPanelOf(checkpoint, { title: words, position: { index: 12, total: 14 } });
  assert.ok(panel.glance.reduce((rows, line) => rows + rowsOf(line), 0) <= PANEL_ROWS, panel.glance.join('\n'));
  assert.ok(panel.parts.reduce((rows, part) => rows + rowsOf(`${part.label} ${part.text}`), 0) <= PANEL_ROWS);
  assert.match(panel.glance[0], /^Phase 12 of 14 · Long words .*…$/);
  assert.deepEqual(panel.parts.at(-1), { key: 'questions', label: 'Tag filter', text: '12 questions', count: 12 });
});

test('display: the display files are not among the changed paths a write reports', t => {
  const run = scratch(t);
  const { patch } = freezePatch();
  const frozen = verb(['write-state', `--state=${run.state}`], patch, { CLAUDE_CODE_SESSION_ID: 'session-a' });
  const later = writeAs(run, 'session-a', { nodes: { analysis: { status: 'completed' } } });
  for (const result of [frozen, later]) assert.doesNotMatch(result.stdout, /display/);
});

test('display: every write moves the status stamp, two writes in the same second included', t => {
  const run = scratch(t);
  const { patch } = freezePatch();
  writeAs(run, 'session-a', patch);
  const stamps = [display(run, 'status.json').updated];
  assert.match(stamps[0], /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, 'to the millisecond');
  assert.equal(display(run, 'banner.json').frozen, stamps[0], 'the freeze is the write the status describes');
  assert.equal(display(run, 'status.json').started, stamps[0], 'the run started at the freeze');
  // Back to back, as a session sends a write and a step's brief in one message.
  writeAs(run, 'session-a', { nodes: { analysis: { status: 'running' } } });
  stamps.push(display(run, 'status.json').updated);
  writeAs(run, 'session-a', { nodes: { analysis: { status: 'completed' } } });
  stamps.push(display(run, 'status.json').updated);
  for (let i = 1; i < stamps.length; i += 1) assert.ok(stamps[i] > stamps[i - 1], `write ${i} moved the stamp: ${stamps[i - 1]} → ${stamps[i]}`);
  assert.equal(pointer(run, 'session-a').updated, stamps.at(-1), 'the pointer carries the write\'s stamp');
  assert.equal(display(run, 'status.json').started, stamps[0], 'later writes keep the run\'s start');
  // The state's own clock stays at the second.
  assert.match(readState(run).orchestrator.updated, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
});

test('display: the stamp is never at or before the status it replaces, nor before the write\'s clock', t => {
  const run = scratch(t);
  const dir = path.join(run.dir, 'display');
  fs.mkdirSync(dir, { recursive: true });
  // A status stamped ahead of the clock, as a write a moment ago in the same millisecond, or another machine's.
  const ahead = new Date(Date.now() + 60_000).toISOString();
  fs.writeFileSync(path.join(dir, 'status.json'), JSON.stringify({ version: 1, updated: ahead }));
  assert.equal(displayStamp(dir), new Date(Date.parse(ahead) + 1).toISOString());
  // An older status, written in the one-second form: the clock wins.
  fs.writeFileSync(path.join(dir, 'status.json'), JSON.stringify({ version: 1, updated: '2026-01-05T10:00:00Z' }));
  assert.ok(Date.parse(displayStamp(dir)) >= Date.now() - 1000);
  const future = new Date(Date.now() + 120_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  assert.ok(displayStamp(dir, future) >= future.replace(/Z$/, '.000Z'), 'never before the write\'s own clock');
});

// ---------------------------------------------------------------------------
// the session's run pointer
// ---------------------------------------------------------------------------

test('display: a write names its run in the pointer of the session that sent it', t => {
  const run = scratch(t);
  const { patch } = freezePatch();
  writeAs(run, 'session-a', patch);
  const own = pointer(run, 'session-a');
  assert.equal(own.run_dir, run.dir);
  assert.equal(own.version, 1);
  assert.equal(own.updated, display(run, 'status.json').updated);
});

test('display: two sessions driving two runs in one project never share a pointer', t => {
  const first = scratch(t);
  const second = sibling(first, { type: 'research', name: '2026-01-05-other' });
  writeAs(first, 'session-a', freezePatch().patch);
  writeAs(second, 'session-b', freezePatch().patch);
  assert.equal(pointer(first, 'session-a').run_dir, first.dir);
  assert.equal(pointer(first, 'session-b').run_dir, second.dir);

  // A session moves on to another run — a sub-run, say — and only its own pointer follows.
  writeAs(second, 'session-a', { nodes: { analysis: { status: 'completed' } } });
  assert.equal(pointer(first, 'session-a').run_dir, second.dir);
  assert.equal(pointer(first, 'session-b').run_dir, second.dir);
  writeAs(first, 'session-b', { nodes: { analysis: { status: 'completed' } } });
  assert.equal(pointer(first, 'session-b').run_dir, first.dir);
  assert.equal(pointer(first, 'session-a').run_dir, second.dir);
});

/** A folder apart from the run's checkout, holding a `.maister` unless `bare`. */
function sessionFolder(t, { bare = false } = {}) {
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maister session ')));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  if (!bare) fs.mkdirSync(path.join(folder, '.maister'));
  return folder;
}

test('display: a session in another folder than the run\'s checkout is pointed at the run from its own folder, at the freeze and after', t => {
  const run = scratch(t);
  const folder = sessionFolder(t);
  const env = { CLAUDE_CODE_SESSION_ID: 'session-a' };
  for (const patch of [freezePatch().patch, { nodes: { analysis: { status: 'completed' } } }]) {
    const result = verb(['write-state', `--state=${run.state}`], patch, env, folder);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stderr, '');
    const own = pointer({ root: folder }, 'session-a');
    assert.equal(own.run_dir, run.dir);
    assert.equal(own.updated, display(run, 'status.json').updated);
  }
  assert.equal(pointer(run, 'session-a'), null, 'none under the run\'s checkout');
  assert.equal(fs.readFileSync(path.join(folder, '.maister/display/.gitignore'), 'utf8'), '*\n');
});

test('display: a session in a subfolder keeps its pointer at the nearest folder above that holds a .maister', t => {
  const run = scratch(t);
  const deep = path.join(run.root, 'packages/store');
  fs.mkdirSync(deep, { recursive: true });
  const result = verb(['write-state', `--state=${run.state}`], freezePatch().patch, { CLAUDE_CODE_SESSION_ID: 'session-a' }, deep);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(pointer(run, 'session-a').run_dir, run.dir);
  assert.deepEqual(fs.readdirSync(deep), [], 'nothing written in the subfolder');

  // A nearer .maister wins over one further up.
  fs.mkdirSync(path.join(run.root, 'packages/.maister'));
  verb(['write-state', `--state=${run.state}`], { nodes: { analysis: { status: 'completed' } } }, { CLAUDE_CODE_SESSION_ID: 'session-b' }, deep);
  assert.equal(pointer({ root: path.join(run.root, 'packages') }, 'session-b').run_dir, run.dir);
  assert.equal(pointer(run, 'session-b'), null);
});

test('display: a pointer kept in a subfolder or in a repository nested in the workspace has its .gitignore beside it, so git never shows it', t => {
  const run = scratch(t);
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  git(run.root, 'init', '-q');
  const member = path.join(run.root, 'members/api');
  fs.mkdirSync(path.join(member, '.maister'), { recursive: true });
  git(member, 'init', '-q');
  const folder = path.join(run.root, 'packages');
  fs.mkdirSync(path.join(folder, '.maister'), { recursive: true });
  writeAs(run, 'session-root', freezePatch().patch);

  for (const [root, session] of [[member, 'session-member'], [folder, 'session-folder']]) {
    const from = path.join(root, 'src');
    fs.mkdirSync(from);
    const result = verb(['write-state', `--state=${run.state}`], { task: { title: session } }, { CLAUDE_CODE_SESSION_ID: session }, from);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(pointer({ root }, session).run_dir, run.dir, 'the nearest .maister, not the workspace root\'s');
    assert.equal(pointer(run, session), null);
    assert.equal(fs.readFileSync(path.join(root, '.maister/display/.gitignore'), 'utf8'), '*\n');
    assert.doesNotMatch(git(root, 'status', '--porcelain', '--untracked-files=all', '--', '.'), /display/);
  }
});

test('display: a session with no .maister at or above its folder keeps no pointer, creates nothing there and warns of nothing', t => {
  const run = scratch(t);
  const folder = sessionFolder(t, { bare: true });
  const result = verb(['write-state', `--state=${run.state}`], freezePatch().patch, { CLAUDE_CODE_SESSION_ID: 'session-a' }, folder);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.deepEqual(fs.readdirSync(folder), []);
  assert.equal(pointer(run, 'session-a'), null);
  assert.ok(display(run, 'status.json').updated, 'the run\'s own files are written all the same');
});

test('display: no session id, or one that cannot name a file, writes no pointer and warns of nothing', t => {
  const run = scratch(t);
  const plain = verb(['write-state', `--state=${run.state}`], freezePatch().patch);
  assert.equal(plain.stderr, '');
  const escaping = verb(['write-state', `--state=${run.state}`], { nodes: { analysis: { status: 'completed' } } }, { CLAUDE_CODE_SESSION_ID: '../escape' });
  assert.equal(escaping.code, 0, escaping.stderr);
  assert.equal(escaping.stderr, '');
  assert.equal(fs.existsSync(path.join(run.root, '.maister/display')), false);
  assert.equal(fs.existsSync(path.join(run.root, '.maister/escape.json')), false);
});

// ---------------------------------------------------------------------------
// a display file that cannot be written
// ---------------------------------------------------------------------------

test('display: a status file that cannot be written is a warning; the state write lands', t => {
  const run = scratch(t);
  freeze(run);
  fs.rmSync(path.join(run.dir, 'display/status.json'));
  fs.mkdirSync(path.join(run.dir, 'display/status.json'));
  const result = verb(['write-state', `--state=${run.state}`], { nodes: { analysis: { status: 'completed' } } });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stderr, /^warning: display\/status\.json was not written \(display-unwritable: .*\); the state write is unaffected$/m);
  assert.match(result.stdout, /^workflow\.nodes\.analysis$/m);
  assert.equal(readState(run).workflow.nodes.analysis.status, 'completed');
});

test('display: a pointer that cannot be written is a warning naming it; the state write lands', t => {
  const run = scratch(t);
  freeze(run);
  fs.mkdirSync(path.join(run.root, '.maister/display'), { recursive: true });
  fs.writeFileSync(path.join(run.root, '.maister/display/sessions'), 'not a directory');
  fs.rmSync(path.join(run.dir, 'display/status.json'));
  const result = verb(['write-state', `--state=${run.state}`], { nodes: { analysis: { status: 'completed' } } }, { CLAUDE_CODE_SESSION_ID: 'session-a' });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stderr, /^warning: \.maister\/display\/sessions\/session-a\.json was not written \(display-unwritable: /m);
  assert.equal(readState(run).workflow.nodes.analysis.status, 'completed');
  assert.ok(fs.existsSync(path.join(run.dir, 'display/status.json')), 'the run\'s own files are still written');
});

test('display: a panel that cannot be removed is a warning; the state write lands', t => {
  const run = scratch(t);
  freeze(run);
  fs.mkdirSync(path.join(run.dir, 'display/next.json'));
  const result = verb(['write-state', `--state=${run.state}`], { nodes: { analysis: { status: 'completed' } } });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stderr, /^warning: display\/next\.json was not written \(display-unwritable: .*could not be removed/m);
  assert.equal(readState(run).workflow.nodes.analysis.status, 'completed');
});

// ---------------------------------------------------------------------------
// out of the project's history
// ---------------------------------------------------------------------------

test('display: no display file shows in the project\'s git status', t => {
  const run = scratch(t);
  execFileSync('git', ['init', '-q'], { cwd: run.root });
  writeAs(run, 'session-a', freezePatch().patch);
  writeAs(run, 'session-a', { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'Scoped it.' } } });
  assert.equal(verb(['gate-brief', `--state=${run.state}`, '--node=approval']).code, 0);
  assert.ok(fs.existsSync(path.join(run.dir, 'display/next.json')));
  assert.equal(fs.readFileSync(path.join(run.dir, 'display/.gitignore'), 'utf8'), '*\n');
  assert.equal(fs.readFileSync(path.join(run.root, '.maister/display/.gitignore'), 'utf8'), '*\n');
  const status = execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: run.root, encoding: 'utf8' });
  assert.doesNotMatch(status, /display/);
  assert.match(status, /orchestrator-state\.yml/, 'the run itself still shows');
});

test('display: a .gitignore already in a display directory is left as it is', t => {
  const run = scratch(t);
  fs.mkdirSync(path.join(run.dir, 'display'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, 'display/.gitignore'), 'status.json\n');
  freeze(run);
  assert.equal(fs.readFileSync(path.join(run.dir, 'display/.gitignore'), 'utf8'), 'status.json\n');
});

// ---------------------------------------------------------------------------
// the session host, and the two readers of the session's id
// ---------------------------------------------------------------------------

const OWN_ID = 'own-session-1';
const HANDED_ID = 'handed-session-1';
const OTHER_ID = 'other-host-session-1';

test('session host: the host this tree ships for, whatever session variables the environment holds', () => {
  assert.equal(sessionHost(), SHIPPED_HOST);
  assert.equal(SHIPPED_HOST, 'claude', 'the source tree is Claude Code\'s');
  for (const env of [{}, { CODEX_SESSION_ID: OWN_ID }, { CLAUDE_CODE_SESSION_ID: OWN_ID, CODEX_SESSION_ID: OTHER_ID }]) {
    assert.equal(sessionHost(env), SHIPPED_HOST, JSON.stringify(env));
  }
});

test('hostSession: MAISTER_SESSION_ID first, else the host\'s own variable alone, else no id', () => {
  for (const [label, env, host, expected] of [
    ['handed in on Claude Code', { CLAUDE_CODE_SESSION_ID: OWN_ID, MAISTER_SESSION_ID: HANDED_ID }, undefined, HANDED_ID],
    ['handed in on copilot', { COPILOT_AGENT_SESSION_ID: OWN_ID, MAISTER_SESSION_ID: HANDED_ID }, 'copilot', HANDED_ID],
    ['Copilot\'s own variable under copilot', { COPILOT_AGENT_SESSION_ID: OWN_ID }, 'copilot', OWN_ID],
    ['Claude Code\'s variable under copilot is no id', { CLAUDE_CODE_SESSION_ID: OTHER_ID }, 'copilot', null],
    ['Copilot\'s variable on the source tree is no id', { COPILOT_AGENT_SESSION_ID: OTHER_ID }, undefined, null],
    ['handed in on codex', { CODEX_SESSION_ID: OWN_ID, MAISTER_SESSION_ID: HANDED_ID }, 'codex', HANDED_ID],
    ['handed in with no host variable', { MAISTER_SESSION_ID: HANDED_ID }, undefined, HANDED_ID],
    ['a malformed handed-in id is no id, and the own variable is not tried', { CLAUDE_CODE_SESSION_ID: OWN_ID, MAISTER_SESSION_ID: '../escape' }, undefined, null],
    ['an empty handed-in id is not set', { CLAUDE_CODE_SESSION_ID: OWN_ID, MAISTER_SESSION_ID: '' }, undefined, OWN_ID],
    ['Codex\'s own variable under codex', { CODEX_SESSION_ID: OWN_ID }, 'codex', OWN_ID],
    ['Claude Code\'s variable under codex is no id', { CLAUDE_CODE_SESSION_ID: OTHER_ID }, 'codex', null],
    ['Codex\'s variable under claude is no id', { CODEX_SESSION_ID: OTHER_ID }, 'claude', null],
    ['Codex\'s variable on the source tree is no id', { CODEX_SESSION_ID: OTHER_ID }, undefined, null],
    ['Codex\'s variable beside Claude Code\'s on the source tree: Claude Code\'s', { CLAUDE_CODE_SESSION_ID: OWN_ID, CODEX_SESSION_ID: OTHER_ID }, undefined, OWN_ID],
    ['Claude Code\'s variable beside Codex\'s under codex: Codex\'s', { CLAUDE_CODE_SESSION_ID: OTHER_ID, CODEX_SESSION_ID: OWN_ID }, 'codex', OWN_ID],
    ['both host variables leave the handed-in id first', { CLAUDE_CODE_SESSION_ID: OWN_ID, CODEX_SESSION_ID: OTHER_ID, MAISTER_SESSION_ID: HANDED_ID }, undefined, HANDED_ID],
    ['CODEX_THREAD_ID is never read', { CODEX_THREAD_ID: OWN_ID }, 'codex', null],
    ['a malformed own id is no id', { CODEX_SESSION_ID: 'two words' }, 'codex', null],
  ]) assert.equal(hostSession(env, host), expected, label);
});

test('hostOwnSession: never MAISTER_SESSION_ID, set or malformed; otherwise the host\'s own variable alone', () => {
  for (const [label, env, host, expected] of [
    ['handed in on Claude Code: the host\'s own id', { CLAUDE_CODE_SESSION_ID: OWN_ID, MAISTER_SESSION_ID: HANDED_ID }, undefined, OWN_ID],
    ['handed in on codex: the host\'s own id', { CODEX_SESSION_ID: OWN_ID, MAISTER_SESSION_ID: HANDED_ID }, 'codex', OWN_ID],
    ['handed in alone: no id', { MAISTER_SESSION_ID: HANDED_ID }, undefined, null],
    ['a malformed handed-in id: the host\'s own id', { CLAUDE_CODE_SESSION_ID: OWN_ID, MAISTER_SESSION_ID: '../escape' }, undefined, OWN_ID],
    ['Claude Code\'s own id', { CLAUDE_CODE_SESSION_ID: OWN_ID }, undefined, OWN_ID],
    ['Codex\'s own variable under codex', { CODEX_SESSION_ID: OWN_ID }, 'codex', OWN_ID],
    ['Claude Code\'s variable under codex is no id', { CLAUDE_CODE_SESSION_ID: OTHER_ID }, 'codex', null],
    ['Codex\'s variable under copilot is no id', { CODEX_SESSION_ID: OTHER_ID }, 'copilot', null],
    ['handed in on copilot: the host\'s own id', { COPILOT_AGENT_SESSION_ID: OWN_ID, MAISTER_SESSION_ID: HANDED_ID }, 'copilot', OWN_ID],
    ['Claude Code\'s variable beside Copilot\'s under copilot: Copilot\'s', { CLAUDE_CODE_SESSION_ID: OTHER_ID, COPILOT_AGENT_SESSION_ID: OWN_ID }, 'copilot', OWN_ID],
    ['Copilot\'s variable under codex is no id', { COPILOT_AGENT_SESSION_ID: OTHER_ID }, 'codex', null],
    ['Codex\'s variable beside Claude Code\'s on the source tree: Claude Code\'s', { CLAUDE_CODE_SESSION_ID: OWN_ID, CODEX_SESSION_ID: OTHER_ID, MAISTER_SESSION_ID: HANDED_ID }, undefined, OWN_ID],
    ['Claude Code\'s variable beside Codex\'s under codex: Codex\'s', { CLAUDE_CODE_SESSION_ID: OTHER_ID, CODEX_SESSION_ID: OWN_ID }, 'codex', OWN_ID],
    ['CODEX_THREAD_ID is never read', { CODEX_THREAD_ID: OWN_ID }, 'codex', null],
  ]) assert.equal(hostOwnSession(env, host), expected, label);
});

test('display: the pointer and the conventions marker are named by the host\'s own id, never by MAISTER_SESSION_ID', t => {
  const DEVELOPMENT = path.join(ENGINE_DIR, 'workflows/development.yml');
  for (const [label, env] of [
    ['Claude Code', { CLAUDE_CODE_SESSION_ID: OWN_ID, MAISTER_SESSION_ID: HANDED_ID }],
    ['Codex\'s variable beside Claude Code\'s', { CLAUDE_CODE_SESSION_ID: OWN_ID, CODEX_SESSION_ID: OTHER_ID, MAISTER_SESSION_ID: HANDED_ID }],
  ]) {
    const run = scratch(t);
    const { patch } = freezePatch({ definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } });
    const frozen = verb(['write-state', `--state=${run.state}`], patch, env);
    assert.equal(frozen.code, 0, frozen.stderr);
    const brief = verb(['node-brief', `--state=${run.state}`, '--node=gap-analysis'], undefined, env, run.root);
    assert.equal(brief.code, 0, brief.stderr);
    const sessions = path.join(run.root, '.maister/display/sessions');
    assert.deepEqual(fs.readdirSync(sessions).filter(name => name !== '.gitignore').sort(), [`${OWN_ID}.conventions`, `${OWN_ID}.json`], label);
    assert.equal(pointer(run, OWN_ID).run_dir, run.dir, label);
  }
});
