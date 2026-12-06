/**
 * PreToolUse (Bash): block data-loss commands from subagents.
 *
 * Its scope is narrow on purpose. It judges subagents only: the main agent (no
 * `agent_type`) is always let through, and the user's own permissions govern
 * it. And it judges only commands that throw work away — a stash, a hard reset,
 * a checkout or clean of the tree, a forced push, `rm -rf`. It is not a guard
 * on the main session, and not on outward actions such as a commit, a push or a
 * pull request, which the host's permissions and the person decide.
 *
 * Registered in the exec form, zero dependencies, Node >= 20. A whitelist
 * approach: only an agent named below bypasses the check, so a new agent is
 * protected by default.
 *
 * Hook input (stdin): JSON with agent_type, tool_input.command, etc.
 * Hook output: a deny in the host's PreToolUse shape to block, or exit 0 with no
 * output to allow. Input that is not JSON cannot be judged, so it is denied with
 * exit 2, the reason on stderr as well (fail closed — never fail open).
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
 * `run_command` call; any other call is let through. Every answer carries an
 * explicit decision, `{"decision":"allow"}` or `{"decision":"deny","reason"}`,
 * and input that is not JSON is denied with exit 0, since only the decision on
 * stdout was seen to act there.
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

// `git stash list` and `git stash show` only read the stash, so they pass;
// any other stash subcommand, a bare `git stash` included, is blocked.
const DESTRUCTIVE = /git\s+stash(?!\s+(?:list|show)\b)|git\s+reset\s+--hard|git\s+checkout\s+--\s+\.|git\s+checkout\s+\.\s*$|git\s+clean|git\s+push\s+(-f|--force)|rm\s+-rf/im;

/** One deny payload, in the host's shape. */
function denyJson(reason) {
  if (HOOK_SHAPE === 'agy') return JSON.stringify({ decision: 'deny', reason });
  const decision = { permissionDecision: 'deny', permissionDecisionReason: reason };
  return JSON.stringify(HOOK_SHAPE === 'copilot' ? decision : { hookSpecificOutput: { hookEventName: 'PreToolUse', ...decision } });
}

let input;
try {
  input = JSON.parse(fs.readFileSync(0, 'utf8'));
} catch {
  // The deny on stdout is what the model reads; the reason also goes to stderr,
  // which is the only channel the operator watching the terminal sees.
  process.stdout.write(`${denyJson('maister guard: unreadable hook input')}\n`);
  process.stderr.write('maister guard: the hook input is not JSON, so the call cannot be judged and is denied.\n');
  process.exit(HOOK_SHAPE === 'agy' ? 0 : 2);
}

/** On the Antigravity CLI: the subagent's conversation, or '' for the main session. */
function agySubagentId(payload) {
  const own = payload?.conversationId;
  const root = payload?.rootConversationId;
  return typeof own === 'string' && own !== '' && typeof root === 'string' && root !== '' && own !== root ? own : '';
}

/** On the Antigravity CLI: a `run_command` call's command line, or '' for any other call. */
function agyCommand(payload) {
  const toolCall = payload?.toolCall;
  return toolCall?.name === 'run_command' && typeof toolCall?.args?.CommandLine === 'string' ? toolCall.args.CommandLine : '';
}

const agy = HOOK_SHAPE === 'agy';
const agentType = typeof input?.agent_type === 'string' ? input.agent_type : '';
const command = agy ? agyCommand(input) : typeof input?.tool_input?.command === 'string' ? input.tool_input.command : '';
const agentName = agentType.startsWith(OWN_PREFIX) ? agentType.slice(OWN_PREFIX.length) : agentType;
const agentId = agy ? agySubagentId(input) : typeof input?.agent_id === 'string' ? input.agent_id : '';
const codex = HOOK_SHAPE === 'codex' || HOOK_SHAPE === 'opencode';
const subagent = codex || agy ? agentId !== '' : agentType !== '';
const exempt = !codex && !agy && WHITELIST.includes(agentName);

if (subagent && !exempt && DESTRUCTIVE.test(command)) {
  const shown = Array.from(command).slice(0, 80).join('');
  const who = codex || agy ? `subagent '${agentId}'` : `agent '${agentType}'`;
  process.stdout.write(`${denyJson(`Destructive command blocked for ${who}: ${shown}`)}\n`);
} else if (agy) {
  // The Antigravity CLI is answered with an explicit decision every time.
  process.stdout.write(`${JSON.stringify({ decision: 'allow' })}\n`);
}
process.exitCode = 0;
