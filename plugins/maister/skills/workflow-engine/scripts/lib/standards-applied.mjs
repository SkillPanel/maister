/**
 * The standards a report says were applied, read from its table.
 *
 * Why this module exists. An implementer names the standards it applied in its
 * report, and that used to stay prose: nothing in a run's state said which
 * standards the run applied. The report's `### Standards Applied` section is a
 * table, and this reads it into the two spellings the candidate store's
 * applied record uses — `file`, `rule` — so a reader can join a lesson applied
 * into a file and a rule with the runs that applied them. `group-done` reads a
 * task group's report with it, and the state writer a file a step names
 * (`standards_from`).
 *
 * What it reads. The table whose header row opens `File | Rule`: the first two
 * cells of each row. `None` under the heading, or a table with no row, is an
 * empty list: the report says none was applied. No section, or no table in it,
 * is null: not recorded, which is not "none".
 *
 * What it holds a row to, and never refuses. `file` is a file of the project
 * inside its docs folder, recorded from the project root with forward slashes:
 * a path written from the docs folder (`standards/global/naming.md`) or as an
 * absolute path inside the project is recorded so. `rule` is a `###` heading of
 * that file, matched forgiving case, backticks and emphasis, and recorded as
 * the file writes it; a rule the file does not hold is recorded as null. A row
 * that fails is dropped, a rule that fails is left out, and each is a note: the
 * report's author has gone by the time it is read, so a refusal would only make
 * someone edit the report by hand.
 *
 * At most `STANDARDS_CAP` rows are read; `truncated` says the table held more.
 *
 * Reads the report's text it is given and the standards files it names; writes
 * nothing. Zero dependencies, `node:` builtins only, Node >= 20.
 */

import fs from 'node:fs';
import path from 'node:path';

import { STANDARDS_CAP, STANDARDS_SECTION, STANDARD_NOTES } from './interface-shapes.mjs';
import { headingOf, isBlank, parseSections } from '../../../../lib/rule-sections.mjs';
import { DOCS_ROOT, pathFromRoot, say } from '../../../../lib/standards-shapes.mjs';

/** A cell that names nothing: empty, or a dash. */
const EMPTY_CELL = /^[-–—]?$/;

/** The words a report writes for "no standard applied", as the section's only text or a row's file. */
const NONE = /^(?:[-*]\s+)?none\.?$/i;

/** A table's separator row: dashes, colons, pipes and spaces only. */
const SEPARATOR = /^\|[\s:|-]*-[\s:|-]*$/;

/**
 * The standards `report` names as applied, held to the project at `root`.
 *
 * `report` is the report's text, or null when it could not be read; `name` is
 * what a note calls the report, and `subject` whose standards these are
 * (`Group 3`, `Step implement`). Returns `{applied, truncated, notes}`:
 * `applied` the list of `{file, rule}` or null, `truncated` whether rows past
 * the cap were dropped, `notes` each `{code, message}`.
 */
export function readApplied({ report, root, name, subject }) {
  const notes = [];
  const note = (code, values = {}) => notes.push({ code, message: say(STANDARD_NOTES[code], { subject, ...values }) });
  const unread = reason => {
    note('standards-unread', { report: name, reason });
    return { applied: null, truncated: false, notes };
  };
  if (typeof report !== 'string') return unread('cannot be read');

  const rows = tableRows(report);
  if (rows === null) return unread(`holds no "### ${STANDARDS_SECTION}" table`);

  const truncated = rows.length > STANDARDS_CAP;
  if (truncated) note('standards-truncated', { rows: rows.length, cap: STANDARDS_CAP, dropped: rows.length - STANDARDS_CAP });

  const applied = [];
  const headings = new Map();
  for (const [fileCell = '', ruleCell = ''] of rows.slice(0, STANDARDS_CAP)) {
    if (NONE.test(fileCell)) continue;
    if (EMPTY_CELL.test(fileCell)) {
      note('standard-row-malformed');
      continue;
    }
    const file = fileOf(fileCell, root);
    if (file === null) {
      note('standard-file-outside', { value: fileCell });
      continue;
    }
    if (!headings.has(file)) headings.set(file, headingsOf(root, file));
    if (headings.get(file) === null) {
      note('standard-file-missing', { file });
      continue;
    }
    let rule = null;
    if (!EMPTY_CELL.test(ruleCell)) {
      rule = ruleOf(ruleCell, headings.get(file));
      if (rule === null) note('standard-rule-unknown', { file, rule: ruleCell });
    }
    if (!applied.some(each => each.file === file && each.rule === rule)) applied.push({ file, rule });
  }
  return { applied, truncated, notes };
}

/**
 * The rows of the section's table, each its cells; `[]` when the section says
 * none; null when the report has no such section, or the section no table.
 */
function tableRows(report) {
  const { lines, sections } = parseSections(report);
  const section = sections.find(each => each.heading.toLowerCase() === STANDARDS_SECTION.toLowerCase());
  if (section === undefined) return null;
  const body = lines.slice(section.start + 1, section.end);
  const header = body.findIndex(line => {
    const [first, second] = cellsOf(line) ?? [];
    return first?.toLowerCase() === 'file' && second?.toLowerCase() === 'rule';
  });
  if (header === -1) {
    const said = body.filter(line => !isBlank(line));
    return said.length === 1 && NONE.test(said[0].trim()) ? [] : null;
  }
  const rows = [];
  for (const line of body.slice(header + 1)) {
    if (SEPARATOR.test(line.trim())) continue;
    const cells = cellsOf(line);
    if (cells === null) break;
    rows.push(cells);
  }
  return rows;
}

/** A table row's cells, each trimmed and out of one pair of wrapping backticks; null for a line that is no row. */
function cellsOf(line) {
  const row = line.trim();
  if (!row.startsWith('|')) return null;
  const cells = row.replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/);
  return cells.map(cell => {
    const text = cell.replace(/\\\|/g, '|').trim();
    const inner = text.match(/^`([^`]+)`$/);
    return inner ? inner[1].trim() : text;
  });
}

/**
 * The cell's file as a path from the project root inside the docs folder, or
 * null: as written, from an absolute path inside the project, or from a path
 * written from the docs folder when that file is there.
 */
function fileOf(cell, root) {
  let file = cell;
  if (path.isAbsolute(file)) {
    const relative = path.relative(root, file);
    if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) return null;
    file = relative.split(path.sep).join('/');
  }
  const parts = pathFromRoot(file);
  if (parts === null) return null;
  if (file.startsWith(DOCS_ROOT)) return file;
  return isFile(path.join(root, DOCS_ROOT, ...parts)) ? `${DOCS_ROOT}${file}` : null;
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** The file's `###` headings, or null when it is not a file that can be read. */
function headingsOf(root, file) {
  const at = path.join(root, ...file.split('/'));
  if (!isFile(at)) return null;
  try {
    return parseSections(fs.readFileSync(at, 'utf8')).sections.map(section => section.heading);
  } catch {
    return null;
  }
}

/** A heading as two spellings of it are compared: no backticks or emphasis marks, one case. */
const loose = heading => headingOf(heading.replace(/[`*_]/g, '')).toLowerCase();

/**
 * The heading the cell names, as the file writes it, or null: the heading
 * itself, or the one heading that reads the same without case, backticks and
 * emphasis. A cell may carry the `###` the heading opens with.
 */
function ruleOf(cell, headings) {
  const named = headingOf(cell.replace(/^#{1,6}\s+/, ''));
  if (headings.includes(named)) return named;
  const alike = [...new Set(headings.filter(heading => loose(heading) === loose(named)))];
  return alike.length === 1 ? alike[0] : null;
}
