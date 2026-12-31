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
 * New words under the point's name leave it open, and an answer covers only the
 * words its question held: one given in other words closes the point no more.
 * Sent of a closed point they open it again, since
 * nothing can tell a rewording from something worse. Listed again in the same
 * words, with the same change, a point a person accepted or answered stays
 * closed; one settled with a proof opens, since a step says it is still there.
 *
 * Sent open with another change, or with its first one, or in words the question
 * did not hold, in the very write that records an acceptance, the point stays open: the person answered for the change they were shown. So
 * it does when the accepting item itself says another change. New words on that
 * item are not accepted: they open the point when a step says them later.
 *
 * A point nobody has marked yet is on no record, and `none` here. A step that
 * settles it by its own answer, after another step got another answer to the
 * same question, leaves it open: the person's latest answer is another one. The
 * times of the answers alone tell which came later, so two of one moment count
 * as in no order (`spaced`).
 *
 * One word of one step on the point:
 *
 *   -  says nothing of it              s  settles it, with a proof
 *   e  sends an empty list             u  calls it settled, without a proof
 *   r  raises it, always alike         t  calls it a trade-off, nobody asked
 *   n  sends it in new words           a  a person accepts it, a new answer
 *   c  sends it with another change    w  is a, its item in new words
 *      or a graver harm                z  is a, its item with another change
 *   x  is c, with a new acceptance     o  sends the step's old acceptance again
 *   y  is r, with a new acceptance     p  a person answers it otherwise
 *   k  settles it by that step's       q  is p, with another answer each time
 *      latest answer that is none
 *      of accepting
 */
export const HARM_WORDS = ['-', 'e', 'r', 'n', 'c', 's', 'u', 't', 'a', 'o', 'p', 'x', 'y', 'w', 'z', 'q', 'k'];
export const CHOICE_WORDS = ['-', 'r', 'n', 'c', 's', 'a', 'p', 'k', 'x', 'y', 'w', 'z', 'q'];

/** A run of the model: `say(step, word)`, `found()`, `sendBack()`, and `state()`, one of `none`, `open`, `settled`, `accepted`, `answered`; `plain()` says of a point nobody has marked whether the run lists it as `open`, and whether a step's own list still does (`listed`). `spaced` when each word is said at a time of its own. */
export function model({ choice = false, spaced = false } = {}) {
  let point = null;
  // The other answers in the order they were given, and the steps whose settling of an unmarked point one of them overtook.
  const others = [];
  const overtaken = new Set();
  let plainOpen = false;
  let versions = 0;
  // What a person last answered in each step otherwise than by accepting, and how often: settling the point by a newer answer is a new thing to say.
  const given = new Map();
  // What each step said last, forgotten when it is sent back: it then speaks anew.
  let said = new Map();
  // What a person answered in a step before the point was first listed there: a step may record the answer first. One given in another step, or to a point listed there as something else, was about less.
  let early = new Map();
  const listed = new Set();
  // The words a question asked before this write held: the point's as it stood, and of a settled one those of its proof. `before` keeps them once the check has said its own.
  let before = null;
  const wordsNow = () => (point === null || point.settled ? 'first' : point.now);

  /** Open again, or for the first time: whatever closed it before, or answered it, is over. `last` is the latest answer since, `answered` the one that settled it. */
  const raise = (change, words, first = null) => {
    point = { change, now: words, words: new Set([words]), settled: false, answered: null, accepted: new Set(), answers: new Set(), last: null };
    if (words === 'first' && early.has(first) && !listed.has(first)) {
      point.answers.add(first);
      point.last = early.get(first);
    }
  };
  const isOpen = () => point !== null && !point.settled && point.answered === null && point.accepted.size === 0;

  return {
    /** The check's verdict finds the point: said before what its step says, once. */
    found() {
      before = wordsNow();
      if (point === null || point.settled) raise(null, 'first');
      else if (isOpen()) point.now = 'first';
    },
    say(step, word) {
      const asked = before ?? wordsNow();
      before = null;
      if (word === '-') return;
      const accepts = ['a', 'x', 'y', 'w', 'z'].includes(word);
      const answers = ['p', 'q'].includes(word);
      const list = { x: 'c', y: 'r', q: 'p' }[word] ?? word;
      const saying = ['n', 'c', 'w', 'z'].includes(list) ? `${list} ${++versions}` : word === 'k' ? `k ${given.get(step)?.count ?? 0}` : list;
      // The same thing sent once more by a step that has not run again says nothing. An answer is always a new one.
      const repeated = said.get(step) === saying;
      // An answer is recorded beside the step's list, and takes nothing off it.
      if (!answers) said.set(step, saying);
      if (repeated && !accepts && !answers) return;
      const text = word === 'q' ? `other ${++versions}` : 'fix';
      if (point === null && ['k', 's', 'u'].includes(word) && (word !== 'k' || given.has(step))) {
        plainOpen = word === 'k' && spaced && others.slice(others.findLastIndex(each => each.step === step) + 1).some(each => each.text !== given.get(step).text);
        overtaken[plainOpen ? 'add' : 'delete'](step);
      }
      const first = point === null ? step : null;
      if (first !== null && answers) early.set(step, text);
      let worse = false;
      if (['r', 'n', 'c'].includes(list) && !repeated) {
        // New words say nothing of the change; one that is said and is not the one known makes it another matter.
        const [change, words] = list === 'n' ? [null, saying] : [list === 'r' ? 'the change' : saying, 'first'];
        worse = point !== null && ((change !== null && change !== point.change && (point.change !== null || accepts)) || (accepts && !point.words.has(words) && words !== asked));
        const closedByPerson = point !== null && !point.settled && !isOpen();
        const nothingNew = closedByPerson && point.words.has(words) && (change === null || change === point.change);
        if (nothingNew) worse = false;
        else if (!isOpen() || worse) raise(change, words, first);
        else {
          point.change ??= change;
          point.words.add(words);
          point.now = words;
        }
      }
      // A harm the run leaves in place without asking is open from its first word.
      if (word === 't' && point === null) raise(null, 'first', first);
      if (word === 's' && point !== null && !choice && point.answered === null) point.settled = true;
      // A harm accepted at its first word was open and is closed; a choice accepted then was never listed as open.
      if (['a', 'w', 'z'].includes(word) && point === null && !choice) raise(word === 'z' ? saying : null, 'first', first);
      // The person did not read what the accepting item alone says.
      else if (word === 'z' && point !== null && point.change !== null) {
        worse = true;
        raise(saying, 'first');
      }
      if (accepts && !worse && point !== null) {
        if (asked === point.now) {
          point.accepted.add(step);
          point.answered = null;
        }
        point.last = 'accept';
      }
      if (answers) {
        others.push({ step, text });
        given.set(step, { text, asked, count: (given.get(step)?.count ?? 0) + 1 });
        if (point !== null) {
          point.answers.add(step);
          point.last = text;
          // The person's latest word stands: another answer takes back an acceptance, and the answer that settled it.
          point.accepted.clear();
          if (point.answered !== text) point.answered = null;
        }
      }
      if (word === 'k' && point?.answers.has(step) && !point.settled && point.last === given.get(step).text && given.get(step).asked === point.now) point.answered = point.last;
      if (word === 'e') listed.delete(step);
      else if (!answers) listed.add(step);
    // `o`: the person did not answer again, so nothing they said is newer than it was.
    },
    /** Every step runs again: what a person accepted there is to be asked again. */
    sendBack() {
      said = new Map();
      early = new Map();
      point?.accepted.clear();
    },
    plain: () => ({ open: plainOpen, listed: overtaken.size > 0 }),
    state: () => (point === null ? 'none' : point.settled ? 'settled' : point.answered !== null ? 'answered' : point.accepted.size > 0 ? 'accepted' : 'open'),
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
export const hasAccepted = (row, steps) => row.some((word, at) => ['a', 'x', 'y', 'w', 'z'].includes(word) && at % steps === row.length % steps);

/** Plays `row` on `run`, a model or whatever answers to the same three calls; `sent` when each attempt begins with a send-back. */
export function play(run, row, steps, sent) {
  row.forEach((word, at) => {
    if (sent && at > 0 && at % steps === 0) run.sendBack();
    run.say(at % steps, word);
  });
  return run.state();
}
