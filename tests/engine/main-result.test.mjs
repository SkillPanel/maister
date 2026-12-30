import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { readDefinition } from '../../plugins/maister/skills/workflow-engine/scripts/lib/definition.mjs';
import { displayOf, resultRefParts } from '../../plugins/maister/skills/workflow-engine/scripts/lib/display.mjs';
import { companionsOf, explainerOf } from '../../plugins/maister/skills/workflow-engine/scripts/lib/companions.mjs';
import { resolve } from '../../plugins/maister/skills/workflow-engine/scripts/lib/graph.mjs';
import { ENGINE_DIR, FIXTURES, freezePatch, readDashboard, scratch, verb, write } from '../helpers.mjs';

// The run's main result: the definition's `display.main_result` names it, the
// projection marks the first written page of the list `main: true`, and no
// other page carries the key.

const PAGES = path.join(FIXTURES, 'pages');

function frozenRun(t, file, { type, overlays = [], inputs = null } = {}) {
  const run = scratch(t, { type, name: `2026-01-05-${type}` });
  const { patch } = freezePatch({ definition: path.join(PAGES, file), overlays: overlays.map(each => path.join(PAGES, each)), task: { title: 'Main result sample' }, inputs });
  const frozen = verb(['write-state', `--state=${run.state}`], patch, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(frozen.code, 0, frozen.stderr);
  return run;
}

function put(run, relative, text) {
  const file = path.join(run.dir, ...relative.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/** The main result sample with its brief, explainer, plan and one mockup version on disk. */
function mainRun(t, options = {}) {
  const run = frozenRun(t, 'main-result.yml', { type: 'main-result', ...options });
  fs.cpSync(path.join(PAGES, 'run', 'analysis'), path.join(run.dir, 'analysis'), { recursive: true });
  put(run, 'analysis/product-explainer.html', '<!DOCTYPE html>\n<title>Explainer</title>\n');
  put(run, 'implementation/implementation-plan.md', fs.readFileSync(path.join(PAGES, 'plan', 'implementation-plan.md'), 'utf8'));
  put(run, 'analysis/mockups/versions/v001/index.html', '<!DOCTYPE html>\n');
  put(run, 'analysis/mockups/index.html', '<!DOCTYPE html>\n');
  write(run, {
    nodes: { brief: { status: 'completed' }, screens: { status: 'completed' } },
    node_summaries: {
      brief: { summary: 'Briefed.', artifacts: ['analysis/product-brief.md', 'analysis/product-explainer.html'] },
      screens: { summary: 'Drew the screens.', artifacts: ['analysis/mockups/versions/v001/index.html'] },
    },
  });
  return run;
}

const mainOf = run => readDashboard(run).pages.filter(page => Object.hasOwn(page, 'main'));

test('projection: the first page of the list that is written is the main result, and the only page that carries the key', t => {
  const run = mainRun(t);
  assert.deepEqual(mainOf(run), [{ kind: 'document', name: 'Implementation plan', href: 'implementation/implementation-plan.html', phase: 'planning', written: true, changing: true, main: true }]);
  for (const page of readDashboard(run).pages) assert.deepEqual(Object.keys(page).filter(key => !['kind', 'name', 'href', 'phase', 'written', 'changing', 'main'].includes(key)), [], 'no internal key is published');
});

test('projection: a page not written falls through to the next one the list names', t => {
  const run = mainRun(t);
  fs.rmSync(path.join(run.dir, 'implementation'), { recursive: true });
  write(run, {});
  assert.deepEqual(mainOf(run).map(page => [page.kind, page.href]), [['explainer', 'analysis/product-explainer.html']]);
  fs.rmSync(path.join(run.dir, 'analysis', 'product-explainer.html'));
  write(run, {});
  assert.deepEqual(mainOf(run).map(page => [page.kind, page.href]), [['document', 'analysis/product-brief.html']], 'the step and its artifact key name that artifact\'s page');
  fs.rmSync(path.join(run.dir, 'analysis', 'product-brief.md'));
  fs.rmSync(path.join(run.dir, 'analysis', 'product-brief.html'), { force: true });
  write(run, {});
  assert.deepEqual(mainOf(run), [], 'nothing the list names is written: no main result');
});

test('projection: an overlay\'s list replaces the base\'s whole, and a step alone names its first page', t => {
  const run = mainRun(t, { overlays: ['main-result.overlay.yml'] });
  assert.deepEqual(mainOf(run).map(page => [page.kind, page.phase, page.href]), [['mockups', 'screens', 'analysis/mockups/index.html#v001']]);
});

test('projection: a definition that names no main result marks no page', t => {
  const run = frozenRun(t, 'menu.yml', { type: 'menu' });
  put(run, 'analysis/product-brief.md', fs.readFileSync(path.join(PAGES, 'run', 'analysis', 'product-brief.md'), 'utf8'));
  write(run, { nodes: { brief: { status: 'completed' } }, node_summaries: { brief: { summary: 'Briefed.', artifacts: ['analysis/product-brief.md'] } } });
  const pages = readDashboard(run).pages;
  assert.ok(pages.some(page => page.kind === 'document' && page.written), 'a page is written');
  assert.deepEqual(pages.filter(page => Object.hasOwn(page, 'main')), []);
});

test('projection: a mockup step whose folder is an input lists its page from the recorded input, else the default, and is the main result', t => {
  const fallback = frozenRun(t, 'mockup-turn.yml', { type: 'mockup-turn' });
  put(fallback, 'analysis/mockups/versions/v002/index.html', '<!DOCTYPE html>\n');
  put(fallback, 'analysis/mockups/index.html', '<!DOCTYPE html>\n');
  write(fallback, { nodes: { turn: { status: 'completed' } }, node_summaries: { turn: { summary: 'Drew v002.', artifacts: ['analysis/mockups/versions/v002/index.html'] } } });
  assert.deepEqual(readDashboard(fallback).pages.filter(page => page.kind === 'mockups'),
    [{ kind: 'mockups', name: 'Mockup turn v002', href: 'analysis/mockups/index.html#v002', phase: 'turn', written: true, changing: false, main: true }]);

  const given = frozenRun(t, 'mockup-turn.yml', { type: 'mockup-given', inputs: { output_subdir: 'design/screens' } });
  put(given, 'design/screens/versions/v001/index.html', '<!DOCTYPE html>\n');
  write(given, { nodes: { turn: { status: 'completed' } }, node_summaries: { turn: { summary: 'Drew v001.', artifacts: ['design/screens/versions/v001/index.html'] } } });
  assert.deepEqual(readDashboard(given).pages.filter(page => page.kind === 'mockups').map(page => [page.href, page.main]), [['design/screens/versions/v001/index.html', true]]);
});

// The built-ins: each names its main result, and each entry is a page the workflow draws.

const BUILTINS = ['development', 'research', 'product-design', 'performance', 'migration', 'mockup-studio', 'second-check'];

test('every built-in names its main result, each entry a step of its own with a page: a companion document, an explainer or a mockup step', () => {
  const first = {};
  for (const name of BUILTINS) {
    const definition = readDefinition(path.join(ENGINE_DIR, 'workflows', `${name}.yml`));
    const { main_result: results } = displayOf({ definition });
    assert.ok(results.length > 0, `${name} names its main result`);
    const companions = companionsOf({ definition });
    for (const ref of results) {
      const { node, key } = resultRefParts(ref);
      const step = definition.doc.nodes[node];
      assert.ok(step, `${name}: ${ref} names a step`);
      if (key === null) {
        assert.equal(step.uses, 'skill:mockup-studio', `${name}: ${ref} alone is a mockup step`);
        continue;
      }
      assert.ok(Object.hasOwn(step.outputs?.artifacts ?? {}, key), `${name}: ${ref} names a declared artifact`);
      const page = (companions[node] ?? []).includes(key) || explainerOf(step)?.key === key;
      assert.ok(page, `${name}: ${ref} is a companion document or an explainer`);
    }
    first[name] = results[0];
  }
  // The explainer comes first wherever the workflow writes one.
  assert.deepEqual(first, {
    development: 'finalization.explainer',
    research: 'research-foundation.explainer',
    'product-design': 'brief.explainer',
    performance: 'finalization.explainer',
    migration: 'verification.report',
    'mockup-studio': 'turn',
    'second-check': 'verification.report',
  });
});

test('naming the main result moves no graph hash', () => {
  for (const name of BUILTINS) {
    const definition = readDefinition(path.join(ENGINE_DIR, 'workflows', `${name}.yml`));
    const { main_result: _dropped, ...display } = definition.doc.display;
    const bare = { ...definition, doc: { ...definition.doc, display } };
    assert.equal(resolve({ definition }).graph_hash, resolve({ definition: bare }).graph_hash, name);
  }
});

// The merge and the validator.

test('displayOf: a later layer\'s list replaces the earlier one whole, null clears it, and a malformed list is dropped', () => {
  const base = { display: { main_result: ['verification.report', 'specification.spec'] } };
  assert.deepEqual(displayOf({ definition: base }).main_result, ['verification.report', 'specification.spec']);
  assert.deepEqual(displayOf({ definition: base, overlays: [{ display: { main_result: ['turn'] } }] }).main_result, ['turn']);
  assert.deepEqual(displayOf({ definition: base, overlays: [{ display: { main_result: null } }] }).main_result, []);
  assert.deepEqual(displayOf({ definition: base, overlays: [{ display: { main_result: [] } }] }).main_result, []);
  for (const bad of ['verification.report', ['Verification.report'], ['a.b.c'], ['turn', 'turn'], [7]]) {
    assert.deepEqual(displayOf({ definition: base, overlays: [{ display: { main_result: bad } }] }).main_result, ['verification.report', 'specification.spec'], JSON.stringify(bad));
  }
  assert.deepEqual(displayOf({ definition: { display: { titles: { a: 'A' } } } }).main_result, [], 'a definition naming none has an empty list');
  const profiled = { doc: { extends: 'x.yml', profiles: { quick: { display: { main_result: ['planning.plan'] } } } } };
  assert.deepEqual(displayOf({ definition: base, overlays: [profiled], profile: 'quick' }).main_result, ['planning.plan'], 'a profile has the last word');
});

function validateWith(t, lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-main-result-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const text = fs.readFileSync(path.join(PAGES, 'main-result.yml'), 'utf8')
    .replace('  main_result: [planning.plan, brief.explainer, brief.brief]\n', lines.map(line => `  ${line}\n`).join(''));
  fs.writeFileSync(path.join(dir, 'main-result.yml'), text);
  fs.copyFileSync(path.join(PAGES, 'main-result.md'), path.join(dir, 'main-result.md'));
  const result = verb(['validate', `--definition=${path.join(dir, 'main-result.yml')}`]);
  return { code: result.code, report: JSON.parse(result.stdout) };
}

test('validate: a main result that is not a list, a malformed entry and an entry named twice are errors', t => {
  const string = validateWith(t, ['main_result: planning.plan']);
  assert.notEqual(string.code, 0);
  assert.deepEqual(string.report.errors.map(error => error.path), ['display.main_result']);
  const bad = validateWith(t, ['main_result: [Planning.plan, brief.brief, brief.brief]']);
  assert.deepEqual(bad.report.errors.map(error => error.path), ['display.main_result.0', 'display.main_result.2']);
  assert.match(bad.report.errors[1].message, /listed twice/);
});

test('validate: a step the graph lacks, or an artifact key the step does not declare, warns and does not fail', t => {
  const { code, report } = validateWith(t, ['main_result: [ghost, brief.nope, brief.brief, screens]']);
  assert.equal(code, 0, JSON.stringify(report.errors));
  assert.deepEqual(report.warnings, [
    'main-result-unknown-node:display.main_result.0:ghost',
    'main-result-unknown-artifact:display.main_result.1:brief',
  ]);
});
