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
  const view = { screen: null };
  const context = { window, document, Date, state, location: { pathname }, decodeURIComponent, byId: id => document.getElementById(id), screenInView: () => view.screen };
  const source = `${familyScript(ROOT)}\nlet famSlot = byId('famslot');\n${lift('familyPage')}\n${lift('placeFamily')}\nthis.placeFamily = placeFamily; this.familyPage = familyPage;`;
  vm.runInNewContext(source, context);
  return { document, bar, slot, state, view, draw: () => context.placeFamily(), page: (...args) => context.familyPage(...args) };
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

test('the title and the pages menu are on the bar on every view: in Compare, and at a narrow width with a screen in view', () => {
  for (const [name, set] of [
    ['Compare', v => { v.state.compare = { offer: { title: 'Inbox layout' } }; }],
    ['a narrow width with a screen in view', v => { v.state.narrow = true; v.view.screen = { row: {} }; }],
    ['Compare at a narrow width', v => { v.state.narrow = true; v.view.screen = { row: {} }; v.state.compare = { offer: { title: 'Inbox layout' } }; }],
  ]) {
    const v = viewer({ run: RUN });
    v.state.runData = DATA;
    set(v);
    v.draw();
    const out = markup(v.slot);
    assert.equal(v.bar.children[0], v.slot, `${name}: the family's element is still first on the bar`);
    assert.match(out, /<a class="fam-run" href="\.\.\/\.\.\/dashboard\.html">Inbox rework<\/a>/, `${name}: the title links to the dashboard`);
    assert.match(out, /fam-pages/, `${name}: the "Pages" control`);
    assert.match(out, /<a class="fam-row fam-cur" [^>]*>Final screens v003/, `${name}: the menu with the version in view marked`);
  }
});

test('the family\'s element is put in its place once, so a draw of the bar leaves the focus on the row of the menu a reader is on', () => {
  const v = viewer({ run: RUN });
  v.state.runData = DATA;
  const moves = [];
  for (const node of [v.bar, v.slot]) {
    const insert = node.insertBefore;
    node.insertBefore = function (child, ref) { moves.push(child.className); return insert.call(this, child, ref); };
  }
  v.draw();
  assert.deepEqual(moves, ['fam-bar'], 'the family\'s bar goes into its element');
  const anchor = () => v.slot.children[0].children.find(child => child.className === 'fam-anchor');
  anchor().children[0].listeners.click();
  anchor().listeners.keydown({ key: 'End', preventDefault() {}, stopPropagation() {} });
  const row = v.document.activeElement;
  assert.equal(row.textContent, 'Final screens v003this page');
  v.state.compare = { offer: { title: 'Inbox layout' } };
  v.draw();
  v.state.narrow = true;
  v.draw();
  assert.deepEqual(moves, ['fam-bar'], 'drawn again, nothing is moved: an element moved loses the focus');
  assert.notEqual(v.document.activeElement, row);
  assert.equal(v.document.activeElement.textContent, 'Final screens v003this page', 'the focus is on the same row');
  assert.equal(anchor().children[1].hidden, false, 'of the menu still open');
});

test('the page keeps the family\'s element and the viewer\'s own controls apart on the bar, on one row while both fit and on two when they do not', () => {
  assert.ok(html.includes('<div class="bar" id="bar"><span class="fam famslot" id="famslot"></span><span class="controls" id="controls"></span></div>'), 'the family\'s element, then the controls\' own');
  const controls = lift('drawControls');
  assert.match(controls, /const bar = byId\('controls'\);/, 'the viewer draws its controls in their own element');
  assert.doesNotMatch(controls, /byId\('bar'\)/, 'and never over the family\'s');
  assert.doesNotMatch(lift('placeFamily'), /\.remove\(\)|state\.compare|state\.narrow|insertBefore/, 'no view takes the title and the menu away, and no draw moves them');
  const style = html.slice(html.indexOf('/* /family:bar */'), html.indexOf('</style>'));
  assert.match(style, /\n\.main > \.bar \{ height: auto; min-height: 44px; flex-wrap: wrap;/, 'the bar grows to a second row');
  assert.match(style, /\n\.famslot \{ display: inline-flex; flex: 0 1 auto; min-width: 0;/, 'the title and the menu keep their width, and a title longer than a row is cut short');
  assert.match(style, /\n\.famslot:empty \{ display: none; \}/, 'an element with nothing drawn in it takes no room');
  assert.match(style, /\n\.controls \{ display: flex; flex: 1 1 auto; min-width: 0;/, 'the controls go to the second row whole and fill it, the crumb cut short there as before');
  assert.equal(style.match(/display: none/g).length, 1, 'at no width and on no view do the styles hide either part');
  assert.match(lift('readRun'), /drawBar\(\);\n[^\n]*\n\s*layoutFrame\(\);/, 'the stage is laid out again once the menu arrived, since the bar may have grown');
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
