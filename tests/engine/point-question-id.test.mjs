import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { freeze, scratch, verb } from '../helpers.mjs';
import { QUESTION_ID } from '../../plugins/maister/skills/workflow-engine/scripts/lib/question-set.mjs';
import { gateRevise } from '../../plugins/maister/skills/workflow-engine/scripts/lib/revise.mjs';
import { askAbout } from '../../plugins/maister/skills/workflow-engine/scripts/lib/settled-points.mjs';
import { parse } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state-read.mjs';
import { writeState } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state.mjs';
import { toldQuestions } from './told-question.mjs';

// A note prints the id a question about a point goes under, made from the
// step's name and the point's. A question set refuses an id of more than 41
// characters, and both names can be that long.

const LONG = 'check-the-reservation-rules-of-members';
const TWIN = 'check-the-reservation-rules-of-guests';
const SHARED = 'Two commands run at the same moment can lose a reservation';
const risk = (words, more = {}) => ({ risk: words, tag: 'open', harm: 'data', ...more });
const answer = (id, question) => ({ decision: 'Leave it', by: 'operator', question_id: id, question, answer: 'Accept the risk and list it', chosen: ['accept-risk'] });
const PLAIN = id => answer(id, 'Is that fine?');

/** A run of two steps and one checkpoint, the steps called `first` and `second`. */
function begun(t, first, second) {
  const run = scratch(t);
  const definition = path.join(run.root, 'two-steps.yml');
  fs.writeFileSync(definition, `name: two-steps
version: 1
description: "Two steps and a checkpoint."
nodes:
  ${first}:
    uses: direct:step
    needs: []
  ${second}:
    uses: direct:step
    needs: [${first}]
  last-approval:
    type: gate
    needs: [${second}]
    ask: "Done. Close the run?"
    options:
      close: continue
      again: {effect: revise, reruns: ${first}}
      halt: stop
`);
  fs.writeFileSync(path.join(run.root, 'two-steps.md'), '# Two steps\n\n## step\n\nDo the step.\n');
  freeze(run, { definition });
  const doc = () => parse(fs.readFileSync(run.state, 'utf8'));
  const patch = value => { const result = writeState({ state: run.state, patch: value }); assert.ok(result.ok, JSON.stringify(result.errors)); return result.notes.join('\n'); };
  return {
    run, doc, patch,
    starts: step => patch({ nodes: { [step]: { status: 'running' } } }),
    says: (step, more = {}) => patch({ ...(doc().workflow.nodes[step].status === 'completed' ? {} : { nodes: { [step]: { status: 'completed' } } }), node_summaries: { [step]: { summary: 'Done.', headline: 'Done.', ...more } } }),
    open: () => Object.entries(doc().points).filter(([, entries]) => !['accepted', 'settled', 'answered'].includes(entries.findLast(each => !['said', 'answer', 'seen'].includes(each.is)).is)).map(([name]) => name),
    /** What the question tool gets of this set, through the verb that draws it. */
    asks(step, questions) {
      const file = path.join(run.dir, '.state-patch.json');
      fs.writeFileSync(file, JSON.stringify({ questions: questions.map(({ id, question }) => ({ id, question, options: [{ id: 'accept-risk', label: 'Accept the risk and list it', description: 'It stays.' }, { id: 'fix', label: 'Fix it', description: 'It goes.' }] })) }));
      return verb(['gate-brief', `--state=${run.state}`, `--node=${step}`, '--ask', `--patch-file=${file}`]);
    },
  };
}

test('the printed id is one a question set takes, whatever the names, and its answer closes the point it names and no other', t => {
  const words = [SHARED, `${SHARED} of a member`, `${SHARED} of a guest`, 'The export leaks notes'];
  for (const step of ['review', 'review-of-the-plan', LONG, `${LONG}-ok`, 'a'.repeat(41)]) {
    const run = begun(t, step, 'closing');
    run.starts(step);
    // Each has a way to mend it of its own, so each is asked about by itself.
    run.patch({ node_summaries: { [step]: { risks: words.map((each, at) => risk(each, { change: `change ${at}` })) } } });
    // One note asks about one point: an answer that names none brings the next.
    const told = words.map((_words, at) => {
      const [asked] = toldQuestions(run.patch({ node_summaries: { [step]: { decisions: [PLAIN(`${step}-findings-${at + 1}`)] } } }));
      assert.match(asked.id, QUESTION_ID);
      const drawn = run.asks(step, [asked]);
      assert.equal(drawn.code, 0, drawn.stderr);
      const before = run.open();
      run.patch({ node_summaries: { [step]: { decisions: [answer(asked.id, asked.question)] } } });
      const closed = before.filter(name => !run.open().includes(name));
      assert.equal(closed.length, 1, `${step}: ${asked.id}`);
      assert.ok(asked.question.startsWith(run.doc().points[closed[0]][0].risk));
      return asked;
    });
    assert.equal(new Set(told.map(({ id }) => id)).size, words.length);
    assert.deepEqual(run.open(), []);
    // The set takes them all at once too.
    assert.equal(run.asks(step, told).code, 0);
  }
});

test('a shortened id names its point as the whole one does, and no other', t => {
  for (const short of [true, false]) {
    const run = begun(t, LONG, 'closing');
    run.says(LONG, { risks: [risk(SHARED, { change: 'lock the file' }), risk(`${SHARED} of a guest`, { change: 'write in one go' })] });
    const [name] = Object.keys(run.doc().points);
    const [{ id }] = toldQuestions(run.says(LONG, { decisions: [PLAIN(`${LONG}-findings-1`)] }));
    run.says(LONG, { decisions: [{ ...answer(short ? id : `${LONG}-findings-${name}`, 'What should be done here?'), decision: 'Fix it', answer: 'Fix it', chosen: ['fix'] }] });
    assert.deepEqual(Object.values(run.doc().points).map(entries => entries.filter(each => each.is === 'answer').length), [1, 0]);
  }
});

test('an answer recorded under the long id of before goes on closing its point', t => {
  const run = begun(t, LONG, 'closing');
  run.says(LONG, { risks: [risk(SHARED)] });
  const [name] = Object.keys(run.doc().points);
  const id = `${LONG}-findings-${name}`;
  assert.ok(id.length > 41);
  run.says(LONG, { decisions: [answer(id, `${SHARED} — how should it be settled?`)] });
  assert.deepEqual(run.open(), []);
  run.says(LONG, { headline: 'Done again.' });
  run.says('closing');
  assert.deepEqual(run.open(), []);
});

test('two steps whose names look alike once cut get two ids, and each answer is read on its own step', t => {
  const run = begun(t, LONG, TWIN);
  run.says(LONG, { risks: [risk(SHARED)] });
  const [first] = toldQuestions(run.says(LONG, { decisions: [PLAIN(`${LONG}-findings-1`)] }));
  run.says(LONG, { decisions: [answer(first.id, first.question)] });
  assert.deepEqual(run.open(), []);
  // Worse now, and said by the other step: its question is about the same point.
  run.says(TWIN, { risks: [risk(`${SHARED} of every member`, { point: Object.keys(run.doc().points)[0] })] });
  const [second] = toldQuestions(run.says(TWIN, { decisions: [PLAIN(`${TWIN}-findings-1`)] }));
  assert.equal(second.id.slice(0, 10), first.id.slice(0, 10), 'cut alike');
  assert.notEqual(second.id, first.id);
  assert.match(second.id, QUESTION_ID);
  run.says(TWIN, { decisions: [answer(second.id, second.question)] });
  assert.deepEqual(run.open(), []);
  const entries = Object.values(run.doc().points)[0].filter(each => each.is === 'answer');
  assert.deepEqual(entries.map(each => [each.node, each.question_id]), [[LONG, first.id], [TWIN, second.id]]);
  // Sent back, the first step asks under a third one.
  assert.ok(gateRevise({ state: run.run.state, node: 'last-approval', option: 'again', input: { note: 'Again' } }).ok);
  const [third] = toldQuestions(run.says(LONG, { decisions: [PLAIN(`${LONG}-findings-2`)] }));
  assert.match(third.id, QUESTION_ID);
  assert.equal([first.id, second.id].includes(third.id), false);
});

test('an id that fits is printed as before, and a finding keeps its number in it', t => {
  const short = begun(t, 'review', 'closing');
  short.says('review', { risks: [risk('It leaks')] });
  assert.equal(toldQuestions(short.says('review', { decisions: [PLAIN('review-findings-1')] }))[0].id, `review-findings-${Object.keys(short.doc().points)[0]}`);
  assert.match(toldQuestions(askAbout('finding-12', [{ words: SHARED }], LONG).text)[0].id, /^check-the-[a-z-]*-findings-finding-12$/);
});
