import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

import { ROOT, run } from '../helpers.mjs';
import { VIEWER_DATA, departures } from '../../plugins/maister/skills/mockup-studio/scripts/lib/shapes.mjs';
import { element, fakeDocument, fakeWindow, familyScript, markup } from '../fixtures/pages/fake-dom.mjs';

// The mockup viewer's bar: the run's title as a link to the dashboard, the name
// "Mockups" and the pages menu, drawn by the family's script before the viewer's
// own controls; with no run the title is text and the menu is absent. The shell
// writes the `run` key of its data with every publish and the `shell` verb.

const TURN = path.join(ROOT, 'plugins/maister/skills/mockup-studio/scripts/turn.mjs');
const html = fs.readFileSync(path.join(ROOT, 'plugins/maister/skills/mockup-studio/assets/shell.html'), 'utf8').replace(/\r\n/g, '\n');

function lift(name) {
  const start = html.indexOf(`\nfunction ${name}(`);
  assert.ok(start >= 0, `the page defines ${name}`);
  return html.slice(start + 1, html.indexOf('\n}\n', start) + 3);
}

const RUN = { title: 'Inbox rework', dashboard: '../../dashboard.html', data: '../../dashboard-data.js' };
const DATA = {
  task: { title: 'Inbox rework' },
  phases: [{ id: 'spec', name: 'Specification' }],
  pages: [
    { kind: 'dashboard', name: 'Dashboard', href: 'dashboard.html', written: true },
    { kind: 'document', name: 'Specification', href: 'implementation/spec.html', phase: 'spec', written: true },
    { kind: 'mockups', name: 'Sketches v002', href: 'analysis/mockups/index.html#v002', phase: 'spec', written: true },
    { kind: 'mockups', name: 'Final screens v003', href: 'analysis/mockups/index.html#v003', phase: 'spec', written: true },
  ],
};

/** The shell's bar functions run on a fake document, at the address `pathname`; `bar()` draws the family's part. */
function viewer({ run: runKey, pathname = '/p/task/analysis/mockups/index.html', version = 'v003' }) {
  const document = fakeDocument({}, []);
  const slot = element('span', { class: 'fam famslot', id: 'famslot' });
  const bar = element('div', { class: 'bar', id: 'bar' }, [slot]);
  document.body.appendChild(bar);
  const window = fakeWindow();
  const state = { data: runKey ? { run: runKey } : {}, runData: null, compare: null, narrow: false, entry: { version } };
  const context = { window, document, Date, state, location: { pathname }, decodeURIComponent, byId: id => document.getElementById(id), screenInView: () => null };
  const source = `${familyScript(ROOT)}\nlet famSlot = byId('famslot');\n${lift('familyPage')}\n${lift('placeFamily')}\nthis.placeFamily = placeFamily; this.familyPage = familyPage;`;
  vm.runInNewContext(source, context);
  return { bar, slot, state, draw: () => context.placeFamily(), page: (...args) => context.familyPage(...args) };
}

test('with a run: the title links to the dashboard, then the name "Mockups" and the pages menu with the version in view marked', () => {
  const v = viewer({ run: RUN });
  v.state.runData = DATA;
  v.draw();
  const out = markup(v.slot);
  assert.match(out, /<a class="fam-run" href="\.\.\/\.\.\/dashboard\.html">Inbox rework<\/a><span class="fam-sep">›<\/span><span class="fam-here">Mockups<\/span>/);
  assert.match(out, /fam-pages/);
  assert.match(out, /<a class="fam-row fam-cur" href="\.\.\/\.\.\/analysis\/mockups\/index\.html#v003"[^>]*>Final screens v003<span class="fam-end">this page<\/span><\/a>/);
  assert.match(out, /<a class="fam-row" href="\.\.\/\.\.\/analysis\/mockups\/index\.html#v002"/);
  assert.doesNotMatch(out, /fam-switch/, 'the viewer\'s own switch stays the one switch');
  assert.equal(v.bar.children[0], v.slot, 'the family\'s element comes before the viewer\'s own controls');
});

test('with a run whose data has not arrived or cannot be read: the title is text and the pages control is absent', () => {
  const v = viewer({ run: RUN });
  v.draw();
  const out = markup(v.slot);
  assert.match(out, /<span class="fam-run">Inbox rework<\/span>/);
  assert.doesNotMatch(out, /fam-pages|<a /);
  v.state.runData = { task: { title: 'x' } };
  v.draw();
  assert.doesNotMatch(markup(v.slot), /fam-pages/, 'data with no pages list adds no menu');
});

test('with no run: the folder\'s title as plain text and no pages control', () => {
  const v = viewer({ run: null });
  v.draw();
  const out = markup(v.slot);
  assert.match(out, /<span class="fam-run">Mockups<\/span>/);
  assert.doesNotMatch(out, /fam-pages|<a |fam-switch/);
});

test('the version in view is the page of the menu: the folder from the run, index.html and the version', () => {
  const v = viewer({ run: RUN });
  assert.equal(v.page(RUN, 'v002'), 'analysis/mockups/index.html#v002');
  assert.equal(v.page({ ...RUN, dashboard: 'dashboard.html' }, 'v001'), 'index.html#v001');
  assert.equal(v.page({ ...RUN, dashboard: '../../../../../x/dashboard.html' }, 'v001'), '');
});

// ---- the data's `run` key ----

function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-viewer-bar-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const task = path.join(root, '.maister', 'tasks', 'development', '2026-01-01-task');
  fs.mkdirSync(task, { recursive: true });
  return { root, task, mockups: path.join(task, 'analysis', 'mockups') };
}

function turn(where, verb, args = []) {
  const result = run(TURN, [verb, `--task-path=${where.task}`, ...args], undefined, {}, where.root);
  return { ...result, json: result.stdout.trim().startsWith('{') ? JSON.parse(result.stdout) : null };
}

function publish(where, extra = []) {
  const started = turn(where, 'begin');
  assert.equal(started.code, 0, started.stdout + started.stderr);
  fs.writeFileSync(path.join(started.json.version_dir, '.turn.json'), JSON.stringify({
    note: 'a note', format: 'html', fidelity: 'sketch', grounding: { digest: null, stale: false },
    screens: [{ slug: 'inbox', title: 'inbox', html: '<main>inbox</main>' }],
  }));
  const finished = turn(where, 'finish', [`--version=${started.json.version}`, ...extra]);
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
}

function dataOf(where) {
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(where.mockups, 'viewer-data.js'), 'utf8'), sandbox);
  const data = JSON.parse(JSON.stringify(sandbox.window.MAISTER_MOCKUPS));
  assert.deepEqual(departures(data, { type: 'object', keys: VIEWER_DATA }, 'data'), [], 'the declared shape');
  return data;
}

const STATE = options => `task:\n  title: Inbox rework\norchestrator:\n  task_path: x\n${options}workflow:\n  name: development\n`;

test('the data names the run when the task folder holds state with a workflow block, and the addresses are relative to the mockups folder', t => {
  const where = project(t);
  fs.writeFileSync(path.join(where.task, 'orchestrator-state.yml'), STATE(''));
  publish(where);
  assert.deepEqual(dataOf(where).run, { title: 'Inbox rework', dashboard: '../../dashboard.html', data: '../../dashboard-data.js' });
});

test('the data leaves `run` out with no state file, no workflow block, or HTML output off', t => {
  const none = project(t);
  publish(none);
  assert.equal(Object.hasOwn(dataOf(none), 'run'), false, 'no state file');
  const bare = project(t);
  fs.writeFileSync(path.join(bare.task, 'orchestrator-state.yml'), 'task:\n  title: x\n');
  publish(bare);
  assert.equal(Object.hasOwn(dataOf(bare), 'run'), false, 'no workflow block');
  const off = project(t);
  fs.writeFileSync(path.join(off.task, 'orchestrator-state.yml'), STATE('  options:\n    html_output: false\n'));
  publish(off);
  assert.equal(Object.hasOwn(dataOf(off), 'run'), false, 'html output off');
});

test('the run is the folder beside --record, not the task folder, when that flag is given; the shell verb reads the task folder', t => {
  const where = project(t);
  const other = path.join(where.root, 'other-run');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'orchestrator-state.yml'), STATE('').replace('Inbox rework', 'The other run'));
  fs.writeFileSync(path.join(where.task, 'orchestrator-state.yml'), STATE(''));
  publish(where, [`--record=${path.join(other, 'record.json')}`]);
  const written = dataOf(where).run;
  assert.equal(written.title, 'The other run');
  assert.equal(written.dashboard, '../../../../../../other-run/dashboard.html');
  assert.equal(turn(where, 'shell').code, 0);
  assert.equal(dataOf(where).run.title, 'Inbox rework');
});
