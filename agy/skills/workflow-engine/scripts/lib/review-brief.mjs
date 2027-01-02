/**
 * The `review-brief` verb: what one verification cycle reviews, measured once
 * and handed to every reviewer.
 *
 * Why this module exists. Each reviewer used to work out the change on its
 * own — which files, against which commit, which test result — and spent a
 * share of its calls on it, differently every time. The brief is the facts
 * every reviewer would otherwise scan for, measured once in code and the same
 * for all of them. Judgement about where each reviewer looks hardest is not
 * here: the verification runner writes each reviewer a prompt for that, from
 * the run's documents, which the brief names by path and never reads.
 *
 * The contract. Orchestrator mode takes `--state` (the run's
 * `orchestrator-state.yml`); standalone mode takes `--task-path` (the task
 * directory) and `--base` (the commit the work starts from). In orchestrator
 * mode the base is the run's current `task.base_commit` — the freeze's, or the
 * one `move-base` moved it to. A run with none is filled in first when git can
 * now say it for certain, then measured from the commit its earlier brief used,
 * and otherwise from one of the comparisons still possible (`comparisonsOf`):
 * the only one left is taken and said, and several are refused with the
 * question to ask. The verb writes `verification/review-brief-<N>.json` in the run
 * directory and prints its absolute path.
 *
 * The cycle. `--cycle` names it; without it a cycle whose brief exists but
 * whose findings were never merged (`findings-<N>.json` absent) is built again
 * under its number, so a restarted cycle keeps it, and otherwise the next
 * number is taken. `--recheck=tests-only|reviews` with `--fixed-issues` makes
 * a re-check cycle: the brief lists the issues being re-checked, from the
 * previous cycle's merged findings, and which reviewer owns each.
 * `--recheck=fix` with `--fix-scope` is the re-check of a fix a later
 * checkpoint sent back, keyed on the fix diff rather than on issue numbers:
 * findings no reviewer numbered (what the browser checks found) are fixed
 * too, so the spec conformance and code risk reviews (`FIX_RECHECK_REVIEWERS`)
 * look at the fix diff whatever they own, `--fixed-issues` adding any
 * numbered issue and its owner. A re-check that carries a scope — every
 * `fix` one, or another kind given `--fix-scope` — falls back to a full
 * cycle when the fix is large: its diff could not be measured, it changed a
 * file outside the scope (the files named plus each fixed issue's), or its
 * changed lines outside generated and data files pass `FIX_RECHECK_LINES`.
 * The brief then carries `recheck_widened` and one
 * `review-brief-recheck-widened` warning says why.
 * `--refresh` re-reads the cycle's test result into its existing brief and
 * touches nothing else: the test suite runs after the brief is built, with the
 * brief, and the reviews after it read its result.
 *
 * What it holds, all paths of run files relative to the run directory and all
 * paths of code relative to the repository's top:
 *
 *   built_at            when the brief was built, which places the cycle before
 *                       or after an answer that sent the run back
 *   base, snapshot      the base commit (`base_moved_from` beside it, only when
 *                       it differs from the previous cycle's: that cycle is
 *                       then full, with `fix` null, even when a re-check was
 *                       asked, which adds the `review-brief-base-moved` warning),
 *                       and the working tree as a tree id
 *                       taken through a temporary index (`git-tree.mjs`);
 *                       `snapshot_objects` beside it, only when this
 *                       cycle's snapshot or the previous one's had to be
 *                       written outside the repository's object store: the
 *                       absolute path of the run's object folder
 *                       (`verification/snapshot-objects`), which every read
 *                       of those trees names as `GIT_OBJECT_DIRECTORY`, and
 *                       whose `info/alternates` names the repository's store
 *   base_from           only when the freeze recorded no base: where this one
 *                       comes from and what it leaves out, one sentence the
 *                       report repeats
 *   changed, diffstat   every path that differs, untracked files included,
 *                       with its status and line counts; `untracked` and
 *                       `dirty_at_freeze` mark what was never added and what
 *                       was already dirty when the run started, `generated`
 *                       and `data` what a reviewer skips unless a finding
 *                       turns on it (`marksOf`)
 *   fix                 from cycle 2 on, what changed since the previous
 *                       cycle's snapshot: `from`, `to` and its `files`;
 *                       `findings-merge` works out the hunks itself
 *   second_check        only in a run that checks another again: what it is
 *                       compared with and that run's open points
 *                       (`second-check.mjs`); `changed` then lists the files to
 *                       read, and `documents` are that run's
 *   earlier_points      only where there are some: each marked point the run
 *                       still has open beside the check's own issues, `{point,
 *                       risk}`, its name and its words, for the verdict to name
 *   recheck             in a re-check cycle: its kind, the issues and the
 *                       reviewer owning each
 *   documents           the paths of the run's documents that exist — spec,
 *                       plan, work log, clarifications, the audit, the state
 *                       holding the recorded decisions — never their contents
 *   plan, tests         the plan's group counts; the test result, with
 *                       `failed_on_base` when the runner established how many
 *                       of its failures the base has too
 *   checks              the project's other checks the test-suite runner ran
 *                       (lint, format, typecheck, build), each {name, command,
 *                       status}, and `fails_on_base` on a failed one whose base
 *                       status the runner established; null until it has
 *                       written them
 *   profile             the project profile the reviewers key their checks to,
 *                       its fields and `source`: `config` — the copy the freeze
 *                       recorded, or standalone the `project:` key of the
 *                       project's config.yml — or `none`, when there is no
 *                       profile and each reviewer infers it from the project's
 *                       docs, reporting it as `inferred`
 *   contract            the reviewers' findings contract, by absolute path
 *
 * The project's `.maister/` is never part of the change. A part the verb cannot
 * fill is one warning, `review-brief-<part>: <why>`, and the brief is written
 * without it: a snapshot that fails or outruns its budget leaves out every
 * diff part, never stalls and never refuses.
 *
 * The refusals, each with nothing written: `review-brief-state-unreadable`,
 * `review-brief-task-unreadable`, `review-brief-git-unavailable` (git could not
 * be started, or could not read the repository), `review-brief-not-a-repository`,
 * `review-brief-no-base`, `review-brief-bad-base`, `review-brief-no-previous`
 * (a re-check with no brief for the cycle before), `review-brief-no-first-run`
 * (a second check whose first run is gone) and `review-brief-no-brief`
 * (`--refresh` with no brief for the cycle).
 *
 * Returns `{ok, file, cycle, errors, warnings}` and leaves printing to
 * `workflow.mjs`. `node:` builtins and engine libs only, Node >= 20.
 */

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { stamp } from '../../../../lib/canonical.mjs';
import { isPlainObject, parse } from './state-read.mjs';
import { definitionOf, isRunnersCommand, isSuiteRule, isSuiteSearch, projectRootOf, runPlace, writeState } from './state.mjs';
import { clipWords, oneLine } from './items.mjs';
import { DEFAULT_PLAN, planPathOf } from './plan-path.mjs';
import { firstRunDir, measured } from './second-check.mjs';
import { readPlan } from './plan-sync.mjs';
import { beforeCheck } from './point-record.mjs';
import { projectProfile } from './project-profile.mjs';
import { changedBetween, commitOf, defaultBranch, findRepo, generatedPaths, hasObject, isAncestor, mergeBase, ownDirOf, shortstat, snapshot, startByLog, untrackedPaths } from './git-tree.mjs';

/** The run's verification folder, where every file this verb writes lives. */
export const VERIFICATION = 'verification';

/** A loop's record of the agents it sends, in the loop's own folder. */
export const IN_FLIGHT_FILE = 'in-flight.json';

/** The results of the full suite the implementation closes with. */
export const BUILD_SUITE_RESULTS = 'implementation/test-suite-results.md';

/** The run's own object folder, under VERIFICATION, for snapshots the repository's store refused. */
export const SNAPSHOT_OBJECTS = 'snapshot-objects';

/** One cycle's brief, by number. */
export const BRIEF_FILE = /^review-brief-([1-9]\d*)\.json$/;

/** The merged findings of one cycle, by number: what marks a cycle finished. */
export const MERGED_FILE = cycle => `findings-${cycle}.json`;

/** The test-suite runner's findings file, which carries the cycle's test result. */
export const TEST_FINDINGS = 'test-suite-findings.json';

/** The two kinds of re-check: the tests alone, or the reviews that own the fixed issues. */
export const RECHECK_KINDS = ['tests-only', 'reviews', 'fix'];

/** The reviews a `fix` re-check always sends: a fix of an unnumbered finding is checked against the spec and for what it can break. */
export const FIX_RECHECK_REVIEWERS = ['spec-conformance', 'code-risk'];

/** Changed lines in a fix's diff, generated and data files aside, past which a scoped re-check becomes a full cycle. */
export const FIX_RECHECK_LINES = 300;

/** The reviewers' contract, relative to the plugin root. */
const CONTRACT = 'skills/implementation-verifier/references/review-findings.md';

const TEST_RESULTS = `${VERIFICATION}/test-suite-results.md`;

/**
 * The run documents a reviewer's prompt draws on, by the key the brief names
 * each, relative to the run directory. Only those present are listed; the plan
 * is the one the run records (`plan-path.mjs`), this path where it records none.
 */
const DOCUMENTS = {
  spec: 'implementation/spec.md',
  plan: DEFAULT_PLAN,
  work_log: 'implementation/work-log.md',
  requirements: 'analysis/requirements.md',
  clarifications: 'analysis/clarifications.md',
  scope_clarifications: 'analysis/scope-clarifications.md',
  technical_clarifications: 'analysis/technical-clarifications.md',
  gap_analysis: 'analysis/gap-analysis.md',
  target_state: 'analysis/target-state-plan.md',
  rollback_plan: 'analysis/rollback-plan.md',
  design_context: 'analysis/design-context/INDEX.md',
  spec_audit: `${VERIFICATION}/spec-audit.md`,
};

/**
 * Build, or with `refresh` update, the brief of one cycle.
 */
export function reviewBrief({ state = null, taskPath = null, base = null, cycle = null, recheck = null, fixedIssues = [], fixScope = [], refresh = false, pluginRoot }) {
  const warnings = [];
  const run = runOf({ state, taskPath });
  if (!run.ok) return run;
  const { runDir, projectRoot } = run;
  let { doc } = run;
  const dir = path.join(runDir, VERIFICATION);
  const existing = briefCycles(dir);
  const last = existing.length ? existing[existing.length - 1] : null;

  if (refresh) {
    const number = cycle ?? last;
    const file = number === null ? null : path.join(dir, `review-brief-${number}.json`);
    const brief = file === null ? null : readJson(file);
    if (!isPlainObject(brief)) {
      return refuse('review-brief-no-brief',
        `there is no review brief${number === null ? '' : ` for cycle ${number}`} in ${dir} to refresh. Nothing was written. Build the cycle's brief first (the same call without --refresh)`);
    }
    // Whether this cycle may skip the suite was settled when its brief was built.
    const allowed = brief.tests?.status === 'skipped';
    brief.tests = testsOf(dir, number, warnings, { refreshing: true, onBuild: standsOnBuild(doc), passHolds: () => allowed });
    brief.checks = checksOf(dir, number);
    writeJson(file, brief);
    return { ok: true, file, cycle: number, errors: [], warnings };
  }

  const first = doc === null ? null : firstRunDir(doc, runDir);
  if (first !== null && !fs.existsSync(path.join(first, 'orchestrator-state.yml'))) {
    return refuse('review-brief-no-first-run',
      `the run this one checks again is no longer at ${first}, so what it left open cannot be read. Nothing was written. Put its folder back, or record the step failed with that reason`);
  }

  const found = findRepo(projectRoot);
  if (!found.ok && found.cause !== 'not-a-repository') {
    return refuse('review-brief-git-unavailable',
      `${found.error}, so whether ${projectRoot} is a git repository is unknown and no change can be measured. Nothing was written. If the host can run a command outside its sandbox, run this same call once more there, asking for its permission as usual. If that is refused or fails too, go on without a brief: the reviewers then find their scope themselves`);
  }
  if (!found.ok) {
    return refuse('review-brief-not-a-repository',
      `${projectRoot} is not inside a git repository, so there is no change to measure. Nothing was written. Run verification from the project's checkout`);
  }
  const { repo } = found;
  // An empty write fills in a base the freeze could not read, when git can say it now.
  if (isPlainObject(doc?.task?.base_unread) && writeState({ state, patch: {} }).ok) doc = runOf({ state, taskPath }).doc ?? doc;
  const recorded = isPlainObject(doc?.task?.base_commit) ? doc.task.base_commit : null;
  const filled = isPlainObject(recorded?.filled) || (Array.isArray(recorded?.previous) && recorded.previous.some(each => isPlainObject(each?.filled)));
  let baseFrom = filled ? BASE_FROM.filled : null;
  let baseSha;
  let dirty = new Set();
  if (base !== null) {
    baseSha = commitOf(repo, base);
    if (baseSha === null) {
      return refuse('review-brief-bad-base', `--base=${base} names no commit of ${repo.top}. Nothing was written. Give the commit the work started from`);
    }
    if (recorded?.sha === baseSha) dirty = dirtyOf(recorded);
    else baseFrom = null;
    if (doc !== null && recorded === null) {
      const chosen = comparisonsOf(repo, doc).found.find(each => each.sha === baseSha);
      if (chosen) baseFrom = chosen.partial ? BASE_FROM.chosePartly : BASE_FROM.chosen(chosen.label);
    }
  } else if (typeof recorded?.sha === 'string') {
    baseSha = commitOf(repo, recorded.sha);
    if (baseSha === null) {
      return refuse('review-brief-bad-base',
        `the run's base commit ${recorded.sha} is no longer in ${repo.top} (history was rewritten since the freeze). Nothing was written. Run the verb again with --base naming the commit the work started from`);
    }
    dirty = dirtyOf(recorded);
  } else if (doc === null) {
    return refuse('review-brief-no-base', 'a standalone brief has no base commit to measure from. Nothing was written. Run the verb again with --base=<commit the work started from>');
  } else {
    // The commit an earlier cycle was measured from stands, so nobody is asked twice.
    const earlier = last === null ? null : readJson(path.join(dir, `review-brief-${last}.json`));
    const held = typeof earlier?.base === 'string' ? commitOf(repo, earlier.base) : null;
    if (held !== null && isAncestor(repo, held, 'HEAD').ancestor === true) {
      baseSha = held;
      baseFrom = typeof earlier.base_from === 'string' ? earlier.base_from : null;
    } else {
      const { found: left, error } = comparisonsOf(repo, doc);
      if (left.length !== 1) return refuse('review-brief-no-base', noBaseText(doc, left, error));
      const [{ sha, label, partial }] = left;
      baseSha = sha;
      baseFrom = partial ? BASE_FROM.onlyPartly : BASE_FROM.only(label);
      warnings.push(`review-brief-base-worked-out: ${partial
        ? 'the run recorded no start commit and only the work that is not committed yet can be compared; anything this run already committed is not checked. Say so in the report, never that the whole run was checked, and ask nobody'
        : `the run recorded no start commit and only one comparison is possible (${label}), so it is used; say so in the report and ask nobody`}`);
    }
  }

  const number = cycle ?? nextCycle(dir, last);
  const previous = number > 1 ? readJson(path.join(dir, `review-brief-${number - 1}.json`)) : null;
  if (recheck !== null && !isPlainObject(previous)) {
    return refuse('review-brief-no-previous',
      `a re-check builds on the brief of cycle ${number - 1}, and ${dir} has none. Nothing was written. Build a full brief instead (drop --recheck and --fixed-issues), or name the right --cycle`);
  }

  // A base that differs from the previous cycle's means the run's start moved
  // (`move-base`): the fix diff and a re-check's issues are measured from the
  // old base, so the cycle is a full review and says where it came from.
  const movedFrom = isPlainObject(previous) && typeof previous.base === 'string' && previous.base !== baseSha ? previous.base : null;
  if (movedFrom !== null && recheck !== null) {
    warnings.push(`review-brief-base-moved: the run's base moved from ${movedFrom} to ${baseSha} since cycle ${number - 1}, so the re-check became a full review`);
    recheck = null;
  }

  fs.mkdirSync(dir, { recursive: true });
  let brief = {
    cycle: number,
    built_at: stamp(),
    mode: recheck === null ? 'full' : 'recheck',
    base: baseSha,
    ...(baseFrom === null ? {} : { base_from: baseFrom }),
    ...(movedFrom === null ? {} : { base_moved_from: movedFrom }),
    snapshot: null,
    previous_snapshot: isPlainObject(previous) && typeof previous.snapshot === 'string' ? previous.snapshot : null,
    contract: path.join(pluginRoot, CONTRACT),
    changed: null,
    diffstat: null,
    excluded: [`${ownDirOf(repo)}/**`],
    fix: null,
    recheck: null,
    documents: null,
    plan: null,
    tests: null,
    checks: null,
    profile: null,
  };

  let fixEntries = null;
  // Why the changed files could not be listed, for a second check to say, and for the checkpoint after any other.
  let unlisted = null;
  const taken = snapshot(repo, baseSha, { fallback: path.join(dir, SNAPSHOT_OBJECTS) });
  if (!taken.ok) {
    unlisted = taken.why ?? taken.error;
    warnings.push(`review-brief-snapshot: ${taken.error}; the brief is written without its diff parts (changed, diffstat, fix)`);
  } else {
    brief.snapshot = taken.tree;
    if (taken.warning) warnings.push(`review-brief-snapshot-objects: ${taken.warning}`);
    const objects = taken.objects ?? objectsOf(isPlainObject(previous) ? previous : null);
    if (objects !== null) brief = besideSnapshot(brief, objects);
    unlisted = diffParts(brief, repo, dirty, warnings, objects);
    if (movedFrom === null) fixEntries = fixParts(brief, repo, number, previous, warnings, objects);
  }
  if (unlisted !== null) brief.unlisted = plainReason(unlisted, [repo.top, projectRoot], mainOf(repo.top));
  if (recheck !== null) {
    brief.recheck = recheckOf(dir, number, recheck, fixedIssues, warnings, fixScope);
    const widened = Array.isArray(brief.recheck.scope) ? widenedOf(brief.recheck, brief.fix, fixEntries, repo) : null;
    if (widened !== null) {
      warnings.push(`review-brief-recheck-widened: ${widened.why}, so the ${recheck} re-check became a full review`);
      delete widened.why;
      brief = afterRecheck({ ...brief, mode: 'full', recheck: null }, { kind: recheck, ...widened });
      recheck = null;
    }
  }
  const earlier = beforeCheck(doc);
  if (earlier.length > 0) brief.earlier_points = earlier;
  // A second check is judged by the documents of the run it checks again.
  if (first !== null) brief = besideFirst(brief, measured({ repo, doc, runDir, changed: brief.changed, unlisted, snapshot: brief.snapshot, objects: brief.snapshot_objects ?? null, definitionOf }));
  const [heldIn, heldState] = first === null ? [runDir, state] : [first, path.join(first, 'orchestrator-state.yml')];
  const planned = planPathOf(first === null ? doc : runOf({ state: heldState, taskPath: null }).doc ?? null);
  const from = file => (first === null ? file : path.relative(runDir, path.join(first, file)).split(path.sep).join('/'));
  brief.documents = Object.fromEntries(Object.entries(documentsOf(heldIn, heldState, planned)).map(([key, file]) => [key, from(file)]));
  brief.plan = planOf(heldIn, planned, warnings, { standalone: doc === null });
  if (brief.plan !== null) brief.plan.path = from(brief.plan.path);
  brief.tests = testsOf(dir, number, warnings, {
    refreshing: false,
    onBuild: standsOnBuild(doc),
    passHolds: () => recheck !== 'tests-only' && samePass(repo, runDir, brief),
  });
  brief.checks = checksOf(dir, number);
  brief.profile = profileOf(doc, projectRoot, warnings);

  const file = path.join(dir, `review-brief-${number}.json`);
  writeJson(file, brief);
  return { ok: true, file, cycle: number, errors: [], warnings };
}

/**
 * Why git listed no files, for a person: git's own words without its command
 * and exit code. A path under one of `roots` is shortened, with either slash,
 * as git prints `/` on Windows too, and so is one in the git folder of the
 * checkout a linked worktree belongs to (`mainOf`).
 */
export function plainReason(error, roots = [], main = null) {
  const said = [...roots.map(root => [root, 'the project folder']), [main, 'the main checkout']]
    .filter(([root]) => typeof root === 'string').sort(([a], [b]) => b.length - a.length)
    .reduce((text, [root, name]) => withoutRoot(text, root, name), oneLine(error));
  if (/ did not finish within \d+ ms$/.test(said)) return 'git did not answer in time';
  if (/\bENOBUFS\b/.test(said)) return 'the list of changes is too large to read';
  if (/^git could not be started\b|^git \S+ could not run\b/.test(said)) return 'git could not be started';
  const words = said.replace(/^git \S+ exited \S+?(?:: |$)/, '').replace(/^(?:fatal|error):\s*/, '').replace(/[.\s]+$/, '');
  return clipWords(words, REASON_CHARS) || 'git gave no reason';
}

/** `text` with the folder `root` taken off the paths in it, and `name` where the folder stands alone, quoted or not. */
function withoutRoot(text, root, name) {
  const bare = root.replace(/[\\/]+$/, '');
  if (bare === '' || /^[a-z]:$/i.test(bare)) return text;
  const spelled = bare.split(/[\\/]+/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\\\/]+');
  const flags = /^[a-z]:/i.test(bare) ? 'giu' : 'gu';
  const before = '(?<![\\p{L}\\p{N}_./\\\\-])';
  return text.replace(new RegExp(`${before}${spelled}[\\\\/]+(?=[^\\s'"])`, flags), '')
    .replace(new RegExp(`(['"])${spelled}[\\\\/]*\\1`, flags), name)
    .replace(new RegExp(`${before}${spelled}[\\\\/]*(?![\\p{L}\\p{N}_\\\\/-]|\\.[\\p{L}\\p{N}])`, flags), name);
}

/** The checkout the linked worktree at `top` belongs to, by its `.git` file; null for any other. */
function mainOf(top) {
  try {
    return /^gitdir: (.+?)[\\/]\.git[\\/]worktrees[\\/]/.exec(fs.readFileSync(path.join(top, '.git'), 'utf8'))?.[1] ?? null;
  } catch {
    // `.git` is a folder: no linked worktree.
    return null;
  }
}

/** The longest reason a line for a person carries. */
const REASON_CHARS = 160;

/** What a brief says of a base the freeze did not record (`base_from`), for the report to repeat. */
const BASE_FROM = {
  filled: "The start commit was filled in after the start, from the repository's own log. Files that were already changed when the run started are not told apart.",
  only: label => `The run did not record its start commit. Only one comparison was possible: ${label}.`,
  onlyPartly: 'The run did not record its start commit. Only the work that is not committed yet could be compared; anything this run already committed was not checked.',
  chosen: label => `The run did not record its start commit. You chose what to compare with: ${label}.`,
  chosePartly: 'The run did not record its start commit. You chose to compare only the work that is not committed yet; anything this run already committed was not checked.',
};

/**
 * What a run with no recorded base can still be compared with, as `{found:
 * [{sha, label, files, brings, partial?}], error?}`, widest history first:
 * where HEAD stood at the start by its own log, the commit the default branch
 * and HEAD share, and HEAD. Two that show the same difference are one, and one that shows no
 * changed file is none. `partial` marks HEAD where the log does not show the
 * run started on it: what the run committed is not in that comparison.
 */
function comparisonsOf(repo, doc) {
  const head = commitOf(repo, 'HEAD');
  if (head === null) return { found: [], error: 'the repository has no commit yet' };
  const at = doc.task?.base_unread?.at;
  const start = typeof at === 'string' ? startByLog(repo, at).sha : null;
  const branch = defaultBranch(repo);
  const shared = branch === null ? null : mergeBase(repo, branch.sha, head);
  const asked = [
    ...(start !== null && isAncestor(repo, start, head).ancestor === true
      ? [{ sha: start, label: 'Everything since the run started', brings: 'Includes what a merge or an update brought in since.' }] : []),
    ...(shared !== null && shared !== head
      ? [{ sha: shared, label: `Everything that is not in ${branch.name} yet`, brings: 'Includes work done on this branch before the run.' }] : []),
    ...(start === head ? [] : [{ sha: head, label: 'Only what is not committed yet', brings: 'Leaves out everything already committed.', partial: true }]),
  ];
  // The counts need the working tree as a tree; its objects go to a folder of their own where the repository takes none.
  const folder = path.join(os.tmpdir(), `maister-compare-${randomUUID()}`);
  try {
    const taken = snapshot(repo, head, { fallback: folder });
    if (!taken.ok) return { found: [], error: taken.error };
    const found = [];
    for (const each of asked) {
      const changed = changedBetween(repo, each.sha, taken.tree, taken.objects ?? null);
      if (!changed.ok) return { found: [], error: changed.error };
      const same = found.some(({ sha }) => {
        const between = changedBetween(repo, sha, each.sha);
        return between.ok && between.changed.length === 0;
      });
      if (changed.changed.length > 0 && !same) found.push({ ...each, files: changed.changed.length });
    }
    return { found };
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

/** The refusal of a run with no base: the comparisons to ask about, each with its flag, and the findings list that asks; or that there is none. */
function noBaseText(doc, left, error) {
  const opens = 'this run has no base commit to measure from. Nothing was written. ';
  if (left.length === 0) {
    return `${opens}No comparison is left to offer${error === undefined ? ': none shows a changed file' : ` (${error})`}. Ask nobody. If you know the commit the work started from, run the verb again with --base=<commit>; otherwise run the cycle without a brief and say so in the report`;
  }
  const findings = [{
    id: 'start-commit',
    severity: 'warning',
    title: isPlainObject(doc.task?.base_unread) ? 'git could not be read when this run started, so where its changes begin is not certain'
      : 'This run did not record where its changes begin',
    evidence: 'The check compares the project as it is now with an earlier state and looks only at the difference. Each choice sets that earlier state.',
    options: left.map(({ label, files, brings }) => ({ label, description: `${files} ${files === 1 ? 'file' : 'files'}. ${brings}` })),
    recommended: null,
  }];
  return [
    `${opens}Ask what to compare with: write the findings list below as it stands to your findings file and end with a decision of kind findings. Once it is answered, run the verb again with the --base of the label chosen`,
    ...left.map(({ sha, label }) => `base "${label}": --base=${sha}`),
    `findings: ${JSON.stringify({ findings })}`,
  ].join('\n');
}

/** The run directory, its state (null standalone) and the project root. */
function runOf({ state, taskPath }) {
  if (state !== null) {
    let doc;
    try {
      doc = parse(fs.readFileSync(state, 'utf8'));
    } catch (err) {
      return refuse('review-brief-state-unreadable',
        `${state} cannot be read as a state document: ${err.message}. Nothing was written. Point --state at the run's orchestrator-state.yml`);
    }
    const runDir = path.dirname(path.resolve(state));
    return { ok: true, runDir, doc, projectRoot: projectRootOf(runDir) };
  }
  const runDir = path.resolve(taskPath);
  let isDir = false;
  try {
    isDir = fs.statSync(runDir).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) {
    return refuse('review-brief-task-unreadable', `--task-path=${taskPath} is not a directory. Nothing was written. Point it at the task directory under review`);
  }
  return { ok: true, runDir, doc: null, projectRoot: projectRootOfTask(runDir) };
}

/** A task directory's project root: the run rule's (`runPlace`) when it sits under `.maister/`, else the working directory. */
export function projectRootOfTask(runDir) {
  const place = runPlace(runDir);
  return place.shape === null ? process.cwd() : place.root;
}

/** The cycle numbers that have a brief, ascending. */
export function briefCycles(dir) {
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names.map(name => BRIEF_FILE.exec(name)).filter(Boolean).map(match => Number(match[1])).sort((a, b) => a - b);
}

/** The cycle a call without `--cycle` builds: the last one again when it was never merged. */
function nextCycle(dir, last) {
  if (last === null) return 1;
  return fs.existsSync(path.join(dir, MERGED_FILE(last))) ? last + 1 : last;
}

function dirtyOf(recorded) {
  return new Set(Array.isArray(recorded.dirty) ? recorded.dirty.map(String) : []);
}

/**
 * The folder a brief's snapshots were written to, when it names one that is
 * still there; null otherwise. A later cycle reads the earlier cycle's tree
 * through it.
 */
export function objectsOf(brief) {
  const folder = brief?.snapshot_objects;
  return typeof folder === 'string' && folder !== '' && fs.existsSync(folder) ? folder : null;
}

/** The brief with `snapshot_objects` set to `objects`, right after `snapshot`. */
function besideSnapshot(brief, objects) {
  return Object.fromEntries(Object.entries(brief).flatMap(entry => (entry[0] === 'snapshot' ? [entry, ['snapshot_objects', objects]] : [entry])));
}

/** `changed` and `diffstat`: base to snapshot. Returns why the changed files could not be listed, or null. */
function diffParts(brief, repo, dirty, warnings, objects) {
  const changed = changedBetween(repo, brief.base, brief.snapshot, objects);
  if (!changed.ok) {
    warnings.push(`review-brief-changed: ${changed.error}; the brief lists no changed files`);
  } else {
    const untracked = untrackedPaths(repo);
    if (!untracked.ok) warnings.push(`review-brief-untracked: ${untracked.error}; untracked files are listed but not marked`);
    const generated = generatedPaths(repo, changed.changed.map(entry => entry.path));
    if (!generated.ok) warnings.push(`review-brief-generated: ${generated.error}; generated files are marked by name alone`);
    brief.changed = changed.changed.map(entry => ({
      ...entry,
      ...(untracked.ok && untracked.paths.has(entry.path) ? { untracked: true } : {}),
      ...(dirty.has(entry.path) ? { dirty_at_freeze: true } : {}),
      ...marksOf(entry, generated.ok && generated.paths.has(entry.path)),
    }));
  }
  const stat = shortstat(repo, brief.base, brief.snapshot, objects);
  if (stat.ok) brief.diffstat = stat.text;
  else warnings.push(`review-brief-diffstat: ${stat.error}`);
  return changed.ok ? null : changed.why ?? changed.error;
}

/** `fix`: the previous cycle's snapshot to this one, from cycle 2 on; the merge works out its hunks. */
function fixParts(brief, repo, number, previous, warnings, objects) {
  if (number < 2) return null;
  if (!isPlainObject(previous)) {
    warnings.push(`review-brief-fix-diff: there is no brief for cycle ${number - 1}, so nothing tells what changed since it`);
    return null;
  }
  const from = brief.previous_snapshot;
  if (from === null || !hasObject(repo, from, objects)) {
    warnings.push(`review-brief-fix-diff: cycle ${number - 1}'s snapshot ${from === null ? 'was never taken' : `${from} is no longer in the repository`}, so nothing tells what changed since it`);
    return null;
  }
  const fixed = changedBetween(repo, from, brief.snapshot, objects);
  if (!fixed.ok) {
    warnings.push(`review-brief-fix-diff: ${fixed.error}`);
    return null;
  }
  brief.fix = { from, to: brief.snapshot, files: fixed.changed.map(entry => entry.path) };
  return fixed.changed;
}

/**
 * Why a scoped re-check must be a full cycle, or null when it may stay
 * narrow: `{reason, files, lines, why}`, the reason `no_fix_diff`,
 * `outside_scope` (the fix changed a file the scope does not hold; a scope
 * entry ending in `/` holds its folder) or `large` (its changed lines, generated
 * and data files aside, pass `FIX_RECHECK_LINES`).
 */
function widenedOf(recheck, fix, entries, repo) {
  if (fix === null || !Array.isArray(entries)) {
    return { reason: 'no_fix_diff', files: [], lines: null, why: 'the fix diff since the previous cycle could not be measured' };
  }
  const held = file => recheck.scope.some(entry => (entry.endsWith('/') ? file.startsWith(entry) : file === entry));
  const outside = entries.map(entry => entry.path).filter(file => !held(file));
  const generated = generatedPaths(repo, entries.map(entry => entry.path));
  const counted = entries.filter(entry => {
    const marks = marksOf(entry, generated.ok && generated.paths.has(entry.path));
    return !marks.generated && !marks.data;
  });
  const lines = counted.reduce((sum, entry) => sum + (entry.added ?? 0) + (entry.removed ?? 0), 0);
  if (outside.length) {
    return { reason: 'outside_scope', files: outside, lines, why: `the fix changed ${outside.join(', ')}, outside the files its findings named` };
  }
  if (lines > FIX_RECHECK_LINES) {
    return { reason: 'large', files: counted.map(entry => entry.path), lines, why: `the fix changed ${lines} lines, past the ${FIX_RECHECK_LINES} a re-check covers` };
  }
  return null;
}

/**
 * The brief of a second check: `second_check` right after `changed`, which
 * lists the files to read and no other, its `diffstat` counted from them.
 */
function besideFirst(brief, { changed, second_check: second }) {
  const sum = key => changed.reduce((total, entry) => total + (entry[key] ?? 0), 0);
  const stat = changed === null ? brief.diffstat : `${changed.length} ${changed.length === 1 ? 'file' : 'files'} to read, ${sum('added')} lines added, ${sum('removed')} removed`;
  return Object.fromEntries(Object.entries({ ...brief, changed, diffstat: stat })
    .flatMap(entry => (entry[0] === 'changed' ? [entry, ['second_check', second]] : [entry])));
}

/** The brief with `recheck_widened` set right after `recheck`. */
function afterRecheck(brief, widened) {
  return Object.fromEntries(Object.entries(brief).flatMap(entry => (entry[0] === 'recheck' ? [entry, ['recheck_widened', widened]] : [entry])));
}

// ---------------------------------------------------------------------------
// generated and data
// ---------------------------------------------------------------------------

/** Files a tool writes, by name. */
const GENERATED_NAMES = new Set([
  'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'Cargo.lock', 'poetry.lock',
  'Pipfile.lock', 'uv.lock', 'Gemfile.lock', 'composer.lock', 'go.sum', 'mix.lock', 'pubspec.lock', 'packages.lock.json',
  'flake.lock', 'Podfile.lock',
]);
const GENERATED_SUFFIX = /\.(?:min\.(?:js|css)|map)$/i;
/** Folders that hold recorded data rather than code. */
const DATA_DIRS = new Set(['fixtures', 'fixture', 'testdata', '__snapshots__', 'cassettes']);
/** Extensions that are data whatever their size. */
const DATA_EXT = new Set(['csv', 'tsv', 'jsonl', 'ndjson', 'parquet', 'sqlite', 'sqlite3', 'db', 'snap']);
/**
 * Extensions a large file of may be data. Only these meet the line threshold:
 * a large file of source code or of markup the project builds stays unmarked,
 * so a reviewer never skips real code for its size.
 */
const BULK_EXT = new Set(['json', 'yaml', 'yml', 'xml', 'txt', 'log', ...DATA_EXT]);
/** Changed lines past which a file of a bulk extension reads as data. */
export const DATA_LINES = 5000;

/**
 * `generated` — a lock file or minified output by name, or a path the
 * repository marks `linguist-generated`; else `data` — under a fixtures,
 * testdata or snapshots folder, of a data extension, or of a bulk extension
 * past `DATA_LINES` changed lines.
 */
function marksOf(entry, attributed) {
  const segments = entry.path.split('/');
  const name = segments.pop();
  if (attributed || GENERATED_NAMES.has(name) || GENERATED_SUFFIX.test(name)) return { generated: true };
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';
  if (segments.some(segment => DATA_DIRS.has(segment)) || DATA_EXT.has(ext)) return { data: true };
  const lines = (entry.added ?? 0) + (entry.removed ?? 0);
  return BULK_EXT.has(ext) && lines > DATA_LINES ? { data: true } : {};
}

/**
 * `recheck`: the issues being re-checked, from the previous cycle's merged
 * findings, and who owns each; a `fix` re-check also sends every
 * `FIX_RECHECK_REVIEWERS` review, and a scoped one carries `scope`.
 */
function recheckOf(dir, number, kind, ids, warnings, fixScope = []) {
  const previous = readJson(path.join(dir, MERGED_FILE(number - 1))) ?? readJson(path.join(dir, 'findings.json'));
  const known = new Map();
  if (isPlainObject(previous) && Array.isArray(previous.findings)) {
    for (const finding of previous.findings) if (isPlainObject(finding)) known.set(finding.id, finding);
  } else {
    warnings.push(`review-brief-recheck: no merged findings from cycle ${number - 1}, so the issues are listed by id alone`);
  }
  const issues = [];
  const byReviewer = {};
  if (kind === 'fix') for (const reviewer of FIX_RECHECK_REVIEWERS) byReviewer[reviewer] = [];
  for (const id of ids) {
    const finding = known.get(id);
    if (finding === undefined) {
      if (known.size) warnings.push(`review-brief-recheck: issue ${id} is not among cycle ${number - 1}'s findings`);
      issues.push({ id });
      continue;
    }
    const sources = Array.isArray(finding.sources) ? finding.sources.map(source => source?.reviewer).filter(Boolean) : [];
    issues.push({ id, severity: finding.severity, title: finding.title, location: finding.location ?? null, sources });
    for (const reviewer of new Set(sources)) (byReviewer[reviewer] ||= []).push(id);
  }
  if (kind !== 'fix' && !fixScope.length) return { kind, issues, by_reviewer: byReviewer };
  const named = issues.map(issue => issue.location?.path).filter(file => typeof file === 'string' && file !== '');
  const scope = [...new Set([...fixScope.map(file => file.replace(/^\.\//, '')), ...named])];
  return { kind, issues, by_reviewer: byReviewer, scope };
}

/** `documents`: the run's documents that exist, by path, and in a run the state holding its decisions. */
function documentsOf(runDir, state, plan) {
  const found = {};
  for (const [key, file] of Object.entries({ ...DOCUMENTS, plan })) if (fs.existsSync(path.join(runDir, file))) found[key] = file;
  if (state !== null) found.state = path.basename(state);
  return found;
}

/**
 * `plan`: how many task groups, and how many have every step settled. A
 * standalone brief has no run to miss the plan, so its absence is not warned.
 */
function planOf(runDir, plan, warnings, { standalone }) {
  const text = readText(path.join(runDir, plan));
  if (text === null) {
    if (!standalone) warnings.push(`review-brief-plan: ${plan} is not in the run, so the brief carries no group counts`);
    return null;
  }
  const { groups } = readPlan(text);
  return { path: plan, groups: groups.size, done: [...groups.values()].filter(Boolean).length };
}

/**
 * `tests`: the cycle's result once the test-suite runner has written it —
 * with `scope`, the rule's file and text, on a run the project's rule
 * scoped, or `search`, why there was nothing to run and where it looked, in a
 * project with no test command, or `command_by_runner`, that the project
 * names no test command and the runner chose the one it ran — else skipped when `passHolds` says the
 * implementation's full pass still counts (`samePass`; a tests-only re-check
 * always runs the suite), else pending. The runner's own
 * result comes first: a skip stands only for a full run, so a runner that ran
 * the rule's scope in its place reports that, never a skip.
 */
function testsOf(dir, number, warnings, { refreshing, onBuild, passHolds }) {
  const files = { results: TEST_RESULTS, findings: `${VERIFICATION}/${TEST_FINDINGS}` };
  const found = readJson(path.join(dir, TEST_FINDINGS));
  if (isPlainObject(found) && found.cycle === number && isPlainObject(found.tests)) {
    const { status: said = null, passed = null, failed = null, errors = null, skipped = null, command = null, failed_on_base: onBase, scope, search } = found.tests;
    // A skip on the build's pass counts only where the brief allowed it. Without
    // the option the skip stands on the workflow's own proof, not judged here.
    const status = said === 'skipped' && onBuild && !passHolds() ? 'not_run' : said;
    if (status !== said) warnings.push(`review-brief-tests: ${VERIFICATION}/${TEST_FINDINGS} reports the suite skipped in cycle ${number}, whose brief asked for a run; it counts as not run`);
    const failedOnBase = Number.isInteger(onBase) && onBase >= 0 ? { failed_on_base: onBase } : {};
    const scoped = isSuiteRule(scope) ? { scope: { file: scope.file, rule: scope.rule } } : {};
    const searched = isSuiteSearch(search) ? { search: { reason: search.reason, looked_in: search.looked_in } } : {};
    const chosen = isRunnersCommand(found.tests) ? { command_by_runner: true } : {};
    return { status, passed, failed, errors, skipped, command, ...chosen, ...failedOnBase, ...scoped, ...searched, ...files };
  }
  if (onBuild && passHolds()) {
    return { status: 'skipped', reason: 'the full suite passed during implementation' };
  }
  if (refreshing) warnings.push(`review-brief-tests: ${VERIFICATION}/${TEST_FINDINGS} holds no test result for cycle ${number}`);
  return { status: 'pending', ...files };
}

/** Whether the run asks its check to leave the suite out on the build's own full pass. */
export function standsOnBuild(doc) {
  return doc?.orchestrator?.options?.skip_test_suite === true;
}

/**
 * Whether the files are the ones the implementation's suite ran on: the tree
 * its record holds (`in-flight`, taken just before the suite was sent) against
 * the brief's own. Unknown counts as changed, so the suite runs: no results
 * file, a record with no tree, or a snapshot that failed. Neither tree shows
 * an ignored file, a change inside a submodule, or a line ending git
 * normalises.
 */
function samePass(repo, runDir, brief) {
  const agents = readJson(path.join(runDir, 'implementation', IN_FLIGHT_FILE))?.agents;
  const tree = Object.values(isPlainObject(agents) ? agents : {}).find(each => each?.output === BUILD_SUITE_RESULTS)?.tree;
  if (typeof tree !== 'string' || brief.snapshot === null || !fs.existsSync(path.join(runDir, BUILD_SUITE_RESULTS))) return false;
  if (tree === brief.snapshot) return true;
  // Taken from another start commit, two trees may differ in the run's own folder alone.
  const folder = path.join(runDir, VERIFICATION, SNAPSHOT_OBJECTS);
  const between = changedBetween(repo, tree, brief.snapshot, fs.existsSync(folder) ? folder : null);
  return between.ok && between.changed.length === 0;
}

/** The statuses a check may report. */
const CHECK_STATUSES = ['passed', 'failed'];

/**
 * `checks`: the project's other checks the test-suite runner ran beside the
 * suite — lint, format, typecheck, build — as it wrote them for this cycle.
 * The suite itself may be skipped while these still run, so they are read on
 * their own. An entry without a name or a known status is left out; no
 * checks written for the cycle is `null`, never an empty pass. A failed
 * check keeps `fails_on_base` when the runner set it to a boolean: `true`
 * when the base fails the same way, so the failure is not the change's.
 */
function checksOf(dir, number) {
  const found = readJson(path.join(dir, TEST_FINDINGS));
  if (!isPlainObject(found) || found.cycle !== number || !Array.isArray(found.checks)) return null;
  return found.checks
    .filter(check => isPlainObject(check) && typeof check.name === 'string' && check.name !== '' && CHECK_STATUSES.includes(check.status))
    .map(({ name, command = null, status, fails_on_base: onBase }) => ({
      name,
      command: typeof command === 'string' ? command : null,
      status,
      ...(status === 'failed' && typeof onBase === 'boolean' ? { fails_on_base: onBase } : {}),
    }));
}

/**
 * `profile`: in a run, the copy the freeze recorded and nothing else, so every
 * cycle of the run reads the same profile; standalone, the project's
 * `config.yml`, a bad value a warning and the field left out. No fields is
 * `{source: none}`.
 */
function profileOf(doc, projectRoot, warnings) {
  if (doc !== null) {
    const frozen = doc.orchestrator?.options?.project;
    return isPlainObject(frozen) && Object.keys(frozen).length ? { ...frozen, source: 'config' } : { source: 'none' };
  }
  const read = projectProfile(projectRoot);
  for (const warning of read.warnings) warnings.push(`review-brief-profile: ${warning.replace(/^project-profile: /, '')}`);
  return read.profile === null ? { source: 'none' } : { ...read.profile, source: 'config' };
}

// ---------------------------------------------------------------------------
// files
// ---------------------------------------------------------------------------

export function readJson(file) {
  const text = readText(file);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** Write through a temp twin and a rename, so a reader never sees half a file. */
export function writeText(file, text) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

export function writeJson(file, value) {
  writeText(file, `${JSON.stringify(value, null, 2)}\n`);
}

function refuse(code, message) {
  return { ok: false, errors: [{ code, message: `${code}: ${message}` }], warnings: [] };
}
