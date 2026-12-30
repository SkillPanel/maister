/**
 * A gate's revise option, carried out: the one write that sends a run back.
 *
 * Why a verb rather than a patch the model composes. A revise resets every node
 * between the option's `reruns` node and the gate, and which nodes those are is
 * a fact of the graph — the same kind of fact the gate brief's `Next:` line is,
 * and for the same reason the model is not asked to derive it by hand. The
 * ceiling is another: the engine counts revisions, so the engine refuses the one
 * past it. And the write must be whole — every node of the stretch pending, its
 * clocks and values gone, each attempt counted and the operator's note recorded
 * on the gate — because a run caught halfway through a hand-built reset has a
 * stretch that is partly re-run and partly not, with nothing saying which.
 *
 * What it reads. The state file alone. The edges are the frozen node lines'
 * `needs`, and where each revise option sends the run is the gate line's
 * `reruns`, which the freeze recorded — so a revise works on a run whose
 * definition has changed since it started, which is when an operator most
 * wants one. The definition is never re-read.
 *
 * What it writes. One `write-state` transaction through the writer's own
 * reset: every node of the stretch `pending`, its `started`, `completed` and
 * `values` removed, its `attempt` one higher; the gate's decision — the option,
 * who answered and when, the attempt it was taken at, its target and the note —
 * appended to the gate's summary. The writer derives `orchestrator.completed_phases`
 * from the reset statuses, so the phases the stretch owned leave it with no
 * key of this patch's. The dashboard is re-projected by that write.
 * Nothing downstream of the gate is touched, and nothing beside the stretch.
 *
 * The reserved closing checkpoint `held-approval` is revised by its own rule
 * (`heldApprovalRevise`): it is no node of the frozen graph, so its stretch is
 * the owning node and everything downstream of it, and its revisions are
 * counted off its summary.
 *
 * The refusals, each leaving the file exactly as it was: `revise-not-a-gate`,
 * `revise-option-unknown`, `revise-note-missing`, `revise-gate-not-current`,
 * `revise-budget-exhausted` and `revise-stretch-has-subrun` (a sub-run already started),
 * plus `state-unreadable`
 * and any refusal of the writer itself, passed through.
 *
 * Before that write, once every refusal check has passed, the attempt being
 * answered is kept under `gates/attempts/` (`keepAttempt`): the request and
 * the stretch's explainers as they were, which the reset is about to replace.
 *
 * Pure but for the copies and the one write: no stdio. Returns what `writeState` returns, and
 * `revision` beside it on success. Zero dependencies, `node:` builtins only.
 */

import fs from 'node:fs';
import path from 'node:path';
import { parse, isPlainObject } from './state-read.mjs';
import { UNKNOWN_GIVER, answerVia, attemptOf, drivenAnswerOf, explainerState, givenInDriver, operatorName, writeState } from './state.mjs';
import { withStateLock } from './state-lock.mjs';
import { downstreamOf, reviseStretch } from './graph.mjs';
import { atClose, heldApprovalBefore } from './gate-brief.mjs';
import {
  HELD_APPROVAL, REVISE_PREFIX, REVISION_CEILING, frozenIds, heldApprovalBlockers, heldApprovalCurrent, heldApprovalFolded, heldApprovalOptions, heldRevisions, startedSubrun, gateHeldRevises, isAppliedHeldRevise,
} from './question-triage.mjs';
import { compareStamps, gateAnswer, isPlaceholderName, noteLines, provenanceOf, revisionAttempt, withPersonActor, withProvenance } from './items.mjs';
import { longNote } from './change-replies.mjs';
import { isChoicesAnswer } from './open-choices.mjs';
import * as canonical from '../../../../lib/canonical.mjs';
import { shellPath } from '../../../../lib/shell-path.mjs';

/** The revise safety limit every gate shares, kept in `question-triage.mjs`. */
export { REVISION_CEILING };

/** Statuses a gate's needs may hold for the gate to be the run's current question. */
const SETTLED = new Set(['completed', 'skipped']);

/** Statuses of a gate still waiting for its answer, in the one turn it is asked. */
const ASKING = new Set(['pending', 'running']);

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

/**
 * Send the run whose state file is `state` back from the gate `node` by its
 * revise option `option`. `input` is the patch file's document: `{note,
 * answered_by?, at?, via?}` — `at` the answer's stamp when a driver carried one,
 * the writer's own clock otherwise; `via` how the answer reached the run, when
 * the caller knows it; a driver's answer on disk gives all three first
 * (`decisionOf`) — and any provenance the answer carried
 * (`PROVENANCE_KEYS`), recorded on the decision.
 *
 * The checkpoint's decisions are built from the state as read here and replace
 * the ones it holds, so the run's lock is held from that read to the write.
 */
export function gateRevise(args) {
  // Asks git, and is kept for the process: never under the lock.
  operatorName(path.dirname(args.state));
  return withStateLock(args.state, () => revised(args));
}

/** `gateRevise` under the run's lock. */
function revised({ state, node, option, input }) {
  if (node === HELD_APPROVAL) return heldApprovalRevise({ state, option, input });
  let doc;
  try {
    doc = parse(fs.readFileSync(state, 'utf8'));
  } catch (err) {
    return refuse('state-unreadable', `${state} cannot be read as a state document: ${err.message}`);
  }
  const recorded = isPlainObject(doc.workflow) && isPlainObject(doc.workflow.nodes) ? doc.workflow.nodes : {};
  const entry = id => (Object.hasOwn(recorded, id) && isPlainObject(recorded[id]) ? recorded[id] : {});

  const gate = entry(node);
  if (gate.kind !== 'gate') {
    return refuse('revise-not-a-gate',
      `--node=${node} names ${Object.hasOwn(recorded, node) ? `a node this run recorded as ${JSON.stringify(gate.kind ?? null)}` : 'no node of this run'}, `
      + 'not a gate. Nothing was written. Name the gate whose revise option the operator chose');
  }
  // Its own revise options, then the revise of each step holding a choice for
  // approval behind it (`gateHeldRevises`).
  const targets = { ...(isPlainObject(gate.reruns) ? gate.reruns : {}) };
  for (const held of gateHeldRevises(doc, node)) targets[held.id] = held.reruns;
  if (!Object.hasOwn(targets, option) || typeof targets[option] !== 'string') {
    const offered = Object.keys(targets);
    return refuse('revise-option-unknown',
      `the gate ${node} has no revise option ${JSON.stringify(option)}; `
      + (offered.length ? `its revise options are ${offered.join(', ')}` : 'it offers no revise option')
      + '. Nothing was written. A continue or a stop is recorded as an ordinary answer, never through gate-revise');
  }
  const reruns = targets[option];

  const decisions = decisionsOf(doc, node);
  const latest = gateAnswer(decisions);
  // The driven fold records the answer as any answer is recorded — the gate
  // completed, the option on its summary — before the shell is open again; this
  // is the write that follows it. Recognised by the gate's answer naming the
  // option with no attempt yet.
  const folded = gate.status === 'completed' && isPlainObject(latest) && latest.option === option
    && !Object.hasOwn(latest, 'attempt');

  const { answer, note, refusal } = noteOf(input, folded ? latest.note : null);
  if (refusal) return refusal;
  const unrecorded = notRecorded({ doc, state, node, option });
  if (unrecorded) return unrecorded;
  const why = notCurrent(doc, recorded, entry, node, gate, folded);
  if (why) {
    return refuse('revise-gate-not-current',
      `the gate ${node} is not the question this run is asking: ${why}. Nothing was written. A revise answers the gate `
      + 'the run is at; ask that gate, or resume the run, and use its revise option there');
  }

  // The times the gate was only asked again for an open choice spend no revise.
  const attempt = revisionAttempt(gate);
  if (attempt > REVISION_CEILING) {
    return refuse('revise-budget-exhausted',
      `the gate ${node} has been revised ${REVISION_CEILING} times, its safety ceiling: no revises are left at this checkpoint. `
      + 'Nothing was written. Ask the gate again with its continue and stop options only — the gate brief no longer offers the revise');
  }

  const ids = Object.keys(recorded);
  const needsOf = id => (Array.isArray(entry(id).needs) ? entry(id).needs.map(String) : []);
  const stretch = reviseStretch({ ids, needsOf, reruns, gate: node });
  const subrun = stretch.find(id => startedSubrun(entry(id)));
  if (subrun) {
    return refuse('revise-stretch-has-subrun',
      `the stretch from ${reruns} to ${node} holds the sub-run ${subrun}, and a revise cannot re-run one: its child run `
      + 'is finished and would be adopted again. Nothing was written. Ask the gate again and continue or stop');
  }

  const { decision, warnings } = decisionOf({ doc, state, node, decisions, answer, folded, latest, option, attempt, reruns, note });
  const summary = summaryOf(doc, node);
  delete summary.status;
  withoutHeldAnswer(summary);
  // The revise decision takes the folded answer's place; anything recorded
  // after that answer stays.
  summary.decisions = [...(folded ? decisions.filter(item => item !== latest) : decisions), decision];

  const patch = {
    nodes: Object.fromEntries(stretch.map(id => [id, { status: 'pending' }])),
    node_summaries: { [node]: summary },
  };
  const uncopied = keepAttempt({ runDir: path.dirname(path.resolve(state)), doc, gate: node, attempt, stretch });
  const result = writeState({ state, patch, regress: new Set(stretch) });
  if (!result.ok) return result;
  return { ...withWarnings(result, [...warnings, ...longNote(note), ...uncopied]), revision: { gate: node, option, reruns, revision: attempt, ceiling: REVISION_CEILING, reset: stretch } };
}

/**
 * Why `gate` is not the run's current question, or null when it is. It is
 * current when everything it waits on has ended well and it has not been
 * answered — or it has, by the driven fold, with exactly this revise option,
 * which this write completes. A pending marker anywhere means the run is
 * waiting on a driver's answer, and the answer arrives through the resume.
 */
function notCurrent(doc, recorded, entry, node, gate, folded) {
  const pending = isPlainObject(doc.orchestrator) ? doc.orchestrator.gate_pending : null;
  if (isPlainObject(pending)) return `a driver's answer is still awaited at ${pending.node ?? 'a gate'}`;
  const unsettled = (Array.isArray(gate.needs) ? gate.needs.map(String) : [])
    .filter(need => !SETTLED.has(String(entry(need).status ?? 'pending')));
  if (unsettled.length) return `it still waits on ${unsettled.join(', ')}`;
  const status = String(gate.status ?? 'pending');
  if (ASKING.has(status) || folded) return null;
  return `it is recorded ${status}`;
}

/**
 * The refusal of a revise whose own answer a driver's fold left on the
 * checkpoint and no write has recorded yet, or null: the write that records it
 * comes first, since it also records the answers to open choices sent with it.
 * While the request still waits, `notCurrent` says so instead.
 */
function notRecorded({ doc, state, node, option }) {
  if (isPlainObject(doc.orchestrator) && isPlainObject(doc.orchestrator.gate_pending)) return null;
  if (unfoldedOf(doc, node)?.option !== option) return null;
  return refuse('revise-gate-not-current',
    `the answer at ${node} is in the state file but not recorded yet: the write that records it is missing. Nothing was written. `
    + `Run write-state --state=${shellPath(state)} --next with {} first, which records the answer and any answers to open choices sent with it, then run this gate-revise again`);
}

/**
 * `summary` without the answer a session wrote on it rather than as a decision —
 * the flat `answer` with who answered beside it, or the answer file's block —
 * once a decision records it: re-sent, the writer would fold it into a second
 * decision beside the revise.
 */
function withoutHeldAnswer(summary) {
  if (!Object.hasOwn(summary, 'answer')) return;
  if (typeof summary.answer === 'string') for (const key of ['answered_by', 'at', 'via']) delete summary[key];
  delete summary.answer;
}

/** The gate's recorded decisions, in order. */
function decisionsOf(doc, node) {
  const summary = summaryOf(doc, node);
  return Array.isArray(summary.decisions) ? summary.decisions : [];
}

/** A copy of the gate's `node_summaries` entry, or an empty one. */
function summaryOf(doc, node) {
  const map = isPlainObject(doc.node_summaries) ? doc.node_summaries : {};
  return Object.hasOwn(map, node) && isPlainObject(map[node]) ? JSON.parse(JSON.stringify(map[node])) : {};
}

/**
 * The patch file's answer and its note, one point per line, or the
 * `revise-note-missing` refusal when the note is missing or `at` is no stamp.
 * With no note in the patch file, the note the driven fold kept on the answer
 * (`fallback`, the answer file's own) is taken.
 */
function noteOf(input, fallback = null) {
  const answer = isPlainObject(input) ? input : {};
  const kept = text => noteLines(text).join('\n');
  const note = kept(answer.note) || kept(fallback);
  if (note === '') {
    return { refusal: refuse('revise-note-missing',
      'the patch file carries no note. Nothing was written. Send {"note": "<what should change>"} — the suggestions the '
      + 'operator chose, and anything they typed — because the re-run node reads the note to know what to change') };
  }
  if (answer.at !== undefined && (typeof answer.at !== 'string' || !TIMESTAMP.test(answer.at))) {
    return { refusal: refuse('revise-note-missing',
      `at is ${JSON.stringify(answer.at)}, which is not a UTC timestamp. Nothing was written. Send the answer's own `
      + 'stamp as YYYY-MM-DDTHH:MM:SSZ, or leave at out and the writer stamps the decision itself') };
  }
  return { answer, note };
}

/**
 * The revise decision recorded on the checkpoint. A driver's answer to this
 * option — the request file's answer block, else the one answer file beside it
 * (`drivenAnswerOf`) — gives who answered, when and by which route first: it is
 * the record a driver checks the decision against, so a patch value that
 * differs is set aside with a `revise-answer-differs:<field>` warning, and the
 * engine's clock stamps the decision only when no answer carries a time.
 * Otherwise, who answered: the name the patch carried, the one the driven fold recorded, or — an answer given in
 * session — the operator's own, stamped the way the writer stamps every answer
 * that arrives without one. How it reached the run: the via the caller sent or
 * the fold recorded, else, for an answer given in session, one the patch names a person for at the terminal included, the writer's own
 * default (`answerVia`) — `dispatch` in a dispatched run, `cockpit` under a
 * cockpit driving the run directly, `terminal` otherwise. Provenance: each key the patch file carries, else the folded
 * answer's; a `grants` an older driver's answer may still carry is dropped. An answer given at this terminal is then
 * credited to the person who gave it, as the writer credits every one.
 */
function decisionOf({ doc, state, node, decisions, answer, folded, latest, option, attempt, reruns, note }) {
  const named = value => !isPlaceholderName(value);
  const driven = drivenAnswerOf(path.dirname(path.resolve(state)), node, option, decisions) ?? {};
  const warnings = [];
  // The driver's own answer is the record: a patch value that differs from it
  // is set aside with a warning rather than recorded.
  for (const field of ['answered_by', 'at', 'via']) {
    const given = typeof answer[field] === 'string' ? answer[field].trim() : undefined;
    if (driven[field] === undefined || given === undefined || given === '' || (field === 'answered_by' && !named(given))) continue;
    if (given !== driven[field]) {
      warnings.push(`revise-answer-differs:${field}: the patch file sends ${field} ${JSON.stringify(given)}, the driver's answer `
        + `${JSON.stringify(driven[field])}; the answer's own is recorded`);
    }
  }
  const carried = driven.answered_by ?? (named(answer.answered_by) ? answer.answered_by
    : (folded && named(latest.answered_by) ? latest.answered_by : null));
  const sent = driven.via ?? (typeof answer.via === 'string' && answer.via.trim() !== '' ? answer.via.trim()
    : (folded && typeof latest.via === 'string' ? latest.via : null));
  // A name the caller gives at the terminal is that person's, there; one a driver's answer or an earlier record holds says no more than it says, and where several files could hold it nobody is credited.
  const file = givenInDriver(path.dirname(path.resolve(state)), node, { ...answer, option }, decisions);
  const unknown = driven.answered_by === undefined && file !== undefined;
  const here = !unknown && (carried === null || (driven.answered_by === undefined && named(answer.answered_by) && answerVia(doc) === 'terminal'
    && Object.keys(provenanceOf(answer)).every(key => !['actor', 'on_behalf_of'].includes(key))));
  const via = sent ?? (here ? answerVia(doc) : null);
  const { actor: _claimed, on_behalf_of: _claimedFor, ...besides } = provenanceOf(answer);
  const provenance = file === undefined ? withProvenance(provenanceOf(answer), folded ? latest : null)
    : file.doubt ? besides : { ...besides, ...provenanceOf(file) };
  const decision = withPersonActor({
    option,
    answered_by: carried ?? (unknown ? UNKNOWN_GIVER : operatorName(path.dirname(state))),
    ...(via === null ? {} : { via }),
    at: driven.at ?? answer.at ?? (folded && typeof latest.at === 'string' ? latest.at : canonical.stamp()),
    attempt,
    reruns,
    note,
    ...provenance,
  });
  return { decision, warnings };
}

/**
 * The revise at the reserved closing checkpoint `HELD_APPROVAL`, by its own
 * rule rather than a frozen gate's: the checkpoint is no node of the frozen
 * graph, so it has no `reruns`, `needs` or attempt to read.
 *
 * - Option: `revise-<node>`, for a node owning an outstanding held choice.
 * - Stretch: that node and every frozen node whose needs closure reaches it,
 *   in frozen order — the closing node among them — reset in one write. A
 *   recorded `held-approval` status goes back to `pending`, and a run already
 *   recorded `completed` back to `in_progress`.
 * - Revision: the revise items already on its summary, plus one, against
 *   `REVISION_CEILING`.
 * - Current: no other driver's answer awaited, nothing but the running closing
 *   node owed, and held choices outstanding — or the driven fold of exactly
 *   this option, which this write completes.
 *
 * The same refusals as a frozen gate's revise, each leaving the file as it was.
 */
function heldApprovalRevise({ state, option, input }) {
  let doc;
  try {
    doc = parse(fs.readFileSync(state, 'utf8'));
  } catch (err) {
    return refuse('state-unreadable', `${state} cannot be read as a state document: ${err.message}`);
  }
  const recorded = isPlainObject(doc.workflow) && isPlainObject(doc.workflow.nodes) ? doc.workflow.nodes : {};
  const entry = id => (Object.hasOwn(recorded, id) && isPlainObject(recorded[id]) ? recorded[id] : {});

  const offered = heldApprovalOptions(doc).revises.map(each => each.id);
  if (!offered.includes(option)) {
    return refuse('revise-option-unknown',
      `${HELD_APPROVAL} has no revise option ${JSON.stringify(option)}; `
      + (offered.length ? `its revise options are ${offered.join(', ')}, one per node holding a choice for approval` : 'it offers no revise option, because no choice is held for approval')
      + '. Nothing was written. A continue or a stop is recorded as an ordinary answer, never through gate-revise');
  }
  const reruns = option.slice(REVISE_PREFIX.length);

  const decisions = decisionsOf(doc, HELD_APPROVAL);
  const latest = gateAnswer(decisions);
  // The driven fold of this option: read off the summary, never a node status.
  const folded = heldApprovalFolded(doc) && latest.option === option;

  const { answer, note, refusal } = noteOf(input, folded ? latest.note : null);
  if (refusal) return refusal;
  const unrecorded = notRecorded({ doc, state, node: HELD_APPROVAL, option });
  if (unrecorded) return unrecorded;
  const pending = isPlainObject(doc.orchestrator) && isPlainObject(doc.orchestrator.gate_pending) ? doc.orchestrator.gate_pending : null;
  const runDir = path.dirname(path.resolve(state));
  const { owed } = atClose({ doc, runDir });
  const before = heldApprovalBefore({ doc, runDir, owed });
  if (!heldApprovalCurrent(doc, owed, before)) {
    const why = pending !== null && pending.node !== HELD_APPROVAL
      ? `a driver's answer is still awaited at ${pending.node ?? 'a gate'}`
      : `it still waits on ${heldApprovalBlockers(doc, owed).join(', ')}`;
    return refuse('revise-gate-not-current',
      `${HELD_APPROVAL} is not the question this run is asking: ${why}. Nothing was written. A revise answers the `
      + 'checkpoint the run is at; ask it once the closing node is the only node left running, and use its revise option there');
  }

  // The folded answer is this revise itself, not one already spent.
  const revision = heldRevisions(doc) - (folded ? 1 : 0) + 1;
  if (revision > REVISION_CEILING) {
    return refuse('revise-budget-exhausted',
      `${HELD_APPROVAL} has been revised ${REVISION_CEILING} times, its safety ceiling: no revises are left at this checkpoint. `
      + 'Nothing was written. Ask it again with its continue and stop options only — the brief no longer offers the revise');
  }

  const ids = frozenIds(recorded);
  const nodes = ids.map(id => ({ id, needs: Array.isArray(entry(id).needs) ? entry(id).needs.map(String) : [] }));
  const reach = downstreamOf(nodes, reruns);
  const stretch = ids.filter(id => id === reruns || reach.has(id));
  const subrun = stretch.find(id => startedSubrun(entry(id)));
  if (subrun) {
    return refuse('revise-stretch-has-subrun',
      `the stretch from ${reruns} to the end of the run holds the sub-run ${subrun}, and a revise cannot re-run one: its `
      + 'child run is finished and would be adopted again. Nothing was written. Ask the checkpoint again and continue or stop');
  }

  const { decision, warnings } = decisionOf({ doc, state, node: HELD_APPROVAL, decisions, answer, folded, latest, option, attempt: revision, reruns, note });
  const summary = summaryOf(doc, HELD_APPROVAL);
  delete summary.status;
  withoutHeldAnswer(summary);
  summary.decisions = [...(folded ? decisions.filter(item => item !== latest) : decisions), decision];

  const resets = Object.hasOwn(recorded, HELD_APPROVAL) ? [...stretch, HELD_APPROVAL] : stretch;
  const patch = {
    nodes: Object.fromEntries(resets.map(id => [id, { status: 'pending' }])),
    node_summaries: { [HELD_APPROVAL]: summary },
  };
  if (isPlainObject(doc.task) && doc.task.status === 'completed') patch.task = { status: 'in_progress' };
  if (pending !== null) patch.orchestrator = { gate_pending: null };

  const uncopied = keepAttempt({ runDir, doc, gate: HELD_APPROVAL, attempt: revision, stretch });
  const result = writeState({ state, patch, regress: new Set(resets) });
  if (!result.ok) return result;
  return { ...withWarnings(result, [...warnings, ...longNote(note), ...uncopied]), revision: { gate: HELD_APPROVAL, option, reruns, revision, ceiling: REVISION_CEILING, reset: stretch } };
}

/** Where a revise keeps the attempt it answers, under the run directory. */
const ATTEMPTS_DIR = 'gates/attempts';

/**
 * Keep the attempt `gate` is answered at, before the reset replaces it: the
 * gate's request file, when one is on disk, byte for byte as
 * `gates/attempts/<gate>.<attempt>.request.txt`, and each step of `stretch`
 * whose declared explainer is on (`explainerState`) and on disk as
 * `gates/attempts/<gate>.<attempt>.<step>.explainer.html`. A run asked in the
 * terminal writes no request file, so only its explainers are kept. No copy
 * ends in `.request.yml`, so no reader of live requests takes one for a
 * request. A copy already on disk is never overwritten. Returns one
 * `revise-attempt-uncopied: <file>: <reason>` warning per copy that could not
 * be written; the revise goes on.
 */
export function keepAttempt({ runDir, doc, gate, attempt, stretch }) {
  const copies = [];
  const request = path.join(runDir, 'gates', `${gate}.request.yml`);
  if (isFile(request)) copies.push({ from: request, name: `${gate}.${attempt}.request.txt` });
  for (const step of stretch) {
    const explainer = explainerState(doc, runDir, step);
    if (explainer === null || explainer.off) continue;
    const page = path.resolve(runDir, explainer.path);
    if (isFile(page)) copies.push({ from: page, name: `${gate}.${attempt}.${step}.explainer.html` });
  }
  if (!copies.length) return [];
  const dir = path.join(runDir, ...ATTEMPTS_DIR.split('/'));
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    // Each copy below fails on its own and says so.
  }
  const warnings = [];
  for (const { from, name } of copies) {
    try {
      fs.copyFileSync(from, path.join(dir, name), fs.constants.COPYFILE_EXCL);
    } catch (err) {
      if (err && err.code === 'EEXIST') continue;
      warnings.push(`revise-attempt-uncopied: ${ATTEMPTS_DIR}/${name}: ${err && err.message ? err.message : String(err)}`);
    }
  }
  return warnings;
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** `result` with `warnings` after its own write warnings, each a line `warning:` opens. */
function withWarnings(result, warnings) {
  if (!warnings.length) return result;
  return { ...result, writeWarnings: [...(Array.isArray(result.writeWarnings) ? result.writeWarnings : []), ...warnings] };
}

function refuse(code, message) {
  return { ok: false, changed: [], errors: [{ code, message: `${code}: ${message}` }], warnings: [] };
}

/**
 * The revise a run is in the middle of, or null: the gate whose answer — its
 * last decision carrying an option — is one of its revise options, nothing answered at it since. `applied` says
 * whether the reset has happened — false only between a driven fold and the
 * `gate-revise` that follows it, the one moment the run must not walk on.
 * With several (a revise further on reset an earlier gate that had been
 * revised before), the latest by its stamp. The reserved closing checkpoint
 * `HELD_APPROVAL` counts too (`heldRevision`). Read-only, for `prior-context`
 * and `resume-check`.
 */
export function openRevision(doc) {
  const open = openRevisionAt(doc);
  if (open === null) return null;
  const { at: _at, ...revision } = open;
  return revision;
}

/** `openRevision` with `at`, the stamp of the answer that sent the run back (`''` when it has none), for a reader that asks what happened since. */
export function openRevisionAt(doc) {
  const open = openRevisions(doc);
  if (!open.length) return null;
  return open.reduce((a, b) => (compareStamps(b.at, a.at) > 0 ? b : a));
}

/** Every checkpoint whose last answer is a revise, each as `openRevisionAt` gives one, in no order: the latest is the one the run works on. */
export function openRevisions(doc) {
  const recorded = isPlainObject(doc.workflow) && isPlainObject(doc.workflow.nodes) ? doc.workflow.nodes : {};
  const open = [];
  for (const [gate, entry] of Object.entries(recorded)) {
    if (!isPlainObject(entry) || entry.kind !== 'gate') continue;
    const unfolded = entry.status === 'completed' ? unfoldedOf(doc, gate) : null;
    const latest = unfolded ?? gateAnswer(decisionsOf(doc, gate));
    if (!isPlainObject(latest)) continue;
    const applied = Object.hasOwn(latest, 'attempt');
    // A held-choice revise: applied, its decision names what it re-ran; folded
    // and not yet applied, it is one the gate still offers.
    const held = applied ? (isAppliedHeldRevise(latest) ? latest.reruns : null)
      : gateHeldRevises(doc, gate).find(each => each.id === latest.option)?.reruns ?? null;
    const own = isPlainObject(entry.reruns) && Object.hasOwn(entry.reruns, latest.option) ? String(entry.reruns[latest.option]) : null;
    if (own === null && held === null) continue;
    if (!applied && entry.status !== 'completed') continue;
    open.push({
      gate,
      option: latest.option,
      reruns: own ?? held,
      revision: applied ? attemptOf(latest) : revisionAttempt(entry),
      applied,
      note: typeof latest.note === 'string' ? latest.note : null,
      at: typeof latest.at === 'string' ? latest.at : '',
    });
  }
  const held = heldRevision(doc);
  if (held) open.push(held);
  return open;
}

/**
 * The revise open at `HELD_APPROVAL`, or null: its latest answer names a
 * `revise-<node>` option. Unapplied while that answer carries no `attempt` —
 * the driven fold, before `gate-revise` resets the stretch — and applied once
 * the reset has stamped one. Read off its summary alone; it has no `reruns`.
 */
function heldRevision(doc) {
  const unfolded = unfoldedOf(doc, HELD_APPROVAL);
  const latest = unfolded ?? gateAnswer(decisionsOf(doc, HELD_APPROVAL));
  if (!isPlainObject(latest) || !latest.option.startsWith(REVISE_PREFIX) || latest.option === REVISE_PREFIX) return null;
  const applied = Object.hasOwn(latest, 'attempt');
  return {
    gate: HELD_APPROVAL,
    option: latest.option,
    reruns: latest.option.slice(REVISE_PREFIX.length),
    // Unapplied, the latest answer is itself the one revise counted last.
    revision: applied ? attemptOf(latest) : heldRevisions(doc) + (unfolded ? 1 : 0),
    applied,
    note: typeof latest.note === 'string' ? latest.note : null,
    at: typeof latest.at === 'string' ? latest.at : '',
  };
}

/**
 * The answer a gate's summary holds on its `answer` key that no decision
 * records, as `{option, note, at}`, or null. The writer folds such an answer
 * into the decisions (flat, or the answer file's block copied whole); a state
 * written before it folded the block kept it there, the gate completed with no
 * decision. An answer some decision already records — the same option, at the
 * same stamp when the answer carries one — is not unfolded: a later flat write
 * recorded it and the block merely stayed beside it.
 */
function unfoldedOf(doc, gate) {
  const summary = summaryOf(doc, gate);
  if (!Object.hasOwn(summary, 'answer')) return null;
  const held = summary.answer;
  // Answers to open choices are no answer to the gate: the next write records them.
  if (isChoicesAnswer(held)) return null;
  const block = isPlainObject(held) ? held : summary;
  const raw = isPlainObject(held) ? held.option : held;
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const option = raw.trim();
  const at = typeof block.at === 'string' ? block.at : null;
  const recorded = decisionsOf(doc, gate)
    .some(item => isPlainObject(item) && item.option === option && (at === null || item.at === at));
  if (recorded) return null;
  return { option, ...(typeof block.note === 'string' ? { note: block.note } : {}), ...(at === null ? {} : { at }) };
}

/**
 * The first gate whose answer sits unfolded on its summary (`unfoldedOf`), as
 * `{gate, option}`, or null — a gate recorded `completed`, or the reserved
 * closing checkpoint. Read-only, for `resume-check`: the run must not walk on
 * until the answer is written flat and, for a revise, `gate-revise` has run.
 */
export function unfoldedAnswer(doc) {
  const recorded = isPlainObject(doc.workflow) && isPlainObject(doc.workflow.nodes) ? doc.workflow.nodes : {};
  for (const [gate, entry] of Object.entries(recorded)) {
    if (!isPlainObject(entry) || entry.kind !== 'gate' || entry.status !== 'completed') continue;
    const unfolded = unfoldedOf(doc, gate);
    if (unfolded) return { gate, option: unfolded.option };
  }
  const held = unfoldedOf(doc, HELD_APPROVAL);
  return held ? { gate: HELD_APPROVAL, option: held.option } : null;
}
