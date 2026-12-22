/**
 * The preparation of an edition before a gate or before a step closes, as the
 * engine sees it: which kinds of gate and which steps the edition prepares, and
 * whether a `gate-prepare` call names one of them (`references/gates.md`
 * § *The preparation of an edition before a gate*).
 *
 * Why this module exists. An edition that prepares ships two files beside the
 * engine's modules: `gate-prepare.json`, the kinds and steps it
 * lists, and `gate-prepare.mjs`, the preparation. A brief reads the list to
 * print its `prepare it:` line, and the verb checks the run and the node
 * against the same list before the edition's module sees either, so the two
 * readers live here, apart from the edition's own module, whose name this
 * one must not take.
 *
 * The contract. `prepared()` answers `{kinds, steps}`, the two lists, or
 * `{unreadable}`, why the edition's files cannot be used, or both lists null
 * in an edition that prepares nothing. `gatePrepareTarget({state, node})`
 * answers `{ok: true, at}` — `at` one of `GATE_PREPARE_AT` — for a gate of a
 * frozen run whose declared kind the list names and for a running step it
 * names, and a named refusal otherwise; it reads, and writes nothing.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, isPlainObject } from './state-read.mjs';
import { reread } from './gate-brief.mjs';
import { gateKindOf } from './display.mjs';
import { GATE_PREPARE_AT } from './interface-shapes.mjs';

/** The kinds of gate and the steps an edition prepares: only an edition that prepares ships it. */
export const GATE_PREPARE_FILE = fileURLToPath(new URL('./gate-prepare.json', import.meta.url));

/** The edition's preparation, which the `gate-prepare` verb loads. */
export const GATE_PREPARE_MODULE = fileURLToPath(new URL('./gate-prepare.mjs', import.meta.url));

const listOfText = value => Array.isArray(value) && value.every(each => typeof each === 'string');

/**
 * What the edition prepares: `{kinds, steps}` when its list reads as a JSON
 * object holding `gate_kinds`, a list of kinds, or `steps`, a list of node
 * ids, or both, and the module is beside it — a key left out reads as an
 * empty list; both null with no file; and `{unreadable}` — the reason, one
 * line — when the file cannot be read so, or lists something with no module
 * to run.
 */
export function prepared() {
  if (!fs.existsSync(GATE_PREPARE_FILE)) return { kinds: null, steps: null };
  let declared = null;
  try {
    declared = JSON.parse(fs.readFileSync(GATE_PREPARE_FILE, 'utf8'));
  } catch {
    // Reported below, with the shape refusal.
  }
  const { gate_kinds: kinds, steps } = isPlainObject(declared) ? declared : {};
  if (steps !== undefined && !listOfText(steps)) {
    return { unreadable: `${GATE_PREPARE_FILE} is not a JSON object whose steps is a list of node ids` };
  }
  if (kinds === undefined ? steps === undefined : !listOfText(kinds)) {
    return { unreadable: `${GATE_PREPARE_FILE} is not a JSON object whose gate_kinds is a list of kinds` };
  }
  if (!fs.existsSync(GATE_PREPARE_MODULE)) {
    return { unreadable: `${GATE_PREPARE_FILE} lists ${kinds === undefined ? 'steps' : 'kinds'}, but ${path.basename(GATE_PREPARE_MODULE)} is not beside it to prepare them` };
  }
  return { kinds: kinds ?? [], steps: steps ?? [] };
}

/**
 * Whether `gate-prepare --state --node` names a gate or a step the edition
 * prepares: the state a frozen run's, and the node either a gate that run
 * recorded whose declared kind the list names, or a step it recorded that the
 * list names and that is running, since a step is prepared after its work and
 * before the patch that closes it. The kind is read as the gate's brief reads
 * it, so the verb accepts exactly the gates whose brief prints the
 * `prepare it:` line.
 */
export function gatePrepareTarget({ state, node }) {
  let doc;
  try {
    doc = parse(fs.readFileSync(state, 'utf8'));
  } catch (err) {
    return refuse('state-unreadable', `${state} cannot be read as a state document: ${err.message}`);
  }
  const workflow = isPlainObject(doc?.workflow) ? doc.workflow : null;
  const recorded = workflow !== null && isPlainObject(workflow.nodes) ? workflow.nodes : null;
  if (recorded === null) {
    return refuse('gate-prepare-not-frozen',
      `${state} records no frozen run (no workflow.nodes), so it has no gate to prepare; correct the --state argument. Nothing was run`);
  }
  if (Object.hasOwn(recorded, node) && isPlainObject(recorded[node]) && recorded[node].kind !== 'gate') {
    return stepTarget(node, recorded[node].status ?? 'pending');
  }
  if (!Object.hasOwn(recorded, node) || !isPlainObject(recorded[node])) {
    return refuse('gate-prepare-not-a-gate',
      `--node=${node} names no gate this run recorded; correct the --node argument to the gate the brief named. Nothing was run`);
  }
  const listed = prepared();
  const kind = gateKindOf(reread(doc, workflow, path.dirname(path.resolve(state))).display, node);
  if (kind === null || !Array.isArray(listed.kinds) || !listed.kinds.includes(kind)) {
    const why = kind === null ? 'its definition declares no kind for it'
      : listed.unreadable ?? (listed.kinds === null ? 'this edition lists no kind' : `this edition does not list ${kind}`);
    return refuse('gate-prepare-kind-unlisted',
      `--node=${node} is a gate this edition does not prepare: ${why}. Ask or request the gate as its brief says. Nothing was run`);
  }
  return { ok: true, at: GATE_PREPARE_AT.gate, errors: [] };
}

/** The target answer for a step of the run: listed and running, or a named refusal. */
function stepTarget(node, status) {
  const listed = prepared();
  if (!Array.isArray(listed.steps) || !listed.steps.includes(node)) {
    return refuse('gate-prepare-not-a-gate',
      `--node=${node} is a step, not a gate, and ${listed.unreadable ?? 'this edition does not list it among the steps it prepares'}. Close the step as its brief says, or correct the --node argument. Nothing was run`);
  }
  if (status !== 'running') {
    return refuse('gate-prepare-step-not-running',
      `--node=${node} is a step this edition prepares only while it runs, before the patch that completes it, and it is ${status}. Nothing was run`);
  }
  return { ok: true, at: GATE_PREPARE_AT.step, errors: [] };
}

function refuse(code, message) {
  return { ok: false, errors: [{ code, message: `${code}: ${message}` }] };
}
