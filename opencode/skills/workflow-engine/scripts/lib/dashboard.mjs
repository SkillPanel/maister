/**
 * The dashboard projection: `dashboard-data.js` as a function of state.
 *
 * **The defect this closes.** `dashboard-data.js` used to be written by hand, at
 * seven rewrite moments scattered through a run. A
 * file that is only ever as fresh as the last turn that remembered to rewrite it
 * is a file an operator reads as current and which is routinely hours stale:
 * every phase that ran without a rewrite moment, every turn that was
 * interrupted, and every recovery path left the dashboard describing a run that
 * had already moved on. The fix is not another rewrite moment. It is to stop treating the file as a
 * document somebody maintains and start treating it as a projection: derived
 * from the state file on **every** state write, by the writer, so no turn
 * *between* phases can forget it. The projection is the file's only writer: the
 * implementation and verification phase interiors run for hours under a skill
 * rather than under the engine, and those two skills keep the file current by
 * writing state — the empty patch after each wave, the verification cycle's
 * record after each cycle — never by writing the file.
 *
 * **Write-strict**. The output is exactly one statement —
 * `window.MAISTER_DATA = <strict JSON>;` — with double-quoted keys, no banner
 * comment, no trailing content and one trailing newline. A viewer that has to
 * tolerate a second shape is a viewer with a parser in it, and the two dashboard
 * readers (the shipped `dashboard.html` and the cockpit) both poll this file on a
 * timer. Absence is never an error: a field whose source is missing takes its
 * default — `null`, `[]` or `{}` — and the projection still publishes.
 *
 * **Pure, and the caller writes.** Nothing here imports `node:fs` and nothing
 * here reads a clock: `now` arrives as an argument, hoisted by `state.mjs` out of
 * the same `canonical.stamp()` the state write itself carries, so a write and its
 * projection agree to the second. Every export is a total function of its
 * arguments, following `diagram.mjs`'s `render(resolved)`. That is what makes the
 * output golden-file testable — same state, same bytes, on every
 * platform and at every hour — and it is why this module is separate from the
 * writer that publishes it rather than a section of it: `state.mjs` imports this
 * file, so this file can import nothing of `state.mjs`, exactly the reason
 * `gate-index.mjs` is its own module.
 *
 * Every map keyed from a file this module did not write — node ids, gate ids,
 * icon entries — is built with `Object.create(null)` and read with
 * `Object.hasOwn`. A state file takes arbitrary JSON through the writer, so
 * `__proto__` and `constructor` are reachable keys, and a bracket read against an
 * ordinary object literal answers from the prototype rather than from the file.
 *
 * Zero dependencies, `node:` builtins only, Node >= 20.
 */

import { ICON_HINTS, delegationOf, labelOf as optionLabelOf, titleOf } from './display.mjs';
import * as items from './items.mjs';
import { isChoicesAnswer, runChoices } from './open-choices.mjs';
import { placedArtifacts, whereOf } from './artifact-paths.mjs';
import { HELD_APPROVAL, approvalKey, approvalsOf, frozenIds } from './question-triage.mjs';
import { GROUP_HEADING, duplicateGroups, groupAlternation, groupIdsIn, groupKey, groupValue, sectionBoundaries } from './group-id.mjs';
import { planGroupsOf, plannedWaves } from './planned-waves.mjs';
import { roleOf } from './step-role.mjs';
import { choicesHeld, chosenAt, summaryShown } from './summary-shown.mjs';
import { withAcceptance } from './closing-lines.mjs';
import { leftWords } from './risk-weight.mjs';
import { asShown } from './point-record.mjs';
import { RECORDED, isMarked, isToSettle, lastWords, pointOf, sameMatter, settledWords } from './settled-points.mjs';
import { secondCheckShown, withFirstPoints } from './second-check-shown.mjs';

// ---------------------------------------------------------------------------
// the frozen vocabularies
// ---------------------------------------------------------------------------

/**
 * The seven icon hints a viewer can draw, and the title fallback.
 *
 * Both come from `display.mjs`, the one module every reader that shows a node to
 * a person shares, so the validator, this projection and the gate brief refuse,
 * filter and name nodes from one list and one rule. `display.mjs` imports
 * nothing, so reading it here opens no cycle. `dashboard.html`'s `ICONS` map is
 * still a twin of the list, character for character: the viewer is a static page
 * and imports nothing at all.
 */
export { ICON_HINTS } from './display.mjs';

/**
 * The executor node ids to fall back on when the definition cannot be read.
 *
 * The ids of the three shipped executor nodes (`development.yml` and
 * `performance.yml` name it `implementation`, `migration.yml` names it
 * `execution`; `research.yml` has none). **This is the fallback and never the
 * primary route**, because a frozen list silently excludes every ejected or
 * workspace definition whose executor node is named otherwise — and state alone
 * cannot supply the id, since `NODE_KEYS` does not keep `uses`. So the id is
 * derived from the definition in hand wherever the definition can be read, and
 * this list only covers the case where it cannot.
 */
export const EXECUTOR_FALLBACK = ['implementation', 'execution'];

/**
 * The node-status mirror: eight statuses a node can carry, five a phase can.
 *
 * The same mapping `state.mjs` writes summary statuses through, and the spelling
 * is kept identical on purpose — the 8→5 reduction *is* the projection's
 * translation, so the two have to agree or a node and its phase card disagree
 * about the same moment. It is a twin rather than an import because `state.mjs`
 * imports this module and the reverse edge would close a cycle.
 *
 * `suspended` is absent from the mirror, as it is there: it never occurs in
 * terminal mode. A status with no mirror falls back to `pending` rather than
 * being emitted raw, because the viewer styles exactly these five and an unknown
 * value renders as an unstyled badge nobody can read.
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

/** The mirror's default: a status this module cannot spell is not yet run. */
const STATUS_FALLBACK = 'pending';

/**
 * What a task type may be: the workflow-name charset, because a run's type is
 * the folder its workflow's name made. It is `TARGET_NAME` in `graph.mjs`,
 * spelled again here rather than imported because that module reads the
 * filesystem and this one reads nothing.
 */
const TYPE_NAME = /^[a-z][a-z0-9-]*$/;

/**
 * The severity vocabulary, in its order.
 *
 * All seven are accepted when parsing a severity prefix off a string-form issue,
 * and the reason is asymmetric: a **writer** — this projection included — only
 * ever emits `critical`, `warning` or `info`. The four legacy values are
 * tolerated here only because the input is a *state file*, which real runs wrote by hand over a long enough
 * stretch to carry them, and a reader that refused them would drop an issue that
 * verification genuinely recorded.
 */
export const SEVERITIES = Object.freeze([
  'critical',
  'warning',
  'info',
  'high',
  'medium',
  'low',
  'resolved',
]);

/** The separator a hand-written issue line puts between severity and text. */
const SEVERITY_SEPARATOR = ': ';

/** The severity a string-form issue gets when its prefix names none. */
const SEVERITY_DEFAULT = 'info';

/**
 * An issue id as verification reports number their findings — `W3`, `I10`,
 * `C-2` — followed by the rest of the line.
 */
const ISSUE_ID = /^([A-Z]{1,3}-?\d+)\s+(.+)$/s;

/** A severity word leading the rest, an optional parenthesised qualifier, then `: `. */
const ID_SEVERITY = /^([A-Za-z]+)\s*(?:\(([^)]*)\))?:\s+(.+)$/s;

/**
 * The severity an id's letter stands for when the line names none. Only the
 * three letters the reports use for the three severities a writer emits: any
 * other letter is a numbering this module cannot read, and guessing would turn
 * a numbering into a severity.
 */
const ID_LETTER_SEVERITY = { C: 'critical', W: 'warning', I: 'info' };

/** The two characteristic maps, in the order the projection prefers them. */
const CHARACTERISTIC_KEYS = [
  ['task_context', 'task_characteristics'],
  ['design_context', 'design_characteristics'],
];

// ---------------------------------------------------------------------------
// the renderer
// ---------------------------------------------------------------------------

/**
 * The whole file text for one run.
 *
 * `view` is the plain object `state.mjs` assembles — `{state, display, gates,
 * progress, declared, verifier}` — where `state` is the parsed state document, `display` is the
 * resolved `{icons, titles}` pair `display.mjs` merges from the definition and
 * its overlays, `gates` maps a node id to its parsed request document, and
 * `progress` carries at most one entry keyed by the executor node,
 * `declared` maps a node id to its declared artifact paths by key, and
 * `verifier` is the node that runs the reviews, or null, and `executor` the
 * node that runs the implementation plan, or null, and `place` the run's
 * `{runDir, root}`, absolute, that a summary's artifact paths are placed
 * against — without it the state's `orchestrator.task_path` names the folder.
 * `pages` is the run's pages in its order (`pagesOfRun` in `pages.mjs`), and
 * `waiting` the checkpoint that waits, given where a panel was published or a
 * driver's request waits, and `attempts` maps a gate to the attempts its
 * revises kept, `[{attempt, request, explainers}]` — the closing
 * checkpoint's go to `closing_attempts`, for it is no phase.
 *
 * `generated` is the **first** top-level key: that is what hand-written files
 * already carried, and the cockpit
 * lints `/generated` for a midnight value, so the caller's `now` is a measured
 * stamp rather than a formatted date.
 */
export function render(view, { now }) {
  const source = isPlainObject(view) ? view : {};
  const state = asShown(isPlainObject(source.state) ? source.state : {});
  const display = isPlainObject(source.display) ? source.display : {};
  const icons = isPlainObject(display.icons) ? display.icons : {};
  const titles = isPlainObject(display.titles) ? display.titles : {};
  const labels = isPlainObject(display.option_labels) ? display.option_labels : {};
  const gates = isPlainObject(source.gates) ? source.gates : {};
  const progress = isPlainObject(source.progress) ? source.progress : {};
  const declared = isPlainObject(source.declared) ? source.declared : {};
  const verifier = typeof source.verifier === 'string' ? source.verifier : null;
  const executor = typeof source.executor === 'string' ? source.executor : null;
  const place = isPlainObject(source.place) ? source.place : {};
  const where = whereOf({
    state,
    runDir: typeof place.runDir === 'string' ? place.runDir : null,
    root: typeof place.root === 'string' ? place.root : null,
  });

  const data = {
    generated: now,
    task: taskOf(state),
    characteristics: characteristicsOf(state),
    phases: phasesOf(state, icons, titles, labels, gates, progress, declared, verifier, executor, where, isPlainObject(source.specifications) ? source.specifications : {}),
    verification: verificationOf(state, verifier),
  };
  // The key documents whose HTML page the project's config turned off, by
  // declared path: the page drops their cards and keeps them under their
  // phase. Present only when there are any; a page that predates the key
  // ignores it.
  const off = Array.isArray(source.companionsOff) ? source.companionsOff.filter(each => typeof each === 'string' && each !== '') : [];
  if (off.length) data.companions_off = off;
  // Additive: the run's pages in its order, for the documents card and the
  // pages menu; present whenever the caller lists them.
  if (Array.isArray(source.pages)) data.pages = source.pages;
  // Additive, and only on a gate whose revises kept an attempt: those
  // attempts, in attempt order, on the gate's phase.
  const attempts = isPlainObject(source.attempts) ? source.attempts : {};
  for (const phase of data.phases) {
    const kept = Object.hasOwn(attempts, phase.id) && Array.isArray(attempts[phase.id]) ? attempts[phase.id] : [];
    if (kept.length) phase.attempts = kept;
  }
  // Additive, and only once a revise at the closing checkpoint kept an
  // attempt: that checkpoint is no phase, so its attempts sit beside the
  // phases, for the band that waits at it or ends the run.
  const closing = Object.hasOwn(attempts, HELD_APPROVAL) && Array.isArray(attempts[HELD_APPROVAL]) ? attempts[HELD_APPROVAL] : [];
  if (closing.length && !data.phases.some(phase => phase.id === HELD_APPROVAL)) data.closing_attempts = closing;
  // Additive, and only while a checkpoint waits for an answer: where its panel
  // was just published, or a driver's request waits under the pending marker.
  // The write that records the answer clears it.
  if (isPlainObject(source.waiting)) data.waiting = source.waiting;
  return `window.MAISTER_DATA = ${JSON.stringify(data, null, 1)};\n`;
}

/**
 * The header block.
 *
 * `current_activity` is **always null**, and that is a rule rather than this
 * run's accident: the field is documented as a present-continuous
 * activity line, which state cannot honestly supply, and the viewer already owns
 * the fallback — `t.current_activity || (running ? running.name : null)` — so the
 * header reads "Now: implementation", the running node's own name. Emitting a
 * guess there would be the one field in the file nothing on disk backs.
 */
function taskOf(state) {
  const task = isPlainObject(state.task) ? state.task : {};
  const orchestrator = isPlainObject(state.orchestrator) ? state.orchestrator : {};
  const workflow = isPlainObject(state.workflow) ? state.workflow : {};
  const taskPath = scalar(orchestrator.task_path);
  return {
    title: typeof task.title === 'string' ? task.title : '',
    type: typeOf(taskPath, workflow.name),
    status: scalar(task.status),
    description: scalar(task.description),
    path: taskPath,
    current_activity: null,
  };
}

/**
 * The `<type>` segment of `.maister/tasks/<type>/<date-name>`, then the workflow
 * name, then `development` — each emitted as it is. The path is split on either
 * separator: a run started on Windows may record it with `\`.
 *
 * The path segment is authoritative because it is where the run lives and what
 * the viewer's `HERO_MAP` is keyed by; the workflow name is the fallback for a
 * run whose `task_path` is absent or spelled some other way. Neither is coerced:
 * a workflow the project defines is its own type, and the viewer draws no hero
 * cards for a type it has no map for. Projecting such a run as `development`
 * drew that workflow's three cards, forever "not produced yet", for a run that
 * produces none of them. `development` is only the last resort for a run with
 * no type at all, which still has to render.
 */
function typeOf(taskPath, name) {
  if (typeof taskPath === 'string') {
    const segments = taskPath.split(/[\\/]/).filter(segment => segment !== '');
    const index = segments.lastIndexOf('tasks');
    const segment = index >= 0 ? segments[index + 1] : undefined;
    if (typeof segment === 'string' && TYPE_NAME.test(segment)) return segment;
  }
  if (typeof name === 'string' && TYPE_NAME.test(name)) return name;
  return 'development';
}

/**
 * `task_context.task_characteristics`, else `design_context.design_characteristics`.
 *
 * **Never merged.** The two belong to different workflows and a run carries one
 * context block, so a merge could only ever combine one run's characteristics
 * with another's leftovers.
 */
function characteristicsOf(state) {
  for (const [block, key] of CHARACTERISTIC_KEYS) {
    const context = isPlainObject(state[block]) ? state[block] : null;
    if (context && isPlainObject(context[key])) return context[key];
  }
  return {};
}

/**
 * Whether the step a `later` risk waits on has taken the choice it waited for:
 * the step completed, and a person answered it there (an operator decision of
 * its own) or at a gate it needs, with a mark. A step that completed with
 * neither settled nothing, and the risk stands as written.
 */
function choiceTaken(nodes, nodeSummaries, step) {
  const node = Object.hasOwn(nodes, step) && isPlainObject(nodes[step]) ? nodes[step] : null;
  if (node?.status !== 'completed') return false;
  const decisionsAt = id => (Object.hasOwn(nodeSummaries, id) && isPlainObject(nodeSummaries[id]) ? list(nodeSummaries[id].decisions) : []);
  if (decisionsAt(step).some(item => decisionOf(item)?.by === 'operator' && !items.isChangeRecord(item))) return true;
  return list(node.needs).some(need => isPlainObject(items.currentAnswer(decisionsAt(String(need)))?.mark));
}

/**
 * A step's risks as its card lists them. One named again stands once, at the
 * step that spoke of it last, as a point on the record does already: an open
 * one leaves an earlier step only while a later one lists it as open, or for a
 * person's answer or a proof. A bare word settles none, since a step sent back
 * can raise a risk again under a later step's old word. One left for a later
 * step, with no mark, gives way to any word of that step. A second check lists
 * its open points as its checkpoint does.
 */
function risksShown(state) {
  const accepted = withAcceptance(state);
  const last = lastWords(state);
  const spokenLater = (node, item) => {
    const read = pointOf(item);
    if (read === null || item[RECORDED] || !isToSettle(read) || last.some(each => each.node === node && each.item === item)) return false;
    const said = (last.find(each => read.point !== undefined && each.risk.point === read.point) ?? last.find(each => sameMatter(each.risk, read)))?.risk;
    if (said === undefined) return false;
    return (read.tag === 'later' && !isMarked(item)) || said.tag === 'open' || said.tag === 'stop' || [said.accepted, said.proof, said.answered].some(each => each !== undefined);
  };
  return (node, written) => {
    const risks = accepted(node, written).filter(item => !spokenLater(node, item));
    return withFirstPoints({ id: node, entries: [{ id: node, risks }], risks }, state).entries[0].risks;
  };
}

/**
 * One card per node of the frozen graph, in the key order `workflow.nodes`
 * carries; the reserved closing checkpoint's status entry is no node, and
 * draws no card (`frozenIds`).
 *
 * That order is the frozen topological order `resolve` produced at freeze time.
 * It is never sorted and never re-derived: a second ordering rule beside the
 * resolver's is a second thing to keep in step, and the two would drift.
 */
function phasesOf(state, icons, titles, labels, gates, progress, declared, verifier, executor = null, where = whereOf({ state }), specifications = {}) {
  const workflow = isPlainObject(state.workflow) ? state.workflow : {};
  const nodes = isPlainObject(workflow.nodes) ? workflow.nodes : {};
  const reviewer = verifier ?? (Object.hasOwn(nodes, 'verification') ? 'verification' : null);
  const delegation = delegationOf(state);
  const summaries = summarySources(state);
  const nodeSummaries = isPlainObject(state.node_summaries) ? state.node_summaries : {};
  const named = namesPeople(state);
  const approvers = approversOf(state, named);
  const raised = runChoices(state);
  const choices = new Map(raised.map(each => [each.choice, each]));
  const shownRisks = risksShown(state);

  return frozenIds(nodes).map(id => {
    const node = isPlainObject(nodes[id]) ? nodes[id] : {};
    const summary = summaryShown(pick(summaries, id), { ...specifications[id], chosen: chosenAt(raised, id), held: choicesHeld(state, raised, id) });
    const status = Object.hasOwn(STATUS_MIRROR, node.status) ? STATUS_MIRROR[node.status] : STATUS_FALLBACK;
    const text = typeof summary.summary === 'string' && summary.summary !== '' ? summary.summary : null;

    // `id` is what every machine reads — gate files, state, the viewer's own
    // keys — and stays the node id. `name` is what a person reads: the
    // definition's title, else the id made readable.
    const phase = { id, name: titleOf(titles, id) };
    // Omitted rather than defaulted, so the fallback glyph lives in exactly one
    // place — the viewer — and a definition that carries no hint for a node is
    // distinguishable from one that hints `plan`.
    if (Object.hasOwn(icons, id) && ICON_HINTS.includes(icons[id])) phase.icon_hint = icons[id];
    phase.status = status;
    // Additive, and only on a node recorded stopped, which the mirror shows
    // as skipped: the page names it "Stopped".
    if (node.status === 'stopped') phase.stopped = true;
    // Additive, and only on a node a revise has reset: the attempt this one is
    // on. An absent key is a node on its first attempt, which is every node of
    // a run nobody sent back.
    // The count leaves out the times a checkpoint was only asked again for an
    // open choice a driver answered: nothing was revised then.
    const attempt = items.revisionAttempt(node);
    if (attempt > 1) phase.attempt = attempt;
    phase.started = scalar(node.started);
    phase.completed = scalar(node.completed);
    // State has no dedicated key: a skipped node's reason is written into its
    // summary. A gate a child run's answer skipped falls back to where it was
    // answered, and carries the link itself, additive and only on that gate.
    const answeredIn = status === 'skipped' ? answeredInOf(node, nodes, titles) : null;
    phase.skip_reason = status === 'skipped' ? text ?? (answeredIn ? `Answered in ${answeredIn.title}` : null) : null;
    if (answeredIn) phase.answered_in = answeredIn;
    phase.summary = text;
    // Additive: the one *Done* sentence the node wrote for its gate, only when
    // it wrote one — the viewer leads the card with it.
    if (typeof summary.headline === 'string' && summary.headline.trim() !== '') phase.headline = summary.headline.trim();
    // Typed on the way out, whatever shape the run wrote: each decision says
    // who settled it and each risk what it is, so the viewer chips and groups
    // them without parsing a prefix.
    // An earlier attempt's answer to a question asked again is marked
    // `earlier`, so the viewer shows it as history and does not count it.
    const decisions = list(summary.decisions);
    // An answer a person took back left the step's decisions: it is shown as an earlier one.
    const takenBack = list(state.reopened).flatMap(each => list(each?.choices)).filter(each => each.held_at === id).flatMap(each => list(each.items));
    // The page then credits it to nobody: the person may never have given it.
    phase.decisions = [...takenBack, ...decisions].map(entry => {
      const read = decisionOf(entry, option => optionLabelOf(labels, id, option));
      // The page prints a note on the decision's own line.
      if (typeof read?.note === 'string') read.note = items.noteInline(read.note);
      const decision = withApproval(named ? namedPlainly(read) : unnamed(read), id, approvers);
      return decision && (takenBack.includes(entry) || items.isEarlierAnswer(entry, decisions)) ? { ...decision, earlier: true, ...(takenBack.includes(entry) ? { taken_back: true } : {}) } : decision;
    }).filter((d) => d !== null);
    // A later item names the step that settles it by its title too, and reads
    // resolved once that step took the person's choice.
    // A choice reads in the keys the page draws: its question with the ways as
    // the risk, and the record's state as its tag and change.
    // An open point's name is for the engine to compare by, never for the page.
    // What it holds up is drawn; why, who can settle it and a shared cause are for a session.
    // `said` is why it is left, or what settled it, in words.
    phase.risks = shownRisks(id, list(summary.risks)).map(items.riskOf).filter((r) => r !== null).map(({ point: _point, why: _why, settled_by: _settler, cause: _cause, harm: _harm, left, proof, answered, no_choice: reason, ...r }) => {
        const said = leftWords({ left }) || settledWords({ proof, answered, no_choice: reason }, answered && titleOf(titles, answered.step));
        // What is left as it is has no way to mend it beside it.
        const { change, ...plain } = r;
        const shown = r.accepted === undefined || change == null ? r : plain;
        return said === '' ? shown : { ...shown, said };
      })
      .map((r) => {
        if (!r.ways) return r;
        const risk = items.riskText(r);
        const recorded = choices.get(r.choice);
        if (recorded?.state === 'answered') return { risk: items.riskText({ ...r, tag: 'resolved' }), tag: 'resolved', change: `answered${recorded.item.answered_in === undefined ? '' : ` in the sub-run "${titleOf(titles, recorded.at)}"`}: ${recorded.answer}` };
        if (recorded?.state === 'left-open') return { risk, tag: 'open', change: 'left open', choice: true };
        const { ways, choice, leaning, answer, left_open: leftOpen, ...plain } = r;
        // A choice nobody answered yet: a checkpoint asks it, and counts it among no risks.
        return { ...plain, risk, ...(r.tag === 'open' ? { choice: true } : {}) };
      })
      .map((r) => (r.tag !== 'later' ? r
        : choiceTaken(nodes, nodeSummaries, r.step) ? { risk: r.risk, tag: 'resolved', change: r.change }
          : { ...r, step_title: titleOf(titles, r.step) }));
    // Additive, and only on a node that fixed something without asking: each
    // fix as `{finding, change}`, apart from its decisions, since the run
    // settled nothing by it.
    const fixes = list(summary.fixes_applied).map(items.fixOf).filter((f) => f !== null);
    if (fixes.length) phase.fixes = fixes;
    // Read as the writer now keeps them: placed task-relative, an entry with no
    // place in the task folder left out — its link would resolve nowhere — and
    // each file once, so a run written before the rule links only what works.
    phase.artifacts = placedArtifacts(list(summary.artifacts), where).map(artifactOf).filter((a) => a !== null);
    // Additive, and only on a node whose summary sanctioned an absence: the
    // declared artifacts it completed without, each with its reason, so the
    // viewer says "not produced" and why instead of leaving a gap.
    const absent = absencesOf(nodeSummaries, declared, id);
    if (absent.length) phase.absent = absent;
    phase.gate = Object.hasOwn(gates, id) ? gateCard(gates[id]) : null;
    // Additive and optional everywhere: a run with no plan on disk carries no
    // `progress` key at all rather than an empty one.
    if (Object.hasOwn(progress, id) && isPlainObject(progress[id])) phase.progress = progress[id];
    // Additive, and only on the nodes that hand a loop to a runner — the one
    // that runs the reviews and the one that runs the plan — of a run whose
    // freeze recorded how its subagents delegate: `nested` or `inline`.
    if ((id === reviewer || id === executor) && delegation !== null) phase.delegation = delegation;
    return phase;
  });
}

/**
 * A skipped gate's `answered_in` — the child run, its gate and the option
 * chosen there — with `title`, what this run calls the sub-run node that
 * started that child; null when the node records no usable link.
 */
function answeredInOf(node, nodes, titles) {
  const link = node.answered_in;
  if (!isPlainObject(link) || ![link.run, link.node, link.option].every(each => typeof each === 'string' && each !== '')) return null;
  const owner = frozenIds(nodes).find(id => isPlainObject(nodes[id]) && isPlainObject(nodes[id].values) && nodes[id].values.run_id === link.run);
  return { run: link.run, node: link.node, option: link.option, title: owner ? titleOf(titles, owner) : link.run };
}

/**
 * The one place a phase's prose lives: its node summary, `node_summaries.<id>`,
 * since `phases[].id` **is** the node id. It is read field by field as
 * `SUMMARY_FIELDS` lists. A context block's `phase_summaries`, which an older
 * run may carry, is not read.
 */
function summarySources(state) {
  return isPlainObject(state.node_summaries) ? [state.node_summaries] : [];
}

/**
 * A node's sanctioned absences as `{artifact, path, reason}` entries, in the
 * order its summary lists them: `node_summaries.<id>.absent` maps a declared
 * artifact key to the reason the node completed without it. Read from the node
 * summary alone. `path` is the declared path as the summary would register
 * it, or null when the definition could not be read. An entry with no reason
 * is dropped: it explains nothing, and the writer refuses one.
 */
function absencesOf(nodeSummaries, declared, id) {
  const summary = Object.hasOwn(nodeSummaries, id) && isPlainObject(nodeSummaries[id]) ? nodeSummaries[id] : {};
  if (!isPlainObject(summary.absent)) return [];
  const paths = Object.hasOwn(declared, id) && isPlainObject(declared[id]) ? declared[id] : {};
  return Object.entries(summary.absent)
    .filter(([, reason]) => typeof reason === 'string' && reason.trim() !== '')
    .map(([artifact, reason]) => ({
      artifact,
      path: Object.hasOwn(paths, artifact) && typeof paths[artifact] === 'string' ? paths[artifact] : null,
      reason,
    }));
}

/** The fields a phase card takes from a summary, each chosen on its own. */
const SUMMARY_FIELDS = ['summary', 'headline', 'fixes_applied', 'decisions', 'risks', 'artifacts'];

/**
 * A phase's summary as a map of the fields in `SUMMARY_FIELDS`, each from the
 * first source carrying it filled — a non-empty string or a non-empty list; `{}`
 * when no source does.
 */
function pick(sources, id) {
  const entries = sources
    .filter(source => Object.hasOwn(source, id) && isPlainObject(source[id]))
    .map(source => source[id]);
  const picked = {};
  for (const field of SUMMARY_FIELDS) {
    const entry = entries.find(candidate => filled(candidate[field]));
    if (entry) picked[field] = entry[field];
  }
  return picked;
}

function filled(value) {
  return (typeof value === 'string' && value !== '') || (Array.isArray(value) && value.length > 0);
}

/**
 * The gate card for one request document: `{question, answer}` and nothing else.
 *
 * No status key is invented. The card has these two members only, and
 * `answer: null` is already what pending looks like — a third key saying the
 * same thing would be a second place for the two to disagree.
 *
 * The answer is the chosen option's **label**, because the card is read by a
 * person and an option id is not prose. A value matching no option is carried
 * through raw rather than dropped: an answer the projection cannot explain is
 * still an answer that was given. A multi-choice request carries a sequence
 * there, which is the same code path with more than one element. An answer to
 * the request's open choices, whose option is only the word `choices`, reads as
 * what was answered (`choicesAnswered`).
 */
export function gateCard(requestDoc) {
  if (!isPlainObject(requestDoc)) return null;
  const question = typeof requestDoc.question === 'string' ? requestDoc.question : null;
  const options = Array.isArray(requestDoc.options) ? requestDoc.options : [];
  const answer = isPlainObject(requestDoc.answer) ? requestDoc.answer : null;
  if (isChoicesAnswer(answer)) return { question, answer: choicesAnswered(requestDoc, answer) };
  const chosen = answer === null ? null : answer.option;
  if (chosen === null || chosen === undefined) return { question, answer: null };
  const labels = (Array.isArray(chosen) ? chosen : [chosen]).map(value => labelOf(options, value));
  return { question, answer: labels.join(', ') };
}

/**
 * An answer to a request's open choices in words: each question with the way
 * taken or the person's own words, then the ones asked to be explained first.
 * A choice the request does not hold is told without its question, and a way it
 * does not hold as it was sent: a name is no word for a person.
 */
function choicesAnswered(requestDoc, answer) {
  const asked = new Map(list(requestDoc.choices).filter(isPlainObject).map(each => [each.choice, each]));
  const questionOf = name => (filled(asked.get(name)?.question) ? items.questionShown(asked.get(name).question) : null);
  const picks = Object.entries(isPlainObject(answer.picks) ? answer.picks : {}).map(([name, given]) => {
    const way = isPlainObject(given) ? given.other : list(asked.get(name)?.ways).find(each => each?.id === given)?.way ?? given;
    return [questionOf(name), way].filter(filled).join(' ');
  });
  const first = list(answer.ask_first).map(name => `Explain first: ${questionOf(name) ?? 'a choice'}`);
  return [...picks, ...first].filter(filled).join('; ');
}

/** One option value as its label, or as itself when no option claims it. */
function labelOf(options, value) {
  for (const option of options) {
    if (!isPlainObject(option) || option.id !== value) continue;
    if (typeof option.label === 'string' && option.label !== '') return option.label;
    break;
  }
  return String(value);
}

/**
 * One entry of a phase's `artifacts` as an artifact reference, or `null` to
 * drop it.
 *
 * The same defect `issueOf` closes for `issues_found`, in the field nobody
 * re-checked: an artifact reference is an object with a **required** `path`,
 * and state files record an artifact as a bare path string. Copied verbatim,
 * each of those publishes an invalid document and the shipped viewer reads `a.path` and `a.label` unguarded, so the drawer renders
 * `<a href="undefined">undefined</a>`; worse, the hero lookup requires `a.path`,
 * so the hero card reports "not produced yet" for a file that exists on disk.
 *
 * The reading is `items.mjs`'s, shared with the gate brief: an **object**
 * passes through unchanged; a **string** becomes `{path, label: null, html:
 * null, role: null}` — a bare string in this field *is* a path, and the optional
 * fields take null rather than a guess; **anything else** is dropped, since it
 * names no file.
 */
export function artifactOf(entry) {
  return items.artifactOf(entry);
}

/**
 * The driver kinds whose dashboards may name a person: a driven run, where
 * several people answer and the name says which one.
 */
const NAMING_DRIVERS = new Set(['cockpit', 'dispatch']);

/**
 * Whether the projection names the people who answered: only in a driven run
 * (`orchestrator.driver.kind` one of NAMING_DRIVERS). A run answered at its own
 * terminal has one person, the reader, so the viewer says "You" — and a
 * dashboard shared or captured never carries the machine's user name. State
 * keeps `answered_by` as recorded either way.
 */
function namesPeople(state) {
  const orchestrator = isPlainObject(state.orchestrator) ? state.orchestrator : {};
  const driver = isPlainObject(orchestrator.driver) ? orchestrator.driver : {};
  return NAMING_DRIVERS.has(driver.kind);
}

/**
 * A projected decision with the person it names left out — `answered_by`,
 * `on_behalf_of` and an `actor` of kind `person` — for a run that names
 * nobody (`namesPeople`). A host's actor is kept: it names the host, not a
 * person. Anything not a map passes unchanged.
 */
function unnamed(decision) {
  if (!isPlainObject(decision)) return decision;
  const { answered_by: _answeredBy, on_behalf_of: _onBehalfOf, ...rest } = decision;
  if (isPlainObject(rest.actor) && rest.actor.kind === 'person') delete rest.actor;
  return rest;
}

/**
 * A projected decision with the names it carries — `answered_by` and
 * `on_behalf_of` — as the engine prints a name (`items.personShown`), so no
 * `@` mentions anyone on a page that is shared. Anything not a map passes
 * unchanged; state keeps the names as recorded.
 */
function namedPlainly(decision) {
  if (!isPlainObject(decision)) return decision;
  const next = { ...decision };
  for (const key of ['answered_by', 'on_behalf_of']) {
    if (typeof next[key] === 'string') next[key] = items.personShown(next[key]);
  }
  return next;
}

/**
 * Who approved each held choice the run's approvals match, keyed by owning
 * node, question id and attempt (1 when absent) — the matching a checkpoint
 * applies (`approvalKey`) — to `{by}`: the approval's `answered_by`, else
 * `operator`, with the approval's `on_behalf_of` beside it when a relaying
 * side named the person. The first approval recorded for a key names the
 * approver. In a run that names nobody (`named` false) every approver is
 * `operator`, with no `on_behalf_of`.
 */
function approversOf(state, named = true) {
  const approvers = new Map();
  for (const { node, item } of approvalsOf(state)) {
    const key = approvalKey(node, item);
    if (approvers.has(key)) continue;
    if (!named) {
      approvers.set(key, { by: 'operator' });
      continue;
    }
    const by = items.personShown(item.answered_by) || 'operator';
    const behalf = items.personShown(item.on_behalf_of) || null;
    approvers.set(key, behalf === null ? { by } : { by, on_behalf_of: behalf });
  }
  return approvers;
}

/**
 * A projected decision marked `approved: {by}` when it is a held
 * choice of node `id` that an approval matches; any other decision, `null`
 * included, passes unchanged. The `triage.held` mark stays, as history.
 */
function withApproval(decision, id, approvers) {
  if (!isPlainObject(decision) || !isPlainObject(decision.triage) || decision.triage.held !== true) return decision;
  if (typeof decision.question_id !== 'string' || decision.question_id === '') return decision;
  const key = approvalKey(id, decision);
  return approvers.has(key) ? { ...decision, approved: { ...approvers.get(key) } } : decision;
}

/**
 * One entry of a phase's `decisions` as a decision item, or `null` to drop it.
 *
 * Every shape a run has written — a bare string, `{decision, rationale}`, the
 * question/answer form, a `defaulted:` string and a gate answer `{option,
 * answered_by, at}` — is read into `{decision, by, …}` by `items.mjs`, the same
 * reading the gate brief uses, so the viewer chips each decision by who settled
 * it and never renders a gate answer as `[object Object]`. A gate answer's
 * `decision` is its option's label, read through `labelFor`. Every field the
 * item carried is kept. **Anything else** is dropped — an entry with no
 * decision text in it has nothing to render.
 */
export function decisionOf(entry, labelFor = null) {
  return items.decisionOf(entry, labelFor);
}

/**
 * One entry of `issues_found` as an issue object, or `null` to drop it.
 *
 * `issues_found` carries three shapes in real state files, and an issue is an
 * object, so copying the list verbatim publishes an invalid document —
 * silently: the shipped viewer reads `i.severity` and `i.description`
 * unguarded, so a non-object renders as a blank row with an `info` badge and
 * the issue list quietly empties.
 *
 * - An **object** passes through unchanged, its original `severity` included:
 *   the panel's job is to show what verification recorded, not a re-typed
 *   summary of it.
 * - A **string** becomes `{severity, description}`. The prefix before the first
 *   `": "` is a severity only when it names one of `SEVERITIES`, matched without
 *   case; otherwise the severity is `info` and the description is the **entire**
 *   original string. Not stripping an unrecognised prefix is the whole point:
 *   `"e2e minor: the focus comment …"` has `e2e minor` as content, and a reader
 *   that guessed it was a severity would delete text an operator needs.
 * - A string that opens with an **issue id** — `"W3 no retry on a timeout"`,
 *   `"W5 warning (accepted by operator): …"`, `"I10 info: …"`, which is how runs
 *   wrote the issues left open after verification — becomes `{id, severity,
 *   description}`. A severity word after the id wins, and a parenthesised
 *   qualifier beside it moves to the end of the description rather than being
 *   dropped. With no severity word, the id's letter decides for `C`, `W` and `I`
 *   (`ID_LETTER_SEVERITY`), and any other id is `info`. The id is kept as a
 *   field, so no text is lost.
 * - **Anything else** — number, boolean, `null`, array — is dropped. A bare
 *   count such as `issues_found: 9` carries no issue content, so there is
 *   nothing to render.
 *
 * No issue field is required, so `{severity, description}` alone is a complete
 * issue.
 */
export function issueOf(entry) {
  if (isPlainObject(entry)) return entry;
  if (typeof entry !== 'string') return null;
  const numbered = ISSUE_ID.exec(entry);
  if (numbered) return numberedIssue(numbered[1], numbered[2]);
  const cut = entry.indexOf(SEVERITY_SEPARATOR);
  if (cut > 0) {
    const prefix = entry.slice(0, cut).toLowerCase();
    if (SEVERITIES.includes(prefix)) {
      return { severity: prefix, description: entry.slice(cut + SEVERITY_SEPARATOR.length) };
    }
  }
  return { severity: SEVERITY_DEFAULT, description: entry };
}

/** A string-form issue that opened with an id, as `{id, severity, description}`. */
function numberedIssue(id, rest) {
  const worded = ID_SEVERITY.exec(rest);
  if (worded && SEVERITIES.includes(worded[1].toLowerCase())) {
    const qualifier = worded[2] === undefined ? '' : worded[2].trim();
    const description = qualifier === '' ? worded[3] : `${worded[3]} (${qualifier})`;
    return { id, severity: worded[1].toLowerCase(), description };
  }
  const letter = id[0];
  const severity = Object.hasOwn(ID_LETTER_SEVERITY, letter) ? ID_LETTER_SEVERITY[letter] : SEVERITY_DEFAULT;
  return { id, severity, description: rest };
}

/**
 * The verification panel, straight off `verification_context`.
 *
 * `fixes` passes through verbatim — a fix may be a string or an object, and the
 * viewer guards it for both — while `issues` is normalized by `issueOf`,
 * because an issue is an object and the viewer does not guard it.
 *
 * `requirements`, the results of the step that runs the reviews, is additive:
 * there only when some are recorded, each entry as the state holds it, in the
 * specification's order.
 */
function verificationOf(state, verifier) {
  const context = isPlainObject(state.verification_context) ? state.verification_context : {};
  const count = context.reverify_count;
  const summaries = isPlainObject(state.node_summaries) ? state.node_summaries : {};
  const summary = summaries[verifier ?? 'verification'];
  const requirements = isPlainObject(summary) ? list(summary.requirement_results).filter(isPlainObject) : [];
  const second = secondCheckShown(state);
  return {
    status: scalar(context.last_status),
    // Whether the cycle's full test suite ran; null when the run never
    // recorded it, which a reader shows as not recorded, never as ran.
    suite_run: scalar(context.suite_run),
    // The file of the project's rule a scoped run followed, beside
    // `scoped_by_rule`; null otherwise.
    suite_rule: context.suite_run === 'scoped_by_rule' && isPlainObject(context.suite_rule) ? scalar(context.suite_rule.file) : null,
    // Why the project has no tests to run and where it was looked for, beside
    // `no_test_command`; null otherwise.
    suite_search: context.suite_run === 'no_test_command' && isPlainObject(context.suite_search)
      ? { reason: scalar(context.suite_search.reason), looked_in: scalar(context.suite_search.looked_in) } : null,
    issues: list(context.issues_found).map(issueOf).filter((issue) => issue !== null),
    fixes: list(context.fixes_applied),
    reverify_count: typeof count === 'number' && Number.isFinite(count) ? count : 0,
    ...(requirements.length ? { requirements } : {}),
    // What a second check found of the first run's open points, with the lines a person reads.
    ...(second === null ? {} : { second_check: second }),
  };
}

// ---------------------------------------------------------------------------
// reading the definition
// ---------------------------------------------------------------------------

/**
 * The node that runs the implementation plan, or null.
 *
 * Read off the definition already in hand, which does carry
 * `nodes.<id>.role` and `uses` (`roleOf`) — so an ejected or workspace definition whose executor
 * node is named anything at all is found, and `EXECUTOR_FALLBACK` is needed only
 * when no definition could be read.
 */
export function executorNodeOf(definitionDoc) {
  return nodeOfRole(definitionDoc, 'implement');
}

/** The node that runs the verification reviews, or null, by the same reading. */
export function verifierNodeOf(definitionDoc) {
  return nodeOfRole(definitionDoc, 'verify');
}

/** The first node of the definition whose role is `role`, or null. */
function nodeOfRole(definitionDoc, role) {
  if (!isPlainObject(definitionDoc) || !isPlainObject(definitionDoc.nodes)) return null;
  for (const [id, node] of Object.entries(definitionDoc.nodes)) {
    if (isPlainObject(node) && roleOf(node) === role) return id;
  }
  return null;
}

// ---------------------------------------------------------------------------
// the plan and work-log contracts
// ---------------------------------------------------------------------------

// The plan patterns are exported because the plan companion's sync
// (`plan-sync.mjs`) must call a group done by exactly the rule the dashboard
// counts it by — two readers of one plan that disagreed would show the operator
// two different progress figures for the same run. The group heading and the
// id grammar live in `group-id.mjs`, shared with the verbs that read `--groups`.
export { GROUP_HEADING };

/**
 * One step checkbox and its mark.
 *
 * Matches `- [ ] 6.1 Implement …`, `  - [x] 6.2 …` and `  - [~] 6.3 SKIPPED: …`
 * at any indent, which is what the plan's two nesting levels need. The mark is
 * captured because the done test is over marks: a section is done when it holds
 * at least one checkbox and none of them is the empty one — the executor's own
 * completion test, "no `- [ ]` checkboxes remain".
 */
export const CHECKBOX = /^[ \t]*-\s\[([ x~])\]/gm;

/**
 * A skipped step, with its group id and its reason, for a plan whose groups
 * `group` matches (`groupAlternation`).
 *
 * Matches `- [~] 6.1 SKIPPED: no test harness on this platform`, the form the
 * executor writes for a skipped step. The group id comes from the step's own
 * `<id>.M` label rather than from the enclosing section, because the label is what
 * the roll-up keys by and a step is never labelled out of its group.
 */
const SKIPPED_STEP = group => new RegExp(`^[ \\t]*-\\s\\[~\\]\\s*(${group})\\.\\d+\\s+SKIPPED:\\s*(.+)$`, 'gm');

/**
 * A work-log entry announcing a group's wave.
 *
 * Case-insensitive, and the closing paren is deliberately **not** required right
 * after the digits: real logs carry `## 2026-09-20 14:02 - Group 3 Complete
 * (wave 2, parallel with Group 2)` and `## … - Group 1 Complete (Wave 1)`, and
 * both are the same announcement. The last match in the file wins, because the
 * log is append-only and the current wave is the most recent one named.
 * Headings this cannot account for — `## … Group 1 attempt 1 aborted
 * (infrastructure)` — are simply not matches, never errors.
 */
const WAVE_HEADING = group => new RegExp(`^##\\s.*\\bGroup ${group} (?:Complete|Reverted) \\(wave\\s*(\\d+)`, 'gim');

/**
 * A work-log entry announcing a reverted group, with its reason.
 *
 * Matches `## 2026-09-20 15:10 - Group 4 Reverted (wave 3): migration left the
 * schema half-applied` — the entry the executor skill writes from its
 * "Rollback changes" recovery option. The reason is required here: an entry
 * with no reason is prose about a revert rather than the record of one.
 */
export const REVERT_HEADING = group => new RegExp(`^##\\s.*\\bGroup (${group}) Reverted \\(wave\\s*\\d+\\):\\s*(.+)$`, 'gim');

/**
 * A work-log entry announcing a wave's start, with its number and its groups.
 *
 * Matches `## 2026-09-20 14:02 - Wave 2 Started: Groups 4, 5` — the entry the
 * executor writes before it dispatches a wave, so the groups it names are the
 * ones running until each is finished or reverted. The group list is read as
 * every group id after the colon (`groupIdsIn`), so `Groups 4 and 5` and
 * `Group 4` read too.
 */
export const WAVE_START = /^##\s.*\bWave (\d+) Started:([^\n]*)$/gim;

/** How a group-level note is labelled for the viewer, which renders it verbatim. */
const GROUP_LABEL = (group, reason) => `Group ${group} — ${reason}`;

/**
 * The executor phase's interior progress, from the plan and the work log.
 *
 * `null` on **plan-side doubt only** — no `### Task Group <id>:` heading anywhere,
 * two headings naming one group (`duplicateGroups`), or a group section
 * carrying no checkbox — and `project` then omits the
 * `progress` key entirely rather than publishing a count nobody can stand
 * behind. A guess there is worse than an absence: this file's whole purpose is
 * to stop looking plausible the moment it is not current.
 *
 * The work-log side is the opposite bargain. Only three of its headings are a
 * contract and the rest are free prose, so real logs are full of forms no regex can
 * account for, and treating an unaccountable heading as fatal would blank the
 * group counts — which are perfectly sound — over a line that only ever carried
 * a wave number. An unmatched log therefore yields `current_wave: null` and
 * `reverted: []` beside valid counts.
 *
 * `groups` gives each group's state in plan order, for a display that draws one
 * segment per group: `done` or `skipped` from the plan, `running` while the last
 * wave started names it and it is neither finished nor reverted since, then
 * `reverted` for a group the log reverted, else `to_run`. `running_wave` is that
 * wave's number while any of its groups runs, and null once none does.
 *
 * `waves` lists the waves run, one per number the log's `Wave K Started:`
 * headings carry, with that heading's stamp, then the waves still to run as
 * `planned-waves.mjs` works them out from each group's dependencies and files
 * (`options.sequential`, the run's "in sequence" setting, makes each one
 * group), numbered on from the last wave run, with `started` null. A group
 * sent back and run again is in both of its waves; one sent back and not yet
 * run again is in the wave that ran it and in the next planned wave.
 * `waves_total` counts them all, and each group's `at` is the stamp of the
 * work-log heading that last set its state.
 *
 * Both texts are text, never paths: nothing here reads a file, so the whole
 * derivation is a total function of two strings and golden-file testable.
 * `progress` survives the phase completing, with `groups_done ==
 * groups_total` — a finished phase that goes blank reads as one that never ran.
 */
export function deriveProgress(planText, logText, options = {}) {
  const plan = typeof planText === 'string' ? planText : '';
  const log = typeof logText === 'string' ? logText : '';

  const headings = [...plan.matchAll(GROUP_HEADING)];
  if (headings.length === 0) return null;
  const ids = headings.map(heading => heading[1]);
  if (duplicateGroups(ids).length) return null;
  const group = groupAlternation(ids);

  // Every place a section can end, so its end is a lookup rather than a second
  // scan per group.
  const boundaries = sectionBoundaries(plan);

  let done = 0;
  const finished = new Map();
  for (const heading of headings) {
    const start = heading.index;
    const end = boundaries.find(index => index > start) ?? plan.length;
    const marks = [...plan.slice(start, end).matchAll(CHECKBOX)].map(match => match[1]);
    if (marks.length === 0) return null;
    if (marks.every(mark => mark !== ' ')) {
      done += 1;
      finished.set(groupKey(heading[1]), marks.includes('~') ? 'skipped' : 'done');
    }
  }

  // Insertion order is document order, and the first skipped step in a group is
  // the one whose reason labels that group.
  const reasons = new Map();
  for (const step of plan.matchAll(SKIPPED_STEP(group))) {
    if (!reasons.has(step[1])) reasons.set(step[1], step[2].trim());
  }

  const waves = [...log.matchAll(WAVE_HEADING(group))];
  const last = waves.length === 0 ? null : waves[waves.length - 1][1];
  const reverts = [...log.matchAll(REVERT_HEADING(group))];

  // The groups of the last wave started, less those finished in the plan or
  // reverted since it started: the wave is running while any of them is left.
  const started = [...log.matchAll(WAVE_START)].at(-1);
  const running = new Set();
  if (started) {
    const revertedSince = new Set(reverts.filter(entry => entry.index > started.index).map(entry => groupKey(entry[1])));
    for (const key of groupIdsIn(started[2], ids)) {
      if (!finished.has(key) && !revertedSince.has(key)) running.add(key);
    }
  }
  const everReverted = new Set(reverts.map(entry => groupKey(entry[1])));
  const stateOf = key => finished.get(key)
    ?? (running.has(key) ? 'running' : everReverted.has(key) ? 'reverted' : 'to_run');

  // The waves run, from the log, one per wave number, and the waves still to
  // run, worked out from the plan for every group that is not done, skipped or
  // running — a group sent back among them.
  const run = new Map();
  for (const entry of log.matchAll(WAVE_START)) {
    const wave = Number(entry[1]);
    const keys = groupIdsIn(entry[2], ids).filter(key => ids.some(id => groupKey(id) === key));
    if (!run.has(wave)) run.set(wave, { wave, started: stampOf(entry[0]), keys: [] });
    for (const key of keys) if (!run.get(wave).keys.includes(key)) run.get(wave).keys.push(key);
  }
  const ran = new Set(ids.map(groupKey).filter(key => ['done', 'skipped', 'running'].includes(stateOf(key))));
  const planned = plannedWaves({ groups: planGroupsOf(plan), ran, sequential: options.sequential === true });
  const ranWaves = [...run.values()].sort((a, b) => a.wave - b.wave);
  let next = ranWaves.length ? ranWaves[ranWaves.length - 1].wave : 0;
  const waveList = [
    ...ranWaves.map(wave => ({ wave: wave.wave, started: wave.started, groups: wave.keys.map(groupValue) })),
    ...planned.map(wave => ({ wave: (next += 1), started: null, groups: wave.map(id => groupValue(groupKey(id))) })),
  ];

  return {
    groups_done: done,
    groups_total: headings.length,
    current_wave: last === null ? null : Number(last),
    skipped: [...reasons].map(([group, reason]) => GROUP_LABEL(group, reason)),
    reverted: reverts.map(entry => GROUP_LABEL(entry[1], entry[2].trim())),
    running_wave: running.size > 0 ? Number(started[1]) : null,
    groups: ids.map(id => ({ group: groupValue(id), state: stateOf(groupKey(id)), at: lastSetting(log, group, groupKey(id), ids) })),
    waves_total: waveList.length,
    waves: waveList,
  };
}

/** A work-log heading's stamp: what stands between `## ` and the first ` - `; null when there is none. */
export function stampOf(heading) {
  const found = /^##\s+(\S(?:.*?\S)??)\s+-\s/.exec(String(heading));
  return found ? found[1].trim() : null;
}

/**
 * The stamp of the work-log heading that last set a group's state: a wave
 * start naming it, or its Complete or Reverted heading; null when none has.
 */
function lastSetting(log, group, key, ids) {
  const setting = new RegExp(`^##\\s.*\\bGroup (${group}) (?:Complete|Reverted) \\(wave`, 'gim');
  let at = null;
  let index = -1;
  for (const entry of log.matchAll(setting)) {
    if (groupKey(entry[1]) === key && entry.index > index) {
      index = entry.index;
      at = stampOf(entry[0]);
    }
  }
  for (const entry of log.matchAll(WAVE_START)) {
    if (entry.index > index && groupIdsIn(entry[2], ids).includes(key)) {
      index = entry.index;
      at = stampOf(entry[0]);
    }
  }
  return at;
}

// ---------------------------------------------------------------------------
// shared predicates
// ---------------------------------------------------------------------------

/** A scalar the file may simply not carry: `null` is the default, not an error. */
function scalar(value) {
  if (value === undefined || value === null) return null;
  return value;
}

/** A sequence the file may simply not carry, copied by reference and verbatim. */
function list(value) {
  return Array.isArray(value) ? value : [];
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
