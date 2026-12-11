import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ROOT, variantRoot } from '../helpers.mjs';

// A development run writes two test suite results files, one in
// `implementation/` and one in `verification/`. Each is listed wherever the
// run's documents are, under its first heading, so the two headings must name
// their step: two files both headed "Test suite results" read as one listed
// twice. The suite runner is the only writer of either file, and its
// instructions are the only place the heading is decided.

const AGENT = path.join('agents', 'test-suite-runner.md');
const RUNNERS = [path.join('agents', 'implementation-runner.md'), path.join('agents', 'verification-runner.md')];

for (const [label, root] of [['source', path.join(ROOT, 'plugins', 'maister')], ['Copilot build', variantRoot()]]) {
  test(`${label}: the suite runner heads each results file with its step, and the two runners write to the two folders`, () => {
    const text = fs.readFileSync(path.join(root, AGENT), 'utf8');
    assert.match(text, /`# Implementation test suite results` in `implementation\/`/);
    assert.match(text, /`# Verification test suite results` in `verification\/`/);
    assert.match(text, /never a bare "Test suite results"/);
    const folders = RUNNERS.map(file => fs.readFileSync(path.join(root, file), 'utf8').match(/(implementation|verification)\/test-suite-results\.md/)?.[1]);
    assert.deepEqual(folders, ['implementation', 'verification']);
  });
}
