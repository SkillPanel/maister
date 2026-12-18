/**
 * The models and effort a run's subagents are dispatched with: the shipped
 * defaults, the `subagents` block a project, an overlay and a profile may
 * carry, the judgement of that block, the copy the freeze records and the one
 * resolution every reader of it shares.
 *
 * Why this module exists. Both hosts take a model on each agent call, and that
 * value outranks the agent's frontmatter, so the choice is made at the call.
 * A model composing the call should copy one printed value rather than work out
 * a precedence order itself, so the order lives here, once: `dispatch-model`
 * prints it, `node-brief` prints it on an `agent:` node's `runs:` line, and the
 * freeze records the block both of them read for a run.
 *
 * Where a block comes from, and the copy the freeze records:
 *
 *   project   the `subagents:` key of `.maister/config.yml`, the one place
 *             that may remap the ladder (`tiers`)
 *   overlay   each overlay's top-level `subagents:`, folded in the order the
 *             overlays apply, a later entry replacing an earlier one
 *   profile   the selected profile's `subagents:`
 *   handed-in the ladder whoever started the session handed it, in the
 *             `MAISTER_SUBAGENTS` variable: a JSON object holding `tiers` and
 *             `agents`, or the path of a file holding one (*The handed-in
 *             ladder* below)
 *
 * The freeze writes `orchestrator.options.subagents` as the project block with
 * the others under `overlay:`, `profile:` and `handed_in:`, kept apart so the
 * order below still holds when the copy is read back. A run with none of the
 * four records no key. The files carry no hash: the state is its own record,
 * and a later edit of `config.yml` reaches the next run, never this one.
 *
 * Precedence, first hit wins:
 *
 *   1. the plan tier a caller passes, when the agent's entry is
 *      `choose: by-plan-tier`, clamped to that entry's `allowed` and
 *      `ceiling` — for any other agent the tier is not read;
 *   2. an entry naming the agent, from the most specific layer: the handed-in
 *      ladder, the profile, the overlay, the project, then the shipped table —
 *      each layer read as `workflows.<w>.nodes.<n>.agents`, then
 *      `workflows.<w>.agents`, then `agents`;
 *   3. a `default`, in the same layer order — so a default covers only the
 *      agents no layer names, and never moves one the shipped table assigns;
 *      An entry whose `tier` is given per host and does not name the host is
 *      passed over there, as a pinned model is on Copilot, and the next level
 *      answers;
 *   4. the host, when nothing answers or the answer is `inherit` — an
 *      entry's `tier` or `model`, or a `claude`, `copilot`, `codex`, `agy` or `opencode` cell of a rung or
 *      a preset: the call then carries no model and the host's own order
 *      applies. `inherit` is never a Copilot alias and never a premium model.
 *      One exception: on Copilot a built-in agent type has a default model of
 *      its own, which a call without a model keeps, and no process the engine
 *      runs can learn the session's model id. The session can — its own
 *      instructions name it — so for a built-in agent there the answer is
 *      `SESSION`: the call carries the session's own model id.
 *
 * An effort applies on both hosts, and neither checks the value, so the
 * judgement below does. A rung's effort is the default for whatever runs on
 * it; an entry's own effort replaces it, and `effort: inherit` on either sends
 * none. A pinned `model` is a Claude Code alias; on Copilot
 * such an entry is passed over and the next level answers.
 *
 * The built-in agent types (`BUILT_IN_AGENTS`) are matched without regard to
 * case, in the judgement and in the resolution, so a block naming `Explore`
 * also covers Copilot's `explore`.
 *
 * A block with any error is refused whole — every layer of it — and the
 * shipped defaults apply, each error returned as a `subagents-error:` warning
 * saying so. Nothing here ever stops a run: a refused block costs the choice,
 * never the run.
 *
 * The handed-in ladder. A session's starter — a script, a CI job, a launcher —
 * sets `MAISTER_SUBAGENTS` to say what the rungs mean in the sessions it
 * starts, whatever project they open. A value that opens with `{` is the JSON
 * itself; any other is the path of a JSON file, a relative one read from the
 * project root. It is judged on its own, by the rules of a project block, so
 * an error in one never costs the other: with an error it is refused whole,
 * the warning says so, and the project's settings apply. A rung it names is
 * the shipped cell with its own laid over, the project's remap of that rung
 * unread; a rung it leaves out stays the project's. The freeze records it as
 * `handed_in: {source, fingerprint, applied, tiers, agents}` — `source` is
 * `env` or `file`, `fingerprint` the SHA-256 of the bytes read (absent when a
 * path could not be read), and a refused one keeps the first three with
 * `applied: false` — and a run reads that copy from then on, never the
 * variable. Unset or blank, nothing is read and nothing is recorded.
 *
 * Pure apart from the file reads: no stdio, and every finding is returned as
 * data.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { parseDefinition } from './definition.mjs';
import { BUILT_IN_AGENTS, HOSTS, locateTarget, pluginManifest, pluginRoot } from './graph.mjs';
import { HANDED_IN_LADDER, HANDED_IN_VARIABLE, keysOf } from './interface-shapes.mjs';
import { SHIPPED_HOST } from '../../../../lib/host.mjs';

/** The ladder, cheapest first. A project remaps a rung's cells; it adds none. */
export const LADDER = ['light', 'standard', 'deep'];

/** What `effort` may be, on a tier, a preset or an entry. */
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

/** The hosts the verb answers for, declared beside the grammar that names them too. */
export { HOSTS };

/**
 * Claude Code's model aliases. A Claude Code call takes one of these and
 * refuses a full id before it launches, so a `claude` cell and a pinned
 * `model` are one of them or `inherit`. Copilot takes an alias without a word
 * and runs another model in its place, so a `copilot` cell is a model id,
 * never one of these.
 */
const CLAUDE_ALIASES = ['haiku', 'sonnet', 'opus', 'fable'];

/**
 * Copilot's per-request cost of a model, where it is above one request. A
 * Copilot cell naming one of these warns unless it carries `premium: true`.
 */
const COPILOT_MULTIPLIERS = { 'claude-opus-5.5': 15 };

/** The value that hands the choice to the host. */
const INHERIT = 'inherit';

/** What a resolved `inherit` prints: the call carries no such field. */
export const OMIT = 'omit';

/**
 * What a resolved `inherit` model prints for a built-in agent type on
 * Copilot: the call carries the session's own model id, which the session
 * reads from its instructions (precedence item 4).
 */
export const SESSION = 'session';

/** The one `choose` policy. */
const BY_PLAN_TIER = 'by-plan-tier';

/** The rung a `by-plan-tier` group with no planner tier gets, unless the entry says otherwise. */
const UNASSESSED = 'standard';

/**
 * Maister's own table: the ladder with a cell per host, the light rung on high
 * effort, the clerical agents and the built-in explore agent on `light`, the
 * docs operator and the standards scanner on the session's model on Claude
 * Code and on `standard` on Copilot, where the session's model may be any, and
 * the task-group implementer on the planner's tier, up to `deep` on Claude
 * Code and `standard` on Copilot, where the deep model bills far above one
 * request, with no budget on any rung, since the plan's tiers already decided
 * which groups need what, and the reviewers on `deep` and `standard` by the same reckoning. The verification fix loops of the built-in workflows hand their
 * fixes to the implementer with no planner tier; those calls inherit the
 * session's model instead. Everything else inherits — the two runners among
 * them, by having no entry: the verification runner judges what is fixable,
 * what is risky and what a re-check covers, and the implementation runner
 * whether a group's report is accepted and what a failure calls for, so both
 * run on the session's model, as the fix loops do. `init` writes the same values into a new `config.yml`, so keep
 * the two in step.
 */
export const SHIPPED = Object.freeze({
  tiers: {
    light: { claude: 'haiku', copilot: 'claude-haiku-5.5', codex: 'gpt-6-luna', agy: 'flash_lite', effort: 'high' },
    standard: { claude: 'sonnet', copilot: 'claude-sonnet-5.5', codex: 'gpt-6.2-sol', agy: 'flash' },
    deep: { claude: 'opus', copilot: 'claude-opus-5.5', codex: 'gpt-6.2-astra', agy: 'pro' },
  },
  default: { tier: INHERIT },
  agents: {
    'project-analyzer': { tier: 'light' },
    'docs-operator': { tier: { claude: INHERIT, copilot: 'standard', codex: INHERIT, agy: INHERIT } },
    'standards-scanner': { tier: { claude: INHERIT, copilot: 'standard', codex: INHERIT, agy: INHERIT } },
    'task-classifier': { tier: 'light' },
    'test-suite-runner': { tier: 'light' },
    'html-companion-writer': { tier: 'light' },
    'question-reader': { tier: 'light' },
    Explore: { tier: 'light' },
    'spec-conformance-review': { tier: { claude: 'deep', copilot: 'standard', codex: 'deep', agy: 'deep' } },
    'code-risk-review': { tier: { claude: 'deep', copilot: 'standard', codex: 'deep', agy: 'deep' } },
    'simplicity-review': { tier: { claude: 'deep', copilot: 'standard', codex: 'deep', agy: 'deep' } },
    'spec-auditor': { tier: { claude: 'deep', copilot: 'standard', codex: 'deep', agy: 'deep' } },
    'task-group-implementer': {
      choose: BY_PLAN_TIER,
      allowed: ['light', 'standard', 'deep'],
      unassessed: 'standard',
      ceiling: { claude: 'deep', copilot: 'standard', codex: 'deep', agy: 'deep' },
    },
  },
  workflows: {
    development: { nodes: { verification: { agents: { 'task-group-implementer': { model: INHERIT } } } } },
    performance: { nodes: { verification: { agents: { 'task-group-implementer': { model: INHERIT } } } } },
    migration: { nodes: { 'issue-resolution': { agents: { 'task-group-implementer': { model: INHERIT } } } } },
  },
});

/** The keys of each level. A key outside its level's set warns and is dropped. */
const BLOCK_KEYS = ['tiers', 'presets', 'default', 'agents', 'workflows'];
const LAYER_KEYS = ['presets', 'default', 'agents', 'workflows'];
const CELL_KEYS = ['claude', 'copilot', 'codex', 'agy', 'opencode', 'omp', 'effort', 'premium'];
const ENTRY_KEYS = ['tier', 'preset', 'model', 'effort', 'choose', 'allowed', 'unassessed', 'ceiling', 'budget'];
const HANDED_IN_KEYS = keysOf(HANDED_IN_LADDER);
const WORKFLOW_KEYS = ['agents', 'nodes'];
const NODE_KEYS = ['agents'];

/** The keys an entry picks its model by; at most one of them. */
const PICKS = ['tier', 'preset', 'model', 'choose'];

/** A name the state's one-line writer can hold as a key. */
const NAME = /^[A-Za-z0-9._-]+$/;

/** A model name: one token, nothing the one-line writer would refuse. */
const MODEL = /^[A-Za-z0-9._:/@[\]-]+$/;

/**
 * An opencode model: `provider/model`, the form opencode names a model in,
 * with an optional `#variant` (a provider's named setting, such as a
 * reasoning effort). A bare id names no provider, and a Claude Code alias is
 * no model there.
 */
const OPENCODE_MODEL = /^[A-Za-z0-9._@-]+\/[A-Za-z0-9._:/@[\]-]+(?:#[A-Za-z0-9._-]+)?$/;

/**
 * An oh-my-pi model: `provider/model-id`, the form omp names a model in, with
 * an optional `@upstream` (the provider a model id resolves through) and an
 * optional `:level` thinking level, as a task result prints one
 * (`zai/glm-4.5-flash:high`). The model id may hold slashes of its own, as a
 * routing provider's do (`openrouter/anthropic/claude-sonnet-4.5`). A bare id
 * names no provider.
 */
const OMP_MODEL = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-][A-Za-z0-9._\/-]*(?:[@][A-Za-z0-9._-]+)?(?::[A-Za-z0-9._-]+)?$/;

/** Where a project's config lives, relative to its root. */
const CONFIG = path.join('.maister', 'config.yml');

/**
 * The variable a session's starter hands a ladder in by. Its name is also what
 * a finding about the ladder shows in place of a file.
 */
export const HANDED_IN_ENV = HANDED_IN_VARIABLE;

/** The layer kind, and the source label, of the handed-in ladder. */
const HANDED_IN = 'handed-in';

// ---------------------------------------------------------------------------
// reading
// ---------------------------------------------------------------------------

/**
 * The `subagents` block of a project's `config.yml`: `{file, block, errors}`,
 * `block` null when the file or the key is absent. Only the top-level
 * `subagents:` entry is cut out and read, so the rest of the file — free for
 * any YAML the engine's reader does not take — can never refuse it. A block
 * the reader refuses is one error.
 */
export function readConfigBlock(root) {
  const file = path.join(root, CONFIG);
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return { file, block: null, errors: [] };
  }
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const start = lines.findIndex(line => /^subagents\s*:/.test(line));
  if (start < 0) return { file, block: null, errors: [] };
  let end = start + 1;
  while (end < lines.length && (lines[end].trim() === '' || /^\s/.test(lines[end]) || lines[end].startsWith('#'))) end++;
  const parsed = parseDefinition(lines.slice(start, end).join('\n'), file);
  if (parsed.doc === null) {
    const error = parsed.errors[0];
    return { file, block: null, errors: [{ file, path: error?.path || 'subagents', message: error?.message ?? 'cannot be read' }] };
  }
  const block = parsed.doc.subagents;
  return { file, block: block === null || block === undefined ? null : block, errors: [] };
}

/**
 * What the session was handed, unjudged: null when `MAISTER_SUBAGENTS` is
 * unset or blank, else `{source, fingerprint, text, fault}`. `source` is `env`
 * for a value that opens with `{` and `file` for a path; `fingerprint` is
 * `sha256:` over the bytes read and `text` those bytes, both null with `fault`
 * set when the path cannot be read.
 */
export function readHandedIn({ project, env = process.env }) {
  const value = typeof env?.[HANDED_IN_ENV] === 'string' ? env[HANDED_IN_ENV] : '';
  if (value.trim() === '') return null;
  const digest = bytes => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
  if (value.trimStart().startsWith('{')) {
    return { source: 'env', fingerprint: digest(Buffer.from(value, 'utf8')), text: value, fault: null };
  }
  try {
    const bytes = fs.readFileSync(path.resolve(project, value.trim()));
    return { source: 'file', fingerprint: digest(bytes), text: bytes.toString('utf8'), fault: null };
  } catch (err) {
    return { source: 'file', fingerprint: null, text: null, fault: `the file it names cannot be read (${err.code ?? err.message})` };
  }
}

/** An overlay document's own block, and each of its profiles' blocks, as `{file, prefix, block}`. */
function overlayLayers(overlay) {
  const doc = isMap(overlay?.doc) ? overlay.doc : {};
  const own = doc.subagents === undefined ? [] : [{ file: overlay.file, prefix: 'subagents', block: doc.subagents, kind: 'overlay' }];
  const profiles = isMap(doc.profiles) ? Object.entries(doc.profiles) : [];
  return {
    own,
    profiles: profiles
      .filter(([, ops]) => isMap(ops) && ops.subagents !== undefined)
      .map(([name, ops]) => ({ name, file: overlay.file, prefix: `profiles.${name}.subagents`, block: ops.subagents, kind: 'profile' })),
  };
}

// ---------------------------------------------------------------------------
// judging
// ---------------------------------------------------------------------------

/**
 * Judge a set of layers together, as one run would read them: the presets of
 * every layer are known to every other. Returns `{errors, warnings, clean}`:
 * errors as `{file, path, message}`, warnings as code strings, and each layer's
 * block with the keys that warned dropped, ready to freeze.
 */
function judge(layers, { project }) {
  const errors = [];
  const warnings = [];
  const presets = new Set();
  for (const layer of layers) {
    // The handed-in ladder carries no presets, so an entry of it naming one is an error.
    if (layer.kind === HANDED_IN) continue;
    if (isMap(layer.block) && isMap(layer.block.presets)) for (const name of Object.keys(layer.block.presets)) presets.add(name);
  }
  const clean = layers.map(layer => judgeLayer(layer, { presets, project, errors, warnings }));
  return { errors, warnings, clean };
}

function judgeLayer(layer, context) {
  const at = { file: layer.file, path: layer.prefix };
  const fault = (where, message) => context.errors.push({ file: layer.file, path: where, message });
  if (!isMap(layer.block)) {
    fault(at.path, layer.kind === HANDED_IN ? `a handed-in ladder is a JSON object holding ${HANDED_IN_KEYS.join(' and ')}` : 'the subagents block is a mapping');
    return null;
  }
  const keys = layer.kind === 'project' ? BLOCK_KEYS : layer.kind === HANDED_IN ? HANDED_IN_KEYS : LAYER_KEYS;
  const remaps = keys.includes('tiers');
  if (!remaps && Object.hasOwn(layer.block, 'tiers')) {
    fault(`${at.path}.tiers`, `an ${layer.kind} carries no tiers: only the project's config.yml remaps the ladder`);
  }
  const out = {};
  for (const [key, value] of Object.entries(layer.block)) {
    const where = at.path === '' ? key : `${at.path}.${key}`;
    if (key === 'tiers' && !remaps) continue;
    if (!keys.includes(key)) {
      unknownKey(context, layer.file, where, keys);
      continue;
    }
    if (key === 'tiers') out.tiers = judgeCells(value, where, layer.file, context, { tiers: true });
    if (key === 'presets') out.presets = judgeCells(value, where, layer.file, context, { tiers: false });
    if (key === 'default') out.default = judgeEntry(value, where, layer.file, context);
    if (key === 'agents') out.agents = judgeAgents(value, where, layer.file, context);
    if (key === 'workflows') out.workflows = judgeWorkflows(value, where, layer.file, context);
  }
  return out;
}

/** The ladder's cells or the presets: each a map of host cells, an effort and `premium`. */
function judgeCells(value, where, file, context, { tiers }) {
  const fault = (at, message) => context.errors.push({ file, path: at, message });
  if (!isMap(value)) {
    fault(where, `${tiers ? 'tiers' : 'presets'} is a mapping of ${tiers ? 'rung' : 'preset name'} to its cells`);
    return {};
  }
  const out = {};
  for (const [name, cell] of Object.entries(value)) {
    const at = `${where}.${name}`;
    if (tiers && !LADDER.includes(name)) {
      fault(at, `"${name}" is not a tier: the ladder is ${LADDER.join(', ')}, and a project remaps a rung, never adds one`);
      continue;
    }
    if (!NAME.test(name)) {
      fault(at, `"${name}" is not a usable preset name: letters, digits, dot, dash and underscore`);
      continue;
    }
    if (!isMap(cell)) {
      fault(at, `a ${tiers ? 'tier' : 'preset'} is a mapping of claude, copilot, codex, agy, opencode, omp, effort and premium`);
      continue;
    }
    const kept = {};
    for (const [key, item] of Object.entries(cell)) {
      const field = `${at}.${key}`;
      if (!CELL_KEYS.includes(key)) {
        unknownKey(context, file, field, CELL_KEYS);
        continue;
      }
      if (key === 'opencode' && !isOpencodeModel(item)) {
        fault(field, opencodeRefusal(item));
        continue;
      }
      if (key === 'omp' && !isOmpModel(item)) {
        fault(field, ompRefusal(item));
        continue;
      }
      if (key === 'claude' || key === 'copilot' || key === 'codex' || key === 'agy') {
        if (!isModel(item)) {
          fault(field, `${describe(item)} is not a model name`);
          continue;
        }
        if (key === 'claude' && !isClaudeModel(item)) {
          fault(field, claudeRefusal(item));
          continue;
        }
        if (key === 'codex' && CLAUDE_ALIASES.includes(item)) {
          fault(field, `"${item}" is a Claude Code alias, which Codex does not take: a codex cell names a model id, such as gpt-6.2-sol, or inherit`);
          continue;
        }
        if (key === 'agy' && CLAUDE_ALIASES.includes(item)) {
          fault(field, `"${item}" is a Claude Code alias, which the Antigravity CLI does not take: an agy cell names a tier word such as flash, or inherit`);
          continue;
        }
        if (key === 'copilot' && CLAUDE_ALIASES.includes(item)) {
          fault(field, `"${item}" is a Claude Code alias, which Copilot takes without a word and replaces with a model of its own: a copilot cell names a model id, such as claude-${item}-5.5, or inherit`);
          continue;
        }
      }
      if (key === 'effort' && !isEffort(item)) {
        fault(field, effortRefusal(item));
        continue;
      }
      if (key === 'premium' && typeof item !== 'boolean') {
        fault(field, `premium is true or false, not ${describe(item)}`);
        continue;
      }
      kept[key] = item;
    }
    const multiplier = COPILOT_MULTIPLIERS[kept.copilot];
    if (multiplier > 1 && kept.premium !== true) {
      context.warnings.push(`subagents-premium-model:${shownFile(file, context)}:${at}.copilot — ${kept.copilot} costs ${multiplier}× per request on Copilot; add premium: true to the cell to confirm the cost`);
    }
    out[name] = kept;
  }
  return out;
}

/** An agents map: each name known, each entry judged. */
function judgeAgents(value, where, file, context) {
  if (!isMap(value)) {
    context.errors.push({ file, path: where, message: 'agents is a mapping of agent name to entry' });
    return {};
  }
  const out = {};
  for (const [name, entry] of Object.entries(value)) {
    const at = `${where}.${name}`;
    if (!NAME.test(name)) {
      context.errors.push({ file, path: at, message: `"${name}" is not a usable agent name: write the bare name, without a plugin prefix` });
      continue;
    }
    if (!builtInOf(name) && locateTarget('agent', name, { project: context.project }) === null) {
      context.warnings.push(`subagents-unknown-agent:${shownFile(file, context)}:${at} — no agent of that name is found in the project, the operator's directories or an installed plugin; it applies only once one is`);
    }
    out[name] = judgeEntry(entry, at, file, context);
  }
  return out;
}

/** `workflows.<w>`: its agents, and its nodes' agents. */
function judgeWorkflows(value, where, file, context) {
  const fault = (at, message) => context.errors.push({ file, path: at, message });
  if (!isMap(value)) {
    fault(where, 'workflows is a mapping of workflow name to its agents and nodes');
    return {};
  }
  const out = {};
  for (const [workflow, body] of Object.entries(value)) {
    const at = `${where}.${workflow}`;
    if (!NAME.test(workflow)) {
      fault(at, `"${workflow}" is not a workflow name`);
      continue;
    }
    if (!isMap(body)) {
      fault(at, 'a workflow entry is a mapping of agents and nodes');
      continue;
    }
    const kept = {};
    for (const [key, item] of Object.entries(body)) {
      if (!WORKFLOW_KEYS.includes(key)) {
        unknownKey(context, file, `${at}.${key}`, WORKFLOW_KEYS);
        continue;
      }
      if (key === 'agents') kept.agents = judgeAgents(item, `${at}.agents`, file, context);
      if (key === 'nodes') kept.nodes = judgeNodes(item, `${at}.nodes`, file, context);
    }
    out[workflow] = kept;
  }
  return out;
}

function judgeNodes(value, where, file, context) {
  const fault = (at, message) => context.errors.push({ file, path: at, message });
  if (!isMap(value)) {
    fault(where, 'nodes is a mapping of node id to its agents');
    return {};
  }
  const out = {};
  for (const [node, body] of Object.entries(value)) {
    const at = `${where}.${node}`;
    if (!NAME.test(node)) {
      fault(at, `"${node}" is not a node id`);
      continue;
    }
    if (!isMap(body)) {
      fault(at, 'a node entry is a mapping holding agents');
      continue;
    }
    const kept = {};
    for (const [key, item] of Object.entries(body)) {
      if (!NODE_KEYS.includes(key)) {
        unknownKey(context, file, `${at}.${key}`, NODE_KEYS);
        continue;
      }
      kept.agents = judgeAgents(item, `${at}.agents`, file, context);
    }
    out[node] = kept;
  }
  return out;
}

/** One entry: a tier, a preset, a pinned model, an effort, or the by-plan-tier policy. */
function judgeEntry(value, where, file, context) {
  const fault = (at, message) => context.errors.push({ file, path: at, message });
  if (!isMap(value)) {
    fault(where, `an entry is a mapping — {tier: <rung>}, {preset: <name>}, {model: <model>} or {choose: ${BY_PLAN_TIER}, …}`);
    return {};
  }
  const picks = PICKS.filter(key => Object.hasOwn(value, key));
  if (picks.length > 1) fault(where, `an entry picks its model one way: it names ${picks.join(' and ')}`);
  const kept = {};
  for (const [key, item] of Object.entries(value)) {
    const at = `${where}.${key}`;
    if (!ENTRY_KEYS.includes(key)) {
      unknownKey(context, file, at, ENTRY_KEYS);
      continue;
    }
    if (key === 'tier' && !tierOk(item)) {
      fault(at, `${describe(item)} is not a tier: write one of ${[...LADDER, INHERIT].join(', ')}, or one per host, such as {claude: deep, copilot: standard}`);
    } else if (key === 'preset' && !context.presets.has(item)) {
      fault(at, `${describe(item)} is not a preset: ${context.presets.size ? `the presets are ${[...context.presets].join(', ')}` : 'no presets are defined'}`);
    } else if (key === 'model' && !isClaudeModel(item)) {
      fault(at, claudeRefusal(item));
    } else if (key === 'effort' && !isEffort(item)) {
      fault(at, effortRefusal(item));
    } else if (key === 'choose' && item !== BY_PLAN_TIER) {
      fault(at, `${describe(item)} is not a choice policy: the one policy is ${BY_PLAN_TIER}`);
    } else if (key === 'allowed' && (!Array.isArray(item) || item.length === 0 || item.some(each => !LADDER.includes(each)))) {
      fault(at, `allowed lists rungs of the ladder (${LADDER.join(', ')}); ${describe(item)} is outside it`);
    } else if (key === 'unassessed' && !LADDER.includes(item)) {
      fault(at, `${describe(item)} is not a tier: expected one of ${LADDER.join(', ')}`);
    } else if (key === 'ceiling' && !ceilingOk(item)) {
      fault(at, `${describe(item)} is not a ceiling: write a tier (${LADDER.join(', ')}) or one per host, such as {claude: deep, copilot: standard}`);
    } else if (key === 'budget' && !budgetOk(item)) {
      fault(at, `budget maps a rung of the ladder to a whole number of groups, such as {deep: 3}; ${describe(item)} is not one`);
    } else {
      kept[key] = item;
    }
  }
  return kept;
}

/** An entry's tier: a rung or `inherit`, or one of them per host for any of `HOSTS`. */
function tierOk(value) {
  const rung = each => each === INHERIT || LADDER.includes(each);
  if (rung(value)) return true;
  const entries = isMap(value) ? Object.entries(value) : [];
  return entries.length > 0 && entries.every(([host, each]) => HOSTS.includes(host) && rung(each));
}

/** A ceiling: a rung, or a rung per host for any of `HOSTS`. */
function ceilingOk(value) {
  if (LADDER.includes(value)) return true;
  const entries = isMap(value) ? Object.entries(value) : [];
  return entries.length > 0 && entries.every(([host, rung]) => HOSTS.includes(host) && LADDER.includes(rung));
}

function budgetOk(value) {
  return isMap(value) && Object.entries(value).every(([rung, count]) => LADDER.includes(rung) && Number.isInteger(count) && count >= 0);
}

function unknownKey(context, file, where, accepted) {
  context.warnings.push(`subagents-unknown-key:${shownFile(file, context)}:${where} — not a key at this level, so it is ignored; the accepted keys are ${accepted.join(', ')}`);
}

/** One error as the warning both the freeze and `validate` return. */
function refusal(error, context) {
  const where = error.path === '' ? '' : `:${error.path}`;
  const outcome = error.file === HANDED_IN_ENV
    ? "the handed-in ladder is refused whole and the project's settings apply"
    : 'the whole subagents block is refused and the shipped defaults apply';
  return `subagents-error:${shownFile(error.file, context)}${where} — ${error.message}; ${outcome}`;
}

/** A file as a finding names it: relative to the project root when it lies inside it; the variable by its name. */
function shownFile(file, context) {
  if (file === HANDED_IN_ENV) return file;
  const relative = path.relative(context.project, path.resolve(file));
  const inside = relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
  return (inside ? relative : String(file)).split(path.sep).join('/');
}

// ---------------------------------------------------------------------------
// the two entry points that read files: validate and the freeze
// ---------------------------------------------------------------------------

/**
 * Every finding about the blocks a run of these overlays could read, for
 * `validate`: the project's `config.yml`, each overlay, and every profile the
 * overlays declare, each profile judged with the layers beneath it. All of them
 * are warnings — a refused block falls back to the shipped defaults, so none
 * stops a run. The ladder handed to the session is judged with them.
 */
export function subagentsWarnings({ project, overlays = [], env = process.env }) {
  const context = { project };
  const config = readConfigBlock(project);
  const base = [];
  if (config.block !== null) base.push({ file: config.file, prefix: 'subagents', block: config.block, kind: 'project' });
  const profiles = [];
  for (const overlay of overlays) {
    const { own, profiles: declared } = overlayLayers(overlay);
    base.push(...own);
    profiles.push(...declared);
  }
  const found = new Set(config.errors.map(error => refusal(error, context)));
  for (const layers of [base, ...profiles.map(profile => [...base, profile])]) {
    if (!layers.length) continue;
    const judged = judge(layers, { project });
    for (const error of judged.errors) found.add(refusal(error, context));
    for (const warning of judged.warnings) found.add(warning);
  }
  for (const warning of handedIn({ project, env }).warnings) found.add(warning);
  return [...found];
}

/**
 * The ladder the session was handed, judged: `{record, warnings}`. `record`
 * is null when none was handed in, `{source, fingerprint, applied: true}` with
 * the `tiers` and `agents` the judgement kept when it applies, and the same
 * three keys with `applied: false` when it is refused — `fingerprint` left out
 * where no bytes were read.
 */
export function handedIn({ project, env = process.env }) {
  const read = readHandedIn({ project, env });
  if (read === null) return { record: null, warnings: [] };
  const context = { project };
  const base = { source: read.source, ...(read.fingerprint === null ? {} : { fingerprint: read.fingerprint }) };
  const refused = (errors, warnings = []) => ({
    record: { ...base, applied: false },
    warnings: [...errors.map(error => refusal({ file: HANDED_IN_ENV, ...error }, context)), ...warnings],
  });
  if (read.fault !== null) return refused([{ path: '', message: read.fault }]);
  let block;
  try {
    block = JSON.parse(read.text);
  } catch (err) {
    return refused([{ path: '', message: `it is not JSON (${err.message})` }]);
  }
  const judged = judge([{ file: HANDED_IN_ENV, prefix: '', block, kind: HANDED_IN }], { project });
  if (judged.errors.length) return refused(judged.errors, judged.warnings);
  return { record: { ...base, applied: true, ...judged.clean[0] }, warnings: judged.warnings };
}

/**
 * The block a freeze records, and the warnings it owes: `{block, warnings}`,
 * `block` null when no layer carries one or when the whole was refused.
 * `overlays` are the overlays the run froze, as the reader returns them, and
 * `profile` the selected profile's name. The ladder the session was handed is
 * recorded under `handed_in`, applied or refused, beside whatever the files
 * gave — so with one handed in there is always a block.
 */
export function frozenSubagents({ project, overlays = [], profile = null, env = process.env }) {
  const files = frozenFiles({ project, overlays, profile });
  const handed = handedIn({ project, env });
  if (handed.record === null) return files;
  return { block: { ...(files.block ?? {}), handed_in: handed.record }, warnings: [...files.warnings, ...handed.warnings] };
}

/** The part of the frozen block the project's files give: its config, the overlays and the profile. */
function frozenFiles({ project, overlays, profile }) {
  const context = { project };
  const config = readConfigBlock(project);
  const layers = [];
  if (config.block !== null) layers.push({ file: config.file, prefix: 'subagents', block: config.block, kind: 'project' });
  for (const overlay of overlays) layers.push(...overlayLayers(overlay).own);
  if (profile !== null) {
    for (const overlay of overlays) layers.push(...overlayLayers(overlay).profiles.filter(each => each.name === profile));
  }
  if (config.errors.length) return { block: null, warnings: config.errors.map(error => refusal(error, context)) };
  if (!layers.length) return { block: null, warnings: [] };
  const judged = judge(layers, { project });
  if (judged.errors.length) {
    return { block: null, warnings: [...judged.errors.map(error => refusal(error, context)), ...judged.warnings] };
  }
  const of = kind => judged.clean.filter((_, index) => layers[index].kind === kind);
  const block = { ...(of('project')[0] ?? {}) };
  const overlay = of('overlay').reduce(foldLayer, null);
  const selected = of('profile').reduce(foldLayer, null);
  if (overlay !== null) block.overlay = overlay;
  if (selected !== null) block.profile = selected;
  return { block, warnings: judged.warnings };
}

/** One layer laid over another: a later entry, preset or default replaces an earlier one whole. */
function foldLayer(under, over) {
  if (under === null) return over;
  const out = { ...under };
  if (over.presets) out.presets = { ...under.presets, ...over.presets };
  if (over.default) out.default = over.default;
  if (over.agents) out.agents = { ...under.agents, ...over.agents };
  if (over.workflows) {
    out.workflows = { ...under.workflows };
    for (const [name, body] of Object.entries(over.workflows)) {
      const was = out.workflows[name] ?? {};
      const nodes = { ...was.nodes };
      for (const [id, node] of Object.entries(body.nodes ?? {})) nodes[id] = { agents: { ...nodes[id]?.agents, ...node.agents } };
      out.workflows[name] = {
        ...(was.agents || body.agents ? { agents: { ...was.agents, ...body.agents } } : {}),
        ...(Object.keys(nodes).length ? { nodes } : {}),
      };
    }
  }
  return out;
}

/** The project part of a frozen block: the copy `config.yml` is compared with. */
export function projectPart(block) {
  if (!isMap(block)) return null;
  const { overlay: _overlay, profile: _profile, handed_in: _handed, ...own } = block;
  return Object.keys(own).length ? own : null;
}

/**
 * The project's `config.yml` block as a freeze would record it now, or null:
 * a refused block reads as none, as it would freeze.
 */
export function currentProjectBlock(project) {
  const config = readConfigBlock(project);
  if (config.block === null || config.errors.length) return null;
  const judged = judge([{ file: config.file, prefix: 'subagents', block: config.block, kind: 'project' }], { project });
  if (judged.errors.length) return null;
  return Object.keys(judged.clean[0]).length ? judged.clean[0] : null;
}

/** Whether two blocks say the same, whatever the key order and the reader that built them. */
export function sameBlock(a, b) {
  return stable(a) === stable(b);
}

function stable(value) {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (isMap(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
  return JSON.stringify(String(value));
}

// ---------------------------------------------------------------------------
// resolving
// ---------------------------------------------------------------------------

/**
 * The model and effort for one agent: `{model, effort, source, budget,
 * tierIgnored}`, where `model` and `effort` are a value or `OMIT`, `source`
 * names the level that answered, `budget` is `{tier, limit, used}` when the
 * answer is a rung the agent's policy budgets, else null, and `tierIgnored`
 * says a plan tier was passed for an agent whose entry is no
 * `choose: by-plan-tier`, so it was not read.
 *
 * `block` is the recorded block (null for the shipped defaults alone),
 * `workflow` and `node` the scope (null outside a run), `tier` the plan tier a
 * caller passed (null for none), `host` one of `HOSTS`, and `used` the count of
 * groups already run per rung, or null when there is no run to count in.
 */
export function resolveAgent(agent, options) {
  const answer = resolveOwn(agent, options);
  if (options.host === 'copilot' && answer.model === OMIT && builtInOf(bareAgent(agent)) !== null) return { ...answer, model: SESSION };
  // The Antigravity CLI's agent call takes no effort.
  if (options.host === 'agy') return { ...answer, effort: OMIT };
  return answer;
}

/**
 * A model as a dispatch line prints it: `session` with the few words that
 * say what the call carries instead, any other value as it is.
 */
export function modelShown(model) {
  return model === SESSION ? `${SESSION} (your own model id)` : model;
}

function resolveOwn(agent, { block = null, workflow = null, node = null, tier = null, host, used = null }) {
  const name = bareAgent(agent);
  const frozen = isMap(block) ? block : {};
  // A handed-in ladder the freeze refused is a record only: it answers nothing.
  const handed = isMap(frozen.handed_in) && frozen.handed_in.applied === true ? frozen.handed_in : null;
  const layers = [
    [HANDED_IN, handed],
    ['profile', frozen.profile],
    ['overlay', frozen.overlay],
    ['project', projectPart(frozen)],
    ['shipped', SHIPPED],
  ].filter(([, layer]) => isMap(layer));

  // Every entry naming the agent outranks every default: a default covers only
  // the agents no layer names.
  const hits = [];
  const defaults = [];
  for (const [label, layer] of layers) {
    const scoped = isMap(layer.workflows) && workflow !== null ? layer.workflows[workflow] : null;
    const scopes = [];
    if (isMap(scoped) && node !== null && isMap(scoped.nodes) && isMap(scoped.nodes[node])) {
      scopes.push([scoped.nodes[node].agents, `workflows.${workflow}.nodes.${node}.agents`]);
    }
    if (isMap(scoped)) scopes.push([scoped.agents, `workflows.${workflow}.agents`]);
    scopes.push([layer.agents, 'agents']);
    for (const [agents, prefix] of scopes) {
      const found = findAgent(agents, name);
      if (found) hits.push({ entry: found.entry, source: `${label} ${prefix}.${found.key}` });
    }
    if (isMap(layer.default)) defaults.push({ entry: layer.default, source: `${label} default` });
  }
  hits.push(...defaults);

  // A pinned model is Claude Code's; on every other host the next level answers. So does
  // it for a tier given per host that does not name this one.
  const usable = hits.filter(hit => !(host !== 'claude' && isPin(hit.entry)) && tierOf(hit.entry, host) !== null);
  const hit = usable[0] ?? null;
  const ladder = ladderOf(frozen, handed);
  const planned = hit !== null && hit.entry.choose === BY_PLAN_TIER;

  // A plan tier is read only by an agent the plan chooses for: any other
  // resolves as if none were passed, so a planner's tier never escalates an
  // agent that has no allowed set, ceiling or budget.
  if (tier !== null && planned) {
    const rung = clamp(tier, hit.entry, host);
    const source = `plan tier ${tier}${rung === tier ? '' : `, clamped to ${rung}`} within ${hit.source}`;
    return { ...fromRung(ladder, rung, host, hit.entry.effort), source, budget: budgetOf(hit, rung, used), tierIgnored: false };
  }
  return { ...unplanned(hit, { frozen, ladder, host, used }), tierIgnored: tier !== null };
}

/** The answer for an agent no plan tier applies to: its first usable hit, or the host. */
function unplanned(hit, { frozen, ladder, host, used }) {
  if (hit === null) return { model: OMIT, effort: OMIT, source: 'host', budget: null };
  const { entry } = hit;
  if (entry.choose === BY_PLAN_TIER) {
    const rung = clamp(entry.unassessed ?? UNASSESSED, entry, host);
    return { ...fromRung(ladder, rung, host, entry.effort), source: `${hit.source}, unassessed: ${rung}`, budget: budgetOf(hit, rung, used) };
  }
  if (typeof entry.preset === 'string') {
    const preset = presetOf(frozen, entry.preset) ?? {};
    return {
      model: modelOf(preset[host]),
      effort: valueOf(entry.effort ?? preset.effort),
      source: `${hit.source}, preset ${entry.preset}`,
      budget: null,
    };
  }
  const rung = tierOf(entry, host);
  if (typeof rung === 'string') {
    if (rung === INHERIT) return { model: OMIT, effort: valueOf(entry.effort), source: hit.source, budget: null };
    return { ...fromRung(ladder, rung, host, entry.effort), source: `${hit.source}, tier ${rung}`, budget: null };
  }
  return { model: modelOf(entry.model), effort: valueOf(entry.effort), source: hit.source, budget: null };
}

/** An agent name as a lookup reads it: without a plugin prefix. */
export function bareAgent(agent) {
  const text = String(agent).trim();
  const at = text.lastIndexOf(':');
  return at < 0 ? text : text.slice(at + 1);
}

/** The built-in agent type a name spells, whatever its case, or null. */
function builtInOf(name) {
  const lower = String(name).toLowerCase();
  return BUILT_IN_AGENTS.find(each => each.toLowerCase() === lower) ?? null;
}

/** An agent's entry in a map: by its exact name, or for a built-in by any spelling of it. */
function findAgent(agents, name) {
  if (!isMap(agents)) return null;
  if (Object.hasOwn(agents, name) && isMap(agents[name])) return { key: name, entry: agents[name] };
  const builtIn = builtInOf(name);
  if (builtIn === null) return null;
  const key = Object.keys(agents).find(each => builtInOf(each) === builtIn && isMap(agents[each]));
  return key === undefined ? null : { key, entry: agents[key] };
}

/**
 * An entry's tier for a host: its rung, the host's rung when it is given per
 * host, undefined when the entry names no tier, and null when its per-host
 * tier does not name this host.
 */
function tierOf(entry, host) {
  if (!isMap(entry.tier)) return entry.tier;
  return typeof entry.tier[host] === 'string' ? entry.tier[host] : null;
}

function isPin(entry) {
  return typeof entry.model === 'string' && entry.model !== INHERIT;
}

/**
 * The ladder in effect: the shipped cells with the project's laid over them,
 * cell by cell — and, for a rung the handed-in ladder names, with its cells
 * laid over the shipped ones instead, the project's remap of that rung unread.
 */
function ladderOf(frozen, handed) {
  const own = isMap(frozen.tiers) ? frozen.tiers : {};
  const given = handed !== null && isMap(handed.tiers) ? handed.tiers : {};
  const over = rung => (isMap(given[rung]) ? given[rung] : isMap(own[rung]) ? own[rung] : {});
  return Object.fromEntries(LADDER.map(rung => [rung, { ...SHIPPED.tiers[rung], ...over(rung) }]));
}

function fromRung(ladder, rung, host, effort) {
  const cell = ladder[rung] ?? {};
  return { model: modelOf(cell[host]), effort: valueOf(effort ?? cell.effort) };
}

/** A preset by name, from the highest layer that defines it. */
function presetOf(frozen, name) {
  for (const layer of [frozen.profile, frozen.overlay, frozen]) {
    if (isMap(layer) && isMap(layer.presets) && isMap(layer.presets[name])) return layer.presets[name];
  }
  return null;
}

/**
 * The rung a plan tier comes to under a policy: the cheapest allowed rung at
 * or above it, never above the ceiling; when none is, the highest allowed
 * rung under the ceiling. A ceiling given per host is read for the host, and
 * a host it does not name has the top rung for its ceiling.
 */
function clamp(tier, policy, host) {
  const rank = rung => LADDER.indexOf(rung);
  const named = isMap(policy.ceiling) ? policy.ceiling[host] : policy.ceiling;
  const ceiling = LADDER.includes(named) ? named : LADDER.at(-1);
  const allowed = (Array.isArray(policy.allowed) ? policy.allowed : LADDER)
    .filter(rung => LADDER.includes(rung) && rank(rung) <= rank(ceiling))
    .sort((a, b) => rank(a) - rank(b));
  if (!allowed.length) return rank(tier) <= rank(ceiling) ? tier : ceiling;
  return allowed.find(rung => rank(rung) >= rank(tier)) ?? allowed.at(-1);
}

function budgetOf(policy, rung, used) {
  const limit = policy && isMap(policy.entry.budget) ? policy.entry.budget[rung] : undefined;
  if (!Number.isInteger(limit) || used === null) return null;
  return { tier: rung, limit, used: used[rung] ?? 0 };
}

function modelOf(value) {
  return typeof value === 'string' && value !== '' && value !== INHERIT ? value : OMIT;
}

function valueOf(value) {
  return typeof value === 'string' && value !== '' && value !== INHERIT ? value : OMIT;
}

/**
 * How many task groups already ran on each rung in a run, read from its work
 * log: one `**Model**: <model> (tier <rung>, …)` line per group, the record the
 * executor writes in each group's entry. `{light, standard, deep}`, each zero
 * when the log is absent.
 */
export function rungsUsed(runDir) {
  const used = Object.fromEntries(LADDER.map(rung => [rung, 0]));
  let text = '';
  try {
    text = fs.readFileSync(path.join(runDir, 'implementation', 'work-log.md'), 'utf8');
  } catch {
    return used;
  }
  for (const match of text.matchAll(/^[ \t]*(?:[-*][ \t]+)?\*\*Model\*\*:[^\n(]*\(tier (light|standard|deep)\b/gm)) used[match[1]] += 1;
  return used;
}

/** The host the engine ships for, as the build recorded it in `lib/host.mjs`. */
export function shippedHost() {
  return SHIPPED_HOST;
}

/**
 * The name the engine's own plugin is registered under — the prefix an agent
 * it ships is dispatched by, before a colon and the agent's name.
 */
export function shippedPluginName() {
  const name = pluginManifest(pluginRoot())?.name;
  return typeof name === 'string' && name !== '' ? name : 'maister';
}

// ---------------------------------------------------------------------------
// small predicates
// ---------------------------------------------------------------------------

/** A model a Claude Code call takes: one of its aliases, or `inherit`. */
function isClaudeModel(value) {
  return value === INHERIT || CLAUDE_ALIASES.includes(value);
}

/** An effort the block takes: one of `EFFORTS`, or `inherit` to send none. */
function isEffort(value) {
  return value === INHERIT || EFFORTS.includes(value);
}

function effortRefusal(value) {
  return `${describe(value)} is not an effort: expected one of ${EFFORTS.join(', ')} or ${INHERIT}`;
}

function claudeRefusal(value) {
  return `${describe(value)} is not a model a Claude Code call takes: write one of ${CLAUDE_ALIASES.join(', ')} or ${INHERIT}, since a full model id is refused before the agent launches`;
}

function isModel(value) {
  return typeof value === 'string' && MODEL.test(value);
}

/** A model an opencode call takes: `provider/model`, an optional `#variant`, or `inherit`. */
function isOpencodeModel(value) {
  return value === INHERIT || (typeof value === 'string' && OPENCODE_MODEL.test(value));
}

/** Why a value is no opencode cell, with the form one takes. */
function opencodeRefusal(value) {
  const form = 'an opencode cell names a model as provider/model, with an optional #variant, such as openai/gpt-6.2-sol#high, or inherit';
  if (CLAUDE_ALIASES.includes(value)) return `"${value}" is a Claude Code alias, which opencode does not take: ${form}`;
  if (isModel(value) && !value.includes('/')) return `"${value}" names no provider: ${form}`;
  return `${describe(value)} is not a model name: ${form}`;
}

/** A model an oh-my-pi call takes: `provider/model-id`, an optional `@upstream` or `:level`, or `inherit`. */
function isOmpModel(value) {
  return value === INHERIT || (typeof value === 'string' && OMP_MODEL.test(value));
}

/** Why a value is no omp cell, with the form one takes. */
function ompRefusal(value) {
  const form = 'an omp cell names a model as provider/model-id, with an optional @upstream or :level suffix, such as zai/glm-4.5-flash:high, openrouter/anthropic/claude-sonnet-4.5 or litellm/opus, or inherit';
  if (CLAUDE_ALIASES.includes(value)) return `"${value}" is a Claude Code alias, which oh-my-pi does not take: ${form}`;
  if (isModel(value) && !value.includes('/')) return `"${value}" names no provider: ${form}`;
  return `${describe(value)} is not a model name: ${form}`;
}

function isMap(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describe(value) {
  if (value === null || value === undefined) return 'nothing';
  return Array.isArray(value) ? `[${value.join(', ')}]` : JSON.stringify(value);
}
