import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, FIXTURES, freeze, readState, scratch, verb, write } from '../helpers.mjs';

// A built-in workflow's context block holds a few keys whose shape every
// reader of a state file relies on: the references, each a mapping naming its
// source under `path`, the design reference, a mapping, and the architecture
// decision, one string. A step's prose records them, so the writer holds the
// shape: a value sent in another one is refused with the shape to send, and
// nothing is written. Only what a write sends is judged — a state file that
// already holds an older run's value is never read back or repaired — and a
// project workflow's own block is never held.

const DEVELOPMENT = path.join(ENGINE_DIR, 'workflows/development.yml');
const PRODUCT_DESIGN = path.join(ENGINE_DIR, 'workflows/product-design.yml');
const CUSTOM = path.join(FIXTURES, 'custom-workflow/release-audit.yml');

function development(t) {
  const run = scratch(t);
  freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } });
  return run;
}

function productDesign(t) {
  const run = scratch(t, { type: 'product-design', name: '2026-01-05-page' });
  freeze(run, { definition: PRODUCT_DESIGN, inputs: { task_description: 'Design a page' } });
  return run;
}

/** Send `context` and expect the refusal: its code first on stderr, and the state file as it was. */
function refused(run, context, ...named) {
  const before = fs.readFileSync(run.state, 'utf8');
  const result = verb(['write-state', `--state=${run.state}`], { context });
  assert.equal(result.code, 1, result.stderr);
  assert.match(result.stderr, /^state-patch-invalid: /);
  for (const text of named) assert.ok(result.stderr.includes(text), `${text}\n${result.stderr}`);
  assert.ok(result.stderr.includes('Nothing was written. Correct that value and send the write again'), result.stderr);
  assert.equal(fs.readFileSync(run.state, 'utf8'), before, 'a refused write leaves the state file byte for byte');
}

test('context shapes: product design refuses a research reference sent as a bare path, and takes the mapping', t => {
  const run = productDesign(t);
  refused(run, { research_reference: '.maister/tasks/research/2026-01-02-photos' },
    'design_context.research_reference', '".maister/tasks/research/2026-01-02-photos"', '`path`', 'research_question');

  const reference = { path: '.maister/tasks/research/2026-01-02-photos', research_question: 'Where do photos live?' };
  write(run, { context: { research_reference: reference } });
  assert.deepEqual(readState(run).design_context.research_reference, reference);
});

test('context shapes: development refuses an architecture decision sent as a mapping, and takes one string or null', t => {
  const run = development(t);
  refused(run, { architecture_decision: { approach: 'Extend the notes route', rationale: 'It has a precedent' } },
    'task_context.architecture_decision', 'one string');
  refused(run, { architecture_decision: ['Extend the notes route'] }, 'task_context.architecture_decision');

  write(run, { context: { architecture_decision: 'Extend the notes route and its store.' } });
  assert.equal(readState(run).task_context.architecture_decision, 'Extend the notes route and its store.');
  write(run, { context: { architecture_decision: null } });
  assert.equal(readState(run).task_context.architecture_decision, null);
});

test('context shapes: a reference names its source under `path`, whatever else it carries', t => {
  const run = development(t);
  const invented = { source: '../research/outputs/research-report.md', copied: 'analysis/research-context/research-report.md', question: 'Why?' };
  refused(run, { research_reference: invented }, 'task_context.research_reference', '`path`', 'local_copy');
  refused(run, { architecture_reference: { source: 'docs/design.md', copied: 'analysis/architecture-context/high-level-design.md' } },
    'task_context.architecture_reference', '`path`', 'has_decision_log');
  refused(run, { work_reference: 'docs/pack' }, 'task_context.work_reference', '`path`');
  refused(run, { research_reference: { path: null, research_question: null } }, 'task_context.research_reference');
  refused(run, { research_reference: { path: [] } }, 'task_context.research_reference');

  const context = {
    research_reference: {
      path: '.maister/tasks/research/2026-01-02-photos',
      research_question: 'Where do photos live?',
      research_type: 'technical',
      confidence_level: 'high',
      local_copy: 'analysis/research-context',
    },
    architecture_reference: { path: 'docs/design.md', local_copy: 'analysis/architecture-context', has_decision_log: true },
    work_reference: { path: 'docs/pack' },
  };
  write(run, { context });
  const state = readState(run).task_context;
  assert.deepEqual(state.research_reference, context.research_reference);
  assert.deepEqual(state.architecture_reference, context.architecture_reference);
  assert.deepEqual(state.work_reference, context.work_reference);

  // Seeded from several research tasks: the paths as a list.
  write(run, { context: { research_reference: { path: ['research/a', 'research/b'] } } });
  assert.deepEqual(readState(run).task_context.research_reference, { path: ['research/a', 'research/b'] });
  // Null clears a key.
  write(run, { context: { work_reference: null } });
  assert.equal(readState(run).task_context.work_reference, null);
});

test('context shapes: the design reference is a mapping', t => {
  const run = development(t);
  refused(run, { design_reference: 'analysis/design-context/INDEX.md' }, 'task_context.design_reference', 'index_path');
  refused(run, { design_reference: ['product-design'] }, 'task_context.design_reference');

  const reference = { source: 'product-design', product_design_path: '.maister/tasks/product-design/2026-01-03-page', mockup_count: 3, has_brief: true, index_path: 'analysis/design-context/INDEX.md' };
  write(run, { context: { design_reference: reference } });
  assert.deepEqual(readState(run).task_context.design_reference, reference);
});

test('context shapes: one wrong key refuses the whole write, the right keys beside it included', t => {
  const run = development(t);
  refused(run, { risk_level: 'low', work_reference: { path: 'docs/pack' }, architecture_decision: { approach: 'x' } },
    'task_context.architecture_decision');
  assert.equal(readState(run).task_context, undefined);
});

test('context shapes: a value an earlier run left in another shape is never read back or repaired', t => {
  const run = productDesign(t);
  // What a run started on an earlier build may hold: the reference as a bare path.
  fs.appendFileSync(run.state, '\ndesign_context:\n  research_reference: .maister/tasks/research/2026-01-02-photos\n');
  write(run, { context: { greenfield: false } });
  const state = readState(run).design_context;
  assert.equal(state.greenfield, false);
  assert.equal(state.research_reference, '.maister/tasks/research/2026-01-02-photos');
});

test('context shapes: a project workflow\'s own block is not held to them', t => {
  const run = scratch(t, { type: 'release-audit', name: '2026-01-05-v2' });
  freeze(run, { definition: CUSTOM, inputs: { release: 'v2.4.0' } });
  const context = { research_reference: 'notes/why.md', architecture_decision: { approach: 'lockfile first' }, design_reference: 'none' };
  write(run, { context });
  assert.deepEqual(readState(run).release_audit_context, context);
});

// The steps that record these keys name them, so the first write is right and
// the refusal is the exception.

/** A guide's text with its line wrapping gone, so a sentence is matched wherever it breaks. */
function guide(name) {
  return fs.readFileSync(path.join(ENGINE_DIR, 'workflows', name), 'utf8').replace(/\r\n?/g, '\n').replace(/\s+/g, ' ');
}

/** One node's section of a guide, from its heading to the next node's. */
function section(text, node) {
  const start = text.indexOf(` ## \`${node}\` `);
  assert.notEqual(start, -1, node);
  const end = text.indexOf(' ## `', start + 1);
  return text.slice(start, end === -1 ? undefined : end);
}

test('context shapes: development\'s guide names the keys of each reference and the form of the decision', () => {
  const text = guide('development.md');
  const intake = section(text, 'intake');
  for (const key of ['`path`', '`research_question`', '`research_type`', '`confidence_level`', '`local_copy`',
    '`has_decision_log`', '`source`', '`product_design_path`', '`quick_design_path`', '`mockup_count`', '`has_brief`',
    '`has_decision`', '`index_path`']) {
    assert.ok(intake.includes(key), `the intake names ${key}`);
  }
  assert.ok(text.includes('**Write the chosen approach to `task_context.architecture_decision`** as one string'), 'the decision is one string');
});

test('context shapes: product design\'s guide records the research reference as its table spells it', () => {
  const text = guide('product-design.md');
  assert.ok(text.includes('| `research_reference` | `intake` | `{path, research_question}` of a research task named on invocation |'));
  assert.ok(section(text, 'intake').includes('Record `design_context.research_reference` as `{path, research_question}`'));
});

// A declared artifact may be a folder, and several of the built-ins' are: a
// reader that opens every declared path as a file is wrong, not the run.
test('context shapes: the grammar lets an artifact path name a directory, and the built-ins declare some', () => {
  const grammar = fs.readFileSync(path.join(ENGINE_DIR, 'references/grammar.md'), 'utf8').replace(/\r\n?/g, '\n').replace(/\s+/g, ' ');
  assert.ok(grammar.includes('It may name a file or a directory.'));
  const artifacts = definition => JSON.parse(verb(['resolve', `--definition=${definition}`]).stdout).nodes
    .find(node => node.id === 'intake').outputs.artifacts;
  assert.equal(artifacts(DEVELOPMENT).research_context, 'analysis/research-context');
  assert.equal(artifacts(DEVELOPMENT).work_context, 'analysis/work-context');
  assert.equal(artifacts(PRODUCT_DESIGN).research_context, 'context/research-context');
});
