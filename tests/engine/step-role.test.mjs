import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, freezePatch, readDashboard, readState, scratch, verb, write } from '../helpers.mjs';
import { executorNodeOf, verifierNodeOf } from '../../plugins/maister/skills/workflow-engine/scripts/lib/dashboard.mjs';
import { readDefinition } from '../../plugins/maister/skills/workflow-engine/scripts/lib/definition.mjs';

// A step's declared `role`: what lets a step that builds or verifies without
// the built-in skills hold the task groups, the plan's progress and the
// requirement results. A step that declares none has the role its skill implies.

const PLAN = '# Plan\n\n### Task Group 1: Parser\n**Dependencies:** none\n\n- [ ] 1.1 Test it\n- [ ] 1.2 Write it\n\n'
  + '### Task Group 2: Writer\n**Dependencies:** none\n\n- [ ] 2.1 Test it\n';
const GUIDE = `# Own steps\n${['plan', 'build', 'check'].map(name => `\n## \`${name}\`\n\nDo it.\n`).join('')}`;

const HEAD = 'name: own-steps\nversion: 1\nnodes:\n  plan:\n    uses: direct:plan\n    needs: []\n';
const step = (id, needs, { uses = `direct:${id}`, role = null, extra = '' } = {}) => `  ${id}:\n    uses: ${uses}\n    needs: [${needs}]\n${role === null ? '' : `    role: ${role}\n`}${extra}`;
const gate = (needs, extra = '') => `  approval:\n    type: gate\n    needs: [${needs}]\n    ask: "Continue?"\n${extra}    options:\n      go-on: continue\n      stop-here: stop\n`;
const WITH_PLAN = '    with:\n      plan: docs/own.md\n';

/** `text` and `overlay` as files of a scratch project. */
function files(t, text, overlay = null) {
  const run = scratch(t);
  run.definition = path.join(run.root, 'own-steps.yml');
  run.overlays = [];
  fs.writeFileSync(run.definition, text);
  fs.writeFileSync(path.join(run.root, 'own-steps.md'), GUIDE);
  if (overlay !== null) {
    run.overlays.push(path.join(run.root, 'own-steps.overlay.yml'));
    fs.writeFileSync(run.overlays[0], overlay);
    fs.writeFileSync(path.join(run.root, 'own-steps.overlay.md'), GUIDE);
  }
  return run;
}

/** A run of `text` whose plan step has ended. */
function frozen(t, text, overlay = null) {
  const run = files(t, text, overlay);
  const { patch } = freezePatch({ definition: run.definition, overlays: run.overlays });
  const result = verb(['write-state', `--state=${run.state}`, '--host=claude'], patch, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(result.code, 0, result.stderr);
  write(run, { nodes: { plan: { status: 'running' } } });
  write(run, { nodes: { plan: { status: 'completed' } }, node_summaries: { plan: { headline: 'Planned' } } });
  return run;
}

const place = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

/** `build` started by its brief, and group 1 of `docs/own.md` recorded done. */
function built(run) {
  const brief = verb(['node-brief', `--state=${run.state}`, '--node=build']);
  assert.equal(brief.code, 0, brief.stderr);
  const plan = path.join(run.root, 'docs/own.md');
  const entry = path.join(run.dir, 'implementation/.work-log-entry.md');
  place(plan, PLAN);
  place(path.join(run.dir, 'implementation/work-log.md'), '# Work Log\n');
  place(path.join(run.dir, 'implementation/group-reports/group-1.md'), '### Standards Applied\n\nNone\n');
  place(entry, '**Tests**: 2 passed\n');
  const wave = verb(['wave-start', `--plan=${plan}`, '--wave=1', '--groups=1', `--state=${run.state}`]);
  assert.equal(wave.code, 0, wave.stderr);
  const done = verb(['group-done', `--plan=${plan}`, '--groups=1', `--entry-file=${entry}`, `--state=${run.state}`]);
  assert.equal(done.code, 0, done.stderr);
  return done;
}

/** One review cycle's findings merged into the run. */
function merged(run) {
  const put = (name, value) => place(path.join(run.dir, 'verification', name), JSON.stringify(value));
  put('review-brief-1.json', { cycle: 1, mode: 'full', fix: null, recheck: null });
  put('spec-findings.json', { reviewer: 'spec', cycle: 1, mode: 'full', findings: [], requirements: [{ id: 'R1', text: 'List the reports', result: 'met' }] });
  const result = verb(['findings-merge', `--state=${run.state}`]);
  assert.equal(result.code, 0, result.stderr);
  return result;
}

const summary = (run, node) => readState(run).node_summaries?.[node];
const phase = (run, id) => readDashboard(run).phases.find(each => each.id === id);

function assertBuilt(run) {
  const done = built(run);
  assert.doesNotMatch(done.stderr, /standards-unrecorded/);
  assert.equal(readState(run).orchestrator.options.plan_path, '../../../../docs/own.md');
  assert.deepEqual(summary(run, 'build').task_groups, [{ group: 1, wave: 1, standards_applied: [] }]);
  assert.ok(summary(run, 'build').artifacts.some(each => each.path === 'implementation/group-reports/group-1.md'));
  assert.deepEqual([phase(run, 'build').progress.groups_done, phase(run, 'build').progress.groups_total], [1, 2]);
}

test('step-role: a direct step with role implement has its plan recorded, its task groups and its progress', t => {
  assertBuilt(frozen(t, HEAD + step('build', 'plan', { role: 'implement', extra: WITH_PLAN })));
});

test('step-role: the same step with no role records none of them', t => {
  const run = frozen(t, HEAD + step('build', 'plan', { extra: WITH_PLAN }));
  const done = built(run);
  assert.match(done.stderr, /standards-unrecorded/);
  assert.equal(readState(run).orchestrator.options?.plan_path, undefined);
  assert.equal(summary(run, 'build')?.task_groups, undefined);
  assert.equal(phase(run, 'build').progress, undefined);
});

test('step-role: a direct step with role verify records the requirement results', t => {
  const text = role => HEAD + step('check', 'plan', { role });
  const run = frozen(t, text('verify'));
  assert.equal(merged(run).stderr, '');
  assert.deepEqual(summary(run, 'check').requirement_results, [{ id: 'R1', text: 'List the reports', result: 'met' }]);

  const without = frozen(t, text(null));
  assert.equal(merged(without).stderr, 'warning: requirement-results-unrecorded: the run names no step that runs the verification, so its requirement results are not recorded\n');
  assert.equal(summary(without, 'check')?.requirement_results, undefined);
});

test('step-role: a step an overlay adds holds the role it declares', t => {
  const added = (id, role, extra = '') => `extends: own-steps\nversion: 1\nadd:\n${step(id, 'plan', { role, extra })}`;
  assertBuilt(frozen(t, HEAD, added('build', 'implement', WITH_PLAN)));
  const run = frozen(t, HEAD, added('check', 'verify'));
  merged(run);
  assert.equal(summary(run, 'check').requirement_results.length, 1);
});

test('step-role: the checkpoint after a role verify step recommends no way on until the suite run is recorded', t => {
  const run = frozen(t, HEAD + step('check', 'plan', { role: 'verify' }) + gate('check'));
  write(run, { nodes: { check: { status: 'running' } } });
  write(run, { nodes: { check: { status: 'completed' } }, node_summaries: { check: { headline: 'Checked', summary: 'Checked it.' } } });
  const goOn = () => {
    const result = verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--json']);
    assert.equal(result.code, 0, result.stderr);
    return JSON.parse(result.stdout).options.find(option => option.id === 'go-on');
  };
  assert.equal(goOn().recommended, false);
  assert.match(goOn().description, /Not recommended: Whether the full test suite ran in verification is not recorded/);
  write(run, { verification_context: { node: 'check', suite_run: 'not_run' } });
  assert.equal(goOn().recommended, false);
  write(run, { verification_context: { node: 'check', suite_run: 'passed' } });
  assert.equal(goOn().recommended, true);
});

test('step-role: a checkpoint does not continue by itself past a role implement step whose plan has a step left', t => {
  const run = frozen(t, HEAD.replace('nodes:', 'auto_continue: [approval]\nnodes:') + step('build', 'plan', { role: 'implement', extra: WITH_PLAN }) + gate('build'));
  built(run);
  write(run, { nodes: { build: { status: 'completed' } }, node_summaries: { build: { headline: 'One group landed', summary: 'One of two groups landed.' } } });
  assert.match(verb(['node-brief', `--state=${run.state}`, '--node=approval']).stdout, /the implementation plan has a step not done/);
});

const EXECUTOR = { uses: 'skill:implementation-plan-executor' };
const VERIFIER = { uses: 'skill:implementation-verifier' };
for (const [label, nodes, at, message] of [
  ['an unknown role', step('build', 'plan', { role: 'implment' }), 'build', /role is one of implement, verify; .*implment.* is not — did you mean "implement"\?/],
  ['a role that is no text', step('build', 'plan', { role: '[verify]' }), 'build', /role is one of implement, verify/],
  ['a role on a checkpoint', step('build', 'plan') + gate('build', '    role: verify\n'), 'approval', /a gate runs nothing and may not carry a role/],
  ['a role on a step that runs a workflow', step('build', 'plan', { uses: 'workflow:builtin:research', role: 'implement' }), 'build', /a step with a workflow: target works in a run of its own/],
  ['a role on a step with a directory', step('build', 'plan', { role: 'implement', extra: '    dir: member\n' }), 'build', /a step with dir: works in a run of its own/],
  ['a role the skill contradicts', step('build', 'plan', { ...EXECUTOR, role: 'verify' }), 'build', /skill:implementation-plan-executor has the role "implement", never "verify"/],
  ['a role another step declares', step('build', 'plan', { role: 'implement' }) + step('more', 'build', { role: 'implement' }), 'more', /the role "implement" already belongs to "build", which declares it; a workflow has one step per role/],
  ['a role another step has through its skill', step('check', 'plan', { role: 'verify' }) + step('reviews', 'check', VERIFIER), 'check', /the role "verify" already belongs to "reviews", which runs skill:implementation-verifier/],
]) {
  test(`step-role: ${label} is refused, once and at the step`, t => {
    const run = files(t, HEAD + nodes);
    const result = verb(['resolve', `--definition=${run.definition}`]);
    assert.notEqual(result.code, 0);
    const output = `${result.stdout}${result.stderr}`;
    assert.match(output.replaceAll('\\"', '"'), message);
    const report = JSON.parse(verb(['validate', `--definition=${run.definition}`]).stdout);
    assert.deepEqual(report.errors.filter(each => each.path === `nodes.${at}.role`).length, 1, JSON.stringify(report.errors));
    assert.ok(!report.errors.some(each => /\.role$/.test(each.path) && each.path !== `nodes.${at}.role`));
  });
}

test('step-role: a role is not tuned, and the graph hash moves only where one is written', t => {
  const tuned = files(t, HEAD + step('build', 'plan'), 'extends: own-steps\nversion: 1\ntune:\n  build:\n    role: implement\n');
  const refused = verb(['resolve', `--definition=${tuned.definition}`, `--overlay=${tuned.overlays[0]}`]);
  assert.notEqual(refused.code, 0);
  assert.match(`${refused.stdout}${refused.stderr}`, /may be tuned/);
  const hash = text => freezePatch({ definition: files(t, text).definition }).graph.graph_hash;
  assert.notEqual(hash(HEAD + step('build', 'plan', { role: 'implement' })), hash(HEAD + step('build', 'plan')));
});

test('step-role: two steps on one skill that declare no role validate as before, and the first is read', t => {
  const run = files(t, HEAD + step('build', 'plan', EXECUTOR) + step('more', 'build', EXECUTOR));
  assert.equal(verb(['validate', `--definition=${run.definition}`]).code, 0);
  assert.equal(executorNodeOf(readDefinition(run.definition).doc), 'build');
});

for (const [workflow, executor, verifier] of [
  ['development', 'implementation', 'verification'], ['performance', 'implementation', 'verification'],
  ['migration', 'execution', 'verification'], ['research', null, null], ['product-design', null, null], ['mockup-studio', null, null],
]) {
  test(`step-role: ${workflow} declares no role, and its steps are found by their skills`, () => {
    const { doc } = readDefinition(path.join(ENGINE_DIR, `workflows/${workflow}.yml`));
    assert.ok(Object.values(doc.nodes).every(node => node.role === undefined));
    assert.deepEqual([executorNodeOf(doc), verifierNodeOf(doc)], [executor, verifier]);
  });
}
