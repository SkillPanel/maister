import { test } from 'node:test';
import assert from 'node:assert/strict';

import { storyTitle } from '../../plugins/maister/skills/workflow-engine/scripts/lib/page-shape.mjs';
import { storyShown, summaryShown } from '../../plugins/maister/skills/workflow-engine/scripts/lib/summary-shown.mjs';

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
