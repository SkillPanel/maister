import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, OPERATOR, freeze, readDashboard, scratch } from '../helpers.mjs';
import { openLines } from '../../plugins/maister/skills/workflow-engine/scripts/lib/closing-lines.mjs';
import { gateBrief } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-brief.mjs';
import { gateRevise } from '../../plugins/maister/skills/workflow-engine/scripts/lib/revise.mjs';
import { parse } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state-read.mjs';
import { writeState } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state.mjs';
import { toldQuestions } from './told-question.mjs';

// A risk a person accepts is asked about once, and once more only after its step
// was sent back or when it got worse: a sentence typed at the checkpoint that
// lists it counts, a note holds the question whole, one question closes what has
// the same fix, and a name the engine gave stands for its point.

const RISK = 'Two commands run at the same moment can lose a reservation';
const LIMIT = 'Lending is now limited to three books per member';
const TYPED = `I accept the risk that two commands run at the same moment can lose a reservation. List it as accepted.`;
const X = { risk: RISK, tag: 'open', harm: 'data', left: 'choice' };
const Y = { risk: LIMIT, tag: 'open', harm: 'promise', left: 'choice' };
const good = result => { assert.ok(result.ok, JSON.stringify(result.errors ?? result)); return result; };
const notesOf = result => [...(result.notes ?? []), ...(result.warnings ?? []), ...(result.writeWarnings ?? [])].join('\n');

function begun(t) {
  const run = scratch(t);
  freeze(run, { definition: path.join(FIXTURES, 'definitions/revise.yml') });
  const doc = () => parse(fs.readFileSync(run.state, 'utf8'));
  const patch = value => notesOf(good(writeState({ state: run.state, patch: value })));
  const open = name => !['accepted', 'answered', 'settled'].includes(doc().points[name].findLast(each => !['said', 'answer', 'seen'].includes(each.is)).is);
  return {
    run, doc, patch, open,
    says(step, more = {}, also = {}) {
      const nodes = doc().workflow.nodes;
      const summary = { node_summaries: { [step]: { summary: 'Done.', headline: 'Done.', ...more } }, ...also };
      if (nodes[step].status === 'completed') return patch(summary);
      if (step === 'review') patch({ nodes: { figures: { status: 'skipped' }, ...(nodes['side-note'].status === 'completed' ? {} : { 'side-note': { status: 'completed' } }) } });
      return patch({ nodes: { [step]: { status: 'completed', ...(step === 'draft' ? { values: { needs_figures: false } } : {}) } }, ...summary });
    },
    sendBack: () => notesOf(good(gateRevise({ state: run.state, node: 'review-approval', option: 'send-back', input: { note: 'Again' } }))),
    names: () => Object.keys(doc().points ?? {}),
    openOnes: () => Object.keys(doc().points ?? {}).filter(open),
    question: () => good(gateBrief({ state: run.state, node: 'review-approval', form: 'json' })).picker.question,
  };
}
const typed = (answer, more = {}) => ({ decision: 'The risk is accepted.', by: 'operator', question_id: 'review-accept-it', question: RISK, answer, ...more });
const printed = (note, answer = 'Accept the risk and list it') => toldQuestions(note).map(({ question, id }) => ({ decision: 'Leave it', by: 'operator', question_id: id, question, answer, chosen: ['accept-risk'] }));
/** A run at its checkpoint with `risks` open, listed in full. */
function atCheckpoint(t, risks, more) {
  const run = begun(t);
  run.says('draft');
  run.says('review', { risks, ...more });
  return run;
}

test('a sentence typed at the checkpoint that lists the risk accepts it, and nobody is asked again', t => {
  for (const [answer, sends] of [[TYPED, true], [TYPED, false], ['Yes, we accept that two commands can lose a reservation', true], [`accept: ${RISK}`, false]]) {
    const run = atCheckpoint(t, [X, Y]);
    const [name, other] = run.names();
    assert.ok(run.question().includes(RISK));
    const note = run.says('review', { decisions: [typed(answer)], ...(sends ? { risks: [{ ...X, tag: 'tradeoff', point: name, accepted: 'review-accept-it' }, Y] } : {}) });
    assert.deepEqual(run.openOnes(), [other], answer);
    assert.deepEqual(toldQuestions(note), []);
    assert.equal(/stays open|names no/.test(note), false, note);
    // It stands when the step is written again, and when something else is.
    run.says('review', { headline: 'Done again.' });
    run.says('review', { decisions: [typed(answer)], risks: [Y] });
    assert.deepEqual(run.openOnes(), [other], answer);
    assert.equal(openLines(run.doc()).length, 1);
    // It lasts as long as any acceptance.
    run.sendBack();
    assert.deepEqual(run.openOnes(), [name, other]);
  }
});

test('the only risk open at a checkpoint needs no name, and one of two does', t => {
  for (const [risks, left] of [[[X], 0], [[X, Y], 2], [[X, { risk: 'The button is grey', tag: 'open' }], 1]]) {
    const run = atCheckpoint(t, risks);
    run.says('review', { decisions: [typed('I accept the risk, list it')] });
    assert.equal(run.openOnes().length, left);
  }
  // Without the word it may be the answer to the checkpoint.
  const bare = atCheckpoint(t, [X]);
  bare.says('review', { decisions: [typed('Yes, I accept')] });
  assert.equal(bare.openOnes().length, 1);
});

test('a sentence that refuses, doubts, sets a condition or may mean another risk accepts nothing, and the question is asked once', t => {
  const rest = 'two commands run at the same moment can lose a reservation';
  for (const answer of [`I don't accept the risk that ${rest}`, `I do not accept that ${rest}`, `I accept only that ${rest} if the README says so`, `I accept that ${rest}, provided it is documented`, `I accept for now that ${rest}`,
    `I accept that ${rest}, but fix it`, `Should I accept that ${rest}?`, `I think I accept that ${rest}`, `I can't accept that ${rest}`, `I accept nothing`, `Fine: ${rest}`, 'I accept that names are case-sensitive',
    `I accept that ${rest} and that lending is limited to three books per member`, `I would accept that ${rest}`, `I accept that ${rest} until the next release`]) {
    const run = atCheckpoint(t, [X, Y]);
    const note = run.says('review', { decisions: [typed(answer)], risks: [{ ...X, tag: 'tradeoff', point: run.names()[0], accepted: 'review-accept-it' }, Y] });
    assert.equal(run.openOnes().length, 2, answer);
    assert.equal(toldQuestions(note).filter(({ question }) => question.includes(RISK)).length, 1, `${answer}: ${note}`);
    // The question the note holds closes it.
    run.says('review', { decisions: printed(note).slice(0, 1) });
    assert.equal(run.openOnes().length, 1, answer);
  }
});

test('only the person\'s own sentence counts, at a checkpoint that is asked and lists the risk', t => {
  const sentence = typed(TYPED);
  // The session's words, and an answer nobody gave in person.
  for (const decision of [{ ...sentence, decision: TYPED, answer: 'Yes' }, { ...sentence, by: 'run' }, { ...sentence, by: 'audit' }]) {
    const run = atCheckpoint(t, [X]);
    run.says('review', { decisions: [decision] });
    assert.equal(run.openOnes().length, 1, JSON.stringify(decision));
  }
  // Before the checkpoint is due the person has read no list.
  const early = begun(t);
  early.says('draft', { risks: [X] });
  early.says('draft', { decisions: [{ ...sentence, question_id: 'draft-accept-it' }] });
  assert.equal(early.openOnes().length, 1);
  // First said in the write that holds the answer, it was in no question.
  const unlisted = atCheckpoint(t, []);
  unlisted.says('review', { decisions: [sentence], risks: [X] });
  assert.equal(unlisted.openOnes().length, 1);
  // Worse in that write, the person has read the milder one.
  const worse = atCheckpoint(t, [{ ...X, harm: 'fault' }]);
  worse.says('review', { decisions: [sentence], risks: [{ ...X, point: worse.names()[0], harm: 'data' }] });
  assert.equal(worse.openOnes().length, 1);
});

test('after a send-back the note holds the question and its id, and the answer closes the point', t => {
  for (const change of [undefined, 'make writes atomic']) {
    const run = atCheckpoint(t, [X]);
    const first = { decision: 'Leave it', by: 'operator', question_id: 'review-findings-1', question: `${RISK} — how should it be settled?`, answer: 'Accept the risk and list it', chosen: ['accept-risk'] };
    run.says('review', { decisions: [first], risks: [{ ...X, tag: 'tradeoff', accepted: 'review-findings-1' }] });
    assert.deepEqual(run.openOnes(), []);
    const back = run.sendBack();
    assert.equal(toldQuestions(back).length, 0, back);
    run.says('draft');
    const note = run.says('review', { risks: [{ ...X, ...(change === undefined ? {} : { change }) }] });
    const asked = toldQuestions(note);
    assert.deepEqual(asked.map(({ question }) => question), [`${RISK} — how should it be settled?`], note);
    const after = run.says('review', { decisions: printed(note) });
    assert.deepEqual(run.openOnes(), []);
    assert.deepEqual(toldQuestions(after), []);
  }
});

test('the same for a risk without a mark', t => {
  const plain = { risk: RISK, tag: 'open' };
  const run = atCheckpoint(t, [plain]);
  const first = { decision: 'Leave it', by: 'operator', question_id: 'review-findings-1', question: `${RISK} — how should it be settled?`, answer: 'Accept the risk and list it', chosen: ['accept-risk'] };
  run.says('review', { decisions: [first], risks: [{ ...plain, tag: 'tradeoff', accepted: 'review-findings-1' }] });
  run.sendBack();
  run.says('draft');
  const note = run.says('review', { risks: [plain] });
  assert.deepEqual(toldQuestions(note).map(({ question }) => question), [`${RISK} — how should it be settled?`], note);
  const after = run.says('review', { decisions: printed(note), risks: [{ ...plain, tag: 'tradeoff', accepted: printed(note)[0].question_id }] });
  assert.equal(/stays open/.test(after), false, after);
  assert.equal(/^Open risks/m.test(run.question()), false);
});

/** What the check's verdict left: issues 2 to 4, one limit in three wordings. */
const ISSUES = ['lend gains a three-book limit nothing asked for', LIMIT, 'A hand-over can give a member a fourth book despite the limit'];
const CAUSE = 'a three-book limit nobody asked for';
const checked = cycle => ({ verification_context: { node: 'review', cycle, reverify_count: 0, issues_found: ISSUES.map((description, index) => ({ id: index + 2, severity: 'warning', source: 'code_risk', description, fixable: false, risky: true, fixed: false })) } });

/** A run whose check's points were left open with one cause. */
function limited(t) {
  const run = begun(t);
  run.says('draft');
  run.says('review', { risks: ISSUES.map((risk, index) => ({ risk, tag: 'open', harm: 'promise', left: 'choice', point: `finding-${index + 2}`, cause: CAUSE })) }, checked(1));
  return run;
}

const OWN = 'Lending now refuses a member a fourth book, which nothing in the task asks for';
/** The check's verdict of this attempt, as its agent leaves it: the three issues could harm somebody. */
function verdict(run, cycle, harm = 'promise') {
  const file = path.join(run.run.dir, 'verification', 'runner-result.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ result: 'verdict', node: 'review', attempt: run.doc().workflow.nodes.review.attempt ?? 1, cycle, open_points: [2, 3, 4].map(finding => ({ finding, holds: null, why: 'customer', settled_by: 'person', harm, left: 'choice', cause: CAUSE })) }));
}
/** The limit listed before the check marked it, sent back, and found as harmful by the next cycle; the step words finding 2 in its own way. */
function found(t) {
  const run = begun(t);
  run.says('draft');
  run.says('review', { risks: ISSUES.map((risk, index) => ({ risk: index === 0 ? OWN : risk, tag: 'open', point: `finding-${index + 2}` })) }, checked(2));
  run.sendBack();
  run.says('draft');
  run.patch({ nodes: { figures: { status: 'skipped' }, review: { status: 'running' } } });
  run.patch({ verification_context: { ...checked(3).verification_context } });
  verdict(run, 3);
  const note = run.says('review', { risks: [{ risk: OWN, tag: 'open', harm: 'fault', left: 'choice', point: 'finding-2', change: 'remove the limit' }] });
  return { ...run, note };
}

test('an item sent under a number the check gave is that point, in the step\'s own words', t => {
  const run = found(t);
  assert.deepEqual(run.names().sort(), ['finding-2', 'finding-3', 'finding-4']);
  assert.equal(run.doc().points['finding-2'].findLast(each => each.risk).risk, OWN);
  // The words it has now are to be read, as with any other wording.
  run.says('review', { decisions: [{ decision: 'Leave it', by: 'operator', question_id: 'review-findings-old', question: `${ISSUES[0]} — how should it be settled?`, answer: 'Accept the risk and list it', chosen: ['accept-risk'] }] });
  assert.equal(run.open('finding-2'), true);
});

test('a number that another fault has now is still no name for the one before', t => {
  const run = found(t);
  const other = checked(1).verification_context;
  other.issues_found[0].description = 'The export leaks secret notes';
  run.sendBack();
  run.says('draft');
  run.patch({ nodes: { review: { status: 'running' } } });
  run.patch({ verification_context: other });
  fs.writeFileSync(path.join(run.run.dir, 'verification', 'runner-result.json'), JSON.stringify({ result: 'verdict', node: 'review', attempt: run.doc().workflow.nodes.review.attempt, cycle: 1, open_points: [{ finding: 2, holds: null, why: 'customer', settled_by: 'person', harm: 'data', left: 'choice' }] }));
  run.says('review', { risks: [] });
  const open = run.openOnes().map(name => run.doc().points[name].findLast(each => each.risk).risk);
  assert.ok(open.includes(OWN) && open.includes('The export leaks secret notes'), JSON.stringify(open));
});

test('one question holds every point one fix settles, numbered, and its answer closes those it held', t => {
  const run = limited(t);
  const note = run.says('review', { decisions: [{ decision: 'Leave it', by: 'operator', question_id: 'review-findings-limit', question: 'Should members have a limit at all — how should it be settled?', answer: 'Accept the risk and list it', chosen: ['accept-risk'] }] });
  const asked = toldQuestions(note);
  assert.deepEqual(asked.map(({ question }) => question), [`1. ${ISSUES[0]}; 2. ${ISSUES[1]}; 3. ${ISSUES[2]} — how should it be settled?`], note);
  const after = run.says('review', { decisions: printed(note) });
  assert.deepEqual(run.openOnes(), []);
  assert.deepEqual(toldQuestions(after), []);
  // The answer that settles none of them leaves all open.
  const other = limited(t);
  const again = other.says('review', { decisions: [{ decision: 'Leave it', by: 'operator', question_id: 'review-findings-limit', question: 'Should members have a limit at all — how should it be settled?', answer: 'Accept the risk and list it', chosen: ['accept-risk'] }] });
  other.says('review', { decisions: [{ ...printed(again)[0], answer: 'Remove the limit', chosen: ['option-1'] }] });
  assert.equal(other.openOnes().length, 3);
});

test('a question that has no room for all of them closes those it held, and the next one asks about the rest', t => {
  const long = index => `Limit ${index}: ${`the member number ${index} waits for a book that is there `.repeat(7).trim()}`;
  const run = atCheckpoint(t, [1, 2, 3, 4, 5].map(index => ({ ...Y, risk: long(index), cause: CAUSE })));
  let note = run.says('review', { decisions: [{ decision: 'Leave it', by: 'operator', question_id: 'review-findings-limit', question: 'Should members have a limit at all — how should it be settled?', answer: 'Accept the risk and list it', chosen: ['accept-risk'] }] });
  let left = 5;
  for (let round = 0; left > 0; round += 1) {
    assert.ok(round < 5, 'it ends');
    const [asked] = toldQuestions(note);
    const held = [1, 2, 3, 4, 5].filter(index => asked.question.includes(long(index))).length;
    assert.ok(held > 0 && asked.question.length <= 1800, `${held} in ${asked.question.length}`);
    run.says('review', { decisions: printed(note).slice(0, 1) });
    left -= held;
    assert.equal(run.openOnes().length, left);
    if (left > 0) note = run.says('review', { decisions: [{ decision: 'Leave it', by: 'operator', question_id: `review-findings-limit-${round}`, question: 'Should members have a limit at all — how should it be settled?', answer: 'Accept the risk and list it', chosen: ['accept-risk'] }] });
  }
});

test('a graver harm of one of them is in the one question, and one left out of it stays open', t => {
  const run = atCheckpoint(t, [{ ...X, cause: CAUSE }, { ...Y, cause: CAUSE, harm: 'fault' }]);
  const [first, second] = run.names();
  const only = { decision: 'Leave it', by: 'operator', question_id: 'review-findings-1', question: `1. ${RISK}; 2. ${LIMIT} — how should it be settled?`, answer: 'Accept the risk and list it', chosen: ['accept-risk'] };
  run.says('review', { risks: [{ ...X, cause: CAUSE, point: first }, { ...Y, cause: CAUSE, harm: 'money', point: second }] });
  const note = run.says('review', { decisions: [only] });
  assert.deepEqual(run.openOnes(), [second], note);
  run.says('review', { decisions: printed(note) });
  assert.deepEqual(run.openOnes(), []);
});

test('no note says a risk stays open when the same write closed it', t => {
  const run = found(t);
  const id = 'review-findings-finding-2';
  const note = run.says('review', {
    decisions: [{ decision: 'Leave it', by: 'operator', question_id: id, question: `${OWN} — how should it be settled?`, answer: 'Accept the risk and list it', chosen: ['accept-risk'] }],
    risks: [{ risk: OWN, tag: 'tradeoff', point: 'finding-2', accepted: id }],
  });
  assert.equal(run.open('finding-2'), false);
  assert.equal(/it stays open|none is taken for accepted/.test(note), false, note);
  // One whose acceptance closes nothing is told of.
  const other = found(t);
  const told = other.says('review', {
    decisions: [{ decision: 'Leave it', by: 'operator', question_id: id.replace('finding-2', 'limit'), question: 'Should there be a limit — how should it be settled?', answer: 'Accept the risk and list it', chosen: ['accept-risk'] }],
    risks: [{ risk: OWN, tag: 'tradeoff', point: 'finding-2', accepted: id.replace('finding-2', 'limit') }],
  });
  assert.equal(other.open('finding-2'), true);
  assert.match(told, /so it stays open/);
});

test('the harm one part of a question holds is its own point\'s, and of no other', t => {
  const run = atCheckpoint(t, [{ ...X, harm: 'fault' }, { ...Y, harm: 'fault' }]);
  const [first, second] = run.names();
  run.says('review', { risks: [{ ...X, harm: 'data', point: first }, { ...Y, harm: 'data', point: second }] });
  run.says('review', { decisions: [{ decision: 'Leave it', by: 'operator', question_id: 'review-findings-1', question: `1. ${RISK}; 2. ${LIMIT}; somebody's data could be lost or damaged — how should it be settled?`, answer: 'Accept the risk and list it', chosen: ['accept-risk'] }] });
  assert.deepEqual(run.openOnes(), [first]);
});

test('the dashboard shows an accepted risk without the way to mend it, and an open one with it', t => {
  const run = atCheckpoint(t, [{ ...X, change: 'make writes atomic' }, { ...Y, change: 'remove the limit' }]);
  run.says('review', { decisions: [typed(TYPED)] });
  const shown = readDashboard(run.run).phases.flatMap(phase => phase.risks ?? []);
  assert.deepEqual(shown.map(({ risk, change, accepted }) => [risk, change, accepted !== undefined]).sort(), [[LIMIT, 'remove the limit', false], [RISK, undefined, true]].sort());
});

test('a printed question ends each part once', t => {
  const run = atCheckpoint(t, [{ ...X, risk: `${RISK}.`, harm: 'fault' }]);
  run.says('review', { risks: [{ ...X, risk: `${RISK}.`, point: run.names()[0] }] });
  const note = run.says('review', { decisions: [{ ...typed('Accept the risk and list it'), question_id: 'review-findings-other', question: 'Names are case-sensitive — how should it be settled?', chosen: ['accept-risk'] }] });
  const [{ question }] = toldQuestions(note);
  assert.equal(/\.;|;;|\.\./.test(question), false, question);
});
