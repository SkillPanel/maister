import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ENGINE_DIR, FIXTURES, freeze, scratch, verb, write } from '../helpers.mjs';
import {
  QUESTION_SUBJECT, QUESTION_SUBJECT_KINDS, REQUEST_QUESTION, SUBJECT_ABOUT_CHARS, SUBJECT_ABOUT_WORDS,
} from '../../plugins/maister/skills/workflow-engine/scripts/lib/interface-shapes.mjs';
import {
  agySetForm, checkSet, codexSetForm, foldAnswer, opencodeSetForm, questionCheckpoint, setForm,
} from '../../plugins/maister/skills/workflow-engine/scripts/lib/question-set.mjs';
import { areaEntry, loadAreas } from '../../plugins/maister/skills/workflow-engine/scripts/lib/decision-areas.mjs';

// A question may say what it is about — product scope, or a choice a named role
// decides — for a driver to send it to that subject's owner as well as to the
// step's person. A step writes it only when the task's own text names it. It
// adds people to ask and removes none, so it needs no second reader, and it is
// never beside `addressee: technical`. In session nothing shows it.

const COCKPIT = { kind: 'cockpit', cwd: '/work', features: ['question-sets'] };
const SCOPE = { kind: 'product-scope' };
const ROLE = { kind: 'role', about: 'retention period' };
const AGREE = { verdict: 'agree', reason: 'No option changes what a user sees or may do.' };

const question = (id, extra = {}) => ({
  id,
  question: `Who may ${id}?`,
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

test('subject: both kinds are accepted, about trimmed, and the request declares the shape', () => {
  assert.deepEqual(QUESTION_SUBJECT_KINDS, ['product-scope', 'role']);
  assert.deepEqual([SUBJECT_ABOUT_WORDS, SUBJECT_ABOUT_CHARS], [4, 40]);
  assert.deepEqual(REQUEST_QUESTION.subject, { type: 'object', required: false, keys: QUESTION_SUBJECT });
  assert.deepEqual(QUESTION_SUBJECT, {
    kind: { type: 'string', required: true, values: ['product-scope', 'role'] },
    about: { type: 'string', required: false },
  });
  const checked = checkSet({ questions: [
    question('scope', { subject: SCOPE }),
    question('scoped', { subject: { kind: 'product-scope', about: 'export' } }),
    question('keep', { subject: { kind: 'role', about: '  data protection ' } }),
    question('plain'),
  ] });
  assert.equal(checked.ok, true, JSON.stringify(checked.errors));
  assert.deepEqual(checked.set.questions.map(each => each.subject), [SCOPE, { kind: 'product-scope', about: 'export' }, { kind: 'role', about: 'data protection' }, undefined]);
});

test('subject: refused beside an addressee, with an unknown kind, a role without about, an extra key, or an about over the cap', () => {
  const cases = [
    [{ addressee: 'technical', subject: SCOPE }, /^question "q1": a question marked "addressee" carries no "subject"/],
    [{ subject: { kind: 'legal' } }, /^question "q1": "subject" "kind" must be "product-scope" or "role"$/],
    [{ subject: { kind: 'role' } }, /^question "q1": "subject" "about" is required for a role/],
    [{ subject: { kind: 'role', about: 'payments', owner: 'ola' } }, /^question "q1": "subject" takes only "kind" and "about", not "owner"$/],
    [{ subject: { kind: 'role', about: 'the person who owns data protection' } }, /at most 4 words and 40 characters, never a sentence$/],
    [{ subject: { kind: 'role', about: 'interdepartmentalisation-responsibilities' } }, /at most 4 words and 40 characters/],
    [{ subject: { kind: 'role', about: 'data\nprotection' } }, /"about" must be one line of text$/],
    [{ subject: { kind: 'role', about: '   ' } }, /"about" must be one line of text$/],
    [{ subject: 'product-scope' }, /"subject" must be an object/],
  ];
  for (const [extra, pattern] of cases) {
    const refused = checkSet({ questions: [question('q1', extra)] });
    assert.equal(refused.ok, false, JSON.stringify(extra));
    assert.match(refused.errors[0], pattern, JSON.stringify(extra));
  }
});

test('subject: under a driver the request and the checkpoint carry it with no reader verdict', t => {
  const run = running(t);
  const result = brief(run, { questions: [question('plain'), question('scope', { subject: SCOPE }), question('keep', { subject: ROLE })] });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '', 'a subject needs no reader and draws no warning');
  const request = JSON.parse(result.stdout);
  assert.deepEqual(request.questions.map(each => each.subject), [undefined, SCOPE, ROLE]);
  assert.deepEqual(Object.keys(request.questions[0]), ['id', 'question', 'options', 'multi_select'], 'a question with no subject is as it always was');
  assert.deepEqual(Object.keys(request.questions[2]), ['id', 'question', 'options', 'multi_select', 'subject']);
  assert.deepEqual(request.context.checkpoint.questions.map(each => each.subject), [undefined, SCOPE, ROLE]);
  for (const key of Object.keys(request.questions[2])) assert.ok(Object.hasOwn(REQUEST_QUESTION, key), `${key} is declared`);
});

test('subject: a raise on the question leaves its subject in place', t => {
  const run = running(t);
  const raise = { verdict: 'raise', reason: 'The second option changes who may export.' };
  const result = brief(run, { questions: [question('scope', { subject: SCOPE, reader: raise })] });
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).questions[0].subject, SCOPE);
});

test('subject: in session, on every host\'s form, nothing shows it', t => {
  const run = running(t, null);
  const plain = brief(run, { questions: [question('scope'), question('keep')] }, '--ask');
  const marked = brief(run, { questions: [question('scope', { subject: SCOPE }), question('keep', { subject: ROLE })] }, '--ask');
  assert.equal(marked.code, 0, marked.stderr);
  assert.equal(marked.stdout, plain.stdout, 'the session form is byte for byte the form without a subject');

  const { set } = checkSet({ questions: [question('scope', { subject: SCOPE }), question('keep', { subject: ROLE })] });
  const { set: bare } = checkSet({ questions: [question('scope'), question('keep')] });
  const at = s => questionCheckpoint({ set: s, node: 'analysis', title: 'Analysis', header: 'Analysis', progress: null, run: null });
  for (const form of [setForm, codexSetForm, agySetForm, opencodeSetForm]) {
    assert.deepEqual(form(at(set)), form(at(bare)), `${form.name} carries no trace of a subject`);
  }
});

test('subject: the answer a driver relays keeps it on the recorded decision', () => {
  const { set } = checkSet({ questions: [question('plain'), question('keep', { subject: ROLE })] });
  const folded = foldAnswer(set.questions, { answers: { plain: 'first', keep: 'second' }, answered_by: 'ola', via: 'driver' });
  assert.equal(folded.ok, true, JSON.stringify(folded.errors));
  assert.equal(Object.hasOwn(folded.decisions[0], 'subject'), false);
  assert.deepEqual(folded.decisions[1].subject, ROLE);
  assert.equal(folded.decisions[1].by, 'operator');
  assert.equal(folded.decisions[1].answered_by, 'ola');
});

test('subject: a decision area takes it, its driven entry carries it, and a bad one is refused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'decision-areas-'));
  const areasDir = path.join(FIXTURES, 'decision-areas');
  fs.copyFileSync(path.join(areasDir, 'source.md'), path.join(dir, 'source.md'));
  const file = path.join(dir, 'decision-areas.json');
  const doc = JSON.parse(fs.readFileSync(path.join(areasDir, 'valid.json'), 'utf8'));
  doc.areas[0].subject = { kind: 'role', about: ' data protection ' };
  fs.writeFileSync(file, JSON.stringify(doc, null, 2));
  const { areas } = loadAreas({ file, taskDir: dir });
  assert.ok(areas, 'an area with a subject loads');
  assert.deepEqual(areaEntry(areas[0], areas).subject, { kind: 'role', about: 'data protection' });
  assert.equal(Object.hasOwn(areaEntry(areas[1], areas), 'subject'), false);
  for (const subject of [{ kind: 'role' }, { kind: 'legal' }, 'role']) {
    doc.areas[1].subject = subject;
    fs.writeFileSync(file, JSON.stringify(doc, null, 2));
    assert.deepEqual(loadAreas({ file, taskDir: dir }), { warning: 'decision-areas-invalid:decision-areas.json:wrong-type at areas.1.subject' }, JSON.stringify(subject));
  }
  doc.areas[1].subject = SCOPE;
  doc.areas[1].addressee = 'technical';
  fs.writeFileSync(file, JSON.stringify(doc, null, 2));
  assert.deepEqual(loadAreas({ file, taskDir: dir }), { warning: 'decision-areas-invalid:decision-areas.json:wrong-type at areas.1.subject' }, 'never beside an addressee');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('subject: the in-node questions reference and the areas reference name the key', () => {
  const rules = fs.readFileSync(path.join(ENGINE_DIR, 'references/in-node-questions.md'), 'utf8');
  assert.match(rules, /^## The subject of a question$/m);
  assert.match(rules, /Never\s+guess it; in doubt, leave it out\./);
  const areas = fs.readFileSync(path.join(ENGINE_DIR, 'references/decision-areas.md'), 'utf8');
  assert.match(areas, /\| `areas\[\]\.subject` \|/);
});
