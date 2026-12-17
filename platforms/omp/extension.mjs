/**
 * The module oh-my-pi loads for Maister: it wires the plugin's hook scripts
 * to omp's events. It holds no hook logic of its own: each script is started
 * with Node, as on every other host, with a JSON payload on stdin, and its
 * output is mapped back onto the event.
 *
 * Plain Node ESM with no dependency, so omp's runtime (bun) and `node --test`
 * load it alike. The plugin's root is the folder this file sits in.
 *
 * The payload each script reads follows the shapes the scripts' Claude
 * branches read: `session_id`, `cwd` (the session's directory), `tool_name`,
 * `tool_input`, and `agent_type` for a subagent's calls. omp rebinds this
 * module to every subagent session and hands every handler the session's
 * agent identity (`ctx.agent.kind`, `"main"` or `"sub"`, always set), which is
 * what tells a subagent's call from the main session's; the guard's Claude
 * branch keys its subagent test on `agent_type`, so that is what this module
 * sets for them.
 *
 *   - A subagent's `bash` call (tool_call) goes to the guard, which blocks it
 *     by its reason; when Node cannot run the guard the call is blocked (fail
 *     closed). A subagent's `eval` cell that starts a shell or a process is
 *     blocked and sent to `bash`, since eval's `sh` helper runs without a
 *     tool call the guard could read. The main session's calls start nothing:
 *     omp's own approvals and the person decide those.
 *   - The session-start texts (the skill-invocation reminder and the edition
 *     check) run once, on the main session's first model call, and join its
 *     system prompt on every turn, since omp rebuilds that prompt each turn
 *     and never compacts it, so no post-compaction reminder runs. A text that
 *     cannot run is one logged line and the session goes without it. A subagent's system prompt gets the plugin root alone, the line the
 *     Antigravity CLI's prompts open with, since its definition names
 *     `<plugin root>` and nothing else tells it where that is.
 *   - No question hook runs: the engine prints omp's `ask` call itself and
 *     the answer comes back as the tool's result, so there is no call to hand
 *     over and no note the engine reads on this host. The session's id needs
 *     no stamp either: omp sets PI_SESSION_ID in every shell it starts.
 */

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

const SCRIPT = {
  guard: { name: 'block-destructive-commands', timeoutMs: 10_000 },
  reminder: { name: 'skill-invocation-reminder', timeoutMs: 10_000 },
  edition: { name: 'edition-check', timeoutMs: 5_000 },
};

/**
 * Start `<root>/hooks/<script>.mjs` with Node, the payload as JSON on stdin,
 * in `cwd` when it is a folder. Resolves `{ok: true, code, stdout}` once the
 * script exits, or `{ok: false, reason}` when Node cannot start it or it
 * outlives its timeout.
 */
function runScript({ name, timeoutMs }, payload, cwd) {
  return new Promise(resolve => {
    let settled = false;
    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    let child;
    try {
      const folder = typeof cwd === 'string' && cwd && path.isAbsolute(cwd) ? cwd : undefined;
      child = spawn('node', [path.join(ROOT, 'hooks', `${name}.mjs`)], { cwd: folder, shell: false, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch (error) {
      resolve({ ok: false, reason: error?.message || String(error) });
      return;
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish({ ok: false, reason: `${name}.mjs did not finish within ${timeoutMs / 1000} seconds` });
    }, timeoutMs);
    let stdout = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.resume();
    child.on('error', error => finish({ ok: false, reason: error?.message || String(error) }));
    child.on('close', code => finish({ ok: true, code, stdout }));
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(payload));
  });
}

/** A script's JSON output, `{}` when it printed nothing, or null when it printed something else. */
function outputOf(stdout) {
  if (stdout.trim() === '') return {};
  try {
    const output = JSON.parse(stdout);
    return output && typeof output === 'object' ? output : null;
  } catch {
    return null;
  }
}

/** The reason the guard denied a call with, if it did. */
function denial(output) {
  const decision = output?.hookSpecificOutput;
  return decision?.permissionDecision === 'deny' ? String(decision.permissionDecisionReason || 'Destructive command blocked') : null;
}

/** A SessionStart output's `additionalContext`, in either shape a script prints it in, or null. */
function contextOf(output) {
  const text = output?.hookSpecificOutput?.additionalContext ?? output?.additionalContext;
  return typeof text === 'string' && text.trim() !== '' ? text : null;
}

/** A SessionStart output's `systemMessage`, the line for the operator, or null. */
function systemMessageOf(output) {
  const text = output?.systemMessage;
  return typeof text === 'string' && text.trim() !== '' ? text : null;
}

/**
 * What in an eval cell starts a shell or a process: the prelude's `sh` helper,
 * a shell magic or escape line, and the Python and JavaScript process APIs.
 * Best effort by design — the guard itself reads only shell commands — so a
 * cell that names one is sent to the bash tool, where the guard reads it.
 */
const EVAL_SHELL = [
  /(?<![\w.])sh\s*\(/,
  /^\s*%{1,2}\s*(?:bash|sh|zsh|system|script|sx)\b/m,
  /^\s*!/m,
  /\bsubprocess\b|\bos\s*\.\s*(?:system|popen|exec\w*|spawn\w*|fork)\b|\bpty\s*\.\s*spawn\b|\bcommands\s*\.\s*getoutput\b/,
  /\bchild_process\b|\b(?:exec|execFile|spawn)Sync\b|\bBun\s*\.\s*(?:spawn\w*|\$)|(?<![\w.])\$`|\bDeno\s*\.\s*(?:Command|run)\b/,
];

function reachesShell(code) {
  return typeof code === 'string' && EVAL_SHELL.some(pattern => pattern.test(code));
}

const EVAL_SHELL_REASON = 'Maister blocked this subagent\'s eval cell: it starts a shell command or a process, which the command guard cannot read inside eval. Run the command with the bash tool instead.';

/** What a subagent's system prompt is told: where `<plugin root>` is. */
export const SUBAGENT_ROOT = `Maister plugin root: ${ROOT}. Every \`<plugin root>\` a maister agent names is that directory; run its scripts by that absolute path.`;

/** `additions` appended to a before_agent_start event's system prompt, each once; undefined when nothing is new. */
function withPrompt(event, additions) {
  const parts = Array.isArray(event?.systemPrompt) ? [...event.systemPrompt] : [String(event?.systemPrompt ?? '')];
  const fresh = additions.filter(text => !parts.some(part => part === text));
  if (fresh.length === 0) return undefined;
  return { systemPrompt: [...parts, ...fresh] };
}

export default function (pi) {
  /** The main session's start texts, worked out once. */
  let startText = null;

  const sessionId = ctx => {
    try {
      const id = ctx?.sessionManager?.getSessionId?.();
      return typeof id === 'string' ? id : '';
    } catch {
      return '';
    }
  };
  const isMain = ctx => ctx?.agent?.kind === 'main';

  const payloadOf = (ctx, extra = {}) => ({
    session_id: sessionId(ctx),
    cwd: typeof ctx?.cwd === 'string' ? ctx.cwd : process.cwd(),
    ...extra,
  });

  /** The main session's start texts: the reminder's and the edition check's, run once, joined; the operator line is shown that once. */
  function startTexts(ctx) {
    startText ??= (async () => {
      const texts = [];
      for (const script of [SCRIPT.reminder, SCRIPT.edition]) {
        const run = await runScript(script, { ...payloadOf(ctx), hook_event_name: 'SessionStart' }, ctx?.cwd);
        const output = run.ok ? outputOf(run.stdout) : null;
        const text = contextOf(output ?? {});
        if (text !== null) texts.push(text);
        const operator = systemMessageOf(output ?? {});
        if (operator !== null && typeof ctx?.ui?.notify === 'function') {
          try { ctx.ui.notify(operator, 'warning'); } catch { /* the model still carries it */ }
        }
        if (text === null && !run.ok) console.error(`maister: ${script.name}.mjs did not run on Node (${run.reason}); the session goes without its text.`);
      }
      return texts.join('\n\n');
    })();
    return startText;
  }

  // omp rebuilds the system prompt from its base on every turn, so the texts
  // join it on every turn; they are worked out once and stay the same, which
  // keeps the prompt's prefix stable. A compaction never reaches the system
  // prompt, so no post-compaction reminder is needed here.
  pi.on('before_agent_start', async (event, ctx) => {
    if (ctx?.agent?.kind === 'sub') return withPrompt(event, [SUBAGENT_ROOT]);
    if (!isMain(ctx)) return undefined;
    const text = await startTexts(ctx);
    return text === '' ? undefined : withPrompt(event, [text]);
  });

  // The guard: a subagent's bash call, fail closed. A subagent's eval cell
  // that reaches a shell or a process is blocked outright: its `sh` helper and
  // shell magics run on omp's own bash engine without a tool_call of their own,
  // so the guard would never read the command.
  pi.on('tool_call', async (event, ctx) => {
    if (ctx?.agent?.kind !== 'sub') return undefined;
    if (event.toolName === 'eval') {
      return reachesShell(event.input?.code) ? { block: true, reason: EVAL_SHELL_REASON } : undefined;
    }
    if (event.toolName !== 'bash') return undefined;
    const run = await runScript(
      SCRIPT.guard,
      payloadOf(ctx, {
        tool_name: 'bash',
        tool_input: event.input,
        agent_type: typeof ctx.agent?.name === 'string' && ctx.agent.name !== '' ? ctx.agent.name : 'subagent',
      }),
      ctx?.cwd,
    );
    const output = run.ok ? outputOf(run.stdout) : null;
    const reason = denial(output);
    if (reason) return { block: true, reason };
    if (!run.ok || run.code !== 0 || output === null) {
      const why = run.ok ? (run.code !== 0 ? `exit ${run.code}` : 'unreadable output') : run.reason;
      return { block: true, reason: `Maister blocked this subagent's bash call: its command guard runs on Node, and Node could not run it (${why}). Install Node 20 or newer on PATH.` };
    }
    return undefined;
  });
}
