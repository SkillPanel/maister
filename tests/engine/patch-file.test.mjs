import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE as ENGINE_SCRIPT, freeze, freezePatch, git, gitScratch, maskRoot, run as runScript, scratch, scratchTree, sibling, verb } from '../helpers.mjs';
import { anchoredFile } from '../../plugins/maister/lib/input-file.mjs';

const PATCH_FILE = '.state-patch.json';

// A driver writes the patch to one fixed file beside the state with its file
// tool, then names it with `--patch-file`: a JSON heredoc is the command shape
// an agent host's shell-safety checks refuse. The file route has to land what
// stdin lands, byte for byte, read from nowhere else, and leave the file behind
// exactly when the patch did not land.

const patchFile = run => path.join(run.dir, PATCH_FILE);
const put = (run, document) => fs.writeFileSync(patchFile(run), typeof document === 'string' ? document : JSON.stringify(document));
const viaFile = (run, args = [], stdin = undefined) => verb(['write-state', `--state=${run.state}`, `--patch-file=${patchFile(run)}`, ...args], stdin);

/** Every file under a run, with the writer's clock stamps taken out. */
function snapshot(run) {
  const files = {};
  for (const entry of fs.readdirSync(run.dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    files[path.relative(run.dir, file)] = fs.readFileSync(file, 'utf8').replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<t>');
  }
  return files;
}

test('patch file: the freeze and a later write land exactly what stdin lands', t => {
  const { patch } = freezePatch({ inputs: { ticket: 'ALPHA-42' } });
  const later = { nodes: { analysis: { status: 'running' } }, node_summaries: { analysis: { summary: "The operator's note: $HOME, `ticks`, \\ and \"quotes\"" } } };

  const piped = scratch(t);
  const pipedOut = [verb(['write-state', `--state=${piped.state}`], patch), verb(['write-state', `--state=${piped.state}`], later)];

  const filed = scratch(t);
  put(filed, patch);
  const first = viaFile(filed);
  put(filed, later);
  const second = viaFile(filed);

  for (const [a, b] of [[pipedOut[0], first], [pipedOut[1], second]]) {
    assert.equal(b.code, 0, b.stderr);
    assert.equal(b.code, a.code);
    assert.equal(maskRoot(b.stdout, filed.root), maskRoot(a.stdout, piped.root));
    assert.equal(b.stderr, a.stderr);
  }
  const rooted = (files, root) => Object.fromEntries(Object.entries(files).map(([k, v]) => [k, maskRoot(v, root)]));
  assert.deepEqual(rooted(snapshot(filed), filed.root), rooted(snapshot(piped), piped.root));
});

test('patch file: deleted once the patch lands', t => {
  const run = scratch(t);
  freeze(run);
  put(run, { node_summaries: { analysis: { summary: 'done' } } });
  assert.equal(viaFile(run).code, 0);
  assert.equal(fs.existsSync(patchFile(run)), false);
});

test('patch file: kept when the writer refuses the patch, and the state is untouched', t => {
  const run = scratch(t);
  freeze(run);
  const before = fs.readFileSync(run.state, 'utf8');
  put(run, { nodes: { 'no-such-node': { status: 'running' } } });
  const result = viaFile(run);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /^state-node-unknown\b/);
  assert.equal(fs.readFileSync(run.state, 'utf8'), before);
  assert.equal(fs.existsSync(patchFile(run)), true, 'a refused patch stays for the caller to correct and re-send');

  put(run, { nodes: { analysis: { status: 'running' } } });
  assert.equal(viaFile(run).code, 0, 'the corrected file, sent again, lands');
  assert.equal(fs.existsSync(patchFile(run)), false);
});

test('patch file: kept when it is not JSON, or empty — usage, nothing ran', t => {
  const run = scratch(t);
  freeze(run);
  for (const [text, message] of [['{"nodes": ', /is not JSON/], ['  \n', /is empty/]]) {
    put(run, text);
    const result = viaFile(run);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /^usage: the patch in .*\.state-patch\.json /);
    assert.match(result.stderr, message);
    assert.equal(fs.existsSync(patchFile(run)), true);
  }
});

test('patch file: stdin is not read when the flag is given', t => {
  const run = scratch(t);
  freeze(run);
  put(run, { node_summaries: { analysis: { summary: 'from the file' } } });
  const result = viaFile(run, [], 'not json at all');
  assert.equal(result.code, 0, result.stderr);
});

test('patch file: an empty object is the sanctioned republish, as on stdin', t => {
  const run = scratch(t);
  freeze(run);
  put(run, {});
  assert.equal(viaFile(run).code, 0);
});

test('patch file: refused anywhere but beside the state, under any other name, through .. or a link', t => {
  const run = scratch(t);
  freeze(run);
  const other = sibling(run, { type: 'development', name: '2026-01-06-other' });
  const before = fs.readFileSync(run.state, 'utf8');
  const document = JSON.stringify({ node_summaries: { analysis: { summary: 'smuggled' } } });
  fs.writeFileSync(path.join(other.dir, PATCH_FILE), document);
  fs.writeFileSync(path.join(run.dir, 'patch.json'), document);
  fs.writeFileSync(path.join(run.root, PATCH_FILE), document);

  const cases = [
    [path.join(other.dir, PATCH_FILE), /must be .*2026-01-05-sample.*\.state-patch\.json/],
    [path.join(run.dir, 'patch.json'), /must be /],
    [path.join(run.root, PATCH_FILE), /must be /],
    [`${run.dir}/../${path.basename(run.dir)}/${PATCH_FILE}`, /parent directory/],
    [path.join(run.dir, PATCH_FILE), /could not be read/],
  ];
  for (const [given, message] of cases) {
    const result = verb(['write-state', `--state=${run.state}`, `--patch-file=${given}`]);
    assert.equal(result.code, 2, `${given}: ${result.stderr}`);
    assert.match(result.stderr, message, given);
  }

  fs.symlinkSync(path.join(other.dir, PATCH_FILE), patchFile(run));
  const linked = viaFile(run);
  assert.equal(linked.code, 2);
  assert.match(linked.stderr, /symbolic link/);
  assert.equal(fs.existsSync(path.join(other.dir, PATCH_FILE)), true, 'a link target is never deleted');

  assert.equal(fs.readFileSync(run.state, 'utf8'), before, 'no refused patch file reached the state');
});

test('patch file: a relative path is judged where it resolves', t => {
  const run = scratch(t);
  freeze(run);
  put(run, { node_summaries: { analysis: { summary: 'relative' } } });
  const args = ['write-state', `--state=${path.join(run.path, 'orchestrator-state.yml')}`, `--patch-file=${path.join(run.path, PATCH_FILE)}`];
  const result = runScript(ENGINE_SCRIPT, args, undefined, {}, run.root);
  assert.equal(result.code, 0, result.stderr);
});

test('patch file: gate-request reads the same file under the same rule', t => {
  const run = scratch(t);
  freeze(run);
  const outside = path.join(run.root, PATCH_FILE);
  fs.writeFileSync(outside, '{}');
  const refused = verb(['gate-request', `--state=${run.state}`, `--patch-file=${outside}`]);
  assert.equal(refused.code, 2);
  assert.match(refused.stderr, /^usage: the patch file must be /);

  // Past the rule, the edition decides: a build with no gate module refuses
  // gate-request-unavailable, keeping the file; a build that carries it judges
  // the request. Either way the file is gone only when the request landed.
  put(run, { node: 'approval', kind: 'approve', question: 'Proceed?', options: [] });
  const result = verb(['gate-request', `--state=${run.state}`, `--patch-file=${patchFile(run)}`], 'not json');
  assert.equal(fs.existsSync(patchFile(run)), result.code !== 0, result.stderr);
});

test('input file: absentOk lets a file the verb writes itself not exist yet, and refuses all else as before', t => {
  const run = scratch(t);
  class Usage extends Error {}
  const target = patchFile(run);
  const anchored = (given, options = {}) => anchoredFile({ given, expected: target, noun: 'the patch file', beside: 'beside the state file', Usage, ...options });

  assert.throws(() => anchored(target), /could not be read/, 'off by default: an absent file is refused');
  assert.equal(anchored(target, { absentOk: true }), target, 'on: an absent file is the place to write');

  fs.mkdirSync(target);
  assert.throws(() => anchored(target, { absentOk: true }), /is not a regular file/, 'a directory is refused');
  fs.rmdirSync(target);

  fs.writeFileSync(path.join(run.root, 'elsewhere.json'), '{}');
  fs.symlinkSync(path.join(run.root, 'elsewhere.json'), target);
  assert.throws(() => anchored(target, { absentOk: true }), /symbolic link/, 'a link is refused');
  fs.unlinkSync(target);

  assert.throws(() => anchored(`${run.dir}/../${path.basename(run.dir)}/${PATCH_FILE}`, { absentOk: true }), /parent directory/);
  assert.throws(() => anchored(path.join(run.root, PATCH_FILE), { absentOk: true }), /must be /);

  fs.writeFileSync(target, '{}');
  assert.equal(anchored(target, { absentOk: true }), target, 'an existing regular file still passes');
});

// --- a run's first write, before its directory exists ---------------------------
// The freeze alone makes a run's directory, so a host whose file tool needs the
// folder first writes the freeze patch in a directory `scratch-dir --for=freeze`
// made, and `write-state` takes it from there until the state file exists.

/** `verb` from the project root, where a session runs it. */
const from = (root, args, stdin = undefined) => runScript(ENGINE_SCRIPT, args, stdin, {}, root);

/** A patch in a directory `scratch-dir --for=<label>` made under `root`: the file's path. */
function scratchPatch(root, document, label = 'freeze') {
  const made = from(root, ['scratch-dir', `--for=${label}`]);
  assert.equal(made.code, 0, made.stderr);
  const file = path.join(made.stdout.trim(), PATCH_FILE);
  fs.writeFileSync(file, JSON.stringify(document));
  return file;
}

/** A run directory's state file that nothing has made yet, under `root`. */
const unmade = (root, name = '2026-01-07-first-write') => path.join(root, '.maister/tasks/development', name, 'orchestrator-state.yml');

const freezeFrom = (root, state, file) => from(root, ['write-state', `--state=${state}`, `--patch-file=${file}`]);

test('first write: a patch in a freeze scratch directory lands what stdin lands, makes the run directory and is deleted', t => {
  const { patch } = freezePatch({ inputs: { ticket: 'ALPHA-42' } });
  const [piped, filed] = [scratchTree(t), scratchTree(t)];
  const viaStdin = from(piped, ['write-state', `--state=${unmade(piped)}`], patch);
  const file = scratchPatch(filed, patch);
  assert.equal(fs.existsSync(path.dirname(unmade(filed))), false, 'no run directory before the freeze');
  const viaScratch = freezeFrom(filed, unmade(filed), file);

  assert.equal(viaStdin.code, 0, viaStdin.stderr);
  assert.equal(viaScratch.code, 0, viaScratch.stderr);
  assert.equal(maskRoot(viaScratch.stdout, filed), maskRoot(viaStdin.stdout, piped));
  const files = root => Object.fromEntries(Object.entries(snapshot({ dir: path.dirname(unmade(root)) })).map(([k, v]) => [k, maskRoot(v, root)]));
  assert.deepEqual(files(filed), files(piped));
  assert.equal(fs.existsSync(file), false);
});

test('first write: a refused freeze keeps the file, makes no run directory, and the corrected file lands', t => {
  const root = scratchTree(t);
  const { patch } = freezePatch();
  const file = scratchPatch(root, { ...patch, surprise: true });
  const refused = freezeFrom(root, unmade(root), file);
  assert.equal(refused.code, 1, refused.stderr);
  assert.match(refused.stderr, /^state-patch-unknown-key\b/);
  assert.equal(fs.existsSync(file), true);
  assert.equal(fs.existsSync(path.dirname(unmade(root))), false);

  fs.writeFileSync(file, JSON.stringify(patch));
  assert.equal(freezeFrom(root, unmade(root), file).code, 0);
  assert.equal(fs.existsSync(file), false);
});

test('first write: two runs starting at once write two files, and git lists neither', t => {
  const run = gitScratch(t);
  const { patch } = freezePatch();
  const files = [scratchPatch(run.root, patch), scratchPatch(run.root, patch)];
  assert.notEqual(files[0], files[1]);
  assert.equal(git(run.root, ['status', '--porcelain', '--untracked-files=all']).trim(), '');
  assert.equal(freezeFrom(run.root, unmade(run.root, '2026-01-07-one'), files[0]).code, 0);
  assert.equal(fs.existsSync(files[1]), true, 'the other run\'s patch is untouched');
  assert.equal(freezeFrom(run.root, unmade(run.root, '2026-01-07-two'), files[1]).code, 0);
});

test('first write: a patch for a run that already exists is refused, and the run and the file are untouched', t => {
  const root = scratchTree(t);
  const { patch } = freezePatch();
  assert.equal(freezeFrom(root, unmade(root), scratchPatch(root, patch)).code, 0);
  const before = fs.readFileSync(unmade(root), 'utf8');
  const second = scratchPatch(root, patch);
  const result = freezeFrom(root, unmade(root), second);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /already holds a run\. Nothing was written: to start a new run, take the next free directory name/);
  assert.equal(fs.readFileSync(unmade(root), 'utf8'), before);
  assert.equal(fs.existsSync(second), true);
});

test('first write: refused from another label, another project, deeper, under another name, through .. or a link', t => {
  const root = scratchTree(t);
  const elsewhere = scratchTree(t);
  const { patch } = freezePatch();
  const good = scratchPatch(root, patch);
  const dir = path.dirname(good);
  const text = JSON.stringify(patch);
  fs.mkdirSync(path.join(dir, 'deeper'));
  fs.writeFileSync(path.join(dir, 'deeper', PATCH_FILE), text);
  fs.writeFileSync(path.join(dir, 'patch.json'), text);
  const linked = path.join(from(root, ['scratch-dir', '--for=freeze']).stdout.trim(), PATCH_FILE);
  fs.symlinkSync(good, linked);

  const cases = [
    [scratchPatch(root, patch, 'decisions'), /scratch-dir --for=freeze prints/],
    [scratchPatch(elsewhere, patch), /scratch-dir --for=freeze prints/],
    [path.join(dir, 'deeper', PATCH_FILE), /must be /],
    [path.join(dir, 'patch.json'), /must be /],
    [`${dir}/../${path.basename(dir)}/${PATCH_FILE}`, /parent directory/],
    [linked, /symbolic link/],
  ];
  for (const [given, message] of cases) {
    const result = freezeFrom(root, unmade(root), given);
    assert.equal(result.code, 2, `${given}: ${result.stderr}`);
    assert.match(result.stderr, message, given);
  }
  assert.equal(fs.existsSync(good), true, 'a link target is never deleted');
  assert.equal(fs.existsSync(path.dirname(unmade(root))), false);
});

test('first write: no other verb reads a freeze scratch directory', t => {
  const run = scratch(t);
  freeze(run);
  const file = scratchPatch(run.root, {});
  for (const args of [['gate-request'], ['gate-revise', '--node=approval', '--option=revise'], ['runner-result', '--node=analysis']]) {
    const result = from(run.root, [...args, `--state=${run.state}`, `--patch-file=${file}`]);
    assert.equal(result.code, 2, `${args[0]}: ${result.stderr}`);
    assert.match(result.stderr, /the patch file must be /, args[0]);
  }
});
