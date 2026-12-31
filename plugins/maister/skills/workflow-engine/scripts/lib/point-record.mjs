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
 * An unmarked point has no record and is read from the steps' summaries.
 */
import { RISK_HOLDS, answeredByHost, attemptNumber, clipWords, isChangeRecord, itemKey, oneLine, pointName, roundNumber } from './items.mjs';
import { byPerson, saysAccept } from './open-points.mjs';
import { frozenIds } from './question-triage.mjs';
import { findingsIn, namesFinding } from './risk-weight.mjs';
import { RECORDED, answerFound, askAbout, fixedBy, isHarm, isToSettle, lastWords, namesPoint, pointOf, sameMatter, stronger } from './settled-points.mjs';
import { isPlainObject } from './state-read.mjs';

/** The entries that open a point, that close it, and that change neither. */
export const OPENING = ['raised', 'reopened'];
export const CLOSING = ['accepted', 'answered', 'settled'];
export const ASIDE = ['said', 'answer', 'seen'];
/** The keys of an entry that are about the entry and not about the point. */
const OWN = ['is', 'node', 'attempt', 'because', 'question_id', 'round', 'question', 'accepts', 'issue', 'cycle', 'verdict'];

const lastIndex = (entries, kinds) => entries.findLastIndex(each => kinds.includes(each.is));
/** Whether the point of `entries` is open. */
export const isOpen = entries => !CLOSING.includes(entries.findLast(each => !ASIDE.includes(each.is))?.is);

/** What the point of `entries` is now: `{open, by, said, risk, harm}`, `by` the entry that made it so, `said` the one that holds its latest words and marks, `risk`. */
export function pointNow(entries) {
  const open = isOpen(entries);
  const by = entries[lastIndex(entries, open ? OPENING : CLOSING)] ?? entries.at(-1);
  const said = entries.findLast(each => (open || by.risk === undefined ? ['raised', 'said'] : [by.is]).includes(each.is)) ?? by;
  return { open, by, said, risk: Object.fromEntries(Object.entries(said).filter(([key]) => !OWN.includes(key))), harm: harmOf(entries) };
}

const harmOf = entries => entries.reduce((harm, each) => stronger(harm, each.harm), undefined);
/** Every wording the point has had. */
export const wordingsOf = entries => [...new Set(entries.flatMap(each => [each.risk, each.issue]).filter(Boolean))];

/** The number of the check's issue a recorded name was given for, or null: `finding-2`, and `finding-2-2` once that number came back for another fault. */
const numberIn = name => { const found = /^finding-([1-9]\d*)(?:-\d+)?$/.exec(name); return found === null ? null : Number(found[1]); };

/** Whether the point of `entries` has had the words `words`, in the entries from `from` on. */
const hasWords = (entries, words, from = 0) => wordingsOf(entries.slice(Math.max(0, from))).some(each => itemKey(each) === itemKey(words));

/**
 * The name of the point the check's issue `issue` is, or undefined. A number
 * comes back for another fault, so it says nothing alone: the issue is the
 * point that has had its words, else the latest one of its number where the
 * check has gone on to a later cycle since, whose merge gives a number again
 * only to the same fault (`findings-merge.mjs`).
 */
function bearerOf(points, issue, cycle) {
  const own = Object.keys(points).filter(name => numberIn(name) === issue.id);
  const known = own.at(-1) === undefined ? undefined : points[own.at(-1)].findLast(each => each.cycle !== undefined)?.cycle;
  return own.findLast(name => hasWords(points[name], String(issue.description ?? ''))) ?? (known !== undefined && cycle > known ? own.at(-1) : undefined);
}

/**
 * The name `read` is on the record under, or undefined: its own, else that of a
 * point in the same words. One named by an issue's number is that issue's
 * (`bearerOf`), read against `check`, the check's `{findings, cycle}`; in doubt
 * it is another point. `beside` names the other points of the same list.
 */
export function recordedAs(points, read, beside = [], check = {}) {
  const number = namesFinding(read.point) ? numberIn(read.point) : null;
  if (number === null && read.point !== undefined && Object.hasOwn(points, read.point)) return read.point;
  const inWords = names => names.findLast(name => hasWords(points[name], read.risk));
  if (number !== null) {
    const issue = check.findings?.get(number);
    const own = inWords(Object.keys(points).filter(name => numberIn(name) === number));
    const same = own ?? (issue === undefined ? undefined : bearerOf(points, issue, check.cycle));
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
  return name !== undefined && numberIn(name) === number && bearerOf(points, issue, check.cycle) !== name;
}

/** Whether two entries are one question's answer; words one of them leaves out tell nothing. */
const sameAnswer = (entry, answer) => ['node', 'question_id', 'attempt', 'round'].every(key => (entry[key] ?? null) === (answer[key] ?? null))
  && [entry, answer].some(each => each.question === undefined || itemKey(each.question) === itemKey(entry.question ?? answer.question) && itemKey(each.question) === itemKey(answer.question ?? entry.question));

/**
 * `points` with what one write says added, a new map with new lists where it
 * says something:
 *
 * - `sayings`, what steps say of their points, `{node, attempt, read, anew,
 *   left?, first?, heard?, trusted?, verdict?}`: `anew` false for an item its step had already sent in
 *   this attempt, undefined where only the record can tell, `left` for a harm sent as anything but open and settled by
 *   nobody, `first` false where its step had listed the point before, `heard` true
 *   where any step had, so that its issue's number may be an earlier one's, `trusted`
 *   for what a finished sub-run brings, judged there, `verdict` what
 *   marks the check's own word, so that it is said once.
 * - `answers`, the answers of persons that stand, `{node, attempt, question_id,
 *   round?, question?, accepts?, fresh, names}`: `accepts` true for an
 *   acceptance, absent for any other answer; `fresh` when this write records it, `names(point)` whether its question names the point, `names(point, points)`.
 * - `fixed(name, points)`, what settles a point the check now records as fixed, or undefined.
 * - `ended(entry, name)`, why an answer that closed a point does not stand any more, or null.
 *
 * In the order that keeps a point open where one write says both: what ended,
 * what is raised, the answers, then what is settled. An answer recorded in the
 * write that raises a known point with another change or a graver harm was given
 * for less, and stands before it.
 */
export function withEntries(points, { sayings = [], answers = [], fixed = () => undefined, ended = () => null, check = {} }) {
  const next = { ...points };
  const add = (name, entry) => { next[name] = [...(next[name] ?? []), entry]; };
  // An answer put back in another's place stands where its question first stood.
  const since = entries => {
    const given = [];
    entries.forEach((each, index) => {
      if (each.is !== 'answer') return;
      const same = given.find(other => sameAnswer(other.answer, each));
      if (same === undefined) given.push({ answer: each, index });
      else same.answer = each;
    });
    return given.filter(({ index }) => index > lastIndex(entries, ['raised'])).map(({ answer }) => answer);
  };
  // The acceptance that closes the point: no other answer was given later.
  const accepting = name => {
    const given = since(next[name]);
    const standing = given.slice(given.findLastIndex(each => each.accepts !== true) + 1);
    return answers.find(answer => answer.accepts && answer.names(named(name, next[name]), next) && standing.some(each => sameAnswer(each, answer)));
  };
  const reopen = (name, { node, attempt }, because) => {
    const other = accepting(name);
    if (other === undefined) add(name, { is: 'reopened', node, attempt, because });
    else accept(name, other);
  };
  // In the words its step accepts it in, where it says so itself.
  const accept = (name, { node, attempt, question_id }) => {
    const own = sayings.find(each => each.node === node && each.read.accepted === question_id && nameOf(each) === name);
    add(name, { is: 'accepted', node, attempt, question_id, ...(own === undefined ? {} : { risk: oneLine(own.read.risk), ...(own.read.change === null ? {} : { change: own.read.change }) }) });
  };

  for (const name of Object.keys(points)) {
    const { open, by } = pointNow(points[name]);
    const because = open || !['accepted', 'answered'].includes(by.is) ? null : ended(by, name);
    if (because !== null) reopen(name, by, because);
  }

  const nameOf = ({ read, node }) => recordedAs(next, read, besideOf(next, sayings.filter(each => each.node === node).map(each => each.read), read, check), check);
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
    if (issue === undefined || (name === undefined ? heard && !same : bearerOf(next, issue, check.cycle) !== name)) return {};
    return { ...(words === '' || same ? {} : { issue: words }), ...(check.cycle === undefined ? {} : { cycle: check.cycle }) };
  };
  /** Adds the answers this write is the first to record of the point `name`. */
  const answered = name => {
    const first = begun.get(name);
    for (const { fresh, names, ...answer } of answers) {
      // An answer its step gave before it first listed the point was about it too.
      if (!fresh && !(first?.node === answer.node && first.attempt === answer.attempt)) continue;
      const held = next[name].findLast(each => each.is === 'answer' && sameAnswer(each, answer));
      if ((held !== undefined && held.accepts === answer.accepts) || !names(named(name, next[name]), next)) continue;
      add(name, { is: 'answer', ...answer });
      if (!answer.accepts && pointNow(next[name]).by.is === 'accepted' && accepting(name) === undefined) reopen(name, answer, 'the person answered otherwise since');
    }
  };
  for (const saying of sayings) {
    const { node, attempt, read, anew, left = false, verdict = {} } = saying;
    if (!isToSettle(read) && !left && read.accepted === undefined) continue;
    const name = nameOf(saying);
    const entry = { node, attempt, ...sayingOf(read), ...ofCheck(name, saying), ...verdict };
    if (name === undefined) {
      if (!isHarm(read.harm) && read.left !== 'choice') continue;
      const wanted = read.point ?? pointName(read);
      let free = wanted;
      for (let count = 2; Object.hasOwn(next, free); count += 1) free = `${wanted}-${count}`;
      if (saying.first !== false) begun.set(free, saying);
      add(free, { is: 'raised', ...entry });
      continue;
    }
    if (read.accepted !== undefined || !(anew ?? !repeats(name, saying))) continue;
    const { open, by, risk, harm } = pointNow(next[name]);
    const from = lastIndex(next[name], ['raised']);
    const changes = next[name].slice(from).map(each => each.change).filter(Boolean).map(itemKey);
    const other = !left && read.change !== null && changes.length > 0 && !changes.includes(itemKey(read.change));
    const graver = stronger(harm, read.harm) !== harm;
    // Not sent as open, it raises nothing but a graver harm; of an open point its words are known from here.
    if (left && !open && !graver) continue;
    // What a person closed knowing it is no news; what a proof settled is, since a step says it is still there.
    const known = !graver && hasWords(next[name], read.risk, from) && (read.change === null || changes.includes(itemKey(read.change)));
    if (!open && by.is !== 'settled' && known) {
      if (verdict.verdict) add(name, { is: 'said', ...entry });
      continue;
    }
    if (!open || other || graver) {
      if (other || graver) answered(name);
      add(name, { is: 'raised', ...entry, ...(open && risk.left === 'choice' && read.no_choice === undefined ? { left: 'choice' } : {}) });
    // What a step leaves out of a point still open stands as it was last said.
    } else if (!repeats(name, saying, from) || verdict.verdict) add(name, { is: 'said', ...risk, ...entry, ...(left && risk.change !== undefined ? { change: risk.change } : {}) });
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
      if (trusted || since(next[name]).some(each => each.node === read.answered.step && each.question_id === read.answered.question_id)) add(name, { is: 'answered', ...entry });
    // A choice is a person's to settle, unless a reading says why it was none.
    } else if (read.proof !== undefined && (risk.left !== 'choice' || read.no_choice !== undefined)) add(name, { is: 'settled', ...entry });
  }
  for (const name of Object.keys(next)) {
    const how = isOpen(next[name]) ? fixed(name, next) : undefined;
    if (how !== undefined) add(name, { is: 'settled', ...how, risk: pointNow(next[name]).risk.risk, tag: 'resolved' });
  }
  return next;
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
export function recordPoints(typed, { held, before, sent = {}, adopts, check, read, notes }) {
  const nodes = nodesOf(typed);
  const points = pointsIn(typed);
  const summaries = isPlainObject(typed.node_summaries) ? typed.node_summaries : {};
  // The same words are the same thing said, also once the step names the point; a proof is one whatever marks the point has got since.
  const said = each => JSON.stringify(each?.tag === 'resolved' ? [each.risk, each.change, each.proof, each.answered] : { ...each, point: undefined });
  const known = check.node === null ? {} : { findings: check.findings, cycle: Number.isInteger(check.cycle) ? check.cycle : undefined };
  const heldBy = node => listOf(held[node]?.risks).map(pointOf).filter(was => was !== null);
  const heard = each => frozenIds(nodes).some(node => heldBy(node).some(was => itemKey(was.risk) === itemKey(each.risk)));
  const spoken = frozenIds(nodes).flatMap(node => {
    const attempt = attemptOf(nodes[node]);
    const listed = each => heldBy(node).some(was => sameMatter(was, each));
    // The verdict comes before what its step says: a proof sent with it still settles the point. It is said once, by the first write after it.
    const verdict = node !== check.node ? [] : check.points.filter(({ mark }) => isHarm(mark.harm) || mark.left === 'choice').flatMap(({ name, risk, change, mark, accepted }) => {
      const read = { risk, tag: 'open', change: change ?? null, point: name, ...mark, ...(accepted === undefined ? {} : { accepted }) };
      const as = recordedAs(points, read, [], known);
      if (as !== undefined && points[as].some(each => each.node === node && each.attempt === attempt && each.cycle === (known.cycle ?? 0) && each.verdict === true)) return [];
      return [{ node, attempt, anew: true, first: accepted !== undefined || !listed(read), read, verdict: { cycle: known.cycle ?? 0, verdict: true } }];
    });
    const items = isPlainObject(sent[node]) && Object.hasOwn(sent[node], 'risks') ? [sent[node].risks].flat().map(pointOf).filter(each => each !== null) : [];
    if (items.length === 0) return verdict;
    // The list a step sent back still holds is its earlier attempt's, until it has finished again.
    const had = heldBy(node).map(said);
    const sure = attempt === 1 || before[node] === 'completed';
    // As the writer judged it, an item the patch sent; one the engine added, reopened or carried over is no step's word.
    const own = each => items.find(item => itemKey(item.risk) === itemKey(each.risk)) ?? items.find(item => item.point !== undefined && item.point === each.point);
    return [...verdict, ...listOf(summaries[node]?.risks).map(pointOf).filter(each => each !== null && own(each) !== undefined).map(each => ({
      node, attempt, read: each, anew: !had.includes(said(each)) || (sure ? false : undefined), trusted: adopts === node, first: !listed(each), heard: heard(each),
      // One the writer opened again was not sent as open.
      left: each.accepted === undefined && !isToSettle(own(each)) && (isToSettle(each) || (isHarm(each.harm) && ['tradeoff', 'followup'].includes(each.tag))),
    }))];
  });
  // A marked point an older version left in a summary alone is recorded before a write that speaks of it, or sends its step's list anew.
  const rewritten = node => JSON.stringify(listOf(summaries[node]?.risks)) !== JSON.stringify(listOf(held[node]?.risks));
  const sayings = [...lastWords({ ...typed, node_summaries: held })
    .filter(({ node, risk, harm }) => isToSettle(risk) && (isHarm(harm) || risk.left === 'choice') && recordedAs(points, risk, [], known) === undefined && (rewritten(node) || spoken.some(each => sameMatter(each.read, risk))))
    .map(({ node, risk, harm }) => ({ node, attempt: attemptOf(nodes[node]), anew: true, first: false, heard: true, read: { ...risk, ...(harm === undefined ? {} : { harm }) } })), ...spoken];
  if (Object.keys(points).length === 0 && !sayings.some(({ read: each, left }) => (isToSettle(each) || left || each.accepted !== undefined) && (isHarm(each.harm) || each.left === 'choice'))) return null;

  // One under a number that came back for another fault is no second point beside the one in its words.
  const past = each => { const issue = namesFinding(each.point) ? check.findings.get(numberIn(each.point)) : undefined; return issue !== undefined && itemKey(String(issue.description ?? '')) !== itemKey(each.risk); };
  const others = [...lastWords(typed).map(each => each.risk).filter(each => !past(each) && recordedAs(points, each, [], known) === undefined), ...Object.entries(points).map(([name, entries]) => named(name, entries))];
  const answers = frozenIds(nodes).flatMap(node => {
    const had = listOf(held[node]?.decisions).filter(isPlainObject).map(item => givenIn(node, item));
    return [...new Map(listOf(summaries[node]?.decisions).filter(isPersons).map(item => {
      const answer = givenIn(node, item);
      return [JSON.stringify([answer.question_id, answer.attempt, answer.round]), { ...answer, item, fresh: !had.some(each => sameAnswer(each, answer) && each.accepts === answer.accepts) }];
    })).values()]
      // An acceptance stands in the attempt it was given in, and no longer.
      .filter(({ accepts, attempt }) => accepts !== true || (attempt === attemptOf(nodes[node]) && nodes[node].status !== 'pending'))
      .map(({ item, ...answer }) => ({ ...answer, names: (point, on) => namesRecorded(item, point, { points: on, others, check: known, numbered: node === check.node }) }));
  });
  const ended = (by, name) => {
    if (by.is === 'accepted' && (nodes[by.node]?.status === 'pending' || attemptOf(nodes[by.node]) !== by.attempt)) return 'its step was sent back';
    if (nodes[by.node]?.kind === 'workflow') return null;
    if (by.is === 'accepted') return answers.some(each => each.accepts && each.node === by.node && each.question_id === by.question_id) ? null : 'the answer that accepted it was replaced';
    const number = numberIn(name);
    return answerFound(typed, by.answered, { ...named(name, points[name]), ...(number === null ? {} : { point: `finding-${number}` }) }, [], { ownWords: true, numbered: number !== null && by.answered.step === by.node }).why ?? null;
  };
  const fixed = (name, on) => {
    const finding = check.findings.get(numberIn(name));
    return finding?.fixed !== true || check.was.get(finding.id)?.fixed === true || bearerOf(on, finding, known.cycle) !== name ? undefined
      : { node: check.node, attempt: attemptOf(nodes[check.node]), proof: fixedBy(finding) };
  };
  const next = withEntries(points, { sayings, answers, ended, fixed, check: known });
  for (const { gate, listed } of read) {
    if (nodes[gate]?.status !== 'completed' || !isPersons(listOf(summaries[gate]?.decisions).findLast(isPlainObject) ?? {}, false)) continue;
    for (const name of listed) if (next[name] !== undefined && isOpen(next[name]) && next[name].length === points[name]?.length) next[name] = [...next[name], { is: 'seen', node: gate, attempt: attemptOf(nodes[gate]) }];
  }
  tellSession({ points, next, answers, others, notes });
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
  if (namesPoint(item, inWords, others)) return true;
  const elsewhere = Object.keys(points).some(other => other !== name && numberIn(other) === id && namesPoint(item, { risk: pointNow(points[other]).risk.risk, earlier: wordingsOf(points[other]) }, others));
  return !elsewhere && bearerOf(points, issue, check.cycle) === name && namesPoint(item, { ...point, point: `finding-${id}` }, others, numbered);
}

/** The answer `item` of step `node` as an entry holds it. */
function givenIn(node, item) {
  const id = String(item.question_id);
  const accepts = saysAccept(item) && (id.includes('-findings-') || listOf(item.chosen).includes('accept-risk'));
  const asked = oneLine(item.question);
  return { node, attempt: attemptOf(item), question_id: id, ...(roundNumber(item) === null ? {} : { round: roundNumber(item) }), ...(asked === '' ? {} : { question: asked }), ...(accepts ? { accepts } : {}) };
}

/** Tells the session of an acceptance that closes no marked point, or not one it names. */
function tellSession({ points, next, answers, others, notes }) {
  const quoted = words => `"${clipWords(words, 100)}"`;
  const open = Object.keys(points).filter(name => isOpen(next[name]));
  for (const { node, question_id: id, names } of answers.filter(each => each.accepts && each.fresh)) {
    const raised = Object.keys(next).filter(name => isOpen(next[name]) && names(named(name, next[name]), next));
    for (const name of raised) notes.push(`a person accepted ${quoted(pointNow(next[name]).risk.risk)} under ${id} on ${node}, and it was sent as open with another change or a graver harm, so it stays open. To close it, ${askAbout(name, pointNow(next[name]).risk.risk, node)}`);
    if (raised.length || others.some(point => names(point, next))) continue;
    if (open.length) notes.push(`the answer under ${id} on ${node} accepts a risk and its question names no point, so these stay open: ${open.slice(0, 3).map(name => quoted(next[name].at(-1).risk ?? name)).join(', ')}${open.length > 3 ? ` and ${open.length - 3} more` : ''}. To close one, ${askAbout(open[0], pointNow(next[open[0]]).risk.risk, node)}`);
  }
}

/** A run as every display of its points reads it: each point on the record stands once, as it is now, at the step that spoke of it last; every other item stays as recorded. */
export function asShown(doc) {
  const points = pointsIn(doc);
  if (Object.keys(points).length === 0) return doc;
  const summaries = { ...(isPlainObject(doc.node_summaries) ? doc.node_summaries : {}) };
  const check = { findings: findingsIn(doc), cycle: doc.verification_context?.cycle };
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
  const rank = ({ holds }) => (holds === undefined ? RISK_HOLDS.length : RISK_HOLDS.indexOf(holds));
  return rank(now) < rank(then) ? null : { reworded: itemKey(then.risk) !== itemKey(now.risk) };
}
