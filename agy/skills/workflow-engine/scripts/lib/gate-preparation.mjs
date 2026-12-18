/**
 * The preparation of an edition before a gate, as the engine sees it: which kinds
 * of gate the edition prepares, and whether a `gate-prepare` call names one of
 * them (`references/gates.md` § *The preparation of an edition before a gate*).
 *
 * Why this module exists. An edition that prepares ships two files beside the
 * engine's modules: `gate-prepare.json`, the kinds it lists, and
 * `gate-prepare.mjs`, the preparation. The gate's brief reads the list to
 * print its `prepare it:` line, and the verb checks the run and the gate
 * against the same list before the edition's module sees either, so the two
 * readers live here, apart from the edition's own module, whose name this
 * one must not take.
 *
 * The contract. `preparedKinds()` answers `{kinds}`, the list, or
 * `{unreadable}`, why the edition's files cannot be used, or `{kinds: null}`
 * in an edition that prepares no gate. `gatePrepareTarget({state, node})`
 * answers `{ok: true}` for a gate of a frozen run whose declared kind the
 * list names, and a named refusal otherwise; it reads, and writes nothing.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, isPlainObject } from './state-read.mjs';
import { reread } from './gate-brief.mjs';
import { gateKindOf } from './display.mjs';

/** The kinds an edition prepares: only an edition that prepares ships it. */
export const GATE_PREPARE_FILE = fileURLToPath(new URL('./gate-prepare.json', import.meta.url));

/** The edition's preparation, which the `gate-prepare` verb loads. */
export const GATE_PREPARE_MODULE = fileURLToPath(new URL('./gate-prepare.mjs', import.meta.url));

/**
 * The kinds the edition prepares: `{kinds}` when its list reads as a JSON
 * object whose `gate_kinds` is a list of kinds and the module is beside it,
 * `{kinds: null}` with no list, and `{unreadable}` — the reason, one line —
 * when the list cannot be read so, or lists kinds with no module to run.
 */
export function preparedKinds() {
  if (!fs.existsSync(GATE_PREPARE_FILE)) return { kinds: null };
  let declared = null;
  try {
    declared = JSON.parse(fs.readFileSync(GATE_PREPARE_FILE, 'utf8'));
  } catch {
    // Reported below, with the shape refusal.
  }
  if (!isPlainObject(declared) || !Array.isArray(declared.gate_kinds) || !declared.gate_kinds.every(each => typeof each === 'string')) {
    return { unreadable: `${GATE_PREPARE_FILE} is not a JSON object whose gate_kinds is a list of kinds` };
  }
  if (!fs.existsSync(GATE_PREPARE_MODULE)) {
    return { unreadable: `${GATE_PREPARE_FILE} lists kinds, but ${path.basename(GATE_PREPARE_MODULE)} is not beside it to prepare them` };
  }
  return { kinds: declared.gate_kinds };
}

/**
 * Whether `gate-prepare --state --node` names a gate the edition prepares:
 * the state a frozen run's, the node a gate that run recorded, and the kind
 * its definition declares for it one the list names. The kind is read as the
 * gate's brief reads it, so the verb accepts exactly the gates whose brief
 * prints the `prepare it:` line.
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
  if (!Object.hasOwn(recorded, node) || !isPlainObject(recorded[node]) || recorded[node].kind !== 'gate') {
    return refuse('gate-prepare-not-a-gate',
      `--node=${node} names no gate this run recorded; correct the --node argument to the gate the brief named. Nothing was run`);
  }
  const listed = preparedKinds();
  const kind = gateKindOf(reread(doc, workflow, path.dirname(path.resolve(state))).display, node);
  if (kind === null || !Array.isArray(listed.kinds) || !listed.kinds.includes(kind)) {
    const why = kind === null ? 'its definition declares no kind for it'
      : listed.unreadable ?? (listed.kinds === null ? 'this edition lists no kind' : `this edition does not list ${kind}`);
    return refuse('gate-prepare-kind-unlisted',
      `--node=${node} is a gate this edition does not prepare: ${why}. Ask or request the gate as its brief says. Nothing was run`);
  }
  return { ok: true, errors: [] };
}

function refuse(code, message) {
  return { ok: false, errors: [{ code, message: `${code}: ${message}` }] };
}
