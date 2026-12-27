import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, freeze, readState, scratch, variantRoot, verb, write, run as runScript } from '../helpers.mjs';
import { sameGiven } from '../../plugins/maister/skills/workflow-engine/scripts/lib/answer-match.mjs';

// One option is one answer, in whichever of its forms a session records it:
// the label, the label as a picker shows it, in quotation marks, with its
// description, or the option's id. An answer said again so keeps the name and
// the time of the person who gave it, and nothing else ever takes them.

const OPTIONS = [
  { id: 'way-1', label: '7 days', description: 'a reminder goes out after a week' },
  { id: 'way-2', label: '14 days', description: 'two weeks' },
  { id: 'way-3', label: '7 days, then ask', description: 'the reader is asked first' },
];
const FORMS = ['7 days', '7 days (Recommended)', '"7 days"', '“7 days”', 'way-1', '7 days — a reminder goes out after a week', '7 days: a reminder goes out after a week', '7 days (a reminder goes out after a week.)', '7 Days.'];
const EARLIER = '2026-01-05T09:05:00Z';
const LATER = '2026-01-05T11:00:00Z';
const QUESTION = 'How long is a book held?';
const COCKPIT = { kind: 'cockpit', cwd: '/work' };
const HELD = { decision: '7 days', by: 'operator', question_id: 'hold', question: QUESTION, answer: '7 days', answered_by: 'dana', at: EARLIER };

const answered = (answer, extra = {}) => ({ decision: answer, by: 'operator', question_id: 'hold', question: QUESTION, answer, ...extra });
const send = (run, items) => write(run, { node_summaries: { analysis: { decisions: items } } });
const decisions = run => readState(run).node_summaries.analysis.decisions;
const notTheirs = result => result.stderr.split('\n').filter(line => line.startsWith('warning: answer-not-the-persons:'));

/** A run whose step asked `QUESTION`, with its request file still there, and holds `held`. */
function asked(t, { driver = null, held = [HELD], request = true } = {}) {
  const run = scratch(t);
  freeze(run, driver === null ? {} : { orchestrator: { driver } });
  if (request) {
    fs.mkdirSync(path.join(run.dir, 'gates'), { recursive: true });
    const options = OPTIONS.map(each => `      - {id: ${each.id}, label: ${JSON.stringify(each.label)}, description: ${JSON.stringify(each.description)}}`).join('\n');
    fs.writeFileSync(path.join(run.dir, 'gates/analysis.request.yml'),
      `node: analysis\nkind: question\nquestions:\n  - id: hold\n    question: ${JSON.stringify(QUESTION)}\n    options:\n${options}\n`);
  }
  send(run, held);
  return run;
}

test('every form of an option is that option, and no other', () => {
  for (const one of FORMS) {
    for (const other of FORMS) assert.equal(sameGiven({ answer: one }, { answer: other }, () => OPTIONS), true, `${one} | ${other}`);
    for (const other of ['14 days', 'way-2', '7 days, then ask', 'way-3', '7 days, then ask (Recommended)', 'a few days', '7 days, but not in August']) {
      assert.equal(sameGiven({ answer: one }, { answer: other }, () => OPTIONS), false, `${one} | ${other}`);
    }
  }
});

test('words that fit two options name neither, and a recorded id says which one was meant', () => {
  const alike = [{ id: 'a', label: 'Keep it' }, { id: 'b', label: 'Keep it (Recommended)' }];
  assert.equal(sameGiven({ answer: 'Keep it' }, { answer: 'Keep it (Recommended)' }, () => alike), false);
  assert.equal(sameGiven({ answer: 'Keep it', chosen: ['a'] }, { answer: 'Keep it', chosen: ['b'] }, () => alike), false);
  assert.equal(sameGiven({ answer: 'Keep it', way: 'a' }, { answer: 'a' }), true, 'known from the held answer alone');
});

test('with no options known, only the mark, quotation marks, case and spacing are set aside', () => {
  assert.equal(sameGiven({ answer: '7 days' }, { answer: '"7  days" (Recommended)' }), true);
  assert.equal(sameGiven({ answer: '7 days' }, { answer: '7 days — a reminder goes out after a week' }), false);
  assert.equal(sameGiven({ answer: '7 days' }, { answer: 'way-1' }), false);
  assert.equal(sameGiven({ option: 'continue' }, { option: 'continue (Recommended)' }), false, 'a checkpoint\'s option is compared as it is');
});

test('other words are another answer, though they carry the option id of the one before', () => {
  const held = { answer: '7 days', chosen: ['way-1'] };
  for (const options of [() => OPTIONS, () => []]) {
    for (const words of ['7 days, tied to the return', 'Say nothing at all', '14 days', '7 days, then ask', ['Say nothing at all']]) {
      assert.equal(sameGiven(held, { answer: words, chosen: ['way-1'] }, options), false, `${words}`);
      assert.equal(sameGiven({ answer: 'way-1' }, { answer: words, chosen: ['way-1'] }, options), false, `${words}, the held answer being the id`);
    }
    assert.equal(sameGiven(held, { decision: 'Say nothing at all', chosen: ['way-1'] }, options), false, 'no answer, only the id');
    assert.equal(sameGiven(held, { answer: '7 days (Recommended)', chosen: ['way-1'] }, options), true);
    assert.equal(sameGiven(held, { answer: 'way-1' }, options), true);
  }
  const alike = [{ id: 'a', label: 'Keep it' }, { id: 'b', label: 'Keep it (Recommended)' }];
  assert.equal(sameGiven({ answer: 'Keep it', chosen: ['a'] }, { answer: '"Keep it"', chosen: ['a'] }, () => alike), true, 'the id tells two like labels apart');
});

test('several options picked are the same answer in any order, and never with one more', () => {
  const pair = { answer: '7 days, 14 days', chosen: ['way-1', 'way-2'] };
  assert.equal(sameGiven(pair, { answer: ['14 days', '7 days (Recommended)'] }, () => OPTIONS), true);
  assert.equal(sameGiven(pair, { answer: '7 days' }, () => OPTIONS), false);
  assert.equal(sameGiven(pair, { answer: '7 days, 14 days and a note', chosen: ['way-1', 'way-2'] }, () => OPTIONS), false);
});

for (const [where, driver] of [['a terminal', null], ['a driver', COCKPIT]]) {
  test(`under ${where}, an answer said again in any form keeps the person's name and first time`, t => {
    for (const form of FORMS) {
      const run = asked(t, { driver });
      const result = send(run, [answered(form)]);
      const [item, ...more] = decisions(run);
      assert.deepEqual([item.by, item.answered_by, item.at, more.length], ['operator', 'dana', EARLIER, 0], form);
      assert.deepEqual(notTheirs(result), [], form);
    }
  });
}

test('an answer said again with the person\'s name and no time is theirs, in any form, with no warning', t => {
  for (const form of FORMS) {
    const run = asked(t, { driver: COCKPIT });
    const result = send(run, [answered(form, { answered_by: 'dana', via: 'cockpit' })]);
    assert.deepEqual(notTheirs(result), [], `${form}: ${result.stderr}`);
    assert.deepEqual([decisions(run)[0].by, decisions(run)[0].at], ['operator', EARLIER], form);
  }
});

test('a real change of mind is no repeat: it takes neither the name nor the time held', t => {
  const run = asked(t);
  send(run, [answered('14 days')]);
  const [item] = decisions(run);
  assert.notEqual(item.answered_by, 'dana');
  assert.notEqual(item.at, EARLIER);
});

test('a new answer with its own time and name is that person\'s, though it says the same', t => {
  const run = asked(t, { driver: COCKPIT });
  send(run, [answered('7 days (Recommended)', { answered_by: 'kim', via: 'cockpit', at: LATER })]);
  assert.deepEqual([decisions(run)[0].answered_by, decisions(run)[0].at], ['kim', LATER]);
  const nameless = asked(t);
  send(nameless, [answered('7 days', { at: LATER })]);
  assert.notEqual(decisions(nameless)[0].answered_by, 'dana', 'another time is another answer');
});

test('an answer to one question gives its name and time to no other, whether the questions have ids or not', t => {
  const run = asked(t);
  send(run, [HELD, answered('7 days', { question_id: 'renew', question: 'How long is a renewal?' })]);
  const renewal = decisions(run).find(item => item.question_id === 'renew');
  assert.notEqual(renewal.answered_by, 'dana');
  assert.notEqual(renewal.at, EARLIER);

  const bare = asked(t, { request: false, held: [{ decision: 'Renewals are allowed', by: 'operator', answer: 'Yes', answered_by: 'dana', at: EARLIER }] });
  send(bare, [{ decision: 'Late books are listed', by: 'operator', answer: 'Yes' }]);
  const other = decisions(bare).find(item => item.decision === 'Late books are listed');
  assert.notEqual(other.answered_by, 'dana');
  assert.notEqual(other.at, EARLIER);
});

test('a copy that gives another answer never replaces the person\'s', t => {
  const run = asked(t, { driver: COCKPIT });
  const result = send(run, [HELD, answered('14 days', { question_id: 'hold-again', answered_by: 'dana', via: 'cockpit' })]);
  assert.equal(decisions(run).find(item => item.question_id === 'hold').answer, '7 days');
  assert.equal(notTheirs(result).length, 1, result.stderr);
});

test('under a driver, other words sent with the held option id are left out, and never take the person\'s name or time', t => {
  const run = asked(t, { driver: COCKPIT, held: [{ ...HELD, chosen: ['way-1'], via: 'cockpit' }] });
  const result = send(run, [answered('7 days, tied to the return', { chosen: ['way-1'] })]);
  const items = decisions(run);
  assert.deepEqual(items.filter(item => item.answered_by === 'dana' || item.at === EARLIER).map(item => item.answer).filter(answer => answer !== '7 days'), []);
  assert.deepEqual(items.map(item => [item.answer, item.by, item.answered_by, item.at]), [['7 days', 'operator', 'dana', EARLIER]]);
  assert.equal(notTheirs(result).length, 1, result.stderr);
});

test('an answer said again without its question id is the one held, not a second one', t => {
  for (const driver of [null, COCKPIT]) {
    for (const form of FORMS) {
      const run = asked(t, { driver });
      const { question_id: _id, ...bare } = answered(form);
      const result = send(run, [bare]);
      assert.deepEqual(decisions(run).map(item => [item.question_id, item.by, item.answered_by, item.at]), [['hold', 'operator', 'dana', EARLIER]], form);
      assert.deepEqual(notTheirs(result), [], form);
    }
  }
  const other = asked(t);
  const { question_id: _id, ...bare } = answered('14 days');
  send(other, [bare]);
  assert.equal(decisions(other).find(item => item.question_id === 'hold').answer, '7 days', 'another answer takes no id');
});

test('under a driver, an answer held without a question id stays the person\'s when it is said again', t => {
  const { question_id: _id, ...held } = HELD;
  const run = asked(t, { driver: COCKPIT, request: false, held: [held] });
  const { question_id: _none, ...bare } = answered('7 days');
  const result = send(run, [bare]);
  assert.deepEqual(decisions(run).map(item => [item.by, item.answered_by, item.at]), [['operator', 'dana', EARLIER]]);
  assert.deepEqual(notTheirs(result), []);
  const changed = asked(t, { driver: COCKPIT, request: false, held: [held] });
  assert.equal(notTheirs(send(changed, [{ ...bare, decision: 'Keep it', answer: 'Keep it' }])).length, 1);
  assert.deepEqual(decisions(changed), decisions(run), 'other words take nothing\'s place');
});

test('a finished checkpoint\'s answer sent again without a name keeps the name it has, and one asked again does not', t => {
  const run = scratch(t, { fixture: 'gate' });
  freeze(run);
  write(run, { nodes: { analysis: { status: 'completed' } } });
  const answers = item => write(run, { nodes: { approval: { status: 'completed' } }, node_summaries: { approval: { decisions: [item] } } });
  answers({ option: 'continue', answered_by: 'dana', at: EARLIER });
  answers({ option: 'continue' });
  const held = () => readState(run).node_summaries.approval.decisions.at(-1);
  assert.deepEqual([held().answered_by, held().at], ['dana', EARLIER]);
  fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replace(/^( {4}approval: \{.*status: )completed/m, '$1pending'));
  answers({ option: 'continue' });
  assert.notEqual(held().answered_by, 'dana');
  assert.notEqual(held().at, EARLIER);
});

const COCKPIT_HELD = { ...HELD, via: 'cockpit' };

test('under a driver, another answer with nothing to show a person gave it never takes the place of theirs, and is warned of', t => {
  const { question_id: _id, ...unnamed } = answered('Every week');
  const cases = [
    ['named, no time', answered('Every week', { answered_by: 'dana', via: 'cockpit' }), 'with no time of its own'],
    ['named, the time held', answered('Every week', { answered_by: 'dana', via: 'cockpit', at: EARLIER }), 'with no time of its own'],
    ['another name, no time', answered('Every week', { answered_by: 'kim' }), 'with no time of its own'],
    ['no name, no time', answered('Every week'), 'with no name'],
    ['no name, a time of its own', answered('Every week', { at: LATER }), 'with no name'],
    ['a placeholder for a name', answered('Every week', { answered_by: 'operator', at: LATER }), 'with no name'],
    ['no question id', { ...unnamed, answered_by: 'dana' }, 'with no time of its own'],
    ['the question reworded', answered('Every week', { question: 'For how long is a book held?', answered_by: 'dana' }), 'with no time of its own'],
  ];
  for (const driver of [COCKPIT, { ...COCKPIT, kind: 'dispatch' }]) {
    for (const [what, item, lacks] of cases) {
      const run = asked(t, { driver, held: [COCKPIT_HELD] });
      const before = decisions(run);
      const result = send(run, [item]);
      assert.deepEqual(decisions(run), before, what);
      assert.deepEqual(notTheirs(result), [`warning: answer-not-the-persons:analysis — the answer "Every week" to "${item.question}" was sent as a person's ${lacks} and is not recorded: `
        + 'the answer the person gave, "7 days", stays with its name and time. If the person really changed their mind, ask the question again, so that the new answer comes in with its own time'], what);
    }
  }
  // Beside the held answer sent again, only the other one is left out.
  const run = asked(t, { driver: COCKPIT, held: [COCKPIT_HELD] });
  send(run, [COCKPIT_HELD, answered('Every week', { answered_by: 'dana' })]);
  assert.deepEqual(decisions(run).map(item => item.answer), ['7 days']);
});

test('under a driver, an answer a person can have given still replaces the one held, with no warning', t => {
  for (const [what, extra] of [
    ['a name and a time of its own', { answered_by: 'kim', via: 'cockpit', at: LATER }],
    ['relayed for somebody else', { answered_by: 'dana', via: 'cockpit', on_behalf_of: 'Ana' }],
  ]) {
    const run = asked(t, { driver: COCKPIT, held: [COCKPIT_HELD] });
    const result = send(run, [answered('Every week', extra)]);
    assert.deepEqual(decisions(run).map(item => [item.answer, item.by, item.answered_by]), [['Every week', 'operator', extra.answered_by]], what);
    assert.deepEqual(notTheirs(result), [], what);
  }
});

test('what the run settles itself, another question under the same id, and every answer at the terminal land as before', t => {
  const run = asked(t, { driver: COCKPIT, held: [COCKPIT_HELD] });
  send(run, [answered('At the desk', { question: 'Where is a book held?' }), { decision: 'Weekly checks', by: 'run', rationale: 'The code does it.' }]);
  assert.deepEqual(decisions(run).map(item => [item.answer ?? item.decision, item.by]), [['7 days', 'operator'], ['At the desk', 'run'], ['Weekly checks', 'run']]);

  for (const extra of [{}, { answered_by: 'dana' }, { answered_by: 'dana', at: EARLIER }, { at: LATER }]) {
    const terminal = asked(t);
    const result = send(terminal, [answered('Every week', extra)]);
    assert.deepEqual(decisions(terminal).map(item => [item.answer, item.by]), [['Every week', 'operator']], JSON.stringify(extra));
    assert.deepEqual(notTheirs(result), []);
  }
});

test('under a driver, the held answer sent again with no name and another time keeps its name and first time, and never gets the account\'s', t => {
  for (const extra of [{}, { via: 'cockpit' }, { answered_by: 'user' }, { actor: { kind: 'person', id: 'x' } }]) {
    const run = asked(t, { driver: COCKPIT, held: [COCKPIT_HELD] });
    const result = send(run, [answered('7 days', { at: LATER, ...extra })]);
    assert.deepEqual(decisions(run).map(item => [item.answer, item.by, item.answered_by, item.at]), [['7 days', 'operator', 'dana', EARLIER]], JSON.stringify(extra));
    assert.deepEqual(notTheirs(result), [`warning: answer-not-the-persons:analysis — the answer "7 days" to "${QUESTION}" was sent again with no name and another time, `
      + 'and nothing shows who gave it then: the person\'s answer stays with its name and first time. Send nothing more for it'], JSON.stringify(extra));
  }
});

test('under a driver, the held answer sent again under its question id with the question reworded and no name is that answer, never the account\'s', t => {
  const REWORDED = 'For how long is a book held at the desk?';
  for (const extra of [{}, { at: EARLIER }, { at: LATER }, { at: LATER, via: 'cockpit' }, { answered_by: 'user' }]) {
    const run = asked(t, { driver: COCKPIT, held: [COCKPIT_HELD] });
    const before = decisions(run);
    const result = send(run, [answered('7 days', { question: REWORDED, ...extra })]);
    assert.deepEqual(decisions(run), before, JSON.stringify(extra));
    assert.equal(notTheirs(result).length, 1, result.stderr);
    assert.match(result.stderr, /their answer stays as it is, and this one is not recorded/);
  }
  // One id on several answered questions names none of them, and another answer is another decision: both are the run's.
  const other = { ...COCKPIT_HELD, question: 'Where is a book held?', decision: 'At the desk', answer: 'At the desk' };
  for (const [held, answer] of [[[COCKPIT_HELD, other], '7 days'], [[COCKPIT_HELD], 'Every week']]) {
    const run = asked(t, { driver: COCKPIT, held });
    send(run, [answered(answer, { question: REWORDED, at: LATER })]);
    assert.deepEqual(decisions(run).map(item => [item.by, item.answered_by]), [...held.map(() => ['operator', 'dana']), ['run', undefined]], answer);
  }
  // At the terminal it is recorded as it was.
  const run = asked(t);
  send(run, [answered('7 days', { question: REWORDED, at: LATER })]);
  assert.deepEqual(decisions(run).map(item => item.by), ['operator', 'operator']);
});

test('under a driver, an answer passed on for somebody to a second question under one id is recorded for them', t => {
  for (const extra of [{}, { at: LATER }, { at: LATER, via: 'cockpit' }]) {
    const run = asked(t, { driver: COCKPIT, held: [COCKPIT_HELD] });
    const result = send(run, [COCKPIT_HELD, answered('7 days', { question: 'And in August?', on_behalf_of: 'Ana', ...extra })]);
    assert.deepEqual(decisions(run).map(item => [item.question, item.by, item.on_behalf_of]), [[QUESTION, 'operator', undefined], ['And in August?', 'operator', 'Ana']], JSON.stringify(extra));
    assert.deepEqual(decisions(run).map(item => item.answered_by), ['dana', 'operator'], JSON.stringify(extra));
    const before = decisions(run);
    send(run, before);
    assert.deepEqual(decisions(run), before, 'sent again, nothing changes');
    send(run, [answered('7 days', { question: 'And in August?', on_behalf_of: 'Ana', ...extra })]);
    assert.deepEqual(decisions(run).map(item => item.answered_by), ['dana', 'operator'], 'nor when it is sent alone');
    send(run, [answered('14 days', { question: 'And in August?', answered_by: 'kim', at: '2026-01-05T12:00:00Z' })]);
    assert.deepEqual(decisions(run).map(item => [item.answer, item.answered_by]), [['7 days', 'dana'], ['14 days', 'kim']]);
    assert.deepEqual(notTheirs(result), [], JSON.stringify(extra));
  }
  // The held answer was passed on for the same person: with no name, it is that one said again.
  for (const extra of [{}, { at: LATER }]) {
    const run = asked(t, { driver: COCKPIT, held: [{ ...COCKPIT_HELD, on_behalf_of: 'Ana' }] });
    const before = decisions(run);
    const result = send(run, [answered('7 days', { question: 'And in August?', on_behalf_of: 'Ana', ...extra })]);
    assert.deepEqual(decisions(run), before, JSON.stringify(extra));
    assert.equal(notTheirs(result).length, 1, JSON.stringify(extra));
  }
});

test('under a driver, no answer under an id with two questions gets the account\'s name when all is sent again without names', t => {
  const second = { ...COCKPIT_HELD, question: 'And in August?', at: LATER, round: 2 };
  const nameless = ({ answered_by: _who, at: _at, via: _via, ...item }) => item;
  const run = asked(t, { driver: COCKPIT, held: [COCKPIT_HELD, second] });
  const before = decisions(run);
  const result = send(run, before.map(nameless));
  assert.deepEqual(decisions(run).map(item => [item.question, item.answered_by, item.at]), before.map(item => [item.question, 'dana', item.at]));
  assert.deepEqual(notTheirs(result), []);
  // Another answer to a reworded question, with a time and a route but no name, is the run's.
  const other = asked(t, { driver: COCKPIT, held: [COCKPIT_HELD] });
  send(other, [COCKPIT_HELD, answered('Every week', { question: 'And in August?', at: LATER, via: 'cockpit' })]);
  assert.deepEqual(decisions(other).map(item => [item.answer, item.by, item.answered_by, item.via]), [['7 days', 'operator', 'dana', 'cockpit'], ['Every week', 'run', undefined, undefined]]);
});

test('under a driver, the decision alone and an earlier answer said again are the ones held, in silence', t => {
  for (const extra of [{}, { answered_by: 'dana' }]) {
    const run = asked(t, { driver: COCKPIT, held: [{ ...COCKPIT_HELD, decision: 'Hold for 7 days' }] });
    const before = decisions(run);
    const result = send(run, [{ decision: 'Hold for 7 days', by: 'operator', question_id: 'hold', question: QUESTION, ...extra }]);
    assert.deepEqual([decisions(run), notTheirs(result)], [before, []], JSON.stringify(extra));
  }
  const both = [{ ...COCKPIT_HELD, attempt: 1 }, { ...COCKPIT_HELD, decision: '14 days', answer: '14 days', attempt: 2, at: LATER }];
  for (const extra of [{ at: EARLIER }, { attempt: 1 }, { at: EARLIER, attempt: 1 }]) {
    const run = asked(t, { driver: COCKPIT, held: both });
    const before = decisions(run);
    const result = send(run, [both[1], answered('7 days', extra)]);
    assert.deepEqual([decisions(run), notTheirs(result)], [before, []], JSON.stringify(extra));
  }
});

test('under a driver, other words never take the place of an earlier attempt\'s answer either', t => {
  const REWORDED = 'How long is a book held at the desk?';
  for (const question of [QUESTION, REWORDED]) {
    const both = [{ ...COCKPIT_HELD, attempt: 1 }, { ...COCKPIT_HELD, question, decision: '14 days', answer: '14 days', attempt: 2, at: LATER }];
    for (const extra of [{ answered_by: 'dana', at: EARLIER }, { answered_by: 'dana' }, {}]) {
      const what = `${question} ${JSON.stringify(extra)}`;
      const run = asked(t, { driver: COCKPIT, held: both });
      const before = decisions(run);
      const result = send(run, [both[1], answered('Every week', { attempt: 1, ...extra })]);
      assert.deepEqual(decisions(run), before, what);
      assert.equal(notTheirs(result).length, 1, what);
    }
  }
});

test('under a driver, a decision that names no question keeps its person when it is said again, and another one is judged alone', t => {
  const held = { decision: 'The lead line stands', by: 'operator', answered_by: 'dana', at: EARLIER };
  const run = asked(t, { driver: COCKPIT, request: false, held: [held] });
  const before = decisions(run);
  assert.equal(notTheirs(send(run, [{ decision: held.decision, by: 'operator', at: LATER }])).length, 1);
  assert.deepEqual(decisions(run), before);
  send(run, [{ decision: 'The second line goes', by: 'operator', answered_by: 'dana' }]);
  assert.deepEqual(decisions(run).map(item => [item.decision, item.by]), [[held.decision, 'operator'], ['The second line goes', 'operator']]);
});

test('under a driver, an answer sent with an option key is read like any other: the held one stays', t => {
  for (const [words, warned] of [['7 days', 0], ['Every week', 1]]) {
    for (const extra of [{}, { answer: words }, { answer: words, via: 'cockpit' }, { answered_by: 'dana' }]) {
      const run = asked(t, { driver: COCKPIT, held: [COCKPIT_HELD] });
      const before = decisions(run);
      const { answer: _answer, ...item } = answered(words, { option: words });
      const result = send(run, [{ ...item, ...extra }]);
      const what = `${words}, ${JSON.stringify(extra)}`;
      assert.deepEqual(decisions(run).map(each => [each.answer, each.by, each.answered_by, each.at]), before.map(each => [each.answer, each.by, each.answered_by, each.at]), what);
      assert.equal(notTheirs(result).length, warned, what);
      assert.deepEqual(kept(result), [], what);
    }
  }
});

test('under a driver, an answer passed on with no name of who passed it on leaves the held one as it is', t => {
  for (const words of ['Every week', '7 days']) {
    for (const extra of [{}, { at: LATER }, { answered_by: 'user' }]) {
      const run = asked(t, { driver: COCKPIT, held: [COCKPIT_HELD] });
      const before = decisions(run);
      const result = send(run, [answered(words, { on_behalf_of: 'Ana', ...extra })]);
      const what = `${words}, ${JSON.stringify(extra)}`;
      assert.deepEqual(decisions(run), before, what);
      assert.deepEqual(notTheirs(result), [`warning: answer-not-the-persons:analysis — the answer "${words}" to "${QUESTION}" was passed on for Ana without the name of who passed it on and is not recorded: `
        + 'the answer the person gave, "7 days", stays with its name and time. If somebody did pass it on, send it again with their name in answered_by'], what);
    }
  }
});

test('under a driver, the held answer under another name takes the time it was given at only when it has one of its own', t => {
  for (const [extra, how] of [
    [{ answered_by: 'zoe' }, 'under another name, "zoe"'],
    [{ answered_by: 'zoe', at: EARLIER }, 'under another name, "zoe"'],
    [{ answered_by: 'zoe', on_behalf_of: 'Ana' }, 'as passed on for Ana'],
  ]) {
    const run = asked(t, { driver: COCKPIT, held: [COCKPIT_HELD] });
    const before = decisions(run);
    const result = send(run, [answered('7 days', extra)]);
    assert.deepEqual(decisions(run), before, JSON.stringify(extra));
    assert.deepEqual(notTheirs(result), [`warning: answer-not-the-persons:analysis — the answer "7 days" to "${QUESTION}" was sent again ${how}, with no time of its own and is not recorded: `
      + 'the answer stays with the name and time it was first given with. If that person answered it too, ask the question again, so that their answer comes in with its own time'], JSON.stringify(extra));
  }
  // The same name spelled another way is the same person, in silence.
  for (const answered_by of ['Dana', '@dana']) {
    const run = asked(t, { driver: COCKPIT, held: [COCKPIT_HELD] });
    const before = decisions(run);
    assert.deepEqual(notTheirs(send(run, [answered('7 days', { answered_by })])), [], answered_by);
    assert.deepEqual(decisions(run), before, answered_by);
  }
  // With a time of its own it is that person's answer.
  const run = asked(t, { driver: COCKPIT, held: [COCKPIT_HELD] });
  assert.deepEqual(notTheirs(send(run, [answered('7 days', { answered_by: 'zoe', at: LATER })])), []);
  assert.deepEqual(decisions(run).map(item => [item.answered_by, item.at]), [['zoe', LATER]]);
});

test('under a driver, an answer passed on without a name says operator, never the account, and is a person\'s from then on', t => {
  const run = asked(t, { driver: COCKPIT, held: [answered('7 days', { on_behalf_of: 'Ana' })] });
  const [first] = decisions(run);
  assert.deepEqual([first.by, first.answered_by, first.on_behalf_of, first.via, first.at], ['operator', 'operator', 'Ana', 'cockpit', undefined]);
  for (const item of [answered('Every week'), answered('Every week', { on_behalf_of: 'Ben' }), own('default'), answered('7 days', { on_behalf_of: 'Ana' }), answered('7 days'), first]) {
    send(run, [item]);
    assert.deepEqual(decisions(run), [first], JSON.stringify(item));
  }
  // Nothing a person reads takes the word for a name.
  const said = notTheirs(send(run, [answered('Every week', { on_behalf_of: 'Ben' })])).join('');
  assert.match(said, /the answer the person gave, "7 days", stays as it is/);
  assert.doesNotMatch(said, /operator/);
  // The name of who passed it on, sent later, takes its place, and so does a new answer.
  send(run, [answered('7 days', { answered_by: 'kim', on_behalf_of: 'Ana' })]);
  assert.deepEqual(decisions(run).map(item => [item.answer, item.answered_by, item.on_behalf_of]), [['7 days', 'kim', 'Ana']]);
  const other = asked(t, { driver: COCKPIT, held: [first] });
  send(other, [answered('Every week', { answered_by: 'kim', at: LATER })]);
  assert.deepEqual(decisions(other).map(item => [item.answer, item.answered_by]), [['Every week', 'kim']]);
});

// ---------------------------------------------------------------------------
// a step's own record of a question a person answered
// ---------------------------------------------------------------------------

const kept = result => result.stderr.split('\n').filter(line => line.startsWith('warning: answer-kept:'));
const OWN = { default: ['default', 'the step\'s own default'], run: ['run', 'the step\'s own decision'], audit: ['audit', 'an audit\'s decision'] };
const own = (by, extra = {}) => ({ decision: '14 days', by, question_id: 'hold', question: QUESTION, ...(by === 'default' ? {} : { rationale: 'The code says so.' }), ...extra });
const inAttempt = (run, attempt) => fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replace(/^( {4}analysis: \{)/m, `$1attempt: ${attempt}, `));

test('a default or a decision of the step\'s own never replaces what a person answered, at the terminal and under a driver, in any attempt', t => {
  for (const [driver, mind] of [
    [null, 'record their new answer as by: operator, in their own words'],
    [COCKPIT, 'ask the question again, so that the new answer comes in with its name and time'],
  ]) {
    for (const [by, who] of Object.values(OWN)) {
      for (const [attempt, extra] of [[1, {}], [2, {}], [2, { attempt: 2 }]]) {
        const what = `${driver?.kind ?? 'terminal'}, ${by}, attempt ${attempt}, ${JSON.stringify(extra)}`;
        const run = asked(t, { driver });
        if (attempt > 1) inAttempt(run, attempt);
        const before = decisions(run);
        const result = send(run, [own(by, extra)]);
        assert.deepEqual(decisions(run), before, what);
        assert.deepEqual(kept(result), [`warning: answer-kept:analysis — ${who} "14 days" to "${QUESTION}" is not recorded: a person answered that question, "7 days", and that answer stands. `
          + `If the person really changed their mind, ${mind}. A decision about something else goes under its own question and question_id`], what);
      }
    }
  }
});

test('the step\'s own record of an answered question is known by the question\'s words without an id, and a default by the id alone', t => {
  const { question_id: _id, ...worded } = own('run');
  const { question: _question, ...bare } = own('default');
  for (const item of [worded, bare, 'defaulted: hold -> 14 days']) {
    const run = asked(t);
    const before = decisions(run);
    assert.equal(kept(send(run, [HELD, item])).length, 1, JSON.stringify(item));
    assert.deepEqual(decisions(run), before, JSON.stringify(item));
  }
});

test('a decision with the id of an answered question alone stays as one of its own, without the id', t => {
  const run = asked(t);
  const { question: _question, ...bare } = own('run', { decision: 'Renewals follow the same rule' });
  const result = send(run, [HELD, bare]);
  assert.deepEqual(decisions(run).map(item => [item.decision, item.by, item.question_id]), [['7 days', 'operator', 'hold'], ['Renewals follow the same rule', 'run', undefined]]);
  assert.deepEqual(kept(result), []);
  assert.match(result.stdout + result.stderr, /note: dropped the question_id hold of the run decision "Renewals follow the same rule" on node_summaries\.analysis: a person answered that question, "7 days"; the decision is recorded as one of its own/);
  // The answer's own words are no other decision.
  const { question: _again, ...same } = own('run', { decision: '7 days' });
  assert.equal(kept(send(run, [HELD, same])).length, 1);
  assert.equal(decisions(run).filter(item => item.decision === '7 days').length, 1);
});

test('the checkpoint counts a question a person answered as theirs alone after the step sent its own record of it', t => {
  const run = asked(t);
  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'Read.', decisions: [own('default')] } } });
  const checkpoint = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--checkpoint']).stdout);
  assert.deepEqual([checkpoint.decisions.default, checkpoint.decisions.run, checkpoint.decisions.operator.count], [[], [], 1]);
});

test('an answer the person changed in the note of a change is asked for in the note\'s words, and recorded so it replaces the first', t => {
  for (const [driver, engine] of [[null, null], [COCKPIT, null], [null, path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs')]]) {
    for (const decision of ['14 days', 'Hold it for two weeks']) {
      const what = `${driver?.kind ?? 'terminal'}, ${engine === null ? 'this host' : 'the Copilot build'}, ${decision}`;
      const run = scratch(t);
      const call = (args, patch) => (engine === null ? verb(args, patch) : runScript(engine, args, patch));
      const sent = patch => call(['write-state', `--state=${run.state}`], patch);
      const close = items => sent({ nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Drafted.', decisions: items } } });
      const reviewed = () => { sent({ nodes: { figures: { status: 'skipped' } } }); sent({ nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.' } } }); };
      freeze(run, { definition: path.join(FIXTURES, 'definitions/revise.yml'), orchestrator: driver === null ? {} : { driver } });
      close([{ ...HELD, via: driver === null ? 'terminal' : 'cockpit' }]);
      reviewed();
      if (engine !== null) fs.writeFileSync(path.join(run.dir, '.ask.result.json'), JSON.stringify({ outcome: 'person', at: LATER, questions: ['note'], answers: { note: 'Make it 14 days.' } }));
      const revised = call(['gate-revise', `--state=${run.state}`, '--node=review-approval', '--option=send-back'], { note: 'Make it 14 days.', ...(driver === null ? {} : { answered_by: 'dana', at: LATER, via: 'cockpit' }) });
      assert.equal(revised.code, 0, revised.stderr);

      const [line, ...more] = kept(close([own('run', { decision })]));
      assert.deepEqual(more, [], what);
      assert.match(line, /A person asked for a change since: when the note of the change gives another answer, record that as by: operator in the words of the note, as \{/, what);
      assert.doesNotMatch(line, /ask the question again|If the person really/, what);
      assert.equal(line.includes('<answer> being the note\'s own words'), decision !== '14 days', what);
      const held = () => readState(run).node_summaries.draft.decisions;
      assert.deepEqual(held().map(item => [item.answer, item.by]), [['7 days', 'operator']], what);

      const record = JSON.parse(line.slice(line.indexOf('{'), line.lastIndexOf('}') + 1));
      const again = close([{ ...record, answer: '14 days' }]);
      assert.deepEqual([...kept(again), ...notTheirs(again)], [], what);
      assert.deepEqual(held().map(item => [item.answer, item.by, item.attempt]), [['7 days', 'operator', 1], ['14 days', 'operator', 2]], what);
      assert.equal(held()[1].answered_by, record.answered_by, what);
      reviewed();
      const checkpoint = JSON.parse(call(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--checkpoint']).stdout);
      assert.equal(checkpoint.decisions.operator.count, 1, `${what}: the first answer is history`);
    }
  }
});
