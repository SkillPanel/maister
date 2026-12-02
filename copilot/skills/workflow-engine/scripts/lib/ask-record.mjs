/**
 * The question record: the call the question tool is handed, kept beside the
 * run's state so a host hook that can replace a tool call's arguments hands
 * this file over in place of the call the session retyped (a session retyping
 * a long brief rewords and shortens it). The record is a convenience, never a
 * verb's result: a run directory it cannot be written to leaves the printed
 * call as it is.
 *
 * This module owns the three file names and the two writes that touch them,
 * so the verbs that print a call and the state writer agree on them:
 *
 *   ASK_RECORD       the call as printed, replaced by each question
 *   ASK_RESULT       the note the Copilot build's after-question hook leaves
 *                    (who answered the last question)
 *   ASK_RESULT_USED  the note once retired
 *
 * Every question recorded retires the note left by the one before it — on the
 * Copilot build only — so a person's answer to that question never counts for
 * this one.
 */
import fs from 'node:fs';
import path from 'node:path';

import { SHIPPED_HOST } from '../../../../lib/host.mjs';

export const ASK_RECORD = '.ask.json';
export const ASK_RESULT = '.ask.result.json';
export const ASK_RESULT_USED = '.ask.result.used.json';

/**
 * The `question:` line each host's brief prints above its question. Copilot's
 * names the schema keys a session left out of its first call, and its hook is
 * only the safety net.
 */
export const QUESTION_LINE = {
  claude: "question: printed last, below — the question tool's arguments, whole: pass them exactly as printed, each option's preview included, never rebuilt",
  copilot: "question: printed last, below — pass it to the question tool whole, exactly as printed, its requestedSchema's type and required included, never rebuilt",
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
  const file = path.resolve(state);
  return `--state=${/\s/.test(file) ? `'${file.replace(/'/g, "'\\''")}'` : file} --node=${node}`;
}

/** The bytes of a call as recorded, and as printed below any line a host adds: the same text. */
export function askText(call) {
  return `${JSON.stringify(call, null, 2)}\n`;
}

/**
 * What a verb prints for a call whose text is `text`: on Copilot its
 * `question:` line, a blank line and the call, as a gate's brief prints them;
 * on Claude Code the call alone. The record never holds the line.
 */
export function printedAsk(text, host = SHIPPED_HOST) {
  return host === 'copilot' ? `${QUESTION_LINE.copilot}\n\n${text}` : text;
}

/**
 * Retire the after-question note to its used name. Does nothing when this is
 * not the Copilot build, and nothing when there is no note or it cannot be
 * moved. `host` is the host the build ships for unless a caller names one.
 */
export function retireNote(runDir, host = SHIPPED_HOST) {
  if (host !== 'copilot') return;
  try {
    fs.renameSync(path.join(runDir, ASK_RESULT), path.join(runDir, ASK_RESULT_USED));
  } catch {
    // No note, or one that cannot be moved: the call is printed either way.
  }
}

/** Write the record atomically: a temp file beside it, then a rename. Never throws. */
export function writeRecord(runDir, text) {
  try {
    const record = path.join(runDir, ASK_RECORD);
    const scratchFile = `${record}.${process.pid}.tmp`;
    fs.writeFileSync(scratchFile, text, 'utf8');
    fs.renameSync(scratchFile, record);
  } catch {
    // The call is printed; a hand-over that cannot happen leaves it to the session.
  }
}

/**
 * Record one question: retire the previous note (Copilot only), then write
 * the record with the bytes of `askText(call)`. `runDir` is the run's
 * directory (the folder holding its state file); `host` defaults to the host
 * this build ships for. Returns the text, so a caller prints exactly what was
 * recorded. Never throws.
 */
export function recordAsk({ runDir, call, host = SHIPPED_HOST }) {
  const text = askText(call);
  retireNote(runDir, host);
  writeRecord(runDir, text);
  return text;
}
