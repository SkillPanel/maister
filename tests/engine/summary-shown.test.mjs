import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { scratchTree } from '../helpers.mjs';

import { storyTitle } from '../../plugins/maister/skills/workflow-engine/scripts/lib/page-shape.mjs';
import { requirementCounts, storyShown, summaryShown } from '../../plugins/maister/skills/workflow-engine/scripts/lib/summary-shown.mjs';

// A step's recorded summary in the words a person reads: a story by its name.

test('a story\'s name is its key in words, with or without the prefix, and a bare number is "Story 3"', () => {
  assert.equal(storyTitle('user-story-quiet-night'), 'Quiet night');
  assert.equal(storyTitle('quiet-night'), 'Quiet night');
  assert.equal(storyTitle('user-story-3'), 'Story 3');
  assert.equal(storyTitle('user-story-2-stage-import'), '2 stage import');
});

test('a story line opens with the name; a line that already has a plain name, or no key, is itself', () => {
  const cases = [
    ['user-story-quiet-night: a reader gets no text at night', 'Quiet night: a reader gets no text at night'],
    ['`user-story-quiet-night` (drafted): a reader gets no text', 'Quiet night: a reader gets no text'],
    ['**user-story-quiet-night** — a reader gets no text', 'Quiet night: a reader gets no text'],
    ['**user-story-quiet-night:** a reader gets no text', 'Quiet night: a reader gets no text'],
    ['user-story-quiet-night: replaces user-story-late-run', 'Quiet night: replaces "Late run"'],
    ['Share with a guest: as a member, I share my calendar', 'Share with a guest: as a member, I share my calendar'],
    ['a reader gets no text at night', 'a reader gets no text at night'],
  ];
  for (const [line, shown] of cases) assert.equal(storyShown(line), shown);
});

test('a key in the headline or the summary reads as the name in quotes, a path or a longer word stays, and the record is not touched', () => {
  const entry = {
    headline: 'The spec settles `user-story-quiet-night` and user-story-late-run.',
    summary: 'See spec.html#user-story-quiet-night and docs/user-story-list.md. No user-story-tag-note yet.',
    stories: ['user-story-quiet-night: no text at night'],
    risks: [{ risk: 'user-story-quiet-night is drafted', tag: 'open' }],
  };
  const before = structuredClone(entry);
  const shown = summaryShown(entry);
  assert.equal(shown.headline, 'The spec settles "Quiet night" and "Late run".');
  assert.equal(shown.summary, 'See spec.html#user-story-quiet-night and docs/user-story-list.md. No "Tag note" yet.');
  assert.deepEqual(shown.stories, ['Quiet night: no text at night']);
  assert.deepEqual(shown.risks, before.risks, 'items are matched by their words, so they stay');
  assert.deepEqual(entry, before);
});

const TABLE = rows => ['# Spec', '', '## Core Requirements', '', '| Id | Requirement | Serves | Settled in |', '|---|---|---|---|', ...Array.from({ length: rows }, (_, at) => `| ${at + 1} | Rule ${at + 1} | all | |`), ''].join('\n');

test('a stated total reads as the document\'s count, a number in digits or in words', () => {
  const cases = [
    ['It sends from 9:00, with 7 requirements; the call keeps working.', 'It sends from 9:00, with 9 requirements; the call keeps working.'],
    ['It keeps seven requirements: tags and notes.', 'It keeps nine requirements: tags and notes.'],
    ['The late text quotes the date, in 6 requirements.', 'The late text quotes the date, in 9 requirements.'],
    ['A spec with 7 requirements and 3 stories.', 'A spec with 9 requirements and 3 stories.'],
    ['A spec with 1 requirement', 'A spec with 9 requirements'],
    ['A spec with 9 requirements.', 'A spec with 9 requirements.'],
  ];
  for (const [headline, shown] of cases) assert.equal(summaryShown({ headline }, { requirements: 9 }).headline, shown);
  assert.equal(summaryShown({ headline: 'A spec with 2 requirements.' }, { requirements: 1 }).headline, 'A spec with 1 requirement.');
  assert.equal(summaryShown({ headline: 'A spec with two requirements.' }, { requirements: 14 }).headline, 'A spec with 14 requirements.');
});

test('a number with a qualifier after it, one that is no total, and a text stating two stay as recorded', () => {
  for (const headline of [
    'It ends with 2 requirements nobody had asked for.',
    'The plan covers 7 requirements of the 9.',
    'The spec has 2 requirements left open.',
    'The audit adds 2 requirements.',
    'It changes the wording in 2 requirements.',
    'The spec has 7 requirements, and the export keeps 2 requirements.',
  ]) assert.equal(summaryShown({ headline }, { requirements: 9 }).headline, headline);
  assert.equal(summaryShown({ headline: 'A spec with 7 requirements.' }).headline, 'A spec with 7 requirements.', 'no count read');
});

test('the count is read from the specification a step\'s summary names, with either line ending, and from no other file', t => {
  const root = scratchTree(t, {
    'run/implementation/spec.md': TABLE(9).replaceAll('\n', '\r\n'),
    'run/other/spec.md': '# Spec\n\n## Core Requirements\n\n- a rule in prose\n',
    'spec.md': TABLE(4),
  });
  const doc = { node_summaries: {
    specification: { artifacts: [{ path: 'analysis/requirements.md' }, { path: 'implementation/spec.md', html: 'implementation/spec.html' }] },
    windows: { artifacts: ['implementation\\spec.md'] },
    prose: { artifacts: ['other/spec.md'] },
    missing: { artifacts: ['gone/spec.md'] },
    outside: { artifacts: ['../spec.md'] },
    planning: { artifacts: ['implementation/implementation-plan.md'] },
    bare: null,
  } };
  assert.ok(fs.existsSync(path.join(root, 'run', 'implementation', 'spec.md')));
  assert.deepEqual(requirementCounts(doc, path.join(root, 'run')), { specification: 9, windows: 9 });
});
