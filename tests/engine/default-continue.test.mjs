import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, freezePatch, readState, scratch, verb, walkTo } from '../helpers.mjs';

// `auto_continue` in a definition: the gates the workflow continues by itself
// when the step they close ended clean, through the same path a project's
// `auto_continue` takes (auto-continue.test.mjs), recorded `by: workflow` with
// the reason as the gate's headline. Where the stretch holds the step that
// runs the implementation plan, a plan with a step unticked or skipped, or no
// plan at all, asks the gate. A project's `ask` asks such a gate every time.

const DEFINITION = path.join(FIXTURES, 'definitions', 'default-continue-workflow.yml');
const LINE = 'Implementation approved: it ended clean';
const DONE_PLAN = '# Implementation plan\n\n### Task Group 1: Parser\n\n- [x] 1.1 Write the parser tests\n- [x] 1.2 Write the parser\n';

function frozen(t, { config = null, orchestrator = {} } = {}) {
  const run = scratch(t, { type: 'default-continue-workflow', name: '2026-01-06-default' });
  if (config !== null) {
    const file = path.join(run.root, '.maister', 'config.yml');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, config);
  }
  const { patch } = freezePatch({ definition: DEFINITION, orchestrator: { ...orchestrator, options: { html_output: false } } });
  const result = verb(['write-state', `--state=${run.state}`], patch, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(result.code, 0, result.stderr);
  return { run, result };
}

const send = (run, patch) => verb(['write-state', `--state=${run.state}`], patch);

/** The plan written as `plan` text, then the build completed with `summary`. */
function built(run, { plan = DONE_PLAN, summary = {} } = {}) {
  walkTo(run, ['build']);
  if (plan !== null) {
    const file = path.join(run.dir, 'implementation', 'implementation-plan.md');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, plan);
  }
  const written = send(run, { nodes: { build: { status: 'completed' } }, node_summaries: { build: { summary: 'Both groups landed; 12 of 12 tests pass.', ...summary } } });
  assert.equal(written.code, 0, written.stderr);
}

function brief(run, node) {
  const result = verb(['node-brief', `--state=${run.state}`, `--node=${node}`]);
  assert.equal(result.code, 0, result.stderr);
  return result.stdout;
}

/** How the `say:` line of a continued gate, and of one asked after all, opens: the text for the person follows on the same line. */
const SAY_TAKEN = 'say: before your next tool call, write this line, copied as printed, as text, never only in your thinking: ';
const SAY_WHY = 'say: before your next tool call, write this line, copied as printed, as text, never only in your thinking: ';

const WORK_LOG = '.maister/tasks/default-continue-workflow/2026-01-06-default/implementation/work-log.md';
const SUITE = WORK_LOG.replace('work-log', 'test-suite-results');
// No checkpoint parts the plan from the build here, so the gate closes both and names the plan too.
const PLAN = WORK_LOG.replace('work-log', 'implementation-plan');

const asked = (out, reason) => out.includes(`${SAY_WHY}The workflow would continue by itself, but ${reason}; the gate is asked as usual.`);

test('the freeze records the default under auto_continue and by_default', t => {
  const { run } = frozen(t);
  assert.deepEqual(readState(run).orchestrator.options.workflow_config, { auto_continue: ['build-approval'], by_default: ['build-approval'] });
});

test('a clean end is continued by: workflow, its reason the headline, and nothing is asked', t => {
  const { run } = frozen(t);
  built(run);
  const out = brief(run, 'build-approval');
  assert.doesNotMatch(out, /^ask it:|^question:/m);
  assert.ok(out.includes([
    "decided: build-approval — continue-past-build, by the workflow's default on a clean end (workflows.default-continue-workflow.ask in the project's config asks it); nothing to ask, nothing to write",
    `${SAY_TAKEN}${LINE}, so you were not asked. Review: ${PLAN}`,
    'next: wrap-up (Wrap up) — run node-brief for it',
  ].join('\n')), out);
  const state = readState(run);
  assert.equal(state.workflow.nodes['build-approval'].status, 'completed');
  assert.equal(state.node_summaries['build-approval'].headline, LINE);
  assert.deepEqual(state.node_summaries['build-approval'].decisions.map(each => [each.option, each.by]), [['continue-past-build', 'workflow']]);
});

/** Write the named files into the run's implementation folder. */
function files(run, names) {
  for (const name of names) {
    const file = path.join(run.dir, 'implementation', name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '# ' + name + '\n');
  }
}

test('a continued gate shows the Review line its question would have carried: what the step declares, or what it registered', t => {
  const { run: declared } = frozen(t);
  files(declared, ['work-log.md', 'test-suite-results.md']);
  built(declared);
  assert.ok(brief(declared, 'build-approval').includes([`${SAY_TAKEN}${LINE}, so you were not asked. Review: ${PLAN}, ${WORK_LOG}`, 'next: '].join('\n')));
  assert.equal(readState(declared).node_summaries['build-approval'].headline, LINE, 'the recorded headline names no file');

  const { run: registered } = frozen(t);
  files(registered, ['work-log.md', 'test-suite-results.md']);
  built(registered, { summary: { artifacts: [{ path: 'implementation/work-log.md', role: 'primary' }, { path: 'implementation/test-suite-results.md', role: 'review' }] } });
  assert.ok(brief(registered, 'build-approval').includes([`${SAY_TAKEN}${LINE}, so you were not asked. Review: ${PLAN}, ${WORK_LOG}, ${SUITE}`, 'next: '].join('\n')));
});

test("a gate the project's config continues shows its Review line too, and write-state --next prints the same lines", t => {
  const { run } = frozen(t, { config: 'workflows:\n  default-continue-workflow:\n    auto_continue: [build-approval]\n' });
  files(run, ['work-log.md']);
  walkTo(run, ['build']);
  fs.writeFileSync(path.join(run.dir, 'implementation', 'implementation-plan.md'), DONE_PLAN);
  const result = verb(['write-state', `--state=${run.state}`, '--next'], { nodes: { build: { status: 'completed' } }, node_summaries: { build: { summary: 'Both groups landed.' } } });
  assert.equal(result.code, 0, result.stderr);
  assert.ok(result.stdout.includes([`${SAY_TAKEN}Implementation approved by the project's config, so you were not asked. Review: ${PLAN}, ${WORK_LOG}`, 'next: '].join('\n')), result.stdout);
});

test('a gate asked after all carries no second Review line above its question', t => {
  const { run } = frozen(t);
  files(run, ['work-log.md']);
  built(run, { plan: DONE_PLAN.replace('- [x] 1.2', '- [ ] 1.2') });
  const out = brief(run, 'build-approval');
  assert.ok(asked(out, 'the implementation plan has a step not done'), out);
  assert.doesNotMatch(out, /^say: .*Review: /m);
});

test('a plan with a step not done, a step skipped, or no plan asks the gate', t => {
  const cases = [
    [DONE_PLAN.replace('- [x] 1.2', '- [ ] 1.2'), 'the implementation plan has a step not done'],
    [DONE_PLAN.replace('- [x] 1.2 Write the parser', '- [~] 1.2 SKIPPED: no harness'), 'the implementation plan has a step skipped'],
    [null, 'the implementation plan could not be read'],
  ];
  for (const [plan, reason] of cases) {
    const { run } = frozen(t);
    built(run, { plan });
    const out = brief(run, 'build-approval');
    assert.ok(asked(out, reason), out);
    assert.equal(readState(run).workflow.nodes['build-approval'].status, 'pending');
  }
});

test('an unticked box in a closing section of the plan is no step left undone, and one among the groups still is', t => {
  const checklist = '\n## Standards Checklist\n\n- [ ] Names are plain\n';
  const { run } = frozen(t);
  built(run, { plan: `${DONE_PLAN}${checklist}` });
  assert.match(brief(run, 'build-approval'), /^decided: build-approval — continue-past-build, /m);
  const { run: left } = frozen(t);
  built(left, { plan: `${DONE_PLAN.replace('- [x] 1.2', '- [ ] 1.2')}${checklist}` });
  assert.ok(asked(brief(left, 'build-approval'), 'the implementation plan has a step not done'));
});

test('an open risk on the implementation asks the gate', t => {
  const { run } = frozen(t);
  built(run, { summary: { risks: [{ risk: 'The flaky upload test failed once.', tag: 'open', change: 'make the upload test deterministic' }] } });
  assert.ok(asked(brief(run, 'build-approval'), 'implementation left a risk open'));
});

test("the project's ask asks the gate every time, and an ask the workflow does not continue is a warning", t => {
  const { run, result } = frozen(t, { config: 'workflows:\n  default-continue-workflow:\n    ask: [build-approval, wrap-approval]\n' });
  assert.deepEqual(result.stderr.split('\n').filter(line => line.startsWith('warning: workflows-config:')), [
    'warning: workflows-config:.maister/config.yml:workflows.default-continue-workflow.ask.1 — default-continue-workflow does not continue wrap-approval by itself, so it is asked already; the entry is ignored',
  ]);
  assert.equal(readState(run).orchestrator.options.workflow_config, undefined);
  built(run);
  const out = brief(run, 'build-approval');
  assert.doesNotMatch(out, /^decided:/m);
  assert.match(out, /^question:/m);
});

test('a gate listed under both auto_continue and ask is asked, with a warning', t => {
  const { run, result } = frozen(t, { config: 'workflows:\n  default-continue-workflow:\n    auto_continue: [build-approval, wrap-approval]\n    ask: [build-approval]\n' });
  assert.ok(result.stderr.includes('warning: workflows-config:.maister/config.yml:workflows.default-continue-workflow.auto_continue — build-approval is listed under both auto_continue and ask; it is asked'), result.stderr);
  assert.deepEqual(readState(run).orchestrator.options.workflow_config, { auto_continue: ['wrap-approval'] });
});

test("a gate the project lists itself is the config's, recorded by: config", t => {
  const { run } = frozen(t, { config: 'workflows:\n  default-continue-workflow:\n    auto_continue: [build-approval]\n' });
  assert.deepEqual(readState(run).orchestrator.options.workflow_config, { auto_continue: ['build-approval'] });
  built(run);
  assert.match(brief(run, 'build-approval'), /^decided: build-approval — continue-past-build, by the project's config/m);
  assert.equal(readState(run).node_summaries['build-approval'].decisions[0].by, 'config');
});

test('a driven run continues the same way and writes no gate request', t => {
  const { run } = frozen(t, { orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } });
  built(run);
  assert.match(brief(run, 'build-approval'), /^decided: build-approval/m);
  assert.equal(readState(run).node_summaries['build-approval'].decisions[0].by, 'workflow');
  assert.equal(fs.existsSync(path.join(run.dir, 'gates', 'build-approval.request.yml')), false);
});

test('once continued, the gate is refused by gate-brief and its decision kept by the writer', t => {
  const { run } = frozen(t);
  built(run);
  brief(run, 'build-approval');
  const refused = verb(['gate-brief', `--state=${run.state}`, '--node=build-approval', '--ask']);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /^gate-brief-already-answered: --node=build-approval was continued by the workflow's default on a clean end: Implementation approved: it ended clean\./);
  const replaced = send(run, { nodes: { 'build-approval': { status: 'completed' } }, node_summaries: { 'build-approval': { decisions: [{ option: 'continue-past-build' }] } } });
  assert.equal(replaced.code, 1);
  assert.match(replaced.stderr, /^state-gate-config-continued: build-approval was continued by the workflow's default on a clean end/);
});

test('only the engine records by: workflow, and only at a gate the default continues', t => {
  const { run } = frozen(t);
  built(run);
  const onStep = send(run, { node_summaries: { build: { decisions: [{ decision: 'Use the old parser', by: 'workflow' }] } } });
  assert.equal(onStep.code, 1);
  assert.match(onStep.stderr, /state-config-decision-invalid[\s\S]*build is not a gate/);
  const asConfig = send(run, {
    nodes: { 'build-approval': { status: 'completed' } },
    node_summaries: { 'build-approval': { decisions: [{ option: 'continue-past-build', by: 'config' }] } },
  });
  assert.equal(asConfig.code, 1);
  assert.match(asConfig.stderr, /state-config-decision-invalid[\s\S]*continued by the workflow's default, not the project's config/);
});

test('a definition whose auto_continue names a step, no node, or a gate twice is refused', t => {
  const dir = path.join(scratch(t, { type: 'default-continue-workflow', name: '2026-01-06-bad' }).root, 'defs');
  fs.mkdirSync(dir, { recursive: true });
  const text = fs.readFileSync(DEFINITION, 'utf8').replace('auto_continue: [build-approval]', 'auto_continue: [build, nonesuch, build-approval, build-approval]');
  fs.writeFileSync(path.join(dir, 'default-continue-workflow.yml'), text);
  fs.copyFileSync(DEFINITION.replace(/\.yml$/, '.md'), path.join(dir, 'default-continue-workflow.md'));
  const result = verb(['validate', `--definition=${path.join(dir, 'default-continue-workflow.yml')}`]);
  assert.equal(result.code, 1);
  const messages = JSON.parse(result.stdout).errors.map(error => `${error.path}: ${error.message}`);
  assert.deepEqual(messages, [
    'auto_continue.0: build is a step, not a gate; only a gate is continued by itself',
    'auto_continue.1: no node nonesuch is declared',
    'auto_continue.3: build-approval is listed twice',
  ]);
});

test('a full suite owed to the project\'s CI is a follow-up, so the gate is still continued', t => {
  const { run } = frozen(t);
  built(run, { summary: { risks: [{ risk: "The full suite was not run locally by the project's rule (.maister/docs/standards/testing.md).", tag: 'followup', change: "the full run in the project's CI on the pushed head" }] } });
  const out = brief(run, 'build-approval');
  assert.doesNotMatch(out, /^ask it:|^question:/m);
  assert.equal(readState(run).node_summaries['build-approval'].headline, LINE);
});

test("development records the full suite owed to the project's CI as a follow-up, every other known open problem as open", () => {
  const text = fs.readFileSync(path.join(FIXTURES, '..', '..', 'plugins', 'maister', 'skills', 'workflow-engine', 'workflows', 'development.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(text, /each line of the closing entry's \*Known open problems\*, tagged `open`/);
  assert.match(text, /The full suite not run locally by the project's rule is the one exception: the project chose to leave it to its CI, so it is a `followup`/);
});

test("development continues its implementation approval by default", () => {
  const text = fs.readFileSync(path.join(FIXTURES, '..', '..', 'plugins', 'maister', 'skills', 'workflow-engine', 'workflows', 'development.yml'), 'utf8');
  assert.match(text, /^auto_continue: \[implementation-approval\]$/m);
});

test('a development run whose implementation ended clean shows the work log and the suite results, then briefs the next question', t => {
  const run = scratch(t);
  const development = path.join(FIXTURES, '..', '..', 'plugins', 'maister', 'skills', 'workflow-engine', 'workflows', 'development.yml');
  const { patch } = freezePatch({ definition: development, inputs: { task_description: 'Add a page' }, orchestrator: { options: { html_output: true } } });
  const freeze = verb(['write-state', `--state=${run.state}`, '--no-open'], patch, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(freeze.code, 0, freeze.stderr);
  // No defect to reproduce: the passing-test step is skipped on the way to the next question.
  walkTo(run, ['gap-analysis']);
  const scoped = send(run, { nodes: { 'gap-analysis': { status: 'completed', values: { has_reproducible_defect: false, mockups_needed: false, risk_level: 'low' } } } });
  assert.equal(scoped.code, 0, scoped.stderr);
  walkTo(run, ['implementation']);
  files(run, ['work-log.md', 'test-suite-results.md']);
  fs.writeFileSync(path.join(run.dir, 'implementation', 'implementation-plan.md'), DONE_PLAN);
  const result = verb(['write-state', `--state=${run.state}`, '--next', '--no-open'], {
    nodes: { implementation: { status: 'completed' } },
    node_summaries: { implementation: {
      headline: 'Both task groups landed; 12 of 12 tests pass',
      summary: 'Both groups landed.',
      artifacts: [{ path: 'implementation/work-log.md', role: 'primary' }, { path: 'implementation/test-suite-results.md', role: 'review' }],
    } },
  });
  assert.equal(result.code, 0, result.stderr);
  const folder = `${path.relative(run.root, run.dir).split(path.sep).join('/')}/implementation`;
  assert.ok(result.stdout.includes([`${SAY_TAKEN}${LINE}, so you were not asked. Review: ${folder}/work-log.md, ${folder}/test-suite-results.md`].join('\n')), result.stdout);
  assert.match(result.stdout, /^next: verification-options \(Choosing the checks\) — its brief follows$/m);
});

// The writer's guard on a decision recorded by the run itself, for a gate with
// several continues and for the gates no list may ever pass by themselves.

const LISTED = [
  'name: listed-workflow',
  'version: 1',
  'driven_auto_continue: [problem-approval]',
  'always_ask: [brief-approval]',
  'nodes:',
  '  problem: {uses: direct:problem, needs: []}',
  '  problem-approval:',
  '    type: gate',
  '    needs: [problem]',
  '    ask: "Which scope should the work take?"',
  '    options:',
  '      start-small: {effect: continue, sets: {wide: false}}',
  '      start-wide: {effect: continue, sets: {wide: true}}',
  '      correct-scope: {effect: revise, reruns: problem}',
  '      stop-here: stop',
  '  alternatives:',
  '    uses: direct:alternatives',
  '    needs: [problem-approval]',
  '    outputs:',
  '      artifacts: {decision_areas: analysis/decision-areas.json}',
  '  direction-approval:',
  '    type: gate',
  '    needs: [alternatives]',
  '    ask: "Which direction should the brief build on?"',
  '    options:',
  '      choose-direction: {effect: continue, marks: direction}',
  '      stop-design: stop',
  '  brief: {uses: direct:brief, needs: [direction-approval]}',
  '  brief-approval:',
  '    type: gate',
  '    needs: [brief]',
  '    ask: "Brief written. Hand it on?"',
  '    options:',
  '      hand-on: continue',
  '      stop-here: stop',
  '',
].join('\n');

function listedRun(t) {
  const run = scratch(t, { type: 'listed-workflow', name: '2026-01-07-listed' });
  const dir = path.join(run.root, 'defs');
  fs.mkdirSync(dir, { recursive: true });
  const definition = path.join(dir, 'listed-workflow.yml');
  fs.writeFileSync(definition, LISTED);
  fs.writeFileSync(path.join(dir, 'listed-workflow.md'), '# Listed workflow — node prose\n\n## `problem`\n\nFrame it.\n\n## `alternatives`\n\nWrite the areas.\n\n## `brief`\n\nWrite it.\n');
  const { patch } = freezePatch({ definition, orchestrator: { driver: { kind: 'dispatch', cwd: '/work' }, options: { html_output: false } } });
  const result = verb(['write-state', `--state=${run.state}`], patch, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(result.code, 0, result.stderr);
  return run;
}

test('the writer accepts any continue of a listed gate with several continues, and no other option', t => {
  const run = listedRun(t);
  walkTo(run, ['problem']);
  assert.equal(send(run, { nodes: { problem: { status: 'completed' } } }).code, 0);
  const revise = send(run, {
    nodes: { 'problem-approval': { status: 'completed' } },
    node_summaries: { 'problem-approval': { decisions: [{ option: 'correct-scope', by: 'workflow' }] } },
  });
  assert.equal(revise.code, 1);
  assert.match(revise.stderr, /state-config-decision-invalid[\s\S]*correct-scope" is not one of problem-approval's continues, start-small, start-wide/);
  const taken = send(run, {
    nodes: { 'problem-approval': { status: 'completed' } },
    node_summaries: { 'problem-approval': { decisions: [{ option: 'start-wide', by: 'workflow' }] } },
  });
  assert.equal(taken.code, 0, taken.stderr);
  assert.deepEqual(readState(run).workflow.nodes['problem-approval'].values, { wide: true });
});

test('a decision by: workflow or by: config on a marking or an always-asked gate is refused', t => {
  const run = listedRun(t);
  const cases = [
    ['direction-approval', 'choose-direction', /direction-approval has a continue that takes a mark, which only a person or a driver gives/],
    ['brief-approval', 'hand-on', /the workflow always asks brief-approval/],
  ];
  for (const [gate, option, why] of cases) {
    for (const by of ['workflow', 'config']) {
      const result = send(run, { node_summaries: { [gate]: { decisions: [{ option, by }] } } });
      assert.equal(result.code, 1, `${gate} ${by}`);
      assert.match(result.stderr, /^state-config-decision-invalid:/, `${gate} ${by}`);
      assert.match(result.stderr, why, `${gate} ${by}`);
    }
  }
});
