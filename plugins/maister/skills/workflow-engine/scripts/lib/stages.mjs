/**
 * Stages: named parts of a workflow a run may require, skip, hand in or
 * configure, without choosing another workflow.
 *
 * A definition (or an overlay) declares them under a top-level `stages:` key,
 * beside `display:` and `brief:` and, like them, outside the graph hash: a
 * stage names nodes, it does not change one. A run sends its choices under
 * `orchestrator.options.stages`; the freeze checks that map against the
 * declarations and records the resolution under `workflow.stages`, each stage
 * with where its value came from. What is still `auto` after the freeze is the
 * deciding node's to settle (`decided_by`); a stage `decided_by: engine` is
 * settled by the freeze itself and read by a guard as `${stages.<name>.on}`.
 *
 * Resolution, per stage, later steps winning:
 *   1. the stage's own `default` (source `definition`, or `overlay` when an
 *      overlay declared the stage);
 *   2. its `preset`: the value of one declared string input picks a default
 *      (`preset.default`, which the map may change) or fixes the stage
 *      (`preset.fixed`, which a contradicting map value is refused against);
 *   3. the run's map, when it says anything but `auto` (source `input`).
 *
 * Who wrote the map is not judged here: that is the driver's concern.
 *
 * Zero dependencies beyond the engine's own modules, Node >= 20. Imports
 * nothing from `graph.mjs`, which imports this module.
 */

import { Refusal } from '../../../../lib/canonical.mjs';
import { STAGE_REFUSAL } from './interface-shapes.mjs';

/** The keys one stage declaration may carry. */
export const STAGE_KEYS = ['nodes', 'decided_by', 'values', 'default', 'provides', 'exclusive', 'preset'];

/** The values a run's map may give a stage. */
export const STAGE_VALUES = ['auto', 'required', 'skip', 'provided'];

/** The keys of a stage's `preset`. */
export const PRESET_KEYS = ['input', 'default', 'fixed'];

/** The keys of one entry of a run's map, when it is not a bare value. */
export const STAGE_ENTRY_KEYS = ['value', 'from', 'with'];

/** Where a recorded stage value came from. */
export const STAGE_SOURCES = ['definition', 'overlay', 'preset', 'input'];

/** The `decided_by` that makes the freeze settle a stage itself. */
export const ENGINE_DECIDER = 'engine';

/** The guard reference an engine-decided stage is read through. */
export const STAGE_REFERENCE = '${stages.<name>.on}';

/** A stage name: it reaches the guard reference, so the set is closed. `values` is reserved. */
export const STAGE_NAME = /^[a-z][a-z0-9_]*$/;

const DEFAULTS = ['auto', 'required', 'skip'];
const FIXED = ['required', 'skip'];

function isMap(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNameList(value) {
  return Array.isArray(value) && value.length > 0 && value.every(each => typeof each === 'string' && each !== '');
}

// ---------------------------------------------------------------------------
// the declarations
// ---------------------------------------------------------------------------

/**
 * The `stages:` blocks of a definition and its overlays, in the order they
 * fold: `{file, from, block}`, `from` being `definition` or `overlay`.
 */
export function stageLayers(definition, overlays) {
  const layers = [{ file: definition?.file ?? null, from: 'definition', block: definition?.doc?.stages }];
  for (const overlay of overlays) layers.push({ file: overlay.file, from: 'overlay', block: overlay.doc?.stages });
  return layers;
}

/**
 * The shape of one layer's block. `fail(file, dotted, message)` records a
 * finding. An overlay may remove a stage with `null`; a definition may not.
 */
export function checkStageBlock({ file, from, block }, fail) {
  if (block === undefined) return;
  if (!isMap(block)) {
    fail(file, 'stages', 'stages must be a mapping of stage name to stage');
    return;
  }
  for (const [name, spec] of Object.entries(block)) {
    const at = `stages.${name}`;
    if (!STAGE_NAME.test(name) || name === 'values') {
      fail(file, at, `the stage name "${name}" is outside the closed set: lower-case letters, digits and underscores, starting with a letter, and never "values"`);
      continue;
    }
    if (spec === null && from === 'overlay') continue;
    if (!isMap(spec)) {
      fail(file, at, from === 'overlay' ? 'a stage is a mapping, or null to remove a stage the base declares' : 'a stage is a mapping');
      continue;
    }
    for (const key of Object.keys(spec)) {
      if (!STAGE_KEYS.includes(key)) fail(file, `${at}.${key}`, `"${key}" is not a stage key; the accepted keys are ${STAGE_KEYS.join(', ')}`);
    }
    if (!isNameList(spec.nodes)) fail(file, `${at}.nodes`, 'a stage names at least one node under nodes');
    if (typeof spec.decided_by !== 'string' || spec.decided_by === '') {
      fail(file, `${at}.decided_by`, `a stage names the node that decides it under decided_by, or ${ENGINE_DECIDER}`);
    }
    if (spec.values !== undefined && (!isNameList(spec.values) || spec.values.some(value => !STAGE_VALUES.includes(value)))) {
      fail(file, `${at}.values`, `values lists what a run may send, from ${STAGE_VALUES.join(', ')}`);
    }
    if (spec.default !== undefined && !DEFAULTS.includes(spec.default)) {
      fail(file, `${at}.default`, `a stage's default is one of ${DEFAULTS.join(', ')}`);
    }
    if (spec.decided_by === ENGINE_DECIDER && !FIXED.includes(spec.default)) {
      fail(file, `${at}.default`, `a stage the engine decides declares default: required or default: skip, which the freeze settles it to`);
    }
    if (spec.provides !== undefined && (typeof spec.provides !== 'string' || spec.provides === '')) {
      fail(file, `${at}.provides`, 'provides names the artifact a provided stage hands in');
    }
    if (Array.isArray(spec.values) && spec.values.includes('provided') && spec.provides === undefined) {
      fail(file, `${at}.values`, 'values offers provided, which needs provides: the artifact the stage hands in');
    }
    if (spec.exclusive !== undefined && !isNameList(spec.exclusive)) {
      fail(file, `${at}.exclusive`, 'exclusive lists other stage names');
    }
    if (spec.preset !== undefined) checkPreset(spec.preset, file, `${at}.preset`, fail);
  }
}

function checkPreset(preset, file, at, fail) {
  if (!isMap(preset)) {
    fail(file, at, 'a preset is a mapping of input, default and fixed');
    return;
  }
  for (const key of Object.keys(preset)) {
    if (!PRESET_KEYS.includes(key)) fail(file, `${at}.${key}`, `"${key}" is not a preset key; the accepted keys are ${PRESET_KEYS.join(', ')}`);
  }
  if (typeof preset.input !== 'string' || preset.input === '') fail(file, `${at}.input`, 'a preset names the string input whose value picks it');
  for (const [key, allowed] of [['default', DEFAULTS], ['fixed', FIXED]]) {
    const block = preset[key];
    if (block === undefined) continue;
    if (!isMap(block) || Object.values(block).some(value => !allowed.includes(value))) {
      fail(file, `${at}.${key}`, `preset ${key} maps an input value to one of ${allowed.join(', ')}`);
    }
  }
  if (isMap(preset.default) && isMap(preset.fixed)) {
    const both = Object.keys(preset.default).filter(value => Object.hasOwn(preset.fixed, value));
    if (both.length) fail(file, at, `the input value ${both.join(', ')} is under both default and fixed; name it once`);
  }
}

/**
 * The stages the layers fold to, in declaration order: a name an overlay
 * declares anew is added, one it declares again is replaced whole, and one it
 * sets to null is removed. `Map(name → {spec, file, from})`; a malformed entry
 * is left out (its shape check reports it).
 */
export function foldStages(layers) {
  const folded = new Map();
  for (const { file, from, block } of layers) {
    if (!isMap(block)) continue;
    for (const [name, spec] of Object.entries(block)) {
      if (spec === null && from === 'overlay') folded.delete(name);
      else if (isMap(spec)) folded.set(name, { spec, file, from });
    }
  }
  return folded;
}

/**
 * The folded stages against the graph: every node a stage names, and its
 * deciding node, are in it — a node an overlay disabled is named as such, so
 * the author drops the stage or the disable — every `exclusive` name is a
 * stage, and a preset reads a declared string input.
 */
export function checkStageGraph(folded, { nodes, removed, inputs }, fail) {
  const named = (id) => (nodes.has(id) ? null
    : removed.has(id) ? `"${id}", which ${removed.get(id)} disables; drop the stage (stages: {<name>: null}) or the disable`
      : `"${id}", which no node declares`);
  for (const [name, { spec, file }] of folded) {
    const at = `stages.${name}`;
    for (const [index, id] of (Array.isArray(spec.nodes) ? spec.nodes : []).entries()) {
      const problem = typeof id === 'string' ? named(id) : null;
      if (problem) fail(file, `${at}.nodes.${index}`, `the stage ${name} names ${problem}`);
    }
    if (typeof spec.decided_by === 'string' && spec.decided_by !== ENGINE_DECIDER) {
      const problem = named(spec.decided_by);
      if (problem) fail(file, `${at}.decided_by`, `the stage ${name} is decided by ${problem}`);
    }
    for (const other of Array.isArray(spec.exclusive) ? spec.exclusive : []) {
      if (other === name || !folded.has(other)) fail(file, `${at}.exclusive`, `exclusive names "${other}", which is not another stage of this workflow`);
    }
    const input = isMap(spec.preset) ? spec.preset.input : undefined;
    if (typeof input === 'string' && (!isMap(inputs[input]) || inputs[input].type !== 'string')) {
      fail(file, `${at}.preset.input`, `the preset reads "${input}", which is not a declared string input`);
    }
  }
}

// ---------------------------------------------------------------------------
// the freeze
// ---------------------------------------------------------------------------

function refuse(key, message) {
  throw new Refusal(STAGE_REFUSAL[key], `${message}. Nothing was written`);
}

/**
 * The run's map, each entry as `{value, from?, with?}`, checked against the
 * declarations. Throws the freeze's refusal at the first problem.
 */
function mapEntries(map, declared) {
  if (!isMap(map)) refuse('value', 'orchestrator.options.stages must be a mapping of stage name to value');
  const names = Object.keys(map);
  if (names.length && declared.size === 0) {
    refuse('undeclared', `the run sends a stage map (${names.join(', ')}), and this workflow declares no stages`);
  }
  const entries = new Map();
  for (const name of names) {
    const stage = declared.get(name);
    if (!stage) refuse('unknown', `the run's stage map names "${name}", which is not a stage of this workflow; its stages are ${[...declared.keys()].join(', ')}`);
    const sent = map[name];
    const entry = typeof sent === 'string' ? { value: sent } : sent;
    if (!isMap(entry) || Object.keys(entry).some(key => !STAGE_ENTRY_KEYS.includes(key))) {
      refuse('value', `the stage ${name} takes a value, or a mapping of ${STAGE_ENTRY_KEYS.join(', ')}`);
    }
    const value = entry.value ?? 'auto';
    const allowed = Array.isArray(stage.spec.values) ? stage.spec.values
      : STAGE_VALUES.filter(each => each !== 'provided' || stage.spec.provides !== undefined);
    if (!allowed.includes(value)) refuse('value', `the stage ${name} takes ${allowed.join(', ')}, not ${JSON.stringify(value)}`);
    if (value === 'provided' && (typeof entry.from !== 'string' || entry.from === '')) {
      refuse('value', `the stage ${name} is provided, and names no from: the path of the ${stage.spec.provides} it hands in`);
    }
    if (entry.from !== undefined && value !== 'provided') refuse('value', `the stage ${name} carries from:, which only a provided stage takes`);
    if (entry.with !== undefined && (!isMap(entry.with) || Object.keys(entry.with).length === 0)) {
      refuse('value', `the stage ${name}'s with: is a mapping of the child's input names to values`);
    }
    entries.set(name, { ...entry, value });
  }
  return entries;
}

/** The value of the input a preset reads: the run's, else the input's declared default. */
function presetInput(preset, inputs, declaredInputs) {
  if (!isMap(preset) || typeof preset.input !== 'string') return undefined;
  if (Object.hasOwn(inputs, preset.input) && inputs[preset.input] !== null) return inputs[preset.input];
  return isMap(declaredInputs[preset.input]) ? declaredInputs[preset.input].default : undefined;
}

/** Whether a map value keeps a fixed one: a fixed skip takes a skip or a hand-in, a fixed required only required. */
function keepsFixed(fixed, value) {
  return fixed === 'skip' ? value === 'skip' || value === 'provided' : value === fixed;
}

/**
 * The resolved `workflow.stages` record, or null when the workflow declares
 * no stages and the run sends none. Throws the freeze's refusal at the first
 * problem. `nodes` is the resolved graph's node list; `childInputs(uses)`
 * answers the declared inputs of the child a `workflow:` node names, or null
 * when it cannot be read now (the sub-run's start checks it then).
 */
export function resolveStages({ declared, map, inputs = {}, declaredInputs = {}, nodes = [], childInputs = () => null }) {
  const entries = map === undefined || map === null ? new Map() : mapEntries(map, declared);
  if (declared.size === 0) return null;
  const record = {};
  for (const [name, { spec, from }] of declared) {
    let value = spec.default ?? 'auto';
    let source = from;
    let fixed = null;
    const picked = presetInput(spec.preset, inputs, declaredInputs);
    if (typeof picked === 'string' && isMap(spec.preset.fixed) && Object.hasOwn(spec.preset.fixed, picked)) {
      fixed = spec.preset.fixed[picked];
      value = fixed;
      source = 'preset';
    } else if (typeof picked === 'string' && isMap(spec.preset.default) && Object.hasOwn(spec.preset.default, picked)) {
      value = spec.preset.default[picked];
      source = 'preset';
    }
    const entry = entries.get(name);
    if (entry && entry.value !== 'auto') {
      if (fixed !== null && !keepsFixed(fixed, entry.value)) {
        refuse('conflict', `the run's stage map sets ${name} ${entry.value}, and ${spec.preset.input} ${picked} fixes it to ${fixed}; `
          + 'send another value for one of them (a stage already done is sent as provided, with from:)');
      }
      value = entry.value;
      source = 'input';
    }
    if (spec.decided_by === ENGINE_DECIDER && value === 'auto') value = spec.default;
    const stage = { value, source, decided_by: spec.decided_by };
    if (spec.decided_by === ENGINE_DECIDER) stage.on = value === 'required';
    if (entry?.from !== undefined) stage.from = entry.from;
    if (entry?.with !== undefined) Object.assign(stage, childOptions(name, spec, entry.with, nodes, childInputs));
    record[name] = stage;
  }
  for (const [name, { spec }] of declared) {
    if (record[name].value !== 'required') continue;
    const other = (Array.isArray(spec.exclusive) ? spec.exclusive : []).find(each => record[each]?.value === 'required');
    if (other) refuse('conflict', `the stages ${name} and ${other} exclude each other, and both are required; require one of them`);
  }
  return record;
}

/**
 * Where a stage's `with:` goes and that it can go there: the one `workflow:`
 * node among the stage's nodes, none of whose own `with:` keys it repeats,
 * and — when the child can be read now — only inputs the child declares.
 * `{node, with}` for the record.
 */
function childOptions(name, spec, options, nodes, childInputs) {
  const named = new Set(Array.isArray(spec.nodes) ? spec.nodes : []);
  const subruns = nodes.filter(node => named.has(node.id) && typeof node.uses === 'string' && node.uses.startsWith('workflow:')
    && !(typeof node.dir === 'string' && node.dir !== ''));
  if (subruns.length !== 1) {
    refuse('value', `the stage ${name} carries with:, which goes to its one sub-run node, and it names ${subruns.length === 0 ? 'none' : subruns.map(node => node.id).join(' and ')}`);
  }
  const [node] = subruns;
  const bound = Object.keys(options).find(key => isMap(node.with) && Object.hasOwn(node.with, key));
  if (bound !== undefined) {
    refuse('optionBound', `the stage ${name}'s with: sets ${bound}, which ${node.id}'s own with: already binds; the definition's binding is not the run's to change`);
  }
  const declared = childInputs(node.uses);
  if (declared) {
    const unknown = Object.keys(options).find(key => !Object.hasOwn(declared, key));
    if (unknown !== undefined) {
      refuse('optionUnknown', `the stage ${name}'s with: sets ${unknown}, an input ${node.uses.slice('workflow:'.length)} does not declare`);
    }
  }
  return { node: node.id, with: { ...options } };
}

// ---------------------------------------------------------------------------
// readers of a frozen run
// ---------------------------------------------------------------------------

function recordedStages(doc) {
  return isMap(doc?.workflow) && isMap(doc.workflow.stages) ? doc.workflow.stages : {};
}

/**
 * The run's inputs with each engine-decided stage beside them as
 * `stages.<name>`: the dotted key no input name can take, which a guard's
 * `${stages.<name>.on}` reads. Interpolation reads an input by its bare name,
 * so it never reaches one.
 */
export function withStageGuards(inputs, doc) {
  const guards = {};
  for (const [name, stage] of Object.entries(recordedStages(doc))) {
    if (isMap(stage) && typeof stage.on === 'boolean') guards[`stages.${name}`] = stage.on;
  }
  return Object.keys(guards).length ? { ...inputs, ...guards } : inputs;
}

/** The options a stage recorded for the sub-run node `node`, or `{}` when none did. */
export function stageOptionsFor(doc, node) {
  for (const stage of Object.values(recordedStages(doc))) {
    if (isMap(stage) && stage.node === node && isMap(stage.with)) return { ...stage.with };
  }
  return {};
}
