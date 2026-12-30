/**
 * The close-out guard: the last thing a run does, and the reason a dispatched
 * one cannot finish in silence.
 *
 * THE DEFECT THIS MODULE EXISTS FOR. A dispatched worker ran every node, was
 * re-entered after its gate, committed, pushed, recorded its closing outcome
 * value — and published no close-out message. Its chain has no second path to
 * learn a dispatch is over: the outbox is the return channel, so the chain
 * waited forever while every local sign said success. The branch was pushed,
 * the worker's own state said `closed-out`, and its process had exited.
 *
 * The prose half of the fix names the publish step in the closing node of every
 * definition. This is the half that makes forgetting it a failure rather than a
 * silence: a dispatched run (`isDispatchedRun`: a cockpit driver carrying a
 * `dispatch_id`, or the legacy `driver.kind: dispatch`) reaches `RUN-COMPLETE` only once
 * its outbox holds a close-out, and otherwise ends on
 * `RUN-FAILED: closeout-unpublished`, which names the verb that was owed.
 *
 * WHY THE OUTBOX COORDINATES ARE FLAGS. The engine's state records the driver's
 * kind and at most the dispatch's id, which it reads only to know the run is
 * dispatched — never as the id to check, and never an outbox root. Those two live in the worker's seed, which already hands them to
 * it, spelled exactly as they are spelled here, for the outbox verb it runs to
 * publish. So the guard asks for what the worker already holds instead of
 * widening a contract block the daemon also writes. A dispatch-driven run that
 * omits them is refused the same way a run that published nothing is refused:
 * the guard cannot prove the close-out landed, and an unprovable close-out is
 * the whole defect.
 *
 * WHY IT READS THROUGH THE SHARED LIBRARY. The on-disk shape of an outbox is
 * spelled once, in the plugin-root `lib/outbox-files.mjs`, which the umbrella
 * runtime's writer claims those names against. This module never builds one:
 * it calls that library's reader, the way `state.mjs` already reaches across
 * the plugin for `lib/state-scan.mjs`, and never imports the umbrella — the
 * engine runs whole without it. A second copy of the convention here would
 * answer confidently and wrongly the first time the convention moved.
 *
 * WHAT IT DELIBERATELY DOES NOT COVER. A close-out that degraded — the outbox
 * was unwritable and the verb handed back a `DISPATCH-RESULT:` line instead —
 * writes no file and would fail this check. It never reaches it: that line is
 * itself the turn's last line, so a degraded close-out ends the turn on the
 * marker it produced and never asks for this one. The two are alternatives, not
 * a sequence.
 *
 * A `cockpit` driver is not guarded and owes no message: it has no outbox,
 * because nothing dispatched it. Neither does a terminal run.
 *
 * WHICH MARKER, FROM THE RUN'S OWN STATUS. The marker is decided by
 * `task.status`, never by the driver alone: a run whose last node failed must
 * not end its transcript on the line every reader takes for success.
 *
 * - `completed` is `RUN-COMPLETE`.
 * - `failed` is `RUN-FAILED: <reason>`, the reason naming the first failed node
 *   in graph order. A `workflow:` node carries the reason the sub-run ending
 *   table pins, `sub-run <child-run-id> failed`, so that line comes from this
 *   verb rather than being typed.
 * - `stopped` is `RUN-COMPLETE` as well. The marker vocabulary has no stopped
 *   form and a stop is a legitimate outcome, never a `RUN-FAILED`; the outcome
 *   itself is on disk, which every tool reads before the marker. So that a
 *   person reading the terminal does not take the stop for a success, one plain
 *   `run stopped: <node> - <option>` line is printed immediately above it — the
 *   marker stays the last line, so nothing that matches markers moves.
 * - Anything else means the closing patch has not been written, and a missing
 *   state file means there is no run to close. Both are refusals: printing a
 *   verdict for a run that has not recorded one is the defect this reading
 *   closes.
 *
 * Under a dispatch driver the close-out check runs for every ending, a failed
 * one included — a failed dispatch still owes its chain a close-out graded
 * `failed`, or the chain waits on it forever.
 *
 * WHAT A COMPLETED RUN STILL OWES. `completed` is a claim about the graph, and
 * the status alone cannot back it: a node an overlay added as a dangling leaf,
 * a node left running, a recovery node the ready set had made ready — each
 * closed `RUN-COMPLETE` while it had never run. So a run that recorded
 * `completed` is refused `run-nodes-unfinished`, naming each node, while any
 * node has not finished and the ready set cannot rule it out. The judgement is
 * asked of `gate-brief.mjs`, where the guard evaluation and the ready-set
 * simulation live, so a pending node is owed exactly when a driver walking the
 * frozen graph would have run it: a false guard, or a need that ended failed or
 * stopped which the node's `on` does not accept, keeps it off the path and it is
 * not owed. Only `completed` is judged. A failed run's untouched nodes are its
 * failure, and a stop records every unexecuted node `stopped`. The check runs
 * before the close-out check, so a run with both defects finishes its work
 * before it publishes the close-out that says it is over.
 *
 * WHAT A COMPLETED RUN MAY NOT HAVE PASSED. A node recorded `completed` while
 * a node it needs never ended — still `pending`, say, because its guard was
 * false and nobody recorded it skipped — is a record that no longer says which
 * steps ran, and the close used to take it for finished, because the walk
 * keeps a false-guard node off the path. So a run that recorded `completed` is
 * refused `run-needs-unmet` first, naming each completed node and its unended
 * needs, with the patch that records the off-path ones skipped. The state
 * writer refuses the same write as it lands (`state-node-needs-unmet`); this
 * catches a record that reached the close another way.
 *
 * WHAT A COMPLETED RUN MAY NOT LEAVE UNAPPROVED. A choice the state writer
 * held for a person's approval is not the run's to take: `held-approval`, the
 * checkpoint raised before the close, asks for it. A run that recorded
 * `completed` with a held choice no approval matches is refused
 * `run-held-unapproved`, naming each one by node, question and choice. It is
 * judged after `run-nodes-unfinished` and before the close-out check, so a
 * close-out published too early never ends such a run `RUN-COMPLETE`, and a
 * dispatched run whose driver could not ask the checkpoint ends on this marker
 * whether or not its outbox holds a close-out. Only `completed` is judged.
 *
 * WHAT ITS COMMIT MESSAGE MAY NOT CARRY. The message a run leaves in
 * `commit-message.txt` is the project's, so it names no tool or co-author
 * unless the person's task or the project's own instructions ask for one. A
 * session can write such a trailer against its step's prose, notice it, and
 * still only mention it, so a completed run whose message carries one is
 * refused `commit-message-attribution` until the lines are deleted. Only the
 * message's closing block is read, so a sentence about a trailer is never one.
 * A line the recorded task holds whole, case and spacing aside, is the
 * person's own and is not refused. The other exception is the session's word,
 * `--attribution-asked-by` naming the project file that asks: a search cannot
 * tell an instruction that asks for a trailer from one that forbids it. Judged
 * before the close-out check, so a dispatched run corrects its message before
 * it says it is over.
 *
 * WHAT IS MISSING FROM DISK. Every ending the verb judges also reconciles what
 * the run declared against what is there: one `missing-artifact: <node> <path>`
 * line, above the marker and above a stop's notice, for each artifact a
 * completed node declared that does not exist. The declarations are the
 * resolved graph's, overlays included, so a node an overlay added is held to
 * its own; a `workflow:` node's resolve against its child's task directory, the
 * one its recorded `task_path` names, and print repository-root-relative. A
 * node carrying `dir:` is skipped — its work lands in another repository — and
 * so is an interpolated path, which names someone else's output.
 *
 * An artifact the node's own summary sanctions — its key under
 * `node_summaries.<node>.absent`, with a reason — prints nothing: the node
 * completed without it on purpose and said why, and a line for it would be a
 * false alarm the operator learns to ignore, taking the real ones with it.
 *
 * After every such line, one `missing-companion: <node> <path>` line for each
 * page a completed node owes that is not on disk — the definition's
 * `html_companions:` block says which, and only with the run's `html_output`
 * on. The engine draws every such page at each state write, so the line means
 * the draw could not leave it there; the markdown is there and its page is
 * not. A node whose markdown is missing has already been named above, a `dir:`
 * node is skipped, a child joins through its `task_path`, and a sanctioned
 * absence owes nothing. The state writer names the same file the moment the
 * node completes; this is the last place it can still be seen, and the remedy
 * is `draw-pages --state=<state>`, run before the run is ended.
 *
 * Both kinds are warnings, never refusals, and the exit code does not move. Whether a
 * missing artifact is a defect is the node's own call, made before it recorded
 * `completed`: its prose may sanction the absence, and a node that forgot to
 * record the sanction is still right, so a refusal would stop runs that no
 * write could clear. For a missing artifact the only remedy left at the close is
 * re-driving a node that already completed, which is the operator's decision,
 * and the line is what lets them make it. When the definition cannot be shown to be the one the run froze,
 * nothing is checked and a warning says so rather than guessing.
 *
 * The codes this module raises: `state-missing`, `state-unreadable`,
 * `run-not-ended`, `run-needs-unmet`, `run-nodes-unfinished`, `run-held-unapproved`,
 * `commit-message-attribution` and `closeout-unpublished`. The
 * failed ending's `run-failed` rides beside its marker and is not a refusal.
 *
 * WHAT THE LAST COMMIT MAY STILL HOLD. The run is finished once its closing
 * patch is written, and a commit made before that carries the state file as a
 * run still going: every later checkout then holds an unfinished copy of a
 * finished run, which a tool may take up again. So every ending this verb
 * prints looks at the state file in HEAD, and one that has not ended there is
 * one warning naming the file to commit again. Never a refusal: the commit may
 * be a person's own work in progress, with the last one still to come. A file
 * HEAD does not hold, a project with no repository and a git that cannot run
 * say nothing.
 */

import fs from 'node:fs';
import path from 'node:path';

import { published } from '../../../../lib/outbox-files.mjs';
import { Refusal } from '../../../../lib/canonical.mjs';
import { earlierAtClose } from './change-replies.mjs';
import { earlierSentence, earlierWords } from './checkpoint.mjs';
import { acceptedLines, openLines } from './closing-lines.mjs';
import { gateCard } from './dashboard.mjs';
import { isDispatchedRun, isTerminalDriver } from './driver.mjs';
import { committedText, repoOf } from './git-tree.mjs';
import { atClose, heldApprovalBefore, unmetNeeds } from './gate-brief.mjs';
import { REQUEST_SUFFIX } from './gate-index.mjs';
import { currentAnswer } from './items.mjs';
import { isChoicesAnswer } from './open-choices.mjs';
import { HELD_APPROVAL, isOpenHeld, outstandingHeld } from './question-triage.mjs';
import { earlierText, linkOf, recordOf } from './second-check-shown.mjs';
import { buildSteps } from './step-role.mjs';
import { companionsOfRun, htmlOutput, missingCompanions, projectRootOf, sanctionedAbsences } from './state.mjs';
import { isPlainObject, parse } from './state-read.mjs';

/** The closing markers, spelled here once. */
const COMPLETE = 'RUN-COMPLETE';
const FAILED = 'RUN-FAILED';

/** The type a close-out message carries in its filename. */
const CLOSEOUT = 'closeout';

/** The commit message a run leaves for the person, in its task directory. */
const COMMIT_MESSAGE = 'commit-message.txt';

/** The lines that credit a tool or a co-author: the co-author trailer, a "Generated with" line, a link to a session. */
const ATTRIBUTION = [/^co-authored-by:/i, /^[^\p{L}\p{N}]*generated (with|by)\b/iu, /^[\w-]*session:\s*<?https?:/i];

/** A line the message's closing block may hold: a trailer, a bare link, or one with no letter (blank, a rule, a fence). */
const CLOSING = [/^[A-Za-z][\w-]*:\s/, /^<?https?:\S+$/, /^\P{L}*$/u];

/** The statuses that end a run; any other one has not recorded its ending. */
const ENDINGS = new Set(['completed', 'failed', 'stopped']);

/**
 * Judge one run's ending.
 *
 * Returns rather than throws, like `writeState` and `gateRequest`: the entry
 * point prints the `missing` lines, then `notice` (when there is one), then the
 * marker as the last line, puts each of `warnings` on stderr, and maps `ok`
 * onto the exit code. `ok` is true exactly when the marker is `RUN-COMPLETE`.
 * A refusal carries neither list. A completed top-level run carries
 * `asked_earlier`, the lines of a change approved unfinished that no checkpoint
 * said, under any driver (`endingFacts`). Only a genuine internal fault escapes.
 */
export function runComplete({ state, outbox, dispatch_id: dispatchId, attribution_asked_by: askedBy }) {
  try {
    const { doc } = readRun(state);
    const task = isPlainObject(doc.task) ? doc.task : {};
    const status = typeof task.status === 'string' ? task.status : null;
    if (!ENDINGS.has(status)) {
      throw new Refusal('run-not-ended',
        `${state} records task.status ${status === null ? 'as absent' : `"${status}"`}, so the run has not recorded how it ended and no marker can be printed for it. Write the closing patch first — the closing node's outcome with task.status completed or failed, or a stop option's task.status stopped with every unexecuted node — then run this verb again.`);
    }

    const runDir = path.dirname(path.resolve(state));
    const close = atClose({ doc, runDir });
    if (status === 'completed') {
      const passed = unmetNeeds({ doc, runDir, ids: nodesOf(doc).filter(([, entry]) => entry.status === 'completed').map(([id]) => id) });
      if (passed.gaps.length) throw new Refusal('run-needs-unmet', needsUnmet(state, passed));
    }
    if (status === 'completed' && close.owed.length) {
      throw new Refusal('run-nodes-unfinished', unfinished(state, close, heldApprovalBefore({ doc, runDir, owed: close.owed })));
    }
    if (status === 'completed') {
      const waiting = outstandingHeld(doc);
      if (waiting.length) throw new Refusal('run-held-unapproved', unapproved(state, waiting));
      const credited = attributionIn(runDir).filter(line => !plain(task.description).includes(plain(line)));
      if (credited.length && !isProjectFile(projectRootOf(runDir), askedBy)) {
        throw new Refusal('commit-message-attribution', attributed(path.join(path.dirname(state), COMMIT_MESSAGE), credited, askedBy));
      }
    }

    if (isDispatchedRun(doc)) {
      const refusal = closeoutRefusal({ outbox, dispatchId });
      if (refusal) return refusal;
    }

    const nodes = nodesOf(doc);
    // Only with the HTML output on: a run that turned it off owes no page.
    const companions = htmlOutput(doc) ? companionsOfRun(doc, runDir) : null;
    const reconciled = reconcile(nodes, close.graph, runDir, sanctionedAbsences(doc), companions);
    const stale = committedUnfinished(state);
    if (stale !== null) reconciled.warnings.push(stale);
    if (status === 'failed') {
      const reason = failureOf(nodes);
      return {
        ok: false,
        marker: `${FAILED}: ${reason}`,
        errors: [{ code: 'run-failed', message: `the run recorded task.status failed (${reason}). This is its ending, not a refusal to retry: echo the marker as the turn's last line.` }],
        ...reconciled,
      };
    }
    const result = { ok: true, marker: COMPLETE, errors: [], ...reconciled };
    // What the entry point prints under a terminal driver: a child run's
    // parent walks on, so only a top-level run is pointed at the wrap-up.
    const child = isPlainObject(doc.orchestrator) && isPlainObject(doc.orchestrator.parent);
    if (isTerminalDriver(doc)) result.wrap_up = child ? 'child' : 'run';
    if (!child && status === 'completed') {
      const earlier = earlierAtClose(doc, buildSteps(close.graph));
      result.asked_earlier = earlier.map(item => ({ ...item, sentence: earlierWords(item) }));
      if (result.wrap_up === 'run') result.earlier = earlier.map(earlierSentence);
    }
    // A run stopped at a checkpoint ends with what it left open and what was accepted too.
    if (result.wrap_up === 'run') result.risks = [...openLines(doc, reportOf(runDir)), ...uncheckedLines(doc), ...acceptedLines(doc)];
    if (status === 'stopped') result.notice = `run stopped: ${stopOf(nodes, doc, runDir)}`;
    return result;
  } catch (err) {
    if (err instanceof Refusal) {
      return { ok: false, marker: `${FAILED}: ${err.code}`, errors: [{ code: err.code, message: err.message }] };
    }
    throw err;
  }
}

/** The open points of earlier steps a second check did not look at, as one line for the wrap-up; none for any other run. */
function uncheckedLines(doc) {
  const text = linkOf(doc) === null ? '' : earlierText(recordOf(doc));
  return text ? [`say under Needs you, in these words: ${text}`] : [];
}

/** The report of the run's check from the project root, or null where it wrote none. */
function reportOf(runDir) {
  const file = path.join(runDir, 'verification', 'implementation-verification.md');
  return fs.existsSync(file) ? path.relative(projectRootOf(runDir), file).split(path.sep).join('/') : null;
}

/** The one JSON line `--json` prints above the marker, of any ending or refusal: the marker, and the lines only where the run completed (`RUN_COMPLETE_FACTS`). */
export function endingFacts({ marker, asked_earlier: earlier }) {
  return JSON.stringify({ marker, ...(earlier === undefined ? {} : { asked_earlier: earlier }) });
}

/** The warning for a last commit that holds this ended run's state as not ended, or null. */
function committedUnfinished(state) {
  const repo = repoOf(path.dirname(path.resolve(state)));
  const text = repo === null ? null : committedText(repo, `${repo.prefix}${path.basename(state)}`);
  if (text === null) return null;
  let task;
  try {
    task = parse(text)?.task;
  } catch {
    return null;
  }
  const status = isPlainObject(task) && typeof task.status === 'string' ? task.status : null;
  if (ENDINGS.has(status)) return null;
  return `the last commit holds an unfinished copy of this run's state (${status === null ? 'no task.status' : `task.status ${status}`}): `
    + `commit ${state} again, in a new commit, so no checkout carries this run as unfinished`;
}

/** A dispatched run's close-out, checked in its outbox; null when it landed. */
function closeoutRefusal({ outbox, dispatchId }) {
  if (!outbox || !dispatchId) {
    return refused('this run is driven by a dispatch, so its close-out is owed to the outbox its seed names, and neither --outbox nor --dispatch-id was given, so nothing can be checked. Publish the close-out with the umbrella runtime\'s outbox verb (--type=closeout, with the grade and summary the seed\'s close-out contract asks for), then run this verb again with the same --outbox root and --dispatch-id.');
  }

  const messages = published({ outbox, dispatch_id: dispatchId });
  if (messages.some(message => message.type === CLOSEOUT)) return null;

  const sent = messages.map(message => message.type);
  return refused(`the outbox for dispatch ${dispatchId} holds ${sent.length ? `${sent.join(', ')} and no close-out` : 'no message at all'}, so the dispatching chain has not learned this run is over and will wait forever. Publish the close-out with the umbrella runtime's outbox verb (--type=closeout, with the grade and summary the seed's close-out contract asks for), then run this verb again.`);
}

/**
 * The unfinished-nodes refusal: every owed node by id and recorded status, why
 * a guard could not rule one out when that is the reason, and the recovery —
 * the work that was missed, never a status written over it. A gate the
 * skip-guard rule asks (`asked`) is owed whatever its guard reads, so the
 * rule is explained only when such a gate is owed, and the record-skipped
 * recovery is offered only for the others, and not at all when every owed
 * node is such a gate. A gate owed because choices are held for approval
 * (`held`) is named as asked for them, and is never offered that recovery
 * either; the one `HELD_APPROVAL` is raised `before` (`heldApprovalBefore`)
 * says so.
 */
function unfinished(state, { owed, drift }, before = null) {
  const named = owed.map(({ id, status, guard, asked, held }) => {
    if (id === before) return `${id} (${status}; ${HELD_APPROVAL} is asked before it: a held question has no choice yet, and it offers no revise that re-runs that question's step)`;
    if (asked) return `${id} (${status}; a gate whose guard reads a value the run records, and more than a confirmation)`;
    if (held) return `${id} (${status}; asked because held choices wait for approval)`;
    if (guard) return `${id} (${status}; its guard ${guard} reads a value that was never recorded)`;
    return `${id} (${status})`;
  });
  const one = owed.length === 1;
  const count = one ? 'a node has' : `${owed.length} nodes have`;
  const anyAsked = owed.some(({ asked }) => asked);
  const anyHeld = owed.some(({ held }) => held);
  const rule = drift
    ? 'The definition this run froze cannot be re-read, or has changed since the freeze, so no guard was evaluated: every pending node whose needs are met counts.'
    : `A pending node counts unless the graph keeps it off the path the run took — a false guard, or a need that ended failed or stopped which the node's on: does not accept — and nothing keeps ${one ? 'this one' : 'these'} off it.`
      + (anyAsked ? ' A false guard never keeps off a gate whose guard reads a value the run records and that is more than a confirmation: such a gate is asked whatever its guard reads.' : '')
      + (anyHeld ? ' While choices are held for approval, a false guard never keeps off a gate whose guard reads a value a step records: the next such gate is asked, and its continue approves them.' : '');
  const skippable = owed.filter(({ asked, held }) => !asked && !held);
  const skipped = skippable.length === 0 ? ''
    : skippable.length === owed.length ? ', or record skipped for one whose guard is false'
      : `, or record skipped for one whose guard is false (never for ${owed.filter(({ asked, held }) => asked || held).map(({ id }) => id).join(', ')})`;
  return `${state} records task.status completed, but ${count} not finished: ${named.join(', ')}. ${rule} `
    + `Resume the run and run ${one ? 'it' : 'each of them'}${skipped}; then write the closing patch again and run this verb again. `
    + `A run that cannot finish ${one ? 'it' : 'them'} ends failed, or stopped with every unexecuted node, instead. Never record a node completed that did not run.`;
}

/**
 * The passed-needs refusal: each completed node recorded past a need that never
 * ended, and the recovery — record skipped the ones off the run's path, run the
 * others — never a status written over a node to make the record fit.
 */
function needsUnmet(state, { gaps, skippable, toRun }) {
  const named = gaps.map(({ id, needs }) => `${id} needs ${needs.join(', ')}`).join('; ');
  const steps = [];
  if (skippable.length) steps.push(`record skipped ${skippable.join(', ')}, off the path the run took (a false guard): ${JSON.stringify({ nodes: Object.fromEntries(skippable.map(id => [id, { status: 'skipped' }])) })}`);
  if (toRun.length) steps.push(`resume the run and run ${toRun.join(', ')}, which the path still holds`);
  return `${state} records task.status completed, but a completed node was recorded past a node it needs that never ended: ${named}. `
    + `A completed node's needs have all ended, completed or recorded skipped, or the record does not say which steps ran. `
    + `${steps.join('; then ').replace(/^./, c => c.toUpperCase())}; then run this verb again.`;
}

/**
 * The held-choices refusal: each choice still waiting, as `<node>: <question> →
 * <choice>`, and the recovery — ask the checkpoint that approves them, or,
 * where the driver could not ask it, echo the marker as the run's ending.
 */
function unapproved(state, waiting) {
  const named = waiting.map(({ node, question_id: questionId, item }) => {
    const question = typeof item.question === 'string' && item.question.trim() !== '' ? item.question.trim() : questionId;
    return `${node}: ${question} → ${typeof item.decision === 'string' ? item.decision : ''}`;
  });
  return `${state} records task.status completed, but ${waiting.length === 1 ? 'a choice the run held for approval has' : `${waiting.length} choices the run held for approval have`} no approval: ${named.join('; ')}. `
    + `Ask ${HELD_APPROVAL} (gate-brief --node=${HELD_APPROVAL}) and record its answer, then run this verb again; a continue approves them`
    + `${waiting.some(each => isOpenHeld(each.item)) ? ', and a question with no choice yet is settled by its revise of that step, with the choice in your note' : ''}. `
    + `Under a driver whose request writer refused that checkpoint, this marker is the run's ending: echo it.`;
}

/**
 * The attribution lines that close the run's commit message, in order; empty
 * when it wrote none. Read up from the end and stopped at the first line of
 * prose, so a sentence in the body never counts.
 */
function attributionIn(runDir) {
  let text;
  try {
    text = fs.readFileSync(path.join(runDir, COMMIT_MESSAGE), 'utf8');
  } catch {
    return [];
  }
  const found = [];
  for (const line of text.split(/\r?\n/).map(each => each.trim()).reverse()) {
    if (ATTRIBUTION.some(each => each.test(line))) found.unshift(line);
    else if (!CLOSING.some(each => each.test(line))) break;
  }
  return found;
}

/** A text for comparing: lower case, each run of white space one space; empty for anything but a string. */
function plain(text) {
  return typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().toLowerCase() : '';
}

/** Whether `file`, read from the project root, is a file inside the project. */
function isProjectFile(root, file) {
  if (typeof file !== 'string' || file === '') return false;
  const rel = path.relative(root, path.resolve(root, file));
  if (rel === '' || rel.split(path.sep)[0] === '..' || path.isAbsolute(rel)) return false;
  return fs.statSync(path.join(root, rel), { throwIfNoEntry: false })?.isFile() === true;
}

/** The attribution refusal: the lines, how to clear them, and the exception a session can claim. */
function attributed(file, lines, askedBy) {
  const one = lines.length === 1;
  return `${file} ends with ${one ? 'an attribution line' : 'attribution lines'} neither the task nor the project asked for: ${lines.map(line => JSON.stringify(line)).join(', ')}. `
    + `Delete ${one ? 'that line' : 'those lines'} from the file, leave the rest of the message as it is, and run this verb again; nothing else in the run is written again. `
    + 'If a commit already carries this message, do not commit again or change that commit: clear the file and run this verb again as above, then tell the person which commit carries the lines, since changing a commit is theirs to decide. '
    + 'Only when the project\'s own instructions ask for such a line, keep it and run this verb again with --attribution-asked-by=<the project file that asks for it>.'
    + (askedBy === undefined ? '' : ` --attribution-asked-by was given ${JSON.stringify(askedBy)}, which is not a file in the project.`);
}

/** A run that cannot show its close-out, with the recovery in the message. */
function refused(message) {
  return { ok: false, marker: `${FAILED}: closeout-unpublished`, errors: [{ code: 'closeout-unpublished', message }] };
}

/**
 * The state file, raw and parsed. The parsed document goes through the reader
 * every other state consumer shares, and whether the run is dispatched is
 * read off it by the one rule in `driver.mjs`.
 */
function readRun(state) {
  let raw;
  try {
    raw = fs.readFileSync(state, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new Refusal('state-missing',
        `${state} does not exist, so there is no run here to close and nothing to judge. Check the --state path names the run's own orchestrator-state.yml; a run that never wrote its state has not reached its ending.`);
    }
    throw new Refusal('state-unreadable',
      `${state} cannot be read: ${err.message}, so the run's ending cannot be judged.`);
  }
  try {
    return { raw, doc: parse(raw) };
  } catch (err) {
    throw new Refusal('state-unreadable',
      `${state} cannot be parsed: ${err.message}, so the run's ending cannot be judged. Nothing was changed; repair the file through the state writer's recovery, then run this verb again.`);
  }
}

/** The frozen node entries, in graph order. */
function nodesOf(doc) {
  const workflow = isPlainObject(doc.workflow) ? doc.workflow : {};
  const nodes = isPlainObject(workflow.nodes) ? workflow.nodes : {};
  return Object.entries(nodes).filter(([, entry]) => isPlainObject(entry));
}

/**
 * `{missing, warnings}`: one `missing-artifact: <node> <path>` line per artifact
 * a completed node declared that is not on disk and whose summary does not
 * sanction its absence, in graph order; then one `missing-companion: <node>
 * <path>` line per HTML companion a completed node owes (`companions`, null
 * when the HTML output is off or nothing can be said) whose markdown is on
 * disk and whose page is not, by the write-state check's own rule
 * (`missingCompanions`). Or — when the run's graph cannot be shown to be the
 * frozen one — no lines and one warning saying nothing was checked. A run with
 * no frozen nodes has nothing to check.
 *
 * Every artifact line comes before every companion line: a missing report is
 * the larger gap, and its page cannot be written until it exists.
 */
function reconcile(nodes, graph, runDir, absences, companions = null) {
  if (!nodes.length) return { missing: [], warnings: [] };
  if (graph === null) {
    return {
      missing: [],
      warnings: ['declared artifacts were not checked: the definition this run froze cannot be re-read, or has changed since the freeze'],
    };
  }

  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  const root = projectRootOf(runDir);
  const missing = [];
  for (const [id, entry] of nodes) {
    const node = byId.get(id);
    if (entry.status !== 'completed' || !node || !isPlainObject(node.outputs?.artifacts)) continue;
    if (typeof node.dir === 'string' && node.dir !== '') continue;
    const child = typeof node.uses === 'string' && node.uses.startsWith('workflow:');
    const taskPath = isPlainObject(entry.values) && typeof entry.values.task_path === 'string' && entry.values.task_path !== ''
      ? entry.values.task_path
      : null;
    const sanctioned = absences(id);
    for (const [key, declared] of Object.entries(node.outputs.artifacts)) {
      if (typeof declared !== 'string' || declared === '' || declared.includes('${')) continue;
      if (sanctioned.has(key)) continue;
      // A child's artifact is the child's to write; without its address it is
      // nowhere this run can look, so it is missing rather than looked for here.
      if (child && taskPath === null) {
        missing.push(missingLine(id, declared));
        continue;
      }
      const shown = child ? path.posix.join(taskPath, declared) : declared;
      if (!fs.existsSync(path.resolve(child ? root : runDir, shown))) missing.push(missingLine(id, shown));
    }
  }
  const completed = nodes.filter(([id, entry]) => entry.status === 'completed' && byId.has(id)).map(([id]) => id);
  const recorded = Object.fromEntries(nodes);
  for (const { node, path: file } of missingCompanions({ companions, nodes: recorded, ids: completed, runDir, absences })) {
    missing.push(`missing-companion: ${node} ${file}`);
  }
  return { missing, warnings: [] };
}

/** The line one absent artifact prints: node id first, then the path. */
function missingLine(node, file) {
  return `missing-artifact: ${node} ${file}`;
}

/** The failed run's reason: the first failed node, or the task when none is. */
function failureOf(nodes) {
  const hit = nodes.find(([, entry]) => entry.status === 'failed');
  if (!hit) return 'task-failed';
  const [id, entry] = hit;
  const runId = isPlainObject(entry.values) ? entry.values.run_id : undefined;
  return entry.kind === 'workflow' && typeof runId === 'string' && runId !== ''
    ? `sub-run ${runId} failed`
    : `node ${id} failed`;
}

/**
 * `<node> - <option>` for the notice line: what stopped the run, read from
 * state and never reconstructed.
 *
 * A stopped node that carries a summary ran and adopted its child's stop — the
 * unexecuted nodes a stop records carry none — so that node is the cause.
 * Otherwise the stop came from a gate, and the gate is the completed one
 * answered last. Its option is the request file's answer, as a label, when a
 * driven run left one; a gate asked in session records it among its summary's
 * decisions instead. An option that cannot be found is said to be missing
 * rather than guessed.
 */
function stopOf(nodes, doc, runDir) {
  const summaries = isPlainObject(doc.node_summaries) ? doc.node_summaries : {};
  const adopted = nodes.find(([id, entry]) => entry.status === 'stopped' && Object.hasOwn(summaries, id));
  if (adopted) {
    const [id, entry] = adopted;
    const runId = isPlainObject(entry.values) ? entry.values.run_id : undefined;
    return `${id} - sub-run ${typeof runId === 'string' && runId !== '' ? runId : '(run id not recorded)'} stopped`;
  }

  const answered = nodes.filter(([, entry]) => entry.status === 'completed');
  const gates = answered.filter(([, entry]) => entry.kind === 'gate');
  const pool = gates.length ? gates : answered;
  let last = null;
  for (const candidate of pool) {
    const stamp = String(candidate[1].completed ?? '');
    if (last === null || stamp >= String(last[1].completed ?? '')) last = candidate;
  }
  if (last === null) return 'no answered gate recorded - option not recorded';
  const [id] = last;
  return `${id} - ${requestAnswer(runDir, id) ?? summaryAnswer(summaries[id]) ?? 'option not recorded'}`;
}

/**
 * The chosen option's label from `gates/<node>.request.yml`, or null. An answer
 * to the request's open choices chose no option: the gate was asked again after
 * it, and what it was then answered with is on its summary.
 */
function requestAnswer(runDir, node) {
  try {
    const request = parse(fs.readFileSync(path.join(runDir, 'gates', `${node}${REQUEST_SUFFIX}`), 'utf8'));
    return isChoicesAnswer(request?.answer) ? null : gateCard(request)?.answer ?? null;
  } catch {
    return null;
  }
}

/**
 * The last answer an in-session gate recorded on its summary, or null: the
 * gate's answer — its last decision carrying an option — first, else the last
 * decision with any answer text.
 */
function summaryAnswer(summary) {
  if (!isPlainObject(summary)) return null;
  const decisions = Array.isArray(summary.decisions) ? summary.decisions : [];
  const answer = currentAnswer(decisions);
  for (const decision of answer ? [answer, ...[...decisions].reverse()] : [...decisions].reverse()) {
    if (!isPlainObject(decision)) continue;
    for (const key of ['answer', 'option', 'decision']) {
      if (typeof decision[key] === 'string' && decision[key] !== '') return decision[key];
    }
  }
  for (const key of ['answer', 'option']) {
    if (typeof summary[key] === 'string' && summary[key] !== '') return summary[key];
  }
  return null;
}
