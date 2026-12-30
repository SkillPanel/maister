/**
 * What the check's report says its open points hold up, read from the `Holds:`
 * line under each (`agents/verification-runner.md`, its step for the report):
 *
 *   - **Issue 4, a wrong key shows as every text refused.** The run ends well.
 *     Holds: next — not-seen. Settled by: person. Cause: no package here.
 *
 * A point that opens with the number of an issue is that finding; any other is
 * known by its words. Nothing is guessed from likeness. Lines in a code block, a
 * quotation or a table are no marks.
 */
import fs from 'node:fs';
import path from 'node:path';

import { clipWords, firstSentence, itemKey, oneLine, unstyled } from './items.mjs';
import { isPlainObject } from './state-read.mjs';

/** The report every verification loop writes, relative to the run. */
export const CHECK_REPORT = 'verification/implementation-verification.md';

/** The longest text a point takes from the report: past it, its first sentence. */
const POINT_CHARS = 300;

const MARK = /^(\s*)(?:[-*+]\s+)?[*_]{0,3}Holds:[*_]{0,3}(?:\s+|$)(.*)$/;
const INLINE_MARK = /^(.*\S)\s+[*_]{0,3}Holds:[*_]{0,3}\s+(.*)$/;
const BULLET = /^(\s*)(?:[-*+]|\d+[.)])\s+/;
const HEADING = /^#{1,6}\s+/;
const FENCE = /^\s*(`{3,}|~{3,})/;
/** The number or numbers of issues a point opens with, and what parts them from its words. */
const NUMBERED = /^(?:open\s+)?(?:(?:issue|finding)s?[\s#-]*|#)(\d+(?:\s*(?:,\s*and\s+|,|and|&)\s*#?\d+)*)(?![\w.]*\d)[\s.,:;)–—-]*/i;
/** The name a second check gives an open point of the run it checks. */
const OF_FIRST_RUN = /^\W*first-\d+\b/i;

const indentOf = line => line.length - line.trimStart().length;

/** The lines of `text` outside code blocks, quotations and tables; those inside read as null, which ends a point. */
function plainLines(text) {
  let fence = null;
  return text.split(/\r?\n/).map(line => {
    const mark = FENCE.exec(line)?.[1] ?? null;
    if (fence !== null) {
      if (mark !== null && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = null;
      return null;
    }
    if (mark !== null) {
      fence = mark;
      return null;
    }
    return /^\s*[>|]/.test(line) ? null : line;
  });
}

/** The words the mark on line `at`, indented by `indent`, stands under: the list item around it, else its paragraph, else the heading that numbers an issue. */
function ownerOf(lines, at, indent) {
  let paragraph = null;
  for (let index = at - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (line === null) break;
    if (line.trim() === '') {
      if (paragraph === null && index < at - 1) paragraph = index + 1;
      continue;
    }
    if (HEADING.test(line)) {
      const heading = line.replace(HEADING, '');
      const under = wordsOf(lines, paragraph ?? index + 1, at);
      return under === '' || NUMBERED.test(unstyled(heading).trim()) ? heading : under;
    }
    const bullet = BULLET.exec(line);
    // An item around the mark is less indented, or runs on to it with no empty line between; beside a mark that is a sub-item itself stand only its neighbours.
    if (bullet !== null && !MARK.test(line) && (bullet[1].length < indent || (!(indent > 0 && BULLET.test(lines[at])) && paragraph === null && lines[at - 1].trim() !== '' && bullet[1].length === indent))) {
      return wordsOf(lines, index, at);
    }
  }
  return paragraph === null ? wordsOf(lines, Math.max(0, lastBreak(lines, at) + 1), at) : wordsOf(lines, paragraph, at);
}

/** The last line before `at` that ends a paragraph, or -1. */
function lastBreak(lines, at) {
  for (let index = at - 1; index >= 0; index -= 1) if (lines[index] === null || lines[index].trim() === '') return index;
  return -1;
}

/** The first paragraph from line `from`, up to `to`, the next item or a mark. */
function wordsOf(lines, from, to) {
  const words = [];
  for (let index = from; index < to; index += 1) {
    const line = lines[index];
    if (line === null || (line.trim() === '' && words.length) || MARK.test(line) || (words.length && BULLET.test(line))) break;
    if (line.trim() !== '') words.push(line.replace(BULLET, '').trim());
  }
  return words.join(' ');
}

/** The mark that opens on line `at` with `opening`, with the lines it runs on to. */
function markText(lines, at, opening) {
  const words = [opening];
  for (let index = at + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === null || line.trim() === '' || BULLET.test(line) || HEADING.test(line) || MARK.test(line)) break;
    words.push(line.trim());
  }
  return unstyled(oneLine(words.join(' ')));
}

/** The fields a mark holds, as written: `sentWeights` judges them. */
function fieldsOf(mark) {
  const [head, ...rest] = mark.split(/(?=\b(?:Settled by|Cause):)/);
  const [holds, ...why] = head.trim().replace(/[.\s]+$/, '').split(/\s*[—–:,]\s*|\s+-\s+|\s+/).filter(Boolean);
  const named = name => rest.find(each => each.startsWith(name))?.slice(name.length).trim().replace(/[.\s]+$/, '');
  const [settled, cause] = [named('Settled by:'), named('Cause:')];
  return {
    ...(holds ? { holds: holds.toLowerCase() } : {}), ...(why.length ? { why: why.join('-').toLowerCase() } : {}),
    ...(settled ? { settled_by: settled.toLowerCase() } : {}), ...(cause ? { cause } : {}),
  };
}

/**
 * The marked points of the report `text`, in its order: `{line, numbers, risk,
 * fields}`, `numbers` the issues the point opens with and `fields` what its mark
 * says; `risk` is empty for a mark that stands under no words. A point marked in two places counts once, as first said. A point of the
 * run a second check checks again is left out: the engine holds that one itself.
 */
export function marksIn(text) {
  const lines = plainLines(text);
  const found = new Map();
  lines.forEach((line, at) => {
    if (line === null) return;
    const own = MARK.exec(line);
    const inline = own === null ? INLINE_MARK.exec(line) : null;
    if (own === null && (inline === null || !/^(?:now|next)\b/i.test(inline[2]))) return;
    const said = own === null
      ? (BULLET.test(line) ? inline[1].replace(BULLET, '') : `${ownerOf([...lines.slice(0, at), '', ''], at, indentOf(line))} ${inline[1]}`)
      : ownerOf(lines, at, own[1].length);
    const words = unstyled(oneLine(said));
    if (OF_FIRST_RUN.test(words)) return;
    const opening = NUMBERED.exec(words);
    const numbers = opening === null ? [] : opening[1].match(/\d+/g).map(Number);
    const rest = opening === null ? words : words.slice(opening[0].length);
    const full = rest === '' ? words : `${rest[0].toUpperCase()}${rest.slice(1)}`;
    const risk = full.length <= POINT_CHARS ? full : clipWords(firstSentence(full), POINT_CHARS);
    const key = numbers.length ? `#${numbers.join(',')}` : itemKey(risk);
    if (!found.has(key)) found.set(key, { line: at + 1, numbers, risk, fields: fieldsOf(markText(lines, at, own === null ? inline[2] : own[2])) });
  });
  return [...found.values()];
}

/** The marked points of the report of the run in `runDir`; none without one. */
export function reportMarks(runDir) {
  let text;
  try {
    text = fs.readFileSync(path.join(runDir, CHECK_REPORT), 'utf8');
  } catch {
    // No report: a check that ended early, or a run that never had one.
    return [];
  }
  return marksIn(text);
}

/** The numbers of `mark` that are still open among `findings` (by number), or all it names when none is known. */
export function openNumbers(mark, findings) {
  return mark.numbers.filter(number => findings.has(number) && findings.get(number).fixed !== true);
}

/** Whether every issue `mark` names has been fixed since. */
export function allFixed(mark, findings) {
  return mark.numbers.length > 0 && mark.numbers.every(number => findings.get(number)?.fixed === true);
}

/** Whether `item` is an answer that accepts the risk of finding `number` of a step. */
export function accepts(item, number) {
  if (!isPlainObject(item) || typeof item.question_id !== 'string' || !new RegExp(`-findings-(?:finding-)?0*${number}$`).test(item.question_id)) return false;
  return (Array.isArray(item.chosen) && item.chosen.includes('accept-risk')) || /^accept\b/i.test(String(item.answer ?? item.decision ?? ''));
}
