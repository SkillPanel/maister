import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ENGINE_DIR, FIXTURES, OPERATOR, delegating, freeze, readDashboard, readState, scratch, verb, write } from '../helpers.mjs';
import { keepAttempt } from '../../plugins/maister/skills/workflow-engine/scripts/lib/revise.mjs';
import { parse } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state-read.mjs';
import { unansweredRequests } from '../../plugins/maister/lib/state-scan.mjs';

// A revise sends a run back from a gate. The fixture is a review loop: draft,
// an optional figures step, review, then `review-approval`, whose revise
// re-runs the draft; `side-note` waits on the draft but not on the gate, and
// `final-approval`, after publish, can send the run back past the first gate.

const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const STRETCH = ['draft', 'figures', 'review', 'review-approval'];

/** A run whose first gate is the question now: everything before it has ended. */
function atGate(t, { figures = true, orchestrator = {} } = {}) {
  const run = scratch(t);
  freeze(run, { definition: REVISE, orchestrator });
  complete(run, { figures });
  return run;
}

/**
 * Complete the stretch before `review-approval`, as a run reaching it does;
 * `beside` lists more nodes completed with the steps that wait on the draft.
 */
function complete(run, { figures = true, beside = [] } = {}) {
  write(run, {
    nodes: { draft: { status: 'completed', values: { needs_figures: figures } } },
    node_summaries: {
      draft: { summary: 'Drafted the guide.', decisions: ['Wrote it for new operators'], risks: ['open: the intro repeats the title'] },
    },
  });
  write(run, { nodes: { figures: { status: figures ? 'completed' : 'skipped' }, 'side-note': { status: 'completed' }, ...Object.fromEntries(beside.map(id => [id, { status: 'completed' }])) } });
  write(run, {
    nodes: { review: { status: 'completed' } },
    node_summaries: { review: { summary: 'Reviewed the draft.', risks: ['open: section 2 contradicts the summary'] } },
  });
}

function revise(run, { node = 'review-approval', option = 'send-back', note = 'Tighten the intro', ...rest } = {}) {
  return verb(['gate-revise', `--state=${run.state}`, `--node=${node}`, `--option=${option}`], { note, ...rest });
}

/** Refused, and the state file byte-for-byte what it was. */
function refused(run, result, code) {
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.match(result.stderr, new RegExp(`^${code}: `));
  return result;
}

function unchanged(run, before) {
  assert.equal(fs.readFileSync(run.state, 'utf8'), before, 'a refusal leaves the file byte-identical');
}

// ---------------------------------------------------------------------------
// the reset
// ---------------------------------------------------------------------------

test('a revise resets exactly the stretch from its rerun node to the gate', t => {
  const run = atGate(t);
  const result = revise(run);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^revised: review-approval reruns=draft revision=1\/10 reset=draft,figures,review,review-approval$/m);

  const nodes = readState(run).workflow.nodes;
  for (const id of STRETCH) assert.equal(nodes[id].status, 'pending', `${id} is reset`);
  assert.equal(nodes['side-note'].status, 'completed', 'a side branch off the rerun node is left alone');
  assert.equal(nodes.publish.status, 'pending');
  assert.equal(Object.hasOwn(nodes.publish, 'attempt'), false, 'nothing downstream of the gate is touched');
});

test('a reset node loses its clocks and values and counts its attempt', t => {
  const run = atGate(t);
  revise(run);
  const nodes = readState(run).workflow.nodes;
  for (const id of STRETCH) {
    assert.equal(nodes[id].attempt, 2, id);
    assert.equal(Object.hasOwn(nodes[id], 'started'), false, id);
    assert.equal(Object.hasOwn(nodes[id], 'completed'), false, id);
  }
  assert.equal(Object.hasOwn(nodes.draft, 'values'), false, 'the next attempt records its own values');
  assert.deepEqual(nodes.draft.needs, [], 'the edges survive');
  assert.deepEqual(nodes['review-approval'].reruns, { 'send-back': 'draft' }, 'the gate keeps its targets');
});

test('the decision lands on the gate with the note, the attempt and its target', t => {
  const run = atGate(t);
  revise(run, { note: 'Tighten the intro\nand fix section 2', answered_by: 'marek', at: '2026-01-05T09:30:00Z' });
  const summary = readState(run).node_summaries['review-approval'];
  assert.equal(summary.status, 'pending', 'the gate summary mirrors the reset');
  assert.deepEqual(summary.decisions, [{
    option: 'send-back', answered_by: 'marek', at: '2026-01-05T09:30:00Z', attempt: 1, reruns: 'draft',
    note: 'Tighten the intro\nand fix section 2', decision: 'Send back with notes', by: 'operator', via: 'terminal', actor: { kind: 'person', id: 'marek' },
  }]);
});

test('without an at the writer stamps the decision; without a name it stamps the operator\'s own, answered in session', t => {
  const run = atGate(t);
  revise(run);
  const [decision] = readState(run).node_summaries['review-approval'].decisions;
  assert.equal(decision.answered_by, OPERATOR);
  assert.equal(decision.via, 'terminal');
  assert.match(decision.at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
});

test('a revise answered in a driven session is stamped with the driver\'s kind, as any answer is; a via the caller sends wins', t => {
  for (const kind of ['cockpit', 'dispatch']) {
    const run = atGate(t, { orchestrator: { driver: { kind, cwd: '/work' } } });
    const result = revise(run);
    assert.equal(result.code, 0, result.stderr);
    const [decision] = readState(run).node_summaries['review-approval'].decisions;
    assert.equal(decision.answered_by, OPERATOR);
    assert.equal(decision.via, kind, `a revise under a ${kind} driver`);
  }
  const run = atGate(t, { orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } });
  revise(run, { via: 'terminal' });
  assert.equal(readState(run).node_summaries['review-approval'].decisions[0].via, 'terminal');
});

test('the phases the stretch owned leave completed_phases; the others stay', t => {
  const run = atGate(t);
  assert.deepEqual(readState(run).orchestrator.completed_phases, ['draft', 'figures', 'review', 'side-note']);
  revise(run);
  assert.deepEqual(readState(run).orchestrator.completed_phases, ['side-note'], 'the writer derives the list from the reset');
  assert.equal(readState(run).orchestrator.started_phase, 'side-note');
});

test('a skipped guarded node in the stretch is reset too, and its guard is read again', t => {
  const run = atGate(t, { figures: false });
  revise(run);
  const nodes = readState(run).workflow.nodes;
  assert.equal(nodes.figures.status, 'pending');
  assert.equal(nodes.figures.attempt, 2);

  // The draft re-runs and now asks for figures: the run owes them.
  write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: true } } } });
  write(run, { task: { status: 'completed' } });
  const close = verb(['run-complete', `--state=${run.state}`]);
  assert.equal(close.code, 1);
  assert.match(close.stderr, /^run-nodes-unfinished: .*\bfigures\b/m);
});

test('the reset stretch is owed: a run closed mid-revision is refused, the rerun node first among them', t => {
  const run = atGate(t);
  revise(run);
  write(run, { task: { status: 'completed' } });
  const close = verb(['run-complete', `--state=${run.state}`]);
  assert.equal(close.code, 1);
  // `side-note`, outside the stretch, stays completed past the draft the revise
  // reset, so the close names that pair first and sends the run to the draft.
  assert.equal(close.stdout, 'RUN-FAILED: run-needs-unmet\n');
  assert.match(close.stderr, /^run-needs-unmet: .*side-note needs draft\..* run draft\b/m);
});

test('a gate further on resets the earlier gate inside its stretch, and that gate spends a revision too', t => {
  const run = atGate(t);
  write(run, { nodes: { 'review-approval': { status: 'completed' } } });
  write(run, { nodes: { publish: { status: 'completed' } }, node_summaries: { publish: { summary: 'Published.' } } });
  const result = revise(run, { node: 'final-approval', option: 'redo-draft' });
  assert.equal(result.code, 0, result.stderr);
  const nodes = readState(run).workflow.nodes;
  for (const id of [...STRETCH, 'side-note', 'publish', 'final-approval']) {
    assert.equal(nodes[id].status, 'pending', id);
    assert.equal(nodes[id].attempt, 2, id);
  }
});

test('a node an overlay placed inside the stretch is reset with it', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-revise-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const file of ['revise.yml', 'revise.md']) fs.copyFileSync(path.join(FIXTURES, 'definitions', file), path.join(dir, file));
  const overlay = path.join(dir, 'revise.overlay.yml');
  fs.writeFileSync(overlay, [
    'extends: review-loop', 'version: 1', 'add:',
    '  fact-check: {uses: "direct:fact-check", needs: [draft], before: [review]}', '',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'revise.overlay.md'), '# Overlay\n\n## `fact-check`\n\nCheck the facts.\n');

  const run = scratch(t);
  freeze(run, { definition: path.join(dir, 'revise.yml'), overlays: [overlay] });
  complete(run, { beside: ['fact-check'] });
  assert.equal(readState(run).workflow.nodes['fact-check'].status, 'completed');
  assert.equal(revise(run).code, 0);
  const nodes = readState(run).workflow.nodes;
  assert.equal(nodes['fact-check'].status, 'pending');
  assert.equal(nodes['fact-check'].attempt, 2);
});

/** A node's line as the file spells it, so a quoted count is told apart from an integer. */
function nodeLine(run, id) {
  return fs.readFileSync(run.state, 'utf8').split('\n').find(line => line.startsWith(`    ${id}: {`)) ?? '';
}

test('a reset node written again keeps its attempt an integer', t => {
  const run = atGate(t);
  revise(run);
  write(run, { nodes: { draft: { status: 'running' } } });
  assert.match(nodeLine(run, 'draft'), /[{ ]attempt: 2,/);
  assert.equal(readState(run).workflow.nodes.draft.attempt, 2);
});

// A step may record more on its entry than the keys the engine names: a list
// of sentences, a map holding one. The one-line reader hands such a collection
// back as its text, and every later write of the entry spells it as it stood.
const SENTENCES = {
  trade_offs: ['The intro repeats the title', 'Two figures, not three'],
  context: { why: 'The reviewer asked for it', pages: 3 },
};
const SENTENCES_ON_THE_LINE = ', trade_offs: ["The intro repeats the title", "Two figures, not three"], context: {why: "The reviewer asked for it", pages: 3}}';

test('a node whose entry holds quoted sentences is written again, reset by a revise and run a second time', t => {
  const run = atGate(t);
  write(run, { nodes: { draft: SENTENCES } });
  assert.ok(nodeLine(run, 'draft').endsWith(SENTENCES_ON_THE_LINE), nodeLine(run, 'draft'));

  // An ordinary write of the same entry, which re-serialises the line.
  const again = verb(['write-state', `--state=${run.state}`], { nodes: { draft: { status: 'completed' } } });
  assert.equal(again.code, 0, again.stderr);
  assert.ok(nodeLine(run, 'draft').endsWith(SENTENCES_ON_THE_LINE));

  const result = revise(run);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^revised: review-approval reruns=draft revision=1\/10 reset=draft,figures,review,review-approval$/m);
  const reset = readState(run).workflow.nodes.draft;
  assert.deepEqual([reset.status, reset.attempt, reset.trade_offs, reset.context], ['pending', 2, SENTENCES.trade_offs, SENTENCES.context]);
  assert.ok(nodeLine(run, 'draft').endsWith(SENTENCES_ON_THE_LINE), 'the reset moves nothing else on the line');

  // The second attempt: started, then closed with one sentence changed.
  write(run, { nodes: { draft: { status: 'running' } } });
  write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: true }, trade_offs: ['The intro is one line now'] } } });
  const closed = readState(run).workflow.nodes.draft;
  assert.deepEqual([closed.status, closed.trade_offs, closed.context], ['completed', ['The intro is one line now'], SENTENCES.context]);
});

test('a second revise counts on from the first, and its attempt stays an integer too', t => {
  const run = atGate(t);
  revise(run);
  write(run, { nodes: { draft: { status: 'running' } } });
  complete(run);
  const result = revise(run, { note: 'Round 2' });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /revision=2\/10/);
  write(run, { nodes: { draft: { status: 'running' } } });
  const nodes = readState(run).workflow.nodes;
  for (const id of STRETCH) {
    assert.match(nodeLine(run, id), /[{ ]attempt: 3,/, id);
    assert.equal(nodes[id].attempt, 3, id);
  }
});

test('an attempt a file already holds quoted is read as its number and written back bare', t => {
  const run = atGate(t);
  revise(run);
  fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replace(/([{ ]attempt: )2,/g, '$1"2",'));
  assert.match(nodeLine(run, 'review-approval'), /[{ ]attempt: "2",/);

  write(run, { task: { status: 'in_progress' } });
  assert.equal(readDashboard(run).phases.find(phase => phase.id === 'review-approval').attempt, 2,
    'a line nothing rewrote still projects the number');
  write(run, { nodes: { draft: { status: 'running' } } });
  assert.match(nodeLine(run, 'draft'), /[{ ]attempt: 2,/, 'the node\'s next write re-emits it as an integer');

  complete(run);
  const result = revise(run, { note: 'Round 2' });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /revision=2\/10/);
  for (const id of STRETCH) assert.match(nodeLine(run, id), /[{ ]attempt: 3,/, id);
});

test('the other counters a run records keep their type through the writes after a revise', t => {
  const run = atGate(t);
  write(run, { orchestrator: { auto_fix_attempts: { review: 2 } }, verification_context: { reverify_count: 1 } });
  revise(run);
  complete(run);
  write(run, {
    nodes: { 'review-approval': { status: 'completed' } },
    node_summaries: { 'review-approval': { decisions: [{ option: 'publish-draft', answered_by: 'operator', at: '2026-01-05T11:00:00Z' }] } },
    orchestrator: { auto_fix_attempts: { draft: 1 } },
    verification_context: { fixes_applied: ['tightened the intro'] },
  });
  const state = readState(run);
  assert.deepEqual(state.orchestrator.auto_fix_attempts, { review: 2, draft: 1 });
  assert.equal(state.verification_context.reverify_count, 1);
  assert.equal(state.node_summaries['review-approval'].decisions[0].attempt, 1);
});

test('the dashboard carries the attempt and the revise decision', t => {
  const run = atGate(t);
  revise(run);
  const phases = readDashboard(run).phases;
  const gate = phases.find(phase => phase.id === 'review-approval');
  assert.equal(gate.attempt, 2);
  assert.equal(gate.decisions[0].decision, 'Send back with notes', 'a gate answer reads by its option label');
  assert.equal(gate.decisions[0].by, 'operator');
  assert.equal(gate.decisions[0].note, 'Tighten the intro');
  assert.equal(Object.hasOwn(phases.find(phase => phase.id === 'publish'), 'attempt'), false, 'an untouched node carries no attempt');
});

// ---------------------------------------------------------------------------
// the driven fold, idempotence and the budget
// ---------------------------------------------------------------------------

test('after a driven fold the verb completes the recorded answer in place rather than adding a second', t => {
  const run = atGate(t, { orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } });
  write(run, {
    nodes: { 'review-approval': { status: 'completed' } },
    node_summaries: { 'review-approval': { decisions: [{ option: 'send-back', answered_by: 'cockpit:ana', at: '2026-01-05T09:40:00Z' }] } },
  });
  const result = revise(run, { note: 'Fix section 2' });
  assert.equal(result.code, 0, result.stderr);
  const summary = readState(run).node_summaries['review-approval'];
  assert.deepEqual(summary.decisions, [{
    option: 'send-back', answered_by: 'cockpit:ana', at: '2026-01-05T09:40:00Z', attempt: 1, reruns: 'draft', note: 'Fix section 2',
    decision: 'Send back with notes', by: 'operator',
  }]);
  assert.equal(readState(run).workflow.nodes.draft.status, 'pending');
});

test('a second call after the reset is refused, and the file is untouched', t => {
  const run = atGate(t);
  assert.equal(revise(run).code, 0);
  const before = fs.readFileSync(run.state, 'utf8');
  const again = refused(run, revise(run), 'revise-gate-not-current');
  assert.match(again.stderr, /it still waits on review/);
  unchanged(run, before);
});

test('a gate\'s safety ceiling is ten revisions: the eleventh is refused, and says none are left', t => {
  const run = atGate(t);
  for (let round = 1; round <= 10; round++) {
    const result = revise(run, { note: `Round ${round}` });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, new RegExp(`revision=${round}/10`));
    complete(run);
  }
  assert.equal(readState(run).workflow.nodes['review-approval'].attempt, 11);
  const before = fs.readFileSync(run.state, 'utf8');
  const result = refused(run, revise(run, { note: 'Round 11' }), 'revise-budget-exhausted');
  assert.match(result.stderr, /no revises are left at this checkpoint/);
  unchanged(run, before);

  // Every round's note is kept on the gate, in order, and an answer after them keeps them.
  write(run, {
    nodes: { 'review-approval': { status: 'completed' } },
    node_summaries: { 'review-approval': { decisions: [{ option: 'publish-draft', answered_by: 'operator', at: '2026-01-05T11:00:00Z' }] } },
  });
  const notes = readState(run).node_summaries['review-approval'].decisions.map(decision => decision.note ?? decision.option);
  assert.deepEqual(notes, [...Array.from({ length: 10 }, (_, i) => `Round ${i + 1}`), 'publish-draft']);
});

// ---------------------------------------------------------------------------
// the refusal register: every code raised, documented and provoked
// ---------------------------------------------------------------------------

const REFUSALS = [
  'revise-not-a-gate',
  'revise-option-unknown',
  'revise-note-missing',
  'revise-gate-not-current',
  'revise-budget-exhausted',
  'revise-stretch-has-subrun',
];

test('the refusal list is exactly the codes the verb raises', () => {
  const source = fs.readFileSync(path.join(ENGINE_DIR, 'scripts/lib/revise.mjs'), 'utf8');
  const raised = new Set([...source.matchAll(/refuse\('(revise-[a-z-]+)'/g)].map(match => match[1]));
  assert.deepEqual([...raised].sort(), [...REFUSALS].sort());
});

test('every refusal has a recovery row in the gates reference', () => {
  const skill = fs.readFileSync(path.join(ENGINE_DIR, 'references/gates.md'), 'utf8');
  for (const code of REFUSALS) {
    const row = skill.split('\n').find(line => line.startsWith('|') && line.includes(`\`${code}\``));
    assert.ok(row, `no refusal row names ${code}`);
    assert.ok(row.length > 160, `the row for ${code} is too short to tell an operator what to do`);
  }
});

test('provoked: a node that is not a gate, and an option that is not a revise', t => {
  const run = atGate(t);
  const before = fs.readFileSync(run.state, 'utf8');
  refused(run, revise(run, { node: 'review' }), 'revise-not-a-gate');
  refused(run, revise(run, { node: 'nowhere' }), 'revise-not-a-gate');
  const unknown = refused(run, revise(run, { option: 'publish-draft' }), 'revise-option-unknown');
  assert.match(unknown.stderr, /its revise options are send-back/);
  unchanged(run, before);
});

test('provoked: a revise without a note, or with an at that is not a stamp', t => {
  const run = atGate(t);
  const before = fs.readFileSync(run.state, 'utf8');
  refused(run, revise(run, { note: '   ' }), 'revise-note-missing');
  refused(run, revise(run, { at: 'yesterday' }), 'revise-note-missing');
  unchanged(run, before);
});

test('provoked: a gate the run has not reached, one already answered, one a driver is still asked', t => {
  const early = scratch(t);
  freeze(early, { definition: REVISE });
  refused(early, revise(early), 'revise-gate-not-current');

  const answered = atGate(t);
  write(answered, {
    nodes: { 'review-approval': { status: 'completed' } },
    node_summaries: { 'review-approval': { decisions: [{ option: 'publish-draft', answered_by: 'operator', at: '2026-01-05T10:00:00Z' }] } },
  });
  assert.match(refused(answered, revise(answered), 'revise-gate-not-current').stderr, /it is recorded completed/);

  const asked = atGate(t);
  fs.mkdirSync(path.join(asked.dir, 'gates'), { recursive: true });
  fs.writeFileSync(path.join(asked.dir, 'gates/review-approval.request.yml'), 'version: 1\nnode: review-approval\nanswer: null\n');
  write(asked, {
    orchestrator: { gate_pending: { node: 'review-approval', request: 'gates/review-approval.request.yml', since: '2026-01-05T09:00:00Z' } },
    nodes: { 'review-approval': { status: 'suspended' } },
  });
  assert.match(refused(asked, revise(asked), 'revise-gate-not-current').stderr, /a driver's answer is still awaited/);
});

test('provoked: a stretch that holds a sub-run, however the node line came to say so', t => {
  const run = atGate(t);
  fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replace('    figures: {kind: direct,', '    figures: {kind: workflow,'));
  const before = fs.readFileSync(run.state, 'utf8');
  refused(run, revise(run), 'revise-stretch-has-subrun');
  unchanged(run, before);
});

test('the verb reads its note from the run\'s own patch file and consumes it', t => {
  const run = atGate(t);
  const file = path.join(run.dir, '.state-patch.json');
  fs.writeFileSync(file, JSON.stringify({ note: 'From the file' }));
  const result = verb(['gate-revise', `--state=${run.state}`, '--node=review-approval', '--option=send-back', `--patch-file=${file}`]);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(fs.existsSync(file), false);
  assert.equal(readState(run).node_summaries['review-approval'].decisions[0].note, 'From the file');
});

// ---------------------------------------------------------------------------
// what the re-run reads, and what a resume finds
// ---------------------------------------------------------------------------

function priorContext(run) {
  const result = verb(['prior-context', `--state=${run.state}`]);
  assert.equal(result.code, 0, result.stderr);
  return result.stdout;
}

function resumeCheck(run) {
  return JSON.parse(verb(['resume-check', `--state=${run.state}`]).stdout);
}

test('prior-context carries the latest revise note under its own heading while the stretch re-runs', t => {
  const run = atGate(t);
  assert.doesNotMatch(priorContext(run), /Revision requested/);
  revise(run, { note: 'Fix section 2; tighten the intro' });
  const text = priorContext(run);
  assert.match(text, /^## Revision requested — review-approval$/m);
  assert.match(text, /re-run `draft` \(revision 1 at that checkpoint\)/);
  assert.match(text, /^Note: Fix section 2; tighten the intro$/m);
  assert.match(text, /### draft/, 'the previous attempt\'s summaries are still carried forward');

  // Answered past, the note is history and the section goes.
  complete(run);
  write(run, {
    nodes: { 'review-approval': { status: 'completed' } },
    node_summaries: { 'review-approval': { decisions: [{ option: 'publish-draft', answered_by: 'operator', at: '2099-01-01T00:00:01Z' }] } },
  });
  assert.doesNotMatch(priorContext(run), /Revision requested/);
});

test('resume-check names an open revise and whether its reset has happened', t => {
  const run = atGate(t);
  assert.equal(Object.hasOwn(resumeCheck(run), 'revision'), false, 'a run nobody sent back carries no revision');

  write(run, {
    nodes: { 'review-approval': { status: 'completed' } },
    node_summaries: { 'review-approval': { decisions: [{ option: 'send-back', answered_by: 'cockpit:ana', at: '2026-01-05T09:40:00Z' }] } },
  });
  assert.deepEqual(resumeCheck(run).revision,
    { gate: 'review-approval', option: 'send-back', reruns: 'draft', revision: 1, applied: false });

  revise(run, { note: 'Fix section 2' });
  assert.deepEqual(resumeCheck(run).revision,
    { gate: 'review-approval', option: 'send-back', reruns: 'draft', revision: 1, applied: true });
});

// ---------------------------------------------------------------------------
// what the re-run keeps
// ---------------------------------------------------------------------------

test('a re-run after a revise keeps the answers the user gave in the first attempt, and the re-asked gate counts them', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  const answer = (id, text) => ({ decision: text, by: 'operator', answered_by: 'marek', via: 'terminal', question_id: id, question: `Which ${id}?`, answer: text, as_recommended: true });
  write(run, {
    nodes: { draft: { status: 'completed', values: { needs_figures: false } } },
    node_summaries: { draft: { summary: 'Drafted the guide.', decisions: ['Wrote it for new operators', answer('audience', 'New operators'), answer('length', 'Short')] } },
  });
  write(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } });
  write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed the draft.' } } });
  const count = () => {
    const result = verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--checkpoint']);
    assert.equal(result.code, 0, result.stderr);
    return JSON.parse(result.stdout).decisions.operator.count;
  };
  assert.equal(count(), 2);

  assert.equal(revise(run).code, 0);
  // The draft re-runs with the note: it records what it settled this time, and the revision note.
  write(run, {
    nodes: { draft: { status: 'completed', values: { needs_figures: false } } },
    node_summaries: { draft: { summary: 'Redrafted the guide.', decisions: [{ decision: 'Cut the intro to one line', by: 'run' }, answer('note', 'Tighten the intro')] } },
  });
  write(run, { nodes: { figures: { status: 'skipped' } } });
  write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed again.' } } });

  const decisions = readState(run).node_summaries.draft.decisions;
  assert.deepEqual(decisions.filter(item => item.by === 'operator').map(item => item.question_id), ['audience', 'length', 'note']);
  assert.equal(count(), 3, 'the re-asked gate counts the first attempt\'s answers with the new one');
});

// ---------------------------------------------------------------------------
// the attempt copies a revise keeps
// ---------------------------------------------------------------------------

const SPEC_GATE = 'specification-approval';
const SPEC_REQUEST = `gates/${SPEC_GATE}.request.yml`;
const SPEC_EXPLAINER = 'implementation/spec-explainer.html';
const copyOf = (n, suffix) => `gates/attempts/${SPEC_GATE}.${n}.${suffix}`;

/** A development run at its specification checkpoint, every step before it completed with its delegates. */
function atSpecification(t, { driver = null } = {}) {
  const run = scratch(t, { name: '2026-01-05-attempts' });
  const graph = freeze(run, {
    definition: path.join(ENGINE_DIR, 'workflows', 'development.yml'), inputs: { task_description: 'Add a settings page' },
    ...(driver === null ? {} : { orchestrator: { driver } }),
  });
  const nodes = {};
  for (const node of graph.nodes) {
    if (node.id === SPEC_GATE) break;
    nodes[node.id] = { status: 'completed' };
  }
  write(run, delegating({ nodes }));
  return run;
}

function put(run, relative, text) {
  const file = path.join(run.dir, ...relative.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

const read = (run, relative) => fs.readFileSync(path.join(run.dir, ...relative.split('/')), 'utf8');
const kept = run => {
  try {
    return fs.readdirSync(path.join(run.dir, 'gates', 'attempts')).sort();
  } catch {
    return [];
  }
};

function specRequest(n) {
  return [
    'version: 1', `node: ${SPEC_GATE}`, 'kind: gate', `question: "Specification ${n}. Continue to implementation planning?"`,
    'answer: {option: revise-specification, note: "Cover the empty state", answered_by: operator, at: "2026-01-05T09:05:00Z"}', '',
  ].join('\n');
}

function reviseSpec(run) {
  const result = revise(run, { node: SPEC_GATE, option: 'revise-specification', note: 'Cover the empty state' });
  assert.equal(result.code, 0, result.stderr);
  return result;
}

test('a driven revise keeps the request and the explainer as they were, per attempt, and never overwrites a copy', t => {
  const run = atSpecification(t, { driver: { kind: 'dispatch', cwd: '/work' } });
  put(run, SPEC_REQUEST, specRequest(1));
  put(run, SPEC_EXPLAINER, '<!DOCTYPE html>\n<title>First</title>\n');
  const first = reviseSpec(run);
  assert.doesNotMatch(first.stdout + first.stderr, /revise-attempt-uncopied/);
  assert.equal(read(run, copyOf(1, 'request.txt')), specRequest(1));
  assert.equal(read(run, copyOf(1, 'spec-audit.explainer.html')), '<!DOCTYPE html>\n<title>First</title>\n');

  // The second attempt, asked and answered again, keeps its own copies beside the first.
  write(run, delegating({ nodes: { specification: { status: 'completed' }, 'spec-audit': { status: 'completed' } } }));
  put(run, SPEC_REQUEST, specRequest(2));
  put(run, SPEC_EXPLAINER, '<!DOCTYPE html>\n<title>Second</title>\n');
  put(run, copyOf(2, 'request.txt'), 'kept before\n');
  reviseSpec(run);
  assert.equal(read(run, copyOf(2, 'request.txt')), 'kept before\n', 'a copy on disk is never overwritten');
  assert.equal(read(run, copyOf(2, 'spec-audit.explainer.html')), '<!DOCTYPE html>\n<title>Second</title>\n');
  assert.equal(read(run, copyOf(1, 'spec-audit.explainer.html')), '<!DOCTYPE html>\n<title>First</title>\n');
  assert.ok(kept(run).every(name => !name.endsWith('.request.yml')), kept(run).join(', '));

  // No reader of live requests takes a copy for one.
  assert.doesNotMatch(read(run, 'gates/index.yml'), /attempts|request\.txt/);
  assert.deepEqual(unansweredRequests(run.dir), []);
  const card = readDashboard(run).phases.find(phase => phase.id === SPEC_GATE).gate;
  assert.equal(card.question, 'Specification 2. Continue to implementation planning?', 'the card reads the live request alone');
});

test('a revise asked in the terminal keeps the explainer alone; with neither file it copies nothing and warns nothing', t => {
  const run = atSpecification(t);
  put(run, SPEC_EXPLAINER, '<!DOCTYPE html>\n');
  const result = reviseSpec(run);
  assert.doesNotMatch(result.stdout + result.stderr, /revise-attempt-uncopied/);
  assert.deepEqual(kept(run), [`${SPEC_GATE}.1.spec-audit.explainer.html`]);

  const bare = atSpecification(t);
  const plain = reviseSpec(bare);
  assert.doesNotMatch(plain.stdout + plain.stderr, /revise-attempt-uncopied/);
  assert.deepEqual(kept(bare), []);
});

test('keepAttempt: held-approval copies under its own name and revision; a copy it cannot write is one warning', t => {
  const run = atSpecification(t);
  put(run, 'gates/held-approval.request.yml', 'version: 1\nnode: held-approval\nanswer: null\n');
  put(run, SPEC_EXPLAINER, '<!DOCTYPE html>\n');
  const doc = parse(fs.readFileSync(run.state, 'utf8'));
  assert.deepEqual(keepAttempt({ runDir: run.dir, doc, gate: 'held-approval', attempt: 3, stretch: ['spec-audit', SPEC_GATE] }), []);
  assert.deepEqual(kept(run), ['held-approval.3.request.txt', 'held-approval.3.spec-audit.explainer.html']);

  const blocked = atSpecification(t);
  put(blocked, 'gates/attempts', 'a file where the folder goes\n');
  put(blocked, SPEC_EXPLAINER, '<!DOCTYPE html>\n');
  const warnings = keepAttempt({ runDir: blocked.dir, doc, gate: SPEC_GATE, attempt: 1, stretch: ['spec-audit'] });
  assert.equal(warnings.length, 1, warnings.join('\n'));
  assert.match(warnings[0], new RegExp(`^revise-attempt-uncopied: gates/attempts/${SPEC_GATE}\\.1\\.spec-audit\\.explainer\\.html: `));
  const result = reviseSpec(blocked);
  assert.match(result.stdout + result.stderr, /revise-attempt-uncopied: /, 'the revise goes on and says so');
  assert.equal(readState(blocked).workflow.nodes.specification.status, 'pending');
});
