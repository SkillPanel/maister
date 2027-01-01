/**
 * The question record: the call the question tool is handed, kept beside the
 * run's state so a host hook that can replace a tool call's arguments hands
 * this file over in place of the call the session retyped (a session retyping
 * a long brief rewords and shortens it). The record is a convenience, never a
 * verb's result: a run directory it cannot be written to leaves the printed
 * call as it is.
 *
 * This module owns the four file names and the writes that touch them, so the
 * verbs that print a call, the state writer and the hooks agree on them:
 *
 *   ASK_RECORD       the call as printed, replaced by each question
 *   ASK_RESULT       the note the Copilot, Codex, Antigravity CLI and opencode
 *                    builds' after-question hook leaves (who answered the last
 *                    question)
 *   ASK_RESULT_USED  the note once retired
 *   ASK_LABELS       on Codex, the label map of the call as printed: per
 *                    question id, each option's label, its `(Recommended)`
 *                    suffix dropped, mapped to the option id it stands for —
 *                    for an item question of a split multi-select, to
 *                    `{question, option}`, the original question's id and the
 *                    option's. Codex's question tool returns labels, and the
 *                    engine records option ids; the outcome hook maps one to
 *                    the other through it, and only reads it. On the
 *                    Antigravity CLI the map is keyed by position, `A1`,
 *                    `A2`, … in call order, each `{question, multi, labels}`:
 *                    the question id, whether it is a multi-select, and each
 *                    label, its mark dropped, mapped to its option id or, for
 *                    a revise's note, the note it sends. On opencode, an
 *                    array in call order, one entry a question,
 *                    `[{id, labels: {<label>: <option id>}}]`: its call
 *                    carries no question id, and its answer is one label list
 *                    a question, read by position.
 *
 * Every question recorded retires the note left by the one before it — on the
 * Copilot, Codex, Antigravity CLI and opencode builds — so a person's answer
 * to that question never counts for this one. The one exception is a later
 * page of a split multi-select on Codex, whose answers add to the note the
 * earlier page left.
 */
import fs from 'node:fs';
import path from 'node:path';

import { SHIPPED_HOST } from '../../../../lib/host.mjs';
import { shellPath } from '../../../../lib/shell-path.mjs';

export const ASK_RECORD = '.ask.json';
export const ASK_RESULT = '.ask.result.json';
export const ASK_RESULT_USED = '.ask.result.used.json';
export const ASK_LABELS = '.ask.labels.json';

/** The hosts whose after-question hook leaves a note, which every new question retires. */
const NOTE_HOSTS = new Set(['copilot', 'codex', 'agy', 'opencode']);

/**
 * The `question:` line each host's brief prints above its question. Copilot's
 * names the schema keys a session left out of its first call, its hook being
 * only the safety net, and what an answer left empty is.
 */
export const QUESTION_LINE = {
  claude: "question: printed last, below — the question tool's arguments, whole: pass them exactly as printed, each option's label and description, never rebuilt",
  copilot: "question: printed last, below — pass it to the question tool whole, exactly as printed, its requestedSchema's type and required included, never rebuilt. An empty answer, \"No answer yet\", is nobody's: never record it, ask that question again through the engine",
  codex: 'question: printed below — request_user_input\'s arguments, whole: pass them exactly as printed, never rebuilt. Refused, or answered empty or with None of the above and no note, nobody answered: ask again through the engine, then ask as typed text and end the turn',
  agy: "question: printed below — ask_question's arguments, whole: pass them exactly as printed, never rebuilt. Answered User Skipped or with nothing, nobody answered: ask again through the engine",
  opencode: 'question: printed below — the question tool\'s arguments, whole: pass them exactly as printed, never rebuilt. Dismissed, or answered empty or Unanswered, nobody answered: ask again through the engine, then ask as typed text and end the turn',
};

/**
 * The line under Codex's `question:` line: where the tool is when the session
 * does not list it. Codex 0.180.0 holds it among its deferred tools and lists
 * `request_user_input_async`, which drops the options' descriptions and does
 * not wait for an answer, so with neither tool there the question goes as text.
 */
export const CODEX_TOOL_LINE = 'request_user_input not listed? Search the deferred tools for message_user__request_user_input and ask with it. Neither there: never request_user_input_async, which does not wait. Write the question in your message, whole, each option on a line of its own with its label and description as printed, and end the turn: the person\'s next message is the answer, taken on your word, never a default';

/**
 * The line above a details re-ask on Claude Code whose question could not hold
 * the whole write-up: its "The rest of the … is in" line is the person's way
 * to what did not fit, and is passed on with the rest of the question.
 */
export const REST_NOTE = 'left out: the question\'s line "The rest of the … is in <file>: …" is the person\'s way to what did not fit — pass it as printed, with nothing written before the question, and write none of what it names out yourself';

/**
 * The lines above a question asked as words, printed after the call: `check`,
 * a decision area's what-to-check, asked only when "Investigate first" is
 * chosen, on every host but Claude Code; `property`, on Codex, the Antigravity
 * CLI and opencode, whose tools cannot ask it, a free-text question a node's
 * own section names beside a set. Each says the reply is taken on the session's
 * word, since no note says who typed it.
 */
export const TYPED_LINE = {
  check: 'check: only when the answer is "Investigate first", send the question below as your message, word for word, and end the turn: the reply is the area\'s check, what to look at, taken on your word',
  property: 'typed: a free-text question this step\'s own section names beside the set is not in the call: after the answer, send it as your message, word for word, and end the turn: the reply is that property\'s value, taken on your word',
};

/**
 * The lines above a revise's note question on Claude Code: `call` when the
 * suggestions fill a picker and the question tool's arguments follow, `text`
 * when the question follows as words to send, the tool listing two options at
 * the least.
 */
export const NOTE_LINE = {
  call: "question: printed last, below — the question tool's arguments, whole: pass them exactly as printed, never rebuilt",
  text: 'question: printed last, below — send it as your message, word for word, and end the turn: no question tool call, which lists two options or more, and no options of your own. The reply is the note',
};

/**
 * The line above a gate's question when no option is left to print: the
 * workflow changed and no longer holds the gate, and a call with an empty
 * option list is one the tool refuses.
 */
export const NO_OPTIONS_LINE = "question: printed last, below, as words — the workflow changed and no longer holds this gate, so no option is printed: ask it with the question tool, the gate's own option ids as its options and More details after them";

/** The target of a verb's call on a run's gate: its state file, absolute and quoted for a shell, and the gate. */
export function gateTarget(state, node) {
  return `--state=${shellPath(path.resolve(state))} --node=${node}`;
}

/** The bytes of a call as recorded, and as printed below any line a host adds: the same text. */
export function askText(call) {
  return `${JSON.stringify(call, null, 2)}\n`;
}

/**
 * What a verb prints for a call whose text is `text`: on Copilot its
 * `question:` line, a blank line and the call, as a gate's brief prints them;
 * on Codex its `question:` line and the one that says where the tool is
 * (`CODEX_TOOL_LINE`), then `lines` (what each answer means), a
 * blank line and the call; on the Antigravity CLI and opencode as on Codex,
 * under its own `question:` line; on Claude Code the call alone. The record
 * never holds the lines.
 */
export function printedAsk(text, host = SHIPPED_HOST, lines = []) {
  if (host === 'codex') return `${[QUESTION_LINE.codex, CODEX_TOOL_LINE, ...lines].join('\n')}\n\n${text}`;
  if (host === 'agy') return `${[QUESTION_LINE.agy, ...lines].join('\n')}\n\n${text}`;
  if (host === 'opencode') return `${[QUESTION_LINE.opencode, ...lines].join('\n')}\n\n${text}`;
  return host === 'copilot' ? `${QUESTION_LINE.copilot}\n\n${text}` : text;
}

/**
 * The ids that make a Codex call the same question: each question's id and
 * the labels it offers, each without its `(Recommended)` mark, sorted. A Codex
 * call carries no option ids, so the hooks tie a call to its record by these.
 * Null for a call that is not one.
 */
export function codexSignature(call) {
  const questions = call?.questions;
  if (!Array.isArray(questions) || questions.length === 0) return null;
  const ids = questions.map(question => [
    String(question?.id),
    (Array.isArray(question?.options) ? question.options : []).map(option => String(option?.label).replace(/\s*\(recommended\)\s*$/i, '')).sort(),
  ]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return JSON.stringify(ids);
}

/**
 * The labels that make an Antigravity CLI call the same question: each
 * question in order, whether it is a multi-select, and the labels it offers,
 * each without its `(Recommended)` mark, sorted. An agy call carries no ids,
 * so the hooks tie a call to its record by these, with a copy of this
 * function of their own. Null for a call that is not one.
 */
export function agySignature(call) {
  const questions = call?.questions;
  if (!Array.isArray(questions) || questions.length === 0) return null;
  return JSON.stringify(questions.map(question => [
    question?.is_multi_select === true,
    (Array.isArray(question?.options) ? question.options : []).map(option => String(option).replace(/\s*\(recommended\)\s*$/i, '')).sort(),
  ]));
}

/**
 * The ids that make an opencode call the same question: each question's
 * header and the labels it offers, each without its `(Recommended)` mark, in
 * order. An opencode call carries no question id and no option ids, so the
 * hooks tie a call to its record by these; the hand-over hook and the outcome
 * hook each hold a copy. Null for a call that is not one.
 */
export function opencodeSignature(call) {
  const questions = call?.questions;
  if (!Array.isArray(questions) || questions.length === 0) return null;
  const ids = questions.map(question => [
    String(question?.header),
    (Array.isArray(question?.options) ? question.options : []).map(option => String(option?.label).replace(/\s*\(recommended\)\s*$/i, '')),
  ]);
  return JSON.stringify(ids);
}

/**
 * Retire the after-question note to its used name. Does nothing on a host
 * whose hook leaves no note (Claude Code), and nothing when there is no note
 * or it cannot be moved. `host` is the host the build ships for unless a
 * caller names one.
 */
export function retireNote(runDir, host = SHIPPED_HOST) {
  if (!NOTE_HOSTS.has(host)) return;
  try {
    fs.renameSync(path.join(runDir, ASK_RESULT), path.join(runDir, ASK_RESULT_USED));
  } catch {
    // No note, or one that cannot be moved: the call is printed either way.
  }
}

/**
 * Write the record atomically: a temp file beside it, then a rename. `name` is
 * the file, the record unless a caller names the label map. Never throws.
 */
export function writeRecord(runDir, text, name = ASK_RECORD) {
  try {
    const record = path.join(runDir, name);
    const scratchFile = `${record}.${process.pid}.tmp`;
    fs.writeFileSync(scratchFile, text, 'utf8');
    fs.renameSync(scratchFile, record);
  } catch {
    // The call is printed; a hand-over that cannot happen leaves it to the session.
  }
}

/**
 * Record one question: on Codex and the Antigravity CLI first the label map
 * (`labels`, or an empty map, so the previous question's labels never pair
 * with this call), on opencode the array label map (`labels`, or an empty
 * array), then retire the previous note (Copilot, Codex, the Antigravity CLI
 * and opencode), then write the record with the
 * bytes of `askText(call)`, each written through a temp file and a rename.
 * `runDir` is the run's directory (the folder holding its state file); `host`
 * defaults to the host this build ships for. Returns the text, so a caller
 * prints exactly what was recorded. Never throws.
 */
export function recordAsk({ runDir, call, host = SHIPPED_HOST, labels = null }) {
  const text = askText(call);
  const map = host === 'codex' || host === 'agy' ? (labels !== null && typeof labels === 'object' ? labels : {}) : null;
  if (map !== null) writeRecord(runDir, `${JSON.stringify(map, null, 2)}\n`, ASK_LABELS);
  if (host === 'opencode') {
    // opencode asks a multi-select whole, so no page builds on an earlier one's note.
    writeRecord(runDir, `${JSON.stringify(Array.isArray(labels) ? labels : [], null, 2)}\n`, ASK_LABELS);
    retireNote(runDir, host);
  } else if (map === null || host === 'agy' || !laterPage(runDir, call, map)) retireNote(runDir, host);
  writeRecord(runDir, text);
  return text;
}

/**
 * Whether a Codex call is a later page of a split multi-select whose earlier
 * page a person answered: every question of the call is an item of one split
 * question — each label of each maps to `{question, option}` naming the same
 * original id, not the item's own — and the current note is a person's that
 * already holds that id. The note then stays, for this page's answers to add
 * to.
 */
function laterPage(runDir, call, map) {
  const ids = Array.isArray(call?.questions) ? call.questions.map(question => question?.id) : Object.keys(map);
  const originals = new Set();
  for (const id of ids) {
    const entries = map[id] !== null && typeof map[id] === 'object' ? Object.values(map[id]) : [];
    if (entries.length === 0) return false;
    for (const entry of entries) {
      if (entry === null || typeof entry !== 'object' || typeof entry.question !== 'string' || entry.question === id) return false;
      originals.add(entry.question);
    }
  }
  if (originals.size !== 1) return false;
  let note = null;
  try {
    note = JSON.parse(fs.readFileSync(path.join(runDir, ASK_RESULT), 'utf8'));
  } catch {
    return false;
  }
  return note?.outcome === 'person' && Array.isArray(note.questions) && note.questions.includes([...originals][0]);
}
