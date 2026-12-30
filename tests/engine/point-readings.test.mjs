import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { FIXTURES, freeze, readDashboard, readState, scratch, verb, write } from '../helpers.mjs';
import { pointsOfRun } from '../../plugins/maister/skills/workflow-engine/scripts/lib/point-readings.mjs';

// What a run says of one point is what was said last, wherever it is read: at
// the checkpoint, on the dashboard and at the close. A point raised as open
// after it was settled is open, and where the order cannot be told it is too.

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
/** The checkpoint sends the draft back, and it runs. */
function sentBack(run) {
  ok(verb(['gate-revise', `--state=${run.state}`, '--node=review-approval', '--option=send-back'], { note: 'Try again' }));
  ok(write(run, { nodes: { draft: { status: 'running' } } }));
}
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
const SETTLEMENTS = {
  accepted: run => review(run, [{ risk: RISK, tag: 'tradeoff', point: pointOf(run), accepted: ID }], { decisions: [TAKEN] }),
  resolved: run => review(run, [{ risk: RISK, tag: 'resolved', proof: PROOF }]),
};

test('a point raised again after a send-back stands open everywhere, whatever the step that waits to run again had recorded', t => {
  for (const [how, settle] of Object.entries(SETTLEMENTS)) {
    const run = started(t);
    draft(run, [X]);
    settle(run);
    assert.deepEqual(checkpoint(run).open, [], how);
    sentBack(run);
    draft(run, [{ ...X, change: 'now their orders go too' }]);
    // The review waits to run again: nothing shows its old word.
    assert.deepEqual(onPage(run), [['draft', 'open']], how);
    // It ends without a word on the point, so its old one still stands in its summary.
    review(run, undefined);
    assert.deepEqual(checkpoint(run), OPEN_ONLY, how);
    assert.deepEqual(ended(run), ['say under Needs you'], how);
  }
});

test('an earlier step written again with the point open opens it, and the note says how it is settled again', t => {
  for (const [how, settle] of Object.entries(SETTLEMENTS)) {
    const run = started(t);
    draft(run, [X]);
    settle(run);
    const note = draft(run, [{ ...X, change: 'broken again' }]);
    assert.ok(note.includes(`"${RISK}" is open again on draft, after review settled it, so what that step recorded no longer stands`), note);
    assert.deepEqual(risksOf(run, 'draft')[0].said_after, ['review'], how);
    assert.deepEqual(checkpoint(run), OPEN_ONLY, how);
    assert.deepEqual(onPage(run), [['draft', 'open']], how);
    // An acceptance from before says nothing of it; a proof is taken, the same one with a note.
    const again = review(run, risksOf(run, 'review'));
    if (how === 'accepted') {
      assert.ok(again.includes(`the answer under ${ID} was given before the point was last raised`), again);
      assert.deepEqual(checkpoint(run), OPEN_ONLY, how);
      review(run, [{ risk: RISK, tag: 'resolved', proof: PROOF }]);
    } else assert.ok(again.includes(`"${RISK}" is settled again on review in the same words as before`), again);
    assert.equal(Object.hasOwn(risksOf(run, 'draft')[0], 'said_after'), false, how);
    assert.deepEqual(checkpoint(run), { open: [], tradeoff: [], resolved: [RISK] }, how);
    assert.deepEqual(ended(run), [], how);
  }
});

test('an unmarked point raised again is open too, after a send-back and after a rewrite', t => {
  const back = started(t);
  draft(back, [PLAIN]);
  review(back, [{ risk: RISK, tag: 'resolved' }]);
  sentBack(back);
  draft(back, [{ ...PLAIN, change: 'again' }]);
  review(back, undefined);
  assert.deepEqual(checkpoint(back), OPEN_ONLY);

  const rewritten = started(t);
  draft(rewritten, [PLAIN]);
  review(rewritten, [{ risk: RISK, tag: 'resolved' }]);
  draft(rewritten, [{ ...PLAIN, change: 'again' }]);
  assert.deepEqual(checkpoint(rewritten), OPEN_ONLY);
});

test('a finished step that repeats its list word for word opens a marked point again and no other', t => {
  for (const [item, open] of [[X, [RISK]], [PLAIN, []]]) {
    const run = started(t);
    draft(run, [item]);
    review(run, [{ risk: RISK, tag: 'resolved', proof: PROOF }]);
    draft(run, [item]);
    assert.deepEqual(checkpoint(run).open, open);
  }
});

test('an earlier step written again without the point leaves its settlement as it is', t => {
  const run = started(t);
  draft(run, [X, { risk: 'Another', tag: 'open' }]);
  SETTLEMENTS.resolved(run);
  draft(run, [{ risk: 'Another', tag: 'open' }]);
  assert.deepEqual(checkpoint(run), { open: ['Another'], tradeoff: [], resolved: [RISK] });
});

test('a session cannot say itself what its word came after, or when the point was raised', t => {
  const run = started(t);
  draft(run, [{ ...X, said_after: ['review'], raised_at: '2020-01-01T00:00:00Z' }]);
  assert.equal(Object.hasOwn(risksOf(run, 'draft')[0], 'said_after'), false);
  assert.notEqual(risksOf(run, 'draft')[0].raised_at, '2020-01-01T00:00:00Z');
  SETTLEMENTS.resolved(run);
  assert.deepEqual(checkpoint(run).open, []);
});

test('the items of one first write are judged against each other: open and marked wins', t => {
  for (const tag of ['resolved', 'tradeoff', 'followup']) {
    const run = started(t);
    const note = draft(run, [X, { risk: RISK, tag }]);
    assert.deepEqual(tags(run, 'draft'), [['open', 'data']]);
    assert.ok(note.includes(`this write sends it both open and ${tag}`), note);
    draft(run, []);
    assert.deepEqual(tags(run, 'draft'), [['open', 'data']], 'and it cannot be left out after');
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

test('a point sent open and accepted in one write is open, marked or not', t => {
  for (const item of [X, PLAIN]) {
    const run = started(t);
    draft(run, [item]);
    const point = pointOf(run);
    const note = review(run, [{ ...item, point }, { risk: 'Lost invoices are left as they are', tag: 'tradeoff', point, accepted: ID }], { decisions: [TAKEN] });
    assert.ok(note.includes('this write sends it both open and accepted'), note);
    assert.deepEqual(checkpoint(run), OPEN_ONLY);
    assert.equal(onPage(run).some(([, tag]) => tag === 'accepted'), false);
    assert.equal(ended(run).includes('say under Done'), false);
  }
});

test('a checkpoint\'s own summary settles a marked point no more easily than a step\'s', t => {
  const close = { nodes: { 'review-approval': { status: 'completed' } } };
  for (const claim of [{ risk: RISK, tag: 'resolved' }, { risk: RISK, tag: 'tradeoff', accepted: 'review-approval' }]) {
    const run = started(t);
    draft(run, [X]);
    review(run, []);
    ok(write(run, { ...close, node_summaries: { 'review-approval': { decisions: [{ option: 'publish-draft' }], risks: [claim] } } }));
    assert.deepEqual(tags(run, 'review-approval'), [['open', 'data']]);
    assert.equal(risksOf(run, 'review-approval')[0].accepted, undefined);
    ok(write(run, { nodes: { publish: { status: 'completed' } }, node_summaries: { publish: { summary: 'Published.', risks: [{ risk: RISK, tag: 'resolved' }] } } }));
    assert.deepEqual(tags(run, 'publish'), [['open', 'data']]);
    assert.deepEqual(checkpoint(run, 'final-approval').open, [RISK]);
  }
});

test('the strongest harm recorded for a point counts, and a note says what was kept', t => {
  for (const harm of ['access', 'data', 'money', 'promise']) {
    const run = started(t);
    draft(run, [{ ...X, harm }]);
    const note = draft(run, [{ ...X, harm: 'fault' }]);
    assert.deepEqual(tags(run, 'draft'), [['open', harm]]);
    assert.ok(note.includes(`kept harm ${harm} on node_summaries.draft.risks[0]: a later write does not lift it or make it fault`), note);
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
  assert.ok(note.includes(`the question ${ID} does not name it, and it is marked harm data. Ask again with the point's words in the question, or under the id review-findings-${first}`), note);
  assert.deepEqual(checkpoint(run).tradeoff, []);
  assert.equal(onPage(run).some(([, tag]) => tag === 'accepted'), false);

  // Asked in the words of one, it settles that one; under the point's name, whatever its words.
  const named = started(t);
  draft(named, [X, other]);
  review(named, claims, { decisions: [TAKEN] });
  assert.deepEqual(risksOf(named, 'review').map(risk => [risk.tag, risk.accepted]), [['tradeoff', ID], ['open', undefined]]);
  const under = `review-findings-${second}`;
  const byName = started(t);
  draft(byName, [X, other]);
  review(byName, [{ ...claims[1], accepted: under }], { decisions: [{ ...TAKEN, question_id: under, question: 'Who may read them? — how should it be settled?' }] });
  assert.deepEqual(risksOf(byName, 'review').map(risk => [risk.tag, risk.accepted, risk.harm]), [['tradeoff', under, 'access']]);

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

test('what the engine keeps of when a point was raised stays in the run\'s state, off the checkpoint and the driver\'s request', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE, orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } });
  draft(run, [X]);
  SETTLEMENTS.resolved(run);
  draft(run, [{ ...X, change: 'now their orders go too' }]);
  const [risk] = risksOf(run, 'draft');
  assert.deepEqual(risk.said_after, ['review']);
  assert.ok(risk.raised_at);
  const brief = ok(verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--checkpoint']));
  const request = ok(verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--request']));
  assert.ok(request.includes(RISK), request);
  for (const text of [brief, request]) assert.doesNotMatch(text, /raised_at|said_after/);
});

test('two points of one step in the same words are two, wherever they are shown and settled', t => {
  const both = () => {
    const run = started(t);
    draft(run, [IMPORTER, PAYMENT]);
    return [run, ...risksOf(run, 'draft').map(risk => risk.point)];
  };
  const [none] = both();
  review(none, []);
  assert.deepEqual(listed(none), ['try the importer', 'try the payment page']);
  assert.equal(ended(none).length, 2);

  // The step itself settles one and leaves the other out.
  const [own, first, second] = both();
  const note = draft(own, [{ risk: SAME, point: first, tag: 'resolved', proof: 'imported three files' }]);
  assert.deepEqual(risksOf(own, 'draft').map(risk => [risk.point, risk.tag, risk.harm]), [[first, 'resolved', 'data'], [second, 'open', 'money']]);
  assert.ok(note.includes('which this write left out: it is marked harm money'), note);

  // A later step settles or accepts one by its name.
  const under = `review-findings-${first}`;
  const claims = [
    [{ risk: SAME, point: first, tag: 'resolved', proof: 'imported three files' }, {}],
    [{ risk: SAME, point: first, tag: 'tradeoff', accepted: under }, { decisions: [{ ...TAKEN, question_id: under, question: 'Is it fine that nobody tried the importer?' }] }],
  ];
  for (const [claim, more] of claims) {
    const [run] = both();
    review(run, [claim], more);
    assert.deepEqual(listed(run), ['try the payment page'], claim.tag);
    assert.equal(ended(run).filter(line => line === 'say under Needs you').length, 1, claim.tag);
  }

  // Their words alone settle neither, and neither does a question in them.
  const [vague] = both();
  assert.ok(review(vague, [{ risk: SAME, tag: 'resolved', proof: 'it works' }]).includes(`Send it with the point's name: ${first} or ${second}`));
  assert.deepEqual(listed(vague), ['try the importer', 'try the payment page']);
  const [asked] = both();
  review(asked, [{ risk: SAME, point: first, tag: 'tradeoff', accepted: ID }], { decisions: [{ ...TAKEN, question: `${SAME} — how should it be settled?` }] });
  assert.deepEqual(tags(asked, 'review'), [['open', 'data']]);
});

test('a point renamed because its change did is still one', t => {
  const run = started(t);
  draft(run, [IMPORTER]);
  review(run, [{ ...IMPORTER, change: 'try the importer with a large file' }]);
  assert.deepEqual(listed(run), ['try the importer with a large file']);
});

test('an acceptance counts again under the same question once it is newer than the point as it was raised last', t => {
  const claim = [{ risk: RISK, tag: 'tradeoff', accepted: ID }];
  const run = started(t);
  draft(run, [X]);
  SETTLEMENTS.accepted(run);
  draft(run, [{ ...X, change: 'now their orders go too' }]);
  const note = review(run, claim, { decisions: [TAKEN] });
  assert.ok(note.includes(`the answer under ${ID} was given before the point was last raised`), note);
  assert.deepEqual(checkpoint(run), OPEN_ONLY);
  const soon = new Date(Date.now() + 60_000).toISOString().replace(/\.\d+Z$/, 'Z');
  review(run, claim, { decisions: [{ ...TAKEN, at: soon }] });
  assert.deepEqual(checkpoint(run), { open: [], tradeoff: [RISK], resolved: [] });
  assert.deepEqual(ended(run), ['say under Done']);
});

test('two points one later reading ties together are one, in its words', () => {
  const nodes = { one: { status: 'completed' }, two: { status: 'completed' }, three: { status: 'completed' } };
  const node_summaries = {
    one: { risks: [{ risk: 'A', tag: 'open', point: 'point-a-1' }] },
    two: { risks: [{ risk: 'B', tag: 'open' }] },
    three: { risks: [{ risk: 'B', tag: 'resolved', point: 'point-a-1' }] },
  };
  assert.deepEqual(pointsOfRun({ workflow: { nodes }, node_summaries }).map(({ at, read, readings }) => [at, read.tag, readings.map(each => each.at)]), [['three', 'resolved', ['one', 'two', 'three']]]);
});

test('a step that waits to run again speaks for no point another speaks of, and in a completed run none waits', () => {
  const nodes = { draft: { status: 'completed' }, review: { status: 'pending' } };
  const node_summaries = { draft: { risks: [{ risk: 'A', tag: 'open' }] }, review: { risks: [{ risk: 'A', tag: 'resolved' }, { risk: 'B', tag: 'open' }] } };
  const tagsIn = status => pointsOfRun({ task: { status }, workflow: { nodes }, node_summaries }).map(({ read }) => [read.risk, read.tag]);
  assert.deepEqual(tagsIn('in_progress'), [['A', 'open'], ['B', 'open']]);
  assert.deepEqual(tagsIn('stopped'), [['A', 'open'], ['B', 'open']]);
  assert.deepEqual(tagsIn('completed'), [['A', 'resolved'], ['B', 'open']]);
});

test('two issues of the check with one title are two points, and a reading without a number is neither', () => {
  const nodes = { check: { status: 'completed' }, close: { status: 'completed' } };
  const risk = 'Keys are not checked';
  const node_summaries = {
    check: { risks: [{ risk, tag: 'tradeoff', point: 'finding-1' }, { risk, tag: 'open', point: 'finding-2' }] },
    close: { risks: [{ risk, tag: 'open' }] },
  };
  assert.deepEqual(pointsOfRun({ workflow: { nodes }, node_summaries }).map(({ readings }) => readings.map(each => [each.at, each.read.point])), [[['check', 'finding-1']], [['check', 'finding-2']], [['close', undefined]]]);
});
