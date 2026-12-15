import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, ROOT, freeze, maskRoot, readState, run as runScript, scratch, sibling, verb, write } from '../helpers.mjs';
import { writeMockupInput } from '../mockup-input.mjs';

// The mockup-studio built-in: one node, no gate. Every case goes through engine
// verbs (validate, freeze, node-brief, a completing write, run-complete); no
// test reads the state file by hand to decide an outcome.

const DEFINITION = path.join(ENGINE_DIR, 'workflows/mockup-studio.yml');
const TURN = path.join(ROOT, 'plugins/maister/skills/mockup-studio/scripts/turn.mjs');

const VALUES = {
  version: 'v003',
  against: 'v002',
  screens: 'login,settings',
  changed: 'settings',
  degraded: false,
  notes_count: '2',
  format: 'html',
  fidelity: 'sketch',
};

function frozen(t, inputs) {
  const run = scratch(t, { type: 'mockup-studio' });
  freeze(run, { definition: DEFINITION, inputs });
  return run;
}

test('validate: the definition is clean, with no unread-node and no undecidable-value warning', () => {
  const result = verb(['validate', `--definition=${DEFINITION}`]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.errors, []);
  const codes = (report.warnings ?? []).map(warning => `${warning.code ?? ''} ${warning.message ?? ''} ${warning.path ?? ''}`).join('\n');
  assert.doesNotMatch(codes, /node-no-dependents/);
  assert.doesNotMatch(codes, /undecidable-value-type/);
});

test('freeze: a task_path naming another task folder is recorded as given and the turn brief prints it', t => {
  const other = '.maister/tasks/product-design/2026-01-02-other';
  const run = frozen(t, { note: 'Draw the settings page', task_path: other });
  assert.equal(readState(run).orchestrator.options.inputs.task_path, other);
  const brief = verb(['node-brief', `--state=${run.state}`, '--node=turn']);
  assert.equal(brief.code, 0, brief.stderr);
  assert.ok(brief.stdout.includes(`- task_path: ${other}`), brief.stdout);
});

test('freeze: an areas input is recorded as given and the turn brief prints it; absent, it prints null', t => {
  const areas = 'analysis/decision-areas.json';
  const run = frozen(t, { note: 'Draw the settings page', areas });
  assert.equal(readState(run).orchestrator.options.inputs.areas, areas);
  const brief = verb(['node-brief', `--state=${run.state}`, '--node=turn']);
  assert.equal(brief.code, 0, brief.stderr);
  assert.ok(brief.stdout.includes(`- areas: ${areas}`), brief.stdout);
  const bare = verb(['node-brief', `--state=${frozen(t, { note: 'Draw the settings page' }).state}`, '--node=turn']);
  assert.equal(bare.code, 0, bare.stderr);
  assert.ok(bare.stdout.includes('- areas: null'), bare.stdout);
});

test('freeze: a context input is recorded as given and the turn brief prints it; a run without it records none and its brief is otherwise the same', t => {
  const context = 'docs/source-material';
  const run = frozen(t, { note: 'Draw the settings page', context });
  assert.equal(readState(run).orchestrator.options.inputs.context, context);
  const brief = verb(['node-brief', `--state=${run.state}`, '--node=turn']);
  assert.equal(brief.code, 0, brief.stderr);
  assert.ok(brief.stdout.includes(`- context: ${context}`), brief.stdout);
  assert.match(brief.stdout.replace(/\s+/g, ' '), /\*\*`context` is a folder of source material\*\*, a path read from the project root/, 'and the brief carries the guide\'s words on the folder');

  const bare = frozen(t, { note: 'Draw the settings page' });
  assert.equal(Object.hasOwn(readState(bare).orchestrator.options.inputs, 'context'), false, 'no folder was named, so none is recorded');
  const bareBrief = verb(['node-brief', `--state=${bare.state}`, '--node=turn']);
  assert.equal(bareBrief.code, 0, bareBrief.stderr);
  assert.ok(bareBrief.stdout.includes('- context: null'), bareBrief.stdout);
  // The folder is the one difference between the two briefs: every other line is the same,
  // once each run's own scratch project is read as one name, in every spelling: the Dashboard
  // line names it as a file URL, which on Windows is not the path's own spelling.
  const lines = (text, from) => maskRoot(text, from.root, '<project>').split('\n').filter(line => !line.startsWith('- context: '));
  assert.deepEqual(lines(bareBrief.stdout, bare), lines(brief.stdout, run));
});

test('run-complete: the eight values and turn-result.json on disk end the run with the marker alone', t => {
  const run = frozen(t, { note: 'Draw the settings page' });
  fs.writeFileSync(path.join(run.dir, 'turn-result.json'), '{}\n');
  write(run, { task: { status: 'completed' }, nodes: { turn: { status: 'completed', values: VALUES } } });
  const result = verb(['run-complete', `--state=${run.state}`]);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'RUN-COMPLETE\n');
});

test('run-complete: a missing turn-result.json is reported missing-artifact', t => {
  const run = frozen(t, { note: 'Draw the settings page' });
  write(run, { task: { status: 'completed' }, nodes: { turn: { status: 'completed', values: VALUES } } });
  const result = verb(['run-complete', `--state=${run.state}`]);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'missing-artifact: turn turn-result.json\nRUN-COMPLETE\n');
});

/** One whole mockup turn on `target` from the project root, as a run's step makes it: begin and finish both name the run's record. */
function mockupTurn(root, target, record, screens, against = null) {
  const call = (name, args) => {
    const result = runScript(TURN, [name, `--task-path=${target}`, '--subdir=analysis/mockups', ...args], undefined, {}, root);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    return JSON.parse(result.stdout);
  };
  const started = call('begin', [`--record=${record}`, ...(against ? [`--against=${against}`] : [])]);
  writeMockupInput(started.version_dir, { screens });
  return call('finish', [`--version=${started.version}`, `--record=${record}`]);
}

test('freeze: a run started with no fidelity records none, while the turn brief prints the definition\'s sketch; one that names a fidelity records it', t => {
  // What the guide's rule rests on: the brief alone cannot tell a named sketch from the default, the recorded inputs can.
  const bare = frozen(t, { note: 'Tighten the filter row' });
  assert.equal(Object.hasOwn(readState(bare).orchestrator.options.inputs, 'fidelity'), false, 'no fidelity was named, so none is recorded');
  const bareBrief = verb(['node-brief', `--state=${bare.state}`, '--node=turn']);
  assert.equal(bareBrief.code, 0, bareBrief.stderr);
  assert.ok(bareBrief.stdout.includes('- fidelity: sketch'), bareBrief.stdout);
  assert.match(bareBrief.stdout.replace(/\s+/g, ' '), /\*\*The `fidelity` in `with:` is passed only when the run named one\.\*\*/, 'and the brief carries the rule beside it');

  const named = frozen(t, { note: 'Back to static pages', fidelity: 'sketch' });
  assert.equal(readState(named).orchestrator.options.inputs.fidelity, 'sketch');
  const prototype = frozen(t, { note: 'Make it work', fidelity: 'prototype' });
  assert.equal(readState(prototype).orchestrator.options.inputs.fidelity, 'prototype');
  assert.ok(verb(['node-brief', `--state=${prototype.state}`, '--node=turn']).stdout.includes('- fidelity: prototype'));
});

test('turn N+1 is a run of its own: a second record folder over the first run\'s versions', t => {
  const first = frozen(t, { note: 'Draw the settings page' });
  const firstRecord = path.join(first.dir, 'turn-result.json');
  const one = mockupTurn(first.root, first.dir, firstRecord, [{ slug: 'settings', title: 'Settings', html: '<p>one</p>' }]);
  assert.equal(one.values.version, 'v001');
  const firstResult = fs.readFileSync(firstRecord, 'utf8');

  const second = sibling(first, { type: 'mockup-studio', name: '2026-01-06-sidebar' });
  freeze(second, { definition: DEFINITION, inputs: { note: 'Add a sidebar', task_path: first.path, against: 'v001' } });
  const inputs = readState(second).orchestrator.options.inputs;
  assert.equal(inputs.task_path, first.path);
  assert.equal(inputs.against, 'v001');
  const brief = verb(['node-brief', `--state=${second.state}`, '--node=turn']);
  assert.equal(brief.code, 0, brief.stderr);
  assert.ok(brief.stdout.includes(`- task_path: ${first.path}`), brief.stdout);
  assert.ok(brief.stdout.includes('- against: v001'), brief.stdout);

  const secondRecord = path.join(second.dir, 'turn-result.json');
  const two = mockupTurn(first.root, first.dir, secondRecord, [{ slug: 'settings', title: 'Settings', html: '<p>two</p>' }], 'v001');
  assert.equal(two.values.version, 'v002');
  assert.equal(two.values.against, 'v001');
  const recorded = JSON.parse(fs.readFileSync(secondRecord, 'utf8'));
  assert.equal(recorded.version, 'v002');
  assert.equal(recorded.against, 'v001');
  assert.equal(fs.readFileSync(firstRecord, 'utf8'), firstResult, 'the first run\'s record is untouched');
  assert.equal(JSON.parse(firstResult).against, null);

  const versions = path.join(first.dir, 'analysis/mockups/versions');
  assert.equal(JSON.parse(fs.readFileSync(path.join(versions, 'index.json'), 'utf8')).latest, 'v002');
  assert.equal(fs.existsSync(path.join(second.dir, 'analysis')), false, 'the second record folder holds no versions');

  write(second, { task: { status: 'completed' }, nodes: { turn: { status: 'completed', values: two.values } } });
  const done = verb(['run-complete', `--state=${second.state}`]);
  assert.equal(done.code, 0, done.stderr);
  assert.equal(done.stdout, 'RUN-COMPLETE\n');
});

test('a turn on a record folder that no run records is refused before a version is allocated; the run\'s own turn goes through', t => {
  const first = frozen(t, { note: 'Draw the settings page' });
  const firstRecord = path.join(first.dir, 'turn-result.json');
  mockupTurn(first.root, first.dir, firstRecord, [{ slug: 'settings', title: 'Settings', html: '<p>one</p>' }]);
  const versions = path.join(first.dir, 'analysis/mockups/versions');
  const before = fs.readdirSync(versions).sort();
  const begin = args => runScript(TURN, ['begin', `--task-path=${first.dir}`, ...args], undefined, {}, first.root);

  // The direct route: a turn typed for the folder, with no run of its own.
  const direct = begin(['--against=v001']);
  assert.equal(direct.code, 1, direct.stdout + direct.stderr);
  const refusal = JSON.parse(direct.stdout);
  assert.equal(refusal.code, 'turn-unrecorded');
  assert.equal(refusal.message, `${first.path} is a mockup-studio record folder, and this call names no run that records the turn (--record), so the folder's record and dashboard would go on describing the earlier versions. Nothing was written. A turn typed for this folder is a run of its own: start it through the workflow engine, as /maister:mockup-studio --turn "<note>" --task=${first.path} does, with task_path set to this folder; that run's step calls begin with --record.`);
  assert.deepEqual(fs.readdirSync(versions).sort(), before, 'no version folder was allocated');

  // A record named outside any run is no run's word either.
  const outside = begin([`--record=${path.join(first.root, 'elsewhere', 'turn-result.json')}`]);
  assert.equal(JSON.parse(outside.stdout).code, 'turn-unrecorded');
  assert.deepEqual(fs.readdirSync(versions).sort(), before);
  assert.equal(begin(['--record=turn-result.json']).code, 2, 'a relative --record is a usage error');

  // Turn N+1 as a run of its own names its record, and is let through.
  const second = sibling(first, { type: 'mockup-studio', name: '2026-01-06-sidebar' });
  freeze(second, { definition: DEFINITION, inputs: { note: 'Add a sidebar', task_path: first.path, against: 'v001' } });
  const recorded = begin([`--record=${path.join(second.dir, 'turn-result.json')}`]);
  assert.equal(recorded.code, 0, recorded.stdout + recorded.stderr);
  assert.equal(JSON.parse(recorded.stdout).version, 'v002');
});

test('a written turn\'s values record format scope, and run-complete accepts them', t => {
  const run = frozen(t, { note: 'Write the scope', format: 'scope' });
  const target = run.dir;
  const call = (name, args) => {
    const result = runScript(TURN, [name, `--task-path=${target}`, '--subdir=analysis/mockups', ...args], undefined, {}, run.root);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    return JSON.parse(result.stdout);
  };
  const started = call('begin', [`--record=${path.join(run.dir, 'turn-result.json')}`]);
  fs.writeFileSync(path.join(started.version_dir, 'scope.md'), '# Inbox\n## In scope\n- Reply to a ticket\n');
  writeMockupInput(started.version_dir, { note: 'Write the scope', format: 'scope' });
  const finished = call('finish', [`--version=${started.version}`, `--record=${path.join(run.dir, 'turn-result.json')}`]);
  assert.equal(finished.values.format, 'scope');
  assert.equal(finished.values.screens, '');

  write(run, { task: { status: 'completed' }, nodes: { turn: { status: 'completed', values: finished.values } } });
  assert.equal(readState(run).workflow.nodes.turn.values.format, 'scope');
  const done = verb(['run-complete', `--state=${run.state}`]);
  assert.equal(done.code, 0, done.stderr);
  assert.equal(done.stdout, 'RUN-COMPLETE\n');
});

test('the definition declares the clickable input, passes it through the turn node\'s with:, and the guide describes it', t => {
  const definition = fs.readFileSync(DEFINITION, 'utf8');
  assert.match(definition, /^ {2}clickable: \{type: string, required: false\}$/m);
  assert.match(definition, /^ {6}clickable: "\$\{inputs\.clickable\}"$/m);
  const run = frozen(t, { note: 'Make the calm direction clickable', fidelity: 'prototype', against: 'v001', clickable: 'direction/calm' });
  const brief = verb(['node-brief', `--state=${run.state}`, '--node=turn']);
  assert.equal(brief.code, 0, brief.stderr);
  assert.ok(brief.stdout.includes('- clickable: direction/calm'), brief.stdout);
  const guide = fs.readFileSync(path.join(ENGINE_DIR, 'workflows/mockup-studio.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(guide, /\*\*`clickable` makes a direction clickable\.\*\* It is the `<area id>\/<option id>` a prototype turn links its version to/);
  assert.match(guide, /`against` names the version that option is drawn in/);
});
