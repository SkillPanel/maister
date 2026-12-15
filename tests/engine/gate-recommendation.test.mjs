import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, freeze, scratch, verb, delegating } from '../helpers.mjs';
import { readDefinition } from '../../plugins/maister/skills/workflow-engine/scripts/lib/definition.mjs';

// Every gate request the engine builds says which option it recommends and
// why, in one line: `context.checkpoint.recommended` carries the option and a
// reason, and that option alone is marked among the request's options. When
// no closing step named one, both are generated — the continue that turns the
// most steps on, and a reason read off what is open and where it leads. The
// one request with no marked option is the one that withholds it on purpose,
// and it still says why. Pinned here over every gate of every built-in
// definition that can be reached by completing the steps before it.

const WORKFLOWS = path.join(ENGINE_DIR, 'workflows');
const BUILT_INS = fs.readdirSync(WORKFLOWS).filter(file => file.endsWith('.yml')).map(file => file.slice(0, -4)).sort();

/** Refusals that say the gate is not asked on this path, never that its request is short of anything. */
const NOT_ASKED = /^(gate-guard-false|gate-brief-value-missing|gate-brief-no-directions): /;

function resolved(name) {
  const result = verb(['resolve', `--definition=${path.join(WORKFLOWS, `${name}.yml`)}`]);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}

/** A value for each input the definition `name` requires and gives no default: text for a string, true for a bool. */
function requiredInputs(name) {
  const declared = readDefinition(path.join(WORKFLOWS, `${name}.yml`)).doc?.inputs ?? {};
  return Object.fromEntries(Object.entries(declared)
    .filter(([, input]) => input && input.required === true && !Object.hasOwn(input, 'default'))
    .map(([key, input]) => [key, input.type === 'bool' ? true : 'Add a settings page']));
}

/**
 * What `gate-brief --request` prints for `gate` of a fresh run of `name`,
 * every node before it completed with a summary — or null when that one write
 * is refused, for a step that completes only with a file this walk never
 * writes: such a gate is reached by its own tests, not here.
 */
function requestAt(t, name, graph, gate) {
  const run = scratch(t, { type: name, name: `2026-10-06-${gate}` });
  freeze(run, { definition: path.join(WORKFLOWS, `${name}.yml`), inputs: requiredInputs(name) });
  const before = graph.nodes.slice(0, graph.nodes.findIndex(node => node.id === gate));
  if (before.length) {
    const walked = verb(['write-state', `--state=${run.state}`], delegating({
      nodes: Object.fromEntries(before.map(node => [node.id, { status: 'completed' }])),
      node_summaries: Object.fromEntries(before.filter(node => node.type !== 'gate').map(node => [node.id, { summary: `Finished ${node.id}.` }])),
    }, run));
    if (walked.code !== 0) return null;
  }
  return verb(['gate-brief', `--state=${run.state}`, `--node=${gate}`, '--request']);
}

for (const name of BUILT_INS) {
  test(`${name}: every gate request the engine builds carries one recommended option and a one-line reason`, t => {
    const graph = resolved(name);
    const gates = graph.nodes.filter(node => node.type === 'gate').map(node => node.id);
    let built = 0;
    for (const gate of gates) {
      const printed = requestAt(t, name, graph, gate);
      if (printed === null) continue;
      if (printed.code !== 0) {
        assert.match(printed.stderr, NOT_ASKED, `${gate}: ${printed.stderr}`);
        continue;
      }
      built++;
      const request = JSON.parse(printed.stdout);
      const { recommended } = request.context.checkpoint;
      assert.equal(typeof recommended.reason, 'string', `${gate}: a reason`);
      assert.notEqual(recommended.reason.trim(), '', `${gate}: a reason that says something`);
      assert.doesNotMatch(recommended.reason, /[\r\n]/, `${gate}: on one line`);
      const marked = request.options.filter(option => option.recommended === true).map(option => option.id);
      assert.deepEqual(marked, recommended.option === null ? [] : [recommended.option], `${gate}: the recommended option alone is marked`);
    }
    if (gates.length) assert.ok(built > 0, `${name}: at least one of ${gates.join(', ')} was built`);
  });
}
