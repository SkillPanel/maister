import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { DECLARED, ENGINE_DIR, freeze, freezePatch, lastLine, readDashboard, readState, scratch, sibling, verb, delegating, write as writeState } from '../helpers.mjs';

// A built-in step that declares delegates completes only with them listed;
// every write here sends them as a session that dispatched them would.
const write = (run, patch) => writeState(run, delegating(patch));

const RESEARCH = path.join(ENGINE_DIR, 'workflows/research.yml');

/**
 * A parent whose `workflow:` node has started a child run and is waiting on it:
 * the terminal-driver walk's W1 (the node starts), W2 (the child freezes with
 * its parent link) and W3 (the parent records the link). The report the
 * parent's completed analysis declares is on disk, so its close prints only
 * what the sub-run decides.
 */
function waiting(t) {
  const parent = scratch(t);
  freeze(parent);
  fs.mkdirSync(path.join(parent.dir, 'analysis'), { recursive: true });
  fs.writeFileSync(path.join(parent.dir, 'analysis/report.md'), '');
  write(parent, {
    nodes: {
      analysis: { status: 'completed' },
      approval: { status: 'completed' },
      implementation: { status: 'completed' },
      research: { status: 'running' },
    },
  });

  const child = sibling(parent, { type: 'research', name: '2026-01-05-open-questions' });
  freeze(child, {
    definition: RESEARCH,
    task: { title: 'Open questions', description: 'What did the implementation leave open?' },
    inputs: { question: 'What did the implementation leave open?', embedded: true },
    orchestrator: { driver: { kind: 'terminal' }, parent: { run: parent.path, node: 'research' } },
  });

  write(parent, { nodes: { research: { status: 'waiting', values: { task_path: child.path, run_id: child.name } } } });
  return { parent, child };
}

function complete(run) {
  return verb(['run-complete', `--state=${run.state}`]);
}

test('the child freezes with its parent link, its inputs and its own context block', t => {
  const { parent, child } = waiting(t);
  const state = readState(child);
  assert.deepEqual(state.orchestrator.parent, { run: parent.path, node: 'research' });
  assert.deepEqual(state.orchestrator.driver, { kind: 'terminal' });
  assert.deepEqual(state.orchestrator.options.inputs, { question: 'What did the implementation leave open?', embedded: true });
  assert.equal(state.workflow.name, 'research');
  assert.equal(state.orchestrator.started_phase, null, 'a child freeze seeds started_phase like a parent freeze');
  assert.match(state.orchestrator.created, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/, 'a child freeze stamps created although its patch carried none');
  write(child, { context: { research_type: 'technical' } });
  assert.equal(readState(child).research_context.research_type, 'technical');
});

const SHOWS_SETS = { kind: 'cockpit', cwd: '/work', features: ['question-sets'] };
const BARE_COCKPIT = { kind: 'cockpit', cwd: '/work' };

/**
 * A child of `parent` frozen with `driver` through the shipped writer, linked to
 * `link` (the parent's own directory unless given); the write is not asserted.
 */
function childFreeze(parent, driver, { name = '2026-01-05-child', link = parent.path } = {}) {
  const child = sibling(parent, { type: 'research', name });
  const { patch } = freezePatch({
    definition: RESEARCH,
    task: { title: 'Open questions' },
    inputs: { question: 'What is open?', embedded: true },
    orchestrator: { driver, parent: { run: link, node: 'research' } },
  });
  return { child, result: verb(['write-state', `--state=${child.state}`], patch) };
}

function drivenParent(t, driver) {
  const parent = scratch(t);
  freeze(parent, { orchestrator: driver ? { driver } : {} });
  return parent;
}

test('features: a cockpit child copies its parent\'s driver features at the freeze', t => {
  const parent = drivenParent(t, SHOWS_SETS);
  const { child, result } = childFreeze(parent, BARE_COCKPIT);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.deepEqual(readState(child).orchestrator.driver, SHOWS_SETS);
});

test('features: a child never gains a feature its parent lacks', t => {
  const parent = drivenParent(t, SHOWS_SETS);
  const { child: narrowed } = childFreeze(parent, { ...BARE_COCKPIT, features: ['question-sets', 'other'] });
  assert.deepEqual(readState(narrowed).orchestrator.driver.features, ['question-sets']);

  const bare = drivenParent(t, BARE_COCKPIT);
  const { child: claimed } = childFreeze(bare, SHOWS_SETS);
  assert.deepEqual(readState(claimed).orchestrator.driver, BARE_COCKPIT, 'no features key is left');
});

test('features: a dispatched cockpit parent passes question-sets on as a direct one does; the legacy dispatch kind passes none, whatever it lists', t => {
  const dispatched = drivenParent(t, { ...SHOWS_SETS, dispatch_id: 'd-0001' });
  const { child: asking, result: askingResult } = childFreeze(dispatched, BARE_COCKPIT);
  assert.equal(askingResult.code, 0, askingResult.stderr);
  assert.deepEqual(readState(asking).orchestrator.driver, { ...BARE_COCKPIT, features: ['question-sets'] });

  const legacy = drivenParent(t, { kind: 'dispatch', cwd: '/work', features: ['question-sets'] });
  const { child, result } = childFreeze(legacy, BARE_COCKPIT);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(readState(child).orchestrator.driver, BARE_COCKPIT);
});

test('features: a parent with none gives a child with none, and a terminal child is left as sent', t => {
  const bare = drivenParent(t, BARE_COCKPIT);
  const { child, result } = childFreeze(bare, BARE_COCKPIT);
  assert.equal(result.stderr, '');
  assert.deepEqual(readState(child).orchestrator.driver, BARE_COCKPIT);

  const terminal = drivenParent(t, null);
  const { child: plain, result: plainResult } = childFreeze(terminal, { kind: 'terminal' });
  assert.equal(plainResult.stderr, '');
  assert.deepEqual(readState(plain).orchestrator.driver, { kind: 'terminal' });
});

test('features: an unreadable parent vouches for none and warns', t => {
  const root = scratch(t);
  const { child, result } = childFreeze(root, SHOWS_SETS, { name: '2026-01-05-orphan', link: '.maister/tasks/development/2026-01-05-missing' });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stderr, /^warning: driver-features-parent-unread:\.maister\/tasks\/development\/2026-01-05-missing\n$/);
  assert.deepEqual(readState(child).orchestrator.driver, BARE_COCKPIT);
});

// A child run is written only where its parent's workflow: node recorded it
// (values.task_path). A parent that cannot be read, or has recorded nothing
// yet, is not judged.

test('sub-run path: a child at the recorded task_path is written as before', t => {
  const { child } = waiting(t);
  const result = verb(['write-state', `--state=${child.state}`], { nodes: { 'research-foundation': { status: 'running' } } });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(readState(child).workflow.nodes['research-foundation'].status, 'running');
});

test('sub-run path: a child frozen outside the recorded task_path is refused, and nothing is written', t => {
  const parent = drivenParent(t, null);
  const recorded = '.maister/tasks/research/2026-01-05-child';
  write(parent, { nodes: { research: { status: 'waiting', values: { task_path: recorded, run_id: '2026-01-05-child' } } } });
  const { child, result } = childFreeze(parent, { kind: 'terminal' }, { name: '2026-01-05-elsewhere' });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /^state-subrun-path-mismatch\b/);
  assert.match(result.stderr, /\.maister\/tasks\/research\/2026-01-05-elsewhere/);
  assert.match(result.stderr, /\.maister\/tasks\/research\/2026-01-05-child/);
  assert.equal(fs.existsSync(child.state), false, 'no state file was written');
});

test('sub-run path: a frozen child whose parent recorded another directory is refused on its next write', t => {
  const { parent, child } = waiting(t);
  write(parent, { nodes: { research: { status: 'waiting', values: { task_path: '.maister/tasks/research/2026-01-05-moved', run_id: '2026-01-05-moved' } } } });
  const before = fs.readFileSync(child.state, 'utf8');
  const result = verb(['write-state', `--state=${child.state}`], { nodes: { 'research-foundation': { status: 'running' } } });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /^state-subrun-path-mismatch\b/);
  assert.equal(fs.readFileSync(child.state, 'utf8'), before, 'the child state is byte-for-byte what it was');
});

test('sub-run path: an unreadable parent is not judged, and the freeze lands as before', t => {
  const root = scratch(t);
  const { child, result } = childFreeze(root, { kind: 'terminal' }, { name: '2026-01-05-orphan', link: '.maister/tasks/development/2026-01-05-missing' });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.deepEqual(readState(child).orchestrator.parent, { run: '.maister/tasks/development/2026-01-05-missing', node: 'research' });
  const next = verb(['write-state', `--state=${child.state}`], { nodes: { 'research-foundation': { status: 'running' } } });
  assert.equal(next.code, 0, next.stderr);
});

/** A child frozen in `relative` under the parent's project root, linked to the parent's research node. */
function childAt(parent, relative) {
  const dir = path.join(parent.root, ...relative.split('/'));
  fs.mkdirSync(dir, { recursive: true });
  const child = { root: parent.root, dir, path: relative, state: path.join(dir, 'orchestrator-state.yml') };
  const { patch } = freezePatch({
    definition: RESEARCH,
    task: { title: 'Open questions' },
    inputs: { question: 'What is open?', embedded: true },
    orchestrator: { driver: { kind: 'terminal' }, parent: { run: parent.path, node: 'research' } },
  });
  return { child, result: verb(['write-state', `--state=${child.state}`], patch) };
}

function recordAt(parent, taskPath) {
  write(parent, { nodes: { research: { status: 'waiting', values: { task_path: taskPath, run_id: taskPath.split('/').pop() } } } });
}

test('sub-run path: a child frozen beside a cockpit run is refused, recorded or not', t => {
  const parent = drivenParent(t, null);
  const { child, result } = childAt(parent, '.maister/umbrella/runs/2026-01-05-child');
  assert.equal(result.code, 1);
  assert.match(result.stderr, /^state-subrun-path-mismatch\b/);
  assert.match(result.stderr, /not a task directory/);
  assert.match(result.stderr, /subrun-path/);
  assert.equal(fs.existsSync(child.state), false, 'no state file was written');

  recordAt(parent, '.maister/tasks/research/2026-01-05-sample-research');
  const again = childAt(parent, '.maister/umbrella/runs/2026-01-05-child');
  assert.equal(again.result.code, 1);
  assert.match(again.result.stderr, /^state-subrun-path-mismatch\b/);
  assert.equal(fs.existsSync(again.child.state), false);
});

test('sub-run path: a child frozen inside its parent\'s directory reads the parent from the real root and is refused', t => {
  const parent = drivenParent(t, null);
  const inside = `${parent.path}/2026-01-05-sample-research`;
  const { child, result } = childAt(parent, inside);
  assert.equal(result.code, 1, result.stderr);
  assert.match(result.stderr, /^state-subrun-path-mismatch\b/);
  assert.ok(result.stderr.includes(inside), 'the message names the directory relative to the real root');
  assert.doesNotMatch(result.stderr, /parent-unread/, 'the parent was read');
  assert.equal(fs.existsSync(child.state), false, 'no state file was written');

  recordAt(parent, '.maister/tasks/research/2026-01-05-sample-research');
  const again = childAt(parent, inside);
  assert.equal(again.result.code, 1);
  assert.match(again.result.stderr, /^state-subrun-path-mismatch\b/);
  assert.match(again.result.stderr, /recorded the sub-run of its node research at \.maister\/tasks\/research\/2026-01-05-sample-research/);
});

test('sub-run path: a child frozen where subrun-path puts it is accepted, before and after the parent records it', t => {
  const parent = drivenParent(t, null);
  const at = JSON.parse(verb(['subrun-path', `--state=${parent.state}`, '--node=research']).stdout);
  const { child, result } = childAt(parent, at.task_path);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
  recordAt(parent, at.task_path);
  const next = verb(['write-state', `--state=${child.state}`], { nodes: { 'research-foundation': { status: 'running' } } });
  assert.equal(next.code, 0, next.stderr);
});

test('sub-run path: the refusal has its recovery row in the writing-state reference', () => {
  const rows = fs.readFileSync(path.join(ENGINE_DIR, 'references/writing-state.md'), 'utf8').split(/\r?\n/);
  const row = rows.find(line => line.startsWith('| `state-subrun-path-mismatch` |'));
  assert.ok(row, 'a recovery row exists');
  assert.match(row, /Nothing was written/);
  assert.match(row, /Never re-point the parent link/);
});

test('waiting: the node is not finished, and the dashboard reads it as in progress', t => {
  const { parent, child } = waiting(t);
  const node = readState(parent).workflow.nodes.research;
  assert.equal(node.status, 'waiting');
  assert.deepEqual(node.values, { task_path: child.path, run_id: child.name });
  assert.match(node.started, /Z$/, 'started was stamped when the node went running');
  assert.equal(node.completed, undefined, 'a waiting node carries no completed stamp');
  assert.equal(readDashboard(parent).phases.find(phase => phase.id === 'research').status, 'in_progress');
});

test('waiting: the parent run has not ended, so run-complete refuses it', t => {
  const { parent } = waiting(t);
  const result = complete(parent);
  assert.equal(result.code, 1);
  assert.equal(lastLine(result.stdout), 'RUN-FAILED: run-not-ended');
});

test('completion: the child ends, the parent adopts it and ends RUN-COMPLETE', t => {
  const { parent, child } = waiting(t);
  const childNodes = Object.keys(readState(child).workflow.nodes);
  write(child, { task: { status: 'completed' }, nodes: Object.fromEntries(childNodes.map(id => [id, { status: 'completed' }])) });
  assert.equal(lastLine(complete(child).stdout), 'RUN-COMPLETE');

  write(parent, {
    task: { status: 'completed' },
    nodes: { research: { status: 'completed', values: { task_path: child.path, run_id: child.name, conclusions: 'two gaps' } } },
    node_summaries: { research: { status: 'completed', summary: `Sub-run ${child.name} completed.` } },
  });
  const node = readState(parent).workflow.nodes.research;
  assert.equal(node.status, 'completed');
  assert.equal(node.values.conclusions, 'two gaps');
  assert.match(node.completed, /Z$/);

  const result = complete(parent);
  assert.equal(result.code, 0);
  assert.equal(result.stdout, 'RUN-COMPLETE\n');
});

test('a failed child fails the parent with the sub-run named in the marker', t => {
  const { parent, child } = waiting(t);
  write(child, { task: { status: 'failed' }, nodes: { 'research-foundation': { status: 'failed' } } });
  assert.equal(lastLine(complete(child).stdout), 'RUN-FAILED: node research-foundation failed');

  write(parent, { task: { status: 'failed' }, nodes: { research: { status: 'failed' } } });
  const result = complete(parent);
  assert.equal(result.code, 1);
  assert.equal(lastLine(result.stdout), `RUN-FAILED: sub-run ${child.name} failed`);
});

test('a stopped child stops the parent: a notice line, then RUN-COMPLETE last', t => {
  const { parent, child } = waiting(t);
  write(parent, {
    task: { status: 'stopped' },
    nodes: { research: { status: 'stopped' } },
    node_summaries: { research: { status: 'skipped', summary: `Sub-run ${child.name} stopped.` } },
  });
  const result = complete(parent);
  assert.equal(result.code, 0);
  assert.equal(result.stdout, `run stopped: research - sub-run ${child.name} stopped\nRUN-COMPLETE\n`);
  assert.equal(readDashboard(parent).phases.find(phase => phase.id === 'research').status, 'skipped');
});

/**
 * A parent whose `workflow:` node declares the child's artifacts, waiting on a
 * research child that has run: the same walk as `waiting`, on a definition
 * whose sub-run node declares a report file and a findings directory.
 */
function declaring(t) {
  const parent = scratch(t, { type: 'survey' });
  freeze(parent, { definition: DECLARED, inputs: { subject: 'What is left open?' } });
  write(parent, {
    nodes: {
      scan: { status: 'completed', values: { blocking: false } },
      review: { status: 'completed' },
      probe: { status: 'running' },
    },
  });
  const child = sibling(parent, { type: 'research', name: '2026-01-05-left-open' });
  freeze(child, {
    definition: RESEARCH,
    task: { title: 'Left open' },
    inputs: { question: 'What is left open?', embedded: true },
    orchestrator: { driver: { kind: 'terminal' }, parent: { run: parent.path, node: 'probe' } },
  });
  write(parent, { nodes: { probe: { status: 'waiting', values: { task_path: child.path, run_id: child.name } } } });
  return { parent, child };
}

/** Put a file into a run directory, creating its folder. */
function place(run, relative) {
  const file = path.join(run.dir, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${relative}\n`);
}

/** The parent's adopting write (W4) for a completed child, its summary listing no artifacts. */
function adopt(parent, child, values = { task_path: child.path, run_id: child.name, conclusions: 'two gaps' }) {
  write(parent, {
    nodes: { probe: { status: 'completed', values } },
    node_summaries: { probe: { summary: `Sub-run ${child.name} completed.` } },
  });
}

test('adoption: the child\'s declared artifacts are registered on the parent, relative to the parent\'s directory', t => {
  const { parent, child } = declaring(t);
  place(child, 'outputs/research-report.md');
  place(child, 'outputs/research-report.html');
  place(child, 'analysis/findings/source-1.md');
  adopt(parent, child);
  const at = `../../research/${child.name}`;
  const expected = [
    { path: `${at}/outputs/research-report.md`, label: null, html: `${at}/outputs/research-report.html` },
    { path: `${at}/analysis/findings`, label: null, html: null },
  ];
  assert.deepEqual(readState(parent).node_summaries.probe.artifacts, expected);
  assert.deepEqual(readDashboard(parent).phases.find(phase => phase.id === 'probe').artifacts, expected);
  for (const artifact of expected) assert.ok(fs.existsSync(path.join(parent.dir, artifact.path)), artifact.path);
});

test('adoption: a parent-declared HTML-only alias is adopted with html null, in declared order', t => {
  const parent = scratch(t, { type: 'survey' });
  const definition = path.join(parent.root, 'explained.yml');
  fs.writeFileSync(definition, fs.readFileSync(DECLARED, 'utf8').replace(
    '        report: outputs/research-report.md\n',
    '        explainer: outputs/research-explainer.html\n        report: outputs/research-report.md\n'));
  fs.copyFileSync(DECLARED.replace(/\.yml$/, '.md'), definition.replace(/\.yml$/, '.md'));
  freeze(parent, { definition, inputs: { subject: 'What is left open?' } });
  write(parent, { nodes: { scan: { status: 'completed', values: { blocking: false } }, review: { status: 'completed' }, probe: { status: 'running' } } });
  const child = sibling(parent, { type: 'research', name: '2026-01-05-left-open' });
  freeze(child, {
    definition: RESEARCH,
    task: { title: 'Left open' },
    inputs: { question: 'What is left open?', embedded: true },
    orchestrator: { driver: { kind: 'terminal' }, parent: { run: parent.path, node: 'probe' } },
  });
  write(parent, { nodes: { probe: { status: 'waiting', values: { task_path: child.path, run_id: child.name } } } });
  place(child, 'outputs/research-explainer.html');
  place(child, 'outputs/research-report.md');
  place(child, 'outputs/research-report.html');
  adopt(parent, child);
  const at = `../../research/${child.name}`;
  assert.deepEqual(readState(parent).node_summaries.probe.artifacts, [
    { path: `${at}/outputs/research-explainer.html`, label: null, html: null },
    { path: `${at}/outputs/research-report.md`, label: null, html: `${at}/outputs/research-report.html` },
  ]);
});

test('adoption: a file of the same name in the parent\'s own directory is never claimed for the child', t => {
  const { parent, child } = declaring(t);
  place(parent, 'outputs/research-report.md');
  adopt(parent, child);
  assert.equal(Object.hasOwn(readState(parent).node_summaries.probe, 'artifacts'), false);
});

test('adoption: a workflow node that records no task_path registers nothing', t => {
  const { parent, child } = declaring(t);
  place(child, 'outputs/research-report.md');
  place(parent, 'outputs/research-report.md');
  adopt(parent, child, { conclusions: 'two gaps' });
  assert.equal(Object.hasOwn(readState(parent).node_summaries.probe, 'artifacts'), false);
});

for (const [label, parentLink] of [
  ['climbs out of the repository root', { run: '../elsewhere', node: 'research' }],
  ['is absolute', { run: '/tmp/run', node: 'research' }],
  ['names no node', { run: '.maister/tasks/development/x' }],
  ['is the bare run id, not its directory', { run: '2026-01-05-sample', node: 'research' }],
]) {
  test(`refusal: a parent link that ${label}`, t => {
    const parent = scratch(t);
    const child = sibling(parent, { type: 'research', name: '2026-01-05-child' });
    const result = verb(['write-state', `--state=${child.state}`], {
      task: { title: 'Child', status: 'in_progress' },
      workflow: { name: 'research', nodes: { 'research-foundation': { kind: 'direct' } } },
      orchestrator: { parent: parentLink },
    });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /^state-patch-invalid\b/);
    assert.equal(fs.existsSync(child.state), false, 'a refused first write creates no state file');
  });
}

test('refusal: a bare run id says to send the link subrun-path prints', t => {
  const parent = scratch(t);
  const child = sibling(parent, { type: 'research', name: '2026-01-05-child' });
  const result = verb(['write-state', `--state=${child.state}`], {
    task: { title: 'Child', status: 'in_progress' },
    workflow: { name: 'research', nodes: { 'research-foundation': { kind: 'direct' } } },
    orchestrator: { parent: { run: '2026-01-05-sample', node: 'research' } },
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /never its bare run id/);
  assert.match(result.stderr, /subrun-path verb on the parent's state with --node=research prints it as parent/);
});

test('a child freeze\'s banner tells the session not to relay it; a top-level freeze still asks for the relay', t => {
  const parent = scratch(t);
  const top = writeState(parent, freezePatch().patch);
  assert.match(top.stdout.split('\n')[0], /^Show the person the lines below now, as a visible message of your own/, 'the top-level banner is still relayed');
  const child = sibling(parent, { type: 'research', name: '2026-01-05-open-questions' });
  const result = writeState(child, freezePatch({
    definition: RESEARCH,
    task: { title: 'Open questions', description: 'What did the implementation leave open?' },
    inputs: { question: 'What did the implementation leave open?', embedded: true },
    orchestrator: { driver: { kind: 'terminal' }, parent: { run: parent.path, node: 'research' } },
  }).patch);
  const first = result.stdout.split('\n')[0];
  assert.doesNotMatch(first, /^Show the person/, `a child banner never asks for the relay: ${first}`);
  assert.match(first, /\b(do not|never)\b.*\brelay\b/i, `a child banner says not to relay it: ${first}`);
  assert.match(result.stdout, /^Maister run started: /m, 'the child banner still prints its lines');

  // Nor does the child's first brief repeat it: the parent's walk goes on.
  const firstNode = Object.keys(readState(child).workflow.nodes)[0];
  const brief = verb(['node-brief', `--state=${child.state}`, `--node=${firstNode}`]);
  assert.equal(brief.code, 0, brief.stderr);
  assert.doesNotMatch(brief.stdout, /^say: the run's start/m, 'a child run\'s first brief carries no banner');
  assert.doesNotMatch(brief.stdout, /^Maister run started: /m);
});

// A node linked to its sub-run waits on it. The hand-off verb writes the link
// and `waiting` together; a link written by hand may come beside `running`, or
// alone onto the `running` its start left. Either way the writer records
// `waiting` and says so, because a reader holds a parent on that word.

const LINK_NOTE = /^note: recorded workflow\.nodes\.research as waiting, not running: it carries its sub-run's task_path and run_id, and a node linked to its sub-run waits on it$/m;

/** A parent whose `workflow:` node is next: every step before it has ended. */
function beforeLink(t) {
  const parent = scratch(t);
  freeze(parent);
  fs.mkdirSync(path.join(parent.dir, 'analysis'), { recursive: true });
  fs.writeFileSync(path.join(parent.dir, 'analysis/report.md'), '');
  write(parent, { nodes: { analysis: { status: 'completed' }, approval: { status: 'completed' }, implementation: { status: 'completed' } } });
  return parent;
}

const LINK = { task_path: '.maister/tasks/research/2026-01-05-open-questions', run_id: '2026-01-05-open-questions' };

test('a sub-run link written beside running is recorded waiting, with a note', t => {
  const parent = beforeLink(t);
  const result = write(parent, { nodes: { research: { status: 'running', values: LINK } } });
  assert.match(result.stderr, LINK_NOTE);
  const node = readState(parent).workflow.nodes.research;
  assert.equal(node.status, 'waiting');
  assert.deepEqual(node.values, LINK);
  assert.match(node.started, /^\d{4}-\d\d-\d\dT/, 'the node started with this write');
});

test('a sub-run link written alone onto a running node is recorded waiting, with a note', t => {
  const parent = beforeLink(t);
  write(parent, { nodes: { research: { status: 'running' } } });
  const started = readState(parent).workflow.nodes.research.started;
  const result = write(parent, { nodes: { research: { values: LINK } } });
  assert.match(result.stderr, LINK_NOTE);
  const node = readState(parent).workflow.nodes.research;
  assert.equal(node.status, 'waiting');
  assert.equal(node.started, started, 'the start it already recorded stands');
});

test('a sub-run node started without its link stays running, and a link written waiting carries no note', t => {
  const parent = beforeLink(t);
  const begun = write(parent, { nodes: { research: { status: 'running' } } });
  assert.doesNotMatch(begun.stderr, /recorded workflow\.nodes\.research as waiting/);
  assert.equal(readState(parent).workflow.nodes.research.status, 'running');
  const linked = write(parent, { nodes: { research: { status: 'waiting', values: LINK } } });
  assert.doesNotMatch(linked.stderr, /recorded workflow\.nodes\.research as waiting/);
  assert.equal(readState(parent).workflow.nodes.research.status, 'waiting');
});

test('a node that links no sub-run is left running as sent: a step, and a node that hands its work to another repository', t => {
  const step = scratch(t);
  freeze(step);
  const sent = write(step, { nodes: { analysis: { status: 'running', values: LINK } } });
  assert.doesNotMatch(sent.stderr, /as waiting, not running/);
  assert.equal(readState(step).workflow.nodes.analysis.status, 'running');

  const parent = beforeLink(t);
  const text = fs.readFileSync(parent.state, 'utf8');
  const handed = text.replace(/^(\s+research: \{kind: workflow,)/m, '$1 dir: members/api,');
  assert.notEqual(handed, text, 'the fixture records research as a workflow node');
  fs.writeFileSync(parent.state, handed);
  const dispatched = write(parent, { nodes: { research: { status: 'running', values: LINK } } });
  assert.doesNotMatch(dispatched.stderr, /as waiting, not running/);
  assert.equal(readState(parent).workflow.nodes.research.status, 'running');
});
