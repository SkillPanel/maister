/**
 * The plan's page drawn again from the markdown plan.
 *
 * `implementation-plan.html` is the one page whose content changes while its
 * step's work goes on: the plan's checkboxes are ticked as each group returns,
 * and the page shows them. The engine draws every page of a run at each state
 * write, the plan's among them, so a wave start and a group return draw it
 * through the write they end in. This verb draws the plan's page by itself,
 * outside a write: the same page, by the same draw, written only when its
 * text changed, so running it twice is the same as running it once.
 *
 * **Which page.** In a run (the state file the call names, else the one a level
 * above the plan's folder),
 * the page the run owes for the plan, drawn with the run's facts; none when
 * the run's HTML output is off (`html-output-off`), or when the run declares
 * no page for the plan or has ended (`no-companion`), since a finished run is
 * never written to. With no run around the plan, the page beside it is drawn
 * again from the markdown alone when it is there, and nothing is written when
 * it is not (`no-companion`).
 *
 * **Never a blocker.** A skipped draw is a success that names its reason. The
 * result keeps the keys it always had: `missing_groups` and `missing_steps`
 * are always empty, since a drawn page holds every group and step.
 *
 * Group ids follow `group-id.mjs`: `3`, `2b.1`, `M.1`. A plan whose headings
 * name one group twice is refused rather than drawn half one way.
 *
 * Refusal codes: `plan-unreadable`, `plan-duplicate-group`,
 * `companion-unreadable` (the page on disk cannot be read for the comparison),
 * `companion-unwritable` (the page cannot be written, its temp file already
 * there included).
 *
 * Zero dependencies, `node:` builtins only, Node >= 20.
 */

import fs from 'node:fs';
import path from 'node:path';
import { commit } from '../../../../lib/canonical.mjs';
// The group rule is the dashboard's: a `### Task Group <id>:` section is done when
// it holds a checkbox and none of them is the empty one.
import { CHECKBOX, SECTION_HEADING } from './dashboard.mjs';
import { GROUP_HEADING, duplicateGroups, duplicateMessage, groupAlternation } from './group-id.mjs';
import { isPlainObject, parse as parseState } from './state-read.mjs';
import { htmlOutput } from './state.mjs';
import { owedPageOf, pageText } from './pages.mjs';
import { RUN_ENDED } from './resume-check.mjs';

/** The page's name beside the plan, when no run says where it is. */
const COMPANION = 'implementation-plan.html';

/** The state file one level above `implementation/`, when the plan belongs to a run. */
const STATE_FILE = 'orchestrator-state.yml';

/**
 * A step checkbox with its `<id>.M` label, for a plan whose groups `group`
 * matches (`groupAlternation`): the mark and the label are both captured.
 */
const STEP = group => new RegExp(`${CHECKBOX.source}\\s*(${group}\\.\\d+)\\b`, 'gm');

/**
 * Draw the plan's page again from the plan.
 *
 * Returns `{ok, companion, skipped?, written, groups_done, groups_todo,
 * missing_groups, missing_steps, errors}`.
 */
export function syncPlan({ plan, state = null }) {
  let planText;
  try {
    planText = fs.readFileSync(plan, 'utf8').replace(/\r\n?/g, '\n');
  } catch (err) {
    return refuse('plan-unreadable', `${plan} cannot be read: ${err.message}`);
  }
  const { groups, duplicates } = readPlan(planText);
  if (duplicates.length) return refuse('plan-duplicate-group', duplicateMessage(plan, duplicates));

  const beside = path.join(path.dirname(plan), COMPANION);
  const run = runOf(state ?? path.join(path.dirname(plan), '..', STATE_FILE));
  let target;
  let draw;
  if (run !== null) {
    if (!htmlOutput(run.doc)) return noop(beside, 'html-output-off');
    const owed = RUN_ENDED.has(run.doc.task?.status) ? null : owedPageOf({ doc: run.doc, runDir: run.runDir, file: plan });
    if (owed === null) return noop(beside, 'no-companion');
    target = owed.html;
    draw = () => pageText({ file: plan, markdown: fs.readFileSync(plan, 'utf8'), run: owed.run });
  } else {
    if (!fs.existsSync(beside)) return noop(beside, 'no-companion');
    target = beside;
    draw = () => pageText({ file: plan, markdown: fs.readFileSync(plan, 'utf8'), run: null });
  }

  let current = null;
  try {
    current = fs.readFileSync(target, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') return refuse('companion-unreadable', `${target} cannot be read: ${err.message}`);
  }
  const text = draw();
  const written = text !== current;
  if (written) {
    try {
      commit({ target, text, tmp: `${target}.tmp`, codes: { unwritable: 'companion-unwritable', tempExists: 'companion-unwritable' } });
    } catch (err) {
      return refuse('companion-unwritable', `${target} could not be written: ${err.message}`);
    }
  }

  return {
    ok: true,
    companion: target,
    written,
    groups_done: [...groups].filter(([, done]) => done).map(([id]) => id),
    groups_todo: [...groups].filter(([, done]) => !done).map(([id]) => id),
    missing_groups: [],
    missing_steps: [],
    errors: [],
  };
}

/**
 * Each group's and each step's done-ness, in document order.
 *
 * A group section runs from its heading to the next `### ` heading, the same
 * boundary the dashboard's progress count uses. A step is done when its mark is
 * not the empty one — `[x]` and a justified `[~]` skip both settle it.
 * `duplicates` are the heading ids that name one group twice (`duplicateGroups`);
 * `group` is the pattern of this plan's ids, for the step labels.
 */
export function readPlan(text) {
  const boundaries = [...text.matchAll(SECTION_HEADING)].map(match => match.index);
  const headings = [...text.matchAll(GROUP_HEADING)];
  const ids = headings.map(heading => heading[1]);
  const group = groupAlternation(ids);
  const groups = new Map();
  for (const heading of headings) {
    const end = boundaries.find(index => index > heading.index) ?? text.length;
    const marks = [...text.slice(heading.index, end).matchAll(CHECKBOX)].map(match => match[1]);
    if (marks.length > 0) groups.set(heading[1], marks.every(mark => mark !== ' '));
  }
  const steps = new Map();
  for (const step of text.matchAll(STEP(group))) steps.set(step[2], step[1] !== ' ');
  return { groups, steps, duplicates: duplicateGroups(ids), group };
}

/**
 * The run the plan belongs to: `{doc, runDir}` for a state file the engine
 * froze, or null — no state file (a standalone executor run), one this reader
 * cannot parse, or one carrying no workflow block.
 */
function runOf(stateFile) {
  let doc;
  try {
    doc = parseState(fs.readFileSync(stateFile, 'utf8'));
  } catch {
    return null;
  }
  if (!isPlainObject(doc) || !isPlainObject(doc.workflow)) return null;
  return { doc, runDir: path.dirname(path.resolve(stateFile)) };
}

function noop(companion, reason) {
  return {
    ok: true, companion, skipped: reason, written: false,
    groups_done: [], groups_todo: [], missing_groups: [], missing_steps: [], errors: [],
  };
}

function refuse(code, message) {
  return { ok: false, errors: [{ code, message: `${code}: ${message}` }] };
}
