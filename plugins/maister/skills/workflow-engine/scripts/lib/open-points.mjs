/**
 * What the check says its open points hold up, `open_points` of the runner's
 * verdict (`runner.mjs`): data the engine checks while the check can still put
 * it right, and puts on the step's risks itself when the step closes. Each is
 *
 *   {finding: 4, holds: next, why: not-seen, settled_by: person, cause: "…"}
 *
 * and names what it speaks of by one of three keys: `finding`, an open issue's
 * number; `first`, an open point of the run a second check checks; or `risk`,
 * the words of a point that is neither. `holds: null` says it can't be told,
 * and `accepted: <question id>` that a person's answer to that question, in
 * this step, accepted the issue's risk. A critical issue is accepted only by an
 * answer to a question that names it, and the latest answer about an issue
 * stands (`acceptance`).
 */
import fs from 'node:fs';
import path from 'node:path';

import { FINDING_ASK, RISK_WEIGHT_VALUES, answeredByHost, attemptNumber, clipWords, compareStamps, isChangeRecord, itemKey, oneLine, pointName, roundNumber } from './items.mjs';
import { isPlainObject } from './state-read.mjs';

/** The verdict of a check, relative to the run. */
const RESULT = 'verification/runner-result.json';

const SUBJECTS = ['finding', 'first', 'risk'];
const KEYS = [...SUBJECTS, 'change', 'holds', 'why', 'settled_by', 'cause', 'accepted'];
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
    if (subjects.length !== 1) return { at: at(), why: 'an entry names one of finding (the number of an open issue), first (a point of the first run) or risk (the words of any other point)' };
    const [subject] = subjects;
    if (subject === 'finding' ? !Number.isInteger(point.finding) : !isWords(point[subject])) return { at: at(subject), why: subject === 'finding' ? 'it is an issue\'s number' : `it is one line of at most ${WORDS_MAX} characters` };
    if (point.accepted !== undefined && (!isWords(point.accepted) || subject !== 'finding' || Object.keys(point).length !== 2)) return { at: at('accepted'), why: 'it is the id of the question whose answer accepted the issue, on an entry holding only finding beside it' };
    for (const key of ['change', 'cause']) if (point[key] !== undefined && !isWords(point[key])) return { at: at(key), why: `it is one line of at most ${WORDS_MAX} characters` };
    for (const [key, values] of Object.entries(RISK_WEIGHT_VALUES)) {
      if (point[key] === undefined || (key === 'holds' && point[key] === null) || values.includes(point[key])) continue;
      return { at: at(key), why: `it is one of ${values.join(', ')}${key === 'holds' ? ', or null where it can\'t be told' : ''}` };
    }
    if (point.holds && subject !== 'finding' && point.why === undefined) return { at: at('why'), why: `a point that is no issue says why: ${RISK_WEIGHT_VALUES.why.join(', ')}` };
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
 * number, `summary` the summary of the step.
 */
export function pointsFault(points, { findings, summary }) {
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
      const fallen = acceptance(findings.get(point.finding), { summary, findings, cited: point.accepted });
      if (!fallen.stands) return { at: `open_points[${index}].accepted`, why: fallen.why };
    }
    if (point.first !== undefined && !first.has(point.first)) return { at: `open_points[${index}].first`, why: `the first run has no open point ${point.first}, or it is gone` };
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
 * finding?, first?}`, `name` the point's lasting name and `mark` the fields
 * said, and `accepted` where a person accepted it. One whose issue was fixed or whose first point is gone since is left out.
 */
export function namedPoints(points, { findings, summary }) {
  const first = firstPoints(summary);
  return points.flatMap(({ finding, first: id, risk, change, accepted, ...said }) => {
    const mark = Object.fromEntries(Object.entries(said).filter(([, value]) => value !== null && value !== undefined));
    const rest = { ...(change === undefined ? {} : { change }), ...(accepted === undefined ? {} : { accepted }), mark };
    if (finding !== undefined) {
      const issue = findings.get(finding);
      return issue === undefined || issue.fixed === true ? [] : [{ name: `finding-${finding}`, risk: oneLine(issue.description) || `Issue ${finding}`, ...rest, finding }];
    }
    if (id !== undefined) return first.has(id) ? [{ name: id, risk: first.get(id).risk, ...rest, first: id }] : [];
    return [{ name: pointName({ risk: oneLine(risk), change }), risk: oneLine(risk), ...rest }];
  });
}

/** Whether `item` is a person's answer that accepts the risk of what a findings question asked. */
function isAccepting(item) {
  if (!isPlainObject(item) || typeof item.question_id !== 'string' || !item.question_id.includes('-findings-') || (item.by ?? 'operator') !== 'operator' || (item.actor?.kind ?? 'person') !== 'person') return false;
  return (Array.isArray(item.chosen) && item.chosen.includes('accept-risk')) || /^accept\b/i.test(String(item.answer ?? item.decision ?? ''));
}

/** What may stand before and after an issue's title inside a longer question: a quote, a bracket, a semicolon or the end of a sentence. */
const OPENS = /(?:^|["\u201c\u201e\u00ab'\u2018(]|;\s*|[.!?]\s+)$/u;
const CLOSES = /^(?:$|["\u201c\u201d\u00bb)]|['\u2019](?!\p{L})|\s*;|[.!?](?:$|[\s"\u201d\u00bb)'\u2019]))/u;

/** `text` with each place that names `words` as a whole phrase left out, or `text` itself where none does. */
function withoutPhrase(text, words) {
  let out = '';
  let from = 0;
  for (let at = text.indexOf(words); at !== -1; at = text.indexOf(words, at + 1)) {
    if (at < from || !OPENS.test(text.slice(0, at)) || !CLOSES.test(text.slice(at + words.length))) continue;
    out += `${text.slice(from, at)}\n`;
    from = at + words.length;
  }
  return from === 0 ? text : out + text.slice(from);
}

const wordsOf = finding => itemKey(oneLine(finding.description));

/**
 * Whether the question of the answer `item` names the issue `finding`: by its
 * number in the question's id, or by its title as a whole phrase of what was
 * asked. A title that only begins or ends a longer one is not named by it, so
 * the longer titles of the check's other issues are read first.
 */
function names(item, finding, findings) {
  if (new RegExp(`-findings-(?:finding-|issue-)?0*${finding.id}$`).test(item.question_id ?? '')) return true;
  const words = wordsOf(finding);
  const asked = oneLine(item.question);
  const text = itemKey(asked.endsWith(FINDING_ASK) ? asked.slice(0, -FINDING_ASK.length) : asked);
  if (words === '' || !text.includes(words)) return false;
  if (text === words) return true;
  const longer = [...findings.values()].map(wordsOf).filter(each => each.length > words.length && each.includes(words)).sort((a, b) => b.length - a.length);
  const rest = longer.reduce(withoutPhrase, text);
  return withoutPhrase(rest, words) !== rest;
}

/** The order two answers were given in: by attempt, then by time where both have one, then by round; 0 when nothing tells. */
function answerOrder(one, other) {
  const byAttempt = (attemptNumber(one) ?? 1) - (attemptNumber(other) ?? 1);
  if (byAttempt !== 0) return byAttempt;
  const byTime = one.at === undefined || other.at === undefined ? 0 : compareStamps(one.at, other.at);
  return byTime !== 0 ? byTime : (roundNumber(one) ?? 1) - (roundNumber(other) ?? 1);
}

/** The questions the check's loop asks of itself, whether to go on: they never ask of an issue. */
const LOOP_QUESTION = /-(?:fix-loop|go-on)$/;

/**
 * Whether a person's answer in the step accepts the risk of the issue
 * `finding`, `{stands, why?, item?}`: one to the question `cited`, or to any
 * that names the issue. A critical one counts only by name.
 *
 * The latest answer about the issue stands. Two answers are about one issue
 * when they share their question's id or both questions name it, never by
 * similar words. A later answer that accepts nothing and names no issue of the
 * check may be about this one: only a critical issue stays open for that.
 * `again` is the id of an answer that took it back or may have.
 */
export function acceptance(finding, { summary, findings, cited }) {
  const answers = (Array.isArray(summary?.decisions) ? summary.decisions : [])
    .filter(item => isPlainObject(item) && typeof item.question_id === 'string' && (item.by ?? 'operator') === 'operator' && !answeredByHost(item) && !isChangeRecord(item))
    .map((item, index) => ({ item, index })).sort((a, b) => answerOrder(a.item, b.item) || a.index - b.index).map(({ item }) => item);
  const critical = finding.severity === 'critical';
  const accepting = answers.filter(isAccepting);
  if (cited !== undefined && !accepting.some(item => item.question_id === cited)) return { stands: false, why: `the step records no person's answer to ${cited} that accepts a risk` };
  const taking = accepting.filter(item => (cited === undefined ? true : item.question_id === cited) && ((cited !== undefined && !critical) || names(item, finding, findings)));
  if (taking.length === 0) return { stands: false, why: `issue ${finding.id} is critical, and the question answered does not name it, so it stays open: say what it holds up instead` };
  const ids = new Set(taking.map(item => item.question_id));
  const last = answers.filter(item => ids.has(item.question_id) || names(item, finding, findings)).at(-1);
  if (!isAccepting(last)) {
    return { stands: false, again: last.question_id, why: `issue ${finding.id} was answered again later, under ${last.question_id}, and not accepted, so it stays open: say what it holds up instead` };
  }
  const untold = !critical ? undefined : answers.find(item => answerOrder(item, last) > 0 && !isAccepting(item) && !LOOP_QUESTION.test(item.question_id)
    && ![...findings.values()].some(issue => names(item, issue, findings)));
  if (untold !== undefined) {
    return { stands: false, again: untold.question_id, why: `a later answer, ${untold.question_id}, accepts nothing and names no issue the check recorded, so whether issue ${finding.id} is still accepted can't be told and it stays open: say what it holds up instead` };
  }
  return { stands: true, item: last };
}

/** The words of at most three issues, and how many more there are. */
function issueWords(issues) {
  const words = issues.slice(0, 3).map(issue => clipWords(oneLine(issue.description).replace(/[.\s]+$/, ''), 100) || `issue ${issue.id}`);
  return `${words.join('; ')}${issues.length > 3 ? `; and ${issues.length - 3} more` : ''}`;
}

/**
 * What a person is told beside the points of a check, `[{kind, text}]`, never
 * cut from a question: `unlisted`, that git could not list the changed files
 * for the last full review, `no_verdict`, that a check which left issues open ended
 * without its verdict in this attempt, and `accepted`, which issues its verdict
 * lists as accepted by an answer whose question names none of them, so that
 * the person can object.
 */
export function checkNotes({ runDir, node, attempt, cycle, findings, summary }) {
  return [...unlistedNote({ runDir, cycle, summary }), ...verdictNotes({ runDir, node, attempt, cycle, findings, summary })];
}

/** What the last full review up to `cycle` could not list, by its brief; nothing in a second check, whose own lines say it. */
function unlistedNote({ runDir, cycle, summary }) {
  if (isPlainObject(summary?.second_check)) return [];
  for (let number = Number(cycle); number > 0; number -= 1) {
    let brief;
    try {
      brief = JSON.parse(fs.readFileSync(path.join(runDir, 'verification', `review-brief-${number}.json`), 'utf8'));
    } catch {
      return [];
    }
    // A narrow re-check reads only what a fix touched: the review it follows is the one that read the change.
    if (brief?.mode === 'recheck') continue;
    return typeof brief?.unlisted !== 'string' ? []
      : [{ kind: 'unlisted', text: `Git could not list which files changed (${brief.unlisted}), so the check may have missed some.` }];
  }
  return [];
}

/** The notes on the verdict: one that never came, and what it took as accepted. */
function verdictNotes({ runDir, node, attempt, cycle, findings, summary }) {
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
    const { stands, item: answer } = acceptance(issue, { summary, findings, cited: point.accepted });
    if (!stands || names(answer, issue, findings)) continue;
    by.set(answer, [...(by.get(answer) ?? []), issue]);
  }
  return [...by].map(([answer, issues]) => ({
    kind: 'accepted',
    text: `Also listed as accepted, by the answer to "${clipWords(oneLine(answer.question ?? answer.question_id).replace(FINDING_ASK, ''), 100)}": ${issueWords(issues)}.`,
  }));
}
