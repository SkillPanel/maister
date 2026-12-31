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
 */

import fs from 'node:fs';
import path from 'node:path';

const HOOK_SHAPE = 'opencode';

// Agents that need a command this hook blocks, each with its reason:
// - test-suite-runner: runs the project's own test and check commands as the
//   project spells them, which may clear output with one, and removes the
//   export of the base it re-runs failures in.
// Note: task-group-implementer is NOT whitelisted — destructive commands are
// blocked to prevent a rogue git stash/reset --hard from clobbering sibling
// implementers running in parallel waves.
const WHITELIST = ['test-suite-runner'];
const OWN_PREFIX = 'maister:';

// Only a command's own words are judged, never text it carries: a heredoc's
// body, a search pattern or a quoted argument that names a guarded command is
// let through, while a shell's `-c` text, `eval`, the command `xargs` or
// `find -exec` runs, a command substitution and a heredoc fed to a shell are
// judged as commands of their own. The raw text is tested only where words
// cannot say what runs: text piped into a shell that reads its commands from
// stdin. A checkout, a restore or a switch is judged by `discardsGit` below.
const MENTIONS_DESTRUCTIVE = /git\s+stash(?!\s+(?:list|show)\b)|git\s+reset\s+--hard|git\s+clean|git\s+push\s+(-f|--force)|rm\s+-rf/im;

/** What a checkout, restore or switch deny adds to its reason. */
const DISCARD_HINT = ' (it discards uncommitted changes to files; switch branches with git switch)';

/** How deep a shell's `-c` text, `eval` and substitutions are followed; deeper is denied. */
const MAX_DEPTH = 8;

/** The shells whose `-c` text, or whose stdin, is a command. */
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'ash']);

/** Words that open a command without being its program. */
const KEYWORDS = new Set(['{', '}', '!', 'if', 'then', 'else', 'elif', 'fi', 'do', 'done', 'while', 'until']);

/**
 * Commands that run the command after their own options, each with the
 * options that take a value as the next word, and how many operands of its
 * own it takes before the command (timeout's duration).
 */
const WRAPPERS = {
  sudo: { valued: ['-u', '-g', '-C', '-D', '-h', '-p', '-r', '-t', '-T', '-U'] },
  env: { valued: ['-u', '-C', '-S', '--unset', '--chdir', '--split-string'] },
  command: { valued: [] },
  exec: { valued: ['-a'] },
  nohup: { valued: [] },
  time: { valued: ['-f', '-o'] },
  nice: { valued: ['-n', '--adjustment'] },
  stdbuf: { valued: ['-i', '-o', '-e'] },
  timeout: { valued: ['-s', '-k', '--signal', '--kill-after'], operands: 1 },
  xargs: { valued: ['-I', '-L', '-n', '-P', '-s', '-d', '-E', '-a', '--max-args', '--max-procs', '--max-lines', '--max-chars', '--delimiter', '--arg-file', '--eof'] },
};

/**
 * The command substitutions in `text`, `$(…)` and backquotes, each as the
 * text it runs: what a double-quoted word or an unquoted heredoc body runs
 * while it is expanded.
 */
function substitutionsIn(text) {
  const found = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') { i++; continue; }
    if (c === '$' && text[i + 1] === '(') {
      let depth = 0;
      let j = i + 1;
      for (; j < text.length; j++) {
        if (text[j] === '\\') { j++; continue; }
        if (text[j] === '(') depth++;
        else if (text[j] === ')' && --depth === 0) break;
      }
      found.push(text.slice(i + 2, j));
      i = j;
    } else if (c === '`') {
      let j = i + 1;
      while (j < text.length && text[j] !== '`') j += text[j] === '\\' ? 2 : 1;
      found.push(text.slice(i + 1, j));
      i = j;
    }
  }
  return found;
}

/**
 * The command's words, split into its simple commands, and the texts it runs
 * inside them. `commands` holds each command as the list of its words, quotes
 * taken off, the command's heredoc bodies and here-strings on it as `stdin`.
 * `;`, `&&`, `||`, `|`, `&`, a parenthesis, a backquote and a line end close a
 * command outside quotes, and `#` at a word's start opens a comment. A heredoc's
 * body is no command of the line: it is skipped up to its delimiter and
 * kept as the command's stdin. `nested` holds the command substitutions inside
 * double quotes and inside the body of a heredoc whose delimiter is not quoted,
 * which the shell runs while it expands them. A word that kept a `$` or a
 * backquote outside single quotes is marked unreadable, since its value is
 * known only when the shell runs it.
 */
function commandsOf(text) {
  const commands = [];
  const nested = [];
  let words = Object.assign([], { stdin: [] });
  let word = null;
  let unreadable = false;
  let hereString = false;
  let pending = [];
  const close = () => {
    if (word !== null) {
      if (hereString) words.stdin.push(word);
      else words.push({ text: word, unreadable });
      hereString = false;
    }
    word = null;
    unreadable = false;
  };
  const end = () => {
    close();
    if (words.length || words.stdin.length) commands.push(words);
    words = Object.assign([], { stdin: [] });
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
      let raw = '';
      while (j < text.length && text[j] !== '"') {
        if (text[j] === '\\' && j + 1 < text.length) { part += text[j + 1]; raw += text[j] + text[j + 1]; j += 2; continue; }
        if (text[j] === '$' || text[j] === '`') unreadable = true;
        part += text[j];
        raw += text[j];
        j++;
      }
      nested.push(...substitutionsIn(raw));
      word = (word ?? '') + part;
      i = j;
    } else if (c === '\\' && i + 1 < text.length) {
      // A backslash before a line end joins the lines; before any other character it quotes it.
      if (text[i + 1] === '\n') { i++; continue; }
      if (text[i + 1] === '\r' && text[i + 2] === '\n') { i += 2; continue; }
      word = (word ?? '') + text[i + 1];
      i++;
    } else if (c === '#' && word === null) {
      while (i + 1 < text.length && text[i + 1] !== '\n') i++;
    } else if (c === '<' && text[i + 1] === '<' && text[i + 2] === '<') {
      close();
      hereString = true;
      i += 2;
    } else if (c === '<' && text[i + 1] === '<') {
      close();
      i += 2;
      const strip = text[i] === '-';
      if (strip) i++;
      while (i < text.length && (text[i] === ' ' || text[i] === '\t')) i++;
      let delimiter = '';
      let quoted = false;
      while (i < text.length && !/[\s;|&<>()]/.test(text[i])) {
        if (text[i] === "'" || text[i] === '"') {
          const stop = text.indexOf(text[i], i + 1);
          delimiter += text.slice(i + 1, stop < 0 ? text.length : stop);
          quoted = true;
          i = stop < 0 ? text.length : stop + 1;
        } else if (text[i] === '\\') {
          delimiter += text[i + 1] ?? '';
          quoted = true;
          i += 2;
        } else {
          delimiter += text[i];
          i++;
        }
      }
      i--;
      if (delimiter !== '') pending.push({ delimiter, strip, quoted, command: words });
    } else if (c === '\n' && pending.length) {
      end();
      // Each heredoc of the line takes the lines after it, up to its delimiter.
      // A delimiter never found skips nothing: the lines are judged as
      // commands, which can only deny more.
      const bodies = heredocBodies(text, i + 1, pending);
      if (bodies !== null) {
        for (const [index, doc] of pending.entries()) {
          doc.command.stdin.push(bodies.texts[index]);
          if (!doc.quoted) nested.push(...substitutionsIn(bodies.texts[index]));
        }
        i = bodies.end - 1;
      }
      pending = [];
    } else if (c === ';' || c === '|' || c === '&' || c === '\n' || c === '\r' || c === '(' || c === ')' || c === '`') {
      end();
    } else if (/\s/.test(c)) {
      close();
    } else {
      if (c === '$') unreadable = true;
      word = (word ?? '') + c;
    }
  }
  end();
  return { commands, nested };
}

/**
 * The bodies of a line's heredocs, read from `at`, the first line after it:
 * `{texts, end}`, `end` the offset just past the last delimiter line, or null
 * when a delimiter is never found.
 */
function heredocBodies(text, at, docs) {
  const texts = [];
  for (const doc of docs) {
    const body = [];
    let closed = false;
    while (at < text.length) {
      let stop = text.indexOf('\n', at);
      if (stop < 0) stop = text.length;
      const line = text.slice(at, stop).replace(/\r$/, '');
      at = stop + 1;
      if ((doc.strip ? line.replace(/^\t+/, '') : line) === doc.delimiter) { closed = true; break; }
      body.push(line);
    }
    if (!closed) return null;
    texts.push(body.join('\n'));
  }
  return { texts, end: at };
}

/** A program word's own name, without its folder or `.exe`. */
const programName = word => word.text.split(/[\\/]/).pop().replace(/\.exe$/i, '');

/** The worse of two findings: a destructive command over a discard, either over none. */
const worse = (a, b) => (a === 'destructive' || b === 'destructive' ? 'destructive' : a ?? b);

/** The first command refused of each kind, for the message: the innermost one, from its program on. */
const refused = {};
function note(kind, said) {
  if (kind !== null && refused[kind] === undefined) refused[kind] = said.replace(/\s+/g, ' ').trim();
  return kind;
}
const spelled = words => words.slice(programAt(words)).map(word => word.text).join(' ');

/**
 * What `text` does: `destructive` when it runs a command that throws work
 * away, `discard` when its worst is a git call discarding files' uncommitted
 * changes, null otherwise. `dir` is the folder it runs in.
 */
function judge(text, dir, depth = 0) {
  if (depth > MAX_DEPTH) return note('destructive', text);
  const { commands, nested } = commandsOf(text);
  let found = null;
  for (const words of commands) {
    found = worse(found, note(judgeCommand(words, dir, depth, text), spelled(words)));
    if (found === 'destructive') return found;
  }
  for (const inner of nested) {
    found = worse(found, judge(inner, dir, depth + 1));
    if (found === 'destructive') return found;
  }
  return found;
}

/** The index of the first word after a wrapper's own options and operands, from `i`. */
function afterWrapper(spec, words, i) {
  while (i < words.length && words[i].text.startsWith('-')) {
    const flag = words[i].text;
    i++;
    if (flag === '--') break;
    if (spec.valued.includes(flag)) i++;
  }
  return i + (spec.operands ?? 0);
}

/** The index of the program a simple command runs, past assignments, keywords and wrappers; its length with none. */
function programAt(words) {
  let i = 0;
  for (;;) {
    while (i < words.length && (KEYWORDS.has(words[i].text) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i].text))) i++;
    if (i >= words.length) return words.length;
    const spec = Object.hasOwn(WRAPPERS, programName(words[i])) ? WRAPPERS[programName(words[i])] : null;
    if (spec === null) return i;
    i = afterWrapper(spec, words, i + 1);
  }
}

/** One simple command's finding, as `judge` gives it; `text` is the whole text it came from. */
function judgeCommand(words, dir, depth, text) {
  const i = programAt(words);
  if (i >= words.length) return null;
  const program = programName(words[i]);
  const rest = words.slice(i + 1);
  if (program === 'git') {
    const call = gitCall(rest, dir);
    const args = call.rest.map(word => word.text);
    if (call.sub === 'stash' && args[0] !== 'list' && args[0] !== 'show') return 'destructive';
    if (call.sub === 'reset' && args.includes('--hard')) return 'destructive';
    if (call.sub === 'clean') return 'destructive';
    if (call.sub === 'push' && args.some(arg => arg.startsWith('--force') || /^-[A-Za-z]*f[A-Za-z]*$/.test(arg) || /^\+[^+]/.test(arg))) return 'destructive';
    return discardsGit(rest, dir) ? 'discard' : null;
  }
  if (program === 'rm') {
    const flags = [];
    for (const word of rest) {
      if (word.text === '--') break;
      if (word.text.startsWith('-')) flags.push(word.text);
    }
    const short = flags.filter(flag => !flag.startsWith('--'));
    const recursive = flags.includes('--recursive') || short.some(flag => /[rR]/.test(flag));
    const force = flags.includes('--force') || short.some(flag => flag.includes('f'));
    return recursive && force ? 'destructive' : null;
  }
  if (program === 'eval') return judge(rest.map(word => word.text).join(' '), dir, depth + 1);
  if (program === 'find') {
    let found = null;
    for (let j = 0; j < rest.length; j++) {
      if (!['-exec', '-execdir', '-ok', '-okdir'].includes(rest[j].text)) continue;
      const inner = [];
      for (j++; j < rest.length && rest[j].text !== ';' && rest[j].text !== '+'; j++) inner.push(rest[j]);
      found = worse(found, note(depth >= MAX_DEPTH ? 'destructive' : judgeCommand(Object.assign(inner, { stdin: [] }), dir, depth + 1, text), spelled(inner)));
    }
    return found;
  }
  if (SHELLS.has(program)) {
    let runsText = false;
    let readsStdin = false;
    for (let j = 0; j < rest.length; j++) {
      const flag = rest[j].text;
      if (flag === '-o' || flag === '+o') { j++; continue; }
      if (flag === '--') { readsStdin = j + 1 >= rest.length; break; }
      if (/^[-+][A-Za-z]+$/.test(flag)) {
        if (flag[0] === '-' && flag.includes('c')) runsText = true;
        if (flag[0] === '-' && flag.includes('s')) readsStdin = true;
        continue;
      }
      if (flag.startsWith('--')) continue;
      // The first operand is the text `-c` runs, else a script the shell reads.
      if (runsText) return judge(flag, dir, depth + 1);
      if (!readsStdin) return null;
      break;
    }
    if (runsText) return null;
    // It reads its commands from stdin: a heredoc or a here-string is judged,
    // and text piped in from another command is known only by the raw line.
    if (words.stdin.length) {
      let found = null;
      for (const body of words.stdin) found = worse(found, judge(body, dir, depth + 1));
      return found;
    }
    const mentioned = MENTIONS_DESTRUCTIVE.exec(text);
    return mentioned === null ? null : note('destructive', mentioned[0]);
  }
  return null;
}

/** A git call's subcommand and its words, past git's own options; `dir` moved by `-C`. */
function gitCall(words, dir) {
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
  return { sub: words[i]?.text, rest: words.slice(i + 1), dir };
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
  const call = gitCall(words, dir);
  const { sub, rest } = call;
  dir = call.dir;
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
  const found = judge(command, callDir(input));
  if (found === null) return null;
  const shown = Array.from(refused[found] ?? command).slice(0, 80).join('');
  return `Destructive command blocked for ${who}: ${shown}${found === 'destructive' ? '' : DISCARD_HINT}`;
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
