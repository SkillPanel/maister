import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { DECLARED, ENGINE_DIR, FIXTURES, OPERATOR, SAMPLE, codexEngine, freeze, freezePatch, gitScratch, legacyMirror, reach, readDashboard, readState, run as runScript, scratch, sibling, verb, write } from '../helpers.mjs';
import { quotedText } from '../../plugins/maister/lib/canonical.mjs';
import { scanState } from '../../plugins/maister/lib/state-scan.mjs';
import { pointName } from '../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs';

const DEVELOPMENT = path.join(ENGINE_DIR, 'workflows/development.yml');
const CLOSING_CHILD = path.join(FIXTURES, 'definitions/closing-child.yml');

/**
 * The unproven run under another workflow name: a state no freeze proves,
 * which is how a name no definition carries — and one no freeze would accept —
 * reaches the writer at all.
 */
function renamed(t, name) {
  const run = scratch(t, { fixture: 'unproven' });
  const text = fs.readFileSync(run.state, 'utf8');
  fs.writeFileSync(run.state, text.replace('  name: development\n', `  name: ${JSON.stringify(name)}\n`));
  return run;
}

/**
 * The state text without its write stamp: every landed write re-stamps
 * `orchestrator.updated`, so a comparison across two writes that must not move
 * anything else would fail whenever they straddle a second.
 */
const unstamped = text => text.replace(/^  updated: .*$/m, '');

/** Send a patch expected to be refused; return the result and assert nothing moved. */
function refused(run, patch) {
  const before = fs.existsSync(run.state) ? fs.readFileSync(run.state, 'utf8') : null;
  const result = verb(['write-state', `--state=${run.state}`], patch);
  assert.equal(result.code, 1, `expected a refusal, got exit ${result.code}: ${result.stderr}`);
  assert.equal(result.stdout, '', 'a refused write reports no changed paths');
  const after = fs.existsSync(run.state) ? fs.readFileSync(run.state, 'utf8') : null;
  assert.equal(after, before, 'a refused write leaves the state file byte-for-byte as it was');
  return result;
}

test('freeze: installs the task and the graph in one write, every node pending', t => {
  const run = scratch(t);
  const graph = freeze(run, { inputs: { ticket: 'ALPHA-42' }, task: { key: 'ALPHA-42' } });
  const state = readState(run);

  assert.equal(state.task.title, 'Sample run');
  assert.equal(state.task.key, 'ALPHA-42');
  assert.equal(state.workflow.name, 'development');
  assert.equal(state.workflow.graph_hash, graph.graph_hash, 'the hash is copied through exactly as resolve printed it');
  assert.equal(state.workflow.source, SAMPLE);
  assert.deepEqual(Object.keys(state.workflow.nodes), graph.nodes.map(node => node.id));
  for (const entry of Object.values(state.workflow.nodes)) assert.equal(entry.status, 'pending');
  assert.deepEqual(state.workflow.nodes.research, { kind: 'workflow', status: 'pending', needs: ['implementation'] });
  assert.deepEqual(state.orchestrator.options.inputs, { ticket: 'ALPHA-42' });
});

test('freeze: every node carries its needs from the resolved graph, though the patch sent none', t => {
  const run = scratch(t);
  const graph = freeze(run);
  const nodes = readState(run).workflow.nodes;
  for (const node of graph.nodes) assert.deepEqual(nodes[node.id].needs, node.needs, node.id);
  assert.deepEqual(nodes.analysis.needs, [], 'a root node records that it needs nothing');
});

test('freeze: a graph_hash the definition does not resolve to is refused, and nothing is written', t => {
  const run = scratch(t);
  const { patch } = freezePatch();
  patch.workflow.graph_hash = patch.workflow.graph_hash.replace(/.$/, last => (last === '0' ? '1' : '0'));
  const result = refused(run, patch);
  assert.match(result.stderr, /^state-freeze-unproven\b/);
  assert.match(result.stderr, /resolve/);
});

test('freeze: resolve names the tracker-key input the freeze reads task.key from', () => {
  const graph = JSON.parse(verb(['resolve', `--definition=${SAMPLE}`]).stdout);
  assert.equal(graph.tracker_key, 'ticket');
});

test('freeze: seeds completed_phases and failed_phases as empty lists at the top of the block', t => {
  const run = scratch(t);
  const result = verb(['write-state', `--state=${run.state}`], freezePatch({ task: { title: 'Seeded' } }).patch);
  assert.equal(result.code, 0, result.stderr);
  const changed = result.stdout.split('\n\n')[1].trim().split('\n');
  assert.deepEqual(changed.slice(0, 2), ['orchestrator.completed_phases', 'orchestrator.failed_phases']);
  const text = fs.readFileSync(run.state, 'utf8');
  assert.match(text, /^orchestrator:\n  completed_phases: \[\]\n  failed_phases: \[\]\n/);
});

test('freeze: seeds started_phase as null, and the node statuses replace it', t => {
  const run = scratch(t);
  freeze(run);
  assert.match(fs.readFileSync(run.state, 'utf8'), /^ {2}started_phase: null$/m);
  assert.equal(readState(run).orchestrator.started_phase, null);
  write(run, { nodes: { analysis: { status: 'running' } } });
  assert.equal(readState(run).orchestrator.started_phase, 'analysis');
  const supplied = scratch(t);
  const result = write(supplied, freezePatch({ orchestrator: { started_phase: 'intake' } }).patch);
  assert.equal(readState(supplied).orchestrator.started_phase, null, 'a value the freeze patch supplies is derived over');
  assert.match(result.stderr, /^note: ignored the supplied orchestrator\.started_phase;/m);
});

test('freeze: stamps created from the write\'s clock, and a supplied value is kept', t => {
  const run = scratch(t);
  freeze(run);
  const state = readState(run);
  assert.match(state.orchestrator.created, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  assert.equal(state.orchestrator.created, state.orchestrator.updated, 'one clock for the whole write');
  write(run, { orchestrator: { started_phase: 'analysis' } });
  assert.equal(readState(run).orchestrator.created, state.orchestrator.created, 'a later write never re-stamps it');
  const supplied = scratch(t);
  freeze(supplied, { orchestrator: { created: '2026-01-05T09:00:00Z' } });
  assert.equal(readState(supplied).orchestrator.created, '2026-01-05T09:00:00Z', 'a value the freeze patch supplies is kept');
});

test('freeze: a sequence the patch supplies is derived over, at the top of the block', t => {
  const run = scratch(t);
  write(run, freezePatch({ task: { title: 'Seeded' }, orchestrator: { completed_phases: ['intake'] } }).patch);
  const state = readState(run);
  assert.deepEqual(state.orchestrator.completed_phases, []);
  assert.deepEqual(state.orchestrator.failed_phases, []);
  assert.match(fs.readFileSync(run.state, 'utf8'), /^orchestrator:\n  completed_phases: \[\]\n  failed_phases: \[\]\n/);
});

// The startup banner: the freeze write prints it before the changed paths, once.

test('banner: the freeze prints the task, its directory, the dashboard and the first node first, then the changed paths', t => {
  const run = scratch(t);
  const resolved = JSON.parse(verb(['resolve', `--definition=${DEVELOPMENT}`]).stdout);
  const nodes = Object.fromEntries(resolved.nodes.map(node => [node.id, { kind: node.type === 'gate' ? 'gate' : node.uses.split(':')[0] }]));
  const result = verb(['write-state', `--state=${run.state}`], {
    task: { title: 'Fix the parser', status: 'in_progress' },
    workflow: { source: DEVELOPMENT, graph_hash: resolved.graph_hash, grammar_version: 1, name: 'development', nodes },
    orchestrator: { options: { inputs: { task_description: 'Fix the parser' } } },
  });
  assert.equal(result.code, 0, result.stderr);
  const [banner, paths] = result.stdout.split('\n\n');
  assert.match(paths, /^orchestrator\.completed_phases$/m, 'the changed paths follow the banner, unchanged');
  assert.equal(banner, [
    'Show the person the lines below as text before your next tool call, in this same turn, each line copied as printed and never only in your thinking: the reply that makes that call opens with them, never a reply of its own.',
    'Maister run started: Development',
    'Task: Fix the parser',
    'Checkpoints: up to 10 where you decide',
    `Directory: ${run.dir}`,
    `Dashboard: ${pathToFileURL(path.join(run.dir, 'dashboard.html')).href}`,
    'First phase: Intake',
  ].join('\n'));
});

test('banner: a freeze that leaves nodes out for the writer to fill prints the same checkpoints and first phase as a full one', t => {
  const full = scratch(t);
  const bare = scratch(t, { name: '2026-01-05-bare' });
  const resolved = JSON.parse(verb(['resolve', `--definition=${DEVELOPMENT}`]).stdout);
  const nodes = Object.fromEntries(resolved.nodes.map(node => [node.id, { kind: node.type === 'gate' ? 'gate' : node.uses.split(':')[0] }]));
  const patch = withNodes => ({
    task: { title: 'Fix the parser', status: 'in_progress' },
    workflow: { source: DEVELOPMENT, graph_hash: resolved.graph_hash, grammar_version: 1, name: 'development', ...(withNodes ? { nodes } : {}) },
    orchestrator: { options: { inputs: { task_description: 'Fix the parser' } } },
  });
  const bannerOf = (run, withNodes) => {
    const result = verb(['write-state', `--state=${run.state}`], patch(withNodes));
    assert.equal(result.code, 0, result.stderr);
    return result.stdout.split('\n\n')[0].split('\n').filter(line => !line.startsWith('Directory: ') && !line.startsWith('Dashboard: '));
  };
  const expected = bannerOf(full, true);
  assert.ok(expected.includes('Checkpoints: up to 10 where you decide'), expected.join('\n'));
  assert.ok(expected.includes('First phase: Intake'));
  assert.deepEqual(bannerOf(bare, false), expected);
  assert.equal(Object.keys(readState(bare).workflow.nodes).length, resolved.nodes.length, 'the writer filled every node');
});

test('banner: with html_output false the dashboard line says there is none', t => {
  const run = scratch(t);
  const result = verb(['write-state', `--state=${run.state}`],
    freezePatch({ task: { title: 'Quiet' }, orchestrator: { options: { html_output: false } } }).patch);
  assert.match(result.stdout, /^Dashboard: none \(html_output is false\)$/m);
});

test('banner: a later write that re-sends the workflow block prints no second banner', t => {
  const run = scratch(t);
  const graph = freeze(run);
  const nodes = Object.fromEntries(graph.nodes.map(node => [node.id, { kind: node.type === 'gate' ? 'gate' : node.uses.split(':')[0] }]));
  const result = write(run, { workflow: { name: 'development', nodes } });
  assert.doesNotMatch(result.stdout, /Maister run started/);
});

test('banner: a retried freeze, the identical patch sent again, is a no-op with no banner', t => {
  const run = scratch(t);
  freeze(run);
  const before = fs.readFileSync(run.state, 'utf8');
  const graph = JSON.parse(verb(['resolve', `--definition=${SAMPLE}`]).stdout);
  const nodes = Object.fromEntries(graph.nodes.map(node => [node.id, { kind: node.type === 'gate' ? 'gate' : node.uses.split(':')[0] }]));
  const result = verb(['write-state', `--state=${run.state}`], {
    task: { title: 'Sample run', status: 'in_progress' },
    workflow: { source: SAMPLE, overlays: graph.overlays, profile: graph.profile, graph_hash: graph.graph_hash, grammar_version: 1, name: graph.name, nodes },
    orchestrator: {},
  });
  assert.equal(result.code, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /Maister run started/);
  assert.doesNotMatch(result.stdout, /^workflow/m, 'no workflow path is reported');
  assert.equal(unstamped(fs.readFileSync(run.state, 'utf8')), unstamped(before));
});

// The freeze installs the dashboard viewer beside the data it projects, so an
// engine-driven run directory opens like any other.
const VIEWER = path.join(ENGINE_DIR, '..', 'orchestrator-framework', 'assets', 'dashboard.html');
const VIEWER_SCRIPT = path.join(ENGINE_DIR, '..', 'orchestrator-framework', 'assets', 'dashboard.js');
const FROZEN = () => freezePatch({ task: { title: 'Viewer' } }).patch;

test('viewer: the freeze copies dashboard.html and dashboard.js into the run directory and reports them after the banner', t => {
  const run = scratch(t);
  const result = write(run, FROZEN());
  assert.equal(fs.readFileSync(path.join(run.dir, 'dashboard.html'), 'utf8'), fs.readFileSync(VIEWER, 'utf8'));
  assert.equal(fs.readFileSync(path.join(run.dir, 'dashboard.js'), 'utf8'), fs.readFileSync(VIEWER_SCRIPT, 'utf8'));
  const [banner, paths] = result.stdout.split('\n\n');
  assert.match(paths, /^dashboard\.html$/m);
  assert.match(paths, /^dashboard\.js$/m);
  assert.match(banner, /^Maister run started: /m);
});

test('viewer: the freeze never overwrites a dashboard.html or a dashboard.js already there, and copies the other', t => {
  const run = scratch(t);
  fs.writeFileSync(path.join(run.dir, 'dashboard.html'), '<!-- the operator\'s own -->\n');
  const result = write(run, FROZEN());
  assert.equal(fs.readFileSync(path.join(run.dir, 'dashboard.html'), 'utf8'), '<!-- the operator\'s own -->\n');
  assert.doesNotMatch(result.stdout, /^dashboard\.html$/m);
  assert.match(result.stdout, /^dashboard\.js$/m);
  const other = scratch(t);
  fs.writeFileSync(path.join(other.dir, 'dashboard.js'), '// the operator\'s own\n');
  const second = write(other, FROZEN());
  assert.equal(fs.readFileSync(path.join(other.dir, 'dashboard.js'), 'utf8'), '// the operator\'s own\n');
  assert.doesNotMatch(second.stdout, /^dashboard\.js$/m);
  assert.match(second.stdout, /^dashboard\.html$/m);
});

test('viewer: no copy when html_output is false', t => {
  const run = scratch(t);
  const result = write(run, { ...FROZEN(), orchestrator: { options: { html_output: false } } });
  assert.equal(fs.existsSync(path.join(run.dir, 'dashboard.html')), false);
  assert.equal(fs.existsSync(path.join(run.dir, 'dashboard.js')), false);
  assert.doesNotMatch(result.stdout, /^dashboard\.html$/m);
});

test('viewer: a later write that is not the freeze copies nothing', t => {
  const run = scratch(t);
  write(run, FROZEN());
  fs.rmSync(path.join(run.dir, 'dashboard.html'));
  fs.rmSync(path.join(run.dir, 'dashboard.js'));
  const result = write(run, { nodes: { analysis: { status: 'running' } } });
  assert.equal(fs.existsSync(path.join(run.dir, 'dashboard.html')), false);
  assert.equal(fs.existsSync(path.join(run.dir, 'dashboard.js')), false);
  assert.doesNotMatch(result.stdout, /^dashboard\.(html|js)$/m);
});

test('viewer: a link already named dashboard.html is left alone, dangling or not, and the freeze lands', t => {
  const run = scratch(t);
  const link = path.join(run.dir, 'dashboard.html');
  fs.symlinkSync(path.join(run.dir, 'missing-dir', 'dashboard.html'), link);
  const result = verb(['write-state', `--state=${run.state}`], FROZEN());
  assert.equal(result.code, 0, result.stderr);
  assert.equal(readState(run).workflow.name, 'development');
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.equal(fs.existsSync(path.join(run.dir, 'missing-dir')), false, 'nothing was written through the link');
  assert.match(result.stdout, /^Maister run started: /m);
});

/** The folders directly under the run directory, sorted; `display/` is the writer's own. */
const foldersOf = run => fs.readdirSync(run.dir, { withFileTypes: true })
  .filter(entry => entry.isDirectory() && entry.name !== 'display').map(entry => entry.name).sort();

test('folders: the freeze creates the folder every declared artifact opens with, and no directory artifact', t => {
  const run = scratch(t);
  const result = write(run, freezePatch({ definition: DEVELOPMENT, inputs: { task_description: 'Tag the notes' } }).patch);
  assert.deepEqual(foldersOf(run), ['analysis', 'documentation', 'implementation', 'verification']);
  assert.equal(fs.existsSync(path.join(run.dir, 'analysis/design-context')), false, 'a directory artifact is the step\'s to write');
  assert.deepEqual(fs.readdirSync(path.join(run.dir, 'implementation')), [], 'a folder only, nothing in it');
  assert.doesNotMatch(result.stdout, /^(analysis|implementation)\/?$/m, 'folders are not reported as changed files');
});

test('folders: a project\'s own workflow gets the folders it declares; a sub-run\'s and a bare path\'s are left out', t => {
  const run = scratch(t, { type: 'audits', name: '2026-01-05-release-audit' });
  const home = path.join(run.root, '.maister/workflows');
  fs.cpSync(path.join(FIXTURES, 'custom-workflow'), home, { recursive: true });
  write(run, freezePatch({ definition: path.join(home, 'release-audit.yml'), inputs: { release: 'v2.4.0' } }).patch);
  // intake/brief.md, outputs/audit-summary.md and outputs/evidence; the sub-run's `findings` is the child's.
  assert.deepEqual(foldersOf(run), ['intake', 'outputs']);
  assert.equal(fs.existsSync(path.join(run.dir, 'outputs/evidence')), false);
});

test('folders: a first segment that is itself a declared artifact is not created', t => {
  const run = scratch(t);
  const definition = path.join(run.root, 'bundle.yml');
  fs.writeFileSync(definition, [
    'name: development', 'version: 1', 'nodes:',
    '  pack:', '    uses: "direct:pack"', '    needs: []', '    outputs: {artifacts: {bundle: bundle}}',
    '  note:', '    uses: "direct:note"', '    needs: [pack]', '    outputs: {artifacts: {readme: bundle/readme.md, notes: notes/today.md}}', '',
  ].join('\n'));
  fs.writeFileSync(path.join(run.root, 'bundle.md'), '# Bundle — node prose\n\n## `pack`\n\nP.\n\n## `note`\n\nN.\n');
  write(run, freezePatch({ definition }).patch);
  assert.deepEqual(foldersOf(run), ['notes'], 'bundle is the pack step\'s directory artifact');
});

test('folders: an existing folder keeps what it holds, and a later write creates none', t => {
  const run = scratch(t);
  fs.mkdirSync(path.join(run.dir, 'analysis'));
  fs.writeFileSync(path.join(run.dir, 'analysis/notes.md'), '# the operator\'s own\n');
  write(run, FROZEN());
  assert.equal(fs.readFileSync(path.join(run.dir, 'analysis/notes.md'), 'utf8'), '# the operator\'s own\n');
  fs.rmSync(path.join(run.dir, 'analysis'), { recursive: true });
  write(run, { nodes: { analysis: { status: 'running' } } });
  assert.deepEqual(foldersOf(run), [], 'the freeze alone creates folders');
});

test('banner: a title spanning lines is folded onto the Task line', t => {
  const run = scratch(t);
  // The writer refuses a newline in a title it is sent, so only a file written
  // by hand can carry one: a literal block scalar.
  fs.writeFileSync(run.state, 'task:\n  title: |\n    Fix the parser\n      and the lexer\n  status: in_progress\n');
  const result = verb(['write-state', `--state=${run.state}`], { workflow: freezePatch().patch.workflow });
  assert.equal(result.code, 0, result.stderr);
  const banner = result.stdout.split('\n\n')[0];
  assert.equal(banner.split('\n').length, 7, banner);
  assert.match(banner, /^Task: Fix the parser and the lexer$/m);
});

test('banner: the freeze records the task-items fallback as an empty map', t => {
  const run = scratch(t);
  freeze(run);
  assert.match(fs.readFileSync(run.state, 'utf8'), /^ {2}task_ids: \{\}$/m);
});

test('banner: task ids the patch supplies are kept', t => {
  const run = scratch(t);
  freeze(run, { orchestrator: { task_ids: { analysis: '7' } } });
  assert.doesNotMatch(fs.readFileSync(run.state, 'utf8'), /^ {2}task_ids: \{\}$/m);
});

test('banner: a freeze prints the task title it records', t => {
  const run = scratch(t);
  const { patch } = freezePatch({ task: { title: 'Tag the notes' } });
  const result = verb(['write-state', `--state=${run.state}`], patch);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^Task: Tag the notes$/m);
  assert.match(result.stdout, /^First phase: Scope analysis$/m);
});

test('banner: a later task_ids write merges into the seeded empty map', t => {
  const run = scratch(t);
  freeze(run);
  assert.deepEqual(readState(run).orchestrator.task_ids, {});
  write(run, { orchestrator: { task_ids: { analysis: '7' } } });
  write(run, { orchestrator: { task_ids: { design: '8' } } });
  assert.deepEqual(readState(run).orchestrator.task_ids, { analysis: '7', design: '8' });
});

test('nodes: a status change stamps its clock field and leaves every other entry byte-identical', t => {
  const run = scratch(t);
  freeze(run);
  const before = fs.readFileSync(run.state, 'utf8');
  write(run, { nodes: { analysis: { status: 'running' } } });
  let state = readState(run);
  assert.match(state.workflow.nodes.analysis.started, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.equal(state.workflow.nodes.analysis.completed, undefined);

  write(run, { nodes: { analysis: { status: 'completed' } } });
  state = readState(run);
  assert.equal(state.workflow.nodes.analysis.status, 'completed');
  assert.ok(state.workflow.nodes.analysis.completed >= state.workflow.nodes.analysis.started);

  const untouched = line => line.startsWith('    approval:') || line.startsWith('    research:');
  const after = fs.readFileSync(run.state, 'utf8');
  assert.deepEqual(after.split('\n').filter(untouched), before.split('\n').filter(untouched));
});

/** A UTC stamp in the writer's spelling, read from this process's clock. */
const clock = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
const STALE = '2020-01-01T00:00:00Z';
const NOTE = /^note: ignored the supplied (.+); the writer stamps these from its own clock$/m;

/** Replace one line of the state file, the way a stale earlier write would have left it. */
function edit(run, from, to) {
  const text = fs.readFileSync(run.state, 'utf8');
  assert.ok(from.test(text), `no line matching ${from} to edit`);
  fs.writeFileSync(run.state, text.replace(from, to));
}

test('stamps: a started the patch supplies is ignored, the node gets the writer\'s clock, and the drop is noted', t => {
  const run = scratch(t);
  freeze(run);
  const before = clock();
  const result = write(run, { nodes: { analysis: { status: 'running', started: STALE } } });
  const { started } = readState(run).workflow.nodes.analysis;
  assert.match(started, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.notEqual(started, STALE);
  assert.ok(started >= before, `${started} is earlier than the write`);
  assert.equal(result.stderr.match(NOTE)?.[1], 'workflow.nodes.analysis.started');
});

test('stamps: a completed supplied with the completion is ignored', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { nodes: { analysis: { status: 'running' } } });
  const result = write(run, { nodes: { analysis: { status: 'completed', completed: STALE } } });
  const node = readState(run).workflow.nodes.analysis;
  assert.notEqual(node.completed, STALE);
  assert.ok(node.completed >= node.started);
  assert.equal(result.stderr.match(NOTE)?.[1], 'workflow.nodes.analysis.completed');
});

test('stamps: orchestrator.updated moves forward on every write, whatever the patch says', t => {
  const run = scratch(t);
  freeze(run);
  edit(run, /^  updated: .*$/m, `  updated: "${STALE}"`);
  const before = clock();
  const quiet = write(run, {});
  assert.ok(readState(run).orchestrator.updated >= before, 'an empty write re-stamps updated');
  assert.doesNotMatch(quiet.stderr, NOTE, 'a patch carrying no clock field is not noted');

  edit(run, /^  updated: .*$/m, `  updated: "${STALE}"`);
  const result = write(run, { orchestrator: { updated: STALE }, nodes: { analysis: { status: 'running' } } });
  assert.ok(readState(run).orchestrator.updated >= before, 'a supplied updated does not pin the clock');
  assert.equal(result.stderr.match(NOTE)?.[1], 'orchestrator.updated');
});

test('stamps: a running node written running again keeps its started', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { nodes: { analysis: { status: 'running' } } });
  edit(run, /started: "?[^,"}]+"?/, `started: "${STALE}"`);
  write(run, { nodes: { analysis: { status: 'running', values: { note: 'still going' } } } });
  const node = readState(run).workflow.nodes.analysis;
  assert.equal(node.started, STALE, 'a rewrite that is not a transition keeps the recorded start');
  assert.deepEqual(node.values, { note: 'still going' });
});

test('stamps: a node re-driven after it failed starts a new clock and drops the old completion', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { nodes: { analysis: { status: 'running' } } });
  write(run, { nodes: { analysis: { status: 'failed' } } });
  edit(run, /started: "?[^,"}]+"?/, `started: "${STALE}"`);
  const before = clock();
  write(run, { nodes: { analysis: { status: 'running' } } });
  const node = readState(run).workflow.nodes.analysis;
  assert.ok(node.started >= before, 'the re-drive is a new attempt');
  assert.equal(node.completed, undefined, 'a running node carries no completion');
});

test('orchestrator.options merges key by key: a later option write keeps html_output', t => {
  const run = scratch(t);
  freeze(run, { inputs: { ticket: 'ALPHA-1' } });
  write(run, { orchestrator: { options: { html_output: false } } });
  write(run, { orchestrator: { options: { spec_audit_enabled: true } } });
  const options = readState(run).orchestrator.options;
  assert.equal(options.html_output, false);
  assert.equal(options.spec_audit_enabled, true);
  assert.deepEqual(options.inputs, { ticket: 'ALPHA-1' });
});

test('a phase_summaries write is ignored with one note, and the rest lands', t => {
  const run = scratch(t);
  freeze(run);
  const result = verb(['write-state', `--state=${run.state}`], {
    context: { risk_level: 'low' },
    node_summaries: { analysis: { summary: 'Scoped.', decisions: [{ decision: 'keep the parser', by: 'run', rationale: 'The task says the parser stays.' }], risks: [] } },
    phase_summaries: { analysis: { node: 'analysis', summary: 'Scoped.', decisions: ['keep the parser'], risks: [] } },
  });
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.stderr.split(/\r?\n/).filter(line => line !== ''), [
    'note: ignored the supplied phase_summaries; the phase-summary mirror is retired, so record each step\'s summary, decisions and risks on its node_summaries entry',
  ]);
  const state = readState(run);
  assert.deepEqual(state.task_context, { risk_level: 'low' });
  assert.deepEqual(state.node_summaries.analysis.decisions.map(each => each.decision), ['keep the parser']);
});

test('a context holding only phase_summaries is dropped with one note and creates no context block', t => {
  const run = scratch(t);
  freeze(run);
  const result = verb(['write-state', `--state=${run.state}`], {
    context: { phase_summaries: { analysis: { summary: 'x', decisions: ['only on the mirror'] } } },
  });
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.stderr.split(/\r?\n/).filter(line => line !== ''), [
    'note: ignored the supplied phase_summaries; the phase-summary mirror is retired, so record each step\'s summary, decisions and risks on its node_summaries entry',
  ]);
  assert.equal(Object.hasOwn(readState(run), 'task_context'), false);
  assert.doesNotMatch(fs.readFileSync(run.state, 'utf8'), /phase_summaries|^task_context:/m);
});

test('a phase_summaries nested under context is dropped with the same note, and the rest lands', t => {
  const run = scratch(t);
  freeze(run);
  const note = 'note: ignored the supplied phase_summaries; the phase-summary mirror is retired, so record each step\'s summary, decisions and risks on its node_summaries entry';
  const nested = verb(['write-state', `--state=${run.state}`], {
    context: { risk_level: 'low', phase_summaries: { analysis: { summary: 'x' } } },
  });
  assert.equal(nested.code, 0, nested.stderr);
  assert.deepEqual(nested.stderr.split(/\r?\n/).filter(line => line !== ''), [note]);
  assert.deepEqual(readState(run).task_context, { risk_level: 'low' });

  const both = verb(['write-state', `--state=${run.state}`], {
    context: { scope: 'api', phase_summaries: { analysis: { summary: 'x' } } },
    phase_summaries: { analysis: { summary: 'x' } },
  });
  assert.equal(both.code, 0, both.stderr);
  assert.deepEqual(both.stderr.split(/\r?\n/).filter(line => line !== ''), [note], 'one note for both');
  assert.deepEqual(readState(run).task_context, { risk_level: 'low', scope: 'api' });
  assert.doesNotMatch(fs.readFileSync(run.state, 'utf8'), /phase_summaries/);
});

test('a context write on a fresh freeze writes the context and nothing beside it', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { context: { risk_level: 'low' } });
  assert.deepEqual(readState(run).task_context, { risk_level: 'low' });
});

test('a mirror an older run carries is kept byte for byte through later writes', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { context: { risk_level: 'low' } });
  const mirror = legacyMirror(run, [
    '    analysis:',
    '      node: analysis',
    '      summary: Scoped on the mirror.',
    '      decisions:',
    '        - only on the mirror',
    '      risks: []',
  ]);
  write(run, { context: { scope: 'api' } });
  write(run, { node_summaries: { analysis: { summary: 'Scoped.', decisions: ['keep the parser'], risks: [] } } });
  const text = fs.readFileSync(run.state, 'utf8');
  assert.ok(text.includes(mirror), `the mirror's text survives as it was:\n${text}`);
  const state = readState(run);
  assert.equal(state.task_context.scope, 'api');
  assert.deepEqual(state.node_summaries.analysis.decisions, ['keep the parser']);
});

test('a state no freeze proves keeps its unknown blocks, options and comments', t => {
  const run = scratch(t, { fixture: 'unproven' });
  write(run, { nodes: { approval: { status: 'completed' } }, orchestrator: { options: { html_output: false } } });
  const text = fs.readFileSync(run.state, 'utf8');
  assert.match(text, /^# A workflow block no freeze proves/);
  const state = readState(run);
  assert.deepEqual(state.project_context, { tech_stack: 'node', notes: 'kept through every write' });
  assert.equal(state.orchestrator.started_phase, 'analysis');
  assert.deepEqual(state.orchestrator.completed_phases, ['analysis']);
  assert.deepEqual(state.orchestrator.options, { html_output: false, mockup_format: 'html' });
  assert.equal(state.workflow.nodes.analysis.status, 'completed');
});

test('an open map written by hand as a block map is refused, never flattened or edited in place', t => {
  const run = scratch(t, { fixture: 'unproven' });
  const text = fs.readFileSync(run.state, 'utf8')
    .replace('  options: {html_output: true, mockup_format: html}\n', '  options:\n    html_output: true\n    mockup_format: html\n');
  fs.writeFileSync(run.state, text);
  const result = verb(['write-state', `--state=${run.state}`], { orchestrator: { options: { html_output: false } } });
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.match(result.stderr, /^state-unreadable: orchestrator\.options is written as a block map/);
  assert.equal(fs.readFileSync(run.state, 'utf8'), text, 'a refusal leaves the file byte-identical');
});

test('node_summaries: a summary written after its node ended mirrors the recorded status', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'Scoped.' } } });
  write(run, { node_summaries: { analysis: { summary: 'Scoped, and confirmed.' } } });
  assert.deepEqual(readState(run).node_summaries.analysis, { summary: 'Scoped, and confirmed.', status: 'completed' });
});

test('node_summaries: a node ending after its summary was written updates the summary status', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { nodes: { analysis: { status: 'running' } } });
  write(run, { node_summaries: { analysis: { summary: 'Scoped.' } } });
  assert.equal(readState(run).node_summaries.analysis.status, 'in_progress');
  write(run, { nodes: { analysis: { status: 'completed' } } });
  assert.deepEqual(readState(run).node_summaries.analysis, { summary: 'Scoped.', status: 'completed' });
});

test('node_summaries: a status the summary states itself is kept', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { nodes: { analysis: { status: 'completed' } } });
  write(run, { node_summaries: { analysis: { summary: 'Scoped.', status: 'failed' } } });
  assert.equal(readState(run).node_summaries.analysis.status, 'failed');
});

/** Put a file into the run directory, creating its folder. */
function place(run, relative) {
  const file = path.join(run.dir, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${relative}\n`);
}

test('a completing summary registers the node\'s declared artifact and its companion', t => {
  const run = scratch(t);
  freeze(run);
  place(run, 'analysis/report.md');
  place(run, 'analysis/report.html');
  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'Scoped.' } } });
  const expected = [{ path: 'analysis/report.md', label: null, html: 'analysis/report.html' }];
  assert.deepEqual(readState(run).node_summaries.analysis.artifacts, expected);
  assert.deepEqual(readDashboard(run).phases.find(phase => phase.id === 'analysis').artifacts, expected);
});

test('a registered report gains its companion; a running node and a missing file register nothing', t => {
  const run = scratch(t);
  freeze(run);
  place(run, 'analysis/report.md');
  write(run, { nodes: { analysis: { status: 'running' } }, node_summaries: { analysis: { summary: 'Working.' } } });
  assert.equal(Object.hasOwn(readState(run).node_summaries.analysis, 'artifacts'), false);
  place(run, 'analysis/report.html');
  write(run, {
    nodes: { analysis: { status: 'completed' } },
    node_summaries: { analysis: { summary: 'Scoped.', artifacts: [{ path: 'analysis/report.md', label: 'Report', html: null }] } },
  });
  assert.deepEqual(readState(run).node_summaries.analysis.artifacts,
    [{ path: 'analysis/report.md', label: 'Report', html: 'analysis/report.html' }]);

  const bare = scratch(t);
  freeze(bare);
  write(bare, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'Nothing written.' } } });
  assert.equal(Object.hasOwn(readState(bare).node_summaries.analysis, 'artifacts'), false);
});

test('with html_output off the declared artifact is registered without a companion', t => {
  const run = scratch(t);
  freeze(run, { orchestrator: { options: { html_output: false } } });
  place(run, 'analysis/report.md');
  place(run, 'analysis/report.html');
  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'Scoped.' } } });
  assert.deepEqual(readState(run).node_summaries.analysis.artifacts,
    [{ path: 'analysis/report.md', label: null, html: null }]);
});

test('a completing summary registers a declared directory, and gives it no companion', t => {
  const run = scratch(t, { type: 'survey' });
  freeze(run, { definition: DECLARED, inputs: { subject: 'acme-api' } });
  place(run, 'analysis/evidence/replay.txt');
  place(run, 'analysis/notes.md');
  place(run, 'analysis/notes.html');
  write(run, {
    nodes: { scan: { status: 'completed', values: { blocking: false } } },
    node_summaries: { scan: { summary: 'Scanned.' } },
  });
  assert.deepEqual(readState(run).node_summaries.scan.artifacts, [
    { path: 'analysis/notes.md', label: null, html: 'analysis/notes.html' },
    { path: 'analysis/evidence', label: null, html: null },
  ]);
});

test('an empty patch is a sanctioned republish; empty stdin is a usage failure', t => {
  const run = scratch(t);
  freeze(run);
  assert.equal(verb(['write-state', `--state=${run.state}`], {}).code, 0);
  const empty = verb(['write-state', `--state=${run.state}`], '');
  assert.equal(empty.code, 2);
  assert.match(empty.stderr, /^usage: the patch on stdin is empty/);
});

test('refusal: a patch key outside the closed vocabulary', t => {
  const run = scratch(t);
  freeze(run);
  const result = refused(run, { nodez: { analysis: { status: 'running' } } });
  assert.match(result.stderr, /^state-patch-unknown-key\b/);
});

test('context: a workflow of its own name writes into <name>_context, with the node status the patch carried', t => {
  const run = scratch(t);
  const { patch } = freezePatch({ definition: DECLARED, inputs: { subject: 'acme-api' } });
  write(run, { ...patch, context: { risk_level: 'low' } });
  write(run, {
    nodes: { scan: { status: 'running' } },
    node_summaries: { scan: { summary: 'Scanning the api.', decisions: ['scan the api only'], risks: [] } },
  });
  const state = readState(run);
  assert.equal(state.workflow.name, 'survey');
  assert.deepEqual(state.survey_context, { risk_level: 'low' });
  assert.deepEqual(state.node_summaries.scan.decisions, ['scan the api only']);
  assert.equal(state.workflow.nodes.scan.status, 'running');
});

test('context: a dashed workflow name derives its block with the dashes as underscores', t => {
  const run = scratch(t, { type: 'closing-child' });
  freeze(run, { definition: CLOSING_CHILD, inputs: { subject: 'acme-api' } });
  write(run, { context: { scope: 'api' } });
  assert.deepEqual(readState(run).closing_child_context, { scope: 'api' });
});

test('context: every name a built-in run is recorded under keeps the block it always derived', t => {
  const expected = {
    development: 'task_context',
    'product-design': 'design_context',
    design: 'design_context',
    research: 'research_context',
    performance: 'performance_context',
    migration: 'migration_context',
    task: 'task_context',
  };
  for (const [name, block] of Object.entries(expected)) {
    const run = renamed(t, name);
    write(run, { context: { probe: name } });
    const state = readState(run);
    assert.equal(state[block]?.probe, name, `${name} derives ${block}`);
    assert.deepEqual(Object.keys(state).filter(key => key.endsWith('_context')), ['project_context', block], name);
  }
});

test('context: a workflow named like a prototype member derives an ordinary block', t => {
  const run = renamed(t, 'constructor');
  write(run, { context: { probe: 'x' } });
  const text = fs.readFileSync(run.state, 'utf8');
  assert.match(text, /^constructor_context:$/m);
  assert.doesNotMatch(text, /function Object/);
});

test('context: a file with one derived block and no workflow name writes into that block', t => {
  const run = renamed(t, 'survey');
  write(run, { context: { first: 'x' } });
  fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replace(/^ {2}name: .*\n/m, ''));
  write(run, { context: { second: 'y' } });
  const state = readState(run);
  assert.equal(state.workflow.name, undefined);
  assert.deepEqual(state.survey_context, { first: 'x', second: 'y' });
});

test('refusal: a workflow name whose block the state file reserves', t => {
  for (const name of ['project', 'verification']) {
    const run = renamed(t, name);
    const result = refused(run, { context: { probe: 'x' } });
    assert.match(result.stderr, /^state-context-block-unknown\b/);
    assert.match(result.stderr, new RegExp(`derives ${name}_context\\b`));
    assert.match(result.stderr, /rename the workflow/);
  }
});

test('refusal: a workflow name outside the grammar\'s character set derives no block', t => {
  for (const name of ['Acme Tool', '__proto__', 'toString']) {
    const run = renamed(t, name);
    const result = refused(run, { context: { probe: 'x' } });
    assert.match(result.stderr, /^state-context-block-unknown\b/);
    assert.match(result.stderr, /character set/);
  }
});

test('refusal: a workflow name whose block would be a second one', t => {
  const run = renamed(t, 'development');
  write(run, { context: { probe: 'x' } });
  fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replace(/^ {2}name: .*$/m, '  name: survey'));
  const result = refused(run, { context: { probe: 'y' } });
  assert.match(result.stderr, /^state-context-block-unknown\b/);
  assert.match(result.stderr, /derives survey_context but the state file already carries task_context/);
});

test('refusal: a workflow block without a task block', t => {
  const run = scratch(t);
  const result = refused(run, { workflow: { name: 'development', nodes: { analysis: { kind: 'direct' } } } });
  assert.match(result.stderr, /^state-workflow-without-task\b/);
});

test('refusal: a freeze with no task title, in a project whose base commit the writer would seed', t => {
  for (const task of [undefined, { title: '   ', status: 'in_progress' }]) {
    const run = gitScratch(t);
    const { patch } = freezePatch();
    if (task === undefined) delete patch.task;
    else patch.task = task;
    const result = refused(run, patch);
    assert.match(result.stderr, /^state-workflow-without-task\b/);
    assert.match(result.stderr, /send a task block with title/);
    assert.equal(fs.existsSync(run.state), false, 'no state file, so no base commit, is written');
  }
});

test('a freeze with a task title still seeds the base commit, and a title written before the freeze counts', t => {
  const titled = gitScratch(t);
  freeze(titled);
  const state = readState(titled);
  assert.equal(state.task.title, 'Sample run');
  assert.match(state.task.base_commit.sha, /^[0-9a-f]{40}$/);

  // A state file that already holds a title, as a freeze retried after an
  // earlier attempt finds it: the title on disk counts.
  const earlier = gitScratch(t);
  fs.mkdirSync(path.dirname(earlier.state), { recursive: true });
  fs.writeFileSync(earlier.state, 'task:\n  title: Written first\n');
  const { patch } = freezePatch();
  delete patch.task;
  write(earlier, patch);
  const after = readState(earlier);
  assert.equal(after.task.title, 'Written first');
  assert.match(after.task.base_commit.sha, /^[0-9a-f]{40}$/);
  assert.ok(after.workflow, 'the freeze landed');
});

test('refusal: a node id the graph grammar would never produce', t => {
  const run = scratch(t);
  freeze(run);
  const result = refused(run, { nodes: { __proto__x: { status: 'running' } } });
  assert.match(result.stderr, /^state-patch-invalid\b/);
});

test('refusal: a summary key that would spill onto its own lines', t => {
  const run = scratch(t);
  freeze(run);
  const result = refused(run, { node_summaries: { 'design: draft': { summary: 'x' } } });
  assert.match(result.stderr, /^state-patch-invalid\b/);
});

/** Every frozen node re-typed as its bare kind — the shape of a re-sent freeze. */
function retyped(graph) {
  return Object.fromEntries(graph.nodes.map(node => [node.id, { kind: node.type === 'gate' ? 'gate' : node.uses.split(':')[0] }]));
}

test('refusal: a workflow patch after the freeze that drops frozen nodes', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { nodes: { analysis: { status: 'completed' } } });
  const result = refused(run, { workflow: { name: 'development', nodes: { analysis: { kind: 'direct', status: 'completed' } } } });
  assert.match(result.stderr, /^state-workflow-frozen\b/);
  assert.match(result.stderr, /approval/, 'the message names the nodes the patch would drop');
  assert.match(result.stderr, /top-level `nodes` key/);
});

test('refusal: a workflow patch after the freeze that re-types every node would reset recorded progress', t => {
  const run = scratch(t);
  const graph = freeze(run);
  write(run, { nodes: { analysis: { status: 'completed', values: { x: true } } } });
  const result = refused(run, { workflow: { name: 'development', nodes: retyped(graph) } });
  assert.match(result.stderr, /^state-workflow-frozen\b/);
  assert.match(result.stderr, /analysis/, 'the message names the node whose record differs');
  assert.match(result.stderr, /top-level `nodes` key/);
  assert.equal(readState(run).workflow.nodes.analysis.status, 'completed');
});

test('refusal: a workflow patch after the freeze that adds a node no graph declares', t => {
  const run = scratch(t);
  const graph = freeze(run);
  const result = refused(run, { workflow: { name: 'development', nodes: { ...retyped(graph), ghost: { kind: 'direct', status: 'completed' } } } });
  assert.match(result.stderr, /^state-workflow-frozen\b/);
  assert.match(result.stderr, /ghost/);
});

test('refusal: a workflow patch after the freeze that changes a frozen scalar', t => {
  const run = scratch(t);
  const graph = freeze(run);
  const result = refused(run, { workflow: { name: 'development', graph_hash: 'sha256:0000', nodes: retyped(graph) } });
  assert.match(result.stderr, /^state-workflow-frozen\b/);
  assert.match(result.stderr, /graph_hash/);
});

test('refusal: a re-freeze names the ways on — put the frozen definition back, or start a new run', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { nodes: { analysis: { status: 'completed' } } });
  const { source, graph_hash: frozenHash } = readState(run).workflow;
  assert.equal(typeof source, 'string');
  // The shape a re-freeze takes: the new graph's hash, or the frozen hash
  // beside another definition, with the nodes left to the writer.
  for (const workflow of [
    { graph_hash: 'sha256:0000' },
    { source: `${source}.changed`, graph_hash: frozenHash },
  ]) {
    const result = refused(run, { workflow });
    assert.match(result.stderr, /^state-workflow-frozen\b/, 'the code stays the one a reader words');
    assert.match(result.stderr, /no verb re-freezes: put back /);
    assert.match(result.stderr, /start a new run from the changed one; never revert a person's edit unasked/);
    assert.ok(result.stderr.includes(`put back the definition this run froze (${source})`), 'it names the frozen source');
    assert.match(result.stderr, /start a new run from the changed one/);
    assert.doesNotMatch(result.stderr, /top-level `nodes` key/, 'a scalar-only patch is not a misplaced node update');
  }
  assert.equal(readState(run).workflow.nodes.analysis.status, 'completed');
});

test('refusal: a node-only difference after the freeze does not speak of re-freezing', t => {
  const run = scratch(t);
  const graph = freeze(run);
  const result = refused(run, { workflow: { name: 'development', nodes: { ...retyped(graph), ghost: { kind: 'direct' } } } });
  assert.match(result.stderr, /^state-workflow-frozen\b/);
  assert.match(result.stderr, /top-level `nodes` key/);
  assert.doesNotMatch(result.stderr, /re-freeze/);
});

test('write-state: an identical re-send of the frozen workflow block changes nothing', t => {
  const run = scratch(t);
  const graph = freeze(run);
  const before = fs.readFileSync(run.state, 'utf8');
  const result = write(run, { workflow: { name: 'development', graph_hash: graph.graph_hash, grammar_version: 1, nodes: retyped(graph) } });
  assert.equal(result.code, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /^workflow/m, 'nothing under workflow is reported changed');
  assert.match(result.stderr, /^note: ignored the supplied workflow block, which matches the frozen one/m);
  assert.equal(unstamped(fs.readFileSync(run.state, 'utf8')), unstamped(before));
});

test('refusal: a workflow block without nodes says where node updates go', t => {
  const run = scratch(t);
  freeze(run);
  const result = refused(run, { workflow: { name: 'development' } });
  assert.match(result.stderr, /^state-workflow-without-nodes\b/);
  assert.match(result.stderr, /top-level `nodes` key/);
});

// ---------------------------------------------------------------------------
// the record only moves forward, and a gate that can revise says where to
// ---------------------------------------------------------------------------

const REVISE = path.join(FIXTURES, 'definitions/revise.yml');

test('freeze: a gate that offers a revise records where each revise option sends the run', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  const nodes = readState(run).workflow.nodes;
  assert.deepEqual(nodes['review-approval'], { kind: 'gate', status: 'pending', needs: ['review'], reruns: { 'send-back': 'draft' } });
  assert.deepEqual(nodes['final-approval'].reruns, { 'redo-draft': 'draft' });
  assert.equal(Object.hasOwn(nodes.draft, 'reruns'), false, 'only a gate with a revise option carries reruns');
  assert.match(fs.readFileSync(run.state, 'utf8'),
    /^ {4}review-approval: \{kind: gate, status: pending, needs: \[review\], reruns: \{send-back: draft\}\}$/m);
});

test('write-state: an identical re-send of a freeze that recorded reruns changes nothing', t => {
  const run = scratch(t);
  const { patch } = freezePatch({ definition: REVISE });
  write(run, patch);
  const before = unstamped(fs.readFileSync(run.state, 'utf8'));
  const again = verb(['write-state', `--state=${run.state}`], patch);
  assert.equal(again.code, 0, again.stderr);
  assert.equal(unstamped(fs.readFileSync(run.state, 'utf8')), before);
});

test('refusal: an ordinary write never sends an ended node back to pending (state-node-regressed)', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  for (const ended of ['completed', 'failed', 'skipped', 'stopped']) {
    write(run, { nodes: { draft: { status: 'running' } } });
    write(run, { nodes: { draft: { status: ended } } });
    const before = fs.readFileSync(run.state, 'utf8');
    const result = verb(['write-state', `--state=${run.state}`], { nodes: { draft: { status: 'pending' } } });
    assert.equal(result.code, 1);
    assert.match(result.stderr, new RegExp(`^state-node-regressed: node draft is recorded ${ended}`));
    assert.match(result.stderr, /gate-revise/);
    assert.equal(fs.readFileSync(run.state, 'utf8'), before, 'a refusal leaves the file byte-identical');
  }
  // A re-drive is not a regression: it goes running and gets a new clock.
  write(run, { nodes: { draft: { status: 'running' } } });
  assert.equal(readState(run).workflow.nodes.draft.status, 'running');
});

test('write-state: attempt and reruns are the writer\'s own, and a patch that sends them is ignored', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  const result = verb(['write-state', `--state=${run.state}`],
    { nodes: { draft: { status: 'running', attempt: 9 }, 'review-approval': { reruns: { 'send-back': 'review' } } } });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stderr, /workflow\.nodes\.draft\.attempt/);
  assert.match(result.stderr, /workflow\.nodes\.review-approval\.reruns/);
  const nodes = readState(run).workflow.nodes;
  assert.equal(Object.hasOwn(nodes.draft, 'attempt'), false);
  assert.deepEqual(nodes['review-approval'].reruns, { 'send-back': 'draft' });
});

test('write-state: a later answer at a revised gate keeps the revise decisions before it', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  const revise = { option: 'send-back', answered_by: 'marek', at: '2026-01-05T09:00:00Z', attempt: 1, reruns: 'draft', note: 'Tighten the intro', actor: { kind: 'person', id: 'marek' } };
  write(run, { node_summaries: { 'review-approval': { decisions: [revise] } } });
  const answer = { option: 'publish-draft', answered_by: 'marek', at: '2026-01-05T10:00:00Z', actor: { kind: 'person', id: 'marek' } };
  reach(run, { nodes: { 'review-approval': { status: 'completed' } }, node_summaries: { 'review-approval': { decisions: [answer] } } });
  // Each answer gains the label it was chosen by and who chose it, on the way in.
  const folded = decision => ({ ...decision, decision: decision.option === 'send-back' ? 'Send back with notes' : 'Publish', by: 'operator' });
  assert.deepEqual(readState(run).node_summaries['review-approval'].decisions, [folded(revise), folded(answer)]);

  // Re-sending the whole list does not duplicate it.
  write(run, { node_summaries: { 'review-approval': { decisions: [revise, answer] } } });
  assert.deepEqual(readState(run).node_summaries['review-approval'].decisions, [folded(revise), folded(answer)]);
});

test('write-state: a reset node recorded skipped with no summary drops its earlier summary and lists node_summaries.<id>', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: true } } }, node_summaries: { draft: { summary: 'Drafted the guide.' } } });
  write(run, { nodes: { figures: { status: 'completed' }, 'side-note': { status: 'completed' } }, node_summaries: { figures: { summary: 'Drew two figures.' } } });
  write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed the draft.' } } });
  const revised = verb(['gate-revise', `--state=${run.state}`, '--node=review-approval', '--option=send-back'], { note: 'Drop the figures' });
  assert.equal(revised.code, 0, revised.stderr);
  write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Drafted it again.' } } });

  const result = write(run, { nodes: { figures: { status: 'skipped' } } });
  const lines = result.stdout.split('\n');
  assert.ok(lines.includes('node_summaries.figures'), result.stdout);
  assert.equal(lines.includes('node_summaries.figures.status'), false, result.stdout);
  assert.equal(result.stderr, '');
  const state = readState(run);
  assert.equal(state.workflow.nodes.figures.status, 'skipped');
  assert.equal(Object.hasOwn(state.node_summaries, 'figures'), false);
  assert.equal(state.node_summaries.draft.summary, 'Drafted it again.', 'only the skipped node\'s summary goes');
});

test('write-state: a revised gate its guard then skips keeps the revise decision its summary records', t => {
  const run = scratch(t);
  freeze(run, { definition: path.join(FIXTURES, 'definitions/optional-step.yml') });
  const answer = option => ({ decisions: [{ option, answered_by: OPERATOR, at: '2026-01-05T09:00:00Z' }] });
  const specified = option => {
    write(run, { nodes: { specification: { status: 'completed' } }, node_summaries: { specification: { summary: 'Wrote the specification.' } } });
    write(run, { nodes: { 'specification-approval': { status: 'completed' } }, node_summaries: { 'specification-approval': answer(option) } });
  };
  specified('continue-to-audit');
  write(run, { nodes: { audit: { status: 'completed' } }, node_summaries: { audit: { summary: 'Audited: one gap.' } } });
  const revised = verb(['gate-revise', `--state=${run.state}`, '--node=audit-approval', '--option=redo-specification'], { note: 'Close the gap' });
  assert.equal(revised.code, 0, revised.stderr);
  specified('continue-to-planning');

  const result = write(run, { nodes: { audit: { status: 'skipped' }, 'audit-approval': { status: 'skipped' } } });
  const lines = result.stdout.split('\n');
  assert.ok(lines.includes('node_summaries.audit'), result.stdout);
  assert.ok(lines.includes('node_summaries.audit-approval.status'), result.stdout);
  const summaries = readState(run).node_summaries;
  assert.equal(Object.hasOwn(summaries, 'audit'), false, 'the audit\'s earlier summary is dropped');
  assert.deepEqual(summaries['audit-approval'].decisions.map(item => item.option), ['redo-specification'], 'the person\'s revise stays on record');
});

test('write-state: at its first attempt a node recorded skipped keeps the summary it wrote, its status mirrored as today', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Drafted the guide.' } } });
  write(run, { node_summaries: { figures: { summary: 'Not needed for this guide.' } } });
  const result = write(run, { nodes: { figures: { status: 'skipped' } } });
  const lines = result.stdout.split('\n');
  assert.ok(lines.includes('node_summaries.figures.status'), result.stdout);
  assert.equal(lines.includes('node_summaries.figures'), false, result.stdout);
  assert.equal(readState(run).node_summaries.figures.summary, 'Not needed for this guide.');
});

// ---------------------------------------------------------------------------
// a node summary merges field by field, and the user's answers are history
// ---------------------------------------------------------------------------

/** An in-node answer as a node records it. */
function answered(id, answer, asRecommended = true) {
  return { decision: answer, by: 'operator', answered_by: 'marek', via: 'terminal', question_id: id, question: `Which ${id}?`, answer, as_recommended: asRecommended };
}

/** A step's stored decisions less the time the writer stamped, which every person's answer carries and nothing else does. */
function untimed(decisions) {
  return decisions.map(item => {
    assert.equal(typeof item.at === 'string', item.by === 'operator', `${item.decision}: an answer carries its time, a decision of the run none`);
    const { at: _at, ...rest } = item;
    return rest;
  });
}

/** A decision as the writer stores it: an operator answer given at the terminal credited to its person as `actor`. */
function credited(item) {
  return item?.by === 'operator' && item.via === 'terminal' && !item.actor ? { ...item, actor: { kind: 'person', id: item.answered_by } } : item;
}

test('write-state: a step that runs again keeps its earlier documents still on disk; artifacts merge by path, and null clears them', t => {
  const run = scratch(t);
  freeze(run);
  const report = id => `implementation/group-reports/group-${id}.md`;
  for (const id of ['1', '2', 'r1']) {
    fs.mkdirSync(path.join(run.dir, 'implementation', 'group-reports'), { recursive: true });
    fs.writeFileSync(path.join(run.dir, report(id)), `# Group ${id}\n`);
  }
  const listed = () => readState(run).node_summaries.analysis.artifacts.map(item => (typeof item === 'string' ? item : item.path));
  write(run, { node_summaries: { analysis: { summary: 'Two groups.', artifacts: [
    { path: report('1'), label: null, html: null, role: 'evidence' },
    { path: report('2'), label: null, html: null, role: 'evidence' },
  ] } } });
  // The re-run after a revise lists only the report it wrote, and one it sends again.
  write(run, { node_summaries: { analysis: { summary: 'The revise group.', artifacts: [
    { path: report('r1'), label: null, html: null, role: 'evidence' },
    { path: report('2'), label: 'Group 2 again', html: null, role: 'evidence' },
  ] } } });
  assert.deepEqual(listed(), [report('1'), report('2'), report('r1')], 'held entries keep their place, new ones follow');
  assert.equal(readState(run).node_summaries.analysis.artifacts[1].label, 'Group 2 again', 'an entry sent again takes its new form');
  // A held entry whose file is gone leaves the list.
  fs.rmSync(path.join(run.dir, report('1')));
  write(run, { node_summaries: { analysis: { artifacts: [{ path: report('r1'), label: null, html: null, role: 'evidence' }] } } });
  assert.deepEqual(listed(), [report('2'), report('r1')]);
  write(run, { node_summaries: { analysis: { artifacts: null } } });
  assert.equal(readState(run).node_summaries.analysis.artifacts ?? null, null, 'null clears the list');
});

test('write-state: a later write retagging one risk keeps the summary, the artifacts and every answer', t => {
  const run = scratch(t);
  freeze(run);
  const answers = [answered('scope', 'Tags only'), answered('ids', 'Keep ids'), answered('csv', 'Strict CRLF', false), answered('copy', 'Return copies')];
  write(run, {
    nodes: { analysis: { status: 'completed' } },
    node_summaries: {
      analysis: {
        headline: 'The store returns live notes.',
        summary: 'Mapped the store.',
        decisions: [{ decision: 'Tags live in the store', by: 'run' }, ...answers],
        risks: [{ risk: 'update() returns the live note', tag: 'open', change: 'return a copy' }],
        artifacts: [{ path: 'analysis/report.md', label: 'Report', html: null, role: 'primary' }],
      },
    },
  });
  const before = readState(run).node_summaries.analysis;

  // A later node settles the risk and sends only that field, as the resolved-risk rule has it.
  const result = write(run, { node_summaries: { analysis: { risks: [{ risk: 'update() returns the live note', tag: 'resolved' }] } } });
  assert.equal(result.code, 0, result.stderr);
  const after = readState(run).node_summaries.analysis;
  assert.deepEqual(after.risks, [{ risk: 'update() returns the live note', tag: 'resolved', point: before.risks[0].point }], 'the field sent replaces that field whole, and the point keeps its name');
  for (const field of ['headline', 'summary', 'decisions', 'artifacts', 'status']) {
    assert.deepEqual(after[field], before[field], `${field} is kept`);
  }
});

test('write-state: a write of a node\'s decisions keeps the answers it leaves out, and a re-asked question replaces its own', t => {
  const run = scratch(t);
  freeze(run);
  const first = [{ decision: 'Patch the tokenizer', by: 'run' }, answered('scope', 'Tags only'), answered('csv', 'Strict CRLF', false)];
  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'First pass.', decisions: first } } });

  // The node runs again: it records what it settled this time and asks one question again.
  const again = [{ decision: 'Patch the lexer instead', by: 'run' }, answered('csv', 'LF')];
  write(run, { node_summaries: { analysis: { summary: 'Second pass.', decisions: again } } });
  assert.deepEqual(untimed(readState(run).node_summaries.analysis.decisions), [answered('scope', 'Tags only'), ...again].map(credited),
    'the unasked answer is kept ahead of the new list; the re-asked one is replaced; the run\'s own decision is replaced');

  // Sending the whole list again duplicates nothing.
  write(run, { node_summaries: { analysis: { decisions: readState(run).node_summaries.analysis.decisions } } });
  assert.deepEqual(untimed(readState(run).node_summaries.analysis.decisions), [answered('scope', 'Tags only'), ...again].map(credited));
});

test('write-state: answers sharing one question_id are different answers when their questions differ', t => {
  const run = scratch(t);
  freeze(run);
  // One id on every question of a page, as a model may write it.
  const onPage = (question, answer) => ({ ...answered('clarifications', answer), question: `${question}?` });
  const first = [onPage('Which scope', 'Tags only'), onPage('Which ids', 'Keep ids'), onPage('Which line endings', 'Strict CRLF'), onPage('Which copies', 'Return copies')];
  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'First pass.', decisions: first } } });

  // The node runs again and asks one of the four again.
  const again = [onPage('Which line endings', 'LF')];
  write(run, { node_summaries: { analysis: { summary: 'Second pass.', decisions: again } } });
  assert.deepEqual(untimed(readState(run).node_summaries.analysis.decisions), [first[0], first[1], first[3], ...again].map(credited),
    'the three not asked again are kept; the re-asked one is replaced by its new answer');
});

test('write-state: an exact re-ask replaces its answer, with or without a question_id', t => {
  const run = scratch(t);
  freeze(run);
  const bare = (question, answer) => ({ decision: answer, by: 'operator', answered_by: 'marek', via: 'terminal', question, answer, as_recommended: true });
  const first = [answered('csv', 'Strict CRLF', false), bare('Which scope?', 'Tags only'), bare('Which ids?', 'Keep ids')];
  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'First pass.', decisions: first } } });

  const again = [answered('csv', 'LF'), bare('Which scope?', 'Tags and notes')];
  write(run, { node_summaries: { analysis: { summary: 'Second pass.', decisions: again } } });
  assert.deepEqual(untimed(readState(run).node_summaries.analysis.decisions), [first[2], ...again].map(credited),
    'the same id and question replaces; the same question text replaces an answer that has no id, whatever was answered');
});

test('write-state: a gate answer written flat on the summary is folded into its decisions', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  const result = reach(run, {
    nodes: { 'review-approval': { status: 'completed' } },
    node_summaries: { 'review-approval': { answer: 'publish-draft', answered_by: 'user', at: '2026-01-05T10:00:00Z' } },
  });
  assert.equal(result.code, 0, result.stderr);
  const summary = readState(run).node_summaries['review-approval'];
  assert.deepEqual(summary.decisions, [{
    option: 'publish-draft', answered_by: OPERATOR, via: 'terminal', at: '2026-01-05T10:00:00Z', decision: 'Publish', by: 'operator',
    actor: { kind: 'person', id: OPERATOR },
  }]);
  for (const field of ['answer', 'answered_by', 'at']) assert.equal(Object.hasOwn(summary, field), false, `no flat ${field} is left`);
});

test('write-state: a flat answer that is not one of the gate\'s options is refused like any other', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  const result = refused(run, { node_summaries: { 'review-approval': { answer: 'ship-it' } } });
  assert.match(result.stderr, /state-gate-option-unknown/);
});

test('write-state: an answer naming nobody, or a placeholder, is stamped with the operator; a name is kept', t => {
  const run = scratch(t);
  freeze(run);
  const asked = (id, who) => ({ decision: 'Yes', by: 'operator', question_id: id, question: 'Proceed?', answer: 'Yes', ...(who === undefined ? {} : { answered_by: who }) });
  write(run, {
    node_summaries: { analysis: { decisions: [asked('a'), asked('b', 'user'), asked('c', 'Operator'), asked('d', 'you'), asked('e', '@marek'), { decision: 'Kept', by: 'run' }] } },
  });
  const stored = readState(run).node_summaries.analysis.decisions;
  assert.deepEqual(stored.slice(0, 4).map(item => [item.answered_by, item.via]), Array(4).fill([OPERATOR, 'terminal']));
  assert.equal(stored[4].answered_by, '@marek', 'a name the answer carries is kept');
  assert.deepEqual([stored[4].via, stored[4].actor], ['terminal', { kind: 'person', id: '@marek' }], 'and it was given at the terminal');
  assert.deepEqual(stored[5], { decision: 'Kept', by: 'run' }, 'a decision the run made names nobody');
});

// Under a dispatch driver nobody is asked inside a step, so an answer there
// naming nobody and carrying no via is the run's own call, credited by: run.
test('write-state: under a cockpit or a dispatch driver an answer naming nobody is the run\'s; a via it carries is kept', t => {
  for (const kind of ['cockpit', 'dispatch']) {
    const run = scratch(t);
    freeze(run, { orchestrator: { driver: { kind, cwd: '/work' } } });
    const asked = (id, via) => ({ decision: 'Yes', by: 'operator', question_id: id, question: 'Proceed?', answer: 'Yes', ...(via === undefined ? {} : { via }) });
    write(run, { node_summaries: { analysis: { decisions: [asked('a'), asked('b', 'terminal')] } } });
    const stored = readState(run).node_summaries.analysis.decisions;
    assert.deepEqual(stored.map(item => [item.by, item.answered_by, item.via]), [['run', undefined, undefined], ['operator', OPERATOR, 'terminal']], kind);
  }
});

test('write-state: a gate answer under a cockpit or a dispatch driver is stamped with that driver', t => {
  for (const kind of ['cockpit', 'dispatch']) {
    const run = scratch(t);
    freeze(run, { definition: REVISE, orchestrator: { driver: { kind, cwd: '/work' } } });
    const result = reach(run, {
      nodes: { 'review-approval': { status: 'completed' } },
      node_summaries: { 'review-approval': { decisions: [{ option: 'publish-draft' }] } },
    });
    assert.equal(result.code, 0, result.stderr);
    const [stored] = readState(run).node_summaries['review-approval'].decisions;
    assert.deepEqual([stored.answered_by, stored.via], [OPERATOR, kind], kind);
  }
});

test('write-state: under a terminal driver an answer naming nobody is stamped terminal', t => {
  const run = scratch(t);
  freeze(run, { orchestrator: { driver: { kind: 'terminal' } } });
  write(run, { node_summaries: { analysis: { decisions: [{ decision: 'Yes', by: 'operator', question_id: 'a', question: 'Proceed?', answer: 'Yes' }] } } });
  const [stored] = readState(run).node_summaries.analysis.decisions;
  assert.deepEqual([stored.answered_by, stored.via], [OPERATOR, 'terminal']);
});

test('write-state: a dispatch driver\'s dispatch_id survives the freeze and every later write; a driver without one gains none', t => {
  for (const driver of [{ kind: 'dispatch', cwd: '/work', dispatch_id: 'd-0001' }, { kind: 'dispatch', cwd: '/work' }]) {
    const run = scratch(t);
    freeze(run, { orchestrator: { driver } });
    assert.deepEqual(readState(run).orchestrator.driver, driver, 'after the freeze');
    for (const patch of [
      { nodes: { analysis: { status: 'running' } } },
      { orchestrator: { options: { html_output: false } } },
      { node_summaries: { analysis: { decisions: [{ decision: 'Yes', by: 'operator', question_id: 'a', question: 'Proceed?', answer: 'Yes' }] } } },
    ]) {
      const result = write(run, patch);
      assert.equal(result.code, 0, result.stderr);
      assert.deepEqual(readState(run).orchestrator.driver, driver, JSON.stringify(patch));
    }
    assert.equal(scanState(fs.readFileSync(run.state, 'utf8')).driverKind, 'dispatch');
  }
});

// ---------------------------------------------------------------------------
// typed summary items: headline, decisions by source, risks by tag, roles, metrics
// ---------------------------------------------------------------------------

/** The `run-decision-unreasoned` warning lines of a write, in order. */
const unreasoned = result => result.stderr.split('\n').filter(line => line.startsWith('warning: run-decision-unreasoned:'));

test('write-state: a by: run decision that names nothing lands with a warning, never a refusal', t => {
  const run = scratch(t);
  freeze(run);
  const result = write(run, { node_summaries: { analysis: { decisions: [
    { decision: 'Removal marks the entry instead of erasing it, with restore and no confirmation prompt', by: 'run' },
  ] } } });
  assert.deepEqual(unreasoned(result), [
    'warning: run-decision-unreasoned:analysis — one decision recorded by: run names nothing that settles it: '
    + '"Removal marks the entry instead of erasing it, with restore and no confirmation…". The write landed as sent. '
    + 'A step settles only what the code, a project standard, a project document or an earlier answer decides, or housekeeping, '
    + 'and names it as the item\'s rationale; a recommendation or a finding belongs in summary, and a choice is asked or kept as an open risk '
    + '(references/in-node-questions.md § A fact is what no answer would change). Send node_summaries.analysis.decisions again, corrected.',
  ]);
  assert.deepEqual(readState(run).node_summaries.analysis.decisions.map(each => each.decision), [
    'Removal marks the entry instead of erasing it, with restore and no confirmation prompt',
  ], 'the item is recorded as sent');
});

test('write-state: several bare by: run decisions are one warning, counting them and quoting the first', t => {
  const run = scratch(t);
  freeze(run);
  const result = write(run, { node_summaries: { analysis: { decisions: [
    { decision: 'Names match exactly, case included', by: 'run', rationale: 'The store compares names as stored (src/store.js).', question_id: 'clarifications-name-matching' },
    { decision: 'Targeted commands with explicit ids', by: 'run' },
    'Only strict local times',
    { decision: 'Triggers as well as code checks', rationale: '   ' },
  ] } } });
  const lines = unreasoned(result);
  assert.equal(lines.length, 1, result.stderr);
  assert.match(lines[0], /^warning: run-decision-unreasoned:analysis — 3 decisions recorded by: run name nothing that settles them, the first "Targeted commands with explicit ids"\. /);
  assert.equal(readState(run).node_summaries.analysis.decisions.length, 4, 'every item landed');
});

test('write-state: a decision that names what settles it, or that the run did not settle, draws no warning', t => {
  const run = scratch(t);
  freeze(run);
  const result = write(run, { node_summaries: { analysis: { decisions: [
    { decision: 'A new migration adds an index on task names', by: 'run', rationale: 'The database query standard requires an index for a new filter.', question_id: 'clarifications-task-index' },
    { decision: 'User guide off', by: 'default', question_id: 'user-docs' },
    { decision: 'A stale heading was a typo', by: 'audit' },
    { decision: 'Keep the public API', by: 'operator', question_id: 'clarifications-api', question: 'Keep the public API?', answer: 'Keep it', as_recommended: true },
    'defaulted: scope-decisions -> Keep display-only',
    { decision: 'Continue as is', by: 'run', actor: { kind: 'host', id: 'copilot' }, question_id: 'next-pass' },
  ] } } });
  assert.deepEqual(unreasoned(result), [], result.stderr);
});

test('write-state: a bare by: run decision the node already holds warns once, and a corrected list replaces it', t => {
  const run = scratch(t);
  freeze(run);
  const bare = { decision: 'Soft delete with restore', by: 'run' };
  assert.equal(unreasoned(write(run, { node_summaries: { analysis: { decisions: [bare] } } })).length, 1);
  assert.deepEqual(unreasoned(write(run, { node_summaries: { analysis: { summary: 'Three gaps.', decisions: [bare] } } })), [],
    'the same list sent again with the closing fields says nothing new');
  const corrected = write(run, { node_summaries: { analysis: {
    summary: 'Three gaps. Soft delete with restore is recommended.',
    decisions: [],
    risks: [{ risk: 'Soft delete with restore is taken if you continue', tag: 'open', change: 'erase the entry instead' }],
  } } });
  assert.deepEqual(unreasoned(corrected), []);
  const entry = readState(run).node_summaries.analysis;
  assert.deepEqual(entry.decisions ?? [], [], 'the recommendation is no longer listed as decided');
  assert.equal(entry.risks[0].change, 'erase the entry instead');
});

test('write-state: decision_areas is refused in any shape but one map per area, on a node summary', t => {
  const run = scratch(t);
  freeze(run);
  for (const patch of [
    { node_summaries: { analysis: { decision_areas: ['gather', 'synthesize'] } } },
    { node_summaries: { analysis: { decision_areas: 'storage' } } },
    { node_summaries: { analysis: { decision_areas: [{ alternatives_count: 3 }] } } },
  ]) {
    const result = refused(run, patch);
    assert.match(result.stderr, /state-summary-item-invalid/);
  }
  const areas = [{ area: 'Storage', alternatives_count: 3, chosen_approach: 'Keep the Map private' }];
  assert.equal(write(run, { node_summaries: { analysis: { decision_areas: areas } } }).code, 0);
});

test('write-state: a summary takes a headline, typed decisions and risks, artifact roles and metrics, and keeps them as sent', t => {
  const run = scratch(t);
  freeze(run);
  const summary = {
    status: 'completed',
    headline: 'Two gaps found; the tokenizer patch closes both.',
    summary: 'Two gaps found in the parser.',
    decisions: [
      'Patch the tokenizer',
      { decision: 'Strict CRLF', by: 'operator', answered_by: 'marek', at: '2026-10-05T16:30:02Z', via: 'terminal', question_id: 'csv-line-endings',
        question: 'Which line endings?', answer: 'Strict CRLF', recommended: 'LF', as_recommended: false },
      { decision: 'Run the audit', by: 'default', question_id: 'audit-opt-in' },
      { decision: 'Reject null elements', by: 'audit', rationale: 'audit finding, settled', triage: { mode: 'consult' } },
    ],
    risks: ['open: the corpus is thin', { risk: 'A null element still throws', tag: 'open', change: 'treat it like a missing tag' }, { risk: 'Ships under 1.0.0', tag: 'tradeoff' }],
    artifacts: [{ path: 'analysis/report.md', label: 'Report', html: null, role: 'primary' }],
    metrics: [{ label: 'Tests', value: 40, of: 40 }, { label: 'Coverage', value: '92', unit: '%' }],
    fixes_applied: [{ finding: 'The parser dropped a trailing comma', change: 'Kept the comma' }, { change: 'Trimmed the tag once' }, 'released the lock'],
  };
  const result = write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: summary } });
  assert.equal(result.code, 0, result.stderr);
  const stored = readState(run).node_summaries.analysis;
  assert.equal(stored.headline, summary.headline);
  assert.deepEqual(stored.decisions, summary.decisions.map(credited), 'every item kept as sent, strings included; a terminal answer gains its actor');
  assert.deepEqual(stored.fixes_applied, summary.fixes_applied, 'a fix kept as sent, whichever of its two it names');
  const [text, open, tradeoff] = summary.risks;
  assert.deepEqual(stored.risks, [text, { ...open, point: pointName(open) }, tradeoff], 'an open point gains its name');
  assert.deepEqual(stored.metrics, summary.metrics);
  assert.equal(stored.artifacts[0].role, 'primary');
});

for (const [label, entry, at] of [
  ['an unknown decision source', { summary: 'S.', decisions: [{ decision: 'x', by: 'agent' }] }, /decisions\[0\]\.by is "agent", which is not one of operator, run, audit, default/],
  ['an unknown risk tag', { summary: 'S.', risks: [{ risk: 'x', tag: 'blocker' }] }, /risks\[0\]\.tag is "blocker", which is not one of open, tradeoff, followup, stop, resolved, later\. /],
  ['a risk object with no tag', { summary: 'S.', risks: [{ risk: 'x' }] }, /risks\[0\]\.tag is null/],
  ['an empty headline', { summary: 'S.', headline: '  ' }, /headline is "  ", which is not one non-empty sentence on one line, at most 220 characters/],
  ['a headline that is not text', { summary: 'S.', headline: 42 }, /headline is 42, which is not one non-empty sentence/],
  ['a metric with no value', { summary: 'S.', metrics: [{ label: 'Tests' }] }, /metrics\[0\] is/],
  ['an as_recommended that is not a boolean', { summary: 'S.', decisions: [{ decision: 'x', by: 'operator', as_recommended: 'yes' }] }, /as_recommended is "yes"/],
  ['fixes that are not a list', { summary: 'S.', fixes_applied: 'released the lock' }, /fixes_applied is "released the lock", which is not a list of \{finding, change\}/],
  ['a fix naming neither what was wrong nor what changed', { summary: 'S.', fixes_applied: [{ finding: 'x', change: 'y' }, { issue: 'z' }] }, /fixes_applied\[1\] is \{"issue":"z"\}, which is not a \{finding, change\} map/],
]) {
  test(`refusal: state-summary-item-invalid — ${label}`, t => {
    const run = scratch(t);
    freeze(run);
    const result = refused(run, { node_summaries: { analysis: entry } });
    assert.match(result.stderr, /^state-summary-item-invalid: node_summaries\.analysis\./);
    assert.match(result.stderr, at);
    assert.match(result.stderr, /Nothing was written/);
  });
}

// cosmetic faults: written with a note instead of refused

test('write-state: a headline over 220 characters is cut at the last sentence that fits, with a note', t => {
  const run = scratch(t);
  freeze(run);
  const first = `The parser now reads every form the old one did, ${'and more '.repeat(10).trim()}.`;
  const headline = `${first} ${'Then the writer follows suit. '.repeat(6).trim()}`;
  assert.ok(headline.length > 220 && first.length <= 220);
  const result = write(run, { node_summaries: { analysis: { summary: 'S.', headline } } });
  assert.match(result.stderr, /^note: fitted the supplied node_summaries\.analysis\.headline to one line of at most 220 characters, cut at a sentence/m);
  const stored = readState(run).node_summaries.analysis.headline;
  assert.ok(stored.length <= 220);
  assert.ok(headline.startsWith(stored) && stored.endsWith('.'), stored);
});

test('write-state: a headline with no sentence end that fits is cut at a word; one spanning lines is folded', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { node_summaries: { analysis: { summary: 'S.', headline: 'word '.repeat(60) } } });
  const cut = readState(run).node_summaries.analysis.headline;
  assert.ok(cut.length <= 220 && cut.endsWith('…'), cut);
  const folded = write(run, { node_summaries: { analysis: { headline: 'Two gaps found;\nthe patch closes both.' } } });
  assert.match(folded.stderr, /^note: fitted the supplied node_summaries\.analysis\.headline/m);
  assert.equal(readState(run).node_summaries.analysis.headline, 'Two gaps found; the patch closes both.');
});

test('write-state: an artifact role no reader knows is dropped with a note, the artifact kept; a known role stays', t => {
  const run = scratch(t);
  freeze(run);
  const result = write(run, { node_summaries: { analysis: { summary: 'S.', artifacts: [
    { path: 'analysis/report.md', label: 'Report', role: 'primary' },
    { path: 'analysis/notes.md', label: 'Notes', role: 'support' },
  ] } } });
  assert.match(result.stderr, /^note: dropped the role "support" of node_summaries\.analysis\.artifacts\[1\], which is not one of primary, review, evidence, log; the artifact is listed with no role$/m);
  const [kept, dropped] = readState(run).node_summaries.analysis.artifacts;
  assert.equal(kept.role, 'primary');
  assert.equal(dropped.path, 'analysis/notes.md');
  assert.equal(dropped.label, 'Notes');
  assert.ok(!Object.hasOwn(dropped, 'role'), JSON.stringify(dropped));
});

test('write-state: a headline that already fits is kept as sent, with no note', t => {
  const run = scratch(t);
  freeze(run);
  const result = write(run, { node_summaries: { analysis: { summary: 'S.', headline: 'All four groups landed.' } } });
  assert.doesNotMatch(result.stderr, /fitted/);
});

test('write-state: a headline holding YAML indicators is written double-quoted and reads back as sent', t => {
  const run = scratch(t);
  freeze(run);
  const cases = [
    ['Approved: continue to close-out.', 'Approved: continue to close-out.'],
    ['Two gaps # both closed', 'Two gaps # both closed'],
    ['- a leading dash', '- a leading dash'],
    ['The "quoted" and the \'single\' word', 'The "quoted" and the \'single\' word'],
    ['Line one: cut\nline two', 'Line one: cut line two'],
  ];
  for (const [headline, expected] of cases) {
    write(run, { node_summaries: { analysis: { summary: 'S.', headline } } });
    const lines = fs.readFileSync(run.state, 'utf8').split('\n');
    assert.ok(lines.includes(`    headline: ${quotedText(expected)}`), headline);
    assert.equal(readState(run).node_summaries.analysis.headline, expected, headline);
  }
});

test('write-state: a closing patch takes a summary, headline and risk holding quotes or brackets, and each reads back as sent', t => {
  const texts = ['The "Save" button is fixed', 'The \u201cSave\u201d button is fixed', '[UI] "Save" is renamed', '[a, b]'];
  for (const text of texts) {
    const run = scratch(t);
    freeze(run);
    write(run, {
      task: { status: 'failed' },
      nodes: { analysis: { status: 'failed' } },
      node_summaries: { analysis: { summary: text, headline: text, risks: [{ risk: text, tag: 'open' }] } },
    });
    const doc = readState(run);
    assert.equal(doc.task.status, 'failed', text);
    assert.equal(doc.node_summaries.analysis.summary, text);
    assert.equal(doc.node_summaries.analysis.headline, text);
    assert.equal(doc.node_summaries.analysis.risks[0].risk, text);
  }
});

test('write-state: the run\'s own context block sent top-level is written as context, with a note', t => {
  const run = scratch(t);
  freeze(run);
  const result = write(run, { task_context: { risk_level: 'low' }, nodes: { analysis: { status: 'running' } } });
  assert.match(result.stderr, /^note: wrote the supplied task_context as context, the patch key that writes this run's context block/m);
  const state = readState(run);
  assert.equal(state.task_context.risk_level, 'low');
  assert.equal(state.workflow.nodes.analysis.status, 'running', 'the rest of the patch lands');
});

const NESTED_NOTE = block => new RegExp(`^note: wrote the keys sent under context\\.${block} as ${block}'s own keys: context already writes this run's ${block}; send them directly under context$`, 'm');

test('write-state: the run\'s own context block named again inside context has its keys written as the block\'s, with a note', t => {
  const run = scratch(t);
  freeze(run);
  const result = write(run, { context: { task_context: { risk_level: 'low', scope: ['api', 'cli'] }, owner: 'dana' }, nodes: { analysis: { status: 'running' } } });
  assert.match(result.stderr, NESTED_NOTE('task_context'));
  const changed = result.stdout.trim().split('\n');
  for (const key of ['task_context.risk_level', 'task_context.scope', 'task_context.owner']) assert.ok(changed.includes(key), `${key} in ${changed}`);
  assert.ok(!changed.includes('task_context.task_context'), String(changed));
  const state = readState(run);
  assert.deepEqual(state.task_context, { owner: 'dana', risk_level: 'low', scope: ['api', 'cli'] }, 'the key sent beside it stays, and nothing is nested');
  assert.equal(state.workflow.nodes.analysis.status, 'running', 'the rest of the patch lands');

  // Sent as it should be, the write carries no such note.
  assert.doesNotMatch(write(run, { context: { risk_level: 'high' } }).stderr, /own keys/);
});

test('write-state: the nested block is one rule for every run: a workflow of its own name, and the block sent top-level', t => {
  const own = scratch(t);
  const { patch } = freezePatch({ definition: DECLARED, inputs: { subject: 'acme-api' } });
  // In the freeze write itself, where the name comes from the patch.
  assert.match(write(own, { ...patch, context: { survey_context: { risk_level: 'low' } } }).stderr, NESTED_NOTE('survey_context'));
  assert.deepEqual(readState(own).survey_context, { risk_level: 'low' });

  const run = scratch(t);
  freeze(run);
  const both = write(run, { task_context: { task_context: { risk_level: 'low' } } });
  assert.match(both.stderr, /^note: wrote the supplied task_context as context/m);
  assert.match(both.stderr, NESTED_NOTE('task_context'));
  assert.deepEqual(readState(run).task_context, { risk_level: 'low' });

  // The retired mirror is dropped from the nested map as from any other.
  const mirror = write(run, { context: { task_context: { phase_summaries: { analysis: {} }, scope: 'api' } } });
  assert.match(mirror.stderr, /phase_summaries/);
  assert.deepEqual(readState(run).task_context, { risk_level: 'low', scope: 'api' });
});

test('write-state: only a map under the run\'s own block name is taken as the block; anything else stays a key as sent', t => {
  const run = scratch(t);
  freeze(run);
  // Another block's name is a key of this run's block, and a value that is no map is no block.
  for (const context of [{ research_context: { research_type: 'technical' } }, { task_context: 'low' }, { task_context: ['low'] }]) {
    const result = write(run, { context });
    assert.doesNotMatch(result.stderr, /own keys/, JSON.stringify(context));
    const [key, value] = Object.entries(context)[0];
    assert.deepEqual(readState(run).task_context[key], value, JSON.stringify(context));
  }
  // Null clears the key, which is how a copy an earlier write nested is removed.
  write(run, { context: { task_context: null } });
  assert.equal(readState(run).task_context.task_context, null);
});

test('refusal: a context key sent both under context and under the block named inside it', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { context: { scope: 'api' } });
  const result = refused(run, { context: { risk_level: 'high', task_context: { risk_level: 'low', scope: 'cli' } } });
  assert.match(result.stderr, /^state-patch-invalid: the patch sends risk_level twice, under context and under context\.task_context, which names the same block\. Nothing was written\. Send each key once, directly under context$/m);
});

test('refusal: another workflow\'s context block, or one sent beside context, is still an unknown key', t => {
  const run = scratch(t);
  freeze(run);
  const before = fs.readFileSync(run.state, 'utf8');
  for (const patch of [
    { research_context: { research_type: 'technical' } },
    { task_context: { risk_level: 'low' }, context: { risk_level: 'high' } },
    { task_contxt: { risk_level: 'low' } },
  ]) {
    const result = refused(run, patch);
    assert.match(result.stderr, /^state-patch-unknown-key\b/, JSON.stringify(patch));
  }
  assert.equal(fs.readFileSync(run.state, 'utf8'), before);
});

test('write-state: a gate answer gains the label it was chosen by and who chose it; one sent typed is kept', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'S.' } } });
  write(run, { nodes: { approval: { status: 'completed' } }, node_summaries: { approval: { decisions: [{ option: 'continue', answered_by: 'operator', at: '2026-01-05T09:05:00Z' }] } } });
  const [answer] = readState(run).node_summaries.approval.decisions;
  assert.equal(answer.option, 'continue');
  assert.equal(answer.by, 'operator');
  assert.equal(typeof answer.decision, 'string');
  assert.notEqual(answer.decision, '');
});

// ---------------------------------------------------------------------------
// a gate's values: recorded by the writer from the answer
// ---------------------------------------------------------------------------

const OPTIONAL_STEP = path.join(FIXTURES, 'definitions/optional-step.yml');

/** A run of the optional-step fixture with its specification written, its first gate the question now. */
function atSpecificationApproval(t) {
  const run = scratch(t);
  freeze(run, { definition: OPTIONAL_STEP });
  write(run, {
    nodes: { specification: { status: 'completed' } },
    node_summaries: { specification: { summary: 'Wrote the specification.' } },
  });
  return run;
}

test('freeze: a gate whose continues set values records each option\'s map, beside its reruns', t => {
  const run = scratch(t);
  freeze(run, { definition: OPTIONAL_STEP });
  const gate = readState(run).workflow.nodes['specification-approval'];
  assert.deepEqual(gate.sets, { 'continue-to-audit': { audit_enabled: true }, 'continue-to-planning': { audit_enabled: false } });
  assert.deepEqual(gate.reruns, { 'revise-specification': 'specification' });
  assert.equal(readState(run).workflow.nodes['audit-approval'].sets, undefined, 'a gate whose continue sets nothing records no sets');
  assert.match(fs.readFileSync(run.state, 'utf8'), /specification-approval: \{kind: gate, status: pending, needs: \[specification\], reruns: \{[^}]*\}, sets: \{/);
});

test('write-state: an answer records the values the chosen continue sets on the gate', t => {
  for (const [option, value] of [['continue-to-audit', true], ['continue-to-planning', false]]) {
    const run = atSpecificationApproval(t);
    write(run, {
      nodes: { 'specification-approval': { status: 'completed' } },
      node_summaries: { 'specification-approval': { answer: option } },
    });
    assert.deepEqual(readState(run).workflow.nodes['specification-approval'].values, { audit_enabled: value }, option);
  }
});

test('write-state: the gate values land when the answer and the status arrive in two writes', t => {
  const run = atSpecificationApproval(t);
  write(run, { node_summaries: { 'specification-approval': { decisions: [{ option: 'continue-to-planning' }] } } });
  assert.equal(readState(run).workflow.nodes['specification-approval'].values, undefined, 'a gate still pending holds none');
  write(run, { nodes: { 'specification-approval': { status: 'completed' } } });
  assert.deepEqual(readState(run).workflow.nodes['specification-approval'].values, { audit_enabled: false });
  // A later write to the gate keeps them.
  write(run, { nodes: { 'specification-approval': { status: 'completed' } } });
  assert.deepEqual(readState(run).workflow.nodes['specification-approval'].values, { audit_enabled: false });
});

test('refusal: state-gate-values-sent — a caller sending values on a gate', t => {
  const run = atSpecificationApproval(t);
  const result = refused(run, {
    nodes: { 'specification-approval': { status: 'completed', values: { audit_enabled: true } } },
    node_summaries: { 'specification-approval': { answer: 'continue-to-planning' } },
  });
  assert.match(result.stderr, /^state-gate-values-sent: this write sends values for the gate specification-approval, and a gate's values are the writer's own/);
});

test('write-state: a gate sent sets has them dropped and noted like any writer field', t => {
  const run = atSpecificationApproval(t);
  const result = verb(['write-state', `--state=${run.state}`],
    { nodes: { 'specification-approval': { status: 'running', sets: { 'continue-to-audit': { audit_enabled: false } } } } });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stderr, /workflow\.nodes\.specification-approval\.sets/);
  assert.deepEqual(readState(run).workflow.nodes['specification-approval'].sets['continue-to-audit'], { audit_enabled: true });
});

test('write-state: a skipped gate with sets records every value it could set false', t => {
  const run = atSpecificationApproval(t);
  write(run, { nodes: { 'specification-approval': { status: 'skipped' } } });
  assert.deepEqual(readState(run).workflow.nodes['specification-approval'].values, { audit_enabled: false });
});

test('gate-revise: a revise that resets an answered gate clears the values it recorded', t => {
  const run = atSpecificationApproval(t);
  write(run, {
    nodes: { 'specification-approval': { status: 'completed' } },
    node_summaries: { 'specification-approval': { answer: 'continue-to-audit' } },
  });
  write(run, { nodes: { audit: { status: 'completed' } }, node_summaries: { audit: { summary: 'Audited the specification.' } } });
  const result = verb(['gate-revise', `--state=${run.state}`, '--node=audit-approval', '--option=redo-specification'], { note: 'Narrow the scope' });
  assert.equal(result.code, 0, result.stderr);
  const gate = readState(run).workflow.nodes['specification-approval'];
  assert.equal(gate.status, 'pending');
  assert.equal(gate.values, undefined, 'the reset gate holds no values until it is answered again');
  assert.deepEqual(gate.sets['continue-to-planning'], { audit_enabled: false }, 'its sets survive the reset');
});

test('write-state: a closing node may recommend a continue of the gate that waits on it', t => {
  const run = scratch(t);
  freeze(run, { definition: OPTIONAL_STEP });
  write(run, {
    nodes: { specification: { status: 'completed' } },
    node_summaries: { specification: { summary: 'Wrote it.', recommends: { option: 'continue-to-audit', reason: 'asked for when the run started' } } },
  });
  assert.deepEqual(readState(run).node_summaries.specification.recommends, { option: 'continue-to-audit', reason: 'asked for when the run started' });
});

test('write-state: a closing node may recommend a revise of the gate that waits on it', t => {
  const run = scratch(t);
  freeze(run, { definition: OPTIONAL_STEP });
  write(run, {
    nodes: { specification: { status: 'completed' } },
    node_summaries: { specification: { summary: 'Wrote it.', recommends: { option: 'revise-specification', reason: 'two agreed points are missing' } } },
  });
  assert.deepEqual(readState(run).node_summaries.specification.recommends, { option: 'revise-specification', reason: 'two agreed points are missing' });
});

test('refusal: state-summary-item-invalid — a recommends naming no continue or revise of the gate that waits on the node, or with no reason', t => {
  const cases = [
    [{ option: 'stop-here', reason: 'nothing to audit' }, /recommends is "stop-here", which is not a continue or a revise option of the gate that waits on specification, which offers continue-to-audit, continue-to-planning, revise-specification/],
    [{ option: 'continue-on', reason: 'r' }, /which is not a continue or a revise option of the gate that waits on specification/],
    [{ option: 'continue-to-audit' }, /whose reason is one non-empty sentence on one line/],
    [{ option: 'continue-to-audit', reason: 'two\nlines' }, /whose reason is one non-empty sentence on one line/],
    ['continue-to-audit', /an \{option, reason\} map naming the option recommended and why/],
  ];
  for (const [recommends, pattern] of cases) {
    const run = scratch(t);
    freeze(run, { definition: OPTIONAL_STEP });
    const result = refused(run, { node_summaries: { specification: { summary: 'Wrote it.', recommends } } });
    assert.match(result.stderr, /^state-summary-item-invalid: node_summaries\.specification\.recommends is /);
    assert.match(result.stderr, pattern, JSON.stringify(recommends));
  }
  const run = scratch(t);
  freeze(run, { definition: OPTIONAL_STEP });
  const planning = refused(run, { node_summaries: { planning: { summary: 'Planned.', recommends: { option: 'continue-on', reason: 'r' } } } });
  assert.match(planning.stderr, /no gate waits on planning with a continue or a revise option to recommend/);
});

// ---------------------------------------------------------------------------
// task.status: in progress from the freeze, and from the first step's start
// for a state frozen without it
// ---------------------------------------------------------------------------

/** A run frozen from a patch that sends no task status. */
function freezeUnstarted(run, options = {}) {
  const { patch, graph } = freezePatch(options);
  delete patch.task.status;
  write(run, patch);
  return graph;
}

/** The state file as a run frozen before the freeze recorded a status left it. */
function withoutTaskStatus(run) {
  const text = fs.readFileSync(run.state, 'utf8');
  const stripped = text.replace(/^(task:\n(?: {2}.*\n)*?) {2}status: .*\n/m, '$1');
  assert.notEqual(stripped, text, 'the freeze recorded a status to strip');
  fs.writeFileSync(run.state, stripped);
  assert.equal(readState(run).task.status, undefined);
}

test('task status: the freeze records the run in progress when its patch sends no status', t => {
  const run = scratch(t);
  freezeUnstarted(run);
  assert.equal(readState(run).task.status, 'in_progress');
  write(run, { nodes: { analysis: { status: 'running' } } });
  assert.equal(readState(run).task.status, 'in_progress', 'the first step leaves it as it is');
});

test('task status: a state frozen without one still resumes, and its first step start records the run in progress', t => {
  const run = scratch(t);
  freezeUnstarted(run);
  withoutTaskStatus(run);
  const resumed = verb(['resume-check', `--state=${run.state}`, '--no-open']);
  assert.equal(resumed.code, 0, resumed.stderr);
  const check = JSON.parse(resumed.stdout);
  assert.equal(check.ok, true);
  assert.equal(check.status, null, 'resume-check reports what the file holds');
  write(run, { context: { note: 'before any step' } });
  assert.equal(readState(run).task.status, undefined, 'a write that starts no step leaves it unset');
  const result = write(run, { nodes: { analysis: { status: 'running' } } });
  assert.equal(readState(run).task.status, 'in_progress');
  assert.match(result.stdout, /task\.status/, 'the write names what it changed');
});

test('task status: a recorded pending reads as not started, and a step written straight to its end also starts the run', t => {
  const run = scratch(t);
  freeze(run, { task: { status: 'pending' } });
  write(run, { nodes: { analysis: { status: 'completed' } } });
  assert.equal(readState(run).task.status, 'in_progress');
});

test('task status: a status the patch sends wins, and an ending is never overwritten by a later step write', t => {
  for (const ending of ['completed', 'failed', 'stopped']) {
    const run = scratch(t);
    freezeUnstarted(run);
    write(run, { task: { status: ending }, nodes: { analysis: { status: ending === 'stopped' ? 'stopped' : ending } } });
    assert.equal(readState(run).task.status, ending, `${ending}: the patch's own status wins`);
    write(run, { nodes: { approval: { status: 'skipped' } } });
    assert.equal(readState(run).task.status, ending, `${ending}: a later step write leaves the ending`);
  }
});

test('task status: a sub-run records itself in progress at its own freeze, as a top-level run does', t => {
  const parent = scratch(t);
  freezeUnstarted(parent);
  write(parent, { nodes: { analysis: { status: 'completed' }, approval: { status: 'completed' }, implementation: { status: 'completed' }, research: { status: 'running' } } });
  const child = sibling(parent, { type: 'research', name: '2026-01-05-open-questions' });
  const graph = freezeUnstarted(child, {
    definition: path.join(ENGINE_DIR, 'workflows/research.yml'),
    task: { title: 'Open questions' },
    inputs: { question: 'What did the implementation leave open?', embedded: true },
    orchestrator: { driver: { kind: 'terminal' }, parent: { run: parent.path, node: 'research' } },
  });
  assert.equal(readState(child).task.status, 'in_progress', 'its own freeze records it');
  write(child, { nodes: { [graph.nodes[0].id]: { status: 'running' } } });
  assert.equal(readState(child).task.status, 'in_progress');
  assert.equal(readState(parent).task.status, 'in_progress');
});

test('write-state: a double quote in a state value is still refused — prose is spelled only in a dispatch envelope', t => {
  const run = scratch(t);
  freeze(run);
  const result = verb(['write-state', `--state=${run.state}`], { orchestrator: { options: { note: 'the "Save" button' } } });
  assert.equal(result.code, 1);
  assert.match(result.stdout + result.stderr, /value-not-flow-safe/);
});

// The `next:` line: a write that completes or skips a node ends with the node
// due next, or with the closing patch once nothing is left.

/** The `next:` lines a write printed on stdout. */
const nextLines = stdout => stdout.split('\n').filter(line => line.startsWith('next: '));

test('next: a completing write ends with the node due next, by its title, after a blank line', t => {
  const run = scratch(t);
  freeze(run);
  const result = verb(['write-state', `--state=${run.state}`], { nodes: { analysis: { status: 'completed' } } });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /\n\nnext: approval \(Approve the scope\) — run node-brief for it\n$/);
  assert.equal(nextLines(result.stdout).length, 1);
  // A node with no display title is named by its humanized id.
  write(run, { nodes: { approval: { status: 'completed' } } });
  const after = verb(['write-state', `--state=${run.state}`], { nodes: { implementation: { status: 'completed' } } });
  assert.deepEqual(nextLines(after.stdout), ['next: research (Research) — run node-brief for it']);
});

test('next: none once the last node ends, and no line on the closing patch or on a write that ends no node', t => {
  const run = scratch(t);
  freeze(run);
  const started = verb(['write-state', `--state=${run.state}`], { nodes: { analysis: { status: 'running' } } });
  assert.deepEqual(nextLines(started.stdout), [], 'a start ends no node');
  write(run, { nodes: { analysis: { status: 'completed' } } });
  write(run, { nodes: { approval: { status: 'completed' } } });
  write(run, { nodes: { implementation: { status: 'completed' } } });
  const last = verb(['write-state', `--state=${run.state}`], { nodes: { research: { status: 'skipped' } } });
  assert.equal(last.code, 0, last.stderr);
  assert.match(last.stdout, /\n\nnext: none — write the closing patch with task.status, then run run-complete\n$/);
  const closing = verb(['write-state', `--state=${run.state}`], { task: { status: 'completed' } });
  assert.deepEqual(nextLines(closing.stdout), [], 'the closing patch is the write the line asked for');
});

test('next: a write that leaves only a waiting step prints no next line', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { nodes: { analysis: { status: 'completed' } } });
  write(run, { nodes: { approval: { status: 'completed' } } });
  const result = verb(['write-state', `--state=${run.state}`], { nodes: { implementation: { status: 'completed' }, research: { status: 'waiting' } } });
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(nextLines(result.stdout), [], result.stdout);
});

// ---------------------------------------------------------------------------
// A run that ends stopped or failed records the nodes it never ran stopped
// ---------------------------------------------------------------------------

/** A development run at its gap checkpoint, mockups off and no reproducible defect. */
function atGapApproval(t) {
  const run = scratch(t);
  freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } });
  reach(run, { nodes: { 'gap-analysis': { status: 'completed', values: { has_reproducible_defect: false, mockups_needed: false, risk_level: 'low' } } } });
  return run;
}

/** Every node the run has not recorded an end for, sent `skipped`. */
function skippingTheRest(run) {
  const nodes = readState(run).workflow.nodes;
  return Object.fromEntries(Object.keys(nodes).filter(id => nodes[id].status === 'pending').map(id => [id, { status: 'skipped' }]));
}

test('stop close: the nodes a stop left unexecuted, sent skipped, are recorded stopped; one a false guard took off the path keeps skipped', t => {
  const run = atGapApproval(t);
  const stop = write(run, { nodes: { 'gap-approval': { status: 'completed' } }, node_summaries: { 'gap-approval': { decisions: [{ option: 'stop-development' }] } } });
  assert.match(stop.stdout, /^next: none — gap-approval was answered with a stop: write the closing patch with task\.status stopped and every node not yet run stopped, then run run-complete$/m);

  const rest = skippingTheRest(run);
  const close = write(run, { task: { status: 'stopped' }, nodes: rest });
  const nodes = readState(run).workflow.nodes;
  for (const id of ['ui-mockups', 'mockup-approval', 'tdd-red', 'tdd-red-approval']) {
    assert.equal(nodes[id].status, 'skipped', `${id}: its false guard keeps it off the path`);
  }
  for (const id of ['specification', 'specification-approval', 'planning', 'implementation']) {
    assert.equal(nodes[id].status, 'stopped', `${id}: still on the path, so the stop leaves it stopped`);
  }
  assert.deepEqual(Object.keys(rest).filter(id => !['skipped', 'stopped'].includes(nodes[id].status)), []);
  assert.match(close.stderr, /^note: recorded specification, .*specification-approval.* stopped, not skipped: a run that ends stopped records each node it never ran stopped$/m);
  assert.equal(readState(run).task.status, 'stopped');

  const complete = verb(['run-complete', `--state=${run.state}`]);
  assert.equal(complete.code, 0, complete.stderr);
  assert.match(complete.stdout, /^run stopped: gap-approval - /m);
  assert.match(complete.stdout, /RUN-COMPLETE\n$/);
  const resumed = verb(['resume-check', `--state=${run.state}`, '--no-open']);
  assert.equal(JSON.parse(resumed.stdout).status, 'stopped');
});

test('stop close: a failed close records its unexecuted nodes stopped too, and a node that already ended keeps its record', t => {
  const run = atGapApproval(t);
  write(run, { nodes: { 'gap-approval': { status: 'completed' } }, node_summaries: { 'gap-approval': { decisions: [{ option: 'continue-past-analysis' }] } } });
  const close = write(run, { task: { status: 'failed' }, nodes: { 'gap-approval': { status: 'skipped' }, specification: { status: 'skipped' }, 'specification-approval': { status: 'skipped' } } });
  const nodes = readState(run).workflow.nodes;
  assert.equal(nodes['gap-approval'].status, 'completed', 'an answered checkpoint keeps its answer');
  assert.equal(nodes.specification.status, 'stopped');
  assert.equal(nodes['specification-approval'].status, 'stopped');
  assert.match(close.stderr, /^note: recorded specification, specification-approval stopped, not skipped: a run that ends failed records each node it never ran stopped; kept gap-approval completed as recorded: a node that already ended keeps its record when the run ends$/m);
});

test('stop close: a skip in a write that does not end the run stopped or failed is recorded as sent', t => {
  const run = atGapApproval(t);
  write(run, { nodes: { 'gap-approval': { status: 'completed' } }, node_summaries: { 'gap-approval': { decisions: [{ option: 'continue-past-analysis' }] } } });
  const result = write(run, { nodes: { specification: { status: 'skipped' } } });
  assert.equal(readState(run).workflow.nodes.specification.status, 'skipped');
  assert.doesNotMatch(result.stderr, /stopped, not skipped/);
});

// ---------------------------------------------------------------------------
// the host at the freeze: --host, else the tree's stamp
// ---------------------------------------------------------------------------

const delegationOf = run => readState(run).orchestrator.options.delegation;
const CODEX_RECORD = { mode: 'nested', depth: 2, source: 'codex default' };

test('host at the freeze: --host names the host the run records, with no note; with none the tree\'s stamp', t => {
  for (const [typed, source] of [
    ['codex', 'codex default'],
    ['copilot', 'copilot default'],
    ['claude', 'claude default'],
    [null, 'claude default'],
  ]) {
    const run = scratch(t);
    const args = ['write-state', `--state=${run.state}`, ...(typed === null ? [] : [`--host=${typed}`])];
    const result = verb(args, freezePatch().patch, { CODEX_SESSION_ID: 'codex-session-1' });
    const label = `--host=${typed}`;
    assert.equal(result.code, 0, `${label}: ${result.stderr}`);
    assert.equal(result.stderr, '', label);
    assert.equal(delegationOf(run).source, source, label);
  }
});

test('host at the freeze: a --host that names no host is a usage error at exit 2, nothing written', t => {
  for (const typed of ['otherhost', 'Codex', '']) {
    const run = scratch(t);
    const result = verb(['write-state', `--state=${run.state}`, `--host=${typed}`], freezePatch().patch);
    assert.equal(result.code, 2, `${typed}: ${result.stderr}`);
    assert.match(result.stderr, new RegExp(`--host is claude, copilot, codex, agy or opencode, not "${typed}"`));
    assert.equal(fs.existsSync(run.state), false, typed);
  }
});

test('host after the freeze: a retried start and a later write never change the recorded host', t => {
  const run = scratch(t);
  const { patch } = freezePatch();
  const frozen = verb(['write-state', `--state=${run.state}`, '--host=codex'], patch);
  assert.equal(frozen.code, 0, frozen.stderr);

  // A retried start: the freeze patch sent again into a file that already holds its workflow.
  const retried = verb(['write-state', `--state=${run.state}`, '--host=copilot'], patch);
  assert.equal(retried.code, 0, retried.stderr);
  assert.doesNotMatch(retried.stderr, /overruled/);
  assert.deepEqual(delegationOf(run), CODEX_RECORD);

  const later = verb(['write-state', `--state=${run.state}`, '--host=claude'], { nodes: { analysis: { status: 'running' } } });
  assert.equal(later.code, 0, later.stderr);
  assert.doesNotMatch(later.stderr, /overruled/);
  assert.deepEqual(delegationOf(run), CODEX_RECORD);
});

test('host at the freeze: the edition check follows the tree\'s stamp, not --host, so a --host=codex freeze on the source tree is checked too', t => {
  const own = `maister@${JSON.parse(fs.readFileSync(path.join(ENGINE_DIR, '../../../../.claude-plugin/marketplace.json'), 'utf8')).name}`;
  const config = path.join(scratch(t).root, 'claude-config');
  fs.mkdirSync(config, { recursive: true });
  fs.writeFileSync(path.join(config, 'settings.json'), JSON.stringify({ enabledPlugins: { [own]: true, 'maister@other-edition': true } }));
  for (const typed of [null, 'codex']) {
    const refused = scratch(t);
    const args = ['write-state', `--state=${refused.state}`, ...(typed === null ? [] : [`--host=${typed}`])];
    const collision = verb(args, freezePatch().patch, { CLAUDE_CONFIG_DIR: config, CODEX_SESSION_ID: 'codex-session-1' });
    assert.equal(collision.code, 1, collision.stderr);
    assert.match(collision.stderr, /^edition-collision: /, `--host=${typed}`);
    assert.equal(fs.existsSync(refused.state), false, `--host=${typed}`);
  }
});

test('host at the freeze (codex build): with no --host the run records Codex, and the edition check, which reads Claude Code\'s settings, is not run', t => {
  const own = `maister@${JSON.parse(fs.readFileSync(path.join(ENGINE_DIR, '../../../../.claude-plugin/marketplace.json'), 'utf8')).name}`;
  const config = path.join(scratch(t).root, 'claude-config');
  fs.mkdirSync(config, { recursive: true });
  fs.writeFileSync(path.join(config, 'settings.json'), JSON.stringify({ enabledPlugins: { [own]: true, 'maister@other-edition': true } }));
  const codex = scratch(t);
  const landed = runScript(codexEngine(), ['write-state', `--state=${codex.state}`], freezePatch().patch, { CLAUDE_CONFIG_DIR: config, CODEX_SESSION_ID: 'codex-session-1' });
  assert.equal(landed.code, 0, landed.stderr);
  assert.doesNotMatch(landed.stderr, /edition-collision/);
  assert.deepEqual(delegationOf(codex), CODEX_RECORD);
});

test('the write-state usage line and the script\'s header name the five hosts', () => {
  const usage = verb(['write-state'], '', {});
  assert.equal(usage.code, 2, usage.stderr);
  assert.match(usage.stderr, /\[--host=<claude, copilot, codex, agy or opencode>, at the freeze\]/);
  const header = fs.readFileSync(path.join(ENGINE_DIR, 'scripts/workflow.mjs'), 'utf8').split(/\r?\n/);
  assert.ok(header.some(line => line.includes('--host at the freeze (claude, copilot, codex, agy or opencode), optional')));
});
