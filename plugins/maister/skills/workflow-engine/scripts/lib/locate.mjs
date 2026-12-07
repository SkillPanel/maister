/**
 * A workflow found by the name it is run by, or every name a project can run.
 *
 * Why this is a verb and not a paragraph. A run starts from a name, and the
 * name is looked up in four homes — an eject, a generated chain, an overlay
 * over the built-in, the built-in — first hit winning. The other verbs take
 * file paths, so until now that lookup was done by a model reading the order
 * out of prose and testing paths by hand, while `validate` resolved `workflow:`
 * targets through `locateWorkflow`. Two lookups of one name is how a
 * definition validates against one file and runs another. This module is the
 * same function behind a verb, so whoever starts a run and the validator that
 * judges it agree on which file that is.
 *
 * What it prints is what the caller needs next and nothing it would have to
 * derive: the `--definition` and `--overlay` values `validate` and `resolve`
 * take, the inputs the definition declares (so a caller asks only for what is
 * missing), the nodes that dispatch into a member repository (which make the
 * definition a chain), the HTML companions its nodes owe, the kind each gate is
 * declared as, whether it declares
 * that it changes code, and a title and a
 * summary, so a router can say what the workflow is for. The summary is the definition's own `description:` when it
 * has one and the companion's opening paragraph otherwise; the title is the
 * companion's H1, and a workflow without one is labelled by its name.
 *
 * The dispatching nodes are read off the graph a run would freeze, not off the
 * base file: an overlay or a profile can add a node that carries `dir:`, or
 * disable one, and a chain judged by its base alone would be started from the
 * terminal the moment an overlay made it one. So the lookup folds its own
 * overlay, then any the caller will add, then the profile, exactly in the
 * order the freeze applies them.
 *
 * Without a name it lists the project's own workflows: every top-level
 * definition in `.maister/workflows/` that is not an overlay and not named
 * after a built-in. An eject of a built-in is reached through that built-in's
 * own command, and a generated chain belongs to the ticket it was planned for,
 * so neither is listed.
 *
 * Given a run's state instead of a name, it answers for that run: the
 * definition, overlays and profile the run recorded at its freeze, and the kind
 * of each gate of its frozen graph as those sources declare it now. A reader
 * that forecasts who will answer a run's gates needs the kinds before any gate
 * is asked, and a run under an overlay or a profile is not the definition its
 * name finds.
 *
 * It reads and never writes. Zero dependencies, `node:` builtins only, Node >= 20.
 */

import fs from 'node:fs';
import path from 'node:path';
import { companionsOf } from './companions.mjs';
import { readDefinition } from './definition.mjs';
import { displayOf } from './display.mjs';
import { isPlainObject, parse } from './state-read.mjs';
import { projectRootOf, sourcesOf } from './state.mjs';
import {
  TARGET_NAME, bareWorkflowName, changesCodeOf, companionSummary, foldDefinition, locateWorkflow, orphanOverlay, pluginRoot, projectRoot,
} from './graph.mjs';

/** Where definitions live, relative to a project root: joined onto it, and named in messages as written. */
const HOME = '.maister/workflows';

/**
 * `{name}` looks one workflow up; no name lists the project's own. `overlays`
 * and `profile` are what the caller will lay over the named workflow beyond the
 * lookup's own overlay — the run's `--overlay` and `--profile` — and are
 * folded in only to find the nodes that dispatch. `project` overrides the root
 * the lookup is rooted at, which is otherwise the host's declared project or
 * the working directory, exactly as for `validate`.
 */
export function locate({ name = null, overlays = [], profile = null, project = null, state = null } = {}) {
  if (state !== null) return ofRun(String(state));
  const root = project ? path.resolve(project) : projectRoot();
  return name === null ? list(root) : one(String(name), root, { overlays, profile });
}

/**
 * The run whose state file is `state`: what it recorded at its freeze and the
 * kinds of its gates. The sources are found where every other reader of the
 * run finds them (`sourcesOf`), against the run's own project root, so the
 * answer is the same from any working directory. A source that cannot be read
 * is refused, never answered with an empty map: a reader would take that for
 * a run whose gates declare no kind.
 */
function ofRun(state) {
  let doc;
  try {
    doc = parse(fs.readFileSync(state, 'utf8'));
  } catch (err) {
    return refusedRun(state, `${state} cannot be read as a state document (${err.message}); point --state at a run's orchestrator-state.yml`);
  }
  if (!isPlainObject(doc) || !isPlainObject(doc.workflow)) {
    return refusedRun(state, `${state} carries no workflow block, so the engine never froze it and it records no definition`);
  }
  const { workflow } = doc;
  const runDir = path.dirname(path.resolve(state));
  const root = projectRootOf(runDir);
  const sources = sourcesOf(workflow, runDir);
  if (sources === null) {
    return refusedRun(state, `the definition this run froze is not found: its state names ${JSON.stringify(workflow.source ?? workflow.name ?? null)}; restore that file, then run the verb again`);
  }
  const unreadable = [sources.definition, ...sources.overlays].flatMap(layer => layer.errors);
  if (unreadable.length) return { ok: false, errors: unreadable };
  const recorded = isPlainObject(workflow.nodes) ? workflow.nodes : {};
  const gates = new Set(Object.keys(recorded).filter(id => isPlainObject(recorded[id]) && recorded[id].kind === 'gate'));
  return {
    ok: true,
    errors: [],
    name: typeof workflow.name === 'string' ? workflow.name : null,
    definition: shown(sources.definition.file, root),
    overlays: sources.overlays.map(overlay => shown(overlay.file, root)),
    profile: sources.profile,
    // Read from the recorded sources as they are now, like every display key,
    // and kept to the gates the run froze: a kind for a gate the run does not
    // carry would forecast a checkpoint nobody is asked.
    gate_kinds: kindsOf(sources, gates),
  };
}

/** The merged `gate_kinds` as a plain map, kept to the gates in `gates`. */
function kindsOf({ definition, overlays, profile }, gates) {
  const merged = displayOf({ definition, overlays, profile }).gate_kinds;
  return Object.fromEntries(Object.entries(merged).filter(([id]) => gates.has(id)));
}

/** The gate ids of the graph a run of these sources would freeze. */
function gatesOf(sources) {
  const folded = foldDefinition(sources);
  const nodes = isMap(folded?.nodes) ? folded.nodes : {};
  return new Set(Object.keys(nodes).filter(id => isMap(nodes[id]) && nodes[id].type === 'gate'));
}

function one(name, root, { overlays: extra = [], profile = null } = {}) {
  const bare = bareWorkflowName(name);
  if (bare === null) {
    return refused(null, `"${name}" is not a workflow name: expected ${TARGET_NAME.source}, optionally prefixed builtin:`);
  }
  const hit = locateWorkflow(bare, root);
  if (hit === null) {
    const orphan = orphanOverlay(bare, root);
    if (orphan !== null) {
      return refused(shown(orphan, root), `${shown(orphan, root)} is an overlay for "${bare}", but there is no built-in `
        + `${bare} to lay it over and no ${HOME}/${bare}.yml: an overlay changes a workflow that exists. To make `
        + `"${bare}" a workflow of its own, write it as ${HOME}/${bare}.yml`);
    }
    return refused(null, `no workflow named "${bare}": looked for ${HOME}/${bare}.yml, ${HOME}/generated/${bare}.yml, `
      + `${HOME}/${bare}.overlay.yml and a built-in ${bare}.yml, and found none`);
  }
  const read = readDefinition(hit.base);
  if (read.errors.length) return { ok: false, errors: read.errors };
  const mismatch = nameMismatch(read.doc, bare, hit.base, root);
  if (mismatch) return refused(shown(hit.base, root), mismatch);
  // The overlay home names operations, not a document: the built-in is the
  // definition and the overlay rides on it. Every other home is complete.
  const located = hit.from === 'overlay' ? [hit.at] : [];
  const layers = [...located, ...extra].map(file => readDefinition(file));
  const unreadable = layers.flatMap(layer => layer.errors);
  if (unreadable.length) return { ok: false, errors: unreadable };

  const described = describe(hit.base, read.doc, root);
  return {
    ok: true,
    errors: [],
    name: bare,
    from: hit.from,
    definition: shown(hit.base, root),
    overlays: located.map(file => shown(file, root)),
    ignored: hit.ignored ? shown(hit.ignored, root) : null,
    companion: described.companion,
    title: described.title,
    summary: described.summary,
    inputs: isMap(read.doc.inputs) ? read.doc.inputs : {},
    // A fold that finds anything wrong — an undeclared profile, an overlay
    // naming a node the base lacks — answers the base unchanged, so the
    // dispatching nodes are then the base's own. The caller's next step is
    // `validate` over the same overlays and profile, which refuses the run.
    dispatches: dispatchesOf(foldDefinition({ definition: read, overlays: layers, profile })),
    // Which markdown artifacts owe an HTML page, merged over the same layers
    // and profile, so an author sees what a run of this name will be held to.
    html_companions: companionsFor({ definition: read, overlays: layers, profile }),
    // The kind each gate is declared as, merged over the same layers and
    // profile and kept to the gates the folded graph holds. For a run already
    // frozen, `--state` answers from what the run recorded.
    gate_kinds: kindsOf({ definition: read, overlays: layers, profile }, gatesOf({ definition: read, overlays: layers, profile })),
    // Whether it declares that it changes code, over the same layers and
    // profile: an overlay's added work may raise the base's word.
    changes_code: changesCodeOf({ definition: read, overlays: layers, profile }),
  };
}

function list(root) {
  const home = path.join(root, HOME);
  const builtins = builtinNames();
  const workflows = [];
  for (const file of definitionsIn(home)) {
    const name = path.basename(file).replace(/\.yml$/, '');
    if (!TARGET_NAME.test(name) || builtins.has(name)) continue;
    const read = readDefinition(file);
    const described = describe(file, read.doc, root);
    const error = read.errors.length ? read.errors[0].message : nameMismatch(read.doc, name, file, root);
    workflows.push({
      name,
      definition: shown(file, root),
      title: described.title,
      summary: described.summary,
      chain: read.doc ? dispatchesOf(read.doc).length > 0 : false,
      changes_code: changesCodeOf({ definition: read }),
      error: error || null,
    });
  }
  return { ok: true, errors: [], workflows };
}

/**
 * A definition found under one name that calls itself another. The run would
 * record the name the file declares — its task directory, its context block,
 * every reader's label — while the operator typed the file's name, so the two
 * are made to agree before anything starts rather than after.
 */
function nameMismatch(doc, name, file, root) {
  if (doc?.name === name) return null;
  const declared = typeof doc?.name === 'string' ? `declares name: ${doc.name}` : 'declares no name';
  return `${shown(file, root)} is found by the name "${name}" but ${declared}; a workflow is run by its file's name `
    + 'and recorded under the name it declares, so rename the file or the name: key until they agree';
}

/** The ids of the nodes that carry `dir:`, which hand work to a member repository. */
function dispatchesOf(doc) {
  const nodes = isMap(doc.nodes) ? doc.nodes : {};
  return Object.keys(nodes).filter(id => isMap(nodes[id]) && Object.hasOwn(nodes[id], 'dir')).sort();
}

/**
 * The merged `html_companions:` block as a plain map, without the nodes an
 * overlay's or the selected profile's `disable` removed: a run of this name
 * never reaches those nodes, so it owes nothing for them. The folded graph
 * already left them out, so the block keeps only the nodes it holds. A
 * malformed block contributes nothing here; `validate` is where it is reported.
 */
function companionsFor({ definition, overlays, profile }) {
  const folded = foldDefinition({ definition, overlays, profile });
  const ids = new Set(isMap(folded?.nodes) ? Object.keys(folded.nodes) : []);
  const merged = companionsOf({ definition, overlays, profile });
  return Object.fromEntries(Object.entries(merged).filter(([id]) => ids.has(id)));
}

/**
 * The companion's path and H1, and the summary: the definition's own
 * `description:` when it carries one, else the companion's first paragraph.
 * Each is null when absent. The description wins because it is written for
 * exactly this — saying what the workflow is for — while a companion's opening
 * paragraph is often about the file rather than the workflow.
 */
function describe(file, doc, root) {
  const companion = companionSummary(file);
  const description = typeof doc?.description === 'string' && doc.description.trim() !== '' ? doc.description.trim() : null;
  return {
    companion: companion.companion === null ? null : shown(companion.companion, root),
    title: companion.title,
    summary: description ?? companion.summary,
  };
}

/** The built-in workflow names this plugin ships, read from its definitions directory. */
function builtinNames() {
  return new Set(definitionsIn(path.join(pluginRoot(), 'skills', 'workflow-engine', 'workflows'))
    .map(file => path.basename(file).replace(/\.yml$/, '')));
}

/** Every `<name>.yml` directly in `dir` that is not an overlay, sorted; none when `dir` is absent. */
function definitionsIn(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter(entry => entry.isFile() && entry.name.endsWith('.yml') && !entry.name.endsWith('.overlay.yml'))
    .map(entry => path.join(dir, entry.name))
    .sort();
}

/**
 * A path as a caller passes it on: relative to the project root when it lies
 * inside it — the spelling a freeze records and re-resolves from the run's own
 * root, written with `/` so a run frozen on Windows records what one frozen
 * anywhere else does — and absolute otherwise, which is where the built-ins live.
 */
function shown(file, root) {
  const relative = path.relative(root, file);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
    ? relative.split(path.sep).join('/')
    : path.resolve(file);
}

function refused(file, message) {
  return { ok: false, errors: [{ file, node: null, path: 'name', message }] };
}

function refusedRun(file, message) {
  return { ok: false, errors: [{ file, node: null, path: 'state', message }] };
}

function isMap(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
