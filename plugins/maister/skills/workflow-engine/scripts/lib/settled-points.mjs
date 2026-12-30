/**
 * How a point leaves the open list, and what holds it there.
 *
 * A step says of a point what it could do to somebody (`harm`) and why it is
 * still open (`left`). A point marked with a harm, or left as a person's
 * choice, leaves the list in one of three ways: `resolved` with `proof`, one
 * line on what shows it; by an answer of the person's, `answered`, that is
 * found where the step says it stands; or by a risk they accepted
 * (`acceptance`) under a question that names it. A choice needs `no_choice`
 * beside its proof, why it was none after all. Any other way out, leaving the
 * point unsaid included, puts it back as open with a note. A point with neither
 * mark goes as it always did. An answer given before the point was last raised
 * settles nothing, marked or not (`point-readings.mjs` holds that rule).
 *
 * Nothing here can tell whether a proof is true, whether a mark is right or
 * whether an answer was carried out, and no text says otherwise.
 */
import { FINDING_ASK, PROOF_MAX, RISK_HARMS, RISK_LEFTS, RISK_MARK_KEYS, answeredByHost, clipWords, compareStamps, isChangeRecord, isEarlierAnswer, itemKey, oneLine, riskOf } from './items.mjs';
import { acceptance, byPerson, holdsPhrase, namesNumber, tookOption } from './open-points.mjs';
import { isOlder, isToSettle, lastRaised, pointOf, pointsOfRun, sameInList, sameMatter, splitWords } from './point-readings.mjs';
import { findingOf } from './risk-weight.mjs';
import { isPlainObject } from './state-read.mjs';

const listOf = value => (Array.isArray(value) ? value : []);
const list = values => `${values.slice(0, -1).join(', ')} or ${values.at(-1)}`;
const isHarm = harm => harm !== undefined && harm !== 'none';

/** What a check of a page finds is fixed by the review loop, never by the step itself, when it could do one of these. */
const NEVER_FIXED_HERE = ['access', 'data', 'money', 'promise'];

/** How many words of a point or a reason a note repeats. */
const QUOTED = 100;

/** The stronger of two harms, the first where neither is: what could reach somebody's access, data, money or a promise weighs more than a fault. */
const stronger = (one, other) => (strength(other) > strength(one) ? other : one);
const strength = harm => (harm === undefined ? 0 : harm === 'none' ? 1 : harm === 'fault' ? 2 : 3);

/**
 * The sent `risks` of step `node`, each with only the marks it may carry: a
 * value on no list, a line too long or a mark on the wrong tag is dropped with
 * a note, and the rest of the item lands.
 */
export function sentMarks(risks, node, notes) {
  return risks.map((item, index) => {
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

/**
 * Every point of the run (`pointsOfRun`) with what it was ever marked as: the
 * strongest harm, who could settle it, and whether it is a choice of the
 * person's, which it stays until a reading says why it was none.
 */
function markedPoints(doc, options) {
  return pointsOfRun(doc, options).map(point => {
    const marks = { harm: undefined, choice: false };
    for (const { read } of point.readings) {
      marks.harm = stronger(marks.harm, read.harm);
      if (read.settled_by !== undefined) marks.settled_by = read.settled_by;
      if (read.no_choice !== undefined) Object.assign(marks, { no_choice: read.no_choice, choice: false });
      if (read.left === 'choice') marks.choice = true;
    }
    return { ...point, ...marks };
  });
}

/** Whether the newest reading of `matter` leaves it to be settled. */
const isPending = matter => isToSettle(matter.read);

/** The points the run ends with that are still to be settled and say what harm they could do or why they are left, each `{...read, harm?, left?}` in its newest reading. */
export const markedAtClose = doc => markedPoints(doc)
  .filter(matter => isPending(matter) && (isHarm(matter.harm) || matter.read.left !== undefined))
  .map(({ read, harm }) => ({ ...read, ...(harm === undefined ? {} : { harm }) }));

/** The words of the question of the answer `item`, as they compare. */
function askedWords(item) {
  const asked = oneLine(item.question);
  return itemKey(asked.endsWith(FINDING_ASK) ? asked.slice(0, -FINDING_ASK.length) : asked);
}

/**
 * Whether the question of `item` names `point`: asked under its name, alone or
 * at the end of a findings question's id, in its words, or with them as a whole
 * phrase that is no part of another point's. `point.earlier` holds the words
 * it was raised in before, which name it as well. `numbered` where `item` is an
 * answer of the check whose finding the point is: its number names it too.
 */
export function namesPoint(item, point, others, numbered = false) {
  const id = String(item.question_id ?? '');
  if (point.point !== undefined && (id === point.point || id.endsWith(`-findings-${point.point}`))) return true;
  if (numbered && namesNumber(item, { id: point.point.slice('finding-'.length) })) return true;
  return [point.risk, ...(point.earlier ?? [])].some(risk => holdsWords(askedWords(item), itemKey(risk), others));
}

/** Whether the question `asked` holds `words`, whole and as no part of another point's. */
function holdsWords(asked, words, others) {
  // Words two points share name neither.
  if (words === '' || !asked.includes(words) || others.filter(each => itemKey(each.risk) === words).length > 1) return false;
  if (asked === words) return true;
  const longer = others.map(each => itemKey(each.risk)).filter(each => each.length > words.length && each.includes(words)).sort((a, b) => b.length - a.length);
  return holdsPhrase(longer.reduce((rest, each) => rest.replaceAll(each, '\n'), asked), words);
}

const givenAs = item => itemKey(oneLine(item.answer ?? item.decision));

/**
 * What the recorded answer `answered` points to: `{item}`, or `{why}` when it
 * settles nothing. A person gave it, it took an option its question offered, it
 * is the latest answer to that question, and the question names `point`. With
 * `ownWords` the person's own words count as well: the step that sends them as
 * the answer has acted on them, and nothing here reads what they say. One given
 * before the point was `raised` last settles nothing. `unsaid` when nobody said whether the point could do harm.
 */
export function answerFound(doc, answered, point, others = [], { ownWords = false, unsaid = false, numbered = false, raised } = {}) {
  const { step, question_id: id, answer } = answered;
  const summaries = isPlainObject(doc.node_summaries) ? doc.node_summaries : {};
  const decisions = Object.hasOwn(summaries, step) ? listOf(summaries[step]?.decisions).filter(isPlainObject) : [];
  const under = decisions.filter(item => item.question_id === id && !isChangeRecord(item));
  if (under.length === 0) return { why: `${step} records no question ${id}` };
  const item = under.findLast(each => givenAs(each) === itemKey(answer));
  if (item === undefined) return { why: `the answer recorded under ${id} is another one` };
  if (item.by !== 'operator' || answeredByHost(item) || !byPerson(item)) return { why: `no person gave the answer under ${id}` };
  const asked = askedWords(item);
  const since = Object.values(summaries).flatMap(entry => listOf(entry?.decisions)).filter(each => isPlainObject(each) && each !== item && !isChangeRecord(each)
    && givenAs(each) !== givenAs(item) && (under.includes(each) || (asked !== '' && askedWords(each) === asked)));
  const isLater = each => (item.at !== undefined && each.at !== undefined ? compareStamps(each.at, item.at) > 0 : under.indexOf(each) > under.indexOf(item));
  if (isEarlierAnswer(item, decisions) || since.some(isLater)) return { why: `${id} was answered again later` };
  if (!namesPoint(item, point, others, numbered)) return { why: `the question ${id} does not name this point` };
  if (isOlder(item.at, raised)) return { why: olderThan(id) };
  if (!ownWords && !tookOption(item)) return { why: `nothing records the answer under ${id} as one of the options it offered. Ask it again with options${unsaid ? ', or say harm: none on the point where it could harm nobody' : ''}` };
  return { item };
}

const olderThan = id => `the answer under ${id} was given before the point was last raised, or its time is not known, so it says nothing of the point as it is now. `
  + 'Ask again under a new id; where the person has answered since, send that answer with its own time in at';

/**
 * The risks step `node` recorded, `risks`, with every guarded point that left
 * the list the wrong way back on it. `before` holds the summaries as they stood
 * before this write, `now` those of the other steps as it leaves them, `summary`
 * the step's own now, `findings` the check's issues; `browser` is set for the
 * step that checks the pages in a browser, `subrun` for one that is a run of
 * its own and `adopted` when the step takes that run over, which judged its own.
 */
export function guarded(risks, { doc, node, before, now = before, summary, findings, browser = false, subrun = false, adopted = false, notes }) {
  const split = splitWords([risks, ...Object.values(before).map(entry => entry?.risks), ...Object.values(now).map(entry => entry?.risks)]);
  const matters = markedPoints(doc, { summaries: { ...now, [node]: before[node] }, speaking: node, split });
  // What another step of this same write replaced still says what the point could do.
  const earlier = markedPoints(doc, { summaries: before, speaking: node, split });
  const matterIn = (list, read) => list.find(each => each.readings.some(one => one.read.point !== undefined && one.read.point === read.point)) ?? list.find(each => each.readings.some(one => sameMatter(one.read, read, split)));
  const others = matters.map(each => each.read);
  const sent = risks.map(item => ({ item, read: pointOf(item) }));
  const out = sent.flatMap(({ item, read }, index) => {
    if (read === null) return [item];
    const [matter, was] = [matterIn(matters, read), matterIn(earlier, read)];
    // The items of one write are judged against each other too.
    const beside = sent.filter((each, at) => at !== index && each.read !== null && sameInList(each.read, read)).map(each => each.read);
    const at = `node_summaries.${node}.risks[${index}]`;
    const own = isPlainObject(item) ? { ...item } : { risk: read.risk, tag: read.tag, ...(read.change === null ? {} : { change: read.change }) };
    const marks = {};
    const held = stronger(was?.harm, matter?.harm);
    const harm = [held, read.harm, ...beside.map(each => each.harm)].reduce(stronger);
    if (isHarm(harm) && harm !== read.harm) {
      marks.harm = harm;
      if (read.harm !== undefined) notes.push(`kept harm ${harm} on ${at}: a later write does not lift it${read.harm === 'none' ? '' : ` or make it ${read.harm}`}`);
    }
    const reason = matter?.no_choice ?? was?.no_choice;
    if (reason !== undefined && read.no_choice === undefined && ['open', 'later', 'resolved'].includes(read.tag)) marks.no_choice = reason;
    const pending = [matter, was].some(each => each !== undefined && isPending(each));
    const choice = read.no_choice === undefined && ((pending && (matter?.choice === true || was?.choice === true))
      || beside.some(each => each.left === 'choice'));
    // That a choice could harm nobody is what lets the person's own words settle it.
    if (choice && harm === 'none') marks.harm = harm;
    // Open as it was: the reason it is left and what would settle it stand, where this item says nothing of its own.
    const last = matter !== undefined && isPending(matter) ? matter.read : was !== undefined && isPending(was) ? was.read : {};
    const stays = { ...(typeof last.change === 'string' && read.change === null ? { change: last.change } : {}), ...(last.left === undefined ? {} : { left: last.left }) };
    if (isToSettle(read)) {
      if ((isHarm(harm) || choice) && read.tag !== 'stop') {
        if (stays.change !== undefined) marks.change = stays.change;
        if (stays.left !== undefined && read.left === undefined) marks.left = stays.left;
      }
      if (choice && read.tag !== 'stop' && read.left !== 'choice') {
        marks.left = 'choice';
        if (read.left !== undefined) notes.push(`kept left choice on ${at}: a choice stays one until a reading says why it was none, in no_choice`);
      }
      return [Object.keys(marks).length ? { ...own, ...marks } : item];
    }
    const openBeside = beside.some(isToSettle);
    if (openBeside && (isHarm(harm) || choice || read.accepted !== undefined)) {
      notes.push(`kept the point of ${at} open: this write sends it both open and ${read.accepted === undefined ? read.tag : 'accepted'}`);
      return [];
    }
    const nameless = matter !== undefined || !split.has(itemKey(read.risk)) ? [] : matters.filter(each => isPending(each) && (isHarm(each.harm) || each.choice) && itemKey(each.read.risk) === itemKey(read.risk));
    if (nameless.length) {
      notes.push(`left out ${at}, sent as ${read.accepted === undefined ? read.tag : 'accepted'}: its words are those of ${nameless.length === 1 ? 'a point' : `${nameless.length} points`} still open, `
        + `so nothing says which it settles. Send it with the point's name: ${nameless.map(each => each.read.point).join(' or ')}`);
      return [];
    }
    const raised = lastRaised([matter, was].flatMap(each => each?.readings ?? []).map(each => each.item));
    const back = why => {
      notes.push(`kept ${at} open: ${why}`);
      const { proof: _proof, answered: _answered, accepted: _accepted, no_choice: _none, step: _step, settled_by: _settler, ...rest } = own;
      return [{ ...rest, ...marks, tag: 'open', ...stays, ...(choice ? { left: 'choice' } : {}) }];
    };
    const settled = extra => {
      const settler = matter?.settled_by ?? was?.settled_by;
      if (read.tag === 'resolved' && settler !== undefined && read.settled_by === undefined) marks.settled_by = settler;
      return [{ ...own, ...marks, ...extra }];
    };
    const point = { ...read, point: read.point ?? matter?.read.point, earlier: matter?.readings.map(each => each.read.risk) };
    const finding = findingOf(point.point, findings);
    if (read.answered !== undefined) {
      const same = !pending && matter?.readings.findLast(each => each.read.answered !== undefined && ['step', 'question_id', 'answer'].every(key => each.read.answered[key] === read.answered[key]));
      if (same) return settled({ answered: same.read.answered });
      if (adopted) return settled({});
      const { item: found, why } = answerFound(doc, read.answered, point, others, { ownWords: choice && harm === 'none', unsaid: choice && harm === undefined, raised, numbered: finding !== null && read.answered.step === node });
      return found === undefined ? back(why) : settled({ answered: { ...read.answered, ...(oneLine(found.question) === '' ? {} : { question: oneLine(found.question) }) } });
    }
    // The writer has judged this already: it keeps `accepted` only while a person's answer bears it out (`takeAccepted`).
    if (read.accepted !== undefined) {
      const asked = subrun ? [] : listOf(summary.decisions).filter(each => isPlainObject(each) && each.question_id === read.accepted);
      const given = subrun ? doc.workflow?.nodes?.[node]?.completed : asked.reduce((last, each) => (last === undefined || compareStamps(each.at, last) > 0 ? each.at : last), undefined);
      if (!adopted && isOlder(given, raised)) return back(olderThan(read.accepted));
      if (!isHarm(harm) && !choice) return settled({});
      if (subrun || asked.some(each => namesPoint(each, point, others, finding !== null))) return settled({});
      return back(`the question ${read.accepted} does not name it, and it is ${isHarm(harm) ? `marked harm ${harm}` : 'left as a choice'}. Ask again with the point's words in the question`
        + `${point.point === undefined ? '' : `, or under the id ${node}-findings-${point.point}`}`);
    }
    const accepts = finding !== null && finding.fixed !== true ? acceptance(finding, { summary, findings }) : { stands: false };
    if (accepts.stands && !isOlder(accepts.item.at, raised)) return [Object.keys(marks).length ? { ...own, ...marks } : item];
    const guards = (pending && (isHarm(harm) || choice)) || (read.tag === 'resolved' && isHarm(harm) && !(matter !== undefined && !pending));
    if (read.tag === 'resolved' && read.proof === undefined) {
      if (guards && finding?.fixed === true) return settled({ proof: fixedBy(finding) });
      const last = pending ? undefined : matter?.read;
      if (last?.proof !== undefined) return settled({ proof: last.proof });
      if (last?.answered !== undefined) return settled({ answered: last.answered });
    }
    if (read.tag === 'resolved' && read.proof !== undefined) {
      if (choice) return back('it was left as a choice, which the run never settles. A person answers it, or no_choice says beside its proof why it was none');
      if (browser && NEVER_FIXED_HERE.includes(harm)) return back(`it is marked harm ${harm}, which the browser checks do not settle; leave it open with its option`);
      return settled({});
    }
    if (!guards) return [Object.keys(marks).length ? { ...own, ...marks } : item];
    return back(choice ? `it was left as a choice and was sent as ${read.tag}, and no person's answer settles it`
      : `it is marked harm ${harm} and was sent as ${read.tag} without proof. Send it resolved with proof, one line on what shows it is settled`);
  });
  // Each item speaks for one point: that of its name, else one in its words that no other item names.
  const spoken = new Set();
  const free = out.map(pointOf).filter(said => said !== null);
  for (const fits of [(said, each) => said.point !== undefined && each.readings.some(one => one.read.point === said.point), (said, each) => itemKey(said.risk) === itemKey(each.read.risk) || each.readings.some(one => sameMatter(one.read, said, split))]) {
    for (const each of matters.filter(one => one.at === node && !spoken.has(one.read))) {
      const index = free.findIndex(said => fits(said, each));
      if (index === -1) continue;
      spoken.add(each.read);
      free.splice(index, 1);
    }
  }
  for (const { read, item, at, harm, choice, no_choice: reason } of matters) {
    if (at !== node || !isPending({ read }) || !(isHarm(harm) || choice) || spoken.has(read)) continue;
    const finding = findingOf(read.point, findings);
    const kept = { ...(isPlainObject(item) ? item : { risk: read.risk, tag: read.tag }), ...(harm === undefined ? {} : { harm }), ...(reason === undefined ? {} : { no_choice: reason }) };
    if (finding?.fixed === true) {
      const { left: _left, holds: _holds, why: _why, cause: _cause, step: _step, option: _option, note: _note, ...rest } = kept;
      out.push({ ...rest, tag: 'resolved', proof: fixedBy(finding) });
      continue;
    }
    notes.push(`kept the point "${clipWords(read.risk, QUOTED)}" in node_summaries.${node}.risks, which this write left out: it is ${isHarm(harm) ? `marked harm ${harm}` : 'left as a choice'}, `
      + `so it leaves the list only as resolved with proof${choice ? ' and no_choice' : ''} or by a person: their answer, or a risk they accepted`);
    out.push(kept);
  }
  return out;
}

const fixedBy = finding => `the check recorded issue ${finding.id} as fixed`;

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

/** Whether the point `item` stays on the list until a proof or a person settles it. */
export const isGuarded = item => { const read = pointOf(item); return read !== null && (isHarm(read.harm) || read.left === 'choice'); };

/** The keys a point goes on with, to a parent run or a request. */
export const marksOfPoint = risk => Object.fromEntries(RISK_MARK_KEYS.filter(key => risk[key] !== undefined).map(key => [key, risk[key]]));
