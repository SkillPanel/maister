import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, delegating, freeze, landedRequest, run as runScript, scratch, suspendingEngine, write as writeState } from '../helpers.mjs';
import { withOptionEffects } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-brief.mjs';
import { OPTION_EFFECTS } from '../../plugins/maister/skills/workflow-engine/scripts/lib/interface-shapes.mjs';

// Every option of a driven request says what choosing it does: `continue`,
// `revise` or `stop`. A request the engine builds carries that from its
// builders — the request of a checkpoint asked before any step included. A
// request a session sends as a document carries only what it wrote, so
// `gate-request` sets each option's effect from the frozen definition before
// the request is written. Pinned here: what lands in the request file, for a
// gate with no step behind it, a gate with a revise, a gate asked again for a
// revise's note and a node's question set.
//
// The request writer is not part of this edition: `suspendingEngine` puts a
// stand-in in a scratch copy that writes the document it is handed.

const HEAD = path.join(FIXTURES, 'definitions/head-gate.yml');
const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const DISPATCH = { kind: 'dispatch', cwd: '/work' };
const COCKPIT = { kind: 'cockpit', cwd: '/work', features: ['question-sets'] };

const write = (run, patch) => writeState(run, delegating(patch));
const patchOf = run => path.join(run.dir, '.state-patch.json');
const effectsOf = options => options.map(option => [option.id, option.effect]);

/** A run of the head-gate fixture, nothing run yet: `start` is the gate due. */
function atStart(t) {
  const run = scratch(t);
  freeze(run, { definition: HEAD, orchestrator: { driver: DISPATCH } });
  return run;
}

/** A run of the revise fixture at its review gate. */
function atReview(t) {
  const run = scratch(t);
  freeze(run, { definition: REVISE, orchestrator: { driver: DISPATCH } });
  write(run, {
    nodes: { draft: { status: 'completed', values: { needs_figures: false } } },
    node_summaries: { draft: { summary: 'Drafted the guide.', risks: ['open: the intro repeats the title'] } },
  });
  write(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } });
  write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed the draft.' } } });
  return run;
}

/** A run of the sample definition whose analysis node is running, under a cockpit that carries question sets. */
function asking(t) {
  const run = scratch(t);
  freeze(run, { orchestrator: { driver: COCKPIT } });
  write(run, { nodes: { analysis: { status: 'running' } } });
  return run;
}

const QUESTIONS = {
  questions: [{
    id: 'scope', question: 'Which modules does the change cover?', options: [
      { id: 'all', label: 'Every module (Recommended)', description: 'One pass over the whole tree.' },
      { id: 'core', label: 'The core only', description: 'Leaves the plugins for later.' },
    ],
  }, {
    id: 'order', question: 'Which goes first?', options: [
      { id: 'reader', label: 'The reader', description: 'Readers stay compatible first.' },
      { id: 'writer', label: 'The writer', description: 'Nothing reads the new field yet.' },
    ],
  }],
};

/** The request `gate-brief --request` prints for `args`, parsed. */
function built(engine, run, args, set) {
  if (set) fs.writeFileSync(patchOf(run), JSON.stringify(set));
  const printed = runScript(engine, ['gate-brief', `--state=${run.state}`, ...args, '--request', ...(set ? [`--patch-file=${patchOf(run)}`] : [])]);
  assert.equal(printed.code, 0, printed.stderr);
  return JSON.parse(printed.stdout);
}

/** `request` with every option's effect rewritten by `change` — the top-level list and each question's. */
function effects(request, change) {
  const options = list => list.map(option => {
    const { effect, ...rest } = option;
    const next = change(option);
    return next === undefined ? rest : { ...rest, effect: next };
  });
  return {
    ...request,
    options: options(request.options),
    ...(Array.isArray(request.questions) ? { questions: request.questions.map(question => ({ ...question, options: options(question.options) })) } : {}),
  };
}

/** Send `document` to `gate-request` as the document form, on stdin; returns what landed for its node. */
function sent(engine, run, document) {
  const result = runScript(engine, ['gate-request', `--state=${run.state}`], JSON.stringify(document));
  assert.equal(result.code, 0, result.stderr);
  return landedRequest(run, document.node);
}

test('gate-request: a checkpoint asked before any step lands in one call, with its effects, one recommended option and no reason it cannot give', t => {
  const engine = suspendingEngine(t);
  const run = atStart(t);
  const result = runScript(engine, ['gate-request', `--state=${run.state}`, '--node=start']);
  assert.equal(result.code, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /gate-brief-no-graph/);

  const landed = landedRequest(run, 'start');
  assert.equal(landed.question, 'Dispatch the plan?');
  assert.deepEqual(landed.options.map(({ id, effect, recommended }) => ({ id, effect, recommended })), [
    { id: 'dispatch', effect: 'continue', recommended: true },
    { id: 'cancel', effect: 'stop', recommended: undefined },
  ]);
  // Nothing has run, and the definition gives no headline or reason: the summary is empty and no reason is claimed.
  assert.deepEqual(landed.context.checkpoint.recommended, { option: 'dispatch', reason: null });
  assert.equal(landed.context.summary, '');
  assert.equal(landed.context.checkpoint.next.title, 'Plan');
});

test('gate-request: a request sent as a document for that checkpoint still lands with each option\'s effect', t => {
  const engine = suspendingEngine(t);
  const run = atStart(t);
  const landed = sent(engine, run, {
    node: 'start',
    kind: 'gate',
    question: 'Dispatch the plan?',
    options: [{ id: 'dispatch', label: 'dispatch' }, { id: 'cancel', label: 'cancel' }],
    multi_select: false,
  });
  assert.deepEqual(landed.options, [
    { id: 'dispatch', label: 'dispatch', effect: 'continue' },
    { id: 'cancel', label: 'cancel', effect: 'stop' },
  ]);
});

test('gate-request: a gate\'s request sent without effects lands with the ones its definition gives — continue, revise and stop', t => {
  const engine = suspendingEngine(t);
  const run = atReview(t);
  const request = built(engine, run, ['--node=review-approval']);
  assert.deepEqual(effectsOf(request.options), [['publish-draft', 'continue'], ['send-back', 'revise'], ['abandon', 'stop']]);

  const landed = sent(engine, run, effects(request, () => undefined));
  assert.deepEqual(landed.options, request.options, 'the request the engine builds, effects and key order included');
});

test('gate-request: an effect sent as null is filled, and one the definition contradicts is replaced', t => {
  const engine = suspendingEngine(t);
  const empty = atReview(t);
  const request = built(engine, empty, ['--node=review-approval']);
  assert.deepEqual(sent(engine, empty, effects(request, () => null)).options, request.options);

  const wrong = atReview(t);
  const landed = sent(engine, wrong, effects(request, option => (option.effect === 'stop' ? 'continue' : 'stop')));
  assert.deepEqual(landed.options, request.options, 'what answering will do is the definition\'s to say');
});

test('gate-request: a gate asked again for a revise\'s note keeps every option\'s effect', t => {
  const engine = suspendingEngine(t);
  const run = atReview(t);
  const request = built(engine, run, ['--node=review-approval', '--reask=send-back']);
  const landed = sent(engine, run, effects(request, () => undefined));
  assert.deepEqual(effectsOf(landed.options), [['publish-draft', 'continue'], ['send-back', 'revise'], ['abandon', 'stop']]);
  assert.deepEqual(landed.options, request.options);
});

test('gate-request: a question set sent without effects lands with continue on every option, in the first question and in the set', t => {
  const engine = suspendingEngine(t);
  const run = asking(t);
  const request = built(engine, run, ['--node=analysis'], QUESTIONS);
  fs.rmSync(patchOf(run));
  const landed = sent(engine, run, effects(request, () => undefined));
  assert.deepEqual(effectsOf(landed.options), [['all', 'continue'], ['core', 'continue']]);
  assert.deepEqual(landed.questions.map(question => effectsOf(question.options)), [
    [['all', 'continue'], ['core', 'continue']],
    [['reader', 'continue'], ['writer', 'continue']],
  ]);
  assert.deepEqual(landed.options, request.options);
  assert.deepEqual(landed.questions, request.questions);
});

test('gate-request --node: every option of a built request carries one of the three effects', t => {
  const engine = suspendingEngine(t);
  for (const [setUp, args, set] of [
    [atReview, ['--node=review-approval']],
    [atReview, ['--node=review-approval', '--reask=send-back']],
    [asking, ['--node=analysis'], QUESTIONS],
  ]) {
    const run = setUp(t);
    if (set) fs.writeFileSync(patchOf(run), JSON.stringify(set));
    const result = runScript(engine, ['gate-request', `--state=${run.state}`, ...args, ...(set ? [`--patch-file=${patchOf(run)}`] : [])]);
    assert.equal(result.code, 0, result.stderr);
    const landed = landedRequest(run, args[0].slice('--node='.length));
    const options = [...landed.options, ...(landed.questions ?? []).flatMap(question => question.options)];
    assert.ok(options.length > 0, args.join(' '));
    for (const option of options) assert.ok(OPTION_EFFECTS.includes(option.effect), `${args.join(' ')}: ${option.id} carries ${option.effect}`);
  }
});

// ---------------------------------------------------------------------------
// the fill itself
// ---------------------------------------------------------------------------

const bare = (node, ids, more = {}) => ({ node, kind: 'gate', question: 'Go on?', options: ids.map(id => ({ id, label: id })), multi_select: false, ...more });

test('withOptionEffects: an option the definition does not give the gate is left as sent', t => {
  const run = atStart(t);
  const request = bare('start', ['dispatch', 'postpone'], { options: [{ id: 'dispatch', label: 'dispatch' }, { id: 'postpone', label: 'postpone', effect: 'continue' }, { id: 'later', label: 'later' }] });
  assert.deepEqual(withOptionEffects({ state: run.state, request }).options, [
    { id: 'dispatch', label: 'dispatch', effect: 'continue' },
    { id: 'postpone', label: 'postpone', effect: 'continue' },
    { id: 'later', label: 'later' },
  ]);
});

test('withOptionEffects: an effect already there keeps its place, and nothing but the options changes', t => {
  const run = atStart(t);
  const request = bare('start', [], {
    options: [{ effect: 'stop', label: 'Go', id: 'dispatch', recommended: true }],
    context: { summary: 'One line.', artifacts: [] },
    evidence: ['analysis/plan.md'],
    ceiling: 'advice',
    triage: { version: 1, class: 'record' },
  });
  const filled = withOptionEffects({ state: run.state, request });
  assert.deepEqual(Object.keys(filled.options[0]), ['effect', 'label', 'id', 'recommended']);
  assert.equal(filled.options[0].effect, 'continue');
  assert.deepEqual({ ...filled, options: null }, { ...request, options: null });
  assert.deepEqual(Object.keys(filled), Object.keys(request), 'the request\'s keys keep their order');
  assert.deepEqual(Object.keys(filled).slice(-3), ['evidence', 'ceiling', 'triage']);
});

test('withOptionEffects: without a definition to read, a gate\'s revise and value-setting continue are known from what the freeze recorded', t => {
  const run = atStart(t);
  fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8')
    .replace(/^  source: .*$/m, '  source: gone/nowhere.yml')
    .replace(/^  name: .*$/m, '  name: gone-workflow'));
  const filled = withOptionEffects({ state: run.state, request: bare('sign-off', ['accept', 'rework', 'drop']) });
  assert.deepEqual(effectsOf(filled.options), [['accept', 'continue'], ['rework', 'revise'], ['drop', undefined]]);
});

test('withOptionEffects: a request it cannot place is returned as sent', t => {
  const run = atStart(t);
  const request = bare('nowhere', ['dispatch']);
  assert.deepEqual(withOptionEffects({ state: run.state, request }), request, 'a node the run does not record');
  assert.deepEqual(withOptionEffects({ state: path.join(run.dir, 'missing.yml'), request: bare('start', ['dispatch']) }), bare('start', ['dispatch']), 'a state that cannot be read');
  assert.deepEqual(withOptionEffects({ state: run.state, request: bare('plan', ['dispatch']) }), bare('plan', ['dispatch']), 'a step that is no gate, asked as a gate');
  for (const odd of [null, 'text', [], { node: 'start' }, { node: 'start', options: 'none' }]) {
    assert.deepEqual(withOptionEffects({ state: run.state, request: odd }), odd);
  }
});
