import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, OPERATOR, freeze, readState, scratch, verb, write } from '../helpers.mjs';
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
const PAST = '1 risk you already saw at an earlier checkpoint, under More details.';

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

/** The name the run recorded for the first open point of `node`. */
const nameOf = (run, node = 'draft') => readState(run).node_summaries[node].risks[0].point;
const detailsOf = run => ok(verb(['gate-brief', `--state=${run.state}`, '--node=final-approval', '--ask', '--details'])).stdout;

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
  assert.match(details, /The link may break\. → check it\b[\s\S]*The tone is uneven\. → rewrite the opening \(you already saw this one at an earlier checkpoint\)/);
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
    assert.doesNotMatch(question, /you already saw/);
  }
});

test('a stop risk is listed whole at every checkpoint', t => {
  const run = atLast(atFirst(t, [{ risk: 'The licence forbids publishing.', tag: 'stop' }]));
  const { question } = brief(run, 'final-approval');
  assert.deepEqual(listed(question), ['Recommends stopping: The licence forbids publishing.']);
  assert.doesNotMatch(question, /you already saw/);
});

test('a point shown earlier as a later step\'s to settle is listed once nothing settled it', t => {
  const run = atLast(atFirst(t, [{ ...TONE, tag: 'later', step: 'publish' }]));
  const { question } = brief(run, 'final-approval');
  assert.deepEqual(listed(question), [TONE.risk]);
  assert.doesNotMatch(question, /you already saw/);
});

test('a point the earlier question only counted is listed at the next', t => {
  const four = ['One fails.', 'Two fails.', 'Three fails.', 'Four fails.'].map(risk => ({ risk, tag: 'open' }));
  const { question } = brief(atLast(atFirst(t, four)), 'final-approval');
  assert.deepEqual(listed(question), ['Four fails.']);
  assert.ok(question.includes('3 risks you already saw at an earlier checkpoint, under More details.'), question);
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

test('what a driver reads holds the point as before, with its name', t => {
  const run = atLast(atFirst(t, [TONE]));
  const open = [{ risk: TONE.risk, change: TONE.change, node: 'draft', point: nameOf(run) }];
  assert.deepEqual(json(run, 'final-approval', '--checkpoint').risks.open, open);
  assert.deepEqual(json(run, 'final-approval', '--request').context.checkpoint.risks.open, open);
  const whole = brief(run, 'final-approval');
  assert.doesNotMatch(JSON.stringify(whole), /went_past/);
  const { panel } = gateBrief({ state: run.state, node: 'final-approval', form: 'checkpoint' });
  assert.equal(panel.question, whole.question, 'the panel names the question asked');
});

const REWORDED = { risk: 'The opening\'s uneven tone puts readers off.', tag: 'open', change: 'write a new opening' };

test('an open point gets a name of its words and change, and a copy in the same words gets the same one', t => {
  const run = atFirst(t, [TONE, { risk: 'Costs more.', tag: 'tradeoff' }, 'open: The index is missing.']);
  const [tone, cost, text] = readState(run).node_summaries.draft.risks;
  assert.match(tone.point, /^point-the-tone-is-uneven-[0-9a-f]{8}$/);
  assert.equal(Object.hasOwn(cost, 'point'), false, 'only an open point has one');
  assert.equal(text, 'open: The index is missing.', 'a string stays as sent');
  atLast(run, [{ ...TONE, risk: 'the tone is  uneven' }], {}, [{ ...TONE, change: 'drop the opening' }]);
  assert.equal(nameOf(run, 'publish'), tone.point);
  assert.notEqual(nameOf(run, 'side-note'), tone.point, 'a new change is a new point');
});

test('a point gone past and worded anew under its name stays gone past, and shows its newest words alone', t => {
  for (const later of ['publish', 'side-note']) {
    const run = atFirst(t, [TONE]);
    const sent = [{ ...REWORDED, point: nameOf(run) }];
    atLast(run, later === 'publish' ? sent : [], {}, later === 'publish' ? [] : sent);
    const { question } = brief(run, 'final-approval');
    assert.deepEqual(listed(question), [], later);
    assert.ok(question.includes(PAST), question);
    const details = detailsOf(run);
    assert.match(details, /The opening's uneven tone puts readers off\. → write a new opening \(you already saw this one at an earlier checkpoint\)/, later);
    assert.doesNotMatch(details, /The tone is uneven/, later);
    assert.deepEqual(json(run, 'final-approval', '--checkpoint').risks.open.map(each => [each.risk, each.node, each.point]), [[REWORDED.risk, later, nameOf(run)]], later);
  }
});

test('of two later wordings of one name the newest stands, by when its step finished', t => {
  const run = atFirst(t, [TONE]);
  const point = nameOf(run);
  atLast(run, [{ ...REWORDED, risk: 'The tone of the opening is still uneven.', point }], {}, [{ ...REWORDED, point }]);
  assert.deepEqual(json(run, 'final-approval', '--checkpoint').risks.open.map(each => each.node), ['publish']);
  // The step in front finished last, as one sent back does: its words are the newest.
  const at = (node, completed) => fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replace(new RegExp(`^( {4}${node}: \\{.*?completed: )[^,}]+`, 'm'), `$1${completed}`));
  at('publish', '2026-01-05T09:00:00Z');
  at('side-note', '2026-01-05T10:00:00Z');
  at('draft', '2026-01-05T08:00:00Z');
  assert.deepEqual(json(run, 'final-approval', '--checkpoint').risks.open.map(each => each.node), ['side-note']);
});

test('a later step\'s reading of a name stands whatever its tag: settled later, or settled', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  ok(write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Drafted.', risks: [TONE] } } }));
  const point = nameOf(run);
  for (const [tag, extra] of [['later', { step: 'publish' }], ['resolved', {}]]) {
    ok(write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.', risks: [{ ...REWORDED, tag, point, ...extra }] } } }));
    const { risks } = json(run, 'review-approval', '--checkpoint');
    assert.deepEqual([risks.open, risks[tag].map(each => [each.risk, each.point])], [[], [[REWORDED.risk, point]]], tag);
  }
});

test('a name the run has not recorded is dropped with a note, and the point is new', t => {
  const run = atFirst(t, [TONE]);
  const result = ok(write(run, { nodes: { 'side-note': { status: 'completed' } }, node_summaries: { 'side-note': { summary: 'Noted.', risks: [{ ...REWORDED, point: 'point-tone-1a2b3c4d' }, { risk: 'Fixed the tone.', tag: 'resolved', point: 'point-tone-1a2b3c4d' }] } } }));
  const [open, resolved] = readState(run).node_summaries['side-note'].risks;
  assert.match(open.point, /^point-the-opening-s-uneven-tone-/);
  assert.equal(Object.hasOwn(resolved, 'point'), false);
  const said = result.stdout + result.stderr;
  assert.ok(said.includes(`note: node_summaries.side-note.risks[0] names the point "point-tone-1a2b3c4d", which this run has not recorded; it is recorded as ${open.point}`), said);
  assert.match(said, /risks\[1\] names the point "point-tone-1a2b3c4d", which this run has not recorded; it is recorded without one/);
});

test('a name sent with a plainly different matter hides nothing: the item is a point of its own, with a warning', t => {
  for (const tag of ['open', 'resolved']) {
    const run = atFirst(t, [TONE]);
    const point = nameOf(run);
    ok(write(run, { nodes: { 'review-approval': { status: 'completed' } }, node_summaries: { 'review-approval': { decisions: [{ decision: 'Publish', by: 'operator', option: 'publish-draft', answered_by: OPERATOR, via: 'terminal' }] } } }));
    ok(write(run, { nodes: { 'side-note': { status: 'completed' } }, node_summaries: { 'side-note': { summary: 'Noted.' } } }));
    const { stderr } = ok(write(run, { nodes: { publish: { status: 'completed' } }, node_summaries: { publish: { summary: 'Published.', risks: [{ risk: 'The link may break.', tag, point }] } } }));
    assert.match(stderr, /^warning: point-name-other:publish — node_summaries\.publish\.risks\[0\], "The link may break\.", carries the name of the open point "The tone is uneven\.", and the two share no words: it is recorded as a point of its own\. Send a point's name only with the same matter$/m);
    const { question } = brief(run, 'final-approval');
    assert.deepEqual(listed(question), tag === 'open' ? ['The link may break.'] : []);
    assert.ok(question.includes(PAST), `${tag}: the first point stays open: ${question}`);
  }
});

test('a point\'s name is in what a driver compares, and in nothing a person reads', t => {
  const run = atFirst(t, [TONE]);
  const point = nameOf(run);
  atLast(run, [{ ...REWORDED, point }, { risk: 'The link may break.', tag: 'open' }]);
  const request = json(run, 'final-approval', '--request');
  assert.equal(request.context.checkpoint.risks.open[0].point, point);
  const { panel } = gateBrief({ state: run.state, node: 'final-approval', form: 'checkpoint' });
  const { context: _context, ...asked } = request;
  for (const [what, shown] of [['the question', brief(run, 'final-approval')], ['the plain question', brief(run, 'final-approval', 'plain')], ['More details', detailsOf(run)], ['the panel', panel], ['the request\'s own text', asked]]) {
    assert.doesNotMatch(JSON.stringify(shown), /point-the-/, what);
  }
  assert.doesNotMatch(fs.readFileSync(path.join(run.dir, 'dashboard-data.js'), 'utf8'), /point-the-/, 'the dashboard');
});

test('a run recorded before points had names is compared by words', t => {
  const run = atFirst(t, [TONE]);
  fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replace(/, point: point-[a-z0-9-]+|\n\s+point: point-[a-z0-9-]+/g, ''));
  assert.equal(nameOf(run), undefined);
  atLast(run, [TONE]);
  const { question } = brief(run, 'final-approval');
  assert.deepEqual(listed(question), []);
  assert.ok(question.includes(PAST), question);
});

// ---------------------------------------------------------------------------
// a point left for a later step
// ---------------------------------------------------------------------------

const LEFT = { risk: 'Readers on the old plan see no price.', tag: 'later', step: 'publish', change: 'the publish step writes what they see' };
const UNSAID = 'settle it now: it was left for Publish, which ended without saying what became of it';
const nodeBrief = (run, node) => ok(verb(['node-brief', `--state=${run.state}`, `--node=${node}`])).stdout;
const risksAt = (run, node = 'final-approval') => json(run, node, '--checkpoint').risks;
/** The first checkpoint continued, and the step beside it closed. */
const approve = run => {
  ok(write(run, { nodes: { 'review-approval': { status: 'completed' } }, node_summaries: { 'review-approval': { decisions: [{ decision: 'Publish', by: 'operator', option: 'publish-draft', answered_by: OPERATOR, via: 'terminal' }] } } }));
  ok(write(run, { nodes: { 'side-note': { status: 'completed' } }, node_summaries: { 'side-note': { summary: 'Noted.' } } }));
};
const publishes = (run, risks) => ok(write(run, { nodes: { publish: { status: 'completed' } }, node_summaries: { publish: { summary: 'Published.', ...(risks ? { risks } : {}) } } }));

test('the step a point is left for is told of it by name, and no other step is', t => {
  const run = atFirst(t, [LEFT]);
  const point = nameOf(run);
  assert.match(point, /^point-readers-on-the-old-plan-/, 'a point first recorded as a later step\'s has a name');
  assert.doesNotMatch(nodeBrief(run, 'side-note'), /^left for/m);
  approve(run);
  const lines = nodeBrief(run, 'publish').split('\n');
  const at = lines.indexOf(`left for this step: "${LEFT.risk}" (${point})`);
  assert.ok(at > 0, lines.join('\n'));
  assert.equal(lines[at + 1], 'say what became of each: send it in node_summaries.publish.risks under its point name, as resolved with what settled it as the change, or as open, followup or tradeoff');
});

test('what the later step says of the point is what the checkpoint shows, by name in new words, or in the same words with no name', t => {
  for (const sent of [{ risk: 'The old plan\'s readers now see their price.' }, { risk: LEFT.risk }]) {
    const run = atFirst(t, [LEFT]);
    const point = nameOf(run);
    approve(run);
    const settled = { ...sent, tag: 'resolved', change: 'the page names both plans' };
    const { stderr } = publishes(run, [sent.risk === LEFT.risk ? settled : { ...settled, point }]);
    assert.doesNotMatch(stderr, /point-unsaid/);
    assert.deepEqual(risksAt(run), { ...risksAt(run), open: [], later: [], resolved: [{ risk: sent.risk, change: settled.change, node: 'publish', point }] });
  }
});

test('in a run recorded before such points had names, the step that settled the point in the same words is the one shown', t => {
  const run = atFirst(t, [LEFT]);
  approve(run);
  publishes(run, [{ risk: LEFT.risk, tag: 'resolved', change: 'the page names both plans' }]);
  fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replace(/, point: point-[a-z0-9-]+|\n\s+point: point-[a-z0-9-]+/g, ''));
  assert.deepEqual([risksAt(run).open, risksAt(run).resolved], [[], [{ risk: LEFT.risk, change: 'the page names both plans', node: 'publish' }]]);
});

test('a point nobody spoke to stays open and says so, warned of once', t => {
  const run = atFirst(t, [LEFT]);
  const point = nameOf(run);
  approve(run);
  const { stderr } = publishes(run);
  assert.match(stderr, new RegExp(`^warning: point-unsaid:publish — the step completed without a word on what was left for it: "Readers on the old plan see no price\\." \\(${point}\\)\\.`, 'm'));
  assert.deepEqual(risksAt(run).open, [{ risk: LEFT.risk, change: UNSAID, node: 'draft', point }]);
  assert.match(detailsOf(run), new RegExp(`Readers on the old plan see no price\\. → ${UNSAID}`));
  assert.doesNotMatch(ok(write(run, { node_summaries: { publish: { headline: 'Published.' } } })).stderr, /point-unsaid/);
});

test('a point left for a step that was skipped says that it did not run', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  ok(write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Drafted.', risks: [{ ...LEFT, step: 'figures' }] } } }));
  ok(write(run, { nodes: { figures: { status: 'skipped' } } }));
  ok(write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.' } } }));
  assert.deepEqual(risksAt(run, 'review-approval').open.map(each => each.change), ['settle it now: it was left for Figures, which did not run']);
});

test('an open point a later step settles in the same words is settled, and a choice is not by a plain item', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  const choice = 'Your choice: Who may read it? → Everyone — no sign-in | Members — a sign-in first';
  ok(write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Drafted.', risks: [TONE, choice] } } }));
  ok(write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.', risks: [{ risk: TONE.risk, tag: 'resolved', change: 'rewritten' }, { risk: 'Who may read it?', tag: 'tradeoff' }] } } }));
  const { risks } = json(run, 'review-approval', '--checkpoint');
  assert.deepEqual([risks.open.filter(each => each.risk === TONE.risk), risks.resolved.map(each => each.change)], [[], ['rewritten']]);
  assert.equal(json(run, 'review-approval', '--request').choices?.length, 1, 'the choice is still asked');
});
