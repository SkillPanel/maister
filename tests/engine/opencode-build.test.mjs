import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { ROOT, bashPath, opencodeRoot } from '../helpers.mjs';

// The opencode build, run the way make and CI run it: bash with the script's
// path, its findings on stderr. A refusal that needs a changed source tree runs
// in a scratch root holding copies of the build, the shared helpers, the
// interface generator and the plugin, so the guards are never exercised
// against this repository.

const BUILD_TIMEOUT_MS = 300_000;
const HOOKS = ['block-destructive-commands', 'hand-over-question', 'record-question-outcome', 'skill-invocation-reminder'];

/** A path with forward slashes, the form Git Bash takes on Windows too. */
const slash = file => file.split(path.sep).join('/');

/** Run `<root>/platforms/opencode/build.sh` with `args`. */
function build(args, root = ROOT) {
  const script = slash(path.join(root, 'platforms/opencode/build.sh'));
  const result = spawnSync(bashPath(), [script, ...args], { encoding: 'utf8', timeout: BUILD_TIMEOUT_MS, killSignal: 'SIGKILL' });
  if (result.error) throw result.error;
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** A fresh folder under the OS temp directory, removed when the test ends. */
function tempDir(t, prefix = 'maister-opencode-build-') {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A scratch root holding copies of the build, its helpers, the interface generator and the plugin. */
function scratchRoot(t) {
  const root = tempDir(t, 'maister-opencode-root-');
  fs.cpSync(path.join(ROOT, 'platforms/opencode'), path.join(root, 'platforms/opencode'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'platforms/lib.sh'), path.join(root, 'platforms/lib.sh'));
  fs.cpSync(path.join(ROOT, 'tools/interface.mjs'), path.join(root, 'tools/interface.mjs'));
  fs.cpSync(path.join(ROOT, 'plugins/maister'), path.join(root, 'plugins/maister'), { recursive: true });
  return root;
}

/** Rewrite `file` under the scratch root's plugin with `change`. */
function edit(root, file, change) {
  const full = path.join(root, 'plugins/maister', file);
  fs.writeFileSync(full, change(fs.readFileSync(full, 'utf8')));
}

const read = (root, file) => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');

test('the opencode tree holds a package.json named maister at the source version, an ES module naming plugin.mjs', () => {
  const tree = opencodeRoot();
  const source = JSON.parse(read(ROOT, 'plugins/maister/.claude-plugin/plugin.json'));
  const pkg = JSON.parse(read(tree, 'package.json'));
  assert.equal(pkg.name, 'maister');
  assert.equal(pkg.version, source.version);
  assert.equal(pkg.type, 'module');
  assert.match(pkg.main, /plugin\.mjs$/);
  assert.match(String(pkg.exports), /plugin\.mjs/);
});

test('the opencode tree keeps .claude-plugin/plugin.json, its description naming opencode and no types key', () => {
  const tree = opencodeRoot();
  const manifest = JSON.parse(read(tree, '.claude-plugin/plugin.json'));
  const source = JSON.parse(read(ROOT, 'plugins/maister/.claude-plugin/plugin.json'));
  assert.equal(manifest.name, 'maister');
  assert.equal(manifest.version, source.version);
  assert.match(manifest.description, /for opencode$/);
  assert.equal(Object.hasOwn(manifest, 'types'), false);
});

test('what opencode cannot run is absent: the types, the tsconfig and three hooks with the hooks file', () => {
  const tree = opencodeRoot();
  for (const gone of ['types', 'tsconfig.json', 'hooks/display.mjs', 'hooks/post-compact-reminder.mjs', 'hooks/edition-check.mjs', 'hooks/hooks.json', '.claude-plugin/types']) {
    assert.equal(fs.existsSync(path.join(tree, gone)), false, `${gone} is not in the opencode tree`);
  }
  for (const kept of HOOKS) assert.equal(fs.existsSync(path.join(tree, `hooks/${kept}.mjs`)), true, `${kept} stays`);
  assert.equal(fs.existsSync(path.join(tree, 'README.md')), true);
});

test('the host stamp and each hook shape read opencode, and the source stays Claude Code\'s', () => {
  const tree = opencodeRoot();
  assert.match(read(tree, 'lib/host.mjs'), /^export const SHIPPED_HOST = 'opencode';$/m);
  assert.match(read(ROOT, 'plugins/maister/lib/host.mjs'), /^export const SHIPPED_HOST = 'claude';$/m);
  for (const hook of HOOKS) {
    assert.match(read(tree, `hooks/${hook}.mjs`), /^const HOOK_SHAPE = 'opencode';$/m, hook);
    assert.match(read(ROOT, `plugins/maister/hooks/${hook}.mjs`), /^const HOOK_SHAPE = 'claude';$/m, hook);
  }
});

test('a missing stamp line or hook shape line stops the build with a message', t => {
  const root = scratchRoot(t);
  const out = () => slash(path.join(tempDir(t), 'opencode'));
  edit(root, 'lib/host.mjs', text => text.replace("SHIPPED_HOST = 'claude';", 'SHIPPED_HOST = "claude";'));
  const stamp = build(['--out', out()], root);
  assert.equal(stamp.code, 1, stamp.stderr);
  assert.match(stamp.stderr, /^build: .*lib\/host\.mjs names no SHIPPED_HOST line; the engine would take this build for Claude Code's$/m);

  edit(root, 'lib/host.mjs', text => text.replace('SHIPPED_HOST = "claude";', "SHIPPED_HOST = 'claude';"));
  edit(root, 'hooks/hand-over-question.mjs', text => text.replace("const HOOK_SHAPE = 'claude';", 'const HOOK_SHAPE = "claude";'));
  const shape = build(['--out', out()], root);
  assert.equal(shape.code, 1, shape.stderr);
  assert.match(shape.stderr, /^build: hooks\/hand-over-question\.mjs names no HOOK_SHAPE line; opencode would read its payload as Claude Code's$/m);
});

test('an output folder that is another variant\'s build is refused and left in place, and an unknown argument is refused', t => {
  const dir = tempDir(t);
  fs.mkdirSync(path.join(dir, '.codex-plugin'));
  fs.writeFileSync(path.join(dir, '.codex-plugin/plugin.json'), '{"name": "maister"}\n');
  const other = build(['--out', slash(dir)]);
  assert.equal(other.code, 2, other.stderr);
  assert.match(other.stderr, /^build: .* is not empty and holds no package\.json; refusing to replace a folder that is not a build$/m);
  assert.equal(fs.existsSync(path.join(dir, '.codex-plugin/plugin.json')), true);
  const unknown = build(['--out', slash(path.join(dir, 'x')), '--outt', 'x']);
  assert.equal(unknown.code, 2, unknown.stderr);
  assert.ok(unknown.stderr.includes('usage: build.sh [--out DIR] [--baseline FILE] [--require-baseline]'), unknown.stderr);
});

test('every file a build message names is spelled with forward slashes, on Windows too', () => {
  // path.relative gives backslashes on Windows only, so the spelling is held in the source:
  // each one the build prints goes through .split(path.sep).join('/').
  for (const script of ['platforms/opencode/build.sh', 'platforms/lib.sh']) {
    fs.readFileSync(path.join(ROOT, script), 'utf8').split('\n').forEach((line, index) => {
      for (const found of line.matchAll(/path\.relative\([^()]*\)/g)) {
        assert.ok(line.slice(found.index + found[0].length).startsWith(".split(path.sep).join('/')"), `${script}:${index + 1} prints ${found[0]} with the host's separator`);
      }
    });
  }
});
