/**
 * The record of each point marked with a harm or left as a person's choice:
 * the state's `points` block, a list of entries by the point's name, which the
 * writer alone adds to (`recordPoints`) and nobody changes. Every reader of a
 * run's risks reads them through `asShown`.
 *
 * An entry says what became known (`is`) and which step said it, in which
 * attempt. The last `raised` or `reopened` means open, the last `accepted`,
 * `answered` or `settled` closed; `said`, the open point with other marks or in
 * other words, `answer`, a person's answer to a question that names it, and
 * `seen`, a checkpoint a person went past whose question listed the open point,
 * change nothing by themselves. A last word nobody knows here is read as open.
 *
 * An entry comes only from what a write newly says: an item its patch sent, an
 * answer or a verdict it is the first to record, what a finished sub-run ends
 * with. What the engine itself changed in a step's list says nothing.
 *
 * The place in the list is the only order there is: no time is compared. So an
 * answer counts only when its question first stood on the record after the
 * point was last raised, whatever became of that answer since. One given before
 * that and recorded after it counts too: nothing in a run tells the two apart.
 *
 * A person closes a point only through what their question held (`covers`): its
 * words, and every change and any graver harm said since it was first raised or
 * last read. The name or the number a question is asked under stands for none of
 * these. What the closing item itself adds is closed by nothing: a later step
 * that says it is heard. The question the session is told to ask holds it all.
 *
 * An unmarked point has no record and is read from the steps' summaries.
 */
import { CAUSE_NAME, RISK_HOLDS, answeredByHost, attemptNumber, causeName, clipWords, isChangeRecord, itemKey, oneLine, pointName, roundNumber } from './items.mjs';
import { byPerson, saysAccept } from './open-points.mjs';
import { isTerminalDriver } from './driver.mjs';
import { asIn, withoutHome } from './home-folder.mjs';
import { frozenIds } from './question-triage.mjs';
import { findingsIn, namesFinding } from './risk-weight.mjs';
import { RECORDED, askAbout, askedOf, asksAbout, fixedBy, givenAs, holdsAll, holdsTitle, isHarm, isToSettle, lastWords, namesPoint, plainAnswer, pointOf, sameMatter, stronger } from './settled-points.mjs';
import { isPlainObject } from './state-read.mjs';
import { acceptedInWords, mayMean, onlyRefuses, opensAccepting, refusedInWords, saysRisk, speaksOfAccepting, speaksOfRefusing } from './typed-acceptance.mjs';

/** The entries that open a point, that close it, and that change neither. */
export const OPENING = ['raised', 'reopened'];
export const CLOSING = ['accepted', 'answered', 'settled'];
export const ASIDE = ['said', 'answer', 'seen'];
/** Why an acceptance ends with the attempt it was given in. */
const SENT_BACK = 'its step was sent back';
const TAKEN_BACK = 'the person answered otherwise since';
/** The keys of an entry that are about the entry and not about the point. */
const OWN = ['is', 'node', 'attempt', 'because', 'question_id', 'round', 'question', 'answer', 'accepts', 'typed', 'issue', 'cycle', 'check', 'verdict'];

const lastIndex = (entries, kinds) => entries.findLastIndex(each => kinds.includes(each.is));
/** Whether the point of `entries` is open. */
export const isOpen = entries => !CLOSING.includes(entries.findLast(each => !ASIDE.includes(each.is))?.is);

/** What the point of `entries` is now: `{open, by, said, risk, harm}`, `by` the entry that made it so, `said` the one that holds its latest words and marks, `risk`. */
export function pointNow(entries) {
  const open = isOpen(entries);
  const by = entries[lastIndex(entries, open ? OPENING : CLOSING)] ?? entries.at(-1);
  // Of an accepted point those are the words that were accepted, whatever is said of it since.
  const until = open ? entries : entries.slice(0, entries.indexOf(by) + 1);
  const said = until.findLast(each => (open || by.risk === undefined ? ['raised', 'said'] : [by.is]).includes(each.is)) ?? by;
  return { open, by, said, risk: Object.fromEntries(Object.entries(said).filter(([key]) => !OWN.includes(key))), harm: harmOf(entries) };
}

const harmOf = entries => entries.reduce((harm, each) => stronger(harm, each.harm), undefined);
/** Every wording the point has had. */
export const wordingsOf = entries => [...new Set(entries.flatMap(each => [each.risk, each.issue]).filter(Boolean))];

const SAYING = ['raised', 'said'];
const isRead = each => ['seen', 'accepted', 'answered'].includes(each.is);

/**
 * What a person asked about the point of `entries` is still to read of it,
 * `{words, harm?}`: its words, and a graver harm said of it since it was
 * first raised or, before the entry at `asked`, last read: at a checkpoint that
 * listed it, or in the question that closed it. What would change about it is
 * the way to mend it and no harm, so nobody has to read that to accept it.
 */
export function toRead(entries, asked = entries.length) {
  const read = Math.max(1, entries.slice(0, asked).findLastIndex(isRead) + 1);
  const known = entries.slice(0, read);
  const harm = harmOf(entries);
  const rose = isHarm(harm) && stronger(harmOf(known), harm) !== harmOf(known);
  return { words: entries.findLast(each => SAYING.includes(each.is))?.risk ?? '', ...(rose ? { harm } : {}) };
}

/** Whether the question of the recorded answer `given` held all a person is to read of the point of `entries`, with `more` said of it. */
function covers(given, entries, more = null) {
  const all = more === null ? entries : [...entries, { is: 'said', ...more }];
  const own = wordingsOf(all).map(risk => ({ risk }));
  return holdsAll(given, toRead(all, entries.findIndex(each => each.is === 'answer' && sameQuestion(each, given))), own);
}

/** Whether the question of `given` reads as about the point `name` and another open one alike, since it has `~` for the home folder: it closes neither. */
const isShared = (given, name, points) => twinOf(points, name, asIn(given.question)) !== undefined;

/** The other open point whose words read like those of `name` once `plain` writes them, though they differ. */
function twinOf(points, name, plain) {
  const words = pointNow(points[name]).risk.risk;
  return Object.keys(points).find(other => {
    const each = pointNow(points[other]);
    return other !== name && each.open && itemKey(each.risk.risk) !== itemKey(words) && itemKey(plain(each.risk.risk)) === itemKey(plain(words));
  });
}

/** The question about the matter `words`, without its ending: those words alone, or all there is to read of the open point on the record they are, where they would not close it. */
export function questionAbout(doc, words) {
  const entries = Object.values(pointsIn(doc)).find(each => isOpen(each) && hasWords(each, words));
  if (entries === undefined) return words;
  const all = toRead(entries);
  return holdsAll({ question: words }, all, wordingsOf(entries).map(risk => ({ risk }))) ? words : askedOf(all);
}

/** Whether the question of `given` holds words the point of `entries` has had. */
const isAbout = (given, entries) => wordingsOf(entries).some((words, _at, all) => holdsTitle(given, words, all.map(risk => ({ risk }))));

/** The number of the check's issue a recorded name was given for, or null: `finding-2`, and `finding-2-2` once that number came back for another fault. */
const numberIn = name => { const found = /^finding-([1-9]\d*)(?:-\d+)?$/.exec(name); return found === null ? null : Number(found[1]); };

/** Whether the point of `entries` has had the words `words`. */
const hasWords = (entries, words) => wordingsOf(entries).some(each => itemKey(each) === itemKey(words));

/**
 * The name of the point the check's issue `issue` is, or undefined. A number
 * comes back for another fault, so it says nothing alone: the issue is the
 * point that has had its words, else the latest one of its number where the
 * check of the same step has gone on to a later cycle since, whose merge gives
 * a number again only to the same fault (`findings-merge.mjs`).
 */
function bearerOf(points, issue, { node, cycle }) {
  const own = Object.keys(points).filter(name => numberIn(name) === issue.id);
  const known = own.at(-1) === undefined ? undefined : points[own.at(-1)].findLast(each => each.cycle !== undefined && (each.check ?? null) === (node ?? null))?.cycle;
  return own.findLast(name => hasWords(points[name], String(issue.description ?? ''))) ?? (known !== undefined && cycle > known ? own.at(-1) : undefined);
}

/**
 * The name `read` is on the record under, or undefined: its own, else that of a
 * point in the same words. One named by an issue's number is that issue's
 * (`bearerOf`), read against `check`, the check's `{node, findings, cycle}`; in doubt
 * it is another point, as where `heard` says that a step had these words before
 * and the point of that number never did. `beside` names the other points of the same list.
 */
export function recordedAs(points, read, beside = [], check = {}) {
  const number = namesFinding(read.point) ? numberIn(read.point) : null;
  if (number === null && read.point !== undefined && Object.hasOwn(points, read.point)) return read.point;
  const inWords = names => names.findLast(name => hasWords(points[name], read.risk));
  if (number !== null) {
    const issue = check.findings?.get(number);
    const own = inWords(Object.keys(points).filter(name => numberIn(name) === number));
    const same = own ?? (issue === undefined || check.heard ? undefined : bearerOf(points, issue, check));
    if (same !== undefined) return same;
  }
  return Object.keys(points).find(name => !beside.includes(name) && (number === null || numberIn(name) === null) && hasWords(points[name], read.risk));
}

/** The names of the points the list `reads` holds beside `read`: two names in one step's list are two points, whatever their words. An issue's number is the point it means. */
const besideOf = (points, reads, read, check) => (read.point === undefined ? [] : reads.filter(each => each.point !== undefined && each.point !== read.point)
  .map(each => (namesFinding(each.point) ? recordedAs(points, each, [], check) : each.point)));

/** Whether the item `read` is a point on the record that had the issue's number before the issue `check` holds under it now. */
export function isEarlierFault(points, read, check) {
  const number = namesFinding(read.point) ? numberIn(read.point) : null;
  const issue = check.findings.get(number);
  const name = issue === undefined ? undefined : recordedAs(points, read, [], check);
  return name !== undefined && numberIn(name) === number && bearerOf(points, issue, check) !== name;
}

/** Every wording of the fault that has the number of `issue` now, where the record holds another one that had it before; else null. */
export function presentWords(doc, issue) {
  const points = pointsIn(doc);
  const own = Object.keys(points).filter(name => numberIn(name) === issue.id);
  const bearer = bearerOf(points, issue, { node: doc.verification_context?.node, cycle: doc.verification_context?.cycle });
  return own.every(name => name === bearer) ? null : wordingsOf(points[bearer] ?? []);
}

/** Whether the record tells `one` from `other`, which an issue's number names: that number came back for another fault. */
export function areApart(doc, one, other) {
  if (!namesFinding(other.point)) return false;
  const check = { node: doc.verification_context?.node, findings: findingsIn(doc), cycle: doc.verification_context?.cycle };
  const [name, was] = [one, other].map(each => recordedAs(pointsIn(doc), each, [], check));
  return name !== was && was !== undefined;
}

/** Whether two entries are one answer: the same words under the same id, however its question was edited since. */
const sameAnswer = (one, other) => sameId(one, other) && one.answer === other.answer && one.accepts === other.accepts;
const sameId = (one, other) => ['node', 'question_id', 'attempt'].every(key => one[key] === other[key]) && (one.round ?? 1) === (other.round ?? 1);
/** Whether two entries answer one question: words one of them leaves out tell nothing. */
const sameQuestion = (one, other) => sameAnswer(one, other) || (sameId(one, other) && (one.question === undefined || other.question === undefined || itemKey(one.question) === itemKey(other.question)));

/**
 * `points` with what one write says added, a new map with new lists where it
 * says something:
 *
 * - `sayings`, what steps say of their points, `{node, attempt, read, anew, beside?, unproved?, taken?,
 *   left?, claims?, first?, heard?, trusted?, verdict?}`: `beside` the words of the other items sent with it, `unproved` for one sent as settled, `taken` the item that sends one sent as open as accepted too, `anew` false for an item its step had already sent in
 *   this attempt, undefined where only the record can tell, `left` for a harm sent as anything but open and settled by
 *   nobody, `claims` where it was sent as accepted or answered, whatever the
 *   writer made of it, `first` false where its step had listed the point before, `heard` true
 *   where any step had, so that its issue's number may be an earlier one's, `trusted`
 *   for what a finished sub-run brings, judged there, `verdict` what
 *   marks the check's own word, so that it is said once.
 * - `answers`, the answers of persons that stand, `{node, attempt, question_id,
 *   round?, question?, answer, accepts?, fresh, names}`: `accepts` true for an
 *   acceptance, absent for any other answer; `fresh` when this write records it, `names(point)` whether its question names the point, `names(point, points)`.
 * - `fixed(name, points)`, what settles a point the check now records as fixed, or undefined.
 * - `ended(entry, name)`, why an answer that closed a point does not stand any more, or null.
 *
 * In the order that keeps a point open where one write says both: what ended,
 * what is raised, the answers, then what is settled.
 */
export function withEntries(points, { sayings = [], answers = [], fixed = () => undefined, ended = () => null, check = {} }) {
  const next = { ...points };
  const add = (name, entry) => { next[name] = [...(next[name] ?? []), entry]; };
  // An answer put back in another's place stands where its question first stood.
  const since = entries => {
    const given = [];
    entries.forEach((each, index) => {
      if (each.is !== 'answer') return;
      const same = given.find(other => sameQuestion(other.answer, each));
      if (same === undefined) given.push({ answer: each, index });
      else same.answer = each;
    });
    const opened = entries.findLastIndex((each, index) => each.is === 'raised' && !isOpen(entries.slice(0, index)));
    // An acceptance of something else, under the point's name, is no answer to it.
    return given.filter(({ answer, index }) => index > opened && (!answer.accepts || isAbout(answer, entries))).map(({ answer }) => answer);
  };
  // The acceptance that closes the point: no other answer was given later.
  const accepting = name => {
    const given = since(next[name]);
    const standing = given.slice(given.findLastIndex(each => each.accepts !== true) + 1);
    return answers.find(answer => answer.accepts && answer.names(named(name, next[name]), next) && standing.some(each => sameAnswer(each, answer) && covers(each, next[name]) && !isShared(each, name, next)));
  };
  const reopen = (name, { node, attempt }, because) => {
    const other = accepting(name);
    if (other === undefined) add(name, { is: 'reopened', node, attempt, because });
    else accept(name, other);
  };
  const accept = (name, { node, attempt, question_id }) => add(name, { is: 'accepted', node, attempt, question_id });

  for (const name of Object.keys(points)) {
    const { open, by } = pointNow(points[name]);
    const because = open || !['accepted', 'answered'].includes(by.is) ? null : ended(by, name);
    if (because !== null) reopen(name, by, because);
  }

  const nameOf = ({ read, node, heard }) => recordedAs(next, read, besideOf(next, sayings.filter(each => each.node === node).map(each => each.read), read, check), { ...check, heard });
  // Whether its step said the same of the point last, in this attempt; with `from`, since that entry.
  const repeats = (name, { node, attempt, ...saying }, from = 0) => {
    const last = next[name].slice(from).findLast(each => each.node === node && each.attempt === attempt && each.risk !== undefined);
    return last !== undefined && Object.entries(sayingOf(saying.read)).every(([key, value]) => JSON.stringify(last[key]) === JSON.stringify(value));
  };
  const begun = new Map();
  // Of the point the check's issue is, an entry keeps the issue's own words beside the step's, and the check's cycle.
  const ofCheck = (name, { read, heard = false }) => {
    const issue = namesFinding(read.point) ? check.findings?.get(numberIn(read.point)) : undefined;
    const words = oneLine(issue?.description);
    const same = itemKey(words) === itemKey(read.risk);
    if (issue === undefined || (name === undefined ? heard && !same : bearerOf(next, issue, check) !== name)) return {};
    return { ...(words === '' || same ? {} : { issue: words }), ...(check.cycle === undefined ? {} : { cycle: check.cycle, ...(check.node == null ? {} : { check: check.node }) }) };
  };
  /** Adds the answers this write is the first to record of the point `name`. */
  const answered = name => {
    const first = begun.get(name);
    for (const { fresh, names, doubt: _doubt, late: _late, ...answer } of answers) {
      // An answer its step gave before it first listed the point was about it too.
      if (!fresh && !(first?.node === answer.node && first.attempt === answer.attempt)) continue;
      const held = next[name].findLast(each => each.is === 'answer' && sameQuestion(each, answer));
      if ((held !== undefined && sameAnswer(held, answer)) || !names(named(name, next[name]), next)) continue;
      add(name, { is: 'answer', ...answer });
      const { by } = pointNow(next[name]);
      if (by.is === 'accepted' ? !answer.accepts && accepting(name) === undefined : by.is === 'answered' && since(next[name]).at(-1)?.answer !== plainAnswer(by.answered.answer)) reopen(name, answer, TAKEN_BACK);
    }
  };
  for (const saying of sayings) {
    const { node, attempt, read, anew, left = false, claims = read.accepted !== undefined || read.answered !== undefined, verdict = {} } = saying;
    if (!isToSettle(read) && !left && !claims) continue;
    let name = nameOf(saying);
    // An item that closes the point raises it only with what nobody had said of it: a graver harm.
    const closes = claims && (!left || (name !== undefined && answers.some(each => each.fresh && each.accepts && each.names(named(name, next[name]), next))));
    const entry = { node, attempt, ...sayingOf(read), ...ofCheck(name, saying), ...verdict };
    if (name === undefined) {
      if (!left && read.answered !== undefined) continue;
      if (!isHarm(read.harm) && read.left !== 'choice') continue;
      const wanted = read.point ?? pointName(read);
      let free = wanted;
      for (let count = 2; Object.hasOwn(next, free); count += 1) free = `${wanted}-${count}`;
      if (saying.first !== false) begun.set(free, saying);
      if (saying.taken === undefined) {
        add(free, { is: 'raised', ...entry });
        continue;
      }
      // Sent as accepted in the same list, it was accepted as that item has it: a graver harm here is news.
      const { harm: _harm, ...plain } = entry;
      add(free, { is: 'raised', ...plain, ...(saying.taken.harm === undefined ? {} : { harm: saying.taken.harm }) });
      name = free;
    }
    if (!(anew ?? !repeats(name, saying))) continue;
    const { open, by, risk } = pointNow(next[name]);
    const from = lastIndex(next[name], ['raised']);
    const harm = harmOf(next[name]);
    const graver = stronger(harm, read.harm) !== harm;
    if (closes && !graver) continue;
    // Not sent as open, it raises nothing but a graver harm; of an open point its words are known from here, but not those of a step that calls it settled.
    if (left && (!open || saying.unproved) && !graver) continue;
    // What a person read when they closed it is no news; what a proof settled is, since a step says it is still there.
    if (!open && by.is !== 'settled' && isKnown(next[name], by, { ...sayingOf(read) })) {
      if (verdict.verdict) add(name, { is: 'said', ...entry });
      continue;
    }
    // A choice stays one until an item says why it was none.
    const last = next[name].findLast(each => SAYING.includes(each.is));
    const choice = last?.left === 'choice' && !(by.is === 'settled' && by.no_choice !== undefined) ? { left: 'choice' } : {};
    if (!open || graver) add(name, { is: 'raised', ...entry, ...choice });
    // What a step leaves out of a point still open stands as it was last said.
    else if (!repeats(name, saying, from) || itemKey(risk.risk) !== itemKey(read.risk) || verdict.verdict) add(name, { is: 'said', ...risk, ...entry, ...choice, ...(left && risk.change !== undefined ? { change: risk.change } : {}) });
  }

  for (const name of Object.keys(next)) {
    answered(name);
    const other = isOpen(next[name]) ? accepting(name) : undefined;
    if (other !== undefined) accept(name, other);
  }

  for (const saying of sayings) {
    const { node, attempt, read, anew, trusted = false } = saying;
    const name = nameOf(saying);
    if (name === undefined || !(trusted || (anew ?? !repeats(name, saying)))) continue;
    const { open, by, risk } = pointNow(next[name]);
    const entry = { node, attempt, ...sayingOf(read), ...ofCheck(name, saying) };
    if (read.accepted !== undefined) {
      if (open && trusted) accept(name, { node, attempt, question_id: read.accepted });
    } else if (read.tag !== 'resolved' || (!open && by.is !== 'accepted')) continue;
    else if (read.answered !== undefined) {
      // The person's latest answer, and none that accepts: that one closes the point as accepted, in its own attempt.
      const given = since(next[name]);
      const own = given.find(each => !each.accepts && each.node === read.answered.step && each.question_id === read.answered.question_id && each.answer === plainAnswer(read.answered.answer) && covers(each, next[name]) && !isShared(each, name, next));
      if (trusted || (own !== undefined && given.at(-1).answer === own.answer)) add(name, { is: 'answered', ...entry });
    // A choice is a person's to settle, unless a reading says why it was none. In other words, a proof settles nothing beside the point itself.
    } else if (read.proof !== undefined && (hasWords(next[name], read.risk) || !(saying.beside ?? []).some(words => hasWords(next[name], words))) && (risk.left !== 'choice' || read.no_choice !== undefined)) add(name, { is: 'settled', ...entry });
  }
  for (const name of Object.keys(next)) {
    const how = isOpen(next[name]) ? fixed(name, next) : undefined;
    // A choice is not the check's to settle either, unless a person said what to do about it.
    if (how !== undefined && (pointNow(next[name]).risk.left !== 'choice' || since(next[name]).some(each => covers(each, next[name])))) add(name, { is: 'settled', ...how, risk: pointNow(next[name]).risk.risk, tag: 'resolved' });
  }
  return next;
}

/** Whether a person who closed the point of `entries` by `by` read what `more` says of it. */
function isKnown(entries, by, more) {
  const [node, id] = by.is === 'accepted' ? [by.node, by.question_id] : [by.answered?.step, by.answered?.question_id];
  const given = entries.findLast(each => each.is === 'answer' && each.node === node && each.question_id === id);
  if (given !== undefined) return covers(given, entries, more);
  // A sub-run's answers stand in that run: what it ended with is what they read.
  const { words, harm } = toRead([...entries, { is: 'said', ...more }]);
  return hasWords(entries, words) && harm === undefined;
}

/** The point as a question may name it: by its name or any words it has had. */
const named = (name, entries) => ({ point: name, risk: pointNow(entries).risk.risk, earlier: wordingsOf(entries) });

/** What `read` says of its point, as an entry holds it. */
function sayingOf(read) {
  const { point: _point, accepted: _accepted, risk, tag, change, ...rest } = read;
  return { risk: oneLine(risk), tag: ['tradeoff', 'followup'].includes(tag) ? 'open' : tag, ...(change === null ? {} : { change }), ...Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined)) };
}

const pointsIn = doc => (isPlainObject(doc?.points) ? Object.fromEntries(Object.entries(doc.points).filter(([, entries]) => Array.isArray(entries) && entries.some(each => OPENING.includes(each?.is)))) : {});
const listOf = value => (Array.isArray(value) ? value : []);
const attemptOf = step => attemptNumber(step) ?? 1;
const nodesOf = doc => (isPlainObject(doc?.workflow?.nodes) ? doc.workflow.nodes : {});

/**
 * The record after a write, the state's `points`, or null when it adds nothing.
 * `typed` is the run as the write leaves it, its items judged already
 * (`judged`); `held` its summaries before and `before` its steps' statuses
 * then; `sent` the summaries of the patch, `adopts` the step that takes a
 * sub-run over, `check` the check's `{node, findings, was, points}`, `was` its
 * findings before and `points` what its verdict speaks of when its step closes
 * in this write; `read` what each checkpoint this write answers had listed.
 */
export function recordPoints(typed, { held, before, sent = {}, adopts, check, read, asked = [], notes }) {
  const nodes = nodesOf(typed);
  const points = pointsIn(typed);
  const summaries = isPlainObject(typed.node_summaries) ? typed.node_summaries : {};
  // The same words are the same thing said, also once the step names the point; a proof is one whatever marks the point has got since.
  const said = each => JSON.stringify(each?.tag === 'resolved' ? [each.risk, each.change, each.proof, each.answered, each.no_choice] : { ...each, point: undefined });
  const known = check.node === null ? {} : { node: check.node, findings: check.findings, cycle: Number.isInteger(check.cycle) ? check.cycle : undefined };
  const heldBy = node => listOf(held[node]?.risks).map(pointOf).filter(was => was !== null);
  const heard = each => frozenIds(nodes).some(node => heldBy(node).some(was => itemKey(was.risk) === itemKey(each.risk)));
  const spoken = frozenIds(nodes).flatMap(node => {
    const attempt = attemptOf(nodes[node]);
    const listed = each => heldBy(node).some(was => sameMatter(was, each));
    // The verdict comes before what its step says: a proof sent with it still settles the point. It is said once, by the first write after it.
    const verdict = node !== check.node ? [] : check.points.filter(({ mark, earlier }) => earlier || isHarm(mark.harm) || mark.left === 'choice').flatMap(({ name, risk, change, mark, earlier, accepted }) => {
      // What the check does not say of an earlier point stays as it was.
      const { change: fix = null, holds, why, settled_by: settler, cause, left } = earlier ? pointNow(points[name]).risk : {};
      const kept = Object.fromEntries(Object.entries({ holds, why, settled_by: settler, cause, left }).filter(([, value]) => value !== undefined));
      const read = { risk, tag: 'open', change: change ?? fix, ...kept, point: name, ...mark, ...(mark.cause === undefined ? {} : { cause: causeKey(mark.cause) }), ...(accepted === undefined ? {} : { accepted }) };
      const as = recordedAs(points, read, [], known);
      if (as !== undefined && points[as].some(each => each.node === node && each.attempt === attempt && each.cycle === (known.cycle ?? 0) && each.verdict === true)) return [];
      return [{ node, attempt, anew: true, first: accepted !== undefined || !listed(read), read, verdict: { cycle: known.cycle ?? 0, verdict: true } }];
    });
    const items = isPlainObject(sent[node]) && Object.hasOwn(sent[node], 'risks') ? [sent[node].risks].flat().map(pointOf).filter(each => each !== null) : [];
    if (items.length === 0) return verdict;
    // The list a step sent back still holds is its earlier attempt's, until it has finished again.
    // One the engine opened again is no word of the step: sent as open, it is said for the first time.
    const had = listOf(held[node]?.risks).filter(each => each?.reopened !== true).map(pointOf).filter(each => each !== null).map(said);
    const sure = attempt === 1 || before[node] === 'completed';
    // As the writer judged it, an item the patch sent; one the engine added, reopened or carried over is no step's word.
    const inWords = each => items.filter(item => itemKey(item.risk) === itemKey(each.risk));
    const own = each => inWords(each).find(item => isToSettle(item) === isToSettle(each)) ?? inWords(each)[0] ?? items.find(item => item.point !== undefined && item.point === each.point);
    return [...verdict, ...listOf(summaries[node]?.risks).map(pointOf).filter(each => each !== null && own(each) !== undefined).map(each => ({
      node, attempt, beside: items.filter(other => itemKey(other.risk) !== itemKey(each.risk)).map(other => other.risk), anew: !had.includes(said(each)) || (sure ? false : undefined), trusted: adopts === node, first: !listed(each), heard: heard(each) && !(check.goesOn && node === check.node),
      read: each, ...(own(each).accepted === undefined && own(each).answered === undefined ? {} : { claims: true, under: own(each).accepted }),
      unproved: own(each).tag === 'resolved',
      taken: isToSettle(own(each)) ? inWords(each).find(item => item.accepted !== undefined) : undefined,
      // One the writer opened again was not sent as open.
      left: each.accepted === undefined && !isToSettle(own(each)) && (isToSettle(each) || (isHarm(each.harm) && ['tradeoff', 'followup'].includes(each.tag))),
    }))];
  });
  // A marked point an older version left in a summary alone is recorded before a write that speaks of it, or sends its step's list anew.
  const rewritten = node => JSON.stringify(listOf(summaries[node]?.risks)) !== JSON.stringify(listOf(held[node]?.risks));
  const sayings = [...lastWords({ ...typed, node_summaries: held }, (one, other) => areApart(typed, one, other))
    .filter(({ node, risk, harm }) => isToSettle(risk) && (isHarm(harm) || risk.left === 'choice') && recordedAs(points, risk, [], known) === undefined && (rewritten(node) || spoken.some(each => sameMatter(each.read, risk))))
    .map(({ node, risk, harm }) => ({ node, attempt: attemptOf(nodes[node]), anew: true, first: false, heard: true, read: { ...risk, ...(harm === undefined ? {} : { harm }) } })), ...spoken];
  if (Object.keys(points).length === 0 && !sayings.some(({ read: each, left }) => (isToSettle(each) || left || each.accepted !== undefined) && (isHarm(each.harm) || each.left === 'choice'))) return null;

  // One under a number that came back for another fault is no second point beside the one in its words.
  const past = each => { const issue = namesFinding(each.point) ? check.findings.get(numberIn(each.point)) : undefined; return issue !== undefined && itemKey(String(issue.description ?? '')) !== itemKey(each.risk); };
  const others = [...lastWords(typed).map(each => each.risk).filter(each => !past(each) && recordedAs(points, each, [], known) === undefined), ...Object.entries(points).map(([name, entries]) => named(name, entries))];
  // A driver has no other words of a path than `~`, in its question and in what the person types.
  const plain = isTerminalDriver(typed) ? String : withoutHome;
  const was = before;
  const readAs = node => (nodes[node]?.kind === 'gate' ? null : { asked, plain, running: nodes[node]?.status === 'running' || was[node] === 'running', late: closedBeside(nodes, node) });
  const readAnswers = now => frozenIds(nodes).flatMap(node => {
    const before = listOf(held[node]?.decisions).filter(isPlainObject);
    const had = before.map(item => givenIn(node, item));
    const theirs = before.filter(item => isPersons(item)).map(item => givenIn(node, item));
    return [...new Map(listOf(summaries[node]?.decisions).filter(isPersons).map(item => {
      const given = givenIn(node, item);
      const fresh = !had.some(each => sameAnswer(each, given));
      // The same sentence under another id is no new one.
      const typed = typedAt(points, given, item, fresh ? readAs(node) : null, now);
      const answer = { ...given, ...(typed.doubt !== undefined && theirs.some(each => each.answer === given.answer && each.attempt === given.attempt) ? {} : typed) };
      return [JSON.stringify([answer.question_id, answer.attempt, answer.round]), { ...answer, item, fresh }];
    })).values()]
      // An acceptance stands in the attempt it was given in, and no longer.
      .filter(({ accepts, attempt }) => accepts !== true || (attempt === attemptOf(nodes[node]) && nodes[node].status !== 'pending'))
      .map(({ item, ...answer }) => ({ ...answer, names: (point, on) => (answer.typed !== undefined ? answer.typed === point.point : namesRecorded(item, point, { points: on, others, check: known, numbered: node === check.node })) }));
  });
  const ended = by => {
    if (by.is === 'accepted' && (nodes[by.node]?.status === 'pending' || attemptOf(nodes[by.node]) !== by.attempt)) return SENT_BACK;
    if (nodes[by.node]?.kind === 'workflow') return null;
    const [step, id] = by.is === 'accepted' ? [by.node, by.question_id] : [by.answered.step, by.answered.question_id];
    const stands = answers.some(each => each.node === step && each.question_id === id && (by.is === 'accepted' ? each.accepts : each.answer === plainAnswer(by.answered.answer)));
    return stands ? null : 'the answer that closed it was replaced';
  };
  const fixed = (name, on) => {
    const finding = check.findings.get(numberIn(name));
    return finding?.fixed !== true || check.was.get(finding.id)?.fixed === true || bearerOf(on, finding, known) !== name ? undefined
      : { node: check.node, attempt: attemptOf(nodes[check.node]), proof: fixedBy(finding) };
  };
  let answers = readAnswers(points);
  let next = withEntries(points, { sayings, answers, ended, fixed, check: known });
  // A refusal is about what was accepted before it, in this very write too.
  if (answers.some(each => each.fresh && speaksOfRefusing(each.answer))) {
    answers = readAnswers(next);
    next = withEntries(points, { sayings, answers, ended, fixed, check: known });
  }
  for (const { gate, listed } of read) {
    if (nodes[gate]?.status !== 'completed' || !isPersons(listOf(summaries[gate]?.decisions).findLast(isPlainObject) ?? {}, false)) continue;
    for (const name of listed) if (next[name] !== undefined && isOpen(next[name]) && next[name].length === points[name]?.length) next[name] = [...next[name], { is: 'seen', node: gate, attempt: attemptOf(nodes[gate]) }];
  }
  const told = new Set();
  // With `~` in every question of a driver, one that reads like another open point's closes neither.
  const skip = name => {
    if (told.has(name)) return true;
    const twin = isTerminalDriver(typed) ? undefined : twinOf(next, name, withoutHome);
    if (twin === undefined) return false;
    told.add(name).add(twin);
    notes.push(`"${clipWords(pointNow(next[name]).risk.risk, 100)}" stays open: with ~ for the home folder its question reads the same as that of "${clipWords(pointNow(next[twin]).risk.risk, 100)}", so no answer can close either. Send one of them again under its name, as its point, in words that tell them apart`);
    return true;
  };
  // A step's id can be cut to fit, so an id is looked for in the whole run.
  const used = [...Object.values(summaries).flatMap(each => listOf(each?.decisions)), ...Object.values(next).flat()].map(each => each?.question_id).filter(Boolean);
  // One question for all that one way to mend settles: each is named in it once.
  const asking = node => name => {
    // Words two of them share name neither: such a point is asked about by its own name.
    const shared = each => [...others.filter(other => !Object.hasOwn(next, other.point)), ...Object.keys(next).filter(other => other !== each).map(other => named(other, next[other]))].some(other => hasWords(next[each], other.risk));
    const names = (isOpen(next[name]) ? sameFixAs(next, name) : [name]).filter(each => each === name || (!told.has(each) && !shared(each) && (isTerminalDriver(typed) || twinOf(next, each, withoutHome) === undefined)));
    const { text, held } = askAbout(name, names.map(each => toRead(next[each])), node, used);
    names.slice(0, held).forEach(each => told.add(each));
    return text;
  };
  for (const node of Object.keys(nodes)) {
    if (nodes[node]?.status !== 'completed' || before[node] === 'completed' || attemptOf(nodes[node]) === 1) continue;
    const was = heldBy(node).filter((_each, index) => listOf(held[node]?.risks)[index]?.reopened === true).map(each => recordedAs(next, each, [], known));
    for (const name of Object.keys(next)) {
      const ended = was.includes(name) || next[name].findLast(each => ['reopened', ...CLOSING].includes(each.is))?.because === SENT_BACK;
      if (!isOpen(next[name]) || !ended || skip(name)) continue;
      notes.push(`"${clipWords(pointNow(next[name]).risk.risk, 100)}" was accepted before ${node} was sent back, and that answer no longer counts. Before the checkpoint, ${asking(node)(name)}`);
    }
  }
  const placeOf = given => answers.findIndex(each => sameId(each, given));
  for (const { node, attempt, round, question_id: id, answer, doubt = [], late = false } of answers) {
    for (const name of doubt) {
      const words = clipWords(pointNow(next[name]).risk.risk, 100);
      const { by } = pointNow(next[name]);
      const before = (points[name] !== undefined && !isOpen(points[name])) || (speaksOfRefusing(answer) && placeOf(by) < placeOf({ node, attempt, round, question_id: id }));
      if (by.is === 'accepted' && before && !told.has(name)) {
        notes.push(`what the person typed under ${id} on ${node} does not plainly take back that they accepted "${words}", so it stays accepted. If they meant to take it back, ${asking(node)(name)} and a way to keep it open beside it`);
      }
      if (!isOpen(next[name]) || skip(name)) continue;
      notes.push(late ? `what the person typed under ${id} on ${node} was recorded after the checkpoint had its answer, so it accepts nothing and "${words}" stays open. To close it, ${asking(node)(name)}`
        : `what the person typed under ${id} on ${node} does not plainly accept "${words}" as it is now, so it stays open. Unless they asked for something else about it, ${asking(node)(name)}`);
    }
  }
  for (const name of Object.keys(points)) {
    const back = next[name].slice(points[name].length).some(each => each.is === 'reopened' && each.because === TAKEN_BACK);
    if (back && isOpen(next[name]) && next[name].findLast(each => each.is === 'answer')?.typed === name) notes.push(`"${clipWords(pointNow(next[name]).risk.risk, 100)}" is open again: the person took back that they accepted it`);
  }
  for (const node of Object.keys(nodes)) {
    for (const item of listOf(sent[node]?.decisions).filter(each => isPlainObject(each) && typeof each.question_id === 'string' && !isChangeRecord(each))) {
      const given = givenIn(node, item);
      const same = list => listOf(list).filter(isPlainObject).find(each => sameAnswer(givenIn(node, each), given));
      const [earlier, now] = [same(held[node]?.decisions), same(summaries[node]?.decisions)];
      // Recorded as nobody's first, it stays that, whoever it is sent for under the same id.
      const late = earlier !== undefined && !isPersons(earlier) && item.actor?.kind === 'person' && item.unread !== true;
      if (now === undefined || (now.by ?? 'operator') !== 'operator' || !(late || (earlier === undefined && !isPersons(now)))) continue;
      const { accepts, typed: meant } = typedAt(points, given, item, readAs(node), next);
      if (!accepts && meant === undefined) continue;
      notes.push(`what was typed under ${given.question_id} on ${node} ${accepts ? 'accepts' : 'takes back'} nothing, since it was not recorded as a person's answer. If a person gave it, send it again under a new id, with its actor`);
    }
  }
  tellSession({ points, next, answers, others, notes, asking, told, skip });
  // An item that claims a sentence an earlier write was told of says nothing new.
  const answeredBefore = (node, id, name) => !String(id).includes('-findings-') && answers.some(each => each.node === node && (id === undefined ? saysRisk(each.answer) && !speaksOfRefusing(each.answer) && each.attempt === attemptOf(nodes[node]) : each.question_id === id) && !each.fresh && !each.accepts
    && speaksOfAccepting(each.answer) && mayMean(each.answer, [{ name, words: pointNow(next[name]).risk.risk }]).length > 0);
  for (const { node, read: each, anew, left = false, claims = false, under } of spoken) {
    const settles = each.tag === 'resolved' && anew !== false;
    const name = settles || left || claims ? recordedAs(next, each, [], known) : undefined;
    if (name === undefined || !isOpen(next[name]) || skip(name)) continue;
    const words = clipWords(pointNow(next[name]).risk.risk, 100);
    const last = next[name].findLast(one => !['said', 'seen'].includes(one.is));
    if (!settles && last.is === 'reopened' && last.because === TAKEN_BACK) {
      told.add(name);
      notes.push(`"${words}" stays open: the person took back that they accepted it. Send it as open`);
      continue;
    }
    if (answeredBefore(node, under, name)) {
      if (under === undefined && !settles) notes.push(`"${words}" stays open until the person answers the question printed for it`);
      if (under !== undefined || !settles) continue;
    }
    const shows = each.proof !== undefined || each.answered !== undefined;
    const why = !settles || !shows ? (isHarm(harmOf(next[name])) ? ': it could harm somebody, and nothing shows that it is settled. Send what shows it as its proof, or ' : '. To close it, ')
      : each.answered !== undefined ? `, since what ${node} sent does not settle it: the answer it names is not the person's latest about it, accepted it before a send-back, or was asked for in less than there is to read. To close it, `
        : `, since the proof ${node} sent does not settle it: ${pointNow(next[name]).risk.left === 'choice' ? 'a choice needs no_choice beside its proof, in one item' : 'it is in other words, and another item of the list says the point itself'}. To close it, `;
    notes.push(`"${clipWords(pointNow(next[name]).risk.risk, 100)}" stays open${why}${asking(node)(name)}`);
  }
  return Object.keys(next).some(name => next[name] !== points[name]) ? next : null;
}

/** Whether the decision `item` is an answer a person gave, with a question's id unless `asked` is false. */
const isPersons = (item, asked = true) => isPlainObject(item) && (!asked || typeof item.question_id === 'string') && (item.by ?? 'operator') === 'operator' && byPerson(item) && !answeredByHost(item) && !isChangeRecord(item);

/**
 * Whether the question of `item` names the recorded point `point`: by its name
 * or its words (`namesPoint`), and by an issue's number where the point is the
 * one that number means now and the question holds no other's words.
 */
function namesRecorded(item, point, { points, others, check, numbered }) {
  const id = numberIn(point.point ?? '');
  const issue = check.findings?.get(id);
  const { point: name, ...inWords } = point;
  if (id === null || issue === undefined) return namesPoint(item, point, others);
  // A name given beside the number is that point's alone, whatever the number means now.
  if (name !== `finding-${id}` && asksAbout(String(item.question_id ?? ''), name)) return true;
  if (namesPoint(item, inWords, others)) return true;
  const elsewhere = Object.keys(points).some(other => other !== name && numberIn(other) === id && namesPoint(item, { risk: pointNow(points[other]).risk.risk, earlier: wordingsOf(points[other]) }, others));
  return !elsewhere && bearerOf(points, issue, check) === name && namesPoint(item, { ...point, point: `finding-${id}` }, others, { numbered });
}

/** The answer `item` of step `node` as an entry holds it. */
function givenIn(node, item) {
  const id = String(item.question_id);
  const accepts = saysAccept(item) && (id.includes('-findings-') || listOf(item.chosen).includes('accept-risk'));
  const asked = oneLine(item.question);
  return { node, attempt: attemptOf(item), question_id: id, ...(roundNumber(item) === null ? {} : { round: roundNumber(item) }), ...(asked === '' ? {} : { question: asked }), answer: givenAs(item), ...(accepts ? { accepts } : {}) };
}

/**
 * What the answer `given` says of accepting a risk in a person's own words: the
 * acceptance it is, `{accepts, question, typed}`, as recorded or read against the
 * checkpoints `asked` shows, or `{doubt}`, the names of the points to ask about.
 * An answer to a question of the step's own, asked while it runs or about a
 * finding, is read against the points that question holds; where it holds none,
 * as the checkpoint's own text does not, it is read as any other. With no checkpoint
 * waiting and the one before or after the step answered, it is too `late` for any.
 * A sentence that refuses a risk is read first (`refusal`), against the record `now`
 * with this write's acceptances in it, and never accepts one.
 * It is one only where the question recorded with it holds the words the point
 * has now: another write may have changed them since the person read them.
 */
function typedAt(points, given, item, at, now) {
  const was = Object.values(points).flat().find(each => each.is === 'answer' && each.typed !== undefined && sameId(each, given) && each.answer === given.answer);
  if (was !== undefined) return { ...(was.accepts ? { accepts: true } : {}), question: was.question, typed: was.typed };
  if (at === null || given.accepts || typeof item.answer !== 'string' || !(speaksOfAccepting(item.answer) || speaksOfRefusing(item.answer)) || listOf(item.chosen).length > 0) return {};
  const { plain } = at;
  const [answer, asked] = [plain(item.answer), plain(item.question ?? '')];
  const recorded = name => pointNow(points[name]).risk.risk;
  const wordsOf = name => plain(recorded(name));
  const holds = (question, name) => holdsTitle({ question }, wordsOf(name), wordingsOf(points[name]).map(risk => ({ risk: plain(risk) })));
  const open = Object.keys(points).filter(name => isOpen(points[name])).map(name => ({ name, words: wordsOf(name) }));
  const inDoubt = listed => { const names = mayMean(answer, listed); return names.length > 0 ? { doubt: names } : {}; };
  const lists = ({ name }) => hasListed(points[name], item.question, plain);
  const refused = refusal(points, now, { answer, question: item.question, plain });
  if (refused !== null) return refused;
  const shown = open.filter(lists);
  // The one risk the sentence says whole is meant wherever it is recorded.
  const whole = acceptedInWords(answer, open, open.map(each => each.words));
  const named = whole === null ? [] : [whole];
  const finding = given.question_id.includes('-findings-');
  const own = finding || (at.asked.length === 0 && at.running) ? open.filter(({ name }) => holds(asked, name)) : [];
  if (own.length > 0) {
    const name = acceptedInWords(answer, own, own.map(each => each.words));
    // It held the words of the record, with `~` for the path in them.
    return name === null ? inDoubt(own) : { accepts: true, question: asked.replace(wordsOf(name), () => recorded(name)), typed: name };
  }
  if (at.asked.length === 0) {
    const late = at.late ? { late: true } : {};
    if (named.length > 0) return { doubt: named, ...late };
    return at.late && item.as_recommended !== true && opensAccepting(answer) ? { ...inDoubt(saysRisk(answer) ? open : shown), ...late } : {};
  }
  const shows = name => linesIn(asked).some(question => holds(question, name));
  const doubt = new Set();
  for (const { listed: names, open: all } of at.asked) {
    const words = all.map(plain);
    const listed = names.filter(each => points[each] !== undefined).map(each => ({ name: each, words: wordsOf(each) }));
    const name = acceptedInWords(answer, listed, words);
    if (name !== null && shows(name)) return { accepts: true, question: recorded(name), typed: name };
    // One the question showed in full and another write has changed since may only be counted there now.
    const counted = shown.filter(each => !names.includes(each.name));
    // Under the id of a finding, only what its question showed is meant.
    const meant = finding ? shown : [...listed, ...counted];
    // An ordinary answer that holds the word "accept" is about no risk its question does not list.
    (whole === null ? mayMean(answer, saysRisk(answer) ? meant : meant.filter(lists)) : named).forEach(each => doubt.add(each));
  }
  return doubt.size > 0 ? { doubt: [...doubt] } : {};
}

/** Whether a checkpoint that waited on the step `node`, or one that step waited on, by whatever steps between, has its answer. */
function closedBeside(nodes, node) {
  const waits = (id, on, seen = new Set()) => !seen.has(id) && listOf(seen.add(id) && nodes[id]?.needs).some(each => each === on || waits(each, on, seen));
  return Object.keys(nodes).some(id => nodes[id]?.kind === 'gate' && nodes[id].status === 'completed' && (waits(id, node) || waits(node, id)));
}

/** The lines of a question as each can list a risk: whole and, where a session wrote them as one, by their dashes, without what would change. */
const linesIn = question => question.split('\n').flatMap(line => [line, ...line.split(/(?:^|\s)- (?=\S)/)]).flatMap(line => [line, line.split(' \u2192 ')[0]]).map(line => line.trim().replace(/^- /, ''));

/** Whether `question` lists the point of `entries` in any words it has had, both as `plain` writes them: one that only quotes it does not. */
function hasListed(entries, question, plain) {
  const own = wordingsOf(entries).map(risk => ({ risk: plain(risk) }));
  const lines = linesIn(plain(question ?? ''));
  return own.some(({ risk }) => lines.some(line => holdsTitle({ question: line }, risk, own)));
}

/**
 * What the typed `answer` says of taking an acceptance back: `{question,
 * typed}`, the one point it refuses that was accepted, by the record `points`
 * before this write or by an answer of this write (`now`);
 * `{doubt}`, the ones it may be about, in which nothing changes; `{}` where it
 * only refuses what is open anyway; or null, where it is to be read as an
 * acceptance.
 */
function refusal(points, now, { answer, question, plain }) {
  if (!speaksOfRefusing(answer)) return null;
  const recorded = name => pointNow(points[name] ?? now[name]).risk.risk;
  const lists = ({ name }) => hasListed(now[name], question, plain);
  // The words the person read are those before this write, or what it changed them to.
  const [all, anew] = [points, now].map(on => Object.keys(now).map(name => ({ name, words: plain(pointNow(on[name] ?? now[name]).risk.risk) })));
  // A risk can be that something is not accepted, and be accepted in those words.
  if ([all, anew].some(each => acceptedInWords(answer, each, each.map(({ words }) => words)) !== null)) return null;
  const before = name => points[name] ?? [];
  const accepted = all.filter(({ name }) => pointNow(now[name]).by.is === 'accepted' || (before(name).length > 0 && pointNow(before(name)).by.is === 'accepted')
    || now[name].slice(before(name).length).some(each => each.is === 'answer' && each.accepts));
  const own = all.filter(lists);
  const name = [all, anew].map(each => refusedInWords(answer, each, own.length === 1 ? own[0].name : null)).find(each => each !== null) ?? null;
  if (name !== null) return accepted.some(each => each.name === name) ? { question: recorded(name), typed: name } : {};
  const doubt = mayMean(answer, saysRisk(answer) ? accepted : accepted.filter(lists));
  const open = onlyRefuses(answer) ? [] : mayMean(answer, all.filter(each => isOpen(now[each.name]) && (saysRisk(answer) || lists(each))));
  return doubt.length + open.length > 0 ? { doubt: [...doubt, ...open] } : {};
}

/** The name of a cause, as the steps' lists hold it, whether given by its words or its name. */
const causeKey = cause => (CAUSE_NAME.test(cause) ? cause : causeName(cause));

/** The open points of `points` one way to mend settles together with `name`, that one first. */
function sameFixAs(points, name) {
  const causeOf = each => { const { cause } = pointNow(points[each]).risk; return cause === undefined ? cause : causeKey(cause); };
  const cause = causeOf(name);
  return [name, ...(cause === undefined ? [] : Object.keys(points).filter(each => each !== name && isOpen(points[each]) && causeOf(each) === cause))];
}

/** Tells the session of an acceptance that closes no marked point, or not one it names. */
function tellSession({ points, next, answers, others, notes, asking, told, skip }) {
  const quoted = words => `"${clipWords(words, 100)}"`;
  const open = Object.keys(points).filter(name => isOpen(next[name]));
  for (const { node, question_id: id, names } of answers.filter(each => each.accepts && each.fresh)) {
    const raised = Object.keys(next).filter(name => isOpen(next[name]) && names(named(name, next[name]), next));
    for (const name of raised) {
      if (skip(name)) continue;
      const back = next[name].findLast(each => each.is === 'answer');
      if (back?.typed === name && !back.accepts) {
        told.add(name);
        notes.push(`${quoted(pointNow(next[name]).risk.risk)} stays open: the person accepted it under ${id} and took that back under ${back.question_id}`);
        continue;
      }
      notes.push(`a person accepted a risk under ${id} on ${node}, and ${quoted(pointNow(next[name]).risk.risk)} stays open: the question did not hold all there is to read of it. To close it, ${asking(node)(name)}`);
    }
    // A risk accepted under this very id, with no name, is the answer's own words.
    if (raised.length || others.some(point => (point.point !== undefined || point.accepted !== id) && names(point, next))) continue;
    if (open.length && !skip(open[0])) {
      notes.push(`the answer under ${id} on ${node} accepts a risk and its question names no point, so these stay open: ${open.slice(0, 3).map(name => quoted(pointNow(next[name]).risk.risk)).join(', ')}${open.length > 3 ? ` and ${open.length - 3} more` : ''}. To close one, ${asking(node)(open[0])}`);
    }
  }
}

/** A run as every display of its points reads it: each point on the record stands once, as it is now, at the step that spoke of it last; every other item stays as recorded. */
export function asShown(doc) {
  const points = pointsIn(doc);
  if (Object.keys(points).length === 0) return doc;
  const summaries = { ...(isPlainObject(doc.node_summaries) ? doc.node_summaries : {}) };
  const check = { node: doc.verification_context?.node, findings: findingsIn(doc), cycle: doc.verification_context?.cycle };
  const items = Object.entries(points).map(([name, entries]) => ({ name, ...itemOf(name, entries) }));
  for (const node of new Set([...Object.keys(summaries), ...items.map(each => each.node)])) {
    const entry = isPlainObject(summaries[node]) ? summaries[node] : {};
    const own = new Map(items.filter(each => each.node === node).map(each => [each.name, each.item]));
    const risks = typeof entry.risks === 'string' ? [entry.risks] : listOf(entry.risks);
    const reads = risks.map(pointOf);
    const kept = risks.flatMap((item, index) => {
      const name = item?.[RECORDED] ? item.point : reads[index] === null ? undefined : recordedAs(points, reads[index], besideOf(points, reads.filter(Boolean), reads[index], check), check);
      if (name === undefined) return [item];
      const here = own.get(name);
      own.delete(name);
      return here === undefined ? [] : [here];
    });
    if (kept.length !== risks.length || own.size > 0 || kept.some((item, index) => item !== risks[index])) summaries[node] = { ...entry, risks: [...kept, ...own.values()] };
  }
  return { ...doc, node_summaries: summaries };
}

/** The summary of step `node` with every open point on the record among its risks, whichever step spoke of it last: a person can have accepted any of them there. */
export function withOpenPoints(doc, node) {
  const items = Object.entries(pointsIn(doc)).filter(([, entries]) => isOpen(entries)).map(([name, entries]) => itemOf(name, entries));
  const shown = asShown(doc).node_summaries?.[node];
  return items.length === 0 ? shown : { ...shown, risks: [...listOf(shown?.risks), ...items.filter(each => each.node !== node).map(each => each.item)] };
}

/** The point `name` as the item of a step's list, `{node, item}`. */
function itemOf(name, entries) {
  const { open, by, said, risk, harm } = pointNow(entries);
  const { risk: words, change, settled_by: settler } = risk;
  const item = by.is === 'accepted' && !open ? { risk: words, tag: 'tradeoff', ...(change === undefined ? {} : { change }), ...(settler === undefined ? {} : { settled_by: settler }), accepted: by.question_id } : risk;
  return { node: open ? said.node : by.node, item: { ...item, point: name, ...(harm === undefined ? {} : { harm }), [RECORDED]: true } };
}

/** The open points on the record that stand at none of `steps`, `[{node, item}]`; one a step gave as a reason to stop there is open here. */
export const openBeside = (doc, steps) => Object.entries(pointsIn(doc)).filter(([, entries]) => isOpen(entries)).map(([name, entries]) => itemOf(name, entries))
  .filter(({ node }) => !steps.includes(node)).map(({ node, item }) => ({ node, item: item.tag === 'stop' ? { ...item, tag: 'open' } : item }));

/** Every wording the point `read` has had on the record. */
export const recordedWords = (doc, read) => { const points = pointsIn(doc); return wordingsOf(points[recordedAs(points, read)] ?? []); };

/** The open points on the record that the question of the answer `item` names. */
export function openNamed(doc, item) {
  const points = Object.entries(pointsIn(doc)).map(([name, entries]) => ({ ...named(name, entries), open: isOpen(entries) }));
  return points.filter(point => point.open && namesPoint(item, point, points));
}

/** The words of each open point on the record, by its name. */
export const openWords = doc => new Map(Object.entries(pointsIn(doc)).filter(([, entries]) => isOpen(entries)).map(([name, entries]) => [name, pointNow(entries).risk.risk]));

/** The open points a check is given by name, so that it can say which one a fix of its own settles too: all but those the issues it has now are. */
export const beforeCheck = doc => [...openWords(doc)].filter(([name]) => findingsIn(doc).get(numberIn(name))?.fixed !== false).map(([point, risk]) => ({ point, risk }));

/** Whether the point `name` is on the record and open. */
export const isOpenPoint = (doc, name) => isOpen(pointsIn(doc)[name] ?? []);

/**
 * The record of `doc` with a `seen` for each open point a person read at the
 * checkpoint `gate` of a driven run, `{points, read}`: `text`, the question as it
 * was kept, lists the point in the words it has now, which are no other open
 * point's, and `asked`, the open risks of that question, gave it no lesser harm
 * and no lesser weight. The home folder compares as `~`. One read before and
 * said in no other words since needs no second entry, so a second call adds nothing.
 */
export function withSeen(doc, { gate, text, asked }) {
  const points = pointsIn(doc);
  const attempt = attemptOf(nodesOf(doc)[gate]);
  const lines = withoutHome(text).split('\n').filter(line => line.startsWith('- ')).map(line => line.slice(2));
  const open = Object.keys(points).filter(name => isOpen(points[name]));
  const wordsOf = name => withoutHome(pointNow(points[name]).risk.risk);
  const unnamed = asked.filter(each => !Object.hasOwn(points, each?.point)).map(each => withoutHome(each?.risk));
  const isRead = name => {
    const [entries, words, then] = [points[name], wordsOf(name), asked.find(each => each?.point === name)];
    const before = seenBefore(doc, name, gate);
    if (then === undefined || (before !== null && !before.reworded) || entries.some(each => each.is === 'seen' && each.node === gate && each.attempt === attempt)) return false;
    const others = [...wordingsOf(entries).map(withoutHome).filter(each => itemKey(each) !== itemKey(words)), ...open.map(wordsOf), ...unnamed].map(risk => ({ risk }));
    const harm = harmOf(entries);
    return lines.some(question => holdsTitle({ question }, words, others)) && (!isHarm(harm) || stronger(then.harm, harm) === then.harm) && weightRank(pointNow(entries).risk) >= weightRank(then);
  };
  const read = open.filter(isRead);
  return { points: { ...points, ...Object.fromEntries(read.map(name => [name, [...points[name], { is: 'seen', node: gate, attempt }]])) }, read };
}

/** How much a point holds up, the most first. */
const weightRank = ({ holds }) => (holds === undefined ? RISK_HOLDS.length : RISK_HOLDS.indexOf(holds));

/** Whether the name `name` is on the record. */
export const isRecorded = (doc, name) => Object.hasOwn(pointsIn(doc), name);

/** How a person read the open point `name` at a checkpoint before `gate` since it was last opened: null for not at all, else whether its words are others now. */
export function seenBefore(doc, name, gate) {
  const entries = pointsIn(doc)[name] ?? [];
  const order = frozenIds(nodesOf(doc));
  // The run's closing checkpoint is no step of the graph and comes after every one.
  const at = entries.findLastIndex(each => each.is === 'seen' && (!order.includes(gate) || order.indexOf(each.node) < order.indexOf(gate)));
  if (at <= lastIndex(entries, OPENING)) return null;
  const [then, now] = [pointNow(entries.slice(0, at)).risk, pointNow(entries).risk];
  // Read as less, it was not read as what it holds up now.
  return weightRank(now) < weightRank(then) ? null : { reworded: itemKey(then.risk) !== itemKey(now.risk) };
}
