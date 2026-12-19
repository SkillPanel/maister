import { test } from 'node:test';
import assert from 'node:assert/strict';

import { readDocument } from '../../plugins/maister/skills/workflow-engine/scripts/lib/document-opening.mjs';

// The pure reader of a document's opening and open items.

const CHOICE = 'Your choice: Can a lent book join the queue? → Yes — it waits | No';

test('the first sentence: with a title, without one, from a list item and over two lines', () => {
  const sentence = 'A lent book can be marked as back, and is then yours again.';
  assert.equal(readDocument(`# Spec\n\n## TL;DR\n${sentence} More follows.\n\n## Other\nx`).first, sentence);
  assert.equal(readDocument(`## TL;DR\n${sentence} More.`).first, sentence);
  assert.equal(readDocument(`## TL;DR\n- ${sentence} More.\n- Second.`).first, sentence);
  assert.equal(readDocument('## TL;DR\nA lent book can be\nmarked as back. Then more.\n').first, 'A lent book can be marked as back.');
  assert.equal(readDocument('## TL;DR\r\n> Quoted, e.g. a note 3.5 long. Next.\r\n').first, 'Quoted, e.g. a note 3.5 long.');
  assert.equal(readDocument('## Intro\nx\n\n```\n## TL;DR\nNot it.\n```\n').tldr, null);
  assert.equal(readDocument('# Only a title\n').first, null);
});

test('the left-out line is kept apart and is never the first sentence', () => {
  const read = readDocument('## TL;DR\nLeft out: screens.\n\nYou get a queue.\nLeft out: the old list.\n');
  assert.equal(read.first, 'You get a queue.');
  assert.equal(read.leftOut, 'screens.');
  const only = readDocument('## TL;DR\nLeft out: everything.\n');
  assert.equal(only.first, null);
  assert.equal(only.leftOut, 'everything.');
});

test('open items: a marked choice, a malformed one and the rest are told apart', () => {
  const read = readDocument(`## TL;DR\nYou get it.\n\n## Open Questions / Risks\n- ${CHOICE}\n- Your choice: Keep it? → Yes\n- open: Your choice: Which? → A | B\n- A plain risk. → fix it\n\n## Next\n- Your choice: Ignored? → A | B\n`);
  assert.deepEqual(read.choices.map(each => [each.question, each.tag, each.ways.length]),
    [['Can a lent book join the queue?', 'open', 2], ['Which?', 'open', 2]]);
  assert.match(read.choices[0].choice, /^choice-can-a-lent-book-join-the-/);
  assert.deepEqual(read.malformed.map(each => each.reason), ['names fewer than two ways']);
  assert.deepEqual(read.items.map(each => each.first), ['A plain risk.']);
});
