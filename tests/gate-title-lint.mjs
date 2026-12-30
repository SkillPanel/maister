#!/usr/bin/env node
/**
 * The gate-title lint: no two gates of one workflow definition ask the same
 * question. The question a gate brief shows is the one the definition gives it
 * (`display.asks`), else generated (`gateAsk`): a gate the definition titles
 * asks its title, any other the lead of its own `ask:`.
 * Two gates that read alike leave the operator, and a cockpit that shows the
 * question as written, unable to tell which approval is open.
 *
 * Usage: `node tests/gate-title-lint.mjs [--definition=<yml> ...]`. With no
 * argument it checks the five built-in workflows.
 *
 * Output: one `FAIL: <file>: <gate> and <gate> both ask "<question>"` line per
 * pair. Exit 1 after printing every failure, 0 when there is none, and 2 on the
 * script's own error — an unreadable definition, a graph that does not resolve,
 * or a usage error.
 *
 * The closing title an untitled gate falls back to is its first need that is
 * not a gate, as the brief finds it for a fresh run; the lint needs no run.
 *
 * Repository tooling: it never ships under `plugins/`, and it sits outside
 * `tests/engine/` so `make test`'s glob never runs it as a test. Zero
 * dependencies beyond the engine's own modules, `node:` builtins only.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { readDefinition } from '../plugins/maister/skills/workflow-engine/scripts/lib/definition.mjs';
import { resolve } from '../plugins/maister/skills/workflow-engine/scripts/lib/graph.mjs';
import { displayOf, partAskOf, plainAskOf, revisedAskOf, titleOf } from '../plugins/maister/skills/workflow-engine/scripts/lib/display.mjs';
import { gateAsk } from '../plugins/maister/skills/workflow-engine/scripts/lib/gate-brief.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKFLOWS = path.join(ROOT, 'plugins/maister/skills/workflow-engine/workflows');
const BUILT_INS = ['development', 'migration', 'mockup-studio', 'performance', 'product-design', 'research', 'second-check'];

/** Every pair of gates in `file` that ask the same question, as FAIL lines. */
export function lintDefinition(file) {
  const definition = readDefinition(file);
  if (definition.doc === null || definition.errors.length) throw new Error(`${file} cannot be read as a definition`);
  const graph = resolve({ definition, overlays: [], profile: null, degraded: [] });
  if (!graph.ok) throw new Error(`${file} does not resolve: ${graph.errors.map(error => error.message ?? error).join('; ')}`);
  const display = displayOf({ definition });
  const { titles } = display;
  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  const asked = new Map();
  const failures = [];
  for (const node of graph.nodes) {
    if (node.type !== 'gate') continue;
    const closing = (node.needs ?? []).find(id => byId.get(id)?.type !== 'gate') ?? node.id;
    const question = plainAskOf(display, node.id) ?? gateAsk(node.ask, titleOf(titles, closing), Object.hasOwn(titles, node.id) ? titles[node.id] : null);
    if (asked.has(question)) {
      failures.push(`FAIL: ${path.relative(ROOT, file).split(path.sep).join('/')}: ${asked.get(question)} and ${node.id} both ask "${question}"`);
    } else asked.set(question, node.id);
  }
  // A gate's part ask is one more question of the definition, held apart from
  // every other the same way. The part's name is the same in each, so it
  // never tells two of them apart.
  for (const node of graph.nodes) {
    const question = node.type === 'gate' ? partAskOf(display, node.id, 'the part') : null;
    if (question === null) continue;
    if (asked.has(question)) {
      failures.push(`FAIL: ${path.relative(ROOT, file).split(path.sep).join('/')}: ${asked.get(question)} and ${node.id}'s part ask both ask "${question}"`);
    } else asked.set(question, `${node.id}'s part ask`);
  }
  // So is the question asked again after a change, with a part and without.
  for (const node of graph.nodes) {
    if (node.type !== 'gate') continue;
    for (const question of new Set([revisedAskOf(display, node.id), revisedAskOf(display, node.id, 'the part')])) {
      if (question === null) continue;
      if (asked.has(question)) {
        failures.push(`FAIL: ${path.relative(ROOT, file).split(path.sep).join('/')}: ${asked.get(question)} and ${node.id}'s revised ask both ask "${question}"`);
      } else asked.set(question, `${node.id}'s revised ask`);
    }
  }
  return failures;
}

function main(argv) {
  const files = [];
  for (const arg of argv) {
    if (!arg.startsWith('--definition=')) {
      console.error(`usage: node tests/gate-title-lint.mjs [--definition=<yml> ...] (unknown argument ${arg})`);
      return 2;
    }
    files.push(path.resolve(arg.slice('--definition='.length)));
  }
  if (!files.length) files.push(...BUILT_INS.map(name => path.join(WORKFLOWS, `${name}.yml`)));
  const failures = [];
  try {
    for (const file of files) failures.push(...lintDefinition(file));
  } catch (err) {
    console.error(`gate-title-lint: ${err.message}`);
    return 2;
  }
  for (const line of failures) console.log(line);
  return failures.length ? 1 : 0;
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

if (process.argv[1] && invokedPath(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
