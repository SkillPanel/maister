import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { FIXTURES, freeze, readDashboard, readState, scratch, verb, write } from '../helpers.mjs';
import { RISK_TAGS, pointName, riskOf, riskTagText } from '../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs';
import { QUESTION_MAX, moreDetails } from '../../plugins/maister/skills/workflow-engine/scripts/lib/checkpoint.mjs';

/** An open point as the writer records it: with its name. */
const named = risk => ({ ...risk, point: pointName(risk) });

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
  assert.deepEqual(readState(run).node_summaries.draft.risks, risks.map(named));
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
    assert.deepEqual(readState(run).node_summaries[node].risks, ['open: thin corpus', named({ risk: 'x', tag: 'open', change: 'c' })], 'the item stays, open, its step dropped');
  });
}

test('checkpoint: later items are grouped apart with the step and its title, and feed no suggestion or open count', t => {
  const run = atReviewApproval(t, [
    { risk: 'The figures are unlabelled.', tag: 'later', step: 'publish', change: 'label each one' },
    { risk: 'The tone is uneven.', tag: 'open', change: 'rewrite the opening' },
  ]);
  const checkpoint = checkpointOf(run, 'review-approval');
  assert.deepEqual(checkpoint.risks.later, [
    named({ risk: 'The figures are unlabelled.', change: 'label each one', node: 'draft', step: 'publish', step_title: 'Publish' }),
  ]);
  assert.deepEqual(checkpoint.risks.open, [named({ risk: 'The tone is uneven.', change: 'rewrite the opening', node: 'draft' })]);
  const revise = checkpoint.options.find(option => option.effect === 'revise');
  assert.deepEqual(revise.suggestions.map(each => each.label), ['The tone is uneven.'], 'a later item is nothing to ask a re-run for');
  assert.equal(checkpoint.recommended.reason, 'the open item does not block going on', 'one open item is counted, the later one is not');

  const details = moreDetails(checkpoint);
  assert.match(details, /\*\*Handled by a later step\*\*\n- Publish: The figures are unlabelled\. → label each one/);
  assert.match(details, /\*\*Open\*\*\n- The tone is uneven\. → rewrite the opening/);

  const oneline = verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--oneline']);
  assert.match(oneline.stdout, /later \(publish\): The figures are unlabelled\. → label each one/);
});

function pickerOf(run, node, profile) {
  const result = verb(['gate-brief', `--state=${run.state}`, `--node=${node}`, '--json', `--picker=${profile}`]);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('glance: what a later step handles is one counted line after the open risks, never a list, on both pickers', t => {
  const one = atReviewApproval(t, [
    { risk: 'The figures are unlabelled.', tag: 'later', step: 'publish', change: 'label each one' },
    { risk: 'The tone is uneven.', tag: 'open', change: 'rewrite the opening' },
  ]);
  for (const profile of ['rich', 'plain']) {
    const question = pickerOf(one, 'review-approval', profile).question.split('\n');
    assert.deepEqual(question.slice(question.indexOf('Open risks:'), -1), ['Open risks:', '- The tone is uneven.', '1 handled by a later step, under More details.'], profile);
    assert.ok(!question.join('\n').includes('figures are unlabelled'), `${profile}: the item itself stays in the full brief`);
  }

  const two = atReviewApproval(t, [
    { risk: 'The figures are unlabelled.', tag: 'later', step: 'publish' },
    { risk: 'The summary may run long.', tag: 'later', step: 'side-note' },
  ]);
  const alone = pickerOf(two, 'review-approval', 'rich').question.split('\n');
  assert.ok(alone.includes('2 handled by a later step, under More details.'), alone.join('\n'));
  assert.ok(!alone.some(line => line.startsWith('Open risks')), 'with nothing open, the count stands alone');

  const none = atReviewApproval(t, [{ risk: 'The tone is uneven.', tag: 'open' }]);
  for (const profile of ['rich', 'plain']) {
    const picker = pickerOf(none, 'review-approval', profile);
    assert.doesNotMatch(picker.question, /handled by a later step/);
  }
});

test('glance: the count of what a later step handles fits the rich question\'s limit, and the open risk stays shown or counted', t => {
  // Done, Next, the stories and one open risk fill the question close to its limit.
  const stories = Array.from({ length: 11 }, (_, index) => `Story ${index + 1}: a reader finds chapter ${index + 1} from the contents page, and the page says which part of the book it opens`);
  const draft = risks => {
    const run = scratch(t);
    freeze(run, { definition: REVISE });
    write(run, {
      nodes: { draft: { status: 'completed', values: { needs_figures: false } } },
      node_summaries: { draft: { summary: 'Drafted the document.', stories, risks } },
    });
    write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed the draft.' } } });
    return pickerOf(run, 'review-approval', 'rich').question;
  };
  const open = { risk: 'The tone is uneven.', tag: 'open', change: 'rewrite the opening' };
  const full = draft([open]);
  assert.ok(full.length <= QUESTION_MAX, `${full.length} characters`);
  assert.ok(full.split('\n').includes('- The tone is uneven.'), full);

  const counted = draft([open, { risk: 'The figures are unlabelled.', tag: 'later', step: 'publish' }]);
  assert.ok(counted.length <= QUESTION_MAX, `${counted.length} characters`);
  const lines = counted.split('\n');
  assert.ok(lines.includes('1 handled by a later step, under More details.'), counted);
  assert.ok(lines.includes('- The tone is uneven.') || lines.includes('Open risks: 1, under More details.'), `the open risk is never lost\n${counted}`);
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
    { ...named({ risk: 'The review checks the citations.', node: 'draft' }), change: 'settle it now: it was left for Review, which ended without saying what became of it' },
    { ...named({ risk: 'The figures step draws the chart.', node: 'draft' }), change: 'settle it now: it was left for Figures, which did not run' },
  ], 'nothing settled them, so the person sees them');
});

// ---------------------------------------------------------------------------
// One matter, two steps of the stretch: the later step's reading stands
// ---------------------------------------------------------------------------

/** A run of the review loop at its first gate, the draft and the review each closed with its own risks. */
function bothClosed(t, draftRisks, reviewRisks) {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Drafted the document.', risks: draftRisks } } });
  write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed the draft.', risks: reviewRisks } } });
  return run;
}

test('checkpoint: a later step\'s later item replaces an earlier step\'s open item in the same words', t => {
  const run = bothClosed(t,
    [{ risk: 'The figures are unlabelled.', tag: 'open', change: 'label each one' }, { risk: 'The tone is uneven.', tag: 'open', change: 'rewrite the opening' }],
    // The same words, apart from case and the closing stop; the change is the later step's own.
    [{ risk: 'the figures are unlabelled', tag: 'later', step: 'publish', change: 'publishing labels each figure' }]);
  const checkpoint = checkpointOf(run, 'review-approval');
  assert.deepEqual(checkpoint.risks.later, [
    // It carries the name the matter got when the draft raised it.
    { ...named({ risk: 'The figures are unlabelled.', change: 'label each one' }), risk: 'the figures are unlabelled', change: 'publishing labels each figure', node: 'review', step: 'publish', step_title: 'Publish' },
  ]);
  assert.deepEqual(checkpoint.risks.open, [named({ risk: 'The tone is uneven.', change: 'rewrite the opening', node: 'draft' })], 'the matter is no longer among what the person weighs');
  const revise = checkpoint.options.find(option => option.effect === 'revise');
  assert.deepEqual(revise.suggestions.map(each => each.label), ['The tone is uneven.'], 'and is nothing to ask a re-run for');
  assert.equal(checkpoint.recommended.reason, 'the open item does not block going on', 'one open item is counted');

  const details = moreDetails(checkpoint);
  assert.equal(details.match(/figures are unlabelled/gi).length, 1, 'the full brief names it once');
  assert.match(details, /\*\*Handled by a later step\*\*\n- Publish: the figures are unlabelled → publishing labels each figure/);
  const plain = verb(['gate-brief', `--state=${run.state}`, '--node=review-approval']).stdout;
  assert.equal(plain.match(/figures are unlabelled/gi).length, 1, 'and so does the brief as text');
});

test('checkpoint: a later item in other words replaces nothing, so both are shown', t => {
  const run = bothClosed(t,
    [{ risk: 'The figures are unlabelled.', tag: 'open', change: 'label each one' }],
    [{ risk: 'No figure carries a label yet.', tag: 'later', step: 'publish', change: 'publishing labels each figure' }]);
  const { risks } = checkpointOf(run, 'review-approval');
  assert.deepEqual(risks.open.map(each => each.risk), ['The figures are unlabelled.'], 'the person sees one item too many, never one too few');
  assert.deepEqual(risks.later.map(each => each.risk), ['No figure carries a label yet.']);
});

test('checkpoint: an earlier step\'s later item gives way to a later step\'s open item in the same words', t => {
  const run = bothClosed(t,
    [{ risk: 'The figures are unlabelled.', tag: 'later', step: 'publish', change: 'publishing labels each figure' }],
    [{ risk: 'The figures are unlabelled.', tag: 'open', change: 'label each one before publishing' }]);
  const { risks } = checkpointOf(run, 'review-approval');
  assert.deepEqual(risks.later, [], 'the later step read it again and found nothing settles it');
  assert.deepEqual(risks.open, [named({ risk: 'The figures are unlabelled.', change: 'label each one before publishing', node: 'review' })]);
});

test('checkpoint: a later item whose step has already run replaces nothing', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: true } } }, node_summaries: { draft: { summary: 'Drafted the document.', risks: [{ risk: 'The figures are unlabelled.', tag: 'open', change: 'label each one' }] } } });
  write(run, { nodes: { figures: { status: 'completed' } }, node_summaries: { figures: { summary: 'Drew the figures.', risks: [{ risk: 'The figures are unlabelled.', tag: 'later', step: 'review' }] } } });
  write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed the draft.' } } });
  const { risks } = checkpointOf(run, 'review-approval');
  assert.deepEqual(risks.later, [], 'the review has run, and nothing says it settled the matter');
  assert.deepEqual(risks.open, [named({ risk: 'The figures are unlabelled.', change: 'label each one', node: 'draft' })], 'so it is shown open, once');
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

// ---------------------------------------------------------------------------
// An open item names the option that settles it and the note it would send
// ---------------------------------------------------------------------------

function refused(run, patch) {
  const result = verb(['write-state', `--state=${run.state}`], patch);
  assert.equal(result.code, 1, result.stdout);
  return result;
}

test('an open item is read with the option that settles it and the note it would send, and no other tag is', () => {
  assert.deepEqual(riskOf({ risk: 'The tone is uneven', tag: 'open', change: 'rewrite the opening', option: 'send-back', note: 'Rewrite the opening.\nKeep the rest.' }),
    { risk: 'The tone is uneven', tag: 'open', change: 'rewrite the opening', option: 'send-back', note: 'Rewrite the opening. Keep the rest.' });
  assert.deepEqual(riskOf({ risk: 'The tone is uneven', tag: 'open', option: '', note: null }), { risk: 'The tone is uneven', tag: 'open', change: null });
  assert.deepEqual(riskOf({ risk: 'Ships late', tag: 'tradeoff', option: 'send-back', note: 'n' }), { risk: 'Ships late', tag: 'tradeoff', change: null });
});

for (const [key, value, allowed] of [
  ['option', 3, 'the id of the gate option that settles it, as a string'],
  ['note', ['rewrite'], 'the note that option would send, as a string'],
]) {
  test(`refusal: state-summary-item-invalid — an open item's ${key} that is not text`, t => {
    const run = scratch(t);
    freeze(run, { definition: REVISE });
    const result = refused(run, { node_summaries: { draft: { summary: 'S.', risks: [{ risk: 'x', tag: 'open', [key]: value }] } } });
    assert.match(result.stderr, /^state-summary-item-invalid: node_summaries\.draft\.risks\[0\]\./);
    assert.ok(result.stderr.includes(`risks[0].${key} is ${JSON.stringify(value)}, which is not ${allowed}. Nothing was written.`), result.stderr);
  });
}

test('write-state: an option no checkpoint after the node offers is dropped with a note, and the item stays open with its note', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  const result = write(run, { node_summaries: { draft: { summary: 'S.', risks: [
    { risk: 'The tone is uneven.', tag: 'open', option: 'refine', note: 'Rewrite the opening.' },
    { risk: 'The licence is unset.', tag: 'open', option: 'redo-draft' },
    { risk: 'The title is long.', tag: 'open', option: 'send-back' },
  ] } } });
  assert.deepEqual(notesOf(result), [
    'note: dropped the option "refine" of node_summaries.draft.risks[0]: no checkpoint after draft offers it; the item stays open',
  ]);
  assert.deepEqual(readState(run).node_summaries.draft.risks, [
    named({ risk: 'The tone is uneven.', tag: 'open', note: 'Rewrite the opening.' }),
    named({ risk: 'The licence is unset.', tag: 'open', option: 'redo-draft' }),
    named({ risk: 'The title is long.', tag: 'open', option: 'send-back' }),
  ], 'an option of either checkpoint after the step is kept');
});

test('checkpoint: an open item carries its option only when this gate offers it, and its own note is the revise\'s suggested note', t => {
  const run = atReviewApproval(t, [
    { risk: 'The tone is uneven.', tag: 'open', change: 'rewrite the opening', option: 'send-back', note: 'Rewrite the opening in plain words' },
    { risk: 'The licence is unset.', tag: 'open', option: 'redo-draft', note: 'Set the licence' },
    { risk: 'The title is long.', tag: 'open', change: 'cut it to six words' },
  ]);
  const checkpoint = checkpointOf(run, 'review-approval');
  assert.deepEqual(checkpoint.risks.open, [
    named({ risk: 'The tone is uneven.', change: 'rewrite the opening', node: 'draft', option: 'send-back', note: 'Rewrite the opening in plain words' }),
    named({ risk: 'The licence is unset.', node: 'draft', note: 'Set the licence' }),
    named({ risk: 'The title is long.', change: 'cut it to six words', node: 'draft' }),
  ], 'the option of a later checkpoint is not this gate\'s to name');
  const revise = checkpoint.options.find(option => option.id === 'send-back');
  assert.deepEqual(revise.suggestions.map(each => [each.label, each.description, each.note]), [
    ['The tone is uneven.', 'rewrite the opening', 'Rewrite the opening in plain words'],
    ['The licence is unset.', 'Set the licence', 'Set the licence'],
    ['The title is long.', 'cut it to six words', 'The title is long — cut it to six words'],
  ]);
  assert.match(moreDetails(checkpoint), /- The tone is uneven\. → rewrite the opening \(settled by "Send back with notes"\)\n- The licence is unset\.\n/);
});

test('checkpoint: an open item naming one of a gate\'s two revises is suggested under that one alone', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-two-revises-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const definition = path.join(dir, 'two-revises.yml');
  fs.writeFileSync(definition, [
    'name: two-revises',
    'version: 1',
    'nodes:',
    '  draft:',
    '    uses: direct:draft',
    '    needs: []',
    '  figures:',
    '    uses: direct:figures',
    '    needs: [draft]',
    '  approval:',
    '    type: gate',
    '    needs: [figures]',
    '    ask: "Figures complete. Continue?"',
    '    options:',
    '      go-on: continue',
    '      redo-draft: {effect: revise, reruns: draft}',
    '      redo-figures: {effect: revise, reruns: figures}',
    '      halt: stop',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'two-revises.md'), '# Two revises\n\n## `draft`\n\nWrite the draft.\n\n## `figures`\n\nDraw the figures.\n');
  const run = scratch(t);
  freeze(run, { definition });
  write(run, { nodes: { draft: { status: 'completed' } }, node_summaries: { draft: { summary: 'Drafted.', risks: [{ risk: 'The tone is uneven.', tag: 'open', option: 'redo-draft', note: 'Rewrite the opening' }] } } });
  write(run, { nodes: { figures: { status: 'completed' } }, node_summaries: { figures: { summary: 'Drew the figures.', risks: [
    { risk: 'The chart has no legend.', tag: 'open', option: 'redo-figures', note: 'Add a legend' },
    { risk: 'The colours are close.', tag: 'open', change: 'use the high-contrast set' },
  ] } } });
  const { options } = checkpointOf(run, 'approval');
  const notes = id => options.find(option => option.id === id).suggestions.map(each => each.note);
  assert.deepEqual(notes('redo-figures'), ['Add a legend', 'The colours are close — use the high-contrast set']);
  assert.deepEqual(notes('redo-draft'), ['The colours are close — use the high-contrast set', 'Rewrite the opening'], 'the figures\' own item is not offered under the draft\'s revise');
});
