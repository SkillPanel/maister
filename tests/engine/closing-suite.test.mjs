import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, ROOT, freezePatch, scratch, verb, write } from '../helpers.mjs';
import { closingSuite } from '../../plugins/maister/skills/workflow-engine/scripts/lib/closing-suite.mjs';
import { parse } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state-read.mjs';

// Whether the plan executor may leave out its closing run of the full test
// suite. Only a verify step that comes straight after it and is certain to run
// the suite takes the run over; every doubt keeps it.

const GATE = `  build-approval:
    type: gate
    needs: [build]
    ask: "Continue?"
    options:
      go-on: continue
      stop-here: stop
`;
const STEP = '  tidy:\n    uses: direct:tidy\n    needs: [build]\n';
const verify = ({ needs = 'build', extra = '', uses = 'skill:implementation-verifier' } = {}) => `  verification:
    uses: ${uses}
    needs: [${needs}]
${extra}`;
const definition = after => `name: straight-on
version: 1
inputs:
  check: {type: bool, required: false, default: true}
display:
  titles:
    verification: "Verification"
nodes:
  plan:
    uses: direct:plan
    needs: []
  build:
    uses: skill:implementation-plan-executor
    needs: [plan]
${after}`;

const GUIDE = `# Straight on\n${['plan', 'tidy', 'verification', 'wrap-up'].map(name => `\n## \`${name}\`\n\nDo it.\n`).join('')}`;

/** A run whose build step is running, `after` the nodes that follow it. */
function building(t, after) {
  const run = scratch(t);
  run.definition = path.join(run.root, 'straight-on.yml');
  fs.writeFileSync(run.definition, definition(after));
  fs.writeFileSync(path.join(run.root, 'straight-on.md'), GUIDE);
  const { patch } = freezePatch({ definition: run.definition });
  const frozen = verb(['write-state', `--state=${run.state}`, '--host=claude'], patch);
  assert.equal(frozen.code, 0, frozen.stderr);
  write(run, { nodes: { plan: { status: 'running' } } });
  write(run, { nodes: { plan: { status: 'completed' } }, node_summaries: { plan: { headline: 'Planned' } } });
  write(run, { nodes: { build: { status: 'running' } } });
  return run;
}

const stepOf = run => {
  const result = verb(['runner-step', `--state=${run.state}`, '--node=build', '--runner=implementation']);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
};
const LEFT = { run: false, by: 'verification', reason: 'Verification comes next and runs the full test suite' };

test('closing-suite: a verify step straight after takes the run over, dispatched or inline', t => {
  const run = building(t, verify());
  assert.deepEqual(stepOf(run), { next: 'dispatch', resume: 'fresh', closing_suite: LEFT });
  write(run, { orchestrator: { options: { skip_test_suite: false, delegation: { mode: 'inline', reason: 'No agent tool' } } } });
  assert.deepEqual(stepOf(run), { next: 'inline', reason: 'No agent tool', closing_suite: LEFT });
});

for (const [label, after] of [
  ['a checkpoint stands between', GATE + verify({ needs: 'build-approval' })],
  ['another step runs between', STEP + verify({ needs: 'tidy' })],
  ['another step runs beside it first', STEP + verify()],
  ['the verify step has a guard', verify({ extra: '    when: "${inputs.check}"\n' })],
  ['the verify step runs only on a failure', verify({ extra: '    on: failure\n' })],
  ['no verify step follows', STEP],
  ['nothing follows', ''],
  ['the next step is no verifier', verify({ uses: 'direct:verification' })],
  ['the next step only declares that it verifies', verify({ uses: 'direct:verification', extra: '    role: verify\n' })],
]) {
  test(`closing-suite: the run is kept when ${label}`, t => {
    assert.deepEqual(stepOf(building(t, after)), { next: 'dispatch', resume: 'fresh' });
  });
}

for (const [label, patch] of [
  ['the run is told to skip the suite', { orchestrator: { options: { skip_test_suite: true } } }],
  ['a project rule scoped an earlier cycle\'s suite', { verification_context: { suite_run: 'scoped_by_rule', suite_rule: { file: 'CLAUDE.md', rule: 'Run only the touched classes' } } }],
  ['an earlier cycle found no tests to run', { verification_context: { suite_run: 'no_test_command', suite_search: { reason: 'it holds only prose', looked_in: 'the CI workflow' } } }],
]) {
  test(`closing-suite: the run is kept when ${label}`, t => {
    const run = building(t, verify());
    write(run, patch);
    assert.deepEqual(stepOf(run), { next: 'dispatch', resume: 'fresh' });
  });
}

test('closing-suite: the run is kept once the definition no longer resolves to the frozen graph, or is gone', t => {
  const run = building(t, verify());
  fs.writeFileSync(run.definition, definition(verify() + '  wrap-up:\n    uses: direct:wrap-up\n    needs: [verification]\n'));
  assert.deepEqual(stepOf(run), { next: 'dispatch', resume: 'fresh' });
  fs.rmSync(run.definition);
  assert.deepEqual(stepOf(run), { next: 'dispatch', resume: 'fresh' });
});

for (const [workflow, node] of [['development', 'implementation'], ['performance', 'implementation'], ['migration', 'execution']]) {
  test(`closing-suite: ${workflow} keeps its closing run, whatever ran before`, t => {
    const run = scratch(t, { type: workflow });
    const { patch } = freezePatch({ definition: path.join(ENGINE_DIR, `workflows/${workflow}.yml`), inputs: { task_description: 'Sample' } });
    const frozen = verb(['write-state', `--state=${run.state}`, '--host=claude'], patch);
    assert.equal(frozen.code, 0, frozen.stderr);
    const doc = parse(fs.readFileSync(run.state, 'utf8'));
    // Every step before it ended, so only the graph can keep the run.
    for (const [id, entry] of Object.entries(doc.workflow.nodes)) {
      if (id === node) break;
      entry.status = 'completed';
    }
    doc.workflow.nodes[node].status = 'running';
    assert.equal(closingSuite({ doc, runDir: run.dir, node }), null);
  });
}

test('closing-suite: the runner says why no suite ran, a project scope rule keeps the run, and a skip needs a run to stand on', () => {
  const flat = file => fs.readFileSync(path.join(ROOT, 'plugins/maister', file), 'utf8').replace(/\s+/g, ' ');
  const runner = flat('agents/implementation-runner.md');
  assert.ok(runner.includes('"Full test suite not run here: \\<the reason as given\\>"'));
  assert.ok(runner.includes('or its instructions file narrows what runs locally'));
  assert.ok(runner.includes('With such a rule, or without `closing_suite`, it runs now.'));
  assert.ok(flat('agents/verification-runner.md').includes('unless the brief\'s `tests.status` is `skipped`, which the engine sets only while the files are the ones the implementation\'s full run ran on'));
});
