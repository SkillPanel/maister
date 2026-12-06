import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

import { ROOT, agyRoot } from '../helpers.mjs';

// The Antigravity CLI variant lint, run as make runs it: node with the script's
// path, its findings on stdout. A test that needs a changed tree works on a
// copy of the built tree inside a scratch root whose source holds no host
// passages, so the only findings are the ones the test made.

const LINT = path.join(ROOT, 'tests/agy-variant-lint.mjs');
const TWIN = /a passage marked for Claude Code or Copilot has no agy passage beside it$/;

function lint(args) {
  const result = spawnSync(process.execPath, [LINT, ...args], { encoding: 'utf8' });
  if (result.error) throw result.error;
  return { code: result.status, lines: result.stdout.split('\n').filter(Boolean), stderr: result.stderr };
}

function tempDir(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maister-agy-lint-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A scratch root holding a copy of the built agy tree at dist/agy and an empty source. */
function scratch(t) {
  const root = tempDir(t);
  fs.cpSync(agyRoot(), path.join(root, 'dist/agy'), { recursive: true });
  fs.mkdirSync(path.join(root, 'plugins/maister/skills'), { recursive: true });
  fs.mkdirSync(path.join(root, 'plugins/maister/agents'), { recursive: true });
  return root;
}

const change = (root, file, edit) => {
  const full = path.join(root, 'dist/agy', file);
  fs.writeFileSync(full, edit(fs.readFileSync(full, 'utf8')));
};

test('on the built tree with the repository source, the lint reports only source twins', () => {
  const found = lint([`--variant=${agyRoot()}`]);
  const other = found.lines.filter(line => !TWIN.test(line));
  assert.deepEqual(other, []);
  assert.equal(found.code, found.lines.length ? 1 : 0);
  for (const line of found.lines) assert.match(line, /^FAIL: plugins\/maister\/(?:skills|agents)\/[^:]+\.md:\d+: /, line);
});

test('the repository source has an agy passage beside every Claude Code or Copilot passage', () => {
  const twins = lint([`--variant=${agyRoot()}`]).lines.filter(line => TWIN.test(line));
  assert.deepEqual(twins, []);
});

test('each of five mistakes in a copy of the built tree gives one FAIL line with a slash path and exit 1', t => {
  const root = scratch(t);
  const clean = lint([`--root=${root}`]);
  assert.deepEqual(clean.lines, []);
  assert.equal(clean.code, 0);

  change(root, 'agents/gap-analyzer.md', text => text.replace(/^name: .*$/m, '$&\nmodel: haiku'));
  change(root, 'skills/reviews-spec/SKILL.md', text => text.replace(/^name: /m, 'name: maister:'));
  change(root, 'skills/reviews-simplicity/SKILL.md', text => `${text}\nImport @.maister/docs/INDEX.md here.\n`);
  change(root, 'agents/spec-auditor.md', text => text.replace(/^tools: \[/m, 'tools: [browser_click, '));
  change(root, 'skills/reviews-code-risk/SKILL.md', text => `${text}\n${'x'.repeat(24000)}\n`);

  const found = lint([`--root=${root}`]);
  assert.equal(found.code, 1);
  assert.equal(found.lines.length, 5, found.lines.join('\n'));
  for (const line of found.lines) assert.match(line, /^FAIL: dist\/agy\/(?:skills|agents)\/[^:]+\.md(?::\d+)?: /, line);
  const text = found.lines.join('\n');
  assert.match(text, /agents\/gap-analyzer\.md: carries a `model:` line/);
  assert.match(text, /skills\/reviews-spec\/SKILL\.md:\d+: the frontmatter name carries a prefix/);
  assert.match(text, /skills\/reviews-simplicity\/SKILL\.md:\d+: names the bare/);
  assert.match(text, /agents\/spec-auditor\.md: its tools line names browser_click/);
  assert.match(text, /skills\/reviews-code-risk\/SKILL\.md: the body is \d+ bytes/);
});

test('the docs-manager line that names the bare import is skipped, and a missing variant is a usage error', t => {
  const root = scratch(t);
  const file = path.join(root, 'dist/agy/skills/docs-manager/references/capabilities.md');
  fs.writeFileSync(file, `${fs.readFileSync(file, 'utf8')}\nWarn if it uses a bare @.maister/docs/INDEX.md.\n`);
  assert.deepEqual(lint([`--root=${root}`]).lines, []);

  const missing = lint([`--root=${root}`, '--variant=nowhere']);
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /^usage: node tests\/agy-variant-lint\.mjs/);
  const unknown = lint(['--bogus']);
  assert.equal(unknown.code, 2);
  assert.match(unknown.stderr, /unknown argument --bogus/);
});

test('a source group holding a copilot passage and no agy passage is a FAIL naming its file', t => {
  const root = scratch(t);
  const dir = path.join(root, 'plugins/maister/skills/demo');
  fs.mkdirSync(dir, { recursive: true });
  const group = ['a', '<!-- copilot', 'b', '-->', 'c', ''].join('\n');
  fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: demo\n---\n${group}`);
  const found = lint([`--root=${root}`]);
  assert.equal(found.code, 1);
  assert.deepEqual(found.lines, ['FAIL: plugins/maister/skills/demo/SKILL.md:5: a passage marked for Claude Code or Copilot has no agy passage beside it']);
  // The same group with an agy passage beside it is whole.
  fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: demo\n---\n${['<!-- copilot', 'b', '-->', '<!-- agy', 'b', '-->', ''].join('\n')}`);
  assert.deepEqual(lint([`--root=${root}`]).lines, []);
});

test('the Codex lint keeps a group holding an agy twin whole and knows the agy marker', async t => {
  const { passageGroups } = await import(pathToFileURL(path.join(ROOT, 'tests/codex-variant-lint.mjs')).href);
  const groups = passageGroups(['<!-- copilot', 'a', '-->', '<!-- agy', 'b', '-->', '<!-- codex', 'c', '-->']);
  assert.equal(groups.length, 1);
  assert.deepEqual([...groups[0].kinds].sort(), ['agy', 'codex', 'copilot']);
  // Its marker check names an agy marker left in a Codex tree.
  const root = tempDir(t);
  fs.mkdirSync(path.join(root, 'dist/codex/skills/x'), { recursive: true });
  fs.mkdirSync(path.join(root, 'plugins/maister/skills'), { recursive: true });
  fs.writeFileSync(path.join(root, 'dist/codex/skills/x/SKILL.md'), '---\nname: x\n---\n<!-- agy\nleft\n-->\n');
  const result = spawnSync(process.execPath, [path.join(ROOT, 'tests/codex-variant-lint.mjs'), `--root=${root}`], { encoding: 'utf8' });
  assert.match(result.stdout, /dist\/codex\/skills\/x\/SKILL\.md:4: carries a host marker/);
});

test('the Codex and Copilot build tests carry agy in their host-marker patterns, and both files pass', () => {
  for (const file of ['tests/engine/codex-build.test.mjs', 'tests/engine/copilot-build.test.mjs']) {
    assert.match(fs.readFileSync(path.join(ROOT, file), 'utf8'), /\(\?:claude-code\|copilot\|codex\|agy\)/, file);
  }
  const env = { ...process.env };
  for (const file of ['codex-build', 'copilot-build']) {
    const result = spawnSync(process.execPath, ['--test', path.join(ROOT, `tests/engine/${file}.test.mjs`)], { encoding: 'utf8', env, timeout: 900_000 });
    assert.equal(result.status, 0, `${file}\n${result.stdout.slice(-3000)}`);
  }
});
