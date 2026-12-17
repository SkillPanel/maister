/**
 * `dispatch-model`: the model and effort to pass on an agent call, printed so
 * the orchestrator copies a value instead of working one out.
 *
 * Why this module exists. The precedence order of the `subagents` block —
 * plan tier, the ladder handed to the session, profile, overlay, the project's
 * workflow, node and agent scopes, then the shipped defaults and the host — is
 * the engine's (`subagents.mjs`).
 * A fan-out runs this verb just before it dispatches and copies each line's
 * values into its calls, next to the agent type, so the value is in context at
 * the moment of the call and survives a compaction.
 *
 * Two modes. With `--state`, the run's frozen block is read, with its workflow
 * and the node named by `--node` as the scope, and the groups its work log
 * records per rung as the budget's count; a `config.yml` that has changed
 * since the freeze adds one note, and so does a ladder handed to the session
 * that is not the one the run froze — the run keeps what it froze. Without
 * `--state` — a skill run outside any run — the project's `config.yml` and the
 * ladder handed to the session are read and judged as a freeze would, their
 * findings returned as warnings, and the workflow and node scopes do not apply.
 *
 * The text, one line per agent, in the order asked:
 *
 *     <agent>: model <model|omit|session (your own model id)>, effort <effort|omit> — source: <level>
 *
 * `omit` means the call carries no such field and the host's own order
 * applies; `session`, printed only for a built-in agent type on Copilot,
 * means the call carries the session's own model id (`subagents.mjs`,
 * precedence item 4). Notes follow after one blank line, each opening `note:`.
 * For `codex` they also say how each agent is dispatched there — one
 * `spawn_agent` call with no agent type, its message pointed at the agent's
 * definition (`codexAgent`) — and an agent that is no built-in type and has
 * no definition file adds one `dispatch-model-agent-undefined` warning.
 * For `agy` they say how each agent is called on the Antigravity CLI — one
 * `invoke_subagent` call by its bare name, its prompt opening on the plugin
 * root (`AGY_CALL`) — and every effort is `omit`, which that call does not take.
 *
 * Refusals, each with a recovery row in the engine skill:
 * - `dispatch-model-state-unreadable` — `--state` cannot be read or parsed.
 * - `dispatch-model-not-a-run` — the file carries no `workflow:` block.
 * - `dispatch-model-unknown-node` — `--node` is not a node of the run's frozen graph.
 *
 * Reads only. Zero dependencies, `node:` builtins only, Node >= 20.
 */

import fs from 'node:fs';
import path from 'node:path';

import { parse, isPlainObject } from './state-read.mjs';
import { BUILT_IN_AGENTS, locateTarget, pluginRoot, projectRoot } from './graph.mjs';
import { projectRootOf } from './state.mjs';
import { HANDED_IN_ENV, currentProjectBlock, frozenSubagents, modelShown, projectPart, readHandedIn, resolveAgent, rungsUsed, sameBlock } from './subagents.mjs';

const CHANGED = "note: .maister/config.yml's subagents block changed since this run started; this run keeps the settings it froze, and the edits apply to the next run";

/** The note for a session whose handed-in ladder is not the run's, by what the run froze and what the session holds. */
const HANDED = {
  other: `note: the ladder handed to this session (${HANDED_IN_ENV}) is not the one this run started with; this run keeps the one it froze, and the new one applies to the next run`,
  gone: `note: this run started with a ladder handed to its session (${HANDED_IN_ENV}), and this session holds none; this run keeps the one it froze`,
  late: `note: a ladder is handed to this session (${HANDED_IN_ENV}), and this run started without one; this run keeps the settings it froze, and the ladder applies to the next run`,
};

/** The name this plugin is registered under, the same on every host. */
const OWN_PLUGIN = 'maister';

/** What a warning about an agent with no definition file says after the agent's name. */
export const UNDEFINED_AGENT = "is no built-in agent type and has no definition file under the project's, the person's or a plugin's agents";

/**
 * How an agent is dispatched on Codex, from its name as written: `{name,
 * builtIn, definition}` — `name` without this plugin's prefix (another
 * plugin's kept as written), whether it is a built-in agent type, and the
 * absolute path of its definition as the target lookup finds it under
 * `project` (null for a built-in type and for an agent with no file). Codex
 * has no agent types of its own: its `spawn_agent` is pointed at the
 * definition file instead.
 */
export function codexAgent(agent, project) {
  const at = agent.indexOf(':');
  const name = at >= 0 && agent.slice(0, at) === OWN_PLUGIN ? agent.slice(at + 1) : agent;
  const builtIn = BUILT_IN_AGENTS.includes(name);
  const found = builtIn ? null : locateTarget('agent', agent, { project });
  return { name, builtIn, definition: found === null ? null : path.resolve(found.at) };
}

/** The note, printed once for `codex`, that says how each agent above is called. */
const CODEX_CALL = 'note: on Codex each agent above is one spawn_agent call with no agent type: task_name the agent\'s name with dashes as underscores, '
  + 'fork_turns none, the model and reasoning_effort printed (a field printed omit left off), and a message that opens '
  + '"Read the agent definition at <its definition> and act as that agent." before the prompt';

/** The note, printed once for `agy`, that says how each agent above is called on the Antigravity CLI. */
const AGY_CALL = () => 'note: on the Antigravity CLI each agent above is one invoke_subagent call: TypeName the agent\'s name without the plugin\'s prefix (Explore: research), '
  + 'Role a few words naming the job, Model as printed (left off when printed omit), no effort, '
  + `and a Prompt whose first line is "Maister plugin root: ${pluginRoot()}" before the prompt. `
  + 'The call returns at once and the agent\'s result comes back as its message: end the turn and wait for every agent started before any step that reads its output';

/**
 * The parts of an opencode `subagent` call for an agent `codexAgent` described:
 * `agent` (`explore` for Explore, `general` otherwise), a three-to-five word
 * `description`, and `prompt` saying how the prompt opens. An agent with a
 * definition file is pointed at it by its absolute path; Explore and the other
 * built-in types have none and go with the prompt alone.
 */
export function opencodeSubagent(name, definition, builtIn) {
  const words = name.replace(/^.*:/, '').split(/[-_\s]+/).filter(Boolean).slice(0, 3).join(' ');
  return {
    agent: name === 'Explore' ? 'explore' : 'general',
    description: `Run ${words} agent`,
    prompt: definition !== null && !builtIn
      ? `prompt opening "Read the agent definition at ${definition} and act as that agent."`
      : 'prompt alone',
  };
}

/** The note, printed once for `opencode`, that says how each agent above is called. */
const OPENCODE_CALL = 'note: on opencode each agent above is one subagent tool call: agent general (explore for Explore), a description of three to five words, '
  + 'a prompt that opens "Read the agent definition at <its definition> and act as that agent." (a built-in agent type has no definition: the prompt alone), '
  + 'and the model printed, left off when it prints omit; no effort is ever set. End the turn after the call: the reply arrives as a later message';

/**
 * The note, printed once for `omp`, that says how each agent above is called
 * on oh-my-pi: one `task` tool call by the agent's bare name, which omp
 * discovers from a linked plugin's own `agents/`, then `wait` for the reply.
 * omp needs no definition pointer and no per-agent check here: an agent it
 * does not hold is one its own unknown-agent diagnostic names.
 */
const OMP_CALL = 'note: on oh-my-pi each agent above is one task tool call: agent the agent\'s bare name (Explore: scout), the task text the prompt, '
  + 'solutionSpace one line on how open the task is (the fix or design given, or what stays open), '
  + 'and the model printed, left off when it prints omit or the session does not allow per-call models; no effort field is set. '
  + 'The call starts the agent and returns at once: call wait to collect the reply before the next dispatch';

/**
 * Resolve each of `agents` for `host`, as typed, with or without a state.
 * Returns `{ok, text, errors, warnings}`; `text` ends with a newline.
 */
export function dispatchModel({ state = null, agents, node = null, tier = null, host }) {
  let block = null;
  let workflow = null;
  let project = null;
  let used = null;
  const notes = [];
  const warnings = [];

  if (state !== null) {
    let doc;
    try {
      doc = parse(fs.readFileSync(state, 'utf8'));
    } catch (err) {
      return refuse('dispatch-model-state-unreadable',
        `${state} cannot be read as a state document (${err.message}). Point --state at the run's orchestrator-state.yml; nothing was read further.`);
    }
    if (!isPlainObject(doc) || !isPlainObject(doc.workflow)) {
      return refuse('dispatch-model-not-a-run',
        `${state} carries no workflow block, so the engine never froze it. Run the verb on a frozen run's state, or without --state outside a run.`);
    }
    const nodes = isPlainObject(doc.workflow.nodes) ? doc.workflow.nodes : {};
    if (node !== null && !Object.hasOwn(nodes, node)) {
      return refuse('dispatch-model-unknown-node',
        `${node} is not a node of this run. Name the node that dispatches, exactly as workflow.nodes spells it; no state write fixes this.`);
    }
    const options = isPlainObject(doc.orchestrator) && isPlainObject(doc.orchestrator.options) ? doc.orchestrator.options : {};
    block = isPlainObject(options.subagents) ? options.subagents : null;
    workflow = typeof doc.workflow.name === 'string' ? doc.workflow.name : null;
    const runDir = path.dirname(path.resolve(state));
    project = projectRootOf(runDir);
    used = rungsUsed(runDir);
    if (!sameBlock(currentProjectBlock(projectRootOf(runDir)), projectPart(block))) notes.push(CHANGED);
    const drift = handedDrift(block, readHandedIn({ project: projectRootOf(runDir) }));
    if (drift !== null) notes.push(HANDED[drift]);
  } else {
    project = projectRoot();
    const frozen = frozenSubagents({ project });
    block = frozen.block;
    warnings.push(...frozen.warnings);
  }

  const lines = [];
  const ignored = [];
  for (const agent of agents) {
    const answer = resolveAgent(agent, { block, workflow, node, tier, host, used });
    lines.push(host === 'opencode' || host === 'omp'
      ? `${agent}: model ${modelShown(answer.model)} — source: ${answer.source}`
      : `${agent}: model ${modelShown(answer.model)}, effort ${answer.effort} — source: ${answer.source}`);
    if (answer.budget) notes.push(budgetNote(agent, answer.budget));
    if (answer.tierIgnored) ignored.push(agent);
  }
  if (ignored.length) {
    notes.push(`note: --tier=${tier} was ignored for ${ignored.join(', ')}: a plan tier applies only to an agent whose entry is choose: by-plan-tier, so ${ignored.length === 1 ? 'it resolves' : 'they resolve'} as without one`);
  }
  if (host === 'codex') {
    notes.push(CODEX_CALL);
    for (const agent of agents) {
      const { builtIn, definition } = codexAgent(agent, project);
      if (definition !== null) notes.push(`note: ${agent} definition: ${definition}`);
      else if (builtIn) notes.push(`note: ${agent} is a built-in agent type with no definition: its message is the prompt alone`);
      else {
        notes.push(`note: ${agent} has no definition file: do not dispatch it; stop and report the missing agent`);
        warnings.push(`dispatch-model-agent-undefined: ${agent} ${UNDEFINED_AGENT}`);
      }
    }
  }
  if (host === 'agy') notes.push(AGY_CALL());
  if (host === 'omp') notes.push(OMP_CALL);
  if (host === 'opencode') {
    notes.push(OPENCODE_CALL);
    for (const agent of agents) {
      const { builtIn, definition } = codexAgent(agent, project);
      if (definition !== null) notes.push(`note: ${agent} definition: ${definition}`);
      else if (builtIn) notes.push(`note: ${agent} is a built-in agent type with no definition: its prompt is the prompt alone`);
      else {
        notes.push(`note: ${agent} has no definition file: do not dispatch it; stop and report the missing agent`);
        warnings.push(`dispatch-model-agent-undefined: ${agent} ${UNDEFINED_AGENT}`);
      }
    }
  }
  const text = [...lines, ...(notes.length ? ['', ...new Set(notes)] : [])].map(line => `${line}\n`).join('');
  return { ok: true, text, errors: [], warnings };
}

/**
 * How the ladder the session holds now differs from the one the run froze:
 * `other`, `gone`, `late`, or null when they are the same one — told by the
 * fingerprint, so a path whose file reads the same is the same ladder.
 */
function handedDrift(block, now) {
  const frozen = isPlainObject(block) && isPlainObject(block.handed_in) ? block.handed_in : null;
  if (frozen === null) return now === null ? null : 'late';
  if (now === null) return 'gone';
  return (frozen.fingerprint ?? null) === now.fingerprint ? null : 'other';
}

function budgetNote(agent, { tier, limit, used }) {
  const counted = `note: ${agent} budget: ${used} of ${limit} groups on ${tier} used in this run`;
  return used >= limit ? `${counted} — ask before dispatching another group on ${tier}` : counted;
}

function refuse(code, message) {
  return { ok: false, text: '', errors: [{ code, message: `${code}: ${message}` }], warnings: [] };
}

