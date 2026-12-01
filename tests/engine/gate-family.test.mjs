import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { ENGINE, FIXTURES, freezePatch, readState, run as runScript, scratch, scratchPlugin } from '../helpers.mjs';
import { gateChoice, gateFamilies } from '../../plugins/maister/skills/workflow-engine/scripts/lib/policy.mjs';
import { GATE_FAMILY, gateProposals, gateTriage } from '../../plugins/maister/skills/workflow-engine/scripts/lib/question-triage.mjs';

// A step's `gate_family`: the family it proposes for the gate that closes it.
// The gate request, the answer's recorded triage and the node brief read the
// proposal through one rule, and it only ever raises the gate: a family the
// row does not list, or one below its first, is not taken, with a note on the
// write that sent it. Every family here is made up.

const OPTIONAL = path.join(FIXTURES, 'definitions/optional-step.yml');
const GATE = 'specification-approval';
const STEP = 'specification';

const POLICY = {
  version: 1,
  floor: { 'floor-a': { description: 'A made-up floor id.' } },
  families: {
    'light-family': { class: 'record', description: 'A gate that confirms what was already answered.' },
    'strict-family': { class: 'consult', description: 'A gate that decides something of its own.' },
    'stricter-family': { class: 'approve', description: 'A gate that decides the most.' },
    'lower-family': { class: 'decide-alone', description: 'A family below the first.' },
    'elsewhere-family': { class: 'approve', description: 'A family this gate\'s row does not list.' },
  },
  table: [
    { workflow: 'optional-step', id: GATE, kind: 'gate', families: ['light-family', 'strict-family', 'lower-family', 'stricter-family'] },
    { workflow: 'optional-step', id: 'audit-approval', kind: 'gate', families: ['light-family'] },
  ],
};

const LIGHT = { version: 1, class: 'record', family: 'light-family' };
const RAISED = { version: 1, class: 'consult', family: 'strict-family', proposed: 'strict-family' };

function ok(engine, args, stdin) {
  const result = runScript(engine, args, stdin);
  if (result.code !== 0) throw new Error(`${args[0]} exited ${result.code}: ${result.stdout}${result.stderr}`);
  return result;
}

/** The optional-step run frozen by `frozenBy`, its specification closed with `summary` by `engine`. */
function atGate(t, { engine, frozenBy = engine, summary = {} }) {
  const run = scratch(t);
  ok(frozenBy, ['write-state', `--state=${run.state}`], freezePatch({ definition: OPTIONAL, orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } }).patch);
  const closed = ok(engine, ['write-state', `--state=${run.state}`], {
    nodes: { [STEP]: { status: 'completed' } },
    node_summaries: { [STEP]: { summary: 'Wrote the specification.', ...summary } },
  });
  return { run, closed };
}

const requestOf = (engine, run) => JSON.parse(ok(engine, ['gate-brief', `--state=${run.state}`, `--node=${GATE}`, '--request']).stdout);

test('gateFamilies: the first family of a gate\'s row and each listed one at least as strict, never a lower one', () => {
  assert.deepEqual(gateFamilies({ policy: POLICY, workflow: 'optional-step', id: GATE }).map(each => each.name), ['light-family', 'strict-family', 'stricter-family']);
  assert.equal(gateFamilies({ policy: POLICY, workflow: 'optional-step', id: GATE })[0].description, 'A gate that confirms what was already answered.');
  assert.deepEqual(gateFamilies({ policy: POLICY, workflow: 'optional-step', id: 'audit-approval' }).map(each => each.name), ['light-family']);
  assert.deepEqual(gateFamilies({ policy: POLICY, workflow: 'optional-step', id: 'no-row' }), []);
  assert.deepEqual(gateFamilies({ policy: { version: 1 }, workflow: 'optional-step', id: GATE }), []);
});

test('gateChoice: a proposal only raises, the strictest applied one wins, and each one not taken is named with its reason', () => {
  const choose = proposals => gateChoice({ policy: POLICY, workflow: 'optional-step', id: GATE, proposals });
  assert.deepEqual(choose([]), { family: 'light-family', proposed: undefined, notTaken: [] });
  assert.deepEqual(choose(['strict-family']), { family: 'strict-family', proposed: 'strict-family', notTaken: [] });
  assert.deepEqual(choose(['light-family']), { family: 'light-family', proposed: 'light-family', notTaken: [] });
  assert.deepEqual(choose(['strict-family', 'stricter-family']), { family: 'stricter-family', proposed: 'stricter-family', notTaken: [] });
  assert.deepEqual(choose(['stricter-family', 'strict-family']), { family: 'stricter-family', proposed: 'stricter-family', notTaken: [] });
  assert.deepEqual(choose(['lower-family']), { family: 'light-family', proposed: 'lower-family', notTaken: [{ proposed: 'lower-family', reason: 'no-verdict' }] });
  assert.deepEqual(choose(['elsewhere-family', 'strict-family']),
    { family: 'strict-family', proposed: 'strict-family', notTaken: [{ proposed: 'elsewhere-family', reason: 'unlisted' }] });
  // A gate with no row reads the unknown family, which a proposal never moves.
  const fallback = { ...POLICY, unknown_family: 'elsewhere-family' };
  assert.deepEqual(gateChoice({ policy: fallback, workflow: 'optional-step', id: 'no-row', proposals: ['strict-family'] }),
    { family: 'elsewhere-family', proposed: 'strict-family', notTaken: [{ proposed: 'strict-family', reason: 'no-row' }] });
});

test('gateProposals: the steps a gate closes directly, in frozen order, a skipped one and a step behind another gate left out', () => {
  const doc = {
    workflow: {
      nodes: {
        draft: { kind: 'task', status: 'completed', needs: [] },
        check: { kind: 'task', status: 'completed', needs: ['draft'] },
        aside: { kind: 'task', status: 'skipped', needs: [] },
        'first-gate': { kind: 'gate', status: 'pending', needs: ['check', 'aside'] },
        later: { kind: 'task', status: 'pending', needs: ['first-gate'] },
        'second-gate': { kind: 'gate', status: 'pending', needs: ['later'] },
      },
    },
    node_summaries: {
      draft: { [GATE_FAMILY]: 'strict-family' },
      check: { [GATE_FAMILY]: 'stricter-family' },
      aside: { [GATE_FAMILY]: 'strict-family' },
      later: { [GATE_FAMILY]: null },
    },
  };
  assert.deepEqual(gateProposals(doc, 'first-gate'), [{ node: 'check', family: 'stricter-family' }], 'draft is behind check, and aside was skipped');
  assert.deepEqual(gateProposals(doc, 'second-gate'), [], 'a null proposal is none');
  assert.deepEqual(gateProposals(doc, 'no-such-gate'), []);
  assert.deepEqual(gateProposals({}, 'first-gate'), []);
  // The triage of a gate the policy does not class carries nothing, and notes nothing.
  assert.deepEqual(gateTriage({ doc, policy: { version: 1 }, workflow: 'optional-step', gate: 'first-gate' }), { triage: null, notes: [] });
});

test('a proposed family the row lists raises the gate: the request and the answer record the same triage', t => {
  const engine = scratchPlugin(t, { policy: POLICY });
  const plain = atGate(t, { engine });
  assert.deepEqual(requestOf(engine, plain.run).triage, LIGHT, 'no proposal: the row\'s first family');

  const { run, closed } = atGate(t, { engine, summary: { [GATE_FAMILY]: 'strict-family' } });
  assert.doesNotMatch(closed.stderr, /classed/, 'a proposal taken is not noted');
  assert.equal(readState(run).node_summaries[STEP][GATE_FAMILY], 'strict-family');
  assert.deepEqual(requestOf(engine, run).triage, RAISED);

  ok(engine, ['write-state', `--state=${run.state}`], {
    nodes: { [GATE]: { status: 'completed' } },
    node_summaries: { [GATE]: { decisions: [{ option: 'continue-to-planning' }] } },
  });
  const decisions = readState(run).node_summaries[GATE].decisions;
  assert.deepEqual(decisions[0].triage, RAISED);
  // A value the policy classes not is recorded with the gate's class, the raised one.
  assert.deepEqual(decisions[1].triage, RAISED);
  assert.equal(decisions[1].ref, 'audit_enabled');
});

test('a proposal that would lower the gate, or that the row does not list, is not taken, and the write that sent it says so', t => {
  const engine = scratchPlugin(t, { policy: POLICY });
  const lower = atGate(t, { engine, summary: { [GATE_FAMILY]: 'lower-family' } });
  assert.match(lower.closed.stderr,
    /^note: node_summaries\.specification: classed specification-approval under light-family, not the proposed lower-family: a gate's family is never lowered$/m);
  assert.deepEqual(requestOf(engine, lower.run).triage, { ...LIGHT, proposed: 'lower-family' });

  const unlisted = atGate(t, { engine, summary: { [GATE_FAMILY]: 'elsewhere-family' } });
  assert.match(unlisted.closed.stderr,
    /^note: node_summaries\.specification: classed specification-approval under light-family, not the proposed elsewhere-family: not listed for the gate$/m);
  assert.deepEqual(requestOf(engine, unlisted.run).triage, { ...LIGHT, proposed: 'elsewhere-family' });
});

test('a null gate_family withdraws the proposal, and a later write that leaves the key out keeps it', t => {
  const engine = scratchPlugin(t, { policy: POLICY });
  const { run } = atGate(t, { engine, summary: { [GATE_FAMILY]: 'strict-family' } });
  ok(engine, ['write-state', `--state=${run.state}`], { node_summaries: { [STEP]: { risks: [{ risk: 'One follow-up.', tag: 'followup' }] } } });
  assert.deepEqual(requestOf(engine, run).triage, RAISED, 'a field the write leaves out keeps its value');
  ok(engine, ['write-state', `--state=${run.state}`], { node_summaries: { [STEP]: { [GATE_FAMILY]: null } } });
  assert.deepEqual(requestOf(engine, run).triage, LIGHT);
});

test('the write refuses a gate_family that is no family name, or one on a node no gate closes', t => {
  const { run } = atGate(t, { engine: ENGINE });
  const send = summaries => runScript(ENGINE, ['write-state', `--state=${run.state}`], { node_summaries: summaries });
  for (const value of ['Not A Name', '', 7, ['strict-family'], { family: 'strict-family' }]) {
    const refused = send({ [STEP]: { [GATE_FAMILY]: value } });
    assert.notEqual(refused.code, 0, JSON.stringify(value));
    assert.match(refused.stderr, /state-summary-item-invalid/);
    assert.match(refused.stderr, /node_summaries\.specification\.gate_family is .*which is not the name of a policy family, or null to withdraw one\. Nothing was written/);
  }
  // `planning` is closed by no gate, and a gate proposes nothing for itself.
  for (const id of ['planning', GATE]) {
    const refused = send({ [id]: { [GATE_FAMILY]: 'strict-family' } });
    assert.notEqual(refused.code, 0, id);
    assert.match(refused.stderr, new RegExp(`state-summary-item-invalid.*no gate closes ${id}, so no gate would read it`, 's'));
  }
  assert.equal(Object.hasOwn(readState(run).node_summaries[STEP], GATE_FAMILY), false, 'nothing was written');
});

test('under a policy that classes nothing the key is kept as written, noted by nothing, and the request carries no triage', t => {
  const { run, closed } = atGate(t, { engine: ENGINE, summary: { [GATE_FAMILY]: 'strict-family' } });
  assert.doesNotMatch(closed.stderr, /classed/);
  assert.equal(readState(run).node_summaries[STEP][GATE_FAMILY], 'strict-family');
  assert.equal(Object.hasOwn(requestOf(ENGINE, run), 'triage'), false);
});

test('a run frozen under another policy is classed by nothing: no note on the write, no triage on the request', t => {
  const engine = scratchPlugin(t, { policy: POLICY });
  const { run, closed } = atGate(t, { engine, frozenBy: ENGINE, summary: { [GATE_FAMILY]: 'lower-family' } });
  assert.doesNotMatch(closed.stderr, /classed/);
  const result = ok(engine, ['gate-brief', `--state=${run.state}`, `--node=${GATE}`, '--request']);
  assert.equal(Object.hasOwn(JSON.parse(result.stdout), 'triage'), false);
  assert.match(result.stderr, /policy-hash-mismatch:specification-approval/);
});

test('node-brief: a gate families line under the feeds line and the key in the closing patch, only where the policy offers a choice', t => {
  const engine = scratchPlugin(t, { policy: POLICY });
  const briefOf = (using, run, node) => ok(using, ['node-brief', `--state=${run.state}`, `--node=${node}`]).stdout;
  const fresh = using => {
    const run = scratch(t);
    ok(using, ['write-state', `--state=${run.state}`], freezePatch({ definition: OPTIONAL }).patch);
    return run;
  };
  const run = fresh(engine);
  const lines = briefOf(engine, run, STEP).split('\n');
  const feeds = lines.findIndex(line => line.startsWith(`feeds: ${GATE}`));
  assert.equal(lines[feeds + 1],
    'gate families (specification-approval): light-family — A gate that confirms what was already answered.; strict-family — A gate that decides something of its own.; '
    + 'stricter-family — A gate that decides the most. — the first applies unless the summary\'s gate_family names another');
  assert.match(lines.find(line => line.startsWith('closing patch')), /"gate_family": "<a family of the gate families line, only when the checkpoint decides more than the step settled>"/);

  // A row with one family offers nothing to choose.
  ok(engine, ['write-state', `--state=${run.state}`], { nodes: { [STEP]: { status: 'completed' } }, node_summaries: { [STEP]: { summary: 'Written.' } } });
  ok(engine, ['write-state', `--state=${run.state}`], { nodes: { [GATE]: { status: 'completed' } }, node_summaries: { [GATE]: { decisions: [{ option: 'continue-to-audit' }] } } });
  assert.doesNotMatch(briefOf(engine, run, 'audit'), /gate families|gate_family/);

  // No policy, or one the run was not frozen under: no line, no key.
  assert.doesNotMatch(briefOf(ENGINE, fresh(ENGINE), STEP), /gate families|gate_family/);
  assert.doesNotMatch(briefOf(engine, fresh(ENGINE), STEP), /gate families|gate_family/);
});
