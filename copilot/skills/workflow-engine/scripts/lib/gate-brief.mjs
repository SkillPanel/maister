/**
 * The gate brief: what an operator reads at a gate, rendered from state.
 *
 * Why this module exists. A gate question used to depend on the model composing
 * three things before it asked: a summary of the node that just closed, the node
 * that will actually run next, and which answer it recommends. Attended runs
 * showed all three skipped or wrong — a summary printed after the question or not
 * at all, a "next" read off the gate's own wording while a guard skipped that
 * stretch, a recommendation never named. Each is a fact the engine already holds
 * or can compute, so the engine renders them and the model pastes the result.
 *
 * What it reads. The state file, and the definition the run froze — re-read and
 * re-resolved here without writing anything, because the frozen state carries no
 * `ask`, `options` or `when`. The re-read feeds only the `Next:` line and the
 * option ids; execution never re-resolves a definition, and nothing here changes
 * that. When the definition has drifted since the freeze the brief degrades
 * rather than refusing: the summary and the recommendation still render, `Next:`
 * says it is unknown, and a warning names the two digests. A run started before
 * an upgrade keeps working at every gate.
 *
 * When the definition cannot be read at all and the freeze recorded no needs,
 * the nodes this gate closes are unknown. The brief still renders: the summary
 * is the nearest node recorded before the gate that carries one, and a warning
 * says so. Only when no node carries a summary does it refuse.
 *
 * A gate that closes no step — its needs name none, as the gate a run opens
 * with — is briefed like any other, from an empty stretch: it shows its
 * question and options alone, and recommends the continue any gate without a
 * named one does, with no reason. The definition's
 * `display.opening_checkpoints.<gate>` may give it a headline, its *Done*
 * line and driven summary, and the recommendation's reason.
 *
 * The refusals, split by who can fix them. Three are fixed by a state write, and
 * their message carries the patch: `gate-brief-no-summary`,
 * `gate-brief-value-missing` and `gate-guard-false` (the gate's guard reads
 * false and neither the skip-guard rule nor a held choice asks it, so the
 * write records it skipped — refused in every form, and by `gate-request` too,
 * through `requestGuardRefusal`). Six name no write: `gate-brief-already-answered`
 * (the gate is recorded `completed`, so it is never asked again — a gate the
 * project's config continued says so and names the node due next — refused in
 * every form, and by `gate-request` too), `gate-brief-unknown-node`,
 * `gate-brief-not-a-gate` and `gate-brief-reask-not-revise` (the invocation is
 * wrong), `state-unreadable`, and
 * `gate-brief-no-graph` (the definition does not read, so the gate has no
 * options to offer, and no summary to fall back on: the gate is asked with
 * its `ask:` alone, the refusal kept out of the question, and the patch it
 * carries records it on the gate as a `followup` risk, which fixes nothing in
 * the brief). A question set a node asks inside itself has four more, none
 * fixed by a write: `gate-brief-questions-unsupported` (the driver carries no
 * question sets), `gate-brief-not-askable` (a gate, or a node not running —
 * a waiting dispatch excepted, which asks what its partial close-out holds),
 * `gate-brief-questions-invalid` (the set itself, corrected in the patch file,
 * or a set lacking an id the classing write left to ask) and
 * `gate-brief-nothing-to-ask` (the classing write settled every question, so
 * the node carries on and asks nothing); a fifth, `gate-brief-not-reopened`
 * (a follow-up after a change asks again a question already answered in the
 * attempt that its `reopened` list does not name), with
 * `gate-brief-questions-invalid` also refusing a `reopened` list that names
 * no question of the set or follows no change; on a Codex build, asked in session,
 * a sixth, `gate-brief-page-oversized` (a page holds more questions than one
 * call of Codex's tool takes, a multi-select's options counted after its
 * split, so the node pages the set). When the node's summary records the
 * classing write's `asking`, the request carries those questions only. A
 * request offers one change to the whole set (`rework: {kind}`) only when
 * every question it asks reads as a declared id the node's prose marks
 * `rework`, all of one kind, and only before the last round. The
 * run's closing checkpoint `held-approval` has one of its own,
 * `gate-brief-nothing-held` (no choice waits for approval, so the run closes
 * as usual; the plain form prints that as one line instead, exit 0), and
 * reuses `gate-brief-not-askable` while another node is owed.
 *
 * Three forms, one reading. The plain form is what a user reads in session:
 * the summary, at most three fixes the run applied, three decisions and three
 * risks — each item on a line of its own and by its lead sentence alone, the
 * rest of it left to the dashboard —
 * a `Next:` line naming the node that runs and any work skipped on the way —
 * never a gate — and a `Review:` line naming the files the closing nodes wrote
 * that are on disk, their HTML companions and the dashboard. It carries no
 * recommendation: the picker marks the recommended option. `--json` returns that
 * text as `brief`, printed once as a message, beside what a picker takes — a
 * short question, a header of at most `HEADER_MAX` characters, and the options
 * in order, recommended first, each with its id, its label and a description —
 * so the model maps fields rather than composing a question, and an answer
 * echoes one line rather than the whole brief.
 * The picker takes one of two profiles, one per kind of asking tool, and the
 * build picks the profile per tool. `rich`, for a tool that lists four options
 * each with a description and shows no preview, puts the glance and the ask in
 * the question within `QUESTION_MAX` and what each option does in its
 * description; `plain` puts the whole brief in the question and lists labels only, and
 * returns `form`, the same question and options as the asking tool's own
 * arguments, so the session passes them rather than building a form — on a
 * Codex build the call of `request_user_input`, its label map beside it as
 * `labels`, since that tool returns labels and the engine records ids. Both mark
 * the recommended label, keep every option's id, and add "More details" — the
 * request for the full brief, never an answer — while the tool has a slot free.
 * `--oneline` is the driven form, the summary a gate request carries: the
 * closing text alone — the summary, the held choices, the stories, the fixes,
 * the decisions and the risks — folded onto one line, then the owed-suite
 * sentence when a suite is owed to CI. It names no next step, no option and no
 * run directory: a driver reads those off the request's checkpoint.
 *
 * The budget. A picker cuts a question off at about 2,000 characters, and what
 * it cut was the tail — the risks, `Next:` and the ask. So the brief keeps
 * inside `BUDGET`, trimming the summary, the fixes, the decisions and the
 * risks, and never its closing lines (`Next:` and `Review:` in the plain form,
 * the owed-suite sentence in both). The plain form points at the dashboard —
 * or at the state file, when the run has no dashboard or its viewer is
 * missing — for what it trimmed; the driven form ends each cut at its last
 * whole sentence and leaves no pointer. A summary drawn from several nodes is
 * trimmed node by node, each keeping its share, so no node the gate closes is
 * trimmed out of the brief whole.
 *
 * The guard evaluation and the ready-set simulation live here and nowhere else:
 * `walk` for a gate's `Next:` line, `atClose` for what a completed run still owes.
 * `umbrella/scripts/lib/envelope.mjs` re-resolves a frozen definition the same
 * way and is the pattern for it, never an import: the umbrella's drift is a
 * refusal and this module's is a degradation, and one shared helper would have to
 * carry both meanings.
 *
 * A marking gate. A gate whose continue takes a mark (`marks: direction`) is
 * asked from its directions (`directionsOf`): the checkpoint and the request
 * carry the declared directions block, and each picker lists the directions
 * in place of the bare continue (`directionPicker`). A gate whose areas file is
 * missing, stale or invalid, or holds no direction area, is refused in every
 * form but the verdict, `gate-brief-no-directions`, naming the revise that
 * writes it or, when the run froze none that does, the ways on without one.
 *
 * Held choices. A choice the writer held for a person's approval
 * (`outstandingHeld`) is listed on every form right after the summary, ahead
 * of the risks and the decisions, and is the last thing the budget trims — to
 * one item and a count, never to none; a settlement the writer classed shows
 * its class. A gate asked while choices are held approves them with its
 * continue, so it is briefed even when every node it closes was skipped:
 * its *Done* line is then "Skipped.". Under the default nothing is held or
 * classed, and every form is byte-identical to one without these rules.
 *
 * Open choices. While a product choice of the steps a gate closes is
 * unanswered (`choicesAt`), no continue and no revise is recommended, only a
 * stop a risk asks for; a pick that contradicts finished work then recommends
 * the revise it names (`leaningOf`). A choice left open is in no form but the
 * run's last approval (`lastApproval`), which names each (`passedChoices`). A
 * marked line that could not be asked is told, never asked (`choicesNotAsked`). Both
 * pickers ask the first such choice in place of the gate (`choicePicker`),
 * except beside a recommended stop; `--choices` says otherwise (`askedOf`).
 *
 * The closing checkpoint. `held-approval` (`HELD_APPROVAL`) is raised before
 * a run closes while choices are held, and is never a node of the frozen
 * graph: every reader here that enumerates the node map — `atClose`, `walk`,
 * the progress counts — reads past its status entry by name, and its brief
 * (`heldApprovalBrief`) derives its options from the state, not a definition.
 *
 * Every form also returns `panel`, the glance an editor extension draws above
 * the question (`panelOf`, with links `panelFor` adds; a question set's from
 * `questionPanelOf`), which `workflow.mjs` writes to the run's
 * `display/next.json` — the one file a brief writes, and never the state.
 *
 * Pure: no stdio, no writes. Returns `{ok, text, panel, errors, warnings}` and leaves
 * printing to `workflow.mjs`. Zero dependencies, `node:` builtins only, Node >= 20.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse, isPlainObject } from './state-read.mjs';
import { KNOWN_VERSION, readDefinition } from './definition.mjs';
import { MORE_DETAILS_ID, areasNeedOf, closedBy, downstreamOf, guardOperands, guardReadsTask, guardTerms, markingContinueOf, nodeKindIn, resolve, reviseStretch, skipGuardAsks, turnOptionsOf } from './graph.mjs';
import { displayOf, gateKindOf, headerOf, humanize, labelOf, openingOf, partAskOf, plainAskOf, revisedAskOf, subjectRefOf, titleOf } from './display.mjs';
import { CONTEXT_BLOCKS, SUITE_RUNS, attemptOf, isSuiteRule, isSuiteSearch, companionsOfRun, definitionPathOf, documentsOfRun, heldPicksFault, htmlOutput, isStalePage, owedPages, policyWorkflowOf, projectRootOf, sanctionedAbsences, workflowConfigOf } from './state.mjs';
import { BEFORE_SENT_BACK, NO_TESTS, RISK_CAP, STORIES_HEADING, agyGateForm, approvesHeld, choicePicker, codexGateForm, directionPicker, formOf, lowered, moreDetails, notRecommendedFor, openChoiceHeader, opencodeGateForm, optionOutcome, panelOf, plainPicker, questionPanelOf, requestOf, richPicker, storiesOf } from './checkpoint.mjs';
import { phaseOf } from './display-files.mjs';
import { pageCurrent } from './pages.mjs';
import { BY_CONFIG, BY_WORKFLOW, CONTINUE_SOURCES, RISK_HOLDS, andList, choiceKey, artifactOf, attemptNumber, classWords, currentAnswer, decisionOf, decisionText, firstSentence, fixOf, fixText, gateAnswer, headlineOf as entryHeadline, isChangeRecord, isEarlierAnswer, isHostAnswer, itemKey, pointKey, questionShown, revisionAttempt, riskOf, riskTagText, riskText, clipWords, oneLine } from './items.mjs';
import { browserReport, unreviewedFixes } from './browser-checks.mjs';
import { asShown, isRecorded, openBeside, seenBefore, withOpenPoints } from './point-record.mjs';
import { RECORDED, isMarked, lastWords, sameMatter, settledWords } from './settled-points.mjs';
import { acceptedBefore, byPerson, endedAcceptance } from './open-points.mjs';
import { findingsIn, firstAmong, heldWords, isHarm, leftWords, markedAmong, marksOf, inOrder, leavesOpen, lineKey, namesFinding, pointLines, settleFirst, weighed, weightOpening } from './risk-weight.mjs';
import { autoContinued, configContinueLine, defaultContinueLine } from './workflow-config.mjs';
import { CHECKBOX } from './dashboard.mjs';
import { questionSets } from './driver.mjs';
import { CEILING_LINE, CLICKABLE_LINE, CLICKABLE_OTHER_LINE, COMMENT_LINE, MORE_NOTE, areasProducer, clickableRow, loadAreas, relativePath, sketchFolder } from './decision-areas.mjs';
import { directionsOf, lastRoundOf, markedChoice } from './directions.mjs';
import { gateTarget } from './ask-record.mjs';
import { QUESTION_SET_REFUSALS, ROUNDS_MAX, addressed, agySetForm, checkSet, codexQuestionCount, codexSetForm, opencodeSetForm, questionCheckpoint, questionRequest, roundsAsked, setForm, sharedOpenings } from './question-set.mjs';
import { CODEX_ASK, REWORK_KINDS } from './interface-shapes.mjs';
import { withStageGuards } from './stages.mjs';
import { SHIPPED_HOST } from '../../../../lib/host.mjs';
import { shellPath } from '../../../../lib/shell-path.mjs';

// The note question's call, for `gate-brief --ask --note`: the verb loads this module alone.
export { noteForm } from './checkpoint.mjs';
import { checkCites, checkEvidence, checkSketches, citesKey, evidenceKey, sketchKeys } from './evidence.mjs';
import { subjectByRef, subjectKey, subjectOf } from './gate-subject.mjs';
import { choicesHeld, chosenAt, specificationFacts, storyShown, summaryShown } from './summary-shown.mjs';
import { askedAt, askedInSet, askedKeys, earlierAt } from './change-replies.mjs';
import { answersAt, choicesAt, choicesNotAsked, holdsUnrecordedPicks, isLeftOpen, runChoices } from './open-choices.mjs';
import { openInParent } from './subrun-answers.mjs';
import { lastReading } from './left-points.mjs';
import { countsText, pressingOpen, secondCheckShown, withFirstPoints } from './second-check-shown.mjs';
import { heldScopePath, scopeProblems, scopeRefusalText } from './delivery-scope.mjs';
import { briefOfRun } from './brief.mjs';
import { CHECKPOINT_KIND, CHECKPOINT_VERSION, OPTION_EFFECTS, REQUEST_ALIASES, canonicalKeys } from './interface-shapes.mjs';
import { declaredIdOf, effectiveCeiling, loadPolicy, triageFor } from './policy.mjs';
import { withoutClosingSections } from './group-id.mjs';
import { planFileOf } from './plan-path.mjs';
import { earlierLine, earlierOf, keepSet, keptNotes, openChoice, reopenedAt, reopenedOf, roundsOf } from './reopened.mjs';
import { buildSteps, roleOf } from './step-role.mjs';
import { HELD_APPROVAL, REVISION_CEILING, choiceWorded, declaredQuestionIds, declaredReworkIds, frozenIds, gateHeldRevises, gateTriage, heldApprovalBlockers, heldApprovalLabel, heldApprovalOptions, isHeld, isOpenHeld, openHeld, outstandingHeld } from './question-triage.mjs';

/** The warning `workflow.mjs` records for a format this build does not know. */
const NEWER_FORMAT = 'newer-format';

/** Statuses that satisfy a `needs` entry under the default `on`. */
const ENDED_OK = new Set(['completed', 'skipped']);

/** Statuses that end a need badly: what `on: failure` runs on and `on: always` runs through. */
const ENDED_BADLY = new Set(['failed', 'stopped']);

/** Statuses under which a node's declared values read as false. */
const NO_VALUES = new Set(['skipped', 'stopped', 'failed']);

/** One operand of a `when` guard: an optional `!`, then `${inputs.k}` or `${node.values.k}`. */
const WHEN = /^(!?)\$\{([a-z][a-z0-9-]*)\.(?:(values)\.)?([a-z_]+)\}$/;

/** One operand reading an engine-decided stage, `${stages.<name>.on}`: the run's inputs carry it as `stages.<name>`. */
const STAGE_WHEN = /^(!?)\$\{stages\.(?!values\.)([a-z][a-z0-9_]*)\.on\}$/;

/** What every graph-drift warning ends with: the two ways on, with the run's recorded `workflow.source` filled in. */
export function driftClause(workflow) {
  const source = typeof workflow?.source === 'string' && workflow.source !== '' ? workflow.source : null;
  return ` — no verb re-freezes: put back ${source ?? 'the definition the state\'s workflow.source names'} or start a new run; never revert a person\'s edit unasked`;
}

/** The drift form of the plain Next line. */
const NEXT_UNKNOWN = 'Next: unknown — the definition changed since the freeze';

/**
 * What a gate asked without its brief records about it, in the operator's
 * words: the refusal itself never reaches the question, only the run's record.
 */
export const NO_GRAPH_RISK = 'Asked without its checkpoint summary: the workflow definition could not be read and no earlier step recorded one';
const RECOMMENDED_UNKNOWN = 'the continue option';

/**
 * The most a brief prints, in characters. It was set when the brief rode in the
 * picker's question — a picker showed every question of 1,896 characters in full
 * and cut every one of 2,325 — and it is kept now that the brief is printed above
 * the picker: the driven form still travels in a gate request, and a brief this
 * long still fits one screen.
 */
export const BUDGET = 1600;

/** How long one decision or risk may run before it is cut short. */
const ITEM_MAX = 200;

/**
 * How long an item's lead sentence may run in the plain form — under
 * `ITEM_MAX`, so a headline is never cut with a pointer of its own.
 */
const HEADLINE_MAX = 120;

/**
 * The end of a sentence: its stop, any closing quote or bracket after it, and
 * then a space or the end — so `… "Nothing yet." Then …` ends inside the quote.
 */
const SENTENCE_END = /[.!?]["'’”)\]]*(?=\s|$)/g;

/** An abbreviation whose full stop ends no sentence, read off the text before it. */
const ABBREVIATION = /(?:^|[\s(])(?:e\.g|i\.e|etc|vs|cf)$/i;

/** What a node the gate needs reads as when it was skipped and recorded no summary of its own. */
const SKIPPED = 'Skipped.';

/** Between the sections of a summary drawn from several nodes. */
const SECTION_BREAK = '\n\n';

/** How many decisions, and how many risks, the plain form shows before pointing at the rest. */
const LIST_CAP = 3;

/**
 * A slug key leading a list item — `goods-currency-contract: …` — which names
 * the entry for a machine and says nothing to an operator. At least one dash or
 * underscore, so the prefixes that carry meaning (`open:`, `defaulted:`,
 * `recommend stop:`) are never taken for one.
 */
const SLUG_KEY = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)+:\s+/;
const SLUG = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)+$/;

/** The plain form's note on its `Next:` line once a gate reaches its revise ceiling. */
const CEILING_REACHED = ' (no revises are left at this checkpoint)';

/**
 * The most suggestions a revise option carries: a picker offers at most four
 * options, and the operator's own words are the fallback beside them — three
 * on a Codex build, whose question tool lists three of a question's own. There
 * is no fewest: a stretch with nothing open offers none, and the note is typed.
 */
const SUGGESTIONS_MAX = SHIPPED_HOST === 'codex' ? CODEX_ASK.options : 4;

/** The least of a summary kept while list items can still be dropped instead. */
const SUMMARY_FLOOR = 400;

/**
 * Render the brief for the gate `node` of the run whose state file is `state`.
 * `oneline` folds it onto one flow-safe line for a driven gate request; `json`
 * returns the picker — `{picker, question, header, options, details}`, shaped
 * by the `picker` profile — beside the plain text. `doc` is the state already
 * parsed, read in place of the file. `choices` is the `--choices` flag, how the
 * product choices still open are asked (`askedOf`), and `explanation` the
 * words "Ask me first" asked for; `explanations`, a driven request's, maps a
 * choice's name to them.
 */
export function gateBrief({ state, node, form = 'plain', picker = 'rich', reask = null, questions = undefined, doc: given = null, briefAnswered = false, choices: asking = null, explanation = null, explanations = null, seen = null }) {
  let doc = given;
  if (doc === null) {
    try {
      doc = parse(fs.readFileSync(state, 'utf8'));
    } catch (err) {
      return refuse('state-unreadable', `${state} cannot be read as a state document: ${err.message}`);
    }
  }
  doc = asShown(doc);

  const workflow = isPlainObject(doc.workflow) ? doc.workflow : {};
  const recorded = isPlainObject(workflow.nodes) ? workflow.nodes : {};
  if (node === HELD_APPROVAL) {
    if (questions !== undefined) {
      return refuse('gate-brief-not-askable',
        `--node=${node} is the run's closing checkpoint, and a checkpoint is asked from its own brief: run the verb again without --patch-file. Nothing was written`);
    }
    if (!briefAnswered && holdsUnrecordedPicks(doc, node)) return picksUnrecorded(state, node, doc);
    return heldApprovalBrief({ doc, state, workflow, recorded, form, picker, reask, asking, explanation, explanations });
  }
  if (!Object.hasOwn(recorded, node)) {
    return refuse('gate-brief-unknown-node',
      `--node=${node} names no node of this run (workflow.nodes has no "${node}"); correct the --node argument — no state write fixes this`);
  }
  if (questions !== undefined) return questionBrief({ doc, state, workflow, recorded, node, form, questions });
  if (entryOf(recorded, node).kind !== 'gate') {
    return refuse('gate-brief-not-a-gate',
      `--node=${node} names a node this run recorded as ${JSON.stringify(entryOf(recorded, node).kind ?? null)}, not a gate; correct the --node argument — no state write fixes this. `
      + 'A question the node asks inside itself is briefed from its question set, sent with --patch-file');
  }

  // What a driver sent for its open choices is recorded first: asked now, the
  // person would be asked again what they have answered.
  if (!briefAnswered && holdsUnrecordedPicks(doc, node)) return picksUnrecorded(state, node, doc);

  const runDir = path.dirname(path.resolve(state));
  const current = reread(doc, workflow, runDir);
  const warnings = [];
  if (current.drift) {
    warnings.push({
      code: 'gate-brief-graph-drift',
      message: `gate-brief-graph-drift: ${digest(workflow.graph_hash) ?? 'none recorded'} vs ${current.digest ?? 'unresolvable'} — the Next line is unknown${driftClause(workflow)}`,
    });
  }
  const graph = current.graph;
  const byId = new Map((graph?.nodes ?? []).map(entry => [entry.id, entry]));

  // A gate already answered is never asked again, in any form: a gate asks
  // once per attempt, and a revise or a re-ask sets it pending first.
  if (!briefAnswered) {
    const answered = answeredRefusal({ doc, recorded, node, runDir, titles: current.display.titles });
    if (answered) return { ...answered, warnings: [...warnings, ...answered.warnings] };
  }

  // A gate its guard skips is never asked, in any form: the skip is the write.
  const skippedByGuard = guardFalse({ doc, recorded, node, current });
  if (skippedByGuard) return { ...skippedByGuard, warnings };

  // The choices held for a person's approval, in frozen order: every form
  // lists them first, and this gate approves them with its continue.
  const held = heldOf(doc, current.display.titles);
  const { direct: candidates, stretch } = closingCandidates(recorded, byId, node);
  let closing;
  // Whether the gate closes no step and reports none: the recommendation's
  // reason is then the definition's own, or none, never that work was checked.
  let unreported = false;
  if (candidates.length) {
    // A gate asked while choices are held is briefed even when every node it
    // closes was skipped: the held choices are what it asks about.
    closing = weighed(closingStretch(doc, recorded, candidates, stretch, current.display.titles, held.length > 0, byId));
    if (!closing) {
      return refuse('gate-brief-no-summary',
        `no node this gate closes has recorded a summary (looked at: ${candidates.join(', ')}); `
        + `send {"node_summaries":{"${candidates[0]}":{"summary":"…"}}} for the node that closed, through write-state, and run gate-brief again`,
        warnings);
    }
  } else {
    // Nothing names a step this gate closes: its needs are empty, or neither
    // the definition nor the freeze says what they are. The nearest node
    // recorded before it that carries a summary is the best guess there is,
    // and the warning says it is one.
    closing = weighed(closingNode(doc, Object.keys(recorded).slice(0, Object.keys(recorded).indexOf(node)).reverse()));
    const needsKnown = Array.isArray(entryOf(recorded, node).needs) || byId.has(node);
    const asks = byId.get(node)?.type === 'gate' && isPlainObject(byId.get(node).options);
    if (!closing && needsKnown && asks) {
      // Its needs are known — frozen, or in a definition that still reads —
      // and name no step: a checkpoint asked before any step it closes, as the
      // gate a run opens with. It has nothing to report and everything else a
      // gate has, so it is briefed like any other, from an empty stretch.
      closing = nothingYet(node, current.display);
      unreported = true;
    } else if (!closing) {
      // Nothing to brief from and no options to offer: the definition does
      // not read, and either the freeze recorded no needs or they name none.
      const cause = needsKnown
        ? 'this gate closes no step, no node before it carries a summary, and the definition that holds its options cannot be read'
        : 'the definition cannot be read, the freeze recorded no needs for this gate, and no node before it carries a summary';
      return refuse('gate-brief-no-graph',
        `${cause}; no state write fixes this — ask the gate with its ask: alone and its own options, say nothing of this refusal to the person, `
        + `and record it on the gate as one followup risk through write-state: {"node_summaries":{"${node}":{"risks":[{"risk":"${NO_GRAPH_RISK}","tag":"followup"}]}}}`,
        warnings);
    } else {
      warnings.push({
        code: 'gate-brief-needs-unknown',
        message: `gate-brief-needs-unknown: what this gate closes is unknown, so the summary is ${closing.id}'s, the nearest node before it that carries one`,
      });
    }
  }

  // The product choices still open at this gate, and the answers given at it.
  closing = withFirstPoints(closingShown(withoutLeftOpen(doc, closing), { doc, runDir }), doc);
  const choices = choicesAt(doc, node, byId);
  const unasked = unaskedExplained({ doc, node, choices, explanations });
  if (unasked !== null) return refuse('state-choice-unknown', unasked, warnings);
  const picks = answersAt(doc, node, byId);

  // A delivery scope this gate would approve holds its shape, read again here:
  // the closing write checks it, but a file rewritten after the close, or a
  // step closed before that check existed, would otherwise reach the person.
  // An answered gate read back for its labels is not asked, so not judged.
  // A `workflow:` node, or a missing scope whose absence is sanctioned, holds
  // nobody here either: the closing write's rule (`heldScopePath`).
  const scopeHolders = briefAnswered ? [] : candidates.filter(id => entryOf(recorded, id).status === 'completed');
  if (scopeHolders.length) {
    const briefs = briefOfRun(doc, runDir);
    const absences = sanctionedAbsences(doc);
    for (const id of scopeHolders) {
      const relative = heldScopePath({ graphNode: byId.get(id), briefEntry: briefs?.[id] ?? null, absences: absences(id), runDir });
      if (relative === null) continue;
      const problems = scopeProblems({ file: path.join(runDir, relative), projectRoot: projectRootOf(runDir) });
      if (!problems.length) continue;
      return refuse('delivery-scope-invalid', scopeRefusalText([...problems,
        `--node=${node} cannot be asked while ${relative}, which ${id} wrote, breaks the delivery scope's shape. Nothing was written and nothing is asked: rewrite the file as each line above says, then run gate-brief again`]), warnings);
    }
  }

  // The options only when the current definition still holds this node as a
  // gate — under drift that is the best knowledge there is, and without it the
  // line names the option by role rather than inventing an id.
  const gateNode = byId.get(node);
  const options = gateNode?.type === 'gate' && isPlainObject(gateNode.options) ? gateNode.options : null;

  // A revise names the nodes it will re-run, and only a trusted definition
  // says which of them a guard will skip again.
  const { titles } = current.display;
  const guards = current.drift ? null : {
    byId,
    recorded,
    status: new Map(frozenIds(recorded).map(id => [id, entryOf(recorded, id).status ?? 'pending'])),
    inputs: inputsOf(doc),
    defaults: current.defaults,
    heldBy: [...new Set(held.map(each => each.node))],
  };
  const revisions = revisionsOf(doc, recorded, byId, node, options, titles, guards, current.display);
  for (const revise of revisions.options) {
    revise.suggestions = [...redoSuggestions(picks, revise.id), ...revise.suggestions].slice(0, SUGGESTIONS_MAX);
  }

  // A held question with no choice yet is settled by a revise of its step,
  // the choice in the note. This gate recommends the revise that re-runs the
  // most of the steps holding one, and asks there for those questions' choices;
  // one it reaches none of waits for a checkpoint that does. A gate whose
  // revises reach none of them is preceded by `held-approval`, which has one.
  const open = held.filter(entry => entry.no_choice === true);
  let settling = null;
  if (open.length) {
    const stretches = reviseStretches(doc, recorded, byId, node, options);
    const owners = [...new Set(open.map(entry => entry.node))];
    if (!reachesAny(stretches, owners)) {
      // One rule with `held-approval`'s own askability (`noChoiceRoute`): the
      // way out named is the one that is open.
      const route = noChoiceRoute({ doc, runDir });
      const steps = andList(owners.map(owner => lowered(titleOf(current.display.titles, owner))));
      const way = route.via !== null && route.via !== node
        ? `Answer --node=${route.via} first: its revise re-runs ${owners.length === 1 ? 'that step' : 'a step holding one'} with the choice in your note`
        : `Ask --node=${HELD_APPROVAL} first: its revise re-runs ${owners.length === 1 ? 'that step' : 'those steps'} with the choice in your note`;
      return refuse('gate-brief-not-askable',
        `--node=${node} cannot be asked yet: ${heldQuestions(open)} ${open.length === 1 ? 'has' : 'have'} no choice yet, and this checkpoint `
        + `offers no revise that re-runs ${steps}. Nothing was written. ${way}`, warnings);
    }
    const reached = each => open.filter(entry => stretches.get(each.id)?.has(entry.node));
    const revise = revisions.options.filter(each => reached(each).length)
      .reduce((best, each) => (best === null || reached(each).length > reached(best).length ? each : best), null);
    if (revise) {
      const settled = reached(revise);
      settling = { option: revise.id, reason: `${heldQuestions(settled)} ${settled.length === 1 ? 'has' : 'have'} no choice yet: revise with the choice in your note` };
      revise.suggestions = [...settled.map(choiceSuggestion), ...revise.suggestions].slice(0, SUGGESTIONS_MAX);
    }
  }

  // Each continue walked on its own answer: a continue that sets the gate's
  // values may lead somewhere another does not. `walked` is the preferred
  // continue's walk, the one every single-next reader shows.
  const preferred = preferredContinue(doc, options, closing);
  const advised = revisions.spent ? null : advisedRevise(doc, options, closing);
  const checkedHere = [closing.id, ...closing.entries.filter(entry => !entry.skipped).map(entry => entry.id)];
  const ownNotes = checkNotesOf(doc, checkedHere);
  // The points of other steps a person has not read yet: this question is the first to list them, and is asked for them.
  const beside = openBeside(doc, closing.entries.map(entry => entry.id)).filter(({ item }) => item.tag === 'open').map(({ item }) => item);
  const unread = beside.filter(item => seenBefore(doc, item.point, node) === null).length;
  const forThem = unread > 0 && autoContinued(workflowConfigOf(doc)).includes(node) && !closing.risks.some(item => ['open', 'stop'].includes(riskOf(item)?.tag)) && choices.length === 0 && held.length === 0;
  const checkNotes = [...checkNotesOf(doc, [...passedUnread({ doc, recorded, byId, node }), ...checkedHere]), ...(reopenedOf(doc).length ? keptNotes(doc, node, nextSendBack(doc, runDir)) : []).map(text => ({ kind: 'kept', text })),
    ...(forThem ? [{ kind: 'unread', text: `This checkpoint would pass by itself. It is asked because ${unread === 1 ? 'an open risk of an earlier step was' : `${unread} open risks of earlier steps were`} not shown to you yet.` }] : [])];
  const unfinished = ownNotes.find(each => each.kind === 'no_verdict');
  const withheld = (unfinished === undefined ? null : { word: 'unfinished', reason: unfinished.text }) ?? withheldContinue(doc, recorded, byId, closing) ?? pressingOpen(doc)
    // A step that advises going back answers for the point itself.
    ?? (advised === null ? settleFirst([...closing.risks, ...beside]) : null);
  const owed = owedSuite(doc, recorded, closing);
  const noTests = noTestsSentence(doc, recorded, closing);
  const leaning = leaningOf({ choices, picks, revisions, settling, advised, withheld });
  const recommended = asking === 'past' && choices.length ? null
    : leaning.settling?.option ?? recommend(options, closing.risks, preferred, leaning.advised, leaning.withheld);
  const ids = candidates.length ? [...candidates, ...stretch] : [closing.id];
  // The document the gate asks to approve leads: its review entry, and the step that made it in the *Done* line.
  const subject = subjectOfGate({ doc, runDir, display: current.display, gate: node, ids, byId });
  closing = ledBySubject(closing, subject);
  const kept = keptSteps({ gateNode, subject, ids, byId });
  // What a gate the run would continue by itself reads before it is
  // continued (node-brief): the option recommended and its effect, why the
  // recommendation is withheld, whether a closing node recorded a stop risk, how many
  // risks it left open, how many product choices wait for an answer, how many
  // answers it took by default with nobody asked, how many choices are held for
  // a person, whether the definition still proves, and the `Review:` line the
  // gate would have shown, null without one.
  if (form === 'verdict') {
    const chosen = recommended !== null && options !== null && Object.hasOwn(options, recommended) ? options[recommended] : null;
    return {
      ok: true,
      verdict: {
        recommended,
        // Whether the recommended continue is the one a closing step's
        // `recommends` named, never the engine's most-steps fallback: a gate
        // with several continues passes by itself only on such a continue.
        recommendedByStep: preferred?.byStep === true && preferred.option === recommended,
        effect: chosen === null ? null : isPlainObject(chosen) ? chosen.effect : chosen,
        withheld: recommended === null ? leaning.withheld : null,
        stop: closing.risks.some(isStopRisk),
        open: closing.risks.filter(item => riskOf(item)?.tag === 'open').length,
        unread,
        choices: choices.length,
        defaulted: closing.decisions.filter(item => decisionOf(item)?.by === 'default').length,
        plan: closing.entries.some(entry => !entry.skipped && roleOf(byId.get(entry.id)) === 'implement') ? planLeft(planFileOf(doc, runDir)) : null,
        held: held.length,
        drift: Boolean(current.drift),
        // What the checks of these steps left behind, said where the gate passes by itself.
        notes: ownNotes.map(each => each.text),
        closing: closing.id,
        review: reviewLine(doc, runDir, ids, byId, null, subject, kept),
        titles: current.display.titles,
      },
      errors: [],
      warnings,
    };
  }
  // A gate whose continue takes a mark is asked from its directions, and from
  // nothing else: a file that holds none is refused here, in every form, and
  // nothing is asked from it.
  let directions = null;
  if (markingContinueOf(gateNode) !== null) {
    const found = directionsOf({ doc, runDir, gate: node, graph: current.drift ? null : graph });
    if (!found.ok) return refuse('gate-brief-no-directions', noDirections({ state, node, gateNode, byId, warning: found.warning, stretches: reviseStretches(doc, recorded, byId, node, null), drift: current.drift }), warnings);
    directions = found;
    // Asked again after a drawing round, the gate opens on what that round produced.
    const round = lastRoundOf({ doc, runDir, gate: node, found, graph: current.drift ? null : graph });
    if (round !== null) closing = ledByRound(closing, round, current.display.titles);
  }
  const drawn = directionPages(directions, runDir);
  const own = closing;
  closing = withBeside(doc, closing, { recorded, titles: current.display.titles, at: seen === null ? null : node });

  // The recommended continue walked first, as the pickers list it, so every
  // form's per-continue Next lines read in the options' order.
  const continues = continuesOf(options).sort(([a], [b]) => (b === recommended) - (a === recommended));
  const walks = new Map();
  let walked = null;
  if (!current.drift) {
    const ways = continues.length ? continues.map(([id, option]) => [id, setsOf(option)]) : [[null, null]];
    for (const [id, sets] of ways) {
      const each = walk({ graph, recorded, gate: node, inputs: inputsOf(doc), defaults: current.defaults, sets });
      if (!each.ok) return { ok: false, text: '', errors: each.errors, warnings };
      walks.set(id, each);
    }
    walked = walks.get(preferred?.option ?? null) ?? walks.values().next().value;
  }
  // Several continues each name where they lead; one keeps the single line.
  const several = walks.size > 1;
  // A suite the project's rule kept out of local runs: every form says once that it is owed to CI.
  // So does one in a project with no tests to run.
  const second = secondCheckShown(doc);
  const owedLine = [...checkNotes.map(each => each.text), ...(owed === null ? [] : [owedSentence(owed)]), ...(noTests === null ? [] : [NO_TESTS])];

  // The driven form: one flow-safe line, the closing text alone, which a
  // gate request carries as its summary beside the checkpoint.
  const onelineText = () => fit(closing, DRIVEN, [...owedLine, ...(second === null ? [] : [`second check: ${countsText(second)}`])], placeOf(doc, runDir), held);

  const gateId = id => isGate(recorded, byId, id);
  // The autonomy policy, read once and only when a form needs it: what it
  // classes is written only when it is the policy the run recorded at freeze.
  let reading = null;
  const policyOf = () => (reading ??= policyReading(doc, policyWorkflowOf(doc, runDir), node, options));
  // A page the checkpoint names that is older than its markdown and does not
  // show it as it stands, on every form: the labels-only call a session passes
  // on carries no Review line, so the warning is what tells it to regenerate
  // the page before asking.
  for (const { file, html } of reviewFiles(doc, runDir, ids, byId, drawn, subject, kept).filter(each => each.stale)) {
    const shown = path.relative(projectRootOf(runDir), html).split(path.sep).join('/');
    warnings.push({ code: 'companion-stale', message: `companion-stale: ${shown} is older than ${path.basename(file)}; regenerate the page before asking` });
  }
  let built = null;
  const checkpointOf = () => (built ??= withDirections(buildCheckpoint({
    doc, runDir, node, recorded, byId, titles, display: current.display, closing, ids, gateNode, options, walked, walks, recommended, preferred, revisions, gateId, held, choices, picks, ...leaning, owed, noTests, unreported, drawn,
    graph: current.drift ? null : graph, defaults: current.defaults, parent: parentOf(doc, runDir),
    approves: policyOf().matches ? policyOf().approves : [], second, checkNotes,
  }), directions, gateNode, current.display));
  // What a person reads in session is drawn from a copy that marks the open
  // points they already went past; the checkpoint itself carries no mark.
  // Nor does it carry the choices still open at the run's last approval: a driver's copy lists them as notes (`toldOpen`).
  const past = seen ?? wentPast({ doc, runDir, recorded, byId, node, titles, display: current.display });
  const passed = lastApproval({ graph: current.drift ? null : graph, recorded, gate: node, options, inputs: inputsOf(doc), defaults: current.defaults, passing: autoContinued(workflowConfigOf(doc)) }) ? passedChoices(doc, titles) : [];
  // And the choices these steps' documents mark that could not be asked.
  // And, at the first checkpoint a person is asked, that git could not be read when the run started.
  const told = { passed, unasked: choicesNotAsked(doc, node, documentsOfRun(doc, runDir), byId), unread: baseUnreadAt({ doc, recorded, byId, node }) };
  const drawnFrom = checkpoint => withTold(told, withPast(checkpoint, past, closing, readAt(doc, node)));
  // Every form carries the panel an editor extension draws above the question,
  // whichever form was asked for: a gate may be asked from any of them. The
  // panel is display only, so one that cannot be built costs the brief nothing.
  let panel = null;
  try {
    panel = panelFor(node, drawnFrom(checkpointOf()), runDir, Object.hasOwn(titles ?? {}, node) ? titles[node] : null, earlierOpen(doc, recorded, own), closing.entries.filter(entry => entry.beside).map(entry => entry.id));
  } catch {
    panel = null;
  }
  if (form === 'oneline') return { ok: true, text: onelineText(), panel, errors: [], warnings };

  if (form === 'plain') {
    // Several continues: one line each, named by the option's label as the
    // picker shows it, so the line and the option read alike.
    const labelOfOption = id => checkpointOf().options.find(option => option.id === id)?.label ?? id;
    const next = !walked ? [NEXT_UNKNOWN]
      : several ? [...walks].map(([id, each]) => readableNext(each, titles, gateId).replace(/^Next:/, `Next (${lowered(labelOfOption(id))}):`))
        : [readableNext(walked, titles, gateId)];
    const spent = revisions.spent && revisions.options.length ? CEILING_REACHED : '';
    next[next.length - 1] = `${next.at(-1)}${spent}`;
    const review = reviewLine(doc, runDir, ids, byId, drawn, subject, kept);
    const text = fit(closing, READABLE, [...(second?.lines ?? []), ...next, ...owedLine, ...(review ? [review] : [])], placeOf(doc, runDir), held);
    return { ok: true, text, panel, errors: [], warnings };
  }

  const checkpoint = checkpointOf();
  if (form === 'checkpoint') return { ok: true, checkpoint: toldOpen(checkpoint, told), panel, errors: [], warnings };
  if (form === 'request') {
    // A re-ask names the revise the operator chose without the note it needs,
    // so it must be one this checkpoint still offers.
    const asked = reask === null || reask === undefined ? null
      : checkpoint.options.find(option => option.id === reask && option.effect === 'revise') ?? null;
    if (reask !== null && reask !== undefined && asked === null) {
      const revises = checkpoint.options.filter(option => option.effect === 'revise').map(option => option.id);
      return refuse('gate-brief-reask-not-revise',
        `--reask=${reask} is not a revise option this gate offers (${revises.length ? revises.join(', ') : 'it offers none'}); `
        + 'correct the --reask argument to the revise the operator chose — no state write fixes this', warnings);
    }
    const request = requestOf(toldOpen(checkpoint, told), onelineText().trimEnd(), asked, saidToDriver({ choices, explanations }));
    const policy = policyOf();
    for (const message of policy.warnings) warnings.push({ code: 'policy-refused', message });
    if (policy.ceiling !== null) request.ceiling = policy.ceiling;
    if (policy.matches && policy.triage !== null) request.triage = policy.triage;
    else if (!policy.matches && (policy.triage !== null || policy.approves.length > 0)) {
      warnings.push({ code: 'policy-hash-mismatch', message: `policy-hash-mismatch:${node}` });
    }
    return { ok: true, request, panel, errors: [], warnings };
  }
  const shape = each => (each.directions ? directionPicker(each, picker === 'plain' ? 'plain' : 'rich', directionTexts(revisions.spent, remarksOf(doc, node), revisions.reopens))
    : picker === 'plain' ? plainPicker(each) : richHeldPicker(each, options));
  // The plain profile's header titles a form property, which has no length
  // limit and shows a cut word as written: it takes the gate's own title, what
  // the question decides, never a step before it (the closing step's where the
  // definition titles no gate). A host whose header is a few words, as the
  // rich profile's chip is, takes the short header.
  const short = picker !== 'plain' || SHIPPED_HOST === 'codex' || SHIPPED_HOST === 'opencode';
  const header = short ? checkpoint.header : titleOf(titles, Object.hasOwn(titles ?? {}, node) ? node : closing.id);
  const read = drawnFrom(checkpoint);
  const asked = askedOf({ checkpoint: read, choices, picks, asking, explanation, picker, state, advised, withheld, passes: autoContinued(workflowConfigOf(doc)).includes(node), shape, header, warnings });
  return {
    ok: true,
    picker: asked,
    more_details: moreDetails(read),
    checkpoint: withTold(told, checkpoint),
    panel: panelOver(panel, asked, choices),
    errors: [],
    warnings,
  };
}

/**
 * The label each option of the gate `node` reads as when asked, by option id:
 * the checkpoint's, which the request and both pickers show — a bare
 * "Continue" completed with where it leads, a stop under a parent scoped to
 * it. `doc` is the run's state as the gate was asked from it. Null when the
 * gate cannot be briefed, so the caller keeps the definition's own labels.
 */
export function renderedLabels({ doc, runDir, node }) {
  try {
    const result = gateBrief({ state: path.join(runDir, 'orchestrator-state.yml'), doc, node, form: 'checkpoint', briefAnswered: true });
    if (!result.ok || !isPlainObject(result.checkpoint) || !Array.isArray(result.checkpoint.options)) return null;
    return new Map(result.checkpoint.options.map(option => [option.id, option.label]));
  } catch {
    return null;
  }
}

/**
 * The brief for a question set a running node asks inside itself: the
 * `kind: question` checkpoint, or the whole request a driver suspends on. Only
 * under a driver that carries question sets — anywhere else the node takes the
 * default its prose names — and only while the node is running, since a node
 * asks from inside its own work. The one exception is a dispatch: a node
 * carrying `dir:` waits while its worker runs elsewhere, and when the dispatch
 * closes out `partial` the waiting node asks what the close-out holds.
 */
function questionBrief({ doc, state, workflow, recorded, node, form, questions }) {
  const entry = entryOf(recorded, node);
  if (entry.kind === 'gate') {
    return refuse('gate-brief-not-askable',
      `--node=${node} is a gate, and a gate is asked from its own brief: run the verb again without --patch-file. Nothing was written`);
  }
  // Asked in session, a set needs no driver to carry it: `ask` renders it for
  // the session's own question tool.
  if (form !== 'ask' && !questionSets(doc)) {
    const driver = isPlainObject(doc.orchestrator?.driver) ? doc.orchestrator.driver : {};
    return refuse('gate-brief-questions-unsupported',
      `this run's driver (${JSON.stringify(driver.kind ?? 'terminal')}) does not carry question sets: only a cockpit driver whose features list question-sets does. `
      + 'Nothing was written. Ask in session when no driver is set; under any other driver take the default the node prose names and record it as a by: default decision');
  }
  const runDir = path.dirname(path.resolve(state));
  const current = reread(doc, workflow, runDir);
  const status = entry.status ?? 'pending';
  // A choice opened again is asked from its step, finished or not: those questions and no other.
  const open = openChoice(doc);
  const again = open !== null && open.node === node;
  if (!again && status !== 'running' && !(status === 'waiting' && dispatched(current, node))) {
    return refuse('gate-brief-not-askable',
      `--node=${node} is ${JSON.stringify(status)}, and only a running node asks a question inside itself, or a waiting node carrying dir: whose dispatch closed out partial. Nothing was written. `
      + 'Name the node that is asking; a node that has not started, or has ended, has nothing to ask');
  }
  const summaries = isPlainObject(doc.node_summaries) ? doc.node_summaries : {};
  const own = Object.hasOwn(summaries, node) && isPlainObject(summaries[node]) ? summaries[node] : {};
  // The round this request is: one past the rounds of this attempt already
  // answered. A follow-up past the last round is refused, so the node takes
  // each question's named default instead.
  const attempt = attemptOf(entry);
  const last = roundsAsked(own.decisions, attempt);
  const { spent, next: round } = roundsOf(doc, node, attempt) ?? { spent: last, next: last + 1 };
  if (!again && form !== 'ask' && spent >= ROUNDS_MAX) {
    return refuse('gate-brief-rounds-spent',
      `${node} has had ${ROUNDS_MAX} question sets answered in attempt ${attempt}, the first and ${ROUNDS_MAX - 1} follow-up rounds, and a node asks no more in one attempt. `
      + 'Nothing was written and nothing is asked. Take the default each of these questions names in its Without question sets line, record it as a by: default decision, and carry on with the node');
  }
  // What the classing write left to ask, when the run classes questions: the
  // request carries those ids and no other, and none at all is nothing to ask.
  const asking = !again && Array.isArray(own.asking) ? own.asking.map(String) : null;
  if (asking !== null && asking.length === 0) {
    return refuse('gate-brief-nothing-to-ask',
      `the writer settled every question ${node} sent it, so nothing is left to ask. Nothing was written and nothing is asked. `
      + 'Carry on with the node: the settled answers are on its summary');
  }
  const checked = checkSet(questions);
  if (!checked.ok) {
    const message = `the question set cannot be asked: ${checked.errors.join('; ')}. Nothing was written. Correct the question set in the patch file and run the verb again`;
    if (checked.code === QUESTION_SET_REFUSALS.triage) return refuse(QUESTION_SET_REFUSALS.triage, message);
    return refuse('gate-brief-questions-invalid', message);
  }
  let set = checked.set;
  if (again) {
    const words = new Map(open.choices.map(each => [each.choice, choiceKey(each.question)]));
    if (set.questions.length !== words.size || set.questions.some(question => words.get(question.id) !== choiceKey(question.question))) {
      return refuse('gate-brief-questions-invalid', `the run asks ${open.choices.map(each => `"${each.question}" (${each.choice})`).join(' and ')} again, and the set must hold exactly ${words.size === 1 ? 'that question under its id and in those words' : 'those questions, each under its id and in those words'}. `
        + 'Nothing was written. Correct the question set in the patch file and run the verb again');
    }
    set = { ...set, questions: set.questions.map(question => {
      const earlier = earlierOf(open, question.id);
      return earlier === null ? question : { ...question, earlier, why: [earlierLine(form === 'ask' ? { answer: earlier.answer } : earlier), question.why].filter(Boolean).join(' ') };
    }) };
  }
  if (asking !== null) {
    const ids = new Set(set.questions.map(question => question.id));
    const missing = asking.filter(id => !ids.has(id));
    if (missing.length) {
      return refuse('gate-brief-questions-invalid',
        `the writer left ${missing.join(', ')} to ask, and the question set in the patch file carries no question of ${missing.length === 1 ? 'that id' : 'those ids'}. `
        + 'Nothing was written. Send the same set the classing write classed');
    }
    set = { ...set, questions: set.questions.filter(question => asking.includes(question.id)) };
  }
  // A follow-up after a change asks again only what the change reopened: an
  // answered question of this attempt is asked only when `reopened` names it.
  // The list lives in the patch file alone and is never carried further.
  const reopened = Array.isArray(questions.reopened) ? questions.reopened.map(String) : null;
  const afterChange = !again && changedLastRound(own.decisions, attempt, last);
  if (reopened !== null) {
    const ids = new Set(checked.set.questions.map(question => question.id));
    const stray = reopened.filter(id => !ids.has(id));
    if (stray.length) {
      return refuse('gate-brief-questions-invalid',
        `reopened names ${stray.join(', ')}, which ${stray.length === 1 ? 'is' : 'are'} no question of this set. Nothing was written. `
        + 'List under reopened only the ids of questions the set asks, and run the verb again');
    }
    if (!afterChange) {
      return refuse('gate-brief-questions-invalid',
        `the set lists reopened questions, and no change was answered in ${node}'s last round: only a follow-up after a change lists reopened questions. `
        + 'Nothing was written. Drop reopened from the patch file and run the verb again');
    }
  }
  if (afterChange) {
    const answered = answeredIds(own.decisions, attempt);
    const listed = new Set(reopened ?? []);
    const stale = set.questions.map(question => question.id).filter(id => answered.has(id) && !listed.has(id));
    if (stale.length) {
      return refuse('gate-brief-not-reopened',
        `${node}'s follow-up after a change asks ${stale.join(', ')} again, already answered in attempt ${attempt}, and the set does not list ${stale.length === 1 ? 'it' : 'them'} under reopened. `
        + 'Nothing was written and nothing is asked. Drop those questions from the set, or list under reopened each one the change reopened, and run the verb again');
    }
  }
  // The change the request offers, read from the words on the prose's With
  // question sets lines and nothing else; never on the last round.
  const rework = !again && spent + 1 < ROUNDS_MAX ? changeOffer(set.questions.map(question => question.id), node, doc, runDir) : null;
  // Options of one question that open alike are asked as written, with a
  // warning: wording is guidance, never a refusal.
  const warnings = sharedOpenings(set.questions).map(message => ({ code: 'option-openings-shared', message }));
  // A question marked for the technical person keeps the mark only where it
  // may: a set a driver carries routes by it, so there it needs the reader's
  // agreement; asked in session it only says what kind of choice this is.
  const marked = addressed(set.questions, { routes: form !== 'ask' });
  warnings.push(...marked.warnings.map(message => ({ code: 'question-addressee-dropped', message })));
  set = { ...set, questions: marked.questions };
  // Each question's evidence, cites and sketches checked against the disk: a
  // path, a cite or a sketch that cannot be kept is dropped with a warning,
  // and never keeps the question from being asked.
  set = {
    ...set,
    questions: set.questions.map(({ evidence: raw, cites: rawCites, sketches: rawSketches, gallery: rawGallery, ...question }) => {
      const checked = checkEvidence(raw, { runDir, where: question.id });
      warnings.push(...checked.warnings.map(message => ({ code: 'question-evidence-dropped', message })));
      const cited = checkCites(rawCites, { runDir, where: question.id });
      warnings.push(...cited.warnings.map(message => ({ code: 'question-cite-dropped', message })));
      const drawn = checkSketches(rawSketches, rawGallery, { runDir, where: question.id, options: question.options.map(option => option.id) });
      warnings.push(...drawn.warnings.map(message => ({ code: 'question-sketch-dropped', message })));
      return { ...question, ...evidenceKey(checked.paths), ...citesKey(cited.cites), ...sketchKeys(drawn) };
    }),
  };
  const { display } = current;
  const order = frozenIds(recorded);
  const title = titleOf(display.titles, node);
  const checkpoint = questionCheckpoint({
    set,
    // What the person asked to change in the round before this one, with the step's replies.
    asked: askedKeys(askedInSet(doc, node)),
    node,
    title,
    header: headerOf(display, node),
    progress: { node: order.indexOf(node) + 1, nodes_total: order.length },
    run: { dir: runDir, dashboard: hasViewer(doc, runDir) ? path.join(runDir, 'dashboard.html') : null },
  });
  // In session the set is the question tool's call and nothing else: no
  // panel, since no request waits on a driver while the session asks it. On
  // Codex the call carries labels only, so its label map goes beside it, and
  // a page longer than the tool takes is the node's to split.
  if (form === 'ask' && SHIPPED_HOST === 'codex') {
    const count = codexQuestionCount(checkpoint.questions);
    if (count > CODEX_ASK.questions || (checkpoint.questions.length > 1 && checkpoint.questions.some(question => question.multi_select))) {
      return refuse('gate-brief-page-oversized',
        `this page is ${count} questions to Codex's question tool, which takes at most three questions to a call — a multi-select counted as one question per option, since each becomes a yes-or-no question — and a multi-select alone on its page. `
        + 'Nothing was written and the patch file is kept. Page the set: write at most three questions to the patch file and ask them with --ask, then the next page the same way, '
        + 'a multi-select alone on its page with at most three of its options and its id unchanged, until every question is asked', warnings);
    }
    const { call, labels } = codexSetForm(checkpoint);
    return { ok: true, ask: call, labels, panel: null, errors: [], warnings };
  }
  // On the Antigravity CLI the call carries labels only too, with no limit on
  // its questions: the label map goes beside it, and the set is never paged.
  if (form === 'ask' && SHIPPED_HOST === 'agy') {
    const { call, labels } = agySetForm(checkpoint);
    return { ok: true, ask: call, labels, panel: null, errors: [], warnings };
  }
  // On opencode the call carries labels only too, so its label map goes
  // beside it; the tool limits no count, so the page is never refused.
  if (form === 'ask' && SHIPPED_HOST === 'opencode') {
    const { call, labels } = opencodeSetForm(checkpoint);
    return { ok: true, ask: call, labels, panel: null, errors: [], warnings };
  }
  if (form === 'ask') return { ok: true, ask: setForm(checkpoint, filledIds(checkpoint.questions, own.asked_triage)), panel: null, errors: [], warnings };
  // The panel a pending set shows: display only, as a gate's is, so one that
  // cannot be built costs the brief nothing. The asking node is running, so it
  // is the phase the status line names, counted the same way.
  let panel = null;
  try {
    const { index, total } = phaseOf(doc, display.titles);
    panel = { node, header: checkpoint.header, ...questionPanelOf(checkpoint, { title, position: index ? { index, total } : null }) };
  } catch {
    panel = null;
  }
  if (form === 'checkpoint') return { ok: true, checkpoint, panel, errors: [], warnings };
  return { ok: true, request: questionRequest(checkpoint, round, rework), panel, errors: [], warnings };
}

/**
 * Whether the highest answered round of `attempt` — `lastRound`, zero when
 * none — holds a change record (`isChangeRecord`) on the node's own decisions.
 */
export function changedLastRound(decisions, attempt, lastRound) {
  if (!Array.isArray(decisions) || lastRound < 1) return false;
  return decisions.some(item => isChangeRecord(item)
    && (attemptNumber(item) ?? 1) === attempt
    && (Number.isInteger(Number(item.round)) && Number(item.round) > 0 ? Number(item.round) : 1) === lastRound);
}

/** The question ids a person answered in `attempt` — an operator or host answer, a change record never one. */
export function answeredIds(decisions, attempt) {
  const ids = new Set();
  if (!Array.isArray(decisions)) return ids;
  for (const item of decisions) {
    if (!isPlainObject(item) || typeof item.question_id !== 'string' || isChangeRecord(item)) continue;
    if (decisionOf(item)?.by !== 'operator' && !isHostAnswer(item)) continue;
    if ((attemptNumber(item) ?? 1) === attempt) ids.add(item.question_id);
  }
  return ids;
}

/**
 * The change a request asking `ids` offers (`reworkOffer`). A choice still open
 * in the run that started this one is asked under its own name, which no step
 * declares, so it never takes the change from the step's own questions.
 */
function changeOffer(ids, node, doc, runDir) {
  const definition = definitionPathOf(doc, runDir);
  const whole = reworkOffer(ids, node, definition);
  if (whole !== null) return whole;
  const parents = new Set(openInParent(doc, runDir, { answered: true }).map(each => each.choice));
  return parents.size === 0 ? null : reworkOffer(ids.filter(id => !parents.has(id)), node, definition);
}

/**
 * The change a request asking `ids` offers, `{kind}` (`REQUEST_REWORK`), or
 * null. Each id is read as its declared id; every one must be a declared id
 * the prose marks `rework`, and all of one kind: `findings` for
 * `<node>-findings`, `decision-areas` for `convergence-decisions`, `questions`
 * for any other. A definition with no companion prose marks nothing.
 */
function reworkOffer(ids, node, definition) {
  const marked = declaredReworkIds(definition, node);
  if (marked.length === 0 || ids.length === 0) return null;
  const declared = declaredQuestionIds(definition, node);
  const kinds = new Set();
  for (const id of ids) {
    const own = declaredIdOf(id, declared);
    if (!marked.includes(own)) return null;
    kinds.add(own === `${node}-findings` ? REWORK_KINDS.findings : own === 'convergence-decisions' ? REWORK_KINDS.decisionAreas : REWORK_KINDS.questions);
  }
  return kinds.size === 1 ? { kind: [...kinds][0] } : null;
}

/**
 * Whether `node` is a dispatch in the run's resolved graph: a node carrying
 * `dir:`, read only while the definition still resolves to the frozen hash.
 */
function dispatched({ graph, drift }, node) {
  if (drift || !graph) return false;
  const entry = (graph.nodes ?? []).find(each => each.id === node);
  return typeof entry?.dir === 'string' && entry.dir !== '';
}

/** The reserved closing checkpoint's header, as every surface but the rich picker's chip shows it. */
const HELD_HEADER = 'Held for approval';

/** Its header on the rich picker, whose chip takes `HEADER_MAX` characters. */
const HELD_CHIP = 'Held choices';

/** Its one question. */
const HELD_ASK = 'Approve the choices held for you, and finish the run?';

/** What its stop does, where the shared wording would say less. */
const HELD_STOP = 'Ends the run here; the held choices stay unapproved.';

/** The revises the rich picker lists beside continue and stop: its four slots, less those two. */
const HELD_RICH_REVISES = 2;

/** Its *Done* line when no node since the last checkpoint carries a summary. */
const NOTHING_SINCE = 'Nothing recorded since the last checkpoint.';

/** The plain brief of `held-approval` when no choice waits for approval: the run closes as usual. */
export const NOTHING_HELD = 'Nothing is held for approval, so the run closes as usual: write the closing patch, '
  + 'publish the close-out when the run is dispatched, and run run-complete.';

/**
 * The brief for `HELD_APPROVAL`, the checkpoint a run raises before it closes
 * while choices are held for a person's approval. It is never a node of the
 * frozen graph, so nothing here reads a definition's gate: the options are the
 * engine's own (`heldApprovalOptions`) — approve and finish, a revise for each
 * node that holds a choice, stop — and the stretch is every node recorded
 * since the last checkpoint answered.
 *
 * Askable only when the run owes nothing else — or owes only a running node no
 * frozen node needs, the closing node while it runs (`heldApprovalBlockers`)
 * — or, while a held question with no choice yet waits, before the next
 * checkpoint when that one cannot revise its step (`heldApprovalBefore`). Two
 * refusals: `gate-brief-nothing-held`, when no choice waits, and
 * `gate-brief-not-askable`, naming what is still owed. With no choice waiting
 * the plain form is no refusal: it prints `NOTHING_HELD` alone, exit 0, since
 * that is how every closing step finds it; the other forms refuse.
 *
 * While a question with no choice yet waits, continue is not offered: the
 * revise of its step is recommended, its suggestions opening with the note
 * that asks for the choice.
 *
 * Every form a gate's brief has, from the same checkpoint: its progress is the
 * frozen gates' count plus one, it leads to the end of the run, and it
 * approves nothing by policy. The rich picker has four slots, so with more
 * than two nodes holding choices it lists continue, the revises nearest the
 * end and stop, and its question names the rest.
 */
function heldApprovalBrief({ doc, state, workflow, recorded, form, picker, reask, asking, explanation, explanations }) {
  if (!outstandingHeld(doc).length) {
    // The plain form is what every closing step runs, and nothing held is its
    // usual answer: one line, no refusal. The other forms have nothing to
    // render or request, and refuse.
    if (form === 'plain') return { ok: true, text: NOTHING_HELD, more_details: NOTHING_HELD, closes: true, panel: null, errors: [], warnings: [] };
    return refuse('gate-brief-nothing-held',
      'Nothing is held for approval. Nothing was written. Write the closing patch, '
      + 'publish the close-out when the run is dispatched, and run run-complete');
  }
  const runDir = path.dirname(path.resolve(state));
  const { owed } = atClose({ doc, runDir });
  // Raised early, before a checkpoint that cannot revise the step holding a
  // question with no choice yet; otherwise once nothing else is owed.
  const before = heldApprovalBefore({ doc, runDir, owed });
  const blockers = before === null ? heldApprovalBlockers(doc, owed) : [];
  if (blockers.length) {
    return refuse('gate-brief-not-askable',
      `--node=${HELD_APPROVAL} is asked once nothing but the running closing node is left — or, while a held question has no choice yet, `
      + `before a checkpoint that cannot revise its step — and ${andList(blockers)} `
      + `${blockers.length === 1 ? 'is' : 'are'} still owed. Nothing was written. Finish ${blockers.length === 1 ? 'it' : 'them'} first, `
      + 'then ask it from the closing node, before its closing patch');
  }

  const current = reread(doc, workflow, runDir);
  const held = heldOf(doc, current.display.titles);
  const warnings = [];
  if (current.drift) {
    warnings.push({
      code: 'gate-brief-graph-drift',
      message: `gate-brief-graph-drift: ${digest(workflow.graph_hash) ?? 'none recorded'} vs ${current.digest ?? 'unresolvable'} — the Next line is unknown${driftClause(workflow)}`,
    });
  }
  const byId = new Map((current.graph?.nodes ?? []).map(entry => [entry.id, entry]));
  const { titles } = current.display;
  const order = frozenIds(recorded);
  const gateId = id => isGate(recorded, byId, id);

  // The stretch: every node recorded since the last checkpoint answered.
  const answered = order.filter(id => gateId(id) && entryOf(recorded, id).status === 'completed').at(-1);
  const since = answered === undefined ? order : order.slice(order.indexOf(answered) + 1);
  const ids = since.filter(id => !gateId(id) && (entryOf(recorded, id).status ?? 'pending') !== 'pending');
  const closing = withBeside(doc, closingShown(withoutLeftOpen(doc, (ids.length ? weighed(closingStretch(doc, recorded, ids, [], titles, true)) : null) ?? {
    id: HELD_APPROVAL,
    entries: [{ id: HELD_APPROVAL, summary: NOTHING_SINCE, headline: null, fixes: [], decisions: [], risks: [], skipped: true }],
    sections: [{ title: null, text: NOTHING_SINCE }],
    fixes: [],
    decisions: [],
    risks: [],
  }), { doc, runDir }), { recorded, titles });

  // The options, and what each revise re-runs: its node and every frozen node
  // whose needs reach it, in frozen order.
  const derived = heldApprovalOptions(doc);
  const open = held.filter(entry => entry.no_choice === true);
  const labels = Object.fromEntries(derived.options.map(option => [option.id, heldApprovalLabel(option.id, id => lowered(titleOf(titles, id)))]));
  const options = Object.fromEntries(derived.options.map(option => [option.id, option.effect === 'revise' ? { effect: 'revise', reruns: option.reruns } : { effect: option.effect }]));
  const edges = order.map(id => ({ id, needs: needsOf(recorded, byId, id) }));
  const sources = summarySources(doc);
  const picks = answersAt(doc, HELD_APPROVAL, byId);
  const revisions = {
    revision: derived.revision,
    spent: derived.spent,
    options: derived.options.filter(option => option.effect === 'revise').map(option => {
      const reach = downstreamOf(edges, option.reruns);
      const work = order.filter(id => (id === option.reruns || reach.has(id)) && !gateId(id));
      // A revise of a step holding a question with no choice yet asks for that choice first.
      const choosing = open.filter(entry => entry.node === option.reruns).map(choiceSuggestion);
      return {
        id: option.id,
        reruns: option.reruns,
        work,
        history: revisedSoFar(derived.revision),
        description: `${optionOutcome(current.display, HELD_APPROVAL, option.id, 'revise')}${revisedSoFar(derived.revision)}`,
        suggestions: [...choosing, ...redoSuggestions(picks, option.id), ...suggestionsFor(doc, sources, [...work].reverse(), recorded, titles)].slice(0, SUGGESTIONS_MAX),
      };
    }),
  };

  // Its own recommendation stands unless a point to settle first or a product
  // choice is open, or a pick contradicts finished work, where the rules of any gate's are followed.
  const pressing = settleFirst(closing.risks);
  const choices = choicesAt(doc, HELD_APPROVAL, byId);
  const unasked = unaskedExplained({ doc, node: HELD_APPROVAL, choices, explanations });
  if (unasked !== null) return refuse('state-choice-unknown', unasked, warnings);
  const settling = open.length ? {
    option: derived.recommended,
    reason: `${heldQuestions(open)} ${open.length === 1 ? 'has' : 'have'} no choice yet: revise ${open.length === 1 ? 'its step' : 'their steps'} with the choice in your note`,
  } : null;
  const leaning = leaningOf({ choices, picks, revisions, settling, advised: null, withheld: pressing });
  const led = leaning.settling === null && (leaning.advised !== null || leaning.withheld !== null);
  const recommended = asking === 'past' && choices.length ? null : led ? recommend(options, closing.risks, null, leaning.advised, leaning.withheld) : derived.recommended;

  // Raised before a checkpoint, it leads there; at the close, to the end of the run.
  const walked = { ok: true, next: before, skipped: [], waiting: [] };
  const display = { ...current.display, option_labels: { ...current.display.option_labels, [HELD_APPROVAL]: labels } };
  // Raised mid-run, before a checkpoint, it is asked by that checkpoint, not as the run's end.
  const ask = before === null ? HELD_ASK
    : `Held questions need your choice before ${lowered(titleOf(titles, before))}. Revise the step that holds them, with your choice in the note?`;
  const built = buildCheckpoint({
    doc, runDir, node: HELD_APPROVAL, recorded, byId, titles, display, closing, ids, gateNode: { ask }, options, walked,
    recommended, revisions, gateId, held, approves: [], choices, picks, ...leaning,
  });
  const reason = led ? built.recommended.reason
    : settling !== null ? settling.reason
      : `${held.length} ${held.length === 1 ? 'choice waits' : 'choices wait'} for your approval`;
  const gates = order.filter(gateId).length + 1;
  const checkpoint = {
    ...built,
    header: HELD_HEADER,
    progress: { ...built.progress, checkpoint: gates, checkpoints_max: gates },
    recommended: { ...built.recommended, option: recommended, reason },
    options: built.options.map(option => (option.effect === 'stop' ? { ...option, consequence: HELD_STOP, not_run: { next: null, remaining: 0 } } : option)),
  };

  // Asked at the run's close it is the last approval; raised before a checkpoint, it is not.
  // What could not be asked is told by the checkpoint that closes the step; at the run's close there is none after this.
  const told = before === null ? { passed: passedChoices(doc, titles), unasked: choicesNotAsked(doc, HELD_APPROVAL, documentsOfRun(doc, runDir)) } : { passed: [], unasked: [] };
  const read = withTold(told, withPast(checkpoint, new Set(), closing, readAt(doc, HELD_APPROVAL)));

  let panel = null;
  try {
    panel = panelFor(HELD_APPROVAL, read, runDir);
  } catch {
    panel = null;
  }
  if (form === 'oneline') return { ok: true, text: fit(closing, DRIVEN, [], placeOf(doc, runDir), held), panel, errors: [], warnings };
  if (form === 'plain') {
    const review = reviewLine(doc, runDir, ids, byId);
    const tail = [`${readableNext(walked, titles, gateId)}${derived.spent ? CEILING_REACHED : ''}`, ...(review ? [review] : [])];
    return { ok: true, text: fit(closing, READABLE, tail, placeOf(doc, runDir), held), panel, errors: [], warnings };
  }
  if (form === 'checkpoint') return { ok: true, checkpoint: toldOpen(checkpoint, told), panel, errors: [], warnings };
  if (form === 'request') {
    const asked = reask === null || reask === undefined ? null
      : checkpoint.options.find(option => option.id === reask && option.effect === 'revise') ?? null;
    if (reask !== null && reask !== undefined && asked === null) {
      const revises = checkpoint.options.filter(option => option.effect === 'revise').map(option => option.id);
      return refuse('gate-brief-reask-not-revise',
        `--reask=${reask} is not a revise option this checkpoint offers (${revises.length ? revises.join(', ') : 'it offers none'}); `
        + 'correct the --reask argument to the revise the operator chose — no state write fixes this', warnings);
    }
    const oneline = fit(closing, DRIVEN, [], placeOf(doc, runDir), held);
    const request = requestOf(toldOpen(checkpoint, told), oneline.trimEnd(), asked, saidToDriver({ choices, explanations }));
    const { policy, hash, warnings: refused } = loadPolicy();
    for (const message of refused) warnings.push({ code: 'policy-refused', message });
    const ceiling = effectiveCeiling({ orchestrator: doc.orchestrator, policy, policyHash: hash });
    if (ceiling !== null) request.ceiling = ceiling;
    return { ok: true, request, panel, errors: [], warnings };
  }
  const shape = each => {
    if (picker === 'plain') return plainPicker(each);
    // Four slots: continue when offered, the revises nearest the end, stop; the question names the rest.
    const revises = each.options.filter(option => option.effect === 'revise');
    const room = HELD_RICH_REVISES + (each.options.some(option => option.effect === 'continue') ? 0 : 1);
    // The recommended revise is always among them.
    const chosen = revises.find(option => option.recommended);
    let listed = revises.slice(-room);
    if (chosen && !listed.includes(chosen)) listed = [chosen, ...listed.slice(1)];
    const rest = revises.filter(option => !listed.includes(option));
    return richPicker({ ...each, options: each.options.filter(option => option.effect !== 'revise' || listed.includes(option)) }, { also: alsoOffered(rest) });
  };
  // The closing checkpoint reads no step's advice and never passes by itself.
  const asked = askedOf({ checkpoint: read, choices, picks, asking, explanation, picker, state, withheld: pressing, shape, header: picker === 'plain' ? HELD_HEADER : HELD_CHIP, warnings });
  return {
    ok: true,
    picker: asked,
    more_details: moreDetails(read),
    checkpoint: read,
    panel: panelOver(panel, asked, choices),
    errors: [],
    warnings,
  };
}

/**
 * The picker a checkpoint is asked with, as `pickerWith` returns it: the first
 * unanswered choice's question, or the checkpoint's own, which `shape` draws
 * under `header`. With no choice open it is the checkpoint's, whatever the
 * flag. While one is, the choice is asked unless a stop is recommended, where
 * the checkpoint is asked and each way on leads to the choice. `asking` is the
 * `--choices` flag: `ask` and `explained` ask the choice even there, and `past`
 * asks the checkpoint with every choice staying open, its ways on recorded. An
 * explanation the question has no room for is named in `warnings`, to the
 * session alone: the picker carries nothing of it.
 */
function askedOf({ checkpoint, choices, picks, asking, explanation, picker, state, advised = null, withheld = null, passes = false, shape, header, warnings }) {
  const filled = !settlesProduct(checkpoint);
  if (!choices.length) return pickerWith(picker, shape(checkpoint), header, { filled });
  const ask = `gate-brief ${gateTarget(state, checkpoint.node)} --ask${picker === 'rich' ? ' --picker=rich' : ''}`;
  if (asking === 'past') {
    // Asked again with the full brief, the question still goes past the choices.
    const shaped = shape({ ...checkpoint, past_choices: true });
    const call = `${ask} --details --choices=past`;
    return pickerWith(picker, { ...shaped, options: shaped.options.map(option => (option.details ? { ...option, call } : option)), details_call: call }, header, { filled });
  }
  if (asking === null && checkpoint.options.some(option => option.recommended && option.effect === 'stop')) {
    const on = new Set(checkpoint.options.filter(option => option.effect === 'continue').map(option => option.id));
    const held = row => (on.has(row.option ?? row.id) ? { ...row, asks_first: `${ask} --choices=ask` } : row);
    const shaped = shape(checkpoint);
    return pickerWith(picker, {
      ...shaped, options: shaped.options.map(held), ...(shaped.directions ? { directions: { ...shaped.directions, named: shaped.directions.named.map(held) } } : {}),
    }, header, { filled });
  }
  const patch = patchFileIn(state);
  const { shortened, ...shaped } = choicePicker(checkpoint, picker, {
    choices, codex: picker === 'plain' && SHIPPED_HOST === 'codex', advised, withheld, explanation, passes,
    past: `${ask} --choices=past`, explained: `${ask} --choices=explained --patch-file=${patch}`,
  });
  if (shortened !== undefined) {
    warnings.push({
      code: 'explanation-shortened',
      message: `explanation-shortened: the question shows ${shortened} of your explanation and does not say so; `
        + 'to show all of it, write a shorter explanation to the patch file and run this call again before you ask',
    });
  }
  return pickerWith(picker, shaped, openChoiceHeader(choices[0].question, picks.map(pick => pick.question)));
}

/**
 * Whether going on at this checkpoint decides what the product does: it picks
 * a direction, approves choices held for the person, or confirms stories. Its
 * form then opens with no answer filled in, the recommended one still marked.
 */
function settlesProduct(checkpoint) {
  return Boolean(checkpoint.directions) || (checkpoint.held ?? []).length > 0 || storiesOf(checkpoint).length > 0;
}

/**
 * The questions of a set whose form opens with the default filled in: only
 * those known to be no product choice — kept as `addressee: technical`, or
 * classed below a choice by the state writer (the node's `asked_triage`) and
 * not worded as one. A question nothing tells apart opens empty, and so does
 * one whose own `default` the step set: that says what a non-answer takes,
 * which the request still carries, not what a person is about to accept.
 */
function filledIds(questions, askedTriage) {
  const classes = isPlainObject(askedTriage) ? askedTriage : {};
  const below = id => Object.hasOwn(classes, id) && CLASSED_BELOW_CHOICE.includes(classes[id]?.class);
  return new Set(questions.filter(question => question.addressee === 'technical' || (below(question.id) && !choiceWorded(question))).map(question => question.id));
}

/** The triage classes that leave a question no choice of the person's. */
const CLASSED_BELOW_CHOICE = ['decide-alone', 'record'];

/** The run's one patch file, beside its state, as a shell reads its path. */
function patchFileIn(state) {
  return shellPath(path.join(path.dirname(path.resolve(state)), '.state-patch.json'));
}

/** The panel over the question that is asked: an extension finds it by that question, which an open choice changes. */
function panelOver(panel, asked, choices) {
  return panel !== null && choices.length && asked.picker === 'rich' ? { ...panel, question: asked.question } : panel;
}

/**
 * The picker as returned: its profile, then — on the plain profile — the form
 * the asking tool takes as it stands, then its fields under their header. On
 * a Codex build the plain profile's form is the call Codex's question tool
 * takes, with its label map beside it, and on an Antigravity CLI build the
 * call of its own question tool, likewise. `filled` false leaves the form's
 * answer empty (`settlesProduct`).
 */
function pickerWith(picker, shaped, header, { filled = true } = {}) {
  const fields = { ...shaped, header };
  if (picker === 'plain' && SHIPPED_HOST === 'codex') {
    const { call, labels } = codexGateForm(fields);
    return { picker, form: call, labels, ...fields };
  }
  if (picker === 'plain' && SHIPPED_HOST === 'agy') {
    const { call, labels } = agyGateForm(fields);
    return { picker, form: call, labels, ...fields };
  }
  if (picker === 'plain' && SHIPPED_HOST === 'opencode') {
    const { call, labels } = opencodeGateForm(fields);
    return { picker, form: call, labels, ...fields };
  }
  return picker === 'plain' ? { picker, form: formOf(fields, { filled }), ...fields } : { picker, ...fields };
}

/** The options the rich picker has room for. */
const RICH_SLOTS = 4;

/**
 * The note a clickable round sends for one direction: its title and its id,
 * so the drawing step knows which direction to make clickable.
 */
function clickableNote(direction) {
  return `${clickableRow(direction.title)}: direction ${direction.id}`;
}

/**
 * The remarks the gate `node` holds, in order: the words of each decision item
 * `{decision, remark: true}` the writer kept while the gate stayed open.
 */
function remarksOf(doc, node) {
  const summaries = isPlainObject(doc.node_summaries) ? doc.node_summaries : {};
  const own = Object.hasOwn(summaries, node) && isPlainObject(summaries[node]) ? summaries[node] : {};
  return (Array.isArray(own.decisions) ? own.decisions : [])
    .filter(item => isPlainObject(item) && item.remark === true && typeof item.decision === 'string' && item.decision.trim() !== '')
    .map(item => item.decision.trim());
}

/** The fixed words a direction picker adds, from the areas module, whether the gate's revises are spent, the remarks it holds and the revises that reopen a skipped checkpoint. */
function directionTexts(spent, remarks = [], reopens = []) {
  return {
    more_note: MORE_NOTE,
    clickable_line: CLICKABLE_LINE,
    clickable_other_line: CLICKABLE_OTHER_LINE,
    comment_line: COMMENT_LINE,
    ceiling_line: CEILING_LINE,
    clickable: clickableRow,
    clickable_note: clickableNote,
    spent,
    remarks,
    reopens,
  };
}

/**
 * The checkpoint of a marking gate with its directions (`directionsOf`): the
 * declared block, its `roles` holding only the rounds this checkpoint still
 * offers — `mark` alone at the revise ceiling — and each drawing round's
 * suggestions: the `more` round its fixed note, so a driver's answer with no
 * note takes it; the clickable round one note a drawn direction that has no
 * clickable page yet, up to `SUGGESTIONS_MAX`; the comment round none, its
 * note the person's words. A clickable or comment round with nothing drawn is
 * no option, nor is a clickable round once every drawn direction has its page.
 * Any other checkpoint as it is.
 */
function withDirections(checkpoint, found, gateNode, display = {}) {
  if (found === null) return checkpoint;
  const turns = turnOptionsOf(gateNode);
  const offered = new Set(checkpoint.options.map(option => option.id));
  const drawn = found.list.filter(direction => direction.screens);
  const still = drawn.filter(direction => !direction.clickable);
  const roles = Object.fromEntries(Object.entries(found.roles).filter(([role, id]) => role === 'mark' || (offered.has(id) && (role !== 'clickable' || still.length > 0))));
  const unoffered = new Set([turns.clickable, turns.comment].filter(id => id && !Object.values(roles).includes(id)));
  const options = checkpoint.options.filter(option => !unoffered.has(option.id)).map(option => {
    if (option.id === roles.more) {
      // A drawing round asks no note, and its outcome says so.
      const outcome = optionOutcome(display, checkpoint.node, option.id, 'revise', { note: false });
      const rest = typeof option.consequence === 'string' && typeof option.outcome === 'string' ? option.consequence.slice(option.outcome.length) : '';
      return { ...option, outcome, consequence: `${outcome}${rest}`, suggestions: [{ label: MORE_NOTE, description: MORE_NOTE, note: MORE_NOTE, recommended: false }] };
    }
    if (option.id === roles.clickable) {
      return { ...option, suggestions: still.slice(0, SUGGESTIONS_MAX).map(direction => ({ label: clickableRow(direction.title), description: direction.line, note: clickableNote(direction), recommended: false })) };
    }
    if (option.id === roles.comment) return { ...option, suggestions: [] };
    return option;
  });
  const block = { ...found.block, roles };
  // The block goes after `approves`, where the checkpoint's declared keys place it.
  return Object.fromEntries(Object.entries({ ...checkpoint, options }).flatMap(([key, value]) => (key === 'approves' ? [[key, value], ['directions', block]] : [[key, value]])));
}

/**
 * A list of screens as one phrase of a *Done* sentence: every name while the
 * names joined fit within `HEADLINE_MAX` characters, and otherwise as many as
 * fit (one at the least) followed by the rest counted.
 */
function fewNamed(names) {
  if (andList(names).length <= HEADLINE_MAX) return andList(names);
  let named = 1;
  while (named + 1 < names.length && andList([...names.slice(0, named + 1), `${names.length - named - 1} more`]).length <= HEADLINE_MAX) named += 1;
  return andList([...names.slice(0, named), `${names.length - named} more`]);
}

/** What the gate's last drawing round produced (`lastRoundOf`), as the *Done* sentence of the question asked again. */
function roundHeadline({ clickable, added, redrawn }) {
  const said = [];
  if (clickable !== null) said.push(`${clickable.title} is now a page you can click through: open ${clickable.page}`);
  if (clickable !== null && clickable.differs.length) {
    said.push(`${clickable.differs.length === 1 ? 'Screen that differs' : 'Screens that differ'} from ${clickable.from}: ${fewNamed(clickable.differs)}`);
  }
  if (added.length) said.push(`${added.length === 1 ? 'A new direction joins' : `${added.length} new directions join`} the list: ${andList(added)}`);
  if (redrawn.length) said.push(`Drawn again for your comment: ${fewNamed(redrawn.map(each => `${each.screen} in ${each.direction}`))}`);
  return said.map(each => `${each}.`).join(' ');
}

/**
 * The stretch of a gate asked again after a drawing round, led by the step
 * that drew it: its entry first, headed by what the round produced
 * (`roundHeadline`), so every form opens on it and the summary under it is the
 * drawing's. The step before it wrote its own words for an earlier asking, or
 * before the drawing, and reads after. The drawing step's entry is always
 * there: the gate is not asked until the step completed with its summary.
 */
function ledByRound(closing, round, titles) {
  const lead = closing.entries.find(entry => entry.id === round.drawer && !entry.skipped);
  if (lead === undefined) return closing;
  const headline = roundHeadline(round);
  const entries = [{ ...lead, headline }, ...closing.entries.filter(entry => entry !== lead)];
  const text = entry => (entry.id === lead.id ? `${headline} ${entry.summary}` : entry.summary);
  return {
    ...closing,
    id: lead.id,
    entries,
    sections: entries.map(entry => ({ title: entries.length === 1 ? null : titleOf(titles, entry.id), text: text(entry) })),
  };
}

/**
 * The drawn pages a marking gate is asked about, as `reviewFiles` takes them
 * in place of the files its drawing step registered: `{folder, entries}`, the
 * gallery of the version the directions are marked in, or an ASCII version's
 * document, then each direction's clickable page. The folder holds every
 * earlier version too, so naming it, or all of them, says nothing. Null when
 * nothing was drawn or no such page is on disk.
 */
function directionPages(found, runDir) {
  if (found === null || found.version === null) return null;
  const root = projectRootOf(runDir);
  const entry = (page, label) => ({ file: path.resolve(root, page), html: null, label, role: 'review' });
  const first = found.gallery ?? found.list.flatMap(each => each.screens ?? []).map(each => each.page.split('#')).find(parts => parts.length > 1)?.[0] ?? null;
  const entries = [
    ...(first === null ? [] : [entry(first, `The directions, ${found.version}`)]),
    ...found.list.filter(each => each.clickable).map(each => entry(each.clickable.page, `Clickable page: ${each.title}`)),
  ].filter(each => fs.existsSync(each.file));
  return entries.length ? { folder: found.folder, entries } : null;
}

/**
 * The `gate-brief-no-directions` message: the gate's areas file is missing,
 * stale or invalid, or holds no direction area. The way on is a revise that
 * re-runs the step writing the file, which checks it while it runs. `stretches`
 * holds only the revises the run froze and still offers (`reviseStretches`): a
 * run frozen before its definition declared directions has none that reaches
 * that step, so the ways on are then the ones outside this run's graph.
 */
function noDirections({ state, node, gateNode, byId, warning, stretches, drift }) {
  const producer = areasNeedOf(gateNode, byId) ?? 'the step that writes the decision areas';
  const { more } = turnOptionsOf(gateNode);
  const reaching = [...stretches].filter(([, stretch]) => stretch.has(producer)).map(([id]) => id);
  const revise = reaching.includes(more) ? more : reaching[0] ?? null;
  const anew = 'start a new run from its documents';
  const way = revise !== null
    ? `Run gate-revise ${gateTarget(state, node)} --option=${revise} first, its note asking for the direction area: it re-runs ${producer}, `
      + `which checks the file with area-brief --node=${producer} --check before it completes. That check answers only while ${producer} runs, never at this gate`
    : `No revise this run can take here re-runs ${producer}, so the file cannot gain its directions in this run. `
      + (drift ? `The definition changed since the run froze it: finish the run on the plugin version that started it, or ${anew}` : `To go on, ${anew}`);
  return `${warning} — the gate ${node} is asked from the directions its decision areas file holds, `
    + 'and the file is missing, stale or invalid, or holds no area marked directions. Nothing was written and nothing is asked. '
    + way;
}

/**
 * The rich picker of a frozen gate. Its four slots take the gate's own options
 * first; the revises offered for held choices fill the room left, nearest the
 * end, the recommended one always among them, and the question names the rest,
 * reached by typing. A gate whose own options are more than the slots — ways
 * on, a revise and a stop — names the excess the same way: its unrecommended
 * stops first, then, while the options still outnumber the slots, its
 * unrecommended revises, the last revise first. A continue and the recommended
 * option are never moved, so a recommended stop leaves a revise in the question.
 */
function richHeldPicker(checkpoint, options) {
  const own = id => isPlainObject(options) && Object.hasOwn(options, id);
  const mine = checkpoint.options.filter(option => own(option.id));
  const excess = mine.length - RICH_SLOTS;
  const spare = excess > 0 ? mine.filter(option => option.effect === 'stop' && !option.recommended).slice(-excess) : [];
  if (excess > spare.length) {
    const revises = mine.filter(option => option.effect === 'revise' && !option.recommended);
    spare.push(...revises.reverse().slice(0, excess - spare.length));
  }
  const held = checkpoint.options.filter(option => !own(option.id));
  const room = Math.max(0, RICH_SLOTS - (mine.length - spare.length));
  if (held.length <= room && !spare.length) return richPicker(checkpoint);
  const chosen = held.find(option => option.recommended);
  let listed = room ? held.slice(-room) : [];
  if (chosen && !listed.includes(chosen)) listed = [chosen, ...listed.slice(1)];
  const rest = [...held.filter(option => !listed.includes(option)), ...spare];
  return richPicker({ ...checkpoint, options: checkpoint.options.filter(option => (own(option.id) && !spare.includes(option)) || listed.includes(option)) }, { also: alsoOffered(rest) });
}

/** The sentence after the ask naming the options the four slots had no room for, '' when none. */
function alsoOffered(rest) {
  return rest.length ? `Also offered, not listed: ${rest.map(option => `${option.label} (${option.id})`).join(', ')}; name one to choose it.` : '';
}

/**
 * The pages the engine draws for this run, as absolute paths: every page its
 * definition and the project's configuration declare, a sub-run's included,
 * while its HTML output is on. Empty when that cannot be read.
 */
function drawnPages(doc, runDir) {
  if (!htmlOutput(doc)) return new Set();
  const nodes = isPlainObject(doc.workflow) && isPlainObject(doc.workflow.nodes) ? doc.workflow.nodes : {};
  const owed = owedPages({ companions: companionsOfRun(doc, runDir), nodes, ids: Object.keys(nodes), runDir, absences: sanctionedAbsences(doc) });
  return new Set(owed.map(page => page.html));
}

/** The mark a `Review:` line puts on a page older than its markdown. */
const STALE = '— stale, older than its markdown: regenerate it';

/** How many places the `Review:` line has: a file takes one, and so does a step kept with all its documents (`keptSteps`). */
const REVIEW_MAX = 3;

/**
 * The `Review:` line: the files the gate's closing nodes wrote, each with its
 * HTML page when that is on disk, marked stale when it is older than its
 * markdown and, for a page the engine draws, no longer reads as the draw gives
 * it — or null when there are none. The
 * dashboard is not named: the line reaches the question, where a full path is
 * hard to read, and the dashboard is already open in the browser. A file is
 * named only when it exists, by its path from the
 * project root, so the user can open it as printed. The registered artifacts
 * of a node's summary come first, then the declared output files it left out;
 * a node that registered none is read off the declared outputs of the
 * definition. A folder is named once, with a trailing
 * `/`, when none of its files is named on its own; a folder holding one file
 * is named as that file.
 */
function reviewLine(doc, runDir, ids, byId, drawn = null, subject = null, kept = []) {
  const files = reviewFiles(doc, runDir, ids, byId, drawn, subject, kept);
  if (!files.length) return null;
  const root = projectRootOf(runDir);
  // Written with `/` on every platform, as every other path the brief names.
  const shown = file => path.relative(root, file).split(path.sep).join('/') || file;
  // A companion beside its document is named by its file name alone: the
  // whole path again would spend the brief's budget on what the reader
  // already has in front of them.
  const companion = (file, html) => (path.dirname(html) === path.dirname(file) ? path.basename(html) : shown(html));
  // A page older than its document is said so, where the operator would open it.
  const page = (file, html, stale) => `${companion(file, html)}${stale ? ` ${STALE}` : ''}`;
  return `Review: ${files.map(({ file, html, folder, stale }) => (html ? `${shown(file)} (HTML: ${page(file, html, stale)})` : `${shown(file)}${folder ? '/' : ''}`)).join(', ')}`;
}

/**
 * The files a gate's closing nodes wrote that are on disk, at most
 * `REVIEW_MAX` and the primary ones first, as `{file, html, label, role}` with absolute paths. The
 * registered artifacts of a node's summary come first, then each declared
 * output file on disk it did not register, ranked after every registered one
 * and never a declared folder; a node that registered none is read off the
 * declared outputs of the definition. An artifact registered as evidence or a
 * log is no document to review.
 *
 * A registered or declared folder is one entry, `folder: true`, labelled as
 * registered or else by the count of the files in it: a step that drew its screens into a folder and
 * registered only the folder is what its gate approves, and naming nothing
 * left the operator a specification to read and no prototypes. A folder with
 * no file in it is not named, and neither is one holding a file the list
 * already names — that file is the more precise pointer. A folder holding one
 * file, or one markdown file and its page, is named as that file, with the
 * file's own page and the label the folder was registered with, never a
 * count: the document is what there is to open.
 *
 * When there are more files than the cap, a node's files inside one of its
 * declared output folders are named once, by that folder, with `folder: true`:
 * a step that drew four screens beside a specification otherwise lost two of
 * them to the cap, and every one of them is what the operator is asked about.
 *
 * A gate that closes a step which asked decision areas with sketches names the
 * sketches chosen (`chosenSketches`), never the folder they were drawn in: the
 * folder and its gallery give way, and one entry per chosen page follows the
 * documents, outside the cap, labelled with its area and alternative. A
 * marking gate names its directions' pages the same way, `drawn`
 * (`directionPages`).
 *
 * `kept` is the steps whose files come before the ranking (`keptSteps`), each
 * in one place of the cap: a step kept with `every` names all its documents
 * there, so one it registered for review is not cut by another step's
 * deliverable.
 */
function reviewFiles(doc, runDir, ids, byId, drawnDirections = null, subject = null, kept = []) {
  const isFile = file => {
    try {
      return fs.statSync(file).isFile();
    } catch {
      return false;
    }
  };
  const sources = artifactSources(doc);
  const files = [];
  const labelOf = label => (typeof label === 'string' && label !== '' ? label : null);
  // The pages the engine draws at every state write. One is written only when
  // its text changed, so being older than its markdown is no fault by itself:
  // it is stale only when it no longer reads as the draw gives it, which is
  // what a draw that failed leaves behind. A sub-run's page is the sub-run's to
  // draw and is never marked here. Any other page is stale by its age alone.
  const drawn = drawnPages(doc, runDir);
  const stale = (file, page) => isStalePage(file, page) && (!drawn.has(page) || pageCurrent({ doc, runDir, file }) === false);
  // A file's entry: the page it was registered with, else the one beside it.
  const entryOf = (id, file, html, label, role) => {
    const sibling = typeof html === 'string' && html !== '' ? path.resolve(runDir, html) : file.replace(/\.md$/, '.html');
    const page = sibling !== file && isFile(sibling) ? sibling : null;
    return {
      id,
      file,
      html: page,
      label: labelOf(label),
      role: typeof role === 'string' ? role : null,
      ...(page !== null && stale(file, page) ? { stale: true } : {}),
    };
  };
  const add = (id, relative, html, label = null, role = null, filesOnly = false) => {
    if (typeof relative !== 'string' || relative === '' || relative.includes('${')) return;
    if (role === 'evidence' || role === 'log') return;
    const file = path.resolve(runDir, relative);
    if (files.some(each => each.file === file)) return;
    if (filesOnly) {
      if (isFile(file)) files.push({ ...entryOf(id, file, html, label, role), declared: true });
      return;
    }
    if (!isFile(file)) {
      const held = filesIn(file);
      const sole = soleOf(held);
      if (held.length > 0) {
        files.push({
          id,
          file,
          html: null,
          label: labelOf(label) ?? folderLabel(file, held.length, runDir, byId.get(id)?.outputs?.artifacts),
          role: typeof role === 'string' ? role : null,
          folder: true,
          ...(labelOf(label) === null ? {} : { given: true }),
          // A folder holding one document is named by that document, below.
          ...(sole ? { only: () => entryOf(id, sole, html, label, role) } : {}),
        });
      }
      return;
    }
    files.push(entryOf(id, file, html, label, role));
  };
  for (const id of ids) {
    const registered = sources.flatMap(source => source(id));
    const declared = byId.get(id)?.outputs?.artifacts;
    if (registered.length) {
      for (const artifact of registered) add(id, artifact.path, artifact.html, artifact.label, artifact.role);
      // A declared file the summary left out is still the step's output, such
      // as the test suite's results: named after what was registered, never
      // a declared folder, which the summary's own entries stand for.
      if (isPlainObject(declared)) for (const relative of Object.values(declared)) add(id, relative, null, null, null, true);
      continue;
    }
    if (isPlainObject(declared)) for (const relative of Object.values(declared)) add(id, relative, null);
  }
  // A folder holding a file named on its own gives way to that file; the
  // folding below names the folder again when its files outnumber the list.
  const inside = (folder, file) => file.startsWith(`${folder}${path.sep}`);
  // The sketch folder gives way to the sketches chosen from it.
  const chosen = drawnDirections ?? chosenSketches(doc, runDir, ids, byId);
  const documents = chosen === null ? files : files.filter(each => each.file !== chosen.folder && !inside(chosen.folder, each.file));
  const named = documents.filter(each => !each.folder || !documents.some(other => !other.folder && inside(each.file, other.file)));
  // A folder left holding one document is that document, as a file alone in
  // its folder stays itself in the folding below; two folders holding the
  // same one name it once.
  const precise = [];
  for (const { only, ...each } of named) {
    const entry = only ? only() : each;
    if (!precise.some(other => other.file === entry.file)) precise.push(entry);
  }
  // A label a step gave a folder outlives the folding, whichever of its files stood in for it.
  const given = new Map(files.filter(each => each.given).map(each => [`${each.id}\0${each.file}`, each.label]));
  const listed = precise.length > REVIEW_MAX ? foldFolders(precise, runDir, byId, given) : precise;
  // When the cap bites, the deliverable wins: registration order put a brief
  // and a plan ahead of the report they led to. A file registered with no role
  // is the deliverable when its HTML page is beside it: a document owes its own
  // page only when it is what the phase produced, so a closing write that sent
  // no roles still names its report.
  const rank = file => (file.declared ? REVIEW_RANK.declared : REVIEW_RANK[file.role ?? (file.html ? 'primary' : 'other')] ?? REVIEW_RANK.other);
  const ranked = listed.map((file, index) => ({ file, index }))
    .sort((a, b) => rank(a.file) - rank(b.file) || a.index - b.index);
  // One place per kept step, then one per file left, in rank order.
  const places = kept.map(({ id, every }) => ranked.filter(each => each.file.id === id).slice(0, every ? undefined : 1)).filter(place => place.length);
  const placed = new Set(places.flat());
  const capped = [...places, ...ranked.filter(each => !placed.has(each)).map(each => [each])]
    .slice(0, REVIEW_MAX)
    .flat()
    .map(({ file: { id: _id, declared: _declared, given: _given, ...file } }) => file);
  if (chosen !== null) return [...capped.filter(each => !chosen.entries.some(page => page.file === each.file)), ...chosen.entries];
  return withSubjectFirst(capped, subject, runDir, isFile);
}

/**
 * `files` with the gate's subject first: its own entry moved up when the list
 * names it, else inserted, the list's last entry giving way when the cap of
 * `REVIEW_MAX` had no room. A folder subject leads as one entry; the files in
 * it that the list names stay after it.
 */
function withSubjectFirst(files, subject, runDir, isFile) {
  if (subject === null) return files;
  const folder = subject.path.endsWith('/');
  const file = path.resolve(runDir, folder ? subject.path.slice(0, -1) : subject.path);
  const own = files.find(each => each.file === file);
  if (own !== undefined) return [own, ...files.filter(each => each !== own)];
  const page = folder ? null : file.replace(/\.md$/, '.html');
  const entry = {
    file,
    html: page !== null && page !== file && isFile(page) ? page : null,
    label: null,
    role: 'primary',
    ...(folder ? { folder: true } : {}),
  };
  return [entry, ...files].slice(0, Math.max(REVIEW_MAX, 1));
}

/**
 * The subject of the gate `gate`, `{path, kind, node?, beside?}` or null: the definition's
 * own pick (`display.subjects`, a node of the stretch whose declared output is on
 * disk) first, else the first output kind a closing node declares
 * (`subjectOf`). The folder the chosen sketches came from is no subject: the
 * review list names the sketches, and the folder holds the rest too. A picked
 * subject's `beside` lists the other steps of the stretch the gate needs
 * directly, whose first entries the review list keeps after it.
 */
function subjectOfGate({ doc, runDir, display, gate, ids, byId }) {
  const picked = subjectByRef({ ref: subjectRefOf(display, gate), ids, byId, runDir });
  const needs = byId.get(gate)?.needs;
  const beside = picked === null || !Array.isArray(needs) ? [] : needs.filter(id => id !== picked.node && ids.includes(id));
  const named = picked === null || !beside.length ? picked : { ...picked, beside };
  const declared = named ?? subjectOf({ ids, byId, runDir });
  if (declared === null) return null;
  const sketched = chosenSketches(doc, runDir, ids, byId);
  return sketched !== null && path.resolve(runDir, declared.path) === sketched.folder ? null : declared;
}

/**
 * The steps whose files the review list of a gate keeps ahead of the ranking,
 * in order, as `[{id, every}]`. Beside a picked subject, each other step the
 * gate needs keeps its first entry: a gate that asks to approve the brief and
 * the screens names both. At a gate asked from its directions, the step that
 * wrote the directions leads with its first entry, and each other
 * step the gate needs directly keeps `every` document: such a gate needs a step
 * the directions do not come from only for what that step wrote.
 */
function keptSteps({ gateNode, subject, ids, byId }) {
  if (markingContinueOf(gateNode) === null) return (subject?.beside ?? []).map(id => ({ id, every: false }));
  const needs = (Array.isArray(gateNode.needs) ? gateNode.needs : []).filter(id => ids.includes(id));
  const lead = areasNeedOf(gateNode, byId);
  return [
    ...needs.filter(id => id === lead).map(id => ({ id, every: false })),
    ...needs.filter(id => id !== lead).map(id => ({ id, every: true })),
  ];
}

/**
 * The stretch led by the step that made the gate's subject, its entry first, when
 * that step closed with a summary and was not skipped: its headline is then the
 * *Done* line and the driven summary opens on it. Unchanged otherwise.
 */
function ledBySubject(closing, subject) {
  if (subject?.node === undefined || closing.id === subject.node) return closing;
  const lead = closing.entries.find(entry => entry.id === subject.node && !entry.skipped);
  if (lead === undefined) return closing;
  const entries = [lead, ...closing.entries.filter(entry => entry !== lead)];
  const sections = [closing.sections[closing.entries.indexOf(lead)], ...closing.sections.filter((_each, index) => closing.entries[index] !== lead)];
  return { ...closing, id: lead.id, entries, sections };
}

/** Between the names of the sketches one ASCII document holds, in its label. */
const SKETCH_JOIN = '; ';

/** What the label of a chosen sketch's phone version adds to that sketch's own. */
const PHONE_LABEL = ' (phone)';

/**
 * The sketches a gate asks about when a step it closes asked decision areas
 * with sketches — a step whose `with:` names a producer's `decision_areas` and
 * a literal `sketches` folder — as `{folder, entries}`, or null. `folder` is
 * that folder, absolute; `entries` are review entries, one per page, in the
 * areas' order, each labelled `<area>: <alternative>`:
 *
 * - an area with a choice (`chosen_approach` on the step's `decision_areas`,
 *   read by `recordedAreas`, the area matched by id or name, the alternative
 *   by id or title) names that alternative's sketch;
 * - a choice outside the area's list is an approach asked for midway: the
 *   page drawn for it, found by the slug the run's context block records under
 *   `midway_options`, the latest one drawn for the area, and named by its
 *   screen's title in the mockup manifest — the step's own words for the
 *   approach only when the manifest names no such screen;
 * - an area with no choice yet keeps every sketch of it: the choice is still
 *   to make at this gate.
 *
 * A chosen sketch whose screen names a phone version in the manifest is
 * followed by that page, labelled as the sketch is with `PHONE_LABEL` after
 * it. Sketches in the flat ASCII document share one entry, its label their names.
 * Null — the review list then stays as the files registered — when the areas
 * file does not load, the step recorded no `decision_areas`, no such page is on
 * disk, or a later step the same gate closes drew into that folder
 * (`drawnLater`): what it drew is then what the gate asks about.
 *
 * What reaches it: any definition with such a step before a gate, a project's
 * own or its eject of a built-in. The built-in product design's
 * `brief-approval` closes one too, its `convergence`, and reads null there
 * whenever the final screens were drawn after it.
 */
function chosenSketches(doc, runDir, ids, byId) {
  const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase();
  for (const id of ids) {
    const asking = byId.get(id);
    const producer = areasProducer(asking);
    const sketches = asking?.with?.sketches;
    if (!producer || typeof sketches !== 'string' || sketches.includes('${') || !relativePath(sketches)) continue;
    const declared = byId.get(producer)?.outputs?.artifacts;
    const areasFile = isPlainObject(declared) ? declared.decision_areas : undefined;
    if (typeof areasFile !== 'string' || areasFile.includes('${') || !relativePath(areasFile)) continue;
    const recorded = recordedAreas(doc, id);
    if (!recorded.length || drawnLater(doc, ids, byId, id, sketches)) continue;
    const sources = Object.entries(declared).filter(([key, value]) => key !== 'decision_areas' && typeof value === 'string').map(([, value]) => value.split(/[\\/]/).join('/'));
    const { areas } = loadAreas({ file: path.join(runDir, ...areasFile.split(/[\\/]/)), taskDir: runDir, sources });
    if (!areas) continue;

    const folder = path.join(runDir, ...sketches.split('/'));
    const root = projectRootOf(runDir);
    const held = sketchFolder(folder, root);
    const midway = CONTEXT_BLOCKS.flatMap(block => (isPlainObject(doc[block]) && Array.isArray(doc[block].midway_options) ? doc[block].midway_options : []))
      .filter(each => isPlainObject(each) && typeof each.slug === 'string');
    const pages = [];
    // A chosen sketch, and after it the phone version its screen names when that page is drawn.
    const choose = (slug, page) => {
      const phone = held.screenOf(slug)?.phone ?? null;
      const narrow = phone === null ? null : held.pageOf(phone);
      pages.push(page, ...(narrow ? [{ ...narrow, label: `${page.label}${PHONE_LABEL}` }] : []));
    };
    for (const area of areas) {
      const entry = recorded.find(each => same(each.area, area.id) || same(each.area, area.area));
      const chosen = typeof entry?.chosen_approach === 'string' && entry.chosen_approach.trim() !== '' ? entry.chosen_approach.trim() : null;
      const drawn = held.pagesOf(area).map(page => ({ ...page, label: `${area.area}: ${page.title}` }));
      const alternative = chosen === null ? null : area.alternatives.find(each => same(each.id, chosen) || same(each.title, chosen)) ?? null;
      // No choice yet: the area's sketches are what the person still chooses between.
      if (chosen === null) pages.push(...drawn);
      else if (alternative !== null) for (const page of drawn.filter(each => each.option === alternative.id)) choose(`${area.id}-${alternative.id}`, page);
      else {
        const asked = midway.filter(each => same(each.area, area.id) || same(each.area, area.area) || each.slug.startsWith(`${area.id}-`))
          .map(each => ({ slug: each.slug, page: held.pageOf(each.slug) })).filter(each => each.page !== null).at(-1);
        if (!asked) continue;
        // The screen's title is the approach's name; one that already opens with its area is not given it twice.
        const title = held.screenOf(asked.slug)?.title ?? null;
        const named = title !== null && title.toLowerCase().startsWith(`${area.area.trim().toLowerCase()}:`);
        choose(asked.slug, { ...asked.page, label: named ? title : `${area.area}: ${title ?? chosen}` });
      }
    }
    if (!pages.length) continue;
    const entries = [];
    for (const page of pages) {
      const file = path.resolve(root, page.path);
      const shared = entries.find(each => each.file === file);
      if (shared) shared.label = `${shared.label}${SKETCH_JOIN}${page.label}`;
      else entries.push({ file, html: null, label: page.label, role: 'review' });
    }
    return { folder, entries };
  }
  return null;
}

/**
 * Whether a step of `ids` behind which `asking` lies completed and declares an
 * artifact that is the folder `sketches` or inside it. A skipped one drew
 * nothing, so it leaves the chosen sketches what the gate asks about.
 */
function drawnLater(doc, ids, byId, asking, sketches) {
  const later = downstreamOf([...byId.values()], asking);
  const folder = path.posix.normalize(sketches).replace(/\/$/, '');
  return ids.some(id => {
    const declared = byId.get(id)?.outputs?.artifacts;
    if (!later.has(id) || !isPlainObject(declared) || entryOf(doc.workflow?.nodes ?? {}, id).status !== 'completed') return false;
    return Object.values(declared).some(value => typeof value === 'string' && `${path.posix.normalize(value)}/`.startsWith(`${folder}/`));
  });
}

/**
 * The `decision_areas` the step `id` recorded, a list of maps, empty with
 * none: from its summary, where a step records them, else from its node
 * entry, where a run whose guide named that place holds them.
 */
function recordedAreas(doc, id) {
  const held = from => (isPlainObject(from) && Object.hasOwn(from, id) && isPlainObject(from[id]) && Array.isArray(from[id].decision_areas)
    ? from[id].decision_areas.filter(isPlainObject) : []);
  const summarised = held(doc.node_summaries);
  return summarised.length ? summarised : held(doc.workflow?.nodes);
}

/**
 * The files a folder holds at any depth, by absolute path, leaving out hidden
 * ones — a manifest such as `.mockups.json` is bookkeeping, not something to
 * review. None for anything that is not a readable folder.
 */
function filesIn(folder) {
  let entries;
  try {
    entries = fs.readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
  const held = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (entry.isFile()) held.push(path.join(folder, entry.name));
    else if (entry.isDirectory()) held.push(...filesIn(path.join(folder, entry.name)));
  }
  return held;
}

/**
 * The one document `held` comes to, or null: a single file, or a markdown file
 * and its HTML page beside it — the page is the document again, not a second
 * thing to review.
 */
function soleOf(held) {
  if (held.length === 1) return held[0];
  if (held.length !== 2) return null;
  return held.find(file => file.endsWith('.md') && held.includes(file.replace(/\.md$/, '.html'))) ?? null;
}

/**
 * `files` with each node's files inside one of its declared output folders
 * replaced by one entry for that folder, where the folder holds two or more of
 * them. The entry takes the place of the first file it replaces, the best role
 * among them and the label the step gave that folder (`given`, by step and
 * folder), else one saying what it holds. A file outside every declared folder,
 * or alone in one, stays as it is.
 */
function foldFolders(files, runDir, byId, given) {
  const isDirectory = folder => {
    try {
      return fs.statSync(folder).isDirectory();
    } catch {
      return false;
    }
  };
  const foldersOf = id => {
    const declared = byId.get(id)?.outputs?.artifacts;
    if (!isPlainObject(declared)) return [];
    return Object.values(declared)
      .filter(relative => typeof relative === 'string' && relative !== '' && !relative.includes('${'))
      .map(relative => path.resolve(runDir, relative))
      .filter(isDirectory)
      // The deepest first, so a file is folded into the nearest folder that holds it.
      .sort((a, b) => b.length - a.length);
  };
  const folderOf = file => foldersOf(file.id).find(folder => file.file.startsWith(`${folder}${path.sep}`)) ?? null;
  const groups = new Map();
  for (const file of files) {
    const folder = folderOf(file);
    if (folder === null) continue;
    const key = `${file.id}\0${folder}`;
    if (!groups.has(key)) groups.set(key, { folder, members: [] });
    groups.get(key).members.push(file);
  }
  const rank = role => REVIEW_RANK[role] ?? REVIEW_RANK.other;
  const out = [];
  const placed = new Set();
  for (const file of files) {
    const folder = folderOf(file);
    const group = folder === null ? null : groups.get(`${file.id}\0${folder}`);
    if (!group || group.members.length < 2) {
      out.push(file);
      continue;
    }
    if (placed.has(group)) continue;
    placed.add(group);
    const role = group.members.map(each => each.role).sort((a, b) => rank(a) - rank(b))[0];
    const label = given.get(`${file.id}\0${group.folder}`)
      ?? folderLabel(group.folder, group.members.length, runDir, byId.get(file.id)?.outputs?.artifacts);
    out.push({ id: file.id, file: group.folder, html: null, label, role, folder: true });
  }
  return out;
}

/**
 * What a folder of `count` files is called when its step gave it no label:
 * "Mockups, 128 files". The words are the key the definition declares the
 * folder under, or the nearest declared folder holding it, else the folder's
 * own name; a folder with no letter in either is its count alone.
 */
function folderLabel(folder, count, runDir, declared) {
  const files = `${count} ${count === 1 ? 'file' : 'files'}`;
  const holding = Object.entries(isPlainObject(declared) ? declared : {})
    .filter(([, relative]) => typeof relative === 'string' && relative !== '' && !relative.includes('${'))
    .map(([key, relative]) => ({ key, at: path.resolve(runDir, relative) }))
    .filter(({ at }) => at === folder || folder.startsWith(`${at}${path.sep}`))
    .sort((a, b) => b.at.length - a.at.length);
  const name = [holding[0]?.key, path.basename(folder)].find(each => /\p{L}/u.test(each ?? ''));
  return name === undefined ? files : `${humanize(name.replace(/[_\s]+/g, '-'))}, ${files}`;
}

/** The most files a gate names as its recommendation's evidence. */
const EVIDENCE_MAX = 10;

/**
 * The files a gate's recommendation rests on: what its closing nodes
 * registered — documents to review and evidence alike, logs left out — that is
 * on disk, repository-relative, in registration order, at most
 * `EVIDENCE_MAX`. The list is read from what the nodes wrote rather than
 * claimed by them, so a file that is not there is passed over without a
 * warning.
 */
function evidenceFiles(doc, runDir, ids) {
  const sources = artifactSources(doc);
  const written = ids.flatMap(id => sources.flatMap(source => source(id)))
    .filter(artifact => artifact.role !== 'log' && typeof artifact.path === 'string' && !artifact.path.includes('${'))
    .map(artifact => artifact.path);
  return checkEvidence(written, { runDir, where: 'gate' }).paths.slice(0, EVIDENCE_MAX);
}

/** The order the `Review:` line names files in: the document a phase produced, then its companions. */
const REVIEW_RANK = { primary: 0, review: 1, other: 2, declared: 3 };

/**
 * Each source of registered artifacts as a function of a node id to its
 * `{path, html}` entries: the node's summary — the place `summarySources` reads
 * a summary from.
 */
function artifactSources(doc) {
  const entries = entry => (isPlainObject(entry) && Array.isArray(entry.artifacts) ? entry.artifacts.map(artifactOf).filter(Boolean) : []);
  return summarySources(doc).map(source => id => source(id).flatMap(entries));
}

/**
 * The gate's revise options as the brief offers them: `{revision, spent,
 * options[{id, reruns, work, history, description, suggestions}]}`, the
 * description the option's outcome (`optionOutcome`, from `display`) with how
 * often this checkpoint was asked again. `revision` is the one the
 * next revise would be — the gate's attempt, less the times it was only asked
 * again (`revisionAttempt`) — and `spent` says the ceiling is
 * reached, which drops every revise option from the checkpoint and the pickers.
 *
 * Where each option sends the run is read from the gate's node line, which the
 * freeze recorded, and only failing that from the re-read definition; the
 * stretch is walked over the frozen edges, the way `gate-revise` walks it.
 * `work` lists the nodes of it that will run again: the verb resets every
 * one, but a node a guard will skip again is not work the operator is sending
 * the run back for, so it is left out (`skippedAgain`). `reopens` lists the
 * revises whose stretch holds a checkpoint this run skipped: the only way back
 * to a step nobody was asked about, which a direction picker keeps listed.
 */
function revisionsOf(doc, recorded, byId, gate, options, titles, guards, display = {}) {
  const entry = entryOf(recorded, gate);
  const frozen = isPlainObject(entry.reruns) ? entry.reruns : null;
  const targets = {};
  if (frozen) {
    for (const [id, target] of Object.entries(frozen)) if (typeof target === 'string') targets[id] = target;
  } else if (isPlainObject(options)) {
    for (const [id, option] of Object.entries(options)) {
      if (isPlainObject(option) && option.effect === 'revise' && typeof option.reruns === 'string') targets[id] = option.reruns;
    }
  }
  // Beside its own, the revise of each step holding a choice for approval.
  for (const held of heldRevisesFor(doc, gate, options)) targets[held.id] = held.reruns;
  const revision = revisionAttempt(entry);
  const ids = frozenIds(recorded).length ? frozenIds(recorded) : [...byId.keys()];
  const sources = summarySources(doc);
  const reopens = [];
  const revise = Object.entries(targets).map(([id, reruns]) => {
    const stretch = reviseStretch({ ids, needsOf: each => needsOf(recorded, byId, each), reruns, gate });
    if (stretch.some(each => each !== gate && isGate(recorded, byId, each) && entryOf(recorded, each).status === 'skipped')) reopens.push(id);
    // A held choice survives the revise only when its node is outside the stretch.
    const judged = guards && { ...guards, held: (guards.heldBy ?? []).some(owner => !stretch.includes(owner)) };
    const work = stretch.filter(each => !isGate(recorded, byId, each) && !skippedAgain(each, stretch, judged));
    return {
      id,
      reruns,
      work,
      history: revisedSoFar(revision),
      description: `${optionOutcome(display, gate, id, 'revise')}${revisedSoFar(revision)}`,
      suggestions: suggestionsFor(doc, sources, [...work].reverse(), recorded, titles, Object.keys(targets).filter(other => other !== id)),
    };
  });
  return { revision, spent: revision > REVISION_CEILING, options: revise, reopens };
}

/**
 * What each revise this gate still offers would re-run, as a map from the
 * option id to its stretch (`reviseStretch`), the targets read from the frozen
 * `reruns`, else the definition's options. Empty once the gate's revisions are
 * spent, and for a gate with no revise. The one stretch rule for whether a
 * gate can settle a held question with no choice and which revise does.
 */
function reviseStretches(doc, recorded, byId, gate, options) {
  const entry = entryOf(recorded, gate);
  if (revisionAttempt(entry) > REVISION_CEILING) return new Map();
  const targets = [...(isPlainObject(entry.reruns)
    ? Object.entries(entry.reruns).filter(([, target]) => typeof target === 'string')
    : Object.entries(isPlainObject(options) ? options : {})
      .filter(([, option]) => isPlainObject(option) && option.effect === 'revise' && typeof option.reruns === 'string')
      .map(([id, option]) => [id, option.reruns])),
  ...heldRevisesFor(doc, gate, options).map(held => [held.id, held.reruns])];
  const ids = frozenIds(recorded).length ? frozenIds(recorded) : [...byId.keys()];
  return new Map(targets.map(([id, reruns]) => [id, new Set(reviseStretch({ ids, needsOf: each => needsOf(recorded, byId, each), reruns, gate }))]));
}

/**
 * The revises `gate` offers for held choices beside its own
 * (`gateHeldRevises`), its definition's option ids kept out.
 */
function heldRevisesFor(doc, gate, options) {
  return gateHeldRevises(doc, gate, { offered: isPlainObject(options) ? Object.keys(options) : [] });
}

/**
 * The next checkpoint a person is sure to be asked, `{node, title, steps}` with
 * the steps its changes can still send back, or null when it may pass or be
 * skipped, or the definition cannot be trusted to say.
 */
export function nextSendBack(doc, runDir) {
  const { owed, graph, drift } = atClose({ doc, runDir });
  const recorded = isPlainObject(doc.workflow?.nodes) ? doc.workflow.nodes : {};
  const next = owed.find(each => entryOf(recorded, each.id).kind === 'gate');
  if (next === undefined || next.guard !== null || drift || graph === null || autoContinued(workflowConfigOf(doc)).includes(next.id)) return null;
  const byId = new Map(graph.nodes.map(entry => [entry.id, entry]));
  const steps = new Set([...reviseStretches(doc, recorded, byId, next.id, byId.get(next.id)?.options).values()].flatMap(stretch => [...stretch]));
  return { node: next.id, title: titleOf(reread(doc, doc.workflow, runDir).display.titles, next.id), steps };
}

/** The keep-or-stop question the run at `state` waits on at `node`, as a question set, else undefined: the engine words it, so no file holds it. */
export function keepSetAt(state, node) {
  const doc = reopenedAt(state);
  const open = doc === null ? null : openChoice(doc);
  return open?.stage === 'keep' && open.node === node ? keepSet(open, nextSendBack(doc, path.dirname(path.resolve(state)))) : undefined;
}

/** Whether some revise of `stretches` (`reviseStretches`) re-runs at least one of `owners`. */
function reachesAny(stretches, owners) {
  return owners.some(owner => [...stretches.values()].some(stretch => stretch.has(owner)));
}

/**
 * What a revise does to the choices held for approval whose step it re-runs,
 * as a sentence with a leading space, or '': a choice taken is sent back for
 * the step to make again, with the note, instead of being approved; a question
 * with no choice yet is asked again. A revise is how a person who disagrees
 * with one held choice rejects it without approving the rest.
 */
function rejectsHeld(held, work) {
  const inStretch = (Array.isArray(held) ? held : []).filter(entry => work.includes(entry.node));
  const taken = inStretch.filter(entry => entry.no_choice !== true);
  const open = inStretch.filter(entry => entry.no_choice === true);
  const parts = [];
  if (taken.length) parts.push(`rejects the held ${taken.length === 1 ? 'choice' : 'choices'} for ${heldQuestions(taken)}, which the step makes again`);
  if (open.length) parts.push(`asks again for ${heldQuestions(open)}`);
  return parts.length ? ` ${sentenceOf(parts.join('; '))}` : '';
}

/** Held questions named for a sentence: `"Which A?"`, `"Which A?" and "Which B?"`. */
function heldQuestions(entries) {
  return andList(entries.map(entry => `"${entry.question ?? entry.question_id}"`));
}

/**
 * The revise suggestion that asks for the choice a held question never got:
 * its note names the question for the person to complete with their choice,
 * which the re-run sends as the recommended option.
 */
function choiceSuggestion(entry) {
  const question = entry.question ?? entry.question_id;
  return {
    label: `Choose: ${question}`,
    description: 'Name your choice; the re-run step sends it as the recommended option',
    note: `My choice for "${question}" (${entry.question_id}), to send as its recommended option when the step asks it again:`,
    recommended: false,
  };
}

/**
 * Where a held question with no choice yet (`openHeld`) is settled, read once
 * for every reader: `{ready, via, before}`. `ready` is every owed gate whose
 * needs have all ended — the checkpoints the run has reached — in frozen
 * order. `via` is the first of them whose revises re-run at least one step
 * holding such a question (`reviseStretches`): it lists them and recommends
 * the revise that re-runs the most of those steps, and a step it does not
 * reach waits for the next point that does. With none, `before` is the first
 * ready gate, or the first sub-run ready to start after a step holding such a
 * question, in frozen order: `held-approval`, whose
 * revise always reaches the step, is asked before it. Both null while nothing
 * waits, or no checkpoint is reached yet. `owed` is `atClose`'s.
 */
function noChoiceRoute({ doc, runDir, owed = null }) {
  const open = openHeld(doc);
  if (!open.length) return { ready: [], via: null, before: null };
  const owners = [...new Set(open.map(each => each.node))];
  const workflow = isPlainObject(doc.workflow) ? doc.workflow : {};
  const recorded = isPlainObject(workflow.nodes) ? workflow.nodes : {};
  const current = reread(doc, workflow, runDir);
  const byId = new Map((current.graph?.nodes ?? []).map(entry => [entry.id, entry]));
  const status = id => entryOf(recorded, id).status ?? 'pending';
  const ready = (owed ?? atClose({ doc, runDir }).owed).map(each => each.id).filter(id => isGate(recorded, byId, id)
    && readiness(needsOf(recorded, byId, id).map(status), byId.get(id)?.on) === 'ready');
  const optionsOf = id => (byId.get(id)?.type === 'gate' && isPlainObject(byId.get(id).options) ? byId.get(id).options : null);
  const via = ready.find(id => reachesAny(reviseStretches(doc, recorded, byId, id, optionsOf(id)), owners)) ?? null;
  // A sub-run ready to start after a step holding such a question is a point
  // the question must be settled before: once its child has run, no revise
  // can re-run the step (`state-subrun-held-open`).
  const order = frozenIds(recorded);
  const blocking = (owed ?? atClose({ doc, runDir }).owed).map(each => each.id).filter(id => entryOf(recorded, id).kind === 'workflow'
    && status(id) === 'pending' && readiness(needsOf(recorded, byId, id).map(status), byId.get(id)?.on) === 'ready'
    && owners.some(owner => upstreamOf(recorded, byId, id).has(owner)));
  const points = [...ready, ...blocking].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return { ready, via, before: via === null && points.length ? points[0] : null };
}

/** Every node `id`'s needs reach, over the frozen edges. */
function upstreamOf(recorded, byId, id) {
  const seen = new Set();
  const pending = [...needsOf(recorded, byId, id)];
  while (pending.length) {
    const next = pending.pop();
    if (seen.has(next)) continue;
    seen.add(next);
    pending.push(...needsOf(recorded, byId, next));
  }
  return seen;
}

/**
 * The checkpoint `held-approval` is raised before, or null: while a held
 * question with no choice yet waits and no checkpoint the run has reached can
 * revise the step holding it, the first of them (`noChoiceRoute`).
 */
export function heldApprovalBefore({ doc, runDir, owed = null }) {
  return noChoiceRoute({ doc, runDir, owed }).before;
}

/**
 * How often this gate has been asked again, said as a count of what happened
 * rather than as one of a fixed number: a revise the user chooses is not
 * rationed, and "revision 2 of 3" read as a budget running out. It counts the
 * gate's attempts, so a revise that sent the run back and a revise asked again
 * for the note it lacked are both in it — "revised" would claim a change the
 * second never made.
 */
function revisedSoFar(revision) {
  const done = revision - 1;
  if (done < 1) return '';
  return ` Asked again ${done === 1 ? 'once' : `${done} times`} so far at this checkpoint.`;
}

/**
 * Whether a node of a revise's stretch will be skipped again when the stretch
 * re-runs: every reference of its guard reads an input or a node outside the
 * stretch — nothing the re-run changes — and the guard reads false now. A guard on a node inside the stretch is
 * judged again once that node records its values, so its node may run and is
 * named. Without `guards` — the definition drifted — no guard is read and every
 * node is named. A gate the skip-guard rule asks (`skipGuardAsks`) is never
 * skipped again: it is asked whatever its guard reads. Nor is a gate whose
 * guard reads a task's value (`guardReadsTask`) while `guards.held` says a
 * choice held for approval outlives the revise — its node is outside the
 * stretch — since such a choice asks the next checkpoint that runs.
 *
 * Exported for the skip-guard rule's own test, which judges it directly.
 */
export function skippedAgain(id, stretch, guards) {
  const when = guards?.byId.get(id)?.when;
  if (typeof when !== 'string') return false;
  if (skipGuardAsks(guards.byId.get(id), nodeKindIn(guards.byId))) return false;
  if (guards.held && guardReadsTask(guards.byId.get(id), nodeKindIn(guards.byId))) return false;
  for (const operand of guardOperands(when)) {
    if (STAGE_WHEN.test(operand)) continue;
    const match = WHEN.exec(operand);
    if (!match || (match[2] !== 'inputs' && stretch.includes(match[2]))) return false;
  }
  const guard = evaluate(when, guards);
  return guard.ok && !guard.value;
}

/**
 * The `gate-guard-false` refusal for a gate its guard skips, or null when the
 * gate may be asked. A gate is refused when its `when` reads false and neither
 * exception asks it: the skip-guard rule (`skipGuardAsks`), and a guard reading
 * a task's value (`guardReadsTask`) while a choice is held for approval
 * (`outstandingHeld`). A guard on inputs or other gates' values alone is never
 * overridden by a held choice. Nothing is judged without a trusted graph — the
 * definition drifted, or the gate is gone from it — nor for a gate already
 * answered, nor while the guard cannot be read: its value-missing refusal is
 * the brief's to give. The message names the skip write: the gate, and each
 * pending node it closes whose own guard reads false, recorded `skipped`.
 */
function guardFalse({ doc, recorded, node, current }) {
  const found = guardSkip({ doc, recorded, node, current });
  if (found === null) return null;
  const { gate, skips, patch, readsTask } = found;
  const why = readsTask
    ? 'it is a pure confirmation and no choice is held for approval'
    : 'it reads only inputs or other gates\' values, which a held choice never overrides';
  return refuse('gate-guard-false',
    `--node=${node} is not asked: its guard ${gate.when} reads false, and ${why}. Nothing was written. `
    + `Record it skipped${skips.length ? ' with its stretch' : ''} through write-state — ${patch} — and go on with the ready set`);
}

/**
 * The skip write for a gate its guard skips, as the JSON patch `guardFalse`
 * spells it, or null when the gate is asked: by the skip-guard rule, by the
 * held-choice exception, because its guard reads true or cannot be read, or
 * because it is answered or the graph is not trusted. Never refuses.
 */
export function guardSkipPatch({ doc, recorded, node, current }) {
  return guardSkip({ doc, recorded, node, current })?.patch ?? null;
}

/** The guard of a gate its guard skips, with the skip write: the part `guardFalse` and `guardSkipPatch` share. */
function guardSkip({ doc, recorded, node, current }) {
  if (current.drift || entryOf(recorded, node).status === 'completed') return null;
  const byId = new Map((current.graph?.nodes ?? []).map(entry => [entry.id, entry]));
  const gate = byId.get(node);
  if (gate?.type !== 'gate' || typeof gate.when !== 'string') return null;
  const kindOf = nodeKindIn(byId);
  if (skipGuardAsks(gate, kindOf)) return null;
  const readsTask = guardReadsTask(gate, kindOf);
  if (readsTask && outstandingHeld(doc).length > 0) return null;
  const context = {
    byId,
    recorded,
    status: new Map(frozenIds(recorded).map(id => [id, entryOf(recorded, id).status ?? 'pending'])),
    inputs: inputsOf(doc),
    defaults: current.defaults,
  };
  const guard = evaluate(gate.when, context);
  if (!guard.ok || guard.value) return null;
  const { direct, stretch } = closingCandidates(recorded, byId, node);
  const skips = [...direct, ...stretch].filter((id) => {
    const when = byId.get(id)?.when;
    if (context.status.get(id) !== 'pending' || typeof when !== 'string') return false;
    const read = evaluate(when, context);
    return read.ok && !read.value;
  });
  const patch = JSON.stringify({ nodes: Object.fromEntries([node, ...skips].map(id => [id, { status: 'skipped' }])) });
  return { gate, skips, patch, readsTask };
}

/**
 * The `gate-guard-false` refusal for the gate a driven request names, or null:
 * `gate-request` refuses what `gate-brief` refuses, so no request is written
 * for a gate its guard skips. A state that cannot be read, a node the run does
 * not record and the closing checkpoint are left to the verb's own checks.
 */
export function requestGuardRefusal({ state, node }) {
  if (typeof node !== 'string' || node === HELD_APPROVAL) return null;
  let doc;
  try {
    doc = parse(fs.readFileSync(state, 'utf8'));
  } catch {
    return null;
  }
  const workflow = isPlainObject(doc.workflow) ? doc.workflow : {};
  const recorded = isPlainObject(workflow.nodes) ? workflow.nodes : {};
  if (entryOf(recorded, node).kind !== 'gate') return null;
  const runDir = path.dirname(path.resolve(state));
  const current = reread(doc, workflow, runDir);
  return answeredRefusal({ doc, recorded, node, runDir, titles: current.display.titles }) ?? guardFalse({ doc, recorded, node, current });
}

/**
 * `request` with each option's `effect` — `continue`, `revise` or `stop` — set
 * from the run's frozen definition, so a reader of a driven request finds what
 * every option does in the request itself. A request the engine builds carries
 * its effects already and comes back as it went in; a request a session
 * composed and sent as a document, as it does for a checkpoint asked before
 * any step, carries only the ids it knows.
 *
 * An option the definition gives an effect takes that one — filled where the
 * request says none, replaced where it says another: an answer is folded by
 * its option id, so what choosing it does is the definition's to say. An
 * option it gives none is left as sent, for the request writer to judge. The
 * filled key follows `label`, as the built request orders it; a key already
 * there keeps its place. Never throws: a state or a request it cannot read is
 * returned as sent.
 */
export function withOptionEffects({ state, request }) {
  if (!isPlainObject(request) || typeof request.node !== 'string' || !Array.isArray(request.options)) return request;
  let known;
  try {
    known = knownEffects(parse(fs.readFileSync(state, 'utf8')), state, request);
  } catch {
    return request;
  }
  if (known === null) return request;
  const filled = options => (Array.isArray(options) ? options.map(option => withEffect(option, known)) : options);
  return {
    ...request,
    options: filled(request.options),
    ...(Array.isArray(request.questions)
      ? { questions: request.questions.map(question => (isPlainObject(question) ? { ...question, options: filled(question.options) } : question)) }
      : {}),
  };
}

/**
 * A request sent as a document, with each aliased key (`REQUEST_ALIASES`)
 * under its declared name — on the request and on each question of its set —
 * as `{request, notes}`, one note per alias read. Never throws: a document
 * that is no object is returned as sent, for the request writer to refuse.
 */
export function withRequestKeys({ request }) {
  const top = canonicalKeys(request);
  const renamed = new Set(top.renamed);
  let document = top.value;
  if (isPlainObject(document) && Array.isArray(document.questions)) {
    const questions = document.questions.map(question => {
      const each = canonicalKeys(question);
      for (const alias of each.renamed) renamed.add(alias);
      return each.value;
    });
    if (questions.some((question, index) => question !== document.questions[index])) document = { ...document, questions };
  }
  return {
    request: document,
    notes: [...renamed].map(alias => `read the request key ${alias} as ${REQUEST_ALIASES[alias]}, the name a request carries it under`),
  };
}

/**
 * What says each option's effect for the node `request` names, as a function
 * from an option id to its effect or null; null when nothing does. The closing
 * checkpoint's options are derived from the run; a gate's are its
 * definition's, then what the freeze recorded of them — a revise's target, a
 * continue's values — where the definition no longer reads, then the revises
 * it offers for held choices; every option of a node's question set continues
 * the run.
 */
function knownEffects(doc, state, request) {
  const workflow = isPlainObject(doc.workflow) ? doc.workflow : {};
  const recorded = isPlainObject(workflow.nodes) ? workflow.nodes : {};
  const from = effects => id => (Object.hasOwn(effects, id) && OPTION_EFFECTS.includes(effects[id]) ? effects[id] : null);
  if (request.node === HELD_APPROVAL) {
    const { options, revises } = heldApprovalOptions(doc);
    return from(Object.fromEntries([...revises, ...options].map(option => [option.id, option.effect])));
  }
  if (!Object.hasOwn(recorded, request.node)) return null;
  const entry = entryOf(recorded, request.node);
  if (entry.kind !== 'gate') return request.kind === CHECKPOINT_KIND.question ? () => 'continue' : null;
  const node = reread(doc, workflow, path.dirname(path.resolve(state))).graph?.nodes.find(each => each.id === request.node);
  const own = node?.type === 'gate' && isPlainObject(node.options) ? node.options : {};
  const frozen = (key, effect) => (isPlainObject(entry[key]) ? Object.keys(entry[key]).map(id => [id, effect]) : []);
  return from(Object.fromEntries([
    ...gateHeldRevises(doc, request.node, { offered: Object.keys(own) }).map(each => [each.id, 'revise']),
    ...frozen('sets', 'continue'),
    ...frozen('reruns', 'revise'),
    ...Object.entries(own).map(([id, option]) => [id, isPlainObject(option) ? option.effect : option]),
  ]));
}

/** `option` carrying the effect `known` gives its id; as sent when it gives none or the option already says it. */
function withEffect(option, known) {
  if (!isPlainObject(option) || typeof option.id !== 'string') return option;
  const effect = known(option.id);
  if (effect === null || option.effect === effect) return option;
  if (Object.hasOwn(option, 'effect')) return { ...option, effect };
  const { id, label, ...rest } = option;
  return { id, ...(Object.hasOwn(option, 'label') ? { label } : {}), effect, ...rest };
}

/**
 * The `gate-brief-already-answered` refusal for a gate the run recorded
 * `completed`, or null: a gate is asked once per attempt, and the ways to ask
 * it again — a revise's reset, a driven revise asked again for its note — set
 * it `pending` first. A gate the project's config continued (its answer
 * recorded `by: config`) says so, with the line `node-brief` showed; any other
 * says it is answered. Both name the node due next, as `node-brief` does.
 */
function answeredRefusal({ doc, recorded, node, runDir, titles }) {
  if (entryOf(recorded, node).status !== 'completed') return null;
  const summaries = isPlainObject(doc.node_summaries) ? doc.node_summaries : {};
  const summary = Object.hasOwn(summaries, node) && isPlainObject(summaries[node]) ? summaries[node] : {};
  const answer = currentAnswer(summary.decisions);
  const due = dueNext({ doc, runDir });
  const next = due === null ? ''
    : due.id === null ? ' — next: none — write the closing patch with task.status, then run run-complete'
      : ` — next: ${due.id} (${due.title}) — run node-brief for it`;
  if (answer?.by === BY_WORKFLOW) {
    const line = typeof summary.headline === 'string' && summary.headline.trim() !== '' ? summary.headline.trim().replace(/\.$/, '') : defaultContinueLine(titleOf(titles, node));
    return refuse('gate-brief-already-answered',
      `--node=${node} was continued by the workflow's default on a clean end: ${line}. `
      + `There is nothing to ask and nothing to write. Show that line and go on${next}`);
  }
  if (answer?.by === BY_CONFIG) {
    const line = typeof summary.headline === 'string' && summary.headline.trim() !== '' ? summary.headline.trim().replace(/\.$/, '') : configContinueLine(titleOf(titles, node));
    return refuse('gate-brief-already-answered',
      `--node=${node} was continued by the project's config (workflows.${workflowName(doc)}.auto_continue): ${line}. `
      + `There is nothing to ask and nothing to write. Show that line and go on${next}`);
  }
  return refuse('gate-brief-already-answered',
    `--node=${node} is already answered${answer ? ` (${answer.option})` : ''}; a gate is asked once per attempt, so it is not asked again. `
    + `Nothing was written. Go on${next}`);
}

/**
 * What the operator might ask a revise to change, generated from what the
 * stretch it re-runs left open: each risk that recommends stopping, then each
 * open risk, as a thing to resolve — a reason to stop is what a revise most
 * needs to answer, as the brief lists it first — each nearest the gate first,
 * the order the brief lists them in, most important first.
 * Duplicates go: a risk two nodes recorded, compared as `distinct` compares
 * it, is offered once, as the brief lists it once; and so is a second risk
 * asking for a change already offered, which would tell the re-run nothing
 * new. At most `SUGGESTIONS_MAX` stay. Nothing else is offered: a
 * decision names no alternative to change it to, and a generic edit ("make it
 * more specific") names no change at all, so either one is a choice that tells
 * the re-run nothing. Fewer than two, or none, is a typed note instead.
 *
 * Each is `{label, description, note, recommended}`: the label the whole first
 * sentence of what it answers — a label cut to a few words had to be spelled
 * out again in its description — the description what the label leaves out,
 * never the same words twice, and the note the whole of it — what the re-run is
 * told, and what the revise's note question lists. Nothing is cut short. A
 * suggestion drawn from a risk leads with the risk, then the change: risks are
 * not in the glance, so a change alone did not say what it was for. None is
 * recommended — a suggestion is offered, and the
 * user's own words are as good an answer — and the key stays, false, for the
 * readers that take it.
 */
function suggestionsFor(doc, sources, stretch, recorded, titles, others = []) {
  const found = [];
  const add = (label, description, note) => {
    if (!note || found.some(each => each.note === note)) return;
    found.push({ label, description, note: note.trimEnd(), recommended: false });
  };
  // A sentence's own stop goes before the dash.
  const bare = text => text.replace(/\.$/, '');
  const key = text => text.replace(/\s+/g, ' ').replace(/\.$/, '').trim().toLowerCase();
  const seen = new Set();
  const entries = stretch.map(id => summaryOf(sources, id)).filter(Boolean);
  // A matter a later step of the stretch says a step still to run settles is
  // no longer open, as the brief reads it (`latestReading`).
  const reread = rereadBy(entries.map(entry => ({ ...entry, risks: entry.risks.map(item => laterWhileAhead(item, entry.id, { doc, recorded, titles })) })), recorded);
  // Only what is still open is a change to ask for: a trade-off was chosen, a
  // follow-up is for later, and neither is what a revise is for.
  const risks = entries.flatMap((entry, index) => entry.risks.filter((_item, position) => !reread[index].has(position))
    .map(item => riskOf(laterWhileAhead(item, entry.id, { doc, recorded, titles }))).filter(Boolean));
  for (const risk of [...risks.filter(each => each.tag === 'stop'), ...risks.filter(each => each.tag === 'open')]) {
    // A product choice is answered, never sent back as a change to make.
    if (risk.ways) continue;
    // An item that names another revise of this gate is that one's to offer.
    if (risk.option && others.includes(risk.option)) continue;
    const keys = [`risk:${key(risk.risk)}`, ...(risk.change ? [`change:${key(risk.change)}`] : [])];
    if (keys.some(each => seen.has(each))) continue;
    for (const each of keys) seen.add(each);
    // The label is the whole first sentence: nothing here is cut to fit.
    const short = firstSentence(risk.risk);
    // A risk written with the change it needs carries its own fix; without
    // one, the note says what the rerun does with it rather than a bare
    // "Resolve:" the user cannot act on.
    // An item that carries the note its option would send is offered by it.
    if (risk.note) add(short, risk.change ?? risk.note, risk.note);
    else if (risk.change) add(short, risk.change, `${bare(short)} — ${risk.change}`);
    else add(short, 'Address it in the re-run', `Address this in the re-run: ${risk.risk}`);
  }
  return found.slice(0, SUGGESTIONS_MAX);
}

/**
 * `text` cut at a word to at most `max` characters, an ellipsis marking the
 * cut — a suggestion's label and a headline. Its casing is the writer's: a
 * label that opens `iPhone` keeps it.
 */
function clip(text, max) {
  if (text.length <= max) return text;
  const cut = sliced(text, max - 1);
  const word = cut.lastIndexOf(' ');
  return `${(word > max / 2 ? cut.slice(0, word) : cut).trimEnd()}…`;
}

function refuse(code, message, warnings = []) {
  return { ok: false, text: '', errors: [{ code, message: `${code}: ${message}` }], warnings };
}

/**
 * Whether the run has a dashboard to point at: turned on, and its viewer in the
 * run directory. A page that is not there is not named — the freeze installs
 * it, so a run without one predates that or had it removed.
 */
function hasViewer(doc, runDir) {
  return htmlOutput(doc) && fs.existsSync(path.join(runDir, 'dashboard.html'));
}

/** The place itself, which the plain form names after "more in". */
function placeOf(doc, runDir) {
  return hasViewer(doc, runDir) ? 'the dashboard' : "the run's state file";
}

function entryOf(recorded, id) {
  return isPlainObject(recorded[id]) ? recorded[id] : {};
}

/** Either spelling of a graph hash reduced to the digest itself. */
function digest(value) {
  if (typeof value !== 'string' || value === '') return null;
  return value.startsWith('sha256:') ? value.slice('sha256:'.length) : value;
}

// ---------------------------------------------------------------------------
// the checkpoint
// ---------------------------------------------------------------------------

/** A gate's `ask:` whose last sentence asks to go on: `… Continue?` or `… Continue to <somewhere>?`. */
const ASKS_TO_CONTINUE = /^(.*?)\s*Continue\b[^?]*\?\s*$/s;

/** A parenthesis inside an ask, which lists internal steps rather than telling the user anything. */
const PARENTHESIS = /\s*\([^)]*\)/g;

/** The order a checkpoint lists options in, as the gate declares them: on, back, out. */
const EFFECT_ORDER = { continue: 0, revise: 1, stop: 2 };

/** How many files a stop names as kept: the ones under review, then the earlier stretch's main files. */
const KEEPS_MAX = 3;

/**
 * The checkpoint: everything a surface shows at this gate, as one object.
 * Every renderer — both pickers, the driven request, a cockpit card — projects
 * from it, so what the operator is shown is decided here once.
 *
 * Field order is the contract's: identity, the ask, what was done and what
 * comes next, what the run fixed, what was decided and what is open, the
 * options, then the reserved and run-level fields. Fixes, decisions and risks
 * cover the whole stretch the gate closes, each tagged with the node that
 * recorded it, an item two nodes recorded kept once; the user's own choices are
 * counted rather than listed, each question once, by its answer in effect,
 * the direction marked at the gate before the stretch among them
 * (`marksBefore`). A fix is kept apart from the decisions: the run
 * changed it without asking, and settled nothing by it. `settling`, `advised`
 * and `withheld` are the ones that stand (`leaningOf`). The unanswered
 * product choices lead the open risks, and the answers this checkpoint lists
 * (`answersAt`) are its `picks`.
 */
function buildCheckpoint({ doc, runDir, node, recorded, byId, titles, display, closing, ids, gateNode, options, walked, walks = new Map(), recommended, preferred = null, revisions, gateId, held = [], choices = [], picks = [], approves = [], settling = null, advised = null, withheld = null, owed = null, noTests = null, unreported = false, drawn = null, graph = null, defaults = {}, parent = null, second = null, checkNotes = [] }) {
  const title = id => titleOf(titles, id);
  // The frozen nodes alone: the reserved closing checkpoint's status entry is
  // never counted, and it stands after them all.
  const order = frozenIds(recorded);
  const at = order.includes(node) ? order.indexOf(node) : order.length;
  const sources = summarySources(doc);
  let truncated = false;

  // What finished: the closing node's own *Done* sentence, or its summary's
  // first — "Skipped." when every node the gate closes was skipped.
  const lead = closing.entries.find(entry => entry.id === closing.id) ?? closing.entries[0];
  const own = typeof lead.headline === 'string' && lead.headline.trim() !== '';
  const headline = entryHeadline({ headline: lead.headline, summary: lead.summary });
  if (!own && headline.endsWith('…')) truncated = true;

  // Where the run goes: the node the walk lands on, the work skipped on the way.
  const skipReason = id => {
    const entry = summaryOf(sources, id);
    return entry ? headline_(entry.summary) : null;
  };
  const nextOf = way => {
    if (!way) return null;
    const out = {
      node: way.next,
      title: way.next === null ? null : title(way.next),
      end: way.next === null && !(way.waiting ?? []).length,
      skipped: way.skipped.filter(id => !gateId(id)).map(id => ({ node: id, title: title(id), reason: skipReason(id) })),
    };
    if (way.next === null && (way.waiting ?? []).length) out.waiting = way.waiting.map(id => ({ node: id, title: title(id) }));
    return out;
  };
  const next = nextOf(walked);

  // The subject leads the review list; the folder the chosen sketches came from is no subject.
  const subject = subjectOfGate({ doc, runDir, display, gate: node, ids, byId });
  const reviewed = reviewFiles(doc, runDir, ids, byId, drawn, subject, keptSteps({ gateNode, subject, ids, byId }));
  const relative = file => path.relative(runDir, file).split(path.sep).join('/');
  const review = reviewed.map(each => ({ path: `${relative(each.file)}${each.folder ? '/' : ''}`, label: each.label, html: each.html ? relative(each.html) : null, role: each.role }));
  // A subject the definition picked over the engine's own rule leaves the
  // rule's subject, such as a delivery scope beside a brief, off a review list
  // the picked steps fill: a driver still reads it among the request's files.
  const ruled = subject?.node === undefined ? null : subjectOf({ ids, byId, runDir });
  const more = ruled === null || review.some(each => each.path === ruled.path) ? [] : [ruled.path];

  // Fixed, decided and open: the fixes in the order they were made, the rest
  // grouped by who settled them and by what they are.
  const fixes = [];
  const decisions = { run: [], audit: [], default: [], operator: { count: 0, actors: {}, not_recommended: [] } };
  const open = choices.map(({ choice, question, ways, leaning, node: raised }) => ({ risk: questionShown(question), node: raised, ways, choice, ...(leaning ? { leaning } : {}) }));
  const risks = { open, tradeoff: [], followup: [], stop: [], resolved: [], later: [] };
  const recordedChoices = new Map(runChoices(doc).map(choice => [choice.choice, choice]));
  const asked = new Set(choices.map(choice => choice.choice));
  const seen = new Set();
  const once = (kind, text) => {
    const key = `${kind}:${itemKey(text)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  let asRecommended = true;
  const choose = (decision, node, before = false) => {
    // Who answered, by kind: the provenance an answer carries, `unknown` without one.
    const actorKind = typeof decision.actor?.kind === 'string' ? decision.actor.kind : 'unknown';
    decisions.operator.count++;
    decisions.operator.actors[actorKind] = (decisions.operator.actors[actorKind] ?? 0) + 1;
    if (decision.as_recommended === false) {
      decisions.operator.not_recommended.push({ ...compact({
        decision: decision.decision,
        question: decision.question,
        answer: decision.answer,
        recommended: decision.recommended ?? undefined,
        answered_by: decision.answered_by,
        on_behalf_of: decision.on_behalf_of,
        actor_kind: actorKind,
        node,
      }), ...(before ? { [BEFORE_SENT_BACK]: true } : {}) });
    } else if (decision.as_recommended !== true) asRecommended = false;
  };
  for (const { gate, choice } of marksBefore({ doc, runDir, ids, recorded, byId, graph })) choose(choice, gate);
  for (const entry of closing.entries) {
    for (const item of entry.fixes ?? []) {
      const fix = fixOf(item);
      if (!fix || !once('fix', fixText(fix))) continue;
      fixes.push(compact({ finding: fix.finding, change: fix.change, node: entry.id }));
    }
    // An acceptance the send-back ended is said on a line of its own, and is no choice that stands.
    const ended = endedIn(doc, entry.id)?.under ?? [];
    for (const item of entry.decisions) {
      if (ended.some(each => each.question_id === item?.question_id && each.at === item.at)) continue;
      // A held choice is listed under `held`, never counted as a default.
      if (isHeld(item)) continue;
      const decision = decisionOf(item);
      if (!decision) continue;
      // Two questions answered in the same words are two choices, so an answer
      // that names its question is told apart by it, never by its words alone.
      const asked = decision.by === 'operator' && typeof decision.question_id === 'string' && decision.question_id !== '' ? decision.question_id : null;
      const unsaid = once('decision', decision.decision);
      if (asked === null ? !unsaid : !once('choice', `${asked}: ${decision.decision}`)) continue;
      if (decision.by === 'operator') {
        // Given again since in the same words, it is listed once, as the answer that stands.
        const same = entry.decisions.filter(each => each?.question_id === item.question_id && each.decision === item.decision);
        choose(decision, entry.id, same.every(each => acceptedBefore(each, doc.workflow?.nodes?.[entry.id])));
        continue;
      }
      if (isHostAnswer(item)) {
        (decisions.host ??= []).push(compact({
          decision: decision.decision,
          question: decision.question,
          answer: decision.answer,
          recommended: decision.recommended,
          as_recommended: typeof decision.as_recommended === 'boolean' ? decision.as_recommended : undefined,
          question_id: decision.question_id,
          node: entry.id,
          host: decision.actor.id,
        }));
        continue;
      }
      // A gate the project's config continued is no step's decision to report.
      if (!Array.isArray(decisions[decision.by])) continue;
      decisions[decision.by].push(compact({
        decision: decision.decision,
        rationale: typeof decision.rationale === 'string' && decision.rationale.trim() !== '' ? decision.rationale.trim() : undefined,
        class: classOf(decision) ?? undefined,
        question_id: decision.question_id,
        node: entry.id,
      }));
    }
    for (const item of entry.risks) {
      const risk = riskOf(item);
      // A choice reads as the run's record has it, whichever copy of it this is.
      const choice = risk?.ways ? recordedChoices.get(risk.choice) : undefined;
      if (choice) {
        const { state, question, answer, waits } = choice;
        if (asked.has(choice.choice) || !once('choice-risk', choice.choice)) continue;
        const read = { risk: questionShown(question), node: entry.id };
        if (state === 'answered') risks.resolved.push({ ...read, change: `answered: ${answer}` });
        else if (waits !== undefined) risks.later.push({ ...read, step: waits, step_title: title(waits) });
        else risks.open.push(read);
        continue;
      }
      // Each point on the record is one, whatever words it shares with another.
      if (!risk || !(item[RECORDED] ? once('point', risk.point) : once('risk', risk.risk))) continue;
      risks[risk.tag].push(compact({
        risk: risk.risk,
        change: risk.change ?? undefined,
        node: entry.id,
        point: risk.point,
        ...(risk.tag === 'later' ? { step: risk.step, step_title: title(risk.step) } : {}),
        ...(risk.tag === 'open' ? { option: risk.option, note: risk.note, holds: risk.holds, why: risk.why, settled_by: risk.settled_by, cause: risk.cause, left: risk.left } : {}),
        harm: risk.harm,
        no_choice: risk.no_choice,
        ...(risk.tag === 'resolved' ? { settled_by: risk.settled_by, proof: risk.proof, answered: answeredAs(risk.answered, titles) } : {}),
        // A point of the run a second check checks again: its name in this run and the answer.
        ...(isPlainObject(item.drawn) ? item.drawn : {}),
      }));
    }
  }
  const unreviewed = unreviewedAt({ doc, runDir, recorded, byId, entries: closing.entries.filter(entry => entry.beside !== true) });
  // Read by what each holds up; as recorded while none says it.
  risks.open = inOrder(risks.open);
  if (!decisions.operator.count) delete decisions.operator.actors;
  // Unknown is not "as recommended": a choice recorded without saying so is counted plainly.
  if (!asRecommended && !decisions.operator.not_recommended.length) decisions.operator.all_recommended = false;

  // The options, with what choosing each one does.
  const labels = display.option_labels;
  const later = order.slice(at + 1).filter(id => !gateId(id)
    && (entryOf(recorded, id).status ?? 'pending') === 'pending' && !(walked?.skipped ?? []).includes(id));
  const keeps = [...review.map(each => each.path), ...earlierFiles(doc, runDir, order.slice(0, at).filter(id => !ids.includes(id)))]
    .filter((file, index, all) => all.indexOf(file) === index)
    .slice(0, Math.max(review.length, KEEPS_MAX));
  const revise = new Map(revisions.options.map(each => [each.id, each]));
  // The revises offered for held choices are no option of the definition's:
  // each is listed beside the gate's own, labelled "Revise <step>".
  const extra = node === HELD_APPROVAL || !isPlainObject(options) ? []
    : revisions.options.filter(each => !Object.hasOwn(options, each.id)).map(each => [each.id, { effect: 'revise', reruns: each.reruns }]);
  const heldLabels = new Set(extra.map(([id]) => id));
  const all = isPlainObject(options) ? [...Object.entries(options), ...extra] : [];
  const effectOf = option => (isPlainObject(option) ? option.effect : option);
  const onward = all.some(([id, option]) => id === recommended && effectOf(option) === 'continue');
  const listed = all.flatMap(([id, option]) => {
    const effect = effectOf(option);
    const label = heldLabels.has(id) ? heldApprovalLabel(id, each => lowered(title(each))) : labelOf(labels, node, id);
    const base = { id, label, effect, recommended: id === recommended };
    if (effect === 'continue') {
      // A continue that sets the gate's values was walked on its own answer,
      // and says where that answer leads; any other reads the preferred walk.
      const sets = isPlainObject(option) && isPlainObject(option.sets) ? { ...option.sets } : null;
      const own = sets && walks.has(id) ? nextOf(walks.get(id)) : next;
      base.label = continueLabel(base.label, own, parent);
      // What the answer leads to, never the step that runs next: the
      // definition's sentence, else the default for where the run then stands.
      const outcome = optionOutcome(display, node, id, 'continue', { end: own?.end === true, waiting: Boolean(own?.waiting?.length), parent: parent?.name ?? null });
      // Beside a recommended way on, each says what it leaves for before the next step.
      const leaves = onward ? leavesOpen(risks.open) : '';
      let consequence = leaves ? `${sentenceOf(outcome)} ${leaves}` : outcome;
      // The reason a closing node recommended this continue rides on the
      // option, so either picker shows why it is the one marked.
      const why = base.recommended && preferred?.option === id ? preferred.reason : null;
      if (why) consequence = `${consequence} ${sentenceOf(why)}`;
      // A way on over unchecked work or an open choice says why it is not the one marked.
      consequence = `${consequence}${notRecommended(recommended, withheld)}`;
      // A continue approves every choice held for approval, and says so.
      if (held.length) consequence = `${consequence} ${sentenceOf(approvesHeld(held))}`;
      return [{ ...base, outcome, consequence, ...(why ? { reason: why } : {}), ...(sets ? { sets, next: own } : {}) }];
    }
    if (effect === 'revise') {
      if (revisions.spent || !revise.has(id)) return [];
      const { work, history, suggestions } = revise.get(id);
      const reruns = work.map(each => ({ node: each, title: title(each) }));
      // The reason a closing node advised this revise rides on its
      // consequence and on the option, as a continue's does, so every surface
      // shows why it is the one marked.
      const why = base.recommended && advised?.option === id ? advised.reason : null;
      const outcome = optionOutcome(display, node, id, 'revise');
      return [{
        ...base,
        outcome,
        consequence: `${outcome}${why ? ` ${sentenceOf(why)}` : ''}${rejectsHeld(held, work)}${history}`,
        ...(why ? { reason: why } : {}),
        reruns,
        revision: { n: revisions.revision, max: REVISION_CEILING },
        suggestions,
      }];
    }
    // A stop under a parent stops the parent too: the label and the
    // consequence name it, so it never reads as ending this run alone.
    if (parent && base.label === STOP_HERE) base.label = `Stop ${lowered(parent.name)} here (nothing further runs)`;
    const outcome = optionOutcome(display, node, id, 'stop', { parent: parent?.name ?? null });
    return [{
      ...base,
      effect: 'stop',
      outcome,
      consequence: outcome,
      keeps,
      not_run: { next: next?.title ?? (later.length ? title(later[0]) : null), remaining: later.length },
    }];
  });
  listed.sort((a, b) => (EFFECT_ORDER[a.effect] ?? 2) - (EFFECT_ORDER[b.effect] ?? 2));
  // An open item names the option that settles it only while this gate offers it.
  for (const item of risks.open) {
    if (item.option !== undefined && !listed.some(option => option.id === item.option)) delete item.option;
  }

  const stopping = risks.stop.length > 0 && listed.some(option => option.recommended && option.effect === 'stop');
  // Why none is marked, as a word a driver routes by (`WITHHELD`).
  const kept = withheld !== null && recommended === null ? { withheld: withheld.word } : {};
  let reason = null;
  if (stopping) reason = risks.stop[0].risk;
  else if (withheld !== null && recommended === null) reason = withheld.reason;
  else if (settling && settling.option === recommended) reason = settling.reason;
  else if (advised && advised.option === recommended) reason = advised.reason;
  else if (preferred?.reason && preferred.option === recommended) reason = preferred.reason;
  else {
    // The reason argues for the option it stands beside: an open item is one
    // nothing marked as blocking — a blocking one recommends the stop — so it
    // is counted as going on with the run, never as a case for another option.
    // It names no step: the run's end is "finishing the run", and anything
    // else "going on". A checkpoint asked before any step it closes claims no
    // checked work: its reason is the definition's own, or none.
    const chosen = listed.find(option => option.recommended);
    const way = chosen?.next ?? next;
    const onto = way?.end && !parent ? 'finishing the run' : 'going on';
    if (unreported) reason = openingOf(display, node)?.reason ?? null;
    // One marked for before the next step is never said not to block it.
    else if (leavesOpen(risks.open) !== '') reason = risks.open.length === 1 ? 'the open item can wait until after this answer' : `none of the ${risks.open.length} open items has to be settled before this answer`;
    else if (risks.open.length === 1) reason = `the open item does not block ${onto}`;
    else if (risks.open.length) reason = `none of the ${risks.open.length} open items blocks ${onto}`;
    else if (way?.title) reason = `nothing open blocks ${onto}`;
    else reason = 'nothing open is left';
  }

  const gates = order.filter(gateId);
  // What kind of checkpoint the definition declares this gate to be: a label a reader routes by, read by nothing that classes the gate.
  const gateKind = gateKindOf(display, node);
  return {
    version: CHECKPOINT_VERSION,
    kind: CHECKPOINT_KIND.gate,
    node,
    ...(gateKind === null ? {} : { gate_kind: gateKind }),
    header: headerOf(display, node, closing.id),
    // A run that is one part of a larger delivery is asked the gate's part ask, which names the part.
    // Sent back by its own revise, it is asked again in the words the definition gives for that.
    ask: (sentBack(doc, node) ? revisedAskOf(display, node, inputsOf(doc).part) : null)
      ?? partAskOf(display, node, inputsOf(doc).part)
      ?? plainAskOf(display, node)
      ?? gateAsk(gateNode?.ask, title(closing.id), Object.hasOwn(titles ?? {}, node) ? titles[node] : null),
    headline: headline || null,
    progress: { checkpoint: gates.indexOf(node) + 1, checkpoints_max: gates.length, node: Math.min(at + 1, order.length), nodes_total: order.length },
    next,
    ...subjectKey(subject === null ? null : { path: subject.path, kind: subject.kind }),
    review,
    ...(more.length ? { more_artifacts: more } : {}),
    closed: unreported ? [] : closing.entries.filter(entry => entry.beside !== true).map(entry => ({ node: entry.id, title: title(entry.id), headline: entry.skipped ? null : entryHeadline(entry) || null, summary: entry.summary, ...(entry.stories?.length ? { stories: entry.stories } : {}), ...(entry.skipped ? { skipped: true } : {}) })),
    ...(second === null ? {} : { second_check: second }),
    ...(checkNotes.length ? { check_notes: checkNotes.map(each => each.text) } : {}),
    ...acceptedKey(closing, checkNotes),
    fixes,
    ...(unreviewed === null ? {} : { unreviewed_fixes: unreviewed }),
    ...(held.length ? { held } : {}),
    decisions,
    risks,
    ...(picks.length ? { picks: picks.map(({ choice, question, answer, redo, subrun }) => compact({ choice, question: questionShown(question), answer, redo, answered_in: subrun === undefined ? undefined : titleOf(titles, subrun) })) } : {}),
    // What the person asked to change since the last checkpoint, with the steps' replies.
    ...askedKeys(askedAt(doc, node)),
    // What became of the lines approved at an earlier checkpoint while not done, said at this one alone.
    ...earlierKey(earlierAt(doc, node, buildSteps(graph ?? { nodes: [...byId.values()] }))),
    recommended: { option: recommended, reason, ...kept },
    // A suite the project's rule kept out of local runs is owed to its CI: one
    // sentence of its own, which every form draws on a line no cut reaches.
    ...(owed === null ? {} : { owed_suite: owedSentence(owed) }),
    // A project with no tests to run says so the same way, in its place.
    ...(noTests === null ? {} : { no_tests: noTests }),
    ...evidenceKey(evidenceFiles(doc, runDir, ids)),
    options: listed,
    approves,
    run: { dir: runDir, dashboard: hasViewer(doc, runDir) ? path.join(runDir, 'dashboard.html') : null },
    truncated,
  };
}

/** The harmful risks a person accepted in the steps of `closing`, in the one line its checkpoint names them in, `{accepted_line}`; none a note on the check names already. Quoted, since an answer about a question that lists a risk is one about the risk. */
function acceptedKey(closing, notes) {
  const words = [...new Set(closing.entries.flatMap(entry => entry.risks).filter(item => item?.[RECORDED] && item.accepted !== undefined && isHarm(item.harm)).map(item => clipWords(oneLine(item.risk).replace(/[.\s]+$/, ''), 120)))]
    .filter(each => !notes.some(note => note.text.includes(each)));
  const rest = words.length - 2;
  return words.length === 0 ? {} : { accepted_line: `You accepted ${words.slice(0, 2).map(each => `"${each}"`).join(words.length === 2 ? ' and ' : ', ')}${rest > 0 ? ` and ${rest} more, under More details` : ''}.` };
}

/** The person's recorded answer that settled a point, with the title of the step that holds it when this run has that step. */
function answeredAs(answered, titles) {
  if (answered === undefined) return undefined;
  return { ...answered, ...(Object.hasOwn(titles ?? {}, answered.step) ? { step_title: titles[answered.step] } : {}) };
}

/**
 * The fixes no reviewer has read, of the browser checks this checkpoint closes
 * (`unreviewedFixes`), or null. A step that left no record of them counts what
 * it lists only when it settled a point with a proof, so a run from before the
 * record reads as it did.
 */
function unreviewedAt({ doc, runDir, recorded, byId, entries }) {
  for (const { id, fixes = [], risks = [] } of entries) {
    const artifacts = byId.get(id)?.outputs?.artifacts;
    if (!isPlainObject(artifacts) || !Object.values(artifacts).includes(browserReport())) continue;
    const settled = risks.map(riskOf).some(risk => risk?.proof !== undefined);
    return unreviewedFixes({ runDir, node: id, started: entryOf(recorded, id).started, listed: settled ? fixes.length : 0, changed: settled || fixes.length > 0 });
  }
  return null;
}

/** The lines `earlierAt` gives as the key a checkpoint and a request carry; none for an empty list. */
const earlierKey = lines => (lines.length ? { asked_earlier: lines } : {});

/**
 * The directions marked at the gates the stretch `ids` starts from, each
 * `{gate, choice}` with `choice` the person's answer (`markedChoice`). A mark
 * is recorded on a gate, not on a step a gate closes, so the stretch holds
 * none of it; the first checkpoint after it is where it is counted.
 */
function marksBefore({ doc, runDir, ids, recorded, byId, graph }) {
  const gates = [...new Set(ids.flatMap(id => needsOf(recorded, byId, id)))].filter(id => markingContinueOf(byId.get(id)) !== null);
  return gates.map(gate => ({ gate, choice: markedChoice({ doc, runDir, gate, graph }) }))
    .filter(({ choice }) => choice !== null && choice.by === 'operator');
}

/**
 * The run's outstanding held choices (`outstandingHeld`), in frozen order, as
 * the checkpoint lists them: `{node, step, question_id, question, decision,
 * class, floor?, rationale?, no_choice?}` — `step` the owning node's title,
 * read from `titles`, so every surface names the step wherever it ran;
 * `no_choice` on one no choice was taken for, its decision `NO_CHOICE`. Empty
 * under the default, where nothing is held.
 */
function heldOf(doc, titles) {
  return outstandingHeld(doc).map(({ node, question_id: questionId, item }) => compact({
    node,
    step: titleOf(titles, node),
    question_id: questionId,
    question: typeof item.question === 'string' && item.question.trim() !== '' ? item.question.trim() : undefined,
    decision: decisionOf(item)?.decision ?? '',
    class: classOf(item) ?? undefined,
    floor: Array.isArray(item.triage.floor) && item.triage.floor.length ? item.triage.floor.map(String) : undefined,
    rationale: typeof item.rationale === 'string' && item.rationale.trim() !== '' ? item.rationale.trim() : undefined,
    no_choice: isOpenHeld(item) ? true : undefined,
  }));
}

/** The class a decision the writer classed carries, or null for any other. */
function classOf(item) {
  return isPlainObject(item) && isPlainObject(item.triage) && typeof item.triage.class === 'string' && item.triage.class !== ''
    ? item.triage.class : null;
}

/**
 * What the autonomy policy says of this gate: its `triage` (null when the
 * policy does not class it), read with the family a step it closes proposed
 * for it (`gateTriage`), the `approves` entries — one `{node, ref, class,
 * floor?}` per value key a continue sets, classed as the policy classes the
 * value or else as it classes the gate, in the options' order, each key once
 * — the run's ceiling (`effectiveCeiling`, null when it has none), whether
 * the policy is the one the run recorded at its freeze (`matches`), and the
 * loader's own warnings. A run that recorded no hash never matches.
 */
function policyReading(doc, workflowName, node, options) {
  const { policy, hash, warnings } = loadPolicy();
  const recorded = isPlainObject(doc.orchestrator) ? doc.orchestrator.policy_hash : undefined;
  const ask = { policy, workflow: workflowName, id: node };
  const { triage: gate } = gateTriage({ doc, policy, workflow: workflowName, gate: node });
  const approves = [];
  const seen = new Set();
  for (const [, option] of continuesOf(options)) {
    for (const key of Object.keys(setsOf(option) ?? {})) {
      if (seen.has(key)) continue;
      seen.add(key);
      // A value the policy classes not is recorded with the gate's class (the writer's `judgeGates`).
      const triage = triageFor({ ...ask, kind: 'value', key }) ?? gate;
      if (triage !== null) approves.push({ node, ref: key, class: triage.class, ...(triage.floor ? { floor: triage.floor } : {}) });
    }
  }
  const ceiling = effectiveCeiling({ orchestrator: doc.orchestrator, policy, policyHash: hash });
  return { triage: gate, approves, ceiling, matches: typeof recorded === 'string' && recorded === hash, warnings };
}

/**
 * The panel `display/next.json` holds: the gate, its header and `panelOf`'s
 * glance and parts, with the run directory and each review file's `file://`
 * URL, so a reader links a file without resolving a path of its own. `title`
 * is the gate's own, null when the definition gives it none.
 */
function panelFor(node, checkpoint, runDir, title = null, earlier = 0, beside = []) {
  // The points of the steps `beside` were left open earlier, and are counted there.
  const open = checkpoint.risks.open.filter(risk => !beside.includes(risk.node));
  const panel = panelOf({ ...checkpoint, risks: { ...checkpoint.risks, open } }, title, earlier + checkpoint.risks.open.length - open.length);
  const parts = panel.parts.map(part => (part.key !== 'review' ? part : {
    ...part,
    files: part.files.map(file => ({ ...file, href: pathToFileURL(path.join(runDir, file.path)).href })),
  }));
  return { node, header: checkpoint.header, ...panel, parts, run_dir: runDir };
}

/** How many points without a record steps before those `closing` holds left open, as last said: none a step of it speaks of, whatever it says, and none of a step waiting to run again. */
function earlierOpen(doc, recorded, closing) {
  const here = closing.entries.flatMap(entry => entry.risks).map(riskOf).filter(risk => risk !== null);
  const own = new Set(closing.entries.map(entry => entry.id));
  return lastWords(doc).filter(({ node, risk, item }) => risk.tag === 'open' && !item[RECORDED] && !own.has(node) && entryOf(recorded, node).status === 'completed' && !here.some(each => sameMatter(each, risk))).length;
}

/**
 * A continue option's label. One written as a bare "Continue" names where the
 * run goes from the walk: a label naming two destinations — the design or the
 * last step — read wrong whenever a guard had already settled which one
 * runs. Any other label is the definition's own.
 */
function continueLabel(label, next, parent = null) {
  if (label !== BARE_CONTINUE || !next || next.waiting) return label;
  if (next.end) return parent ? sentenceOf(parentStep(parent)).slice(0, -1) : 'Finish the run';
  return next.title ? `Continue to ${lowered(next.title)}` : label;
}

/** The stop label the engine scopes to the parent a stop also ends. */
const STOP_HERE = 'Stop here';

/**
 * Where a run started by another run goes when this one ends: `{name, next?,
 * ends?}` — `name` the parent workflow's readable name, `next` the title of
 * the parent's step after the node that started this run, `ends` when the
 * parent has none. Read from the child's `orchestrator.parent` link: the
 * parent's state, its definition re-read as the gate brief reads its own, and
 * the walk from the parent's node simulated completed. A parent that cannot be
 * read, a definition that drifted or a walk that needs the child's values
 * leaves the name alone. Null for a run with no parent.
 */
export function parentOf(doc, runDir) {
  const link = isPlainObject(doc.orchestrator) ? doc.orchestrator.parent : null;
  if (!isPlainObject(link) || typeof link.run !== 'string' || link.run === '' || typeof link.node !== 'string') return null;
  const dir = path.join(projectRootOf(runDir, link), ...link.run.split('/'));
  let parentDoc;
  try {
    parentDoc = parse(fs.readFileSync(path.join(dir, 'orchestrator-state.yml'), 'utf8'));
  } catch {
    return { name: humanize(path.basename(link.run).replace(/^\d{4}-\d{2}-\d{2}-/, '')) };
  }
  const workflow = isPlainObject(parentDoc.workflow) ? parentDoc.workflow : {};
  const name = humanize(typeof workflow.name === 'string' && workflow.name !== '' ? workflow.name : path.basename(link.run));
  try {
    const current = reread(parentDoc, workflow, dir);
    if (current.drift || !current.graph) return { name };
    const recorded = isPlainObject(workflow.nodes) ? workflow.nodes : {};
    const way = walk({ graph: current.graph, recorded, gate: link.node, inputs: inputsOf(parentDoc), defaults: current.defaults });
    if (!way.ok) return { name };
    if (way.next === null) return (way.waiting ?? []).length ? { name } : { name, ends: true };
    return { name, next: titleOf(current.display.titles, way.next) };
  } catch {
    return { name };
  }
}

/** What this run's end does for its parent, as a step: `continue to <next>`, `finish <parent>` or `return to <parent>`. */
function parentStep(parent) {
  if (parent.next) return `continue to ${lowered(parent.next)}`;
  return parent.ends ? `finish ${lowered(parent.name)}` : `return to ${lowered(parent.name)}`;
}

/** The run's workflow name, `run` without one. */
function workflowName(doc) {
  const name = isPlainObject(doc.workflow) ? doc.workflow.name : null;
  return typeof name === 'string' && name !== '' ? name : 'run';
}

/** The continue label the engine completes with the destination. */
const BARE_CONTINUE = 'Continue';

/** `text` as a sentence of its own: a capital first letter and a closing stop. */
function sentenceOf(text) {
  const trimmed = text.trim();
  const opened = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(opened) ? opened : `${opened}.`;
}

/** `value` less its undefined and null fields. */
function compact(value) {
  return Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined && field !== null));
}

/** A summary's first sentence, for a skipped node's reason; null without one. */
function headline_(text) {
  return typeof text === 'string' && text.trim() !== '' ? headline(scalarText(text)) : null;
}

/**
 * The one-line ask of a gate the definition gives no question of its own
 * (`plainAskOf`), generated rather than read off the frozen `ask:`. A gate
 * the definition titles asks its own title as the question — `Approve the
 * research foundation?` — so two gates closing the same work never read alike.
 * Without a title: the lead of the gate's own ask — what finished, its
 * parentheses dropped — then one question, the same at every gate: is that
 * work ready to go on. Either way the ask names the work the gate approves,
 * never where the run goes: a destination read like a second question whenever
 * the step before had just opted into it, and the continue option's label and
 * the `Next:` line already say it. Without a lead the closing node's title says
 * what finished. An ask that does not end asking to continue is a question of
 * its own, kept as written. Exported for the gate-title lint, which holds every
 * built-in definition to one distinct ask per gate.
 */
export function gateAsk(ask, closingTitle, gateTitle = null) {
  const text = typeof ask === 'string' ? scalarText(ask) : '';
  const asks = ASKS_TO_CONTINUE.exec(text);
  if (text !== '' && !asks) return text;
  if (typeof gateTitle === 'string' && gateTitle.trim() !== '') return `${gateTitle.trim().replace(/[.!?]+$/, '')}?`;
  let lead = asks ? asks[1].replace(PARENTHESIS, '').trim() : '';
  if (lead === '') lead = `${closingTitle} complete.`;
  if (!/[.!?]$/.test(lead)) lead = `${lead}.`;
  return `${lead} ${READY}`;
}

/** The question every generated ask ends with. */
const READY = 'Ready to go on?';

/**
 * The main files the nodes before this stretch wrote that are on disk, newest
 * first, task-folder relative: what a stop keeps beside the files under review.
 */
function earlierFiles(doc, runDir, ids) {
  const sources = artifactSources(doc);
  const files = [];
  for (const id of [...ids].reverse()) {
    for (const artifact of sources.flatMap(source => source(id))) {
      if (artifact.role && artifact.role !== 'primary') continue;
      if (typeof artifact.path !== 'string' || artifact.path === '' || artifact.path.includes('${')) continue;
      const file = path.resolve(runDir, artifact.path);
      try {
        if (!fs.statSync(file).isFile()) continue;
      } catch {
        continue;
      }
      files.push(path.relative(runDir, file).split(path.sep).join('/'));
    }
  }
  return files.slice(0, KEEPS_MAX);
}

// ---------------------------------------------------------------------------
// the read-only re-read
// ---------------------------------------------------------------------------

/**
 * Whether `gate` is asked again because its own revise sent the run back: its
 * last answer is one of its revise options, applied. A gate reset by another
 * gate's revise, or by a changed held choice, is not.
 */
function sentBack(doc, gate) {
  const entry = doc.workflow?.nodes?.[gate];
  const last = gateAnswer(doc.node_summaries?.[gate]?.decisions);
  return last !== null && Object.hasOwn(last, 'attempt') && isPlainObject(entry?.reruns) && Object.hasOwn(entry.reruns, last.option);
}

/**
 * The frozen definition, re-read and re-resolved: `{graph, defaults, display,
 * digest, drift}`. `graph` is kept even under a hash mismatch — its needs and
 * options are still the best knowledge of the gate — and is null only when
 * nothing resolves. `defaults` is the re-read document's `inputs.<k>.default`
 * map, since the resolved graph carries no inputs. `display` is the merged
 * display block: the titles the `Next:` line names nodes by — read off the same
 * sources, so the brief and the dashboard call a node the same thing — and the
 * option labels and headers the picker shows.
 */
export function reread(doc, workflow, runDir) {
  const drifted = (graph = null, defaults = {}, display = displayOf()) => ({ graph, defaults, display, digest: digest(graph?.graph_hash), drift: true });
  const file = definitionPathOf(doc, runDir);
  if (file === null) return drifted();
  const definition = readDefinition(file);
  if (definition.doc === null || definition.errors.length) return drifted();

  const root = projectRootOf(runDir);
  const overlays = [];
  for (const overlay of Array.isArray(workflow.overlays) ? workflow.overlays : []) {
    const read = typeof overlay === 'string' ? readDefinition(path.resolve(root, overlay)) : null;
    if (!read || read.doc === null || read.errors.length) return drifted();
    overlays.push(read);
  }

  // A newer format is resolved on its structure alone, as the entry point does;
  // the hash comparison is what still has to hold.
  const version = definition.doc.version;
  const degraded = version !== undefined && version !== null && version !== KNOWN_VERSION ? [NEWER_FORMAT] : [];
  // A re-read of a frozen run: the checks only an author acts on stay out.
  const graph = resolve({ definition, overlays, profile: workflow.profile ?? null, degraded, reread: true });
  const defaults = defaultsOf(definition.doc);
  const display = displayOf({ definition, overlays, profile: workflow.profile ?? null });
  if (!graph.ok) return drifted(null, defaults, display);

  const frozen = digest(workflow.graph_hash);
  const now = digest(graph.graph_hash);
  return { graph, defaults, display, digest: now, drift: frozen === null || frozen !== now };
}

function defaultsOf(definition) {
  const inputs = isPlainObject(definition.inputs) ? definition.inputs : {};
  const defaults = {};
  for (const [key, declared] of Object.entries(inputs)) {
    if (isPlainObject(declared) && Object.hasOwn(declared, 'default')) defaults[key] = declared.default;
  }
  return defaults;
}

function inputsOf(doc) {
  const orchestrator = isPlainObject(doc.orchestrator) ? doc.orchestrator : {};
  const options = isPlainObject(orchestrator.options) ? orchestrator.options : {};
  return withStageGuards(isPlainObject(options.inputs) ? options.inputs : {}, doc);
}

// ---------------------------------------------------------------------------
// the closing node
// ---------------------------------------------------------------------------

/** A node's needs: the frozen record when it carries one, else the resolved graph's. */
function needsOf(recorded, byId, id) {
  const frozen = entryOf(recorded, id).needs;
  if (Array.isArray(frozen)) return frozen.map(String);
  const resolved = byId.get(id)?.needs;
  return Array.isArray(resolved) ? resolved : [];
}

function isGate(recorded, byId, id) {
  return entryOf(recorded, id).kind === 'gate' || byId.get(id)?.type === 'gate';
}

/**
 * What this gate closes, as `{direct, stretch}`.
 *
 * `direct` is the nodes it needs, in order. A need that is itself a gate is
 * replaced by that gate's own needs, recursively, so the brief never renders
 * another gate's answer as this one's summary. One of these must have recorded
 * a summary, because they are the nodes that just closed.
 *
 * `stretch` is everything behind them: their needs, walked back until a gate,
 * which is where the previous brief already reported. A node an overlay placed
 * before a node this gate closes is in here, and so is any node since the
 * previous gate that no gate needed directly — neither was ever shown to the
 * operator, and this is the gate that moves past them.
 *
 * Exported for `node-brief`, whose `feeds:` line names the gates a step closes
 * by this same answer.
 */
export function closingCandidates(recorded, byId, gate) {
  const { direct, visited: seen } = closedBy(gate, id => needsOf(recorded, byId, id), id => isGate(recorded, byId, id));
  const stretch = [];
  const behind = id => {
    for (const need of needsOf(recorded, byId, id)) {
      if (seen.has(need)) continue;
      seen.add(need);
      if (isGate(recorded, byId, need)) continue;
      stretch.push(need);
      behind(need);
    }
  };
  for (const id of direct) behind(id);
  return { direct, stretch };
}

/**
 * Every node of the stretch that recorded a summary, folded into the one
 * `{id, sections, fixes, decisions, risks}` the renderer draws, or null when none of
 * the `direct` nodes carries one — a summary further back never stands in for
 * the summary of the node that closed.
 *
 * The direct nodes come first and the rest after them, each group in frozen
 * order. A direct node that was skipped and wrote nothing reads `Skipped.`, so a
 * gate that closes two nodes shows both whether the second ran or not; it never
 * counts as the closing summary. One node renders exactly as it always has, as
 * one untitled section. Several are each a section named by the node's title,
 * which the budget trims one by one rather than from the end, and their
 * fixes, decisions and risks are pooled in the same order, so a `recommend stop:`
 * from any of them decides the recommendation. An item two of them recorded is
 * pooled once, where it first appears, so a repeat never takes a line or a
 * count of its own. With `skippedLeads` — a gate asked while choices are held
 * — a stretch whose direct nodes were all skipped is led by the first of them,
 * and its *Done* line reads `Skipped.`.
 *
 * With `byId`, the resolved graph's nodes, a direct node that ran and asked the
 * decision areas of a node behind it speaks for what is still open: it writes
 * its risks after the answers, so the producer's `open` risks, written before
 * any answer, are not pooled, but for one marked with a harm or left as a choice (`isMarked`). Its trade-offs, follow-ups, stops and settled
 * items are.
 *
 * A matter two of them record under one name, or in the same words, one as
 * `open` and one as `later`, is read as the later step reads it
 * (`latestReading`).
 */
function closingStretch(doc, recorded, direct, stretch, titles, skippedLeads = false, byId = null) {
  const sources = summarySources(doc);
  const order = Object.keys(recorded);
  const sorted = ids => [...ids].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const skipped = id => (entryOf(recorded, id).status === 'skipped'
    ? { id, summary: SKIPPED, fixes: [], decisions: [], risks: [], skipped: true } : null);
  // A `later` item stands only while its step is still to run.
  const due = entry => ({ ...entry, risks: entry.risks.map(item => laterWhileAhead(item, entry.id, { doc, recorded, titles })) });
  const closing = sorted(direct).map(id => summaryOf(sources, id) ?? skipped(id)).filter(Boolean).map(due);
  const lead = closing.find(entry => !entry.skipped) ?? (skippedLeads ? closing[0] : undefined);
  if (!lead) return null;
  const asked = new Set(closing.filter(entry => !entry.skipped).map(entry => areasProducer(byId?.get(entry.id))).filter(Boolean));
  const answered = entry => (asked.has(entry.id)
    ? { ...entry, risks: entry.risks.filter(item => riskOf(item)?.tag !== 'open' || isMarked(item)) } : entry);
  const entries = latestReading([...closing, ...sorted(stretch).map(id => summaryOf(sources, id)).filter(Boolean).map(due).map(answered)], recorded);
  if (entries.length === 1) return closingOf(lead);
  return {
    id: lead.id,
    entries,
    sections: entries.map(entry => ({ title: titleOf(titles, entry.id), text: entry.summary })),
    fixes: distinct(entries.flatMap(entry => entry.fixes), fixKey),
    decisions: distinct(entries.flatMap(entry => entry.decisions)),
    risks: distinct(entries.flatMap(entry => entry.risks), item => (item?.[RECORDED] ? item.point : itemText(item, true))),
    stories: distinct(entries.flatMap(entry => entry.stories ?? [])),
  };
}

/**
 * `entries` with one reading of each matter two steps tagged apart: an `open`
 * or a `later` risk is left out of its entry when a step after it in `order`,
 * the frozen order, records a risk in the same words under any other tag. The
 * later step read the matter again — it settled it, a step still to run does,
 * or nothing does after all — so its reading stands, and the matter is
 * never shown both as waiting on the person and as handled.
 *
 * An open point has a name (`pointName`), and items under one name are one
 * matter in whatever words: the newest reading alone stands, whatever its tag,
 * so what a person reads is what was found last. Newest is by when the steps
 * finished, since a step sent back can finish after one behind it.
 *
 * Without a name the words are the risk's own text, compared by `itemKey`; the
 * `change` is each item's own. An item reworded matches nothing, and both stay:
 * the person sees one item too many, never one too few. A `later` item whose
 * step is no longer ahead reads `open` here (`laterWhileAhead`) and gives way
 * to any later reading.
 */
function latestReading(entries, recorded) {
  const reread = rereadBy(entries, recorded);
  return entries.map((entry, index) => (reread[index].size
    ? { ...entry, risks: entry.risks.filter((_item, position) => !reread[index].has(position)) } : entry));
}

/**
 * For each of `entries`, the positions in its `risks` of the items a later
 * step read again (`latestReading`): a set per entry, empty for most.
 */
function rereadBy(entries, recorded) {
  const read = entries.map(entry => entry.risks.map(item => {
    const risk = riskOf(item);
    // A point on the record stands once already, as it is now.
    if (!risk || item?.[RECORDED]) return null;
    // A choice is settled by its recorded answer, never by a plain item in its words.
    const waits = Boolean(item?.[WAS_LATER]) || risk.tag === 'open' || risk.tag === 'later';
    return { key: waits || !risk.ways ? itemKey(risk.risk) : '', waits, unsaid: Boolean(item?.[UNSAID]), choice: Boolean(risk.ways), tag: item?.[WAS_LATER] ? WAS_LATER : risk.tag, point: risk.point ?? null, whole: pointKey(risk) };
  }));
  const order = Object.keys(recorded);
  const at = index => order.indexOf(entries[index].id);
  const ended = index => (Object.hasOwn(recorded, entries[index].id) ? String(entryOf(recorded, entries[index].id).completed ?? '') : '');
  const newer = (other, index) => {
    const [theirs, own] = [ended(other), ended(index)];
    return theirs !== '' && own !== '' && theirs !== own ? theirs > own : at(other) > at(index);
  };
  const named = (own, each) => own.point !== null && each.point === own.point && (each.tag !== own.tag || each.whole !== own.whole);
  const keeps = (own, each) => each.unsaid && own.tag === 'open' && own.key !== '' && own.key === each.key;
  const again = (own, index) => read.some((risks, other) => other !== index && risks.some(each => each !== null && !keeps(own, each)
    && ((newer(other, index) && named(own, each)) || (at(other) > at(index) && own.waits && own.key !== '' && each.key === own.key && (each.waits || !own.choice) && each.tag !== own.tag))));
  return read.map((risks, index) => new Set(risks.flatMap((own, position) => (own !== null && again(own, index) ? [position] : []))));
}

/**
 * `items` less every one whose text repeats an earlier one's, the first kept.
 * Items compare as they read — a leading slug key dropped, the rest by
 * `itemKey` — so the same finding recorded by two nodes is one item.
 */
function distinct(items, textOf = item => itemText(item, true)) {
  const seen = new Set();
  return items.filter(item => {
    const key = itemKey(textOf(item));
    if (!key) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Marks a `later` item whose step has ended, so that a later step's reading of the matter stands for it; never printed. */
const WAS_LATER = Symbol('was later');

/** Marks one of those nobody spoke to: it takes no place from an open item in the same words, whose own `change` still says what settles it. */
const UNSAID = Symbol('unsaid');

/** A recorded risk as an object, a string's leading tag read. */
const plainRisk = item => (isPlainObject(item) ? item : riskOf(item));

/**
 * A `later` risk of step `by` as the gate reads it: itself while the step it
 * names is still to run. Once that step has finished or been skipped, it is
 * what a step after `by` last said of the matter (`lastReading`), or `open`
 * with a change that says nobody spoke to it — what the step was going to do
 * about it is no longer true. A choice, or an item naming no step of the run,
 * only turns `open`.
 */
function laterWhileAhead(item, by, { doc, recorded, titles }) {
  if (!isPlainObject(item) || item.tag !== 'later') return item;
  const step = riskOf(item)?.step;
  const status = step !== undefined && Object.hasOwn(recorded, step) ? entryOf(recorded, step).status ?? 'pending' : null;
  if (status !== null && status !== 'completed' && status !== 'skipped') return item;
  const { step: _step, ...rest } = item;
  if (status === null || riskOf(item).ways) return { ...rest, tag: 'open' };
  const last = lastReading(doc, riskOf(item), { by });
  if (last !== null) return { ...plainRisk(laterWhileAhead(last.item, last.node, { doc, recorded, titles })), [WAS_LATER]: true };
  const ended = status === 'skipped' ? 'did not run' : 'ended without saying what became of it';
  return { ...rest, tag: 'open', change: `settle it now: it was left for ${titleOf(titles, step)}, which ${ended}`, [WAS_LATER]: true, [UNSAID]: true };
}

/**
 * The open points a person already read and went past before the checkpoint
 * `node`, as a set of their names and `pointKey`s (`isPast`). A step two checkpoints close is gathered at
 * both, and a later step may name an earlier point again, so the same point
 * would be listed at each.
 *
 * Only what the person is sure to have read counts. The earlier checkpoint is
 * one their own answer continued: not the project's config, a host or someone
 * answering for them. Its question listed the point itself, with its words
 * (`drawnRisks`; a mere count is no reading), and as open: one it showed as a later step's to
 * settle is new once nothing settled it. Of a joined line only the point it
 * names was listed. Checkpoints are read in the frozen
 * order, since each left out what the ones before it had listed.
 */
function wentPast({ doc, runDir, recorded, byId, node, titles, display }) {
  const past = new Set();
  const sources = summarySources(doc);
  const order = frozenIds(recorded);
  for (const gate of order.slice(0, Math.max(0, order.indexOf(node)))) {
    if (!isGate(recorded, byId, gate) || entryOf(recorded, gate).status !== 'completed') continue;
    const { decisions } = sources.flatMap(source => source(gate))[0] ?? {};
    const answer = currentAnswer(decisions);
    if (answer?.by !== 'operator' || !byPerson(answer) || !continuesOf(byId.get(gate)?.options).some(([id]) => id === answer.option)) continue;
    const { direct, stretch } = closingCandidates(recorded, byId, gate);
    const ids = [...direct, ...stretch];
    const closed = direct.length ? closingStretch(doc, recorded, direct, stretch, titles, true, byId) : null;
    if (closed === null) continue;
    const handled = new Set(ids.flatMap(id => summaryOf(sources, id)?.risks ?? []).map(riskOf)
      .filter(risk => risk?.tag === 'later').flatMap(risk => [itemKey(risk.risk), ...(risk.point ? [risk.point] : [])]));
    const read = distinct(ledBySubject(weighed(closed), subjectOfGate({ doc, runDir, display, gate, ids, byId })).entries.flatMap(entry => entry.risks).filter(item => !item?.[RECORDED]), item => riskOf(item)?.risk ?? '')
      .map(riskOf).filter(risk => risk !== null && !risk.ways);
    const stops = read.filter(risk => risk.tag === 'stop').length;
    const open = read.filter(risk => risk.tag === 'open' && !handled.has(itemKey(risk.risk)) && !handled.has(risk.point) && !isPast(past, risk));
    const lines = pointLines(open).slice(0, Math.max(0, RISK_CAP - stops));
    if (lines.length === 0) continue;
    const drawn = drawnRisks({ doc, runDir, gate, past, decisions });
    const listed = lines.filter(line => drawn === null || drawn.has(lineKey(line.text))).map(line => line.point);
    for (const risk of listed) {
      // Two points may name one finding: its number stands for them only when both were read.
      const alone = !namesFinding(risk.point) || open.every(each => each.point !== risk.point || listed.includes(each));
      for (const key of [pointKey(risk), ...(risk.point && alone ? [risk.point] : [])]) {
        past.add(key);
        // Read under a mark, a point was read under every weaker one too.
        if (RISK_HOLDS.includes(risk.holds)) for (const holds of RISK_HOLDS.slice(RISK_HOLDS.indexOf(risk.holds))) past.add(marked(key, holds));
      }
    }
  }
  return past;
}

/**
 * The lines the question of the checkpoint `gate` listed its open points in,
 * as a set of `itemKey`s, or null when it cannot be drawn again. It is drawn in
 * the profile that has the least room. One left by going past an open choice
 * was answered on the choice's own question, which lists none.
 */
function drawnRisks({ doc, runDir, gate, past, decisions }) {
  if (Array.isArray(decisions) && decisions.some(isLeftOpen)) return new Set();
  try {
    const { ok, picker } = gateBrief({ state: path.join(runDir, 'orchestrator-state.yml'), doc, node: gate, form: 'json', picker: 'rich', choices: 'past', briefAnswered: true, seen: past });
    return ok ? new Set(picker.question.split('\n').filter(line => line.startsWith('- ')).map(line => lineKey(line.slice(2)))) : null;
  } catch {
    return null;
  }
}

/** The names of the points on the record (`point-record.mjs`) the question of the checkpoint `gate` lists, those it only counts left out; none where it cannot be drawn. */
export const listedAt = given => shownAt(given).listed;

/** The checkpoint `gate` as the terminal asks it: what its question holds is what a person read there. */
const shownQuestion = ({ state, doc = null, gate }) => gateBrief({ state, doc, node: gate, form: 'json', picker: 'rich', choices: 'past', briefAnswered: true });

/**
 * What a driver shows at the checkpoint `gate`: its `ask` and every risk open
 * there, without the limit and the count of a terminal question, each as
 * `{risk, point, …}`; null where it cannot be drawn.
 */
export function wholeAt({ state, doc = null, gate }) {
  try {
    const { ok, checkpoint } = shownQuestion({ state, doc, gate });
    return ok ? { ask: checkpoint.ask, risks: checkpoint.risks.open.filter(risk => !risk.ways) } : null;
  } catch {
    return null;
  }
}

/** The same as `shownAt` for a run with a driver, whose question holds each of them whole. */
export function wholeShownAt({ doc, runDir, gate }) {
  const risks = wholeAt({ state: path.join(runDir, 'orchestrator-state.yml'), doc, gate })?.risks ?? [];
  return { listed: risks.map(risk => risk.point).filter(name => isRecorded(doc, name)), open: risks.map(risk => risk.risk) };
}

/** The same as `listed`, with the words of every risk open at the checkpoint, `open`. */
export function shownAt({ doc, runDir, gate }) {
  try {
    const { ok, picker, checkpoint } = shownQuestion({ state: path.join(runDir, 'orchestrator-state.yml'), doc, gate });
    if (!ok) return { listed: [], open: [] };
    const drawn = new Set(picker.question.split('\n').filter(line => line.startsWith('- ')).map(line => lineKey(line.slice(2))));
    const listed = pointLines(checkpoint.risks.open.filter(risk => !risk.ways && !(isRecorded(doc, risk.point) && seenBefore(doc, risk.point, gate))))
      .filter(line => drawn.has(lineKey(line.text))).map(line => line.point.point).filter(name => isRecorded(doc, name));
    return { listed, open: checkpoint.risks.open.filter(risk => !risk.ways).map(risk => risk.risk) };
  } catch {
    return { listed: [], open: [] };
  }
}

/** How a person read a risk before the checkpoint `gate`, for one on the record (`seenBefore`); undefined for any other. */
const readAt = (doc, gate) => risk => (isRecorded(doc, risk.point) ? seenBefore(doc, risk.point, gate) : undefined);

/** What `past` holds beside the name or `pointKey` of a point that was listed with what it holds up. */
const marked = (key, holds) => `${key}\n${holds}`;

/**
 * Whether `past` (`wentPast`) holds the open point `risk`: by its name,
 * whatever its words are now, else by its words and change. One that says what
 * it holds up is past only where it was listed with that mark or a stronger
 * one: having read it as less is no reading of what it has become.
 */
function isPast(past, risk) {
  const has = key => past.has(RISK_HOLDS.includes(risk.holds) ? marked(key, risk.holds) : key);
  return (risk.point !== undefined && has(risk.point)) || has(pointKey(risk));
}

/**
 * A copy of `checkpoint` whose open points in `past` are marked, for what a
 * person reads in session.
 * A choice is never one of them, nor a stop, nor a point any step of the
 * stretch `closing` holds with a new change: a checkpoint lists a text once,
 * so the change it shows may be the earlier step's. A point on the record is
 * one by what its record says of it (`readOf`), marked too where its words
 * changed since.
 */
function withPast(checkpoint, past, closing, readOf) {
  const renewed = new Set(closing.entries.flatMap(entry => entry.risks).map(riskOf)
    .filter(risk => risk?.tag === 'open' && !isPast(past, risk)).map(risk => itemKey(risk.risk)));
  const open = checkpoint.risks.open.map(risk => {
    const read = risk.ways ? null : readOf(risk);
    if (read) return { ...risk, went_past: true, ...(read.reworded ? { reworded: true } : {}) };
    return read === undefined && isPast(past, risk) && !renewed.has(itemKey(risk.risk)) ? { ...risk, went_past: true } : risk;
  });
  return { ...checkpoint, risks: { ...checkpoint.risks, open } };
}

/**
 * The first of `candidates` with a filled summary — the fallback's nearest
 * recorded node, when what the gate closes is unknown.
 */
function closingNode(doc, candidates) {
  const sources = summarySources(doc);
  for (const id of candidates) {
    const found = summaryOf(sources, id);
    if (found) return closingOf(found);
  }
  return null;
}

/**
 * The empty stretch of a gate that closes no step, under the gate's own id:
 * the headline the definition gives it (`display.opening_checkpoints`) as its
 * one section, else nothing, and nothing fixed, decided or open.
 */
function nothingYet(gate, display) {
  const given = openingOf(display, gate)?.headline;
  const headline = typeof given === 'string' && given.trim() !== '' ? given.trim() : null;
  return closingOf({ id: gate, summary: headline ?? '', headline, fixes: [], decisions: [], risks: [], stories: [] });
}

/** One node's summary as the renderer draws it: a single section, untitled. */
function closingOf(entry) {
  const { id, summary, fixes, decisions, risks, stories } = entry;
  return { id, entries: [entry], sections: [{ title: null, text: summary }], fixes, decisions, risks, stories };
}

/**
 * `closing` with the open points on the record that stand at other steps, each
 * under its step: a point that could harm somebody is in every question until
 * it is settled. `at` is an earlier checkpoint drawn again, which had only
 * those its question listed.
 */
function withBeside(doc, closing, { recorded, titles, at = null }) {
  const found = openBeside(doc, closing.entries.map(entry => entry.id))
    .filter(({ item }) => at === null || doc.points[item.point].some(each => each.is === 'seen' && each.node === at))
    .map(({ node, item }) => ({ node, item: laterWhileAhead(item, node, { doc, recorded, titles }) }));
  const beside = [...new Set(found.map(({ node }) => node))].map(id => ({ id, beside: true, summary: '', headline: null, fixes: [], decisions: [], risks: found.filter(({ node }) => node === id).map(({ item }) => item) }));
  return found.length === 0 ? closing : { ...closing, entries: [...closing.entries, ...beside], risks: [...closing.risks, ...beside.flatMap(entry => entry.risks)] };
}

/** What a fix compares by when two nodes recorded it: the text a reader sees. */
function fixKey(item) {
  const fix = fixOf(item);
  return fix ? fixText(fix) : '';
}

/**
 * One node's `{id, summary, fixes, decisions, risks, stories}`, or null when it carries no
 * summary. `stories` is what it drafted for the person to confirm at the gate. `fixes` is its `fixes_applied`: what it changed without asking, which
 * the brief lists apart from what it decided.
 *
 * Each field is picked on its own from the first source carrying it filled — the
 * dashboard's `pick` rule, mirrored rather than imported so the projection stays
 * free to change what it draws. The one source is the node's `node_summaries`
 * entry; a context block's `phase_summaries`, which an older run may carry, is
 * not read.
 */
function summaryOf(sources, id) {
  const entries = sources.flatMap(source => source(id));
  const picked = {};
  for (const field of ['summary', 'headline', 'fixes_applied', 'decisions', 'risks', 'stories']) {
    const entry = entries.find(candidate => filled(candidate[field]));
    if (entry) picked[field] = entry[field];
  }
  if (typeof picked.summary !== 'string') return null;
  // An earlier attempt's answer to a question asked again is history: the
  // brief shows and counts the answers in effect.
  const decisions = list(picked.decisions);
  return {
    id,
    summary: picked.summary,
    headline: typeof picked.headline === 'string' ? picked.headline : null,
    fixes: list(picked.fixes_applied),
    decisions: decisions.filter(item => !isEarlierAnswer(item, decisions)),
    risks: list(picked.risks),
    stories: list(picked.stories),
  };
}

/** Each source as a function of a node id to the entries it holds for it. */
function summarySources(doc) {
  const sources = [];
  if (isPlainObject(doc.node_summaries)) {
    const map = doc.node_summaries;
    sources.push(id => (Object.hasOwn(map, id) && isPlainObject(map[id]) ? [map[id]] : []));
  }
  return sources;
}

function filled(value) {
  return (typeof value === 'string' && value.trim() !== '') || (Array.isArray(value) && value.length > 0);
}

function list(value) {
  return Array.isArray(value) ? value : [];
}

// ---------------------------------------------------------------------------
// the walker
// ---------------------------------------------------------------------------

/**
 * The node that will actually run once `gate` is answered with a continue
 * option: `{ok, next, skipped}` with `next` null at the end of the run, or a
 * `gate-brief-value-missing` refusal.
 *
 * Only nodes downstream of the gate are considered — those whose transitive
 * `needs` closure contains it. Everything else is history or a parallel branch,
 * and neither is what this answer moves forward.
 *
 * The gate is simulated as completed — and, when `sets` is given, as holding
 * the values that continue option sets, so each continue is walked on its own
 * answer. Then, in resolved order, the first pending in-scope node whose needs are all
 * settled is taken. An `on: failure` node none of whose needs ended badly is
 * simulated as skipped and the loop goes on; otherwise, without a `when` it is
 * next, and with one a true guard makes it next and a false one simulates a
 * skip and the loop goes on. A gate the skip-guard rule asks (`skipGuardAsks`)
 * is next whatever its guard reads.
 */
export function walk({ graph, recorded: held, gate, inputs = {}, defaults = {}, sets = null }) {
  // The reserved closing checkpoint is never a node of the graph walked.
  const nodes = (graph?.nodes ?? []).filter(entry => entry.id !== HELD_APPROVAL);
  const byId = new Map(nodes.map(entry => [entry.id, entry]));
  const downstream = downstreamOf(nodes, gate);
  // The answer simulated: a continue option that sets the gate's values walks
  // with them recorded, as the writer will record them.
  const recorded = isPlainObject(sets) ? { ...held, [gate]: { ...entryOf(held, gate), values: { ...sets } } } : held;

  const status = new Map();
  for (const entry of nodes) status.set(entry.id, entryOf(recorded, entry.id).status ?? 'pending');
  status.set(gate, 'completed');

  const skipped = [];
  for (;;) {
    const ready = nodes.find(entry => downstream.has(entry.id)
      && status.get(entry.id) === 'pending'
      && readinessOf(entry, status) !== 'waiting');
    if (!ready) {
      // A node on another branch whose guard already reads false is skipped
      // when the run reaches it, so nothing downstream waits on it. Its skip
      // is not this answer's doing, and is listed nowhere.
      const passed = nodes.find(entry => !downstream.has(entry.id) && entry.id !== gate
        && status.get(entry.id) === 'pending'
        && readinessOf(entry, status) === 'ready'
        && typeof entry.when === 'string'
        && !skipGuardAsks(entry, nodeKindIn(byId))
        && falseGuard(entry.when, { byId, recorded, status, inputs, defaults }));
      if (passed) {
        status.set(passed.id, 'skipped');
        continue;
      }
      return { ok: true, next: null, skipped, waiting: blockers(nodes, downstream, status) };
    }
    // An `on: failure` node whose needs all ended well has nothing to recover
    // from: it is skipped exactly as a false guard skips a node.
    if (readinessOf(ready, status) === 'skip') {
      status.set(ready.id, 'skipped');
      skipped.push(ready.id);
      continue;
    }
    if (typeof ready.when !== 'string') return { ok: true, next: ready.id, skipped };
    if (skipGuardAsks(ready, nodeKindIn(byId))) return { ok: true, next: ready.id, skipped };
    // No held-choice rule here: the gate being briefed approves every
    // outstanding held choice with its continue, so the next gate never
    // carries one and its guard decides as it always has.

    const guard = evaluate(ready.when, { byId, recorded, status, inputs, defaults });
    if (!guard.ok) return guard;
    if (guard.value) return { ok: true, next: ready.id, skipped };
    status.set(ready.id, 'skipped');
    skipped.push(ready.id);
  }
}

/** Whether a guard reads false now; one that cannot be read yet is not. */
function falseGuard(when, context) {
  const guard = evaluate(when, context);
  return guard.ok && !guard.value;
}

/**
 * What the downstream nodes still pending wait on, once nothing downstream is
 * ready: every unmet need that is not itself one of those pending nodes — a
 * parallel branch outside the gate's reach, most often. Empty when nothing
 * downstream is pending, which is the end of the run.
 */
function blockers(nodes, downstream, status) {
  const pending = new Set(nodes.filter(entry => downstream.has(entry.id) && status.get(entry.id) === 'pending').map(entry => entry.id));
  const waiting = new Set();
  for (const entry of nodes) {
    if (!pending.has(entry.id)) continue;
    for (const need of list(entry.needs)) {
      if (!pending.has(need) && !settles(status.get(need), entry.on)) waiting.add(need);
    }
  }
  return nodes.map(entry => entry.id).filter(id => waiting.has(id));
}


/**
 * Whether a predecessor in `state` no longer holds back a node with this `on`.
 * Under the default (`success`) only a need that ended well does; under
 * `failure` and `always` any need that has ended does. Which of those a
 * `failure` node then does — run, or be skipped because nothing failed — is
 * the walker's decision, made once every need has settled.
 */
function settles(state, on) {
  if (ENDED_OK.has(state)) return true;
  return ENDED_BADLY.has(state) && (on === 'failure' || on === 'always');
}

/**
 * `readiness` for a graph node, read off the statuses its needs hold now.
 * Exported for `node-brief`, which records a step's start only once it is ready.
 */
export function readinessOf(entry, status) {
  return readiness(list(entry.needs).map(need => status.get(need)), entry.on);
}

/** The first option id, in resolved order, whose effect is `effect`; else null. */
function optionWith(options, effect) {
  if (!isPlainObject(options)) return null;
  for (const [key, option] of Object.entries(options)) {
    if ((isPlainObject(option) ? option.effect : option) === effect) return key;
  }
  return null;
}

/**
 * A `when` guard: true when any of its `||` terms is, a term true when every
 * one of its `&&` operands is (grammar § 7). `{ok, value}`, or the
 * value-missing refusal when no term reads true and a term with no operand
 * reading false reads a value a completed node never recorded — a term that
 * reads true decides the guard, and an operand that reads false decides its
 * term, whatever another one would have said.
 * Exported for `node-brief`, whose `when:` line reads a guard by this rule.
 */
export function evaluate(when, context) {
  let refusal = null;
  for (const term of guardTerms(when)) {
    const read = evaluateTerm(term, when, context);
    if (read.ok && read.value) return read;
    if (!read.ok) refusal ??= read;
  }
  return refusal ?? { ok: true, value: false };
}

/** One `&&` term: false once an operand reads false, else the first refusal, else true. */
function evaluateTerm(term, when, context) {
  let refusal = null;
  for (const operand of term) {
    const read = evaluateReference(operand, when, context);
    if (read.ok && !read.value) return read;
    if (!read.ok) refusal ??= read;
  }
  return refusal ?? { ok: true, value: true };
}

/**
 * One `when` reference, honouring a leading `!`. `{ok, value}`, or the
 * value-missing refusal when a completed node never recorded the value its
 * successor is guarded on. `when` is the whole guard, for the message.
 */
function evaluateReference(operand, when, { byId, recorded, status, inputs, defaults }) {
  const stage = STAGE_WHEN.exec(operand);
  if (stage) return { ok: true, value: (inputs[`stages.${stage[2]}`] === true) !== (stage[1] === '!') };
  const match = WHEN.exec(operand);
  if (!match) return { ok: true, value: false };
  const [, bang, owner, , key] = match;
  const negate = value => ({ ok: true, value: bang === '!' ? !value : value });

  if (owner === 'inputs') {
    if (Object.hasOwn(inputs, key)) return negate(inputs[key] === true);
    if (Object.hasOwn(defaults, key)) return negate(defaults[key] === true);
    return negate(false);
  }

  // A node that did not complete emits nothing, so every value it declares
  // reads as false (SKILL.md, recording an outcome).
  if (NO_VALUES.has(status.get(owner))) return negate(false);

  // A gate holds the values its chosen continue option sets, recorded by the
  // writer from the answer, so it is read exactly as a task node's are.
  const held = entryOf(recorded, owner).values;
  if (status.get(owner) === 'completed' && isPlainObject(held) && typeof held[key] === 'boolean') {
    return negate(held[key]);
  }

  // A gate's values are never written by hand: the writer records them from
  // the answer, so the fix is the answer recorded again, not a values patch.
  // `unanswered` names the gate when it is recorded completed: the answer was
  // given and its values were not recorded, which a brief says in so many
  // words; a gate not yet answered is simply not decidable yet.
  if (entryOf(recorded, owner).kind === 'gate' || byId.get(owner)?.type === 'gate') {
    return {
      ok: false,
      ...(status.get(owner) === 'completed' ? { unanswered: owner } : {}),
      errors: [{
        code: 'gate-brief-value-missing',
        message: `gate-brief-value-missing: the guard ${when} reads ${owner}.values.${key}, which the gate ${owner} never recorded; `
          + `a gate's values are recorded by the writer from the answer, never sent — record ${owner}'s answer again through write-state, `
          + `the gate completed and the option the operator chose under node_summaries.${owner}, and run gate-brief again`,
      }],
    };
  }

  const kept = isPlainObject(held) ? JSON.stringify({ ...held }).slice(1, -1) : '';
  const patch = `{"nodes":{"${owner}":{"values":{${kept}${kept ? ',' : ''}"${key}":<true|false>}}}}`;
  return {
    ok: false,
    errors: [{
      code: 'gate-brief-value-missing',
      message: `gate-brief-value-missing: the guard ${when} reads ${owner}.values.${key}, which ${owner} never recorded; `
        + `a node's values map is replaced whole on patch, so send the recorded values with the missing key through write-state — ${patch} — and run gate-brief again`,
    }],
  };
}

/**
 * The plain form's `Next:` line: the node that runs, and the work skipped on the
 * way in parentheses — `Next: Specification (skipping TDD red and UI mockups)`.
 * A skipped gate is left out: it is an approval of work that did not happen,
 * not work, and naming it only doubles the list.
 */
function readableNext({ next, skipped, waiting = [] }, titles, gateId) {
  const name = id => titleOf(titles, id);
  const work = skipped.filter(id => !gateId(id)).map(name);
  const suffix = work.length ? ` (skipping ${andList(work)})` : '';
  if (next === null && waiting.length) return `Next: waiting on ${andList(waiting.map(name))}${suffix}`;
  return `Next: ${next == null ? 'end of run' : name(next)}${suffix}`;
}

// ---------------------------------------------------------------------------
// the run's close
// ---------------------------------------------------------------------------

/** The statuses a node has ended in. Any other, `pending` aside, started and never ended. */
const ENDED = new Set([...ENDED_OK, ...ENDED_BADLY]);

/**
 * What a run that recorded `completed` still owes, for `run-complete`:
 * `{owed, skipped, graph, drift}`; `skipped` lists the pending nodes the walk
 * takes off the path, which are owed a recorded `skipped`.
 *
 * `owed` lists, in frozen order, every node that has not finished and that the
 * ready set cannot rule out, as `{id, status, guard}`; `guard` names the guard
 * when that guard reads a value its owner never recorded, which is the only
 * reason such a node is owed. A node that started and never ended — `running`,
 * `suspended`, `waiting`, or a status no reader knows — is owed outright. A
 * pending one is judged the way `walk` judges one, over the whole graph instead
 * of one gate's reach: the first pending node its rule lets through is taken, a
 * false guard or a skip the rule itself decides simulates `skipped` — which
 * satisfies what follows — and anything else is owed. An owed node is then
 * simulated `completed`, so the nodes behind it are judged too rather than
 * passed as blocked. What the loop never reaches waits on a need that ended
 * `failed` or `stopped` and that its `on` does not accept: it can never run, so
 * it is not owed. A gate the skip-guard rule asks (`skipGuardAsks`) is owed
 * whatever its guard reads, and marked `asked: true`, so the refusal never
 * offers it the record-skipped recovery. So is a gate whose guard reads a
 * task's value (`guardReadsTask`) while a choice is held for approval
 * (`outstandingHeld`), marked `held: true`: such a choice asks the next
 * checkpoint that runs.
 *
 * The edges are the freeze's. `on` and `when` are the re-resolved definition's,
 * and only when it hashes to the freeze: under drift nothing the re-read says is
 * trusted, so every node keeps the default `on`, no guard is evaluated, and
 * `drift` says so. `graph` is that trusted graph, for the reader that checks
 * declared artifacts, and null under drift.
 */
export function atClose({ doc, runDir }) {
  const workflow = isPlainObject(doc.workflow) ? doc.workflow : {};
  const recorded = isPlainObject(workflow.nodes) ? workflow.nodes : {};
  // The reserved closing checkpoint is judged by its own rules, never here.
  const ids = frozenIds(recorded);
  if (!ids.length) return { owed: [], skipped: [], graph: null, drift: false };

  const current = reread(doc, workflow, runDir);
  const graph = current.drift ? null : current.graph;
  const byId = new Map((graph?.nodes ?? []).map(entry => [entry.id, entry]));
  const recordedStatus = id => entryOf(recorded, id).status ?? 'pending';
  const status = new Map(ids.map(id => [id, recordedStatus(id)]));
  const owed = new Map();
  const owe = (id, guard = null, { asked = false, held = false } = {}) => {
    owed.set(id, { id, status: recordedStatus(id), guard, ...(asked ? { asked } : {}), ...(held ? { held } : {}) });
    status.set(id, 'completed');
  };
  const holding = outstandingHeld(doc).length > 0;

  for (const id of ids) {
    if (status.get(id) !== 'pending' && !ENDED.has(status.get(id))) owe(id);
  }
  for (;;) {
    let next = null;
    let decision = 'waiting';
    for (const id of ids) {
      if (status.get(id) !== 'pending') continue;
      decision = readiness(needsOf(recorded, byId, id).map(need => status.get(need)), byId.get(id)?.on);
      if (decision !== 'waiting') {
        next = id;
        break;
      }
    }
    if (next === null) break;
    if (decision === 'skip') {
      status.set(next, 'skipped');
      continue;
    }
    const when = byId.get(next)?.when;
    if (typeof when !== 'string') {
      owe(next);
      continue;
    }
    if (skipGuardAsks(byId.get(next), nodeKindIn(byId))) {
      owe(next, null, { asked: true });
      continue;
    }
    if (holding && guardReadsTask(byId.get(next), nodeKindIn(byId))) {
      owe(next, null, { held: true });
      continue;
    }
    const guard = evaluate(when, { byId, recorded, status, inputs: inputsOf(doc), defaults: current.defaults });
    if (guard.ok && !guard.value) status.set(next, 'skipped');
    else owe(next, guard.ok ? null : when);
  }
  // The pending nodes the walk took off the path: each is owed a recorded
  // `skipped`, which is what lets the nodes behind it start (`unmetNeeds`).
  const skipped = ids.filter(id => recordedStatus(id) === 'pending' && status.get(id) === 'skipped');
  return { owed: ids.filter(id => owed.has(id)).map(id => owed.get(id)), skipped, graph, drift: current.drift };
}

/**
 * What a write that completed or skipped a node leaves to do, for the state
 * writer's `next:` line: `{id, title}` for the node due next, `{id: null}` when
 * nothing is left for the run but its closing patch, or null when nothing is
 * due yet and the run is not done — a step waiting on its child run, or one
 * started and not ended.
 *
 * The node due next is the one `node-brief` holds every later start behind:
 * the first pending node in frozen order whose needs settle by the ready-set
 * rule. Its guard is not read here: a guard that reads false is the brief's to
 * report, and the session records the step skipped from it. Nothing is left
 * when no node is pending and due and none started without ending, and also
 * when the task already records how it ended, since the closing patch is then
 * the write just made. The edges are the freeze's and `on` the re-read
 * definition's, trusted only when it hashes to the freeze, as for `atClose`.
 */
export function dueNext({ doc, runDir }) {
  const workflow = isPlainObject(doc.workflow) ? doc.workflow : {};
  const recorded = isPlainObject(workflow.nodes) ? workflow.nodes : {};
  const ids = frozenIds(recorded);
  if (!ids.length) return null;
  const task = isPlainObject(doc.task) ? doc.task : {};
  if (RUN_ENDINGS.has(task.status)) return null;
  const current = reread(doc, workflow, runDir);
  const byId = new Map((current.drift ? [] : current.graph?.nodes ?? []).map(entry => [entry.id, entry]));
  const status = new Map(ids.map(id => [id, entryOf(recorded, id).status ?? 'pending']));
  const due = ids.find(id => status.get(id) === 'pending'
    && readiness(needsOf(recorded, byId, id).map(need => status.get(need)), byId.get(id)?.on) !== 'waiting');
  if (due !== undefined) return { id: due, title: titleOf(current.display?.titles, due) };
  return ids.some(id => status.get(id) !== 'pending' && !ENDED.has(status.get(id))) ? null : { id: null };
}

/**
 * Whether the node `dueNext` names is off the path the run took, so the walk
 * records it `skipped` without running or asking it (`offPathReason`).
 */
export function offPath({ doc, runDir, id }) {
  return offPathReason({ doc, runDir, id }) !== null;
}

/**
 * Why the node `dueNext` names is off the path the run took: `'failure'` for
 * an `on: failure` node with nothing failed, the guard expression for a guard
 * that reads false, or null when it stays on the path. By `atClose`'s rule for
 * one node: a gate the skip-guard rule asks, a guard reading a task's value
 * while a choice is held for approval, a guard not yet decidable, and anything
 * under drift stay on the path — their briefs decide them.
 */
export function offPathReason({ doc, runDir, id }) {
  const workflow = isPlainObject(doc.workflow) ? doc.workflow : {};
  const recorded = isPlainObject(workflow.nodes) ? workflow.nodes : {};
  const current = reread(doc, workflow, runDir);
  if (current.drift || current.graph === null) return null;
  const byId = new Map(current.graph.nodes.map(entry => [entry.id, entry]));
  const status = new Map(frozenIds(recorded).map(each => [each, entryOf(recorded, each).status ?? 'pending']));
  const decision = readiness(needsOf(recorded, byId, id).map(need => status.get(need)), byId.get(id)?.on);
  if (decision === 'skip') return 'failure';
  if (decision !== 'ready') return null;
  const when = byId.get(id)?.when;
  if (typeof when !== 'string') return null;
  if (skipGuardAsks(byId.get(id), nodeKindIn(byId))) return null;
  if (outstandingHeld(doc).length && guardReadsTask(byId.get(id), nodeKindIn(byId))) return null;
  const guard = evaluate(when, { byId, recorded, status, inputs: inputsOf(doc), defaults: current.defaults });
  return guard.ok && !guard.value ? when : null;
}

/**
 * The gate whose missing answer leaves the guard of `id` — the node `dueNext`
 * names — unreadable, or null. The guard reads a value of a gate recorded
 * `completed` that holds none (`evaluate`'s `unanswered`), and that gate's
 * summary holds no answer of the attempt it is on (`currentAnswer`): the
 * answer was recorded where nothing reads it, or not at all, so whether `id`
 * runs is not yet known. A gate that holds its answer and still no value, a
 * guard the skip-guard rule or a held choice asks past, and anything under
 * drift are the brief's to report, as `offPathReason` leaves them.
 */
export function unreadGuard({ doc, runDir, id }) {
  const workflow = isPlainObject(doc.workflow) ? doc.workflow : {};
  const recorded = isPlainObject(workflow.nodes) ? workflow.nodes : {};
  const current = reread(doc, workflow, runDir);
  if (current.drift || current.graph === null) return null;
  const byId = new Map(current.graph.nodes.map(entry => [entry.id, entry]));
  const when = byId.get(id)?.when;
  if (typeof when !== 'string') return null;
  if (skipGuardAsks(byId.get(id), nodeKindIn(byId))) return null;
  if (outstandingHeld(doc).length && guardReadsTask(byId.get(id), nodeKindIn(byId))) return null;
  const status = new Map(frozenIds(recorded).map(each => [each, entryOf(recorded, each).status ?? 'pending']));
  const guard = evaluate(when, { byId, recorded, status, inputs: inputsOf(doc), defaults: current.defaults });
  if (guard.ok || typeof guard.unanswered !== 'string') return null;
  const summaries = isPlainObject(doc.node_summaries) ? doc.node_summaries : {};
  const summary = Object.hasOwn(summaries, guard.unanswered) && isPlainObject(summaries[guard.unanswered]) ? summaries[guard.unanswered] : {};
  return currentAnswer(summary.decisions) === null ? guard.unanswered : null;
}

/**
 * The bounded skip walk shared by every caller that walks a run past its
 * off-path steps, the sub-run hand-off among them: one rule. At each turn it
 * asks `dueNext` for the step due; one off the path is recorded with one
 * status-only write, `{nodes: {<id>: {status: skipped}}}`, through
 * `writer(patch, id)`, and the state is read again through `reread()`. It
 * stops at the first of:
 *
 * - `{kind: 'due', id, title}`: the step due is on the path and must run;
 * - `{kind: 'closing'}`: nothing is left but the closing patch;
 * - `{kind: 'settled'}`: nothing is due yet and the run is not done — a step
 *   started and not ended, or one waiting on its child run;
 * - `{kind: 'bound', bound}`: `bound` turns were taken and none stopped;
 * - `{kind: 'refused', id, title, code, result}`: the writer refused the skip
 *   of `id` (`result` as it returned it, `code` its top-level `code` or its
 *   first error's). A writer, a re-read or a rule that throws stops here too,
 *   with `error` and a null `code`; a re-read that fails after its skip landed
 *   carries a null `id`, the skip already listed.
 *
 * The writer returns the state writer's result or its like: `ok === false`
 * is a refusal. The re-reader returns the state document, or such a refusal.
 * Returns `{skipped, stop, doc}`: each skip as `{id, title, reason, guard}`
 * in walk order, `reason` `'failure'` or `'guard'` and `guard` the expression
 * that read false (null for a failure), and `doc` the last state read. Never
 * throws.
 */
export function skipWalk({ doc, runDir, writer, reread: readAgain, bound }) {
  const skipped = [];
  let at = null;
  try {
    for (let turn = 0; turn < bound; turn++) {
      const due = dueNext({ doc, runDir });
      if (due === null) return { skipped, stop: { kind: 'settled' }, doc };
      if (due.id === null) return { skipped, stop: { kind: 'closing' }, doc };
      at = due;
      const reason = offPathReason({ doc, runDir, id: due.id });
      if (reason === null) return { skipped, stop: { kind: 'due', id: due.id, title: due.title }, doc };
      const result = writer({ nodes: { [due.id]: { status: 'skipped' } } }, due.id);
      if (result?.ok === false) return { skipped, stop: { kind: 'refused', id: due.id, title: due.title, code: codeOf(result), result }, doc };
      skipped.push({ id: due.id, title: due.title, reason: reason === 'failure' ? 'failure' : 'guard', guard: reason === 'failure' ? null : reason });
      at = null;
      const after = readAgain();
      if (after?.ok === false) return { skipped, stop: { kind: 'refused', id: null, title: null, code: codeOf(after), result: after }, doc };
      doc = after;
    }
    return { skipped, stop: { kind: 'bound', bound }, doc };
  } catch (error) {
    return { skipped, stop: { kind: 'refused', id: at?.id ?? null, title: at?.title ?? null, code: null, error }, doc };
  }
}

/** A refused write's code: its own `code`, else its first error's, else null. */
function codeOf(result) {
  if (typeof result.code === 'string') return result.code;
  const first = Array.isArray(result.errors) ? result.errors[0] : null;
  return typeof first?.code === 'string' ? first.code : null;
}

/** The `task.status` values a run's closing patch records. */
const RUN_ENDINGS = new Set(['completed', 'failed', 'stopped']);

/**
 * The needs a starting or completing node finds unsettled, for the state
 * writer and `run-complete`: `{gaps, skippable, toRun}`, all empty when every
 * node in `ids` may stand where it is recorded.
 *
 * `gaps` lists each of `ids` whose recorded needs do not settle by the
 * ready-set rule (`settles`, the node's own `on` honoured), as `{id, needs}`.
 * A node recorded `running` or `completed` behind such a need has started past
 * a node that never ended: the run's record no longer says what happened.
 * `skippable` and `toRun` split every unsettled node upstream of a gap —
 * the unmet needs and the unended nodes behind them, in frozen order — by
 * what the walk at the close says of it: a node off the path the run took
 * (a false guard, or a skip the rule decides) is owed a recorded `skipped`;
 * any other one has to run first.
 */
export function unmetNeeds({ doc, runDir, ids }) {
  const workflow = isPlainObject(doc.workflow) ? doc.workflow : {};
  const recorded = isPlainObject(workflow.nodes) ? workflow.nodes : {};
  const frozen = frozenIds(recorded);
  const current = reread(doc, workflow, runDir);
  const byId = new Map((current.drift ? [] : current.graph?.nodes ?? []).map(entry => [entry.id, entry]));
  const statusOf = id => entryOf(recorded, id).status ?? 'pending';
  const gaps = [];
  for (const id of ids) {
    const on = byId.get(id)?.on;
    const needs = needsOf(recorded, byId, id).filter(need => frozen.includes(need) && !settles(statusOf(need), on));
    if (needs.length) gaps.push({ id, needs });
  }
  if (!gaps.length) return { gaps, skippable: [], toRun: [] };
  const upstream = new Set();
  const queue = gaps.flatMap(gap => gap.needs);
  while (queue.length) {
    const next = queue.pop();
    if (upstream.has(next)) continue;
    upstream.add(next);
    for (const need of needsOf(recorded, byId, next)) {
      if (frozen.includes(need) && !ENDED.has(statusOf(need))) queue.push(need);
    }
  }
  const off = new Set(atClose({ doc, runDir }).skipped);
  const ordered = frozen.filter(id => upstream.has(id));
  return { gaps, skippable: ordered.filter(id => off.has(id)), toRun: ordered.filter(id => !off.has(id)) };
}

/**
 * One pending node's readiness, from its needs' statuses and its `on`: `ready`,
 * `waiting`, or `skip` — taken off the path by the rule itself, which is allowed
 * and satisfies what follows, exactly like a false guard. `skip` is an
 * `on: failure` node whose needs all ended well: nothing failed, so there is
 * nothing to recover. The one ready-set rule both readers ask — `walk` for a
 * gate's `Next:` line and `atClose` for what a run still owes.
 */
function readiness(needStatuses, on) {
  if (!needStatuses.every(state => settles(state, on))) return 'waiting';
  if (on === 'failure' && !needStatuses.some(state => ENDED_BADLY.has(state))) return 'skip';
  return 'ready';
}

// ---------------------------------------------------------------------------
// the recommendation and the rendering
// ---------------------------------------------------------------------------

/**
 * The recommended option: the first stop when a closing risk opens
 * `recommend stop:`, else the revise a closing node advises
 * (`advisedRevise`), else the preferred continue (`preferredContinue`).
 * Without the options the line names the role, not an id.
 */
function recommend(options, risks, preferred, advised = null, withheld = null) {
  const stop = risks.some(isStopRisk);
  const stopping = stop ? optionWith(options, 'stop') : null;
  if (stopping !== null) return stopping;
  // Work nothing has checked recommends no way on: the person chooses.
  if (withheld !== null) return null;
  return advised?.option ?? preferred?.option ?? RECOMMENDED_UNKNOWN;
}

/** Why a continue is not the one marked, as a sentence after its consequence; '' when one option is recommended. */
function notRecommended(recommended, withheld) {
  return withheld !== null && recommended === null ? notRecommendedFor(withheld.reason) : '';
}

/**
 * What the recommendation rests on, `{settling, advised, withheld}`, once the
 * product choices are read. While one of `choices` is unanswered nothing but
 * a stop is recommended, a held question's revise included. Once none is, a
 * pick of `picks` that contradicts finished work (`redo`) comes after a stop
 * and a held question, ahead of what a closing step withheld or advised: the
 * first whose revise this gate still offers names it, and with none offered
 * nothing is recommended and the first reason stands.
 */
function leaningOf({ choices, picks, revisions, settling, advised, withheld }) {
  if (choices.length) {
    const reason = choices.length === 1 ? `a product choice is still open: ${questionShown(choices[0].question)}`
      : `${choices.length} product choices are still open`;
    return { settling: null, advised: null, withheld: { word: 'choice', reason } };
  }
  const redos = picks.filter(pick => isPlainObject(pick.redo)).map(pick => pick.redo);
  if (!redos.length) return { settling, advised, withheld };
  const offered = revisions.spent ? [] : revisions.options.map(each => each.id);
  const first = redos.find(redo => offered.includes(redo.option));
  return first ? { settling, advised: { option: first.option, reason: first.because }, withheld: null }
    : { settling, advised: null, withheld: { word: 'rework', reason: redos[0].because } };
}

/** The note ready for the revise `option`, one for each of `picks` that says finished work needs it run again. */
function redoSuggestions(picks, option) {
  return picks.filter(pick => isPlainObject(pick.redo) && pick.redo.option === option).map(({ question, answer, redo }) => ({
    label: `Follow your choice: ${questionShown(question)}`,
    description: redo.because,
    note: `You chose "${answer}" for "${questionShown(question)}". ${redo.because}`,
    recommended: false,
  }));
}

/** The stretch `closing` less every product choice the person left open: it is told to later steps, not asked again here, and the run's last approval names it (`passedChoices`). */
function withoutLeftOpen(doc, closing) {
  const left = new Set(runChoices(doc).filter(choice => choice.state === 'left-open').map(choice => choice.choice));
  if (left.size === 0) return closing;
  const kept = risks => risks.filter(item => {
    const risk = riskOf(item);
    return !risk?.ways || !left.has(risk.choice);
  });
  return { ...closing, risks: kept(closing.risks), entries: closing.entries.map(entry => ({ ...entry, risks: kept(entry.risks) })) };
}

/**
 * Whether the run may end on an answer to `gate`: one of its ways on leads to
 * no later checkpoint that is sure to be asked. A checkpoint is sure to be when
 * it has no guard, when the skip-guard rule asks it whatever its guard reads,
 * or when its guard reads true on what is recorded and on what that way sets; one that cannot be
 * read yet, one only a failure reaches, or one of `passing`, which may go on with
 * nobody asked, may never come. With no definition to
 * read (`graph` null) any checkpoint still pending counts as sure.
 */
function lastApproval({ graph, recorded, gate, options, inputs, defaults, passing }) {
  const pending = id => id !== gate && !passing.includes(id) && (entryOf(recorded, id).status ?? 'pending') === 'pending';
  if (graph === null || graph === undefined) return !frozenIds(recorded).some(id => entryOf(recorded, id).kind === 'gate' && pending(id));
  const nodes = graph.nodes.filter(entry => entry.id !== HELD_APPROVAL);
  const byId = new Map(nodes.map(entry => [entry.id, entry]));
  const later = nodes.filter(entry => entry.type === 'gate' && pending(entry.id) && entry.on !== 'failure');
  const ways = continuesOf(options);
  return (ways.length ? ways.map(([, option]) => setsOf(option)) : [null]).some(sets => {
    const held = isPlainObject(sets) ? { ...recorded, [gate]: { ...entryOf(recorded, gate), values: { ...sets } } } : recorded;
    const status = new Map(nodes.map(entry => [entry.id, entryOf(held, entry.id).status ?? 'pending']));
    status.set(gate, 'completed');
    return !later.some(entry => {
      if (typeof entry.when !== 'string' || skipGuardAsks(entry, nodeKindIn(byId))) return true;
      const guard = evaluate(entry.when, { byId, recorded: held, status, inputs, defaults });
      return guard.ok && guard.value;
    });
  });
}

/**
 * The product choices the person went past and nothing has settled since, in
 * the order raised, as the run's last approval names them: `{question, ways,
 * at, node, choice}`, `at` the title of the checkpoint or step it was gone past at.
 */
function passedChoices(doc, titles) {
  return runChoices(doc).filter(choice => choice.state === 'left-open')
    .map(({ choice, question, ways, at, node }) => ({ question: questionShown(question), ways, at: titleOf(titles, at), node, choice }));
}

/**
 * The run's first step when the checkpoint `node` is to say that git could not
 * be read as the run started, else null. It is said while the start commit is
 * still unknown (`task.base_unread`), at the first checkpoint a person is
 * asked, and only with a step that verifies still ahead: nothing else measures
 * from that commit. A checkpoint the config, the workflow or a host answered
 * was not read by a person; an answer a driver carried may name no `actor`,
 * and counts as a person's.
 */
function baseUnreadAt({ doc, recorded, byId, node }) {
  if (!isPlainObject(doc.task?.base_unread) || isPlainObject(doc.task.base_commit)) return null;
  const ids = frozenIds(recorded);
  const statusOf = id => entryOf(recorded, id).status ?? 'pending';
  if (!ids.some(id => roleOf(byId.get(id)) === 'verify' && !['completed', 'skipped'].includes(statusOf(id)))) return null;
  const sources = summarySources(doc);
  const read = id => {
    if (id === node || !isGate(recorded, byId, id) || statusOf(id) !== 'completed') return false;
    const answer = currentAnswer(sources.flatMap(source => source(id))[0]?.decisions);
    return answer?.by === 'operator' && (answer.actor?.kind ?? 'person') === 'person';
  };
  return ids.some(read) ? null : ids[0];
}

/** `checkpoint` as a person's picker is drawn from it: with the choices gone past, those that could not be asked, and that git could not be read at the start, where there is any. */
function withTold({ passed, unasked, unread = null }, checkpoint) {
  return { ...checkpoint, ...(passed.length ? { passed } : {}), ...(unasked.length ? { unasked } : {}), ...(unread === null ? {} : { base_unread: true }) };
}

/**
 * `checkpoint` as a driver reads it: each choice of `passed` a note among its
 * open points (`LEFT_OPEN_NOTE`), and each of `unasked` a plain one, which a
 * person should still look at; `unread` is a plain one too, on the run's first step. Added after what is recommended and counted was read.
 */
function toldOpen(checkpoint, { passed, unasked, unread = null }) {
  if (!passed.length && !unasked.length && unread === null) return checkpoint;
  const notes = [
    ...passed.map(({ question, at, node, choice }) => ({ risk: question, change: `you went on without choosing at "${at}"`, node, choice, left_open: true })),
    ...unasked.map(({ question, why, node }) => ({ risk: question, change: `it was not asked: ${why}`, node })),
    ...(unread === null ? [] : [{ risk: 'Git could not be read when this run started', change: 'the check of the finished work may not know where the changes begin, and may then ask what to compare with', node: unread }]),
  ];
  return { ...checkpoint, risks: { ...checkpoint.risks, open: [...checkpoint.risks.open, ...notes] } };
}

/**
 * The closing stretch in the words a person reads (`summary-shown.mjs`): each
 * entry's headline, summary and stories, and the section drawn from it. The
 * summary was written as the step closed; the record keeps it as written.
 */
function closingShown(closing, { doc, runDir }) {
  const facts = specificationFacts(doc, runDir);
  const storyIds = closing.entries.flatMap(entry => facts[entry.id]?.storyIds ?? []);
  const choices = runChoices(doc);
  const entries = closing.entries.map(entry => summaryShown(entry, { ...facts[entry.id], chosen: chosenAt(choices, entry.id), held: choicesHeld(doc, choices, entry.id) }));
  return {
    ...closing,
    entries,
    sections: closing.sections.map((section, index) => ({ ...section, text: entries[index]?.summary ?? section.text })),
    ...(closing.stories === undefined ? {} : { stories: closing.stories.map(story => storyShown(story, storyIds)) }),
  };
}

/** What a gate's request tells a driver beside its question (`requestOf`): the unanswered choices, each with its explanation when one was sent. */
function saidToDriver({ choices, explanations = null }) {
  return {
    choices: choices.map(({ choice, question, ways, leaning, node }) => ({
      choice, question: questionShown(question), ways, ...(leaning ? { leaning } : {}), node,
      // One line with no double quote, as a driver's request carries its other sentences.
      ...(explanations !== null && Object.hasOwn(explanations, choice) ? { explanation: scalarText(explanations[choice]).replace(/"/g, "'") } : {}),
    })),
  };
}

/** Why the explanations sent for a request cannot go with it, or null: each is for a product choice of the run, by its name. */
function unaskedExplained({ doc, node, choices, explanations }) {
  if (explanations === null || choices.length === 0) return null;
  const known = new Set(runChoices(doc).map(each => each.choice));
  const unknown = Object.keys(explanations).filter(name => !known.has(name));
  if (unknown.length === 0) return null;
  return `the explanations name ${unknown.map(name => JSON.stringify(name)).join(', ')}, which ${node} does not ask. Nothing was written. `
    + `Open there: ${choices.map(each => `${each.choice} ("${questionShown(each.question)}")`).join('; ')}. Send one text for each name the person asked about`;
}

/** The refusal of a checkpoint whose last answer, to its open choices, no write has recorded yet: what to correct first when none can. */
function picksUnrecorded(state, node, doc) {
  const fault = heldPicksFault(doc, node, path.dirname(path.resolve(state)));
  if (fault !== null) return refuse('gate-brief-not-askable', `--node=${node} is not asked again yet: ${fault}. Nothing was written`);
  return refuse('gate-brief-not-askable',
    `--node=${node} is not asked again yet: the answer its request brought to the open choices is on its summary and not recorded. Nothing was written. `
    + `Run write-state --state=${shellPath(path.resolve(state))} --next with {} as the patch file's body, then do what it prints`);
}

/**
 * What the run's implementation plan leaves undone, `{open, skipped,
 * unreadable}`: its steps still unticked, its steps marked skipped, and
 * whether the plan could not be read, which a gate continued by itself reads
 * as not done. The boxes of a closing `## ` section are no steps of the plan.
 */
function planLeft(plan) {
  let text;
  try {
    text = fs.readFileSync(plan, 'utf8');
  } catch {
    return { open: 0, skipped: 0, unreadable: true };
  }
  const marks = [...withoutClosingSections(text).matchAll(CHECKBOX)].map(match => match[1]);
  return { open: marks.filter(mark => mark === ' ').length, skipped: marks.filter(mark => mark === '~').length, unreadable: false };
}

/**
 * The steps closed by the checkpoints that passed by themselves since the last
 * one that was answered before the checkpoint `node`: what their checks left
 * behind was printed as they passed, and no question has said it yet.
 */
function passedUnread({ doc, recorded, byId, node }) {
  const order = frozenIds(recorded);
  let ids = [];
  for (const gate of order.slice(0, Math.max(0, order.indexOf(node)))) {
    if (!isGate(recorded, byId, gate) || entryOf(recorded, gate).status !== 'completed') continue;
    if (!CONTINUE_SOURCES.includes(currentAnswer(doc.node_summaries?.[gate]?.decisions)?.by)) {
      ids = [];
      continue;
    }
    const { direct, stretch } = closingCandidates(recorded, byId, gate);
    ids.push(...[...direct, ...stretch].filter(id => entryOf(recorded, id).status === 'completed'));
  }
  return ids;
}

/** What the send-back of step `id` opened again (`endedAcceptance`). */
const endedIn = (doc, id) => endedAcceptance(withOpenPoints(doc, id), { step: doc.workflow?.nodes?.[id], findings: doc.verification_context?.node === id ? findingsIn(doc) : new Map() });

/** What the checks of the steps `ids` left behind, as the state writer recorded it, and the line on what a send-back opened again (`endedAcceptance`), each text once: `[{kind, text}]`. */
function checkNotesOf(doc, ids) {
  const notes = [...new Set(ids)].flatMap(id => {
    const summary = doc.node_summaries?.[id];
    const left = Array.isArray(summary?.check_notes) ? summary.check_notes.filter(each => isPlainObject(each) && typeof each.text === 'string') : [];
    const ended = endedIn(doc, id);
    return ended === null ? left : [...left, { kind: 'accepted', text: ended.text }];
  });
  return notes.filter((each, index) => notes.findIndex(other => other.text === each.text) === index);
}

/**
 * Why no continue is recommended at this gate, `{reason}`, or null when the
 * usual rules hold. Two cases withhold one, and the person chooses:
 *
 * - **The suite is unchecked.** The stretch holds a node that ran the
 *   verification loop — the step that verifies (`step-role.mjs`), or the node
 *   `verification_context` names — and the block does not record, for that
 *   node's current attempt, a `suite_run` saying the full test suite ran
 *   (`passed` or `failed`) or that the implementation phase's run stands
 *   (`skipped`), or that a rule the project wrote down scoped it
 *   (`scoped_by_rule`, with the rule's file in `suite_rule`; without the
 *   file it reads as `not_run`), or that the project has no tests to run
 *   (`no_test_command`, with `suite_search` saying why and where it was
 *   looked for; without both it reads as `not_run`). `not_run`, and a block without the key — a
 *   run recorded before it existed — are never read as a suite that ran.
 * - **The node withholds it.** A closing node's summary names `recommends:
 *   {option: null, reason}`: work it could not confirm, such as a done-when
 *   line of the task, is the person's to judge. Read in `advisedRevise`'s
 *   order, the lead closing node first.
 *
 * A `stop` risk still recommends the stop, ahead of both.
 */
function withheldContinue(doc, recorded, byId, closing) {
  const context = isPlainObject(doc.verification_context) ? doc.verification_context : null;
  const ids = [closing.id, ...closing.entries.map(entry => entry.id).filter(id => id !== closing.id)];
  const skipped = new Set(closing.entries.filter(entry => entry.skipped).map(entry => entry.id));
  for (const id of ids) {
    if (skipped.has(id)) continue;
    const verifies = roleOf(byId.get(id)) === 'verify' || context?.node === id;
    if (!verifies) continue;
    const own = context !== null && context.node === id
      && (context.attempt === undefined || Number(context.attempt) === attemptOf(recorded?.[id]));
    let run = own && SUITE_RUNS.includes(context.suite_run) ? context.suite_run : null;
    if (run === 'scoped_by_rule' && !isSuiteRule(context.suite_rule)) run = 'not_run';
    if (run === 'no_test_command' && !isSuiteSearch(context.suite_search)) run = 'not_run';
    if (run === 'not_run') return { word: 'suite', reason: 'the full test suite did not run in verification; run it, or choose knowing nothing ran it' };
    if (run === null) return { word: 'suite', reason: 'whether the full test suite ran in verification is not recorded; check it before going on' };
  }
  const summaries = isPlainObject(doc.node_summaries) ? doc.node_summaries : {};
  for (const id of ids) {
    const named = Object.hasOwn(summaries, id) && isPlainObject(summaries[id]) ? summaries[id].recommends : null;
    if (!isPlainObject(named) || named.option !== null) continue;
    // One whose reason an answer dropped (`dropAnsweredReasons`) still recommends nothing.
    return { word: 'step', reason: typeof named.reason === 'string' && named.reason.trim() !== '' ? scalarText(named.reason) : JUDGED_BEFORE };
  }
  return null;
}

/**
 * The file of the rule that kept the full test suite out of verification's
 * local run, or null: the stretch's verification node recorded, for its
 * current attempt, `suite_run: scoped_by_rule` with the rule in
 * `suite_rule`. The full suite is then owed to the project's CI, which this
 * run neither pushes to nor reads, so the brief says it is owed, never that
 * it passed.
 */
function owedSuite(doc, recorded, closing) {
  const context = currentCycle(doc, recorded, closing);
  return context?.suite_run === 'scoped_by_rule' && isSuiteRule(context.suite_rule) ? scalarText(context.suite_rule.file) : null;
}

/**
 * That the project has no tests to run (`NO_TESTS`, all a question shows of
 * it), then why, and where a test command was looked for, both whole; or null:
 * the stretch's verification node recorded `suite_run: no_test_command` with
 * its `suite_search` for its current attempt. It says what is missing, never
 * that anything passed.
 */
function noTestsSentence(doc, recorded, closing) {
  const context = currentCycle(doc, recorded, closing);
  if (context?.suite_run !== 'no_test_command' || !isSuiteSearch(context.suite_search)) return null;
  const { reason, looked_in: places } = context.suite_search;
  return `${NO_TESTS} ${sentenceOf(scalarText(reason))} Looked in: ${scalarText(places).replace(/[.\s]+$/, '')}.`;
}

/** The verification block when a node of the stretch wrote it on its current attempt, else null. */
function currentCycle(doc, recorded, closing) {
  const context = isPlainObject(doc.verification_context) ? doc.verification_context : null;
  if (context === null) return null;
  const skipped = new Set(closing.entries.filter(entry => entry.skipped).map(entry => entry.id));
  const ids = [closing.id, ...closing.entries.map(entry => entry.id)];
  const id = context.node;
  if (!ids.includes(id) || skipped.has(id)) return null;
  const own = context.attempt === undefined || Number(context.attempt) === attemptOf(recorded?.[id]);
  return own ? context : null;
}

/** The one sentence a way on carries when the full suite is owed to the project's CI. */
function owedSentence(file) {
  return `The full test suite was not run locally, by the project's rule in ${file}; it is owed to the project's CI on the pushed head.`;
}

/** Why nothing, or a change, is recommended once an answer dropped the step's own reason, until the step judges it again. */
const JUDGED_BEFORE = 'it was last judged before your answers';
const ADVISED_BEFORE = 'it was recommended before your answers';

/**
 * The revise a closing node's summary names under `recommends`, `{option,
 * reason}`, or null: a node that finds its own work short of what was agreed
 * sends the run back through this gate rather than on past it. Read in the
 * same order as `preferredContinue`, the lead closing node first; only a
 * revise this gate offers counts, and the caller asks none once its revisions
 * are spent, when the gate offers no revise to recommend.
 */
function advisedRevise(doc, options, closing) {
  if (!isPlainObject(options)) return null;
  const revises = Object.entries(options).filter(([, option]) => isPlainObject(option) && option.effect === 'revise').map(([id]) => id);
  if (!revises.length) return null;
  const summaries = isPlainObject(doc.node_summaries) ? doc.node_summaries : {};
  const ids = [closing.id, ...closing.entries.map(entry => entry.id).filter(id => id !== closing.id)];
  for (const id of ids) {
    const named = Object.hasOwn(summaries, id) && isPlainObject(summaries[id]) ? summaries[id].recommends : null;
    if (!isPlainObject(named) || !revises.includes(named.option)) continue;
    const reason = typeof named.reason === 'string' && named.reason.trim() !== '' ? scalarText(named.reason) : ADVISED_BEFORE;
    return { option: named.option, reason };
  }
  return null;
}

/**
 * The continue this gate leans to, `{option, reason, byStep}`, or null without
 * a continue: the one a closing node's summary names under `recommends` when it
 * is a continue of this gate — the lead closing node first — with its reason
 * and `byStep` true, else the continue that turns the most steps on, with none
 * and `byStep` false. The resolved graph
 * holds a gate's options in key order, not as written, so the fallback reads
 * what each continue sets rather than where it stands; a tie, and a gate whose
 * continues set nothing, falls to the first in that order.
 */
function preferredContinue(doc, options, closing) {
  const continues = continuesOf(options).map(([id]) => id);
  if (!continues.length) return null;
  const summaries = isPlainObject(doc.node_summaries) ? doc.node_summaries : {};
  const ids = [closing.id, ...closing.entries.map(entry => entry.id).filter(id => id !== closing.id)];
  for (const id of ids) {
    const named = Object.hasOwn(summaries, id) && isPlainObject(summaries[id]) ? summaries[id].recommends : null;
    if (!isPlainObject(named) || !continues.includes(named.option)) continue;
    const reason = typeof named.reason === 'string' && named.reason.trim() !== '' ? scalarText(named.reason) : null;
    return { option: named.option, reason, byStep: true };
  }
  const on = id => Object.values(setsOf(options[id]) ?? {}).filter(value => value === true).length;
  const most = continues.reduce((best, id) => (on(id) > on(best) ? id : best), continues[0]);
  return { option: most, reason: null, byStep: false };
}

/** A gate's continue options as `[id, option]`, in the graph's order. */
function continuesOf(options) {
  if (!isPlainObject(options)) return [];
  return Object.entries(options).filter(([, option]) => (isPlainObject(option) ? option.effect : option) === 'continue');
}

/** The values a continue option sets, or null. */
function setsOf(option) {
  return isPlainObject(option) && isPlainObject(option.sets) ? option.sets : null;
}

/**
 * One list item on one line. A map is its non-empty scalar values in written
 * order, joined by an em dash, so `{decision, rationale}` reads as a sentence.
 * `readable` also drops what only a machine reads: a leading slug key, and a
 * map value that is nothing but a slug.
 */
function itemText(item, readable = false) {
  if (isPlainObject(item)) {
    if (Object.hasOwn(item, 'risk')) {
      const risk = riskOf(item);
      return risk ? riskText(risk) : '';
    }
    const decision = decisionOf(item);
    return decision ? decisionText(decision) : '';
  }
  const text = scalarText(item);
  return readable ? text.replace(SLUG_KEY, '') : text;
}

function scalarText(value) {
  if (typeof value === 'string') return value.replace(/\s*[\r\n]+\s*/g, ' ').trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

/**
 * A list item as the plain form shows it: its lead — a map's first readable
 * value, a string less any slug key — cut to its first sentence.
 */
function headlineOf(item) {
  let lead = itemText(item, true);
  if (isPlainObject(item)) lead = Object.hasOwn(item, 'risk') ? riskOf(item)?.risk ?? '' : decisionOf(item)?.decision ?? '';
  return headline(lead);
}

/** Whether a risk item, in any shape a run wrote it, recommends stopping. */
function isStopRisk(item) {
  return riskOf(item)?.tag === 'stop';
}

/**
 * `text` up to the end of its first sentence, cut at a word to `HEADLINE_MAX`.
 * A dash ends no sentence, so `recommend stop: critical — <reason>` keeps the
 * reason the recommendation rests on; nor does the stop of an abbreviation.
 */
function headline(text) {
  let end = text.length;
  for (const match of text.matchAll(SENTENCE_END)) {
    if (ABBREVIATION.test(text.slice(0, match.index))) continue;
    end = match.index + match[0].length;
    break;
  }
  return clip(text.slice(0, end).trimEnd(), HEADLINE_MAX);
}

/** `text` cut short, never inside a surrogate pair. */
function sliced(text, room) {
  const cut = text.slice(0, room);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

/**
 * `text` cut to at most `max` characters at the end of a sentence — at a word
 * when no sentence ends far enough in — followed by `… (more in <place>)`: the
 * plain form's cut, which says where the rest is rather than how long it was.
 */
function toSentence(text, max, where) {
  if (text.length <= max) return text;
  const note = ` … (more in ${where})`;
  const room = max - note.length;
  if (room <= 0) return '';
  const cut = sliced(text, room);
  let end = -1;
  for (const match of text.matchAll(SENTENCE_END)) {
    if (match.index + match[0].length > cut.length) break;
    end = match.index + match[0].length;
  }
  const word = cut.lastIndexOf(' ');
  const kept = end > room / 3 ? cut.slice(0, end) : (word > room / 2 ? cut.slice(0, word) : cut).trimEnd();
  return `${kept}${note}`;
}

/**
 * `text` cut to at most `max` characters at the end of its last whole sentence
 * within them — the stop of an abbreviation ends none — with nothing added;
 * when not even its first sentence fits, at its last word within them, ended
 * with "…". The driven form's cut, which leaves no pointer: a driver reads
 * the summary as sentences.
 */
function toWholeSentence(text, max) {
  if (text.length <= max) return text;
  if (max < 2) return '';
  let end = -1;
  for (const match of text.matchAll(SENTENCE_END)) {
    const at = match.index + match[0].length;
    if (at > max) break;
    if (!ABBREVIATION.test(text.slice(0, match.index))) end = at;
  }
  if (end > 0) return text.slice(0, end);
  const room = sliced(text, max - 1);
  const word = room.lastIndexOf(' ');
  return `${(word > 0 ? room.slice(0, word) : room).trimEnd()}…`;
}

/** Why a point is left, or what settled it, after its words; '' for one that says neither. */
const besideRisk = risk => [leftWords(risk), settledWords(risk)].filter(words => words !== '').map(words => ` — ${words}`).join('');

/**
 * How each form draws and trims. The driven form is the shape a driver reads:
 * every list item whole, the stop risk moved first only when trimming starts,
 * and each cut ending at a whole sentence, with no pointer where something was
 * dropped. The plain form shows at most `LIST_CAP` of each list, each item by
 * its headline, with the stop risk always first, and says where the rest is.
 */
const DRIVEN = {
  // Each item says what it is, so a reader of the one line can tell a choice
  // the analysis made from one a person made, and an open item from a
  // trade-off already accepted, without the item's own wording saying so.
  decision: item => {
    const decision = decisionOf(item);
    if (!decision) return '';
    const kind = classOf(decision);
    return `${decision.by}${kind ? ` (${classWords(kind)})` : ''}: ${decisionText(decision)}`;
  },
  held: entry => `${entry.class ? `${classWords(entry.class)}: ` : ''}${entry.question_id} → ${entry.decision}${entry.step ? ` — ${lowered(entry.step)}` : ''}`,
  risk: item => {
    const risk = riskOf(item);
    return risk ? `${riskTagText(risk)}${heldWords(risk)}: ${riskText(risk)}${besideRisk(risk)}` : '';
  },
  fix: item => {
    const fix = fixOf(item);
    return fix ? fixText(fix) : '';
  },
  cap: Infinity,
  stopFirst: false,
  cut: toWholeSentence,
  // What was dropped leaves no pointer, save the risks that say what they hold up.
  pointer: (_count, _where, marks = marksOf([])) => (marks.now > 0 ? `${marks.now} more to settle first${markedAmong({ ...marks, now: 0 })}` : marks.next > 0 ? `${marks.next} more before the next step${markedAmong({ ...marks, now: 0, next: 0 })}` : marks.harm > 0 ? `${marks.harm} more that could harm somebody` : null),
  render: renderOneline,
};
const READABLE = {
  decision: item => {
    const text = headlineOf(item);
    const kind = text === '' ? null : classOf(decisionOf(item));
    return kind ? `${text} (${classWords(kind)})` : text;
  },
  held: entry => `${entry.question ? `${entry.question}: ` : ''}${entry.decision}${entry.class ? ` (${classWords(entry.class)})` : ''}${entry.step ? ` — ${lowered(entry.step)}` : ''}`,
  // A later item says so, or it would read as one waiting on the person.
  risk: item => {
    const text = headlineOf(item);
    const risk = text === '' ? null : riskOf(item);
    return risk?.tag === 'later' ? `${text} (${riskTagText(risk)})` : `${risk === null ? '' : weightOpening(risk)}${text}${risk === null ? '' : besideRisk(risk)}`;
  },
  fix: item => {
    const fix = fixOf(item);
    return fix ? headline(fixText(fix)) : '';
  },
  cap: LIST_CAP,
  stopFirst: true,
  cut: toSentence,
  pointer: (count, where, marks = marksOf([])) => `(+${count} more${firstAmong(marks)} in ${where})`,
  render: renderPlain,
};

/**
 * The brief rendered inside `BUDGET`. Nothing is trimmed from one that fits
 * beyond the form's own list cap. Otherwise a risk that recommends stopping
 * moves to the front of the risks, so the reason for the recommendation is the
 * last risk to go, and then, in order, until it fits: each list item is cut to
 * `ITEM_MAX`; the summary gives up what it can down to `SUMMARY_FLOOR`;
 * decisions, then fixes, then risks are dropped from the end down to one each,
 * then the last decision, fix and risk, in that order — a risk is what the
 * reader weighs, and a fix changed the work without their choosing it; the
 * summary gives up the rest; and last the pointers the drops left go too. `tail` is never touched, so a tail longer
 * than the budget on its own is the one brief that exceeds it. Whatever the
 * summary gives up, `drawSummary` spreads over its sections.
 *
 * `held` — the choices held for approval — comes right after the summary and
 * is the last list trimmed: once the decisions, the fixes and the risks are
 * gone, it drops from the end down to one item, and its pointer stays. A held
 * choice is never listed again among the decisions.
 *
 * `stories` — what the person confirms by going on — follow the held choices,
 * outside the form's list cap, and drop from the end down to one just before
 * them, their pointer staying too.
 */
function fit(closing, form, tail, where, held = []) {
  const sections = closing.sections.map(({ title, text }) => ({ title, text: text.trim() }));
  const summary = drawSummary(sections, Infinity);
  const fixes = (closing.fixes ?? []).map(form.fix).filter(text => text !== '');
  const decisions = closing.decisions.filter(item => !isHeld(item)).map(form.decision).filter(text => text !== '');
  const holds = held.map(form.held).filter(text => text !== '');
  const stories = closing.stories ?? [];
  const rendered = raw => raw.map(form.risk).filter(text => text !== '');
  let risks = rendered(closing.risks);
  // A risk that decides the recommendation has to stay in view: it moves first,
  // read off the item itself rather than its rendered text, and one that says what it holds up right after it.
  const rank = item => RISK_HOLDS.indexOf(riskOf(item)?.holds) >>> 0;
  let shownRisks = closing.risks;
  const stopFirst = () => {
    const rest = closing.risks.filter(risk => !isStopRisk(risk));
    shownRisks = [...closing.risks.filter(isStopRisk), ...rest.sort((a, b) => rank(a) - rank(b))];
    risks = rendered(shownRisks);
  };
  if (form.stopFirst) stopFirst();
  const view = {
    summary: summary.length,
    item: Infinity,
    held: holds.length,
    stories: stories.length,
    fixes: Math.min(fixes.length, form.cap),
    decisions: Math.min(decisions.length, form.cap),
    risks: Math.min(risks.length, form.cap),
    pointers: true,
    first: false,
  };
  const list = (values, count, always = false, marks = undefined) => {
    const kept = values.slice(0, count).map(text => form.cut(text, view.item, where));
    const rest = values.length - count;
    return { kept, rest: rest > 0 && (view.pointers || always) ? form.pointer(rest, where, marks) : null };
  };
  const draw = () => form.render({
    summary: drawSummary(sections, view.summary, form.cut, where),
    held: list(holds, view.held, true),
    stories: list(stories, view.stories, true),
    fixes: list(fixes, view.fixes),
    decisions: list(decisions, view.decisions),
    risks: list(risks, view.risks, false, view.first ? marksOf(shownRisks.filter(item => form.risk(item) !== '').slice(view.risks).map(riskOf)) : undefined),
    tail,
  });
  // How many of the risks left out say what they hold up is said last, where there is room: it costs no item its place.
  const said = text => {
    view.first = true;
    const longer = draw();
    return longer.length <= BUDGET ? longer : text;
  };

  let text = draw();
  if (text.length <= BUDGET) return said(text);
  stopFirst();
  view.item = ITEM_MAX;
  text = draw();
  if (text.length > BUDGET && summary.length > SUMMARY_FLOOR) {
    view.summary = Math.max(SUMMARY_FLOOR, summary.length - (text.length - BUDGET));
    text = draw();
  }
  const drops = [
    () => view.decisions > 1 && view.decisions--,
    () => view.fixes > 1 && view.fixes--,
    () => view.risks > 1 && view.risks--,
    () => view.decisions > 0 && view.decisions--,
    () => view.fixes > 0 && view.fixes--,
    () => view.risks > 0 && view.risks--,
    () => view.stories > 1 && view.stories--,
    () => view.held > 1 && view.held--,
  ];
  for (const drop of drops) {
    while (text.length > BUDGET && drop()) text = draw();
  }
  if (text.length > BUDGET) {
    view.summary = Math.max(0, view.summary - (text.length - BUDGET));
    text = draw();
  }
  if (text.length > BUDGET) {
    view.pointers = false;
    text = draw();
  }
  return said(text);
}

/**
 * The summary within `room` characters: every section whole when they fit, and
 * otherwise each body cut by `cut` to its share of the room — the short ones
 * kept whole, the rest given equal shares — so a long section never pushes
 * another out of the brief. A section is named by its title, which is never
 * cut; one whose share leaves nothing of its body is left out.
 */
function drawSummary(sections, room, cut = null, where = '') {
  const label = section => (section.title === null ? '' : `${section.title}: `);
  const whole = sections.map(section => `${label(section)}${section.text}`).join(SECTION_BREAK);
  if (whole.length <= room) return whole;
  const fixed = sections.reduce((sum, section) => sum + label(section).length, 0)
    + SECTION_BREAK.length * (sections.length - 1);
  const caps = shares(sections.map(section => section.text.length), Math.max(0, room - fixed));
  return sections
    .map((section, index) => ({ section, body: cut(section.text, caps[index], where) }))
    .filter(({ body }) => body !== '')
    .map(({ section, body }) => `${label(section)}${body}`)
    .join(SECTION_BREAK);
}

/**
 * `room` split across sections of `lengths`: shortest first, each taking its
 * whole length or an equal share of what is left, whichever is less.
 */
function shares(lengths, room) {
  const caps = new Array(lengths.length);
  const order = lengths.map((_, index) => index).sort((a, b) => lengths[a] - lengths[b]);
  let left = room;
  order.forEach((index, rank) => {
    caps[index] = Math.min(lengths[index], Math.floor(left / (order.length - rank)));
    left -= caps[index];
  });
  return caps;
}

/**
 * The plain form: the summary, then the choices held for approval, the stories to confirm, what the run fixed, the decisions and the
 * risks — a heading carrying any pointer to the rest, and one item to a line
 * under it — then `Next:`.
 */
function renderPlain({ summary, held, stories, fixes, decisions, risks, tail }) {
  const out = [summary];
  const list = (label, { kept, rest }) => {
    if (!kept.length && !rest) return;
    out.push(`${label}${rest ? ` ${rest}` : ''}${kept.length ? ':' : ''}`, ...kept.map(text => `- ${text}`));
  };
  list('Held for your approval', held);
  list(STORIES_HEADING, stories);
  list('Fixed by the run', fixes);
  list('Decisions', decisions);
  list('Risks', risks);
  out.push(...tail);
  return `${out.filter(text => text !== '').join('\n')}\n`;
}

/**
 * The driven form: one line a gate request's `context.summary` can carry, and
 * nothing when the gate has nothing to report. The held choices lead, then the risks come ahead of the fixes and the decisions, as at the glance: they are
 * what a reader weighs before answering. The request writer refuses a newline
 * or a double quote in a flow scalar, so every line break folds to a space and
 * every `"` becomes `'`.
 */
function renderOneline({ summary, held, stories, fixes, decisions, risks, tail }) {
  const all = ({ kept, rest }) => (rest ? [...kept, rest] : kept);
  const sections = [summary];
  if (all(held).length) sections.push(`Held: ${all(held).join('; ')}`);
  if (all(stories).length) sections.push(`${STORIES_HEADING}: ${all(stories).join('; ')}`);
  if (all(risks).length) sections.push(`Risks: ${all(risks).join('; ')}`);
  if (all(fixes).length) sections.push(`Fixed by the run: ${all(fixes).join('; ')}`);
  if (all(decisions).length) sections.push(`Decisions: ${all(decisions).join('; ')}`);
  sections.push(...tail);
  const line = sections.filter(text => text !== '').join(' · ').replace(/\s*[\r\n]+\s*/g, ' ').replace(/"/g, "'").trim();
  return `${line}\n`;
}
