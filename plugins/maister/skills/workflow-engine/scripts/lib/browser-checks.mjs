/**
 * The code the last browser checks ran on: `verification/browser-checks.json`.
 *
 * Why this module exists. A re-run of the browser checks runs again what
 * changed since the last ones, and the review briefs hold the tree the last
 * *review* read. An edit made between the two was seen by the browser and not
 * by the review, so a fix that undid it left the review's tree as it was and
 * read as having changed nothing. The state writer therefore records the tree
 * itself, with the write that completes the step that wrote the browser
 * report, and `browser-scenarios` compares the working tree against it.
 *
 * The record, one per run, replaced by each later round of checks:
 *
 *   recorded_at       when it was taken
 *   node              the step that ran the checks
 *   base              the commit the tree's index was seeded from; a later
 *                     comparison seeds its own from the same one
 *   snapshot          the working tree as a tree id (`git-tree.mjs`), or null
 *                     when it could not be taken: what changed since is then
 *                     unknown, never measured from an older point
 *   snapshot_objects  only when the repository refused the objects: the
 *                     folder they were written to
 *
 *   reviewed          the tree the last review brief was built on, or null
 *   unreviewed        `{fixes, files}`: how many fixes the step lists since that
 *                     review, those of earlier rounds included, and how many
 *                     files differ from the tree the review read; `files` is
 *                     left out when that could not be measured
 *
 * It is a file and no key of the state, as the review briefs' trees are, so a
 * revise that resets the step leaves it. A run whose checks ended before the
 * record existed has none.
 *
 * `node:` builtins and engine libs only, Node >= 20.
 */

import fs from 'node:fs';
import path from 'node:path';

import { stamp } from '../../../../lib/canonical.mjs';
import { changedBetween, commitOf, findRepo, hasObject, snapshot } from './git-tree.mjs';
import { itemKey } from './items.mjs';
import { SNAPSHOT_OBJECTS, VERIFICATION, briefCycles, objectsOf, readJson, writeJson } from './review-brief.mjs';
import { isPlainObject } from './state-read.mjs';

/** The browser report's name, and the record's, in the run's verification folder. */
const REPORT_NAME = 'e2e-verification-report.md';
const RECORD_NAME = 'browser-checks.json';

/**
 * The browser report relative to the run directory, spelled as a definition
 * declares it. A function, as the next is: this module and the state writer
 * import each other, so nothing here reads an import while it loads.
 */
export const browserReport = () => `${VERIFICATION}/${REPORT_NAME}`;

/** The record's path relative to the run directory. */
export const browserRecord = () => `${VERIFICATION}/${RECORD_NAME}`;

/** The record of the last browser checks, or null when the run has none. */
export function readBrowserChecks(runDir) {
  const record = readJson(path.join(runDir, browserRecord()));
  return isPlainObject(record) ? record : null;
}

/**
 * Record the working tree for `node`, whose attempt began at `started`. Nothing
 * is recorded when the report was not written in this attempt — a session with
 * no browser tool completes the step and leaves the earlier report, whose point
 * then stands — or when the project is in no git repository. `fixes` are the ones
 * the step lists. Returns null, or the reason the tree could not be taken.
 */
export function recordBrowserChecks({ runDir, projectRoot, node, started, base = null, fixes = [] }) {
  const written = fs.statSync(path.join(runDir, browserReport()), { throwIfNoEntry: false });
  if (!written || written.mtimeMs < Date.parse(started)) return null;
  const found = findRepo(projectRoot);
  if (!found.ok && found.cause !== 'git-unavailable') return null;
  const record = { recorded_at: stamp(), node, base: null, snapshot: null };
  const error = found.ok ? takeTree(record, found.repo, base, path.join(runDir, VERIFICATION, SNAPSHOT_OBJECTS)) : found.error;
  takeUnreviewed(record, { runDir, repo: found.ok ? found.repo : null, fixes });
  writeJson(path.join(runDir, browserRecord()), record);
  return error;
}

/** `record` with its base and tree filled in; the reason when the tree could not be taken, else null. */
function takeTree(record, repo, base, fallback) {
  record.base = (base === null ? null : commitOf(repo, base)) ?? commitOf(repo, 'HEAD');
  if (record.base === null) return 'the repository has no commit yet';
  const taken = snapshot(repo, record.base, { fallback });
  if (!taken.ok) return taken.error;
  record.snapshot = taken.tree;
  if (taken.objects) record.snapshot_objects = taken.objects;
  return null;
}

const listOf = value => (Array.isArray(value) ? value : []);

/** `record` with what no reviewer has read since the last review brief; as it is when the run has none. */
function takeUnreviewed(record, { runDir, repo, fixes }) {
  const dir = path.join(runDir, VERIFICATION);
  const cycle = Math.max(0, ...briefCycles(dir));
  const brief = cycle === 0 ? null : readJson(path.join(dir, `review-brief-${cycle}.json`));
  if (!isPlainObject(brief)) return;
  record.reviewed = typeof brief.snapshot === 'string' ? brief.snapshot : null;
  record.review_cycle = cycle;
  const before = readBrowserChecks(runDir);
  // An earlier round's fixes are still unread while no review came between. A round may send only its own, all so far
  // or none again, which leaves the earlier ones on the step: each counts once, and one a review has read never again.
  const unread = listOf(before?.unreviewed?.listed);
  const between = before !== null && before.review_cycle !== cycle;
  const read = [...new Set([...listOf(before?.read_fixes), ...(between ? unread : [])])];
  const listed = [...new Set([...(between ? [] : unread), ...fixes.map(({ finding, change }) => itemKey(`${finding ?? ''} → ${change ?? ''}`))])].filter(key => !read.includes(key));
  record.unreviewed = { fixes: listed.length, listed };
  if (read.length) record.read_fixes = read;
  if (repo === null || record.reviewed === null || record.snapshot === null) return;
  const objects = objectsOf(record) ?? objectsOf(brief);
  if (!hasObject(repo, record.reviewed, objects)) return;
  const changed = changedBetween(repo, record.reviewed, record.snapshot, objects);
  if (changed.ok) record.unreviewed.files = changed.changed.length;
}

/**
 * The fixes of the step `node` no reviewer has read, `{count, files?}`, or null
 * for none: from the record of the attempt that began at `started`, or, where
 * that attempt left none, the `listed` ones. A step that settled a point with a
 * proof or lists a fix a review has read (`changed`) still says that files
 * changed, with a count of 0.
 */
export function unreviewedFixes({ runDir, node, started, listed, changed }) {
  const record = readBrowserChecks(runDir);
  const own = record?.node === node && isPlainObject(record.unreviewed) && Date.parse(record.recorded_at) >= Date.parse(started) ? record.unreviewed : null;
  const count = own === null ? listed : Number(own.fixes) || 0;
  return count === 0 && !(changed && own?.files) ? null : { count, ...(own?.files ? { files: own.files } : {}) };
}
