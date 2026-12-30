import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { FIXTURES, OPERATOR, freeze, readState, scratch, write } from '../helpers.mjs';

// A point marked with a harm, or left as a person's choice, leaves the open
// list only with proof, with a person's answer found where the step says it
// stands, or with a risk they accepted. A point without a mark goes as it did.

const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const WRONG = { risk: 'The count is wrong after a search', tag: 'open', change: 'count again', harm: 'fault' };
const NAME = /^point-the-count-is-wrong/;
const PROOF = 'count.test.mjs fails without the fix and passes with it';
const ANSWER = { decision: 'Leave them out', by: 'operator', question_id: 'drafts', question: 'Should drafts be exported?', answer: 'Leave them out', as_recommended: true, answered_by: OPERATOR, via: 'terminal' };
const DRAFTS = { risk: 'Should drafts be exported', tag: 'open', harm: 'data' };
const FOUND = { step: 'draft', question_id: 'drafts', answer: 'Leave them out' };

function ok(result) {
  assert.equal(result.code, 0, result.stderr);
  return result.stdout + result.stderr;
}
const summaries = (id, risks, more = {}) => ({ node_summaries: { [id]: { summary: 'Wrote it.', headline: 'Wrote it.', ...(risks === undefined ? {} : { risks }), ...more } } });

/** A run whose first step closed with `risks`. */
function closed(t, risks, more = {}, extra = {}) {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  run.said = ok(write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, ...summaries('draft', risks, more), ...extra }));
  return run;
}
const again = (run, risks, more) => { run.said = ok(write(run, summaries('draft', risks, more))); return run; };
const later = (run, risks, more) => { run.said = ok(write(run, { nodes: { review: { status: 'completed' } }, ...summaries('review', risks, more) })); return run; };
const risksOf = (run, id = 'draft') => readState(run).node_summaries[id].risks ?? [];
const kept = (run, note, id = 'draft') => {
  const open = risksOf(run, id).filter(risk => risk.tag === 'open' && risk.risk === WRONG.risk);
  assert.equal(open.length, 1, JSON.stringify(risksOf(run, id)));
  assert.equal(open[0].harm, 'fault');
  assert.equal(Object.hasOwn(open[0], 'proof'), false);
  if (note) assert.ok(run.said.includes(note), run.said);
  return open[0];
};

test('a marked point resolved with proof is settled, with its marks and proof on the record', t => {
  const run = again(closed(t, [{ ...WRONG, settled_by: 'ai' }]), [{ risk: WRONG.risk, tag: 'resolved', proof: PROOF }]);
  assert.deepEqual(risksOf(run).map(({ point, ...rest }) => rest), [{ risk: WRONG.risk, tag: 'resolved', proof: PROOF, harm: 'fault', settled_by: 'ai' }]);
  // Sent once more without its proof, it keeps it.
  again(run, [{ risk: WRONG.risk, tag: 'resolved' }]);
  assert.equal(risksOf(run)[0].proof, PROOF);
});

test('a mark on no list, a long or two-line proof and a mark on the wrong tag are dropped with a note, and the point stays', t => {
  const long = 'x'.repeat(201);
  const cases = [
    [{ ...WRONG, harm: 'fire' }, 'harm', 'dropped harm "fire" of node_summaries.draft.risks[0]: it is none of fault, access, data, money, promise, none'],
    [{ ...WRONG, left: 'later' }, 'left', 'dropped left "later" of node_summaries.draft.risks[0]: it is none of tried, permission, choice, waits'],
    [{ ...WRONG, settled_by: 'nobody' }, 'settled_by', 'dropped settled_by "nobody" of node_summaries.draft.risks[0]: it is none of ai, person'],
    [{ ...WRONG, proof: PROOF }, 'proof', 'of node_summaries.draft.risks[0]: only a resolved risk carries it'],
    [{ risk: 'Gone', tag: 'resolved', proof: 'one\ntwo' }, 'proof', 'it must be one line of at most 200 characters'],
    [{ risk: 'Gone', tag: 'resolved', proof: long }, 'proof', 'it must be one line of at most 200 characters'],
    [{ risk: 'Gone', tag: 'resolved', left: 'tried' }, 'left', 'only a point still open says why it is left'],
    [{ risk: 'Gone', tag: 'resolved', answered: { step: 'draft' } }, 'answered', 'it names the step, the question_id and the answer, each in words'],
  ];
  for (const [sent, key, note] of cases) {
    const run = closed(t, [sent]);
    assert.ok(run.said.includes(note), `${note}\n${run.said}`);
    assert.equal(Object.hasOwn(risksOf(run)[0], key), false);
    assert.equal(risksOf(run)[0].risk, sent.risk);
  }
});

test('a marked point a later write leaves out stays open, with a note', t => {
  for (const risks of [[{ risk: 'Another one', tag: 'open' }], [], null]) {
    const run = again(closed(t, [WRONG]), risks);
    kept(run, `kept the point "${WRONG.risk}" in node_summaries.draft.risks, which this write left out: it is marked harm fault, so it leaves the list only as resolved with proof or with a person's answer`);
  }
});

test('a marked point sent under another tag without proof stays open, as text too', t => {
  for (const tag of ['resolved', 'tradeoff', 'followup']) {
    kept(again(closed(t, [WRONG]), [{ risk: WRONG.risk, tag }]), `kept node_summaries.draft.risks[0] open: it is marked harm fault and was sent as ${tag} without proof. Send it resolved with proof, one line on what shows it is settled`);
  }
  kept(again(closed(t, [WRONG]), [`resolved: ${WRONG.risk}`]));
});

test('a later step cannot take it off the list either, by its name or in its words', t => {
  for (const tag of ['resolved', 'tradeoff', 'followup']) {
    kept(later(closed(t, [WRONG]), [{ risk: WRONG.risk, tag }]), 'node_summaries.review.risks[0] open', 'review');
    const run = closed(t, [WRONG]);
    const [{ point }] = risksOf(run);
    assert.match(point, NAME);
    later(run, [{ risk: 'The count after a search is off', tag, point }]);
    assert.deepEqual(risksOf(run, 'review').map(({ tag: now, harm }) => [now, harm]), [['open', 'fault']]);
  }
  const run = later(closed(t, [WRONG]), [{ risk: WRONG.risk, tag: 'resolved', proof: PROOF }]);
  assert.deepEqual(risksOf(run, 'review').map(({ tag, harm, proof }) => [tag, harm, proof]), [['resolved', 'fault', PROOF]]);
});

test('a later write does not lift the mark', t => {
  const said = 'kept harm fault on node_summaries.draft.risks[0]: a later write does not lift it';
  kept(again(closed(t, [WRONG]), [{ ...WRONG, harm: 'none' }]), said);
  const { harm: _harm, ...plain } = WRONG;
  assert.equal(kept(again(closed(t, [WRONG]), [plain])).harm, 'fault');
  assert.equal(risksOf(again(closed(t, [WRONG]), [{ ...WRONG, harm: 'data' }]))[0].harm, 'data');
});

test('sent open and resolved in one write it is open once', t => {
  kept(again(closed(t, [WRONG]), [WRONG, { risk: WRONG.risk, tag: 'resolved' }]));
  kept(again(closed(t, [WRONG]), [WRONG, { risk: WRONG.risk, tag: 'resolved', proof: PROOF }]), 'this write sends it both open and resolved');
});

test('in other words without its name both are listed', t => {
  const run = again(closed(t, [WRONG]), [{ risk: 'Searching breaks the number', tag: 'open' }]);
  assert.deepEqual(risksOf(run).map(risk => risk.risk), ['Searching breaks the number', WRONG.risk]);
});

test('a marked point left for a later step is not settled there without proof', t => {
  const run = closed(t, [{ ...WRONG, tag: 'later', step: 'review' }]);
  assert.equal(risksOf(run)[0].harm, 'fault');
  kept(later(run, [{ risk: WRONG.risk, tag: 'resolved' }]), 'without proof', 'review');
});

test('a marked issue the check fixed is settled by that record, and one it left open is not', t => {
  const issue = { id: 3, severity: 'warning', description: WRONG.risk, fixed: false };
  for (const fixed of [true, false]) {
    const run = closed(t, [{ ...WRONG, point: 'finding-3' }], {}, { verification_context: { issues_found: [issue] } });
    run.said = ok(write(run, { verification_context: { issues_found: [{ ...issue, fixed }] }, ...summaries('draft', []) }));
    const [risk] = risksOf(run);
    assert.equal(risk.tag, fixed ? 'resolved' : 'open');
    assert.equal(risk.proof, fixed ? 'the check recorded issue 3 as fixed' : undefined);
  }
});

test('an unmarked point, or one marked none, goes as it always did', t => {
  for (const harm of [undefined, 'none']) {
    const start = { ...WRONG, harm };
    if (harm === undefined) delete start.harm;
    assert.deepEqual(risksOf(again(closed(t, [start]), [])), []);
    for (const tag of ['resolved', 'tradeoff', 'followup']) {
      const run = again(closed(t, [start]), [{ risk: WRONG.risk, tag }]);
      assert.deepEqual(risksOf(run).map(risk => [risk.tag, risk.harm]), [[tag, undefined]]);
      assert.equal(run.said.includes('kept '), false, run.said);
    }
  }
});

test('a point left as a choice is not settled by the run, unless a new reading says why it was none', t => {
  const choice = { risk: 'Archived rules are listed', tag: 'open', left: 'choice' };
  const proof = 'the list was drawn with one';
  const open = again(closed(t, [choice]), [{ risk: choice.risk, tag: 'resolved', proof }]);
  assert.deepEqual(risksOf(open).map(({ tag, left }) => [tag, left]), [['open', 'choice']]);
  assert.ok(open.said.includes('it was left as a choice, which the run never settles'), open.said);
  // Another reason alone does not lift it, nor does leaving it out.
  assert.equal(risksOf(again(closed(t, [choice]), [{ ...choice, left: 'tried' }]))[0].left, 'choice');
  assert.equal(risksOf(again(closed(t, [choice]), []))[0].left, 'choice');
  const reason = 'the specification already lists them, in section 3';
  const run = again(closed(t, [choice]), [{ risk: choice.risk, tag: 'resolved', proof, no_choice: reason }]);
  assert.deepEqual(risksOf(run).map(({ point: _point, ...rest }) => rest), [{ risk: choice.risk, tag: 'resolved', proof, no_choice: reason }]);
  // Said first on an open reading, the reason stays with the point.
  const two = again(again(closed(t, [choice]), [{ ...choice, left: 'tried', no_choice: reason }]), [{ risk: choice.risk, tag: 'resolved', proof }]);
  assert.deepEqual(risksOf(two).map(({ tag, no_choice }) => [tag, no_choice]), [['resolved', reason]]);
});

test('an answer of the person settles the point its question names: by its name, in its words, or as a whole phrase', t => {
  const run = closed(t, [DRAFTS]);
  const [{ point }] = risksOf(run);
  const asked = [
    { ...ANSWER, question_id: point, question: 'What about those?' },
    ANSWER,
    { ...ANSWER, question: `One thing is left: "${DRAFTS.risk}"?` },
  ];
  for (const answer of asked) {
    const each = again(closed(t, [DRAFTS], { decisions: [answer] }), [{ risk: DRAFTS.risk, tag: 'resolved', answered: { ...FOUND, question_id: answer.question_id } }], { decisions: [answer] });
    const [risk] = risksOf(each);
    assert.equal(risk.tag, 'resolved', each.said);
    assert.deepEqual(risk.answered, { ...FOUND, question_id: answer.question_id, question: answer.question });
  }
  // A choice is the person's to answer, and this is their answer.
  const choice = again(closed(t, [{ ...DRAFTS, left: 'choice' }], { decisions: [ANSWER] }), [{ risk: DRAFTS.risk, tag: 'resolved', answered: FOUND }]);
  assert.equal(risksOf(choice)[0].tag, 'resolved', choice.said);
});

test('an answer that is not found, not the person\'s, taken back or about something else settles nothing', t => {
  const cases = [
    [[ANSWER], { ...FOUND, question_id: 'exports' }, 'draft records no question exports'],
    [[ANSWER], { ...FOUND, answer: 'Export them' }, 'the answer recorded under drafts is another one'],
    [[{ ...ANSWER, by: 'default' }], FOUND, 'no person gave the answer under drafts'],
    [[{ ...ANSWER, by: 'run', actor: { kind: 'host', id: 'copilot' } }], FOUND, 'no person gave the answer under drafts'],
    [[{ ...ANSWER, actor: { kind: 'coordinator', id: 'hub' }, on_behalf_of: OPERATOR }], FOUND, 'no person gave the answer under drafts'],
    [[ANSWER, { ...ANSWER, decision: 'Export them', answer: 'Export them', as_recommended: false, round: 2 }], FOUND, 'drafts was answered again later'],
    [[{ ...ANSWER, question: 'Should drafts be exported as well as notes?' }], FOUND, 'the question drafts does not name this point'],
    [[{ ...ANSWER, as_recommended: false }], FOUND, 'nothing records the answer under drafts as one of the options it offered'],
  ];
  for (const [decisions, answered, why] of cases) {
    const run = again(closed(t, [DRAFTS], { decisions }), [{ risk: DRAFTS.risk, tag: 'resolved', answered }]);
    assert.ok(run.said.includes(`kept node_summaries.draft.risks[0] open: ${why}`), `${why}\n${run.said}`);
    assert.deepEqual(risksOf(run).map(risk => [risk.tag, risk.harm]), [['open', 'data']]);
  }
  // An unmarked point stays too: what it rests on was not found.
  const plain = again(closed(t, [{ risk: DRAFTS.risk, tag: 'open' }], { decisions: [ANSWER] }), [{ risk: DRAFTS.risk, tag: 'resolved', answered: { ...FOUND, step: 'review' } }]);
  assert.equal(risksOf(plain)[0].tag, 'open');
});

test('a step that closes is told which open points do not say why they are left or what harm they could do', t => {
  const run = closed(t, [WRONG, { risk: 'The wording differs', tag: 'open', left: 'choice' }]);
  assert.ok(run.said.includes('note: open points of node_summaries.draft.risks: 1 of 2 do not say why they are left: add left, one of tried, permission, choice, waits; 1 of 2 do not say what harm they could do: add harm, one of fault, access, data, money, promise, none'), run.said);
  assert.equal(closed(t, [{ ...WRONG, left: 'tried' }]).said.includes('do not say'), false);
});
