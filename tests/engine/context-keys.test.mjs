import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { readDefinition } from '../../plugins/maister/skills/workflow-engine/scripts/lib/definition.mjs';
import { briefOf } from '../../plugins/maister/skills/workflow-engine/scripts/lib/brief.mjs';
import { CONTEXT_SHAPES, SHARED_BLOCKS, contextKeyOf, contextPatch, knownContextKey } from '../../plugins/maister/skills/workflow-engine/scripts/lib/context-shapes.mjs';
import { CONTEXT_BLOCKS } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state.mjs';
import { SUITE_RUNS } from '../../plugins/maister/skills/workflow-engine/scripts/lib/interface-shapes.mjs';
import { ENGINE_DIR, FIXTURES, freeze, readState, scratch, verb, write } from '../helpers.mjs';

// The context keys a step records: each built-in declares them per node
// (`brief:` `context`), the engine knows the shape of each, and the closing
// patch the brief prints shows them. A key the guide tells a step to record
// and its node does not declare would be searched for in the references again,
// so the guide and the declarations are held to each other, both ways.

const WORKFLOWS = path.join(ENGINE_DIR, 'workflows');
const BUILT_INS = fs.readdirSync(WORKFLOWS).filter(name => name.endsWith('.yml')).map(name => name.slice(0, -4));
const CUSTOM = path.join(FIXTURES, 'custom-workflow/release-audit.yml');

/**
 * The keys a section names and its step does not record as such, with the reason. A
 * new mention of a key is declared on the node or argued for here.
 */
const ONLY_READ = {
  development: {
    intake: {
      research_question: 'a part of research_reference here, not a key of its own',
      research_type: 'a part of research_reference here, not a key of its own',
    },
    verification: {
      'verification_context.last_status': 'the verifier records it',
      'verification_context.suite_run': 'the verifier records it; the gate reads it',
    },
  },
  performance: { verification: { 'verification_context.suite_run': 'the verifier records it; the gate reads it' } },
  migration: {
    specification: {
      current_system: 'handed to the creator, recorded by current-state-analysis',
      target_system: 'handed to the creator, recorded by gap-analysis',
      risk_level: 'handed to the creator, recorded by gap-analysis',
      breaking_changes: 'handed to the creator, recorded by gap-analysis',
    },
    verification: {
      'verification_context.last_status': 'the verifier records it',
      'verification_context.suite_run': 'the verifier records it; the gate reads it',
      'verification_context.issues_found': 'findings-merge records it',
    },
  },
  'product-design': {
    'problem-approval': { quick_design_question: 'read for the next command, recorded by intake' },
    brief: { midway_options: 'read for a screen\'s version, recorded by convergence' },
  },
};

const guideOf = name => fs.readFileSync(path.join(WORKFLOWS, `${name}.md`), 'utf8').replace(/\r\n?/g, '\n');

/** The node sections of a guide: id → text. */
function sectionsOf(text) {
  const sections = {};
  for (const part of text.split(/^(?=## )/m)) {
    const id = /^## `([^`]+)`/.exec(part)?.[1];
    if (id) sections[id] = part;
  }
  return sections;
}

/** Every context key a section names in backticks, as a definition would declare it. */
function named(section) {
  const keys = new Set();
  for (const [, quoted] of section.matchAll(/`([a-z][a-z0-9_.]*)`/g)) {
    const [block, key, ...rest] = quoted.split('.');
    if (key !== undefined && rest.length === 0) {
      if (CONTEXT_BLOCKS.includes(block)) keys.add(key);
      else if (SHARED_BLOCKS.includes(block)) keys.add(quoted);
    } else if (key === undefined && block.includes('_') && knownContextKey(block)) keys.add(block);
  }
  return keys;
}

/** What is wrong between a definition's declarations and its guide, a line each. */
function problems(name, doc, guide) {
  const brief = briefOf({ definition: { file: `${name}.yml`, doc } });
  const sections = sectionsOf(guide);
  const found = [];
  for (const [node, entry] of Object.entries(brief)) {
    for (const key of entry.context ?? []) {
      if (!knownContextKey(key)) found.push(`${name} ${node}: ${key} is declared and unknown`);
      if (!named(sections[node] ?? '').has(key)) found.push(`${name} ${node}: ${key} is declared and the guide never names it`);
    }
  }
  for (const [node, text] of Object.entries(sections)) {
    for (const key of named(text)) {
      if ((brief[node]?.context ?? []).includes(key) || ONLY_READ[name]?.[node]?.[key]) continue;
      // `project_doc_paths` is a key of the shared block and of research's own: one bare mention may be either.
      if ((brief[node]?.context ?? []).some(each => each.endsWith(`.${key}`))) continue;
      found.push(`${name} ${node}: the guide names ${key} and the node does not declare it`);
    }
  }
  return found;
}

const docOf = name => readDefinition(path.join(WORKFLOWS, `${name}.yml`)).doc;

test('context keys: every built-in declares what its guide tells a step to record, and only keys the engine knows', () => {
  assert.ok(BUILT_INS.length >= 6);
  for (const name of BUILT_INS) assert.deepEqual(problems(name, docOf(name), guideOf(name)), [], name);
});

test('context keys: an unknown key, a guide key no node declares and a declaration no guide names are each found', () => {
  const doc = docOf('development');
  const guide = guideOf('development');
  const withIntake = context => ({ ...doc, brief: { ...doc.brief, intake: { ...doc.brief.intake, context } } });
  const unknown = problems('development', withIntake([...doc.brief.intake.context, 'work_referense']), guide);
  assert.ok(unknown.includes('development intake: work_referense is declared and unknown'), unknown.join('\n'));
  const undeclared = problems('development', withIntake(doc.brief.intake.context.filter(key => key !== 'work_reference')), guide);
  assert.deepEqual(undeclared, ['development intake: the guide names work_reference and the node does not declare it']);
  const added = problems('development', doc, guide.replace('## `tdd-red`\n', '## `tdd-red`\n\nRecord `task_context.failing_test`.\n'));
  assert.deepEqual(added, ['development tdd-red: the guide names failing_test and the node does not declare it']);
  const stale = problems('development', doc, guide.replaceAll('tech_clarified', 'clarified'));
  assert.ok(stale.includes('development specification: tech_clarified is declared and the guide never names it'), stale.join('\n'));
});

test('context keys: an exception is for a key its section still names', () => {
  for (const [name, nodes] of Object.entries(ONLY_READ)) {
    const sections = sectionsOf(guideOf(name));
    for (const [node, keys] of Object.entries(nodes)) {
      for (const key of Object.keys(keys)) assert.ok(named(sections[node]).has(key), `${name} ${node}: ${key}`);
    }
  }
});

/** A printed patch, or a part of one, as a value: each open choice between true and false taken as true. */
const parsed = text => JSON.parse(text.replace(/true\|false/g, 'true'));

test('context keys: every key is one a step may declare, and its placeholder is JSON the writer\'s shape test passes', () => {
  for (const [declared, { patch, holds }] of Object.entries(CONTEXT_SHAPES)) {
    assert.notEqual(contextKeyOf(declared), null, declared);
    const value = parsed(patch);
    if (holds) assert.ok(holds(value), declared);
  }
  assert.equal(parsed(CONTEXT_SHAPES['verification_context.suite_run'].patch), SUITE_RUNS.join('|'));
  assert.equal(contextKeyOf('project_context'), null);
  assert.equal(contextKeyOf('task_context.risk_level'), null, 'a run\'s own block is never spelled');
  assert.deepEqual(contextKeyOf('project_context.project_doc_paths'), { block: 'project_context', key: 'project_doc_paths' });
  assert.deepEqual(contextPatch([]), []);
});

/** The `closing patch` line of a node's brief. */
function closingOf(run, node) {
  const result = verb(['node-brief', `--state=${run.state}`, `--node=${node}`]);
  assert.equal(result.code, 0, result.stderr);
  return result.stdout.split('\n').find(line => line.startsWith('closing patch'));
}

const patchIn = line => parsed(line.slice(line.indexOf('{')));

test('context keys: the closing patch shows each declared key in its block, and the writer takes it as printed', t => {
  const run = scratch(t);
  freeze(run, { definition: path.join(WORKFLOWS, 'development.yml'), inputs: { task_description: 'Add a page' } });
  const line = closingOf(run, 'intake');
  assert.ok(line.startsWith('closing patch (fill each <…>; leave out a context key with nothing to record; never re-send workflow): '), line);
  assert.ok(line.includes('"work_reference": {"path": "<the context pack as given>"}'), line);
  const patch = patchIn(line);
  assert.deepEqual(Object.keys(patch), ['nodes', 'node_summaries', 'context', 'project_context']);
  assert.deepEqual(Object.keys(patch.context), ['research_reference', 'architecture_reference', 'design_reference', 'work_reference']);
  assert.deepEqual(patch.project_context, { project_doc_paths: ['<path from the project root>'] });

  write(run, { context: patch.context, project_context: patch.project_context });
  const state = readState(run);
  assert.deepEqual(state.task_context.work_reference, patch.context.work_reference);
  assert.deepEqual(state.task_context.design_reference, patch.context.design_reference);
  assert.deepEqual(state.project_context, patch.project_context);

  const gap = closingOf(run, 'gap-analysis');
  assert.ok(gap.endsWith('"context": {"task_characteristics": {"has_reproducible_defect": true|false, "modifies_existing_code": true|false, '
    + '"creates_new_entities": true|false, "involves_data_operations": true|false, "ui_heavy": true|false}, '
    + '"risk_level": "low|medium|high", "scope_expanded": true|false}}'), gap);
});

test('context keys: every declared key of every built-in is written where its closing patch puts it', t => {
  const inputs = { 'product-design': { task_description: 'Design a page' }, research: { question: 'Why?' } };
  for (const name of BUILT_INS) {
    const declared = Object.entries(briefOf({ definition: readDefinition(path.join(WORKFLOWS, `${name}.yml`)) })).filter(([, entry]) => entry.context);
    if (declared.length === 0) continue;
    const run = scratch(t, { type: name, name: '2026-01-05-keys' });
    freeze(run, { definition: path.join(WORKFLOWS, `${name}.yml`), inputs: inputs[name] ?? { task_description: 'Do it' } });
    for (const [node, entry] of declared) {
      const { nodes: _nodes, node_summaries: _summaries, ...recorded } = patchIn(closingOf(run, node));
      const printed = Object.entries(recorded).flatMap(([block, keys]) => Object.keys(keys).map(key => (block === 'context' ? key : `${block}.${key}`)));
      assert.deepEqual([...printed].sort(), [...entry.context].sort(), `${name} ${node}`);
      write(run, recorded);
      const state = readState(run);
      const own = CONTEXT_BLOCKS.find(block => state[block]);
      for (const [block, keys] of Object.entries(recorded)) {
        for (const [key, value] of Object.entries(keys)) assert.deepEqual(state[block === 'context' ? own : block][key], value, `${name} ${node} ${key}`);
      }
    }
  }
});

test('context keys: a verification step does not show what the verifier already recorded', t => {
  const run = scratch(t);
  freeze(run, { definition: path.join(WORKFLOWS, 'development.yml'), inputs: { task_description: 'Add a page' } });
  assert.ok(!closingOf(run, 'verification').includes('suite_run'));
  assert.ok(closingOf(run, 'planning').startsWith('closing patch (fill each <…>; never re-send workflow): '), 'a step with no context keys prints no word of them');
});

test('context keys: a project workflow works without the list, and one with keys of its own sees where they go', t => {
  const bare = scratch(t, { type: 'release-audit', name: '2026-01-05-v2' });
  freeze(bare, { definition: CUSTOM, inputs: { release: 'v2.4.0' } });
  assert.ok(!closingOf(bare, 'intake').includes('"context"'));

  const dir = path.join(path.dirname(scratch(t).state), 'definitions');
  fs.mkdirSync(dir, { recursive: true });
  const source = fs.readFileSync(CUSTOM, 'utf8');
  assert.ok(!/^brief:/m.test(source));
  fs.writeFileSync(path.join(dir, 'release-audit.yml'), source.replace(/^nodes:/m,
    'brief:\n  intake:\n    context: [release_manager, work_reference, verification_context.suite_run]\n\nnodes:'));
  fs.copyFileSync(CUSTOM.replace('.yml', '.md'), path.join(dir, 'release-audit.md'));
  const own = scratch(t, { type: 'release-audit', name: '2026-01-05-v3' });
  freeze(own, { definition: path.join(dir, 'release-audit.yml'), inputs: { release: 'v2.4.0' } });
  assert.ok(closingOf(own, 'intake').includes('"context": {"release_manager": "<value>", "work_reference": {"path": "<the context pack as given>"}}, '
    + `"verification_context": {"suite_run": "${SUITE_RUNS.join('|')}"}`), closingOf(own, 'intake'));
});
