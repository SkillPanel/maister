import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { FIXTURES, OPERATOR, freeze, readState, scratch, verb, write } from '../helpers.mjs';

// A person's answer at a checkpoint is replaced by a person's answer alone: a
// default, a decision of the run's or an audit's sent there later is left out
// with a warning, and a write that leaves the answer out keeps it. Every way
// the answer may rightly change stays open.

const DEFINITION = path.join(FIXTURES, 'definitions/optional-step.yml');
const GATE = 'specification-approval';
const AT = '2026-01-05T09:05:00Z';
const LATER = '2026-01-05T11:00:00Z';
const AUDIT = 'Continue to the specification audit';
const PLANNING = 'Continue to planning, skip the audit';
const HELD = { option: 'continue-to-audit', by: 'operator', answered_by: 'dana', at: AT, decision: AUDIT };
const MIND = {
  terminal: 'record their new answer as by: operator, with the option they chose',
  driver: 'record the answer they sent, with its name and time',
};
const ROUTES = [['the terminal', null, MIND.terminal], ['a cockpit driver', { kind: 'cockpit', cwd: '/work' }, MIND.driver], ['a dispatch driver', { kind: 'dispatch', cwd: '/work' }, MIND.driver]];

const gateOf = run => readState(run).node_summaries[GATE];
const values = run => readState(run).workflow.nodes[GATE].values;
const send = (run, summary, node = {}) => write(run, { ...(Object.keys(node).length ? { nodes: { [GATE]: node } } : {}), node_summaries: { [GATE]: summary } });
const kept = result => result.stderr.split('\n').filter(line => line.startsWith('warning: answer-kept:'));
const warning = (whose, mind, sent = PLANNING, stands = AUDIT) => `warning: answer-kept:${GATE} — ${whose} "${sent}" at this checkpoint is not recorded: a person answered it, "${stands}", `
  + `and that answer stands. The rest of the write is recorded. If the person really changed their mind, ${mind}`;

/** The run at its first checkpoint, `held` recorded there and the checkpoint completed. */
function answered(t, driver, held = [HELD]) {
  const run = scratch(t);
  freeze(run, { definition: DEFINITION, ...(driver === null ? {} : { orchestrator: { driver } }) });
  write(run, { nodes: { specification: { status: 'completed' } }, node_summaries: { specification: { summary: 'Wrote the specification.' } } });
  if (held !== null) send(run, { decisions: held }, { status: 'completed' });
  return run;
}

/** `option` of `gate` answered with a change, which sends the specification back. */
function sentBack(run, gate, option, driver) {
  const by = driver === null ? {} : { answered_by: 'dana', at: LATER, via: driver.kind };
  const result = verb(['gate-revise', `--state=${run.state}`, `--node=${gate}`, `--option=${option}`], { note: 'Name the limits.', ...by });
  assert.equal(result.code, 0, result.stderr);
  write(run, { nodes: { specification: { status: 'completed' } }, node_summaries: { specification: { summary: 'Named the limits.' } } });
}

for (const [where, driver, mind] of ROUTES) {
  for (const [by, whose] of [['default', 'the run\'s own default'], ['run', 'the run\'s own decision'], ['audit', 'an audit\'s decision']]) {
    test(`at ${where}, a later by: ${by} at a checkpoint leaves the person's answer and what it set, and the rest lands`, t => {
      const run = answered(t, driver);
      const result = send(run, { decisions: [{ option: 'continue-to-planning', by }], headline: 'The limits are named.' }, { status: 'completed' });
      assert.deepEqual(gateOf(run).decisions, [HELD]);
      assert.deepEqual(values(run), { audit_enabled: true }, 'the audit the person asked for still runs');
      assert.equal(gateOf(run).headline, 'The limits are named.');
      assert.equal(gateOf(run).status, 'completed');
      assert.deepEqual(kept(result), [warning(whose, mind)]);
    });
  }

  test(`at ${where}, the run's own flat answer is no person's either, and the same option is left out too`, t => {
    const run = answered(t, driver);
    assert.deepEqual(kept(send(run, { answer: 'continue-to-planning', by: 'default' })), [warning('the run\'s own default', mind)]);
    assert.deepEqual(gateOf(run), { decisions: [HELD], status: 'completed' });
    assert.deepEqual(kept(send(run, { decisions: [{ option: 'continue-to-audit', by: 'default' }] })), [warning('the run\'s own default', mind, AUDIT)]);
    assert.deepEqual(gateOf(run).decisions, [HELD]);
  });

  test(`at ${where}, a write of the checkpoint's decisions without the answer keeps it, and keeps what was sent`, t => {
    const note = { decision: 'The limits are in the appendix', by: 'run', rationale: 'It reads better' };
    for (const [sent, expected] of [[[], [HELD]], [null, [HELD]], [['A note'], [HELD, 'A note']], [[note], [HELD, note]]]) {
      const run = answered(t, driver);
      const result = send(run, { decisions: sent });
      assert.deepEqual(gateOf(run).decisions, expected);
      assert.deepEqual(values(run), { audit_enabled: true });
      assert.deepEqual(kept(result), []);
    }
  });

  test(`at ${where}, the answer sent again beside a default stays the answer, in either order`, t => {
    const own = { option: 'continue-to-planning', by: 'default' };
    for (const items of [[HELD, own], [own, HELD]]) {
      const run = answered(t, driver);
      assert.deepEqual(kept(send(run, { decisions: items })), [warning('the run\'s own default', mind)]);
      assert.deepEqual(gateOf(run).decisions, [HELD]);
      assert.deepEqual(values(run), { audit_enabled: true });
    }
  });

  test(`at ${where}, an answer recorded before its checkpoint is completed is kept as well`, t => {
    const run = answered(t, driver, null);
    send(run, { decisions: [HELD] });
    send(run, { decisions: [{ option: 'continue-to-planning', by: 'default' }] }, { status: 'completed' });
    assert.deepEqual(gateOf(run).decisions, [HELD]);
    assert.deepEqual(values(run), { audit_enabled: true });
  });

  // The ways an answer rightly changes, each as before.

  test(`at ${where}, a person's change of mind takes the answer's place`, t => {
    const run = answered(t, driver);
    const result = send(run, { decisions: [{ option: 'continue-to-planning', answered_by: 'dana', at: LATER }] });
    assert.deepEqual(kept(result), []);
    assert.deepEqual(gateOf(run).decisions.map(item => [item.option, item.by, item.answered_by, item.at]), [['continue-to-planning', 'operator', 'dana', LATER]]);
    assert.deepEqual(values(run), { audit_enabled: false });
  });

  test(`at ${where}, a default taken where nobody could be asked stands, and a person's answer replaces it`, t => {
    const run = answered(t, driver, [{ option: 'continue-to-planning', by: 'default' }]);
    assert.deepEqual(gateOf(run).decisions, [{ option: 'continue-to-planning', by: 'default', decision: PLANNING }]);
    assert.deepEqual(kept(send(run, { decisions: [{ option: 'continue-to-planning', by: 'run' }] })), []);
    assert.equal(gateOf(run).decisions[0].by, 'run');
    send(run, { decisions: [HELD] });
    assert.deepEqual(gateOf(run).decisions, [HELD]);
    assert.deepEqual(values(run), { audit_enabled: true });
  });

  test(`at ${where}, a checkpoint asked again after its own change takes a default, and a person's next answer stands again`, t => {
    const run = answered(t, driver, null);
    sentBack(run, GATE, 'revise-specification', driver);
    const [change] = gateOf(run).decisions;
    assert.equal(change.attempt, 1);
    const result = send(run, { decisions: [{ option: 'continue-to-planning', by: 'default' }] }, { status: 'completed' });
    assert.deepEqual(kept(result), []);
    assert.deepEqual(gateOf(run).decisions, [change, { option: 'continue-to-planning', by: 'default', decision: PLANNING }]);
    send(run, { decisions: [HELD] });
    assert.deepEqual(kept(send(run, { decisions: [{ option: 'continue-to-planning', by: 'default' }] })), [warning('the run\'s own default', mind)]);
    assert.deepEqual(gateOf(run).decisions, [change, HELD]);
  });

  test(`at ${where}, a checkpoint asked again after another one's change takes a default`, t => {
    const run = answered(t, driver);
    write(run, { nodes: { audit: { status: 'completed' } }, node_summaries: { audit: { summary: 'Audited it.' } } });
    sentBack(run, 'audit-approval', 'redo-specification', driver);
    assert.equal(readState(run).workflow.nodes[GATE].status, 'pending');
    const result = send(run, { decisions: [{ option: 'continue-to-planning', by: 'default' }] }, { status: 'completed' });
    assert.deepEqual(kept(result), []);
    assert.equal(gateOf(run).decisions.at(-1).by, 'default');
    assert.deepEqual(values(run), { audit_enabled: false });
  });

  test(`at ${where}, a change recorded as the answer first is still completed by gate-revise, as one decision`, t => {
    const run = answered(t, driver, [{ option: 'revise-specification', answered_by: 'dana', at: AT }]);
    const result = verb(['gate-revise', `--state=${run.state}`, `--node=${GATE}`, '--option=revise-specification'], { note: 'Name the limits.' });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(gateOf(run).decisions.map(item => [item.option, item.attempt, item.answered_by]), [['revise-specification', 1, 'dana']]);
  });
}

test('an answer held with no name is a person\'s, and is kept without gaining a second one', t => {
  const run = answered(t, null, [{ option: 'continue-to-audit' }]);
  const before = gateOf(run).decisions;
  assert.equal(before[0].answered_by, OPERATOR);
  send(run, { decisions: [{ option: 'continue-to-planning', by: 'run' }] });
  assert.deepEqual(gateOf(run).decisions, before);
});
