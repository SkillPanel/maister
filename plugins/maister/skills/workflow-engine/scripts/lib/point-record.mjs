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
 * The place in the list is the only order there is: no time is compared. So an
 * answer counts only when its question first stood on the record after the
 * point was last raised, whatever became of that answer since. One given before
 * that and recorded after it counts too: nothing in a run tells the two apart.
 *
 * An unmarked point has no record and is read from the steps' summaries.
 */
import { RISK_HOLDS, answeredByHost, attemptNumber, clipWords, isChangeRecord, itemKey, oneLine, pointName, roundNumber } from './items.mjs';
import { byPerson, saysAccept, tookOption } from './open-points.mjs';
import { frozenIds } from './question-triage.mjs';
import { findingOf, namesFinding } from './risk-weight.mjs';
import { RECORDED, answerFound, askAbout, fixedBy, isHarm, isToSettle, lastWords, namesPoint, pointOf, sameMatter, stronger } from './settled-points.mjs';
import { isPlainObject } from './state-read.mjs';

/** The entries that open a point, that close it, and that change neither. */
export const OPENING = ['raised', 'reopened'];
export const CLOSING = ['accepted', 'answered', 'settled'];
export const ASIDE = ['said', 'answer', 'seen'];
/** The keys of an entry that are about the entry and not about the point. */
const OWN = ['is', 'node', 'attempt', 'because', 'question_id', 'round', 'question', 'accepts'];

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
export const wordingsOf = entries => [...new Set(entries.map(each => each.risk).filter(Boolean))];

/** Words of four letters or more that say nothing about the matter. */
const COMMON_WORDS = new Set(('about after also because been before being both could does each even every from have having here into just like made make many more most must none only other over '
  + 'same should since some still such than that their them then there these they this those very were what when where which while will with without would your').split(' '));

const wordsOf = text => new Set((text.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []).filter(word => !COMMON_WORDS.has(word)).map(word => word.slice(0, 5)));

/** Whether two wordings share a word that says something, by its first five letters; a text with no such word is given the benefit. */
export function sharesWord(one, other) {
  const [first, second] = [wordsOf(one), wordsOf(other)];
  return first.size === 0 || second.size === 0 || [...first].some(word => second.has(word));
}

/** Whether half of the telling words of the shorter of two wordings, and at least two, stand in the other. */
function isNear(one, other) {
  const [first, second] = [wordsOf(one), wordsOf(other)];
  const shared = [...first].filter(word => second.has(word)).length;
  return shared >= 2 && shared * 2 >= Math.min(first.size, second.size);
}

/** The name `read` is on the record under, or undefined: its own, else that of a point in the same words. An issue's number used again for another fault is another point, under the number and a count. `beside` names the other points of the same list. */
export function recordedAs(points, read, beside = []) {
  const own = Object.keys(points).filter(name => name === read.point || (namesFinding(read.point) && name.startsWith(`${read.point}-`)));
  const found = own.findLast(name => !namesFinding(read.point) || wordingsOf(points[name]).some(words => sharesWord(words, read.risk)));
  const apart = name => beside.includes(name) || (namesFinding(name) && namesFinding(read.point));
  return found ?? Object.keys(points).find(name => !apart(name) && wordingsOf(points[name]).some(words => itemKey(words) === itemKey(read.risk)));
}

/** The names of the points the list `reads` holds beside `read`: two names in one step's list are two points, whatever their words. */
const besideOf = (reads, read) => (read.point === undefined ? [] : reads.map(each => each.point).filter(name => name !== undefined && name !== read.point));

/** Whether two entries are one question's answer; words one of them leaves out tell nothing. */
const sameAnswer = (entry, answer) => ['node', 'question_id', 'attempt', 'round'].every(key => (entry[key] ?? null) === (answer[key] ?? null))
  && [entry, answer].some(each => each.question === undefined || itemKey(each.question) === itemKey(entry.question ?? answer.question) && itemKey(each.question) === itemKey(answer.question ?? entry.question));

/**
 * `points` with what one write says added, a new map with new lists where it
 * says something:
 *
 * - `sayings`, what steps say of their points, `{node, attempt, read, anew,
 *   left?, first?, trusted?}`: `anew` false for an item its step had already sent in
 *   this attempt, undefined where only the record can tell, `left` for a harm sent as anything but open and settled by
 *   nobody, `first` false where its step had listed the point before, `trusted`
 *   for what a finished sub-run brings, judged there.
 * - `answers`, the answers of persons that stand, `{node, attempt, question_id,
 *   round?, question?, accepts?, fresh, names}`: `accepts` true for an
 *   acceptance, false for another option taken, absent for a person's own words;
 *   `fresh` when this write records it, `names(point)` whether its question names the point.
 * - `fixed(name, wordings)`, what settles a point the check now records as fixed, or undefined.
 * - `ended(entry, name)`, why an answer that closed a point does not stand any more, or null.
 *
 * In the order that keeps a point open where one write says both: what ended,
 * what is raised, the answers, then what is settled.
 */
export function withEntries(points, { sayings = [], answers = [], fixed = () => undefined, ended = () => null }) {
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
  // The acceptance that closes the point: no other option was taken at a later question.
  const accepting = name => {
    const given = since(next[name]);
    const standing = given.slice(given.findLastIndex(each => each.accepts === false) + 1);
    return answers.find(answer => answer.accepts && answer.names(named(name, next[name])) && standing.some(each => sameAnswer(each, answer)));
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

  const nameOf = ({ read, node }) => recordedAs(next, read, besideOf(sayings.filter(each => each.node === node).map(each => each.read), read));
  const lastSaid = (name, { node, attempt }) => next[name].findLast(each => each.node === node && each.attempt === attempt && each.risk !== undefined);
  const repeats = (name, saying) => {
    const last = lastSaid(name, saying);
    return last !== undefined && Object.entries(sayingOf(saying.read)).every(([key, value]) => JSON.stringify(last[key]) === JSON.stringify(value));
  };
  const begun = new Map();
  for (const saying of sayings) {
    const { node, attempt, read, anew, left = false } = saying;
    if (!isToSettle(read) && !left && read.accepted === undefined) continue;
    const entry = { node, attempt, ...sayingOf(read) };
    const name = nameOf(saying);
    if (name === undefined) {
      if (!isHarm(read.harm) && read.left !== 'choice') continue;
      const wanted = read.point ?? pointName(read);
      let free = wanted;
      for (let count = 2; Object.hasOwn(next, free); count += 1) free = `${wanted}-${count}`;
      if (saying.first !== false) begun.set(free, saying);
      add(free, { is: 'raised', ...entry });
      continue;
    }
    if (left || read.accepted !== undefined || !(anew ?? !repeats(name, saying))) continue;
    const { open, risk, harm } = pointNow(next[name]);
    const other = read.change !== null && risk.change !== undefined && itemKey(read.change) !== itemKey(risk.change);
    if (!open || other || stronger(harm, read.harm) !== harm) add(name, { is: 'raised', ...entry, ...(open && risk.left === 'choice' && read.no_choice === undefined ? { left: 'choice' } : {}) });
    // What a step leaves out of a point still open stands as it was last said.
    else if (!repeats(name, saying)) add(name, { is: 'said', ...risk, ...entry });
  }

  for (const name of Object.keys(next)) {
    const first = begun.get(name);
    for (const { fresh, names, ...answer } of answers) {
      // An answer its step gave before it first listed the point was about it too.
      if (!fresh && !(first?.node === answer.node && first.attempt === answer.attempt)) continue;
      const held = next[name].findLast(each => each.is === 'answer' && sameAnswer(each, answer));
      if ((held !== undefined && held.accepts === answer.accepts) || !names(named(name, next[name]))) continue;
      add(name, { is: 'answer', ...answer });
      if (answer.accepts === false && pointNow(next[name]).by.is === 'accepted' && accepting(name) === undefined) reopen(name, answer, 'another option was taken since');
    }
    const other = isOpen(next[name]) ? accepting(name) : undefined;
    if (other !== undefined) accept(name, other);
  }

  for (const saying of sayings) {
    const { node, attempt, read, anew, trusted = false } = saying;
    const name = nameOf(saying);
    if (name === undefined || !(trusted || (anew ?? !repeats(name, saying)))) continue;
    const { open, by, risk } = pointNow(next[name]);
    const entry = { node, attempt, ...sayingOf(read) };
    if (read.accepted !== undefined) {
      if (open && trusted) accept(name, { node, attempt, question_id: read.accepted });
    } else if (read.tag !== 'resolved' || (!open && by.is !== 'accepted')) continue;
    else if (read.answered !== undefined) {
      if (trusted || since(next[name]).some(each => each.node === read.answered.step && each.question_id === read.answered.question_id)) add(name, { is: 'answered', ...entry });
    // A choice is a person's to settle, unless a reading says why it was none.
    } else if (read.proof !== undefined && (risk.left !== 'choice' || read.no_choice !== undefined)) add(name, { is: 'settled', ...entry });
  }
  for (const name of Object.keys(next)) {
    const how = isOpen(next[name]) ? fixed(name, wordingsOf(next[name])) : undefined;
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
  const spoken = frozenIds(nodes).flatMap(node => {
    const risks = listOf(summaries[node]?.risks);
    const attempt = attemptOf(nodes[node]);
    // The verdict comes before what its step says: a proof sent with it still settles the point.
    const verdict = node !== check.node ? [] : check.points.filter(({ mark }) => isHarm(mark.harm) || mark.left === 'choice')
      .map(({ name, risk, change, mark, accepted }) => ({ node, attempt, anew: true, read: { risk, tag: 'open', change: change ?? null, point: name, ...mark, ...(accepted === undefined ? {} : { accepted }) } }));
    if (!(isPlainObject(sent[node]) && Object.hasOwn(sent[node], 'risks')) && JSON.stringify(risks) === JSON.stringify(listOf(held[node]?.risks))) return verdict;
    // The list a step sent back still holds is its earlier attempt's, until it has finished again.
    const had = listOf(held[node]?.risks).map(item => said(pointOf(item)));
    const sure = attempt === 1 || before[node] === 'completed';
    return [...verdict, ...risks.map(pointOf).filter(each => each !== null).map(each => ({
      node, attempt, read: each, anew: !had.includes(said(each)) || (sure ? false : undefined), trusted: adopts === node, first: !listOf(held[node]?.risks).map(pointOf).some(was => was !== null && sameMatter(was, each)),
      left: isHarm(each.harm) && each.accepted === undefined && ['tradeoff', 'followup'].includes(each.tag),
    }))];
  });
  // A marked point an older version left in a summary alone is recorded before a write that speaks of it, or sends its step's list anew.
  const rewritten = node => JSON.stringify(listOf(summaries[node]?.risks)) !== JSON.stringify(listOf(held[node]?.risks));
  const sayings = [...lastWords({ ...typed, node_summaries: held })
    .filter(({ node, risk, harm }) => isToSettle(risk) && (isHarm(harm) || risk.left === 'choice') && recordedAs(points, risk) === undefined && (rewritten(node) || spoken.some(each => sameMatter(each.read, risk))))
    .map(({ node, risk, harm }) => ({ node, attempt: attemptOf(nodes[node]), anew: true, first: false, read: { ...risk, ...(harm === undefined ? {} : { harm }) } })), ...spoken];
  if (Object.keys(points).length === 0 && !sayings.some(({ read: each, left }) => (isToSettle(each) || left || each.accepted !== undefined) && (isHarm(each.harm) || each.left === 'choice'))) return null;

  const others = [...lastWords(typed).map(each => each.risk).filter(each => recordedAs(points, each) === undefined), ...Object.entries(points).map(([name, entries]) => named(name, entries))];
  const answers = frozenIds(nodes).flatMap(node => {
    const had = listOf(held[node]?.decisions).filter(isPlainObject).map(item => givenIn(node, item));
    return [...new Map(listOf(summaries[node]?.decisions).filter(isPersons).map(item => {
      const answer = givenIn(node, item);
      return [JSON.stringify([answer.question_id, answer.attempt, answer.round]), { ...answer, item, fresh: !had.some(each => sameAnswer(each, answer) && each.accepts === answer.accepts) }];
    })).values()]
      // An acceptance stands in the attempt it was given in, and no longer.
      .filter(({ accepts, attempt }) => accepts !== true || (attempt === attemptOf(nodes[node]) && nodes[node].status !== 'pending'))
      .map(({ item, ...answer }) => ({ ...answer, names: point => namesPoint(item, point, others, node === check.node && findingOf(point.point, check.findings) !== null) }));
  });
  const ended = (by, name) => {
    if (by.is === 'accepted' && (nodes[by.node]?.status === 'pending' || attemptOf(nodes[by.node]) !== by.attempt)) return 'its step was sent back';
    if (nodes[by.node]?.kind === 'workflow') return null;
    if (by.is === 'accepted') return answers.some(each => each.accepts && each.node === by.node && each.question_id === by.question_id) ? null : 'the answer that accepted it was replaced';
    return answerFound(typed, by.answered, named(name, points[name]), [], { ownWords: true, numbered: namesFinding(name) && by.answered.step === by.node }).why ?? null;
  };
  const fixed = (name, wordings) => {
    const finding = findingOf(name, check.findings);
    return finding?.fixed !== true || findingOf(name, check.was)?.fixed === true || !wordings.some(words => sharesWord(words, String(finding.description ?? ''))) ? undefined
      : { node: check.node, attempt: attemptOf(nodes[check.node]), proof: fixedBy(finding) };
  };
  const next = withEntries(points, { sayings, answers, ended, fixed });
  for (const { gate, listed } of read) {
    if (nodes[gate]?.status !== 'completed' || !isPersons(listOf(summaries[gate]?.decisions).findLast(isPlainObject) ?? {}, false)) continue;
    for (const name of listed) if (next[name] !== undefined && isOpen(next[name]) && next[name].length === points[name]?.length) next[name] = [...next[name], { is: 'seen', node: gate, attempt: attemptOf(nodes[gate]) }];
  }
  tellSession({ points, next, answers, others, sent, notes });
  return Object.keys(next).some(name => next[name] !== points[name]) ? next : null;
}

/** Whether the decision `item` is an answer a person gave, with a question's id unless `asked` is false. */
const isPersons = (item, asked = true) => isPlainObject(item) && (!asked || typeof item.question_id === 'string') && (item.by ?? 'operator') === 'operator' && byPerson(item) && !answeredByHost(item) && !isChangeRecord(item);

/** The answer `item` of step `node` as an entry holds it. */
function givenIn(node, item) {
  const id = String(item.question_id);
  const accepts = saysAccept(item) ? id.includes('-findings-') || listOf(item.chosen).includes('accept-risk') || undefined : id.includes('-findings-') && tookOption(item) ? false : undefined;
  const asked = oneLine(item.question);
  return { node, attempt: attemptOf(item), question_id: id, ...(roundNumber(item) === null ? {} : { round: roundNumber(item) }), ...(asked === '' ? {} : { question: asked }), ...(accepts === undefined ? {} : { accepts }) };
}

/** Tells the session of an acceptance that closes no marked point, and of a new point that may be one already open. */
function tellSession({ points, next, answers, others, sent, notes }) {
  const quoted = words => `"${clipWords(words, 100)}"`;
  const open = Object.keys(points).filter(name => isOpen(next[name]));
  for (const { node, question_id: id } of answers.filter(each => each.accepts && each.fresh && !others.some(each.names))) {
    if (open.length) notes.push(`the answer under ${id} on ${node} accepts a risk and its question names no point, so these stay open: ${open.slice(0, 3).map(name => quoted(next[name].at(-1).risk ?? name)).join(', ')}${open.length > 3 ? ` and ${open.length - 3} more` : ''}. To close one, ${askAbout(open[0], pointNow(next[open[0]]).risk.risk, node)}`);
  }
  for (const [name, entries] of Object.entries(next)) {
    const { node, risk } = entries[0];
    if (points[name] !== undefined || listOf(sent[node]?.risks).some(item => item?.point === name)) continue;
    const near = open.find(other => wordingsOf(next[other]).some(words => isNear(words, risk)));
    if (near !== undefined) notes.push(`${quoted(risk)} is a new point, ${name}, and close to one still open, ${quoted(pointNow(next[near]).risk.risk)}. Where they are one, send it again under "point": "${near}", and ${name} as resolved with the proof that it is listed as ${near}, or the person is asked about both`);
  }
}

/** A run as every display of its points reads it: each point on the record stands once, as it is now, at the step that spoke of it last; every other item stays as recorded. */
export function asShown(doc) {
  const points = pointsIn(doc);
  if (Object.keys(points).length === 0) return doc;
  const summaries = { ...(isPlainObject(doc.node_summaries) ? doc.node_summaries : {}) };
  const items = Object.entries(points).map(([name, entries]) => ({ name, ...itemOf(name, entries) }));
  for (const node of new Set([...Object.keys(summaries), ...items.map(each => each.node)])) {
    const entry = isPlainObject(summaries[node]) ? summaries[node] : {};
    const own = new Map(items.filter(each => each.node === node).map(each => [each.name, each.item]));
    const risks = typeof entry.risks === 'string' ? [entry.risks] : listOf(entry.risks);
    const reads = risks.map(pointOf);
    const kept = risks.flatMap((item, index) => {
      const name = item?.[RECORDED] ? item.point : reads[index] === null ? undefined : recordedAs(points, reads[index], besideOf(reads.filter(Boolean), reads[index]));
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
