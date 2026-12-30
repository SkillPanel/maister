/**
 * What a person is shown of a second check (`second-check.mjs`): the lines
 * that say what was checked and what came of the first run's points, the open
 * points as a checkpoint lists them, and why none of them lets the check be
 * closed by itself. The question, More details, the brief, the dashboard and a
 * driver's request all draw from here, so they say the same.
 *
 * It reads the record alone and knows neither the writer nor a file, so the
 * renderers can import it.
 */

import { RISK_WEIGHT_KEYS, itemKey, markedChoice, oneLine, riskOf } from './items.mjs';
import { inOrder } from './risk-weight.mjs';
import { isPlainObject } from './state-read.mjs';

/** Most file names a line names, and the room one may take. */
const FILES_SHOWN = 3;
const FILE_CHARS = 60;
export const TITLE_CHARS = 80;

export const clip = (text, max) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);
const listOf = value => (Array.isArray(value) ? value : []);
const plural = (count, one) => `${count} ${one}${count === 1 ? '' : 's'}`;

/** The run a state says it checks again, `{run, title, workflow}`, or null for any other run. */
export function linkOf(doc) {
  const link = doc?.task?.second_check;
  return isPlainObject(link) && typeof link.run === 'string' && link.run !== '' ? link : null;
}

/** The result a second check recorded, on the summary of the step that checked, or null. */
export function recordOf(doc) {
  const summaries = isPlainObject(doc?.node_summaries) ? Object.values(doc.node_summaries) : [];
  return summaries.find(each => isPlainObject(each) && isPlainObject(each.second_check))?.second_check ?? null;
}

/** Whether a point comes before every other: critical, or one its run said to settle first. */
export const isPressing = point => point.severity === 'critical' || point.holds === 'now';

/** How the list of open points opens a point of the first run, by its answer. */
const OPENINGS = { still_there: 'Still there: ', could_not_tell: 'Could not tell: ' };

const countOf = (record, answer) => listOf(record.points).filter(point => point.answer === answer).length;

/** A path cut from its front, where it says least. */
const shownFile = file => (file.length <= FILE_CHARS ? file : `…${file.slice(1 - FILE_CHARS)}`);

function filesText(files, count) {
  const shown = files.slice(0, FILES_SHOWN).map(shownFile).join(', ');
  return count > FILES_SHOWN ? `${shown} (+${count - FILES_SHOWN} more)` : shown;
}

/** The three counts, as every line that gives them says them. */
export function countsText(record) {
  return `${countOf(record, 'gone')} gone, ${countOf(record, 'still_there')} still there, ${countOf(record, 'could_not_tell')} could not be told`;
}

/** The lines that say what was checked, what it was compared with and what came of the points. */
export function secondCheckLines(record, link) {
  const { uncommitted_count: dirty, changed_count: since, not_read: left } = record;
  const at = `at commit ${String(record.commit).slice(0, 7)}`;
  const kind = oneLine(link?.workflow);
  const compared = { same: 'the same files as the first run checked.', changed: `changed since: ${filesText(listOf(record.changed), since)}.` }[record.compared]
    ?? "it can't be told what the first run ended on.";
  const from = record.read_from === 'named' ? ' What the first check covered is not on record, so this one read only the files its open points and work log name.' : '';
  const others = left > 0 ? ` ${left} other changed ${left === 1 ? 'file was' : 'files were'} not read; whose work that is can't be told.` : '';
  return [
    `Checked: "${clip(oneLine(link?.title), TITLE_CHARS)}"${kind ? ` (${kind})` : ''}, ${at}, ${dirty > 0 ? `with ${plural(dirty, 'uncommitted file')}: ${filesText(listOf(record.uncommitted), dirty)}.` : 'no uncommitted files.'}`,
    `Compared: ${compared}${from}${others}`,
    listOf(record.points).length ? `Its open points: ${countsText(record)}.` : 'It left no open points.',
  ];
}

/** What was run or read for a point and what it showed, or why it could not be told; '' with neither. */
export function evidenceText(point) {
  const { ran, read, shows } = isPlainObject(point.evidence) ? point.evidence : {};
  const by = ran ? `ran ${ran}` : read ? `read ${read}` : '';
  return [by && shows ? `${by}: ${shows}` : by || shows || '', point.reason ?? ''].filter(Boolean).join('; ');
}

/** The lines More details adds: the points that are gone, what the check could not match or left out, and the changed files it was not given. */
export function secondCheckDetails(record) {
  const gone = listOf(record.points).filter(point => point.answer === 'gone');
  const unread = listOf(record.not_read_files);
  const nameless = listOf(record.points).filter(point => point.point === undefined).length;
  const { earlier = 0, choices = 0 } = isPlainObject(record.not_checked) ? record.not_checked : {};
  const left = [earlier ? `${plural(earlier, 'point')} from before the change was built` : '', choices ? plural(choices, 'open choice') : ''].filter(Boolean);
  return {
    gone: gone.map(point => `${point.risk} — ${evidenceText(point)}`),
    notes: [
      ...(nameless ? [`${plural(nameless, 'point')} ${nameless === 1 ? 'has' : 'have'} no name in the first run, so it can't be told whether ${nameless === 1 ? 'it' : 'one of them'} is also a numbered finding.`] : []),
      ...(left.length ? [`${left.join(', and ')}, ${earlier + choices === 1 ? 'was' : 'were'} not checked.`] : []),
    ],
    unread: unread.length ? [`${unread.join(', ')}${record.not_read > unread.length ? ` (+${record.not_read - unread.length} more)` : ''}`] : [],
  };
}

/** The issues of this run by number. */
const issuesOf = doc => new Map(listOf(doc.verification_context?.issues_found).filter(isPlainObject).map(issue => [`finding-${issue.id}`, issue]));

/**
 * The stretch `closing` with the open points of a second check: the first
 * run's that are not gone, then the new ones, in the order `risk-weight.mjs`
 * reads them. A critical point is drawn as one to settle first, whatever its
 * run said of it. A new risk that is one of the first run's points under
 * another name is left out. Itself for any other run.
 */
export function withFirstPoints(closing, doc) {
  const record = linkOf(doc) === null ? null : recordOf(doc);
  if (record === null || !closing) return closing;
  const issues = issuesOf(doc);
  const left = listOf(record.points).filter(point => point.answer !== 'gone');
  const named = new Set(left.map(point => `finding-${point.finding}`));
  const words = new Set(left.flatMap(point => [point.risk, issues.get(`finding-${point.finding}`)?.description]).filter(Boolean).map(itemKey));
  const first = ['still_there', 'could_not_tell'].flatMap(answer => left.filter(point => point.answer === answer)).map(point => ({
    risk: `${OPENINGS[point.answer]}${point.risk}`,
    tag: 'open',
    ...(point.change ? { change: point.change } : {}),
    ...Object.fromEntries(RISK_WEIGHT_KEYS.filter(key => point[key] !== undefined).map(key => [key, point[key]])),
    // A cause is a word of the run that recorded it: the same word of two runs is two causes.
    ...(point.cause ? { cause: `${point.run ?? linkOf(doc).run}: ${point.cause}` } : {}),
    ...(isPressing(point) || issues.get(`finding-${point.finding}`)?.severity === 'critical' ? { holds: 'now' } : {}),
    drawn: { first: point.id, answer: point.answer, ...(evidenceText(point) ? { shows: evidenceText(point) } : {}) },
  }));
  const holder = closing.entries.find(entry => isPlainObject(doc.node_summaries?.[entry.id]?.second_check));
  if (holder === undefined) return closing;
  const isOpen = item => riskOf(item)?.tag === 'open' && markedChoice(item) === null;
  const fresh = holder.risks.filter(isOpen).flatMap(item => {
    const read = riskOf(item);
    if (named.has(read.point) || words.has(itemKey(read.risk))) return [];
    const issue = issues.get(read.point) ?? [...issues.values()].find(each => itemKey(oneLine(each.description)) === itemKey(read.risk));
    return [{
      ...(isPlainObject(item) ? item : { tag: 'open', ...(read.change ? { change: read.change } : {}) }),
      ...(issue?.severity === 'critical' ? { holds: 'now' } : {}),
      risk: `New: ${read.risk}`,
    }];
  });
  const open = inOrder([...first, ...fresh]);
  const risks = [...open, ...holder.risks.filter(item => !isOpen(item))];
  const entries = closing.entries.map(entry => (entry === holder ? { ...entry, risks } : entry));
  return { ...closing, entries, risks: [...risks, ...closing.risks.filter(item => !holder.risks.includes(item))] };
}

/** Why a second check recommends no way on, `{reason}`, or null: a point or finding that comes before every other is still open. */
export function pressingOpen(doc) {
  const record = linkOf(doc) === null ? null : recordOf(doc);
  if (record === null) return null;
  const point = listOf(record.points).find(each => each.answer !== 'gone' && isPressing(each));
  const fresh = Object.values(doc.node_summaries).flatMap(each => listOf(each?.risks)).map(riskOf);
  const issue = point ?? [...issuesOf(doc).values()].find(each => each.severity === 'critical' && each.fixed !== true) ?? fresh.find(risk => risk?.holds === 'now');
  if (issue === undefined) return null;
  const words = oneLine(issue.risk ?? issue.description).replace(/[.\s]+$/, '');
  return { reason: `${issue.severity === 'critical' ? 'a critical point is still open' : 'a point to settle first is still open'}: ${words}` };
}

/** The record as a reader outside the run takes it, with the lines a person reads, or null for any other run. */
export function secondCheckShown(doc) {
  const link = linkOf(doc);
  const record = link === null ? null : recordOf(doc);
  return record === null ? null : { ...record, lines: secondCheckLines(record, link) };
}
