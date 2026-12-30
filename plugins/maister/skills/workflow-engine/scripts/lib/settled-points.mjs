/**
 * How a point leaves the open list, and what holds it there.
 *
 * A step says of a point what it could do to somebody (`harm`) and why it is
 * still open (`left`). A point marked with a harm, or left as a person's
 * choice, leaves the list in one of three ways: `resolved` with `proof`, one
 * line on what shows it; by an answer of the person's, `answered`, that is
 * found where the step says it stands; or by a risk they accepted
 * (`acceptance`). A choice needs `no_choice` beside its proof, why it was none
 * after all. Any other way out, leaving the point unsaid included, puts it back
 * as open with a note. A point with neither mark goes as it always did.
 *
 * Nothing here can tell whether a proof is true, whether a mark is right or
 * whether an answer was carried out, and no text says otherwise.
 */
import { FINDING_ASK, PROOF_MAX, RISK_HARMS, RISK_LEFTS, RISK_MARK_KEYS, answeredByHost, clipWords, compareStamps, isChangeRecord, isEarlierAnswer, itemKey, markedChoice, oneLine, riskOf } from './items.mjs';
import { acceptance, byPerson, holdsPhrase, tookOption } from './open-points.mjs';
import { frozenIds } from './question-triage.mjs';
import { findingOf } from './risk-weight.mjs';
import { sameMatter } from './left-points.mjs';
import { isPlainObject } from './state-read.mjs';

const listOf = value => (Array.isArray(value) ? value : []);
const list = values => `${values.slice(0, -1).join(', ')} or ${values.at(-1)}`;
const isHarm = harm => harm !== undefined && harm !== 'none';

/** What a check of a page finds is fixed by the review loop, never by the step itself, when it could do one of these. */
const NEVER_FIXED_HERE = ['access', 'data', 'money', 'promise'];

/** How many words of a point or a reason a note repeats. */
const QUOTED = 100;

/** Whether `item` is a point: a risk that is no product choice, well formed or not. */
function pointOf(item) {
  const read = riskOf(item);
  return read === null || read.ways || markedChoice(item) !== null ? null : read;
}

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

/** Every point the run's `summaries` hold, one entry for each matter: the harm and the choice it was ever marked as, and its newest reading. */
function mattersOf(doc, summaries, node) {
  const nodes = isPlainObject(doc.workflow?.nodes) ? doc.workflow.nodes : {};
  const matters = [];
  for (const id of frozenIds(nodes)) {
    // A step waiting to run again holds an earlier attempt's word; the step being written is judged on its own.
    if (id !== node && (nodes[id]?.status ?? 'pending') === 'pending') continue;
    for (const item of listOf(summaries[id]?.risks)) {
      const read = pointOf(item);
      if (read === null) continue;
      let matter = matters.find(each => each.readings.some(one => sameMatter(one, read)));
      if (matter === undefined) matters.push(matter = { readings: [], choice: false });
      matter.readings.push(read);
      Object.assign(matter, { read, item, at: id });
      if (isHarm(read.harm) || matter.harm === undefined) matter.harm = read.harm ?? matter.harm;
      if (read.settled_by !== undefined) matter.settled_by = read.settled_by;
      if (read.no_choice !== undefined) Object.assign(matter, { no_choice: read.no_choice, choice: false });
      if (read.left === 'choice') matter.choice = true;
    }
  }
  return matters;
}

/** Whether the newest reading of `matter` leaves it to be settled. */
const isPending = matter => ['open', 'later', 'stop'].includes(matter.read.tag);

/** The points the run ends with that are still to be settled and say what harm they could do or why they are left, each `{...read, harm?, left?}` in its newest reading. */
export const markedAtClose = doc => mattersOf(doc, isPlainObject(doc.node_summaries) ? doc.node_summaries : {}, null)
  .filter(matter => isPending(matter) && (isHarm(matter.harm) || matter.read.left !== undefined))
  .map(({ read, harm }) => ({ ...read, ...(harm === undefined ? {} : { harm }) }));

/** The words of the question of the answer `item`, as they compare. */
function askedWords(item) {
  const asked = oneLine(item.question);
  return itemKey(asked.endsWith(FINDING_ASK) ? asked.slice(0, -FINDING_ASK.length) : asked);
}

/** Whether the question of `item` names `point`: asked under its name, in its words, or with them as a whole phrase that is no part of another point's. */
function namesPoint(item, point, others) {
  if (point.point !== undefined && item.question_id === point.point) return true;
  const [asked, words] = [askedWords(item), itemKey(point.risk)];
  if (words === '' || !asked.includes(words)) return false;
  if (asked === words) return true;
  const longer = others.map(each => itemKey(each.risk)).filter(each => each.length > words.length && each.includes(words)).sort((a, b) => b.length - a.length);
  return holdsPhrase(longer.reduce((rest, each) => rest.replaceAll(each, '\n'), asked), words);
}

const givenAs = item => itemKey(oneLine(item.answer ?? item.decision));

/**
 * What the recorded answer `answered` points to: `{item}`, or `{why}` when it
 * settles nothing. A person gave it, it took an option its question offered, it
 * is the latest answer to that question, and the question names `point`.
 */
export function answerFound(doc, answered, point, others = []) {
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
  if (!namesPoint(item, point, others)) return { why: `the question ${id} does not name this point` };
  if (!tookOption(item)) return { why: `nothing records the answer under ${id} as one of the options it offered` };
  return { item };
}

/**
 * The risks step `node` recorded, `risks`, with every guarded point that left
 * the list the wrong way back on it. `before` holds the summaries as they stood
 * before this write, `summary` the step's own now, `findings` the check's
 * issues; `browser` is set for the step that checks the pages in a browser, and
 * `adopted` when the step takes over a finished sub-run, which judged its own.
 */
export function guarded(risks, { doc, node, before, summary, findings, browser = false, adopted = false, notes }) {
  const matters = mattersOf(doc, before, node);
  const matterOf = read => matters.find(each => each.readings.some(one => sameMatter(one, read)));
  const others = matters.map(each => each.read);
  const sent = risks.map(item => ({ item, read: pointOf(item) }));
  const isOpenCopy = (read, index) => sent.some((each, at) => at !== index && each.read !== null && each.read.tag === 'open' && sameMatter(each.read, read));
  const out = sent.flatMap(({ item, read }, index) => {
    if (read === null) return [item];
    const matter = matterOf(read);
    const at = `node_summaries.${node}.risks[${index}]`;
    const own = isPlainObject(item) ? { ...item } : { risk: read.risk, tag: read.tag, ...(read.change === null ? {} : { change: read.change }) };
    const marks = {};
    if (isHarm(matter?.harm) && !isHarm(read.harm)) {
      marks.harm = matter.harm;
      if (read.harm === 'none') notes.push(`kept harm ${matter.harm} on ${at}: a later write does not lift it`);
    }
    if (matter?.no_choice !== undefined && read.no_choice === undefined && ['open', 'later', 'resolved'].includes(read.tag)) marks.no_choice = matter.no_choice;
    const harm = marks.harm ?? read.harm;
    const choice = matter?.choice === true && isPending(matter) && read.no_choice === undefined;
    if (['open', 'later', 'stop'].includes(read.tag)) {
      if (choice && read.tag !== 'stop' && read.left !== 'choice') {
        marks.left = 'choice';
        if (read.left !== undefined) notes.push(`kept left choice on ${at}: a choice stays one until a reading says why it was none, in no_choice`);
      }
      return [Object.keys(marks).length ? { ...own, ...marks } : item];
    }
    const back = why => {
      notes.push(`kept ${at} open: ${why}`);
      if (isOpenCopy(read, index)) return [];
      const { proof: _proof, answered: _answered, no_choice: _none, step: _step, settled_by: _settler, ...rest } = own;
      return [{ ...rest, ...marks, tag: 'open', ...(choice ? { left: 'choice' } : {}) }];
    };
    const settled = extra => {
      if (read.tag === 'resolved' && matter?.settled_by !== undefined && read.settled_by === undefined) marks.settled_by = matter.settled_by;
      return [{ ...own, ...marks, ...extra }];
    };
    if (read.answered !== undefined) {
      const same = matter?.readings.some(each => each.answered !== undefined && ['step', 'question_id', 'answer'].every(key => each.answered[key] === read.answered[key]) && !isPending(matter));
      if (same) return settled({ answered: matter.readings.findLast(each => each.answered !== undefined).answered });
      if (adopted) return settled({});
      const { item: found, why } = answerFound(doc, read.answered, { ...read, point: read.point ?? matter?.read.point }, others);
      return found === undefined ? back(why) : settled({ answered: { ...read.answered, ...(oneLine(found.question) === '' ? {} : { question: oneLine(found.question) }) } });
    }
    // The writer has judged this already: it keeps `accepted` only while a person's answer bears it out (`takeAccepted`).
    if (read.accepted !== undefined) return settled({});
    const finding = findingOf(read.point ?? matter?.read.point, findings);
    if (finding !== null && finding.fixed !== true && acceptance(finding, { summary, findings }).stands) return [Object.keys(marks).length ? { ...own, ...marks } : item];
    const pending = matter !== undefined && isPending(matter);
    const held = (pending && (isHarm(harm) || choice)) || (read.tag === 'resolved' && isHarm(harm) && !(matter !== undefined && !pending));
    if (read.tag === 'resolved' && read.proof === undefined) {
      if (held && finding?.fixed === true) return settled({ proof: fixedBy(finding) });
      const earlier = pending ? undefined : matter?.read;
      if (earlier?.proof !== undefined) return settled({ proof: earlier.proof });
      if (earlier?.answered !== undefined) return settled({ answered: earlier.answered });
    }
    if (read.tag === 'resolved' && read.proof !== undefined) {
      if (choice) return back('it was left as a choice, which the run never settles. A person answers it, or no_choice says beside its proof why it was none');
      if (browser && NEVER_FIXED_HERE.includes(harm)) return back(`it is marked harm ${harm}, which the browser checks do not settle; leave it open with its option`);
      if (held && isOpenCopy(read, index)) {
        notes.push(`kept the point of ${at} open: this write sends it both open and resolved`);
        return [];
      }
      return settled({});
    }
    if (!held) return [Object.keys(marks).length ? { ...own, ...marks } : item];
    return back(choice ? `it was left as a choice and was sent as ${read.tag}, and no person's answer settles it`
      : `it is marked harm ${harm} and was sent as ${read.tag} without proof. Send it resolved with proof, one line on what shows it is settled`);
  });
  for (const { read, item, at, harm, choice, no_choice: reason } of matters) {
    if (at !== node || !isPending({ read }) || !(isHarm(harm) || choice)) continue;
    if (out.some(each => { const now = pointOf(each); return now !== null && (sameMatter(now, read)); })) continue;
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
