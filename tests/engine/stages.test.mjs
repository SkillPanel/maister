// Stages: a definition declares them, a run sends a stage map under
// `orchestrator.options.stages`, the freeze checks it and records the
// resolution under `workflow.stages`, a stage's `with:` reaches its child run,
// and an engine-decided stage is read by a guard as `${stages.<name>.on}`.
// The fixtures in `fixtures/stages/` are copied into the project's own
// workflow home, where the child workflow resolves.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { FIXTURES, SAMPLE, freezePatch, readState, scratch, sibling, verb, write } from '../helpers.mjs';

const AUTHORED = path.join(FIXTURES, 'stages');

/** A scratch run whose project's workflow home holds the stage fixtures, edited by `edit` when given. */
function project(t, { edit = null } = {}) {
  const run = scratch(t, { type: 'staged' });
  const home = path.join(run.root, '.maister', 'workflows');
  fs.cpSync(AUTHORED, home, { recursive: true });
  if (edit) {
    const file = path.join(home, 'staged.yml');
    fs.writeFileSync(file, edit(fs.readFileSync(file, 'utf8')));
  }
  return { run, home, definition: path.join(home, 'staged.yml'), overlay: path.join(home, 'security.overlay.yml') };
}

/** The freeze patch for `staged`, with the run's inputs and its stage map. */
function patchOf(where, { depth = null, stages = undefined, overlays = [] } = {}) {
  const inputs = { topic: 'the store', ...(depth === null ? {} : { depth }) };
  return freezePatch({
    definition: where.definition,
    overlays,
    inputs,
    orchestrator: stages === undefined ? {} : { options: { stages } },
  }).patch;
}

/** Freeze and return the recorded `workflow.stages`. */
function frozen(t, options = {}) {
  const where = project(t);
  const result = verb(['write-state', `--state=${where.run.state}`], patchOf(where, options));
  assert.equal(result.code, 0, result.stderr);
  return { stages: readState(where.run).workflow.stages, ...where };
}

/** Send a freeze expected to be refused with `code`; nothing is written. */
function refused(t, code, options = {}, where = project(t)) {
  const result = verb(['write-state', `--state=${where.run.state}`], patchOf(where, options));
  assert.equal(result.code, 1, `expected ${code}, got exit ${result.code}: ${result.stderr}`);
  assert.match(result.stderr, new RegExp(`^${code}: `));
  assert.match(result.stderr, /Nothing was written/);
  assert.equal(fs.existsSync(where.run.state), false, 'a refused freeze leaves no state file');
  return result;
}

function validate(definition, overlays = []) {
  const result = verb(['validate', `--definition=${definition}`, ...overlays.map(overlay => `--overlay=${overlay}`)]);
  return JSON.parse(result.stdout);
}

/** An overlay written beside the fixtures, with its prose companion. */
function overlayFile(where, name, lines, prose = '') {
  const file = path.join(where.home, `${name}.overlay.yml`);
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
  fs.writeFileSync(path.join(where.home, `${name}.overlay.md`), `# ${name} overlay — node prose\n${prose}`);
  return file;
}

// ---------------------------------------------------------------------------
// resolution
// ---------------------------------------------------------------------------

test('with no stage map each stage records its definition default, and an engine stage is settled on or off', t => {
  const { stages } = frozen(t);
  assert.deepEqual(stages, {
    research: { value: 'auto', source: 'definition', decided_by: 'triage' },
    light_design: { value: 'auto', source: 'definition', decided_by: 'triage' },
    product_design: { value: 'auto', source: 'definition', decided_by: 'triage' },
    checks: { value: 'skip', source: 'definition', decided_by: 'engine', on: false },
  });
});

test('resolution order: the definition default, then the preset default, then the map; auto is left to the deciding node', t => {
  assert.deepEqual(frozen(t, { depth: 'quick' }).stages.research, { value: 'skip', source: 'preset', decided_by: 'triage' });
  assert.deepEqual(frozen(t, { depth: 'full' }).stages.research, { value: 'required', source: 'preset', decided_by: 'triage' });
  assert.deepEqual(frozen(t, { depth: 'quick', stages: { research: 'required' } }).stages.research,
    { value: 'required', source: 'input', decided_by: 'triage' }, 'the map overrides a preset default');
  assert.deepEqual(frozen(t, { depth: 'full', stages: { research: { value: 'auto' } } }).stages.research,
    { value: 'required', source: 'preset', decided_by: 'triage' }, 'an auto in the map changes nothing');
  assert.deepEqual(frozen(t, { stages: { light_design: 'skip' } }).stages.light_design,
    { value: 'skip', source: 'input', decided_by: 'triage' });
  assert.deepEqual(frozen(t, { stages: { checks: 'required' } }).stages.checks,
    { value: 'required', source: 'input', decided_by: 'engine', on: true });
});

test('a preset that fixes a stage to skip refuses required, and takes a stage already done as provided', t => {
  assert.deepEqual(frozen(t, { depth: 'scope' }).stages.research, { value: 'skip', source: 'preset', decided_by: 'triage' });
  const result = refused(t, 'state-freeze-stage-conflict', { depth: 'scope', stages: { research: 'required' } });
  assert.match(result.stderr, /depth scope fixes it to skip/);
  assert.deepEqual(frozen(t, { depth: 'scope', stages: { research: { value: 'provided', from: 'packs/research-report.md' } } }).stages.research,
    { value: 'provided', source: 'input', decided_by: 'triage', from: 'packs/research-report.md' });
});

test('a patch that sends workflow.stages has it replaced by the resolution', t => {
  const where = project(t);
  const patch = patchOf(where, { stages: { research: 'skip' } });
  patch.workflow.stages = { research: { value: 'required', source: 'input' } };
  const result = verb(['write-state', `--state=${where.run.state}`], patch);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stderr, /ignored the supplied workflow\.stages/);
  assert.equal(readState(where.run).workflow.stages.research.value, 'skip');
});

test('a workflow that declares no stages records none, and a run that sends no map is never refused', t => {
  const run = scratch(t, { type: 'sample' });
  const result = verb(['write-state', `--state=${run.state}`], freezePatch({ definition: SAMPLE }).patch);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(readState(run).workflow.stages, undefined);
});

// ---------------------------------------------------------------------------
// refusals
// ---------------------------------------------------------------------------

test('freeze refusals: a map for a workflow without stages, an unknown stage, a value the stage does not take', t => {
  const run = scratch(t, { type: 'sample' });
  const patch = freezePatch({ definition: SAMPLE, orchestrator: { options: { stages: { research: 'skip' } } } }).patch;
  const undeclared = verb(['write-state', `--state=${run.state}`], patch);
  assert.equal(undeclared.code, 1);
  assert.match(undeclared.stderr, /^state-freeze-stages-undeclared: /);
  assert.equal(fs.existsSync(run.state), false);

  assert.match(refused(t, 'state-freeze-stage-unknown', { stages: { reserch: 'skip' } }).stderr, /reserch/);
  refused(t, 'state-freeze-stage-value', { stages: { research: 'maybe' } });
  refused(t, 'state-freeze-stage-value', { stages: { research: 'provided' } });
  refused(t, 'state-freeze-stage-value', { stages: { research: { value: 'skip', from: 'x.md' } } });
  refused(t, 'state-freeze-stage-value', { stages: { light_design: { value: 'provided', from: 'x.md' } } });
  refused(t, 'state-freeze-stage-value', { stages: { light_design: { value: 'required', with: { first_look: 'wide' } } } });
  refused(t, 'state-freeze-stage-value', { stages: { research: { value: 'skip', note: 'x' } } });
  refused(t, 'state-freeze-stage-value', { stages: ['research'] });
});

test('freeze refusals: two exclusive stages both required', t => {
  const result = refused(t, 'state-freeze-stage-conflict', { stages: { product_design: 'required', light_design: 'required' } });
  assert.match(result.stderr, /exclude each other/);
});

test('freeze refusals: a stage option the sub-run node already binds, or one the child does not declare', t => {
  const bound = refused(t, 'state-freeze-stage-option-bound', { stages: { product_design: { value: 'required', with: { subject: 'other' } } } });
  assert.match(bound.stderr, /design's own with: already binds/);
  const unknown = refused(t, 'state-freeze-stage-option-unknown', { stages: { product_design: { value: 'required', with: { depth: 'deep' } } } });
  assert.match(unknown.stderr, /staged-child does not declare/);
});

test('a stage values list narrows what a run may send', t => {
  const where = project(t, { edit: text => text.replace('    decided_by: engine\n    default: skip', '    decided_by: engine\n    default: skip\n    values: [skip]') });
  refused(t, 'state-freeze-stage-value', { stages: { checks: 'required' } }, where);
});

// ---------------------------------------------------------------------------
// the sub-run pass-through
// ---------------------------------------------------------------------------

test('a stage\'s with: reaches the child run beside the node\'s own binding', t => {
  const { run } = frozen(t, { stages: { product_design: { value: 'required', with: { first_look: 'wide' } } } });
  assert.deepEqual(readState(run).workflow.stages.product_design,
    { value: 'required', source: 'input', decided_by: 'triage', node: 'design', with: { first_look: 'wide' } });
  write(run, {
    nodes: { triage: { status: 'completed', values: { research: false } } },
    node_summaries: { triage: { summary: 'Triaged.' } },
  });
  const started = verb(['subrun-handoff', `--state=${run.state}`, '--node=design']);
  assert.equal(started.code, 0, started.stdout + started.stderr);
  const [, , type, name] = readState(run).workflow.nodes.design.values.task_path.split('/');
  const child = readState(sibling(run, { type, name }));
  assert.deepEqual(child.orchestrator.options.inputs, { subject: 'the store', first_look: 'wide', embedded: true });
});

// ---------------------------------------------------------------------------
// the guard form, the decision shape
// ---------------------------------------------------------------------------

test('${stages.<name>.on} reads the engine\'s settlement of the stage', t => {
  for (const [stages, now] of [[undefined, 'false'], [{ checks: 'required' }, 'true']]) {
    const { run } = frozen(t, { stages });
    const brief = verb(['node-brief', `--state=${run.state}`, '--node=check']);
    assert.equal(brief.code, 0, brief.stderr);
    assert.match(brief.stdout, new RegExp(`^when: \\$\\{stages\\.checks\\.on\\} — now ${now}$`, 'm'));
  }
});

test('the guard form is refused on a stage a node decides, and on a stage not declared', t => {
  const where = project(t, { edit: text => text.replace('when: "${stages.checks.on}"', 'when: "${stages.research.on} || ${stages.nothing.on}"') });
  const messages = validate(where.definition).errors.map(error => error.message);
  assert.ok(messages.some(message => /reads the stage "research", which triage decides/.test(message)), messages.join('\n'));
  assert.ok(messages.some(message => /names the stage "nothing", which is not declared/.test(message)), messages.join('\n'));
});

test('a stage decision recorded by the deciding node, question_id stage:<name>, passes the decision checks', t => {
  const { run } = frozen(t, { stages: { research: 'skip' } });
  const result = verb(['write-state', `--state=${run.state}`], {
    nodes: { triage: { status: 'completed', values: { research: false } } },
    node_summaries: { triage: { summary: 'Research skipped by the outcome.', decisions: [
      { question_id: 'stage:research', decision: 'Research: skipped by the outcome', rationale: 'set on the outcome\'s stages', by: 'operator' },
    ] } },
  });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(readState(run).node_summaries.triage.decisions[0].question_id, 'stage:research');
});

// ---------------------------------------------------------------------------
// overlays and the definition's own checks
// ---------------------------------------------------------------------------

test('an overlay adds an engine-decided stage: recorded with source overlay, on unless a run skips it', t => {
  const where = project(t);
  assert.equal(validate(where.definition, [where.overlay]).ok, true);
  const freezeWith = (stages) => {
    const run = sibling(where.run, { type: 'staged', name: `2026-01-05-${stages ? 'skipped' : 'kept'}` });
    const result = verb(['write-state', `--state=${run.state}`], patchOf(where, { overlays: [where.overlay], stages }));
    assert.equal(result.code, 0, result.stderr);
    return readState(run).workflow.stages.security;
  };
  assert.deepEqual(freezeWith(undefined), { value: 'required', source: 'overlay', decided_by: 'engine', on: true });
  assert.deepEqual(freezeWith({ security: 'skip' }), { value: 'skip', source: 'input', decided_by: 'engine', on: false });
});

test('an overlay may replace or remove a stage, and disabling a node a stage names is refused', t => {
  const where = project(t);
  const disabling = overlayFile(where, 'trim', ['extends: staged', 'version: 1', 'disable: [sketch]']);
  const messages = validate(where.definition, [disabling]).errors.map(error => error.message);
  assert.ok(messages.some(message => /light_design names "sketch", which .*trim\.overlay\.yml disables; drop the stage/.test(message)), messages.join('\n'));

  const dropping = overlayFile(where, 'drop', ['extends: staged', 'version: 1', 'disable: [sketch]', 'stages:', '  light_design: null', '  product_design: {nodes: [design], decided_by: triage}']);
  assert.equal(validate(where.definition, [dropping]).ok, true);
});

test('a stage declaration is checked: its keys, its nodes, its decider, its preset input and an engine default', t => {
  const where = project(t, {
    edit: text => text.replace('stages:\n', [
      'stages:',
      '  broken:',
      '    nodes: [nowhere]',
      '    decided_by: nobody',
      '    colour: red',
      '    exclusive: [ghost]',
      '    preset: {input: topic_kind, fixed: {x: auto}}',
      '  engine_bare: {nodes: [wrap], decided_by: engine}',
      '  values: {nodes: [wrap], decided_by: triage}',
      '',
    ].join('\n')),
  });
  const messages = validate(where.definition).errors.map(error => error.message).join('\n');
  for (const expected of [
    /"colour" is not a stage key/, /broken names "nowhere", which no node declares/, /broken is decided by "nobody"/,
    /exclusive names "ghost"/, /preset fixed maps an input value to one of required, skip/, /reads "topic_kind", which is not a declared string input/,
    /a stage the engine decides declares default: required or default: skip/, /the stage name "values" is outside the closed set/,
  ]) assert.match(messages, expected);
});

test('the stage keys are a definition and an overlay key, and stay out of the graph hash', t => {
  const where = project(t);
  const hashOf = (file) => JSON.parse(verb(['resolve', `--definition=${file}`]).stdout).graph_hash;
  const before = hashOf(where.definition);
  const changed = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'maister-stages-')), 'staged.yml');
  t.after(() => fs.rmSync(path.dirname(changed), { recursive: true, force: true }));
  fs.copyFileSync(path.join(where.home, 'staged.md'), path.join(path.dirname(changed), 'staged.md'));
  fs.writeFileSync(changed, fs.readFileSync(where.definition, 'utf8').replace('    decided_by: engine\n    default: skip', '    decided_by: engine\n    default: required'));
  assert.equal(hashOf(changed), before);
});
