import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { freeze, readState, scratch, write } from '../helpers.mjs';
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
const FORMS = ['7 days', '7 days (Recommended)', '"7 days"', '“7 days”', 'way-1', '7 days — a reminder goes out after a week', '7 days: a reminder goes out after a week', '7 Days.'];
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

test('several options picked are the same answer in any order, and never with one more', () => {
  const pair = { answer: '7 days, 14 days', chosen: ['way-1', 'way-2'] };
  assert.equal(sameGiven(pair, { answer: ['14 days', '7 days (Recommended)'] }, () => OPTIONS), true);
  assert.equal(sameGiven(pair, { answer: '7 days' }, () => OPTIONS), false);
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
