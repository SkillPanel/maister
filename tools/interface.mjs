/**
 * The interface file: one generated description of a plugin tree's public
 * interface, written to `<root>/interface.json`.
 *
 *   node tools/interface.mjs --root <plugin dir> [--baseline <file>] [--check]
 *
 * Why this exists. A consumer pins a commit of the plugin and needs to know,
 * mechanically, what changed between two pins: which keys a gate request may
 * carry and their shapes, which verbs and refusals the engine has, which names
 * it registers. A hand-kept list drifts the first time nobody remembers it, so
 * every section here is read from the code that defines it:
 *
 * - `gate_request`, `question_answer`, `gate_answer` and `checkpoint`: the declared shapes the builders are held
 *   to and the aliases a request's keys are read under (`lib/interface-shapes.mjs`),
 *   and the subject kinds (`lib/gate-subject.mjs`);
 * - `state`: the writer's own vocabulary and schema version (`lib/state.mjs`),
 *   and the in-node question triage, a gate's triage, the summary key a
 *   step proposes a gate's family under, the summary keys only the classing
 *   write records, the summary keys that say which standards a step and its
 *   task groups applied — with the table's heading, its cap and the notes of
 *   reading it — a summary's risk item with its tags, and the values of
 *   `verification_context.suite_run` with the keys of `suite_rule` and
 *   `suite_search`, and where the implementation plan is
 *   (`lib/interface-shapes.mjs`, `lib/items.mjs`);
 * - `state.context_keys`: the context keys the engine knows, each as a
 *   definition declares it (`lib/context-shapes.mjs`), and `grammar.brief_keys`,
 *   what a node's `brief:` entry may hold (`lib/graph.mjs`);
 * - `grammar.guard_operators`: the operators a `when` guard joins its
 *   references with (`lib/graph.mjs`); `grammar.display_keys`, what a
 *   definition's `display:` block may carry, `grammar.gate_kinds`, the kinds
 *   of checkpoint a gate may be declared as, and `grammar.part_reference`, the
 *   one reference a part ask takes (`lib/display.mjs`); `grammar.gate_kinds_read`,
 *   the verb and flag a reader takes a definition's and a run's resolved gate
 *   kinds from (`lib/interface-shapes.mjs`);
 * - `documents` and `choices`: the kinds and warning names of the opening
 *   check, the reserved answer word, the keys of a recorded answer to an open
 *   choice and of `choices_owed` (`lib/companions.mjs`, `lib/document-opening.mjs`);
 * - `ask_again`: what opening a settled choice again takes and prints, and how
 *   a reader sees that one is open (`lib/interface-shapes.mjs`);
 * - `gate_prepare`: what an edition that prepares gates or steps lists, and what
 *   its module is handed (`lib/interface-shapes.mjs`);
 * - `engine.verbs`: the verb table in `workflow.mjs`, each verb's flags as it
 *   declares them, and its refusals found by following the verb's handler
 *   through every function it can reach (`refusalsByVerb`); `engine.runner_step`,
 *   what `runner-step` prints beside an implementation step's next move
 *   (`lib/interface-shapes.mjs`);
 * - `agents`, `skills`, `commands`: the directories; `hooks`: `hooks/hooks.json`;
 *   `mcp`: the servers the manifest ships and the tool names shipped files name;
 * - `update_branch.result`: the result file `update-branch` leaves
 *   (`lib/interface-shapes.mjs`);
 * - `workflow_declarations`: what a definition may declare about itself
 *   (`lib/interface-shapes.mjs`), and what each built-in's definition says;
 * - `subagents.handed_in`: the variable a session's starter hands a ladder in
 *   by, what the ladder holds and the record the freeze keeps of it
 *   (`lib/interface-shapes.mjs`);
 * - `host`: the hosts the engine knows, the variable a launcher hands the
 *   asking session's id in and the variable each host names its own session
 *   in (`lib/interface-shapes.mjs`, from `lib/host.mjs`), and under
 *   `questions.codex` the question call a Codex build prints — the tool, its
 *   limits, a question's keys, the label map's file, the `question:` line and
 *   the lines above a typed question (`lib/interface-shapes.mjs`, from
 *   `lib/ask-record.mjs`); under `questions.agy` the same for an Antigravity
 *   CLI build, whose tool takes no limits; and under `questions.opencode` the
 *   same for an opencode build, with the label map's shape, an array in call
 *   order;
 * - `mockup_studio`: the mockup studio's workflow, its layout, the shape of
 *   every file a turn writes, the capture constants with the reasons a screen
 *   is not pictured, and the script with the verbs a reader of a mockups
 *   folder calls (`skills/mockup-studio/scripts/lib/shapes.mjs`);
 * - `candidate_store`: the standard candidate store's folder, a candidate
 *   file's keys and the closing record each state leaves, the queue's document
 *   with and without its closed list, every verb of the store's script with its
 *   flags and refusals, the decisions file and the report on it, and under
 *   `rule_edits` the standards script's edits verb with its file, report and
 *   refusals (the plugin's `lib/standards-shapes.mjs`, which both scripts take
 *   them from).
 *
 * The version. `interface_version` is `MAJOR.MINOR`, worked out against the
 * file it replaces (`--baseline`, by default the file on disk): nothing changed
 * keeps it; only additions raise the minor; a removal, or a changed type,
 * required flag or value, raises the major. A state entry removed or changed
 * while `STATE_SCHEMA_VERSION` stayed put is refused, with what to raise.
 *
 * `--check` writes nothing and exits 1 when the file on disk is not what this
 * would write. Development tooling: it ships with nothing, and reads a plugin
 * tree without changing anything but that one file. Zero dependencies, Node >= 20.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const FILE = 'interface.json';
const ENGINE = 'skills/workflow-engine/scripts';

/** What the file says about itself, for a reader who opens it cold. */
const GENERATED = 'Generated by make build from this plugin\'s code; never edited by hand. '
  + 'interface_version is MAJOR.MINOR: a minor step only adds (a key, a verb, a refusal, a name, a value); '
  + 'a major step removes something, or changes a type, a required flag or a value.';

// ---------------------------------------------------------------------------
// entry point
// ---------------------------------------------------------------------------

async function main(argv) {
  const flags = parseFlags(argv);
  const root = path.resolve(flags.root);
  const target = path.join(root, FILE);
  const baselineFile = flags.baseline ? path.resolve(flags.baseline) : target;
  const baseline = readJson(baselineFile);
  const description = await describe(root);
  const document = versioned(description, baseline);
  const text = `${JSON.stringify(document, null, 2)}\n`;
  if (flags.check) {
    const onDisk = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
    if (onDisk === text) return 0;
    process.stderr.write(`interface: ${path.relative(process.cwd(), target) || target} differs from a fresh build — run make build and commit the result\n`);
    return 1;
  }
  fs.writeFileSync(target, text);
  process.stdout.write(`${path.relative(process.cwd(), target) || target} ${document.interface_version}\n`);
  return 0;
}

function parseFlags(argv) {
  const flags = { root: null, baseline: null, check: false };
  for (let i = 0; i < argv.length; i += 1) {
    const [name, inline] = argv[i].split(/=(.*)/s);
    const value = () => (inline !== undefined ? inline : argv[++i]);
    if (name === '--root') flags.root = value();
    else if (name === '--baseline') flags.baseline = value();
    else if (name === '--check') flags.check = true;
    else throw new Error(`unknown argument ${argv[i]}; usage: node tools/interface.mjs --root <plugin dir> [--baseline <file>] [--check]`);
  }
  if (!flags.root) throw new Error('--root <plugin dir> is required');
  return flags;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// the description
// ---------------------------------------------------------------------------

/** Everything but the version, read from the tree at `root`. */
export async function describe(root) {
  const load = relative => import(pathToFileURL(path.join(root, ENGINE, relative)).href);
  const shapes = await load('lib/interface-shapes.mjs');
  const state = await load('lib/state.mjs');
  const graph = await load('lib/graph.mjs');
  const items = await load('lib/items.mjs');
  const record = await load('lib/point-record.mjs');
  const display = await load('lib/display.mjs');
  const stages = await load('lib/stages.mjs');
  const { CONTEXT_SHAPES } = await load('lib/context-shapes.mjs');
  const { SUBJECT_KINDS } = await load('lib/gate-subject.mjs');
  const { STEP_ROLES } = await load('lib/step-role.mjs');
  const companions = await load('lib/companions.mjs');
  const opening = await load('lib/document-opening.mjs');
  const studio = await load('../../mockup-studio/scripts/lib/shapes.mjs');
  const standards = await import(pathToFileURL(path.join(root, 'lib/standards-shapes.mjs')).href);
  const { verbs, runners } = verbTable(fs.readFileSync(path.join(root, ENGINE, 'workflow.mjs'), 'utf8'));
  const refusals = refusalsByVerb(path.join(root, ENGINE), verbs, runners);
  const { readDefinition } = await load('lib/definition.mjs');
  const workflows = path.join(root, 'skills/workflow-engine/workflows');
  const builtins = names(workflows, entry => entry.isFile() && entry.name.endsWith('.yml'), name => name.slice(0, -4));

  return sorted({
    gate_request: { keys: declared(shapes.GATE_REQUEST), aliases: { ...shapes.REQUEST_ALIASES }, asked_text_note: shapes.ASKED_TEXT_NOTE, taken_back_note: shapes.TAKEN_BACK_NOTE },
    question_answer: { keys: declared(shapes.QUESTION_ANSWER) },
    gate_answer: { keys: declared(shapes.GATE_ANSWER), note_limits: { ...shapes.NOTE_LIMITS }, unread_note: shapes.UNREAD_NOTE },
    gate_prepare: { list_keys: declared(shapes.GATE_PREPARE_LIST), call_keys: declared(shapes.GATE_PREPARE_CALL) },
    checkpoint: {
      version: shapes.CHECKPOINT_VERSION,
      kinds: Object.values(shapes.CHECKPOINT_KIND),
      subject_kinds: SUBJECT_KINDS.map(each => each.kind),
      keys: Object.fromEntries(Object.entries(shapes.CHECKPOINT_KEYS).map(([kind, shape]) => [kind, declared(shape)])),
      withheld_note: shapes.WITHHELD_NOTE,
      accepted_line_note: shapes.ACCEPTED_LINE_NOTE,
    },
    state: {
      schema_version: state.STATE_SCHEMA_VERSION,
      patch_keys: state.PATCH_KEYS,
      top_level_blocks: state.TOP_LEVEL_BLOCKS,
      context_blocks: state.CONTEXT_BLOCKS,
      context_keys: Object.keys(CONTEXT_SHAPES),
      workflow_keys: state.WORKFLOW_KEYS,
      node_keys: state.NODE_KEYS,
      node_statuses: state.NODE_STATUSES,
      writer_fields: state.WRITER_FIELDS,
      clock_fields: state.CLOCK_FIELDS,
      pending_gate_keys: state.PENDING_KEYS,
      pending_gate_optional_keys: state.PENDING_OPTIONAL_KEYS,
      parent_keys: state.PARENT_KEYS,
      question_triage: { keys: declared(shapes.QUESTION_TRIAGE) },
      gate_triage: { keys: declared(shapes.GATE_TRIAGE) },
      summary_gate_keys: declared(shapes.SUMMARY_GATE_KEYS),
      summary_writer_keys: declared(shapes.SUMMARY_WRITER_KEYS),
      summary_subrun_keys: declared(shapes.SUMMARY_SUBRUN_KEYS),
      summary_outcome: { keys: declared(shapes.SUMMARY_OUTCOME_KEYS), max: shapes.OUTCOME_TITLE_MAX },
      summary_standards: {
        section: shapes.STANDARDS_SECTION,
        cap: shapes.STANDARDS_CAP,
        keys: declared(shapes.SUMMARY_STANDARDS_KEYS),
        writer_keys: shapes.SUMMARY_STANDARDS_WRITER_KEYS,
        notes: shapes.STANDARD_NOTES,
      },
      summary_verification: {
        results: shapes.REQUIREMENT_RESULTS,
        keys: declared(shapes.SUMMARY_VERIFICATION_KEYS),
        writer_keys: shapes.SUMMARY_VERIFICATION_WRITER_KEYS,
        refs_note: shapes.REQUIREMENT_REFS_NOTE,
        check_keys: declared(shapes.SUMMARY_CHECK_KEYS),
      },
      summary_change: { results: shapes.CHANGE_RESULTS, reason_max: shapes.CHANGE_REASON_MAX, keys: declared(shapes.SUMMARY_CHANGE_KEYS) },
      summary_risk: { tags: items.RISK_TAGS, keys: declared(shapes.SUMMARY_RISK), notes: { ...shapes.WEIGHT_NOTES, ...shapes.MARK_NOTES } },
      points: { opens: record.OPENING, closes: record.CLOSING, changes_nothing: record.ASIDE, note: shapes.POINTS_NOTE, check_note: shapes.CHECK_POINTS_NOTE },
      verification_suite: { runs: shapes.SUITE_RUNS, rule: { keys: declared(shapes.SUITE_RULE) }, search: { keys: declared(shapes.SUITE_SEARCH) } },
      implementation_plan: { ...shapes.PLAN_LOCATION },
      second_check: { task_key: 'second_check', keys: declared(shapes.SECOND_CHECK_LINK) },
      reopened: { entries: shapes.REOPENED_ENTRIES },
    },
    grammar: {
      guard_operators: graph.GUARD_OPERATORS,
      display_keys: graph.DISPLAY_KEYS,
      brief_keys: graph.BRIEF_KEYS,
      step_roles: STEP_ROLES,
      gate_kinds: display.GATE_KINDS,
      gate_kinds_read: shapes.GATE_KINDS_READ,
      part_reference: display.PART_REFERENCE,
      stage_keys: stages.STAGE_KEYS,
      stage_values: stages.STAGE_VALUES,
      stage_preset_keys: stages.PRESET_KEYS,
      stage_entry_keys: stages.STAGE_ENTRY_KEYS,
      stage_sources: stages.STAGE_SOURCES,
      stage_reference: stages.STAGE_REFERENCE,
    },
    documents: documentsOf(root, companions.DOCUMENT_KINDS, opening.warningLine),
    choices: {
      answer_option: shapes.CHOICES_OPTION,
      open_note: shapes.OPEN_NOTE,
      left_open_note: shapes.LEFT_OPEN_NOTE,
      answered_in_note: shapes.ANSWERED_IN_NOTE,
      unmatched_answers_note: shapes.UNMATCHED_NOTE,
      leaning_note: shapes.LEANING_NOTE,
      decision_keys: DECISION_KEYS,
      owed: { verb: 'resume-check', key: 'choices_owed', keys: OWED_KEYS },
    },
    ask_again: {
      verb: 'ask-again',
      input: declared(shapes.ASK_AGAIN_INPUT),
      result: declared(shapes.ASK_AGAIN_RESULT),
      listed: declared(shapes.ASK_AGAIN_CHOICE),
      held: { code: 'state-choice-open', verb: 'resume-check', key: 'choice_open', keys: CHOICE_OPEN_KEYS },
    },
    engine: {
      verbs: Object.fromEntries(Object.entries(verbs).map(([verb, { flags }]) => [verb, { flags, refusals: refusals[verb] }])),
      runner_step: declared(shapes.RUNNER_STEP_FACTS),
      run_complete: declared(shapes.RUN_COMPLETE_FACTS),
    },
    agents: names(path.join(root, 'agents'), entry => entry.isFile() && entry.name.endsWith('.md'), name => name.slice(0, -3)),
    skills: names(path.join(root, 'skills'), entry => entry.isDirectory() && fs.existsSync(path.join(root, 'skills', entry.name, 'SKILL.md'))),
    commands: names(path.join(root, 'commands'), entry => entry.isFile() && entry.name.endsWith('.md'), name => name.slice(0, -3)),
    hooks: hooksOf(root),
    mcp: mcpOf(root, graph.pluginManifest),
    mockup_studio: {
      workflow: studio.WORKFLOW_NAME,
      node: studio.TURN_NODE,
      inputs: declared(studio.TURN_INPUTS),
      returns: declared(studio.TURN_RESULT_KEYS),
      run_record: { values: declared(studio.RUN_RECORD.values), artifacts: declared(studio.RUN_RECORD.artifacts) },
      next_turn: studio.NEXT_TURN,
      layout: studio.LAYOUT,
      versions_index: declared(studio.VERSIONS_INDEX_KEYS),
      manifest: declared(studio.MANIFEST_KEYS),
      mockups_json: declared(studio.MOCKUPS_JSON_KEYS),
      grounding: {
        location: `${studio.TURN_INPUTS.grounding.default}/grounding.json`,
        schema_version: studio.GROUNDING_SCHEMA_VERSION,
        keys: declared(studio.GROUNDING_KEYS),
      },
      degraded_reasons: studio.DEGRADED_REASONS,
      formats: studio.FORMATS,
      fidelities: studio.FIDELITIES,
      capture: { ...studio.CAPTURE, not_pictured_reasons: studio.NOT_PICTURED_REASONS, picture_lines: studio.PICTURE_LINES },
      script: studio.TURN_SCRIPT,
      verbs: scriptVerbs(studio.SCRIPT_VERBS),
    },
    candidate_store: candidateStore(standards),
    update_branch: {
      result: {
        version: shapes.UPDATE_BRANCH_RESULT_VERSION,
        file: shapes.UPDATE_BRANCH_RESULT_FILE,
        outcomes: shapes.UPDATE_BRANCH_OUTCOMES,
        base_statuses: shapes.UPDATE_BRANCH_BASE_STATUSES,
        deciders: shapes.UPDATE_BRANCH_DECIDERS,
        keys: declared(shapes.UPDATE_BRANCH_RESULT),
      },
    },
    subagents: {
      handed_in: {
        variable: shapes.HANDED_IN_VARIABLE,
        state_key: shapes.HANDED_IN_STATE_KEY,
        keys: declared(shapes.HANDED_IN_LADDER),
        record: declared(shapes.HANDED_IN_RECORD),
      },
    },
    host: {
      hosts: shapes.HOSTS,
      session: {
        variable: shapes.MAISTER_SESSION_ID,
        own: shapes.OWN_SESSION_VARIABLES,
      },
      questions: {
        codex: {
          ...shapes.CODEX_ASK,
          keys: declared(shapes.CODEX_QUESTION),
          label_map: shapes.ASK_LABELS,
          line: shapes.QUESTION_LINE.codex,
          typed: shapes.TYPED_LINE,
        },
        agy: {
          ...shapes.AGY_ASK,
          keys: declared(shapes.AGY_QUESTION),
          label_map: shapes.ASK_LABELS,
          line: shapes.QUESTION_LINE.agy,
          typed: shapes.TYPED_LINE,
        },
        opencode: {
          ...shapes.OPENCODE_ASK,
          keys: declared(shapes.OPENCODE_QUESTION),
          label_map: shapes.ASK_LABELS,
          label_shape: declaration(shapes.OPENCODE_LABELS),
          line: shapes.QUESTION_LINE.opencode,
          typed: shapes.TYPED_LINE,
        },
      },
    },
    workflows: builtins,
    workflow_declarations: {
      keys: declared(shapes.WORKFLOW_DECLARATIONS),
      builtins: Object.fromEntries(builtins.map(name => [name, declarationsOf(path.join(workflows, `${name}.yml`), shapes.WORKFLOW_DECLARATIONS, readDefinition)])),
    },
  });
}

/**
 * The keys of a recorded answer to an open product choice on a gate's
 * decisions, beside the ones every decision has, and the keys of an entry of
 * `resume-check`'s `choices_owed`. Written by `state.mjs` and `resume-check.mjs`.
 */
const DECISION_KEYS = ['answer', 'answered_in', 'choice', 'left_open', 'node', 'question', 'redo', 'way'];
const OWED_KEYS = ['answer', 'choice', 'documents', 'node', 'question'];

/** The keys of `resume-check`'s `choice_open`, there while a choice opened again waits for a person. */
const CHOICE_OPEN_KEYS = ['choices', 'node', 'stage'];

/**
 * The opening check's surface: the kinds a definition, an overlay or a profile
 * may declare a document as under `document_kinds`, the warnings the freeze
 * gives for an entry that checks nothing (the names `graph.mjs` registers) and
 * the warning a closing write prints for an opening that fails, as the
 * check's own line spells it.
 */
function documentsOf(root, kinds, warningLine) {
  const graph = fs.readFileSync(path.join(root, ENGINE, 'lib/graph.mjs'), 'utf8');
  const warnings = [...new Set(graph.match(/document-kind-[a-z-]+(?=:\$\{)/g) ?? [])].sort();
  return {
    kinds,
    declared_in: ['definition', 'overlay', 'profile'],
    key: 'document_kinds',
    warnings,
    opening_warning: /^warning: ([a-z-]+):/.exec(warningLine('x', []))[1],
  };
}

/**
 * The mockup studio's script verbs: flags and switches as bare names, the
 * refusals it owns (code to message), the existing codes it also answers with,
 * and each printed result (`plan`, `check`, `result`) as a declaration.
 */
function scriptVerbs(verbs) {
  return Object.fromEntries(Object.entries(verbs).map(([verb, { flags, switches, refusals, other_refusals: others, ...printed }]) => [verb, {
    flags,
    switches,
    refusals: { ...refusals },
    other_refusals: others,
    ...Object.fromEntries(Object.entries(printed).map(([call, shape]) => [call, declared(shape)])),
  }]));
}

/**
 * The candidate store's section: the store's own shapes and its script's
 * verbs, and under `rule_edits` the edits verb, which is the standards
 * script's and writes rules, not the store.
 */
function candidateStore(shapes) {
  const verbs = Object.fromEntries(Object.entries(shapes.CANDIDATE_VERBS).map(([verb, spec]) => [verb, { flags: spec.flags, refusals: { ...spec.refusals } }]));
  Object.assign(verbs.decisions, {
    file: { version: shapes.FILE_VERSION, keys: declared(shapes.DECISIONS_FILE) },
    report: declared(shapes.DECISIONS_REPORT),
    invalid: { ...shapes.DECISIONS_INVALID },
    left_out: { ...shapes.DECISIONS_LEFT_OUT },
  });
  return {
    location: shapes.STORE_LOCATION,
    script: shapes.STORE_SCRIPT,
    states: shapes.STATES,
    reported_states: shapes.REPORTED_STATES,
    record: declared(shapes.RECORD),
    sighting: declared(shapes.SIGHTING),
    closed: Object.fromEntries(Object.entries(shapes.CLOSED).map(([state, shape]) => [state, declared(shape)])),
    queue: {
      closed_flag: shapes.CLOSED_FLAG,
      document: declared(shapes.QUEUE_DOCUMENT),
      document_with_closed: declared(shapes.QUEUE_DOCUMENT_WITH_CLOSED),
      entry: declared(shapes.QUEUE_ENTRY),
      closed_counts: declared(shapes.CLOSED_COUNTS),
      closed_entry: declared(shapes.CLOSED_ENTRY),
      closing_record: declared(shapes.CLOSING_RECORD),
    },
    verbs,
    rule_edits: {
      script: shapes.EDITS_SCRIPT,
      verb: shapes.EDITS_VERB,
      flags: shapes.EDITS_FLAGS,
      file: { version: shapes.FILE_VERSION, keys: declared(shapes.EDITS_FILE), kinds: shapes.EDIT_KINDS },
      report: declared(shapes.EDITS_REPORT),
      invalid: { ...shapes.EDITS_INVALID },
      refusals: { ...shapes.EDITS_REFUSED },
    },
  };
}

/**
 * What one definition declares, every key spelled out with its default filled
 * in. Strict: a definition that cannot be read stops the build rather than
 * reading as the default.
 */
function declarationsOf(file, shape, readDefinition) {
  const { doc, errors } = readDefinition(file);
  if (errors.length) throw new Error(`${path.basename(file)}: ${errors[0].message}`);
  return Object.fromEntries(Object.entries(shape).map(([key, spec]) => [key, doc[key] ?? spec.default]));
}

/** A shape declaration as the file carries it: every key's type, required flag, and what it holds. */
function declared(shape) {
  return Object.fromEntries(Object.entries(shape).map(([key, spec]) => [key, declaration(spec)]));
}

function declaration(spec) {
  const out = { type: spec.type };
  if (spec.required !== undefined) out.required = spec.required;
  if (spec.values) out.values = spec.values;
  if (spec.see) out.see = spec.see;
  for (const key of ['default', 'maps_to', 'input_type', 'value_type', 'path']) {
    if (spec[key] !== undefined) out[key] = spec[key];
  }
  if (spec.keys) out.keys = declared(spec.keys);
  if (spec.items) out.items = declaration(spec.items);
  return out;
}

function names(dir, keep, name = each => each) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).filter(keep).map(entry => name(entry.name)).sort();
}

/**
 * The events `hooks/hooks.json` registers, each with its matchers (`*` for
 * none), and the hooks modules it names. A tree with no `hooks/hooks.json`
 * may carry a root `hooks.json` of named hooks instead (the Antigravity
 * CLI's): each top-level key a hook's name, mapping events to their entries,
 * which are flattened here into one registration per event.
 */
function hooksOf(root) {
  const config = fs.existsSync(path.join(root, 'hooks/hooks.json'))
    ? readJson(path.join(root, 'hooks/hooks.json')) ?? {}
    : namedHooks(readJson(path.join(root, 'hooks.json')));
  const events = {};
  for (const [event, entries] of Object.entries(config.hooks ?? {})) {
    events[event] = [...new Set((entries ?? []).map(entry => entry.matcher ?? '*'))].sort();
  }
  const modules = (config.modules ?? []).map(each => path.posix.basename(each)).sort();
  return { events, modules };
}

/** A root `hooks.json` of named hooks, as the shape `hooksOf` reads: its events' entries gathered across the names. */
function namedHooks(config) {
  const hooks = {};
  for (const events of Object.values(isMap(config) ? config : {})) {
    for (const [event, entries] of Object.entries(isMap(events) ? events : {})) {
      hooks[event] = [...(hooks[event] ?? []), ...(Array.isArray(entries) ? entries : [])];
    }
  }
  return { hooks };
}

/**
 * The MCP servers the tree ships, and the MCP tool names its shipped files name.
 * The manifest is the one the engine reads (`pluginManifest`): Codex's tree
 * carries `.codex-plugin/plugin.json`, the others `.claude-plugin/plugin.json`.
 */
function mcpOf(root, pluginManifest) {
  const manifest = pluginManifest(root) ?? {};
  const bundled = readJson(path.join(root, '.mcp.json')) ?? {};
  const servers = [...new Set([
    ...Object.keys(isMap(manifest.mcpServers) ? manifest.mcpServers : {}),
    ...Object.keys(isMap(bundled.mcpServers) ? bundled.mcpServers : {}),
  ])].sort();
  const tools = new Set();
  for (const file of shippedFiles(root)) {
    const text = fs.readFileSync(file, 'utf8');
    for (const [name] of text.matchAll(/mcp__[A-Za-z0-9-]+(?:__[A-Za-z0-9_*-]*)?/g)) tools.add(name);
    // A host's own spelling, `<server>/<tool>`, in an agent's tool allowlist.
    for (const [line] of text.matchAll(/^tools:.*$/gm)) {
      for (const [, name] of line.matchAll(/"([A-Za-z0-9_-]+\/[A-Za-z0-9_*-]+)"/g)) tools.add(name);
    }
  }
  return { servers, tools: [...tools].sort() };
}

function shippedFiles(root) {
  const found = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(?:md|mjs|json|yml)$/.test(entry.name) && full !== path.join(root, FILE)) found.push(full);
    }
  };
  walk(root);
  return found.sort();
}

const isMap = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** `value` with every map's keys in order, so the file diffs line for line between two commits. */
function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted);
  if (!isMap(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])]));
}

// ---------------------------------------------------------------------------
// the verb table
// ---------------------------------------------------------------------------

/**
 * `VERBS` (verb → module and flags) and `RUNNERS` (verb → handler), read from
 * `workflow.mjs` as written. Strict: a line in either table this cannot read,
 * or a verb in one and not the other, stops the build rather than leaving a
 * verb out of the file.
 */
export function verbTable(source) {
  const block = name => {
    const match = source.match(new RegExp(`^const ${name} = \\{\\n([\\s\\S]*?)^\\};`, 'm'));
    if (!match) throw new Error(`workflow.mjs: no ${name} table`);
    return match[1].split('\n').filter(line => line.trim() !== '' && !line.trim().startsWith('//'));
  };
  const verbs = {};
  for (const line of block('VERBS')) {
    const match = line.match(/^\s*'?([a-z][a-z-]*)'?:\s*\{\s*module:\s*'([^']+)',\s*flags:\s*\[([^\]]*)\]\s*\},?\s*$/);
    if (!match) throw new Error(`workflow.mjs: cannot read this VERBS line: ${line.trim()}`);
    const flags = [...match[3].matchAll(/'([^']+)'/g)].map(each => each[1]);
    verbs[match[1]] = { module: match[2], flags: flags.sort() };
  }
  const runners = {};
  for (const line of block('RUNNERS')) {
    const match = line.match(/^\s*'?([a-z][a-z-]*)'?:\s*([A-Za-z_$][\w$]*),?\s*$/);
    if (!match) throw new Error(`workflow.mjs: cannot read this RUNNERS line: ${line.trim()}`);
    runners[match[1]] = match[2];
  }
  const missing = [...Object.keys(verbs).filter(verb => !runners[verb]), ...Object.keys(runners).filter(verb => !verbs[verb])];
  if (missing.length) throw new Error(`workflow.mjs: VERBS and RUNNERS disagree on ${missing.join(', ')}`);
  return { verbs, runners };
}

// ---------------------------------------------------------------------------
// the refusals each verb raises
// ---------------------------------------------------------------------------

/** A refusal code's spelling: lower-case words joined by hyphens, two at least. */
const CODE = '[a-z][a-z0-9]*(?:-[a-z0-9]+)+';

/**
 * The refusal codes each verb can raise: every function reachable from the
 * verb's handler in `workflow.mjs` — through same-file references, imports,
 * namespace members and the handler's own module loads — and every code raised
 * in one of them, in the forms the engine raises them:
 *
 * - `refuse('code', …)`, `refused…('code', …)`, `new Refusal('code', …)`, or
 *   the same with a constant (`refuse(NAME)`, `refuse(NAME.key)`);
 * - an `errors: [{ code: 'code' | NAME.key, … }]` result;
 * - `codes: NAME`, a write primitive's code table;
 * - `code: NAME.key`, where `NAME` is a module's refusal table;
 * - in `workflow.mjs`, a `code: …` line written to stderr, or a constant
 *   holding one;
 * - a code spelled after the verb, `refuse(`${verb}-not-running`)`, as the
 *   verb being walked spells it.
 *
 * Two places stop the walk, because what is raised there never reaches the
 * verb's caller as a refusal: the body of a `try` whose `catch` neither throws
 * nor returns errors (a projection written after the state landed, kept as a
 * warning), and a call into another verb's entry whose result the caller does
 * not pass on (the state writer reading a gate's labels from `gateBrief`).
 * Elsewhere it over-reaches rather than under-reaches: a function is reached
 * when its name is mentioned in reachable code, comments and strings aside.
 */
export function refusalsByVerb(scriptsDir, verbs, runners) {
  const modules = new Map();
  const moduleOf = file => {
    if (!modules.has(file)) modules.set(file, fs.existsSync(file) ? parseModule(file) : null);
    return modules.get(file);
  };
  const entry = path.join(scriptsDir, 'workflow.mjs');
  const lib = path.join(scriptsDir, 'lib');
  const moving = moduleOf(entry)?.source.match(/^const MOVING = .*$/m)?.[0] ?? '';
  const handlerTargets = verb => {
    const module = moduleOf(entry);
    const chunk = module?.chunks.get(runners[verb]);
    return chunk ? referencesOf(module, chunk, lib, verbs).filter(each => each.loaded) : [];
  };
  const entries = new Map(Object.keys(verbs).map(verb => [verb, new Set(handlerTargets(verb).map(each => `${each.file}#${each.name}`))]));

  const result = {};
  for (const verb of Object.keys(verbs)) {
    const others = new Set([...entries].filter(([other]) => other !== verb).flatMap(([, set]) => [...set]));
    for (const own of entries.get(verb)) others.delete(own);
    const codes = new Set();
    const seen = new Set();
    const queue = [[entry, runners[verb]]];
    while (queue.length) {
      const [file, name] = queue.shift();
      const key = `${file}#${name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const module = moduleOf(file);
      const chunk = module?.chunks.get(name);
      if (!chunk) continue;
      const swallowed = swallowingTries(module, chunk);
      const live = at => !swallowed.some(([from, to]) => at >= from && at < to);
      for (const { code, suffix, at } of codesIn(module, chunk, file === entry)) if (live(at)) codes.add(code ?? `${verb}${suffix}`);
      for (const target of referencesOf(module, chunk, lib, verbs)) {
        if (!live(target.at)) continue;
        const targetKey = `${target.file}#${target.name}`;
        if (others.has(targetKey) && !passesOn(module, chunk, target.local)) continue;
        queue.push([target.file, target.name]);
      }
    }
    // A verb that moves a run is refused in `main`, before its handler, while a choice opened again waits.
    if (moving.includes(`'${verb}'`)) codes.add('state-choice-open');
    result[verb] = [...codes].sort();
  }
  return result;
}

/**
 * The stretches of a chunk, as offsets into it, that sit in a `try` whose
 * `catch` neither throws nor returns errors: whatever is raised there is
 * caught and kept, never reported.
 */
function swallowingTries(module, chunk) {
  const code = module.code.slice(chunk.start, chunk.end);
  const original = module.source.slice(chunk.start, chunk.end);
  const ranges = [];
  for (const match of code.matchAll(/\btry\s*\{/g)) {
    const tryEnd = closing(code, match.index + match[0].length - 1);
    if (tryEnd === -1) continue;
    const rest = code.slice(tryEnd + 1).match(/^\s*catch\s*(?:\([^)]*\))?\s*\{/);
    if (!rest) continue;
    const catchOpen = tryEnd + 1 + rest[0].length - 1;
    const catchEnd = closing(code, catchOpen);
    if (catchEnd === -1) continue;
    if (!/\bthrow\b|\berrors\b/.test(original.slice(catchOpen, catchEnd))) ranges.push([match.index, tryEnd + 1]);
  }
  return ranges;
}

/** The offset of the brace closing the one at `open`, in code with strings and comments blanked. */
function closing(code, open) {
  let depth = 0;
  for (let i = open; i < code.length; i += 1) {
    if (code[i] === '{') depth += 1;
    else if (code[i] === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Whether a chunk passes on what its call to `local` returns: returns it, spreads it, or reads its errors. */
function passesOn(module, chunk, local) {
  if (!local) return true;
  const text = module.source.slice(chunk.start, chunk.end);
  const name = local.replace(/[$]/g, '\\$');
  if (new RegExp(`return\\s+(?:await\\s+)?${name}\\(`).test(text)) return true;
  for (const [, variable] of text.matchAll(new RegExp(`(?:const|let|var)?\\s*([\\w$]+)\\s*=\\s*(?:await\\s+)?${name}\\(`, 'g'))) {
    if (new RegExp(`return\\s+${variable}\\b|\\.\\.\\.${variable}\\b|\\b${variable}\\.errors\\b`).test(text)) return true;
  }
  return false;
}

/** A module read for the scan: its top-level chunks by name, and its imports by local name. */
function parseModule(file) {
  const source = fs.readFileSync(file, 'utf8');
  const code = blanked(source);
  const lines = source.split('\n');
  const codeLines = code.split('\n');
  const chunks = new Map();
  let current = null;
  let offset = 0;
  const open = (name, start) => {
    current = { name, start, end: start };
    if (name !== null && !chunks.has(name)) chunks.set(name, current);
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = codeLines[i];
    if (/^[^\s})\]]/.test(line)) {
      const declared = line.match(/^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\s*\*?\s*|class\s+|(?:const|let|var)\s+)([A-Za-z_$][\w$]*)/);
      open(declared ? declared[1] : null, offset);
      // `const { a, b } = ns;` makes `a` and `b` names of their own.
      const destructured = line.match(/^(?:const|let|var)\s*\{([^}]*)\}\s*=\s*([A-Za-z_$][\w$]*)/);
      if (destructured) {
        for (const each of destructured[1].split(',').map(part => part.trim()).filter(Boolean)) {
          const [from, as = from] = each.split(/\s*:\s*/);
          chunks.set(as, { name: as, start: offset, end: offset + line.length, alias: { namespace: destructured[2], name: from } });
        }
      }
    }
    offset += line.length + 1;
    if (current) current.end = offset;
  }

  const imports = new Map();
  for (const match of source.matchAll(/^import\s+([\s\S]*?)\s+from\s+'([^']+)';/gm)) {
    const from = path.resolve(path.dirname(file), match[2]);
    if (!match[2].startsWith('.')) continue;
    const clause = match[1];
    const namespace = clause.match(/\*\s+as\s+([A-Za-z_$][\w$]*)/);
    if (namespace) imports.set(namespace[1], { file: from, name: '*' });
    const named = clause.match(/\{([\s\S]*)\}/);
    if (named) {
      for (const each of named[1].split(',').map(part => part.trim()).filter(Boolean)) {
        const [name, as = name] = each.split(/\s+as\s+/);
        imports.set(as, { file: from, name });
      }
    }
  }
  return { file, source, code, chunks, imports };
}

/**
 * Where a chunk's code leads: `{file, name, at, local, loaded}` for each other
 * chunk, here or in an imported module, that it names — `at` its offset in the
 * chunk, `local` the name it is called by here, `loaded` when a handler reached
 * it through a module it loaded by name.
 */
function referencesOf(module, chunk, lib, verbs) {
  const targets = [];
  const text = module.code.slice(chunk.start, chunk.end);
  if (chunk.alias) {
    const target = module.imports.get(chunk.alias.namespace);
    if (target) targets.push({ file: target.file, name: chunk.alias.name, at: 0, local: null });
    return targets;
  }
  for (const match of text.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)(?:\s*\.\s*([A-Za-z_$][\w$]*))?/g)) {
    const [, name, member] = match;
    if (name === chunk.name) continue;
    const imported = module.imports.get(name);
    if (imported) {
      if (imported.name === '*') {
        if (member) targets.push({ file: imported.file, name: member, at: match.index, local: null });
      } else targets.push({ file: imported.file, name: imported.name, at: match.index, local: name });
    } else if (module.chunks.has(name)) targets.push({ file: module.file, name, at: match.index, local: name });
  }
  // The handlers load a module by its VERBS entry or its file name, and call
  // into it by name: through `entryOf(<module>, 'fn', …)` or `<module>.fn(…)`.
  const original = module.source.slice(chunk.start, chunk.end);
  const fileOf = (verb, literal) => {
    if (literal) return path.join(lib, literal);
    return verbs[verb] ? path.join(lib, verbs[verb].module) : null;
  };
  const load = String.raw`await\s+loadModule\(\s*(?:VERBS(?:\[\s*'([\w-]+)'\s*\]|\.([\w$]+))\.module|'([\w.-]+)')\s*\)`;
  const loaded = new Map();
  for (const match of original.matchAll(new RegExp(String.raw`(?:const|let)\s+([\w$]+)\s*=\s*${load}`, 'g'))) {
    const file = fileOf(match[2] ?? match[3], match[4]);
    if (file) loaded.set(match[1], file);
  }
  for (const match of original.matchAll(new RegExp(String.raw`entryOf\(\s*(?:([\w$]+)|${load})\s*,\s*'([\w$]+)'`, 'g'))) {
    const file = match[1] ? loaded.get(match[1]) : fileOf(match[2] ?? match[3], match[4]);
    if (file) targets.push({ file, name: match[5], at: match.index, local: null, loaded: true });
  }
  for (const [variable, file] of loaded) {
    for (const match of original.matchAll(new RegExp(String.raw`(?<![\w$.])${variable}\.([\w$]+)\s*\(`, 'g'))) {
      targets.push({ file, name: match[1], at: match.index, local: null, loaded: true });
    }
  }
  return targets;
}

/** The refusal codes a chunk raises, constants resolved: `{code, at}`, `at` the offset in the chunk. */
function codesIn(module, chunk, isEntry) {
  const text = module.source.slice(chunk.start, chunk.end);
  const found = [];
  const shaped = new RegExp(`^${CODE}$`);
  const add = (codes, at) => { for (const code of codes) if (code && shaped.test(code)) found.push({ code, at }); };
  const raise = String.raw`(?:\brefuse[\w$]*|\brefused[\w$]*|\bRefusal)\(\s*`;
  for (const match of text.matchAll(new RegExp(`${raise}'(${CODE})'`, 'g'))) add([match[1]], match.index);
  // A code spelled after the verb that raises it, `${verb}-not-running`.
  for (const match of text.matchAll(new RegExp(String.raw`${raise}${'`'}\$\{[\w$]+\}((?:-[a-z0-9]+)+)${'`'}`, 'g'))) {
    found.push({ suffix: match[1], at: match.index });
  }
  for (const match of text.matchAll(new RegExp(String.raw`${raise}([A-Z][A-Z0-9_]*)(?:\.([\w$]+))?`, 'g'))) {
    add(constantCodes(module, match[1], match[2]), match.index);
  }
  for (const match of text.matchAll(new RegExp(String.raw`errors:\s*\[\s*\{\s*code:\s*'(${CODE})'`, 'g'))) add([match[1]], match.index);
  for (const match of text.matchAll(/errors:\s*\[\s*\{\s*code:\s*([A-Z][A-Z0-9_]*)\.([\w$]+)/g)) {
    add(constantCodes(module, match[1], match[2]), match.index);
  }
  for (const match of text.matchAll(/\bcodes:\s*([A-Z][A-Z0-9_]*)\b/g)) add(constantCodes(module, match[1]), match.index);
  for (const match of text.matchAll(/\bcode:\s*([A-Z][A-Z0-9_]*REFUSAL[A-Z0-9_]*)\.([\w$]+)/g)) {
    add(constantCodes(module, match[1], match[2]), match.index);
  }
  if (isEntry) {
    for (const match of text.matchAll(new RegExp(String.raw`stderr\.write\(\s*[${'`'}'](${CODE}): `, 'g'))) add([match[1]], match.index);
    for (const match of text.matchAll(new RegExp(`^const [A-Z][A-Z0-9_]* = '(${CODE}): `, 'gm'))) add([match[1]], match.index);
  }
  return found;
}

/**
 * The codes the constant `name` holds — its `key` alone when one is named —
 * in this module or the one it is imported from: a string (or the code a
 * `code: message` string opens with), or an object's code-shaped values.
 */
function constantCodes(module, name, key = undefined, depth = 0) {
  if (depth > 3) return [];
  const imported = module.imports.get(name);
  if (imported && imported.name !== '*') {
    const other = fs.existsSync(imported.file) ? parseModule(imported.file) : null;
    return other ? constantCodes(other, imported.name, key, depth + 1) : [];
  }
  const chunk = module.chunks.get(name);
  if (!chunk) return [];
  const text = module.source.slice(chunk.start, chunk.end);
  const body = text.slice(text.indexOf('=') + 1);
  if (key !== undefined) {
    const entry = body.match(new RegExp(`\\b${key}\\s*:\\s*(?:'(${CODE})'|([A-Z][A-Z0-9_]*)\\.([\\w$]+))`));
    if (!entry) return [];
    return entry[1] ? [entry[1]] : constantCodes(module, entry[2], entry[3], depth + 1);
  }
  const string = body.match(new RegExp(`^\\s*'(${CODE})(?::|')`));
  if (string) return [string[1]];
  const codes = [...body.matchAll(new RegExp(`:\\s*'(${CODE})'`, 'g'))].map(each => each[1]);
  for (const [, other, otherKey] of body.matchAll(/:\s*([A-Z][A-Z0-9_]*)\.([\w$]+)/g)) codes.push(...constantCodes(module, other, otherKey, depth + 1));
  return codes;
}

/**
 * `source` with every comment and the inside of every string, template text
 * and regular expression blanked to spaces — lengths and line breaks kept —
 * so a name that only a comment or a message mentions reaches nothing.
 * A template's `${…}` stays code.
 */
function blanked(source) {
  const out = source.split('');
  const blank = (from, to) => { for (let i = from; i < to; i += 1) if (out[i] !== '\n') out[i] = ' '; };
  const templates = [];
  let braces = 0;
  let last = '';
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    const next = source[i + 1];
    if (templates.length && braces === templates.at(-1) && c === '}') {
      templates.pop();
      braces -= 1;
      i = template(i + 1);
      last = '`';
      continue;
    }
    if (c === '/' && next === '/') {
      const end = source.indexOf('\n', i);
      const stop = end === -1 ? source.length : end;
      blank(i, stop);
      i = stop;
      continue;
    }
    if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? source.length : end + 2;
      blank(i, stop);
      i = stop;
      continue;
    }
    if (c === '\'' || c === '"') {
      let j = i + 1;
      while (j < source.length && source[j] !== c && source[j] !== '\n') j += source[j] === '\\' ? 2 : 1;
      blank(i + 1, j);
      i = j + 1;
      last = c;
      continue;
    }
    if (c === '`') {
      i = template(i + 1);
      last = '`';
      continue;
    }
    if (c === '/' && regexAllowed(last)) {
      let j = i + 1;
      let inClass = false;
      while (j < source.length && source[j] !== '\n') {
        if (source[j] === '\\') { j += 2; continue; }
        if (source[j] === '[') inClass = true;
        else if (source[j] === ']') inClass = false;
        else if (source[j] === '/' && !inClass) break;
        j += 1;
      }
      blank(i + 1, j);
      i = j + 1;
      last = '/';
      continue;
    }
    if (c === '{') braces += 1;
    if (c === '}') braces -= 1;
    if (!/\s/.test(c)) last = /[\w$]/.test(c) ? wordEnding(source, i) : c;
    i += 1;
  }
  return out.join('');

  // Blank a template's text from `start` up to its closing backtick or its next `${`.
  function template(start) {
    let j = start;
    while (j < source.length) {
      if (source[j] === '\\') { j += 2; continue; }
      if (source[j] === '`') { blank(start, j); return j + 1; }
      if (source[j] === '$' && source[j + 1] === '{') {
        blank(start, j);
        braces += 1;
        templates.push(braces);
        return j + 2;
      }
      j += 1;
    }
    blank(start, j);
    return j;
  }
}

/** The word a run of identifier characters ending at `i` spells, for telling a regex from a division. */
function wordEnding(source, i) {
  let j = i;
  while (j + 1 < source.length && /[\w$]/.test(source[j + 1])) j += 1;
  let k = i;
  while (k > 0 && /[\w$]/.test(source[k - 1])) k -= 1;
  return source.slice(k, j + 1);
}

/** Whether a `/` after `last` opens a regular expression rather than dividing. */
function regexAllowed(last) {
  if (last === '' || /^[(,=:[!&|?{};+\-*%<>~^]$/.test(last)) return true;
  return ['return', 'typeof', 'case', 'in', 'of', 'new', 'delete', 'void', 'throw', 'else', 'do', 'yield', 'await'].includes(last);
}

// ---------------------------------------------------------------------------
// the version
// ---------------------------------------------------------------------------

/** `description` with its version worked out against `baseline`, the file it replaces. */
export function versioned(description, baseline) {
  const previous = isMap(baseline) ? baseline : null;
  const [major, minor] = parseVersion(previous?.interface_version);
  let version = '1.0';
  if (previous) {
    const change = compare(entries(withoutVersion(previous)), entries(description));
    // A state entry removed or changed is a change of the state shape, which
    // the writer's own schema version must say too.
    const stateBroken = change.broken.filter(each => each.startsWith('state.') && !each.startsWith('state.schema_version'));
    if (stateBroken.length && previous.state?.schema_version === description.state.schema_version) {
      throw new Error(`the state shape changed (${stateBroken.join(', ')}) while STATE_SCHEMA_VERSION stayed ${description.state.schema_version}; raise it in lib/state.mjs`);
    }
    if (change.broken.length) version = `${major + 1}.0`;
    else if (change.added.length) version = `${major}.${minor + 1}`;
    else version = `${major}.${minor}`;
  }
  return sorted({ interface_version: version, generated: GENERATED, ...description });
}

function parseVersion(value) {
  const match = typeof value === 'string' ? value.match(/^(\d+)\.(\d+)$/) : null;
  return match ? [Number(match[1]), Number(match[2])] : [1, 0];
}

function withoutVersion(document) {
  const { interface_version: _version, generated: _generated, ...rest } = document;
  return rest;
}

/**
 * The description as entries a change is judged on: every scalar as
 * `path=value`, every list member as `path[member]`. A path present before and
 * gone now, or holding another value, is a breaking change; a new one adds, and
 * so does another wording of what a point's mark means (`PROSE`).
 */
function entries(value, prefix = '', out = new Map()) {
  if (Array.isArray(value)) {
    for (const member of value) {
      if (isMap(member) || Array.isArray(member)) entries(member, `${prefix}[]`, out);
      else out.set(`${prefix}[${member}]`, true);
    }
  } else if (isMap(value)) {
    for (const [key, field] of Object.entries(value)) entries(field, prefix ? `${prefix}.${key}` : key, out);
  } else out.set(prefix, value);
  return out;
}

/** The sentences that say what a point's marks mean: read by a person, never compared by a reader. */
const PROSE = 'state.summary_risk.notes.';

function compare(before, after) {
  const broken = [];
  const added = [];
  for (const [key, value] of before) {
    if (!after.has(key)) broken.push(key);
    else if (after.get(key) !== value) (key.startsWith(PROSE) ? added : broken).push(key);
  }
  for (const key of after.keys()) if (!before.has(key)) added.push(key);
  return { broken, added };
}

// Node resolves symlinks in the main module's URL but not in argv[1], so the
// invoked path is resolved the same way before comparing; run through a
// symlinked directory (macOS /tmp is one) the script would otherwise do nothing.
function invokedPath(arg) {
  try {
    return fs.realpathSync(arg);
  } catch {
    return path.resolve(arg);
  }
}

// Run as a script, not when a test imports the functions above.
if (process.argv[1] && invokedPath(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`interface: ${err.message}\n`);
    process.exitCode = 2;
  }
}
