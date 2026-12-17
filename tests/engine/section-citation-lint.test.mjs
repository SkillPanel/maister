import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ROOT, run } from '../helpers.mjs';
import { citationsIn } from '../section-citation-lint.mjs';

// The section-citation lint runs as `make validate` runs it: a child process,
// its findings on stdout. Each offence is planted in a scratch root of its
// own, so a test sees exactly the FAIL lines it provokes.

const LINT = path.join(ROOT, 'tests/section-citation-lint.mjs');

const GATES = [
  '# Gates',
  '',
  'Opening.',
  '',
  '## The closing checkpoint `held-approval`',
  '',
  'Text.',
  '',
  "## In the reader's words",
  '',
  'Text.',
  '',
  '## Revising at a gate',
  '',
  '**For a held choice.** A bold lead, not a heading.',
  '',
].join('\n');

/** A scratch root holding the engine's `references/gates.md`, plus `files` written into it. */
function plant(t, files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-section-citation-lint-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const base = { 'plugins/maister/skills/workflow-engine/references/gates.md': GATES };
  for (const [name, text] of Object.entries({ ...base, ...files })) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  return root;
}

const lint = root => run(LINT, [`--root=${root}`], undefined, {}, ROOT);
const failLines = result => result.stdout.split(/\r?\n/).filter(Boolean);
const agent = text => ({ 'plugins/maister/agents/some-agent.md': `# Agent\n\n${text}\n` });

test('section-citation-lint: the repository passes', () => {
  const result = lint(ROOT);
  assert.equal(result.code, 0, result.stdout + result.stderr);
});

test('section-citation-lint: a cited heading holding a backtick fails', t => {
  const result = lint(plant(t, agent('See `references/gates.md` § *The closing checkpoint held-approval*.')));
  assert.equal(result.code, 1);
  assert.deepEqual(failLines(result), [
    'FAIL: plugins/maister/agents/some-agent.md:3: skills/workflow-engine/references/gates.md § The closing checkpoint `held-approval` is cited, and a cited heading holds no backtick or apostrophe; reword the heading and its citations',
  ]);
});

test('section-citation-lint: a cited heading holding an apostrophe fails, in the command form too', t => {
  const result = lint(plant(t, agent("Print it with `workflow.mjs reference --at='references/gates.md § In the reader'`.")));
  assert.equal(result.code, 1);
  assert.match(failLines(result)[0], /gates\.md § In the reader's words is cited, and a cited heading holds no backtick or apostrophe/);
});

test('section-citation-lint: a citation of a heading the file does not have fails, a bold lead included', t => {
  const result = lint(plant(t, agent('Apply it (`references/gates.md`, *For a held choice*), then the rest\n(`references/gates.md` § *No such\nheading*).')));
  assert.equal(result.code, 1);
  assert.deepEqual(failLines(result), [
    'FAIL: plugins/maister/agents/some-agent.md:3: skills/workflow-engine/references/gates.md has no heading "For a held choice"; cite a heading it has, or make the passage one',
    'FAIL: plugins/maister/agents/some-agent.md:4: skills/workflow-engine/references/gates.md has no heading "No such heading"; cite a heading it has, or make the passage one',
  ]);
});

test('section-citation-lint: a cited file that resolves nowhere fails', t => {
  const result = lint(plant(t, agent('See `references/nowhere.md` § *Anything*.')));
  assert.equal(result.code, 1);
  assert.match(failLines(result)[0], /references\/nowhere\.md names no file of the plugin from here/);
});

test('section-citation-lint: a shown call in double quotes fails', t => {
  const result = lint(plant(t, agent('Run `workflow.mjs reference --at="references/gates.md § Revising at a gate"`.')));
  assert.equal(result.code, 1);
  assert.deepEqual(failLines(result), [
    'FAIL: plugins/maister/agents/some-agent.md:3: --at="references/gates.md § Revising at a gate" quotes the argument in double quotes; a shell runs a backtick in it as a command — write --at=\'…\'',
  ]);
});

test('section-citation-lint: a placeholder, a good citation and a section number pass', t => {
  const result = lint(plant(t, agent([
    "Run `workflow.mjs reference --at='<file> § <section>'` and `--at='references/gates.md § ${section}'`.",
    "Then `--at='references/gates.md § Revising at a gate'`, `references/gates.md` § *Revising at a gate*",
    'and § *Gates*.',
  ].join('\n'))));
  assert.equal(result.code, 0, result.stdout);
});

test('section-citation-lint: citations are read across a wrapped line, a comment marker dropped', () => {
  const found = citationsIn('/**\n * See (`references/gates.md` § *Revising at\n * a gate*) and `grammar.md` § 3 and § 3.2.\n */\n');
  assert.deepEqual(found.map(each => [each.line, each.file, each.heading]), [
    [2, 'references/gates.md', 'Revising at a gate'],
    [3, 'grammar.md', '3'],
    [3, 'grammar.md', '3.2'],
  ]);
});
