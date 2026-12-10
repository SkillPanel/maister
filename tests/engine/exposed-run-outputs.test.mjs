import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ENGINE_DIR, delegating, freeze, readState, scratch, verb, write as writeState } from '../helpers.mjs';
import { readDefinition } from '../../plugins/maister/skills/workflow-engine/scripts/lib/definition.mjs';

// What a development, migration or performance run hands back by name: the
// work log and the verification report, and from development the browser
// checks' report and the folder their screenshots land in. Each key is an
// entry of the workflow-level `outputs:` block naming an output a node
// declares, so whoever starts the workflow asks for a file by key and reads
// its path from the producing node. The keys and paths here are the contract
// such a reader is written against.

const WORKFLOWS = path.join(ENGINE_DIR, 'workflows');
const DEVELOPMENT = path.join(WORKFLOWS, 'development.yml');
const SCREENSHOTS = 'verification/screenshots';

const EXPOSED = {
  development: {
    work_log: 'implementation/work-log.md',
    verification_report: 'verification/implementation-verification.md',
    e2e_report: 'verification/e2e-verification-report.md',
    screenshots: SCREENSHOTS,
  },
  migration: {
    work_log: 'implementation/work-log.md',
    verification_report: 'verification/implementation-verification.md',
  },
  performance: {
    work_log: 'implementation/work-log.md',
    verification_report: 'verification/implementation-verification.md',
  },
};

// A built-in step that declares delegates completes only with them listed.
const write = (run, patch) => writeState(run, delegating(patch));

/** Write an empty file at `relative` under `dir`, creating its folder. */
function put(dir, relative) {
  const file = path.join(dir, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '');
}

/** The lines `run-complete` printed about the browser checks' own artifacts. */
function missingOfBrowserChecks(result) {
  return result.stdout.split('\n').filter(line => line.startsWith('missing-artifact: e2e-verification '));
}

/**
 * A development run walked to its end with every optional stretch but the
 * browser checks skipped. `browser` answers the verification approval: true
 * runs the checks, false goes past them. `captured` puts the screenshots
 * folder and the report on disk before the checks complete; `summary` is the
 * closing summary the checks' node records.
 */
function closedRun(t, { browser, captured = false, summary = {} }) {
  const run = scratch(t);
  const graph = freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Tag the notes' } });
  const ids = graph.nodes.map(node => node.id);
  const before = id => ids.slice(0, ids.indexOf(id));
  const completed = list => Object.fromEntries(list.map(id => [id, { status: 'completed' }]));
  write(run, {
    nodes: {
      ...completed(before('verification-approval')),
      'gap-analysis': { status: 'completed', values: { has_reproducible_defect: false, mockups_needed: false, risk_level: 'low' } },
      'tdd-red': { status: 'skipped' },
      'tdd-red-approval': { status: 'skipped' },
      'ui-mockups': { status: 'skipped' },
      'mockup-approval': { status: 'skipped' },
      'planning-approval-publish': { status: 'skipped' },
      'tdd-green': { status: 'skipped' },
      'verification-options': { status: 'completed', values: { user_docs_enabled: false } },
    },
  });
  write(run, {
    nodes: { 'verification-approval': { status: 'completed' } },
    node_summaries: { 'verification-approval': { decisions: [{ option: browser ? 'continue-to-browser-checks' : 'continue-past-verification' }] } },
  });
  if (browser) {
    if (captured) {
      put(run.dir, 'verification/e2e-verification-report.md');
      put(run.dir, `${SCREENSHOTS}/01-initial-page.png`);
      put(run.dir, `${SCREENSHOTS}/mockups/board.png`);
    }
    write(run, {
      nodes: { 'e2e-verification': { status: 'completed' } },
      node_summaries: { 'e2e-verification': { summary: 'Browser checks ran.', ...summary } },
    });
    write(run, { nodes: { 'e2e-approval': { status: 'completed' } } });
  }
  write(run, { task: { status: 'completed' }, nodes: { finalization: { status: 'completed' } } });
  return run;
}

for (const [name, exposed] of Object.entries(EXPOSED)) {
  test(`${name} exposes its run outputs by key, each naming a path a node declares`, () => {
    const file = path.join(WORKFLOWS, `${name}.yml`);
    const validated = JSON.parse(verb(['validate', `--definition=${file}`]).stdout);
    assert.deepEqual(validated.errors ?? [], []);
    assert.deepEqual((validated.warnings ?? []).filter(each => String(each.code ?? each).includes('exposed-output')), []);

    const { doc } = readDefinition(file);
    assert.deepEqual(Object.keys(doc.outputs), ['artifacts'], 'no values are exposed');
    const paths = Object.fromEntries(Object.entries(doc.outputs.artifacts).map(([key, reference]) => {
      const [node, kind, artifact] = reference.split('.');
      assert.equal(kind, 'artifacts');
      return [key, doc.nodes[node].outputs.artifacts[artifact]];
    }));
    assert.deepEqual(paths, exposed);
  });
}

test('the browser checks declare the screenshots folder, and may leave it and the report unwritten with no browser', () => {
  const { doc } = readDefinition(DEVELOPMENT);
  assert.equal(doc.nodes['e2e-verification'].outputs.artifacts.screenshots, SCREENSHOTS);
  const absent = doc.brief['e2e-verification'].absent;
  assert.deepEqual(Object.keys(absent).sort(), ['e2e', 'fidelity', 'screenshots']);
  assert.equal(absent.screenshots, absent.e2e);
});

test('browser checks that captured: the folder is registered on the step\'s summary and nothing is missing', t => {
  const run = closedRun(t, { browser: true, captured: true, summary: { absent: { fidelity: 'No design index.' } } });
  const registered = readState(run).node_summaries['e2e-verification'].artifacts.map(each => each.path);
  assert.ok(registered.includes(SCREENSHOTS), `the folder is among ${JSON.stringify(registered)}`);
  assert.ok(registered.includes('verification/e2e-verification-report.md'));
  assert.equal(registered.filter(each => each.startsWith(`${SCREENSHOTS}/`)).length, 0, 'the folder is one entry, never a file list');

  const result = verb(['run-complete', `--state=${run.state}`]);
  assert.deepEqual(missingOfBrowserChecks(result), []);
  assert.equal(result.stdout.trimEnd().split('\n').pop(), 'RUN-COMPLETE');
});

test('browser checks skipped at the approval: the run closes with none of their outputs owed', t => {
  const run = closedRun(t, { browser: false });
  const state = readState(run);
  assert.equal(state.workflow.nodes['e2e-verification'].status, 'skipped');
  assert.equal(fs.existsSync(path.join(run.dir, SCREENSHOTS)), false, 'nothing made the folder');

  const result = verb(['run-complete', `--state=${run.state}`]);
  assert.deepEqual(missingOfBrowserChecks(result), []);
  assert.equal(result.stdout.trimEnd().split('\n').pop(), 'RUN-COMPLETE');
});

test('browser checks with no browser: the sanctioned absences print no line, an unsanctioned one names the folder', t => {
  const reason = 'No browser tool in the session, so the checks did not run.';
  const sanctioned = closedRun(t, { browser: true, summary: { absent: { e2e: reason, fidelity: reason, screenshots: reason } } });
  assert.deepEqual(missingOfBrowserChecks(verb(['run-complete', `--state=${sanctioned.state}`])), []);

  const silent = closedRun(t, { browser: true, summary: { absent: { e2e: reason, fidelity: reason } } });
  assert.deepEqual(missingOfBrowserChecks(verb(['run-complete', `--state=${silent.state}`])),
    [`missing-artifact: e2e-verification ${SCREENSHOTS}`]);
});

test('a workflow that starts development may declare the exposed keys, and no other', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-run-outputs-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const parent = artifacts => {
    const file = path.join(dir, 'parent.yml');
    fs.writeFileSync(file, [
      'name: parent',
      'version: 1',
      'inputs:',
      '  subject: {type: string, required: true}',
      'nodes:',
      '  build:',
      '    uses: workflow:development',
      '    needs: []',
      '    with:',
      '      task_description: "${inputs.subject}"',
      '    outputs:',
      '      artifacts:',
      ...Object.entries(artifacts).map(([key, value]) => `        ${key}: ${value}`),
      '',
    ].join('\n'));
    const report = JSON.parse(verb(['validate', `--definition=${file}`]).stdout);
    return (report.warnings ?? []).map(each => String(each.code ?? each)).filter(each => each.startsWith('unresolved-subrun-output:'));
  };
  assert.deepEqual(parent(EXPOSED.development), []);
  assert.deepEqual(parent({ screenshots: 'verification/captures' }), ['unresolved-subrun-output:build:screenshots'], 'a key binds to the path the producing step declares');
  assert.deepEqual(parent({ spec: 'implementation/spec.md' }), ['unresolved-subrun-output:build:spec'], 'a key development does not expose');
});
