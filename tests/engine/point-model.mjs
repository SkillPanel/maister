/**
 * What becomes of one point marked as able to harm somebody, or left as a
 * person's choice, as the rule for the person says it. It imports nothing of
 * the engine: the engine is measured against it (`point-record.test.mjs`).
 *
 * The rule: such a point stays open until it is settled with a proof, or a
 * person accepts it or answers it. Silence, an empty list, a word that names no
 * proof, a step sent back or another step's opinion does not close it. A person
 * can close it in any step, whoever raised it. A choice is closed by a person
 * alone, and an option they take later takes their acceptance back.
 *
 * New words under the point's name change nothing while it is open: an answer
 * given before still counts. Sent of a closed point they open it again, since
 * nothing can tell a rewording from something worse.
 *
 * One word of one step on the point:
 *
 *   -  says nothing of it              s  settles it, with a proof
 *   e  sends an empty list             u  calls it settled, without a proof
 *   r  raises it, always alike         t  calls it a trade-off, nobody asked
 *   n  sends it in new words           a  a person accepts it, a new answer
 *   c  sends it with another change    o  sends the step's old acceptance again
 *      or a graver harm                p  a person answers it with an option
 *                                      k  settles it by that step's answer
 */
export const HARM_WORDS = ['-', 'e', 'r', 'n', 'c', 's', 'u', 't', 'a', 'o'];
export const CHOICE_WORDS = ['-', 'r', 'n', 'c', 's', 'a', 'p', 'k'];

/** A run of the model: `say(step, word)`, `sendBack()`, and `state()`, one of `none`, `open`, `settled`, `accepted`, `answered`. */
export function model({ choice = false } = {}) {
  let point = null;
  let versions = 0;
  // How often a person answered in each step: settling the point by a newer answer is a new thing to say.
  const given = new Map();
  // What each step said last, forgotten when it is sent back: it then speaks anew.
  let said = new Map();
  // What a person answered in a step before the point was first raised there: a step may record the answer first. One given in another step was about something else.
  let early = new Map();

  /** Open again, or for the first time: whatever closed it before, or answered it, is over. */
  const raise = (change, first = null) => {
    point = { change, settled: false, answered: false, accepted: new Set(), answers: new Set() };
    if (early.get(first)?.has('a')) point.accepted.add(first);
    if (early.get(first)?.has('p')) point.answers.add(first);
  };
  const isOpen = () => point !== null && !point.settled && !point.answered && point.accepted.size === 0;

  return {
    say(step, word) {
      if (word === '-') return;
      const saying = ['n', 'c'].includes(word) ? `${word} ${++versions}` : word === 'k' ? `k ${given.get(step) ?? 0}` : word;
      // The same thing sent once more by a step that has not run again says nothing. An answer is always a new one.
      const repeated = said.get(step) === saying && !['a', 'p'].includes(word);
      // An answer is recorded beside the step's list, and takes nothing off it.
      if (word !== 'p') said.set(step, saying);
      if (repeated) return;
      const first = point === null ? step : null;
      if (first !== null && ['a', 'p'].includes(word)) early.set(step, new Set([...(early.get(step) ?? []), word]));
      if (['r', 'n', 'c'].includes(word)) {
        // New words say nothing of the change; one that is said and is not the one known makes it another matter.
        const change = word === 'n' ? null : word === 'r' ? 'the change' : saying;
        if (!isOpen() || (change !== null && point.change !== null && change !== point.change)) raise(change, first);
        else point.change ??= change;
      }
      // A harm the run leaves in place without asking is open from its first word.
      if (word === 't' && point === null) raise(null, first);
      if (word === 's' && point !== null && !choice) point.settled = true;
      // A harm accepted at its first word was open and is closed; a choice accepted then was never listed as open.
      if (word === 'a' && point === null && !choice) raise(null, first);
      if (word === 'a') point?.accepted.add(step);
      if (word === 'p') {
        given.set(step, (given.get(step) ?? 0) + 1);
        point?.answers.add(step);
        // The person's latest word stands: another option takes an acceptance back.
        point?.accepted.clear();
        early.get(step)?.delete('a');
      }
      if (word === 'k' && point?.answers.has(step)) point.answered = true;
      // `o`: the person did not answer again, so nothing they said is newer than it was.
    },
    /** Every step runs again: what a person accepted there is to be asked again. */
    sendBack() {
      said = new Map();
      early = new Map();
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
export const hasAccepted = (row, steps) => row.some((word, at) => word === 'a' && at % steps === row.length % steps);

/** Plays `row` on `run`, a model or whatever answers to the same three calls; `sent` when each attempt begins with a send-back. */
export function play(run, row, steps, sent) {
  row.forEach((word, at) => {
    if (sent && at > 0 && at % steps === 0) run.sendBack();
    run.say(at % steps, word);
  });
  return run.state();
}
