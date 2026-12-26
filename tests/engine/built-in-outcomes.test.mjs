import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { readDefinition } from '../../plugins/maister/skills/workflow-engine/scripts/lib/definition.mjs';
import { displayOf, titleOf } from '../../plugins/maister/skills/workflow-engine/scripts/lib/display.mjs';
import { ENGINE_DIR } from '../helpers.mjs';

// The built-in definitions say, for each gate, what every option does and which
// document the checkpoint leads its review with.

const BUILTINS = fs.readdirSync(path.join(ENGINE_DIR, 'workflows'))
  .filter(name => name.endsWith('.yml'))
  .map(name => path.join(ENGINE_DIR, 'workflows', name));

// The gates that carry no subject entry, each with the reason it has none.
const NO_SUBJECT = {
  'migration/resolution-approval': 'closes a step that declares no artifact',
  'product-design/direction-approval': 'asks from its directions, whose chosen sketches lead its review list already',
};

const load = file => {
  const definition = readDefinition(file);
  const nodes = definition.doc.nodes ?? {};
  return { name: path.basename(file, '.yml'), nodes, display: definition.doc.display ?? {}, titles: displayOf({ definition }).titles };
};

const gatesOf = nodes => Object.entries(nodes).filter(([, node]) => node.type === 'gate');

/** The ids of every node that runs after `id`, by the needs edges. */
function after(nodes, id) {
  const found = new Set();
  const queue = [id];
  while (queue.length) {
    const at = queue.shift();
    for (const [other, node] of Object.entries(nodes)) {
      if ((node.needs ?? []).includes(at) && !found.has(other)) { found.add(other); queue.push(other); }
    }
  }
  return found;
}

const effectOf = effect => effect?.effect ?? effect;

test('no continue promises an end: beside it an open choice may still be asked, or left for later work', () => {
  for (const file of BUILTINS) {
    const { name, nodes, display } = load(file);
    for (const [gate, node] of gatesOf(nodes)) {
      for (const [option, effect] of Object.entries(node.options ?? {})) {
        if (effectOf(effect) !== 'continue') continue;
        assert.doesNotMatch(display.option_outcomes?.[gate]?.[option] ?? '', /\b(?:ends|closes)\b/, `${name}/${gate}/${option}`);
      }
    }
  }
});

test('every continue and revise option of every built-in gate has an outcome sentence', () => {
  const missing = [];
  let count = 0;
  for (const file of BUILTINS) {
    const { name, nodes, display } = load(file);
    for (const [gate, node] of gatesOf(nodes)) {
      for (const [option, effect] of Object.entries(node.options ?? {})) {
        const kind = effectOf(effect);
        const sentence = display.option_outcomes?.[gate]?.[option];
        // A stop reads the engine's own sentence, bar the one stop that ends the
        // run for another workflow and says so.
        if (kind === 'stop' && !(name === 'product-design' && option === 'use-quick-design')) {
          assert.equal(sentence, undefined, `${name}/${gate}/${option}: a stop takes the engine's own sentence`);
          continue;
        }
        if (typeof sentence !== 'string') missing.push(`${name}/${gate}/${option}`);
        else count += 1;
      }
    }
  }
  assert.deepEqual(missing, []);
  assert.equal(count, 67);
});

test('no outcome names a later step by its title or opens with Runs or Re-runs', () => {
  const offenders = [];
  for (const file of BUILTINS) {
    const { name, nodes, display, titles } = load(file);
    for (const [gate, options] of Object.entries(display.option_outcomes ?? {})) {
      const later = [...after(nodes, gate)].map(id => titleOf(titles, id).toLowerCase());
      for (const [option, sentence] of Object.entries(options)) {
        const lower = sentence.toLowerCase();
        const hit = later.find(title => lower.includes(title));
        if (hit) offenders.push(`${name}/${gate}/${option} names "${hit}"`);
        if (/^(Runs|Re-runs) /.test(sentence)) offenders.push(`${name}/${gate}/${option} opens with Runs or Re-runs`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test('every outcome is one line of at most 200 characters ending with a full stop', () => {
  const offenders = [];
  for (const file of BUILTINS) {
    const { name, display } = load(file);
    for (const [gate, options] of Object.entries(display.option_outcomes ?? {})) {
      for (const [option, sentence] of Object.entries(options)) {
        if (sentence.includes('\n') || sentence.length > 200 || !sentence.endsWith('.')) offenders.push(`${name}/${gate}/${option}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test('every built-in gate has a subject whose step and artifact key exist, bar the two that say why not', () => {
  const unexplained = [];
  const seen = new Set();
  for (const file of BUILTINS) {
    const { name, nodes, display } = load(file);
    for (const [gate] of gatesOf(nodes)) {
      const key = `${name}/${gate}`;
      const ref = display.subjects?.[gate];
      if (key in NO_SUBJECT) {
        seen.add(key);
        assert.equal(ref, undefined, `${key} has no subject: it ${NO_SUBJECT[key]}`);
        continue;
      }
      const [node, artifact] = typeof ref === 'string' ? ref.split('.') : [];
      if (!node || !artifact || !nodes[node] || !(artifact in (nodes[node].outputs?.artifacts ?? {}))) unexplained.push(`${key}: ${ref}`);
    }
    for (const gate of Object.keys(display.subjects ?? {})) {
      assert.equal(nodes[gate]?.type, 'gate', `${name}: subjects.${gate} names a gate`);
    }
  }
  assert.deepEqual(unexplained, []);
  assert.deepEqual([...seen].sort(), Object.keys(NO_SUBJECT).sort());
});
