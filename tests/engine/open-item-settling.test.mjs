import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { FIXTURES, freeze, readDashboard, readState, scratch, verb, write } from '../helpers.mjs';
import { RISK_TAGS, riskOf, riskTagText } from '../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs';
import { moreDetails } from '../../plugins/maister/skills/workflow-engine/scripts/lib/checkpoint.mjs';

// An open item says who settles it. One a later step of the run settles is
// tagged `later` and names that step; the writer holds the name to the run's
// graph, and the gate reads it only while that step is still to run.

// draft → figures (guarded) → review → review-approval → publish → final-approval,
// with side-note beside the review.
const REVISE = path.join(FIXTURES, 'definitions/revise.yml');

const notesOf = result => `${result.stdout}\n${result.stderr}`.split('\n').filter(line => line.startsWith('note: '));

function checkpointOf(run, node) {
  const result = verb(['gate-brief', `--state=${run.state}`, `--node=${node}`, '--checkpoint']);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}

/** A run of the review loop whose draft closed with `risks`, at its first gate. */
function atReviewApproval(t, risks) {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  write(run, {
    nodes: { draft: { status: 'completed', values: { needs_figures: false } } },
    node_summaries: { draft: { summary: 'Drafted the document.', risks } },
  });
  write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed the draft.' } } });
  return run;
}

test('later is a risk tag, read with the step it names; one naming no step reads open', () => {
  assert.ok(RISK_TAGS.includes('later'));
  assert.deepEqual(riskOf({ risk: 'The limit is unchecked', tag: 'later', step: 'specification', change: 'validate it' }),
    { risk: 'The limit is unchecked', tag: 'later', change: 'validate it', step: 'specification' });
  assert.deepEqual(riskOf({ risk: 'The limit is unchecked', tag: 'later' }), { risk: 'The limit is unchecked', tag: 'open', change: null });
  assert.deepEqual(riskOf({ risk: 'The limit is unchecked', tag: 'later', step: '  ' }), { risk: 'The limit is unchecked', tag: 'open', change: null });
  assert.deepEqual(riskOf({ risk: 'Thin corpus', tag: 'open', step: 'specification' }), { risk: 'Thin corpus', tag: 'open', change: null }, 'a step is read on a later item only');
  assert.deepEqual(riskOf('later: specification: the limit is unchecked'), { risk: 'later: specification: the limit is unchecked', tag: 'open', change: null }, 'no string prefix reads as later');
  assert.equal(riskTagText(riskOf({ risk: 'x', tag: 'later', step: 'specification' })), 'later (specification)');
  assert.equal(riskTagText(riskOf({ risk: 'x', tag: 'tradeoff' })), 'tradeoff');
});

test('write-state: a later item naming a task step that runs after the node is kept as sent, with no note', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  const risks = [
    { risk: 'The figures are unlabelled', tag: 'later', step: 'publish', change: 'label each one' },
    { risk: 'The summary may run long', tag: 'later', step: 'side-note' },
  ];
  const result = write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Drafted.', risks } } });
  assert.deepEqual(notesOf(result), []);
  assert.deepEqual(readState(run).node_summaries.draft.risks, risks);
});

for (const [label, node, risk, reason] of [
  ['names no step', 'draft', { risk: 'x', tag: 'later' }, 'it names no step'],
  ['names a step the run does not have', 'draft', { risk: 'x', tag: 'later', step: 'release' }, 'its step "release" is no step of this run'],
  ['names a checkpoint', 'draft', { risk: 'x', tag: 'later', step: 'review-approval' }, 'its step "review-approval" is a checkpoint, which runs nothing'],
  ['names an earlier step', 'review', { risk: 'x', tag: 'later', step: 'draft' }, 'its step "draft" does not run after review'],
  ['names itself', 'draft', { risk: 'x', tag: 'later', step: 'draft' }, 'its step "draft" does not run after draft'],
]) {
  test(`write-state: a later item that ${label} is kept as open, with a note`, t => {
    const run = scratch(t);
    freeze(run, { definition: REVISE });
    const result = write(run, { node_summaries: { [node]: { summary: 'S.', risks: ['open: thin corpus', { ...risk, change: 'c' }] } } });
    assert.deepEqual(notesOf(result), [
      `note: kept node_summaries.${node}.risks[1] as open: ${reason}; a later item names a step of this run that runs after ${node}`,
    ]);
    assert.deepEqual(readState(run).node_summaries[node].risks, ['open: thin corpus', { risk: 'x', tag: 'open', change: 'c' }], 'the item stays, open, its step dropped');
  });
}

test('checkpoint: later items are grouped apart with the step and its title, and feed no suggestion or open count', t => {
  const run = atReviewApproval(t, [
    { risk: 'The figures are unlabelled.', tag: 'later', step: 'publish', change: 'label each one' },
    { risk: 'The tone is uneven.', tag: 'open', change: 'rewrite the opening' },
  ]);
  const checkpoint = checkpointOf(run, 'review-approval');
  assert.deepEqual(checkpoint.risks.later, [
    { risk: 'The figures are unlabelled.', change: 'label each one', node: 'draft', step: 'publish', step_title: 'Publish' },
  ]);
  assert.deepEqual(checkpoint.risks.open, [{ risk: 'The tone is uneven.', change: 'rewrite the opening', node: 'draft' }]);
  const revise = checkpoint.options.find(option => option.effect === 'revise');
  assert.deepEqual(revise.suggestions.map(each => each.label), ['The tone is uneven.'], 'a later item is nothing to ask a re-run for');
  assert.match(checkpoint.recommended.reason, /^the open item does not block /, 'one open item is counted, the later one is not');

  const details = moreDetails(checkpoint);
  assert.match(details, /\*\*Handled by a later step\*\*\n- Publish: The figures are unlabelled\. → label each one/);
  assert.match(details, /\*\*Open\*\*\n- The tone is uneven\. → rewrite the opening/);

  const oneline = verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--oneline']);
  assert.match(oneline.stdout, /later \(publish\): The figures are unlabelled\. → label each one/);
});

test('checkpoint: a later item whose step has finished or was skipped by the gate reads open', t => {
  const run = atReviewApproval(t, [
    { risk: 'The review checks the citations.', tag: 'later', step: 'review' },
    { risk: 'The figures step draws the chart.', tag: 'later', step: 'figures' },
    { risk: 'Publishing sets the licence.', tag: 'later', step: 'publish' },
  ]);
  assert.equal(readState(run).workflow.nodes.figures.status, 'skipped');
  const { risks } = checkpointOf(run, 'review-approval');
  assert.deepEqual(risks.later.map(each => each.step), ['publish']);
  assert.deepEqual(risks.open, [
    { risk: 'The review checks the citations.', node: 'draft' },
    { risk: 'The figures step draws the chart.', node: 'draft' },
  ], 'nothing settled them, so the person sees them');
});

test('dashboard: a later item is projected with its step and the step\'s title', t => {
  const run = atReviewApproval(t, [{ risk: 'The figures are unlabelled.', tag: 'later', step: 'publish' }]);
  const draft = readDashboard(run).phases.find(phase => phase.id === 'draft');
  assert.deepEqual(draft.risks, [{ risk: 'The figures are unlabelled.', tag: 'later', change: null, step: 'publish', step_title: 'Publish' }]);
});

test('node-brief: a step is told the task steps after it, the ids a later item may name', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  const brief = id => verb(['node-brief', `--state=${run.state}`, `--node=${id}`]).stdout.split('\n').filter(line => line.startsWith('later steps: '));
  assert.deepEqual(brief('draft'), ['later steps: figures, review, side-note, publish — the step a later risk names']);
  write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Drafted.' } } });
  assert.deepEqual(brief('review'), ['later steps: publish — the step a later risk names']);
});
