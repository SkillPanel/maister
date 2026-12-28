import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, FIXTURES, ROOT, SAMPLE, codexRoot, freeze, run as runScript, scratch, sibling, variantRoot, verb, write } from '../helpers.mjs';
import { shellPath, slashPath } from '../../plugins/maister/lib/shell-path.mjs';
import { groundingPackLine } from '../../plugins/maister/skills/workflow-engine/scripts/lib/run-context.mjs';
import { freezePatch, readState } from '../helpers.mjs';

// The run-scoped context a delegate prompt carries, fetched rather than
// composed: where the run lives, whether HTML companions are owed and by which
// guide, the project documentation, the scratch rule, the summary contract and
// the companions the node owes. Read-only, as `prior-context` is.

const DEFINITIONS = path.join(FIXTURES, 'definitions');
const RUN_CONTEXT = path.join(DEFINITIONS, 'run-context.yml');
const DEVELOPMENT = path.join(ENGINE_DIR, 'workflows/development.yml');
const RESEARCH = path.join(ENGINE_DIR, 'workflows/research.yml');
const REFERENCES = path.join(ROOT, 'plugins/maister/skills/orchestrator-framework/references');
const GUIDE = path.join(REFERENCES, 'html-report-style.md');
const PATTERNS = path.join(REFERENCES, 'orchestrator-patterns.md');
const REFUSALS = ['run-context-state-unreadable', 'run-context-not-a-run', 'run-context-unknown-node'];

const ENGINE_SCRIPT = path.join(ENGINE_DIR, 'scripts', 'workflow.mjs');
/** The scratch line for the run in `dir`: the engine's scratch-dir call inside the run, never the system temp directory. */
const scratchOf = dir => `scratch: make any throwaway file — a helper script, a copy, a probe, a benchmark — in the directory node ${shellPath(ENGINE_SCRIPT)} scratch-dir --for=<what it holds> --state=${shellPath(path.join(dir, 'orchestrator-state.yml'))} makes and prints, inside the run and ignored by git, and leave it there; `
  + 'never the system temp directory or a literal /tmp path, which sit outside the project and can stop the run for a permission prompt — no cleanup step, no rm -rf. '
  + 'Name every path absolute and never cd, into it or into the task directory: a relative path is resolved from the project root, and a host may stop the run to ask for access to it; '
  + 'name any file you make for what it holds, never with a name that starts with report, summary, findings or analysis and ends in .md, which Claude Code refuses when a subagent writes it';
/** The short scratch line (S3) for the run in `dir`. */
const shortScratchOf = dir => `scratch: make any throwaway file in the directory node ${shellPath(ENGINE_SCRIPT)} scratch-dir --for=<what it holds> --state=${shellPath(path.join(dir, 'orchestrator-state.yml'))} makes and prints, inside the run and ignored by git; `
  + 'name every path absolute and never cd; your instructions carry the rest of the rule';
const CONTRACT = 'summary contract: open every markdown artifact you write with ## TL;DR (at most 5 lines; The first sentence of the TL;DR says what the person gets, in plain words that make sense alone: no file, function or path names, and never opening with yes, no or mostly. Add one line starting exactly `Left out:` when something is left out.), '
  + '## Key Decisions (- what you settled — what settles it; a recommendation goes in the TL;DR, never here) and ## Open Questions / Risks (- what could go wrong and for whom in one plain sentence, then the technical detail → what would change, or the later step of this run that settles it), omitting an empty section; '
  + 'a product choice you could not settle, one that changes what people get or who may do something, is written "- Your choice: <question>? → <way> — <what it changes> | <way> — <what it changes> | Leaning: <way> — <why>", or "No leaning: <what is missing to lean to one>" as the last part, the way you lean to in its full words as written before its dash, every way with what it changes and complete as picked, its details in it ("until 21:30, then hold it until 9:00", never "a set limit"), the two to four likeliest; a choice the step also asks as a question is marked in that question\'s exact words, one already answered not at all; what a person chose reads "chosen by a person", never "you", "your answer" or a name, and only what they said: a detail they left out is named as the document\'s or the run\'s; '
  + 'a risk that an earlier phase or a document you were given lists, and that is still open, is copied word for word with its change, reworded only when its meaning changed; a risk never names a role as the one who decides; '
  + `the full contract is § 7 of ${PATTERNS}`;

/** The line on paths, which every step gets: a report nobody declared travels with the documents too. */
const DOCUMENT_PATHS = 'paths in documents: in every file you write for the run, name a path inside the project from the project\'s root (src/books.mjs) and one outside it with ~ for the home folder, never as an absolute path, also in a command you quote; the absolute paths you are given are for opening files';

/** The line on files the tests rewrite, spelled out here so a changed word is a changed test. */
const REWRITES = 'files the tests rewrite: a tracked file that a test or check rewrites, and that this change does not need, stays out of the commit, and you say so. '
  + 'Never write, plan or ask that it be restored, reset or checked out: a person\'s uncommitted edits in it would be lost. '
  + 'A file the change must update, such as a snapshot, is committed with it';

function runContext(run, node) {
  return verb(['run-context', `--state=${run.state}`, `--node=${node}`]);
}

/** The block the verb prints, built line by line from its parts. */
function block({ taskPath, html, docs = [], pack = null, companions = [], contract = true, short = false, rewrites = false }) {
  const lines = ['## Run context', '', `task_path: ${slashPath(taskPath)}`, `html: ${html}`];
  if (docs.length) lines.push('docs (read-only):', ...docs.map(doc => `- ${doc}`));
  else lines.push('docs: none');
  if (pack) lines.push(groundingPackLine(pack));
  if (rewrites) lines.push(REWRITES);
  lines.push(short ? shortScratchOf(taskPath) : scratchOf(taskPath), DOCUMENT_PATHS);
  if (contract) lines.push(CONTRACT);
  if (typeof companions === 'string') lines.push(`companions: ${companions}`);
  else if (companions.length) lines.push('companions:', ...companions.map(each => `- ${each}`));
  else lines.push('companions: none');
  return `${lines.join('\n')}\n`;
}

/** Every file under `dir`, by relative path, with its text: equal before and after means nothing was written. */
function snapshot(dir) {
  const files = {};
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath ?? entry.path, entry.name);
    files[path.relative(dir, file)] = fs.readFileSync(file, 'utf8');
  }
  return files;
}

/** A frozen run of the fixture `run-context` definition. */
function fixtureRun(t, { html = true, definition = RUN_CONTEXT } = {}) {
  const run = scratch(t, { type: 'run-context', name: '2026-01-05-run-context' });
  freeze(run, { definition, orchestrator: { options: { html_output: html } } });
  return run;
}

test('run-context: the exact block, HTML on, for a node the engine draws two pages for: html off, both pages listed', t => {
  const run = scratch(t);
  freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Add a page' }, orchestrator: { task_path: '.maister/tasks/development/2026-01-05-sample' } });
  const result = runContext(run, 'e2e-verification');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.equal(result.stdout, block({
    taskPath: run.dir,
    html: 'off',
    companions: ['verification/e2e-verification-report.html', 'verification/visual-fidelity.html'],
    rewrites: true,
    short: true, // the step's agent is the plugin's own e2e-test-verifier
  }));
  assert.ok(fs.existsSync(GUIDE) && fs.existsSync(PATTERNS), 'the printed paths are files of this plugin');
});

test('run-context: a node owing nothing, and a gate, print html off and no companions', t => {
  const run = scratch(t);
  freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } });
  for (const node of ['verification-options', 'gap-approval']) {
    const result = runContext(run, node);
    assert.equal(result.code, 0, result.stderr);
    // No task_path recorded: the run directory itself. Neither declares a
    // markdown artifact, so neither is handed the summary contract.
    assert.equal(result.stdout, block({ taskPath: run.dir, html: 'off', contract: false, rewrites: true }), node);
  }
});

test('run-context: html_output false turns html off and owes nothing', t => {
  const run = fixtureRun(t, { html: false });
  const result = runContext(run, 'draft');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, block({ taskPath: run.dir, html: 'off' }));
  // On, the same node owes its two markdown files' pages, in declaration order.
  const on = fixtureRun(t);
  assert.equal(runContext(on, 'draft').stdout,
    block({ taskPath: on.dir, html: 'off', companions: ['analysis/notes.html', 'analysis/report.html'] }));
});

test('run-context: a definition without the block owes nothing; one that cannot be re-read says so', t => {
  const run = scratch(t);
  freeze(run, { definition: SAMPLE });
  const result = runContext(run, 'analysis');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, block({ taskPath: run.dir, html: 'off' }));

  // A copy of the fixture, frozen and then removed.
  const copied = scratch(t, { type: 'run-context', name: '2026-01-05-run-context' });
  for (const name of ['run-context.yml', 'run-context.md', 'run-context-child.yml', 'run-context-child.md']) {
    fs.copyFileSync(path.join(DEFINITIONS, name), path.join(copied.root, name));
  }
  const definition = path.join(copied.root, 'run-context.yml');
  freeze(copied, { definition });
  fs.rmSync(definition);
  const unread = runContext(copied, 'draft');
  assert.equal(unread.code, 0, unread.stderr);
  assert.equal(unread.stdout, block({
    taskPath: copied.dir,
    html: 'off',
    companions: 'unknown — the definition this run froze cannot be re-read',
    rewrites: true, // unknown sources: whether the workflow changes code is unknown too
  }));
  assert.equal(unread.stderr, `warning: run-context-definition-unread: ${copied.state}\n`);

  // With HTML output off nothing is owed, so nothing is unknown.
  write(copied, { orchestrator: { options: { html_output: false } } });
  const off = runContext(copied, 'draft');
  assert.equal(off.stdout, block({ taskPath: copied.dir, html: 'off', rewrites: true }));
  assert.equal(off.stderr, '');
});

test('run-context: docs in order, deduplicated, with the standards index only when it exists', t => {
  const run = scratch(t, { type: 'research', name: '2026-01-05-research' });
  freeze(run, { definition: RESEARCH, inputs: { question: 'What?' } });
  const docs = path.join(run.root, '.maister/docs');
  write(run, {
    project_context: { project_doc_paths: ['.maister/docs/project/vision.md', '.maister/docs/standards/global/style.md'] },
    context: { project_doc_paths: ['.maister/docs/standards/global/style.md', path.join(docs, 'project/tech-stack.md')] },
  });
  const expected = [
    path.join(docs, 'project/vision.md'),
    path.join(docs, 'standards/global/style.md'),
    path.join(docs, 'project/tech-stack.md'),
  ];
  let result = runContext(run, 'completion');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, block({ taskPath: run.dir, html: 'off', docs: expected, contract: false }));

  fs.mkdirSync(docs, { recursive: true });
  fs.writeFileSync(path.join(docs, 'INDEX.md'), '# Index\n');
  result = runContext(run, 'completion');
  assert.equal(result.stdout, block({ taskPath: run.dir, html: 'off', docs: [...expected, path.join(docs, 'INDEX.md')], contract: false }));

  // Listed already, the index is not printed twice.
  write(run, { project_context: { project_doc_paths: ['.maister/docs/INDEX.md'] } });
  result = runContext(run, 'completion');
  assert.equal(result.stdout, block({
    taskPath: run.dir,
    html: 'off',
    docs: [path.join(docs, 'INDEX.md'), path.join(docs, 'standards/global/style.md'), path.join(docs, 'project/tech-stack.md')],
    contract: false,
  }));

  // Imported by the project's instructions, the index is already in every
  // delegate's context: it is left out, even where a list names it.
  fs.writeFileSync(path.join(run.root, 'CLAUDE.md'), '# Project\n\n1. Read @.maister/docs/INDEX.md first.\n');
  result = runContext(run, 'completion');
  assert.equal(result.stdout, block({
    taskPath: run.dir,
    html: 'off',
    docs: [path.join(docs, 'standards/global/style.md'), path.join(docs, 'project/tech-stack.md')],
    contract: false,
  }));
  fs.rmSync(path.join(run.root, 'CLAUDE.md'));

  // `.claude/CLAUDE.md` resolves its relative import under `.claude/`, so it
  // never puts the project's index in context: the index stays listed.
  fs.mkdirSync(path.join(run.root, '.claude'));
  fs.writeFileSync(path.join(run.root, '.claude', 'CLAUDE.md'), '@.maister/docs/INDEX.md\n');
  assert.match(runContext(run, 'completion').stdout, /^- .*INDEX\.md$/m);

  // A path that only mentions the index, without importing it, keeps it listed.
  fs.writeFileSync(path.join(run.root, 'CLAUDE.md'), 'The map is `.maister/docs/INDEX.md`.\n');
  assert.match(runContext(run, 'completion').stdout, /^- .*INDEX\.md$/m);

  // Nothing listed and no index: one line.
  const bare = scratch(t);
  freeze(bare, { definition: SAMPLE });
  assert.match(runContext(bare, 'analysis').stdout, /^docs: none$/m);
});

test('run-context: on the Copilot build the standards index is listed even when CLAUDE.md imports it', t => {
  // A Copilot subagent is given no repository instructions, so the import in
  // CLAUDE.md never reaches it: the listing is its one route to the index.
  const run = scratch(t, { type: 'research', name: '2026-01-05-research' });
  freeze(run, { definition: RESEARCH, inputs: { question: 'What?' } });
  const docs = path.join(run.root, '.maister/docs');
  fs.mkdirSync(docs, { recursive: true });
  fs.writeFileSync(path.join(docs, 'INDEX.md'), '# Index\n');
  fs.writeFileSync(path.join(run.root, 'CLAUDE.md'), '# Project\n\n1. Read @.maister/docs/INDEX.md first.\n');
  const variantEngine = path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs');
  const result = runScript(variantEngine, ['run-context', `--state=${run.state}`, '--node=completion']);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, new RegExp(`^docs \\(read-only\\):\\n- ${path.join(docs, 'INDEX.md').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));
  // The same project on the Claude Code build leaves it out: the import has
  // already put it in every delegate's context.
  assert.doesNotMatch(runContext(run, 'completion').stdout, /INDEX\.md/);
});

test('run-context: a project with a grounding pack gets one line after the docs, saying the change leaves it alone', t => {
  const run = scratch(t);
  freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } });
  const docs = path.join(run.root, '.maister/docs');
  const pack = path.join(docs, 'design-context');

  // No pack: no line, as every exact block above shows.
  assert.doesNotMatch(runContext(run, 'verification-options').stdout, /grounding pack/);

  // A file of that name is not a pack.
  fs.mkdirSync(docs, { recursive: true });
  fs.writeFileSync(pack, 'not a folder\n');
  assert.doesNotMatch(runContext(run, 'verification-options').stdout, /grounding pack/);
  fs.rmSync(pack);

  fs.mkdirSync(pack);
  fs.writeFileSync(path.join(docs, 'INDEX.md'), '# Index\n');
  const result = runContext(run, 'verification-options');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, block({ taskPath: run.dir, html: 'off', docs: [path.join(docs, 'INDEX.md')], pack, contract: false, rewrites: true }));
  const line = result.stdout.split('\n').find(each => each.startsWith('grounding pack'));
  assert.match(line, /^grounding pack \(not this change's to edit\): \S+design-context — /);
  assert.match(line, /drawn only from the sources it records, by a mockup turn that needs a page or by the studio's --ground, so a change that leaves it out of date is finished without it/);
  assert.match(line, /No gap, scope question, requirement, task group or edit names a file under it, and no step runs --ground: the change edits the product's own sources/);
  assert.match(line, /The task folder's analysis\/design-context\/ \(mockups and design intent\) is a different folder and is read as before/);
});

test('run-context: a sub-run node names its companion in the child\'s directory once recorded', t => {
  const run = fixtureRun(t);
  let result = runContext(run, 'delegate');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, block({
    taskPath: run.dir,
    html: 'off',
    companions: ['analysis/findings.html (in the sub-run\'s task directory)'],
  }));

  const child = sibling(run, { type: 'run-context-child', name: '2026-01-05-child' });
  write(run, { nodes: { delegate: { status: 'running', values: { task_path: child.path, run_id: child.name } } } });
  result = runContext(run, 'delegate');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, block({
    taskPath: run.dir,
    html: 'off',
    companions: [`${child.path}/analysis/findings.html`],
  }));
});

test('run-context: three refusals and the usage errors, none of which writes a file', t => {
  const run = fixtureRun(t);
  const before = snapshot(run.root);

  const missing = verb(['run-context', `--state=${path.join(run.dir, 'absent.yml')}`, '--node=draft']);
  const notRun = (() => {
    const other = sibling(run, { type: 'run-context', name: '2026-01-06-other' });
    fs.writeFileSync(other.state, 'orchestrator:\n  started_phase: null\n');
    return verb(['run-context', `--state=${other.state}`, '--node=draft']);
  })();
  const unknown = runContext(run, 'nope');
  const held = runContext(run, 'held-approval');
  for (const [result, code] of [[missing, REFUSALS[0]], [notRun, REFUSALS[1]], [unknown, REFUSALS[2]], [held, REFUSALS[2]]]) {
    assert.equal(result.code, 1, result.stderr);
    assert.equal(result.stdout, '');
    assert.ok(result.stderr.startsWith(`${code}: `), result.stderr);
  }

  for (const [args, message] of [
    [['run-context', '--node=draft'], 'run-context needs --state'],
    [['run-context', `--state=${run.state}`], 'run-context needs --node'],
    [['run-context', `--state=${run.state}`, '--node=draft', '--background'], 'takes no --background flag'],
  ]) {
    const result = verb(args);
    assert.equal(result.code, 2, result.stderr);
    assert.equal(result.stdout, '');
    assert.ok(result.stderr.includes(message), result.stderr);
  }

  // A success writes nothing either: no state, no dashboard, no display panel.
  assert.equal(runContext(run, 'draft').code, 0);
  assert.equal(verb(['prior-context', `--state=${run.state}`, '--node=draft']).code, 0);
  const after = snapshot(run.root);
  delete after[path.join('.maister', 'tasks', 'run-context', '2026-01-06-other', 'orchestrator-state.yml')];
  assert.deepEqual(after, before);

  // The codes the module raises are the ones its header lists, and each has a recovery row.
  const source = fs.readFileSync(path.join(ENGINE_DIR, 'scripts/lib/run-context.mjs'), 'utf8');
  const raised = new Set([...source.matchAll(/refuse\('(run-context-[a-z-]+)'/g)].map(match => match[1]));
  assert.deepEqual([...raised].sort(), [...REFUSALS].sort());
  const header = source.slice(0, source.indexOf('\nimport '));
  const skill = fs.readFileSync(path.join(ENGINE_DIR, 'references/verbs.md'), 'utf8');
  for (const code of REFUSALS) {
    assert.ok(header.includes(`\`${code}\``), `the module header does not list ${code}`);
    const row = skill.split('\n').find(line => line.startsWith('|') && line.includes(`\`${code}\``));
    assert.ok(row, `no refusal row names ${code}`);
    assert.ok(row.length > 160, `the row for ${code} is too short to tell an operator what to do`);
  }
});

test('prior-context --node: the run block, a blank line, then the prior-phase passage unchanged', t => {
  const run = fixtureRun(t);
  write(run, { node_summaries: { draft: { summary: 'Drafted.', decisions: ['keep it short'], risks: [] } } });
  const plain = verb(['prior-context', `--state=${run.state}`]);
  const background = verb(['prior-context', `--state=${run.state}`, '--background']);
  const context = runContext(run, 'delegate');
  assert.equal(plain.code, 0, plain.stderr);
  assert.match(plain.stdout, /^## Prior-phase context/, 'without --node the output starts where it always did');
  assert.doesNotMatch(plain.stdout, /## Run context/);

  const withNode = verb(['prior-context', `--state=${run.state}`, '--node=delegate']);
  assert.equal(withNode.code, 0, withNode.stderr);
  assert.equal(withNode.stdout, `${context.stdout}\n${plain.stdout}`);
  const withBoth = verb(['prior-context', `--state=${run.state}`, '--node=delegate', '--background']);
  assert.equal(withBoth.stdout, `${context.stdout}\n${background.stdout}`);

  // run-context's refusals surface verbatim and stop the verb.
  const refused = verb(['prior-context', `--state=${run.state}`, '--node=nope']);
  assert.equal(refused.code, 1);
  assert.equal(refused.stdout, '');
  assert.equal(refused.stderr, runContext(run, 'nope').stderr);
});

test('run-context: a run frozen through an overlay and a profile owes what the merged block says', t => {
  const check = path.join(DEFINITIONS, 'companion-check.yml');
  const overlay = path.join(DEFINITIONS, 'companion-check.overlay.yml');
  const options = { inputs: { deep: false }, html_output: true };
  // Its remote node hands work to a member repository: a chain, started only under a driver that dispatches it.
  const driver = { kind: 'cockpit', cwd: '/work' };

  // The overlay adds a node and declares its companion in its own block.
  const run = scratch(t, { type: 'companion-check', name: '2026-01-05-overlaid' });
  freeze(run, { definition: check, overlays: [overlay], orchestrator: { driver, options } });
  const extra = runContext(run, 'extra');
  assert.equal(extra.code, 0, extra.stderr);
  assert.equal(extra.stdout, block({ taskPath: run.dir, html: 'off', companions: ['verification/extra.html'] }));
  assert.equal(runContext(run, 'review').stdout,
    block({ taskPath: run.dir, html: 'off', companions: ['review/notes.html', 'review/log.html'] }));

  // A profile's block has the last word: an empty list clears the node, which then reads as owing nothing.
  const lean = scratch(t, { type: 'companion-check', name: '2026-01-05-lean' });
  const leanOverlay = path.join(lean.root, 'lean.overlay.yml');
  fs.writeFileSync(leanOverlay, 'extends: companion-check.yml\nprofiles:\n  lean:\n    html_companions:\n      review: []\n      draft: [report]\n');
  freeze(lean, { definition: check, overlays: [leanOverlay], profile: 'lean', orchestrator: { driver, options } });
  assert.equal(runContext(lean, 'review').stdout, block({ taskPath: lean.dir, html: 'off' }));
  assert.equal(runContext(lean, 'draft').stdout,
    block({ taskPath: lean.dir, html: 'off', companions: ['analysis/report.html'] }));
});

test('run-context: a node dispatched into a member repository, like a gate, prints html off and no companions', t => {
  // The write-state and run-complete checks both skip a `dir:` node, whose work
  // lands in another repository; the block a delegate reads says the same.
  const check = path.join(DEFINITIONS, 'companion-check.yml');
  const run = scratch(t, { type: 'companion-check', name: '2026-01-05-remote' });
  freeze(run, { definition: check, orchestrator: { driver: { kind: 'cockpit', cwd: '/work' }, options: { inputs: { deep: false }, html_output: true } } });
  const result = runContext(run, 'remote');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.equal(result.stdout, block({ taskPath: run.dir, html: 'off' }));
  // A sibling that owes a page in the same run still lists it.
  assert.equal(runContext(run, 'review').stdout,
    block({ taskPath: run.dir, html: 'off', companions: ['review/notes.html', 'review/log.html'] }));
});

test('run-context: a recorded path holding a line break is skipped, never printed', t => {
  // A value with an embedded newline would print a line the block never meant
  // to carry. The writer refuses one, so it arrives only by a hand edit, which
  // the reader decodes from a double-quoted escape; it is left out.
  const run = scratch(t, { type: 'research', name: '2026-01-05-research' });
  freeze(run, { definition: RESEARCH, inputs: { question: 'What?' } });
  const docs = path.join(run.root, '.maister/docs');
  write(run, {
    orchestrator: { task_path: 'TASK-PATH' },
    project_context: { project_doc_paths: ['DOC-A', '.maister/docs/b.md', 'DOC-C'] },
  });
  const text = fs.readFileSync(run.state, 'utf8');
  const edited = text
    .replace(/"?TASK-PATH"?/, '".maister/tasks/research/x\\ncompanions: none"')
    .replace(/"?DOC-A"?/, '".maister/docs/a.md\\nhtml: off"')
    .replace(/"?DOC-C"?/, '".maister/docs/c.md\\r"');
  assert.notEqual(edited, text);
  fs.writeFileSync(run.state, edited);
  const result = runContext(run, 'completion');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, block({ taskPath: run.dir, html: 'off', docs: [path.join(docs, 'b.md')], contract: false }));
});

test('run-context: the grounding pack line is only for a run whose workflow changes code', t => {
  // The line keeps a change's gaps, requirements, task groups and edits off the
  // pack; a run that changes no code makes none, so it is not handed the line.
  const research = scratch(t, { type: 'research', name: '2026-01-05-research' });
  freeze(research, { definition: RESEARCH, inputs: { question: 'What?' } });
  fs.mkdirSync(path.join(research.root, '.maister/docs/design-context'), { recursive: true });
  assert.doesNotMatch(runContext(research, 'completion').stdout, /grounding pack/);

  const development = scratch(t);
  freeze(development, { definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } });
  fs.mkdirSync(path.join(development.root, '.maister/docs/design-context'), { recursive: true });
  for (const node of ['intake', 'gap-analysis', 'implementation', 'gap-approval']) {
    assert.match(runContext(development, node).stdout, /^grounding pack \(not this change's to edit\): /m, node);
  }
});

test('run-context: a run whose workflow changes code is told to leave a file the tests rewrite alone; any other run is not', t => {
  const development = scratch(t);
  freeze(development, { definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } });
  for (const node of ['codebase-analysis', 'gap-analysis', 'specification', 'planning']) {
    const lines = runContext(development, node).stdout.split('\n').filter(line => line === REWRITES);
    assert.equal(lines.length, 1, node);
  }

  const research = scratch(t, { type: 'research', name: '2026-01-05-research' });
  freeze(research, { definition: RESEARCH, inputs: { question: 'What?' } });
  assert.doesNotMatch(runContext(research, 'completion').stdout, /files the tests rewrite/);
});

test('run-context: the summary contract is only for a node that declares a markdown artifact', t => {
  const run = scratch(t);
  freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } });
  const has = node => runContext(run, node).stdout.split('\n').includes(CONTRACT);
  assert.ok(has('gap-analysis'), 'gap-analysis writes markdown');
  assert.ok(has('intake'), 'intake writes markdown');
  assert.ok(!has('finalization'), 'finalization declares no markdown artifact');
  assert.ok(!has('gap-approval'), 'a gate writes nothing');

  // A copy of the fixture, frozen and then removed: what a node declares is
  // unknown, so the contract is printed rather than left out — and so is a
  // pack's line, since whether the workflow changes code is unknown too.
  const copied = scratch(t, { type: 'run-context', name: '2026-01-05-run-context' });
  for (const name of ['run-context.yml', 'run-context.md', 'run-context-child.yml', 'run-context-child.md']) {
    fs.copyFileSync(path.join(DEFINITIONS, name), path.join(copied.root, name));
  }
  const definition = path.join(copied.root, 'run-context.yml');
  freeze(copied, { definition });
  fs.mkdirSync(path.join(copied.root, '.maister/docs/design-context'), { recursive: true });
  const read = runContext(copied, 'wrap-up').stdout.split('\n');
  assert.ok(!read.includes(CONTRACT), 'wrap-up declares no artifact');
  assert.ok(!read.some(line => line.startsWith('grounding pack')), 'the fixture changes no code');
  fs.rmSync(definition);
  const unread = runContext(copied, 'wrap-up').stdout.split('\n');
  assert.ok(unread.includes(CONTRACT), 'unknown declarations print the contract');
  assert.ok(unread.some(line => line.startsWith('grounding pack')), 'unknown sources print the pack line');
});

test('run-context: the scratch line names the scratch-dir call inside the run, and that call makes a directory there', t => {
  const run = fixtureRun(t);
  const result = runContext(run, 'draft');
  assert.equal(result.code, 0, result.stderr);
  const line = result.stdout.split('\n').find(each => each.startsWith('scratch: '));
  assert.doesNotMatch(line, /mktemp|TMPDIR/, 'never the system temp directory');
  const call = line.match(/in the directory node (\S+) scratch-dir --for=<what it holds> --state=(\S+) makes/);
  assert.ok(call, line);
  const made = runScript(call[1], ['scratch-dir', '--for=helper-script', `--state=${call[2]}`]);
  assert.equal(made.code, 0, made.stderr);
  const dir = made.stdout.trim();
  assert.match(path.relative(run.dir, dir), /^scratch[\\/]helper-script-/);
});

const PRODUCT_DESIGN = path.join(ENGINE_DIR, 'workflows/product-design.yml');

/** The scratch line a run-context block prints, the one line starting `scratch:`. */
const scratchLineOf = stdout => stdout.split('\n').find(line => line.startsWith('scratch:'));

test('run-context: a step whose helpers are all this plugin\'s own prints the short scratch line', t => {
  const research = scratch(t);
  freeze(research, { definition: RESEARCH, inputs: { question: 'How does it work?' } });
  const foundation = runContext(research, 'research-foundation');
  assert.equal(foundation.code, 0, foundation.stderr);
  assert.equal(scratchLineOf(foundation.stdout), shortScratchOf(research.dir));

  const development = scratch(t);
  freeze(development, { definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } });
  const specification = runContext(development, 'specification');
  assert.equal(specification.code, 0, specification.stderr);
  assert.equal(scratchLineOf(specification.stdout), shortScratchOf(development.dir));
});

test('run-context: a host-type helper, or a project agent among the delegates, keeps today\'s whole line', t => {
  const design = scratch(t);
  freeze(design, { definition: PRODUCT_DESIGN, inputs: { task_description: 'A thing' } });
  const intake = runContext(design, 'intake');
  assert.equal(intake.code, 0, intake.stderr);
  assert.equal(scratchLineOf(intake.stdout), scratchOf(design.dir).replace(/\n.*/s, ''));

  // A copy of the fixture whose draft step names one agent this plugin ships and one it does not.
  const run = scratch(t, { type: 'run-context', name: '2026-01-05-run-context' });
  for (const name of ['run-context.md', 'run-context-child.yml', 'run-context-child.md']) {
    fs.copyFileSync(path.join(DEFINITIONS, name), path.join(run.root, name));
  }
  const definition = path.join(run.root, 'run-context.yml');
  fs.writeFileSync(definition, `${fs.readFileSync(RUN_CONTEXT, 'utf8')}\nbrief:\n  draft:\n    delegates: [specification-creator, maister:gap-analyzer, a-project-agent]\n  wrap-up:\n    delegates: [specification-creator, maister:gap-analyzer]\n`);
  freeze(run, { definition });
  assert.equal(scratchLineOf(runContext(run, 'draft').stdout), scratchOf(run.dir).replace(/\n.*/s, ''));
  assert.equal(scratchLineOf(runContext(run, 'wrap-up').stdout), shortScratchOf(run.dir));
});

test('run-context: a run frozen on Codex and read on the source tree leaves the standards index out when CLAUDE.md imports it', t => {
  // The index line follows the tree's stamp, not the run's record: on Claude
  // Code's tree every subagent reads CLAUDE.md, so the import reaches it.
  const run = scratch(t, { type: 'research', name: '2026-01-05-research' });
  const { patch } = freezePatch({ definition: RESEARCH, inputs: { question: 'What?' } });
  const frozen = verb(['write-state', `--state=${run.state}`, '--host=codex'], patch);
  assert.equal(frozen.code, 0, frozen.stderr);
  const docs = path.join(run.root, '.maister/docs');
  fs.mkdirSync(docs, { recursive: true });
  fs.writeFileSync(path.join(run.root, 'CLAUDE.md'), '# Project\n\n1. Read @.maister/docs/INDEX.md first.\n');
  assert.match(runContext(run, 'completion').stdout, /^docs: none$/m, 'no index, nothing listed');
  fs.writeFileSync(path.join(docs, 'INDEX.md'), '# Index\n');
  const result = runContext(run, 'completion');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, block({ taskPath: run.dir, html: 'off', docs: [], contract: false }));
  assert.equal(readState(run).orchestrator.options.delegation.source, 'codex default', 'the run keeps its Codex record');
});

test('run-context: on a Codex run the delegates for the prompt are the map\'s codex set, or the list', t => {
  /** The scratch line for the draft step of a run frozen on `host` with `delegates` declared, and the run. */
  const draftOn = (host, delegates) => {
    const run = scratch(t, { type: 'run-context', name: '2026-01-05-run-context' });
    for (const name of ['run-context.md', 'run-context-child.yml', 'run-context-child.md']) {
      fs.copyFileSync(path.join(DEFINITIONS, name), path.join(run.root, name));
    }
    const definition = path.join(run.root, 'run-context.yml');
    fs.writeFileSync(definition, `${fs.readFileSync(RUN_CONTEXT, 'utf8')}\nbrief:\n  draft:\n    delegates: ${delegates}\n`);
    const frozen = verb(['write-state', `--state=${run.state}`, `--host=${host}`], freezePatch({ definition }).patch);
    assert.equal(frozen.code, 0, frozen.stderr);
    return { run, line: scratchLineOf(runContext(run, 'draft').stdout) };
  };
  const whole = run => scratchOf(run.dir).replace(/\n.*/s, '');
  const MAP = '{claude: [Explore], codex: [specification-creator]}';
  // The codex set names this plugin's own agent: the short line. Claude Code's set names a host type: the whole line.
  let { run, line } = draftOn('codex', MAP);
  assert.equal(line, shortScratchOf(run.dir));
  ({ run, line } = draftOn('claude', MAP));
  assert.equal(line, whole(run));
  // A list holds on Codex as on every host.
  ({ run, line } = draftOn('codex', '[Explore, specification-creator]'));
  assert.equal(line, whole(run));
  ({ run, line } = draftOn('codex', '[specification-creator]'));
  assert.equal(line, shortScratchOf(run.dir));
});

test('run-context (codex build): the standards index is listed even when CLAUDE.md imports it, since a Codex subagent never reads CLAUDE.md', t => {
  const engine = path.join(codexRoot(), 'skills/workflow-engine/scripts/workflow.mjs');
  const run = scratch(t, { type: 'research', name: '2026-01-05-research' });
  const { patch } = freezePatch({ definition: RESEARCH, inputs: { question: 'What?' } });
  const frozen = runScript(engine, ['write-state', `--state=${run.state}`], patch);
  assert.equal(frozen.code, 0, frozen.stderr);
  assert.equal(readState(run).orchestrator.options.delegation.source, 'codex default', 'the Codex tree records Codex');
  const docs = path.join(run.root, '.maister/docs');
  fs.mkdirSync(docs, { recursive: true });
  fs.writeFileSync(path.join(run.root, 'CLAUDE.md'), '# Project\n\n1. Read @.maister/docs/INDEX.md first.\n');
  const context = () => runScript(engine, ['run-context', `--state=${run.state}`, '--node=completion']);
  assert.match(context().stdout, /^docs: none$/m, 'no index, nothing listed');
  fs.writeFileSync(path.join(docs, 'INDEX.md'), '# Index\n');
  const result = context();
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^docs \(read-only\):$/m);
  assert.ok(result.stdout.split('\n').includes(`- ${path.join(docs, 'INDEX.md')}`), result.stdout);
});

test('run-context: a document written after a question was answered is given the question and the answer', t => {
  const run = scratch(t);
  freeze(run, { definition: RUN_CONTEXT });
  const answered = () => runContext(run, 'draft').stdout.split('\n').filter(line => line.startsWith('answered: '));
  assert.equal(write(run, { nodes: { draft: { status: 'running' } } }).code, 0);
  assert.deepEqual(answered(), []);
  const item = { by: 'operator', decision: 'No limit', question_id: 'repeats', question: 'May a loan be renewed more than once?', answer: 'No limit', answered_by: 'dana', at: '2026-01-05T09:00:00Z' };
  const settled = { by: 'run', decision: 'SQLite', question: 'Which store?', answer: 'SQLite', rationale: 'The code uses it.' };
  assert.equal(write(run, { node_summaries: { draft: { summary: 'S.', decisions: [item, settled] } } }).code, 0);
  assert.deepEqual(answered(), ['answered: "May a loan be renewed more than once?" → "No limit" — say it under Key Decisions in these words, ending "— chosen by a person", never as a "Your choice:" line']);
  const detailed = { ...item, decision: 'Not too often', answer: 'Not too often', detail: 'twice' };
  assert.equal(write(run, { node_summaries: { draft: { summary: 'S.', decisions: [{ ...detailed, question_id: 'often', question: 'How often?' }] } } }).code, 0);
  assert.equal(answered().at(-1), 'answered: "How often?" → "Not too often" — say it under Key Decisions in these words, ending "— chosen by a person; twice, as the document recommends", never as a "Your choice:" line');
});

test('the two agents that are sent no run context are told how to write a path in their own instructions', () => {
  for (const agent of ['task-group-implementer', 'test-suite-runner']) {
    const text = fs.readFileSync(new URL(`../../plugins/maister/agents/${agent}.md`, import.meta.url), 'utf8');
    assert.match(text, /In every file you write, name a path inside the project from the project's root .* and one outside it with `~`/, agent);
  }
});
