import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, freeze, scratch, verb, delegating, write as writeState } from '../helpers.mjs';
import { markingContinueOf } from '../../plugins/maister/skills/workflow-engine/scripts/lib/graph.mjs';
import { readDefinition } from '../../plugins/maister/skills/workflow-engine/scripts/lib/definition.mjs';
import { SUBJECT_KINDS } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-subject.mjs';

// A checkpoint leads with the document it asks to approve: the review list
// opens on it and the step that made it speaks first in the *Done* line and
// the driven summary.

const write = (run, patch) => writeState(run, delegating(patch, run));
const WORKFLOWS = path.join(ENGINE_DIR, 'workflows');
const INTERFACE = JSON.parse(fs.readFileSync(path.join(ENGINE_DIR, '../../interface.json'), 'utf8'));
const INPUTS = { research: { question: 'Which store keeps notes safe?' } };

/** Every built-in checkpoint and the document it asks to approve, as `<step>.<output key>`. */
const SUBJECTS = {
  development: {
    'gap-approval': 'gap-analysis.gap',
    'tdd-red-approval': 'tdd-red.red_gate',
    'mockup-approval': 'ui-mockups.mockups',
    'specification-approval': 'specification.spec',
    'planning-approval': 'planning.plan',
    'planning-approval-publish': 'planning.plan',
    'implementation-approval': 'implementation.work_log',
    'verification-approval': 'verification.report',
    'e2e-approval': 'e2e-verification.e2e',
    'docs-approval': 'user-docs.guide',
  },
  migration: {
    'gap-approval': 'gap-analysis.target_state',
    'specification-approval': 'specification.spec',
    'planning-approval': 'planning.plan',
    'execution-approval': 'execution.work_log',
    'verification-approval': 'verification.report',
  },
  'mockup-studio': {},
  performance: {
    'bottleneck-approval': 'bottleneck-analysis.performance_analysis',
    'specification-approval': 'specification.spec',
    'planning-approval': 'planning.plan',
    'implementation-approval': 'implementation.work_log',
    'verification-approval': 'verification.report',
  },
  'product-design': {
    'problem-approval': 'problem.problem_statement',
    'brief-approval': 'brief.brief',
  },
  research: {
    'foundation-approval': 'research-foundation.report',
    'findings-approval': 'research-foundation.report',
    'convergence-approval': 'solution-generation.exploration',
    'design-approval': 'high-level-design.design',
  },
  'second-check': {
    'verification-approval': 'verification.report',
  },
};

const NO_SUBJECT = ['migration/resolution-approval', 'product-design/direction-approval'];

/** The checkpoints that follow another with no step between, so their subject is an earlier stretch's. */
const EARLIER_STRETCH = ['development/planning-approval-publish', 'research/findings-approval'];

const load = name => readDefinition(path.join(WORKFLOWS, `${name}.yml`)).doc;
const builtins = () => fs.readdirSync(WORKFLOWS).filter(file => file.endsWith('.yml')).map(file => path.basename(file, '.yml'));

/** Every literal output file a node declares, as `[key, path]`. */
const declared = node => Object.entries(node.outputs?.artifacts ?? {}).filter(([, file]) => typeof file === 'string' && !file.includes('${'));

/**
 * A run of `name` at `gate`: every node before it completed, each step since
 * the last checkpoint closed with its own headline and summary, every output
 * file those steps declare on disk (a folder holds one file).
 */
function atGate(t, name, gate) {
  const run = scratch(t, { type: name, name: `2026-10-06-${name}` });
  const graph = freeze(run, { definition: path.join(WORKFLOWS, `${name}.yml`), inputs: INPUTS[name] ?? { task_description: 'Add a settings page' } });
  const index = graph.nodes.findIndex(node => node.id === gate);
  const before = graph.nodes.slice(0, index);
  const lastGate = before.map(node => node.type).lastIndexOf('gate');
  const stretch = before.slice(lastGate + 1).filter(node => node.type !== 'gate');
  const nodes = Object.fromEntries(before.map(node => [node.id, { status: 'completed' }]));
  // The values the guards of the walk read, each recorded as on: a bool true, an enum its first word.
  for (const node of before) {
    const values = Object.entries(node.outputs?.values ?? {}).map(([key, kind]) => [key, kind === 'bool' ? true : kind?.enum?.[0] ?? 'x']);
    if (values.length) nodes[node.id].values = Object.fromEntries(values);
  }
  const summaries = Object.fromEntries(stretch.map(node => [node.id, { summary: `The ${node.id} step finished its work.`, headline: `The ${node.id} step is done.` }]));
  // A gate before this one is answered with its first option that sets values, else its first: the writer records the values.
  for (const node of before.filter(each => each.type === 'gate')) {
    const options = Object.entries(node.options ?? {});
    const enabling = ([, each]) => Object.values(each?.sets ?? {}).filter(value => value === true).length;
    const [option] = [...options].sort((a, b) => enabling(b) - enabling(a))[0] ?? [];
    // A gate that takes a mark is left with no recorded answer: a mark needs the directions drawn.
    if (option && markingContinueOf(node) === null) summaries[node.id] = { decisions: [{ option }] };
  }
  for (const node of stretch) {
    for (const [, file] of declared(node)) {
      const target = path.join(run.dir, file);
      const isFolder = file.endsWith('/') || path.extname(file) === '';
      fs.mkdirSync(isFolder ? target : path.dirname(target), { recursive: true });
      fs.writeFileSync(isFolder ? path.join(target, 'index.md') : target, file.endsWith('.yml') ? 'version: 1\nmembers:\n  - {name: core, title: Core, statement: The work, depends_on: []}\nout_of_scope: []\n' : `# ${file}\n`);
    }
  }
  write(run, { nodes, node_summaries: summaries });
  return { run, stretch };
}

const checkpointOf = (run, gate) => {
  const printed = verb(['gate-brief', `--state=${run.state}`, `--node=${gate}`, '--request']);
  assert.equal(printed.code, 0, printed.stderr);
  return JSON.parse(printed.stdout).context.checkpoint;
};

const plainOf = (run, gate) => {
  const printed = verb(['gate-brief', `--state=${run.state}`, `--node=${gate}`]);
  assert.equal(printed.code, 0, printed.stderr);
  return printed.stdout;
};

test('product design: the brief leads the review list and the brief step leads the Done line', t => {
  const { run } = atGate(t, 'product-design', 'brief-approval');
  const checkpoint = checkpointOf(run, 'brief-approval');
  assert.equal(checkpoint.subject.path, 'outputs/product-brief.md');
  assert.equal(checkpoint.subject.kind, 'brief');
  assert.equal(checkpoint.review[0].path, 'outputs/product-brief.md');
  assert.ok(checkpoint.review[1].path.startsWith('analysis/mockups/'), 'the screens the gate also asks to approve follow the brief');
  assert.ok(checkpoint.review.length <= 3, 'the cap of three holds with the subject inserted');
  assert.equal(checkpoint.headline, 'The brief step is done.');
  assert.deepEqual(Object.keys(checkpoint.subject).sort(), ['kind', 'path']);

  const plain = plainOf(run, 'brief-approval');
  assert.match(plain, /^Review: \S*outputs\/product-brief\.md/m, 'the plain Review: line opens with the brief');
  assert.match(plain, /^Review: \S*outputs\/product-brief\.md [^\n]*?, \S*analysis\/mockups\//m, 'the plain Review: line names the screens after the brief');
  assert.ok(plain.indexOf('The brief step finished') >= 0 && plain.indexOf('The brief step finished') < plain.indexOf('The convergence step finished'), 'the brief step speaks first');
});

test('every built-in gate asks to approve the document named for it here, or is one of the two with none', () => {
  assert.deepEqual(builtins().sort(), Object.keys(SUBJECTS).sort());
  const none = [];
  for (const name of builtins()) {
    const doc = load(name);
    assert.deepEqual({ ...doc.display?.subjects }, SUBJECTS[name], name);
    const gates = Object.keys(doc.nodes).filter(id => doc.nodes[id].type === 'gate');
    none.push(...gates.filter(id => !Object.hasOwn(SUBJECTS[name], id)).map(id => `${name}/${id}`));
  }
  assert.deepEqual(none.sort(), NO_SUBJECT);
});

test('every built-in gate with a subject entry leads its review list and its Done line with it', t => {
  const earlier = [];
  for (const name of builtins()) {
    const doc = load(name);
    for (const [gate, ref] of Object.entries(SUBJECTS[name])) {
      const [stepId, key] = ref.split('.');
      const { run, stretch } = atGate(t, name, gate);
      if (!stretch.some(node => node.id === stepId)) {
        earlier.push(`${name}/${gate}`);
        continue;
      }
      const file = declared(doc.nodes[stepId]).find(([each]) => each === key)[1];
      const expected = fs.statSync(path.join(run.dir, file)).isDirectory() ? `${file.replace(/\/$/, '')}/` : file;
      const checkpoint = checkpointOf(run, gate);
      assert.equal(checkpoint.subject?.path, expected, `${name}/${gate}: subject`);
      assert.ok(INTERFACE.checkpoint.subject_kinds.includes(checkpoint.subject.kind), `${name}/${gate}: kind ${checkpoint.subject.kind} is one the interface lists`);
      const known = SUBJECT_KINDS.find(each => each.key === key);
      assert.deepEqual(checkpoint.subject, { path: expected, kind: known ? known.kind : 'report' },
        `${name}/${gate}: a key with no kind reads as a report, and the subject is its path and kind only`);
      const printed = verb(['gate-brief', `--state=${run.state}`, `--node=${gate}`, '--checkpoint']);
      assert.deepEqual(JSON.parse(printed.stdout).subject, checkpoint.subject, `${name}/${gate}: the request carries the checkpoint's subject`);
      assert.equal(checkpoint.review[0].path, expected, `${name}/${gate}: review list opens on the subject`);
      assert.ok(checkpoint.review.length <= 3, `${name}/${gate}: capped at three`);
      assert.equal(new Set(checkpoint.review.map(each => each.path)).size, checkpoint.review.length, `${name}/${gate}: no entry twice`);
      assert.equal(checkpoint.headline, `The ${stepId} step is done.`, `${name}/${gate}: Done line`);
      const reviewLine = plainOf(run, gate).split('\n').find(line => line.startsWith('Review: '));
      assert.ok(reviewLine?.startsWith('Review: ') && reviewLine.slice('Review: '.length).split(' ')[0].replace(/,$/, '').endsWith(expected), `${name}/${gate}: Review: line opens on the subject (${reviewLine})`);
    }
  }
  assert.deepEqual(earlier.sort(), EARLIER_STRETCH, 'every other gate was run');
});

test('the two gates with no subject entry say why: no declared artifact, and chosen sketches that lead already', () => {
  const resolution = load('migration');
  assert.equal(resolution.display.subjects?.['resolution-approval'], undefined);
  const closes = resolution.nodes['resolution-approval'].needs ?? [];
  assert.ok(closes.length > 0);
  for (const id of closes) assert.deepEqual(declared(resolution.nodes[id]), [], `${id} declares no artifact`);

  const design = load('product-design');
  assert.equal(design.display.subjects?.['direction-approval'], undefined);
  assert.notEqual(markingContinueOf(design.nodes['direction-approval']), null, 'the gate is asked from its directions, whose chosen sketches lead its review list');
  assert.deepEqual(NO_SUBJECT.length, 2);
});

test('a folder subject leads as one entry ending in a slash, the files inside it named after it', t => {
  const { run } = atGate(t, 'development', 'mockup-approval');
  const first = checkpointOf(run, 'mockup-approval');
  fs.writeFileSync(path.join(run.dir, first.subject.path, 'extra.md'), '# extra\n');
  const checkpoint = checkpointOf(run, 'mockup-approval');
  assert.equal(checkpoint.subject.kind, 'mockups');
  assert.match(checkpoint.subject.path, /\/$/);
  assert.equal(checkpoint.review[0].path, checkpoint.subject.path);
  assert.equal(checkpoint.review.filter(each => each.path === checkpoint.subject.path).length, 1);
});
