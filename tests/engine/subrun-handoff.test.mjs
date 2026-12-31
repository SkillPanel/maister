// The sub-run hand-off verb: one call adopts the child that ended (W4),
// records the skips a false guard leaves due, and starts the next child (W1,
// W2, W3) — each step the one write the walk gives it, so the state on disk is
// the state the separate writes leave. The fixture pair in
// `fixtures/subrun-handoff/` is copied into the project's own workflow home,
// where the `workflow:` targets resolve.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, FIXTURES, freeze, lastLine, maskRoot, readDashboard, readState, run as runScript, scratch, sibling, snapshot, variantRoot, verb, write } from '../helpers.mjs';
import { openLines } from '../../plugins/maister/skills/workflow-engine/scripts/lib/closing-lines.mjs';

const AUTHORED = path.join(FIXTURES, 'subrun-handoff');
const CHILD_SOURCE = '.maister/workflows/handoff-child.yml';
const ANSWER = option => ({ option, answered_by: 'operator', at: '2026-01-05T09:05:00Z' });
const STAMP = /"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z"/g;
const COCKPIT = root => ({ kind: 'cockpit', cwd: root });

/**
 * A parent run of `handoff-parent` in a scratch project whose workflow home
 * holds the fixture pair, frozen with `driver`, its intake done; `first` is
 * the node due next.
 */
function parent(t, { driver = null, edit = null } = {}) {
  const run = scratch(t, { type: 'handoff-parent', name: '2026-01-05-handoff' });
  fs.cpSync(AUTHORED, path.join(run.root, '.maister', 'workflows'), { recursive: true });
  if (edit) {
    const file = path.join(run.root, '.maister', 'workflows', 'handoff-parent.yml');
    fs.writeFileSync(file, edit(fs.readFileSync(file, 'utf8')));
  }
  freeze(run, {
    definition: path.join(run.root, '.maister', 'workflows', 'handoff-parent.yml'),
    task: { title: 'Hand-off', description: 'Probe the store twice.' },
    inputs: { topic: 'the store' },
    orchestrator: driver ? { driver: driver === 'cockpit' ? COCKPIT(run.root) : driver } : {},
  });
  write(run, { nodes: { intake: { status: 'completed' } }, node_summaries: { intake: { summary: 'Took the topic in.' } } });
  return run;
}

function handoff(run, node, ...extra) {
  return verb(['subrun-handoff', `--state=${run.state}`, `--node=${node}`, ...extra]);
}

/** The hand-off as the Copilot CLI build's engine runs it. */
function variantHandoff(run, node) {
  return runScript(path.join(variantRoot(), 'skills', 'workflow-engine', 'scripts', 'workflow.mjs'), ['subrun-handoff', `--state=${run.state}`, `--node=${node}`]);
}

/**
 * The verb's closing line: the first `waiting:`, `started:` or `stopped:` line
 * naming a child run, or the first `next:` line. A brief may follow it.
 */
function closing(result) {
  return result.stdout.split('\n').find(line => /^(waiting|started|stopped): \S+ run=|^next: /.test(line));
}

/** What follows the closing paragraph's `next:` line: the brief, from its first line. */
function briefAfter(stdout, announced) {
  const at = stdout.indexOf(`\n${announced}\n\n`);
  assert.ok(at >= 0, `${announced} in\n${stdout}`);
  return stdout.slice(at + announced.length + 3);
}

/** Each tree's plugin root, so the two trees' briefs compare. */
const SOURCE_TREE = path.join(ENGINE_DIR, '..', '..');
const treeMasked = (text, root) => maskRoot(maskRoot(masked(text, root), SOURCE_TREE, '<plugin>'), path.join(variantRoot()), '<plugin>');

function refusal(result, code) {
  assert.equal(result.code, 1, result.stdout + result.stderr);
  const report = JSON.parse(result.stdout.slice(result.stdout.indexOf('{')));
  assert.equal(report.ok, false);
  assert.equal(report.code, code, report.message);
  return report;
}

/** The child run a parent node recorded, as `sibling` addresses one. */
function childOf(run, node) {
  const { task_path: taskPath } = readState(run).workflow.nodes[node].values;
  const [, , type, name] = taskPath.split('/');
  return sibling(run, { type, name });
}

/**
 * Run the child to its end: the probe records `blocking`, writes its notes;
 * the guarded step is skipped unless blocking; the gate is answered `answer`;
 * the run closes `status`.
 */
function finish(child, { blocking = false, answer = 'settle-findings', status = 'completed' } = {}) {
  fs.mkdirSync(path.join(child.dir, 'notes'), { recursive: true });
  fs.writeFileSync(path.join(child.dir, 'notes', 'probe-notes.md'), 'notes\n');
  write(child, { nodes: { probe: { status: 'running' } } });
  write(child, { nodes: { probe: { status: 'completed', values: { blocking } } }, node_summaries: { probe: { summary: 'Probed.' } } });
  if (status === 'stopped') {
    write(child, { task: { status: 'stopped' }, nodes: { deepen: { status: 'stopped' }, settle: { status: 'stopped' }, 'wrap-up': { status: 'stopped' } } });
    return;
  }
  if (status === 'failed') {
    write(child, { nodes: { deepen: { status: 'running' } } });
    write(child, { task: { status: 'failed' }, nodes: { deepen: { status: 'failed' } } });
    return;
  }
  write(child, { nodes: { deepen: { status: 'skipped' } } });
  write(child, { nodes: { settle: { status: 'completed' } }, node_summaries: { settle: { decisions: [ANSWER(answer)] } } });
  write(child, { task: { status: 'completed' }, nodes: { 'wrap-up': { status: 'skipped' } } });
}

/** A parent whose first child ran to `status`, waiting on its adoption. */
function waitingOnFirst(t, options = {}) {
  const run = parent(t, options);
  const started = handoff(run, 'first');
  assert.equal(started.code, 0, started.stdout + started.stderr);
  const child = childOf(run, 'first');
  return { run, child };
}

const masked = (text, root) => maskRoot(text.replace(STAMP, '"<ts>"'), root);

test('the first child starts in one call: W1, the freeze into the derived directory with its parent link, W3', t => {
  const run = parent(t);
  const result = handoff(run, 'first');
  assert.equal(result.code, 0, result.stdout + result.stderr);
  const child = childOf(run, 'first');
  assert.equal(child.path, '.maister/tasks/handoff-child/2026-01-05-handoff-first');
  assert.equal(closing(result), `started: first run=${child.name} — the sub-run is frozen and linked`);
  assert.doesNotMatch(result.stdout + result.stderr, /WAITING-SUBRUN|RUN-/);
  const entry = readState(run).workflow.nodes.first;
  assert.equal(entry.status, 'waiting');
  assert.deepEqual(entry.values, { task_path: child.path, run_id: child.name });
  const frozen = readState(child);
  assert.deepEqual(frozen.orchestrator.parent, { run: run.path, node: 'first' });
  assert.deepEqual(frozen.orchestrator.driver, { kind: 'terminal' });
  assert.deepEqual(frozen.orchestrator.options.inputs, { subject: 'the store', embedded: true });
  assert.equal(frozen.task.title, 'First probe');
  assert.equal(frozen.task.description, 'Probe the store twice.');
  assert.equal(frozen.task.status, 'in_progress', 'the writer records the status the freeze starts a run with');
  assert.equal(frozen.workflow.source, CHILD_SOURCE);
  assert.match(result.stdout, /A sub-run's banner: do not relay it/);
  // The child runs in this session, so its first step's brief follows, as node-brief prints it.
  const brief = briefAfter(result.stdout, 'next: probe (Probe) — its brief follows');
  assert.doesNotMatch(result.stdout, /run node-brief for it/);
  assert.equal(frozen.workflow.nodes.probe.status, 'running', 'the brief recorded the child step\'s start');
  assert.match(brief, /^started: recorded running by this brief/m);
});

test('a child still running: nothing is written and the node still waits', t => {
  const { run, child } = waitingOnFirst(t);
  const before = snapshot(run.root);
  const result = handoff(run, 'first', '--at=2026-01-05T10:00:00Z');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, `\nwaiting: first run=${child.name} — the sub-run has not ended; nothing was written\n`);
  assert.deepEqual(snapshot(run.root), before);
});

test('a cockpit child pending on a gate with no session yet is not done, whatever its status says', t => {
  const { run, child } = waitingOnFirst(t, { driver: 'cockpit' });
  const text = fs.readFileSync(child.state, 'utf8').replace(/^orchestrator:\n/m, 'orchestrator:\n  gate_pending: {node: settle}\n');
  const edited = text.replace(/^ {2}status: in_progress$/m, '  status: completed');
  assert.match(edited, /gate_pending: \{node: settle\}[\s\S]*status: completed|status: completed[\s\S]*gate_pending: \{node: settle\}/);
  fs.writeFileSync(child.state, edited);
  const before = snapshot(run.root);
  const result = handoff(run, 'first');
  assert.equal(closing(result), `waiting: first run=${child.name} — the sub-run has not ended; nothing was written`);
  assert.deepEqual(snapshot(run.root), before);
});

test('parity: one call leaves the state the separate W4, skip, W1, W2 and W3 writes leave', t => {
  const viaVerb = waitingOnFirst(t);
  const bySteps = waitingOnFirst(t);
  finish(viaVerb.child);
  finish(bySteps.child);

  const result = handoff(viaVerb.run, 'first');
  assert.equal(result.code, 0, result.stdout + result.stderr);
  const second = childOf(viaVerb.run, 'second');
  assert.equal(closing(result), `started: second run=${second.name} — the sub-run is frozen and linked`);

  // The separate writes, as the walks have a driver send them.
  const { run, child } = bySteps;
  write(run, {
    nodes: { first: { status: 'completed', values: { task_path: child.path, run_id: child.name, blocking: false, settled: true } } },
    node_summaries: { first: { summary: `Sub-run ${child.name} completed.`, absent: { extra: 'the sub-run skipped deepen, which writes it' } } },
  });
  write(run, { nodes: { remedy: { status: 'skipped' } } });
  write(run, { nodes: { confirm: { status: 'skipped' } } });
  write(run, { nodes: { second: { status: 'running' } } });
  const next = sibling(run, { type: 'handoff-child', name: '2026-01-05-handoff-second' });
  fs.mkdirSync(next.dir, { recursive: true });
  const resolved = JSON.parse(verb(['resolve', `--definition=${path.join(run.root, ...CHILD_SOURCE.split('/'))}`]).stdout);
  write(next, {
    task: { title: 'Second probe', description: 'Probe the store twice.' },
    workflow: { source: CHILD_SOURCE, overlays: [], profile: null, graph_hash: resolved.graph_hash, grammar_version: 1, name: 'handoff-child' },
    orchestrator: { options: { inputs: { subject: 'the store', embedded: true } }, driver: { kind: 'terminal' }, parent: { run: run.path, node: 'second' } },
  });
  write(run, { nodes: { second: { status: 'waiting', values: { task_path: next.path, run_id: next.name } } } });
  // The call the hand-off's closing paragraph stands in for: the child's first brief.
  const separate = verb(['node-brief', `--state=${next.state}`, '--node=probe']);
  assert.equal(separate.code, 0, separate.stderr);
  assert.equal(masked(briefAfter(result.stdout, 'next: probe (Probe) — its brief follows'), viaVerb.run.root), masked(separate.stdout, run.root));

  assert.equal(masked(fs.readFileSync(viaVerb.run.state, 'utf8'), viaVerb.run.root), masked(fs.readFileSync(run.state, 'utf8'), run.root));
  assert.equal(masked(fs.readFileSync(second.state, 'utf8'), viaVerb.run.root), masked(fs.readFileSync(next.state, 'utf8'), run.root));

  // The writes landed in the walk's order, each printing what it changed: the
  // adoption, the two skips, the start, the child's freeze, the link.
  const lines = result.stdout.split('\n');
  const order = [
    lines.indexOf('workflow.nodes.first'),
    lines.indexOf('workflow.nodes.remedy'),
    lines.indexOf('workflow.nodes.confirm'),
    lines.indexOf('workflow.nodes.second'),
    lines.indexOf('orchestrator.parent'),
    lines.lastIndexOf('workflow.nodes.second'),
  ];
  assert.ok(order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1])), `${order} in\n${result.stdout}`);
});

test('both trees: the walk the hand-off shares prints and leaves byte for byte the same adoption, skips and start', t => {
  const viaSource = waitingOnFirst(t);
  const viaVariant = waitingOnFirst(t);
  finish(viaSource.child);
  finish(viaVariant.child);
  const source = handoff(viaSource.run, 'first');
  const variant = variantHandoff(viaVariant.run, 'first');
  assert.equal(source.code, 0, source.stdout + source.stderr);
  assert.equal(variant.code, 0, variant.stdout + variant.stderr);
  // The one line that differs on purpose: how each host sends a patch.
  const [copilotRoute, sourceRoute] = ['a patch in its file, never in the command', 'a patch as a here-string'];
  assert.ok(variant.stdout.includes(copilotRoute), variant.stdout);
  assert.equal(treeMasked(variant.stdout, viaVariant.run.root).replace(copilotRoute, sourceRoute), treeMasked(source.stdout, viaSource.run.root));
  assert.equal(variant.stderr, source.stderr);
  assert.equal(masked(fs.readFileSync(viaVariant.run.state, 'utf8'), viaVariant.run.root), masked(fs.readFileSync(viaSource.run.state, 'utf8'), viaSource.run.root));
  const skips = source.stdout.split('\n').filter(line => /^workflow\.nodes\.(remedy|confirm)$/.test(line));
  assert.deepEqual(skips, ['workflow.nodes.remedy', 'workflow.nodes.confirm']);
});

test('the adoption records the guard skip, the gate the child\'s answer skipped and the artifact a skipped child step never wrote', t => {
  const { run, child } = waitingOnFirst(t);
  finish(child);
  assert.equal(handoff(run, 'first').code, 0);
  const state = readState(run);
  assert.equal(state.workflow.nodes.remedy.status, 'skipped');
  assert.equal(state.workflow.nodes.confirm.status, 'skipped');
  assert.deepEqual(state.workflow.nodes.confirm.answered_in, { run: child.name, node: 'settle', option: 'settle-findings' });
  const summary = state.node_summaries.first;
  assert.deepEqual(summary.absent, { extra: 'the sub-run skipped deepen, which writes it' });
  // Spelled with `/` and relative to the parent's directory, on every platform.
  assert.ok(summary.artifacts.some(each => each.path === `../../handoff-child/${child.name}/notes/probe-notes.md`), JSON.stringify(summary.artifacts));
});

test('a gate the walk does not skip ends the hand-off as write-state --next ends: its brief, the question last; adopt only, no child started', t => {
  // The gate also follows the adopted node, so the summary the adoption records is what it asks about.
  const edit = text => text.replace('    needs: [remedy]\n    when: "!${first.values.settled}"', '    needs: [first, remedy]\n    when: "!${first.values.settled}"');
  const viaVerb = waitingOnFirst(t, { edit });
  const bySteps = waitingOnFirst(t, { edit });
  finish(viaVerb.child, { answer: 'leave-open' });
  finish(bySteps.child, { answer: 'leave-open' });
  const { run } = viaVerb;
  const result = handoff(run, 'first');
  assert.equal(result.code, 0, result.stderr);
  const announced = 'next: confirm (Confirm the probe) — its brief follows';
  assert.equal(closing(result), announced);
  assert.doesNotMatch(result.stdout, /run node-brief for it/);
  const [question] = JSON.parse(result.stdout.slice(result.stdout.lastIndexOf('\n\n') + 2)).questions;
  assert.ok(question.options.length >= 2, 'the last block is the question the host\'s tool takes');

  // The same adoption sent as a separate write with --next prints the same brief.
  const { child } = bySteps;
  const separate = verb(['write-state', `--state=${bySteps.run.state}`, '--next'], {
    nodes: { first: { status: 'completed', values: { task_path: child.path, run_id: child.name, blocking: false, settled: false } } },
    node_summaries: { first: { summary: `Sub-run ${child.name} completed.`, absent: { extra: 'the sub-run skipped deepen, which writes it' } } },
  });
  assert.equal(separate.code, 0, separate.stderr);
  assert.equal(masked(briefAfter(result.stdout, announced), run.root), masked(briefAfter(separate.stdout, announced), bySteps.run.root));
  assert.equal(result.stderr, separate.stderr);

  const nodes = readState(run).workflow.nodes;
  assert.equal(nodes.first.status, 'completed');
  assert.equal(nodes.confirm.status, 'pending', 'a gate is asked, never started by its brief');
  assert.equal(nodes.second.status, 'pending');
  assert.ok(!fs.existsSync(path.join(run.root, '.maister', 'tasks', 'handoff-child', '2026-01-05-handoff-second')));
});

test('re-run: the verb on a node already adopted continues the walk, and on the next pending node starts it', t => {
  const { run, child } = waitingOnFirst(t);
  finish(child, { answer: 'leave-open' });
  handoff(run, 'first');
  write(run, { nodes: { confirm: { status: 'completed' } }, node_summaries: { confirm: { decisions: [ANSWER('continue-past-probe')] } } });
  // A crash between W4 and W1 leaves this: the adopted node, the next one pending.
  const again = handoff(run, 'first');
  assert.equal(again.code, 0, again.stdout + again.stderr);
  assert.match(closing(again), /^started: second run=2026-01-05-handoff-second /);
  const repeat = handoff(run, 'second');
  assert.equal(closing(repeat), 'waiting: second run=2026-01-05-handoff-second — the sub-run has not ended; nothing was written');
});

test('a crash between W1 and W3: the running node goes on from its child\'s directory, and a child frozen already is adopted, not frozen twice', t => {
  const run = parent(t);
  write(run, { nodes: { first: { status: 'running' } } });
  const result = handoff(run, 'first');
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.match(closing(result), /^started: first run=2026-01-05-handoff-first /);

  // W2 landed, W3 did not: `subrun-path` reports `adopt`, and the freeze is skipped.
  const crashed = parent(t);
  write(crashed, { nodes: { first: { status: 'running' } } });
  const child = sibling(crashed, { type: 'handoff-child', name: '2026-01-05-handoff-first' });
  fs.mkdirSync(child.dir, { recursive: true });
  const resolved = JSON.parse(verb(['resolve', `--definition=${path.join(crashed.root, ...CHILD_SOURCE.split('/'))}`]).stdout);
  write(child, {
    task: { title: 'First probe' },
    workflow: { source: CHILD_SOURCE, overlays: [], profile: null, graph_hash: resolved.graph_hash, grammar_version: 1, name: 'handoff-child' },
    orchestrator: { options: { inputs: { subject: 'the store', embedded: true } }, driver: { kind: 'terminal' }, parent: { run: crashed.path, node: 'first' } },
  });
  const frozen = readState(child);
  const adopted = handoff(crashed, 'first');
  assert.equal(adopted.code, 0, adopted.stdout + adopted.stderr);
  // Not frozen again: no banner, the freeze's record as it was; only the child's first brief started its step.
  assert.doesNotMatch(adopted.stdout, /A sub-run's banner/);
  const after = readState(child);
  assert.deepEqual({ ...after.orchestrator, updated: null, started_phase: null }, { ...frozen.orchestrator, updated: null, started_phase: null });
  assert.deepEqual({ ...after.workflow, nodes: null }, { ...frozen.workflow, nodes: null });
  assert.equal(after.workflow.nodes.probe.status, 'running');
  assert.equal(readState(crashed).workflow.nodes.first.status, 'waiting');
  assert.deepEqual(fs.readdirSync(path.join(crashed.root, '.maister', 'tasks', 'handoff-child')), ['2026-01-05-handoff-first']);
});

test('a stopped child: one stop patch, the stopped: line, and run-complete closes without RUN-FAILED', t => {
  const { run, child } = waitingOnFirst(t);
  finish(child, { status: 'stopped' });
  const result = handoff(run, 'first');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(closing(result), `stopped: first run=${child.name} — the sub-run stopped and the stop patch is written: run run-complete`);
  const state = readState(run);
  assert.equal(state.task.status, 'stopped');
  for (const id of ['first', 'remedy', 'confirm', 'second', 'wrap']) assert.equal(state.workflow.nodes[id].status, 'stopped', id);
  assert.equal(state.node_summaries.first.status, 'skipped');
  const complete = verb(['run-complete', `--state=${run.state}`]);
  assert.doesNotMatch(complete.stdout, /RUN-FAILED/);
});

test('a failed child: the node fails, and with no node taking the failure the close prints the pinned reason', t => {
  const { run, child } = waitingOnFirst(t);
  finish(child, { status: 'failed' });
  const result = handoff(run, 'first');
  assert.equal(result.code, 0, result.stderr);
  assert.match(closing(result), /^next: none — /);
  assert.equal(readState(run).workflow.nodes.first.status, 'failed');
  write(run, { task: { status: 'failed' } });
  const complete = verb(['run-complete', `--state=${run.state}`]);
  assert.match(complete.stdout, new RegExp(`RUN-FAILED: sub-run ${child.name} failed`));
});

test('a failed child whose node an `on: always` step follows: the next: line names that step', t => {
  const { run, child } = waitingOnFirst(t);
  finish(child);
  handoff(run, 'first');
  const second = childOf(run, 'second');
  finish(second, { status: 'failed' });
  const result = handoff(run, 'second');
  assert.equal(closing(result), 'next: wrap (Wrap) — its brief follows');
  assert.doesNotMatch(result.stdout, /run node-brief for it/);
  assert.equal(readState(run).workflow.nodes.wrap.status, 'running', 'the brief recorded the step\'s start');
});

test('a child whose definition changed after its freeze: subrun-graph-drifted, nothing written', t => {
  const { run, child } = waitingOnFirst(t);
  finish(child);
  const file = path.join(run.root, '.maister', 'workflows', 'handoff-child.yml');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('Probe finished. Settle its findings?', 'Probe done. Settle?'));
  const before = snapshot(run.root);
  const report = refusal(handoff(run, 'first'), 'subrun-graph-drifted');
  assert.match(report.message, /resolves to .*not to the recorded/);
  assert.deepEqual(snapshot(run.root), before);
});

test('a child directory gone, or holding another node\'s run: subrun-state-missing and subrun-child-foreign, nothing written', t => {
  const { run, child } = waitingOnFirst(t);
  fs.rmSync(child.dir, { recursive: true, force: true });
  const before = snapshot(run.root);
  refusal(handoff(run, 'first'), 'subrun-state-missing');
  assert.deepEqual(snapshot(run.root), before);

  const foreign = waitingOnFirst(t);
  const text = fs.readFileSync(foreign.child.state, 'utf8').replace(/node: first\}/, 'node: second}');
  fs.writeFileSync(foreign.child.state, text);
  refusal(handoff(foreign.run, 'first'), 'subrun-child-foreign');
});

test('a node that is no sub-run, or one not in the run: the subrun-path codes', t => {
  const run = parent(t);
  refusal(handoff(run, 'remedy'), 'subrun-path-not-a-subrun');
  refusal(handoff(run, 'nowhere'), 'subrun-path-unknown-node');
});

test('checks 4 and 5 on the next child, after W1: a required input missing, an unknown one, an output the child does not expose', t => {
  const cases = [
    ['subrun-input-missing', text => text.replace('    with:\n      subject: "${inputs.topic}"\n\n  wrap:', '\n  wrap:')],
    ['subrun-input-unknown', text => text.replace('      subject: "${inputs.topic}"\n\n  wrap:', '      subject: "${inputs.topic}"\n      depth: deep\n\n  wrap:')],
    ['subrun-output-unmatched', text => text.replace('      subject: "${inputs.topic}"\n\n  wrap:', '      subject: "${inputs.topic}"\n    outputs:\n      values:\n        verdict: bool\n\n  wrap:')],
  ];
  for (const [code, edit] of cases) {
    const run = scratch(t, { type: 'handoff-parent', name: '2026-01-05-handoff' });
    const home = path.join(run.root, '.maister', 'workflows');
    fs.cpSync(AUTHORED, home, { recursive: true });
    const file = path.join(home, 'handoff-parent.yml');
    const edited = edit(fs.readFileSync(file, 'utf8'));
    assert.notEqual(edited, fs.readFileSync(file, 'utf8'), code);
    fs.writeFileSync(file, edited);
    freeze(run, { definition: file, task: { title: 'Hand-off' }, inputs: { topic: 'the store' } });
    write(run, { nodes: { intake: { status: 'completed' } }, node_summaries: { intake: { summary: 'Took the topic in.' } } });
    handoff(run, 'first');
    finish(childOf(run, 'first'));
    const report = refusal(handoff(run, 'first'), code);
    assert.match(report.message, /Landed before this refusal: W4 adopting first, skip remedy, skip confirm, W1 starting second\./);
    assert.equal(readState(run).workflow.nodes.second.status, 'running', `${code}: W1 landed and nothing after it`);
  }
});

test('walk two: a cockpit parent freezes its child with its driver kind and the project root, no session, features or dispatch id', t => {
  const run = parent(t, { driver: 'cockpit' });
  const result = handoff(run, 'first');
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.doesNotMatch(result.stdout, /WAITING-SUBRUN/);
  // The child runs in a session of its own: the hand-off ends on started:, nothing briefed.
  assert.equal(lastLine(result.stdout), `started: first run=${childOf(run, 'first').name} — the sub-run is frozen and linked`);
  assert.equal(readState(childOf(run, 'first')).workflow.nodes.probe.status, 'pending');
  const driver = readState(childOf(run, 'first')).orchestrator.driver;
  assert.equal(driver.kind, 'cockpit');
  assert.equal(driver.cwd, run.root);
  for (const key of ['session', 'dispatch_id']) assert.equal(driver[key], undefined, key);
});

test('a malformed --at is a usage error, and nothing runs', t => {
  const run = parent(t);
  const before = snapshot(run.root);
  const result = handoff(run, 'first', '--at=yesterday');
  assert.equal(result.code, 2);
  assert.match(result.stderr, /^usage: workflow\.mjs subrun-handoff /m);
  assert.deepEqual(snapshot(run.root), before);
});

test('every code the verb raises is in its module header and has a verbs.md row; no script prints the waiting marker', () => {
  const source = fs.readFileSync(path.join(ENGINE_DIR, 'scripts', 'lib', 'subrun-handoff.mjs'), 'utf8');
  const header = source.slice(0, source.indexOf('*/'));
  const verbs = fs.readFileSync(path.join(ENGINE_DIR, 'references', 'verbs.md'), 'utf8');
  const codes = ['subrun-state-missing', 'subrun-child-foreign', 'subrun-graph-drifted', 'subrun-input-missing', 'subrun-input-unknown', 'subrun-output-unmatched'];
  for (const code of codes) {
    assert.ok(header.includes(`\`${code}\``), `${code} in the module header`);
    assert.ok(verbs.split('\n').some(line => line.startsWith(`| \`${code}\` |`) && line.length > 160), `${code} has a verbs.md row`);
  }
  assert.ok(verbs.includes('| `subrun-handoff` |'));
  const scripts = path.join(ENGINE_DIR, 'scripts');
  for (const file of [path.join(scripts, 'workflow.mjs'), ...fs.readdirSync(path.join(scripts, 'lib')).map(name => path.join(scripts, 'lib', name))]) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /WAITING-SUBRUN/, file);
  }
});

test('after a revise, a skip the hand-off writes drops the node\'s earlier summary and lists node_summaries.<id>', t => {
  const { run, child } = waitingOnFirst(t);
  // The parent as a revise leaves a reset node: its earlier attempt's summary
  // still on file, its attempt counted up. No gate of this definition sends
  // the run back, so the attempt is set by hand where the writer records it.
  write(run, { node_summaries: { remedy: { summary: 'Patched the store on the first attempt.' } } });
  const text = fs.readFileSync(run.state, 'utf8');
  const reset = text.replace(/^( {4}remedy: \{)/m, '$1attempt: 2, ');
  assert.notEqual(reset, text, text);
  fs.writeFileSync(run.state, reset);
  finish(child);

  const result = handoff(run, 'first');
  assert.equal(result.code, 0, result.stdout + result.stderr);
  const lines = result.stdout.split('\n');
  assert.ok(lines.includes('node_summaries.remedy'), result.stdout);
  assert.equal(lines.includes('node_summaries.remedy.status'), false, result.stdout);
  const state = readState(run);
  assert.equal(state.workflow.nodes.remedy.status, 'skipped');
  assert.equal(Object.hasOwn(state.node_summaries, 'remedy'), false);
});

test('a built-in child as shipped prints none of its author warnings at its start; a project child keeps its own', t => {
  // The built-in research declares a free-text value, which validation warns
  // about for an author; a run that only starts it has no author to tell.
  const run = scratch(t, { type: 'research-parent', name: '2026-01-05-research-parent' });
  const home = path.join(run.root, '.maister', 'workflows');
  fs.mkdirSync(home, { recursive: true });
  const file = path.join(home, 'research-parent.yml');
  fs.writeFileSync(file, [
    'name: research-parent',
    'version: 1',
    'description: "Takes a topic in and researches it through the built-in research workflow."',
    'inputs:',
    '  topic: {type: string, required: true}',
    'nodes:',
    '  intake:',
    '    uses: direct:intake',
    '    needs: []',
    '  study:',
    '    uses: workflow:research',
    '    needs: [intake]',
    '    with:',
    '      question: "${inputs.topic}"',
    '      findings_only: true',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(home, 'research-parent.md'), '# Research parent — node prose\n\n## `intake`\n\nRead the topic in.\n');
  freeze(run, { definition: file, task: { title: 'Research parent', description: 'Where is the store kept?' }, inputs: { topic: 'Where is the store kept?' } });
  write(run, { nodes: { intake: { status: 'completed' } }, node_summaries: { intake: { summary: 'Took the topic in.' } } });
  const builtin = handoff(run, 'study');
  assert.equal(builtin.code, 0, builtin.stdout + builtin.stderr);
  assert.match(closing(builtin), /^started: study run=/);
  assert.doesNotMatch(builtin.stdout + builtin.stderr, /child definition research:|undecidable-value-type/);

  const authored = parent(t);
  const child = path.join(authored.root, '.maister', 'workflows', 'handoff-child.yml');
  const text = fs.readFileSync(child, 'utf8');
  const edited = text.replace('        blocking: bool\n', '        blocking: bool\n        gist: string\n');
  assert.notEqual(edited, text);
  fs.writeFileSync(child, edited);
  const project = handoff(authored, 'first');
  assert.equal(project.code, 0, project.stdout + project.stderr);
  assert.match(project.stdout + project.stderr, /child definition handoff-child: undecidable-value-type:nodes\.probe\.outputs\.values\.gist/);
});

// An open product choice a completed child holds goes to the parent's step as a
// risk, names and ways kept; a left-open one is marked so it is not asked again.

const CHOICE = 'Can a book that is lent out join the reading queue?';
const CHOICE_FORM = `Your choice: ${CHOICE} → Yes — it waits for its return | No`;
const OTHER = 'Who may remove a book?';
const OTHER_FORM = `Your choice: ${OTHER} → Its owner | Anyone | Leaning: Anyone — owners move away`;

/** A child that holds one choice from its first step on, which its gate went past, and one raised after. */
function childWithChoices(t, status = 'completed') {
  const { run, child } = waitingOnFirst(t);
  write(child, { nodes: { probe: { status: 'running' } }, node_summaries: { probe: { risks: [CHOICE_FORM] } } });
  finish(child, { status });
  if (status === 'completed') write(child, { node_summaries: { probe: { risks: [CHOICE_FORM, OTHER_FORM] } } });
  return { run, child };
}

test('a completed child hands its left-open and its unanswered choices to the parent step, names and ways kept', t => {
  const { run, child } = childWithChoices(t);
  const choices = readState(child).node_summaries.probe.risks;
  assert.equal(choices.length, 2, JSON.stringify(choices));
  const result = handoff(run, 'first');
  assert.equal(result.code, 0, result.stdout + result.stderr);
  const risks = readState(run).node_summaries.first.risks;
  assert.equal(risks.length, 2, JSON.stringify(risks));
  const [left, open] = risks;
  assert.equal(left.risk, CHOICE);
  assert.equal(left.left_open, true, 'a choice the child went past is not asked again');
  assert.deepEqual(left.ways.map(each => [each.way, each.brings]), [['Yes', 'it waits for its return'], ['No', undefined]]);
  assert.equal(left.choice, choices[0].choice, 'the name is kept');
  assert.equal(open.risk, OTHER);
  assert.equal(open.tag, 'open');
  assert.ok(!Object.hasOwn(open, 'left_open'), 'one the child could not ask is asked at the parent');
  assert.deepEqual(open.ways.map(each => each.way), ['Its owner', 'Anyone']);
  assert.deepEqual([left.leaning, open.leaning], [undefined, { way: 'way-2', reason: 'owners move away' }], 'and so is the leaning');
});

test('a failed or a stopped child hands over no choice', t => {
  for (const status of ['failed', 'stopped']) {
    const { run } = childWithChoices(t, status);
    const result = handoff(run, 'first');
    assert.equal(result.code, 0, result.stdout + result.stderr);
    assert.equal(readState(run).node_summaries.first.risks, undefined, status);
  }
});

// A point an earlier step of the parent left for the sub-run: its steps are
// told of it, and what they say comes back under the parent's name.

/** `risks` without the time each was raised, which the writer puts on a marked one. */

const LEFT = { risk: 'Members already in the queue would lose their place.', tag: 'later', step: 'first', change: 'the first probe settles what they keep' };

/** A parent whose intake left `LEFT` for the first sub-run, its child started and closed with `risks` on the probe. */
function childLeftAPoint(t, risks, status = 'completed', answer = undefined, left = LEFT, decisions = undefined) {
  const run = parent(t);
  write(run, { node_summaries: { intake: { risks: [left] } } });
  const point = readState(run).node_summaries.intake.risks[0].point;
  const started = handoff(run, 'first');
  assert.equal(started.code, 0, started.stdout + started.stderr);
  const child = childOf(run, 'first');
  const brief = verb(['node-brief', `--state=${child.state}`, '--node=probe']).stdout;
  write(child, { nodes: { probe: { status: 'running' } }, node_summaries: { probe: { risks: risks(point), ...(decisions === undefined ? {} : { decisions }) } } });
  finish(child, { status, ...(answer === undefined ? {} : { answer }) });
  const adopted = handoff(run, 'first');
  assert.equal(adopted.code, 0, adopted.stdout + adopted.stderr);
  return { run, child, point, brief, adopted, risks: readState(run).node_summaries.first.risks };
}

test('a sub-run is told of a point left for it, and what it says comes back under the parent\'s name, by name or by words', t => {
  const change = 'they keep their place';
  for (const sent of [point => ({ risk: 'Members in the queue keep their place.', point }), () => ({ risk: LEFT.risk })]) {
    const { point, brief, adopted, risks } = childLeftAPoint(t, name => [{ ...sent(name), tag: 'resolved', change }, { risk: 'The shelf list is slow.', tag: 'open' }]);
    assert.ok(brief.includes(`left for this run: "${LEFT.risk}" (${point})\nsay what became of each once this step knows it: `), brief);
    assert.deepEqual(risks, [{ risk: sent(point).risk, tag: 'resolved', change, point }], 'only the point left for it comes back');
    assert.doesNotMatch(adopted.stdout + adopted.stderr, /point-unsaid|point-name-other/);
  }
});

test('a point the sub-run never spoke to does not come back, and the adoption says so; a failed one hands over nothing', t => {
  const silent = childLeftAPoint(t, () => []);
  assert.equal(silent.risks, undefined);
  assert.match(silent.adopted.stdout + silent.adopted.stderr, /point-unsaid:first .* Nothing records what became of it\. Send each in node_summaries\.first\.risks under its point name: as resolved, its change what settled it, or as open where it still stands/);
  const failed = childLeftAPoint(t, () => [{ risk: LEFT.risk, tag: 'resolved', change: 'kept' }], 'failed');
  assert.equal(failed.risks, undefined);
});

test('a risk accepted in the sub-run is accepted in the parent, once, under the child\'s question and no finding\'s number', t => {
  const question = 'probe-findings-old-queue';
  const taken = { decision: 'Leave it', by: 'operator', question_id: question, question: 'Clear the old queue? — how should it be settled?', answer: 'Accept the risk and list it', chosen: ['accept-risk'] };
  const run = parent(t);
  handoff(run, 'first');
  const child = childOf(run, 'first');
  write(child, { nodes: { probe: { status: 'running' } }, verification_context: { node: 'probe', cycle: 1, issues_found: [{ id: 2, severity: 'warning', description: 'The old queue stays', fixed: false }] },
    node_summaries: { probe: { decisions: [{ ...taken, question: 'The old queue stays — how should it be settled?' }], risks: [{ risk: 'The old queue stays', tag: 'tradeoff', point: 'finding-2', accepted: question }] } } });
  finish(child);
  handoff(run, 'first');
  assert.deepEqual(readState(run).node_summaries.first.risks, [{ risk: 'The old queue stays', tag: 'tradeoff', accepted: question }]);
  assert.deepEqual(readDashboard(run).phases.flatMap(phase => phase.risks ?? []).map(risk => [risk.risk, risk.accepted]), [['The old queue stays', question]]);
  // A later write of the step keeps what the hand-off brought, and makes up none.
  write(run, { node_summaries: { first: { risks: [{ risk: 'The old queue stays', tag: 'tradeoff', accepted: question }, { risk: 'Another', tag: 'tradeoff', accepted: question }] } } });
  assert.deepEqual(readState(run).node_summaries.first.risks.map(risk => [risk.tag, risk.accepted]), [['tradeoff', question], ['open', undefined]]);
});

test('a harmful point left for the sub-run and accepted there is accepted in the parent, and only by that answer', t => {
  const question = 'probe-findings-places';
  const taken = { decision: 'Leave it', by: 'operator', question_id: question, question: `${LEFT.risk} — how should it be settled?`, answer: 'Accept the risk and list it', chosen: ['accept-risk'] };
  const accepted = childLeftAPoint(t, name => [{ risk: LEFT.risk, tag: 'tradeoff', point: name, accepted: question }], 'completed', undefined, { ...LEFT, harm: 'promise' }, [taken]);
  assert.deepEqual(accepted.risks, [{ risk: LEFT.risk, tag: 'tradeoff', point: accepted.point, harm: 'promise', accepted: question }]);
  const claimed = childLeftAPoint(t, name => [{ risk: LEFT.risk, tag: 'tradeoff', point: name, accepted: question }], 'completed', 'leave-open', { ...LEFT, harm: 'promise' });
  assert.deepEqual(claimed.risks.map(risk => [risk.tag, risk.accepted, risk.harm]), [['open', undefined, 'promise']]);
});

test('an open point comes back from the sub-run with what it holds up, and its question opens with it', t => {
  const held = { holds: 'now', why: 'customer', settled_by: 'person' };
  const { run, child, point, adopted, risks } = childLeftAPoint(t, name => [{ risk: LEFT.risk, tag: 'open', point: name, ...held, cause: 'the list is rebuilt' }], 'completed', 'leave-open');
  const own = readState(child).node_summaries.probe.risks[0].cause;
  assert.match(own, /^cause-the-list-is-rebuilt-[0-9a-f]{8}$/);
  const [{ cause, ...back }] = risks;
  assert.deepEqual(back, { risk: LEFT.risk, tag: 'open', point, ...held });
  assert.match(cause, /^cause-the-list-is-rebuilt-[0-9a-f]{8}$/, 'no place shows which run it came from');
  assert.notEqual(cause, own, 'the same words of two runs are two causes');
  assert.doesNotMatch(adopted.stdout + adopted.stderr, /dropped/);
  write(run, { node_summaries: { remedy: { summary: 'Nothing to remedy.' } } });
  const asked = verb(['gate-brief', `--state=${run.state}`, '--node=confirm', '--json', '--picker=rich']);
  assert.equal(asked.code, 0, asked.stdout + asked.stderr);
  assert.ok(JSON.parse(asked.stdout).question.includes(`- Settle first: ${LEFT.risk}`), asked.stdout);
  // Sent again as it stands, it keeps all of it.
  const again = write(run, { node_summaries: { first: { risks } } });
  assert.doesNotMatch(again.stdout + again.stderr, /dropped/);
  assert.deepEqual(readState(run).node_summaries.first.risks, risks);
});

test('a point marked with a harm comes back from the sub-run settled with its proof, and with its mark either way', t => {
  const left = { ...LEFT, harm: 'promise' };
  const proof = 'the queue test keeps every place';
  const settled = childLeftAPoint(t, name => [{ risk: LEFT.risk, tag: 'resolved', point: name, proof }], 'completed', undefined, left);
  assert.deepEqual(settled.risks, [{ risk: LEFT.risk, tag: 'resolved', point: settled.point, proof, harm: 'promise' }]);
  const open = childLeftAPoint(t, name => [{ risk: LEFT.risk, tag: 'resolved', point: name }], 'completed', undefined, left);
  assert.deepEqual(open.risks.map(({ tag, harm, proof: none }) => [tag, harm, none]), [['resolved', 'promise', undefined]]);
  // What the sub-run says of it itself, its reason to leave it included, comes along.
  const said = childLeftAPoint(t, name => [{ risk: LEFT.risk, tag: 'open', point: name, harm: 'data', left: 'permission' }], 'completed', 'leave-open', left);
  assert.deepEqual(said.risks.map(({ tag, harm, left: why }) => [tag, harm, why]), [['open', 'promise', 'permission']], 'the harm the parent recorded is not swapped for another');
});

test('a marked point of the sub-run\'s own that is still open comes back with its marks, however the sub-run ended, and an unmarked one does not', t => {
  const marked = { risk: 'Deleting a customer drops their invoices', tag: 'open', harm: 'data', left: 'choice', change: 'keep them' };
  for (const status of ['completed', 'failed', 'stopped']) {
    const run = parent(t);
    // The parent's check has an issue 2 of its own, which the sub-run's number never means.
    write(run, { verification_context: { issues_found: [{ id: 2, severity: 'info', source: 'simplicity', description: 'The queue list is slow', fixable: true, risky: false, fixed: false }] } });
    handoff(run, 'first');
    const child = childOf(run, 'first');
    write(child, { verification_context: { node: 'probe', cycle: 1, issues_found: [{ id: 2, severity: 'warning', source: 'code_risk', description: marked.risk, fixable: true, risky: false, fixed: false }] } });
    write(child, { nodes: { probe: { status: 'running' } }, node_summaries: { probe: { risks: [{ ...marked, point: 'finding-2' }, { risk: 'A word is misspelt', tag: 'open' }] } } });
    finish(child, { status, answer: 'leave-open' });
    const adopted = handoff(run, 'first');
    assert.equal(adopted.code, 0, adopted.stdout + adopted.stderr);
    const { risks } = readState(run).node_summaries.first;
    assert.deepEqual(risks.map(({ point: _point, ...risk }) => risk), [marked], status);
    assert.doesNotMatch(risks[0].point ?? '', /^finding-/, status);
    // The parent's close names it, though the sub-run had no checkpoint after it.
    assert.deepEqual(openLines(readState(run)).map(line => line.includes(marked.risk)), [true], status);
    assert.deepEqual(Object.values(readState(run).points).map(entries => entries.at(-1).is), ['raised'], status);
  }
});

test('a marked point a sub-run raised and then left out, or filed as less, still comes back open', t => {
  const risk = 'Deleting a customer drops their invoices';
  for (const later of [[], [{ risk, tag: 'followup' }]]) {
    const run = parent(t);
    handoff(run, 'first');
    const child = childOf(run, 'first');
    write(child, { nodes: { probe: { status: 'running' } }, node_summaries: { probe: { risks: [{ risk, tag: 'open', harm: 'data' }] } } });
    write(child, { node_summaries: { probe: { risks: later } } });
    finish(child, { answer: 'leave-open' });
    const adopted = handoff(run, 'first');
    assert.equal(adopted.code, 0, adopted.stdout + adopted.stderr);
    assert.deepEqual(Object.values(readState(run).points ?? {}).map(entries => entries.map(entry => [entry.is, entry.risk, entry.harm])), [[['raised', risk, 'data']]], JSON.stringify(later));
    assert.equal(openLines(readState(run)).length, 1);
  }
});

test('a point one sub-run left open and the next settles stays open, and the hand-off says so', t => {
  const risk = 'Deleting a customer drops their invoices';
  const run = parent(t);
  handoff(run, 'first');
  const first = childOf(run, 'first');
  write(first, { nodes: { probe: { status: 'running' } }, node_summaries: { probe: { risks: [{ risk, tag: 'open', harm: 'data' }] } } });
  finish(first, { status: 'completed', answer: 'leave-open' });
  assert.equal(handoff(run, 'first').code, 0);
  write(run, { nodes: { remedy: { status: 'completed' } }, node_summaries: { remedy: { summary: 'Nothing to remedy.' } } });
  write(run, { nodes: { confirm: { status: 'completed' } }, node_summaries: { confirm: { decisions: [{ option: 'continue-past-probe' }] } } });
  handoff(run, 'second');
  const second = childOf(run, 'second');
  write(second, { nodes: { probe: { status: 'running' } }, node_summaries: { probe: { risks: [{ risk, tag: 'resolved', proof: 'the invoice test passes' }] } } });
  finish(second, { status: 'completed' });
  const adopted = handoff(run, 'second');
  assert.equal(adopted.code, 0, adopted.stdout + adopted.stderr);
  assert.ok((adopted.stdout + adopted.stderr).includes(`point-settled-in-subrun:second — the sub-run settled "${risk}", which first left open in this run and no step left for second, so it stays open here`), adopted.stdout + adopted.stderr);
  assert.deepEqual(readState(run).node_summaries.first.risks.map(each => each.tag), ['open']);
});

test('a harmful point of the parent\'s accepted in the sub-run under a question about something else stays open', t => {
  const question = 'probe-findings-colour';
  const taken = { decision: 'Leave it', by: 'operator', question_id: question, question: 'The button is grey — how should it be settled?', answer: 'Accept the risk and list it', chosen: ['accept-risk'] };
  const { risks } = childLeftAPoint(t, name => [{ risk: LEFT.risk, tag: 'tradeoff', point: name, accepted: question }], 'completed', 'leave-open', { ...LEFT, harm: 'promise' }, [taken]);
  assert.deepEqual(risks.map(risk => [risk.tag, risk.accepted, risk.harm]), [['open', undefined, 'promise']]);

  // Accepted in other words, under its name and a question in those words, it is that one point.
  const reworded = 'A lost place stays lost';
  const named = childLeftAPoint(t, name => [{ risk: reworded, tag: 'tradeoff', point: name, accepted: question }], 'completed', undefined, { ...LEFT, harm: 'promise' }, [{ ...taken, question: `${reworded} — how should it be settled?` }]);
  assert.deepEqual(named.risks.map(risk => [risk.tag, risk.point, risk.accepted, risk.harm]), [['tradeoff', named.point, question, 'promise']]);
});

test('an issue of the sub-run\'s own check keeps what it holds up, and never its number', t => {
  const run = parent(t);
  write(run, { node_summaries: { intake: { risks: [LEFT] } } });
  const { point } = readState(run).node_summaries.intake.risks[0];
  handoff(run, 'first');
  const child = childOf(run, 'first');
  write(child, { verification_context: { issues_found: [{ id: 3, severity: 'critical', source: 'code_risk', description: LEFT.risk, fixable: true, risky: false, fixed: false }] } });
  write(child, { nodes: { probe: { status: 'running' } }, node_summaries: { probe: { risks: [{ risk: LEFT.risk, tag: 'open', point: 'finding-3', holds: 'now' }] } } });
  assert.equal(readState(child).node_summaries.probe.risks[0].point, 'finding-3');
  finish(child, { status: 'completed' });
  const adopted = handoff(run, 'first');
  assert.equal(adopted.code, 0, adopted.stdout + adopted.stderr);
  assert.doesNotMatch(adopted.stdout + adopted.stderr, /dropped/);
  const { risks } = readState(run).node_summaries.first;
  assert.deepEqual(risks, [{ risk: LEFT.risk, tag: 'open', point, holds: 'now' }]);
  write(run, { node_summaries: { first: { risks } } });
  assert.deepEqual(readState(run).node_summaries.first.risks, risks, 'sent again as it stands');
  // A session's own mark on that step still needs its reason.
  const sent = write(run, { node_summaries: { first: { risks: [{ risk: LEFT.risk, tag: 'open', point, holds: 'next' }] } } });
  assert.match(sent.stdout + sent.stderr, /it names no finding of the check, so it needs a why/);
});

test('a finding\'s number means nothing across two runs: the parent\'s is not the sub-run\'s, and only the words tell', t => {
  const issues = [{ id: 1, severity: 'info', source: 'simplicity', description: 'The queue list is slow', fixable: true, risky: false, fixed: false }];
  for (const [said, back] of [[{ risk: 'The queue list is slow here', tag: 'resolved' }, undefined], [{ risk: LEFT.risk, tag: 'resolved' }, [{ risk: LEFT.risk, tag: 'resolved', point: 'finding-1' }]]]) {
    const run = parent(t);
    write(run, { verification_context: { issues_found: issues } });
    write(run, { node_summaries: { intake: { risks: [{ ...LEFT, point: 'finding-1' }] } } });
    assert.equal(readState(run).node_summaries.intake.risks[0].point, 'finding-1');
    handoff(run, 'first');
    const child = childOf(run, 'first');
    write(child, { verification_context: { issues_found: issues } });
    write(child, { nodes: { probe: { status: 'running' } }, node_summaries: { probe: { risks: [{ ...said, point: 'finding-1' }] } } });
    finish(child, { status: 'completed' });
    const adopted = handoff(run, 'first');
    assert.equal(adopted.code, 0, adopted.stdout + adopted.stderr);
    assert.deepEqual(readState(run).node_summaries.first.risks, back);
  }
  // Nor may the step that runs the sub-run name one of the run's own findings.
  const run = parent(t);
  write(run, { verification_context: { issues_found: issues } });
  const sent = write(run, { node_summaries: { first: { risks: [{ risk: 'The queue list is slow', tag: 'open', point: 'finding-1', holds: 'next' }] } } });
  assert.match(sent.stdout + sent.stderr, /it names no finding of the check, so it needs a why/);
});
