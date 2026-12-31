import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, FIXTURES, OPERATOR, freeze, readDashboard, readState, scratch, verb, write } from '../helpers.mjs';

// What a step says of a point is judged in the write that sends it: an answer
// is found or the point is open, a choice is a person's, and an accepted risk
// needs a question that names it. A harm is recorded and shown and holds
// nothing: a point that leaves the list without proof is told to the session.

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
  assert.deepEqual(risksOf(run).map(({ point: _point, ...rest }) => rest), [{ risk: WRONG.risk, tag: 'resolved', proof: PROOF, harm: 'fault', settled_by: 'ai' }]);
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

test('a marked point a later write leaves out is off the list, and the session is told', t => {
  for (const risks of [[{ risk: 'Another one', tag: 'open' }], [], null]) {
    const run = again(closed(t, [WRONG]), risks);
    assert.equal(risksOf(run).some(risk => risk.risk === WRONG.risk), false);
    assert.ok(run.said.includes(`node_summaries.draft.risks no longer lists "${WRONG.risk}", which is marked harm fault, and nothing says what became of it. Where it still stands, send it again`), run.said);
  }
});

test('a marked point sent under another tag without proof lands as sent, with its harm and a note, from its own step and a later one', t => {
  for (const tag of ['resolved', 'tradeoff', 'followup']) {
    for (const [send, id] of [[again, 'draft'], [later, 'review']]) {
      const run = send(closed(t, [WRONG]), [{ risk: WRONG.risk, tag }]);
      assert.deepEqual(risksOf(run, id).map(risk => [risk.tag, risk.harm]), [[tag, 'fault']]);
      assert.ok(run.said.includes(`node_summaries.${id}.risks[0] is marked harm fault and was sent as ${tag} without proof: it is no longer listed as open, and nothing shows that it is settled`), run.said);
    }
  }
  const run = later(closed(t, [WRONG]), [{ risk: WRONG.risk, tag: 'resolved', proof: PROOF }]);
  assert.deepEqual(risksOf(run, 'review').map(({ tag, harm, proof }) => [tag, harm, proof]), [['resolved', 'fault', PROOF]]);
  assert.equal(run.said.includes('without proof'), false);
});

test('the gravest harm said of a point is the one recorded', t => {
  const run = again(closed(t, [WRONG]), [{ ...WRONG, harm: 'none' }]);
  kept(run, 'recorded harm fault on node_summaries.draft.risks[0], the gravest said of the point, not none');
  const { harm: _harm, ...plain } = WRONG;
  assert.equal(kept(again(closed(t, [WRONG]), [plain])).harm, 'fault');
  assert.equal(risksOf(again(closed(t, [WRONG]), [{ ...WRONG, harm: 'data' }]))[0].harm, 'data');
});

test('a marked issue the check fixed is proved by that record, and left out it is not missed', t => {
  const issue = { id: 3, severity: 'warning', description: WRONG.risk, fixed: false };
  const start = () => closed(t, [{ ...WRONG, point: 'finding-3' }], {}, { verification_context: { issues_found: [issue] } });
  const fixed = { verification_context: { issues_found: [{ ...issue, fixed: true }] } };
  const run = start();
  ok(write(run, { ...fixed, ...summaries('draft', [{ risk: WRONG.risk, tag: 'resolved', point: 'finding-3' }]) }));
  assert.equal(risksOf(run)[0].proof, 'the check recorded issue 3 as fixed');
  assert.equal(ok(write(start(), { ...fixed, ...summaries('draft', []) })).includes('no longer lists'), false);
});

test('sent open and resolved in one write it is open once', t => {
  kept(again(closed(t, [WRONG]), [WRONG, { risk: WRONG.risk, tag: 'resolved' }]));
  kept(again(closed(t, [WRONG]), [WRONG, { risk: WRONG.risk, tag: 'resolved', proof: PROOF }]), 'this write sends it both open and resolved');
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
  // Another reason alone does not lift it; left out it is gone, and the session is told.
  assert.equal(risksOf(again(closed(t, [choice]), [{ ...choice, left: 'tried' }]))[0].left, 'choice');
  const gone = again(closed(t, [choice]), []);
  assert.deepEqual(risksOf(gone), []);
  assert.ok(gone.said.includes('which is left as a choice, and nothing says what became of it'), gone.said);
  for (const tag of ['resolved', 'tradeoff', 'followup']) assert.deepEqual(risksOf(later(closed(t, [choice]), [{ risk: choice.risk, tag }]), 'review').map(risk => [risk.tag, risk.left]), [['open', 'choice']], tag);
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
    assert.ok(run.said.includes(`recorded node_summaries.draft.risks[0] as open: ${why}`), `${why}\n${run.said}`);
    assert.deepEqual(risksOf(run).map(risk => [risk.tag, risk.harm]), [['open', 'data']]);
  }
  // An unmarked point stays too: what it rests on was not found.
  const plain = again(closed(t, [{ risk: DRAFTS.risk, tag: 'open' }], { decisions: [ANSWER] }), [{ risk: DRAFTS.risk, tag: 'resolved', answered: { ...FOUND, step: 'review' } }]);
  assert.equal(risksOf(plain)[0].tag, 'open');
});

test('an answer is looked for each time the point is sent: one taken back since settles nothing', t => {
  const claim = [{ risk: DRAFTS.risk, tag: 'resolved', answered: FOUND }];
  const run = again(closed(t, [DRAFTS], { decisions: [ANSWER] }), claim);
  again(run, [{ risk: DRAFTS.risk, tag: 'resolved' }]);
  assert.equal(risksOf(run)[0].answered.answer, FOUND.answer, 'sent without it, it keeps it');
  const back = { ...ANSWER, decision: 'Export them', answer: 'Export them', as_recommended: false, round: 2 };
  for (const risks of [claim, [{ risk: DRAFTS.risk, tag: 'resolved' }]]) {
    const late = again(again(closed(t, [DRAFTS], { decisions: [ANSWER] }), claim), risks, { decisions: [ANSWER, back] });
    assert.deepEqual(risksOf(late).map(risk => [risk.tag, risk.harm]), [['open', 'data']], late.said);
  }
});

test('a step that closes is told which open points do not say why they are left or what harm they could do', t => {
  const run = closed(t, [WRONG, { risk: 'The wording differs', tag: 'open', left: 'choice' }]);
  assert.ok(run.said.includes('note: open points of node_summaries.draft.risks: 1 of 2 do not say why they are left: add left, one of tried, permission, choice, waits; 1 of 2 do not say what harm they could do: add harm, one of fault, access, data, money, promise, none'), run.said);
  assert.equal(closed(t, [{ ...WRONG, left: 'tried' }]).said.includes('do not say'), false);
});

// ---------------------------------------------------------------------------
// what a reader is told
// ---------------------------------------------------------------------------

const out = (run, ...flags) => { const got = verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', ...flags]); assert.equal(got.code, 0, got.stderr); return got.stdout; };
const asked = (run, profile = 'rich') => JSON.parse(out(run, '--json', `--picker=${profile}`)).question;
const linesOf = question => question.split('\n');

test('the question counts the points settled with a proof and those answered before, and lists neither', t => {
  const decisions = [ANSWER];
  const run = later(closed(t, [WRONG, { risk: 'The reader loses its place', tag: 'open', harm: 'fault' }, DRAFTS], { decisions }), [
    { risk: WRONG.risk, tag: 'resolved', proof: PROOF },
    { risk: 'The reader loses its place', tag: 'resolved', proof: 'seen on a phone' },
    { risk: DRAFTS.risk, tag: 'resolved', answered: FOUND },
    { risk: 'The old import was still called', tag: 'resolved', change: 'Removed' },
  ]);
  for (const profile of ['rich', 'plain']) {
    const lines = linesOf(asked(run, profile));
    assert.ok(lines.includes('2 points settled by the run, under More details.'), lines.join('\n'));
    assert.ok(lines.includes('1 point you already answered, under More details.'));
    assert.equal(lines.some(line => line.includes(PROOF) || line.startsWith('Open risks')), false);
  }
  const details = out(run, '--ask', '--details');
  const settled = details.slice(details.indexOf('**Settled**')).split('\\n').join('\n');
  assert.ok(settled.includes(`- ${WRONG.risk} — settled: ${PROOF}`), settled);
  assert.ok(details.replaceAll('\\"', '"').includes('- Should drafts be exported — you answered "Leave them out" to "Should drafts be exported?" (Draft)'), details);
  assert.match(settled, /→ Removed(\n|\\n|"|$)/);
  const { resolved } = JSON.parse(out(run, '--checkpoint')).risks;
  assert.deepEqual(resolved.map(({ proof, answered, harm }) => [proof, answered?.answer, harm]), [[PROOF, undefined, 'fault'], ['seen on a phone', undefined, 'fault'], [undefined, 'Leave them out', 'data'], [undefined, undefined, undefined]]);
  assert.ok(out(run).includes(`${WRONG.risk} — settled: ${PROOF}`));
});

test('why a point is left stands under More details, in the text brief and in the request, and not in the question', t => {
  const words = { tried: 'tried twice', permission: 'needs your permission', choice: 'is a choice', waits: 'can only be seen later' };
  for (const [left, said] of Object.entries(words)) {
    const run = later(closed(t, [{ risk: 'The count is wrong', tag: 'open', left, harm: 'fault' }]));
    assert.equal(asked(run).includes(said), false);
    assert.ok(asked(run).includes('- The count is wrong'));
    assert.ok(out(run, '--ask', '--details').includes(`- The count is wrong — ${said}`), left);
    assert.ok(out(run).includes(`The count is wrong — ${said}`));
    assert.ok(out(run, '--oneline').includes(`The count is wrong — ${said}`));
    const [point] = JSON.parse(out(run, '--checkpoint')).risks.open;
    assert.deepEqual([point.left, point.harm], [left, 'fault']);
  }
});

test('the marks change neither order, nor count, nor recommendation, nor the question', t => {
  const three = marks => ['One is off', 'Two is off', 'Three is off'].map((risk, index) => ({ risk, tag: 'open', ...(index === 1 ? marks : {}) }));
  const plain = later(closed(t, three({})));
  const marked = later(closed(t, three({ harm: 'money', left: 'tried', settled_by: 'ai' })));
  assert.equal(asked(marked), asked(plain));
  const read = run => { const { recommended, risks, options } = JSON.parse(out(run, '--checkpoint')); return { recommended, order: risks.open.map(each => each.risk), options }; };
  assert.deepEqual(read(marked), read(plain));
});

test('a full question keeps both counts within its limit', t => {
  const long = index => `Point ${index} ${'of the long list that takes a great deal of the room there is in a question '.repeat(5)}`.trim();
  const run = later(closed(t, [WRONG, DRAFTS, ...[1, 2, 3, 4, 5].map(index => ({ risk: long(index), tag: 'open', harm: 'fault' }))], { decisions: [ANSWER] }), [
    { risk: WRONG.risk, tag: 'resolved', proof: PROOF }, { risk: DRAFTS.risk, tag: 'resolved', answered: FOUND },
  ], { headline: 'Reviewed.', summary: `Reviewed. ${'It was read line by line and compared with the outline. '.repeat(30)}` });
  const question = asked(run);
  assert.ok(question.length <= 1800, String(question.length));
  assert.ok(linesOf(question).includes('1 point settled by the run, under More details.'), question);
  assert.ok(linesOf(question).includes('1 point you already answered, under More details.'));
  assert.match(question, /\+\d more|Open risks: 5/);
});

test('a marked point of the step whose decision areas were asked is still listed; an unmarked one is not', t => {
  const run = scratch(t);
  const file = path.join(run.root, 'areas.yml');
  fs.writeFileSync(file, `name: areas
version: 1
description: "Writes ways, asks them."
nodes:
  ways:
    uses: direct:ways
    needs: []
    outputs:
      artifacts: {decision_areas: outputs/areas.json}
  choosing:
    uses: direct:choosing
    needs: [ways]
    with: {decision_areas: "\${ways.artifacts.decision_areas}"}
  review-approval:
    type: gate
    needs: [choosing]
    ask: "Go on?"
    options: {go-on: continue, halt: stop}
`);
  fs.writeFileSync(path.join(run.root, 'areas.md'), '# Areas\n\nTwo steps.\n\n## `ways`\n\nWrite.\n\n## `choosing`\n\nAsk.\n');
  freeze(run, { definition: file });
  ok(write(run, { nodes: { ways: { status: 'completed' } }, ...summaries('ways', [{ risk: 'Nobody costed it', tag: 'open' }, { risk: 'Old links break', tag: 'open', harm: 'promise' }]) }));
  ok(write(run, { nodes: { choosing: { status: 'completed' } }, ...summaries('choosing') }));
  const question = asked(run);
  assert.ok(question.includes('- Old links break'), question);
  assert.equal(question.includes('Nobody costed it'), false);
});

test('a later step is told what a point could do and why it is left, and what sending it settled does', t => {
  const told = run => { const got = verb(['prior-context', `--state=${run.state}`, '--node=review']); assert.equal(got.code, 0, got.stderr); return got.stdout; };
  const marked = told(closed(t, [{ ...WRONG, left: 'tried' }]));
  assert.match(marked, /The count is wrong after a search.* — harm: fault — left: tried/);
  assert.ok(marked.includes('A harm is no longer listed once a step sends the point settled, so send that only with `proof`'));
  assert.equal(told(closed(t, [{ risk: WRONG.risk, tag: 'open' }])).includes('harm'), false);
});

test('the texts a step reads name every mark the engine takes, and promise no more than it checks', () => {
  const read = file => fs.readFileSync(path.join(ENGINE_DIR, file), 'utf8').replace(/\s+/g, ' ');
  const [row, contract, guide] = ['references/node-conventions.md', 'references/node-summaries.md', 'workflows/development.md'].map(read);
  for (const word of ['tried', 'permission', 'choice', 'waits']) for (const text of [row, contract]) assert.ok(text.includes(`\`${word}\``), word);
  for (const word of ['fault', 'access', 'data', 'money', 'promise', 'none']) assert.ok(contract.includes(`\`${word}\``), word);
  assert.ok(row.includes('two rounds at most') && row.includes('Never widen rights, change the approved scope, or weaken or skip a test for it.'));
  assert.ok(guide.includes('unless it is about access, data, money or a promise'));
  assert.ok(guide.includes('When the tests cannot run, or for any other fault, the risk stays `open` with its option'));
});

test('a claim that a person settled a point, resting on other words of theirs, leaves it open', t => {
  // Each point beside the recorded question and answer such a claim was once made from; the last two claims were wrong.
  const claims = [
    ['An image file is left out as Image though it can carry script', 'Is the rest of the kind table right?', 'Mark the table confirmed'],
    ['Cards that stay open after acting are a defect for the check to fix', 'Which findings should the check fix?', 'Fix the five cards'],
    ['The smaller card is a separate proposal for somebody to place', 'Which additions belong on the page?', 'Leave the card for later'],
    ['You have not yet said whether the trial may use your account', 'How should the trial be run?', 'Once, in a scratch project'],
    ['Until the next version, names and order come from the labels', 'The brief is ready. Go on?', 'Approve the brief'],
    ['The specification does not state the exception you chose', 'What should a reader without access see?', 'Only the next step'],
  ];
  for (const [risk, question, answer] of claims) {
    const decisions = [{ ...ANSWER, question, answer, decision: answer }];
    const run = again(closed(t, [{ risk, tag: 'open' }], { decisions }), [{ risk, tag: 'resolved', answered: { ...FOUND, answer } }]);
    assert.ok(run.said.includes('the question drafts does not name this point'), run.said);
    assert.deepEqual(risksOf(run).map(each => each.tag), ['open']);
  }
});

test('why a choice was none stands under More details beside its proof', t => {
  const choice = { risk: 'Which way to sort', tag: 'open', left: 'choice' };
  const run = later(closed(t, [choice]), [{ risk: choice.risk, tag: 'resolved', proof: PROOF, no_choice: 'the outline already names the order' }]);
  assert.ok(linesOf(asked(run)).includes('1 point settled by the run, under More details.'));
  const details = out(run, '--ask', '--details');
  assert.ok(details.includes(PROOF) && details.includes('the outline already names the order'), details);
});

test('marked points beyond those the question lists are in its count', t => {
  const run = later(closed(t, [1, 2, 3, 4, 5, 6].map(index => ({ risk: `Part ${index} is off`, tag: 'open', harm: 'fault', left: 'tried' }))));
  const question = asked(run);
  const listed = linesOf(question).filter(line => /^- Part \d is off/.test(line)).length;
  assert.ok(listed < 6, question);
  assert.ok(question.includes(`+${6 - listed} more`), question);
});

test('a checkpoint a coordinator answered neither answers nor accepts a marked point: it is open at the last approval and said at the close', t => {
  const hub = { answered_by: 'hub', at: '2026-01-05T09:05:00Z', via: 'cockpit', actor: { kind: 'coordinator', id: 'hub' } };
  const point = { ...WRONG, left: 'tried' };
  const run = closed(t, [point], {}, { orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } });
  ok(write(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } }, node_summaries: { 'side-note': { summary: 'Noted.' } } }));
  later(run);
  ok(write(run, { nodes: { 'review-approval': { status: 'completed' } }, node_summaries: { 'review-approval': { decisions: [{ option: 'publish-draft', ...hub }] } } }));
  assert.deepEqual(readState(run).node_summaries['review-approval'].decisions.map(each => each.actor), [hub.actor]);

  // Going on is no answer to the point, whatever a later step rests its claim on.
  const { risk } = WRONG;
  const publish = risks => { run.said = ok(write(run, { nodes: { publish: { status: 'completed' } }, ...summaries('publish', risks) })); };
  for (const claim of [
    { risk, tag: 'resolved', answered: { step: 'review-approval', question_id: 'review-approval', answer: 'Publish' } },
    { risk, tag: 'tradeoff', accepted: 'review-approval' },
  ]) {
    publish([claim]);
    kept(run, null, 'publish');
  }
  const { risks } = JSON.parse(ok(verb(['gate-brief', `--state=${run.state}`, '--node=final-approval', '--checkpoint'])));
  assert.deepEqual(risks.open.map(each => [each.risk, each.harm, each.left]), [[risk, 'fault', 'tried']]);
  assert.deepEqual(risks.resolved ?? [], []);

  // A driver says its own closing words; the engine prints its lines at the terminal.
  ok(write(run, { orchestrator: { driver: { kind: 'terminal' } } }));
  ok(write(run, { nodes: { 'final-approval': { status: 'completed' } }, node_summaries: { 'final-approval': { decisions: [{ option: 'close' }] } }, task: { status: 'completed' } }));
  const said = ok(verb(['run-complete', `--state=${run.state}`])).split('\n').filter(line => line.startsWith('say under') && line.includes(risk));
  assert.deepEqual(said, [`say under Needs you, in these words: ${risk} → count again (tried twice)`]);
});

const REPEAT = { risk: 'Searching breaks the counter', tag: 'resolved' };
/** What the question, More details and the page say of the points `risks` leaves on the closed step. */
function shownFrom(t, risks) {
  const run = closed(t, [WRONG]);
  const point = risksOf(run)[0].point;
  ok(write(run, { nodes: { review: { status: 'running' } } }));
  // The check of the step found two issues, whose names its items may carry.
  ok(write(run, { verification_context: { node: 'review', cycle: 1, issues_found: [2, 3].map(id => ({ id, severity: 'info', source: 'code_risk', description: `Finding number ${id}`, fixable: true, risky: false, fixed: false })) } }));
  later(run, risks(point));
  return { run, point, question: asked(run), details: JSON.parse(out(run, '--json', '--picker=rich')).more_details, page: readDashboard(run).phases.find(phase => phase.id === 'review').risks ?? [] };
}

test('an item that repeats another point is not counted as settled, and says which point it is', t => {
  const open = { risk: 'The total is off by one', tag: 'open', harm: 'fault', left: 'tried', point: 'finding-2' };
  const { run, question, details, page } = shownFrom(t, () => [open, { ...REPEAT, proof: 'same as finding-2', harm: 'fault' }]);
  assert.deepEqual(risksOf(run, 'review').map(risk => risk.tag), ['open', 'resolved']);
  assert.doesNotMatch(question, /settled by the run/);
  assert.match(details, /\*\*Listed twice\*\*\n- Searching breaks the counter → the same point as "The total is off by one"/);
  assert.doesNotMatch(details, /\*\*Settled\*\*/);
  assert.deepEqual(page.map(risk => risk.risk), [open.risk]);
});

test('a repeat left as a choice needs no reason why it was none, and one of an earlier step\'s point names that', t => {
  const { run, point, question } = shownFrom(t, name => [{ ...REPEAT, proof: `Same as ${name}.`, harm: 'fault', left: 'choice' }]);
  assert.deepEqual(risksOf(run, 'review').map(risk => [risk.tag, risk.proof]), [['resolved', `Same as ${point}.`]]);
  assert.doesNotMatch(question, /settled by the run/);
});

test('a repeat of no point, of another repeat, or of a point said to harm nobody is open', t => {
  for (const [risks, note] of [
    [[{ ...REPEAT, proof: 'same as finding-9', harm: 'fault' }], /same as finding-9, which is no other point of the run/],
    [[{ ...REPEAT, proof: 'same as finding-2', harm: 'fault', point: 'finding-3' }, { risk: 'The sum is wrong', tag: 'resolved', proof: 'same as finding-3', harm: 'fault', point: 'finding-2' }], /only repeats another itself/],
    [[{ ...REPEAT, proof: 'same as finding-2', harm: 'data' }, { risk: 'The label is long', tag: 'open', harm: 'none', point: 'finding-2' }], /it repeats finding-2, which is not marked harm data/],
  ]) {
    const { run } = shownFrom(t, () => risks);
    assert.equal(risksOf(run, 'review').find(risk => risk.risk === REPEAT.risk).tag, 'open', JSON.stringify(risks));
    assert.match(run.said, note);
  }
});

test('a proof in other words still settles its point, and the text a step reads says how to name a repeat', t => {
  const { question } = shownFrom(t, () => [{ ...REPEAT, proof: 'The same as finding-2 in the test run', harm: 'fault' }]);
  assert.match(question, /1 point settled by the run/);
  assert.match(fs.readFileSync(path.join(ENGINE_DIR, 'references/node-summaries.md'), 'utf8'), /`proof: "same as <that point's name>"`/);
});

/** The panel the last write of a brief drew beside the question of `gate`. */
const panelAt = (run, gate) => { assert.equal(verb(['gate-brief', `--state=${run.state}`, `--node=${gate}`]).code, 0); return JSON.parse(fs.readFileSync(path.join(run.dir, 'display/next.json'), 'utf8')); };

const TWO_GATES = `name: two-gates
version: 1
description: "Writes a page and publishes it, each approved."
nodes:
  draft: {uses: "direct:draft", needs: []}
  draft-approval:
    type: gate
    needs: [draft]
    ask: "Approve the draft?"
    options: {approve: continue, stop: stop}
  publish: {uses: "direct:publish", needs: [draft-approval]}
  final-approval:
    type: gate
    needs: [publish]
    ask: "Close the run?"
    options: {close: continue, stop: stop}
display:
  titles: {draft: Draft, publish: Publish}
  option_labels:
    draft-approval: {approve: Publish it, stop: Stop}
    final-approval: {close: Close, stop: Stop}
`;

test('the panel of a later checkpoint counts the points earlier ones left open, and those alone', t => {
  const run = scratch(t);
  const definition = path.join(path.dirname(run.dir), 'two-gates.yml');
  fs.writeFileSync(definition, TWO_GATES);
  fs.writeFileSync(definition.replace('.yml', '.md'), '## draft\n\nWrite it.\n\n## publish\n\nPublish it.\n');
  freeze(run, { definition });
  ok(write(run, { nodes: { draft: { status: 'completed' } }, ...summaries('draft', [WRONG, { risk: 'Exports are slow', tag: 'open' }, { risk: 'Old files stay', tag: 'followup' }]) }));
  const counts = gate => {
    ok(verb(['gate-brief', `--state=${run.state}`, `--node=${gate}`]));
    const panel = JSON.parse(fs.readFileSync(path.join(run.dir, 'display/next.json'), 'utf8'));
    return [panel.parts.find(part => part.key === 'counts').risks, panel.parts.find(part => part.key === 'counts').open, panel.glance.find(line => line.startsWith('Decided'))];
  };
  assert.deepEqual(counts('draft-approval'), ['2 open risks', 2, 'Decided: 0 · open risks: 2']);
  ok(write(run, { nodes: { 'draft-approval': { status: 'completed' } }, node_summaries: { 'draft-approval': { decisions: [{ option: 'approve' }] } } }));
  const publish = risks => ok(write(run, { nodes: { publish: { status: 'completed' } }, ...summaries('publish', risks, { fixes_applied: [] }) }));
  publish([]);
  assert.deepEqual(counts('final-approval'), ['2 open risks from earlier checkpoints', 0, 'Decided: 0 · open risks: 2 earlier']);
  ok(write(run, { node_summaries: { publish: { summary: 'Published.', headline: 'Published.', fixes_applied: [{ finding: 'A dead link', change: 'removed' }] } } }));
  assert.equal(counts('final-approval')[2], 'Decided: 0 · fixed: 1 · open earlier: 2', 'the count is never cut');
  publish([{ risk: 'The link is long', tag: 'open' }, { risk: 'Exports are slow', tag: 'resolved', proof: PROOF }]);
  assert.deepEqual(counts('final-approval'), ['1 open risk, 1 more from earlier checkpoints', 1, 'Decided: 0 · open risks: 1']);
  publish([{ risk: 'Exports are slow', tag: 'resolved', proof: PROOF }, { risk: WRONG.risk, tag: 'resolved', proof: PROOF }]);
  assert.deepEqual(counts('final-approval'), ['no open risks', 0, 'Decided: 0 · open risks: 0']);
});
