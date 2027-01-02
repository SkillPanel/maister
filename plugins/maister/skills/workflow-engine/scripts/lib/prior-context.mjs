/**
 * The prior-phase context block, rendered from state for a delegate prompt.
 *
 * Why this module exists at all. Every artifact-writing delegate must receive
 * the prior phases' decisions and risks complete — N items in state arriving as
 * N distinct items, none dropped and none merged. That rule was stated in the
 * workflow definitions and in the framework patterns, and measured across four
 * attended runs it held in one delegate prompt out of three. The diagnosis the runs support is narrow: the rule holds where the
 * lift is mechanical and happens once — the state write, which a writer now
 * performs — and fails where a node *composes a prompt afresh* from an artifact
 * it has already read, under length pressure. Thirteen items become seven
 * clauses on one line, and nothing in the prompt records that they were ever
 * thirteen.
 *
 * So the composing step is removed. This module turns the run's
 * `node_summaries` into text a node pastes, and a node that pastes cannot
 * condense. The counts are printed beside every list for the same reason: a
 * reader — operator or reviewer — can hold the output against state without
 * reading state, and a truncation shows up as a number that does not match its
 * own bullets.
 *
 * A decision is one line: its number in its node's list, what was decided, who
 * settled it and its question id. The rest of the item — the rationale, the
 * question, the answer, the recommendation — stays in state, at the path the
 * passage gives once (`node_summaries.<node>.decisions[n]`), for a delegate to
 * open when it needs the reasoning. Every decision is still printed, so the
 * binding rule holds; each is only shorter.
 *
 * What it does not do. It does not write. It reads the state file, renders, and
 * returns; there is no patch, no temp file, no key introduced. `node_summaries`
 * is a key the state contract already defines and the run already carries.
 *
 * Every run is served the same way: the passage is `node_summaries` whether or
 * not the workflow has a context block, and a `<context>.phase_summaries` an
 * older run carries is not read — only announced, by one `legacy-mirror-ignored`
 * warning that counts its decisions and risks (`legacyMirrorWarning`).
 *
 * Zero dependencies, `node:` builtins only, Node >= 20.
 */

import fs from 'node:fs';
import path from 'node:path';
// The one state reader (`state-read.mjs`): this module used to carry its own,
// which is exactly the duplication that reader exists to end.
import { parse, isPlainObject } from './state-read.mjs';
// A revise the run is in the middle of is found the way `resume-check` finds it.
import { openRevision } from './revise.mjs';
import { labelOf } from './display.mjs';
import { reread } from './gate-brief.mjs';
import { REPLIES, changesAskedOf, choicesToSettle, numberedLines, sameAnswer } from './change-replies.mjs';
import { PROVENANCE_KEYS, compareStamps, decisionOf, noteInline, noteLines, riskOf, riskTagText, riskText } from './items.mjs';
import { asShown } from './point-record.mjs';
import { approvalKey, isOpenHeld, outstandingHeld } from './question-triage.mjs';
// What each open product choice of the run stands at, from the one module that says.
import { runChoices } from './open-choices.mjs';
import { weightOf } from './risk-weight.mjs';
// The run block an artifact writer's prompt opens with, so that one call
// fetches both passages and the two can never be pasted out of order.
import { runContext } from './run-context.mjs';
import { legacyMirrorWarning } from './state.mjs';
import { keptWork } from './reopened.mjs';

/**
 * The two fields the artifact summary contract is written against. They lead
 * every node section and they are printed even when empty, because an absent
 * list and an empty one are different facts and a delegate is owed the
 * difference.
 */
const CONTRACT_LISTS = ['decisions', 'risks'];

/** Printed first when present: one line of orientation before the items. */
const LEAD = 'summary';

/** Not printed as fields: `summary` leads the section, and `node` would only repeat the heading's key. */
const HEADING_FIELDS = new Set(['node', LEAD]);

/**
 * Summary fields the writer keeps for itself: `asking`, the questions a
 * classing write left the node to ask. It is bookkeeping that goes stale once
 * the node asks, never context a delegate acts on, so it is not printed.
 */
const WRITER_FIELDS = new Set(['asking']);

/**
 * The notes an unapproved held item is printed with: a choice is provisional
 * until a person approves it, and a question with no choice yet has none.
 */
const HELD_NOTE = '(held — awaiting approval)';
const NO_CHOICE_NOTE = '(held — no choice yet)';

/**
 * Render the prior-phase context of the run whose state file is `state`.
 *
 * Returns `{ok, text, errors}`. `text` is printed on stdout whether or not the
 * run has recorded anything yet: a run at its first node prints the sentence
 * saying so, which is a fact a delegate needs and an empty stdout is not.
 *
 * With `node`, the node's run context comes first, then one blank line, then
 * exactly the text this verb prints without it. Its refusals are this verb's
 * and stop it before anything is rendered; its warnings are passed on. Without
 * `node`, nothing about the output changes.
 */
export function priorContext({ state, background = false, node = null }) {
  if (node === null) return priorPhases({ state, background });
  const context = runContext({ state, node });
  if (!context.ok) return context;
  const prior = priorPhases({ state, background });
  if (!prior.ok) return prior;
  return { ok: true, text: `${context.text}\n${prior.text}`, errors: [], warnings: [...(context.warnings ?? []), ...prior.warnings] };
}

function priorPhases({ state, background }) {
  let raw;
  try {
    raw = fs.readFileSync(state, 'utf8');
  } catch (err) {
    return refuse('state-unreadable', `${state} cannot be read: ${err.message}`);
  }

  let doc;
  try {
    doc = parse(raw);
  } catch (err) {
    return refuse('state-unreadable', `${state} cannot be read as a state document: ${err.message}`);
  }

  // A run — one the engine froze, or one whose nodes have recorded summaries —
  // is always rendered from `node_summaries`; a file that is neither is not a
  // run this verb can say anything about.
  const nodes = asShown(doc).node_summaries;
  if (!isPlainObject(doc.workflow) && (nodes === undefined || nodes === null)) {
    return refuse('prior-context-absent',
      `${state} carries no node_summaries and no workflow block, so there is no prior context to render`);
  }
  if (nodes !== undefined && nodes !== null && !isPlainObject(nodes)) {
    return refuse('prior-context-absent', 'node_summaries is not a map, so its entries cannot be rendered');
  }
  // A held choice no approval matches yet is printed as provisional.
  const held = new Map(outstandingHeld(doc).map(each => [approvalKey(each.node, each.item), isOpenHeld(each.item) ? NO_CHOICE_NOTE : HELD_NOTE]));
  const mirror = legacyMirrorWarning(doc);
  return {
    ok: true,
    text: render(isPlainObject(nodes) ? nodes : {}, background, held, path.dirname(path.resolve(state)), choiceNotes(doc)) + revisionOf(doc, path.dirname(path.resolve(state))) + setChangesText(doc) + keptText(doc),
    errors: [],
    warnings: mirror === null ? [] : [mirror],
  };
}

/**
 * The operator's note, while the run is re-running a stretch they sent back.
 * It is the one input the re-run has that the first attempt did not, so it is
 * printed under its own heading after the prior context rather than left among
 * the gate's decisions, where a delegate would read it as history. Nothing when
 * no revise is open, or when its reset has not happened yet.
 */
function revisionOf(doc, runDir) {
  const open = openRevision(doc);
  if (!open || !open.applied || !open.note) return '';
  const label = optionLabel(doc, runDir, open.gate, open.option);
  const lines = noteLines(open.note);
  return [
    `## Revision requested — ${open.gate}`,
    '',
    `The user sent this run back from \`${open.gate}\` to re-run \`${open.reruns}\` `
      + `(revision ${open.revision} at that checkpoint). The note is binding: revise the earlier output in place to `
      + 'address it, keep what it does not reopen, and say in the summary what changed.',
    '',
    `Option: \`${open.option}\`${label === null ? '' : ` — ${label}`}`,
    ...(lines.length > 1
      ? ['Note, one point per line:', ...lines.map((line, index) => `${index + 1}. ${line}`), '',
        `\`${open.reruns}\` replies to every line (\`${REPLIES}\` on its summary); a later step that does the rest of a line replies to that line again.`]
      : [`Note: ${lines[0] ?? ''}`]),
    ...(choicesToSettle(doc, open.reruns).length
      ? ['', `When the note names the answer to an open choice above, \`${open.reruns}\` takes it as decided. A delegate returns the choice's name and the note's own words for the answer; the session records it.`]
      : []),
    '',
    '',
  ].join('\n');
}

/**
 * The note of each running step whose question set a person asked to change,
 * under a heading of its own, for the delegates that step sends out. Its lines
 * carry the numbers the step's brief gives them, after a checkpoint's.
 */
function setChangesText(doc) {
  const nodes = isPlainObject(doc.workflow?.nodes) ? doc.workflow.nodes : {};
  return Object.keys(nodes).filter(id => !['pending', 'completed', 'skipped'].includes(nodes[id]?.status ?? 'pending')).map(id => {
    const all = numberedLines(changesAskedOf(doc, id));
    const lines = all.filter(each => each.change.gate === undefined);
    if (lines.length === 0) return '';
    return [
      `## Change requested — the question set of ${id}`,
      '',
      `The user answered the questions of \`${id}\` with a change to the whole set. The note is binding: apply it to the step's own output and keep what it does not touch.`,
      '',
      ...(all.length > 1 ? ['Note, one point per line:', ...lines.map(({ number, text }) => `${number}. ${text}`)] : [`Note: ${lines[0].text}`]),
      '',
      `Return what you did for each line; \`${id}\` records the replies (\`${REPLIES}\` on its summary).`,
      '',
      '',
    ].join('\n');
  }).join('');
}

/** The work kept although a person changed an answer before it, for the steps after: where the two differ, the new answer holds. */
function keptText(doc) {
  const lines = keptWork(doc).flatMap(({ changed, steps }) => [
    ...changed.map(each => `- "${each.question}" was "${each.was}" and is now "${each.answer}".`),
    `- Written before that and kept, so the new answer holds where they differ: ${steps.map(each => `${each.step}${each.documents.length ? ` (${each.documents.join(', ')})` : ''}`).join('; ')}.`]);
  return lines.length ? ['## Answers changed after work was built on them', '', ...lines, '', ''].join('\n') : '';
}

/** The label the picker showed for `option` of `gate` in the run's definition, or null when the definition cannot be read. */
function optionLabel(doc, runDir, gate, option) {
  try {
    const current = reread(doc, isPlainObject(doc.workflow) ? doc.workflow : {}, runDir);
    return current.graph === null ? null : labelOf(current.display.option_labels, gate, option);
  } catch {
    return null;
  }
}

function refuse(code, message) {
  return { ok: false, text: '', errors: [{ code, message: `${code}: ${message}` }] };
}

// ---------------------------------------------------------------------------
// rendering
// ---------------------------------------------------------------------------

/**
 * The paste-ready block.
 *
 * Markdown, because that is what a delegate prompt already is, and because a
 * bullet is the one form that cannot quietly hold two items.
 */
function render(summaries, background = false, held = new Map(), taskDir = '.', choiceNote = () => '') {
  // Every entry the state writer records is a map — it refuses any other shape —
  // so an entry that is not one was written by hand, and is not read.
  const entries = Object.entries(summaries).filter(([, value]) => isPlainObject(value));
  const out = [];

  let decisions = 0;
  let risks = 0;
  for (const [, entry] of entries) {
    decisions += listOf(entry.decisions).length;
    risks += listOf(entry.risks).length;
  }

  const counts = 'Pasted from `node_summaries` in this run\'s `orchestrator-state.yml`: '
    + `${entries.length} ${entries.length === 1 ? 'node' : 'nodes'}, ${decisions} `
    + `${decisions === 1 ? 'decision' : 'decisions'}, ${risks} ${risks === 1 ? 'risk' : 'risks'}. `;
  if (background) {
    out.push('## Background — what earlier phases decided');
    out.push('');
    out.push(`${counts}These are background for a document written for end users: keep what you write consistent `
      + 'with them, and do not reproduce them. No list of decisions, risks or run history belongs in the document, '
      + `and none of their internal codes or wording does either. ${recordSentence(taskDir)}`);
  } else {
    out.push('## Prior-phase context — decisions and risks carried forward');
    out.push('');
    out.push(`${counts}These are binding. Every item below is one item in state — do not drop one, `
      + `do not merge two, and do not re-word them. ${recordSentence(taskDir)}`);
    if (entries.some(([, entry]) => listOf(entry.risks).some(item => pointNote(item) !== ''))) {
      out.push('', 'A risk\'s `point` is its name in the run\'s record, never part of its text: no document carries it.');
    }
    if (entries.some(([, entry]) => listOf(entry.risks).some(item => weightNote(item) !== ''))) {
      out.push('', 'What follows a risk as `holds`, `why`, `settled_by` or `cause` says what it holds up, and is no part of its text either.');
    }
    if (entries.some(([, entry]) => listOf(entry.risks).some(item => markNote(item) !== ''))) {
      out.push('', 'Nor is `harm`, what it could do to somebody, or `left`, why it is still open. A point with a harm stays listed until a step sends it settled with `proof` or a person accepts it; a choice is settled by the person\'s recorded answer.');
    }
  }
  out.push('');

  if (!entries.length) {
    out.push(`No node has recorded a summary yet: this is the run's first artifact-writing node, `
      + 'and there is no prior decision or risk to carry forward.');
    out.push('');
    return `${out.join('\n')}\n`;
  }

  for (const [key, entry] of entries) {
    out.push(`### ${key}`);
    out.push('');
    const lead = scalarText(entry[LEAD]);
    if (lead) {
      out.push(`Summary: ${lead}`);
      out.push('');
    }
    const heldNote = item => (held.size > 0 && isPlainObject(item) && typeof item.question_id === 'string' ? held.get(approvalKey(key, item)) ?? '' : '');
    for (const field of CONTRACT_LISTS) out.push(...section(field, listOf(entry[field]), true, heldNote, key, item => `${choiceNote(item)}${background ? '' : `${pointNote(item)}${weightNote(item)}${markNote(item)}`}`));
    for (const [field, value] of Object.entries(entry)) {
      // A reply means something only beside the line it answers, which the revision section and the checkpoint carry.
      if (HEADING_FIELDS.has(field) || WRITER_FIELDS.has(field) || CONTRACT_LISTS.includes(field) || field === REPLIES) continue;
      if (Array.isArray(value)) out.push(...section(field, listOf(value), false));
      else {
        const text = scalarText(value);
        if (text) out.push(`${label(field)}: ${text}`, '');
      }
    }
  }

  return `${out.join('\n')}\n`;
}

/**
 * One labelled list. `always` keeps `decisions` and `risks` on the page when
 * they are empty — the state said "none", and a delegate that is told nothing
 * cannot tell that apart from a node that forgot.
 */
function section(field, items, always, heldNote = () => '', node = null, choiceNote = () => '') {
  if (!items.length && !always) return [];
  if (!items.length) return [`${label(field)} (0): none recorded.`, ''];
  const note = item => (field === 'decisions' ? heldNote(item) : '');
  const text = (item, index) => (field === 'decisions' && node !== null ? decisionLine(index, item) : listItemText(field, item));
  const choice = item => (field === 'risks' ? choiceNote(item) : '');
  const line = (item, index) => `- ${text(item, index)}${choice(item)}${note(item) ? ` ${note(item)}` : ''}`;
  return [`${label(field)} (${items.length}):`, ...items.map(line), ''];
}

/**
 * What a later step is told about an open product choice a risk holds, as a
 * function of one risk item: the text to print after it, or ''. An unanswered
 * one gives its name, which a step asks under; a left-open one adds where it
 * was gone past and that no step settles it; an answered one gives the way
 * chosen, and the note of a revise applied at the same checkpoint after the
 * pick, which stands where the two differ; a note sent in the pick's own answer
 * is no later one (`sameAnswer`).
 */
function choiceNotes(doc) {
  // Every name a choice goes by, so a copy recorded under another name reads as it.
  const known = new Map(runChoices(doc).flatMap(each => [...each.names, each.choice].map(name => [name, each])));
  if (known.size === 0) return () => '';
  return item => {
    const read = riskOf(item);
    const each = read?.ways ? known.get(read.choice) : undefined;
    if (each === undefined) return '';
    if (each.state === 'left-open') {
      return ` — choice: ${each.choice} — left open at ${each.at}: do not settle it; a step that needs the answer asks it under this name`;
    }
    if (each.state !== 'answered') return ` — choice: ${each.choice}`;
    const note = laterNote(doc, each);
    return ` — answered${each.item.answered_in === undefined ? '' : ` in the sub-run ${each.at}`}: ${each.answer}${note === null ? '' : ` — the later note stands where they differ: "${note}"`}`;
  };
}

/** The name an open point goes by (`pointName`), as a later step is told it after the item, or ''. */
function pointNote(item) {
  const risk = riskOf(item);
  return risk?.point && (risk.tag === 'open' || risk.tag === 'later') ? ` — point: ${risk.point}` : '';
}

/** What an open point holds up as a later step is told it after the point's name, one `<key>: <value>` each, or ''. */
function weightNote(item) {
  const risk = riskOf(item);
  return risk === null ? '' : Object.entries(weightOf(risk)).map(([key, value]) => ` — ${key}: ${value}`).join('');
}

/** What an open point says it could do to somebody, and why it is still open, as `weightNote` prints a mark; or ''. */
function markNote(item) {
  const risk = riskOf(item);
  return risk === null || (risk.tag !== 'open' && risk.tag !== 'later') ? '' : ['harm', 'left'].filter(key => risk[key] !== undefined).map(key => ` — ${key}: ${risk[key]}`).join('');
}

/** The note of the latest revise applied at the checkpoint that holds a pick, given after it, or null. */
function laterNote(doc, choice) {
  const entry = isPlainObject(doc.node_summaries?.[choice.at]) ? doc.node_summaries[choice.at] : null;
  const revises = listOf(entry?.decisions).filter(item => isPlainObject(item) && typeof item.option === 'string'
    && Object.hasOwn(item, 'attempt') && typeof item.note === 'string' && scalarText(item.note) !== '' && compareStamps(item.at, choice.item?.at) >= 0
    && !sameAnswer(item, choice.item));
  const latest = revises.reduce((held, next) => (held === undefined || compareStamps(next.at, held.at) >= 0 ? next : held), undefined);
  return latest === undefined ? null : noteInline(latest.note);
}

/** The state file every decision's record is in, by its name in the task directory. */
const STATE_FILE = 'orchestrator-state.yml';

/**
 * The sentence after the rule: where each decision's full record is. A decision
 * is printed as one line — its number, what was decided, who settled it and its
 * question id — and its record holds the rest, which a delegate opens only when
 * it needs the reasoning; every decision is still printed. The path is given
 * once, with the number and the section heading filling it in, because a path
 * repeated on every line cost more than the fields it replaced.
 */
function recordSentence(taskDir) {
  return 'Each decision is one line: its number `[n]`, what was decided, who settled it (`by`) and its question `id` when it has one. '
    + `Its full record — the rationale, the question and the answer — is \`node_summaries.<node>.decisions[n]\` in ${path.join(taskDir, STATE_FILE)}, `
    + '`<node>` being the heading of its section; open it when you need the reasoning behind a decision.';
}

/**
 * One decision as one line: its number in its node's list, which with the
 * section heading is the path of its full record, its text, who settled it and
 * its question id when it has one. An item that holds no decision text keeps
 * its own rendering after the number.
 */
function decisionLine(index, item) {
  const decision = decisionOf(item);
  if (decision === null) return `[${index}] ${listItemText('decisions', item)}`;
  const id = typeof decision.question_id === 'string' && decision.question_id !== '' ? ` — id: ${scalarText(decision.question_id)}` : '';
  return `[${index}] ${scalarText(decision.decision)} — by: ${decision.by}${id}`;
}

/**
 * The bookkeeping a typed decision carries — when and through which surface it
 * was answered, the reserved triage block, the assumption and the reversal a
 * settled record-class choice is kept with, the no-choice mark a held
 * question carries (its note says it instead), and the answer's provenance (who
 * acted, for whom, under which rule, on what evidence, what it overrode) —
 * which says nothing a delegate acts on.
 */
const RECORD_ONLY = new Set(['at', 'via', 'triage', 'assumption', 'reversal', 'no_choice', ...PROVENANCE_KEYS]);

/**
 * One item of a contract list. A typed risk reads `<tag>: <risk> → <change>`,
 * the way a run wrote one before risks were typed, so a delegate reads one form
 * either way; a typed decision keeps its fields by name, less its bookkeeping. A
 * string is its own text, exactly as written.
 */
function listItemText(field, item) {
  if (field === 'risks' && isPlainObject(item)) {
    const risk = riskOf(item);
    if (risk) return `${riskTagText(risk)}: ${riskText(risk)}`;
  }
  if (field === 'decisions' && isPlainObject(item)) {
    return itemText(Object.fromEntries(Object.entries(item).filter(([key]) => !RECORD_ONLY.has(key))));
  }
  return itemText(item);
}

function label(field) {
  const words = String(field).replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function listOf(value) {
  return Array.isArray(value) ? value : [];
}

/**
 * One item, on one line.
 *
 * A scalar item is its own text. A mapped item — the `{decision, rationale}`
 * pair the summary contract asks for, and the `{path, label, html}` an artifact
 * entry carries — is spelled field by field, joined by an em dash, keeping the
 * field names so that nothing is lost by a reader who cannot see the state.
 * Null-valued fields are dropped rather than printed as `null`, which is noise
 * in a prompt and never information.
 */
function itemText(item) {
  if (!isPlainObject(item)) {
    if (Array.isArray(item)) return item.map(itemText).join('; ');
    return scalarText(item) || 'null';
  }
  const parts = [];
  for (const [field, value] of Object.entries(item)) {
    if (Array.isArray(value)) {
      if (value.length) parts.push(`${field}: ${value.map(itemText).join('; ')}`);
      continue;
    }
    const text = isPlainObject(value) ? itemText(value) : scalarText(value);
    if (text) parts.push(`${field}: ${text}`);
  }
  return parts.length ? parts.join(' — ') : 'null';
}

/**
 * A scalar as prompt text. Newlines are folded to spaces: an item is one line,
 * and an embedded newline would turn one item into two on the page — the exact
 * miscount the counts beside each list exist to make visible.
 */
function scalarText(value) {
  if (value === undefined || value === null) return '';
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  if (typeof value !== 'string') return '';
  return value.replace(/\s*\n\s*/g, ' ').trim();
}
