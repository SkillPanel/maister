/**
 * The `findings-merge` verb: one cycle's reviewer findings merged into the
 * run's one numbered list, in code.
 *
 * Why this module exists. Each reviewer writes its findings in one schema
 * (`verification/<reviewer>-findings.json`; the shape is the reviewers'
 * contract, `implementation-verifier/references/review-findings.md`). The
 * verifier used to merge their reports by reading them: the same defect came
 * back twice under two severities, and the numbers the fix loop and the user
 * speak in were kept stable by instruction alone. Here duplicates fold, ids
 * stay put across cycles, and a re-check's new findings are held to the fixes.
 *
 * The contract. `--state` (or `--task-path` standalone) names the run;
 * `--cycle` the cycle, by default the last one with a brief. The inputs are
 * every `*-findings.json` of the run's `verification/` whose `cycle` is this
 * one — `verification-findings.json`, a findings list of another kind, is
 * never one — the previous cycle's merged list (`findings-<N-1>.json`), and
 * this cycle's brief (`review-brief-<N>.json`) for its re-check and its fix:
 * the brief names the fix's two snapshots and its files, and the merge reads
 * the hunks between them from git itself (`fixOf`). Where git cannot answer —
 * no repository, or a snapshot no longer in it — the fix is matched by its
 * files alone, with one warning.
 * The output is `findings-<N>.json`, copied to `findings.json`, and on stdout
 * the counts and the `issues_found` projection. A run named by `--state` also
 * has that projection recorded as its `verification_context.issues_found`,
 * through the state writer, so the dashboard's verification card never waits
 * on the caller to copy it, and beside it `verification_context.suite_run`,
 * whether the cycle's full test suite ran (`suiteRunOf`), with
 * `suite_rule`, the project's rule a scoped run followed (`suiteRuleOf`), and
 * `suite_search`, why a project has no tests to run (`suiteSearchOf`); a standalone
 * `--task-path` merge has no state and writes none. A write the writer refuses, or one that throws, is a
 * `findings-merge-state-unwritten` warning and the merge stays ok: its files
 * are written, and the caller's cycle record write can still carry the list.
 * Running a cycle's merge again gives the same result, because it reads the
 * cycle before, never its own output.
 *
 * The rules:
 *
 *   duplicates    findings of two reviewers in one cycle fold when their kind,
 *                 their place and their words say they are one fault
 *                 (`same-fault.mjs`); where that is not sure, both stay. The
 *                 fold takes the highest severity and marks
 *                 `severity_disagreement` when the reviewers graded it
 *                 differently; it is fixable only when every reviewer says
 *                 so, risky when any does, and operational when any files it
 *                 so. Its evidence keeps each reviewer's title, grade, place
 *                 and fix.
 *   ids           a finding that reports one of the previous cycle's again
 *                 (`reportedBefore`) keeps its id, one to one; any other takes
 *                 the next unused number, and the one before it stays. When a
 *                 person accepted the risk of one of the same kind at the same
 *                 place that nobody reported again, the new one's evidence
 *                 says so.
 *   not reported  a previous finding a reviewer did not report again in a
 *                 full review stays open, marked `not_reported`: reviewers are
 *                 not deterministic, so silence is not a fix. It is resolved
 *                 only when a fix diff since its last cycle touches its
 *                 location, or a re-check answers it resolved. The test suite
 *                 is the one exception: a failure it no longer reports, in a
 *                 cycle where it ran, is resolved.
 *   outside       a finding its reviewer marks `outside_change` — a defect in
 *                 code the change did not touch, which the change exposes —
 *                 counts only when it is critical; any other goes to
 *                 `out_of_scope`, reported and never counted.
 *   on the base   a finding marked `fails_on_base` — a failing check or test
 *                 the base fails the same way — goes to `out_of_scope` at any
 *                 severity: it is listed, never counted and never fixed. The
 *                 mark holds only with evidence quoting the base; without it
 *                 the finding counts as the change's, with a warning.
 *   failures      the brief's `tests` and `checks` split into the failures
 *                 the change introduced and those the base has too
 *                 (`failuresOf`), which the verdict reads. A failure whose
 *                 base status nobody established is the change's, and a
 *                 check marked `fails_on_base` is the base's only when the
 *                 test suite's finding for it was set aside on that ground.
 *   re-check      a reviewer's answer per issue resolves it or keeps it open;
 *                 its new findings count only inside the fix diff, and the
 *                 rest go to `out_of_scope`, reported and never counted. The
 *                 test suite is never held to the diff: a failing test counts
 *                 in the cycle it fails, wherever it sits, unless the base
 *                 fails it the same way, and the same failure keeps its id. A
 *                 new finding never takes the id of an issue re-checked in
 *                 the same cycle: those were answered apart. In a
 *                 tests-only re-check, an issue nobody answered is resolved by
 *                 a passing suite, or one whose every failure the base has
 *                 too; under a re-check of the reviews it stays
 *                 open, with a note saying its reviewer did not answer.
 *
 *   carried       the reviewers' operational findings no other route hands
 *                 to the gate — open at info, or set aside as outside the
 *                 change or the fix diff — are listed as `carried_risks`
 *                 (`carriedRisks`), which the verification step records as
 *                 open risks, so its checkpoint never reads "no open risks"
 *                 over a reviewer's open concern.
 *
 * A file or a finding it cannot use is a warning and is skipped; a severity
 * outside `critical|warning|info` is mapped (`high` → warning, `blocker` →
 * critical …) with a warning. The refusals: `findings-merge-no-cycle`, no
 * brief and no findings file names a cycle, so there is nothing to merge;
 * `findings-merge-requirements-invalid`, the spec conformance reviewer's
 * `requirements` list breaks its shape (`requirementsOf`);
 * `findings-merge-state-unreadable` and `findings-merge-task-unreadable` say
 * the run is not where the caller thinks. Nothing is written on a refusal.
 *
 * requirements  the spec conformance reviewer's full review lists one
 *                 verdict per requirement and done-when line; the merge maps
 *                 each open one's finding label to the run's issue number,
 *                 writes the list as `requirement_results` beside the
 *                 findings and records it on the verification step's summary
 *                 through the state writer. An entry sent with no `group`
 *                 takes the heading its requirement sits under in the
 *                 specification (`groupsOf`). A cycle without that list carries
 *                 the previous one forward, an open entry turning met once its
 *                 finding is resolved.
 *
 * Returns `{ok, file, cycle, mode, counts, failures, issues_found, requirement_results, errors, warnings}`
 * and leaves printing to `workflow.mjs`. `node:` builtins and engine libs
 * only, Node >= 20.
 */

import fs from 'node:fs';
import path from 'node:path';

import { isPlainObject, parse } from './state-read.mjs';
import { assertRequirementResults, isSuiteRule, isSuiteSearch, projectRootOf, warningsOf, writeState } from './state.mjs';
import { findRepo, parseHunks, patch } from './git-tree.mjs';
import { readMarkdown } from './markdown.mjs';
import { attemptNumber } from './items.mjs';
import { acceptance } from './open-points.mjs';
import { MERGE_SAYS, clusterOf, rangeOf, reportedBefore, sameSpot, toldBy } from './same-fault.mjs';
import { answered, firstRunDir } from './second-check.mjs';
import { MERGED_FILE, VERIFICATION, briefCycles, objectsOf, projectRootOfTask, readJson, standsOnBuild, writeJson } from './review-brief.mjs';

/** The one severity scale, most severe first. */
export const SEVERITIES = ['critical', 'warning', 'info'];

/** The other vocabularies the reviewers' reports use, mapped onto the scale. */
const SEVERITY_ALIASES = {
  blocker: 'critical', error: 'critical',
  high: 'warning', medium: 'warning', concern: 'warning', major: 'warning',
  low: 'info', minor: 'info', 'nice-to-have': 'info',
};

/** Each reviewer's file stem, and the `source` today's `issues_found` names it by. */
export const SOURCES = {
  spec: 'spec_conformance',
  'code-risk': 'code_risk',
  simplicity: 'simplicity',
  'test-suite': 'test_suite',
  artifacts: 'artifacts',
};

/** The reviewer file name: `<stem>-findings.json`. */
const REVIEWER_FILE = /^([a-z0-9]+(?:-[a-z0-9]+)*)-findings\.json$/;

/**
 * The stems of the finding-brief lists that sit in the same folder: findings
 * files of another schema, each a node's questions rather than a reviewer's
 * findings — the verifier's, the spec audit's and migration's issue
 * resolution. They are skipped without a word.
 */
const NOT_REVIEWERS = new Set(['verification', 'spec-audit', 'issue-resolution']);

const TEST_SUITE = 'test-suite';

/** The run's specification, from the task directory. */
const SPECIFICATION = 'implementation/spec.md';

/** The spec conformance reviewer's stem, whose file carries the requirement verdicts. */
const SPEC = 'spec';

/** The reason a finding the base fails the same way is set aside under. */
const ON_BASE = 'fails on the base too';

/** The reason a re-check's new finding outside the fix diff is set aside under. */
const OUTSIDE_FIX = 'outside the fix diff';

export function findingsMerge({ state = null, taskPath = null, cycle = null }) {
  const warnings = [];
  const run = runDirOf({ state, taskPath });
  if (!run.ok) return run;
  const dir = path.join(run.runDir, VERIFICATION);
  const reviewerFiles = readReviewerFiles(dir, warnings);
  const briefs = briefCycles(dir);
  const number = cycle ?? (briefs.length ? briefs[briefs.length - 1] : maxCycle(reviewerFiles));
  if (number === null) {
    return refuse('findings-merge-no-cycle',
      `${dir} holds no review brief and no reviewer findings file, so there is no cycle to merge. Nothing was written. Build the cycle's brief and run the reviews first`);
  }
  const brief = readJson(path.join(dir, `review-brief-${number}.json`));
  const previous = readJson(path.join(dir, MERGED_FILE(number - 1)));
  const prior = isPlainObject(previous) && Array.isArray(previous.findings) ? previous.findings.filter(isPlainObject).map(clone) : [];
  const thisCycle = reviewerFiles.filter(file => file.doc.cycle === number);
  const fixes = fixReader(run, dir, warnings);
  const fix = fixes(number);
  const recheck = isPlainObject(brief?.recheck) ? brief.recheck : null;
  const mode = brief?.mode === 'recheck' ? 'recheck' : 'full';

  // The cycle's own findings: every full review's, and every re-check's new ones inside the fixes.
  const reported = [];
  const outOfScope = [];
  const answers = new Map();
  if (mode === 'recheck' && fix === null && thisCycle.some(file => file.doc.mode === 'recheck')) {
    warnings.push(`findings-merge-scope: cycle ${number}'s brief has no fix diff, so every new re-check finding is kept in scope`);
  }
  for (const { stem, doc } of thisCycle) {
    if (doc.mode === 'recheck') {
      for (const answer of Array.isArray(doc.results) ? doc.results : []) {
        if (!isPlainObject(answer) || !Number.isInteger(answer.id) || !['resolved', 'residual'].includes(answer.status)) {
          warnings.push(`findings-merge-answer-invalid: ${stem}-findings.json has an answer that is not {id, status: resolved|residual, evidence}`);
          continue;
        }
        answers.set(answer.id, [...(answers.get(answer.id) ?? []), { reviewer: stem, ...answer }]);
      }
      // A failing test is the suite's whole run, never a review of the fix:
      // it counts in the cycle it fails wherever it sits, unless the base
      // fails it the same way, and it keeps the id of the same failure before.
      const suite = stem === TEST_SUITE;
      for (const raw of listOf(doc.new ?? doc.findings)) {
        const finding = findingOf(raw, stem, warnings);
        if (finding === null) continue;
        if (!suite && fix !== null && !insideFix(finding.location, fix)) outOfScope.push({ reviewer: stem, ...raw, severity: finding.severity, reason: OUTSIDE_FIX });
        else if (setAside(finding)) outOfScope.push({ reviewer: stem, ...raw, severity: finding.severity, reason: setAside(finding) });
        else reported.push(suite ? finding : { ...finding, recheck_new: true });
      }
      continue;
    }
    for (const raw of listOf(doc.findings)) {
      const finding = findingOf(raw, stem, warnings);
      if (finding === null) continue;
      if (setAside(finding)) outOfScope.push({ reviewer: stem, ...raw, severity: finding.severity, reason: setAside(finding) });
      else reported.push(finding);
    }
  }

  const merged = fold(reported);
  const earlier = prior.filter(old => old.status !== 'resolved').map(clone);
  const next = { id: prior.reduce((max, finding) => Math.max(max, Number.isInteger(finding.id) ? finding.id : 0), 0) };
  const used = new Set();
  const added = [];
  // A re-check's new finding is new by definition: its reviewer was handed
  // the issues being re-checked and answered them apart, so it never takes
  // one of their ids.
  const rechecked = new Set([...answers.keys(), ...listOf(recheck?.issues).map(issue => issue?.id)]);
  for (const { recheck_new: fresh, ...finding } of merged) {
    const match = reportedBefore(finding, prior.filter(old => !used.has(old.id) && !(fresh && rechecked.has(old.id))));
    if (match) {
      used.add(match.id);
      Object.assign(match, finding, {
        id: match.id,
        evidence: [...finding.evidence, ...listOf(match.evidence).filter(line => String(line).startsWith(MERGE_SAYS))],
        first_cycle: match.first_cycle ?? number,
        last_cycle: number,
        status: 'open',
        fixed: false,
        history: [...listOf(match.history), ...(match.status === 'resolved' ? [{ cycle: number, status: 'reopened' }] : [])],
      });
      delete match.not_reported;
      delete match.note;
    } else {
      next.id += 1;
      added.push({ id: next.id, ...finding, status: 'open', fixed: false, first_cycle: number, last_cycle: number, history: [] });
      used.add(next.id);
    }
  }
  // Only once every finding has its number is it known which accepted issue nobody reported again.
  for (const finding of added) {
    const accepted = earlier.find(old => !used.has(old.id) && !answers.has(old.id) && sameSpot(finding, old) && acceptedBefore(old, earlier, run.doc));
    if (accepted === undefined) continue;
    finding.evidence.push(`${MERGE_SAYS}a person accepted the risk of issue ${accepted.id} here before: "${accepted.title}". The words differ too much to tell whether this is the same fault.`);
  }
  prior.push(...added);

  // Previous findings this cycle did not report again.
  const ranFull = new Set(thisCycle.filter(file => file.doc.mode !== 'recheck').map(file => file.stem));
  const suiteRan = thisCycle.some(file => file.stem === TEST_SUITE && isPlainObject(file.doc.tests));
  for (const finding of prior) {
    if (used.has(finding.id) || finding.status === 'resolved') continue;
    const reviewers = listOf(finding.sources).map(source => source?.reviewer);
    if (!reviewers.some(reviewer => ranFull.has(reviewer))) continue;
    if (reviewers.includes(TEST_SUITE) && suiteRan && reviewers.every(reviewer => reviewer === TEST_SUITE)) {
      resolve(finding, number, `the test suite no longer reports it in cycle ${number}`);
    } else if (touchedSince(finding, fixes, number)) {
      resolve(finding, number, `not reported again in cycle ${number}, and a fix since cycle ${finding.last_cycle ?? '?'} touched its location`);
    } else {
      finding.not_reported = true;
      finding.history = [...listOf(finding.history), { cycle: number, status: 'not_reported' }];
    }
  }

  // The re-check: each answer, then the issues nobody answered.
  for (const [id, given] of answers) {
    const finding = prior.find(each => each.id === id);
    if (finding === undefined) {
      warnings.push(`findings-merge-answer-unknown: ${given.map(each => each.reviewer).join(', ')} answered issue ${id}, which no earlier cycle found`);
      continue;
    }
    const residual = given.find(each => each.status === 'residual');
    for (const each of given) finding.history = [...listOf(finding.history), { cycle: number, reviewer: each.reviewer, status: each.status, evidence: each.evidence ?? '' }];
    if (residual) {
      Object.assign(finding, { status: 'open', fixed: false, last_cycle: number });
      delete finding.not_reported;
    } else {
      resolve(finding, number, null);
    }
  }
  const failures = failuresOf(brief, outOfScope.filter(each => each.reviewer === TEST_SUITE && each.reason === ON_BASE));
  if (recheck !== null) {
    const suiteTests = suiteTestsOf(thisCycle, brief, run.doc);
    const suite = suiteTests?.status ?? null;
    const suitePassed = suite === 'passed' || (failures?.suite_ran === true && failures.introduced.tests === 0);
    for (const issue of listOf(recheck.issues)) {
      if (!Number.isInteger(issue?.id) || answers.has(issue.id)) continue;
      const finding = prior.find(each => each.id === issue.id);
      if (finding === undefined || finding.status === 'resolved') continue;
      if (recheck.kind === 'tests-only' && suitePassed) {
        resolve(finding, number, suite === 'passed' ? `the test suite passed in cycle ${number}` : `the test suite's only failures in cycle ${number} fail on the base too`);
      } else if (recheck.kind === 'tests-only') {
        finding.note = suiteRunOf(suiteTests) === 'no_test_command'
          ? `the project has no tests to run, so cycle ${number} could not confirm the fix; re-check it with the reviews`
          : `the test suite did not pass in cycle ${number} (${suite ?? 'no result'}), so the fix is not confirmed`;
        finding.history = [...listOf(finding.history), { cycle: number, status: 'unconfirmed', evidence: finding.note }];
      } else {
        const owners = listOf(finding.sources).map(source => source?.reviewer).filter(Boolean);
        finding.note = `re-checked in cycle ${number}, and ${owners.join(', ') || 'no reviewer'} did not answer it`;
        finding.history = [...listOf(finding.history), { cycle: number, status: 'unanswered', evidence: finding.note }];
      }
    }
  }

  const findings = prior.sort(rank);
  const requirements = requirementsOf(thisCycle, findings, previous, number, groupsOf(firstRunDir(run.doc, run.runDir) ?? run.runDir));
  if (!requirements.ok) return requirements;
  // What a second check found of the open points of the run it checks.
  const second = answered({ brief, files: thisCycle, issueOf: label => issueOf(findings, number, 'code-risk', label) });
  if (second !== null) warnings.push(...second.warnings);
  const counts = countsOf(findings, outOfScope);
  const split = failures === null ? null : { introduced: failures.introduced, on_base: failures.on_base };
  const carried = carriedRisks(findings, outOfScope);
  const document = { cycle: number, mode, findings, out_of_scope: outOfScope, counts, failures: split, carried_risks: carried,
    ...(requirements.list === null ? {} : { requirement_results: requirements.list }),
    ...(second === null || second.record === null ? {} : { second_check: second.record }) };
  fs.mkdirSync(dir, { recursive: true });
  writeJson(path.join(dir, MERGED_FILE(number)), document);
  const file = path.join(dir, 'findings.json');
  writeJson(file, document);
  const issuesFound = projection(findings);
  const tests = suiteTestsOf(thisCycle, brief, run.doc);
  const suiteRun = suiteRunOf(tests);
  const suiteRule = suiteRun === 'scoped_by_rule' ? suiteRuleOf(tests) : null;
  const suiteSearch = suiteRun === 'no_test_command' ? suiteSearchOf(tests) : null;
  if (state !== null) recordIssues(state, issuesFound, { suite_run: suiteRun, suite_rule: suiteRule, suite_search: suiteSearch }, requirements, number, warnings, second === null ? undefined : second.record);
  return { ok: true, file, cycle: number, mode, counts, failures: split, carried_risks: carried, issues_found: issuesFound, suite_run: suiteRun, suite_rule: suiteRule, suite_search: suiteSearch,
    requirement_results: requirements.list, errors: [], warnings };
}

/**
 * The cycle's requirement results, `{ok, list, findingIds, hadFindings}`, or
 * the `findings-merge-requirements-invalid` refusal. A full review by the spec
 * conformance reviewer that carries `requirements` gives the list afresh: each
 * open entry's `finding`, the reviewer's own label, becomes the run's issue
 * number, the finding of this cycle whose sources name that label, and the
 * list is held to its shape (`assertRequirementResults`) before anything is
 * written. Any other cycle — a re-check, a cycle the reviewer did not run —
 * carries the previous cycle's list forward, and an open entry whose finding
 * is now resolved becomes met, so a requirement keeps its id from open to
 * met. With neither, the list is null and nothing is recorded. Either way an
 * entry with no `group` takes the one `groupOf` finds in the specification.
 */
function requirementsOf(thisCycle, findings, previous, number, groupOf) {
  const findingIds = findings.map(finding => finding.id);
  const spec = thisCycle.find(file => file.stem === SPEC && file.doc.mode !== 'recheck' && Array.isArray(file.doc.requirements));
  if (spec !== undefined) {
    const issue = label => issueOf(findings, number, SPEC, label);
    const labels = new Map();
    const list = spec.doc.requirements.map(sent => {
      const item = grouped(sent, groupOf);
      if (!isPlainObject(item) || item.finding === null || item.finding === undefined) return item;
      labels.set(item.id, item.finding);
      return { ...item, finding: issue(item.finding) ?? item.finding };
    });
    const hadFindings = listOf(spec.doc.findings).length > 0;
    try {
      assertRequirementResults(list, { findingIds, hadFindings, subject: `${SPEC}-findings.json requirements`, label: item => labels.get(item.id) ?? item.finding });
    } catch (err) {
      return refuse('findings-merge-requirements-invalid', `${err.message.replace(/^state-patch-invalid: /, '').replace(/ Correct the list and send it again$/, '')} Have the spec conformance reviewer correct its findings file, then merge again`);
    }
    return { ok: true, list, findingIds, hadFindings };
  }
  const held = isPlainObject(previous) && Array.isArray(previous.requirement_results) ? previous.requirement_results.filter(isPlainObject) : null;
  if (held === null) return { ok: true, list: null, findingIds, hadFindings: false };
  const resolved = new Set(findings.filter(finding => finding.status === 'resolved').map(finding => finding.id));
  const list = held.map(each => {
    const item = grouped(each, groupOf);
    if (item.result !== 'open' || !resolved.has(item.finding)) return clone(item);
    const { finding: _finding, ...rest } = item;
    return { ...rest, result: 'met' };
  });
  return { ok: true, list, findingIds, hadFindings: false };
}

/** A requirement result with the `group` the specification gives it, when it was sent with none. */
function grouped(item, groupOf) {
  if (!isPlainObject(item) || (Object.hasOwn(item, 'group') && item.group !== null) || typeof item.id !== 'string') return item;
  const { group: _group, ...rest } = item;
  const group = groupOf(item.id.trim());
  return group === null ? rest : { ...rest, group };
}

/**
 * The heading each requirement and story of the run's specification sits
 * under, as a function of its id: for a row of a table whose first column is
 * `Id`, the nearest heading above the table; for one with a heading of its own
 * (`### Requirement R1`, `### user-story-export`), the heading that one sits
 * under. A table row is read first, since a requirement's own heading only
 * holds the rest of its text. Null for an id the specification does not place,
 * such as a done-when line, and for every id when it cannot be read.
 */
function groupsOf(runDir) {
  let text;
  try {
    text = fs.readFileSync(path.join(runDir, SPECIFICATION), 'utf8');
  } catch {
    return () => null;
  }
  const rows = new Map();
  const headed = [];
  const above = [];
  for (const block of readMarkdown(text)) {
    if (block.type === 'heading') {
      while (above.length && above[above.length - 1].level >= block.level) above.pop();
      const title = unmarked(block.text);
      if (above.length) headed.push({ title, group: above[above.length - 1].title });
      above.push({ level: block.level, title });
    } else if (block.type === 'table' && above.length && /^id$/i.test(unmarked(block.head[0] ?? ''))) {
      for (const row of block.rows) {
        const id = unmarked(row[0] ?? '');
        if (id !== '' && !rows.has(id)) rows.set(id, above[above.length - 1].title);
      }
    }
  }
  return id => {
    if (rows.has(id)) return rows.get(id);
    const own = headed.find(({ title }) => title === id || title === `Requirement ${id}`
      || [`${id} (`, `${id}:`, `Requirement ${id}:`, `Requirement ${id} `].some(start => title.startsWith(start)));
    return own === undefined || own.group === '' ? null : own.group;
  };
}

/** Markdown text without the marks of bold, emphasis and inline code around it. */
function unmarked(text) {
  return text.replace(/[`*]/g, '').trim();
}

/**
 * The cycle's `tests` block: the test suite's own, else the brief's. One that
 * says the suite was skipped on the build's pass (`standsOnBuild`) where the
 * brief asked for a run is read as not run.
 */
function suiteTestsOf(thisCycle, brief, doc) {
  const own = thisCycle.find(file => file.stem === TEST_SUITE)?.doc.tests;
  if (own?.status === 'skipped' && standsOnBuild(doc) && isPlainObject(brief?.tests) && brief.tests.status !== 'skipped') return { ...own, status: 'not_run' };
  return own ?? brief?.tests;
}

/**
 * Whether the cycle's full test suite ran, from the test suite's own `tests`
 * block for the cycle, else the brief's: `passed`; `failed` when it ran and
 * tests failed, the base's failures included; `skipped` when the run's options
 * skipped it because the implementation phase's full run stands;
 * `scoped_by_rule` when a rule the project wrote down kept the full suite out
 * of local runs and the block names that rule's file and text (`scope`) —
 * its failures still count, read by `failuresOf` like any run's;
 * `no_test_command` when the project has nothing to run tests with and the
 * block says why and where it looked (`search`), with no command and nothing
 * counted, since either means there was something to run; `not_run`
 * for anything else, a scope that names no rule included — pending, no result, a status nobody knows — so a cycle
 * whose suite never reported never reads as one that ran.
 */
export function suiteRunOf(tests) {
  const status = isPlainObject(tests) ? tests.status : null;
  if (status === 'passed') return 'passed';
  if (status === 'failed' || status === 'passed_with_issues') return 'failed';
  if (status === 'skipped') return 'skipped';
  if (status === 'scoped_by_rule' && suiteRuleOf(tests) !== null) return 'scoped_by_rule';
  if (status === 'no_test_command' && suiteSearchOf(tests) !== null && !named(tests.command) && !countsTests(tests)) return 'no_test_command';
  return 'not_run';
}

function named(command) {
  return typeof command === 'string' && command.trim() !== '';
}

/** Whether a `tests` block counts any test, whatever became of it. */
function countsTests(tests) {
  return ['passed', 'failed', 'errors', 'skipped'].some(key => Number(tests[key]) > 0);
}

/** The rule a scoped run followed, `{file, rule}` from the block's `scope`, or null when it names none. */
export function suiteRuleOf(tests) {
  const scope = isPlainObject(tests) ? tests.scope : null;
  if (!isSuiteRule(scope)) return null;
  return { file: scope.file.trim(), rule: scope.rule.trim() };
}

/** The run's number for the finding the review `stem` labelled `label` in this cycle, or undefined. */
function issueOf(findings, number, stem, label) {
  return findings.find(finding => finding.last_cycle === number
    && listOf(finding.sources).some(source => source?.reviewer === stem && source.id === label))?.id;
}

/** Why the project has no tests to run, `{reason, looked_in}` from the block's `search`, or null when it does not say both. */
export function suiteSearchOf(tests) {
  const search = isPlainObject(tests) ? tests.search : null;
  if (!isSuiteSearch(search)) return null;
  return { reason: search.reason.trim(), looked_in: search.looked_in.trim() };
}

/**
 * The projection recorded as the run's `verification_context.issues_found`,
 * and the cycle's `suite_run`, `suite_rule` and `suite_search` (`suiteKeys`) beside it. The writer merges
 * `verification_context` key by key, so the cycle's other keys —
 * `last_status`, `reviews`, `fixes_applied` — are left as they are. A refusal
 * is a warning, never the merge's failure. What the writer warns of on a write
 * that landed is the merge's warning too: a run with no step that verifies has
 * its requirement results left out of the state, and says so only there.
 */
function recordIssues(state, issuesFound, suiteKeys, requirements, number, warnings, secondCheck) {
  let result;
  const requirementResults = requirements.list === null ? null : requirements;
  try {
    result = writeState({ state, patch: { verification_context: { issues_found: issuesFound, ...suiteKeys } }, requirementResults, secondCheck });
  } catch (err) {
    result = { ok: false, errors: [{ code: 'state-unwritable', message: err.message }] };
  }
  if (!result.ok) {
    warnings.push(`findings-merge-state-unwritten: ${result.errors.map(error => error.code).join(', ')}; `
      + `cycle ${number}'s issues_found, suite_run, suite_rule and suite_search are not in the state, so the cycle record write carries them`);
  }
  warnings.push(...warningsOf(result));
}

function runDirOf({ state, taskPath }) {
  if (state !== null) {
    let doc;
    try {
      doc = parse(fs.readFileSync(state, 'utf8'));
    } catch (err) {
      return refuse('findings-merge-state-unreadable',
        `${state} cannot be read as a state document: ${err.message}. Nothing was written. Point --state at the run's orchestrator-state.yml`);
    }
    const runDir = path.dirname(path.resolve(state));
    return { ok: true, runDir, doc, projectRoot: projectRootOf(runDir) };
  }
  const runDir = path.resolve(taskPath);
  if (!fs.existsSync(path.join(runDir))) {
    return refuse('findings-merge-task-unreadable', `--task-path=${taskPath} is not a directory. Nothing was written. Point it at the task directory under review`);
  }
  return { ok: true, runDir, doc: null, projectRoot: projectRootOfTask(runDir) };
}

/**
 * The fix of a cycle, `{from, to, files, hunks}` or null, read from its brief
 * with the hunks worked out from git once per cycle, through the snapshots'
 * object folder when the brief names one (`snapshot_objects`). `hunks` is null when git
 * cannot answer: the fix is then matched by its files alone, and one warning
 * says so.
 */
function fixReader(run, dir, warnings) {
  const known = new Map();
  let repo;
  let warned = false;
  return cycle => {
    if (known.has(cycle)) return known.get(cycle);
    const brief = readJson(path.join(dir, `review-brief-${cycle}.json`));
    const fix = brief?.fix;
    let found = null;
    if (isPlainObject(fix)) {
      if (repo === undefined) repo = findRepo(run.projectRoot);
      const diff = !repo.ok || typeof fix.from !== 'string' || typeof fix.to !== 'string'
        ? { ok: false, error: !repo.ok ? (repo.cause !== 'not-a-repository' ? repo.error : 'the project is not in a git repository') : 'the brief names no snapshots' }
        : patch(repo.repo, fix.from, fix.to, objectsOf(brief));
      if (!diff.ok && !warned) {
        warnings.push(`findings-merge-fix-hunks: ${diff.error}; the fix of cycle ${cycle} is matched by its files alone`);
        warned = true;
      }
      found = { files: listOf(fix.files), hunks: diff.ok ? parseHunks(diff.text).hunks : null };
    }
    known.set(cycle, found);
    return found;
  };
}

/**
 * Why a finding is held aside, or null when it counts: one the base fails the
 * same way, at any severity, or one outside the change unless it is critical.
 */
function setAside(finding) {
  if (finding.fails_on_base === true) return ON_BASE;
  if (finding.outside_change === true && finding.severity !== 'critical') return 'outside the change';
  return null;
}

/**
 * The cycle's failing tests and checks, as its brief carries them, split into
 * `introduced` — the change's, which fail the verdict — and `on_base`, which
 * the base fails the same way and which are only listed: `{introduced:
 * {checks, tests}, on_base: {checks, tests}}`, checks by name and tests as a
 * count of failures and errors. A check is the base's only when it says
 * `fails_on_base: true` and one of the test suite's findings set aside on
 * that ground — so with its evidence — is its own (`ownsCheck`); any other
 * failed check, and a failed test beyond `failed_on_base`, is the change's.
 * A suite that did not run and counted nothing (`not_run`, `no_test_command`)
 * is no test result. Null when the brief has no test result and no checks;
 * `suite_ran` is for the merge alone.
 */
function failuresOf(brief, setAsideOnBase) {
  const tests = isPlainObject(brief?.tests) ? brief.tests : null;
  const checks = Array.isArray(brief?.checks) ? brief.checks.filter(isPlainObject) : null;
  const ran = tests !== null && typeof tests.status === 'string' && !['pending', 'skipped'].includes(tests.status)
    && (!['not_run', 'no_test_command'].includes(tests.status) || countsTests(tests));
  if (!ran && checks === null) return null;
  const tally = value => (Number.isInteger(value) && value > 0 ? value : 0);
  const total = ran ? tally(tests.failed) + tally(tests.errors) : 0;
  const onBase = Math.min(total, ran ? tally(tests.failed_on_base) : 0);
  const failing = listOf(checks).filter(check => check.status === 'failed');
  const base = check => check.fails_on_base === true && setAsideOnBase.some(finding => ownsCheck(finding, check));
  return {
    introduced: { checks: failing.filter(check => !base(check)).map(check => check.name), tests: total - onBase },
    on_base: { checks: failing.filter(base).map(check => check.name), tests: onBase },
    suite_ran: ran,
  };
}

/**
 * Whether a finding is the one filed for a check, as simply as the data
 * allows: its title names the check as a word or quotes its command, or its
 * location is a path the command names exactly. No looser match, because a
 * wrong one would pass a new failure as the base's.
 */
function ownsCheck(finding, check) {
  const title = typeof finding.title === 'string' ? finding.title.toLowerCase() : '';
  const name = check.name.toLowerCase();
  const word = new RegExp(`(^|[^a-z0-9_-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9_-])`);
  if (word.test(title)) return true;
  if (typeof check.command !== 'string' || check.command.trim() === '') return false;
  if (title.includes(check.command.trim().toLowerCase())) return true;
  const where = isPlainObject(finding.location) && typeof finding.location.path === 'string' ? finding.location.path : null;
  return where !== null && check.command.split(/\s+/).includes(where);
}

/** Every reviewer findings file in the folder that parses, `{stem, doc}`. */
function readReviewerFiles(dir, warnings) {
  let names = [];
  try {
    names = fs.readdirSync(dir).sort();
  } catch {
    return [];
  }
  const files = [];
  for (const name of names) {
    const match = REVIEWER_FILE.exec(name);
    if (!match || NOT_REVIEWERS.has(match[1])) continue;
    const doc = readJson(path.join(dir, name));
    if (!isPlainObject(doc) || !Number.isInteger(doc.cycle)) {
      warnings.push(`findings-merge-file-invalid: ${VERIFICATION}/${name} is not a findings file with a cycle number, and is skipped`);
      continue;
    }
    if (typeof doc.reviewer === 'string' && doc.reviewer !== match[1]) {
      warnings.push(`findings-merge-reviewer-mismatch: ${VERIFICATION}/${name} says reviewer "${doc.reviewer}"; it is read as ${match[1]}`);
    }
    files.push({ stem: match[1], doc });
  }
  return files;
}

function maxCycle(files) {
  return files.length ? Math.max(...files.map(file => file.doc.cycle)) : null;
}

/** A reviewer's finding checked and normalized, or null (with a warning) when it cannot be used. */
function findingOf(raw, stem, warnings) {
  if (!isPlainObject(raw) || typeof raw.title !== 'string' || raw.title.trim() === '') {
    warnings.push(`findings-merge-finding-invalid: a finding of ${stem} has no title, and is skipped`);
    return null;
  }
  let severity = typeof raw.severity === 'string' ? raw.severity.toLowerCase() : '';
  if (!SEVERITIES.includes(severity)) {
    const mapped = SEVERITY_ALIASES[severity] ?? 'warning';
    warnings.push(`findings-merge-severity: ${stem}'s "${raw.title}" says ${JSON.stringify(raw.severity ?? null)}; read as ${mapped}`);
    severity = mapped;
  }
  const where = isPlainObject(raw.location) ? raw.location : {};
  const location = typeof where.path === 'string' && where.path !== ''
    ? {
      path: where.path,
      ...(Number.isInteger(where.line) ? { line: where.line } : {}),
      ...(Number.isInteger(where.end_line) ? { end_line: where.end_line } : {}),
    }
    : null;
  return {
    severity,
    category: typeof raw.category === 'string' && raw.category !== '' ? raw.category : 'correctness',
    location,
    title: raw.title.trim(),
    evidence: typeof raw.evidence === 'string' && raw.evidence !== '' ? [`${stem}: ${raw.evidence}`] : [],
    fixable: raw.fixable === true,
    risky: raw.risky === true,
    suggestion: typeof raw.suggestion === 'string' ? raw.suggestion : '',
    refs: Array.isArray(raw.refs) ? raw.refs.map(String) : [],
    sources: [{ reviewer: stem, id: raw.id ?? null }],
    ...(raw.outside_change === true ? { outside_change: true } : {}),
    ...(onBase(raw, stem, warnings) ? { fails_on_base: true } : {}),
  };
}

/**
 * Whether a finding's `fails_on_base` holds: only with evidence, the base's
 * output quoted. A bare claim would let a new failure pass as the base's, so
 * it is dropped with a warning and the finding counts as the change's.
 */
function onBase(raw, stem, warnings) {
  if (raw.fails_on_base !== true) return false;
  if (typeof raw.evidence === 'string' && raw.evidence.trim() !== '') return true;
  warnings.push(`findings-merge-base-evidence: ${stem}'s "${raw.title.trim()}" says it fails on the base too but quotes no evidence; it counts as the change's`);
  return false;
}

/** One cycle's findings folded across reviewers, most severe first. */
function fold(findings) {
  const clusters = [];
  for (const finding of [...findings].sort(rank)) {
    const reviewer = finding.sources[0].reviewer;
    const home = clusterOf(finding, clusters.filter(cluster => !cluster.sources.some(source => source.reviewer === reviewer)), findings);
    if (home === undefined) {
      clusters.push({ ...finding, evidence: [...finding.evidence], severities: new Set([finding.severity]), first: finding });
      continue;
    }
    if (home.outside_change && !finding.outside_change) delete home.outside_change;
    home.severities.add(finding.severity);
    home.evidence.push(toldBy(finding, home));
    // Filed as another kind, a minor operational fault would drop off the open risks (`carriedRisks`).
    if (OPERATIONAL.has(finding.category) && !OPERATIONAL.has(home.category)) home.category = finding.category;
    home.sources.push(...finding.sources);
    home.refs = [...new Set([...home.refs, ...finding.refs])];
    home.fixable = home.fixable && finding.fixable;
    home.recheck_new = home.recheck_new || finding.recheck_new;
    home.risky = home.risky || finding.risky;
    if (!home.suggestion) home.suggestion = finding.suggestion;
  }
  return clusters.map(({ severities, first: _first, ...cluster }) => (severities.size > 1 ? { ...cluster, severity_disagreement: true } : cluster));
}

/** Whether a person's answer accepts the risk of `issue`, one of the `earlier` findings, in the attempt its step is on. */
function acceptedBefore(issue, earlier, doc) {
  const issues = new Map(earlier.map(each => [each.id, { ...each, description: each.title }]));
  return Object.entries(isPlainObject(doc?.node_summaries) ? doc.node_summaries : {})
    .some(([id, summary]) => acceptance(issues.get(issue.id), { summary, findings: issues, attempt: attemptNumber(doc.workflow?.nodes?.[id]) ?? 1 }).stands);
}

/** Whether a location lies inside a fix diff: its path changed, and its lines meet a hunk when it names lines and the hunks are known. */
function insideFix(location, fix) {
  if (location === null || !listOf(fix.files).includes(location.path)) return false;
  if (!Number.isInteger(location.line) || fix.hunks === null) return true;
  const [start, end] = rangeOf(location);
  return listOf(fix.hunks).some(hunk => hunk?.path === location.path && hunk.start <= end && hunk.end >= start);
}

/** Whether any fix diff after the finding's last cycle, up to this one, touched its location. */
function touchedSince(finding, fixes, number) {
  if (finding.location === null || finding.location === undefined) return false;
  const from = Number.isInteger(finding.last_cycle) ? finding.last_cycle : number - 1;
  for (let cycle = from + 1; cycle <= number; cycle++) {
    const fix = fixes(cycle);
    if (fix !== null && insideFix(finding.location, fix)) return true;
  }
  return false;
}

function resolve(finding, number, evidence) {
  Object.assign(finding, { status: 'resolved', fixed: true });
  delete finding.not_reported;
  delete finding.note;
  if (evidence !== null) finding.history = [...listOf(finding.history), { cycle: number, status: 'resolved', evidence }];
}

/** Open before resolved, then critical, warning, info, then path, line and id. */
function rank(a, b) {
  return (a.status === 'resolved') - (b.status === 'resolved')
    || SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity)
    || String(a.location?.path ?? '￿').localeCompare(String(b.location?.path ?? '￿'))
    || (a.location?.line ?? 0) - (b.location?.line ?? 0)
    || (a.id ?? 0) - (b.id ?? 0)
    || String(a.title).localeCompare(String(b.title));
}

function countsOf(findings, outOfScope) {
  const open = findings.filter(finding => finding.status !== 'resolved');
  return {
    critical: open.filter(finding => finding.severity === 'critical').length,
    warning: open.filter(finding => finding.severity === 'warning').length,
    info: open.filter(finding => finding.severity === 'info').length,
    fixed: findings.filter(finding => finding.fixed === true).length,
    not_reported: open.filter(finding => finding.not_reported === true).length,
    out_of_scope: outOfScope.length,
  };
}

/** The categories of a reviewer's finding about how the change runs where it is deployed. */
const OPERATIONAL = new Set(['resilience', 'security']);

/**
 * The reviewers' operational findings no other route hands to the gate, which
 * the verification step lists among its open risks: each finding of category
 * `resilience` or `security` by a reviewer other than the test suite that is
 * still open at `info` — a warning or critical one left open is handed to the
 * gate as an issue already — or set aside as outside the change or the fix
 * diff. A finding the base fails the same way is not one: it is no risk the
 * change brings. Each is `{id, reviewer, severity, category, title, location,
 * suggestion, set_aside}`, `id` the issue number of an open one and null for
 * one set aside, `set_aside` the reason it was set aside or null.
 */
function carriedRisks(findings, outOfScope) {
  const entry = (raw, reviewer, id, setAside) => ({
    id,
    reviewer,
    severity: raw.severity,
    category: raw.category,
    title: typeof raw.title === 'string' ? raw.title.trim() : '',
    location: isPlainObject(raw.location) && typeof raw.location.path === 'string' ? raw.location : null,
    suggestion: typeof raw.suggestion === 'string' ? raw.suggestion : '',
    set_aside: setAside,
  });
  const open = findings.flatMap(finding => {
    if (finding.status === 'resolved' || finding.severity !== 'info' || !OPERATIONAL.has(finding.category)) return [];
    const reviewer = listOf(finding.sources).map(source => source?.reviewer).find(name => name && name !== TEST_SUITE);
    return reviewer ? [entry(finding, reviewer, finding.id, null)] : [];
  });
  const aside = outOfScope
    .filter(each => each.reviewer !== TEST_SUITE && each.reason !== ON_BASE && OPERATIONAL.has(each.category) && typeof each.title === 'string' && each.title.trim() !== '')
    .map(each => entry(each, each.reviewer, null, each.reason));
  return [...open, ...aside];
}

/** `issues_found` as the state contract shapes it (`references/writing-state.md` § *The verification block*), in id order. */
function projection(findings) {
  return [...findings].sort((a, b) => a.id - b.id).map(finding => {
    const reviewer = listOf(finding.sources)[0]?.reviewer ?? 'unknown';
    return {
      id: finding.id,
      severity: finding.severity,
      source: SOURCES[reviewer] ?? reviewer.replace(/-/g, '_'),
      description: finding.title,
      fixable: finding.fixable === true,
      risky: finding.risky === true,
      fixed: finding.fixed === true,
    };
  });
}

function listOf(value) {
  return Array.isArray(value) ? value : [];
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function refuse(code, message) {
  return { ok: false, errors: [{ code, message: `${code}: ${message}` }], warnings: [] };
}
