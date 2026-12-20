import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, freeze, readState, run as runEngine, scratch, variantRoot, write } from '../helpers.mjs';

// Every recorded answer says when it was given. The writer stamps the `at` of
// an answer given in session, at a checkpoint and inside a step, with the
// write's own time; an answer sent again keeps the time it has; an answer a
// driver brought never takes the engine's clock; and what no person answered
// gains no time.

const OPTIONAL = path.join(FIXTURES, 'definitions/optional-step.yml');
const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const GATE = 'specification-approval';
const EARLIER = '2026-01-05T09:05:00Z';

const updated = run => readState(run).orchestrator.updated;
const decisionsOf = (run, node) => readState(run).node_summaries[node].decisions;

/** Put every `at` the state holds back to an earlier time, so a fresh stamp shows. */
const ageAnswers = run => fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replace(/^( +at: ).*$/gm, `$1"${EARLIER}"`));
/** Drop every `at` the state holds, as a run written before answers were stamped has them. */
const dropTimes = run => fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replace(/^ +at: .*\n/gm, ''));

function atGate(t, driver = null) {
  const run = scratch(t);
  freeze(run, { definition: OPTIONAL, ...(driver === null ? {} : { orchestrator: { driver } }) });
  write(run, { nodes: { specification: { status: 'completed' } }, node_summaries: { specification: { summary: 'Wrote it.' } } });
  return run;
}

const answerGate = (run, item = { option: 'continue-to-audit' }) => write(run, {
  nodes: { [GATE]: { status: 'completed' } }, node_summaries: { [GATE]: { decisions: [item] } },
});

const asked = (id, answer, extra = {}) => ({ decision: answer, by: 'operator', question_id: id, question: `Which ${id}?`, answer, ...extra });
const answerStep = (run, items) => write(run, { node_summaries: { analysis: { decisions: items } } });

test('a checkpoint\'s final answer carries the time of the write that records it, sent as a decision or flat', t => {
  for (const summary of [{ decisions: [{ option: 'continue-to-audit' }] }, { answer: 'continue-to-audit' }]) {
    const run = atGate(t);
    write(run, { nodes: { [GATE]: { status: 'completed' } }, node_summaries: { [GATE]: summary } });
    const [answer] = decisionsOf(run, GATE);
    assert.match(answer.at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    assert.equal(answer.at, updated(run));
  }
});

test('a checkpoint\'s answer sent again keeps its time, one held without a time gains none, and one that names its time keeps it', t => {
  const run = atGate(t);
  answerGate(run);
  ageAnswers(run);
  answerGate(run);
  assert.equal(decisionsOf(run, GATE)[0].at, EARLIER);
  dropTimes(run);
  answerGate(run);
  assert.equal(Object.hasOwn(decisionsOf(run, GATE)[0], 'at'), false, 'nobody knows when it was given');

  const named = atGate(t);
  answerGate(named, { option: 'continue-to-audit', at: EARLIER });
  assert.equal(decisionsOf(named, GATE)[0].at, EARLIER);
});

test('an answer inside a step carries its time, keeps it when sent again, and a changed answer takes a new one', t => {
  const run = scratch(t);
  freeze(run);
  answerStep(run, [asked('scope', 'Narrow'), asked('place', 'Header')]);
  assert.deepEqual(decisionsOf(run, 'analysis').map(each => each.at), [updated(run), updated(run)]);
  ageAnswers(run);
  answerStep(run, [asked('scope', 'Narrow'), asked('place', 'Footer')]);
  const [scope, place] = decisionsOf(run, 'analysis');
  assert.equal(scope.at, EARLIER);
  assert.equal(place.at, updated(run));
  assert.notEqual(place.at, EARLIER);
});

test('a write that does not send a step\'s answers leaves their times alone', t => {
  const run = scratch(t);
  freeze(run);
  answerStep(run, [asked('scope', 'Narrow')]);
  dropTimes(run);
  write(run, { node_summaries: { analysis: { summary: 'Done.' } } });
  assert.equal(Object.hasOwn(decisionsOf(run, 'analysis')[0], 'at'), false);
});

test('what the run, an audit or a default settled gains no time', t => {
  const run = scratch(t);
  freeze(run);
  answerStep(run, [
    { decision: 'Reuse the reader', by: 'run', rationale: 'the code has one' },
    { decision: 'Fixed the heading', by: 'audit' },
    { decision: 'Guide off', by: 'default', question_id: 'user-docs' },
  ]);
  assert.ok(decisionsOf(run, 'analysis').every(each => !Object.hasOwn(each, 'at')));
});

test('a driver\'s answer keeps the driver\'s time, and one that came with none never takes the engine\'s clock', t => {
  const driver = { kind: 'cockpit', cwd: '/work' };
  const timed = atGate(t, driver);
  answerGate(timed, { option: 'continue-to-audit', answered_by: 'dana', via: 'cockpit', at: EARLIER });
  assert.equal(decisionsOf(timed, GATE)[0].at, EARLIER);
  const bare = atGate(t, driver);
  answerGate(bare, { option: 'continue-to-audit', answered_by: 'dana', via: 'cockpit' });
  assert.equal(Object.hasOwn(decisionsOf(bare, GATE)[0], 'at'), false);
  const unnamed = atGate(t, driver);
  answerGate(unnamed);
  assert.equal(Object.hasOwn(decisionsOf(unnamed, GATE)[0], 'at'), false, 'the run\'s route stands in for a via the answer lacks');
});

test('an answer the host gave in a person\'s place carries its time too', t => {
  const run = scratch(t);
  freeze(run);
  fs.writeFileSync(path.join(run.dir, '.ask.result.json'), `${JSON.stringify({ outcome: 'host', at: new Date().toISOString(), questions: ['scope'] })}\n`);
  const engine = path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs');
  const { code, stderr } = runEngine(engine, ['write-state', `--state=${run.state}`], { node_summaries: { analysis: { decisions: [asked('scope', 'Narrow')] } } });
  assert.equal(code, 0, stderr);
  const [answer] = decisionsOf(run, 'analysis');
  assert.equal(answer.by, 'run');
  assert.equal(answer.at, updated(run));
});

test('a checkpoint asked again records the new answer\'s own time, though the option is the same', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  const gate = 'review-approval';
  write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } } });
  write(run, { nodes: { review: { status: 'completed' } } });
  write(run, { nodes: { [gate]: { status: 'completed' } }, node_summaries: { [gate]: { decisions: [{ option: 'publish-draft' }] } } });
  ageAnswers(run);
  // The checkpoint is open again with the old answer still held, as a step sent back ahead of it leaves it.
  fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replace(new RegExp(`^( {4}${gate}: \\{.*status: )completed`, 'm'), '$1pending'));
  write(run, { nodes: { [gate]: { status: 'completed' } }, node_summaries: { [gate]: { decisions: [{ option: 'publish-draft' }] } } });
  const answers = decisionsOf(run, gate);
  assert.equal(answers.length, 1);
  assert.equal(answers[0].at, updated(run));
  assert.notEqual(answers[0].at, EARLIER);
});
