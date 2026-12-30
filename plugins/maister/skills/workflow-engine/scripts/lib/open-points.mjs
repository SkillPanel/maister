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
 * and `accepted: true` that a person accepted the issue's risk in this step.
 */
import fs from 'node:fs';
import path from 'node:path';

import { RISK_WEIGHT_VALUES, oneLine, pointName } from './items.mjs';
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
    if (point.accepted !== undefined && (point.accepted !== true || subject !== 'finding' || Object.keys(point).length !== 2)) return { at: at('accepted'), why: 'it is true, on an entry holding only finding beside it' };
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
  const accepting = (Array.isArray(summary?.decisions) ? summary.decisions : []).some(isAccepting);
  for (const [index, point] of (points ?? []).entries()) {
    if (point.finding !== undefined && !open.includes(point.finding)) {
      return { at: `open_points[${index}].finding`, why: findings.has(point.finding) ? `issue ${point.finding} is fixed` : `the check recorded no issue ${point.finding}` };
    }
    if (point.accepted === true && !accepting) return { at: `open_points[${index}].accepted`, why: 'the step records no answer that accepts a risk, and only a person\'s answer does' };
    if (point.first !== undefined && !first.has(point.first)) return { at: `open_points[${index}].first`, why: `the first run has no open point ${point.first}, or it is gone` };
  }
  const missing = open.filter(number => !(points ?? []).some(point => point.finding === number));
  if (missing.length === 0) return null;
  return { at: 'open_points', why: `it says nothing of the open ${missing.length === 1 ? 'issue' : 'issues'} ${missing.join(', ')}: give each an entry {finding, holds: now or next, why, settled_by, cause}, with holds: null where it can't be told` };
}

/** The points the verdict of `node`'s attempt `attempt` in cycle `cycle` speaks of; none for any other result, or one that does not read. */
export function openPointsOf({ runDir, node, attempt, cycle }) {
  let result;
  try {
    result = JSON.parse(fs.readFileSync(path.join(runDir, RESULT), 'utf8'));
  } catch {
    // No verdict yet, or a file the runner's own step already warns of.
    return [];
  }
  if (!isPlainObject(result) || result.result !== 'verdict' || result.node !== node || result.attempt !== attempt) return [];
  // A later cycle has begun since: its verdict is still to come.
  if (Number.isInteger(result.cycle) && Number.isInteger(cycle) && result.cycle < cycle) return [];
  return result.open_points === undefined || shapeFault(result.open_points) !== null ? [] : result.open_points;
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
    const rest = { ...(change === undefined ? {} : { change }), ...(accepted === true ? { accepted } : {}), mark };
    if (finding !== undefined) {
      const issue = findings.get(finding);
      return issue === undefined || issue.fixed === true ? [] : [{ name: `finding-${finding}`, risk: oneLine(issue.description) || `Issue ${finding}`, ...rest, finding }];
    }
    if (id !== undefined) return first.has(id) ? [{ name: id, risk: first.get(id).risk, ...rest, first: id }] : [];
    return [{ name: pointName({ risk: oneLine(risk), change }), risk: oneLine(risk), ...rest }];
  });
}

/** Whether `item` is an answer that accepts the risk of what a findings question asked. */
function isAccepting(item) {
  if (!isPlainObject(item) || typeof item.question_id !== 'string' || !item.question_id.includes('-findings-') || item.by === 'default') return false;
  return (Array.isArray(item.chosen) && item.chosen.includes('accept-risk')) || /^accept\b/i.test(String(item.answer ?? item.decision ?? ''));
}

/** Whether `item` is such an answer to a question named by the number of finding `number`. */
export const accepts = (item, number) => isAccepting(item) && new RegExp(`-findings-(?:finding-)?0*${number}$`).test(item.question_id);
