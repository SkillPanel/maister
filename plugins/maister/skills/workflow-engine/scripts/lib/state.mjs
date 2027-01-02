/**
 * The state writer.
 *
 * Zero dependencies, `node:` builtins only, Node >= 20. A YAML package is a
 * development dependency of the repository's own tooling and is simply absent
 * in a consumer checkout, which is the first reason this is a line-oriented
 * editor rather than a document round-tripper. The second reason is the one
 * that actually matters: a generic dumper emits block maps, and the readers
 * that guard an operator's session require a frozen one-line form. A dumper
 * would produce valid YAML and a blocked session.
 *
 * So this module locates the four shapes it owns by structural position,
 * replaces or inserts only those regions, and passes every other line through
 * untouched. Unknown keys and comments outside those regions therefore survive
 * by construction rather than by parser fidelity. Inside one of them they do
 * not: `workflow:` is emitted whole from the freeze patch, so it carries only
 * what that patch carried, and a later patch is refused unless identical to it.
 * It is the one region installed rather than edited, and `applyWorkflow` says why.
 *
 * That preservation has one exception, and it is worth stating plainly because
 * it is the opposite of what "line-oriented" suggests. A file this engine
 * already wrote is canonical and every untouched line keeps its own bytes. A
 * file somebody edited by hand — a gate answered with editor tools, or a
 * repair — is normalized whole on the first write: the indent walk re-emits
 * every line at the canonical column, and whole-line comments inside the nodes
 * region are relocated above `nodes:`. Content survives; the bytes of a
 * hand-edited file do not. After that first write the file is canonical and
 * the byte-level guarantee holds for every write after it.
 *
 * Three properties are load-bearing, and each exists because breaking it blocks
 * an operator rather than merely looking wrong:
 *
 *   canonical indent   Two readers consult these files and they are not
 *                      equivalent. The shared reader derives each block's
 *                      child column from that block's first child; a
 *                      fixed-width reader assumes two and four spaces. A file
 *                      written uniformly at another width is read correctly by
 *                      one and read as *empty* by the other, and an empty node
 *                      map beside a present `workflow:` key is exactly what the
 *                      pending predicate treats as a run awaiting an operator.
 *                      Column 0 / 2 / 4 / +2 is the only emission both read
 *                      identically.
 *
 *   never mixed        Emitting a canonical block into a file whose other
 *                      blocks sit at another column is the one thing the
 *                      shared reader actively rejects. Adoption therefore normalizes the
 *                      whole file or refuses; it never normalizes a part of it.
 *
 *   the oracle         Before renaming, the candidate text goes through the
 *                      shared reader, imported rather than approximated.
 *                      The reader has more throw paths than any short list
 *                      captures, and a hand-written copy of it drifts.
 *
 * One whole-file write per invocation, temp-then-rename, and the temp file is
 * named exactly `orchestrator-state.yml.tmp` because a fixed name is what a
 * permission rule or hook can match.
 *
 * One entry outside the frozen graph is accepted under `workflow.nodes`: the
 * status of the reserved closing checkpoint `held-approval` — `pending`,
 * `suspended` or `completed`, and nothing else — so a driver can suspend on
 * it. Every other unknown node id is still refused `state-node-unknown`, and
 * the readers of the frozen graph read past the entry by name.
 *
 * Nothing about the write's own record is refused when it can be dropped:
 * what went wrong comes back as data for `workflow.mjs` to print — a
 * `writeWarnings` code such as `policy-refused:…` or
 * `autonomy-ceiling-parent-unread:<run>`, and a `notes` sentence for a
 * writer-owned value the patch sent, or an autonomy ceiling it would widen.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
// The shared reader lives in the plugin root's `lib/`, because more than one
// skill reads state through it.
import { scanState, unansweredRequests } from '../../../../lib/state-scan.mjs';
// `gate_pending: null` is the commit point of a decision, so this module is the
// one that learns a gate was answered. The index has to learn it here too:
// regenerating it only when the *next* gate is asked left every run's final
// gate reading `pending` forever. The renderer is a separate module so the gate
// writer can import it without a cycle.
import { ASK_RESULT, ASK_RESULT_USED, gateTarget } from './ask-record.mjs';
import { syncIndex, INDEX_FILE, REQUEST_SUFFIX } from './gate-index.mjs';
// The one state reader. This module carried a private `isPlainObject` until the
// reader was extracted; two copies of the same predicate is the drift that
// extraction removed.
import { isPlainObject, parse as parseState } from './state-read.mjs';
// The projection. It is imported here and not the other way round: `dashboard.mjs`
// is pure and knows nothing of this module, which is what keeps the edge acyclic
// and the renderer golden-file testable.
import * as dashboard from './dashboard.mjs';
// `readDefinition` and `locateWorkflow` are imported rather than re-derived for
// the reason `locateWorkflow` is exported at all: the prose resolved four homes
// while the code tested one, and a second copy of that resolution rule here would
// make a workspace eject invisible to the projection and decisive at run time.
import { KNOWN_VERSION, parseDefinition, readDefinition } from './definition.mjs';
import { foldStages, resolveStages, stageLayers } from './stages.mjs';
import { BUILT_IN_AGENTS, MORE_DETAILS_ID, TARGET_NAME, TARGET_REF, closedBy, downstreamOf, foldDefinition, guardOperands, guardReadsTask, listableGate, locateWorkflow, markingContinueOf, nodeKindIn, plainContinueOf, resolve as resolveGraph, skipGuardAsks } from './graph.mjs';
import { companionsOf, documentKindsOf, explainerOf, explainerOff, owedCompanions, ownedDocuments } from './companions.mjs';
import { MEND_LINE, documentFaults, readDocument, warningLine } from './document-opening.mjs';
import { sameGiven } from './answer-match.mjs';
import { answerKept, checkpointKept, checkpointStays, answerStays, changedInNote, isChangeTime, longNote, OWN_RECORD, noteAnswer, noteGives, noteSource, notThePersons, otherNameStays, passedOnStays, repeatStays, earlierStale, repliesOwed, repliesStale, replyLines, rewordedStays, unsaidAnswer, withNoteTime, withQuestionIds, withReplies, withoutPicked } from './change-replies.mjs';
import { leftByParent, pointsUnsaid } from './left-points.mjs';
import { findingOf, findingsIn, holdsFault, namesFinding } from './risk-weight.mjs';
import { areApart, asShown, isEarlierFault, isOpenPoint, isRecorded, openNamed, openWords, presentWords, recordedWords, recordPoints, recordedAs, withOpenPoints } from './point-record.mjs';
import { speaksOfAccepting } from './typed-acceptance.mjs';
import { acceptance, acceptances, byPerson, checkNotes, endedAcceptance, isNow, namedPoints, openPointsOf } from './open-points.mjs';
import { askAbout, isMarked, isToSettle, judged as judgedPoints, namesPoint, openAgain, pointOf, readings, sameMatter, sentMarks, stronger, unsaidNote } from './settled-points.mjs';
import { handedAnswers, openInParent, startedBy } from './subrun-answers.mjs';
import { checkLine, chosenLine, choicesAt, closedSteps, correctLine, documentsToCorrect, explainLines, isChoiceItem, isChoicesAnswer, isLeftOpen, isPick, knownChoices, knownName, markedUnasked, picksAt, rebuildLine, runChoices, settlements, wordsLine } from './open-choices.mjs';
import { placedArtifacts, whereOf } from './artifact-paths.mjs';
import { briefOfRun, delegatesFor, runHost } from './brief.mjs';
import { displayOf, humanize, labelOf, titleOf } from './display.mjs';
import { buildSteps } from './step-role.mjs';
import { ARTIFACT_ROLES, BY_CONFIG, BY_WORKFLOW, CAUSE_NAME, CONTINUE_SOURCES, answerText, DECISION_BY, FINDING_ASK, HEADLINE_MAX, RISK_TAGS, RISK_WEIGHT_KEYS, RISK_WEIGHT_VALUES, PROVENANCE_KEYS, CHOICE_FORM, CHOICE_TAGS, LEANING_FAULTS, LOOSE_FAULT, answerPatch, answeredByHost, askedKey, attemptNumber, causeName, choiceKey, choiceName, clipWords, compareStamps, creditOf, currentAnswer, decisionOf, fittedHeadline, fixOf, gateAnswer, isChangeRecord, isEarlierAnswer, isHostAnswer, isPlaceholderName, itemKey, keptLeaning, leaningAlone, markedChoice, markedQuestion, oneLine, personShown, pointKey, pointName, provenanceOf, questionShown, riskOf, waysInDoubt, withDetail, withPersonActor, withProvenance, withWaysOfChange } from './items.mjs';
import { QUESTION_SET_REFUSALS, asksForChange, checkSet, foldAnswer, requestQuestions } from './question-set.mjs';
import { FAMILY_NAME, GENERATED_WORKFLOW, ceilingOf, effectiveCeiling, loadPolicy, narrowerLevel, triageFor } from './policy.mjs';
import { frozenSubagents } from './subagents.mjs';
import { alwaysAskOf, autoContinued, continuedByDefault, frozenWorkflowConfig } from './workflow-config.mjs';
import { projectProfile } from './project-profile.mjs';
import { baseAtFreeze, baseLater } from './git-tree.mjs';
import { CONTEXT_SHAPES } from './context-shapes.mjs';
import { CHOICES_OPTION, GATE_MARK, MARK_PIN, OUTCOME_TITLE_MAX, REQUIREMENT_CHECK, REQUIREMENT_RESULT, REQUIREMENT_RESULTS, STANDARD_NOTES, SUITE_RULE, SUITE_RUNS, SUITE_SEARCH, SUMMARY_CHECK_KEYS, SUMMARY_STANDARDS_WRITER_KEYS, SUMMARY_SUBRUN_KEYS, SUMMARY_VERIFICATION_WRITER_KEYS, SUMMARY_WRITER_KEYS, keysOf } from './interface-shapes.mjs';
import { directionsOf } from './directions.mjs';
import { groupKey, groupSlug, groupValue } from './group-id.mjs';
import { readApplied } from './standards-applied.mjs';
import { pathFromRoot } from '../../../../lib/standards-shapes.mjs';
import { GATE_FAMILY, HELD_APPROVAL, REVISE_PREFIX, approvalKey, classSet, frozenIds, classesQuestions, declaredClarificationIds, declaredQuestionIds, heldApprovalBlockers, heldApprovalLabel, heldApprovalCurrent, heldApprovalOptions, gateHeldRevises, gateTriage, isAppliedHeldRevise, isApproval, isClassedItem, isOpenHeld, openHeld, outstandingHeld } from './question-triage.mjs';
import { FORM_PROPERTY, NOTE_PROPERTY, lowered } from './checkpoint.mjs';
import { heldScopePath, scopeNotes, scopeProblems, scopeRefusalText } from './delivery-scope.mjs';
import { projectRootOf, runPlace } from '../../../../lib/run-dirs.mjs';
import { SHIPPED_HOST } from '../../../../lib/host.mjs';
import { shellPath } from '../../../../lib/shell-path.mjs';
import { startProgram } from '../../../../lib/start-program.mjs';
import { QUESTION_SETS, canAsk, driverFeatures, isDispatchedRun, isTerminalDriver, questionSets } from './driver.mjs';
import { atClose, dueNext, heldApprovalBefore, listedAt, renderedLabels, reread, shownAt, unmetNeeds, unreadGuard, wholeShownAt } from './gate-brief.mjs';
import { changedIn, earlierOf, heldLine, openChoice, reopenedOf, roundsOf } from './reopened.mjs';
import { assertBasedOn } from './state-digest.mjs';
import { assertHeld, lockTrouble, withStateLock } from './state-lock.mjs';
// The display files, a projection of this write on the dashboard's terms. Like
// `dashboard.mjs` it knows nothing of this module, which keeps the edge acyclic.
import { DISPLAY_DIR, NEXT as NEXT_PANEL, SESSION_ID, briefPrinted, hostSession, publishRun } from './display-files.mjs';
// The draw of a run's pages, after each write's commit; `pages.mjs` reads the
// owed pages from this module, and the two only call into each other.
import { drawRunPages, pagesOfRun } from './pages.mjs';
import { specificationFacts } from './summary-shown.mjs';
// The code the browser checks ran on, recorded once their step completes.
import { browserReport, recordBrowserChecks } from './browser-checks.mjs';
import { RUN_ENDED, readRequest } from './resume-check.mjs';
import { SECOND_CHECK, startOf, unfinished } from './second-check.mjs';
// The write primitives are shared with the umbrella writer, so they live beside
// `hooks/` at the plugin root rather than in this skill's `scripts/lib/` — the
// same depth as the reader above, and `build.sh` copies both unmodified. The
// namespace form is deliberate: `canonical.stamp()` cannot be confused with the
// local `stamp()` a few hundred lines down, which fills a node's clock fields.
import * as canonical from '../../../../lib/canonical.mjs';
import { planFileOf } from './plan-path.mjs';
const { Refusal, flow } = canonical;

/**
 * The version of the state shape this writer produces: the vocabulary below —
 * patch keys, blocks, node keys and statuses, the pending marker and the parent
 * link — read by the plugin's interface file beside this number. The file on
 * disk carries no version of its own; this one is raised when a key below is
 * removed or changes its meaning, and the interface build refuses such a change
 * while it is not.
 */
export const STATE_SCHEMA_VERSION = 1;

// The vocabulary the interface file publishes, exported from where the writer
// holds it so the two cannot differ.
export { CLOCK_FIELDS, CONTEXT_BLOCKS, NODE_KEYS, NODE_STATUSES, PARENT_KEYS, PATCH_KEYS, PENDING_KEYS, PENDING_OPTIONAL_KEYS, TOP_LEVEL_BLOCKS, WORKFLOW_KEYS, WRITER_FIELDS };

/**
 * This writer's own names for the two refusals the shared publish path can
 * raise. They are passed in rather than emitted by `canonical.mjs` so this
 * module keeps its closed twenty-seven-code vocabulary.
 */
const COMMIT_CODES = { unwritable: 'state-unwritable', tempExists: 'state-temp-exists' };

/** The one temp name this writer uses. Not configurable. */
const TMP_NAME = 'orchestrator-state.yml.tmp';

/** Reported among `changed` when a decision closes the run's gate index. */
const GATE_INDEX = 'gates/index.yml';

/**
 * The projection's two file names, frozen for the same reason `TMP_NAME` is.
 * Both dashboard files are engine-owned, and
 * `dashboard-data.js.tmp` exists only inside this module's publish.
 *
 * A temp left behind by a killed writer heals itself: the shared publish path
 * reclaims one older than `canonical.STALE_TEMP_MS`, or stamped in the future,
 * on the next write. Only a temp younger than that is refused — it may belong
 * to a projector still running — and that refusal is a one-write warning, not
 * a disabled projection. A more eager unlink would race exactly that writer.
 */
const DASHBOARD = 'dashboard-data.js';
const DASHBOARD_TMP = 'dashboard-data.js.tmp';

/**
 * The dashboard viewer and where it ships: the page and its script, the
 * plugin's own copies, found from this module's location so every install of
 * the plugin — either variant — copies the files it was built with.
 */
const VIEWER = 'dashboard.html';
const VIEWER_FILES = [VIEWER, 'dashboard.js'];
const VIEWER_ASSETS = fileURLToPath(new URL('../../../orchestrator-framework/assets/', import.meta.url));

/**
 * The two refusals the shared publish path can raise while publishing the
 * projection — injected exactly as `COMMIT_CODES` is, and **never leaving this
 * module as refusals**.
 *
 * They are caught at the projection call site and turned into warning entries,
 * because the projection runs *after* the state rename: a refusal there could not
 * un-publish the state write and reporting one would turn a landed write into a
 * reported failure. So the writer's documented twenty-seven-code vocabulary does not
 * grow and neither code is owed a recovery row.
 */
const DASHBOARD_CODES = { unwritable: 'dashboard-unwritable', tempExists: 'dashboard-temp-exists' };

/**
 * The core-optional top-level blocks the writer reaches by name.
 *
 * These are siblings of `orchestrator:` and of the run's per-workflow context
 * block, never children of either. The contract tolerates a file that nests
 * `project_context` under `task_context` — it reports that shape rather than
 * refusing it — but the writer never produces it: every key here is located and
 * emitted at column 0, so a nested twin a hand-edited file carries is left
 * where it is and the canonical sibling is written beside it.
 *
 * They are listed separately from the rest of the vocabulary because the
 * writer's vocabulary is exactly this list plus the four keys below that are
 * not top-level blocks at all.
 */
const TOP_LEVEL_BLOCKS = ['project_context', 'related_tasks', 'verification_context', 'external_research'];

/**
 * The closed patch vocabulary. An unknown key is an error, not a no-op.
 *
 * Four of these name no top-level block: `nodes` edits entries inside
 * `workflow.nodes`, `context` is written into the run's context block, and
 * `phase_summaries`, the retired phase-summary mirror, is accepted and dropped
 * with a note. `workflow` and `node_summaries` are the two engine blocks. Everything else is a core
 * top-level block spelled exactly as the state contract spells it.
 */
const PATCH_KEYS = ['orchestrator', 'task', 'workflow', 'nodes', 'context', 'phase_summaries', 'node_summaries',
  ...TOP_LEVEL_BLOCKS];

/**
 * Fixed key order inside a one-line node entry. `attempt`, `asked_again`,
 * `reruns` and `sets` are written only where they mean something — a node a
 * revise has reset, a gate asked again for its open choices, a gate that offers
 * a revise, a gate whose continue options set its values — so every other line
 * keeps the bytes it always had.
 */
const NODE_KEYS = ['kind', 'status', 'attempt', 'asked_again', 'started', 'completed', 'needs', 'reruns', 'sets', 'on', 'values', 'answered_in',
  'dir', 'provider', 'session'];

/**
 * The node fields only this writer fills: `attempt` counts the revisions a
 * node has been reset by, `asked_again` how many of a gate's attempts only
 * asked it again after a driver answered its open choices, so nothing was
 * revised (`revisionAttempt`), `reruns` is the freeze's record of where each of a
 * gate's revise options sends the run, and `sets` its record of the values
 * each of a gate's continue options sets, and `answered_in` names the child
 * run's gate answer a skipped gate's guard read (`stampAnsweredIn`). A patch
 * that carries any of them has it dropped and noted, like a clock field — a
 * counter a caller could set is a budget a caller could reset, a value map a
 * caller could set is an answer the operator never gave, and a link a caller
 * could set is a reason the engine never traced.
 */
const WRITER_FIELDS = ['attempt', 'asked_again', 'reruns', 'sets', 'answered_in'];

/**
 * The statuses a node is never sent back to `pending` from by an ordinary
 * write. Every one of them records something that happened; `pending` records
 * that nothing has. Going `running` again is a re-drive and keeps its record in
 * the new clock; going `pending` is only ever a revise, which records why.
 */
const RECORDED_ENDS = new Set(['completed', 'failed', 'skipped', 'stopped']);

/** Fixed key order for the scalars beside `nodes:` in the workflow block. */
const WORKFLOW_KEYS = ['source', 'overlays', 'profile', 'graph_hash', 'grammar_version', 'name', 'stages'];

/**
 * The status mirror, and it is a mapping rather than a copy: a node carries one
 * of eight statuses, a summary one of five. `suspended` is the only one absent
 * on purpose: it never occurs in terminal mode, so a mirror that cannot be
 * spelled is simply not written.
 *
 * `waiting` — a parent node whose child run is still going — mirrors to
 * `in_progress`, because that is what it is in the shorter phase vocabulary.
 * Left out, a `nodes` patch carrying `status: waiting` would write no summary
 * mirror at all: a node that changed state with nothing in the summary saying
 * so. It stamps neither end, for the reason the two sets below give.
 *
 * `stopped` used to occur only on nodes a stop option left unexecuted, which
 * carry no summary, and it was left out on those grounds. Sub-runs made that
 * false: a `workflow:` node that ran, waited and then saw its child stop is
 * recorded `stopped`, and the write that adopts the outcome carries a summary
 * for it. It mirrors to `skipped`, the one member of the shorter vocabulary
 * that says "did not produce its outcome, and not because anything broke" — a
 * stop is a legitimate outcome and `failed` would read as the `RUN-FAILED` the
 * engine deliberately does not print. A stopped unexecuted node still writes no
 * summary; nothing about that changes by giving the status a spelling here.
 */
const STATUS_MIRROR = {
  pending: 'pending',
  running: 'in_progress',
  waiting: 'in_progress',
  completed: 'completed',
  skipped: 'skipped',
  failed: 'failed',
  stopped: 'skipped',
};

/**
 * The statuses that make the writer stamp a node's clock fields.
 *
 * `waiting` is in neither set on purpose: `started` was stamped when the node
 * went `running`, and `completed` is stamped when the child run ends. A
 * `waiting` stamp would record the node as finished while it is still waiting.
 *
 * `ONGOING` is what a node can be while its `started` still describes the
 * attempt in progress. Going `running` from anything else is a new attempt —
 * a first start or a re-drive — and gets a new clock.
 */
const STARTS = new Set(['running']);
const ENDS = new Set(['completed', 'failed', 'skipped']);

/**
 * The eight statuses a node may be recorded with — the state contract's own
 * node-status enum, closed here for the reason the patch vocabulary is closed.
 * A status outside it was written to disk and projected as `pending`, so a node
 * recorded `done` or `in_progress` read, to every reader, as a node that had
 * never started — and nothing downstream of it could become ready.
 */
const NODE_STATUSES = ['pending', 'running', 'waiting', 'suspended', 'completed', 'skipped', 'failed', 'stopped'];
const ONGOING = new Set(['running', 'waiting', 'suspended']);

/**
 * The node fields only this writer's clock may fill. A caller has no clock of
 * its own — a driven session has nothing to read one with — so a value it sends
 * is a time it already held, and the one it holds is usually the run's
 * `created`: every node then reads as having run for as long as the whole run.
 */
const CLOCK_FIELDS = ['started', 'completed'];

/** Scalars that YAML would read as something other than a string. */
const RESERVED = /^(?:true|false|yes|no|on|off|null|~)$/i;
const NUMBERISH = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/;

/**
 * A node id, spelled exactly as `lib/graph.mjs` spells it.
 *
 * The two are kept character-for-character identical on purpose. A writer
 * looser than the graph is the more dangerous half of a disagreement: this is
 * the component that takes arbitrary JSON on stdin, so every id the graph would
 * never produce — `__proto__` among them — reached the file through it.
 */
const NODE_ID = /^[a-z][a-z0-9-]{1,40}$/;

/**
 * The kind a task node may be recorded under besides its own scheme. Engine runs
 * have recorded every non-gate node as `task` since the first freeze, so the
 * spelling stays legal; a gate is always `gate`, and a `workflow:` node always
 * `workflow`, because those two are what `gate-brief` and `run-complete` read a
 * node's kind for.
 */
const TASK_KIND = 'task';

/** The warning the verbs resolve a definition of an unknown format under, as `workflow.mjs` spells it. */
const NEWER_FORMAT = 'newer-format';

/** The scheme of a node that starts a child run. */
const WORKFLOW_SCHEME = 'workflow:';

/**
 * The two values a `workflow:` node records about its child and declares
 * nowhere: the grammar reserves both names, because the node always carries
 * them itself.
 */
const RESERVED_VALUES = ['task_path', 'run_id'];

/**
 * The three keys of the pending-gate marker, and the two patterns its non-id
 * fields obey.
 *
 * `MIDNIGHT` is a separate test rather than a tighter pattern: the rule is
 * "measured, not formatted", which is a claim about where the value came from,
 * not about its spelling. A measured one never reads midnight: `stamp()` in the
 * shared `canonical.mjs` writes the second after it.
 */
const PENDING_KEYS = ['node', 'request', 'since'];
const REQUEST_PATH = /^gates\/[a-z0-9-]+\.request\.yml$/;

/**
 * The marker's one optional key: the id of the session that suspended on the
 * gate, in the caller's own word. Written only on a cockpit or dispatch run
 * whose host names its session (`pendingMarker`), never as null or empty, and
 * cleared with the marker. It names who asked, not who drives: the driver's
 * `session` is a separate value this key never touches.
 */
const PENDING_OPTIONAL_KEYS = ['asked_by_session'];

/**
 * The two keys of the child's parent link, and the spelling its path obeys.
 *
 * `PARENT_RUN` is the bare flow charset minus everything that would make the
 * value something other than a relative path: it accepts no leading `/`, no
 * backslash and no `.`/`..` segment, so what it admits is both emittable
 * unquoted and joinable onto the repository root. The segment test is separate
 * because a pattern that excluded `..` would also exclude the dated directory
 * names that carry dots in the wild.
 */
const PARENT_KEYS = ['run', 'node'];
const PARENT_RUN = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;
export const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const MIDNIGHT = /^\d{4}-\d{2}-\d{2}T00:00:00Z$/;

/**
 * A key in a block-map position, at any depth.
 *
 * Block *values* are prose and are quoted onto one line, but a block *key* is
 * emitted raw as `${pad}${key}:` and there is no escape that survives the
 * line-oriented readers. An unguarded key carrying `: ` or a newline does not
 * produce a bad-looking file: it produces extra lines at the emitter's chosen
 * column, and a key like `design: draft` is an ordinary thing for a summary
 * writer to produce. The write would report success, the shared reader would
 * still find the first `workflow:` block and accept it, and the first consumer
 * with a real YAML parser would fail on a duplicate key — a blocked session reached
 * through the success path. So the key is validated, never rewritten.
 */
export const BLOCK_KEY = /^[A-Za-z0-9._-]+$/;

/**
 * The positions that hold a person's own words: the task's title, description
 * and key, and every value under `orchestrator.options.inputs` — the task text,
 * a research question, a note, whatever a workflow declares a person types.
 * They are written as given, quotes, backslashes, brackets and line breaks
 * included, through the emitter's person-text mode (`canonical.scalar`), and
 * never refused: a refusal there is what pushes a session to reword the
 * person's text to get past it. Only the shared reader reads these positions,
 * and it decodes the JSON spelling that mode uses back byte for byte. Every
 * other position keeps the strict emitter.
 */
const TASK_TEXT = new Set(['title', 'description', 'key']);
const PERSON_TEXT = Object.freeze({ text: true });

/**
 * The nested mappings under `orchestrator:` that merge key by key instead of
 * replacing whole, and the reason each one is on the list rather than an
 * accident of shape.
 *
 * All four are **open maps whose keys are written by different nodes at
 * different times**, which is the whole of the test. `options` is the one that
 * cost a live run: `intake` writes `html_output` and `mockup_format`,
 * `gap-analysis` writes the `e2e_enabled` seed, `verification-options` writes
 * six more — and a replacing write meant an operator who had deliberately set
 * `html_output: false` silently got the dashboard and every companion report
 * back at the next option write, through the success path. `task_ids`,
 * `auto_fix_attempts` and `skipped_phases` are keyed by phase or node and are
 * filled in the same way, one entry per node as the run reaches it.
 *
 * Everything else under `orchestrator:` replaces, and deliberately:
 *
 *   driver          A closed contract shape, written whole by the engine at
 *                   init and rewritten whole by the daemon; a child run's
 *                   freeze takes its `features` from the parent's
 *                   (`seedFeatures`). Merged, a write demoting a run to
 *                   `{kind: terminal}` would leave the
 *                   cockpit's `cwd` and `session` standing beside it — a
 *                   combination the state contract does not describe and no
 *                   writer meant.
 *   gate_pending    One contract-shaped value, validated whole before it is
 *                   emitted. Merged, a write clearing the marker would leave
 *                   the answered gate's `node` and `request` standing beside a
 *                   null nobody wrote — a marker every reader would still read
 *                   as pending.
 *   parent          A child run's `{run, node}` link back to its parent,
 *                   validated whole before it is emitted. Written once, at the
 *                   freeze, and never edited afterwards, so there is no second
 *                   writer to merge with and a replacing write is what the key
 *                   means.
 *   completed_phases, failed_phases
 *                   Sequences the writer derives from the node statuses on
 *                   every write (`derivePhases`), so no patch sets them. Both
 *                   start as empty lists the freeze writes (`seedSequences`).
 *   the scalars     `started_phase` (derived beside them), `created`, `updated`, `task_path`,
 *                   `next_phase`, `type` — one value each, so a write of one is
 *                   a replacement by definition.
 *
 * `task:` carries no open map at all (`title`, `status`, `description`,
 * `tags[]`, `priority`, `key`, and the freeze's own `base_commit`, which only
 * `move-base` replaces afterwards, whole), so nothing under it merges and the
 * list stays qualified by its section rather than by key alone.
 *
 * A future open map added to the state contract must be added here too: the
 * default is to replace, so a mapping absent from this list is replaced
 * silently.
 */
const MERGED_MAPS = new Set([
  'orchestrator.options',
  'orchestrator.task_ids',
  'orchestrator.auto_fix_attempts',
  'orchestrator.skipped_phases',
]);

/**
 * The five context blocks the built-in workflows write. Any other workflow's
 * block is derived from its name (`contextBlockOf`), and the root accepts
 * exactly one, so which one a write means has to be derived rather than
 * assumed.
 */
const CONTEXT_BLOCKS = ['task_context', 'research_context', 'design_context', 'performance_context', 'migration_context'];

/** Every context block's name ends in this, built-in or derived. */
const CONTEXT_SUFFIX = '_context';

/**
 * The top-level keys the contract gives a meaning of its own. Two of them end
 * in the context suffix, so a workflow named `project` or `verification` would
 * derive a block that is already something else: its context writes would land
 * in the shared block every reader consults for a different purpose.
 */
const RESERVED_KEYS = new Set(['orchestrator', 'task', 'workflow', 'node_summaries', 'points', 'reopened', ...TOP_LEVEL_BLOCKS]);

/** Built-in workflow name to context block, from before the block was derived. */
const WORKFLOW_CONTEXT = {
  research: 'research_context',
  development: 'task_context',
  design: 'design_context',
  'product-design': 'design_context',
  performance: 'performance_context',
  migration: 'migration_context',
};

// ---------------------------------------------------------------------------
// entry point
// ---------------------------------------------------------------------------

/**
 * What a write that landed warns of, one text each, as a verb that writes on
 * the way to its own result prints it behind `warning: `: a file not written
 * (`warnings`), then the codes about the write's own record (`writeWarnings`).
 * Empty for a refusal, whose errors are the caller's to report.
 */
export function warningsOf(result) {
  if (!result?.ok) return [];
  return [
    ...(result.warnings ?? []).map(({ file, code, message }) => `${file ?? 'dashboard-data.js'} was not written (${code}: ${message}); the state write is unaffected`),
    ...(result.writeWarnings ?? []),
  ];
}

/**
 * Apply `patch` to the state file at `state`.
 *
 * Returns `{ok, changed, errors, warnings, ignored, undeclared, writeWarnings, notes, asking?}`. On a refusal `changed` is empty and
 * the file on disk is byte-for-byte what it was: every check that can refuse runs
 * before the rename, and the rename is the only thing that publishes a write.
 *
 * A write that installs `workflow:` into a file that carried none — the freeze —
 * also installs the dashboard viewer (see `installViewer`) and returns `banner`,
 * the startup lines `workflow.mjs` prints after the paths.
 *
 * `warnings` carries what went wrong *after* the write landed: the dashboard
 * projection, the viewer and the display files. It is data rather than a stderr line
 * because no module under `scripts/lib/` performs stdio: every refusal already
 * travels to `workflow.mjs` as data and is printed there, and this is the same
 * journey for something that is not a refusal.
 *
 * `writeWarnings` is kept apart from `warnings`: those name a file this write
 * did not publish, while these are code strings about the write's own record —
 * the autonomy policy it read (`policy-refused:…`), a gate it recorded skipped
 * that the skip-guard rule asks (`skip-guard-skipped:…`), provenance it
 * could not copy (`provenance-unusable:…`), or a child run's parent whose
 * autonomy ceiling or driver features it could not read
 * (`autonomy-ceiling-parent-unread:<run>`, `driver-features-parent-unread:<run>`)
 * — each printed as its own `warning:` line.
 *
 * `notes` carries the reason for each writer-owned value the patch sent and
 * the write dropped rather than refused — `orchestrator.classes_questions`, a
 * node summary's `asking`, an `orchestrator.options.ceiling` that would widen
 * or remove the run's autonomy ceiling, and in a run whose policy classes
 * questions a decision that would replace a writer-classed one or a triage
 * sent on a decision — one sentence each, printed as a `note:` line.
 *
 * `asking`, present only when the patch sent a node's `question_set` (the
 * classing write, `classQuestions`), lists the question ids still to ask, in
 * set order; `workflow.mjs` prints them on an `ask:` line.
 *
 * After the commit the write draws every page the run owes (`drawPagesOf`),
 * unless the run had already ended before it; a page it could not draw is a
 * warning. `companionMissing`, present only when it is not empty, lists
 * `{node, path}` for each page a node this write completed owes and that the
 * draw did not leave on disk (`companionCheck`); `workflow.mjs` prints one
 * `companion-missing:` line for each. It is data about the run, never a
 * refusal: the write landed.
 *
 * `next`, present only on a write that completed or skipped a node, is
 * `{id, title}` for the node due next or `{id: null}` when only the closing
 * patch is left (`nextCheck`); absent when nothing is due yet and the run is
 * not done. `workflow.mjs` prints it as the write's last `next:` line.
 *
 * The clock is read once, here, and handed to everything downstream. It used to be
 * read inside `apply`, which `writeState` never saw — so the projection would have
 * had to read a second one and a write could be stamped a second apart from the
 * file describing it.
 *
 * `moveBase`, given only by the `move-base` verb and never read from a patch, is
 * `{sha, dirty, reason}`: the commit the run's base moves to, the paths dirty
 * now and why (a string or null). The writer replaces `task.base_commit` from
 * the record the document holds (`applyMoveBase`).
 *
 * `taskGroups`, given only by `wave-start` and `group-done` and never read from
 * a patch, is `{kept, returned, reports}`: the plan's groups that are done, in
 * the plan's order, the items of the groups that have just returned, and the
 * absolute folder the groups' reports are in. The writer keeps `task_groups`
 * on the summary of the step that runs the plan from them, and lists the done
 * groups' reports in that step's `artifacts` (`taskGroupsOf`).
 *
 * `requirementResults`, given only by `findings-merge` and never read from a
 * patch, is the cycle's list of requirement results, each finding already the
 * run's issue number. The writer holds it to the shape
 * (`assertRequirementResults`) and records it whole as `requirement_results`
 * on the summary of the step that runs the verification
 * (`requirementResultsOf`).
 *
 * `secondCheck`, given only by `findings-merge` in a run that checks another
 * again and never read from a patch, is what the cycle found of that run's open
 * points (`second-check.mjs`), recorded whole as `second_check` on the summary
 * of the step that runs the verification; null takes an earlier cycle's away.
 *
 * `basedOn`, given only by `write-state --based-on`, is the digest of the state
 * the caller read (`state-digest.mjs`): the write is refused `state-changed`
 * when the file has another by now.
 *
 * The whole write, from the read to the projections, runs under the run's lock
 * (`state-lock.mjs`), so another command's entries are never written over and
 * an older write never draws over a newer one; one that cannot get it is
 * refused `state-locked`. What asks git is done outside: the freeze's base
 * commit and the person's name before, the tree the browser checks ran on
 * after the state has landed, the lock taken again for the projections, which
 * then draw the state as it stands. The write has landed by then, so they are
 * drawn with or without it.
 */
export function writeState(args) {
  const { state } = args;
  const base = aheadOfLock(state, args.patch);
  let landed = null;
  const result = withStateLock(state, () => {
    const write = writeHeld({ ...args, base });
    if (write.finish === undefined) return write;
    if (write.steps.length === 0) return write.finish();
    landed = write;
    return null;
  });
  if (landed === null) return result;
  landed.record();
  let done;
  withStateLock(state, () => {
    done = landed.finish(textNow(state));
  });
  return done ?? landed.finish();
}

/** The state file's text as it stands, or undefined when it cannot be read. */
function textNow(state) {
  try {
    return fs.readFileSync(state, 'utf8');
  } catch {
    return undefined;
  }
}

/**
 * What a write asks git, asked before it takes the lock: the name of the person
 * at this terminal, kept for the process, when the patch records an answer with
 * no name, and the base commit: the freeze's, returned as `baseAtFreeze` gives
 * it, or on a later write of a run whose freeze could not read git, the one
 * `baseLater` finds, null while there is none. Undefined on any other write.
 */
function aheadOfLock(state, patch) {
  if (!isPlainObject(patch)) return undefined;
  const runDir = path.dirname(path.resolve(state));
  const summaries = isPlainObject(patch.node_summaries) ? Object.values(patch.node_summaries) : [];
  // A decision under a name, or said to be nobody's answer, is never given this one.
  const unnamed = item => {
    const by = isPlainObject(item) ? decisionOf(item)?.by : undefined;
    return (by === undefined || by === null || by === 'operator') && isPlaceholderName(item?.answered_by);
  };
  if (summaries.some(each => isPlainObject(each) && (each.answer !== undefined || (Array.isArray(each.decisions) && each.decisions.some(unnamed))))) operatorName(runDir);
  const text = textNow(state) ?? '';
  if (!/^workflow:/m.test(text)) {
    if (!patch.workflow) return undefined;
    const checked = patch.workflow.name === SECOND_CHECK ? patch.orchestrator?.options?.inputs?.run : null;
    if (typeof checked !== 'string' || checked.trim() === '') return baseAtFreeze(projectRootOf(runDir));
    // A second check starts from the commit the run it checks started from.
    const second = startOf({ runDir, given: checked.trim(), definitionOf });
    return second.ok ? { ...second.base, second } : { second };
  }
  const unread = baseUnread(text);
  return unread === null ? undefined : baseLater(projectRootOf(runDir), unread.at);
}

/** The run's `task.base_unread`, while its state text holds one and no base commit; null otherwise. */
function baseUnread(text) {
  if (!/^ {2}base_unread:/m.test(text)) return null;
  try {
    const { task } = parseState(text);
    return isPlainObject(task?.base_unread) && !isPlainObject(task.base_commit) ? task.base_unread : null;
  } catch {
    return null;
  }
}

/**
 * `writeState` under the lock, up to the state file's rename: the refused
 * result, or `{steps, record, finish}`, the write landed. `steps` are the steps
 * whose browser checks' tree is still to be recorded, by `record`; `finish`
 * draws the projections, from another text of the state when it is given one,
 * and returns the result.
 */
function writeHeld({ state, patch, regress = null, host = null, moveBase = null, taskGroups = null, requirementResults = null, secondCheck = undefined, shipped = SHIPPED_HOST, basedOn = null, base = undefined, adopts = null, reopen = null }) {
  const warnings = [];
  // What `apply` reports back about the record it built. `changed`: the dotted
  // paths it wrote. `ignored`: the clock fields the patch carried and the
  // writer dropped, as dotted paths — data rather than a stderr line, for the
  // reason `warnings` is. `undeclared`: the node values this write recorded
  // that the definition does not declare (`assertValues`), on the same terms.
  // `writeWarnings`: code strings about the write's own record; see above.
  const changed = [];
  const ignored = [];
  const undeclared = [];
  const writeWarnings = [];
  const notes = [];
  const refused = err => ({ ok: false, changed: [], errors: [{ code: err.code, message: err.message }], warnings });
  try {
    if (basedOn !== null) assertBasedOn(state, basedOn);
    const misplaced = checkPatch(patch);
    const doc = readDoc(state);
    requoteSummaries(doc, changed, notes);
    if (misplaced !== null) patch = ownContextRouted(doc, patch, misplaced, notes);
    patch = nestedContextLifted(doc, patch, notes);
    // A choice opened again holds the run: the patch is its answer, or nothing that moves a step (`heldPatch`). Any other run is read no further.
    const reread = reopen === null && doc.has('reopened') ? typedOf(doc) : null;
    const open = reread === null ? null : openChoice(reread);
    if (open !== null) {
      const otherVerb = [regress, moveBase, taskGroups, requirementResults, adopts].some(each => each !== null) || secondCheck !== undefined;
      patch = otherVerb ? null : heldPatch(reread, open, patch, path.dirname(path.resolve(state)));
      if (patch === null) throw new Refusal('state-choice-open', `${heldLine(reread, state)}. Nothing was written`);
      if (patch.node_summaries !== undefined) reopen = { open };
    } else if (reread !== null) patch = withoutTakenBack(reread, patch, writeWarnings);
    const now = canonical.stamp();
    // The top-level keys the file already carries, plus the ones this write
    // means to introduce: anything else in the candidate came from a value,
    // and a value that reaches column 0 is an injection.
    const allowed = new Set(topLevelKeys(doc.text()));
    // Read before `apply`, which installs the block: the banner marks the
    // write that starts a run, and a later write re-sending `workflow:` into a
    // file that already carries one is not that write.
    const hadWorkflow = doc.has('workflow');
    // Each node's status before this write, which is what tells a node this
    // write completed from one completed earlier: the registration fix in
    // `apply` and the companion check below both judge only the former.
    const before = statusesOf(doc.text());
    // Whether the run had already ended before this write: a finished run's
    // pages are never drawn again, while the write that ends it still draws.
    const endedBefore = runEnded(doc.text());
    // `asking`: the ids a classing write left to ask, null when the write sent no question set.
    // `evidence`: who answered the run's last question (`answerEvidence`), null when nothing is
    // judged; `noteUse`: what of a person's note this write relied on (`assertPersonAnswered`);
    // `picks`: the answers to open choices this write newly records (`sentPicks`), and `explain`
    // the choices a driver's answer asks about first, `{gate, choices}` (`explainFirst`);
    // `reworked`: the steps whose question set this write records a change to;
    // `answered`: the open choices answered before it (`answeredChoices`);
    // `adopts`: the step whose finished sub-run this write takes over, given only by the hand-off.
    const answeredBefore = answeredChoices(doc.text());
    const out = { answered: answeredBefore, changed, ignored, undeclared, writeWarnings, notes, asking: null, before, evidence: null, noteUse: null, picks: [], explain: [], leftOut: [], reworked: [], base, adopts, reopen };
    for (const key of apply(doc, patch, now, path.dirname(path.resolve(state)), out, regress, host, checkMoveBase(moveBase), taskGroups, shipped, requirementResults, secondCheck)) allowed.add(key);
    const text = doc.text();
    selfCheck(text, state, allowed);
    // Before the state commit, so a refusal out of the index leaves the state
    // file exactly as it was — `writeState`'s standing promise. The index is a
    // mirror of the request files, which already carry the answer by the time
    // this write is issued, so refreshing it early is never wrong: it is the
    // state file that is about to catch up, not the index. The projection below
    // sits on the other side of the commit, for the opposite reason.
    if (settled(text) && syncIndex(path.dirname(path.resolve(state)))) {
      changed.push(GATE_INDEX);
    }
    commit(state, text);
    const trouble = lockTrouble(state);
    if (trouble !== null) {
      writeWarnings.push(`state-unlocked — no lock file could be made in the run's display folder (${trouble}), so nothing kept a second command from writing at the same moment; this write landed`);
    }
    // Only once the write has landed: a refused write never retires a note.
    if (out.noteUse !== null) retireNote(path.dirname(path.resolve(state)), out.noteUse, out.evidence, warnings);
    // Recorded as soon as the write has landed, so an edit made from here on is
    // one the browser checks did not see.
    const checked = browserStepsOf(state, text, before, warnings);
    const finish = (shown = text) => {
      try {
        return finishWrite(shown);
      } catch (err) {
        if (err instanceof Refusal) return refused(err);
        throw err;
      }
    };
    return { steps: checked, record: () => browserChecksOf(state, text, checked, warnings), finish };

    // What follows the commit; `shown` is the state the projections draw.
    function finishWrite(shown) {
      // The run's document pages, drawn from the state this write committed and
      // so after the commit: a refused write draws nothing. A page that cannot
      // be drawn is a warning, on the projection's terms, and the missing-page
      // check below names it.
      if (!endedBefore) drawPagesOf(state, shown, warnings);
      // After the commit, and the asymmetry against `syncIndex` above is
      // deliberate: the index mirrors request files that are already on disk, so
      // publishing it early can never be wrong, while the dashboard is a projection
      // OF THIS WRITE — projected before the rename it would describe a state the
      // run might never have. A projection failure is a warning and never a refusal:
      // the state write already landed and un-publishing it is not on offer.
      project(state, shown, now, changed, warnings);
      const freeze = Boolean(patch.workflow) && !hadWorkflow;
      if (freeze) createFolders(state, text, warnings);
      if (freeze) installViewer(state, text, changed, warnings);
      const banner = freeze ? bannerOf(state, text) : null;
      // After the viewer, so the status file's dashboard link sees the page the
      // freeze just installed; on the projection's terms, a warning at worst.
      warnings.push(...display(state, shown, now, banner));
      const result = { ok: true, changed, errors: [], warnings, ignored, undeclared, writeWarnings, notes: [...new Set(notes)] };
      if (freeze) result.banner = [hasParentLink(text) ? BANNER_CHILD : `${BANNER_RELAY}.`, ...banner.lines].map(line => `${line}\n`).join('');
      if (out.asking !== null) result.asking = out.asking;
      const companionMissing = companionCheck(text, path.dirname(path.resolve(state)), before);
      if (companionMissing.length) result.companionMissing = companionMissing;
      const opening = documentCheck(text, path.dirname(path.resolve(state)), before);
      if (opening.length) result.documentOpening = { lines: [...opening, `${MEND_LINE}`] };
      if (out.reworked.length) result.reworked = out.reworked;
      const picked = pickedLines(text, path.dirname(path.resolve(state)), answeredBefore);
      if (picked.length) result.picked = picked;
      if (out.explain.length) {
        const patchFile = shellPath(path.join(path.dirname(path.resolve(state)), '.state-patch.json'));
        result.explain = out.explain.map(({ gate, choices }) => ({ gate, lines: explainLines(choices, { target: gateTarget(state, gate), patchFile }) }));
      }
      // An answer to a choice opened again: what it leaves to correct, then the step due before, or what the run still waits on.
      const held = open === null ? null : heldLine(parseState(text), state);
      if (held !== null) result.held = held;
      if (out.reanswered) result.reanswered = out.reanswered;
      const next = held !== null ? null : nextCheck(text, state, before, picked.length > 0) ?? (out.reanswered ? answeredNext({ doc: parseState(text), runDir: path.dirname(path.resolve(state)) }) : null);
      if (next !== null) result.next = next;
      return result;
    }
  } catch (err) {
    if (err instanceof Refusal) return refused(err);
    throw err;
  }
}

/**
 * The startup banner: its lines — the workflow and the task, how many checkpoints
 * the user will be asked at, where the run lives and its dashboard, and the
 * first phase by its title. The freeze returns them under a first line telling
 * the orchestrating model to tell the user what they say, each line ending in
 * a newline, and the run's `display/banner.json` holds them without that line.
 *
 * It is data for the same reason `warnings` is: no module under `scripts/lib/`
 * performs stdio. It exists so the user learns where a run lives from a
 * channel that always renders — the freeze's own output — rather than from a
 * paragraph the orchestrating model may or may not compose. Runs showed the
 * output itself is not enough: it landed in a collapsed tool result after the
 * changed paths, and the model moved straight on. So the writer prints it first,
 * opening on the instruction to tell the user, and the changed paths follow.
 * The model composes its own message from it: the terminal collapses tool
 * output to a count, so nothing here is seen until the model writes it.
 * The dashboard line reads the committed state, so an `html_output: false` the
 * same patch carries is already in force; the checkpoints and the first phase
 * are counted from the nodes the committed block holds, whether the patch sent
 * them or the writer filled them in. Beside the lines, the same facts as
 * fields — the counts as numbers, the directory and dashboard as `file://`
 * URLs — for the display file, whose reader draws them its own way.
 */
function bannerOf(state, text) {
  const runDir = path.dirname(path.resolve(state));
  const doc = parseState(text);
  // The committed block, not the patch's: a freeze may leave `nodes` out for
  // the writer to fill from the frozen graph, and only the text has them then.
  const workflow = isPlainObject(doc.workflow) ? doc.workflow : {};
  const title = isPlainObject(doc.task) ? doc.task.title : undefined;
  // Folded onto one line: a hand-written file can carry a block-scalar title,
  // and its line breaks would add lines to a banner of fixed lines.
  const folded = title === undefined || title === null ? '' : String(title).replace(/\s*[\r\n]+\s*/g, ' ').trim();
  const lines = isPlainObject(workflow.nodes) ? workflow.nodes : {};
  const nodes = Object.keys(lines);
  const gates = nodes.filter(id => isPlainObject(lines[id]) && lines[id].kind === 'gate').length;
  const { titles } = displayOfRun(doc, runDir);
  const name = typeof workflow.name === 'string' && workflow.name !== '' ? humanize(workflow.name) : 'Workflow';
  const checkpoints = gates > 1 ? `up to ${gates}` : gates === 1 ? 'one' : 'none';
  const dashboard = htmlOutput(doc) ? pathToFileURL(path.join(runDir, VIEWER)).href : null;
  const first = nodes.length ? titleOf(titles, nodes[0]) : null;
  return {
    lines: [
      `Maister run started: ${name}`,
      `Task: ${folded !== '' ? folded : '(untitled)'}`,
      `Checkpoints: ${checkpoints}${gates ? ' where you decide' : ''}`,
      `Directory: ${runDir}`,
      `Dashboard: ${dashboard ?? 'none (html_output is false)'}`,
      `First phase: ${first ?? '(none)'}`,
    ],
    workflow: name,
    task: folded !== '' ? folded : null,
    checkpoints: gates,
    first_phase: first,
    run_dir: runDir,
    run_url: pathToFileURL(runDir).href,
    dashboard,
  };
}

/**
 * The startup banner's lines for the run whose state file is `state`, as the
 * freeze printed them, without the line addressed to the model; null when the
 * file cannot be read. `node-brief` repeats them on a run's first brief, so a
 * banner the session kept in its thinking still reaches the person.
 */
export function startBanner(state) {
  try {
    return bannerOf(state, fs.readFileSync(state, 'utf8')).lines;
  } catch {
    return null;
  }
}

/** The banner's first line, read by the orchestrating model rather than shown: it asks for a message the person sees. */
export const BANNER_RELAY = 'Show the person the lines below as text before your next tool call, in this same turn, each line copied as printed and never only in your thinking: the reply that makes that call opens with them, never a reply of its own';
/**
 * The relay line's tail, by what the write-state verb's opener did after the
 * freeze: it is told only once the opener has run, so it never says the
 * dashboard is open when it did not open.
 */
export const BANNER_OPENED = '; the dashboard is already open: run no opener';
export const BANNER_UNOPENED = '; the dashboard did not open: tell the person to open its Dashboard link in a browser, and run no opener';

/**
 * The relay line with the opener's outcome told: `opened` is `'opened'`,
 * `'failed'`, or null when nothing was opened (`--no-open`, an opted-out
 * environment, a run with no page to open). `banner` is the freeze's printed
 * banner; a child's, whose first line relays nothing, comes back as it is.
 */
export function bannerAfterOpen(banner, opened) {
  const relay = `${BANNER_RELAY}.\n`;
  if (typeof banner !== 'string' || !banner.startsWith(relay) || opened === null) return banner;
  return `${BANNER_RELAY}${opened === 'opened' ? BANNER_OPENED : BANNER_UNOPENED}.\n${banner.slice(relay.length)}`;
}
/**
 * Does this state text carry a parent link — is it a child run's? Decided from
 * the parsed `orchestrator.parent`, never from the text alone: the freeze writes
 * `workflow.nodes` one indented line per node, so a node named `parent` puts the
 * same indented key in a top-level run's file. The text match only spares the
 * parse when no such key appears at all.
 */
function hasParentLink(text) {
  if (!/^ +parent:/m.test(text)) return false;
  try {
    return isPlainObject(parseState(text).orchestrator?.parent);
  } catch {
    return false;
  }
}
/** The first line of a child run's banner: the parent's walk goes on, so nothing is relayed. */
export const BANNER_CHILD = 'A sub-run\'s banner: do not relay it to the user; the parent\'s walk goes on.';

/**
 * Does the state this write produces have no gate pending?
 *
 * The test is the resulting state, not the patch. A driver's answer is folded
 * with editor tools, `gate_pending: null` written last, and then re-validated
 * through this writer with the empty patch — a patch that never mentions the
 * marker, on the one write that closes the gate's row. While a marker is set
 * the gate writer owns the index and regenerates it in its own call, so a
 * write then leaves it alone; with none set, the index is synced and reported
 * only when its bytes change.
 */
function settled(text) {
  return settledState(parseState(text));
}

/** `settled` over a state already parsed. */
function settledState(typed) {
  const orchestrator = typed.orchestrator;
  if (!isPlainObject(orchestrator)) return true;
  const value = orchestrator.gate_pending;
  return value === null || value === undefined;
}

/**
 * Hold the patch to the closed vocabulary. Returns the one unknown key that may
 * be the run's own context block sent top-level — a `<name>_context` key, sent
 * without `context` — for `ownContextRouted` to judge once the file is read;
 * null when there is none. Any other unknown key is refused here.
 */
function checkPatch(patch) {
  if (!isPlainObject(patch)) throw new Refusal('state-patch-invalid', 'the patch must be a JSON object');
  const known = new Set(PATCH_KEYS);
  const unknown = Object.keys(patch).filter(key => !known.has(key));
  if (unknown.length === 1 && isContextBlock(unknown[0]) && !Object.hasOwn(patch, 'context')) return unknown[0];
  if (unknown.length) throw unknownKey(unknown[0]);
  return null;
}

function unknownKey(key) {
  return new Refusal('state-patch-unknown-key', `the patch key "${key}" is not one of ${PATCH_KEYS.join(', ')}`);
}

/**
 * The run's own context block, sent under its block name instead of under
 * `context`, written as `context` with a note: the block it names is exactly
 * the one `context` writes, so nothing is guessed. A block name the run does
 * not derive — another workflow's, or a misspelling — is refused as any
 * unknown key is, since writing it anywhere would put the values where no
 * reader of this run looks.
 */
function ownContextRouted(doc, patch, key, notes) {
  let own;
  try {
    own = contextBlock(doc, patch);
  } catch (err) {
    if (err instanceof Refusal) throw unknownKey(key);
    throw err;
  }
  if (own !== key) throw unknownKey(key);
  const { [key]: context, ...rest } = patch;
  notes.push(`wrote the supplied ${key} as context, the patch key that writes this run's context block; send it under context`);
  return { ...rest, context };
}

/**
 * The run's own context block named again inside `context`, one level too
 * deep: `context` already writes that block, so the map sent under its name
 * holds the block's keys, and they are written as such, with a note. Left
 * where it was sent, it became `<block>.<block>`, which no reader consults.
 *
 * One rule for every block, built-in or derived, since the name is the one
 * `contextBlock` gives this run. A key sent at both levels is refused: which
 * of the two values was meant is not the writer's to pick. A value that is not
 * a map is no block and stays a key as sent (null still clears it), and so
 * does any other name ending in the suffix. A run whose block cannot be
 * derived is left to the refusal the context write itself gives.
 */
function nestedContextLifted(doc, patch, notes) {
  const context = patch.context;
  if (!isPlainObject(context) || !Object.keys(context).some(key => isContextBlock(key) && isPlainObject(context[key]))) return patch;
  let own;
  try {
    own = contextBlock(doc, patch);
  } catch (err) {
    if (err instanceof Refusal) return patch;
    throw err;
  }
  if (!Object.hasOwn(context, own) || !isPlainObject(context[own])) return patch;
  const { [own]: inner, ...beside } = context;
  const twice = Object.keys(inner).find(key => Object.hasOwn(beside, key));
  if (twice !== undefined) {
    throw new Refusal('state-patch-invalid',
      `the patch sends ${twice} twice, under context and under context.${own}, which names the same block. `
      + 'Nothing was written. Send each key once, directly under context');
  }
  notes.push(`wrote the keys sent under context.${own} as ${own}'s own keys: context already writes this run's ${own}; send them directly under context`);
  return { ...patch, context: { ...beside, ...inner } };
}

// ---------------------------------------------------------------------------
// the dashboard projection
// ---------------------------------------------------------------------------

/**
 * Publish `dashboard-data.js` from the state this write just committed.
 *
 * The only impure part of the feature: `dashboard.mjs` derives the bytes and this
 * function reads the side inputs and writes the file, the same split
 * `diagram.mjs` and its caller already use.
 *
 * It **catches everything**. A `Refusal` out of the publish path and any other
 * `Error` both become one warning entry and a normal return, so no projection
 * fault ever reaches `writeState`'s outer `catch` — which would report a landed
 * state write as a refused one, the single worst outcome available here.
 *
 * The committed text is parsed rather than re-read. It is free, and a re-read
 * opens a window in which another writer could have moved the file: the
 * projection would then describe a state this invocation did not write.
 */
function project(state, text, now, changed, warnings) {
  try {
    const runDir = path.dirname(path.resolve(state));
    const doc = parseState(text);
    const target = path.join(runDir, DASHBOARD);

    if (!htmlOutput(doc)) {
      // Stat first, so `changed` reports a removal that happened rather than one
      // that was attempted: a caller reading `changed` is reading what this write
      // did to the directory. `dashboard.html` is never touched — it is the viewer,
      // not the data, and an operator who turns the option off is turning off the
      // regeneration, not deleting the page they may still open on the old data.
      let existed = false;
      try {
        existed = fs.statSync(target).isFile();
      } catch {
        existed = false;
      }
      fs.rmSync(target, { force: true });
      if (existed) changed.push(DASHBOARD);
      return;
    }

    publishData(runDir, viewOf(doc, runDir), now);
    changed.push(DASHBOARD);
  } catch (err) {
    warnings.push(projectionWarning(err));
  }
}

/** What `dashboard.render` reads for one run, from its parsed state. */
function viewOf(doc, runDir) {
  const definition = definitionOf(doc, runDir);
  const executor = dashboard.executorNodeOf(definition) ?? fallbackExecutor(doc);
  const display = displayOfRun(doc, runDir);
  const pages = pagesOfRun({ doc, runDir, executor });
  const view = {
    state: doc,
    display,
    gates: gateRequests(runDir),
    progress: progressOf(doc, definition, runDir),
    declared: declaredOf(doc, definition, runDir),
    verifier: dashboard.verifierNodeOf(definition),
    executor,
    place: { runDir, root: projectRootOf(runDir) },
    companionsOff: companionsOffOf(doc, runDir),
    pages,
    attempts: attemptsOf(runDir, pages),
    specifications: specificationFacts(doc, runDir),
  };
  const waiting = pendingWaiting(doc, runDir, display);
  if (waiting !== undefined) view.waiting = waiting;
  return view;
}

/**
 * The checkpoint a driver's request waits on, as the dashboard's `waiting`
 * record `{node, title, question, since, read_first}`, or undefined: while
 * `orchestrator.gate_pending` names a node whose request file
 * `gates/<node>.request.yml` reads `kind: gate` and is open as the shared
 * reader judges it (`unansweredRequests`), so the dashboard and the gate
 * index never disagree. `title` is the gate's definition title, else the
 * question; `since` the marker's; `read_first` up to three of the request's
 * `context.artifacts`, each with its page.
 */
function pendingWaiting(doc, runDir, display) {
  const pending = isPlainObject(doc.orchestrator) ? doc.orchestrator.gate_pending : null;
  if (!isPlainObject(pending) || typeof pending.node !== 'string' || pending.node === '') return undefined;
  const node = pending.node;
  let open;
  try {
    open = unansweredRequests(runDir);
  } catch {
    return undefined;
  }
  if (!open.includes(node)) return undefined;
  let request;
  try {
    request = parseState(fs.readFileSync(path.join(runDir, 'gates', `${node}${REQUEST_SUFFIX}`), 'utf8'));
  } catch {
    return undefined;
  }
  if (!isPlainObject(request) || request.kind !== 'gate') return undefined;
  const question = typeof request.question === 'string' ? request.question : '';
  const context = isPlainObject(request.context) ? request.context : {};
  const files = Array.isArray(context.artifacts) ? context.artifacts : [];
  return {
    node,
    title: waitingTitle(display, node, question),
    question,
    since: typeof pending.since === 'string' ? pending.since : canonical.stamp(),
    read_first: files
      .filter(file => typeof file === 'string' && file !== '')
      .slice(0, READ_FIRST_MAX)
      .map(file => ({ path: file, href: pageOfFile(runDir, file) })),
  };
}

/** A waiting checkpoint's title: the gate's definition title, else its question; never the node id. */
function waitingTitle(display, node, question) {
  const titles = isPlainObject(display) && isPlainObject(display.titles) ? display.titles : {};
  return Object.hasOwn(titles, node) && typeof titles[node] === 'string' && titles[node] !== '' ? titles[node] : question;
}

/** The copies a revise keeps under `gates/attempts/` (`keepAttempt` in `revise.mjs`), by their two name shapes. */
const ATTEMPT_REQUEST = /^([^.]+)\.(\d+)\.request\.txt$/;
const ATTEMPT_EXPLAINER = /^([^.]+)\.(\d+)\.([^.]+)\.explainer\.html$/;

/**
 * The attempts each gate's revises kept, by gate: `[{attempt, request,
 * explainers}]` in attempt order, `request` the copy's run-relative path or
 * null, `explainers` `[{href, name}]`, `name` the one the run's pages give
 * that step's explainer, else "Explainer". `{}` when nothing was kept.
 */
function attemptsOf(runDir, pages) {
  const attempts = Object.create(null);
  let names;
  try {
    names = fs.readdirSync(path.join(runDir, 'gates', 'attempts'));
  } catch {
    return attempts;
  }
  const entryOf = (gate, n) => {
    const list = attempts[gate] ?? (attempts[gate] = []);
    let entry = list.find(each => each.attempt === n);
    if (!entry) list.push(entry = { attempt: n, request: null, explainers: [] });
    return entry;
  };
  const nameOf = step => {
    const page = (Array.isArray(pages) ? pages : []).find(each => each.kind === 'explainer' && each.phase === step);
    return page && typeof page.name === 'string' ? page.name : 'Explainer';
  };
  for (const name of names.sort()) {
    const request = ATTEMPT_REQUEST.exec(name);
    if (request) {
      entryOf(request[1], Number(request[2])).request = `gates/attempts/${name}`;
      continue;
    }
    const explainer = ATTEMPT_EXPLAINER.exec(name);
    if (explainer) entryOf(explainer[1], Number(explainer[2])).explainers.push({ href: `gates/attempts/${name}`, name: nameOf(explainer[3]) });
  }
  for (const list of Object.values(attempts)) list.sort((a, b) => a.attempt - b.attempt);
  return attempts;
}

/** `dashboard-data.js` written from `view`, through its temp file. */
function publishData(runDir, view, now) {
  canonical.commit({
    target: path.join(runDir, DASHBOARD),
    text: dashboard.render(view, { now }),
    tmp: path.join(runDir, DASHBOARD_TMP),
    codes: DASHBOARD_CODES,
  });
}

/** A projection's failure as one warning entry `{code, message}`. */
function projectionWarning(err) {
  const code = err instanceof Refusal ? err.code : DASHBOARD_CODES.unwritable;
  // `Refusal` prefixes its own message with its code, which is what makes the
  // code the first stderr token on the refusal path. Here the code is a field,
  // and `workflow.mjs` spells it itself — so the prefix is stripped rather than
  // printed twice inside one set of parentheses.
  const raw = err && err.message ? String(err.message) : String(err);
  const prefix = `${code}: `;
  return { code, message: raw.startsWith(prefix) ? raw.slice(prefix.length) : raw };
}

/**
 * The projection from the state file as it is on disk: `dashboard-data.js`
 * written as a state write's projection writes it, and never the state file.
 * Nothing is written when the run's HTML output is off. Returns the warnings,
 * each `{code, message}`: it catches everything, on the projection's terms.
 */
export function projectRun({ state, waiting = undefined }) {
  try {
    const runDir = path.dirname(path.resolve(state));
    const doc = parseState(fs.readFileSync(state, 'utf8'));
    if (!htmlOutput(doc)) return [];
    const view = viewOf(doc, runDir);
    // A driver's request that waits gives `waiting` already (`pendingWaiting`);
    // a published panel's record, when there is one, is the one kept.
    if (typeof waiting === 'function') {
      const panel = waiting(runDir, doc, view);
      if (panel !== undefined) view.waiting = panel;
    }
    publishData(runDir, view, canonical.stamp());
    return [];
  } catch (err) {
    return [projectionWarning(err)];
  }
}

/** The most review files a waiting checkpoint names to read first. */
const READ_FIRST_MAX = 3;

/**
 * The projection again, with the checkpoint that waits for an answer: run
 * directly after a checkpoint's panel is published, it reads the panel
 * (`display/next.json`) and, when the panel's `kind` is `gate`, writes the
 * data with `waiting` — `{node, title, question, since, read_first}`. `title`
 * is the gate's definition title, else the panel's question, never the node id
 * or the panel's header. `since`
 * is kept from the data on disk when that already waits on the same node;
 * `read_first` is up to three of the panel's review files, each with its page,
 * `href` null when it has none. No state is written, and a state write's
 * projection never carries the key, so the write that records the answer
 * clears it — unless a driver's request still waits under the pending marker
 * (`pendingWaiting`). Returns the warnings; it catches everything.
 */
export function reprojectWaiting({ state }) {
  return projectRun({
    state,
    waiting: (runDir, doc, view) => {
      const panel = JSON.parse(fs.readFileSync(path.join(runDir, DISPLAY_DIR, NEXT_PANEL), 'utf8'));
      if (!isPlainObject(panel) || panel.kind !== 'gate' || typeof panel.node !== 'string') return undefined;
      const review = Array.isArray(panel.parts) ? panel.parts.find(part => isPlainObject(part) && part.key === 'review') : null;
      const files = review && Array.isArray(review.files) ? review.files : [];
      const read_first = files
        .filter(file => isPlainObject(file) && typeof file.path === 'string' && file.path !== '')
        .slice(0, READ_FIRST_MAX)
        .map(file => ({ path: file.path, href: pageOfFile(runDir, file.path) }));
      return {
        node: panel.node,
        title: waitingTitle(view.display, panel.node, typeof panel.question === 'string' ? panel.question : ''),
        question: typeof panel.question === 'string' ? panel.question : '',
        since: waitingSince(runDir, panel.node) ?? canonical.stamp(),
        read_first,
      };
    },
  });
}

/** The page a review file has, from the run directory: itself when it is a page, its `.html` twin on disk; else null. */
function pageOfFile(runDir, file) {
  const spelled = file.split('\\').join('/');
  if (/\.html?$/i.test(spelled)) return isFile(path.join(runDir, spelled)) ? spelled : null;
  if (!/\.md$/i.test(spelled)) return null;
  const page = spelled.replace(/\.md$/i, '.html');
  return isFile(path.join(runDir, page)) ? page : null;
}

/** The `since` of the data on disk when it already waits on `node`, else null. */
function waitingSince(runDir, node) {
  try {
    const text = fs.readFileSync(path.join(runDir, DASHBOARD), 'utf8');
    const data = JSON.parse(text.slice(text.indexOf('=') + 1).trim().replace(/;$/, ''));
    return isPlainObject(data.waiting) && data.waiting.node === node && typeof data.waiting.since === 'string' ? data.waiting.since : null;
  } catch {
    return null;
  }
}

/**
 * The steps this write completed that declare the browser report: the ones
 * whose tree `browserChecksOf` records.
 */
function browserStepsOf(state, text, before, warnings) {
  try {
    const runDir = path.dirname(path.resolve(state));
    const doc = parseState(text);
    const nodes = isPlainObject(doc.workflow) && isPlainObject(doc.workflow.nodes) ? doc.workflow.nodes : {};
    const ids = Object.keys(nodes).filter(id => isPlainObject(nodes[id]) && nodes[id].status === 'completed' && before[id] !== 'completed');
    // The report first: most writes complete a step long before there is one,
    // and need no definition read.
    if (!ids.length || !fs.existsSync(path.join(runDir, browserReport()))) return [];
    const declared = definitionOf(doc, runDir)?.nodes;
    return ids.filter(node => {
      const artifacts = isPlainObject(declared) && isPlainObject(declared[node]) ? declared[node].outputs?.artifacts : null;
      return isPlainObject(artifacts) && Object.values(artifacts).includes(browserReport());
    });
  } catch (err) {
    warnings.push({ file: BROWSER_TREE, code: BROWSER_UNRECORDED, message: err && err.message ? String(err.message) : String(err) });
    return [];
  }
}

/**
 * The tree the browser checks ran on, recorded for each of `steps`
 * (`browser-checks.mjs`). It hashes the whole checkout, which can take minutes,
 * so it never runs under the run's lock. A tree that could not be taken is a
 * warning, on the projection's terms.
 */
function browserChecksOf(state, text, steps, warnings) {
  try {
    const runDir = path.dirname(path.resolve(state));
    const doc = parseState(text);
    const recorded = isPlainObject(doc.task?.base_commit) ? doc.task.base_commit.sha : null;
    for (const node of steps) {
      const error = recordBrowserChecks({
        runDir, projectRoot: projectRootOf(runDir), node, started: doc.workflow.nodes[node].started, base: typeof recorded === 'string' ? recorded : null,
        fixes: Array.isArray(doc.node_summaries?.[node]?.fixes_applied) ? doc.node_summaries[node].fixes_applied.map(fixOf).filter(fix => fix !== null) : [],
      });
      if (error !== null) warnings.push({ file: BROWSER_TREE, code: BROWSER_UNRECORDED, message: error });
    }
  } catch (err) {
    warnings.push({ file: BROWSER_TREE, code: BROWSER_UNRECORDED, message: err && err.message ? String(err.message) : String(err) });
  }
}

/** What a warning names, and its code, when the code the browser checks ran on could not be recorded. */
const BROWSER_TREE = 'the code the browser checks ran on, in verification/browser-checks.json,';
const BROWSER_UNRECORDED = 'browser-checks-unrecorded';

/**
 * Draw every page the run owes from the state this write just committed, on
 * the projection's terms: a page that cannot be drawn is one warning naming
 * it, and nothing here reaches `writeState`'s outer `catch`. Which pages, and
 * how each is written only when its text changed, is `pages.mjs`'s to say.
 */
function drawPagesOf(state, text, warnings) {
  try {
    const runDir = path.dirname(path.resolve(state));
    const drawn = drawRunPages({ doc: parseState(text), runDir });
    for (const page of drawn.pages) {
      if (page.status === 'undrawn') warnings.push({ file: page.page, code: PAGE_UNDRAWN, message: page.reason });
    }
  } catch (err) {
    warnings.push({ file: 'the run\'s pages', code: PAGE_UNDRAWN, message: err && err.message ? String(err.message) : String(err) });
  }
}

/** The warning code of a page a write could not draw. */
const PAGE_UNDRAWN = 'page-undrawn';

/** Whether the state text records the run as ended; false when it cannot be read. */
function runEnded(text) {
  try {
    const task = parseState(text).task;
    return isPlainObject(task) && RUN_ENDED.has(task.status);
  } catch {
    return false;
  }
}

/**
 * Publish the run's display files from the state this write just committed —
 * the status, the banner at the freeze, the session's pointer — on the
 * projection's terms: every failure is a warning, and nothing here reaches
 * `writeState`'s outer `catch`. The files and why each exists are
 * `display-files.mjs`'s to say.
 */
function display(state, text, now, banner) {
  try {
    const runDir = path.dirname(path.resolve(state));
    const doc = parseState(text);
    const definition = definitionOf(doc, runDir);
    return publishRun({
      runDir,
      doc,
      now,
      titles: displayOfRun(doc, runDir).titles,
      dashboard: dashboardUrl(doc, runDir),
      artifacts: artifactsOf(doc, runDir),
      progress: progressOf(doc, definition, runDir),
      verifier: dashboard.verifierNodeOf(definition),
      executor: dashboard.executorNodeOf(definition) ?? fallbackExecutor(doc),
      banner,
    });
  } catch (err) {
    return [{ file: DISPLAY_DIR, code: 'display-unwritable', message: err && err.message ? String(err.message) : String(err) }];
  }
}

/**
 * Every artifact path the run's nodes declare, relative to the run directory,
 * sorted and each once — for a reader that tells a run's own outputs from the
 * other files written into its folder. A path outside the run directory (a
 * sub-run's) is left out; so is every path when the definition cannot be read.
 */
function artifactsOf(doc, runDir) {
  const paths = new Set();
  for (const declared of Object.values(declaredOf(doc, definitionOf(doc, runDir), runDir))) {
    for (const spelled of Object.values(declared)) {
      if (typeof spelled === 'string' && spelled !== '' && !spelled.startsWith('..')) paths.add(spelled);
    }
  }
  return [...paths].sort();
}

/**
 * Create the folders the run's declared artifacts open with, at the freeze
 * only — `analysis/`, `implementation/`, or whatever a project's own workflow
 * names — so a node or an agent writing a declared artifact finds its folder
 * there. Prose saying the folders existed was read literally: an agent whose
 * tools create no parent folder stopped on one nobody had made, and an
 * instruction to make them is one a model can skip, where the freeze cannot be.
 *
 * The first segment only, and never one that is itself a declared artifact:
 * a deeper folder can be a directory artifact (`analysis/design-context`)
 * whose absence is how the run tells a step that wrote nothing. A sub-run's
 * artifacts belong to its own run, which makes its own. An existing folder is
 * left as it is. Folders are not files, so `changed` does not list them; a
 * failure is a warning after a write that already landed, on the viewer's
 * terms, and never a refusal.
 */
function createFolders(state, text, warnings) {
  const runDir = path.dirname(path.resolve(state));
  const declared = artifactsOf(parseState(text), runDir);
  const folders = new Set(declared.filter(each => each.includes('/')).map(each => each.split('/')[0]));
  for (const folder of folders) {
    if (folder === '' || folder === '.' || declared.includes(folder)) continue;
    try {
      fs.mkdirSync(path.join(runDir, folder), { recursive: true });
    } catch (err) {
      warnings.push({ file: `${folder}/`, code: 'folder-uncreated', message: err && err.message ? String(err.message) : String(err) });
    }
  }
}

/**
 * Copy the dashboard viewer, its page and its script, into the run directory,
 * at the freeze only.
 *
 * `dashboard-data.js` is regenerated on every write, but it is only data; the
 * page and the script that render it are static files the run directory needs
 * once, so the freeze — the write that starts a run — installs them, each on
 * its own terms.
 *
 * Never over an existing file, a link included: an operator's own page or an
 * older viewer they still open stays as it is. Skipped when the run has turned
 * `html_output` off. A failure is a warning after a write that already landed,
 * the same terms as the projection, and never a refusal.
 */
function installViewer(state, text, changed, warnings) {
  if (!htmlOutput(parseState(text))) return;
  const runDir = path.dirname(path.resolve(state));
  for (const name of VIEWER_FILES) {
    try {
      fs.copyFileSync(path.join(VIEWER_ASSETS, name), path.join(runDir, name), fs.constants.COPYFILE_EXCL);
      changed.push(name);
    } catch (err) {
      if (err && err.code === 'EEXIST') continue;
      warnings.push({ file: name, code: 'viewer-uncopied', message: err && err.message ? String(err.message) : String(err) });
    }
  }
}

/**
 * The dashboard's two files copied again into a run that is resumed, over the
 * files that are there, each only when its bytes differ from the plugin's own
 * copy, and the two together or not at all: the page is no use without its
 * script, and a run from before the script was a file of its own holds a page
 * that works alone. Each file that differs is first written beside its place;
 * only then is each renamed into place, the script before the page, so a link
 * where a file was is replaced and never written through. When one cannot be
 * put in place, the one already renamed is put back as it was (`putBack`) and
 * the run keeps the dashboard it had. Returns `{written, warnings}`: the names
 * written, and one `{file, code, message}` naming the file that stopped the
 * copy, on the projection's terms. The caller decides whether the run is one
 * to write in.
 */
export function refreshViewer(runDir) {
  const staged = [];
  const placed = [];
  let at = null;
  try {
    for (const name of [...VIEWER_FILES].reverse()) {
      at = name;
      const target = path.join(runDir, name);
      const source = fs.readFileSync(path.join(VIEWER_ASSETS, name));
      const before = standingAt(target);
      if (before.bytes && before.bytes.equals(source)) continue;
      const entry = { name, target, tmp: `${target}.tmp`, before };
      staged.push(entry);
      fs.writeFileSync(entry.tmp, source);
    }
    for (const entry of staged) {
      at = entry.name;
      fs.renameSync(entry.tmp, entry.target);
      placed.push(entry);
    }
  } catch (err) {
    for (const entry of placed) putBack(entry);
    for (const entry of staged) {
      try {
        fs.rmSync(entry.tmp, { force: true });
      } catch {
        // What cannot be removed is left; the warning below is what is said.
      }
    }
    return { written: [], warnings: [{ file: at, code: 'viewer-uncopied', message: err && err.message ? String(err.message) : String(err) }] };
  }
  return { written: VIEWER_FILES.filter(name => staged.some(entry => entry.name === name)), warnings: [] };
}

/**
 * What stands at `file`, kept so it can be put back: `{none: true}` for
 * nothing, `{link}` for a link (never read through), `{bytes}` for a file,
 * and `{}` for anything that cannot be read.
 */
function standingAt(file) {
  let stat;
  try {
    stat = fs.lstatSync(file);
  } catch (err) {
    return err && err.code === 'ENOENT' ? { none: true } : {};
  }
  try {
    return stat.isSymbolicLink() ? { link: fs.readlinkSync(file) } : { bytes: fs.readFileSync(file) };
  } catch {
    return {};
  }
}

/**
 * Put back what stood where the refresh placed a file, when the other file
 * could not follow: the file's bytes, the link, or nothing. What could not be
 * read before is left as placed, and a failure here is left too: the caller's
 * warning already says the copy did not land.
 */
function putBack({ target, tmp, before }) {
  try {
    if (before.bytes) {
      fs.writeFileSync(tmp, before.bytes);
      fs.renameSync(tmp, target);
    } else if (before.none || before.link !== undefined) {
      fs.rmSync(target, { force: true });
      if (before.link !== undefined) fs.symlinkSync(before.link, target);
    }
  } catch {
    // Left as it is.
  }
}

/**
 * Whether this run wants the dashboard at all, defaulting to **true**.
 *
 * `html_output` is an operator option written by `intake` and merged by every
 * later option write, and a run that never set it gets the dashboard. Absence of
 * the key, of the `options` map or of the whole `orchestrator:` block all mean
 * the same thing, and only the literal `false` turns the projection off — an
 * explicit `null` is an unset option, which is how the other option keys spell
 * "not decided".
 *
 * Both on-disk forms are handled for free because `state-read.parse` reads a
 * one-line flow map and a block map alike. `Doc.scalar` handles neither and is
 * deliberately not used here.
 */
export function htmlOutput(doc) {
  const orchestrator = isPlainObject(doc.orchestrator) ? doc.orchestrator : null;
  if (!orchestrator) return true;
  const options = isPlainObject(orchestrator.options) ? orchestrator.options : null;
  if (!options || !Object.hasOwn(options, 'html_output')) return true;
  return options.html_output !== false;
}

/**
 * The run's dashboard as a `file://` URL an operator can open from a terminal,
 * or null when the run has none: `html_output` is false, or the viewer is not in
 * the run directory. The link is shown once at the run's start (the freeze
 * banner), at a resume and at the end, never at every gate.
 */
export function dashboardUrl(doc, runDir) {
  if (!htmlOutput(doc)) return null;
  const viewer = path.join(runDir, VIEWER);
  return fs.existsSync(viewer) ? pathToFileURL(viewer).href : null;
}

/**
 * The workflow definition behind this run, or null.
 *
 * The order is the whole point. A single `locateWorkflow(workflow.source)` returns
 * null for most runs, because `locateWorkflow` passes its argument through
 * `bareWorkflowName` and therefore rejects a path — and a path is the commonest
 * `source` form, the one `workflow.mjs --definition <path>` records. The failure
 * would be silent: no definition, no `display`, no `icon_hint` on any phase, one
 * fallback glyph everywhere, and nothing anywhere saying so.
 *
 * So: the path first, then the name resolution for `builtin:<name>` and a bare
 * name, then the run's own `workflow.name` for the state files that record a bare
 * literal `builtin` as their source.
 *
 * The run's overlays and profile are folded in, read by the same `sourcesOf` the
 * display is: a node an overlay added declares its outputs and what it uses only
 * in the overlay, so a base-only read would register none of its artifacts and
 * hang no progress on it. An overlay that cannot be read leaves the base as it
 * is.
 *
 * Any failure at any step yields null, or the base alone, and never fails the
 * write.
 */
export function definitionOf(doc, runDir) {
  const sources = sourcesOf(isPlainObject(doc.workflow) ? doc.workflow : {}, runDir);
  if (sources === null) return null;
  const base = sources.definition.doc ?? null;
  if (sources.overlays.some(overlay => overlay.doc === null || overlay.errors.length)) return base;
  try {
    return foldDefinition(sources);
  } catch {
    return base;
  }
}

/**
 * The icons and titles the run's phases are drawn with: the definition's
 * `display:` block merged with its overlays' and the selected profile's, the way
 * `display.mjs` merges them — so a node an overlay added carries the title the
 * overlay gave it. Cosmetic, so an overlay that cannot be read is left out
 * rather than costing every other title, and any failure yields the empty
 * display: every phase then shows its humanized id.
 */
export function displayOfRun(doc, runDir) {
  try {
    const sources = sourcesOf(isPlainObject(doc.workflow) ? doc.workflow : {}, runDir);
    if (sources === null) return displayOf();
    return displayOf({ ...sources, overlays: sources.overlays.filter(overlay => overlay.doc) });
  } catch {
    return displayOf();
  }
}

/**
 * The HTML companions a run owes: `{merged, definition}`, where `merged` is the
 * `html_companions:` block of the definition the run froze, merged with its
 * overlays', the selected profile's and, last, the project config's the freeze
 * recorded (`companionsOf`, `workflowConfigOf`), and `definition` the
 * folded document the run executes, which `owedCompanions` reads the declared
 * paths from. Null when no definition is found or the base cannot be read, so
 * a caller can tell "owes nothing" from "cannot say".
 *
 * Read by the same `sourcesOf` the display and `definitionOf` are, so the
 * companions a check holds a node to come from the files the run froze and not
 * from whatever a reader would locate today. An overlay that cannot be read is
 * left out of the merge, as `definitionOf` leaves it out of the fold. A caller
 * that has already read them passes `sources`, so they are read once.
 */
export function companionsOfRun(doc, runDir, read = undefined, { withConfig = true } = {}) {
  try {
    const sources = read !== undefined ? read : sourcesOf(isPlainObject(doc.workflow) ? doc.workflow : {}, runDir);
    if (sources === null || !isPlainObject(sources.definition.doc)) return null;
    const definition = definitionOf(doc, runDir);
    if (definition === null) return null;
    const config = withConfig ? workflowConfigOf(doc)?.html_companions ?? null : null;
    return { merged: companionsOf({ ...sources, overlays: sources.overlays.filter(overlay => overlay.doc), config }), definition };
  } catch {
    return null;
  }
}

/**
 * The document kinds a run declares: `{merged, definition}`, where `merged` is
 * the `document_kinds:` block of the definition the run froze, merged with its
 * overlays' and the selected profile's (`documentKindsOf`), and `definition` the
 * folded document `ownedDocuments` reads the declared paths from. Read as
 * `companionsOfRun` reads, from the files the run froze; null when no definition
 * is found or it cannot be read.
 */
export function documentKindsOfRun(doc, runDir, read = undefined) {
  try {
    const sources = read !== undefined ? read : sourcesOf(isPlainObject(doc.workflow) ? doc.workflow : {}, runDir);
    if (sources === null || !isPlainObject(sources.definition.doc)) return null;
    const definition = definitionOf(doc, runDir);
    if (definition === null) return null;
    return { merged: documentKindsOf({ ...sources, overlays: sources.overlays.filter(overlay => overlay.doc) }), definition };
  } catch {
    return null;
  }
}

/**
 * The markdown artifacts whose HTML page the project's config turned off for
 * this run: owed by the definition, its overlays and the profile, and no
 * longer once the recorded `workflow_config.html_companions` is laid over
 * them. Declared paths, task-relative, in node order; [] when the run recorded
 * no such block or the definition cannot be read. The dashboard drops a key
 * document's card for each, since a document with no page is not meant for
 * review there.
 */
export function companionsOffOf(doc, runDir) {
  const config = workflowConfigOf(doc);
  if (!isPlainObject(config?.html_companions) && !isPlainObject(config?.explainers)) return [];
  let sources;
  try {
    sources = sourcesOf(isPlainObject(doc.workflow) ? doc.workflow : {}, runDir);
  } catch {
    return [];
  }
  const kept = companionsOfRun(doc, runDir, sources);
  const owed = companionsOfRun(doc, runDir, sources, { withConfig: false });
  if (kept === null || owed === null) return [];
  const nodes = isPlainObject(owed.definition?.nodes) ? owed.definition.nodes : {};
  const off = [];
  for (const id of Object.keys(nodes)) {
    const still = new Set(owedCompanions(kept, id).map(each => each.md));
    for (const { md } of owedCompanions(owed, id)) if (!still.has(md) && !off.includes(md)) off.push(md);
    // An explainer page the config turned off is a key page not meant for
    // review either: its declared path joins the list, so its card goes too.
    const explainer = explainerOf(nodes[id]);
    if (explainer !== null && explainerOff(config, id) && !off.includes(explainer.path)) off.push(explainer.path);
  }
  return off;
}

/** The reasons an explainer page is not written, each the sentence the step records under `absent`. */
export const EXPLAINER_OFF = Object.freeze({
  html: 'HTML output is off for this run.',
  config: "The project's config turns this explainer off.",
});

/**
 * The explainer page `node` declares, as the step that writes it reads it:
 * `{key, path}` with the page's declared path, relative to the task directory,
 * when it is to be written, and `{key, path, off}` with `off` the reason to
 * record when it is not — the run's
 * `html_output` is off, or the project's config turned it off — and null when
 * the node declares none, is a gate or a dispatch, or the definition cannot be
 * read. `definition` is the folded document the run executes, when the caller
 * has already read it.
 */
export function explainerState(doc, runDir, node, definition = undefined) {
  const folded = definition !== undefined ? definition : definitionOf(doc, runDir);
  const declared = isPlainObject(folded?.nodes) && isPlainObject(folded.nodes[node]) ? folded.nodes[node] : null;
  if (declared === null || declared.type === 'gate' || (typeof declared.dir === 'string' && declared.dir !== '')) return null;
  const explainer = explainerOf(declared);
  if (explainer === null) return null;
  if (!htmlOutput(doc)) return { ...explainer, off: EXPLAINER_OFF.html };
  if (explainerOff(workflowConfigOf(doc), node)) return { ...explainer, off: EXPLAINER_OFF.config };
  return explainer;
}

/**
 * The definition a run froze and the overlays it recorded, each read as the
 * reader returns it (`{file, doc, errors}`), plus the profile: `{definition,
 * overlays, profile}`, or null when no definition is found. Overlay paths are
 * taken against the project root, as the freeze recorded them. Each caller
 * decides what an unreadable source costs it.
 */
export function sourcesOf(workflow, runDir) {
  const file = definitionPathOf({ workflow }, runDir);
  if (file === null) return null;
  const root = projectRootOf(runDir);
  const overlays = Array.isArray(workflow.overlays) ? workflow.overlays : [];
  return {
    definition: readDefinition(file),
    overlays: overlays.map(overlay => readDefinition(path.resolve(root, String(overlay)))),
    profile: workflow.profile ?? null,
  };
}

/**
 * The file `definitionOf` reads, or null — the same lookup order, returned as a
 * path. Exported for `gate-brief`, which re-reads the definition a run froze and
 * must find it exactly where the projection does: two copies of this order would
 * let the brief and the dashboard read different files for one run.
 */
export function definitionPathOf(doc, runDir) {
  const workflow = isPlainObject(doc.workflow) ? doc.workflow : {};
  const root = projectRootOf(runDir);
  const source = typeof workflow.source === 'string' && workflow.source !== '' ? workflow.source : null;

  let file = null;
  if (source !== null) {
    // Against the run's project root, never the process cwd, for the reason
    // `projectRootOf` gives: a relative source read from wherever the writer
    // happened to start takes another project's definition, silently.
    const direct = path.resolve(root, source);
    if (isFile(direct)) file = direct;
    else file = located(source, root);
  }
  if (file === null && typeof workflow.name === 'string' && workflow.name !== '') {
    file = located(workflow.name, root);
  }
  return file;
}

/**
 * The workflow name the autonomy policy's rows are matched against for this
 * run: `generated` when the definition it froze is a file in its project's
 * generated-chain home (`.maister/workflows/generated/`), else the run's own
 * `workflow.name`. A generated chain is planned under a fresh name each time,
 * so rows keyed by that name could never reach it; its own name, task
 * directory and recorded source stay as they are. The definition is found by
 * `definitionPathOf`, the lookup every other reader of the run uses, so a run
 * frozen before this rule existed is classed by it too. Without a run
 * directory there is no project to judge by, and the own name is used.
 */
export function policyWorkflowOf(doc, runDir) {
  const workflow = isPlainObject(doc?.workflow) ? doc.workflow : {};
  const name = typeof workflow.name === 'string' ? workflow.name : undefined;
  if (runDir === null || runDir === undefined) return name;
  const file = definitionPathOf(doc, runDir);
  if (file === null) return name;
  const home = path.join(projectRootOf(runDir), '.maister', 'workflows', 'generated');
  return path.dirname(path.resolve(file)) === home ? GENERATED_WORKFLOW : name;
}

/** The base definition `locateWorkflow` finds for a name, or null. */
function located(name, root) {
  const hit = locateWorkflow(name, root);
  return hit ? hit.base : null;
}

// The project root, derived from the run directory alone (`run-dirs.mjs`).
export { projectRootOf, runPlace };

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function isDirectory(file) {
  try {
    return fs.statSync(file).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Every gate request beside this run, parsed, keyed by node id.
 *
 * The suffix is the one `gate-index.mjs` exports rather than a second spelling of
 * it, because that is exactly the part that must never drift. The index's own
 * `requestMeta` is deliberately not widened: it reads two keys as a convenience
 * for the index and widening it would make the index's scanner serve an unrelated
 * shape.
 *
 * A request file that cannot be read or parsed is skipped rather than failing the
 * projection: one unreadable gate card is a card that does not render, while a
 * throw here would cost the operator the whole dashboard.
 */
function gateRequests(runDir) {
  const gates = Object.create(null);
  const dir = path.join(runDir, 'gates');
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return gates;
  }
  for (const name of names.sort()) {
    if (!name.endsWith(REQUEST_SUFFIX)) continue;
    try {
      gates[name.slice(0, -REQUEST_SUFFIX.length)] = parseState(fs.readFileSync(path.join(dir, name), 'utf8'));
    } catch {
      continue;
    }
  }
  return gates;
}

/**
 * The executor phase's interior progress, keyed by its node id; `{}` when the run
 * has no plan and no work log on disk yet.
 *
 * The node id comes from the definition wherever it can be read, and only falls
 * back to the frozen ids when it cannot — a frozen list is the route that silently
 * excludes every definition whose executor node is named otherwise. The fallback
 * is narrowed against the run's own frozen node map, so a `progress` entry is
 * never attached to a node this run does not have.
 */
function progressOf(doc, definition, runDir) {
  const progress = Object.create(null);
  const plan = planFileOf(doc, runDir);
  const log = path.join(runDir, 'implementation', 'work-log.md');
  if (!isFile(plan) || !isFile(log)) return progress;

  let derived;
  try {
    derived = dashboard.deriveProgress(fs.readFileSync(plan, 'utf8'), fs.readFileSync(log, 'utf8'), { sequential: doc?.orchestrator?.options?.sequential === true });
  } catch {
    return progress;
  }
  if (derived === null || derived === undefined) return progress;

  const node = dashboard.executorNodeOf(definition) ?? fallbackExecutor(doc);
  if (node !== null) progress[node] = derived;
  return progress;
}

/**
 * Each node's declared artifact paths, keyed by node id and then by artifact
 * key, spelled the way the node's summary registers them (`registeredPath`), so
 * a sanctioned absence on the dashboard names the path its hero card and its
 * phase would have linked. Empty when the definition cannot be read: the
 * projection then shows the reason without a path rather than guessing one.
 */
function declaredOf(doc, definition, runDir) {
  const declared = {};
  const nodes = isPlainObject(definition?.nodes) ? definition.nodes : {};
  const workflow = isPlainObject(doc.workflow) ? doc.workflow : {};
  const run = { runDir, root: projectRootOf(runDir), nodes: isPlainObject(workflow.nodes) ? workflow.nodes : {} };
  for (const [id, node] of Object.entries(nodes)) {
    if (!isPlainObject(node) || !isPlainObject(node.outputs?.artifacts)) continue;
    const registered = registeredPath(node, id, run);
    const paths = {};
    for (const [key, declaredPath] of Object.entries(node.outputs.artifacts)) {
      const spelled = typeof declaredPath === 'string' && !declaredPath.includes('${') ? registered(declaredPath) : null;
      if (spelled !== null) paths[key] = spelled;
    }
    declared[id] = paths;
  }
  return declared;
}

/**
 * The documents a step declares a kind for that are on disk and readable, as
 * `{key, path, kind, text}`, `path` spelled the way the step's summary registers
 * it. A document that is missing or cannot be read is left out: nothing here
 * refuses a write.
 */
function documentsOnDisk(doc, kinds, runDir, nodeId) {
  const node = isPlainObject(kinds.definition?.nodes) ? kinds.definition.nodes[nodeId] : null;
  if (!isPlainObject(node)) return [];
  const workflow = isPlainObject(doc.workflow) ? doc.workflow : {};
  const registered = registeredPath(node, nodeId, { runDir, root: projectRootOf(runDir), nodes: isPlainObject(workflow.nodes) ? workflow.nodes : {} });
  const found = [];
  for (const owned of ownedDocuments(kinds, nodeId)) {
    const spelled = registered(owned.path);
    if (spelled === null) continue;
    try {
      found.push({ ...owned, path: spelled, text: fs.readFileSync(path.resolve(runDir, spelled), 'utf8') });
    } catch {
      continue;
    }
  }
  return found;
}

/**
 * A run's declared documents on disk as a function of a step's id
 * (`documentsOnDisk`), each step read once: what `open-choices.mjs` reads the
 * corrections still owed from. Every step reads as having none when the
 * definition cannot be read.
 */
export function documentsOfRun(doc, runDir) {
  const kinds = documentKindsOfRun(doc, runDir);
  const read = new Map();
  return nodeId => {
    if (kinds === null) return [];
    if (!read.has(nodeId)) read.set(nodeId, documentsOnDisk(doc, kinds, runDir, nodeId));
    return read.get(nodeId);
  };
}

/**
 * The answers to open choices a text holds, by the choice's name: what each
 * was answered with and where. Empty when the text names no choice at all.
 */
function answeredChoices(text) {
  const found = new Map();
  if (!text.includes('choice-')) return found;
  try {
    for (const each of runChoices(parseState(text))) {
      if (each.state === 'answered') found.set(each.choice, `${each.at}|${each.way ?? ''}|${each.answer}`);
    }
  } catch {
    // A state that cannot be read has no answers to report.
  }
  return found;
}

/** The choices of the run answered otherwise than `answeredBefore` (`answeredChoices`) holds them. */
function freshAnswers(typed, answeredBefore) {
  return runChoices(typed).filter(each => each.state === 'answered' && answeredBefore.get(each.choice) !== `${each.at}|${each.way ?? ''}|${each.answer}`);
}

/**
 * What a write prints for each answer to an open choice it newly records, as
 * data: `[{gate, name, lines}]`, `gate` the checkpoint that holds a pick or
 * null for an answer given inside a step or at a checkpoint already closed,
 * which goes on by the `next:` line. `lines` are `chosen:`, `correct:`
 * (left out with no document to correct), `words:` for an answer in the person's
 * own words (`wordsLine`), and for a pick `check:` and, once no
 * choice of the checkpoint is left unanswered and a step it closes declares an
 * explainer that is on disk, `rebuild:`, then a `recommend:` for each closed
 * step whose recommendation was made before the answers and a `reply:` for each
 * line of the person's change still short of done, or done for a reason the
 * answers may have overtaken (`replyLines`). Never throws: documents or a
 * definition that cannot be read give fewer lines.
 */
function pickedLines(text, runDir, answeredBefore) {
  if (!text.includes('choice-')) return [];
  try {
    const typed = parseState(text);
    const fresh = freshAnswers(typed, answeredBefore);
    if (fresh.length === 0) return [];
    const documentsOf = documentsOfRun(typed, runDir);
    const nodes = isPlainObject(typed.workflow?.nodes) ? typed.workflow.nodes : {};
    let byId = null;
    const graphNodes = () => {
      if (byId === null) {
        let graph = null;
        try {
          graph = isPlainObject(typed.workflow) ? provenGraph(typed.workflow, runDir).graph ?? null : null;
        } catch {
          graph = null;
        }
        byId = new Map((graph?.nodes ?? []).map(node => [node.id, node]));
      }
      return byId;
    };
    return fresh.map(each => {
      const gate = each.at === HELD_APPROVAL || nodes[each.at]?.kind === 'gate' ? each.at : null;
      const lines = [chosenLine(each.question, each.answer)];
      const corrected = correctLine(each, documentsToCorrect(typed, documentsOf, each));
      if (corrected !== null) lines.push(corrected);
      const words = wordsLine(each);
      if (words !== null) lines.push(words);
      if (gate !== null) {
        lines.push(checkLine(gate, each.choice));
        const closed = closedSteps(typed, gate, graphNodes());
        if (choicesAt(typed, gate, graphNodes()).length === 0) {
          for (const id of closed) {
            const page = explainerState(typed, runDir, id);
            if (page !== null && page.off === undefined && fs.existsSync(path.resolve(runDir, page.path))) lines.push(rebuildLine(page.path));
          }
          // Several picks in one write ask it once, after the last.
          if (!CLOSED_STATUSES.includes(nodes[gate]?.status) && fresh.findLast(other => other.at === gate) === each) lines.push(...recommendLines(typed, gate, graphNodes()), ...replyLines(typed, gate));
        }
      }
      // A checkpoint an option beside the picks answered goes on by the `next:` line, never its brief.
      return { gate: CLOSED_STATUSES.includes(nodes[gate]?.status) ? null : gate, name: each.choice, lines };
    });
  } catch {
    return [];
  }
}

/** The first frozen executor id the run's own node map declares, or null. */
function fallbackExecutor(doc) {
  const workflow = isPlainObject(doc.workflow) ? doc.workflow : {};
  const nodes = isPlainObject(workflow.nodes) ? workflow.nodes : {};
  return dashboard.EXECUTOR_FALLBACK.find(id => Object.hasOwn(nodes, id)) ?? null;
}

// ---------------------------------------------------------------------------
// applying the patch
// ---------------------------------------------------------------------------

/**
 * The order matters in one place only: `task:` is applied before `workflow:`,
 * because installing a workflow block into a file with no task block is
 * refused, and a patch that creates both in one invocation must be allowed to.
 *
 * Returns the top-level keys this write means to introduce, which is what lets
 * the self-check tell an intended block from an injected one.
 *
 * `now` is supplied by the caller rather than read here. The write and the
 * dashboard projection derived from it have to carry one timestamp: two
 * `canonical.stamp()` calls in one invocation can straddle a second boundary, and
 * a data file stamped a second before the state it describes is a data file whose
 * freshness cannot be reasoned about.
 *
 * `host` is the `--host` the call named, or null; only the freeze reads it
 * (`seedDelegation`). `moveBase` is `writeState`'s option of that name, checked;
 * `taskGroups` its option of that name. `shipped` is the host this copy ships
 * for (`SHIPPED_HOST`) unless a caller names another; the answer evidence reads
 * it, never the freeze's `host`.
 */
function apply(doc, patch, now, runDir, out, regress = null, host = null, moveBase = null, taskGroups = null, shipped = SHIPPED_HOST, requirementResults = null, secondCheck = undefined) {
  const { changed, ignored, undeclared, writeWarnings, notes } = out;
  const intended = new Set(['orchestrator']);
  if (out.reopen !== null) intended.add('reopened');
  if (out.reopen?.entry) takeBack(doc, out.reopen, changed);
  // The run's frozen graph, proven, for the checks that need the definition;
  // resolved at most once per write, and only if one of them asks.
  const graphOf = frozenGraphOf(doc, runDir);
  // Who answered the run's last question, on the Copilot, Codex, Antigravity
  // CLI and opencode builds only, read from the state before any part of the patch lands
  // (`answerEvidence`): null leaves every path below as it was.
  const prior = NOTE_HOSTS.has(shipped) && runDir !== null && doc.has('workflow') ? typedOf(doc) : null;
  out.evidence = prior === null ? null : answerEvidence(runDir, prior, shipped);
  // Before any pass reads `patch.nodes`: a closing patch's unexecuted nodes
  // sent `skipped` are recorded as the `stopped` a run's end leaves them.
  patch = stopUnexecuted(doc, patch, runDir, notes);
  // A child run is written where its parent recorded it, or not at all.
  assertSubrunPath(doc, patch.orchestrator, runDir);
  // A top-level run is frozen only in a run folder, or not at all.
  if (Boolean(patch.workflow) && !doc.has('workflow')) {
    assertRunFolder(doc, patch, runDir);
    assertRunFolderDated(doc, patch, runDir);
  }

  // `updated` is this write's own stamp, set last below; a patch value for it
  // is dropped here, before it can land and before its spelling is judged.
  let orchestrator = patch.orchestrator;
  if (isPlainObject(orchestrator) && Object.hasOwn(orchestrator, 'updated')) {
    const { updated: _supplied, ...rest } = orchestrator;
    orchestrator = rest;
    ignored.push('orchestrator.updated');
  }
  // `policy_hash` is the freeze's own record of the policy it applied, so a
  // patch value for it is dropped the same way, on every write.
  if (isPlainObject(orchestrator) && Object.hasOwn(orchestrator, 'policy_hash')) {
    const { policy_hash: _supplied, ...rest } = orchestrator;
    orchestrator = rest;
    ignored.push('orchestrator.policy_hash');
  }
  // `classes_questions` is the freeze's own record too, dropped the same way.
  if (isPlainObject(orchestrator) && Object.hasOwn(orchestrator, 'classes_questions')) {
    const { classes_questions: _supplied, ...rest } = orchestrator;
    orchestrator = rest;
    notes.push(FACT_NOTE);
  }
  // The phase fields are derived from the node statuses on every write
  // (`derivePhases`), so a value a patch sends for one is dropped, with a note.
  const sentPhases = isPlainObject(orchestrator) ? PHASE_FIELDS.filter(key => Object.hasOwn(orchestrator, key)) : [];
  if (sentPhases.length) {
    orchestrator = Object.fromEntries(Object.entries(orchestrator).filter(([key]) => !PHASE_FIELDS.includes(key)));
    notes.push(phasesNote(sentPhases));
  }

  // The policy, loaded at most once per write and only by a rule that reads it.
  const freezing = Boolean(patch.workflow) && !doc.has('workflow');
  // A run's first write records what the run is. The freeze seeds a `task`
  // block of its own for the base commit, so the check reads the patch and
  // the file as they stood, never the block the writer is about to add.
  const second = freezing ? out.base?.second ?? null : null;
  if (second !== null) {
    if (!second.ok) throw new Refusal(second.code, second.message);
    // Its title names the run it checks, so every list of runs shows which one.
    patch = { ...patch, task: { ...patch.task, title: `Second check: ${second.link.title}` } };
    if (second.note !== null) notes.push(second.note);
  }
  if (freezing && !titled(patch.task?.title) && !titled(doc.scalar(['task', 'title']))) {
    throw new Refusal('state-workflow-without-task', WITHOUT_TASK);
  }
  let loaded = null;
  const policyNow = () => (loaded ??= loadPolicy());
  // A child's parent state, read at most once per freeze and only by a rule
  // that needs it; null when it cannot be read.
  let parentRead;
  const parentNow = () => (parentRead ??= { orchestrator: readParentState(orchestrator.parent, runDir)?.orchestrator ?? null }).orchestrator;
  // Before `applyScalars`, which would otherwise write the values as sent.
  orchestrator = dropSubagents(orchestrator, notes);
  orchestrator = dropProject(orchestrator, notes);
  orchestrator = dropWorkflowConfig(orchestrator, notes);
  orchestrator = narrowDelegation(doc, orchestrator, freezing, notes);
  if (freezing) {
    orchestrator = seedCeiling(orchestrator, policyNow, parentNow, writeWarnings);
    orchestrator = seedFeatures(orchestrator, parentNow, writeWarnings);
    orchestrator = seedSubagents(orchestrator, patch.workflow, runDir, writeWarnings);
    orchestrator = seedProject(orchestrator, runDir, writeWarnings);
    orchestrator = seedWorkflowConfig(orchestrator, patch.workflow, runDir, writeWarnings, driverKindAt(doc, orchestrator));
    orchestrator = seedConfigOptions(orchestrator, runDir, writeWarnings);
    orchestrator = seedDelegation(orchestrator, host);
    orchestrator = seedTaskPath(orchestrator, runDir, notes);
  } else {
    orchestrator = clampCeiling(doc, orchestrator, policyNow, notes);
  }

  // Before the patch's own `orchestrator` keys, so the seeded sequences open
  // the block and a freeze's `parent` still follows every key the patch sends.
  if (patch.workflow) {
    seedSequences(doc, orchestrator, changed);
    seedCreated(doc, orchestrator, now, changed);
    if (freezing) seedPolicyHash(doc, patch.workflow, policyNow(), changed, writeWarnings);
  }
  if (orchestrator) applyScalars(doc, 'orchestrator', orchestrator, changed);
  // `base_commit` is the freeze's own record of where the run started, so a
  // patch value for it is dropped, on every write, as `policy_hash` is.
  let task = patch.task;
  if (isPlainObject(task) && Object.hasOwn(task, 'base_commit')) {
    const { base_commit: _supplied, ...rest } = task;
    task = rest;
    notes.push('ignored the supplied task.base_commit; the freeze records it from the repository, so no patch sets it');
  }
  if (isPlainObject(task) && Object.hasOwn(task, 'base_unread')) {
    const { base_unread: _supplied, ...rest } = task;
    task = rest;
    notes.push('ignored the supplied task.base_unread; the freeze records it when git cannot be read, so no patch sets it');
  }
  if (isPlainObject(task) && Object.hasOwn(task, 'second_check')) {
    const { second_check: _supplied, ...rest } = task;
    task = rest;
    notes.push('ignored the supplied task.second_check; the freeze of a second check records it from the run it is given, so no patch sets it');
  }
  if (task) {
    applyScalars(doc, 'task', task, changed);
    intended.add('task');
  }
  if (second !== null) {
    doc.set(['task', 'second_check'], [`  second_check: ${flow(second.link, 'task.second_check')}`]);
    changed.push('task.second_check');
  }
  if (freezing && runDir !== null && seedBaseCommit(doc, runDir, changed, writeWarnings, out.base, now)) intended.add('task');
  if (!freezing && out.base && fillBaseCommit(doc, out.base, now, changed, notes)) intended.add('task');
  if (moveBase !== null) {
    applyMoveBase(doc, moveBase, now, changed);
    intended.add('task');
  }
  if (patch.workflow) {
    const frozen = applyWorkflow(doc, patch.workflow, now, changed, runDir, ignored, notes);
    intended.add('workflow');
    if (freezing && seedTaskKey(doc, frozen, changed)) intended.add('task');
  }
  // A gate the project's config continued keeps that decision: judged on the
  // run as it stood before this write, ahead of every answer rule below.
  assertConfigContinueKept(doc, patch, regress);
  // A driver's answer to open choices comes in only by the fold, never in a patch.
  assertNoPatchedPicks(doc, patch);
  // What a session folded of a driver's answer to open choices is recorded
  // before the patch lands, so the patch is judged on a run that holds it.
  const unrecorded = recordHeldPicks(doc, patch, graphOf, runDir, changed, out, { regress, other: moveBase !== null || taskGroups !== null || requirementResults !== null || secondCheck !== undefined });
  // Each gate answer the patch sends, as the run held it before this write:
  // what tells a newly recorded continue from one re-sent (`approveHeld`).
  const answering = answeringIds(patch);
  const answeredBefore = priorAnswers(doc, answering);
  // Each answered gate's labels as the person was asked them, read from the
  // run before the patch lands: the answer is recorded under the one it chose.
  const shown = shownLabels(doc, answering, runDir);
  const listed = listedPoints(doc, answering, runDir);
  const asked = askedNow(doc, patch, runDir);
  if (patch.nodes) applyNodes(doc, patch.nodes, now, changed, ignored, graphOf, undeclared, regress, notes);
  if (regress !== null) clearClassed(doc, regress, changed);
  if (patch.nodes) warnSkippedAsked(patch.nodes, graphOf, writeWarnings, () => outstandingHeld(typedOf(doc)).length > 0);
  if ((patch.nodes || freezing) && markStarted(doc, patch, changed, freezing)) intended.add('task');
  // The retired phase-summary mirror, sent top-level or nested under `context`:
  // dropped whole, with one note, so a session still sending it loses nothing
  // else of its write.
  const nested = isPlainObject(patch.context) && Object.hasOwn(patch.context, 'phase_summaries');
  if (Object.hasOwn(patch, 'phase_summaries') || nested) notes.push(MIRROR_NOTE);
  if (patch.context) {
    // Resolved once, after `workflow:` is in place, so a patch that installs
    // the block and writes its context in one invocation resolves from the
    // name it just wrote.
    const block = contextBlock(doc, patch);
    intended.add(block);
    applyContext(doc, block, patch.context, changed);
  }
  // The steps that build the change, read only when a change was approved unfinished.
  let buildIds = null;
  const builds = () => (buildIds ??= buildSteps(graphOf()));
  // What each summary this write sends held before it, for the times of its answers.
  const answeredAt = patch.node_summaries ? heldSummaries(doc) : {};
  const heldBefore = patch.nodes || patch.node_summaries || patch.verification_context ? heldSummaries(doc) : {};
  if (patch.node_summaries) {
    const checked = requirementChecksOf(doc, patch.node_summaries, runDir, writeWarnings);
    applySummaries(doc, withStandards(withReplies(typedOf(doc), patch.node_summaries, writeWarnings, out.before, builds), runDir, notes, writeWarnings), patch.nodes, changed, runDir, graphOf, writeWarnings, { notes, policyNow, out, now, regress, check: patch.verification_context }, shown);
    if (checked.length) applyRequirementChecks(doc, checked, runDir, changed);
    intended.add('node_summaries');
  }
  // After the patch's own summaries, so a group return lands on the entry as
  // this write leaves it.
  const groups = taskGroups === null || runDir === null ? null : taskGroupsOf(doc, taskGroups, runDir, writeWarnings);
  if (groups !== null) {
    applySummaries(doc, groups, undefined, changed, runDir, graphOf, writeWarnings, { notes, policyNow, out, now }, shown);
    intended.add('node_summaries');
  }
  const results = requirementResults === null || runDir === null ? null : requirementResultsOf(doc, requirementResults, runDir, writeWarnings);
  if (results !== null) {
    applySummaries(doc, results, undefined, changed, runDir, graphOf, writeWarnings, { notes, policyNow, out, now }, shown);
    intended.add('node_summaries');
  }
  if (secondCheck !== undefined && runDir !== null) {
    const node = dashboard.verifierNodeOf(definitionOf(typedOf(doc), runDir));
    if (node === null) writeWarnings.push('second-check-unrecorded: the run names no step that runs the verification, so its answers are not recorded');
    else {
      applySummaries(doc, { [node]: { second_check: secondCheck } }, undefined, changed, runDir, graphOf, writeWarnings, { notes, policyNow, out, now }, shown);
      intended.add('node_summaries');
    }
  }
  if (patch.nodes) mirrorOntoRecorded(doc, patch.nodes, patch.node_summaries, changed);
  if (patch.nodes && runDir !== null) registerCompleted(doc, patch.node_summaries, out.before, runDir, changed);
  if (patch.nodes && runDir !== null) settleNeeds(doc, patch.nodes, out.before, runDir, now, out, graphOf);
  if (patch.nodes && runDir !== null) assertChecked(doc, out.before, runDir);
  if (patch.nodes && runDir !== null) assertDelegates(doc, out.before, runDir, graphOf);
  if (patch.nodes && runDir !== null) assertDeliveryScope(doc, out.before, runDir, graphOf, notes);
  if (patch.nodes && runDir !== null) liftChoices(doc, out.before, runDir, changed, notes, writeWarnings, out.leanings);
  if (patch.node_summaries) nameFixes(doc, patch, notes);
  // The notes of an acceptance the writer could not tell, each with what it is about: the record below may say otherwise.
  const claimed = [];
  if ((patch.nodes || patch.node_summaries) && runDir !== null) takeOpenPoints(doc, patch, out.before, runDir, changed, notes, answeredAt);
  if ((patch.nodes || patch.node_summaries) && runDir !== null) takeAccepted(doc, patch, out, runDir, changed, notes, heldBefore, claimed);
  // After the acceptances are judged: the answer that accepts a marked point has to name it.
  if ((patch.nodes || patch.node_summaries) && runDir !== null) judgePoints(doc, patch, out, runDir, changed, notes, heldBefore);
  if ((patch.nodes || patch.node_summaries || patch.verification_context) && runDir !== null && keepPoints(doc, patch, out, runDir, changed, notes, heldBefore, listed, asked)) intended.add('points');
  if (claimed.length > 0) dropClosed(typedOf(doc), claimed, notes);
  if (patch.nodes && runDir !== null && takeSubrunAnswers(doc, patch.nodes, out.before, runDir, changed, notes)) intended.add('node_summaries');
  if ((patch.node_summaries || patch.context) && runDir !== null) nameMarkedChoices(doc, patch, out.before, runDir, notes);
  // The document as it now stands, parsed once for the passes below and again
  // only after a pass that changed it.
  let typed = null;
  const typedNow = () => (typed ??= typedOf(doc));
  // The gates this write judges, read once for the two passes that care.
  const { judged, fresh, closing } = judgedGates(answering, typedNow, runDir, answeredBefore, unrecorded);
  // Before anything records, approves or triages a gate's answer, so a write
  // that needs a person's answer is refused before any of them names it.
  if (out.evidence !== null) {
    out.noteUse = assertPersonAnswered({ typed: typedNow(), prior, patch, evidence: out.evidence, judged, fresh, regress, before: out.before, runDir, picks: out.picks });
  }
  if (foldDrivenAnswers(doc, typedNow(), closing, runDir, changed, { regress, warnings: writeWarnings })) typed = null;
  if (runDir !== null && copyDrivenMarks(doc, typedNow(), closing, runDir, graphOf, changed)) typed = null;
  if (runDir !== null && settleMarks(doc, typedNow(), marksJudged(patch, judged, fresh), runDir, graphOf, changed)) typed = null;
  if (runDir !== null && copyDrivenProvenance(doc, typedNow(), runDir, changed, judged, writeWarnings)) typed = null;
  if (patch.node_summaries && stampAnswerTimes(doc, typedNow(), patch.node_summaries, answeredAt, { before: out.before, now, changed, runDir })) typed = null;
  if (stampGateValues(doc, typedNow(), patch, changed)) typed = null;
  if (patch.nodes) writeWarnings.push(...repliesOwed(typedNow(), out.before), ...repliesStale(typedNow(), out.before), ...earlierStale(typedNow(), out.before, builds));
  if (patch.nodes) warnAnswerMissing(typedNow(), patch.nodes, out.before, writeWarnings);
  if (runDir !== null && stampAnsweredIn(doc, typedNow(), out.before, graphOf, runDir, changed)) typed = null;
  judgeGates(doc, typedNow, judged, changed, writeWarnings, runDir);
  // Before the approvals: the reserved checkpoint asks nothing more once its choices are approved.
  if (runDir !== null && regress === null) recordRequestPicks(doc, closing, graphOf, runDir, changed, out, unrecorded);
  approveHeld(doc, fresh, graphOf, changed, runDir);
  leaveChoicesOpen(doc, fresh, graphOf, changed, runDir);
  dropAnsweredReasons(doc, out.answered, patch, graphOf, changed);
  if (regress !== null) clearRedo(doc, regress, changed);
  reconcileChoices(doc, changed, notes);
  if (patch.nodes) writeWarnings.push(...pointsUnsaid(typedOf(doc), out.before));
  warnLeftOut(doc, out.leftOut, writeWarnings);
  for (const key of TOP_LEVEL_BLOCKS) {
    if (!Object.hasOwn(patch, key)) continue;
    applyTopLevel(doc, key, key === 'verification_context' ? withAttempt(doc, patch[key], notes) : patch[key], changed);
    intended.add(key);
  }

  if (out.reopen?.open) closeChoice(doc, out.reopen.open, now, out);

  derivePhases(doc, changed);

  // Every write moves the run's clock. Set last so it reflects the whole write
  // rather than the moment the first section was touched.
  doc.set(['orchestrator', 'updated'], [`  updated: ${flow(now, 'orchestrator.updated')}`]);
  if (!changed.includes('orchestrator.updated')) changed.push('orchestrator.updated');
  return intended;
}

/**
 * `patch` as it may land while `open` (`openChoice`) waits for a person, or null
 * for one that is refused. Passed are an empty patch, the marker of the request
 * that asks it, after "stop" the closing patch, and its answer, one for every
 * open question: in a driven run the block on that request, in a terminal the
 * decisions alone, which join those the step holds under the next round. The
 * step's status is the writer's to restore, so an answer's is dropped.
 */
function heldPatch(typed, open, patch, runDir) {
  const only = (value, ...keys) => isPlainObject(value) && Object.keys(value).sort().join() === keys.sort().join();
  const sent = Object.keys(patch).filter(key => !only(patch[key]));
  if (!sent.length) return patch;
  if (open.stage === 'stop') return patch.task?.status === 'stopped' ? patch : null;
  const { node } = open;
  const step = patch.nodes?.[node];
  if (sent.includes('nodes') && !(only(patch.nodes, node) && only(step, 'status'))) return null;
  const rest = sent.filter(key => key !== 'nodes').join();
  if (rest === 'orchestrator') {
    const marker = patch.orchestrator.gate_pending;
    return only(patch.orchestrator, 'gate_pending') && (marker ?? { node }).node === node && ['running', 'suspended'].includes(step?.status ?? 'running') ? patch : null;
  }
  if (rest !== 'node_summaries' || !only(patch.node_summaries, node)) return null;
  const summary = patch.node_summaries[node];
  const attempt = attemptOf(typed.workflow.nodes[node]);
  const round = roundsOf(typed, node, attempt).next;
  const asks = ids => sameValue((ids ?? []).sort(), open.choices.map(each => each.choice).sort());
  if (!isTerminalDriver(typed)) {
    const request = readRequest(path.join(runDir, 'gates', `${node}${REQUEST_SUFFIX}`));
    const recorded = ['option', 'answers', 'answered_by', 'at'].every(key => sameValue(request?.answer?.[key] ?? null, summary.answer?.[key] ?? null));
    return only(summary, 'answer') && recorded && Number(request?.round) === round && asks(requestQuestions(request)?.map(each => each.id)) ? { node_summaries: patch.node_summaries } : null;
  }
  const given = summary.decisions;
  if (!only(summary, 'decisions') || !Array.isArray(given) || !asks(given.map(item => item?.question_id)) || given.some(item => item.by !== 'operator')) return null;
  const stamped = given.map(item => ({ question: open.choices.find(each => each.choice === item.question_id).question, ...item, round, ...(attempt > 1 ? { attempt } : {}) }));
  return { node_summaries: { [node]: { decisions: [...(typed.node_summaries[node].decisions ?? []), ...stamped] } } };
}

/** Add `entry` to the run's record of choices opened again, every entry before it unchanged. */
function recordReopened(doc, entry, changed) {
  const before = reopenedOf(typedOf(doc));
  doc.set(['reopened'], block('reopened', [...before, entry], 0));
  if (!sameValue(reopenedOf(typedOf(doc)).slice(0, before.length), before)) {
    throw new Refusal('state-candidate-unsound', 'this write would change what the run recorded of a choice opened again before; nothing was written');
  }
  changed.push('reopened');
}

/**
 * Move the answers `gone` names (`<step> <index>`) out of the decisions they
 * stand in and record the opening `entry`. A question withdrawn for it goes back
 * to its step, a checkpoint under a higher attempt that counts as no revision,
 * so that an answer to the withdrawn one fits neither.
 */
function takeBack(doc, { entry, gone }, changed) {
  for (const [id, summary] of Object.entries(heldSummaries(doc))) {
    const decisions = summary?.decisions?.filter?.((_item, index) => !gone.has(`${id} ${index}`));
    if (decisions === undefined || decisions.length === summary.decisions.length) continue;
    doc.set(['node_summaries', id], block(id, { ...summary, decisions }, 2));
    changed.push(`node_summaries.${id}`);
  }
  if (entry.withdrawn !== undefined) {
    const { node } = entry.withdrawn;
    const line = recordedNodes(doc)[node];
    const back = { ...line, status: line?.kind === 'direct' || line?.kind === 'workflow' ? 'running' : 'pending' };
    doc.set(['orchestrator', 'gate_pending'], ['  gate_pending: null']);
    if (line !== undefined) doc.setNode(node, nodeLine(node, line.kind === 'gate' && node !== HELD_APPROVAL ? { ...back, attempt: attemptOf(line) + 1, asked_again: Number(line.asked_again ?? 0) + 1 } : back));
    changed.push('orchestrator.gate_pending', `workflow.nodes.${node}`);
  }
  recordReopened(doc, entry, changed);
}

/** Close what `open` waits on with the answers this write recorded, and give the asking step back the status and time it had. */
function closeChoice(doc, open, now, out) {
  const typed = typedOf(doc);
  const given = open.choices.map(({ choice, question }) => ({ choice, question, item: typed.node_summaries[open.node].decisions.findLast(item => item?.question_id === choice && decisionOf(item)?.by === 'operator') }));
  const nobody = given.find(({ item, choice }) => item === undefined || (out.evidence !== null && !answerCovered(out.evidence, { kind: 'step', questionId: choice })));
  if (nobody !== undefined) throw needsPerson(`an answer to "${nobody.question}"`, { subject: 'question' });
  const [{ choice: id, item }] = given;
  const who = { node: open.node, answered_by: item.answered_by, at: open.stage === 'keep' ? now : item.at ?? now, round: Number(item.round) };
  if (open.stage === 'keep') {
    const [pick] = /^(?:keep|stop)\b/i.exec(item.chosen?.[0] ?? answerText(item)) ?? [];
    if (pick === undefined) throw new Refusal('state-choice-open', `"${answerText(item)}" neither keeps the work nor stops the run: ask that question again. Nothing was written`);
    recordReopened(doc, { is: pick.toLowerCase() === 'stop' ? 'stopped' : 'kept', question_id: id, ...who }, out.changed);
    out.reanswered = [];
  } else {
    const answers = given.map(each => ({ choice: each.choice, answer: answerText(each.item), same: choiceKey(answerText(each.item)) === choiceKey(earlierOf(open, each.choice).answer) }));
    recordReopened(doc, { is: 'answered', answers, ...who }, out.changed);
    const documents = typed.node_summaries[open.node].artifacts?.map(each => each.path).join(', ') || `what ${open.node} wrote`;
    out.reanswered = [...given.filter((_each, index) => answers[index].same).map(each => `same: the answer to "${each.question}" is "${answerText(each.item)}", as the run had it recorded, so nothing is redone`),
      ...changedIn(open.taken, { answers }).map(each => `correct: ${documents} — the answer to "${each.question}" is now "${each.answer}" instead of "${each.was}": say the new one there first`)];
  }
  const { completed: _completed, ...line } = recordedNodes(doc)[open.node];
  doc.setNode(open.node, nodeLine(open.node, { ...line, ...open.taken.was }));
}

/** `patch` without an answer taken back before and sent again with no time of its own, now that another stands; each is left out with a warning. */
function withoutTakenBack(typed, patch, warnings) {
  if (!isPlainObject(patch.node_summaries)) return patch;
  const taken = reopenedOf(typed).flatMap(entry => (entry.choices ?? []).map(each => ({ ...each, node: entry.node })));
  const fresh = item => {
    if (decisionOf(item)?.by !== 'operator') return true;
    const id = item.question_id ?? item.choice;
    const old = taken.find(each => each.choice === id && each.items.some(was => sameGiven(was, item) && (item.at ?? was.at) === was.at));
    const stands = old && typed.node_summaries[old.node]?.decisions?.findLast(each => each?.question_id === id && decisionOf(each)?.by === 'operator');
    if (!stands || sameGiven(stands, item)) return true;
    warnings.push(`choice-taken-back: "${old.question}" was answered again with "${answerText(stands)}", so the earlier "${answerText(item)}" was left out`);
    return false;
  };
  const kept = entry => (Array.isArray(entry?.decisions) ? { ...entry, decisions: entry.decisions.filter(fresh) } : entry);
  return { ...patch, node_summaries: Object.fromEntries(Object.entries(patch.node_summaries).map(([id, entry]) => [id, kept(entry)])) };
}

/**
 * `task.status: in_progress`, written by the freeze — a frozen run is under
 * way, and every reader of its state finds a status from the start — and by
 * the first write that moves a node off `pending`, for a state frozen before
 * the freeze recorded one, which still reads and resumes without it. Every
 * kind of run freezes and records its nodes through this writer, so a sub-run
 * and a chain run get it the same way a top-level run does. A status already
 * recorded other than `pending` is left alone — the endings a closing patch
 * writes above all — and so is a write that sends `task.status` itself.
 * Whether it wrote.
 */
function markStarted(doc, patch, changed, freezing = false) {
  if (isPlainObject(patch.task) && Object.hasOwn(patch.task, 'status')) return false;
  const moved = freezing || Object.values(patch.nodes ?? {}).some(entry => isPlainObject(entry)
    && typeof entry.status === 'string' && entry.status !== 'pending');
  if (!moved) return false;
  const status = parseState(doc.text()).task?.status;
  if (typeof status === 'string' && status !== '' && status !== 'pending') return false;
  doc.set(['task', 'status'], [`  status: ${flow(STARTED, 'task.status')}`]);
  changed.push('task.status');
  return true;
}

/** The status a running run records. */
const STARTED = 'in_progress';

/** The `task.status` values that end a run with nodes it never ran. */
const ENDS_UNEXECUTED = new Set(['stopped', 'failed']);

/** The node statuses that record an end, which a closing patch never rewrites. */
const NODE_ENDED = new Set(['completed', 'failed', 'skipped', 'stopped']);

/**
 * `patch` with a closing patch's skips put right. A patch that ends the run
 * `stopped` or `failed` records every node it never ran `stopped`
 * (`references/gates.md` § *Choosing a stop option*); one sent `skipped`
 * instead would satisfy what waits on it, and a checkpoint so recorded while
 * still on the run's path reads as a checkpoint passed without an answer. So,
 * in such a patch only:
 *
 * - a node sent `skipped` that has not ended and that is still on the run's
 *   path before the write (`atClose`, its `skipped` the off-path ones) is
 *   recorded `stopped`; one a false guard took off the path keeps `skipped`;
 * - a node sent `skipped` that already ended keeps its record, and leaves the
 *   patch.
 *
 * Nothing here can carry a run past a checkpoint: `stopped` satisfies no need
 * under the default `on:`, and moving a stopped checkpoint on later is judged
 * as any answer is. One `note:` line says what was put right. Any other patch,
 * or one with no frozen run to read, is returned as sent.
 */
function stopUnexecuted(doc, patch, runDir, notes) {
  const ending = isPlainObject(patch.task) ? patch.task.status : null;
  if (!ENDS_UNEXECUTED.has(ending) || !isPlainObject(patch.nodes) || runDir === null || !doc.has('workflow')) return patch;
  const sentSkipped = Object.keys(patch.nodes).filter(id => isPlainObject(patch.nodes[id]) && patch.nodes[id].status === 'skipped');
  if (!sentSkipped.length) return patch;
  const prior = typedOf(doc);
  const recorded = isPlainObject(prior.workflow?.nodes) ? prior.workflow.nodes : {};
  const statusOf = id => (isPlainObject(recorded[id]) && typeof recorded[id].status === 'string' ? recorded[id].status : 'pending');
  const offPath = new Set(atClose({ doc: prior, runDir }).skipped);
  const nodes = { ...patch.nodes };
  const stopped = [];
  const kept = [];
  for (const id of sentSkipped) {
    if (NODE_ENDED.has(statusOf(id))) {
      if (statusOf(id) === 'skipped') continue;
      delete nodes[id];
      kept.push(`${id} ${statusOf(id)}`);
    } else if (!offPath.has(id)) {
      nodes[id] = { ...nodes[id], status: 'stopped' };
      stopped.push(id);
    }
  }
  if (!stopped.length && !kept.length) return patch;
  notes.push([
    ...(stopped.length ? [`recorded ${stopped.join(', ')} stopped, not skipped: a run that ends ${ending} records each node it never ran stopped`] : []),
    ...(kept.length ? [`kept ${kept.join(', ')} as recorded: a node that already ended keeps its record when the run ends`] : []),
  ].join('; '));
  return { ...patch, nodes };
}

/**
 * Which context block this write belongs in.
 *
 * The workflow's own name is the answer wherever it can be had — from the patch
 * installing the block, or from the `name:` already beside `workflow.nodes`. A
 * file that carries exactly one context block and no usable name is read as
 * belonging to that one. Anything else refuses: defaulting would write the
 * context into a block no reader of this run consults, which is a successful
 * write nothing can find.
 */
function contextBlock(doc, patch) {
  const raw = patch.workflow && 'name' in patch.workflow ? patch.workflow.name : doc.scalar(['workflow', 'name']);
  const present = topLevelKeys(doc.text()).filter(isContextBlock);
  if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
    const derived = contextBlockOf(String(raw).trim());
    if (present.length && !present.includes(derived)) {
      throw new Refusal('state-context-block-unknown',
        `the workflow name "${raw}" derives ${derived} but the state file already carries ${present.join(', ')}, and the root accepts exactly one`);
    }
    return derived;
  }
  if (present.length === 1) return present[0];
  throw new Refusal('state-context-block-unknown',
    present.length
      ? `the state file carries ${present.join(' and ')} and no workflow name, so the context block is ambiguous`
      : 'the state file carries no workflow name and no context block, so the context block cannot be derived');
}

/**
 * The context block a workflow name derives: `<name>_context`, the name's
 * dashes written as underscores.
 *
 * Every name a built-in run was ever recorded under keeps the block it had
 * before the rule was general. Two built-ins' blocks never shared their name's
 * stem — development's is `task_context`, product-design's `design_context` —
 * and a name whose stem already spelled one of the five (`task`, a
 * capitalised `Research`) was read as that block, so both stay ahead of the
 * general rule rather than being folded into it.
 *
 * Any other name is held to the grammar's own character set, because it is
 * about to become a top-level YAML key and a run is frozen under the name its
 * definition declares, which `validate` already held to that set. Only a name
 * whose block would be one the contract reserves is refused inside it.
 */
function contextBlockOf(written) {
  const name = written.toLowerCase();
  // `Object.hasOwn`, not bracket access: `workflow.mjs`'s rule, and this is
  // the site that made it load-bearing. `name: constructor` reached
  // `WORKFLOW_CONTEXT.constructor`, which is truthy, and
  // `function Object() { [native code] }:` was written as a top-level YAML key
  // by a file that then passed every self-check at exit 0. The name now derives
  // `constructor_context`, an ordinary key, by the general rule below.
  if (Object.hasOwn(WORKFLOW_CONTEXT, name)) return WORKFLOW_CONTEXT[name];
  const stem = `${name.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')}${CONTEXT_SUFFIX}`;
  if (CONTEXT_BLOCKS.includes(stem)) return stem;
  if (!TARGET_NAME.test(written)) {
    throw new Refusal('state-context-block-unknown',
      `the workflow name "${written}" is outside the character set a workflow name is held to — lower-case letters, digits and dashes, `
      + 'starting with a letter — so no context block can be derived from it; record the name the run\'s definition declares');
  }
  if (RESERVED_KEYS.has(stem)) {
    throw new Refusal('state-context-block-unknown',
      `the workflow name "${written}" derives ${stem}, which the state file already uses for a block of its own, `
      + 'so its context would land where every reader expects something else; rename the workflow');
  }
  return stem;
}

/**
 * Whether a top-level state key is a run's context block: it ends in the
 * context suffix and is not one of the blocks the contract reserves. The
 * readers that look for a run's block by its suffix ask here, so they skip
 * `project_context` and `verification_context` exactly as the writer does.
 */
export function isContextBlock(key) {
  return key.endsWith(CONTEXT_SUFFIX) && !RESERVED_KEYS.has(key);
}

/**
 * The one warning `resume-check` and `prior-context` print when a parsed state
 * still carries the retired phase-summary mirror — a `<context>.phase_summaries`
 * map an older run wrote — holding at least one decision or risk, or null when
 * it does not. It counts the decisions and risks the mirror holds, so the
 * operator sees what no step will read; an entry or a list of another shape
 * counts nothing, and a mirror that counts nothing is not worth a warning.
 * Nothing of the mirror is read into any output beyond the counts.
 */
export function legacyMirrorWarning(doc) {
  if (!isPlainObject(doc)) return null;
  for (const [key, block] of Object.entries(doc)) {
    if (!isContextBlock(key) || !isPlainObject(block)) continue;
    const mirror = block.phase_summaries;
    if (!isPlainObject(mirror) || Object.keys(mirror).length === 0) continue;
    let decisions = 0;
    let risks = 0;
    for (const entry of Object.values(mirror)) {
      if (!isPlainObject(entry)) continue;
      if (Array.isArray(entry.decisions)) decisions += entry.decisions.length;
      if (Array.isArray(entry.risks)) risks += entry.risks.length;
    }
    if (decisions + risks === 0) continue;
    return `legacy-mirror-ignored: ${key}.phase_summaries holds ${decisions} ${decisions === 1 ? 'decision' : 'decisions'} `
      + `and ${risks} ${risks === 1 ? 'risk' : 'risks'} that no step reads; `
      + 'the phase-summary mirror is retired (see the Upgrading note in the changelog)';
  }
  return null;
}

/**
 * The scalars under `orchestrator:` and `task:`, and the four open maps under
 * `orchestrator:` that merge instead (`MERGED_MAPS` says which and why).
 */
function applyScalars(doc, section, values, changed) {
  if (!isPlainObject(values)) throw new Refusal('state-patch-invalid', `the ${section} patch must be an object`);
  for (const [key, value] of Object.entries(values)) {
    // A scalar key is not a node id — `task_path` and `gate_pending` are the
    // shipped spellings — so it is judged by the block-key rule instead, which
    // is the rule that describes what can be emitted raw at column 2.
    if (!BLOCK_KEY.test(key)) {
      throw new Refusal('state-patch-invalid',
        `${JSON.stringify(String(key))} is not a usable key under ${section}:`);
    }
    if (key === 'gate_pending') assertPending(value);
    // Scoped to the section because `parent` names a block under
    // `orchestrator:` and nothing under `task:`, so a shape check that ignored
    // the section would judge a key it does not describe.
    if (section === 'orchestrator' && key === 'parent') assertParent(value);
    if (MERGED_MAPS.has(`${section}.${key}`) && isPlainObject(value)) {
      mergeMap(doc, section, key, value, changed);
      continue;
    }
    const options = section === 'task' && TASK_TEXT.has(key) ? PERSON_TEXT : undefined;
    doc.set([section, key], [`  ${key}: ${flow(value, `${section}.${key}`, options)}`]);
    changed.push(`${section}.${key}`);
  }
}

/**
 * The pending-gate marker, validated whole before anything is emitted.
 *
 * Two spellings are legal and there is no third: the literal `null`, and a
 * `{node, request, since}` map that goes onto one line. Everything else refuses
 * under the one code name this key has always used — the refusal vocabulary is
 * closed and does not grow because a value gained a second legal form.
 *
 * The strictness is not pedantry; each rule is a way a session gets blocked
 * by a write that reported success:
 *
 *   an extra or missing key    A marker without `node` is a pending run no
 *                              reader can name a gate for, and a nested value
 *                              is the one shape the one-line reader throws on.
 *
 *   a string, however spelled  This is the sharp edge. `flow()` passes a value
 *                              that is *already* a balanced flow collection
 *                              through verbatim, so a caller sending the marker
 *                              as text — with a trailing comment, or with an
 *                              embedded quote — would have those bytes land on
 *                              the line. `stripComment` in the reader does not
 *                              strip a comment from a line that opens with `{`,
 *                              so the parse throws.
 *                              Only a real object is accepted, so the emitter
 *                              spells the line and nothing else can.
 *
 *   `request` naming `node`    A writer-side rule: a `request` naming another
 *                              node would leave the answer no file to be
 *                              written into — a gate that can be neither
 *                              answered nor cleared.
 *
 *   a non-midnight `since`     Midnight is the signature of a date that was
 *                              formatted rather than measured, so the writer
 *                              refuses it here.
 *
 *   `asked_by_session`         Optional, and the one key beyond the three. When
 *                              present it is a session id; null or empty is
 *                              refused, since "no session" is the key left out.
 */
function assertPending(value) {
  if (value === null) return;
  const refuse = detail => {
    throw new Refusal('state-gate-pending-form',
      `gate_pending is written as the literal null or as {node, request, since[, asked_by_session]} on one line: ${detail}`);
  };
  if (!isPlainObject(value)) {
    return refuse(`this value is ${Array.isArray(value) ? 'a sequence' : typeof value}, and a marker sent as text would reach the file with its own bytes`);
  }
  const keys = Object.keys(value);
  const missing = PENDING_KEYS.filter(key => !keys.includes(key));
  if (missing.length) return refuse(`it is missing ${missing.join(', ')}`);
  const extra = keys.filter(key => !PENDING_KEYS.includes(key) && !PENDING_OPTIONAL_KEYS.includes(key));
  if (extra.length) return refuse(`${extra.join(', ')} is not part of the marker`);
  if (Object.hasOwn(value, 'asked_by_session')
    && (typeof value.asked_by_session !== 'string' || !SESSION_ID.test(value.asked_by_session))) {
    return refuse(`asked_by_session ${JSON.stringify(value.asked_by_session)} is not a session id; a marker whose caller names no session leaves the key out`);
  }

  if (typeof value.node !== 'string' || !NODE_ID.test(value.node)) {
    return refuse(`${JSON.stringify(String(value.node))} is not a usable node id`);
  }
  if (typeof value.request !== 'string' || !REQUEST_PATH.test(value.request)) {
    return refuse(`${JSON.stringify(String(value.request))} is not a task-root-relative gates/<node>.request.yml path`);
  }
  if (value.request !== `gates/${value.node}.request.yml`) {
    return refuse(`the request file ${value.request} names another node than ${value.node}, so the answer would have no request file to be written into`);
  }
  if (typeof value.since !== 'string' || !TIMESTAMP.test(value.since) || MIDNIGHT.test(value.since)) {
    return refuse(`${JSON.stringify(String(value.since))} is not a measured UTC timestamp`);
  }
}

/**
 * The pending marker a gate suspends with: `{node, request, since}`, plus
 * `asked_by_session` — the calling session's own id — on a run whose driver
 * suspends (`cockpit` or `dispatch`) when the host names its session. With no
 * id, or under any other driver, the key is left out, never written empty.
 * `doc` is the parsed state; its `driver.session` is read by nothing here and
 * written by nothing here.
 */
export function pendingMarker({ node, since, doc, session = hostSession() }) {
  const marker = { node, request: `gates/${node}${REQUEST_SUFFIX}`, since };
  const driver = isPlainObject(doc?.orchestrator) ? doc.orchestrator.driver : null;
  const kind = isPlainObject(driver) ? driver.kind : null;
  if (SUSPENDING_KINDS.has(kind) && typeof session === 'string' && SESSION_ID.test(session)) {
    marker.asked_by_session = session;
  }
  return marker;
}

/**
 * The child run's link back to its parent, validated whole before it is
 * emitted, and for the same reason the pending-marker check exists: the writer
 * would otherwise accept any shape under this key, and the first reader to
 * discover a malformed parent link is the cockpit, one repository away from the
 * defect.
 *
 * `{run, node}` and nothing else — exactly the two keys, both strings, `node`
 * spelled as any other node id, `run` the parent's repository-root-relative
 * task directory. The key is written once, at the freeze, and never edited, so
 * there is no partial write to accommodate and no reason to accept one.
 *
 * Everything here refuses under the patch-invalid code this section has always
 * used. The vocabulary is closed and does not grow because a key gained a
 * shape — the same rule `gate_pending` follows, and the reason that one keeps
 * its own long-standing code rather than taking a new one.
 */
function assertParent(value) {
  const refuse = detail => {
    throw new Refusal('state-patch-invalid',
      `orchestrator.parent is written as {run, node} on one line: ${detail}`);
  };
  if (!isPlainObject(value)) {
    return refuse(`this value is ${value === null ? 'null' : Array.isArray(value) ? 'a sequence' : typeof value}, and a link sent as text would reach the file with its own bytes`);
  }
  const keys = Object.keys(value);
  const missing = PARENT_KEYS.filter(key => !keys.includes(key));
  if (missing.length) return refuse(`it is missing ${missing.join(', ')}`);
  const extra = keys.filter(key => !PARENT_KEYS.includes(key));
  if (extra.length) return refuse(`${extra.join(', ')} is not part of the link`);

  if (typeof value.node !== 'string' || !NODE_ID.test(value.node)) {
    return refuse(`${JSON.stringify(String(value.node))} is not a usable node id`);
  }
  if (typeof value.run !== 'string' || !PARENT_RUN.test(value.run)) {
    return refuse(`${JSON.stringify(String(value.run))} is not a relative task directory the one-line reader can carry unquoted`);
  }
  if (value.run.split('/').some(segment => segment === '.' || segment === '..')) {
    return refuse(`${JSON.stringify(value.run)} climbs out of the repository root, so it names no task directory`);
  }
}

/**
 * One open map under `orchestrator:`, merged key by key.
 *
 * The map is the one-line flow map this writer emits, re-emitted on its one
 * line with the keys it already carried kept **verbatim**. Keeping the existing
 * values as raw text rather than re-serialising them is what stops a quoted
 * scalar from being re-quoted, or a nested flow map from being flattened, by a
 * write that never named it.
 *
 * Three shapes cannot be merged into. A value that is not a map at all
 * (`options: null` is the one that occurs) is replaced, since there are no keys
 * to keep. A block map — one key per line — is a shape this writer never
 * produces, so it was written by hand; it refuses rather than being flattened
 * or edited child by child, because a writer that accepted it would be keeping
 * a second state layout alive for files nothing writes any more. And a value
 * that opens as a flow map and then cannot be read back refuses rather than
 * being replaced — dropping keys the caller cannot see is the defect this
 * function exists to fix, and doing it on a parse failure would be the same
 * loss by another route.
 */
function mergeMap(doc, section, key, value, changed) {
  const where = `${section}.${key}`;
  const entries = Object.entries(value);
  // Guarded before anything is located, so a refusal costs no edit.
  for (const [name] of entries) assertBlockKey(name);

  const found = doc.locate([section, key]);
  if (found && found.inline === '') {
    throw new Refusal('state-unreadable',
      `${where} is written as a block map, one key per line, which this writer never produces: the file was edited by hand. `
      + `Nothing was written. Repair it to one line, ${key}: {<key>: <value>, …}, before writing this key again`);
  }

  const existing = found ? splitFlowMap(found.inline, where) : { entries: [], trailing: '' };
  const merged = new Map(existing ? existing.entries : []);
  for (const [name, item] of entries) {
    const options = where === 'orchestrator.options' && name === 'inputs' ? PERSON_TEXT : undefined;
    merged.set(name, flow(item, `${where}.${name}`, options));
  }
  const parts = [...merged].map(([name, raw]) => `${name}: ${raw}`);
  doc.set([section, key], [`  ${key}: {${parts.join(', ')}}${existing ? existing.trailing : ''}`]);
  if (!entries.length) changed.push(where);
  for (const [name] of entries) changed.push(`${where}.${name}`);
}

/**
 * The inverse of the flow-map emitter, and only that far: it returns each key
 * with its value as the **raw text the file carries**, never a parsed value.
 * Nothing here needs to know what a value means — the merge replaces the keys
 * the patch names and passes every other one through byte for byte.
 *
 * Returns null when the inline value is not a flow map, so the caller can
 * replace it. Refuses when it opens as one and does not read back: a key that
 * cannot be re-emitted raw is one this writer would have to drop, and dropping
 * keys is the defect, not the recovery.
 */
function splitFlowMap(inline, where) {
  if (!inline.startsWith('{')) return null;
  let depth = 0;
  let quote = null;
  let end = -1;
  for (let i = 0; i < inline.length && end < 0; i++) {
    const ch = inline[i];
    if (quote) {
      if (quote === '"' && ch === '\\') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') {
      depth--;
      if (depth === 0) end = i;
      else if (depth < 0) break;
    }
  }
  const unreadable = message => {
    throw new Refusal('state-unreadable',
      `${where} is written as "${inline}", which cannot be read back to be merged: ${message}. Repair the line before writing this key again.`);
  };
  if (quote !== null || end < 0) unreadable('the flow map does not close on its line');
  // Whatever follows the closing brace is a trailing comment and is kept; a
  // second value there is a line this writer did not produce and will not
  // guess at.
  const trailing = inline.slice(end + 1);
  if (trailing.trim() !== '' && !trailing.trimStart().startsWith('#')) {
    unreadable('it carries something other than a comment after the closing brace');
  }
  const entries = [];
  const body = inline.slice(1, end).trim();
  if (body !== '') {
    for (const part of splitTopLevel(body)) {
      const match = /^([A-Za-z0-9._-]+)\s*:\s*(\S[\s\S]*)$/.exec(part.trim());
      if (!match) unreadable(`the entry "${part.trim()}" is not a key and a value this writer can re-emit`);
      entries.push([match[1], match[2].trim()]);
    }
  }
  return { entries, trailing };
}

/**
 * Split on the commas that separate a flow map's own entries, and no others:
 * never inside a quoted value of either kind. The emitter single-quotes a value
 * holding a backslash, a Windows path with its `:` and perhaps a `,`, and its
 * doubled `''` closes and reopens the quote. Inside double quotes a backslash
 * escapes the character after it.
 */
function splitTopLevel(body) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quote) {
      if (quote === '"' && ch === '\\') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') depth--;
    else if (ch === ',' && depth === 0) {
      parts.push(body.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(body.slice(start));
  return parts;
}

/**
 * Install the whole `workflow:` block, once, at the freeze. `workflow:` and its
 * `nodes:` child are emitted together, always: a block present without its
 * nodes is read as a run awaiting an operator.
 *
 * This is the one region the writer does not edit in place. The whole block is
 * emitted from the patch, so comments inside it and children the patch does not
 * carry are never preserved — the module header's preservation guarantee covers
 * every other region, not this one. That is the behaviour the callers want (a
 * workflow block is installed once, from the resolved graph) and it is stated
 * here rather than left to be discovered.
 *
 * **After the freeze the block is refused rather than re-emitted**, unless the
 * patch is identical to it, which is a no-op. `graph_hash` is what makes the
 * frozen graph verifiable against the definition it came from, and the node
 * entries are the run's progress; a re-emission from a patch would replace
 * both with whatever the patch carried. **Before it, the block is proven**
 * against the definition it records (`provenNodes`), for the same reason: it
 * is written once, so what it gets wrong stays wrong for the whole run.
 *
 * Both key loops below emit `  ${key}:` raw, so both run the block-key guard
 * first. Without it a key carrying a newline did not produce a bad-looking
 * file: it produced further lines at the emitter's own column — a second
 * `nodes:` child no YAML parser accepts, and under it a node no graph declared,
 * recorded `completed` and read back by the ready set. Through the success path.
 */
/** What a freeze that would leave the run untitled is told to send. */
const WITHOUT_TASK = 'a run\'s first write records what the run is: send a task block with title, and description when the run has a task description, in the same freeze — for example {"task": {"title": "<the task in a few words>", "description": "<the person\'s words>"}}; nothing was written';

/** A title the run can be listed by: a string with something besides spaces. */
function titled(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function applyWorkflow(doc, workflow, now, changed, runDir, ignored, notes = []) {
  if (!isPlainObject(workflow)) throw new Refusal('state-patch-invalid', 'the workflow patch must be an object');
  const nodes = workflow.nodes;
  // A freeze may leave its nodes to the writer: the block carries `resolve`'s
  // provenance and hash, and the writer lays out one pending entry per node of
  // the graph it re-resolves to prove them. A node list copied by hand is the
  // part of a freeze a session would script, through a scratch file a host
  // may stop the run to ask access for.
  const derived = nodes === undefined && Object.hasOwn(workflow, 'graph_hash');
  if (!derived && (!isPlainObject(nodes) || Object.keys(nodes).length === 0)) {
    throw new Refusal('state-workflow-without-nodes',
      'a workflow block is written only together with a non-empty nodes child, at the freeze; '
      + 'a later node update goes under the top-level `nodes` key, never under `workflow`');
  }
  if (!doc.has('task')) {
    throw new Refusal('state-workflow-without-task',
      `a workflow block cannot be installed into a state file that has no task block; ${WITHOUT_TASK}`);
  }
  // After the freeze the block is never rewritten. It is re-emitted whole from
  // the patch, so a re-sent block did damage in every direction: a node left
  // out was erased, a node re-typed as its bare kind went back to `pending` with
  // its values and clocks gone, and a node no graph declares joined the ready
  // set recorded however the patch said. A re-send identical to the file is
  // the one harmless case: it is dropped, with a note naming where node
  // updates go, and the rest of the patch lands.
  if (doc.has('workflow')) {
    const { differences, scalars, nodes: nodeDifferences, source } = frozenDifferences(doc, derived ? { ...workflow, nodes: null } : workflow);
    if (differences.length) {
      // A changed scalar is an attempt to re-freeze. The graph is the run's
      // for its whole life, so the message names the two ways on rather than
      // a write that is never accepted. A node-only difference is the usual
      // misplaced node update and keeps its own pointer.
      const ways = [];
      if (scalars) {
        ways.push('no verb re-freezes: put back the definition this run froze'
          + `${typeof source === 'string' && source ? ` (${source})` : ''} or start a new run from the changed one; never revert a person's edit unasked`);
      }
      if (nodeDifferences) ways.push('a later node update goes under the top-level `nodes` key, never under `workflow`');
      throw new Refusal('state-workflow-frozen',
        `this workflow patch differs from the frozen block (${differences.join('; ')}); the freeze is written once — ${ways.join('; ')}`);
    }
    notes.push('ignored the supplied workflow block, which matches the frozen one; the freeze is written once, '
      + 'so send node updates under the top-level nodes key and never re-send workflow — '
      + 'the run\'s directory, its dashboard and its first phase are read off orchestrator-state.yml, never from memory');
    return null;
  }

  const proven = provenNodes(doc, workflow, runDir);
  const { entries, graph } = proven;
  // The stage record is the engine's, resolved above; one a patch sends is replaced.
  if (Object.hasOwn(workflow, 'stages')) notes.push(STAGES_NOTE);
  const { stages: _sent, ...rest } = workflow;
  workflow = proven.stages === null ? rest : { ...rest, stages: proven.stages };
  const lines = ['workflow:'];
  for (const key of WORKFLOW_KEYS) {
    if (!Object.hasOwn(workflow, key)) continue;
    assertBlockKey(key);
    lines.push(`  ${key}: ${flow(workflow[key], `workflow.${key}`)}`);
  }
  for (const key of Object.keys(workflow)) {
    if (key === 'nodes' || WORKFLOW_KEYS.includes(key)) continue;
    assertBlockKey(key);
    lines.push(`  ${key}: ${flow(workflow[key], `workflow.${key}`)}`);
  }
  lines.push('  nodes:');
  for (const [id, entry] of Object.entries(entries)) {
    lines.push(nodeLine(id, stamp(id, entry, {}, now, ignored)));
    changed.push(`workflow.nodes.${id}`);
  }
  doc.set(['workflow'], lines);
  changed.push('workflow');
  return graph;
}

/**
 * The freeze's node entries, proven against the definition they claim and each
 * carrying its `needs` from the graph itself.
 *
 * The freeze is the one write a run cannot take back: every later write is
 * refused unless it matches the block, and every reader lays the run out from
 * it. It used to be accepted as sent. A hash that did not re-resolve left every
 * node without edges, a freeze that left out the overlays it was resolved with
 * did the same, and a name, a node set or a kind that disagreed with the graph
 * landed silently and misled every reader after it. So the patch is held to the
 * graph it records, in this order, and refused at the first disagreement:
 *
 *   proof      the recorded `source`, `overlays` and `profile` resolve to the
 *              recorded `graph_hash` (`provenGraph`);
 *   name       `workflow.name` is the definition's own, which the context
 *              block, the dashboard type and every other reader keyed by name
 *              follow;
 *   nodes      exactly the resolved node set, each under a kind the graph
 *              allows (`kindsOf`);
 *   inputs     every input the definition requires is in
 *              `orchestrator.options.inputs` as this write leaves it — the
 *              patch's `orchestrator` keys are applied before this block, so a
 *              freeze that carries its inputs beside it is read with them.
 *   driver     a definition declaring `chain_only: true` is frozen only
 *              under a cockpit or dispatch driver, as this write leaves it: a
 *              chain-only workflow started from the terminal is refused here,
 *              before anything is written, so it never installs or opens a
 *              dashboard for a run that cannot go on.
 *
 * A resolved `needs` then replaces whatever the patch carried for that node, so
 * a caller that copied only the kinds still freezes the edges, and a gate that
 * offers a revise records where each revise option sends the run (`rerunsOf`).
 * A node that carries `dir:` records it the same way, as the definition spells
 * it, so the run's own state says which repository a node works in before it is
 * dispatched; a node without one records no `dir` at all.
 */
function provenNodes(doc, workflow, runDir) {
  const proof = provenGraph(workflow, runDir, { reread: false });
  if (!proof.graph) {
    throw new Refusal('state-freeze-unproven',
      `this freeze cannot be proven against its definition: ${proof.reason}. Nothing was written. `
      + 'Run resolve with the --definition, --overlay and --profile the run was started with, and send its '
      + 'source, overlays, profile, graph_hash and name exactly as resolve printed them');
  }
  const { graph, inputs, chainOnly, stages: declaredStages } = proof;

  if (graph.name !== null && workflow.name !== graph.name) {
    throw new Refusal('state-freeze-name-mismatch',
      `this freeze records workflow.name as ${JSON.stringify(workflow.name ?? null)}, but the definition it resolves `
      + `is named ${JSON.stringify(graph.name)}. Nothing was written. Send workflow.name exactly as resolve printed `
      + 'name: the run\'s context block and every reader keyed by the name follow it');
  }

  const nodes = workflow.nodes === undefined ? pendingNodes(graph.nodes) : workflow.nodes;
  const differences = nodeDifferences(nodes, graph.nodes);
  if (differences.length) {
    throw new Refusal('state-freeze-nodes-mismatch',
      `this freeze's nodes differ from the graph resolve printed (${differences.join('; ')}). Nothing was written. `
      + 'Send one entry per resolved node and no other, recording a gate as gate, a workflow: node as workflow '
      + 'and every other node as task');
  }
  for (const [id, entry] of Object.entries(nodes)) assertStatus(id, entry);

  if (chainOnly && isTerminalDriver(currentState(doc))) {
    throw new Refusal('state-freeze-chain-only',
      `"${graph.name ?? workflow.name}" runs as a step of a chain started from maister cockpit; it can't be started from the terminal. `
      + 'Nothing was written. Start the chain from maister cockpit; a run a chain dispatches records its driver in this same freeze');
  }

  // A node that hands its work to another repository makes the graph a chain,
  // and only a driver that dispatches a chain can start one: the terminal
  // session has no repository to hand the node to.
  const handed = graph.nodes.filter(node => dirOf(node) !== null).map(node => node.id);
  if (handed.length && isTerminalDriver(currentState(doc))) {
    throw new Refusal('state-freeze-chain-only',
      `"${graph.name ?? workflow.name}" hands ${handed.join(', ')} to another repository (dir:), which makes it a chain, `
      + 'and a chain starts only under a driver that dispatches it; this run has no such driver. Nothing was written. '
      + 'Name those nodes to the user and stop');
  }

  const missing = missingInputs(doc, inputs);
  if (missing.length) {
    throw new Refusal('state-freeze-input-missing',
      `the definition requires the input${missing.length === 1 ? '' : 's'} ${missing.join(', ')}, and this freeze `
      + 'records no value for it under orchestrator.options.inputs. Nothing was written. Send the value the run was '
      + 'started with in the same freeze; a required input the invocation did not carry is the operator\'s to give, '
      + 'never one to invent');
  }

  const stages = frozenStages(doc, declaredStages, inputs, graph, runDir);

  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  const filled = {};
  for (const [id, entry] of Object.entries(nodes)) {
    const { attempt: _attempt, asked_again: _askedAgain, reruns: _reruns, sets: _sets, dir: _dir, ...sent } = entry;
    filled[id] = { ...sent, needs: byId.get(id).needs };
    const dir = dirOf(byId.get(id));
    if (dir) filled[id].dir = dir;
    const reruns = rerunsOf(byId.get(id));
    if (reruns) filled[id].reruns = reruns;
    const sets = setsOf(byId.get(id));
    if (sets) filled[id].sets = sets;
  }
  return { entries: filled, graph, stages };
}

/**
 * The run's stage map resolved against the stages the definition and its
 * overlays declare (`stages.mjs`), for `workflow.stages`; null when the
 * workflow declares none and the run sends none. Throws the freeze's stage
 * refusal at the first problem. A sub-run node's child is read here, so a
 * stage option the child does not declare is refused before the run starts;
 * a child that cannot be read now is left to the sub-run's start.
 */
function frozenStages(doc, declared, declaredInputs, graph, runDir) {
  const options = currentState(doc).orchestrator?.options;
  const map = isPlainObject(options) ? options.stages : undefined;
  const inputs = isPlainObject(options) && isPlainObject(options.inputs) ? options.inputs : {};
  const project = projectRootOf(runDir);
  const childInputs = (uses) => {
    const found = locateWorkflow(uses.slice('workflow:'.length), project);
    const read = found ? readDefinition(found.base) : null;
    if (!read || read.errors.length || !isPlainObject(read.doc)) return null;
    return isPlainObject(read.doc.inputs) ? read.doc.inputs : {};
  };
  return resolveStages({ declared, map, inputs, declaredInputs, nodes: graph.nodes, childInputs });
}

/** A node's `dir:` as a non-empty string, or null when it carries none. */
function dirOf(node) {
  return typeof node?.dir === 'string' && node.dir !== '' ? node.dir : null;
}

/** One entry per resolved node, each `pending` under the first kind the graph allows it. */
function pendingNodes(resolved) {
  return Object.fromEntries(resolved.map(node => [node.id, { kind: kindsOf(node)[0], status: 'pending' }]));
}

/**
 * A gate's continue options that set its values, as `{option: {key: bool}}`,
 * or null when none does. Recorded at the freeze for the reason `rerunsOf`
 * gives: the writer stamps the chosen option's values on the gate from the
 * state alone, never re-resolving the definition.
 */
function setsOf(node) {
  if (node?.type !== 'gate' || !isPlainObject(node.options)) return null;
  const sets = {};
  for (const [option, value] of Object.entries(node.options)) {
    if (isPlainObject(value) && value.effect === 'continue' && isPlainObject(value.sets)) sets[option] = { ...value.sets };
  }
  return Object.keys(sets).length ? sets : null;
}

/**
 * A gate's revise options as `{option: node}`, or null when it offers none.
 * Recorded at the freeze so a revise needs nothing but the state: the options
 * are otherwise only in the definition, and a definition that changed since the
 * freeze is exactly the run an operator most wants to send back.
 */
function rerunsOf(node) {
  if (node?.type !== 'gate' || !isPlainObject(node.options)) return null;
  const reruns = {};
  for (const [option, value] of Object.entries(node.options)) {
    if (isPlainObject(value) && value.effect === 'revise' && typeof value.reruns === 'string') reruns[option] = value.reruns;
  }
  return Object.keys(reruns).length ? reruns : null;
}

/**
 * The graph a `workflow` block records, re-resolved from the provenance it
 * records and proven by its hash: `{graph, inputs}`, or `{reason}` saying why
 * it cannot be proven.
 *
 * The proof is the one `resolve` gives its caller: the recorded `source`,
 * `overlays` and `profile` resolve, from this run's project root, to exactly the
 * recorded `graph_hash` — exactly, in the spelling `resolve` prints, because
 * that is the spelling state records and a re-spelled hash is a run whose
 * identity no longer matches its graph. A definition declaring a format this
 * build does not know is resolved on its structure alone, the way the verbs
 * resolve it. `inputs` is the definition's own `inputs:` map, which the
 * resolved graph does not carry and which overlays pass through untouched.
 *
 * Never throws: a definition that cannot be read or resolved is a reason, and
 * what that costs is the caller's to decide. Exported so that a reader which
 * re-resolves a frozen run can prove it by this rule rather than a copy of it.
 *
 * `reread` is true for every reader of a run already frozen, and false only for
 * the freeze (`provenNodes`), which holds the definition to the checks an author
 * answers; a re-read leaves those out, as `resolve` describes.
 */
export function provenGraph(workflow, runDir, { reread = true } = {}) {
  const recorded = typeof workflow.graph_hash === 'string' && workflow.graph_hash !== '' ? workflow.graph_hash : null;
  if (recorded === null) return { reason: 'it records no graph_hash' };
  try {
    const sources = sourcesOf(workflow, runDir);
    if (sources === null) {
      return { reason: `no definition is found at its source ${JSON.stringify(workflow.source ?? null)} or by its name ${JSON.stringify(workflow.name ?? null)}` };
    }
    const { definition, overlays, profile } = sources;
    const unreadable = [definition, ...overlays].find(source => source.doc === null || source.errors.length);
    if (unreadable) {
      return { reason: `${unreadable.file} cannot be read (${unreadable.errors[0]?.message ?? 'no document'})` };
    }
    const version = definition.doc.version;
    const degraded = version !== undefined && version !== null && version !== KNOWN_VERSION ? [NEWER_FORMAT] : [];
    const graph = resolveGraph({ definition, overlays, profile, degraded, project: projectRootOf(runDir), reread });
    if (!graph.ok) return { reason: `its definition does not resolve (${graph.errors[0]?.message ?? 'no graph'})` };
    if (graph.graph_hash !== recorded) {
      return { reason: `it resolves to ${graph.graph_hash}, not to the recorded ${recorded}` };
    }
    return {
      graph,
      inputs: isPlainObject(definition.doc.inputs) ? definition.doc.inputs : {},
      outputs: isPlainObject(definition.doc.outputs) ? definition.doc.outputs : {},
      chainOnly: definition.doc.chain_only === true,
      stages: foldStages(stageLayers(definition, overlays)),
    };
  } catch (err) {
    return { reason: `its definition cannot be resolved (${err && err.message ? err.message : err})` };
  }
}

/**
 * How a freeze's node entries differ from the resolved node list, one phrase
 * per difference; empty when they agree.
 */
function nodeDifferences(nodes, resolved) {
  const byId = new Map(resolved.map(node => [node.id, node]));
  const differences = [];
  const added = Object.keys(nodes).filter(id => !byId.has(id));
  if (added.length) differences.push(`adds ${added.join(', ')}, which the resolved graph does not carry`);
  const dropped = [...byId.keys()].filter(id => !Object.hasOwn(nodes, id));
  if (dropped.length) differences.push(`leaves out ${dropped.join(', ')}`);
  for (const [id, entry] of Object.entries(nodes)) {
    if (!byId.has(id)) continue;
    const allowed = kindsOf(byId.get(id));
    const kind = isPlainObject(entry) ? entry.kind : undefined;
    if (allowed.includes(kind)) continue;
    const recorded = kind === undefined || kind === null ? 'no kind' : JSON.stringify(kind);
    differences.push(`records ${id} as ${recorded} where the graph allows ${allowed.map(each => JSON.stringify(each)).join(' or ')}`);
  }
  return differences;
}

/**
 * The kinds a resolved node may be frozen under: `gate` for a gate, `workflow`
 * for a `workflow:` node, and `task` or the node's own scheme for the rest
 * (`TASK_KIND` says why both).
 */
function kindsOf(node) {
  if (node.type === 'gate') return ['gate'];
  const scheme = typeof node.uses === 'string' ? node.uses.slice(0, node.uses.indexOf(':')) : '';
  return scheme === 'workflow' ? ['workflow'] : [TASK_KIND, scheme];
}

/**
 * The inputs the definition requires — `required: true` and no `default` —
 * that the document as this write leaves it records no value for. A null is
 * no value.
 */
/** The state as this write leaves it so far, as plain objects; `{}` when it does not parse. */
function currentState(doc) {
  try {
    const parsed = parseState(doc.text());
    return isPlainObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function missingInputs(doc, declared) {
  const required = Object.entries(declared)
    .filter(([, input]) => isPlainObject(input) && input.required === true && !Object.hasOwn(input, 'default'))
    .map(([name]) => name);
  if (!required.length) return [];
  let held = {};
  try {
    const orchestrator = parseState(doc.text()).orchestrator;
    const options = isPlainObject(orchestrator) && isPlainObject(orchestrator.options) ? orchestrator.options : {};
    held = isPlainObject(options.inputs) ? options.inputs : {};
  } catch {
    held = {};
  }
  return required.filter(name => !Object.hasOwn(held, name) || held[name] === null || held[name] === undefined);
}

/**
 * How a `workflow` patch differs from the block the file already carries:
 * `differences`, one phrase per difference, empty when the patch says nothing
 * the file does not; whether a scalar differs (`scalars`) and whether a node
 * entry does (`nodes`); and the frozen `source`, which the refusal of a
 * re-freeze names. A scalar the patch leaves out is carried forward, so only
 * the ones it sends are compared. A node entry is compared with its `pending`
 * default and its recorded `needs` filled in, because the freeze wrote it that
 * way.
 */
function frozenDifferences(doc, workflow) {
  let frozen;
  try {
    frozen = parseState(doc.text()).workflow;
  } catch (err) {
    throw new Refusal('state-unreadable', `the existing state file cannot be read back: ${err.message}`);
  }
  const held = isPlainObject(frozen) ? frozen : {};
  const recorded = isPlainObject(held.nodes) ? held.nodes : {};
  const differences = [];
  const scalars = Object.keys(workflow).filter(key => key !== 'nodes' && !sameValue(workflow[key], held[key]));
  if (scalars.length) differences.push(`changes ${scalars.join(', ')}`);
  const result = () => ({
    differences,
    scalars: scalars.length > 0,
    nodes: differences.length > (scalars.length ? 1 : 0),
    source: held.source,
  });
  // A freeze that left its nodes to the writer says nothing about them.
  if (workflow.nodes === null) return result();
  // The reserved closing checkpoint's status entry is the writer's, never the
  // freeze's: a re-sent freeze that lacks it drops nothing.
  const dropped = frozenIds(recorded).filter(id => !Object.hasOwn(workflow.nodes, id));
  if (dropped.length) differences.push(`would drop the frozen node(s) ${dropped.join(', ')}`);
  const added = Object.keys(workflow.nodes).filter(id => !Object.hasOwn(recorded, id));
  if (added.length) differences.push(`adds the node(s) ${added.join(', ')}, which the frozen graph does not carry`);
  // `needs`, `reruns`, `sets` and `dir` are carried forward like an omitted
  // scalar: the freeze filled them from the resolved graph, so a retry
  // re-sending the same entries without them is still the same patch.
  const rewritten = Object.keys(workflow.nodes).filter(id => Object.hasOwn(recorded, id)
    && !sameValue({
      status: 'pending',
      needs: recorded[id]?.needs,
      reruns: recorded[id]?.reruns,
      sets: recorded[id]?.sets,
      dir: recorded[id]?.dir,
      ...workflow.nodes[id],
    }, recorded[id]));
  if (rewritten.length) differences.push(`would rewrite the recorded entry of ${rewritten.join(', ')}`);
  return result();
}

/**
 * Value equality between a patch value and one read back from the file. Key
 * order is not compared, and a null is the same as an absent key — the writer
 * emits neither.
 */
function sameValue(a, b) {
  if (a === null || a === undefined) return b === null || b === undefined;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, i) => sameValue(item, b[i]));
  if (isPlainObject(a)) {
    if (!isPlainObject(b)) return false;
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].every(key => sameValue(a[key], b[key]));
  }
  return a === b;
}

/**
 * Update node entries in place. Only the entry lines named by the patch move;
 * every other entry keeps its own bytes, which is what makes the preservation
 * guarantee hold on a file somebody edited by hand as well as one the engine
 * wrote.
 *
 * Each entry is held to the run before it moves: its node must be one the run
 * froze, its status one of `NODE_STATUSES`, and its values what the definition
 * declares (`assertValues`). The first two are read off the file and hold for
 * every run; the third needs the definition, so it holds only while the frozen
 * block still proves against it (`frozenGraphOf`).
 */
function applyNodes(doc, nodes, now, changed, ignored, graphOf, undeclared, regress = null, notes = []) {
  if (!isPlainObject(nodes)) throw new Refusal('state-patch-invalid', 'the nodes patch must be an object');
  const region = doc.nodesRegion();
  if (!region) {
    throw new Refusal('state-workflow-without-nodes',
      'the state file carries no workflow.nodes block, so node entries cannot be updated');
  }
  // The existing entries are read with the shared reader rather than a
  // second parser written here: one reader, no drift. The reader has more throw
  // paths than a hand-edited file respects, and an uncaught throw here would
  // leave the dispatcher reporting exit 2 with no refusal code on stderr — a
  // caller told to read the first token would read `workflow:`.
  let existing;
  try {
    existing = scanState(doc.text()).nodes;
  } catch (err) {
    throw new Refusal('state-unreadable', `the existing state file cannot be read back: ${err.message}`);
  }

  for (const [id, patchEntry] of Object.entries(nodes)) {
    if (!NODE_ID.test(id)) throw new Refusal('state-patch-invalid', `"${id}" is not a usable node id`);
    if (!isPlainObject(patchEntry)) {
      throw new Refusal('state-patch-invalid', `the patch for node ${id} must be an object`);
    }
    // The one exception: the reserved closing checkpoint, never a node of the
    // frozen graph, keeps its status here so a driver can suspend on it.
    if (id === HELD_APPROVAL) {
      assertHeldApprovalEntry(patchEntry);
      const before = Object.hasOwn(existing, id) ? existing[id] ?? {} : {};
      // A `held-approval` revise resets it with its stretch: back to pending,
      // its clocks gone, as the checkpoint not yet asked.
      const resetting = regress !== null && regress.has(id);
      if (!resetting) assertForward(id, patchEntry, before);
      const merged = resetting ? { kind: 'gate', status: 'pending' } : stamp(id, { kind: 'gate', status: patchEntry.status }, before, now, ignored);
      doc.setNode(id, serializeNode(id, merged, patchEntry, now));
      changed.push(`workflow.nodes.${id}`);
      continue;
    }
    // The frozen node map is the run's graph, so a node it does not carry is
    // one no reader will lay out correctly: it was written, joined the
    // dashboard's phases and satisfied nothing, because no node needs it.
    if (!Object.hasOwn(existing, id)) {
      throw new Refusal('state-node-unknown',
        `node ${id} is not in this run's frozen graph, which carries ${Object.keys(existing).join(', ')}. Nothing was `
        + 'written. Correct the node id; a run records progress only on the nodes it froze, and a node its definition '
        + 'gained since belongs to the next run');
    }
    assertStatus(id, patchEntry);
    if (Object.hasOwn(patchEntry, 'values') && existing[id]?.kind === 'gate') {
      throw new Refusal('state-gate-values-sent',
        `this write sends values for the gate ${id}, and a gate's values are the writer's own: they are recorded from `
        + 'the option the operator chose, as that option sets them. Nothing was written. Drop values from the gate\'s '
        + `entry and record the answer as any gate answer is recorded — the gate completed, the chosen option under `
        + `node_summaries.${id} — and the writer records the values beside it`);
    }
    if (existing[id]?.kind === 'gate') assertAnswerPlaced(id, patchEntry);
    if (Object.hasOwn(patchEntry, 'values')) {
      const node = resolvedNode(graphOf(), id);
      if (node) assertValues(id, patchEntry.values, node, undeclared);
    }
    // `NODE_ID` admits `constructor`, and the entry map is a bare object
    // literal, so an unguarded read here would merge `Object.prototype`'s
    // member in as the existing entry. Same rule as everywhere else.
    const before = Object.hasOwn(existing, id) ? existing[id] ?? {} : {};
    const resetting = regress !== null && regress.has(id);
    if (!resetting) assertForward(id, patchEntry, before);
    if (!resetting) assertSubrunSettled(doc, id, patchEntry, before);
    const supplied = { ...patchEntry };
    for (const field of WRITER_FIELDS) {
      if (!Object.hasOwn(supplied, field)) continue;
      delete supplied[field];
      ignored.push(`workflow.nodes.${id}.${field}`);
    }
    // A `dir` the freeze recorded is the definition's and stays as frozen: a
    // patch never moves a node to another repository. One that repeats it is
    // simply dropped; one that differs is dropped and noted.
    const frozenDir = dirOf(before);
    if (frozenDir && Object.hasOwn(supplied, 'dir')) {
      if (!sameValue(supplied.dir, frozenDir)) ignored.push(`workflow.nodes.${id}.dir`);
      delete supplied.dir;
    }
    const merged = resetting ? reset(before) : stamp(id, supplied, before, now, ignored);
    // Stamped as the `running` it was sent as, so a node started by this very
    // write keeps its start; then recorded as what its link means.
    if (!resetting && linkedRunning(merged, before)) {
      merged.status = 'waiting';
      notes.push(`recorded workflow.nodes.${id} as waiting, not running: it carries its sub-run's task_path and run_id, and a node linked to its sub-run waits on it`);
    }
    doc.setNode(id, serializeNode(id, merged, supplied, now));
    changed.push(`workflow.nodes.${id}`);
  }
}

/**
 * Whether this write would leave a sub-run node `running` with its link in
 * place, judged on the entry as merged. The hand-off records the link and `waiting` in one write (sub-runs
 * reference, W3), and every reader of a parent takes `waiting` for "held on its
 * child"; a link written by hand beside `running` — or alone, onto the
 * `running` its start left — reads as a step still at work, so nothing holds
 * the parent and nothing releases it. The writer records what the link means.
 * A node that carries `dir:` hands its work to another repository and links
 * no child, so it is left as sent.
 */
function linkedRunning(merged, before) {
  if (before.kind !== 'workflow' || dirOf(before) || merged.status !== 'running') return false;
  const { values } = merged;
  return isPlainObject(values) && RESERVED_VALUES.every(key => typeof values[key] === 'string' && values[key] !== '');
}

/**
 * A sub-run does not start while a step it follows holds a question with no
 * choice yet (`openHeld`). The revise that supplies the choice resets that step
 * and everything after it, and a sub-run whose child has run cannot be reset:
 * its child would be adopted again (`revise-stretch-has-subrun`). So the
 * question is settled first, by the checkpoint the run has reached whose
 * revise re-runs the step, else by `held-approval`, which is raised before the
 * sub-run. Judged on the write that starts it: a `workflow:` node not yet
 * started, sent `running`.
 */
function assertSubrunSettled(doc, id, patchEntry, before) {
  if (patchEntry.status !== 'running' || before.kind !== 'workflow') return;
  if (before.status !== undefined && before.status !== null && before.status !== 'pending') return;
  const typed = typedOf(doc);
  const open = openHeld(typed);
  if (!open.length) return;
  const nodes = isPlainObject(typed.workflow?.nodes) ? typed.workflow.nodes : {};
  const upstream = new Set();
  const pending = [id];
  while (pending.length) {
    const next = pending.pop();
    const needs = Object.hasOwn(nodes, next) && Array.isArray(nodes[next]?.needs) ? nodes[next].needs.map(String) : [];
    for (const need of needs) {
      if (upstream.has(need)) continue;
      upstream.add(need);
      pending.push(need);
    }
  }
  const owners = [...new Set(open.map(each => each.node))].filter(owner => upstream.has(owner));
  if (!owners.length) return;
  const waiting = open.filter(each => owners.includes(each.node));
  const questions = waiting.map(each => `"${each.item.question ?? each.question_id}"`).join(', ');
  throw new Refusal('state-subrun-held-open',
    `the sub-run ${id} follows ${owners.join(', ')}, where ${questions} ${waiting.length === 1 ? 'has' : 'have'} no choice yet, `
    + 'and once its child has run no revise can re-run that step. Nothing was written. Settle the question first: ask the '
    + `checkpoint the run has reached whose revise re-runs ${owners.length === 1 ? 'that step' : 'those steps'}, or --node=${HELD_APPROVAL} when none does, `
    + 'and revise with the choice in the note; start the sub-run once nothing it follows holds a question with no choice');
}

/**
 * The keys a session has sent a checkpoint's answer under on the gate's own
 * node entry, where no reader looks for it.
 */
const MISPLACED_ANSWER_KEYS = ['decisions', 'answer', 'option'];

/**
 * A checkpoint's answer has one place, `node_summaries.<gate>.decisions`, and
 * a write that sends it on the gate's node entry instead is refused. The
 * writer keeps a key it does not know on a node line, so such a write used to
 * land: the gate completed with an answer nothing reads, the values its
 * continue sets were never recorded, and every guard after it could not be
 * read. Refused on every host and whatever the summary beside it carries, as
 * an item out of shape (`answerItemMissing` is the same fault with no item at
 * all), with the write in shape spelled — the option copied into it when the
 * misplaced value names one.
 */
function assertAnswerPlaced(id, patchEntry) {
  const key = MISPLACED_ANSWER_KEYS.find(each => Object.hasOwn(patchEntry, each));
  if (key === undefined) return;
  const sent = patchEntry[key];
  const named = key === 'decisions' ? gateAnswer(sent)?.option : isPlainObject(sent) ? sent.option : sent;
  throw new Refusal('state-summary-item-invalid',
    `this write sends the answer on the node entry of ${id}, as ${key}, where nothing reads it: the checkpoint would be recorded completed `
    + `with no answer, and the values its answer sets would not be recorded. Nothing was written. A checkpoint's answer is one decisions item `
    + `holding the chosen option's id under node_summaries.${id}, sent with the completion: ${answerPatch(id, named)} — `
    + 'never a key on the node. Send the write again in that shape; the person\'s answer still stands');
}

/** The statuses the reserved closing checkpoint may be recorded with: a gate's. */
const HELD_APPROVAL_STATUSES = ['pending', 'suspended', 'completed'];

/**
 * The reserved closing checkpoint's entry, held to the one thing a write may
 * record of it: its `status`, one of a gate's. It is recorded as
 * `{kind: gate, status}` after the frozen nodes, stamped as any gate is, and
 * every reader of the frozen graph reads past it by name.
 */
function assertHeldApprovalEntry(entry) {
  const others = Object.keys(entry).filter(key => key !== 'status');
  if (others.length === 0 && HELD_APPROVAL_STATUSES.includes(entry.status)) return;
  throw new Refusal('state-patch-invalid',
    `${HELD_APPROVAL} is the run's closing checkpoint, not a node of its frozen graph, and a write records only its status, `
    + `which is pending, suspended or completed${others.length ? ` (this write also sends ${others.join(', ')})` : ` (this write sends ${JSON.stringify(entry.status ?? null)})`}. `
    + 'Nothing was written. Send {"nodes":{"held-approval":{"status":"<one of them>"}}} and nothing else for it');
}

/**
 * A node that ended is not sent back to `pending` by an ordinary write. Its
 * statuses and clocks are the record of what the run did, and a patch that
 * rewound one used to land silently: the clocks survived beside a `pending`
 * status, and nothing said the node had ever run. The one sanctioned way back
 * is a gate's revise option, which resets the stretch in one write and records
 * why on the gate (`gate-revise`); a re-drive goes `running` and keeps its
 * record in the new clock.
 */
function assertForward(id, patchEntry, existing) {
  if (patchEntry.status !== 'pending') return;
  const before = existing.status === undefined || existing.status === null ? null : String(existing.status);
  if (!RECORDED_ENDS.has(before)) return;
  throw new Refusal('state-node-regressed',
    `node ${id} is recorded ${before}, and this write would send it back to pending. Nothing was written. A node that `
    + 'ended is not rewound by a write: to run it again, re-drive it (status running), or answer the gate after it '
    + 'with a revise option, which resets the stretch through gate-revise and records the reason');
}

/**
 * One node of a revise's stretch, reset: `pending`, its clocks and values gone
 * — the next attempt records its own, and a skipped gate's `answered_in` with
 * them — and its `attempt` one higher, counting
 * from the first attempt as 1. Nothing else on the line moves: the edges, a
 * gate's `asked_again`, `reruns` and `sets` and any field a newer build wrote
 * survive as they were. A gate's values go with the rest: its next answer
 * records its own.
 */
function reset(existing) {
  const { started: _started, completed: _completed, values: _values, answered_in: _answeredIn, ...kept } = existing;
  return { ...kept, status: 'pending', attempt: attemptOf(existing) + 1 };
}

/**
 * A node's attempt, counting its first as 1. The shared reader hands a scalar
 * back as text, so the recorded `2` arrives as `"2"` — and a file an earlier
 * build wrote may hold it quoted, until the node's next write re-emits it
 * through this; anything that is not a positive whole number is a node that
 * was never reset.
 */
export function attemptOf(entry) {
  const value = Number(isPlainObject(entry) ? entry.attempt : undefined);
  return Number.isInteger(value) && value > 0 ? value : 1;
}

/**
 * One merged entry, with the two faults told apart.
 *
 * A value the reader accepted but the writer cannot re-emit — an embedded quote
 * survives the reader's outer-pair unquoter and comes back as an unwritable
 * string — is a property of the *file*, not of the patch. Reporting it as
 * `value-not-flow-safe` sends the caller down a recovery that records the node
 * failed and writes again, which hits the same entry and refuses again: a loop.
 * So the patch is serialised alone to see which side the fault is on.
 */
function serializeNode(id, merged, patchEntry, now) {
  try {
    return nodeLine(id, merged);
  } catch (err) {
    if (!(err instanceof Refusal) || err.code !== 'value-not-flow-safe') throw err;
    try {
      nodeLine(id, stamp(id, patchEntry, {}, now, []));
    } catch {
      throw err;
    }
    throw new Refusal('state-entry-unserializable',
      `the entry already in the file for node ${id} cannot be re-serialised (${err.message}); the patch itself is fine, so the line has to be repaired before this node can be written`);
  }
}

/**
 * A node entry's status, when it carries one, is one of `NODE_STATUSES`. An
 * entry that carries none keeps the status it has, or `pending` at the freeze.
 */
function assertStatus(id, entry) {
  if (!Object.hasOwn(entry, 'status')) return;
  const status = entry.status;
  if (typeof status === 'string' && NODE_STATUSES.includes(status)) return;
  throw new Refusal('state-node-status-unknown',
    `node ${id} cannot be recorded with the status ${JSON.stringify(status)}: a node status is one of `
    + `${NODE_STATUSES.join(', ')}. Nothing was written. Map the node's outcome onto one of them and send the write again`);
}

/**
 * The run's frozen graph as one write sees it: a function returning the graph
 * the frozen `workflow:` block proves against (`provenGraph`), or null when it
 * proves against none — a frozen block that recorded no hash, a definition
 * edited since the freeze, one that can no longer be found. Resolved on the
 * first call and remembered, so a write resolves at most once and a write no
 * check needs the definition for resolves nothing.
 *
 * Null means the definition-backed checks do not run. That is deliberate: the
 * frozen graph is the run's contract, and a definition that no longer hashes
 * to it says nothing reliable about what the run declared.
 */
function frozenGraphOf(doc, runDir) {
  let graph;
  return () => {
    if (graph !== undefined) return graph;
    try {
      const workflow = parseState(doc.text()).workflow;
      graph = isPlainObject(workflow) ? provenGraph(workflow, runDir).graph ?? null : null;
    } catch {
      graph = null;
    }
    return graph;
  };
}

/**
 * `skip-guard-skipped:<gate>` for each gate this write records `skipped` that
 * the skip-guard rule asks whatever its guard reads (`skipGuardAsks`). A
 * warning and never a refusal: the write lands, and nothing checks the
 * skipped status later — the run's close accepts a gate recorded skipped.
 * Judged against the graph the frozen block proves; a run whose graph cannot
 * be proven gets no warning, since nothing reliable says what its gates are.
 *
 * `held-gate-skipped:<gate>` for any other gate this write records `skipped`
 * whose guard reads a task's value (`guardReadsTask`) while a choice is held
 * for approval (`holding()`): such a choice asks the next checkpoint that
 * runs. A warning too, and the write lands as sent.
 */
function warnSkippedAsked(nodes, graphOf, writeWarnings, holding = () => false) {
  const skipped = Object.entries(nodes).filter(([, entry]) => isPlainObject(entry) && entry.status === 'skipped');
  if (!skipped.length) return;
  const graph = graphOf();
  if (!graph) return;
  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  const kindOf = nodeKindIn(byId);
  let held = null;
  for (const [id] of skipped) {
    const code = `skip-guard-skipped:${id}`;
    if (skipGuardAsks(byId.get(id), kindOf)) {
      if (writeWarnings.some(each => each.startsWith(`${code} `))) continue;
      writeWarnings.push(`${code} — its guard reads a value the run itself records and it is more than a confirmation, `
        + 'so it is asked whatever its guard reads; the skipped status was written, and nothing checks it later: ask the gate and record its answer');
      continue;
    }
    if (!guardReadsTask(byId.get(id), kindOf) || !(held ??= holding())) continue;
    const heldCode = `held-gate-skipped:${id}`;
    if (writeWarnings.some(each => each.startsWith(`${heldCode} `))) continue;
    writeWarnings.push(`${heldCode} — choices held for approval are waiting, so this gate is asked whatever its guard reads and its continue approves them; `
      + 'the skipped status was written as sent: ask the gate and record its answer');
  }
}

/**
 * The gates the definition a run froze always asks (`always_ask`), read from
 * the definition itself, since the resolved graph carries no definition-level
 * list: an empty list when it cannot be read.
 */
export function frozenAlwaysAsk(workflow, runDir) {
  if (runDir === null || !isPlainObject(workflow)) return [];
  try {
    return alwaysAskOf(sourcesOf(workflow, runDir)?.definition ?? null);
  } catch {
    return [];
  }
}

/** A node of a resolved graph by id, or null. */
function resolvedNode(graph, id) {
  return graph ? graph.nodes.find(node => node.id === id) ?? null : null;
}

/**
 * A node's recorded values, held to the outputs its definition declares.
 *
 * A value whose key the node declares must be of the declared type: a `bool`
 * true or false; a `string` or an `id` a string; an `enum` one of its members.
 * A `string`, an `id` or an `enum` may also be null, which is what a skipped
 * node records for them. A wrong type is refused, because a reader acts on it
 * wrongly and says nothing: a guard reading `"false"` finds no bool and
 * refuses at the next gate as if the value were never recorded, and an enum
 * member no declaration lists reaches a reader written for the ones it does.
 *
 * A key the node does not declare is written, and noted in `undeclared`. No
 * reader consumes one — a guard and a `${…}` reference may name only a declared
 * output, and `validate` holds them to it — so refusing it would stop a run
 * over data nothing reads. The two values a `workflow:` node carries about its
 * child are reserved, not undeclared. A type this build does not know is not
 * judged.
 */
function assertValues(id, values, node, undeclared) {
  if (!isPlainObject(values)) return;
  const declared = isPlainObject(node.outputs?.values) ? node.outputs.values : {};
  const child = typeof node.uses === 'string' && node.uses.startsWith(WORKFLOW_SCHEME);
  for (const [key, value] of Object.entries(values)) {
    if (child && RESERVED_VALUES.includes(key)) continue;
    const at = `workflow.nodes.${id}.values.${key}`;
    if (!Object.hasOwn(declared, key)) {
      undeclared.push(at);
      continue;
    }
    const expected = typeMismatch(declared[key], value);
    if (expected === null) continue;
    throw new Refusal('state-value-invalid',
      `${at} is ${JSON.stringify(value)}, but ${id} declares ${key} as ${expected}. Nothing was written. `
      + `Send ${key} as ${expected}; a node's values are replaced whole, so send the node's whole values map again`);
  }
}

/** What a declared value type admits, spelled for a message, when `value` is not it; null when it is. */
function typeMismatch(type, value) {
  if (type === 'bool') return typeof value === 'boolean' ? null : 'bool, true or false';
  if (type === 'string' || type === 'id') {
    return value === null || typeof value === 'string' ? null : `${type}, a string, or null for a skipped node`;
  }
  if (isPlainObject(type) && Array.isArray(type.enum)) {
    return value === null || type.enum.includes(value) ? null : `one of ${type.enum.join(', ')}, or null for a skipped node`;
  }
  return null;
}

/** Whether a decisions item says the run continued the gate itself: by the project's config, or by the workflow's default. */
function isConfigDecision(item) {
  return isPlainObject(item) && CONTINUE_SOURCES.includes(item.by);
}

/**
 * A gate the project's config continued — recorded `completed`, its answer
 * `by: config` — is not answered again: a write that sends it a decision, a
 * flat answer or another status is refused `state-gate-config-continued`, so
 * an answer asked by mistake never replaces the config's. Sending `completed`
 * again, or a summary field that is no answer, still lands. A gate a revise's
 * reset sends back (`regress`) is the engine's own write, and is let through:
 * once pending it is continued again, or asked, as any due gate is.
 */
function assertConfigContinueKept(doc, patch, regress) {
  const nodes = isPlainObject(patch.nodes) ? patch.nodes : {};
  const sent = isPlainObject(patch.node_summaries) ? patch.node_summaries : {};
  const ids = [...new Set([...Object.keys(nodes), ...Object.keys(sent)])]
    .filter(id => id !== HELD_APPROVAL && !(regress !== null && regress.has(id)));
  if (ids.length === 0 || !doc.has('workflow')) return;
  const typed = typedOf(doc);
  const recorded = isPlainObject(typed.workflow?.nodes) ? typed.workflow.nodes : {};
  const summaries = isPlainObject(typed.node_summaries) ? typed.node_summaries : {};
  for (const id of ids) {
    const entry = Object.hasOwn(recorded, id) && isPlainObject(recorded[id]) ? recorded[id] : {};
    if (entry.kind !== 'gate' || entry.status !== 'completed') continue;
    const held = Object.hasOwn(summaries, id) && isPlainObject(summaries[id]) ? summaries[id] : {};
    const by = gateAnswer(held.decisions)?.by;
    if (!CONTINUE_SOURCES.includes(by)) continue;
    const summary = Object.hasOwn(sent, id) && isPlainObject(sent[id]) ? sent[id] : {};
    const node = Object.hasOwn(nodes, id) && isPlainObject(nodes[id]) ? nodes[id] : {};
    const sends = Array.isArray(summary.decisions) && summary.decisions.length > 0 ? 'it sends decisions for the gate'
      : typeof summary.answer === 'string' && summary.answer.trim() !== '' ? 'it sends an answer for the gate'
        : Object.hasOwn(node, 'status') && node.status !== 'completed' ? `it sends the gate status ${JSON.stringify(node.status)}`
          : null;
    if (sends === null) continue;
    const name = typeof typed.workflow?.name === 'string' && typed.workflow.name !== '' ? typed.workflow.name : '<workflow>';
    const who = by === BY_WORKFLOW ? `the workflow's default on a clean end (${name} auto_continue)` : `the project's config (workflows.${name}.auto_continue)`;
    throw new Refusal('state-gate-config-continued',
      `${id} was continued by ${who}, recorded by: ${by}, and this write would replace `
      + `that decision: ${sends}. Nothing was written. A gate the run continued by itself is not asked or answered again; go on with the node due next`);
  }
}

/**
 * A decision recorded `by: config` or `by: workflow`, held to the one thing
 * the run may settle by itself: a continue of a gate the run froze in its
 * `workflow_config.auto_continue` — under `by_default` for `by: workflow`,
 * outside it for `by: config` — proven against the definition: the gate's
 * plain continue, or for a gate whose continues set its values any of them
 * (the engine takes only the one a closing step recommended). Anything else —
 * a step's decision, a gate not listed, a gate whose continue takes a mark, a
 * gate the definition always asks (`alwaysAsk`), another option, a definition
 * the run cannot prove — is refused `state-config-decision-invalid`: such a
 * decision never grants a permission or stands for a person.
 */
function assertConfigDecisions(id, decisions, { gate, resolved, listed, byDefault = [], alwaysAsk = () => [] }) {
  decisions.forEach((decision, index) => {
    if (!isConfigDecision(decision)) return;
    const at = `node_summaries.${id}.decisions[${index}]`;
    const by = decision.by;
    const refuse = why => {
      throw new Refusal('state-config-decision-invalid',
        `${at} is recorded by: ${by}, but ${why}. Nothing was written. Only the engine records a decision by the project's config or the workflow's default, `
        + `at a gate the run froze in its workflow_config.auto_continue; record a person's answer, or the step's own decision, without by: ${by}`);
    };
    if (!gate) refuse(`${id} is not a gate`);
    if (markingContinueOf(resolved) !== null) refuse(`${id} has a continue that takes a mark, which only a person or a driver gives`);
    if (alwaysAsk().includes(id)) refuse(`the workflow always asks ${id} (always_ask)`);
    if (!listed.includes(id)) refuse(`the run froze no auto_continue for ${id}`);
    if (by === BY_WORKFLOW && !byDefault.includes(id)) refuse(`${id} is continued by the project's config, not the workflow's default`);
    if (by === BY_CONFIG && byDefault.includes(id)) refuse(`${id} is continued by the workflow's default, not the project's config`);
    if (!listableGate(resolved, { id })) refuse(`${id}'s continue cannot be proven against the definition the run froze`);
    const plain = plainContinueOf(resolved);
    if (plain !== null && decision.option !== plain) refuse(`the option ${JSON.stringify(decision.option ?? null)} is not ${id}'s plain continue, ${plain}`);
    const continues = Object.entries(resolved.options).filter(([, option]) => (isPlainObject(option) ? option.effect : option) === 'continue').map(([key]) => key);
    if (!continues.includes(decision.option)) refuse(`the option ${JSON.stringify(decision.option ?? null)} is not one of ${id}'s continues, ${continues.join(', ')}`);
  });
}

/**
 * A gate's recorded answer, held to the options the gate offers. Only a
 * decision that carries an `option` is an answer; a string or a decision in
 * another shape is prose and is not judged. An option the gate does not offer
 * was written before, and the reader that later looked for the chosen option
 * found none of the gate's own.
 */
function assertOptions(id, decisions, gate, held = []) {
  if (!Array.isArray(decisions)) return;
  const offered = [...(isPlainObject(gate.options) ? Object.keys(gate.options) : []), ...held];
  for (const decision of decisions) {
    if (!isPlainObject(decision) || !Object.hasOwn(decision, 'option')) continue;
    if (offered.includes(decision.option)) continue;
    // A held-choice revise the reset applied is history, as any applied revise is.
    if (isAppliedHeldRevise(decision)) continue;
    if (decision.option === MORE_DETAILS_ID) {
      throw new Refusal('state-gate-option-unknown',
        `node_summaries.${id} records "${MORE_DETAILS_ID}", which is not an answer: it asks for the full brief. Nothing was written. `
        + `Write the full brief out as your message, ask the gate ${id} again in the same turn, and record the option the operator then chooses`);
    }
    throw new Refusal('state-gate-option-unknown',
      `node_summaries.${id} records the option ${JSON.stringify(decision.option)}, which the gate ${id} does not offer; `
      + `it offers ${offered.join(', ')}. Nothing was written. Record the id of the option the operator chose, `
      + 'exactly as the gate spells it and never its label, and send the write again');
  }
}

/**
 * A node's sanctioned absences, held to what they claim. `absent` maps a
 * declared artifact key to the reason the node completed without it, and
 * `run-complete` and the dashboard take it at its word, so an entry that names
 * nothing the node declares, or gives no reason, would silence a real gap or
 * explain nothing. The shape is judged on every write; the keys only while the
 * frozen block proves against the definition (`graph` is null otherwise), the
 * rule every definition-backed check here follows.
 */
function assertAbsent(id, absent, graph) {
  const at = `node_summaries.${id}.absent`;
  if (!isPlainObject(absent)) {
    throw new Refusal('state-absent-invalid',
      `${at} is ${JSON.stringify(absent)}, but it must be a map from a declared artifact key to the reason the node `
      + 'completed without that artifact. Nothing was written. Send it as {<artifact-key>: "<reason>"}, or leave it '
      + 'out when every declared artifact was produced');
  }
  const node = resolvedNode(graph, id);
  const declared = node === null ? null : isPlainObject(node.outputs?.artifacts) ? Object.keys(node.outputs.artifacts) : [];
  for (const [key, reason] of Object.entries(absent)) {
    if (declared !== null && !declared.includes(key)) {
      throw new Refusal('state-absent-invalid',
        `${at} names ${JSON.stringify(key)}, which ${id} does not declare as an artifact; it declares `
        + `${declared.length ? declared.join(', ') : 'none'}. Nothing was written. Name the artifact by its declared `
        + 'key, never by its path, and send the write again');
    }
    if (typeof reason !== 'string' || reason.trim() === '') {
      throw new Refusal('state-absent-invalid',
        `${at}.${key} is ${JSON.stringify(reason)}, but a sanctioned absence carries its reason as text. Nothing was `
        + 'written. Say in a few words why the node completed without this artifact, and send the write again');
    }
  }
}

/**
 * The clock fields a status change owes, filled from the system clock and never
 * invented for a transition that did not happen. A full UTC date and time, so
 * `started` and `completed` are orderable against each other.
 *
 * Only a transition stamps. A rewrite that leaves the node where it was keeps
 * the stamp it already has — a `running` node written `running` again has not
 * restarted — and a patch's own `started` or `completed` is dropped and
 * recorded in `ignored`, whatever it says. A node going `running` again after
 * it ended is a new attempt: it gets a new `started`, and the old attempt's
 * `completed` goes, because a running node that reads as finished is the wrong
 * duration in every reader.
 */
function stamp(id, patchEntry, existing, now, ignored) {
  const supplied = { ...patchEntry };
  for (const field of CLOCK_FIELDS) {
    if (!Object.hasOwn(supplied, field)) continue;
    delete supplied[field];
    ignored.push(`workflow.nodes.${id}.${field}`);
  }
  const before = existing.status === undefined || existing.status === null ? null : String(existing.status);
  const merged = { ...existing, ...supplied };
  if (!merged.status) merged.status = 'pending';
  const status = String(merged.status);
  if (STARTS.has(status) && !ONGOING.has(before)) {
    merged.started = now;
    delete merged.completed;
  } else if (STARTS.has(status) && !merged.started) {
    merged.started = now;
  }
  if (ENDS.has(status) && !(ENDS.has(before) && merged.completed)) merged.completed = now;
  return merged;
}

/** One node entry, on exactly one line, in the frozen key order. */
function nodeLine(id, entry) {
  if (!NODE_ID.test(id)) throw new Refusal('state-patch-invalid', `"${id}" is not a usable node id`);
  const fields = [];
  const emit = key => {
    let value = entry[key];
    if (value === undefined || value === null) return;
    // `attempt` is this writer's own counter, so it is emitted as the integer
    // it means rather than as whatever the file handed back. The shared reader
    // returns every scalar on a node line as text, and the emitter rightly
    // quotes text that looks like a number: a reset node's `2`, written again,
    // came back `"2"` — the count held and the type on disk did not.
    if (key === 'attempt') value = attemptOf(entry);
    if (key === 'asked_again') value = Number.isInteger(Number(value)) ? Number(value) : 0;
    // The field name is emitted raw inside the flow map, exactly as a nested
    // flow-map key is, so it is judged by the same rule. Unguarded, a field
    // named `x}, forged: {` closes the entry and opens another one.
    assertFlowKey(key, `workflow.nodes.${id}`);
    fields.push(`${key}: ${flow(value, `workflow.nodes.${id}.${key}`)}`);
  };
  for (const key of NODE_KEYS) emit(key);
  // Anything the engine does not know about is kept rather than dropped: a
  // future field written by a newer build must survive an older one's write.
  for (const key of Object.keys(entry)) if (!NODE_KEYS.includes(key)) emit(key);
  return `    ${id}: {${fields.join(', ')}}`;
}

/**
 * One core-optional top-level block.
 *
 * A mapping is merged key by key, so a write that records `fixes_applied` does
 * not drop a `reverify_count` the block already carried — the same rule the
 * per-workflow context block follows, and the reason the verifier can read one
 * key back after another node wrote the other. A sequence — `related_tasks` is
 * the only one the contract shapes that way — has no key to merge on, so it
 * replaces the block whole; a caller that means to append sends the whole list.
 *
 * Every child is emitted through `block`, which is the same emitter the context
 * keys and the summary maps use: canonical two-space steps, one line per
 * scalar, no block scalars, and the key guard on every level of the recursion.
 * Nothing here is consulted by the shared reader, which looks only
 * at `task:`, `workflow:`, `workflow.nodes` and `orchestrator.gate_pending` —
 * but the reader still has to *parse past* these lines, so they are emitted at
 * column 0 with their children at column 2 like every other block, and the
 * pre-publish self-check runs the candidate through it either way.
 */
function applyTopLevel(doc, key, value, changed) {
  if (Array.isArray(value)) {
    doc.set([key], block(key, value, 0));
    changed.push(key);
    return;
  }
  if (!isPlainObject(value)) {
    throw new Refusal('state-patch-invalid',
      `the ${key} patch must be an object or an array`);
  }
  if (key === 'verification_context') assertSuiteRun(value);
  const entries = Object.entries(value);
  if (!entries.length) {
    doc.set([key], block(key, value, 0));
    changed.push(key);
    return;
  }
  for (const [name, item] of entries) {
    doc.set([key, name], block(name, item, 2));
    changed.push(`${key}.${name}`);
  }
}

/**
 * A `verification_context` patch with the `attempt` the writer records for it.
 * The block's `node` and `attempt` say which attempt of which node ran the
 * cycle, and a gate trusts the cycle's `suite_run` only for the node's own
 * attempt. Whoever runs the loop knows the node but would have to carry the
 * count, so the count is the writer's: a write that names the block's `node`,
 * or sends an `attempt`, records the attempt that node is on now — the sent
 * `node`, else the one the block holds — as its entry reads (`attemptOf`). A
 * sent value that differs is replaced, with a note. A block that names no
 * node of the run is written as sent.
 */
function withAttempt(doc, value, notes) {
  if (!isPlainObject(value) || !(Object.hasOwn(value, 'node') || Object.hasOwn(value, 'attempt'))) return value;
  const typed = typedOf(doc);
  const held = isPlainObject(typed.verification_context) ? typed.verification_context.node : undefined;
  const node = Object.hasOwn(value, 'node') ? value.node : held;
  const nodes = isPlainObject(typed.workflow) && isPlainObject(typed.workflow.nodes) ? typed.workflow.nodes : {};
  if (typeof node !== 'string' || !Object.hasOwn(nodes, node) || !isPlainObject(nodes[node])) return value;
  const attempt = attemptOf(nodes[node]);
  const sent = Object.hasOwn(value, 'attempt') ? value.attempt : null;
  if (sent !== null && sent !== undefined && Number(sent) !== attempt) {
    notes.push(`recorded verification_context.attempt as ${attempt}, the attempt node ${node} is on, not the ${oneLine(String(sent))} sent: the writer records it`);
  }
  return { ...value, attempt };
}

/** `verification_context.suite_run`'s values, declared in `interface-shapes.mjs`; absent or null reads as not recorded. */
export { SUITE_RUNS };

/**
 * `verification_context.suite_run`, whether the cycle's full test suite ran:
 * a reader takes `passed` alone as a suite that ran and passed, so a value it
 * does not know would be read as an unknown run at best and a pass at worst —
 * refused, naming the values. Null clears it to not recorded. Beside it
 * `suite_rule`, the project's rule a `scoped_by_rule` run followed: null, or
 * its `file` and `rule`, each a non-empty string, since the gate names the
 * file; and `suite_search`, why a `no_test_command` run had nothing to run:
 * null, or its `reason` and `looked_in`, which the gate shows.
 */
function assertSuiteRun(value) {
  if (Object.hasOwn(value, 'suite_run') && value.suite_run !== null && !SUITE_RUNS.includes(value.suite_run)) {
    throw new Refusal('state-patch-invalid',
      `verification_context.suite_run is ${JSON.stringify(value.suite_run)}, which is not one of ${SUITE_RUNS.join(', ')} or null. `
      + 'Nothing was written. Correct that value and send the write again');
  }
  for (const [key, shape] of [['suite_rule', SUITE_RULE], ['suite_search', SUITE_SEARCH]]) {
    if (!Object.hasOwn(value, key) || value[key] === null || holdsTexts(value[key], shape)) continue;
    throw new Refusal('state-patch-invalid',
      `verification_context.${key} is ${oneLine(JSON.stringify(value[key]))}, which is not null or {${keysOf(shape).join(', ')}}, each a non-empty string. `
      + 'Nothing was written. Correct that value and send the write again');
  }
}

/** Whether `value` is a `suite_rule`: exactly its declared keys, each a non-empty string. */
export function isSuiteRule(value) {
  return holdsTexts(value, SUITE_RULE);
}

/** Whether `value` is a `suite_search`: exactly its declared keys, each a non-empty string. */
export function isSuiteSearch(value) {
  return holdsTexts(value, SUITE_SEARCH);
}

/**
 * Whether a `tests` block says its command was the test runner's own choice,
 * in a project that names none (`command_by_runner`): only beside a command,
 * and never on `not_run`, where that command ran no test.
 */
export function isRunnersCommand({ command_by_runner: value, command, status }) {
  return value === true && status !== 'not_run' && typeof command === 'string' && command.trim() !== '';
}

/** Whether `value` holds exactly the keys of `shape`, each a non-empty string. */
function holdsTexts(value, shape) {
  if (!isPlainObject(value)) return false;
  const keys = keysOf(shape);
  return Object.keys(value).every(key => keys.includes(key))
    && keys.every(key => typeof value[key] === 'string' && value[key].trim() !== '');
}

// ---------------------------------------------------------------------------
// the standards a step applied
// ---------------------------------------------------------------------------

/** The key a step names the file of its applied standards under. */
const STANDARDS_FROM = 'standards_from';

/** Where each key only the writer records comes from, for the note on one a patch sent. */
const STANDARDS_SOURCE = {
  standards_applied: `the file ${STANDARDS_FROM} names`,
  standards_kept: `the file ${STANDARDS_FROM} names`,
  task_groups: 'each group return',
  check_notes: 'what the check of the step left behind',
  second_check: "the code risk reviewer's findings file, through findings-merge",
  requirement_results: "the spec conformance reviewer's findings file, through findings-merge, and from a later step's requirements_checked",
};

/**
 * The patch's summaries as the writer takes them on standards. A key only the
 * writer records (`SUMMARY_STANDARDS_WRITER_KEYS`) is dropped with a note,
 * whichever step sent it: a list copied by hand is what the record is not. A
 * summary that sends `standards_from` gets, in the same write, the list the
 * writer reads from that file (`stepStandards`).
 */
function withStandards(summaries, runDir, notes, writeWarnings) {
  if (!isPlainObject(summaries)) return summaries;
  return Object.fromEntries(Object.entries(summaries).map(([node, value]) => {
    if (!isPlainObject(value)) return [node, value];
    const entry = { ...value };
    for (const own of [...SUMMARY_STANDARDS_WRITER_KEYS, ...SUMMARY_VERIFICATION_WRITER_KEYS]) {
      if (!Object.hasOwn(entry, own)) continue;
      delete entry[own];
      notes.push(`ignored the supplied node_summaries.${node}.${own}; the writer records it from ${STANDARDS_SOURCE[own]}, so no patch sets it`);
    }
    if (Object.hasOwn(entry, STANDARDS_FROM)) Object.assign(entry, stepStandards(node, entry[STANDARDS_FROM], runDir, writeWarnings));
    return [node, entry];
  }));
}

/**
 * `standards_applied` for a step, read from the table of the file its summary
 * names: a file of the run, from the task directory, with forward slashes. A
 * file that cannot be read, or holds no table, records null — not recorded —
 * with its warning; `standards_from: null` clears the record. `standards_kept`
 * is set only when the table held more rows than are read, and null, which the
 * merge drops, otherwise.
 */
function stepStandards(node, from, runDir, writeWarnings) {
  if (from === null) return { standards_applied: null, standards_kept: null };
  const parts = runDir === null ? null : pathFromRoot(from);
  let report = null;
  if (parts !== null) {
    try {
      report = fs.readFileSync(path.join(runDir, ...parts), 'utf8');
    } catch {
      report = null;
    }
  }
  const read = readApplied({
    report,
    root: runDir === null ? null : projectRootOf(runDir),
    name: typeof from === 'string' ? from : JSON.stringify(from),
    subject: `Step ${node}`,
  });
  for (const note of read.notes) writeWarnings.push(`${note.code}: ${note.message}`);
  return { standards_applied: read.applied, standards_kept: read.truncated ? read.applied.length : null };
}

// ---------------------------------------------------------------------------
// the requirement results of a verification
// ---------------------------------------------------------------------------

/**
 * Holds one cycle's requirement results to their shape, or refuses naming the
 * first entry that breaks it: a list of entries, each with a non-empty `id`
 * unique in the list and a non-empty `text`, `group` a non-empty string when
 * present, `result` one of `REQUIREMENT_RESULTS`, no `finding` on a met entry,
 * and on an open one a `finding` that is one of `findingIds`, the run's issue
 * numbers — required whenever `hadFindings`, the reviewer reported any. An
 * open entry may go without one only when the reviewer reported nothing to
 * name. `subject` names the list for the message; `label` spells an entry's
 * finding as its source wrote it.
 */
export function assertRequirementResults(list, { findingIds = [], hadFindings = false, subject = 'requirement_results', label = item => item.finding } = {}) {
  const refuse = message => {
    throw new Refusal('state-patch-invalid', `${subject} ${message}. Nothing was written. Correct the list and send it again`);
  };
  if (!Array.isArray(list)) refuse(`is ${oneLine(JSON.stringify(list ?? null))}, which is not a list`);
  const known = new Set(findingIds);
  const seen = new Set();
  // `step` is the writer's, from a later step's own check; no reviewer names one.
  const allowed = keysOf(REQUIREMENT_RESULT).filter(key => key !== 'step');
  list.forEach((item, index) => {
    const at = `[${index}]`;
    if (!isPlainObject(item)) refuse(`${at} is not an object`);
    const extra = Object.keys(item).filter(key => !allowed.includes(key));
    if (extra.length) refuse(`${at} carries ${extra.join(', ')}, which is not one of ${allowed.join(', ')}`);
    if (typeof item.id !== 'string' || item.id.trim() === '') refuse(`${at} has no id`);
    if (seen.has(item.id)) refuse(`${at} repeats the id ${JSON.stringify(item.id)}`);
    seen.add(item.id);
    const named = `${at} (${item.id})`;
    if (typeof item.text !== 'string' || item.text.trim() === '') refuse(`${named} has no text`);
    if (Object.hasOwn(item, 'group') && (typeof item.group !== 'string' || item.group.trim() === '')) refuse(`${named} has a group that is not a non-empty string`);
    if (!REQUIREMENT_RESULTS.includes(item.result)) refuse(`${named} has the result ${JSON.stringify(item.result ?? null)}, which is not one of ${REQUIREMENT_RESULTS.join(', ')}`);
    const hasFinding = Object.hasOwn(item, 'finding') && item.finding !== null && item.finding !== undefined;
    if (item.result === 'met' && hasFinding) refuse(`${named} is met and names the finding ${JSON.stringify(label(item))}; a met requirement names none`);
    if (item.result === 'open' && !hasFinding && hadFindings) refuse(`${named} is open and names no finding; an open requirement names the finding that leaves it open`);
    if (hasFinding && !known.has(item.finding)) refuse(`${named} names the finding ${JSON.stringify(label(item))}, which is no issue of the run`);
  });
}

/**
 * The summary patch a cycle's requirement results make, or null: the list
 * whole, as `requirement_results` on the step that runs the verification.
 * `requirementResults` is `{list, findingIds, hadFindings}`, held to its shape
 * (`assertRequirementResults`) before anything is recorded. Each entry is
 * written in the shape's key order, `group` and `finding` only when present.
 * An entry the held list says a later step left open stays open by that step:
 * only its own next check says the requirement is met, never a review that
 * reads the code. A run with no such step records nothing, with a warning.
 */
function requirementResultsOf(doc, requirementResults, runDir, writeWarnings) {
  const { list, findingIds = [], hadFindings = false } = requirementResults;
  assertRequirementResults(list, { findingIds, hadFindings });
  const typed = typedOf(doc);
  const node = dashboard.verifierNodeOf(definitionOf(typed, runDir));
  if (node === null) {
    writeWarnings.push('requirement-results-unrecorded: the run names no step that runs the verification, so its requirement results are not recorded');
    return null;
  }
  const openBy = new Map((requirementResultsIn(typed, node) ?? []).filter(item => typeof item.step === 'string').map(item => [item.id, item.step]));
  const entries = list.map(item => resultEntry(openBy.has(item.id) ? { ...item, result: 'open', step: openBy.get(item.id) } : item));
  return { [node]: { requirement_results: entries } };
}

/** One requirement result in the shape's key order, its optional keys only when they hold something. */
function resultEntry(item) {
  return Object.fromEntries(keysOf(REQUIREMENT_RESULT)
    .filter(key => Object.hasOwn(item, key) && item[key] !== null && item[key] !== undefined)
    .map(key => [key, item[key]]));
}

/** The `requirement_results` a state holds on `node`'s summary, or null. */
function requirementResultsIn(typed, node) {
  const summaries = isPlainObject(typed.node_summaries) ? typed.node_summaries : {};
  const held = Object.hasOwn(summaries, node) && isPlainObject(summaries[node]) ? summaries[node].requirement_results : null;
  return Array.isArray(held) ? held.filter(isPlainObject) : null;
}

/** The key a step after the verification sends the requirements it checked under. */
const REQUIREMENTS_CHECKED = keysOf(SUMMARY_CHECK_KEYS)[0];

/**
 * The requirement checks a patch's summaries send, as `[{node, checks}]`, each
 * held to its shape before anything is applied: a list of `{id, result}`, the
 * result one of `REQUIREMENT_RESULTS`, no id twice, every id one the recorded
 * `requirement_results` hold. Null withdraws a step's list and updates nothing.
 * A gate checks nothing and the verification step's results come from its
 * reviews, so either is refused. With no recorded results the step keeps its
 * own list, and a warning says nothing was brought up to date.
 */
function requirementChecksOf(doc, summaries, runDir, writeWarnings) {
  if (!isPlainObject(summaries)) return [];
  const sent = Object.entries(summaries).filter(([, value]) => isPlainObject(value) && Object.hasOwn(value, REQUIREMENTS_CHECKED) && value[REQUIREMENTS_CHECKED] !== null);
  if (sent.length === 0) return [];
  const typed = typedOf(doc);
  const recorded = recordedNodes(doc);
  const verifier = dashboard.verifierNodeOf(definitionOf(typed, runDir));
  const held = verifier === null ? null : requirementResultsIn(typed, verifier);
  const found = [];
  for (const [node, value] of sent) {
    const refuse = why => {
      throw new Refusal('state-summary-item-invalid', `node_summaries.${node}.${REQUIREMENTS_CHECKED}${why}. Nothing was written. `
        + 'Correct that value and send the write again; every other field may stay as it was');
    };
    if (isGateSummary(recorded, node)) refuse(` is sent on a checkpoint, which checks no requirement: send it on the step that ran the check`);
    if (node === verifier) refuse(' is sent on the verification step, whose results come from its reviews through findings-merge: leave it out');
    const checks = value[REQUIREMENTS_CHECKED];
    if (!Array.isArray(checks)) refuse(` is ${oneLine(JSON.stringify(checks))}, which is not a list of {id, result}`);
    const seen = new Set();
    checks.forEach((check, index) => {
      const allowed = keysOf(REQUIREMENT_CHECK);
      if (!isPlainObject(check) || Object.keys(check).some(key => !allowed.includes(key)) || typeof check.id !== 'string' || check.id.trim() === ''
        || !REQUIREMENT_RESULTS.includes(check.result)) {
        refuse(`[${index}] is ${oneLine(JSON.stringify(check))}, which is not {id, result} with the specification's id as text and a result of ${REQUIREMENT_RESULTS.join(' or ')}`);
      }
      if (seen.has(check.id)) refuse(`[${index}] repeats the id ${JSON.stringify(check.id)}`);
      seen.add(check.id);
      if (held !== null && !held.some(item => item.id === check.id)) {
        refuse(`[${index}] names the requirement ${JSON.stringify(check.id)}, which the verification did not record; it recorded ${held.map(item => item.id).join(', ')}`);
      }
    });
    if (held === null) {
      writeWarnings.push(`requirement-results-absent:${node} — the run has no recorded requirement results, so what ${node} checked stays on its own summary and brings nothing up to date`);
    } else found.push({ node, checks });
  }
  return found;
}

/**
 * The verification step's `requirement_results` brought up to date from what
 * later steps checked, so a reader of that one list never sees `met` for a
 * requirement a later step found unmet. A requirement a step found open turns
 * open and names it as `step`, beside the `finding` it may already have. One
 * it found met loses that step's own `step`, and is met unless a finding or
 * another step still leaves it open: the entry names one step, so the others
 * are read from their own lists. One the step does not name is untouched.
 */
function applyRequirementChecks(doc, checked, runDir, changed) {
  const typed = typedOf(doc);
  const node = dashboard.verifierNodeOf(definitionOf(typed, runDir));
  let results = requirementResultsIn(typed, node);
  const before = results;
  const otherOpen = (id, step) => Object.keys(typed.node_summaries).find(each => each !== step
    && Array.isArray(typed.node_summaries[each]?.[REQUIREMENTS_CHECKED])
    && typed.node_summaries[each][REQUIREMENTS_CHECKED].some(check => check?.id === id && check.result === 'open'));
  for (const { node: step, checks } of checked) {
    const resultOf = new Map(checks.map(check => [check.id, check.result]));
    results = results.map(item => {
      const result = resultOf.get(item.id);
      if (result === 'open') return resultEntry({ ...item, result, step });
      if (result !== 'met' || item.step !== step) return item;
      const { step: _step, ...rest } = item;
      const other = otherOpen(item.id, step);
      if (other !== undefined) return resultEntry({ ...rest, step: other });
      return Object.hasOwn(rest, 'finding') ? rest : { ...rest, result };
    });
  }
  if (sameValue(results, before)) return;
  doc.set(['node_summaries', node], block(node, { ...typed.node_summaries[node], requirement_results: results }, 2));
  if (!changed.includes(`node_summaries.${node}`)) changed.push(`node_summaries.${node}`);
}

/**
 * The summary patch a group return makes, or null when it changes nothing:
 * `task_groups` on the step that runs the plan, one item per group of
 * `taskGroups.kept` — the plan's done groups, in the plan's order — taken
 * from `taskGroups.returned` when the group has just returned and from the
 * list the step holds otherwise. So a group that returns again replaces its
 * item, and one the plan no longer marks done leaves the list.
 *
 * The same patch lists the done groups' reports in the step's `artifacts`
 * (`groupReports`). The step declares only its work log, so the reports were
 * listed only when the session happened to name them in its summary; this is
 * the write that records a group done, on every host and in every run that
 * uses the executor, so the documents list follows the record rather than
 * the session.
 *
 * The step is found as the dashboard's progress finds it (`progressOf`). A run
 * with no such step records nothing, and says so when a group returned.
 */
function taskGroupsOf(doc, taskGroups, runDir, writeWarnings) {
  const typed = typedOf(doc);
  const node = dashboard.executorNodeOf(definitionOf(typed, runDir)) ?? fallbackExecutor(typed);
  if (node === null) {
    if (taskGroups.returned.length) writeWarnings.push(`standards-unrecorded: ${STANDARD_NOTES['standards-unrecorded']}`);
    return null;
  }
  const summary = isPlainObject(typed.node_summaries) && Object.hasOwn(typed.node_summaries, node) ? typed.node_summaries[node] : null;
  const held = isPlainObject(summary) && Array.isArray(summary.task_groups) ? summary.task_groups.filter(isPlainObject).map(heldGroup) : [];
  const keyed = list => new Map(list.map(item => [groupKey(String(item.group)), item]));
  const returned = keyed(taskGroups.returned);
  const before = keyed(held);
  const next = taskGroups.kept
    .map(group => groupKey(String(group)))
    .map(key => returned.get(key) ?? before.get(key))
    .filter(item => item !== undefined);
  const patch = {};
  if (JSON.stringify(next) !== JSON.stringify(held)) patch.task_groups = next;
  const reports = groupReports(typed, summary, next, taskGroups.reports, runDir);
  if (reports !== null) patch.artifacts = reports;
  return Object.keys(patch).length ? { [node]: patch } : null;
}

/**
 * The `artifacts` a group return sends for the step that runs the plan, or
 * null when it needs to send none: the report of each done group in `groups`
 * that is on disk in `folder` and that the step's summary does not list yet,
 * as `{path, label, html: null}` in the plan's order.
 *
 * Only what is missing is sent, and the summary's list merges by path, so an
 * entry the session wrote for a report keeps its own form and no report is
 * listed twice. A listed report whose file is gone makes the write send its
 * list even when nothing is missing, so the merge drops that entry. A report
 * a group never wrote is not listed: the folder holds no file for it.
 */
function groupReports(typed, summary, groups, folder, runDir) {
  if (typeof folder !== 'string' || folder === '') return null;
  const where = whereOf({ state: typed, runDir, root: projectRootOf(runDir) });
  const listed = isPlainObject(summary) && Array.isArray(summary.artifacts) ? placedArtifacts(summary.artifacts, where) : [];
  const named = new Set(listed.map(item => (typeof item === 'string' ? item : isPlainObject(item) ? item.path : undefined)));
  const spelled = file => path.relative(runDir, file).split(path.sep).join('/');
  const missing = [];
  for (const item of groups) {
    const file = path.join(folder, `group-${groupSlug(String(item.group))}.md`);
    if (!isFile(file) || named.has(spelled(file))) continue;
    missing.push({ path: spelled(file), label: `Group ${item.group} report`, html: null });
  }
  const within = `${spelled(folder)}/`;
  const gone = [...named].some(at => typeof at === 'string' && at.startsWith(within) && !isFile(path.join(runDir, at)));
  return missing.length || gone ? missing : null;
}

/** A held `task_groups` item in the types it was written in, whatever the reader handed back. */
function heldGroup(item) {
  const applied = Array.isArray(item.standards_applied)
    ? item.standards_applied.filter(isPlainObject).map(each => ({ file: String(each.file), rule: each.rule === null || each.rule === undefined ? null : String(each.rule) }))
    : null;
  const group = { group: groupValue(groupKey(String(item.group))), wave: Number(item.wave), standards_applied: applied };
  if (item.standards_kept !== undefined && item.standards_kept !== null) group.standards_kept = Number(item.standards_kept);
  return group;
}

/**
 * `orchestrator.completed_phases` and `orchestrator.failed_phases`, written as
 * empty lists by the write that installs the `workflow:` block.
 *
 * The state contract requires both on every run, and the freeze patch the
 * prose describes never carried them, so every engine-frozen run was invalid
 * from its first write. The writer carries the rule rather than the prose
 * because the contract requires it, and three attended runs showed prose does
 * not carry such a rule. A value the file already holds, or
 * one the patch supplies, is left alone: a later write of either is still the
 * whole-list replacement `applyScalars` makes it.
 *
 * `task_ids` is seeded beside them as an empty map. The engine path creates no
 * task items — the state file and the dashboard are the run's tracker — and
 * the empty map is how the contract records that. It is a merged map, so a
 * later write of an entry lands inside it.
 *
 * `started_phase` is seeded as null for the same reason as the lists: the
 * contract requires the key on every run, a reader that finds it missing
 * cannot tell a run that has not started a phase from a state written by hand,
 * and nothing in the freeze patch carries it. A child run's freeze is a freeze
 * like any other, so it is seeded the same way. The first write that names a
 * phase replaces the null, as any scalar write does.
 */
function seedSequences(doc, orchestrator, changed) {
  const seeds = [['completed_phases', '[]'], ['failed_phases', '[]'], ['task_ids', '{}'], ['started_phase', 'null']];
  for (const [key, empty] of seeds) {
    if (isPlainObject(orchestrator) && Object.hasOwn(orchestrator, key)) continue;
    if (doc.locate(['orchestrator', key])) continue;
    doc.set(['orchestrator', key], [`  ${key}: ${empty}`]);
    changed.push(`orchestrator.${key}`);
  }
}

/** The `orchestrator` keys the writer derives from the node statuses. */
const PHASE_FIELDS = ['completed_phases', 'failed_phases', 'started_phase'];

function phasesNote(keys) {
  return `ignored the supplied ${keys.map(key => `orchestrator.${key}`).join(', ')}; the writer derives them from workflow.nodes on every write`;
}

/**
 * `orchestrator.completed_phases`, `failed_phases` and `started_phase`, derived
 * from `workflow.nodes` by every write of a frozen run.
 *
 * The freeze seeds them (`seedSequences`) and nothing after it wrote them: the
 * prose left them to the orchestrating model, and runs showed it keeps them
 * one run and not the next. The node statuses are already the record, so the
 * writer reads the fields off them rather than trusting a second copy.
 *
 * A phase is a frozen node other than a gate — a checkpoint is not a phase, the
 * rule the display files count by — and the reserved closing checkpoint is no
 * frozen node. Both lists keep frozen order. `started_phase` is the first phase
 * under way; with none under way, the one started last by its `started` stamp,
 * or its `completed` one when it was recorded ended without a start (frozen
 * order breaks a tie); null before any has started. A key whose value
 * is already right is not rewritten, so a write that moves no node leaves them.
 */
function derivePhases(doc, changed) {
  if (!doc.has('workflow')) return;
  const typed = typedOf(doc);
  const nodes = isPlainObject(typed.workflow?.nodes) ? typed.workflow.nodes : {};
  const phases = Object.keys(nodes).filter(id => id !== HELD_APPROVAL && isPlainObject(nodes[id]) && nodes[id].kind !== 'gate');
  const status = id => (typeof nodes[id].status === 'string' ? nodes[id].status : 'pending');
  let started = phases.find(id => ONGOING.has(status(id))) ?? null;
  if (started === null) {
    // A step recorded ended without a start carries only its `completed` stamp.
    const stampOf = id => [nodes[id].started, nodes[id].completed].find(value => typeof value === 'string') ?? '';
    for (const id of phases) {
      if (status(id) === 'pending' || status(id) === 'skipped') continue;
      if (started === null || stampOf(id) >= stampOf(started)) started = id;
    }
  }
  const derived = {
    completed_phases: phases.filter(id => status(id) === 'completed'),
    failed_phases: phases.filter(id => status(id) === 'failed'),
    started_phase: started,
  };
  const recorded = isPlainObject(typed.orchestrator) ? typed.orchestrator : {};
  for (const key of PHASE_FIELDS) {
    if (Object.hasOwn(recorded, key) && JSON.stringify(recorded[key]) === JSON.stringify(derived[key])) continue;
    doc.set(['orchestrator', key], [`  ${key}: ${flow(derived[key], `orchestrator.${key}`)}`]);
    if (!changed.includes(`orchestrator.${key}`)) changed.push(`orchestrator.${key}`);
  }
}

/**
 * `orchestrator.created`, stamped from this write's clock by the write that
 * installs the `workflow:` block.
 *
 * The state contract requires it on every run, and a driver drives only a run
 * that carries it: one without it is listed as found on disk and never picked
 * up. The freeze patch was trusted to carry it, and a child run's freeze — sent
 * by a session that has no clock to read — landed without it, so the parent
 * waited on a child nothing would ever run. The writer has the clock, so the
 * writer carries the rule, for a child's freeze as for any other. A value the
 * patch supplies, or one the file already holds, is kept; the stamp is the
 * write's own `now`, so a fresh run's `created` and first `updated` agree.
 */
function seedCreated(doc, orchestrator, now, changed) {
  if (isPlainObject(orchestrator) && Object.hasOwn(orchestrator, 'created')) return;
  if (doc.locate(['orchestrator', 'created'])) return;
  doc.set(['orchestrator', 'created'], [`  created: ${flow(now, 'orchestrator.created')}`]);
  changed.push('orchestrator.created');
}

/**
 * `orchestrator.policy_hash`, the hash of the autonomy policy the freeze
 * applied: the file at the engine's policy location when it loads, else the
 * built-in default's.
 *
 * Only the freeze writes it — the write that installs `workflow:` into a file
 * with none — so a run keeps the hash of the policy it started under and no
 * later write adds, changes or removes it. A run frozen before the key existed
 * stays without one. A patch value is never taken (`apply` drops it), and a
 * refused policy file is a warning on this write, never a refusal: the run
 * proceeds under the default and records the default's hash.
 */
function seedPolicyHash(doc, workflow, loaded, changed, writeWarnings) {
  const { policy, hash, warnings } = loaded;
  writeWarnings.push(...warnings);
  doc.set(['orchestrator', 'policy_hash'], [`  policy_hash: ${flow(hash, 'orchestrator.policy_hash')}`]);
  changed.push('orchestrator.policy_hash');
  // Present only as `true`, so the built-in default — which classes nothing —
  // freezes exactly the keys it always did.
  if (classesQuestions(policy, isPlainObject(workflow) ? workflow.name : undefined)) {
    doc.set(['orchestrator', 'classes_questions'], ['  classes_questions: true']);
    changed.push('orchestrator.classes_questions');
  }
}

/**
 * `task.base_commit`, where the run started: `{sha, dirty}` — HEAD at the
 * freeze, and the paths already modified, staged or untracked then, the
 * project's `.maister/` left out (`git-tree.mjs`). `review-brief` measures
 * every verification cycle from it, and marks a changed path that was dirty
 * before the run started.
 *
 * Only the freeze seeds it, and a patch value is never taken (`apply` drops
 * it). A project outside git records none and says nothing; a repository with
 * no commit yet records none and warns, and so does a status that could not
 * be read, with the base kept. A run frozen before the key existed stays
 * without one. A git that could not be read or started leaves
 * `task.base_unread`, `{at, why}`, and a later write fills the base in
 * (`fillBaseCommit`). A commit a driver hands over would be a third source
 * here, beside the freeze's own read and that fill. Whether it wrote.
 *
 * The one later change is `move-base`'s (`applyMoveBase`), which adds the key
 * `previous`; a run that never moves keeps exactly the two keys written here.
 */
function seedBaseCommit(doc, runDir, changed, writeWarnings, read, now) {
  // Read before the write took the run's lock (`aheadOfLock`).
  const base = read === undefined ? baseAtFreeze(projectRootOf(runDir)) : read;
  if (base === null) return false;
  if (base.warning) writeWarnings.push(base.warning);
  if (base.unread) {
    doc.set(['task', 'base_unread'], [`  base_unread: ${flow({ at: now, why: base.unread }, 'task.base_unread')}`]);
    changed.push('task.base_unread');
    return true;
  }
  if (!base.sha) return false;
  // A path no state line can carry — a newline in a file name — is left out
  // rather than refusing the freeze over a file the run may never touch.
  const dirty = base.dirty.filter(file => {
    try {
      flow(file, 'task.base_commit.dirty');
      return true;
    } catch {
      return false;
    }
  });
  if (dirty.length < base.dirty.length) {
    writeWarnings.push(`base-dirty-cut: ${base.dirty.length - dirty.length} dirty path(s) cannot be written to state and are left out`);
  }
  doc.set(['task', 'base_commit'], [`  base_commit: ${flow({ sha: base.sha, dirty }, 'task.base_commit')}`]);
  changed.push('task.base_commit');
  return true;
}

/**
 * The base a freeze could not read, filled in by the first write that finds it
 * for certain (`baseLater`): `{sha, dirty: [], filled: {at, from}}` in place of
 * `task.base_unread`. A base recorded meanwhile stays. Whether it wrote.
 */
function fillBaseCommit(doc, base, now, changed, notes) {
  const task = typedOf(doc).task;
  if (!isPlainObject(task?.base_unread) || isPlainObject(task.base_commit)) return false;
  doc.set(['task', 'base_unread'], []);
  doc.set(['task', 'base_commit'], [`  base_commit: ${flow({ sha: base.sha, dirty: base.dirty, filled: { at: now, from: base.from } }, 'task.base_commit')}`]);
  changed.push('task.base_commit');
  notes.push(`filled in the commit this run started from, which git could not read at the start; taken from ${base.from}`);
  return true;
}

/**
 * `writeState`'s `moveBase` option, checked for shape: null, or `{sha, dirty,
 * reason}` with a full commit id, a list of paths and a string or null. Its
 * only caller is the `move-base` verb, so a wrong shape is a fault in the
 * engine, thrown rather than refused.
 */
function checkMoveBase(moveBase) {
  if (moveBase === null || moveBase === undefined) return null;
  const sound = isPlainObject(moveBase)
    && typeof moveBase.sha === 'string' && /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(moveBase.sha)
    && Array.isArray(moveBase.dirty) && moveBase.dirty.every(file => typeof file === 'string')
    && (moveBase.reason === null || typeof moveBase.reason === 'string');
  if (!sound) throw new TypeError('writeState: moveBase must be {sha: <full commit id>, dirty: [paths], reason: string or null}');
  return moveBase;
}

/**
 * The base moved: `task.base_commit` replaced, whole and on its one line as
 * the freeze writes it, by `{sha, dirty, previous}`, built from the record
 * the document holds so the history is always the record replaced.
 *
 * - `sha`: the commit the base moves to.
 * - `dirty`: the paths dirty now that the record already marked dirty, so the
 *   run's own edits never count as dirty before the run.
 * - `previous`: the earlier entries, then the replaced base as `{sha, dirty,
 *   at, reason}` — oldest first, `at` this write's own stamp — with `filled`
 *   when that base was filled in after the freeze.
 *
 * A document with no recorded base is refused: there is nothing to move.
 */
function applyMoveBase(doc, moveBase, now, changed) {
  const task = typedOf(doc).task;
  const record = isPlainObject(task) && isPlainObject(task.base_commit) ? task.base_commit : null;
  if (record === null || typeof record.sha !== 'string' || record.sha === '') {
    throw new Refusal('move-base-no-base',
      'the run records no task.base_commit, so there is no base to move. Nothing was written. '
      + 'Give review-brief --base for this run instead');
  }
  // A reason that opens like a list or a map would be emitted as one and read
  // back as something else, so it is refused like any other unsafe value.
  if (moveBase.reason !== null && /^[[{]/.test(moveBase.reason)) {
    throw new Refusal('value-not-flow-safe',
      'task.base_commit.previous.reason opens with a bracket or a brace, which the one-line reader '
      + 'would take for a list or a map. Nothing was written. Give a reason that opens with a word');
  }
  const was = Array.isArray(record.dirty) ? record.dirty.filter(file => typeof file === 'string') : [];
  const kept = new Set(was);
  const dirty = [...new Set(moveBase.dirty)].filter(file => kept.has(file)).sort();
  const previous = [
    ...(Array.isArray(record.previous) ? record.previous : []),
    { sha: record.sha, dirty: was, at: now, reason: moveBase.reason, ...(isPlainObject(record.filled) ? { filled: record.filled } : {}) },
  ];
  doc.set(['task', 'base_commit'], [`  base_commit: ${flow({ sha: moveBase.sha, dirty, previous }, 'task.base_commit')}`]);
  changed.push('task.base_commit');
}

/**
 * `orchestrator.options.subagents`, the models and effort the run's subagents
 * are dispatched with, read at the freeze from the project's `config.yml`, the
 * overlays the run froze, its profile and the ladder the session was handed
 * (`subagents.mjs`). Written only when one of them carries a block the
 * judgement keeps, so a project with none, in a session handed nothing,
 * freezes exactly the keys it always did; a refused block writes nothing and
 * warns, and the shipped defaults apply — but a handed-in ladder is recorded
 * either way, applied or refused, so whoever handed it in can read which. A
 * run that cannot read its overlays reads the project's block alone.
 */
function seedSubagents(orchestrator, workflow, runDir, writeWarnings) {
  if (runDir === null || !isPlainObject(workflow)) return orchestrator;
  let sources = null;
  try {
    sources = sourcesOf(workflow, runDir);
  } catch {
    sources = null;
  }
  const overlays = (sources?.overlays ?? []).filter(overlay => overlay.doc !== null);
  const { block, warnings } = frozenSubagents({ project: projectRootOf(runDir), overlays, profile: sources?.profile ?? null });
  writeWarnings.push(...warnings);
  if (block === null || !Object.keys(block).length) return orchestrator;
  const base = isPlainObject(orchestrator) ? orchestrator : {};
  const options = isPlainObject(base.options) ? base.options : {};
  return { ...base, options: { ...options, subagents: block } };
}

/**
 * A patch's own `options.subagents`, dropped with a note on every write: the
 * freeze records the block from the files, and no write after it changes it.
 */
function dropSubagents(orchestrator, notes) {
  if (!isPlainObject(orchestrator) || !isPlainObject(orchestrator.options) || !Object.hasOwn(orchestrator.options, 'subagents')) return orchestrator;
  const { subagents: _sent, ...kept } = orchestrator.options;
  notes.push(SUBAGENTS_NOTE);
  const { options: _options, ...rest } = orchestrator;
  return Object.keys(kept).length ? { ...rest, options: kept } : rest;
}

/**
 * `orchestrator.options.project`, the project profile the reviewers key their
 * checks to, read at the freeze from the `project:` key of the project's
 * `config.yml` and judged (`project-profile.mjs`). Written only when a field
 * passes, so a project with no key freezes exactly the keys it always did; a
 * bad value warns and is left out. `review-brief` reads this copy, so a later
 * edit of the file reaches the next run, never this one.
 */
function seedProject(orchestrator, runDir, writeWarnings) {
  if (runDir === null) return orchestrator;
  const { profile, warnings } = projectProfile(projectRootOf(runDir));
  writeWarnings.push(...warnings);
  if (profile === null) return orchestrator;
  const base = isPlainObject(orchestrator) ? orchestrator : {};
  const options = isPlainObject(base.options) ? base.options : {};
  return { ...base, options: { ...options, project: profile } };
}

/**
 * A patch's own `options.project`, dropped with a note on every write: the
 * freeze records the profile from the file, and no write after it changes it.
 */
function dropProject(orchestrator, notes) {
  if (!isPlainObject(orchestrator) || !isPlainObject(orchestrator.options) || !Object.hasOwn(orchestrator.options, 'project')) return orchestrator;
  const { project: _sent, ...kept } = orchestrator.options;
  notes.push(PROJECT_NOTE);
  const { options: _options, ...rest } = orchestrator;
  return Object.keys(kept).length ? { ...rest, options: kept } : rest;
}

/**
 * `orchestrator.options.workflow_config`, the entry for this workflow in the
 * `workflows:` block of the project's `config.yml` — which steps' HTML pages a
 * run writes and which gates it continues without asking — judged against the
 * definition folded with the run's overlays and profile (`workflow-config.mjs`).
 * Written only when something survives the judgement, so a project with no
 * block freezes exactly the keys it always did; each entry dropped is one
 * warning. Readers take this copy, never the file, so an edit reaches the next
 * run and a resumed run keeps what it started with. `driver` is the run's
 * driver kind: under one that suspends, the definition's
 * `driven_auto_continue` joins the gates the run continues by itself.
 */
function seedWorkflowConfig(orchestrator, workflow, runDir, writeWarnings, driver = null) {
  if (runDir === null || !isPlainObject(workflow) || typeof workflow.name !== 'string') return orchestrator;
  let sources = null;
  try {
    sources = sourcesOf(workflow, runDir);
  } catch {
    sources = null;
  }
  if (sources === null || !isPlainObject(sources.definition?.doc)) return orchestrator;
  const { config, warnings } = frozenWorkflowConfig({
    project: projectRootOf(runDir),
    name: workflow.name,
    definition: sources.definition,
    overlays: sources.overlays.filter(overlay => overlay.doc !== null),
    profile: sources.profile ?? null,
    driver,
  });
  writeWarnings.push(...warnings);
  if (config === null) return orchestrator;
  const base = isPlainObject(orchestrator) ? orchestrator : {};
  const options = isPlainObject(base.options) ? base.options : {};
  return { ...base, options: { ...options, workflow_config: config } };
}

/**
 * The driver kind a freeze runs under: the patch's own, else the one an
 * earlier write recorded, else null (a terminal).
 */
function driverKindAt(doc, orchestrator) {
  if (isPlainObject(orchestrator) && isPlainObject(orchestrator.driver) && typeof orchestrator.driver.kind === 'string') return orchestrator.driver.kind;
  const recorded = typedOf(doc).orchestrator;
  return isPlainObject(recorded) && isPlainObject(recorded.driver) && typeof recorded.driver.kind === 'string' ? recorded.driver.kind : null;
}

/**
 * A patch's own `options.workflow_config`, dropped with a note on every write:
 * the freeze records it from the file, and no write after it changes it.
 */
function dropWorkflowConfig(orchestrator, notes) {
  if (!isPlainObject(orchestrator) || !isPlainObject(orchestrator.options) || !Object.hasOwn(orchestrator.options, 'workflow_config')) return orchestrator;
  const { workflow_config: _sent, ...kept } = orchestrator.options;
  notes.push(WORKFLOW_CONFIG_NOTE);
  const { options: _options, ...rest } = orchestrator;
  return Object.keys(kept).length ? { ...rest, options: kept } : rest;
}

/** The run's recorded `workflow_config`, or null: the copy every reader takes. */
export function workflowConfigOf(doc) {
  const value = doc?.orchestrator?.options?.workflow_config;
  return isPlainObject(value) ? value : null;
}

/**
 * `orchestrator.options.html_output` and `orchestrator.options.mockup_format`,
 * read at the freeze from the top-level keys of the project's `config.yml`,
 * each only when the freeze patch sends none: a value the patch sends stands as
 * sent, so a driver keeps control of both. With no file or no key the defaults
 * are written, `true` and `html`, so every run records both and no reader falls
 * back to the file. `html_output` is off only for a literal `false`. A
 * `mockup_format` other than `html` or `ascii` is recorded `html`, with one
 * `mockup-format-replaced:<value>` warning: a written scope is chosen per turn,
 * never in the file.
 */
function seedConfigOptions(orchestrator, runDir, writeWarnings) {
  if (runDir === null) return orchestrator;
  const base = isPlainObject(orchestrator) ? orchestrator : {};
  const options = isPlainObject(base.options) ? base.options : {};
  const seeded = {};
  if (!Object.hasOwn(options, 'html_output')) {
    seeded.html_output = configValue(runDir, 'html_output') !== false;
  }
  if (!Object.hasOwn(options, 'mockup_format')) {
    const format = configValue(runDir, 'mockup_format');
    seeded.mockup_format = MOCKUP_FORMATS.includes(format) ? format : 'html';
    if (format !== undefined && format !== null && !MOCKUP_FORMATS.includes(format)) {
      writeWarnings.push(`mockup-format-replaced:${oneLine(String(typeof format === 'object' ? JSON.stringify(format) : format))}`);
    }
  }
  if (!Object.keys(seeded).length) return orchestrator;
  return { ...base, options: { ...options, ...seeded } };
}

/** The two values `mockup_format` takes in the project's `config.yml`. */
const MOCKUP_FORMATS = ['html', 'ascii'];

/**
 * One top-level scalar key of the project's `config.yml`, or undefined when the
 * file or the key is absent or its line cannot be read. Only the key's own line
 * is cut out and read, so the rest of the file can never refuse it.
 */
function configValue(runDir, key) {
  const file = path.join(projectRootOf(runDir), '.maister', 'config.yml');
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
  const line = text.replace(/\r\n?/g, '\n').split('\n').find(candidate => candidate.startsWith(`${key}:`));
  if (line === undefined) return undefined;
  const parsed = parseDefinition(line, file);
  return isPlainObject(parsed.doc) ? parsed.doc[key] ?? undefined : undefined;
}

/**
 * `orchestrator.task_path`, the run's folder relative to the project root,
 * written by the freeze from where its state file is. A value the freeze patch
 * sends is dropped, with a note; a later write of the key is taken as sent.
 */
function seedTaskPath(orchestrator, runDir, notes) {
  if (runDir === null) return orchestrator;
  const base = isPlainObject(orchestrator) ? orchestrator : {};
  if (Object.hasOwn(base, 'task_path')) notes.push(TASK_PATH_NOTE);
  const own = path.relative(projectRootOf(runDir), runDir).split(path.sep).join('/');
  return { ...base, task_path: own };
}

const TASK_PATH_NOTE = 'ignored the supplied orchestrator.task_path; the freeze records it from the run\'s own folder, so no freeze patch sends it';

/**
 * `task.key`, the ticket the run was started from: the value of the input the
 * resolved graph marks as its tracker key (`tracker_key` in `resolve`'s
 * output), written at the freeze when that input carries a value and the patch
 * sent no key of its own. Returns whether it wrote one.
 */
function seedTaskKey(doc, graph, changed) {
  const name = isPlainObject(graph) && typeof graph.tracker_key === 'string' ? graph.tracker_key : null;
  if (name === null) return false;
  const state = typedOf(doc);
  if (isPlainObject(state.task) && Object.hasOwn(state.task, 'key')) return false;
  const inputs = isPlainObject(state.orchestrator?.options?.inputs) ? state.orchestrator.options.inputs : {};
  const value = inputs[name];
  if ((typeof value !== 'string' || value.trim() === '') && typeof value !== 'number') return false;
  doc.set(['task', 'key'], [`  key: ${flow(String(value).trim(), 'task.key', PERSON_TEXT)}`]);
  changed.push('task.key');
  return true;
}

/**
 * A top-level run — one whose freeze carries no parent link — is frozen only
 * in a run folder: `.maister/tasks/<type>/<name>/`,
 * `.maister/umbrella/runs/<id>/` or a chain's own run under it,
 * `.maister/umbrella/runs/<id>/runs/<child>/`, under the project root. Every
 * reader that lists runs looks there and nowhere else (`lib/run-dirs.mjs`'s `runPlace`), so a run frozen
 * at another depth is one nobody finds again, and the project root it would
 * read its configuration from is the wrong folder. Refused
 * `state-run-folder-misplaced`, nothing written, with the folder it belongs in.
 * A child run is held to its own rule instead (`assertSubrunPath`).
 */
function assertRunFolder(doc, patch, runDir) {
  if (runDir === null) return;
  const sent = isPlainObject(patch.orchestrator) && Object.hasOwn(patch.orchestrator, 'parent');
  if (sent || hasParentLink(doc.text())) return;
  const place = runPlace(runDir);
  if (place.legal) return;
  const root = place.shape === null ? null : place.root;
  const name = isPlainObject(patch.workflow) && typeof patch.workflow.name === 'string' && patch.workflow.name !== '' ? patch.workflow.name : null;
  // migration's runs live under `migrations/`, as `subrun-path` names them.
  const type = name === null ? '<type>' : name === 'migration' ? 'migrations' : name;
  const own = path.basename(runDir);
  // The dated folder is part of the path: the session names it, today's date
  // and a slug, and the freeze creates it. A folder already dated keeps its name.
  const dated = /^\d{4}-\d{2}-\d{2}-/.test(own);
  const folder = `.maister/tasks/${type}/${dated ? own : `${new Date().toISOString().slice(0, 10)}-<slug>`}/orchestrator-state.yml`;
  throw new Refusal('state-run-folder-misplaced',
    `this run's state file is in ${runDir}, which is not a run folder: a top-level run lives at .maister/tasks/<type>/<YYYY-MM-DD-slug>/ `
    + 'or .maister/umbrella/runs/<id>/ (a chain\'s own run in its runs/<child>/) under the project root. Nothing was written. '
    + `Freeze it with --state=${shellPath(root === null ? folder : path.join(root, ...folder.split('/')))}${root === null ? ' under the project root' : ''}`
    + `${dated ? '' : ', <slug> 3 to 5 key words of the description in kebab case'}; the freeze creates the folder`);
}

/**
 * A top-level task run is frozen only in a folder whose name opens with its
 * date, `.maister/tasks/<type>/<YYYY-MM-DD-slug>/`: a driver, and every reader
 * that finds a task run by its folder's name, looks for that shape, so a run
 * frozen under another name is one they never find. Refused
 * `state-run-folder-undated`, nothing written, naming the dated folder to use:
 * today's UTC date, as `subrun-path`'s `childName` takes it, before the name
 * given. Judged at the freeze only, so a resume, a later write of a run
 * already frozen, a child run (`assertSubrunPath`) and an umbrella run's
 * folders are never held to it.
 */
function assertRunFolderDated(doc, patch, runDir) {
  if (runDir === null) return;
  const sent = isPlainObject(patch.orchestrator) && Object.hasOwn(patch.orchestrator, 'parent');
  if (sent || hasParentLink(doc.text()) || runPlace(runDir).shape !== 'task') return;
  const resolved = path.resolve(runDir);
  const own = path.basename(resolved);
  if (/^\d{4}-\d{2}-\d{2}-/.test(own)) return;
  const type = path.basename(path.dirname(resolved));
  const today = new Date().toISOString().slice(0, 10);
  throw new Refusal('state-run-folder-undated',
    `${own} does not open with YYYY-MM-DD-: a task run's folder is .maister/tasks/<type>/<YYYY-MM-DD-slug>/, `
    + 'and a run under any other name is one a driver never finds. Nothing was written. '
    + `Freeze it in .maister/tasks/${type}/${today}-${own}/; the freeze creates the folder`);
}

/**
 * `orchestrator.options.delegation`, `{mode, depth, source}`: whether the run's
 * subagents can dispatch subagents of their own, recorded at the freeze for a
 * step that would hand its loop to one (`mode: nested`) or keep it in the
 * main session (`mode: inline`). `depth` is how many levels of subagents the
 * host allows below the main session, and `source` where that came from:
 *
 *   claude    `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` when it is a whole
 *             number, else the host's own 3
 *   copilot   the host's own 4; the variable is Claude Code's and is not read
 *   codex     the host's own 2; the variable is not read either
 *   agy       the Antigravity CLI's own 2; the variable is not read either
 *   opencode  the host's own 1: opencode lets a subagent start no subagent
 *             of its own by default
 *
 * The host is the `--host` the freeze names, the one `dispatch-model` takes,
 * else the host this build ships for (its stamp, `SHIPPED_HOST`); a sub-run's
 * freeze names its parent's. `mode` is `nested` at a depth
 * of two or more — a subagent and the subagents it dispatches — and `inline`
 * below it, except on Copilot, which is always `inline` with the reason
 * `COPILOT_REASON`: there every subagent level runs under a session of its
 * own, which a binding to the driver's session does not cover, so the runners
 * keep their loops in the main session. A cockpit or dispatch driver, which the freeze patch carries,
 * follows the same rule, its `source` naming the SDK release nesting was
 * checked under (`SDK_CHECKED`), or on Codex the Codex release (`CODEX_CHECKED`), or on the Antigravity CLI its release (`AGY_CHECKED`); the cockpit strips the depth variable from a
 * session's environment, so its depth is the host's own. A freeze naming no
 * host records the host this build ships for (`SHIPPED_HOST`), which the
 * Copilot build switches to `copilot`.
 * An opencode run is `inline` at its depth of 1, with the reason
 * `OPENCODE_REASON`; a driven one names the opencode release its nesting was
 * checked under (`OPENCODE_CHECKED`).
 * No write after the freeze widens it (`narrowDelegation`).
 */
function seedDelegation(orchestrator, host) {
  const kind = isPlainObject(orchestrator) && isPlainObject(orchestrator.driver) ? orchestrator.driver.kind : undefined;
  const driven = DRIVEN_VIA.has(kind);
  const on = host ?? SHIPPED_HOST;
  const { depth, source } = hostDepth(on);
  const nests = depth >= NESTED_DEPTH && on !== 'copilot';
  const checked = on === 'codex' ? CODEX_CHECKED : on === 'agy' ? AGY_CHECKED : on === 'opencode' ? OPENCODE_CHECKED : SDK_CHECKED;
  const delegation = { mode: nests ? 'nested' : 'inline', depth, source: driven ? `${kind} driver: ${checked} (${source})` : source };
  if (on === 'copilot') delegation.reason = COPILOT_REASON;
  if (on === 'opencode') delegation.reason = OPENCODE_REASON;
  const base = isPlainObject(orchestrator) ? orchestrator : {};
  const options = isPlainObject(base.options) ? base.options : {};
  return { ...base, options: { ...options, delegation } };
}

/** The levels of subagents a host allows below the main session, and where the number came from. */
function hostDepth(host) {
  if (host === 'copilot') return { depth: COPILOT_DEPTH, source: 'copilot default' };
  if (host === 'codex') return { depth: CODEX_DEPTH, source: 'codex default' };
  if (host === 'agy') return { depth: AGY_DEPTH, source: 'agy default' };
  if (host === 'opencode') return { depth: OPENCODE_DEPTH, source: 'opencode default' };
  const raw = process.env[DEPTH_ENV];
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) return { depth: Number(raw.trim()), source: DEPTH_ENV };
  return { depth: CLAUDE_DEPTH, source: 'claude default' };
}

/** The environment variable Claude Code reads its subagent depth from, and each host's own depth. */
const DEPTH_ENV = 'CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH';
const CLAUDE_DEPTH = 3;
const COPILOT_DEPTH = 4;
const CODEX_DEPTH = 2;
const AGY_DEPTH = 2;
const OPENCODE_DEPTH = 1;

/** Why a Copilot run never nests, recorded as its delegation's reason. */
export const COPILOT_REASON = 'Copilot runs every subagent level under a session of its own, so the runners do not nest on this host';

/** Why an opencode run never nests, recorded as its delegation's reason. */
export const OPENCODE_REASON = 'opencode lets a subagent start no subagent of its own by default, so the runners do not nest on this host';

/**
 * Whether a delegation record was frozen on Copilot: its source names
 * Copilot's depth, alone or inside a driver's source. A run frozen there
 * `nested` before Copilot runs were frozen inline reads as inline too.
 */
export function frozenOnCopilot(delegation) {
  return isPlainObject(delegation) && typeof delegation.source === 'string' && /(^|\()copilot default\)?$/.test(delegation.source);
}

/**
 * Whether a delegation record was frozen on Codex: its source names Codex's
 * depth, alone or inside a driver's source.
 */
export function frozenOnCodex(delegation) {
  return isPlainObject(delegation) && typeof delegation.source === 'string' && /(^|\()codex default\)?$/.test(delegation.source);
}

/**
 * Whether a delegation record was frozen on the Antigravity CLI: its source
 * names that host's depth, alone or inside a driver's source.
 */
export function frozenOnAgy(delegation) {
  return isPlainObject(delegation) && typeof delegation.source === 'string' && /(^|\()agy default\)?$/.test(delegation.source);
}

/**
 * Whether a delegation record was frozen on opencode: its source names
 * opencode's depth, alone or inside a driver's source.
 */
export function frozenOnOpencode(delegation) {
  return isPlainObject(delegation) && typeof delegation.source === 'string' && /(^|\()opencode default\)?$/.test(delegation.source);
}

/** The depth at which a subagent can dispatch subagents of its own. */
const NESTED_DEPTH = 2;

/** The SDK release a driven session's nesting was checked under: the runner reaches depth 2, and the plugin's hooks see it. */
const SDK_CHECKED = 'SDK nesting checked at 0.3.285';

/** The Codex release a driven Codex session's nesting was checked under. */
const CODEX_CHECKED = 'Codex nesting checked at 0.173';

/** The Antigravity CLI release a driven agy session's nesting was checked under. */
const AGY_CHECKED = 'Antigravity CLI nesting checked at 1.5.25';

/** The opencode release a driven opencode session's nesting was checked under. */
const OPENCODE_CHECKED = 'opencode nesting checked at 2.4.4';

/**
 * A patch's own `options.delegation`. The freeze records it from the host, so
 * a patch never sets it — at the freeze or after — with one exception: after
 * the freeze a run recorded `nested` may narrow to `inline`, when a runner
 * finds at run time that it cannot dispatch subagents. That patch is exactly
 * `{mode: inline, reason}`, the reason one line, and it lands as the recorded
 * map with the mode and the reason replaced; the depth and the source stay.
 * Anything else is dropped with a note, and the rest of the patch applies.
 */
function narrowDelegation(doc, orchestrator, freezing, notes) {
  if (!isPlainObject(orchestrator) || !isPlainObject(orchestrator.options) || !Object.hasOwn(orchestrator.options, 'delegation')) return orchestrator;
  const { delegation: sent, ...kept } = orchestrator.options;
  const { options: _options, ...rest } = orchestrator;
  const recorded = freezing ? null : typedOf(doc).orchestrator?.options?.delegation;
  if (isPlainObject(recorded) && recorded.mode === 'nested' && isNarrowing(sent)) {
    return { ...rest, options: { ...kept, delegation: { ...recorded, mode: 'inline', reason: sent.reason.trim() } } };
  }
  notes.push(DELEGATION_NOTE);
  return Object.keys(kept).length ? { ...rest, options: kept } : rest;
}

/** Whether a sent delegation is the one narrowing a patch may make: `{mode: inline, reason}`. */
function isNarrowing(sent) {
  return isPlainObject(sent) && Object.keys(sent).sort().join() === 'mode,reason' && sent.mode === 'inline'
    && typeof sent.reason === 'string' && sent.reason.trim() !== '' && !/[\r\n]/.test(sent.reason);
}

/** The notes `apply` returns for a writer-owned value it dropped. */
const DELEGATION_NOTE = 'ignored the supplied orchestrator.options.delegation; the freeze records it from the host it names, so no patch sets it — after the freeze a nested run may only narrow it, as {mode: inline, reason}';
const SUBAGENTS_NOTE = 'ignored the supplied orchestrator.options.subagents; the freeze records it from the project\'s config.yml, the overlays and the profile, so no patch sets it';
const WORKFLOW_CONFIG_NOTE = 'ignored the supplied orchestrator.options.workflow_config; the freeze records it from the workflows block of the project\'s config.yml, so no patch sets it';
const PROJECT_NOTE = 'ignored the supplied orchestrator.options.project; the freeze records it from the project key of the project\'s config.yml, so no patch sets it';
const FACT_NOTE = 'ignored the supplied orchestrator.classes_questions; the freeze records it from the policy it applied, so no patch sets it';
const STAGES_NOTE = 'ignored the supplied workflow.stages; the freeze records it from the definition\'s stages and orchestrator.options.stages, so no patch sets it';
const CEILING_NOTE = 'ignored the supplied orchestrator.options.ceiling; the autonomy ceiling may narrow after the freeze, never widen';
const MIRROR_NOTE = "ignored the supplied phase_summaries; the phase-summary mirror is retired, so record each step's summary, decisions and risks on its node_summaries entry";

/** A recorded or sent autonomy ceiling: a non-empty string, else null. */
function ceilingIn(options) {
  const value = isPlainObject(options) ? options.ceiling : undefined;
  return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * A child run's parent state: read from the state file `parent.run` names,
 * relative to the child's project root (`projectRootOf` given the link), or null when that file
 * cannot be read or parsed. Its `orchestrator:` block is what a child's freeze
 * inherits from; its node entries are what the child's directory is held to.
 * The link is judged before the path is built from it, exactly as
 * `applyScalars` would.
 */
function readParentState(parent, runDir) {
  assertParent(parent);
  try {
    const file = path.join(projectRootOf(runDir, parent), parent.run, 'orchestrator-state.yml');
    const state = parseState(fs.readFileSync(file, 'utf8'));
    return { ...state, orchestrator: state.orchestrator ?? {} };
  } catch {
    return null;
  }
}

/**
 * A child run is written only in the directory its parent recorded for it. The
 * parent's `workflow:` node names the child by `values.task_path` (sub-runs
 * reference, W3), and every reader that follows the link — the parent's own
 * adoption, a cockpit opening the child — goes to that path. A child state
 * written anywhere else is one nobody will ever read, and its run is lost while
 * every write to it reports success. So a write to a run carrying a parent link
 * — the link the patch sends at the freeze, else the one the file already
 * carries — is refused `state-subrun-path-mismatch` when the parent's node
 * names another directory.
 *
 * Before the parent records the link — the child's freeze comes first — the
 * child is held to the shape every task directory has instead:
 * `.maister/tasks/<type>/<name>` under the project root. A child frozen beside
 * another kind of run, or inside its parent's own directory, is refused at the
 * freeze, nothing written; the root is the folder holding the `.maister/` the
 * child sits in (`projectRootOf`), so a child placed too deep still reads its
 * parent and is judged.
 *
 * Nothing is refused that cannot be judged: a parent whose state cannot be
 * read, or a node it does not carry, leaves the write as it was.
 */
function assertSubrunPath(doc, sent, runDir) {
  if (runDir === null) return;
  let link = isPlainObject(sent) && Object.hasOwn(sent, 'parent') ? sent.parent : undefined;
  if (link !== undefined) {
    // The link the freeze sends names the parent's directory as subrun-path
    // prints it, under the project's .maister/ folder: a bare run id reaches
    // no parent, and every reader that follows the link stalls on it. Only the
    // link a write sends is judged here; one already on file is read as is.
    assertParent(link);
    if (!link.run.startsWith('.maister/')) {
      throw new Refusal('state-patch-invalid',
        `orchestrator.parent names ${link.run}, which is not a run directory: the link is the parent's directory relative to the project root (.maister/…), never its bare run id. `
        + `Nothing was written. Send orchestrator.parent exactly as the subrun-path verb on the parent's state with --node=${link.node} prints it as parent.`);
    }
  }
  if (link === undefined) {
    if (!/^ +parent:/m.test(doc.text())) return;
    try {
      link = parseState(doc.text()).orchestrator?.parent;
    } catch {
      return;
    }
    if (!isPlainObject(link)) return;
  }
  const parent = readParentState(link, runDir);
  if (!isPlainObject(parent?.workflow?.nodes) || !Object.hasOwn(parent.workflow.nodes, link.node)) return;
  const node = parent.workflow.nodes[link.node];
  const recorded = isPlainObject(node?.values) ? node.values.task_path : undefined;
  const own = path.relative(projectRootOf(runDir, link), runDir).split(path.sep).join('/');
  if (typeof recorded !== 'string' || recorded === '') {
    if (/^\.maister\/tasks\/[^/]+\/[^/]+$/.test(own)) return;
    throw new Refusal('state-subrun-path-mismatch',
      `this run's directory is ${own}, which is not a task directory: a child run of ${link.run} node ${link.node} lives at .maister/tasks/<type>/<name> under the project root. `
      + `Nothing was written. Take the child's directory from the subrun-path verb on the parent's state with --node=${link.node}, and freeze the child there.`);
  }
  const spelled = value => value.replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/\/+$/, '');
  if (spelled(recorded) === spelled(own)) return;
  throw new Refusal('state-subrun-path-mismatch',
    `this run's directory is ${own}, but its parent ${link.run} recorded the sub-run of its node ${link.node} at ${recorded}. `
    + 'Nothing was written. Write the child at the path the parent recorded, or, when this directory is the one that holds the run, '
    + 'correct the parent node\'s task_path and run_id first; never re-point the parent link to make them agree.');
}

/**
 * The autonomy ceiling at the freeze: `options.ceiling` as the patch sends it,
 * except in a child run. A child's freeze — the patch carries `parent` — reads
 * the parent's state and records the narrower of the parent's effective
 * autonomy ceiling and its own, or the parent's when it sends none. An
 * unreadable parent copies nothing and warns `autonomy-ceiling-parent-unread`.
 * The parent is read only when a ceiling can matter: the policy loaded now
 * defines `ceilings` or a `default_ceiling`, or the patch sends
 * `options.ceiling` — never under the built-in default with none sent.
 * Returns the orchestrator patch to apply.
 */
function seedCeiling(orchestrator, policyNow, parentNow, writeWarnings) {
  if (!isPlainObject(orchestrator) || !Object.hasOwn(orchestrator, 'parent')) return orchestrator;
  // Judged before anything else is read, exactly as `applyScalars` would.
  assertParent(orchestrator.parent);
  const defined = policyNow().policy;
  if (ceilingIn(orchestrator.options) === null && !isPlainObject(defined?.ceilings) && typeof defined?.default_ceiling !== 'string') return orchestrator;
  const recorded = parentNow();
  if (recorded === null) {
    writeWarnings.push(`autonomy-ceiling-parent-unread:${orchestrator.parent.run}`);
    return orchestrator;
  }
  const { policy, hash } = policyNow();
  const inherited = effectiveCeiling({ orchestrator: recorded, policy, policyHash: hash });
  if (inherited === null) return orchestrator;
  const options = isPlainObject(orchestrator.options) ? orchestrator.options : {};
  return { ...orchestrator, options: { ...options, ceiling: narrowerLevel(inherited, ceilingIn(options)) } };
}

/**
 * The driver's features at a child run's freeze. A driver that is not the
 * terminal carries what its parent's carries: the child records the parent's
 * `driver.features`, narrowed to those the patch sends when it sends a list,
 * so a child never gains a feature its parent lacks. Without this a child
 * frozen under a cockpit that shows question sets would read as one that
 * cannot, and default every question its nodes ask. A parent that does not
 * carry question sets (`questionSets`) — the legacy dispatch kind among them —
 * passes on no `question-sets`, whatever it lists. An empty result leaves no
 * `features` key; an unreadable parent vouches for none and warns
 * `driver-features-parent-unread`. A terminal child, or a patch sending no
 * driver, is left as sent and never reads the parent. Returns the
 * orchestrator patch to apply.
 */
function seedFeatures(orchestrator, parentNow, writeWarnings) {
  if (!isPlainObject(orchestrator) || !Object.hasOwn(orchestrator, 'parent')) return orchestrator;
  const driver = orchestrator.driver;
  if (!isPlainObject(driver) || typeof driver.kind !== 'string' || driver.kind === 'terminal') return orchestrator;
  const recorded = parentNow();
  if (recorded === null) writeWarnings.push(`driver-features-parent-unread:${orchestrator.parent.run}`);
  // A parent that does not carry question sets, whatever it lists, passes none on.
  const inherited = recorded === null ? []
    : driverFeatures({ orchestrator: recorded }).filter(each => each !== QUESTION_SETS || questionSets({ orchestrator: recorded }));
  const sent = Array.isArray(driver.features) ? driverFeatures({ orchestrator }) : null;
  const features = sent === null ? inherited : inherited.filter(each => sent.includes(each));
  const { features: _sent, ...rest } = driver;
  return { ...orchestrator, driver: features.length ? { ...rest, features } : rest };
}

/**
 * The autonomy ceiling after the freeze. A sent `options.ceiling` is compared
 * with the run's effective one — the recorded value, else the matching
 * policy's `default_ceiling`, else none — and kept only when it is narrower or
 * equal. A wider value, any value when none is in effect, and a removal — a
 * null, empty or non-string `ceiling`, or, when one is recorded, an `options`
 * that is not a map and would replace the whole map — are dropped with a note,
 * never refused, and the rest of the patch applies. Returns the orchestrator
 * patch to apply.
 */
function clampCeiling(doc, orchestrator, policyNow, notes) {
  if (!isPlainObject(orchestrator) || !Object.hasOwn(orchestrator, 'options')) return orchestrator;
  const { options, ...rest } = orchestrator;
  if (!isPlainObject(options)) {
    if (ceilingIn(typedOf(doc).orchestrator?.options) === null) return orchestrator;
    notes.push(CEILING_NOTE);
    return rest;
  }
  if (!Object.hasOwn(options, 'ceiling')) return orchestrator;
  const current = typedOf(doc).orchestrator ?? {};
  const { policy, hash } = ceilingIn(current.options) === null ? policyNow() : {};
  const effective = effectiveCeiling({ orchestrator: current, policy, policyHash: hash });
  const sent = ceilingIn(options);
  if (sent !== null && effective !== null && narrowerLevel(sent, effective) === narrowerLevel(sent, null)) return orchestrator;
  notes.push(CEILING_NOTE);
  const { ceiling: _dropped, ...kept } = options;
  return Object.keys(kept).length ? { ...rest, options: kept } : rest;
}

/**
 * The shapes a built-in workflow's context block is held to (`CONTEXT_SHAPES`,
 * `context-shapes.mjs`: the keys with a `holds` test).
 * A step's prose records these keys, and every reader of the state file takes
 * them in one shape, so a value sent in another one — a reference as a bare
 * path, the decision as a mapping — is refused, naming the shape. Null clears
 * a key.
 *
 * Only what the write sends is judged: a value the file already holds is never
 * read back, so a run an earlier build started goes on as it is. A project
 * workflow's own block is its own and is not held.
 */
function assertContextShapes(contextKey, context) {
  if (!CONTEXT_BLOCKS.includes(contextKey)) return;
  for (const [key, { holds, shape }] of Object.entries(CONTEXT_SHAPES)) {
    // A key with no test is free-form.
    if (holds === undefined || !Object.hasOwn(context, key) || context[key] === null || holds(context[key])) continue;
    throw new Refusal('state-patch-invalid',
      `${contextKey}.${key} is ${JSON.stringify(context[key])}, which is not ${shape}. `
      + 'Nothing was written. Correct that value and send the write again');
  }
}

/**
 * Free-form keys under the run's context block, each one replacing.
 *
 * `phase_summaries` sent here is skipped — the caller has already noted the
 * drop (`MIRROR_NOTE`) — so the retired phase-summary mirror cannot return as a
 * free-form key. Each step's summary lives on its `node_summaries` entry. A
 * `phase_summaries` an older run already carries in the block is never read or
 * rewritten here.
 */
function applyContext(doc, contextKey, context, changed) {
  if (!isPlainObject(context)) throw new Refusal('state-patch-invalid', 'the context patch must be an object');
  assertContextShapes(contextKey, context);
  for (const [key, value] of Object.entries(context)) {
    if (key === 'phase_summaries') continue;
    doc.set([contextKey, key], block(key, value, 2));
    changed.push(`${contextKey}.${key}`);
  }
}

/**
 * The node summary map. It is a block map and outside every flow-map rule:
 * prose belongs here, and nowhere near a node entry.
 *
 * `status` on a summary is the five-member vocabulary, so a node status is
 * *mapped* rather than copied. The status mirrored is the node's as it stands
 * once this write's `nodes` patch has landed — the patch's own when it names the
 * node, the one already on disk otherwise — so a summary re-sent in a later call
 * than the one that ended its node still carries the outcome. It used to mirror
 * from the patch alone, and a closing write split across two calls left a
 * summary with no status at all.
 *
 * A gate's `node_summaries` entry is where its answer is recorded, so its
 * decisions are held to the options the gate offers (`assertOptions`) while the
 * frozen block proves against the definition. A node summary's `absent` map —
 * the declared artifacts the node sanctioned not producing — is held to the
 * node's declared keys the same way, and to a reason on every write
 * (`assertAbsent`).
 *
 * A `node_summaries` entry merges field by field: a field the write sends
 * replaces that field whole, and a field it leaves out keeps its value.
 * `artifacts` is the exception, merged by path (`mergedArtifacts`): a step
 * that runs again after a revise lists only the files it wrote this time,
 * and its earlier documents still sit in the task folder. The
 * entry used to be written whole, so a later node retagging one earlier risk
 * `resolved` — sending only `risks` — erased the summary, the artifacts and
 * every answer the user had given in that node. `status` is the exception: it
 * is the node's outcome, mirrored afresh on every write that does not state
 * one. The user's answers are history on top of that (`earlierAnswers`).
 *
 * A task node's `question_set` (with its `reasons`) is the classing write
 * (`classQuestions`), consumed the way an `answer` is folded. In a run whose
 * policy classes questions the items the writer classed are writer-owned:
 * kept across later writes (`writerKept`), never replaced by a sent item, and
 * a triage sent on a decision is dropped (`sentDecisions`). `asking` is the
 * writer's too, dropped with a note when a patch sends it.
 */
function applySummaries(doc, summaries, nodePatch, changed, runDir = null, graphOf = null, writeWarnings = [], classing = null, shown = new Map()) {
  if (!isPlainObject(summaries)) throw new Refusal('state-patch-invalid', 'the node summaries must be an object');
  let recorded = null;
  let run = null;
  let display = null;
  let via = null;
  let held = null;
  const heldOf = id => {
    held ??= heldSummaries(doc);
    return Object.hasOwn(held, id) && isPlainObject(held[id]) ? held[id] : null;
  };
  // The document as the node writes left it, read only by a rule that needs
  // it: the classing write, and whether the run classes questions at all.
  let typed = null;
  const typedNow = () => (typed ??= typedOf(doc));
  const classes = () => isPlainObject(typedNow().orchestrator) && typedNow().orchestrator.classes_questions === true;
  // The steps this write proposes a gate's family from, noted once it has landed.
  const proposals = [];
  for (const [key, value] of Object.entries(summaries)) {
    if (!isPlainObject(value)) throw new Refusal('state-patch-invalid', `the summary ${key} must be an object`);
    let entry = { ...value };
    let dropAsking = false;
    if (classing !== null) {
      recorded ??= recordedNodes(doc);
      const isGate = isGateSummary(recorded, key);
      // On the patch as sent, before an answer fold adds what the node already holds.
      if (!isGate && Array.isArray(entry.decisions)) assertAnswerKeys(key, entry.decisions);
      for (const own of WRITER_SUMMARY_KEYS) {
        if (!Object.hasOwn(entry, own)) continue;
        delete entry[own];
        classing.notes.push(`ignored the supplied node_summaries.${key}.${own}; the writer records it from the question set it classed, so no patch sets it`);
      }
      for (const own of keysOf(SUMMARY_SUBRUN_KEYS)) {
        if (!Object.hasOwn(entry, own)) continue;
        delete entry[own];
        classing.notes.push(`ignored the supplied node_summaries.${key}.${own}; only a sub-run's hand-over records it, so no patch sets it`);
      }
      if (Array.isArray(entry.decisions)) entry.decisions = withoutHandOver(entry.decisions, key, { held: heldOf(key)?.decisions, risks: entry.risks, typedNow, runDir, notes: classing.notes });
      // On the raw patch, before the answer fold: what the fold produces is never touched.
      if (!isGate && Array.isArray(entry.decisions) && classes()) {
        entry.decisions = sentDecisions(entry.decisions, heldOf(key), key, classing.notes);
      }
      if (Object.hasOwn(entry, 'question_set') || Object.hasOwn(entry, 'reasons')) {
        ({ entry, dropAsking } = classQuestions(entry, key, { recorded, typedNow, held: heldOf(key), runDir, writeWarnings, classing }));
        // A write that sent nothing but a set the run does not class records
        // nothing, unless a stale `asking` is to go.
        if (Object.keys(entry).length === 0 && !dropAsking) continue;
      }
    }
    if (Object.hasOwn(entry, 'answer')) {
      recorded ??= recordedNodes(doc);
      if (isGateSummary(recorded, key)) {
        const graph = graphOf === null || !isPlainObject(entry.answer) ? null : graphOf();
        // A block that answers open choices is refused before this (`assertNoPatchedPicks`); one that breaks that shape is refused here.
        choicesAnswerOf(entry.answer, key, { typed: typedNow(), graph, runDir, notes: classing?.notes, writeWarnings });
        const own = typeof entry.answer === 'string' && Object.hasOwn(OWN_RECORD, entry.by ?? '') && standingAnswer(typedNow(), key, heldOf(key)?.decisions, classing) !== null;
        entry = foldGateAnswer(entry, key, own ? { by: entry.by } : {});
      } else if (isPlainObject(entry.answer)) {
        const change = asksForChange(entry.answer) ? entry.answer.rework : null;
        entry = foldQuestionAnswer(entry, key, runDir, heldOf(key), attemptOf(Object.hasOwn(recorded, key) ? recorded[key] : null), writeWarnings);
        if (change !== null) {
          classing?.out?.reworked.push(key);
          writeWarnings.push(...longNote(change.note));
        }
      }
    }
    // An older driver's answer may still carry `grants`: the key is dropped from every decision.
    if (Array.isArray(entry.decisions)) entry.decisions = entry.decisions.map(withoutGrants).map(item => joinedDetail(item, heldOf(key)?.decisions));
    // A value that is no list would drop the answers a checkpoint holds, its own and those to open choices.
    if (Object.hasOwn(entry, 'decisions') && !Array.isArray(entry.decisions)) {
      recorded ??= recordedNodes(doc);
      if (heldChoiceItems(heldOf(key)?.decisions).length || heldOf(key)?.decisions?.some?.(isHandedOver)
        || (isGateSummary(recorded, key) && standingAnswer(typedNow(), key, heldOf(key)?.decisions, classing) !== null)) entry.decisions = [];
    }
    // An answer to an open choice is held to the choices its open checkpoint
    // closes and stamped as the person's, as a remark below is.
    if (Array.isArray(entry.decisions) && entry.decisions.some(isSentChoice)) {
      recorded ??= recordedNodes(doc);
      if (isGateSummary(recorded, key) || entry.decisions.some(item => isSentPick(item) && isChoiceItem(item))) {
        entry.decisions = sentPicks(key, entry.decisions, {
          typed: typedNow(), gate: isGateSummary(recorded, key), graph: graphOf === null ? null : graphOf(), held: heldOf(key)?.decisions,
          at: classing?.now ?? null, runDir, notes: classing?.notes, picks: classing?.out?.picks,
          asked: classing?.out?.evidence?.person === true,
        });
      }
    }
    // A remark is held to an open marking gate and stamped as the person's,
    // whatever summary it is sent on, before any pass reads the decisions.
    if (Array.isArray(entry.decisions) && entry.decisions.some(isRemarkItem)) {
      recorded ??= recordedNodes(doc);
      entry.decisions = sentRemarks(key, entry.decisions, {
        recorded, graph: graphOf === null ? null : graphOf(), held: heldOf(key)?.decisions, at: classing?.now ?? null,
      });
    }
    if (graphOf !== null && Object.hasOwn(entry, 'decisions')) {
      const gate = resolvedNode(graphOf(), key);
      if (gate?.type === 'gate') assertOptions(key, entry.decisions, gate, heldRevisesOf(typedNow(), key, gate));
    }
    // The reserved closing checkpoint offers what the brief derives from the
    // state, so its answer is held to that, definition or none. A revise the
    // reset has applied carries its attempt and is history, not an answer now.
    if (key === HELD_APPROVAL && Array.isArray(entry.decisions)) {
      const answers = entry.decisions.filter(item => !(isPlainObject(item) && Object.hasOwn(item, 'attempt')));
      assertOptions(key, answers, heldApprovalGate(typedNow()));
    }
    if (Object.hasOwn(entry, 'absent')) assertAbsent(key, entry.absent, graphOf === null ? null : graphOf());
    if (Object.hasOwn(entry, 'recommends')) assertRecommends(key, entry.recommends, graphOf === null ? null : graphOf());
    if (Object.hasOwn(entry, GATE_FAMILY)) {
      assertGateFamily(key, entry[GATE_FAMILY], graphOf === null ? null : graphOf());
      if (classing !== null && typeof entry[GATE_FAMILY] === 'string') proposals.push(key);
    }
    // A headline's layout is not worth a refused write: one that spans lines
    // or runs long is fitted to one sentence within the limit, with a note.
    // An empty one or a value that is not text is still refused below.
    if (typeof entry.headline === 'string' && entry.headline.trim() !== '') {
      const fitted = fittedHeadline(entry.headline);
      if (fitted !== entry.headline) {
        entry.headline = fitted;
        classing?.notes.push(`fitted the supplied node_summaries.${key}.headline to one line of at most ${HEADLINE_MAX} characters, `
          + 'cut at a sentence; a headline is one sentence');
      }
    }
    // An artifact's role only decides whether the file is offered for review,
    // so a role no reader knows is dropped with a note rather than refusing
    // the write: the artifact stays listed, read as having no role.
    if (Array.isArray(entry.artifacts)) {
      entry.artifacts.forEach((artifact, index) => {
        if (!isPlainObject(artifact) || !Object.hasOwn(artifact, 'role') || artifact.role === null || ARTIFACT_ROLES.includes(artifact.role)) return;
        classing?.notes.push(`dropped the role ${JSON.stringify(artifact.role)} of node_summaries.${key}.artifacts[${index}], `
          + `which is not one of ${ARTIFACT_ROLES.join(', ')}; the artifact is listed with no role`);
        delete artifact.role;
      });
    }
    assertItems(`node_summaries.${key}`, entry);
    if (Array.isArray(entry.risks) && entry.risks.length) {
      entry.risks = sentChoices(entry.risks, key, heldOf(key)?.risks, typedNow, classing?.notes, writeWarnings, classing?.out ? (classing.out.leanings ??= new Set()) : undefined);
    }
    if (Array.isArray(entry.risks) && entry.risks.some(risk => isPlainObject(risk) && risk.tag === 'later')) {
      // The typed document: the scan's node entries carry no `needs`.
      const frozen = isPlainObject(typedNow().workflow?.nodes) ? typedNow().workflow.nodes : {};
      entry.risks = entry.risks.map((risk, index) => laterOrOpen(risk, index, key, frozen, classing?.notes));
    }
    // After the turn above, so an item kept as open is named as one.
    if (Array.isArray(entry.risks) && entry.risks.length) {
      const findings = ownFindings(typedNow(), classing?.check, key);
      entry.risks = sentWeights(sentPoints(sentMarks(entry.risks, key, classing?.notes), key, typedNow, findings, classing?.notes, writeWarnings, runDir), key, typedNow, findings, classing?.notes, classing?.out?.adopts === key);
    }
    if (graphOf !== null && Array.isArray(entry.risks) && entry.risks.some(risk => isPlainObject(risk) && typeof risk.option === 'string')) {
      entry.risks = entry.risks.map((risk, index) => offeredOption(risk, index, key, graphOf(), classing?.notes));
    }
    if (Object.hasOwn(entry, 'risks')) {
      // A step that runs again and closes in this write may leave out a choice
      // already answered; one still open is kept, and warned of (`warnLeftOut`).
      const closing = classing !== null && runDir !== null && nodePatch?.[key]?.status === 'completed'
        && classing.out?.before?.[key] !== 'completed' && attemptOf((recorded ??= recordedNodes(doc))[key]) >= 2;
      const kept = leftOutChoices(entry.risks, key, heldOf(key)?.risks, classing?.notes,
        closing ? { marked: documentChoiceNames(doc, runDir, key), leftOut: classing.out.leftOut } : null);
      if (kept.length) entry.risks = [...(Array.isArray(entry.risks) ? entry.risks : []), ...kept];
    }
    if (Array.isArray(entry.decisions) && entry.decisions.some(isConfigDecision)) {
      recorded ??= recordedNodes(doc);
      assertConfigDecisions(key, entry.decisions, {
        gate: isGateSummary(recorded, key),
        resolved: graphOf === null ? null : resolvedNode(graphOf(), key),
        listed: autoContinued(workflowConfigOf(typedNow())),
        byDefault: continuedByDefault(workflowConfigOf(typedNow())),
        alwaysAsk: () => frozenAlwaysAsk(typedNow().workflow, runDir),
      });
    }
    if (Array.isArray(entry.decisions)) {
      recorded ??= recordedNodes(doc);
      if (isGateSummary(recorded, key)) {
        display ??= runDir === null ? displayOf() : displayOfRun(parseState(doc.text()), runDir);
        via ??= answerVia(parseState(doc.text()));
        // Already stamped when they were given, and kept whatever the write leaves out.
        const given = entry.decisions.filter(isChoiceItem);
        const choices = [...keptChoiceItems(heldOf(key)?.decisions, given), ...given];
        entry.decisions = entry.decisions.filter(item => !isChoiceItem(item));
        const prior = heldOf(key)?.decisions;
        const driven = DRIVEN_VIA.has(via);
        let answers = foldAnswers(entry.decisions, key, display, gateHeldRevises(typedNow(), key).map(each => each.id), shown.get(key));
        let standing = standingAnswer(typedNow(), key, prior, classing);
        if (driven && !namesPerson(standing) && (classing?.regress ?? null) === null) {
          const completed = completedFromRequest(key, answers, prior, { runDir, warnings: writeWarnings });
          answers = completed.decisions;
          standing = completed.own ?? requestedInstead(key, answers, prior, { runDir, display }) ?? standing;
        }
        const theirs = driven ? withoutUnproven(key, answers, prior, standing, { runDir, display, warnings: writeWarnings }) : answers;
        const ended = classing?.out?.before?.[key] === 'completed';
        entry.decisions = stampAnswers(theirs.map(item => withRoute(item, { via, held: prior, current: ended, given: each => givenNoted(runDir, key, each, prior, writeWarnings) })), runDir, via,
          // Asked again, the same option is a new answer: only one sent again to a finished checkpoint repeats the held one.
          ended ? prior : null);
        entry.decisions = withStandingAnswer(key, entry.decisions, prior, standing, { driven, warnings: writeWarnings });
        // An approval carrying its attempt is kept once, as an approval, not as an earlier revision.
        const revisions = earlierRevisions(doc, key, entry.decisions).filter(item => !isApproval(item));
        entry.decisions = [...revisions, ...keptRemarks(heldOf(key)?.decisions, entry.decisions), ...choices.filter(item => !isLeftOpen(item)),
          ...entry.decisions, ...keptApprovals(heldOf(key)?.decisions, entry.decisions), ...choices.filter(isLeftOpen)];
      } else {
        via ??= answerVia(parseState(doc.text()));
        const prior = heldOf(key)?.decisions;
        const same = answerMatcher(typedNow(), key, runDir);
        const driven = DRIVEN_VIA.has(via);
        if (driven) {
          // The engine's clock is no time of an answer a change's note gave.
          entry.decisions = entry.decisions.map(item => (FOLDED_ANSWERS.has(item) || isRecordedAnswer(item, prior, same) ? item : withNoteTime(typedNow(), key, item)));
        }
        entry.decisions = withoutPicked(typedNow(), key, withHeldIds(withQuestionIds(typedNow(), key, entry.decisions), prior, same), writeWarnings, { driven });
        if (driven) entry.decisions = keepPersonsAnswers(typedNow(), key, entry.decisions, prior, same, writeWarnings);
        warnUnreasoned(key, entry.decisions, prior, writeWarnings);
        // Who answered the run's last question, when the Copilot build has a
        // report of it (`answerEvidence`): a pick no person gave is the host's.
        const evidence = classing?.out?.evidence ?? null;
        const credits = new Map();
        const turned = (item, credit) => {
          if (!heldAsTheRuns(item, prior, same)) credits.set(item, notThePersons(typedNow(), key, item, credit));
        };
        const copies = [];
        const copied = item => {
          const why = copiedStamp(item, entry, key, { typed: typedNow(), held: heldOf(key), runDir, same })
            ?? unaskedChoice(item, entry, key, { typed: typedNow(), held: heldOf(key), runDir, marked: () => documentChoiceNames(doc, runDir, key) });
          if (why !== null) copies.push(item);
          return why;
        };
        const judged = evidence === null
          ? runSettled(entry.decisions, via, prior, { turned, copied, same })
          : hostSettled(entry.decisions, prior, {
            evidence,
            same,
            fromNote: item => noteAnswer(typedNow(), key, item) === 'note'
              || personsAnswers(prior).some(each => sameQuestion(each, item) && changedInNote(typedNow(), key, item, each)),
            needsApproval: item => classes() && approvalClassed(item, key, typedNow(), runDir, classing.policyNow),
            turned,
          });
        if (copies.length) {
          const risks = reopenedByCopies(entry.risks ?? heldOf(key)?.risks, copies, () => documentChoices(doc, runDir, key));
          if (risks !== null) entry.risks = risks;
        }
        const settled = withoutOverruled(typedNow(), key, judged, prior, { driven, notes: classing?.notes, warnings: writeWarnings });
        // One left out for the person's own answer was warned of as that.
        entry.decisions.forEach((item, index) => {
          if (credits.has(item) && settled.includes(judged[index])) writeWarnings.push(credits.get(item));
        });
        for (const item of settled) {
          // One folded from a request, or already held, was not taken from the note in this write.
          if (!isPlainObject(item) || FOLDED_ANSWERS.has(item) || isRecordedAnswer(item, prior, same)) continue;
          const unsaid = unsaidAnswer(typedNow(), key, item, { driven });
          if (unsaid !== null) writeWarnings.push(unsaid);
        }
        const routed = settled.map(item => withRoute(item, { via, held: prior, same, brought: each => FOLDED_ANSWERS.has(each), given: each => givenNoted(runDir, key, each, prior, writeWarnings), source: each => noteSource(typedNow(), key, each) }));
        const attempted = keepAttempts(prior, routed, attemptOf(Object.hasOwn(recorded, key) ? recorded[key] : null), same);
        entry.decisions = stampAnswers(keepRounds(prior, keepProvenance(prior, attempted, same), same), runDir, via, prior, same);
        if (classing !== null && classes()) {
          const asked = Object.hasOwn(entry, 'asked_triage') ? entry.asked_triage : heldOf(key)?.asked_triage;
          entry.decisions = withAskedTriage(prior, entry.decisions, asked, attemptOf(Object.hasOwn(recorded, key) ? recorded[key] : null), same);
        }
        const kept = classing !== null && classes() ? writerKept(prior, entry.decisions) : [];
        entry.decisions = [...earlierAnswers(prior, entry.decisions, (item, held) => changedInNote(typedNow(), key, item, held)), ...kept, ...entry.decisions];
      }
    }
    // The sent list is placed before the held entry is merged under it: a path
    // the write spelled from the repository root is kept task-relative, one
    // outside the task folder is refused, and a file listed twice is kept once.
    // A held list the write does not resend is not judged here.
    if (Array.isArray(entry.artifacts) && runDir !== null) {
      run ??= runOf(doc, runDir);
      entry.artifacts = placedArtifacts(entry.artifacts, run.where, (index, field, item) => refuseOutside(key, index, field, item, run.where));
    }
    const prior = heldOf(key);
    if (prior) {
      const { status: _status, ...kept } = prior;
      if (Array.isArray(entry.artifacts) && Array.isArray(kept.artifacts) && runDir !== null) {
        entry.artifacts = mergedArtifacts(kept.artifacts, entry.artifacts, runDir);
      }
      entry = { ...kept, ...entry };
    }
    if (dropAsking) for (const own of WRITER_SUMMARY_KEYS) delete entry[own];
    // The writer's own count is there only beside a list the cap cut short.
    if (entry.standards_kept === null) delete entry.standards_kept;
    if (!('status' in entry)) {
      const nodeId = key;
      // Both reads are own-property reads for the reason `contextBlock` gives:
      // a summary keyed `constructor` reached the patch's prototype, and a
      // status of `constructor` reached `Object.prototype.constructor`.
      let nodeStatus = nodeId && isPlainObject(nodePatch) && Object.hasOwn(nodePatch, nodeId)
        ? nodePatch[nodeId]?.status
        : undefined;
      if (nodeStatus === undefined && typeof nodeId === 'string') {
        recorded ??= recordedNodes(doc);
        nodeStatus = Object.hasOwn(recorded, nodeId) ? recorded[nodeId]?.status : undefined;
      }
      const mirrored = mirrorOf(nodeStatus);
      if (mirrored) entry.status = mirrored;
    }
    if (entry.status === 'completed' && runDir !== null) {
      run ??= runOf(doc, runDir);
      registerArtifacts(entry, key, run);
    }
    const at = ['node_summaries', key];
    doc.set(at, block(key, entry, 2));
    changed.push(at.join('.'));
  }
  // Read from the document as this write leaves it, every summary in place.
  if (proposals.length) classing.notes.push(...gateFamilyNotes(typedOf(doc), proposals, runDir, classing.policyNow));
}

/**
 * A summary artifact whose path lies outside the task folder: the dashboard
 * links every entry from inside that folder, so the link would resolve nowhere.
 */
function refuseOutside(key, index, field, value, where) {
  throw new Refusal('state-summary-artifact-outside',
    `node_summaries.${key}.artifacts[${index}].${field} is ${JSON.stringify(value)}, which lies outside the task folder `
    + `${where.taskPath}. Nothing was written. Name the file relative to the task folder (outputs/research-report.md, not `
    + `${where.taskPath}/outputs/research-report.md), or leave it out of the summary: a file outside the task folder is not this run's artifact`);
}

/**
 * Whether `key`'s summary records a gate's answer: a node the run froze as a
 * gate, or the reserved closing checkpoint, which needs no node entry.
 */
function isGateSummary(recorded, key) {
  return key === HELD_APPROVAL || (Object.hasOwn(recorded, key) && recorded[key]?.kind === 'gate');
}

/**
 * The reserved closing checkpoint as `assertOptions` reads a gate: its options
 * as the brief derives them from `doc` (`heldApprovalOptions`), revises left
 * out once the safety limit is spent.
 */
/**
 * The ids of the held-choice revises a frozen gate offers beside its own
 * (`gateHeldRevises`), its own options from the definition kept out.
 */
function heldRevisesOf(doc, id, gate) {
  const offered = isPlainObject(gate?.options) ? Object.keys(gate.options) : [];
  return gateHeldRevises(doc, id, { offered }).map(each => each.id);
}

function heldApprovalGate(doc) {
  const { options } = heldApprovalOptions(doc);
  return { options: Object.fromEntries(options.map(option => [option.id, option.effect])) };
}

/** The provenance key naming the person a relaying side says gave an answer. */
const ON_BEHALF_OF = 'on_behalf_of';

/** A value `on_behalf_of` may hold: a name, on one line. */
function isOnBehalfOf(value) {
  return typeof value === 'string' && value.trim() !== '' && !/[\r\n]/.test(value);
}

/**
 * A decision's `on_behalf_of`: a name, and only on an answer a person gave. It
 * is recorded as the relaying side sent it and never verified, so all the
 * writer can hold it to is where it stands — a decision the run, an audit or a
 * default settled was given by nobody, on anybody's behalf.
 */
function assertOnBehalfOf(at, decision, refuse, where) {
  const value = decision[ON_BEHALF_OF];
  if (value === null || value === undefined) return;
  if (!isOnBehalfOf(value)) refuse(`${where}.${ON_BEHALF_OF}`, value, 'a person\'s name on one line');
  const by = decisionOf(decision)?.by ?? null;
  if (by !== null && by !== 'operator') {
    throw new Refusal('state-on-behalf-of-not-operator',
      `${at} carries on_behalf_of ${JSON.stringify(value)} on a decision recorded by: ${by}. Nothing was written. `
      + 'on_behalf_of names the person a relayed answer came from, so it belongs on an answer a person gave: '
      + 'send the answer as theirs (by: operator, or the answer shape), or drop on_behalf_of from a decision the run made');
  }
}

/**
 * A `later` risk held to the run's graph: it stands only when its `step` is a
 * task step that runs after `node`, reached through `needs`. Any other is kept
 * as `open`, its `step` dropped, with a note saying why. `later` takes an item
 * out of what a person is asked to weigh, so a claim the graph does not back
 * falls to the stricter reading rather than refusing the write: the person
 * sees one item too many, never one too few.
 */
function laterOrOpen(risk, index, node, recorded, notes) {
  if (!isPlainObject(risk) || risk.tag !== 'later') return risk;
  const step = typeof risk.step === 'string' ? risk.step.trim() : '';
  const named = `its step ${JSON.stringify(step)}`;
  let reason = null;
  if (step === '') reason = 'it names no step';
  else if (!Object.hasOwn(recorded, step)) reason = `${named} is no step of this run`;
  else if (recorded[step]?.kind === 'gate') reason = `${named} is a checkpoint, which runs nothing`;
  else {
    const nodes = Object.entries(recorded).map(([id, entry]) => ({ id, needs: entry?.needs }));
    if (!downstreamOf(nodes, node).has(step)) reason = `${named} does not run after ${node}`;
  }
  if (reason === null) return step === risk.step ? risk : { ...risk, step };
  const { step: _step, ...rest } = risk;
  notes?.push(`kept node_summaries.${node}.risks[${index}] as open: ${reason}; a later item names a step of this run that runs after ${node}`);
  return { ...rest, tag: 'open' };
}

/**
 * A risk's `option` held to the gates after its node: kept when one of them
 * offers an option of that id, dropped with a note when none does, the item
 * staying open. Not judged when the run's frozen graph no longer proves. Which
 * of those gates shows the item, and whether it still offers the option then,
 * is the gate brief's to say.
 */
function offeredOption(risk, index, node, graph, notes) {
  if (graph === null || !isPlainObject(risk) || typeof risk.option !== 'string') return risk;
  const after = downstreamOf(graph.nodes, node);
  const offered = graph.nodes.some(each => each.type === 'gate' && after.has(each.id)
    && isPlainObject(each.options) && Object.hasOwn(each.options, risk.option));
  if (offered) return risk;
  const { option, ...rest } = risk;
  notes?.push(`dropped the option ${JSON.stringify(option)} of node_summaries.${node}.risks[${index}]: no checkpoint after ${node} offers it; the item stays open`);
  return rest;
}

/** The keys of a choice only the writer sets, from a person's recorded answer. */
const CHOICE_WRITER_KEYS = ['answer', 'left_open'];

/** The well-formed choices a recorded `risks` list holds, each as `{item, read}`. */
function choicesIn(risks) {
  return (Array.isArray(risks) ? risks : []).map(item => ({ item, read: riskOf(item) })).filter(({ read }) => read?.ways);
}

/** A well-formed choice in the one typed shape the record stores, whatever else the item carried kept beside it. */
function storedChoice(item, { risk, ways, choice, leaning }, tag) {
  const { risk: _risk, tag: _tag, ways: _ways, choice: _choice, leaning: _leaning, ...rest } = isPlainObject(item) ? item : {};
  return { risk, tag, ways, choice, ...(leaning ? { leaning } : {}), ...rest };
}

/**
 * The name a sent risk goes by: a well-formed choice's own, and for any other
 * item the one it names or its words give. A malformed choice has none: it is
 * no copy that could stand for the recorded one.
 */
function choiceNameOf(item) {
  const read = riskOf(item);
  if (read === null || markedChoice(item)?.malformed) return null;
  return read.choice ?? ((isPlainObject(item) && oneLine(item.choice)) || choiceName(read.risk));
}

/** Every name a risk goes by: its own (`choiceNameOf`) and the one its words give. */
function choiceNamesOf(item) {
  const name = choiceNameOf(item);
  return name === null ? [] : [name, choiceName(riskOf(item).risk)];
}

/** `stored` in the state a person's recorded answer or a left-open record gives it (`settlements`). */
function settledChoice(stored, settlement) {
  const { answer: _answer, left_open: _leftOpen, step: _step, ...rest } = stored;
  return settlement.state === 'answered' ? { ...rest, tag: 'resolved', answer: settlement.answer } : { ...rest, tag: 'open', left_open: true };
}

/** A settled choice's state as a note names it. */
function settledWords({ state, answer, at }) {
  return state === 'answered' ? `already answered at ${at}: "${answer}"; it is recorded as answered` : `left open at ${at}; it is recorded as left open`;
}

/** Whether a sent choice already reads as its recorded state: what it says of its answer, when it says anything, agrees. */
function readsSettled(stored, settlement) {
  if (settlement.state === 'left-open') return stored.tag === 'open' && stored.left_open === true;
  return stored.tag === 'resolved' && (!Object.hasOwn(stored, 'answer') || oneLine(stored.answer) === settlement.answer);
}

/**
 * The sent `risks` with every open product choice in the shape the record
 * stores. Nothing about a choice's form refuses a write: a malformed one stays
 * as sent, with a note that says how to write it.
 *
 * A sent `choice` stands only when the run already recorded that name
 * (`knownChoices`), so a reworded copy is the same choice and a made-up name
 * never hides a new one. One already answered or left open takes that state
 * (`settlements`), with a note when the write says otherwise. `answer` and
 * `left_open` are the writer's and dropped, but for a `left_open` on a step that
 * ran a sub-run, whose choices were left open in the child. A marked question
 * whose ways came in `change` is read whole (`withWaysOfChange`). A choice this step
 * holds in `held`, sent back without its ways, keeps them: the ways are what
 * makes it one to ask. A way that does not say what it changes is warned of
 * when the choice is first recorded or its ways change (`warnBareWays`), and so
 * is one that reads as a leaning (`warnDoubtfulWays`).
 *
 * The leaning is the one sent, or the earlier copy's when none is
 * (`sentLeaning`). `leanings` gathers the choices whose leaning this write sent,
 * as `<node>\n<choice>`, a withdrawn one too: `liftChoices` leaves those alone.
 */
function sentChoices(risks, node, held, typedNow, notes, writeWarnings = [], leanings = new Set()) {
  let names = null;
  let settle = null;
  return risks.map((sent, index) => {
    const at = `node_summaries.${node}.risks[${index}]`;
    const item = withHeldWays(withWaysOfChange(sent), at, held, notes, typedNow);
    const marked = markedChoice(item);
    if (marked === null && isPlainObject(item) && Object.hasOwn(item, 'leaning') && !Array.isArray(item.ways)) {
      const { leaning: _leaning, ...rest } = item;
      if (CHOICE_TAGS.includes(riskOf(item)?.tag)) {
        writeWarnings.push(`${leaningWarned(node, riskOf(item).risk)}comes without the ways, and this run has recorded no such choice, so it is left out and the item is an open risk nobody is asked. `
          + `Send node_summaries.${node}.risks again with the ways along, as "${CHOICE_FORM}"`);
      }
      return rest;
    }
    if (marked?.malformed) {
      notes?.push(`${at} is marked as your choice but ${marked.malformed}; it is kept as an open risk. Write it as "${CHOICE_FORM}"`);
      return item;
    }
    if (marked === null) {
      if (!isPlainObject(item) || !Array.isArray(item.ways)) return item;
      const { ways: _ways, ...rest } = item;
      notes?.push(`dropped the ways of ${at}: it is tagged ${item.tag}, and only an open, later or resolved item is a choice`);
      return rest;
    }
    const read = riskOf(item);
    names ??= knownChoices(typedNow());
    settle ??= settlements(typedNow());
    const own = choiceName(read.risk);
    if (names.has(read.choice)) read.choice = names.get(read.choice);
    else {
      const named = knownName(names, { choice: own, question: read.risk, ways: read.ways });
      if (read.choice !== own) notes?.push(`${at} names the choice ${JSON.stringify(read.choice)}, which this run has not recorded; it is recorded as ${named}`);
      read.choice = named;
    }
    const settlement = settle(read.choice, [read.risk], read.ways);
    const { leaning, leaningFault, kept } = sentLeaning(item, read, marked, earlierCopy(read.choice, held, typedNow));
    if (item.leaning === null || (leaning && !kept)) leanings.add(`${node}\n${read.choice}`);
    if (settlement === null) {
      if (leaningFault) warnLeaning(node, read.risk, leaningFault, writeWarnings);
      else if (kept) notes?.push(`kept the leaning of the choice "${read.risk}" at ${at}, which this write left out`);
    }
    const stored = storedChoice(item, { ...read, leaning }, marked.tag);
    if (settlement !== null) {
      if (!readsSettled(stored, settlement)) notes?.push(`${at} repeats the choice "${read.risk}", ${settledWords(settlement)}`);
      return settledChoice(stored, settlement);
    }
    const handedOver = typedNow().workflow?.nodes?.[node]?.kind === 'workflow';
    // A child run warned of its own as it recorded them.
    const same = (Array.isArray(held) ? held : []).map(riskOf).some(each => each?.choice === read.choice && sameValue(each.ways, read.ways));
    if (!handedOver && !same) {
      warnBareWays(node, read.risk, read.ways, writeWarnings);
      warnDoubtfulWays(node, read.risk, read.ways, writeWarnings);
    }
    const claimed = CHOICE_WRITER_KEYS.filter(key => Object.hasOwn(stored, key) && !(handedOver && key === 'left_open' && stored.left_open === true));
    if (claimed.length) {
      for (const key of claimed) delete stored[key];
      const them = claimed.length > 1 ? 'them' : 'it';
      notes?.push(`dropped the ${claimed.join(' and ')} of ${at}; the writer records ${them} from a person's answer, so no patch sets ${them}`);
    }
    return stored;
  });
}

/**
 * The sent `risks` of step `node` with every open point under its name
 * (`pointName`), which is how a checkpoint knows a point a later step words
 * anew. A sent `point` stands when the run has recorded that name, whatever
 * the item's tag, and one it has not is dropped with a note. An `open` item
 * sent without one is known by its words and change, or is a new point. One
 * under another tag speaks to a point recorded in the same words, and takes its
 * name when only one has them; a `later` one is else a new point, so the step
 * it is left for can name it. The points a parent run left for this one count
 * as recorded (`leftByParent`), and so do those the step's own check named.
 *
 * `finding-<number>` names a finding of the run's own check, and stands when
 * `findings` holds that number, whether a step recorded a point under it or
 * not: the number is the check's, the same in every cycle.
 *
 * A name sent with a matter that shares no word with what it was recorded with
 * (`sharesWord`) would hide a new problem behind an old one, or settle one
 * nobody settled: the item is then a point of its own, with a warning. The
 * engine sees only words, so a wrong name that shares one is taken as sent.
 * A number that came back for another fault is that one's: beside it, the item
 * that is the earlier fault, by the record, by the words or because it was sent
 * without the number, is named apart.
 */
function sentPoints(risks, node, typedNow, findings, notes, warnings, runDir = null) {
  let known = null;
  const named = risks.map((item, index) => {
    if (!isPlainObject(item)) return item;
    const { point: sentAs, ...rest } = item;
    const read = riskOf(rest);
    if (read === null || read.ways) return rest;
    const at = `node_summaries.${node}.risks[${index}]`;
    known ??= recordedPoints(typedNow(), runDir === null ? [] : [...leftByParent(typedNow(), runDir), ...checkedPoints(typedNow(), null, node, runDir).filter(each => each.finding === undefined).map(({ name, risk: words, change }) => ({ point: name, risk: words, change: change ?? null }))]);
    // A marked point is known by its words, whatever would mend it, where the list has them once.
    const recorded = same => {
      const names = same.filter(name => isRecorded(typedNow(), name));
      return names.length === 1 && isMarked(item) && risks.map(riskOf).filter(each => each !== null && itemKey(each.risk) === itemKey(read.risk)).length === 1 ? names[0] : undefined;
    };
    const own = () => {
      const same = [...(known.byText.get(itemKey(read.risk)) ?? [])];
      // Beside the item that accepts a point on the record, an open one in its words is that point, whatever its change.
      const accepting = risks.map(riskOf).find(each => each?.accepted !== undefined && itemKey(each.risk) === itemKey(read.risk));
      const taken = accepting && [accepting.point, ...(same.length === 1 ? same : [])].find(name => isRecorded(typedNow(), name));
      if (read.tag === 'open') return { ...rest, point: known.byWords.get(pointKey(read)) ?? taken ?? recorded(same) ?? pointName(read) };
      const point = same.length === 1 ? same[0] : read.tag === 'later' ? pointName(read) : null;
      return point === null ? rest : { ...rest, point };
    };
    const sent = typeof sentAs === 'string' ? oneLine(sentAs) : '';
    if (sent === '') return own();
    const wordsOf = known.byName.get(sent);
    const finding = findingOf(sent, findings);
    if (wordsOf === undefined && finding !== null) return { ...rest, point: sent };
    const wordings = finding === null ? wordsOf : [String(finding.description ?? ''), ...wordsOf];
    if (wordings === undefined) {
      const stored = own();
      notes?.push(`${at} names the point ${JSON.stringify(sent)}, which this run has not recorded; it is recorded ${stored.point ? `as ${stored.point}` : 'without one'}`);
      return stored;
    }
    // Once the number is another fault's, the words of the one before it name nothing new under it.
    const present = finding === null ? null : presentWords(typedNow(), finding);
    const past = present !== null && ![String(finding.description ?? ''), ...present].some(each => sharesWord(each, read.risk)) && !wordings.some(each => itemKey(each) === itemKey(read.risk));
    if (!past && wordings.some(each => sharesWord(each, read.risk))) return { ...rest, point: sent };
    warnings.push(`point-name-other:${node} — ${at}, "${clipWords(read.risk, QUOTED_DECISION)}", carries the name of the open point "${clipWords(past ? String(finding.description ?? '') : wordings.at(-1), QUOTED_DECISION)}", `
      + 'and the two share no words: it is recorded as a point of its own. Send a point\'s name only with the same matter');
    return own();
  });
  const says = (item, finding) => itemKey(riskOf(item)?.risk ?? '') === itemKey(String(finding.description ?? ''));
  const sentName = index => typeof risks[index]?.point === 'string' && oneLine(risks[index].point) !== '';
  return named.map((item, index) => {
    const finding = isPlainObject(item) ? findingOf(item.point, findings) : null;
    if (finding === null || says(item, finding)) return item;
    const others = named.filter(each => each !== item);
    const beside = others.filter(each => each?.point === item.point);
    // The fault that has the number now is named by it below, whatever it was sent under.
    const holder = beside[0] ?? others.find(each => says(each, finding));
    if (holder === undefined) return item;
    const { points = {}, verification_context: { node: checked, cycle } = {} } = typedNow();
    const other = isEarlierFault(points, riskOf(item), { node: checked, findings, cycle }) ? holder : beside.find(each => says(each, finding) || (!sentName(index) && sentName(named.indexOf(each))));
    return other === undefined || !(isMarked(item) || isMarked(other)) ? item : { ...item, point: pointName(riskOf(item)) };
  });
}

/**
 * The findings a point of step `node` may name: those of this run's check, the
 * block `sent` in this very write read over the recorded one. None for a step
 * that is a sub-run, whose findings carry numbers of their own.
 */
function ownFindings(doc, sent, node) {
  if (doc.workflow?.nodes?.[node]?.kind === 'workflow') return new Map();
  const context = { ...(isPlainObject(doc.verification_context) ? doc.verification_context : {}), ...(isPlainObject(sent) ? sent : {}) };
  return findingsIn({ verification_context: context });
}

/**
 * The sent `risks` of step `node`, each with what it may say of what it holds
 * up (`RISK_WEIGHT_KEYS`). A field that breaks a rule is dropped with a note
 * and the rest of the item lands: a label never holds up a finished step. `cause` comes in words and is
 * recorded under the name the engine gives them, so points one fix settles
 * have one name; a name the run has recorded stands as sent. What a sub-run
 * recorded passed these rules there, by its own check and its own causes, so it
 * stands as the hand-off brings it (`adopted`), and when the step sends it again.
 */
function sentWeights(risks, node, typedNow, findings, notes, adopted = false) {
  const stands = read => adopted || (typedNow().workflow?.nodes?.[node]?.kind === 'workflow' && read.point !== undefined
    && [typedNow().node_summaries?.[node]?.risks ?? []].flat().map(riskOf).some(held => held?.point === read.point && held.holds === read.holds));
  let causes = null;
  return risks.map((item, index) => {
    if (!isPlainObject(item) || !RISK_WEIGHT_KEYS.some(key => Object.hasOwn(item, key))) return item;
    const kept = { ...item };
    const drop = (keys, why) => {
      const said = keys.map(key => `${key} ${oneLine(JSON.stringify(kept[key]))}`).join(', ');
      for (const key of keys) delete kept[key];
      notes?.push(`dropped ${said} of node_summaries.${node}.risks[${index}]: ${why}`);
    };
    for (const key of RISK_WEIGHT_KEYS) if (kept[key] === undefined || kept[key] === null) delete kept[key];
    const sent = RISK_WEIGHT_KEYS.filter(key => Object.hasOwn(kept, key));
    if (sent.length === 0) return kept;
    if (riskOf(item)?.tag !== 'open' || markedChoice(item) !== null) {
      // A settled point may still say who could settle it (`marksOfRisk`).
      const lost = sent.filter(key => key !== 'settled_by' || riskOf(item)?.settled_by === undefined);
      if (lost.length) drop(lost, 'only an open risk that is no choice says what it holds up');
      return kept;
    }
    for (const [key, values] of Object.entries(RISK_WEIGHT_VALUES)) {
      if (!Object.hasOwn(kept, key)) continue;
      const value = typeof kept[key] === 'string' ? oneLine(kept[key]) : '';
      if (values.includes(value)) kept[key] = value;
      else drop([key], `it is none of ${values.join(', ')}`);
    }
    const fault = holdsFault(riskOf(kept), findings);
    if (fault !== null && !stands(riskOf(kept))) drop(['holds'], fault);
    if (Object.hasOwn(kept, 'cause')) {
      const words = typeof kept.cause === 'string' ? oneLine(kept.cause) : '';
      causes ??= recordedCauses(typedNow());
      if (causes.has(words) || (adopted && CAUSE_NAME.test(words))) kept.cause = words;
      else if (CAUSE_NAME.test(words)) drop(['cause'], 'this run has not recorded that cause; send the shared cause in words');
      else if (choiceKey(words) === '') drop(['cause'], 'it holds no words');
      else kept.cause = causeName(words);
    }
    return kept;
  });
}

/** The names of the causes the run has recorded. */
function recordedCauses(doc) {
  return new Set(Object.values(isPlainObject(doc.node_summaries) ? doc.node_summaries : {})
    .flatMap(entry => (Array.isArray(entry?.risks) ? entry.risks : [])).map(item => riskOf(item)?.cause).filter(Boolean));
}

/** The points the run has recorded, after those `left` by its parent: the wordings each name has had, the name of each `pointKey`, and the names each text has. */
function recordedPoints(doc, left) {
  const [byName, byWords, byText] = [new Map(), new Map(), new Map()];
  const add = risk => {
    byName.set(risk.point, [...(byName.get(risk.point) ?? []), risk.risk]);
    if (!byWords.has(pointKey(risk))) byWords.set(pointKey(risk), risk.point);
    byText.set(itemKey(risk.risk), new Set([...(byText.get(itemKey(risk.risk)) ?? []), risk.point]));
  };
  left.filter(risk => risk.point).forEach(add);
  for (const [point, entries] of Object.entries(doc.points ?? {})) entries.filter(each => each.risk).forEach(each => add({ risk: each.risk, change: each.change ?? null, point }));
  for (const entry of Object.values(isPlainObject(doc.node_summaries) ? doc.node_summaries : {})) {
    for (const risk of (Array.isArray(entry?.risks) ? entry.risks : []).map(riskOf)) {
      if (risk?.point) add(risk);
    }
  }
  return { byName, byWords, byText };
}

/** Words of four letters or more that say nothing about the matter. */
const COMMON_WORDS = new Set(('about after also because been before being both could does each even every from have having here into just like made make many more most must none only other over '
  + 'same should since some still such than that their them then there these they this those very were what when where which while will with without would your').split(' '));

/** Whether two wordings share a word that says something, by its first five letters; a text with no such word is given the benefit. */
function sharesWord(one, other) {
  const words = text => new Set((text.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []).filter(word => !COMMON_WORDS.has(word)).map(word => word.slice(0, 5)));
  const [first, second] = [words(one), words(other)];
  return first.size === 0 || second.size === 0 || [...first].some(word => second.has(word));
}

/**
 * One `choice-way-bare` warning for an open choice with ways that do not say
 * what they change: the person choosing sees only their names. The write lands.
 */
function warnBareWays(node, question, ways, writeWarnings) {
  const bare = ways.filter(each => typeof each.brings !== 'string' || each.brings.trim() === '').map(each => JSON.stringify(each.way));
  if (!bare.length) return;
  writeWarnings.push(`choice-way-bare:${node} — the choice "${question}" does not say what ${bare.join(' and ')} ${bare.length === 1 ? 'changes' : 'change'}, so the person choosing sees only ${bare.length === 1 ? 'its name' : 'their names'}. `
    + `Write it as "${CHOICE_FORM}" in the document, and send node_summaries.${node}.risks again with it`);
}

/** One `choice-way-doubtful` warning for each way that reads as a leaning and is offered because the choice has too few without it. The write lands. */
function warnDoubtfulWays(node, question, ways, writeWarnings) {
  for (const way of waysInDoubt(ways)) {
    writeWarnings.push(`choice-way-doubtful:${node} — the choice "${question}" offers "${way}" as a way, and it reads as a leaning. `
      + 'If it is a way, word it so that it does not; if it is a leaning, write another way and end the line with "Leaning: <way> — <why>", '
      + `then send node_summaries.${node}.risks again with it`);
  }
}

/** The copy of the choice `name` a leaning may be kept from: the one this step holds, else the run's latest; undefined when there is none. */
function earlierCopy(name, held, typedNow) {
  return choicesIn(held).find(({ read }) => read.choice === name)?.read ?? runChoices(typedNow()).find(each => each.names.includes(name));
}

/**
 * The leaning a sent choice is recorded with, as `{leaning?, leaningFault?,
 * kept?}`: its own, else the one of `earlier`, whose way is found again by its
 * words, since a step may reword or reorder the ways. A null withdraws it. An
 * id sent with ways that carry none counts the written order, so where the
 * earlier copy has other words under it, nobody can tell which way is meant.
 */
function sentLeaning(item, read, { leaningFault }, earlier) {
  // Also beside one withdrawn: a part worded loosely may be a way, so its words are told of.
  if (leaningFault) return { leaningFault };
  if (item.leaning === null) return {};
  if (read.leaning) {
    const id = isPlainObject(item.leaning) ? oneLine(item.leaning.way) : '';
    const counted = id !== '' && id === read.leaning.way && !(Array.isArray(item.ways) && item.ways.some(way => isPlainObject(way) && Object.hasOwn(way, 'id')));
    const [before, now] = counted ? [earlier?.ways, read.ways].map(ways => ways?.find(each => each.id === id)?.way) : [];
    return before !== undefined && choiceKey(before) !== choiceKey(now) ? { leaningFault: LEANING_FAULTS.id(id, before, now) } : { leaning: read.leaning };
  }
  return earlier?.leaning ? { ...keptLeaning(earlier.leaning, earlier.ways, read.ways), kept: true } : {};
}

/** The words every `choice-leaning-dropped` warning of `node` about the choice `question` opens with. */
const leaningWarned = (node, question) => `choice-leaning-dropped:${node} — the leaning of the choice "${question}" `;

/** Whether a fault quotes words that may be a way after all, so that no later warning may stand for it. */
const quotesPart = fault => fault.startsWith(LOOSE_FAULT);

/** One `choice-leaning-dropped` warning for a leaning that cannot be used, once a choice and write, and once for each loosely worded part. The choice stays. */
function warnLeaning(node, question, fault, writeWarnings) {
  if (writeWarnings.some(each => each.startsWith(`${leaningWarned(node, question)}${quotesPart(fault) ? fault : ''}`))) return;
  writeWarnings.push(`${leaningWarned(node, question)}${fault}, so it is left out; the choice itself stays. `
    + 'End the line with "Leaning: <way> — <why>", the way in its full words as written before its dash, or "No leaning: <what is missing to lean to one>", in the document, '
    + `and send node_summaries.${node}.risks again with it`);
}

/**
 * The leaning the document line `choice` gives the copy `item` a step holds, as
 * the item to record, or null when it changes nothing. The document is what the
 * step says now, so its leaning takes the place of one only kept from earlier;
 * its way is found by its words among the held ways.
 */
function leaningOfDocument(item, choice, id, writeWarnings) {
  const read = riskOf(item);
  if (!(choice.leaning || choice.leaningFault) || !read?.ways || read.tag === 'resolved' || read.answer !== undefined || read.left_open) return null;
  const words = choice.ways.find(each => each.id === choice.leaning?.way)?.way;
  const found = choice.leaning ? keptLeaning(choice.leaning, choice.ways, read.ways) : {};
  const fault = choice.leaningFault ?? (found.leaningFault ? LEANING_FAULTS.way(words, read.ways) : null);
  if (fault !== null) warnLeaning(id, read.risk, fault, writeWarnings);
  else {
    // What was sent and dropped is said in the document after all.
    const opening = leaningWarned(id, read.risk);
    const told = writeWarnings.findIndex(each => each.startsWith(opening) && !quotesPart(each.slice(opening.length)));
    if (told >= 0) writeWarnings.splice(told, 1);
  }
  return sameValue(found.leaning ?? null, read.leaning ?? null) ? null : storedChoice(item, { ...read, leaning: fault === null ? found.leaning : undefined }, read.tag);
}

/**
 * An item that is a choice this step holds, sent back without its ways, with
 * them put back; any other item as sent. One that brings a leaning, or
 * withdraws it, may name a choice another step raised: it is read against the
 * run's latest copy.
 */
function withHeldWays(item, at, held, notes, typedNow) {
  const read = riskOf(item);
  if (read === null || read.ways || !CHOICE_TAGS.includes(read.tag)) return item;
  const leaning = leaningAlone(item);
  const question = markedQuestion(leaning === undefined ? item : read);
  const name = choiceNameOf(item) ?? (question === null ? null : choiceName(question));
  const same = choicesIn(held).find(each => each.read.choice === name)?.read
    ?? (leaning === undefined ? undefined : earlierCopy(name, held, typedNow) ?? earlierCopy(choiceName(question ?? read.risk), held, typedNow));
  if (!same) return item;
  notes?.push(`kept the ways of the choice "${same.risk ?? same.question}" at ${at}, which this write left out`);
  const { change, ...rest } = isPlainObject(item) ? item : { risk: read.risk, tag: read.tag };
  // Marked words that stood where the ways would were the leaning, and no change.
  const spoken = change === undefined || (leaning !== undefined && !Object.hasOwn(rest, 'leaning')) ? {} : { change };
  return { ...rest, ...spoken, ...(leaning === undefined ? {} : { leaning }), ways: same.ways, choice: same.choice };
}

/**
 * The choices this step holds that the sent `risks` leave out, to stand after
 * the items sent: a choice is the person's to settle, and a list rewritten
 * without it settles nothing. An item of the same name under any tag counts as
 * the choice sent. `closing` is null, or, for a step that ran again and closes
 * in this write, `{marked, leftOut}`: the names its documents mark, and a list.
 * There an answered choice no document marks is let go, since its answer stands
 * on the record, and an open one no document marks is added to `leftOut` as
 * `{node, choice, question}` in place of its note.
 */
function leftOutChoices(risks, node, held, notes, closing = null) {
  const kept = choicesIn(held);
  if (kept.length === 0) return [];
  const sent = new Set((Array.isArray(risks) ? risks : []).flatMap(choiceNamesOf));
  return kept.filter(({ read }) => !sent.has(read.choice)).flatMap(({ item, read }) => {
    const dropped = closing !== null && !choiceNamesOf(item).some(name => closing.marked.has(name));
    if (dropped && Object.hasOwn(item, 'answer')) return [];
    if (dropped && item.left_open !== true) closing.leftOut.push({ node, choice: read.choice, question: read.risk });
    else notes?.push(`kept the choice "${read.risk}" in node_summaries.${node}.risks, which this write left out`);
    return [storedChoice(item, read, read.tag)];
  });
}

/**
 * One `choice-left-out` warning for each choice in `leftOut` (`leftOutChoices`)
 * that nothing in this write answered: it was kept, and how the step answers,
 * rewords or closes it. A choice several steps left out is named once.
 */
function warnLeftOut(doc, leftOut, writeWarnings) {
  if (leftOut.length === 0) return;
  const open = new Set(runChoices(typedOf(doc)).filter(each => each.state === 'unanswered').flatMap(each => [each.choice, ...each.names]));
  const told = new Set();
  for (const { node, choice, question } of leftOut) {
    if (!open.has(choice) || told.has(choice)) continue;
    told.add(choice);
    writeWarnings.push(`choice-left-out:${node} — node_summaries.${node}.risks leaves out the choice "${question}", which nobody has answered, so it is kept and still asked. `
      + `If the person answered it and no step holds that answer yet, record it with question_id: ${choice}. If its question was reworded, send the new wording with choice: ${choice}. `
      + `If it no longer matters, send ${JSON.stringify({ risk: question, tag: 'followup', choice })}, or tag it tradeoff where the work already settled it`);
  }
}

/** The choices the step's documents of kind `document` mark, as `readDocument` gives them; none when none can be read. */
function documentChoices(doc, runDir, nodeId) {
  try {
    const typed = typedOf(doc);
    const kinds = runDir === null ? null : documentKindsOfRun(typed, runDir);
    if (kinds === null) return [];
    return documentsOnDisk(typed, kinds, runDir, nodeId).filter(each => each.kind === 'document').flatMap(each => readDocument(each.text).choices);
  } catch {
    return [];
  }
}

/** The names of the choices the step's documents of kind `document` mark; empty when none can be read. */
function documentChoiceNames(doc, runDir, nodeId) {
  return new Set(documentChoices(doc, runDir, nodeId).map(each => each.choice));
}

/**
 * `risks` with each item open again that calls a choice resolved which only
 * `copies` settle, answers no person gave (`copiedStamp`): named by the copy's
 * `question_id` or `choice`, or by its question's words. An item that still holds its ways
 * is left to `reconcileChoices`; one without them takes them from the line the
 * step's documents mark (`marked`), so the next checkpoint can ask it, and
 * where none marks it stays an open risk. Null when there is no such item.
 */
function reopenedByCopies(risks, copies, marked) {
  if (!Array.isArray(risks)) return null;
  const names = new Set(copies.flatMap(item => [item.question_id, item.choice, choiceName(decisionOf(item)?.question ?? '')]));
  let changed = false;
  const out = risks.map(item => {
    const read = riskOf(item);
    if (read === null || read.tag !== 'resolved' || read.ways || !choiceNamesOf(item).some(name => names.has(name))) return item;
    changed = true;
    const { answer: _answer, ...rest } = isPlainObject(item) ? item : { risk: read.risk };
    const own = choiceNamesOf(item);
    const line = marked().find(each => own.includes(each.choice));
    return line === undefined ? { ...rest, tag: 'open' } : storedChoice(rest, { risk: line.question, ways: line.ways, choice: line.choice, leaning: line.leaning }, 'open');
  });
  return changed ? out : null;
}

/**
 * The lift: for each step this write completes, a choice marked in one of its
 * documents of kind `document` that its summary does not hold is added to the
 * step's `risks`, as an open, well-formed choice with a note. It is not added
 * when the step holds that name under any tag, by its own words or its `choice`,
 * or holds a person's answer to the same question (its words, or `question_id`
 * equal to the name); a decision the run took itself is no such answer. One the
 * run already holds a person's answer to is added as answered, one the step sent
 * under the mark in a form that does not read takes that item's place, and one left
 * open as left open (`settlements`). A step with no summary, a missing or unreadable document
 * and a definition that cannot be read add nothing, and the write lands.
 *
 * A step that gets an open choice this way while its summary holds a person's
 * answer that names no choice its documents mark, by `question_id` or by the
 * question's words, gets one `choice-answer-unnamed:<node>` warning naming
 * each choice left open (`unnamedAnswerWarning`). They stay open and the next
 * checkpoint asks them: nothing shows that the answer was given to one.
 *
 * A choice the step holds takes the leaning its document gives it now
 * (`leaningOfDocument`), unless this write sent one (`leanings`, as
 * `sentChoices` gathers them): one kept from an earlier copy, or from before the
 * step ran again, is not what the step says today.
 */
function liftChoices(doc, before, runDir, changed, notes, writeWarnings = [], leanings = new Set()) {
  try {
    const typed = typedOf(doc);
    const nodes = isPlainObject(typed.workflow?.nodes) ? typed.workflow.nodes : {};
    const summaries = isPlainObject(typed.node_summaries) ? typed.node_summaries : {};
    const ids = Object.keys(nodes).filter(id => isPlainObject(nodes[id]) && nodes[id].status === 'completed'
      && before[id] !== 'completed' && isPlainObject(summaries[id]));
    if (!ids.length) return;
    const documentsOf = documentsOfRun(typed, runDir);
    const known = knownChoices(typed);
    const settle = settlements(typed);
    for (const id of ids) {
      const summary = summaries[id];
      const risks = Array.isArray(summary.risks) ? [...summary.risks] : [];
      const names = new Set(risks.flatMap(choiceNamesOf));
      const answered = (Array.isArray(summary.decisions) ? summary.decisions : [])
        .filter(item => (decisionOf(item)?.by ?? item?.by) === 'operator');
      let added = false;
      // What the step's documents mark, by name and by words, and the choices this write leaves open.
      const markedNames = new Set();
      const markedKeys = new Set();
      const leftOpen = [];
      for (const each of documentsOf(id)) {
        if (each.kind !== 'document') continue;
        for (const choice of readDocument(each.text).choices) {
          const name = knownName(known, choice);
          markedNames.add(name).add(choice.choice);
          markedKeys.add(choiceKey(choice.question));
          if (choice.tag !== 'open') continue;
          const key = choiceKey(choice.question);
          // The step's own copy of the choice, marked and not readable as one.
          const unread = risks.findIndex(item => markedChoice(item)?.malformed && choiceKey(markedQuestion(item) ?? '') === key);
          const person = answered.some(item => item.question_id === name || item.question_id === choice.choice || askedKey(decisionOf(item)?.question) === key);
          if (names.has(name) || names.has(choice.choice) || person) {
            if (unread >= 0) {
              risks.splice(unread, 1);
              added = true;
            }
            const own = risks.findIndex(item => riskOf(item)?.ways && choiceNamesOf(item).some(each => each === name || each === choice.choice));
            const said = `${id}\n${name}`;
            const taken = own < 0 || person || leanings.has(said) ? null : leaningOfDocument(risks[own], choice, id, writeWarnings);
            if (choice.leaning) leanings.add(said);
            if (taken !== null) {
              risks[own] = taken;
              if (taken.leaning) notes.push(`took the leaning of the choice "${riskOf(taken).risk}" from ${each.path}, which says it now`);
              added = true;
            }
            continue;
          }
          names.add(name);
          // A later copy in the same words joins this name.
          known.set(choice.choice, name);
          const settlement = settle(name, [choice.question], choice.ways, [choice.choice]);
          const { leaning, leaningFault } = sentLeaning({}, { ways: choice.ways, leaning: choice.leaning }, choice, earlierCopy(name, summary.risks, () => typed));
          if (leaning) leanings.add(`${id}\n${name}`);
          if (leaningFault && settlement === null) warnLeaning(id, choice.question, leaningFault, writeWarnings);
          const stored = storedChoice(null, { risk: choice.question, ways: choice.ways, choice: name, leaning }, 'open');
          risks.splice(unread < 0 ? risks.length : unread, unread < 0 ? 0 : 1, settlement === null ? stored : settledChoice(stored, settlement));
          if (settlement === null) {
            leftOpen.push({ question: choice.question, name });
            warnBareWays(id, choice.question, choice.ways, writeWarnings);
            warnDoubtfulWays(id, choice.question, choice.ways, writeWarnings);
          }
          notes.push(settlement === null ? `added to ${id}'s open items the choice "${choice.question}", marked in ${each.path}`
            : `${each.path} repeats the choice "${choice.question}", ${settledWords(settlement)} in node_summaries.${id}.risks`);
          added = true;
        }
      }
      if (!added) continue;
      if (leftOpen.length) notePlainPoints(id, risks, settle, notes);
      const unnamed = answered.some(item => !markedNames.has(item.question_id) && !markedKeys.has(askedKey(decisionOf(item)?.question)));
      if (leftOpen.length && unnamed) {
        const warning = unnamedAnswerWarning(id, leftOpen);
        if (!writeWarnings.some(each => each.startsWith(`choice-answer-unnamed:${id} `))) writeWarnings.push(warning);
      }
      doc.set(['node_summaries', id], block(id, { ...structuredClone(summary), risks }, 2));
      if (!changed.includes(`node_summaries.${id}`)) changed.push(`node_summaries.${id}`);
    }
  } catch {
    // A document or definition that cannot be read adds nothing.
  }
}

/** What of the run's check a point of step `id` is read against, with the verification block this very write sends laid over the recorded one. */
function checkOf(typed, patch, id = null) {
  const sent = isPlainObject(patch?.verification_context) ? patch.verification_context : {};
  const context = { ...(isPlainObject(typed.verification_context) ? typed.verification_context : {}), ...sent };
  const node = id ?? (typeof context.node === 'string' ? context.node : null);
  // A check that goes on after a send-back takes up the numbers it gave before; one begun anew starts at its first cycle again.
  return { node, cycle: context.cycle, goesOn: Number.isInteger(context.cycle) && Number.isInteger(context.reverify_count) && context.cycle - context.reverify_count > 1, findings: findingsIn({ verification_context: context }), summary: node === null ? undefined : typed.node_summaries?.[node] };
}

/** The points the check in step `id` closed its verdict with (`open-points.mjs`), named. */
function checkedPoints(typed, patch, id, runDir) {
  const check = checkOf(typed, patch, id);
  const points = openPointsOf({ runDir, node: id, attempt: attemptOf(typed.workflow?.nodes?.[id]), cycle: check.cycle });
  return namedPoints(points, { ...check, recorded: openWords(typed) });
}

/** A fix's `finding` that gives an issue by its number alone. */
const FINDING_NUMBER = /^(?:#|finding[- ]|issue )?([1-9]\d*)$/i;

/** Give each fix the check's step names by an issue's number alone that issue's words: a person reads what was wrong, never a number. */
function nameFixes(doc, patch, notes) {
  const typed = typedOf(doc);
  const { node: id, findings } = checkOf(typed, patch);
  if (id === null || !Array.isArray(patch.node_summaries?.[id]?.fixes_applied)) return;
  let named = 0;
  const fixes = typed.node_summaries[id].fixes_applied.map(fix => {
    const number = isPlainObject(fix) ? FINDING_NUMBER.exec(oneLine(fix.finding))?.[1] : undefined;
    const words = oneLine(findings.get(Number(number))?.description);
    if (words === '') return fix;
    named += 1;
    return { ...fix, finding: words };
  });
  if (named === 0) return;
  doc.set(['node_summaries', id], block(id, { ...structuredClone(typed.node_summaries[id]), fixes_applied: fixes }, 2));
  notes.push(`${named} of ${id}'s fixes named an issue by its number and now ${named === 1 ? 'says' : 'say'} what was wrong, in the issue's words`);
}

/** The question a person accepted the issue of a check's `point` under, by a plain acceptance that stands, or undefined. */
function acceptedUnder({ finding, accepted: cited }, { summary, findings, step, answers }) {
  const issue = finding === undefined ? undefined : findings.get(finding);
  if (issue === undefined || issue.fixed === true) return undefined;
  const found = [...(cited === undefined ? [] : [acceptance(issue, { summary, findings, step, cited })]), acceptance(issue, { summary, findings, step })].find(({ stands }) => stands);
  const question = found?.item.question_id;
  return answers.get(question)?.accepts ? question : undefined;
}

/** The most earlier open points a note names. */
const EARLIER_NAMED = 10;

/**
 * `accepted` on the risks a person accepted: the id of the question whose
 * latest answer in that step, a person's, is the acceptance (`acceptances`).
 * The writer alone says it. One a patch claims and no answer bears out is
 * dropped and the risk is open again, never read as accepted. On the step of
 * the check an issue is accepted by the rules of `acceptance`, so an answer
 * that settles none of its open issues marks nothing.
 *
 * A step that ends with an accepted answer none of its risks names gets the
 * trade-off in the question's words, with a note: the engine never pairs the
 * two by likeness. A step that is a sub-run keeps what the hand-off brought.
 */
function takeAccepted(doc, patch, { before, adopts }, runDir, changed, notes, held, claimed) {
  const typed = typedOf(doc);
  const nodes = isPlainObject(typed.workflow?.nodes) ? typed.workflow.nodes : {};
  const check = checkOf(typed, patch);
  const raised = raisedAnew(typed, patch, before, held);
  const accepting = Object.keys(typed.node_summaries ?? {}).filter(id => acceptedIn(typed.node_summaries[id]).length > 0);
  for (const id of new Set([...Object.keys(patch.node_summaries ?? {}), ...Object.keys(patch.nodes ?? {}), ...accepting])) {
    const summary = typed.node_summaries?.[id];
    if (!isPlainObject(summary) || !isPlainObject(nodes[id]) || (nodes[id].kind === 'gate' && !Array.isArray(summary.risks))) continue;
    const sent = Array.isArray(summary.risks) ? summary.risks : [];
    const drop = (item, index, question, tag) => {
      const giver = (Array.isArray(summary.decisions) ? summary.decisions : []).findLast(each => isPlainObject(each) && each.question_id === question && !byPerson(each) && !isChangeRecord(each));
      const way = giver === undefined ? '' : `. Its answer is recorded ${isPlainObject(giver.actor) ? `as given by ${giver.actor.id ?? giver.answered_by}, who is no person` : 'without who gave it'}. ${ASK_ANEW}`;
      claimed.push({ at: notes.length, node: id, question, read: riskOf(item) });
      notes.push(`dropped accepted ${JSON.stringify(question)} of node_summaries.${id}.risks[${index}]: no standing answer of a person to that question accepts it${tag === 'open' ? ', so it stays open' : ''}${way}`);
      const { accepted: _claimed, ...rest } = item;
      return tag === 'open' ? openAgain(item, readings(typed)) : { ...rest, tag };
    };
    // An acceptance the run held before this write ends when its step is sent back, and when another step raises the point anew.
    const over = item => {
      const read = pointOf(item);
      if (read?.accepted === undefined || adopts === id || !acceptedIn(held?.[id]).some(each => each.accepted === read.accepted && sameMatter(each, read))) return null;
      if (nodes[id].status === 'pending') return `${id} was sent back, so the acceptance under ${read.accepted} is an earlier attempt's. It is asked about once ${id} has run again`;
      const by = raised.find(each => each.id !== id && sameMatter(each.read, read))?.id;
      return by === undefined ? null : `${by} raises the point anew in this write, after it was accepted under ${read.accepted}`;
    };
    // The other step that holds the point `read` open and may have raised it after the answer `item` was given: one the
    // step held already, whose acceptance does not stand or ends in this write. Undefined for a new answer.
    const openSince = ({ item }, read) => {
      const was = isPlainObject(held?.[id]) ? acceptances(held[id]).get(item.question_id)?.item : undefined;
      if (was === undefined || isAnew(item, was)) return undefined;
      const stood = acceptedIn(held[id]).some(each => each.accepted === item.question_id);
      return (stood ? raised.map(each => ({ node: each.id, risk: each.read })) : readings(typed))
        .find(({ node, risk }) => node !== id && isToSettle(risk) && (sameMatter(risk, read) || namesPoint(item, risk, [], { loose: true })))?.node;
    };
    // Such an answer takes no point's name by the words alone: the note below asks for the name.
    const tiedByWords = (item, answer) => {
      const now = patch.node_summaries?.[id]?.risks;
      return Array.isArray(now) && item.point !== undefined && !now.some(each => isPlainObject(each) && each.point === item.point) && openSince(answer, riskOf(item)) !== undefined;
    };
    let risks;
    if (nodes[id].kind === 'workflow') {
      const had = isPlainObject(held?.[id]) && Array.isArray(held[id].risks) ? held[id].risks.map(riskOf) : [];
      risks = sent.map((item, index) => {
        if (!isPlainObject(item) || item.accepted === undefined || adopts === id) return item;
        return over(item) === null && had.some(each => each?.accepted === item.accepted && each.risk === riskOf(item)?.risk) ? item : drop(item, index, item.accepted, item.tag === 'tradeoff' ? 'open' : item.tag);
      });
    } else {
      // One given in an earlier attempt of the step accepts nothing in this one.
      const given = [...acceptances(summary)];
      const answers = new Map(given.filter(([, { item }]) => isNow(item, nodes[id])));
      const earlier = new Set(given.filter(([question, { accepts }]) => accepts && !answers.has(question)).map(([question]) => question));
      const accepts = question => answers.get(question)?.accepts === true;
      const findings = id === check.node ? check.findings : new Map();
      const points = id === check.node ? checkedPoints(typed, patch, id, runDir) : [];
      const under = new Map([...findings.keys()].map(number => [number, acceptedUnder(points.find(point => point.finding === number) ?? { finding: number }, { summary, findings, step: nodes[id], answers })]));
      // An issue nobody accepted may be the one an answer was about: such an answer speaks for no other risk.
      const unsettled = [...findings.values()].some(issue => issue.fixed !== true && under.get(issue.id) === undefined);
      const settling = new Set([...under.values()].filter(Boolean));
      risks = sent.map((item, index) => {
        if (!isPlainObject(item)) return item;
        const read = riskOf(item);
        const claimed = item.accepted === undefined || item.accepted === null ? undefined : item.accepted;
        const issue = findingOf(read?.point, findings);
        const question = read?.tag !== 'tradeoff' ? undefined : issue !== null ? under.get(issue.id) : accepts(claimed) && (settling.has(claimed) || !unsettled) ? claimed : undefined;
        const ended = read?.tag !== 'tradeoff' || claimed === undefined ? null : over(item) ?? (question === undefined && earlier.has(claimed) ? `nothing tells the answer under ${claimed} from the one given in an earlier attempt of ${id}` : null);
        if (ended !== null) {
          notes.push(`recorded node_summaries.${id}.risks[${index}] as open: ${ended}${nodes[id].status === 'pending' ? '' : '. Ask again under a new id where the risk is still to be left as it is'}`);
          return openAgain(item, readings(typed));
        }
        if (question !== undefined) {
          const { point: _tied, ...untied } = item;
          return { ...(tiedByWords(item, answers.get(question)) ? untied : item), accepted: question };
        }
        if (claimed === undefined) return item;
        return drop(item, index, claimed, item.tag === 'tradeoff' ? 'open' : item.tag);
      });
      risks = acceptedOnce(risks, id, summary, findings, notes);
      const speaking = Object.hasOwn(patch.node_summaries ?? {}, id) || before[id] !== 'completed';
      if (nodes[id].status === 'completed' && speaking) {
        for (const [question, { item, accepts: plain }] of answers) {
          if (risks.some(each => riskOf(each)?.accepted === question)) continue;
          if (!plain) {
            claimed.push({ at: notes.length, node: id, question });
            notes.push(`the answer under ${question} on ${id}, "${clipWords(oneLine(item.answer), QUOTED_DECISION)}", says more than that the risk is accepted, so the risk stays open. Ask again with the option accept-risk where the person means to leave it`);
            continue;
          }
          if (settling.has(question)) continue;
          if (unsettled) {
            claimed.push({ at: notes.length, node: id, question });
            notes.push(`a person accepted a risk under ${question} on ${id}, and it names no open issue of the check, so none is taken for accepted: ask again with the issue's title in the question where one was meant`);
            continue;
          }
          const title = titleOfAsked(item);
          const same = risks.findIndex(each => isPlainObject(each) && riskOf(each)?.tag === 'tradeoff' && itemKey(each.risk) === itemKey(title));
          const since = openSince({ item }, { risk: title });
          if (since !== undefined) {
            notes.push(`a person accepted "${clipWords(title, QUOTED_DECISION)}" under ${question} on ${id}, and ${since} lists it as open and may have raised it since, so it is not taken for accepted. `
              + `Where the answer was given after that, send the risk as a tradeoff with "accepted": "${question}"; otherwise ask again under a new id`);
            continue;
          }
          if (same !== -1) {
            risks[same] = { ...risks[same], accepted: question };
            continue;
          }
          // The step's own word on that risk stands: settled since, or still open.
          const own = risks.findIndex(each => pointOf(each) !== null && itemKey(pointOf(each).risk) === itemKey(title));
          // Of a marked point the record says what became of it.
          const recorded = openNamed(typed, item).length > 0 || (own !== -1 && isMarked(risks[own]));
          if (own !== -1 && !recorded && isToSettle(pointOf(risks[own]))) {
            notes.push(`a person accepted "${clipWords(title, QUOTED_DECISION)}" under ${question} on ${id}, and node_summaries.${id}.risks[${own}] says it is open, so it stays open. Where it is left as it is, send that item as a tradeoff with "accepted": "${question}"`);
          }
          if (recorded || (own !== -1 && pointOf(risks[own]).tag !== 'followup')) continue;
          risks.push({ risk: title, tag: 'tradeoff', accepted: question });
          notes.push(`added to ${id}'s items the risk a person accepted under ${question}, "${title}", which none of its risks names. Where one of the step's own items is that risk, `
            + `send node_summaries.${id}.risks again with "accepted": "${question}" on that item, or the person is shown it twice`);
        }
        // Of a marked point the record prints the question.
        const used = Object.values({ ...typed.node_summaries, [id]: summary }).flatMap(each => [each?.decisions].flat()).map(item => item?.question_id);
        const askedAnew = open => (open.length === 0 ? '' : ` Before the checkpoint, ${open.map(({ name, words }) => askAbout(name ?? pointName({ risk: words, change: null }), [{ words }], id, used).text).join('; and ')}`);
        const ended = before[id] === 'completed' ? null : endedAcceptance(withOpenPoints({ ...typed, node_summaries: { ...typed.node_summaries, [id]: { ...summary, risks } } }, id), { step: nodes[id], findings });
        if (ended !== null) notes.push(`the checkpoint after ${id} says: ${ended.text}${askedAnew(ended.open.filter(each => !isRecorded(typed, each.name)))}`);
        const unnamed = risks.map(riskOf).filter(read => read?.accepted !== undefined && read.point === undefined);
        const elsewhere = unnamed.length ? openElsewhere({ ...typed, node_summaries: { ...typed.node_summaries, [id]: { ...summary, risks } } }, id) : [];
        // Of a marked point the record says it.
        const plain = elsewhere.filter(read => !isRecorded(typed, read.point));
        const listed = reads => `${reads.slice(0, EARLIER_NAMED).map(read => `"${clipWords(read.risk, QUOTED_DECISION)}" (${read.point})`).join(', ')}${reads.length > EARLIER_NAMED ? ` and ${reads.length - EARLIER_NAMED} more` : ''}`;
        const questions = [...new Set(unnamed.map(read => read.accepted))].join(' or ');
        if (plain.length) {
          notes.push(`still open from earlier steps: ${listed(plain)}. `
            + `Where one of them is the risk accepted under ${questions}, send node_summaries.${id}.risks again with that name as the accepted item's point, or it is still shown as open`);
        }
      }
    }
    if (JSON.stringify(risks) === JSON.stringify(sent)) continue;
    doc.set(['node_summaries', id], block(id, { ...structuredClone(summary), risks }, 2));
    if (!changed.includes(`node_summaries.${id}`)) changed.push(`node_summaries.${id}`);
  }
}

/** What an answered findings question was about: its text less what the engine adds to a finding's title. */
function titleOfAsked(item) {
  const asked = oneLine(item.question ?? '');
  return (asked.endsWith(FINDING_ASK) ? asked.slice(0, -FINDING_ASK.length) : asked).trim() || `The risk asked about under ${item.question_id}`;
}

/**
 * `risks` of the step `id` with each acceptance speaking for one risk: a second
 * item that claims the same answer is open, with a note. It is the one the
 * question names, else the first. An issue of the check is judged by the rules
 * of `acceptance`, where one answer may cover several, and any the question names was read by the person.
 */
function acceptedOnce(risks, id, summary, findings, notes) {
  const reads = risks.map(pointOf);
  const others = reads.filter(read => read !== null);
  const asked = question => summary.decisions.filter(item => item?.question_id === question);
  const named = read => asked(read.accepted).some(item => namesPoint(item, read, others, { loose: true }));
  const speaks = question => reads.findIndex(read => read?.accepted === question && (findingOf(read.point, findings) !== null || named(read)));
  return risks.map((item, index) => {
    const read = reads[index];
    if (read === null || read.accepted === undefined || findingOf(read.point, findings) !== null || named(read)) return item;
    const by = speaks(read.accepted);
    const first = by === -1 ? reads.findIndex(each => each?.accepted === read.accepted) : by;
    if (first === index || (sameMatter(reads[first], read) && (read.point === undefined || reads[first].point === undefined || read.point === reads[first].point))) return item;
    notes.push(`recorded node_summaries.${id}.risks[${index}] as open: the answer under ${read.accepted} accepts one risk, "${clipWords(reads[first].risk, QUOTED_DECISION)}". Ask about this one on its own`);
    const { accepted: _claimed, ...rest } = item;
    return { ...rest, tag: 'open' };
  });
}

/** The risks `summary` holds as accepted. */
const acceptedIn = summary => (Array.isArray(summary?.risks) ? summary.risks : []).map(pointOf).filter(read => read?.accepted !== undefined);

/**
 * The points this write raises, `{id, read}`: each a step sends as still to be
 * settled while it runs, or in other words than it held. A finished step that
 * sends its list once more to mend one line raises nothing else.
 */
function raisedAnew(typed, patch, before, held) {
  return Object.keys(patch.node_summaries ?? {}).filter(id => Object.hasOwn(patch.node_summaries[id] ?? {}, 'risks')).flatMap(id => {
    const had = before[id] === 'completed' && Array.isArray(held?.[id]?.risks) ? held[id].risks.map(item => JSON.stringify(item)) : [];
    const risks = typed.node_summaries?.[id]?.risks;
    return (Array.isArray(risks) ? risks : []).filter(item => !had.includes(JSON.stringify(item))).map(item => ({ id, read: pointOf(item) })).filter(({ read }) => read !== null && isToSettle(read));
  });
}

/** The points steps other than `id` recorded and nobody has read as anything but open since. */
function openElsewhere(typed, id) {
  const reads = Object.entries(asShown(typed).node_summaries).flatMap(([node, entry]) => (Array.isArray(entry?.risks) ? entry.risks : []).map(item => ({ node, read: riskOf(item) }))).filter(({ read }) => read?.point && !read.ways);
  const last = new Map(reads.filter(({ node, read }) => node !== id && read.tag === 'open').map(({ read }) => [read.point, read]));
  for (const { read } of reads) if (read.tag !== 'open') last.delete(read.point);
  return [...last.values()];
}

/**
 * What the check said its open points hold up, put on the risks of the step
 * that ran it, when this write completes that step, sends its risks anew or
 * brings its first summary. The check's word stands over the session's, field
 * by field; what it leaves out leaves the session's own. A risk is a point's by
 * its name in `point`, or by exactly its words, never by likeness.
 *
 * A point no risk of the step names is added as an open one, in the check's
 * words and with a note: a line too many is mended, a lost point is not. One a
 * person accepted is added as a trade-off. Not added is one fixed since, and one a step settled under its name.
 * The write that closes the step says how many of its open points say what they
 * hold up, none included.
 */
function takeOpenPoints(doc, patch, before, runDir, changed, notes, held = {}) {
  const typed = typedOf(doc);
  const { node: id, findings, summary } = checkOf(typed, patch);
  if (id === null || !isPlainObject(summary) || typed.workflow?.nodes?.[id]?.status !== 'completed') return;
  const closing = before[id] !== 'completed';
  const summaryPatch = patch.node_summaries?.[id];
  if (!closing && !(isPlainObject(summaryPatch) && (Object.hasOwn(summaryPatch, 'risks') || !Object.hasOwn(summary, 'risks')))) return;
  const sent = Array.isArray(summary.risks) ? summary.risks : oneLine(summary.risks) === '' ? [] : [summary.risks];
  const step = typed.workflow.nodes[id];
  const attempt = attemptOf(step);
  const points = checkedPoints(typed, patch, id, runDir);
  // Risks this write did not send, on a step run again, are the last attempt's:
  // of what this check speaks of, its word replaces theirs, and what it fixed is over.
  const old = points.length > 0 && !(isPlainObject(summaryPatch) && Object.hasOwn(summaryPatch, 'risks')) && attemptOf(typed.workflow.nodes[id]) > 1;
  const spoken = new Set(points.map(point => point.name));
  const risks = !old ? [...sent] : sent.filter(item => {
    const read = riskOf(item);
    return !(read?.tag === 'open' && namesFinding(read.point) && findingOf(read.point, findings)?.fixed === true);
  }).map(item => {
    if (!isPlainObject(item) || !spoken.has(riskOf(item)?.point) || markedChoice(item) !== null) return item;
    return Object.fromEntries(Object.entries(item).filter(([key]) => key !== 'left' && !RISK_WEIGHT_KEYS.includes(key)));
  });
  // Nothing recorded before the check ended settles what it leaves open.
  const settled = new Set((closing ? [] : Object.values(typed.node_summaries)).flatMap(entry => (Array.isArray(entry?.risks) ? entry.risks : []))
    .map(riskOf).filter(risk => risk?.point && risk.tag !== 'open' && !(risk.tag === 'later' && risk.step === id)).map(risk => risk.point));
  const added = [];
  const answers = acceptances(summary);
  // The question each point was accepted under, for a risk that names the question and not the point.
  const under = new Map(points.map(point => [point.name, acceptedUnder(point, { summary, findings, step, answers })]));
  const only = question => [...under.values()].filter(each => each === question).length === 1;
  for (const { name, risk, change, mark, finding, earlier, accepted: cited } of points) {
    const issue = finding === undefined ? null : findings.get(finding);
    // An answer given after the check ended can have changed the acceptance it cites or taken it back.
    const { stands, lost } = cited === undefined ? {} : acceptance(issue, { summary, findings, step, cited });
    const taken = issue !== null && acceptance(issue, { summary, findings, step }).stands;
    const accepted = cited !== undefined && (stands || taken);
    const own = risks.map((item, index) => ({ index, read: riskOf(item) })).filter(({ read }) => read !== null && !read.ways
      && (read.point === name || (!(namesFinding(read.point) && read.point !== name) && itemKey(read.risk) === itemKey(risk))
        // The answer's id alone says too little of a marked risk: in other words and without the name, it is a risk of its own.
        || (read.accepted !== undefined && !namesFinding(read.point) && !isMarked(read) && read.accepted === under.get(name) && only(read.accepted))));
    for (const { index, read } of own) {
      // The check leaves it open and says what it holds up: only a person's answer takes it off the list. One
      // that can wait for a later step of this run stays with that step.
      const critical = issue?.severity === 'critical';
      const reopened = read.tag !== 'open' && read.tag !== 'stop' && !accepted && !taken && (critical || lost !== undefined || mark.holds !== undefined)
        && (read.tag !== 'later' || critical || mark.holds === 'now');
      if (reopened) notes.push(`"${risk}" (${name}) is open on ${id}, not ${read.tag}: ${lost !== undefined ? lost
        : `the check leaves it open${critical ? ' and it is critical' : ' and says what it holds up'}, and no recorded answer of a person accepts it by name`}`);
      if ((read.tag !== 'open' && !reopened) || markedChoice(risks[index]) !== null) continue;
      const item = isPlainObject(risks[index]) ? Object.fromEntries(Object.entries(risks[index]).filter(([key]) => !(reopened && ['step', 'proof', 'answered', 'no_choice'].includes(key)))) : { risk: read.risk, tag: read.tag, ...(read.change === null ? {} : { change: read.change }) };
      risks[index] = { ...item, ...(reopened ? { tag: 'open' } : {}), ...(finding === undefined && item.point ? {} : { point: name }), ...mark, ...(mark.harm === undefined ? {} : { harm: stronger(read.harm, mark.harm) }) };
    }
    // A trade-off that names only its question gets the point's name; an earlier point's name stays.
    for (const { index, read } of own) if (read.accepted !== undefined && read.point === undefined) risks[index] = { ...risks[index], point: name };
    // One accepted since is listed like any other, where the answer is a plain acceptance.
    // An earlier point keeps its place on the record, which takes what the check says of it.
    if (own.length || earlier || settled.has(name) || (taken && !accepted && under.get(name) === undefined)) continue;
    risks.push({ risk, tag: accepted || taken ? 'tradeoff' : 'open', ...(change === undefined ? {} : { change }), point: name, ...mark });
    if (closing || ![held[id]?.risks ?? []].flat().some(item => riskOf(item)?.point === name)) added.push(`"${risk}" (${name})`);
  }
  const weighted = sentWeights(risks, id, () => typed, findings, notes);
  if (added.length) {
    notes.push(`added to ${id}'s items ${added.length === 1 ? 'the point' : 'the points'} ${added.join(', ')}, which the check named. `
      + 'Nothing to send: each is listed by itself, or on one line with those of the same cause');
  }
  if (closing) {
    const open = weighted.map(item => ({ read: riskOf(item), marked: markedChoice(item) })).filter(({ read, marked }) => read !== null && read.tag === 'open' && !read.ways && marked === null);
    const said = open.filter(({ read }) => read.holds !== undefined).length;
    if (open.length) notes.push(`${said === 0 ? 'none' : said} of the ${open.length} open ${open.length === 1 ? 'point' : 'points'} of ${id} ${said === 1 ? 'says' : 'say'} what ${said === 1 ? 'it holds' : 'they hold'} up`);
  }
  // A marked point of the attempt before that neither this check nor the risks sent speak of is gone by silence.
  const heard = new Set([...spoken, ...weighted.map(item => riskOf(item)?.point).filter(Boolean), ...weighted.map(item => itemKey(riskOf(item)?.risk ?? ''))]);
  const had = isPlainObject(held) && isPlainObject(held[id]) && Array.isArray(held[id].risks) ? held[id].risks : [];
  const silent = closing ? had.map(riskOf).filter(read => read?.tag === 'open' && read.holds !== undefined && !read.ways && !isRecorded(typed, recordedAs(typed.points ?? {}, read))
    && !heard.has(read.point) && !heard.has(itemKey(read.risk)) && findingOf(read.point, findings)?.fixed !== true) : [];
  if (silent.length) {
    notes.push(`${id} no longer lists ${silent.map(read => `"${read.risk}" (${read.point ?? 'no name'})`).join(', ')}, open with what ${silent.length === 1 ? 'it holds' : 'they hold'} up when it ran before, and nothing says what became of ${silent.length === 1 ? 'it' : 'them'}. `
      + `Where one still stands, send node_summaries.${id}.risks again with it`);
  }
  // What the check left behind is read once, as the step closes or gets its first summary: a step closed before is not judged anew.
  const fresh = closing || !Object.hasOwn(summary, 'risks');
  const { cycle, attempt: checked } = isPlainObject(typed.verification_context) ? typed.verification_context : {};
  const told = !fresh ? summary.check_notes ?? []
    : checked !== undefined && Number(checked) !== attempt ? [] : checkNotes({ runDir, node: id, step, cycle, findings, summary });
  if (fresh) notes.push(...told.map(each => `the checkpoint after ${id} says: ${each.text}`));
  if (JSON.stringify(weighted) === JSON.stringify(sent) && JSON.stringify(told) === JSON.stringify(summary.check_notes ?? [])) return;
  const { check_notes: _was, ...rest } = structuredClone(summary);
  doc.set(['node_summaries', id], block(id, { ...rest, risks: weighted, ...(told.length ? { check_notes: told } : {}) }, 2));
  if (!changed.includes(`node_summaries.${id}`)) changed.push(`node_summaries.${id}`);
}

/**
 * What each step whose risks this write changed says of its points, judged item
 * by item (`judged` in `settled-points.mjs`), a checkpoint's own summary too. A
 * step that closes in it is told which of its open points do not say why they
 * are left or what harm they could do.
 */
function judgePoints(doc, patch, out, runDir, changed, notes, before) {
  const typed = typedOf(doc);
  const nodes = isPlainObject(typed.workflow?.nodes) ? typed.workflow.nodes : {};
  const declared = definitionOf(typed, runDir)?.nodes;
  for (const id of frozenIds(nodes)) {
    const summary = typed.node_summaries?.[id];
    if (!isPlainObject(summary) || JSON.stringify(summary.risks ?? null) === JSON.stringify(before[id]?.risks ?? null)) continue;
    const risks = Array.isArray(summary.risks) ? summary.risks : oneLine(summary.risks) === '' ? [] : [summary.risks];
    const adopted = out.adopts === id;
    const artifacts = isPlainObject(declared) && isPlainObject(declared[id]) ? declared[id].outputs?.artifacts : null;
    const kept = judgedPoints(risks, {
      doc: typed, node: id, before, now: typed.node_summaries, summary, findings: ownFindings(typed, patch.verification_context, id), adopted, subrun: nodes[id]?.kind === 'workflow', wordings: read => recordedWords(typed, read), apart: (one, other) => areApart(typed, one, other), notes,
      browser: isPlainObject(artifacts) && Object.values(artifacts).includes(browserReport()),
    });
    const closing = !adopted && nodes[id]?.kind !== 'gate' && nodes[id]?.status === 'completed' && out.before[id] !== 'completed';
    const unsaid = closing ? unsaidNote(kept, id) : null;
    if (unsaid !== null) notes.push(unsaid);
    if (JSON.stringify(kept) === JSON.stringify(risks)) continue;
    doc.set(['node_summaries', id], block(id, { ...structuredClone(summary), risks: kept }, 2));
    if (!changed.includes(`node_summaries.${id}`)) changed.push(`node_summaries.${id}`);
    typed.node_summaries[id] = { ...summary, risks: kept };
  }
}

/**
 * Adds to the record of the marked points what this write says of them
 * (`recordPoints`), once its items are judged; whether it did. The entries the
 * run held stay as they are, or nothing is written.
 */
function keepPoints(doc, patch, { before, adopts }, runDir, changed, notes, held, read, asked) {
  const typed = typedOf(doc);
  const { node, findings, cycle, goesOn } = checkOf(typed, patch);
  const checking = node !== null && before[node] !== 'completed';
  const points = recordPoints(typed, { held, before, sent: patch.node_summaries, adopts, read, asked, notes,
    check: { node, findings, cycle, goesOn, was: findingsIn(typed), points: checking ? checkedPoints(typed, patch, node, runDir) : [] } });
  if (points === null) return false;
  doc.set(['points'], block('points', points, 0));
  const now = typedOf(doc).points;
  if (Object.entries(typed.points ?? {}).some(([name, entries]) => !sameValue(now[name]?.slice(0, entries.length), entries))) {
    throw new Refusal('state-candidate-unsound', 'this write would change what the run recorded of an open point before; nothing was written');
  }
  changed.push('points');
  return true;
}

/** The state's text with `points` as its record of the marked points and nothing else moved, or null where that cannot be. */
export function withPoints(text, points) {
  const doc = new Doc(text.split('\n'));
  const before = parseState(text);
  doc.set(['points'], block('points', points, 0));
  const next = doc.lines.join('\n');
  const { points: written, ...rest } = parseState(next);
  const { points: held, ...kept } = before;
  return sameValue(rest, kept) && Object.entries(held).every(([name, entries]) => sameValue(written[name]?.slice(0, entries.length), entries)) ? next : null;
}

/** Takes back the notes of `claimed` the record speaks against: what the answer was about is closed by it. */
function dropClosed(typed, claimed, notes) {
  const points = isPlainObject(typed.points) ? typed.points : {};
  const closed = ({ node, question, read }) => Object.entries(points).some(([name, entries]) => (!isOpenPoint(typed, name) && entries.some(each => (each.is === 'accepted' || (each.is === 'answer' && each.accepts)) && each.node === node && each.question_id === question))
    || (read !== undefined && read !== null && !isOpenPoint(typed, name) && name === recordedAs(points, read)));
  for (const each of [...claimed].reverse()) if (closed(each)) notes.splice(each.at, 1);
}

/** What the checkpoints that wait for an answer now show (`shownAt`), where this write records an answer given in a person's own words: one typed there is about what they list. */
function askedNow(doc, patch, runDir) {
  if (runDir === null || !doc.has('points') || !Object.values(patch.node_summaries ?? {}).some(each => [each?.decisions].flat().some(item => isPlainObject(item) && speaksOfAccepting(String(item.answer ?? ''))))) return [];
  const typed = typedOf(doc);
  const nodes = isPlainObject(typed.workflow?.nodes) ? typed.workflow.nodes : {};
  const done = id => ['completed', 'skipped'].includes(nodes[id]?.status);
  return Object.keys(nodes).filter(id => nodes[id]?.kind === 'gate' && !done(id) && listOfNeeds(nodes[id]).length > 0 && listOfNeeds(nodes[id]).every(done))
    .map(gate => ({ gate, ...(isTerminalDriver(typed) ? shownAt : wholeShownAt)({ doc: typed, runDir, gate }) }));
}

const listOfNeeds = node => (Array.isArray(node.needs) ? node.needs : []);

/** For each checkpoint of `answering` that is asked before this write, the points on the record its question listed (`listedAt`). */
function listedPoints(doc, answering, runDir) {
  if (answering.length === 0 || runDir === null || !doc.has('points')) return [];
  const typed = typedOf(doc);
  return answering.filter(id => id !== HELD_APPROVAL && typed.workflow?.nodes?.[id]?.kind === 'gate' && typed.workflow.nodes[id].status !== 'completed')
    .map(gate => ({ gate, listed: listedAt({ doc: typed, runDir, gate }) }));
}

/**
 * One note, after a choice was added to the step `id`, for the plain open
 * points it holds beside it: the step may have recorded the same point in its
 * own words, which nothing here can tell. Named are only points nobody has
 * answered, at most three, never a choice, a marked line or a reason to stop.
 */
function notePlainPoints(id, risks, settle, notes) {
  const points = risks.map(item => ({ read: riskOf(item), marked: markedChoice(item) }))
    .filter(({ read, marked }) => read !== null && marked === null && read.tag === 'open' && settle(choiceName(read.risk), [read.risk]) === null)
    .map(({ read }) => `"${read.risk}"`);
  if (points.length === 0) return;
  notes.push(`${id}'s open items also hold ${points.slice(0, 3).join(', ')}${points.length > 3 ? ` and ${points.length - 3} more` : ''}. `
    + `Where one of these asks the same as a choice added here, send node_summaries.${id}.risks again without it, or the person is shown it twice`);
}

/**
 * One note for each choice a document of a step still at work marks and nobody
 * has settled, on a write that sends that step's summary or the run's context
 * block: the words to ask it in and the name its answer goes under, while the
 * step can still ask it. A
 * choice the write's own `question_set` asks already is left out, and so is a
 * step in a run where no question reaches a person. It records nothing, and a
 * document or definition that cannot be read gives no note.
 */
function nameMarkedChoices(doc, patch, before, runDir, notes) {
  try {
    const typed = typedOf(doc);
    const nodes = isPlainObject(typed.workflow?.nodes) ? typed.workflow.nodes : {};
    const sent = isPlainObject(patch.node_summaries) ? patch.node_summaries : {};
    const ids = Object.keys(nodes).filter(id => nodes[id]?.kind !== 'gate' && nodes[id]?.status === 'running' && before[id] === 'running'
      && (patch.context || Object.hasOwn(sent, id)));
    if (!ids.length || !canAsk(typed)) return;
    const documentsOf = documentsOfRun(typed, runDir);
    const inSet = questionSets(typed);
    for (const id of ids) {
      for (const { path: file, question, name } of markedUnasked(typed, documentsOf(id), Object.hasOwn(sent, id) ? sent[id]?.question_set?.questions : [])) {
        notes.push(`${file} marks the choice "${question}". If you ask it, ask it in exactly these words${inSet
          ? ', under an id of this step; in other words the next checkpoint asks it again'
          : ` and record its answer with question_id: ${name}; under another id and in other words the next checkpoint asks it again`}`);
      }
    }
  } catch {
    // Nothing can be read, so there is nothing to name.
  }
}

/**
 * The warning for a step whose person's answer names no choice its documents
 * mark, while `open` — `{question, name}` each — stay open: it names each one,
 * and that the next checkpoint asks it, with nothing to write until then.
 */
function unnamedAnswerWarning(node, open) {
  const listed = open.map(({ question, name }) => `"${question}" (choice: ${name})`);
  const them = listed.length > 1 ? `the choices ${listed.slice(0, -1).join(', ')} and ${listed.at(-1)} stay open` : `the choice ${listed[0]} stays open`;
  return `choice-answer-unnamed:${node} — ${node} recorded a person's answer that names no choice its documents mark, so ${them}. `
    + `Write nothing for ${open.length > 1 ? 'them' : 'it'}: the next checkpoint asks ${open.length > 1 ? 'them' : 'it'}, and an answer is never recorded a second time under another name`;
}

/**
 * The typed fields of a summary entry, held to their vocabularies.
 *
 * Every one is optional and strings stay valid in both lists, so a run written
 * before the fields existed passes untouched. What is refused is a typed value
 * no reader knows: a `by` or a risk `tag` outside its set would be read as the
 * conservative default — the analysis, an open item — and so would silently
 * credit or file the item wrongly. `triage` is reserved and taken as written.
 */
function assertItems(at, entry) {
  const refuse = (where, value, allowed) => {
    throw new Refusal('state-summary-item-invalid',
      `${at}.${where} is ${JSON.stringify(value)}, which is not ${allowed}. Nothing was written. `
      + 'Correct that value and send the write again; every other field may stay as it was');
  };
  if (Object.hasOwn(entry, 'headline')) {
    const headline = entry.headline;
    if (typeof headline !== 'string' || headline.trim() === '' || /[\r\n]/.test(headline) || [...headline].length > HEADLINE_MAX) {
      refuse('headline', headline, `one non-empty sentence on one line, at most ${HEADLINE_MAX} characters`);
    }
  }
  // Unlike a headline, an outcome title is never fitted: it is a name a driver
  // shows as written, so one that spans lines or runs long is refused.
  if (Object.hasOwn(entry, 'outcome_title')) {
    const title = entry.outcome_title;
    if (typeof title !== 'string' || title.trim() === '' || /[\r\n]/.test(title) || [...title].length > OUTCOME_TITLE_MAX) {
      refuse('outcome_title', title, `a plain name of the outcome on one line, at most ${OUTCOME_TITLE_MAX} characters`);
    }
  }
  if (Array.isArray(entry.decisions)) {
    entry.decisions.forEach((decision, index) => {
      if (!isPlainObject(decision)) return;
      if (Object.hasOwn(decision, 'by') && !DECISION_BY.includes(decision.by) && !CONTINUE_SOURCES.includes(decision.by)) {
        refuse(`decisions[${index}].by`, decision.by, `one of ${DECISION_BY.join(', ')}`);
      }
      if (Object.hasOwn(decision, 'as_recommended') && decision.as_recommended !== null && typeof decision.as_recommended !== 'boolean') {
        refuse(`decisions[${index}].as_recommended`, decision.as_recommended, 'true, false or null');
      }
      if (Object.hasOwn(decision, ON_BEHALF_OF)) assertOnBehalfOf(`${at}.decisions[${index}]`, decision, refuse, `decisions[${index}]`);
    });
  }
  if (Object.hasOwn(entry, ON_BEHALF_OF) && !isOnBehalfOf(entry[ON_BEHALF_OF])) {
    refuse(ON_BEHALF_OF, entry[ON_BEHALF_OF], 'a person\'s name on one line');
  }
  if (Array.isArray(entry.risks)) {
    entry.risks.forEach((risk, index) => {
      if (!isPlainObject(risk)) return;
      if (typeof risk.risk !== 'string' || risk.risk.trim() === '') refuse(`risks[${index}].risk`, risk.risk, 'the risk in a sentence');
      if (!RISK_TAGS.includes(risk.tag)) refuse(`risks[${index}].tag`, risk.tag ?? null, `one of ${RISK_TAGS.join(', ')}`);
      if (Object.hasOwn(risk, 'change') && risk.change !== null && typeof risk.change !== 'string') {
        refuse(`risks[${index}].change`, risk.change, 'the change that would resolve it, as a string');
      }
      if (Object.hasOwn(risk, 'option') && risk.option !== null && typeof risk.option !== 'string') {
        refuse(`risks[${index}].option`, risk.option, 'the id of the gate option that settles it, as a string');
      }
      if (Object.hasOwn(risk, 'note') && risk.note !== null && typeof risk.note !== 'string') {
        refuse(`risks[${index}].note`, risk.note, 'the note that option would send, as a string');
      }
    });
  }
  if (Object.hasOwn(entry, 'stories') && entry.stories !== null) {
    // What the node drafted for the person to confirm at the gate, a line each:
    // the gate lists every one, so a story spanning lines would break its list.
    const stories = entry.stories;
    if (!Array.isArray(stories)) refuse('stories', stories, 'a list of one-line stories');
    stories.forEach((story, index) => {
      if (typeof story !== 'string' || story.trim() === '' || /[\r\n]/.test(story)) refuse(`stories[${index}]`, story, 'one story on one line');
    });
  }
  if (Object.hasOwn(entry, 'fixes_applied') && entry.fixes_applied !== null) {
    // What the node changed without asking, which the gate lists apart from
    // its decisions: a fix naming neither what was wrong nor what changed
    // would be dropped by every reader, so it is refused here instead.
    const fixes = entry.fixes_applied;
    if (!Array.isArray(fixes)) refuse('fixes_applied', fixes, 'a list of {finding, change}');
    fixes.forEach((fix, index) => {
      if (fixOf(fix) === null) refuse(`fixes_applied[${index}]`, fix, 'a {finding, change} map naming what was wrong and what changed');
    });
  }
  if (Object.hasOwn(entry, 'decision_areas') && entry.decision_areas !== null) {
    // The convergence's record of what the user chose, area by area: a resume
    // reads `chosen_approach` off it to skip what was answered, so a list of
    // names — a run once mirrored its step names here — re-asks every area.
    const areas = entry.decision_areas;
    if (!Array.isArray(areas)) refuse('decision_areas', areas, 'a list of {area, alternatives_count, chosen_approach}');
    areas.forEach((area, index) => {
      if (!isPlainObject(area) || typeof area.area !== 'string' || area.area.trim() === '') {
        refuse(`decision_areas[${index}]`, area, 'an {area, alternatives_count, chosen_approach} map naming its area');
      }
    });
  }
  if (Object.hasOwn(entry, 'delegated') && entry.delegated !== null) {
    // The agents a `direct:` step dispatched, which its completion is held to
    // (`assertDelegates`): a name no dispatch could carry would satisfy nothing.
    const delegated = entry.delegated;
    if (!Array.isArray(delegated)) refuse('delegated', delegated, 'a list of the agents the step dispatched');
    delegated.forEach((agent, index) => {
      if (typeof agent !== 'string' || !(TARGET_REF.test(agent) || BUILT_IN_AGENTS.includes(agent))) refuse(`delegated[${index}]`, agent, 'an agent name, or one plugin name and a colon before it, or a built-in agent type');
    });
  }
  if (Object.hasOwn(entry, 'metrics')) {
    const metrics = entry.metrics;
    if (!Array.isArray(metrics)) refuse('metrics', metrics, 'a list of {label, value}');
    metrics.forEach((metric, index) => {
      const scalar = value => typeof value === 'number' || typeof value === 'string';
      if (!isPlainObject(metric) || typeof metric.label !== 'string' || metric.label.trim() === '' || !scalar(metric.value)
        || (Object.hasOwn(metric, 'of') && !scalar(metric.of)) || (Object.hasOwn(metric, 'unit') && typeof metric.unit !== 'string')) {
        refuse(`metrics[${index}]`, metric, 'a {label, value, unit?, of?} map with a label and a number or string value');
      }
    });
  }
}

/** The key an answer inside a step is recorded under, by the wrong one a session has sent in its place. */
const ANSWER_KEYS = { id: 'question_id', recommendation: 'recommended', matched_recommendation: 'as_recommended' };

/**
 * The answers a patch sends on a task step, held to the keys every reader
 * knows them by. An answer sent under other names landed beside the same
 * answer sent again correctly, and the state held it twice: nothing said the
 * two were one. So an item that records a question or an answer under a key of
 * `ANSWER_KEYS` is refused, naming the right one for each. An `id` beside a
 * `question_id` is the item's own, and so is one on a decision that answers no
 * question.
 */
function assertAnswerKeys(node, decisions) {
  decisions.forEach((item, index) => {
    if (!isPlainObject(item) || (!Object.hasOwn(item, 'question') && !Object.hasOwn(item, 'answer'))) return;
    const wrong = Object.keys(ANSWER_KEYS).filter(key => Object.hasOwn(item, key) && (key !== 'id' || !Object.hasOwn(item, 'question_id')));
    if (wrong.length === 0) return;
    throw new Refusal('state-summary-item-invalid',
      `node_summaries.${node}.decisions[${index}] records an answer under ${wrong.join(', ')}, which no reader knows. Nothing was written. `
      + `Send ${wrong.map(key => `${ANSWER_KEYS[key]} in place of ${key}`).join(' and ')}, and send each answer once: `
      + '{decision, by: operator, question_id, question, answer, recommended, as_recommended}');
  });
}

/**
 * A task node's `recommends`: the option it recommends at the gate that closes
 * it, `{option, reason}`, or null to withdraw one. A continue says which way on;
 * a revise sends the run back through that gate, for a node that finds its own
 * work short of what was agreed; `{option: null, reason}` recommends no option,
 * for work the node could not confirm and a person has to judge. The gate brief marks that option recommended
 * and shows the reason on it, so an option the gate does not offer as a
 * continue or a revise would recommend nothing while reading as though it did —
 * refused, whenever the run's frozen graph still proves. The reason is shown on
 * the option, so it is one line.
 */
function assertRecommends(id, recommends, graph) {
  if (recommends === null) return;
  const at = `node_summaries.${id}.recommends`;
  const refuse = (value, allowed) => {
    throw new Refusal('state-summary-item-invalid',
      `${at} is ${JSON.stringify(value)}, which is not ${allowed}. Nothing was written. `
      + 'Correct that value and send the write again; every other field may stay as it was');
  };
  if (!isPlainObject(recommends)) refuse(recommends, 'an {option, reason} map naming the option recommended and why');
  const { option, reason } = recommends;
  if (option !== null && (typeof option !== 'string' || option.trim() === '')) {
    refuse(recommends, 'an {option, reason} map naming the option recommended, or null for none, and why');
  }
  if (typeof reason !== 'string' || reason.trim() === '' || /[\r\n]/.test(reason)) {
    refuse(recommends, 'an {option, reason} map whose reason is one non-empty sentence on one line');
  }
  if (graph === null) return;
  const own = graph.nodes.find(node => node.id === id);
  const gates = graph.nodes.filter(node => node.type === 'gate' && Array.isArray(node.needs) && node.needs.includes(id));
  const offered = gates.flatMap(gate => Object.entries(isPlainObject(gate.options) ? gate.options : {})
    .filter(([, value]) => ['continue', 'revise'].includes(isPlainObject(value) ? value.effect : value))
    .map(([name]) => name));
  if (own?.type === 'gate' || offered.length === 0) {
    refuse(recommends, `a recommendation ${id} can make: no gate waits on ${id} with a continue or a revise option to recommend`);
  }
  // Null withholds a recommendation: the gate's options are then the person's to weigh.
  if (option !== null && !offered.includes(option)) {
    refuse(option, `a continue or a revise option of the gate that waits on ${id}, which offers ${offered.join(', ')}`);
  }
}

/**
 * A task node's `gate_family`: the policy family it proposes for the gate that
 * closes it, or null to withdraw one. A proposal only raises a gate
 * (`gateTriage`), and which families a policy lists is the policy's to say, so
 * the write holds the value to a family's name alone and, while the run's
 * frozen graph still proves, to a step some gate closes: a proposal on any
 * other node would be read by no gate while reading as though it were.
 */
function assertGateFamily(id, family, graph) {
  if (family === null) return;
  const refuse = allowed => {
    throw new Refusal('state-summary-item-invalid',
      `node_summaries.${id}.${GATE_FAMILY} is ${JSON.stringify(family)}, which is not ${allowed}. Nothing was written. `
      + 'Correct that value and send the write again; every other field may stay as it was');
  };
  if (typeof family !== 'string' || !FAMILY_NAME.test(family)) refuse('the name of a policy family, or null to withdraw one');
  if (graph === null) return;
  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  const needs = each => (Array.isArray(byId.get(each)?.needs) ? byId.get(each).needs : []);
  const isGate = each => byId.get(each)?.type === 'gate';
  if (isGate(id) || !graph.nodes.some(node => node.type === 'gate' && closedBy(node.id, needs, isGate).direct.includes(id))) {
    refuse(`a proposal ${id} can make: no gate closes ${id}, so no gate would read it`);
  }
}

/**
 * The notes of a write that proposed a gate's family from the steps `ids`:
 * each proposal the policy did not take for a gate those steps close, in the
 * classing note's words (`gateTriage`). Nothing under a policy that is not the
 * one the run recorded at its freeze: it classes no gate of the run.
 */
function gateFamilyNotes(typed, ids, runDir, policyNow) {
  const nodes = isPlainObject(typed.workflow?.nodes) ? typed.workflow.nodes : {};
  const { policy, hash } = policyNow();
  if (!isPlainObject(typed.orchestrator) || typed.orchestrator.policy_hash !== hash) return [];
  const workflow = policyWorkflowOf(typed, runDir);
  return frozenIds(nodes).filter(id => isPlainObject(nodes[id]) && nodes[id].kind === 'gate')
    .flatMap(gate => gateTriage({ doc: typed, policy, workflow, gate }).notes)
    .filter(each => ids.includes(each.node))
    .map(each => `node_summaries.${each.node}: ${each.note}`);
}

/**
 * A gate's answers, each with the words it was chosen by and who chose it. An
 * answer is recorded by option id; a reader that shows decisions by their text
 * found none in it, so every reader that dropped or mangled the id-only form —
 * an older dashboard, a cockpit — showed nothing where a person had decided.
 * The option's label goes in `decision` and `by: operator` beside it, once, on
 * the way in; a field the caller already sent is kept.
 */
function foldAnswers(decisions, gate, display, held = [], rendered = null) {
  const labels = isPlainObject(display?.option_labels) ? display.option_labels : {};
  // The label the gate was asked with comes first: a bare "Continue" the brief
  // completed is recorded as the person read it.
  const asked = option => (rendered instanceof Map && typeof rendered.get(option) === 'string' && rendered.get(option) !== '' ? rendered.get(option) : null);
  // The reserved closing checkpoint's options are the engine's, labelled as its brief labels them.
  // So are the revises a frozen gate offers for held choices, which no
  // definition labels: "Revise <step>".
  const heldRevise = option => held.includes(option);
  const labelFor = option => asked(option) ?? (gate === HELD_APPROVAL || heldRevise(option)
    ? heldApprovalLabel(option, id => lowered(titleOf(display?.titles, id)))
    : labelOf(labels, gate, option));
  return decisions.map(decision => {
    if (!isPlainObject(decision) || typeof decision.option !== 'string') return decision;
    return {
      ...decision,
      ...(Object.hasOwn(decision, 'decision') ? {} : { decision: labelFor(decision.option) }),
      ...(Object.hasOwn(decision, 'by') ? {} : { by: 'operator' }),
    };
  });
}

/**
 * The revise decisions a gate already recorded that this write's `decisions`
 * leaves out, in the order they were recorded. A gate's decisions are its
 * history across attempts, and an answer is written the way it always was — the
 * one decision taken now — so without this a later answer replaced the note
 * that sent the run back, and nothing said the gate had ever been revised. A
 * revise decision is the one that carries an `attempt`; any other is replaced
 * as before.
 */
function earlierRevisions(doc, gate, decisions) {
  let summaries;
  try {
    summaries = parseState(doc.text()).node_summaries;
  } catch (err) {
    throw new Refusal('state-unreadable', `the existing state file cannot be read back: ${err.message}`);
  }
  const held = isPlainObject(summaries) && Object.hasOwn(summaries, gate) && isPlainObject(summaries[gate])
    ? summaries[gate].decisions : null;
  if (!Array.isArray(held)) return [];
  // The answers sent were folded on the way in; one held from before the fold
  // existed is the same answer without the two keys the fold adds.
  const unfolded = (sent, decision) => (isPlainObject(sent)
    ? Object.fromEntries(Object.entries(sent).filter(([key]) => !FOLDED.includes(key) || Object.hasOwn(decision, key)))
    : sent);
  return held.filter(decision => isPlainObject(decision) && Object.hasOwn(decision, 'attempt')
    && !decisions.some(sent => sameValue(unfolded(sent, decision), decision)));
}

/**
 * The answers to open choices an answer block for the checkpoint `gate`
 * carries, as `{items, first}`, or null when the block answers the checkpoint
 * itself: `items` the picks as a patch sends them, credited and timed as the
 * driver's answer is, `first` the names to explain before they are answered.
 *
 * Such a block reads `option: choices` with `picks`, a choice's name to a way's
 * id or `{other: <own words>}`, and `ask_first`, a list of names; one of the two
 * holds something, and no name stands in both. Anything else is refused
 * `state-gate-answer-invalid`, the two keys beside another option and the bare
 * word at a checkpoint that offers no such option included. A `note` or a
 * `mark` beside the picks belongs to an option, so it is dropped with a note.
 */
function choicesAnswerOf(block, gate, { typed, graph, runDir, notes, writeWarnings = [] }) {
  if (!isPlainObject(block)) return null;
  const option = typeof block.option === 'string' ? block.option.trim() : '';
  const refuse = reason => Object.assign(new Refusal('state-gate-answer-invalid',
    `the answer recorded for ${gate} does not answer its open choices: ${reason}. Nothing was written. Such an answer is `
    + '{"option": "choices"} with "picks", a choice\'s name to a way\'s id or to {"other": <the person\'s own words>}, or "ask_first", a list of names, or both'), { reason });
  if (!isChoicesAnswer(block)) {
    const stray = CHOICE_KEYS.filter(key => Object.hasOwn(block, key));
    if (stray.length) throw refuse(`it carries ${stray.join(' and ')} beside the option ${JSON.stringify(block.option ?? null)}`);
    if (option === CHOICES_OPTION && !offersChoicesOption(typed, gate, graph, runDir)) throw refuse('it carries neither picks nor ask_first');
    return null;
  }
  const unknown = Object.keys(block).filter(field => !ANSWER_BLOCK.includes(field) && !CHOICE_KEYS.includes(field));
  if (unknown.length) throw refuse(`it carries ${unknown.join(', ')}, which such an answer does not`);
  const picks = block.picks ?? {};
  if (!isPlainObject(picks)) throw refuse('its picks are no map');
  const asked = block.ask_first ?? [];
  if (!Array.isArray(asked) || !asked.every(hasText)) throw refuse('its ask_first is no list of names');
  const first = [...new Set(asked.map(oneLine))];
  if (Object.keys(picks).length === 0 && first.length === 0) throw refuse('its picks and ask_first are empty');
  const both = first.filter(name => Object.hasOwn(picks, name));
  if (both.length) throw refuse(`it both answers and asks about ${both.join(', ')}`);
  for (const key of ['note', 'mark']) {
    if (hasText(block[key]) || isPlainObject(block[key])) notes?.push(`dropped the ${key} of the answer at ${gate}: it answers open choices, and a ${key} goes with an option. It read ${JSON.stringify(block[key])}`);
  }
  const provenance = usableProvenance(provenanceOf(block), gate, path.join('gates', `${gate}${REQUEST_SUFFIX}`), writeWarnings);
  const stamp = {
    ...(hasText(block.answered_by) ? { answered_by: block.answered_by.trim() } : {}),
    ...(typeof block.at === 'string' && ANSWER_STAMP.test(block.at) ? { at: block.at } : {}),
    ...(hasText(block.via) ? { via: block.via.trim() } : {}),
    ...provenance,
  };
  const items = Object.entries(picks).map(([name, given]) => {
    if (typeof given === 'string') return { choice: name, way: given, ...stamp };
    if (isPlainObject(given) && Object.keys(given).length === 1 && typeof given.other === 'string') return { choice: name, words: given.other, ...stamp };
    throw refuse(`its pick for ${name} is ${JSON.stringify(given)}, neither a way's id nor the person's own words`);
  });
  return { items, first };
}

/** The two keys of an answer block that answer open choices. */
const CHOICE_KEYS = ['picks', 'ask_first'];

/** Whether `value` is text that says something. */
function hasText(value) {
  return typeof value === 'string' && value.trim() !== '';
}

/** Whether the checkpoint `gate` really offers an option named `choices`: by the definition, else by what its request showed. */
function offersChoicesOption(typed, gate, graph, runDir) {
  if (gate === HELD_APPROVAL) return false;
  const options = resolvedNode(graph, gate)?.options;
  if (isPlainObject(options)) return Object.hasOwn(options, CHOICES_OPTION);
  const sets = typed.workflow?.nodes?.[gate]?.sets;
  return (isPlainObject(sets) && Object.hasOwn(sets, CHOICES_OPTION)) || (runDir !== null && requestLabels(runDir, gate).has(CHOICES_OPTION));
}

/**
 * The choices an answer asks about first, kept on `out.explain` for the lines
 * the write prints: `names` of the checkpoint `gate`, each a choice it still
 * asks. One answered there meanwhile needs no words; any other name is refused
 * `state-choice-unknown`. Only a driver that suspends carries an explanation on
 * its next request, so under any other the choice is simply asked again.
 */
function explainFirst(out, gate, names, typed, graph) {
  if (names.length === 0) return;
  const byId = new Map((graph?.nodes ?? []).map(node => [node.id, node]));
  const open = choicesAt(typed, gate, byId);
  const answered = new Set(picksAt(typed, gate).map(item => item.choice));
  const choices = names.filter(name => !answered.has(name)).map(name => {
    const choice = open.find(each => each.choice === name);
    if (choice === undefined) throw choiceUnknown(gate, name, `${gate} asks no such choice`, open);
    return { choice: name, question: choice.question, ways: choice.ways, ...(choice.leaning ? { leaning: choice.leaning } : {}) };
  });
  if (choices.length && SUSPENDING_KINDS.has(typed.orchestrator?.driver?.kind)) out.explain.push({ gate, choices });
}

/**
 * The answers to open choices a session folded onto a checkpoint's summary with
 * editor tools, `answer: {option: choices, picks, ask_first, …}` as the driver
 * sent it, recorded as that driver's picks and the block removed. On every
 * write, whatever it is about, once no request is pending: a session that ended
 * between the last edit and its own write loses nothing. While the marker
 * stands the fold is not done, and the block waits for the pass that ends it.
 * The checkpoint is judged as it stands before the patch, and each answer as
 * one sent in a patch is (`sentPicks`), so a pick it already holds stays.
 *
 * A block that answers the checkpoint with another option and carries `picks`
 * beside it is taken apart (`heldAnswerParts`): the picks are recorded as a
 * picks-only answer's are, and the block without them stays, the checkpoint's
 * answer, for the fold that takes a plain one (`foldDrivenAnswers`).
 *
 * A block that cannot be recorded is left as it stands, one warning naming it,
 * and the rest of the write lands; a write about that checkpoint is refused
 * (`concernsHeld`). Returns the checkpoints whose block was left.
 */
function recordHeldPicks(doc, patch, graphOf, runDir, changed, out, { regress = null, other = false } = {}) {
  const left = new Set();
  if (!doc.has('workflow') || ![CHOICES_OPTION, ...CHOICE_KEYS].some(word => doc.text().includes(word))) return left;
  const sent = isPlainObject(patch.orchestrator) ? patch.orchestrator.gate_pending : undefined;
  if (!settledState(typedOf(doc)) && sent !== null) return left;
  const recorded = recordedNodes(doc);
  for (const id of Object.keys(typedOf(doc).node_summaries ?? {}).filter(key => isGateSummary(recorded, key))) {
    const typed = typedOf(doc);
    const judged = judgedHeldPicks(typed, id, graphOf, runDir);
    if (judged === null) continue;
    const { answer: _block, ...rest } = typed.node_summaries[id];
    if (judged.refusal) {
      const why = heldPicksText(id, judged.refusal);
      if (concernsHeld(id, { patch, typed, graphOf, regress, other })) throw new Refusal(judged.refusal.code, `${why}. Nothing was written`);
      out.writeWarnings.push(`held-answer-unrecorded:${id} — ${why}. The rest of this write landed`);
      left.add(id);
      continue;
    }
    out.notes.push(...judged.notes);
    out.writeWarnings.push(...judged.writeWarnings);
    out.explain.push(...judged.explain);
    const kept = judged.answer === undefined ? rest : { ...rest, answer: judged.answer };
    doc.set(['node_summaries', id], block(id, { ...kept, ...(judged.decisions.length ? { decisions: judged.decisions } : {}) }, 2));
    if (!changed.includes(`node_summaries.${id}`)) changed.push(`node_summaries.${id}`);
    if (judged.answer !== undefined && closeAnswered(doc, id) && !changed.includes(`workflow.nodes.${id}`)) changed.push(`workflow.nodes.${id}`);
  }
  return left;
}

/**
 * The line of the checkpoint `id`, answered by an option beside its picks,
 * closed as a plain answer closes it: `status: completed`. A line folded
 * `pending`, as a picks-only answer's is, has its `attempt` and `asked_again`
 * put back to what they were before that fold raised them, so the option is
 * recorded at the attempt it answered and the checkpoint is not asked again.
 * Returns whether the line changed.
 */
function closeAnswered(doc, id) {
  const entry = recordedNodes(doc)[id];
  if (!isPlainObject(entry) || id === HELD_APPROVAL || CLOSED_STATUSES.includes(entry.status)) return false;
  const { attempt: _attempt, asked_again: _askedAgain, ...rest } = entry;
  const closed = { ...rest, status: 'completed' };
  const attempt = attemptOf(entry) - (entry.status === 'pending' ? 1 : 0);
  const again = (Number.isInteger(Number(entry.asked_again)) ? Number(entry.asked_again) : 0) - (entry.status === 'pending' ? 1 : 0);
  if (attempt > 1) closed.attempt = attempt;
  if (again > 0) closed.asked_again = again;
  doc.setNode(id, nodeLine(id, closed));
  return true;
}

/** Whether an answer block carries an answer to open choices, beside `option: choices` or another option. */
function carriesPicks(answer) {
  return isChoicesAnswer(answer) || (isPlainObject(answer) && CHOICE_KEYS.some(key => Object.hasOwn(answer, key)));
}

/**
 * A patch that sends a checkpoint's answer to open choices, `answer: {option:
 * choices, picks | ask_first, …}` on a checkpoint's summary, or picks beside
 * another option, is refused
 * `state-choices-answer-in-patch` with nothing written: a driver's answer to
 * them goes into the record one way only, folded into the state file with
 * editor tools and taken by the next write (`recordHeldPicks`).
 */
function assertNoPatchedPicks(doc, patch) {
  const summaries = isPlainObject(patch.node_summaries) ? patch.node_summaries : {};
  const sent = Object.keys(summaries).filter(id => isPlainObject(summaries[id]) && carriesPicks(summaries[id].answer));
  if (sent.length === 0) return;
  const recorded = recordedNodes(doc);
  const id = sent.find(each => isGateSummary(recorded, each));
  if (id === undefined) return;
  throw new Refusal('state-choices-answer-in-patch',
    `the patch sends node_summaries.${id}.answer, an answer to open choices, and such an answer is never sent in a patch. Nothing was written. `
    + `Record the driver's answer with gate-answer instead, never by hand: the answer block in gates/${id}${REQUEST_SUFFIX} in place of its answer: null, `
    + `the same block, whole, as node_summaries.${id}.answer, the checkpoint's line under workflow.nodes set to status: pending with attempt and asked_again each one higher, `
    + 'gate_pending: null last, then run the re-validation write, write-state --next with {} '
    + "(references/gates.md, the checkpoint answered with picks under Driver-suspended mode — resume)");
}

/**
 * The block of answers to open choices the checkpoint `id` holds, judged and
 * nothing written: null when it holds none, `{refusal}` when it cannot be
 * recorded, else the `decisions` it makes and what the write says of them.
 */
function judgedHeldPicks(typed, id, graphOf, runDir) {
  const summary = typed.node_summaries?.[id];
  const parts = isPlainObject(summary) ? heldAnswerParts(summary.answer) : null;
  if (parts === null) return null;
  const out = { notes: [], writeWarnings: [], explain: [] };
  const graph = graphOf();
  let given = null;
  // Picks beside another option are judged on the checkpoint as it was asked:
  // the option that closes it comes in with them.
  const beside = parts.answer !== undefined;
  if (beside) typed = asAsked(typed, id);
  try {
    given = choicesAnswerOf(parts.choices, id, { typed, graph, runDir, ...out });
    if (given === null) return null;
    const open = asksStill(typed, id);
    if (!open && given.first.length) throw choiceUnknown(id, given.first[0], `${id} is no longer asked`, []);
    const held = Array.isArray(summary.decisions) ? summary.decisions : [];
    const picks = sentPicks(id, given.items, { typed, gate: true, graph, held, at: null, runDir, notes: out.notes, carried: new Set(given.items) });
    const names = new Set(picks.map(item => item.choice));
    explainFirst(out, id, given.first, typed, graph);
    return { ...out, decisions: [...held.filter(item => !(isPick(item) && names.has(item.choice))), ...picks], ...(beside ? { answer: parts.answer } : {}) };
  } catch (err) {
    if (!(err instanceof Refusal)) throw err;
    // Folded on a checkpoint recorded as ended: its line is the fault, not the answer.
    const status = given !== null && id !== HELD_APPROVAL && !asksStill(typed, id) ? typed.workflow.nodes[id].status : null;
    return { refusal: { code: err.code, reason: err.reason ?? err.message, status, beside } };
  }
}

/**
 * A held answer block in its two parts: `choices`, the answer to open choices
 * it carries, and `answer`, the checkpoint's own answer beside it. A block
 * `option: choices` is all choices; one with another option and `picks` is
 * taken apart, its picks with who answered and when as `option: choices`, the
 * rest, less the picks, as the checkpoint's answer. `ask_first` beside another
 * option stays whole, to be refused: an option answers the checkpoint, and a
 * choice to explain first would leave it asked. Null for a block that carries
 * no answer to open choices.
 */
function heldAnswerParts(block) {
  if (!isPlainObject(block)) return null;
  const option = oneLine(block.option);
  if (option === CHOICES_OPTION || (option !== '' && Object.hasOwn(block, 'ask_first'))) return { choices: block };
  if (option === '' || !Object.hasOwn(block, 'picks')) return null;
  const { picks, ...answer } = block;
  const stamp = Object.fromEntries(Object.entries(answer).filter(([key]) => !['option', 'note', 'mark', 'grants'].includes(key)));
  return { choices: { option: CHOICES_OPTION, picks, ...stamp }, answer };
}

/** The checkpoint's own answer in `block`: less any picks beside its option, null when it answers only open choices. */
function ownAnswerOf(block) {
  const parts = heldAnswerParts(block);
  return parts === null ? block : parts.answer ?? null;
}

/**
 * The answers to open choices the request of a checkpoint in `closing` holds
 * beside its option, recorded as the ones a session folds onto the summary are
 * (`recordHeldPicks`), when the answer the checkpoint is completed with is the
 * request's own (`sameDrivenAnswer`): closing it without them would record
 * each as left open. A choice already answered there keeps its answer. Picks
 * that cannot be recorded are one warning, and the write lands.
 */
function recordRequestPicks(doc, closing, graphOf, runDir, changed, { notes, writeWarnings }, unrecorded) {
  for (const id of closing.filter(each => !unrecorded.has(each))) {
    const typed = typedOf(doc);
    const summary = typed.node_summaries?.[id];
    const given = requestAnswer(runDir, id);
    if (!isPlainObject(summary) || !isPlainObject(given?.picks) || ownAnswerOf(given) === null) continue;
    const answer = currentAnswer(summary.decisions);
    if (answer === null || answer.by !== 'operator' || !sameDrivenAnswer(given, answer) || (id !== HELD_APPROVAL && asksStill(typed, id))) continue;
    const answered = new Set(picksAt(typed, id).map(item => item.choice));
    const picks = Object.fromEntries(Object.entries(given.picks).filter(([name]) => !answered.has(name)));
    if (Object.keys(picks).length === 0) continue;
    const judged = judgedHeldPicks({ ...typed, node_summaries: { ...typed.node_summaries, [id]: { ...summary, answer: { ...given, picks } } } }, id, graphOf, runDir);
    if (judged === null) continue;
    if (judged.refusal) {
      writeWarnings.push(`request-picks-unrecorded:${id} — the request holds answers to open choices that cannot be recorded: ${judged.refusal.reason.replace(/\.\s*$/, '')}. `
        + "The checkpoint's own answer is recorded, and the rest of this write landed");
      continue;
    }
    notes.push(...judged.notes);
    writeWarnings.push(...judged.writeWarnings.filter(line => !writeWarnings.includes(line)));
    doc.set(['node_summaries', id], block(id, { ...summary, decisions: judged.decisions }, 2));
    if (!changed.includes(`node_summaries.${id}`)) changed.push(`node_summaries.${id}`);
  }
}

/** `typed` with the checkpoint `id` asked again, as it stood when the answer it holds was given. */
function asAsked(typed, id) {
  if (id === HELD_APPROVAL || !CLOSED_STATUSES.includes(typed.workflow?.nodes?.[id]?.status)) return typed;
  const asked = structuredClone(typed);
  asked.workflow.nodes[id].status = 'pending';
  return asked;
}

/** What is wrong with the answer block held at the checkpoint `id`, and the edit that puts it right. */
function heldPicksText(id, { reason, status, beside = false }) {
  const where = `node_summaries.${id}.answer`;
  const then = 'with editor tools, then run write-state --next with {}';
  const instead = beside
    ? `take its picks out of ${where} instead: the option stays the answer, and the choices it does not pick are recorded as left open`
    : `take the block out of ${where} instead, and the checkpoint is asked again`;
  return status === null
    ? `the answer to open choices held in ${where} cannot be recorded: ${reason}. Correct that block from the answer the driver sent, `
      + `and the same answer in gates/${id}${REQUEST_SUFFIX}, ${then}; when the driver sent it so, ${instead}`
    : `the answer to open choices held in ${where} cannot be recorded: the line workflow.nodes.${id} says status: ${status}, and such an answer leaves the checkpoint open. `
      + `Set that line to status: pending, its attempt and its asked_again each one higher (an absent asked_again is 0), ${then}`;
}

/**
 * Whether a write is about the checkpoint `id`, whose held answer cannot be
 * recorded: it names the checkpoint, ends the wait on its request, carries
 * nothing at all (the write that closes a fold), moves a step that waits on
 * the checkpoint, which would go past it unanswered, or ends the run, which
 * would leave the answer unrecorded for good. `other` says the write carries
 * something beside its patch.
 */
function concernsHeld(id, { patch, typed, graphOf, regress, other }) {
  if (Object.keys(patch).length === 0 && !other) return true;
  if (isPlainObject(patch.task) && patch.task.status === 'completed') return true;
  if (regress?.has(id) || [patch.nodes, patch.node_summaries].some(each => isPlainObject(each) && Object.hasOwn(each, id))) return true;
  if (isPlainObject(patch.orchestrator) && patch.orchestrator.gate_pending === null) return true;
  const moved = Object.keys(patch.nodes ?? {}).filter(node => !['pending', 'failed', 'stopped', undefined].includes(patch.nodes[node]?.status));
  if (moved.length === 0) return false;
  const nodes = typed.workflow?.nodes ?? {};
  const needsOf = node => nodes[node]?.needs ?? graphOf()?.nodes.find(each => each.id === node)?.needs;
  const waits = (node, seen = new Set()) => {
    if (node === id) return true;
    if (seen.has(node)) return false;
    seen.add(node);
    const needs = needsOf(node);
    return Array.isArray(needs) && needs.some(need => waits(String(need), seen));
  };
  return moved.some(node => waits(node));
}

/**
 * Why the answer to its open choices that the checkpoint `id` holds cannot be
 * recorded, and how it is put right, or null when it holds none or one the next
 * write records. Reads only and never throws.
 */
export function heldPicksFault(typed, id, runDir) {
  if (isPlainObject(typed.orchestrator?.gate_pending) || !isPlainObject(typed.workflow) || !isGateSummary(typed.workflow.nodes ?? {}, id)) return null;
  try {
    const refusal = judgedHeldPicks(typed, id, () => provenGraph(typed.workflow, runDir).graph ?? null, runDir)?.refusal;
    return refusal ? heldPicksText(id, refusal) : null;
  } catch {
    return null;
  }
}

/** The keys `foldAnswers` adds to a gate answer. */
const FOLDED = ['decision', 'by'];

/** The fields of a gate answer written flat on its summary rather than as a decision. */
const FLAT_ANSWER = ['answer', 'answered_by', 'at', 'via'];

/**
 * The keys a gate's answer block may hold — the answer file's `answer` block:
 * the option, the person's note, the mark a marking continue takes
 * (`settleMarks`), who answered and when, and its provenance
 * (`PROVENANCE_KEYS`). `grants`, a stray key an older driver wrote, is dropped.
 */
const ANSWER_BLOCK = ['option', 'note', 'mark', 'answered_by', 'at', 'via', 'grants', ...PROVENANCE_KEYS];

/**
 * A gate summary with its answer written on the summary rather than as a
 * decision, moved into its `decisions`, the one shape a gate answer has. Two
 * forms are taken. The flat one — `answer: <option id>` and who answered beside
 * it — becomes `{option, answered_by, at, via}`, with any provenance written
 * beside it (`PROVENANCE_KEYS`) moved along. The block — `answer: {option,
 * note, answered_by, at, via, …}`, the answer file's block copied whole —
 * becomes the same decision, its note kept on it so a `gate-revise` that
 * follows can read it. Either lands on the decision the summary already sends
 * for that option when it sends one, which gains the provenance (and a block's
 * note) it lacks. Without the fold the gate completed with no decision, and
 * every reader of a gate's answer found it unanswered.
 *
 * A block that holds no option id, or a key a gate's answer does not carry (a
 * question set's `answers` or `rework`), is refused `state-gate-answer-invalid`
 * rather than kept: a block kept as it is completes the gate with no answer.
 * Any other `answer` that is not an option id is left as it is. `credit` is
 * whose a flat answer is when it is no person's: `{by}`, moved from the summary.
 */
function foldGateAnswer(entry, gate, credit = {}) {
  if (isPlainObject(entry.answer)) return foldAnswerBlock(entry, gate);
  if (typeof entry.answer !== 'string' || entry.answer.trim() === '') return entry;
  const moved = [...FLAT_ANSWER, ...PROVENANCE_KEYS];
  const answer = { option: entry.answer.trim(), ...credit };
  for (const field of moved.slice(1)) if (Object.hasOwn(entry, field)) answer[field] = entry[field];
  // A `grants` an older driver wrote beside the flat answer is dropped, not moved.
  const rest = Object.fromEntries(Object.entries(entry).filter(([field]) => !moved.includes(field) && field !== 'grants' && !Object.hasOwn(credit, field)));
  return withAnswer(rest, entry.decisions, answer, item => withProvenance(item, answer));
}

/** The answer block on a gate's summary folded into one decision, or refused (`foldGateAnswer`). */
function foldAnswerBlock(entry, gate) {
  const block = entry.answer;
  const refuse = reason => new Refusal('state-gate-answer-invalid',
    `the answer recorded for ${gate} is not a gate answer: ${reason}. Nothing was written. Send it flat — `
    + '"answer": "<option id>" with answered_by, at and via beside it — or as "decisions": [{"option": "<option id>"}]');
  const unknown = Object.keys(block).filter(field => !ANSWER_BLOCK.includes(field));
  if (unknown.length) throw refuse(`its answer block carries ${unknown.join(', ')}, which a gate's answer does not`);
  if (typeof block.option !== 'string' || block.option.trim() === '') {
    throw refuse(`its answer block holds ${Object.hasOwn(block, 'option') ? `the option ${JSON.stringify(block.option)}` : 'no option'}, not an option id`);
  }
  const answer = { option: block.option.trim() };
  for (const field of ANSWER_BLOCK.slice(1)) if (field !== 'grants' && Object.hasOwn(block, field)) answer[field] = block[field];
  const { answer: _block, ...rest } = entry;
  // A block a revise already applied — its decision carries the attempt, at the
  // block's own stamp — is that answer's history, left beside it by an earlier
  // write: dropped, never folded into a second answer.
  const applied = item => isPlainObject(item) && item.option === answer.option && Object.hasOwn(item, 'attempt')
    && typeof answer.at === 'string' && item.at === answer.at;
  if (Array.isArray(entry.decisions) && entry.decisions.some(applied)) return rest;
  const gainNote = item => (typeof answer.note === 'string' && !Object.hasOwn(item, 'note') ? { ...item, note: answer.note } : item);
  const gainMark = item => (Object.hasOwn(answer, 'mark') && !Object.hasOwn(item, 'mark') ? { ...item, mark: answer.mark } : item);
  return withAnswer(rest, entry.decisions, answer, item => gainMark(gainNote(withProvenance(item, answer))));
}

/**
 * `rest` with `answer` among its decisions: merged by `merge` onto the decision
 * already sent for its option (one with no `attempt`), else added after them.
 */
function withAnswer(rest, sent, answer, merge) {
  const decisions = Array.isArray(sent) ? sent : [];
  const isSent = item => isPlainObject(item) && item.option === answer.option && !Object.hasOwn(item, 'attempt');
  // A decision already sent for the option keeps what it carries and gains
  // the provenance it lacks, rather than losing it.
  if (decisions.some(isSent)) return { ...rest, decisions: decisions.map(item => (isSent(item) ? merge(item) : item)) };
  return { ...rest, decisions: [...decisions, answer] };
}

/** A decision item without the stray `grants` key an older driver's answer may carry. */
function withoutGrants(item) {
  if (!isPlainObject(item) || !Object.hasOwn(item, 'grants')) return item;
  const { grants: _grants, ...rest } = item;
  return rest;
}

/**
 * A task node's summary carrying the answer block of the question set it asked
 * — `answer: {option, answers, answered_by, at, via}`, copied whole from the
 * answer file — with that block turned into one `by: operator` decision per
 * question. The questions are read from the node's own request file, so what
 * is recorded is what was asked, in the words it was asked in; the caller
 * copies the block and composes nothing. The decisions are added after the
 * ones the summary already holds, and an earlier answer to the same question
 * is replaced — within one attempt.
 *
 * A node a revise re-ran asks again in its new attempt, read from the node's
 * own `attempt`, which the engine wrote when it reset it. There the operator's
 * answers from an earlier attempt stay where they were, each stamped with the
 * attempt it was given in, and the new ones carry theirs, so what was first
 * answered is still in the run's state. A first attempt stamps nothing, and
 * records exactly what it always did.
 *
 * A follow-up request carries its `round` (2 or 3), and each answer folded
 * from it is stamped with that round, which is how `gate-brief` counts the
 * rounds an attempt has spent. The first round stamps nothing.
 *
 * A block asking for a change to the whole set (`rework: {note}`) is folded
 * only when the request offered one — its `rework` key, which `gate-brief`
 * sets on a marked set short of its last round; otherwise the write is
 * refused, `state-rework-not-offered`, before anything is folded. The change
 * record it becomes (`isChangeRecord`) carries its round and attempt always,
 * and is never an answered id to replace: a later answer or change in the
 * same attempt leaves it, a later attempt keeps it with its own `attempt`,
 * and no question's answer replaces it, whatever their ids.
 */
function foldQuestionAnswer(entry, node, runDir, held, attempt = 1, writeWarnings = []) {
  const file = runDir === null ? null : path.join(runDir, 'gates', `${node}${REQUEST_SUFFIX}`);
  const refuse = reason => new Refusal('state-question-answer-invalid',
    `the answer recorded for ${node} cannot be folded: ${reason}. Nothing was written`);
  if (file === null) throw refuse('the run directory is unknown, so the request it answers cannot be read');
  let request;
  try {
    request = parseState(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw refuse(`its request ${path.relative(runDir, file)} cannot be read (${err.code === 'ENOENT' ? 'it does not exist' : err.message})`);
  }
  const questions = requestQuestions(request);
  if (questions === null) throw refuse(`${path.relative(runDir, file)} is not a question request carrying its questions`);
  if (asksForChange(entry.answer) && (!isPlainObject(request) || request.rework === undefined || request.rework === null)) {
    throw new Refusal('state-rework-not-offered', `the answer recorded for ${node} asks for a change, and its request offered none: `
      + 'the set is not marked for a change, or it was its last round. Nothing was written');
  }
  // A follow-up round's answers carry their round; the first round's carry none.
  const round = Number(request.round);
  const fold = foldAnswer(questions, usableProvenance(entry.answer, node, path.relative(runDir, file), writeWarnings), {
    node,
    ask: isPlainObject(request.context) && isPlainObject(request.context.checkpoint) ? request.context.checkpoint.ask : null,
    round: Number.isInteger(round) && round > 0 ? round : 1,
    attempt,
  });
  if (!fold.ok) throw refuse(fold.errors.join('; '));
  const folded = Number.isInteger(round) && round > 1
    ? { ...fold, decisions: fold.decisions.map(item => ({ ...item, round })) }
    : fold;
  const { answer: _answer, ...rest } = entry;
  for (const item of folded.decisions) FOLDED_ANSWERS.add(item);
  // A change record answers no question: it replaces nothing, and nothing replaces it.
  const answered = new Set(folded.decisions.filter(item => !isChangeRecord(item)).map(item => item.question_id));
  const replaced = item => isPlainObject(item) && !isChangeRecord(item) && answered.has(item.question_id);
  const base = Array.isArray(entry.decisions) ? entry.decisions : Array.isArray(held?.decisions) ? held.decisions : [];
  if (attempt === 1) {
    return { ...rest, decisions: [...base.filter(item => !replaced(item)), ...folded.decisions] };
  }
  const kept = base.flatMap(item => {
    if (!replaced(item)) return [item];
    const given = attemptNumber(item) ?? 1;
    return decisionOf(item)?.by === 'operator' && given < attempt ? [{ ...item, attempt: given }] : [];
  });
  const again = folded.decisions.map(item => ({ ...item, attempt }));
  for (const item of again) FOLDED_ANSWERS.add(item);
  return { ...rest, decisions: [...kept, ...again] };
}

/**
 * The decisions this process folded from a recorded answer block
 * (`foldQuestionAnswer`): a person's answers whatever provenance the block
 * carried, so `runSettled` never credits one to the run.
 */
const FOLDED_ANSWERS = new WeakSet();

/**
 * `decisions` of task node `node`, in a run a driver answers, without the items
 * that would put other words in the place of what a person answered. The
 * person's answer is the one folded from a request in this write, else the one
 * `prior` holds with a name or passed on for somebody; it stays whole, since `earlierAnswers` keeps what a
 * write leaves out. Two items answer the same question by one `question_id`,
 * and by its words where an id is missing (`sameQuestion`).
 *
 * Another answer takes its place when a person can have given it: with a name
 * and a time no answer to that question has, relayed for somebody else (`on_behalf_of`) with the
 * name of who relayed it, or by the note of a change (`isChangeTime`, `noteGives`). Any other is left out with a
 * warning (`answerStays`): a driver brings a new answer in with its name and
 * time, so nothing shows that this one was given.
 *
 * The person's own answer sent again adds nothing, so what is held stands for
 * it: with no name and another time, which nobody vouches for and which would
 * put the machine's account name on it (`operatorName`), it is left out with a
 * warning (`repeatStays`); by the words of its decision alone, or as an earlier
 * answer known by its time or attempt, in silence. Under another name, or as
 * relayed for somebody else, with no time of its own it is left out with a
 * warning (`otherNameStays`): it would take the time the first was given at. With no name and the
 * question reworded under an id that names one answer, it is left out with a
 * warning of its own (`rewordedStays`), since it may be another question's.
 */
function keepPersonsAnswers(typed, node, decisions, prior, same, warnings) {
  if (!Array.isArray(decisions)) return decisions;
  const theirs = item => isPlainObject(item) && decisionOf(item)?.by === 'operator' && !isChangeRecord(item);
  const relayed = item => (item[ON_BEHALF_OF] ?? null) !== null;
  const held = (Array.isArray(prior) ? prior : []).filter(each => theirs(each) && (!isPlaceholderName(each.answered_by) || relayed(each)));
  const current = [...held.filter(each => !isEarlierAnswer(each, held)), ...decisions.filter(each => FOLDED_ANSWERS.has(each) && theirs(each))];
  if (current.length === 0) return decisions;
  return decisions.filter(item => {
    if (!theirs(item) || FOLDED_ANSWERS.has(item) || held.some(each => sameValue(each, item))) return true;
    // A question asked again in other words was answered in each wording: its own words come first.
    const person = [current, held].map(list => list.findLast(each => sameQuestion(each, item))).find(Boolean) ?? current.findLast(each => sameQuestion(each, item, current));
    if (person === undefined) {
      const under = (item.question_id ?? '') === '' ? [] : current.filter(each => each.question_id === item.question_id);
      if (!isPlaceholderName(item.answered_by) || under.length !== 1 || !same(under[0], item)) return true;
      // One passed on for somebody else than the held one names whose it is: it is theirs, to another question.
      if (passedOn(item, under[0])) return true;
      warnings.push(rewordedStays(node, item));
      return false;
    }
    // An answer given before that one, said again as it is held: with its name and attempt it stands for itself, else the held one does.
    const before = held.find(each => each !== person && sameQuestion(each, item, current) && saysAgain(each, item) && givenThen(each, item));
    if (before !== undefined && !otherPerson(before, item)) return attemptNumber(item) !== null && item.answered_by === before.answered_by && !isPlaceholderName(item.answered_by) && same(before, item);
    if (passedOn(item, person) && isPlaceholderName(item.answered_by)) {
      warnings.push(passedOnStays(node, item, person));
      return false;
    }
    if (before !== undefined || saysAgain(person, item)) {
      const anew = before === undefined && hasTime(item) && item.at !== person.at;
      if (!anew && otherPerson(before ?? person, item)) {
        warnings.push(otherNameStays(node, item, before ?? person));
        return false;
      }
      // Said again with no name, or its name spelled another way: what is held stands for it.
      if (isPlaceholderName(item.answered_by) ? isPlaceholderName(person.answered_by) : !anew && !isPlaceholderName(person.answered_by) && item.answered_by !== person.answered_by) return false;
      // Of two questions under one id the first reads as answered before: what is held stands for it.
      if (isPlaceholderName(item.answered_by) && !anew && !current.includes(person)) return false;
      if (!isPlaceholderName(item.answered_by) || !anew) return anew || same(person, item);
      warnings.push(repeatStays(node, item, person));
      return false;
    }
    if (givenAnew(item, person)) return true;
    warnings.push(answerStays(node, item, person));
    return false;
  });

  /** Whether `item` gives the answer `each` gives, in its answer or by the words of its decision. */
  function saysAgain(each, item) {
    const said = answerWords(item) || choiceKey(decisionOf(item)?.decision);
    return same(each, item) || (said !== '' && [answerWords(each), choiceKey(decisionOf(each)?.decision)].includes(said));
  }

  /** Whether `item` says it was given when `each`, an earlier answer, was: by its time, else by its attempt. */
  function givenThen(each, item) {
    return hasTime(item) ? item.at === each.at : attemptNumber(item) !== null && attemptNumber(item) === (attemptNumber(each) ?? 1);
  }

  /** Whether `item` was passed on for somebody `each` was not given for. */
  function passedOn(item, each) {
    return relayed(item) && item[ON_BEHALF_OF] !== each[ON_BEHALF_OF];
  }

  /** Whether `item` names another person than `each`: who gave it, however the name is spelled, or whom it was passed on for. */
  function otherPerson(each, item) {
    const name = value => personShown(value).toLowerCase();
    return !isPlaceholderName(item.answered_by) && (passedOn(item, each) || (!isPlaceholderName(each.answered_by) && name(item.answered_by) !== name(each.answered_by)));
  }

  /** Whether `item`, another answer than `person`, may be one a person gave after it. */
  function givenAnew(item, person) {
    if (isPlaceholderName(item.answered_by)) return false;
    if (passedOn(item, person)) return true;
    if (!hasTime(item)) return noteGives(typed, node, item);
    return ![person, ...held].some(each => each.at === item.at && sameQuestion(each, item, current));
  }
}

/** The answers people gave that `decisions` holds: no change record, and no choice left open. */
function personsAnswers(decisions) {
  return (Array.isArray(decisions) ? decisions : []).filter(item => isPlainObject(item) && decisionOf(item)?.by === 'operator' && !isChangeRecord(item) && !isLeftOpen(item));
}

/**
 * `decisions` of task node `node` without the step's own records of a question
 * a person answered there (`prior`): a default, a decision of the run's or an
 * audit's, a host's pick or an item the writer classed. Until a person answers
 * again theirs stands, in a later attempt too, so such a record is left out
 * with a warning (`answerKept`): beside the answer, every reader would list
 * the question as settled by the run as well.
 *
 * It is one in the same question (`sameQuestion`), or with the `question_id`
 * alone where that names one answer and the item is a default, or says the
 * answer's own words. Any other with the id alone may be a decision about
 * something else, so it stays, without the id and with a note. One the step
 * already holds just so stays as recorded.
 */
function withoutOverruled(typed, node, decisions, prior, { driven, notes, warnings }) {
  const answers = personsAnswers(prior);
  if (answers.length === 0) return decisions;
  const current = answers.filter(each => !isEarlierAnswer(each, answers));
  return decisions.flatMap(item => {
    const read = decisionOf(item);
    if (read === null || read.by === 'operator' || prior.some(each => sameValue(each, item))) return [item];
    const id = read.question_id ?? '';
    const under = id !== '' && askedKey(read.question) === '' ? current.filter(each => each.question_id === id) : [];
    const said = each => [answerWords(each), choiceKey(decisionOf(each).decision)].includes(choiceKey(read.decision));
    const person = under.length === 0 ? current.findLast(each => sameQuestion(each, read)) ?? answers.findLast(each => sameQuestion(each, read))
      : under.length === 1 && read.by === 'default' ? under[0] : under.find(said);
    if (person !== undefined) {
      warnings.push(answerKept(typed, node, read, person, { driven, host: isHostAnswer(item) }));
      return [];
    }
    if (under.length === 0 || !isPlainObject(item)) return [item];
    notes?.push(`dropped the question_id ${id} of the ${read.by} decision ${JSON.stringify(clipWords(read.decision, QUOTED_DECISION))} on node_summaries.${node}: `
      + `a person answered that question, ${JSON.stringify(clipWords(oneLine(under.at(-1).answer) || decisionOf(under.at(-1)).decision, QUOTED_DECISION))}; the decision is recorded as one of its own`);
    const { question_id: _id, ...rest } = item;
    return [rest];
  });
}

/**
 * The answer a person gave at the checkpoint `key` that still stands, among
 * the `decisions` it holds, or null. It stands once the checkpoint is
 * completed, and while one never sent back is still open: a checkpoint asked
 * again waits for its next answer, whoever gives it, and so does the closing
 * one while choices are held, unless the person stopped there. A revise's own
 * reset replaces the answer it applies, so nothing stands against it.
 */
function standingAnswer(typed, key, decisions, classing) {
  const answer = currentAnswer(decisions);
  if (answer === null || decisionOf(foldAnswers([answer], key, null)[0])?.by !== 'operator' || (classing?.regress ?? null) !== null) return null;
  const stands = key === HELD_APPROVAL ? answer.option === 'stop' || !asksStill(typed, key)
    : classing?.out?.before?.[key] === 'completed' || attemptOf(typed.workflow?.nodes?.[key]) === 1;
  return stands ? answer : null;
}

/**
 * The `decisions` sent for the checkpoint `key`, in a run a driver answers,
 * without the answers sent as a person's that nothing shows a person gave,
 * while the `standing` answer (`standingAnswer`) names who gave it or for whom
 * it was passed on.
 *
 * One that names nobody would take the machine's account name
 * (`operatorName`): with another option, or passed on for somebody else, it is
 * left out with a warning (`checkpointStays`); the same option is the standing
 * answer said again, left out in silence. One with another option under a name
 * is left out with the warning too when it has no time of its own, none or the
 * standing answer's, since a driver brings a new answer in with its time. One
 * passed on for somebody else by somebody named is new.
 *
 * One with no option is read by its words: an option's label or id is that
 * option, and any others credited to a person are left out with the warning
 * too. Words credited to nobody are a note, and stay.
 *
 * One the driver's request answered since, or at the standing answer's own time
 * when that was recorded with another option, is that answer, and takes what
 * the request holds (`asRequested`). An item with an attempt is history, and passes, as do
 * the records the writer makes beside an answer.
 */
function withoutUnproven(key, decisions, held, standing, { runDir, display, warnings }) {
  if (!namesPerson(standing)) return decisions;
  const labels = [...Object.entries(display?.option_labels?.[key] ?? {}), ...requestLabels(runDir, key)];
  const optionSaid = item => {
    if (typeof item?.option === 'string') return item.option;
    const said = choiceKey(typeof item === 'string' ? item : oneLine(item.decision) || oneLine(item.answer));
    return said === '' ? undefined : labels.find(each => each.some(words => choiceKey(words) === said))?.[0];
  };
  const besides = [isRemarkItem, isApproval, isChoiceItem, item => isSettlement(item, key), item => Object.hasOwn(item, 'attempt')];
  const last = decisions.findLastIndex(each => sameValue(each, standing));
  return decisions.flatMap((item, index) => {
    if (typeof item !== 'string' && (!isPlainObject(item) || besides.some(is => is(item)) || (!isPlaceholderName(item.answered_by) && typeof item.option !== 'string'))) return [item];
    const named = !isPlaceholderName(item?.answered_by);
    const option = optionSaid(item);
    if ((item.by ?? 'operator') !== 'operator' || (item.by === undefined && option === undefined)) return [item];
    // One the checkpoint held before the standing answer keeps its place before it.
    if (index < last && (held ?? []).some(each => sameValue(each, item))) return [item];
    const passedOn = (item[ON_BEHALF_OF] ?? null) !== null && item[ON_BEHALF_OF] !== standing[ON_BEHALF_OF];
    const same = option === standing.option && (item.mark === undefined || sameValue(item.mark, standing.mark));
    if (named && (same || passedOn || (hasTime(item) && item.at !== standing.at))) return [item];
    if (same && !passedOn) return [];
    const given = typeof item.option === 'string' ? drivenAnswerOf(runDir, key, option, held) : null;
    if (given?.answered_by !== undefined && (compareStamps(given.at, standing.at) > 0 || (!same && given.at === standing.at)) && (!hasTime(item) || item.at === given.at)) return [asRequested(item, given, requestAnswer(runDir, key))];
    warnings.push(checkpointStays(key, typeof item === 'string' ? { decision: item } : item, standing, { passedOn }));
    return [];
  });
}

/** Whether `answer` says whose it is: who gave it, or for whom it was passed on. */
function namesPerson(answer) {
  return answer !== null && (!isPlaceholderName(answer.answered_by) || (answer[ON_BEHALF_OF] ?? null) !== null);
}

/**
 * `item`, sent for the option a driver's answer names, as that answer: who gave
 * it, when and by which route from `given` (`drivenAnswerOf`), and the note and
 * the mark from the request's own `block` when it answers with that option.
 * Anything else the item carries stays.
 */
function asRequested(item, given, block) {
  const own = isPlainObject(block) && block.option === item.option ? block : {};
  const said = Object.fromEntries(['note', 'mark'].filter(field => (own[field] ?? null) !== null).map(field => [field, own[field]]));
  return { ...item, ...given, ...said };
}

/**
 * The `decisions` sent for the checkpoint `key` with an answer that has the
 * request's own option and names nobody completed from that request (`own`,
 * null when there is none to complete), on the write that closes it
 * (`closingRows`): the session said again what the driver wrote there, so who
 * gave it, when, by which route, the note and the mark are the request's, and
 * the machine's account name never goes on it. What else the session wrote on
 * it stays, but for whom it says it was passed on, which the request does not
 * say. The provenance is copied by `copyDrivenProvenance`.
 */
function completedFromRequest(key, decisions, held, { runDir, warnings }) {
  const none = { decisions, own: null };
  const answer = currentAnswer(decisions);
  if (runDir === null || answer === null || (answer.by ?? 'operator') !== 'operator' || !isPlaceholderName(answer.answered_by) || !closingRows(runDir).includes(key)) return none;
  const block = ownAnswerOf(requestAnswer(runDir, key));
  if (!isPlainObject(block) || block.option !== answer.option) return none;
  const given = drivenAnswerOf(runDir, key, answer.option, held ?? []);
  if (given?.answered_by === undefined) return none;
  const { [ON_BEHALF_OF]: passedOn, ...rest } = answer;
  const own = { ...asRequested(rest, given, block), by: 'operator' };
  if ((passedOn ?? null) !== null) warnings.push(checkpointStays(key, answer, own, { passedOn: true }));
  return { decisions: decisions.map(item => (item === answer ? own : item)), own };
}

/**
 * The person's answer the request of the checkpoint `key` holds, as the
 * decision it is recorded as, when this write closes that request
 * (`closingRows`) and `decisions` give another in its place that names nobody,
 * one of the run's own, or none; null otherwise. The driver wrote it there
 * with a name, so what a session writes beside it from memory is no answer.
 * One a revise already applied (`held`) is spent. Of one with answers to open
 * choices beside it this is the checkpoint's own part (`heldAnswerParts`); the
 * choices are recorded after it (`recordRequestPicks`).
 */
function requestedInstead(key, decisions, held, { runDir, display }) {
  if (runDir === null || !closingRows(runDir).includes(key)) return null;
  const block = ownAnswerOf(requestAnswer(runDir, key));
  const labels = requestLabels(runDir, key);
  if (!isPlainObject(block) || !labels.has(block.option) || Object.keys(block).some(field => !ANSWER_BLOCK.includes(field))) return null;
  if (isPlaceholderName(block.answered_by) || drivenAnswerOf(runDir, key, block.option, held ?? []) === null) return null;
  const answer = currentAnswer(decisions);
  if (answer !== null && (answer.by ?? 'operator') === 'operator' && (answer.option === block.option || !isPlaceholderName(answer.answered_by))) return null;
  // A provenance no line can hold is left to `copyDrivenProvenance`, which names it.
  const given = Object.fromEntries(Object.entries(block).filter(([field, value]) => field !== 'grants' && value !== null && blockSafe(value)));
  return foldAnswers([given], key, display, [], labels)[0];
}

/**
 * The `decisions` sent for the checkpoint `key` with the person's `standing`
 * answer (`standingAnswer`) kept among them. Only a person's answer replaces
 * it: a record of the run's own that names an option is left out with a
 * warning, and a list without an answer gains the one that stands, as
 * recorded. One of the run's the checkpoint already `held` before the
 * person's keeps its place there, and is otherwise dropped in silence.
 */
function withStandingAnswer(key, decisions, held, standing, { driven, warnings }) {
  if (standing === null) return decisions;
  const known = item => (held ?? []).some(each => sameValue(each, item));
  const persons = item => isPlainObject(item) && typeof item.option === 'string' && item.by === 'operator' && !(Object.hasOwn(item, 'attempt') && known(item));
  const answer = decisions.findLast(persons) ?? standing;
  const kept = decisions.filter((item, index) => {
    if (!isPlainObject(item) || typeof item.option !== 'string' || item.by === 'operator' || Object.hasOwn(item, 'attempt')) return true;
    if (known(item)) return decisions.slice(index + 1).some(persons);
    warnings.push(checkpointKept(key, item, answer, { driven }));
    return false;
  });
  return kept.some(persons) ? kept : [standing, ...kept];
}

/**
 * Whether `item` answers the question `held`, one of `current`, answers. One id
 * may stand on several questions of a page, so an id both share joins questions
 * in other words only when it names one answer there and `item` is sent under a
 * person's name: a rewording, where the run's own item is another decision.
 * With no `current`, only the same words join two. Two that name no question
 * at all are one in the same decision alone.
 */
function sameQuestion(held, item, current = []) {
  const [one, two] = [held.question_id ?? '', item.question_id ?? item.choice ?? ''];
  const [asked, now] = [askedKey(decisionOf(held)?.question), askedKey(decisionOf(item)?.question)];
  const worded = asked !== '' && asked === now;
  if (one === '' && two === '' && asked === '' && now === '') return choiceKey(decisionOf(held)?.decision) === choiceKey(decisionOf(item)?.decision);
  if (one === '' || two === '') return worded;
  if (one !== two) return false;
  return worded || asked === '' || now === ''
    || (!isPlaceholderName(item.answered_by) && current.filter(each => each.question_id === one).length === 1);
}

/**
 * A task node's `decisions` with what the run settled itself credited to it.
 * Under a cockpit driver, or a legacy dispatch one, a person answers only through a recorded
 * answer — a question set's answer block, folded by the writer — so an item
 * credited to the operator, by its `by` or by the answer shape that reads as
 * one, that carries no person's name, no `via` and no `actor` came from no
 * person: it is recorded `by: run`, and `stampAnswers` then leaves it alone
 * instead of writing the operator's name onto a decision nobody gave. An
 * answer the writer folded is kept, and so is one sent again as `prior` holds
 * it; one carrying `on_behalf_of` names the person it was relayed for, and is
 * kept too. At the terminal an in-session answer arrives bare, so nothing is
 * judged. `turned(item, {owner, why})` is told of each item so credited.
 *
 * One that does name a person is still no person's when `copied(item)` says why
 * its name, with its time or without one, was taken from another answer
 * (`copiedStamp`), or that the choice it settles was asked of nobody
 * (`unaskedChoice`): it is recorded `by: run` too, with all four of them dropped.
 */
function runSettled(decisions, via, prior = null, { turned = () => {}, copied = () => null, same = sameGiven } = {}) {
  if (!DRIVEN_VIA.has(via) || !Array.isArray(decisions)) return decisions;
  return decisions.map(item => {
    if (!isPlainObject(item) || decisionOf(item)?.by !== 'operator') return item;
    const why = copied(item);
    if (why !== null) {
      const { answered_by: _who, at: _at, via: _via, actor: _actor, ...rest } = item;
      turned(item, {
        owner: 'the run\'s own',
        why: `${why}. The person's answer stands under the question that was asked; record nothing more for it`,
      });
      return { ...rest, by: 'run' };
    }
    if (!isPlaceholderName(item.answered_by)) return item;
    if ((Object.hasOwn(item, 'via') || Object.hasOwn(item, 'actor')) && !isReworded(item, prior)) return item;
    if (FOLDED_ANSWERS.has(item) || (isRecordedAnswer(item, prior, same) && !isReworded(item, prior))) return item;
    // A relayed answer names the person it came from: it is theirs, not the run's.
    if (Object.hasOwn(item, ON_BEHALF_OF) && item[ON_BEHALF_OF] !== null) return item;
    const { answered_by: _answeredBy, via: _via, actor: _actor, ...rest } = item;
    turned(item, {
      owner: 'the run\'s own',
      why: 'it names nobody who gave it (answered_by), and under a driver a person answers through the question the step asks. '
        + 'Send what the run settled as by: run with its rationale; ask what only a person can settle',
    });
    return { ...rest, by: 'run' };
  });
}

/**
 * Why `item`, sent on task node `node` as a person's, is none of theirs, or
 * null when it may be: it only copies the name and time of an answer to the node's own question set onto a `question_id`
 * that set never asked. The set's ids are those of the node's request file, of
 * the questions a classing write left to ask, and of every answer folded from a
 * request, in this write or held. An answer folded here, one the node already
 * holds under that id, and one with the time of a change the person asked for
 * (`isChangeTime`: its note may settle a choice nobody asked) is no copy.
 *
 * One with no time copies the name alone: an answer a person gives under a
 * driver comes in with its time. It is a copy when that person answered
 * anything in this run, unless it was relayed (`on_behalf_of`), the note of a
 * change gives it (`noteGives`), or it says again what the person last answered
 * to that same choice, known by its id or by the words of its question. In
 * other words than theirs it is a copy too: nothing tells a rewording from
 * another answer, which would take the place of the one the person gave.
 */
function copiedStamp(item, entry, node, { typed, held, runDir, same: sameAnswer = sameGiven }) {
  const { question_id: id, at, answered_by: who } = item;
  if (typeof id !== 'string' || id === '' || typeof who !== 'string' || FOLDED_ANSWERS.has(item) || isChangeRecord(item)) return null;
  const timed = hasTime(item);
  if (timed && typeof at !== 'string') return null;
  if (!timed && (isPlaceholderName(who) || (item[ON_BEHALF_OF] ?? null) !== null)) return null;
  const prior = (Array.isArray(held?.decisions) ? held.decisions : []).filter(each => isPlainObject(each) && decisionOf(each)?.by === 'operator');
  if (prior.some(each => each.question_id === id) || (timed ? isChangeTime(typed, node, at) : noteGives(typed, node, item))) return null;
  const now = entry.decisions.filter(each => FOLDED_ANSWERS.has(each));
  if (now.some(each => isChangeRecord(each) && each.at === at)) return null;
  const asked = new Set([...askedQuestions(node, runDir).map(each => each.id), ...Object.keys(held?.asked_triage ?? {}), ...Object.keys(entry.asked_triage ?? {})]);
  const answers = [...now, ...prior.filter(each => asked.has(each.question_id) || Object.hasOwn(each, 'chosen'))].filter(each => !isChangeRecord(each));
  for (const each of answers) asked.add(each.question_id);
  if (asked.has(id)) return null;
  if (timed) {
    return answers.some(each => each.at === at && each.answered_by === who)
      ? 'it carries the name and time of the answers to this step\'s questions, and none of those was asked under its question_id' : null;
  }
  const theirs = [...now, ...prior, ...Object.entries(isPlainObject(typed.node_summaries) ? typed.node_summaries : {}).filter(([key]) => key !== node)
    .flatMap(([, summary]) => (isPlainObject(summary) && Array.isArray(summary.decisions) ? summary.decisions : []))]
    .filter(each => isPlainObject(each) && decisionOf(each)?.by === 'operator' && each.answered_by === who);
  // A step asks a marked choice under an id of its own, so the words of the question name it too.
  const namesOf = each => [each.question_id, each.choice, wordsName(decisionOf(each)?.question)].filter(name => typeof name === 'string' && name !== '');
  const names = new Set(namesOf(item));
  const same = theirs.filter(each => !isChangeRecord(each) && namesOf(each).some(name => names.has(name)));
  if (same.length === 0) {
    return theirs.length ? 'it carries the name of a person who answered other questions and no time, and this step asked nothing under its question_id' : null;
  }
  const last = same.reduce((latest, each) => (compareStamps(each.at, latest) > 0 ? each.at : latest), '');
  return answerWords(item) === '' || same.some(each => compareStamps(each.at, last) === 0 && (answerWords(each) === '' || saysAgain(each))) ? null
    : 'it carries no time, and the person who is named answered this question in other words';

  /** Whether `each`, whichever shape it is recorded in, gives the answer `item` gives. */
  function saysAgain(each) {
    return answerWords(each) === answerWords(item) || sameAnswer({ ...each, answer: decisionOf(each)?.answer }, { ...item, answer: decisionOf(item)?.answer });
  }
}

/**
 * Why `item`, sent on task node `node` under a person's name, is none of
 * theirs though it copies no answer `copiedStamp` knows, or null when it may
 * be: it settles an open product choice nobody answered in this run and this
 * step did not ask, and nothing says where the answer came from. It names the
 * choice by `question_id`, `choice` or its question's words, and carries no
 * time, a time no answer of that person has, or no `question_id` at all.
 *
 * It is the person's when it was folded from a request, relayed
 * (`on_behalf_of`), given by a change's note or time, or when the step asked
 * that question. One that names no open choice the run knows is not judged: a
 * step may record what a person said of anything else.
 */
function unaskedChoice(item, entry, node, { typed, held, runDir, marked }) {
  const { at, answered_by: who } = item;
  if (isPlaceholderName(who) || FOLDED_ANSWERS.has(item) || isChangeRecord(item) || Object.hasOwn(item, 'option')) return null;
  if ((item[ON_BEHALF_OF] ?? null) !== null || (hasTime(item) && isChangeTime(typed, node, at)) || noteGives(typed, node, item)) return null;
  const namesOf = each => [each.question_id, each.choice, wordsName(decisionOf(each)?.question)].filter(name => typeof name === 'string' && name !== '');
  const known = knownChoices(typed);
  const names = new Set(namesOf(item).flatMap(name => [name, known.get(name) ?? name]));
  const named = list => list.some(name => names.has(name) || names.has(known.get(name)));
  const raised = [...(Array.isArray(entry.risks) ? entry.risks : []), ...(Array.isArray(held?.risks) ? held.risks : [])]
    .filter(risk => riskOf(risk)?.ways || (isPlainObject(risk) && typeof risk.choice === 'string')).flatMap(choiceNamesOf);
  if (![...names].some(name => known.has(name)) && !named(raised) && !named([...marked()])) return null;
  const answers = Object.values(isPlainObject(typed.node_summaries) ? typed.node_summaries : {})
    .flatMap(summary => (isPlainObject(summary) && Array.isArray(summary.decisions) ? summary.decisions : []))
    .concat(entry.decisions.filter(each => FOLDED_ANSWERS.has(each)))
    .filter(each => isPlainObject(each) && decisionOf(each)?.by === 'operator' && !isLeftOpen(each));
  if (answers.some(each => isChangeRecord(each) ? hasTime(item) && each.at === at : named(namesOf(each)))) return null;
  const asked = askedQuestions(node, runDir).flatMap(each => [each.id, wordsName(each.question)]);
  if (named([...asked, ...Object.keys(held?.asked_triage ?? {}), ...Object.keys(entry.asked_triage ?? {})])) return null;
  const nobody = 'and nobody was asked that choice';
  if (!hasTime(item)) return `it names a person and no time, ${nobody}`;
  if (!answers.some(each => each.at === at && each.answered_by === who)) return `it carries a time that no answer of that person has, ${nobody}`;
  return (item.question_id ?? '') === '' ? `it carries the time of another answer and no question_id, ${nobody}` : null;
}

/** The words of a recorded answer as two are compared, '' for one that gives none. */
function answerWords(item) {
  return choiceKey(decisionOf(item)?.answer);
}

/** The name the words of an asked question give (`askedKey`), or null for no words. */
function wordsName(question) {
  const key = askedKey(question);
  return key === '' ? null : choiceName(key);
}

/** Whether `item` says when it was given: an `at` that is absent, null or empty says nothing. */
function hasTime(item) {
  return (item.at ?? '') !== '';
}

/** The questions in `node`'s own request file; none when there is no such file or it cannot be read. */
function askedQuestions(node, runDir) {
  if (runDir === null) return [];
  try {
    return requestQuestions(parseState(fs.readFileSync(path.join(runDir, 'gates', `${node}${REQUEST_SUFFIX}`), 'utf8'))) ?? [];
  } catch {
    return [];
  }
}

/**
 * Is `item`, sent as a person's, one `prior` already holds as the run's or a
 * host's: the same answer, with nothing it says of the question, the attempt
 * or the time different? It was warned of when it was first recorded.
 */
function heldAsTheRuns(item, prior, same = sameGiven) {
  return Array.isArray(prior) && prior.some(other => isPlainObject(other) && decisionOf(other)?.by === 'run' && same(other, item)
    && ['question_id', 'choice', 'question', 'attempt', 'at'].every(key => !Object.hasOwn(item, key) || sameValue(item[key], other[key])));
}

/**
 * A task node's `decisions` under the Copilot build's report of who answered
 * the run's last question (`evidence`, from `answerEvidence`, not null), read
 * after `assertItems`. Each operator-shaped item is judged in this order:
 *
 * - one that records a choice the person settled in the note of the change
 *   sending the step back (`fromNote`) is theirs, proven by that revise, and
 *   kept, also where an unproven copy of it is held as the host's;
 * - one that gives the answer a held host answer gave — the same
 *   `question_id`, attempt (1 when absent) and answer (`sameGiven`) — is
 *   recorded as that held item: a host's pick sent again in a person's shape
 *   stays the host's, under any note;
 * - one that gives the answer a held operator answer gave, matched the same
 *   way, in the current attempt or an earlier one, is kept: a person's answer
 *   sent again stays the person's;
 * - one the note covers (`answerCovered`) is a person's, and kept;
 * - one `needsApproval` reads as approval-class is refused
 *   (`state-answer-needs-person`): a person must answer it;
 * - any other is the host's pick (`asHostAnswer`), and `turned(item, {owner,
 *   why})` is told of it.
 *
 * An item sent as taken by default (`by: default`) is the host's too when it
 * gives the answer a held host answer gave, or when a `host` note asked its
 * `question_id`: the host answered that question, so the pick is recorded as
 * the host's (refused first, as above, when it reads as approval-class). Any
 * other default is left as it is.
 *
 * An answer block the writer folded gets no exemption of its own here. Items
 * already recorded as the run's, a host's included, are left as they are.
 */
function hostSettled(decisions, prior, { evidence, same = sameGiven, fromNote = () => false, needsApproval = () => false, turned = () => {} }) {
  if (!Array.isArray(decisions)) return decisions;
  const held = Array.isArray(prior) ? prior.filter(isPlainObject) : [];
  const heldLike = (item, isHeld) => held.find(other => isHeld(other) && other.question_id === item.question_id
    && (attemptNumber(other) ?? 1) === (attemptNumber(item) ?? 1) && same(other, item));
  return decisions.map(item => {
    if (isPlainObject(item) && decisionOf(item)?.by === 'default') return hostDefault(item);
    if (!isPlainObject(item) || decisionOf(item)?.by !== 'operator') return item;
    if (fromNote(item)) return item;
    if (typeof item.question_id === 'string') {
      const host = heldLike(item, isHostAnswer);
      if (host) return host;
      if (heldLike(item, other => decisionOf(other)?.by === 'operator')) return item;
    }
    if (answerCovered(evidence, { kind: 'step', questionId: item.question_id })) return item;
    if (needsApproval(item)) {
      const read = decisionOf(item);
      const id = typeof item.question_id === 'string' && item.question_id !== '' ? item.question_id : JSON.stringify(read.question ?? read.decision);
      throw needsPerson(`an answer to ${id}, which the run's policy classes for approval`, { subject: 'question' });
    }
    turned(item, {
      owner: 'the host\'s own pick',
      why: 'the question tool reported no person\'s answer to it. Ask the question again when a person must settle it',
    });
    return asHostAnswer(item);
  });

  function hostDefault(item) {
    if (typeof item.question_id !== 'string' || item.question_id === '') return item;
    const host = heldLike(item, isHostAnswer);
    if (host) return host;
    if (evidence?.host !== true || !evidence.questions.includes(item.question_id)) return item;
    if (needsApproval(item)) {
      throw needsPerson(`an answer to ${item.question_id}, which the run's policy classes for approval`, { subject: 'question' });
    }
    return asHostAnswer(item);
  }
}

/**
 * An in-step pick nobody answered, as the host's: the person's provenance a
 * session sent with it (`answered_by`, `via`, `actor`, `on_behalf_of`)
 * dropped, `by: run`, and the shipped host as its `actor`. Everything else —
 * the question, the answer, the recommendation, the round and the attempt —
 * is kept, and `as_recommended` filled as for a person's answer.
 */
function asHostAnswer(item) {
  const { answered_by: _answeredBy, via: _via, actor: _actor, [ON_BEHALF_OF]: _onBehalfOf, ...rest } = item;
  return withAsRecommended({ ...rest, by: 'run', actor: { kind: 'host', id: SHIPPED_HOST } });
}

/**
 * Whether an in-step answer at task node `node` needs a person's approval, in
 * a run that classes questions: the policy loaded now classes its
 * `question_id` `approve` (`triageFor`, read as `classQuestions` reads it) —
 * or the policy is not the one the freeze recorded (`policy_hash`), so its
 * class cannot be read, and any answer does.
 */
function approvalClassed(item, node, typed, runDir, policyNow) {
  const orchestrator = isPlainObject(typed.orchestrator) ? typed.orchestrator : {};
  const loaded = policyNow();
  if (orchestrator.policy_hash !== loaded.hash) return true;
  if (typeof item.question_id !== 'string' || item.question_id === '') return false;
  const workflow = isPlainObject(typed.workflow) ? typed.workflow : {};
  const triage = triageFor({
    policy: loaded.policy,
    workflow: workflow.name,
    kind: 'question',
    id: item.question_id,
    declaredIds: declaredQuestionIds(runDir === null ? null : definitionPathOf(typed, runDir), node),
  });
  return triage?.class === 'approve';
}

/**
 * `decisions` with the held `question_id` on an answer sent again without one:
 * the same answer (`same`) to a question in the same words. Left out, the
 * repeat would stand beside the answer it repeats, as another one.
 */
function withHeldIds(decisions, prior, same) {
  if (!Array.isArray(decisions) || !Array.isArray(prior)) return decisions;
  const current = prior.filter(other => isPlainObject(other) && typeof other.question_id === 'string' && other.question_id !== ''
    && decisionOf(other)?.by === 'operator' && !isChangeRecord(other) && !isEarlierAnswer(other, prior));
  return decisions.map(item => {
    if (!isPlainObject(item) || (item.question_id ?? '') !== '' || decisionOf(item)?.by !== 'operator' || isChangeRecord(item)) return item;
    const asked = askedKey(decisionOf(item)?.question);
    if (asked === '') return item;
    const ids = new Set(current.filter(other => askedKey(decisionOf(other)?.question) === asked && same(other, item)).map(other => other.question_id));
    const [id] = ids;
    if (ids.size !== 1 || decisions.some(other => isPlainObject(other) && other.question_id === id)) return item;
    return { ...item, question_id: id };
  });
}

/** Whether `item` asks in words of its own, though a person's answers `prior` holds stand under its `question_id`: then none of them names who gave it. */
function isReworded(item, prior) {
  const now = askedKey(decisionOf(item)?.question);
  if (!Array.isArray(prior) || (item.question_id ?? '') === '' || now === '') return false;
  const under = prior.filter(each => isPlainObject(each) && each.question_id === item.question_id && decisionOf(each)?.by === 'operator' && !isPlaceholderName(each.answered_by));
  return under.length > 0 && under.every(each => ![now, ''].includes(askedKey(decisionOf(each)?.question)));
}

/** Is `item` a current operator answer `prior` already holds, sent again? One with no `question_id` is known by its words throughout (`repeats`). */
function isRecordedAnswer(item, prior, same = sameGiven) {
  if (!Array.isArray(prior)) return false;
  if ((item.question_id ?? '') === '') {
    return prior.some(other => isPlainObject(other) && decisionOf(other)?.by === 'operator' && !isEarlierAnswer(other, prior) && repeats(other, item, same));
  }
  return prior.some(other => isPlainObject(other) && other.question_id === item.question_id
    && decisionOf(other)?.by === 'operator' && !isEarlierAnswer(other, prior) && same(other, item));
}

/**
 * The `answered_by` of an answer passed on in a driven run by somebody it does
 * not name. A placeholder (`isPlaceholderName`), so no reader takes it for a
 * person; the field is there because a driver reads an answer without one as
 * nobody's.
 */
const UNNAMED_RELAY = 'operator';

/**
 * `item`, an answer that comes with a name, with how it reached the run where
 * that is known; the caller stamps the `actor` (`stampAnswers`).
 *
 * - One the run already holds (`held`) says what the held one says of its `via`
 *   and who acted, and gains nothing the record lacks: nobody knows it by now.
 *   At a checkpoint asked again (`current` false) only one with the held
 *   answer's own time is that answer.
 * - One that repeats a coordinator's or an agent's held answer is still theirs,
 *   whoever it names, unless it is newer (`isNewer`): then it is a new answer.
 * - One folded in this write (`brought`) has it from the driver's answer.
 * - One a driver's own file holds (`given`, `givenInDriver`) says what that file
 *   says of who gave it, whatever the session wrote and also once the run is at
 *   the terminal. Where that cannot be told, nobody is credited.
 * - One taken from a change's note (`source`) was given as that change was,
 *   whatever the session sent with it.
 * - Any other with no `via`, no `actor` and no `on_behalf_of` was given at the
 *   terminal in a run no driver answers. In a driven run nothing is guessed.
 */
function withRoute(item, { via, held = null, current = true, same = sameGiven, brought = () => false, given = () => undefined, source = () => undefined }) {
  if (!isPlainObject(item) || decisionOf(item)?.by !== 'operator') return item;
  const relayed = DRIVEN_VIA.has(via) || !current ? undefined : relayedAs(item, held, same);
  if (relayed !== undefined) {
    const { via: _via, actor: _actor, [ON_BEHALF_OF]: _behalf, ...rest } = item;
    return withProvenance({ ...rest, answered_by: relayed.answered_by, ...(hasTime(relayed) ? { at: relayed.at } : {}), ...(Object.hasOwn(relayed, 'via') ? { via: relayed.via } : {}) }, relayed);
  }
  // In a driven run an answer that names nobody has rules of its own.
  if (isPlaceholderName(item.answered_by)) return DRIVEN_VIA.has(via) || brought(item) ? item : asGiven(item, given(item));
  const has = key => (item[key] ?? null) !== null;
  const known = (Array.isArray(held) ? held : []).findLast(other => isPlainObject(other) && decisionOf(other)?.by === 'operator' && other.answered_by === item.answered_by
    && (hasTime(item) ? item.at === other.at : current && !isEarlierAnswer(other, held)) && (other.option ?? null) === (item.option ?? null) && repeats(other, item, same));
  if (known !== undefined) {
    return withProvenance(has('via') || !Object.hasOwn(known, 'via') ? item : { ...item, via: known.via }, known);
  }
  if (brought(item)) return item;
  const file = given(item);
  if (file !== undefined) return asGiven(item, file);
  const change = source(item);
  if (change !== undefined) {
    const { via: _via, actor: _actor, [ON_BEHALF_OF]: _onBehalfOf, ...rest } = item;
    const { actor, [ON_BEHALF_OF]: behalf } = provenanceOf(change);
    return { ...rest, ...(change.via === undefined ? {} : { via: change.via }), ...(actor === undefined ? {} : { actor }), ...(behalf === undefined ? {} : { [ON_BEHALF_OF]: behalf }) };
  }
  return DRIVEN_VIA.has(via) || has('via') || has('actor') || has(ON_BEHALF_OF) ? item : { ...item, via };
}

/**
 * The held answer that `item` says again when nobody who is a person gave it:
 * to the same question, the same answer, and no newer one. Under the name of
 * who gave it, a later time makes it no other answer.
 */
function relayedAs(item, held, same = sameGiven) {
  const list = Array.isArray(held) ? held.filter(isPlainObject) : [];
  return list.findLast(other => decisionOf(other)?.by === 'operator' && (other.actor ?? null) !== null && !byPerson(other) && !answeredByHost(other) && !isEarlierAnswer(other, list)
    && (item.question_id ?? null) === (other.question_id ?? null) && (item.option ?? null) === (other.option ?? null) && same(other, item)
    && ((isPlainObject(item.actor) ? item.actor.id : item.answered_by) === other.actor.id || item.answered_by === other.answered_by || !isNewer(item, other)));
}

/** Whether the answer `item` was given after `held` to the same question: in a later round, or at a later time. */
const isNewer = (item, held) => (Object.hasOwn(item, 'round') && roundOf(item) > (roundOf(held) ?? 1)) || (hasTime(item) && hasTime(held) && compareStamps(item.at, held.at) > 0);

/** Whether `item` is another answer than `held` under the same id, in the same words: given later, or to a question in other words, as another issue of the same number asks. */
function isAnew(item, held) {
  const [now, then] = [item, held].map(each => askedKey(decisionOf(each)?.question));
  return isNewer(item, held) || (now !== '' && then !== '' && now !== then);
}

/** `item` as the driver's `answer` says it was given; credited to nobody where several could be it (`{doubt}`), and itself where there is none. */
function asGiven(item, answer) {
  if (answer === undefined) return item;
  // Whom the session says it was given for stays where the file says nothing of it: it credits nobody with more.
  const { via: _via, actor: _actor, ...rest } = item;
  // Several names stand for one nobody can tell, never the account's own.
  if (answer.doubt) return { ...rest, answered_by: isPlaceholderName(item.answered_by) ? answer.names.join(' or ') || UNKNOWN_GIVER : item.answered_by };
  // A value that cannot be written is left out, as `usableProvenance` leaves it: the answer then credits nobody.
  const { actor, [ON_BEHALF_OF]: behalf } = Object.fromEntries(Object.entries(provenanceOf(answer)).filter(([, value]) => blockSafe(value)));
  return { ...rest, ...(!hasTime(item) && hasTime(answer) && !Number.isNaN(Date.parse(answer.at)) ? { at: answer.at } : {}), answered_by: isPlaceholderName(answer.answered_by) ? isPlaceholderName(item.answered_by) ? UNKNOWN_GIVER : item.answered_by : answer.answered_by.trim(),
    ...(oneLine(answer.via) === '' ? {} : { via: oneLine(answer.via) }), ...(actor === undefined ? {} : { actor }), ...(behalf === undefined ? {} : { [ON_BEHALF_OF]: behalf }) };
}

/** Who gave an answer a driver's file holds and nobody can tell. */
export const UNKNOWN_GIVER = 'somebody in the driver';

/**
 * The user's answers among `decisions`, each naming the person who gave it.
 * `answered_by` names a person — a cockpit with several operators shows it —
 * and a model left to write it wrote `user`, `operator` or its own guess, three
 * spellings in one run. So the writer stamps it: an answer with no name, or a
 * placeholder, gets the operator's name (`operatorName`) and, when it says no
 * `via`, the way the run is driven (`answerVia`), since only an answer given in
 * session arrives without one. A name the answer carries — from a driver's
 * answer line — is kept, and so is a `via` it carries. An answer whose `via`
 * reads `terminal` once stamped is then credited to that person as its
 * `actor` (`withPersonActor`), a named one sent without a `via` in a run no
 * driver answers included (`withRoute`); one with no `via`, or a driver's, gains none,
 * and a decision the run, an audit or a default settled is never touched.
 * An answer sent with its `answer` and `recommended` but no `as_recommended`
 * gains it too (`withAsRecommended`), so a brief counting the user's choices
 * never reads a missing key as a choice against the recommendation.
 *
 * An answer with no name that repeats a current one of `prior`, those already
 * held (`repeats`), is that person's: it takes the held name and `via`. One
 * with another time is a new answer, whoever gave the one before.
 *
 * In a run a driver answers, one passed on for somebody (`on_behalf_of`) with
 * no name of who passed it on gets the fixed word `UNNAMED_RELAY`: the account
 * the run uses is not who did. At the terminal the person there did.
 */
function stampAnswers(decisions, runDir, via, prior = null, same = sameGiven) {
  const held = Array.isArray(prior) ? prior.filter(other => isPlainObject(other) && decisionOf(other)?.by === 'operator'
    && !isPlaceholderName(other.answered_by) && !isEarlierAnswer(other, prior)) : [];
  return decisions.map(item => {
    if (!isPlainObject(item) || decisionOf(item)?.by !== 'operator') return item;
    const judged = withAsRecommended(item);
    if (!isPlaceholderName(judged.answered_by)) return withPersonActor(judged);
    const again = held.find(other => repeats(other, judged, same) && (!hasTime(judged) || judged.at === other.at));
    if (again !== undefined) {
      return withPersonActor({ ...judged, answered_by: again.answered_by, ...(Object.hasOwn(judged, 'via') || !Object.hasOwn(again, 'via') ? {} : { via: again.via }) });
    }
    const name = DRIVEN_VIA.has(via) && (judged[ON_BEHALF_OF] ?? null) !== null ? UNNAMED_RELAY : operatorName(runDir);
    return withPersonActor({ ...judged, answered_by: name, ...(Object.hasOwn(judged, 'via') ? {} : { via }) });
  });
}

/**
 * Whether `item` says again what `other`, held by the same step or checkpoint,
 * records: the same answer (`same`), in the same attempt and round, to the same
 * question. That is known by its `question_id`, and by its words where both
 * carry them; two items that name no question are one only in the same words
 * throughout, since a "Yes" fits any question.
 */
function repeats(other, item, same = sameGiven) {
  if ((attemptNumber(other) ?? 1) !== (attemptNumber(item) ?? 1) || !same(other, item)) return false;
  if (typeof item.option === 'string') return true;
  if ((roundOf(other) ?? 1) !== (roundOf(item) ?? 1) || (other.question_id ?? null) !== (item.question_id ?? null)) return false;
  const [held, sent] = [decisionOf(other), decisionOf(item)];
  const [asked, now] = [askedKey(held?.question), askedKey(sent?.question)];
  if (asked !== '' && now !== '') return asked === now;
  return (item.question_id ?? null) !== null || (asked === now && held?.decision === sent?.decision);
}

/**
 * How two answers recorded on `node` are compared (`sameGiven`), with the
 * options of the question the first of them answers: those of the step's own
 * request, else the ways of the open choice it names or asks in its words.
 * They are read once, and only when the words alone do not settle it.
 */
function answerMatcher(typed, node, runDir) {
  let asked = null;
  let choices = null;
  const optionsFor = items => {
    asked ??= askedQuestions(node, runDir);
    const ids = new Set(items.flatMap(item => [item.question_id, item.choice]).filter(id => typeof id === 'string' && id !== ''));
    const keys = new Set(items.map(item => askedKey(decisionOf(item)?.question)).filter(key => key !== ''));
    const question = asked.find(each => ids.has(each.id) && (keys.size === 0 || keys.has(askedKey(each.question))));
    if (question !== undefined) return (Array.isArray(question.options) ? question.options : []).filter(isPlainObject);
    choices ??= runChoices(typed);
    const choice = choices.find(each => each.names.some(name => ids.has(name))) ?? choices.find(each => keys.has(askedKey(each.question)));
    return (choice?.ways ?? []).map(({ id, way, brings }) => ({ id, label: way, description: brings }));
  };
  return (one, other) => sameGiven(one, other, () => optionsFor([one, other]));
}

/**
 * When each answer this write records was given: the `at` of every answer of a
 * person, or of the host standing in for one, that came with none, on the
 * summaries the patch sent, gates and steps alike. Runs after a driver's answer
 * has been folded, so a driver's own time is already on it. Returns whether it
 * wrote.
 *
 * - An answer already held, sent again, keeps the time it was recorded with;
 *   one held with no time is left without, since nobody knows when it was
 *   given. A gate's is the same answer only while the gate was already
 *   completed: asked again, the same option is a new answer.
 * - Any other takes the write's own stamp, which is when the session recorded
 *   what the person had just said.
 * - An answer a driver brought never takes this clock: the driver knows when
 *   it was given, and a time of the engine's would pass for the driver's.
 * - What the run, an audit or a default settled, a held choice's approval and
 *   the values an answer set are no answers, and gain none. An answer to an
 *   open choice was stamped as it was taken (`sentPicks`).
 */
function stampAnswerTimes(doc, typed, sent, held, { before, now, changed, runDir }) {
  const summaries = isPlainObject(typed.node_summaries) ? typed.node_summaries : {};
  const route = answerVia(typed);
  const recorded = recordedNodes(doc);
  let wrote = false;
  for (const id of Object.keys(sent)) {
    if (!Object.hasOwn(summaries, id) || !isPlainObject(summaries[id]) || !Array.isArray(summaries[id].decisions)) continue;
    const gate = isGateSummary(recorded, id);
    const prior = Object.hasOwn(held, id) && isPlainObject(held[id]) && Array.isArray(held[id].decisions) ? held[id].decisions.filter(isPlainObject) : [];
    const same = answerMatcher(typed, id, runDir);
    const again = (other, item) => repeats(other, item, same)
      && (!gate || (Object.hasOwn(other, 'attempt') === Object.hasOwn(item, 'attempt') && (Object.hasOwn(item, 'attempt') || before[id] === 'completed')));
    const decisions = summaries[id].decisions.map(item => {
      if (!isPlainObject(item) || (typeof item.at === 'string' && item.at !== '')) return item;
      if (!(isHostAnswer(item) || decisionOf(item)?.by === 'operator') || isApproval(item) || isSettlement(item, id) || (gate && isChoiceItem(item))) return item;
      const first = prior.find(other => again(other, item));
      if (first !== undefined) return typeof first.at === 'string' && first.at !== '' ? { ...item, at: first.at } : item;
      return (item.via ?? route) === 'terminal' ? { ...item, at: now } : item;
    });
    if (sameValue(decisions, summaries[id].decisions)) continue;
    doc.set(['node_summaries', id], block(id, { ...summaries[id], decisions }, 2));
    if (!changed.includes(`node_summaries.${id}`)) changed.push(`node_summaries.${id}`);
    wrote = true;
  }
  return wrote;
}

/**
 * An in-node answer with `as_recommended` filled from its own `answer` and
 * `recommended`: true when the two read the same once each is trimmed, rid of
 * a trailing "(Recommended)" and compared without regard to case — a picker
 * labels the recommended option with that suffix, and the label is what an
 * answer is often recorded as. Left as it is when it already carries the key,
 * whatever its value, or when either text is missing or not a string.
 */
function withAsRecommended(item) {
  if (Object.hasOwn(item, 'as_recommended')) return item;
  if (typeof item.answer !== 'string' || typeof item.recommended !== 'string') return item;
  return { ...item, as_recommended: optionText(item.answer) === optionText(item.recommended) };
}

/** An option's text as `withAsRecommended` compares it. */
function optionText(text) {
  return text.trim().replace(/\s*\(recommended\)$/i, '').toLowerCase();
}

/** The driven `via` values an answer given in session is stamped with; any other is `terminal`. */
const DRIVEN_VIA = new Set(['cockpit', 'dispatch']);

/**
 * How an answer given in this run's session reached it: `dispatch` in a
 * dispatched run (`isDispatchedRun`), whether its driver records the legacy
 * `kind: dispatch` or a cockpit with a `dispatch_id`; `cockpit` when a cockpit
 * drives the run directly; `terminal` when no driver is set or the driver is
 * the terminal. A dispatched run's answers say `dispatch` on either form, so a
 * reader of `via` reads one value for them across runs recorded both ways.
 * The one default for every answer the engine stamps, a revise's included.
 */
export function answerVia(state) {
  if (isDispatchedRun(state)) return 'dispatch';
  const orchestrator = isPlainObject(state?.orchestrator) ? state.orchestrator : null;
  const kind = isPlainObject(orchestrator?.driver) ? orchestrator.driver.kind : undefined;
  return DRIVEN_VIA.has(kind) ? kind : 'terminal';
}

/** The hosts whose after-question hook leaves a note the state writer reads. */
const NOTE_HOSTS = new Set(['copilot', 'codex', 'agy', 'opencode']);

/**
 * The note the Copilot, Codex, Antigravity CLI and opencode builds'
 * after-question hook leaves beside the run's state: who answered the last question the session asked with the question
 * tool — `{outcome: person|host|none, at, questions, answers?, typed?}`, plus
 * `bound: true` once a write has used part of it. Retired, it is renamed to
 * ASK_RESULT_USED: by the next question `--ask` prints (`workflow.mjs`) and by
 * the first write that records answers on its strength (`retireNote`).
 */
export { ASK_RESULT, ASK_RESULT_USED };

/**
 * What the run holds about who answered its last question, read from the
 * state before a write's patch lands; null when there is nothing to judge, and
 * the write takes every path it took before the hook existed. It is null
 * unless `host` (the host this copy ships for, unless a caller names another)
 * is Copilot, Codex, the Antigravity CLI or opencode, the run directory is known, the run is answered in
 * session (`answerVia` is `terminal`), and the run holds a note (ASK_RESULT)
 * or, on Copilot, a retired one (ASK_RESULT_USED): a run the hook never
 * reported on has no evidence either way. On Codex only a current note counts,
 * so with none, or only a retired one, a typed answer stands on the session's
 * word, as on Claude Code; Codex's typed reply to a question is the fallback
 * when its question tool is refused. The Antigravity CLI's build reads a note
 * as Codex's does: only a current one counts. opencode takes the Codex rule
 * too: its typed reply is the fallback when its question form is dismissed.
 *
 * Otherwise `{person: true, questions, empty, answers, typed, bound, text}` for a
 * current note whose outcome is `person` — `questions` the property ids the
 * question asked, `empty` those of the same form left without an answer,
 * `answers` the parsed value(s) or undefined, `typed` the
 * properties the person answered in their own words, `text` the note as read,
 * which `retireNote` retires only while the file still holds it — and
 * `{person: false, host, questions}` for anything else: a `host` or `none`
 * note, a `person` note whose answer is empty (`emptyAnswer`), one that cannot
 * be read, or only a retired one. `host` is true for a current `host` note
 * (the host answered, nobody was there), and `questions` the property ids that
 * note asked; for anything else `host` is false and `questions` empty.
 */
export function answerEvidence(runDir, state, host = SHIPPED_HOST) {
  if (!NOTE_HOSTS.has(host) || runDir === null || runDir === undefined) return null;
  let text = null;
  try {
    text = fs.readFileSync(path.join(runDir, ASK_RESULT), 'utf8');
  } catch (err) {
    // A note that is there but cannot be read is still the hook's report.
    if (err?.code !== 'ENOENT') text = '';
  }
  if (text === null && (host === 'codex' || host === 'agy' || host === 'opencode' || !fs.existsSync(path.join(runDir, ASK_RESULT_USED)))) return null;
  if (answerVia(state) !== 'terminal') return null;
  let note = null;
  try {
    note = text === null ? null : JSON.parse(text);
  } catch {
    note = null;
  }
  const ids = list => (Array.isArray(list) ? list.filter(id => typeof id === 'string') : []);
  if (isPlainObject(note) && note.outcome === 'host') return { person: false, host: true, questions: ids(note.questions) };
  if (!isPlainObject(note) || note.outcome !== 'person' || emptyAnswer(note.answers)) return { person: false, host: false, questions: [] };
  return { person: true, questions: ids(note.questions), empty: ids(note.empty), answers: note.answers, typed: ids(note.typed), bound: note.bound === true, text };
}

/**
 * Is a person note's parsed answer empty — a blank string, or a map holding no
 * value that is not blank? An empty answer is never a person's answer.
 */
function emptyAnswer(answers) {
  const blank = value => typeof value === 'string' && value.trim() === '';
  if (typeof answers === 'string') return blank(answers);
  if (isPlainObject(answers)) return Object.values(answers).every(value => blank(value) || value === null);
  return false;
}

/**
 * Does `evidence` (`answerEvidence`) make `answer` a person's? `answer` is
 * one of four kinds:
 *
 * - `{kind: 'checkpoint', option, mark?}` — a gate's or `held-approval`'s
 *   answer, with the mark a marking continue carries: covered by a note that
 *   is not bound, that asked the checkpoint form's property (FORM_PROPERTY),
 *   and whose chosen value is `option` (`chose`).
 * - `{kind: 'send-back', option}` — the answer a revise reset carries: as a
 *   checkpoint answer, or by a note that is not bound and asked the revise
 *   note's property (NOTE_PROPERTY).
 * - `{kind: 'choice', choice, way?}` — an answer to an open choice: covered by a
 *   note that is not bound and asked the checkpoint form's property, and whose
 *   value is that way's or the person's own words (`choseWay`).
 * - `{kind: 'step', questionId}` — an in-step answer: covered by any note
 *   that is not bound, and by a bound one only for the question ids it lists;
 *   never for one the form showed and the person left empty.
 *
 * Without a person's note nothing is covered.
 */
export function answerCovered(evidence, answer) {
  if (!evidence?.person) return false;
  const { questions, bound } = evidence;
  if (answer.kind === 'step') return !evidence.empty?.includes(answer.questionId) && (!bound || questions.includes(answer.questionId));
  if (bound) return false;
  if (answer.kind === 'choice') return questions.includes(FORM_PROPERTY) && choseWay(evidence, answer.choice, answer.way);
  const checkpoint = questions.includes(FORM_PROPERTY) && chose(evidence, answer.option, answer.mark);
  return answer.kind === 'send-back' ? checkpoint || questions.includes(NOTE_PROPERTY) : checkpoint;
}

/**
 * Did the person give this answer to an open choice: the form's value is the
 * way's, `<choice>/<way id>`, or their own words, which the session maps to a
 * way or records as they stand. A note that holds no value is no answer here,
 * since nothing would say which way it was.
 */
function choseWay({ answers, typed }, choice, way) {
  const value = isPlainObject(answers) ? answers[FORM_PROPERTY] : answers;
  if (typeof value !== 'string' || value.trim() === '') return false;
  return typed.includes(FORM_PROPERTY) || (typeof way === 'string' && value === `${choice}/${way}`);
}

/**
 * Did the person choose `option` in the checkpoint form? Yes when the note
 * parsed no value (it is judged by the property alone), or when the form's
 * value — the note's `answers` for a one-property form, its FORM_PROPERTY
 * entry for a map — is `option`, or is the person's own words (`typed`: the
 * session maps them to an option). A value that is missing or blank is no
 * answer, typed or not, and covers no option.
 *
 * A form row may stand for one option among several rows of it — a direction
 * or a direction made clickable — and its value is then `<option>/<suffix>`:
 * read as `option` when the part before the slash is `option`, so as an
 * option the gate offers. When the answer carries a `mark` (the marking
 * continue), the suffix must also be the marked direction, so the note proves
 * the direction picked as well as the option. A value whose part before the
 * slash is another option is read as any other value, and covers nothing.
 */
function chose({ answers, typed }, option, mark = undefined) {
  if (answers === undefined || answers === null) return true;
  const value = isPlainObject(answers) ? answers[FORM_PROPERTY] : answers;
  if (typeof value !== 'string' || value.trim() === '') return false;
  if (typed.includes(FORM_PROPERTY)) return true;
  if (typeof option !== 'string') return false;
  if (value === option) return true;
  if (!value.startsWith(`${option}/`)) return false;
  const suffix = value.slice(option.length + 1);
  return suffix !== '' && (!isPlainObject(mark) || mark.direction === suffix);
}

/**
 * The refusal for an answer that is not a person's. `what` completes "this
 * write records …" — `an answer at <gate>`, `<gate> skipped while it is still
 * on the run's path`, or for an in-step question `an answer to <id>, which the
 * run's policy classes for approval` with `subject: 'question'`. `skip` adds
 * the clause for a checkpoint recorded skipped. On Codex (`host`, the host
 * this copy ships for unless a caller names one) the way on is to ask again
 * through the engine, then as typed text: Codex has no autopilot to switch off.
 * On the Antigravity CLI it is to ask again through the engine, then with
 * ask_question, and in print mode, where nobody can answer, to stop. On
 * opencode the same as on Codex, worded for its question tool, which has no
 * autopilot either.
 */
export function needsPerson(what, { subject = 'checkpoint', skip = false, host = SHIPPED_HOST } = {}) {
  if (host === 'agy') {
    // A note that is no person's answer came back empty, User Skipped, or
    // naming another option; headless, the CLI answers every question empty.
    return new Refusal('state-answer-needs-person',
      `this write records ${what}, but ask_question returned no person's answer to it — it came back empty, User Skipped, `
      + `or with another option than this write records — so the answer is the session's own pick. A person must answer this ${subject}. `
      + 'Nothing was written. Ask it again through the engine — a gate\'s ask again: call, or the step\'s own --ask call — which records the question afresh, '
      + 'then ask it with ask_question. A session with no terminal (print mode) cannot ask: stop, and tell the person to continue the run in an interactive session. '
      + `Never send the answer again with a name, ${skip ? 'never record the checkpoint completed without one, and never skip a checkpoint the run has to ask' : 'and never record the checkpoint completed without one'}`);
  }
  if (host === 'opencode') {
    // A note that is no person's answer came back from a dismissed form, an
    // empty or Unanswered answer, or one naming another option.
    return new Refusal('state-answer-needs-person',
      `this write records ${what}, but the question tool returned no person's answer to it — the form was dismissed, or it came back empty or Unanswered, `
      + `or with another option than this write records — so the answer is the session's own pick. A person must answer this ${subject}. `
      + 'Nothing was written. Ask it again through the engine — a gate\'s ask again: call, or the step\'s own --ask call — which records the question afresh, '
      + 'then ask it with the question tool, or as plain text in your message and end the turn, and record the answer the person types in the next turn. '
      + `Never send the answer again with a name, ${skip ? 'never record the checkpoint completed without one, and never skip a checkpoint the run has to ask' : 'and never record the checkpoint completed without one'}`);
  }
  if (host === 'codex') {
    // Codex has no autopilot: a note that is no person's answer came back from
    // the tool empty, with None of the above and no note, or naming another option.
    return new Refusal('state-answer-needs-person',
      `this write records ${what}, but request_user_input returned no person's answer to it — it came back empty, with None of the above and no note, `
      + `or with another option than this write records — so the answer is the session's own pick. A person must answer this ${subject}. `
      + 'Nothing was written. Ask it again through the engine — a gate\'s ask again: call, or the step\'s own --ask call — which records the question afresh, '
      + 'then ask it with request_user_input, or as plain text in your message and end the turn, and record the answer the person types in the next turn. '
      + `Never send the answer again with a name, ${skip ? 'never record the checkpoint completed without one, and never skip a checkpoint the run has to ask' : 'and never record the checkpoint completed without one'}`);
  }
  return new Refusal('state-answer-needs-person',
    `this write records ${what}, but the question tool returned no person's answer to it — under Copilot's autopilot `
    + 'it reports that nobody is available; a skipped, declined, cancelled or failed question, or one never asked with '
    + `the tool, is the same — so the answer is the session's own pick. A person must answer this ${subject}. `
    + `Nothing was written. Stop here: name the ${subject}, tell the person to switch Copilot to interactive mode if `
    + 'autopilot is on and resume the run, then ask it again with the question tool from its brief. Never send the '
    + `answer again with a name, ${skip ? 'never record the checkpoint completed without one, and never skip a checkpoint the run has to ask' : 'and never record the checkpoint completed without one'}`);
}

/**
 * The refusal for a write that skips the checkpoint `id`, still on the run's
 * path before the write, in the same write as the answer at `answered` that
 * may take it off: the path is judged on the state before the write, so the
 * skip is refused for its order, never as a pick nobody made.
 */
function skipBeforeAnswer(id, answered) {
  const gates = answered.join(', ');
  return new Refusal('state-skip-before-answer',
    `this write records ${id} skipped in the same write as the answer at ${gates}, and ${id} is still on the run's path until that answer is recorded. `
    + 'Nothing was written. Record the checkpoint\'s answer first, then skip what its answer takes off the path: '
    + `send the answer at ${gates} alone, then each skip in a write of its own, after the next node's brief`);
}

/**
 * The refusal for a write that completes the checkpoint `id` after a person
 * answered it, but carries no answer item: the answer sent flat on the node,
 * or not at all. Refused as an item out of shape, never as a pick with no
 * person behind it, which would tell the session to stop the run.
 */
function answerItemMissing(id) {
  return new Refusal('state-summary-item-invalid',
    `this write records ${id} completed with no answer among node_summaries.${id}.decisions, so the person's answer is not in it. `
    + `Nothing was written. A checkpoint's answer is one decisions item holding the chosen option's id, sent with the completion: `
    + `${answerPatch(id)} — `
    + 'never an answer key on the node. Send the write again in that shape; the person\'s answer still stands');
}

/**
 * Refuse a write that passes a checkpoint without a person's answer to it,
 * under `evidence` (`answerEvidence`, not null), before anything records,
 * approves or triages a gate's answer. `typed` is the document with the patch
 * applied, `prior` the state before it, `before` each node's status before it.
 *
 * - A gate or `held-approval` whose answer this write newly records (`fresh`)
 *   — or, on a write carrying a revise reset, any it judges — must be covered
 *   as a checkpoint answer, as a send-back answer under the reset.
 * - A frozen gate the patch moves to `completed` must be one of those; after
 *   a person's answer, one with no answer item at all is refused for its
 *   shape (`state-summary-item-invalid`), not as a pick nobody made.
 * - A frozen gate the patch moves to `skipped` must be off the run's path by
 *   the walk at the close (`atClose`, its `skipped`), read on `prior`.
 * - An answer to an open choice this write newly records (`picks`) must be
 *   covered too, and alone: one note answers one question, so a second answer
 *   of any kind in the same write has nobody behind it.
 *
 * Returns what of a person's note the write relied on, for `retireNote`:
 * `{whole: true}` for a checkpoint answer or an answer to an open choice, `{steps}` for the in-step question
 * ids it newly records as a person's (`newStepAnswers`), or null.
 */
function assertPersonAnswered({ typed, prior, patch, evidence, judged, fresh, regress, before, runDir, picks = [] }) {
  const frozen = isPlainObject(typed.workflow?.nodes) ? typed.workflow.nodes : {};
  const isGate = id => id === HELD_APPROVAL || (Object.hasOwn(frozen, id) && isPlainObject(frozen[id]) && frozen[id].kind === 'gate');
  const summaries = isPlainObject(typed.node_summaries) ? typed.node_summaries : {};
  const sendBack = regress !== null;
  const kind = sendBack ? 'send-back' : 'checkpoint';
  const answered = [...(sendBack ? judged : fresh)].filter(isGate);
  for (const id of answered) {
    const answer = gateAnswer(Object.hasOwn(summaries, id) && isPlainObject(summaries[id]) ? summaries[id].decisions : null);
    if (!answerCovered(evidence, { kind, option: answer?.option, mark: answer?.mark })) throw needsPerson(`an answer at ${id}`);
  }
  if (sendBack && answered.length === 0 && !answerCovered(evidence, { kind, option: null })) {
    throw needsPerson(`an answer at ${[...regress].find(isGate) ?? 'the checkpoint'}`);
  }
  picks.forEach(({ gate, item }, index) => {
    if (index === 0 && answered.length === 0 && answerCovered(evidence, { kind: 'choice', choice: item.choice, way: item.way })) return;
    throw needsPerson(`an answer at ${gate} to the open choice "${item.question}"`);
  });
  const nodes = isPlainObject(patch.nodes) ? patch.nodes : {};
  let offPath = null;
  for (const [id, entry] of Object.entries(nodes)) {
    if (id === HELD_APPROVAL || !isGate(id) || !isPlainObject(entry) || entry.status === before[id]) continue;
    if (entry.status === 'completed' && !answered.includes(id)) {
      // A continue the project's config took was held to the run's frozen
      // auto_continue before this check: no person is asked for it.
      if (CONTINUE_SOURCES.includes(currentAnswer(isPlainObject(summaries[id]) ? summaries[id].decisions : null)?.by)) continue;
      // A person answered, but the write carries no answer item to hold it:
      // the shape is wrong, not the answer, so the refusal names the shape.
      // An earlier attempt's revise still held there is no answer to this ask.
      if (evidence.person && currentAnswer(isPlainObject(summaries[id]) ? summaries[id].decisions : null) === null) throw answerItemMissing(id);
      throw needsPerson(`an answer at ${id}`);
    }
    if (entry.status !== 'skipped') continue;
    offPath ??= new Set(atClose({ doc: prior, runDir }).skipped);
    if (offPath.has(id)) continue;
    // The skip may follow from a checkpoint answer this same write records:
    // the path is read before the write, so the order is wrong, not the answer.
    if (answered.length > 0) throw skipBeforeAnswer(id, answered);
    throw needsPerson(`${id} skipped while it is still on the run's path`, { skip: true });
  }
  if (!evidence.person) return null;
  if (answered.length > 0 || picks.length > 0) return { whole: true };
  const steps = newStepAnswers(prior, typed, patch, { isGate, runDir }).filter(questionId => answerCovered(evidence, { kind: 'step', questionId }));
  return steps.length ? { steps } : null;
}

/**
 * The in-step question ids this write newly records a person's answer to: in
 * each step summary the patch sends, every operator-shaped item with a
 * `question_id` that `prior` did not hold with the same attempt and the same
 * answer (`sameGiven`). An answer sent again is not new.
 */
function newStepAnswers(prior, typed, patch, { isGate, runDir }) {
  const sent = isPlainObject(patch.node_summaries) ? Object.keys(patch.node_summaries) : [];
  const decisionsAt = (doc, id) => {
    const summaries = isPlainObject(doc.node_summaries) ? doc.node_summaries : {};
    const entry = Object.hasOwn(summaries, id) ? summaries[id] : null;
    return isPlainObject(entry) && Array.isArray(entry.decisions) ? entry.decisions : [];
  };
  const ids = new Set();
  for (const id of sent.filter(each => !isGate(each))) {
    const held = decisionsAt(prior, id);
    const same = answerMatcher(typed, id, runDir);
    for (const item of decisionsAt(typed, id)) {
      if (!isPlainObject(item) || typeof item.question_id !== 'string' || decisionOf(item)?.by !== 'operator') continue;
      const again = held.some(other => isPlainObject(other) && other.question_id === item.question_id
        && (attemptNumber(other) ?? 1) === (attemptNumber(item) ?? 1) && same(other, item));
      if (!again) ids.add(item.question_id);
    }
  }
  return [...ids];
}

/**
 * Retire the person's note a landed write relied on (`assertPersonAnswered`):
 * renamed to ASK_RESULT_USED — or, when the write's new answers were in-step
 * ones answering some but not all of the question ids the note lists, written
 * again with only the ids still unanswered and `bound: true`, so it covers
 * those alone. Only the note the write read is retired: the note is first
 * taken aside under a name of this process's own, in one rename, and judged
 * there. When it is not the text `answerEvidence` read (`evidence.text`) —
 * the hook reported a later question meanwhile — it goes back unless the hook
 * has written a newer one since, and nothing is retired; a note the hook
 * writes while this runs is never moved, narrowed or overwritten. A failure
 * is a warning: the write has already landed.
 */
export function retireNote(runDir, use, evidence, warnings) {
  const file = path.join(runDir, ASK_RESULT);
  const taken = `${file}.${process.pid}.taken`;
  const scratchFile = `${file}.${process.pid}.tmp`;
  try {
    try {
      fs.renameSync(file, taken);
    } catch (err) {
      if (err?.code === 'ENOENT') return;
      throw err;
    }
    const current = fs.readFileSync(taken, 'utf8');
    if (current !== evidence.text) {
      placeUnlessThere(taken, file);
      return;
    }
    const answered = use.whole ? [] : evidence.questions.filter(id => use.steps.includes(id));
    if (answered.length > 0 && answered.length < evidence.questions.length) {
      const rest = { ...JSON.parse(current), questions: evidence.questions.filter(id => !answered.includes(id)), bound: true };
      fs.writeFileSync(scratchFile, `${JSON.stringify(rest)}\n`, 'utf8');
      placeUnlessThere(scratchFile, file);
    } else {
      fs.renameSync(taken, path.join(runDir, ASK_RESULT_USED));
    }
  } catch (err) {
    warnings.push({ file: ASK_RESULT, code: 'ask-result-unretired', message: err && err.message ? String(err.message) : String(err) });
  } finally {
    for (const leftover of [taken, scratchFile]) {
      try { fs.rmSync(leftover, { force: true }); } catch { /* nothing to clean */ }
    }
  }
}

/**
 * Put `from` at `to` unless a file is already there — the hook's newer note,
 * which wins — and remove `from` either way. A hard link places it whole in
 * one step and refuses an existing file; where the file system has no links,
 * an exclusive copy does the same.
 */
function placeUnlessThere(from, to) {
  try {
    fs.linkSync(from, to);
  } catch (err) {
    if (err?.code !== 'EEXIST') {
      try {
        fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
      } catch (copyErr) {
        if (copyErr?.code !== 'EEXIST') throw copyErr;
      }
    }
  }
  fs.rmSync(from, { force: true });
}

let operatorNameCache = null;

/**
 * The name of the person at this terminal: `git config user.name` in the
 * project, falling back to the login name. Read once per process; never
 * fails — a machine with neither is `operator`.
 */
export function operatorName(runDir = null) {
  if (operatorNameCache !== null) return operatorNameCache;
  let name = '';
  try {
    name = startProgram('git', ['config', 'user.name'], {
      cwd: runDir === null ? process.cwd() : projectRootOf(runDir),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000,
    }).stdout.trim();
  } catch {
    name = '';
  }
  if (name === '') {
    try {
      name = process.env.USER || process.env.USERNAME || os.userInfo().username || '';
    } catch {
      name = '';
    }
  }
  operatorNameCache = name.trim() === '' ? 'operator' : name.trim();
  return operatorNameCache;
}

/**
 * The answers the user gave in a node that a write of its `decisions` leaves
 * out, in the order they were recorded. A node's decisions are rewritten whole
 * when it re-runs — a revise sends it back, and it records what it settled the
 * second time — and the questions it asked the first time are not asked again,
 * so their answers went with the list: the gate then counted fewer choices
 * than the user made, and nothing said what they had answered. An answer is
 * history, kept unless the write carries the same question again, which
 * replaces it: the same `question_id` and the same question text, or the text
 * alone when there is no id. The id alone is not enough — one id written on
 * every question of a page made a single re-asked question drop the others.
 * An answer with an id is matched with the attempt it was given in as well —
 * its own `attempt`, or the first when it carries none — so an answer a node
 * asked again in a later attempt never replaces the earlier one, which stays
 * as history, while the same answer carried along, or a current one sent
 * again, replaces itself. Only a person's item reaches this for a question a
 * person answered: the step's own were left out before (`withoutOverruled`).
 * A host's pick (`isHostAnswer`) is history the same way: it stood in for the
 * user's answer, so a write that leaves it out keeps it.
 * An answer held under `id` with no `question_id`, as a write could once leave
 * it, gives way to the same question's answer sent under that `question_id`;
 * so does one that named its open choice under `choice` alone.
 * A change record (`isChangeRecord`) is matched by its `round` too: every
 * change of an attempt shares its id and question, and a write re-sending one
 * never stands for another.
 */
function earlierAnswers(prior, decisions, changed = () => false) {
  if (!Array.isArray(prior)) return [];
  const keyOf = item => {
    if (!isPlainObject(item)) return null;
    const read = decisionOf(item);
    const question = typeof read?.question === 'string' ? oneLine(read.question) : '';
    if (typeof item.question_id === 'string' && item.question_id !== '') {
      const round = isChangeRecord(item) ? `\u0000round:${item.round ?? 1}` : '';
      return `id:${item.question_id}\u0000${question}\u0000${attemptNumber(item) ?? 1}${round}`;
    }
    if (!read) return null;
    return question === '' ? `answer:${read.decision}` : `text:${question}`;
  };
  const sent = new Set(decisions.map(keyOf).filter(Boolean));
  const questionOf = item => (typeof item.question === 'string' ? oneLine(item.question) : '');
  const resent = item => !Object.hasOwn(item, 'question_id') && [item.id, item.choice].some(id => typeof id === 'string'
    && decisions.some(other => isPlainObject(other) && other.question_id === id && questionOf(other) === questionOf(item)));
  // One with no attempt reads as current beside a later attempt's, so the one a change's note replaced is given the first.
  const answeredAgain = item => !Object.hasOwn(item, 'attempt') && personsAnswers([item]).length > 0 && (item.question_id ?? '') !== ''
    && personsAnswers(decisions).some(other => (attemptNumber(other) ?? 1) > 1 && other.question_id === item.question_id && sameQuestion(item, other) && changed(other, item));
  return prior.filter(item => isPlainObject(item) && (decisionOf(item)?.by === 'operator' || isHostAnswer(item)) && !sent.has(keyOf(item)) && !resent(item))
    .map(item => (answeredAgain(item) ? { ...item, attempt: 1 } : item));
}

/**
 * The writer-classed items a node already carries that a write of its
 * `decisions` leaves out, in the order they were recorded (R5 of the classing
 * rules): in a run whose policy classes questions, only the classing write
 * records, replaces or — through a revise reset — removes them, so a write
 * that omits them keeps them. They are placed after the earlier operator
 * answers and ahead of what the write sent. An item counts as sent when the
 * write carries a writer-classed item for the same question in the same
 * attempt: an identical re-send (`sentDecisions` keeps it in place).
 */
function writerKept(prior, decisions) {
  if (!Array.isArray(prior)) return [];
  const sent = new Set(decisions.filter(isClassedItem).map(classedKey));
  return prior.filter(item => isClassedItem(item) && !sent.has(classedKey(item)));
}

/** A writer-classed item's question and attempt (1 when absent): what the classing write replaces by. */
function classedKey(item) {
  return `${item.question_id}\u0000${attemptNumber(item) ?? 1}`;
}

/**
 * A task node's `decisions` as a patch sent them, in a run whose policy
 * classes questions, read before any answer fold. `held` is the node's summary
 * as recorded. In order: an item equal to a writer-classed item the node
 * carries (`sameValue`, triage included) is an identical re-send and stays
 * where it is, silently — a closing write re-sending the whole list prints
 * nothing; a `by: run` or `by: default` item for a question the writer classed
 * is dropped with a note, since only the classing write records one; a
 * `by: run` item for a question the writer left to ask (`asked_triage`) is
 * dropped with a note, since a person answers it — unless it is one the node
 * already holds, sent again, or a host's pick (it names an `actor`); and any
 * other item's `triage` is dropped, with a note unless it is the triage the
 * writer gave an answer to the same question, sent back with it, since only
 * the writer records a triage.
 */
function sentDecisions(decisions, held, node, notes) {
  const prior = Array.isArray(held?.decisions) ? held.decisions.filter(isPlainObject) : [];
  const writer = prior.filter(isClassedItem);
  const classed = new Set(writer.map(item => item.question_id));
  const asked = isPlainObject(held?.asked_triage) ? held.asked_triage : {};
  const out = [];
  for (const item of decisions) {
    if (!isPlainObject(item) || writer.some(own => own.question_id === item.question_id && sameValue(item, own))) {
      out.push(item);
      continue;
    }
    if ((item.by === 'run' || item.by === 'default') && classed.has(item.question_id)) {
      notes.push(`ignored the ${item.by} decision node_summaries.${node} sent for ${item.question_id}; `
        + 'the writer classed that question, so its own item stays');
      continue;
    }
    if (item.by === 'run' && typeof item.question_id === 'string' && Object.hasOwn(asked, item.question_id)
      && !Object.hasOwn(item, 'actor') && !prior.some(other => sameValue(item, other))) {
      notes.push(`ignored the run decision node_summaries.${node} sent for ${item.question_id}; `
        + 'the writer left that question to ask, so a person answers it');
      continue;
    }
    if (!Object.hasOwn(item, 'triage')) {
      out.push(item);
      continue;
    }
    const { triage, ...bare } = item;
    const returned = prior.some(other => other.question_id === item.question_id && sameValue(other.triage, triage));
    if (triage !== null && triage !== undefined && !returned) {
      notes.push(`ignored the triage sent on node_summaries.${node}.decisions; in a run whose policy classes questions, `
        + 'only the writer records a triage, from the question set the node sends it');
    }
    out.push(bare);
  }
  return out;
}

/** How much of a decision's text a warning quotes. */
const QUOTED_DECISION = 80;

/**
 * A `by: run` item says what settles it. The run settles only what something
 * names — the code, a project standard, a document, an earlier answer — or
 * housekeeping, and the item's `rationale` is where it says which
 * (`references/in-node-questions.md`, *A fact is what no answer would change*).
 * An item sent without one is the shape a recommendation or a product choice
 * takes when a step records it as decided, so the write warns
 * `run-decision-unreasoned:<node>`, once per node, and lands as sent: the writer
 * cannot tell a fact from a choice, only that nothing was named.
 *
 * Read as `decisionOf` reads it, so a plain string counts and a defaulted or
 * answered one does not. Left alone: a host's pick (it names an `actor`), an
 * item the writer classed (it carries a `triage`), and one the node already
 * holds under the same text, so a list sent again warns once.
 */
function warnUnreasoned(node, decisions, prior, writeWarnings) {
  const held = new Set((Array.isArray(prior) ? prior : []).map(item => decisionOf(item)).filter(read => read !== null && read.by === 'run').map(read => read.decision));
  const bare = [];
  for (const item of decisions) {
    if (isPlainObject(item)) {
      if (Object.hasOwn(item, 'actor') || Object.hasOwn(item, 'triage')) continue;
      if (item.by !== undefined && item.by !== null && item.by !== 'run') continue;
    }
    const read = decisionOf(item);
    if (read === null || read.by !== 'run') continue;
    if (typeof read.rationale === 'string' && read.rationale.trim() !== '') continue;
    if (!held.has(read.decision)) bare.push(read.decision);
  }
  if (bare.length === 0) return;
  const code = `run-decision-unreasoned:${node}`;
  if (writeWarnings.some(each => each.startsWith(`${code} `))) return;
  const first = bare[0].length > QUOTED_DECISION ? `${bare[0].slice(0, QUOTED_DECISION).trimEnd()}…` : bare[0];
  const which = bare.length === 1
    ? `one decision recorded by: run names nothing that settles it: "${first}"`
    : `${bare.length} decisions recorded by: run name nothing that settles them, the first "${first}"`;
  writeWarnings.push(`${code} — ${which}. The write landed as sent. A step settles only what the code, a project standard, a project document `
    + 'or an earlier answer decides, or housekeeping, and names it as the item\'s rationale; a recommendation or a finding belongs in summary, '
    + 'and a choice is asked or kept as an open risk (references/in-node-questions.md § A fact is what no answer would change). '
    + `Send node_summaries.${node}.decisions again, corrected.`);
}

/**
 * The summary keys only the classing write records (`SUMMARY_WRITER_KEYS`):
 * `asking`, the ids it left to ask, and `asked_triage`, the triage each
 * classed one of them was classed under. A patch that sends either has it
 * dropped with a note.
 */
const WRITER_SUMMARY_KEYS = keysOf(SUMMARY_WRITER_KEYS);

/**
 * `decisions` with each person's answer to a question the writer left to ask
 * given the triage it was classed under, so the run's record shows what was
 * proposed, what the second reader said and which family applied — the same
 * triage a settled question records. `asked` is the node's `asked_triage`, the
 * current attempt's alone (a revise reset clears it); an answer of this
 * attempt (no `attempt`, or `attempt`) with no triage takes the entry for its
 * `question_id`. Any other answer with no triage keeps the triage of the held
 * answer it repeats: the same question, attempt and answer (`sameGiven`). Only
 * a `by: operator` answer is given one: a run's or a default's item with a
 * triage reads as one the writer classed.
 */
function withAskedTriage(prior, decisions, asked, attempt, sameAnswer = sameGiven) {
  const map = isPlainObject(asked) ? asked : {};
  const held = Array.isArray(prior) ? prior.filter(isPlainObject) : [];
  return decisions.map(item => {
    if (!isPlainObject(item) || Object.hasOwn(item, 'triage') || typeof item.question_id !== 'string') return item;
    if (decisionOf(item)?.by !== 'operator') return item;
    const given = attemptNumber(item);
    if ((given === null || given === attempt) && Object.hasOwn(map, item.question_id) && isPlainObject(map[item.question_id])) {
      return { ...item, triage: map[item.question_id] };
    }
    const same = held.find(other => other.question_id === item.question_id && isPlainObject(other.triage)
      && decisionOf(other)?.by === 'operator' && (attemptNumber(other) ?? 1) === (given ?? 1) && sameAnswer(other, item));
    return same ? { ...item, triage: same.triage } : item;
  });
}

/**
 * The classing write: a running task node's `question_set`, with its optional
 * `reasons`, consumed — never stored as sent — and turned into what the run
 * may decide without asking (R3 of the classing rules). Returns the entry to
 * record in its place.
 *
 * Refused `state-patch-invalid`, naming the fault, for a gate or a node that
 * is not running, a set `checkSet` rejects, and `reasons` naming another id or
 * carrying another key; a set whose fault has a code of its own
 * (`QUESTION_SET_REFUSALS`, a triage that is not an object) is refused under
 * that code. A classed question naming no default is never refused: it is
 * left to ask, or held with no choice taken (`classSet`).
 *
 * It classes only when the run recorded `orchestrator.classes_questions` and
 * the policy loaded now has the hash the freeze recorded. Then each question
 * is settled (`by: run`), defaulted or held (`by: default`) under the run's
 * autonomy ceiling and driver (`classSet`), each item replacing any
 * writer-classed item for the same question in this attempt, and the ids
 * still to ask are stored as `asking`. Otherwise nothing is recorded, a hash
 * mismatch warns `policy-hash-mismatch:<node>`, every id is still to ask, and
 * an `asking` an earlier write stored is removed. Each classed id still to
 * ask has its triage stored under `asked_triage`, merged over an earlier
 * round's, for its answer (`withAskedTriage`). Returns `{entry,
 * dropAsking}`: the entry to record in the set's place, and whether the
 * node's recorded `asking` and `asked_triage` go.
 * The ids still to ask are added to `classing.out.asking` either way; a
 * classed set's notes — one per proposed family not taken — join the write's.
 */
function classQuestions(entry, node, { recorded, typedNow, held, runDir, writeWarnings, classing }) {
  const { question_set: set, reasons, ...rest } = entry;
  const refusal = reason => `node_summaries.${node} cannot be classed: ${reason}. Nothing was written. Correct the question set or its reasons and send the write again`;
  const refuse = reason => new Refusal('state-patch-invalid', refusal(reason));
  if (set === undefined) throw refuse('"reasons" explain a question set, so they travel with node_summaries.' + `${node}.question_set in one write`);
  const own = Object.hasOwn(recorded, node) && isPlainObject(recorded[node]) ? recorded[node] : null;
  if (own === null) throw refuse(`${node} is no node of this run's frozen graph`);
  if (own.kind === 'gate') throw refuse(`${node} is a gate, and a gate is asked from its own brief`);
  const status = own.status === undefined || own.status === null ? 'pending' : String(own.status);
  if (status !== 'running') throw refuse(`${node} is ${JSON.stringify(status)}, and only a running node asks a question inside itself`);
  const checked = checkSet(set);
  if (!checked.ok && checked.code === QUESTION_SET_REFUSALS.triage) throw new Refusal(QUESTION_SET_REFUSALS.triage, refusal(checked.errors.join('; ')));
  if (!checked.ok) throw refuse(checked.errors.join('; '));

  const typed = typedNow();
  const orchestrator = isPlainObject(typed.orchestrator) ? typed.orchestrator : {};
  const fact = orchestrator.classes_questions === true;
  const loaded = fact ? classing.policyNow() : null;
  const matches = fact && orchestrator.policy_hash === loaded.hash;
  if (fact && !matches && !writeWarnings.includes(`policy-hash-mismatch:${node}`)) writeWarnings.push(`policy-hash-mismatch:${node}`);
  const workflow = isPlainObject(typed.workflow) ? typed.workflow : {};
  // Not classed, nothing classes: a carried triage is set aside with the policy,
  // so the faults below are the reasons' alone and every id is still to ask.
  const classed = classSet({
    questions: matches ? checked.set.questions : checked.set.questions.map(({ triage: _carried, ...question }) => question),
    reasons,
    policy: matches ? loaded.policy : null,
    workflow: policyWorkflowOf(typed, runDir),
    declaredIds: matches ? declaredQuestionIds(runDir === null ? null : definitionPathOf(typed, runDir), node) : [],
    clarificationIds: matches ? declaredClarificationIds(runDir === null ? null : definitionPathOf(typed, runDir), node) : [],
    settles: matches ? ceilingOf({ options: orchestrator.options, policy: loaded.policy })?.settles ?? null : null,
    canAsk: canAsk(typed),
    attempt: attemptOf(own),
  });
  if (classed.faults.length) throw refuse(classed.faults.join('; '));
  classing.out.asking = [...(classing.out.asking ?? []), ...classed.asking];
  // Nothing classed: an `asking` an earlier classing write stored would filter
  // the next request by a remainder this set never had, so it goes.
  if (!matches) return { entry: rest, dropAsking: isPlainObject(held) && WRITER_SUMMARY_KEYS.some(key => Object.hasOwn(held, key)) };
  classing.notes.push(...classed.notes.map(note => `node_summaries.${node}: ${note}`));

  const next = { ...rest, asking: classed.asking };
  // What each id left to ask was classed under, kept for its answer: a
  // follow-up round adds its own ids to the ones an earlier round left.
  const askedBefore = isPlainObject(held?.asked_triage) ? held.asked_triage : {};
  const asked = { ...askedBefore, ...classed.askedTriage };
  if (Object.keys(asked).length) next.asked_triage = asked;
  if (classed.items.length || Array.isArray(rest.decisions)) {
    const fresh = new Set(classed.items.map(classedKey));
    const base = Array.isArray(rest.decisions) ? rest.decisions : Array.isArray(held?.decisions) ? held.decisions : [];
    next.decisions = [...base.filter(item => !(isClassedItem(item) && fresh.has(classedKey(item)))), ...classed.items];
  }
  return { entry: next, dropAsking: false };
}

/**
 * The reset write of a revise, in a run whose policy classes questions: each
 * reset task node loses its writer-classed items, its `asking` and its
 * `asked_triage`, so its next
 * attempt classes its questions afresh. Operator answers stay as history, and
 * a gate's summary — approvals included — is never touched.
 */
function clearClassed(doc, regress, changed) {
  const typed = typedOf(doc);
  if (!isPlainObject(typed.orchestrator) || typed.orchestrator.classes_questions !== true) return;
  const nodes = isPlainObject(typed.workflow?.nodes) ? typed.workflow.nodes : {};
  const summaries = isPlainObject(typed.node_summaries) ? typed.node_summaries : {};
  for (const id of regress) {
    if (!Object.hasOwn(summaries, id) || !isPlainObject(summaries[id])) continue;
    if (Object.hasOwn(nodes, id) && isPlainObject(nodes[id]) && nodes[id].kind === 'gate') continue;
    const { asking, asked_triage: askedTriage, ...summary } = summaries[id];
    const decisions = Array.isArray(summary.decisions) ? summary.decisions : null;
    const kept = decisions === null ? null : decisions.filter(item => !isClassedItem(item));
    if (asking === undefined && askedTriage === undefined && (decisions === null || kept.length === decisions.length)) continue;
    if (kept !== null) summary.decisions = kept;
    doc.set(['node_summaries', id], block(id, summary, 2));
    if (!changed.includes(`node_summaries.${id}`)) changed.push(`node_summaries.${id}`);
  }
}

/**
 * `decisions` with each answer that comes back without its `attempt` given
 * the attempt it was given in. One the node already holds — the same answer to
 * the same question, in the same round when the write names one — is a write
 * re-sending the current answers as they were asked: it keeps the held
 * answer's attempt, or none when the held answer carries none, so an earlier
 * attempt's answer sent again stays that attempt's history. One given later, or
 * to a question in other words, is no repeat (`isAnew`). Any other is a new
 * answer of the attempt the node is on (`attempt`), stamped with it past the
 * first: every reader reads an answer with no `attempt` as the first
 * attempt's, so unstamped, an answer given in a later attempt read as history
 * and its own round went uncounted.
 */
function keepAttempts(prior, decisions, attempt = 1, sameAnswer = sameGiven) {
  const held = Array.isArray(prior) ? prior : [];
  return decisions.map(item => {
    if (!isPlainObject(item) || Object.hasOwn(item, 'attempt') || typeof item.question_id !== 'string') return item;
    if (decisionOf(item)?.by !== 'operator' && !isHostAnswer(item)) return item;
    const round = roundOf(item);
    const alike = held.filter(other => isPlainObject(other) && other.question_id === item.question_id && sameAnswer(other, item) && (round === null || (roundOf(other) ?? 1) === round));
    const repeated = alike.filter(other => !isAnew(item, other));
    // Beside a newer answer in the same words, an earlier attempt's is still its own.
    const same = repeated.find(other => hasTime(item) && other.at === item.at) ?? repeated.find(other => !isEarlierAnswer(other, held))
      ?? (alike.some(other => !isEarlierAnswer(other, held)) ? repeated[0] : undefined);
    if (same !== undefined) {
      const given = attemptNumber(same);
      return given === null ? item : { ...item, attempt: given };
    }
    return attempt > 1 ? { ...item, attempt } : item;
  });
}

/** A decision's `round`: null when it carries none, else a positive whole number, 1 for one that is not. */
function roundOf(item) {
  if (!Object.hasOwn(item, 'round')) return null;
  const value = Number(item.round);
  return Number.isInteger(value) && value > 0 ? value : 1;
}

/**
 * `decisions` with each answer sent again given the provenance the held answer
 * to the same question carries and it lacks (`PROVENANCE_KEYS`). A closing
 * write re-sends the current answers as the node remembers them, which is
 * without what a driver attached when they were given; without this the
 * re-sent answer replaced the held one and its provenance went with it. The
 * held answer is matched as `keepAttempts` matches it — the same
 * `question_id`, still current — and in the attempt `keepAttempts` filled in,
 * and only when it gives the same answer (`sameGiven`): a changed answer is a
 * new one, and what the old one was given under is not its record. Neither is
 * it that of one given later (`isNewer`).
 */
function keepProvenance(prior, decisions, same = sameGiven) {
  if (!Array.isArray(prior)) return decisions;
  return decisions.map(item => {
    if (!isPlainObject(item) || typeof item.question_id !== 'string' || decisionOf(item)?.by !== 'operator') return item;
    const held = prior.find(other => isPlainObject(other) && other.question_id === item.question_id
      && !isEarlierAnswer(other, prior) && (attemptNumber(other) ?? 1) === (attemptNumber(item) ?? 1) && same(other, item) && !isNewer(item, other));
    return held ? withProvenance(item, held) : item;
  });
}

/**
 * `decisions` with each operator answer sent again without its `round` given
 * the round the held answer to the same question carries, matched as
 * `keepProvenance` matches it. A closing write re-sends the answers as the
 * node remembers them; without this a follow-up's answers read as the first
 * round's, and the rounds an attempt has spent read fewer than they were. A
 * host's pick (`isHostAnswer`) sent again keeps its round the same way.
 */
function keepRounds(prior, decisions, same = sameGiven) {
  if (!Array.isArray(prior)) return decisions;
  return decisions.map(item => {
    if (!isPlainObject(item) || Object.hasOwn(item, 'round') || typeof item.question_id !== 'string') return item;
    if (decisionOf(item)?.by !== 'operator' && !isHostAnswer(item)) return item;
    const held = prior.find(other => isPlainObject(other) && other.question_id === item.question_id && Object.hasOwn(other, 'round')
      && !isEarlierAnswer(other, prior) && (attemptNumber(other) ?? 1) === (attemptNumber(item) ?? 1) && same(other, item));
    return held ? { ...item, round: held.round } : item;
  });
}

/** The `node_summaries` block as it stands in the document, through the shared reader. */
function heldSummaries(doc) {
  let summaries;
  try {
    summaries = parseState(doc.text()).node_summaries;
  } catch (err) {
    throw new Refusal('state-unreadable', `the existing state file cannot be read back: ${err.message}`);
  }
  return isPlainObject(summaries) ? summaries : {};
}

/**
 * What a completing summary is checked against: the run directory and the
 * project root it sits in, the definition's declared outputs, the node entries
 * as this write leaves them and the `html_output` option. A definition that
 * cannot be resolved yields no declared outputs and never fails the write, for
 * the reason `definitionOf` gives.
 */
function runOf(doc, runDir) {
  let state = {};
  try {
    state = parseState(doc.text());
  } catch {
    state = {};
  }
  let definition = null;
  try {
    definition = definitionOf(state, runDir);
  } catch {
    definition = null;
  }
  const workflow = isPlainObject(state.workflow) ? state.workflow : {};
  const root = projectRootOf(runDir);
  const html = htmlOutput(state);
  return {
    runDir,
    root,
    where: whereOf({ state, runDir, root }),
    definition,
    nodes: isPlainObject(workflow.nodes) ? workflow.nodes : {},
    html,
    companions: html ? companionsOfRun(state, runDir) : null,
  };
}

/**
 * A summary's `artifacts` after a write that sends a list over one it already
 * holds, merged by path: each held entry keeps its place, an entry the write
 * sends again takes its new form there, a held entry whose file or folder is
 * gone from the task folder is dropped, and the write's new entries follow.
 *
 * A step that runs again lists only what that run wrote — the revise group's
 * report, not the reports of the groups before it — and the list used to be
 * replaced whole, so the step's earlier documents left the dashboard though
 * they were still on disk. A write that means to empty the list sends
 * `artifacts: null`, which clears it as it clears any field.
 */
function mergedArtifacts(held, sent, runDir) {
  const pathOf = item => (typeof item === 'string' ? item : isPlainObject(item) ? item.path : undefined);
  const resent = new Map(sent.map(item => [pathOf(item), item]));
  const onDisk = at => typeof at === 'string' && at !== '' && !path.isAbsolute(at)
    && (isFile(path.resolve(runDir, at)) || isDirectory(path.resolve(runDir, at)));
  const merged = [];
  const seen = new Set();
  for (const item of held) {
    const at = pathOf(item);
    if (seen.has(at)) continue;
    if (resent.has(at)) merged.push(resent.get(at));
    else if (onDisk(at)) merged.push(item);
    else continue;
    seen.add(at);
  }
  for (const item of sent) {
    const at = pathOf(item);
    if (seen.has(at)) continue;
    merged.push(item);
    seen.add(at);
  }
  return merged;
}

/**
 * A completing node summary carries the artifacts its node declared and the
 * companions beside them, whether or not the closing write listed them.
 *
 * The declared outputs are the definition's own promise of what the node
 * writes, and the dashboard and finalization's inventory both read the node
 * summary for them — a closing write that forgot the list left the report
 * unlinked although it sat on disk. Two additions, both bounded to what
 * exists:
 *
 * - every declared literal path that exists, as a file or as a directory, and
 *   that the summary does not already name, is appended as
 *   `{path, label: null, html}`, spelled relative to the run directory
 *   (`registeredPath`);
 * - every registered `.md` file with no `html` gains its page when the run's
 *   `html_output` is not off: a document the node owes a page for gains it
 *   whether or not the page is on disk yet, since the engine draws it right
 *   after this write lands; any other `.md` gains the sibling `.html` only
 *   when that file exists. A directory has no page.
 *
 * Nothing is removed and nothing the summary states is overwritten. An
 * interpolated path (`${...}`) is someone else's output, so it is not claimed.
 * A declared directory used to be skipped as though it were missing, because
 * only a file counted as present.
 */
function registerArtifacts(entry, nodeId, run) {
  const nodes = isPlainObject(run.definition?.nodes) ? run.definition.nodes : {};
  const node = Object.hasOwn(nodes, nodeId) && isPlainObject(nodes[nodeId]) ? nodes[nodeId] : {};
  const declared = isPlainObject(node.outputs?.artifacts) ? Object.values(node.outputs.artifacts) : [];
  const listed = Array.isArray(entry.artifacts) ? entry.artifacts : [];
  // A list held from an earlier write is read as the dashboard reads it:
  // placed task-relative, an entry with no place in the task folder left out,
  // each file once — so what is appended below is never a second copy.
  const artifacts = placedArtifacts(listed, run.where);
  const pathOf = item => (typeof item === 'string' ? item : isPlainObject(item) ? item.path : undefined);
  const named = new Set(artifacts.map(pathOf));
  const literal = relative => typeof relative === 'string' && relative !== '' && !path.isAbsolute(relative)
    && !relative.includes('${');
  const exists = relative => literal(relative)
    && (isFile(path.join(run.runDir, relative)) || isDirectory(path.join(run.runDir, relative)));
  const registered = registeredPath(node, nodeId, run);
  // The pages the engine draws for this node's documents, by the document's
  // path as the summary spells it.
  const drawn = new Map();
  for (const owed of run.companions ? owedCompanions(run.companions, nodeId) : []) {
    const md = registered(owed.md);
    const html = registered(owed.html);
    if (md !== null && html !== null) drawn.set(md, html);
  }
  const companion = relative => {
    if (!run.html || !literal(relative) || !relative.endsWith('.md')) return null;
    if (isDirectory(path.join(run.runDir, relative))) return null;
    if (drawn.has(relative) && isFile(path.join(run.runDir, relative))) return drawn.get(relative);
    const html = `${relative.slice(0, -'.md'.length)}.html`;
    return isFile(path.join(run.runDir, html)) ? html : null;
  };

  let touched = JSON.stringify(artifacts) !== JSON.stringify(listed);
  for (const declaredPath of declared) {
    const relative = registered(declaredPath);
    if (relative === null || named.has(relative) || !exists(relative)) continue;
    artifacts.push({ path: relative, label: null, html: companion(relative) });
    named.add(relative);
    touched = true;
  }
  for (let i = 0; i < artifacts.length; i++) {
    const item = artifacts[i];
    if (isPlainObject(item) && item.html !== null && item.html !== undefined) continue;
    const html = companion(pathOf(item));
    if (html === null) continue;
    artifacts[i] = typeof item === 'string' ? { path: item, label: null, html } : { ...item, html };
    touched = true;
  }
  if (touched) entry.artifacts = artifacts;
}

/**
 * How a node's declared artifact paths are spelled in its summary: relative to
 * the run directory, which is what the dashboard links them against. Returns a
 * function from a declared path to that spelling, or to null when the path is
 * not this run's to claim.
 *
 * For every scheme but `workflow:` a declared path is already that spelling. A
 * `workflow:` node's declared paths are the child's, written into the child's
 * own task directory, so each is joined onto the `values.task_path` the node
 * recorded and spelled back relative to this run — `../../<type>/<run>/<path>`,
 * the one spelling that both resolves on disk and links from the parent's
 * dashboard. Joined onto this run's directory instead, they claimed whatever
 * file of that name the parent happened to hold. A `workflow:` node with no
 * usable `task_path` — none recorded yet, or one that leaves the project —
 * registers nothing, because there is no child directory to look in.
 */
function registeredPath(node, nodeId, run) {
  if (typeof node.uses !== 'string' || !node.uses.startsWith(WORKFLOW_SCHEME)) return declared => declared;
  const recorded = Object.hasOwn(run.nodes, nodeId) && isPlainObject(run.nodes[nodeId]) ? run.nodes[nodeId] : {};
  const taskPath = isPlainObject(recorded.values) ? recorded.values.task_path : undefined;
  if (typeof taskPath !== 'string' || taskPath === '' || path.isAbsolute(taskPath)) return () => null;
  const child = path.resolve(run.root, taskPath);
  if (!child.startsWith(`${run.root}${path.sep}`)) return () => null;
  return declared => {
    if (typeof declared !== 'string' || declared === '' || path.isAbsolute(declared) || declared.includes('${')) return null;
    return path.relative(run.runDir, path.resolve(child, declared)).split(path.sep).join('/');
  };
}

/**
 * The other half of the same rule: a node whose status changes after its
 * summary was written carries the new status onto that summary. Only a
 * `node_summaries` entry already on disk and not written by this patch is
 * touched — one this patch wrote was mirrored as it was written — and only its
 * `status` line, so the prose beside it stays byte-identical.
 *
 * One exception: a node a revise reset (`attempt` 2 or more) that this write
 * records `skipped` with no summary of its own. Its summary on file is the
 * earlier attempt's, which no stamp tells apart, and a summary reads before
 * `Skipped.` at the gate; so that summary is dropped whole, and the change
 * listed as `node_summaries.<id>`. A judged skip sends its summary in the same
 * write, and keeps it. A gate keeps its summary: the revise that reset it
 * wrote the person's answer there, and a gate brief never reads a gate's
 * summary as the summary of a step it closes.
 */
function mirrorOntoRecorded(doc, nodePatch, summaryPatch, changed) {
  for (const [id, patchEntry] of Object.entries(nodePatch)) {
    if (isPlainObject(summaryPatch) && Object.hasOwn(summaryPatch, id)) continue;
    const mirrored = mirrorOf(patchEntry?.status);
    if (!mirrored || !doc.locate(['node_summaries', id])) continue;
    if (patchEntry.status === 'skipped' && dropStaleSummary(doc, id)) {
      if (!changed.includes(`node_summaries.${id}`)) changed.push(`node_summaries.${id}`);
      continue;
    }
    doc.set(['node_summaries', id, 'status'], [`    status: ${mirrored}`]);
    changed.push(`node_summaries.${id}.status`);
  }
}

/**
 * Drop `id`'s summary when the node now stands `skipped` on a reset attempt;
 * whether it did. An emptied block is written `node_summaries: {}`, the shape
 * a run starts with.
 */
function dropStaleSummary(doc, id) {
  const nodes = typedOf(doc).workflow?.nodes;
  const entry = isPlainObject(nodes) ? nodes[id] : undefined;
  if (!isPlainObject(entry) || entry.kind === 'gate' || entry.status !== 'skipped' || attemptOf(entry) < 2) return false;
  const found = doc.locate(['node_summaries', id]);
  doc.splice(found.start, found.end, []);
  const block = doc.locate(['node_summaries']);
  if (block && block.end === block.start + 1 && block.inline === '') doc.lines[block.start] = 'node_summaries: {}';
  return true;
}

/**
 * The registration half of a completion that arrives through `nodes:` alone.
 * A summary written while its node ran — or before it — registered nothing,
 * because registration runs on a completing summary; when the node then
 * completes by a status write that carries no summary, the mirror above moves
 * only the status line, and the declared report and its companion stayed
 * unlinked although both sat on disk. So each node this write completed whose
 * summary the patch did not send, and that already has one, is registered here
 * as a completing summary would be.
 *
 * Only an existing summary is touched, and only when registration added
 * something. A node with no summary gets none created: an artifacts-only
 * summary is the shape the gate brief refuses as no summary at all, and the
 * node's own summary write, still owed, registers what is there.
 */
function registerCompleted(doc, summaryPatch, before, runDir, changed) {
  const typed = typedOf(doc);
  const nodes = isPlainObject(typed.workflow) && isPlainObject(typed.workflow.nodes) ? typed.workflow.nodes : {};
  const summaries = isPlainObject(typed.node_summaries) ? typed.node_summaries : {};
  let run = null;
  for (const [id, entry] of Object.entries(nodes)) {
    if (!isPlainObject(entry) || entry.status !== 'completed' || before[id] === 'completed') continue;
    if (isPlainObject(summaryPatch) && Object.hasOwn(summaryPatch, id)) continue;
    if (!Object.hasOwn(summaries, id) || !isPlainObject(summaries[id])) continue;
    const entryCopy = structuredClone(summaries[id]);
    run ??= runOf(doc, runDir);
    registerArtifacts(entryCopy, id, run);
    if (JSON.stringify(entryCopy.artifacts) === JSON.stringify(summaries[id].artifacts)) continue;
    doc.set(['node_summaries', id], block(id, entryCopy, 2));
    if (!changed.includes(`node_summaries.${id}`)) changed.push(`node_summaries.${id}`);
  }
}

/**
 * A node does not complete while a node it needs has not ended.
 *
 * Judged on the document this write produced, for each node the patch sends
 * `completed` that was not already recorded so: a need the same write records
 * `skipped` or `completed` counts as ended. A start is not judged: a session
 * may start a step it was briefed before the record of the step ahead lands,
 * and the completion is where the record must be whole. A run once recorded
 * its implementation completed while the gate it needs was still pending, and
 * its close took it for finished.
 *
 * What stands in the way is split the way the close splits it (`unmetNeeds`).
 * A node off the path the run took — a false guard, or a skip the ready-set
 * rule decides — is the engine's own judgement, so this write records it
 * `skipped`, stamped like any skip, and says so in a note: the record then
 * shows the skip on every host, whether or not the session wrote it. Any node
 * still on the path refuses the write, naming it, and nothing is recorded.
 */
function settleNeeds(doc, nodes, before, runDir, now, out, graphOf) {
  const completing = Object.entries(nodes)
    .filter(([id, entry]) => id !== HELD_APPROVAL && isPlainObject(entry) && entry.status === 'completed' && before[id] !== 'completed')
    .map(([id]) => id);
  if (!completing.length) return;
  const { gaps, skippable, toRun } = unmetNeeds({ doc: typedOf(doc), runDir, ids: completing });
  if (!gaps.length) return;
  if (toRun.length) {
    const named = gaps.map(({ id, needs }) => `${id} needs ${needs.join(', ')}`).join('; ');
    const off = skippable.length ? ` ${skippable.join(', ')} ${skippable.length === 1 ? 'is' : 'are'} off the path (a false guard) and will be recorded skipped by that write.` : '';
    throw new Refusal('state-node-needs-unmet',
      `this write completes a node before a node it needs has ended: ${named}. Nothing was written. ${toRun.join(', ')} `
      + `${toRun.length === 1 ? 'is' : 'are'} on the path the run takes, so run or ask ${toRun.length === 1 ? 'it' : 'them'} first, then send this write again.${off} `
      + 'Never record a node completed or skipped to get past this: the record says which steps ran');
  }
  applyNodes(doc, Object.fromEntries(skippable.map(id => [id, { status: 'skipped' }])), now, out.changed, out.ignored, graphOf, out.undeclared);
  out.notes.push(`recorded ${skippable.join(', ')} skipped: ${skippable.length === 1 ? 'it is' : 'they are'} off the path this run took (a false guard), and ${gaps.map(({ id }) => id).join(', ')} needs ${skippable.length === 1 ? 'it' : 'them'} ended to complete`);
}

/** Refuses to close the check of a second check that recorded no finished result (`second-check.mjs`), whichever write closes it. */
function assertChecked(doc, before, runDir) {
  const typed = typedOf(doc);
  if (!isPlainObject(typed.task?.second_check)) return;
  const node = dashboard.verifierNodeOf(definitionOf(typed, runDir));
  if (node === null || typed.workflow?.nodes?.[node]?.status !== 'completed' || before[node] === 'completed') return;
  const why = unfinished(typed, node);
  if (why !== null) throw new Refusal('second-check-unfinished', why);
}

/**
 * The delegate check: a `direct:` step whose `brief:` declares `delegates`
 * completes only once its summary lists each of them under `delegated`.
 *
 * It exists because a `direct:` step runs inline from its section, and a
 * session that judged the project small did the delegates' work itself: the
 * research came back from one source where the gatherers would have read six.
 * The brief names the delegates and the closing patch it prints carries them,
 * so a step that dispatched them loses nothing; one that did not is refused
 * before anything lands, and told which agents to dispatch.
 *
 * The declared set is the run's host's (`delegatesFor`, `runHost`): a list
 * holds on every host, a per-host map only its own host's list, and a host the
 * map leaves out is held to nothing. The refusal says how to dispatch a missing
 * agent on the host this copy ships for, which is the session's: through
 * spawn_agent on Codex's copy, through invoke_subagent on the Antigravity
 * CLI's, through the subagent tool on opencode's, else through the Task tool.
 *
 * Names compare by their agent part, after any plugin name and colon, so the
 * name under either variant's prefix and the bare name are one delegate. A
 * definition that cannot be read declares nothing, and holds nobody; a
 * declaration on a step that is not `direct:` holds nobody either, as the
 * validator warns (`brief-delegates-not-direct`).
 */
function assertDelegates(doc, before, runDir, graphOf) {
  const typed = typedOf(doc);
  const nodes = isPlainObject(typed.workflow) && isPlainObject(typed.workflow.nodes) ? typed.workflow.nodes : {};
  const completing = Object.entries(nodes)
    .filter(([id, entry]) => isPlainObject(entry) && entry.status === 'completed' && before[id] !== 'completed')
    .map(([id]) => id);
  if (!completing.length) return;
  const brief = briefOfRun(typed, runDir);
  if (brief === null) return;
  const summaries = isPlainObject(typed.node_summaries) ? typed.node_summaries : {};
  const host = runHost(typed);
  const agentOf = name => String(name).slice(String(name).lastIndexOf(':') + 1);
  for (const id of completing) {
    const declared = delegatesFor(brief[id], host);
    if (!declared.length) continue;
    const uses = graphOf === null ? null : resolvedNode(graphOf(), id)?.uses;
    if (typeof uses === 'string' && !uses.startsWith('direct:')) continue;
    const listed = isPlainObject(summaries[id]) && Array.isArray(summaries[id].delegated) ? summaries[id].delegated : [];
    const recorded = new Set(listed.map(agentOf));
    const missing = declared.filter(agent => !recorded.has(agentOf(agent)));
    if (!missing.length) continue;
    throw new Refusal('state-delegates-unrecorded',
      `${id} cannot complete: its brief declares the delegates ${declared.join(', ')}, and node_summaries.${id}.delegated `
      + `does not list ${missing.join(', ')}. Nothing was written. Dispatch each missing agent ${{ codex: 'through spawn_agent', agy: 'through invoke_subagent', opencode: 'through the subagent tool' }[SHIPPED_HOST] ?? 'through the Task tool'} as the `
      + `brief's delegates: line says — never do its work in the session — then send the closing write again with every `
      + 'dispatched agent in delegated');
  }
}

/**
 * The delivery scope check: a step that declares the output `delivery_scope`
 * completes only while the file at that path holds the shape the
 * delivery-scope reference defines (`delivery-scope.mjs`).
 *
 * It exists because a design step wrote the scope's lists as maps keyed by
 * member name, the workspace manifest's shape, and nothing read the file until
 * whatever planned the delivery refused it after the person had approved it.
 * Refused here, the step cannot close, so the gate after it cannot be asked;
 * every problem is one line naming the key and what to write instead.
 *
 * Read off the frozen graph's declared output key, never a file name or a node
 * id, so an eject or an overlay that keeps the key is held to it too. A graph
 * that cannot be read holds nobody, and neither does a `workflow:` node or a
 * missing file whose absence the brief or the closing summary sanctions
 * (`heldScopePath`); a file on disk is always held to its shape.
 *
 * A scope that holds its shape may still earn a note — a member's title that
 * runs long (`scopeNotes`). The write lands; the note names the file and the
 * member, so the step can shorten the title before the scope is approved.
 */
function assertDeliveryScope(doc, before, runDir, graphOf, notes) {
  if (graphOf === null) return;
  const typed = typedOf(doc);
  const nodes = isPlainObject(typed.workflow) && isPlainObject(typed.workflow.nodes) ? typed.workflow.nodes : {};
  const completing = Object.entries(nodes)
    .filter(([id, entry]) => isPlainObject(entry) && entry.status === 'completed' && before[id] !== 'completed')
    .map(([id]) => id);
  if (!completing.length) return;
  const brief = briefOfRun(typed, runDir);
  const absences = sanctionedAbsences(typed);
  for (const id of completing) {
    const relative = heldScopePath({ graphNode: resolvedNode(graphOf(), id), briefEntry: brief?.[id] ?? null, absences: absences(id), runDir });
    if (relative === null) continue;
    const problems = scopeProblems({ file: path.join(runDir, relative), projectRoot: projectRootOf(runDir) });
    if (!problems.length) {
      notes.push(...scopeNotes({ file: path.join(runDir, relative) }).map(note => `${relative}: ${note}`));
      continue;
    }
    throw new Refusal('delivery-scope-invalid', scopeRefusalText([...problems,
      `${id} cannot complete while ${relative} breaks the delivery scope's shape. Nothing was written: rewrite the file as each line above says, then send the same closing write again`]));
  }
}

/** Each frozen node's recorded status, by id, from a state file's text; {} when there is none to read. */
function statusesOf(text) {
  let doc;
  try {
    doc = parseState(text);
  } catch {
    return {};
  }
  const nodes = isPlainObject(doc.workflow) && isPlainObject(doc.workflow.nodes) ? doc.workflow.nodes : {};
  const statuses = Object.create(null);
  for (const [id, entry] of Object.entries(nodes)) {
    if (isPlainObject(entry) && typeof entry.status === 'string') statuses[id] = entry.status;
  }
  return statuses;
}

/**
 * The write-state missing-page check: `{node, path}` for each page a node
 * this write completed owes and that is not on disk, read from the committed
 * text and the disk only, in `workflow.nodes` order, after the write's draw.
 * Nothing when the run's `html_output` is off.
 *
 * The write draws every owed page whose markdown is on disk, so a page named
 * here is one the draw could not leave there: its file could not be written.
 * The write is the moment the node is still the one running, so the writer
 * names it there and then, rather than leaving it for the close to find; the
 * remedy is `draw-pages --state=<state>` once the path is free.
 *
 * Never a refusal and never a failure of the write: a definition that cannot
 * be read yields nothing.
 */
function companionCheck(text, runDir, before) {
  try {
    const doc = parseState(text);
    if (!htmlOutput(doc)) return [];
    const nodes = isPlainObject(doc.workflow) && isPlainObject(doc.workflow.nodes) ? doc.workflow.nodes : {};
    const ids = Object.keys(nodes).filter(id => isPlainObject(nodes[id]) && nodes[id].status === 'completed'
      && before[id] !== 'completed');
    if (!ids.length) return [];
    return missingCompanions({ companions: companionsOfRun(doc, runDir), nodes, ids, runDir, absences: sanctionedAbsences(doc) });
  } catch {
    return [];
  }
}

/**
 * The check on a document, after the commit and beside `companionCheck`: for each
 * step this write completes, its documents of kind `document` (opening and open
 * items) and `note` (opening only) read for what keeps them from reading
 * plainly. Returns one warning line per document that has a fault
 * (`document-opening.mjs`), in step order. Nothing is kept of it: a later write
 * completes nothing, so it checks nothing, and a step a revise re-ran is checked
 * again when it closes again. A document that is missing or cannot be read, an
 * undeclared one and any failure here are passed over: never a refusal, and no
 * document is touched.
 */
function documentCheck(text, runDir, before) {
  try {
    const doc = parseState(text);
    const nodes = isPlainObject(doc.workflow) && isPlainObject(doc.workflow.nodes) ? doc.workflow.nodes : {};
    const ids = Object.keys(nodes).filter(id => isPlainObject(nodes[id]) && nodes[id].status === 'completed' && before[id] !== 'completed');
    if (!ids.length) return [];
    const kinds = documentKindsOfRun(doc, runDir);
    if (kinds === null) return [];
    const { titles } = displayOfRun(doc, runDir);
    const summaries = isPlainObject(doc.node_summaries) ? asShown(doc).node_summaries : {};
    let choices = null;
    const lines = [];
    for (const id of ids) {
      const found = documentsOnDisk(doc, kinds, runDir, id).filter(each => each.kind === 'document' || each.kind === 'note');
      if (!found.length) continue;
      choices ??= (() => { try { return runChoices(doc); } catch { return []; } })();
      const steps = Object.keys(nodes).filter(other => other !== id && isPlainObject(nodes[other])
        && nodes[other].status !== 'completed' && nodes[other].status !== 'skipped').map(other => ({ id: other, title: titleOf(titles, other) }));
      const recorded = (Array.isArray(summaries[id]?.risks) ? summaries[id].risks : []).map(riskOf)
        .filter(read => read !== null && ['later', 'followup', 'tradeoff', 'stop', 'resolved'].includes(read.tag)).map(read => read.risk);
      for (const each of found) {
        try {
          const faults = documentFaults(each.text, each.kind, { steps, recorded, choices });
          if (faults.length) lines.push(warningLine(each.path, faults));
        } catch {
          continue;
        }
      }
    }
    return lines;
  } catch {
    return [];
  }
}

/**
 * The write-state `next:` check: on a write that completed or skipped a node,
 * the node due next as `{id, title}`, `{id: null}` when only the closing patch
 * is left, `{id: null, unanswered}` when the step due waits on a gate's
 * missing answer (`answeredNext`), `{id: null, revise}` when a checkpoint this
 * write closed, or any on a write that recorded a pick (`picked`), was answered
 * with a change not applied yet (`reviseAnswered`), or null — no node ended here, or nothing is
 * due yet and the run is not done (`dueNext`). Read from the committed text
 * and the definition only.
 *
 * It exists because the write that ends a node is the moment a session picks
 * the next one, and the ready-set rule it would otherwise apply by itself is
 * the engine's: the line names the node, and `node-brief` takes it from there.
 *
 * Never a refusal and never a failure of the write: a state or definition that
 * cannot be read yields null.
 */
function nextCheck(text, state, before, picked = false) {
  try {
    const runDir = path.dirname(path.resolve(state));
    const doc = parseState(text);
    const nodes = isPlainObject(doc.workflow) && isPlainObject(doc.workflow.nodes) ? doc.workflow.nodes : {};
    const ended = Object.keys(nodes).filter(id => isPlainObject(nodes[id])
      && (nodes[id].status === 'completed' || nodes[id].status === 'skipped') && before[id] !== nodes[id].status);
    const revise = reviseAnswered(doc, state, picked ? [...Object.keys(nodes), HELD_APPROVAL] : ended);
    if (revise !== null) return { id: null, revise };
    if (!ended.length) return null;
    const stop = stopAnswered(doc, runDir, ended);
    return stop === null ? answeredNext({ doc, runDir }) : { id: null, stop };
  } catch {
    return null;
  }
}

/**
 * The checkpoint of `gates` answered with a revise that `gate-revise` has not
 * applied, as `{gate, option, line}`, or null; `line` is the whole `next:` line.
 * No step is offered then: the walk would go past the checkpoint as if the
 * change had been a continue.
 */
function reviseAnswered(doc, state, gates) {
  const nodes = isPlainObject(doc.workflow?.nodes) ? doc.workflow.nodes : {};
  for (const gate of gates) {
    const summary = isPlainObject(doc.node_summaries) && Object.hasOwn(doc.node_summaries, gate) ? doc.node_summaries[gate] : null;
    const latest = gateAnswer(isPlainObject(summary) ? summary.decisions : null);
    if (!isPlainObject(latest) || typeof latest.option !== 'string' || Object.hasOwn(latest, 'attempt')) continue;
    const { option } = latest;
    const node = Object.hasOwn(nodes, gate) && isPlainObject(nodes[gate]) ? nodes[gate] : {};
    const sendsBack = gate === HELD_APPROVAL ? heldApprovalOptions(doc).revises.some(each => each.id === option)
      : node.kind === 'gate' && node.status === 'completed'
        && ((isPlainObject(node.reruns) && Object.hasOwn(node.reruns, option)) || gateHeldRevises(doc, gate).some(each => each.id === option));
    if (sendsBack) return { gate, option, line: `next: gate-revise ${gateTarget(state, gate)} --option=${option} with the note — before anything else runs` };
  }
  return null;
}

/**
 * The step due next (`dueNext`), unless its guard cannot be read because a
 * gate recorded `completed` holds no answer (`unreadGuard`): then
 * `{id: null, unanswered: {gate, step, line}}`, `step` the `{id, title}` held
 * back and `line` the whole `next:` line, the one spelling every printer of it
 * takes: no step named, the gate, the guard and the write that records the
 * answer (`answerPatch`).
 * No step is offered while that answer is missing — the guard would decide
 * whether it runs at all — and the `next:` line names the answer and the
 * write that records it instead. The walk after a closing write asks here too.
 */
export function answeredNext({ doc, runDir }) {
  const due = dueNext({ doc, runDir });
  if (due === null || due.id === null) return due;
  const gate = unreadGuard({ doc, runDir, id: due.id });
  if (gate === null) return due;
  const line = `next: none yet — ${gate} is recorded completed with no answer, so the guard of ${due.id} (${due.title}) cannot be read: `
    + `record its answer through write-state --next: ${answerPatch(gate)}`;
  return { id: null, unanswered: { gate, step: due, line } };
}

/**
 * The first of `ended` that is a frozen gate recorded `completed` with one of
 * its stop options as its answer, or null. The walk would name the node after
 * it, but a stop ends the run, so the write's `next:` line names the closing
 * patch instead. Read against the graph the frozen block proves; a run whose
 * graph cannot be proven gets the walk's line as before.
 *
 * Without `ended`, every frozen node is looked at, in frozen order: the stop
 * as the state on disk records it, whichever write answered it — what the
 * walk after a closing write checks before it skips or briefs anything.
 */
export function stopAnswered(doc, runDir, ended = null) {
  const nodes = isPlainObject(doc.workflow) && isPlainObject(doc.workflow.nodes) ? doc.workflow.nodes : {};
  const gates = (ended ?? frozenIds(nodes)).filter(id => isPlainObject(nodes[id]) && nodes[id].status === 'completed' && nodes[id].kind === 'gate');
  if (!gates.length) return null;
  const graph = provenGraph(doc.workflow, runDir).graph ?? null;
  if (!graph) return null;
  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  const summaries = isPlainObject(doc.node_summaries) ? doc.node_summaries : {};
  return gates.find(id => {
    const option = currentAnswer(isPlainObject(summaries[id]) ? summaries[id].decisions : null)?.option;
    const offered = byId.get(id)?.options;
    if (typeof option !== 'string' || !isPlainObject(offered) || !Object.hasOwn(offered, option)) return false;
    const effect = isPlainObject(offered[option]) ? offered[option].effect : offered[option];
    return effect === 'stop';
  }) ?? null;
}

/**
 * The HTML companions `ids` owe and do not have, as `{node, path}` in the order
 * given, each node's in its declaration order. Shared by the write-state check
 * and `run-complete`'s, so the two can never disagree about what a node owes.
 *
 * `companions` is `companionsOfRun`'s answer (null owes nothing); `nodes` the
 * recorded node entries, for a child's `values.task_path`; `absences` a
 * function from a node id to the artifact keys its summary sanctions as not
 * produced.
 *
 * Skipped, because there is nothing this run could hold them to:
 * - a node carrying `dir:`, whose work lands in another repository;
 * - a `workflow:` node with no recorded `task_path`, whose child cannot be
 *   found — the artifact check already names its markdown as missing;
 * - a key the summary sanctions absent: the node said why it wrote nothing;
 * - a markdown file that does not exist: there is nothing to write a page for,
 *   and whether its absence is a defect is the artifact check's to say;
 * - a companion that exists.
 *
 * A child's paths are joined onto its `task_path`, against the project root,
 * and printed that way — the spelling `missing-artifact:` uses for the same
 * child.
 */
export function missingCompanions({ companions, nodes, ids, runDir, absences }) {
  const missing = [];
  for (const page of owedPages({ companions, nodes, ids, runDir, absences })) {
    if (!isFile(page.md) || isFile(page.html)) continue;
    missing.push({ node: page.node, path: page.shown });
  }
  return missing;
}

/** Whether the page at `html` is on disk and older than the markdown at `md`. */
export function isStalePage(md, html) {
  try {
    return fs.statSync(md).mtimeMs > fs.statSync(html).mtimeMs;
  } catch {
    return false;
  }
}

/**
 * The pages `ids` owe that this run can hold them to, as `{node, key, md,
 * html, shown}` — `key` the artifact key the page is owed for, both files absolute, `shown` the page's path as the check lines
 * print it — by the skips `missingCompanions` lists.
 */
export function owedPages({ companions, nodes, ids, runDir, absences }) {
  if (companions === null || companions === undefined) return [];
  const definitionNodes = isPlainObject(companions.definition?.nodes) ? companions.definition.nodes : {};
  const root = projectRootOf(runDir);
  const pages = [];
  for (const id of ids) {
    const owed = owedCompanions(companions, id);
    if (!owed.length) continue;
    const node = Object.hasOwn(definitionNodes, id) && isPlainObject(definitionNodes[id]) ? definitionNodes[id] : {};
    if (typeof node.dir === 'string' && node.dir !== '') continue;
    let base = runDir;
    let prefix = null;
    if (typeof node.uses === 'string' && node.uses.startsWith(WORKFLOW_SCHEME)) {
      const entry = Object.hasOwn(nodes, id) && isPlainObject(nodes[id]) ? nodes[id] : {};
      const taskPath = isPlainObject(entry.values) ? entry.values.task_path : undefined;
      if (typeof taskPath !== 'string' || taskPath === '') continue;
      base = path.resolve(root, taskPath);
      prefix = taskPath;
    }
    const sanctioned = absences(id);
    for (const { key, md, html } of owed) {
      if (sanctioned.has(key)) continue;
      pages.push({ node: id, key, md: path.resolve(base, md), html: path.resolve(base, html), shown: prefix === null ? html : path.posix.join(prefix, html) });
    }
  }
  return pages;
}

/**
 * The artifact keys a node's summary sanctions as not produced, as a function
 * of the node id: a key under `node_summaries.<node>.absent` with a reason.
 * Only a key with a reason counts: the writer refuses any other, and a
 * hand-edited entry that gives none has not sanctioned anything. `run-complete`
 * reads absences through this same function.
 */
export function sanctionedAbsences(doc) {
  const summaries = isPlainObject(doc.node_summaries) ? doc.node_summaries : {};
  return id => {
    const summary = Object.hasOwn(summaries, id) && isPlainObject(summaries[id]) ? summaries[id] : {};
    const absent = isPlainObject(summary.absent) ? summary.absent : {};
    return new Set(Object.keys(absent).filter(key => typeof absent[key] === 'string' && absent[key].trim() !== ''));
  };
}

/**
 * A gate's values, recorded by the writer from the answer. A gate whose freeze
 * recorded `sets` holds, once it is `completed` with an answer, the values the
 * chosen option sets — the map itself — and once it is `skipped`, every key it
 * could set as false, as a skipped task node's bools read. Every gate this
 * write touched, through its node entry or its summary, is judged against the
 * document as the write leaves it, so the answer and the status may arrive in
 * one write or in two. A gate a revise sent back holds none: the reset drops
 * them, and the next answer records its own.
 *
 * Every completed gate is judged on every write as well, touched or not. A
 * driven answer is recorded with editor tools and re-published with the empty
 * patch, which names no gate; judged only when touched, that gate would stay
 * completed with no values, and the guard after it would read one never
 * recorded. Values that disagree with the answer are recorded again from it.
 */
function stampGateValues(doc, typed, patch, changed) {
  const touched = new Set([
    ...(isPlainObject(patch.nodes) ? Object.keys(patch.nodes) : []),
    ...(isPlainObject(patch.node_summaries) ? Object.keys(patch.node_summaries) : []),
  ]);
  const raw = recordedNodes(doc);
  const nodes = isPlainObject(typed.workflow) && isPlainObject(typed.workflow.nodes) ? typed.workflow.nodes : {};
  let wrote = false;
  for (const [id, entry] of Object.entries(nodes)) {
    if (!Object.hasOwn(raw, id) || !isPlainObject(entry)) continue;
    if (!touched.has(id) && entry.status !== 'completed') continue;
    if (entry.kind !== 'gate' || !isPlainObject(entry.sets)) continue;
    const values = gateValues(entry, latestOption(typed, id));
    if (values === undefined || sameValue(values, entry.values)) continue;
    doc.setNode(id, nodeLine(id, { ...raw[id], values }));
    if (!changed.includes(`workflow.nodes.${id}`)) changed.push(`workflow.nodes.${id}`);
    wrote = true;
  }
  return wrote;
}

/**
 * `gate-answer-missing:<gate>` for each gate this write moves to `completed`
 * whose continue options set values while the run holds no answer of the
 * attempt the gate is on (`latestOption`): `stampGateValues` then had nothing
 * to record, and every guard that reads one of those values cannot be read. A
 * gate asked again after a revise still holds that revise among its decisions,
 * which answered the earlier ask and is no answer to this one; the line says
 * so. A warning and never a refusal — the status is written as sent, and the
 * answer recorded afterwards settles it, since the values of a completed gate
 * are judged on every write. It names the write that records the answer. A
 * gate that sets nothing leaves no guard unreadable and is not judged, nor is
 * one the write does not move.
 */
function warnAnswerMissing(typed, nodes, before, writeWarnings) {
  const recorded = isPlainObject(typed.workflow) && isPlainObject(typed.workflow.nodes) ? typed.workflow.nodes : {};
  for (const [id, sent] of Object.entries(nodes)) {
    if (!isPlainObject(sent) || sent.status !== 'completed' || before[id] === 'completed') continue;
    const entry = Object.hasOwn(recorded, id) && isPlainObject(recorded[id]) ? recorded[id] : null;
    if (entry === null || entry.kind !== 'gate' || !isPlainObject(entry.sets) || latestOption(typed, id) !== null) continue;
    const code = `gate-answer-missing:${id}`;
    if (writeWarnings.some(each => each.startsWith(`${code} `))) continue;
    // An answer the decisions do hold is an earlier attempt's: a revise the reset applied.
    const held = gateAnswer(heldDecisions(typed, id)) === null
      ? `no answer among node_summaries.${id}.decisions`
      : `no answer of this attempt among node_summaries.${id}.decisions (the one held there answered an earlier ask)`;
    writeWarnings.push(`${code} — it is recorded completed with ${held}, so the values its answer sets `
      + 'were not recorded and no guard that reads them can be read; the status was written as sent: record its answer through write-state — '
      + answerPatch(id));
  }
}

/**
 * A driven gate answer's provenance, copied by the writer. A driver's answer
 * reaches the run as the `answer` block of `gates/<gate>.request.yml`, and the
 * decision recorded beside it names the option and who answered — the rest of
 * the block (`PROVENANCE_KEYS`) stayed in the request file. So on every write,
 * for each completed gate whose request file holds the gate's answer
 * (`gateAnswer`; `sameDrivenAnswer`), each key that answer lacks is copied
 * from the block. Nothing else is: a `grants` an older driver's answer may
 * still carry is dropped. A gate
 * with nothing to copy is not rewritten, a request file that cannot be read
 * copies nothing, and a value that cannot be written in a block is skipped
 * — with a warning (`usableProvenance`) only on a write that judges the gate
 * (`judgedGates`). Returns whether it wrote.
 */
function copyDrivenProvenance(doc, typed, runDir, changed, judged, writeWarnings) {
  const nodes = isPlainObject(typed.workflow) && isPlainObject(typed.workflow.nodes) ? typed.workflow.nodes : {};
  const summaries = isPlainObject(typed.node_summaries) ? typed.node_summaries : {};
  let wrote = false;
  for (const [id, entry] of Object.entries(nodes)) {
    if (!isPlainObject(entry) || entry.kind !== 'gate' || entry.status !== 'completed') continue;
    if (!Object.hasOwn(summaries, id) || !isPlainObject(summaries[id]) || !Array.isArray(summaries[id].decisions)) continue;
    const decisions = summaries[id].decisions;
    const answer = currentAnswer(decisions);
    if (answer === null) continue;
    const file = path.join('gates', `${id}${REQUEST_SUFFIX}`);
    const given = requestAnswer(runDir, id);
    if (!sameDrivenAnswer(given, answer)) continue;
    // Only the keys the decision lacks go to `usableProvenance`, so its
    // warning names a value this write would have copied — never one the
    // decision already holds, which nothing here would replace.
    const lacking = Object.fromEntries(Object.entries(provenanceOf(given)).filter(([key]) => answer[key] === undefined || answer[key] === null));
    // The unusable key is dropped on every write, but named only on the write
    // that judges the gate: the copy repeats on each later write, its warning
    // would not.
    const copied = withProvenance(answer, usableProvenance(lacking, id, file, judged.has(id) ? writeWarnings : []));
    if (copied === answer) continue;
    const summary = { ...summaries[id], decisions: decisions.map(item => (item === answer ? copied : item)) };
    doc.set(['node_summaries', id], block(id, summary, 2));
    if (!changed.includes(`node_summaries.${id}`)) changed.push(`node_summaries.${id}`);
    wrote = true;
  }
  return wrote;
}

/** A UTC stamp as a driver's answer spells its `at`. */
const ANSWER_STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

/**
 * Who gave a driver's answer to `gate`, when and by which route, as the driver
 * wrote it: `{answered_by?, at?, via?}`, or null. Read from the request file's
 * `answer` block when it names `option`; with no block there, from the one
 * answer file beside it (`gates/<gate>.answer.<operator>.yml`) whose answer
 * names `option` — several such files name no single answer, and none is read.
 * An answer a revise already applied — a decision of the gate carries its
 * option, an attempt and its `at` — is spent and read as none, so a file left
 * from an earlier round never stamps a later answer. A placeholder name and an
 * `at` that is no UTC stamp are left out. The engine's own clock and default
 * route are what a caller falls back to when this returns nothing.
 */
export function drivenAnswerOf(runDir, gate, option, decisions = []) {
  if (runDir === null || runDir === undefined) return null;
  const spent = given => Array.isArray(decisions) && decisions.some(item => isPlainObject(item) && item.option === option
    && Object.hasOwn(item, 'attempt') && typeof given.at === 'string' && item.at === given.at);
  const usable = given => isPlainObject(given) && given.option === option && !spent(given);
  const block = requestAnswer(runDir, gate);
  let given = null;
  if (isPlainObject(block)) given = usable(block) ? block : null;
  else {
    const files = answerFiles(runDir, gate).filter(usable);
    given = files.length === 1 ? files[0] : null;
  }
  if (given === null) return null;
  const found = {};
  if (!isPlaceholderName(given.answered_by)) found.answered_by = given.answered_by.trim();
  if (typeof given.at === 'string' && ANSWER_STAMP.test(given.at)) found.at = given.at;
  if (typeof given.via === 'string' && given.via.trim() !== '') found.via = given.via.trim();
  return Object.keys(found).length ? found : null;
}

/**
 * The answer a driver's file holds for `item`, an answer sent on `node`: the
 * `answer` block of the request, else of the answer file beside it. `{doubt:
 * true, names}` when several that differ in who gave them could be it, or one
 * cannot be read; undefined when none could. A checkpoint's is known by its
 * option, a question's by its id.
 *
 * One given at the item's own time is it. So is one of the giver the item names,
 * whatever time or option the session wrote, unless the run holds that answer
 * already (`held`) and this one took another option or is newer. An item that
 * names nobody may be any the run does not hold yet, but one that took another
 * option. One that names somebody the file does not is a doubt as well, but where it
 * took another option or its own time is later: nobody can tell whose it is.
 */
export function givenInDriver(runDir, node, item, held = []) {
  if (runDir === null || runDir === undefined || !isPlainObject(item)) return undefined;
  const id = item.question_id ?? item.choice;
  const about = block => {
    if (typeof item.option === 'string') return block.option === item.option;
    if (typeof id !== 'string') return false;
    if ([block.picks, block.answers].some(each => isPlainObject(each) && Object.hasOwn(each, id))) return true;
    return !isPlainObject(block.answers) && typeof block.option === 'string' && block.option !== CHOICES_OPTION && !Object.hasOwn(block, 'picks') && firstQuestionOf(runDir, node) === id;
  };
  const tookAnother = block => {
    const took = isPlainObject(block.answers) ? block.answers[id]?.option ?? block.answers[id] : undefined;
    return typeof took === 'string' && Array.isArray(item.chosen) && item.chosen.length > 0 && !item.chosen.includes(took);
  };
  const names = block => [block.answered_by, block[ON_BEHALF_OF], block.actor?.id].filter(name => !isPlaceholderName(name)).map(name => name.trim());
  const isHeld = block => (Array.isArray(held) ? held : []).some(each => isPlainObject(each) && typeof block.at === 'string' && each.at === block.at
    && (typeof item.option === 'string' ? each.option === item.option && Object.hasOwn(each, 'attempt') : (each.question_id ?? each.choice) === id));
  const could = block => {
    if (!isPlainObject(block) || !about(block)) return false;
    const timed = hasTime(item) && typeof block.at === 'string';
    if (timed && item.at === block.at) return true;
    if (isHeld(block) && (tookAnother(block) || isNewer(item, block))) return false;
    if (isPlaceholderName(item.answered_by)) return !isHeld(block) && !tookAnother(block);
    if (names(block).length === 0) return !timed;
    return names(block).includes(item.answered_by.trim());
  };
  /** Whether somebody else answered `block`, and nothing tells the item from it. */
  const another = block => isPlainObject(block) && about(block) && !could(block) && !isHeld(block) && !tookAnother(block) && names(block).length > 0
    && !isPlaceholderName(item.answered_by) && !(hasTime(item) && typeof block.at === 'string' && compareStamps(item.at, block.at) > 0);
  const request = requestAnswer(runDir, node);
  if (could(request)) return request;
  const unread = [];
  const blocks = answerFiles(runDir, node, unread);
  const files = blocks.filter(could);
  // A file nobody can read may be the one that holds it.
  if (unread.length > 0) return { doubt: true, names: [], why: `gates/${unread[0]} cannot be read, and it may hold this answer. Mend it or take it away, then send the answer again` };
  if (files.length === 0) {
    const theirs = [request, ...blocks].find(another);
    return theirs === undefined ? undefined : { doubt: true, names: [], why: `the driver's own file holds an answer to it by ${names(theirs)[0]}, and the one sent names ${item.answered_by.trim()}. ${ASK_ANEW}` };
  }
  const givers = new Set(files.map(block => JSON.stringify([names(block)[0] ?? null, block.at ?? null, provenanceOf(block)])));
  return givers.size === 1 ? files[0] : { doubt: true, names: [...new Set(files.map(block => names(block)[0]).filter(Boolean))], why: `several files of the driver could hold it. ${ASK_ANEW}` };
}

/** `givenInDriver`, with a warning where nobody is credited. */
function givenNoted(runDir, node, item, held, warnings) {
  const found = givenInDriver(runDir, node, item, held);
  if (found?.doubt) warnings.push(`answer-giver-unknown:${node} — the answer under ${item.question_id ?? item.choice ?? item.option} is credited to nobody: ${found.why}`);
  return found;
}

/** How a person's answer is told from one a driver holds. */
const ASK_ANEW = 'Where a person has answered since, ask again under a new id';

/** The id of the first question the request of `node` asks, which a plain `option` in its answer answers. */
function firstQuestionOf(runDir, node) {
  try {
    return requestQuestions(parseState(fs.readFileSync(path.join(runDir, 'gates', `${node}${REQUEST_SUFFIX}`), 'utf8')))?.[0]?.id;
  } catch {
    return undefined;
  }
}

/** The `answer` blocks of the answer files a driver wrote beside `gate`'s request, each that can be read; `unread` takes the names of the others. */
function answerFiles(runDir, gate, unread = []) {
  const dir = path.join(runDir, 'gates');
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const prefix = `${gate}.answer.`;
  return names.filter(name => name.startsWith(prefix) && name.endsWith('.yml') && name.length > prefix.length + 4)
    .map(name => {
      try {
        const block = parseState(fs.readFileSync(path.join(dir, name), 'utf8')).answer;
        if (isPlainObject(block) || block === undefined || block === null) return block;
      } catch { /* it is unread, as one whose answer is no block is */ }
      unread.push(name);
      return null;
    })
    .filter(isPlainObject);
}

/** The `answer` a gate's request file holds, or null when the file cannot be read or holds none. */
function requestAnswer(runDir, id) {
  try {
    return parseState(fs.readFileSync(path.join(runDir, 'gates', `${id}${REQUEST_SUFFIX}`), 'utf8')).answer ?? null;
  } catch {
    return null;
  }
}

/**
 * A driven answer's mark, copied by the writer. A driven resume records the
 * answer flat on the gate's summary, so the mark the driver sent, with its pins
 * and remarks, stayed in the request file's answer block. On the write that
 * closes the gate's index row (`closingRows`), a marking continue recorded with
 * no mark takes the one that block holds, when the block holds this same answer
 * (`sameDrivenAnswer`). A mark the decision carries is never replaced, and a
 * block with no mark copies nothing: `settleMarks`, which runs next, refuses
 * the missing mark and holds a copied one to the gate's directions. The shape
 * is held here, since a mark out of shape may not be writable at all. Returns
 * whether it wrote.
 */
function copyDrivenMarks(doc, typed, closing, runDir, graphOf, changed) {
  if (closing.length === 0 || graphOf === null || graphOf() === null) return false;
  const summaries = isPlainObject(typed.node_summaries) ? typed.node_summaries : {};
  let wrote = false;
  for (const id of closing) {
    const node = id === HELD_APPROVAL ? null : resolvedNode(graphOf(), id);
    if (node?.type !== 'gate' || !Object.hasOwn(summaries, id) || !isPlainObject(summaries[id])) continue;
    const marking = markingContinueOf(node);
    const decisions = Array.isArray(summaries[id].decisions) ? summaries[id].decisions : [];
    const answer = currentAnswer(decisions);
    if (marking === null || answer?.option !== marking || Object.hasOwn(answer, 'mark')) continue;
    const given = requestAnswer(runDir, id);
    if (!sameDrivenAnswer(given, answer) || !Object.hasOwn(given, 'mark')) continue;
    assertMarkShape(`node_summaries.${id}.decisions[${decisions.indexOf(answer)}]`, given.mark);
    const summary = { ...summaries[id], decisions: decisions.map(item => (item === answer ? { ...item, mark: given.mark } : item)) };
    doc.set(['node_summaries', id], block(id, summary, 2));
    if (!changed.includes(`node_summaries.${id}`)) changed.push(`node_summaries.${id}`);
    wrote = true;
  }
  return wrote;
}

/**
 * The mark of each gate answer this write judges (`judgedGates`), held to the
 * gate and to the directions it offers, and the answer's text written from it.
 * A gate's continue that takes a mark (`marks: direction`) is answered with
 * one: `{version, direction, pins?, remarks?}`, the version the direction was
 * seen in (null when nothing was drawn), the direction's id, pins on its
 * screens and one-line remarks — and no other key, so no caller writes who
 * marked: that is the answer's provenance, stamped as any person's answer is.
 *
 * - The marking continue recorded with no mark: `state-mark-missing`.
 * - A mark out of that shape, or on an option that takes none:
 *   `state-mark-invalid`.
 * - On an answer this write newly records (`fresh`), a direction the gate's
 *   directions (`directionsOf`) do not list, a version that is not the one
 *   they were drawn in (null when nothing was drawn), a pin on a screen that
 *   version did not draw, or directions that cannot be read:
 *   `state-mark-unknown`. The answer's text then becomes the direction's
 *   title and its version ("Calm list, v002"; the title alone when nothing
 *   was drawn).
 *
 * Judged only while the frozen block proves against the definition, as every
 * definition-backed check here is. Returns whether it wrote.
 */
function settleMarks(doc, typed, { judged, fresh }, runDir, graphOf, changed) {
  if (judged.size === 0 || graphOf === null || graphOf() === null) return false;
  const summaries = isPlainObject(typed.node_summaries) ? typed.node_summaries : {};
  let wrote = false;
  for (const id of judged) {
    const node = id === HELD_APPROVAL ? null : resolvedNode(graphOf(), id);
    if (node?.type !== 'gate' || !Object.hasOwn(summaries, id) || !isPlainObject(summaries[id])) continue;
    const decisions = Array.isArray(summaries[id].decisions) ? summaries[id].decisions : [];
    const marking = markingContinueOf(node);
    const at = index => `node_summaries.${id}.decisions[${index}]`;
    decisions.forEach((item, index) => {
      if (!isPlainObject(item) || Object.hasOwn(item, 'attempt') || !Object.hasOwn(item, 'mark') || item.option === marking) return;
      throw markInvalid(at(index), `the option ${JSON.stringify(item.option ?? null)} takes no mark; `
        + (marking === null ? `${id} has no continue that takes one` : `only ${marking} does`));
    });
    const answer = currentAnswer(decisions);
    if (marking === null || answer?.option !== marking) continue;
    const index = decisions.indexOf(answer);
    if (!Object.hasOwn(answer, 'mark')) {
      throw new Refusal('state-mark-missing',
        `${at(index)} records ${marking}, the continue that takes a mark, with no mark. Nothing was written. `
        + `Send the direction the person chose with it: {"option": "${marking}", "mark": {"version": <the version the directions were drawn in, or null when nothing was drawn>, "direction": <the direction's id>}}, `
        + 'as the gate\'s answer line prints it');
    }
    assertMarkShape(at(index), answer.mark);
    if (!fresh.has(id)) continue;
    const found = directionsOf({ doc: typed, runDir, gate: id, graph: graphOf() });
    const unknown = why => new Refusal('state-mark-unknown',
      `${at(index)}.mark ${why}. Nothing was written. Mark one of the directions the gate's brief lists, in the version it names, `
      + 'and pin only a screen that version drew; send the write again');
    if (!found.ok) throw unknown(`cannot be checked: the gate's directions cannot be read (${found.warning}); run its area-brief check, and the step that writes the directions again if it fails`);
    const { mark } = answer;
    const direction = found.list.find(each => each.id === mark.direction);
    if (direction === undefined) throw unknown(`names the direction ${JSON.stringify(mark.direction)}, which the gate does not list; it lists ${found.list.map(each => each.id).join(', ')}`);
    if (mark.version !== found.version) {
      throw unknown(found.version === null
        ? `names the version ${JSON.stringify(mark.version)}, but nothing was drawn: the version is null`
        : `names the version ${JSON.stringify(mark.version)}, but the directions were drawn in ${found.version}`);
    }
    const drawn = new Set(found.list.flatMap(each => (each.screens ?? []).map(screen => screen.slug)));
    for (const pin of mark.pins ?? []) {
      if (!drawn.has(pin.screen)) throw unknown(`pins the screen ${JSON.stringify(pin.screen)}, which ${found.version ?? 'no version'} did not draw`);
    }
    const text = found.version === null ? direction.title : `${direction.title}, ${found.version}`;
    if (answer.decision === text) continue;
    const summary = { ...summaries[id], decisions: decisions.map(item => (item === answer ? { ...item, decision: text } : item)) };
    doc.set(['node_summaries', id], block(id, summary, 2));
    if (!changed.includes(`node_summaries.${id}`)) changed.push(`node_summaries.${id}`);
    wrote = true;
  }
  return wrote;
}

/**
 * The gates whose mark `settleMarks` judges: those `judgedGates` judges, and
 * each a patch sends an answer block for (`answer: {option, mark, …}`, the
 * answer file's block copied), which `recordsAnswer` does not count — newly
 * recorded, as a block is only ever copied to record the answer it holds.
 */
function marksJudged(patch, judged, fresh) {
  const summaries = isPlainObject(patch.node_summaries) ? patch.node_summaries : {};
  const blocks = Object.keys(summaries).filter(id => isPlainObject(summaries[id]) && isPlainObject(summaries[id].answer) && !isChoicesAnswer(summaries[id].answer));
  if (blocks.length === 0) return { judged, fresh };
  return { judged: new Set([...judged, ...blocks]), fresh: new Set([...fresh, ...blocks]) };
}

/** The refusal for a mark out of shape at `at`, for `why`. */
function markInvalid(at, why) {
  return new Refusal('state-mark-invalid',
    `${at}.mark is not a mark: ${why}. Nothing was written. A mark is {"version": <a version, or null when nothing was drawn>, "direction": <an id>} `
    + 'with optional "pins" (each {"screen", "words", "spot"?}, one line each) and "remarks" (one-line strings), and no other key: '
    + 'who marked is the answer\'s provenance, which the writer stamps. It goes only on the continue that takes it');
}

/** A mark held to its declared shape (`GATE_MARK`, `MARK_PIN`), or refused `state-mark-invalid`. */
function assertMarkShape(at, mark) {
  const line = value => typeof value === 'string' && value.trim() !== '' && !/[\r\n]/.test(value);
  if (!isPlainObject(mark)) throw markInvalid(at, `it is ${JSON.stringify(mark)}, not a map`);
  const extra = Object.keys(mark).filter(key => !keysOf(GATE_MARK).includes(key));
  if (extra.length) throw markInvalid(at, `it carries ${extra.join(', ')}`);
  if (!Object.hasOwn(mark, 'version') || (mark.version !== null && !line(mark.version))) throw markInvalid(at, 'its version is neither a version nor null');
  if (!line(mark.direction)) throw markInvalid(at, 'its direction is not an id');
  if (Object.hasOwn(mark, 'pins')) {
    if (!Array.isArray(mark.pins)) throw markInvalid(at, 'its pins are not a list');
    mark.pins.forEach((pin, index) => {
      if (!isPlainObject(pin)) throw markInvalid(at, `pins[${index}] is not a map`);
      const others = Object.keys(pin).filter(key => !keysOf(MARK_PIN).includes(key));
      if (others.length) throw markInvalid(at, `pins[${index}] carries ${others.join(', ')}`);
      if (!line(pin.screen) || !line(pin.words)) throw markInvalid(at, `pins[${index}] needs a screen and words, one line each`);
      if (Object.hasOwn(pin, 'spot') && !line(pin.spot)) throw markInvalid(at, `pins[${index}].spot is not one line`);
    });
  }
  if (Object.hasOwn(mark, 'remarks') && (!Array.isArray(mark.remarks) || !mark.remarks.every(line))) {
    throw markInvalid(at, 'its remarks are not one-line strings');
  }
}

/**
 * A driven answer's summary was written with editor tools, so `foldAnswers`,
 * which runs on a patch's decisions, never saw it. On the write that closes a
 * gate's index row (`closingRows`) the same fold runs over that gate's
 * decisions: each that reads as a person's answer gains the `decision` and the
 * `by` it lacks, and one the run, an audit or a default settled stays as it is.
 * The label is the one the person read, from the request's options. An answer
 * the session wrote flat — `answer: <option>` with who answered beside it — is
 * moved into the decisions first, as a patch's is (`foldGateAnswer`), and so is
 * one the session copied as the answer file's block. The gate's current answer
 * then takes who gave it, when and by which route from the driver's own answer
 * (`drivenAnswerOf`), each where the session left it out — a flat answer is
 * written with the option alone, so without this the decision carried no time,
 * and a revise that followed stamped the engine's clock. A closed
 * row does not close again, so no later write folds, and an answer held from
 * before this fold is left as it stands. An answer in the place of the one the
 * request holds, which names nobody, gives way to it (`requestedInstead`).
 * Returns whether it wrote.
 */
function foldDrivenAnswers(doc, typed, closing, runDir, changed, { regress = null, warnings = [] } = {}) {
  if (closing.length === 0) return false;
  const summaries = isPlainObject(typed.node_summaries) ? typed.node_summaries : {};
  const recorded = recordedNodes(doc);
  let display = null;
  let wrote = false;
  for (const id of closing) {
    if (!isGateSummary(recorded, id) || !Object.hasOwn(summaries, id) || !isPlainObject(summaries[id])) continue;
    const summary = foldGateAnswer(summaries[id], id);
    if (!Array.isArray(summary.decisions)) continue;
    display ??= displayOfRun(typed, runDir);
    const held = gateHeldRevises(typed, id).map(each => each.id);
    const asked = requestLabels(runDir, id);
    // Another answer in the place of the request's own, naming nobody, gives way to it.
    const history = summary.decisions.filter(item => isPlainObject(item) && Object.hasOwn(item, 'attempt'));
    const closed = id === HELD_APPROVAL || typed.workflow?.nodes?.[id]?.status === 'completed';
    const completed = regress === null && closed ? completedFromRequest(id, summary.decisions, history, { runDir, warnings }) : { decisions: summary.decisions, own: null };
    const given = completed.own ?? (regress === null && closed ? requestedInstead(id, summary.decisions, history, { runDir, display }) : null);
    const decisions = given === null ? summary.decisions
      : withStandingAnswer(id, withoutUnproven(id, completed.decisions, history, given, { runDir, display, warnings }), history, given, { driven: true, warnings });
    const answer = currentAnswer(decisions);
    const driven = answer === null ? null : drivenAnswerOf(runDir, id, answer.option, decisions);
    const stamped = item => (item === answer && driven !== null ? withDrivenStamp(item, driven) : item);
    const folded = decisions.map(item => (decisionOf(item)?.by === 'operator' ? foldAnswers([stamped(item)], id, display, held, asked)[0] : item));
    if (summary === summaries[id] && sameValue(folded, summary.decisions)) continue;
    doc.set(['node_summaries', id], block(id, { ...summary, decisions: folded }, 2));
    if (!changed.includes(`node_summaries.${id}`)) changed.push(`node_summaries.${id}`);
    wrote = true;
  }
  return wrote;
}

/**
 * `item` with each of `answered_by`, `at` and `via` it lacks taken from the
 * driver's answer (`drivenAnswerOf`); a placeholder name counts as lacking. A
 * value the item already holds stays.
 */
function withDrivenStamp(item, driven) {
  const next = { ...item };
  if (driven.answered_by !== undefined && isPlaceholderName(item.answered_by)) next.answered_by = driven.answered_by;
  if (driven.at !== undefined && (typeof item.at !== 'string' || item.at === '')) next.at = driven.at;
  if (driven.via !== undefined && (typeof item.via !== 'string' || item.via === '')) next.via = driven.via;
  return next;
}

/** The labels a gate's request file showed its options under: option id → label. Empty when it cannot be read. */
function requestLabels(runDir, id) {
  let options;
  try {
    options = parseState(fs.readFileSync(path.join(runDir, 'gates', `${id}${REQUEST_SUFFIX}`), 'utf8')).options;
  } catch {
    return new Map();
  }
  return new Map((Array.isArray(options) ? options : []).filter(isPlainObject).map(option => [option.id, option.label]));
}

/**
 * Does a request file's answer block hold the gate's answer: the same option
 * and, where both name a person, the same `answered_by`? A block left from an
 * earlier answer with the same option by someone else is not this answer, and
 * its provenance is not this answer's record. A placeholder name names nobody,
 * so it is not compared. The two `at` stamps are not compared either: the
 * decision's is the stamp of the line that recorded it, the block's the
 * driver's, and nothing makes them agree.
 */
function sameDrivenAnswer(given, answer) {
  if (!isPlainObject(given) || given.option !== answer.option) return false;
  if (isPlaceholderName(given.answered_by) || isPlaceholderName(answer.answered_by)) return true;
  return given.answered_by.trim() === answer.answered_by.trim();
}

/**
 * `source` less each provenance key whose value cannot be written in a block
 * — a map key, at any depth, that is not a usable block key (`BLOCK_KEY`).
 * Such a value came from a driver's answer, which the engine does not shape;
 * refusing it would refuse every write that records the gate, so it is left
 * out and named in a `provenance-unusable:<node>:<key>` warning that points at
 * the request file holding it.
 */
function usableProvenance(source, node, file, writeWarnings) {
  if (!isPlainObject(source)) return source;
  const dropped = Object.entries(provenanceOf(source)).filter(([, value]) => !blockSafe(value)).map(([key]) => key);
  if (dropped.length === 0) return source;
  for (const key of dropped) {
    const line = `provenance-unusable:${node}:${key} — ${file} holds an unusable key in its ${key} (a map key there takes only letters, digits, dot, `
      + 'dash and underscore), so it was not copied onto the decision; the write landed. Correct that value in the answer block if it should be kept';
    if (!writeWarnings.includes(line)) writeWarnings.push(line);
  }
  return Object.fromEntries(Object.entries(source).filter(([key]) => !dropped.includes(key)));
}

/** Can `value` be written in a block: is every map key in it, at any depth, a usable block key? */
function blockSafe(value) {
  if (Array.isArray(value)) return value.every(blockSafe);
  if (value !== null && typeof value === 'object') return Object.entries(value).every(([key, item]) => BLOCK_KEY.test(key) && blockSafe(item));
  return true;
}

/**
 * A gate's triage and settlement items, written by the writer on the writes
 * that judge the gate — and on no other, with no marker kept in state. Two
 * writes judge a gate, each recognised from what the write itself carries:
 *
 * - the write that records its answer: the patch's summary for the gate
 *   carries an operator decision naming an option (or the flat `answer` that
 *   folds into one) — an answer given in session, a revise, or a closing write
 *   re-sending the answer;
 * - the re-validation of a driven answer: the write whose gate-index sync
 *   closes the gate's row, `pending` in `gates/index.yml` before it and
 *   `answered` after (`closingRows`).
 *
 * On such a write, and only when the autonomy policy loaded now is the one
 * the run recorded at its freeze (`orchestrator.policy_hash`), the answer item
 * gains the gate's `triage` (`gateTriage`, so a family a step it closes
 * proposed for it counts as it did in the request) unless it carries one — a
 * triage already there is carried as written — and each value the chosen option `sets` is recorded as
 * one settlement item right after the answer, classed as the policy classes
 * the value or, when it classes the value not, as it classes the gate (a value
 * neither reaches is not recorded):
 * `{decision: "<key>: <value>", by: operator, ref, node, triage}` with the
 * answer's `answered_by`, `via` and provenance. Settlement items an earlier
 * answer left are replaced, never repeated. Under a policy that classes
 * nothing, nothing is written.
 *
 * A run whose recorded hash differs from the loaded policy's, or that recorded
 * none, gets nothing either: the policy it would be judged by is not the one
 * it started under. That is a warning, `policy-hash-mismatch:<gate>`, raised
 * only where the loaded policy would have classed the answer or a value.
 */
function judgeGates(doc, typedNow, judgedIds, changed, writeWarnings, runDir = null) {
  // A write that records no answer and closes no index row judges nothing.
  if (judgedIds.size === 0) return;
  const typed = typedNow();
  const workflow = isPlainObject(typed.workflow) ? typed.workflow : {};
  const nodes = isPlainObject(workflow.nodes) ? workflow.nodes : {};
  // The reserved closing checkpoint sets no values and carries no gate triage of its own.
  const isGateNode = id => id !== HELD_APPROVAL && Object.hasOwn(nodes, id) && isPlainObject(nodes[id]) && nodes[id].kind === 'gate';
  const judged = new Set([...judgedIds].filter(isGateNode));
  if (judged.size === 0) return;

  const summaries = isPlainObject(typed.node_summaries) ? typed.node_summaries : {};
  const recordedHash = isPlainObject(typed.orchestrator) ? typed.orchestrator.policy_hash : undefined;
  let loaded = null;
  for (const id of Object.keys(nodes).filter(each => judged.has(each))) {
    const summary = Object.hasOwn(summaries, id) && isPlainObject(summaries[id]) ? summaries[id] : null;
    const decisions = Array.isArray(summary?.decisions) ? summary.decisions : null;
    const answer = gateAnswer(decisions);
    if (answer === null) continue;
    loaded ??= loadPolicy();
    const ask = { policy: loaded.policy, workflow: policyWorkflowOf(typed, runDir), id };
    // Read with the family a step the gate closes proposed for it, as its request was.
    const { triage: gateClass } = gateTriage({ doc: typed, policy: loaded.policy, workflow: ask.workflow, gate: id });
    const sets = isPlainObject(nodes[id].sets) && Object.hasOwn(nodes[id].sets, answer.option) && isPlainObject(nodes[id].sets[answer.option])
      ? nodes[id].sets[answer.option] : {};
    // Each value is its own item: classed as the policy classes it, else as
    // the gate is, so a classed gate never folds its values into its answer.
    const values = Object.entries(sets)
      .map(([key, value]) => ({ key, value, triage: triageFor({ ...ask, kind: 'value', key }) ?? gateClass }))
      .filter(each => each.triage !== null);
    if (recordedHash !== loaded.hash) {
      const code = `policy-hash-mismatch:${id}`;
      if ((gateClass !== null || values.length > 0) && !writeWarnings.includes(code)) writeWarnings.push(code);
      continue;
    }
    const carried = answer.triage !== undefined && answer.triage !== null;
    const triaged = carried || gateClass === null ? answer : { ...answer, triage: gateClass };
    const settlements = values.map(each => settlementOf(id, each, answer));
    const kept = decisions.filter(item => item === answer || !isSettlement(item, id));
    const at = kept.indexOf(answer);
    const next = [...kept.slice(0, at), triaged, ...settlements, ...kept.slice(at + 1)];
    if (sameValue(next, decisions)) continue;
    doc.set(['node_summaries', id], block(id, { ...summary, decisions: next }, 2));
    if (!changed.includes(`node_summaries.${id}`)) changed.push(`node_summaries.${id}`);
  }
}

/**
 * The ids this write judges, read from what the write itself carries: the
 * summaries in the patch that record an answer (`recordsAnswer`), and — on a
 * settled write, the only one whose index sync runs — the gates whose index
 * row it closes (`closingRows`). Not yet narrowed to gate nodes.
 *
 * `fresh` is the part of them whose answer this write newly records: every
 * row it closes — the driven fold — and every summary whose answer the run
 * did not hold before it (`answeredBefore`, from `priorAnswers`): no answer
 * then, another option, or a gate whose recorded status was not `completed`,
 * so asked again. A write re-sending an answer the run already holds is
 * judged, and records nothing new.
 *
 * A row whose request was answered with open choices closes with no answer to
 * its gate, which is asked again: it is none of the three. Nor is a gate of
 * `unrecorded`, whose held answer could not be recorded (`recordHeldPicks`).
 */
function judgedGates(answering, typedNow, runDir, answeredBefore = new Map(), unrecorded = new Set()) {
  let closing = runDir === null ? [] : closingRows(runDir).filter(id => !unrecorded.has(id) && !isChoicesAnswer(requestAnswer(runDir, id)));
  if (answering.length === 0 && closing.length === 0) return { judged: new Set(), fresh: new Set(), closing: [] };
  if (closing.length > 0 && !settledState(typedNow())) closing = [];
  const summaries = isPlainObject(typedNow().node_summaries) ? typedNow().node_summaries : {};
  const newly = answering.filter(id => {
    const now = gateAnswer(Object.hasOwn(summaries, id) && isPlainObject(summaries[id]) ? summaries[id].decisions : null);
    if (now === null) return false;
    // The closing checkpoint is asked exactly while it is current with held
    // items outstanding, so an answer to it then is new however many came
    // before; whether it could have been asked is judged where its continue
    // approves (`assertHeldAskable`).
    if (id === HELD_APPROVAL && heldApprovalCurrent(typedNow(), [])) return true;
    const before = answeredBefore.get(id);
    if (before === undefined || before.option === null) return true;
    if (before.status !== undefined && before.status !== 'completed') return true;
    return before.option !== now.option;
  });
  return { judged: new Set([...answering, ...closing]), fresh: new Set([...newly, ...closing]), closing };
}

/** The ids of the summaries a patch sends that record an answer (`recordsAnswer`). */
function answeringIds(patch) {
  return isPlainObject(patch.node_summaries)
    ? Object.entries(patch.node_summaries).filter(([, entry]) => recordsAnswer(entry)).map(([id]) => id) : [];
}

/**
 * For each of `answering` that is a gate, the labels its options were asked
 * with (`renderedLabels`), read from the state before this write lands: gate
 * id → `Map(option → label)`. A gate the brief cannot render is left out, and
 * its answer keeps the definition's label. Empty with no run directory.
 */
function shownLabels(doc, answering, runDir) {
  const shown = new Map();
  if (answering.length === 0 || runDir === null || !doc.has('workflow')) return shown;
  const recorded = recordedNodes(doc);
  let before = null;
  for (const id of answering) {
    if (id === HELD_APPROVAL || !isGateSummary(recorded, id)) continue;
    before ??= parseState(doc.text());
    const labels = renderedLabels({ doc: before, runDir, node: id });
    if (labels !== null) shown.set(id, labels);
  }
  return shown;
}

/**
 * For each of `answering` (`answeringIds`), the gate as the run held it
 * before this write: `{option, status}` — the option its answer named, null
 * with none, and its recorded node status, undefined with no node entry. Read
 * before any part of the patch lands, and only when the patch records an
 * answer.
 */
function priorAnswers(doc, answering) {
  const before = new Map();
  if (answering.length === 0 || !doc.has('workflow')) return before;
  const typed = typedOf(doc);
  const summaries = isPlainObject(typed.node_summaries) ? typed.node_summaries : {};
  const nodes = isPlainObject(typed.workflow?.nodes) ? typed.workflow.nodes : {};
  for (const id of answering) {
    const answer = gateAnswer(Object.hasOwn(summaries, id) && isPlainObject(summaries[id]) ? summaries[id].decisions : null);
    const status = Object.hasOwn(nodes, id) && isPlainObject(nodes[id]) ? nodes[id].status : undefined;
    before.set(id, { option: answer?.option ?? null, status });
  }
  return before;
}

/** Does a gate's summary in a patch record an answer: an operator decision naming an option, or a flat answer? */
function recordsAnswer(entry) {
  if (!isPlainObject(entry)) return false;
  if (typeof entry.answer === 'string' && entry.answer.trim() !== '') return true;
  return Array.isArray(entry.decisions) && entry.decisions.some(item => isPlainObject(item)
    && typeof item.option === 'string' && (item.by === undefined || item.by === 'operator'));
}

/**
 * The gates whose `gates/index.yml` row this write closes: `pending` in the
 * index as it stands, while the request file already holds an answer — so the
 * sync this settled write runs turns it `answered`. Read before the sync, which
 * runs after the document is built.
 */
function closingRows(runDir) {
  let index;
  try {
    index = parseState(fs.readFileSync(path.join(runDir, 'gates', INDEX_FILE), 'utf8'));
  } catch {
    return [];
  }
  const entries = isPlainObject(index) && Array.isArray(index.entries) ? index.entries : [];
  const pending = entries.filter(row => isPlainObject(row) && row.status === 'pending' && typeof row.node === 'string').map(row => row.node);
  if (pending.length === 0) return [];
  let open;
  try {
    open = new Set(unansweredRequests(runDir));
  } catch {
    return [];
  }
  return pending.filter(id => !open.has(id));
}

/**
 * The approvals a continue records: on a write that newly records a gate's
 * answer (`judgedGates`, its `fresh` ids) — a frozen gate, or the reserved
 * `HELD_APPROVAL` checkpoint — whose answer names an option with effect
 * `continue`, one approval item per
 * held choice no approval yet matches (`outstandingHeld`), placed right after
 * the answer, its settlement items and any approval an earlier answer left
 * (`approvalOf`), so the approvals read in the order they were given. A revise or a stop
 * approves nothing, a choice already approved is never approved twice, and a
 * write re-sending an answer the run already held approves nothing: a choice
 * held after that answer was given was never shown with it. The items are history: a
 * later write of the gate's summary keeps them (`keptApprovals`) and a revise
 * reset never touches a gate's summary.
 */
function approveHeld(doc, freshIds, graphOf, changed, runDir = null) {
  if (freshIds.size === 0) return;
  // Nothing held with a choice, nothing to approve: checked before the graph
  // is resolved. A held question with no choice yet (`isOpenHeld`) is never
  // approved by a continue: a revise of its step supplies the choice.
  const approvable = typed => outstandingHeld(typed).filter(each => !isOpenHeld(each.item));
  if (approvable(typedOf(doc)).length === 0) return;
  const frozen = isPlainObject(typedOf(doc).workflow?.nodes) ? typedOf(doc).workflow.nodes : {};
  const isGate = id => id === HELD_APPROVAL || (Object.hasOwn(frozen, id) && isPlainObject(frozen[id]) && frozen[id].kind === 'gate');
  for (const id of [...Object.keys(frozen), HELD_APPROVAL].filter(each => freshIds.has(each) && isGate(each))) {
    const typed = typedOf(doc);
    const waiting = approvable(typed);
    if (waiting.length === 0) continue;
    const summaries = isPlainObject(typed.node_summaries) ? typed.node_summaries : {};
    const summary = Object.hasOwn(summaries, id) && isPlainObject(summaries[id]) ? summaries[id] : null;
    const decisions = Array.isArray(summary?.decisions) ? summary.decisions : null;
    const answer = gateAnswer(decisions);
    if (answer === null || optionEffectOf(id, answer.option, frozen, graphOf) !== 'continue') continue;
    if (id === HELD_APPROVAL && runDir !== null) assertHeldAskable(typed, runDir);
    let at = decisions.indexOf(answer) + 1;
    while (at < decisions.length && (isSettlement(decisions[at], id) || isApproval(decisions[at]))) at += 1;
    const next = [...decisions.slice(0, at), ...waiting.map(each => approvalOf(each, answer)), ...decisions.slice(at)];
    doc.set(['node_summaries', id], block(id, { ...summary, decisions: next }, 2));
    if (!changed.includes(`node_summaries.${id}`)) changed.push(`node_summaries.${id}`);
  }
}

/**
 * The driver kinds that ask a gate by suspending on a request rather than in
 * session: a cockpit, a dispatched run's included, and the legacy `dispatch`.
 */
const SUSPENDING_KINDS = new Set(['cockpit', 'dispatch']);

/**
 * A continue at `HELD_APPROVAL` approves only an answer someone could have
 * given. The checkpoint must be the run's current question (`heldApprovalCurrent`,
 * with what the run still owes and the checkpoint it may be raised before),
 * and a driver that asks by suspending must have carried it: its request,
 * `gates/held-approval.request.yml`, answered with that continue in this
 * round — its gate-index row still pending, closed by this write. Otherwise
 * the continue is refused `state-held-approval-not-askable` and the choices
 * stay held: under a driver that cannot carry the checkpoint, the run ends on
 * `run-held-unapproved`, never with a choice nobody approved.
 */
function assertHeldAskable(typed, runDir) {
  const { owed } = atClose({ doc: typed, runDir });
  const before = heldApprovalBefore({ doc: typed, runDir, owed });
  const blockers = before === null ? heldApprovalBlockers(typed, owed) : [];
  if (blockers.length) {
    throw new Refusal('state-held-approval-not-askable',
      `this write records a continue at ${HELD_APPROVAL}, which is not asked while ${blockers.join(', ')} `
      + `${blockers.length === 1 ? 'is' : 'are'} still owed, so nobody was asked to approve the held choices. Nothing was written. `
      + 'Finish what is owed, ask the checkpoint from its brief, and record the answer it is given');
  }
  const kind = isPlainObject(typed.orchestrator?.driver) ? typed.orchestrator.driver.kind : undefined;
  if (!SUSPENDING_KINDS.has(kind)) return;
  let request = null;
  try {
    request = parseState(fs.readFileSync(path.join(runDir, 'gates', `${HELD_APPROVAL}${REQUEST_SUFFIX}`), 'utf8'));
  } catch {
    request = null;
  }
  const answered = isPlainObject(request?.answer) ? request.answer.option : request?.answer;
  // Only this round's request counts: the one whose row in the gate index is
  // still pending, which the write folding its answer closes (`closingRows`).
  // A request left from an earlier round had its row closed then, before the
  // choices now held were shown to anyone.
  const current = closingRows(runDir).includes(HELD_APPROVAL);
  if (answered === 'continue' && current) return;
  const which = request === null ? 'was never written'
    : answered !== 'continue' ? 'carries no continue'
      : 'was answered in an earlier round: its row in the gate index is already closed';
  throw new Refusal('state-held-approval-not-askable',
    `this write records a continue at ${HELD_APPROVAL}, and this run's ${kind} driver asks a checkpoint through its request, `
    + `which ${which}: nobody approved the held choices. Nothing was written. `
    + 'Suspend on the checkpoint with gate-request and fold the answer it brings; where the driver cannot carry it, '
    + 'write the closing patch with task.status completed, publish the close-out graded failed, naming each held choice, and let run-complete refuse');
}

/**
 * The effect of a gate's `option`: `continue` for the reserved checkpoint's
 * own continue; for a frozen gate, the effect its definition gives the option,
 * read from the proven frozen graph — or, when that cannot be proven, a
 * continue only when the frozen block records the values it sets. Null when
 * unknown.
 */
export function optionEffectOf(id, option, frozen, graphOf) {
  if (id === HELD_APPROVAL) return option === 'continue' ? 'continue' : null;
  const options = resolvedNode(graphOf(), id)?.options;
  if (isPlainObject(options) && Object.hasOwn(options, option)) {
    const value = options[option];
    return isPlainObject(value) ? value.effect ?? null : value;
  }
  const sets = frozen[id]?.sets;
  return isPlainObject(sets) && Object.hasOwn(sets, option) ? 'continue' : null;
}

/**
 * One approval item: the held item `node` records for `question_id`, approved
 * by `answer` and credited as it is, the way a settlement item is
 * (`settlementOf`). Its triage is the held item's without `held`, and it
 * carries the held item's `attempt` when that has one.
 */
function approvalOf({ node, question_id: questionId, item: held }, answer) {
  const { held: _held, ...triage } = isPlainObject(held.triage) ? held.triage : {};
  const item = { decision: `${questionId}: ${held.decision}`, by: 'operator', node, question_id: questionId, triage };
  if (attemptNumber(held) !== null) item.attempt = held.attempt;
  if (answer.answered_by !== undefined) item.answered_by = answer.answered_by;
  if (answer.via !== undefined) item.via = answer.via;
  return { ...item, ...provenanceOf(answer) };
}

/**
 * The approval items a gate's summary already holds that a write of its
 * `decisions` leaves out: history, never removed, kept after what the write
 * sent. One counts as sent when the write carries an approval for the same
 * node, question and attempt.
 */
function keptApprovals(prior, decisions) {
  if (!Array.isArray(prior)) return [];
  const keyOf = item => approvalKey(item.node, item);
  const sent = new Set(decisions.filter(isApproval).map(keyOf));
  return prior.filter(item => isApproval(item) && !sent.has(keyOf(item)));
}

/** Does a summary's decision item claim to be a remark: a map carrying the `remark` key? */
function isRemarkItem(item) {
  return isPlainObject(item) && Object.hasOwn(item, 'remark');
}

/** A remark item's words, trimmed, or '' with none. */
function remarkWords(item) {
  return typeof item.decision === 'string' ? item.decision.trim() : '';
}

/**
 * A summary's sent decisions with each remark held and stamped. A remark is
 * the person's words at a marking gate that is still open, kept while the gate
 * is asked again: one item `{decision: <the words>, remark: true}` with no
 * `option`, so `gateAnswer` and every reader of a gate's answer pass over it.
 * The writer stamps it as a person's answer in session — `by: operator` here,
 * `at` the write's stamp when it carries none, then `answered_by`, `via` and
 * the person `actor` (`stampAnswers`). A remark the summary already holds with
 * the same words is that remark sent again: the held one stands, unjudged.
 *
 * A new remark on a node that is not a gate with a marking continue, on such a
 * gate already completed, skipped, failed or stopped, or one with no words,
 * a `remark` that is not true or an `option` beside it is refused
 * `state-remark-invalid`; so is one on a run whose definition cannot be
 * proven, which shows no marking continue.
 */
function sentRemarks(key, decisions, { recorded, graph, held, at }) {
  const heldRemarks = Array.isArray(held) ? held.filter(item => isRemarkItem(item) && item.remark === true) : [];
  return decisions.map((item, index) => {
    if (!isRemarkItem(item)) return item;
    const words = remarkWords(item);
    const kept = heldRemarks.find(each => remarkWords(each) === words && words !== '');
    if (kept !== undefined && item.remark === true && !Object.hasOwn(item, 'option')) return kept;
    const refuse = why => {
      throw new Refusal('state-remark-invalid',
        `node_summaries.${key}.decisions[${index}] is a remark, but ${why}. Nothing was written. A remark is the person's words at a direction step `
        + 'that is still open, sent as one item {"decision": <the words>, "remark": true} with no option and no status change; '
        + 'words sent with a mark go in the mark\'s remarks, and an answer is the option the person chose');
    };
    if (item.remark !== true) refuse(`its remark is ${JSON.stringify(item.remark)}, not true`);
    if (Object.hasOwn(item, 'option')) refuse('it carries an option, which would make it an answer');
    if (words === '') refuse('it carries no words');
    const entry = Object.hasOwn(recorded, key) ? recorded[key] : null;
    if (key === HELD_APPROVAL || entry?.kind !== 'gate') refuse(`${key} is not a gate`);
    if (graph === null) refuse(`the run's definition cannot be proven, so ${key} shows no continue that takes a mark`);
    if (markingContinueOf(resolvedNode(graph, key)) === null) refuse(`${key} has no continue that takes a mark`);
    if (CLOSED_STATUSES.includes(entry.status)) refuse(`${key} is ${entry.status}, no longer asked`);
    return { ...item, decision: words, remark: true, by: 'operator', ...(typeof item.at === 'string' && item.at !== '' ? {} : at === null ? {} : { at }) };
  });
}

/** The statuses of a node no longer asked: a remark is taken only before them. */
const CLOSED_STATUSES = ['completed', 'skipped', 'failed', 'stopped'];

/**
 * The remarks a gate's summary already holds that a write of its `decisions`
 * leaves out: the person's words at the open gate, kept before what the write
 * sent, across later answers and attempts, as earlier revises are.
 */
function keptRemarks(prior, decisions) {
  if (!Array.isArray(prior)) return [];
  const sent = new Set(decisions.filter(isRemarkItem).map(remarkWords));
  return prior.filter(item => isRemarkItem(item) && !sent.has(remarkWords(item)));
}

/**
 * `item`, a person's answer a step sends in their own words, with the `detail`
 * sent beside it joined to them (`withDetail`). The held answer's words alone
 * are that answer sent again, so the detail it holds is kept. Any other item is
 * left as it is; an answer to a checkpoint's open choice is joined as it is
 * taken (`sentPicks`).
 */
function joinedDetail(item, prior) {
  if (!isPlainObject(item) || Object.hasOwn(item, 'option') || isSentPick(item) || typeof item.answer !== 'string' || decisionOf(item)?.by !== 'operator') return item;
  if (typeof item.detail === 'string') {
    const { detail, ...rest } = item;
    const answer = withDetail(item.answer, detail);
    return { ...rest, answer, ...(rest.decision === item.answer ? { decision: answer } : {}) };
  }
  if (!Array.isArray(prior) || (item.question_id ?? '') === '') return item;
  const held = prior.find(other => isPlainObject(other) && other.question_id === item.question_id && decisionOf(other)?.by === 'operator'
    && !isEarlierAnswer(other, prior) && creditOf(other.answer).detail !== null && choiceKey(creditOf(other.answer).words) === choiceKey(item.answer));
  return held === undefined ? item : { ...item, answer: held.answer, ...(item.decision === item.answer ? { decision: held.answer } : {}) };
}

/** Whether a sent decision item claims to be about an open choice: it goes by a choice's name, or is shaped as an answer to one. */
function isSentChoice(item) {
  return isChoiceItem(item) || isSentPick(item);
}

/** Whether a sent item is shaped as an answer to a choice, wherever it is sent. */
function isSentPick(item) {
  return isPlainObject(item) && typeof item.choice === 'string' && !Object.hasOwn(item, 'option') && ['way', 'words', 'redo'].some(key => Object.hasOwn(item, key));
}

/** The picks and left-open items a held `decisions` list carries. */
function heldChoiceItems(decisions) {
  return (Array.isArray(decisions) ? decisions : []).filter(item => isPick(item) || isLeftOpen(item));
}

/**
 * The picks and left-open items a checkpoint already holds that `given`, the
 * ones this write sends, leaves out: kept through every later write and every
 * revise, as approvals are. A new pick takes the held one's place.
 */
function keptChoiceItems(prior, given) {
  return heldChoiceItems(prior).filter(item => !given.some(sent => sent.choice === item.choice && isLeftOpen(sent) === isLeftOpen(item)));
}

/** Whether a decision is an answer a sub-run handed over (`takeSubrunAnswers`). */
function isHandedOver(item) {
  return isPlainObject(item) && isPlainObject(item.answered_in);
}

/** Whether the node entry `node` runs a sub-run of this run: a `workflow:` step that does not hand its work to another repository. */
function runsSubrun(node) {
  return isPlainObject(node) && node.kind === 'workflow' && !dirOf(node);
}

/**
 * The `decisions` a patch sends for the step `key` without what only the
 * hand-over of a sub-run records: its `answered_in`, and on the step that runs
 * the sub-run, which asks nobody itself, any answer to a choice this run holds
 * or was told of. One the step already holds stays as `held`, in silence: what a
 * write leaves out of a person's answers is kept (`earlierAnswers`).
 */
function withoutHandOver(decisions, key, { held, risks, typedNow, runDir, notes }) {
  const own = Array.isArray(held) ? held : [];
  const step = typedNow().workflow?.nodes?.[key];
  let known = null;
  const choiceOf = item => {
    const read = decisionOf(item);
    if (read?.by !== 'operator' || isChangeRecord(item) || isSentPick(item)) return undefined;
    known ??= new Map([
      ...[...openInParent(typedNow(), runDir), ...runChoices(typedNow())].flatMap(each => [...each.names, each.choice].map(name => [name, each.question])),
      ...(Array.isArray(risks) ? risks : []).filter(risk => riskOf(risk)?.ways).flatMap(risk => choiceNamesOf(risk).map(name => [name, riskOf(risk).risk])),
    ]);
    const words = oneLine(read.question);
    return [read.question_id, read.choice, words === '' ? undefined : choiceName(words)].map(name => known.get(name)).find(Boolean);
  };
  return decisions.flatMap((item, index) => {
    const at = `node_summaries.${key}.decisions[${index}]`;
    if (own.some(each => sameValue(each, item))) return isHandedOver(item) ? [] : [item];
    // A handed-over answer a person took back is asked again here, in this run.
    const question = runDir !== null && runsSubrun(step) && openChoice(typedNow())?.node !== key ? choiceOf(item) : undefined;
    if (question !== undefined) {
      notes.push(`dropped ${at}: ${key} runs a sub-run and asks nobody itself, so only the sub-run's hand-over records an answer to "${question}" there`);
      return [];
    }
    if (!isPlainObject(item) || !Object.hasOwn(item, 'answered_in')) return [item];
    notes.push(`dropped the answered_in of ${at}: only a sub-run's hand-over records it`);
    const { answered_in: _answeredIn, ...rest } = item;
    return [rest];
  });
}

/**
 * The answers a person gave in a sub-run to choices open here, recorded on the
 * step that ran it, on the write that adopts it: the one that completes the
 * step, whoever sends it, when the child completed and names this step as its
 * parent. A step already completed is never read again. A choice the child asked
 * whose answer does not settle it (`answersOf`) stays as it was, is counted in the step's `unmatched_answers` and gets one note. Whether it wrote.
 */
function takeSubrunAnswers(doc, sent, before, runDir, changed, notes) {
  let wrote = false;
  for (const id of Object.keys(sent)) {
    const typed = typedOf(doc);
    const node = typed.workflow?.nodes?.[id];
    if (!runsSubrun(node) || node.status !== 'completed' || before[id] === 'completed') continue;
    const child = childRun(node.values?.task_path, runDir);
    if (child === null || child.state.task?.status !== 'completed' || !startedBy(child.state, runDir, id)) continue;
    let handed;
    try {
      handed = handedAnswers(typed, runDir, { state: child.state, run: path.basename(child.dir) });
    } catch {
      continue;
    }
    const { answers, unmatched } = handed;
    if (answers.length + unmatched.length === 0) continue;
    const summary = isPlainObject(typed.node_summaries?.[id]) ? typed.node_summaries[id] : { status: 'completed' };
    doc.set(['node_summaries', id], block(id, {
      ...summary,
      ...(answers.length ? { decisions: [...(Array.isArray(summary.decisions) ? summary.decisions : []), ...answers] } : {}),
      ...(unmatched.length ? { unmatched_answers: unmatched.map(({ choice, question_id: name }) => ({ choice, ...(name === undefined ? {} : { question_id: name }) })) } : {}),
    }, 2));
    if (!changed.includes(`node_summaries.${id}`)) changed.push(`node_summaries.${id}`);
    wrote = true;
    for (const { choice, question, asked, same, offered, answer } of unmatched) {
      const why = !same ? `the sub-run asked "${asked}" for ${choice}, answered "${answer}", which is not word for word the question "${question}"`
        : !offered ? `the sub-run asked "${question}" as a choice of its own, with other ways or other words on what they bring, answered "${answer}"`
          : `the sub-run asked "${question}" and the answer "${answer}" is not exactly one of the ways this run offers`;
      notes.push(`${why}, so it does not settle ${choice}, which stays as it was in this run`);
    }
  }
  return wrote;
}

/** What of who answered a sent pick may carry beside the way. */
const PICK_STAMP = ['answered_by', 'via', 'at', ...PROVENANCE_KEYS];

/**
 * A checkpoint's sent decisions with each answer to an open choice checked and
 * shaped as it is recorded: `{decision, by: operator, choice, question, way?,
 * answer, node, redo?}` and who gave it, when and how. It carries no `option`,
 * so every reader of the checkpoint's answer passes over it.
 *
 * A patch sends `{choice, way: <way id>}`, or `words`, the person's own, in
 * place of `way`, with `detail` beside them for one they leave out, which the
 * document adds (`withDetail`). Either may carry `redo: {option, because}`, what the answer
 * contradicts; sent alone it adds to the pick already held and needs no new
 * answer from a person. A held pick sent again is that pick, at any time. A new
 * one is taken only while the checkpoint is open, for a choice it closes that
 * nobody answered, or that was answered at this same checkpoint; anything else
 * is refused `state-choice-unknown`. Under a driver that suspends, a new pick
 * arrives only in the checkpoint's own answer (`carried`, the items a block of
 * one brought, stamped as the driver's and never with this clock). The writer
 * alone records a choice as left open, so a patch's own is dropped with a note.
 *
 * Each new pick is added to `picks`, which a host's report of who answered is
 * held to (`assertPersonAnswered`). `asked` says such a report shows a person
 * answered the last question; an answer that may not have been asked for is
 * named in a note (`noteUnasked`).
 */
function sentPicks(key, decisions, { typed, gate, graph, held, at, runDir, notes, picks, asked = false, carried = null }) {
  const kept = heldChoiceItems(held);
  const byId = new Map((graph?.nodes ?? []).map(node => [node.id, node]));
  const closing = gate ? choicesAt(typed, key, byId) : [];
  const route = answerVia(typed);
  const taken = new Map();
  const out = [];
  // The answers this write records for choices nobody answered here before.
  const own = [];
  decisions.forEach((item, index) => {
    if (!isSentChoice(item)) {
      out.push(item);
      return;
    }
    const name = item.choice.trim();
    const where = `node_summaries.${key}.decisions[${index}]`;
    const heldItem = wanted => kept.find(each => each.choice === name && wanted(each));
    if (Object.hasOwn(item, 'left_open')) {
      const left = heldItem(isLeftOpen);
      if (left) out.push(left);
      else notes?.push(`dropped ${where}: the writer records a choice as left open, when a checkpoint is gone past without its answer`);
      return;
    }
    const pick = taken.get(name) ?? heldItem(isPick);
    const refuse = why => {
      throw choiceUnknown(key, name, why, closing);
    };
    const way = oneLine(item.way);
    const words = way === '' ? withDetail(item.words, item.detail) : oneLine(item.words);
    if (way !== '' && Object.hasOwn(item, 'detail')) notes?.push(`dropped the detail of ${where}: a listed way is complete as it stands`);
    const choice = closing.find(each => each.choice === name)
      ?? (gate && pick ? answeredHere(typed, key, name, byId) : undefined);
    const offered = choice?.ways.find(each => each.id === way);
    const repeated = pick !== undefined && (way !== ''
      ? words === '' && pick.way === way && oneLine(item.answer ?? offered?.way ?? pick.answer) === pick.answer
      : !Object.hasOwn(pick, 'way') && [pick.answer, creditOf(pick.answer).words].includes(words || oneLine(item.answer)));
    const adds = isPlainObject(item.redo) && way === '' && words === '' && oneLine(item.answer) === '';
    const redo = Object.hasOwn(item, 'redo') && !(pick && sameValue(item.redo, pick.redo)) ? item.redo : undefined;
    if (repeated && redo === undefined) {
      taken.set(name, pick);
      return;
    }
    // Everything past here changes the record, so the checkpoint must still be asked.
    if (!gate) refuse(`${key} is not a checkpoint`);
    if (!asksStill(typed, key)) refuse(`${key} is no longer asked`);
    if (adds && pick === undefined) refuse('it says what the answer contradicts, and no answer to that choice is recorded there');
    if (repeated || adds) {
      taken.set(name, withRedo(pick, redo, { typed, key, where, notes }));
      return;
    }
    if (choice === undefined) refuse(`${key} asks no such choice`);
    if ((item.by !== undefined && item.by !== 'operator') || answeredByHost(item)) refuse('it is credited to the run, and only a person settles a choice');
    if (way !== '' && words !== '') refuse('it names a way and carries the person\'s own words');
    if (way === '' && words === '') refuse('it names no way and carries no words');
    if (way !== '' && offered === undefined) refuse(`the choice has no way ${JSON.stringify(way)}`);
    const brought = carried?.has(item) === true;
    if (SUSPENDING_KINDS.has(typed.orchestrator?.driver?.kind) && !brought) {
      refuse(`this run's ${typed.orchestrator.driver.kind} driver asks it, so the answer comes in the answer to the checkpoint's request`);
    }
    const recorded = pickOf(choice, { ...(offered ? { way: offered.id } : {}), answer: offered?.way ?? words }, {
      ...(at === null || brought ? {} : { at }), ...Object.fromEntries(PICK_STAMP.filter(field => Object.hasOwn(item, field)).map(field => [field, item[field]])),
    });
    const [stamped] = stampAnswers([brought ? recorded : withRoute(recorded, { via: route, given: each => givenInDriver(runDir, key, each) })], runDir, route);
    const whole = withRedo(stamped, redo, { typed, key, where, notes });
    taken.set(name, whole);
    if (!brought) {
      picks?.push({ gate: key, item: whole });
      if (pick === undefined) own.push(whole);
    }
  });
  noteUnasked(own, { next: closing[0]?.choice, answered: kept.some(isPick), asked, soon: () => tooSoonToAsk(kept, { gate: key, runDir }) }, notes);
  return [...taken.values(), ...out];
}

/**
 * In milliseconds, the longest time from a checkpoint's print to a recorded
 * answer in which nobody can have been asked: a session that asks has to write
 * the question, wait for the answer and record it.
 */
const UNASKED_WITHIN = 4500;

/**
 * Whether an answer recorded at `gate` now comes too soon after its question
 * could first be asked for anyone to have been asked it: that moment is the
 * later of the checkpoint's last print and the last answer `held` there. Never
 * true when neither says when it was.
 */
function tooSoonToAsk(held, { gate, runDir }) {
  const print = runDir === null ? null : briefPrinted({ runDir, node: gate });
  const times = [print, ...held.map(item => item.at)].map(at => Date.parse(at ?? '')).filter(Number.isFinite);
  return times.length > 0 && Math.abs(Date.now() - Math.max(...times)) < UNASKED_WITHIN;
}

/**
 * One note for each of `own`, the answers this write newly records for choices
 * nobody answered here before, whose question may not have been asked, so that
 * the session tells the person. A checkpoint asks one choice at a time, `next`
 * the first still open, so:
 *
 * - an answer to a choice that is not `next` was not asked for: its question
 *   was never printed;
 * - an answer to `next` was, when none is held here yet (`answered` false) or
 *   the host's note shows a person answered the last question (`asked`);
 * - other words for `next` say nothing: its question was printed, and only a
 *   host that leaves such a note tells whether the session asked it;
 * - a listed way for `next` is taken as picked, unless it was recorded `soon`
 *   (`tooSoonToAsk`).
 *
 * A listed way in a write of its own is never held to have gone unasked where
 * the host's note shows a person answered: that note named it. Nothing is
 * refused.
 */
function noteUnasked(own, { next, answered, asked, soon }, notes) {
  for (const item of own) {
    const typed = !Object.hasOwn(item, 'way');
    const unasked = item.choice !== next && (typed || own.length > 1 || !asked);
    const unseen = item.choice === next && answered && !asked && (typed || soon());
    if (!unasked && !unseen) continue;
    const question = questionShown(item.question);
    const tell = `"Your answer also settled this: ${question} I took it as: ${item.answer.replace(/\.$/, '')}." Add any detail it leaves open, such as an hour or an amount`;
    notes?.push(unasked
      ? `"${question}" was not asked, and "${item.answer}" is now its answer. Before anything else, tell the person: ${tell}`
      : `did you ask "${question}"? If you did, ignore this. If not, "${item.answer}" is now its answer and the person does not know. Before anything else, tell them: ${tell}`);
  }
}

/** One answer to `choice` as a checkpoint records it: `given` is `{way?, answer}`, `stamp` who gave it, when and how. */
function pickOf(choice, { way, answer }, stamp) {
  return {
    decision: `${questionShown(choice.question)} ${answer}`, by: 'operator', choice: choice.choice, question: choice.question,
    ...(way === undefined ? {} : { way }), answer, node: choice.node, ...stamp,
  };
}

/** The choice `name`, answered at the checkpoint `gate` and held by a step it closes, or undefined. */
function answeredHere(typed, gate, name, byId) {
  const without = structuredClone(typed);
  const summary = without.node_summaries[gate];
  summary.decisions = summary.decisions.filter(item => !(isPick(item) && item.choice === name));
  return choicesAt(without, gate, byId).find(each => each.choice === name);
}

/** Whether the checkpoint `gate` is still to be answered: a frozen one not ended, the closing one while choices are held. */
function asksStill(typed, gate) {
  if (gate === HELD_APPROVAL) return outstandingHeld(typed).length > 0;
  return !CLOSED_STATUSES.includes(typed.workflow?.nodes?.[gate]?.status);
}

/**
 * `pick` with what its answer contradicts: `redo: {option, because}`, `option`
 * the revise of this checkpoint that does that work again. An option that is no
 * revise it offers is dropped with a note, the reason kept; one with no reason
 * says nothing and is dropped whole.
 */
function withRedo(pick, redo, { typed, key, where, notes }) {
  if (redo === undefined) return pick;
  const because = isPlainObject(redo) ? oneLine(redo.because) : '';
  if (because === '') {
    notes?.push(`dropped the redo of ${where}: it says what the answer contradicts as {"option": <a revise of ${key}>, "because": <one line>}`);
    return pick;
  }
  const option = oneLine(redo.option);
  if (option === '' || rerunBy(typed, key, option) !== null) return { ...pick, redo: { ...(option === '' ? {} : { option }), because } };
  notes?.push(`dropped the option ${JSON.stringify(option)} from the redo of ${where}: ${key} offers no revise of that name; the reason stays`);
  return { ...pick, redo: { because } };
}

/** The step the checkpoint `gate`'s revise `option` runs again, or null when it offers no such revise. */
function rerunBy(typed, gate, option) {
  const held = gate === HELD_APPROVAL ? heldApprovalOptions(typed).revises : gateHeldRevises(typed, gate);
  const own = typed.workflow?.nodes?.[gate]?.reruns;
  if (isPlainObject(own) && Object.hasOwn(own, option)) return String(own[option]);
  return held.find(each => each.id === option)?.reruns ?? null;
}

/** The refusal of an answer to an open choice that `gate` cannot take, naming the choices it asks; its `reason` is why alone. */
function choiceUnknown(gate, name, why, open) {
  const asked = open.map(each => `${each.choice} ("${questionShown(each.question)}": ${each.ways.map(({ id, way }) => `${id} "${way}"`).join(', ')})`);
  const there = asked.length ? `Open there: ${asked.join('; ')}` : 'No choice is open there';
  return Object.assign(new Refusal('state-choice-unknown',
    `this write answers the choice ${JSON.stringify(name)} at ${gate}, but ${why}. Nothing was written. `
    + `${there}. An answer is one item sent while the checkpoint is open, with no status: `
    + '{"choice": <its name>, "way": <the id of the way chosen>}, or "words" with the person\'s own in place of "way", a detail they leave out beside them in "detail"'),
  { reason: `it answers the choice ${JSON.stringify(name)}, but ${why}. ${there}` });
}

/**
 * The choices a continue goes past: on a write that newly records one at a
 * checkpoint (`fresh`), the closing one included, one item
 * `{decision: "Left open: <question>", choice, question, left_open: true,
 * node}` per unanswered choice of the steps it closes, credited and timed as
 * the answer is, right after it and what that answer already left. A revise or
 * a stop leaves none. Each is kept as a pick is (`keptChoiceItems`).
 *
 * A definition edited since the freeze proves nothing, but the checkpoint was
 * asked from it (`reread`), and its question said the choices would be left
 * open: what the answer does and which steps it closes are read from it too.
 */
function leaveChoicesOpen(doc, freshIds, graphOf, changed, runDir = null) {
  if (freshIds.size === 0) return;
  const asked = () => graphOf() ?? (runDir === null ? null : reread(typedOf(doc), typedOf(doc).workflow, runDir).graph);
  const frozen = isPlainObject(typedOf(doc).workflow?.nodes) ? typedOf(doc).workflow.nodes : {};
  const isGate = id => id === HELD_APPROVAL || (Object.hasOwn(frozen, id) && isPlainObject(frozen[id]) && frozen[id].kind === 'gate');
  for (const id of [...frozenIds(frozen), HELD_APPROVAL].filter(each => freshIds.has(each) && isGate(each))) {
    const typed = typedOf(doc);
    const summary = isPlainObject(typed.node_summaries?.[id]) ? typed.node_summaries[id] : null;
    const decisions = Array.isArray(summary?.decisions) ? summary.decisions : null;
    const answer = currentAnswer(decisions);
    if (answer === null || runChoices(typed).every(each => each.state !== 'unanswered')) continue;
    const graph = asked();
    if (optionEffectOf(id, answer.option, frozen, () => graph) !== 'continue') continue;
    const open = choicesAt(typed, id, new Map((graph?.nodes ?? []).map(node => [node.id, node])));
    if (open.length === 0) continue;
    let at = decisions.indexOf(answer) + 1;
    while (at < decisions.length && (isSettlement(decisions[at], id) || isApproval(decisions[at]) || isLeftOpen(decisions[at]))) at += 1;
    const stamp = Object.fromEntries(['answered_by', 'via', 'at'].filter(field => answer[field] !== undefined).map(field => [field, answer[field]]));
    const items = open.map(each => ({
      decision: `Left open: ${questionShown(each.question)}`, by: 'operator', choice: each.choice, question: each.question, left_open: true, node: each.node,
      ...stamp, ...provenanceOf(answer),
    }));
    doc.set(['node_summaries', id], block(id, { ...summary, decisions: [...decisions.slice(0, at), ...items, ...decisions.slice(at)] }, 2));
    if (!changed.includes(`node_summaries.${id}`)) changed.push(`node_summaries.${id}`);
  }
}

/**
 * The reset of a revise takes the `redo` off each pick whose contradiction it
 * answers: the step the redo's own revise runs again is among the ones reset
 * (`regress`), or, for a redo that names no revise, the checkpoint it stands on
 * is. The pick stays.
 */
function clearRedo(doc, regress, changed) {
  const typed = typedOf(doc);
  for (const [id, summary] of Object.entries(isPlainObject(typed.node_summaries) ? typed.node_summaries : {})) {
    if (!isPlainObject(summary) || !heldChoiceItems(summary.decisions).some(item => isPlainObject(item.redo))) continue;
    const redone = ({ option }) => {
      if (option === undefined) return regress.has(id);
      const step = rerunBy(typed, id, option) ?? (String(option).startsWith(REVISE_PREFIX) ? option.slice(REVISE_PREFIX.length) : null);
      return regress.has(step);
    };
    const decisions = summary.decisions.map(item => {
      if (!isPick(item) || !isPlainObject(item.redo) || !redone(item.redo)) return item;
      const { redo: _redo, ...rest } = item;
      return rest;
    });
    if (sameValue(decisions, summary.decisions)) continue;
    doc.set(['node_summaries', id], block(id, { ...summary, decisions }, 2));
    if (!changed.includes(`node_summaries.${id}`)) changed.push(`node_summaries.${id}`);
  }
}

/**
 * What each step that closes the checkpoint `gate` recommends there,
 * `[{id, option, reason}]`: going on, a change, or nothing (`option` null),
 * with `reason` null when it carries none.
 */
function stepRecommendations(typed, gate, byId) {
  const summaries = isPlainObject(typed.node_summaries) ? typed.node_summaries : {};
  const options = byId.get(gate)?.options;
  return closedSteps(typed, gate, byId).flatMap(id => {
    const named = isPlainObject(summaries[id]) ? summaries[id].recommends : null;
    if (!isPlainObject(named) || (named.option !== null && !(isPlainObject(options) && Object.hasOwn(options, named.option)))) return [];
    return [{ id, option: named.option, reason: oneLine(named.reason) || null }];
  });
}

/**
 * The reason of each recommendation made before a person answered an open
 * choice at its checkpoint, dropped as this write records that answer: it was
 * written with the choice open and may say so. What it recommends stays, going
 * on, a change or nothing at all, and the brief
 * gives a reason of its own until the step sends one judged with the answer
 * (`recommendLines`). One this very write sends is kept.
 */
function dropAnsweredReasons(doc, answeredBefore, patch, graphOf, changed) {
  if (!doc.text().includes('choice-')) return;
  const typed = typedOf(doc);
  const nodes = isPlainObject(typed.workflow?.nodes) ? typed.workflow.nodes : {};
  const gates = [...new Set(freshAnswers(typed, answeredBefore).map(each => each.at))].filter(id => nodes[id]?.kind === 'gate' && !CLOSED_STATUSES.includes(nodes[id].status));
  if (!gates.length) return;
  const byId = new Map((graphOf()?.nodes ?? []).map(node => [node.id, node]));
  for (const { id, reason } of gates.flatMap(gate => stepRecommendations(typed, gate, byId))) {
    if (reason === null || isPlainObject(patch.node_summaries?.[id]?.recommends)) continue;
    const { reason: _reason, ...recommends } = typed.node_summaries[id].recommends;
    doc.set(['node_summaries', id], block(id, { ...typed.node_summaries[id], recommends }, 2));
    if (!changed.includes(`node_summaries.${id}`)) changed.push(`node_summaries.${id}`);
  }
}

/** The line for each recommendation that lost its reason to an answer (`dropAnsweredReasons`), asking for one judged with it. */
function recommendLines(typed, gate, byId) {
  return stepRecommendations(typed, gate, byId).filter(each => each.reason === null)
    .map(({ id, option }) => `recommend: ${id} recommended ${option === null ? 'nothing' : `"${option}"`} before these answers, so its reason is no longer shown. `
      + `Judge it again from the answers and send node_summaries.${id}.recommends {"option": …, "reason": …}`);
}

/**
 * Every risk that holds a choice in the state the run's record gives it
 * (`settlements`), on every write, after its answers are recorded: answered, or
 * left open. One nobody settled stays open whatever the step calls it, with a
 * note: only a person's answer settles a choice. A run that holds none is left
 * byte for byte as it was.
 */
function reconcileChoices(doc, changed, notes) {
  const typed = typedOf(doc);
  const summaries = isPlainObject(typed.node_summaries) ? typed.node_summaries : {};
  let settle = null;
  for (const [id, summary] of Object.entries(summaries)) {
    if (!isPlainObject(summary) || choicesIn(summary.risks).length === 0) continue;
    // The run's own reading of each choice, so a step's answer in other words settles every copy.
    settle ??= new Map(runChoices(typed).filter(each => each.state !== 'unanswered').flatMap(each => [...each.names, each.choice].map(name => [name, each])));
    const handedOver = typed.workflow?.nodes?.[id]?.kind === 'workflow';
    const risks = summary.risks.map((item, index) => {
      const read = riskOf(item);
      if (!read?.ways) return item;
      const stored = storedChoice(item, read, read.tag);
      const settlement = settle.get(read.choice) ?? settle.get(choiceName(read.risk)) ?? null;
      if (settlement !== null) return settledChoice(stored, settlement);
      const { answer, left_open: leftOpen, ...open } = stored;
      if (read.tag !== 'resolved' && answer === undefined && (leftOpen === undefined || handedOver)) return item;
      notes.push(`kept the choice "${read.risk}" at node_summaries.${id}.risks[${index}] open: only a person's recorded answer settles it`);
      return { ...open, ...(read.tag === 'resolved' ? { tag: 'open' } : {}), ...(handedOver && leftOpen === true ? { left_open: true } : {}) };
    });
    if (sameValue(risks, summary.risks)) continue;
    doc.set(['node_summaries', id], block(id, { ...summary, risks }, 2));
    if (!changed.includes(`node_summaries.${id}`)) changed.push(`node_summaries.${id}`);
  }
}

/** One settlement item: a classified value the answer's option sets, credited as the answer is. */
function settlementOf(gate, { key, value, triage }, answer) {
  const item = { decision: `${key}: ${scalarText(value)}`, by: 'operator', ref: key, node: gate, triage };
  if (answer.answered_by !== undefined) item.answered_by = answer.answered_by;
  if (answer.via !== undefined) item.via = answer.via;
  return { ...item, ...provenanceOf(answer) };
}

/** Is `item` a settlement item the writer recorded for `gate`? */
function isSettlement(item, gate) {
  return isPlainObject(item) && typeof item.option !== 'string' && item.by === 'operator' && item.node === gate
    && typeof item.ref === 'string' && item.triage !== undefined && item.triage !== null;
}

/** A set value as a settlement item's text names it. */
function scalarText(value) {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/**
 * Which child run's gate answer skipped a gate, recorded by the writer as the
 * gate's `answered_in: {run, node, option}` — the child's run id, its gate and
 * the option chosen there — so a reader can say where the question was settled
 * instead of only that it was skipped. Judged once, on the write that moves a
 * gate to `skipped`, for a gate whose guard reads false.
 *
 * Written only when the link is certain. Every operand of the guard must read
 * a value a completed `workflow:` node adopted from its child, the value must
 * be what makes that operand false, the child's definition must expose it from
 * a gate's `sets`, and that gate must be completed with an answer that set the
 * same value. Every operand must lead to one and the same answer: an input, a
 * value a child's step recorded, two answers, a child that cannot be read or no
 * longer proves against its definition — each leaves the field absent, and
 * none refuses the write. The rule holds whatever `&&` or `||` joins the
 * operands: every operand reading false makes a guard of either shape false.
 * Returns whether it wrote.
 */
function stampAnsweredIn(doc, typed, before, graphOf, runDir, changed) {
  const nodes = isPlainObject(typed.workflow) && isPlainObject(typed.workflow.nodes) ? typed.workflow.nodes : {};
  const raw = recordedNodes(doc);
  let wrote = false;
  for (const [id, entry] of Object.entries(nodes)) {
    if (!isPlainObject(entry) || entry.kind !== 'gate' || entry.status !== 'skipped') continue;
    if (Object.hasOwn(before, id) && before[id] === 'skipped') continue;
    if (!Object.hasOwn(raw, id) || entry.answered_in !== undefined) continue;
    const graph = graphOf();
    const when = resolvedNode(graph, id)?.when;
    if (typeof when !== 'string') continue;
    const links = guardOperands(when).map(operand => answerBehind(operand, nodes, graph, runDir));
    const [first] = links;
    if (!first || !links.every(link => link && sameValue(link, first))) continue;
    doc.setNode(id, nodeLine(id, { ...raw[id], answered_in: first }));
    if (!changed.includes(`workflow.nodes.${id}`)) changed.push(`workflow.nodes.${id}`);
    wrote = true;
  }
  return wrote;
}

/**
 * The child gate answer one guard operand read, as `{run, node, option}`, or
 * null when the operand reads anything else or the trace breaks anywhere.
 */
function answerBehind(operand, nodes, graph, runDir) {
  const match = /^(!?)\$\{([a-z][a-z0-9-]*)\.values\.([a-z_]+)\}$/.exec(operand);
  if (!match) return null;
  const [, negated, owner, key] = match;
  const subrun = resolvedNode(graph, owner);
  if (typeof subrun?.uses !== 'string' || !subrun.uses.startsWith(WORKFLOW_SCHEME)) return null;
  if (typeof subrun.dir === 'string' && subrun.dir !== '') return null;
  const recorded = Object.hasOwn(nodes, owner) && isPlainObject(nodes[owner]) ? nodes[owner] : {};
  const values = isPlainObject(recorded.values) ? recorded.values : {};
  const adopted = boolOf(Object.hasOwn(values, key) ? values[key] : undefined);
  // The operand reads false only on the value it negates; any other is not the reason the gate was skipped.
  if (recorded.status !== 'completed' || adopted === null || adopted !== (negated === '!')) return null;
  if (typeof values.run_id !== 'string' || values.run_id === '') return null;
  const child = childRun(values.task_path, runDir);
  if (child === null) return null;
  const proof = provenGraph(child.state.workflow, child.dir);
  const exposed = isPlainObject(proof.outputs?.values) ? proof.outputs.values[key] : undefined;
  const parts = typeof exposed === 'string' ? exposed.split('.') : [];
  if (!proof.graph || parts.length !== 3 || parts[1] !== 'values') return null;
  const [gate, , gateKey] = parts;
  if (resolvedNode(proof.graph, gate)?.type !== 'gate') return null;
  const childNodes = isPlainObject(child.state.workflow.nodes) ? child.state.workflow.nodes : {};
  const answered = Object.hasOwn(childNodes, gate) && isPlainObject(childNodes[gate]) ? childNodes[gate] : {};
  const set = isPlainObject(answered.values) && Object.hasOwn(answered.values, gateKey) ? boolOf(answered.values[gateKey]) : null;
  const option = latestOption(child.state, gate);
  if (answered.status !== 'completed' || option === null || set !== adopted) return null;
  return { run: values.run_id, node: gate, option };
}

/** A child run's directory and parsed state, by the `task_path` its parent recorded; null when it cannot be read. */
export function childRun(taskPath, runDir) {
  if (typeof taskPath !== 'string' || taskPath === '' || path.isAbsolute(taskPath)) return null;
  const root = projectRootOf(runDir);
  const dir = path.resolve(root, taskPath);
  if (!dir.startsWith(`${root}${path.sep}`)) return null;
  try {
    const state = parseState(fs.readFileSync(path.join(dir, 'orchestrator-state.yml'), 'utf8'));
    return isPlainObject(state.workflow) ? { dir, state } : null;
  } catch {
    return null;
  }
}

/** A recorded bool, written as one or read back as its text; null for anything else. */
function boolOf(value) {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return null;
}

/** The values a gate holds as recorded, or undefined when its status and answer settle none. */
function gateValues(entry, option) {
  if (entry.status === 'skipped') {
    const keys = Object.values(entry.sets).flatMap(each => (isPlainObject(each) ? Object.keys(each) : []));
    return Object.fromEntries([...new Set(keys)].map(key => [key, false]));
  }
  if (entry.status !== 'completed' || option === null || !Object.hasOwn(entry.sets, option)) return undefined;
  const set = entry.sets[option];
  return isPlainObject(set) ? { ...set } : undefined;
}

/**
 * The option a gate's answer names, or null: the answer of the attempt the
 * gate is on (`currentAnswer`), so a revise that sent the run back never
 * stands in for the answer of the ask that followed it.
 */
function latestOption(typed, id) {
  return currentAnswer(heldDecisions(typed, id))?.option ?? null;
}

/** A node's recorded decisions, or null when its summary holds none. */
function heldDecisions(typed, id) {
  const summaries = isPlainObject(typed.node_summaries) ? typed.node_summaries : {};
  return Object.hasOwn(summaries, id) && isPlainObject(summaries[id]) ? summaries[id].decisions : null;
}

/** A node status in the summary vocabulary, or undefined when it has none. */
function mirrorOf(nodeStatus) {
  const statusKey = nodeStatus === undefined || nodeStatus === null ? '' : String(nodeStatus);
  return Object.hasOwn(STATUS_MIRROR, statusKey) ? STATUS_MIRROR[statusKey] : undefined;
}

/** The whole document as it stands, through the shared reader. */
function typedOf(doc) {
  try {
    return parseState(doc.text());
  } catch (err) {
    throw new Refusal('state-unreadable', `the existing state file cannot be read back: ${err.message}`);
  }
}

/** The node entries as they stand in the document, through the shared reader. */
function recordedNodes(doc) {
  try {
    return scanState(doc.text()).nodes ?? {};
  } catch (err) {
    throw new Refusal('state-unreadable', `the existing state file cannot be read back: ${err.message}`);
  }
}

// ---------------------------------------------------------------------------
// serialization
// ---------------------------------------------------------------------------

/**
 * A field name in a node entry, emitted raw between the braces.
 *
 * `canonical.flow` guards the keys of a nested map inside a value; this guards
 * the entry's own field names, which the node serializer emits itself and which
 * therefore never pass through the emitter's key check. Same rule, same code:
 * `value-not-flow-safe` is what the entry serializer already tells apart from a
 * fault in the file.
 */
function assertFlowKey(key, where) {
  if (!BLOCK_KEY.test(key)) {
    throw new Refusal('value-not-flow-safe',
      `${where}.${JSON.stringify(String(key))} is not a usable flow-map key`);
  }
}

/**
 * A block-position value: `node_summaries` and the free-form
 * context keys. Prose is welcome here, so a string that would confuse a reader
 * is quoted and escaped onto one line rather than refused — the double-quoted
 * form YAML and JSON share means no block scalar is ever emitted, which is also
 * what keeps the file re-indentable later. The spelling is the emitter's one
 * quoting function (`canonical.quotedText`), which writes an inner quote as
 * `\u0022`; a file an earlier build wrote holds it as `\"`, and every reader of
 * these positions skips a backslash and the character after it while it looks
 * for the closing quote, so both read back as written.
 */
function block(key, value, indent) {
  assertBlockKey(key);
  const pad = ' '.repeat(indent);
  if (value === undefined || value === null || typeof value !== 'object') {
    return [`${pad}${key}: ${blockScalar(value)}`];
  }
  if (Array.isArray(value)) {
    if (!value.length) return [`${pad}${key}: []`];
    const lines = [`${pad}${key}:`];
    for (const item of value) lines.push(...blockItem(item, indent + 2));
    return lines;
  }
  const entries = Object.entries(value);
  if (!entries.length) return [`${pad}${key}: {}`];
  const lines = [`${pad}${key}:`];
  for (const [name, item] of entries) lines.push(...block(name, item, indent + 2));
  return lines;
}

function blockItem(item, indent) {
  const pad = ' '.repeat(indent);
  if (item === undefined || item === null || typeof item !== 'object') return [`${pad}- ${blockScalar(item)}`];
  if (Array.isArray(item)) {
    if (!item.length) return [`${pad}- []`];
    const lines = [`${pad}-`];
    for (const nested of item) lines.push(...blockItem(nested, indent + 2));
    return lines;
  }
  const entries = Object.entries(item);
  if (!entries.length) return [`${pad}- {}`];
  const lines = [];
  // Guarded here as well as in `block`, so the recursion has no level at which
  // an unchecked key could reach an emitter.
  for (const [name] of entries) assertBlockKey(name);
  entries.forEach(([name, value], index) => {
    const sub = block(name, value, indent + 2);
    if (index === 0) sub[0] = `${pad}- ${sub[0].trimStart()}`;
    lines.push(...sub);
  });
  return lines;
}

/**
 * The guard. A key that cannot be emitted raw is refused rather than quoted:
 * the region locator finds a block by the literal prefix `<key>:`, so a quoted
 * key would be written and then never found again.
 */
function assertBlockKey(key) {
  if (!BLOCK_KEY.test(key)) {
    throw new Refusal('state-patch-invalid',
      // JSON-quoted so a key carrying a newline cannot spread the refusal over
      // several stderr lines, where the caller reads the first token as a code.
      `${JSON.stringify(String(key))} is not a usable block key; a block key is letters, digits, dot, dash and underscore only`);
  }
}

/**
 * Summary entries a session typed with a plain value YAML reads otherwise.
 *
 * A driven gate's answer is recorded with editor tools (`references/gates.md`
 * § *Driver-suspended mode — resume*), so its summary holds what the session
 * spelled. A plain value holding ": " — `headline: Approved: continue.` — is
 * text to the shared reader and a nested mapping every YAML parser rejects, so
 * one hand-typed line leaves the whole file unreadable to them. Each entry
 * holding such a line is emitted again whole, from what the shared reader made
 * of it, in `block`'s spelling; every other entry keeps its bytes. An entry
 * with a key `block` cannot write is left as it is.
 */
function requoteSummaries(doc, changed, notes) {
  const region = doc.locate(['node_summaries']);
  if (!region) return;
  const flagged = [];
  let entry = null;
  for (let i = region.start + 1; i < region.end; i++) {
    const line = doc.lines[i];
    const head = /^ {2}([A-Za-z0-9._-]+):/.exec(line);
    if (head) {
      entry = head[1];
      continue;
    }
    if (entry !== null && misreadPlain(line) && !flagged.includes(entry)) flagged.push(entry);
  }
  if (!flagged.length) return;
  const summaries = typedOf(doc).node_summaries;
  for (const id of flagged) {
    const value = isPlainObject(summaries) ? summaries[id] : undefined;
    if (!isPlainObject(value) || !blockSafe(value)) continue;
    doc.set(['node_summaries', id], block(id, value, 2));
    if (!changed.includes(`node_summaries.${id}`)) changed.push(`node_summaries.${id}`);
    notes.push(`quoted node_summaries.${id}, which held a value written by hand that YAML parsers read as something else`);
  }
}

/**
 * Does this line hold a `key: value` whose plain value a YAML parser rejects or
 * reads as something else — a ": " or a closing colon inside it, or a lead
 * character that opens an indicator? Quoted, flow and block-scalar values pass.
 */
function misreadPlain(line) {
  const body = line.trimStart().replace(/^(?:- )+/, '');
  const hit = /^[A-Za-z0-9._-]+:[ \t]+(.+)$/.exec(body);
  if (!hit) return false;
  const value = hit[1].trim();
  if (/^["'[{|>]/.test(value)) return false;
  return /:[ \t]/.test(value) || value.endsWith(':') || /^[@`%&*!]/.test(value) || /^[-?:](?:[ \t]|$)/.test(value);
}

function blockScalar(value) {
  if (value === undefined || value === null) return 'null';
  if (typeof value === 'boolean') return String(value);
  if (typeof value === 'number') return String(value);
  const text = String(value);
  const risky = text === '' || /[:#"'\u0000-\u001f\u007f-\u009f\u2028\u2029\ufeff\ufffe\uffff]/.test(text) || /^[-?,[\]{}&*!|>%@`]/.test(text)
    || text !== text.trim() || RESERVED.test(text) || NUMBERISH.test(text);
  return risky ? canonical.quotedText(text) : text;
}

// ---------------------------------------------------------------------------
// the document
// ---------------------------------------------------------------------------

/**
 * Read the file into lines, stripping `\r` so a checkout that carried CRLF
 * through a Windows editor is handled explicitly rather than by accident, and
 * normalizing the indent when the file was not written by this engine.
 *
 * A file that does not exist yet is an empty document: the engine writes the
 * whole state at initialization, and that write goes through exactly the same
 * refusals and the same self-check as every later one.
 */
function readDoc(state) {
  let raw = '';
  try {
    raw = fs.readFileSync(state, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw new Refusal('state-unreadable', `${state} cannot be read: ${err.message}`);
  }
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return new Doc(adopt(lines));
}

/**
 * The adoption ladder's third, fourth and fifth steps.
 *
 * A file this engine wrote is already canonical and comes back untouched, which
 * is the normal case and costs one walk. A file written by something else is
 * re-indented whole — leading whitespace and nothing else — and its comments
 * inside the nodes region are hoisted above `nodes:`, because the two readers
 * disagree about a comment there: one skips it at any indent, the other only at
 * column 0, where it then matches the entry pattern, fails the entry regex and
 * throws.
 *
 * A line the walk cannot re-indent safely makes the whole write refuse. A
 * partial normalization is exactly the mixed file this rule exists to prevent,
 * so guessing is not an alternative.
 */
function adopt(lines) {
  const walked = reindent(lines);
  const hoisted = hoistNodeComments(walked.lines);
  const same = hoisted.length === lines.length && hoisted.every((line, i) => line === lines[i]);
  if (same) return lines;
  if (walked.unsafe.length) {
    throw new Refusal('state-non-canonical',
      `the state file cannot be re-indented safely: ${walked.unsafe[0]}`);
  }
  return hoisted;
}

/**
 * The indent-depth walk. Each line's depth is its position in the stack of
 * enclosing indents, and it is re-emitted at two spaces per depth. Comments do
 * not open a level: one at column 0 stays there, and one inside a block follows
 * the block.
 */
function reindent(lines) {
  const out = [];
  const stack = [];
  const unsafe = [];
  for (const line of lines) {
    if (line.trim() === '') {
      out.push('');
      continue;
    }
    if (/^[ ]*\t/.test(line)) unsafe.push('a tab-indented line');
    const body = line.trimStart();
    const indent = line.length - body.length;

    if (body.startsWith('#')) {
      out.push(indent === 0 ? body : `${'  '.repeat(Math.max(stack.length - 1, 0))}${body}`);
      continue;
    }

    let popped = false;
    while (stack.length && indent < stack[stack.length - 1]) {
      stack.pop();
      popped = true;
    }
    if (!stack.length) {
      if (indent !== 0) unsafe.push(`an indent of ${indent} with no block enclosing it`);
      stack.push(indent);
    } else if (indent > stack[stack.length - 1]) {
      if (popped) unsafe.push(`an inconsistent indent step at "${body.slice(0, 40)}"`);
      stack.push(indent);
    }

    const value = valueOf(body);
    if (value !== null && /^[|>][0-9+-]*$/.test(value)) unsafe.push('a block scalar');
    if (!balanced(body)) unsafe.push('a flow construct continued across lines');

    out.push(`${'  '.repeat(stack.length - 1)}${body}`);
  }
  return { lines: out, unsafe };
}

const KEY_LINE = /^(?:"[^"]*"|'[^']*'|[^:#]*[^:#\s])\s*:(?:\s+(\S.*)?)?$/;

function valueOf(body) {
  const match = KEY_LINE.exec(body);
  if (!match) return null;
  return match[1] === undefined ? null : match[1].trim();
}

function balanced(body) {
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quoted && ch === '\\') i++;
    else if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '{' || ch === '[')) depth++;
    else if (!quoted && (ch === '}' || ch === ']')) depth--;
  }
  return depth === 0 && !quoted;
}

/** Move every whole-line comment out of the nodes region, above `nodes:`. */
function hoistNodeComments(lines) {
  const out = [];
  const hoisted = [];
  let nodesAt = -1;
  let section = null;
  let inNodes = false;

  for (const line of lines) {
    const body = line.trimStart();
    if (/^[A-Za-z_]/.test(line)) {
      section = line.split(':')[0];
      inNodes = false;
    } else if (section === 'workflow' && /^ {2}[^\s#]/.test(line)) {
      inNodes = line.startsWith('  nodes:');
      if (inNodes) nodesAt = out.length;
    } else if (inNodes && body.startsWith('#')) {
      hoisted.push(`  ${body}`);
      continue;
    }
    out.push(line);
  }

  if (!hoisted.length) return out;
  out.splice(nodesAt, 0, ...hoisted);
  return out;
}

/**
 * The line-oriented editor. Every mutation replaces or inserts one contiguous
 * region and leaves every other line exactly as it found it.
 */
class Doc {
  constructor(lines) {
    this.lines = lines;
  }

  text() {
    return `${this.lines.join('\n')}\n`;
  }

  has(key) {
    return this.locate([key]) !== null;
  }

  /** The inline scalar at a dotted key, unquoted, or null. */
  scalar(keys) {
    const found = this.locate(keys);
    if (!found || found.inline === '') return null;
    const value = found.inline;
    if (value.length > 1 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
      return value.slice(1, -1);
    }
    return value;
  }

  /**
   * The region a dotted key occupies: its header line and everything indented
   * below it, ending at the next line at or above its own column.
   */
  locate(keys) {
    let start = 0;
    let end = this.lines.length;
    let indent = 0;
    let found = null;
    for (const key of keys) {
      found = this.find(start, end, indent, key);
      if (!found) return null;
      start = found.start + 1;
      end = found.end;
      indent += 2;
    }
    return found;
  }

  find(start, end, indent, key) {
    const prefix = `${' '.repeat(indent)}${key}:`;
    for (let i = start; i < end; i++) {
      const line = this.lines[i];
      if (line !== prefix && !line.startsWith(`${prefix} `)) continue;
      let stop = i + 1;
      while (stop < end) {
        const next = this.lines[stop];
        if (next.trim() !== '' && next.length - next.trimStart().length <= indent) break;
        stop++;
      }
      // Trailing blank lines belong to whatever comes next, not to this region.
      while (stop > i + 1 && this.lines[stop - 1].trim() === '') stop--;
      return { start: i, end: stop, inline: line.slice(prefix.length).trim() };
    }
    return null;
  }

  /**
   * Replace the region a dotted key occupies with `lines`, creating every
   * missing container along the way.
   */
  set(keys, lines) {
    let start = 0;
    let end = this.lines.length;
    let indent = 0;
    for (let depth = 0; depth < keys.length; depth++) {
      const key = keys[depth];
      const last = depth === keys.length - 1;
      let found = this.find(start, end, indent, key);

      if (last) {
        if (found) this.splice(found.start, found.end, lines);
        else this.insert(start, end, indent, lines);
        return;
      }

      if (!found) {
        this.insert(start, end, indent, [`${' '.repeat(indent)}${key}:`]);
        found = this.find(start, this.lines.length, indent, key);
      } else if (found.inline !== '') {
        // A container written inline — `node_summaries: {}` is the shape the
        // template ships — has to become a block map before anything can be
        // put inside it. Anything other than an empty collection would lose
        // content, so it refuses instead.
        if (found.inline !== '{}' && found.inline !== '[]') {
          throw new Refusal('state-inline-collection',
            `${keys.slice(0, depth + 1).join('.')} is written inline as "${found.inline}" and cannot be extended`);
        }
        this.lines[found.start] = `${' '.repeat(indent)}${key}:`;
      }
      start = found.start + 1;
      end = found.end;
      indent += 2;
      // The region grew or shrank under us; re-derive its end.
      const again = this.find(found.start, this.lines.length, indent - 2, key);
      end = again ? again.end : end;
    }
  }

  splice(start, end, lines) {
    this.lines.splice(start, end - start, ...lines);
  }

  /** Append inside a region, before the blank lines that separate it. */
  insert(start, end, indent, lines) {
    let at = Math.max(start, Math.min(end, this.lines.length));
    while (at > start && this.lines[at - 1].trim() === '') at--;
    if (indent === 0 && at > 0 && this.lines[at - 1].trim() !== '') this.lines.splice(at++, 0, '');
    this.lines.splice(at, 0, ...lines);
  }

  /** The half-open line range of the `workflow.nodes` entries, or null. */
  nodesRegion() {
    const found = this.locate(['workflow', 'nodes']);
    if (!found) return null;
    return { header: found.start, start: found.start + 1, end: found.end };
  }

  /** Replace one node entry line, or append it to the end of the region. */
  setNode(id, line) {
    const region = this.nodesRegion();
    const prefix = `    ${id}:`;
    for (let i = region.start; i < region.end; i++) {
      const current = this.lines[i];
      if (current === prefix || current.startsWith(`${prefix} `) || current.startsWith(`${prefix}  `)) {
        this.lines[i] = line;
        return;
      }
    }
    this.lines.splice(region.end, 0, line);
  }
}

// ---------------------------------------------------------------------------
// the self-check and the rename
// ---------------------------------------------------------------------------

/**
 * Run the candidate text through the shared reader before anything is
 * published, and assert the three flags and the non-empty node map on top.
 *
 * The last of those is the one that is easy to mistake for decoration. A
 * present `workflow:` key beside a node map the reader sees as empty satisfies
 * the pending predicate, so the run is classified as awaiting an operator. A
 * silently empty node map is not a bad read; it is a blocked session.
 */
function selfCheck(text, state, allowed) {
  let scanned;
  try {
    scanned = scanState(text);
  } catch (err) {
    throw new Refusal('state-unreadable', `the candidate ${state} would not read back: ${err.message}`);
  }
  structureCheck(text, allowed);
  if (!scanned.hasTask) throw new Refusal('state-incomplete', 'the candidate carries no task block');
  if (!scanned.hasWorkflow) throw new Refusal('state-incomplete', 'the candidate carries no workflow block');
  if (!scanned.hasNodes) throw new Refusal('state-incomplete', 'the candidate carries no workflow.nodes block');
  if (Object.keys(scanned.nodes).length === 0) {
    throw new Refusal('state-incomplete', 'the candidate reads back with an empty node map, which reads as a run awaiting an operator');
  }
}

/**
 * The structural assertion the oracle cannot make.
 *
 * The shared reader answers one question — is this run awaiting an operator —
 * and it answers it from the *first* `workflow:` block it meets. A write that
 * appends a second one therefore reads back clean and still breaks every
 * consumer with a real YAML parser, which rejects a duplicate key outright.
 * There is no YAML reader available here to ask (the package is a development
 * dependency of the repository, absent in a consumer checkout), so the check is
 * structural instead: a candidate carries each top-level key once, and carries
 * no top-level key that neither the file nor this write put there. Both
 * failures mean a value escaped its position, which is corruption whatever the
 * value was.
 */
function structureCheck(text, allowed) {
  const seen = new Set();
  for (const key of topLevelKeys(text)) {
    if (seen.has(key)) {
      throw new Refusal('state-candidate-unsound',
        `the candidate carries the top-level key "${key}" twice, which no YAML reader accepts`);
    }
    seen.add(key);
    if (allowed && !allowed.has(key)) {
      throw new Refusal('state-candidate-unsound',
        `the candidate carries the top-level key "${key}", which neither the existing file nor this patch introduced`);
    }
  }
  siblingCheck(text);
}

/**
 * The same assertion, at every column rather than only at column 0.
 *
 * Column 0 was where the first injection landed and it is not where the class
 * lives: a key emitted raw at column 2 can open a second `nodes:` child under
 * `workflow:`, and that file reads back clean through both line readers — one
 * takes the first `nodes:` it meets — while carrying a node no graph ever
 * declared. The duplicate is the signature, whatever the column: a mapping
 * whose sibling keys repeat is rejected by every real parser, so a candidate
 * that shows one is corrupt however it got that way.
 *
 * A sequence item opens a mapping of its own, which is why `- ` resets the
 * scope at the item's column instead of merging every item's keys together.
 */
function siblingCheck(text) {
  const stack = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    const body = line.trimStart();
    if (body === '' || body.startsWith('#')) continue;

    let column = line.length - body.length;
    let rest = body;
    if (rest === '-' || rest.startsWith('- ')) {
      const itemColumn = column + 2;
      while (stack.length && stack[stack.length - 1].column >= itemColumn) stack.pop();
      stack.push({ column: itemColumn, keys: new Set() });
      rest = rest.slice(1).trimStart();
      column = itemColumn;
      if (rest === '') continue;
    } else {
      while (stack.length && stack[stack.length - 1].column > column) stack.pop();
    }

    const match = /^("[^"]*"|'[^']*'|[^:#\s][^:#]*?)\s*:(?:\s|$)/.exec(rest);
    if (!match) continue;
    if (!stack.length || stack[stack.length - 1].column < column) stack.push({ column, keys: new Set() });
    const scope = stack[stack.length - 1];
    const key = match[1];
    if (scope.keys.has(key)) {
      throw new Refusal('state-candidate-unsound',
        `the candidate carries the key "${key}" twice at column ${column}, which no YAML reader accepts`);
    }
    scope.keys.add(key);
  }
}

/** The keys at column 0, in file order, duplicates included. */
function topLevelKeys(text) {
  const keys = [];
  for (const raw of text.split('\n')) {
    const match = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:/.exec(raw.replace(/\r$/, ''));
    if (match) keys.push(match[1]);
  }
  return keys;
}

/**
 * One whole-file write, temp-then-rename, under the one fixed name.
 *
 * The publish path itself is `canonical.commit`; what stays here is the pair of
 * facts only this writer knows — the frozen temp name and this module's own
 * refusal codes — and the last look at the lock.
 */
function commit(state, text) {
  assertHeld(state);
  const tmp = path.join(path.dirname(path.resolve(state)), TMP_NAME);
  canonical.commit({ target: state, text, tmp, codes: COMMIT_CODES });
}
