import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { freeze, scratch, verb, write } from '../helpers.mjs';
import { QUESTION_SET_REFUSALS, checkSet } from '../../plugins/maister/skills/workflow-engine/scripts/lib/question-set.mjs';

// A question's `triage` is the stricter reading a step carries: an object with
// a `class`. Anything else — a decision's id sent in its place above all — is
// refused at the question-set check under a code of its own, so it never
// reaches a request a driver reads; a valid one passes through as written.

const DRIVER = { kind: 'cockpit', cwd: '/work', features: ['question-sets'] };
const TRIAGE = { version: 1, class: 'consult', floor: ['scope-change'] };
const MESSAGE = /^question "q1": "triage" must be an object with a "class", \{"version": 1, "class": "<class>"\} as the engine's question rules give it, not .+; a decision's id is never a triage: send the question with no "triage", or with that object$/;

const question = (id, extra = {}) => ({
  id,
  question: `Which way for ${id}?`,
  options: [{ id: 'first', label: 'First way', recommended: true }, { id: 'second', label: 'Second way' }],
  ...extra,
});

function running(t, driver = DRIVER) {
  const run = scratch(t);
  freeze(run, { orchestrator: driver ? { driver } : {} });
  write(run, { nodes: { analysis: { status: 'running' } } });
  return run;
}

function brief(run, set) {
  const file = path.join(run.dir, '.state-patch.json');
  fs.writeFileSync(file, JSON.stringify(set));
  return verb(['gate-brief', `--state=${run.state}`, '--node=analysis', '--request', `--patch-file=${file}`]);
}

test('triage: anything but an object with a non-empty class is refused under its own code', () => {
  assert.deepEqual(QUESTION_SET_REFUSALS, { triage: 'question-triage-invalid' });
  for (const triage of ['scope-expansion', null, ['consult'], 3, true, {}, { class: '' }, { class: '  ' }, { class: 3 }, { version: 1 }]) {
    const refused = checkSet({ questions: [question('q1', { triage })] });
    assert.equal(refused.ok, false, JSON.stringify(triage));
    assert.equal(refused.code, 'question-triage-invalid', JSON.stringify(triage));
    assert.match(refused.errors[0], MESSAGE, JSON.stringify(triage));
  }
  const named = checkSet({ questions: [question('q1', { triage: 'scope-expansion' })] });
  assert.match(named.errors[0], /not "scope-expansion";/);
});

test('triage: a long refused value is quoted clipped', () => {
  const refused = checkSet({ questions: [question('q1', { triage: 'x'.repeat(200) })] });
  assert.match(refused.errors[0], /not "x{58}…;/);
});

test('triage: another fault alone keeps no code, and beside a triage fault the code is the triage one', () => {
  const other = checkSet({ questions: [question('q1', { multi_select: 'yes' })] });
  assert.equal(other.ok, false);
  assert.equal(Object.hasOwn(other, 'code'), false);
  const both = checkSet({ questions: [question('q1', { multi_select: 'yes', triage: 'scope-expansion' })] });
  assert.equal(both.code, 'question-triage-invalid');
  assert.equal(both.errors.length, 2);
});

test('triage: a valid one passes through unchanged, and a question without one carries none', () => {
  const checked = checkSet({ questions: [question('q1', { triage: TRIAGE }), question('q2')] });
  assert.equal(checked.ok, true, JSON.stringify(checked.errors));
  assert.deepEqual(checked.set.questions[0].triage, TRIAGE);
  assert.equal(checked.set.questions[0].triage, TRIAGE, 'the same object, as written');
  assert.equal(Object.hasOwn(checked.set.questions[1], 'triage'), false);
});

test('triage: the gate brief refuses a decision id sent as a triage and writes nothing', t => {
  const run = running(t);
  const before = fs.readFileSync(run.state, 'utf8');
  const result = brief(run, { questions: [question('q1', { triage: 'scope-expansion' })] });
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /^question-triage-invalid: the question set cannot be asked: question "q1": "triage" must be an object with a "class"/);
  assert.match(result.stderr, /Nothing was written\. Correct the question set in the patch file and run the verb again/);
  assert.equal(fs.readFileSync(run.state, 'utf8'), before);
});

test('triage: the gate brief asks a set whose triage is an object', t => {
  const run = running(t);
  const result = brief(run, { questions: [question('q1', { triage: TRIAGE })] });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).questions[0].id, 'q1');
});

test('triage: the classing write refuses a decision id sent as a triage', t => {
  const run = running(t);
  const result = verb(['write-state', `--state=${run.state}`], { node_summaries: { analysis: { question_set: { questions: [question('q1', { triage: 'scope-expansion' })] } } } });
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /^question-triage-invalid: node_summaries\.analysis cannot be classed: question "q1": "triage" must be an object/);
  assert.match(result.stderr, /Nothing was written\. Correct the question set or its reasons and send the write again/);
});
