import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { scratchTree } from '../helpers.mjs';

import { storyTitle } from '../../plugins/maister/skills/workflow-engine/scripts/lib/page-shape.mjs';
import { choicesHeld, chosenAt, specificationFacts, storyShown, summaryShown } from '../../plugins/maister/skills/workflow-engine/scripts/lib/summary-shown.mjs';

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

test('a line that opens with a bare id reads by the name only when the specification has that story', () => {
  const ids = ['renew', 'late-text'];
  const stories = ['renew: a member renews a loan', '`late-text` (drafted): a reader gets a text', 'share: a member shares a list', 'Renew: a member renews a loan'];
  assert.deepEqual(summaryShown({ stories }, { storyIds: ids }).stories,
    ['Renew: a member renews a loan', 'Late text: a reader gets a text', 'share: a member shares a list', 'Renew: a member renews a loan']);
  assert.equal(storyShown(stories[0]), stories[0], 'no specification read');
});

test('the stories of a specification are read with its requirements, whatever its line ends', t => {
  const text = `# Spec\n\n## User Stories\n\n### user-story-renew (drafted, not confirmed)\n\nAs a member, I renew a loan.\n\n### user-story-late-text (confirmed)\n\nAs a reader, I get a text.\n\n${TABLE(2)}`;
  for (const words of [text, text.replaceAll('\n', '\r\n')]) {
    const root = scratchTree(t, { 'run/spec.md': words });
    assert.deepEqual(specificationFacts({ node_summaries: { specification: { artifacts: [{ path: 'spec.md' }] } } }, path.join(root, 'run')),
      { specification: { requirements: 2, storyIds: ['renew', 'late-text'] } });
  }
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
    ['A renewal gives 21 days, with 5 requirements and no change to loans never renewed.', 'A renewal gives 21 days, with 9 requirements and no change to loans never renewed.'],
    ['The spec adds one call, in four requirements and no other change.', 'The spec adds one call, in nine requirements and no other change.'],
    ['With 5 requirements and no breaking change', 'With 9 requirements and no breaking change'],
    ['Held ones wait, and the guide says so; 6 requirements with tests.', 'Held ones wait, and the guide says so; 9 requirements with tests.'],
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
    'The code is there; 3 requirements with tests, 2 without.',
    'The code is there; 3 requirements with tests and 2 by hand.',
    'The code has 3 requirements with tests.',
    'It ends with 2 requirements and no tests.',
    'It ends with 2 requirements and no change to the other 5.',
    'It ends with 2 requirements and no change to the rest.',
    'It ends with 2 requirements and no change to the first 4.',
    'It ends with 2 requirements and no change. The other 7 have none.',
    'The code is there; 2 requirements with tests. The other 7 have none.',
    'The code is there; 2 requirements with tests. Seven have none.',
    'It ends with 2 requirements and no word on the wire change.',
    'The audit adds one rule; 2 requirements and no change.',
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
  assert.deepEqual(specificationFacts(doc, path.join(root, 'run')), { specification: { requirements: 9 }, windows: { requirements: 9 } });
});

const choice = (question, answer, more = {}) => ({ node: 'research', question, state: answer === undefined ? 'unanswered' : 'answered', answer, ...more });
const PROPOSED = {
  headline: 'Proposed: text about each late book at most three times. This is judgement.',
  summary: 'Proposal: at most three texts, e.g. seven days apart, then stop. Confidence is low. The project sets no limit.',
};

test('while nobody has answered, or a choice was gone past, a proposal stands as recorded', () => {
  assert.equal(chosenAt([choice('How often?')], 'research'), null);
  assert.equal(chosenAt([choice('How often?', undefined, { state: 'left-open' })], 'research'), null);
  assert.equal(chosenAt([choice('How often?', 'Once', { node: 'design' })], 'research'), null, 'another step\'s choice');
  assert.deepEqual(summaryShown(PROPOSED, { chosen: null }), PROPOSED);
});

test('once a choice is answered the headline says what was chosen and the proposal leaves the summary', () => {
  const chosen = chosenAt([choice('How often', '3 texts, 7 days apart'), choice('For each book?', 'Yes.'), choice('And then?')], 'research');
  assert.equal(chosen, 'Chosen: How often? 3 texts, 7 days apart. For each book? Yes.');
  const shown = summaryShown(PROPOSED, { chosen });
  assert.deepEqual(shown, { headline: chosen, summary: 'Confidence is low. The project sets no limit.' });
  for (const headline of ['The recommendation is one text.', 'Suggested: one text.', 'recommended: one text']) {
    assert.equal(summaryShown({ headline, summary: 'One.' }, { chosen }).headline, chosen);
  }
  const found = { headline: 'No latest hour is set: every proposal was refused.', summary: 'Two proposals differ.\nNeither is built.' };
  assert.deepEqual(summaryShown(found, { chosen }), found, 'a finding stands');
});

test('a summary that is only a proposal, with a headline or without, reads as what was chosen and never as nothing', () => {
  const chosen = 'Chosen: How often? Once.';
  for (const entry of [{ headline: 'Proposed: twice.', summary: 'Proposed: twice.' }, { headline: null, summary: 'Proposed: twice.' }]) {
    assert.deepEqual(summaryShown(entry, { chosen }), { headline: chosen, summary: chosen });
  }
  assert.equal(summaryShown({ headline: null, summary: 'Proposed: twice. No source was read.' }, { chosen }).headline, chosen);
});

test('many choices show as many whole pairs as a headline holds, then a count, and one long pair is cut at a word', () => {
  const many = Array.from({ length: 6 }, (_, at) => choice(`What happens at step ${at + 1} of the reminder?`, `The way called number ${at + 1}`));
  const said = chosenAt(many, 'research');
  assert.ok(said.length <= 220, `${said.length}`);
  assert.match(said, /^Chosen: What happens at step 1 of the reminder\? The way called number 1\. .* And [2-5] more choices\.$/);
  const long = chosenAt([choice('How often?', 'word '.repeat(80))], 'research');
  assert.ok(long.length <= 220 && /word…$/.test(long), long);
  const longFirst = chosenAt([choice('How often?', 'word '.repeat(80)), choice('For whom?', 'All')], 'research');
  assert.ok(longFirst.length <= 220 && /word… And 1 more choice\.$/.test(longFirst), longFirst);
});

const LATE = 'Until when in the evening may a late text go out?';
const MISSED = 'What happens to a late text that misses the latest time?';
const TWO = [choice(LATE, 'until 21:00'), choice(MISSED, 'It is dropped')];
/** `text` as the summary of `research`, whose choices are `choices`, and as its headline, with other risks beside them. */
const shownFor = (text, choices, risks = []) => {
  const all = choices.map(each => ({ nodes: [each.node], ...each }));
  const recorded = { headline: text, summary: text, risks };
  const before = structuredClone(recorded);
  const shown = summaryShown(recorded, { chosen: chosenAt(all, 'research'), held: choicesHeld({ node_summaries: { research: recorded } }, all, 'research') });
  assert.deepEqual(recorded, before, 'the record stays as written');
  return shown;
};

test('once every choice is answered, the clause that calls them open goes and the rest of its sentence stays', () => {
  const cases = [
    ['The code sends every text at once, and the notes end with nothing decided, so both points are still to be chosen. Two readers complained.',
      'The code sends every text at once, and the notes end with nothing decided. Two readers complained.'],
    ['The texts go out at any hour; two choices about when they go are still open.', 'The texts go out at any hour.'],
    ['No hour is set, but the two questions remain unanswered. Confidence is high.', 'No hour is set. Confidence is high.'],
    ['Both points are still open. No hour is set.', 'No hour is set.'],
    ['No hour is set; until when in the evening a late text may go out is still your choice.', 'No hour is set.'],
  ];
  for (const [text, left] of cases) {
    const shown = shownFor(text, TWO);
    assert.equal(shown.summary, left);
    assert.equal(shown.headline, left);
  }
  assert.equal(shownFor('No hour is set; the choice is yours to decide.', TWO.slice(0, 1)).summary, 'No hour is set.');
});

test('a headline that only calls the choices open says what was chosen', () => {
  const chosen = `Chosen: ${LATE} until 21:00. ${MISSED} It is dropped.`;
  assert.deepEqual(shownFor('Both points are still to be chosen.', TWO), { headline: chosen, summary: chosen, risks: [] });
});

test('a step that holds a choice another step raised no longer calls it open either, and keeps its own proposals', () => {
  const held = TWO.map(each => ({ ...each, node: 'questions', nodes: ['questions', 'research'] }));
  assert.equal(shownFor('Proposed: one text. No hour is set, so both points are still open.', held).summary, 'Proposed: one text. No hour is set.');
});

test('a sentence that says more, speaks of something else, or is still true stays as recorded', () => {
  const open = [choice(LATE, 'until 21:00'), choice(MISSED)];
  const points = Array.from({ length: 2 }, (_, at) => ({ risk: `Unknown ${at}`, tag: 'open' }));
  for (const [why, text, choices, risks] of [
    ['one is unanswered', 'No hour is set, so both points are still to be chosen.', open],
    ['the unanswered one by its question', 'No hour is set; what happens to a late text that misses the latest time is still open.', open],
    ['another count', 'No hour is set, so three points are still open.', TWO],
    ['details of an answer', 'Two details of that are still open: the hour and the words.', TWO],
    ['news after it', 'Both points are still open because the notes end there.', TWO],
    ['no choice of the step', 'Where the list is kept overnight is still open.', TWO],
    ['a condition', 'Until the notes are found, both points are still open.', TWO],
    ['what was so then', 'In October both points were still open.', TWO],
    ['questions about something that is no choice', 'No hour is set. Two questions about the phone company are still open.', TWO],
    ['points about something', 'No hour is set, so two points about the wording are still open.', TWO],
    ['the two points may be its open risks', 'No hour is set, so both points are still open.', TWO, points],
  ]) assert.equal(shownFor(text, choices, risks).summary, text, why);
});
