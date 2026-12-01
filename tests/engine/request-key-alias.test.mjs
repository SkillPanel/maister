import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, delegating, freeze, landedRequest, run as runScript, scratch, suspendingEngine, write as writeState } from '../helpers.mjs';
import { withRequestKeys } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-brief.mjs';
import { REQUEST_ALIASES, canonicalKeys } from '../../plugins/maister/skills/workflow-engine/scripts/lib/interface-shapes.mjs';
import { checkSet } from '../../plugins/maister/skills/workflow-engine/scripts/lib/question-set.mjs';

// The host's question tool names its multi-choice flag in its own spelling, and
// a session writing a request or a question set by hand reaches for it. The
// engine reads that spelling as the key a request carries instead of refusing
// it: no call is spent on a spelling. Pinned here: the one alias, where it is
// read — a question set, a request sent as a document and each question of its
// set — that what lands carries the declared key alone, and that an alias
// sent beside the key it stands for is still named as unknown.
//
// The request writer is not part of this edition: `suspendingEngine` puts a
// stand-in in a scratch copy that writes the document it is handed.

const HEAD = path.join(FIXTURES, 'definitions/head-gate.yml');
const DISPATCH = { kind: 'dispatch', cwd: '/work' };
const COCKPIT = { kind: 'cockpit', cwd: '/work', features: ['question-sets'] };

const QUESTION = {
  id: 'modules',
  question: 'Which modules does the change cover?',
  options: [
    { id: 'core', label: 'The core', description: 'The reader and the writer.' },
    { id: 'plugins', label: 'The plugins', description: 'Every shipped plugin.' },
  ],
};

test('the alias table reads the question tool\'s spelling as the multi-choice key, and nothing else', () => {
  assert.deepEqual(REQUEST_ALIASES, { multiSelect: 'multi_select' });
});

test('canonicalKeys: an aliased key takes its declared name in the same place, and anything else is returned as given', () => {
  const renamed = canonicalKeys({ id: 'a', multiSelect: true, options: [] });
  assert.deepEqual(Object.keys(renamed.value), ['id', 'multi_select', 'options']);
  assert.equal(renamed.value.multi_select, true);
  assert.deepEqual(renamed.renamed, ['multiSelect']);

  const plain = { id: 'a', multi_select: false };
  assert.equal(canonicalKeys(plain).value, plain, 'a document that carries no alias is the same object');
  const both = { multiSelect: true, multi_select: false };
  assert.equal(canonicalKeys(both).value, both, 'an alias beside its key is left for the caller to name');
  assert.deepEqual(canonicalKeys(both).renamed, []);
  for (const other of [null, 'text', 3, ['multiSelect']]) assert.equal(canonicalKeys(other).value, other);
});

test('checkSet: a question carrying the question tool\'s spelling is a multi-choice question', () => {
  const checked = checkSet({ questions: [{ ...QUESTION, multiSelect: true }] });
  assert.equal(checked.ok, true, JSON.stringify(checked.errors));
  assert.equal(checked.set.questions[0].multi_select, true);
  assert.equal(Object.hasOwn(checked.set.questions[0], 'multiSelect'), false);

  const wrong = checkSet({ questions: [{ ...QUESTION, multiSelect: 'yes' }] });
  assert.equal(wrong.ok, false);
  assert.match(wrong.errors.join('\n'), /"multi_select" must be true or false/, 'the value is judged under the declared key');

  const both = checkSet({ questions: [{ ...QUESTION, multiSelect: true, multi_select: true }] });
  assert.equal(both.ok, false);
  assert.match(both.errors.join('\n'), /the key "multiSelect" is not one of /);
});

test('withRequestKeys: the request and each question of its set are read, one note per alias, and a request without one is untouched', () => {
  const plain = { node: 'a', kind: 'gate', question: 'Go on?', options: [], multi_select: false };
  assert.deepEqual(withRequestKeys({ request: plain }), { request: plain, notes: [] });

  const { request, notes } = withRequestKeys({
    request: { node: 'a', kind: 'question', question: 'Which?', options: [], multiSelect: true, questions: [{ id: 'q', multiSelect: true }, { id: 'r', multi_select: false }] },
  });
  assert.equal(request.multi_select, true);
  assert.deepEqual(request.questions, [{ id: 'q', multi_select: true }, { id: 'r', multi_select: false }]);
  assert.deepEqual(notes, ['read the request key multiSelect as multi_select, the name a request carries it under']);

  for (const other of [null, 'text', []]) assert.deepEqual(withRequestKeys({ request: other }), { request: other, notes: [] });
});

test('gate-request: a document sent with the question tool\'s spelling lands under the declared key, with a note and no refusal', t => {
  const engine = suspendingEngine(t);
  const run = scratch(t);
  freeze(run, { definition: HEAD, orchestrator: { driver: DISPATCH } });
  const document = {
    node: 'start',
    kind: 'gate',
    question: 'Dispatch the plan?',
    options: [{ id: 'dispatch', label: 'Dispatch' }, { id: 'cancel', label: 'Cancel' }],
    multiSelect: false,
  };
  const result = runScript(engine, ['gate-request', `--state=${run.state}`], JSON.stringify(document));
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stderr, /^note: read the request key multiSelect as multi_select, the name a request carries it under$/m);

  const landed = landedRequest(run, 'start');
  assert.equal(landed.multi_select, false);
  assert.equal(Object.hasOwn(landed, 'multiSelect'), false);
});

test('gate-request --node: a question set written with the question tool\'s spelling is asked as a multi-choice question', t => {
  const engine = suspendingEngine(t);
  const run = scratch(t);
  freeze(run, { orchestrator: { driver: COCKPIT } });
  writeState(run, delegating({ nodes: { analysis: { status: 'running' } } }));
  const patch = path.join(run.dir, '.state-patch.json');
  fs.writeFileSync(patch, JSON.stringify({ questions: [{ ...QUESTION, multiSelect: true }] }));
  const result = runScript(engine, ['gate-request', `--state=${run.state}`, '--node=analysis', `--patch-file=${patch}`]);
  assert.equal(result.code, 0, result.stderr);

  const landed = landedRequest(run, 'analysis');
  assert.equal(landed.multi_select, true);
  assert.equal(landed.questions[0].multi_select, true);
  assert.doesNotMatch(JSON.stringify(landed), /multiSelect/);
});
