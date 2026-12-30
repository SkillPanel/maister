/**
 * What the check's report says its open points hold up, read from the `Holds:`
 * line under each (`agents/verification-runner.md`, its step for the report):
 *
 *   - **Issue 4, a wrong key shows as every text refused.** The run ends well.
 *     Holds: next — not-seen. Settled by: person. Cause: no package here.
 *
 * A point that opens with the number of an issue is that finding; any other is
 * known by its words. Nothing is guessed from likeness.
 */
import fs from 'node:fs';
import path from 'node:path';

import { clipWords, firstSentence, itemKey, oneLine, pointName, unstyled } from './items.mjs';
import { isPlainObject } from './state-read.mjs';

/** The report every verification loop writes, relative to the run. */
export const CHECK_REPORT = 'verification/implementation-verification.md';

/** The longest text a point takes from the report: past it, its first sentence. */
const POINT_CHARS = 300;

/** What may stand around the words of a mark: bold, code or a bracket. */
const DRESS = '[\\s*_`(]*';
const MARK = new RegExp(`^${DRESS}holds[*_\`]*\\s*:[*_\`]*\\s*(.*)$`, 'i');
const INLINE_MARK = /^(.*\S)\s+[*_`(]*Holds[*_`]*\s*:[*_`]*\s+(.*)$/;
const READABLE = /^[*_`(]*(?:now|next)\b/i;
const FIELD_LINE = /^[\s*_`]*(?:settled by|cause|why)[*_`]*\s*:/i;
const BULLET = /^(\s*)(?:[-*+]|\d+[.)])\s+/;
const HEADING = /^(#{1,6})\s+/;
const FENCE = /^\s*(`{3,}|~{3,})/;

/** What may stand before the word that names an issue: a box, a severity, an open bracket. */
const BEFORE = '^(?:\\[(?!\\s*(?:issue|finding))[^\\]]{0,20}\\]\\s*)*[[(]?\\s*(?:open\\s+)?';
const AFTER = '(?!\\d|\\.\\d|\\s+of\\s)[\\])\\s.,:;–—-]*';
/** `Issues 1, 2 and 4`: the plural names several. */
const SEVERAL = new RegExp(`${BEFORE}(?:issues|findings)\\s*#?(\\d+(?:\\s*(?:,\\s*and\\s+|,|and|&|/|–|-)\\s*#?\\d+)*)${AFTER}`, 'i');
/** `Issue 4, …`: the singular names one, whatever figure its words open with, or each it repeats the word for. */
const ONE = new RegExp(`${BEFORE}(?:(?:issue|finding)[\\s#-]*|#)(\\d+(?:\\s*(?:,|and|&)\\s*(?:issue|finding)\\s*#?\\d+)*)${AFTER}`, 'i');
/** The name a second check gives an open point of the run it checks. */
const OF_FIRST_RUN = /^\W*first-\d+\b/i;

const indentOf = line => line.length - line.trimStart().length;

const plain = text => unstyled(oneLine(text));

/** What a point opens with: `{numbers, rest}`, the issues it names and its own words; no numbers for any other. */
function openingOf(words) {
  const several = SEVERAL.exec(words);
  const found = several ?? ONE.exec(words);
  if (found === null) return { numbers: [], rest: words };
  const numbers = found[1].match(/\d+/g).map(Number);
  const range = several === null ? null : /^(\d+)\s*[–-]\s*#?(\d+)$/.exec(found[1]);
  const [from, to] = range === null ? [0, 0] : [Number(range[1]), Number(range[2])];
  const all = to > from && to - from < 50 ? Array.from({ length: to - from + 1 }, (_, index) => from + index) : numbers;
  return { numbers: [...new Set(all)], rest: words.slice(found[0].length) };
}

/** Whether `words` name what they are about: an issue by number, or a point of the run a second check checks. */
const names = words => OF_FIRST_RUN.test(words) || openingOf(words).numbers.length > 0;

/** The fields a mark holds, as written: whoever takes them judges the values. */
function fieldsOf(mark) {
  const [head, ...rest] = mark.split(/(?=\b(?:settled by|cause|why)\s*:)/i);
  const named = name => rest.find(each => each.toLowerCase().startsWith(name))?.replace(/^[^:]*:/, '').trim().replace(/[.\s)]+$/, '');
  const [, holds = '', said = ''] = /^\W*([\p{L}-]*)(.*)$/u.exec(head);
  const why = /^\W*(not[ -]seen|no[ -]cause|\p{L}+)/iu.exec(named('why') ?? said)?.[1].replace(' ', '-');
  const [settled, cause] = [named('settled by'), named('cause')];
  return {
    ...(holds ? { holds: holds.toLowerCase() } : {}), ...(why ? { why: why.toLowerCase() } : {}),
    ...(settled ? { settled_by: settled.toLowerCase() } : {}), ...(cause ? { cause } : {}),
  };
}

/**
 * The marks of the report `text`: `{marks, unread}`. Each mark is `{line,
 * numbers, risk, fields}`, in the report's order: `numbers` the issues its point
 * names, `risk` the point's own words, empty when it has none beside the number
 * or stands under nothing, and `fields` what the mark says. `unread` are the
 * lines that hold a mark in a place or form nothing is taken from: a table, a
 * quotation, or a sentence with no value that reads.
 *
 * A mark belongs to the nearest thing around it that names an issue, an item, a
 * paragraph or a heading, so a detail between the two takes nothing; with none
 * it belongs to the nearest words. A point marked twice counts once, as first
 * said. A point of the run a second check checks again is left out: the engine
 * holds that one itself.
 */
export function marksIn(text) {
  const found = new Map();
  const unread = [];
  // What the line read now stands in: headings by level, items by indent, and the block just before it.
  let [headings, items, block, fence, open] = [[], [], null, null, null];
  /** Lines go on with the block or the mark `open` names until an empty line, an item or a heading. */
  const start = (words, indent = 0) => (open = block = { words: [words], indent });
  const lines = text.split(/\r?\n/);
  const take = (at, own, said) => {
    const around = [...items.filter(item => item !== own), ...(own === null ? [] : [own])].reverse();
    const candidates = [...new Set([...(block === null || around.length ? [] : [block]), ...around, ...[...headings].reverse()])]
      .map(each => plain(each.words.join(' '))).filter(words => words !== '');
    const words = candidates.find(names) ?? candidates[0] ?? '';
    const mark = { at, said: [said], words };
    marks.push(mark);
    return mark;
  };
  const marks = [];
  let mark = null;
  lines.forEach((line, at) => {
    const ticks = FENCE.exec(line)?.[1] ?? null;
    if (fence !== null || ticks !== null) {
      if (fence === null) fence = ticks;
      else if (ticks !== null && ticks[0] === fence[0] && ticks.length >= fence.length && line.trim() === ticks) fence = null;
      [mark, open] = [null, null];
      return;
    }
    if (/^\s*[>|]/.test(line)) {
      if (/\bHolds[*_`]*\s*:/.test(line)) unread.push(at + 1);
      [mark, open] = [null, null];
      return;
    }
    if (line.trim() === '') {
      [mark, open] = [null, null];
      return;
    }
    const heading = HEADING.exec(line);
    if (heading !== null) {
      headings = [...headings.filter(each => each.level < heading[1].length), { level: heading[1].length, words: [line.replace(HEADING, '')] }];
      [items, block, mark, open] = [[], null, null, null];
      return;
    }
    const bullet = BULLET.exec(line);
    const body = bullet === null ? line : line.replace(BULLET, '');
    if (mark !== null && FIELD_LINE.test(body)) {
      mark.said.push(body.trim());
      return;
    }
    const own = MARK.exec(body);
    const indent = indentOf(line);
    if (own !== null) {
      // An item as deep as the mark holds it only when the mark runs on from it.
      const inside = open !== null && bullet === null ? items : items.filter(item => item.indent < indent || (bullet !== null && indent === 0));
      items = inside;
      mark = take(at, null, own[1]);
      open = null;
      return;
    }
    if (mark !== null && bullet === null) {
      mark.said.push(line.trim());
      return;
    }
    mark = null;
    if (bullet !== null) {
      items = [...items.filter(item => item.indent < indent), start(body.trim(), indent)];
    } else if (open !== null) open.words.push(line.trim());
    else {
      items = items.filter(item => item.indent < indent);
      start(line.trim(), indent);
    }
    const inline = INLINE_MARK.exec(line);
    if (inline === null) return;
    if (!READABLE.test(inline[2])) {
      unread.push(at + 1);
      return;
    }
    // The words before the mark are the point's, without the mark itself.
    open.words[open.words.length - 1] = inline[1].replace(BULLET, '').trim();
    mark = take(at, items.at(-1) === open ? open : null, inline[2]);
    open = null;
  });
  for (const { at, said, words } of marks) {
    if (OF_FIRST_RUN.test(words)) continue;
    const { numbers, rest } = openingOf(words);
    const full = rest === '' ? '' : `${rest[0].toUpperCase()}${rest.slice(1)}`;
    const risk = full.length <= POINT_CHARS ? full : clipWords(firstSentence(full), POINT_CHARS);
    const key = numbers.length ? `#${numbers.join(',')}` : risk === '' ? `line ${at}` : itemKey(risk);
    if (!found.has(key)) found.set(key, { line: at + 1, numbers, risk, fields: fieldsOf(plain(said.join(' '))) });
  }
  return { marks: [...found.values()], unread };
}

/** The marks of the report of the run in `runDir`, as `marksIn` gives them; none without a report. */
export function reportMarks(runDir) {
  try {
    return marksIn(fs.readFileSync(path.join(runDir, CHECK_REPORT), 'utf8'));
  } catch (err) {
    // No report: a check that ended early, or a run that never had one.
    if (['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'EISDIR'].includes(err?.code)) return { marks: [], unread: [] };
    throw err;
  }
}

/**
 * The points `marks` speak of, one for each issue still open among `findings`
 * (by number) and one for each mark that names none it recorded: `{line, name,
 * risk, fields, finding?, unknown?}`. `name` is the point's lasting name, `risk`
 * the report's words, or the issue's own title where the report gives several
 * issues one line or none, and `unknown` the numbers the check did not record.
 */
export function markedPoints(marks, findings) {
  const points = new Map();
  const add = point => { if (!points.has(point.name)) points.set(point.name, point); };
  for (const { line, numbers, risk, fields } of marks) {
    const known = numbers.filter(number => findings.has(number));
    const unknown = numbers.filter(number => !findings.has(number));
    for (const number of known) {
      const finding = findings.get(number);
      const title = oneLine(finding.description);
      if (finding.fixed !== true) add({ line, name: `finding-${number}`, risk: (numbers.length > 1 || risk === '' ? title || risk : risk) || `Issue ${number}`, fields, finding: number, ...(unknown.length ? { unknown } : {}) });
    }
    if (known.length) continue;
    const words = risk || (unknown.length ? `Issue ${unknown.join(', ')}` : '');
    add({ line, name: words === '' ? `line-${line}` : pointName({ risk: words }), risk: words, fields, ...(unknown.length ? { unknown } : {}) });
  }
  return [...points.values()];
}

/** Whether `item` is an answer that accepts the risk of finding `number` of a step. */
export function accepts(item, number) {
  if (!isPlainObject(item) || typeof item.question_id !== 'string' || !new RegExp(`-findings-(?:finding-)?0*${number}$`).test(item.question_id)) return false;
  return (Array.isArray(item.chosen) && item.chosen.includes('accept-risk')) || /^accept\b/i.test(String(item.answer ?? item.decision ?? ''));
}
