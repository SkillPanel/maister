import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, freeze, scratch, verb, delegating, write as writeState } from '../helpers.mjs';
import { SUBJECT_KINDS, subjectByRef, subjectOf } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-subject.mjs';

// A built-in step that declares delegates completes only with them listed;
// every write here sends them as a session that dispatched them would.
const write = (run, patch) => writeState(run, delegating(patch, run));

// A gate's checkpoint names the one output it asks the operator to approve,
// `subject: {path, kind}`, read off the declared output keys of the nodes the
// gate closes — never off a file name. Absent when nothing is found.

const DEVELOPMENT = path.join(ENGINE_DIR, 'workflows/development.yml');
const PRODUCT_DESIGN = path.join(ENGINE_DIR, 'workflows/product-design.yml');

function onDisk(run, relative) {
  const file = path.join(run.dir, ...relative.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '# written\n');
}

/** Every node before `gate` completed, `closing` with a summary, the stretch's skipped nodes as given. */
function walkTo(run, definition, gate, closing, nodes = {}) {
  const graph = freeze(run, { definition, inputs: { task_description: 'Tag the notes' } });
  const completed = {};
  for (const node of graph.nodes) {
    if (node.id === gate) break;
    completed[node.id] = { status: 'completed' };
  }
  write(run, { nodes: { ...completed, ...nodes }, node_summaries: { [closing]: { summary: 'Done.' } } });
  return graph;
}

function gateBrief(run, node, form) {
  const result = verb(['gate-brief', `--state=${run.state}`, `--node=${node}`, form]);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}

const SKIP_MOCKUPS = { 'ui-mockups': { status: 'skipped' }, 'mockup-approval': { status: 'skipped' } };

test('subject: the specification gate names the specification, and the request carries it in its checkpoint only', t => {
  const run = scratch(t);
  // The gate closes the audit, which declares no subject key; the
  // specification behind it is the subject, and the audit's report is not.
  walkTo(run, DEVELOPMENT, 'specification-approval', 'spec-audit', SKIP_MOCKUPS);
  onDisk(run, 'implementation/spec.md');
  onDisk(run, 'verification/spec-audit.md');
  const checkpoint = gateBrief(run, 'specification-approval', '--checkpoint');
  assert.deepEqual(checkpoint.subject, { path: 'implementation/spec.md', kind: 'specification' });
  assert.ok(checkpoint.review.some(each => each.path === checkpoint.subject.path), 'the subject is one of the files up for review');
  const request = gateBrief(run, 'specification-approval', '--request');
  assert.deepEqual(request.context.checkpoint.subject, checkpoint.subject);
  assert.equal(Object.hasOwn(request, 'subject'), false, 'the request\'s own keys are unchanged');
});

test('subject: a gate whose stretch declares no subject key takes the document its definition names', t => {
  const run = scratch(t);
  walkTo(run, DEVELOPMENT, 'gap-approval', 'gap-analysis', {
    'gap-analysis': { status: 'completed', values: { has_reproducible_defect: false, mockups_needed: false, risk_level: 'low' } },
  });
  onDisk(run, 'analysis/gap-analysis.md');
  const checkpoint = gateBrief(run, 'gap-approval', '--checkpoint');
  assert.deepEqual(checkpoint.subject, { path: 'analysis/gap-analysis.md', kind: 'report' },
    'the entry under display.subjects names it; its key has no kind, so it reads as a report');
  assert.equal(Object.hasOwn(checkpoint.subject, 'key'), false, 'no key field reaches the checkpoint');
  assert.deepEqual(gateBrief(run, 'gap-approval', '--request').context.checkpoint.subject, checkpoint.subject);
});

test('subject: a pick of a key with no kind reads as a report; a pick of a known key takes its kind', t => {
  const run = scratch(t);
  onDisk(run, 'analysis/gap-analysis.md');
  onDisk(run, 'implementation/spec.md');
  const byId = new Map([
    ['gap-analysis', { outputs: { artifacts: { gap: 'analysis/gap-analysis.md' } } }],
    ['specification', { outputs: { artifacts: { spec: 'implementation/spec.md' } } }],
  ]);
  const ids = ['gap-analysis', 'specification'];
  assert.deepEqual(subjectByRef({ ref: 'gap-analysis.gap', ids, byId, runDir: run.dir }),
    { path: 'analysis/gap-analysis.md', kind: 'report', node: 'gap-analysis' });
  assert.deepEqual(subjectByRef({ ref: 'specification.spec', ids, byId, runDir: run.dir }),
    { path: 'implementation/spec.md', kind: 'specification', node: 'specification' });
});

test('subject: a declared subject that is not on disk is no subject', t => {
  const run = scratch(t);
  walkTo(run, DEVELOPMENT, 'specification-approval', 'spec-audit', SKIP_MOCKUPS);
  assert.equal(Object.hasOwn(gateBrief(run, 'specification-approval', '--checkpoint'), 'subject'), false);
});

test('subject: the delivery scope comes before the brief it is approved with', t => {
  const run = scratch(t);
  const graph = freeze(run, { definition: PRODUCT_DESIGN, inputs: { task_description: 'Share calendars' } });
  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  onDisk(run, 'outputs/product-brief.md');
  assert.deepEqual(subjectOf({ ids: ['brief'], byId, runDir: run.dir }), { path: 'outputs/product-brief.md', kind: 'brief' },
    'without the scope on disk, the brief');
  onDisk(run, 'outputs/delivery-scope.yml');
  assert.deepEqual(subjectOf({ ids: ['brief'], byId, runDir: run.dir }), { path: 'outputs/delivery-scope.yml', kind: 'delivery-scope' });
});

test('subject: a specification comes before the prototypes beside it; a folder of screens reads as a folder', t => {
  const run = scratch(t);
  const graph = freeze(run, { definition: PRODUCT_DESIGN, inputs: { task_description: 'Share calendars' } });
  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  const ids = ['specification', 'screens'];
  fs.mkdirSync(path.join(run.dir, 'analysis/mockups'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, 'analysis/mockups/.mockups.json'), '{}');
  assert.equal(subjectOf({ ids, byId, runDir: run.dir }), null, 'a folder holding only a hidden file names nothing');
  onDisk(run, 'analysis/mockups/share-dialog.html');
  assert.deepEqual(subjectOf({ ids, byId, runDir: run.dir }), { path: 'analysis/mockups/', kind: 'mockups' });
  onDisk(run, 'analysis/feature-spec.md');
  assert.deepEqual(subjectOf({ ids, byId, runDir: run.dir }), { path: 'analysis/feature-spec.md', kind: 'specification' });
});

test('subject: an interpolated or escaping declared path is passed over', t => {
  const run = scratch(t);
  onDisk(run, 'spec.md');
  const byId = new Map([
    ['a', { id: 'a', outputs: { artifacts: { spec: '${inputs.spec}', plan: '../../outside.md' } } }],
    ['b', { id: 'b', outputs: { artifacts: { plan: 'spec.md' } } }],
  ]);
  fs.writeFileSync(path.join(run.dir, '../../outside.md'), 'x\n');
  t.after(() => fs.rmSync(path.join(run.dir, '../../outside.md'), { force: true }));
  assert.deepEqual(subjectOf({ ids: ['a', 'b'], byId, runDir: run.dir }), { path: 'spec.md', kind: 'plan' });
});

test('subject: the kinds are a closed list, in precedence order', () => {
  assert.deepEqual(SUBJECT_KINDS.map(each => each.kind), ['delivery-scope', 'report', 'brief', 'specification', 'plan', 'mockups']);
});

const RESEARCH = path.join(ENGINE_DIR, 'workflows/research.yml');

test('subject: a research checkpoint names its report, not the research question\'s brief beside it', t => {
  const run = scratch(t);
  const graph = freeze(run, { definition: RESEARCH, inputs: { question: 'Which cache fits the reports?' } });
  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  onDisk(run, 'planning/research-brief.md');
  assert.deepEqual(subjectOf({ ids: ['research-foundation'], byId, runDir: run.dir }), { path: 'planning/research-brief.md', kind: 'brief' },
    'without the report on disk, the brief');
  onDisk(run, 'outputs/research-report.md');
  assert.deepEqual(subjectOf({ ids: ['research-foundation'], byId, runDir: run.dir }), { path: 'outputs/research-report.md', kind: 'report' });
});

test('subject: a verification checkpoint names its verification report', t => {
  const run = scratch(t);
  const graph = freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Tag the notes' } });
  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  assert.equal(subjectOf({ ids: ['verification'], byId, runDir: run.dir }), null, 'no report written yet names nothing');
  onDisk(run, 'verification/implementation-verification.md');
  assert.deepEqual(subjectOf({ ids: ['verification'], byId, runDir: run.dir }), { path: 'verification/implementation-verification.md', kind: 'report' });
});

test('subject: the delivery scope comes before the report, and the report before the brief', t => {
  const run = scratch(t);
  const byId = new Map([
    ['wrap', { id: 'wrap', outputs: { artifacts: { brief: 'outputs/brief.md', report: 'outputs/report.md', delivery_scope: 'outputs/scope.yml' } } }],
  ]);
  for (const file of ['outputs/brief.md', 'outputs/report.md', 'outputs/scope.yml']) onDisk(run, file);
  const subject = () => subjectOf({ ids: ['wrap'], byId, runDir: run.dir });
  assert.deepEqual(subject(), { path: 'outputs/scope.yml', kind: 'delivery-scope' });
  fs.rmSync(path.join(run.dir, 'outputs/scope.yml'));
  assert.deepEqual(subject(), { path: 'outputs/report.md', kind: 'report' }, 'the report ahead of the brief');
  fs.rmSync(path.join(run.dir, 'outputs/report.md'));
  assert.deepEqual(subject(), { path: 'outputs/brief.md', kind: 'brief' });
});
