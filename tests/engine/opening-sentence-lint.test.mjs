import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ROOT, run } from '../helpers.mjs';

// The opening-sentence lint runs as `make validate` runs it: a child process.
// Each case is planted in a scratch root laid out like the repository, so a test
// sees exactly the FAIL lines it provokes; the last case reads the real tree.

const LINT = path.join(ROOT, 'tests/opening-sentence-lint.mjs');
const SENTENCE = 'The first sentence of the TL;DR says what the person gets, in plain words that make sense alone: no file, function or path names, and never opening with yes, no or mostly. Add one line starting exactly `Left out:` when something is left out.';
const AGENTS = ['codebase-analysis-reporter', 'gap-analyzer', 'specification-creator', 'spec-auditor', 'implementation-planner', 'research-planner', 'information-gatherer', 'research-synthesizer', 'solution-brainstormer', 'solution-designer', 'e2e-test-verifier', 'verification-runner'];

/** A scratch root holding 14 copies, one to a file, with `change` applied to the file map. */
function plant(t, change = () => {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-opening-lint-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const files = {
    'plugins/maister/skills/orchestrator-framework/references/orchestrator-patterns.md': `# P\n\n- ${SENTENCE}\n`,
    'plugins/maister/skills/workflow-engine/scripts/lib/run-context.mjs': `const CONTRACT = 'x (${SENTENCE}), y';\n`,
  };
  for (const name of AGENTS) files[`plugins/maister/agents/${name}.md`] = `# A\n\n${SENTENCE}\n`;
  change(files);
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  return root;
}

const lint = root => run(LINT, [`--root=${root}`], undefined, {}, ROOT);

test('opening-sentence-lint: 14 equal copies, one to a file, pass', t => {
  const result = lint(plant(t));
  assert.equal(result.code, 0, result.stdout);
  assert.match(result.stdout, /reads the same in all 14 copies/);
});

test('opening-sentence-lint: a changed copy fails and names its file', t => {
  const result = lint(plant(t, files => {
    const name = 'plugins/maister/agents/gap-analyzer.md';
    files[name] = files[name].replace('plain words', 'simple words');
  }));
  assert.equal(result.code, 1);
  assert.match(result.stdout, /FAIL: the opening sentence reads 2 ways/);
  assert.match(result.stdout, /gap-analyzer\.md:3/);
});

test('opening-sentence-lint: a lost copy and an added one both fail', t => {
  const lost = lint(plant(t, files => { delete files['plugins/maister/agents/spec-auditor.md']; }));
  assert.equal(lost.code, 1);
  assert.match(lost.stdout, /FAIL: the opening sentence has 13 copies \(14 expected\)/);
  const added = lint(plant(t, files => {
    files['plugins/maister/agents/extra.md'] = `# E\n\n${SENTENCE}\n`;
  }));
  assert.equal(added.code, 1);
  assert.match(added.stdout, /has 15 copies \(14 expected\)/);
});

test('opening-sentence-lint: two copies in one file fail even at the right total', t => {
  const result = lint(plant(t, files => {
    const gap = 'plugins/maister/agents/gap-analyzer.md';
    files[gap] += `\n${SENTENCE}\n`;
    delete files['plugins/maister/agents/spec-auditor.md'];
  }));
  assert.equal(result.code, 1);
  assert.match(result.stdout, /more than one copy in plugins\/maister\/agents\/gap-analyzer\.md/);
});

test('opening-sentence-lint: the repository itself carries the sentence in all 14 files', () => {
  const result = lint(ROOT);
  assert.equal(result.code, 0, result.stdout);
  assert.match(result.stdout, /all 14 copies/);
});
