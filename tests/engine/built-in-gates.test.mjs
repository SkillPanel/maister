import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { ENGINE_DIR, freeze, scratch, verb, delegating, write as writeState } from '../helpers.mjs';
import { walk } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-brief.mjs';

// A built-in step that declares delegates completes only with them listed;
// every write here sends them as a session that dispatched them would.
const write = (run, patch) => writeState(run, delegating(patch));

// The gates of the built-in definitions that are shaped by what they must not
// repeat: a gate never re-approves an answer given a moment before, and a gate
// that closes a document the operator may want changed carries a way back to
// it rather than leaving Stop as the only alternative to continuing.

const WORKFLOWS = path.join(ENGINE_DIR, 'workflows');

/** A fresh run of `name` with every node before `gate` completed. */
function atGate(t, name, gate, inputs) {
  const run = scratch(t, { type: name, name: `2026-10-06-${name}` });
  const graph = freeze(run, { definition: path.join(WORKFLOWS, `${name}.yml`), inputs });
  const nodes = {};
  for (const node of graph.nodes) {
    if (node.id === gate) break;
    nodes[node.id] = { status: 'completed' };
  }
  write(run, { nodes });
  return { run, graph };
}

function revise(run, node, option, note) {
  return verb(['gate-revise', `--state=${run.state}`, `--node=${node}`, `--option=${option}`], { note });
}

test('development: the mockup gate sends the run back to the mockups with the note', t => {
  const { run } = atGate(t, 'development', 'mockup-approval', { task_description: 'Add a settings page' });
  write(run, { nodes: { 'gap-analysis': { values: { mockups_needed: true } } } });
  const result = revise(run, 'mockup-approval', 'revise-mockups', 'Put the save button at the top');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^revised: mockup-approval reruns=ui-mockups revision=1\/10 reset=ui-mockups,mockup-approval$/m);
});

test('development: the failing-test, implementation, browser-check and documentation gates each send the run back to their step with the note', t => {
  // What switches each guarded stretch on: two step values, and the browser
  // checks' continue at the verification gate, whose value it sets.
  const values = {
    'gap-analysis': { nodes: { 'gap-analysis': { values: { has_reproducible_defect: true } } } },
    'verification-options': { nodes: { 'verification-options': { values: { user_docs_enabled: true } } } },
    'verification-approval': { node_summaries: { 'verification-approval': { decisions: [{ option: 'continue-to-browser-checks' }] } } },
  };
  for (const [gate, option, step] of [
    ['tdd-red-approval', 'revise-failing-test', 'tdd-red'],
    ['implementation-approval', 'revise-implementation', 'implementation'],
    ['e2e-approval', 'revise-browser-checks', 'e2e-verification'],
    ['docs-approval', 'revise-documentation', 'user-docs'],
  ]) {
    const { run, graph } = atGate(t, 'development', gate, { task_description: 'Fix the export' });
    assert.deepEqual(graph.nodes.find(node => node.id === gate).options[option], { effect: 'revise', reruns: step }, gate);
    const at = id => graph.nodes.findIndex(node => node.id === id);
    for (const [node, patch] of Object.entries(values)) if (at(node) < at(gate)) write(run, patch);
    const result = revise(run, gate, option, 'Cover the empty export too');
    assert.equal(result.code, 0, `${gate}: ${result.stderr}`);
    assert.match(result.stdout, new RegExp(`^revised: ${gate} reruns=${step} revision=1/10 reset=${step},${gate}$`, 'm'));
    const context = verb(['prior-context', `--state=${run.state}`, `--node=${step}`]);
    assert.match(context.stdout, /Note: Cover the empty export too/, gate);
  }
});

test('development: the passing test has no approval of its own; the checks follow it directly', t => {
  const { graph } = atGate(t, 'development', 'verification-options', { task_description: 'Fix the parser' });
  assert.equal(graph.nodes.some(node => node.id === 'tdd-green-approval'), false);
  assert.deepEqual(graph.nodes.find(node => node.id === 'verification-options').needs, ['tdd-green']);
});

test('performance: the chosen checks are not re-approved; verification follows the choice directly', t => {
  const { graph } = atGate(t, 'performance', 'verification', { task_description: 'Speed up the report' });
  assert.equal(graph.nodes.some(node => node.id === 'verification-options-approval'), false);
  assert.deepEqual(graph.nodes.find(node => node.id === 'verification').needs, ['verification-options']);
});

test('research: the convergence gate sends the run back to the decision areas with the note', t => {
  const { run } = atGate(t, 'research', 'convergence-approval', { question: 'Which store keeps notes safe?' });
  const result = revise(run, 'convergence-approval', 'revise-convergence', 'Reconsider the release split');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^revised: convergence-approval reruns=solution-convergence revision=1\/10 reset=solution-convergence,convergence-approval$/m);
});

// The plan gate comes in two forms and a run asks one: the `publish` input
// picks the form whose continue also grants the push of the run's branch and
// the pull request from it. Without the input the run asks the plain gate,
// exactly as it did before the input existed.

function resolved(name) {
  const result = verb(['resolve', `--definition=${path.join(WORKFLOWS, `${name}.yml`)}`]);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}

/** The plan gate a run reaches once its plan is written, under `inputs`. */
function planGateOf(inputs) {
  const graph = resolved('development');
  const defaults = Object.fromEntries(Object.entries(graph.inputs ?? {})
    .filter(([, input]) => input && Object.hasOwn(input, 'default'))
    .map(([name, input]) => [name, input.default]));
  const walked = walk({ graph, recorded: {}, gate: 'planning', inputs, defaults });
  assert.equal(walked.ok, true, JSON.stringify(walked));
  return walked;
}

/** A run paused at `gate`, its plan written and summarized. */
function atPlanGate(t, gate, inputs) {
  const { run } = atGate(t, 'development', gate, { task_description: 'Add a settings page', ...inputs });
  write(run, {
    nodes: {
      'gap-analysis': { values: { has_reproducible_defect: false, mockups_needed: false, risk_level: 'low' } },
    },
    node_summaries: {
      'specification-approval': { decisions: [{ option: 'continue-to-planning' }] },
      planning: { status: 'completed', headline: 'Two task groups.', summary: 'Planned.' },
    },
  });
  return run;
}

function gateForm(run, gate, ...flags) {
  const result = verb(['gate-brief', `--state=${run.state}`, `--node=${gate}`, ...flags]);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('development: without the publish input the run asks the plain plan gate, which grants nothing', t => {
  for (const inputs of [{ task_description: 'Add a settings page' }, { task_description: 'Add a settings page', publish: false }]) {
    const walked = planGateOf(inputs);
    assert.equal(walked.next, 'planning-approval');
    assert.deepEqual(walked.skipped, []);
  }
  const run = atPlanGate(t, 'planning-approval', {});
  const checkpoint = gateForm(run, 'planning-approval', '--checkpoint');
  assert.deepEqual(checkpoint.grants, {});
  assert.equal(checkpoint.ask, 'Approve implementation plan?');
  const picker = gateForm(run, 'planning-approval', '--json', '--picker=rich');
  assert.ok(picker.options.every(option => !/pushes the branch/.test(option.label)), JSON.stringify(picker.options));
  const continuing = checkpoint.options.find(option => option.id === 'continue-to-implementation');
  assert.equal(continuing.consequence, 'Runs implementation next.');
  assert.doesNotMatch(JSON.stringify(checkpoint), /Waits on/);
});

test('development: with publish on the run skips the plain plan gate and asks the publishing one', () => {
  const walked = planGateOf({ task_description: 'Add a settings page', publish: true });
  assert.equal(walked.next, 'planning-approval-publish');
  assert.deepEqual(walked.skipped, ['planning-approval']);
});

test('development: the publishing plan gate grants the push and the pull request on its continue only', t => {
  const gate = resolved('development').nodes.find(node => node.id === 'planning-approval-publish');
  assert.equal(gate.when, '${inputs.publish}');
  assert.equal(gate.ask, 'Plan ready. Build it and push the branch?');
  assert.doesNotMatch(gate.ask, /pull request/i, 'the pull request is named on the option, never in the question');
  assert.deepEqual(gate.options['continue-to-implementation'], { effect: 'continue', grants: ['push', 'pr-create'] });

  const run = atPlanGate(t, 'planning-approval-publish', { publish: true });
  const checkpoint = gateForm(run, 'planning-approval-publish', '--checkpoint');
  assert.deepEqual(checkpoint.grants, { 'continue-to-implementation': ['push', 'pr-create'] });
  assert.equal(checkpoint.ask, gate.ask, 'asked as written, in place of the gate\'s title');
  for (const profile of ['rich', 'plain']) {
    const options = gateForm(run, 'planning-approval-publish', '--json', `--picker=${profile}`).options;
    const granting = options.filter(option => /pushes the branch and opens a pull request when the run is set to open one/.test(option.label));
    assert.deepEqual(granting.map(option => option.id), ['continue-to-implementation'], profile);
  }
  const request = gateForm(run, 'planning-approval-publish', '--request');
  assert.deepEqual(request.context.checkpoint.grants, { 'continue-to-implementation': ['push', 'pr-create'] });
});

test('development: a run given a part is asked the publishing plan gate\'s part ask, which names the part', t => {
  const gate = resolved('development').nodes.find(node => node.id === 'planning-approval-publish');
  const named = "map's plan is ready. Build it and push map's branch?";
  const run = atPlanGate(t, 'planning-approval-publish', { publish: true, part: 'map' });
  assert.equal(gateForm(run, 'planning-approval-publish', '--checkpoint').ask, named);
  assert.equal(gateForm(run, 'planning-approval-publish', '--request').question, named);
  for (const profile of ['rich', 'plain']) {
    assert.ok(JSON.stringify(gateForm(run, 'planning-approval-publish', '--json', `--picker=${profile}`)).includes(named), `the ${profile} picker asks it`);
  }
  // The gate itself is the one every run freezes: the name is no part of the graph.
  assert.equal(gate.ask, 'Plan ready. Build it and push the branch?');

  for (const part of [undefined, '', '   ']) {
    const plain = atPlanGate(t, 'planning-approval-publish', { publish: true, ...(part === undefined ? {} : { part }) });
    assert.equal(gateForm(plain, 'planning-approval-publish', '--checkpoint').ask, gate.ask, `a run given ${JSON.stringify(part)} for its part keeps the gate's own words`);
  }

  // The plain plan gate has no part ask, so a part that does not publish is asked as any run is.
  const local = atPlanGate(t, 'planning-approval', { part: 'map' });
  assert.equal(gateForm(local, 'planning-approval', '--checkpoint').ask, 'Approve implementation plan?');
});

test('development: the publishing plan gate sends the run back to the plan with the note', t => {
  const run = atPlanGate(t, 'planning-approval-publish', { publish: true });
  const result = revise(run, 'planning-approval-publish', 'revise-plan', 'Split the store change into its own group');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^revised: planning-approval-publish reruns=planning revision=1\/10 reset=planning,planning-approval,planning-approval-publish$/m);
});

test('development: the verification gate sends the run back into the fixes with the note, and names the fix an open issue asks for', t => {
  const gate = resolved('development').nodes.find(node => node.id === 'verification-approval');
  assert.deepEqual(gate.options['fix-findings'], { effect: 'revise', reruns: 'verification' });
  assert.deepEqual(Object.keys(gate.options).sort(), ['continue-past-verification', 'continue-to-browser-checks', 'fix-findings', 'stop-development']);

  const { run } = atGate(t, 'development', 'verification-approval', { task_description: 'Add a settings page' });
  write(run, { nodes: { 'verification-options': { values: { user_docs_enabled: false } } }, node_summaries: { verification: { status: 'completed', headline: 'One warning remains.', summary: 'Verified; one warning is open.', risks: [
    { risk: 'The export has no loading state.', tag: 'open', change: 'add a spinner while it runs', option: 'fix-findings', note: 'Add a loading state to the export' },
  ] } } });
  const checkpoint = gateForm(run, 'verification-approval', '--checkpoint');
  const fix = checkpoint.options.find(option => option.id === 'fix-findings');
  assert.equal(fix.label, 'Fix the findings first');
  assert.equal(fix.effect, 'revise');
  assert.deepEqual(fix.reruns, [{ node: 'verification', title: 'Verification' }]);
  assert.deepEqual(fix.suggestions.map(each => each.note), ['Add a loading state to the export'], 'the issue\'s own note is what the option would send');
  assert.equal(checkpoint.risks.open[0].option, 'fix-findings');
  assert.notEqual(checkpoint.recommended.option, 'fix-findings', 'a way back is never the recommended answer by default');

  const result = revise(run, 'verification-approval', 'fix-findings', 'Add a loading state to the export');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^revised: verification-approval reruns=verification revision=1\/10 reset=verification,verification-approval$/m);
  const context = verb(['prior-context', `--state=${run.state}`, '--node=verification']);
  assert.match(context.stdout, /## Revision requested — /);
  assert.match(context.stdout, /Note: Add a loading state to the export/);
});

test('migration and performance: the closing gates of the work steps each send the run back to their step with the note', t => {
  // What switches the guarded stretch on: the issues the verification found.
  const issues = { nodes: { verification: { values: { issues_to_resolve: true } } } };
  for (const [name, gate, option, step] of [
    ['migration', 'execution-approval', 'revise-execution', 'execution'],
    ['migration', 'verification-approval', 'revise-verification', 'verification'],
    ['migration', 'resolution-approval', 'revise-resolution', 'issue-resolution'],
    ['performance', 'implementation-approval', 'revise-implementation', 'implementation'],
    ['performance', 'verification-approval', 'fix-findings', 'verification'],
  ]) {
    const { run, graph } = atGate(t, name, gate, { task_description: 'Move the store to the new client' });
    assert.deepEqual(graph.nodes.find(node => node.id === gate).options[option], { effect: 'revise', reruns: step }, `${name} ${gate}`);
    write(run, issues);
    const result = revise(run, gate, option, 'Cover the empty export too');
    assert.equal(result.code, 0, `${name} ${gate}: ${result.stderr}`);
    assert.match(result.stdout, new RegExp(`^revised: ${gate} reruns=${step} revision=1/10 reset=`, 'm'), `${name} ${gate}`);
    const context = verb(['prior-context', `--state=${run.state}`, `--node=${step}`]);
    assert.match(context.stdout, /Note: Cover the empty export too/, `${name} ${gate}`);
  }
});

test('migration: the issue-resolution gate keeps its guard beside its way back', () => {
  const gate = resolved('migration').nodes.find(node => node.id === 'resolution-approval');
  assert.equal(gate.when, '${verification.values.issues_to_resolve}');
  assert.deepEqual(Object.keys(gate.options), ['continue-to-documentation', 'revise-resolution', 'stop-migration']);
});

test('development: the two plan gates stand in line, so a stop at either ends the run', () => {
  const graph = resolved('development');
  const needs = id => graph.nodes.find(node => node.id === id).needs;
  assert.deepEqual(needs('planning-approval'), ['planning']);
  assert.deepEqual(needs('planning-approval-publish'), ['planning-approval']);
  assert.deepEqual(needs('implementation'), ['planning-approval-publish']);
  const runs = [
    { publish: false, recorded: { 'planning-approval': { status: 'stopped' } } },
    { publish: true, recorded: { 'planning-approval': { status: 'skipped' }, 'planning-approval-publish': { status: 'stopped' } } },
  ];
  for (const { publish, recorded } of runs) {
    const asked = publish ? 'planning-approval-publish' : 'planning-approval';
    const walked = walk({ graph, recorded, gate: 'planning', inputs: { publish } });
    // The walker simulates `planning` completed; nothing after a stopped
    // gate becomes ready.
    assert.equal(walked.next, null, `${asked} stopped`);
  }
});
