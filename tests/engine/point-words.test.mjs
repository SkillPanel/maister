import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { FIXTURES, freeze, readDashboard, readState, scratch, verb, write } from '../helpers.mjs';
import { lastWords } from '../../plugins/maister/skills/workflow-engine/scripts/lib/settled-points.mjs';

// What a step's words on a point do in the write that sends them, and when a
// person's acceptance is over.

const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const RISK = 'Deleting a customer drops their invoices';
const X = { risk: RISK, tag: 'open', harm: 'data', left: 'tried', change: 'keep them' };
const PLAIN = { risk: RISK, tag: 'open', change: 'keep them' };
const PROOF = 'invoice.test.mjs passes';
const ID = 'review-findings-1';
const TAKEN = { decision: 'Leave it', by: 'operator', question_id: ID, question: `${RISK} — how should it be settled?`, answer: 'Accept the risk and list it', chosen: ['accept-risk'], recommended: 'Fix it', as_recommended: false };

function ok(result) {
  assert.equal(result.code, 0, result.stderr);
  return result.stdout + result.stderr;
}
const summary = (risks, more = {}) => ({ summary: 'Wrote it.', headline: 'Wrote it.', ...(risks === undefined ? {} : { risks }), ...more });
function started(t) {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  return run;
}
const draft = (run, risks, more) => ok(write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: summary(risks, more) } }));
const review = (run, risks, more) => ok(write(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' }, review: { status: 'completed' } }, node_summaries: { review: summary(risks, more) } }));
const risksOf = (run, id) => readState(run).node_summaries[id]?.risks ?? [];
const tags = (run, id) => risksOf(run, id).map(risk => [risk.tag, risk.harm]);
const pointOf = run => risksOf(run, 'draft')[0].point;
const checkpoint = (run, node = 'review-approval') => {
  const { risks } = JSON.parse(ok(verb(['gate-brief', `--state=${run.state}`, `--node=${node}`, '--checkpoint'])));
  return Object.fromEntries(['open', 'tradeoff', 'resolved'].map(tag => [tag, (risks[tag] ?? []).map(risk => risk.risk)]));
};
const onPage = run => readDashboard(run).phases.flatMap(phase => (phase.risks ?? []).map(risk => [phase.id, risk.accepted ? 'accepted' : risk.tag]));
/** The run ended, and what the close says of its risks. */
function ended(run) {
  ok(write(run, { nodes: { 'review-approval': { status: 'completed' } }, node_summaries: { 'review-approval': { decisions: [{ option: 'publish-draft' }] } } }));
  ok(write(run, { nodes: { publish: { status: 'completed' } }, node_summaries: { publish: { summary: 'Published.' } } }));
  ok(write(run, { nodes: { 'final-approval': { status: 'completed' } }, node_summaries: { 'final-approval': { decisions: [{ option: 'close' }] } }, task: { status: 'completed' } }));
  return said(run);
}
const said = run => ok(verb(['run-complete', `--state=${run.state}`])).split('\n').filter(line => line.startsWith('say under')).map(line => line.replace(/, in these words: .*/, ''));

const OPEN_ONLY = { open: [RISK], tradeoff: [], resolved: [] };
/** The point got worse: a marked one in its words, one without a mark in what it would take as well. */
const WORSE = `${RISK}, and now their payments too`;
const worseThan = item => (item === X ? { ...item, risk: WORSE } : { ...item, change: 'now payments go too' });
const WORSE_ONLY = item => ({ ...OPEN_ONLY, open: [worseThan(item).risk] });
const SETTLEMENTS = {
  accepted: run => review(run, [{ risk: RISK, tag: 'tradeoff', point: pointOf(run), accepted: ID }], { decisions: [TAKEN] }),
  resolved: run => review(run, [{ risk: RISK, tag: 'resolved', proof: PROOF }]),
};

test('an acceptance is over when its step is sent back: the point is open, and the old answer accepts nothing in the new attempt', t => {
  for (const item of [X, PLAIN]) {
    const run = started(t);
    draft(run, [item]);
    SETTLEMENTS.accepted(run);
    assert.deepEqual(checkpoint(run), { open: [], tradeoff: [RISK], resolved: [] });
    assert.deepEqual(onPage(run), [['review', 'accepted']]);
    const said = ok(verb(['gate-revise', `--state=${run.state}`, '--node=review-approval', '--option=send-back'], { note: 'Try again' }));
    assert.ok(said.includes(`review was sent back, so the acceptance under ${ID} is an earlier attempt's`), said);
    // It stands once: a marked point where it was last said to be open, any other at the last step that lists it.
    assert.deepEqual(onPage(run), [[item === X ? 'draft' : 'review', 'open']]);
    ok(write(run, { nodes: { draft: { status: 'running' } } }));
    draft(run, [item]);
    const old = readState(run).node_summaries.review.decisions;
    review(run, [{ risk: RISK, tag: 'tradeoff', accepted: ID }], { decisions: old });
    assert.deepEqual(checkpoint(run), OPEN_ONLY);
    // A new answer accepts it, under a question of its own.
    const next = 'review-findings-2';
    review(run, [{ risk: RISK, tag: 'tradeoff', accepted: next }], { decisions: [{ ...TAKEN, question_id: next }] });
    assert.deepEqual(checkpoint(run), { open: [], tradeoff: [RISK], resolved: [] });
    assert.deepEqual(ended(run), ['say under Done']);
  }
});

test('an acceptance is over when another step raises the point in new words, and not when it sends its list once more', t => {
  for (const item of [X, PLAIN]) {
    const run = started(t);
    draft(run, [item]);
    SETTLEMENTS.accepted(run);
    draft(run, risksOf(run, 'draft'));
    assert.deepEqual(checkpoint(run).tradeoff, [RISK]);
    if (item === X) {
      // Another way to mend it is nothing new to read.
      draft(run, [{ ...item, change: 'keep them for a year' }]);
      assert.deepEqual(checkpoint(run), { open: [], tradeoff: [RISK], resolved: [] });
    }
    const note = draft(run, [{ ...worseThan(item), ...(item === X ? { point: pointOf(run) } : {}) }]);
    if (item === PLAIN) assert.ok(note.includes(`draft raises the point anew in this write, after it was accepted under ${ID}`), note);
    assert.deepEqual(checkpoint(run), WORSE_ONLY(item));
    assert.equal(onPage(run).some(([, tag]) => tag === 'accepted'), false);
    assert.equal(ended(run).includes('say under Done'), false);
  }
});

test('the engine puts no old acceptance back over a point another step has raised since', t => {
  const worse = (item, run) => [{ ...worseThan(item), ...(item === X ? { point: pointOf(run) } : {}) }];
  const last = [[], [{ risk: 'The button is grey', tag: 'followup' }], [{ risk: RISK, tag: 'tradeoff' }]];
  for (const item of [X, PLAIN]) {
    for (const risks of last) {
      const run = started(t);
      draft(run, [item]);
      SETTLEMENTS.accepted(run);
      draft(run, worse(item, run));
      const note = review(run, risks);
      if (item === PLAIN) assert.ok(note.includes(`under ${ID} on review, and draft lists it as open and may have raised it since, so it is not taken for accepted`), note);
      // Of a marked point the record says it, whatever the step's own list holds.
      if (item === PLAIN) assert.equal(risksOf(run, 'review').some(risk => risk.accepted), false);
      assert.equal(onPage(run).some(([, tag]) => tag === 'accepted'), false);
      assert.ok(onPage(run).some(([id, tag]) => (item === X || id === 'draft') && tag === 'open'));
      if (risks !== last[2]) assert.deepEqual(checkpoint(run).open, [worseThan(item).risk]);
      assert.equal(ended(run).includes('say under Done'), false);
    }
    // The same while the second step still runs.
    const run = started(t);
    draft(run, [item]);
    ok(write(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' }, review: { status: 'running' } } }));
    ok(write(run, { node_summaries: { review: { risks: [{ risk: RISK, tag: 'tradeoff', accepted: ID }], decisions: [TAKEN] } } }));
    ok(write(run, { node_summaries: { draft: { risks: worse(item, run) } } }));
    review(run, []);
    assert.deepEqual(checkpoint(run), WORSE_ONLY(item));
  }
  // Settled in between and raised again, the old acceptance hides no point on the dashboard.
  const run = started(t);
  draft(run, [X]);
  SETTLEMENTS.accepted(run);
  SETTLEMENTS.resolved(run);
  draft(run, worse(X, run));
  review(run, [{ risk: RISK, tag: 'tradeoff', accepted: ID }]);
  assert.ok(onPage(run).some(([id, tag]) => id === 'draft' && tag === 'open'));
  // With nothing raised since, a list that leaves it out keeps it.
  const kept = started(t);
  draft(kept, [X]);
  SETTLEMENTS.accepted(kept);
  review(kept, []);
  assert.deepEqual(checkpoint(kept).tradeoff, [RISK]);
});

test('after a send-back an acceptance under the same id counts when it is later or its question is in other words, another issue of that number included', t => {
  const issue = description => ({ verification_context: { node: 'review', cycle: 1, issues_found: [{ id: 1, severity: 'warning', source: 'code_risk', description, fixable: true, risky: false, fixed: false }] } });
  const asks = (title, at) => ({ ...TAKEN, question: `${title} — how should it be settled?`, ...(at ? { at } : {}) });
  const at = seconds => new Date(Date.now() + seconds * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
  const OTHER = 'Anyone can open the export';
  const cases = [[RISK, at(-5), RISK, at(60), true], [RISK, undefined, OTHER, undefined, true], [RISK, undefined, RISK, undefined, false]];
  for (const [first, was, second, now, counts] of cases) {
    const run = started(t);
    draft(run, []);
    ok(write(run, issue(first)));
    review(run, [{ risk: first, tag: 'tradeoff', point: 'finding-1', accepted: ID }], { decisions: [asks(first, was)] });
    assert.deepEqual(risksOf(run, 'review').map(risk => risk.accepted), [ID]);
    ok(verb(['gate-revise', `--state=${run.state}`, '--node=review-approval', '--option=send-back'], { note: 'Try again' }));
    draft(run, []);
    ok(write(run, { ...issue(second), nodes: { review: { status: 'running' } } }));
    const note = review(run, [{ risk: second, tag: 'tradeoff', point: 'finding-1', accepted: ID }], { decisions: [asks(second, now)] });
    assert.deepEqual(risksOf(run, 'review').map(risk => [risk.risk, risk.tag, risk.accepted]), [[second, counts ? 'tradeoff' : 'open', counts ? ID : undefined]], note);
    if (!counts) assert.ok(note.includes(`nothing tells the answer under ${ID} from the one given in an earlier attempt of review. Ask again under a new id where the risk is still to be left as it is`), note);
    // Sent once more with the old answer beside it, each stays its own attempt's.
    const { decisions } = readState(run).node_summaries.review;
    review(run, risksOf(run, 'review'), { decisions });
    assert.deepEqual(checkpoint(run)[counts ? 'tradeoff' : 'open'], [second]);
  }
});

test('an acceptance that does not take the name of an open point it shares its words with is told so, and named it is shown once', t => {
  const claim = { risk: RISK, tag: 'tradeoff', accepted: ID };
  const claimed = item => {
    const run = started(t);
    draft(run, [item]);
    ok(write(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' }, review: { status: 'running' } }, node_summaries: { review: { risks: [item] } } }));
    ok(write(run, { node_summaries: { review: { decisions: [TAKEN] } } }));
    return { run, note: review(run, [claim]), point: pointOf(run) };
  };
  const { run, note, point } = claimed(PLAIN);
  assert.ok(note.includes(`still open from earlier steps: "${RISK}" (${point})`), note);
  assert.ok(note.includes('or it is still shown as open'), note);
  review(run, [{ ...claim, point }]);
  assert.deepEqual(onPage(run), [['review', 'accepted']]);
  // The question names a marked point by its words: nothing is left to say.
  const marked = claimed(X);
  assert.equal(marked.note.includes('still open from earlier steps'), false, marked.note);
  assert.deepEqual(onPage(marked.run), [['review', 'accepted']]);
});

test('the items of one first write are judged against each other: open and marked wins', t => {
  for (const tag of ['resolved', 'tradeoff', 'followup']) {
    const run = started(t);
    const note = draft(run, [X, { risk: RISK, tag }]);
    assert.deepEqual(tags(run, 'draft'), [['open', 'data']]);
    assert.ok(note.includes(`this write sends it both open and ${tag}`), note);
  }
  // The mark on the settled copy counts as well, and so does its order.
  const run = started(t);
  draft(run, [{ risk: RISK, tag: 'resolved', harm: 'data' }, PLAIN]);
  assert.deepEqual(tags(run, 'draft'), [['open', 'data']]);
  // Without a mark both stand, as they did.
  const plain = started(t);
  draft(plain, [PLAIN, { risk: RISK, tag: 'resolved' }]);
  assert.deepEqual(tags(plain, 'draft'), [['open', undefined], ['resolved', undefined]]);
});

test('a point sent open and accepted in one write is open, but for a marked one in the words and with the harm that were known', t => {
  for (const [item, risk] of [[X, WORSE], [PLAIN, RISK]]) {
    const run = started(t);
    draft(run, [item]);
    const point = pointOf(run);
    const note = review(run, [{ ...item, point, risk }, { risk: 'Lost invoices are left as they are', tag: 'tradeoff', point, accepted: ID }], { decisions: [TAKEN] });
    assert.ok(note.includes(item === X ? 'stays open: the question did not hold all there is to read of it. To close it, ask the p' : 'this write sends it both open and accepted'), note);
    assert.deepEqual(checkpoint(run), { ...OPEN_ONLY, open: [risk] });
    assert.equal(onPage(run).some(([, tag]) => tag === 'accepted'), false);
    assert.equal(ended(run).includes('say under Done'), false);
  }
  const known = started(t);
  draft(known, [X]);
  const note = review(known, [X, { risk: RISK, tag: 'tradeoff', accepted: ID }], { decisions: [TAKEN] });
  assert.equal(note.includes('so it stays open') || note.includes('both open and accepted'), false, note);
  assert.deepEqual(checkpoint(known), { open: [], tradeoff: [RISK], resolved: [] });
});

test('a checkpoint\'s own answer accepts no marked point its question does not name', t => {
  const close = { nodes: { 'review-approval': { status: 'completed' } } };
  for (const claim of [{ risk: RISK, tag: 'tradeoff', accepted: 'review-approval' }]) {
    const run = started(t);
    draft(run, [X]);
    review(run, []);
    ok(write(run, { ...close, node_summaries: { 'review-approval': { decisions: [{ option: 'publish-draft' }], risks: [claim] } } }));
    assert.deepEqual(tags(run, 'review-approval'), [['open', 'data']]);
    assert.equal(risksOf(run, 'review-approval')[0].accepted, undefined);
    ok(write(run, { nodes: { publish: { status: 'completed' } }, node_summaries: { publish: { summary: 'Published.' } } }));
    assert.deepEqual(checkpoint(run, 'final-approval').open, [RISK]);
  }
});

test('the strongest harm recorded for a point counts, and a note says what was kept', t => {
  for (const harm of ['access', 'data', 'money', 'promise']) {
    const run = started(t);
    draft(run, [{ ...X, harm }]);
    const note = draft(run, [{ ...X, harm: 'fault' }]);
    assert.deepEqual(tags(run, 'draft'), [['open', harm]]);
    assert.ok(note.includes(`recorded harm ${harm} on node_summaries.draft.risks[0], the gravest said of the point, not fault`), note);
  }
  // One of the four is not swapped for another, and a fault may become one of them.
  const run = started(t);
  draft(run, [X]);
  review(run, [{ ...X, harm: 'money' }]);
  assert.deepEqual(tags(run, 'review'), [['open', 'data']]);
  const worse = started(t);
  draft(worse, [{ ...X, harm: 'fault' }]);
  review(worse, [{ ...X, harm: 'money' }]);
  assert.deepEqual(tags(worse, 'review'), [['open', 'money']]);
});

test('an accepted risk settles only the marked points its question names, and the note says how to ask', t => {
  const other = { risk: 'Admins can read private notes', tag: 'open', harm: 'access' };
  const run = started(t);
  draft(run, [X, other]);
  const [first, second] = risksOf(run, 'draft').map(risk => risk.point);
  const claims = [{ risk: X.risk, tag: 'tradeoff', point: first, accepted: ID }, { risk: other.risk, tag: 'tradeoff', point: second, accepted: ID }];
  const note = review(run, claims, { decisions: [{ ...TAKEN, question: 'The button is grey — how should it be settled?' }] });
  assert.deepEqual(tags(run, 'review'), [['open', 'data'], ['open', 'access']]);
  assert.ok(note.includes(`the question ${ID} does not hold its words, and it is marked harm data`), note);
  assert.deepEqual(checkpoint(run).tradeoff, []);
  assert.equal(onPage(run).some(([, tag]) => tag === 'accepted'), false);

  // Asked in the words of one, it settles that one; under the point's name in other words, none.
  const named = started(t);
  draft(named, [X, other]);
  review(named, claims, { decisions: [TAKEN] });
  assert.deepEqual(risksOf(named, 'review').map(risk => [risk.tag, risk.accepted]), [['tradeoff', ID], ['open', undefined]]);
  const under = `review-findings-${second}`;
  const byName = started(t);
  draft(byName, [X, other]);
  review(byName, [{ ...claims[1], accepted: under }], { decisions: [{ ...TAKEN, question_id: under, question: 'Who may read them? — how should it be settled?' }] });
  assert.deepEqual(risksOf(byName, 'review').map(risk => [risk.tag, risk.accepted, risk.harm]), [['open', undefined, 'access']]);
  assert.deepEqual(checkpoint(byName).open.sort(), [X.risk, other.risk].sort());

  // A point left as a choice is held to the same.
  const choice = started(t);
  draft(choice, [{ risk: 'Which way to sort', tag: 'open', left: 'choice' }]);
  review(choice, [{ risk: 'Which way to sort', tag: 'tradeoff', accepted: ID }], { decisions: [TAKEN] });
  assert.deepEqual(risksOf(choice, 'review').map(risk => [risk.tag, risk.left]), [['open', 'choice']]);
});

test('an unmarked risk may still be linked by the session, one to an answer', t => {
  const run = started(t);
  draft(run, []);
  const note = review(run, ['The queue stays', 'The list stays'].map(risk => ({ risk, tag: 'tradeoff', accepted: ID })), { decisions: [TAKEN] });
  assert.deepEqual(risksOf(run, 'review').map(risk => [risk.tag, risk.accepted]), [['tradeoff', ID], ['open', undefined]]);
  assert.ok(note.includes(`the answer under ${ID} accepts one risk, "The queue stays". Ask about this one on its own`), note);
});

test('the person\'s own words settle a harmless choice once the step sends them as the answer, and are shown as said', t => {
  const risk = 'Which way to sort';
  const typed = answer => ({ decision: answer, by: 'operator', question_id: 'sort', question: 'Which way to sort?', answer });
  const claim = answer => [{ risk, tag: 'resolved', answered: { step: 'draft', question_id: 'sort', answer } }];
  // Nobody said that it harms no one: the words settle nothing.
  const unsaid = started(t);
  draft(unsaid, [{ risk, tag: 'open', left: 'choice' }], { decisions: [typed('By date please')] });
  draft(unsaid, claim('By date please'));
  assert.deepEqual(risksOf(unsaid, 'draft').map(each => each.tag), ['open']);

  const run = started(t);
  draft(run, [{ risk, tag: 'open', left: 'choice', harm: 'none' }], { decisions: [typed('By date please')] });
  assert.deepEqual(risksOf(run, 'draft').map(each => each.tag), ['open'], 'the answer alone settles nothing');
  draft(run, claim('By date please'));
  review(run, []);
  assert.deepEqual(checkpoint(run), { open: [], tradeoff: [], resolved: [risk] });
  const { question } = JSON.parse(ok(verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--json', '--picker=rich'])));
  assert.ok(question.split('\n').includes('1 point you already answered, under More details.'), question);
  const details = ok(verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--ask', '--details']));
  assert.ok(details.includes('you answered \\"By date please\\"') || details.includes('you answered "By date please"'), details);
  assert.equal(onPage(run).some(([, tag]) => tag === 'accepted'), false);
  assert.doesNotMatch(details, /accepted/i);

  // A harm asks for one of the options; the note says so.
  const harmful = started(t);
  draft(harmful, [{ risk, tag: 'open', left: 'choice', harm: 'data' }], { decisions: [typed('By date please')] });
  const note = draft(harmful, claim('By date please'));
  assert.deepEqual(tags(harmful, 'draft'), [['open', 'data']]);
  assert.ok(note.includes('as one of the options it offered. Ask it again with options'), note);
});

test('a question back or a "later" settles nothing by itself: the point is open while the step does not send it as the answer', t => {
  for (const answer of ['What does this change?', 'later']) {
    const run = started(t);
    const risk = 'Which way to sort';
    draft(run, [{ risk, tag: 'open', left: 'choice' }], { decisions: [{ decision: answer, by: 'operator', question_id: 'sort', question: 'Which way to sort?', answer }] });
    review(run, []);
    assert.deepEqual(checkpoint(run), { open: [risk], tradeoff: [], resolved: [] }, answer);
    assert.deepEqual(ended(run), ['say under Needs you'], answer);
  }
});

const SAME = 'Nobody has seen it working';
const IMPORTER = { risk: SAME, tag: 'open', harm: 'data', change: 'try the importer' };
const PAYMENT = { risk: SAME, tag: 'open', harm: 'money', change: 'try the payment page' };
/** The points as the checkpoint and the close list them, by what would settle each. */
const listed = run => JSON.parse(ok(verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--checkpoint']))).risks.open?.map(risk => risk.change) ?? [];

test('a point renamed because its change did is still one', t => {
  const run = started(t);
  draft(run, [IMPORTER]);
  review(run, [{ ...IMPORTER, change: 'try the importer with a large file' }]);
  assert.deepEqual(listed(run), ['try the importer with a large file']);
});

test('two points one later reading ties together are one, in its words', () => {
  const nodes = { one: { status: 'completed' }, two: { status: 'completed' }, three: { status: 'completed' } };
  const node_summaries = {
    one: { risks: [{ risk: 'A', tag: 'open', point: 'point-a-1', harm: 'data' }] },
    three: { risks: [{ risk: 'B', tag: 'resolved', point: 'point-a-1' }] },
  };
  assert.deepEqual(lastWords({ workflow: { nodes }, node_summaries }).map(({ node, risk, harm }) => [node, risk.risk, risk.tag, harm]), [['three', 'B', 'resolved', 'data']]);
});

test('two points of one step in the same words are two at the close, by their names', t => {
  const run = started(t);
  draft(run, [IMPORTER, PAYMENT]);
  const [first] = risksOf(run, 'draft').map(risk => risk.point);
  review(run, [{ risk: SAME, point: first, tag: 'resolved', proof: 'imported three files' }]);
  assert.deepEqual(ended(run), ['say under Needs you']);
});
