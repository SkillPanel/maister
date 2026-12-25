import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { FIXTURES, OPERATOR, freeze, scratch, verb, write } from '../helpers.mjs';
import { gateBrief } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-brief.mjs';

// An open point a person read at one checkpoint and went past is gathered
// again at the next when a step both close, or a later step, records it. The
// question asked in session counts it and More details lists it; what a driver
// reads still holds every point as it was.

// draft → figures (guarded) → review → review-approval → publish → final-approval,
// with side-note beside the review: `publish` waits on it, and it on the draft,
// so both gates gather the draft.
const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const TONE = { risk: 'The tone is uneven.', tag: 'open', change: 'rewrite the opening' };
const PAST = '1 open point you already went past, under More details.';

function ok(result) {
  assert.equal(result.code, 0, result.stderr);
  return result;
}

function atFirst(t, risks) {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  ok(write(run, {
    nodes: { draft: { status: 'completed', values: { needs_figures: false } } },
    node_summaries: { draft: { summary: 'Drafted the document.', risks } },
  }));
  ok(write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed the draft.' } } }));
  return run;
}

/** The first checkpoint continued, and the run brought to the last one, `publish` closing with `risks`. */
function atLast(run, risks = [], answer = {}, noted = []) {
  ok(write(run, {
    nodes: { 'review-approval': { status: 'completed' } },
    node_summaries: { 'review-approval': { decisions: [{ decision: 'Publish', by: 'operator', option: 'publish-draft', answered_by: OPERATOR, via: 'terminal', ...answer }] } },
  }));
  ok(write(run, { nodes: { 'side-note': { status: 'completed' } }, node_summaries: { 'side-note': { summary: 'Noted.', risks: noted } } }));
  ok(write(run, { nodes: { publish: { status: 'completed' } }, node_summaries: { publish: { summary: 'Published.', risks } } }));
  return run;
}

function brief(run, node, profile = 'rich') {
  return JSON.parse(ok(verb(['gate-brief', `--state=${run.state}`, `--node=${node}`, '--json', `--picker=${profile}`])).stdout);
}
const json = (run, node, form) => JSON.parse(ok(verb(['gate-brief', `--state=${run.state}`, `--node=${node}`, form])).stdout);

/** The open risks a question lists, without the bullet. */
function listed(question) {
  const lines = question.split('\n');
  const at = lines.findIndex(line => line.startsWith('Open risks'));
  if (at < 0) return [];
  const rest = lines.slice(at + 1);
  const end = rest.findIndex(line => !line.startsWith('- '));
  return rest.slice(0, end < 0 ? undefined : end).map(line => line.slice(2));
}

test('a point read at one checkpoint and gone past is counted at the next, not listed, and whole under More details', t => {
  const run = atFirst(t, [TONE]);
  assert.deepEqual(listed(brief(run, 'review-approval').question), [TONE.risk], 'the first checkpoint lists it');
  atLast(run, [{ risk: 'The link may break.', tag: 'open', change: 'check it' }]);
  for (const profile of ['rich', 'plain']) {
    const { question } = brief(run, 'final-approval', profile);
    assert.deepEqual(listed(question), ['The link may break.'], profile);
    assert.ok(question.split('\n').includes(PAST), `${profile}: ${question}`);
  }
  const details = ok(verb(['gate-brief', `--state=${run.state}`, '--node=final-approval', '--ask', '--details'])).stdout;
  assert.match(details, /The link may break\. → check it\b[\s\S]*The tone is uneven\. → rewrite the opening \(you already went past this one\)/);
});

test('a later step that repeats the point word for word is counted once', t => {
  const run = atLast(atFirst(t, [TONE]), [{ ...TONE, risk: 'the tone is  uneven' }]);
  const { question } = brief(run, 'final-approval');
  assert.deepEqual(listed(question), []);
  assert.ok(question.includes(PAST), question);
});

test('a point with a new text, or the same text with a new change, is new and listed', t => {
  const texts = atLast(atFirst(t, [TONE]), [{ ...TONE, risk: 'The tone puts readers off.' }]);
  assert.deepEqual(listed(brief(texts, 'final-approval').question), ['The tone puts readers off.']);
  // The closing step's change, or that of a step further back, whichever of the two the checkpoint shows.
  const renewed = [{ ...TONE, change: 'drop the opening' }];
  for (const run of [atLast(atFirst(t, [TONE]), renewed), atLast(atFirst(t, [TONE]), [], {}, renewed)]) {
    const { question } = brief(run, 'final-approval');
    assert.deepEqual(listed(question), [TONE.risk]);
    assert.doesNotMatch(question, /already went past/);
  }
});

test('a stop risk is listed whole at every checkpoint', t => {
  const run = atLast(atFirst(t, [{ risk: 'The licence forbids publishing.', tag: 'stop' }]));
  const { question } = brief(run, 'final-approval');
  assert.deepEqual(listed(question), ['Recommends stopping: The licence forbids publishing.']);
  assert.doesNotMatch(question, /already went past/);
});

test('a point shown earlier as a later step\'s to settle is listed once nothing settled it', t => {
  const run = atLast(atFirst(t, [{ ...TONE, tag: 'later', step: 'publish' }]));
  const { question } = brief(run, 'final-approval');
  assert.deepEqual(listed(question), [TONE.risk]);
  assert.doesNotMatch(question, /already went past/);
});

test('a point the earlier question only counted is listed at the next', t => {
  const four = ['One fails.', 'Two fails.', 'Three fails.', 'Four fails.'].map(risk => ({ risk, tag: 'open' }));
  const { question } = brief(atLast(atFirst(t, four)), 'final-approval');
  assert.deepEqual(listed(question), ['Four fails.']);
  assert.ok(question.includes('3 open points you already went past, under More details.'), question);
});

test('only a person\'s own answer goes past a point: one given on their behalf leaves it listed', t => {
  const run = atLast(atFirst(t, [TONE]), [], { actor: { kind: 'coordinator', id: 'coordinator-1' }, on_behalf_of: 'dana' });
  assert.deepEqual(listed(brief(run, 'final-approval').question), [TONE.risk]);
});

test('a checkpoint sent back lists the point again when it is asked again', t => {
  const run = atFirst(t, [TONE]);
  ok(verb(['gate-revise', `--state=${run.state}`, '--node=review-approval', '--option=send-back'], { note: 'Shorten it' }));
  ok(write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Shortened.', risks: [TONE] } } }));
  ok(write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed again.' } } }));
  assert.deepEqual(listed(brief(run, 'review-approval').question), [TONE.risk]);
});

test('what a driver reads holds the point as before, with no key added', t => {
  const run = atLast(atFirst(t, [TONE]));
  const open = [{ risk: TONE.risk, change: TONE.change, node: 'draft' }];
  assert.deepEqual(json(run, 'final-approval', '--checkpoint').risks.open, open);
  assert.deepEqual(json(run, 'final-approval', '--request').context.checkpoint.risks.open, open);
  const whole = brief(run, 'final-approval');
  assert.doesNotMatch(JSON.stringify(whole), /went_past/);
  const { panel } = gateBrief({ state: run.state, node: 'final-approval', form: 'checkpoint' });
  assert.equal(panel.question, whole.question, 'the panel names the question asked');
});
