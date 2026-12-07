/**
 * The module opencode loads for Maister: it registers the tree's skills and
 * `/maister:<name>` commands and wires opencode's hooks to the plugin's hook
 * scripts. It holds no hook logic of its own: each script is started with Node,
 * as on every other host, with a JSON payload on stdin, and its output is
 * mapped back onto the event.
 *
 * Plain Node ESM with no dependency, so opencode's runtime and `node --test`
 * load it alike. The plugin's root is the folder this file sits in.
 *
 * The payload each script reads: `session_id`, `cwd` (the session's
 * directory), `tool_name` (`shell` or `question`), `tool_input`, and
 * `agent_id` for a subagent only; after a question, `tool_response`
 * (`{answers: [[label, …], …]}`), or `error` (the message) when the call failed.
 *
 *   - A subagent's `shell` call (execute.before) goes to the guard, which
 *     blocks it by its reason; when Node cannot run the guard the call is
 *     blocked (fail closed). The main session's shell calls start nothing.
 *   - A main session's `question` call goes to the hand-over before
 *     (its `updatedInput` becomes the call) and to the record after; either
 *     failing lets the call stand as it is (fail open).
 *   - The reminder runs once per server start; its text is added to the system
 *     prompt of every main session's model call, once, in the shape the prompt
 *     already has (a system part `{type: 'text', text}` in a list of parts).
 *     When it cannot run, one line is logged and nothing is added.
 *   - Every shell opencode creates carries MAISTER_OPENCODE_PID, this server's
 *     process id, which the engine reads to tell agents of an earlier server
 *     from its own.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const FLOOR = [2, 4, 4];
const PROCESS_VARIABLE = 'MAISTER_OPENCODE_PID';
/** The agents opencode runs as subagents, the answer when a session's parent cannot be looked up. */
const SUBAGENT_AGENTS = new Set(['general', 'explore']);

const SCRIPT = {
  guard: { name: 'block-destructive-commands', timeoutMs: 10_000 },
  reminder: { name: 'skill-invocation-reminder', timeoutMs: 10_000 },
  handOver: { name: 'hand-over-question', timeoutMs: 5_000 },
  record: { name: 'record-question-outcome', timeoutMs: 5_000 },
};

/** Whether `version` is a release below the floor; a version it cannot read is not. */
function belowFloor(version) {
  const parts = (typeof version === 'string' ? version.trim() : '').match(/^v?(\d+)\.(\d+)\.(\d+)/);
  if (!parts) return false;
  for (let index = 0; index < FLOOR.length; index += 1) {
    const part = Number(parts[index + 1]);
    if (part !== FLOOR[index]) return part < FLOOR[index];
  }
  return false;
}

/** A markdown file's frontmatter fields (one-line values) and its body. */
function readMarkdown(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const head = text.match(/^---\n([\s\S]*?)\n---\n?/);
  const fields = {};
  if (head) {
    for (const line of head[1].split('\n')) {
      const field = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
      if (field) fields[field[1]] = field[2].trim().replace(/^(['"])(.*)\1$/, '$2');
    }
  }
  return { fields, body: (head ? text.slice(head[0].length) : text).trim() };
}

/** The `.md` files or skill folders under one of the tree's folders, sorted; none when it is missing. */
function entries(folder) {
  try {
    return fs.readdirSync(path.join(ROOT, folder)).sort();
  } catch {
    return [];
  }
}

/** Every skill of the tree, internal ones included. */
function readSkills() {
  const skills = [];
  for (const id of entries('skills')) {
    const file = path.join(ROOT, 'skills', id, 'SKILL.md');
    if (!fs.existsSync(file)) continue;
    const { fields, body } = readMarkdown(file);
    skills.push({ id, name: fields.name || id, description: fields.description || '', path: file, content: body, invocable: fields['user-invocable'] !== 'false' });
  }
  return skills;
}

/** The prompt a command submits: its lead, then the typed arguments, word for word, as a block of their own. */
function promptOf(lead, input) {
  const typed = typeof input?.prompt === 'string' ? input.prompt : input?.prompt?.text;
  return typeof typed === 'string' && typed.trim() !== '' ? `${lead}\n\n${typed}` : lead;
}

/** Every `/maister:<name>` command: one per user-invocable skill and one per `commands/*.md`. */
function readCommands(skills) {
  const commands = skills.filter(skill => skill.invocable).map(skill => ({
    name: `maister:${skill.id}`,
    description: skill.description,
    lead: `Load the skill \`${skill.id}\` with the skill tool and follow it.`,
  }));
  for (const file of entries('commands').filter(name => name.endsWith('.md'))) {
    const { fields, body } = readMarkdown(path.join(ROOT, 'commands', file));
    commands.push({ name: `maister:${file.slice(0, -3)}`, description: fields.description || '', lead: body });
  }
  return commands;
}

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
      const folder = typeof cwd === 'string' && cwd && fs.existsSync(cwd) ? cwd : undefined;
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

/**
 * The system prompt with `text` added once, in the shape it already has: a
 * system part in a list of parts, a string in a list of strings, the joined
 * string when it is a string, and a list of one part when it is empty or
 * missing. A list is changed in place. The part carries only `type` and
 * `text`, as opencode builds one: a neighbour's `cache` or `metadata` belongs
 * to that entry, not to the reminder.
 */
function withReminder(system, text) {
  if (typeof system === 'string') return system.includes(text) ? system : system ? `${system}\n\n${text}` : text;
  if (!Array.isArray(system)) return [{ type: 'text', text }];
  if (system.some(entry => entry === text || entry?.text === text)) return system;
  system.push(system.length > 0 && system.every(entry => typeof entry === 'string') ? text : { type: 'text', text });
  return system;
}

const plugin = {
  id: 'maister',
  async setup(ctx) {
    const version = ctx?.app?.version;
    const skills = readSkills();
    const commands = readCommands(skills);

    // Below the floor nothing of Maister runs: no skill and no hook is
    // registered. opencode only logs a plugin that fails to load, so each
    // /maister: command is still registered and answers with the floor, which
    // is where the person looks; the message also goes to the log once.
    if (belowFloor(version)) {
      const floor = `Maister needs opencode 2.4.4 or newer; this is opencode ${version}.`;
      console.error(`maister: ${floor}`);
      try {
        await ctx.command.transform(draft => {
          for (const command of commands) {
            draft.add({ name: command.name, description: floor, execute: async () => { throw new Error(floor); } });
          }
        });
      } catch {
        throw new Error(floor);
      }
      return;
    }
    const sessions = new Map();
    let reminder = null;

    /** The session's place: whether it is a subagent's and its directory. A failed lookup is not kept. */
    async function sessionOf(event) {
      const id = event?.sessionID;
      if (sessions.has(id)) return sessions.get(id);
      try {
        const info = await ctx.session.get({ sessionID: id });
        const place = { subagent: Boolean(info?.parentID), cwd: info?.location?.directory || ctx.location?.directory || process.cwd() };
        sessions.set(id, place);
        return place;
      } catch {
        return { subagent: SUBAGENT_AGENTS.has(event?.agent), cwd: ctx.location?.directory || process.cwd() };
      }
    }

    const payload = (event, place, extra = {}) => ({
      session_id: event.sessionID,
      cwd: place.cwd,
      tool_name: event.tool,
      tool_input: event.input,
      ...(place.subagent ? { agent_id: event.sessionID || 'subagent' } : {}),
      ...extra,
    });

    /** The reminder's text, read once: null when the script could not give one. */
    function reminderText() {
      reminder ??= runScript(SCRIPT.reminder, { hook_event_name: 'SessionStart', cwd: ctx.location?.directory }, ctx.location?.directory).then(run => {
        const text = run.ok && run.code === 0 ? outputOf(run.stdout)?.hookSpecificOutput?.additionalContext : undefined;
        if (typeof text === 'string' && text.trim() !== '') return text;
        console.error(`maister: the session reminder did not run on Node (${run.ok ? `exit ${run.code}` : run.reason}); sessions go without it.`);
        return null;
      });
      return reminder;
    }

    await ctx.skill.transform(draft => {
      for (const skill of skills) draft.add({ id: skill.id, name: skill.name, description: skill.description, path: skill.path, content: skill.content });
    });

    await ctx.command.transform(draft => {
      for (const command of commands) {
        draft.add({
          name: command.name,
          description: command.description,
          execute: async input => {
            await ctx.session.prompt({ sessionID: input?.sessionID, text: promptOf(command.lead, input) });
          },
        });
      }
    });

    await ctx.tool.hook('execute.before', async event => {
      if (event?.tool === 'shell') {
        const place = await sessionOf(event);
        if (!place.subagent) return;
        const run = await runScript(SCRIPT.guard, payload(event, place), place.cwd);
        const output = run.ok ? outputOf(run.stdout) : null;
        const reason = denial(output);
        if (reason) throw new Error(reason);
        if (!run.ok || run.code !== 0 || output === null) {
          const why = run.ok ? (run.code !== 0 ? `exit ${run.code}` : 'unreadable output') : run.reason;
          throw new Error(`Maister blocked this subagent's shell call: its command guard runs on Node, and Node could not run it (${why}). Install Node 20 or newer on PATH.`);
        }
        return;
      }
      if (event?.tool === 'question') {
        const place = await sessionOf(event);
        if (place.subagent) return;
        const run = await runScript(SCRIPT.handOver, payload(event, place), place.cwd);
        const updated = run.ok && run.code === 0 ? outputOf(run.stdout)?.hookSpecificOutput?.updatedInput : undefined;
        if (updated && typeof updated === 'object') event.input = updated;
      }
    });

    await ctx.tool.hook('execute.after', async event => {
      if (event?.tool !== 'question') return;
      const place = await sessionOf(event);
      if (place.subagent) return;
      const outcome = event.status === 'error'
        ? { error: event.error?.message || String(event.error ?? 'the question call failed') }
        : { tool_response: { answers: event.result?.output?.answers ?? event.result?.metadata?.answers } };
      await runScript(SCRIPT.record, payload(event, place, outcome), place.cwd);
    });

    await ctx.session.hook('context', async event => {
      const place = await sessionOf(event);
      if (place.subagent) return;
      const text = await reminderText();
      if (text === null) return;
      event.system = withReminder(event.system, text);
    });

    await ctx.shell.hook('create.before', event => {
      if (event.env && typeof event.env === 'object') event.env[PROCESS_VARIABLE] = String(process.pid);
      else event.env = { [PROCESS_VARIABLE]: String(process.pid) };
    });
  },
};

export default plugin;
