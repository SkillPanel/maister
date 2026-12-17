/**
 * PreToolUse (Bash): block data-loss commands from subagents.
 *
 * Its scope is narrow on purpose. It judges subagents only: the main agent (no
 * `agent_type`) is always let through, and the user's own permissions govern
 * it. And it judges only commands that throw work away — a stash, a hard reset,
 * a clean, a forced push, `rm -rf`, and a discard of files' uncommitted
 * changes: a checkout of paths, a restore of the working tree (a restore of
 * the index alone discards nothing), a forced checkout or switch. A checkout
 * that switches to or creates a branch goes through. It is not a guard
 * on the main session, and not on outward actions such as a commit, a push or a
 * pull request, which the host's permissions and the person decide.
 *
 * Registered in the exec form, zero dependencies, Node >= 20. A whitelist
 * approach: only an agent named below bypasses the check, so a new agent is
 * protected by default.
 *
 * Hook input (stdin): JSON with agent_type, tool_input.command, etc.
 * Hook output: a deny in the host's PreToolUse shape to block, or exit 0 with no
 * output to allow. The guard fails closed where it can: input that is not a JSON
 * object, and an error in the judgement itself, are denied with exit 2, the
 * reason on stderr as well. Node missing from PATH, or a run past the timeout,
 * never reaches this code, and what happens to the call then is the host's rule.
 *
 * The deny goes out in the host's PreToolUse output shape: Claude Code reads it
 * under hookSpecificOutput, GitHub Copilot CLI as a top-level permissionDecision.
 * The Copilot build sets HOOK_SHAPE to copilot in its own copy. A host
 * names a plugin's agent with its plugin and a colon as a prefix, so the
 * whitelist is matched on the bare name or on this plugin's own spelling of it,
 * `maister:<name>`. An agent under any other prefix, another plugin's or a
 * project's of the same name, is judged like any other agent.
 *
 * On Codex (HOOK_SHAPE codex, which reads Claude Code's output shape) every
 * subagent is guarded: a subagent is any payload carrying `agent_id`, and the
 * main session's carries none. Codex names no agent — its `agent_type` is
 * always "default" — so no name is mapped to the whitelist there, and
 * test-suite-runner is guarded like any other subagent.
 *
 * On the Antigravity CLI (HOOK_SHAPE agy) the payload is camelCase and names
 * no agent either: a subagent is a payload whose `conversationId` and
 * `rootConversationId` are both set and differ, and every subagent is guarded
 * with no exemption. The command is `toolCall.args.CommandLine` of a
 * `run_command` call, or the text a `manage_task` call types into a running
 * command (`Input`, when `Action` is `send_input`), judged by the same rules;
 * any other call is let through. Each call is judged alone, so a command typed
 * in pieces over several calls is not seen. Every answer carries an
 * explicit decision, `{"decision":"allow"}` or `{"decision":"deny","reason"}`,
 * and whatever the guard denies, unreadable input and its own error included,
 * it denies with exit 0: that CLI logs a hook that exits with another code,
 * prints no valid decision, cannot start or runs out of time, and lets the call
 * through. A plugin has no setting that changes this, so with Node missing, or
 * past the timeout in hooks.json, a subagent's command runs unchecked. A
 * subagent's call whose payload names no tool or holds no command is denied.
 *
 * On opencode (HOOK_SHAPE opencode) the guard is treated as on Codex: the
 * plugin module starts it for a subagent's shell call with the payload the
 * Codex branch reads — `session_id`, `cwd`, `tool_name` (`shell`),
 * `tool_input.command`, and `agent_id` for a subagent only — so a subagent is
 * a payload carrying `agent_id`, no name is mapped to the whitelist, and
 * test-suite-runner is guarded too. The deny goes out in Claude Code's output
 * shape, which the module reads.
 *
 * On oh-my-pi (HOOK_SHAPE omp) the guard takes its Claude Code branch whole:
 * the extension module starts it for a subagent's `bash` call with the payload
 * that branch reads, `agent_type` set from the subagent's definition name, so
 * the whitelist applies as on Claude Code, and reads the deny in Claude Code's
 * output shape.
 */

import fs from 'node:fs';
import path from 'node:path';

const HOOK_SHAPE = 'claude';

// Agents that need a command this hook blocks, each with its reason:
// - test-suite-runner: runs the project's own test and check commands as the
//   project spells them, which may clear output with one, and removes the
//   export of the base it re-runs failures in.
// Note: task-group-implementer is NOT whitelisted — destructive commands are
// blocked to prevent a rogue git stash/reset --hard from clobbering sibling
// implementers running in parallel waves.
const WHITELIST = ['test-suite-runner'];
const OWN_PREFIX = 'maister:';

// `git stash list` and `git stash show` only read the stash, so they pass;
// any other stash subcommand, a bare `git stash` included, is blocked. A
// checkout, a restore or a switch is judged by `discardsFiles` below.
const DESTRUCTIVE = /git\s+stash(?!\s+(?:list|show)\b)|git\s+reset\s+--hard|git\s+clean|git\s+push\s+(-f|--force)|rm\s+-rf/im;

/** What a checkout, restore or switch deny adds to its reason. */
const DISCARD_HINT = ' (it discards uncommitted changes to files; switch branches with git switch)';

/**
 * The command's words, split into its simple commands: each item is the list
 * of one command's words, quotes taken off. `;`, `&&`, `||`, `|`, `&` and a
 * line end close a command outside quotes. A word that kept a `$` or a
 * backquote outside single quotes is marked unreadable, since its value is
 * known only when the shell runs it.
 */
function commandsOf(text) {
  const commands = [];
  let words = [];
  let word = null;
  let unreadable = false;
  const close = () => {
    if (word !== null) words.push({ text: word, unreadable });
    word = null;
    unreadable = false;
  };
  const end = () => {
    close();
    if (words.length) commands.push(words);
    words = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "'") {
      const stop = text.indexOf("'", i + 1);
      word = (word ?? '') + text.slice(i + 1, stop < 0 ? text.length : stop);
      i = stop < 0 ? text.length : stop;
    } else if (c === '"') {
      let j = i + 1;
      let part = '';
      while (j < text.length && text[j] !== '"') {
        if (text[j] === '\\' && j + 1 < text.length) { part += text[j + 1]; j += 2; continue; }
        if (text[j] === '$' || text[j] === '`') unreadable = true;
        part += text[j];
        j++;
      }
      word = (word ?? '') + part;
      i = j;
    } else if (c === '\\' && i + 1 < text.length) {
      word = (word ?? '') + text[i + 1];
      i++;
    } else if (c === ';' || c === '|' || c === '&' || c === '\n' || c === '\r') {
      end();
    } else if (/\s/.test(c)) {
      close();
    } else {
      if (c === '$' || c === '`') unreadable = true;
      word = (word ?? '') + c;
    }
  }
  end();
  return commands;
}

/** Whether a word names a path by its shape alone: `.`, a relative or absolute path, a folder, a glob, a file extension. */
function pathShaped(name) {
  if (name === '.' || name === '..' || /^(?:\.{1,2}[\\/]|[\\/]|[A-Za-z]:[\\/])/.test(name) || /[\\/]$/.test(name)) return true;
  if (/[*?[]/.test(name)) return true;
  // `README.md`, `src/a.mjs` and `.env` have one; `v1.2` and `release-1.0` do not.
  return /\.[A-Za-z][A-Za-z0-9]*$/.test(name.split(/[\\/]/).pop());
}

/** Whether a word names a file or a folder that exists, read against `dir`. */
function onDisk(name, dir) {
  try {
    return fs.existsSync(path.resolve(dir, name));
  } catch {
    return false;
  }
}

/**
 * Whether one git call throws away uncommitted changes to files: a checkout of
 * paths, a restore of the working tree, a forced checkout or switch. `words`
 * are the words after `git`; `dir` is the folder the call runs in.
 *
 * A branch is told from a path without running git. Two or more names, or any
 * name after `--`, are paths. One name is a path when its shape says so or it
 * exists on disk, and a branch otherwise: a name that is both is taken as a
 * path and denied, since `git switch` switches with no doubt; a name with
 * neither, if it is a deleted file after all, is only brought back, which
 * loses nothing. A name the hook cannot read (a variable, a command
 * substitution) is denied.
 */
function discardsGit(words, dir) {
  let i = 0;
  while (i < words.length && words[i].text.startsWith('-')) {
    const flag = words[i].text;
    if (flag === '-C' && i + 1 < words.length) {
      dir = path.resolve(dir, words[i + 1].text);
      i += 2;
    } else if ((flag === '-c' || flag === '--git-dir' || flag === '--work-tree' || flag === '--namespace') && i + 1 < words.length) {
      i += 2;
    } else {
      i++;
    }
  }
  const sub = words[i]?.text;
  const rest = words.slice(i + 1);
  if (sub === 'restore') {
    const flags = rest.filter(word => word.text.startsWith('-')).map(word => word.text);
    const staged = flags.some(flag => flag === '--staged' || /^-[A-Za-z]*S/.test(flag));
    const worktree = flags.some(flag => flag === '--worktree' || /^-[A-Za-z]*W/.test(flag));
    return !staged || worktree;
  }
  if (sub === 'switch') {
    return rest.some(word => word.text === '-f' || word.text === '--force' || word.text === '--discard-changes');
  }
  if (sub !== 'checkout') return false;
  const names = [];
  let creates = false;
  let afterDashes = null;
  for (let j = 0; j < rest.length; j++) {
    const word = rest[j];
    if (afterDashes !== null) { afterDashes.push(word); continue; }
    if (word.text === '--') { afterDashes = []; continue; }
    if (/^-[A-Za-z]*[bB]$/.test(word.text) || word.text === '--orphan') { creates = true; j++; continue; }
    if (word.text === '-f' || word.text === '--force' || word.text === '-p' || word.text === '--patch'
      || word.text.startsWith('--pathspec-from-file')) return true;
    if (word.text.startsWith('-')) continue;
    names.push(word);
  }
  if (afterDashes !== null && afterDashes.length) return true;
  if (creates) return false;
  if (names.length >= 2) return true;
  if (names.length === 0) return false;
  const [name] = names;
  if (name.unreadable) return true;
  return pathShaped(name.text) || onDisk(name.text, dir);
}

/** Whether any git call of the command throws away uncommitted changes to files. */
function discardsFiles(text, dir) {
  for (const words of commandsOf(text)) {
    let i = 0;
    while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i].text)) i++;
    const program = words[i]?.text.split(/[\\/]/).pop();
    if ((program === 'git' || program === 'git.exe') && discardsGit(words.slice(i + 1), dir)) return true;
  }
  return false;
}

/** One deny payload, in the host's shape. */
function denyJson(reason) {
  if (HOOK_SHAPE === 'agy') return JSON.stringify({ decision: 'deny', reason });
  const decision = { permissionDecision: 'deny', permissionDecisionReason: reason };
  return JSON.stringify(HOOK_SHAPE === 'copilot' ? decision : { hookSpecificOutput: { hookEventName: 'PreToolUse', ...decision } });
}

/**
 * Deny a call the guard cannot judge, and end. The deny on stdout is what the
 * model reads; the reason also goes to stderr, which is the only channel the
 * operator watching the terminal sees.
 */
function refuse(reason, detail) {
  process.stdout.write(`${denyJson(`maister guard: ${reason}`)}\n`);
  process.stderr.write(`maister guard: ${detail}, so the call cannot be judged and is denied.\n`);
  process.exit(HOOK_SHAPE === 'agy' ? 0 : 2);
}

/** On the Antigravity CLI: the subagent's conversation, or '' for the main session. */
function agySubagentId(payload) {
  const own = payload.conversationId;
  const root = payload.rootConversationId;
  return typeof own === 'string' && own !== '' && typeof root === 'string' && root !== '' && own !== root ? own : '';
}

/**
 * On the Antigravity CLI: a `run_command` call's command line or the text a
 * `manage_task` call types into a running command, '' for any other action or
 * named tool, or null when the payload names no tool or holds no such text.
 */
function agyCommand(payload) {
  const name = payload.toolCall?.name;
  if (typeof name !== 'string' || name === '') return null;
  const args = payload.toolCall.args;
  let text = '';
  if (name === 'run_command') text = args?.CommandLine;
  else if (name === 'manage_task' && args?.Action === 'send_input') text = args.Input;
  return typeof text === 'string' ? text : null;
}

const agy = HOOK_SHAPE === 'agy';
const codex = HOOK_SHAPE === 'codex' || HOOK_SHAPE === 'opencode';

/**
 * The folder the call runs in, as the payload names it, else this hook's own.
 * On the Antigravity CLI the call's own `Cwd` comes before the agent's `cwd`;
 * typed input carries only the latter.
 */
function callDir(payload) {
  const named = [agy ? payload.toolCall?.args?.Cwd : undefined, payload.cwd];
  return named.find(dir => typeof dir === 'string' && dir !== '') ?? process.cwd();
}

/** The reason to deny the call with, or null to let it through. */
function verdict(input) {
  const agentType = typeof input.agent_type === 'string' ? input.agent_type : '';
  const agentName = agentType.startsWith(OWN_PREFIX) ? agentType.slice(OWN_PREFIX.length) : agentType;
  const agentId = agy ? agySubagentId(input) : typeof input.agent_id === 'string' ? input.agent_id : '';
  const subagent = codex || agy ? agentId !== '' : agentType !== '';
  const exempt = !codex && !agy && WHITELIST.includes(agentName);
  if (!subagent || exempt) return null;

  const who = codex || agy ? `subagent '${agentId}'` : `agent '${agentType}'`;
  const command = agy ? agyCommand(input) : typeof input.tool_input?.command === 'string' ? input.tool_input.command : '';
  if (command === null) return `maister guard: the hook input names no command to judge for ${who}`;
  const destructive = DESTRUCTIVE.test(command);
  if (!destructive && !discardsFiles(command, callDir(input))) return null;
  const shown = Array.from(command).slice(0, 80).join('');
  return `Destructive command blocked for ${who}: ${shown}${destructive ? '' : DISCARD_HINT}`;
}

let input;
try {
  input = JSON.parse(fs.readFileSync(0, 'utf8'));
} catch {
  refuse('unreadable hook input', 'the hook input is not JSON');
}
if (input === null || typeof input !== 'object' || Array.isArray(input)) {
  refuse('unreadable hook input', 'the hook input is not a JSON object');
}

let reason;
try {
  reason = verdict(input);
} catch (error) {
  refuse('the guard failed', `the guard failed (${error?.message ?? error})`);
}

if (reason !== null) {
  process.stdout.write(`${denyJson(reason)}\n`);
} else if (agy) {
  // The Antigravity CLI is answered with an explicit decision every time.
  process.stdout.write(`${JSON.stringify({ decision: 'allow' })}\n`);
}
process.exitCode = 0;
