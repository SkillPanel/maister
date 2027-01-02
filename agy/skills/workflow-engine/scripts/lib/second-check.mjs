/**
 * A second check: a run that checks a finished run again, says of each point
 * that run left open whether it is gone, and has no step that changes code.
 *
 * Why this module exists. After a run ended something outside it changed: a
 * missing package was installed, a fault was fixed by hand. The second check
 * is a run of its own, so the first one's folder is only ever read. What it
 * says must not rest on a session's memory, so the engine holds all that can
 * be held in code, and all of it is here:
 *
 * - the start (`startOf`): which run is checked, and each case in which there
 *   is nothing to check, one refusal each. The new run takes over the first
 *   one's start commit, so the brief, the reviews and the tests measure the
 *   whole change with nothing added to them;
 * - the first run's open points (`pointsOf`), each under a name of the new
 *   run, `first-<n>`, beside the one it had: finding 3 of the first run and
 *   finding 3 of the second are different findings;
 * - the comparison (`measured`): the files the first run's last check covered,
 *   by content, against the files now. That check recorded the tree it saw. It
 *   is a tree no ref holds, so git may have cleaned it up: then what the first
 *   run ended on can't be told, and nothing is guessed from dates or messages;
 * - the answers (`answered`): one for every point. `gone` stands only with what
 *   was run or read beside it, and nothing else removes a point.
 *
 * What a person is shown of it is `second-check-shown.mjs`.
 *
 * Whether a point really is gone is the check's judgement; the engine sees
 * that evidence is there, never that it is right.
 *
 * What is read. On a main branch the change since the first run's start holds
 * everybody's work since. So the brief lists the files the first check covered,
 * those its open points name and every file not committed yet, which may be the
 * fix itself, and names the rest as left out: a fix may be among them too.
 *
 * `node:` builtins and engine libs only, Node >= 20.
 */

import fs from 'node:fs';
import path from 'node:path';

import { SHIPPED_HOST } from '../../../../lib/host.mjs';
import { projectRootOf, runFolders } from '../../../../lib/run-dirs.mjs';
import { changedBetween, commitOf, dirtyPaths, findRepo, hasObject, isAncestor } from './git-tree.mjs';
import { RISK_CARRIED_KEYS, itemKey, markedChoice, oneLine, riskOf } from './items.mjs';
import { asShown } from './point-record.mjs';
import { RECORDED } from './settled-points.mjs';
import { runChoices } from './open-choices.mjs';
import { RUN_ENDED } from './resume-check.mjs';
import { isPlainObject, parse } from './state-read.mjs';
import { executorNodeOf, verifierNodeOf } from './dashboard.mjs';
import { TITLE_CHARS, clip, isPressing, linkOf, noFirstResult, recordOf } from './second-check-shown.mjs';

/** The built-in workflow that is a second check. */
export const SECOND_CHECK = 'second-check';

/** The reviews a second check is finished with, by findings-file stem. */
const REVIEWS = { spec: 'the spec conformance review', 'code-risk': 'the code risk review', simplicity: 'the simplicity review', 'test-suite': 'the test run' };

/** The review that answers the first run's points. */
const ANSWERING = 'code-risk';

const STATE = 'orchestrator-state.yml';
const WORK_LOG = 'implementation/work-log.md';

/** Most file names a record keeps of one list, beside its count. */
const FILES_KEPT = 20;
/** The longest text of evidence a record keeps. */
const EVIDENCE_CHARS = 300;
/** The longest reason of git's a record keeps. */
const REASON_CHARS = 160;

const NOTHING = 'Nothing was started.';

const listOf = value => (Array.isArray(value) ? value : []);
const slashed = file => file.split(path.sep).join('/');

// ---------------------------------------------------------------------------
// the start
// ---------------------------------------------------------------------------

/**
 * What the first write of the second check in `runDir` records, for the run
 * folder `given`: `{ok, base, link, note}`, or `{ok: false, code, message}`
 * when there is nothing to check. Reads only. `definitionOf` reads a run's
 * definition; it is handed in, since the writer that holds it calls this.
 */
export function startOf({ runDir, given, definitionOf }) {
  const refuse = (code, message) => ({ ok: false, code, message: `${message} ${NOTHING}` });
  const root = projectRootOf(runDir);
  let dir = path.resolve(root, given);
  if (path.basename(dir) === STATE) dir = path.dirname(dir);
  let first = readRun(dir);
  if (first === null) return refuse('second-check-no-run', `There is no run at ${slashed(given)}; if its worktree was removed, give its folder in a checkout that still has it.`);
  const elsewhere = projectRootOf(dir);
  if (real(elsewhere) !== real(root)) return refuse('second-check-other-checkout', `That run belongs to another checkout, ${slashed(elsewhere)}; start the check there.`);
  if (!isPlainObject(first.workflow)) return refuse('second-check-older-run', 'That run was started on the 2.x plugin, which recorded too little to check it again.');

  let note = null;
  const link = linkOf(first);
  if (link !== null) {
    if (!RUN_ENDED.has(first.task.status)) return refuse('second-check-open', openText(link.title, pathFrom(root, dir)));
    dir = path.join(root, ...link.run.split('/'));
    first = readRun(dir);
    if (first === null) return refuse('second-check-no-run', `There is no run at ${link.run}; if its worktree was removed, give its folder in a checkout that still has it.`);
    note = `that run is itself a second check, so this checks the run it checked: ${link.run}`;
  }
  const run = pathFrom(root, dir);
  const title = clip(oneLine(first.task?.title) || path.basename(dir), TITLE_CHARS);
  if (!RUN_ENDED.has(first.task?.status)) return refuse('second-check-not-ended', `"${title}" has not ended yet; finish it first, then check it again.`);
  const open = secondChecksOf(root, run, runDir).find(each => !RUN_ENDED.has(each.doc.task.status));
  if (open) return refuse('second-check-open', openText(title, open.run));
  const verifier = verifierOf(first, dir, definitionOf);
  const unrecorded = checkedWithoutResult(first);
  if (!unrecorded && (verifier === null || first.workflow.nodes[verifier]?.status !== 'completed' || !oneLine(first.verification_context?.last_status))) {
    return refuse('second-check-no-check', `"${title}" holds no finished check of a code change, so there is nothing to check again.`);
  }

  const base = first.task.base_commit;
  if (!isPlainObject(base) || typeof base.sha !== 'string' || base.sha === '') {
    return refuse('second-check-no-base', "The first run did not record the commit it started from, so its change can't be told from the rest.");
  }
  const found = findRepo(root);
  if (!found.ok && found.cause !== 'not-a-repository') {
    return refuse('second-check-git',
      `git can't read this repository (${found.error}), so there is nothing to compare. If the host can run a command outside its sandbox, run this same call once more there, asking for its permission as usual. If that is refused or fails too, the second check can't start: tell the person so.`);
  }
  if (!found.ok) return refuse('second-check-git', "git can't read this repository (it is not inside one), so there is nothing to compare.");
  const { repo } = found;
  const short = base.sha.slice(0, 7);
  if (commitOf(repo, base.sha) === null) return refuse('second-check-base-gone', `The commit the first run started from, ${short}, is no longer in this repository.`);
  const behind = isAncestor(repo, base.sha, 'HEAD');
  if (!behind.ok) return refuse('second-check-git', `git can't read this repository (${behind.error}), so there is nothing to compare.`);
  if (!behind.ancestor) {
    return refuse('second-check-base-elsewhere', `The commit the first run started from, ${short}, is not in the history of what is checked out here; check out the branch that holds the change.`);
  }
  const committed = changedBetween(repo, base.sha, 'HEAD');
  const dirty = dirtyPaths(repo);
  if (committed.ok && dirty.ok && committed.changed.length === 0 && dirty.dirty.length === 0) {
    return refuse('second-check-no-change', 'Nothing here differs from the commit the first run started from; check out the branch that holds the change.');
  }
  if (unrecorded) note = [note, noFirstResult(issuesFound(first))].filter(Boolean).join('. ');
  return {
    ok: true,
    base: { sha: base.sha, dirty: listOf(base.dirty).map(String) },
    link: { run, title, workflow: oneLine(first.workflow.name) },
    note,
  };
}

const openText = (title, run) => `A second check of "${title}" is still open; go on with it: ${SHIPPED_HOST === 'codex' ? '$maister' : '/maister'}:second-check ${run}.`;

/** The folder of the run `doc`, in `runDir`, checks again, or null for any other run. */
export function firstRunDir(doc, runDir) {
  const link = linkOf(doc);
  return link === null ? null : path.join(projectRootOf(runDir), ...link.run.split('/'));
}

/** A run's state, or null when there is none that reads. */
function readRun(dir) {
  try {
    const doc = parse(fs.readFileSync(path.join(dir, STATE), 'utf8'));
    return isPlainObject(doc) ? doc : null;
  } catch {
    return null;
  }
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function real(dir) {
  try {
    return fs.realpathSync.native(dir);
  } catch {
    return path.resolve(dir);
  }
}

/** `dir` from the project root, with forward slashes; both resolved, since either may be named through a link. */
const pathFrom = (root, dir) => slashed(path.relative(real(root), real(dir)));

/** The second checks of the run `run` in this checkout but the one in `except`, by folder name: `{run, dir, doc}`. */
function secondChecksOf(root, run, except) {
  return runFolders(root).flatMap(dir => {
    if (path.resolve(dir) === path.resolve(except)) return [];
    const doc = readRun(dir);
    return doc !== null && linkOf(doc)?.run === run ? [{ run: pathFrom(root, dir), dir, doc }] : [];
  });
}

/** The first of `ids` the run's record holds as a step, or null. */
function stepOf(doc, ids) {
  const nodes = isPlainObject(doc.workflow?.nodes) ? doc.workflow.nodes : {};
  return ids.find(id => typeof id === 'string' && Object.hasOwn(nodes, id)) ?? null;
}

/** The step of a run that verified its change, or null. */
function verifierOf(doc, dir, definitionOf) {
  return stepOf(doc, [verifierNodeOf(definitionOf(doc, dir)), doc.verification_context?.node, 'verification']);
}

/**
 * Whether the run `doc` checked its change and recorded no result of it: it
 * names the step that checked, that step is completed, and there is no
 * `last_status`.
 */
function checkedWithoutResult(doc) {
  const context = isPlainObject(doc.verification_context) ? doc.verification_context : {};
  const step = stepOf(doc, [context.node]);
  return step !== null && !oneLine(context.last_status) && doc.workflow.nodes[step]?.status === 'completed';
}

/** How many issues the check of the run `doc` recorded, fixed ones too. */
const issuesFound = doc => listOf(doc.verification_context?.issues_found).filter(isPlainObject).length;

/** The step of a run that built its change, or null. */
function builderOf(doc, dir, definitionOf) {
  return stepOf(doc, [executorNodeOf(definitionOf(doc, dir)), 'implementation', 'execution']);
}

// ---------------------------------------------------------------------------
// the first run's open points
// ---------------------------------------------------------------------------

/**
 * What the run in `dir` left open: `{points, earlier, choices}`. A point is a
 * finding of its last check that is not fixed, by its number, or an open risk
 * recorded from the building step on. Risks from before the building concern
 * the specification or the plan, and product choices wait for a person: both
 * are only counted.
 */
function leftOpen(doc, dir, definitionOf) {
  const located = new Map(listOf(readJson(path.join(dir, 'verification', 'findings.json'))?.findings)
    .filter(isPlainObject).map(finding => [finding.id, finding.location?.path]));
  const points = [];
  for (const issue of listOf(doc.verification_context?.issues_found)) {
    if (!isPlainObject(issue) || issue.fixed === true || oneLine(issue.description) === '') continue;
    const file = located.get(issue.id);
    points.push({
      ...(Number.isInteger(issue.id) ? { point: `finding-${issue.id}` } : {}),
      risk: oneLine(issue.description),
      ...(oneLine(issue.severity) ? { severity: oneLine(issue.severity) } : {}),
      ...(typeof file === 'string' && file !== '' ? { file } : {}),
    });
  }
  const order = Object.keys(isPlainObject(doc.workflow?.nodes) ? doc.workflow.nodes : {});
  const from = order.indexOf(builderOf(doc, dir, definitionOf) ?? verifierOf(doc, dir, definitionOf));
  const latest = new Map();
  order.forEach((id, index) => {
    for (const item of listOf(asShown(doc).node_summaries?.[id]?.risks)) {
      const read = riskOf(item);
      if (read === null || read.ways || markedChoice(item) !== null) continue;
      // The latest reading of a point stands, in the place it was first raised.
      // One on the record is checked however early it was raised, and stands under its name.
      const key = item[RECORDED] ? read.point : itemKey(read.risk);
      // What it holds up stands when the later reading says nothing of it.
      const held = Object.fromEntries(RISK_CARRIED_KEYS.map(each => [each, read[each] ?? latest.get(key)?.held[each]]).filter(([, value]) => value !== undefined));
      // One a later step says what it holds up is that step's to answer for, however early it was first raised.
      latest.set(key, { read, held, at: item[RECORDED] ? order.length : read.holds === undefined ? latest.get(key)?.at ?? index : index });
    }
  });
  const open = [...latest.values()].filter(({ read }) => read.tag === 'open' || read.tag === 'stop');
  for (const { read, held, at } of open) {
    if (at < from) continue;
    const name = typeof read.point === 'string' ? read.point : null;
    points.push({
      ...(name === null ? {} : { point: name }),
      risk: read.risk,
      ...(read.change ? { change: read.change } : {}),
      ...held,
    });
  }
  return { points, earlier: open.filter(({ at }) => at < from).length, choices: runChoices(doc).filter(choice => choice.state !== 'answered').length };
}

/**
 * One point for each matter: two under one name, or in exactly the same words,
 * are one, with the second name in `also`. Anything less than the same words
 * stays two, since nothing here can tell whether they mean one thing.
 */
function together(points) {
  const kept = [];
  for (const point of points) {
    const held = kept.find(each => each.run === point.run
      && ((point.point !== undefined && [each.point, ...listOf(each.also)].includes(point.point)) || itemKey(each.risk) === itemKey(point.risk)));
    if (held === undefined) {
      kept.push({ ...point });
      continue;
    }
    const names = [...new Set([held.point, ...listOf(held.also), point.point].filter(Boolean))];
    // The words of a risk say more than a finding's title; the finding's severity and place stay.
    const said = held.severity !== undefined && point.severity === undefined ? point : {};
    Object.assign(held, { ...point, ...held, risk: said.risk ?? held.risk });
    if (names.length) held.point = names[0];
    if (names.length > 1) held.also = names.slice(1);
  }
  return kept;
}

const pressingFirst = points => [...points.filter(isPressing), ...points.filter(point => !isPressing(point))];

/**
 * The points a second check of the run `run` answers, each `first-<n>`, and
 * what is only counted: what that run left open, and beside it what its latest
 * finished second check found new or had taken on from an earlier one and not
 * found gone, so no point is lost between two checks.
 */
function pointsOf({ root, run, runDir, definitionOf }) {
  const dir = path.join(root, ...run.split('/'));
  const own = leftOpen(readRun(dir) ?? {}, dir, definitionOf);
  const later = secondChecksOf(root, run, runDir)
    .filter(each => isPlainObject(recordOf(each.doc))).sort((a, b) => startedAt(a) - startedAt(b)).at(-1);
  const added = [];
  if (later !== undefined) {
    const record = recordOf(later.doc);
    const answered = listOf(record.points).filter(isPlainObject);
    const left = leftOpen(later.doc, later.dir, definitionOf).points;
    const named = new Set(answered.flatMap(each => [each.id, ...(Number.isInteger(each.finding) ? [`finding-${each.finding}`] : [])]));
    // What that check said an old point holds up is its latest word: it stands on the point itself.
    const saidOf = each => (each.found === 'gone' ? {} : Object.assign({}, ...left
      .filter(point => point.point === each.id || (Number.isInteger(each.finding) && point.point === `finding-${each.finding}`) || itemKey(point.risk) === itemKey(each.risk))
      .map(point => Object.fromEntries(RISK_CARRIED_KEYS.filter(key => point[key] !== undefined).map(key => [key, point[key]])))));
    for (const point of own.points) {
      const answer = answered.find(each => each.run === undefined
        && ((point.point !== undefined && [each.point, ...listOf(each.also)].includes(point.point)) || itemKey(each.risk) === itemKey(point.risk)));
      if (answer !== undefined) Object.assign(point, saidOf(answer));
    }
    const first = new Set(answered.map(each => itemKey(each.risk)));
    added.push(...answered.filter(each => each.run !== undefined && each.found !== 'gone')
      .map(each => {
        const { id: _id, found: _found, evidence: _evidence, finding: _finding, reason: _reason, ...point } = each;
        return { ...point, ...saidOf(each) };
      }));
    added.push(...left
      .filter(point => !named.has(point.point) && !first.has(itemKey(point.risk))).map(point => ({ ...point, run: later.run })));
  }
  return {
    points: pressingFirst(together([...own.points, ...added])).map((point, index) => ({ id: `first-${index + 1}`, ...point })),
    not_checked: { earlier: own.earlier, choices: own.choices },
  };
}

const startedAt = ({ doc }) => Date.parse(doc.orchestrator?.created ?? '') || 0;

// ---------------------------------------------------------------------------
// what is looked at
// ---------------------------------------------------------------------------

/** The last check of a run that finished: its brief, or null. */
function lastCheck(dir) {
  const folder = path.join(dir, 'verification');
  let names = [];
  try {
    names = fs.readdirSync(folder);
  } catch {
    return null;
  }
  const cycles = names.map(name => /^review-brief-([1-9]\d*)\.json$/.exec(name)).filter(Boolean).map(match => Number(match[1])).sort((a, b) => b - a);
  const last = cycles.find(cycle => names.includes(`findings-${cycle}.json`));
  const brief = last === undefined ? null : readJson(path.join(folder, `review-brief-${last}.json`));
  return isPlainObject(brief) ? brief : null;
}

/** Whether `text` names the path `file` whole, never as the end of a longer one. */
function names(text, file) {
  for (let at = text.indexOf(file); at !== -1; at = text.indexOf(file, at + 1)) {
    if (!/[\w/-]/.test(text[at - 1] ?? ' ') && !/[\w/-]/.test(text[at + file.length] ?? ' ')) return true;
  }
  return false;
}

/**
 * What this check looks at, for its brief: `{second_check, changed}`, the
 * record so far and the files to read, or null for a run that is no second
 * check. `changed` is every file that differs from the start commit, `snapshot`
 * the tree now and `objects` where its objects are, all null when they could
 * not be measured. `unlisted` says why `changed` is null, in git's words: the
 * record keeps it as `unlisted`, since nobody can then say which files were read.
 */
export function measured({ repo, doc, runDir, changed, unlisted = null, snapshot, objects, definitionOf }) {
  const link = linkOf(doc);
  if (link === null) return null;
  const root = projectRootOf(runDir);
  const dir = firstRunDir(doc, runDir);
  const first = readRun(dir) ?? {};
  const unrecorded = checkedWithoutResult(first);
  const { points, not_checked: notChecked } = pointsOf({ root, run: link.run, runDir, definitionOf });
  const last = lastCheck(dir);
  const covered = Array.isArray(last?.changed) ? new Set(last.changed.map(each => each?.path).filter(Boolean)) : null;
  const moved = sinceCheck({ repo, last, snapshot, objects });
  const dirty = dirtyPaths(repo);
  const said = points.map(point => `${point.file ?? ''} ${point.risk} ${point.change ?? ''}`).join('\n');
  const log = covered === null ? readText(path.join(dir, WORK_LOG)) : '';
  const uncommitted = dirty.ok ? dirty.dirty : [];
  // What a file held when the first run started is not on record, so one that was changed then already is read too.
  const reads = file => uncommitted.includes(file) || covered?.has(file) || names(said, file) || (log !== '' && names(log, file));
  // Changed since is what this check reads and the last one saw otherwise, a new file too: the rest is only named as left out.
  const since = moved === null ? null : new Set([...moved].filter(reads));
  const listed = new Set((changed ?? []).map(entry => entry.path));
  // A file put back to what it was at the start differs in nothing and is still what somebody just did.
  const back = uncommitted.filter(file => !listed.has(file)).map(file => ({ path: file, status: 'M', added: 0, removed: 0, same_as_base: true }));
  const read = changed === null ? null : [...changed.filter(entry => reads(entry.path)), ...back]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map(entry => (since?.has(entry.path) ? { ...entry, since_first_check: true } : entry));
  const left = (changed ?? []).map(entry => entry.path).filter(file => !reads(file));
  // A fix made after the first check is among those that changed since it, so they are named first.
  const leftFirst = [...left.filter(file => moved?.has(file)), ...left.filter(file => !moved?.has(file))];
  return {
    changed: read,
    second_check: {
      run: link.run,
      ...(unrecorded ? { no_first_result: true, ...(issuesFound(first) ? { first_issues: issuesFound(first) } : {}) } : {}),
      commit: commitOf(repo, 'HEAD'),
      uncommitted: uncommitted.slice(0, FILES_KEPT),
      uncommitted_count: uncommitted.length,
      ...(dirty.ok ? {} : { uncommitted_unknown: true }),
      compared: since === null ? 'unknown' : since.size ? 'changed' : 'same',
      ...(since?.size ? { changed: [...since].slice(0, FILES_KEPT), changed_count: since.size } : {}),
      read_from: covered === null ? 'named' : 'first_check',
      ...(read === null ? { unlisted: clip(oneLine(unlisted) || 'git gave no reason', REASON_CHARS) } : { read: read.length, not_read: left.length, not_read_files: leftFirst.slice(0, FILES_KEPT) }),
      not_checked: notChecked,
      points,
    },
  };
}

/** The files that differ now from what the last check saw, or null when that can't be told. */
function sinceCheck({ repo, last, snapshot, objects }) {
  if (!Array.isArray(last?.changed) || snapshot === null || typeof last.snapshot !== 'string') return null;
  const folder = typeof last.snapshot_objects === 'string' && fs.existsSync(last.snapshot_objects) ? last.snapshot_objects : null;
  const stores = [objects, folder].filter(Boolean);
  if (!hasObject(repo, last.snapshot, stores)) return null;
  const between = changedBetween(repo, last.snapshot, snapshot, stores);
  return between.ok ? new Set(between.changed.map(entry => entry.path)) : null;
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------------------
// the answers
// ---------------------------------------------------------------------------

/**
 * One cycle's answers to the first run's points: `{record, warnings}`. The
 * record is the brief's with an answer on every point, or null when a review
 * gave no result: a check that broke off is no finished one. `files` are the
 * cycle's reviewer files, `issueOf` gives the run's number for a label of the
 * answering review.
 */
export function answered({ brief, files, issueOf }) {
  const held = isPlainObject(brief?.second_check) ? brief.second_check : null;
  if (held === null) return null;
  const warnings = [];
  const missing = Object.keys(REVIEWS).filter(stem => !files.some(file => file.stem === stem));
  if (missing.length) {
    return { record: null, warnings: [`second-check-unfinished: ${missing.map(stem => REVIEWS[stem]).join(', ')} gave no result, so this check is not finished and records no answers. Send it again, then merge again`] };
  }
  const given = listOf(files.find(file => file.stem === ANSWERING).doc.first_points).filter(isPlainObject);
  const known = new Set(held.points.map(point => point.id));
  for (const id of new Set(given.map(each => String(each.id)))) {
    if (!known.has(id)) warnings.push(`the answer to ${id} was left out: the first run has no such open point`);
  }
  const points = held.points.map(point => {
    const own = given.filter(each => each.id === point.id);
    if (own.length === 0) {
      warnings.push(`${point.id} got no answer, so it counts as could not tell`);
      return { ...point, found: 'could_not_tell', reason: 'the check gave no answer' };
    }
    // Of two answers to one point, the one that leaves it open stands.
    const said = own.find(each => each.found !== 'gone') ?? own[0];
    const evidence = evidenceOf(said.evidence);
    const finding = said.finding === undefined || said.finding === null ? undefined : issueOf(said.finding);
    const kept = { ...point, ...(evidence === null ? {} : { evidence }) };
    if (said.found === 'still_there') return { ...kept, found: 'still_there', ...(finding === undefined ? {} : { finding }) };
    if (said.found !== 'gone') return { ...kept, found: 'could_not_tell', ...(evidence === null ? { reason: 'the check did not say why' } : {}) };
    if (evidence?.shows === undefined || (evidence.ran ?? evidence.read) === undefined) {
      warnings.push(`${point.id} was answered gone without what was run or read, so it counts as could not tell`);
      return { ...point, found: 'could_not_tell', reason: 'called gone without saying what was run or read' };
    }
    if (point.why === 'not-seen' && evidence.ran === undefined) {
      warnings.push(`${point.id} was answered gone from reading alone, and nobody has seen it working, so it counts as could not tell`);
      return { ...kept, found: 'could_not_tell', reason: 'called gone from reading alone, and nobody has seen it working' };
    }
    if (held.unlisted !== undefined && evidence.ran === undefined) {
      warnings.push(`${point.id} was answered gone from reading alone, and the changed files could not be listed, so it counts as could not tell`);
      return { ...kept, found: 'could_not_tell', reason: 'called gone from reading alone, while the changed files could not be listed' };
    }
    if (finding !== undefined) {
      warnings.push(`${point.id} was answered gone beside issue ${finding}, which says it is there, so it counts as still there`);
      return { ...kept, found: 'still_there', finding };
    }
    return { ...kept, found: 'gone' };
  });
  return { record: { ...held, points }, warnings };
}

/** `{ran?, read?, shows?}` on one line each, or null when it says nothing. */
function evidenceOf(given) {
  const source = typeof given === 'string' ? { shows: given } : isPlainObject(given) ? given : {};
  const entries = ['ran', 'read', 'shows'].map(key => [key, clip(oneLine(source[key]), EVIDENCE_CHARS)]).filter(([, value]) => value !== '');
  return entries.length ? Object.fromEntries(entries) : null;
}

/**
 * Why the step that checks cannot close, or null when it can: a second check
 * with no recorded result has none to offer.
 */
export function unfinished(doc, node) {
  if (linkOf(doc) === null || isPlainObject(doc.node_summaries?.[node]?.second_check)) return null;
  return `${node} cannot complete: this second check recorded no finished result, so there is none to show. Nothing was written. `
    + 'Send the review that gave no result again and run findings-merge; when it cannot give one, record the step failed with that reason, and a new second check starts over';
}
