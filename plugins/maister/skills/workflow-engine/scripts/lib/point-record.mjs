/**
 * The record of each point marked with a harm or left as a person's choice:
 * the state's `points` block, a list of entries by the point's name, which the
 * writer alone adds to and nobody changes.
 *
 * An entry says what became known (`is`) and which step said it, in which
 * attempt. The last `raised` or `reopened` means open, the last `accepted`,
 * `answered` or `settled` closed; `said`, the open point with other marks or in
 * other words, and `answer`, a person's answer to a question that names it,
 * change nothing by themselves. A last word nobody knows here is read as open.
 *
 * The place in the list is the only order there is: no time is compared. So an
 * answer counts only when its question first stood on the record after the
 * point was last raised, whatever became of that answer since. One given before that and recorded after it counts
 * too: nothing in a run tells the two apart.
 *
 * An unmarked point has no record and is read from the steps' summaries.
 */
import { itemKey, oneLine } from './items.mjs';
import { namesFinding } from './risk-weight.mjs';
import { isHarm, isToSettle, stronger } from './settled-points.mjs';

const OPENING = ['raised', 'reopened'];
const CLOSING = ['accepted', 'answered', 'settled'];
const ASIDE = ['said', 'answer'];
/** The keys of an entry that are about the entry and not about the point. */
const OWN = ['is', 'node', 'attempt', 'after', 'because', 'question_id', 'round', 'question', 'accepts'];

const lastIndex = (entries, kinds) => entries.findLastIndex(each => kinds.includes(each.is));
/** Whether the point of `entries` is open. */
export const isOpen = entries => !CLOSING.includes(entries.findLast(each => !ASIDE.includes(each.is))?.is);

/** What the point of `entries` is now: `{open, by, risk, harm, after}`, `by` the entry that made it so, `risk` its latest words and marks, and `after` the last checkpoint answered before it was opened. */
export function pointNow(entries) {
  const open = isOpen(entries);
  const by = entries[lastIndex(entries, open ? OPENING : CLOSING)] ?? entries.at(-1);
  const said = entries.findLast(each => (open || by.risk === undefined ? ['raised', 'said'] : [by.is]).includes(each.is)) ?? by;
  return { open, by, said, risk: Object.fromEntries(Object.entries(said).filter(([key]) => !OWN.includes(key))), harm: harmOf(entries), after: by.after };
}

const harmOf = entries => entries.reduce((harm, each) => stronger(harm, each.harm), undefined);
/** Every wording the point has had. */
export const wordingsOf = entries => [...new Set(entries.map(each => each.risk).filter(Boolean))];

/** The name `read` is on the record under, or undefined: its own, else that of a point in the same words. `sharesWord` tells an issue's number used again for another fault. */
export function recordedAs(points, read, { sharesWord = () => true, beside = [] } = {}) {
  const own = points[read.point];
  if (own !== undefined && (!namesFinding(read.point) || wordingsOf(own).some(words => sharesWord(words, read.risk)))) return read.point;
  const apart = name => beside.includes(name) || (namesFinding(name) && namesFinding(read.point) && name !== read.point);
  return Object.keys(points).find(name => !apart(name) && wordingsOf(points[name]).some(words => itemKey(words) === itemKey(read.risk)));
}

const sameAnswer = (entry, answer) => ['node', 'question_id', 'attempt', 'round', 'question'].every(key => (entry[key] ?? null) === (answer[key] ?? null));

/**
 * `points` with what one write says added, a new map with new lists where it
 * says something:
 *
 * - `sayings`, what steps say of their points, `{node, attempt, read, anew,
 *   left?, trusted?}`: `anew` false for an item its step had already sent in
 *   this attempt, `left` for a harm sent as anything but open and settled by
 *   nobody, `trusted` for what a finished sub-run brings, judged there.
 * - `answers`, the answers of persons that stand, `{node, attempt, question_id,
 *   round?, question?, accepts?, fresh, names}`: `accepts` true for an
 *   acceptance, false for another option taken, absent for a person's own words;
 *   `fresh` when this write records it, `names(point)` whether its question names the point.
 * - `fixed(name, wordings)`, the proof that the check fixed the issue, or undefined.
 * - `ended(entry)`, why an answer that closed a point does not stand any more, or null.
 * - `after`, the last checkpoint answered; `sharesWord` as in `recordedAs`.
 *
 * In the order that keeps a point open where one write says both: what ended,
 * what is raised, the answers, then what is settled.
 */
export function withEntries(points, { sayings = [], answers = [], fixed = () => undefined, ended = () => null, after, sharesWord }) {
  const next = { ...points };
  const add = (name, entry) => { next[name] = [...(next[name] ?? []), entry]; };
  const begun = new Map();
  // An answer counts while its question first came on the record after the point was last raised, an acceptance while no other option was taken at a later question. One put back in another's place stands where the question first stood.
  const since = entries => {
    const raised = lastIndex(entries, ['raised']);
    const latest = [];
    entries.forEach((each, index) => {
      if (each.is !== 'answer') return;
      const at = latest.findIndex(other => sameAnswer(other.each, each));
      if (at === -1) latest.push({ each, index });
      else latest[at].each = each;
    });
    return latest.filter(({ index }) => index > raised).map(({ each }) => each);
  };
  const accepting = (name, entries) => {
    const given = since(entries);
    const standing = given.slice(given.findLastIndex(each => each.accepts === false) + 1);
    return answers.find(answer => answer.accepts && answer.names(named(name, entries)) && standing.some(each => sameAnswer(each, answer)));
  };
  const reopen = (name, by, because) => add(name, { is: 'reopened', node: by.node, attempt: by.attempt, ...(after === undefined ? {} : { after }), because });
  const accept = (name, { node, attempt, question_id }) => add(name, { is: 'accepted', node, attempt, question_id });

  for (const [name, entries] of Object.entries(points)) {
    const { open, by } = pointNow(entries);
    const because = open || !['accepted', 'answered'].includes(by.is) ? null : ended(by, name);
    if (because === null) continue;
    const other = accepting(name, entries);
    if (other === undefined) reopen(name, by, because);
    else accept(name, other);
  }

  // Two names in one step's list are two points, whatever their words.
  const nameOf = ({ read, node }) => recordedAs(next, read, { sharesWord, beside: read.point === undefined ? []
    : sayings.filter(each => each.node === node && each.read.point !== read.point).map(each => each.read.point).filter(Boolean) });
  const names = [];
  sayings.forEach((saying, index) => {
    const { node, attempt, read, anew, left = false } = saying;
    const accepted = read.accepted !== undefined;
    if (!isToSettle(read) && !left && !accepted) return;
    const name = nameOf(saying);
    const entry = { node, attempt, ...(after === undefined ? {} : { after }), ...sayingOf(read) };
    if (name === undefined) {
      if (!isHarm(read.harm) && read.left !== 'choice') return;
      const free = next[read.point] === undefined ? read.point : `${read.point}-${1 + Object.keys(next).filter(each => each === read.point || each.startsWith(`${read.point}-`)).length}`;
      names[index] = free;
      begun.set(free, saying);
      add(free, { is: 'raised', ...entry });
      return;
    }
    names[index] = name;
    if (left || accepted || !anew) return;
    const { open, risk, harm } = pointNow(next[name]);
    const graver = stronger(harm, read.harm) !== harm;
    if (!open || graver || (read.change !== null && risk.change !== undefined && itemKey(read.change) !== itemKey(risk.change))) add(name, { is: 'raised', ...entry });
    else if (Object.entries(entry).some(([key, value]) => !['node', 'attempt', 'after'].includes(key) && value !== risk[key])) {
      const { after: _after, ...said } = entry;
      // What a step leaves out of a point still open stands as it was last said.
      add(name, { is: 'said', ...risk, ...said });
    }
  });

  for (const [name, entries] of Object.entries(next)) {
    for (const answer of answers) {
      if ((!answer.fresh && !(begun.get(name)?.node === answer.node && begun.get(name).attempt === answer.attempt)) || entries.findLast(each => each.is === 'answer' && sameAnswer(each, answer))?.accepts === answer.accepts && entries.some(each => each.is === 'answer' && sameAnswer(each, answer)) || !answer.names(named(name, entries))) continue;
      const { fresh: _fresh, names: _names, ...entry } = answer;
      add(name, { is: 'answer', ...entry });
      const { open, by } = pointNow(next[name]);
      if (!open && by.is === 'accepted' && answer.accepts === false && accepting(name, next[name]) === undefined) reopen(name, answer, 'another option was taken since');
    }
    const other = isOpen(next[name]) ? accepting(name, next[name]) : undefined;
    if (other !== undefined) accept(name, other);
  }

  sayings.forEach((saying, index) => {
    const { node, attempt, read, anew, trusted = false } = saying;
    const name = names[index] ?? nameOf(saying);
    if (name === undefined || (!anew && !trusted)) return;
    const entries = next[name];
    const { open, by } = pointNow(entries);
    if (!open && by.is !== 'accepted') return;
    if (read.accepted !== undefined) {
      if (open && trusted) add(name, { is: 'accepted', node, attempt, question_id: read.accepted });
    } else if (read.tag === 'resolved' && read.answered !== undefined) {
      if (trusted || since(entries).some(each => each.node === read.answered.step && each.question_id === read.answered.question_id)) add(name, { is: 'answered', node, attempt, ...sayingOf(read) });
    } else if (read.tag === 'resolved' && read.proof !== undefined) add(name, { is: 'settled', node, attempt, ...sayingOf(read) });
  });
  for (const [name, entries] of Object.entries(next)) {
    const proof = isOpen(entries) ? fixed(name, wordingsOf(entries)) : undefined;
    if (proof !== undefined) add(name, { is: 'settled', ...proof, ...pointNow(entries).risk, tag: 'resolved', proof: proof.proof });
  }
  return next;
}

/** The point as a question may name it: by its name or any words it has had. */
const named = (name, entries) => ({ point: name, risk: pointNow(entries).risk.risk, earlier: wordingsOf(entries) });

/** What `read` says of its point, as an entry holds it. */
function sayingOf(read) {
  const { point: _point, accepted: _accepted, risk, tag, change, ...rest } = read;
  return { risk: oneLine(risk), tag: ['tradeoff', 'followup'].includes(tag) ? 'open' : tag, ...(change === null ? {} : { change }), ...rest };
}
