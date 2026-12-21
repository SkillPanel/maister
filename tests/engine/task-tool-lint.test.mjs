import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ROOT, run } from '../helpers.mjs';
import { REASON } from '../task-tool-lint.mjs';

// The task-tool lint runs as `make validate` runs it: a child process, its
// findings on stdout. Each offence is planted in a scratch root of its own.

const LINT = path.join(ROOT, 'tests/task-tool-lint.mjs');

/** A scratch root holding `files`, each path relative to it. */
function plant(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-task-tool-lint-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  return root;
}

const CLEAN = 'If the session has a task list, add one item per phase.\n';

test('task-tool lint: the repository passes, source and every build', () => {
  for (const variant of ['dist/copilot', 'dist/codex', 'dist/agy', 'dist/opencode']) {
    if (!fs.existsSync(path.join(ROOT, variant))) continue;
    const result = run(LINT, [`--variant=${variant}`], undefined, {}, ROOT);
    assert.equal(result.code, 0, `${variant}: ${result.stdout}${result.stderr}`);
  }
});

test('task-tool lint: a clean scratch root passes', t => {
  const root = plant(t, { 'plugins/maister/agents/a.md': CLEAN, 'dist/copilot/agents/a.md': CLEAN });
  const result = run(LINT, [`--root=${root}`], undefined, {}, root);
  assert.equal(result.code, 0, result.stdout);
  assert.equal(result.stdout, '');
});

test('task-tool lint: a task tool named in source or in a build fails, each on its own line', t => {
  const root = plant(t, {
    'plugins/maister/skills/s/SKILL.md': `${CLEAN}Call \`TaskCreate\` per phase.\n`,
    'dist/codex/agents/a.md': 'Set dependencies with TaskUpdate and keep a TodoWrite list.\n',
  });
  const result = run(LINT, [`--root=${root}`, '--variant=dist/codex'], undefined, {}, root);
  assert.equal(result.code, 1);
  assert.deepEqual(result.stdout.trim().split('\n'), [
    `FAIL: plugins/maister/skills/s/SKILL.md:2: names \`TaskCreate\`, ${REASON}`,
    `FAIL: dist/codex/agents/a.md:1: names \`TaskUpdate\`, ${REASON}`,
    `FAIL: dist/codex/agents/a.md:1: names \`TodoWrite\`, ${REASON}`,
  ]);
});

test('task-tool lint: a named variant that does not exist is a usage error', t => {
  const root = plant(t, { 'plugins/maister/agents/a.md': CLEAN });
  const result = run(LINT, [`--root=${root}`, '--variant=dist/none'], undefined, {}, root);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /^usage: node tests\/task-tool-lint\.mjs/);
});
