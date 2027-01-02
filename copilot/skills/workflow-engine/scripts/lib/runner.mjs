/**
 * The `runner-result` and `runner-step` verbs: the two ends of a runner's
 * contract, in code, for the two loops a node may hand to a runner subagent —
 * verification's cycles and implementation's waves.
 *
 * Why this module exists. A node may hand its whole loop to one subagent, a
 * runner, when the run recorded `delegation.mode: nested` at the freeze: the
 * verification runner carries the cycles, the review panel, the fix passes and
 * the report; the implementation runner carries the waves, each group's
 * implementer, the group returns, the escalations and the closing entry. A
 * runner ends each dispatch with one result, and the node acts on it: it closes
 * on the loop's end, asks a person on a decision, falls back to its own loop
 * when the runner could not nest. Every continuation is a fresh dispatch from
 * the files the runner left, so a crash, a cleared session or a suspended
 * question take the one path an answered decision takes. Whether a result on
 * disk is current, and what the next dispatch carries, is worked out here
 * rather than by the model reading the files.
 *
 * `--runner` names the loop: `verification` (the default) or `implementation`.
 * Each keeps its files in its own folder of the run — `verification/` or
 * `implementation/` — and the two never read each other's.
 *
 * `runner-result --state --node [--runner] --patch-file` is the runner's. The
 * patch file holds the result object; the verb checks its shape, stamps the
 * node, the node's attempt and where the loop stands, and writes
 * `<folder>/runner-result.json` through a temp twin and a rename. It prints the
 * file as written, which the runner returns as its final message.
 *
 * The verification result, closed keys, stamped with the cycle
 * `verification_context.cycle` records:
 *
 *   result     verdict | needs_decision | waiting | unavailable
 *   verdict    passed | passed_with_issues | failed          a verdict only
 *   report_path, findings_path, html_path                    run-relative paths;
 *              report_path required with a verdict; html_path null unless a
 *              companion was written
 *   counts     {critical, warning, info, fixed}, whole numbers
 *   decision   {kind: findings | budget | no_progress, findings_file,
 *              resume_token: {cycle, snapshot}}           needs_decision only;
 *              findings_file is required for findings and may be null otherwise
 *   pending    the ids of the agents still out             waiting only
 *   reason     one line; required when unavailable
 *
 * The implementation result, closed keys, stamped with the pass — one more than
 * the decisions files of this node's attempt, so no state key counts it:
 *
 *   result         done | needs_decision | waiting | unavailable
 *   work_log_path  run-relative; required when done
 *   summary        {groups_done, groups_total, models, test_suite,
 *                  docs_changed, standard_candidates, stopped}   done only;
 *                  models and test_suite one line, the two lists one line an
 *                  item, stopped one line or null
 *   decision       {kind: groups | budget, questions_file, wave}   needs_decision
 *                  only; questions_file a question set inside the run that
 *                  `question-set.mjs` accepts, every option with its id
 *   pending        the ids of the agents still out         waiting only
 *   reason         one line; required when unavailable
 *
 * `waiting` is the result of a runner that must end before every agent it
 * sent is back — a host that runs a subagent's own agent calls in the
 * background, and makes it hand back once it ends a turn idle. Its pending
 * ids are agents this attempt's `in-flight.json` records; a pending id it does
 * not hold is refused, and so is one already back — its output written,
 * marked ended, or its group logged — so a result never says less than the
 * files. `unavailable` is for a runner that could not run, and is refused
 * while an agent this session sent is still out.
 *
 * `runner-step --state --node [--runner] [--answered]` is the node's. It reads
 * the run and prints one JSON object naming what the node does next:
 *
 *   {next: inline, reason}            the run records no nested delegation,
 *                                     or was frozen on Copilot, where the
 *                                     runners never nest
 *   {next: dispatch, resume}          dispatch the runner; resume is `fresh`,
 *                                     `auto` (continue from the files: no
 *                                     current result, an unusable one, or one
 *                                     the runner has moved past), or the
 *                                     answered decision — {cycle,
 *                                     decisions_file} or {pass, decisions_file}
 *   {next: ask, …, asking, round, classes_questions}
 *                                     a decision the node asks; asking is
 *                                     `session` or `suspend`, or `none` when
 *                                     only the run's policy can settle it;
 *                                     round is the round its answers are
 *                                     recorded with, and attempt, past the
 *                                     node's first, the attempt they are.
 *                                     Verification adds cycle, kind,
 *                                     findings_file and stop_question, and
 *                                     open, {critical, warning}, when the
 *                                     stopping question is put, and
 *                                     stop_triage, {version: 1, class:
 *                                     approve}, for the question to carry
 *                                     once the run may grant itself no
 *                                     more rounds (below);
 *                                     implementation pass, kind and
 *                                     questions_file
 *   {next: close, …}                  verification: verdict, report_path,
 *                                     findings_path, html_path, counts, and
 *                                     undecided: true when the attempt's
 *                                     latest decisions file ended the loop
 *                                     undecided; implementation:
 *                                     work_log_path, summary
 *   {next: unavailable, reason}       the runner could not dispatch subagents
 *   {next: wait, pending: [{id, agent, output}]}
 *                                     the runner would continue from the
 *                                     files (a `waiting` result, none, or one
 *                                     it moved past) while agents it sent are
 *                                     still out; the node waits for them and
 *                                     asks again, so no second agent is ever
 *                                     sent onto live work
 *
 * Implementation's `dispatch` and `inline` carry two more keys, each only when
 * it is not the usual case: `plan`, the run's plan relative to the run, when the
 * state records one elsewhere than the fixed path; and `closing_suite`, `{run:
 * false, by, reason}`, when the verify step `by` comes straight after this one
 * and is certain to run the full test suite, so the closing run may be left out.
 *
 * Verification is `fresh` when no cycle is recorded in this node's attempt;
 * implementation when the run has no work log yet.
 *
 * A decision is answered into `<folder>/decisions-<cycle or pass>.json`, the
 * one file this verb writes: `{node, attempt, cycle | pass, kind, answers:
 * [{id, answer, by}], stop, stop_by, rounds_seen}` (`stop` and `stop_by`
 * verification's only). `rounds_seen` is the rounds of the attempt answered
 * when the file was written. Each answer is the
 * option label the person (or the policy) chose, read off the node summary's
 * decisions of the round being decided — an answer's `round`, none read as
 * the first; the round being decided is the newest round answered when it is
 * past every round an earlier file of the attempt took, else the one after
 * them (a file without `rounds_seen` took the round of its place among the
 * attempt's files), so an answer an earlier decision took is never taken
 * again; an item the classing write recorded is read whatever its round —
 * verification's under `<node>-findings-<id>`,
 * implementation's under each question's own id — an answer recorded by its
 * option id (`option-2`, `accept-risk`, `retry`) read as that option's label,
 * or, when nothing answered it, null for a finding and the question's default
 * for an implementation question. `stop` is the stopping question's answer
 * (`more`, `continue`, `stop` or `undecided`, the round's latest answer
 * under `verification-fix-loop` or `verification-go-on`), null when none was
 * put. When nobody answered it — no readable answer, or one recorded by
 * default or by the run without the policy classing it — the stop is
 * `undecided` while a warning or critical is open (the result's counts, else
 * the findings file's, else a critical read as open with a
 * `runner-counts-unread` warning), and `continue` with nothing above info.
 * `stop_by` is who the stop is from, the answer's `by`, or `default` when
 * nobody answered it. A run's own "One more round" — the writer classed it in a
 * run that classes questions — is taken only at a `budget` stopping point (the
 * last round made progress) and while fewer than `SELF_ROUNDS_MAX` of the
 * attempt's files record a `more` by `run`; otherwise it is nobody's answer,
 * with a `runner-stop-self-bounded` warning. Once those rounds are spent, a
 * `budget` stopping question in a run that classes questions is printed with
 * `stop_triage`, so the writer never settles it and a person answers it.
 * When the file is written:
 *
 *   --answered    the node has recorded the answers it just took in session,
 *                 or the classing write's; the file is built from them. In
 *                 session, in a run that classes nothing, once an earlier
 *                 file of the attempt took a round and no person's answer
 *                 of a later round is recorded, the decision is asked again
 *                 with a `runner-answers-not-this-round` warning, and
 *                 nothing is written
 *   suspended     under a driver that carries question sets a node sends at
 *                 most `ROUNDS_MAX` requests in one attempt, and each file
 *                 written there records `rounds_seen`, the rounds answered
 *                 when it was written: a round answered since the newest file
 *                 means the request came back; with none, the decision is
 *                 asked while a round is left and takes the defaults once the
 *                 rounds are spent. A file of the attempt without
 *                 `rounds_seen` predates the rounds, and the defaults are taken
 *   nobody        a run that cannot ask and whose policy classes nothing takes
 *                 the defaults at once: every finding left open and the stop
 *                 `undecided` with a warning or critical open, else
 *                 `continue`; every implementation question its default
 *
 * `in-flight --state --node [--runner] --record | --agents | --ended` is the
 * loop's record of the agents it sends, `<folder>/in-flight.json`: `{node,
 * attempt, agents: {<id>: {output, session, host_pid?, dispatched, agent,
 * cycle?, kept?, tree?, ended?}}}`. `--record=<id>:<output>,…` is called before the
 * agents are sent: it stamps each with the calling session (the host's session
 * id), the host's process when the host names it, and the clock,
 * verification's with its cycle, and deletes the output's stale copy,
 * so an output on disk always answers the latest dispatch. Verification
 * deletes only the same cycle's stale copy: a file an earlier cycle left is
 * kept, its size and mtime in the record's `kept`, and the output is written
 * once the file differs from it. The implementation's closing suite carries
 * `tree`, the working files it is about to run on, which `review-brief`
 * compares before a verification leaves the suite out. `--agents=<id>:<agent
 * id>,…` attaches the ids a host gave at launch; `--ended=<id>,…` marks agents
 * whose completion came without their output. An agent is still out while
 * its record names this session and, when both name one, this host process,
 * belongs to the current cycle (a record without one always does), is not
 * ended, its output is not written and, for an implementation group, the work
 * log records no `Group N Complete` or `Reverted` heading since it was sent;
 * a record of another session or process, or with no session, is never waited
 * for: a background agent lives in the process that sent it and went with it.
 *
 * The refusals, none of them fixed by a state write and each leaving nothing
 * written: `<verb>-state-unreadable`, `<verb>-unknown-node` (no node of the
 * run, or a gate), `<verb>-not-running`, and for `runner-result`
 * `runner-result-invalid` naming the first field that breaks the shape (or a
 * `pending` id no record holds or that is already back, or `result` for an
 * `unavailable` with agents still out), and for `in-flight`
 * `in-flight-invalid` naming the flag. A result file `runner-step` cannot use is a `runner-result-unusable` warning,
 * and the runner is dispatched to continue from the files.
 *
 * Returns `{ok, …, errors, warnings}` and leaves printing to `workflow.mjs`.
 * `node:` builtins and engine libs only, Node >= 20.
 */

import fs from 'node:fs';
import path from 'node:path';

import { isPlainObject, parse } from './state-read.mjs';
import { COPILOT_REASON, attemptOf, frozenOnCopilot } from './state.mjs';
import { questionSets, canAsk } from './driver.mjs';
import { BUILD_SUITE_RESULTS, IN_FLIGHT_FILE, SNAPSHOT_OBJECTS, VERIFICATION, projectRootOfTask, readJson, writeJson } from './review-brief.mjs';
import { commitOf, repoOf, snapshot } from './git-tree.mjs';
import { namedPoints, openPointsOf, pointsFault, shapeFault } from './open-points.mjs';
import { openWords } from './point-record.mjs';
import { findingsIn } from './risk-weight.mjs';
import { ACCEPT_OPTION } from './finding-brief.mjs';
import { ROUNDS_MAX, checkSet, roundsAsked } from './question-set.mjs';
import { isClassedItem } from './question-triage.mjs';
import { attemptNumber, isChangeRecord } from './items.mjs';
import { hostSession } from './display-files.mjs';
import { stamp } from '../../../../lib/canonical.mjs';
import { SHIPPED_HOST } from '../../../../lib/host.mjs';
import { GROUP_ID_PATTERN, groupSlug } from './group-id.mjs';
import { closingSuite } from './closing-suite.mjs';
import { DEFAULT_PLAN, planPathOf } from './plan-path.mjs';

/** The loops a runner carries, each in its own folder of the run. */
export const RUNNERS = ['verification', 'implementation'];
const IMPLEMENTATION = 'implementation';

/** The file holding the runner's result, in its loop's folder of the run. */
export const RESULT_FILE = 'runner-result.json';

/** A decision's answers file for a cycle. */
export const DECISIONS_FILE = cycle => `decisions-${cycle}.json`;
const DECISIONS_NAME = /^decisions-([1-9]\d*)\.json$/;

export const RESULTS = ['verdict', 'needs_decision', 'waiting', 'unavailable'];
export const VERDICTS = ['passed', 'passed_with_issues', 'failed'];
export const DECISION_KINDS = ['findings', 'budget', 'no_progress'];
const COUNT_KEYS = ['critical', 'warning', 'info', 'fixed'];
const RESULT_KEYS = ['result', 'verdict', 'report_path', 'findings_path', 'html_path', 'counts', 'open_points', 'decision', 'pending', 'reason'];
const DECISION_KEYS = ['kind', 'findings_file', 'resume_token'];
const TOKEN_KEYS = ['cycle', 'snapshot'];

export const IMPLEMENTATION_RESULTS = ['done', 'needs_decision', 'waiting', 'unavailable'];
export const IMPLEMENTATION_KINDS = ['groups', 'budget'];
const IMPLEMENTATION_KEYS = ['result', 'work_log_path', 'summary', 'decision', 'pending', 'reason'];
const SUMMARY_KEYS = ['groups_done', 'groups_total', 'models', 'test_suite', 'docs_changed', 'standard_candidates', 'stopped'];
const IMPLEMENTATION_DECISION_KEYS = ['kind', 'questions_file', 'wave'];
/** Where the run's work log lives: its presence means the waves have begun. */
const WORK_LOG = `${IMPLEMENTATION}/work-log.md`;

/**
 * The stopping question a verification loop declares, under one of two ids
 * with the same answer labels — `verification-go-on` when the recommended
 * answer leaves the loop with a warning or critical open — and how its
 * answers read.
 */
export const STOP_QUESTION = 'verification-fix-loop';
export const GO_ON_QUESTION = 'verification-go-on';
const STOP_ANSWERS = [[/^one more/i, 'more'], [/^continue/i, 'continue'], [/^stop/i, 'stop']];

/**
 * The rounds a run may grant itself in one attempt by answering the stopping
 * question "One more round" under its own policy: as many as the loop's
 * automatic budget of re-checks, and as the follow-up rounds a node may send
 * after its first request (`ROUNDS_MAX` less the first). Past them, and
 * whenever the last round made no progress, a person decides.
 */
export const SELF_ROUNDS_MAX = 2;
/** The triage a stopping question carries once the run may grant itself no more rounds. */
const PERSON_ONLY = { version: 1, class: 'approve' };

/** The suffix of a reviewing node's declared finding question id. */
const FINDINGS_SUFFIX = '-findings';

/** An agent's id in that record: a short slug, `group-3`, `review-code-risk`, `fix-2-1`. */
const AGENT_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** The loop's own files, which no agent's output may name: a record clears its output. */
const LOOP_FILE = /^(runner-result\.json|in-flight\.json|decisions-\d+\.json)$/;

const isLine = value => typeof value === 'string' && value.trim() !== '' && !/[\r\n]/.test(value);
const isCount = value => Number.isInteger(value) && value >= 0;

// ---------------------------------------------------------------------------
// runner-result
// ---------------------------------------------------------------------------

/** Check, stamp and write the runner's result: `{ok, file, result}`. */
export function runnerResult({ state, node, document, runner = VERIFICATION }) {
  const run = runningNode(state, node, 'runner-result');
  if (!run.ok) return run;
  const implementation = runner === IMPLEMENTATION;
  const fault = (implementation ? implementationFault : resultFault)(document, run.runDir);
  if (fault !== null) {
    return refuse('runner-result-invalid',
      `the result in the patch file breaks the ${runner} runner's result shape at ${fault}. Nothing was written. `
      + 'Correct that field and send the whole result again');
  }
  // Asked for here, where the check can still say it, and never of a result read back.
  const points = implementation || document.result !== 'verdict' ? null
    : pointsFault(document.open_points, { findings: findingsIn(run.doc), summary: run.doc.node_summaries?.[node], step: run.doc.workflow.nodes[node], recorded: openWords(run.doc) });
  if (points !== null) {
    return refuse('runner-result-invalid',
      `the result in the patch file breaks the ${runner} runner's result shape at ${points.at}: ${points.why}. Nothing was written. `
      + 'Correct that and send the whole result again');
  }
  const dir = path.join(run.runDir, runner);
  const agents = attemptAgents(dir, node, run.attempt);
  if (document.result === 'waiting') {
    const unknown = document.pending.filter(id => !Object.hasOwn(agents, id));
    if (unknown.length) {
      return refuse('runner-result-invalid',
        `the waiting result's pending names ${unknown.join(', ')}, which no in-flight record of this attempt holds. Nothing was written. `
        + 'Record each agent with in-flight --record before it is sent, then send the whole result again naming only those still out');
    }
    // A result never says less than the files: an agent whose output is on
    // disk, that ended, or whose group the work log records, is back, and
    // waiting on it would hold the node on work that has already landed.
    const isBack = backTest(run.runDir, runner);
    const back = document.pending.filter(id => isBack(id, agents[id]));
    if (back.length) {
      return refuse('runner-result-invalid',
        `the waiting result's pending names ${back.join(', ')}, which ${back.length === 1 ? 'is' : 'are'} already back: its output is written, it ended or the work log records its group. Nothing was written. `
        + 'Take each one in first, then send waiting naming only the agents still out, or go on when none is');
    }
  }
  const out = outstanding(run.runDir, agents, run.cycle, runner);
  if (document.result === 'unavailable' && out.length) {
    return refuse('runner-result-invalid',
      `the result is unavailable while ${out.map(each => each.id).join(', ')} of this session ${out.length === 1 ? 'is' : 'are'} still out. Nothing was written. `
      + 'unavailable means the runner could not run; with agents still out, send result waiting with pending naming them, and the node waits for them');
  }
  const where = implementation
    ? { pass: attemptDecisions(dir, node, run.attempt).length + 1 }
    : { cycle: run.cycle };
  const stamped = { node, attempt: run.attempt, ...where, ...document };
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, RESULT_FILE);
  writeJson(file, stamped);
  return { ok: true, file: relative(run.runDir, file), result: stamped, errors: [], warnings: [] };
}

/** The first field of `doc` that breaks the result shape, or null. */
export function resultFault(doc, runDir) {
  if (!isPlainObject(doc)) return '(root)';
  const extra = Object.keys(doc).find(key => !RESULT_KEYS.includes(key));
  if (extra !== undefined) return extra;
  if (!RESULTS.includes(doc.result)) return 'result';
  for (const key of ['report_path', 'findings_path', 'html_path']) {
    if (Object.hasOwn(doc, key) && doc[key] !== null && !insideRun(doc[key], runDir)) return key;
  }
  if (Object.hasOwn(doc, 'counts')) {
    if (!isPlainObject(doc.counts)) return 'counts';
    const bad = Object.keys(doc.counts).find(key => !COUNT_KEYS.includes(key)) ?? COUNT_KEYS.find(key => !isCount(doc.counts[key]));
    if (bad !== undefined) return `counts.${bad}`;
  }
  if (Object.hasOwn(doc, 'reason') && !isLine(doc.reason)) return 'reason';
  if (doc.result === 'verdict') {
    if (!VERDICTS.includes(doc.verdict)) return 'verdict';
    if (typeof doc.report_path !== 'string') return 'report_path';
    if (Object.hasOwn(doc, 'decision')) return 'decision';
    const points = Object.hasOwn(doc, 'open_points') ? shapeFault(doc.open_points) : null;
    if (points !== null) return `${points.at}: ${points.why}`;
  } else if (Object.hasOwn(doc, 'verdict')) {
    return 'verdict';
  } else if (Object.hasOwn(doc, 'open_points')) {
    return 'open_points';
  }
  if (doc.result === 'needs_decision') {
    const decision = doc.decision;
    if (!isPlainObject(decision)) return 'decision';
    const unknown = Object.keys(decision).find(key => !DECISION_KEYS.includes(key));
    if (unknown !== undefined) return `decision.${unknown}`;
    if (!DECISION_KINDS.includes(decision.kind)) return 'decision.kind';
    const file = decision.findings_file ?? null;
    if (file === null ? decision.kind === 'findings' : !insideRun(file, runDir)) return 'decision.findings_file';
    const token = decision.resume_token;
    if (!isPlainObject(token)) return 'decision.resume_token';
    const tokenKey = Object.keys(token).find(key => !TOKEN_KEYS.includes(key));
    if (tokenKey !== undefined) return `decision.resume_token.${tokenKey}`;
    if (!Number.isInteger(token.cycle) || token.cycle < 1) return 'decision.resume_token.cycle';
    if (Object.hasOwn(token, 'snapshot') && token.snapshot !== null && !isLine(token.snapshot)) return 'decision.resume_token.snapshot';
  } else if (Object.hasOwn(doc, 'decision')) {
    return 'decision';
  }
  if (pendingFault(doc)) return 'pending';
  if (doc.result === 'unavailable' && !isLine(doc.reason)) return 'reason';
  return null;
}

/** The first field of an implementation result that breaks its shape, or null. */
export function implementationFault(doc, runDir) {
  if (!isPlainObject(doc)) return '(root)';
  const extra = Object.keys(doc).find(key => !IMPLEMENTATION_KEYS.includes(key));
  if (extra !== undefined) return extra;
  if (!IMPLEMENTATION_RESULTS.includes(doc.result)) return 'result';
  if (Object.hasOwn(doc, 'work_log_path') && doc.work_log_path !== null && !insideRun(doc.work_log_path, runDir)) return 'work_log_path';
  if (Object.hasOwn(doc, 'reason') && !isLine(doc.reason)) return 'reason';
  if (doc.result === 'done') {
    if (typeof doc.work_log_path !== 'string') return 'work_log_path';
    const fault = summaryFault(doc.summary);
    if (fault !== null) return fault;
  } else if (Object.hasOwn(doc, 'summary')) {
    return 'summary';
  }
  if (doc.result === 'needs_decision') {
    const decision = doc.decision;
    if (!isPlainObject(decision)) return 'decision';
    const unknown = Object.keys(decision).find(key => !IMPLEMENTATION_DECISION_KEYS.includes(key));
    if (unknown !== undefined) return `decision.${unknown}`;
    if (!IMPLEMENTATION_KINDS.includes(decision.kind)) return 'decision.kind';
    if (!insideRun(decision.questions_file, runDir) || questionsOf(decision.questions_file, runDir) === null) return 'decision.questions_file';
    if (!Number.isInteger(decision.wave) || decision.wave < 1) return 'decision.wave';
  } else if (Object.hasOwn(doc, 'decision')) {
    return 'decision';
  }
  if (pendingFault(doc)) return 'pending';
  if (doc.result === 'unavailable' && !isLine(doc.reason)) return 'reason';
  return null;
}

/** Whether `pending` breaks the shape: a waiting result's agent ids, absent from any other. */
function pendingFault(doc) {
  if (doc.result !== 'waiting') return Object.hasOwn(doc, 'pending');
  const { pending } = doc;
  return !Array.isArray(pending) || pending.length === 0 || !pending.every(id => typeof id === 'string' && AGENT_ID.test(id))
    || new Set(pending).size !== pending.length;
}

/** The first field of a `done` summary that breaks its shape, or null. */
function summaryFault(summary) {
  if (!isPlainObject(summary)) return 'summary';
  const at = key => `summary.${key}`;
  const extra = Object.keys(summary).find(key => !SUMMARY_KEYS.includes(key));
  if (extra !== undefined) return at(extra);
  for (const key of ['groups_done', 'groups_total']) if (!isCount(summary[key])) return at(key);
  if (summary.groups_done > summary.groups_total) return at('groups_done');
  for (const key of ['models', 'test_suite']) if (!isLine(summary[key])) return at(key);
  for (const key of ['docs_changed', 'standard_candidates']) {
    if (!Array.isArray(summary[key]) || !summary[key].every(isLine)) return at(key);
  }
  if (summary.stopped !== null && !isLine(summary.stopped)) return at('stopped');
  return null;
}

/** A decision's question set as the engine reads it, or null when it cannot be asked. */
function questionsOf(file, runDir) {
  const checked = checkSet(readJson(path.resolve(runDir, file)));
  return checked.ok ? checked.set.questions : null;
}

// ---------------------------------------------------------------------------
// runner-step
// ---------------------------------------------------------------------------

/** What the node running a loop does next: `{ok, step, file?}`. */
export function runnerStep({ state, node, answered = false, runner = VERIFICATION }) {
  const run = runningNode(state, node, 'runner-step');
  if (!run.ok) return run;
  const warnings = [];
  const ok = (step, extra = {}) => ({ ok: true, step: runner === IMPLEMENTATION ? withFacts(step, run, node) : step, ...extra, errors: [], warnings });
  const delegation = isPlainObject(run.doc.orchestrator?.options?.delegation) ? run.doc.orchestrator.options.delegation : null;
  if (frozenOnCopilot(delegation)) return ok({ next: 'inline', reason: COPILOT_REASON });
  if (delegation?.mode !== 'nested') return ok({ next: 'inline', reason: inlineReason(delegation) });
  const next = (runner === IMPLEMENTATION ? implementationStep : verificationStep)({ run, node, answered, warnings, ok });
  // A runner sent back to continue from the files while an agent it sent is
  // still out would send a second one onto the same work: wait for it instead.
  if (next.ok && next.step.next === 'dispatch' && typeof next.step.resume === 'string') {
    const out = outstanding(run.runDir, attemptAgents(path.join(run.runDir, runner), node, run.attempt), run.cycle, runner);
    if (out.length) return ok({ next: 'wait', pending: out.map(({ id, agent, output }) => ({ id, agent, output })) });
  }
  return next;
}

/**
 * An implementation step that starts or continues the waves, with the two facts
 * the loop needs beside it, each only where it is not the usual one: `plan`,
 * the run's plan when it is not at the fixed path, and `closing_suite` when the
 * closing run of the full suite may be left out (`closing-suite.mjs`).
 */
function withFacts(step, { doc, runDir }, node) {
  if (step.next !== 'dispatch' && step.next !== 'inline') return step;
  const plan = planPathOf(doc);
  const suite = closingSuite({ doc, runDir, node });
  return { ...step, ...(plan === DEFAULT_PLAN ? {} : { plan }), ...(suite === null ? {} : { closing_suite: suite }) };
}

/** Verification's next step, from `verification_context` and the cycle files. */
function verificationStep({ run, node, answered, warnings, ok }) {
  const { doc, runDir, attempt } = run;
  const context = isPlainObject(doc.verification_context) ? doc.verification_context : {};
  const recorded = cycleIn(context);
  const own = context.node === node && Number(context.attempt) === attempt;
  const dir = path.join(runDir, VERIFICATION);
  const result = currentResult({ dir, runDir, node, attempt, warnings, fault: resultFault, stamp: 'cycle' });

  // Nothing of this attempt to act on: start, or continue from the cycle files.
  const fresh = recorded === null || (context.node === node && !own);
  if (result === null || (recorded !== null && result.cycle !== null && result.cycle < recorded)) {
    return ok({ next: 'dispatch', resume: fresh ? 'fresh' : 'auto' });
  }
  if (result.result === 'unavailable') return ok({ next: 'unavailable', reason: result.reason });
  if (result.result === 'waiting') return ok({ next: 'dispatch', resume: 'auto' });
  if (result.result === 'verdict') {
    const { verdict, report_path, findings_path = null, html_path = null, counts = null } = result;
    const undecided = latestStop(dir, node, attempt) === 'undecided' ? { undecided: true } : {};
    // The points the check named, for the step's risks to name: the writer puts on them what each holds up.
    const named = namedPoints(openPointsOf({ runDir, node, attempt, cycle: recorded }), { findings: findingsIn(doc), summary: doc.node_summaries?.[node] })
      .filter(point => point.first === undefined).map(({ name, risk }) => ({ point: name, risk }));
    return ok({ next: 'close', verdict, report_path, findings_path, html_path, counts, ...undecided, ...(named.length ? { open_points: named } : {}) });
  }

  const cycle = result.decision.resume_token.cycle;
  const decisionsFile = path.join(dir, DECISIONS_FILE(cycle));
  const resume = { cycle, decisions_file: relative(runDir, decisionsFile) };
  if (fs.existsSync(decisionsFile)) return ok({ next: 'dispatch', resume });
  const { kind } = result.decision;
  const findingsFile = result.decision.findings_file ?? null;
  const stopQuestion = kind !== 'findings';
  const findings = findingsOf(findingsFile, runDir, warnings);
  const ids = findings.map(item => item.id);
  const classes = doc.orchestrator?.classes_questions === true;
  // Whether the run may still answer "One more round" for itself: only after
  // a round that made progress (`budget`), and at most SELF_ROUNDS_MAX times.
  const selfMore = stopQuestion && kind === 'budget' && selfRounds(dir, node, attempt) < SELF_ROUNDS_MAX;
  // The warnings and criticals still open, read once a call and only when the
  // stopping question is put: `decide()` may collect and then take the defaults.
  let counts = null;
  const open = () => (counts ??= openCounts(result, runDir, warnings));
  // Nobody answered the stopping question: undecided while a warning or critical is open.
  const fallback = () => (open().critical + open().warning > 0 ? 'undecided' : 'continue');
  return decide({
    run, node, dir, answered, warnings,
    collect: round => {
      const { answers, stop, stopBy, stopAnswered } = answersOf(doc, node, attempt, round, findings, stopQuestion ? { fallback, classes, selfMore } : null, warnings);
      const change = changeOf(doc, node, attempt, round);
      return {
        body: { answers, stop, ...(stopQuestion ? { stop_by: stopBy } : {}), ...(change === null ? {} : { change }) },
        back: stopAnswered || change !== null || answers.some(item => item.answer !== null),
      };
    },
    defaults: () => ({
      answers: ids.map(id => ({ id, answer: null, by: 'default' })),
      stop: stopQuestion ? fallback() : null,
      ...(stopQuestion ? { stop_by: 'default' } : {}),
    }),
    write: body => {
      writeJson(decisionsFile, { node, attempt, cycle, kind, ...body });
      return ok({ next: 'dispatch', resume }, { file: resume.decisions_file });
    },
    ask: (asking, round) => ok({
      next: 'ask', cycle, kind, findings_file: findingsFile, stop_question: stopQuestion, asking, round,
      ...pastFirst(attempt), classes_questions: classes, ...(stopQuestion ? { open: open() } : {}),
      ...(stopQuestion && classes && kind === 'budget' && !selfMore ? { stop_triage: PERSON_ONLY } : {}),
    }),
  });
}

/**
 * The warnings and criticals a stopping point leaves open, `{critical,
 * warning}`: the result's counts; else the counts of the findings file the
 * result names; else a critical, with a warning — an unknown state never goes
 * on as is.
 */
function openCounts(result, runDir, warnings) {
  const pick = counts => (isPlainObject(counts) && isCount(counts.critical) && isCount(counts.warning)
    ? { critical: counts.critical, warning: counts.warning }
    : null);
  const own = pick(result.counts);
  if (own !== null) return own;
  const file = typeof result.findings_path === 'string' ? result.findings_path : null;
  const merged = file === null ? null : pick(readJson(path.resolve(runDir, file))?.counts);
  if (merged !== null) return merged;
  const missing = file === null
    ? 'the result carries no counts and names no findings file'
    : `neither the result nor ${file} carries the critical and warning counts`;
  warnings.push(`runner-counts-unread: ${missing}; read as a critical open`);
  return { critical: 1, warning: 0 };
}

/**
 * The stop the attempt's latest decisions file records, by cycle; null with no
 * file, or when the latest records no stop. Each file is read once.
 */
function latestStop(dir, node, attempt) {
  let latest = null;
  for (const { name, doc } of attemptDecisions(dir, node, attempt)) {
    // By number: a directory lists decisions-10.json before decisions-2.json.
    const cycle = Number(DECISIONS_NAME.exec(name)[1]);
    if (latest === null || cycle > latest.cycle) latest = { cycle, stop: typeof doc.stop === 'string' ? doc.stop : null };
  }
  return latest?.stop ?? null;
}

/** Implementation's next step, from its result, its decisions files and the work log. */
function implementationStep({ run, node, answered, warnings, ok }) {
  const { doc, runDir, attempt } = run;
  const dir = path.join(runDir, IMPLEMENTATION);
  const result = currentResult({ dir, runDir, node, attempt, warnings, fault: implementationFault, stamp: 'pass' });
  if (result === null) {
    return ok({ next: 'dispatch', resume: fs.existsSync(path.join(runDir, ...WORK_LOG.split('/'))) ? 'auto' : 'fresh' });
  }
  if (result.result === 'unavailable') return ok({ next: 'unavailable', reason: result.reason });
  if (result.result === 'waiting') return ok({ next: 'dispatch', resume: 'auto' });
  if (result.result === 'done') return ok({ next: 'close', work_log_path: result.work_log_path, summary: result.summary });

  // A result whose pass was never stamped cannot name its decisions file.
  if (result.pass === null) return ok({ next: 'dispatch', resume: 'auto' });
  const { pass } = result;
  const decisionsFile = path.join(dir, DECISIONS_FILE(pass));
  const resume = { pass, decisions_file: relative(runDir, decisionsFile) };
  if (fs.existsSync(decisionsFile)) return ok({ next: 'dispatch', resume });
  const { kind, questions_file: questionsFile } = result.decision;
  const questions = questionsOf(questionsFile, runDir) ?? [];
  return decide({
    run, node, dir, answered, warnings,
    collect: round => {
      const answers = questionAnswers(doc, node, attempt, round, questions);
      return { body: { answers }, back: answers.some(item => item.by !== 'default') };
    },
    defaults: () => ({ answers: questions.map(question => ({ id: question.id, answer: defaultLabel(question), by: 'default' })) }),
    write: body => {
      writeJson(decisionsFile, { node, attempt, pass, kind, ...body });
      return ok({ next: 'dispatch', resume }, { file: resume.decisions_file });
    },
    ask: (asking, round) => ok({
      next: 'ask', pass, kind, questions_file: questionsFile, asking, round,
      ...pastFirst(attempt), classes_questions: doc.orchestrator?.classes_questions === true,
    }),
  });
}

/**
 * Who answers a decision, the same for every runner: the answers the node just
 * recorded; under a driver that carries question sets, a request of the
 * attempt's rounds (once they are spent, the defaults); in session, the
 * person; where nobody can be asked, the policy's classing write, else the
 * defaults at once.
 */
function decide({ run, node, dir, answered, collect, defaults, write, ask, warnings }) {
  const { doc, attempt } = run;
  const summary = isPlainObject(doc.node_summaries?.[node]) ? doc.node_summaries[node] : {};
  const rounds = roundsAsked(summary.decisions, attempt);
  // The round whose answers this decision takes: the newest answered, when no
  // earlier decision of the attempt took it, else the one after theirs.
  const taken = roundsTaken(dir, node, attempt);
  const round = rounds > taken ? rounds : taken + 1;
  // The round a decision asked now is answered in: past every one answered or taken.
  const next = Math.max(rounds, taken) + 1;
  const stamped = body => write({ ...body, rounds_seen: rounds });
  const asking = form => ask(form, next);
  if (!questionSets(doc)) {
    const classes = doc.orchestrator?.classes_questions === true;
    if (answered) {
      // In session a person answers every decision: none of a later round
      // means the answers on the summary are an earlier decision's.
      if (canAsk(doc) && !classes && taken > 0 && rounds <= taken) {
        const at = attempt > 1 ? ` and attempt: ${attempt}` : '';
        warnings.push(`runner-answers-not-this-round: no answer of round ${next} is recorded, and the answers of round ${taken} and before were an earlier decision's; ask this decision and record each answer with round: ${next}${at}`);
        return asking('session');
      }
      return stamped(collect(round).body);
    }
    if (canAsk(doc)) return asking('session');
    return classes ? asking('none') : stamped(defaults());
  }
  if (answered) return stamped(collect(round).body);
  const seen = roundsSeen(dir, node, attempt);
  if (seen === null) return stamped(defaults());
  if (rounds > seen) {
    const collected = collect(rounds);
    if (collected.back) return stamped(collected.body);
  }
  return rounds >= ROUNDS_MAX ? stamped(defaults()) : asking('suspend');
}

/**
 * The attempt an ask prints beside its round: none in a node's first attempt,
 * where an answer with no `attempt` is already read as the first's.
 */
function pastFirst(attempt) {
  return attempt > 1 ? { attempt } : {};
}

/** How many stops of this attempt were a round the run granted itself. */
function selfRounds(dir, node, attempt) {
  return attemptDecisions(dir, node, attempt).filter(({ doc }) => doc.stop === 'more' && doc.stop_by === 'run').length;
}

/**
 * The most rounds any decisions file of this attempt saw answered, 0 with no
 * file, or null when a file of the attempt records no `rounds_seen`: written
 * before a node could ask more than once, it spent the attempt's one request.
 */
function roundsSeen(dir, node, attempt) {
  let seen = 0;
  for (const { doc } of attemptDecisions(dir, node, attempt)) {
    const value = doc.rounds_seen;
    if (!Number.isInteger(value) || value < 0) return null;
    seen = Math.max(seen, value);
  }
  return seen;
}

/**
 * The latest round an earlier decisions file of this attempt took: its
 * `rounds_seen`, or for a file written without one, its place among the
 * attempt's files by number (the first took round 1). Zero with no file. A
 * file that records a person's answer took a round even when its
 * `rounds_seen` says none: an earlier engine read an answer recorded with no
 * `attempt` in a later attempt as the first attempt's, counted no round, and
 * still took the answer.
 */
function roundsTaken(dir, node, attempt) {
  const files = attemptDecisions(dir, node, attempt)
    .map(({ name, doc }) => ({ number: Number(DECISIONS_NAME.exec(name)[1]), doc }))
    .sort((a, b) => a.number - b.number);
  let taken = 0;
  files.forEach(({ doc }, index) => {
    const seen = doc.rounds_seen;
    taken = Math.max(taken, Number.isInteger(seen) && seen >= 0 ? seen : index + 1, answeredBy(doc) ? 1 : 0);
  });
  return taken;
}

/** Whether a decisions file records an answer or a stop a person gave. */
function answeredBy(doc) {
  return doc.stop_by === 'operator' || (Array.isArray(doc.answers) && doc.answers.some(item => isPlainObject(item) && item.by === 'operator'));
}

/** Why a run keeps its loop in the main session, in one line. */
function inlineReason(delegation) {
  if (delegation === null) return 'the run recorded no delegation';
  if (isLine(delegation.reason)) return delegation.reason;
  return `delegation is ${delegation.mode ?? 'unset'} (${delegation.source ?? 'no source'})`;
}

/**
 * The result on disk when it is this node's, from this attempt and usable;
 * else null, with a warning for a file that is there but unusable. `stamp`
 * names where the loop stood when it was written: `cycle` or `pass`.
 */
function currentResult({ dir, runDir, node, attempt, warnings, fault, stamp }) {
  const file = path.join(dir, RESULT_FILE);
  if (!fs.existsSync(file)) return null;
  const doc = readJson(file);
  if (!isPlainObject(doc)) {
    warnings.push(`runner-result-unusable: ${relative(runDir, file)} is not JSON; the runner continues from the files`);
    return null;
  }
  const { node: of, attempt: at, [stamp]: where, ...result } = doc;
  if (of !== node || at !== attempt) return null;
  const broken = fault(result, runDir);
  if (broken !== null) {
    warnings.push(`runner-result-unusable: ${relative(runDir, file)} breaks the result shape at ${broken}; the runner continues from the files`);
    return null;
  }
  return { ...result, [stamp]: Number.isInteger(where) ? where : null };
}

/** The decision's findings, in its list's order; empty when there is none. */
function findingsOf(file, runDir, warnings) {
  if (file === null) return [];
  const doc = readJson(path.resolve(runDir, file));
  if (!isPlainObject(doc) || !Array.isArray(doc.findings)) {
    warnings.push(`runner-findings-unreadable: ${file} holds no findings list; its answers are not recorded`);
    return [];
  }
  return doc.findings.filter(item => isPlainObject(item) && typeof item.id === 'string');
}

/**
 * An answer as the option's label. A question set names its options
 * `option-1..n` and `accept-risk`, and an answer recorded by that id is read
 * as the label it stands for, so the runner always gets the words.
 */
function labelFor(finding, answer) {
  if (answer === ACCEPT_OPTION.id) return ACCEPT_OPTION.label;
  const match = /^option-([1-9]\d*)$/.exec(answer);
  const options = Array.isArray(finding?.options) ? finding.options : [];
  const option = match ? options[Number(match[1]) - 1] : null;
  return isPlainObject(option) && typeof option.label === 'string' ? option.label : answer;
}

/**
 * The answers of the round being decided to the decision's questions, from
 * the node summary. `stopping` is null when no stopping question was put, else `{fallback,
 * classes, selfMore}`: the stop when nobody answered it, whether the run's
 * policy classes questions, and whether the run may still grant itself a
 * round. The stop is the round's latest answer under either stopping id,
 * read by its label when a person gave it (or it names no `by`), or when the
 * writer classed it in a run that classes questions; an answer recorded by
 * default, or by the run without that classing, is nobody's and takes the
 * fallback, and so is a run's "One more round" once `selfMore` is false.
 * `stopBy` is who the stop is from: the answer's `by`, or `default`.
 */
function answersOf(doc, node, attempt, round, findings, stopping, warnings) {
  const decisions = roundAnswers(doc, node, attempt, round);
  const latest = id => decisions.filter(item => item.question_id === id).at(-1) ?? null;
  const answers = findings.map(finding => {
    const item = latest(`${node}${FINDINGS_SUFFIX}-${finding.id}`);
    const label = item === null ? null : labelOf(item);
    const answer = label === null ? null : labelFor(finding, label);
    return { id: finding.id, answer, by: answer === null ? 'default' : item.by ?? 'operator' };
  });
  let stop = null;
  let stopBy = null;
  let stopAnswered = false;
  if (stopping !== null) {
    const item = decisions.filter(entry => entry.question_id === STOP_QUESTION || entry.question_id === GO_ON_QUESTION).at(-1) ?? null;
    const label = item === null ? null : labelOf(item);
    stopAnswered = label !== null;
    const someone = item !== null && item.by !== 'default'
      && (item.by !== 'run' || (isClassedItem(item) && stopping.classes));
    stop = label !== null && someone ? stopOf(label, stopping.fallback, warnings) : null;
    // A label that reads as none of the answers took the fallback: nobody's.
    stopBy = stop === null || !STOP_ANSWERS.some(([pattern]) => pattern.test(label.trim())) ? 'default' : item.by ?? 'operator';
    if (stop === 'more' && stopBy === 'run' && !stopping.selfMore) {
      stop = null;
      stopBy = 'default';
      warnings.push(`runner-stop-self-bounded: the run answered "${label}" itself after a round without progress or past its ${SELF_ROUNDS_MAX} rounds; read as nobody's answer`);
    }
    if (stop === null) stop = stopping.fallback();
  }
  return { answers, stop, stopBy, stopAnswered };
}

/**
 * The answers of the round being decided to an implementation decision's
 * questions, from the node summary under each question's own id; a question
 * nobody answered in that round takes its default.
 */
function questionAnswers(doc, node, attempt, round, questions) {
  const decisions = roundAnswers(doc, node, attempt, round);
  return questions.map(question => {
    const item = decisions.filter(entry => entry.question_id === question.id).at(-1) ?? null;
    const label = item === null ? null : labelOf(item);
    if (label === null) return { id: question.id, answer: defaultLabel(question), by: 'default' };
    return { id: question.id, answer: optionLabel(question, label), by: item.by ?? 'operator' };
  });
}

/** A question's default as its option's label, or null when it names none. */
function defaultLabel(question) {
  if (!Object.hasOwn(question, 'default')) return null;
  const ids = Array.isArray(question.default) ? question.default : [question.default];
  return ids.map(id => optionLabel(question, id)).join(', ');
}

/** An answer recorded by an option's id, read as that option's label. */
function optionLabel(question, answer) {
  const option = question.options.find(each => each.id === answer);
  return option === undefined ? answer : option.label;
}

/**
 * The node summary's decisions of this attempt that name their question: an
 * item with no `attempt` is the first attempt's, as every reader of the state
 * reads it. The state writer stamps an answer given past a node's first
 * attempt, so an earlier attempt's answer is history here.
 */
function attemptAnswers(doc, node, attempt) {
  const summary = isPlainObject(doc.node_summaries?.[node]) ? doc.node_summaries[node] : {};
  return (Array.isArray(summary.decisions) ? summary.decisions : [])
    .filter(item => isPlainObject(item) && typeof item.question_id === 'string')
    .filter(item => (Object.hasOwn(item, 'attempt') ? attemptNumber(item) : 1) === attempt);
}

/**
 * The note of the change record of the round just answered — a change a person
 * asked for the whole finding set — or null when that round holds none. A
 * record of an earlier round of the attempt was handed over with that round's
 * decisions and applied already, so it is never sent again.
 */
function changeOf(doc, node, attempt, round) {
  const record = attemptAnswers(doc, node, attempt)
    .filter(item => isChangeRecord(item) && roundOf(item) === round).at(-1) ?? null;
  return record === null ? null : labelOf(record);
}

/** The round an answer was given in: its `round`, none read as the first. */
function roundOf(item) {
  const round = Number(item.round);
  return Number.isInteger(round) && round > 0 ? round : 1;
}

/**
 * The attempt's answers of `round`, and every item the classing write
 * recorded: it records the set the node sends at each stop afresh.
 */
function roundAnswers(doc, node, attempt, round) {
  return attemptAnswers(doc, node, attempt).filter(item => isClassedItem(item) || roundOf(item) === round);
}

/** The label a decision records as its answer. */
function labelOf(item) {
  const value = item.answer ?? item.decision ?? null;
  if (Array.isArray(value)) return value.length ? value.map(String).join(', ') : null;
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/**
 * The stopping question's answer as `more`, `continue` or `stop`; a label that
 * names none of them takes the fallback, `undecided` or `continue`.
 */
function stopOf(label, fallback, warnings) {
  const hit = STOP_ANSWERS.find(([pattern]) => pattern.test(label.trim()));
  if (hit) return hit[1];
  const stop = fallback();
  warnings.push(`runner-stop-unread: the stopping answer "${label}" names no round, continue or stop; read as ${stop}`);
  return stop;
}

/** The decisions files written for this node's attempt, each `{name, doc}`, read once. */
function attemptDecisions(dir, node, attempt) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names.filter(name => DECISIONS_NAME.test(name))
    .map(name => ({ name, doc: readJson(path.join(dir, name)) }))
    .filter(({ doc }) => isPlainObject(doc) && doc.node === node && doc.attempt === attempt);
}

// ---------------------------------------------------------------------------
// in-flight
// ---------------------------------------------------------------------------

/**
 * Record the agents a loop sends, attach the ids the host gave them, or mark
 * ones that ended without their output: `{ok, file, agents}`. Exactly one of
 * `record` (`[[id, output]]`), `agents` (`[[id, agent id]]`) or `ended`
 * (`[id]`) is given. A record is written before the agent is sent, stamped with
 * the calling session, and clears the agent's stale output, so an output on
 * disk always answers the latest dispatch. In verification only the same
 * cycle's stale output is cleared: a file an earlier cycle left is kept, and
 * the record holds its fingerprint (`kept`), so the output counts as written
 * only once the file changes. A file of another node or attempt is replaced,
 * not merged.
 */
export function inFlight({ state, node, runner = VERIFICATION, record = null, agents = null, ended = null }) {
  const run = runningNode(state, node, 'in-flight');
  if (!run.ok) return run;
  const invalid = message => refuse('in-flight-invalid', `${message}. Nothing was written. Correct the flag and run the call again`);
  const given = [record, agents, ended].filter(each => each !== null);
  if (given.length !== 1) return invalid('in-flight takes exactly one of --record, --agents or --ended');
  const dir = path.join(run.runDir, runner);
  const recorded = attemptAgents(dir, node, run.attempt);

  if (record !== null) {
    if (!record.length) return invalid('--record names no agent; give each as <id>:<output>');
    for (const [id, output] of record) {
      if (!AGENT_ID.test(id ?? '')) return invalid(`--record names the agent "${id}"; an id is a lowercase slug such as group-3 or review-code-risk`);
      const fault = outputFault(output, run.runDir, runner);
      if (fault) return invalid(`--record gives ${id} the output "${output}", which ${fault}`);
    }
    const session = hostSession();
    const pid = hostProcess();
    const cycle = runner === VERIFICATION ? run.cycle : null;
    const before = { ...recorded };
    const tree = record.some(([, output]) => output === BUILD_SUITE_RESULTS) ? filesNow(run) : null;
    for (const [id, output] of record) {
      const kept = cycle === null ? null : keptFile(run.runDir, output, before, cycle);
      if (kept === null) fs.rmSync(path.resolve(run.runDir, output), { force: true });
      recorded[id] = {
        output, session, ...(pid === null ? {} : { host_pid: pid }), dispatched: stamp(), agent: null,
        ...(cycle === null ? {} : { cycle }), ...(kept === null ? {} : { kept }),
        ...(tree === null || output !== BUILD_SUITE_RESULTS ? {} : { tree }),
      };
    }
  } else {
    const ids = agents !== null ? agents.map(([id]) => id) : ended;
    const unknown = ids.filter(id => !Object.hasOwn(recorded, id));
    if (unknown.length) return invalid(`${unknown.join(', ')} ${unknown.length === 1 ? 'has' : 'have'} no in-flight record in this attempt; record an agent with --record before it is sent`);
    if (agents !== null) {
      const bad = agents.find(([, agent]) => !isLine(agent ?? '') || /[\s,]/.test(agent));
      if (bad) return invalid(`--agents gives ${bad[0]} the agent id "${bad[1] ?? ''}"; give it as the host printed it`);
      for (const [id, agent] of agents) recorded[id].agent = agent;
    } else {
      for (const id of ended) recorded[id].ended = true;
    }
  }
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, IN_FLIGHT_FILE);
  writeJson(file, { node, attempt: run.attempt, agents: recorded });
  return { ok: true, file: relative(run.runDir, file), agents: recorded, errors: [], warnings: [] };
}

/**
 * The project's files as they stand, as a git tree id, or null where git
 * cannot say: no repository, no commit, or a snapshot that failed. Seeded from
 * the run's start commit, as the review brief's own snapshot is.
 */
function filesNow({ doc, runDir }) {
  const repo = repoOf(projectRootOfTask(runDir));
  if (repo === null) return null;
  const base = commitOf(repo, doc.task?.base_commit?.sha ?? 'HEAD') ?? commitOf(repo, 'HEAD');
  if (base === null) return null;
  const taken = snapshot(repo, base, { fallback: path.join(runDir, VERIFICATION, SNAPSHOT_OBJECTS) });
  return taken.ok ? taken.tree : null;
}

/** Why an agent's output cannot be recorded, or null: it lies in the loop's folder and is none of its own files. */
function outputFault(output, runDir, runner) {
  if (!insideRun(output, runDir)) return 'is not a path inside the run';
  const rel = path.relative(path.join(runDir, runner), path.resolve(runDir, output));
  if (rel === '' || rel.split(path.sep)[0] === '..' || path.isAbsolute(rel)) return `is not inside the run's ${runner}/ folder`;
  if (LOOP_FILE.test(rel)) return 'is one of the loop\'s own files';
  return null;
}

/**
 * The fingerprint of a file at `output` that a record keeps instead of
 * deleting, or null when the file is to be cleared or there is none. A file
 * is the same cycle's stale output when a record of this cycle names it and
 * that record did not keep it untouched; any other file is an earlier
 * cycle's, and a re-check's full report or the last suite results are never
 * deleted.
 */
function keptFile(runDir, output, records, cycle) {
  const stat = fingerprint(path.resolve(runDir, output));
  if (stat === null) return null;
  const same = Object.values(records).filter(entry => entry.output === output && entry.cycle === cycle);
  if (same.length && !same.some(entry => unchanged(stat, entry.kept))) return null;
  return stat;
}

/** A file's size and modification time, or null when there is no file. */
function fingerprint(file) {
  try {
    const stat = fs.statSync(file);
    return stat.isFile() ? { size: stat.size, mtime_ms: stat.mtimeMs } : null;
  } catch {
    return null;
  }
}

/** Whether a file's fingerprint is the one a record kept. */
function unchanged(stat, kept) {
  return isPlainObject(kept) && kept.size === stat.size && kept.mtime_ms === stat.mtime_ms;
}

/** Whether an agent's output is written: the file is there, and is not the earlier file its record kept. */
function written(file, kept) {
  const stat = fingerprint(file);
  return stat !== null && !unchanged(stat, kept);
}

/** The agents recorded for this node's attempt, by id; empty for a file of another node or attempt. */
function attemptAgents(dir, node, attempt) {
  const doc = readJson(path.join(dir, IN_FLIGHT_FILE));
  if (!isPlainObject(doc) || doc.node !== node || doc.attempt !== attempt || !isPlainObject(doc.agents)) return {};
  return Object.fromEntries(Object.entries(doc.agents).filter(([id, entry]) => AGENT_ID.test(id) && isPlainObject(entry)));
}

/**
 * The recorded agents still out: sent by this session, so alive while it is,
 * from this host process when the host names one, in the current cycle, and
 * not back (`backTest`). A record of another session, or one the host named no
 * session for, is not waited for: its agents went with that session. Nor is
 * one an earlier host process sent — a session resumed after its process
 * ended keeps its id, but a background agent lives in the process that sent it
 * and went with it. Nor is a record of an earlier verification cycle: a cycle
 * starts only once the last one's agents are back, and its output may be a
 * name the agent never wrote, or a file a later record shares.
 */
function outstanding(runDir, agents, cycle, runner) {
  const session = hostSession();
  if (session === null) return [];
  const pid = hostProcess();
  const sameProcess = entry => pid === null || !Number.isInteger(entry.host_pid) || entry.host_pid === pid;
  const current = entry => !Number.isInteger(entry.cycle) || cycle === null || entry.cycle === cycle;
  const isBack = backTest(runDir, runner);
  return Object.entries(agents)
    .filter(([, entry]) => entry.session === session && typeof entry.output === 'string')
    .filter(([, entry]) => sameProcess(entry) && current(entry))
    .filter(([id, entry]) => !isBack(id, entry))
    .map(([id, entry]) => ({ id, agent: typeof entry.agent === 'string' ? entry.agent : null, output: entry.output }));
}

/**
 * Whether a recorded agent is back, as `(id, entry) => boolean`: it was marked
 * ended, its output is written, or — an implementation group — the work log
 * records the group complete or reverted after the record's dispatch.
 * The last is the loop's own record of a group it took in, so a group taken
 * in from a reply whose report never reached disk, and whose loop then
 * stopped, is never waited on again.
 */
function backTest(runDir, runner) {
  const logged = runner === IMPLEMENTATION ? loggedGroups(runDir) : new Map();
  return (id, entry) => {
    if (entry.ended === true) return true;
    if (typeof entry.output === 'string' && written(path.resolve(runDir, entry.output), entry.kept)) return true;
    const group = GROUP_ID.exec(id);
    const sent = Date.parse(entry.dispatched);
    const at = group === null ? undefined : logged.get(groupSlug(group[1]));
    return at !== undefined && Number.isFinite(sent) && at > sent;
  };
}

/** An implementation agent's id: `group-<slug>`, the group id lower-cased with each dot a hyphen (`group-m-1`). */
const GROUP_ID = /^group-([a-z0-9-]+)$/;

/** A work-log heading recording a group taken in: `## <time> - Group <id> Complete (wave K)`, or Reverted. */
const LOGGED_GROUP = new RegExp(`^##\\s+(.+?)\\s+-\\s+Group (${GROUP_ID_PATTERN}) (?:Complete|Reverted) \\(wave\\b`, 'gim');

/** The latest time the work log records each group complete or reverted, by the group's slug; empty without a log. */
function loggedGroups(runDir) {
  let text;
  try {
    text = fs.readFileSync(path.join(runDir, ...WORK_LOG.split('/')), 'utf8');
  } catch {
    return new Map();
  }
  const latest = new Map();
  for (const match of text.matchAll(LOGGED_GROUP)) {
    const at = Date.parse(match[1]);
    const group = groupSlug(match[2]);
    if (Number.isFinite(at) && !(latest.get(group) >= at)) latest.set(group, at);
  }
  return latest;
}

/** The environment variable each host names its own process in; a host missing here names none. */
const PROCESS_ENV = { claude: 'CLAUDE_PID', copilot: 'CLAUDE_PID', opencode: 'MAISTER_OPENCODE_PID' };

/**
 * The host process this call runs under, as `host` names it, or null. The
 * host is this copy's stamp unless a caller names another. Only that host's
 * own variable is read: Codex names no process, so an inherited `CLAUDE_PID`
 * is never read there.
 * opencode names none either: the plugin module stamps the server's process
 * id into every shell it starts as `MAISTER_OPENCODE_PID`.
 */
export function hostProcess(env = process.env, host = SHIPPED_HOST) {
  const name = PROCESS_ENV[host];
  const value = name === undefined ? NaN : Number(env[name]);
  return Number.isInteger(value) && value > 0 ? value : null;
}

// ---------------------------------------------------------------------------
// shared
// ---------------------------------------------------------------------------

/** The state, the node and its attempt, or the refusal of `verb`. */
function runningNode(state, node, verb) {
  let doc;
  try {
    doc = parse(fs.readFileSync(state, 'utf8'));
  } catch (err) {
    return refuse(`${verb}-state-unreadable`,
      `${state} cannot be read as a state document: ${err.message}. Nothing was written. Point --state at the run's orchestrator-state.yml`);
  }
  const nodes = isPlainObject(doc.workflow?.nodes) ? doc.workflow.nodes : {};
  const entry = Object.hasOwn(nodes, node) && isPlainObject(nodes[node]) ? nodes[node] : null;
  if (entry === null || entry.kind === 'gate') {
    return refuse(`${verb}-unknown-node`,
      `--node=${node} ${entry === null ? 'names no node of this run' : 'is a gate'}. Nothing was written. Name the node that runs the loop`);
  }
  if ((entry.status ?? 'pending') !== 'running') {
    return refuse(`${verb}-not-running`,
      `--node=${node} is ${JSON.stringify(entry.status ?? 'pending')}, and only a running node hands its loop to a runner. Nothing was written. `
      + 'Start the node through write-state first, or name the one that is running');
  }
  const context = isPlainObject(doc.verification_context) ? doc.verification_context : {};
  return { ok: true, doc, runDir: path.dirname(path.resolve(state)), attempt: attemptOf(entry), cycle: cycleIn(context) };
}

/** `verification_context.cycle` as a whole number, or null. */
function cycleIn(context) {
  const value = Number(context.cycle);
  return context.cycle !== undefined && context.cycle !== null && Number.isInteger(value) && value > 0 ? value : null;
}

/** Whether `given` is a path that resolves inside the run directory. */
function insideRun(given, runDir) {
  if (typeof given !== 'string' || given.trim() === '' || path.isAbsolute(given)) return false;
  const rel = path.relative(runDir, path.resolve(runDir, given));
  return rel !== '' && rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel);
}

function relative(runDir, file) {
  return path.relative(runDir, file).split(path.sep).join('/');
}

function refuse(code, message) {
  return { ok: false, errors: [{ code, message: `${code}: ${message}` }], warnings: [] };
}
