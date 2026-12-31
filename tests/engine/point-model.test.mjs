import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CHOICE_WORDS, HARM_WORDS, model, play, rows } from './point-model.mjs';

// The model is held to the rule's own sentences here, over every row of two
// steps and two attempts; the engine is held to the model elsewhere.

const KINDS = [[HARM_WORDS, { choice: false }, ['s', 'v', 'a', 'f', 'k', 'x', 'y', 'w', 'z']], [CHOICE_WORDS, { choice: true }, ['a', 'f', 'k', 'x', 'y', 'w', 'z']]];
const each = check => { for (const sent of [true, false]) for (const [words, kind, closing] of KINDS) for (const row of rows(2, 2, words)) check(row, kind, sent, words, closing); };

test('nothing but a proof or a person closes an open point, and only a person closes a choice', () => each((row, kind, sent, _words, closing) => {
  const before = play(model(kind), row.slice(0, -1), 2, sent);
  const after = play(model(kind), row, 2, sent);
  if (before === 'open' && after !== 'open') assert.ok(closing.includes(row.at(-1)), row.join(''));
  if (before !== 'none') assert.notEqual(after, 'none', row.join(''));
}));

test('a person can close it in any step, and only a step that sends it as open again opens it', () => each((row, kind, sent, words) => {
  for (const step of [0, 1, 2]) {
    const run = model(kind);
    if (play(run, row, 2, sent) === 'none') continue;
    run.say(step, 'f');
    assert.notEqual(run.state(), 'open', row.join(''));
    for (const word of words.filter(word => !['r', 'n', 'c', 'h', 'p', 'q', 'x', 'y', 'z'].includes(word))) run.say(0, word);
    assert.notEqual(run.state(), 'open', row.join(''));
  }
}));

test('new words of an open point close nothing', () => each((row, kind, sent) => {
  const run = model(kind);
  if (play(run, row, 2, sent) !== 'open') return;
  run.say(2, 'n');
  for (const word of ['k', 'o', 'u']) run.say(1, word);
  assert.equal(run.state(), 'open', row.join(''));
}));

test('an acceptance of something else under the name of the point closes nothing, and keeps nothing from being closed', () => each((row, kind, sent) => {
  const [with_, without] = [model(kind), model(kind)];
  const before = play(with_, row, 2, sent);
  play(without, row, 2, sent);
  with_.say(1, 'm');
  assert.equal(with_.state(), before, row.join(''));
  for (const run of [with_, without]) run.say(1, 'k');
  assert.equal(with_.state(), without.state(), row.join(''));
}));

const ROWS = [
  // The words of two steps, sent back or written again, what the point then is.
  ['r---', true, 'open', 'silence after a send-back'],
  ['r-e-', true, 'open', 'an empty list'],
  ['ru', true, 'open', 'settled without a proof'],
  ['rt', true, 'open', 'called a trade-off'],
  ['t-', true, 'open', 'a trade-off nobody was asked about'],
  ['trt-', true, 'open', 'a trade-off repeated after the point was raised and sent back'],
  ['rsrsr-', true, 'open', 'raised again after two settlements'],
  ['r--s--', true, 'settled', 'settled, then two silent steps'],
  ['ra--', true, 'open', 'an acceptance sent back'],
  ['ra--', false, 'accepted', 'an acceptance, the steps written again'],
  ['ra-o', true, 'open', 'the old acceptance after a send-back'],
  ['ran-', false, 'open', 'new words after the acceptance'],
  ['rano', false, 'open', 'the old acceptance after that'],
  ['rana', false, 'accepted', 'a new acceptance after that'],
  ['rnr-', false, 'open', 'new words while it is open'],
  ['rar-', false, 'accepted', 'a finished step that sends its list once more'],
  ['rsrs', false, 'settled', 'two finished steps that send their lists once more'],
  ['rsns', false, 'open', 'an old proof sent once more after new words'],
  ['rz--', false, 'accepted', 'another change on the accepting item, which says how it was left'],
  ['rwr-', false, 'accepted', 'new words on the accepting item, and the point again as it was'],
  ['rw-n', false, 'open', 'new words on the accepting item, and other words later'],
  ['rq-k-q', false, 'open', 'another answer than the one it was settled by'],
  ['rp-k-p', false, 'answered', 'the same answer again'],
  ['rc-a', false, 'open', 'a change said one write before an acceptance that does not hold it'],
  ['rc-f', false, 'accepted', 'the same, asked with the change'],
  ['rh-a', false, 'open', 'a graver harm said before an acceptance that does not hold it'],
  ['rh-f', false, 'accepted', 'the same, asked with the harm'],
  ['rcfc', false, 'open', 'yet another change after they accepted one'],
  ['rf-h', false, 'open', 'a graver harm after the acceptance'],
  ['rnar', false, 'open', 'its first words again, after they accepted the later ones'],
  ['rcp-', false, 'open', 'a change, and another answer in the words alone'],
  ['rsns', true, 'settled', 'the proof given again by a step that ran again'],
];

for (const [words, sent, want, name] of ROWS) {
  test(`${name}: ${want}`, () => assert.equal(play(model(), [...words], 2, sent), want));
}

test('an answer to a choice counts for the words it was asked in, and not after new ones or another change', () => {
  for (const [word, want] of [['-', 'answered'], ['r', 'answered'], ['n', 'open'], ['c', 'open']]) {
    const run = model({ choice: true });
    for (const [step, said] of [[0, 'r'], [1, 'p'], [0, word], [1, 'k']]) run.say(step, said);
    assert.equal(run.state(), want, word);
  }
});
