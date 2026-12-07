import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ROOT } from '../helpers.mjs';

// The waves still to run, worked out by the rule the implementation runner
// follows: the ready set built greedily in plan order with no two groups of a
// wave touching one file, every wave one group in sequence or when a group has
// no file list, and a group sent back planned again before the groups that wait
// for it.

const { entriesOverlap, planGroupsOf, plannedWaves } = await import(pathToFileURL(path.join(ROOT, 'plugins/maister/skills/workflow-engine/scripts/lib/planned-waves.mjs')).href);

const GROUPS = [
  { id: '1', deps: [], files: ['a.mjs', 'tests/a.test.mjs'] },
  { id: '2', deps: ['1'], files: ['b.mjs'] },
  { id: '3', deps: ['1'], files: ['c.mjs', 'docs/*.md'] },
  { id: '4', deps: ['2'], files: ['d.mjs'] },
  { id: '5', deps: ['2'], files: ['docs/guide.md'] },
  { id: '6', deps: ['3'], files: ['f.mjs'] },
  { id: '7', deps: ['1', '2', '3', '4', '5', '6'], files: [] },
];

test('the rule: the ready set in plan order, greedily, a group joining when its files overlap no member', () => {
  assert.deepEqual(plannedWaves({ groups: GROUPS, ran: new Set() }), [['1'], ['2', '3'], ['4', '5', '6'], ['7']]);
  // 5's file matches 3's glob, so with 3 still to run in the same ready set 5 waits a wave.
  const crossing = GROUPS.map(group => (group.id === '5' ? { ...group, deps: ['1'] } : group));
  assert.deepEqual(plannedWaves({ groups: crossing, ran: new Set(['1']) }), [['2', '3'], ['4', '5', '6'], ['7']], 'a group whose file a member\'s glob matches does not join');
  assert.deepEqual(plannedWaves({ groups: GROUPS, ran: new Set(['1', '2', '3']) }), [['4', '5', '6'], ['7']], 'the groups that ran are not planned again');
});

test('in sequence, or with a group missing its file list, every wave is one group in plan order', () => {
  const one = [['1'], ['2'], ['3'], ['4'], ['5'], ['6'], ['7']];
  assert.deepEqual(plannedWaves({ groups: GROUPS, ran: new Set(), sequential: true }), one);
  const missing = GROUPS.map(group => (group.id === '4' ? { ...group, files: null } : group));
  assert.deepEqual(plannedWaves({ groups: missing, ran: new Set() }), one);
});

test('globs: * stays inside a segment, ** crosses them, and two globs overlap only as the same text', () => {
  assert.equal(entriesOverlap('docs/*.md', 'docs/guide.md'), true);
  assert.equal(entriesOverlap('docs/*.md', 'docs/sub/guide.md'), false);
  assert.equal(entriesOverlap('tests/fixtures/pages/**', 'tests/fixtures/pages/plan/a.md'), true);
  assert.equal(entriesOverlap('src/*.ts', 'src/*.ts'), true);
  assert.equal(entriesOverlap('src/*.ts', 'src/a*.ts'), false);
  assert.equal(entriesOverlap('a.mjs', 'b.mjs'), false);
});

test('a group sent back is planned again in the next planned wave, and the groups that depend on it wait for a wave after it', () => {
  // 4 was sent back: 1, 2, 3, 5 and 6 ran or run.
  const waves = plannedWaves({ groups: GROUPS, ran: new Set(['1', '2', '3', '5', '6']) });
  assert.deepEqual(waves, [['4'], ['7']]);
});

test('the plan\'s text gives each group its dependencies and files; "All previous groups" waits for every earlier group, "None" is empty', () => {
  const plan = [
    '## Implementation Steps', '',
    '### Task Group 1: One', '**Dependencies:** None', '**Files to Modify:** `a.mjs`, b/**', '', '- [ ] 1.1 a', '',
    '### Task Group 2: Two', '**Dependencies:** 1', '**Files to Modify:** None', '', '- [ ] 2.1 b', '',
    '### Task Group 3: Three', '**Dependencies:** All previous groups', '', '- [ ] 3.1 c', '',
  ].join('\n');
  assert.deepEqual(planGroupsOf(plan), [
    { id: '1', deps: [], files: ['a.mjs', 'b/**'] },
    { id: '2', deps: ['1'], files: [] },
    { id: '3', deps: ['1', '2'], files: null },
  ]);
});
