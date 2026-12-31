/**
 * What becomes of one point marked as able to harm somebody, or left as a
 * person's choice, as the rule for the person says it. It imports nothing of
 * the engine: the engine is measured against it (`point-record.test.mjs`).
 *
 * The rule: such a point stays open until it is settled with a proof, or a
 * person accepts it or answers it. Silence, an empty list, a word that names no
 * proof, a step sent back or another step's opinion does not close it. A person
 * can close it in any step, whoever raised it. A choice is closed by a person
 * alone, and any other answer they give later takes their acceptance back.
 *
 * New words under the point's name change nothing while it is open: an answer
 * given before still counts. Sent of a closed point they open it again, since
 * nothing can tell a rewording from something worse. Listed again in the same
 * words, with the same change, a point a person accepted or answered stays
 * closed; one settled with a proof opens, since a step says it is still there.
 *
 * Sent open with another change in the very write that records an acceptance,
 * the point stays open: the person answered for the change they were shown.
 *
 * One word of one step on the point:
 *
 *   -  says nothing of it              s  settles it, with a proof
 *   e  sends an empty list             u  calls it settled, without a proof
 *   r  raises it, always alike         t  calls it a trade-off, nobody asked
 *   n  sends it in new words           a  a person accepts it, a new answer
 *   c  sends it with another change    o  sends the step's old acceptance again
 *      or a graver harm                p  a person answers it otherwise
 *   x  is c, with a new acceptance     k  settles it by that step's answer
 *   y  is r, with a new acceptance
 */
export const HARM_WORDS = ['-', 'e', 'r', 'n', 'c', 's', 'u', 't', 'a', 'o', 'p', 'x', 'y'];
export const CHOICE_WORDS = ['-', 'r', 'n', 'c', 's', 'a', 'p', 'k', 'x', 'y'];

/** A run of the model: `say(step, word)`, `sendBack()`, and `state()`, one of `none`, `open`, `settled`, `accepted`, `answered`. */
export function model({ choice = false } = {}) {
  let point = null;
  let versions = 0;
  // How often a person answered in each step: settling the point by a newer answer is a new thing to say.
  const given = new Map();
  // What each step said last, forgotten when it is sent back: it then speaks anew.
  let said = new Map();
  // The steps where a person answered before the point was first listed there: a step may record the answer first. One given in another step, or to a point listed there as something else, was about less.
  let early = new Set();
  const listed = new Set();

  /** Open again, or for the first time: whatever closed it before, or answered it, is over. */
  const raise = (change, words, first = null) => {
    point = { change, words: new Set([words]), settled: false, answered: false, accepted: new Set(), answers: new Set() };
    if (early.has(first) && !listed.has(first)) point.answers.add(first);
  };
  const isOpen = () => point !== null && !point.settled && !point.answered && point.accepted.size === 0;

  return {
    say(step, word) {
      if (word === '-') return;
      const list = { x: 'c', y: 'r' }[word] ?? word;
      const saying = ['n', 'c'].includes(list) ? `${list} ${++versions}` : word === 'k' ? `k ${given.get(step) ?? 0}` : list;
      // The same thing sent once more by a step that has not run again says nothing. An answer is always a new one.
      const repeated = said.get(step) === saying;
      // An answer is recorded beside the step's list, and takes nothing off it.
      if (word !== 'p') said.set(step, saying);
      if (repeated && !['a', 'p', 'x', 'y'].includes(word)) return;
      const first = point === null ? step : null;
      if (first !== null && word === 'p') early.add(step);
      let worse = false;
      if (['r', 'n', 'c'].includes(list) && !repeated) {
        // New words say nothing of the change; one that is said and is not the one known makes it another matter.
        const [change, words] = list === 'n' ? [null, saying] : [list === 'r' ? 'the change' : saying, 'first'];
        worse = point !== null && change !== null && point.change !== null && change !== point.change;
        const closedByPerson = point !== null && !point.settled && !isOpen();
        const nothingNew = closedByPerson && point.words.has(words) && (change === null || change === point.change);
        if (nothingNew) worse = false;
        else if (!isOpen() || worse) raise(change, words, first);
        else {
          point.change ??= change;
          point.words.add(words);
        }
      }
      // A harm the run leaves in place without asking is open from its first word.
      if (word === 't' && point === null) raise(null, 'first', first);
      if (word === 's' && point !== null && !choice) point.settled = true;
      // A harm accepted at its first word was open and is closed; a choice accepted then was never listed as open.
      if (word === 'a' && point === null && !choice) raise(null, 'first', first);
      if (word === 'a' && isOpen()) point.words.add('first');
      if (['a', 'x', 'y'].includes(word) && !worse) point?.accepted.add(step);
      if (word === 'p') {
        given.set(step, (given.get(step) ?? 0) + 1);
        point?.answers.add(step);
        // The person's latest word stands: another answer takes an acceptance back.
        point?.accepted.clear();
      }
      if (word === 'k' && point?.answers.has(step)) {
        point.answered = true;
        point.words.add('first');
      }
      if (word === 'e') listed.delete(step);
      else if (word !== 'p') listed.add(step);
      // `o`: the person did not answer again, so nothing they said is newer than it was.
    },
    /** Every step runs again: what a person accepted there is to be asked again. */
    sendBack() {
      said = new Map();
      early = new Set();
      point?.accepted.clear();
    },
    state: () => (point === null ? 'none' : point.settled ? 'settled' : point.answered ? 'answered' : point.accepted.size > 0 ? 'accepted' : 'open'),
  };
}

/**
 * Every row of `attempts` attempts by `steps` steps, each as the list of its
 * words; `o` only where that step has an earlier acceptance to send again.
 */
export function* rows(steps, attempts, words = HARM_WORDS, row = []) {
  if (row.length === steps * attempts) { yield row; return; }
  for (const word of words) {
    if (word === 'o' && !hasAccepted(row, steps)) continue;
    yield* rows(steps, attempts, words, [...row, word]);
  }
}

/** Whether the step that speaks next in `row` accepted the point in an earlier attempt. */
export const hasAccepted = (row, steps) => row.some((word, at) => ['a', 'x', 'y'].includes(word) && at % steps === row.length % steps);

/** Plays `row` on `run`, a model or whatever answers to the same three calls; `sent` when each attempt begins with a send-back. */
export function play(run, row, steps, sent) {
  row.forEach((word, at) => {
    if (sent && at > 0 && at % steps === 0) run.sendBack();
    run.say(at % steps, word);
  });
  return run.state();
}
