/**
 * The implementation phase's bookkeeping, one call per moment: a wave starts,
 * or groups the executor accepted come back.
 *
 * Why this module exists. Each group return used to cost the orchestrator two
 * to four turns: a clock read, the plan's checkboxes ticked by hand (runs wrote
 * their own marking scripts for it), a work-log entry whose heading the
 * dashboard parses, `sync-plan`, and an empty state write that only redrew the
 * dashboard and the status line. Every one of those turns re-read the whole
 * session. The steps are mechanical, so they are code: the heading contract and
 * the clock live here rather than in prose, and one call does the moment.
 *
 * What it decides, and what it does not. The orchestrator still judges a
 * group's report and decides whether to accept it; `groupDone` only records an
 * accepted one. The wave a group belongs to is read from the work log — the last
 * `Wave K Started:` heading naming it — so a group can never be logged under a
 * wave that did not dispatch it.
 *
 * The order, and why a partial failure repairs itself. `groupDone` marks the
 * plan, appends the work-log entry, draws the plan's page again, then
 * re-projects the run's displays through the empty state write, which draws
 * every page of the run again. Each step is idempotent on its own: marking
 * sets marks rather than flipping them, a page is written only when its text
 * changed, an entry already in the log after its wave's start is not appended
 * again, and the re-projection is the empty state write the executor used to
 * send. So a call
 * that stops part-way leaves files the same call finishes when it is run again,
 * and the refusal says so. The plan and the log are each written whole through
 * a temp twin and a rename, so neither is ever left half-written.
 *
 * The re-projection is a warning at worst, never a refusal: the plan and the
 * log are the record, and the dashboard and the status line are drawn from
 * them by the next state write whichever one it is.
 *
 * The standards a group applied. In a run, `groupDone` reads each accepted
 * group's report — `group-reports/group-<id>.md` beside the plan, where the
 * loop has every implementer write it — for the table of the standards it
 * applied (`standards-applied.mjs`), and that same state write carries them:
 * the writer keeps `task_groups` on the summary of the step that runs the
 * plan, one item per group the plan marks done, and lists each of those
 * groups' reports on disk in the same step's `artifacts`. `waveStart` sends the done
 * groups alone, so a group whose checkboxes were cleared leaves the list. A
 * row or a report that cannot be used is a warning, never a refusal: the
 * implementer has gone, and the group is still accepted.
 *
 * Where the files are. Without `--state` the work log, the group reports and
 * the state file are found from the plan's folder. A run whose plan is elsewhere
 * (`plan-path.mjs`) names its state file, and they are the run's own.
 *
 * Refusal codes (`group-done-…` and `wave-start-…`): `plan-unreadable`,
 * `plan-unwritable`, `log-unreadable`, `log-unwritable`, `unknown-group`,
 * `duplicate-group`;
 * `group-done-no-wave`, `group-done-entry-invalid`; `wave-start-group-done`.
 *
 * Zero dependencies, `node:` builtins only, Node >= 20.
 */

import fs from 'node:fs';
import path from 'node:path';

import { CHECKBOX, WAVE_START } from './dashboard.mjs';
import {
  GROUP_HEADING, GROUP_ID_PATTERN, duplicateGroups, duplicateMessage, groupIdsIn, groupKey, groupSlug, groupValue, sectionBoundaries,
} from './group-id.mjs';
import { syncPlan } from './plan-sync.mjs';
import { readApplied } from './standards-applied.mjs';
import { writeState } from './state.mjs';
import { STATE_LOCKED, withStateLock } from './state-lock.mjs';
import { stamp } from '../../../../lib/canonical.mjs';
import { projectRootOf } from '../../../../lib/run-dirs.mjs';

/** The folder of a run's work log and group reports. */
const IMPLEMENTATION = 'implementation';

/** The work log beside the plan: the executor's fixed artifact name. */
const WORK_LOG = 'work-log.md';

/** The state file one level above `implementation/`, when the plan belongs to a run. */
const STATE_FILE = 'orchestrator-state.yml';

/** The folder beside the plan each implementer writes its report in, as `group-<id>.md`. */
const REPORTS = 'group-reports';

/** A line opening one group's part of a multi-group entry: `## Group 3`, `## Group M.1`. */
const OPENER = new RegExp(`^##\\s+Group\\s+(${GROUP_ID_PATTERN})\\s*$`);

/** A `#` or `##` heading, which an entry body may not carry: the log's own headings are this module's. */
const STRAY_HEADING = /^#{1,2}\s/;

/** An empty step checkbox, the one mark `groupDone` sets. */
const OPEN_BOX = /^([ \t]*-\s)\[ \]/gm;

/**
 * Record groups the orchestrator accepted: tick their steps, log one entry per
 * group under its wave, draw the plan's page again, re-project.
 *
 * `groups` are group ids as `--groups` wrote them; `entry` is the entry file's text.
 * Returns `{ok, groups: [{group, wave, marked, logged, standards}], sync,
 * reprojected, warnings, errors}`; `logged` is false for a group whose entry
 * was already in the log, and `standards`, there only in a run, is how many
 * standards the group's report named as applied, null when it could not be
 * read for them.
 */
export function groupDone(args) {
  return underLock(args, () => markDone(args));
}

/** `groupDone` under the run's lock. */
function markDone({ plan, state = null, groups: given, entry }) {
  const at = placeOf(plan, state);
  const verb = 'group-done';
  const groups = keysOf(given);
  const read = readBoth(verb, at);
  if (!read.ok) return read;
  let { planText, logText } = read;

  const parsed = planSections(verb, plan, planText);
  if (!parsed.ok) return parsed;
  const { sections, ids } = parsed;
  const unknown = groups.filter(group => !sections.has(group));
  if (unknown.length) return unknownGroups(verb, plan, unknown);

  const waves = new Map();
  for (const group of groups) {
    const started = lastStartNaming(logText, group, ids);
    if (started === null) {
      return refuse(`${verb}-no-wave`, `no "Wave K Started:" heading in ${logOf(at)} names Group ${group}, so its wave is unknown. `
        + 'Nothing was written. Run wave-start for the wave that dispatched it, then this call again.');
    }
    waves.set(group, started);
  }

  const bodies = entryBodies(entry, groups);
  if (!bodies.ok) return refuse(`${verb}-entry-invalid`, `${bodies.message} Nothing was written. Correct the entry file and run the call again.`);

  // The plan first: a checkbox is the record the dashboard counts, and marking
  // twice is marking once.
  const counts = new Map();
  let marked = planText;
  for (const group of groups) {
    const { start, end } = sectionsOf(marked).sections.get(group);
    const section = marked.slice(start, end);
    counts.set(group, [...section.matchAll(OPEN_BOX)].length);
    marked = marked.slice(0, start) + section.replace(OPEN_BOX, '$1[x]') + marked.slice(end);
  }
  if (marked !== planText) {
    const written = replaceFile(plan, marked);
    if (!written.ok) {
      return refuse(`${verb}-plan-unwritable`, `${plan} could not be written (${written.message}). Nothing was written. `
        + 'Make the plan writable and run the call again.');
    }
    planText = marked;
  }

  const warnings = [];

  // Then the log: one entry per group not already logged under its wave.
  let appended = logText.replace(/\s*$/, '\n');
  const outcome = [];
  for (const group of groups) {
    const { wave } = waves.get(group);
    const logged = !alreadyLogged(logText, group, waves.get(group));
    if (logged) appended += `\n## ${stamp()} - Group ${group} Complete (wave ${wave})\n\n${bodies.of.get(group)}\n`;
    outcome.push({ group: groupValue(group), wave, marked: counts.get(group), logged });
  }
  if (outcome.some(each => each.logged)) {
    const written = replaceFile(logOf(at), appended);
    if (!written.ok) {
      return refuse(`${verb}-log-unwritable`, `${logOf(at)} could not be written (${written.message}). `
        + `The plan's checkboxes for Group ${groups.join(', ')} are marked; the work-log entry was not written. `
        + 'Run the same call again: the marks are kept as they are and the entry is appended once.');
    }
  }

  // Then the plan's page, drawn again after the log, so the page a reader sees
  // after the call holds the group's return.
  const sync = syncCompanion(at, warnings);

  // Then the standards each group's report names, in a run: the state write
  // below is the one that records them.
  const returned = [];
  if (fs.existsSync(at.state)) {
    for (const each of outcome) {
      const item = returnOf(at, groupKey(String(each.group)), each.wave, warnings);
      each.standards = item.standards_applied === null ? null : item.standards_applied.length;
      returned.push(item);
    }
  }
  const reprojected = reproject(at, warnings, `Group ${groups.join(', ')}`, { kept: doneGroups(planText, groups), returned });
  return { ok: true, groups: outcome, sync: syncSummary(sync), reprojected, warnings, errors: [] };
}

/**
 * Record a wave's start: one `Wave K Started:` heading naming its groups, then
 * re-project, so the groups read as running before the fan-out.
 *
 * A repeated call — the log's last start is this wave with these groups —
 * appends nothing. Returns `{ok, wave, groups, logged, reprojected, warnings,
 * errors}`.
 */
export function waveStart(args) {
  return underLock(args, () => logStart(args));
}

/** `waveStart` under the run's lock. */
function logStart({ plan, state = null, wave, groups: given }) {
  const at = placeOf(plan, state);
  const verb = 'wave-start';
  const groups = keysOf(given);
  const read = readBoth(verb, at);
  if (!read.ok) return read;
  const { planText, logText } = read;

  const parsed = planSections(verb, plan, planText);
  if (!parsed.ok) return parsed;
  const { sections, ids } = parsed;
  const unknown = groups.filter(group => !sections.has(group));
  if (unknown.length) return unknownGroups(verb, plan, unknown);
  const done = groups.filter(group => sections.get(group).done);
  if (done.length) {
    return refuse(`${verb}-group-done`, `the plan already marks Group ${done.join(', ')} done, so a wave cannot start it. Nothing was written. `
      + 'Start only the groups still to run; a group sent back runs again once its checkboxes are cleared.');
  }

  const last = [...logText.matchAll(WAVE_START)].at(-1);
  const same = last !== undefined && Number(last[1]) === wave
    && sameSet(groupIdsIn(last[2], ids), groups);
  if (!same) {
    const label = groups.length === 1 ? `Group ${groups[0]}` : `Groups ${groups.join(', ')}`;
    const written = replaceFile(logOf(at), `${logText.replace(/\s*$/, '\n')}\n## ${stamp()} - Wave ${wave} Started: ${label}\n`);
    if (!written.ok) {
      return refuse(`${verb}-log-unwritable`, `${logOf(at)} could not be written (${written.message}). Nothing was written. `
        + 'Make the work log writable and run the call again.');
    }
  }

  const warnings = [];
  const reprojected = reproject(at, warnings, `wave ${wave} start`, { kept: doneGroups(planText), returned: [] });
  return { ok: true, wave, groups: groups.map(groupValue), logged: !same, reprojected, warnings, errors: [] };
}

// ---------------------------------------------------------------------------
// the standards a group applied
// ---------------------------------------------------------------------------

/**
 * Where a call's files are: the plan, the folder of its work log and group
 * reports, and the state file. With `--state` they are the run's own, under
 * its `implementation/`, wherever the plan is; without it, those beside the plan.
 */
function placeOf(plan, state) {
  const beside = path.dirname(plan);
  if (state === null) return { plan, folder: beside, state: path.join(beside, '..', STATE_FILE) };
  return { plan, folder: path.join(path.dirname(state), IMPLEMENTATION), state };
}

/**
 * `run` with the run's lock held, since the plan and the work log are read and
 * written back whole, as the state is: two groups returning at once would each
 * undo the other's marks. A plan with no run beside it has no state to lock.
 */
function underLock({ plan, state = null }, run) {
  const at = placeOf(plan, state);
  if (!fs.existsSync(at.state)) return run();
  const result = withStateLock(at.state, run);
  // The lock's own refusal; one of the state write inside is a warning by now.
  const [error] = result.errors;
  return error?.code === STATE_LOCKED ? refuse(error.code, error.message) : result;
}

/**
 * One returned group's item for the state writer: its id, its wave and the
 * standards its report names as applied, each note of the reading a warning.
 * `standards_kept` is there only when the table held more rows than are read.
 */
function returnOf(at, group, wave, warnings) {
  const name = `${REPORTS}/group-${groupSlug(group)}.md`;
  let report = null;
  try {
    report = fs.readFileSync(path.join(at.folder, name), 'utf8');
  } catch {
    report = null;
  }
  const read = readApplied({ report, root: projectRootOf(path.dirname(at.state)), name, subject: `Group ${group}` });
  for (const note of read.notes) warnings.push(`${note.code}: ${note.message}`);
  const item = { group: groupValue(group), wave, standards_applied: read.applied };
  if (read.truncated) item.standards_kept = read.applied.length;
  return item;
}

/** The plan's groups that are done, or among `returned`, in the plan's order, as the verbs report an id. */
function doneGroups(planText, returned = []) {
  const { sections, ids } = sectionsOf(planText);
  return ids.map(groupKey).filter(key => sections.get(key).done || returned.includes(key)).map(groupValue);
}

// ---------------------------------------------------------------------------
// reading
// ---------------------------------------------------------------------------

/** The call's group ids as the plan's sections are keyed, each once. */
function keysOf(groups) {
  return [...new Set(groups.map(groupKey))];
}

function logOf(at) {
  return path.join(at.folder, WORK_LOG);
}

function readBoth(verb, at) {
  const { plan } = at;
  let planText;
  try {
    planText = fs.readFileSync(plan, 'utf8');
  } catch (err) {
    return refuse(`${verb}-plan-unreadable`, `${plan} cannot be read (${err.message}). Nothing was written. `
      + 'Point --plan at the run\'s implementation/implementation-plan.md, or at the plan its state records.');
  }
  let logText;
  try {
    logText = fs.readFileSync(logOf(at), 'utf8');
  } catch (err) {
    return refuse(`${verb}-log-unreadable`, `${logOf(at)} cannot be read (${err.message}). Nothing was written. `
      + 'Write the work log\'s opening entry first, at that path, then run the call again.');
  }
  return { ok: true, planText, logText };
}

/**
 * Each `### Task Group <id>:` section by its id's key: where it starts and
 * ends, the dashboard's boundary, and whether it is done — a checkbox in it and
 * none empty. `ids` are the headings' ids as written, in plan order.
 */
function sectionsOf(text) {
  const boundaries = sectionBoundaries(text);
  const sections = new Map();
  const ids = [];
  for (const heading of text.matchAll(GROUP_HEADING)) {
    const end = boundaries.find(index => index > heading.index) ?? text.length;
    const marks = [...text.slice(heading.index, end).matchAll(CHECKBOX)].map(match => match[1]);
    ids.push(heading[1]);
    sections.set(groupKey(heading[1]), {
      start: heading.index, end, done: marks.length > 0 && marks.every(mark => mark !== ' '),
    });
  }
  return { sections, ids };
}

/** The plan's sections, or the refusal of a plan whose headings name one group twice. */
function planSections(verb, plan, text) {
  const { sections, ids } = sectionsOf(text);
  const duplicates = duplicateGroups(ids);
  if (duplicates.length) {
    return refuse(`${verb}-duplicate-group`, duplicateMessage(plan, duplicates));
  }
  return { ok: true, sections, ids };
}

/** The last `Wave K Started:` heading naming `group`, as `{wave, index}`, or null. */
function lastStartNaming(log, group, ids) {
  const starts = [...log.matchAll(WAVE_START)].filter(match => groupIdsIn(match[2], ids).includes(group));
  const last = starts.at(-1);
  return last === undefined ? null : { wave: Number(last[1]), index: last.index };
}

/** Whether a `Group <id> Complete (wave K)` heading follows the wave's start. */
function alreadyLogged(log, group, { wave, index }) {
  const id = group.replace(/\./g, '\\.');
  const heading = new RegExp(`^##\\s.*\\bGroup ${id} Complete \\(wave\\s*${wave}\\b`, 'gim');
  return [...log.matchAll(heading)].some(match => match.index > index);
}

function sameSet(a, b) {
  return a.length === b.length && a.every(item => b.includes(item));
}

/**
 * The entry file split into one body per group. One group may send its body
 * bare or under a `## Group N` opener; several send one opener each, naming
 * exactly the groups of the call. A body carries no `#` or `##` heading of its
 * own: those are the log's, and a stray one would read as a heading the
 * dashboard parses.
 */
function entryBodies(entry, groups) {
  const lines = String(entry ?? '').replace(/\r\n?/g, '\n').split('\n');
  const parts = [];
  let current = { group: null, lines: [] };
  for (const line of lines) {
    const opener = line.match(OPENER);
    if (opener) {
      parts.push(current);
      current = { group: groupKey(opener[1]), lines: [] };
      continue;
    }
    if (STRAY_HEADING.test(line)) {
      return { ok: false, message: `the entry carries the heading "${line.trim()}"; the verb writes each heading itself, so the entry holds only the body, with "## Group N" opening each group's part when there are several.` };
    }
    current.lines.push(line);
  }
  parts.push(current);
  const text = part => part.lines.join('\n').trim();
  const [lead, ...opened] = parts;
  if (opened.length === 0) {
    if (groups.length !== 1) return { ok: false, message: `the call names Group ${groups.join(', ')} and the entry opens no part with "## Group N"; give each group its own part.` };
    if (text(lead) === '') return { ok: false, message: 'the entry is empty.' };
    return { ok: true, of: new Map([[groups[0], text(lead)]]) };
  }
  if (text(lead) !== '') return { ok: false, message: 'the entry has text before its first "## Group N" line.' };
  const named = opened.map(part => part.group);
  if (new Set(named).size !== named.length || !sameSet(named, groups)) {
    return { ok: false, message: `the entry's parts name Group ${named.join(', ')} and the call names Group ${groups.join(', ')}; they must be the same groups, each once.` };
  }
  const empty = opened.filter(part => text(part) === '').map(part => part.group);
  if (empty.length) return { ok: false, message: `the part for Group ${empty.join(', ')} is empty.` };
  return { ok: true, of: new Map(opened.map(part => [part.group, text(part)])) };
}

// ---------------------------------------------------------------------------
// writing
// ---------------------------------------------------------------------------

function replaceFile(file, text) {
  const tmp = `${file}.tmp`;
  try {
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, file);
    return { ok: true };
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // a temp twin that is not a file is left for the operator; the refusal names the file
    }
    return { ok: false, message: err.message };
  }
}

/** `sync-plan` over the whole plan, the plan's page drawn again; a failure is a warning, never a refusal. */
function syncCompanion(at, warnings) {
  let sync;
  try {
    sync = syncPlan({ plan: at.plan, state: at.state });
  } catch (err) {
    sync = { ok: false, errors: [{ message: err.message }] };
  }
  if (!sync.ok) {
    warnings.push(`plan-sync-failed: ${(sync.errors ?? []).map(error => error.message).join('; ')}; run sync-plan once the page can be written`);
  }
  return sync;
}

function syncSummary(sync) {
  if (!sync.ok) return { ok: false };
  return sync.skipped
    ? { ok: true, skipped: sync.skipped }
    : { ok: true, written: sync.written, missing_groups: sync.missing_groups };
}

/**
 * The run's displays re-projected through the state writer — the empty write
 * the executor used to send, so `dashboard-data.js`, the status line and
 * `orchestrator.updated` move exactly as they did. `"no-run"` for a plan with
 * no state file beside its folder, a standalone executor run; false, with a
 * warning, when the writer refused or its projection did not publish.
 *
 * `taskGroups` is what the same write records of the plan's groups
 * (`writeState`'s option of that name), sent with the folder their reports
 * are in; a run with no step to record them on is a warning.
 */
function reproject(at, warnings, after, taskGroups) {
  const state = at.state;
  if (!fs.existsSync(state)) return 'no-run';
  let result;
  try {
    result = writeState({ state, patch: {}, taskGroups: { ...taskGroups, reports: path.join(at.folder, REPORTS) } });
  } catch (err) {
    result = { ok: false, errors: [{ code: 'state-unwritable', message: err.message }] };
  }
  if (!result.ok) {
    warnings.push(`reprojection-refused: ${result.errors.map(error => error.code).join(', ')} after ${after}; `
      + 'the plan and the work log are written, and the next state write draws the dashboard from them');
    // A visible miss in the log too, best effort: the warning line is the record.
    try {
      fs.appendFileSync(logOf(at), `\nDashboard re-projection failed after ${after}.\n`);
    } catch {
      // the stderr warning stands alone
    }
    return false;
  }
  for (const warning of result.warnings ?? []) {
    warnings.push(`reprojection-incomplete: ${warning.file ?? 'dashboard-data.js'} was not written (${warning.code}: ${warning.message})`);
  }
  warnings.push(...(result.writeWarnings ?? []).filter(warning => /^(standards-unrecorded|state-unlocked)/.test(warning)));
  return true;
}

function unknownGroups(verb, plan, groups) {
  return refuse(`${verb}-unknown-group`, `${plan} has no "### Task Group <id>:" section for Group ${groups.join(', ')}. Nothing was written. `
    + 'Name each group by the id its heading carries, exactly as written.');
}

function refuse(code, message) {
  return { ok: false, errors: [{ code, message: `${code}: ${message}` }], warnings: [] };
}
