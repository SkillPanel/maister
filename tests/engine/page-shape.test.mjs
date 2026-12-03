import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, scratchTree, verb } from '../helpers.mjs';
import { SHAPE_KINDS, shapeOf } from '../../plugins/maister/skills/workflow-engine/scripts/lib/page-shape.mjs';
import { readMarkdown } from '../../plugins/maister/skills/workflow-engine/scripts/lib/markdown.mjs';

// The shape check reports how a document departs from its kind's fixed shape.
// It is pure and never changes a document; no kind has a rule yet, so every
// document departs from nothing.

const DOCUMENTS = ['pages/subset.md', 'pages/run/analysis/product-brief.md'].map(rel => fs.readFileSync(path.join(FIXTURES, rel), 'utf8'));

test('with no rule yet, every kind of document departs from nothing, and the blocks it reads are left as they were', () => {
  for (const kind of SHAPE_KINDS) {
    for (const text of DOCUMENTS) {
      const blocks = readMarkdown(text);
      const before = JSON.stringify(blocks);
      assert.deepEqual(shapeOf(kind, blocks), [], kind);
      assert.equal(JSON.stringify(blocks), before, `${kind}: the blocks are unchanged`);
    }
  }
});

test('a document checked and drawn by draw-pages is byte for byte as it was, and prints no departure', t => {
  const root = scratchTree(t, { '.maister/.keep': '', 'docs/spec.md': DOCUMENTS[1], 'docs/implementation-plan.md': DOCUMENTS[0] });
  for (const name of ['spec.md', 'implementation-plan.md']) {
    const file = path.join(root, 'docs', name);
    const bytes = fs.readFileSync(file);
    const result = verb(['draw-pages', `--file=${file}`]);
    assert.equal(result.code, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /^shape-departure: /m, name);
    assert.deepEqual(fs.readFileSync(file), bytes, `${name} is unchanged`);
  }
});
