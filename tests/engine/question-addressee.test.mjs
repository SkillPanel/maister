import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, freeze, scratch, verb, write } from '../helpers.mjs';
import { QUESTION_ADDRESSEES, REQUEST_QUESTION } from '../../plugins/maister/skills/workflow-engine/scripts/lib/interface-shapes.mjs';
import {
  TECHNICAL_NOTE, addressed, checkSet, foldAnswer,
} from '../../plugins/maister/skills/workflow-engine/scripts/lib/question-set.mjs';

// A step sorts what it would ask three ways: a fact it settles and records, a
// product choice it asks of the step's person, and a choice that only shapes
// how the thing is built, which it marks `addressee: technical` for the step's
// technical person. The mark moves a question away from the step's person, so
// where it routes — a set a driver carries — it is kept only with the second
// reader's agreement; asked in session it only says what kind of choice it is.

const COCKPIT = { kind: 'cockpit', cwd: '/work', features: ['question-sets'] };
const AGREE = { verdict: 'agree', reason: 'No option changes what a user sees or may do.' };
const RAISE = { verdict: 'raise', reason: 'The second option changes who may export.' };

const question = (id, extra = {}) => ({
  id,
  question: `How is ${id} built?`,
  options: [{ id: 'first', label: 'First way', recommended: true }, { id: 'second', label: 'Second way' }],
  ...extra,
});

function running(t, driver = COCKPIT) {
  const run = scratch(t);
  freeze(run, { orchestrator: driver ? { driver } : {} });
  write(run, { nodes: { analysis: { status: 'running' } } });
  return run;
}

function brief(run, set, form = '--request') {
  const file = path.join(run.dir, '.state-patch.json');
  fs.writeFileSync(file, JSON.stringify(set));
  return verb(['gate-brief', `--state=${run.state}`, '--node=analysis', form, `--patch-file=${file}`]);
}

test('addressee: a question may be marked technical and nothing else, and the request declares the key', () => {
  assert.deepEqual(QUESTION_ADDRESSEES, ['technical']);
  assert.deepEqual(REQUEST_QUESTION.addressee, { type: 'string', required: false, values: ['technical'] });
  const checked = checkSet({ questions: [question('cache', { addressee: 'technical' }), question('scope')] });
  assert.equal(checked.ok, true, JSON.stringify(checked.errors));
  assert.equal(checked.set.questions[0].addressee, 'technical');
  assert.equal(Object.hasOwn(checked.set.questions[1], 'addressee'), false, 'a question for the step\'s person carries none');
  for (const wrong of ['product', 'owner', '', true, null]) {
    const refused = checkSet({ questions: [question('cache', { addressee: wrong })] });
    assert.equal(refused.ok, false, `addressee ${JSON.stringify(wrong)} is refused`);
    assert.match(refused.errors[0], /^question "cache": "addressee" must be "technical"; a question for the step's own person carries none$/);
  }
});

test('addressee: where the mark routes it is kept only with the reader\'s agreement; a raise drops it everywhere', () => {
  const set = [
    question('agreed', { addressee: 'technical', reader: AGREE }),
    question('unread', { addressee: 'technical' }),
    question('raised', { addressee: 'technical', reader: RAISE }),
    question('plain'),
  ];
  const routed = addressed(set, { routes: true });
  assert.deepEqual(routed.questions.map(each => each.addressee), ['technical', undefined, undefined, undefined]);
  assert.deepEqual(routed.warnings, [
    'question-addressee-dropped:unread:technical:it carries no reader verdict, and a question is sent to the technical person only with the reader\'s agreement; it is asked of the step\'s person',
    `question-addressee-dropped:raised:technical:the reader raised it: ${RAISE.reason}; it is asked of the step's person`,
  ]);
  assert.equal(routed.questions[1].question, set[1].question, 'a question that loses its mark is otherwise as written');

  const inSession = addressed(set, { routes: false });
  assert.deepEqual(inSession.questions.map(each => each.addressee), ['technical', 'technical', undefined, undefined],
    'asked in session the mark needs no verdict, and a raise still drops it');
  assert.equal(inSession.warnings.length, 1);
});

test('addressee: under a driver the request and the checkpoint carry an agreed mark, never the verdict', t => {
  const run = running(t);
  const result = brief(run, { questions: [question('scope'), question('cache', { addressee: 'technical', reader: AGREE })] });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
  const request = JSON.parse(result.stdout);
  assert.deepEqual(request.questions.map(each => each.addressee), [undefined, 'technical']);
  assert.deepEqual(Object.keys(request.questions[0]), ['id', 'question', 'options', 'multi_select'], 'an unmarked question is as it always was');
  assert.deepEqual(Object.keys(request.questions[1]), ['id', 'question', 'options', 'multi_select', 'addressee']);
  assert.deepEqual(request.context.checkpoint.questions.map(each => each.addressee), [undefined, 'technical']);
  for (const each of [...request.questions, ...request.context.checkpoint.questions]) {
    assert.equal(Object.hasOwn(each, 'reader'), false, 'the verdict has done its work');
  }
  for (const key of Object.keys(request.questions[1])) assert.ok(Object.hasOwn(REQUEST_QUESTION, key), `${key} is declared`);
});

test('addressee: under a driver a mark with no verdict, or a raise, is dropped with a warning and the question is still asked', t => {
  const run = running(t);
  const result = brief(run, { questions: [question('cache', { addressee: 'technical' }), question('export', { addressee: 'technical', reader: RAISE })] });
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.stderr.trimEnd().split('\n'), [
    'warning: question-addressee-dropped:cache:technical:it carries no reader verdict, and a question is sent to the technical person only with the reader\'s agreement; it is asked of the step\'s person',
    `warning: question-addressee-dropped:export:technical:the reader raised it: ${RAISE.reason}; it is asked of the step's person`,
  ]);
  const request = JSON.parse(result.stdout);
  assert.deepEqual(request.questions.map(each => each.id), ['cache', 'export'], 'both are asked');
  for (const each of [...request.questions, ...request.context.checkpoint.questions]) {
    assert.equal(Object.hasOwn(each, 'addressee'), false, `${each.id} goes to the step's person`);
  }
});

test('addressee: asked in session the mark stays without a verdict and the form says what kind of choice it is', t => {
  const run = running(t, null);
  const result = brief(run, { questions: [question('scope'), question('cache', { addressee: 'technical' })] }, '--ask');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
  const { properties } = JSON.parse(result.stdout).requestedSchema;
  assert.ok(properties.cache.description.split('\n').includes(TECHNICAL_NOTE), properties.cache.description);
  assert.ok(!properties.scope.description.includes(TECHNICAL_NOTE), 'an unmarked question says nothing of it');

  const raised = brief(run, { questions: [question('cache', { addressee: 'technical', reader: RAISE }), question('scope')] }, '--ask');
  assert.equal(raised.code, 0, raised.stderr);
  assert.match(raised.stderr, /^warning: question-addressee-dropped:cache:technical:the reader raised it: /);
  assert.ok(!JSON.parse(raised.stdout).requestedSchema.properties.cache.description.includes(TECHNICAL_NOTE));
});

test('addressee: the answer to a marked question is recorded with its addressee', () => {
  const { set } = checkSet({ questions: [question('scope'), question('cache', { addressee: 'technical' })] });
  const folded = foldAnswer(set.questions, { answers: { scope: 'first', cache: 'second' }, answered_by: 'tomas', via: 'cockpit' });
  assert.equal(folded.ok, true, JSON.stringify(folded.errors));
  assert.equal(Object.hasOwn(folded.decisions[0], 'addressee'), false);
  assert.equal(folded.decisions[1].addressee, 'technical');
  assert.equal(folded.decisions[1].by, 'operator');
  assert.equal(folded.decisions[1].answered_by, 'tomas');
});

test('addressee: the three outcomes of one step — a fact settled and listed, a product choice asked, a technical choice marked', t => {
  const run = running(t);
  // The fact: settled by the step, recorded under the id it would have been asked under, with what settles it.
  const settled = { decision: 'Exports are CSV', by: 'run', question_id: 'export-format', rationale: 'The export module writes CSV only and the task changes no format.' };
  write(run, { node_summaries: { analysis: { decisions: [settled] } } });
  // The two choices: one request, the technical one marked.
  const result = brief(run, { questions: [question('retention'), question('cache', { addressee: 'technical', reader: AGREE })] });
  assert.equal(result.code, 0, result.stderr);
  const request = JSON.parse(result.stdout);
  assert.deepEqual(request.questions.map(each => [each.id, each.addressee ?? 'the step\'s person']),
    [['retention', 'the step\'s person'], ['cache', 'technical']]);
  assert.ok(!request.questions.some(each => each.id === 'export-format'), 'the settled fact is not asked');

  // The fact stays in front of the person: the checkpoint after the step lists it with its reason.
  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { headline: 'Scope analysed.', summary: 'The scope is analysed.' } } });
  const gate = verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--checkpoint']);
  assert.equal(gate.code, 0, gate.stderr);
  const [listed] = JSON.parse(gate.stdout).decisions.run;
  assert.equal(listed.decision, settled.decision);
  assert.equal(listed.question_id, settled.question_id);
  assert.equal(listed.rationale, settled.rationale);
  const details = verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--details']);
  assert.equal(details.code, 0, details.stderr);
  assert.match(details.stdout, /\*\*Decided by the run\*\*\n- Exports are CSV — The export module writes CSV only and the task changes no format\./);
});

test('addressee: the in-node questions reference names the key, quotes the sentence the engine prints and names the warning', () => {
  const reference = fs.readFileSync(path.join(ENGINE_DIR, 'references/in-node-questions.md'), 'utf8').replace(/\s+/g, ' ');
  assert.ok(reference.includes(TECHNICAL_NOTE), 'the sentence a session shows is quoted');
  assert.ok(reference.includes('`addressee: technical`'));
  assert.ok(reference.includes('`question-addressee-dropped`'));
  assert.match(reference, /## A technical choice/);
});
