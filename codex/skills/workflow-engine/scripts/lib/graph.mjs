/**
 * The workflow validator, the overlay resolver and the graph hash.
 *
 * Zero dependencies, `node:` builtins only, Node >= 20. The reader next door
 * answers what the document said; this module answers what the document is
 * allowed to say, what it means once every overlay has been folded in, and what
 * identity the resulting graph has.
 *
 * Three decisions shape everything below.
 *
 * **Warn where a static check cannot decide, error where it can.** Only one of
 * the four target schemes is decidable here. A `direct:` node is executed by
 * this engine out of the prose companion beside its own definition, so a
 * missing companion is a fact of the file in hand and an error. The other three
 * name something an environment this validator cannot see may provide: a
 * `workflow:` target may come from a workspace eject, and a `skill:` or
 * `agent:` target from a plugin installed later or a project this definition
 * is not being validated in, so all three warn when the name is found nowhere
 * — for a skill or an agent, nowhere in the project, the operator's own
 * directories, this plugin or any installed plugin (`RESOLUTION_ORDER`). The trade-off the relaxation buys
 * is that a typo in a skill or agent name is no longer caught by `validate`; it
 * surfaces at run time instead, when the node it names is reached. Decidable
 * checks on those names stay errors regardless of whether the target exists:
 * an unknown or empty scheme, and a name off the target charset. A declared
 * value output typed `bool`, `id` or `enum` is provably safe to carry through a
 * one-line flow map; one typed `string` is not provably unsafe either, so it is
 * a warning. Loosening a decidable check to keep the undecidable half quiet is
 * the silent-failure class this module exists to prevent, and the two halves
 * are kept apart deliberately.
 *
 * **Validation runs on the resolved graph, not on the file.** Overlays are
 * folded in first, so a check reads the nodes that will actually execute rather
 * than the ones that happen to be typed in the base. The frozen order is base,
 * then `disable`, then `tune`, then `add`, then the selected profile.
 *
 * **The hash covers the node set and what the definition exposes, and nothing
 * else.** The envelope is `{nodes, outputs}` for every definition, with no
 * branch in it, so an absent `outputs:` block and an empty one are one value.
 * Provenance — where the
 * definition came from, which overlays were applied, which profile was chosen,
 * what the document calls itself — is deliberately outside it, because the same
 * graph reached by an overlay and by a hand-written eject must carry one
 * identity. If provenance entered the hash the two routes could never agree,
 * and comparing them would be meaningless.
 *
 * One reader of the prose companion lives here too: `proseSection` slices a
 * node's section out of the guide beside a definition. The caller passes the
 * section name — the node id — and the slicer finds the heading that is
 * exactly that name, skipping fenced blocks, so a heading quoted in an example
 * neither starts nor ends a section. The `direct:` check above is that slicer
 * returning something. It walks the guide by `guideRows`, the one line walk
 * every reader of a guide shares, the template lint included.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { KNOWN_VERSION, isNewerVersion, nodeOf, readDefinition } from './definition.mjs';
import { DOCUMENT_KINDS, isArtifactKey, isMarkdown } from './companions.mjs';
import { GATE_KINDS, HEADER_MAX, ICON_HINTS, OPENING_HEADLINE_MAX, OPENING_REASON_MAX, OUTCOME_MAX, PART_REFERENCE, isHeader, isOpening, isOutcome, isPartAsk, isRevisedAsk, isResultRef, isSubjectRef, isTitle, resultRefParts } from './display.mjs';
import { HOSTS } from './interface-shapes.mjs';
import { SHARED_BLOCKS, contextKeyOf, knownContextKey } from './context-shapes.mjs';
import { ENGINE_DECIDER, checkStageBlock, checkStageGraph, foldStages, stageLayers } from './stages.mjs';
import { STEP_ROLES, impliedRole, roleOf } from './step-role.mjs';
import { hostsText } from '../../../../lib/host.mjs';
import { SHIPPED_HOST } from '../../../../lib/host.mjs';

/**
 * The picker option that asks for the whole brief, beside a gate's own options.
 * It is never an answer: choosing it records nothing and the question is asked
 * again. So no gate may name an option so, and the state writer refuses it as
 * a recorded answer.
 */
export const MORE_DETAILS_ID = 'more-details';

// ---------------------------------------------------------------------------
// the closed vocabularies
// ---------------------------------------------------------------------------

/** Node ids reach file names and markers, so the character set is closed. */
const NODE_ID = /^[a-z][a-z0-9-]{1,40}$/;

/** Gate option ids are recorded verbatim in state, under the same rule. */
const OPTION_ID = /^[a-z][a-z0-9-]*$/;

/**
 * One operand of a guard: a reference, optionally negated. A guard is one or
 * more terms joined by `||` — true when any is — and a term is one or more
 * operands joined by `&&` — true when every one is. `&&` binds tighter than
 * `||`; there are no parentheses and no comparison.
 */
const WHEN_REF = /^!?\$\{(?:(inputs|[a-z][a-z0-9-]*)\.(values\.)?[a-z_]+|stages\.[a-z][a-z0-9_]*\.on)\}$/;

/** The guard reference to an engine-decided stage, `${stages.<name>.on}`, with its name captured. */
const STAGE_REF = /^!?\$\{stages\.(?!values\.)([a-z][a-z0-9_]*)\.on\}$/;

/** The operators a guard joins its references with, in the order they bind: loosest first. */
export const GUARD_OPERATORS = ['||', '&&'];

/**
 * A guard's terms, in the order written: the pieces between its `||`s, each
 * split again at its `&&`s into its operands, trimmed. A stray `&`, `|` or a
 * dangling operator is left inside an operand, where `WHEN_REF` refuses it.
 */
export function guardTerms(when) {
  return when.split('||').map(term => term.split('&&').map(operand => operand.trim()));
}

/** A guard's operands, in the order written, whatever term each sits in. */
export function guardOperands(when) {
  return guardTerms(when).flat();
}

/** Every `${…}` occurrence inside a `with` value, wherever it is nested. */
const INTERPOLATION = /\$\{([^}]*)\}/g;

/**
 * A workflow, a skill, an agent or a prose section, named. The set is closed
 * because every one of these names reaches a file path, and a name carrying `/`
 * or `..` would drive a filesystem lookup outside the plugin root on nothing
 * but the word of an operator-supplied definition.
 *
 * Exported so that a caller refusing a malformed name — the seed builder, which
 * reads envelopes this module never sees — quotes the same pattern rather than
 * a copy of it.
 */
export const TARGET_NAME = /^[a-z][a-z0-9-]*$/;

/**
 * A skill or agent target, optionally namespaced to the plugin that ships it:
 * `review` or `acme-tools:review`. Exactly one colon may appear in the name
 * part, and both halves are held to `TARGET_NAME`, so the widening admits a
 * plugin name and nothing else — no path, no second namespace, no scheme
 * smuggled into the name. The four schemes themselves stay closed.
 */
export const TARGET_REF = /^(?:[a-z][a-z0-9-]*:)?[a-z][a-z0-9-]*$/;

/** The hosts a definition may name: in a per-host `delegates` set here, in a tier or a ceiling in `subagents.mjs`. */
export { HOSTS };

/**
 * The agent types each host provides itself, spelt as the Task tool takes
 * them. `subagents.mjs` matches them without regard to case; a `delegates`
 * set names one exactly as written here.
 */
export const BUILT_IN_AGENTS = ['Explore', 'general-purpose', 'Plan'];

/**
 * The file base names Claude Code refuses from a subagent. Its Write tool
 * checks a call a subagent makes (one carrying an agent id) and refuses it when
 * the base name of the file matches this pattern, telling the agent to return
 * its findings as text instead; no setting turns the check off. Edit, a shell
 * write and the main session are not checked, and only the base name counts:
 * `analysis/gap-analysis.md` is written, `outputs/report.md` and
 * `summary-notes.md` are refused. Declared artifacts a subagent writes are
 * named for their subject so none of them matches (`warnSubagentNames`).
 */
export const SUBAGENT_REFUSED_NAME = /^(REPORT|SUMMARY|FINDINGS|ANALYSIS).*\.md$/i;

/**
 * Where a `skill:` or `agent:` target is looked for, in the order it is
 * searched; the first hit wins. Exported so a document describing the order
 * can be checked against the order the code actually applies.
 *
 *   project    the consumer project's own `.claude/`, `.github/` and `.agents/` trees
 *   user       the operator's own skills and agents, under each host's home
 *   plugin     this plugin's root
 *   installed  every other plugin installed on the machine
 *
 * A namespaced target searches only the plugin it names — this one when the
 * namespace is this plugin's own name, otherwise the installed plugin of that
 * name — and never the project.
 */
export const RESOLUTION_ORDER = ['project', 'user', 'plugin', 'installed'];

/**
 * The prefix a built-in workflow is named with. Both `builtin:<name>` and a bare
 * `<name>` denote the same workflow: the prefix says where the name is expected
 * to resolve, not what the file is called. It is stripped before any lookup —
 * a `builtin:research.yml` on disk would additionally be an illegal filename on
 * Windows.
 */
const BUILTIN_PREFIX = 'builtin:';

/**
 * What an overlay's `extends` may name: a built-in, a bare workflow name, or a
 * relative path to a definition file. The path alternative carries a YAML suffix
 * so a typo, a wrong casing or a stray directory is refused here rather than
 * silently accepted and then applied to whatever base the caller happened to
 * supply.
 */
const BASE_REF = /^(?:builtin:)?[a-z][a-z0-9-]*$|^[^/].*\.ya?ml$/;

/** The four target schemes. The list is closed; anything else is an error. */
const SCHEMES = ['skill', 'agent', 'direct', 'workflow'];

/** The only two node fields an overlay may tune. `uses` is immutable by design. */
const TUNABLE = ['with', 'provider'];

/**
 * The closed key sets of a version 1 document, one per level. A key outside
 * its level's set is an error, never carried: every one of them is decidable
 * from the file in hand, and the silent alternative is the failure this module
 * exists to prevent — a misspelt `when` that drops a guard, a `need` that turns
 * a node into a root, a `retries` that looks like a feature and does nothing.
 * A document that declares a newer format is never judged against these; it
 * degrades before any of them is read. The reserved keys are the one
 * exemption (`isReservedKey`): they parse and warn by design.
 *
 * The node set is `NODE_KEYS` below, without `id` — the id is the node's map
 * key, so an `id:` written inside a node is refused like any other key outside
 * the set.
 */
const DEFINITION_KEYS = ['name', 'version', 'description', 'inputs', 'outputs', 'display', 'nodes', 'html_companions', 'document_kinds', 'brief', 'chain_only', 'changes_code', 'auto_continue', 'driven_auto_continue', 'always_ask', 'stages'];
const OVERLAY_KEYS = ['extends', 'version', 'disable', 'tune', 'add', 'profiles', 'display', 'html_companions', 'document_kinds', 'brief', 'subagents', 'changes_code', 'stages'];
const PROFILE_KEYS = ['disable', 'tune', 'add', 'display', 'html_companions', 'document_kinds', 'brief', 'subagents', 'changes_code'];
export const DISPLAY_KEYS = ['icons', 'titles', 'option_labels', 'headers', 'asks', 'part_asks', 'revised_asks', 'gate_kinds', 'main_result', 'option_outcomes', 'opening_checkpoints', 'subjects'];

/**
 * The keys of one node's entry in the top-level `brief:` block: what the node's
 * brief prints beside its prose — the artifacts it may leave unwritten and
 * why, its recovery budget, and the `with:` values that recommend a continue
 * option of the gate it feeds, and the agents a `direct:` step dispatches
 * (`delegates`), and the context keys the step records (`context`), which its
 * closing patch shows. A question's default is not one of them: it lives once,
 * in the Without line of the step's section. Every one is data a
 * step reads; none is graph data, so the block stays outside the hash
 * (`buildGraph`). `summary_keys` is a retired key: accepted with any value so
 * an older definition validates, warned as retired (`brief-retired-key`), and
 * merged and printed nowhere. Exported for `brief.mjs`, which
 * merges the block by the same shape rules (`briefValueProblems`).
 */
export const BRIEF_KEYS = ['summary_keys', 'absent', 'budget', 'recommends', 'delegates', 'context'];

/** The highest recovery budget a brief may print. */
const BUDGET_MAX = 10;

/**
 * An authored gate option in its map form: its effect, for a revise option
 * only the node it sends the run back to, and for a continue option the gate
 * values it sets (`sets`). A continue may say it takes a mark (`marks`), and a
 * revise of a gate with such a continue which drawing round it starts (`turn`). A `grants` key is retired: the graph drops it
 * before anything reads the option, with one warning (`dropStaleGrants`).
 * The answer is the option id, recorded in state, and the effect is whether the
 * run goes on, ends, or goes back over the stretch the gate closes. A continue
 * option's `sets` is the one way a gate holds a value: the state writer records
 * the chosen option's map as the gate's values, so a later guard can read which
 * way the operator went on.
 */
const OPTION_KEYS = ['effect', 'reruns', 'sets', 'marks', 'turn'];

/**
 * What a marking continue marks: a `marks: direction` continue is answered with
 * the direction chosen and the version it was seen in, so only a person or a
 * driver answers it, and no list of gates a run continues by itself may name
 * its gate. A gate has at most one.
 */
export const MARK_VALUES = ['direction'];

/**
 * The drawing rounds a revise of a marking gate may start, each offered once:
 * more directions, one direction made clickable, and a comment on a screen.
 */
export const TURN_ROLES = ['more', 'clickable', 'comment'];

/** A gate value's key, the same class a guard reference ends in (`WHEN_REF`). */
const VALUE_KEY = /^[a-z_]+$/;

/**
 * What an option does. `continue` moves the run past the gate and `stop` ends
 * it. `revise` is the one bounded back-edge: it resets the stretch from the
 * option's `reruns` node to the gate and asks the gate again once that stretch
 * has re-run. The edge lives on the option, never in `needs`, so the graph
 * stays acyclic and every reader of the ready set is unchanged.
 */
const OPTION_EFFECTS = ['continue', 'stop', 'revise'];

/**
 * The key a node added by an overlay may carry and a definition's own node may
 * not: `before` names existing nodes the added one attaches in front of. Its
 * shape and meaning belong to the overlay resolution.
 */
const ADDED_NODE_KEYS = ['before'];

/**
 * Keys an earlier grammar accepted at one level and this one does not, each
 * with the sentence an author migrating a file needs. A did-you-mean would
 * point `optional` at `options`, which is the wrong fix.
 */
const RETIRED_NODE_KEYS = {
  optional: 'it was accepted without ever changing how a run behaves, and has left the grammar — remove it',
};
const RETIRED_OPTION_KEYS = {
  values: 'an option emits no values of its own; a continue option sets a gate value with sets: {<key>: true|false}, '
    + 'and a value a task node produces is declared in its outputs',
};

/** The declared input types. */
const INPUT_TYPES = ['string', 'bool', 'path'];

/**
 * What one input declaration may carry. Closed like every other key set of a
 * version 1 document: a misspelt `requried: true` used to pass, leaving an
 * input the author meant to require optional, and a caller asked for nothing.
 */
const INPUT_KEYS = ['type', 'required', 'default', 'tracker_key'];

/**
 * When a node may run, given how its needs ended. `success`, the default, needs
 * every need completed or skipped; `failure` runs only when a need failed or
 * stopped, and is skipped when every need ended well; `always` runs once every
 * need has ended, however.
 */
const ON_VALUES = ['success', 'failure', 'always'];

/** The declared value types a static check can prove flow-safe. */
const FLOW_SAFE_TYPES = ['bool', 'id'];

/**
 * The reserved keys. Matched by dotted-path suffix, which is why the shipped
 * graph may not name a node or a key after one of them: a node id that matched
 * would be warned about, correctly, as a reserved occurrence. The three value-qualified
 * entries are carried by their key half only — the warning names the key a later
 * version will claim, not the value that happened to be written under it.
 */
const RESERVED_PATHS = [
  'foreach',
  'loop',
  'assertions',
  'validation',
  'session.substrate',
  'mirror.scope',
  'backing',
  'routing.tiers',
];

/**
 * The canonical key order for a resolved node, and the recognised half of what
 * the hash covers — the unrecognised half follows it, sorted. Absent keys are
 * omitted rather than emitted null, so adding an optional field to a definition
 * that does not use it cannot move the hash.
 *
 * `ask` and `options` are in here because they are what makes a gate a gate: the
 * question an operator answers, and the option id that is recorded in state and
 * decides continue-from-stop. A hash blind to them would call two graphs the
 * same while they asked different questions and stopped on different answers.
 */
const NODE_KEYS = [
  'id', 'uses', 'needs', 'when', 'with', 'outputs', 'type', 'ask', 'options', 'on', 'dir', 'provider', 'role',
];

/** The warning vocabulary, so no call site spells a prefix by hand. */
const WARN = {
  reservedKey: (suffix) => `reserved-key:${suffix}`,
  unresolved: (node, target) => `unresolved-reference:${node}:${target}`,
  valueType: (path) => `undecidable-value-type:${path}`,
  subrunInput: (node, name) => `unresolved-subrun-input:${node}:${name}`,
  subrunOutput: (node, name) => `unresolved-subrun-output:${node}:${name}`,
  exposedDisabled: (path, node) => `exposed-output-disabled:${path}:${node}`,
  iconUnknownNode: (path, node) => `icon-hint-unknown-node:${path}:${node}`,
  titleUnknownNode: (path, node) => `title-unknown-node:${path}:${node}`,
  labelUnknownNode: (path, node) => `option-label-unknown-node:${path}:${node}`,
  labelUnknownOption: (path, node) => `option-label-unknown-option:${path}:${node}`,
  outcomeUnknownNode: (path, node) => `option-outcome-unknown-node:${path}:${node}`,
  outcomeUnknownOption: (path, node) => `option-outcome-unknown-option:${path}:${node}`,
  openingClosesSteps: (path, node) => `opening-checkpoint-closes-steps:${path}:${node}`,
  subjectUnknownNode: (path, node) => `subject-unknown-node:${path}:${node}`,
  subjectUnknownArtifact: (path, node) => `subject-unknown-artifact:${path}:${node}`,
  headerUnknownNode: (path, node) => `header-unknown-node:${path}:${node}`,
  askUnknownNode: (path, node) => `ask-unknown-node:${path}:${node}`,
  partAskUnknownNode: (path, node) => `part-ask-unknown-node:${path}:${node}`,
  revisedAskUnknownNode: (path, node) => `revised-ask-unknown-node:${path}:${node}`,
  revisedAskNoRevise: (path, node) => `revised-ask-no-revise:${path}:${node}`,
  resultUnknownNode: (path, node) => `main-result-unknown-node:${path}:${node}`,
  resultUnknownArtifact: (path, node) => `main-result-unknown-artifact:${path}:${node}`,
  companionUnknownNode: (path, node) => `html-companion-unknown-node:${path}:${node}`,
  companionUnknownArtifact: (path, node) => `html-companion-unknown-artifact:${path}:${node}`,
  companionNotMarkdown: (path, node) => `html-companion-not-markdown:${path}:${node}`,
  documentKindUnknownNode: (path, node) => `document-kind-unknown-node:${path}:${node}`,
  documentKindUnknownArtifact: (path, node) => `document-kind-unknown-artifact:${path}:${node}`,
  documentKindNotMarkdown: (path, node) => `document-kind-not-markdown:${path}:${node}`,
  briefUnknownNode: (path, node) => `brief-unknown-node:${path}:${node}`,
  briefUnknownArtifact: (path, node) => `brief-unknown-artifact:${path}:${node}`,
  briefUnknownInput: (path, node) => `brief-unknown-input:${path}:${node}`,
  briefUnknownOption: (path, node) => `brief-unknown-option:${path}:${node}`,
  briefRetiredKey: (path, node) => `brief-retired-key:${path}:${node}`,
  briefUnknownContextKey: (path, node) => `brief-unknown-context-key:${path}:${node}`,
  briefDelegatesNotDirect: (path, node) => `brief-delegates-not-direct:${path}:${node}`,
  overlayIgnored: (name, from) => `overlay-ignored:${name}:${from}`,
  orphanSection: (companion, name) => `orphan-prose-section:${companion}:${name}`,
  undescribed: (name) => `workflow-undescribed:${name} — the work command offers a project workflow by what it is for, `
    + 'and this one does not say: add a one-paragraph description: to the definition, '
    + 'or a paragraph under the title of its prose companion',
  addedLeaf: (path, node, position, count, after) => `added-node-no-dependents:${path}:${node} — nothing needs it, `
    + `so it runs at position ${position} of ${count} in the frozen order${after ? `, after ${after}` : ''}; `
    + 'list the nodes that should wait for it under before:',
  ownLeaf: (path, node, position, count, after) => `node-no-dependents:${path}:${node} — nothing needs it and the run `
    + `does not end on it, so it runs at position ${position} of ${count} in the frozen order${after ? `, after ${after}` : ''}; `
    + 'add it to the needs of the node that should wait for it',
  subagentName: (path, node, file, suggestion) => `subagent-artifact-name:${path}:${node} — ${file} is written by `
    + 'a subagent, and Claude Code refuses a subagent\'s Write of a file whose name starts with report, summary, '
    + `findings or analysis and ends in .md; name it for its subject, such as ${suggestion}`,
  skipGuardNotPure: (node) => `skip-guard-not-pure:${node} — its guard reads a value the run itself records, `
    + 'and it is more than a confirmation, so it is asked whatever its guard reads: guard it on an input or a gate\'s value, '
    + 'or make it a single continue with no sets',
  optionRetiredKey: (path, node) => `option-retired-key:${path}:${node} — `
    + 'grants no longer do anything; publishing is up to your CLI\'s permissions',
};

/**
 * The sub-run refusal codes this module owns, spelled once so the engine and
 * every report quote one vocabulary rather than a copy of it.
 *
 * Spelling is all this module owns. Only `outputReserved` is raised from here:
 * `checkSubrun` fails on it at validate time. The first three are run-level
 * refusals decided by `checkSubrunStart` below, which the `subrun-path` verb
 * runs before it names a child's directory; `childForeign` is that verb's too.
 * The rest are raised by the `subrun-handoff` verb, which adopts a child and
 * starts the next. All live here rather than in a message literal for one
 * reason: a code a caller greps for must have exactly one spelling.
 */
export const SUBRUN_REFUSAL = {
  onDirNode: 'subrun-on-dir-node',
  recursion: 'subrun-recursion',
  targetUnresolved: 'subrun-target-unresolved',
  outputReserved: 'subrun-output-reserved',
  childForeign: 'subrun-child-foreign',
  stateMissing: 'subrun-state-missing',
  graphDrifted: 'subrun-graph-drifted',
  inputMissing: 'subrun-input-missing',
  inputUnknown: 'subrun-input-unknown',
  outputUnmatched: 'subrun-output-unmatched',
};

/** The scheme a sub-run node names, and the one prefix `uses` may carry for it. */
const WORKFLOW_SCHEME = 'workflow:';

/**
 * Names the engine writes onto a `workflow:` node itself — the address of the
 * child run — and which a definition therefore may not declare as outputs of
 * its own. A node's values map is replaced whole on every patch, so a declared
 * output of either name would be merged over the parent's link and the parent
 * would silently lose the address of its own child.
 *
 * The reservation is on the **parent node's** declaration and needs no twin on
 * the child side: a child is free to expose a key of either name, and a parent
 * simply cannot declare one, so the key is unreachable rather than dangerous.
 */
const RESERVED_SUBRUN_OUTPUTS = ['task_path', 'run_id'];

/**
 * The three checks that refuse a sub-run before any state is written, in the
 * order the driver performs them. Returns `{code, message}` for the first that
 * refuses, or null when the node may start a child.
 *
 * `parent` is the starting run's own `orchestrator.parent` link, whatever the
 * state carries there. One level of nesting is what the design needs, and
 * refusing on the link makes a cycle impossible without cycle detection.
 *
 * Exported for the `subrun-path` verb, which runs them before it names a
 * child's directory: their condition — the node's shape, the run's link, and
 * what `locateWorkflow` answers — written down once. A second derivation next
 * to a caller is how a refusal ends up meaning two different things.
 */
export function checkSubrunStart({ node, parent = null, project = null } = {}) {
  const uses = typeof node?.uses === 'string' ? node.uses : '';
  const written = uses.startsWith(WORKFLOW_SCHEME) ? uses.slice(WORKFLOW_SCHEME.length) : null;
  if (written === null) return null;

  if (typeof node.dir === 'string' && node.dir !== '') {
    return {
      code: SUBRUN_REFUSAL.onDirNode,
      message: 'a workflow node carrying dir: dispatches into that directory and keeps its dispatch meaning; '
        + 'remove dir: to run it as a child of this run, or dispatch it',
    };
  }
  if (parent !== null && parent !== undefined) {
    return {
      code: SUBRUN_REFUSAL.recursion,
      message: 'this run is already a child, and a child starts no grandchild',
    };
  }
  if (locateWorkflow(written, project) === null) {
    return {
      code: SUBRUN_REFUSAL.targetUnresolved,
      message: `"${written}" is not an eject, a generated chain, an overlay or a built-in: it resolves in none of the four homes`,
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// entry points
// ---------------------------------------------------------------------------

/**
 * Validate a definition, a set of overlays, or both.
 *
 * `mode` is decided by the caller from what was supplied and is not re-derived
 * here. In `standalone` mode the overlays are judged on their own shape, and a
 * base named by its workflow name must exist somewhere a run could find it — a
 * built-in, or a definition in the project — because an overlay with nothing
 * to lay itself over is not a workflow anyone can run. A base named by path is
 * not looked for: the path is relative to whatever definition the operator
 * pairs it with, which only resolved mode has. In `resolved` mode the full
 * order applies on top: base-node existence, `uses` immutability and the `tune`
 * whitelist all become reachable because there is a base to compare against.
 *
 * `project` is the consumer project a `skill:` or `agent:` target is first
 * looked for in (see `RESOLUTION_ORDER`); it defaults to the project the host
 * declared, else the working directory. The report's `resolved` list says where
 * each target that did resolve was found, so an author reading the output can
 * tell a project-local skill from a shipped one from another plugin's.
 */
export function validate({ definition, overlays = [], profile = null, mode = 'resolved', project = null }) {
  return inspect({ definition, overlays, profile, mode, project }).report;
}

/**
 * The one pass both entry points read. It returns the report and the graph that
 * report was made about, so `resolve` hashes exactly what was validated rather
 * than building a second graph whose own findings nothing would ever look at.
 */
function inspect({ definition, overlays, profile, mode, project = null, reread = false }) {
  const errors = [];
  const warnings = [];
  const resolved = [];

  for (const overlay of overlays) {
    checkOverlayShape(overlay, errors);
    scanReserved(overlay.doc, warnings);
  }

  if (mode === 'standalone') {
    for (const overlay of overlays) checkOverlayBaseExists(overlay, project, errors);
    checkProfileChoice(overlays, profile, null, errors);
    // No base to build a graph from, so there is nothing to count. `null` rather
    // than zeroes: a caller that renders "0 nodes" for an overlay judged on its
    // own shape would be stating a fact about a document nobody looked at.
    return { report: { ok: errors.length === 0, errors, warnings, resolved, counts: null, degraded: [] }, graph: null };
  }

  for (const overlay of overlays) checkOverlayBase(overlay, definition, errors);
  scanReserved(definition?.doc, warnings);
  checkDefinition(definition, errors);
  const hidden = hiddenOverlay(definition, overlays);
  if (hidden) warnings.push(hidden);
  const undescribed = undescribedWorkflow(definition);
  if (undescribed) warnings.push(undescribed);
  warnings.push(...orphanSections(definition, overlays));
  const graph = buildGraph({ definition, overlays, profile, errors });
  if (graph) {
    checkGraph(graph, errors, warnings, resolved, project, { reread });
    warnAddedLeaves(graph, warnings);
    warnOwnLeaves(graph, warnings);
    for (const stale of graph.staleGrants) warnings.push(WARN.optionRetiredKey(stale.path, stale.node));
    warnSkipGuards(graph, warnings);
    warnSubagentNames(graph, warnings);
    checkEveryProfile({ definition, overlays, profile, project, reread }, errors);
  }
  return { report: { ok: errors.length === 0, errors, warnings, resolved, counts: countsOf(graph), degraded: [] }, graph };
}

/**
 * How many nodes the judged graph has, and how many of them are gates.
 *
 * Counted off the graph the report was made about, so the numbers describe the
 * document after overlays and the profile were applied rather than the base a
 * reader happens to be looking at. A reviewer's "valid - N nodes, N gates" line
 * used to be computed by whoever was quoting the verdict, which made the two
 * numbers on a report the only ones no tool had produced.
 *
 * A graph that could not be built counts nothing, and says so with `null`.
 */
function countsOf(graph) {
  if (!graph) return null;
  let gates = 0;
  for (const node of graph.nodes.values()) if (node?.type === 'gate') gates += 1;
  return { nodes: graph.nodes.size, gates };
}

/**
 * An added node that nothing needs runs as a side branch: no node and no gate
 * waits for it, and its place in the frozen order comes from the tie-break on
 * ids rather than from anything the overlay said. It validates — an appended
 * leaf is sometimes exactly what was meant — so this warns rather than errors,
 * and says where the node will run and how to make something wait for it.
 */
function warnAddedLeaves(graph, warnings) {
  const needed = new Set();
  for (const node of graph.nodes.values()) for (const need of needsOf(node)) needed.add(need);
  const order = topological(graph.nodes);
  for (const [id, at] of graph.added) {
    if (!graph.nodes.has(id) || needed.has(id)) continue;
    const index = order.indexOf(id);
    warnings.push(WARN.addedLeaf(at, id, index + 1, order.length, index > 0 ? order[index - 1] : null));
  }
}

/**
 * The same side branch in the definition's own nodes: a node nothing needs that
 * is not the node the run ends on. Its own code rather than the added-node one,
 * because the fix differs — a definition's node cannot carry `before:`, so the
 * remedy is a later node's `needs` — and because the code says whose file to
 * open.
 *
 * Two kinds of leaf are left alone. A handler (`on: failure` or `on: always`)
 * is a leaf by design: it reacts to how its needs ended, and nothing waits for
 * it. And the run's end is judged among the definition's own nodes only, so an
 * overlay appending a node after it never turns the base's last node into a
 * warning the base's author cannot act on.
 */
function warnOwnLeaves(graph, warnings) {
  const needed = new Set();
  for (const node of graph.nodes.values()) for (const need of needsOf(node)) needed.add(need);
  const order = topological(graph.nodes);
  const handler = (node) => node?.on === 'failure' || node?.on === 'always';
  const own = order.filter((id) => !graph.added.has(id) && !handler(graph.nodes.get(id)));
  const last = own[own.length - 1];
  for (const id of own) {
    if (id === last || needed.has(id)) continue;
    const index = order.indexOf(id);
    warnings.push(WARN.ownLeaf(`nodes.${id}`, id, index + 1, order.length, index > 0 ? order[index - 1] : null));
  }
}

/**
 * A gate the skip-guard rule asks whatever its guard reads (`skipGuardAsks`).
 * It validates — the run asks it, so nothing is lost — but a guard that never
 * skips is rarely what its author meant, so it warns and says the two fixes.
 */
function warnSkipGuards(graph, warnings) {
  const kindOf = nodeKindIn(graph.nodes);
  for (const id of topological(graph.nodes)) {
    if (skipGuardAsks(graph.nodes.get(id), kindOf)) warnings.push(WARN.skipGuardNotPure(id));
  }
}

/**
 * A declared artifact a subagent writes whose base name Claude Code refuses
 * from a subagent (`SUBAGENT_REFUSED_NAME`). A node is written by a subagent
 * when it is an `agent:` step, or a `direct:` step whose merged brief names
 * delegates for Claude Code. It warns rather than errors: the main session
 * may write the file itself, and the host may change its rule.
 */
function warnSubagentNames(graph, warnings) {
  const delegated = delegatedSteps(graph.briefs);
  for (const [id, node] of graph.nodes) {
    const uses = typeof node?.uses === 'string' ? node.uses : '';
    if (!uses.startsWith('agent:') && !(uses.startsWith('direct:') && delegated.has(id))) continue;
    const artifacts = isMap(node.outputs) && isMap(node.outputs.artifacts) ? node.outputs.artifacts : {};
    for (const [key, file] of Object.entries(artifacts)) {
      if (typeof file !== 'string') continue;
      const parts = file.replace(/\\/g, '/').split('/');
      const base = parts.pop();
      if (!SUBAGENT_REFUSED_NAME.test(base)) continue;
      const subject = [id, key].find(each => !SUBAGENT_REFUSED_NAME.test(`${each}-${base}`)) ?? '<subject>';
      const suggestion = [...parts, `${subject}-${base}`].join('/');
      warnings.push(WARN.subagentName(`nodes.${id}.outputs.artifacts.${key}`, id, file, suggestion));
    }
  }
}

/**
 * The `direct:` steps whose brief, merged layer by layer as `briefOf` merges
 * it, names at least one delegate for Claude Code: a list, which holds on both
 * hosts, or the map's `claude` set.
 */
function delegatedSteps(briefs) {
  const merged = new Map();
  for (const { block } of briefs) {
    if (!isMap(block)) continue;
    for (const [id, entry] of Object.entries(block)) {
      if (entry === null) merged.delete(id);
      else if (isMap(entry) && Object.hasOwn(entry, 'delegates')) merged.set(id, entry.delegates);
    }
  }
  const named = new Set();
  for (const [id, value] of merged) {
    const set = Array.isArray(value) ? value : isMap(value) ? value.claude : null;
    if (Array.isArray(set) && set.length > 0) named.add(id);
  }
  return named;
}

/**
 * Resolve a definition and its overlays into the canonical graph plus its hash.
 *
 * A graph that does not validate is never hashed: an identity for a document
 * that cannot run would be a value callers could compare and act on, and the
 * whole point of the hash is that two things carrying the same one are the same
 * executable graph.
 *
 * `reread` is for a reader of a run already frozen, never for an author or the
 * freeze: it leaves out the checks only an author acts on (`checkAskReference`),
 * which move no hash, so a run an older engine froze still proves against its
 * unchanged definition.
 */
export function resolve({ definition, overlays = [], profile = null, degraded = [], project = null, reread = false }) {
  const provenance = {
    name: definition?.doc?.name ?? null,
    source: definition?.file ?? null,
    overlays: overlays.map((overlay) => overlay.file),
    profile,
    // Which input the freeze reads for `task.key`, computed from the resolved
    // inputs and reported beside the graph rather than folded into it: the
    // engine needs it at freeze time, and the hash must not move because a
    // definition said where its intake key comes from.
    tracker_key: null,
  };

  // A degraded document declares a format whose grammar this build does not
  // know, so the checks below — which describe exactly one grammar — do not
  // apply to it. It is folded, canonicalized and hashed on its structure alone.
  // `validate` runs this same call on the same input, so the two verbs agree
  // because they are one code path, not because two of them were written to
  // match.
  //
  // The structural pass finds things even here — a missing `nodes`, an overlay
  // `disable` naming a node the base does not declare — and every one of them
  // is returned. Returning a graph and dropping the errors beside it is the
  // silently-ignored `disable` that `applyOps` exists to make impossible.
  //
  // One v1 check is not about the v1 grammar and runs here too: a cycle in
  // `needs`. The fold below orders the nodes topologically, and on a cycle that
  // order silently falls back to name order — so a newer document with a cycle
  // would be hashed as a graph nobody could execute.
  if (degraded.length) {
    const errors = [];
    const graph = buildGraph({ definition, overlays, profile, errors });
    if (graph) checkCycle(graph.nodes, graph.file, errors);
    if (!graph || errors.length) {
      return { ok: false, errors, warnings: [], ...provenance, degraded, graph_hash: null, nodes: [] };
    }
    const folded = canonicalNodes(graph);
    return {
      ok: true, errors: [], warnings: [], ...provenance,
      tracker_key: trackerKeyOf(graph.inputs), degraded,
      graph_hash: graphHash(graph, folded), nodes: folded,
    };
  }

  const { report, graph } = inspect({ definition, overlays, profile, mode: 'resolved', project, reread });
  if (!report.ok) {
    // Where each target resolved, and how many nodes and gates it holds, are
    // `validate`'s findings to report; this verb's output is the graph and its
    // identity, and its shape does not move here.
    const { resolved: _resolved, counts: _counts, ...judged } = report;
    return { ...judged, ...provenance, degraded, graph_hash: null, nodes: [] };
  }

  const nodes = canonicalNodes(graph);
  return {
    ok: true,
    errors: [],
    warnings: report.warnings,
    degraded,
    ...provenance,
    tracker_key: trackerKeyOf(graph.inputs),
    graph_hash: graphHash(graph, nodes),
    nodes,
  };
}

/**
 * The document a run executes: the base definition with its `nodes` replaced by
 * the map its overlays and profile fold to, so a reader looking a node up by id
 * finds the nodes an overlay added and not the ones it disabled.
 *
 * For readers that need a node's declared data — its outputs, what it uses —
 * and not the verdict: nothing is validated or hashed here, so it costs no
 * target lookup. The base document is returned unchanged when there is no
 * overlay to fold, and when the fold itself finds anything wrong, because a
 * half-folded map would be a graph no run froze. Never throws on a malformed
 * document; returns null only when the base cannot be read as a mapping.
 */
export function foldDefinition({ definition, overlays = [], profile = null }) {
  const base = isMap(definition?.doc) ? definition.doc : null;
  if (base === null || overlays.length === 0) return base;
  const errors = [];
  const graph = buildGraph({ definition, overlays, profile, errors });
  if (!graph || errors.length) return base;
  return { ...base, nodes: Object.fromEntries(graph.nodes) };
}

// ---------------------------------------------------------------------------
// located errors
// ---------------------------------------------------------------------------

/**
 * Every rejection carries `{file, node, path, message}` — the same shape the
 * reader produces, so a caller renders one error vocabulary rather than two.
 */
function fail(errors, file, dotted, message, node = undefined) {
  errors.push({ file, node: node === undefined ? nodeFor(dotted) : node, path: dotted, message });
}

/**
 * The node a path sits under. The reader knows the definition half; overlay
 * paths name their node one segment into `add` or `tune` instead.
 */
function nodeFor(dotted) {
  const parts = String(dotted).split('.');
  if ((parts[0] === 'add' || parts[0] === 'tune') && parts.length >= 2) return parts[1];
  return nodeOf(dotted);
}

/**
 * One located error per key outside `allowed`, each naming the keys that are
 * accepted and — when one is a small edit away — the one probably meant.
 * `label` says what the key was taken for: "a node key", "an overlay key".
 */
function checkKeys(keys, allowed, { file, prefix, label, node = null, retired = {} }, errors) {
  for (const key of keys) {
    if (allowed.includes(key) || isReservedKey(key)) continue;
    if (Object.hasOwn(retired, key)) {
      fail(errors, file, `${prefix}${key}`, `"${key}" is not ${label}: ${retired[key]}`, node);
      continue;
    }
    const near = closest(key, allowed);
    const list = allowed.join(', ');
    fail(errors, file, `${prefix}${key}`, near
      ? `"${key}" is not ${label}; did you mean "${near}"? The accepted keys are ${list}`
      : `"${key}" is not ${label}; the accepted keys are ${list}`, node);
  }
}

/**
 * Whether a key is one of the reserved keys, or the first segment of
 * one (`session` of `session.substrate`). Those parse and warn by design, so a
 * closed key set never refuses them.
 */
function isReservedKey(key) {
  return RESERVED_PATHS.some((each) => each === key || each.startsWith(`${key}.`));
}

/**
 * The candidate a misspelling most probably meant, or null when none is close.
 * Close is at most two edits — a transposition counting as one — and fewer
 * than half the word's length, so `whne` finds `when` while a short word is not
 * matched to an unrelated one.
 */
function closest(word, candidates) {
  const written = String(word);
  let best = null;
  let distance = Infinity;
  for (const candidate of candidates) {
    const edits = editDistance(written, String(candidate));
    if (edits < distance) {
      best = candidate;
      distance = edits;
    }
  }
  return distance <= 2 && distance < written.length / 2 ? best : null;
}

/** Edits between two words — insert, delete, substitute, or swap two neighbours. */
function editDistance(a, b) {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) rows[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
      }
    }
  }
  return rows[a.length][b.length];
}

// ---------------------------------------------------------------------------
// the plugin root, and reference resolution against it
// ---------------------------------------------------------------------------

/**
 * Where `skill:`, `agent:` and `workflow:` targets are looked up: the plugin
 * tree this file ships in, derived from its own location.
 *
 * No environment variable redirects it. The variable a skill names for the
 * plugin root can point at another tree — an export meant for one host reaches
 * the other host's shell too, and a stale one outlives the install it named —
 * and the built-in definitions, prose and skills read through it must be the
 * ones beside the code that is running. Every host invokes the engine by its
 * absolute path, so the module's location is always that tree.
 *
 * Rooting resolution here is what makes one shipped definition correct under
 * every generated variant: the skill and agent directory names are unprefixed
 * everywhere, so a bare target name resolves without a rewrite pass.
 */
export function pluginRoot() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, '..', '..', '..', '..');
}

function isDirectory(target) {
  try {
    return fs.statSync(target).isDirectory();
  } catch {
    return false;
  }
}

function isFile(target) {
  try {
    return fs.statSync(target).isFile();
  } catch {
    return false;
  }
}

/**
 * Whether the prose companion beside a definition carries a section for a node.
 * A `direct:` node with one runs from it; one without runs from the node
 * conventions alone.
 */
function hasProseSection(file, name) {
  return proseSection(file, name) !== null;
}

/** An opening or closing code fence: three or more backticks or tildes. */
const FENCE = /^ {0,3}(`{3,}(?!`)|~{3,}(?!~))(.*)$/;

/**
 * A heading line: one to six `#`, then a space or the end of the line, as
 * CommonMark has it. `#tag` or `#123` at the start of a line is text, so it
 * neither opens a section nor ends one.
 */
const HEADING = /^(#{1,6})(?:\s|$)/;

/** A node heading: an H2 whose whole text is one backticked name. */
export const NODE_HEADING = /^##\s+`([^`]+)`\s*$/;

/**
 * The lines of a guide as every reader of its structure walks them — the
 * section slicer, the orphan check, `node-brief`'s `see:` lines and the guide
 * template lint — so none of them can disagree about where a fence or a
 * heading is. One row per line, split on LF with a trailing CR removed:
 * `{line, text, fenced, opens, level}`, where `line` is 0-based, `fenced` holds
 * for a fence line and every line inside one, `opens` for the line that opens
 * a fence, and `level` is the heading's level for a heading outside a fence
 * (`HEADING`), null otherwise. A fence closes on a fence of its own character,
 * at least as long, with nothing after it.
 */
export function guideRows(text) {
  const rows = [];
  let fence = null;
  for (const [at, raw] of text.split('\n').entries()) {
    const line = raw.replace(/\r$/, '');
    const marker = FENCE.exec(line);
    if (fence) {
      rows.push({ line: at, text: line, fenced: true, opens: false, level: null });
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && marker[2].trim() === '') fence = null;
      continue;
    }
    if (marker) {
      fence = marker[1];
      rows.push({ line: at, text: line, fenced: true, opens: true, level: null });
      continue;
    }
    const heading = HEADING.exec(line);
    rows.push({ line: at, text: line, fenced: false, opens: false, level: heading ? heading[1].length : null });
  }
  return rows;
}

/**
 * Rows of `guideRows` as a step reads them, which is as Claude Code reads the
 * source: every `<!-- plain-picker` … `-->`, `<!-- copilot` … `-->` and
 * `<!-- codex` … `-->` and `<!-- agy` … `-->` comment dropped whole — it ends at the first line
 * holding `-->`, or with the rows —
 * and the rich-picker and claude-code marker lines dropped with the text
 * between them kept. No marker counts inside a fence. `node-brief` and
 * `reference` print through this and the lint checks a section through it, so
 * all of them read one text.
 */
export function readerRows(rows) {
  const kept = [];
  let plain = false;
  for (const row of rows) {
    if (plain) {
      if (row.text.includes('-->')) plain = false;
      continue;
    }
    if (!row.fenced && (/^\s*<!--\s*plain-picker\b/.test(row.text) || /^\s*<!--\s*(?:copilot|codex|agy|opencode)(?![\w-])/.test(row.text))) {
      plain = !row.text.includes('-->');
      continue;
    }
    if (!row.fenced && /^\s*<!--\s*\/?(?:rich-picker|claude-code)\s*-->\s*$/.test(row.text)) continue;
    kept.push(row);
  }
  return kept;
}

/**
 * One node's section of the prose companion beside a definition file, or null
 * when the companion is missing or carries no such section. The caller passes
 * the section name — the node id — not a heading.
 *
 * A heading is a `guideRows` heading; it names `name` when its text, with the
 * `#`s, backticks and surrounding spacing removed, equals it. The heading must
 * *be* the node id, not mention it: a section titled "Notes on assess-scope
 * failure modes" is prose about the node, and accepting it would report an
 * implementation that is not there.
 *
 * The section runs to the next heading outside a fence at the same or a higher
 * level, so a `### Step` stays inside its node. Fences are skipped both ways:
 * a heading quoted in an example neither opens a section nor closes one. The
 * heading line itself, trailing blank lines and trailing `---` rules are
 * dropped. A CRLF checkout slices the same as an LF one.
 */
export function proseSection(file, name) {
  if (!file) return null;
  const companion = file.replace(/\.ya?ml$/i, '.md');
  if (companion === file || !isFile(companion)) return null;
  const rows = guideRows(fs.readFileSync(companion, 'utf8'));
  let found = null;
  for (const row of rows) {
    if (row.level === null) continue;
    if (found) {
      if (row.level <= found.level) {
        found.end = row.line;
        break;
      }
      continue;
    }
    const heading = row.text.replace(/^#+\s*/, '').replace(/`/g, '').trim();
    if (heading === name) found = { at: row.line, level: row.level, end: rows.length };
  }
  if (!found) return null;
  const body = rows.slice(found.at + 1, found.end).map(row => row.text);
  while (body.length > 0 && (body.at(-1).trim() === '' || body.at(-1).trim() === '---')) body.pop();
  return { companion, heading: rows[found.at].text, text: body.join('\n') };
}

/**
 * The name a node's section of the prose companion is found by: the name after
 * `direct:` for a `direct:` node, and the node id for any other node or gate.
 * By convention the two are the same, but the target is what `resolveTarget`
 * slices by, so a reader of the companion that matched headings with ids would
 * call the section of a renamed target an orphan and miss a mistyped one.
 *
 * The id is the node's own `id` when it carries one, as a resolved node does,
 * or the second argument for a node read from a definition's `nodes:` map.
 */
export function sectionNameOf(node, id = node?.id) {
  const uses = node?.uses;
  if (typeof uses === 'string' && uses.startsWith('direct:')) return uses.slice('direct:'.length);
  return id;
}

/**
 * Every node heading in a companion — `` ## `x` `` outside a fenced block — as
 * `{name, line}` in file order, `line` 0-based; an empty list when the
 * companion is missing. Shared H2s such as `## Embedded mode` are not node
 * headings and are not listed.
 */
function nodeHeadings(companion) {
  if (!isFile(companion)) return [];
  const headings = [];
  for (const row of guideRows(fs.readFileSync(companion, 'utf8'))) {
    if (row.level !== 2) continue;
    const heading = NODE_HEADING.exec(row.text);
    if (heading) headings.push({ name: heading[1].trim(), line: row.line });
  }
  return headings;
}

/**
 * The node headings of the companion beside `file` that no node of `declared`
 * — a `nodes:` or `add:` map, by id — finds its section by, as `{companion,
 * name, line}`. The rule behind the `orphan-prose-section` warning, exported
 * for the guide template lint, which fails a built-in on the same finding.
 */
export function orphanHeadings(file, declared) {
  if (typeof file !== 'string' || !/\.ya?ml$/i.test(file)) return [];
  const names = new Set(Object.entries(isMap(declared) ? declared : {}).map(([id, node]) => sectionNameOf(node, id)));
  const companion = companionOf(file);
  return nodeHeadings(companion).filter(heading => !names.has(heading.name)).map(heading => ({ companion, ...heading }));
}

// ---------------------------------------------------------------------------
// where a skill or agent may come from
// ---------------------------------------------------------------------------

/**
 * The consumer project a target is first looked for in. The host declares it
 * to plugin code as `CLAUDE_PROJECT_DIR`; where nothing is declared it is the
 * working directory, which is where every verb of this engine is invoked from.
 * Read at call time, like the plugin root, so a caller can point it elsewhere.
 */
export function projectRoot() {
  const declared = process.env.CLAUDE_PROJECT_DIR;
  return declared ? path.resolve(declared) : process.cwd();
}

/** Where Claude Code keeps its configuration; `CLAUDE_CONFIG_DIR` relocates it. */
function claudeConfigDir() {
  const declared = process.env.CLAUDE_CONFIG_DIR;
  return declared ? path.resolve(declared) : path.join(os.homedir(), '.claude');
}

/** Where Codex keeps its configuration; `CODEX_HOME` relocates it. */
function codexHome() {
  const declared = process.env.CODEX_HOME;
  return declared ? path.resolve(declared) : path.join(os.homedir(), '.codex');
}

/**
 * Where opencode keeps its configuration, whose `skills` folder it reads:
 * `XDG_CONFIG_HOME/opencode`, else `~/.config/opencode`.
 */
function opencodeConfig() {
  const declared = process.env.XDG_CONFIG_HOME;
  return path.join(declared ? path.resolve(declared) : path.join(os.homedir(), '.config'), 'opencode');
}

/**
 * Where opencode installs a plugin package: its npm cache,
 * `<cache home>/opencode/npm`, the cache home being `XDG_CACHE_HOME` or `~/.cache`.
 */
function opencodeCache() {
  const declared = process.env.XDG_CACHE_HOME;
  return path.join(declared ? path.resolve(declared) : path.join(os.homedir(), '.cache'), 'opencode', 'npm');
}

/**
 * The operator's own skill and agent directories, each host's, all swept
 * whatever host is running - for the same reason the project's layouts are.
 * Codex keeps the operator's skills in its home and in `~/.agents/skills`.
 *
 * They sit between the project and this plugin because that is where the hosts
 * themselves put them, and the engine does not perform the lookup that finally
 * runs a target: it hands a `skill:` target to the host's Skill tool by name,
 * and the host resolves it. Searching them after the plugin would mean reading
 * a skill's `driver_aware:` declaration off the plugin's copy while the host
 * executed the operator's - the validator judging one file and the run
 * executing another. Second place makes the two answers one answer.
 * opencode's config folder is swept only by the build made for opencode
 * (`SHIPPED_HOST`), so the other builds read exactly the homes they read before.
 */
function userHomes() {
  const homes = [claudeConfigDir(), path.join(os.homedir(), '.copilot'), codexHome(), path.join(os.homedir(), '.agents')];
  if (SHIPPED_HOST === 'opencode') homes.push(opencodeConfig());
  return homes;
}

/** Where a plugin's own manifest sits, in the order they are tried: Codex's tree, then Claude Code's and Copilot CLI's, then the Antigravity CLI's root one. */
const MANIFESTS = [path.join('.codex-plugin', 'plugin.json'), path.join('.claude-plugin', 'plugin.json'), 'plugin.json'];

/**
 * A plugin's own manifest, parsed: the first of `MANIFESTS` under `root` that
 * reads as a JSON object, or null when none does. The tree built for Codex
 * carries the first, the Antigravity CLI's the last, the others the second.
 */
export function pluginManifest(root) {
  for (const relative of MANIFESTS) {
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(root, relative), 'utf8'));
      if (isMap(manifest)) return manifest;
    } catch { /* absent or unreadable: the next place is tried */ }
  }
  return null;
}

/** This plugin's own name, read off its manifest; null when the root has none. */
function pluginName(root) {
  const name = pluginManifest(root)?.name;
  return typeof name === 'string' && name !== '' ? name : null;
}

/**
 * Every plugin installed on this machine other than this one: `{name, root}`
 * per install, deduplicated by real path.
 *
 * Each host has its own layout, and every one is swept whatever host is
 * running: a project may be opened under any of them, and a target that resolves
 * under one host and not another is the surprise this sweep exists to
 * remove. Claude Code records each install's path in
 * `<config>/plugins/installed_plugins.json`, keyed `<plugin>@<marketplace>`;
 * the cache it points into is `<config>/plugins/cache/<marketplace>/<plugin>/
 * <version>/`, which is swept as well in case the index is absent or stale.
 * Copilot CLI installs to `~/.copilot/installed-plugins/<marketplace>/<plugin>/`
 * and direct installs to `.../_direct/<source>/`, where the plugin name is the
 * manifest's rather than the directory's. Codex installs to
 * `<CODEX_HOME>/plugins/cache/<marketplace>/<plugin>/<version>/`.
 *
 * An unreadable index, a missing directory or a malformed entry is skipped, not
 * reported: this is a search, and the only thing an absent candidate changes is
 * whether the target resolves.
 */
function installedPlugins(self) {
  const found = [];
  const seen = new Set([realpathOf(self)]);
  const add = (name, root) => {
    if (!name || !isDirectory(root)) return;
    const real = realpathOf(root);
    if (seen.has(real)) return;
    seen.add(real);
    found.push({ name, root });
  };

  const plugins = path.join(claudeConfigDir(), 'plugins');
  try {
    const index = JSON.parse(fs.readFileSync(path.join(plugins, 'installed_plugins.json'), 'utf8'));
    for (const [key, installs] of Object.entries(isMap(index?.plugins) ? index.plugins : {})) {
      const name = key.split('@')[0];
      for (const install of Array.isArray(installs) ? installs : []) {
        if (typeof install?.installPath === 'string') add(name, install.installPath);
      }
    }
  } catch { /* no index, or not one this build reads: the cache sweep below still runs */ }
  for (const marketplace of listDirs(path.join(plugins, 'cache'))) {
    for (const plugin of listDirs(marketplace)) {
      for (const version of listDirs(plugin)) add(path.basename(plugin), version);
    }
  }

  const copilot = path.join(os.homedir(), '.copilot', 'installed-plugins');
  for (const marketplace of listDirs(copilot)) {
    for (const plugin of listDirs(marketplace)) {
      const direct = path.basename(marketplace) === '_direct';
      add(direct ? manifestName(plugin) ?? path.basename(plugin) : path.basename(plugin), plugin);
    }
  }

  for (const marketplace of listDirs(path.join(codexHome(), 'plugins', 'cache'))) {
    for (const plugin of listDirs(marketplace)) {
      for (const version of listDirs(plugin)) add(path.basename(plugin), version);
    }
  }

  // opencode installs each plugin package to `<cache>/<id>/<stamp>/
  // node_modules/<package>`; swept only by the build made for opencode.
  if (SHIPPED_HOST === 'opencode') {
    for (const install of listDirs(opencodeCache())) {
      for (const stamp of listDirs(install)) {
        for (const pkg of listDirs(path.join(stamp, 'node_modules'))) add(pluginName(pkg) ?? path.basename(pkg), pkg);
      }
    }
  }
  return found;
}

/** The `name` a Copilot plugin manifest declares at its root, if it has one. */
function manifestName(root) {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'plugin.json'), 'utf8'));
    return typeof manifest?.name === 'string' && manifest.name !== '' ? manifest.name : null;
  } catch {
    return null;
  }
}

function listDirs(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(dir, entry.name))
      .sort();
  } catch {
    return [];
  }
}

function realpathOf(target) {
  try {
    return fs.realpathSync(target);
  } catch {
    return path.resolve(target);
  }
}

/**
 * The files a skill or an agent of a given name would be, under one root,
 * across the hosts' layouts. A project keeps skills at `.claude/skills/<name>/
 * SKILL.md`, `.github/skills/<name>/SKILL.md` or, Codex's, `.agents/skills/
 * <name>/SKILL.md`, and agents at `.claude/agents/<name>.md` or `.github/agents/
 * <name>.md`; a plugin keeps them one level up, at `skills/<name>/SKILL.md` and
 * `agents/<name>.md`. Copilot also spells an agent file `<name>.agent.md`, so
 * that spelling is a candidate wherever an agent is looked for.
 */
function candidatesUnder(root, scheme, name, { project }) {
  const homes = !project ? [''] : scheme === 'skill' ? ['.claude', '.github', '.agents'] : ['.claude', '.github'];
  const files = [];
  for (const home of homes) {
    if (scheme === 'skill') {
      files.push(path.join(root, home, 'skills', name, 'SKILL.md'));
    } else {
      files.push(path.join(root, home, 'agents', `${name}.md`));
      files.push(path.join(root, home, 'agents', `${name}.agent.md`));
    }
  }
  return files;
}

/**
 * Split a skill or agent target into the plugin it names, if any, and the name.
 * Returns null for anything off `TARGET_REF`.
 */
function splitTarget(written) {
  if (!TARGET_REF.test(written)) return null;
  const at = written.indexOf(':');
  return at < 0
    ? { namespace: null, name: written }
    : { namespace: written.slice(0, at), name: written.slice(at + 1) };
}

/**
 * Find the file behind a `skill:` or `agent:` target, searching the project,
 * then the operator's own directories, then this plugin, then the installed
 * plugins — `RESOLUTION_ORDER` — and returning `{at, from}` for the first hit,
 * or null when the name is found nowhere. `from` is one of the words in that
 * list.
 *
 * A namespaced target — `acme-tools:review` — is looked for only in the plugin
 * it names: this one when the namespace is this plugin's own name, else the
 * installed plugin of that name. The project is never searched for it, because
 * a namespace is precisely the author saying which plugin they mean.
 *
 * Exported because the dispatch runtime reads a skill's file to decide whether
 * it can honour a driver, and it must read the same file this resolution would
 * run: two lookups that could disagree would let a definition validate against
 * one skill and dispatch another.
 */
export function locateTarget(scheme, written, { project = null } = {}) {
  const target = splitTarget(String(written));
  if (target === null || (scheme !== 'skill' && scheme !== 'agent')) return null;
  const self = pluginRoot();
  const hit = (root, from, inProject) => {
    for (const file of candidatesUnder(root, scheme, target.name, { project: inProject })) {
      if (isFile(file)) return { at: file, from };
    }
    return null;
  };

  if (target.namespace !== null) {
    if (target.namespace === pluginName(self)) return hit(self, 'plugin', false);
    for (const plugin of installedPlugins(self)) {
      if (plugin.name !== target.namespace) continue;
      const found = hit(plugin.root, 'installed', false);
      if (found) return found;
    }
    return null;
  }

  return hit(project ?? projectRoot(), 'project', true)
    ?? userHomes().reduce((found, home) => found ?? hit(home, 'user', false), null)
    ?? hit(self, 'plugin', false)
    ?? installedPlugins(self).reduce((found, plugin) => found ?? hit(plugin.root, 'installed', false), null);
}

/**
 * Find the file behind a `workflow:` target, searching the four homes the
 * engine's own Step 3 describes — eject, then generated, then overlay, then
 * the built-in shipped beside this module — and returning `{at, from, base,
 * ignored}` for the first hit, or null when the name is found in none of them.
 * `from` is one of `eject`, `generated`, `overlay`, `builtin`; `ignored` is the
 * overlay of the same name an eject or a generated chain hides, or null.
 *
 * `base` is the definition file to *read*: the hit itself for the three homes
 * that hold a definition, and the built-in for an overlay, which carries
 * operations rather than a document of its own. Callers that need the child's
 * declared interface read `base` and never have to branch on `from`.
 *
 * **An overlay is a hit only when the built-in it lays over exists.** The
 * overlay home is named after a built-in, and an overlay whose built-in is
 * absent has nothing to be applied to: no document to read, no run to start.
 * Counting it anyway reported a workflow — `from: overlay`, no warning — whose
 * `base` was a file that does not exist, so every reader of that name failed
 * later and further from the cause. Such a name now resolves nowhere, which
 * is what it is; `orphanOverlay` below finds the file for a caller that wants
 * to say why.
 *
 * The built-in prefix is stripped through `bareWorkflowName`, so `research` and
 * `builtin:research` resolve to the same file and the prefix never reaches a
 * path.
 *
 * Exported, and shared with the validator, because the defect it closes is a
 * definition that **validates against one file and runs another**: the prose
 * resolved four homes and this module used to test one, so a workspace eject
 * was invisible to `validate` and decisive at run time. The umbrella's own
 * definition-path resolution has the same shape of bug and is deliberately
 * left alone — the export is what makes swapping it a one-line follow-up.
 */
export function locateWorkflow(name, root = null) {
  const bare = bareWorkflowName(name);
  if (bare === null || !TARGET_NAME.test(bare)) return null;
  const home = path.join(root ? path.resolve(root) : projectRoot(), '.maister', 'workflows');
  const builtin = path.join(pluginRoot(), 'skills', 'workflow-engine', 'workflows', `${bare}.yml`);
  const homes = [
    { at: path.join(home, `${bare}.yml`), from: 'eject', base: null },
    { at: path.join(home, 'generated', `${bare}.yml`), from: 'generated', base: null },
    { at: path.join(home, `${bare}.overlay.yml`), from: 'overlay', base: builtin },
    { at: builtin, from: 'builtin', base: null },
  ];
  const hit = homes.find((home_) => isFile(home_.at) && (home_.from !== 'overlay' || isFile(builtin)));
  if (!hit) return null;
  // An eject or a generated chain wins over an overlay of the same name, and
  // the overlay is then never applied. `ignored` names it, so a caller can say
  // so instead of letting an operator believe their overlay is in effect.
  const overlay = homes[2];
  const ignored = (hit.from === 'eject' || hit.from === 'generated') && isFile(overlay.at) ? overlay.at : null;
  return { at: hit.at, from: hit.from, base: hit.base ?? hit.at, ignored };
}

/**
 * The overlay a name would have resolved to if its built-in existed, or null.
 * `locateWorkflow` answers null for such a name, because no workflow is behind
 * it; this answers where the file is, so a caller refusing the name can say it
 * found an overlay with nothing to lay it over rather than that it found
 * nothing at all.
 */
export function orphanOverlay(name, root = null) {
  const bare = bareWorkflowName(name);
  if (bare === null || locateWorkflow(bare, root) !== null) return null;
  const overlay = path.join(root ? path.resolve(root) : projectRoot(), '.maister', 'workflows', `${bare}.overlay.yml`);
  return isFile(overlay) ? overlay : null;
}

/**
 * The `overlay-ignored` warning for a definition that is itself the eject or
 * generated chain of its name, with an overlay of that name beside it which
 * this validation was not given. Name resolution picks the definition and never
 * applies the overlay, which is the fact the operator needs before a run.
 */
function hiddenOverlay(definition, overlays) {
  const file = definition?.file;
  if (typeof file !== 'string' || !/\.ya?ml$/i.test(file)) return null;
  const stem = path.basename(file).replace(/\.ya?ml$/i, '');
  if (stem.endsWith('.overlay')) return null;
  const dir = path.dirname(path.resolve(file));
  const generated = path.basename(dir) === 'generated';
  const home = generated ? path.dirname(dir) : dir;
  if (path.basename(home) !== 'workflows' || path.basename(path.dirname(home)) !== '.maister') return null;
  const overlay = path.join(home, `${stem}.overlay.yml`);
  if (!isFile(overlay)) return null;
  if (overlays.some((each) => typeof each.file === 'string' && path.resolve(each.file) === overlay)) return null;
  return WARN.overlayIgnored(stem, generated ? 'generated' : 'eject');
}

/**
 * Resolve one node target. Returns `{resolved}` when it resolves — `at` and
 * `from` saying where — a message when it is an error, and `{warning}` when it
 * is undecidable.
 *
 * Three of the four schemes are undecidable. A `workflow:` target is searched
 * in all four homes `locateWorkflow` knows, but may still be provided by a
 * workspace this validator is not being run inside, and a
 * `skill:` or `agent:` target by a plugin installed later, or by a project
 * this definition will be run in but is not being validated in — so none of the
 * three is an error merely for being absent from every tree searched. The
 * trade-off: a mistyped skill or agent name is not refused here and surfaces at
 * run time, when the node that names it is reached. What the search does
 * remove is the false warning: a name the project or an installed plugin does
 * provide resolves, and the report says where.
 *
 * `direct:` is the decidable one and stays an error. Its implementation is the
 * prose companion beside the file that declared the node, which is a file in
 * hand: no environment can supply it later. A section named after the target
 * resolves `from: 'companion'`; a companion with no such section resolves
 * `from: 'conventions'`, the step running from the engine's node conventions
 * alone; only a missing companion is an error. A heading left behind by a
 * rename is caught by the `orphan-prose-section` warning instead.
 *
 * The scheme check and the charset check below are errors under every scheme,
 * absent target or not — the charset check is also the traversal guard, so a
 * name it rejects must never be softened into a warning.
 */
function resolveTarget(uses, origin, project) {
  const at = String(uses).indexOf(':');
  const scheme = at < 0 ? '' : uses.slice(0, at);
  const written = at < 0 ? '' : uses.slice(at + 1);
  if (!SCHEMES.includes(scheme) || written === '') {
    return { message: `"${uses}" is not a target: expected one of ${SCHEMES.map((each) => `${each}:`).join(' ')}` };
  }
  // The name is checked against the closed set before it reaches path.join, and
  // an unnameable target is an error under every scheme — including the three
  // warning schemes, whose warning would otherwise present a traversal as an
  // ordinary reference this build cannot see.
  if (scheme === 'skill' || scheme === 'agent') {
    if (!TARGET_REF.test(written)) {
      return { message: `"${written}" is not a ${scheme} name: expected ${TARGET_REF.source} — a name, or one plugin name and a colon before it` };
    }
    const found = locateTarget(scheme, written, { project });
    return found ? { resolved: found } : { warning: true };
  }
  const name = scheme === 'workflow' ? bareWorkflowName(written) : written;
  if (name === null || !TARGET_NAME.test(name)) {
    return { message: `"${written}" is not a ${scheme} name: expected ${TARGET_NAME.source}` };
  }
  if (scheme === 'direct') {
    const companion = companionOf(origin);
    if (hasProseSection(origin, name)) return { resolved: { at: companion, from: 'companion' } };
    return isFile(companion)
      ? { resolved: { at: companion, from: 'conventions' } }
      : { message: `"${name}" has no prose companion: ${companion} does not exist` };
  }
  // All four homes, not the built-in alone: the report says which one answered,
  // and a target no environment in hand can see still warns rather than errors.
  const found = locateWorkflow(name, project);
  if (!found) return { warning: true };
  return { resolved: { at: found.at, from: found.from }, notice: found.ignored ? WARN.overlayIgnored(name, found.from) : null };
}

/** The prose companion's path beside a definition file. */
function companionOf(file) {
  return String(file).replace(/\.ya?ml$/i, '.md');
}

/**
 * The prose companion beside a definition, as a reader offering the workflow
 * sees it: `{companion, title, summary}`, the companion's path, its H1 and the
 * paragraph directly under it, each null when absent. The paragraph is the
 * first run of non-blank lines after the H1 — or from the top when there is
 * none — folded onto one line, and it ends at the next heading. Only prose
 * that stands under the title describes the workflow: past the first section
 * heading the text is about one node, and a companion that goes straight from
 * its title to its node sections has said nothing about what the workflow is
 * for.
 *
 * Exported for `locate`, which reports it, and read here for the
 * `workflow-undescribed` warning, so the listing and the warning about what the
 * listing will say are one parse.
 */
export function companionSummary(file) {
  const companion = companionOf(file);
  let text;
  try {
    text = fs.readFileSync(companion, 'utf8');
  } catch {
    return { companion: null, title: null, summary: null };
  }
  const lines = text.split(/\r?\n/);
  const heading = lines.findIndex((line) => /^#\s+\S/.test(line));
  const title = heading >= 0 ? lines[heading].replace(/^#\s+/, '').trim() : null;
  const paragraph = [];
  for (const line of lines.slice(heading + 1)) {
    const trimmed = line.trim();
    if (trimmed.startsWith('#')) break;
    if (trimmed === '') {
      if (paragraph.length) break;
      continue;
    }
    paragraph.push(trimmed);
  }
  return { companion, title, summary: paragraph.length ? paragraph.join(' ') : null };
}

/**
 * The `workflow-undescribed` warning, for a project workflow that says nowhere
 * what it is for.
 *
 * The work command offers the project's own workflows beside the built-in ones
 * and routes a task to one by what it is for — its `description:`, else its
 * companion's opening paragraph. A workflow carrying neither can be listed but
 * never matched, so the author hears it here rather than wondering why no task
 * ever reaches it.
 *
 * Only the definitions that listing reads are judged: a file directly in a
 * project's `.maister/workflows/`, not an overlay, not a generated chain, and
 * not named after a built-in — an eject of a built-in is reached through that
 * workflow's own command. A draft kept anywhere else is not offered yet, and
 * warning about it would be noise.
 */
function undescribedWorkflow(definition) {
  const file = definition?.file;
  const doc = definition?.doc;
  if (typeof file !== 'string' || !isMap(doc) || !/\.ya?ml$/i.test(file)) return null;
  const stem = path.basename(file).replace(/\.ya?ml$/i, '');
  const home = path.dirname(path.resolve(file));
  if (stem.endsWith('.overlay') || !TARGET_NAME.test(stem)) return null;
  if (path.basename(home) !== 'workflows' || path.basename(path.dirname(home)) !== '.maister') return null;
  if (isFile(path.join(pluginRoot(), 'skills', 'workflow-engine', 'workflows', `${stem}.yml`))) return null;
  if (typeof doc.description === 'string' && doc.description.trim() !== '') return null;
  if (companionSummary(file).summary !== null) return null;
  return WARN.undescribed(stem);
}

/**
 * A node heading in a prose companion that no node finds its section by. Since
 * a `direct:` step with no section runs from the conventions, a heading left
 * behind by a renamed node or a mistyped target would otherwise be prose that
 * silently never runs, so each one warns `orphan-prose-section`.
 *
 * Each companion is judged against the nodes the file beside it declares: the
 * definition's `nodes:`, or an overlay's `add:` entries, its profiles' included.
 * Declared, not resolved: a node an overlay or a profile disables still names
 * its heading, because the base's prose is not wrong for being trimmed in one
 * project. The warning never blocks.
 */
function orphanSections(definition, overlays) {
  const warnings = [];
  const judge = (file, declared) => {
    for (const orphan of orphanHeadings(file, declared)) warnings.push(WARN.orphanSection(orphan.companion, orphan.name));
  };
  if (isMap(definition?.doc)) judge(definition.file, isMap(definition.doc.nodes) ? definition.doc.nodes : {});
  for (const overlay of overlays) {
    const doc = overlay?.doc;
    if (!isMap(doc)) continue;
    const declared = { ...(isMap(doc.add) ? doc.add : {}) };
    for (const body of Object.values(isMap(doc.profiles) ? doc.profiles : {})) {
      if (isMap(body) && isMap(body.add)) Object.assign(declared, body.add);
    }
    judge(overlay.file, declared);
  }
  return warnings;
}

/**
 * A workflow named either way, reduced to the one form a lookup can use. Callers
 * that resolve a workflow by name go through here so that `builtin:research` and
 * `research` cannot diverge, and so the prefix never reaches a file path.
 */
export function bareWorkflowName(ref) {
  const written = String(ref);
  const bare = written.startsWith(BUILTIN_PREFIX) ? written.slice(BUILTIN_PREFIX.length) : written;
  return TARGET_NAME.test(bare) ? bare : null;
}

// ---------------------------------------------------------------------------
// reserved keys
// ---------------------------------------------------------------------------

/** One warning per occurrence, in document order, carrying the key half only. */
function scanReserved(doc, warnings) {
  walk(doc, '');

  function walk(value, prefix) {
    if (Array.isArray(value)) {
      value.forEach((entry, index) => walk(entry, prefix === '' ? String(index) : `${prefix}.${index}`));
      return;
    }
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      const dotted = prefix === '' ? key : `${prefix}.${key}`;
      const reserved = RESERVED_PATHS.find((each) => dotted === each || dotted.endsWith(`.${each}`));
      if (reserved) warnings.push(WARN.reservedKey(reserved));
      walk(child, dotted);
    }
  }
}

// ---------------------------------------------------------------------------
// building the resolved graph
// ---------------------------------------------------------------------------

/**
 * Base, then every overlay body in order, then every selected profile — the
 * frozen order, with the profile last because it is chosen at invocation and
 * must be able to override what the overlay it lives in decided.
 *
 * Returns `{file, inputs, nodes, origins, removed, added}` where `origins` records
 * which file each node came from. Origins never reach the canonical form or the
 * hash; they exist so an error can name the file the operator has to edit, and
 * so a `direct:` target is looked for beside the file that declared it.
 *
 * `removed` is the other half of the same bookkeeping: which file's `disable`
 * took a node out, for every node an overlay or a profile removed. Without it a
 * node that is absent because the base never declared it and a node that is
 * absent because an overlay trimmed it are the same fact, and the workflow-level
 * `outputs:` block — carried out of the base alone, deliberately not overlayable
 * — cannot tell the author's own mistake from the operator's legitimate trim.
 *
 * `added` maps every node an overlay or a profile added to the dotted path it
 * was added at, so a finding about an added node can point at the entry that
 * wrote it.
 */
function buildGraph({ definition, overlays, profile, errors }) {
  if (!definition || !definition.doc || typeof definition.doc !== 'object') {
    fail(errors, definition?.file ?? null, '', 'the definition could not be read as a mapping');
    return null;
  }
  const file = definition.file;
  const doc = definition.doc;

  for (const key of ['name', 'version', 'nodes']) {
    if (doc[key] === undefined || doc[key] === null) fail(errors, file, key, `the required key "${key}" is missing`);
  }
  if (doc.nodes !== undefined && doc.nodes !== null && !isMap(doc.nodes)) {
    fail(errors, file, 'nodes', 'nodes must be a mapping of node id to node');
    return null;
  }

  const nodes = new Map();
  const origins = new Map();
  const removed = new Map();
  const added = new Map();
  for (const [id, node] of Object.entries(isMap(doc.nodes) ? doc.nodes : {})) {
    if (!isMap(node)) {
      fail(errors, file, `nodes.${id}`, 'a node must be a mapping', id);
      continue;
    }
    nodes.set(id, { ...node });
    origins.set(id, file);
  }

  for (const overlay of overlays) applyOps(overlay.doc, overlay.file, '', { nodes, origins, removed, added }, errors);
  checkProfileChoice(overlays, profile, file, errors);
  for (const overlay of overlays) {
    const selected = selectedProfile(overlay, profile);
    if (selected !== null) applyOps(selected, overlay.file, `profiles.${profile}.`, { nodes, origins, removed, added }, errors);
  }

  const { staleGrants, hashedOptions } = dropStaleGrants(nodes, added);

  for (const [id, node] of nodes) scanControlCharacters(node, origins.get(id) ?? file, id, `nodes.${id}`, errors);

  // The workflow-level `outputs:` block is carried out of the base definition
  // alone: overlay operations apply to nodes, so there is nothing an overlay
  // could say about it. An overlay that needs to expose something else is a
  // definition of its own. Carried raw rather than defaulted to a map, so the
  // shape check below can tell an absent block from a malformed one.
  //
  // The workflow-level `display:` block is the one workflow-level block an
  // overlay may speak to: an overlay that adds a node has to be able to title
  // it, and one that retitles a base node is making the same cosmetic edit the
  // base could have made. Each block is carried with the file and the path it
  // came from — base, then each overlay, then each selected profile, the order
  // `displayOf` merges them in — so a finding names the file to edit. None of
  // it is ever folded into the canonical node list or reaches the hash: an icon
  // hint or a title is cosmetic, and a graph whose only change is what a viewer
  // draws or calls a node is the same executable graph. Were it inside the
  // envelope, every frozen sub-run child and every frozen dispatched chain
  // would refuse on drift over a label.
  const displays = [{ file, prefix: '', block: doc.display }];
  for (const overlay of overlays) displays.push({ file: overlay.file, prefix: '', block: overlay.doc?.display });
  for (const overlay of overlays) {
    const selected = selectedProfile(overlay, profile);
    if (selected !== null) displays.push({ file: overlay.file, prefix: `profiles.${profile}.`, block: selected.display });
  }
  // `html_companions:` is carried the same way and for the same reason: it says
  // which markdown files a node owes an HTML page for, which no executor reads
  // and no hash may see, and an overlay that adds a node has to be able to
  // declare the page that node owes.
  const companions = [{ file, prefix: '', block: doc.html_companions }];
  for (const overlay of overlays) companions.push({ file: overlay.file, prefix: '', block: overlay.doc?.html_companions });
  for (const overlay of overlays) {
    const selected = selectedProfile(overlay, profile);
    if (selected !== null) companions.push({ file: overlay.file, prefix: `profiles.${profile}.`, block: selected.html_companions });
  }
  // `document_kinds:` is carried the same way for the same reason: it says how
  // a closing write checks a step's documents, which no executor reads and no
  // hash may see. The project's config has no layer of it.
  const kinds = [{ file, prefix: '', block: doc.document_kinds }];
  for (const overlay of overlays) kinds.push({ file: overlay.file, prefix: '', block: overlay.doc?.document_kinds });
  for (const overlay of overlays) {
    const selected = selectedProfile(overlay, profile);
    if (selected !== null) kinds.push({ file: overlay.file, prefix: `profiles.${profile}.`, block: selected.document_kinds });
  }
  // `brief:` too: what a node's brief prints beside its prose is read by the
  // step and by no executor, so a run whose only change is a budget or a
  // question's default is the same executable graph.
  const briefs = [{ file, prefix: '', block: doc.brief }];
  for (const overlay of overlays) briefs.push({ file: overlay.file, prefix: '', block: overlay.doc?.brief });
  for (const overlay of overlays) {
    const selected = selectedProfile(overlay, profile);
    if (selected !== null) briefs.push({ file: overlay.file, prefix: `profiles.${profile}.`, block: selected.brief });
  }
  // `stages:` too: a stage names nodes and who decides them, and changes no
  // node, so a run whose only change is a stage's default is the same graph.
  // Profiles do not speak to it.
  const stages = stageLayers(definition, overlays);
  return {
    file,
    inputs: isMap(doc.inputs) ? doc.inputs : {},
    outputs: doc.outputs,
    displays,
    companions,
    kinds,
    briefs,
    stages,
    nodes,
    origins,
    removed,
    added,
    staleGrants,
    hashedOptions,
  };
}

/**
 * A gate option's retired `grants` key, dropped from the folded nodes before
 * anything validates or reads them, whichever layer wrote it. Each affected
 * node is replaced by a shallow copy whose options carry no `grants`, so the
 * parsed document is never changed. `staleGrants` is one `{path, node}` per
 * option it dropped the key from, for `inspect` to warn once each; the path is
 * the one the author wrote, under `nodes` or the overlay entry that added the
 * node. `hashedOptions` is each such node's options as written, by id, for
 * `graphHash` alone.
 */
function dropStaleGrants(nodes, added) {
  const staleGrants = [];
  const hashedOptions = new Map();
  for (const [id, node] of nodes) {
    if (!isMap(node) || !isMap(node.options)) continue;
    const stale = Object.keys(node.options).filter((key) => isMap(node.options[key]) && Object.hasOwn(node.options[key], 'grants'));
    if (stale.length === 0) continue;
    const options = { ...node.options };
    for (const key of stale) {
      options[key] = withoutGrants(options[key]);
      staleGrants.push({ path: `${added.get(id) ?? `nodes.${id}`}.options.${key}.grants`, node: id });
    }
    hashedOptions.set(id, node.options);
    nodes.set(id, { ...node, options });
  }
  return { staleGrants, hashedOptions };
}

/** An option map without its retired `grants` key. */
function withoutGrants(option) {
  const { grants: _grants, ...kept } = option;
  return kept;
}

/**
 * The body of the profile an overlay declares under the selected name, or null
 * when nothing is selected or this overlay does not declare it. A profile
 * belongs to the overlay that declares it, so with several overlays the
 * selected one applies from each that has it and the others are untouched.
 */
function selectedProfile(overlay, profile) {
  const profiles = overlay?.doc?.profiles;
  if (profile === null || !isMap(profiles) || !Object.hasOwn(profiles, profile)) return null;
  return isMap(profiles[profile]) ? profiles[profile] : null;
}

/** Every profile name the overlays declare, first declaration first. */
function declaredProfiles(overlays) {
  const names = [];
  for (const overlay of overlays) {
    const profiles = overlay?.doc?.profiles;
    if (!isMap(profiles)) continue;
    for (const name of Object.keys(profiles)) if (!names.includes(name)) names.push(name);
  }
  return names;
}

/** What a caller does when no overlay declares profiles: name no profile at all. */
const LEAVE_PROFILE_OUT = 'Leave --profile out when no overlay declares profiles.';

/**
 * A selected profile that no overlay declares is an error, including when no
 * overlay was given at all. It used to be recorded as the run's profile while
 * nothing was applied — a graph described as trimmed that was not.
 */
function checkProfileChoice(overlays, profile, file, errors) {
  if (profile === null) return;
  const declared = declaredProfiles(overlays);
  if (declared.includes(profile)) return;
  if (overlays.length === 0) {
    fail(errors, file, `profiles.${profile}`,
      `the profile "${profile}" was selected with no overlay; profiles are declared in an overlay and selected from it. ${LEAVE_PROFILE_OUT}`, null);
    return;
  }
  const near = closest(profile, declared);
  const where = overlays.find((overlay) => isMap(overlay?.doc?.profiles)) ?? overlays[0];
  const missing = `no overlay declares a profile named "${profile}"`;
  fail(errors, where.file, `profiles.${profile}`, near
    ? `${missing}; did you mean "${near}"? The declared profiles are ${declared.join(', ')}`
    : `${missing}; ${declared.length ? `the declared profiles are ${declared.join(', ')}` : `none of the overlays declares a profile. ${LEAVE_PROFILE_OUT}`}`,
  null);
}

/**
 * Every declared profile, judged — not only the selected one. A profile that
 * breaks the graph used to validate clean until the day someone selected it.
 *
 * Each profile's graph is built and checked on its own; a finding the
 * unprofiled pass already reported is not repeated, and one that only this
 * profile produces is prefixed with the profile's name, because the file and
 * path it names may be the base's, which is correct without the profile.
 */
function checkEveryProfile({ definition, overlays, profile, project, reread = false }, errors) {
  const seen = new Set(errors.map(findingKey));
  for (const name of declaredProfiles(overlays)) {
    if (name === profile) continue;
    const found = [];
    const graph = buildGraph({ definition, overlays, profile: name, errors: found });
    if (graph) checkGraph(graph, found, [], [], project, { reread });
    for (const error of found) {
      const key = findingKey(error);
      if (seen.has(key)) continue;
      seen.add(key);
      errors.push({ ...error, message: `under profile "${name}": ${error.message}` });
    }
  }
}

function findingKey(error) {
  return `${error.file}\u0000${error.path}\u0000${error.message}`;
}

/**
 * The characters a resolved value may not carry, mirroring the state writer's
 * own refusal set.
 *
 * The reader decodes `\n`, `\t` and `\r` inside a double-quoted scalar, because
 * dropping the backslash would hand the validator a string the author never
 * wrote. That is correct for the reader and it manufactures a value the writer
 * is contractually required to refuse: a run that validated clean then dies
 * mid-node with `value-not-flow-safe`, halfway through a graph, with a state
 * file recording nodes that already ran. `"docs\reports"` is the realistic
 * trigger — a Windows-looking path in a `with:` or a `dir:`, where the `\r` was
 * never meant as an escape at all.
 *
 * So it is a validate-time rejection: the run fails before it starts, at the
 * line that carries the value, rather than in the middle of the graph.
 */
const CONTROL_CHARS = { '\n': 'a newline', '\r': 'a carriage return', '\t': 'a tab' };

function scanControlCharacters(value, file, id, dotted, errors) {
  if (typeof value === 'string') {
    for (const [char, name] of Object.entries(CONTROL_CHARS)) {
      if (!value.includes(char)) continue;
      fail(errors, file, dotted,
        `the value carries ${name}, which the one-line state writer refuses; write it without the escape`, id);
      return;
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => scanControlCharacters(item, file, id, `${dotted}.${index}`, errors));
    return;
  }
  if (isMap(value)) {
    for (const [key, item] of Object.entries(value)) {
      scanControlCharacters(item, file, id, `${dotted}.${key}`, errors);
    }
  }
}

/**
 * One overlay body, or one profile body: disable, then tune, then add. Each
 * operation names an existing node, and naming one that does not exist is a
 * hard error rather than a no-op — a silently ignored `disable` would leave the
 * operator with a graph they believe they trimmed.
 *
 * `removed` is shared by every overlay and profile of one resolution, so an id
 * any of them disabled stays disabled: an `add` naming it is refused rather than
 * accepted as a node its old dependents no longer wait for.
 *
 * An added node's `before:` edges land last, once every add of the body is in
 * (`placeBefore`).
 */
function applyOps(body, file, prefix, graph, errors) {
  if (!isMap(body)) return;
  const { nodes, origins, removed, added } = graph;
  const placing = [];

  for (const [index, id] of (Array.isArray(body.disable) ? body.disable : []).entries()) {
    const dotted = `${prefix}disable.${index}`;
    if (!nodes.has(id)) {
      fail(errors, file, dotted, `disable names "${id}", which the base does not declare`, id);
      continue;
    }
    // Dependents inherit the removed node's own needs, so removing a link from
    // a chain closes the chain rather than orphaning everything downstream.
    const inherited = needsOf(nodes.get(id));
    nodes.delete(id);
    origins.delete(id);
    removed.set(id, file);
    for (const node of nodes.values()) {
      if (!needsOf(node).includes(id)) continue;
      const rewired = [];
      for (const need of needsOf(node)) {
        for (const replacement of need === id ? inherited : [need]) {
          if (!rewired.includes(replacement)) rewired.push(replacement);
        }
      }
      node.needs = rewired;
    }
  }

  for (const [id, patch] of Object.entries(isMap(body.tune) ? body.tune : {})) {
    const dotted = `${prefix}tune.${id}`;
    if (!nodes.has(id)) {
      fail(errors, file, dotted, `tune names "${id}", which the base does not declare`, id);
      continue;
    }
    if (!isMap(patch)) {
      fail(errors, file, dotted, 'a tune entry must be a mapping', id);
      continue;
    }
    for (const key of Object.keys(patch)) {
      if (TUNABLE.includes(key)) continue;
      fail(errors, file, `${dotted}.${key}`, `only ${TUNABLE.join(', ')} may be tuned; "${key}" may not`, id);
    }
    const node = nodes.get(id);
    for (const key of TUNABLE) {
      if (patch[key] === undefined) continue;
      if (key === 'with') mergeWith(node, patch.with);
      else node[key] = patch[key];
    }
  }

  for (const [id, node] of Object.entries(isMap(body.add) ? body.add : {})) {
    const dotted = `${prefix}add.${id}`;
    if (removed.has(id)) {
      // The disable already rewired this node's dependents past it, so a node
      // added back under the same id would come back attached to nothing: a gate
      // that blocks nothing, under a name a reviewer reads as the original.
      fail(errors, file, dotted,
        `add names "${id}", which ${disabler(removed.get(id), file)} disables; a disabled node cannot come back under `
        + 'its own id, because its dependents no longer wait for it. To change its inputs, tune its with or provider '
        + 'instead of disabling it; to put something else in its place, add it under a new id and list the nodes that '
        + 'should wait for it under before:', id);
      continue;
    }
    if (nodes.has(id)) {
      // Adding over an existing id is the back door around uses-immutability,
      // so it is refused by name rather than merged.
      fail(errors, file, dotted, `add names "${id}", which the base already declares`, id);
      continue;
    }
    if (!isMap(node)) {
      fail(errors, file, dotted, 'an added node must be a mapping', id);
      continue;
    }
    if (needsOf(node).length === 0) {
      fail(errors, file, `${dotted}.needs`, 'an added node must attach to the graph through needs', id);
    }
    // `before` is an instruction to this resolver, not a property of the node:
    // it becomes edges below and is never carried, so it cannot reach the
    // canonical form or the hash.
    const { before, ...carried } = node;
    nodes.set(id, carried);
    origins.set(id, file);
    added.set(id, dotted);
    if (Array.isArray(before)) placing.push({ id, before, at: `${dotted}.before` });
  }

  // Once every add of this body is in, so a node may be placed before another
  // node the same body adds.
  for (const { id, before, at } of placing) placeBefore(id, before, at, file, graph, errors);
}

/**
 * `add.<id>.before`: every node it names gains the added node in its `needs`,
 * so the added node runs upstream of them and they wait for it.
 *
 * It is the one edge an overlay may write into a node it did not add, and it is
 * additive only: an existing need is never removed or rerouted, so an overlay
 * can make a node wait for more but never for less, and no gate can be stepped
 * around this way. Each refusal is located at the entry that asked for it:
 * a node the resolved graph does not carry — with the disabling file named when
 * an overlay removed it — the added node itself, and an edge that would close a
 * cycle, named by the path it would close. A target whose own `needs` is
 * malformed is left untouched, so the graph check still reports it.
 */
function placeBefore(id, before, at, file, graph, errors) {
  const { nodes, removed } = graph;
  for (const [index, target] of before.entries()) {
    const dotted = `${at}.${index}`;
    if (typeof target !== 'string') continue;
    if (target === id) {
      fail(errors, file, dotted, `before names "${id}" itself; a node cannot wait for itself`, id);
      continue;
    }
    if (!nodes.has(target)) {
      fail(errors, file, dotted, removed.has(target)
        ? `before names "${target}", which ${disabler(removed.get(target), file)} disables; name a node the resolved graph still carries`
        : `before names "${target}", which no node declares`, id);
      continue;
    }
    const cycle = pathThroughNeeds(nodes, id, target);
    if (cycle) {
      fail(errors, file, dotted,
        `before names "${target}", which "${id}" already needs through ${cycle.join(' -> ')}; making "${target}" wait `
        + `for "${id}" would close a cycle`, id);
      continue;
    }
    const node = nodes.get(target);
    if (node.needs !== undefined && !Array.isArray(node.needs)) continue;
    if (!needsOf(node).includes(id)) node.needs = [...needsOf(node), id];
  }
}

/** The ids from `from` to `to` through `needs`, both ends included, or null when `to` is not reached. */
function pathThroughNeeds(nodes, from, to) {
  const parent = new Map([[from, null]]);
  const queue = [from];
  while (queue.length) {
    const id = queue.shift();
    if (id === to) {
      const found = [];
      for (let at = to; at !== null; at = parent.get(at)) found.unshift(at);
      return found;
    }
    for (const need of needsOf(nodes.get(id))) {
      if (parent.has(need) || !nodes.has(need)) continue;
      parent.set(need, id);
      queue.push(need);
    }
  }
  return null;
}

/**
 * A tuned `with` laid over the node's own, key by key: a key the tune names
 * takes the tuned value, `null` deletes the key, and every key the tune does not
 * name is kept. Replacing the map whole made "add one input" silently drop every
 * input the base passed, which is the opposite of what a one-key tune says.
 *
 * Shallow on purpose: a key whose value is itself a map is replaced as one
 * value, so a tune never has to be read against the base's nesting. A map that
 * ends up empty is dropped, as an absent `with` is. Null-prototyped, so a key
 * spelled `__proto__` stays an ordinary key. A `with` that is not a mapping is
 * `checkOps`'s refusal and changes nothing here.
 */
function mergeWith(node, patch) {
  if (!isMap(patch)) return;
  const merged = Object.assign(Object.create(null), isMap(node.with) ? node.with : {});
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete merged[key];
    else merged[key] = value;
  }
  if (Object.keys(merged).length) node.with = merged;
  else delete node.with;
}

/** Who removed a node, as a refusal names it: this overlay, or the file that did. */
function disabler(removedBy, file) {
  return removedBy === file ? 'this overlay' : removedBy;
}

function needsOf(node) {
  return Array.isArray(node?.needs) ? node.needs : [];
}

function isMap(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// ---------------------------------------------------------------------------
// the checks no schema expresses
// ---------------------------------------------------------------------------

/**
 * The input attribute that names a run's tracker id, and the whole of the
 * convention: an input carrying `tracker_key: true` says its value *is* the
 * ticket the run was started from, so the engine writes that value into
 * `task.key` at freeze time and the tracker mirror adopts the existing ticket
 * as the run's parent instead of creating a fresh epic beside it.
 *
 * It is an attribute rather than a reserved input name because a chain names
 * its inputs for what they mean to the chain — `ticket`, `issue`, `story` —
 * and a convention that forces one spelling would either rename half of them
 * or quietly miss the other half. A reader that does not know the attribute
 * tolerates it and simply does not act on it. Nothing about the attribute
 * reaches the canonical node form, so a graph that gains the mark keeps its
 * `graph_hash` — the same document, now saying where its intake key comes
 * from.
 */
const TRACKER_KEY = 'tracker_key';

/**
 * The name of the input marked as the tracker key, or null when no input is
 * marked. Read from the resolved graph's `inputs:` map, which overlays carry
 * through untouched, so base and overlay agree by construction.
 */
export function trackerKeyOf(inputs) {
  if (!isMap(inputs)) return null;
  for (const [name, input] of Object.entries(inputs)) {
    if (isMap(input) && input[TRACKER_KEY] === true) return name;
  }
  return null;
}

/**
 * The two ways the mark goes wrong, both of which would otherwise surface as a
 * run that silently wrote the wrong `task.key` or none at all.
 *
 * A second marked input is the sharper one: `trackerKeyOf` answers with the
 * first in document order, so two marks make the intake key depend on the
 * order the author happened to write the map in. A marked input that is not a
 * string is the other — `task.key` is a string, and a bool or a path
 * marked as the tracker key is an authoring slip, not a value the writer
 * should coerce.
 */
function checkInputs(inputs, file, errors) {
  if (!isMap(inputs)) return;
  const marked = [];
  for (const [name, input] of Object.entries(inputs)) {
    // An input the checks below cannot read is one a `${inputs.…}` reference
    // later reports as undeclared — blaming the reference for the declaration.
    if (!isMap(input)) {
      fail(errors, file, `inputs.${name}`,
        `an input is declared as a mapping of its type, whether it is required and its default; ${describe(input)} is not`);
      continue;
    }
    checkKeys(Object.keys(input), INPUT_KEYS, { file, prefix: `inputs.${name}.`, label: 'an input key' }, errors);
    if (input.type !== undefined && !INPUT_TYPES.includes(input.type)) {
      const near = closest(input.type, INPUT_TYPES);
      fail(errors, file, `inputs.${name}.type`,
        `an input type is one of ${INPUT_TYPES.join(', ')}; ${describe(input.type)} is not${near ? ` — did you mean "${near}"?` : ''}`);
    }
    if (input[TRACKER_KEY] === undefined) continue;
    const dotted = `inputs.${name}.${TRACKER_KEY}`;
    if (typeof input[TRACKER_KEY] !== 'boolean') {
      fail(errors, file, dotted, `${TRACKER_KEY} is true or false; ${describe(input[TRACKER_KEY])} is neither`);
      continue;
    }
    if (input[TRACKER_KEY] !== true) continue;
    marked.push(name);
    if (input.type !== undefined && input.type !== 'string') {
      fail(errors, file, dotted,
        `an input marked as the tracker key carries the ticket id and must be declared string; "${name}" is declared ${input.type}`);
    }
  }
  if (marked.length > 1) {
    fail(errors, file, `inputs.${marked[1]}.${TRACKER_KEY}`,
      `only one input is the tracker key; "${marked[0]}" already carries the mark`);
  }
}

/**
 * The two sub-maps a workflow-level `outputs:` block may carry — and a node's
 * own `outputs:` alike — and the order the canonical form emits them in.
 * Closed: both halves of an entry are in the file being validated, so a third
 * sub-map is a decidable mistake and is refused here rather than carried into
 * the hash unread, exactly as an unknown node key is refused in a version 1
 * document.
 *
 * Closed to the *validator*, that is. The canonical form below is not closed to
 * it: a degraded document is hashed without ever reaching the check that would
 * have refused a third sub-map, so dropping one there would hash a document
 * that declares something this build cannot read identically to one that
 * declares nothing at all.
 */
const OUTPUT_KINDS = ['artifacts', 'values'];

/**
 * The workflow-level `outputs:` block: what a definition exposes to whoever
 * runs it as a child. Each entry maps an exposed key to a dotted reference to
 * a node's own declared output — `<node>.artifacts.<key>` or
 * `<node>.values.<key>` — and every such reference is an **error** when it
 * misses, because the node it names and the output it names are both in the
 * file being validated. Nothing about it is undecidable, so nothing about it
 * warns.
 *
 * It names a node and not a path deliberately: two nodes may declare the same
 * path, and a parent reading the child's interface has to know *whose* skip
 * sanctions an absent artifact. A bare path cannot say.
 *
 * A `values` entry carries no type of its own — it inherits the declaring
 * node's declared type, so the four-type vocabulary needs no second spelling
 * and no second check.
 *
 * Today a definition may carry the block and be hashed as though it did not,
 * which is exactly the failure the canonical form below closes.
 *
 * **An overlay changes who the two halves belong to.** The grounds for erroring
 * rather than warning are that the block and the node it names are both in the
 * file being validated — which stops being true the moment an overlay or a
 * profile disables a node, because the block is carried out of the base alone
 * and is deliberately not overlayable. There is no grammar an author could use
 * to fix it: a base exposing an optional phase's artifact would become
 * unfixably invalid under every overlay that trims that phase.
 *
 * So the miss is split. A reference naming a node the base never declared is
 * still an error — the author's own mistake, both halves in one file. A
 * reference naming a node an overlay removed is not the base's mistake: it
 * warns, and the entry is *dropped from the canonical block* the same way the
 * disabled node itself is dropped from the node list. The resolved graph
 * therefore never exposes a key no node can produce, and the digest moves —
 * which is right, because a run that exposes five artifacts is not the same
 * executable graph as the one that exposed six.
 */
function checkOutputs(outputs, nodes, file, errors, removed, warnings) {
  if (outputs === undefined || outputs === null) return;
  if (!isMap(outputs)) {
    fail(errors, file, 'outputs', `outputs is a mapping of ${OUTPUT_KINDS.join(' and ')}; ${describe(outputs)} is not`);
    return;
  }
  for (const kind of Object.keys(outputs)) {
    if (!OUTPUT_KINDS.includes(kind)) {
      fail(errors, file, `outputs.${kind}`,
        `a workflow exposes ${OUTPUT_KINDS.join(' and ')} and nothing else; "${kind}" is neither`);
    }
  }
  for (const kind of OUTPUT_KINDS) {
    const exposed = outputs[kind];
    if (exposed === undefined || exposed === null) continue;
    if (!isMap(exposed)) {
      fail(errors, file, `outputs.${kind}`, `outputs.${kind} is a mapping of exposed key to node reference`);
      continue;
    }
    for (const [name, reference] of Object.entries(exposed)) {
      const dotted = `outputs.${kind}.${name}`;
      if (typeof reference !== 'string' || reference === '') {
        fail(errors, file, dotted, `an exposed output names one node output; ${describe(reference)} is not a reference`);
        continue;
      }
      const parts = reference.split('.');
      if (parts.length !== 3 || parts[1] !== kind) {
        fail(errors, file, dotted,
          `an entry under outputs.${kind} names <node>.${kind}.<key>; "${reference}" does not`);
        continue;
      }
      const source = nodes.get(parts[0]);
      if (!source) {
        if (removed.has(parts[0])) {
          warnings.push(WARN.exposedDisabled(dotted, parts[0]));
          continue;
        }
        fail(errors, file, dotted, `"${reference}" names "${parts[0]}", which no node declares`, parts[0]);
        continue;
      }
      const declared = kind === 'values' ? declaredValue(source, parts[2]) : source.outputs?.[kind]?.[parts[2]];
      if (declared === undefined) {
        fail(errors, file, dotted, `"${reference}" names an output "${parts[0]}" does not declare`, parts[0]);
      }
    }
  }
}

/**
 * The workflow-level `display:` block: what a viewer draws beside each node and
 * what it calls it. Two sub-maps, `icons` (node id to one member of
 * `ICON_HINTS`) and `titles` (node id to the words an operator reads).
 *
 * It is definition data and not graph data, which is the whole reason it is a
 * top-level block rather than a per-node field. A hint or a title on a node
 * would enter the canonical node list and therefore the digest, and correcting
 * one would re-hash every definition that carries it — making every frozen
 * sub-run child refuse `subrun-graph-drifted` and every frozen dispatched chain
 * refuse `dispatch-graph-drifted` over a cosmetic edit. Outside the envelope the
 * same edit costs nothing and no chain notices.
 *
 * The icon hints (`ICON_HINTS`, from `display.mjs`) are a closed set, and closed
 * as an **error**: the dashboard resolves a hint through a lookup table it
 * ships, so a value outside the set draws the fallback glyph and the author
 * never learns their spelling was ignored. The rule a writer follows is to pick
 * the closest member and never to invent one, which is only enforceable if the
 * set is checked where the writing happens — at validate time, against the file
 * in hand — rather than quietly coerced where the drawing happens.
 *
 * A title is free text with two limits: it says something (a non-empty string)
 * and it is one line, because the gate brief carries it in a flow-safe value.
 * An option label is a title keyed by gate and then option. A header is a title
 * of at most `HEADER_MAX` characters, because a picker's chip shows no more.
 *
 * A gate kind is one member of `GATE_KINDS`, closed as an error for the reason
 * the icon hints are: a reader outside the run routes and labels a checkpoint
 * by its kind, and a spelling it does not know would pass here and be ignored
 * there.
 *
 * The values are checked on their own, per block — the base's in `checkGraph`,
 * an overlay's and each of its profiles' in `checkOps`, so standalone mode sees
 * them too. Whether the node exists is checked separately, against the resolved
 * graph.
 */
function checkDisplayValues(display, file, prefix, errors) {
  if (display === undefined || display === null) return;
  const at = `${prefix}display`;
  if (!isMap(display)) {
    fail(errors, file, at, `display is a mapping of icons, titles, option labels, headers and gate kinds; ${describe(display)} is not`);
    return;
  }
  // Closed like every other level: a `heroes` or a misspelt `title` would
  // otherwise pass and simply never be drawn.
  checkKeys(Object.keys(display), DISPLAY_KEYS, { file, prefix: `${at}.`, label: 'a display key' }, errors);
  const icons = display.icons;
  if (icons !== undefined && icons !== null && !isMap(icons)) {
    fail(errors, file, `${at}.icons`,
      `display.icons is a mapping of node id to icon hint; ${describe(icons)} is not`);
  } else {
    for (const [id, hint] of Object.entries(icons ?? {})) {
      const dotted = `${at}.icons.${id}`;
      if (typeof hint !== 'string' || hint === '') {
        fail(errors, file, dotted, `an icon hint is one of ${ICON_HINTS.join(', ')}; ${describe(hint)} is not`, id);
      } else if (!ICON_HINTS.includes(hint)) {
        fail(errors, file, dotted,
          `"${hint}" is not an icon hint; the admitted values are ${ICON_HINTS.join(', ')}`
          + ' — pick the closest one rather than a new name, because a viewer draws only these seven', id);
      }
    }
  }
  const titles = display.titles;
  if (titles !== undefined && titles !== null && !isMap(titles)) {
    fail(errors, file, `${at}.titles`,
      `display.titles is a mapping of node id to title; ${describe(titles)} is not`);
  } else {
    for (const [id, title] of Object.entries(titles ?? {})) {
      if (isTitle(title)) continue;
      fail(errors, file, `${at}.titles.${id}`,
        `a title is a non-empty string on one line; ${typeof title === 'string' ? JSON.stringify(title) : describe(title)} is not`, id);
    }
  }
  const labels = display.option_labels;
  if (labels !== undefined && labels !== null && !isMap(labels)) {
    fail(errors, file, `${at}.option_labels`,
      `display.option_labels is a mapping of gate id to a mapping of option id to label; ${describe(labels)} is not`);
  } else {
    for (const [gate, options] of Object.entries(labels ?? {})) {
      if (!isMap(options)) {
        fail(errors, file, `${at}.option_labels.${gate}`,
          `display.option_labels.${gate} is a mapping of option id to label; ${describe(options)} is not`, gate);
        continue;
      }
      for (const [option, label] of Object.entries(options)) {
        if (isTitle(label)) continue;
        fail(errors, file, `${at}.option_labels.${gate}.${option}`,
          `an option label is a non-empty string on one line; ${typeof label === 'string' ? JSON.stringify(label) : describe(label)} is not`, gate);
      }
    }
  }
  // An option's outcome sentence: one line, 1 to OUTCOME_MAX characters, ending in a full stop, ! or ?.
  const outcomes = display.option_outcomes;
  if (outcomes !== undefined && outcomes !== null && !isMap(outcomes)) {
    fail(errors, file, `${at}.option_outcomes`,
      `display.option_outcomes is a mapping of gate id to a mapping of option id to a sentence; ${describe(outcomes)} is not`);
  } else {
    for (const [gate, options] of Object.entries(outcomes ?? {})) {
      if (!isMap(options)) {
        fail(errors, file, `${at}.option_outcomes.${gate}`,
          `display.option_outcomes.${gate} is a mapping of option id to a sentence; ${describe(options)} is not`, gate);
        continue;
      }
      for (const [option, text] of Object.entries(options)) {
        if (isOutcome(text)) continue;
        fail(errors, file, `${at}.option_outcomes.${gate}.${option}`,
          `an option outcome is one sentence on one line of 1 to ${OUTCOME_MAX} characters, ending in ".", "!" or "?"; `
          + `${typeof text === 'string' ? JSON.stringify(text) : describe(text)} is not`, gate);
      }
    }
  }
  const openings = display.opening_checkpoints;
  if (openings !== undefined && openings !== null && !isMap(openings)) {
    fail(errors, file, `${at}.opening_checkpoints`,
      `display.opening_checkpoints is a mapping of gate id to {headline, reason}; ${describe(openings)} is not`);
  } else {
    for (const [gate, entry] of Object.entries(openings ?? {})) {
      if (isOpening(entry)) continue;
      fail(errors, file, `${at}.opening_checkpoints.${gate}`,
        `an opening checkpoint holds only headline (one line, at most ${OPENING_HEADLINE_MAX} characters) and reason (one line, at most ${OPENING_REASON_MAX} characters); `
        + `${describe(entry)} is not`, gate);
    }
  }
  const subjects = display.subjects;
  if (subjects !== undefined && subjects !== null && !isMap(subjects)) {
    fail(errors, file, `${at}.subjects`,
      `display.subjects is a mapping of gate id to <node>.<artifact key>; ${describe(subjects)} is not`);
  } else {
    for (const [gate, ref] of Object.entries(subjects ?? {})) {
      if (isSubjectRef(ref)) continue;
      fail(errors, file, `${at}.subjects.${gate}`,
        `a subject is a node id and one of its artifact keys joined by a dot (spec-approval's specification.spec); ${typeof ref === 'string' ? JSON.stringify(ref) : describe(ref)} is not`, gate);
    }
  }
  const asks = display.asks;
  if (asks !== undefined && asks !== null && !isMap(asks)) {
    fail(errors, file, `${at}.asks`,
      `display.asks is a mapping of gate id to the question the gate asks in place of its title; ${describe(asks)} is not`);
  } else {
    for (const [gate, ask] of Object.entries(asks ?? {})) {
      if (isRevisedAsk(ask)) continue;
      fail(errors, file, `${at}.asks.${gate}`,
        `an ask is a question on one line that holds no reference; ${typeof ask === 'string' ? JSON.stringify(ask) : describe(ask)} is not`, gate);
    }
  }
  // A part ask is the one question that carries a value of the run: the name
  // of the part it builds, and nothing else, which would reach the person as typed.
  const partAsks = display.part_asks;
  if (partAsks !== undefined && partAsks !== null && !isMap(partAsks)) {
    fail(errors, file, `${at}.part_asks`,
      `display.part_asks is a mapping of gate id to the question asked of a run given a part; ${describe(partAsks)} is not`);
  } else {
    for (const [gate, ask] of Object.entries(partAsks ?? {})) {
      if (isPartAsk(ask)) continue;
      fail(errors, file, `${at}.part_asks.${gate}`,
        `a part ask is a question on one line that names the part as ${PART_REFERENCE} and holds no other reference; `
        + `${typeof ask === 'string' ? JSON.stringify(ask) : describe(ask)} is not`, gate);
    }
  }
  const revisedAsks = display.revised_asks;
  if (revisedAsks !== undefined && revisedAsks !== null && !isMap(revisedAsks)) {
    fail(errors, file, `${at}.revised_asks`,
      `display.revised_asks is a mapping of gate id to the question asked again after a change; ${describe(revisedAsks)} is not`);
  } else {
    for (const [gate, ask] of Object.entries(revisedAsks ?? {})) {
      if (isRevisedAsk(ask)) continue;
      fail(errors, file, `${at}.revised_asks.${gate}`,
        `a revised ask is a question on one line that holds no reference; ${typeof ask === 'string' ? JSON.stringify(ask) : describe(ask)} is not`, gate);
    }
  }
  const kinds = display.gate_kinds;
  if (kinds !== undefined && kinds !== null && !isMap(kinds)) {
    fail(errors, file, `${at}.gate_kinds`,
      `display.gate_kinds is a mapping of gate id to gate kind; ${describe(kinds)} is not`);
  } else {
    for (const [gate, kind] of Object.entries(kinds ?? {})) {
      const dotted = `${at}.gate_kinds.${gate}`;
      if (typeof kind !== 'string' || kind === '') {
        fail(errors, file, dotted, `a gate kind is one of ${GATE_KINDS.join(', ')}; ${describe(kind)} is not`, gate);
      } else if (!GATE_KINDS.includes(kind)) {
        fail(errors, file, dotted,
          `"${kind}" is not a gate kind; the admitted values are ${GATE_KINDS.join(', ')}`
          + ' — leave the gate out when none fits rather than a new name, because a reader routes and labels by these alone', gate);
      }
    }
  }
  // The main result: an ordered list of `<node>` or `<node>.<artifact key>`,
  // none twice. Errors, for the reason a companion list's are: the merge drops a
  // malformed list whole, and the dashboard would then highlight nothing.
  const results = display.main_result;
  if (results !== undefined && results !== null) {
    if (!Array.isArray(results)) {
      fail(errors, file, `${at}.main_result`,
        `display.main_result is a list of node ids or node.artifact references, the first written one the run's main result; ${describe(results)} is not`);
    } else {
      const seen = new Set();
      for (const [index, ref] of results.entries()) {
        if (!isResultRef(ref)) {
          fail(errors, file, `${at}.main_result.${index}`,
            `a main result is a node id or a node id and one of its artifact keys joined by a dot (verification.report); ${typeof ref === 'string' ? JSON.stringify(ref) : describe(ref)} is not`);
        } else if (seen.has(ref)) {
          fail(errors, file, `${at}.main_result.${index}`, `"${ref}" is listed twice; name each page once`);
        }
        seen.add(ref);
      }
    }
  }
  const headers = display.headers;
  if (headers !== undefined && headers !== null && !isMap(headers)) {
    fail(errors, file, `${at}.headers`,
      `display.headers is a mapping of gate id to header; ${describe(headers)} is not`);
    return;
  }
  for (const [gate, header] of Object.entries(headers ?? {})) {
    if (isHeader(header)) continue;
    fail(errors, file, `${at}.headers.${gate}`,
      `a header is a non-empty string on one line of at most ${HEADER_MAX} characters, the width of a picker's chip; `
      + `${typeof header === 'string' ? JSON.stringify(header) : describe(header)} is not`, gate);
  }
}

/**
 * **An entry naming a node the graph does not declare warns rather than
 * errors**, unlike the equivalent miss under `outputs:`. The grounds differ: an
 * exposed output is load-bearing — a parent reads it — whereas a hint or a title
 * for an absent node is unread data, and the commonest way a node goes absent is
 * an overlay or a profile legitimately disabling it. A base that could not carry
 * a title for an optional phase would be unfixably invalid under every overlay
 * that trims that phase, which is the same trap `checkOutputs` documents and the
 * same escape from it.
 */
function checkDisplayNodes({ prefix, block }, nodes, warnings) {
  if (!isMap(block)) return;
  for (const [key, warn] of [['icons', WARN.iconUnknownNode], ['titles', WARN.titleUnknownNode]]) {
    if (!isMap(block[key])) continue;
    for (const id of Object.keys(block[key])) {
      if (!nodes.has(id)) warnings.push(warn(`${prefix}display.${key}.${id}`, id));
    }
  }
  // Labels and headers belong to gates, so a node that is not one is as absent
  // as a node the graph does not declare; an option the gate does not offer is
  // a label nobody will ever see.
  const gateOf = id => (nodes.get(id)?.type === 'gate' ? nodes.get(id) : null);
  if (isMap(block.option_labels)) {
    for (const [gate, options] of Object.entries(block.option_labels)) {
      const node = gateOf(gate);
      if (!node) {
        warnings.push(WARN.labelUnknownNode(`${prefix}display.option_labels.${gate}`, gate));
        continue;
      }
      if (!isMap(options) || !isMap(node.options)) continue;
      for (const option of Object.keys(options)) {
        if (!Object.hasOwn(node.options, option)) {
          warnings.push(WARN.labelUnknownOption(`${prefix}display.option_labels.${gate}.${option}`, gate));
        }
      }
    }
  }
  if (isMap(block.option_outcomes)) {
    for (const [gate, options] of Object.entries(block.option_outcomes)) {
      const node = gateOf(gate);
      if (!node) {
        warnings.push(WARN.outcomeUnknownNode(`${prefix}display.option_outcomes.${gate}`, gate));
        continue;
      }
      if (!isMap(options) || !isMap(node.options)) continue;
      for (const option of Object.keys(options)) {
        if (!Object.hasOwn(node.options, option)) {
          warnings.push(WARN.outcomeUnknownOption(`${prefix}display.option_outcomes.${gate}.${option}`, gate));
        }
      }
    }
  }
  if (isMap(block.opening_checkpoints)) {
    for (const [gate, entry] of Object.entries(block.opening_checkpoints)) {
      const node = gateOf(gate);
      if (!node || !isOpening(entry)) continue;
      const needs = Array.isArray(node.needs) ? node.needs : [];
      // A step is any node but a gate: a gate that waits on gates alone closes nothing.
      if (needs.some(id => nodes.has(id) && nodes.get(id)?.type !== 'gate')) {
        warnings.push(WARN.openingClosesSteps(`${prefix}display.opening_checkpoints.${gate}`, gate));
      }
    }
  }
  if (isMap(block.subjects)) {
    for (const [gate, ref] of Object.entries(block.subjects)) {
      if (!isSubjectRef(ref) || !gateOf(gate)) continue;
      const { node, key } = resultRefParts(ref);
      const at = `${prefix}display.subjects.${gate}`;
      if (!nodes.has(node)) {
        warnings.push(WARN.subjectUnknownNode(at, node));
        continue;
      }
      const outputs = nodes.get(node)?.outputs;
      const artifacts = isMap(outputs) && isMap(outputs.artifacts) ? outputs.artifacts : {};
      if (!Object.hasOwn(artifacts, key)) warnings.push(WARN.subjectUnknownArtifact(at, node));
    }
  }
  if (isMap(block.headers)) {
    for (const gate of Object.keys(block.headers)) {
      if (!gateOf(gate)) warnings.push(WARN.headerUnknownNode(`${prefix}display.headers.${gate}`, gate));
    }
  }
  if (isMap(block.asks)) {
    for (const gate of Object.keys(block.asks)) {
      if (!gateOf(gate)) warnings.push(WARN.askUnknownNode(`${prefix}display.asks.${gate}`, gate));
    }
  }
  if (isMap(block.part_asks)) {
    for (const gate of Object.keys(block.part_asks)) {
      if (!gateOf(gate)) warnings.push(WARN.partAskUnknownNode(`${prefix}display.part_asks.${gate}`, gate));
    }
  }
  if (isMap(block.revised_asks)) {
    for (const gate of Object.keys(block.revised_asks)) {
      const node = gateOf(gate);
      const at = `${prefix}display.revised_asks.${gate}`;
      if (!node) warnings.push(WARN.revisedAskUnknownNode(at, gate));
      else if (!Object.values(isMap(node.options) ? node.options : {}).some(option => isMap(option) && option.effect === 'revise')) warnings.push(WARN.revisedAskNoRevise(at, gate));
    }
  }
}

/**
 * A main result reference against the resolved graph: a node the graph does
 * not declare, or an artifact key the node does not declare, warns, as a title
 * for an absent node does — the list falls through to its next entry, so a
 * miss costs a highlight and never a run. A node an overlay's or the selected
 * profile's `disable` removed is passed over in silence, for the reason
 * `checkCompanionNodes` gives.
 */
function checkResultNodes({ prefix, block }, nodes, removed, warnings) {
  if (!isMap(block) || !Array.isArray(block.main_result)) return;
  for (const [index, ref] of block.main_result.entries()) {
    if (!isResultRef(ref)) continue;
    const at = `${prefix}display.main_result.${index}`;
    const { node, key } = resultRefParts(ref);
    if (!nodes.has(node)) {
      if (!removed.has(node)) warnings.push(WARN.resultUnknownNode(at, node));
      continue;
    }
    if (key === null) continue;
    const outputs = nodes.get(node)?.outputs;
    const artifacts = isMap(outputs) && isMap(outputs.artifacts) ? outputs.artifacts : {};
    if (!Object.hasOwn(artifacts, key)) warnings.push(WARN.resultUnknownArtifact(at, node));
  }
}

/**
 * A gate kind against the resolved graph: a key that names no node, or a node
 * that is not a gate, is an **error**, where every other display entry for an
 * absent node warns. The grounds differ: a title for a missing node is unread
 * data, while a kind is what a reader outside the run places a checkpoint by,
 * so one that names no gate is a checkpoint the author believes is placed and
 * is not. A gate an overlay's or the selected profile's `disable` removed is
 * passed over in silence, for the reason `checkCompanionNodes` gives: a base
 * that declares a kind for an optional gate stays clean under every overlay
 * that trims it. The error names the file whose block carries the key.
 */
function checkGateKindNodes({ file, prefix, block }, nodes, removed, errors) {
  if (!isMap(block)) return;
  for (const [key, what] of [['gate_kinds', 'a kind'], ['opening_checkpoints', 'an opening checkpoint'], ['subjects', 'a subject']]) {
    if (!isMap(block[key])) continue;
    for (const gate of Object.keys(block[key])) {
      const dotted = `${prefix}display.${key}.${gate}`;
      if (!nodes.has(gate)) {
        if (!removed.has(gate)) fail(errors, file, dotted,
          `${key} names "${gate}", which no node declares; ${what} belongs to a gate of this definition`, gate);
      } else if (nodes.get(gate)?.type !== 'gate') {
        fail(errors, file, dotted, `${key} names "${gate}", which is not a gate; only a gate has ${what}`, gate);
      }
    }
  }
}

/**
 * A part ask names the run's part, so the definition declares the input that
 * carries it: without one no run could ever be asked the question.
 */
function checkPartInput({ prefix, block }, inputs, file, errors) {
  if (!isMap(block) || !isMap(block.part_asks) || !Object.keys(block.part_asks).length) return;
  if (isMap(inputs) && isMap(inputs.part) && inputs.part.type === 'string') return;
  fail(errors, file, `${prefix}display.part_asks`,
    'part_asks words a question for a run given a part, and this definition declares no string input named part: declare part: {type: string, required: false} under inputs');
}

/**
 * The `html_companions:` block on its own: a mapping of node id to a list of
 * that node's artifact keys, each named once. Errors, unlike the node checks
 * below, because every one of them is a mistake in the file in hand — a list
 * written as a string, a key misspelt into a sentence — and the merge
 * (`companionsOf`) drops a malformed list whole, so a page the author meant to
 * owe would otherwise be owed by nobody without a word.
 *
 * Checked per block, like `display:` — the base's in `checkGraph`, an overlay's
 * and each of its profiles' in `checkOps`, so standalone mode sees them too.
 */
function checkCompanionValues(block, file, prefix, errors) {
  if (block === undefined) return;
  const at = `${prefix}html_companions`;
  if (!isMap(block)) {
    fail(errors, file, at,
      `html_companions is a mapping of node id to a list of artifact keys; ${describe(block)} is not`, null);
    return;
  }
  for (const [id, keys] of Object.entries(block)) {
    const dotted = `${at}.${id}`;
    if (!NODE_ID.test(id)) fail(errors, file, dotted, `"${id}" is not a node id`, id);
    if (!Array.isArray(keys)) {
      fail(errors, file, dotted, `html_companions.${id} is a list of the node's artifact keys; ${describe(keys)} is not`, id);
      continue;
    }
    const seen = new Set();
    for (const [index, key] of keys.entries()) {
      if (!isArtifactKey(key)) {
        fail(errors, file, `${dotted}.${index}`,
          `an artifact key is the name the node declares under outputs.artifacts; `
          + `${typeof key === 'string' ? JSON.stringify(key) : describe(key)} is not`, id);
        continue;
      }
      if (seen.has(key)) fail(errors, file, dotted, `html_companions.${id} names ${key} twice`, id);
      seen.add(key);
    }
  }
}

/**
 * The block against the resolved graph: a node it does not carry, an artifact
 * key the node does not declare, and a declared path that is not markdown each
 * **warn**. The run owes nothing for any of them — `owedCompanions` skips all
 * three — so nothing breaks; but each is a page the author expected and will
 * never get, which is worth saying.
 *
 * A node an overlay's or the selected profile's `disable` removed is skipped
 * in silence, for the reason `checkDisplayNodes` gives: a base that names a
 * companion for an optional phase must stay clean under every overlay that
 * trims that phase.
 */
function checkCompanionNodes({ prefix, block }, nodes, removed, warnings) {
  if (!isMap(block)) return;
  for (const [id, keys] of Object.entries(block)) {
    const at = `${prefix}html_companions.${id}`;
    if (!nodes.has(id)) {
      if (!removed.has(id)) warnings.push(WARN.companionUnknownNode(at, id));
      continue;
    }
    if (!Array.isArray(keys)) continue;
    const outputs = nodes.get(id)?.outputs;
    const artifacts = isMap(outputs) && isMap(outputs.artifacts) ? outputs.artifacts : {};
    for (const [index, key] of keys.entries()) {
      if (!isArtifactKey(key)) continue;
      if (!Object.hasOwn(artifacts, key)) warnings.push(WARN.companionUnknownArtifact(`${at}.${index}`, id));
      else if (!isMarkdown(artifacts[key])) warnings.push(WARN.companionNotMarkdown(`${at}.${index}`, id));
    }
  }
}

/**
 * The `document_kinds:` block on its own: a mapping of step id to a mapping of
 * artifact key to a kind of `DOCUMENT_KINDS`. Errors, as `html_companions:`'s
 * are, because the merge drops a malformed entry whole and a document the
 * author meant to have checked would otherwise be checked by nobody. `{}` is
 * the one empty entry and clears a step. Checked per block, in `checkGraph`
 * for the base and in `checkOps` for each overlay and profile.
 */
function checkKindValues(block, file, prefix, errors) {
  if (block === undefined) return;
  const at = `${prefix}document_kinds`;
  if (!isMap(block)) {
    fail(errors, file, at,
      `document_kinds is a mapping of step id to a mapping of artifact key to a kind; ${describe(block)} is not`, null);
    return;
  }
  for (const [id, entry] of Object.entries(block)) {
    const dotted = `${at}.${id}`;
    if (!NODE_ID.test(id)) fail(errors, file, dotted, `"${id}" is not a node id`, id);
    if (!isMap(entry)) {
      fail(errors, file, dotted, `document_kinds.${id} is a mapping of the step's artifact keys to a kind; ${describe(entry)} is not`, id);
      continue;
    }
    for (const [key, kind] of Object.entries(entry)) {
      if (!isArtifactKey(key)) {
        fail(errors, file, `${dotted}.${key}`,
          `an artifact key is the name the step declares under outputs.artifacts; ${JSON.stringify(key)} is not`, id);
      }
      if (!DOCUMENT_KINDS.includes(kind)) {
        fail(errors, file, `${dotted}.${key}`,
          `a document's kind is ${DOCUMENT_KINDS.join(' or ')}; ${typeof kind === 'string' ? JSON.stringify(kind) : describe(kind)} is not`, id);
      }
    }
  }
}

/**
 * The block against the resolved graph: a step it does not carry, an artifact
 * key the step does not declare and a declared path that is not markdown each
 * **warn**; nothing is checked for any of them. A step an overlay's or the
 * profile's `disable` removed is skipped in silence, as in `checkCompanionNodes`.
 */
function checkKindNodes({ prefix, block }, nodes, removed, warnings) {
  if (!isMap(block)) return;
  for (const [id, entry] of Object.entries(block)) {
    const at = `${prefix}document_kinds.${id}`;
    if (!nodes.has(id)) {
      if (!removed.has(id)) warnings.push(WARN.documentKindUnknownNode(at, id));
      continue;
    }
    if (!isMap(entry)) continue;
    const outputs = nodes.get(id)?.outputs;
    const artifacts = isMap(outputs) && isMap(outputs.artifacts) ? outputs.artifacts : {};
    for (const key of Object.keys(entry)) {
      if (!isArtifactKey(key)) continue;
      if (!Object.hasOwn(artifacts, key)) warnings.push(WARN.documentKindUnknownArtifact(`${at}.${key}`, id));
      else if (!isMarkdown(artifacts[key])) warnings.push(WARN.documentKindNotMarkdown(`${at}.${key}`, id));
    }
  }
}

/**
 * The `brief:` block on its own: a mapping of node id to an entry of
 * `BRIEF_KEYS`, each value of its key's shape (`briefValueProblems`). Errors,
 * for the reason `checkCompanionValues` gives: each is a mistake in the file in
 * hand, and the merge (`briefOf`) drops a malformed value, so a budget or a
 * default the author wrote would otherwise vanish from the brief without a word.
 *
 * `null` is a removal — an entry set to null drops the node's entry, a key set
 * to null drops that key — which only a layer over another can mean. In an
 * overlay or a profile (`layered`) it is accepted; in a definition there is
 * nothing beneath it to remove, so it is an error there.
 *
 * Checked per block, like `html_companions:` — the base's in `checkGraph`, an
 * overlay's and each of its profiles' in `checkOps`.
 */
function checkBriefValues(block, file, prefix, errors, { layered }) {
  if (block === undefined) return;
  const at = `${prefix}brief`;
  if (!isMap(block)) {
    fail(errors, file, at, `brief is a mapping of node id to the node's brief entry; ${describe(block)} is not`, null);
    return;
  }
  for (const [id, entry] of Object.entries(block)) {
    const dotted = `${at}.${id}`;
    if (!NODE_ID.test(id)) fail(errors, file, dotted, `"${id}" is not a node id`, id);
    if (entry === null && layered) continue;
    if (!isMap(entry)) {
      fail(errors, file, dotted,
        `brief.${id} is a mapping of brief keys (${BRIEF_KEYS.join(', ')}); ${describe(entry)} is not`, id);
      continue;
    }
    checkKeys(Object.keys(entry), BRIEF_KEYS, { file, prefix: `${dotted}.`, label: 'a brief key', node: id }, errors);
    for (const key of BRIEF_KEYS) {
      if (!Object.hasOwn(entry, key)) continue;
      if (entry[key] === null) {
        if (!layered) fail(errors, file, `${dotted}.${key}`,
          'null removes a key an earlier layer set, which only an overlay or a profile has; leave the key out instead', id);
        continue;
      }
      for (const problem of briefValueProblems(key, entry[key])) {
        fail(errors, file, `${dotted}.${key}${problem.at}`, problem.message, id);
      }
    }
  }
}

/**
 * What is wrong with one brief value, as `{at, message}` rows where `at` is
 * the path below the key ('' for the value itself); empty when the value is of
 * its key's shape. The validator locates each row; the merge takes a value
 * only when there is none.
 */
export function briefValueProblems(key, value) {
  const problems = [];
  const report = (at, message) => problems.push({ at, message });
  const shown = item => (typeof item === 'string' ? JSON.stringify(item) : describe(item));
  // `summary_keys` is retired: any value is accepted, and only warned.
  if (key === 'absent') {
    if (!isMap(value)) {
      report('', `absent is a mapping of artifact key to the one-line reason the node may leave it unwritten; ${shown(value)} is not`);
      return problems;
    }
    for (const [artifact, reason] of Object.entries(value)) {
      if (!isOneLine(reason)) report(`.${artifact}`, `an absence's reason is one line of plain text; ${shown(reason)} is not`);
    }
  } else if (key === 'budget') {
    if (!Number.isInteger(value) || value < 1 || value > BUDGET_MAX) {
      report('', `budget is a whole number from 1 to ${BUDGET_MAX}, the recovery attempts the node may make; ${shown(value)} is not`);
    }
  } else if (key === 'recommends') {
    if (!isMap(value)) {
      report('', `recommends is a mapping of with: key to (value → continue option); ${shown(value)} is not`);
      return problems;
    }
    for (const [input, choices] of Object.entries(value)) {
      if (!isMap(choices)) {
        report(`.${input}`, `recommends.${input} is a mapping of input value to the option it recommends; ${shown(choices)} is not`);
        continue;
      }
      for (const [answer, option] of Object.entries(choices)) {
        if (typeof option !== 'string' || !OPTION_ID.test(option)) {
          report(`.${input}.${answer}`, `a recommended option is a gate option id; ${shown(option)} is not`);
        }
      }
    }
  } else if (key === 'delegates') {
    // A list holds on every host; a map gives each host its own set, and a
    // host it leaves out declares nothing there (`delegatesFor`).
    if (isMap(value)) {
      const hosts = Object.keys(value);
      if (hosts.length === 0) {
        report('', `delegates per host is a mapping of host (${HOSTS.join(', ')}) to the agents the step dispatches there; an empty mapping names none`);
        return problems;
      }
      for (const host of hosts) {
        if (!HOSTS.includes(host)) report(`.${host}`, `"${host}" is not a host: name ${hostsText()}`);
        else delegateSetProblems(value[host], `.${host}`, report, shown);
      }
      return problems;
    }
    delegateSetProblems(value, '', report, shown);
  } else if (key === 'context') {
    if (!Array.isArray(value) || value.length === 0) {
      report('', `context is a list of the context keys the step records; ${shown(value)} is not`);
      return problems;
    }
    value.forEach((declared, index) => {
      if (contextKeyOf(declared) === null) {
        report(`[${index}]`, `a context key is a key of the run's own context block, or one of a shared block written <block>.<key> (${SHARED_BLOCKS.join(', ')}); ${shown(declared)} is not`);
      } else if (value.indexOf(declared) !== index) {
        report(`[${index}]`, `${shown(declared)} is listed twice`);
      }
    });
  }
  return problems;
}

/**
 * One set of delegates — the list, or one host's list in the per-host map:
 * each an agent name, a plugin name and a colon before one, or a built-in
 * agent type (`BUILT_IN_AGENTS`), each once.
 */
function delegateSetProblems(value, at, report, shown) {
  if (!Array.isArray(value) || value.length === 0) {
    report(at, `delegates is a list of the agents the step dispatches, each written as agent: names one or as a built-in agent type (${BUILT_IN_AGENTS.join(', ')}); ${shown(value)} is not`);
    return;
  }
  const seen = new Set();
  value.forEach((agent, index) => {
    if (typeof agent !== 'string' || !(TARGET_REF.test(agent) || BUILT_IN_AGENTS.includes(agent))) {
      report(`${at}[${index}]`, `a delegate is an agent name, or one plugin name and a colon before it, or a built-in agent type; ${shown(agent)} is not`);
    } else if (seen.has(agent)) {
      report(`${at}[${index}]`, `${shown(agent)} is listed twice`);
    } else {
      seen.add(agent);
    }
  });
}

/** A non-empty string with no line break or tab. */
function isOneLine(value) {
  return typeof value === 'string' && value.trim() !== '' && !/[\r\n\t]/.test(value);
}

/**
 * The nodes a gate closes: its needs, in order, where a need that is itself a
 * gate is replaced by that gate's own needs, recursively — the nodes that have
 * just finished when the gate is asked, and so the nodes that feed it. `needs`
 * and `isGate` take a node id and read whatever record the caller holds: the
 * resolved graph here, the frozen node lines first in `gate-brief`'s
 * `closingCandidates`. One rule for both, so the validator and `node-brief`
 * agree on which gate a step feeds. `visited` is every id the walk reached,
 * the gate's own included.
 */
export function closedBy(gate, needs, isGate) {
  const direct = [];
  const visited = new Set([gate]);
  const visit = id => {
    for (const need of needs(id)) {
      if (visited.has(need)) continue;
      visited.add(need);
      if (isGate(need)) visit(need);
      else direct.push(need);
    }
  };
  visit(gate);
  return { direct, visited };
}

/**
 * The block against the resolved graph. A node the graph does not carry, an
 * `absent` key the node does not declare, a `recommends` key that is not one of
 * its `with:` keys and a recommended option that is not a continue option of a
 * gate the node feeds (`closedBy`, the rule `node-brief`'s `feeds:` lines use)
 * and `delegates` on a node that is not a `direct:` step — an `agent:` or a
 * `skill:` step already names what it dispatches — each **warn**: the brief
 * prints nothing for that item, and the writer holds nobody to it,
 * so nothing breaks, but the author meant something that will never be shown.
 * So does a `context` key of a shared block the engine does not know; one of
 * the run's own block is the project's to name, and its closing patch shows it
 * with a plain placeholder.
 * A `summary_keys` key warns as retired, in every layer and profile block; an
 * overlay's `null` removal of it does not.
 *
 * A node an overlay's or the selected profile's `disable` removed is skipped in
 * silence, for the reason `checkCompanionNodes` gives — except for the retired
 * `summary_keys` warning, which applies even to a removed node.
 */
function checkBriefNodes({ prefix, block }, nodes, removed, warnings) {
  if (!isMap(block)) return;
  for (const [id, entry] of Object.entries(block)) {
    const at = `${prefix}brief.${id}`;
    if (entry === null) continue;
    if (isMap(entry) && Object.hasOwn(entry, 'summary_keys') && entry.summary_keys !== null) {
      warnings.push(WARN.briefRetiredKey(`${at}.summary_keys`, id));
    }
    if (!nodes.has(id)) {
      if (!removed.has(id)) warnings.push(WARN.briefUnknownNode(at, id));
      continue;
    }
    if (!isMap(entry)) continue;
    const node = nodes.get(id);
    if ((Array.isArray(entry.delegates) || isMap(entry.delegates)) && !(typeof node.uses === 'string' && node.uses.startsWith('direct:'))) {
      warnings.push(WARN.briefDelegatesNotDirect(`${at}.delegates`, id));
    }
    if (Array.isArray(entry.context)) {
      for (const declared of entry.context) {
        const held = contextKeyOf(declared);
        if (held !== null && held.block !== null && !knownContextKey(declared)) warnings.push(WARN.briefUnknownContextKey(`${at}.context.${declared}`, id));
      }
    }
    if (isMap(entry.absent)) {
      const artifacts = isMap(node.outputs) && isMap(node.outputs.artifacts) ? node.outputs.artifacts : {};
      for (const key of Object.keys(entry.absent)) {
        if (!Object.hasOwn(artifacts, key)) warnings.push(WARN.briefUnknownArtifact(`${at}.absent.${key}`, id));
      }
    }
    if (isMap(entry.recommends)) {
      const inputs = isMap(node.with) ? node.with : {};
      const continues = new Set();
      const isGate = each => nodes.get(each)?.type === 'gate';
      for (const [gateId, gate] of nodes) {
        if (gate.type !== 'gate' || !isMap(gate.options)) continue;
        if (!closedBy(gateId, each => needsOf(nodes.get(each)), isGate).direct.includes(id)) continue;
        for (const [option, authored] of Object.entries(gate.options)) {
          if (optionEffect(authored) === 'continue') continues.add(option);
        }
      }
      for (const [input, choices] of Object.entries(entry.recommends)) {
        if (!Object.hasOwn(inputs, input)) {
          warnings.push(WARN.briefUnknownInput(`${at}.recommends.${input}`, id));
          continue;
        }
        if (!isMap(choices)) continue;
        for (const [answer, option] of Object.entries(choices)) {
          if (!continues.has(option)) warnings.push(WARN.briefUnknownOption(`${at}.recommends.${input}.${answer}`, id));
        }
      }
    }
  }
}

/**
 * The top level of a version 1 definition: `DEFINITION_KEYS` and nothing else.
 *
 * `profiles:` gets its own message rather than the generic one, because it is
 * a real grammar key in the wrong file: profiles are selected out of an
 * overlay, and a definition's own block was never applied — while a
 * `--profile` naming one of its entries used to be recorded as though it had
 * been.
 */
function checkDefinition(definition, errors) {
  const doc = definition?.doc;
  if (!isMap(doc)) return;
  const file = definition.file;
  const keys = Object.keys(doc).filter((key) => key !== 'profiles');
  checkKeys(keys, DEFINITION_KEYS, { file, prefix: '', label: 'a definition key' }, errors);
  if (doc.profiles !== undefined) {
    fail(errors, file, 'profiles',
      'profiles belong to an overlay, never to a definition, and a definition\'s own are never applied; '
      + 'move them into the overlay beside it (<name>.overlay.yml)', null);
  }

  // The name a run is looked up, stored and resumed under, so it is held to
  // the same closed set a `workflow:` target is.
  if (isPresent(doc.name) && (typeof doc.name !== 'string' || !TARGET_NAME.test(doc.name))) {
    fail(errors, file, 'name',
      `the workflow name ${describe(doc.name)} is outside the closed character set: lower-case letters, digits and dashes, `
      + 'starting with a letter — a workflow is looked up and its runs are stored under this name', null);
  }
  // A newer whole-number version never reaches this check: it degrades before
  // any v1 rule is read. What does reach it and is not 1 is a misspelling of
  // this grammar's version, and it used to switch every check off in silence.
  if (isPresent(doc.version) && doc.version !== KNOWN_VERSION && !isNewerVersion(doc.version)) {
    const written = typeof doc.version === 'string' ? `the string "${doc.version}"` : describe(doc.version);
    fail(errors, file, 'version',
      `this grammar is version ${KNOWN_VERSION}, written as the bare number; ${written} is not a version`, null);
  }
  if (isPresent(doc.inputs) && !isMap(doc.inputs)) {
    fail(errors, file, 'inputs', `inputs is a mapping of input name to its declaration; ${describe(doc.inputs)} is not`, null);
  }
  // What the workflow is for, read by whoever offers it to an operator and
  // never by a run: outside the hash, like `name` and `display:`. One paragraph
  // on one line, because it is quoted into a one-line listing and a router's
  // prompt, where a line break would end it early.
  if (isPresent(doc.description)
    && (typeof doc.description !== 'string' || doc.description.trim() === '' || /[\n\r\t]/.test(doc.description))) {
    fail(errors, file, 'description',
      `description is one paragraph of plain text saying what the workflow is for and when to use it, on one line; `
      + `${typeof doc.description === 'string' ? (doc.description.trim() === '' ? 'an empty string' : 'text with a line break or a tab') : describe(doc.description)} is not`, null);
  }
  // Read by the freeze, which refuses a chain-only workflow started from the
  // terminal before it writes anything, and by no node: outside the hash, like
  // `description`.
  if (isPresent(doc.chain_only) && typeof doc.chain_only !== 'boolean') {
    fail(errors, file, 'chain_only',
      `chain_only is true or false, saying whether the workflow runs only as a step of a chain; ${describe(doc.chain_only)} is not`, null);
  }
  // Read by whoever needs to know what the workflow does, and by no node:
  // outside the hash, like `description`. An explicit null is refused rather
  // than read as the default, since it says nothing an absent key would not.
  if (doc.changes_code !== undefined && typeof doc.changes_code !== 'boolean') {
    fail(errors, file, 'changes_code',
      `changes_code is true or false, saying whether the workflow changes the project's code; ${describe(doc.changes_code)} is not`, null);
  }
  checkDefaultContinue(doc, file, errors);
}

/**
 * The definition's lists of gates. `auto_continue` holds the gates the
 * workflow continues by itself when the step they close ended clean, each
 * recorded `by: workflow`; `driven_auto_continue` the same, under a driver only;
 * `always_ask` the gates no list may continue, a project's config included.
 * Each entry is a gate of this definition, none twice. A gate of either
 * continue list is in neither the other nor `always_ask`, and has no marking
 * continue (`listableGate`); a gate with several continues is taken only on a
 * closing step's recommendation (`listedContinueOf`). Read by the freeze,
 * outside the hash: a project's config can ask such a gate again (`ask`), so
 * it is no graph data.
 */
function checkDefaultContinue(doc, file, errors) {
  const nodes = isMap(doc.nodes) ? doc.nodes : {};
  const lists = {};
  for (const key of ['auto_continue', 'driven_auto_continue', 'always_ask']) {
    if (doc[key] === undefined) continue;
    if (!Array.isArray(doc[key])) {
      fail(errors, file, key, `${key} is a list of gate ids; ${describe(doc[key])} is not`, null);
      continue;
    }
    lists[key] = new Map();
    const seen = new Set();
    doc[key].forEach((id, index) => {
      const at = `${key}.${index}`;
      if (typeof id !== 'string' || id.trim() === '') {
        fail(errors, file, at, `a gate id is expected, not ${describe(id)}`, null);
        return;
      }
      if (seen.has(id)) {
        fail(errors, file, at, `${id} is listed twice`, null);
        return;
      }
      seen.add(id);
      const node = Object.hasOwn(nodes, id) ? nodes[id] : null;
      if (!isMap(node)) fail(errors, file, at, `no node ${id} is declared`, null);
      else if (node.type !== 'gate') {
        fail(errors, file, at, `${id} is a step, not a gate; only a gate is ${key === 'always_ask' ? 'asked' : 'continued by itself'}`, null);
      } else lists[key].set(id, at);
    });
  }
  const alwaysAsk = [...(lists.always_ask?.keys() ?? [])];
  for (const key of ['auto_continue', 'driven_auto_continue']) {
    for (const [id, at] of lists[key] ?? []) {
      if (key === 'driven_auto_continue' && lists.auto_continue?.has(id)) {
        fail(errors, file, at, `${id} is listed under both auto_continue and driven_auto_continue; list it once`, null);
      } else if (alwaysAsk.includes(id)) {
        fail(errors, file, at, `${id} is in always_ask, so the workflow always asks it; it is never continued by itself`, null);
      } else if (markingContinueOf(nodes[id]) !== null) {
        fail(errors, file, at, `${id} has a continue that takes a mark, which only a person or a driver gives; it is never continued by itself`, null);
      }
    }
  }
}

/**
 * `changes_code:` in an overlay or a profile: `true` or nothing. An overlay can
 * add work that changes code, so it may say so; it cannot show that the work it
 * leaves behind changes none, so it may not take the base's word back.
 */
function checkRaisedChangesCode(ops, file, prefix, errors) {
  const value = ops.changes_code;
  if (value === undefined || value === true) return;
  fail(errors, file, `${prefix}changes_code`, value === false
    ? 'an overlay or a profile may set changes_code to true and never to false; a workflow that no longer changes code is an eject of its own'
    : `changes_code is true here, saying the overlay makes the workflow change the project's code; ${describe(value)} is not`, null);
}

/**
 * Whether the workflow declares that it changes code, over the same layers a
 * run folds: the base's word, raised by any overlay and by the selected
 * profile. A value that is not `true` counts for nothing here; `validate` is
 * where it is reported. Never throws on a malformed document.
 */
export function changesCodeOf({ definition, overlays = [], profile = null }) {
  if (definition?.doc?.changes_code === true) return true;
  return overlays.some(overlay => overlay?.doc?.changes_code === true
    || selectedProfile(overlay, profile)?.changes_code === true);
}

function isPresent(value) {
  return value !== undefined && value !== null;
}

function checkGraph(graph, errors, warnings, resolved = [], project = null, { reread = false } = {}) {
  const { file, inputs, outputs, displays, companions, kinds, briefs, nodes, origins, removed } = graph;

  checkInputs(inputs, file, errors);
  checkOutputs(outputs, nodes, file, errors, removed, warnings);
  checkDisplayValues(displays[0].block, file, '', errors);
  for (const display of displays) checkDisplayNodes(display, nodes, warnings);
  for (const display of displays) checkResultNodes(display, nodes, removed, warnings);
  for (const display of displays) checkPartInput(display, inputs, file, errors);
  // Only an author acts on a kind that names no gate: a frozen run's re-read leaves it out.
  if (!reread) for (const display of displays) checkGateKindNodes(display, nodes, removed, errors);
  checkCompanionValues(companions[0].block, file, '', errors);
  for (const block of companions) checkCompanionNodes(block, nodes, removed, warnings);
  checkKindValues(kinds[0].block, file, '', errors);
  for (const block of kinds) checkKindNodes(block, nodes, removed, warnings);
  checkBriefValues(briefs[0].block, file, '', errors, { layered: false });
  for (const block of briefs) checkBriefNodes(block, nodes, removed, warnings);
  const stageFail = (at, dotted, message) => fail(errors, at, dotted, message, null);
  for (const layer of graph.stages) checkStageBlock(layer, stageFail);
  const stages = foldStages(graph.stages);
  checkStageGraph(stages, { nodes, removed, inputs }, stageFail);

  for (const id of nodes.keys()) {
    if (!NODE_ID.test(id)) fail(errors, file, 'nodes',
      `the node id "${id}" is outside the closed character set: lower-case letters, digits and dashes, `
      + 'starting with a letter, at least two characters and at most forty-one', id);
  }

  // One read per child definition per pass, however many nodes name it.
  const children = new Map();
  for (const [id, node] of nodes) {
    const at = `nodes.${id}`;
    const origin = origins.get(id) ?? file;
    if (node.needs !== undefined && !Array.isArray(node.needs)) {
      fail(errors, origin, `${at}.needs`, 'needs must be a sequence of node ids', id);
    }
    for (const [index, need] of needsOf(node).entries()) {
      if (!nodes.has(need)) fail(errors, origin, `${at}.needs.${index}`, `needs names "${need}", which no node declares`, id);
    }
    // A node whose origin is not the definition was added by an overlay, and
    // only such a node may carry the keys an added node is allowed.
    checkNodeShape(node, id, at, origin, errors, { added: origin !== file });
    checkNodeOutputs(node, id, at, origin, errors);
    checkReference(node, id, at, origin, errors, warnings, resolved, project);
    checkDeclaredValues(node, at, origin, errors, warnings, id);
    checkSubrun(node, id, at, origin, errors, warnings, project, children);
  }

  checkOneStepPerRole(nodes, origins, file, errors);

  const closures = closuresOf(nodes);
  for (const [id, node] of nodes) {
    const origin = origins.get(id) ?? file;
    checkWhen(node, id, `nodes.${id}`, origin, errors, { inputs, nodes, stages, closure: closures.get(id) });
    checkInterpolations(node, id, `nodes.${id}`, origin, errors, { inputs, nodes, closure: closures.get(id) });
    if (!reread) checkAskReference(node, id, `nodes.${id}`, origin, errors);
    checkRevise(node, id, `nodes.${id}`, origin, errors, { nodes, closures });
    checkAreasNeed(node, id, `nodes.${id}`, origin, errors, nodes);
  }

  checkCycle(nodes, file, errors);
}

/**
 * A declared role is held by one step: the run keeps its task groups, the
 * plan's progress and the requirement results on the one step of each role, so
 * a second would leave which of them unsaid. A step holds a role it declares or
 * one its skill implies. Two steps on one skill where neither declares a role
 * are left as they are: the first of them is read, as before the key existed.
 */
function checkOneStepPerRole(nodes, origins, file, errors) {
  const seen = new Set();
  for (const [id, node] of nodes) {
    seen.add(id);
    if (!STEP_ROLES.includes(node.role)) continue;
    const other = [...nodes].find(([each, step]) => each !== id && roleOf(step) === node.role
      && (seen.has(each) || step.role === undefined));
    if (other === undefined) continue;
    const how = other[1].role === undefined ? `which runs ${other[1].uses}` : 'which declares it';
    fail(errors, origins.get(id) ?? file, `nodes.${id}.role`,
      `the role "${node.role}" already belongs to "${other[0]}", ${how}; a workflow has one step per role: `
      + `remove the role here, or disable or change "${other[0]}"`, id);
  }
}

function checkCycle(nodes, file, errors) {
  const cycle = findCycle(nodes);
  if (cycle) fail(errors, file, 'nodes', `needs forms a cycle: ${cycle.join(' -> ')}`, cycle[0]);
}

/**
 * An authored gate option is either the bare effect or a map carrying that
 * effect (`OPTION_KEYS`). Every effect check reads through here so the two
 * spellings stay one rule.
 */
function optionEffect(option) {
  if (isMap(option)) return option.effect;
  return option;
}

/** What a node may carry: every recognised node key but `id`, which is the node's map key. */
const NODE_FIELDS = NODE_KEYS.filter((key) => key !== 'id');

/**
 * A node's keys, against the closed node set — widened by `ADDED_NODE_KEYS`
 * for a node an overlay adds, and only for one. A definition's own node that
 * carries `before` is refused by name: it orders itself through `needs`, and
 * `before` exists because an overlay cannot edit the `needs` of the nodes it
 * attaches in front of. The shape and targets of an added node's `before` are
 * the overlay resolution's to judge (`checkOps`, `placeBefore`), not this
 * set's.
 */
function checkNodeKeys(node, id, at, file, errors, added) {
  const allowed = added ? [...NODE_FIELDS, ...ADDED_NODE_KEYS] : NODE_FIELDS;
  const keys = Object.keys(node);
  if (!added && keys.includes('before')) {
    fail(errors, file, `${at}.before`,
      'before attaches a node an overlay adds; a definition\'s own node declares its place with needs', id);
  }
  checkKeys(keys.filter((key) => added || key !== 'before'), allowed,
    { file, prefix: `${at}.`, label: 'a node key', node: id, retired: RETIRED_NODE_KEYS }, errors);
}

/**
 * A node's declared `outputs`: a mapping of `artifacts` and `values`, nothing
 * else. A third kind is a decidable mistake — nothing reads it — and it used to
 * be carried into the hash unread.
 *
 * Each declared artifact is a path relative to the run's task directory,
 * written literally. Nothing substitutes a `${…}` inside one — the writer that
 * registers declared artifacts skips such a path outright — so a reference
 * there is a file that is never found, and is refused where it is written.
 * A `..` segment is refused for the same reason: it names a file outside the
 * task directory, which the writer never registers on the node. So is an
 * absolute path — a leading `/` or `\`, which covers a UNC share, or a drive
 * letter; a colon later in the path is part of a file name.
 */
function checkNodeOutputs(node, id, at, file, errors) {
  const outputs = node.outputs;
  if (outputs === undefined || outputs === null) return;
  if (!isMap(outputs)) {
    fail(errors, file, `${at}.outputs`, `outputs is a mapping of ${OUTPUT_KINDS.join(' and ')}; ${describe(outputs)} is not`, id);
    return;
  }
  checkKeys(Object.keys(outputs), OUTPUT_KINDS, { file, prefix: `${at}.outputs.`, label: 'an output kind', node: id }, errors);

  const artifacts = outputs.artifacts;
  if (artifacts === undefined || artifacts === null) return;
  if (!isMap(artifacts)) {
    fail(errors, file, `${at}.outputs.artifacts`, 'declared artifacts are a mapping of name to path', id);
    return;
  }
  for (const [name, written] of Object.entries(artifacts)) {
    const dotted = `${at}.outputs.artifacts.${name}`;
    if (typeof written !== 'string' || written === '') {
      fail(errors, file, dotted, `an artifact is declared as a path relative to the task directory; ${describe(written)} is not one`, id);
    } else if (written.includes('${')) {
      fail(errors, file, dotted,
        `an artifact path is written literally, and nothing substitutes a reference inside one; "${written}" carries one`, id);
    } else if (/^(?:[\\/]|[A-Za-z]:)/.test(written)) {
      fail(errors, file, dotted,
        `an artifact path stays inside the run's task directory; "${written}" is absolute`, id);
    } else if (written.split(/[\\/]/).includes('..')) {
      fail(errors, file, dotted,
        `an artifact path stays inside the run's task directory; "${written}" carries a .. segment`, id);
    }
  }
}

/**
 * A step's `role`: a member of the closed set, on a step whose work this run
 * records, and never one its skill contradicts. A gate runs nothing, and a step
 * with `workflow:` or `dir:` works in another run, which keeps its own record.
 */
function checkRole(node, id, at, file, errors) {
  if (node.role === undefined) return;
  const refuse = message => fail(errors, file, `${at}.role`, message, id);
  if (node.type === 'gate') {
    refuse('a gate runs nothing and may not carry a role');
    return;
  }
  if (!STEP_ROLES.includes(node.role)) {
    const near = typeof node.role === 'string' ? closest(node.role, STEP_ROLES) : null;
    refuse(`role is one of ${STEP_ROLES.join(', ')}; ${describe(node.role)} is not${near ? ` — did you mean "${near}"?` : ''}`);
    return;
  }
  const child = typeof node.uses === 'string' && node.uses.startsWith(WORKFLOW_SCHEME);
  if (child || (node.dir !== undefined && node.dir !== null)) {
    refuse(`a step with ${child ? 'a workflow: target' : 'dir:'} works in a run of its own, which records its groups and results there; remove the role`);
    return;
  }
  const implied = impliedRole(node);
  if (implied !== null && implied !== node.role) {
    refuse(`${node.uses} has the role "${implied}", never "${node.role}"; remove the role, which that skill does not need`);
  }
}

/**
 * The gate rule and its mirror image. A gate runs nothing and must offer a way
 * out of the run; a task node must name something to run. Both halves matter: a
 * gate with no way out is not a gate, and a node with no target is a step the
 * engine would silently skip. The way out of a gate with one continue is a stop.
 * A gate with several continues decides the route, and one of its ways on may be
 * the shortest way to the end, so there a stop is the author's choice.
 */
function checkNodeShape(node, id, at, file, errors, { added = false } = {}) {
  checkNodeKeys(node, id, at, file, errors, added);
  // An `on` outside the set used to behave as the default without a word, so
  // `on: failures` never caught a failure.
  if (node.on !== undefined && !ON_VALUES.includes(node.on)) {
    const near = closest(node.on, ON_VALUES);
    fail(errors, file, `${at}.on`,
      `on is one of ${ON_VALUES.join(', ')}; ${describe(node.on)} is not${near ? ` — did you mean "${near}"?` : ''}`, id);
  }

  checkRole(node, id, at, file, errors);

  // `provider -> dir`, on the *resolved* node: a check on the definition as
  // authored never sees a provider an overlay tuned onto a node with no
  // directory — a node with nowhere to dispatch to, and a choice with nothing
  // to apply it to. Stated here because this is the one place that reads the
  // node a run would actually execute.
  if (node.provider !== undefined && node.provider !== null
    && (typeof node.dir !== 'string' || node.dir === '')) {
    fail(errors, file, `${at}.provider`,
      'a provider may only be chosen for a node that carries dir: a node with no directory dispatches nowhere, '
      + 'so there is nothing for the choice to apply to', id);
  }
  if (node.type !== undefined && node.type !== 'gate') {
    fail(errors, file, `${at}.type`, `type is a closed enum whose only member is "gate"; "${node.type}" is not`, id);
    return;
  }
  if (node.type !== 'gate') {
    if (typeof node.uses !== 'string' || node.uses === '') {
      fail(errors, file, `${at}.uses`, 'a task node must name what it runs', id);
    }
    // A question and its options are what make a gate. On a task node nothing
    // asks them and nothing reads them, yet both were hashed — a graph whose
    // identity moved over keys that do nothing.
    for (const key of ['ask', 'options']) {
      if (node[key] === undefined) continue;
      fail(errors, file, `${at}.${key}`,
        `${key} belongs to a gate, and this node runs ${typeof node.uses === 'string' ? node.uses : 'a target'}; `
        + 'add type: gate and drop uses to make it a gate, or remove ask and options', id);
    }
    return;
  }

  if (node.uses !== undefined) fail(errors, file, `${at}.uses`, 'a gate runs nothing and may not carry uses', id);
  // A gate records the option chosen and the values that option sets, nothing
  // else, so a value it declared as an output could never be written — and a
  // guard on one would read false forever.
  if (node.outputs !== undefined) {
    fail(errors, file, `${at}.outputs`,
      'a gate records only the option chosen and declares no outputs; a value a later guard reads is set by a continue '
      + 'option with sets: {<key>: true|false}, or declared by a task node', id);
  }
  if (typeof node.ask !== 'string' || node.ask.trim() === '') {
    fail(errors, file, `${at}.ask`, 'a gate must carry the question it asks', id);
  }
  if (!isMap(node.options)) {
    fail(errors, file, `${at}.options`, 'a gate must offer options', id);
    return;
  }

  let continues = 0;
  let stops = 0;
  for (const [option, authored] of Object.entries(node.options)) {
    if (!OPTION_ID.test(option)) {
      fail(errors, file, `${at}.options.${option}`, `the option id "${option}" is outside the closed character set`, id);
    }
    if (option === MORE_DETAILS_ID) {
      fail(errors, file, `${at}.options.${option}`,
        `the option id "${option}" is reserved for the picker's request for the full brief, which is never an answer; name the option otherwise`, id);
    }
    if (isMap(authored)) {
      checkKeys(Object.keys(authored), OPTION_KEYS,
        { file, prefix: `${at}.options.${option}.`, label: 'an option key', node: id, retired: RETIRED_OPTION_KEYS }, errors);
    }
    const effect = optionEffect(authored);
    if (effect === 'continue') continues++;
    else if (effect === 'stop') stops++;
    else if (!OPTION_EFFECTS.includes(effect)) {
      fail(errors, file, `${at}.options.${option}`, `an option effect is "continue", "stop" or "revise", never "${effect}"`, id);
    }
    // `reruns` is what a revise option means, and nothing else reads it: on a
    // continue or a stop it would be hashed and never acted on.
    const reruns = isMap(authored) ? authored.reruns : undefined;
    if (effect === 'revise' && (typeof reruns !== 'string' || reruns === '')) {
      fail(errors, file, `${at}.options.${option}.reruns`,
        'a revise option names the node it sends the run back to: write it as {effect: revise, reruns: <node>}', id);
    } else if (effect !== 'revise' && reruns !== undefined) {
      fail(errors, file, `${at}.options.${option}.reruns`,
        `reruns belongs to a revise option; a ${effect} option sends the run nowhere back`, id);
    }
    if (isMap(authored) && authored.sets !== undefined) checkSets(authored.sets, effect, `${at}.options.${option}.sets`, file, id, errors);
  }
  checkMarking(node.options, id, at, file, errors);
  if (continues < 1 || (continues === 1 && stops < 1)) {
    fail(
      errors,
      file,
      `${at}.options`,
      'a gate offers at least one continue and any number of revise, and a gate with a single continue at least one stop; '
        + `this one offers ${continues} ${continues === 1 ? 'continue' : 'continues'} and ${stops} ${stops === 1 ? 'stop' : 'stops'}`,
      id,
    );
  } else if (continues > 1) {
    checkContinues(node.options, id, at, file, errors);
  }
}

/**
 * A continue option's gate values: a non-empty map of value key to true or
 * false. Only a continue may set one — a stop ends the run and a revise asks
 * this gate again, so neither answer leaves the gate completed with a value a
 * later guard could read.
 */
function checkSets(sets, effect, dotted, file, id, errors) {
  if (effect !== 'continue') {
    fail(errors, file, dotted,
      `sets belongs to a continue option; a ${effect} option leaves no gate value for a later guard to read`, id);
    return;
  }
  if (!isMap(sets) || Object.keys(sets).length === 0) {
    fail(errors, file, dotted,
      `sets is a map of gate value to true or false, naming at least one; ${isMap(sets) ? 'an empty map' : describe(sets)} is not`, id);
    return;
  }
  for (const [key, value] of Object.entries(sets)) {
    if (!VALUE_KEY.test(key)) {
      fail(errors, file, `${dotted}.${key}`,
        `the gate value "${key}" is outside the closed character set: lower-case letters and underscores, as a guard reference ends`, id);
    } else if (typeof value !== 'boolean') {
      fail(errors, file, `${dotted}.${key}`, `a gate value is true or false; ${describe(value)} is not`, id);
    }
  }
}

/**
 * A gate's marking keys. `marks` goes on a continue, names a value of
 * `MARK_VALUES`, and on one continue of the gate at most; `turn` goes on a
 * revise of a gate that has a marking continue, names a role of `TURN_ROLES`,
 * and each role is taken once. Whether the gate can find its directions is a
 * graph check (`checkAreasNeed`).
 */
function checkMarking(options, id, at, file, errors) {
  let marking = null;
  const turns = new Map();
  for (const [option, authored] of Object.entries(options)) {
    if (!isMap(authored) || authored.marks === undefined) continue;
    const effect = optionEffect(authored);
    const dotted = `${at}.options.${option}.marks`;
    if (effect !== 'continue') {
      fail(errors, file, dotted, `marks belongs to a continue option; a ${effect} option is never answered with a mark`, id);
    } else if (!MARK_VALUES.includes(authored.marks)) {
      fail(errors, file, dotted, `marks is one of ${MARK_VALUES.join(', ')}; ${describe(authored.marks)} is not`, id);
    } else if (marking !== null) {
      fail(errors, file, dotted, `"${marking}" already marks this gate; a gate has at most one marking continue`, id);
    } else {
      marking = option;
    }
  }
  for (const [option, authored] of Object.entries(options)) {
    if (!isMap(authored) || authored.turn === undefined) continue;
    const effect = optionEffect(authored);
    const dotted = `${at}.options.${option}.turn`;
    if (effect !== 'revise') {
      fail(errors, file, dotted, `turn belongs to a revise option; a ${effect} option starts no drawing round`, id);
    } else if (!TURN_ROLES.includes(authored.turn)) {
      fail(errors, file, dotted, `turn is one of ${TURN_ROLES.join(', ')}; ${describe(authored.turn)} is not`, id);
    } else if (marking === null) {
      fail(errors, file, dotted, 'turn belongs to a gate with a marking continue; this gate has none, so no drawing round is offered', id);
    } else if (turns.has(authored.turn)) {
      fail(errors, file, dotted, `"${turns.get(authored.turn)}" already takes the ${authored.turn} turn; each turn is offered once`, id);
    } else {
      turns.set(authored.turn, option);
    }
  }
}

/**
 * A marking gate reads its directions from the decision areas one of its
 * needs writes. A gate carries no `with:`, so the need is found by what it
 * declares: exactly one direct need whose `outputs.artifacts` names
 * `decision_areas` (`areasNeedsOf`).
 */
function checkAreasNeed(node, id, at, file, errors, nodes) {
  if (markingContinueOf(node) === null) return;
  const found = areasNeedsOf(node, nodes);
  if (found.length === 1) return;
  fail(errors, file, `${at}.needs`,
    'a marking gate reads its directions from the one direct need that declares decision_areas in outputs.artifacts; '
    + `this gate has ${found.length === 0 ? 'none' : `${found.length}: ${found.join(', ')}`}`, id);
}

/**
 * More than one continue. Each continue is a different way on, and the only
 * thing that tells two of them apart after the answer is what they set: so
 * every continue carries `sets`, all of them name the same values, and no two
 * set the same combination — otherwise two answers would be one route, and a
 * guard reading a value one continue never set would read nothing.
 */
function checkContinues(options, id, at, file, errors) {
  const continues = Object.entries(options).filter(([, authored]) => optionEffect(authored) === 'continue');
  const bare = continues.filter(([, authored]) => !isMap(authored) || !isMap(authored.sets));
  if (bare.length > 0) {
    for (const [option] of bare) {
      fail(errors, file, `${at}.options.${option}.sets`,
        `this gate offers ${continues.length} continue options, and each must set the gate values that tell it from the others; `
        + `"${option}" sets none — add sets: {<key>: true|false}, or keep a single continue`, id);
    }
    return;
  }
  const keysOf = authored => Object.keys(authored.sets).sort().join(', ');
  const [firstId, firstOption] = continues[0];
  const wanted = keysOf(firstOption);
  const seen = new Map();
  for (const [option, authored] of continues) {
    const keys = keysOf(authored);
    if (keys !== wanted) {
      fail(errors, file, `${at}.options.${option}.sets`,
        `every continue of a gate sets the same values; "${option}" sets ${keys} and "${firstId}" sets ${wanted}`, id);
      continue;
    }
    const combination = JSON.stringify(Object.keys(authored.sets).sort().map(key => [key, authored.sets[key]]));
    if (seen.has(combination)) {
      fail(errors, file, `${at}.options.${option}.sets`,
        `"${option}" sets the same values as "${seen.get(combination)}", so the two answers would be one route; `
        + 'give each continue its own combination', id);
      continue;
    }
    seen.set(combination, option);
  }
}

/**
 * The bool values a gate declares: every key its continue options set. A gate
 * declares no `outputs`, so this is the one source of a value on a gate, and a
 * guard or a reference reading one is checked against it.
 */
function gateValueKeys(node) {
  const keys = new Set();
  if (node?.type !== 'gate' || !isMap(node.options)) return keys;
  for (const authored of Object.values(node.options)) {
    if (optionEffect(authored) !== 'continue' || !isMap(authored) || !isMap(authored.sets)) continue;
    for (const key of Object.keys(authored.sets)) keys.add(key);
  }
  return keys;
}

/**
 * The skip-guard rule: whether `node` is a gate that is asked whatever its
 * guard reads. That is a gate whose `when` has an operand reading a value a
 * non-gate node records — `${<node>.values.<key>}`, negated or not, a
 * `workflow:` node included — and that is more than a pure confirmation. A pure
 * confirmation has exactly one continue, with no `sets`; a revise or a stop
 * beside it is allowed.
 *
 * A guard on an input or on a gate's value reads a choice someone made, so it
 * may skip any gate. A guard on what the run recorded may skip only the
 * approval of work that did not happen: a gate that decides something — which
 * way to go — would otherwise vanish on a value nobody chose.
 *
 * `kindOf(id)` tells a node's kind: `'gate'` for a gate, any other string for a
 * non-gate node, and null or undefined for a node it does not know, which
 * never counts. One predicate, so validate, the brief, revise, run-complete
 * and the state writer all judge one rule.
 */
export function skipGuardAsks(node, kindOf) {
  return guardReadsTask(node, kindOf) && !pureConfirmation(node);
}

/**
 * Whether `node` is a gate whose `when` has an operand reading a value a
 * non-gate node records — `${<node>.values.<key>}`, negated or not, a
 * `workflow:` node included. A guard on an input or on another gate's value
 * reads a choice someone made; one on a task's value reads what the run
 * itself recorded. `kindOf` is as `skipGuardAsks` takes it.
 *
 * The skip-guard rule asks such a gate when it is more than a pure
 * confirmation, and a held choice waiting for approval asks it whatever it is:
 * a checkpoint is passed over only when its guard reads an input or another
 * checkpoint's value.
 */
export function guardReadsTask(node, kindOf) {
  if (node?.type !== 'gate' || typeof node.when !== 'string') return false;
  return guardOperands(node.when).some((operand) => {
    if (!WHEN_REF.test(operand) || STAGE_REF.test(operand)) return false;
    const [owner, values] = operand.replace(/^!/, '').slice(2, -1).split('.');
    if (owner === 'inputs' || values !== 'values') return false;
    const kind = kindOf(owner);
    return typeof kind === 'string' && kind !== 'gate';
  });
}

/**
 * A node's kind for the skip-guard rule, read off a map of resolved nodes by
 * id: `gate` for a gate, `task` for any other node it holds, null for one it
 * does not. The `kindOf` every caller of `skipGuardAsks` that holds a resolved
 * graph passes.
 */
export function nodeKindIn(byId) {
  return (id) => (byId.has(id) ? (byId.get(id)?.type === 'gate' ? 'gate' : 'task') : null);
}

/**
 * The id of a gate's one plain continue — the only continue it offers, setting
 * no value — or null when it has none or more than one. The one option a
 * project's `config.yml` may take for it (`auto_continue`): config never picks
 * between continues.
 */
export function plainContinueOf(node) {
  if (!isMap(node) || node.type !== 'gate' || !pureConfirmation(node)) return null;
  return Object.entries(node.options).find(([, option]) => optionEffect(option) === 'continue')[0];
}

/**
 * The static half of `listedContinueOf`: whether a list of gates the run
 * continues by itself may name `node` at all, with no verdict read. It may when
 * it is a gate with no marking continue (only a person or a driver gives a
 * mark) that `alwaysAsk` — the definition's `always_ask` ids — does not name.
 * The config checks and the freeze filter by this.
 */
export function listableGate(node, { alwaysAsk = [], id = node?.id } = {}) {
  if (!isMap(node) || node.type !== 'gate' || !isMap(node.options)) return false;
  if (!Object.values(node.options).some((option) => optionEffect(option) === 'continue')) return false;
  if (markingContinueOf(node) !== null) return false;
  return !(Array.isArray(alwaysAsk) && alwaysAsk.includes(id));
}

/**
 * The continue a listed gate is taken with, or null when it is asked as usual.
 * A gate with one plain continue takes it whatever the verdict. A gate whose
 * continues set values takes the one the verdict recommends, and only when a
 * closing step's `recommends` named it (`verdict.recommendedByStep`): the
 * engine's own fallback, the continue turning on the most steps, never counts.
 * Null for a gate `listableGate` refuses.
 */
export function listedContinueOf(node, verdict = null, { alwaysAsk = [], id = node?.id } = {}) {
  if (!listableGate(node, { alwaysAsk, id })) return null;
  const plain = plainContinueOf(node);
  if (plain !== null) return plain;
  if (!isMap(verdict) || verdict.recommendedByStep !== true || typeof verdict.recommended !== 'string') return null;
  const chosen = Object.hasOwn(node.options, verdict.recommended) ? node.options[verdict.recommended] : undefined;
  return optionEffect(chosen) === 'continue' ? verdict.recommended : null;
}

/** The id of a gate's marking continue — the one carrying `marks` — or null. */
export function markingContinueOf(node) {
  if (!isMap(node) || node.type !== 'gate' || !isMap(node.options)) return null;
  const found = Object.entries(node.options)
    .find(([, option]) => optionEffect(option) === 'continue' && isMap(option) && MARK_VALUES.includes(option.marks));
  return found ? found[0] : null;
}

/**
 * A marking gate's revise options by `turn` role, `{more, clickable, comment}`,
 * each the option id or null when the gate offers no such round.
 */
export function turnOptionsOf(node) {
  const roles = Object.fromEntries(TURN_ROLES.map((role) => [role, null]));
  if (!isMap(node) || node.type !== 'gate' || !isMap(node.options)) return roles;
  for (const [option, authored] of Object.entries(node.options)) {
    if (optionEffect(authored) !== 'revise' || !isMap(authored) || !TURN_ROLES.includes(authored.turn)) continue;
    roles[authored.turn] ??= option;
  }
  return roles;
}

/**
 * The direct needs of `node` whose `outputs.artifacts` declares
 * `decision_areas`, in `needs` order. `nodes` is a Map of id to node, a map
 * object, or a list of nodes carrying `id`. Found by outputs, never by `with:`,
 * since a gate carries none.
 */
export function areasNeedsOf(node, nodes) {
  const lookup = nodeLookup(nodes);
  return needsOf(node).filter((need) => {
    const artifacts = lookup(need)?.outputs?.artifacts;
    return isMap(artifacts) && Object.hasOwn(artifacts, 'decision_areas');
  });
}

/** The one areas-producing need of a marking gate, or null when it has none or several. */
export function areasNeedOf(node, nodes) {
  const found = areasNeedsOf(node, nodes);
  return found.length === 1 ? found[0] : null;
}

function nodeLookup(nodes) {
  if (nodes instanceof Map) return (id) => nodes.get(id);
  if (Array.isArray(nodes)) return (id) => nodes.find((each) => each?.id === id);
  if (isMap(nodes)) return (id) => (Object.hasOwn(nodes, id) ? nodes[id] : undefined);
  return () => undefined;
}

/** One continue, setting no value; any revise or stop beside it. */
function pureConfirmation(node) {
  const options = isMap(node.options) ? Object.values(node.options) : [];
  const continues = options.filter((option) => optionEffect(option) === 'continue');
  return continues.length === 1 && gateValueKeys(node).size === 0;
}

/** A node's declared type for a value key: its own outputs, or `bool` for a gate value its continues set. */
function declaredValue(node, key) {
  if (node?.outputs?.values?.[key] !== undefined) return node.outputs.values[key];
  return gateValueKeys(node).has(key) ? 'bool' : undefined;
}

/**
 * A revise option's target, against the graph. The stretch a revise resets runs
 * from `reruns` to the gate, so `reruns` must be behind the gate — inside its
 * needs closure — or there is no stretch at all. It must be a task node: a gate
 * re-runs nothing, and a `workflow:` node would re-adopt the child run it
 * already finished, because a child's directory is derived from its parent and
 * its node. For the same reason no node of the stretch may be a sub-run.
 */
function checkRevise(node, id, at, file, errors, { nodes, closures }) {
  if (node.type !== 'gate' || !isMap(node.options)) return;
  for (const [option, authored] of Object.entries(node.options)) {
    if (optionEffect(authored) !== 'revise' || !isMap(authored) || typeof authored.reruns !== 'string') continue;
    const target = authored.reruns;
    const dotted = `${at}.options.${option}.reruns`;
    if (!nodes.has(target)) {
      fail(errors, file, dotted, `reruns names "${target}", which no node declares`, id);
      continue;
    }
    if (!closures.get(id)?.has(target)) {
      fail(errors, file, dotted,
        `reruns names "${target}", which this gate does not wait on; a revise re-runs a node behind its own gate`, id);
      continue;
    }
    if (nodes.get(target).type === 'gate') {
      fail(errors, file, dotted, `reruns names the gate "${target}"; a revise re-runs a task node, and a gate runs nothing`, id);
      continue;
    }
    const stretch = reviseStretch({
      ids: [...nodes.keys()], needsOf: each => needsOf(nodes.get(each)), reruns: target, gate: id,
    });
    const subrun = stretch.find(each => typeof nodes.get(each)?.uses === 'string'
      && nodes.get(each).uses.startsWith(WORKFLOW_SCHEME));
    if (subrun) {
      fail(errors, file, dotted,
        `the stretch from "${target}" to this gate holds the sub-run "${subrun}", and a revise cannot re-run a sub-run: `
        + 'its child run is already finished and would be adopted again rather than run anew', id);
    }
  }
}

/**
 * Every node whose transitive needs closure contains `gate`. `nodes` is a list
 * of `{id, needs}`. Also the stretch a `held-approval` revise resets, with the
 * owning node itself (`gate-revise`).
 */
export function downstreamOf(nodes, gate) {
  const found = new Set();
  let grew = true;
  while (grew) {
    grew = false;
    for (const entry of nodes) {
      if (found.has(entry.id)) continue;
      if ((Array.isArray(entry.needs) ? entry.needs : []).some(need => need === gate || found.has(need))) {
        found.add(entry.id);
        grew = true;
      }
    }
  }
  return found;
}

/**
 * The nodes a revise resets, in `ids` order: the `reruns` node, the gate, and
 * every node that waits on `reruns` and that the gate waits on. A side branch
 * off `reruns` that the gate does not wait on is not part of it, and nothing
 * downstream of the gate is. `needsOf` is the edge source — the resolved graph
 * when validating, the frozen node lines when a run is revised — so the one
 * rule serves both.
 */
export function reviseStretch({ ids, needsOf: edges, reruns, gate }) {
  const closure = from => {
    const seen = new Set();
    const pending = [...edges(from)];
    while (pending.length) {
      const next = pending.pop();
      if (seen.has(next)) continue;
      seen.add(next);
      pending.push(...edges(next));
    }
    return seen;
  };
  const behindGate = closure(gate);
  return ids.filter(each => each === reruns || each === gate
    || (behindGate.has(each) && closure(each).has(reruns)));
}

/**
 * A target that resolved is recorded as `{node, target, from, at}` — the node,
 * what it wrote, which of the searched places answered, and the file — so the
 * report can say where a name was found rather than only that it was.
 */
function checkReference(node, id, at, file, errors, warnings, resolved, project) {
  if (typeof node.uses !== 'string' || node.uses === '') return;
  const verdict = resolveTarget(node.uses, file, project);
  if (verdict.resolved) resolved.push({ node: id, target: node.uses, ...verdict.resolved });
  else if (verdict.warning) warnings.push(WARN.unresolved(id, node.uses));
  else fail(errors, file, `${at}.uses`, verdict.message, id);
  // A node carrying `dir:` resolves its workflow in the member repository, so
  // what this project's homes hold says nothing about what it will run.
  const dispatched = typeof node.dir === 'string' && node.dir !== '';
  if (verdict.notice && !dispatched && !warnings.includes(verdict.notice)) warnings.push(verdict.notice);
}

/**
 * The declared value types. `bool` and `id` are proven flow-safe by their token
 * alone; an `enum` is proven by its members. A bare `string` is the only token
 * a static check cannot decide, and undecidable is a warning here — the same
 * reasoning that makes an unresolvable `skill:`, `agent:` or `workflow:`
 * target a warning, three of the four schemes being undecidable and only
 * `direct:` decidable from the files in hand.
 */
function checkDeclaredValues(node, at, file, errors, warnings, id) {
  const values = node.outputs?.values;
  if (values === undefined) return;
  if (!isMap(values)) {
    fail(errors, file, `${at}.outputs.values`, 'declared value outputs must be a mapping of name to type', id);
    return;
  }
  for (const [name, type] of Object.entries(values)) {
    const dotted = `${at}.outputs.values.${name}`;
    if (FLOW_SAFE_TYPES.includes(type)) continue;
    if (type === 'string') {
      warnings.push(WARN.valueType(dotted));
      continue;
    }
    if (isMap(type) && Array.isArray(type.enum) && type.enum.length > 0 && Object.keys(type).length === 1) {
      const bad = type.enum.find((member) => typeof member !== 'string' || member === '');
      if (bad === undefined) continue;
      fail(errors, file, dotted, 'every enum member must be a non-empty string', id);
      continue;
    }
    fail(errors, file, dotted, `a declared value type is bool, id, enum or string; ${describe(type)} is none of them`, id);
  }
}

function describe(value) {
  if (isMap(value)) return `{${Object.keys(value).join(', ')}}`;
  return `"${value}"`;
}

/**
 * The two ends of a sub-run held against each other: what the parent node
 * passes down, and what it expects back.
 *
 * - **`with:` against the child's inputs.** Every input the child declares
 *   `required: true` must be present, and every key present must be an input
 *   the child declares. Passing the map through untouched was rejected: a typo
 *   becomes a child started without its question, failing deep inside the child
 *   rather than at the node that wrote it.
 * - **The parent's declared outputs against the child's.** A key the parent
 *   declares must be exposed under the same name by the child's workflow-level
 *   `outputs:`, and — for an artifact — the path the parent declared must be
 *   the path the child's producing node declares. Binding is by name; there is
 *   no renaming grammar because nothing needs one yet. A parent that declared a
 *   stale path would otherwise pass a name check and then test the existence of
 *   a file nothing writes.
 *
 * Both are **warnings here, and only when the child definition resolves**. That
 * relaxation is not a courtesy: an unresolvable `workflow:` target already warns
 * rather than errors, and a validate-time error here would break exactly the
 * workspace chains this feature exists for. The unconditional refusal is the
 * run-time one, and it is what fails a node.
 *
 * A node carrying `dir:` is skipped: it dispatches into that directory and is
 * not a sub-run at all — the driver refuses one outright before a child is
 * created, and `checkSubrunStart` states that condition — and the
 * workflow it names is resolved in the member repository, not here, so holding
 * it against a local file of the same name would warn about a disagreement
 * that does not exist. The reserved-name check above it is not skipped, because
 * that one is a rule about what a `workflow:` node may declare, whatever runs it.
 */
function checkSubrun(node, id, at, file, errors, warnings, project, children) {
  const uses = typeof node.uses === 'string' ? node.uses : '';
  if (!uses.startsWith(WORKFLOW_SCHEME)) return;

  for (const kind of OUTPUT_KINDS) {
    const declared = node.outputs?.[kind];
    if (!isMap(declared)) continue;
    for (const name of RESERVED_SUBRUN_OUTPUTS) {
      if (declared[name] === undefined) continue;
      fail(errors, file, `${at}.outputs.${kind}.${name}`,
        `${SUBRUN_REFUSAL.outputReserved}: "${name}" is the address of the child run, written onto this node by the `
        + 'engine; a declared output of that name would be merged over it and the parent would lose its own child', id);
    }
  }

  if (typeof node.dir === 'string' && node.dir !== '') return;
  const found = locateWorkflow(uses.slice(WORKFLOW_SCHEME.length), project);
  if (found === null) return;
  const child = childInterface(found.base, children);
  if (child === null) return;

  // Required with a default is not missing when omitted: the child's freeze
  // lets the default stand in and refuses nothing, so warning here would
  // disagree with the run.
  const passed = isMap(node.with) ? node.with : {};
  for (const [name, input] of Object.entries(child.inputs)) {
    if (isMap(input) && input.required === true && !Object.hasOwn(input, 'default') && passed[name] === undefined) {
      warnings.push(WARN.subrunInput(id, name));
    }
  }
  for (const name of Object.keys(passed)) {
    if (child.inputs[name] === undefined) warnings.push(WARN.subrunInput(id, name));
  }

  for (const kind of OUTPUT_KINDS) {
    const declared = node.outputs?.[kind];
    if (!isMap(declared)) continue;
    const exposed = isMap(child.outputs[kind]) ? child.outputs[kind] : {};
    for (const [name, wanted] of Object.entries(declared)) {
      if (RESERVED_SUBRUN_OUTPUTS.includes(name)) continue;
      const reference = exposed[name];
      if (typeof reference !== 'string') {
        warnings.push(WARN.subrunOutput(id, name));
        continue;
      }
      // Only an artifact carries a path on both sides; a declared value carries
      // a type, and its type is the producing node's by inheritance.
      if (kind !== 'artifacts') continue;
      const parts = reference.split('.');
      const written = child.nodes[parts[0]]?.outputs?.artifacts?.[parts[2]];
      if (written !== undefined && written !== wanted) warnings.push(WARN.subrunOutput(id, name));
    }
  }
}

/**
 * The child's declared interface — its inputs, what it exposes, and the nodes
 * behind those references — read once per file per pass and remembered, because
 * several parent nodes may name the same child.
 *
 * A child that cannot be read or parsed answers null and the cross-checks say
 * nothing about it. It is a file this validator was not asked to judge, and
 * reporting its parse errors against the node that names it would blame the
 * wrong document.
 */
function childInterface(file, children) {
  if (children.has(file)) return children.get(file);
  const read = readDefinition(file);
  const doc = read.errors.length === 0 && isMap(read.doc) ? read.doc : null;
  const declared = doc === null ? null : {
    inputs: isMap(doc.inputs) ? doc.inputs : {},
    outputs: isMap(doc.outputs) ? doc.outputs : {},
    nodes: isMap(doc.nodes) ? doc.nodes : {},
  };
  children.set(file, declared);
  return declared;
}

/**
 * A `when` clause names booleans and nothing else: one reference, or several
 * joined by `&&` and `||`, each optionally negated. Every reference must clear the
 * frozen pattern, must reach either a declared `bool` input or a declared
 * boolean value output, and — for the output case — that node must be inside
 * the guarded node's own `needs` closure, because a value the engine has not
 * necessarily produced yet cannot decide whether to run.
 */
function checkWhen(node, id, at, file, errors, scope) {
  if (node.when === undefined) return;
  const dotted = `${at}.when`;
  const operands = typeof node.when === 'string' ? guardOperands(node.when) : [];
  if (!operands.length || !operands.every(operand => WHEN_REF.test(operand))) {
    fail(errors, file, dotted, 'a when clause is one reference, or several joined by && and ||, each optionally negated; && binds tighter than || and there are no parentheses', id);
    return;
  }
  for (const operand of operands) checkWhenReference(operand, id, dotted, file, errors, scope);
}

function checkWhenReference(operand, id, dotted, file, errors, scope) {
  const inner = operand.replace(/^!/, '').slice(2, -1);
  const parts = inner.split('.');

  const stage = STAGE_REF.exec(operand);
  if (stage) {
    const declared = scope.stages.get(stage[1]);
    if (!declared) fail(errors, file, dotted, `when names the stage "${stage[1]}", which is not declared`, id);
    else if (declared.spec.decided_by !== ENGINE_DECIDER) {
      fail(errors, file, dotted, `when reads the stage "${stage[1]}", which ${declared.spec.decided_by} decides; read the value that node records`, id);
    }
    return;
  }
  if (parts[0] === 'inputs') {
    const input = scope.inputs[parts[1]];
    if (!isMap(input)) fail(errors, file, dotted, `when names the input "${parts[1]}", which is not declared`, id);
    else if (input.type !== 'bool') fail(errors, file, dotted, `when needs a bool input; "${parts[1]}" is declared ${input.type}`, id);
    return;
  }
  if (parts[1] !== 'values') {
    fail(errors, file, dotted, 'when names a declared value output, never an artifact', id);
    return;
  }
  const source = scope.nodes.get(parts[0]);
  if (!source) {
    fail(errors, file, dotted, `when names "${parts[0]}", which no node declares`, id);
    return;
  }
  if (!scope.closure.has(parts[0])) {
    fail(errors, file, dotted, `when names "${parts[0]}", which is outside this node's needs closure`, id);
    return;
  }
  if (declaredValue(source, parts[2]) !== 'bool') {
    fail(errors, file, dotted,
      `when needs a declared bool output or a value a gate's continue sets; "${parts[0]}.values.${parts[2]}" is not one`, id);
  }
}

/**
 * Every `${…}` in a node's interpolated fields, however deeply nested. A
 * reference names a declared input or a declared output of a node inside the
 * referencing node's `needs` closure — nothing else can have been produced by
 * the time the node runs, so nothing else can be interpolated into it.
 *
 * `with` is the bulk of it, but not the whole: `dir` reaches a file path. A
 * reference left unchecked in either interpolates to nothing at run time,
 * which is a silent wrong answer rather than a rejection. (`on` is not among
 * them: it is one of three words. Nor is `ask`: it is shown to the person as
 * written, so a reference there is refused by its own rule below.)
 *
 * A `${` that never closes is not a reference at all, so the pattern never
 * matches it and it used to pass as literal text — an author who wrote
 * `${inputs.version` meant a reference and got the characters.
 */
const INTERPOLATED_KEYS = ['with', 'dir'];

/**
 * A gate's `ask` reaches the person as written, so a `${…}` in it would show
 * as those characters. The refusal names the reference and what to do instead.
 *
 * An author's check: `validate` and the freeze make it, and the re-read of a
 * run already frozen leaves it out (`resolve`'s `reread`). It moves no hash, and
 * a run frozen by an engine that did not yet make it would otherwise read as
 * drifted, its definition unresolvable, though no file changed.
 */
function checkAskReference(node, id, at, file, errors) {
  if (node.type !== 'gate' || typeof node.ask !== 'string' || !node.ask.includes('${')) return;
  const ref = node.ask.match(/\$\{[^}]*\}/)?.[0] ?? node.ask;
  fail(errors, file, `${at}.ask`,
    `ask is shown to the person as written, so ${ref} would reach them as those characters: word the question without it and have a node the gate needs name the value in its summary, which the gate brief shows beside the question; a reference belongs in with: or dir:`, id);
}

function checkInterpolations(node, id, at, file, errors, scope) {
  for (const key of INTERPOLATED_KEYS) visit(node[key], `${at}.${key}`);

  function visit(value, dotted) {
    if (Array.isArray(value)) {
      value.forEach((entry, index) => visit(entry, `${dotted}.${index}`));
      return;
    }
    if (isMap(value)) {
      for (const [key, child] of Object.entries(value)) visit(child, `${dotted}.${key}`);
      return;
    }
    if (typeof value !== 'string') return;
    for (const match of value.matchAll(INTERPOLATION)) {
      const message = referenceProblem(match[1], scope);
      if (message) fail(errors, file, dotted, message, id);
    }
    if (value.replace(INTERPOLATION, '').includes('${')) {
      fail(errors, file, dotted, `${JSON.stringify(value)} opens a reference with \${ and never closes it with }`, id);
    }
  }
}

function referenceProblem(inner, scope) {
  const parts = inner.split('.');
  if (parts[0] === 'inputs') {
    if (parts.length !== 2) return `"${inner}" is not an input reference`;
    return isMap(scope.inputs[parts[1]]) ? null : `"${inner}" names an input that is not declared`;
  }
  if (parts.length !== 3 || (parts[1] !== 'values' && parts[1] !== 'artifacts')) {
    return `"${inner}" is not a reference to a declared input or output`;
  }
  const source = scope.nodes.get(parts[0]);
  if (!source) return `"${inner}" names "${parts[0]}", which no node declares`;
  if (!scope.closure.has(parts[0])) return `"${inner}" names "${parts[0]}", which is outside this node's needs closure`;
  const declared = parts[1] === 'values' ? declaredValue(source, parts[2]) : source.outputs?.artifacts?.[parts[2]];
  if (declared === undefined) {
    return `"${inner}" names an output "${parts[0]}" does not declare`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// graph walks
// ---------------------------------------------------------------------------

/** For each node, the set of nodes reachable through `needs`, transitively. */
function closuresOf(nodes) {
  const closures = new Map();
  for (const id of nodes.keys()) {
    const seen = new Set();
    const pending = [...needsOf(nodes.get(id))];
    while (pending.length) {
      const next = pending.pop();
      if (seen.has(next) || !nodes.has(next)) continue;
      seen.add(next);
      pending.push(...needsOf(nodes.get(next)));
    }
    closures.set(id, seen);
  }
  return closures;
}

/**
 * The members of one cycle, or null. Reported as a path rather than as a set so
 * the operator can see which edge to cut; a self-edge comes back as the
 * degenerate one-member path.
 */
function findCycle(nodes) {
  const state = new Map();
  const stack = [];
  let found = null;

  for (const id of nodes.keys()) {
    if (!state.has(id)) descend(id);
    if (found) return found;
  }
  return null;

  function descend(id) {
    state.set(id, 'open');
    stack.push(id);
    for (const need of needsOf(nodes.get(id))) {
      if (!nodes.has(need) || found) continue;
      if (state.get(need) === 'open') {
        found = [...stack.slice(stack.indexOf(need)), need];
        return;
      }
      if (!state.has(need)) descend(need);
      if (found) return;
    }
    stack.pop();
    state.set(id, 'closed');
  }
}

// ---------------------------------------------------------------------------
// the canonical form and the hash
// ---------------------------------------------------------------------------

/**
 * Nodes in topological order with a lexicographic tie-break, each carrying its
 * keys in the fixed order and nothing that is absent. Two graphs that execute
 * identically serialize identically, whatever order their files were written
 * in — which is the whole basis of the hash.
 *
 * A key this build does not recognise is carried through after the known ones,
 * in sorted order, rather than dropped. In a version 1 document the validator
 * has already refused one, so this matters for a newer-format document, which
 * is folded without being judged: it must resolve to the document it declared
 * — an engine that quietly discarded the half it did not understand would hand
 * a caller a graph missing exactly the fields that made the definition newer,
 * and would hash it as though they had never been written.
 *
 * `needs` is deduplicated and sorted for the same reason. It is a dependency
 * set, not a sequence: execution is driven by the ready set, so the order a
 * definition happens to list its predecessors in carries no meaning. Leaving it
 * alone would make an ejected graph and its overlay-resolved twin hash
 * differently over nothing but authoring order — and rewiring a disabled node's
 * dependents necessarily appends, so the two routes would essentially never
 * agree.
 */
function canonicalNodes(graph) {
  const ordered = topological(graph.nodes);
  return ordered.map((id) => {
    const node = graph.nodes.get(id);
    // Null-prototyped for the reason `canonicalOutputs` gives below: an
    // unrecognised node key is carried through by design, and a node key
    // spelled `__proto__` would hit the prototype setter on a plain literal
    // and leave the digest unable to tell two documents apart.
    const canonical = Object.create(null);
    for (const key of NODE_KEYS) {
      if (key === 'id') canonical.id = id;
      else if (key === 'needs') canonical.needs = [...new Set(needsOf(node))].sort();
      else if (key === 'options' && isMap(node.options)) canonical.options = canonicalOptions(node.options);
      else if (node[key] !== undefined) canonical[key] = canonicalValue(node[key]);
    }
    for (const key of Object.keys(node).sort()) {
      if (NODE_KEYS.includes(key) || node[key] === undefined) continue;
      canonical[key] = canonicalValue(node[key]);
    }
    return canonical;
  });
}

/**
 * The workflow-level `outputs:` block reduced to the same deterministic form
 * the node list already has: keys sorted, each entry its dotted reference
 * string, **both** sub-maps always present — empty when they carry nothing —
 * and the whole block the empty form when the definition declares none.
 *
 * Which is the point: an absent block and an empty block canonicalise to the
 * same value and therefore hash identically. A definition's identity must not
 * depend on whether an optional key was typed.
 *
 * Three things this form does that the shape above does not say on its own.
 *
 * **An entry naming a node an overlay disabled is dropped**, for the reason
 * `checkOutputs` gives: the resolved graph does not carry that node, so it
 * cannot carry a key only that node could have produced. The digest moves with
 * the drop, which is the honest answer — the trimmed graph exposes less and is
 * a different graph.
 *
 * **A sub-map this build does not recognise is carried, not dropped.** The
 * validator refuses a third kind, but it never runs on a degraded document, and
 * that is the only route by which one reaches this function. Iterating the
 * closed set alone would hash `outputs: {metrics: {…}}` identically to a
 * document declaring nothing — the collision the node rule already avoids by
 * carrying unrecognised keys through. The two known kinds keep their fixed
 * positions and anything else follows in name order, so the form stays
 * deterministic and every shipped definition hashes exactly as it did.
 *
 * **Every accumulator is null-prototyped**, so an exposed key spelled
 * `__proto__` becomes an ordinary own property instead of hitting the prototype
 * setter and vanishing from the digest. The definition reader builds its maps
 * the same way and for the same reason; a canonicaliser that undid that care
 * would let two different definitions hash identically, which is precisely what
 * the drift refusal compares.
 */
function canonicalOutputs(graph) {
  const block = isMap(graph.outputs) ? graph.outputs : {};
  const extra = Object.keys(block).filter((kind) => !OUTPUT_KINDS.includes(kind)).sort();
  const canonical = Object.create(null);
  for (const kind of OUTPUT_KINDS) {
    const exposed = isMap(block[kind]) ? block[kind] : {};
    const sorted = Object.create(null);
    for (const key of Object.keys(exposed).sort()) {
      if (isDisabledReference(exposed[key], graph)) continue;
      sorted[key] = canonicalValue(exposed[key]);
    }
    canonical[kind] = sorted;
  }
  for (const kind of extra) canonical[kind] = canonicalValue(block[kind]);
  return canonical;
}

/**
 * Does this exposed entry name a node an overlay or a profile removed?
 *
 * Only a removal answers yes. A reference to a node nothing ever declared is
 * the author's own error and never reaches a hash, and a removed node never
 * comes back: `applyOps` refuses an add under an id any overlay disabled.
 */
function isDisabledReference(reference, graph) {
  if (typeof reference !== 'string') return false;
  const id = reference.split('.')[0];
  return !graph.nodes.has(id) && (graph.removed?.has(id) ?? false);
}

/**
 * A gate's options, each in the one spelling that means it. `rescan: stop` and
 * `rescan: {effect: stop}` are the same option — the map form carries the
 * effect and nothing else (`OPTION_KEYS`) — so both reduce to the bare effect,
 * and a graph does not change identity because an author chose the longer
 * spelling. The bare form is the one every shipped definition uses, so no
 * shipped hash moves.
 *
 * A map carrying anything beside the effect is kept whole: a revise option's
 * `reruns` and a continue option's `sets` are part of what the gate means —
 * sets in key order, since that order says nothing — and a degraded document's unknown
 * key reduced away would hash a document that says more than this build reads
 * identically to one that says only the effect. So a definition moves its hash
 * by adopting a revise option, and no other definition's hash moves with it.
 */
function canonicalOptions(options) {
  const canonical = Object.create(null);
  for (const key of Object.keys(options).sort()) {
    const option = options[key];
    const onlyEffect = isMap(option) && Object.keys(option).length === 1 && Object.hasOwn(option, 'effect');
    canonical[key] = onlyEffect ? canonicalValue(option.effect) : canonicalValue(option);
    // Only the options `graphHash` hands over still hold one.
    if (isMap(option) && Array.isArray(option.grants)) canonical[key].grants = hashedGrants(option.grants);
  }
  return canonical;
}

/** A retired `grants` list in the order it hashed in: its old names in this order, any other after them. */
function hashedGrants(grants) {
  const names = ['push', 'pr-create', 'tag', 'tracker-write', 'browser-remote', 'spend'];
  const rank = name => (names.includes(name) ? names.indexOf(name) : names.length);
  return [...grants].sort((a, b) => rank(a) - rank(b) || String(a).localeCompare(String(b)));
}

/** Free-form values keep their content and lose their authoring key order. */
export function canonicalValue(value) {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (!isMap(value)) return value;
  const sorted = Object.create(null);
  for (const key of Object.keys(value).sort()) sorted[key] = canonicalValue(value[key]);
  return sorted;
}

/**
 * A deterministic topological order. Quadratic in the node count, and cubic
 * counting the `ordered.includes` scan inside it — which is stated rather than
 * optimised: the graphs this runs on are hand-authored workflow definitions,
 * small enough that a Kahn queue here would trade a readable ordering rule for
 * a saving nothing can measure. Worth revisiting only if a definition ever
 * carries hundreds of nodes.
 */
function topological(nodes) {
  const remaining = new Map();
  for (const [id, node] of nodes) remaining.set(id, needsOf(node).filter((need) => nodes.has(need)));

  const ordered = [];
  while (remaining.size) {
    const ready = [...remaining.entries()]
      .filter(([, needs]) => needs.every((need) => ordered.includes(need)))
      .map(([id]) => id)
      .sort();
    // A cycle leaves nothing ready. Validation has already rejected the graph by
    // then; emitting the rest in name order keeps this function total rather
    // than letting it loop.
    const next = ready.length ? ready : [...remaining.keys()].sort();
    for (const id of ready.length ? [ready[0]] : [next[0]]) {
      ordered.push(id);
      remaining.delete(id);
    }
  }
  return ordered;
}

/**
 * The hash of `graph`, whose canonical nodes are `nodes`. A retired `grants`
 * still counts here, as it did before it was retired, and nowhere else: a
 * definition nobody edited since a run froze it must not read as changed.
 */
function graphHash(graph, nodes) {
  const written = graph.hashedOptions;
  const hashed = nodes.map(node => (written.has(node.id) ? { ...node, options: canonicalOptions(written.get(node.id)) } : node));
  return hashNodes(hashed, canonicalOutputs(graph));
}

/**
 * The graph's identity. Provenance is excluded by construction: nothing outside
 * the canonical node list and the canonical exposed outputs reaches this
 * function, so there is no field to forget to strip.
 *
 * **The envelope is `{nodes, outputs}`, always, with no branch in it.** Every
 * definition is hashed in that shape whether or not it declares an `outputs:`
 * block, because the alternative — wrapping only when a block exists — makes a
 * definition's identity depend on whether an optional key is present, and
 * leaves two spellings of "exposes nothing" hashing differently from each
 * other's neighbourhood. That was weighed against this form and rejected: the
 * conditional spelling holds for a year and then surprises whoever adds the
 * first empty block. The cost of this one is paid once, in the open: every
 * shipped definition re-hashes when the envelope lands, and so does every
 * workspace chain.
 *
 * **The digest carries its `sha256:` prefix from here**, because this is the
 * only place one is produced and the state block that records it accepts no
 * other spelling. Emitting the bare hex and asking every freeze caller to
 * re-spell it on the way in is what produced two different answers from one
 * instruction: the value now travels from the resolver into state unchanged,
 * and a caller that writes what it was handed is right by construction.
 */
function hashNodes(nodes, outputs) {
  return `sha256:${createHash('sha256').update(JSON.stringify({ nodes, outputs }), 'utf8').digest('hex')}`;
}

// ---------------------------------------------------------------------------
// standalone overlay shape
// ---------------------------------------------------------------------------

/**
 * What can be checked about an overlay without its base: that it declares one,
 * and that its four operation blocks are internally well formed. Deliberately
 * no `extends` resolution — an overlay over a workflow this build does not ship
 * is still an overlay whose own shape can be wrong, and refusing to look at it
 * would leave that class of mistake undetectable. Whether the declared base is
 * the base the overlay was actually applied to is a resolved-mode question, and
 * `checkOverlayBase` below answers it.
 */
function checkOverlayShape(overlay, errors) {
  const file = overlay.file;
  const doc = overlay.doc;
  if (!isMap(doc)) {
    fail(errors, file, '', 'the overlay could not be read as a mapping');
    return;
  }
  if (typeof doc.extends !== 'string' || !BASE_REF.test(doc.extends)) {
    fail(errors, file, 'extends', 'an overlay must declare the base it extends', null);
  }
  // An overlay speaks only through its operations. A `remove:` or a `nodes:`
  // block was silently ignored, leaving the operator with a graph they believe
  // they changed.
  checkKeys(Object.keys(doc), OVERLAY_KEYS, { file, prefix: '', label: 'an overlay key' }, errors);
  checkOps(doc, file, '', errors);
  checkRaisedChangesCode(doc, file, '', errors);

  if (doc.profiles !== undefined) {
    if (!isMap(doc.profiles)) {
      fail(errors, file, 'profiles', 'profiles must be a mapping of profile name to operations', null);
      return;
    }
    for (const [name, ops] of Object.entries(doc.profiles)) {
      if (!isMap(ops)) {
        fail(errors, file, `profiles.${name}`, 'a profile must be a mapping of operations', null);
        continue;
      }
      checkKeys(Object.keys(ops), PROFILE_KEYS, { file, prefix: `profiles.${name}.`, label: 'a profile key' }, errors);
      checkOps(ops, file, `profiles.${name}.`, errors);
      checkRaisedChangesCode(ops, file, `profiles.${name}.`, errors);
    }
  }
}

/**
 * That the overlay is being applied to the base it declares. Shape alone never
 * caught this: an overlay written for one workflow applies cleanly to another —
 * `tune` and `disable` name ids, and ids collide across workflows — and the
 * result hashes as a legitimate graph nobody wrote. Only in resolved mode is
 * there a base to compare against, which is why this check lives beside the
 * shape check rather than inside it.
 *
 * A named base is matched against the definition's own name; a path is matched
 * against the file it points at, so an eject may be extended by the path an
 * operator actually typed.
 */
function checkOverlayBase(overlay, definition, errors) {
  const declared = overlay?.doc?.extends;
  if (typeof declared !== 'string' || !BASE_REF.test(declared)) return;
  const named = bareWorkflowName(declared);

  if (named !== null) {
    const base = definition?.doc?.name;
    if (base === named) return;
    fail(errors, overlay.file, 'extends', `the overlay extends "${named}", but the definition is "${base}"`, null);
    return;
  }

  const source = definition?.file;
  if (typeof source !== 'string' || source === '') return;
  const wanted = path.resolve(path.dirname(overlay.file ?? '.'), declared);
  if (path.resolve(source) === wanted || path.basename(source) === path.basename(declared)) return;
  fail(errors, overlay.file, 'extends', `the overlay extends "${declared}", which is not the definition it was applied to`, null);
}

/**
 * That a base named by its workflow name exists, for an overlay judged on its
 * own. Resolved mode never needs this — the base is in hand — and a path-form
 * base is relative to a definition only resolved mode is given. What remains is
 * the overlay written for a workflow that is not there: it validated clean on
 * its shape and then had nothing to be applied to when a run looked for it.
 */
function checkOverlayBaseExists(overlay, project, errors) {
  const declared = overlay?.doc?.extends;
  if (typeof declared !== 'string' || !BASE_REF.test(declared)) return;
  const named = bareWorkflowName(declared);
  if (named === null || locateWorkflow(named, project) !== null) return;
  fail(errors, overlay.file, 'extends',
    `the overlay extends "${named}", but no workflow of that name exists: there is no built-in ${named} and no `
    + `${named}.yml in the project's .maister/workflows/ or its generated/. An overlay changes a workflow that exists; `
    + `a workflow of your own is written as .maister/workflows/${named}.yml`, null);
}

function checkOps(body, file, prefix, errors) {
  checkDisplayValues(body.display, file, prefix, errors);
  checkCompanionValues(body.html_companions, file, prefix, errors);
  checkKindValues(body.document_kinds, file, prefix, errors);
  checkBriefValues(body.brief, file, prefix, errors, { layered: true });

  if (body.disable !== undefined) {
    if (!Array.isArray(body.disable)) fail(errors, file, `${prefix}disable`, 'disable must be a sequence of node ids', null);
    else {
      for (const [index, id] of body.disable.entries()) {
        if (!NODE_ID.test(String(id))) {
          fail(errors, file, `${prefix}disable.${index}`, `"${id}" is not a node id`, null);
        }
      }
    }
  }

  if (body.tune !== undefined) {
    if (!isMap(body.tune)) {
      fail(errors, file, `${prefix}tune`, 'tune must be a mapping of node id to patch', null);
    } else {
      for (const [id, patch] of Object.entries(body.tune)) {
        const at = `${prefix}tune.${id}`;
        if (!NODE_ID.test(id)) fail(errors, file, at, `"${id}" is not a node id`, id);
        if (!isMap(patch)) {
          fail(errors, file, at, 'a tune entry must be a mapping', id);
          continue;
        }
        for (const key of Object.keys(patch)) {
          if (!TUNABLE.includes(key)) {
            fail(errors, file, `${at}.${key}`, `only ${TUNABLE.join(', ')} may be tuned; "${key}" may not`, id);
          }
        }
        if (patch.provider !== undefined && !HOSTS.includes(patch.provider)) {
          fail(errors, file, `${at}.provider`, `"${patch.provider}" is not a known provider`, id);
        }
        if (patch.with !== undefined && !isMap(patch.with)) {
          fail(errors, file, `${at}.with`,
            `a tuned with is a mapping laid over the node's own, key by key, with null deleting a key; ${describe(patch.with)} is not a mapping`, id);
        }
      }
    }
  }

  if (body.add !== undefined) {
    if (!isMap(body.add)) {
      fail(errors, file, `${prefix}add`, 'add must be a mapping of node id to node', null);
      return;
    }
    for (const [id, node] of Object.entries(body.add)) {
      const at = `${prefix}add.${id}`;
      if (!NODE_ID.test(id)) fail(errors, file, at, `"${id}" is not a node id`, id);
      if (!isMap(node)) {
        fail(errors, file, at, 'an added node must be a mapping', id);
        continue;
      }
      if (needsOf(node).length === 0) {
        fail(errors, file, `${at}.needs`, 'an added node must attach to the graph through needs', id);
      }
      if (node.before !== undefined) {
        if (!Array.isArray(node.before)) {
          fail(errors, file, `${at}.before`, 'before is a sequence of the node ids that wait for this one', id);
        } else {
          for (const [index, target] of node.before.entries()) {
            if (!NODE_ID.test(String(target))) fail(errors, file, `${at}.before.${index}`, `"${target}" is not a node id`, id);
          }
        }
      }
      // The node is judged as the graph will carry it, which is without
      // `before` and without an option's retired `grants` (`dropStaleGrants`).
      const { before: _before, ...shape } = node;
      if (isMap(shape.options)) {
        shape.options = Object.fromEntries(Object.entries(shape.options)
          .map(([key, option]) => [key, isMap(option) ? withoutGrants(option) : option]));
      }
      checkNodeShape(shape, id, at, file, errors, { added: true });
    }
  }
}
