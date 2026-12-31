/**
 * The node brief: what a step reads before it runs, rendered from state.
 *
 * Why this module exists. A step's instructions were a whole guide section,
 * and most of each section restated what the engine already holds or what is
 * true of every step of its kind: how it is delegated, which files it writes
 * and which pages it owes, the question defaults under this run's driver, the
 * checkpoint it feeds, how many attempts it gets. Read whole, a guide is long;
 * read in part, the restated rule that was skipped is the one that mattered.
 * So the facts are printed, the way `run-context` prints a delegate's: a header
 * derived from the definition the run froze, its `brief:` block and the run's
 * state, the convention rows of the engine skill that apply to the node, and
 * then only the node's own section of its guide.
 *
 * What it leaves out. The header is read before every step, so a line that
 * would only say the default is not printed, and a convention row is printed
 * only while it applies — whole, or named once the session was shown it:
 * - `when:` only for a guarded node; `attempt:` only past the first attempt or
 *   once the node has a status other than `pending`.
 * - `recommends:` only for an input that is set; unset, the section decides
 *   and a line saying so adds nothing.
 * - A page the engine draws beside its markdown is named by its file name on
 *   the document's `writes:` line; the step writes none of them.
 * - A step that declares an explainer page gets the `explainer:` line
 *   `run-context` prints — the page, or `off` with the reason to record — and,
 *   for a page to write, the explainer writer's call and the check script, and
 *   the `writes an explainer` row.
 * - The `direct:` row only when the step owes a page or has no section — run
 *   inline from the section is what `runs:` and the section already say.
 * - `every step` only when the step declares an artifact or a value.
 * - `named by a revise` whole only while a recorded revise names the step —
 *   the last answer at a gate is a revise option whose `reruns` is this node —
 *   and `has a budget` whole on the last budgeted attempt; before then both
 *   are named on one `convention (…): see rules` line, so the reader knows
 *   where they stand.
 * - `recommends:` only for an option among the continues of a gate on the
 *   step's `feeds:` lines; any other mapping prints nothing, as the validator
 *   warns of it (`brief-unknown-option`).
 * - Under a driver nobody can be asked through, the `asks` line names the
 *   question ids and points at the Without line of each: a question's default
 *   is stated there, once.
 * - A `families (<id>):` line under the `asks` line for each declared id whose
 *   policy row lets a proposal choose — two or more families a proposal could
 *   take, each with its description — and only in a run whose policy classes
 *   questions and still has the hash the freeze recorded. The node proposes a
 *   family per question from it (the in-node questions reference); an id with
 *   nothing to choose prints nothing.
 * - A `gate families (<gate>):` line under a `feeds:` line whose gate's policy
 *   row lets a proposal choose — two or more families, each at least as strict
 *   as the first, with its description — and only under the policy the freeze
 *   recorded. The step proposes one in its summary's `gate_family`, and the
 *   closing patch then shows the key.
 * - An `ask with:` line under the `asks` line only for a run asked in session
 *   on a Copilot or a Codex tree — by the tree's stamp, not the host the run
 *   was frozen on — whose question tool takes a call the engine builds: it
 *   names the one command that builds it, with the run's real paths, at the
 *   point of asking. A session that composed the form itself from memory dropped the
 *   descriptions and the recommendation the engine's form carries. Claude
 *   Code's picker is composed in the session, so its brief has no such line.
 * - A `direct:` step's `delegates:` line only when its `brief:` declares
 *   agents it dispatches, and then whole, each agent beside its model and
 *   effort: the step's own section is read as work to do inline, and the
 *   delegate's share of it is what a session skips without the line.
 * - The scheme row of `agent:`, `skill:` and `workflow:` steps, `asks`,
 *   `feeds a checkpoint` and `gate` print whole wherever they apply: each
 *   carries a hand-over or a recording rule a step skips silently without it.
 * An unread definition prints every row its scheme meets, whole.
 *
 * The lines that carry a rule the session would otherwise hold from the
 * engine skill, each printed only where it applies:
 * - `start: yours` on a step ready to start whose start the brief does not
 *   record — a `workflow:` step — never beside `started:` and never for a
 *   dispatched (`dir:`) node; where the brief's start write was refused, a
 *   `start: refused` line with the refusal's code and message and its
 *   `rules:` line in its place, since the same write would be refused again.
 * - `waiting:` on a node recorded `waiting`, which is never run again.
 * - `say:` on an `agent:` step and a step with `delegates:`: the one line the
 *   session prints while the delegate runs, with when to write it.
 * - `say:` with the notice of a gate continued without asking, or with why a
 *   gate that would have been is asked, on one line (`sayOnOneLine`). Every `say:` tells the
 *   session to write its lines as text: one printed bare never reached the person.
 * - `say:` over the start banner's lines, first, on a top-level run's brief
 *   of its first node while no node has started: the freeze's banner, which sessions kept in
 *   their thinking, as a printed step.
 * - `missing:` for each `with:` reference that finds nothing recorded yet,
 *   which is re-driven or recorded, never guessed.
 * - `held:` at a gate a held choice asks, with the count still waiting.
 * - `close-out:` at the closing node of a dispatched or classing run: the
 *   `held-approval` brief its outcome waits on, and the outbox publish that
 *   follows its closing patch.
 * - `engine skill:` first on every brief, then `commands:`: the skill's
 *   absolute path, to be read whole now unless read in this context — a
 *   compaction can leave none of it in view — and the one-command form every
 *   call takes.
 * - The gate's `ask it:` line, the whole call by the run's driver and the host
 *   this plugin ships for: `gate-request` where a driver suspends, else
 *   `gate-brief` in the form the host's question tool takes.
 * - At a gate that is due and on the path in a run asked in session, the
 *   `question:`, `ask again:` and `details:` lines in place of `ask it:`, and
 *   the question itself as the brief's last block, after any exception text:
 *   the `rich` profile's JSON without `more_details` on Claude Code, the
 *   `gate-brief --ask` call on Copilot. A session handed a command to run for
 *   the question spent a turn on it; printed here, it is asked from the brief.
 *   `FOLDED_QUESTION` switches a host back to the `ask it:` line.
 * Paths stay repository-root-relative rather than task-relative: a delegate
 * is handed them as printed, and its working directory is the project root —
 * all but an `output_path` agent, which joins a path to `task_path` itself and
 * so is handed the declared one (the `agent:` row says so).
 * The `with:` values and a `dir:` are printed filled in, by the rules of
 * `references/grammar.md` § 9. A path the header names for a shell — the
 * `rules:` line, the `engine skill:` line, the `ask it:` call — is quoted when
 * it holds a character a shell reads, as `shellPath` spells it.
 *
 * What it reads. The state file; the definition the run froze, re-read and
 * re-resolved through `gate-brief`'s `reread`; its overlays and profile; the
 * guide beside the file a node comes from — the base definition's, or the
 * adding overlay's for a node an overlay added; and the `# Node conventions`
 * table of `references/node-conventions.md` in the skill beside this module,
 * found from its own location so a generated variant reads its own copy.
 *
 * Each convention row is printed whole once per session. The rows are fixed
 * text, the same on every node, and printed on every brief they made up much
 * of a run's briefs. So a session's briefs print a row whole the first
 * time it applies, and a later brief names it on one `conventions in force
 * (…)` line. What a session was shown is kept in its conventions marker
 * (`display-files.mjs`), keyed by the host's session id. `resume-check` and the
 * post-compaction hook remove the marker, so the first brief after a resume or
 * a compaction prints every row whole again, and a session never works from a
 * row it no longer has in view. Without a session id, every row prints whole
 * on every brief.
 *
 * What it writes. The start of a step it briefs, with the plan a step on the
 * plan executor names (`planPatch`), the
 * session's conventions marker when it printed a row whole, and on every brief
 * it prints the run's `display/brief.json` stamp, the display's proof that a
 * brief was printed when no start was written. The brief is what
 * every step is run from, so a step cannot be begun without it, and the start
 * it records is what the status line and the dashboard read as the step under
 * way. A `skill:` step hands the session to a skill whose own instructions take
 * over, and the start the prose asked for was the write runs dropped. Nothing
 * else — a refusal, a step not ready to run — writes anything else; a gate
 * writes only the marker and the stamp, and a gate whose question it prints
 * the panel (`display/next.json`) and, on Copilot, the question record beside
 * the state, retiring the previous answer's note (`ask-record.mjs`). A marker
 * that cannot be written is not a warning: the next brief prints the rows
 * whole again. A stamp that cannot be
 * written is one, so the display draws the call in full. It returns `{ok, text, errors, warnings}`.
 *
 * Refusals, each with a recovery row in the engine skill:
 * - `node-brief-state-unreadable` — `--state` cannot be read or parsed.
 * - `node-brief-not-a-run` — the file carries no `workflow:` block.
 * - `node-brief-unknown-node` — `--node` is not a node of the run's frozen
 *   graph; `held-approval`, which is never one, is refused too.
 *
 * Warnings, never refusals; the brief still prints:
 * - `node-brief-graph-drift` — the definition re-resolves to another graph
 *   than the one frozen; the header follows the re-resolved one, as
 *   `gate-brief` does.
 * - `node-brief-definition-unread` — the definition cannot be re-read; the
 *   header comes from the frozen node entry alone and the section is unknown.
 * - `node-brief-node-gone` — the definition re-reads, but no longer carries the
 *   node; the header comes from the frozen node entry alone and the section is
 *   unknown.
 * - `node-brief-conventions-unread` — the conventions table cannot be read;
 *   one `convention: see rules` line stands for its rows.
 * - `node-brief-start-unrecorded` — the state writer refused the step's start;
 *   the brief prints the refusal and its recovery where its `started:` line
 *   would be.
 * - `node-brief-plan-path` — the plan input of a step that runs the
 *   implementation plan names no file of the project; the fixed path stands.
 * - `node-brief-question-unbuilt` — a due gate's question could not be built
 *   (`gate-brief` refused it, a guard it cannot read for one); the brief
 *   prints the `ask it:` line in its place.
 *
 * Zero dependencies, `node:` builtins only, Node >= 20.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parse, isPlainObject } from './state-read.mjs';
import { BUILT_IN_AGENTS, downstreamOf, guardReadsTask, guideRows, listableGate, listedContinueOf, markingContinueOf, nodeKindIn, plainContinueOf, pluginRoot, proseSection, readerRows, sectionNameOf } from './graph.mjs';
import { driftClause, atClose, closingCandidates, evaluate, gateBrief, guardSkipPatch, parentOf, readinessOf, reread, walk } from './gate-brief.mjs';
import { gateKindOf, headerOf, labelOf, titleOf } from './display.mjs';
import { prepared } from './gate-preparation.mjs';
import { attemptOf, companionsOfRun, documentsOfRun, explainerState, frozenAlwaysAsk, htmlOutput, policyWorkflowOf, projectRootOf, reprojectWaiting, sourcesOf, startBanner, workflowConfigOf, writeState } from './state.mjs';
import { SHORT_WAIT_MS, withStateLock } from './state-lock.mjs';
import { autoContinued, configContinueLine, continuedByDefault, defaultContinueLine } from './workflow-config.mjs';
import { owedCompanions } from './companions.mjs';
import { closedSteps, correctLine, documentsToCorrect, owedCorrections, runChoices, stillOpenWords, wayInFull } from './open-choices.mjs';
import { withStageGuards } from './stages.mjs';
import { explainerLine } from './run-context.mjs';
import { contextPatch } from './context-shapes.mjs';
import { briefOfRun, delegatesFor, runHost } from './brief.mjs';
import { openRevision } from './revise.mjs';
import { ANSWER_BLANK, REPLIES, changesAskedOf, choicesToSettle, mayAnswer, noteRecord, numberedLines, setChangeOf, unfinishedLines } from './change-replies.mjs';
import { CHANGE_REASON_MAX, CHANGE_RESULTS } from './interface-shapes.mjs';
import { directionTitle, directionsOf, markOf } from './directions.mjs';
import { canAsk, isDispatchedRun, isTerminalDriver, questionSets } from './driver.mjs';
import { CHOICE_WORDS, GATE_FAMILY, HELD_APPROVAL, declaredClarificationIds, declaredQuestionIds, frozenIds, outstandingHeld } from './question-triage.mjs';
import { CLASSES, ceilingOf, gateFamilies, loadPolicy, questionFamilies } from './policy.mjs';
import { modelShown, resolveAgent, shippedHost, shippedPluginName } from './subagents.mjs';
import { BY_CONFIG, BY_WORKFLOW, DECISION_BY, HEADLINE_MAX, RISK_TAGS, answerPatch, currentAnswer, oneLine } from './items.mjs';
import { conventionsShown, markConventionsShown, publishBrief, publishNext, sessionFolder } from './display-files.mjs';
import { CODEX_TOOL_LINE, QUESTION_LINE, askText, gateTarget, recordAsk } from './ask-record.mjs';
import { agyAnswerLines, answerLines, callOf, codexAnswerLines, needsAnswerLines, opencodeAnswerLines, optionOutcome } from './checkpoint.mjs';
import { jsonString } from '../../../../lib/canonical.mjs';
import { SHIPPED_HOST } from '../../../../lib/host.mjs';
import { shellPath, slashPath } from '../../../../lib/shell-path.mjs';
import { lastReading, leftByParent, leftFor } from './left-points.mjs';
import { openInParent } from './subrun-answers.mjs';
import { DEFAULT_PLAN, PLAN_OPTION, planPathOf, plannedPath } from './plan-path.mjs';
import { buildSteps, roleOf } from './step-role.mjs';
import { rowSuffix } from './reference.mjs';
import { UNDEFINED_AGENT, codexAgent, codexTaskName, opencodeSubagent } from './dispatch-model.mjs';

/** The engine's entry script, which the `ask with:` line names by its absolute path. */
const ENGINE = fileURLToPath(new URL('../workflow.mjs', import.meta.url));

/** The engine skill's conventions reference, whose table the brief prints rows of. */
const CONVENTIONS_FILE = fileURLToPath(new URL('../../references/node-conventions.md', import.meta.url));

/** The heading the conventions table sits under, exactly. */
const CONVENTIONS = '# Node conventions';

/**
 * The engine skill itself, which the `engine skill:` line names: found from
 * this module's location, as the conventions reference is, so a generated
 * variant names its own copy.
 */
const ENGINE_SKILL = fileURLToPath(new URL('../../SKILL.md', import.meta.url));

/** The gates reference, which the `close-out:` line points into. */
const GATES_FILE = fileURLToPath(new URL('../../references/gates.md', import.meta.url));

/** The engine's entry point, whose `reference` verb prints a plugin file. */
const ENGINE_SCRIPT = fileURLToPath(new URL('../workflow.mjs', import.meta.url));

/**
 * The three lines every brief opens with. A session left with none of the skill
 * after a compaction — Copilot keeps none and has no hook to say so — did not
 * act on a condition at the foot of the brief, so the reload is an instruction
 * at its head, and beside it the one command-form rule its drifting calls
 * broke. The skill is printed by the engine, never opened with the read tool:
 * the plugin sits outside the project, and a host may stop the run to ask
 * before that read. The third line carries the two rules a session without the
 * skill broke next: it read plugin files with the file tool or the shell, and
 * passed a patch as /dev/stdin, which a host asks about as a path outside the
 * project.
 */
const ENGINE_SKILL_LINE = `engine skill: print it whole now with node ${shellPath(ENGINE_SCRIPT)} reference --at=SKILL.md, unless it is in this context`;
const COMMANDS_LINE = 'commands: one per call, from the project root — no cd, chain or pipe; '
  + (SHIPPED_HOST === 'copilot' ? 'a patch in its file, never in the command' : 'a patch as a here-string');
const FILES_LINE = 'plugin files: print them only with reference, never the file tool, sed or cat; a patch file is .state-patch.json beside the state file, never /dev/stdin';

/**
 * The convention row an `agent:` step reads on the Codex build, in
 * place of the `agent:` step row, and a `direct:` step with delegates beside
 * its own: its key, and the opening it holds here. The rest of its text is the
 * `agent:` step row's own from "The prompt carries" on, joined at read time
 * (`conventionsOf`), so the two cannot drift. Codex holds it nowhere else a
 * session could print it again, so it is printed whole on every brief.
 */
const CODEX_ROW = '`agent:` step on Codex';
const CODEX_OPENING = '`spawn_agent` with no agent type: `task_name` the agent\'s name in lower case with each dash turned to an underscore, `fork_turns` `none`, '
  + 'and the `model` and `reasoning_effort` the line prints for the agent, a field it prints as `omit` left off the call. '
  + 'The `message` opens `Read the agent definition at <the definition path the line prints> and act as that agent.` and then carries the prompt; '
  + 'where the line prints no definition, the agent is a built-in type and the message is the prompt alone.';
const CODEX_TAIL = 'The prompt carries';

/** The rows printed whole on every brief, never kept in the conventions marker. */
const ALWAYS_WHOLE = new Set([CODEX_ROW, '`agent:` step on opencode']);

/**
 * The convention row an `agent:` step reads on the opencode build, in place of
 * the `agent:` step row, and a `direct:` step with delegates beside its own: built
 * like the Codex row, from the `agent:` step row's text from "The prompt carries" on.
 */
const OPENCODE_ROW = '`agent:` step on opencode';
const OPENCODE_OPENING = 'The `subagent` tool: `agent` `general` (`explore` for Explore), a `description` of three to five words, '
  + 'and the `model` the line prints for the agent, a model the line does not print left off the call; no effort is ever set. '
  + 'The `prompt` opens `Read the agent definition at <the definition path the line prints> and act as that agent.` and then carries the prompt; '
  + 'where the line prints no definition, the prompt is the prompt alone. End the turn after the call: the agent\'s reply arrives as a later message.';

/** The row a step of `known`'s scheme reads: the Codex row for an `agent:` step on a Codex run, opencode's on an opencode tree. */
function rowOf(known, agent, codex) {
  if (agent && onOpencode()) return OPENCODE_ROW;
  return agent && codex ? CODEX_ROW : known.row;
}

/** How each scheme runs, and the convention row that applies to it. */
const SCHEMES = {
  agent: { how: 'Task tool', row: '`agent:` step' },
  skill: { how: 'Skill tool', row: '`skill:` step' },
  direct: { how: 'inline', row: '`direct:` step' },
  workflow: { how: 'child run', row: '`workflow:` step' },
};

/**
 * How a `skill:` step runs on this build, as its convention row says it: the
 * Skill tool on Claude Code, Copilot's skill tool, and on Codex and the
 * Antigravity CLI, which have no skill tool, its SKILL.md read and followed.
 */
function skillHow() {
  return { copilot: 'skill tool', codex: 'its SKILL.md read and followed', agy: 'its SKILL.md read and followed' }[shippedHost()] ?? SCHEMES.skill.how;
}

/** Statuses under which a node's declared values read as false or null. */
const NO_VALUES = new Set(['skipped', 'stopped', 'failed']);

/** One `${…}` reference. */
const REFERENCE = /\$\{([^}]*)\}/g;

/** A value whose whole text is one reference, which keeps its type. */
const WHOLE = /^\$\{([^}]*)\}$/;

/** The first line of a brief that only looks, so it is never taken for the one a step runs on. */
const READ_ONLY = 'read only: nothing was recorded and no step was started; a session that runs this step calls node-brief without the flag';

const NOT_RECORDED = '(not recorded yet)';
const OWED = 'page drawn by the engine:';
const NO_SECTION = 'section: none — the conventions above apply';
const UNKNOWN_SECTION = 'section: unknown — the definition this run froze cannot be re-read';
const GONE_SECTION = 'section: unknown — the node is not in the definition as it reads now';

/** A reference that finds nothing in state, kept apart from a recorded null. */
const MISSING = Symbol('not recorded');

/**
 * Render the brief of `node` in the run whose state file is `state`. `rules`
 * is the pointer the `rules:` line prints; the caller passes its own, and the
 * conventions section of the skill beside this module stands in without one.
 * `continueOutcome` is what `configContinue` already returned for this gate,
 * handed in by a caller that attempted it (the closing walk): the brief prints
 * it — its `say:` lines above `ask it:`, or the refusal's warning — and never
 * attempts the continue again. Left out, a gate's brief attempts it itself.
 * `readOnly` is for a look into a run: the same brief, with no step started, no
 * gate continued, no question handed over and no file or lock made, which its
 * first line says.
 *
 * Returns `{ok, text, errors, warnings}`; `text` ends with a newline.
 */
export function nodeBrief({ state, node, rules = `${CONVENTIONS_FILE} § Node conventions`, continueOutcome = null, readOnly = false }) {
  const pointer = quotedPointer(rules);
  let doc;
  try {
    doc = parse(fs.readFileSync(state, 'utf8'));
  } catch (err) {
    return refuse('node-brief-state-unreadable',
      `${state} cannot be read as a state document (${err.message}). Point --state at the run's orchestrator-state.yml; nothing was read further.`);
  }
  if (!isPlainObject(doc) || !isPlainObject(doc.workflow)) {
    return refuse('node-brief-not-a-run',
      `${state} carries no workflow block, so the engine never froze it. Run the verb on a frozen run's state.`);
  }
  const workflow = doc.workflow;
  const recorded = isPlainObject(workflow.nodes) ? workflow.nodes : {};
  if (node === HELD_APPROVAL || !Object.hasOwn(recorded, node)) {
    return refuse('node-brief-unknown-node',
      `${node} is not a node of this run${node === HELD_APPROVAL ? '; held-approval is briefed by gate-brief' : ''}. Name a node of this run, exactly as workflow.nodes spells it; no state write fixes this.`);
  }

  const runDir = path.dirname(path.resolve(state));
  const warnings = [];
  const current = reread(doc, workflow, runDir);
  if (current.graph === null) warnings.push(`node-brief-definition-unread: ${state}`);
  else if (current.drift) warnings.push(`node-brief-graph-drift: the definition now resolves to ${current.digest}, not the graph this run froze; the brief follows the definition as it reads now${driftClause(workflow)}`);

  const table = conventionsOf();
  if (table === null) warnings.push(`node-brief-conventions-unread: ${CONVENTIONS_FILE}`);
  // The rows this session was already shown whole; null prints every one whole.
  // The marker sits under the session's folder, which its compaction hook clears.
  const shown = table === null || readOnly ? null : conventionsShown({ root: sessionFolder() });
  const printedWhole = new Set();

  const nodes = current.graph?.nodes ?? [];
  const byId = new Map(nodes.map(entry => [entry.id, entry]));
  const context = contextOf({ doc, state, runDir, recorded, byId, current, warnings });
  const resolved = byId.get(node) ?? null;
  if (resolved === null && current.graph !== null) {
    warnings.push(`node-brief-node-gone: ${node} is not in the definition as it reads now; the header comes from the frozen node entry alone`);
  }
  const entry = entryOf(recorded, node);
  const title = titleOf(current.display.titles, node);
  const gate = resolved ? resolved.type === 'gate' : entry.kind === 'gate';
  // The sources are read once, and the section sliced once, for the whole brief.
  const sources = resolved ? sourcesRead(workflow, runDir) : null;
  const origin = sources ? originOf(sources, node) : null;
  const section = origin === null ? null : proseSection(origin, sectionNameOf(resolved));
  const printed = section === null ? null : sliced(section.text);
  const convention = keys => conventionLines(table, keys, shown, printedWhole);
  const askIt = askItLine(state, node, doc);
  const host = shippedHost();

  const lines = gate
    ? gateLines({ node, title, resolved, context, convention, rules: pointer })
    : stepLines({ node, title, resolved, entry, context, convention, table, rules: pointer, origin, section, sources });
  // After the header is rendered, so it reads the statuses the brief found.
  // A ready step the engine runs here has its start recorded; any other ready
  // step, or one whose start was refused, is told the start is its own write.
  if (!gate && !readOnly && readyToStart(node, resolved, nodes, context)) {
    if (RECORDED_SCHEMES.includes(schemeOf(resolved))) {
      const started = recordStart(state, node, entry, { nodes: { [node]: { status: 'running' } }, ...planPatch(resolved, context) });
      if (started.ok) lines.splice(2, 0, STARTED);
      else {
        warnings.push(`node-brief-start-unrecorded: ${started.errors.map(error => error.code).join(', ')}`);
        // The same write would be refused again: print the refusal and its recovery, never `start: yours`.
        lines.splice(2, 0, ...startRefused(started.errors));
      }
    } else {
      lines.splice(2, 0, startYours(node, state));
    }
  }
  // A run's first brief, before any node started, repeats the start banner as a
  // `say:` step: a banner kept in the session's thinking never reached the person.
  if (firstBrief(doc, node, context)) {
    const banner = startBanner(state);
    if (banner !== null) lines.unshift(BANNER_SAY, ...banner);
  }
  lines.unshift(...(readOnly ? [READ_ONLY] : []), ENGINE_SKILL_LINE, COMMANDS_LINE, FILES_LINE);
  // A marker that cannot be written only means the next brief prints the rows whole again.
  if (shown !== null && printedWhole.size) markConventionsShown({ root: sessionFolder(), rows: new Set([...shown, ...printedWhole]) });
  lines.push('');
  let skip = null;
  if (resolved === null) {
    lines.push(gate ? askIt : current.graph === null ? UNKNOWN_SECTION : GONE_SECTION);
  } else if (gate && (skip = guardSkipPatch({ doc, recorded, node, current })) !== null) {
    // A gate its guard skips asks nothing, on any driver: the brief names the skip write.
    lines.push(`skip it: its guard ${resolved.when} reads false, so it is not asked — record it skipped through write-state --next: ${skip}`);
  } else if (gate) {
    // A gate the project config continues is recorded here and asks nothing;
    // one it would continue but its brief advises against is asked, the reason first.
    // An outcome handed in was attempted already: it is printed, never attempted twice.
    const auto = continueOutcome ?? (autoContinued(workflowConfigOf(doc)).includes(node) ? (readOnly ? continued({ state, node, readOnly }) : continueNow({ state, node })) : {});
    if (typeof auto.refused === 'string') warnings.push(`node-brief-config-continue-refused: ${auto.refused}; the gate is asked as usual`);
    if (auto.lines) lines.push(...auto.lines, ...(auto.next ?? []));
    else {
      // An answered choice a finished document still calls open: the correction first, the checkpoint asked all the same.
      lines.push(...owedLines(doc, runDir, node, byId));
      if (auto.say) lines.push(...auto.say);
      // An edition that prepares this kind of gate has its step run first, on every driver,
      // while the gate waits to be asked: one answered or already requested is not prepared again.
      const prepare = context.status.get(node) === 'pending'
        ? prepareLine({ state, node, kind: gateKindOf(current.display, node), warnings })
        : null;
      // A due gate asked in session prints its question last, built here; any
      // other gate, or one whose question could not be built, keeps its call.
      // A gate prepared first keeps its call too: its question is built by that
      // call, after the preparation, so what the edition prepared reaches it.
      const question = prepare === null && !readOnly && FOLDED_QUESTION[host] === true && !current.drift && isTerminalDriver(doc) && dueInOrder(node, resolved, nodes, context)
        ? foldedQuestion({ state, node, doc, runDir, host, warnings })
        : null;
      const ask = foldedAsk({ host, state, node, askIt, question: question?.text ?? null, answers: question?.answers });
      if (prepare !== null) lines.push(prepare);
      // An exception still asks the gate: the call comes first, the exception after it.
      lines.push(...ask.lines);
      if (/^\*\*Exception\.\*\*/m.test(printed ?? '')) lines.push('', printed);
      if (ask.block !== null) lines.push('', ask.block);
    }
  } else {
    lines.push(printed ?? NO_SECTION);
  }
  // The display's proof that this call printed a brief, whether or not it started the node.
  if (!readOnly) warnings.push(...publishBrief({ runDir, node, title, kind: gate ? 'gate' : 'step' }).map(each => `${each.code}: ${each.file}: ${each.message}`));
  return { ok: true, text: `${lines.join('\n')}\n`, errors: [], warnings };
}

/**
 * What the start of the step that builds the implementation plan records beside
 * its status: the plan its `with.plan` names, as `orchestrator.options`'
 * `plan_path`, which every reader of the plan takes (`plan-path.mjs`). Nothing
 * when the run already reads that plan, so the fixed path is never recorded
 * but to replace an earlier step's. A path that is not recorded yet, spans
 * lines or leaves the project is a warning, and the fixed path stands.
 */
function planPatch(resolved, context) {
  if (roleOf(resolved) !== 'implement') return {};
  const given = isPlainObject(resolved.with) ? resolved.with.plan : undefined;
  let plan = DEFAULT_PLAN;
  const value = given === undefined ? null : interpolate(given, context);
  if (value !== null && value !== '') {
    const read = typeof value === 'string' && !value.includes(NOT_RECORDED) ? plannedPath(value, context) : null;
    if (read === null) context.warnings.push(`node-brief-plan-path: the plan input is ${shownLine(value)}, which names no file of the project; the plan stays ${DEFAULT_PLAN}`);
    else plan = read;
  }
  return plan === planPathOf(context.doc) ? {} : { orchestrator: { options: { [PLAN_OPTION]: plan } } };
}

const STARTED = 'started: recorded running by this brief — the start needs no write of its own';

/** The line over the start banner a run's first brief repeats. */
const BANNER_SAY = 'say: the run\'s start — write these lines, each copied as printed, as text before your next tool call in this same turn, unless your last reply showed them; never a reply of their own:';

/**
 * The `say:` step of a gate that has something to tell the person: how to write
 * it and the text itself, all on one line, as a delegate's `say:` is. A notice
 * printed on lines of its own below a heading did not reach the person whole.
 */
function sayOnOneLine(text) {
  return `say: before your next tool call, write this line, copied as printed, as text, never only in your thinking: ${text}`;
}

/**
 * Is this the first brief of a top-level run — its first node, with no node
 * started yet, as the statuses read before this brief's own start write? A
 * child run's banner is never relayed: the parent's walk goes on.
 */
function firstBrief(doc, node, context) {
  if (isPlainObject(doc.orchestrator) && isPlainObject(doc.orchestrator.parent)) return false;
  if ([...context.status.keys()][0] !== node) return false;
  return [...context.status.values()].every(status => status === 'pending');
}

/**
 * The line a ready step whose start the brief did not record prints in its
 * place: a `workflow:` step's start, its child's freeze and the link are one
 * `subrun-handoff` call (sub-runs reference, *The hand-off verb*).
 */
function startYours(node, state) {
  return `start: yours — run node ${shellPath(ENGINE)} subrun-handoff --state=${shellPath(path.resolve(state))} --node=${node}`;
}

/** The writing-state section holding a refused write's recovery. */
const WRITE_REFUSED_FILE = fileURLToPath(new URL('../../references/writing-state.md', import.meta.url));

/**
 * The start of `node` recorded, unless its line is no longer the `entry` the
 * brief read: another command has moved the step since, and its record stands.
 * The brief prints either way, so it waits only a moment for another command.
 */
function recordStart(state, node, entry, patch) {
  return withStateLock(state, () => {
    let now;
    try {
      now = parse(fs.readFileSync(state, 'utf8'));
    } catch {
      // The writer refuses it, and says why.
    }
    const nodes = isPlainObject(now) && isPlainObject(now.workflow?.nodes) ? now.workflow.nodes : null;
    if (nodes !== null && entryOf(nodes, node).status !== entry.status) {
      return { ok: false, errors: [{ code: 'state-changed', message: `another command recorded ${node} as ${entryOf(nodes, node).status} while this brief was made. Nothing was written. Run node-brief again` }] };
    }
    return writeState({ state, patch });
  }, { wait: SHORT_WAIT_MS });
}

/**
 * The lines a ready step whose start write the writer refused prints instead
 * of `start: yours`: the refusal, code and message, then its `rules:` line.
 */
function startRefused(errors) {
  const [error] = errors;
  return [`start: refused — ${error.code}: ${error.message}`, `rules: ${shellPath(WRITE_REFUSED_FILE)} § When a write is refused${rowSuffix(WRITE_REFUSED_FILE, 'When a write is refused', error.code)}`];
}

/** The terminal task statuses, after which nothing starts. */
const RUN_ENDED = new Set(['completed', 'failed', 'stopped']);

/**
 * The schemes whose start the brief records: the steps the engine runs here.
 * A `workflow:` step's start brackets its child's freeze, so it is the
 * session's own write.
 */
const RECORDED_SCHEMES = ['agent', 'skill', 'direct'];

/** The scheme a resolved node's `uses` names, or '' without one. */
function schemeOf(resolved) {
  const uses = typeof resolved?.uses === 'string' ? resolved.uses : '';
  return uses.slice(0, Math.max(uses.indexOf(':'), 0));
}

/**
 * Whether this step may start now: never a dispatch, whose `waiting` is the
 * close-out's; still `pending`, in a run neither ended nor waiting on a gate,
 * and ready by the ready-set rule: its needs settled and its guard true. And
 * the step the walk reaches next: while an earlier node in frozen order is
 * pending and not waiting on its needs, that node is due first — run, asked,
 * or recorded skipped, which must land before a later start. The brief records
 * the start of such a step of a scheme it runs here (`RECORDED_SCHEMES`), and
 * tells the session the start is its own write for any other; otherwise it
 * writes and says nothing.
 */
function readyToStart(node, resolved, nodes, context) {
  if (resolved === null || (typeof resolved.dir === 'string' && resolved.dir !== '')) return false;
  if (typeof resolved.when === 'string') {
    const guard = evaluate(resolved.when, context);
    if (!guard.ok || !guard.value) return false;
  }
  return dueInOrder(node, resolved, nodes, context);
}

/**
 * Whether the node is the one the walk reaches now, its guard aside: still
 * `pending`, in a run neither ended nor waiting on a gate, its needs settled,
 * and no earlier node in frozen order pending and not waiting on its needs.
 * A gate's guard is read apart (`guardSkipPatch`), since the skip-guard rule
 * and a held choice can keep a gate on the path whatever its guard reads.
 */
function dueInOrder(node, resolved, nodes, context) {
  if (resolved === null || context.status.get(node) !== 'pending') return false;
  const orchestrator = isPlainObject(context.doc.orchestrator) ? context.doc.orchestrator : {};
  if (isPlainObject(orchestrator.gate_pending)) return false;
  if (RUN_ENDED.has(context.doc.task?.status)) return false;
  if (readinessOf(resolved, context.status) !== 'ready') return false;
  const earlier = nodes.slice(0, nodes.findIndex(entry => entry.id === node));
  return !earlier.some(entry => context.status.get(entry.id) === 'pending' && readinessOf(entry, context.status) !== 'waiting');
}

/**
 * The config continue of `node` in the run whose state file is `state`, for a
 * caller that attempts it apart from the brief (the closing walk), once per
 * gate: `{lines}` — the `decided:` and `say:` lines, without the node due next
 * — when the continue was recorded, `{say}` when the brief advises against it,
 * `{refused}` when its write was refused (the refusal's codes, comma-joined),
 * and `{}` for a step, an unreadable run or a gate the config leaves asked.
 * The outcome goes to `nodeBrief` as its `continueOutcome` whenever it is not
 * `{lines}`, so the brief prints it rather than attempting it again.
 */
export function configContinue({ state, node }) {
  const { next: _next, ...outcome } = continueNow({ state, node });
  return outcome;
}

/** `configContinue` with the node due next, judged and recorded under the run's lock, so on the state as it stands. */
function continueNow({ state, node }) {
  const outcome = withStateLock(state, () => continued({ state, node }), { wait: SHORT_WAIT_MS });
  return outcome.ok === false ? { refused: outcome.errors.map(error => error.code).join(', ') } : outcome;
}

function continued({ state, node, readOnly = false }) {
  let doc;
  try {
    doc = parse(fs.readFileSync(state, 'utf8'));
  } catch {
    return {};
  }
  if (!isPlainObject(doc) || !isPlainObject(doc.workflow)) return {};
  const recorded = isPlainObject(doc.workflow.nodes) ? doc.workflow.nodes : {};
  const runDir = path.dirname(path.resolve(state));
  const current = reread(doc, doc.workflow, runDir);
  const nodes = current.graph?.nodes ?? [];
  const byId = new Map(nodes.map(entry => [entry.id, entry]));
  const resolved = byId.get(node) ?? null;
  if (resolved?.type !== 'gate') return {};
  const context = contextOf({ doc, state, runDir, recorded, byId, current });
  return continueDecision({ state, node, doc, resolved, nodes, context, title: titleOf(current.display.titles, node), display: current.display, readOnly });
}

/**
 * The facts a brief reads its statuses, guards and inputs from, built once per
 * read of the state.
 */
function contextOf({ doc, state, runDir, recorded, byId, current, warnings = [] }) {
  return {
    // An agent a Codex line points at with no definition file warns here once, however many lines name it.
    warnings,
    undefinedAgents: new Set(),
    doc,
    state: path.resolve(state),
    runDir,
    root: projectRootOf(runDir),
    recorded,
    byId,
    inputs: inputsOf(doc),
    defaults: current.defaults,
    display: current.display,
    status: new Map(Object.keys(recorded).filter(id => id !== HELD_APPROVAL).map(id => [id, entryOf(recorded, id).status ?? 'pending'])),
  };
}

/**
 * A gate the run froze in its `workflow_config.auto_continue` (the project's
 * `config.yml`), continued here instead of asked: `{lines, next}` when its
 * plain continue was recorded `by: config` — the decision and the line to show,
 * and apart from them the `next:` line naming the node due next, which only
 * the brief prints, the gate's `Review:` line among the shown ones when it has
 * files to open — `{say}` when the config would continue but the gate's own
 * brief advises against it, so it is asked with the reason first, `{refused}`
 * when the writer refused the continue, and `{}` otherwise. Under every
 * driver: the config is the project's standing answer, and the record reads
 * the same wherever the run is driven.
 *
 * Only a gate that is due now — pending, its needs settled, its guard true,
 * nothing earlier left to run — is continued; a gate its guard skips takes the
 * usual skip. Its brief must recommend the continue: a recommended revise or
 * stop, a recommendation the closing node withheld, a stop risk or an open
 * risk a closing node recorded, an answer it took by default with nobody
 * asked, or a choice held for a person's approval asks it, since config never
 * stands for a person. Where the stretch holds the step that runs the
 * implementation plan, a plan with a step unticked or skipped, or one that
 * cannot be read, asks it too.
 *
 * The same holds for a gate the workflow's own definition continues by itself
 * on a clean end (`by_default`), recorded `by: workflow` with the reason as
 * its headline; the project's config may ask such a gate again (`ask`).
 *
 * A gate with one plain continue takes it. A gate whose continues set its
 * values takes the one a closing step's `recommends` named
 * (`listedContinueOf`), its values stamped as for any answer, and is asked
 * when no step named one: the engine's own fallback never counts. A gate
 * whose continue takes a mark, or one the definition always asks, is never
 * taken. `readOnly` says what would be recorded, and records nothing.
 */
function continueDecision({ state, node, doc, resolved, nodes, context, title, display = {}, readOnly = false }) {
  if (!autoContinued(workflowConfigOf(doc)).includes(node)) return {};
  const alwaysAsk = frozenAlwaysAsk(doc.workflow, context.runDir);
  if (!listableGate(resolved, { alwaysAsk, id: node }) || !readyToStart(node, resolved, nodes, context)) return {};
  const brief = gateBrief({ state, node, form: 'verdict', doc });
  if (!brief.ok || brief.verdict.drift) return {};
  const { verdict } = brief;
  const owed = owedDocuments(doc, context.runDir, node, byIdOf(nodes));
  const closing = lowered(titleOf(verdict.titles, verdict.closing));
  const against = verdict.stop ? `${closing} recorded a risk that recommends stopping`
    : verdict.effect === 'revise' ? `${closing} recommends revising`
      : verdict.effect === 'stop' ? `${closing} recommends stopping`
        : verdict.choices > 0 ? `${verdict.choices === 1 ? 'a product choice is' : `${verdict.choices} product choices are`} still open`
          : owed.length > 0 ? stillOpenWords(owed)
        : verdict.withheld ? (verdict.withheld.word === 'step' ? `${closing} left the choice to you` : lowered(verdict.withheld.reason.replace(/[.\s]+$/, '')))
          : verdict.held > 0 ? `${verdict.held === 1 ? 'a choice is' : `${verdict.held} choices are`} held for your approval`
            : verdict.open > 0 ? `${closing} left ${verdict.open === 1 ? 'a risk' : `${verdict.open} risks`} open`
              : verdict.unread > 0 ? `${verdict.unread === 1 ? 'an open risk of an earlier step was' : `${verdict.unread} open risks of earlier steps were`} not shown to you yet`
              : verdict.defaulted > 0 ? `${closing} took ${verdict.defaulted === 1 ? 'an answer' : `${verdict.defaulted} answers`} by default, with nobody asked`
                : planShort(verdict.plan);
  const byDefault = continuedByDefault(workflowConfigOf(doc)).includes(node);
  const who = byDefault ? 'The workflow would continue by itself' : "The project's config would continue";
  if (against !== null) return { say: [sayOnOneLine(`${who}, but ${against}; the gate is asked as usual.`)] };
  const option = listedContinueOf(resolved, verdict, { alwaysAsk, id: node });
  if (option === null) return { say: [sayOnOneLine(`${who}, but no step recommended an outcome; the gate is asked as usual.`)] };
  if (readOnly) return { lines: [`would pass by itself: ${node} — ${option}; nothing was recorded`] };
  // A gate with several continues names the one taken, by its label.
  const line = plainContinueOf(resolved) === null
    ? `The ${lowered(headerOf(display, node, verdict.closing))} checkpoint passed by itself: ${labelOf(display.option_labels, node, option)}, recommended with nothing open`
    : byDefault ? defaultContinueLine(title) : configContinueLine(title);
  const written = writeState({
    state,
    patch: {
      nodes: { [node]: { status: 'completed' } },
      node_summaries: { [node]: { headline: line, decisions: [{ option, by: byDefault ? BY_WORKFLOW : BY_CONFIG }] } },
    },
  });
  if (!written.ok) return { refused: written.errors.map(error => error.code).join(', ') };
  const name = typeof doc.workflow?.name === 'string' ? doc.workflow.name : '<workflow>';
  const next = written.next === undefined ? []
    : written.next.unanswered ? [written.next.unanswered.line]
      : written.next.id === null ? ['next: none — write the closing patch with task.status, then run run-complete']
        : [`next: ${written.next.id} (${written.next.title}) — run node-brief for it`];
  return {
    lines: [
      byDefault
        ? `decided: ${node} — ${option}, by the workflow's default on a clean end (workflows.${name}.ask in the project's config asks it); nothing to ask, nothing to write`
        : `decided: ${node} — ${option}, by the project's config (workflows.${name}.auto_continue); nothing to ask, nothing to write`,
      // Nobody is asked, so the files the question would have named are shown here.
      sayOnOneLine(`${line}, so you were not asked.${verdict.notes.map(note => ` ${note}`).join('')}${verdict.review ? ` ${verdict.review}` : ''}`),
    ],
    next,
  };
}

const byIdOf = nodes => new Map(nodes.map(entry => [entry.id, entry]));

/**
 * The steps whose documents are corrected before the checkpoint `node` goes on:
 * those it closes, and those holding a choice answered at it, which a step
 * before an earlier checkpoint may have handed on.
 */
function correctedBefore(doc, node, byId) {
  return [...closedSteps(doc, node, byId), ...runChoices(doc).filter(each => each.at === node).flatMap(each => each.nodes)];
}

/** The documents of the steps `node` waits for (`correctedBefore`) that still call an answered choice open, each once. */
function owedDocuments(doc, runDir, node, byId) {
  try {
    const owed = owedCorrections(doc, documentsOfRun(doc, runDir), correctedBefore(doc, node, byId));
    return [...new Set(owed.flatMap(each => each.documents.map(found => found.path)))];
  } catch {
    return [];
  }
}

/** The `correct:` line of each answered choice the steps `node` waits for (`correctedBefore`) still owe a correction for. */
function owedLines(doc, runDir, node, byId) {
  try {
    const documentsOf = documentsOfRun(doc, runDir);
    return owedCorrections(doc, documentsOf, correctedBefore(doc, node, byId))
      .map(each => correctLine(each, [...new Set(each.documents.map(found => found.path))]))
      .filter(line => line !== null);
  } catch {
    return [];
  }
}

/**
 * The `then:` line a write that records a pick prints for the checkpoint
 * `gate`: the brief of the checkpoint, which asks the next open choice or the
 * checkpoint itself, or for the closing checkpoint, which no brief covers,
 * its question's call (a request under a driver that suspends).
 */
export function thenLine({ state, gate }) {
  const target = gateTarget(state, gate);
  if (gate !== HELD_APPROVAL) return `then: node-brief ${target}`;
  let driver = null;
  try {
    driver = parse(fs.readFileSync(state, 'utf8'));
  } catch {
    driver = null;
  }
  return !isTerminalDriver(driver ?? {}) ? `then: gate-request ${target}`
    : `then: gate-brief ${target} ${ASK_FORM[shippedHost()] ?? ASK_FORM.claude}`;
}

/** Why the implementation plan keeps a gate from continuing by itself, or null when it is done. */
function planShort(plan) {
  if (plan === null || plan === undefined) return null;
  if (plan.unreadable) return 'the implementation plan could not be read';
  if (plan.open > 0) return `the implementation plan has ${plan.open === 1 ? 'a step' : `${plan.open} steps`} not done`;
  if (plan.skipped > 0) return `the implementation plan has ${plan.skipped === 1 ? 'a step' : `${plan.skipped} steps`} skipped`;
  return null;
}

/** A title as it reads mid-sentence: its first letter lowered. */
function lowered(text) {
  return typeof text === 'string' && text !== '' ? `${text[0].toLowerCase()}${text.slice(1)}` : text;
}

/**
 * The gate's `ask it:` line: the whole call. A driver that suspends on its
 * gates takes `gate-request`; a run asked in session takes `gate-brief` in the
 * form the shipped host's question tool takes: its arguments, under the `rich`
 * profile on Claude Code.
 */
function askItLine(state, node, doc) {
  const target = gateTarget(state, node);
  if (!isTerminalDriver(doc)) return `ask it: gate-request ${target}`;
  return `ask it: gate-brief ${target} ${ASK_FORM[shippedHost()] ?? ASK_FORM.claude}`;
}

/**
 * The `prepare it:` line of a gate whose declared kind the edition prepares,
 * or null: with no `gate-prepare.json`, with no kind declared for the gate, or
 * with a kind the file does not list. A file that cannot be read as a list of
 * kinds is one warning and no line, so a broken edition file never stops a
 * gate from being asked.
 */
function prepareLine({ state, node, kind, warnings }) {
  if (kind === null) return null;
  // Read here, rather than asked of the edition's module, because a brief is built synchronously.
  const listed = prepared();
  if (listed.unreadable) {
    warnings.push(`node-brief-gate-prepare-unreadable: ${listed.unreadable}; no preparation is run before this gate`);
    return null;
  }
  if (listed.kinds === null || !listed.kinds.includes(kind)) return null;
  return `prepare it: gate-prepare ${gateTarget(state, node)}, before the call below: do what it prints, then ask or request the gate`;
}

/**
 * The `prepare it:` line of a step the edition lists, or null: with no
 * `gate-prepare.json`, with a step the file does not list, or with one that
 * has ended. An unreadable file is one warning and no line, as at a gate, so
 * a broken edition file never keeps a step from being closed.
 */
function stepPrepareLine({ state, node, status, warnings }) {
  if (status !== 'pending' && status !== 'running') return null;
  const listed = prepared();
  if (listed.unreadable) {
    warnings.push(`node-brief-gate-prepare-unreadable: ${listed.unreadable}; no preparation is run before this step closes`);
    return null;
  }
  if (listed.steps === null || !listed.steps.includes(node)) return null;
  return `prepare it: gate-prepare ${gateTarget(state, node)}, before the closing patch that completes the step: do what it prints, then write the patch`;
}

/** The flags that print each host's question as its tool's arguments. */
const ASK_FORM = { claude: '--ask --picker=rich', copilot: '--ask', codex: '--ask', agy: '--ask', opencode: '--ask' };

/**
 * The `details:` call each host's brief prints. On Claude Code it prints the
 * gate asked again with the full brief as its question, to ask whole; the
 * other hosts print the brief as text, to write out before asking again.
 */
const DETAILS_FORM = { claude: '--ask --picker=rich --details', copilot: '--details', codex: '--details', agy: '--details', opencode: '--details' };

/**
 * Whether a due gate's brief prints its question, by the host this plugin
 * ships for. A host set false here prints the `ask it:` line instead, word for
 * word, as before the question was folded into the brief.
 */
export const FOLDED_QUESTION = { claude: true, copilot: true, codex: true, agy: true, opencode: true };

/** The `question:` line each host's brief prints above its question, which `--ask` prints too on Copilot. */
export { QUESTION_LINE };

/**
 * The lines a gate's call takes, and the question printed last: `{lines,
 * block}`. Pure: `question` is the question's text as `foldedQuestion` built
 * it, or null when none was built, `answers` the lines saying what each
 * answer means where the host's call does not carry the ids, and `folded` the
 * per-host switch. Where the host's entry is false or no question came,
 * `lines` is today's `ask it:` line alone and `block` null; otherwise `lines`
 * is the `question:` line, the answers, and the `ask again:` and `details:`
 * lines, and `block` the question, its trailing newline dropped, for the
 * brief to print after a blank line as its last block.
 */
export function foldedAsk({ host, state, node, askIt, question, answers = [], folded = FOLDED_QUESTION }) {
  if (folded[host] !== true || typeof question !== 'string') return { lines: [askIt], block: null };
  const target = gateTarget(state, node);
  return {
    lines: [
      QUESTION_LINE[host] ?? QUESTION_LINE.claude,
      ...(host === 'codex' ? [CODEX_TOOL_LINE] : []),
      ...answers,
      `ask again: gate-brief ${target} ${ASK_FORM[host] ?? ASK_FORM.claude}`,
      `details: gate-brief ${target} ${DETAILS_FORM[host] ?? DETAILS_FORM.claude}`,
    ],
    block: question.replace(/\n$/, ''),
  };
}

/**
 * The question of a due gate asked in session, as the host's question tool
 * takes it — `{text, answers}` — or null with one warning when it cannot be
 * built: the call `gate-brief --ask` prints for the host, under the `rich`
 * profile on Claude Code, where `answers` are the lines saying what each
 * answer means, since that tool's arguments carry no ids — and on Codex too,
 * whose tool returns the labels a person chose, and on the Antigravity CLI
 * and opencode, likewise; on Copilot, whose call carries the ids, only where
 * an id is no answer of the checkpoint (`needsAnswerLines`). On Copilot, Codex, the Antigravity CLI and opencode
 * the call's record is written beside the state, on Codex, the Antigravity CLI
 * and opencode its label map first,
 * and the previous answer's note retired; Claude Code has no hook to hand a
 * record to, so none is kept. Either way the panel is published, as the
 * verb's own forms publish it. Nothing is written for a question that is not
 * built.
 */
function foldedQuestion({ state, node, doc, runDir, host, warnings }) {
  const copilot = host === 'copilot';
  const codex = host === 'codex';
  const agy = host === 'agy';
  const opencode = host === 'opencode';
  // A refusal of the question is never the brief's: it becomes the warning below.
  const { ok, errors, picker, ask, panel, warnings: notes } = gateBrief({ state, node, form: 'json', picker: copilot || codex || agy || opencode ? 'plain' : 'rich', doc });
  if (!ok) {
    const code = errors?.[0]?.code ?? 'unknown';
    warnings.push(`node-brief-question-unbuilt: ${code}: the question could not be built; ask it with the ask it line`);
    return null;
  }
  if (panel) {
    warnings.push(...publishNext({ runDir, panel }).map(each => `${each.code}: ${each.file}: ${each.message}`));
    // The dashboard's data names the checkpoint that waits; display only, so a failure is a warning.
    try {
      warnings.push(...reprojectWaiting({ state }).map(each => `${each.code}: dashboard-data.js: ${each.message}`));
    } catch (err) {
      warnings.push(`dashboard-unwritable: dashboard-data.js: ${err.message}`);
    }
  }
  if (copilot) {
    const noteCall = id => `gate-brief ${gateTarget(state, node)} ${ASK_FORM.copilot} --note=${id}`;
    const answers = needsAnswerLines(picker) ? answerLines(picker, { gate: node, noteCall }) : [];
    return { text: recordAsk({ runDir, call: ask ?? picker.form }), answers };
  }
  if (codex) {
    // A gate the changed workflow no longer holds has no option to list: it keeps its `ask it:` line.
    if (picker.options.length === 0) return null;
    const target = gateTarget(state, node);
    const answers = codexAnswerLines(picker, { gate: node, noteCall: id => `gate-brief ${target} ${ASK_FORM.codex} --note=${id}`, details: `gate-brief ${target} --details` });
    return { text: recordAsk({ runDir, call: picker.form, labels: picker.labels }), answers };
  }
  if (agy) {
    // As on Codex: a gate with no option to list keeps its `ask it:` line.
    if (picker.options.length === 0) return null;
    const target = gateTarget(state, node);
    const answers = agyAnswerLines(picker, { gate: node, noteCall: id => `gate-brief ${target} ${ASK_FORM.agy} --note=${id}`, details: `gate-brief ${target} --details` });
    return { text: recordAsk({ runDir, call: picker.form, labels: picker.labels }), answers };
  }
  if (opencode) {
    // A gate the changed workflow no longer holds has no option to list: it keeps its `ask it:` line.
    if (picker.options.length === 0) return null;
    const target = gateTarget(state, node);
    const answers = opencodeAnswerLines(picker, { gate: node, noteCall: id => `gate-brief ${target} ${ASK_FORM.opencode} --note=${id}`, details: `gate-brief ${target} --details` });
    return { text: recordAsk({ runDir, call: picker.form, labels: picker.labels }), answers };
  }
  // What the verb prints as warnings beside its call: a page to regenerate before asking.
  warnings.push(...(notes || []).map(note => note.message ?? note));
  const noteCall = id => `gate-brief ${gateTarget(state, node)} ${ASK_FORM.claude} --note=${id}`;
  return { text: askText(callOf(picker)), answers: answerLines(picker, { gate: node, noteCall, detailsAsk: true }) };
}

/** A `<path> § <heading>` pointer with its path as `shellPath` prints it. */
function quotedPointer(rules) {
  const at = rules.lastIndexOf(' § ');
  return at < 0 ? rules : `${shellPath(rules.slice(0, at))}${rules.slice(at)}`;
}

function refuse(code, message) {
  return { ok: false, text: '', errors: [{ code, message: `${code}: ${message}` }], warnings: [] };
}

/**
 * The model and effort an `agent:` step's call carries, as `dispatch-model`
 * resolves them from the block the run froze, for the host this plugin ships
 * for — `omit` leaving the field
 * off the call, and `session` putting the session's own model id on it.
 */
function modelText(agent, node, doc) {
  const options = isPlainObject(doc.orchestrator) && isPlainObject(doc.orchestrator.options) ? doc.orchestrator.options : {};
  const answer = resolveAgent(agent, {
    block: isPlainObject(options.subagents) ? options.subagents : null,
    workflow: typeof doc.workflow?.name === 'string' ? doc.workflow.name : null,
    node,
    host: shippedHost(),
  });
  // opencode's call carries a model only when the cell names one, and never an effort.
  if (onOpencode()) return answer.model === 'omit' ? `the session's own model (source: ${answer.source})` : `model ${answer.model} (source: ${answer.source})`;
  return `model ${modelShown(answer.model)}, effort ${answer.effort} (source: ${answer.source})`;
}

function entryOf(recorded, id) {
  return isPlainObject(recorded[id]) ? recorded[id] : {};
}

function inputsOf(doc) {
  const options = isPlainObject(doc.orchestrator) && isPlainObject(doc.orchestrator.options) ? doc.orchestrator.options : {};
  return withStageGuards(isPlainObject(options.inputs) ? options.inputs : {}, doc);
}

// ---------------------------------------------------------------------------
// a task step (NB-5)
// ---------------------------------------------------------------------------

function stepLines({ node, title, resolved, entry, context, convention, table, rules, origin, section, sources }) {
  const uses = typeof resolved?.uses === 'string' ? resolved.uses : null;
  const scheme = uses ? uses.slice(0, uses.indexOf(':')) : String(entry.kind ?? '');
  const known = SCHEMES[scheme] ?? null;
  const dispatched = typeof resolved?.dir === 'string' && resolved.dir !== '';
  const skillId = scheme === 'skill' && uses && onOpencode() ? uses.slice(uses.indexOf(':') + 1) : null;
  const how = dispatched ? `dispatched to ${shown(interpolate(resolved.dir, context))}` : skillId ? `the skill tool, id ${skillId}` : scheme === 'skill' ? skillHow() : known?.how ?? 'unknown';

  const agent = scheme === 'agent' && uses && !dispatched ? uses.slice(uses.indexOf(':') + 1) : null;
  const codex = onCodex();
  const agy = onAgy();
  const model = agent ? ` as ${dispatchName(agent)}, ${modelText(agent, node, context.doc)}` : '';
  const lines = [`## Node: ${node} — ${title}`, `runs: ${uses ?? scheme} — ${how}${model}`];
  if (agent && onOpencode()) {
    const call = opencodeCall(agent, node, context);
    lines.splice(1, 1, `runs: ${uses} — ${call.runs}`, ...call.stop);
  } else if (agent && codex) {
    const call = codexCall(agent, node, context);
    lines.splice(1, 1, `runs: ${uses} — ${call.runs}`, ...call.stop);
  }
  if (agent && agy) {
    lines.splice(1, 1, `runs: ${uses} — invoke_subagent with TypeName ${agyType(agent)}, ${modelText(agent, node, context.doc)}, its Prompt opening ${agyRootLine()}`, AGY_WAIT);
  }
  if (resolved && typeof resolved.when === 'string') lines.push(whenLine(resolved.when, context));
  const attempt = attemptOf(entry);
  const status = entry.status ?? 'pending';
  if (attempt > 1 || status !== 'pending') lines.push(`attempt: ${attempt} — ${status}`);
  if (status === 'waiting') lines.push(WAITING);
  if (resolved === null) {
    lines.push(...convention(known ? [rowOf(known, agent, codex), 'every step'] : ['every step']), `rules: ${rules}`);
    return lines;
  }
  const brief = (sources ? briefOfRun(context.doc, context.runDir, sources) : null)?.[node] ?? {};
  const delegates = scheme === 'direct' && !dispatched ? delegatesFor(brief, runHost(context.doc)) : [];
  if (delegates.length && onOpencode()) {
    lines[1] = `runs: ${uses} — inline, its delegates dispatched through the subagent tool`;
    lines.push(OPENCODE_DELEGATES(node), ...delegates.flatMap(each => {
      const call = opencodeCall(each, node, context, each.slice(each.indexOf(':') + 1));
      return [`- ${call.name}: ${call.delegate}`, ...call.stop];
    }));
  } else if (delegates.length && codex) {
    lines[1] = `runs: ${uses} — inline, its delegates dispatched through spawn_agent`;
    lines.push(CODEX_DELEGATES(node), ...delegates.flatMap(each => {
      const call = codexCall(each, node, context, each.slice(each.indexOf(':') + 1));
      return [`- ${call.name}: ${call.delegate}`, ...call.stop];
    }));
  } else if (delegates.length && agy) {
    lines[1] = `runs: ${uses} — inline, its delegates dispatched through invoke_subagent`;
    lines.push(AGY_DELEGATES(node), ...delegates.map(each => `- ${each} (TypeName ${agyType(each)}): ${modelText(each.slice(each.indexOf(':') + 1), node, context.doc)}`));
  } else if (delegates.length) {
    lines[1] = `runs: ${uses} — inline, its delegates dispatched through the Task tool`;
    lines.push(delegatesLine(node), ...delegates.map(each => `- ${dispatchName(each)}: ${modelText(each.slice(each.indexOf(':') + 1), node, context.doc)}`));
  }
  if (agent || delegates.length) lines.push(sayLine(title));
  const withs = isPlainObject(resolved.with) ? resolved.with : {};
  const missing = [];
  const filled = Object.fromEntries(Object.entries(withs).map(([key, value]) => [key, interpolate(value, { ...context, missing })]));
  if (Object.keys(filled).length) {
    lines.push('with:', ...Object.entries(filled).map(([key, value]) => `- ${key}: ${shownLine(value)}`));
    lines.push(...Object.entries(filled).filter(([, value]) => spansLines(value)).map(([key]) => spansNote(key)));
  }
  lines.push(...missingLines(missing));
  lines.push(...markLines(node, context));

  const { lines: writes, pages } = writeLines(node, resolved, entry, brief, context, sources);
  if (writes.length) lines.push('writes:', ...writes);
  const explainer = dispatched ? null : explainerState(context.doc, context.runDir, node, { nodes: { [node]: resolved } });
  if (explainer !== null) lines.push(...explainerLines(node, context, explainer));

  const values = isPlainObject(resolved.outputs?.values) ? resolved.outputs.values : {};
  if (Object.keys(values).length) {
    lines.push(`records: ${Object.entries(values).map(([key, type]) => `${key} (${typeText(type)})`).join(', ')}`);
  }

  const keys = [];
  if (known && (scheme !== 'direct' || section === null || pages.length)) keys.push(rowOf(known, agent, codex));
  if (codex && delegates.length) keys.push(CODEX_ROW);
  if (onOpencode() && delegates.length) keys.push(OPENCODE_ROW);
  if (writes.length || Object.keys(values).length) keys.push('every step');
  if (explainer !== null) keys.push(EXPLAINER_ROW);

  const asks = askLines(origin, resolved, context, node);
  if (asks.length) {
    lines.push(...asks);
    keys.push('asks');
  }

  const fed = gatesFed(node, context);
  const proposable = gateFamilyLines(context, fed);
  if (fed.length) {
    // A gate the run froze to pass by itself is named once more: the step may
    // leave unasked what that pass settles. It says the gate was frozen to
    // pass, never that it will.
    const passing = autoContinued(workflowConfigOf(context.doc));
    lines.push(...fed.flatMap(each => [
      feedLine(each),
      ...(proposable.get(each.id) ?? []),
      ...(passing.includes(each.id) ? [`passes by itself: ${each.id}`] : []),
    ]));
    keys.push('feeds a checkpoint');
  }

  // Only an option the step can recommend: a continue of a gate it feeds.
  const continues = new Set(fed.flatMap(each => each.continues));
  for (const [key, mapping] of Object.entries(isPlainObject(brief.recommends) ? brief.recommends : {})) {
    const value = Object.hasOwn(filled, key) ? filled[key] : MISSING;
    if (value === MISSING || value === null || value === '') continue;
    const text = String(value);
    if (!Object.hasOwn(mapping, text)) lines.push(`recommends: ${key} = ${shownLine(text)} — the section decides`);
    else if (continues.has(mapping[text])) lines.push(`recommends: ${key} = ${text} → ${mapping[text]}`);
  }
  if (Number.isInteger(brief.budget)) lines.push(`budget: ${brief.budget} attempt${brief.budget === 1 ? '' : 's'} — a prose rule; nothing enforces it`);

  const later = [];
  // A change to the step's question set is worked on as a revise's note is.
  const named = [...context.byId.values()].some(each => rerunsOf(each).includes(node));
  if ((named && revisedNow(context.doc, node)) || setChangeOf(context.doc, node) !== null) keys.push('named by a revise');
  else if (named) later.push('named by a revise');
  lines.push(...askedLines(node, context.doc), ...unfinishedText(node, context.doc, buildSteps({ nodes: [...context.byId.values()] })));
  if (Number.isInteger(brief.budget)) (attempt >= brief.budget ? keys : later).push('has a budget');
  lines.push(...convention(keys));
  if (later.length && table !== null) lines.push(`convention (${later.join(', ')}): see rules`);

  if (section !== null) lines.push(...seeLines(section));
  if (known && scheme !== 'workflow' && !dispatched) {
    // An edition that prepares this step has its preparation run after the work, before the write that closes it.
    const prepare = stepPrepareLine({ state: context.state, node, status, warnings: context.warnings });
    if (prepare !== null) lines.push(prepare);
    lines.push(closingLine(node, values, brief, continues, delegates, closesRun(node, context.doc), proposable.size > 0));
    lines.push(...leftLines(node, context));
    const after = laterSteps(node, context.recorded);
    if (after.length) lines.push(`later steps: ${after.join(', ')} — the step a later risk names`);
  }
  const closeOut = closeOutLine(node, context);
  if (closeOut) lines.push(closeOut);
  lines.push(`rules: ${rules}`);
  return lines;
}

/**
 * The mark a person recorded at a marking gate in `node`'s needs closure, in
 * the lines a step reads it from: `mark:` (the direction's title and id, the
 * version or "written as text"), one `pin:` per pin, one `remark:`
 * per remark of every attempt, and `clickable:` with the page when the chosen
 * direction has one in the marked version, whatever was drawn after it. The
 * mark comes from `markOf` alone; a gate with none prints nothing. Who marked
 * stays in the run's record: the documents written from these lines are read by
 * others, and name nobody.
 */
function markLines(node, { doc, runDir, byId }) {
  const seen = new Set();
  const queue = [...(byId.get(node)?.needs ?? [])];
  const lines = [];
  while (queue.length) {
    const id = queue.shift();
    if (seen.has(id)) continue;
    seen.add(id);
    const gate = byId.get(id);
    if (!gate) continue;
    queue.push(...(Array.isArray(gate.needs) ? gate.needs : []));
    if (markingContinueOf(gate) === null) continue;
    const mark = markOf({ doc, gate: id });
    if (mark === null) continue;
    const found = directionsOf({ doc, runDir, gate: id, graph: [...byId.values()], version: mark.version });
    const title = found.ok ? directionTitle(found.areas, mark.direction) : mark.direction;
    lines.push(`mark: ${oneLine(title)} (${oneLine(mark.direction)}) — ${mark.version ?? 'written as text'}`);
    for (const pin of mark.pins) {
      const spot = oneLine(pin.spot);
      lines.push(`pin: ${oneLine(pin.screen)} — ${oneLine(pin.words)}${spot === '' ? '' : ` (${spot})`}`);
    }
    for (const remark of mark.remarks) lines.push(`remark: ${oneLine(remark)}`);
    const clickable = found.ok ? found.list.find(each => each.id === mark.direction)?.clickable : null;
    if (clickable) lines.push(`clickable: ${clickable.page} (${clickable.version})`);
  }
  return lines;
}

/**
 * The task steps that run after `node`, reached through `needs`, in frozen
 * order: the ids a `later` risk of this step may name as its `step`.
 */
function laterSteps(node, recorded) {
  const ids = frozenIds(recorded);
  const after = downstreamOf(ids.map(id => ({ id, needs: entryOf(recorded, id).needs })), node);
  return ids.filter(id => after.has(id) && entryOf(recorded, id).kind !== 'gate');
}

/** The line on a node recorded `waiting`: its child or its dispatch is still out. */
const WAITING = 'waiting: its child run or dispatch has not ended — do not run it again';

/** The line a session prints, in the user's words, once it has launched the step's delegate. */
function sayLine(title) {
  return `say: right after launching, write this line, copied as printed, as text before any other tool call: "${title} is running. Nothing needed from you; I'll continue when it finishes."`;
}

/**
 * One `missing:` line per reference of the step's `with:` that found nothing
 * recorded, each owner and key once: such a value is the owner's to record,
 * never a plausible one the session fills in.
 */
function missingLines(missing) {
  const seen = new Set();
  const lines = [];
  for (const { owner, key } of missing) {
    const id = JSON.stringify([owner, key]);
    if (seen.has(id)) continue;
    seen.add(id);
    lines.push(`missing: ${key} from ${owner} — re-drive ${owner} or record the value; never substitute one`);
  }
  return lines;
}

/**
 * The `close-out:` line at the closing node of a dispatched or a classing run,
 * or null: the step nothing else the run still owes follows (`atClose`). A
 * classing run asks `held-approval` from it first; a dispatched one publishes
 * its close-out once the closing patch has recorded the run finished, so a
 * commit made for the close-out, or on it, never holds an unfinished state; a
 * run that is both does the two in that order.
 */
function closeOutLine(node, { doc, runDir }) {
  const dispatched = isDispatchedRun(doc);
  const classing = isPlainObject(doc.orchestrator) && doc.orchestrator.classes_questions === true;
  if (!dispatched && !classing) return null;
  if (atClose({ doc, runDir }).owed.at(-1)?.id !== node) return null;
  const held = 'gate-brief --node=held-approval first';
  const rules = heading => `rules: ${shellPath(GATES_FILE)} § ${heading}`;
  if (!dispatched) return `close-out: ${held}, before recording this step's outcome — ${rules('The closing checkpoint held-approval')}`;
  const publish = 'write the closing patch, then publish through the outbox verb in the same turn, before run-complete';
  return `close-out: ${classing ? `${held}, then ${publish}` : publish} — ${rules('Ending a dispatched run')}`;
}

/**
 * The step's closing write with its exact keys, each value a placeholder to
 * fill: `nodes` and `node_summaries` at the top level, the declared values
 * typed, `absent` only for an artifact `brief:` lets go unwritten,
 * `recommends` only where `brief:` maps one onto a gate the step feeds and
 * `gate_family` only where a `gate families` line was printed. The context keys
 * `brief:` says the step records follow, each in its block with its shape
 * (`context-shapes.mjs`), and only then the line says one may be left out. Printed
 * because a closing write guessed from memory is what the writer refused most:
 * a summary key misspelt, a context block or a re-sent `workflow` beside it.
 */
function closingLine(node, values, brief, continues, delegates, closes, proposes = false) {
  const typed = Object.entries(values).map(([key, type]) => `${JSON.stringify(key)}: ${placeholderOf(type)}`);
  const status = `"status": "completed"${typed.length ? `, "values": {${typed.join(', ')}}` : ''}`;
  const summary = [
    `"headline": "<one sentence, at most ${HEADLINE_MAX} characters>"`,
    '"summary": "<what was found and what it means>"',
    `"decisions": [{"decision": "<…>", "by": "${DECISION_BY.join('|')}"}]`,
    `"risks": [{"risk": "<…>", "tag": "${RISK_TAGS.join('|')}"}]`,
  ];
  const absent = Object.keys(isPlainObject(brief.absent) ? brief.absent : {});
  if (absent.length) summary.push(`"absent": {${absent.map(key => `${JSON.stringify(key)}: "<reason, only when not written>"`).join(', ')}}`);
  if (isPlainObject(brief.recommends) && continues.size) {
    summary.push(`"recommends": {"option": "${[...continues].join('|')}", "reason": "<one line>"}`);
  }
  if (proposes) summary.push(`"${GATE_FAMILY}": "<a family of the gate families line, only when the checkpoint decides more than the step settled>"`);
  if (delegates.length) summary.push(`"delegated": [${delegates.map(agent => JSON.stringify(agent)).join(', ')}]`);
  const id = JSON.stringify(node);
  const task = closes ? ', "task": {"status": "completed"}' : '';
  const context = contextPatch(Array.isArray(brief.context) ? brief.context : []);
  const leave = context.length ? ' leave out a context key with nothing to record;' : '';
  const recorded = context.map(part => `, ${part}`).join('');
  return `closing patch (fill each <…>;${leave} never re-send workflow): {"nodes": {${id}: {${status}}}, "node_summaries": {${id}: {${summary.join(', ')}}}${recorded}${task}}`;
}

/** The statuses of a frozen node that has ended. */
const NODE_ENDED = new Set(['completed', 'skipped', 'failed', 'stopped']);

/**
 * Whether the step's closing write also closes the run: every other frozen
 * node has ended and no choice is held for approval. A dispatched run's
 * close-out follows that write, so it changes nothing here.
 */
function closesRun(node, doc) {
  const recorded = doc.workflow?.nodes;
  if (outstandingHeld(doc).length > 0) return false;
  return frozenIds(recorded).every(id => id === node || NODE_ENDED.has(recorded[id]?.status));
}

/**
 * The lines for the explainer page a step declares: the `explainer:` line
 * `run-context` prints too — the page, or `off` with the reason to record —
 * and, for a page to write, the explainer writer's call with its model and
 * effort and the check script the step runs on the page. Printed beside the
 * step's other pages, because which explainer is off, and why, is the run's
 * answer and not the prose's.
 */
function explainerLines(node, context, explainer) {
  if (explainer.off) return [explainerLine(explainer)];
  const writer = agentCall(EXPLAINER_WRITER, node, context);
  // On the Antigravity CLI a direct step prints no wait line of its own, so the writer's line carries it.
  const wait = onAgy() ? `. ${AGY_WAIT_FIRST}` : '';
  return [
    explainerLine(explainer),
    `explainer writer: ${writer.text} — the call that writes the page, as the \`${EXPLAINER_ROW}\` row says; its prompt carries the step's run-context and this check script as check_script${wait}`,
    ...writer.stop,
    `- check_script: ${slashPath(CHECK_EXPLAINER)}`,
    ...answersLines(node, context),
  ];
}

/**
 * The `- answers:` line of an explainer to write: the options of the gate the
 * step feeds as `[{label, outcome}]`, in the order the pickers list them
 * (continue, revise, stop), each label as the definition gives it and each
 * outcome as the checkpoint states it — where the run ends or waits, and the
 * parent a stop also ends, read as the gate brief reads them — with no reason,
 * which is unknown before the step closes. Of several gates fed, the first in
 * graph order whose guard does not read false on the run's inputs; none when
 * the step feeds no gate.
 */
function answersLines(node, context) {
  const fed = gatesFed(node, context).find(each => {
    const when = context.byId.get(each.id)?.when;
    if (typeof when !== 'string') return true;
    const read = evaluate(when, context);
    return !read.ok || read.value;
  });
  if (!fed) return [];
  const options = context.byId.get(fed.id).options;
  const display = context.display ?? {};
  const rank = { continue: 0, revise: 1, stop: 2 };
  // The facts the checkpoint's own default sentences read, found as the gate
  // brief finds them: the parent a stop also ends, and where each continue
  // leads once the gate has completed. The checkpoint is asked only once every
  // step it needs has ended, so each one not ended yet — this step and any
  // other still pending — reads as completed.
  const parent = parentOf(context.doc, context.runDir)?.name ?? null;
  const done = {};
  for (const id of new Set([node, ...needsClosure(fed.id, context.byId)])) {
    const entry = entryOf(context.recorded, id);
    if (!NODE_ENDED.has(entry.status)) done[id] = { ...entry, status: 'completed' };
  }
  const facts = (id, effect) => {
    if (effect === 'stop') return { parent };
    if (effect !== 'continue') return {};
    const recorded = { ...context.recorded, ...done };
    const sets = isPlainObject(options[id]) && isPlainObject(options[id].sets) ? options[id].sets : null;
    const way = walk({ graph: { nodes: [...context.byId.values()] }, recorded, gate: fed.id, inputs: context.inputs, defaults: context.defaults, sets });
    if (!way.ok) return { parent };
    const waiting = way.next === null && (way.waiting ?? []).length > 0;
    return { end: way.next === null && !waiting, waiting, parent };
  };
  const answers = Object.entries(options)
    .map(([id, option], at) => ({ id, effect: effectOf(option), at }))
    .filter(each => Object.hasOwn(rank, each.effect))
    .sort((left, right) => rank[left.effect] - rank[right.effect] || left.at - right.at)
    .map(({ id, effect }) => ({ label: labelOf(display.option_labels, fed.id, id), outcome: optionOutcome(display, fed.id, id, effect, facts(id, effect)) }));
  return answers.length ? [`- answers: ${JSON.stringify(answers)}`] : [];
}

/** Every node `gate` needs, directly or through another need. */
function needsClosure(gate, byId) {
  const seen = new Set();
  const queue = [...(Array.isArray(byId.get(gate)?.needs) ? byId.get(gate).needs : [])];
  while (queue.length) {
    const id = queue.shift();
    if (seen.has(id)) continue;
    seen.add(id);
    const need = byId.get(id)?.needs;
    queue.push(...(Array.isArray(need) ? need : []));
  }
  return seen;
}

/** The agent that writes an explainer page, and the row that says how a step runs it. */
const EXPLAINER_WRITER = 'explainer-writer';
const EXPLAINER_ROW = 'writes an explainer';

/** The explainer check, beside the style guide in the orchestrator framework. */
const CHECK_EXPLAINER = fileURLToPath(new URL('../../../orchestrator-framework/scripts/check-explainer.mjs', import.meta.url));

/**
 * The `delegates:` line: the agents a `direct:` step's brief declares, each
 * dispatched rather than done in the session. Printed whole, because a step
 * run inline from its section reads the delegate's work as its own to do.
 */
function delegatesLine(node) {
  return 'delegates: dispatch each agent below through the Task tool, on the model and effort beside it, whatever the size of the project or the task — never do its work in this session. '
    + `The closing write lists each in "delegated" and is refused without it — each prompt carries run-context --node=${node} pasted unedited`;
}

/**
 * An agent as the Task tool takes it: a built-in agent type bare, another
 * plugin's name kept, and a bare name or one under this plugin's prefix
 * under this plugin's — a definition is not rewritten by the Copilot build,
 * so a name under this plugin's own prefix reaches the build as written.
 */
function dispatchName(agent) {
  if (BUILT_IN_AGENTS.includes(agent)) return agent;
  const at = agent.indexOf(':');
  if (at < 0 || agent.slice(0, at) === OWN_PLUGIN) return `${shippedPluginName()}:${agent.slice(at + 1)}`;
  return agent;
}

/** The name this plugin is registered under, the same on every host. */
const OWN_PLUGIN = 'maister';

/**
 * Whether this copy of the plugin is Codex's build. The lines that dispatch an
 * agent read it: there they print Codex's call, on any other build the call of
 * the host it ships for. A run's recorded host does not change them, so a run
 * resumed under another host's build prints that host's calls.
 */
function onCodex() {
  return shippedHost() === 'codex';
}

/** Whether this copy of the plugin is opencode's build: its dispatch lines name the subagent tool. */
function onOpencode() {
  return shippedHost() === 'opencode';
}

/**
 * Whether this copy of the plugin is the Antigravity CLI's build, whose lines
 * dispatch an agent through invoke_subagent by its bare name, as onCodex
 * decides Codex's.
 */
function onAgy() {
  return shippedHost() === 'agy';
}

/**
 * An agent as the Antigravity CLI's invoke_subagent takes it in `TypeName`:
 * its name without this plugin's prefix (another plugin's kept as written),
 * and `Explore` as the CLI's built-in `research`, its read-and-search type.
 */
function agyType(agent) {
  const at = agent.indexOf(':');
  const name = at >= 0 && agent.slice(0, at) === OWN_PLUGIN ? agent.slice(at + 1) : agent;
  return name === 'Explore' ? 'research' : name;
}

/** The first line of every agent prompt on the Antigravity CLI, quoted: this tree's plugin root. */
function agyRootLine() {
  return `"Maister plugin root: ${slashPath(pluginRoot())}"`;
}

/**
 * The wait line on the Antigravity CLI, under the `runs:` line of an `agent:`
 * step and in the `delegates:` line; the explainer writer's line carries its
 * first sentence.
 */
const AGY_WAIT_FIRST = 'invoke_subagent returns at once: end your turn and wait for each agent\'s message before you read what it writes or send the step\'s closing write.';
const AGY_WAIT = `${AGY_WAIT_FIRST} A notice that an agent went idle is not its result: ask it for its result with send_message and wait again.`;

/** A `direct:` step's `delegates:` line on the Antigravity CLI's build. */
const AGY_DELEGATES = node => 'delegates: dispatch each agent below through invoke_subagent with the TypeName beside it, on the model beside it, '
  + 'whatever the size of the project or the task — never do its work in this session. '
  + 'The closing write lists each in "delegated" and is refused without it — "delegated" lists each by the name before the parenthesis; '
  + `each prompt opens ${agyRootLine()}, then carries run-context --node=${node} pasted unedited. ${AGY_WAIT}`;

/**
 * An agent as a line that dispatches it prints it, with its model and effort:
 * on the Codex build the agent through spawn_agent, pointed at its
 * definition (`codexCall`), on the Antigravity CLI's through invoke_subagent
 * by its bare name, on opencode's through the subagent tool (`opencodeCall`),
 * on any other build its dispatch name. `stop` holds
 * the lines that go directly under the line.
 */
function agentCall(agent, node, context) {
  if (onAgy()) return { text: `${agyType(agent)} through invoke_subagent, ${modelText(agent, node, context.doc)}`, stop: [] };
  if (onOpencode()) {
    const call = opencodeCall(agent, node, context);
    return { text: `${call.name} through the subagent tool, ${call.delegate}`, stop: call.stop };
  }
  if (!onCodex()) return { text: `${dispatchName(agent)}, ${modelText(agent, node, context.doc)}`, stop: [] };
  const call = codexCall(agent, node, context);
  return { text: `${call.name} through spawn_agent, ${call.delegate}`, stop: call.stop };
}

/**
 * The parts of an agent's lines on the Codex build, from the one
 * place that says how an agent is dispatched there (`codexAgent`): `name`,
 * `runs` for an `agent:` step's line, `delegate` for a delegate's, and `stop`
 * — for an agent that is no built-in type and has no definition file, the
 * line that stops the step, its warning added to the brief's once. Its
 * model is resolved for `resolvedAs`, the name the line on another host
 * resolves it by.
 */
function codexCall(agent, node, context, resolvedAs = agent) {
  const { name, builtIn, definition } = codexAgent(agent, context.root);
  const model = modelText(resolvedAs, node, context.doc);
  if (definition !== null) {
    return { name, runs: `spawn_agent with no agent type, definition ${definition}, ${model}`, delegate: `definition ${definition}, ${model}`, stop: [] };
  }
  if (builtIn) {
    return { name, runs: `spawn_agent with no agent type and no definition: task_name ${codexTaskName(name)}, the prompt alone, ${model}`, delegate: `no definition: task_name ${codexTaskName(name)}, the prompt alone, ${model}`, stop: [] };
  }
  if (!context.undefinedAgents.has(name)) {
    context.undefinedAgents.add(name);
    context.warnings.push(`node-brief-agent-undefined: ${name} ${UNDEFINED_AGENT}; on Codex an agent is dispatched by its definition`);
  }
  return {
    name,
    runs: `spawn_agent with no agent type, definition not found, ${model}`,
    delegate: `definition not found, ${model}`,
    stop: [`stop: ${name} has no definition file to point a subagent at — do not dispatch it and do not do its work here; stop this step and report the missing agent`],
  };
}

/**
 * The parts of an agent's lines on the opencode build, beside `codexCall`, from
 * the one place that says where a definition is (`codexAgent`) and how the call
 * reads (`opencodeSubagent`): `name`, `runs`, `delegate` and `stop`, as the
 * Codex parts. Explore goes as `explore` with the prompt alone, any other
 * built-in type or an agent with a definition as `general`. The model is
 * resolved for `resolvedAs`; no effort is printed.
 */
function opencodeCall(agent, node, context, resolvedAs = agent) {
  const { name, builtIn, definition } = codexAgent(agent, context.root);
  const model = modelText(resolvedAs, node, context.doc);
  const call = opencodeSubagent(name, definition, builtIn);
  const end = 'then end the turn: the reply arrives as a later message';
  if (definition === null && !builtIn) {
    if (!context.undefinedAgents.has(name)) {
      context.undefinedAgents.add(name);
      context.warnings.push(`node-brief-agent-undefined: ${name} ${UNDEFINED_AGENT}; on opencode an agent is dispatched by its definition`);
    }
    return {
      name,
      runs: `subagent tool, definition not found, ${model}`,
      delegate: `definition not found, ${model}`,
      stop: [`stop: ${name} has no definition file to point a subagent at — do not dispatch it and do not do its work here; stop this step and report the missing agent`],
    };
  }
  const text = `subagent tool with agent ${call.agent}, description "${call.description}", ${call.prompt}, ${model}; ${end}`;
  return { name, runs: text, delegate: text.replace(/^subagent tool with /, ''), stop: [] };
}

/** A `direct:` step's `delegates:` line on the opencode build. */
const OPENCODE_DELEGATES = node => 'delegates: dispatch each agent below through the subagent tool, pointed at the definition beside it, on the model beside it, '
  + 'whatever the size of the project or the task — never do its work in this session. '
  + `The closing write lists each in "delegated" and is refused without it — each prompt carries run-context --node=${node} pasted unedited`;

/** A `direct:` step's `delegates:` line on the Codex build. */
const CODEX_DELEGATES = node => 'delegates: dispatch each agent below through spawn_agent, pointed at the definition beside it, on the model and effort beside it, '
  + 'whatever the size of the project or the task — never do its work in this session. '
  + `The closing write lists each in "delegated" and is refused without it — each prompt carries run-context --node=${node} pasted unedited`;

/** A declared value's placeholder: its literal alternatives, or the kind of string it takes. */
function placeholderOf(type) {
  if (type === 'bool') return 'true|false';
  if (isPlainObject(type) && Array.isArray(type.enum)) return `"${type.enum.join('|')}"`;
  return `"<${typeof type === 'string' ? type : 'value'}>"`;
}

/**
 * `when: <guard> — now <true | false | not yet decidable>`, by `gate-brief`'s
 * rule. A guard that cannot be read because a gate recorded `completed` holds
 * no value for it, with no answer of its current attempt in the gate's summary
 * (`currentAnswer`), is not waiting on
 * anything: the answer was recorded where nothing reads it, or not at all. The
 * line then names the gate and the write that records its answer, which is
 * what settles the guard.
 */
function whenLine(when, { byId, recorded, status, inputs, defaults, doc }) {
  const read = evaluate(when, { byId, recorded, status, inputs, defaults });
  if (read.ok) return `when: ${when} — now ${String(read.value)}`;
  const gate = read.unanswered;
  const summaries = isPlainObject(doc?.node_summaries) ? doc.node_summaries : {};
  const summary = typeof gate === 'string' && Object.hasOwn(summaries, gate) && isPlainObject(summaries[gate]) ? summaries[gate] : {};
  if (typeof gate !== 'string' || currentAnswer(summary.decisions) !== null) return `when: ${when} — now not yet decidable`;
  return `when: ${when} — now not yet decidable: ${gate} is recorded completed with no answer, so it holds no value. `
    + `Record its answer through write-state — ${answerPatch(gate)} — and brief this node again`;
}

/**
 * One line per declared artifact: the path repository-root-relative, the page
 * it owes when HTML output is on, and the reason `brief:` gives when it may be
 * absent. Returns `{lines, pages}`, `pages` the markdown of each document the
 * engine draws a page for: absolute, and placed as any path is where it cannot
 * be (a sub-run's not yet recorded).
 */
function writeLines(node, resolved, entry, brief, context, sources) {
  const artifacts = isPlainObject(resolved.outputs?.artifacts) ? resolved.outputs.artifacts : {};
  if (!Object.keys(artifacts).length) return { lines: [], pages: [] };
  const owing = htmlOutput(context.doc) && sources ? companionsOfRun(context.doc, context.runDir, sources) : null;
  const owed = new Map(owing ? owedCompanions(owing, node).map(each => [each.key, each.html]) : []);
  const absent = isPlainObject(brief.absent) ? brief.absent : {};
  const where = artifactBase(resolved, entry, context);
  const pages = [];
  const lines = Object.entries(artifacts).map(([key, declared]) => {
    let line = `- ${key}: ${placed(declared, where)}`;
    if (owed.has(key)) {
      line += ` — ${OWED} ${pageOf(declared, owed.get(key), where)}`;
      pages.push(where.base === undefined ? placed(declared, where) : path.resolve(context.root, placed(declared, where)));
    }
    if (Object.hasOwn(absent, key)) line += ` — may be absent: ${absent[key]} Not written, its reason goes on the summary: absent: {${key}: <why>}`;
    return line;
  });
  return { lines, pages };
}

/**
 * Where a node's declared paths are joined: the run's task directory,
 * repository-root-relative; a child's recorded `task_path` for a `workflow:`
 * node, or null before it is recorded; nothing for a `dir:` node, whose paths
 * are the member repository's.
 */
function artifactBase(resolved, entry, context) {
  if (typeof resolved.dir === 'string' && resolved.dir !== '') return { literal: true };
  if (typeof resolved.uses === 'string' && resolved.uses.startsWith('workflow:')) {
    const taskPath = isPlainObject(entry.values) ? entry.values.task_path : undefined;
    return typeof taskPath === 'string' && taskPath !== '' ? { base: taskPath } : { child: true };
  }
  return { base: taskPathOf(context) };
}

/** The owed page by its file name when it sits beside its markdown, else placed as any path is. */
function pageOf(declared, html, where) {
  const beside = typeof declared === 'string' && typeof html === 'string'
    && path.posix.dirname(declared) === path.posix.dirname(html) && !html.includes('${');
  return beside ? `${path.posix.basename(html)} beside it` : placed(html, where);
}

function placed(declared, where) {
  if (typeof declared !== 'string' || declared.includes('${') || where.literal) return String(declared);
  if (where.child) return `${declared} (in the sub-run's task directory)`;
  return path.posix.join(where.base, declared);
}

/** The run's task directory, repository-root-relative, spelled with `/`. */
function taskPathOf({ doc, runDir, root }) {
  const recorded = isPlainObject(doc.orchestrator) ? doc.orchestrator.task_path : undefined;
  const dir = typeof recorded === 'string' && recorded.trim() !== '' && !/[\r\n]/.test(recorded)
    ? path.resolve(root, recorded)
    : runDir;
  return path.relative(root, dir).split(path.sep).join('/');
}

function typeText(type) {
  if (isPlainObject(type) && Array.isArray(type.enum)) return `enum: ${type.enum.join(', ')}`;
  return typeof type === 'string' ? type : JSON.stringify(type);
}

/**
 * `asks (<driver>): <ids>` for the question ids the node's section declares;
 * when nobody can be asked, the same ids and a pointer at the Without line of
 * each, which states the default that stands in. Asked in session on a
 * Copilot or a Codex tree, an `ask with:` line follows, naming the command
 * that turns the node's set into the question tool's call.
 */
function askLines(origin, resolved, context, node) {
  const { doc, state, runDir } = context;
  const ids = origin === null ? [] : declaredQuestionIds(origin, sectionNameOf(resolved));
  if (!ids.length) return [];
  const clarifications = declaredClarificationIds(origin, sectionNameOf(resolved));
  const families = [...familyLines(context, ids, node), ...readerLines(context, ids, clarifications, node)];
  if (questionSets(doc)) return [`asks (question sets): ${ids.join(', ')}${asksTail('When a question suspends')}`, ...families, ...technicalLine(node, context), ...parentChoiceLines(context)];
  if (!canAsk(doc)) return [`asks (nobody can be asked): ${ids.join(', ')} — the Without line of each applies${asksTail('When nobody can be asked')}`, ...families];
  const lines = [`asks (in session): ${ids.join(', ')}${asksTail('In-node questions')}`, ...families];
  if (shippedHost() !== 'claude') lines.push(askWithLine(state, runDir, node, shippedHost()));
  return [...lines, ...parentChoiceLines(context)];
}

/**
 * The product choices still open in the run that started this one, for a step
 * that can ask: each with the id under which an answer settles it there too.
 */
function parentChoiceLines({ doc, runDir }) {
  const open = openInParent(doc, runDir);
  if (open.length === 0) return [];
  return [
    ...open.map(({ choice, question, ways, state }) => `open in the parent run: "${question}"`
      + ` — ways: ${ways.map(wayInFull).join('; ')}`
      + `${state === 'left-open' ? ' — the person went past it, so ask it only if this step needs the answer' : ''} — id: ${choice}`),
    "to ask one of these: give the question that id and ask it word for word with these ways; the person's answer settles it in the parent run too when it is exactly one of them. A question in other words, or any other answer, settles nothing there, and the parent asks it again. Nothing here has to be asked",
  ];
}

/**
 * The asks line's tail: the section of the in-node questions reference a node
 * prints before it asks, or defaults, its first question — the file's opening
 * in session, else the section for the driver — never the whole file, which is
 * longer than a shell output holds.
 */
const asksTail = section => ` — before the first, print reference --at='references/in-node-questions.md § ${section}'`;

/**
 * One `families (<id>): <name> — <description>; …` line per declared id whose
 * row offers a proposal a choice, when the run's policy classes questions and
 * is the one the freeze recorded: under any other policy the classing write
 * classes nothing, so there is nothing to propose. A family below the first is
 * marked as needing the reader's agreement, and a line that offers one ends
 * with the reader's call — its dispatch name, model and effort, as the
 * `explainer writer:` line prints the writer's, and the words that keep a
 * question from being lowered (`CHOICE_WORDS`); a line with none ends as it
 * always did.
 */
function familyLines(context, ids, node) {
  const { doc } = context;
  const orchestrator = isPlainObject(doc.orchestrator) ? doc.orchestrator : {};
  if (orchestrator.classes_questions !== true) return [];
  const { policy, hash } = loadPolicy();
  if (orchestrator.policy_hash !== hash) return [];
  const workflow = typeof doc.workflow?.name === 'string' ? doc.workflow.name : null;
  return ids.flatMap(id => {
    const offered = questionFamilies({ policy, workflow, id, declaredIds: ids });
    if (offered.length < 2) return [];
    const list = offered.map(({ name, description, lower }) => `${name} — ${oneLine(description)}${lower ? ' (needs the reader\'s agreement)' : ''}`).join('; ');
    const call = offered.some(({ lower }) => lower) ? agentCall(QUESTION_READER, node, context) : null;
    const reader = call !== null
      ? ` — a family marked as needing the reader's agreement is taken only with the verdict of ${call.text}; never for a question worded as a choice (${CHOICE_WORDS.map(word => `"${word}"`).join(', ')})`
      : '';
    return [`families (${id}): ${list}${reader}`, ...(call?.stop ?? [])];
  });
}

/**
 * One `reader (<id>):` line per declared id its prose marks as a clarification
 * that the run could settle as a fact: one whose row lists — or, with no row,
 * whose unknown family is — a family of a class within what the autonomy
 * ceiling settles, under the policy the freeze recorded. Such a question is
 * settled only with the reader's agreement, so the line names the reader's
 * call and says to dispatch it for each question the node sends that the run
 * may settle; without one, the question is asked.
 */
function readerLines(context, ids, clarifications, node) {
  const { doc } = context;
  const orchestrator = isPlainObject(doc.orchestrator) ? doc.orchestrator : {};
  if (orchestrator.classes_questions !== true || !clarifications.length) return [];
  const { policy, hash } = loadPolicy();
  if (orchestrator.policy_hash !== hash) return [];
  const settles = ceilingOf({ options: orchestrator.options, policy })?.settles ?? null;
  if (settles === null) return [];
  const workflow = typeof doc.workflow?.name === 'string' ? doc.workflow.name : null;
  const families = isPlainObject(policy.families) ? policy.families : {};
  const settled = name => Object.hasOwn(families, name) && CLASSES.indexOf(families[name].class) <= CLASSES.indexOf(settles)
    && !(Array.isArray(families[name].floor) && families[name].floor.length > 0);
  return clarifications.filter(id => ids.includes(id)).flatMap(id => {
    const offered = questionFamilies({ policy, workflow, id, declaredIds: ids }).map(each => each.name);
    const names = offered.length ? offered : typeof policy.unknown_family === 'string' ? [policy.unknown_family] : [];
    if (!names.some(settled)) return [];
    const call = agentCall(QUESTION_READER, node, context);
    return [`reader (${id}): a clarification is settled as a fact only with the verdict of ${call.text} — `
      + 'dispatch it for each question of the set the run may settle, copy its verdict on as reader, and send none you could not get: the question is then asked', ...call.stop];
  });
}

/**
 * The `technical:` line, printed where a question's addressee routes it — a
 * driver that carries question sets: the mark is kept only with the second
 * reader's agreement, so the line names the reader's call as the `families`
 * line does, and where the rule is written.
 */
function technicalLine(node, context) {
  const call = agentCall(QUESTION_READER, node, context);
  return [`technical: a question marked addressee: technical goes to the step's technical person only with the verdict of ${call.text} — `
    + 'dispatch it for each marked question, copy its verdict on as reader, and send none you could not get: the question then goes to the step\'s person '
    + "(print reference --at='references/in-node-questions.md § A technical choice')", ...call.stop];
}

/** The agent whose verdict a proposal below a row's first family needs. */
const QUESTION_READER = 'question-reader';

/**
 * The `ask with:` line: the patch file the set is written to and the
 * `gate-brief` call whose whole output is the question tool's arguments, by
 * the host this tree ships for. On Codex a call holds three questions at most,
 * so the line says how a set is paged; the Antigravity CLI's takes any number.
 */
function askWithLine(state, runDir, node, host) {
  const patch = shellPath(path.join(runDir, '.state-patch.json'));
  const call = `node ${shellPath(ENGINE)} gate-brief --state=${shellPath(state)} --node=${node} --ask --patch-file=${patch}`;
  if (host === 'codex') {
    return `ask with: write each question set to ${patch} as the in-node questions reference shapes it — at most three questions a page, a multi-select alone on its page with at most three of its options — then run ${call} once a page and pass the request_user_input call it prints whole, as printed — never compose the call yourself`;
  }
  if (host === 'agy') {
    return `ask with: write each question set to ${patch} as the in-node questions reference shapes it, then run ${call} and pass the ask_question call it prints whole, as printed — never compose the call yourself`;
  }
  if (host === 'opencode') {
    return `ask with: write each question set to ${patch} as the in-node questions reference shapes it, then run ${call} and pass the question tool call it prints whole, as printed — never compose the call yourself`;
  }
  return `ask with: write each question set to ${patch} as the in-node questions reference shapes it, then run ${call} and pass the question it prints to the question tool whole, its requestedSchema's type and required included — never compose the form yourself`;
}

/**
 * Each gate the step feeds — whose closing nodes, by `closingCandidates`
 * (the validator's `closedBy`), hold it — with its continue and revise
 * options, in graph order.
 */
function gatesFed(node, { byId, recorded }) {
  const fed = [];
  for (const each of byId.values()) {
    if (each.type !== 'gate' || !closingCandidates(recorded, byId, each.id).direct.includes(node)) continue;
    const options = isPlainObject(each.options) ? Object.entries(each.options) : [];
    fed.push({
      id: each.id,
      continues: options.filter(([, option]) => effectOf(option) === 'continue').map(([id]) => id),
      revises: options.filter(([, option]) => effectOf(option) === 'revise').map(([id, option]) => `${id} → ${option.reruns}`),
    });
  }
  return fed;
}

/**
 * The `gate families (<gate>): <name> — <description>; …` line of each gate in
 * `fed` whose policy row offers a proposal a choice (`gateFamilies`), by gate
 * id: only under the policy the freeze recorded, since under any other the
 * gate is classed by nothing and there is nothing to propose.
 */
function gateFamilyLines({ doc, runDir }, fed) {
  const lines = new Map();
  if (!fed.length) return lines;
  const { policy, hash } = loadPolicy();
  if (!isPlainObject(doc.orchestrator) || doc.orchestrator.policy_hash !== hash) return lines;
  const workflow = policyWorkflowOf(doc, runDir);
  for (const { id } of fed) {
    const offered = gateFamilies({ policy, workflow, id });
    if (offered.length < 2) continue;
    const list = offered.map(({ name, description }) => `${name} — ${oneLine(description)}`).join('; ');
    lines.set(id, [`gate families (${id}): ${list} — the first applies unless the summary's ${GATE_FAMILY} names another`]);
  }
  return lines;
}

function feedLine({ id, continues, revises }) {
  return `feeds: ${id} — continues: ${continues.join(', ')}${revises.length ? `; revise: ${revises.join(', ')}` : ''}`;
}

/** Whether a recorded revise names the step now: the open revise, applied, re-runs this node. */
function revisedNow(doc, node) {
  const open = openRevision(doc);
  return open !== null && open.applied && open.reruns === node;
}

/**
 * What the person asked this step to change, one `asked:` line per line of
 * their note, and the `replies:` line saying how each is answered; none unless
 * a change being worked on names this step. A checkpoint's lines come before
 * those of a change to the step's question set.
 */
function askedLines(node, doc) {
  const changes = changesAskedOf(doc, node);
  if (changes.length === 0) return [];
  const lines = numberedLines(changes);
  const when = setChangeOf(doc, node) === null ? 'on the closing write' : 'before you ask again, or on the closing write when you do not';
  return [
    ...lines.map(({ number, text }) => `asked: ${number}. ${text}`),
    `replies: record node_summaries.${node}.${REPLIES} ${when}, one entry for ${lines.length === 1 ? 'the line' : `each of the ${lines.length} lines`} above: `
      + `{"line": 1, "result": "done", "reason": "The plan now has three groups instead of five."}; result is ${CHANGE_RESULTS.join(', ')}, each with a "reason" of at most ${CHANGE_REASON_MAX} characters: for done what is different now, in one plain sentence, else why not; `
      + 'a line another step must do is not_done with that reason; when a result changes before the step closes, send that line again under the same number',
    ...settledLines(node, doc),
  ];
}

/**
 * The points left for this step, and for the run by the parent that started it
 * until a step of this run speaks to them, with how to say what became of each.
 */
function leftLines(node, { doc, runDir }) {
  const own = leftFor(doc, node);
  const parents = leftByParent(doc, runDir).filter(risk => lastReading(doc, risk, { but: node }) === null);
  if (own.length + parents.length === 0) return [];
  const shown = risk => `"${risk.risk}"${risk.point === undefined ? '' : ` (${risk.point})`}`;
  return [
    ...own.map(risk => `left for this step: ${shown(risk)}`),
    ...parents.map(risk => `left for this run: ${shown(risk)}`),
    `${parents.length ? 'say what became of each once this step knows it' : 'say what became of each'}: send it in node_summaries.${node}.risks${[...own, ...parents].some(risk => risk.point) ? ' under its point name' : ''}, as resolved with what settled it as the change, or as open, followup or tradeoff`,
  ];
}

/**
 * What is left of a change the person asked at a checkpoint and an earlier step
 * did not finish, for a step on the way back there, or after it when the person
 * went on with the line unfinished: one `unfinished:` line per
 * line of the note not done yet, and how this step replies when it does the rest.
 */
function unfinishedText(node, doc, builds) {
  const lines = unfinishedLines(doc, node, () => builds);
  if (lines.length === 0) return [];
  const why = ({ reason }) => (reason ? `: ${reason}` : '');
  const so = last => (last === null ? 'no reply yet' : `${last.reply.result}, by ${last.by}${why(last.reply)}`);
  // A step sent back does not remember what it said, and its silence would leave that reply out of date.
  const but = other => {
    if (other === null) return '';
    const said = `; ${other.by} said ${other.reply.result}${other.again ? ' before it ran again' : ' since'}${why(other.reply)}`;
    return other.again && other.by === node ? `${said}${/[.!?]$/.test(said) ? '' : '.'} Reply again if that still holds` : said;
  };
  // Two changes may each have a line 1: each is then named with its checkpoint, which its reply carries.
  const several = new Set(lines.map(({ gate }) => gate)).size > 1;
  return [
    ...lines.map(({ number, text, last, other, gate }) => `unfinished${several ? ` (${gate})` : ''}: ${number}. ${text} — ${so(last)}${but(other)}`),
    `replies: when this step does the rest of a line above, add node_summaries.${node}.${REPLIES} on the closing write: `
      + `${JSON.stringify({ line: lines[0].number, gate: lines[0].gate, result: 'done', reason: '<what is different now>' })}; a line it does not touch gets no reply`,
  ];
}

/**
 * The record of a choice the person's note settles, ready to send, for each
 * choice still open: whole for the first, then what differs for each other.
 * With two changes there is one whole record for each, naming its lines, since
 * an answer is held to the change whose note gives it.
 */
function settledLines(node, doc) {
  const [first, ...others] = choicesToSettle(doc, node);
  if (first === undefined) return [];
  return [
    `settled in the note: only when a line above names the answer to an open choice, add its record to node_summaries.${node}.decisions on the closing write, `
      + `${ANSWER_BLANK} replaced by the note's own words for it and the rest as printed; for a choice the note does not answer send none, and it stays open`,
    ...recordLines(node, doc, first),
    ...others.map(({ choice, question }) => `or with: ${JSON.stringify({ question_id: choice, question })}`),
  ];
}

function recordLines(node, doc, choice) {
  const changes = changesAskedOf(doc, node);
  const lines = numberedLines(changes);
  const proving = changes.filter(mayAnswer);
  return proving.map(change => {
    const own = lines.filter(each => each.change === change).map(each => each.number);
    const whose = proving.length === 1 ? '' : own.length === 1 ? ` for line ${own[0]}` : ` for lines ${own[0]} to ${own.at(-1)}`;
    return `record${whose}: ${JSON.stringify(noteRecord(doc, node, choice, change))}`;
  });
}

/** What the write that records a change to `node`'s question set prints of it: the brief's own lines, read from the state it left. */
export function changeLines({ state, node }) {
  return askedLines(node, parse(fs.readFileSync(state, 'utf8')));
}

function effectOf(option) {
  return isPlainObject(option) ? option.effect : option;
}

function rerunsOf(node) {
  if (node.type !== 'gate' || !isPlainObject(node.options)) return [];
  return Object.values(node.options).filter(option => isPlainObject(option) && typeof option.reruns === 'string').map(option => option.reruns);
}

/**
 * `see: <guide> § <heading>` for each shared section of the guide — an H2
 * that is not a node's — the slice names in italics.
 */
function seeLines(section) {
  const shared = [];
  for (const row of guideRows(fs.readFileSync(section.companion, 'utf8'))) {
    if (row.level !== 2) continue;
    const match = /^##\s+([^`\s](?:.*\S)?)\s*$/.exec(row.text);
    if (match) shared.push(match[1]);
  }
  return shared.filter(heading => section.text.includes(`*${heading}*`)).map(heading => `see: ${section.companion} § ${heading}`);
}

// ---------------------------------------------------------------------------
// a gate (NB-8)
// ---------------------------------------------------------------------------

function gateLines({ node, title, resolved, context, convention, rules }) {
  const lines = [`## Gate: ${node} — ${title}`];
  if (resolved && typeof resolved.when === 'string') lines.push(whenLine(resolved.when, context));
  const closes = closingCandidates(context.recorded, context.byId, node).direct;
  if (closes.length) lines.push(`closes: ${closes.join(', ')}`);
  if (resolved && isPlainObject(resolved.options)) {
    lines.push(`options: ${Object.entries(resolved.options).map(([id, option]) => {
      const effect = effectOf(option);
      return `${id} (${effect === 'revise' ? `revise → ${option.reruns}` : effect})`;
    }).join(', ')}`);
  }
  const held = heldLine(resolved, context);
  if (held) lines.push(held);
  lines.push(...convention(['gate']), `rules: ${rules}`);
  return lines;
}

/**
 * The `held:` line at a gate the held rule asks while choices wait for
 * approval: an unguarded gate, or one whose guard reads a step's value. A gate
 * guarded only by inputs or other gates' values is still skipped by its guard,
 * so it prints none.
 */
function heldLine(resolved, { doc, byId }) {
  const count = outstandingHeld(doc).length;
  if (!count || resolved === null) return null;
  if (typeof resolved.when === 'string' && !guardReadsTask(resolved, nodeKindIn(byId))) return null;
  const choices = count === 1 ? '1 choice waits' : `${count} choices wait`;
  return `held: ${choices} for approval — asked whatever its guard reads; its continue approves ${count === 1 ? 'it' : 'them'}`;
}

// ---------------------------------------------------------------------------
// the guide
// ---------------------------------------------------------------------------

/** The definition, overlays and profile the run froze (`sourcesOf`), or null when they cannot be read. */
function sourcesRead(workflow, runDir) {
  try {
    return sourcesOf(workflow, runDir);
  } catch {
    return null;
  }
}

/**
 * The file a node's section is found beside: the overlay that added it — the
 * last layer to add it, a profile's addition included — or the base
 * definition. Null when the sources cannot be read.
 */
function originOf(sources, node) {
  if (!sources.definition?.file) return null;
  let origin = sources.definition.file;
  for (const overlay of sources.overlays) {
    const doc = isPlainObject(overlay.doc) ? overlay.doc : {};
    const profile = sources.profile !== null && isPlainObject(doc.profiles) ? doc.profiles[sources.profile] : null;
    for (const body of [doc, profile]) {
      if (isPlainObject(body) && isPlainObject(body.add) && Object.hasOwn(body.add, node)) origin = overlay.file;
    }
  }
  return origin;
}

/**
 * A section as the brief prints it: the picker passages dropped by `readerRows`
 * — the one strip the template lint reads a section through — leading blank
 * lines gone, and no run of blank lines the drops left behind.
 */
function sliced(text) {
  const kept = [];
  for (const { text: line } of readerRows(guideRows(text))) {
    if (line.trim() === '' && (kept.length === 0 || kept.at(-1).trim() === '')) continue;
    kept.push(line);
  }
  while (kept.length && kept.at(-1).trim() === '') kept.pop();
  return kept.join('\n');
}

// ---------------------------------------------------------------------------
// the conventions table
// ---------------------------------------------------------------------------

/**
 * The rows under `# Node conventions` in `references/node-conventions.md` of the skill beside this module, by
 * their first cell; null when the file, the heading or every row is missing.
 */
function conventionsOf() {
  let text;
  try {
    text = fs.readFileSync(CONVENTIONS_FILE, 'utf8');
  } catch {
    return null;
  }
  const lines = text.split('\n').map(line => line.replace(/\r$/, ''));
  const start = lines.indexOf(CONVENTIONS);
  if (start < 0) return null;
  const rows = new Map();
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('#')) break;
    if (!line.startsWith('|') || /^\|\s*:?-/.test(line)) continue;
    const cells = line.slice(1).replace(/\|\s*$/, '');
    const at = cells.indexOf('|');
    if (at < 0) continue;
    rows.set(cells.slice(0, at).trim(), cells.slice(at + 1).trim());
  }
  rows.delete('Applies to');
  const agentRow = rows.get(SCHEMES.agent.row);
  const tail = typeof agentRow === 'string' ? agentRow.indexOf(CODEX_TAIL) : -1;
  if (tail >= 0) rows.set(CODEX_ROW, `${CODEX_OPENING} ${agentRow.slice(tail)}`);
  if (tail >= 0) rows.set(OPENCODE_ROW, `${OPENCODE_OPENING} ${agentRow.slice(tail)}`);
  return rows.size ? rows : null;
}

/**
 * The convention lines for `keys`: one `convention (<key>): <row>` line per key
 * the table holds that this session has not been shown whole yet — each one it
 * prints is added to `printed` — and one `conventions in force (…)` line naming
 * the ones it has. `shown` null (no session to remember them for) prints every
 * row whole. Without a table, the one pointer line.
 */
function conventionLines(table, keys, shown = null, printed = new Set()) {
  if (table === null) return ['convention: see rules'];
  const present = keys.filter(key => table.has(key));
  const named = shown === null ? [] : present.filter(key => shown.has(key) && !ALWAYS_WHOLE.has(key));
  const whole = present.filter(key => !named.includes(key));
  for (const key of whole) if (!ALWAYS_WHOLE.has(key)) printed.add(key);
  return [
    ...(named.length ? [`${IN_FORCE} (${named.join(', ')}): ${IN_FORCE_TAIL}`] : []),
    ...whole.map(key => `convention (${key}): ${table.get(key)}`),
  ];
}

/** The line that names the rows a session was already shown whole. */
const IN_FORCE = 'conventions in force';
const IN_FORCE_TAIL = 'printed whole by an earlier brief of this session; follow them as printed there, or print them from rules with reference';

// ---------------------------------------------------------------------------
// interpolation (references/grammar.md § 9)
// ---------------------------------------------------------------------------

/**
 * A node's `with:` filled in from the run's state exactly as its brief prints
 * it: `{values, missing}`, `missing` naming each `${…}` reference that found
 * nothing as `{owner, key}`. For `subrun-handoff`, which freezes a child with
 * these values; null when the definition the run froze cannot be re-read.
 */
export function filledWith({ state, node }) {
  const doc = parse(fs.readFileSync(state, 'utf8'));
  const workflow = isPlainObject(doc.workflow) ? doc.workflow : {};
  const recorded = isPlainObject(workflow.nodes) ? workflow.nodes : {};
  const runDir = path.dirname(path.resolve(state));
  const current = reread(doc, workflow, runDir);
  if (current.graph === null) return null;
  const byId = new Map(current.graph.nodes.map(entry => [entry.id, entry]));
  const context = {
    doc,
    state: path.resolve(state),
    runDir,
    root: projectRootOf(runDir),
    recorded,
    byId,
    inputs: inputsOf(doc),
    defaults: current.defaults,
    status: new Map(Object.keys(recorded).filter(id => id !== HELD_APPROVAL).map(id => [id, entryOf(recorded, id).status ?? 'pending'])),
    missing: [],
  };
  const withs = isPlainObject(byId.get(node)?.with) ? byId.get(node).with : {};
  const values = Object.fromEntries(Object.entries(withs).map(([key, value]) => [key, interpolate(value, context)]));
  return { values, missing: context.missing };
}

/**
 * A `with:` value with every `${…}` filled in from state. A reference that is
 * the whole string keeps its type; one inside longer text becomes text, a null
 * empty. A reference that finds nothing yields `MISSING`, printed as
 * `(not recorded yet)` wherever it stands; with a `missing` list in the
 * context, each such reference's owner and key is added to it.
 */
function interpolate(value, context) {
  if (Array.isArray(value)) return value.map(each => interpolate(each, context));
  if (isPlainObject(value)) return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, interpolate(each, context)]));
  if (typeof value !== 'string') return value;
  const whole = WHOLE.exec(value);
  if (whole) return lookup(whole[1], context);
  return value.replace(REFERENCE, (_, reference) => {
    const found = lookup(reference, context);
    return found === MISSING ? NOT_RECORDED : found === null ? '' : typeof found === 'object' ? JSON.stringify(found) : String(found);
  });
}

function lookup(reference, context) {
  const found = recordedValue(reference, context);
  const parts = reference.split('.');
  if (found === MISSING && context.missing && parts.length === 3 && ['values', 'artifacts'].includes(parts[1])) {
    context.missing.push({ owner: parts[0], key: parts[2] });
  }
  return found;
}

function recordedValue(reference, context) {
  const parts = reference.split('.');
  if (parts[0] === 'inputs' && parts.length === 2) {
    if (Object.hasOwn(context.inputs, parts[1])) return context.inputs[parts[1]];
    if (Object.hasOwn(context.defaults, parts[1])) return context.defaults[parts[1]];
    return null;
  }
  if (parts.length !== 3) return MISSING;
  const [owner, kind, key] = parts;
  const entry = entryOf(context.recorded, owner);
  const declared = context.byId.get(owner);
  if (kind === 'values') {
    if (isPlainObject(entry.values) && Object.hasOwn(entry.values, key)) return entry.values[key];
    if (NO_VALUES.has(entry.status)) {
      const type = declared?.outputs?.values?.[key];
      return type === 'bool' || declared?.type === 'gate' ? false : null;
    }
    return MISSING;
  }
  if (kind === 'artifacts') {
    const path_ = isPlainObject(declared?.outputs?.artifacts) ? declared.outputs.artifacts[key] : undefined;
    if (typeof path_ !== 'string') return MISSING;
    const where = artifactBase(declared, entry, context);
    return where.child ? MISSING : placed(path_, where);
  }
  return MISSING;
}

/**
 * A value on one brief line. A string that spans lines — a person's multi-line
 * task text — would spill into the lines below and read as directives, so it
 * is spelled as a JSON string instead, deterministically, and `spansNote` says
 * so; decoded, it is the text exactly as written. Everything else is `shown`.
 */
function shownLine(value) {
  return spansLines(value) ? jsonString(value) : shown(value);
}

function spansLines(value) {
  return typeof value === 'string' && /[\n\r\u2028\u2029]/.test(value);
}

function spansNote(key) {
  return `note: ${key} spans lines, so it is written as a JSON string; pass it on decoded, word for word`;
}

function shown(value) {
  if (value === MISSING) return NOT_RECORDED;
  if (value === null) return 'null';
  if (typeof value === 'object') return JSON.stringify(value, (_, each) => (each === MISSING ? NOT_RECORDED : each));
  return String(value);
}
