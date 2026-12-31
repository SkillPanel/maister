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
 * A person closes it only through what their question held: the words the point
 * has now, and every change and any graver harm said since it was first raised
 * or since a person last read it, at a
 * checkpoint that lists it or where they closed it. A question that holds none of its words is about
 * something else, whatever name it is asked under. In which write each of these
 * was said makes no difference.
 *
 * What the item that sends it as accepted says of a change is how it was left, and
 * no news while a person's acceptance stands: nobody has to be asked about it. Said
 * as open, or where no acceptance counts, it is news.
 *
 * What their question held or they knew by then is no news later: said again,
 * it leaves the point closed. Anything else opens it. A point settled with a
 * proof opens when a step says it is still there.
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
 *   e  sends an empty list             v  is s, its proof in new words
 *   r  raises it, always alike         u  calls it settled, without a proof
 *   n  sends it in new words           t  calls it a trade-off, nobody asked
 *   c  sends it with another change    a  a person accepts it, asked in its words
 *   h  sends it with a graver harm     f  is a, asked in all that is to be read
 *   x  is c, with a new acceptance     m  a person accepts something else, under
 *   y  is r, with a new acceptance        the name of the point
 *   k  settles it by that step's       w  is a, its item in new words
 *      latest answer that is none      z  is a, its item with another change
 *      of accepting                    o  sends the step's old acceptance again
 *   p  a person answers it otherwise   q  is p, with another answer each time
 *   b  is z, but the person accepted   d  is c and a in one list, two items
 *      something else
 */
export const HARM_WORDS = ['-', 'e', 'r', 'n', 'c', 'h', 's', 'v', 'u', 't', 'a', 'f', 'm', 'o', 'p', 'x', 'y', 'w', 'z', 'q', 'k'];
export const CHOICE_WORDS = ['-', 'r', 'n', 'c', 'h', 's', 'v', 'a', 'f', 'm', 'p', 'k', 'x', 'y', 'w', 'z', 'q'];
/** The words the random rows draw beside those of the searches. */
export const LISTED_WORDS = ['b', 'd'];
/** The words that bring a new acceptance of the point. */
export const ACCEPTING = ['a', 'f', 'x', 'y', 'w', 'z', 'd'];

/** A run of the model: `say(step, word)`, `found()`, `seen()`, `sendBack()`, and `state()`, one of `none`, `open`, `settled`, `accepted`, `answered`; `plain()` says of a point nobody has marked whether the run lists it as `open`, and whether a step's own list still does (`listed`). `spaced` when each word is said at a time of its own. */
export function model({ choice = false, spaced = false } = {}) {
  // `said` holds each change and harm in the order said, `read` how many of them the person knew when they last closed the point, `since` the first answer that counts, beside those of `early`, `proof` the words that settled it.
  let point = null;
  let versions = 0;
  // Every answer: its step and attempt, `text`, null for an acceptance, `held` what its question held, null where that is another matter, and `read` as it stood.
  const answers = [];
  let attempt = 1;
  // What each step said last, forgotten when it is sent back: it then speaks anew.
  let last = new Map();
  const listed = new Set();
  // The words a question asked before this write held, once the check has said its own.
  let before = null;
  // The steps whose settling of an unmarked point a later answer overtook.
  const overtaken = new Set();
  let plainOpen = false;

  const wordsNow = () => (point === null ? 'first' : point.closed === 'settled' ? point.proof : point.words);
  const changesIn = said => said.map(each => each.change).filter(change => change !== null);
  const isGraver = said => said.some(each => each.graver);
  /** What was said of the point after the first `read` things and was not known by then. */
  const news = (read, said = point.said) => {
    const [known, rest] = [said.slice(0, read), said.slice(read)];
    return { changes: changesIn(rest).filter(change => !changesIn(known).includes(change)), graver: isGraver(rest) && !isGraver(known) };
  };
  /** Whether the question of `answer` held the point as it stands, and `more`, what is about to be said of it. */
  const covers = ({ held, read }, more = null) => {
    if (held === null || held.words !== (more?.words ?? point.words)) return false;
    const { changes, graver } = news(read, more === null ? point.said : [...point.said, more]);
    return changes.every(change => held.changes.includes(change)) && (!graver || held.graver);
  };
  // An acceptance of something else is no answer to the point.
  const counting = () => [...point.early, ...answers.slice(point.since)].filter(each => each.text !== null || each.held !== null);
  const accepting = () => {
    const given = counting();
    return given.slice(given.findLastIndex(each => each.text !== null) + 1).find(each => each.attempt === attempt && covers(each));
  };
  const close = (as, by) => { point.closed = as; if (by) [point.by, point.read] = [by, point.said.length]; };
  const reopen = () => { const other = accepting(); if (other) close('accepted', other); else point.closed = null; };
  const raise = (more, early = []) => {
    if (point === null) point = { said: [more], read: 1 };
    else point.said.push(more);
    Object.assign(point, { words: more.words, since: answers.length, early, closed: null });
  };
  const hear = more => {
    if (point === null || point.closed === 'settled') raise(more);
    else if (point.closed === null) { point.said.push(more); point.words = more.words; }
    else if (!covers(point.by, more)) raise(more);
  };

  return {
    /** The check's verdict finds the point: said before what its step says, once. */
    found() {
      before = wordsNow();
      if (point === null || point.closed === 'settled' || point.closed === null) hear({ change: null, graver: false, words: 'first' });
    },
    say(step, word) {
      const asked = before ?? wordsNow();
      before = null;
      if (word === '-') return;
      const [accepts, otherwise] = [ACCEPTING.includes(word), ['p', 'q'].includes(word)];
      const given = answers.findLast(each => each.step === step && each.text !== null);
      const list = { x: 'c', y: 'r', f: 'a', q: 'p', b: 'z', d: 'c' }[word] ?? word;
      const saying = ['n', 'c', 'v', 'w', 'z'].includes(list) ? `${list} ${++versions}` : word === 'k' ? `k ${answers.indexOf(given)}` : list;
      // The same thing sent once more by a step that has not run again says nothing.
      const repeated = last.get(step) === saying;
      // An answer is recorded beside the step's list, and takes nothing off it.
      const alone = otherwise || word === 'm';
      if (!alone) last.set(step, saying);
      if (repeated && !accepts) return;
      if (point === null && ['k', 's', 'v', 'u'].includes(word) && (word !== 'k' || given)) {
        plainOpen = word === 'k' && spaced && answers.slice(answers.indexOf(given) + 1).some(each => each.text !== null && each.text !== given.text);
        overtaken[plainOpen ? 'add' : 'delete'](step);
      }
      // What the step's item says of the point, before the answer beside it counts.
      const change = { r: 'the change', c: saying }[list] ?? null;
      const more = { change, graver: word === 'h', words: list === 'n' ? saying : 'first' };
      const was = point;
      // An answer its step recorded before it first listed the point was about it too.
      const early = () => (listed.has(step) ? [] : answers.filter(each => each.step === step && each.attempt === attempt));
      if (!repeated && ['r', 'n', 'c', 'h'].includes(list)) {
        // Accepted in the same list, it was accepted without what the open item adds.
        if (was === null) raise(word === 'd' ? { ...more, change: null } : more, early());
        if (was !== null || word === 'd') hear(more);
      // A harm the run leaves in place, or accepts at its first word, is open from there. A choice accepted then was never listed as open.
      } else if (was === null && (word === 't' || (['a', 'w', 'z'].includes(list) && !choice))) raise(more, early());

      if (accepts || alone || word === 'b') {
        // The full question is the one the engine tells the session to ask.
        const full = word === 'f' && was !== null ? news(point.read) : { changes: [], graver: false };
        answers.push({ step, attempt, text: word === 'q' ? `other ${++versions}` : word === 'p' ? 'fix' : null, held: ['m', 'b'].includes(word) ? null : { words: asked, ...full }, read: point?.read ?? 1 });
      }
      if (point !== null) {
        const latest = counting().at(-1);
        if (point.closed === 'accepted' && accepting() === undefined) reopen();
        if (point.closed === 'answered' && latest.text !== point.by.text) reopen();
        if (point.closed === null && accepting()) close('accepted', accepting());
        if (['s', 'v'].includes(word) && !choice && point.closed !== 'answered' && point.closed !== 'settled') {
          close('settled');
          point.proof = word === 'v' ? saying : 'first';
        }
        if (word === 'k' && point.closed === null && given && latest?.text === given.text) {
          const own = counting().find(each => each.step === step && each.text === given.text && covers(each));
          if (own) close('answered', own);
        }
      }
      // Where the acceptance does not count, what its item says of the change is news.
      if (!repeated && list === 'z' && point?.closed === null) point.said.push({ change: saying, graver: false, words: point.words });
      if (word === 'e') listed.delete(step);
      else if (!alone) listed.add(step);
    },
    /** Every step runs again: what a person accepted there is to be asked again. */
    sendBack() {
      attempt += 1;
      last = new Map();
      if (point?.closed === 'accepted') reopen();
    },
    /** A person goes past a checkpoint that lists the point, and has read all that was said of it. */
    seen() { if (point?.closed === null) point.read = point.said.length; },
    plain: () => ({ open: plainOpen, listed: overtaken.size > 0 }),
    state: () => (point === null ? 'none' : point.closed ?? 'open'),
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
export const hasAccepted = (row, steps) => row.some((word, at) => ACCEPTING.includes(word) && at % steps === row.length % steps);

/** Plays `row` on `run`, a model or whatever answers to the same three calls; `sent` when each attempt begins with a send-back. */
export function play(run, row, steps, sent) {
  row.forEach((word, at) => {
    if (sent && at > 0 && at % steps === 0) run.sendBack();
    run.say(at % steps, word);
  });
  return run.state();
}
