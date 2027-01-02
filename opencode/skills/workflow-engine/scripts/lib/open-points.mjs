/**
 * What the check says its open points hold up, `open_points` of the runner's
 * verdict (`runner.mjs`): data the engine checks while the check can still put
 * it right, and puts on the step's risks itself when the step closes. Each is
 *
 *   {finding: 4, holds: next, why: not-seen, settled_by: person, cause: "…"}
 *
 * and names what it speaks of by one of four keys: `finding`, an open issue's
 * number; `first`, an open point of the run a second check checks; `point`, the
 * name of a recorded point still open, which gets what the entry says and stays
 * a point of its own; or `risk`, the words of a point that is none of these. `holds: null` says it can't be told,
 * and `accepted: <question id>` that a person's answer to that question, in
 * this step, accepted the issue's risk. A critical issue is accepted only by an
 * answer to a question that names it, and the latest answer about an issue
 * stands (`acceptance`).
 */
import fs from 'node:fs';
import path from 'node:path';

import { asIn } from './home-folder.mjs';
import { FINDING_ASK, RISK_HARMS, RISK_LEFTS, RISK_WEIGHT_VALUES, answeredByHost, attemptNumber, clipWords, compareStamps, isChangeRecord, itemKey, oneLine, pointName, riskOf, roundNumber } from './items.mjs';
import { stronger } from './settled-points.mjs';
import { isPlainObject } from './state-read.mjs';

/** The verdict of a check, relative to the run. */
const RESULT = 'verification/runner-result.json';

const SUBJECTS = ['finding', 'first', 'point', 'risk'];
const KEYS = [...SUBJECTS, 'change', 'holds', 'why', 'settled_by', 'cause', 'harm', 'left', 'accepted'];
/** The longest words of a point: it is one line of a question. */
const WORDS_MAX = 300;

const isWords = value => typeof value === 'string' && value.trim() !== '' && !/[\r\n]/.test(value) && value.length <= WORDS_MAX;

/** The points of the run a second check checks that are not gone, by id. */
function firstPoints(summary) {
  const points = isPlainObject(summary?.second_check) && Array.isArray(summary.second_check.points) ? summary.second_check.points : [];
  return new Map(points.filter(point => isPlainObject(point) && point.found !== 'gone').map(point => [point.id, point]));
}

/** The first thing wrong with the shape of `points`, `{at, why}`, or null. */
export function shapeFault(points) {
  if (!Array.isArray(points)) return { at: 'open_points', why: 'it is a list' };
  const seen = new Set();
  for (const [index, point] of points.entries()) {
    const at = key => `open_points[${index}]${key ? `.${key}` : ''}`;
    if (!isPlainObject(point)) return { at: at(), why: 'each entry is an object' };
    const extra = Object.keys(point).find(key => !KEYS.includes(key));
    if (extra !== undefined) return { at: at(extra), why: `an entry holds only ${KEYS.join(', ')}` };
    const subjects = SUBJECTS.filter(key => point[key] !== undefined);
    if (subjects.length !== 1) return { at: at(), why: 'an entry names one of finding (the number of an open issue), first (a point of the first run), point (the name of an earlier open point) or risk (the words of any other point)' };
    const [subject] = subjects;
    if (subject === 'finding' ? !Number.isInteger(point.finding) : !isWords(point[subject])) return { at: at(subject), why: subject === 'finding' ? 'it is an issue\'s number' : `it is one line of at most ${WORDS_MAX} characters` };
    if (point.accepted !== undefined && (!isWords(point.accepted) || subject !== 'finding' || Object.keys(point).length !== 2)) return { at: at('accepted'), why: 'it is the id of the question whose answer accepted the issue, on an entry holding only finding beside it' };
    for (const key of ['change', 'cause']) if (point[key] !== undefined && !isWords(point[key])) return { at: at(key), why: `it is one line of at most ${WORDS_MAX} characters` };
    for (const [key, values] of Object.entries(RISK_WEIGHT_VALUES)) {
      if (point[key] === undefined || (key === 'holds' && point[key] === null) || values.includes(point[key])) continue;
      return { at: at(key), why: `it is one of ${values.join(', ')}${key === 'holds' ? ', or null where it can\'t be told' : ''}` };
    }
    for (const [key, values] of [['harm', RISK_HARMS], ['left', RISK_LEFTS]]) {
      if (point[key] !== undefined && point[key] !== null && !values.includes(point[key])) return { at: at(key), why: `it is one of ${values.join(', ')}` };
    }
    if (point.holds && !['finding', 'point'].includes(subject) && point.why === undefined) return { at: at('why'), why: `a point that is no issue says why: ${RISK_WEIGHT_VALUES.why.join(', ')}` };
    const name = `${subject} ${oneLine(String(point[subject])).toLowerCase()}`;
    if (seen.has(name)) return { at: at(subject), why: 'an earlier entry already speaks of it' };
    seen.add(name);
  }
  return null;
}

/**
 * The first thing wrong with a verdict's `points` against what the check
 * recorded, `{at, why}`, or null: a number or id it did not record or that is
 * settled, or an open issue no entry speaks of. `findings` are the issues by
 * number, `summary` the summary of the step, `step` its entry in the run and
 * `recorded` the words of each open point on the record by its name.
 */
export function pointsFault(points, { findings, summary, step, recorded = new Map() }) {
  const open = [...findings.values()].filter(finding => finding.fixed !== true).map(finding => finding.id);
  if (points === undefined && open.length === 0) return null;
  const fault = points === undefined ? null : shapeFault(points);
  if (fault !== null) return fault;
  const first = firstPoints(summary);
  for (const [index, point] of (points ?? []).entries()) {
    if (point.finding !== undefined && !open.includes(point.finding)) {
      return { at: `open_points[${index}].finding`, why: findings.has(point.finding) ? `issue ${point.finding} is fixed` : `the check recorded no issue ${point.finding}` };
    }
    if (point.accepted !== undefined) {
      const fallen = acceptance(findings.get(point.finding), { summary, findings, step, cited: point.accepted });
      if (!fallen.stands) return { at: `open_points[${index}].accepted`, why: fallen.why };
    }
    if (point.first !== undefined && !first.has(point.first)) return { at: `open_points[${index}].first`, why: `the first run has no open point ${point.first}, or it is gone` };
    if (point.point !== undefined && !recorded.has(point.point)) return { at: `open_points[${index}].point`, why: `the run has no open point ${point.point}, or it was closed since: leave this entry out` };
  }
  const missing = open.filter(number => !(points ?? []).some(point => point.finding === number));
  if (missing.length === 0) return null;
  return { at: 'open_points', why: `it says nothing of the open ${missing.length === 1 ? 'issue' : 'issues'} ${missing.join(', ')}: give each an entry {finding, holds: now or next, why, settled_by, cause}, with holds: null where it can't be told` };
}

/** The verdict of `node`'s attempt `attempt` in cycle `cycle`; null for any other result, or one that does not read. */
function verdictOf({ runDir, node, attempt, cycle }) {
  let result;
  try {
    result = JSON.parse(fs.readFileSync(path.join(runDir, RESULT), 'utf8'));
  } catch {
    // No verdict yet, or a file the runner's own step already warns of.
    return null;
  }
  if (!isPlainObject(result) || result.result !== 'verdict' || result.node !== node || result.attempt !== attempt) return null;
  // A later cycle has begun since: its verdict is still to come.
  if (Number.isInteger(result.cycle) && Number.isInteger(cycle) && result.cycle < cycle) return null;
  return result;
}

/** The points that verdict speaks of. */
export function openPointsOf(of) {
  const points = verdictOf(of)?.open_points;
  return points === undefined || shapeFault(points) !== null ? [] : points;
}

/**
 * `points` as the step's risks take them: `{name, risk, change?, mark,
 * finding?, first?, earlier?}`, `earlier` for a recorded point an entry names, `name` the point's lasting name and `mark` the fields
 * said, and `accepted` where a person accepted it. One whose issue was fixed or whose first or earlier point is gone since is left out.
 */
export function namedPoints(points, { findings, summary, recorded = new Map() }) {
  const first = firstPoints(summary);
  return asOne(points, recorded).flatMap(({ finding, first: id, point: earlier, risk, change, accepted, ...said }) => {
    const mark = Object.fromEntries(Object.entries(said).filter(([, value]) => value !== null && value !== undefined));
    const rest = { ...(change === undefined ? {} : { change }), ...(accepted === undefined ? {} : { accepted }), mark };
    if (finding !== undefined) {
      const issue = findings.get(finding);
      return issue === undefined || issue.fixed === true ? [] : [{ name: `finding-${finding}`, risk: oneLine(issue.description) || `Issue ${finding}`, ...rest, finding }];
    }
    if (id !== undefined) return first.has(id) ? [{ name: id, risk: first.get(id).risk, ...rest, first: id }] : [];
    if (earlier !== undefined) return recorded.has(earlier) ? [{ name: earlier, risk: recorded.get(earlier), ...rest, earlier: true }] : [];
    return [{ name: pointName({ risk: oneLine(risk), change }), risk: oneLine(risk), ...rest }];
  });
}

/** The entries of a verdict with each recorded point it names and says in its words too as one, under the name. */
function asOne(points, recorded) {
  const inWords = ({ point }) => (recorded.has(point) ? points.find(each => each.risk !== undefined && itemKey(each.risk) === itemKey(recorded.get(point))) : undefined);
  const twice = points.map(inWords);
  return points.flatMap((each, at) => {
    if (twice.includes(each)) return [];
    if (twice[at] === undefined) return [each];
    const { risk: _risk, ...other } = twice[at];
    return [{ ...other, ...Object.fromEntries(Object.entries(each).filter(([, value]) => value !== null)), harm: stronger(other.harm, each.harm) }];
  });
}

/** Whether the record says a person gave the answer `item`: one a coordinator or an agent gave for them, one that names nobody, or one given with nobody reading (`unread`), is none. */
export const byPerson = item => item.actor?.kind === 'person' && [undefined, null, false].includes(item.unread);

/** The words that accept a risk and say nothing else; the last is the option's own label, with or without the mark a recommended one is shown with. */
const ACCEPTS = /^accept(?: it| the risk(?: and list it)?)?\.?(?:\s*\(recommended\))*$/i;

/** Whether the answer `item` took the option that accepts a risk or, where no option is recorded, is nothing but the acceptance. */
export const saysAccept = item => (Array.isArray(item.chosen) && item.chosen.length > 0 ? item.chosen.includes('accept-risk') : ACCEPTS.test(oneLine(String(item.answer ?? item.decision ?? ''))));

/** Whether `item` is a person's answer that accepts the risk of what a findings question asked. */
const isAccepting = item => item.question_id.includes('-findings-') && byPerson(item) && saysAccept(item);

/** Whether `item` took an option its question offered: the ids are recorded, or the answer is the recommended one. Any other answer may be the person's own words. */
export const tookOption = item => (Array.isArray(item.chosen) && item.chosen.length > 0) || item.as_recommended === true;

/** What may stand before and after an issue's title inside a longer question: a quote, a bracket, a backtick or an asterisk, a semicolon, a colon, a dash with spaces, or the end of a sentence. The marks a title itself ends in belong to it. */
const OPENS = /(?:^|["\u201c\u201e\u00ab'\u2018([`*]|;\s*|:\s+|\s[-\u2013\u2014]\s+|[.!?\u2026]\s+)$/u;
const CLOSES = /^(?:[.!?\u2026]+(?=$|[\s;:"\u201d\u00bb)\]'\u2019`*]))?(?:$|["\u201c\u201d\u00bb)\]`*]|['\u2019](?!\p{L})|\s*;|:(?:\s|$)|\s*[([]|\s[-\u2013\u2014](?:\s|$)|(?<=[.!?\u2026])\s)/u;

/** Whether `text` holds `words` as a whole phrase. */
export function holdsPhrase(text, words) {
  for (let at = text.indexOf(words); at !== -1; at = text.indexOf(words, at + 1)) {
    if (OPENS.test(text.slice(0, at)) && CLOSES.test(text.slice(at + words.length))) return true;
  }
  return false;
}

/** Whether `text` opens with the title `words`, a number before it or not, has it in a list, after a colon or a semicolon, or only asks to accept it. */
export function listsTitle(text, words) {
  for (let at = text.indexOf(words); at !== -1; at = text.indexOf(words, at + 1)) {
    if (/(?:^|[;:]\s+)(?:\d+[.)]\s+)?["\u201c\u201e\u00ab'\u2018([`*]*$/u.test(text.slice(0, at)) && CLOSES.test(text.slice(at + words.length))) return true;
    if (/^accept\s+["\u201c\u201e\u00ab'\u2018([`*]*$/iu.test(text.slice(0, at)) && /^["\u201d\u00bb'\u2019)\]`*.?!]*$/u.test(text.slice(at + words.length))) return true;
  }
  return false;
}

/** The title of the issue `finding`, as it compares with the question of `item`. */
const wordsOf = (finding, item) => itemKey(asIn(item.question)(oneLine(finding.description)));

/** Whether the id of the question of `item` ends in the number of the issue `finding`. */
export const namesNumber = (item, finding) => new RegExp(`-findings-(?:finding-|issue-)?0*${finding.id}$`).test(item.question_id ?? '');

/**
 * Whether the question of the answer `item` names the issue `finding`: by its
 * number in the question's id, or by its title as a whole phrase of what was
 * asked. A title that is only a part of a longer one is not named by it, so
 * the longer titles of the check's other issues are taken out first.
 */
function names(item, finding, findings) {
  if (namesNumber(item, finding)) return true;
  const words = wordsOf(finding, item);
  const asked = oneLine(item.question);
  const text = itemKey(asIn(asked)(asked.endsWith(FINDING_ASK) ? asked.slice(0, -FINDING_ASK.length) : asked));
  if (words === '' || !text.includes(words)) return false;
  if (text === words) return true;
  const longer = [...findings.values()].map(each => wordsOf(each, item)).filter(each => each.length > words.length && each.includes(words)).sort((a, b) => b.length - a.length);
  return holdsPhrase(longer.reduce((rest, each) => rest.replaceAll(each, '\n'), text), words);
}

/** Whether `item` names the issue `finding` and no other: a title two issues share tells neither. */
function namesOnly(item, finding, findings) {
  const shared = [...findings.values()].some(each => each.id !== finding.id && wordsOf(each, item) === wordsOf(finding, item));
  return shared ? namesNumber(item, finding) : names(item, finding, findings);
}

/** The order two answers were given in: by attempt, then by time where both have one, then by round; 0 when nothing tells. */
function answerOrder(one, other) {
  const byAttempt = (attemptNumber(one) ?? 1) - (attemptNumber(other) ?? 1);
  if (byAttempt !== 0) return byAttempt;
  const byTime = one.at === undefined || other.at === undefined ? 0 : compareStamps(one.at, other.at);
  return byTime !== 0 ? byTime : (roundNumber(one) ?? 1) - (roundNumber(other) ?? 1);
}

/**
 * Whether a person's answer in the step accepts the risk of the issue
 * `finding`, `{stands, why?, lost?, item?}`: one to the question `cited`, or
 * to any that names the issue. A critical one counts only by name. `why` is
 * the reason for the check, `lost` the one for a step that closes with an
 * acceptance the check could still cite.
 *
 * The latest answer about the issue stands. An answer is about it when it
 * shares the id of an accepting one or its question names this issue alone,
 * never by similar words. One that accepts confirms, under any question; one
 * that took another option takes the acceptance back. Words of the person's
 * own are read by the check that cites the acceptance, so only a critical
 * issue stays open for them.
 *
 * Only the answers of the attempt the step's entry `step` is on count: an
 * acceptance ends when its step is sent back, whoever reads it.
 */
export function acceptance(finding, { summary, findings, step, cited }) {
  const all = answersOf(summary);
  const answers = all.filter(item => isNow(item, step));
  const critical = finding.severity === 'critical';
  const accepting = answers.filter(item => isAccepting(item) && (cited === undefined || item.question_id === cited));
  if (cited !== undefined && accepting.length === 0 && all.some(item => item.question_id === cited && isAccepting(item) && !isNow(item, step))) {
    return { stands: false, why: `the answer under ${cited} accepted a risk before the step was sent back, so it accepts nothing now: say what issue ${finding.id} holds up instead`,
      lost: `the answer under ${cited} was given before the step was sent back` };
  }
  if (cited !== undefined && accepting.length === 0) {
    return { stands: false, why: `the step records no person's answer to ${cited} that accepts a risk`, lost: `the answer under ${cited} does not accept it any more` };
  }
  const taking = accepting.filter(item => (cited === undefined ? namesOnly(item, finding, findings) : !critical || names(item, finding, findings)));
  if (taking.length === 0) {
    return { stands: false, why: `issue ${finding.id} is critical, and the question answered does not name it, so it stays open: say what it holds up instead`,
      lost: `it is critical, and the question answered under ${cited} does not name it` };
  }
  const ids = new Set(taking.map(item => item.question_id));
  // Only the answers about this issue are put in order: one without a time between two others would leave these unsorted.
  const about = answers.filter(item => ids.has(item.question_id) || namesOnly(item, finding, findings))
    .map((item, index) => ({ item, index })).sort((a, b) => answerOrder(a.item, b.item) || a.index - b.index).map(({ item }) => item);
  let accepted = null;
  let again = null;
  for (const item of about) {
    if (saysAccept(item)) [accepted, again] = byPerson(item) ? [item, null] : [accepted, again];
    else if (critical || tookOption(item)) [accepted, again] = [null, item.question_id];
  }
  if (accepted !== null) return { stands: true, item: accepted };
  return { stands: false, why: `issue ${finding.id} was answered again later, under ${again}, and not accepted, so it stays open: say what it holds up instead`,
    lost: `the answer that accepted it was followed by another, under ${again}` };
}

/** The answers of a step's `summary` that may accept a risk or take that back: an operator's, no host's and no change's. */
const answersOf = summary => (Array.isArray(summary?.decisions) ? summary.decisions : [])
  .filter(item => isPlainObject(item) && typeof item.question_id === 'string' && (item.by ?? 'operator') === 'operator' && !answeredByHost(item) && !isChangeRecord(item));

/**
 * The findings questions of a step whose latest answer is a person's and
 * speaks of accepting, by question id: `{item, accepts}`, `accepts` false for
 * words of their own that say more than that.
 */
export function acceptances(summary) {
  const latest = new Map();
  for (const item of answersOf(summary)) {
    if (!item.question_id.includes('-findings-')) continue;
    const held = latest.get(item.question_id);
    if (held === undefined || answerOrder(item, held) >= 0) latest.set(item.question_id, item);
  }
  return new Map([...latest].filter(([, item]) => byPerson(item)).map(([id, item]) => [id, { item, accepts: saysAccept(item) }])
    .filter(([, { item, accepts }]) => accepts || (!tookOption(item) && /^accept/i.test(String(item.answer ?? '').trim()))));
}

/**
 * Whether the answer `item` was given in the attempt its step's entry `step` is
 * on. One recorded without an attempt is of the first, whatever its time: a
 * time typed by hand can be ahead of the clock.
 */
export const isNow = (item, step) => (attemptNumber(item) ?? 1) === (attemptNumber(step) ?? 1);

/** Whether the decision `item` of the step `step` accepted a risk before that step was sent back. */
export const acceptedBefore = (item, step) => typeof item?.question_id === 'string' && isAccepting(item) && !isNow(item, step);

/**
 * What a person is told of the issues and risks they accepted in a step before
 * it was sent back, `{text, under, open}`, or null: one line, the answers it is
 * about, and each matter as `{name, words}`. Only what is certain is named: the answer's question names it, it is
 * open on the step now, and the person gave no answer in this attempt that is
 * about it or whose question names nothing of the step.
 */
export function endedAcceptance(summary, { step, findings }) {
  const open = (Array.isArray(summary?.risks) ? summary.risks : []).map(riskOf).filter(risk => risk?.tag === 'open' && !risk.ways);
  const matters = [
    ...[...findings.values()].map(issue => ({ description: issue.description, id: issue.id, name: `finding-${issue.id}`, open: issue.fixed !== true && open.some(risk => risk.point === `finding-${issue.id}`), about: item => names(item, issue, findings) })),
    ...open.filter(risk => !findings.has(Number(/^finding-(\d+)$/.exec(risk.point)?.[1]))).map(risk => ({ description: risk.risk, name: risk.point, open: true, about: item => holdsPhrase(itemKey(asIn(item.question)(oneLine(item.question).replace(FINDING_ASK, ''))), itemKey(asIn(item.question)(risk.risk))) })),
  ];
  const answers = answersOf(summary).filter(byPerson);
  const now = answers.filter(item => isNow(item, step));
  if (now.some(item => !matters.some(matter => matter.about(item)))) return null;
  // Two that read alike with `~` for the home folder: an answer with it accepted neither.
  const shared = ({ name, description }, item) => matters.some(other => other.open && other.name !== name && itemKey(other.description) !== itemKey(description)
    && itemKey(asIn(item.question)(oneLine(other.description))) === itemKey(asIn(item.question)(oneLine(description))));
  const ended = matters.map(matter => ({ ...matter, last: answers.filter(item => !isNow(item, step) && matter.about(item)).sort(answerOrder).at(-1) }))
    .filter(({ open: stillOpen, about, last }) => stillOpen && last !== undefined && isAccepting(last) && !now.some(about)).filter(each => !shared(each, each.last));
  return ended.length === 0 ? null : { under: ended.map(({ last }) => last), open: ended.map(({ name, description }) => ({ name, words: oneLine(description) })), text: `Before the step was sent back you accepted: ${issueWords(ended)}. That answer no longer counts: ${ended.length === 1 ? 'it is' : 'they are'} open again and ${ended.length === 1 ? 'needs' : 'need'} your answer.` };
}

/** The words of at most three issues, and how many more there are. */
function issueWords(issues) {
  const words = issues.slice(0, 3).map(issue => clipWords(oneLine(issue.description).replace(/[.\s]+$/, ''), 100) || `issue ${issue.id}`);
  return `${words.join('; ')}${issues.length > 3 ? `; and ${issues.length - 3} more` : ''}`;
}

/**
 * What a person is told beside the points of a check, `[{kind, text}]`, never
 * cut from a question: `unlisted`, that git could not list the changed files
 * for the last full review, or that the check ran without a brief to list them, `no_verdict`, that a check which left issues open ended
 * without its verdict in this attempt, and `accepted`, which issues its verdict
 * lists as accepted by an answer whose question names none of them, so that
 * the person can object.
 */
export function checkNotes({ runDir, node, step, cycle, findings, summary }) {
  const attempt = attemptNumber(step) ?? 1;
  return [...unlistedNote({ runDir, node, attempt, cycle, summary }), ...verdictNotes({ runDir, node, step, attempt, cycle, findings, summary })];
}

/**
 * What the last full review up to `cycle` could not list, by its brief; nothing in a second check, whose own lines say it.
 * A check that gave its verdict with no full review's brief had no list at all: `review-brief` refused, as where git cannot start.
 */
function unlistedNote({ runDir, node, attempt, cycle, summary }) {
  if (isPlainObject(summary?.second_check) || !(Number(cycle) > 0)) return [];
  for (let number = Number(cycle); number > 0; number -= 1) {
    let brief;
    try {
      brief = JSON.parse(fs.readFileSync(path.join(runDir, 'verification', `review-brief-${number}.json`), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      return [];
    }
    // A narrow re-check reads only what a fix touched: the review it follows is the one that read the change.
    if (brief?.mode === 'recheck') continue;
    return typeof brief?.unlisted !== 'string' ? []
      : [{ kind: 'unlisted', text: `Git could not list which files changed (${brief.unlisted}), so the check may have missed some.` }];
  }
  // Only a check of the verification loop gives a verdict, so any other step's check says nothing.
  return verdictOf({ runDir, node, attempt, cycle }) === null ? []
    : [{ kind: 'unlisted', text: 'The check had no list of which files changed, so it may have missed some.' }];
}

/** The notes on the verdict: one that never came, and what it took as accepted. */
function verdictNotes({ runDir, node, step, attempt, cycle, findings, summary }) {
  const result = verdictOf({ runDir, node, attempt, cycle });
  if (result === null) {
    const open = [...findings.values()].filter(issue => issue.fixed !== true);
    // Only a check of the verification loop owes a verdict: its cycle has a review brief.
    if (open.length === 0 || !fs.existsSync(path.join(runDir, 'verification', `review-brief-${cycle}.json`))) return [];
    return [{ kind: 'no_verdict', text: `The check ended without its verdict; it had recorded ${open.length} open ${open.length === 1 ? 'issue' : 'issues'}: ${issueWords(open)}.` }];
  }
  const by = new Map();
  for (const point of openPointsOf({ runDir, node, attempt, cycle })) {
    const issue = point.accepted === undefined ? undefined : findings.get(point.finding);
    if (issue === undefined || issue.fixed === true) continue;
    const { stands, item: answer } = acceptance(issue, { summary, findings, step, cited: point.accepted });
    if (!stands || names(answer, issue, findings)) continue;
    by.set(answer, [...(by.get(answer) ?? []), issue]);
  }
  return [...by].map(([answer, issues]) => ({
    kind: 'accepted',
    text: `Also listed as accepted, by the answer to "${clipWords(oneLine(answer.question ?? answer.question_id).replace(FINDING_ASK, ''), 100)}": ${issueWords(issues)}.`,
  }));
}
