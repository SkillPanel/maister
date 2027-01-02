/**
 * What a step says of a point, and what of it the engine holds it to.
 *
 * A step says of a point what it could do to somebody (`harm`) and why it is
 * still open (`left`), and of one it settled what shows it (`proof`), the
 * person's recorded answer (`answered`) or, for a choice, why it was none after
 * all (`no_choice`). All of it is recorded and shown.
 *
 * What is judged is each item in the write that sends it (`judged`): an answer
 * is found where the step says it stands, a risk marked with a harm or left as
 * a choice is accepted only under a question that names it, and a choice is
 * settled by a person or not at all. An item that fails is open, with a note.
 * What holds a marked point on the list whatever a later step says or leaves
 * out is its record (`point-record.mjs`).
 *
 * Nothing here can tell whether a proof is true, whether a mark is right or
 * whether an answer was carried out, and no text says otherwise.
 */
import { createHash } from 'node:crypto';

import { FINDING_ASK, PROOF_MAX, RISK_HARMS, RISK_LEFTS, RISK_MARK_KEYS, answeredByHost, clipWords, compareStamps, isChangeRecord, isEarlierAnswer, itemKey, markedChoice, oneLine, riskOf } from './items.mjs';
import { acceptance, byPerson, holdsPhrase, isNow, listsTitle, namesNumber, saysAccept, tookOption } from './open-points.mjs';
import { findingOf, isHarm, namesFinding } from './risk-weight.mjs';
import { asIn } from './home-folder.mjs';
import { QUESTION_ID_MAX } from './question-set.mjs';
import { isPlainObject } from './state-read.mjs';

const listOf = value => (Array.isArray(value) ? value : []);
const list = values => `${values.slice(0, -1).join(', ')} or ${values.at(-1)}`;
export { isHarm };

/** Marks an item a reader is given from a point's record (`asShown`): it is compared by its name alone, never by its words. */
export const RECORDED = Symbol('recorded');

/** Whether a risk read as `read` is still to be settled. */
export const isToSettle = read => ['open', 'later', 'stop'].includes(read.tag);

/** What `item` says of a point: its risk, or null for a product choice and for no risk at all. */
export function pointOf(item) {
  const read = riskOf(item);
  return read === null || read.ways || markedChoice(item) !== null ? null : read;
}

/** Whether two risks are one matter, by the name or by the words. */
export const sameMatter = (one, other) => (one.point !== undefined && one.point === other.point) || (itemKey(one.risk) !== '' && itemKey(one.risk) === itemKey(other.risk));

/** What a check of a page finds is fixed by the review loop, never by the step itself, when it could do one of these. */
const NEVER_FIXED_HERE = ['access', 'data', 'money', 'promise'];

/** How many words of a point or a reason a note repeats. */
const QUOTED = 100;

/** The stronger of two harms, the first where neither is: what could reach somebody's access, data, money or a promise weighs more than a fault. */
export const stronger = (one, other) => (strength(other) > strength(one) ? other : one);
const strength = harm => (harm === undefined ? 0 : harm === 'none' ? 1 : harm === 'fault' ? 2 : 3);

/**
 * The sent `risks` of step `node`, each with only the marks it may carry: a
 * value on no list, a line too long or a mark on the wrong tag is dropped with
 * a note, and the rest of the item lands. `reopened` is the engine's alone, and
 * goes from an item a step sends back as it read it.
 */
export function sentMarks(risks, node, notes) {
  return risks.map((sent, index) => {
    const { reopened, ...rest } = isPlainObject(sent) ? sent : {};
    const item = reopened === undefined ? sent : rest;
    if (!isPlainObject(item) || !RISK_MARK_KEYS.some(key => Object.hasOwn(item, key))) return item;
    const kept = { ...item };
    for (const key of RISK_MARK_KEYS) if (kept[key] === undefined || kept[key] === null) delete kept[key];
    const drop = (key, why) => {
      if (!Object.hasOwn(kept, key)) return;
      const said = oneLine(JSON.stringify(kept[key]));
      delete kept[key];
      notes?.push(`dropped ${key} ${clipWords(said, QUOTED)} of node_summaries.${node}.risks[${index}]: ${why}`);
    };
    if (pointOf(item) === null) {
      for (const key of RISK_MARK_KEYS) drop(key, 'a product choice is asked, so it carries none of these');
      return kept;
    }
    const { tag } = riskOf(item);
    for (const [key, values] of [['harm', RISK_HARMS], ['left', RISK_LEFTS]]) {
      const value = typeof kept[key] === 'string' ? oneLine(kept[key]) : '';
      if (values.includes(value)) kept[key] = value;
      else drop(key, `it is none of ${values.join(', ')}`);
    }
    if (tag !== 'open' && tag !== 'later') drop('left', 'only a point still open says why it is left');
    if (tag !== 'resolved') for (const key of ['proof', 'answered']) drop(key, 'only a resolved risk carries it');
    if (!['open', 'later', 'resolved'].includes(tag)) drop('no_choice', 'only an open or a resolved risk carries it');
    for (const key of ['proof', 'no_choice']) {
      const value = kept[key];
      if (typeof value === 'string' && value.trim() !== '' && !/[\r\n]/.test(value.trim()) && [...value.trim()].length <= PROOF_MAX) kept[key] = value.trim();
      else drop(key, `it must be one line of at most ${PROOF_MAX} characters`);
    }
    if (Object.hasOwn(kept, 'answered')) {
      const { step, question_id: id, answer } = isPlainObject(kept.answered) ? kept.answered : {};
      if ([step, id, answer].every(value => typeof value === 'string' && oneLine(value) !== '')) {
        kept.answered = { step: oneLine(step), question_id: oneLine(id), answer: oneLine(answer) };
      } else drop('answered', 'it names the step, the question_id and the answer, each in words');
    }
    return kept;
  });
}

/** Every point of the run as each step recorded it, `{node, item, risk}`, the step that finished last at the end: a step sent back can finish after one behind it. */
export function readings(doc, summaries = doc?.node_summaries) {
  const nodes = isPlainObject(doc?.workflow?.nodes) ? doc.workflow.nodes : {};
  const order = Object.keys(nodes);
  const ended = id => String(nodes[id]?.completed ?? '');
  const newer = (one, other) => {
    const [a, b] = [ended(one), ended(other)];
    if (a !== '' && b !== '' && a !== b) return a < b ? -1 : 1;
    return order.indexOf(one) - order.indexOf(other);
  };
  return Object.keys(isPlainObject(summaries) ? summaries : {}).sort(newer)
    .flatMap(node => listOf(summaries[node]?.risks).map(item => ({ node, item, risk: pointOf(item) })).filter(({ risk }) => risk !== null));
}

/**
 * `all` readings by the point they speak of, each group in their order. One
 * step's list holds two names as two points whatever their words, and so do two
 * issues of the check.
 */
function byPoint(all) {
  const groups = [];
  for (const each of all) {
    const group = groupOf(groups, each);
    if (group === undefined) groups.push([each]);
    else group.push(each);
  }
  return groups;
}

function groupOf(groups, { node, risk, item }) {
  const apart = each => risk.point !== undefined && each.risk.point !== undefined && risk.point !== each.risk.point
    && (each.node === node || each.item?.[RECORDED] || item?.[RECORDED] || (namesFinding(risk.point) && namesFinding(each.risk.point)));
  return (risk.point === undefined ? undefined : groups.find(group => group.some(each => each.risk.point === risk.point)))
    ?? groups.find(group => group.some(each => sameMatter(each.risk, risk)) && !group.some(apart));
}

/** `item` as the open point it still is, marked `reopened` since the engine says so and not its step, with why it was left and what would settle it as `all` readings last said where it says neither. */
export function openAgain(item, all) {
  const { proof: _proof, answered: _answered, accepted: _accepted, no_choice: _none, step: _step, settled_by: _settler, ...rest } = item;
  const read = pointOf(item);
  const last = read === null ? undefined : all.findLast(({ risk }) => isToSettle(risk) && sameMatter(risk, read))?.risk;
  return { ...rest, tag: 'open', reopened: true, ...(last?.change && !rest.change ? { change: last.change } : {}), ...(last?.left === undefined ? {} : { left: last.left }) };
}

/** The strongest harm a group of readings says. */
const harmOf = group => group.reduce((harm, { risk }) => stronger(harm, risk.harm), undefined);

/** What the run last said of each of its points, `{node, item, risk, harm}`: the word of the step that finished last. `apart` tells two faults that had one number (`judged`). */
export const lastWords = (doc, apart = () => false) => byPoint(readings(doc)).map(group => ({ ...group.at(-1), harm: harmOf(group.filter(each => !apart(group.at(-1).risk, each.risk))) }));

/** The points the run ends with that are still to be settled and say what harm they could do or why they are left, each `{...risk, harm?, left?}` as last said. */
export const markedAtClose = doc => lastWords(doc)
  .filter(({ risk, harm }) => isToSettle(risk) && (isHarm(harm) || risk.left !== undefined))
  .map(({ risk, harm }) => ({ ...risk, ...(harm === undefined ? {} : { harm }) }));

/** The words of the question of the answer `item`, as they compare. */
function askedWords(item) {
  const asked = oneLine(item.question);
  return itemKey(asIn(asked)(asked.endsWith(FINDING_ASK) ? asked.slice(0, -FINDING_ASK.length) : asked));
}

/**
 * Whether the question of `item` names `point`: asked under its name, alone or
 * at the end of a findings question's id, in its words, or with them as a whole
 * phrase that is no part of another point's. `point.earlier` holds the words
 * it was raised in before, which name it as well. `numbered` where `item` is an
 * answer of the check whose finding the point is: its number names it too.
 * `loose` for an unmarked point, which a title anywhere in the question names; a
 * marked one is named where its title opens the question or is one it lists,
 * since a question that only quotes a risk is not about it.
 */
export function namesPoint(item, point, others, { numbered = false, loose = false } = {}) {
  const id = String(item.question_id ?? '');
  if (point.point !== undefined && (id === point.point || asksAbout(id, point.point))) return true;
  if (numbered && namesNumber(item, { id: point.point.slice('finding-'.length) })) return true;
  return [point.risk, ...(point.earlier ?? [])].some(risk => holdsWords(item, risk, others, loose ? holdsPhrase : listsTitle));
}

/** Whether the question of `item` is about the title `words`, which is no part of a longer one of `others`. */
export const holdsTitle = (item, words, others) => holdsWords(item, words, others, listsTitle);

/** Whether the question of `item` holds the title `title`, whole and as no part of another point's. */
function holdsWords(item, title, others, holds) {
  const keyOf = text => itemKey(asIn(item.question)(text));
  const [asked, words] = [askedWords(item), keyOf(title)];
  // Words two points share name neither.
  if (words === '' || !asked.includes(words) || others.filter(each => keyOf(each.risk) === words).length > 1) return false;
  if (asked === words) return true;
  const longer = others.map(each => keyOf(each.risk)).filter(each => each.length > words.length && each.includes(words)).sort((a, b) => b.length - a.length);
  return holds(longer.reduce((rest, each) => rest.replaceAll(each, '\n'), asked), words);
}

/** What a harm could do, as a question about the point says it. */
const HARM_ASKED = {
  fault: 'something could go wrong for somebody', access: 'somebody could see or do what they may not', data: 'somebody\'s data could be lost or damaged',
  money: 'it could cost somebody money', promise: 'a promise made to somebody could be broken',
};

/** Whether the question of `item` holds all of `toRead`, `{words, harm?}`, of a point that has the wordings `own`. */
export function holdsAll(item, { words, harm }, own = []) {
  if (harm === undefined) return holdsTitle(item, words, own);
  // In a question about several, each part holds the harm of its own point alone.
  const asked = askedWords(item);
  const parts = /^1\. /.test(asked) ? asked.split(/; (?=\d+\. )/) : [asked];
  return parts.some(part => part.includes(HARM_ASKED[harm]) && holdsTitle({ ...item, question: part }, words, own));
}

/** All of `toRead` in one line, as a question about the point says it. */
export const askedOf = ({ words, harm }) => (harm === undefined ? oneLine(words) : `${oneLine(words).replace(/[.;,\s]+$/, '')}; ${HARM_ASKED[harm]}`);

/** The most a question about points one way to mend settles may hold. */
const ASKED_MAX = 1200;
const ended = words => words.replace(/[.;,\s]+$/, '');

/** The longest name of a point an id takes whole when it has no room for everything: a finding's number, which is read out of it. */
const SHORT_NAME = 14;
/** The name of a point where an id has no room for it: eight characters made from all of it. */
const shortName = name => (name.length <= SHORT_NAME ? name : `point-${createHash('sha256').update(name).digest('hex').slice(0, 8)}`);

/** The id a question of step `node` about the point `name` goes under, `count` telling it from an earlier one: whole where a question's id has room, else with a short name and as much of the step as fits. */
function askId(node, name, count = '') {
  const whole = `${node}${count}-findings-${name}`;
  if (whole.length <= QUESTION_ID_MAX) return whole;
  const end = `${count}-findings-${shortName(name)}`;
  return `${node.slice(0, QUESTION_ID_MAX - end.length).replace(/-+$/, '')}${end}`;
}

/** Whether the question id `id` ends in the name of the point `name`, whole or short. */
export const asksAbout = (id, name) => id.endsWith(`-findings-${name}`) || id.endsWith(`-findings-${shortName(name)}`);

/** The question that lets a person close the point `name` from step `node`, word for word, `{text, held, id}`: it holds all of `toRead` (`holdsAll`), and of as many of the others one way to mend settles with it as there is room for. Its id is none of `used`: an answer under one of those is no new one. */
export function askAbout(name, all, node, used = []) {
  let id = askId(node, name);
  for (let next = 2; used.includes(id); next += 1) id = askId(node, name, `-${next}`);
  const question = held => `${held.length === 1 ? askedOf(held[0]) : held.map((each, at) => `${at + 1}. ${ended(askedOf(each))}`).join('; ')}${FINDING_ASK}`;
  let count = 1;
  while (count < all.length && question(all.slice(0, count + 1)).length <= ASKED_MAX) count += 1;
  return { held: count, id, text: `ask the person "${question(all.slice(0, count))}" under the id ${id}, with accept-risk among its options` };
}

/** The words `answer` as they compare, without the mark a recommended option is shown with. */
export const plainAnswer = answer => itemKey(oneLine(answer).replace(/(?:\s*\(recommended\))+$/i, ''));
export const givenAs = item => plainAnswer(item.answer ?? item.decision);

/**
 * What the recorded answer `answered` points to: `{item}`, or `{why}` when it
 * settles nothing. A person gave it, it took an option its question offered, it
 * is the latest answer to that question, and the question names `point`. With
 * `ownWords` the person's own words count as well: the step that sends them as
 * the answer has acted on them, and nothing here reads what they say. `unsaid` when nobody said whether the point could do harm.
 */
export function answerFound(doc, answered, point, others = [], { ownWords = false, unsaid = false, numbered = false, marked = false } = {}) {
  const { step, question_id: id, answer } = answered;
  const summaries = isPlainObject(doc.node_summaries) ? doc.node_summaries : {};
  const decisions = Object.hasOwn(summaries, step) ? listOf(summaries[step]?.decisions).filter(isPlainObject) : [];
  const under = decisions.filter(item => item.question_id === id && !isChangeRecord(item));
  if (under.length === 0) return { why: `${step} records no question ${id}` };
  const item = under.findLast(each => givenAs(each) === plainAnswer(answer));
  if (item === undefined) return { why: `the answer recorded under ${id} is another one` };
  if (item.by !== 'operator' || answeredByHost(item) || !byPerson(item)) return { why: `no person gave the answer under ${id}` };
  const asked = askedWords(item);
  const since = Object.values(summaries).flatMap(entry => listOf(entry?.decisions)).filter(each => isPlainObject(each) && each !== item && !isChangeRecord(each)
    && givenAs(each) !== givenAs(item) && (under.includes(each) || (asked !== '' && askedWords(each) === asked)));
  // Two of one moment, or one this write records and has not stamped yet, stand in the order their step recorded them.
  const isLater = each => {
    const byTime = item.at !== undefined && each.at !== undefined ? compareStamps(each.at, item.at) : 0;
    if (byTime !== 0 || (!marked && each.at !== undefined && item.at !== undefined)) return byTime > 0;
    return decisions.includes(each) ? decisions.indexOf(each) > decisions.indexOf(item) : each.at === undefined && item.at !== undefined;
  };
  if (marked && saysAccept(item) && !isNow(item, doc.workflow?.nodes?.[step])) return { why: `the acceptance under ${id} is an earlier attempt's` };
  if (isEarlierAnswer(item, decisions) || since.some(isLater)) return { why: `${id} was answered again later` };
  if (!namesPoint(item, point, others, { numbered, loose: !marked })) return { why: `the question ${id} does not name this point` };
  if (!ownWords && !tookOption(item)) return { why: `nothing records the answer under ${id} as one of the options it offered. Ask it again with options${unsaid ? ', or say harm: none on the point where it could harm nobody' : ''}` };
  return { item };
}

/**
 * The risks step `node` sent, `risks`, each judged by what it says now. `before`
 * holds the summaries as they stood before this write, `now` those of the other
 * steps as it leaves them, `summary` the step's own now, `findings` the check's
 * issues; `browser` is set for the step that checks the pages in a browser,
 * `subrun` for one that is a run of its own and `adopted` when the step takes
 * that run over, which judged its own. `wordings` gives the words a point has had,
 * `apart` whether two readings are two faults that had one number.
 */
export function judged(risks, { doc, node, before, now = before, summary, findings, browser = false, subrun = false, adopted = false, wordings = () => [], apart = () => false, notes }) {
  const { [node]: _own, ...others } = now;
  const held = readings(doc, { ...others, ...(before[node] === undefined ? {} : { [node]: before[node] }) });
  const groups = byPoint(held);
  const points = groups.map(group => group.at(-1).risk);
  const sent = risks.map(item => ({ item, read: pointOf(item) }));
  const out = sent.flatMap(({ item, read }, index) => {
    if (read === null) return [item];
    // The list sent is one of its own: an item reworded there may still be the one the step held.
    // A fault that has another's number now has none of its marks.
    const known = (groupOf(groups, { node: null, risk: read }) ?? []).filter(each => !apart(read, each.risk));
    const beside = sent.filter((each, at) => at !== index && each.read !== null && sameMatter(each.read, read) && !(each.read.point !== undefined && read.point !== undefined && each.read.point !== read.point)).map(each => each.read);
    const mine = known.findLast(each => each.node === node)?.risk;
    const at = `node_summaries.${node}.risks[${index}]`;
    const own = isPlainObject(item) ? { ...item } : { risk: read.risk, tag: read.tag, ...(read.change === null ? {} : { change: read.change }) };
    const marks = {};
    const harm = [harmOf(known), read.harm, ...beside.map(each => each.harm)].reduce(stronger);
    if (isHarm(harm) && harm !== read.harm) {
      marks.harm = harm;
      if (read.harm !== undefined) notes.push(`recorded harm ${harm} on ${at}, the gravest said of the point, not ${read.harm}`);
    }
    // Said without a proof, it settled nothing, and a later proof says it again.
    const reason = known.findLast(each => each.risk.no_choice !== undefined && each.risk.proof !== undefined)?.risk.no_choice;
    if (reason !== undefined && read.no_choice === undefined && ['open', 'later', 'resolved'].includes(read.tag)) marks.no_choice = reason;
    const pending = [known.at(-1)?.risk, mine].some(each => each !== undefined && isToSettle(each));
    const choice = read.no_choice === undefined && reason === undefined
      && ((pending && known.some(each => each.risk.left === 'choice')) || beside.some(each => each.left === 'choice'));
    // That a choice could harm nobody is what lets the person's own words settle it.
    if (choice && harm === 'none') marks.harm = harm;
    const kept = extra => [Object.keys({ ...marks, ...extra }).length ? { ...own, ...marks, ...extra } : item];
    if (isToSettle(read)) {
      if (choice && read.tag !== 'stop' && read.left !== 'choice') {
        marks.left = 'choice';
        if (read.left !== undefined) notes.push(`recorded left choice on ${at}: a choice stays one until a reading says why it was none, in no_choice`);
      }
      return kept();
    }
    if (beside.some(isToSettle) && (isHarm(harm) || choice || read.accepted !== undefined)) {
      // Of an accepted marked point the record says what the answer closed.
      if (read.accepted === undefined || !(isHarm(harm) || choice)) notes.push(`recorded the point of ${at} as open: this write sends it both open and ${read.accepted === undefined ? read.tag : 'accepted'}`);
      return [];
    }
    const back = why => {
      notes.push(`recorded ${at} as open: ${why}`);
      return [{ ...openAgain(own, known), ...marks, ...(choice ? { left: 'choice' } : {}) }];
    };
    const settler = known.findLast(each => each.risk.settled_by !== undefined)?.risk.settled_by;
    if (read.tag === 'resolved' && settler !== undefined && read.settled_by === undefined) marks.settled_by = settler;
    const point = { ...read, point: read.point ?? known.at(-1)?.risk.point, earlier: [...known.map(each => each.risk.risk), ...wordings(read)] };
    const finding = findingOf(point.point, findings);
    // Of a marked point the record says which one its words mean; two steps may have held it under two names.
    const rivals = isHarm(harm) || choice ? points.filter(each => each.point === point.point || itemKey(each.risk) !== itemKey(point.risk)) : points;
    // Sent once more without it, a settled point keeps the answer it had. The answer is looked for each time: it can have been taken back.
    const answered = read.answered ?? (read.tag === 'resolved' && read.proof === undefined ? mine?.answered : undefined);
    if (answered !== undefined) {
      // A sub-run's answers stand in that run, where they were looked for.
      if (adopted || (subrun && mine?.answered !== undefined && ['step', 'question_id', 'answer'].every(key => mine.answered[key] === answered[key]))) return kept({ answered });
      const words = choice || (reason === undefined && known.some(each => each.risk.left === 'choice'));
      const { item: found, why } = answerFound(doc, answered, point, rivals, { ownWords: words && harm === 'none', unsaid: words && harm === undefined, numbered: finding !== null && answered.step === node, marked: isHarm(harm) || choice });
      return found === undefined ? back(why) : kept({ answered: { ...answered, ...(oneLine(found.question) === '' ? {} : { question: oneLine(found.question) }) } });
    }
    // The writer has judged this already: it keeps `accepted` only while a person's answer bears it out (`takeAccepted`).
    if (read.accepted !== undefined) {
      const asked = listOf(summary.decisions).filter(each => isPlainObject(each) && each.question_id === read.accepted);
      if (adopted || subrun || (!isHarm(harm) && !choice) || asked.some(each => namesPoint(each, { ...point, point: undefined }, rivals))) return kept();
      return back(`the question ${read.accepted} does not hold its words, and it is ${isHarm(harm) ? `marked harm ${harm}` : 'left as a choice'}`);
    }
    if (finding !== null && finding.fixed !== true && acceptance(finding, { summary, findings, step: doc.workflow?.nodes?.[node] }).stands) return kept();
    if (read.tag === 'resolved' && read.proof === undefined && (isHarm(harm) || choice) && finding?.fixed === true) return kept({ proof: fixedBy(finding) });
    if (choice) {
      return back(read.tag === 'resolved' && read.proof !== undefined ? 'it was left as a choice, which the run never settles. A person answers it, or no_choice says beside its proof why it was none'
        : `it was left as a choice and was sent as ${read.tag}, and no person's answer settles it`);
    }
    if (read.tag === 'resolved' && read.proof !== undefined) {
      return browser && NEVER_FIXED_HERE.includes(harm) ? back(`it is marked harm ${harm}, which the browser checks do not settle; leave it open with its option`) : kept();
    }
    return kept();
  });
  return out;
}

export const fixedBy = finding => `the check recorded issue ${finding.id} as fixed`;

/** The note for the open points of a step that closes and do not say why they are left or what harm they could do, or null. */
export function unsaidNote(risks, node) {
  const open = risks.map(pointOf).filter(read => read?.tag === 'open');
  const [left, harm] = ['left', 'harm'].map(key => open.filter(read => read[key] === undefined).length);
  const said = [
    ...(left ? [`${left} of ${open.length} do not say why they are left: add left, one of ${RISK_LEFTS.join(', ')}`] : []),
    ...(harm ? [`${harm} of ${open.length} do not say what harm they could do: add harm, one of ${RISK_HARMS.join(', ')}`] : []),
  ];
  return said.length ? `open points of node_summaries.${node}.risks: ${said.join('; ')}` : null;
}

/** What settled the resolved risk `risk`, as a reader is told it, or ''. `step` is the title of the step that holds the answer. */
export function settledWords({ proof, answered, no_choice: reason }, step = answered?.step_title) {
  const words = answered === undefined ? (proof === undefined ? '' : `settled: ${proof}`)
    : `you answered "${answered.answer}"${answered.question === undefined ? '' : ` to "${answered.question}"`}${step === undefined ? '' : ` (${step})`}`;
  return words === '' || reason === undefined ? words : `${words}; no choice of yours: ${reason}`;
}

/** Whether the point `item` is marked with a harm or left as a person's choice. */
export const isMarked = item => { const read = pointOf(item); return read !== null && (isHarm(read.harm) || read.left === 'choice'); };

/** The keys a point goes on with, to a parent run or a request. */
export const marksOfPoint = risk => Object.fromEntries(RISK_MARK_KEYS.filter(key => risk[key] !== undefined).map(key => [key, risk[key]]));
