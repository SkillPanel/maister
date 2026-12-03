import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { FIXTURES, ROOT, freezePatch, scratch, snapshot, verb, write } from '../helpers.mjs';
import { redrawnLine } from '../../plugins/maister/skills/workflow-engine/scripts/lib/resume-check.mjs';

// A run that has not ended, resumed, has its pages drawn again: the dashboard's
// two files copied over the ones there, every declared page drawn, the data
// projected, and one line said once. A second resume says nothing. A run that
// has ended — completed, failed or stopped — is never written to, neither by
// the resume check nor by draw-pages.

const PAGES = path.join(FIXTURES, 'pages');
const ASSETS = path.join(ROOT, 'plugins/maister/skills/orchestrator-framework/assets');

/**
 * A run frozen from the explained definition, its brief completed, holding
 * what an older run holds: a model-written page beside the brief, the old
 * dashboard page with no script file, an explainer with a breadcrumb, and
 * data that lists no pages.
 */
function olderRun(t, { name = '2026-01-05-older', html = true } = {}) {
  const run = scratch(t, { type: 'pages', name });
  const { patch } = freezePatch({ definition: path.join(PAGES, 'explained.yml'), task: { title: 'Older sample' }, orchestrator: { options: { html_output: html } } });
  const frozen = verb(['write-state', `--state=${run.state}`], patch, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(frozen.code, 0, frozen.stderr);
  write(run, { nodes: { brief: { status: 'completed' } } });
  fs.cpSync(path.join(PAGES, 'run'), run.dir, { recursive: true });
  fs.cpSync(path.join(PAGES, 'older'), run.dir, { recursive: true });
  fs.rmSync(path.join(run.dir, 'dashboard.js'), { force: true });
  if (html) fs.writeFileSync(path.join(run.dir, 'dashboard-data.js'), 'window.MAISTER_DATA = {"task": {"title": "Older sample"}, "phases": []};\n');
  return run;
}

function resume(run) {
  const result = verb(['resume-check', `--state=${run.state}`]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  return JSON.parse(result.stdout);
}

/** The run's state with its task's status set by hand, as a run that has ended records it. */
function ended(run, status) {
  const text = fs.readFileSync(run.state, 'utf8');
  const next = text.replace(/^(task:\n(?:  .*\n)*?  status: )in_progress$/m, `$1${status}`);
  assert.notEqual(next, text, 'the status was set');
  fs.writeFileSync(run.state, next);
}

const read = (run, file) => fs.readFileSync(path.join(run.dir, file), 'utf8');

test('an older run resumed has its pages drawn again and both dashboard files copied over, with the line once and redrawn', t => {
  const run = olderRun(t);
  const olderExplainer = read(run, 'analysis/brief-explainer.html');
  const report = resume(run);
  assert.equal(report.redrawn, 'Pages drawn again: 1 document page and the dashboard');
  const dashboard = pathToFileURL(path.join(run.dir, 'dashboard.html')).href;
  assert.ok(report.next.startsWith(`show Dashboard: ${dashboard} once; run no opener; show Pages drawn again: 1 document page and the dashboard once; `), report.next);
  for (const name of ['dashboard.html', 'dashboard.js']) {
    assert.equal(read(run, name), fs.readFileSync(path.join(ASSETS, name), 'utf8'), `${name} is the plugin's own again`);
  }
  assert.match(read(run, 'analysis/product-brief.html'), /<body class="fam" data-fam-name="Product brief" data-fam-title="Older sample"/, 'the model-written page is drawn by the engine now');
  assert.equal(read(run, 'analysis/brief-explainer.html'), olderExplainer, 'the explainer with a breadcrumb is left as it is');
  const data = read(run, 'dashboard-data.js');
  assert.match(data, /"pages": \[/, 'the data lists the pages again');
  assert.doesNotMatch(read(run, 'orchestrator-state.yml'), /redrawn|Pages drawn again/, 'the state file is never written');
});

test('a second resume of the same run says nothing and writes nothing in it', t => {
  const run = olderRun(t);
  resume(run);
  const before = snapshot(run.dir);
  const again = resume(run);
  assert.equal(Object.hasOwn(again, 'redrawn'), false);
  assert.doesNotMatch(again.next, /Pages drawn again/);
  assert.deepEqual(snapshot(run.dir), before);
});

test('a filled explainer is drawn again on resume and counted with the pages', t => {
  const run = olderRun(t, { name: '2026-01-05-marked' });
  fs.copyFileSync(path.join(PAGES, 'explainer/brief-explainer.html'), path.join(run.dir, 'analysis/brief-explainer.html'));
  const report = resume(run);
  assert.equal(report.redrawn, 'Pages drawn again: 2 document pages and the dashboard');
  assert.match(read(run, 'analysis/brief-explainer.html'), /data-fam-page="analysis\/brief-explainer\.html" data-fam-root="\.\."/);
});

test('a dashboard file that cannot be copied is a viewer-uncopied warning, and the other file and the pages are still written', t => {
  const run = olderRun(t, { name: '2026-01-05-blocked' });
  // A folder holding a file where the script belongs: no file can be renamed over it, on any system.
  fs.mkdirSync(path.join(run.dir, 'dashboard.js', 'kept'), { recursive: true });
  const result = verb(['resume-check', `--state=${run.state}`]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stderr, /^warning: dashboard\.js was not copied \(viewer-uncopied: .+\); the resume check is unaffected$/m);
  assert.equal(JSON.parse(result.stdout).redrawn, 'Pages drawn again: 1 document page and the dashboard');
  assert.equal(read(run, 'dashboard.html'), fs.readFileSync(path.join(ASSETS, 'dashboard.html'), 'utf8'));
  assert.ok(fs.statSync(path.join(run.dir, 'dashboard.js')).isDirectory(), 'what was there is left as it was');
  assert.equal(fs.existsSync(path.join(run.dir, 'dashboard.js.tmp')), false, 'no temp file is left behind');
});

test('with HTML output off the resume check writes nothing in the run and says nothing', t => {
  const run = olderRun(t, { name: '2026-01-05-off', html: false });
  const before = snapshot(run.dir);
  const report = resume(run);
  assert.equal(Object.hasOwn(report, 'redrawn'), false);
  assert.deepEqual(snapshot(run.dir), before);
});

for (const status of ['completed', 'failed', 'stopped']) {
  test(`a ${status} run is byte for byte after the resume check and after draw-pages`, t => {
    const run = olderRun(t, { name: `2026-01-05-${status}` });
    ended(run, status);
    const before = snapshot(run.dir);
    const report = resume(run);
    assert.equal(report.status, status);
    assert.equal(Object.hasOwn(report, 'redrawn'), false);
    assert.deepEqual(snapshot(run.dir), before, 'the resume check wrote nothing');
    for (const args of [[`--state=${run.state}`], [`--file=${path.join(run.dir, 'analysis/product-brief.md')}`], [`--file=${path.join(run.dir, 'analysis/brief-explainer.html')}`]]) {
      const drawn = verb(['draw-pages', ...args]);
      assert.equal(drawn.code, 1, drawn.stdout);
      assert.match(drawn.stderr, /^draw-pages-run-ended: /);
    }
    assert.deepEqual(snapshot(run.dir), before, 'draw-pages wrote nothing');
  });
}

test('the line has four wordings, and none when nothing was written', () => {
  assert.equal(redrawnLine(3, true), 'Pages drawn again: 3 document pages and the dashboard');
  assert.equal(redrawnLine(0, true), 'Pages drawn again: the dashboard');
  assert.equal(redrawnLine(3, false), 'Pages drawn again: 3 document pages');
  assert.equal(redrawnLine(1, false), 'Pages drawn again: 1 document page');
  assert.equal(redrawnLine(1, true), 'Pages drawn again: 1 document page and the dashboard');
  assert.equal(redrawnLine(0, false), null);
});
