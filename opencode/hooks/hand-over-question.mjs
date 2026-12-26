/**
 * PreToolUse (ask_user): hand the question tool the call the engine printed.
 *
 * At a gate, and for a question set, the workflow engine prints the question
 * tool's whole call (`gate-brief --ask`, `area-brief --ask`) and the session is
 * told to pass it unchanged. The session still retypes it into the tool, and
 * a session retyping a long brief rewords and shortens it on the way: the
 * decisions the run made, the steps it skips and the counts drop out of the
 * question the person reads. The engine also records each printed call as
 * `.ask.json` in the run's directory; this hook puts that record in place of
 * the call's arguments, so what the person reads is what the engine built.
 *
 * It looks for records under the project root — the nearest folder at or
 * above the session's working directory that holds `.maister/tasks`, as the
 * after-question hook does — and hands one over only when the record is the
 * call being made:
 *   - the call is the main session's (an agent never asks the person);
 *   - the record is younger than FRESH_MS, since a gate's ids repeat in every
 *     run of a workflow and an old record can match a later question;
 *   - the record asks the same questions with the same option ids as the call.
 * Of several matching records it takes the one whose run wrote its state last.
 * A record is used once: after it is handed over, or found equal to the call,
 * it is renamed to `.ask.used.json`, so a question asked again without a new
 * `--ask` goes through as the session wrote it.
 *
 * It fails open and never blocks: input it cannot read, no record, a stale or
 * a different one, or any error, and the call goes through as written. It
 * never denies a call and never asks one. Registered for the Copilot variant
 * (`platforms/copilot-cli/hooks.json`), where the engine's `--ask` form is
 * the question tool's call; the output goes out under the HOOK_SHAPE line the
 * build switches to Copilot's top-level `modifiedArgs`.
 *
 * On Codex (`platforms/codex/hooks.json`, HOOK_SHAPE codex) the call is
 * `request_user_input`'s `tool_input`, whose questions carry labels and no
 * option ids, so a record is the call being made when it asks the same
 * question ids with the same labels, each without its `(Recommended)` mark
 * (the engine's `codexSignature`). The main session is the payload with no
 * `agent_id`. The record goes out as Claude Code's `updatedInput`, beside
 * `permissionDecision: "allow"`, which Codex needs to take it. The label map
 * beside the record (`.ask.labels.json`) is never renamed or removed: the
 * after-question hook reads it once this hook has used the record up.
 *
 * On the Antigravity CLI (`platforms/agy/hooks.json`, HOOK_SHAPE agy) the
 * payload is camelCase and the call is `toolCall.args` of an `ask_question`
 * call; any other call is let through. Its options are plain labels, so a
 * record is the call being made when its questions, in order, are each as
 * multi-select or not as the call's and offer the same labels, each without
 * its `(Recommended)` mark (`agySignature`). The main session is the payload
 * whose `conversationId` and `rootConversationId` are not both set and
 * different. The project is found from the payload's `cwd`, then each of its
 * `workspacePaths`, skipping any inside the plugin folder (the working
 * directory the CLI starts the hook in); with none, no record is handed over.
 * Every answer carries an explicit decision: `{"decision":"allow"}`, or with
 * the record's questions as `overwrite` when it is handed over.
 *
 * On opencode (HOOK_SHAPE opencode) the plugin module starts this hook before
 * a `question` call with the payload the Codex branch reads: `session_id`,
 * `cwd`, `tool_name` (`question`), `tool_input` (the call, `{questions:
 * [{header, question, options: [{label, description}], multiple}]}`), and
 * `agent_id` for a subagent only, so the main session is the payload with no
 * `agent_id`. The call carries no question or option ids, so a record is the
 * call being made when each question's header and its labels, each without
 * its `(Recommended)` mark, are the same, in order (the engine's
 * `opencodeSignature`). The record goes out as Claude Code's `updatedInput`,
 * which the module assigns to the call's input. Freshness, single use and the
 * never-renamed label map are as on Codex.
 *
 * Registered in the exec form, zero dependencies, Node >= 20; on Codex, in
 * the shell form that starts Node on it.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOK_SHAPE = 'opencode';

/** How long a printed call stays the call being made. */
const FRESH_MS = 10 * 60 * 1000;
const RECORD = '.ask.json';
const USED = '.ask.used.json';
/** Codex's label map beside the record, named as the engine names it: never renamed or removed here. */
const LABELS = '.ask.labels.json';
const STATE = 'orchestrator-state.yml';

/** The tool's arguments, as either host spells them. */
function argumentsOf(input) {
  const args = input?.tool_input ?? input?.toolArgs;
  if (typeof args === 'string') return JSON.parse(args);
  return args;
}

/** The ids that make a call the same question: each property's id and its option ids, the empty "No answer yet" left out, which a session retyping the call may drop. */
function signature(call) {
  const properties = call?.requestedSchema?.properties;
  if (!properties || typeof properties !== 'object') return null;
  const ids = Object.keys(properties).sort().map(key => {
    const field = properties[key] || {};
    const options = [
      ...(field.oneOf || []).map(option => option?.const),
      ...(field.enum || []),
      ...(field.items?.enum || []),
      ...(field.items?.anyOf || []).map(option => option?.const),
    ].map(String).filter(id => id !== '').sort();
    return [key, options];
  });
  return JSON.stringify(ids);
}

/** On Codex, the ids that make a call the same question: each question's id and its labels, unmarked and sorted. */
function codexSignature(call) {
  const questions = call?.questions;
  if (!Array.isArray(questions) || questions.length === 0) return null;
  const ids = questions.map(question => [
    String(question?.id),
    (Array.isArray(question?.options) ? question.options : []).map(option => String(option?.label).replace(/\s*\(recommended\)\s*$/i, '')).sort(),
  ]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return JSON.stringify(ids);
}

/** On the Antigravity CLI, the call's signature: each question in order, whether it is a multi-select and its labels, unmarked and sorted. */
function agySignature(call) {
  const questions = call?.questions;
  if (!Array.isArray(questions) || questions.length === 0) return null;
  return JSON.stringify(questions.map(question => [
    question?.is_multi_select === true,
    (Array.isArray(question?.options) ? question.options : []).map(option => String(option).replace(/\s*\(recommended\)\s*$/i, '')).sort(),
  ]));
}

/** On opencode, what makes a call the same question: each question's header and its labels, unmarked, in order. */
function opencodeSignature(call) {
  const questions = call?.questions;
  if (!Array.isArray(questions) || questions.length === 0) return null;
  const ids = questions.map(question => [
    String(question?.header),
    (Array.isArray(question?.options) ? question.options : []).map(option => String(option?.label).replace(/\s*\(recommended\)\s*$/i, '')),
  ]);
  return JSON.stringify(ids);
}

const signatureOf = HOOK_SHAPE === 'codex' ? codexSignature : HOOK_SHAPE === 'agy' ? agySignature : HOOK_SHAPE === 'opencode' ? opencodeSignature : signature;

/** The plugin folder, this script's parent's parent: the working directory the Antigravity CLI starts a hook in. */
const PLUGIN_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/** A folder with its links resolved, so it compares with the plugin folder. */
function real(dir) {
  try { return fs.realpathSync(dir); } catch { return path.resolve(dir); }
}

/**
 * On the Antigravity CLI, the project root: the first of the payload's `cwd`,
 * then each `workspacePaths` entry, that is not inside the plugin folder and
 * whose walk up finds `.maister/tasks`. Null when none does.
 */
function agyProjectRoot(input) {
  const candidates = [input?.cwd, ...(Array.isArray(input?.workspacePaths) ? input.workspacePaths : [])];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || candidate === '') continue;
    const dir = real(candidate);
    const relative = path.relative(PLUGIN_ROOT, dir);
    if (relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))) continue;
    const root = projectRoot(dir);
    try {
      if (fs.statSync(path.join(root, '.maister', 'tasks')).isDirectory()) return root;
    } catch { /* no project above this one */ }
  }
  return null;
}

/** Whether the call is the main session's: on Codex and opencode a subagent's payload carries `agent_id`, elsewhere `agent_type`; on the Antigravity CLI its own conversation differs from the root one. */
function mainSession(input) {
  if (HOOK_SHAPE === 'agy') {
    const own = input?.conversationId;
    const root = input?.rootConversationId;
    return !(typeof own === 'string' && own !== '' && typeof root === 'string' && root !== '' && own !== root);
  }
  const key = HOOK_SHAPE === 'codex' || HOOK_SHAPE === 'opencode' ? 'agent_id' : 'agent_type';
  return typeof input?.[key] !== 'string' || input[key] === '';
}

/**
 * The project root for a session started in `dir`: the nearest folder, `dir`
 * itself or one above it, that holds `.maister/tasks`, so a session started in
 * a subfolder of the project still finds its runs. `dir` when none does.
 */
function projectRoot(dir) {
  let current = path.resolve(dir);
  for (;;) {
    try {
      if (fs.statSync(path.join(current, '.maister', 'tasks')).isDirectory()) return current;
    } catch { /* not here; look one level up */ }
    const parent = path.dirname(current);
    if (parent === current) return dir;
    current = parent;
  }
}

/** Each run directory's fresh record under the project's tasks. */
function freshRecords(root, now) {
  const tasks = path.join(root, '.maister', 'tasks');
  const records = [];
  for (const type of fs.readdirSync(tasks, { withFileTypes: true })) {
    if (!type.isDirectory()) continue;
    for (const run of fs.readdirSync(path.join(tasks, type.name), { withFileTypes: true })) {
      if (!run.isDirectory()) continue;
      const dir = path.join(tasks, type.name, run.name);
      const file = path.join(dir, RECORD);
      let written;
      try { written = fs.statSync(file).mtimeMs; } catch { continue; }
      if (now - written > FRESH_MS) continue;
      let stateWritten = 0;
      try { stateWritten = fs.statSync(path.join(dir, STATE)).mtimeMs; } catch { /* a run with no state yet ranks last */ }
      records.push({ dir, file, written, stateWritten });
    }
  }
  return records.sort((a, b) => b.stateWritten - a.stateWritten || b.written - a.written);
}

function handOver(call) {
  if (HOOK_SHAPE === 'agy') return JSON.stringify({ decision: 'allow', overwrite: { questions: call.questions } });
  if (HOOK_SHAPE === 'copilot') return JSON.stringify({ modifiedArgs: call });
  const allow = HOOK_SHAPE === 'codex' ? { permissionDecision: 'allow' } : {};
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', ...allow, updatedInput: call } });
}

const agy = HOOK_SHAPE === 'agy';
let handedOver = false;
try {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  // On the Antigravity CLI the call is an `ask_question` call's `toolCall.args`; any other call goes through.
  const call = agy ? (input?.toolCall?.name === 'ask_question' ? input.toolCall.args : null) : argumentsOf(input);
  const wanted = signatureOf(call);
  if (mainSession(input) && wanted) {
    const root = agy ? agyProjectRoot(input) : projectRoot(typeof input.cwd === 'string' && input.cwd ? input.cwd : process.cwd());
    for (const record of root === null ? [] : freshRecords(root, Date.now())) {
      let printed;
      try { printed = JSON.parse(fs.readFileSync(record.file, 'utf8')); } catch { continue; }
      if (signatureOf(printed) !== wanted) continue;
      fs.renameSync(record.file, path.join(record.dir, USED));
      if (JSON.stringify(printed) !== JSON.stringify(call)) {
        process.stdout.write(`${handOver(printed)}\n`);
        handedOver = true;
      }
      break;
    }
  }
} catch {
  // Fail open: the call goes through as the session wrote it.
}
// The Antigravity CLI is answered with an explicit decision every time.
if (agy && !handedOver) process.stdout.write(`${JSON.stringify({ decision: 'allow' })}\n`);
process.exitCode = 0;
