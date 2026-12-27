import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, FIXTURES, freeze, scratch, verb, delegating, write as writeState } from '../helpers.mjs';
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

// The plan gate has one form: the `publish` input no longer picks another, and
// the run asks the same plain gate whatever the input says.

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

test('development: the run always asks the one plan gate, which grants nothing, whatever publish says', t => {
  for (const inputs of [{ task_description: 'Add a settings page' }, { task_description: 'Add a settings page', publish: false }, { task_description: 'Add a settings page', publish: true }]) {
    const walked = planGateOf(inputs);
    assert.equal(walked.next, 'planning-approval', JSON.stringify(inputs));
    assert.deepEqual(walked.skipped, []);
  }
  const run = atPlanGate(t, 'planning-approval', {});
  const checkpoint = gateForm(run, 'planning-approval', '--checkpoint');
  assert.equal(checkpoint.ask, 'Approve implementation plan?');
  const picker = gateForm(run, 'planning-approval', '--json', '--picker=rich');
  assert.ok(picker.options.every(option => !/pushes the branch/.test(option.label)), JSON.stringify(picker.options));
  const continuing = checkpoint.options.find(option => option.id === 'continue-to-implementation');
  assert.equal(continuing.consequence, 'Approves the plan; the run goes on to make the change, step by step.');
  assert.equal(checkpoint.next.node, 'implementation');
  assert.doesNotMatch(JSON.stringify(checkpoint), /Waits on/);
});

test('development: a run given a part is asked the plan gate\'s part ask, which names the part', t => {
  const gate = resolved('development').nodes.find(node => node.id === 'planning-approval');
  assert.equal(gate.when, undefined, 'no input guards the plan gate');
  // A part's name is often a whole phrase; its quotation marks reach every reader unchanged.
  const part = "Keep the card and the deposit's days with the booking";
  const named = `The plan for “${part}” is ready. Build it?`;
  const run = atPlanGate(t, 'planning-approval', { part });
  assert.equal(gateForm(run, 'planning-approval', '--checkpoint').ask, named);
  assert.equal(gateForm(run, 'planning-approval', '--request').question, named);
  for (const profile of ['rich', 'plain']) {
    assert.ok(JSON.stringify(gateForm(run, 'planning-approval', '--json', `--picker=${profile}`)).includes(named), `the ${profile} picker asks it`);
  }
  // The gate itself is the one every run freezes: the name is no part of the graph.
  assert.equal(gate.ask, 'Implementation plan complete. Continue to implementation?');

  for (const part of [undefined, '', '   ']) {
    const plain = atPlanGate(t, 'planning-approval', part === undefined ? {} : { part });
    assert.equal(gateForm(plain, 'planning-approval', '--checkpoint').ask, 'Approve implementation plan?', `a run given ${JSON.stringify(part)} for its part keeps the gate's own words`);
  }
});

test('development: the plan gate sends the run back to the plan with the note', t => {
  const run = atPlanGate(t, 'planning-approval', {});
  const result = revise(run, 'planning-approval', 'revise-plan', 'Split the store change into its own group');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^revised: planning-approval reruns=planning revision=1\/10 reset=planning,planning-approval$/m);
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

/** A development run at the browser-check gate, the browser checks chosen and summarized with `summary`. */
function atBrowserGate(t, summary) {
  const { run } = atGate(t, 'development', 'e2e-approval', { task_description: 'Add a settings page' });
  write(run, {
    nodes: { 'verification-options': { values: { user_docs_enabled: false } } },
    node_summaries: {
      'verification-approval': { decisions: [{ option: 'continue-to-browser-checks' }] },
      'e2e-verification': { status: 'completed', headline: 'Browser checks fail: 4 of 5 scenarios pass.', summary: 'One scenario fails.', ...summary },
    },
  });
  return run;
}

const MUST_FIX = {
  risks: [{ risk: 'Saving the settings page loses the time zone.', tag: 'open', change: 'keep the time zone on save', option: 'fix-browser-findings', note: 'Keep the time zone when the settings page saves' }],
  recommends: { option: 'fix-browser-findings', reason: 'One finding must be fixed before merge' },
};

test('development: the browser-check gate sends its findings into the verification fix loop, then the browser checks run again', t => {
  const gate = resolved('development').nodes.find(node => node.id === 'e2e-approval');
  assert.deepEqual(gate.options['fix-browser-findings'], { effect: 'revise', reruns: 'verification' });
  assert.deepEqual(gate.options['revise-browser-checks'], { effect: 'revise', reruns: 'e2e-verification' });

  const run = atBrowserGate(t, MUST_FIX);
  const checkpoint = gateForm(run, 'e2e-approval', '--checkpoint');
  const label = id => checkpoint.options.find(option => option.id === id).label;
  assert.equal(label('fix-browser-findings'), 'Fix what the browser checks found');
  assert.equal(label('revise-browser-checks'), 'Run the browser checks again');
  const fix = checkpoint.options.find(option => option.id === 'fix-browser-findings');
  assert.deepEqual(fix.suggestions.map(each => each.note), ['Keep the time zone when the settings page saves']);
  assert.equal(checkpoint.recommended.option, 'fix-browser-findings', 'an open must-fix finding recommends the fix, not Continue');

  const result = revise(run, 'e2e-approval', 'fix-browser-findings', 'Keep the time zone when the settings page saves');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^revised: e2e-approval reruns=verification revision=1\/10 reset=verification,verification-approval,e2e-verification,e2e-approval$/m);
  // The fix loop reads the browser checks' findings and the note from the run's prior context.
  const context = verb(['prior-context', `--state=${run.state}`, '--node=verification']);
  assert.equal(context.code, 0, context.stderr);
  assert.match(context.stdout, /## Revision requested — e2e-approval/);
  assert.match(context.stdout, /Option: `fix-browser-findings` — Fix what the browser checks found/);
  assert.match(context.stdout, /Note: Keep the time zone when the settings page saves/);
  assert.match(context.stdout, /### e2e-verification/);
  assert.match(context.stdout, /keep the time zone on save/);
});

test('development: with no must-fix finding the browser-check gate leans to Continue', t => {
  const run = atBrowserGate(t, { risks: [] });
  assert.equal(gateForm(run, 'e2e-approval', '--checkpoint').recommended.option, 'continue-past-e2e');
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

test('development: a stop at the plan gate ends the run, publish or not', () => {
  const graph = resolved('development');
  const needs = id => graph.nodes.find(node => node.id === id).needs;
  assert.deepEqual(needs('planning-approval'), ['planning']);
  // The second checkpoint is there for runs started on an earlier version (in-flight-runs.test.mjs).
  assert.deepEqual(needs('planning-approval-publish'), ['planning-approval']);
  assert.deepEqual(needs('implementation'), ['planning-approval-publish']);
  for (const publish of [false, true]) {
    const walked = walk({ graph, recorded: { 'planning-approval': { status: 'stopped' } }, gate: 'planning', inputs: { publish } });
    // The walker simulates `planning` completed; nothing after a stopped
    // gate becomes ready.
    assert.equal(walked.next, null, `planning-approval stopped, publish ${publish}`);
  }
});

test('product design: the direction checkpoint draws more from the brainstorm, clickable and comment rounds from the drawing, and the brief checkpoint reopens the rule cards', t => {
  const inputs = { task_description: 'Share a calendar with guests' };
  // Product design's intake declares its own delegate, which the run's own list names.
  const atGate = (t, name, gate) => {
    const run = scratch(t, { type: name, name: `2026-12-15-${name}` });
    const graph = freeze(run, { definition: path.join(WORKFLOWS, `${name}.yml`), inputs });
    const nodes = {};
    for (const node of graph.nodes) {
      if (node.id === gate) break;
      nodes[node.id] = { status: 'completed' };
    }
    // A closing brief owes its delivery scope on disk.
    const scope = path.join(run.dir, 'outputs/delivery-scope.yml');
    fs.mkdirSync(path.dirname(scope), { recursive: true });
    fs.copyFileSync(path.join(FIXTURES, 'runs/team-calendar-sharing/outputs/delivery-scope.yml'), scope);
    writeState(run, delegating({ nodes }, run));
    return { run };
  };
  for (const [option, reruns, reset] of [
    ['more-directions', 'alternatives', 'alternatives,sketches,direction-approval'],
    ['make-clickable', 'sketches', 'sketches,direction-approval'],
    ['comment-on-screen', 'sketches', 'sketches,direction-approval'],
  ]) {
    const { run } = atGate(t, 'product-design', 'direction-approval', inputs);
    const result = revise(run, 'direction-approval', option, 'The week starts on Monday');
    assert.equal(result.code, 0, `${option}: ${result.stderr}`);
    assert.match(result.stdout, new RegExp(`^revised: direction-approval reruns=${reruns} revision=1/10 reset=${reset}$`, 'm'));
  }
  const { run } = atGate(t, 'product-design', 'brief-approval', inputs);
  const result = revise(run, 'brief-approval', 'change-screens-and-brief', 'Add the guest view');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^revised: brief-approval reruns=convergence revision=1\/10 reset=convergence,specification,screens,brief,brief-approval$/m);
});
