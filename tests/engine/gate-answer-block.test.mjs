import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, freeze, readState, scratch, verb, write } from '../helpers.mjs';
import { refreshIndex } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-index.mjs';

// A driven session may record a gate's answer by copying the answer file's
// block onto the gate's summary — `answer: {option, note, answered_by, at, via,
// actor, on_behalf_of}` — rather than writing it flat. The writer folds that
// block into one decision, as it folds the flat form, keeping the note for the
// revise that follows; a block it cannot read as a gate answer is refused. A
// state written before the fold, the block kept and the gate completed with no
// decision, is reported by resume-check rather than walked past.

const OPTIONAL = path.join(FIXTURES, 'definitions/optional-step.yml');
const GATE = 'specification-approval';
const NOTE = 'Split the export section into two screens.';
const BLOCK = {
  option: 'revise-specification',
  note: NOTE,
  answered_by: 'dana',
  at: '2026-01-05T09:05:00Z',
  via: 'cockpit',
  actor: { kind: 'coordinator', id: 'c-1' },
  on_behalf_of: 'dana',
};

/** The optional-step run under a driver, its specification written, the gate the question now. */
function atGate(t) {
  const run = scratch(t);
  freeze(run, { definition: OPTIONAL, orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } });
  write(run, {
    nodes: { specification: { status: 'completed' } },
    node_summaries: { specification: { summary: 'Wrote the specification.' } },
  });
  return run;
}

/** One `write-state` of `patch`, refused or not. */
const send = (run, patch) => verb(['write-state', `--state=${run.state}`], patch);

const summaryOf = run => readState(run).node_summaries[GATE];

/** The gate completed with `answer` on its summary, through the writer. */
function answered(run, answer) {
  return send(run, { nodes: { [GATE]: { status: 'completed' } }, node_summaries: { [GATE]: { answer } } });
}

function revise(run, input) {
  return verb(['gate-revise', `--state=${run.state}`, `--node=${GATE}`, '--option=revise-specification'], input);
}

/** The gate completed with the block on its summary, as a state written before the fold holds it. */
function unfoldedState(run) {
  const block = [
    `  ${GATE}:`,
    '    headline: "Revise: the specification."',
    '    answer:',
    '      option: revise-specification',
    `      note: "${NOTE}"`,
    '      answered_by: dana',
    '      at: "2026-01-05T09:05:00Z"',
    '      via: cockpit',
    '    status: completed',
    '',
  ].join('\n');
  const text = fs.readFileSync(run.state, 'utf8')
    .replace(new RegExp(`^( {4}${GATE}: \\{kind: gate, status: )pending`, 'm'), '$1completed');
  fs.writeFileSync(run.state, `${text}${block}`);
}

function resumeCheck(run) {
  const result = verb(['resume-check', `--state=${run.state}`, '--no-open']);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('an answer block on a gate summary is folded into one decision, its provenance and note kept, the block gone', t => {
  const run = atGate(t);
  const result = answered(run, BLOCK);
  assert.equal(result.code, 0, result.stderr);
  const summary = summaryOf(run);
  assert.equal(Object.hasOwn(summary, 'answer'), false);
  assert.equal(summary.decisions.length, 1, JSON.stringify(summary.decisions));
  const [decision] = summary.decisions;
  assert.equal(decision.option, 'revise-specification');
  assert.equal(decision.note, NOTE);
  assert.equal(decision.answered_by, 'dana');
  assert.equal(decision.at, '2026-01-05T09:05:00Z');
  assert.equal(decision.via, 'cockpit');
  assert.deepEqual(decision.actor, { kind: 'coordinator', id: 'c-1' });
  assert.equal(decision.on_behalf_of, 'dana');
  assert.equal(decision.by, 'operator');
});

test('a block for a continue sets the gate\'s values as a decision would, and a stray grants is dropped', t => {
  const run = atGate(t);
  const result = answered(run, { option: 'continue-to-planning', answered_by: 'dana', at: '2026-01-05T09:05:00Z', via: 'cockpit', grants: ['x'] });
  assert.equal(result.code, 0, result.stderr);
  const state = readState(run);
  assert.equal(state.workflow.nodes[GATE].values.audit_enabled, false);
  const [decision] = state.node_summaries[GATE].decisions;
  assert.equal(decision.option, 'continue-to-planning');
  assert.equal(Object.hasOwn(decision, 'grants'), false);
});

test('a revise after the folded block applies, taking the block\'s note when the patch file carries none', t => {
  const run = atGate(t);
  assert.equal(answered(run, BLOCK).code, 0);
  const result = revise(run, {});
  assert.equal(result.code, 0, result.stderr);
  const state = readState(run);
  const decisions = state.node_summaries[GATE].decisions;
  assert.equal(decisions.length, 1, JSON.stringify(decisions));
  assert.equal(decisions[0].attempt, 1);
  assert.equal(decisions[0].note, NOTE);
  assert.equal(decisions[0].answered_by, 'dana');
  assert.equal(decisions[0].at, '2026-01-05T09:05:00Z');
  assert.equal(state.workflow.nodes.specification.status, 'pending');
});

test('a note in the patch file wins over the one the block carried', t => {
  const run = atGate(t);
  assert.equal(answered(run, BLOCK).code, 0);
  const result = revise(run, { note: 'Keep the export section whole.' });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(summaryOf(run).decisions[0].note, 'Keep the export section whole.');
});

for (const [name, answer, reason] of [
  ['no option', { note: NOTE, answered_by: 'dana' }, /holds no option, not an option id/],
  ['an option that is not text', { option: 3 }, /holds the option 3, not an option id/],
  ['a blank option', { option: '  ' }, /not an option id/],
  ['a question set\'s answers', { option: 'revise-specification', answers: { q1: 'a' } }, /carries answers, which a gate's answer does not/],
  ['an unknown key', { option: 'revise-specification', reason: 'x' }, /carries reason, which a gate's answer does not/],
]) {
  test(`a block with ${name} is refused state-gate-answer-invalid, naming the flat form, the state file byte-identical`, t => {
    const run = atGate(t);
    const before = fs.readFileSync(run.state, 'utf8');
    const result = answered(run, answer);
    assert.equal(result.code, 1, result.stdout + result.stderr);
    const [line] = result.stderr.split('\n');
    assert.match(line, /^state-gate-answer-invalid: the answer recorded for specification-approval is not a gate answer: /);
    assert.match(line, reason);
    assert.match(line, /Send it flat — "answer": "<option id>" with answered_by, at and via beside it/);
    assert.equal(fs.readFileSync(run.state, 'utf8'), before);
  });
}

test('the flat form folds as before', t => {
  const run = atGate(t);
  const result = send(run, {
    nodes: { [GATE]: { status: 'completed' } },
    node_summaries: { [GATE]: { answer: 'continue-to-audit', answered_by: 'dana', at: '2026-01-05T09:05:00Z', via: 'cockpit' } },
  });
  assert.equal(result.code, 0, result.stderr);
  const summary = summaryOf(run);
  for (const key of ['answer', 'answered_by', 'at', 'via']) assert.equal(Object.hasOwn(summary, key), false, key);
  const [decision] = summary.decisions;
  assert.equal(decision.option, 'continue-to-audit');
  assert.equal(decision.answered_by, 'dana');
  assert.equal(Object.hasOwn(decision, 'note'), false);
});

test('a block written with editor tools is folded by the re-validation that closes the gate\'s row', t => {
  const run = atGate(t);
  const gates = path.join(run.dir, 'gates');
  fs.mkdirSync(gates, { recursive: true });
  const request = path.join(gates, `${GATE}.request.yml`);
  const head = [
    'version: 1',
    `node: ${GATE}`,
    'kind: approval',
    'question: "Specification complete. Continue?"',
    'multiple: false',
    'options:',
    '  - {id: continue-to-audit, label: "Continue to the audit"}',
    '  - {id: revise-specification, label: "Revise the specification"}',
    'asked_at: "2026-01-05T09:00:00Z"',
  ].join('\n');
  fs.writeFileSync(request, `${head}\nanswer: null\n`);
  refreshIndex(run.dir);
  write(run, {
    orchestrator: { gate_pending: { node: GATE, request: `gates/${GATE}.request.yml`, since: '2026-01-05T09:00:00Z' } },
    nodes: { [GATE]: { status: 'suspended' } },
  });
  fs.writeFileSync(request, `${head}\nanswer:\n  option: revise-specification\n  note: "${NOTE}"\n  answered_by: dana\n  at: "2026-01-05T09:05:00Z"\n  via: cockpit\n`);
  const text = fs.readFileSync(run.state, 'utf8')
    .replace(/^ {2}gate_pending: .*$/m, '  gate_pending: null')
    .replace(new RegExp(`^( {4}${GATE}: \\{kind: gate, status: )suspended`, 'm'), '$1completed');
  fs.writeFileSync(run.state, `${text}  ${GATE}:\n    answer:\n      option: revise-specification\n      note: "${NOTE}"\n`
    + '      answered_by: dana\n      at: "2026-01-05T09:05:00Z"\n      via: cockpit\n    status: completed\n');
  write(run, {});
  const summary = summaryOf(run);
  assert.equal(Object.hasOwn(summary, 'answer'), false);
  assert.equal(summary.decisions.length, 1);
  assert.equal(summary.decisions[0].option, 'revise-specification');
  assert.equal(summary.decisions[0].note, NOTE);

  const result = revise(run, {});
  assert.equal(result.code, 0, result.stderr);
  assert.equal(summaryOf(run).decisions[0].attempt, 1);
});

test('resume-check: a completed gate holding an unfolded block is reported, pointing to the flat write and gate-revise', t => {
  const run = atGate(t);
  unfoldedState(run);
  const report = resumeCheck(run);
  assert.deepEqual(report.unfolded_answer, { gate: GATE, option: 'revise-specification' });
  assert.equal(report.revision.gate, GATE);
  assert.equal(report.revision.option, 'revise-specification');
  assert.equal(report.revision.applied, false);
  assert.match(report.next, /^the answer at specification-approval is not recorded: write node_summaries\.specification-approval flat through write-state — \{"answer": "revise-specification"/);
  assert.match(report.next, /then run gate-revise --node=specification-approval --option=revise-specification with the note, before anything else/);
  assert.doesNotMatch(report.next, /; run gate-revise/);

  // The gate-revise it names is refused until the answer is recorded.
  const early = revise(run, { note: NOTE });
  assert.equal(early.code, 1);
  assert.match(early.stderr, /^revise-gate-not-current: /);

  // The flat write records it; the block stays beside the decision and is no longer reported.
  const flat = send(run, { node_summaries: { [GATE]: { answer: 'revise-specification', answered_by: 'dana', at: '2026-01-05T09:05:00Z', via: 'cockpit' } } });
  assert.equal(flat.code, 0, flat.stderr);
  const after = resumeCheck(run);
  assert.equal(Object.hasOwn(after, 'unfolded_answer'), false);
  assert.equal(after.revision.applied, false);
  assert.match(after.next, /^run gate-revise --node=specification-approval --option=revise-specification with the note before anything else/);

  const applied = revise(run, { note: NOTE });
  assert.equal(applied.code, 0, applied.stderr);
  assert.equal(summaryOf(run).decisions.at(-1).note, NOTE);
  assert.equal(resumeCheck(run).revision.applied, true);
});

test('resume-check: an unfolded continue is reported with the flat write alone', t => {
  const run = atGate(t);
  unfoldedState(run);
  fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replace('      option: revise-specification', '      option: continue-to-planning'));
  const report = resumeCheck(run);
  assert.deepEqual(report.unfolded_answer, { gate: GATE, option: 'continue-to-planning' });
  assert.equal(Object.hasOwn(report, 'revision'), false);
  assert.match(report.next, /\{"answer": "continue-to-planning", .* from its answer block — before anything else/);
  assert.doesNotMatch(report.next, /gate-revise/);
});

test('a block a revise already applied, re-sent beside its decision, is dropped rather than folded into a second answer', t => {
  const run = atGate(t);
  assert.equal(answered(run, BLOCK).code, 0);
  assert.equal(revise(run, {}).code, 0);
  const decisions = summaryOf(run).decisions;
  const result = send(run, { node_summaries: { [GATE]: { answer: BLOCK, decisions } } });
  assert.equal(result.code, 0, result.stderr);
  const summary = summaryOf(run);
  assert.equal(Object.hasOwn(summary, 'answer'), false);
  assert.deepEqual(summary.decisions, decisions);
});
