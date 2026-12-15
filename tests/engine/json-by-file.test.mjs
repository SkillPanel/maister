import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE, ENGINE_DIR, ROOT, freeze, freezePatch, readState, run, scratch, scratchTree, variantRoot } from '../helpers.mjs';
import { REQUIRED, lintBuild, lintText } from '../json-by-file-lint.mjs';

// The Copilot build sends every document to the engine in a file: its text, its
// briefs and its refusals name that route alone, and the commands its engine
// skill shows work as they are spelled. Every other build keeps the here-string.

const copilot = () => path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs');
const OFFER = /here-string|<<<|stdin\]|on stdin \||JSON on stdin/;

/** One command of the engine skill, run from `cwd` with its placeholders filled, the script first and one argument per flag. */
function shown(command, values, cwd) {
  const script = 'node <plugin root>/skills/workflow-engine/scripts/workflow.mjs ';
  assert.ok(command.startsWith(script), command);
  const [name, ...flags] = command.slice(script.length).split(' --');
  const args = [name, ...flags.map(flag => `--${flag}`)]
    .map(word => Object.entries(values).reduce((text, [slot, value]) => text.replaceAll(`<${slot}>`, value), word));
  assert.ok(!args.some(word => /[<>]/.test(word)), args.join(' '));
  return run(copilot(), args, undefined, {}, cwd);
}

const required = part => REQUIRED.find(command => command.includes(part));

test('copilot: the first write and a later one land as the engine skill spells them, however many paths the JSON holds', t => {
  const root = scratchTree(t);
  const long = 'See src/api/users/list.ts and docs/a/b.md; it\'s "quoted" at C:\\x\\y. '.repeat(40).trim();
  const { patch } = freezePatch({ task: { title: 'Paths', description: long } });

  const made = shown(required('scratch-dir'), {}, root);
  assert.equal(made.code, 0, made.stderr);
  const folder = made.stdout.trim();
  fs.writeFileSync(path.join(folder, '.state-patch.json'), JSON.stringify(patch));
  const runDir = path.join(root, '.maister/tasks/development/2026-01-07-paths');
  const first = shown(required('<printed folder>'), { run: runDir, 'printed folder': folder }, root);
  assert.equal(first.code, 0, first.stderr);
  const state = { state: path.join(runDir, 'orchestrator-state.yml'), dir: runDir };
  assert.equal(readState(state).task.description, long);

  const file = path.join(runDir, '.state-patch.json');
  fs.writeFileSync(file, JSON.stringify({ node_summaries: { analysis: { summary: long } } }));
  const later = shown(REQUIRED[2], { run: runDir }, root);
  assert.equal(later.code, 0, later.stderr);
  assert.equal(readState(state).node_summaries.analysis.summary, long);
  assert.equal(fs.existsSync(file), false);
});

test('copilot: a call with no document names the file, and its folder before a run exists', t => {
  const root = scratchTree(t);
  const state = path.join(root, '.maister/tasks/development/2026-01-07-none/orchestrator-state.yml');
  for (const stdin of ['', 'not json']) {
    const first = run(copilot(), ['write-state', `--state=${state}`], stdin, {}, root);
    assert.equal(first.code, 2);
    assert.match(first.stderr, /Write it with your file tool to \.state-patch\.json in the directory scratch-dir --for=freeze prints, then name that file with --patch-file/);
    assert.doesNotMatch(first.stderr, OFFER);
  }
  const started = scratch(t);
  freeze(started);
  for (const args of [['write-state'], ['gate-request'], ['gate-revise', '--node=approval', '--option=revise'], ['runner-result', '--node=analysis']]) {
    const result = run(copilot(), [...args, `--state=${started.state}`], '');
    assert.equal(result.code, 2, args[0]);
    assert.match(result.stderr, /Write it with your file tool to <run>\/\.state-patch\.json, then name that file with --patch-file/, args[0]);
    assert.doesNotMatch(result.stderr, OFFER, args[0]);
  }
  const profile = run(copilot(), ['project-profile'], '', {}, root);
  assert.match(profile.stderr, /to \.maister\/\.project-profile\.json, then name that file/);
  assert.doesNotMatch(profile.stderr, OFFER);
});

test('copilot: every verb\'s usage line names only the file, and the source\'s still names both', () => {
  for (const [verb, file] of [['write-state', '<patch file>'], ['gate-request', '<request file>'], ['gate-revise', '<note file>'],
    ['runner-result', '<result file>'], ['project-profile', '.maister/.project-profile.json'], ['update-branch-result', '<target dir>/.update-branch-draft.json']]) {
    const built = run(copilot(), [verb, '--nonsense=1']).stderr;
    assert.ok(built.includes(`--patch-file=${file}`), built);
    assert.ok(!built.includes(`[--patch-file=${file}`), `${verb}: the file is not optional`);
    assert.doesNotMatch(built, /stdin/, verb);
    assert.match(run(ENGINE, [verb, '--nonsense=1']).stderr, /as JSON on stdin/, verb);
  }
});

test('copilot: a brief says the patch goes in its file, and the source\'s says a here-string', t => {
  const started = scratch(t);
  freeze(started);
  const line = engine => run(engine, ['node-brief', `--state=${started.state}`, '--node=analysis']).stdout.split('\n').find(each => each.startsWith('commands: '));
  assert.equal(line(copilot()), 'commands: one per call, from the project root — no cd, chain or pipe; a patch in its file, never in the command');
  assert.equal(line(ENGINE), 'commands: one per call, from the project root — no cd, chain or pipe; a patch as a here-string');
});

test('copilot: stdin is still read when a document comes on it', t => {
  const started = scratch(t);
  freeze(started);
  const result = run(copilot(), ['write-state', `--state=${started.state}`], { node_summaries: { analysis: { summary: 'piped' } } });
  assert.equal(result.code, 0, result.stderr);
});

test('lint: the Copilot build is clean', () => {
  assert.deepEqual(lintBuild(variantRoot()), []);
});

test('lint: the source tree, which shows the here-string, is not', () => {
  const found = lintBuild(path.resolve(ENGINE_DIR, '../..'));
  for (const reason of [/shows a here-string or a heredoc/, /JSON in the command/, /offers a here-string/, /lacks the command/]) {
    assert.ok(found.some(line => reason.test(line)), String(reason));
  }
});

test('lint: each form of JSON in a command is found, at its line', () => {
  const cases = [
    ["```\nnode x/workflow.mjs write-state --state=s <<< '<json>'\n```", 2, /here-string or a heredoc/],
    ['```\nnode x/workflow.mjs write-state --state=s <<EOF\n```', 2, /here-string or a heredoc/],
    ["Run `node x/workflow.mjs gate-revise --note='{\"note\": 1}'` now.", 1, /JSON in the command/],
    ["Run `echo x | node x/workflow.mjs write-state` now.", 1, /JSON in the command/],
    ['One line.\nSend the patch as JSON by\nhere-string.', 2, /offers/],
    ['Send the note as JSON on stdin.', 1, /offers/],
    ['No redirection other than the here-string.', 1, /offers/],
  ];
  for (const [text, line, reason] of cases) {
    assert.ok(lintText(text).some(each => each.line === line && reason.test(each.reason)), `${text}: ${JSON.stringify(lintText(text))}`);
  }
});

test('lint: a ban, a patch body on its own and a call that names the file pass', () => {
  for (const text of [
    'Run each alone: no `&&`, pipe or here-string.',
    'PowerShell and cmd.exe have no here-string.',
    'Never build it with a shell heredoc.',
    'Write `{"note": "<the note>"}` to the patch file and run `gate-revise --state=<state> --patch-file=<the patch file>`.',
    '`node x/workflow.mjs write-state --state=<run>/s.yml --patch-file=<run>/.state-patch.json`',
    'It prints its result as JSON on stdout.',
  ]) assert.deepEqual(lintText(text), [], text);
});

test('lint: run as make runs it, a missing build is a usage error', () => {
  const script = path.join(ROOT, 'tests/json-by-file-lint.mjs');
  assert.equal(run(script, [`--variant=${variantRoot()}`]).code, 0);
  assert.equal(run(script, ['--variant=no/such/build']).code, 2);
});
