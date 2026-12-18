import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE, agyRoot, codexRoot, freeze, freezePatch, opencodeRoot, run, scratch, scratchPlugin, snapshot, variantRoot, verb, write } from '../helpers.mjs';

// The preparation of an edition before a gate (references/gates.md § The
// preparation of an edition before a gate): the brief of an asked gate whose declared kind
// the edition lists in lib/gate-prepare.json prints a `prepare it:` line before
// its call, on every driver; the `gate-prepare` verb runs the edition's module,
// and is refused by name in an edition that ships none.

const DEFINITION = [
  'name: notes', 'version: 1', 'description: "Drafts release notes and has them approved."',
  'nodes:',
  '  draft: {uses: "direct:draft", needs: []}',
  '  approve:', '    type: gate', '    needs: [draft]', '    ask: "Notes ready. Continue?"',
  '    options: {continue: continue, stop-here: stop}',
  '  publish: {uses: "direct:publish", needs: [approve]}',
  '  release:', '    type: gate', '    needs: [publish]', '    ask: "Published. Continue?"',
  '    options: {continue: continue, stop-here: stop}',
  'display:',
  '  gate_kinds:',
  '    approve: code-approval',
  '    release: documentation-approval',
];

/** A stand-in preparer: it prints what it was handed, and refuses on `--check`. */
const STAND_IN_PREPARER = `export function gatePrepare({ state, node, check }) {
  if (check) return { ok: false, lines: [], warnings: [], errors: [{ message: 'stand-in-check-failed: nothing was prepared for ' + node }] };
  return { ok: true, lines: ['prepared: ' + node, 'state: ' + state], warnings: ['stand-in warning'], errors: [] };
}
`;

/** A scratch plugin carrying an edition that prepares `kinds`; `list` overrides the JSON file's text, `module` the preparer's (false ships none). */
function preparingEngine(t, { kinds = ['code-approval'], list = null, module = STAND_IN_PREPARER, from = undefined } = {}) {
  const engine = scratchPlugin(t, { from });
  const lib = path.join(path.dirname(engine), 'lib');
  fs.writeFileSync(path.join(lib, 'gate-prepare.json'), list ?? `${JSON.stringify({ gate_kinds: kinds })}\n`);
  if (module) fs.writeFileSync(path.join(lib, 'gate-prepare.mjs'), module);
  return engine;
}

/** A frozen run of the `notes` workflow, its draft closed so `approve` is due; `config` is the project's config.yml. */
function atApprove(t, { orchestrator = {}, config = null, definition = DEFINITION } = {}) {
  const sample = scratch(t, { type: 'notes', name: '2026-12-05-notes' });
  const home = path.join(sample.root, '.maister/workflows');
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, 'notes.yml'), `${definition.join('\n')}\n`);
  fs.writeFileSync(path.join(home, 'notes.md'), '# Notes\n\nDrafts release notes and has them approved.\n');
  if (config === null) {
    freeze(sample, { definition: path.join(home, 'notes.yml'), orchestrator });
  } else {
    fs.writeFileSync(path.join(sample.root, '.maister/config.yml'), config);
    const { patch } = freezePatch({ definition: path.join(home, 'notes.yml'), orchestrator });
    const frozen = verb(['write-state', `--state=${sample.state}`], patch, { CLAUDE_PROJECT_DIR: sample.root });
    assert.equal(frozen.code, 0, frozen.stderr);
  }
  write(sample, { nodes: { draft: { status: 'completed' } }, node_summaries: { draft: { summary: 'Drafted the notes.' } } });
  return sample;
}

/** The module an edition that prepares ships; the open tree's tests of its absence skip where it is present. */
const PREPARE_MODULE = path.join(path.dirname(ENGINE), 'lib/gate-prepare.mjs');

const brief = (engine, state, node) => run(engine, ['node-brief', `--state=${state}`, `--node=${node}`]);
const prepareLine = (state, node) => `prepare it: gate-prepare --state=${state} --node=${node}, before the call below: do what it prints, then ask or request the gate`;
const linesOf = text => text.split('\n');

test('gate-prepare: the open edition prints no prepare line and refuses the verb by name, writing nothing', { skip: fs.existsSync(PREPARE_MODULE) && 'this edition carries the module' }, t => {
  const sample = atApprove(t);
  const briefed = brief(ENGINE, sample.state, 'approve');
  assert.equal(briefed.code, 0, briefed.stderr);
  assert.ok(!briefed.stdout.includes('prepare it:'), briefed.stdout);

  const before = snapshot(sample.dir);
  const refused = verb(['gate-prepare', `--state=${sample.state}`, '--node=approve']);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /^gate-prepare-unavailable: /m);
  assert.deepEqual(snapshot(sample.dir), before, 'nothing written');
});

test('gate-prepare: a listed kind prints the line before the call, asked in session and under a driver that suspends', t => {
  const engine = preparingEngine(t);
  for (const driver of [null, { kind: 'cockpit', features: ['question-sets'] }, { kind: 'dispatch' }]) {
    const sample = atApprove(t, { orchestrator: driver === null ? {} : { driver } });
    const briefed = brief(engine, sample.state, 'approve');
    assert.equal(briefed.code, 0, briefed.stderr);
    const lines = linesOf(briefed.stdout);
    const at = lines.indexOf(prepareLine(sample.state, 'approve'));
    assert.ok(at >= 0, `${driver?.kind ?? 'terminal'}: ${briefed.stdout}`);
    const call = lines.findIndex(line => line.startsWith('ask it: '));
    assert.ok(call > at, `${driver?.kind ?? 'terminal'}: the call comes after the prepare line`);
  }
});

test('gate-prepare: asked in session, a prepared gate keeps its call and builds no question before the preparation', t => {
  const engine = preparingEngine(t);
  const sample = atApprove(t);
  const briefed = brief(engine, sample.state, 'approve');
  assert.equal(briefed.code, 0, briefed.stderr);
  const lines = linesOf(briefed.stdout);
  assert.ok(!lines.some(line => line.startsWith('question: ')), `no question block: ${briefed.stdout}`);
  assert.ok(!lines.some(line => line.startsWith('ask again: ') || line.startsWith('details: ')), briefed.stdout);
  const at = lines.indexOf(prepareLine(sample.state, 'approve'));
  assert.ok(at >= 0, briefed.stdout);
  assert.equal(lines[at + 1], `ask it: gate-brief --state=${sample.state} --node=approve --ask --picker=rich`, 'the call that builds the question follows the prepare line');

  // The same gate in an edition that does not list its kind folds its question into the brief.
  const plain = brief(preparingEngine(t, { kinds: ['documentation-approval'] }), atApprove(t).state, 'approve');
  assert.equal(plain.code, 0, plain.stderr);
  assert.ok(linesOf(plain.stdout).some(line => line.startsWith('question: ')), plain.stdout);
});

test('gate-prepare: a kind the edition does not list, and a gate the config continues, print no line', t => {
  const engine = preparingEngine(t, { kinds: ['documentation-approval'] });
  const sample = atApprove(t);
  const other = brief(engine, sample.state, 'approve');
  assert.equal(other.code, 0, other.stderr);
  assert.ok(!other.stdout.includes('prepare it:'), other.stdout);

  const listed = preparingEngine(t);
  const continued = atApprove(t, { config: 'workflows:\n  notes:\n    auto_continue: [approve]\n' });
  const briefed = brief(listed, continued.state, 'approve');
  assert.equal(briefed.code, 0, briefed.stderr);
  assert.ok(!briefed.stdout.includes('prepare it:'), briefed.stdout);
  assert.match(briefed.stdout, /^decided: /m, 'the config answered the gate');
});

test('gate-prepare: an unreadable list is one warning, and the gate is briefed as with no edition', t => {
  for (const list of ['{not json', '{"gate_kinds": "code-approval"}', '[]']) {
    const engine = preparingEngine(t, { list });
    const sample = atApprove(t);
    const briefed = brief(engine, sample.state, 'approve');
    assert.equal(briefed.code, 0, briefed.stderr);
    assert.ok(!briefed.stdout.includes('prepare it:'), briefed.stdout);
    assert.match(`${briefed.stdout}${briefed.stderr}`, /node-brief-gate-prepare-unreadable: /, list);
    assert.ok(linesOf(briefed.stdout).some(line => line.startsWith('ask it: ') || line.startsWith('question: ')), `${list}: the gate is still asked`);
  }
});

test('gate-prepare: the verb runs the edition module with the run, the gate and --check', t => {
  const engine = preparingEngine(t);
  const sample = atApprove(t);
  const prepared = run(engine, ['gate-prepare', `--state=${sample.state}`, '--node=approve']);
  assert.equal(prepared.code, 0, prepared.stderr);
  assert.deepEqual(linesOf(prepared.stdout.trimEnd()), ['prepared: approve', `state: ${sample.state}`]);
  assert.match(prepared.stderr, /^warning: stand-in warning$/m);

  const checked = run(engine, ['gate-prepare', `--state=${sample.state}`, '--node=approve', '--check']);
  assert.equal(checked.code, 1);
  assert.match(checked.stderr, /^stand-in-check-failed: nothing was prepared for approve$/m);
});

test('gate-prepare: the verb refuses a node that is no gate of the run, before the edition sees it', t => {
  const engine = preparingEngine(t);
  const sample = atApprove(t);
  for (const node of ['../../../etc/passwd', 'nowhere', 'draft', 'held-approval']) {
    const before = snapshot(sample.dir);
    const refused = run(engine, ['gate-prepare', `--state=${sample.state}`, `--node=${node}`]);
    assert.equal(refused.code, 1, `${node}: ${refused.stderr}`);
    assert.match(refused.stderr, /^gate-prepare-not-a-gate: /m, node);
    assert.equal(refused.stdout, '', `${node}: the edition's module never ran`);
    assert.deepEqual(snapshot(sample.dir), before, `${node}: nothing written`);
  }
});

test('gate-prepare: the verb refuses a gate whose kind the edition does not list, and a state that is no frozen run', t => {
  const engine = preparingEngine(t);
  const sample = atApprove(t);
  const unlisted = run(engine, ['gate-prepare', `--state=${sample.state}`, '--node=release']);
  assert.equal(unlisted.code, 1, unlisted.stderr);
  assert.match(unlisted.stderr, /^gate-prepare-kind-unlisted: --node=release .*does not list documentation-approval/m);
  assert.equal(unlisted.stdout, '');

  const bare = scratch(t, { type: 'notes', name: '2026-12-05-bare' });
  fs.writeFileSync(bare.state, 'task:\n  status: in_progress\n');
  const unfrozen = run(engine, ['gate-prepare', `--state=${bare.state}`, '--node=approve']);
  assert.equal(unfrozen.code, 1, unfrozen.stderr);
  assert.match(unfrozen.stderr, /^gate-prepare-not-frozen: /m);
  assert.equal(unfrozen.stdout, '');

  const missing = run(engine, ['gate-prepare', `--state=${path.join(bare.dir, 'absent.yml')}`, '--node=approve']);
  assert.equal(missing.code, 1, missing.stderr);
  assert.match(missing.stderr, /^state-unreadable: /m);
});

test('gate-prepare: a module that fails is one named refusal, never an internal error, and the gate is still asked', t => {
  const failing = {
    throws: 'export function gatePrepare() { throw new Error(\'stand-in broke\'); }\n',
    rejects: 'export async function gatePrepare() { throw new Error(\'stand-in broke\'); }\n',
    null: 'export function gatePrepare() { return null; }\n',
    string: 'export function gatePrepare() { return \'prepared\'; }\n',
    'no entry': 'export const nothing = 1;\n',
    'syntax error': 'export function gatePrepare( {\n',
  };
  for (const [how, module] of Object.entries(failing)) {
    const engine = preparingEngine(t, { module });
    const sample = atApprove(t);
    const before = snapshot(sample.dir);
    const failed = run(engine, ['gate-prepare', `--state=${sample.state}`, '--node=approve']);
    assert.equal(failed.code, 1, `${how}: ${failed.stderr}`);
    assert.match(failed.stderr, /^gate-prepare-failed: .*ask or request the gate as its brief says, with no preparation$/m, how);
    assert.deepEqual(snapshot(sample.dir), before, `${how}: nothing written`);
  }
});

test('gate-prepare: a list with no module beside it is one warning, and the gate is asked with no preparation', t => {
  const engine = preparingEngine(t, { module: false });
  const sample = atApprove(t);
  const briefed = brief(engine, sample.state, 'approve');
  assert.equal(briefed.code, 0, briefed.stderr);
  assert.ok(!briefed.stdout.includes('prepare it:'), briefed.stdout);
  assert.match(`${briefed.stdout}${briefed.stderr}`, /node-brief-gate-prepare-unreadable: .*gate-prepare\.mjs is not beside it/);
  assert.ok(linesOf(briefed.stdout).some(line => line.startsWith('question: ')), 'the gate is asked as with no edition, its question folded in');

  const refused = run(engine, ['gate-prepare', `--state=${sample.state}`, '--node=approve']);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /^gate-prepare-unavailable: /m);
});

test('gate-prepare: a gate its guard skips, and a gate with no declared kind, print no line', t => {
  const engine = preparingEngine(t, { kinds: ['code-approval', 'documentation-approval'] });
  const guarded = DEFINITION.flatMap(line => (line === '    needs: [draft]' ? [line, '    when: "${inputs.review}"'] : [line]))
    .concat(['inputs:', '  review: {type: bool, required: false, default: false}']);
  const skipped = atApprove(t, { definition: guarded });
  const briefed = brief(engine, skipped.state, 'approve');
  assert.equal(briefed.code, 0, briefed.stderr);
  assert.ok(!briefed.stdout.includes('prepare it:'), briefed.stdout);
  assert.match(briefed.stdout, /^skip it: its guard /m, 'the guard skips the gate');

  const unkinded = atApprove(t, { definition: DEFINITION.slice(0, DEFINITION.indexOf('display:')) });
  const plain = brief(engine, unkinded.state, 'approve');
  assert.equal(plain.code, 0, plain.stderr);
  assert.ok(!plain.stdout.includes('prepare it:'), plain.stdout);
  const refused = run(engine, ['gate-prepare', `--state=${unkinded.state}`, '--node=approve']);
  assert.equal(refused.code, 1, refused.stderr);
  assert.match(refused.stderr, /^gate-prepare-kind-unlisted: .*declares no kind/m);
  assert.equal(refused.stdout, '');
});

test('gate-prepare: a gate already answered prints no line', t => {
  const engine = preparingEngine(t);
  const sample = atApprove(t);
  write(sample, { nodes: { approve: { status: 'completed' } }, node_summaries: { approve: { headline: 'Approved.', decisions: [{ option: 'continue', by: 'operator' }] } } });
  const briefed = brief(engine, sample.state, 'approve');
  assert.equal(briefed.code, 0, briefed.stderr);
  assert.ok(!briefed.stdout.includes('prepare it:'), briefed.stdout);
});

test('gate-prepare: every host build prints the line before its plain call, runs the module and refuses a node that is no gate', t => {
  for (const [host, root] of [['copilot', variantRoot], ['codex', codexRoot], ['agy', agyRoot], ['opencode', opencodeRoot]]) {
    const engine = preparingEngine(t, { from: root() });
    const sample = atApprove(t);
    const briefed = brief(engine, sample.state, 'approve');
    assert.equal(briefed.code, 0, `${host}: ${briefed.stderr}`);
    const lines = linesOf(briefed.stdout);
    const at = lines.indexOf(prepareLine(sample.state, 'approve'));
    assert.ok(at >= 0, `${host}: ${briefed.stdout}`);
    assert.equal(lines[at + 1], `ask it: gate-brief --state=${sample.state} --node=approve --ask`, `${host}: the plain call follows`);
    assert.ok(!lines.some(line => line.startsWith('question: ')), `${host}: no question is built before the preparation`);

    const prepared = run(engine, ['gate-prepare', `--state=${sample.state}`, '--node=approve']);
    assert.equal(prepared.code, 0, `${host}: ${prepared.stderr}`);
    assert.match(prepared.stdout, /^prepared: approve$/m, host);

    const refused = run(engine, ['gate-prepare', `--state=${sample.state}`, '--node=../../../etc/passwd']);
    assert.equal(refused.code, 1, `${host}: ${refused.stderr}`);
    assert.match(refused.stderr, /^gate-prepare-not-a-gate: /m, host);
    assert.equal(refused.stdout, '', `${host}: the module never ran`);
  }
});
