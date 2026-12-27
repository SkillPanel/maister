import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE, ENGINE_DIR, FIXTURES, ROOT, freeze, freezePatch, maskRoot, readState, run as runScript, scratch, scratchPlugin, verb, write } from '../helpers.mjs';
import { readDefinition } from '../../plugins/maister/skills/workflow-engine/scripts/lib/definition.mjs';
import { GATE_KINDS, displayOf, gateKindOf } from '../../plugins/maister/skills/workflow-engine/scripts/lib/display.mjs';
import { GATE_KINDS_READ } from '../../plugins/maister/skills/workflow-engine/scripts/lib/interface-shapes.mjs';
import { locate } from '../../plugins/maister/skills/workflow-engine/scripts/lib/locate.mjs';

// A definition says what kind of checkpoint each of its gates is, in its
// `display:` block: `gate_kinds`, gate id to one of a closed list. The kind is
// validated where it is written, merged like every display key, carried on the
// gate's checkpoint and its request, and read for a definition or a run before
// any gate is asked. It is a label: a gate with any kind is classed exactly as
// the same gate with none.

const LIST = GATE_KINDS.join(', ');
const TAIL = ' — leave the gate out when none fits rather than a new name, because a reader routes and labels by these alone';

const DEFINITION = [
  'name: notes', 'version: 1', 'description: "Drafts release notes and has them approved."',
  'nodes:',
  '  draft: {uses: "direct:draft", needs: []}',
  '  approve:', '    type: gate', '    needs: [draft]', '    ask: "Notes ready. Continue?"',
  '    options: {continue: continue, stop-here: stop}',
  '  publish: {uses: "direct:publish", needs: [approve]}',
  '  release:', '    type: gate', '    needs: [publish]', '    ask: "Published. Continue?"',
  '    options: {continue: continue, stop-here: stop}',
];
const COMPANION = '# Notes\n\nDrafts release notes and has them approved.\n';

/** A project holding the `notes` workflow with `display` (raw YAML lines under `display:`), and any further files. */
function project(t, display = [], files = {}) {
  const run = scratch(t, { type: 'notes', name: '2026-12-01-notes' });
  const home = path.join(run.root, '.maister/workflows');
  fs.mkdirSync(home, { recursive: true });
  const block = display.length ? ['display:', ...display.map(line => `  ${line}`)] : [];
  fs.writeFileSync(path.join(home, 'notes.yml'), `${[...DEFINITION, ...block].join('\n')}\n`);
  fs.writeFileSync(path.join(home, 'notes.md'), COMPANION);
  for (const [name, lines] of Object.entries(files)) fs.writeFileSync(path.join(home, name), `${lines.join('\n')}\n`);
  return { run, home, definition: path.join(home, 'notes.yml'), file: name => path.join(home, name) };
}

function validate(...args) {
  const result = verb(['validate', ...args]);
  return { code: result.code, report: JSON.parse(result.stdout) };
}

function located(root, ...args) {
  const result = runScript(ENGINE, ['locate', ...args], undefined, { CLAUDE_PROJECT_DIR: root }, root);
  return { code: result.code, report: JSON.parse(result.stdout) };
}

const brief = (state, node, form) => JSON.parse(verb(['gate-brief', `--state=${state}`, `--node=${node}`, form]).stdout);

// ---------------------------------------------------------------------------
// the list and the merge
// ---------------------------------------------------------------------------

test('the kinds are a closed list of ten, spelled as the grammar spells closed values', () => {
  assert.deepEqual(GATE_KINDS, [
    'scope-approval', 'direction-approval', 'design-approval', 'technical-design', 'specification',
    'plan-approval', 'code-approval', 'verification-approval', 'findings-approval', 'documentation-approval',
  ]);
  for (const kind of GATE_KINDS) assert.match(kind, /^[a-z]+(-[a-z]+)*$/);
});

test('displayOf: an overlay sets or changes a kind, a profile has the last word, and a value outside the list never reaches a reader', () => {
  const definition = { display: { gate_kinds: { approve: 'documentation-approval', release: 'code-approval', draft: 'made-up', publish: 7 } } };
  const overlay = { display: { gate_kinds: { release: 'plan-approval', extra: 'findings-approval' } }, profiles: { strict: { display: { gate_kinds: { approve: 'specification' } } } } };
  const base = displayOf({ definition });
  assert.deepEqual({ ...base.gate_kinds }, { approve: 'documentation-approval', release: 'code-approval' });
  assert.equal(gateKindOf(base, 'approve'), 'documentation-approval');
  assert.equal(gateKindOf(base, 'draft'), null);
  assert.equal(gateKindOf(displayOf(), 'approve'), null);
  assert.deepEqual({ ...displayOf({ definition, overlays: [overlay] }).gate_kinds },
    { approve: 'documentation-approval', release: 'plan-approval', extra: 'findings-approval' });
  assert.equal(displayOf({ definition, overlays: [overlay], profile: 'strict' }).gate_kinds.approve, 'specification');
});

// ---------------------------------------------------------------------------
// validate
// ---------------------------------------------------------------------------

test('a kind for each gate validates cleanly', t => {
  const { definition } = project(t, ['gate_kinds:', '  approve: documentation-approval', '  release: code-approval']);
  const { code, report } = validate(`--definition=${definition}`);
  assert.equal(code, 0, JSON.stringify(report.errors));
  assert.deepEqual(report.warnings, []);
});

const REFUSED = [
  ['a kind outside the list', ['gate_kinds:', '  approve: sign-off'], 'display.gate_kinds.approve', 'approve',
    `"sign-off" is not a gate kind; the admitted values are ${LIST}${TAIL}`],
  ['a kind that is no string', ['gate_kinds:', '  approve: {of: plan-approval}'], 'display.gate_kinds.approve', 'approve',
    `a gate kind is one of ${LIST}; {of} is not`],
  ['a block that is no mapping', ['gate_kinds: plan-approval'], 'display.gate_kinds', null,
    'display.gate_kinds is a mapping of gate id to gate kind; "plan-approval" is not'],
  ['a key that is no node of the definition', ['gate_kinds:', '  sign-off: plan-approval'], 'display.gate_kinds.sign-off', 'sign-off',
    'gate_kinds names "sign-off", which no node declares; a kind belongs to a gate of this definition'],
  ['a kind on a node that is not a gate', ['gate_kinds:', '  draft: plan-approval'], 'display.gate_kinds.draft', 'draft',
    'gate_kinds names "draft", which is not a gate; only a gate has a kind'],
];

for (const [label, display, at, node, message] of REFUSED) {
  test(`validate refuses ${label}, naming the file, the path and what is admitted`, t => {
    const { definition } = project(t, display);
    const { code, report } = validate(`--definition=${definition}`);
    assert.equal(code, 1);
    const found = report.errors.filter(error => error.path === at);
    assert.equal(found.length, 1, JSON.stringify(report.errors));
    assert.equal(found[0].message, message);
    assert.equal(found[0].file, definition);
    if (node !== null) assert.equal(found[0].node, node);
  });
}

test('an overlay sets a kind the way it sets a title, and a bad one is refused naming the overlay, resolved and standalone', t => {
  const good = project(t, ['gate_kinds:', '  approve: documentation-approval'], {
    'kinds.yml': ['extends: notes.yml', 'version: 1', 'display:', '  gate_kinds:', '    approve: specification', '    release: code-approval'],
  });
  const fine = validate(`--definition=${good.definition}`, `--overlay=${good.file('kinds.yml')}`);
  assert.equal(fine.code, 0, JSON.stringify(fine.report.errors));

  const bad = project(t, [], {
    'kinds.yml': ['extends: notes.yml', 'version: 1', 'display:', '  gate_kinds:', '    approve: sign-off', '    draft: plan-approval',
      'profiles:', '  strict:', '    display:', '      gate_kinds:', '        release: none'],
  });
  const overlay = bad.file('kinds.yml');
  const resolved = validate(`--definition=${bad.definition}`, `--overlay=${overlay}`);
  assert.equal(resolved.code, 1);
  assert.deepEqual(resolved.report.errors.map(error => [error.file, error.path]).sort(), [
    [overlay, 'display.gate_kinds.approve'],
    [overlay, 'display.gate_kinds.draft'],
    [overlay, 'profiles.strict.display.gate_kinds.release'],
  ]);
  const standalone = validate(`--overlay=${overlay}`);
  assert.deepEqual(standalone.report.errors.map(error => error.path).sort(), ['display.gate_kinds.approve', 'profiles.strict.display.gate_kinds.release'],
    'on its own an overlay is judged by its values; whether a key names a gate needs the graph');
});

test('a kind for a gate an overlay disables is passed over, so the base stays valid under it', t => {
  const { definition, file } = project(t, ['gate_kinds:', '  approve: documentation-approval', '  release: code-approval'], {
    'short.yml': ['extends: notes.yml', 'version: 1', 'disable: [release]'],
  });
  const { code, report } = validate(`--definition=${definition}`, `--overlay=${file('short.yml')}`);
  assert.equal(code, 0, JSON.stringify(report.errors));
  assert.deepEqual(report.warnings.filter(warning => warning.includes('gate_kinds')), []);
});

test('an unknown display key is still refused, and the error lists every accepted key', t => {
  const { definition } = project(t, ['gate_kind:', '  approve: plan-approval']);
  const { report } = validate(`--definition=${definition}`);
  const error = report.errors.find(each => each.path === 'display.gate_kind');
  assert.match(error.message, /did you mean "gate_kinds"\? The accepted keys are icons, titles, option_labels, headers, asks, part_asks, revised_asks, gate_kinds, main_result, option_outcomes, opening_checkpoints, subjects$/);
});

// ---------------------------------------------------------------------------
// the checkpoint and the request
// ---------------------------------------------------------------------------

/** A run of the project's workflow frozen with `options`, its first step closed. */
function atGate(t, display, files = {}, options = {}) {
  const made = project(t, display, files);
  freeze(made.run, { definition: made.definition, ...options(made) });
  write(made.run, { nodes: { draft: { status: 'completed' } }, node_summaries: { draft: { summary: 'Drafted the notes.' } } });
  return made;
}

const none = () => ({});

test('a gate with a declared kind carries it on its checkpoint and its request; one with none carries no key', t => {
  const { run } = atGate(t, ['gate_kinds:', '  approve: documentation-approval'], {}, none);
  const checkpoint = brief(run.state, 'approve', '--checkpoint');
  assert.equal(checkpoint.gate_kind, 'documentation-approval');
  assert.equal(checkpoint.kind, 'gate', 'the checkpoint\'s own kind is untouched');
  const request = brief(run.state, 'approve', '--request');
  assert.equal(request.gate_kind, 'documentation-approval');
  assert.equal(request.kind, 'gate');
  assert.equal(request.context.checkpoint.gate_kind, 'documentation-approval');

  const plain = atGate(t, [], {}, none);
  const bare = brief(plain.run.state, 'approve', '--request');
  assert.equal(Object.hasOwn(bare, 'gate_kind'), false);
  assert.equal(Object.hasOwn(bare.context.checkpoint, 'gate_kind'), false);
  assert.equal(Object.hasOwn(brief(plain.run.state, 'approve', '--checkpoint'), 'gate_kind'), false);
});

const LAYERED = {
  'kinds.yml': ['extends: notes.yml', 'version: 1', 'display:', '  gate_kinds:', '    approve: specification',
    'profiles:', '  strict:', '    display:', '      gate_kinds:', '        release: plan-approval'],
};
const BASE_KINDS = ['gate_kinds:', '  approve: documentation-approval', '  release: code-approval'];

test('a run frozen under an overlay and a profile asks with the kinds they declare', t => {
  const { run } = atGate(t, BASE_KINDS, LAYERED, made => ({ overlays: [made.file('kinds.yml')], profile: 'strict' }));
  assert.equal(brief(run.state, 'approve', '--request').gate_kind, 'specification');
  assert.deepEqual(readState(run).workflow.profile, 'strict');
  assert.equal(Object.hasOwn(readState(run).workflow, 'gate_kinds'), false, 'the state records the sources, never the kinds');
});

// ---------------------------------------------------------------------------
// before any gate is asked: a definition by name, a run by its state
// ---------------------------------------------------------------------------

test('locate --name reports the kinds of the gates a run of that name would freeze', t => {
  const { run, file } = project(t, BASE_KINDS, {
    ...LAYERED,
    'short.yml': ['extends: notes.yml', 'version: 1', 'disable: [release]'],
  });
  assert.deepEqual(located(run.root, '--name=notes').report.gate_kinds, { approve: 'documentation-approval', release: 'code-approval' });
  assert.deepEqual(located(run.root, '--name=notes', `--overlay=${file('kinds.yml')}`).report.gate_kinds, { approve: 'specification', release: 'code-approval' });
  assert.deepEqual(located(run.root, '--name=notes', `--overlay=${file('kinds.yml')}`, '--profile=strict').report.gate_kinds, { approve: 'specification', release: 'plan-approval' });
  assert.deepEqual(located(run.root, '--name=notes', `--overlay=${file('short.yml')}`).report.gate_kinds, { approve: 'documentation-approval' }, 'a disabled gate has no kind to report');
});

test('locate --state reports a run\'s kinds from the definition, overlays and profile it recorded, before any gate is asked', t => {
  const made = project(t, BASE_KINDS, LAYERED);
  const overlay = made.file('kinds.yml');
  freeze(made.run, { definition: made.definition, overlays: [overlay], profile: 'strict' });

  // From any working directory: the run's own project root is the one read.
  const { code, report } = located(ROOT, `--state=${made.run.state}`);
  assert.equal(code, 0, JSON.stringify(report.errors));
  assert.deepEqual(report, {
    ok: true,
    errors: [],
    name: 'notes',
    definition: '.maister/workflows/notes.yml',
    overlays: ['.maister/workflows/kinds.yml'],
    profile: 'strict',
    gate_kinds: { approve: 'specification', release: 'plan-approval' },
  });
  // The same run by its name alone would read the base: the overlay and the profile are the run's.
  assert.deepEqual(located(made.run.root, '--name=notes').report.gate_kinds, { approve: 'documentation-approval', release: 'code-approval' });
  // What the verb reports is what the gate is then asked with.
  write(made.run, { nodes: { draft: { status: 'completed' } }, node_summaries: { draft: { summary: 'Drafted the notes.' } } });
  assert.equal(brief(made.run.state, 'approve', '--request').gate_kind, report.gate_kinds.approve);

  // A run frozen without them reads the base's kinds, and one whose definition declares none an empty map.
  const base = project(t, BASE_KINDS, LAYERED);
  freeze(base.run, { definition: base.definition });
  assert.deepEqual(located(ROOT, `--state=${base.run.state}`).report.gate_kinds, { approve: 'documentation-approval', release: 'code-approval' });
  const plain = project(t);
  freeze(plain.run, { definition: plain.definition });
  assert.deepEqual(located(ROOT, `--state=${plain.run.state}`).report.gate_kinds, {});
});

test('locate --state keeps to the gates the run froze, and refuses a state it cannot answer for', t => {
  const made = project(t, BASE_KINDS, { 'short.yml': ['extends: notes.yml', 'version: 1', 'disable: [release]'] });
  freeze(made.run, { definition: made.definition, overlays: [made.file('short.yml')] });
  assert.deepEqual(located(ROOT, `--state=${made.run.state}`).report.gate_kinds, { approve: 'documentation-approval' });

  const missing = located(ROOT, `--state=${path.join(made.run.dir, 'absent.yml')}`);
  assert.equal(missing.code, 1);
  assert.equal(missing.report.errors[0].path, 'state');
  assert.match(missing.report.errors[0].message, /cannot be read as a state document/);

  const unfrozen = path.join(made.run.dir, 'unfrozen.yml');
  fs.writeFileSync(unfrozen, 'task:\n  title: "No run"\n');
  assert.match(located(ROOT, `--state=${unfrozen}`).report.errors[0].message, /carries no workflow block/);

  // A recorded overlay that is gone is refused, never answered with the base's kinds.
  fs.rmSync(made.file('short.yml'));
  const gone = located(ROOT, `--state=${made.run.state}`);
  assert.equal(gone.code, 1);
  assert.equal(gone.report.ok, false);
  assert.equal(Object.hasOwn(gone.report, 'gate_kinds'), false);

  const both = runScript(ENGINE, ['locate', `--state=${made.run.state}`, '--name=notes']);
  assert.equal(both.code, 2);
  assert.match(both.stderr, /locate takes --state or --name, never both/);
});

test('the verb, flag and key a reader takes the kinds from are the ones the two answers carry', t => {
  assert.deepEqual(GATE_KINDS_READ, {
    definition: { verb: 'locate', flag: 'name', key: 'gate_kinds' },
    run: { verb: 'locate', flag: 'state', key: 'gate_kinds' },
  });
  const made = project(t, BASE_KINDS);
  freeze(made.run, { definition: made.definition });
  assert.ok(Object.hasOwn(locate({ name: 'notes', project: made.run.root }), GATE_KINDS_READ.definition.key));
  assert.ok(Object.hasOwn(locate({ state: made.run.state }), GATE_KINDS_READ.run.key));
});

// ---------------------------------------------------------------------------
// the built-in definitions
// ---------------------------------------------------------------------------

const BUILTINS = fs.readdirSync(path.join(ENGINE_DIR, 'workflows')).filter(name => name.endsWith('.yml')).map(name => name.slice(0, -4));

for (const name of BUILTINS) {
  test(`built-in ${name} declares a kind for every gate, and for nothing else`, () => {
    const file = path.join(ENGINE_DIR, 'workflows', `${name}.yml`);
    const result = verb(['resolve', `--definition=${file}`]);
    assert.equal(result.code, 0, result.stderr);
    const gates = JSON.parse(result.stdout).nodes.filter(node => node.type === 'gate').map(node => node.id);
    const kinds = { ...displayOf({ definition: readDefinition(file) }).gate_kinds };
    assert.deepEqual(Object.keys(kinds).sort(), [...gates].sort());
    for (const gate of gates) assert.ok(GATE_KINDS.includes(kinds[gate]), `${name}/${gate}`);
  });
}

test('a built-in\'s kinds are read by its name, and the reference page names each checkpoint\'s kind', t => {
  const { run } = project(t);
  assert.deepEqual(located(run.root, '--name=research').report.gate_kinds, {
    'foundation-approval': 'findings-approval', 'findings-approval': 'findings-approval', 'convergence-approval': 'direction-approval', 'design-approval': 'technical-design',
  });
  assert.deepEqual(located(run.root, '--name=mockup-studio').report.gate_kinds, {}, 'a workflow with no gate has none');
  const fresh = runScript(path.join(ROOT, 'tools/workflow-reference.mjs'), ['--check'], undefined, {}, ROOT);
  assert.equal(fresh.code, 0, fresh.stdout + fresh.stderr);
  const page = fs.readFileSync(path.join(ROOT, 'docs/workflow-reference.md'), 'utf8');
  assert.ok(page.includes('**`planning-approval`** (kind `plan-approval`) asks:'));
  assert.ok(page.includes('**`docs-approval`** (kind `documentation-approval`) asks:'));
});

test('the reference page\'s check reads a CRLF checkout of the page as the page, and still finds a changed one', t => {
  // A Windows checkout holds every file .gitattributes leaves alone with CRLF, this page included.
  const out = path.join(scratch(t).root, 'workflow-reference.md');
  const tool = path.join(ROOT, 'tools/workflow-reference.mjs');
  assert.equal(runScript(tool, ['--out', out], undefined, {}, ROOT).code, 0);
  const page = fs.readFileSync(out, 'utf8');
  fs.writeFileSync(out, page.replace(/\n/g, '\r\n'));
  const crlf = runScript(tool, ['--out', out, '--check'], undefined, {}, ROOT);
  assert.equal(crlf.code, 0, crlf.stdout + crlf.stderr);
  fs.writeFileSync(out, page.replace('asks:', 'says:').replace(/\n/g, '\r\n'));
  assert.equal(runScript(tool, ['--out', out, '--check'], undefined, {}, ROOT).code, 1, 'a changed page is stale whatever its line endings');
});

// ---------------------------------------------------------------------------
// a kind never classes a gate
// ---------------------------------------------------------------------------

const GATE = 'specification-approval';
const STEP = 'specification';
const POLICY = {
  version: 1,
  floor: { 'floor-a': { description: 'A made-up floor id.' } },
  families: {
    'light-family': { class: 'record', description: 'A gate that confirms what was already answered.' },
    'strict-family': { class: 'approve', description: 'A gate that decides the most.' },
  },
  table: [{ workflow: 'optional-step', id: GATE, kind: 'gate', families: ['light-family', 'strict-family'] }],
};

/** A scratch copy of the optional-step fixture declaring `kind` for its first gate, or none. */
function kinded(run, kind, name) {
  const dir = path.join(run.root, name);
  fs.mkdirSync(dir, { recursive: true });
  const source = fs.readFileSync(path.join(FIXTURES, 'definitions/optional-step.yml'), 'utf8');
  fs.writeFileSync(path.join(dir, 'optional-step.yml'), kind === null ? source : `${source}  gate_kinds:\n    ${GATE}: ${kind}\n`);
  fs.copyFileSync(path.join(FIXTURES, 'definitions/optional-step.md'), path.join(dir, 'optional-step.md'));
  return path.join(dir, 'optional-step.yml');
}

function ok(engine, args, stdin) {
  const result = runScript(engine, args, stdin);
  if (result.code !== 0) throw new Error(`${args[0]} exited ${result.code}: ${result.stdout}${result.stderr}`);
  return result;
}

/** The request of the first gate of a driven run of the fixture declaring `kind`, and the triage its answer records. */
function classed(t, engine, kind, { answer = false } = {}) {
  const run = scratch(t);
  const definition = kinded(run, kind, kind ?? 'plain');
  ok(engine, ['write-state', `--state=${run.state}`], freezePatch({ definition, orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } }).patch);
  ok(engine, ['write-state', `--state=${run.state}`], { nodes: { [STEP]: { status: 'completed' } }, node_summaries: { [STEP]: { summary: 'Wrote the specification.' } } });
  // Each run has a folder of its own, so its path is taken out before two requests are compared:
  // in every spelling the request holds it, a JSON string doubling each Windows `\` included.
  const request = JSON.parse(maskRoot(ok(engine, ['gate-brief', `--state=${run.state}`, `--node=${GATE}`, '--request']).stdout, run.root, '<project>'));
  if (!answer) return { request };
  ok(engine, ['write-state', `--state=${run.state}`], { nodes: { [GATE]: { status: 'completed' } }, node_summaries: { [GATE]: { decisions: [{ option: 'continue-to-planning' }] } } });
  return { request, recorded: readState(run).node_summaries[GATE].decisions.map(decision => decision.triage) };
}

test('a gate with any declared kind is classed exactly as the same gate with none', t => {
  const engine = scratchPlugin(t, { policy: POLICY });
  const plain = classed(t, engine, null, { answer: true });
  assert.deepEqual(plain.request.triage, { version: 1, class: 'record', family: 'light-family' }, 'the policy classes the gate by its row');
  assert.equal(Object.hasOwn(plain.request, 'gate_kind'), false);
  for (const kind of GATE_KINDS) {
    const { request } = classed(t, engine, kind);
    assert.equal(request.gate_kind, kind);
    assert.deepEqual(request.triage, plain.request.triage, `${kind} leaves the class where the policy put it`);
    assert.deepEqual(request.context.checkpoint.approves, plain.request.context.checkpoint.approves, kind);
    const { gate_kind: _kind, context: { checkpoint: { gate_kind: _inner, ...checkpoint }, ...context }, ...rest } = request;
    assert.deepEqual({ ...rest, context: { ...context, checkpoint } }, plain.request, `${kind} changes nothing of the request but its own key`);
  }
  const answered = classed(t, engine, 'documentation-approval', { answer: true });
  assert.deepEqual(answered.recorded, plain.recorded, 'the answer records the same triage');
});

test('under a policy that classes nothing, a kind adds no triage', t => {
  const engine = scratchPlugin(t, {});
  assert.equal(Object.hasOwn(classed(t, engine, 'plan-approval').request, 'triage'), false);
});

test('nothing that classes a gate or a question names the kind', () => {
  for (const module of ['policy.mjs', 'question-triage.mjs']) {
    const source = fs.readFileSync(path.join(ENGINE_DIR, 'scripts/lib', module), 'utf8');
    assert.doesNotMatch(source, /gate_kind|gateKind|GATE_KINDS|display\.mjs/, `${module} reads no gate kind`);
  }
});
