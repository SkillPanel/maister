import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ROOT, freezePatch, gitScratch, readDashboard, readState, scratch, verb, write } from '../helpers.mjs';

// Where a run's implementation plan is. A step on the plan executor names it in
// `with.plan`; the brief that starts the step records one that is not at the
// fixed path, and every reader takes it from there. A run that names the fixed
// path, or none, records nothing and reads as it always did.

const FIXED = 'implementation/implementation-plan.md';
const RUNNER = '--runner=implementation';
const PLAN = '# Plan\n\n### Task Group 1: Parser\n**Dependencies:** none\n**Files to Modify:** src/parser.js\n\n- [ ] 1.1 Test it\n- [ ] 1.2 Write it\n\n'
  + '### Task Group 2: Writer\n**Dependencies:** none\n**Files to Modify:** src/writer.js\n\n- [ ] 2.1 Test it\n';

const GUIDE = '# Own plan\n\n## `plan`\n\nWrite the plan.\n\n## `wrap-up`\n\nClose.\n';

const definition = ({ artifact = FIXED, plan = '"${plan.artifacts.plan}"', inputs = '' } = {}) => `name: own-plan
version: 1
${inputs}
auto_continue: [build-approval]
nodes:
  plan:
    uses: direct:plan
    needs: []
    outputs:
      artifacts:
        plan: ${artifact}
  build:
    uses: skill:implementation-plan-executor
    needs: [plan]
${plan === null ? '' : `    with:\n      plan: ${plan}\n`}    outputs:
      artifacts:
        work_log: implementation/work-log.md
  build-approval:
    type: gate
    needs: [build]
    ask: "Implementation complete. Continue?"
    options:
      continue-past-build: continue
      stop-here: stop
  wrap-up:
    uses: direct:wrap-up
    needs: [build-approval]
`;

/** A run of `options`' definition whose build step was started by its brief: `{run, brief}`. */
function started(t, options, { inputs = null, make = scratch } = {}) {
  const run = make(t);
  const file = path.join(run.root, 'own-plan.yml');
  fs.writeFileSync(file, definition(options));
  fs.writeFileSync(path.join(run.root, 'own-plan.md'), GUIDE);
  const { patch } = freezePatch({ definition: file, inputs });
  const frozen = verb(['write-state', `--state=${run.state}`, '--host=claude'], patch, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(frozen.code, 0, frozen.stderr);
  write(run, { nodes: { plan: { status: 'running' } } });
  write(run, { nodes: { plan: { status: 'completed' } }, node_summaries: { plan: { headline: 'The plan is written' } } });
  const brief = verb(['node-brief', `--state=${run.state}`, '--node=build']);
  assert.equal(brief.code, 0, brief.stderr);
  assert.equal(readState(run).workflow.nodes.build.status, 'running');
  return { run, brief };
}

const recorded = run => readState(run).orchestrator.options.plan_path;
const step = run => {
  const result = verb(['runner-step', `--state=${run.state}`, '--node=build', RUNNER]);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
};
const place = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

for (const [label, options] of [
  ['the fixed path', {}],
  ['no plan', { plan: null }],
  ['an input nobody set', { plan: '"${inputs.plan_file}"', inputs: 'inputs:\n  plan_file: {type: string, required: false}\n' }],
]) {
  test(`plan-path: a step whose input is ${label} records nothing, and runner-step prints what it always did`, t => {
    const { run, brief } = started(t, options);
    assert.doesNotMatch(brief.stderr, /plan-path/);
    assert.equal(recorded(run), undefined);
    assert.deepEqual(step(run), { next: 'dispatch', resume: 'fresh' });
    write(run, { orchestrator: { options: { delegation: { mode: 'inline', reason: 'No agent tool' } } } });
    assert.deepEqual(step(run), { next: 'inline', reason: 'No agent tool' });
  });
}

for (const [label, options, inputs, expected] of [
  ['an artifact of the run', { artifact: 'planning/own-plan.md' }, null, 'planning/own-plan.md'],
  ['a file elsewhere in the project', { plan: 'docs/plans/own.md' }, null, '../../../../docs/plans/own.md'],
  ['an input', { plan: '"${inputs.plan_file}"', inputs: 'inputs:\n  plan_file: {type: string, required: false}\n' }, { plan_file: 'docs/plans/own.md' }, '../../../../docs/plans/own.md'],
]) {
  test(`plan-path: ${label} is recorded at the brief and read by the loop, the dashboard and the gate`, t => {
    const { run } = started(t, options, { inputs });
    assert.equal(recorded(run), expected);
    assert.deepEqual(step(run), { next: 'dispatch', resume: 'fresh', plan: expected });

    const plan = path.resolve(run.dir, expected);
    const log = path.join(run.dir, 'implementation/work-log.md');
    const entry = path.join(run.dir, 'implementation/.work-log-entry.md');
    place(plan, PLAN);
    place(log, '# Work Log\n');
    const wave = verb(['wave-start', `--plan=${plan}`, '--wave=1', '--groups=1,2', `--state=${run.state}`]);
    assert.equal(wave.code, 0, wave.stderr);
    assert.equal(JSON.parse(wave.stdout).reprojected, true, 'the run\'s state is found');
    assert.match(fs.readFileSync(log, 'utf8'), /Wave 1 Started: Groups 1, 2/);

    place(entry, '**Tests**: 2 passed\n');
    const done = verb(['group-done', `--plan=${plan}`, '--groups=1', `--entry-file=${entry}`, `--state=${run.state}`]);
    assert.equal(done.code, 0, done.stderr);
    assert.match(fs.readFileSync(log, 'utf8'), /Group 1 Complete \(wave 1\)/);
    assert.match(fs.readFileSync(plan, 'utf8'), /- \[x\] 1\.2/);
    const files = fs.readdirSync(path.dirname(plan));
    assert.ok(!files.includes('work-log.md'), 'nothing is written beside the plan');
    const phase = readDashboard(run).phases.find(each => each.id === 'build');
    assert.deepEqual([phase.progress.groups_done, phase.progress.groups_total], [1, 2]);

    const sync = verb(['sync-plan', `--plan=${plan}`, `--state=${run.state}`]);
    assert.equal(sync.code, 0, sync.stderr);

    // The gate reads the same plan: a step left keeps it from passing by itself, by its count.
    write(run, { nodes: { build: { status: 'completed' } }, node_summaries: { build: { headline: 'One group landed', summary: 'One of two groups landed.' } } });
    const gate = verb(['node-brief', `--state=${run.state}`, '--node=build-approval']);
    assert.match(gate.stdout, /the implementation plan has a step not done/);
  });
}

test('plan-path: an entry file beside a plan elsewhere is refused once the call names the run', t => {
  const { run } = started(t, { plan: 'docs/own.md' });
  const plan = path.join(run.root, 'docs/own.md');
  place(plan, PLAN);
  place(path.join(run.root, 'docs/.work-log-entry.md'), 'x\n');
  const result = verb(['group-done', `--plan=${plan}`, '--groups=1', `--entry-file=${path.join(run.root, 'docs/.work-log-entry.md')}`, `--state=${run.state}`]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /in the run's implementation folder/);
});

for (const [label, plan] of [['outside the project', '../elsewhere/plan.md'], ['that is no text', '[docs/a.md]']]) {
  test(`plan-path: a path ${label} is one warning, and the fixed path stands`, t => {
    const { run, brief } = started(t, { plan });
    assert.match(brief.stderr, /^warning: node-brief-plan-path: .+ the plan stays implementation\/implementation-plan\.md$/m);
    assert.equal(recorded(run), undefined);
  });
}

test('plan-path: a later start on the fixed path replaces an earlier recorded one', t => {
  const run = scratch(t);
  const file = path.join(run.root, 'own-plan.yml');
  fs.writeFileSync(file, definition());
  fs.writeFileSync(path.join(run.root, 'own-plan.md'), GUIDE);
  const { patch } = freezePatch({ definition: file });
  assert.equal(verb(['write-state', `--state=${run.state}`, '--host=claude'], patch).code, 0);
  write(run, { nodes: { plan: { status: 'running' } } });
  write(run, { nodes: { plan: { status: 'completed' } }, node_summaries: { plan: { headline: 'Planned' } }, orchestrator: { options: { plan_path: 'planning/old.md' } } });
  assert.equal(verb(['node-brief', `--state=${run.state}`, '--node=build']).code, 0);
  assert.equal(recorded(run), FIXED);
  assert.deepEqual(step(run), { next: 'dispatch', resume: 'fresh' });
});

test('plan-path: the review brief lists the recorded plan and its groups, and names it when it is gone', t => {
  const { run } = started(t, { artifact: 'planning/own-plan.md' }, { make: gitScratch });
  const brief = () => {
    const result = verb(['review-brief', `--state=${run.state}`]);
    assert.equal(result.code, 0, result.stderr);
    return { ...JSON.parse(fs.readFileSync(result.stdout.trim(), 'utf8')), stderr: result.stderr };
  };
  place(path.join(run.dir, FIXED), PLAN);
  const gone = brief();
  assert.match(gone.stderr, /review-brief-plan: planning\/own-plan\.md is not in the run/);
  assert.equal(gone.plan, null);
  assert.ok(!Object.hasOwn(gone.documents, 'plan'), 'the fixed path never stands in for a recorded one');
  place(path.join(run.dir, 'planning/own-plan.md'), PLAN.replace('- [ ] 2.1', '- [x] 2.1'));
  const built = brief();
  assert.equal(built.documents.plan, 'planning/own-plan.md');
  assert.deepEqual(built.plan, { path: 'planning/own-plan.md', groups: 2, done: 1 });
});

test('plan-path: the hand-off passes the plan on, and the runner uses it in both verbs', () => {
  const flat = file => fs.readFileSync(path.join(ROOT, 'plugins/maister', file), 'utf8').replace(/\s+/g, ' ');
  const skill = flat('skills/implementation-plan-executor/SKILL.md');
  assert.ok(skill.includes('each only when it printed one, `plan_path` (its `plan`) and `closing_suite`, copied whole'));
  const runner = flat('agents/implementation-runner.md');
  assert.ok(runner.includes('`wave-start --plan=<plan> --wave=<K> --groups=<A>,<B>`, adding `--state=<state>` when your prompt carries `plan_path`'));
  assert.ok(!runner.includes('--plan=<task_path>/implementation/implementation-plan.md'));
});
