/**
 * In-node questions classed under the run's autonomy ceiling: which questions a
 * workflow's prose declares, whether the policy classes them, what each comes
 * to, and the held items a person must still approve.
 *
 * Why this module exists. When the run's policy classes in-node questions, the
 * state writer — and only the writer — settles, defaults or holds each
 * question a node sends it, and the brief, the run's close and the dashboard
 * then read what it recorded. Those readers must agree on what a writer-classed
 * item is, which held items are still outstanding and what approves one, so the
 * rules live here once. `question-set.mjs` keeps what a valid set is; this
 * module only reads a set it has checked.
 *
 * Exports:
 *
 * - `HELD_APPROVAL` — the reserved checkpoint id a run asks before it finishes
 *   while held items are outstanding. Never a node of the frozen graph.
 * - `frozenIds(nodes)` — a run's recorded node ids less that reserved one.
 * - `inNodeQuestions(text)` — every `{node, id}` a companion prose file names
 *   on its bold question-set lines.
 * - `declaredQuestionIds(definitionFile, node)` — the ids one node's prose
 *   declares, read from the companion `.md` beside the definition; `[]` with
 *   no companion.
 * - `CLARIFICATION_MARK`, `inNodeClarifications(text)`,
 *   `declaredClarificationIds(definitionFile, node)` — the ids a question-set
 *   line marks as a clarification, which the run settles as a fact only with
 *   the second reader's agreement.
 * - `REWORK_MARK`, `inNodeReworks(text)`, `declaredReworkIds(definitionFile,
 *   node)` — the ids a question-set line marks for a change, which lets a
 *   request asking only such ids offer one change to the whole set.
 * - `classesQuestions(policy, workflow)` — whether the policy classes in-node
 *   questions for the workflow at all.
 * - `CHOICE_WORDS`, `choiceWorded(question)` — the words that mark a question
 *   as asking what should be, and whether a question's text carries one.
 * - `classSet({...})` — every question of a checked set classed: the items to
 *   record, the ids still to ask and the triage each of those was classed
 *   under, the faults that refuse the write, and the notes of the proposals
 *   and verdicts it did not take.
 * - `raiseTriage(computed, carried)` — the raise-only merge of a triage the
 *   question already carried with the one computed for it: the carried one
 *   raises the class and adds to the floor, nothing else.
 * - `GATE_FAMILY`, `gateProposals(doc, gate)`, `gateTriage({...})` — the
 *   summary key a closing step proposes a gate's family under, the proposals
 *   a gate reads, and the triage it comes to with them: the one reading the
 *   gate request and the answer's record share.
 * - `isClassedItem(item)`, `isHeld(item)`, `isOpenHeld(item)`,
 *   `isApproval(item)` — the item shapes this module owns; `NO_CHOICE` the
 *   decision text of a held item no choice was taken for.
 * - `approvalKey(node, item)` — the key a held item and its approval share.
 * - `outstandingHeld(doc)`, `approvalsOf(doc)` — the held items with no
 *   approval yet, and every approval, in frozen node order.
 * - `REVISION_CEILING`, `REVISE_PREFIX` — the revise safety limit every gate
 *   shares, and the prefix of a revise option at `HELD_APPROVAL`.
 * - `heldRevisions(doc)`, `heldApprovalOptions(doc)` — how many revises
 *   `HELD_APPROVAL` has recorded, and the options it offers, revises left out
 *   once the safety limit is spent.
 * - `heldApprovalLabel(option, title)` — the words one of those options is
 *   shown and recorded by.
 * - `openHeld(doc)` — the outstanding held questions no choice was taken for.
 * - `heldApprovalBlockers(doc, owed)`, `heldApprovalCurrent(doc, owed, before)`,
 *   `heldApprovalFolded(doc)` — when `HELD_APPROVAL` is askable, when it is
 *   the run's current checkpoint, and when a driven answer to it has been
 *   folded into the state. `owed` is what the run still owes at its close
 *   (`atClose` in `gate-brief.mjs`), passed in so this module stays pure.
 *
 * Pure apart from the one companion read in `declaredQuestionIds`: no stdio,
 * no writes, and nothing raised — faults are returned as data.
 */

import fs from 'node:fs';

import { CLASSES, FAMILY_REASON, RAISED_BY, VERDICT, declaredIdOf, familyChoice, gateChoice, questionOutcome, triageUnder } from './policy.mjs';
import { closedBy, guideRows } from './graph.mjs';
import { attemptNumber, oneLine } from './items.mjs';

/** The reserved closing checkpoint's id. */
export const HELD_APPROVAL = 'held-approval';

/**
 * The ids of the frozen graph's nodes in `nodes` — a run's `workflow.nodes` —
 * in their recorded order: every key but the reserved `HELD_APPROVAL` status
 * entry a driven run may carry. Every reader that walks the frozen graph
 * walks these.
 */
export function frozenIds(nodes) {
  return isMap(nodes) ? Object.keys(nodes).filter(id => id !== HELD_APPROVAL) : [];
}

/** The keys a question's `reasons` entry may carry. */
const REASON_KEYS = ['rationale', 'assumption', 'reversal'];

/** Between the labels of a multi-select default, as a decision reads it. */
const LABEL_JOIN = ', ';

/** The class whose settled items also keep the node's assumption and reversal. */
const RECORD_CLASS = 'record';

/**
 * The decision text of a held item no choice was taken for: an approval-class
 * question nobody could be asked that recommends no option. A person decides
 * it at the checkpoint that lists it; the item carries `no_choice: true`.
 */
export const NO_CHOICE = 'No choice yet — needs your decision';

/** The `by` values the writer records a classed item under. */
const CLASSED_BY = new Set(['run', 'default']);

/** The prefix of a revise option at `HELD_APPROVAL`, followed by the owning node's id. */
export const REVISE_PREFIX = 'revise-';

/**
 * How many times one gate may send the run back: a safety ceiling against a
 * runaway loop, not a budget on the user. A revise a person chooses is their
 * call however often they make it, so the ceiling sits well past any revise
 * loop a person runs on purpose. The engine's own constant, not a grammar key;
 * kept in this leaf module so every reader imports it without a cycle.
 */
export const REVISION_CEILING = 10;

const isMap = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isLine = value => typeof value === 'string' && value.trim() !== '' && !/[\r\n]/.test(value);

// ---------------------------------------------------------------------------
// Declared question ids
// ---------------------------------------------------------------------------

/** A node's heading in the prose: `## \`node-id\``. */
const NODE_HEADING = /^## `([a-z0-9-]+)`\s*$/;

/** A question-set line, its parenthesis optional: `**With question sets** (the studio's \`id\`):`. */
const QUESTION_LINE = /\*\*(With|Without) question sets\*\*(?:\s*\(([^)]*)\))?/;

/** The backticked id inside a question-set line's parenthesis, any qualifier before it. */
const QUESTION_ID = /`([a-z0-9-]+)`/;

/**
 * The qualifier that marks a declared id as a clarification: the word
 * `clarification` ahead of the id in a question-set line's parenthesis —
 * ``**With question sets** (clarification, `clarifications`)``. A
 * clarification asks a person what the task means; its answer may look like a
 * fact and still be a choice, so the run settles one as a fact only when the
 * second reader agreed it is one. Read from either line of the id.
 */
export const CLARIFICATION_MARK = 'clarification';

const CLARIFICATION_WORD = new RegExp(`\\b${CLARIFICATION_MARK}\\b`, 'i');

/**
 * The qualifier that marks a declared id for a change: the word `rework` ahead
 * of the id in a question-set line's parenthesis —
 * ``**With question sets** (rework, `scope-decisions`)`` or
 * ``(clarification, rework, `clarifications`)``. A request whose every
 * question reads as such an id, all of one kind, offers the person one change
 * to the whole set in place of answering it. Read from either line of the id.
 */
export const REWORK_MARK = 'rework';

const REWORK_WORD = new RegExp(`\\b${REWORK_MARK}\\b`, 'i');

/**
 * Every `{node, id}` a node-prose file names on its With/Without question-set
 * lines, in file order, each pair counted once. A line with no parenthesis — the
 * file's preamble, or a `With` line whose `Without` partner carries the id —
 * names no question. The file is walked as `guideRows` walks it, so a line
 * inside a fenced block — an example of a heading or a question-set line —
 * declares nothing.
 */
export function inNodeQuestions(text) {
  return questionLines(text).map(({ node, id }) => ({ node, id }));
}

/** Every `{node, id}` the prose marks as a clarification (`CLARIFICATION_MARK`), in file order, each once. */
export function inNodeClarifications(text) {
  return questionLines(text).filter(each => each.clarification).map(({ node, id }) => ({ node, id }));
}

/** Every `{node, id}` the prose marks for a change (`REWORK_MARK`), in file order, each once. */
export function inNodeReworks(text) {
  return questionLines(text).filter(each => each.rework).map(({ node, id }) => ({ node, id }));
}

/** The question-set lines' `{node, id, clarification, rework}`, each pair once, marked when any of its lines carries the mark. */
function questionLines(text) {
  const found = [];
  const seen = new Map();
  let node = null;
  for (const { text: line, fenced } of guideRows(text)) {
    if (fenced) continue;
    const heading = NODE_HEADING.exec(line);
    if (heading) {
      node = heading[1];
      continue;
    }
    const match = QUESTION_LINE.exec(line);
    if (!match || match[2] === undefined) continue;
    const id = QUESTION_ID.exec(match[2])?.[1];
    if (!id || node === null) continue;
    const qualifiers = match[2].slice(0, match[2].indexOf(`\`${id}\``));
    const marked = CLARIFICATION_WORD.test(qualifiers);
    const rework = REWORK_WORD.test(qualifiers);
    const key = `${node}\0${id}`;
    if (seen.has(key)) {
      if (marked) seen.get(key).clarification = true;
      if (rework) seen.get(key).rework = true;
      continue;
    }
    const entry = { node, id, clarification: marked, rework };
    seen.set(key, entry);
    found.push(entry);
  }
  return found;
}

/**
 * The question ids the prose companion beside `definitionFile` declares for
 * `node`, in file order. The companion is the definition's path with `.md` for
 * `.yml`/`.yaml`, the same file the engine reads a workflow's description
 * from. No companion — or no definition path — declares nothing, and every
 * question then reads as its own id.
 */
export function declaredQuestionIds(definitionFile, node) {
  return companionLines(definitionFile).filter(each => each.node === node).map(each => each.id);
}

/** The declared ids of `node` its companion marks as clarifications, in file order; `[]` with no companion. */
export function declaredClarificationIds(definitionFile, node) {
  return companionLines(definitionFile).filter(each => each.node === node && each.clarification).map(each => each.id);
}

/** The declared ids of `node` its companion marks for a change, in file order; `[]` with no companion. */
export function declaredReworkIds(definitionFile, node) {
  return companionLines(definitionFile).filter(each => each.node === node && each.rework).map(each => each.id);
}

function companionLines(definitionFile) {
  if (typeof definitionFile !== 'string' || definitionFile === '') return [];
  let text;
  try {
    text = fs.readFileSync(definitionFile.replace(/\.ya?ml$/i, '.md'), 'utf8');
  } catch {
    return [];
  }
  return questionLines(text);
}

// ---------------------------------------------------------------------------
// Classing
// ---------------------------------------------------------------------------

/**
 * Whether `policy` classes in-node questions for `workflow`: it names an
 * `unknown_family`, which every unlisted question reads as, or a `table` row
 * of `kind: question` for the workflow. The freeze records the answer.
 */
export function classesQuestions(policy, workflow) {
  if (!isMap(policy)) return false;
  if (typeof policy.unknown_family === 'string' && policy.unknown_family !== '') return true;
  return (Array.isArray(policy.table) ? policy.table : [])
    .some(row => isMap(row) && row.kind === 'question' && row.workflow === workflow);
}

/**
 * The words that mark a question as a choice: one that asks what should be, or
 * who may do something, has an answer that changes what the product does or who
 * may do it, so it is never a fact. Matched as whole words in the question's
 * text, without regard to case. The list is English: a question in another
 * language is caught by the second reader's raise alone.
 */
export const CHOICE_WORDS = Object.freeze(['should', 'shall', 'ought', 'who may', 'who can']);

const CHOICE_PATTERN = new RegExp(`\\b(?:${CHOICE_WORDS.map(word => word.replace(/ /g, '\\s+')).join('|')})\\b`, 'i');

/** Whether a question's text is worded as a choice (`CHOICE_WORDS`). */
export function choiceWorded(question) {
  return isMap(question) && typeof question.question === 'string' && CHOICE_PATTERN.test(question.question);
}

/** The lowest class a carried triage counts at when the policy itself classes the question not at all. */
const CARRIED_ALONE_FROM = 'consult';

/** The class a floor id sets, as the policy reads it. */
const FLOOR_CLASS = 'approve';

/**
 * The raise-only merge of the triage computed for a question with one it
 * already carried. The carried triage raises the class and adds to the floor,
 * and nothing else: the result is the computed triage, its `class` replaced
 * by the carried one only when that is higher (a tie keeps the computed one)
 * and its `floor` the union of both — a floor that way set reading as the
 * approval class, `raised_by: floor`, as a floor does wherever it applies. Every other key — the family, a band, a
 * proposal and its verdict — is the computed one's, so a carried triage never
 * records a family the policy did not give the question. With no computed
 * triage, a carried version-1 one gives `{version, class, floor?}` only when
 * its class is consult or above — one the run never settles — a floor id it
 * names reading as the approval class; a lower one is set aside, so the
 * question stays unclassed and is asked. A carried
 * triage of another version is ignored. A carried triage only ever raises, so
 * it can hold or ask more, never settle more. Neither side is changed; the
 * floor keeps its place after the class.
 */
export function raiseTriage(computed, carried) {
  const own = isMap(computed) ? computed : null;
  const kept = isMap(carried) && carried.version === 1 ? carried : null;
  if (kept === null) return own === null ? null : { ...own };
  if (own === null) {
    const floor = floorOf(kept);
    // A floor id sets the approval class however low the carried class is.
    const carriedClass = floor.length > 0 && CLASSES.indexOf(kept.class) < CLASSES.indexOf(FLOOR_CLASS) ? FLOOR_CLASS : kept.class;
    if (CLASSES.indexOf(carriedClass) < CLASSES.indexOf(CARRIED_ALONE_FROM)) return null;
    const bare = { version: kept.version, class: carriedClass };
    if (floor.length > 0) bare.floor = floor;
    return bare;
  }
  const { version, class: ownClass, floor: _floor, family, band, raised_by: raisedBy, ...rest } = own;
  const higher = CLASSES.indexOf(kept.class) > CLASSES.indexOf(ownClass) ? kept.class : ownClass;
  const floor = [...new Set([...floorOf(own), ...floorOf(kept)])];
  // A floor id sets the approval class, here as wherever else a floor applies.
  const floored = floor.length > 0 && CLASSES.indexOf(higher) < CLASSES.indexOf(FLOOR_CLASS);
  const merged = { version, class: floored ? FLOOR_CLASS : higher };
  if (floor.length > 0) merged.floor = floor;
  if (family !== undefined) merged.family = family;
  if (band !== undefined) merged.band = band;
  if (floored) merged.raised_by = RAISED_BY.floor;
  else if (raisedBy !== undefined) merged.raised_by = raisedBy;
  return { ...merged, ...rest };
}

function floorOf(triage) {
  return Array.isArray(triage.floor) ? triage.floor.filter(each => typeof each === 'string' && each !== '') : [];
}

/**
 * Class every question of a set `checkSet` accepted. Takes the set's
 * `questions`, the node's `reasons` as sent, the applied `policy`, the run's
 * `workflow` name, the node's `declaredIds`, the autonomy ceiling's `settles`,
 * whether a person can be asked (`canAsk`) and the node's `attempt`.
 *
 * Returns `{items, asking, askedTriage, faults, notes}`: the decision items to
 * record, in set order; the ids still to ask, in set order; the triage each
 * classed id still to ask was classed under, by id, for the answer it gets
 * later; every reason the write is refused — a `reasons` entry naming no
 * question of the set or carrying another key; and the notes of the proposals
 * and verdicts it did not take. When `faults` is non-empty nothing is to be
 * recorded.
 *
 * A question's `family` is the family the node proposes for it, and its
 * `reader` the second reader's `{verdict, reason}` on a proposal below the
 * first family. Which family applies is the policy's family rule
 * (`familyChoice`): a listed family at least as strict as the first is taken;
 * a listed lower one only with `agree`, an unfloored first family, a question
 * not worded as a choice (`choiceWorded`) and no triage carried on the
 * question; anything else leaves the first family, and the note `classed <id>
 * under <applied>, not the proposed <proposed>: <reason>` says why.
 *
 * A choice is never settled as a fact. A question worded as one has its
 * `record` class lifted to `consult`; a `raise` from the reader lifts any class
 * below `consult` to it, with a lowering proposed or none; `raised_by` names
 * the lift (`triageUnder`). An `agree` sent with no lowering proposal changes
 * nothing, and says so in a note printed after the proposal's.
 *
 * A classed question's triage records `proposed` whenever a family was
 * proposed, and `reader`, as sent, whenever a verdict was sent. Both are added
 * before the carried triage is merged (`raiseTriage`), which raises only the
 * class and the floor. A question the policy leaves unclassified ignores both
 * keys without a note, and a question with neither is classed under its row's
 * first family, with neither key.
 *
 * A question offering an option marked `person_act` is never settled: it
 * needs a person, so it is classed as if the ceiling settled nothing.
 *
 * A clarification — a question whose id reads as one of `clarificationIds`,
 * the declared ids its node's prose marks so — is settled as a fact only on
 * the reader's `agree`. With no verdict one that would be settled is classed
 * as if the ceiling settled nothing too — asked where a person can be, else
 * defaulted — and the note `did not settle <id>: …` says so; a `raise` has
 * already lifted it past settling.
 *
 * The ids still to ask are the unclassed and asked questions, and every
 * classed one with no default — no recommended option and no `default` —
 * whose outcome would settle or default it: nothing is invented for it, so it
 * is asked where a person can be, and elsewhere stays open as the node's
 * prose says. One that would be held is held with no choice taken
 * (`NO_CHOICE`, `no_choice: true`): a person decides it at the next
 * checkpoint. The rest of the set is classed either way.
 *
 * The caller decides whether to class at all (the run records that its policy
 * classes questions, and the policy hash matches): this function always does.
 */
export function classSet({ questions, reasons, policy, workflow, declaredIds, clarificationIds = [], settles, canAsk, attempt } = {}) {
  const list = Array.isArray(questions) ? questions : [];
  const faults = reasonFaults(reasons, new Set(list.map(question => question.id)));
  const sent = isMap(reasons) ? reasons : {};
  const items = [];
  const asking = [];
  const askedTriage = {};
  const notes = [];
  const round = Number(attempt);
  for (const question of list) {
    const proposed = typeof question.family === 'string' ? question.family : undefined;
    const reader = isMap(question.reader) ? question.reader : undefined;
    const choice = choiceWorded(question);
    const clarification = isClarification(question.id, declaredIds, clarificationIds);
    const asked = { policy, workflow, kind: 'question', id: question.id, declaredIds };
    const { family, reason, lower: lowering } = familyChoice({ ...asked, proposed, reader, carried: question.triage, choice });
    // What marks the question a choice, the wording first: each lifts the class it lists, never lowers one.
    const lifts = [...(choice ? [RAISED_BY.wording] : []), ...(reader?.verdict === VERDICT.raise ? [RAISED_BY.reader] : [])];
    const computed = triageUnder({ policy, family, lifts });
    // Nothing classed, nothing noted: a proposal and a verdict count only where the policy classes the question.
    if (computed !== null) {
      if (proposed !== undefined) computed.proposed = proposed;
      // Added before the carried merge, which keeps them as computed: a carried triage never writes either.
      if (reader !== undefined) computed.reader = { verdict: reader.verdict, reason: reader.reason };
      if (reason !== null) {
        notes.push(`classed ${question.id} under ${computed.family}, not the proposed ${proposed}: ${notTakenBecause(reason, reader)}`);
      }
      // A clarification's agreement is what lets it settle, and a marked
      // question's is what keeps its addressee, so each changes something.
      if (reader?.verdict === VERDICT.agree && !lowering && !clarification && !Object.hasOwn(question, 'addressee')) {
        notes.push(`the reader's agreement on ${question.id} changed nothing: it counts only with a proposed family below the first `
          + 'the policy lists for the question');
      }
    }
    const triage = raiseTriage(computed, question.triage);
    // A question offering an option only a person can take needs that person:
    // the run never settles it, whatever its class, so it is asked where
    // somebody can be and otherwise takes its default as a default.
    let own = needsPerson(question) ? null : settles;
    let { outcome, triage: recorded } = questionOutcome({ triage, settles: own, canAsk });
    // A clarification settles as a fact only once the second reader agreed it
    // is one. A raise never gets here: it has lifted the class past settling.
    if (outcome === 'settle' && clarification && reader?.verdict !== VERDICT.agree) {
      own = null;
      ({ outcome, triage: recorded } = questionOutcome({ triage, settles: own, canAsk }));
      notes.push(`did not settle ${question.id}: a clarification is settled as a fact only with the reader's agreement, and no verdict was sent`);
    }
    const chosen = defaultOf(question);
    if (outcome === 'ask' || outcome === 'unclassed' || (chosen === null && outcome !== 'hold')) {
      asking.push(question.id);
      // Kept for the answer: a reader of the run sees what an asked question was classed under.
      if (recorded !== null) askedTriage[question.id] = outcome === 'default' ? withoutAdvice(recorded) : recorded;
      continue;
    }
    const why = isMap(sent[question.id]) ? sent[question.id] : {};
    const item = {
      decision: chosen === null ? NO_CHOICE : chosen.map(option => option.label).join(LABEL_JOIN),
      by: outcome === 'settle' ? 'run' : 'default',
      question_id: question.id,
      question: oneLine(question.question),
    };
    if (chosen === null) item.no_choice = true;
    if (outcome === 'settle') {
      const rationale = why.rationale ?? chosen[0].description;
      if (typeof rationale === 'string' && rationale !== '') item.rationale = oneLine(rationale);
      if (recorded.class === RECORD_CLASS) {
        if (typeof why.assumption === 'string') item.assumption = why.assumption;
        if (typeof why.reversal === 'string') item.reversal = why.reversal;
      }
    } else if (outcome === 'hold' && typeof why.rationale === 'string') {
      item.rationale = why.rationale;
    }
    item.triage = recorded;
    if (Number.isInteger(round) && round > 1) item.attempt = round;
    items.push(item);
  }
  return faults.length
    ? { items: [], asking: [], askedTriage: {}, faults, notes: [] }
    : { items, asking, askedTriage, faults, notes };
}

/** A triage without the `advice` a default adds: a question left to ask has not been defaulted. */
function withoutAdvice(triage) {
  const { advice: _advice, ...rest } = triage;
  return rest;
}

/**
 * Why a proposed family was not applied, in the words of the classing note.
 * `what` is the item classed, a question or a gate: a gate has no second
 * reader, so a lower family proposed for one is never taken.
 */
function notTakenBecause(reason, reader, what = 'question') {
  switch (reason) {
    case FAMILY_REASON.unlisted: return `not listed for the ${what}`;
    case FAMILY_REASON.noRow: return `no policy row for the ${what}`;
    case FAMILY_REASON.flooredFirst: return 'the first family carries a floor';
    case FAMILY_REASON.choice: return 'the question is worded as a choice, which is never a fact';
    case FAMILY_REASON.carriesTriage: return 'the question carries a triage';
    case FAMILY_REASON.raised: return `the reader raised it: "${reader?.reason ?? ''}"`;
    default: return what === 'gate' ? 'a gate\'s family is never lowered' : 'no verdict sent, and a lower family needs the reader\'s agreement';
  }
}

// ---------------------------------------------------------------------------
// A gate's family, proposed by the step that closes before it
// ---------------------------------------------------------------------------

/** The summary key a closing step proposes the family of the gate after it under. */
export const GATE_FAMILY = 'gate_family';

/**
 * The families proposed for `gate` by the steps it closes, as `[{node,
 * family}]` in frozen order: the `gate_family` of each node the gate closes
 * directly (`closedBy`, read off the frozen needs) that was not skipped and
 * names one. A gate with no such step, or one the run did not freeze, has
 * none.
 */
export function gateProposals(doc, gate) {
  const nodes = isMap(doc?.workflow?.nodes) ? doc.workflow.nodes : {};
  if (!Object.hasOwn(nodes, gate)) return [];
  const entryOf = id => (Object.hasOwn(nodes, id) && isMap(nodes[id]) ? nodes[id] : {});
  const needs = id => (Array.isArray(entryOf(id).needs) ? entryOf(id).needs.map(String) : []);
  const { direct } = closedBy(gate, needs, id => entryOf(id).kind === 'gate');
  const summaries = isMap(doc?.node_summaries) ? doc.node_summaries : {};
  return frozenIds(nodes)
    .filter(id => direct.includes(id) && entryOf(id).status !== 'skipped')
    .map(id => ({ node: id, family: isMap(summaries[id]) && Object.hasOwn(summaries[id], GATE_FAMILY) ? summaries[id][GATE_FAMILY] : null }))
    .filter(each => typeof each.family === 'string' && each.family !== '');
}

/**
 * The triage of the gate `gate` under `policy`, with the families the steps it
 * closes proposed for it (`gateProposals`): `{triage, notes}`. The family is
 * `gateChoice`'s, so a proposal only raises the gate; `triage` is null when the
 * policy does not class the gate, and otherwise records `proposed` whenever a
 * family was proposed, as a question's does. `notes` name each proposal not
 * taken, as `{node, note}` in the classing note's words; a gate the policy
 * does not class notes nothing. Every reader of a gate's class reads it here.
 */
export function gateTriage({ doc, policy, workflow, gate } = {}) {
  const proposals = gateProposals(doc, gate);
  const choice = gateChoice({ policy, workflow, id: gate, proposals: proposals.map(each => each.family) });
  const triage = triageUnder({ policy, family: choice.family });
  if (triage === null) return { triage: null, notes: [] };
  if (choice.proposed !== undefined) triage.proposed = choice.proposed;
  const notes = choice.notTaken.map(({ proposed, reason }) => ({
    node: proposals.find(each => each.family === proposed).node,
    note: `classed ${gate} under ${triage.family}, not the proposed ${proposed}: ${notTakenBecause(reason, undefined, 'gate')}`,
  }));
  return { triage, notes };
}

/** Whether question `id` reads as a declared id its prose marks as a clarification. */
function isClarification(id, declaredIds, clarificationIds) {
  const marked = Array.isArray(clarificationIds) ? clarificationIds : [];
  return marked.length > 0 && marked.includes(declaredIdOf(id, declaredIds));
}

/** Whether a question offers an option marked `person_act` (`question-set.mjs`). */
function needsPerson(question) {
  return (Array.isArray(question.options) ? question.options : []).some(option => isMap(option) && option.person_act === true);
}

/** The options a question defaults to, in option order, or null when it names none. */
function defaultOf(question) {
  const named = Array.isArray(question.default) ? question.default : question.default === undefined ? [] : [question.default];
  const options = (Array.isArray(question.options) ? question.options : []).filter(option => named.includes(option.id));
  return options.length ? options : null;
}

/** Why the node's `reasons` cannot be taken: ids outside the set, other keys, values that are not one line. */
function reasonFaults(reasons, ids) {
  if (reasons === undefined || reasons === null) return [];
  if (!isMap(reasons)) return ['"reasons" must map a question id to {rationale?, assumption?, reversal?}'];
  const faults = [];
  for (const [id, entry] of Object.entries(reasons)) {
    if (!ids.has(id)) {
      faults.push(`"reasons" names "${id}", which is no question of the set`);
      continue;
    }
    if (!isMap(entry)) {
      faults.push(`"reasons.${id}" must be an object of ${REASON_KEYS.join(', ')}`);
      continue;
    }
    for (const [key, value] of Object.entries(entry)) {
      if (!REASON_KEYS.includes(key)) faults.push(`"reasons.${id}": the key "${key}" is not one of ${REASON_KEYS.join(', ')}`);
      else if (!isLine(value)) faults.push(`"reasons.${id}.${key}" must be one line of text`);
    }
  }
  return faults;
}

// ---------------------------------------------------------------------------
// Held items and their approvals
// ---------------------------------------------------------------------------

/**
 * A decision the writer classed: recorded `by: run` or `by: default`, with a
 * `triage` and the `question_id` it answers.
 */
export function isClassedItem(item) {
  return isMap(item) && CLASSED_BY.has(item.by) && isMap(item.triage)
    && typeof item.question_id === 'string' && item.question_id !== '';
}

/** A held item: a classed item whose triage is `held`. */
export function isHeld(item) {
  return isClassedItem(item) && item.triage.held === true;
}

/** A held item no choice was taken for (`NO_CHOICE`). */
export function isOpenHeld(item) {
  return isHeld(item) && item.no_choice === true;
}

/**
 * An approval item: recorded `by: operator` at a checkpoint's continue, naming
 * the owning `node` and the `question_id` of the held item it approves.
 */
export function isApproval(item) {
  return isMap(item) && item.by === 'operator'
    && typeof item.node === 'string' && item.node !== ''
    && typeof item.question_id === 'string' && item.question_id !== '';
}

/**
 * The run's summaries in frozen node order: the frozen nodes first (the
 * reserved `HELD_APPROVAL` entry skipped), then any other summary — the
 * reserved one among them — in recorded order.
 */
function summariesInOrder(doc) {
  const summaries = isMap(doc?.node_summaries) ? doc.node_summaries : {};
  const frozen = frozenIds(doc?.workflow?.nodes);
  const order = [...frozen, ...Object.keys(summaries).filter(id => !frozen.includes(id))];
  return order
    .filter(id => isMap(summaries[id]) && Array.isArray(summaries[id].decisions))
    .map(id => [id, summaries[id].decisions]);
}

/**
 * The key a held item and its approval share: the owning `node`, the item's
 * question id and its attempt (1 when absent). Every reader that matches an
 * approval to a held item matches on this.
 */
export function approvalKey(node, item) {
  return JSON.stringify([node, item.question_id, attemptNumber(item) ?? 1]);
}

/**
 * Every approval item in the run, in frozen node order of the summary that
 * records it: `{node, question_id, attempt, item, on}` — `node` the owning
 * node it names, `on` the checkpoint whose summary holds it.
 */
export function approvalsOf(doc) {
  // Gated as `outstandingHeld` is: only a classing run holds choices to approve.
  if (doc?.orchestrator?.classes_questions !== true) return [];
  return summariesInOrder(doc).flatMap(([on, decisions]) => decisions.filter(isApproval)
    .map(item => ({ node: item.node, question_id: item.question_id, attempt: attemptNumber(item) ?? 1, item, on })));
}

/**
 * Every held item no approval matches, in frozen node order:
 * `{node, question_id, attempt, item}`. A held item is approved by an approval
 * item with the same node, question id and attempt (1 when absent), wherever
 * in the run it is recorded. Only a run whose freeze recorded
 * `orchestrator.classes_questions: true` holds anything: elsewhere a held
 * triage was written by hand, never by the writer, and nothing waits on it.
 */
export function outstandingHeld(doc) {
  if (doc?.orchestrator?.classes_questions !== true) return [];
  const approved = new Set(approvalsOf(doc).map(each => approvalKey(each.node, each.item)));
  return summariesInOrder(doc).flatMap(([node, decisions]) => decisions
    .filter(item => isHeld(item) && !approved.has(approvalKey(node, item)))
    .map(item => ({ node, question_id: item.question_id, attempt: attemptNumber(item) ?? 1, item })));
}

/**
 * How many revise answers `node_summaries.held-approval` records: every
 * decision naming a `revise-<node>` option, a folded one not yet applied
 * included.
 */
export function heldRevisions(doc) {
  const own = doc?.node_summaries?.[HELD_APPROVAL];
  const answers = isMap(own) && Array.isArray(own.decisions) ? own.decisions : [];
  return answers.filter(item => isMap(item) && typeof item.option === 'string' && item.option.startsWith(REVISE_PREFIX)).length;
}

/**
 * A sub-run whose child may exist: a `workflow:` node recorded neither
 * `pending` nor `skipped`. Resetting one would adopt its finished child again;
 * one never started has no child, so a revise may reset it.
 */
export function startedSubrun(entry) {
  if (!isMap(entry) || entry.kind !== 'workflow') return false;
  const status = String(entry.status ?? 'pending');
  return status !== 'pending' && status !== 'skipped';
}

/**
 * The revises a frozen gate offers beside its own while choices are held for
 * approval, so a person who disagrees with one can send its step back from the
 * checkpoint in front of them, without approving the rest: one
 * `revise-<node>` per node owning an outstanding held item (`outstandingHeld`),
 * in frozen order, as `{id, reruns}` — `reruns` the owning node. Offered only
 * for a node behind the gate (in its needs closure) that none of the gate's
 * own revises (`reruns`) already re-runs, whose stretch holds no sub-run that
 * has started (`startedSubrun`), and whose id is none of the gate's own
 * options (`offered`, plus the frozen `reruns` and `sets` keys). None once the
 * gate's revisions are spent (`REVISION_CEILING`, counted on its attempt).
 * The stretch is the gate's own revise stretch from the owning node: that node,
 * every node behind the gate whose needs reach it, and the gate.
 */
export function gateHeldRevises(doc, gate, { offered = [] } = {}) {
  const nodes = isMap(doc?.workflow?.nodes) ? doc.workflow.nodes : {};
  const entry = Object.hasOwn(nodes, gate) && isMap(nodes[gate]) ? nodes[gate] : null;
  if (entry === null || entry.kind !== 'gate') return [];
  const attempt = Number(entry.attempt);
  if (Number.isInteger(attempt) && attempt > REVISION_CEILING) return [];
  const owners = [...new Set(outstandingHeld(doc).map(each => each.node))];
  if (!owners.length) return [];
  const needsOf = id => (Object.hasOwn(nodes, id) && isMap(nodes[id]) && Array.isArray(nodes[id].needs) ? nodes[id].needs.map(String) : []);
  const closure = from => {
    const seen = new Set();
    const pending = [...needsOf(from)];
    while (pending.length) {
      const next = pending.pop();
      if (seen.has(next)) continue;
      seen.add(next);
      pending.push(...needsOf(next));
    }
    return seen;
  };
  const behind = closure(gate);
  const own = isMap(entry.reruns) ? Object.values(entry.reruns).filter(target => typeof target === 'string') : [];
  const taken = new Set([...offered, ...Object.keys(isMap(entry.reruns) ? entry.reruns : {}), ...Object.keys(isMap(entry.sets) ? entry.sets : {})]);
  const ids = frozenIds(nodes);
  return owners.filter(owner => behind.has(owner)
    && !own.some(target => target === owner || closure(owner).has(target))
    && !taken.has(`${REVISE_PREFIX}${owner}`)
    && !ids.some(id => (id === owner || (behind.has(id) && closure(id).has(owner))) && startedSubrun(nodes[id])))
    .map(owner => ({ id: `${REVISE_PREFIX}${owner}`, reruns: owner }));
}

/**
 * Whether `decision`, recorded on a frozen gate, is a held-choice revise the
 * reset has applied (`gateHeldRevises`): it names `revise-<node>`, its
 * `reruns` that node and an `attempt`. History, kept as any applied revise is.
 */
export function isAppliedHeldRevise(decision) {
  return isMap(decision) && typeof decision.option === 'string' && typeof decision.reruns === 'string'
    && decision.option === `${REVISE_PREFIX}${decision.reruns}` && Object.hasOwn(decision, 'attempt');
}

/**
 * The options `HELD_APPROVAL` offers: `continue`, a `revise-<node>` for each
 * node owning an outstanding held item in frozen order, then `stop`.
 * `revision` is the revise items already recorded (`heldRevisions`) plus one;
 * past `REVISION_CEILING` the revises are `spent` and are not offered. While a
 * held question with no choice yet waits (`isOpenHeld`), continue is not
 * offered either: a revise of its step, with the choice in the note, settles
 * it. `recommended` is continue, else the revise of the first step holding
 * such a question, else stop. Returns `{revision, spent, recommended,
 * options, revises}`, each option `{id, effect, reruns?, recommended?}`;
 * `revises` is every revise option the held items call for, spent or not.
 */
export function heldApprovalOptions(doc) {
  const revision = heldRevisions(doc) + 1;
  const spent = revision > REVISION_CEILING;
  const waiting = outstandingHeld(doc);
  const owners = [...new Set(waiting.map(each => each.node))];
  const revises = owners.map(node => ({ id: `${REVISE_PREFIX}${node}`, effect: 'revise', reruns: node }));
  // A held question with no choice yet is settled by a revise of its step,
  // the choice in the note: no continue is offered while one waits.
  const open = waiting.find(each => isOpenHeld(each.item));
  const offered = [
    ...(open ? [] : [{ id: 'continue', effect: 'continue' }]),
    ...(spent ? [] : revises),
    { id: 'stop', effect: 'stop' },
  ];
  const recommended = !open ? 'continue' : spent ? 'stop' : `${REVISE_PREFIX}${open.node}`;
  return {
    revision,
    spent,
    recommended,
    options: offered.map(option => (option.id === recommended ? { ...option, recommended: true } : option)),
    revises,
  };
}

/** The words `HELD_APPROVAL`'s continue and stop are shown and recorded by. */
const HELD_LABELS = { continue: 'Approve and finish', stop: 'Stop' };

/**
 * The label of one of `HELD_APPROVAL`'s options: "Approve and finish", "Stop",
 * or "Revise <step>" for a `revise-<node>`, the step named by `title(node)`.
 * Any other option reads as its id.
 */
export function heldApprovalLabel(option, title = id => id) {
  if (Object.hasOwn(HELD_LABELS, option)) return HELD_LABELS[option];
  if (typeof option === 'string' && option.startsWith(REVISE_PREFIX)) return `Revise ${title(option.slice(REVISE_PREFIX.length))}`;
  return String(option);
}

/**
 * The owed nodes that keep `HELD_APPROVAL` from being asked, by id in the order
 * given: every entry of `owed` but a `running` node no frozen node needs — the
 * closing node, while it runs. Empty when it is askable.
 */
export function heldApprovalBlockers(doc, owed) {
  const nodes = isMap(doc?.workflow?.nodes) ? doc.workflow.nodes : {};
  const needed = new Set(Object.entries(nodes)
    .filter(([id, entry]) => id !== HELD_APPROVAL && isMap(entry) && Array.isArray(entry.needs))
    .flatMap(([, entry]) => entry.needs.map(String)));
  return (Array.isArray(owed) ? owed : [])
    .filter(each => !(each.status === 'running' && !needed.has(each.id)))
    .map(each => each.id);
}

/**
 * Whether `HELD_APPROVAL` is the run's current checkpoint: no other gate is
 * pending on a driver (`gate_pending` null, or naming it), it is askable —
 * nothing blocks it (`heldApprovalBlockers`), or it is raised `before` the
 * next checkpoint, which cannot revise the step holding a question with no
 * choice yet (`heldApprovalBefore` in `gate-brief.mjs`) — and held items are
 * outstanding, so no continue has approved them since they were recorded.
 */
export function heldApprovalCurrent(doc, owed, before = null) {
  const pending = doc?.orchestrator?.gate_pending;
  const free = pending === null || pending === undefined || (isMap(pending) && pending.node === HELD_APPROVAL);
  const askable = before !== null || heldApprovalBlockers(doc, owed).length === 0;
  return free && askable && outstandingHeld(doc).length > 0;
}

/** The outstanding held questions no choice was taken for (`isOpenHeld`), as `outstandingHeld` lists them. */
export function openHeld(doc) {
  return outstandingHeld(doc).filter(each => isOpenHeld(each.item));
}

/**
 * Whether a driven answer to `HELD_APPROVAL` has been folded into the state:
 * the latest decision under `node_summaries.held-approval` names an option and
 * carries no `attempt` — a revise the reset has applied carries one. Read off
 * the summary, never a node status.
 */
export function heldApprovalFolded(doc) {
  const own = doc?.node_summaries?.[HELD_APPROVAL];
  const answers = isMap(own) && Array.isArray(own.decisions) ? own.decisions.filter(item => isMap(item) && typeof item.option === 'string') : [];
  const latest = answers.at(-1);
  return latest !== undefined && !Object.hasOwn(latest, 'attempt');
}
