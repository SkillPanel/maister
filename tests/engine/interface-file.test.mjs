import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { FIXTURES, ROOT, freeze, run, scratch, variantRoot, verb, write } from '../helpers.mjs';
import { parse } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state-read.mjs';
import { writeMockupInput } from '../mockup-input.mjs';

// The interface file each plugin tree carries is generated from its code
// (tools/interface.mjs) and is what a consumer diffs between two pins. These
// tests hold the gate-request builders to the keys it declares, keep the
// committed files fresh, and show that regeneration alone picks up a change.

const GENERATOR = path.join(ROOT, 'tools/interface.mjs');
const SOURCE = path.join(ROOT, 'plugins/maister');
const VARIANT = variantRoot();
const INTERFACE = JSON.parse(fs.readFileSync(path.join(SOURCE, 'interface.json'), 'utf8'));

/**
 * Every way `value` departs from `declaration`: a key it does not declare, a
 * required key missing, a type or a value it does not allow. A checkpoint is
 * checked against the declaration of its own kind.
 */
function departures(value, declaration, where = 'request') {
  const found = [];
  if (!typeAllowed(value, declaration.type)) return [`${where}: ${JSON.stringify(value)} is not ${declaration.type}`];
  if (declaration.values && !declaration.values.includes(value)) found.push(`${where}: ${JSON.stringify(value)} is not one of ${declaration.values.join(', ')}`);
  if (declaration.see === 'checkpoint') {
    const keys = INTERFACE.checkpoint.keys[value.kind];
    if (!keys) return [`${where}: the checkpoint kind ${JSON.stringify(value.kind)} is not declared`];
    return [...found, ...departures(value, { type: 'object', keys }, where)];
  }
  if (declaration.keys && isMap(value)) {
    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(declaration.keys, key)) found.push(`${where}.${key}: not declared`);
      else found.push(...departures(value[key], declaration.keys[key], `${where}.${key}`));
    }
    for (const [key, spec] of Object.entries(declaration.keys)) {
      if (spec.required && !Object.hasOwn(value, key)) found.push(`${where}.${key}: required and missing`);
    }
  }
  if (declaration.items && Array.isArray(value)) {
    value.forEach((item, index) => found.push(...departures(item, declaration.items, `${where}[${index}]`)));
  }
  return found;
}

const isMap = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function typeAllowed(value, type) {
  return type.split('|').some(each => ({
    string: typeof value === 'string',
    boolean: typeof value === 'boolean',
    integer: Number.isInteger(value),
    object: isMap(value),
    array: Array.isArray(value),
    null: value === null,
  })[each]);
}

const REQUEST = { type: 'object', keys: INTERFACE.gate_request.keys };

/** A run at a gate with a revise, whose closed node left an open risk with its change, so the revise carries a suggestion. */
function atRevisableGate(t) {
  const runDir = scratch(t);
  const definition = path.join(runDir.root, 'revisable.yml');
  fs.writeFileSync(definition, [
    'name: development', 'version: 1', 'nodes:',
    '  analysis: {uses: "direct:analysis", needs: []}',
    '  approval:', '    type: gate', '    needs: [analysis]', '    ask: "Direction ready?"',
    '    options:',
    '      continue-past-analysis: continue',
    '      refine: {effect: revise, reruns: analysis}',
    '      stop-development: stop', '',
  ].join('\n'));
  fs.writeFileSync(path.join(runDir.root, 'revisable.md'), '# Revisable workflow — node prose\n\n## `analysis`\n\nWrite the report.\n');
  freeze(runDir, { definition });
  write(runDir, {
    nodes: { analysis: { status: 'completed' } },
    node_summaries: { analysis: { summary: 'Two gaps found in the parser.', decisions: ['Patch the tokenizer'], risks: [{ risk: 'Section 2 is thin', tag: 'open', change: 'Expand section 2.' }] } },
  });
  return runDir;
}

/** A running node under a cockpit that carries question sets, and the set it asks, from the committed fixture. */
function askingNode(t) {
  const runDir = scratch(t);
  freeze(runDir, { orchestrator: { driver: { kind: 'cockpit', cwd: '/work', features: ['question-sets'] } } });
  write(runDir, { nodes: { analysis: { status: 'running' } } });
  const fixture = parse(fs.readFileSync(path.join(FIXTURES, 'gates/question-set.request.yml'), 'utf8'));
  const questions = JSON.parse(JSON.stringify(fixture.context.checkpoint.questions)).map(({ default: _default, ...question }) => question);
  const file = path.join(runDir.dir, '.state-patch.json');
  fs.writeFileSync(file, JSON.stringify({ questions }));
  return { runDir, file };
}

function requestAt(args) {
  const result = verb(['gate-brief', ...args, '--request']);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}

// ---------------------------------------------------------------------------
// the builders emit only what the file declares
// ---------------------------------------------------------------------------

test('a gate request, its options, suggestions, context and checkpoint carry only declared keys, every required one present', t => {
  const runDir = atRevisableGate(t);
  const request = requestAt([`--state=${runDir.state}`, '--node=approval']);
  const refine = request.options.find(option => option.id === 'refine');
  assert.ok(refine.suggestions.length > 0, 'the revise carries a suggestion, so the suggestion level is exercised');
  assert.equal(request.context.checkpoint.kind, 'gate');
  assert.deepEqual(departures(request, REQUEST), []);

  const again = requestAt([`--state=${runDir.state}`, '--node=approval', '--reask=refine']);
  assert.deepEqual(departures(again, REQUEST), [], 'a re-asked request has the same shape');
});

test('a question-set request and each of its questions carry only declared keys', t => {
  const { runDir, file } = askingNode(t);
  const request = requestAt([`--state=${runDir.state}`, '--node=analysis', `--patch-file=${file}`]);
  assert.equal(request.kind, 'question');
  assert.ok(request.questions.length > 1, 'the set level is exercised');
  assert.deepEqual(departures(request, REQUEST), []);

  // A question that carries sketches of its options and their gallery: both are declared.
  const set = JSON.parse(fs.readFileSync(file, 'utf8'));
  const [first] = set.questions;
  for (const name of ['sketch.html', 'gallery.html']) fs.writeFileSync(path.join(runDir.dir, name), '<!doctype html>\n');
  first.sketches = [{ option: first.options[0].id, path: 'sketch.html' }, { option: first.options[1].id, path: 'sketch.html', section: 'second' }];
  first.gallery = 'gallery.html';
  fs.writeFileSync(file, JSON.stringify(set));
  const drawn = requestAt([`--state=${runDir.state}`, '--node=analysis', `--patch-file=${file}`]);
  assert.equal(drawn.questions[0].sketches.length, 2, 'the sketch level is exercised');
  assert.ok(drawn.questions[0].gallery);
  assert.deepEqual(departures(drawn, REQUEST), []);

  // A question for the step's technical person, the reader agreeing: its addressee is declared, with its one value.
  first.addressee = 'technical';
  first.reader = { verdict: 'agree', reason: 'No option changes what the product does.' };
  fs.writeFileSync(file, JSON.stringify(set));
  const marked = requestAt([`--state=${runDir.state}`, '--node=analysis', `--patch-file=${file}`]);
  assert.equal(marked.questions[0].addressee, 'technical', 'the addressee is exercised');
  assert.deepEqual(departures(marked, REQUEST), []);
  assert.deepEqual(INTERFACE.gate_request.keys.questions.items.keys.addressee, { type: 'string', required: false, values: ['technical'] });
});

test('control: a key the file does not declare, at the top or in an option, is caught, and so is a missing required key', t => {
  const runDir = atRevisableGate(t);
  const request = requestAt([`--state=${runDir.state}`, '--node=approval']);
  const undeclared = structuredClone(request);
  undeclared.unlisted = true;
  undeclared.options[0].colour = 'red';
  assert.deepEqual(departures(undeclared, REQUEST).sort(), ['request.options[0].colour: not declared', 'request.unlisted: not declared']);
  const missing = structuredClone(request);
  delete missing.question;
  assert.deepEqual(departures(missing, REQUEST), ['request.question: required and missing']);
  const retyped = structuredClone(request);
  retyped.multi_select = 'no';
  assert.deepEqual(departures(retyped, REQUEST), ['request.multi_select: "no" is not boolean']);
});

// ---------------------------------------------------------------------------
// the committed files are fresh
// ---------------------------------------------------------------------------

test('the committed interface file is what a fresh generation from its tree writes', () => {
  const result = run(GENERATOR, ['--root', SOURCE, '--check']);
  assert.equal(result.code, 0, result.stderr);
});

test('the variant\'s file differs from the source\'s only where the host does: its hooks and the tool names it calls', () => {
  const variant = JSON.parse(fs.readFileSync(path.join(VARIANT, 'interface.json'), 'utf8'));
  const differing = Object.keys(INTERFACE).filter(key => JSON.stringify(INTERFACE[key]) !== JSON.stringify(variant[key]));
  assert.deepEqual(differing.filter(key => key !== 'interface_version'), ['hooks', 'mcp']);
});

// ---------------------------------------------------------------------------
// regeneration picks up a change, and versions it
// ---------------------------------------------------------------------------

/** A scratch copy of the plugin tree, the committed interface file in it. */
function treeCopy(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-interface-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'maister');
  fs.cpSync(SOURCE, root, { recursive: true });
  return root;
}

function edit(file, from, to) {
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.includes(from), `${path.basename(file)} holds ${from}`);
  fs.writeFileSync(file, text.replace(from, to));
}

const engineFile = (root, relative) => path.join(root, 'skills/workflow-engine/scripts', relative);
const generated = root => JSON.parse(fs.readFileSync(path.join(root, 'interface.json'), 'utf8'));

test('regeneration alone picks up a verb\'s new flag and a new state key, and steps the minor version', t => {
  const root = treeCopy(t);
  edit(engineFile(root, 'workflow.mjs'), "'runner-step': { module: 'runner.mjs', flags: ['state', 'node', 'runner', 'answered'] },",
    "'runner-step': { module: 'runner.mjs', flags: ['state', 'node', 'runner', 'answered', 'binding'] },");
  edit(engineFile(root, 'lib/state.mjs'), "'provider', 'session'];", "'provider', 'session', 'binding'];");
  assert.equal(run(GENERATOR, ['--root', root, '--check']).code, 1, 'the committed file is now stale');
  const result = run(GENERATOR, ['--root', root]);
  assert.equal(result.code, 0, result.stderr);
  const description = generated(root);
  assert.ok(description.engine.verbs['runner-step'].flags.includes('binding'));
  assert.ok(description.state.node_keys.includes('binding'));
  const [major, minor] = INTERFACE.interface_version.split('.').map(Number);
  assert.equal(description.interface_version, `${major}.${minor + 1}`);
  assert.equal(run(GENERATOR, ['--root', root]).stdout.trim().split(' ').pop(), `${major}.${minor + 1}`, 'regenerating again keeps the version');
});

test('a removed verb steps the major version; a removed state key is refused until the state schema version moves', t => {
  const root = treeCopy(t);
  edit(engineFile(root, 'workflow.mjs'), "  'sync-plan': { module: 'plan-sync.mjs', flags: ['plan', 'state'] },\n", '');
  edit(engineFile(root, 'workflow.mjs'), "  'sync-plan': runSyncPlan,\n", '');
  assert.equal(run(GENERATOR, ['--root', root]).code, 0);
  const [major] = INTERFACE.interface_version.split('.').map(Number);
  assert.equal(generated(root).interface_version, `${major + 1}.0`);

  edit(engineFile(root, 'lib/state.mjs'), "'provider', 'session'];", "'provider'];");
  const refused = run(GENERATOR, ['--root', root]);
  assert.equal(refused.code, 2);
  assert.match(refused.stderr, /state shape changed \(state\.node_keys\[session\]\).*raise it in lib\/state\.mjs/);
  edit(engineFile(root, 'lib/state.mjs'), 'export const STATE_SCHEMA_VERSION = 1;', 'export const STATE_SCHEMA_VERSION = 2;');
  assert.equal(run(GENERATOR, ['--root', root]).code, 0);
  assert.equal(generated(root).state.schema_version, 2);
});

test('another wording of what a point\'s mark means steps the minor version, with the state schema version as it was', t => {
  const root = treeCopy(t);
  edit(engineFile(root, 'lib/interface-shapes.mjs'), 'What the point could do to somebody, as its step says', 'What the point could do to a person, as its step says');
  const result = run(GENERATOR, ['--root', root]);
  assert.equal(result.code, 0, result.stderr);
  const [major, minor] = INTERFACE.interface_version.split('.').map(Number);
  assert.equal(generated(root).interface_version, `${major}.${minor + 1}`);
});

// ---------------------------------------------------------------------------
// what each workflow declares about itself
// ---------------------------------------------------------------------------

test('each tree\'s file carries what a definition may declare and what each built-in says, with the name list left as it was', () => {
  const expected = {
    keys: {
      always_ask: { default: [], items: { type: 'string' }, required: false, type: 'array' },
      auto_continue: { default: [], items: { type: 'string' }, required: false, type: 'array' },
      changes_code: { default: false, required: false, type: 'boolean' },
      driven_auto_continue: { default: [], items: { type: 'string' }, required: false, type: 'array' },
      stages: { default: {}, required: false, type: 'object' },
    },
    builtins: {
      development: { always_ask: [], auto_continue: ['implementation-approval'], changes_code: true, driven_auto_continue: [], stages: {} },
      migration: { always_ask: [], auto_continue: [], changes_code: true, driven_auto_continue: [], stages: {} },
      'mockup-studio': { always_ask: [], auto_continue: [], changes_code: false, driven_auto_continue: [], stages: {} },
      performance: { always_ask: [], auto_continue: [], changes_code: true, driven_auto_continue: [], stages: {} },
      'product-design': { always_ask: ['brief-approval'], auto_continue: [], changes_code: false, driven_auto_continue: ['problem-approval'], stages: {} },
      research: { always_ask: [], auto_continue: [], changes_code: false, driven_auto_continue: [], stages: {} },
      'second-check': { always_ask: [], auto_continue: [], changes_code: false, driven_auto_continue: [], stages: {} },
    },
  };
  for (const root of [SOURCE, VARIANT]) {
    const file = JSON.parse(fs.readFileSync(path.join(root, 'interface.json'), 'utf8'));
    assert.deepEqual(file.workflow_declarations, expected, root);
    assert.deepEqual(file.workflows, Object.keys(expected.builtins), root);
  }
});

test('the section reads the definitions: a value that changed steps the major version, a new built-in the minor, and an unreadable one stops the build', t => {
  const [major, minor] = INTERFACE.interface_version.split('.').map(Number);
  const workflow = (root, name) => path.join(root, 'skills/workflow-engine/workflows', `${name}.yml`);

  const raised = treeCopy(t);
  edit(workflow(raised, 'research'), 'version: 1\n', 'version: 1\nchanges_code: true\n');
  assert.equal(run(GENERATOR, ['--root', raised]).code, 0);
  assert.equal(generated(raised).workflow_declarations.builtins.research.changes_code, true);
  assert.equal(generated(raised).interface_version, `${major + 1}.0`, 'a value that changed is a major step');

  const added = treeCopy(t);
  fs.writeFileSync(workflow(added, 'scratch-builtin'), 'name: scratch-builtin\nversion: 1\nchanges_code: true\nnodes: {}\n');
  assert.equal(run(GENERATOR, ['--root', added]).code, 0);
  assert.equal(generated(added).workflow_declarations.builtins['scratch-builtin'].changes_code, true);
  assert.equal(generated(added).interface_version, `${major}.${minor + 1}`, 'a new built-in only adds');

  const broken = treeCopy(t);
  fs.writeFileSync(workflow(broken, 'development'), 'name: [\n');
  const refused = run(GENERATOR, ['--root', broken]);
  assert.equal(refused.code, 2, 'an unreadable definition stops the build');
  assert.match(refused.stderr, /development\.yml/);
});

test('a file with no section yet, given the rest of today\'s, steps the minor version', t => {
  const root = treeCopy(t);
  const previous = generated(root);
  const [major, minor] = previous.interface_version.split('.').map(Number);
  delete previous.workflow_declarations;
  const baseline = path.join(root, 'previous-interface.json');
  fs.writeFileSync(baseline, JSON.stringify(previous));
  assert.equal(run(GENERATOR, ['--root', root, '--baseline', baseline]).code, 0);
  assert.equal(generated(root).interface_version, `${major}.${minor + 1}`);
});

// ---------------------------------------------------------------------------
// run through a symlinked path
// ---------------------------------------------------------------------------

/**
 * The repository reached through a symlink in a scratch directory, the way a
 * checkout under macOS /tmp (a link to /private/tmp) is reached. Node resolves
 * the link in a script's own URL but not in the path it was started by.
 */
function linkedRepo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-linked-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const link = path.join(dir, 'repo');
  fs.symlinkSync(ROOT, link, 'junction');
  return { dir, link };
}

test('started through a symlinked path, the generator writes the file, and --check still finds a stale one', t => {
  const { link } = linkedRepo(t);
  const linked = path.join(link, 'tools/interface.mjs');

  const root = treeCopy(t);
  fs.rmSync(path.join(root, 'interface.json'));
  const written = run(linked, ['--root', root]);
  assert.equal(written.code, 0, written.stderr);
  assert.ok(fs.existsSync(path.join(root, 'interface.json')), 'the file is written');
  const direct = treeCopy(t);
  fs.rmSync(path.join(direct, 'interface.json'));
  assert.equal(run(GENERATOR, ['--root', direct]).code, 0);
  assert.deepEqual(generated(root), generated(direct), 'the same file as a run started directly');

  const stale = treeCopy(t);
  edit(engineFile(stale, 'lib/state.mjs'), "'provider', 'session'];", "'provider', 'session', 'binding'];");
  assert.equal(run(linked, ['--root', stale, '--check']).code, 1, 'the stale file is caught');
});

test('started through a symlinked path, each lint reports what it reports when started directly', t => {
  const { dir, link } = linkedRepo(t);
  fs.writeFileSync(path.join(dir, 'bad.md'), '---\nname: bad: value\n---\n');
  fs.mkdirSync(path.join(dir, 'plugins/maister'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'plugins/maister/.mcp.json'), '{}\n');
  fs.writeFileSync(path.join(dir, 'twin.yml'), [
    'name: twin', 'version: 1', 'nodes:',
    '  analysis: {uses: "direct:analysis", needs: []}',
    '  first: {type: gate, needs: [analysis], ask: "Ready?", options: {go: continue, halt: stop}}',
    '  second: {type: gate, needs: [first], ask: "Ready?", options: {go: continue, halt: stop}}', '',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'twin.md'), '# Twin workflow — node prose\n\n## `analysis`\n\nWrite the report.\n');
  const lints = {
    'frontmatter-lint.mjs': [`--file=${path.join(dir, 'bad.md')}`],
    'browser-tool-lint.mjs': [`--root=${dir}`],
    'gate-title-lint.mjs': [`--definition=${path.join(dir, 'twin.yml')}`],
  };
  for (const [name, args] of Object.entries(lints)) {
    const direct = run(path.join(ROOT, 'tests', name), args);
    const linked = run(path.join(link, 'tests', name), args);
    assert.equal(direct.code, 1, `${name}: ${direct.stderr}`);
    assert.match(direct.stdout, /^FAIL: /, `${name} reports the finding`);
    assert.equal(linked.code, direct.code, `${name}: ${linked.stderr}`);
    assert.equal(linked.stdout, direct.stdout, name);
  }
});

// ---------------------------------------------------------------------------
// the refusals, by the verb that raises them
// ---------------------------------------------------------------------------

test('each refusal is listed under the verb that raises it, and not under one that only reads through it', () => {
  const refusals = verbName => INTERFACE.engine.verbs[verbName].refusals;
  for (const [verbName, code] of [
    ['write-state', 'state-non-canonical'], ['write-state', 'edition-collision'], ['gate-revise', 'revise-note-missing'],
    ['gate-brief', 'gate-brief-no-summary'], ['gate-request', 'gate-request-unavailable'], ['gate-request', 'gate-guard-false'],
    ['run-complete', 'closeout-unpublished'], ['runner-step', 'runner-step-not-running'], ['import', 'import-not-a-run'],
  ]) assert.ok(refusals(verbName).includes(code), `${verbName} raises ${code}`);
  assert.ok(!refusals('write-state').includes('gate-brief-no-summary'), 'the writer reads a gate\'s labels through gate-brief but never reports its refusal');
  assert.ok(!refusals('write-state').includes('dashboard-unwritable'), 'a projection the writer fails to publish is a warning, never a refusal');
  assert.ok(!refusals('gate-brief').includes('closeout-unpublished'));
});

/**
 * A stand-in for an edition's preparation module, refusing in the shapes a real
 * one would: a code in its own `errors` result, one through a `refuse` helper,
 * and one returned by a function of its own that it calls.
 */
const STAND_IN_PREPARER = `function refuse(code, message) {
  return { ok: false, lines: [], warnings: [], errors: [{ code, message: code + ': ' + message }] };
}

function nothingStaged(node) {
  return { ok: false, lines: [], warnings: [], errors: [{ code: 'stand-in-nothing-staged', message: 'stand-in-nothing-staged: nothing is staged for ' + node }] };
}

export function gatePrepare({ state, node, check }) {
  if (!state) return refuse('stand-in-no-run', 'no run was named');
  if (check) return { ok: false, lines: [], warnings: [], errors: [{ code: 'stand-in-check-failed', message: 'stand-in-check-failed: nothing was prepared for ' + node }] };
  if (node === 'empty') return nothingStaged(node);
  return { ok: true, lines: ['prepared: ' + node], warnings: [], errors: [] };
}
`;

test('in an edition that prepares gates, gate-prepare lists the preparation module\'s refusals beside the engine\'s own', t => {
  const root = treeCopy(t);
  fs.writeFileSync(engineFile(root, 'lib/gate-prepare.json'), `${JSON.stringify({ gate_kinds: ['code-approval'] })}\n`);
  fs.writeFileSync(engineFile(root, 'lib/gate-prepare.mjs'), STAND_IN_PREPARER);
  const result = run(GENERATOR, ['--root', root]);
  assert.equal(result.code, 0, result.stderr);
  const description = generated(root);
  const refusals = description.engine.verbs['gate-prepare'].refusals;
  for (const code of ['stand-in-check-failed', 'stand-in-no-run', 'stand-in-nothing-staged']) {
    assert.ok(refusals.includes(code), `the edition's module raises ${code}: ${refusals.join(', ')}`);
  }
  for (const code of ['gate-prepare-unavailable', 'gate-prepare-not-frozen', 'gate-prepare-not-a-gate', 'gate-prepare-kind-unlisted', 'gate-prepare-failed']) {
    assert.ok(refusals.includes(code), `the engine raises ${code}: ${refusals.join(', ')}`);
  }
  const [major] = INTERFACE.interface_version.split('.').map(Number);
  assert.equal(Number(description.interface_version.split('.')[0]), major, 'the edition\'s refusals add to the file; none is dropped');
});

test('write-state lists --next, and neither it nor node-brief lists a warning code the closing walk or the brief prints', () => {
  const warningCodes = ['next-skip-refused', 'next-walk-unsettled', 'next-brief-failed', 'node-brief-question-unbuilt'];
  for (const description of [INTERFACE, JSON.parse(fs.readFileSync(path.join(VARIANT, 'interface.json'), 'utf8'))]) {
    const verbs = description.engine.verbs;
    assert.ok(verbs['write-state'].flags.includes('next'), 'write-state takes --next');
    for (const verbName of ['write-state', 'node-brief']) {
      for (const code of warningCodes) assert.ok(!verbs[verbName].refusals.includes(code), `${verbName} lists ${code} as a refusal`);
    }
  }
});

test('every code the engine\'s shipped recovery tables name is raised by some verb in the file', () => {
  const raised = new Set(Object.values(INTERFACE.engine.verbs).flatMap(each => each.refusals));
  const dir = path.join(SOURCE, 'skills/workflow-engine');
  // `gate-request`'s own codes are raised by its gate module, which an edition without one does
  // not ship; the write table still gives each its row, for the edition that does. With the module
  // in the tree its codes are traced like any other.
  if (!fs.existsSync(path.join(dir, 'scripts/lib/gate.mjs'))) {
    for (const code of ['gate-request-invalid', 'gate-request-exists', 'gate-request-pending']) raised.add(code);
  }
  const files = [path.join(dir, 'SKILL.md'), ...fs.readdirSync(path.join(dir, 'references')).map(name => path.join(dir, 'references', name))];
  const missing = [];
  for (const file of files) {
    let inTable = false;
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (/^\| Refusal \|/.test(line)) { inTable = true; continue; }
      if (inTable && !line.startsWith('|')) inTable = false;
      if (!inTable) continue;
      for (const [, code] of (line.split('|')[1] ?? '').matchAll(/`([a-z][a-z0-9]*(?:-[a-z0-9]+)+)`/g)) {
        if (!raised.has(code)) missing.push(`${code} (${path.relative(dir, file)})`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

// ---------------------------------------------------------------------------
// the mockup studio's section
// ---------------------------------------------------------------------------

const STUDIO = path.join(SOURCE, 'skills/mockup-studio/scripts');
const WORKFLOWS = path.join(SOURCE, 'skills/workflow-engine/workflows');
const SHAPES_URL = pathToFileURL(path.join(STUDIO, 'lib/shapes.mjs')).href;
const DEFINITION_URL = pathToFileURL(path.join(SOURCE, 'skills/workflow-engine/scripts/lib/definition.mjs')).href;

test('the file names the mockup-studio workflow and every built-in workflow, at interface version 1.9 or later', () => {
  assert.equal(INTERFACE.mockup_studio.workflow, 'mockup-studio');
  assert.deepEqual(Object.keys(INTERFACE.mockup_studio.next_turn.inputs).sort(), ['against', 'fidelity', 'note', 'output_subdir', 'task_path']);
  assert.equal(INTERFACE.mockup_studio.next_turn.inputs.fidelity, "the previous run's values.fidelity, unless the new turn names one");
  // After a clickable turn the two texts above name the clickable version: the correction names the version built on.
  assert.deepEqual(INTERFACE.mockup_studio.next_turn.after_clickable, {
    against: 'latest in versions/index.json, which a clickable version never becomes; with no latest, the last entry of versions that has no clickable',
    fidelity: "the fidelity in versions/<against>/manifest.json, not the previous run's values.fidelity, unless the new turn names one",
  });
  assert.equal(INTERFACE.mockup_studio.next_turn.inputs.against, "the previous run's values.version, or latest in versions/index.json");
  assert.equal(INTERFACE.mockup_studio.inputs.fidelity.default, 'sketch', 'the definition keeps its default, a first turn\'s');
  const stems = fs.readdirSync(WORKFLOWS).filter(name => name.endsWith('.yml')).map(name => name.slice(0, -4)).sort();
  assert.deepEqual(INTERFACE.workflows, stems);
  for (const builtin of ['development', 'research', 'performance', 'migration', 'product-design', 'mockup-studio', 'second-check']) {
    assert.ok(INTERFACE.workflows.includes(builtin), `${builtin} is listed`);
  }
  const [major, minor] = INTERFACE.interface_version.split('.').map(Number);
  assert.ok(major > 1 || (major === 1 && minor >= 9), `interface_version ${INTERFACE.interface_version} is at least 1.9`);
});

test('the inputs and values mockup-studio.yml declares equal the shapes module in name, engine type, required flag and default', async () => {
  const { readDefinition } = await import(DEFINITION_URL);
  const { TURN_INPUTS, RUN_RECORD } = await import(SHAPES_URL);
  const { doc, errors } = readDefinition(path.join(WORKFLOWS, 'mockup-studio.yml'));
  assert.deepEqual(errors, []);

  const fromYaml = Object.fromEntries(Object.entries(doc.inputs).map(([name, spec]) => [name, { input_type: spec.type, required: spec.required, default: spec.default }]));
  const fromShapes = Object.fromEntries(Object.entries(TURN_INPUTS).map(([name, spec]) => [name, { input_type: spec.input_type, required: spec.required, default: spec.default }]));
  assert.deepEqual(fromShapes, fromYaml);

  assert.deepEqual(
    Object.fromEntries(Object.entries(RUN_RECORD.values).map(([name, spec]) => [name, spec.value_type])),
    JSON.parse(JSON.stringify(doc.nodes.turn.outputs.values)),
  );
  assert.deepEqual(Object.keys(RUN_RECORD.artifacts), Object.keys(doc.nodes.turn.outputs.artifacts));
  assert.equal(RUN_RECORD.artifacts.turn_result.path, doc.nodes.turn.outputs.artifacts.turn_result);

  // and the file carries what the module declares, with the engine type and the mapping
  for (const [name, spec] of Object.entries(TURN_INPUTS)) {
    const carried = INTERFACE.mockup_studio.inputs[name];
    assert.equal(carried.input_type, spec.input_type, name);
    assert.equal(carried.required, spec.required, name);
    assert.equal(carried.default, spec.default, name);
    assert.equal(carried.maps_to, spec.maps_to, name);
  }
  assert.equal(INTERFACE.mockup_studio.inputs.note.maps_to, 'turn.note');
  // the areas input: a path the workflow takes, not required, no default, the turn's own `areas`
  assert.equal(doc.inputs.areas.type, 'path');
  assert.equal(doc.inputs.areas.required, false);
  assert.equal(doc.inputs.areas.default, undefined);
  assert.deepEqual(INTERFACE.mockup_studio.inputs.areas, { input_type: 'path', required: false, type: 'string|null', maps_to: 'areas' });
  // the context input: a folder the workflow takes, not required, no default, forwarded to the turn as `context`
  assert.equal(doc.inputs.context.type, 'path');
  assert.equal(doc.inputs.context.required, false);
  assert.equal(doc.inputs.context.default, undefined);
  assert.deepEqual(INTERFACE.mockup_studio.inputs.context, { input_type: 'path', required: false, type: 'string|null', maps_to: 'context' });
  assert.equal(doc.nodes.turn.with.context, '${inputs.context}');
  assert.equal(doc.nodes.turn.with.areas, '${inputs.areas}');
});

test('the files real turn.mjs runs write depart from nothing the file declares', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-interface-studio-'));
  // On Windows a child that has just exited can hold the folder a moment longer: retry instead of failing on EBUSY.
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const task = path.join(root, '.maister', 'tasks', 'development', '2026-01-01-task');
  const out = path.join(task, 'analysis', 'mockups');
  fs.mkdirSync(task, { recursive: true });
  const turn = args => {
    const result = run(path.join(STUDIO, 'turn.mjs'), args, undefined, {}, root);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    return JSON.parse(result.stdout);
  };
  const record = path.join(root, '.maister', 'tasks', 'mockup-studio', 'run', 'turn-result.json');
  fs.mkdirSync(path.dirname(record), { recursive: true });

  for (const [index, screens] of [
    [0, [{ slug: 'home', title: 'Home', html: '<p>home</p>', css: 'p{}', annotations: [{ selector: 'p', note: 'hi' }] }]],
    [1, [{ slug: 'settings', title: 'Settings', html: '<p>settings</p>' }]],
  ]) {
    const started = turn(['begin', `--task-path=${task}`]);
    writeMockupInput(started.version_dir, { screens });
    turn(['finish', `--task-path=${task}`, `--version=${started.version}`, ...(index === 1 ? [`--record=${record}`] : [])]);
  }
  // The flat file of the html latest, read before the written turns below remove it; a version keeps none.
  const flatMockups = JSON.parse(fs.readFileSync(path.join(out, '.mockups.json'), 'utf8'));
  assert.equal(fs.existsSync(path.join(out, 'versions', 'v002', '.mockups.json')), false, 'finish writes no .mockups.json into a version');

  // a written turn, and a marked written turn on top of it
  const scopeRecord = path.join(root, '.maister', 'tasks', 'mockup-studio', 'scope-run', 'turn-result.json');
  fs.mkdirSync(path.dirname(scopeRecord), { recursive: true });
  for (const [index, text] of [
    [0, '# Inbox\n## In scope\n- Reply from the inbox\n- Bulk export\n'],
    [1, '# Inbox\n## In scope\n- [changed] Reply from the ticket view\n  - was: Reply from the inbox\n- [removed] Bulk export\n- [added] Snooze a ticket\n'],
  ]) {
    const started = turn(['begin', `--task-path=${task}`]);
    fs.writeFileSync(path.join(started.version_dir, 'scope.md'), text);
    writeMockupInput(started.version_dir, { note: 'a written scope', format: 'scope' });
    turn(['finish', `--task-path=${task}`, `--version=${started.version}`, ...(index === 1 ? [`--record=${scopeRecord}`] : [])]);
  }

  const declaredFile = (keys, label) => ({ type: 'object', keys, label });
  const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
  const studio = INTERFACE.mockup_studio;
  const written = read(path.join(out, 'versions', 'v004', 'manifest.json'));
  assert.equal(written.format, 'scope');
  assert.ok(written.sections.length > 0, 'the written manifest carries its sections');
  assert.deepEqual(read(path.join(out, 'versions', 'index.json')).versions.map(each => each.format), ['html', 'html', 'scope', 'scope']);
  const checks = [
    ['versions/index.json', read(path.join(out, 'versions', 'index.json')), studio.versions_index],
    ['manifest.json', read(path.join(out, 'versions', 'v002', 'manifest.json')), studio.manifest],
    ['.mockups.json', flatMockups, studio.mockups_json],
    ['turn-result.json', read(record), studio.returns],
    ['written manifest.json', written, studio.manifest],
    ['written turn-result.json', read(scopeRecord), studio.returns],
  ];

  // grounding.json, sealed over a project holding one source
  const pack = path.join(root, '.maister', 'docs', 'design-context');
  fs.mkdirSync(pack, { recursive: true });
  fs.writeFileSync(path.join(root, 'theme.css'), ':root { --a: 1; }\n');
  fs.writeFileSync(path.join(pack, '.sources.json'), JSON.stringify({ sources: [{ path: 'theme.css', kind: 'theme' }], images: [] }));
  turn(['ground-seal', `--pack=${pack}`, `--root=${root}`]);
  checks.push(['grounding.json', read(path.join(pack, 'grounding.json')), studio.grounding.keys]);

  for (const [label, value, keys] of checks) {
    assert.deepEqual(departures(value, declaredFile(keys), label), [], label);
  }
  assert.equal(read(path.join(pack, 'grounding.json')).schema_version, studio.grounding.schema_version);
});

test('the file declares the written scope as additions: the scope format, the optional entry format and manifest sections, and its layout', () => {
  const studio = INTERFACE.mockup_studio;
  assert.deepEqual(studio.formats, ['html', 'ascii', 'scope']);
  assert.deepEqual(studio.run_record.values.format.values, ['html', 'ascii', 'scope']);
  assert.deepEqual(studio.inputs.format.values, ['html', 'ascii', 'scope', null]);
  assert.deepEqual(studio.versions_index.versions.items.keys.format, { type: 'string', required: false, values: ['html', 'ascii', 'scope'] });
  const sections = studio.manifest.sections;
  assert.deepEqual([sections.type, sections.required], ['array', false]);
  assert.deepEqual(sections.items.keys, {
    slug: { type: 'string', required: true },
    title: { type: 'string', required: true },
    items: { type: 'integer', required: true },
    added: { type: 'integer', required: true },
    removed: { type: 'integer', required: true },
    changed: { type: 'integer', required: true },
  });
  assert.equal(studio.layout.versions.files.scope, 'versions/<version>/scope.md');
  assert.equal(studio.layout.flat.scope, 'scope.md');
  assert.match(studio.layout.scope_note, /scope\.md/);
});

test('the file keeps the per-version .mockups.json path and declares it a file only older versions carry', async () => {
  const studio = INTERFACE.mockup_studio;
  const { LAYOUT } = await import(SHAPES_URL);
  assert.equal(studio.layout.versions.files.mockups_json, 'versions/<version>/.mockups.json', 'the path is unchanged');
  assert.equal(typeof studio.layout.versions.legacy.mockups_json, 'string');
  assert.deepEqual(studio.layout.versions.legacy, LAYOUT.versions.legacy, 'published from the layout the scripts use');
  assert.match(studio.layout.versions.legacy.mockups_json, /finish writes it for no version now/);
});

test('the file declares an html sketch\'s version stylesheet and its transient drawing folder', async () => {
  const studio = INTERFACE.mockup_studio;
  const { LAYOUT } = await import(SHAPES_URL);
  assert.equal(studio.layout.versions.files.style_css, 'versions/<version>/style.css');
  assert.ok(studio.layout.versions.transient.includes('versions/<version>/.draw/'), 'the drawing folder is transient');
  assert.deepEqual(studio.layout.versions.transient, LAYOUT.versions.transient, 'published from the layout the scripts use');
});

test('the file is at interface version 4.14, the request\'s opening, first risk and left-out line removed, the gate checkpoint\'s grants removed and the request\'s ceiling added, and lists the rework request key, the question answer block and the two refusals that guard a change, a restyled carried mockup screen, the full suite a gate says is owed to CI, the suite results with the rule a scoped run followed, the mockup drawing agent, the draw-pages verb, the next and short flags, the handed-in ladder, the host block, the pack\'s references, the request key aliases, a screen\'s phone version, the gate-prepare verb, the main result display key, the git-unavailable refusals, a question\'s subject, the grounding plan and last build, the grounding pack\'s frame check, and the commit message check at a run\'s close, and the gates a definition continues by itself, the refusal of a run frozen in an undated folder, and the refusal of a gate answer block it cannot fold, and the requirement results of a verification with their refusal, and a workflow\'s stages with the freeze\'s stage refusals, and the requirements a later step checked, and the line an option\'s gallery card shows, and the context keys with the brief entry keys, and the open choices of a checkpoint with the opening check, and the gate-answer verb with its refusal, and a summary\'s outcome title, and the option outcomes, the opening checkpoint\'s headline and reason, and the checkpoint subjects a definition\'s display block gives, and the files a gate request carries after its review list, and the refusal of a question\'s triage that is not an object, and the steps an edition prepares before they close, and where a run\'s plan is and what an implementation step\'s next move carries, and the lines of a change with the reply to each, and the name of an open point, and the questions a checkpoint asks first and again, and the state digest with the refusals of a write that waited too long or was based on an older state, and the lines of a change approved while not done, with another reply on record, and which way an open choice leans, and the answers a sub-run hands over, and the link, result and points of a second check, and the question a risk was accepted under, and the marks, the proof and the unread fixes, and the points a check is given by name, the line of what was accepted and the sentence that takes it back, and a settled choice asked again', () => {
  assert.equal(INTERFACE.interface_version, '4.14');
  const { ask_again: again } = INTERFACE;
  assert.deepEqual(INTERFACE.engine.verbs[again.verb].flags, ['choice', 'node', 'patch-file', 'state']);
  for (const code of ['approval', 'run-settled', 'steers-run', 'risk', 'run-ended', 'subrun-running', 'answer-waiting', 'other-open', 'several-steps', 'record-changed', 'choice-unknown', 'choice-unsettled', 'choice-unclear', 'needs-person']) assert.ok(INTERFACE.engine.verbs[again.verb].refusals.includes(`ask-again-${code}`), code);
  assert.ok(INTERFACE.engine.verbs['write-state'].refusals.includes(again.held.code));
  assert.deepEqual(INTERFACE.state.reopened.entries, ['taken_back', 'answered', 'kept', 'stopped']);
  assert.equal(INTERFACE.gate_request.keys.questions.items.keys.earlier.required, false);
  assert.deepEqual(INTERFACE.gate_request.keys.context.keys.asked_text, { required: false, type: 'string' });
  for (const words of ['not to be shown', 'every point in it was in view', 'Send unread: true when one was not', 'is recorded first']) assert.ok(INTERFACE.gate_request.asked_text_note.includes(words), words);
  assert.deepEqual(INTERFACE.gate_answer.keys.unread, { required: false, type: 'boolean' });
  assert.match(INTERFACE.gate_answer.unread_note, /never accepts or answers one/);
  const { points } = INTERFACE.state;
  assert.deepEqual([points.opens, points.closes, points.changes_nothing], [['raised', 'reopened'], ['accepted', 'answered', 'settled'], ['said', 'answer', 'seen']]);
  assert.match(points.note, /a point whose last word you do not know is open/);
  for (const words of ['earlier_points', '{point, risk}', 'names one by point', 'only puts them on one line']) assert.ok(points.check_note.includes(words), words);
  assert.match(INTERFACE.gate_request.taken_back_note, /^A sentence that takes an acceptance back/);
  assert.deepEqual(INTERFACE.checkpoint.keys.gate.accepted_line, { required: false, type: 'string' });
  assert.match(INTERFACE.checkpoint.accepted_line_note, /a key of its own of a gate's checkpoint/);
  const { withheld_note: withheldNote, keys: { gate: { recommended } } } = INTERFACE.checkpoint;
  assert.deepEqual(recommended.keys.withheld, { required: false, type: 'string', values: ['settle-first', 'suite', 'unfinished', 'choice', 'step', 'unlisted', 'rework'] });
  for (const word of recommended.keys.withheld.values) assert.ok(withheldNote.includes(`${word}, `), word);
  assert.match(withheldNote, /A later version may add a word/);
  assert.deepEqual(INTERFACE.state.summary_risk.keys.accepted, { required: false, type: 'string' });
  assert.deepEqual(INTERFACE.engine.verbs['state-digest'].flags, ['state']);
  assert.ok(INTERFACE.engine.verbs['write-state'].flags.includes('based-on'));
  for (const [verb, code] of [['write-state', 'state-locked'], ['write-state', 'state-changed'], ['gate-revise', 'state-locked'], ['state-digest', 'state-digest-unreadable']]) {
    assert.ok(INTERFACE.engine.verbs[verb].refusals.includes(code), `${verb} ${code}`);
  }
  const askedLine = {
    line: { type: 'integer', required: true }, text: { type: 'string', required: true },
    result: { type: 'string', required: false, values: ['done', 'partly', 'not_done'] }, reason: { type: 'string', required: false },
    before: { type: 'string', required: false, values: ['done', 'partly', 'not_done', 'not_said'] },
    also: { type: 'object', required: false, keys: { result: { type: 'string', required: true, values: ['done', 'partly', 'not_done'] }, reason: { type: 'string', required: false }, run_again: { type: 'boolean', required: false, values: [true] } } },
  };
  for (const keys of [INTERFACE.gate_request.keys, INTERFACE.checkpoint.keys.gate, INTERFACE.checkpoint.keys.question]) {
    assert.deepEqual(keys.asked, { type: 'array', required: false, items: { type: 'object', keys: askedLine } }, 'the next checkpoint and its request carry each line asked');
    assert.deepEqual(keys.asked_more, { type: 'integer', required: false });
  }
  for (const keys of [INTERFACE.gate_request.keys, INTERFACE.checkpoint.keys.gate]) {
    assert.deepEqual(Object.keys(keys.asked_earlier.items.keys).sort(), ['also', 'before', 'gate', 'line', 'reason', 'result', 'text']);
    assert.deepEqual(keys.asked_earlier.items.keys.also, askedLine.also);
    assert.equal(keys.asked_earlier.items.keys.result.required, false, 'no result: no step replied since');
  }
  const { asked_earlier: { items: { keys: { sentence, ...left } }, ...list }, marker } = INTERFACE.engine.run_complete;
  assert.deepEqual([marker.required, list, sentence.required], [true, { type: 'array', required: false }, true], 'the JSON line of run-complete, its lines there only on a completed run');
  assert.deepEqual(left, INTERFACE.gate_request.keys.asked_earlier.items.keys, 'as a request carries them');
  assert.ok(INTERFACE.engine.verbs['run-complete'].flags.includes('json'));
  assert.equal(INTERFACE.choices.open_note, 'An open point that carries choice and ways needs an answer; any other open point is a note, and nothing waits on it.');
  assert.match(INTERFACE.choices.leaning_note, /never an answer and never a form default/);
  assert.equal(INTERFACE.choices.answered_in_note, 'An answer with answered_in was given in a sub-run and handed over when this run adopted it: run is the sub-run\'s id, node the step or checkpoint there that took it.');
  assert.equal(INTERFACE.choices.unmatched_answers_note, 'Choices of this run the sub-run asked, under their id or in their words, whose answer settled none of them: the question was not word for word the one here, the options were not the ones here, or the answer not exactly one of them.');
  assert.deepEqual(INTERFACE.state.summary_subrun_keys, {
    unmatched_answers: { type: 'array', required: false, items: { type: 'object', keys: { choice: { type: 'string', required: true }, question_id: { type: 'string', required: false } } } },
  });
  assert.equal(INTERFACE.choices.left_open_note, 'An open point with left_open is a choice the person went past without choosing: nothing waits on it. It carries the choice by its name in choice, and never ways. The last approval of a run lists each such choice.');
  assert.deepEqual(INTERFACE.checkpoint.keys.gate.risks.keys.open.items.keys.left_open, { type: 'boolean', required: false, values: [true] });
  const open = INTERFACE.checkpoint.keys.gate.risks.keys.open.items.keys;
  assert.deepEqual([open.choice.required, open.ways.required], [false, false], 'the two keys the rule reads');
  assert.deepEqual(INTERFACE.gate_answer.note_limits, { lines: 20, line_chars: 1000 });
  assert.deepEqual([INTERFACE.state.summary_change.results, INTERFACE.state.summary_change.reason_max], [['done', 'partly', 'not_done'], 300]);
  assert.deepEqual(Object.keys(INTERFACE.state.summary_change.keys.change_replies.items.keys).sort(), ['attempt', 'before', 'gate', 'line', 'reason', 'result', 'revision', 'round']);
  assert.deepEqual(INTERFACE.state.summary_change.keys.change_replies.items.keys.before, askedLine.before, 'a recorded reply may hold what the person read before it');
  for (const key of ['round', 'attempt']) assert.deepEqual(INTERFACE.state.summary_change.keys.change_replies.items.keys[key], { type: 'integer', required: false }, 'a reply may name a change to a question set');
  assert.deepEqual(INTERFACE.state.implementation_plan, { option: 'plan_path', default: 'implementation/implementation-plan.md' }, 'a run may record a plan of its own');
  for (const verb of ['group-done', 'sync-plan', 'wave-start']) assert.ok(INTERFACE.engine.verbs[verb].flags.includes('state'), `${verb} takes the run of a plan elsewhere`);
  assert.deepEqual(INTERFACE.engine.runner_step, {
    plan: { type: 'string', required: false },
    closing_suite: {
      type: 'object', required: false,
      keys: { run: { type: 'boolean', required: true, values: [false] }, by: { type: 'string', required: true }, reason: { type: 'string', required: true } },
    },
  }, 'the two facts an implementation step may carry');
  for (const verb of ['gate-brief', 'gate-request', 'write-state']) {
    assert.ok(INTERFACE.engine.verbs[verb].refusals.includes('question-triage-invalid'), `${verb} refuses a question whose triage is not an object with a class`);
  }
  assert.deepEqual(INTERFACE.engine.verbs['browser-scenarios'], { flags: ['node', 'state'], refusals: ['browser-scenarios-node-unknown', 'browser-scenarios-state-unreadable'] }, 'the browser scenarios of a re-run are worked out by one verb, which takes no note and no file list');
  assert.ok(INTERFACE.engine.verbs['review-brief'].flags.includes('fix-scope'), 'a re-check may name the files its fix was handed');
  assert.deepEqual(Object.keys(INTERFACE.checkpoint.keys.gate.subject.keys).sort(), ['kind', 'path'], 'a subject is its path and kind, nothing more');
  assert.deepEqual(INTERFACE.checkpoint.keys.gate.more_artifacts, { type: 'array', required: false, items: { type: 'string' } }, 'a gate checkpoint may name files its request carries after the review list');
  assert.deepEqual(INTERFACE.engine.verbs['gate-answer'], { flags: ['answer-file', 'node', 'state'], refusals: ['gate-answer-unavailable'] }, 'a driver records an answer with one verb');
  assert.deepEqual(INTERFACE.state.summary_outcome.keys.outcome_title, { type: 'string', required: false }, 'a summary may name the run\'s outcome');
  assert.deepEqual(INTERFACE.mockup_studio.manifest.areas.items.keys.options.items.keys.line, { type: 'string', required: false }, 'an option of a version may carry the line its gallery card shows');
  assert.deepEqual(INTERFACE.grammar.stage_keys, ['nodes', 'decided_by', 'values', 'default', 'provides', 'exclusive', 'preset'], 'a stage declares its nodes, its decider and what a run may send');
  assert.deepEqual(INTERFACE.grammar.stage_values, ['auto', 'required', 'skip', 'provided']);
  assert.equal(INTERFACE.grammar.stage_reference, '${stages.<name>.on}', 'a guard reads an engine-decided stage');
  assert.ok(INTERFACE.state.workflow_keys.includes('stages'), 'the freeze records the resolved stages');
  assert.deepEqual(INTERFACE.workflow_declarations.builtins.research.stages, {}, 'each workflow lists the stages it declares');
  for (const code of ['state-freeze-stages-undeclared', 'state-freeze-stage-unknown', 'state-freeze-stage-value', 'state-freeze-stage-conflict', 'state-freeze-stage-option-bound', 'state-freeze-stage-option-unknown']) {
    assert.ok(INTERFACE.engine.verbs['write-state'].refusals.includes(code), `the freeze refuses a stage map with ${code}`);
  }
  assert.deepEqual(INTERFACE.state.summary_verification.results, ['met', 'open'], 'a requirement is met or open');
  assert.deepEqual(INTERFACE.state.summary_verification.writer_keys, ['requirement_results', 'second_check', 'check_notes'], 'only the writer records the results');
  assert.deepEqual(Object.keys(INTERFACE.state.summary_verification.keys.requirement_results.items.keys).sort(), ['finding', 'group', 'id', 'result', 'step', 'text']);
  assert.deepEqual(INTERFACE.state.summary_verification.keys.requirement_results.items.keys.step, { type: 'string', required: false }, 'an open entry may name the later step that found it unmet');
  assert.deepEqual(Object.keys(INTERFACE.state.summary_verification.check_keys), ['requirements_checked'], 'a later step sends what it checked');
  assert.deepEqual(INTERFACE.state.summary_verification.check_keys.requirements_checked.items.keys, {
    id: { type: 'string', required: true }, result: { type: 'string', required: true, values: ['met', 'open'] },
  });
  assert.deepEqual(Object.keys(INTERFACE.state.second_check.keys).sort(), ['run', 'title', 'workflow'], 'a second check names the run it checks');
  const second = INTERFACE.state.summary_verification.keys.second_check;
  assert.deepEqual(second.keys.points.items.keys.found.values, ['gone', 'still_there', 'could_not_tell'], 'each point gets one of three answers');
  assert.deepEqual(INTERFACE.checkpoint.keys.gate.second_check.required, false);
  for (const key of ['first', 'found', 'shows']) assert.equal(open.hasOwnProperty(key) && open[key].required, false, `an open risk may carry ${key}`);
  assert.match(INTERFACE.state.summary_verification.refs_note, /an open finding may name one that is met/);
  assert.ok(INTERFACE.engine.verbs['findings-merge'].refusals.includes('findings-merge-requirements-invalid'), 'a requirement list that breaks its shape refuses the merge');
  assert.equal(Object.hasOwn(INTERFACE, 'gate_answer'), true, 'a gate answer\'s mark block is declared');
  assert.ok(INTERFACE.gate_answer.keys.mark.keys.direction, 'the mark names its direction');
  assert.ok(INTERFACE.gate_request.keys.directions, 'a request may carry the directions a marking gate draws');
  assert.ok(INTERFACE.gate_request.keys.directions.keys.list.items.keys.clickable, 'a direction may carry its clickable version');
  assert.deepEqual(INTERFACE.mockup_studio.inputs.clickable, { input_type: 'string', maps_to: 'turn.clickable', required: false, type: 'string|null' }, 'a turn may name the direction it makes clickable');
  assert.ok(INTERFACE.engine.verbs['write-state'].refusals.includes('state-run-folder-undated'), 'a new task run frozen in an undated folder is refused');
  assert.ok(INTERFACE.engine.verbs['write-state'].refusals.includes('state-gate-answer-invalid'), 'a gate answer block the writer cannot fold is refused');
  assert.deepEqual(INTERFACE.workflow_declarations.builtins.development.auto_continue, ['implementation-approval'], 'development continues its implementation approval by itself on a clean end');
  assert.ok(INTERFACE.engine.verbs['run-complete'].refusals.includes('commit-message-attribution'), 'a run whose commit message carries an attribution line does not close');
  assert.ok(INTERFACE.engine.verbs['run-complete'].flags.includes('attribution-asked-by'), 'unless the project file that asks for it is named');
  assert.deepEqual(INTERFACE.gate_request.keys.ceiling, { type: 'string', required: false, values: ['approve', 'advice', 'decide'] }, 'a gate request may carry the run\'s ceiling');
  assert.equal(Object.hasOwn(INTERFACE.checkpoint.keys.gate, 'grants'), false, 'a gate checkpoint carries no grants');
  assert.deepEqual(INTERFACE.gate_request.keys.questions.items.keys.subject, {
    type: 'object', required: false,
    keys: { kind: { type: 'string', required: true, values: ['product-scope', 'role'] }, about: { type: 'string', required: false } },
  }, 'a question may say what it is about, for a driver to route by');
  assert.deepEqual(INTERFACE.mockup_studio.manifest.screens.items.keys.restyled, { type: 'boolean', required: false }, 'a carried screen the version stylesheet restyled says so, and is not changed');
  assert.deepEqual(INTERFACE.checkpoint.keys.gate.owed_suite, { type: 'string', required: false }, 'a gate checkpoint may say the full suite is owed to the project\'s CI');
  assert.deepEqual(INTERFACE.state.verification_suite.runs, ['passed', 'failed', 'skipped', 'scoped_by_rule', 'no_test_command', 'not_run'], 'a run the project\'s rule scoped, and a project with no tests to run, are suite results of their own');
  assert.deepEqual(INTERFACE.state.verification_suite.search.keys, { reason: { type: 'string', required: true }, looked_in: { type: 'string', required: true } }, 'beside no_test_command, why and where it looked');
  assert.deepEqual(INTERFACE.checkpoint.keys.gate.no_tests, { type: 'string', required: false }, 'a gate checkpoint may say the project has no tests to run');
  assert.equal(INTERFACE.update_branch.result.keys.checks.keys.tests.keys.search.required, false, 'an update-branch result may say why there were no tests to run');
  assert.deepEqual(INTERFACE.update_branch.result.keys.checks.keys.tests.keys.command_by_runner, { type: 'boolean', required: false }, 'an update-branch result may say the runner chose the test command');
  assert.deepEqual(Object.keys(INTERFACE.state.verification_suite.rule.keys), ['file', 'rule'], 'beside it, the rule\'s file and text');
  assert.ok(INTERFACE.agents.includes('mockup-screen-drawer'), 'the agents list names the mockup drawing agent');
  assert.ok(INTERFACE.agents.includes('grounding-change-checker'), 'the agents list names the agent that checks whether a stale reference page shows its sources\' change');
  for (const [verb, code] of [['review-brief', 'review-brief-git-unavailable'], ['move-base', 'move-base-git-unavailable'], ['update-branch-result', 'update-branch-result-git-unavailable']]) {
    assert.ok(INTERFACE.engine.verbs[verb].refusals.includes(code), `${verb} refuses a git that could not be started as ${code}`);
  }
  assert.ok(INTERFACE.grammar.display_keys.includes('main_result'), 'a definition may name its main result');
  const check = INTERFACE.mockup_studio.verbs.capture.check;
  assert.deepEqual(check.removed, check.not_pictured, 'the pictures check lists each file it removed, in the shape of a screen not pictured');
  assert.ok(INTERFACE.mockup_studio.degraded_reasons.includes('reference-missing'), 'a screen drawn without its current reference is a degraded reason');
  assert.deepEqual(Object.keys(INTERFACE.mockup_studio.grounding.keys.references.items.keys).sort(), ['frame_stale', 'slug', 'sources', 'stale_sources', 'title']);
  assert.deepEqual(INTERFACE.mockup_studio.grounding.keys.references.items.keys.stale_sources, { type: 'array', required: false, items: { type: 'string' } }, 'a page a narrow build left behind names the sources that are newer');
  assert.equal(INTERFACE.mockup_studio.grounding.keys.references.items.keys.frame_stale.required, false, 'a page drawn under an older frame says so, and one sealed before still reads');
  assert.deepEqual(INTERFACE.mockup_studio.grounding.keys.frame, {
    type: 'object', required: false,
    keys: {
      hash: { type: 'string', required: true }, values_hash: { type: 'string', required: false }, shell_hash: { type: 'string', required: false },
      values: { type: 'integer', required: true }, shell: { type: 'integer', required: true },
    },
  }, 'a pack keeps the hash of its frame\'s facts and of each part, and one sealed without them still reads');
  assert.deepEqual(INTERFACE.mockup_studio.grounding.keys.last_build.keys.frame_compared, {
    type: 'array', required: false, items: { type: 'string', values: ['values', 'shell'] },
  }, 'a build says which parts of the frame its check compared');
  assert.equal(INTERFACE.mockup_studio.grounding.keys.references.required, false, 'a pack sealed before references were recorded still reads');
  assert.equal(INTERFACE.mockup_studio.grounding.schema_version, 1, 'the additions raise no schema version');
  assert.equal(INTERFACE.mockup_studio.grounding.keys.last_build.required, false, 'a pack records what its last seal drew, and one sealed before still reads');
  assert.deepEqual(Object.keys(INTERFACE.mockup_studio.grounding.keys.last_build.keys).sort(), ['added', 'at', 'dropped', 'frame', 'frame_compared', 'kept', 'kind', 'left_stale', 'redrawn', 'resealed', 'strings', 'why']);
  assert.ok(INTERFACE.mockup_studio.grounding.keys.last_build.keys.kind.values.includes('reseal'), 'a re-seal with no redraw is a build record of its own');
  assert.equal(INTERFACE.mockup_studio.grounding.keys.last_build.keys.resealed.required, false, 'a pack sealed before re-seals existed still reads');
  assert.deepEqual(INTERFACE.mockup_studio.verbs['ground-diff'].flags, ['pack', 'root', 'existing'], 'ground-diff takes the diffs of the stale pages, scoped like ground-status');
  assert.deepEqual(Object.keys(INTERFACE.mockup_studio.verbs['ground-reseal'].refusals).sort(), ['check-answers-malformed', 'check-file-missing', 'diff-outdated', 'pack-unsealed'], 'ground-reseal refuses answers it cannot trust');
  assert.equal(INTERFACE.mockup_studio.grounding.keys.last_build.keys.redrawn.items.keys.sources.required, false, 'a redrawn page names its changed files, and a pack sealed before still reads');
  const status = INTERFACE.mockup_studio.verbs['ground-status'];
  assert.deepEqual(status.switches, ['all'], 'ground-status takes --all');
  assert.deepEqual(Object.keys(status.result.plan.keys).sort(), ['add', 'agents', 'asks', 'frame', 'frame_check', 'groups', 'if_frame_differs', 'kept', 'kind', 'narrow', 'redraw', 'strings', 'why'], 'ground-status prints what --ground would draw');
  assert.ok(status.result.plan.keys.redraw.items.keys.why.values.includes('frame'), 'a page drawn under an older frame is redrawn for it');
  assert.ok(status.result.reasons.items.values.includes('frame-stale'), 'a pack with such a page is stale');
  assert.ok(status.result.reasons.items.values.includes('page-stale'), 'and so is one with a page behind its sources');
  assert.equal(status.result.references.items.keys.stale_sources.required, false, 'ground-status names those sources too');
  assert.deepEqual(Object.keys(INTERFACE.mockup_studio.verbs['ground-ask'].refusals), ['ground-no-question']);
  const screen = INTERFACE.mockup_studio.manifest.screens.items.keys;
  assert.deepEqual([screen.existing, screen.base], [{ required: false, type: 'string' }, { required: false, type: 'string' }], 'a screen may name the screen it changes and its reference');
  assert.equal(INTERFACE.mockup_studio.layout.versions.files.base, 'versions/<version>/base/<reference>.html');
  assert.deepEqual(screen.phone, { required: false, type: 'string' }, 'a screen may name its phone version, a slug of the same list');
  assert.equal(Object.hasOwn(screen, 'device'), false, 'a phone screen carries no key of its own');
  assert.deepEqual(INTERFACE.gate_request.aliases, { multiSelect: 'multi_select' }, 'a request key read under another spelling is published beside the keys');
  assert.equal(INTERFACE.subagents.handed_in.variable, 'MAISTER_SUBAGENTS');
  const verbs = INTERFACE.engine.verbs;
  assert.ok(verbs['write-state'].flags.includes('next'), 'write-state takes --next');
  assert.ok(verbs.resolve.flags.includes('short'), 'resolve takes --short');
  assert.ok(verbs.validate.flags.includes('short'), 'validate takes --short');
  assert.deepEqual(verbs['gate-prepare'].flags, ['check', 'node', 'state'], 'an edition\'s preparation before a gate takes the run, the gate and --check');
  assert.ok(verbs['gate-prepare'].refusals.includes('gate-prepare-unavailable'), 'an edition that prepares no gate refuses it by name');
  for (const code of ['gate-prepare-not-frozen', 'gate-prepare-not-a-gate', 'gate-prepare-kind-unlisted', 'gate-prepare-failed']) {
    assert.ok(verbs['gate-prepare'].refusals.includes(code), `a call naming no gate the edition prepares, or whose preparation fails, is refused as ${code}`);
  }
  assert.ok(verbs['gate-prepare'].refusals.includes('gate-prepare-step-not-running'), 'a listed step that is not running is refused by name');
  assert.deepEqual(INTERFACE.gate_prepare, {
    list_keys: {
      gate_kinds: { type: 'array', required: false, items: { type: 'string' } },
      steps: { type: 'array', required: false, items: { type: 'string' } },
    },
    call_keys: {
      at: { type: 'string', required: true, values: ['gate', 'step'] },
      check: { type: 'boolean', required: true },
      node: { type: 'string', required: true },
      state: { type: 'string', required: true },
    },
  }, 'what an edition lists to prepare, and what its module is handed');
});

test('the host block equals the engine\'s declarations, in the source file and in the Copilot build\'s', async () => {
  const shapes = await import(pathToFileURL(path.join(SOURCE, 'skills/workflow-engine/scripts/lib/interface-shapes.mjs')).href);
  const expected = {
    hosts: shapes.HOSTS,
    session: { variable: shapes.MAISTER_SESSION_ID, own: shapes.OWN_SESSION_VARIABLES },
    questions: {
      codex: {
        ...shapes.CODEX_ASK,
        keys: {
          id: { type: 'string', required: true },
          header: { type: 'string', required: true },
          question: { type: 'string', required: true },
          options: { type: 'array', required: true, items: { type: 'object', keys: { label: { type: 'string', required: true }, description: { type: 'string', required: true } } } },
        },
        label_map: '.ask.labels.json',
        line: shapes.QUESTION_LINE.codex,
        typed: shapes.TYPED_LINE,
      },
      agy: {
        tool: 'ask_question',
        keys: {
          question: { type: 'string', required: true },
          options: { type: 'array', required: true, items: { type: 'string' } },
          is_multi_select: { type: 'boolean', required: true },
        },
        label_map: '.ask.labels.json',
        line: shapes.QUESTION_LINE.agy,
        typed: shapes.TYPED_LINE,
      },
      opencode: {
        tool: 'question',
        header: 12,
        keys: {
          header: { type: 'string', required: true },
          question: { type: 'string', required: true },
          options: { type: 'array', required: true, items: { type: 'object', keys: { label: { type: 'string', required: true }, description: { type: 'string', required: true } } } },
          multiple: { type: 'boolean', required: true },
        },
        label_map: '.ask.labels.json',
        label_shape: {
          type: 'array',
          required: true,
          items: { type: 'object', keys: { id: { type: 'string', required: true }, labels: { type: 'object', required: true, value_type: 'string' } } },
        },
        line: shapes.QUESTION_LINE.opencode,
        typed: shapes.TYPED_LINE,
      },
    },
  };
  assert.deepEqual(shapes.CODEX_ASK, { tool: 'request_user_input', questions: 3, options: 3, header: 12 });
  assert.deepEqual(shapes.AGY_ASK, { tool: 'ask_question' }, 'the Antigravity CLI question tool takes no limits');
  assert.match(shapes.QUESTION_LINE.agy, /^question: printed below — ask_question's arguments, whole/);
  assert.deepEqual(shapes.OPENCODE_ASK, { tool: 'question', header: 12 }, 'opencode limits no count of questions or options');
  assert.equal(Object.hasOwn(INTERFACE.host.questions.opencode.label_shape.items.keys, 'question'), false, 'the label map has no split arm');
  assert.deepEqual(expected.hosts, ['claude', 'copilot', 'codex', 'agy', 'opencode']);
  assert.equal(expected.session.variable, 'MAISTER_SESSION_ID');
  assert.deepEqual(expected.session.own, { claude: 'CLAUDE_CODE_SESSION_ID', copilot: 'COPILOT_AGENT_SESSION_ID', codex: 'CODEX_SESSION_ID', agy: 'ANTIGRAVITY_CONVERSATION_ID', opencode: 'OPENCODE_SESSION_ID' });
  assert.deepEqual(INTERFACE.host, expected);
  assert.equal(Object.hasOwn(INTERFACE.host, 'variable'), false, 'no variable declares a session\'s host');
  const variant = JSON.parse(fs.readFileSync(path.join(VARIANT, 'interface.json'), 'utf8'));
  assert.deepEqual(variant.host, expected, 'the Copilot build carries the same block');
});

test('the file declares the manifest keys a viewer reads first, the pictures\' path and the capture constants, all as additions', async () => {
  const studio = INTERFACE.mockup_studio;
  const optional = { type: 'string', required: false };
  const strings = { type: 'array', required: false, items: { type: 'string' } };
  assert.deepEqual(studio.manifest.areas, {
    type: 'array',
    required: false,
    items: {
      type: 'object',
      keys: {
        id: { type: 'string', required: true },
        title: { type: 'string', required: true },
        options: {
          type: 'array',
          required: true,
          items: {
            type: 'object',
            keys: { id: { type: 'string', required: true }, title: { type: 'string', required: true }, line: optional, screens: { type: 'array', required: true, items: { type: 'string' } } },
          },
        },
      },
    },
  });
  assert.deepEqual(studio.manifest.reuse, strings);
  const screen = studio.manifest.screens.items.keys;
  assert.deepEqual([screen.page, screen.notes], [optional, optional]);
  assert.deepEqual(screen.captures, {
    type: 'array',
    required: false,
    items: { type: 'object', keys: { width: { type: 'integer', required: true }, file: { type: 'string', required: true } } },
  });
  assert.equal(screen.live.required, false, 'live stays the one key that tells a prototype scene from a still frame');
  assert.equal(studio.manifest.note.required, true, 'the version-level note stays as it was');
  assert.equal(studio.layout.versions.files.captures, 'versions/<version>/captures/<slug>-<width>.png');
  assert.equal(studio.layout.versions.files.pages, 'versions/<version>/<slug>.html', 'no existing path moves');
  const { not_pictured_reasons: reasons, picture_lines: lines, ...constants } = studio.capture;
  assert.deepEqual(constants, {
    desktop_width: 1280, phone_width: 390, max_height: 6000, max_bytes: 2097152, pixel_ratio: 1, still_fragment: 'still',
  });
  const { CAPTURE, NOT_PICTURED_REASONS, PHONE_WIDTH, PICTURE_LINES } = await import(SHAPES_URL);
  assert.deepEqual(constants, CAPTURE, 'published from the constants the scripts use');
  assert.deepEqual(reasons, NOT_PICTURED_REASONS);
  assert.deepEqual(lines, PICTURE_LINES, 'the pictures lines are published from the sentences the check prints');
  assert.ok(lines.browser_refused && lines.browser_refused_one, 'both browser-refused lines are published');
  assert.equal(CAPTURE.phone_width, PHONE_WIDTH);
});

test('the capture verb is published from the declarations the script runs: real runs print no key the file does not declare, and its refusals in the published words', t => {
  const studio = INTERFACE.mockup_studio;
  assert.equal(studio.script, 'skills/mockup-studio/scripts/turn.mjs');
  assert.ok(fs.existsSync(path.join(SOURCE, studio.script)));
  assert.deepEqual(studio.capture.not_pictured_reasons, ['missing', 'not-png', 'wrong-width', 'too-tall', 'too-large', 'blank', 'no-browser-tool', 'browser-refused']);
  const verbSpec = studio.verbs.capture;
  assert.deepEqual(verbSpec.flags, ['task-path', 'subdir', 'version', 'screens']);
  assert.deepEqual(verbSpec.switches, ['plan', 'check', 'retake', 'no-browser-tool', 'browser-refused']);
  for (const key of ['not_pictured', 'removed']) assert.ok(verbSpec.check[key].items.keys.reason.values.includes('browser-refused'), `${key} may carry browser-refused`);
  assert.deepEqual(Object.keys(verbSpec.refusals).sort(), ['capture-browser-tool-found', 'capture-not-html', 'capture-screen-unknown', 'capture-undeclared', 'capture-version-unknown']);
  assert.deepEqual(verbSpec.other_refusals, ['index-malformed', 'folder-unwritable']);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-interface-capture-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const task = path.join(root, '.maister', 'tasks', 'development', '2026-01-01-task');
  fs.mkdirSync(task, { recursive: true });
  // PATH replaced whole by an empty folder, so the switch below is taken whatever the developer's machine holds.
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-interface-no-browser-'));
  t.after(() => fs.rmSync(empty, { recursive: true, force: true }));
  const noTool = Object.fromEntries([...Object.keys(process.env).filter(key => key.toUpperCase() === 'PATH'), 'PATH'].map(key => [key, empty]));
  const call = (args, env = {}) => run(path.join(STUDIO, 'turn.mjs'), [...args.slice(0, 1), `--task-path=${task}`, ...args.slice(1)], undefined, env, root);
  const fill = (code, values) => verbSpec.refusals[code].replace(/<([a-z]+)>/g, (whole, name) => values[name] ?? whole);

  const none = call(['capture', '--plan']);
  assert.equal(none.code, 1);
  assert.deepEqual(JSON.parse(none.stdout), {
    ok: false, code: 'capture-version-unknown',
    message: fill('capture-version-unknown', { version: 'latest', folder: path.join(task, 'analysis', 'mockups'), versions: 'none' }),
  });

  const started = JSON.parse(call(['begin']).stdout);
  writeMockupInput(started.version_dir, {
    screens: [{ slug: 'home', title: 'Home', html: '<p>home</p>', phone: 'home-phone' }, { slug: 'home-phone', title: 'Home', html: '<p>home</p>' }],
  });
  assert.equal(call(['finish', `--version=${started.version}`]).code, 0);
  const unknown = call(['capture', '--check', '--screens=away']);
  assert.deepEqual(JSON.parse(unknown.stdout).message, fill('capture-screen-unknown', { unknown: 'away', version: 'v001', slugs: 'home, home-phone' }));

  const plan = call(['capture', '--plan']);
  assert.equal(plan.code, 0, plan.stdout + plan.stderr);
  const check = call(['capture', '--check', '--no-browser-tool'], noTool);
  assert.equal(check.code, 0, check.stdout + check.stderr);
  for (const [label, printed, keys] of [['plan', JSON.parse(plan.stdout), verbSpec.plan], ['check', JSON.parse(check.stdout), verbSpec.check]]) {
    assert.deepEqual(departures(printed, { type: 'object', keys }, label), [], label);
  }
  assert.deepEqual(JSON.parse(check.stdout).not_pictured.map(each => each.reason), ['no-browser-tool', 'no-browser-tool']);
});

test('the shell verb and the viewer\'s two paths are published as additions: a real run prints no key the file does not declare, and its refusal in the published words', t => {
  const studio = INTERFACE.mockup_studio;
  assert.deepEqual(studio.layout.viewer.shell, 'index.html');
  assert.deepEqual(studio.layout.viewer.data, 'viewer-data.js');
  assert.equal(typeof studio.layout.viewer.note, 'string');
  assert.equal(studio.layout.versions.files.gallery, 'versions/<version>/index.html', 'the gallery\'s path does not move');
  const verbSpec = studio.verbs.shell;
  assert.deepEqual(verbSpec.flags, ['task-path', 'subdir']);
  assert.deepEqual(verbSpec.switches, []);
  assert.deepEqual(Object.keys(verbSpec.refusals), ['shell-folder-unknown']);
  assert.deepEqual(verbSpec.other_refusals, ['index-locked', 'index-malformed', 'folder-unwritable']);
  assert.equal(Object.hasOwn(studio, 'viewer_data'), false, 'the data file\'s keys are the shell\'s own and are not published');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-interface-shell-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const task = path.join(root, '.maister', 'tasks', 'development', '2026-01-01-task');
  fs.mkdirSync(task, { recursive: true });
  // PATH replaced whole by an empty folder, so the switch below is taken whatever the developer's machine holds.
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-interface-no-browser-'));
  t.after(() => fs.rmSync(empty, { recursive: true, force: true }));
  const noTool = Object.fromEntries([...Object.keys(process.env).filter(key => key.toUpperCase() === 'PATH'), 'PATH'].map(key => [key, empty]));
  const call = (args, env = {}) => run(path.join(STUDIO, 'turn.mjs'), [...args.slice(0, 1), `--task-path=${task}`, ...args.slice(1)], undefined, env, root);

  const unknown = call(['shell']);
  assert.equal(unknown.code, 1);
  assert.deepEqual(JSON.parse(unknown.stdout), {
    ok: false, code: 'shell-folder-unknown', message: verbSpec.refusals['shell-folder-unknown'].replace('<folder>', path.join(task, 'analysis', 'mockups')),
  });

  const started = JSON.parse(call(['begin']).stdout);
  writeMockupInput(started.version_dir, { screens: [{ slug: 'home', title: 'Home', html: '<p>home</p>' }] });
  assert.equal(call(['finish', `--version=${started.version}`]).code, 0);
  const shell = call(['shell']);
  assert.equal(shell.code, 0, shell.stdout + shell.stderr);
  assert.deepEqual(departures(JSON.parse(shell.stdout), { type: 'object', keys: verbSpec.result }, 'shell'), []);
});

test('a risk item is declared: the checkpoint\'s groups with the later one, and the summary\'s tags and keys', () => {
  const risks = INTERFACE.checkpoint.keys.gate.risks.keys;
  assert.deepEqual(Object.keys(risks).sort(), ['followup', 'later', 'open', 'resolved', 'stop', 'tradeoff']);
  assert.deepEqual(Object.keys(risks.later.items.keys).sort(), ['change', 'harm', 'no_choice', 'node', 'point', 'risk', 'step', 'step_title']);
  assert.deepEqual([risks.later.items.keys.step, risks.later.items.keys.step_title], [{ type: 'string', required: true }, { type: 'string', required: true }]);
  assert.deepEqual(INTERFACE.state.summary_risk.tags, ['open', 'tradeoff', 'followup', 'stop', 'resolved', 'later']);
  assert.deepEqual(INTERFACE.state.summary_risk.keys.step, { type: 'string', required: false });
  assert.deepEqual(Object.keys(risks.open.items.keys).sort(), ['cause', 'change', 'choice', 'first', 'found', 'harm', 'holds', 'leaning', 'left', 'left_open', 'no_choice', 'node', 'note', 'option', 'point', 'risk', 'settled_by', 'shows', 'ways', 'why'], 'an open item may name the option that settles it and its note, the choice and ways it asks, that the person went past it, which point of a first run it is, and what it could do and why it is left');
  for (const key of ['proof', 'answered', 'settled_by', 'harm']) assert.ok(Object.hasOwn(risks.resolved.items.keys, key), key);
  assert.deepEqual(INTERFACE.checkpoint.keys.gate.unreviewed_fixes.keys, { count: { type: 'integer', required: true }, files: { type: 'integer', required: false } });
  assert.deepEqual([INTERFACE.state.summary_risk.keys.option, INTERFACE.state.summary_risk.keys.note], [{ type: 'string', required: false }, { type: 'string', required: false }]);
  for (const keys of [risks.open.items.keys, risks.resolved.items.keys, INTERFACE.state.summary_risk.keys]) assert.deepEqual(keys.point, { type: 'string', required: false }, 'an open point goes by one name');
});

test('the file declares the family a step proposes for its gate, and the triage a gate carries with it', () => {
  assert.deepEqual(INTERFACE.state.summary_gate_keys, { gate_family: { type: 'string|null', required: false } });
  assert.deepEqual(Object.keys(INTERFACE.state.gate_triage.keys).sort(), ['band', 'class', 'family', 'floor', 'proposed', 'raised_by', 'version']);
  assert.deepEqual(INTERFACE.state.gate_triage.keys.proposed, { type: 'string', required: false });
  assert.deepEqual(INTERFACE.gate_request.keys.triage, { type: 'object', required: false, see: 'gate_triage' });
});

test('a gate request whose checkpoint holds a later item and an open one naming its option carries only declared keys', t => {
  const runDir = scratch(t);
  freeze(runDir, { definition: path.join(FIXTURES, 'definitions/revise.yml') });
  write(runDir, {
    nodes: { draft: { status: 'completed', values: { needs_figures: false } } },
    node_summaries: { draft: { summary: 'Drafted.', risks: [
      { risk: 'The figures are unlabelled.', tag: 'later', step: 'publish', change: 'label each one' },
      { risk: 'The tone is uneven.', tag: 'open', option: 'send-back', note: 'Rewrite the opening' },
    ] } },
  });
  write(runDir, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.' } } });
  const request = requestAt([`--state=${runDir.state}`, '--node=review-approval']);
  assert.equal(request.context.checkpoint.risks.later.length, 1);
  assert.equal(request.context.checkpoint.risks.open[0].option, 'send-back');
  assert.deepEqual(departures(request, REQUEST), []);
});

test('the display keys a definition may carry are listed, the part ask and the main result among them, with the one reference a part ask takes', () => {
  assert.deepEqual(INTERFACE.grammar.display_keys, ['icons', 'titles', 'option_labels', 'headers', 'asks', 'part_asks', 'revised_asks', 'gate_kinds', 'main_result', 'option_outcomes', 'opening_checkpoints', 'subjects']);
  assert.equal(INTERFACE.grammar.part_reference, '${inputs.part}');
});

test('the roles a step may declare are listed', () => {
  assert.deepEqual(INTERFACE.grammar.step_roles, ['implement', 'verify']);
});

test('the gate kinds are listed, declared as one optional key of a gate request and of a gate checkpoint, with the verb a reader takes them from', t => {
  const kinds = INTERFACE.grammar.gate_kinds;
  assert.equal(kinds.length, 10);
  const declared = { type: 'string', required: false, values: kinds };
  assert.deepEqual(INTERFACE.gate_request.keys.gate_kind, declared);
  assert.deepEqual(INTERFACE.checkpoint.keys.gate.gate_kind, declared);
  assert.equal(Object.hasOwn(INTERFACE.checkpoint.keys.question, 'gate_kind'), false, 'a question set is no gate');
  assert.deepEqual(INTERFACE.grammar.gate_kinds_read, {
    definition: { verb: 'locate', flag: 'name', key: 'gate_kinds' },
    run: { verb: 'locate', flag: 'state', key: 'gate_kinds' },
  });
  assert.deepEqual(INTERFACE.engine.verbs.locate.flags, ['name', 'overlay', 'profile', 'state']);

  // A request that carries a kind departs from nothing the file declares, and one outside the list would.
  const runDir = scratch(t);
  const definition = path.join(runDir.root, 'kinded.yml');
  fs.writeFileSync(definition, [
    'name: development', 'version: 1',
    'display:', '  gate_kinds:', '    approval: plan-approval',
    'nodes:',
    '  analysis: {uses: "direct:analysis", needs: []}',
    '  approval:', '    type: gate', '    needs: [analysis]', '    ask: "Plan ready?"',
    '    options: {continue: continue, stop-here: stop}', '',
  ].join('\n'));
  fs.writeFileSync(path.join(runDir.root, 'kinded.md'), '# Kinded workflow\n\nA gate with a kind.\n');
  freeze(runDir, { definition });
  write(runDir, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'Planned.' } } });
  const request = requestAt([`--state=${runDir.state}`, '--node=approval']);
  assert.equal(request.gate_kind, 'plan-approval');
  assert.deepEqual(departures(request, REQUEST), []);
  assert.notDeepEqual(departures({ ...request, gate_kind: 'sign-off' }, REQUEST), []);
});

// ---------------------------------------------------------------------------
// the candidate store's section
// ---------------------------------------------------------------------------

const STORE = INTERFACE.candidate_store;
const CANDIDATES_SCRIPT = path.join(SOURCE, STORE.script);
const EDITS_SCRIPT = path.join(SOURCE, STORE.rule_edits.script);

/** A declaration of the store's section, each `see` it holds replaced by the keys it names in `block`. */
function resolved(declaration, block) {
  const out = { ...declaration };
  if (out.see && block[out.see]) {
    out.keys = block[out.see];
    delete out.see;
  }
  if (out.keys) out.keys = Object.fromEntries(Object.entries(out.keys).map(([key, each]) => [key, resolved(each, block)]));
  if (out.items) out.items = resolved(out.items, block);
  return out;
}

const heldTo = (value, keys, block, label) => departures(value, resolved({ type: 'object', keys }, block), label);

test('the candidate store\'s section is the shapes module the two scripts read: its verbs, flags, refusal texts and file shapes', async () => {
  const shapes = await import(pathToFileURL(path.join(SOURCE, 'lib/standards-shapes.mjs')).href);
  assert.deepEqual(Object.keys(STORE).sort(), ['closed', 'location', 'queue', 'record', 'reported_states', 'rule_edits', 'script', 'sighting', 'states', 'verbs']);
  assert.equal(STORE.location, '.maister/standard-candidates');
  assert.deepEqual([STORE.states, STORE.reported_states], [['open', 'applied', 'dismissed', 'merged'], ['open', 'applied', 'dismissed', 'merged', 'expired']]);
  assert.deepEqual(Object.keys(STORE.verbs).sort(), ['applied', 'close', 'decisions', 'dismiss', 'file', 'import', 'latest', 'merge', 'queue', 'show']);
  for (const [verb, spec] of Object.entries(shapes.CANDIDATE_VERBS)) {
    assert.deepEqual([STORE.verbs[verb].flags, STORE.verbs[verb].refusals], [spec.flags, spec.refusals], verb);
  }
  assert.deepEqual(STORE.verbs.applied.flags, ['id', 'file', 'rule', 'by', 'tasks', 'today']);
  assert.deepEqual(STORE.verbs.queue.flags, ['tasks', 'skip', 'today', 'json', 'closed']);
  assert.equal(STORE.queue.closed_flag, '--closed');
  assert.deepEqual(Object.keys(STORE.closed.applied).sort(), ['by', 'date', 'file', 'rule']);
  assert.deepEqual([STORE.closed.applied.file, STORE.closed.applied.rule, STORE.closed.applied.by, STORE.closed.applied.date].map(each => each.required), [false, false, false, true], 'a record from before the file and rule were kept still reads');
  assert.deepEqual(Object.keys(STORE.queue.entry).length, 13);
  assert.deepEqual(Object.keys(STORE.queue.document).sort(), ['closed', 'problems', 'queue']);
  assert.deepEqual(Object.keys(STORE.queue.document_with_closed).sort(), ['closed', 'closed_candidates', 'problems', 'queue']);
  assert.deepEqual(Object.keys(STORE.queue.closing_record).sort(), ['by', 'date', 'file', 'into', 'reason', 'rule']);
  assert.deepEqual(STORE.verbs.decisions.invalid, shapes.DECISIONS_INVALID);
  assert.deepEqual(STORE.verbs.decisions.left_out, shapes.DECISIONS_LEFT_OUT);
  assert.deepEqual(STORE.verbs.decisions.file.keys.decisions.items.keys.decision.values, ['apply', 'dismiss']);
  assert.deepEqual([STORE.rule_edits.verb, STORE.rule_edits.flags, STORE.rule_edits.file.kinds], ['edits', ['edits', 'check', 'out', 'root'], ['replace', 'add', 'retire']]);
  assert.deepEqual([STORE.rule_edits.invalid, STORE.rule_edits.refusals], [shapes.EDITS_INVALID, shapes.EDITS_REFUSED]);
  assert.deepEqual(STORE.rule_edits.report.refused.items.keys.code.values, Object.keys(shapes.EDITS_REFUSED), 'a refused edit names one of the declared codes');
  for (const script of [CANDIDATES_SCRIPT, EDITS_SCRIPT]) {
    assert.ok(fs.readFileSync(script, 'utf8').includes("from '../../../lib/standards-shapes.mjs'"), `${path.basename(script)} takes its shapes from the module`);
  }
});

test('what the store\'s script and the edits verb really write and print departs from nothing the file declares', t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maister-interface-store-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const call = (script, args, expected = 0) => {
    const result = run(script, args, undefined, {}, root);
    assert.equal(result.code, expected, `${args.join(' ')}\n${result.stdout}${result.stderr}`);
    return JSON.parse(result.stdout);
  };
  const today = '--today=2026-01-10';
  const candidate = id => ({ id, label: `Label ${id}`, line: `- Rule ${id} — why: it broke`, destination: 'standards/global/errors.md', evidence: 'group 1', guards: id === 'a' ? 'security' : undefined });
  const runDir = name => path.join(root, '.maister', 'tasks', 'development', name);
  const fileRun = (name, doc) => {
    fs.mkdirSync(runDir(name), { recursive: true });
    fs.writeFileSync(path.join(runDir(name), 'standard-candidates.json'), JSON.stringify({ version: 3, candidates: [], ...doc }));
    return call(CANDIDATES_SCRIPT, ['file', `--run=${runDir(name)}`, today]).filed;
  };
  const [a, b, c, d, e] = fileRun('2026-01-05-first', { candidates: ['a', 'b', 'c', 'd', 'e'].map(candidate) });
  fileRun('2026-01-06-second', { attached: [{ id: a, evidence: 'group 2' }] });
  const [old] = fileRun('2025-11-01-old', { candidates: [candidate('old')] });
  const rules = '.maister/docs/standards/global/errors.md';
  fs.mkdirSync(path.join(root, '.maister/docs/standards/global'), { recursive: true });
  fs.writeFileSync(path.join(root, rules), '## Errors\n\n### Retries\n\nRetry three times.\n\n### Logging\n\nLog once.\n');

  // The decisions file and its report, before anything is closed and for a file that is not one.
  const decisionsDoc = { version: 1, decisions: [{ id: a, decision: 'apply', by: 'Ola' }, { id: b, decision: 'dismiss', by: 'Ola', reason: 'not a rule here' }, { id: 'unknown', decision: 'apply', by: 'Ola' }] };
  fs.writeFileSync(path.join(root, 'decisions.json'), JSON.stringify(decisionsDoc));
  const decisions = STORE.verbs.decisions;
  assert.deepEqual(heldTo(decisionsDoc, decisions.file.keys, {}, 'decisions file'), []);
  const decided = call(CANDIDATES_SCRIPT, ['decisions', '--decisions=decisions.json', today]);
  assert.deepEqual([decided.apply.length, decided.dismiss.length, decided.left_out.length], [1, 1, 1]);
  assert.deepEqual(heldTo(decided, decisions.report, {}, 'decisions report'), []);
  fs.writeFileSync(path.join(root, 'bad.json'), JSON.stringify({ version: 3, decisions: [{ id: a }, 'x'] }));
  const undecided = call(CANDIDATES_SCRIPT, ['decisions', '--decisions=bad.json', today], 1);
  assert.deepEqual(heldTo(undecided, decisions.report, {}, 'refused decisions report'), []);
  for (const each of undecided.invalid) assert.ok(Object.hasOwn(decisions.invalid, each.code), `${each.code} is a declared code`);

  // Every state closed, then the store's files and the queue's two documents.
  call(CANDIDATES_SCRIPT, ['applied', `--id=${a}`, `--file=${rules}`, '--rule=Retries', '--by=Ola', today]);
  call(CANDIDATES_SCRIPT, ['applied', `--id=${b}`, today]);
  call(CANDIDATES_SCRIPT, ['dismiss', `--id=${c}`, '--reason=not a rule here', '--by=Dana', today]);
  call(CANDIDATES_SCRIPT, ['merge', `--into=${e}`, `--id=${d}`, today]);
  const states = {};
  for (const id of [a, b, c, d, e, old]) {
    const record = JSON.parse(fs.readFileSync(path.join(root, STORE.location, `${id}.json`), 'utf8'));
    assert.deepEqual(heldTo(record, STORE.record, {}, `${id}.json`), []);
    assert.deepEqual(Object.keys(record).sort(), Object.keys(STORE.record).sort(), 'a file holds every declared key and no other');
    if (record.state === 'open') assert.equal(record.closed, null);
    else assert.deepEqual(heldTo(record.closed, STORE.closed[record.state], {}, `${id}.json closed`), []);
    states[record.state] = (states[record.state] ?? 0) + 1;
  }
  assert.deepEqual(states, { applied: 2, dismissed: 1, merged: 1, open: 2 });
  const plain = call(CANDIDATES_SCRIPT, ['queue', '--json', today]);
  assert.deepEqual(heldTo(plain, STORE.queue.document, STORE.queue, 'queue --json'), []);
  assert.equal(plain.queue.length, 1);
  const withClosed = call(CANDIDATES_SCRIPT, ['queue', '--json', '--closed', today]);
  assert.deepEqual(heldTo(withClosed, STORE.queue.document_with_closed, STORE.queue, 'queue --json --closed'), []);
  assert.deepEqual(withClosed.closed_candidates.map(each => each.state).sort(), ['applied', 'applied', 'dismissed', 'expired', 'merged']);
  assert.notDeepEqual(heldTo(withClosed, STORE.queue.document, STORE.queue, 'queue --json'), [], 'the default document declares no closed list');

  // The edits file, and the edits report with an edit applied and one refused, and for a file that is not one.
  const edits = STORE.rule_edits;
  const editsDoc = { version: 1, edits: [
    { file: rules, rule: 'Retries', base: '### Retries\n\nRetry three times.', text: '### Retries\n\nRetry twice.', by: 'Ola', reason: 'three was too many' },
    { file: rules, rule: 'Logging', base: '### Logging\n\nLog twice.', text: null, by: 'Ola' },
    { file: rules, rule: 'Timeouts', base: null, text: '### Timeouts\n\nSet one.', by: 'Ola' },
  ] };
  fs.writeFileSync(path.join(root, 'edits.json'), JSON.stringify(editsDoc));
  assert.deepEqual(heldTo(editsDoc, edits.file.keys, {}, 'edits file'), []);
  const edited = call(EDITS_SCRIPT, ['edits', '--edits=edits.json']);
  assert.deepEqual([edited.applied.map(each => each.kind), edited.refused.map(each => each.code)], [['replace', 'add'], ['edit-base-moved']]);
  assert.deepEqual(heldTo(edited, edits.report, {}, 'edits report'), []);
  fs.writeFileSync(path.join(root, 'bad-edits.json'), JSON.stringify({ version: 1, edits: [{ file: 'README.md', rule: 'A', text: 'no heading', by: 'Ola' }] }));
  const unedited = call(EDITS_SCRIPT, ['edits', '--edits=bad-edits.json'], 1);
  assert.deepEqual(heldTo(unedited, edits.report, {}, 'refused edits report'), []);
  assert.deepEqual(unedited.invalid.map(each => each.code), ['edit-text-not-a-rule', 'edit-file-outside']);
});

test('the file declares the standards a step and its task groups applied, from the constants the reader and the writer use', async () => {
  const shapes = await import(pathToFileURL(path.join(SOURCE, 'skills/workflow-engine/scripts/lib/interface-shapes.mjs')));
  const declared = INTERFACE.state.summary_standards;
  assert.deepEqual(Object.keys(declared).sort(), ['cap', 'keys', 'notes', 'section', 'writer_keys']);
  assert.deepEqual([declared.section, declared.cap], [shapes.STANDARDS_SECTION, shapes.STANDARDS_CAP]);
  assert.deepEqual([declared.section, declared.cap], ['Standards Applied', 64]);
  assert.deepEqual(Object.keys(declared.keys).sort(), Object.keys(shapes.SUMMARY_STANDARDS_KEYS).sort());
  assert.deepEqual(declared.writer_keys, shapes.SUMMARY_STANDARDS_WRITER_KEYS);
  assert.deepEqual(declared.notes, shapes.STANDARD_NOTES);
  const standard = { file: { type: 'string', required: true }, rule: { type: 'string|null', required: true } };
  assert.deepEqual(declared.keys.standards_applied, { type: 'array|null', required: false, items: { type: 'object', keys: standard } });
  assert.deepEqual(declared.keys.task_groups.items.keys.standards_applied.items.keys, standard, 'a group names a standard as a step does');
  assert.deepEqual(Object.keys(INTERFACE.candidate_store.closed.applied).filter(key => Object.hasOwn(standard, key)), ['file', 'rule'], 'the two spellings of the candidate store\'s applied record');

  // What the writer records is what is declared: a group return and a step's own list.
  const scratched = scratch({ after() {} }, { type: 'standards-applied' });
  try {
    const file = '.maister/docs/standards/global/naming.md';
    fs.mkdirSync(path.dirname(path.join(scratched.root, file)), { recursive: true });
    fs.writeFileSync(path.join(scratched.root, file), '### Name a file for what it holds\n\nNo process ids.\n');
    freeze(scratched, { definition: path.join(FIXTURES, 'definitions/standards-applied.yml') });
    const dir = path.join(scratched.dir, 'implementation');
    fs.mkdirSync(path.join(dir, 'group-reports'), { recursive: true });
    const rows = Array.from({ length: shapes.STANDARDS_CAP + 1 }, () => `| ${file} | Name a file for what it holds | plan | x |`);
    const report = ['### Standards Applied', '', '| File | Rule | Source | How it was applied |', '|---|---|---|---|', ...rows, ''].join('\n');
    fs.writeFileSync(path.join(dir, 'change-report.md'), report);
    fs.writeFileSync(path.join(dir, 'group-reports/group-1.md'), report);
    fs.writeFileSync(path.join(dir, 'implementation-plan.md'), '### Task Group 1: Parser\n\n- [ ] 1.1 Write the parser\n');
    fs.writeFileSync(path.join(dir, 'work-log.md'), '# Work Log\n');
    fs.writeFileSync(path.join(dir, '.work-log-entry.md'), 'Done.\n');
    write(scratched, { node_summaries: { implement: { standards_from: 'implementation/change-report.md' } } });
    assert.equal(verb(['wave-start', `--plan=${path.join(dir, 'implementation-plan.md')}`, '--wave=1', '--groups=1']).code, 0);
    assert.equal(verb(['group-done', `--plan=${path.join(dir, 'implementation-plan.md')}`, '--groups=1', `--entry-file=${path.join(dir, '.work-log-entry.md')}`]).code, 0);
    const summaries = JSON.parse(JSON.stringify(parse(fs.readFileSync(scratched.state, 'utf8')))).node_summaries;
    const step = Object.keys(summaries.implement).filter(key => key !== 'status');
    assert.deepEqual(step.sort(), ['standards_applied', 'standards_from', 'standards_kept']);
    for (const key of step) assert.ok(Object.hasOwn(declared.keys, key), `${key} is declared`);
    const [group] = summaries.build.task_groups;
    assert.deepEqual(Object.keys(group).sort(), Object.keys(declared.keys.task_groups.items.keys).sort());
    assert.deepEqual(group.standards_applied, summaries.implement.standards_applied);
    assert.deepEqual(Object.keys(group.standards_applied[0]), ['file', 'rule']);
  } finally {
    fs.rmSync(scratched.root, { recursive: true, force: true });
  }
});

test('a manifest a real turn writes with notes, reuse, areas, a phone version and a prototype scene departs from nothing the file declares', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-interface-manifest-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const task = path.join(root, '.maister', 'tasks', 'development', '2026-01-01-task');
  fs.mkdirSync(task, { recursive: true });
  const turn = args => {
    const result = run(path.join(STUDIO, 'turn.mjs'), args, undefined, {}, root);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    return JSON.parse(result.stdout);
  };
  const started = turn(['begin', `--task-path=${task}`]);
  writeMockupInput(started.version_dir, {
    reuse: ['The row is the shared table row.'],
    areas: [{ id: 'layout', title: 'Layout', options: [{ id: 'list', title: 'One list', screens: ['inbox'] }] }],
    screens: [
      { slug: 'inbox', title: 'Inbox', html: '<p>inbox</p>', notes: 'Bulk actions above the list.', phone: 'inbox-phone' },
      { slug: 'inbox-phone', title: 'Inbox on a phone', html: '<p>inbox</p>' },
    ],
  });
  turn(['finish', `--task-path=${task}`, `--version=${started.version}`]);
  const manifest = JSON.parse(fs.readFileSync(path.join(started.version_dir, 'manifest.json'), 'utf8'));
  for (const key of ['areas', 'reuse']) assert.ok(Object.hasOwn(manifest, key), `the manifest carries ${key}`);
  assert.deepEqual(departures(manifest, { type: 'object', keys: INTERFACE.mockup_studio.manifest }, 'manifest'), []);
});

test('the file publishes the rework request key, the question answer block and the two refusals, and removes nothing the committed file held', () => {
  assert.deepEqual(INTERFACE.gate_request.keys.rework, {
    type: 'object',
    required: false,
    keys: { kind: { type: 'string', required: true, values: ['questions', 'decision-areas', 'findings'] } },
  });
  assert.deepEqual(INTERFACE.question_answer.keys.option, { type: 'string', required: false });
  assert.deepEqual(INTERFACE.question_answer.keys.answers, { type: 'object', required: false });
  assert.deepEqual(INTERFACE.question_answer.keys.rework, { type: 'object', required: false, keys: { note: { type: 'string', required: true } } });
  const verbs = INTERFACE.engine.verbs;
  const folding = Object.entries(verbs).filter(([, spec]) => spec.refusals.includes('state-rework-not-offered')).map(([verb]) => verb);
  assert.ok(folding.includes('write-state'), 'the state writer refuses a change its request did not offer');
  for (const verb of ['gate-brief', 'gate-request']) assert.ok(verbs[verb].refusals.includes('gate-brief-not-reopened'), `${verb} refuses a gate not reopened`);
  const committed = JSON.parse(execFileSync('git', ['show', 'HEAD:plugins/maister/interface.json'], { cwd: ROOT, encoding: 'utf8' }));
  const lost = [];
  (function walk(before, after, where) {
    if (Array.isArray(before)) {
      for (const member of before) if (typeof member !== 'object' && !after.includes(member)) lost.push(`${where}[${member}]`);
    } else if (before && typeof before === 'object') {
      for (const key of Object.keys(before)) {
        if (where === '' && ['interface_version', 'generated'].includes(key)) continue;
        if (!after || !Object.hasOwn(after, key)) lost.push(`${where}.${key}`);
        else walk(before[key], after[key], `${where}.${key}`);
      }
    } else if (before !== after) lost.push(where);
  })(committed, INTERFACE, '');
  // The keys major steps removed: a gate checkpoint's grants, and the lines of
  // a request a driver builds itself. Allowed whether or not the committed
  // file still holds them.
  const removed = ['.checkpoint.keys.gate.grants', ...['opening', 'first_risk', 'left_out'].map(key => `.gate_request.keys.${key}`)];
  // What a point's mark means may be said in other words; no reader compares them.
  const reworded = where => where.startsWith('.state.summary_risk.notes.');
  assert.deepEqual(lost.filter(where => !removed.includes(where) && !reworded(where)), [], 'nothing else the committed file held is removed or changed');
});

// ---------------------------------------------------------------------------
// open product choices and the opening check
// ---------------------------------------------------------------------------

const optional = (type, extra = {}) => ({ type, required: false, ...extra });
const WAY_ITEM = { type: 'object', keys: { id: { type: 'string', required: true }, way: { type: 'string', required: true }, brings: optional('string') } };

test('every row of the choices and opening interface is in the file, as additions to what 3.7 held', () => {
  const risk = INTERFACE.state.summary_risk.keys;
  for (const key of ['ways', 'choice', 'answer', 'left_open']) assert.ok(Object.hasOwn(risk, key), `a summary risk may carry ${key}`);
  assert.deepEqual(risk.ways, { type: 'array', required: false, items: WAY_ITEM });
  assert.deepEqual(risk.left_open, optional('boolean'));
  assert.equal(risk.risk.required, true, 'the 3.7 keys keep their shape');
  const gate = INTERFACE.checkpoint.keys.gate;
  assert.deepEqual(gate.risks.keys.open.items.keys.ways, { type: 'array', required: false, items: WAY_ITEM });
  assert.deepEqual(gate.risks.keys.open.items.keys.choice, optional('string'));
  assert.deepEqual(Object.keys(gate.picks.items.keys).sort(), ['answer', 'answered_in', 'choice', 'question', 'redo']);
  assert.deepEqual(Object.keys(gate.picks.items.keys.redo.keys).sort(), ['because', 'option']);
  assert.equal(gate.picks.required, false);
  assert.equal(INTERFACE.gate_request.keys.choices.required, false, 'a request may carry choices');
  for (const key of ['opening', 'first_risk', 'left_out']) assert.ok(!Object.hasOwn(INTERFACE.gate_request.keys, key), `a request carries no ${key}`);
  assert.deepEqual(Object.keys(INTERFACE.gate_request.keys.choices.items.keys).sort(), ['choice', 'explanation', 'leaning', 'node', 'question', 'ways']);
  assert.deepEqual(INTERFACE.gate_answer.keys.picks, optional('object'));
  assert.deepEqual(INTERFACE.gate_answer.keys.ask_first, optional('array', { items: { type: 'string' } }));
  assert.equal(INTERFACE.choices.answer_option, 'choices', 'the reserved word an answer block gives as its option');
  assert.deepEqual(INTERFACE.choices.decision_keys, ['answer', 'answered_in', 'choice', 'left_open', 'node', 'question', 'redo', 'way']);
  assert.deepEqual(INTERFACE.choices.owed, { verb: 'resume-check', key: 'choices_owed', keys: ['answer', 'choice', 'documents', 'node', 'question'] });
  assert.ok(INTERFACE.state.node_keys.includes('asked_again'), 'a gate\'s entry counts the times it was asked again with nothing revised');
  assert.ok(INTERFACE.state.writer_fields.includes('asked_again'));
  const kinds = INTERFACE.checkpoint.subject_kinds;
  assert.ok(kinds.includes('report') && kinds.indexOf('report') < kinds.indexOf('brief'), 'a report is read ahead of a brief');
  assert.deepEqual(INTERFACE.documents, {
    kinds: ['document', 'note'],
    declared_in: ['definition', 'overlay', 'profile'],
    key: 'document_kinds',
    warnings: ['document-kind-not-markdown', 'document-kind-unknown-artifact', 'document-kind-unknown-node'],
    opening_warning: 'document-opening',
  });
  assert.ok(INTERFACE.engine.verbs['gate-brief'].flags.includes('choices'));
  for (const name of ['node-brief', 'gate-brief']) assert.ok(INTERFACE.engine.verbs[name].flags.includes('read-only'), name);
  assert.ok(INTERFACE.engine.verbs['gate-request'].flags.includes('choices'));
  assert.ok(INTERFACE.engine.verbs['write-state'].refusals.includes('state-choice-unknown'));
});

test('nothing interface 3.7 held is gone or changed: what 4.0 removed came after it', () => {
  // The fixture is the file as 3.7 was published, less its `generated` line.
  const before = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'interface-3.7.json'), 'utf8'));
  const [major, minor] = INTERFACE.interface_version.split('.').map(Number);
  assert.ok(major > 3 || (major === 3 && minor > 7), INTERFACE.interface_version);
  const gone = [];
  (function walk(was, now, at) {
    if (Array.isArray(was)) {
      if (!Array.isArray(now)) gone.push(at);
      else for (const each of was) if (!now.some(one => JSON.stringify(one) === JSON.stringify(each)) && typeof each !== 'object') gone.push(`${at}[${each}]`);
      if (Array.isArray(now)) was.forEach((each, i) => { if (isMap(each)) walk(each, now[i], `${at}[${i}]`); });
    } else if (isMap(was)) {
      if (!isMap(now)) gone.push(at);
      else for (const key of Object.keys(was)) {
        if (!Object.hasOwn(now, key)) gone.push(`${at}.${key}`);
        else if (key !== 'interface_version') walk(was[key], now[key], `${at}.${key}`);
      }
    } else if (was !== now) gone.push(at);
  }(before, INTERFACE, '$'));
  assert.deepEqual(gone, []);
});

test('the request and the checkpoint of a real run with an open choice carry only declared keys', t => {
  const runDir = scratch(t);
  const dir = path.join(runDir.root, 'definitions');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'asking.yml'), fs.readFileSync(path.join(FIXTURES, 'definitions/revise.yml'), 'utf8'));
  fs.copyFileSync(path.join(FIXTURES, 'definitions/revise.md'), path.join(dir, 'asking.md'));
  freeze(runDir, { definition: path.join(dir, 'asking.yml') });
  write(runDir, {
    nodes: { draft: { status: 'completed', values: { needs_figures: false } }, figures: { status: 'skipped' }, 'side-note': { status: 'completed' }, review: { status: 'completed' } },
    node_summaries: {
      draft: { summary: 'Drafted.', risks: ['Your choice: Can a lent book join the queue? → Yes, it waits | No'] },
      review: { summary: 'Reviewed the guide. It reads well.' },
    },
  });
  const request = requestAt([`--state=${runDir.state}`, '--node=review-approval']);
  assert.equal(request.choices.length, 1, 'the choice is in the request');
  assert.ok(request.context.checkpoint.risks.open.some(each => each.choice && each.ways.length === 2), 'and in the checkpoint\'s open risks');
  assert.deepEqual(departures(request, REQUEST), []);
});

test('gate-brief and gate-request list --choices, and write-state the refusal state-choice-unknown', () => {
  for (const verbName of ['gate-brief', 'gate-request']) assert.ok(INTERFACE.engine.verbs[verbName].flags.includes('choices'), `${verbName} takes --choices`);
  assert.ok(INTERFACE.engine.verbs['write-state'].refusals.includes('state-choice-unknown'));
});

test('the context keys the engine knows and what a node\'s brief entry may hold are in the interface', () => {
  assert.deepEqual([...INTERFACE.grammar.brief_keys].sort(), ['absent', 'budget', 'context', 'delegates', 'recommends', 'summary_keys']);
  for (const key of ['work_reference', 'design_resources', 'project_context.project_doc_paths', 'verification_context.suite_run']) {
    assert.ok(INTERFACE.state.context_keys.includes(key), key);
  }
});
