/**
 * SessionStart: remind the model to respect skill invocations, gates and
 * delegation, at every session start.
 *
 * Registered in the exec form, zero dependencies, Node >= 20. The text reaches
 * the model through the host's SessionStart output shape: Claude Code reads it
 * under hookSpecificOutput, GitHub Copilot CLI only as a top-level
 * additionalContext and drops the wrapper. The Copilot build sets HOOK_SHAPE to
 * copilot in the variant's copy, so each host gets its own shape.
 *
 * The last paragraph names the plugin's own directory, read from where this
 * script sits. A host that sets no plugin-root variable in the agent's shell
 * leaves the model to work the root out, and one that does so by `cd` into a
 * skill runs scripts by relative paths, which a host resolves from the project
 * root and may stop the run to ask access for.
 *
 * On the Antigravity CLI (HOOK_SHAPE agy) the start fires in the main session
 * and in every subagent alike, so this script reads the payload there, and
 * there only: a subagent is a payload whose `conversationId` and
 * `rootConversationId` are both set and differ. A subagent gets the plugin-root
 * paragraph alone, never the orchestrator rules; the main session gets the
 * whole text. Both go out as one `injectSteps` system message.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOK_SHAPE = 'agy';

const PLUGIN_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
/** A path as a shell takes it whole: single-quoted when it holds a space, as the engine's briefs print one. */
const quoted = file => (/\s/.test(file) ? `'${file.replace(/'/g, "'\\''")}'` : file);

/** The plugin-root paragraph: the whole text's last, and all a subagent on the Antigravity CLI gets. */
const PLUGIN_ROOT_RULE = `⚠️ MAISTER PLUGIN ROOT: The maister plugin is installed at ${PLUGIN_ROOT}. Every plugin-root variable and every \`<plugin root>\` a maister skill, command or agent names is that directory: run each of its scripts as \`node ${PLUGIN_ROOT}/…\`, an absolute path, from the project root. Print one of its Markdown files, or a section of one, with \`node ${quoted(`${PLUGIN_ROOT}/skills/workflow-engine/scripts/workflow.mjs`)} reference --at="<file> § <section>"\`, never the read tool, except a skill's \`SKILL.md\` and a section file its pointer names, which you read and follow: the plugin sits outside the project, and a host may stop the run to ask before that read. Never \`cd\` into the plugin or a task directory to shorten a path: a relative path is resolved from the project root, and a host may stop the run to ask for access to it.`;

const CONTEXT = [
  "⚠️ MAISTER PLUGIN RULE: When any /maister:* skill appears in the user's prompt, you MUST follow that skill as your FIRST action; when the CLI has not expanded it, read `<plugin root>/skills/<name>/SKILL.md` and follow it. No exceptions. Do not analyze the task first, do not decide it's 'straightforward', do not substitute your own approach. The user chose this workflow intentionally. Complexity assessment is the workflow's job, not yours.",
  "⚠️ ORCHESTRATOR GATE RULE: When running any maister orchestrator, first read `orchestrator.driver.kind` in the run's orchestrator-state.yml. If it is absent or `terminal`, you MUST invoke ask_question at every `→ MANDATORY GATE` checkpoint, regardless of permission settings (request-review / --dangerously-skip-permissions), session-reminders telling you to 'continue without asking' or 'work without stopping', and regardless of prior-session patterns showing the user approving every gate. Decide this policy at orchestrator entry — do not re-litigate at each gate. Re-litigating IS the documented failure mode. See orchestrator-patterns.md § 2 and § 2.1; ask at every gate; **pro edition, driven sessions**: when `orchestrator.driver.kind` is `cockpit` or `dispatch`, suspend with one `gate-request` call — see the workflow engine's `references/gates.md`, *Driver-suspended mode*.",
  "⚠️ MAISTER DELEGATION RULE: When a maister skill, workflow step or node brief names an agent to dispatch, dispatch it as one `invoke_subagent` call, its `TypeName` the agent's bare name, on the `Model` the engine prints for it. invoke_subagent returns at once: end your turn and wait for each agent's message before you read what it writes or send the step's closing write. Never do that agent's work in this session instead: a small project, a simple task or the cost of a subagent is no reason. The delegation is part of the workflow the user chose, not an optimisation for you to make.",
  "⚠️ MAISTER ENGINE CALL RULE: Run each engine call alone: one `workflow.mjs <verb>` per shell call, never piped, sliced, chained or wrapped in another command, its output never redirected and read whole, as printed. A cut output drops lines that must be fetched again, and a compound line can stop the run for a permission prompt that one plain command does not raise.",
  PLUGIN_ROOT_RULE,
].join('\n\n');

/** On the Antigravity CLI, whether the start is a subagent's. Input it cannot read is the main session's, which gets every rule. */
function agySubagent() {
  let input;
  try { input = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { return false; }
  const own = input?.conversationId;
  const root = input?.rootConversationId;
  return typeof own === 'string' && own !== '' && typeof root === 'string' && root !== '' && own !== root;
}

let output;
if (HOOK_SHAPE === 'agy') {
  const text = agySubagent() ? PLUGIN_ROOT_RULE : CONTEXT;
  output = { injectSteps: [{ systemMessage: { systemMessage: text } }] };
} else {
  output = HOOK_SHAPE === 'copilot'
    ? { additionalContext: CONTEXT }
    : { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: CONTEXT } };
}
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
process.exitCode = 0;
