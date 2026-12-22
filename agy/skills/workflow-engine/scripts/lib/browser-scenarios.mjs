/**
 * The `browser-scenarios` verb: which browser scenarios a re-run runs again.
 *
 * Why this module exists. The rule was prose, so the session that wrote the
 * verifier's prompt could widen it with a line of its own, and the verifier
 * obeyed. The set is worked out here from what the run recorded, the session
 * hands the printed text over as it stands, and the verifier runs exactly it.
 *
 * What it reads, none of it from a flag:
 *
 * - the note and the step the run was sent back to, from the open revision in
 *   the state file (`openRevisionAt`). A revision that re-runs a step before
 *   the browser checks changed the code; one that re-runs them alone did not;
 * - the last browser report, `REPORT`, one `### 4.<n>` block per scenario
 *   (`readReport`): its result from the heading, and from its
 *   `Screens and code` line the files behind it;
 * - the files changed since those checks: the tree they ran on
 *   (`browser-checks.mjs`) against the working tree now, so a fix, a second fix
 *   cycle and an edit by hand are all in it, whether the run was sent back
 *   for a fix or for the checks alone. A run whose checks ended before that
 *   tree was recorded has only the reviews' to go by, and only after a fix:
 *   the tree before the first review brief built after the answer
 *   (`built_at`, `previous_snapshot`), which an edit between that review and
 *   the checks is missing from. Sent back for the checks alone, such a run has
 *   no point to compare with, and the list says the changes were not measured
 *   (`UNMEASURED`): silence read as "no code changed".
 *
 * The set: every scenario that failed, was blocked, has no readable result, is
 * named in the note, or whose files changed. The whole set instead, always with
 * its reason, when that set is empty, the note asks for all of it, shared code
 * or a file no scenario names changed, or the report or the changed files
 * cannot be read: what cannot be placed is run, never left out.
 * A test, a fixture or a Markdown file no scenario names is set aside and said.
 *
 * It writes no file of the run; the snapshot leaves unreferenced git objects.
 * The refusals: `browser-scenarios-state-unreadable` and
 * `browser-scenarios-node-unknown`.
 *
 * Returns `{ok, text, errors, warnings}` and leaves printing to `workflow.mjs`.
 * `node:` builtins and engine libs only, Node >= 20.
 */

import fs from 'node:fs';
import path from 'node:path';

import { isPlainObject, parse } from './state-read.mjs';
import { projectRootOf } from './state.mjs';
import { noteLines } from './items.mjs';
import { openRevisionAt } from './revise.mjs';
import { SNAPSHOT_OBJECTS, VERIFICATION, briefCycles, objectsOf, readJson } from './review-brief.mjs';
import { changedBetween, findRepo, hasObject, snapshot } from './git-tree.mjs';
import { browserReport, readBrowserChecks } from './browser-checks.mjs';

/** What the list says of a changed file, by the point it was measured from. */
const SINCE_CHECKS = {
  heading: 'Changed since the last browser checks',
  file: files => `${files} changed since the last browser checks`,
  shared: files => `shared code changed since the last browser checks, ${files}`,
  unplaced: files => `${files} changed since the last browser checks, and no scenario names it, so what it reaches is unknown`,
  unmeasured: error => `the files changed since the last browser checks could not be measured (${error})`,
  noneUses: 'none uses a file changed since the last browser checks, ',
  untouched: 'none of its files changed since the last browser checks and ',
};
const BY_FIX = {
  heading: 'Changed by the fix',
  file: files => `the fix changed ${files}`,
  shared: files => `the fix changed shared code, ${files}`,
  unplaced: files => `the fix changed ${files}, which no scenario names, so what it reaches is unknown`,
  unmeasured: error => `the files the fix changed could not be measured (${error})`,
  noneUses: 'none uses a file the fix changed, ',
  untouched: 'the fix changed none of its files and ',
};

/** What the list says when the run holds no point to measure from; `printed` ends the list with it. */
const UNMEASURED = 'Changes since the last browser checks were not measured: the code those checks ran on was not recorded, so files may have changed since.';

export function browserScenarios({ state, node }) {
  let doc;
  let raw;
  try {
    raw = fs.readFileSync(state, 'utf8');
    doc = parse(raw);
  } catch (err) {
    return refuse('browser-scenarios-state-unreadable',
      `${state} cannot be read as a state document: ${err.message}. Point --state at the run's orchestrator-state.yml`);
  }
  const nodes = isPlainObject(doc?.workflow?.nodes) ? doc.workflow.nodes : {};
  if (!Object.hasOwn(nodes, node)) {
    return refuse('browser-scenarios-node-unknown',
      `--node=${node} names no node of this run. Name the step that runs the browser checks, as workflow.nodes spells it`);
  }

  const runDir = path.dirname(path.resolve(state));
  const report = readReport(readText(path.join(runDir, browserReport())));
  if (report === null) return whole([], ['there is no earlier browser report']);
  const { scenarios, shared } = report;
  if (!scenarios.length) return whole([], ['the earlier browser report lists no scenario that can be read']);

  const open = openRevisionAt(doc);
  if (open === null || !open.applied) return whole(scenarios, ['no answer sent these checks back']);
  const note = open.note ?? '';
  const checks = readBrowserChecks(runDir);
  const words = checks === null ? BY_FIX : SINCE_CHECKS;
  const measured = checks !== null || open.reruns !== node;

  const reasons = new Map(scenarios.map(each => [each, []]));
  const why = [];
  for (const each of scenarios) if (RERUN_RESULTS.has(each.result)) reasons.get(each).push(each.result);
  for (const each of namedIn(note, scenarios)) reasons.get(each).push('named in the note');
  if (asksForAll(note)) why.push('the note asks for all of them');

  let change = { ok: false, unmeasured: UNMEASURED };
  if (measured) {
    change = { ...changedSince({ runDir, from: checks === null ? beforeFix(runDir, open.at) : ranOn(checks) }), words };
    if (!change.ok) why.push(words.unmeasured(change.error));
    else place(change, { scenarios, shared, reasons, why });
  }

  const again = scenarios.filter(each => reasons.get(each).length);
  if (!again.length && !why.length) {
    why.push(`no scenario failed or was blocked, ${measured ? words.noneUses : ''}and the note names none`);
  }
  if (why.length) return whole(scenarios, why, change);

  const rest = scenarios.filter(each => !reasons.get(each).length);
  const lines = [`Run again: ${again.length} of ${count(scenarios.length)}. Run exactly ${again.length === 1 ? 'this one' : 'these'}${rest.length ? ', and carry the others over' : ''}.`];
  for (const each of again) lines.push(`- 4.${each.number} ${each.title} — ${reasons.get(each).join('; ')}`);
  if (rest.length) {
    const kept = `${measured ? words.untouched : ''}the note does not name it`;
    lines.push('', `Not run again: ${count(rest.length)}.`);
    for (const each of rest) lines.push(`- 4.${each.number} ${each.title} — ${each.result}, and ${kept}`);
  }
  return printed(lines, change);
}

/** The whole set, with why. */
function whole(scenarios, why, change = null) {
  return printed([`Run again: the whole set${scenarios.length ? `, ${count(scenarios.length)}` : ''} — ${why.join('; ')}.`], change);
}

function printed(lines, change) {
  const out = ['## Browser scenarios to run again', '', ...lines];
  if (change?.ok) {
    out.push('', `${change.words.heading}: ${change.files.length ? filesText(change.files.map(each => each.path)) : 'no file'}`);
    if (change.aside?.length) out.push(`Set aside, as they draw no screen: ${filesText(change.aside)}`);
  } else if (change?.unmeasured) out.push('', change.unmeasured);
  return { ok: true, text: `${out.join('\n')}\n`, errors: [], warnings: [] };
}

const count = number => `${number} ${number === 1 ? 'scenario' : 'scenarios'}`;
const filesText = files => files.map(file => `\`${file}\``).join(', ');

function refuse(code, message) {
  return { ok: false, text: '', errors: [{ code, message: `${code}: ${message}` }], warnings: [] };
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// the report
// ---------------------------------------------------------------------------

const UNREAD = 'its result could not be read';
const RERUN_RESULTS = new Set(['failed', 'blocked', UNREAD]);

const ICON = /✅|⚠|❌|⛔|🚫|⏭/u;
const NOT_STAGED = /\bblocked\b|\bnot (?:run|executed|staged|reachable)\b|\bcould not be (?:run|staged)\b/i;

/**
 * The scenarios of a browser report, `{number, title, result, files}` each, and
 * the files its shared-code line names; null when there is no report. Only §4
 * is read, and nothing inside a code fence.
 */
export function readReport(text) {
  if (text === null) return null;
  const scenarios = [];
  const shared = [];
  let inside = false;
  let fence = null;
  for (const line of text.split(/\r?\n/)) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1] ?? null;
    if (fence !== null) {
      if (mark !== null && mark[0] === fence[0] && mark.length >= fence.length) fence = null;
      continue;
    }
    if (mark !== null) {
      fence = mark;
      continue;
    }
    if (/^##\s/.test(line)) inside = /^##\s+4\b/.test(line);
    if (!inside) continue;
    const heading = /^###\s+4\.(\d+[a-z]?)[.:]?\s+(.*)$/.exec(line);
    if (heading) {
      scenarios.push({ number: heading[1], ...headingOf(heading[2].trim()), files: [] });
      continue;
    }
    const record = /^\s*(?:[-*]\s+)?\*\*(Shared code|Screens and code)\*\*:(.*)$/i.exec(line);
    if (!record) continue;
    if (/^shared/i.test(record[1])) shared.push(...pathsIn(record[2]));
    else if (scenarios.length) scenarios[scenarios.length - 1].files.push(...pathsIn(record[2]));
  }
  return { scenarios, shared };
}

/** A heading's title and result. The first icon decides, so a pass that mentions an earlier failure is a pass. */
function headingOf(text) {
  const icon = ICON.exec(text);
  const dash = Math.max(text.lastIndexOf(' — '), text.lastIndexOf(' – '));
  const cut = icon ? icon.index : dash;
  const status = cut < 0 ? '' : text.slice(cut);
  const title = text.slice(0, cut < 0 ? undefined : cut).replace(/[\s—–:(-]+$/u, '');
  if (icon?.[0] === '✅') return { title, result: 'passed' };
  if (NOT_STAGED.test(status) || (icon && /⛔|🚫|⏭/u.test(icon[0]))) return { title, result: 'blocked' };
  if (icon?.[0] === '⚠') return { title, result: 'passed with issues' };
  if (icon?.[0] === '❌') return { title, result: 'failed' };
  return { title: text, result: UNREAD };
}

/** The code spans of a record line, a line number after a path dropped. */
function pathsIn(text) {
  return [...text.matchAll(/`([^`]+)`/g)].map(match => match[1].trim().replace(/^\.\//, '').replace(/:\d+(?:[-:]\d+)?$/, '')).filter(Boolean);
}

// ---------------------------------------------------------------------------
// the note
// ---------------------------------------------------------------------------

const ALL_ASKED = /\b(?:all|every|whole|entire|full)\s+(?:of\s+)?(?:(?:the|these|those|your|browser|test|\d+)\s+){0,3}(?:scenarios?|checks?|set)\b|\bre-?run everything\b|\brun everything\b|\beverything again\b/gi;
/** What follows when the words describe the checks instead of asking for them: "all the checks passed". */
const DESCRIBES = /^\s+(?:pass|passed|passes|are|is|was|were|look|looks|looked|work|works|worked|ran|have|has|had)\b/i;
const NEGATED = /(?:\b(?:not|no|never|without|instead of|rather than)\b|n['’]t\b)[^.;!?]{0,40}$/i;

/** Whether the note asks for every scenario in words, each of its lines read by itself. */
export function asksForAll(note) {
  return noteLines(note).some(asksForAllIn);
}

function asksForAllIn(note) {
  return [...note.matchAll(ALL_ASKED)].some(match =>
    !DESCRIBES.test(note.slice(match.index + match[0].length)) && !NEGATED.test(note.slice(0, match.index)));
}

const COMMON = new Set(('the and for with from into onto its are was were has have had not but that this these those then than when while where who what which '
  + 'one two again once more please look check checks run rerun scenario scenarios test tests browser before after all any every').split(' '));

/** Lower case, letters and digits, one space between words. */
const plain = text => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const wordsOf = text => new Set(plain(text).split(' ').filter(word => word.length > 2 && !COMMON.has(word)).map(word => (word.length > 3 ? word.replace(/s$/, '') : word)));

/**
 * The scenarios a note names: by number (`4.3`, `scenario 3`, `scenarios 2-4`),
 * by title, or by at least two and at least half of the title's own words, the
 * words most titles share left out. It leans to a match: one scenario too many
 * costs a run, one too few skips what the person asked for. Each line of the
 * note is read by itself, so two lines never add up to one title.
 */
export function namedIn(note, scenarios) {
  const named = new Set(noteLines(note).flatMap(line => namedInLine(line, scenarios)));
  return scenarios.filter(each => named.has(each));
}

function namedInLine(note, scenarios) {
  const numbers = new Set([...note.matchAll(/(?<![\d.])4\.(\d+[a-z]?)(?!\.?\d)/g)].map(match => match[1]));
  for (const [, list] of note.matchAll(/\bscenarios?\s+((?:#?\d+)(?:\s*(?:,|and|&|or|to|through|-|–)+\s*#?\d+)*)(?!\.?\d)/gi)) {
    for (const [, from, to] of list.matchAll(/(\d+)(?:\s*(?:to|through|-|–)\s*#?(\d+))?/g)) {
      const last = Math.min(Number(to ?? from), Number(from) + scenarios.length);
      for (let each = Number(from); each <= last; each += 1) numbers.add(String(each));
    }
  }
  const words = scenarios.map(each => wordsOf(each.title));
  const own = words.map(set => [...set].filter(word => words.filter(other => other.has(word)).length <= scenarios.length / 2));
  const said = wordsOf(note);
  const text = ` ${plain(note)} `;
  return scenarios.filter((each, index) => {
    if (numbers.has(each.number)) return true;
    const title = plain(each.title);
    if (title !== '' && text.includes(` ${title} `)) return true;
    const hits = own[index].filter(word => said.has(word)).length;
    return hits >= 2 && hits >= own[index].length / 2;
  });
}

// ---------------------------------------------------------------------------
// what changed
// ---------------------------------------------------------------------------

/** The point the last browser checks ran on: `{tree, base, objects}`, or `{error}` when it was not recorded. */
function ranOn(checks) {
  if (typeof checks.snapshot !== 'string' || typeof checks.base !== 'string') return { error: 'the code they ran on could not be recorded' };
  return { tree: checks.snapshot, base: checks.base, objects: objectsOf(checks), lost: 'the code they ran on was not kept' };
}

/** The point before the fix the answer at `at` asked for, from the review briefs: what a run without the checks' own point has. */
function beforeFix(runDir, at) {
  const dir = path.join(runDir, VERIFICATION);
  const sent = Date.parse(at);
  const brief = Number.isNaN(sent) ? undefined : briefCycles(dir)
    .map(cycle => readJson(path.join(dir, `review-brief-${cycle}.json`)))
    .find(each => isPlainObject(each) && Date.parse(each.built_at) >= sent);
  if (brief === undefined) return { error: 'no review of the fix was recorded' };
  return { tree: brief.previous_snapshot, base: brief.base, objects: objectsOf(brief), lost: 'the code as it was before the fix was not kept' };
}

/**
 * The files changed since the point `from` (`ranOn`, `beforeFix`): `{ok, files}`,
 * each `{path, names}` — as git spells it and, in a project below the
 * repository's top, from the project root too — or `{ok: false, error}`.
 */
function changedSince({ runDir, from }) {
  const failed = error => ({ ok: false, error });
  if (from.error) return failed(from.error);
  const found = findRepo(projectRootOf(runDir));
  if (!found.ok) return failed(found.error ?? 'the project is not in a git repository');
  const { repo } = found;
  if (!hasObject(repo, from.tree, from.objects)) return failed(from.lost);
  const now = snapshot(repo, from.base, { fallback: path.join(runDir, VERIFICATION, SNAPSHOT_OBJECTS) });
  if (!now.ok) return failed(now.error);
  const changed = changedBetween(repo, from.tree, now.tree, now.objects ?? from.objects);
  if (!changed.ok) return failed(changed.error);
  return {
    ok: true,
    files: changed.changed.map(({ path: file }) => ({
      path: file,
      names: repo.prefix !== '' && file.startsWith(repo.prefix) ? [file, file.slice(repo.prefix.length)] : [file],
    })),
  };
}

/** Files that draw no screen: tests, fixtures and Markdown. */
const DRAWS_NOTHING = /(?:^|\/)(?:tests?|__tests__|e2e|fixtures?|testdata|__snapshots__)\/|[._](?:test|spec)\.[^/]+$|\.(?:md|markdown)$/i;

/** Each changed file put where the report's records place it: on its scenarios, on the whole set, or aside. */
function place(change, { scenarios, shared, reasons, why }) {
  const names = (file, records) => records.some(record => file.names.some(name => (record.endsWith('/') ? name.startsWith(record) : name === record)));
  const common = [];
  const unplaced = [];
  change.aside = [];
  const touched = new Map();
  for (const file of change.files) {
    const using = scenarios.filter(each => names(file, each.files));
    if (names(file, shared) || (scenarios.length > 1 && using.length === scenarios.length)) common.push(file.path);
    else if (using.length) for (const each of using) touched.set(each, [...(touched.get(each) ?? []), file.path]);
    else (DRAWS_NOTHING.test(file.path) ? change.aside : unplaced).push(file.path);
  }
  for (const [each, files] of touched) reasons.get(each).push(change.words.file(filesText(files)));
  if (common.length) why.push(change.words.shared(filesText(common)));
  if (unplaced.length) why.push(change.words.unplaced(filesText(unplaced)));
}
