import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ROOT, run } from '../helpers.mjs';
import { writeMockupInput } from '../mockup-input.mjs';
import {
  MANIFEST_KEYS,
  MOCKUPS_JSON_KEYS,
  TURN_RESULT_KEYS,
  VERSIONS_INDEX_KEYS,
} from '../../plugins/maister/skills/mockup-studio/scripts/lib/shapes.mjs';
import { mockupsJson } from '../../plugins/maister/skills/mockup-studio/scripts/lib/render.mjs';

/** The one empty-icon line every mockup page's head carries; any other link is refused. */
const ICON_LINK = '<link rel="icon" href="data:,">';

// The mockup studio's folder verbs, run as a child process the way the skill
// runs them: `turn.mjs begin` allocates a version folder, the turn writes its
// `.turn.json` input file there, and `turn.mjs finish` renders and publishes.
// Each test works in its own scratch project under the OS temp directory; the
// imports from inside the skill are the shapes module, which the written files
// are held to, and the writer of the flat `.mockups.json`, which the published
// file is compared with.

const TURN = path.join(ROOT, 'plugins/maister/skills/mockup-studio/scripts/turn.mjs');
const SUBDIR = 'analysis/mockups';

/** A scratch project with a task folder in it; `name` may hold a space. Removed when the test ends. */
function project(t, name = 'maister-mockup-turn-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), name));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const task = path.join(root, '.maister', 'tasks', 'development', '2026-01-01-task');
  fs.mkdirSync(task, { recursive: true });
  return { root, task, out: path.join(task, SUBDIR), versions: path.join(task, SUBDIR, 'versions') };
}

/** Run one verb from the project root; the JSON on stdout parsed when there is one. */
function turn(where, verbName, args = []) {
  const result = run(TURN, [verbName, `--task-path=${where.task}`, ...args], undefined, {}, where.root);
  let json = null;
  try {
    json = JSON.parse(result.stdout);
  } catch {
    // no JSON: a usage or tooling error, asserted by the test
  }
  return { ...result, json };
}

/** One whole turn: begin, write the input file, finish. Returns the finish result. */
function wholeTurn(where, body, { begin = [], finish = [] } = {}) {
  const started = turn(where, 'begin', begin);
  assert.equal(started.code, 0, started.stdout + started.stderr);
  writeMockupInput(started.json.version_dir, body);
  const finished = turn(where, 'finish', [`--version=${started.json.version}`, ...finish]);
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  return finished.json;
}

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));

/** The bare page and the one picture every screen of an html version names in its manifest. */
const pictured = (slug, width = 1280) => ({ page: `${slug}.html`, captures: [{ width, file: `captures/${slug}-${width}.png` }] });

/** Every file under `dir`, as sorted relative paths. */
function tree(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => path.relative(dir, path.join(entry.parentPath ?? entry.path, entry.name)).split(path.sep).join('/'))
    .sort();
}

/** An html sketch's input as the shared helper lays it out, one group holding `slugs`: what a refused finish keeps. */
const drawn = (...slugs) => ['.draw/main.json', ...slugs.map(slug => `.draw/${slug}.html`), '.turn.json', 'style.css'].sort();

// The same checker the interface test holds the gate request to: a key the
// declaration does not name, a required key missing, a type or value outside it.
function departures(value, declaration, where = 'file') {
  const found = [];
  if (!typeAllowed(value, declaration.type)) return [`${where}: ${JSON.stringify(value)} is not ${declaration.type}`];
  if (declaration.values && !declaration.values.includes(value)) found.push(`${where}: ${JSON.stringify(value)} is not one of ${declaration.values.join(', ')}`);
  if (declaration.keys && isMap(value)) {
    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(declaration.keys, key)) found.push(`${where}.${key}: not declared`);
      else found.push(...departures(value[key], declaration.keys[key], `${where}.${key}`));
    }
    for (const [key, spec] of Object.entries(declaration.keys)) {
      if (spec.required && !Object.hasOwn(value, key)) found.push(`${where}.${key}: required and missing`);
    }
  }
  if (declaration.items && Array.isArray(value)) {
    value.forEach((item, index) => found.push(...departures(item, declaration.items, `${where}[${index}]`)));
  }
  return found;
}

const isMap = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function typeAllowed(value, type) {
  return type.split('|').some(each => ({
    string: typeof value === 'string',
    boolean: typeof value === 'boolean',
    integer: Number.isInteger(value),
    object: isMap(value),
    array: Array.isArray(value),
    null: value === null,
  })[each]);
}

test('begin reports the shell browser tool the look pass can use, from PATH alone', t => {
  const windows = process.platform === 'win32';
  // PATH replaced whole, under every spelling the parent carries, so nothing else on it answers.
  const pathEnv = dir => Object.fromEntries([...Object.keys(process.env).filter(key => key.toUpperCase() === 'PATH'), 'PATH'].map(key => [key, dir]));
  const begin = (where, dir) => {
    const result = run(TURN, ['begin', `--task-path=${where.task}`], undefined, pathEnv(dir), where.root);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    return JSON.parse(result.stdout);
  };

  const withTool = project(t);
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-fake-browser-'));
  t.after(() => fs.rmSync(bin, { recursive: true, force: true }));
  const fake = path.join(bin, windows ? 'playwright-cli.cmd' : 'playwright-cli');
  fs.writeFileSync(fake, windows ? '@exit /b 0\r\n' : '#!/bin/sh\nexit 0\n');
  fs.chmodSync(fake, 0o755);
  assert.equal(begin(withTool, bin).shell_browser, 'playwright-cli');

  // An empty PATH: no playwright-cli, and no npx to run the second probe with.
  const without = project(t);
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-no-browser-'));
  t.after(() => fs.rmSync(empty, { recursive: true, force: true }));
  assert.equal(begin(without, empty).shell_browser, null);

  // A file of that name that is not executable is not a tool.
  if (!windows) {
    fs.chmodSync(fake, 0o644);
    assert.equal(begin(project(t), bin).shell_browser, null);
  }
});

test('begin takes --record anywhere and asks for it only on a mockup-studio record folder', t => {
  // Another workflow's task folder, a run's state in it or not: an inline turn, never refused.
  const where = project(t);
  fs.writeFileSync(path.join(where.task, 'orchestrator-state.yml'), 'version: 4\n');
  const inline = turn(where, 'begin');
  assert.equal(inline.code, 0, inline.stdout + inline.stderr);
  assert.equal(turn(where, 'begin', [`--record=${path.join(where.task, 'turn-result.json')}`]).json.version, 'v002', 'the flag changes nothing there');
  assert.equal(turn(where, 'begin', ['--record=turn-result.json']).code, 2, 'a relative --record is a usage error');

  // A folder under tasks/mockup-studio/ that holds no run's state is no record folder.
  const loose = path.join(where.root, '.maister', 'tasks', 'mockup-studio', '2026-01-02-loose');
  fs.mkdirSync(loose, { recursive: true });
  assert.equal(turn({ ...where, task: loose }, 'begin').code, 0);

  // With a run's state it is one: refused with no record, by a relative task path too.
  fs.writeFileSync(path.join(loose, 'orchestrator-state.yml'), 'version: 4\n');
  const refused = turn({ ...where, task: '.maister/tasks/mockup-studio/2026-01-02-loose' }, 'begin');
  assert.equal(refused.code, 1, refused.stdout + refused.stderr);
  assert.equal(refused.json.code, 'turn-unrecorded');
  assert.match(refused.json.message, /^\.maister\/tasks\/mockup-studio\/2026-01-02-loose is a mockup-studio record folder, and this call names no run that records the turn \(--record\)/);
  assert.match(refused.json.message, /Nothing was written\. A turn typed for this folder is a run of its own: start it through the workflow engine, as \/maister:mockup-studio --turn "<note>" --task=\.maister\/tasks\/mockup-studio\/2026-01-02-loose does/);
  assert.deepEqual(fs.readdirSync(path.join(loose, SUBDIR, 'versions')), ['v001'], 'only the version begun before it was a record folder');
  assert.equal(turn({ ...where, task: loose }, 'begin', [`--record=${path.join(loose, 'turn-result.json')}`]).json.version, 'v002', 'its own run\'s record');
});

test('begin allocates one version above the highest, defaults against to latest and refuses what it cannot allocate', async t => {
  const where = project(t);

  await t.test('a first turn is v001 with no against', () => {
    const started = turn(where, 'begin');
    assert.equal(started.code, 0, started.stderr);
    assert.deepEqual(
      { ok: started.json.ok, version: started.json.version, against: started.json.against, first: started.json.first, screens: started.json.screens },
      { ok: true, version: 'v001', against: null, first: true, screens: [] });
    assert.equal(started.json.version_dir, path.join(where.versions, 'v001'));
    assert.ok(fs.statSync(started.json.version_dir).isDirectory());
    writeMockupInput(started.json.version_dir, { screens: [{ slug: 'home', title: 'Home', html: '<p>home</p>' }] });
    const finished = turn(where, 'finish', ['--version=v001']);
    assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  });

  await t.test('the next turn is v002 against the latest, with its screens', () => {
    const started = turn(where, 'begin');
    assert.equal(started.code, 0, started.stderr);
    assert.equal(started.json.version, 'v002');
    assert.equal(started.json.against, 'v001');
    assert.equal(started.json.first, false);
    assert.deepEqual(started.json.screens, [{ slug: 'home', title: 'Home' }]);
  });

  await t.test('an abandoned begin leaves a gap that is never reused', () => {
    const started = turn(where, 'begin');
    assert.equal(started.json.version, 'v003');
  });

  await t.test('an against not in the index is refused against-unknown', () => {
    const before = tree(where.versions);
    const refused = turn(where, 'begin', ['--against=v009']);
    assert.equal(refused.code, 1);
    assert.deepEqual([refused.json.ok, refused.json.code], [false, 'against-unknown']);
    assert.deepEqual(tree(where.versions), before);
  });

  await t.test('a file already holding the allocated name is refused version-exists', () => {
    fs.writeFileSync(path.join(where.versions, 'v004'), 'in the way');
    const refused = turn(where, 'begin');
    assert.equal(refused.code, 1);
    assert.equal(refused.json.code, 'version-exists');
  });

  await t.test('an unreadable index is refused index-malformed', () => {
    const other = project(t);
    fs.mkdirSync(other.versions, { recursive: true });
    fs.writeFileSync(path.join(other.versions, 'index.json'), '{not json');
    const refused = turn(other, 'begin');
    assert.equal(refused.code, 1);
    assert.equal(refused.json.code, 'index-malformed');
  });
});

test('finish carries screens over, drops by slug, keeps slugs stable and computes changed', async t => {
  const where = project(t);
  const first = wholeTurn(where, {
    screens: [
      { slug: 'home', title: 'Home', html: '<p>home</p>' },
      { slug: 'settings-profile', title: 'Settings & Profile', html: '<p>settings</p>' },
      { slug: 'cafe', title: 'Café', html: '<p>café</p>' },
    ],
  });
  assert.deepEqual(first.screens, ['home', 'settings-profile', 'cafe']);
  assert.deepEqual(first.changed, ['home', 'settings-profile', 'cafe']);

  const second = wholeTurn(where, {
    screens: [
      { slug: 'settings-profile', title: 'Settings & Profile', html: '<p>settings, redrawn</p>' },
      { slug: 'cafe-2', title: 'Cafe', html: '<p>another</p>' },
    ],
    drop: ['home'],
  });

  await t.test('a sent screen replaces or adds by slug, a carried one is unchanged, and a dropped slug is gone', () => {
    assert.equal(second.against, 'v001');
    assert.deepEqual(second.screens, ['settings-profile', 'cafe', 'cafe-2']);
    assert.deepEqual(second.changed, ['settings-profile', 'cafe-2']);
    assert.equal(second.values.screens, 'settings-profile,cafe,cafe-2');
    assert.equal(second.values.changed, 'settings-profile,cafe-2');
    const manifest = readJson(path.join(where.versions, 'v002', 'manifest.json'));
    assert.equal(manifest.parent, 'v001');
    assert.deepEqual(manifest.screens.map(each => [each.slug, each.changed]),
      [['settings-profile', true], ['cafe', false], ['cafe-2', true]]);
  });

  await t.test('a carried screen keeps its page content', () => {
    const page = fs.readFileSync(path.join(where.versions, 'v002', 'cafe.html'), 'utf8');
    assert.match(page, /<p>café<\/p>/);
  });

  await t.test('a screen sent again unchanged is not changed', () => {
    const third = wholeTurn(where, { screens: [{ slug: 'cafe', title: 'Café', html: '<p>café</p>' }] });
    assert.deepEqual(third.changed, []);
    assert.equal(third.values.changed, '');
    assert.equal(third.values.notes_count, '0');
  });

  await t.test('a turn forked from an older version builds on the against begin gave it', () => {
    const fork = wholeTurn(where, { against: 'v001', screens: [] }, { begin: ['--against=v001'] });
    assert.equal(fork.against, 'v001');
    assert.deepEqual(fork.screens, ['home', 'settings-profile', 'cafe']);
    assert.equal(readJson(path.join(where.versions, fork.version, 'manifest.json')).parent, 'v001');
  });
});

// An ascii turn's screens may name no slug: a title takes against's slug, else a fresh one.
test('an ascii screen with no slug takes against\'s slug by title, and a fresh clash takes -2', t => {
  const where = project(t);
  const ascii = (body, begin = []) => {
    const started = turn(where, 'begin', begin);
    fs.writeFileSync(path.join(started.json.version_dir, 'ascii-mockups.md'), '# Mockups\n');
    writeMockupInput(started.json.version_dir, { format: 'ascii', ...body });
    const finished = turn(where, 'finish', [`--version=${started.json.version}`]);
    assert.equal(finished.code, 0, finished.stdout + finished.stderr);
    return finished.json;
  };
  const first = ascii({ screens: [{ slug: 'home', title: 'Home' }, { title: 'Settings & Profile' }, { title: 'Café' }] });
  assert.deepEqual(first.screens, ['home', 'settings-profile', 'cafe']);
  const second = ascii({ screens: [{ title: 'Settings & Profile' }, { title: 'Cafe' }], drop: ['home'] });
  assert.deepEqual(second.screens, ['settings-profile', 'cafe', 'cafe-2']);
  assert.deepEqual(second.changed, ['settings-profile', 'cafe-2']);
});

test('finish writes index.json, the manifest, the flat .mockups.json and turn-result.json in their declared shapes', t => {
  const where = project(t);
  wholeTurn(where, { screens: [{ slug: 'home', title: 'Home', html: '<p>home</p>', css: 'p{}', annotations: [{ selector: 'p', note: 'hi' }] }] });
  const index = path.join(where.versions, 'index.json');
  fs.writeFileSync(index, JSON.stringify({ ...readJson(index), bookmarked: 'v001' }));
  const record = path.join(where.root, '.maister', 'tasks', 'mockup-studio', 'run', 'turn-result.json');
  const result = wholeTurn(where, {
    note: 'add settings',
    screens: [{ slug: 'settings', title: 'Settings', html: '<p>settings</p>' }],
    notes: ['one', 'two'],
    degraded: ['incomplete'],
    grounding: { digest: 'abc', stale: true },
  }, { finish: [`--record=${record}`] });

  const indexJson = readJson(index);
  assert.deepEqual(departures(indexJson, { type: 'object', keys: VERSIONS_INDEX_KEYS }), []);
  assert.equal(indexJson.latest, 'v002');
  assert.equal(indexJson.bookmarked, 'v001', 'a hand-set bookmark is kept as found');
  assert.deepEqual(indexJson.versions.map(each => [each.version, each.parent, each.changed]),
    [['v001', null, ['home']], ['v002', 'v001', ['settings']]]);

  const manifest = readJson(path.join(where.versions, 'v002', 'manifest.json'));
  assert.deepEqual(departures(manifest, { type: 'object', keys: MANIFEST_KEYS }), []);
  assert.deepEqual([manifest.grounding_digest, manifest.grounding_stale, manifest.degraded, manifest.note], ['abc', true, ['incomplete'], 'add settings']);
  const firstManifest = readJson(path.join(where.versions, 'v001', 'manifest.json'));
  assert.deepEqual(departures(firstManifest, { type: 'object', keys: MANIFEST_KEYS }), []);
  assert.equal(Object.hasOwn(firstManifest, 'degraded'), false, 'no degraded key when there are none');

  const mockups = readJson(path.join(where.out, '.mockups.json'));
  assert.deepEqual(departures(mockups, { type: 'object', keys: MOCKUPS_JSON_KEYS }), []);
  assert.equal(mockups.latestId, 'settings', 'latestId is the first changed slug');
  assert.deepEqual(mockups.mockups.map(each => each.id), ['home', 'settings']);
  assert.equal(fs.existsSync(path.join(where.versions, 'v002', '.mockups.json')), false, 'the version keeps no copy of its own');

  const written = readJson(record);
  assert.deepEqual(departures(written, { type: 'object', keys: TURN_RESULT_KEYS }), []);
  const { ok, values, pictures, warnings, ...rest } = result;
  assert.equal(ok, true);
  assert.deepEqual(written, rest);
  assert.deepEqual(pictures, { due: 2 }, 'the pictures the version declares, printed beside the result and kept out of the record');
  assert.deepEqual(warnings, [{ code: 'stylesheet-drift', screens: ['home'], selectors: [{ screen: 'home', selectors: ['p'] }] }],
    'printed beside the result and kept out of the record: the carried screen used a rule the new stylesheet no longer holds');
  assert.equal(written.gallery, `${SUBDIR}/versions/v002/index.html`);
  assert.equal(written.output_subdir, SUBDIR);
  assert.equal(written.task_path, path.relative(where.root, where.task).split(path.sep).join('/'));
  assert.deepEqual(values, {
    version: 'v002', against: 'v001', screens: 'home,settings', changed: 'settings',
    degraded: true, notes_count: '2', format: 'html', fidelity: 'sketch',
  });
});

test('pages and the gallery escape titles and keep replacement patterns in content', t => {
  const where = project(t);
  wholeTurn(where, { screens: [{ slug: 'home', title: 'Home', html: '<p>home</p>' }] });
  wholeTurn(where, {
    note: 'a <b>note</b>',
    screens: [{
      slug: 'odd',
      title: '<script>alert(1)</script>',
      html: '<p>costs $& and $1 and $\'</p>',
      css: 'p::after{content:"$&"}',
      annotations: [{ selector: 'p', note: '</script><script>alert(2)</script>' }],
    }],
  });
  const gallery = fs.readFileSync(path.join(where.versions, 'v002', 'index.html'), 'utf8');
  assert.doesNotMatch(gallery, /<script>alert/);
  assert.match(gallery, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(gallery, /a &lt;b&gt;note&lt;\/b&gt;/);
  assert.doesNotMatch(gallery, /\.\.\/v001\//, 'no other version is linked');
  assert.match(gallery, /<li><a href="odd\.html">&lt;script&gt;alert\(1\)&lt;\/script&gt;<\/a> — Changed<\/li>/, 'the screen is a plain link in the list, its title escaped');
  assert.doesNotMatch(gallery.replace(ICON_LINK, ''), /<link\b|<script\b[^>]*\bsrc=/, 'the gallery loads nothing from outside');

  const page = fs.readFileSync(path.join(where.versions, 'v002', 'odd.html'), 'utf8');
  assert.doesNotMatch(page, /<script>alert/);
  assert.match(page, /<main id="mockup-container"><style>p::after\{content:"\$&"\}<\/style>\s*<div id="mockup-content"><p>costs \$& and \$1 and \$'<\/p><\/div>/);
  assert.doesNotMatch(page, /alert\(2\)|<script\b/, 'a page draws no annotation and holds no script');
  assert.match(page, /<title>&lt;script&gt;alert\(1\)&lt;\/script&gt;<\/title>/, 'the title is escaped');
  assert.doesNotMatch(page.replace(ICON_LINK, ''), /href="/, 'a page carries no navigation and no gallery link');
  assert.doesNotMatch(page, /\{\{[A-Z]+\}\}/, 'no placeholder is left');

  const mockups = readJson(path.join(where.out, '.mockups.json'));
  assert.equal(mockups.mockups.find(each => each.id === 'odd').html, '<p>costs $& and $1 and $\'</p>');
  assert.deepEqual(mockups.mockups.find(each => each.id === 'odd').annotations, [{ selector: 'p', note: '</script><script>alert(2)</script>' }], 'annotations are kept as sent');
});

// A screen carries the app's own frame. The page styles only its own container,
// so the app's header and page width are never restyled into a second card.
test('a page styles only its own container, never the screen\'s header or main, and holds no header or navigation rule', t => {
  const where = project(t);
  const html = '<header class="app-header"><h1>Todos</h1></header><main class="page"><section class="view">list</section></main>';
  wholeTurn(where, { screens: [{ slug: 'list', title: 'List', html, css: '.app-header{background:#2e7d32}.page{max-width:640px}' }, { slug: 'other', title: 'Other', html: '<p>o</p>' }] });
  const page = fs.readFileSync(path.join(where.versions, 'v001', 'list.html'), 'utf8');
  const viewer = page.slice(0, page.indexOf('</style>'));
  const selectors = [...viewer.matchAll(/^\s*([^{}@/*\n][^{}\n]*?)\s*\{/gm)].map(match => match[1].trim());
  assert.ok(selectors.includes('#mockup-container'), selectors.join(' | '));
  assert.ok(!selectors.some(each => /(^|[\s>+~,])(header|nav)\b|screen-nav|nav-screen/.test(each.replace(/:has\([^)]*\)/g, ''))), `a header or navigation rule is left: ${selectors.join(' | ')}`);
  // An element selector for header or main would reach the screen's own elements; a `:has()` only asks whether the screen holds one.
  const elementSelector = /(^|[\s>+~,])(header|main)\b(?![-\w])/;
  for (const selector of selectors.filter(each => elementSelector.test(each.replace(/:has\([^)]*\)/g, '')))) {
    assert.fail(`"${selector}" reaches the screen's own elements`);
  }
  assert.ok(page.includes(`<div id="mockup-content">${html}</div>`), 'the screen\'s frame is kept whole');

  // The container draws nothing around the screen, so its full-width header and its page background are the app's.
  const container = viewer.match(/^\s*#mockup-container\s*\{([^}]*)\}/m)[1];
  const declared = Object.fromEntries(container.split(';').map(each => each.split(':').map(part => part.trim())).filter(([key]) => key));
  assert.deepEqual(
    { 'max-width': declared['max-width'], width: declared.width, margin: declared.margin, padding: declared.padding, background: declared.background, border: declared.border },
    { 'max-width': 'none', width: 'auto', margin: '0', padding: '0', background: 'none', border: '0' },
  );
  assert.match(page, /<main id="mockup-container">/, 'the verifier\'s anchor stays');
  // Only a fragment with no frame of its own keeps off the page's edge.
  assert.match(viewer, /#mockup-content:not\(:has\(header, main\)\)\s*\{\s*padding:/);
  assert.doesNotMatch(page, /<nav\b|annotation-|data-screen/, 'no chrome is left');
});

// A reader that frames a page at its container gets the screen alone: the page holds nothing else, and no script.
test('a page holds the screen alone: both anchors, nothing around the container but the still element, no script', t => {
  const where = project(t);
  wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html: '<header class="app">a</header>' }, { slug: 'b', title: 'B', html: '<p>b</p>' }] });
  for (const slug of ['a', 'b']) {
    const page = fs.readFileSync(path.join(where.versions, 'v001', `${slug}.html`), 'utf8');
    assert.doesNotMatch(page, /<script\b/i);
    const body = page.slice(page.indexOf('<body>') + '<body>'.length, page.indexOf('</body>'));
    const top = [...body.replace(/<main id="mockup-container">[\s\S]*<\/main>/, '<main id="mockup-container"></main>').matchAll(/<(\w+)([^>]*?)\/?>/g)].map(match => `${match[1]}${match[2]}`.trim());
    assert.deepEqual(top, ['div id="still"', 'main id="mockup-container"'], 'the still element, then the container');
    assert.match(page, /<div id="mockup-content">/);
  }
  const page = fs.readFileSync(path.join(where.versions, 'v001', 'a.html'), 'utf8');
  assert.ok(page.includes('<div id="mockup-content"><header class="app">a</header></div>'));
});

// A version's gallery hands over to the shell; with scripts off it is a plain list of links, nothing framed.
test('a published gallery hands over to the shell at its version, and with scripts off lists each screen as a plain link', t => {
  const where = project(t);
  wholeTurn(where, { screens: [
    { slug: 'list', title: 'List', html: '<header class="app">Todos & "more"</header><main>list</main>', css: '.app{color:red}', annotations: [{ selector: '.app', note: 'the app bar' }] },
    { slug: 'empty', title: 'Empty', html: '<p>nothing</p>' },
  ] });
  const gallery = fs.readFileSync(path.join(where.versions, 'v001', 'index.html'), 'utf8');
  const scripts = [...gallery.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1, 'one inline script, the hand-over');
  assert.equal(scripts[0][1], '', 'it loads nothing');
  assert.equal(scripts[0][2], 'location.replace("../../index.html#v001");');
  assert.doesNotMatch(gallery, /<iframe\b|srcdoc|Todos|app bar/, 'no frame and no screen markup in the gallery');
  assert.match(gallery, /<a href="\.\.\/\.\.\/index\.html#v001">Open all versions<\/a>/);
  assert.deepEqual([...gallery.matchAll(/<li>([\s\S]*?)<\/li>/g)].map(match => match[1]), [
    '<a href="list.html">List</a> — Changed',
    '<a href="empty.html">Empty</a> — Changed',
  ]);
});

test('the flat view is refreshed from the published version, dropping its removed pages and keeping imported ones', t => {
  const where = project(t);
  fs.mkdirSync(where.out, { recursive: true });
  fs.writeFileSync(path.join(where.out, 'imported.html'), '<p>from intake</p>');
  wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html: '<p>a</p>' }, { slug: 'b', title: 'B', html: '<p>b</p>' }] });
  assert.ok(fs.existsSync(path.join(where.out, 'a.html')));
  assert.ok(fs.existsSync(path.join(where.out, 'b.html')));

  wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html: '<p>a, again</p>' }], drop: ['b'] });
  assert.equal(fs.existsSync(path.join(where.out, 'b.html')), false, 'a dropped slug\'s flat page is removed');
  assert.match(fs.readFileSync(path.join(where.out, 'a.html'), 'utf8'), /a, again/);
  assert.equal(fs.readFileSync(path.join(where.out, 'imported.html'), 'utf8'), '<p>from intake</p>');
  assert.equal(fs.readFileSync(path.join(where.out, 'a.html'), 'utf8'), fs.readFileSync(path.join(where.versions, 'v002', 'a.html'), 'utf8'));
  assert.ok(fs.existsSync(path.join(where.versions, 'v001', 'b.html')), 'the old version is untouched');
});

test('INDEX rows are rewritten in place for owned slugs, and the ASCII format points at anchors', async t => {
  const subdir = 'analysis/design-context/mockups';
  const indexRel = 'analysis/design-context/INDEX.md';

  await t.test('owned rows are replaced in place; intake rows and surrounding text are kept', () => {
    const where = project(t);
    const indexFile = path.join(where.task, indexRel);
    fs.mkdirSync(path.dirname(indexFile), { recursive: true });
    fs.writeFileSync(indexFile, [
      '# Design context', '', 'Text before.', '',
      '| ID | Type | Source | Description |',
      '|----|------|--------|-------------|',
      `| screen:legacy | screen | ${subdir}/legacy.html | imported at intake |`,
      '', 'Text after.', '',
    ].join('\n'));
    const args = { begin: [`--subdir=${subdir}`], finish: [`--subdir=${subdir}`, `--index=${indexRel}`] };
    wholeTurn(where, {
      screens: [
        { slug: 'a', title: 'A', html: '<p>a</p>', description: 'first | screen', behaviour: ['click saves', 'esc closes'], components: [{ id: 'save-button', description: 'the save button' }] },
        { slug: 'b', title: 'B', html: '<p>b</p>' },
      ],
    }, args);
    let text = fs.readFileSync(indexFile, 'utf8');
    assert.match(text, /^Text before\.$/m);
    assert.match(text, /^Text after\.$/m);
    assert.match(text, new RegExp(`^\\| screen:legacy \\| screen \\| ${subdir}/legacy\\.html \\| imported at intake \\|$`, 'm'));
    assert.match(text, new RegExp(`^\\| screen:a \\| screen \\| ${subdir}/a\\.html \\| first \\\\\\| screen; behaviour: click saves; esc closes \\|$`, 'm'));
    assert.match(text, new RegExp(`^\\| component:save-button \\| component \\| ${subdir}/a\\.html \\| the save button \\|$`, 'm'));
    assert.match(text, new RegExp(`^\\| screen:b \\| screen \\| ${subdir}/b\\.html \\| B \\|$`, 'm'));
    assert.doesNotMatch(text, /versions\//, 'no Source points into versions/');

    wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html: '<p>a2</p>', description: 'redrawn' }], drop: ['b'] }, args);
    text = fs.readFileSync(indexFile, 'utf8');
    const lines = text.split('\n');
    const header = lines.indexOf('| ID | Type | Source | Description |');
    assert.deepEqual(lines.slice(header + 2, header + 4), [
      `| screen:legacy | screen | ${subdir}/legacy.html | imported at intake |`,
      `| screen:a | screen | ${subdir}/a.html | redrawn |`,
    ]);
    assert.doesNotMatch(text, /screen:b /);
    assert.doesNotMatch(text, /component:save-button/);
    assert.equal(lines.filter(line => line.startsWith('| ID |')).length, 1);
    assert.match(text, /^Text after\.$/m);
  });

  await t.test('a file with no table gains one, and a missing file is created', () => {
    const where = project(t);
    const indexFile = path.join(where.task, indexRel);
    fs.mkdirSync(path.dirname(indexFile), { recursive: true });
    fs.writeFileSync(indexFile, '# Design context\n\nNo table yet.\n');
    const args = { begin: [`--subdir=${subdir}`], finish: [`--subdir=${subdir}`, `--index=${indexRel}`] };
    wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html: '<p>a</p>' }] }, args);
    const text = fs.readFileSync(indexFile, 'utf8');
    assert.match(text, /^No table yet\.$/m);
    assert.match(text, /\| ID \| Type \| Source \| Description \|\n\|[-| ]+\|\n\| screen:a \| screen \| analysis\/design-context\/mockups\/a\.html \| A \|/);

    const fresh = project(t);
    wholeTurn(fresh, { screens: [{ slug: 'a', title: 'A', html: '<p>a</p>' }] }, args);
    assert.match(fs.readFileSync(path.join(fresh.task, indexRel), 'utf8'), /\| screen:a \| screen \|/);
  });

  await t.test('the ASCII format writes no pages and points rows at the document\'s anchors', () => {
    const where = project(t);
    const args = { begin: [`--subdir=${subdir}`], finish: [`--subdir=${subdir}`, `--index=${indexRel}`] };
    const started = turn(where, 'begin', args.begin);
    fs.writeFileSync(path.join(started.json.version_dir, 'ascii-mockups.md'), '# Mockups\n\n## Home {#home}\n\n```\n[ ]\n```\n');
    writeMockupInput(started.json.version_dir, { format: 'ascii', screens: [{ slug: 'home', title: 'Home', description: 'the home screen' }] });
    const finished = turn(where, 'finish', [`--version=${started.json.version}`, ...args.finish]);
    assert.equal(finished.code, 0, finished.stdout + finished.stderr);
    assert.equal(finished.json.gallery, null);
    assert.equal(finished.json.format, 'ascii');
    assert.deepEqual(finished.json.changed, ['home']);
    const out = path.join(where.task, subdir);
    assert.deepEqual(tree(path.join(out, 'versions', 'v001')), ['ascii-mockups.md', 'manifest.json']);
    assert.equal(fs.readFileSync(path.join(out, 'ascii-mockups.md'), 'utf8'), fs.readFileSync(path.join(out, 'versions', 'v001', 'ascii-mockups.md'), 'utf8'));
    assert.match(fs.readFileSync(path.join(where.task, indexRel), 'utf8'),
      new RegExp(`^\\| screen:home \\| screen \\| ${subdir}/ascii-mockups\\.md#home \\| the home screen \\|$`, 'm'));
  });
});

test('finish prints the pictures a published html version still owes, a phone screen\'s among them, and none for another format', t => {
  const where = project(t);
  const html = wholeTurn(where, { screens: [{ slug: 'home', title: 'Home', html: '<p>home</p>', phone: 'home-phone' }, { slug: 'home-phone', title: 'Home', html: '<p>home</p>' }, { slug: 'settings', title: 'Settings', html: '<p>settings</p>' }] });
  assert.deepEqual(html.pictures, { due: 3 });
  assert.equal(Object.hasOwn(html.values, 'pictures'), false, 'never among the values a step records');
  const carried = wholeTurn(where, { screens: [{ slug: 'settings', title: 'Settings', html: '<p>settings, redrawn</p>' }] });
  assert.deepEqual(carried.pictures, { due: 3 }, 'every picture the version declares, the unchanged screens\' too: the plan copies those');

  const ascii = project(t);
  const started = turn(ascii, 'begin');
  fs.writeFileSync(path.join(started.json.version_dir, 'ascii-mockups.md'), '# Mockups\n');
  writeMockupInput(started.json.version_dir, { format: 'ascii', screens: [{ slug: 'home', title: 'Home' }] });
  const finished = turn(ascii, 'finish', [`--version=${started.json.version}`]);
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  assert.equal(Object.hasOwn(finished.json, 'pictures'), false, 'an ascii version declares no picture');
});

test('--preview writes only inside the version, --record writes the result, and no temp file is left, under a path with a space', t => {
  const where = project(t, 'maister mockup turn ');
  wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html: '<p>a</p>' }] });
  const started = turn(where, 'begin');
  writeMockupInput(started.json.version_dir, { screens: [{ slug: 'b', title: 'B', html: '<p>b</p>' }] });

  const outside = () => tree(where.root).filter(rel => !rel.includes('/versions/v002/'));
  const before = outside();
  const beforeIndex = fs.readFileSync(path.join(where.versions, 'index.json'), 'utf8');
  const preview = turn(where, 'finish', ['--version=v002', '--preview']);
  assert.equal(preview.code, 0, preview.stdout + preview.stderr);
  assert.deepEqual(outside(), before, 'nothing outside the version folder was written');
  assert.equal(fs.readFileSync(path.join(where.versions, 'index.json'), 'utf8'), beforeIndex);
  assert.ok(fs.existsSync(path.join(started.json.version_dir, '.turn.json')), 'the input file is kept');
  assert.ok(fs.existsSync(path.join(started.json.version_dir, 'b.html')));
  assert.ok(fs.existsSync(path.join(started.json.version_dir, 'index.html')));
  assert.ok(fs.existsSync(path.join(started.json.version_dir, 'manifest.json')));

  const record = path.join(where.root, 'run folder', 'turn-result.json');
  const finished = turn(where, 'finish', ['--version=v002', `--record=${record}`]);
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  assert.equal(Object.hasOwn(preview.json, 'pictures'), false, 'a preview publishes nothing, so no picture is due');
  const { ok, values, pictures, ...rest } = finished.json;
  assert.deepEqual(readJson(record), rest);
  assert.deepEqual(pictures, { due: 2 });
  assert.equal(fs.existsSync(path.join(started.json.version_dir, '.turn.json')), false, 'the input file is consumed');
  const leftovers = tree(where.root).filter(rel => /\.tmp$|(^|\/)\.lock$/.test(rel));
  assert.deepEqual(leftovers, []);
});

test('finish refuses a bad slug, a missing input file, a published version and an empty screen set', async t => {
  const where = project(t);
  wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html: '<p>a</p>' }] });

  await t.test('slug-invalid keeps the input file and writes nothing', () => {
    const started = turn(where, 'begin');
    writeMockupInput(started.json.version_dir, { screens: [{ slug: 'Not A Slug', title: 'X', html: '' }] });
    const refused = turn(where, 'finish', [`--version=${started.json.version}`]);
    assert.equal(refused.code, 1);
    assert.deepEqual([refused.json.ok, refused.json.code], [false, 'slug-invalid']);
    assert.match(refused.json.message, /^group "main" names the screen slug "Not A Slug", which is not a slug/);
    assert.deepEqual(tree(started.json.version_dir), drawn('Not A Slug'));
  });

  await t.test('turn-file-missing', () => {
    const started = turn(where, 'begin');
    const refused = turn(where, 'finish', [`--version=${started.json.version}`]);
    assert.equal(refused.code, 1);
    assert.equal(refused.json.code, 'turn-file-missing');
  });

  await t.test('version-published', () => {
    const refused = turn(where, 'finish', ['--version=v001']);
    assert.equal(refused.code, 1);
    assert.equal(refused.json.code, 'version-published');
  });

  await t.test('screens-empty is the resolved set, not an empty list in the input file', () => {
    const emptied = turn(where, 'begin', ['--against=v001']);
    writeMockupInput(emptied.json.version_dir, { screens: [], drop: ['a'] });
    const refused = turn(where, 'finish', [`--version=${emptied.json.version}`]);
    assert.equal(refused.code, 1);
    assert.equal(refused.json.code, 'screens-empty');

    const carried = turn(where, 'begin', ['--against=v001']);
    writeMockupInput(carried.json.version_dir, { screens: [] });
    const finished = turn(where, 'finish', [`--version=${carried.json.version}`]);
    assert.equal(finished.code, 0, finished.stdout + finished.stderr);
    assert.deepEqual(finished.json.screens, ['a']);
    assert.deepEqual(finished.json.changed, []);
  });

  await t.test('a refusal prints a message saying what to do', () => {
    const refused = turn(where, 'finish', ['--version=v001']);
    assert.ok(refused.json.message.length > 40, refused.json.message);
  });
});

test('finish writes no .mockups.json into a version of any format; the flat one is the resolved screens, from memory', t => {
  const where = project(t);
  const annotations = [{ selector: 'p', note: 'hi' }];
  wholeTurn(where, { screens: [{ slug: 'home', title: 'Home', html: '<p>home</p>', css: 'p{}', annotations }] });
  assert.deepEqual(tree(path.join(where.versions, 'v001')).filter(file => file.startsWith('.')), [], 'no dot-file is left in the version');
  assert.deepEqual(readJson(path.join(where.out, '.mockups.json')), mockupsJson([
    { slug: 'home', title: 'Home', html: '<p>home</p>', css: 'p{}', annotations, changed: true },
  ]), 'the sent screen as sent, its annotations with it');

  wholeTurn(where, { screens: [{ slug: 'settings', title: 'Settings', html: '<p>settings</p>' }] });
  assert.equal(fs.existsSync(path.join(where.versions, 'v002', '.mockups.json')), false);
  assert.deepEqual(readJson(path.join(where.out, '.mockups.json')), mockupsJson([
    { slug: 'home', title: 'Home', html: '<p>home</p>', css: 'p{}', annotations: [], changed: false },
    { slug: 'settings', title: 'Settings', html: '<p>settings</p>', css: '', annotations: [], changed: true },
  ]), 'a carried screen as carry-over gave it: annotations travel only with the screens a turn sends');

  const started = turn(where, 'begin');
  fs.writeFileSync(path.join(started.json.version_dir, 'ascii-mockups.md'), '# Mockups\n\n## Home {#home}\n');
  writeMockupInput(started.json.version_dir, { format: 'ascii', screens: [{ slug: 'home', title: 'Home', annotations }] });
  const finished = turn(where, 'finish', [`--version=${started.json.version}`]);
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  assert.deepEqual(tree(started.json.version_dir), ['ascii-mockups.md', 'manifest.json']);
  assert.deepEqual(readJson(path.join(where.out, '.mockups.json')), mockupsJson([
    { slug: 'home', title: 'Home', annotations, changed: true },
  ]));
});

test('carry-over reads a version\'s pages back when it has no .mockups.json: markup and styles as drawn, no annotations', t => {
  const where = project(t);
  const css = '.card{color:red}\n@media (max-width: 600px){.card{color:blue}}';
  const html = '<header class="bar"><h1>A</h1></header>\n<main class="page"><div class="card">a $& </div></main>';
  wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html, css, annotations: [{ selector: '.card', note: 'gone' }] }, { slug: 'b', title: 'B', html: '<p>b</p>' }] });
  const result = wholeTurn(where, { screens: [{ slug: 'b', title: 'B', html: '<p>b, redrawn</p>' }] });
  assert.deepEqual(result.changed, ['b'], 'the carried screen is unchanged');
  assert.equal(fs.readFileSync(path.join(where.versions, 'v002', 'a.html'), 'utf8'), fs.readFileSync(path.join(where.versions, 'v001', 'a.html'), 'utf8'), 'the carried page is the same text');
  const carried = readJson(path.join(where.out, '.mockups.json')).mockups.find(each => each.id === 'a');
  assert.deepEqual(carried, { id: 'a', title: 'A', html, css, annotations: [] });
});

test('carry-over reads back pages checked out with Windows line endings, and refuses none of them', t => {
  const where = project(t);
  wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html: '<p>a</p>', css: 'p{}' }, { slug: 'b', title: 'B', html: '<p>b</p>' }] });
  for (const slug of ['a', 'b']) {
    const page = path.join(where.versions, 'v001', `${slug}.html`);
    fs.writeFileSync(page, fs.readFileSync(page, 'utf8').replace(/\r?\n/g, '\r\n'));
  }
  const result = wholeTurn(where, { screens: [{ slug: 'b', title: 'B', html: '<p>b, redrawn</p>' }] });
  assert.deepEqual(result.changed, ['b'], 'the carried screen is unchanged');
  const carried = readJson(path.join(where.out, '.mockups.json')).mockups.find(each => each.id === 'a');
  assert.deepEqual(carried, { id: 'a', title: 'A', html: '<p>a</p>', css: 'p{}', annotations: [] });
});

test('carry-over reads an older version\'s .mockups.json when it has one, annotations and all', t => {
  const where = project(t);
  wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html: '<p>a</p>', css: 'p{}' }, { slug: 'b', title: 'B', html: '<p>b</p>' }] });
  // A version written before finish stopped writing the file: its sources sit beside its pages.
  const annotations = [{ selector: 'p', note: 'kept' }];
  fs.writeFileSync(path.join(where.versions, 'v001', '.mockups.json'), JSON.stringify({
    latestId: 'a',
    mockups: [
      { id: 'a', title: 'A', html: '<p>a, from the file</p>', css: 'p{color:red}', annotations },
      { id: 'b', title: 'B', html: '<p>b</p>', css: '', annotations: [] },
    ],
  }));
  wholeTurn(where, { screens: [{ slug: 'c', title: 'C', html: '<p>c</p>' }] });
  const carried = readJson(path.join(where.out, '.mockups.json')).mockups.find(each => each.id === 'a');
  assert.deepEqual(carried, { id: 'a', title: 'A', html: '<p>a, from the file</p>', css: 'p{color:red}', annotations });
  assert.match(fs.readFileSync(path.join(where.versions, 'v002', 'a.html'), 'utf8'), /<style>p\{color:red\}<\/style>\n<div id="mockup-content"><p>a, from the file<\/p><\/div>/);
  assert.equal(fs.existsSync(path.join(where.versions, 'v002', '.mockups.json')), false, 'the new version writes none');
});

test('a carried page that cannot be read back is refused index-malformed, naming it; the input kept and nothing published', async t => {
  const damages = {
    'missing': file => fs.rmSync(file),
    'not in the frame': file => fs.writeFileSync(file, '<!doctype html><title>B</title><p>b, edited by hand</p>'),
  };
  for (const [what, damage] of Object.entries(damages)) {
    await t.test(what, () => {
      const where = project(t);
      wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html: '<p>a</p>' }, { slug: 'b', title: 'B', html: '<p>b</p>' }] });
      const page = path.join(where.versions, 'v001', 'b.html');
      damage(page);
      const indexBefore = fs.readFileSync(path.join(where.versions, 'index.json'), 'utf8');
      const started = turn(where, 'begin');
      writeMockupInput(started.json.version_dir, { screens: [{ slug: 'c', title: 'C', html: '<p>c</p>' }] });
      for (const preview of [['--preview'], []]) {
        const refused = turn(where, 'finish', [`--version=${started.json.version}`, ...preview]);
        assert.equal(refused.code, 1, refused.stdout + refused.stderr);
        assert.deepEqual([refused.json.ok, refused.json.code], [false, 'index-malformed']);
        assert.ok(refused.json.message.includes(page), refused.json.message);
        assert.match(refused.json.message, /restore it from version control, or build on another version/);
        assert.deepEqual(tree(started.json.version_dir), drawn('c'));
        assert.equal(fs.readFileSync(path.join(where.versions, 'index.json'), 'utf8'), indexBefore);
      }
    });
  }
});

test('an older version\'s .mockups.json that is not whole is still refused index-malformed; an ascii turn carries nothing from it', async t => {
  /** A published html version holding the file an older finish wrote, then damaged. */
  const older = (where, damage) => {
    wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html: '<p>a</p>' }, { slug: 'b', title: 'B', html: '<p>b</p>' }] });
    const file = path.join(where.versions, 'v001', '.mockups.json');
    fs.copyFileSync(path.join(where.out, '.mockups.json'), file);
    damage(file);
  };
  const damages = {
    'not JSON': file => fs.writeFileSync(file, '{not json'),
    'lacking a screen': file => {
      const mockups = readJson(file);
      fs.writeFileSync(file, JSON.stringify({ ...mockups, mockups: mockups.mockups.filter(each => each.id !== 'b') }));
    },
  };
  for (const [what, damage] of Object.entries(damages)) {
    await t.test(`a .mockups.json ${what} is refused index-malformed, the input kept and nothing published`, () => {
      const where = project(t);
      older(where, damage);
      const indexBefore = fs.readFileSync(path.join(where.versions, 'index.json'), 'utf8');
      const started = turn(where, 'begin');
      writeMockupInput(started.json.version_dir, { screens: [{ slug: 'c', title: 'C', html: '<p>c</p>' }] });
      const refused = turn(where, 'finish', [`--version=${started.json.version}`]);
      assert.equal(refused.code, 1, refused.stdout + refused.stderr);
      assert.deepEqual([refused.json.ok, refused.json.code], [false, 'index-malformed']);
      assert.match(refused.json.message, /\.mockups\.json/);
      assert.deepEqual(tree(started.json.version_dir), drawn('c'));
      assert.equal(fs.readFileSync(path.join(where.versions, 'index.json'), 'utf8'), indexBefore);
    });

    await t.test(`a .mockups.json ${what} does not refuse an ascii turn, which carries nothing from it`, () => {
      const where = project(t);
      older(where, damage);
      const started = turn(where, 'begin');
      fs.writeFileSync(path.join(started.json.version_dir, 'ascii-mockups.md'), '# Mockups\n\n## C {#c}\n');
      writeMockupInput(started.json.version_dir, { format: 'ascii', screens: [{ slug: 'c', title: 'C' }] });
      const finished = turn(where, 'finish', [`--version=${started.json.version}`]);
      assert.equal(finished.code, 0, finished.stdout + finished.stderr);
      assert.deepEqual(finished.json.screens, ['c']);
      assert.deepEqual(readJson(path.join(where.versions, 'index.json')).versions.map(each => each.version), ['v001', started.json.version]);
    });
  }

  await t.test('an ascii version, which has no .mockups.json, carries its screens over from its manifest', () => {
    const where = project(t);
    const started = turn(where, 'begin');
    fs.writeFileSync(path.join(started.json.version_dir, 'ascii-mockups.md'), '# Mockups\n\n## Home {#home}\n');
    writeMockupInput(started.json.version_dir, { format: 'ascii', screens: [{ slug: 'home', title: 'Home' }] });
    assert.equal(turn(where, 'finish', [`--version=${started.json.version}`]).code, 0);
    assert.equal(fs.existsSync(path.join(where.versions, 'v001', '.mockups.json')), false);

    const next = turn(where, 'begin');
    fs.writeFileSync(path.join(next.json.version_dir, 'ascii-mockups.md'), '# Mockups\n\n## Home {#home}\n\n## List {#list}\n');
    writeMockupInput(next.json.version_dir, { format: 'ascii', screens: [{ slug: 'list', title: 'List' }] });
    const finished = turn(where, 'finish', [`--version=${next.json.version}`]);
    assert.equal(finished.code, 0, finished.stdout + finished.stderr);
    assert.deepEqual(finished.json.screens, ['home', 'list']);
  });
});

// Gap tests added in the test review: cases the feature's other tests leave
// to hand checks.

test('finish refuses index-locked under a held lock and keeps everything, and reclaims a lock older than a minute', t => {
  const where = project(t);
  wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html: '<p>a</p>' }] });
  const started = turn(where, 'begin');
  writeMockupInput(started.json.version_dir, { screens: [{ slug: 'b', title: 'B', html: '<p>b</p>' }] });
  const lock = path.join(where.versions, '.lock');
  fs.writeFileSync(lock, '');
  const beforeIndex = fs.readFileSync(path.join(where.versions, 'index.json'), 'utf8');

  const refused = turn(where, 'finish', [`--version=${started.json.version}`]);
  assert.equal(refused.code, 1);
  assert.deepEqual([refused.json.ok, refused.json.code], [false, 'index-locked']);
  assert.equal(fs.readFileSync(path.join(where.versions, 'index.json'), 'utf8'), beforeIndex);
  assert.deepEqual(tree(started.json.version_dir), drawn('b'));
  assert.ok(fs.existsSync(lock), 'a lock the turn did not take is left alone');

  const old = new Date(Date.now() - 5 * 60_000);
  fs.utimesSync(lock, old, old);
  const finished = turn(where, 'finish', [`--version=${started.json.version}`]);
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  assert.equal(fs.existsSync(lock), false, 'the reclaimed lock is released');
});

test('a second finish of a published version is refused version-published and changes nothing', t => {
  const where = project(t);
  const done = wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html: '<p>a</p>' }] });
  const before = tree(where.root);
  const index = fs.readFileSync(path.join(where.versions, 'index.json'), 'utf8');
  const again = turn(where, 'finish', [`--version=${done.version}`]);
  assert.equal(again.code, 1);
  assert.equal(again.json.code, 'version-published');
  assert.deepEqual(tree(where.root), before);
  assert.equal(fs.readFileSync(path.join(where.versions, 'index.json'), 'utf8'), index);
});

test('a version in another format holds only the screens sent, and a hand-set bookmarked key survives finish', t => {
  const where = project(t);
  wholeTurn(where, {
    screens: [
      { slug: 'a', title: 'A', html: '<p>a</p>' },
      { slug: 'b', title: 'B', html: '<p>b</p>' },
    ],
  });
  const indexFile = path.join(where.versions, 'index.json');
  fs.writeFileSync(indexFile, JSON.stringify({ ...readJson(indexFile), bookmarked: 'v001' }, null, 2));

  const started = turn(where, 'begin');
  writeMockupInput(started.json.version_dir, { format: 'ascii', screens: [{ slug: 'c', title: 'C' }] });
  fs.writeFileSync(path.join(started.json.version_dir, 'ascii-mockups.md'), '# C\n\n```\n+--+\n```\n');
  const finished = turn(where, 'finish', [`--version=${started.json.version}`]);
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  assert.deepEqual(finished.json.screens, ['c'], 'nothing is carried across formats');
  assert.deepEqual(readJson(path.join(where.versions, 'v002', 'manifest.json')).screens.map(each => each.slug), ['c']);
  const index = readJson(indexFile);
  assert.equal(index.bookmarked, 'v001', 'kept as found');
  assert.equal(index.latest, 'v002');
});

test('a prototype-fidelity finish reads .frames.json, links each screen to its scene and keeps the prototype page', t => {
  const where = project(t);
  const started = turn(where, 'begin');
  const dir = started.json.version_dir;
  fs.copyFileSync(path.join(ROOT, 'tests/fixtures/mockup-studio/prototype.html'), path.join(dir, 'prototype.html'));
  const frames = run(path.join(ROOT, 'plugins/maister/skills/mockup-studio/scripts/frames.mjs'), ['export', `--version-dir=${dir}`]);
  assert.equal(frames.code, 0, frames.stdout + frames.stderr);
  writeMockupInput(dir, { fidelity: 'prototype' });

  const finished = turn(where, 'finish', [`--version=${started.json.version}`]);
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  assert.deepEqual(finished.json.screens, ['order-summary', 'empty-cart']);
  assert.equal(finished.json.fidelity, 'prototype');
  const manifest = readJson(path.join(dir, 'manifest.json'));
  assert.equal(manifest.prototype, 'prototype.html');
  assert.deepEqual(manifest.screens.map(each => each.live), ['prototype.html#order-summary', 'prototype.html#empty-cart']);
  assert.ok(fs.existsSync(path.join(dir, 'prototype.html')));
  assert.equal(fs.existsSync(path.join(dir, '.frames.json')), false, 'the frames file is consumed');
  assert.equal(fs.existsSync(path.join(dir, '.turn.json')), false);
});

test('begin prints the fidelity of the version a turn builds on: none on a first turn, a prototype\'s after a prototype, a sketch\'s after a sketch', t => {
  const where = project(t);
  const first = turn(where, 'begin');
  assert.equal(first.json.against_fidelity, null, 'a first turn builds on nothing');
  const dir = first.json.version_dir;
  fs.copyFileSync(path.join(ROOT, 'tests/fixtures/mockup-studio/prototype.html'), path.join(dir, 'prototype.html'));
  const frames = run(path.join(ROOT, 'plugins/maister/skills/mockup-studio/scripts/frames.mjs'), ['export', `--version-dir=${dir}`]);
  assert.equal(frames.code, 0, frames.stdout + frames.stderr);
  writeMockupInput(dir, { fidelity: 'prototype' });
  assert.equal(turn(where, 'finish', ['--version=v001']).code, 0);

  // a follow-up turn started with no fidelity is told what it builds on
  const second = turn(where, 'begin');
  assert.deepEqual([second.json.against, second.json.against_fidelity], ['v001', 'prototype']);
  writeMockupInput(second.json.version_dir, { fidelity: 'sketch', screens: [{ slug: 'order-summary', title: 'Order summary', html: '<p>static</p>' }] });
  const sketched = turn(where, 'finish', ['--version=v002']);
  assert.equal(sketched.code, 0, sketched.stdout + sketched.stderr);

  const third = turn(where, 'begin');
  assert.deepEqual([third.json.against, third.json.against_fidelity], ['v002', 'sketch']);
  // and it is the fidelity of the version named, not of the latest
  const onFirst = turn(where, 'begin', ['--against=v001']);
  assert.deepEqual([onFirst.json.against, onFirst.json.against_fidelity], ['v001', 'prototype']);
});

test('a prototype in the ascii format and a prototype with no frames file are refused before anything is written', t => {
  const where = project(t);
  const asciiProto = turn(where, 'begin');
  writeMockupInput(asciiProto.json.version_dir, { fidelity: 'prototype', format: 'ascii' });
  const refused = turn(where, 'finish', [`--version=${asciiProto.json.version}`]);
  assert.equal(refused.code, 1);
  assert.equal(refused.json.ok, false);
  assert.deepEqual(tree(asciiProto.json.version_dir), ['.turn.json']);

  const noFrames = turn(where, 'begin');
  writeMockupInput(noFrames.json.version_dir, { fidelity: 'prototype' });
  const missing = turn(where, 'finish', [`--version=${noFrames.json.version}`]);
  assert.equal(missing.code, 1);
  assert.equal(missing.json.code, 'turn-file-missing');
  assert.deepEqual(tree(noFrames.json.version_dir), ['.turn.json']);
  assert.equal(fs.existsSync(path.join(where.versions, 'index.json')), false);
});

test('an unwritable versions folder is folded into folder-unwritable by finish, with the input kept', t => {
  if (process.platform === 'win32' || process.getuid?.() === 0) return t.skip('folder permissions are not enforced here');
  const where = project(t);
  wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html: '<p>a</p>' }] });
  const started = turn(where, 'begin');
  writeMockupInput(started.json.version_dir, { screens: [{ slug: 'b', title: 'B', html: '<p>b</p>' }] });
  fs.chmodSync(where.versions, 0o555);
  // A safety net for a failed assertion below; the scratch teardown may already have removed the folder.
  t.after(() => fs.existsSync(where.versions) && fs.chmodSync(where.versions, 0o755));
  const refused = turn(where, 'finish', [`--version=${started.json.version}`]);
  fs.chmodSync(where.versions, 0o755);
  assert.equal(refused.code, 1, refused.stdout + refused.stderr);
  assert.equal(refused.json.code, 'folder-unwritable');
  assert.ok(fs.existsSync(path.join(started.json.version_dir, '.turn.json')), 'the input file is kept');
  assert.deepEqual(readJson(path.join(where.versions, 'index.json')).versions.map(each => each.version), ['v001']);
});

// A fresh temp beside a target is a live writer's, so the write is refused:
// a portable way to make one write fail partway through a publish.
const holdTemp = target => fs.writeFileSync(path.join(path.dirname(target), `.${path.basename(target)}.tmp`), '');

test('a publish that fails at the index write says nothing was published, and finish recovers', t => {
  const where = project(t);
  wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html: '<p>a</p>' }] });
  const started = turn(where, 'begin');
  writeMockupInput(started.json.version_dir, { screens: [{ slug: 'b', title: 'B', html: '<p>b</p>' }] });
  const index = path.join(where.versions, 'index.json');
  holdTemp(index);
  const refused = turn(where, 'finish', [`--version=${started.json.version}`]);
  assert.equal(refused.code, 1, refused.stdout + refused.stderr);
  assert.equal(refused.json.code, 'folder-unwritable');
  assert.match(refused.json.message, /Already landed: the version's files/);
  assert.match(refused.json.message, /nothing was published and the input file is kept/);
  assert.match(refused.json.message, /run finish again/);
  assert.doesNotMatch(refused.json.message, /is published|do not run finish/);
  assert.ok(fs.existsSync(path.join(started.json.version_dir, '.turn.json')), 'the input file is kept');
  assert.deepEqual(readJson(index).versions.map(each => each.version), ['v001']);

  fs.rmSync(path.join(where.versions, '.index.json.tmp'));
  const again = turn(where, 'finish', [`--version=${started.json.version}`]);
  assert.equal(again.code, 0, again.stdout + again.stderr);
  assert.deepEqual(readJson(index).versions.map(each => each.version), ['v001', started.json.version]);
});

test('a publish that fails at the shell\'s write names the viewer data among what landed', t => {
  const where = project(t);
  wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html: '<p>a</p>' }] });
  const started = turn(where, 'begin');
  writeMockupInput(started.json.version_dir, { screens: [{ slug: 'b', title: 'B', html: '<p>b</p>' }] });
  const shell = path.join(where.out, 'index.html');
  const before = fs.readFileSync(shell, 'utf8');
  holdTemp(shell);
  const refused = turn(where, 'finish', [`--version=${started.json.version}`]);
  assert.equal(refused.code, 1, refused.stdout + refused.stderr);
  assert.equal(refused.json.code, 'folder-unwritable');
  assert.match(refused.json.message, /Already landed: the version's files in [^;]+; the index entry, with v002 as latest; the version stylesheet style\.css; the flat latest view; the viewer data\. v002 is published/);
  assert.doesNotMatch(refused.json.message, /the shell and its data/);
  // What the message says is what is on disk: the data names the new version, the shell is the one from before.
  assert.match(fs.readFileSync(path.join(where.out, 'viewer-data.js'), 'utf8'), /"latest": ?"v002"/);
  assert.equal(fs.readFileSync(shell, 'utf8'), before);

  // A later write that fails lists the two as one, as before.
  fs.rmSync(path.join(where.out, '.index.html.tmp'));
  const next = turn(where, 'begin');
  writeMockupInput(next.json.version_dir, { screens: [{ slug: 'c', title: 'C', html: '<p>c</p>' }] });
  const record = path.join(where.task, 'record.json');
  holdTemp(record);
  const late = turn(where, 'finish', [`--version=${next.json.version}`, `--record=${record}`]);
  assert.equal(late.json.code, 'folder-unwritable', late.stdout + late.stderr);
  assert.match(late.json.message, /the flat latest view; the shell and its data\. v003 is published/);
  assert.doesNotMatch(late.json.message, /the viewer data/);
});

test('a --preview whose write fails is folder-unwritable, with nothing published and the input kept', t => {
  const where = project(t);
  wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html: '<p>a</p>' }] });
  const started = turn(where, 'begin');
  writeMockupInput(started.json.version_dir, { screens: [{ slug: 'b', title: 'B', html: '<p>b</p>' }] });
  holdTemp(path.join(started.json.version_dir, 'manifest.json'));
  const refused = turn(where, 'finish', [`--version=${started.json.version}`, '--preview']);
  assert.equal(refused.code, 1, refused.stdout + refused.stderr);
  assert.equal(refused.json.code, 'folder-unwritable');
  assert.doesNotMatch(refused.json.message, /^[a-z-]+: /, 'the code is not repeated in the message');
  assert.match(refused.json.message, /\. Nothing was published and the input file is kept; make the folder writable and run finish again\.$/);
  assert.ok(fs.existsSync(path.join(started.json.version_dir, '.turn.json')), 'the input file is kept');
});

test('a publish that fails after the index write says the version is published', t => {
  const where = project(t);
  wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html: '<p>a</p>' }] });
  const started = turn(where, 'begin');
  writeMockupInput(started.json.version_dir, { screens: [{ slug: 'b', title: 'B', html: '<p>b</p>' }] });
  holdTemp(path.join(where.out, 'b.html'));
  const refused = turn(where, 'finish', [`--version=${started.json.version}`]);
  assert.equal(refused.code, 1, refused.stdout + refused.stderr);
  assert.equal(refused.json.code, 'folder-unwritable');
  assert.match(refused.json.message, /the index entry, with v002 as latest/);
  assert.match(refused.json.message, /v002 is published, so do not run finish for it again/);
  assert.deepEqual(readJson(path.join(where.versions, 'index.json')).versions.map(each => each.version), ['v001', 'v002']);
});

// ---------------------------------------------------------------------------
// the written scope: format scope, a version that is its scope.md
// ---------------------------------------------------------------------------

/** One written turn: begin, `scope.md` and `.turn.json`, finish. Returns what begin and finish printed. */
function scopeTurn(where, text, body = {}, { begin = [], finish = [], expect = 0 } = {}) {
  const started = turn(where, 'begin', begin);
  assert.equal(started.code, 0, started.stdout + started.stderr);
  if (text !== null) fs.writeFileSync(path.join(started.json.version_dir, 'scope.md'), text);
  writeMockupInput(started.json.version_dir, { format: 'scope', ...body });
  const finished = turn(where, 'finish', [`--version=${started.json.version}`, ...finish]);
  assert.equal(finished.code, expect, finished.stdout + finished.stderr);
  return { started: started.json, finished: finished.json, dir: started.json.version_dir };
}

const FIRST_SCOPE = [
  '# Support inbox',
  '',
  'What the first release holds.',
  '',
  '## In scope',
  '- Reply from the inbox',
  '- Assign a ticket to a teammate',
  '## Out of scope',
  '- Bulk export',
  '',
].join('\n');

const MARKED_SCOPE = [
  '# Support inbox',
  '## In scope',
  '- [changed] Reply from the ticket view',
  '  - was: Reply from the inbox',
  '- Assign a ticket to a teammate',
  '- [added] Snooze a ticket until a date',
  '## Out of scope',
  '- [removed] Bulk export',
  '',
].join('\n');

test('a first written round publishes scope.md as the version, its rendered page and the manifest, and no screens', t => {
  const where = project(t);
  fs.mkdirSync(where.out, { recursive: true });
  fs.writeFileSync(path.join(where.out, '.mockups.json'), '{}');
  const record = path.join(where.root, 'run', 'turn-result.json');
  const { finished, dir } = scopeTurn(where, FIRST_SCOPE, { fidelity: 'prototype', grounding: { digest: 'abc', stale: true }, screens: [{ slug: 'x', title: 'X' }], drop: ['y'], scope: ['Not A Slug'] }, { finish: [`--record=${record}`] });

  const manifest = readJson(path.join(dir, 'manifest.json'));
  assert.deepEqual(departures(manifest, { type: 'object', keys: MANIFEST_KEYS }), []);
  assert.deepEqual(
    [manifest.format, manifest.fidelity, manifest.screens, manifest.grounding_digest, manifest.grounding_stale, manifest.parent],
    ['scope', 'sketch', [], null, false, null]);
  assert.deepEqual(manifest.sections, [
    { slug: 'in-scope', title: 'In scope', items: 2, added: 0, removed: 0, changed: 0 },
    { slug: 'out-of-scope', title: 'Out of scope', items: 1, added: 0, removed: 0, changed: 0 },
  ]);

  const index = readJson(path.join(where.versions, 'index.json'));
  assert.deepEqual(departures(index, { type: 'object', keys: VERSIONS_INDEX_KEYS }), []);
  assert.deepEqual([index.versions[0].format, index.versions[0].changed], ['scope', []]);

  assert.deepEqual(tree(dir), ['index.html', 'manifest.json', 'scope.md'], 'no .mockups.json, no pages, the input file consumed');
  assert.deepEqual(tree(where.out).filter(rel => !rel.startsWith('versions/')), ['index.html', 'scope.md', 'viewer-data.js'], 'the flat view holds scope.md only, beside the shell and its data');
  assert.equal(fs.readFileSync(path.join(where.out, 'scope.md'), 'utf8'), FIRST_SCOPE);

  assert.deepEqual([finished.format, finished.fidelity, finished.screens, finished.changed], ['scope', 'sketch', [], []]);
  assert.equal(finished.gallery, `${SUBDIR}/versions/v001/index.html`);
  assert.deepEqual([finished.values.screens, finished.values.changed, finished.values.format, finished.values.fidelity], ['', '', 'scope', 'sketch']);
  const { ok, values, ...rest } = finished;
  assert.deepEqual(readJson(record), rest);
  assert.deepEqual(departures(rest, { type: 'object', keys: TURN_RESULT_KEYS }), []);

  const page = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  assert.match(page, /Written scope v001/);
  assert.match(page, /Support inbox/);
  assert.match(page, /What the first release holds\./);
  assert.match(page, /<section id="in-scope">/);
  assert.match(page, /href="scope\.md"/);
  assert.doesNotMatch(page, /sections changed/, 'no earlier scope, no change count');
  assert.doesNotMatch(page.replace(ICON_LINK, ''), /<script\b|<link\b|src=/, 'self-contained, no script');
});

test('a written round against a written one gets the earlier scope from begin and accepts honest marks', t => {
  const where = project(t);
  const first = scopeTurn(where, FIRST_SCOPE);
  assert.equal(first.started.against_scope, null);
  const second = scopeTurn(where, MARKED_SCOPE);
  assert.equal(second.started.against, 'v001');
  assert.equal(second.started.against_scope, path.join(where.versions, 'v001', 'scope.md'));
  assert.deepEqual(second.started.screens, []);

  assert.deepEqual(second.finished.changed, ['in-scope', 'out-of-scope']);
  assert.equal(second.finished.values.changed, 'in-scope,out-of-scope');
  const manifest = readJson(path.join(second.dir, 'manifest.json'));
  assert.equal(manifest.parent, 'v001');
  assert.deepEqual(manifest.sections, [
    { slug: 'in-scope', title: 'In scope', items: 3, added: 1, removed: 0, changed: 1 },
    { slug: 'out-of-scope', title: 'Out of scope', items: 0, added: 0, removed: 1, changed: 0 },
  ]);
  assert.deepEqual(readJson(path.join(where.versions, 'index.json')).versions[1].changed, ['in-scope', 'out-of-scope']);

  const page = fs.readFileSync(path.join(second.dir, 'index.html'), 'utf8');
  assert.match(page, /2 of 2 sections changed/);
  assert.match(page, /href="\.\.\/v001\/index\.html">Previous version: v001</);
  assert.match(page, /Added<\/span>/);
  assert.match(page, /Removed<\/span>/);
  assert.match(page, /was: Reply from the inbox/);
});

test('a written round from an html or an ascii version publishes unmarked and links the screens it was written from', async t => {
  for (const [format, link] of [['html', 'index.html'], ['ascii', 'ascii-mockups.md']]) {
    await t.test(format, () => {
      const where = project(t);
      const started = turn(where, 'begin');
      if (format === 'ascii') fs.writeFileSync(path.join(started.json.version_dir, 'ascii-mockups.md'), '# Mockups\n\n## Home {#home}\n');
      writeMockupInput(started.json.version_dir, { format, screens: [{ slug: 'home', title: 'Home', ...(format === 'html' ? { html: '<p>home</p>' } : {}) }] });
      assert.equal(turn(where, 'finish', ['--version=v001']).code, 0);

      const written = scopeTurn(where, FIRST_SCOPE);
      assert.equal(written.started.against_scope, null);
      assert.deepEqual(written.started.screens, [{ slug: 'home', title: 'Home' }]);
      const manifest = readJson(path.join(written.dir, 'manifest.json'));
      assert.deepEqual([manifest.parent, manifest.screens], ['v001', []]);
      assert.deepEqual(written.finished.changed, []);
      const page = fs.readFileSync(path.join(written.dir, 'index.html'), 'utf8');
      assert.ok(page.includes(`href="../v001/${link}">Written from the screens of v001</a>`), page);
      assert.equal(fs.existsSync(path.join(where.out, 'home.html')), false, 'the screens version\'s flat page is gone');
      assert.equal(fs.existsSync(path.join(where.out, '.mockups.json')), false);
      assert.equal(fs.existsSync(path.join(where.out, 'ascii-mockups.md')), false);
    });
  }
});

test('a three-round written chain starts each round from the stripped earlier scope', t => {
  const where = project(t);
  scopeTurn(where, FIRST_SCOPE);
  scopeTurn(where, MARKED_SCOPE);
  // The earlier round's tags and was line are not part of its text, and the removed item is gone from it.
  const third = scopeTurn(where, [
    '## In scope',
    '- Reply from the ticket view',
    '- Assign a ticket to a teammate',
    '- [removed] Snooze a ticket until a date',
    '## Out of scope',
    '- [added] Bulk export',
    '',
  ].join('\n'));
  assert.deepEqual(third.finished.changed, ['in-scope', 'out-of-scope']);
  assert.deepEqual(readJson(path.join(third.dir, 'manifest.json')).sections.map(each => [each.items, each.added, each.removed]), [[2, 0, 1], [1, 1, 0]]);

  // "Bulk export" was removed in v002, so it is not an earlier item to keep unmarked.
  const refused = scopeTurn(where, '## In scope\n- Reply from the ticket view\n- Assign a ticket to a teammate\n- Snooze a ticket until a date\n## Out of scope\n- Bulk export\n', { against: 'v002' }, { begin: ['--against=v002'], expect: 1 });
  assert.equal(refused.finished.code, 'scope-marks-invalid');
  assert.match(refused.finished.message, /"Bulk export"/);
  assert.doesNotMatch(refused.finished.message, /Snooze|Reply/, 'only the removed item is a problem');
});

test('finish refuses a dishonest or empty written scope and a missing scope.md, writing nothing and keeping both inputs', async t => {
  const where = project(t);
  scopeTurn(where, '## Do\n- One\n- Two\n## Later\n- Three\n');
  const html = project(t);
  wholeTurn(html, { screens: [{ slug: 'a', title: 'A', html: '<p>a</p>' }] });

  const cases = [
    ['an unmarked new item', '## Do\n- One\n- Two\n- New\n## Later\n- Three\n', 'scope-marks-invalid'],
    ['an [added] item that existed', '## Do\n- One\n- [added] Two\n## Later\n- Three\n', 'scope-marks-invalid'],
    ['a [removed] item that never existed', '## Do\n- One\n- Two\n- [removed] Ghost\n## Later\n- Three\n', 'scope-marks-invalid'],
    ['a false was line', '## Do\n- One\n- [changed] Deux\n  - was: Zwei\n## Later\n- Three\n', 'scope-marks-invalid'],
    ['a [changed] item with no was line', '## Do\n- One\n- [changed] Deux\n## Later\n- Three\n', 'scope-marks-invalid'],
    ['a was line on an unmarked item', '## Do\n- One\n- Two\n  - was: One\n## Later\n- Three\n', 'scope-marks-invalid'],
    ['an earlier item gone unmarked', '## Do\n- One\n## Later\n- Three\n', 'scope-marks-invalid'],
    ['an absent earlier section that held items', '## Do\n- One\n- Two\n', 'scope-marks-invalid'],
    ['a duplicate heading', '## Do\n- One\n- Two\n## Later\n- Three\n## Do\n- [added] Four\n', 'scope-marks-invalid'],
    ['a duplicate item text', '## Do\n- One\n- Two\n- [added] One\n## Later\n- Three\n', 'scope-marks-invalid'],
    ['an empty scope', '## Do\n- [removed] One\n- [removed] Two\n## Later\n- [removed] Three\n', 'scope-empty'],
    ['a missing scope.md', null, 'turn-file-missing'],
  ];
  for (const [what, text, code] of cases) {
    await t.test(what, () => {
      const indexBefore = fs.readFileSync(path.join(where.versions, 'index.json'), 'utf8');
      const flatBefore = tree(where.out).filter(rel => !rel.startsWith('versions/'));
      const refused = scopeTurn(where, text, {}, { begin: ['--against=v001'], expect: 1 });
      assert.deepEqual([refused.finished.ok, refused.finished.code], [false, code]);
      assert.deepEqual(tree(refused.dir), text === null ? ['.turn.json'] : ['.turn.json', 'scope.md'], 'both inputs kept, nothing written');
      assert.equal(fs.readFileSync(path.join(where.versions, 'index.json'), 'utf8'), indexBefore);
      assert.deepEqual(tree(where.out).filter(rel => !rel.startsWith('versions/')), flatBefore);
    });
  }

  await t.test('a mark against an html version', () => {
    const refused = scopeTurn(html, '## Do\n- [added] One\n', {}, { expect: 1 });
    assert.equal(refused.finished.code, 'scope-marks-invalid');
    assert.deepEqual(tree(refused.dir), ['.turn.json', 'scope.md', 'style.css'], 'the stylesheet begin seeded from the html version is kept with the inputs');
  });
});

test('an html round after a written version carries nothing over and clears the flat scope.md; every entry carries its format', t => {
  const where = project(t);
  scopeTurn(where, FIRST_SCOPE);
  const started = turn(where, 'begin');
  assert.equal(started.json.against_scope, path.join(where.versions, 'v001', 'scope.md'), 'a screens round gets the scope as context too');
  writeMockupInput(started.json.version_dir, { screens: [{ slug: 'inbox', title: 'Inbox', html: '<p>inbox</p>' }] });
  const finished = turn(where, 'finish', [`--version=${started.json.version}`]);
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  assert.deepEqual(finished.json.screens, ['inbox']);
  assert.equal(fs.existsSync(path.join(where.out, 'scope.md')), false, 'the flat scope.md is removed');
  assert.ok(fs.existsSync(path.join(where.out, 'inbox.html')));
  assert.ok(fs.existsSync(path.join(where.out, '.mockups.json')));

  const ascii = turn(where, 'begin');
  fs.writeFileSync(path.join(ascii.json.version_dir, 'ascii-mockups.md'), '# Mockups\n\n## Inbox {#inbox}\n');
  writeMockupInput(ascii.json.version_dir, { format: 'ascii', screens: [{ slug: 'inbox', title: 'Inbox' }] });
  assert.equal(turn(where, 'finish', [`--version=${ascii.json.version}`]).code, 0);
  assert.deepEqual(readJson(path.join(where.versions, 'index.json')).versions.map(each => each.format), ['scope', 'html', 'ascii']);
});

test('--index writes one scope row for a written latest, and a screens round after it removes that row', t => {
  const where = project(t);
  const indexRel = 'analysis/design-context/INDEX.md';
  const indexFile = path.join(where.task, indexRel);
  const args = { finish: [`--index=${indexRel}`] };
  wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html: '<p>a</p>' }] }, args);
  scopeTurn(where, FIRST_SCOPE, {}, args);
  let text = fs.readFileSync(indexFile, 'utf8');
  assert.match(text, new RegExp(`^\\| scope:v002 \\| scope \\| ${SUBDIR}/scope\\.md \\| Support inbox \\|$`, 'm'));
  assert.doesNotMatch(text, /screen:a /, 'the owned screen rows are replaced');

  scopeTurn(where, '## In scope\n- [removed] Reply from the inbox\n- [removed] Assign a ticket to a teammate\n## Out of scope\n- Bulk export\n', {}, args);
  text = fs.readFileSync(indexFile, 'utf8');
  assert.match(text, new RegExp(`^\\| scope:v003 \\| scope \\| ${SUBDIR}/scope\\.md \\| Written scope \\|$`, 'm'), 'no title, the fallback description');
  assert.doesNotMatch(text, /scope:v002/);

  wholeTurn(where, { screens: [{ slug: 'b', title: 'B', html: '<p>b</p>' }] }, args);
  text = fs.readFileSync(indexFile, 'utf8');
  assert.doesNotMatch(text, /\| scope:/);
  assert.match(text, new RegExp(`^\\| screen:b \\| screen \\| ${SUBDIR}/b\\.html \\| B \\|$`, 'm'));
});

test('a written --preview writes index.html and the manifest only, publishes nothing and keeps both inputs', t => {
  const where = project(t);
  const started = turn(where, 'begin');
  fs.writeFileSync(path.join(started.json.version_dir, 'scope.md'), FIRST_SCOPE);
  writeMockupInput(started.json.version_dir, { format: 'scope' });
  const before = tree(where.root).filter(rel => !rel.includes('/versions/v001/'));
  const preview = turn(where, 'finish', ['--version=v001', '--preview']);
  assert.equal(preview.code, 0, preview.stdout + preview.stderr);
  assert.equal(preview.json.preview, true);
  assert.deepEqual(tree(started.json.version_dir), ['.turn.json', 'index.html', 'manifest.json', 'scope.md']);
  assert.deepEqual(tree(where.root).filter(rel => !rel.includes('/versions/v001/')), before, 'nothing outside the version folder');
  assert.equal(fs.existsSync(path.join(where.versions, 'index.json')), false, 'nothing published');
});

test('a linked or non-UTF-8 scope.md is refused turn-file-malformed, with nothing written', async t => {
  const cases = [
    ['non-UTF-8 bytes', where => fs.writeFileSync(path.join(where.dir, 'scope.md'), Buffer.from([0x23, 0x20, 0xff, 0xfe, 0x0a]))],
    ['a symbolic link', where => {
      const target = path.join(where.root, 'elsewhere.md');
      fs.writeFileSync(target, FIRST_SCOPE);
      fs.symlinkSync(target, path.join(where.dir, 'scope.md'));
    }],
  ];
  for (const [what, place] of cases) {
    await t.test(what, t2 => {
      const where = project(t2);
      const started = turn(where, 'begin');
      place({ root: where.root, dir: started.json.version_dir });
      writeMockupInput(started.json.version_dir, { format: 'scope' });
      const refused = turn(where, 'finish', ['--version=v001']);
      assert.equal(refused.code, 1, refused.stdout + refused.stderr);
      assert.deepEqual([refused.json.ok, refused.json.code], [false, 'turn-file-malformed']);
      assert.equal(fs.existsSync(path.join(where.versions, 'index.json')), false);
      assert.equal(fs.existsSync(path.join(started.json.version_dir, 'index.html')), false);
      assert.ok(fs.existsSync(path.join(started.json.version_dir, '.turn.json')), 'the input file is kept');
    });
  }
});

test('an earlier written version holding a duplicate is refused index-malformed, naming the duplicate', t => {
  const where = project(t);
  scopeTurn(where, FIRST_SCOPE);
  // Damage the published version after the fact: the same item twice.
  fs.writeFileSync(path.join(where.versions, 'v001', 'scope.md'), '## In scope\n- Reply from the inbox\n- Reply from the inbox\n');
  const refused = scopeTurn(where, '## In scope\n- Reply from the inbox\n', {}, { begin: ['--against=v001'], expect: 1 });
  assert.equal(refused.finished.code, 'index-malformed');
  assert.match(refused.finished.message, /"Reply from the inbox"/);
  assert.deepEqual(tree(refused.dir), ['.turn.json', 'scope.md'], 'both inputs kept, nothing written');
});

test('an earlier written version holding an empty item is refused index-malformed, naming its line', t => {
  const where = project(t);
  scopeTurn(where, FIRST_SCOPE);
  // A hand-edited published version: an item with no text left once its mark is taken off.
  fs.writeFileSync(path.join(where.versions, 'v001', 'scope.md'), '## In scope\n- Reply from the inbox\n- [added]\n');
  const refused = scopeTurn(where, '## In scope\n- Reply from the inbox\n', {}, { begin: ['--against=v001'], expect: 1 });
  assert.equal(refused.finished.code, 'index-malformed');
  assert.match(refused.finished.message, /an empty item of section "In scope" \(line 3\)/);
  assert.deepEqual(tree(refused.dir), ['.turn.json', 'scope.md'], 'both inputs kept, nothing written');
});

test('a written round on a written version with no rendered page links that version\'s scope.md', t => {
  const where = project(t);
  scopeTurn(where, FIRST_SCOPE);
  // A written version drawn by hand has its scope.md and manifest, and no index.html.
  fs.unlinkSync(path.join(where.versions, 'v001', 'index.html'));
  const second = scopeTurn(where, MARKED_SCOPE);
  const page = fs.readFileSync(path.join(second.dir, 'index.html'), 'utf8');
  assert.match(page, /href="\.\.\/v001\/scope\.md">Previous version: v001</);
  assert.doesNotMatch(page, /href="\.\.\/v001\/index\.html"/);
});

test('a written page escapes HTML in headings, items, was lines and prose', t => {
  const where = project(t);
  const { dir } = scopeTurn(where, [
    '# Plan <img src=x onerror=alert(1)>',
    '',
    'Prose with <script>alert("p")</script> & more.',
    '',
    '## Heading <b>bold</b>',
    '- Item <i>one</i> & "two"',
    '',
  ].join('\n'));
  const page = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  assert.doesNotMatch(page, /<script\b|<img\b|<b>bold|<i>one/);
  assert.match(page, /&lt;script&gt;/);
  assert.match(page, /Heading &lt;b&gt;bold&lt;\/b&gt;/);
  assert.match(page, /Item &lt;i&gt;one&lt;\/i&gt; &amp; (&quot;|&#34;)two(&quot;|&#34;)/);

  const second = scopeTurn(where, [
    '## Heading <b>bold</b>',
    '- [changed] Item <u>new</u>',
    '  - was: Item <i>one</i> & "two"',
    '',
  ].join('\n'));
  const marked = fs.readFileSync(path.join(second.dir, 'index.html'), 'utf8');
  assert.doesNotMatch(marked, /<u>new|<i>one/);
  assert.match(marked, /was: Item &lt;i&gt;one&lt;\/i&gt;/);
});

// ---------------------------------------------------------------------------
// A screen that changes an existing screen starts from the pack's reference of it
// ---------------------------------------------------------------------------

const referenceText = title => `<!doctype html><title>${title}</title><main>${title}, as it is</main>\n`;

/** Seal a grounding pack in the project with one reference page per `[slug, title]`; returns the pack folder. */
function packWith(where, references) {
  const pack = path.join(where.root, '.maister', 'docs', 'design-context');
  fs.mkdirSync(path.join(pack, 'reference'), { recursive: true });
  fs.mkdirSync(path.join(where.root, 'src'), { recursive: true });
  for (const [slug, title] of references) {
    fs.writeFileSync(path.join(where.root, 'src', `${slug}.html`), `<main>${title}</main>\n`);
    fs.writeFileSync(path.join(pack, 'reference', `${slug}.html`), referenceText(title));
  }
  fs.writeFileSync(path.join(pack, '.sources.json'), JSON.stringify({
    sources: [],
    images: [],
    references: references.map(([slug, title]) => ({ slug, title, sources: [`src/${slug}.html`] })),
  }));
  const sealed = ground(where, pack, 'ground-seal');
  assert.equal(sealed.code, 0, sealed.stdout + sealed.stderr);
  return pack;
}

/** One pack verb, run from the project root. */
function ground(where, pack, verbName, extra = []) {
  const result = run(TURN, [verbName, `--pack=${pack}`, `--root=${where.root}`, ...extra], undefined, {}, where.root);
  let json = null;
  try {
    json = JSON.parse(result.stdout);
  } catch {
    // no JSON: asserted by the test
  }
  return { ...result, json };
}

const OUTCOMES = [['new-outcome', 'New outcome'], ['outcome-page', 'The outcome page']];

test('begin lists the pack references the turn\'s existing screens match, the names that match none, and the base of a screen it builds on', async t => {
  const where = project(t);
  const pack = packWith(where, OUTCOMES);
  const page = slug => path.join(pack, 'reference', `${slug}.html`);

  await t.test('the references the names match, each with its page and the names it is for', () => {
    const started = turn(where, 'begin', [`--pack=${pack}`, '--existing=New outcome, Billing ,outcome-page,src/outcome-page.html']);
    assert.equal(started.code, 0, started.stdout + started.stderr);
    assert.deepEqual(started.json.references, [
      { slug: 'new-outcome', title: 'New outcome', file: page('new-outcome'), for: ['New outcome'] },
      { slug: 'outcome-page', title: 'The outcome page', file: page('outcome-page'), for: ['outcome-page', 'src/outcome-page.html'] },
    ]);
    assert.deepEqual(started.json.unreferenced, ['Billing']);
    assert.ok(fs.statSync(started.json.references[0].file).isFile());
    writeMockupInput(started.json.version_dir, { screens: [
      { slug: 'goal-inline', title: 'Goal inline', existing: 'The outcome page', base: 'outcome-page', html: '<p>goal</p>' },
      { slug: 'who', title: 'Who this is for', html: '<p>who</p>' },
    ] });
    assert.equal(turn(where, 'finish', [`--version=${started.json.version}`, `--pack=${pack}`]).code, 0);
  });

  await t.test('a turn on that version gets each screen\'s existing screen and base, and the reference a screen was built from', () => {
    const next = turn(where, 'begin', [`--pack=${pack}`]);
    assert.deepEqual(next.json.screens, [
      { slug: 'goal-inline', title: 'Goal inline', existing: 'The outcome page', base: 'outcome-page' },
      { slug: 'who', title: 'Who this is for' },
    ]);
    assert.deepEqual(next.json.references, [{ slug: 'outcome-page', title: 'The outcome page', file: page('outcome-page'), for: [] }]);
    assert.deepEqual(next.json.unreferenced, []);
  });

  await t.test('with no pack, a missing one or one that cannot be read, begin lists none and never refuses', () => {
    const none = { references: [], unreferenced: ['New outcome'] };
    const listed = args => {
      const started = turn(where, 'begin', args);
      assert.equal(started.code, 0, started.stdout + started.stderr);
      return { references: started.json.references, unreferenced: started.json.unreferenced };
    };
    assert.deepEqual(listed(['--existing=New outcome']), none);
    assert.deepEqual(listed([`--pack=${path.join(where.root, 'no-pack')}`, '--existing=New outcome']), none);
    assert.deepEqual(listed([]), { references: [], unreferenced: [] });
    fs.writeFileSync(path.join(pack, 'grounding.json'), '{"schema_version": 1');
    assert.deepEqual(listed([`--pack=${pack}`, '--existing=New outcome']), none);
  });
});

test('finish warns on a screen that changes an existing screen and names no base, and the version records reference-missing', async t => {
  const where = project(t);
  const record = path.join(where.root, '.maister', 'tasks', 'mockup-studio', 'run', 'turn-result.json');
  fs.mkdirSync(path.dirname(record), { recursive: true });
  const started = turn(where, 'begin');
  writeMockupInput(started.json.version_dir, { screens: [
    { slug: 'goal', title: 'Goal on the form', existing: 'New outcome', html: '<p>goal</p>' },
    { slug: 'who', title: 'Who this is for', html: '<p>who</p>' },
  ] });
  const warning = [{ code: 'base-missing', screens: ['goal'] }];

  await t.test('a preview warns and names the screen, so the turn can settle it before publishing', () => {
    const preview = turn(where, 'finish', ['--version=v001', '--preview']);
    assert.equal(preview.code, 0, preview.stdout + preview.stderr);
    assert.deepEqual(preview.json.warnings, warning);
    assert.deepEqual(preview.json.degraded, ['reference-missing']);
  });

  await t.test('publishing warns again and records the reason on the version, though the turn did not', () => {
    const finished = turn(where, 'finish', ['--version=v001', `--record=${record}`]);
    assert.equal(finished.code, 0, finished.stdout + finished.stderr);
    assert.deepEqual(finished.json.warnings, warning);
    assert.deepEqual(finished.json.degraded, ['reference-missing']);
    assert.equal(finished.json.values.degraded, true);
    const manifest = readJson(path.join(where.versions, 'v001', 'manifest.json'));
    assert.deepEqual(departures(manifest, { type: 'object', keys: MANIFEST_KEYS }), []);
    assert.deepEqual(manifest.degraded, ['reference-missing']);
    assert.deepEqual(manifest.screens.map(({ slug, existing, base }) => ({ slug, existing, base })), [
      { slug: 'goal', existing: 'New outcome', base: undefined }, { slug: 'who', existing: undefined, base: undefined }]);
    const written = readJson(record);
    assert.deepEqual(departures(written, { type: 'object', keys: TURN_RESULT_KEYS }), []);
    assert.equal(Object.hasOwn(written, 'warnings'), false, 'a warning is printed, never recorded');
    assert.deepEqual(written.degraded, ['reference-missing']);
    const gallery = fs.readFileSync(path.join(where.versions, 'v001', 'index.html'), 'utf8');
    assert.equal(gallery.split('Not from the current screen').length - 1, 1, 'the gallery marks that one screen');
    assert.match(gallery, /<li><a href="goal\.html">[^<]*<\/a> — Changed · Not from the current screen<\/li>/);
    assert.doesNotMatch(gallery, /Current screens:/);
  });

  await t.test('a carried screen is not warned of again, and the version that holds it still records the reason', () => {
    const next = wholeTurn(where, { screens: [{ slug: 'who', title: 'Who this is for', html: '<p>who, redrawn</p>' }] });
    assert.equal(Object.hasOwn(next, 'warnings'), false);
    assert.deepEqual(next.degraded, ['reference-missing']);
    assert.equal(readJson(path.join(where.versions, 'v002', 'manifest.json')).screens[0].existing, 'New outcome');
  });

  await t.test('a turn that records the reason itself is not warned, and the reason is recorded once', () => {
    const said = wholeTurn(where, {
      screens: [{ slug: 'goal', title: 'Goal on the form', existing: 'New outcome', html: '<p>goal, again</p>' }],
      degraded: ['incomplete', 'reference-missing'],
    });
    assert.equal(Object.hasOwn(said, 'warnings'), false);
    assert.deepEqual(said.degraded, ['incomplete', 'reference-missing']);
  });

  await t.test('once the screen names a base, or is dropped, nothing is warned of or recorded', () => {
    const based = wholeTurn(where, { screens: [{ slug: 'goal', title: 'Goal on the form', existing: 'New outcome', base: 'new-outcome', html: '<p>goal</p>' }] });
    assert.deepEqual([Object.hasOwn(based, 'warnings'), Object.hasOwn(based, 'degraded')], [false, false]);
    const fresh = project(t);
    const plain = wholeTurn(fresh, { screens: [{ slug: 'who', title: 'Who this is for', html: '<p>who</p>' }] });
    assert.deepEqual([Object.hasOwn(plain, 'warnings'), Object.hasOwn(plain, 'degraded')], [false, false]);
  });
});

// The backstop for a page that draws a screen the product has and says nothing
// of it: `finish --pack` warns of a sent screen with no `existing` whose title
// or slug is a reference's, by the fold `begin` matches a named screen with.
// It is printed, never recorded, and changes nothing the version holds.

test('finish --pack warns of a sent screen named as a reference of the pack that records no existing screen', async t => {
  const where = project(t);
  const pack = packWith(where, OUTCOMES);
  const withPack = [`--pack=${pack}`];
  const sent = [
    { slug: 'star-edit', title: 'The Outcome page', html: '<p>a fragment of the outcome page</p>' },
    { slug: 'new-outcome', title: 'Goal on the form', html: '<p>goal</p>' },
    { slug: 'who', title: 'Who this is for', html: '<p>who</p>' },
  ];
  const warning = {
    code: 'existing-missing',
    screens: ['star-edit', 'new-outcome'],
    references: [{ screen: 'star-edit', reference: 'outcome-page' }, { screen: 'new-outcome', reference: 'new-outcome' }],
  };

  await t.test('a title that folds to a reference\'s title and a slug that is a reference\'s are both named, on a preview and on publishing', () => {
    const started = turn(where, 'begin', withPack);
    writeMockupInput(started.json.version_dir, { screens: sent });
    const preview = turn(where, 'finish', ['--version=v001', '--preview', ...withPack]);
    assert.equal(preview.code, 0, preview.stdout + preview.stderr);
    assert.deepEqual(preview.json.warnings, [warning]);
    assert.equal(Object.hasOwn(preview.json, 'degraded'), false, 'it records no reason');
    const finished = turn(where, 'finish', ['--version=v001', ...withPack]);
    assert.equal(finished.code, 0, finished.stdout + finished.stderr);
    assert.deepEqual(finished.json.warnings, [warning]);
    const manifest = readJson(path.join(where.versions, 'v001', 'manifest.json'));
    assert.equal(Object.hasOwn(manifest, 'degraded'), false);
    assert.ok(manifest.screens.every(screen => screen.existing === undefined && screen.base === undefined), 'the version holds what the turn sent');
    assert.equal(fs.existsSync(path.join(where.versions, 'v001', 'base')), false);
  });

  await t.test('a carried screen is not warned of again, and it stands beside base-missing in one list', () => {
    const next = wholeTurn(where, { screens: [
      { slug: 'goal', title: 'Goal, again', existing: 'New outcome', html: '<p>goal</p>' },
      { slug: 'outcome', title: 'Outcome pages', html: '<p>near, not the same</p>' },
      { slug: 'page', title: 'the  outcome-page', html: '<p>the same once folded</p>' },
    ] }, { begin: withPack, finish: withPack });
    assert.deepEqual(next.warnings, [
      { code: 'base-missing', screens: ['goal'] },
      { code: 'existing-missing', screens: ['page'], references: [{ screen: 'page', reference: 'outcome-page' }] },
    ], 'only the fold matches: a title that is merely like a reference\'s is not named');
  });

  await t.test('a screen that names its existing screen, a turn without --pack and a pack that cannot be read warn of nothing', () => {
    const named = project(t);
    const namedPack = packWith(named, OUTCOMES);
    const based = wholeTurn(named, { screens: [{ slug: 'new-outcome', title: 'New outcome', existing: 'New outcome', base: 'new-outcome', html: '<p>goal</p>' }] },
      { begin: [`--pack=${namedPack}`], finish: [`--pack=${namedPack}`] });
    assert.equal(Object.hasOwn(based, 'warnings'), false);

    const bare = wholeTurn(named, { screens: [{ slug: 'outcome-page', title: 'The outcome page', html: '<p>page</p>' }] });
    assert.equal(Object.hasOwn(bare, 'warnings'), false, 'with no pack nothing is matched');

    fs.writeFileSync(path.join(namedPack, 'grounding.json'), '{"schema_version": 1');
    const unread = wholeTurn(named, { screens: [{ slug: 'outcome-page-2', title: 'The outcome page', html: '<p>page</p>' }] }, { finish: [`--pack=${namedPack}`] });
    assert.equal(Object.hasOwn(unread, 'warnings'), false, 'a pack that cannot be read matches nothing and refuses nothing');
  });
});

// A turn never redraws the pack: it draws on the reference pages as they are,
// and a changed screen drawn on one that is stale says so in its manifest
// (`base_stale`) and in one line of the gallery.

test('finish --pack marks a changed screen drawn on a stale reference page, and the gallery names those pages', async t => {
  const where = project(t);
  const pack = packWith(where, OUTCOMES);
  fs.writeFileSync(path.join(where.root, 'src', 'new-outcome.html'), '<main>New outcome, changed</main>\n');
  const screens = [
    { slug: 'goal', title: 'Goal on the form', existing: 'New outcome', base: 'new-outcome', html: '<p>goal</p>' },
    { slug: 'page', title: 'The page', existing: 'The outcome page', base: 'outcome-page', html: '<p>page</p>' },
  ];
  const line = 'Drawn on reference pages that may be out of date: New outcome. Run /maister:mockup-studio --ground to check them.';

  await t.test('the stale one is marked, the fresh one is not, with --root given or taken from the working directory', () => {
    for (const [at, finish] of [[`--pack=${pack}`], [`--pack=${pack}`, `--root=${where.root}`]].entries()) {
      const drawn = screens.map(screen => ({ ...screen, html: `${screen.html}<!-- ${at} -->` }));
      const done = wholeTurn(where, { screens: drawn }, { begin: [`--pack=${pack}`], finish });
      const manifest = readJson(path.join(where.versions, done.version, 'manifest.json'));
      assert.deepEqual(departures(manifest, { type: 'object', keys: MANIFEST_KEYS }), []);
      assert.deepEqual(manifest.screens.map(screen => [screen.slug, screen.base_stale]), [['goal', true], ['page', undefined]]);
      const gallery = fs.readFileSync(path.join(where.versions, done.version, 'index.html'), 'utf8');
      assert.equal(gallery.split(line).length - 1, 1, 'one header line names the stale page');
    }
  });

  await t.test('a carried screen is not marked, and a turn with no pack marks nothing', () => {
    const next = wholeTurn(where, { screens: [{ slug: 'page', title: 'The page', existing: 'The outcome page', base: 'outcome-page', html: '<p>page, again</p>' }] },
      { finish: [`--pack=${pack}`] });
    const manifest = readJson(path.join(where.versions, next.version, 'manifest.json'));
    assert.deepEqual(manifest.screens.map(screen => [screen.slug, screen.changed, screen.base_stale]), [['goal', false, undefined], ['page', true, undefined]]);
    assert.doesNotMatch(fs.readFileSync(path.join(where.versions, next.version, 'index.html'), 'utf8'), /may be out of date/);
    const bare = wholeTurn(where, { screens: [screens[0]] });
    assert.equal(readJson(path.join(where.versions, bare.version, 'manifest.json')).screens.find(screen => screen.slug === 'goal').base_stale, undefined);
  });
});

test('finish --pack keeps a copy of the reference each screen was built from, carries it over, and refuses a base the pack does not record', async t => {
  const where = project(t);
  const pack = packWith(where, OUTCOMES);
  const copy = (version, slug) => path.join(where.versions, version, 'base', `${slug}.html`);
  const goal = base => ({ slug: 'goal', title: 'Goal on the form', existing: 'New outcome', base, html: '<p>goal</p>' });

  await t.test('a preview keeps the copy, and exactly the copies its screens name', () => {
    const started = turn(where, 'begin', [`--pack=${pack}`, '--existing=New outcome']);
    writeMockupInput(started.json.version_dir, { screens: [goal('outcome-page')] });
    assert.equal(turn(where, 'finish', ['--version=v001', '--preview', `--pack=${pack}`]).code, 0);
    assert.deepEqual(fs.readdirSync(path.join(where.versions, 'v001', 'base')), ['outcome-page.html']);
    writeMockupInput(started.json.version_dir, { screens: [goal('new-outcome')] });
    const preview = turn(where, 'finish', ['--version=v001', '--preview', `--pack=${pack}`]);
    assert.equal(preview.code, 0, preview.stdout + preview.stderr);
    assert.equal(Object.hasOwn(preview.json, 'warnings'), false);
    assert.deepEqual(fs.readdirSync(path.join(where.versions, 'v001', 'base')), ['new-outcome.html']);
  });

  await t.test('publishing keeps it in the version, names it in the manifest and links it from the gallery, never from the flat view', () => {
    const finished = turn(where, 'finish', ['--version=v001', `--pack=${pack}`]);
    assert.equal(finished.code, 0, finished.stdout + finished.stderr);
    assert.equal(Object.hasOwn(finished.json, 'degraded'), false);
    assert.equal(fs.readFileSync(copy('v001', 'new-outcome'), 'utf8'), referenceText('New outcome'));
    const manifest = readJson(path.join(where.versions, 'v001', 'manifest.json'));
    assert.deepEqual(departures(manifest, { type: 'object', keys: MANIFEST_KEYS }), []);
    assert.deepEqual(manifest.screens, [{ slug: 'goal', title: 'Goal on the form', changed: true, existing: 'New outcome', base: 'new-outcome', ...pictured('goal') }]);
    const gallery = fs.readFileSync(path.join(where.versions, 'v001', 'index.html'), 'utf8');
    assert.match(gallery, /<p>Current screens: <a href="base\/new-outcome\.html">New outcome<\/a><\/p>/);
    assert.doesNotMatch(gallery, /Not from the current screen/);
    assert.equal(fs.existsSync(path.join(where.out, 'base')), false, 'the flat view holds the screens only');
    assert.deepEqual(tree(where.out).filter(file => !file.startsWith('versions/')), ['.mockups.json', 'goal.html', 'index.html', 'viewer-data.js'], 'the screens, the shell and its data');
  });

  await t.test('a carried screen keeps its base and its copy, whatever the pack holds by then', () => {
    fs.rmSync(path.join(pack, 'reference', 'new-outcome.html'));
    const next = wholeTurn(where, { screens: [{ slug: 'who', title: 'Who this is for', html: '<p>who</p>' }] }, { finish: [`--pack=${pack}`] });
    assert.deepEqual(next.screens, ['goal', 'who']);
    assert.equal(fs.readFileSync(copy('v002', 'new-outcome'), 'utf8'), referenceText('New outcome'));
    const manifest = readJson(path.join(where.versions, 'v002', 'manifest.json'));
    assert.deepEqual(manifest.screens[0], { slug: 'goal', title: 'Goal on the form', changed: false, existing: 'New outcome', base: 'new-outcome', ...pictured('goal') });
  });

  await t.test('a base the pack does not record, one whose page is gone and one that is no slug are refused, the input kept', () => {
    for (const [base, flags, wanted] of [
      ['billing', [`--pack=${pack}`], /the base "billing", which is not a reference .* records with its page \(it records outcome-page\)/],
      ['new-outcome', [`--pack=${pack}`], /the base "new-outcome", which is not a reference/],
      ['New Outcome', [], /which is not a reference's slug/],
    ]) {
      const started = turn(where, 'begin');
      writeMockupInput(started.json.version_dir, { screens: [goal(base)] });
      const refused = turn(where, 'finish', [`--version=${started.json.version}`, ...flags]);
      assert.equal(refused.code, 1, base);
      assert.equal(refused.json.code, 'turn-file-malformed', base);
      assert.match(refused.json.message, wanted, base);
      assert.ok(fs.existsSync(path.join(started.json.version_dir, '.turn.json')), 'the input file is kept');
      assert.equal(fs.existsSync(path.join(started.json.version_dir, 'manifest.json')), false);
    }
  });

  await t.test('with no --pack the base is recorded and nothing is copied', () => {
    const fresh = project(t);
    const result = wholeTurn(fresh, { screens: [goal('new-outcome')] });
    assert.equal(Object.hasOwn(result, 'warnings'), false);
    assert.equal(readJson(path.join(fresh.versions, 'v001', 'manifest.json')).screens[0].base, 'new-outcome');
    assert.equal(fs.existsSync(path.join(fresh.versions, 'v001', 'base')), false);
  });
});

test('a screen the pack has no reference for is added and then drawn from; left unadded, its version records reference-missing', async t => {
  const billing = { slug: 'invoice-list', title: 'Invoice list', existing: 'Billing', html: '<p>invoices</p>' };

  await t.test('added: ground-add records the page, begin lists it, and the screen built from it publishes clean', () => {
    const where = project(t);
    const pack = packWith(where, OUTCOMES);
    const before = ground(where, pack, 'ground-status', ['--existing=Billing']).json;
    assert.deepEqual(before.existing.unmatched, ['Billing']);

    fs.writeFileSync(path.join(where.root, 'src', 'billing.html'), '<main>Billing</main>\n');
    fs.writeFileSync(path.join(pack, 'reference', 'billing.html'), referenceText('Billing'));
    fs.writeFileSync(path.join(pack, '.reference.json'), JSON.stringify({ slug: 'billing', title: 'Billing', sources: ['src/billing.html'] }));
    const added = ground(where, pack, 'ground-add');
    assert.equal(added.code, 0, added.stdout + added.stderr);
    assert.notEqual(added.json.digest, before.digest);

    const started = turn(where, 'begin', [`--pack=${pack}`, '--existing=Billing']);
    assert.deepEqual(started.json.references, [{ slug: 'billing', title: 'Billing', file: path.join(pack, 'reference', 'billing.html'), for: ['Billing'] }]);
    assert.deepEqual(started.json.unreferenced, []);
    writeMockupInput(started.json.version_dir, { screens: [{ ...billing, base: 'billing' }], grounding: { digest: added.json.digest, stale: false } });
    const finished = turn(where, 'finish', ['--version=v001', `--pack=${pack}`]);
    assert.equal(finished.code, 0, finished.stdout + finished.stderr);
    assert.deepEqual([Object.hasOwn(finished.json, 'warnings'), Object.hasOwn(finished.json, 'degraded')], [false, false]);
    assert.equal(fs.readFileSync(path.join(where.versions, 'v001', 'base', 'billing.html'), 'utf8'), referenceText('Billing'));
    assert.equal(readJson(path.join(where.versions, 'v001', 'manifest.json')).grounding_digest, added.json.digest);
  });

  await t.test('not added: begin lists the screen as unreferenced, and the version says it was not drawn from the current screen', () => {
    const where = project(t);
    const pack = packWith(where, OUTCOMES);
    const started = turn(where, 'begin', [`--pack=${pack}`, '--existing=Billing']);
    assert.deepEqual([started.json.references, started.json.unreferenced], [[], ['Billing']]);
    writeMockupInput(started.json.version_dir, { screens: [billing], degraded: ['reference-missing'], notes: ['Billing was drawn without its current screen'] });
    const finished = turn(where, 'finish', ['--version=v001', `--pack=${pack}`]);
    assert.equal(finished.code, 0, finished.stdout + finished.stderr);
    assert.deepEqual(finished.json.degraded, ['reference-missing']);
    assert.equal(Object.hasOwn(finished.json, 'warnings'), false, 'the turn recorded it, so there is nothing to warn of');
    assert.equal(fs.existsSync(path.join(where.versions, 'v001', 'base')), false);
    assert.match(fs.readFileSync(path.join(where.versions, 'v001', 'index.html'), 'utf8'), / — Changed · Not from the current screen<\/li>/);
  });
});

// ---------------------------------------------------------------------------
// A screen may name its phone version, a sibling screen drawn at a phone's width
// ---------------------------------------------------------------------------

const inbox = (more = {}) => ({ slug: 'inbox', title: 'Inbox', html: '<main>inbox</main>', phone: 'inbox-phone', ...more });
const inboxPhone = (more = {}) => ({ slug: 'inbox-phone', title: 'Inbox on a phone', html: '<main>inbox, stacked</main>', ...more });
const settings = { slug: 'settings', title: 'Settings', html: '<main>settings</main>' };

test('a screen names its phone version in the manifest, begin prints it, and a later turn carries the pair', t => {
  const where = project(t);
  const first = wholeTurn(where, { screens: [inbox(), inboxPhone(), settings] });
  assert.deepEqual(first.screens, ['inbox', 'inbox-phone', 'settings'], 'the phone screen is a screen of the version like any other');
  const manifest = readJson(path.join(where.versions, 'v001', 'manifest.json'));
  assert.deepEqual(departures(manifest, { type: 'object', keys: MANIFEST_KEYS }), []);
  assert.deepEqual(manifest.screens, [
    { slug: 'inbox', title: 'Inbox', changed: true, phone: 'inbox-phone', ...pictured('inbox') },
    { slug: 'inbox-phone', title: 'Inbox on a phone', changed: true, ...pictured('inbox-phone', 390) },
    { slug: 'settings', title: 'Settings', changed: true, ...pictured('settings') },
  ]);
  assert.equal(Object.hasOwn(manifest.screens[2], 'phone'), false, 'a screen with no phone design carries no key');
  assert.deepEqual(readJson(path.join(where.out, '.mockups.json')).mockups.map(each => Object.keys(each).sort().join()), Array(3).fill('annotations,css,html,id,title'));

  const next = turn(where, 'begin');
  assert.deepEqual(next.json.screens, [
    { slug: 'inbox', title: 'Inbox', phone: 'inbox-phone' },
    { slug: 'inbox-phone', title: 'Inbox on a phone' },
    { slug: 'settings', title: 'Settings' },
  ]);
  writeMockupInput(next.json.version_dir, { screens: [{ ...settings, html: '<main>settings, redrawn</main>' }] });
  const second = turn(where, 'finish', [`--version=${next.json.version}`]);
  assert.equal(second.code, 0, second.stdout + second.stderr);
  assert.deepEqual(second.json.changed, ['settings']);
  assert.deepEqual(readJson(path.join(where.versions, 'v002', 'manifest.json')).screens.slice(0, 2), [
    { slug: 'inbox', title: 'Inbox', changed: false, phone: 'inbox-phone', ...pictured('inbox') },
    { slug: 'inbox-phone', title: 'Inbox on a phone', changed: false, ...pictured('inbox-phone', 390) },
  ]);
});

test('a carried screen whose phone screen the turn drops loses the key, and a sent screen states its own', t => {
  const where = project(t);
  wholeTurn(where, { screens: [inbox(), inboxPhone(), settings] });
  const dropped = wholeTurn(where, { screens: [], drop: ['inbox-phone'] });
  assert.deepEqual(dropped.screens, ['inbox', 'settings']);
  assert.deepEqual(readJson(path.join(where.versions, 'v002', 'manifest.json')).screens, [
    { slug: 'inbox', title: 'Inbox', changed: false, ...pictured('inbox') },
    { slug: 'settings', title: 'Settings', changed: false, ...pictured('settings') },
  ]);

  // A sent screen replaces the carried one whole: left out, the key goes; a new phone screen is named in the same turn.
  wholeTurn(where, { screens: [inbox({ phone: 'inbox-narrow' }), { ...inboxPhone(), slug: 'inbox-narrow' }] });
  assert.equal(readJson(path.join(where.versions, 'v003', 'manifest.json')).screens[0].phone, 'inbox-narrow');
  const { phone: _phone, ...plain } = inbox();
  wholeTurn(where, { screens: [plain] });
  assert.equal(Object.hasOwn(readJson(path.join(where.versions, 'v004', 'manifest.json')).screens[0], 'phone'), false);
});

test('finish refuses a phone screen the version does not hold, a screen naming itself and a phone that is no slug', async t => {
  const where = project(t);
  wholeTurn(where, { screens: [settings] });
  for (const [name, screens, drop, code, wanted] of [
    ['a slug the version does not hold', [inbox()], [], 'phone-unknown',
      /^the screen "inbox" of group "main" names the phone screen "inbox-phone", which v\d+ does not hold \(it holds settings, inbox\)\. Nothing was written and the input file is kept; send that screen in the same turn, name a screen the version holds, or leave phone out, and run finish again\.$/],
    ['a screen the same turn drops', [inbox({ phone: 'settings' })], ['settings'], 'phone-unknown', /names the phone screen "settings", which v\d+ does not hold \(it holds inbox\)/],
    ['itself', [settings, inbox({ phone: 'inbox' })], [], 'phone-unknown',
      /^the screen "inbox" of group "main" names itself as its phone screen\. Nothing was written and the input file is kept; name the sibling screen drawn at 390 wide, or leave phone out, and run finish again\.$/],
    ['no slug', [inbox({ phone: 'Inbox Phone' }), inboxPhone()], [], 'slug-invalid', /^the phone of the screen "inbox" of group "main" is "Inbox Phone", which is not a slug/],
    ['a reserved name', [inbox({ phone: 'index' })], [], 'slug-invalid', /^the phone of the screen "inbox" of group "main" is "index"/],
  ]) {
    await t.test(name, () => {
      const started = turn(where, 'begin');
      writeMockupInput(started.json.version_dir, { screens, drop });
      for (const flags of [['--preview'], []]) {
        const refused = turn(where, 'finish', [`--version=${started.json.version}`, ...flags]);
        assert.equal(refused.code, 1, refused.stdout + refused.stderr);
        assert.deepEqual([refused.json.ok, refused.json.code], [false, code]);
        assert.match(refused.json.message, wanted);
        assert.deepEqual(tree(started.json.version_dir), drawn(...screens.map(screen => screen.slug)), 'nothing was written and the input files are kept');
      }
    });
  }
  assert.equal(readJson(path.join(where.versions, 'index.json')).latest, 'v001', 'no refused turn published');

  await t.test('a phone screen that is carried, or sent in the same turn in any order, is held', () => {
    const sent = wholeTurn(where, { screens: [inboxPhone(), inbox()] });
    assert.deepEqual(sent.screens, ['settings', 'inbox-phone', 'inbox']);
    const carried = wholeTurn(where, { screens: [{ ...settings, phone: 'inbox-phone' }] });
    assert.deepEqual(carried.screens, ['settings', 'inbox-phone', 'inbox']);
    const manifest = readJson(path.join(where.versions, carried.version, 'manifest.json'));
    assert.deepEqual(manifest.screens.map(screen => screen.phone ?? null), ['inbox-phone', null, 'inbox-phone'], 'two screens may share one phone screen');
  });
});

test('the gallery frames a phone screen at a phone\'s width with its mark, and its page holds the container to that width', t => {
  const where = project(t);
  wholeTurn(where, { screens: [inbox(), inboxPhone(), settings] });
  const dir = path.join(where.versions, 'v001');
  const gallery = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  const items = [...gallery.matchAll(/<li>([\s\S]*?)<\/li>/g)].map(match => match[1]);
  assert.deepEqual(items.map(item => item.match(/^<a href="([a-z-]+)\.html">/)[1]), ['inbox', 'settings'], 'the version\'s screens in order; the phone version is no line of its own');
  assert.match(items[0], / — Changed · <a href="inbox-phone\.html">Phone<\/a>$/, '"Phone" links the screen\'s phone version');
  assert.doesNotMatch(items[1], /Phone/);
  assert.doesNotMatch(gallery, /<iframe\b/, 'nothing is framed');

  const phonePage = fs.readFileSync(path.join(dir, 'inbox-phone.html'), 'utf8');
  assert.match(phonePage, /<body class="phone">\s*<div id="still"><\/div>/);
  assert.match(phonePage, /body\.phone > #mockup-container \{ width: 390px; max-width: 100%; margin: 0 auto; \}/);
  assert.match(phonePage, /<main id="mockup-container">/, 'the container a reader frames is the same on a phone page');
  assert.doesNotMatch(phonePage, /<nav\b/, 'a page carries no tabs');
  for (const slug of ['inbox', 'settings']) {
    const page = fs.readFileSync(path.join(dir, `${slug}.html`), 'utf8');
    assert.match(page, /<body>\s*<div id="still"><\/div>/, `${slug} is drawn at the app's own width`);
    assert.doesNotMatch(page, /\{\{[A-Z]+\}\}/, 'no placeholder is left');
  }
  assert.equal(fs.readFileSync(path.join(where.out, 'inbox-phone.html'), 'utf8'), phonePage, 'the flat copy is the same page');
});

test('an ascii version records the phone key by the same rule, and a written version ignores it with its screens', t => {
  const where = project(t);
  const started = turn(where, 'begin');
  fs.writeFileSync(path.join(started.json.version_dir, 'ascii-mockups.md'), '# Mockups\n\n<a id="inbox"></a>\n\n<a id="inbox-phone"></a>\n');
  const { html: _wide, ...wide } = inbox();
  const { html: _narrow, ...narrow } = inboxPhone();
  writeMockupInput(started.json.version_dir, { format: 'ascii', screens: [wide, narrow] });
  const finished = turn(where, 'finish', ['--version=v001']);
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  assert.deepEqual(readJson(path.join(where.versions, 'v001', 'manifest.json')).screens.map(screen => screen.phone ?? null), ['inbox-phone', null]);

  const bad = turn(where, 'begin');
  fs.writeFileSync(path.join(bad.json.version_dir, 'ascii-mockups.md'), '# Mockups\n');
  writeMockupInput(bad.json.version_dir, { format: 'ascii', screens: [{ slug: 'solo', title: 'Solo', phone: 'nowhere' }], drop: ['inbox', 'inbox-phone'] });
  assert.equal(turn(where, 'finish', [`--version=${bad.json.version}`]).json.code, 'phone-unknown');

  const written = turn(where, 'begin');
  fs.writeFileSync(path.join(written.json.version_dir, 'scope.md'), '# Scope\n## In scope\n- The inbox on a phone\n');
  writeMockupInput(written.json.version_dir, { format: 'scope', screens: [{ slug: 'solo', title: 'Solo', phone: 'nowhere' }] });
  const scope = turn(where, 'finish', [`--version=${written.json.version}`]);
  assert.equal(scope.code, 0, scope.stdout + scope.stderr);
  assert.deepEqual(scope.json.screens, []);
});

test('a phone screen of an existing screen names the same reference, and the version keeps one copy of it', t => {
  const where = project(t);
  const pack = packWith(where, OUTCOMES);
  const from = { existing: 'New outcome', base: 'new-outcome' };
  const result = wholeTurn(where, { screens: [inbox(from), inboxPhone(from)] }, { begin: [`--pack=${pack}`, '--existing=New outcome'], finish: [`--pack=${pack}`] });
  assert.deepEqual([Object.hasOwn(result, 'warnings'), Object.hasOwn(result, 'degraded')], [false, false]);
  assert.deepEqual(fs.readdirSync(path.join(where.versions, 'v001', 'base')), ['new-outcome.html']);
  assert.deepEqual(readJson(path.join(where.versions, 'v001', 'manifest.json')).screens, [
    { slug: 'inbox', title: 'Inbox', changed: true, ...from, phone: 'inbox-phone', ...pictured('inbox') },
    { slug: 'inbox-phone', title: 'Inbox on a phone', changed: true, ...from, ...pictured('inbox-phone', 390) },
  ]);
  const gallery = fs.readFileSync(path.join(where.versions, 'v001', 'index.html'), 'utf8');
  assert.equal(gallery.split('href="base/new-outcome.html"').length - 1, 1, 'the current screen is linked once');
  assert.match(gallery, /<p>Current screens: <a href="base\/new-outcome\.html">New outcome<\/a><\/p>/);
  assert.doesNotMatch(gallery, /Not from the current screen/, 'both screens were drawn from it');
});

// ---------------------------------------------------------------------------
// an html sketch drawn as files: style.css, .draw/<slug>.html and .draw/<group>.json
// ---------------------------------------------------------------------------

/**
 * Write an html sketch's input by hand, for the cases the shared helper never writes: `groups` maps each
 * group id to its entries, `markup` each slug to its `.draw/<slug>.html`, `additions` a group id to its
 * `.draw/<group>.css`, and `style` is `style.css` (null removes the one begin seeded). `turnBody` goes over the turn's keys.
 */
function writeDrawing(versionDir, { groups = {}, markup = {}, additions = {}, style = '', turnBody = {} } = {}) {
  const draw = path.join(versionDir, '.draw');
  fs.mkdirSync(draw, { recursive: true });
  for (const [group, screens] of Object.entries(groups)) fs.writeFileSync(path.join(draw, `${group}.json`), JSON.stringify({ screens }));
  for (const [slug, html] of Object.entries(markup)) fs.writeFileSync(path.join(draw, `${slug}.html`), html);
  for (const [group, css] of Object.entries(additions)) fs.writeFileSync(path.join(draw, `${group}.css`), css);
  if (style === null) fs.rmSync(path.join(versionDir, 'style.css'), { force: true });
  else fs.writeFileSync(path.join(versionDir, 'style.css'), style);
  fs.writeFileSync(path.join(versionDir, '.turn.json'), JSON.stringify({
    note: 'a note', format: 'html', fidelity: 'sketch', grounding: { digest: null, stale: false }, groups: Object.keys(groups), ...turnBody,
  }));
}

/** The `<style>` text of a published page. */
const pageStyles = file => {
  const page = fs.readFileSync(file, 'utf8');
  return page.slice(page.indexOf('<main id="mockup-container"><style>') + '<main id="mockup-container"><style>'.length, page.indexOf('</style>\n<div id="mockup-content">'));
};

test('begin makes the drawing folder and seeds style.css from the version built on: its style.css, its .mockups.json, its pages, or none', t => {
  const where = project(t);
  const first = turn(where, 'begin');
  assert.equal(first.code, 0, first.stdout + first.stderr);
  const dir = first.json.version_dir;
  assert.deepEqual([first.json.stylesheet, first.json.draw_dir, first.json.stylesheet_seed], [path.join(dir, 'style.css'), path.join(dir, '.draw'), null]);
  assert.ok(fs.statSync(path.join(dir, '.draw')).isDirectory());
  assert.equal(fs.existsSync(path.join(dir, 'style.css')), false, 'no source, no file');
  writeMockupInput(dir, { screens: [{ slug: 'a', title: 'A', html: '<p class="x">a</p>', css: '.x { color: red; }' }, { slug: 'b', title: 'B', html: '<p class="y">b</p>', css: '.y { color: blue; }' }] });
  assert.equal(turn(where, 'finish', ['--version=v001']).code, 0);
  const v001 = path.join(where.versions, 'v001');

  // Its own stylesheet, byte for byte.
  fs.writeFileSync(path.join(v001, 'style.css'), Buffer.from('/* kept as written */\n.x { color: red; }\n.y { color: blue; }\n.z{}\n'));
  const own = turn(where, 'begin');
  assert.equal(own.json.stylesheet_seed, 'style.css');
  assert.deepEqual(fs.readFileSync(own.json.stylesheet), fs.readFileSync(path.join(v001, 'style.css')));

  // A version written before style.css: its .mockups.json, merged by selector in list order.
  fs.rmSync(path.join(v001, 'style.css'));
  fs.writeFileSync(path.join(v001, '.mockups.json'), JSON.stringify({ latestId: 'a', mockups: [
    { id: 'a', title: 'A', html: '<p class="x">a</p>', css: '.x { color: red; }\n.shared { m: 0 }', annotations: [] },
    { id: 'b', title: 'B', html: '<p class="y">b</p>', css: '.shared { m: 0; p: 0 }\n.y { color: blue; }', annotations: [] },
  ] }));
  const older = turn(where, 'begin');
  assert.equal(older.json.stylesheet_seed, '.mockups.json');
  assert.equal(fs.readFileSync(older.json.stylesheet, 'utf8'), '.x { color: red; }\n.shared { m: 0; p: 0 }\n.y { color: blue; }');

  // Neither: the styles read back from its pages, a page that cannot be read skipped.
  fs.rmSync(path.join(v001, '.mockups.json'));
  fs.writeFileSync(path.join(v001, 'b.html'), 'edited by hand');
  const pages = turn(where, 'begin');
  assert.equal(pages.json.stylesheet_seed, 'pages');
  assert.equal(fs.readFileSync(pages.json.stylesheet, 'utf8'), '.x { color: red; }');

  // An ascii version seeds nothing.
  const ascii = project(t);
  const started = turn(ascii, 'begin');
  fs.writeFileSync(path.join(started.json.version_dir, 'ascii-mockups.md'), '# Mockups\n');
  writeMockupInput(started.json.version_dir, { format: 'ascii', screens: [{ slug: 'home', title: 'Home' }] });
  assert.equal(turn(ascii, 'finish', ['--version=v001']).code, 0);
  const next = turn(ascii, 'begin');
  assert.equal(next.json.stylesheet_seed, null);
  assert.equal(fs.existsSync(next.json.stylesheet), false);
});

test('a two-group html sketch publishes pages with the rules each can use, and style.css joined with the groups\' additions', t => {
  const where = project(t);
  const started = turn(where, 'begin');
  const dir = started.json.version_dir;
  writeDrawing(dir, {
    groups: {
      inbox: [{ slug: 'inbox', title: 'Inbox', notes: 'The list', annotations: [{ selector: '.row', note: 'one row' }] }],
      settings: [{ slug: 'settings', title: 'Settings' }],
    },
    markup: { inbox: '<ul class="list"><li class="row">a</li></ul>', settings: '<form class="form">s</form>' },
    additions: { settings: '.form { gap: 1rem; }' },
    style: ':root { --brand: red; }\n.list { margin: 0; }\n.row { padding: 0; }\n.form { display: grid; }',
  });
  const preview = turn(where, 'finish', ['--version=v001', '--preview']);
  assert.equal(preview.code, 0, preview.stdout + preview.stderr);
  assert.equal(fs.readFileSync(path.join(dir, 'style.css'), 'utf8'), ':root { --brand: red; }\n.list { margin: 0; }\n.row { padding: 0; }\n.form { display: grid; }', 'a preview leaves style.css as it was');
  assert.ok(fs.existsSync(path.join(dir, '.draw', 'inbox.html')) && fs.existsSync(path.join(dir, '.turn.json')), 'a preview keeps the input');

  const finished = turn(where, 'finish', ['--version=v001']);
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  assert.deepEqual(finished.json.screens, ['inbox', 'settings']);
  assert.equal(pageStyles(path.join(dir, 'inbox.html')), ':root { --brand: red; }\n.list { margin: 0; }\n.row { padding: 0; }');
  assert.equal(pageStyles(path.join(dir, 'settings.html')), ':root { --brand: red; }\n.form { display: grid; }\n.form { gap: 1rem; }');
  assert.match(fs.readFileSync(path.join(dir, 'inbox.html'), 'utf8'), /<\/style>\n<div id="mockup-content"><ul class="list"><li class="row">a<\/li><\/ul><\/div><\/main>/);
  assert.equal(fs.readFileSync(path.join(dir, 'style.css'), 'utf8'), ':root { --brand: red; }\n.list { margin: 0; }\n.row { padding: 0; }\n.form { display: grid; }\n.form { gap: 1rem; }');
  assert.deepEqual(tree(dir).filter(file => file.startsWith('.')), [], 'no .draw/, no .turn.json and no .mockups.json is left');
  assert.equal(fs.existsSync(path.join(dir, '.draw')), false);
  const flat = readJson(path.join(where.out, '.mockups.json')).mockups;
  assert.deepEqual(flat.map(each => [each.id, each.css, each.annotations.length]), [
    ['inbox', ':root { --brand: red; }\n.list { margin: 0; }\n.row { padding: 0; }', 1],
    ['settings', ':root { --brand: red; }\n.form { display: grid; }\n.form { gap: 1rem; }', 0],
  ]);
  assert.equal(readJson(path.join(dir, 'manifest.json')).screens[0].notes, 'The list');
});

test('a phone screen taken from its desktop screen gets the phone page and inherits existing and base', t => {
  const where = project(t);
  const started = turn(where, 'begin');
  writeDrawing(started.json.version_dir, {
    groups: { inbox: [
      { slug: 'inbox', title: 'Inbox', existing: 'Inbox', base: 'inbox', phone: 'inbox-phone' },
      { slug: 'inbox-phone', title: 'Inbox on a phone', from: 'inbox' },
    ] },
    markup: { inbox: '<nav class="bar">menu</nav>' },
    style: '.bar { display: flex; }\n@container (max-width: 500px) { .bar { display: block; } }\nbody.phone { background: #fff; }',
  });
  const finished = turn(where, 'finish', ['--version=v001']);
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  const dir = started.json.version_dir;
  const phone = fs.readFileSync(path.join(dir, 'inbox-phone.html'), 'utf8');
  assert.match(phone, /<body class="phone">/);
  assert.match(phone, /<div id="mockup-content"><nav class="bar">menu<\/nav><\/div>/, 'the desktop screen\'s markup');
  assert.equal(pageStyles(path.join(dir, 'inbox-phone.html')), '.bar { display: flex; }\n@container (max-width: 500px) { .bar { display: block; } }\nbody.phone { background: #fff; }');
  assert.equal(pageStyles(path.join(dir, 'inbox.html')), '.bar { display: flex; }\n@container (max-width: 500px) { .bar { display: block; } }', 'the phone rule only on the phone page');
  assert.deepEqual(readJson(path.join(dir, 'manifest.json')).screens.map(({ slug, existing, base, phone: named }) => ({ slug, existing, base, phone: named })), [
    { slug: 'inbox', existing: 'Inbox', base: 'inbox', phone: 'inbox-phone' },
    { slug: 'inbox-phone', existing: 'Inbox', base: 'inbox', phone: undefined },
  ]);
});

test('a derived state is published as a full page, from a sent screen or a carried one, and is refused when its region is unknown', async t => {
  const where = project(t);
  const started = turn(where, 'begin');
  writeDrawing(started.json.version_dir, {
    groups: {
      inbox: [
        { slug: 'inbox', title: 'Inbox' },
        { slug: 'inbox-empty', title: 'Inbox, empty', from: 'inbox', replace: [{ region: 'rows', html: '<p class="empty">Nothing here</p>' }] },
        { slug: 'inbox-plain', title: 'Inbox, no banner', from: 'inbox', replace: [{ region: 'banner', html: '' }] },
      ],
    },
    markup: { inbox: '<div class="banner" data-region="banner">hi</div><ul data-region="rows"><li>a</li></ul>' },
    style: '.banner { color: red; }\n.empty { color: grey; }',
  });
  const finished = turn(where, 'finish', ['--version=v001']);
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  const dir = started.json.version_dir;
  assert.match(fs.readFileSync(path.join(dir, 'inbox-empty.html'), 'utf8'), /<div id="mockup-content"><div class="banner" data-region="banner">hi<\/div><p class="empty">Nothing here<\/p><\/div>/);
  assert.match(fs.readFileSync(path.join(dir, 'inbox-plain.html'), 'utf8'), /<div id="mockup-content"><ul data-region="rows"><li>a<\/li><\/ul><\/div>/);
  assert.equal(readJson(path.join(dir, 'manifest.json')).screens.find(each => each.slug === 'inbox-empty').replace, undefined, 'the manifest keeps no replace list');

  await t.test('a base taken from a carried screen of against', () => {
    const next = turn(where, 'begin');
    writeDrawing(next.json.version_dir, {
      groups: { more: [{ slug: 'inbox-two', title: 'Inbox, two', from: 'inbox', replace: [{ region: 'rows', html: '<ul><li>a</li><li>b</li></ul>' }] }] },
      style: '.banner { color: red; }\n.empty { color: grey; }',
    });
    const done = turn(where, 'finish', [`--version=${next.json.version}`]);
    assert.equal(done.code, 0, done.stdout + done.stderr);
    assert.match(fs.readFileSync(path.join(next.json.version_dir, 'inbox-two.html'), 'utf8'), /data-region="banner">hi<\/div><ul><li>a<\/li><li>b<\/li><\/ul><\/div>/);
  });

  const refusals = [
    ['an unknown region', [{ region: 'missing', html: '<p>x</p>' }], 'region-unknown', /the screen "d" of group "one" takes its markup from "a" and replaces the region "missing", which "a" does not carry/],
    ['two carriers', [{ region: 'twice', html: '<p>x</p>' }], 'region-unknown', /the screen "d" of group "one" .* "twice", which more than one element of "a" carries\. Nothing was written and the input files are kept;/],
    ['an unclosable element', [{ region: 'open', html: '<p>x</p>' }], 'region-unknown', /"open", whose element in "a" never closes\. Nothing was written and the input files are kept;/],
    ['replacement markup that is a whole document', [{ region: 'rows', html: '<html><body>x</body></html>' }], 'turn-file-malformed', /region "rows" of the screen "d" of group "one" cannot go into a page: it is a whole document/],
  ];
  for (const [name, replace, code, wanted] of refusals) {
    await t.test(name, () => {
      const base = turn(where, 'begin');
      writeDrawing(base.json.version_dir, {
        groups: { one: [{ slug: 'a', title: 'A' }, { slug: 'd', title: 'D', from: 'a', replace }] },
        markup: { a: '<ul data-region="rows"></ul><i data-region="twice"></i><b data-region="twice"></b><section data-region="open"><section></section>' },
        style: '',
      });
      const before = tree(base.json.version_dir);
      const refused = turn(where, 'finish', [`--version=${base.json.version}`]);
      assert.equal(refused.code, 1, refused.stdout + refused.stderr);
      assert.deepEqual([refused.json.ok, refused.json.code], [false, code]);
      assert.match(refused.json.message, wanted);
      assert.deepEqual(tree(base.json.version_dir), before, 'nothing was written and the input files are kept');
    });
  }
});

test('finish refuses a missing group, a missing markup file or stylesheet and an unknown from, keeping every input', async t => {
  const where = project(t);
  wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html: '<p>a</p>' }] });
  const cases = [
    ['a listed group with no file', { groups: { one: [{ slug: 'b', title: 'B' }] }, markup: { b: '<p>b</p>' }, turnBody: { groups: ['one', 'two', 'three'] } },
      'group-missing', /lists the groups "two", "three", and .* holds no two\.json, three\.json\. Nothing was written and the input files are kept;/],
    ['a screen with no markup and no from', { groups: { one: [{ slug: 'b', title: 'B' }, { slug: 'c', title: 'C' }, { slug: 'd', title: 'D' }] }, markup: { c: '<p>c</p>' } },
      'turn-file-missing', /^the screen "b" of group "one", the screen "d" of group "one" have no markup file \(\.draw\/b\.html, \.draw\/d\.html in [^)]*v\d+\) and no from\./],
    ['no style.css', { groups: { one: [{ slug: 'b', title: 'B' }] }, markup: { b: '<p>b</p>' }, style: null },
      'turn-file-missing', /style\.css does not exist, and an html sketch's screens are styled by it/],
    ['a from the version does not hold', { groups: { one: [{ slug: 'b', title: 'B', from: 'nowhere' }] } },
      'from-unknown', /^the screen "b" of group "one" takes its markup from "nowhere", which v\d+ does not hold \(it holds a, b\)\./],
    ['a from naming the screen itself', { groups: { one: [{ slug: 'b', title: 'B', from: 'b' }] } },
      'from-unknown', /takes its markup from "b", which is the screen itself\./],
    ['a from naming a derived screen', { groups: { one: [{ slug: 'b', title: 'B', from: 'a' }, { slug: 'c', title: 'C', from: 'b' }] } },
      'from-unknown', /^the screen "c" of group "one" takes its markup from "b", which is itself taken from "a": a screen is taken from one drawn whole, one level only\./],
  ];
  for (const [name, drawing, code, wanted] of cases) {
    await t.test(name, () => {
      const started = turn(where, 'begin');
      writeDrawing(started.json.version_dir, drawing);
      const before = tree(started.json.version_dir);
      for (const flags of [['--preview'], []]) {
        const refused = turn(where, 'finish', [`--version=${started.json.version}`, ...flags]);
        assert.equal(refused.code, 1, refused.stdout + refused.stderr);
        assert.deepEqual([refused.json.ok, refused.json.code], [false, code]);
        assert.match(refused.json.message, wanted);
        assert.deepEqual(tree(started.json.version_dir), before, 'nothing was written and the input files are kept');
      }
    });
  }

  await t.test('a group listed while .draw/ is gone', () => {
    const started = turn(where, 'begin');
    fs.rmdirSync(started.json.draw_dir);
    writeMockupInput(started.json.version_dir, { format: 'html', groups: ['one'] });
    const raw = path.join(started.json.version_dir, '.turn.json');
    fs.writeFileSync(raw, JSON.stringify({ ...readJson(raw), groups: ['one'] }));
    fs.writeFileSync(path.join(started.json.version_dir, 'style.css'), '');
    const refused = turn(where, 'finish', [`--version=${started.json.version}`]);
    assert.equal(refused.json.code, 'group-missing', refused.stdout);
  });
});

test('finish refuses an html sketch whose input is malformed, naming the file and the reason, and keeps every input', async t => {
  const where = project(t);
  wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html: '<p>a</p>' }] });
  const one = (markup, extra = {}) => ({ groups: { one: [{ slug: 'b', title: 'B' }] }, markup: { b: markup }, ...extra });
  const cases = [
    ['a whole document', one('<!doctype html><html><body>b</body></html>'), /^\.draw\/b\.html, the markup of the screen "b" of group "one", cannot go into a page: it is a whole document/],
    ['a style element', one('<p>b</p><style>p{}</style>'), /cannot go into a page: it holds a <style> element/],
    ['a reserved id', one('<div id=\'mockup-container\'>b</div>'), /uses the id "mockup-container"/],
    ['inline screens', one('<p>b</p>', { turnBody: { screens: [{ slug: 'b', title: 'B' }] } }), /holds a screens list, and an html sketch's screens go in group files under \.draw\//],
    ['no groups key', one('<p>b</p>', { turnBody: { groups: undefined } }), /has no groups list, which an html sketch needs/],
    ['a derived screen with markup', { groups: { one: [{ slug: 'b', title: 'B', from: 'a' }] }, markup: { b: '<p>b</p>' } }, /takes its markup from "a", and \.draw\/b\.html is there too/],
    ['a group id that is not a slug', { groups: { 'Not Slug': [{ slug: 'b', title: 'B' }] }, markup: { b: '<p>b</p>' } }, /gives groups\[0\] the id "Not Slug", which is not a slug/],
    ['a group listed twice', one('<p>b</p>', { turnBody: { groups: ['one', 'one'] } }), /lists the group "one" twice/],
    ['a group file not in its shape', { groups: { one: [{ slug: 'b', title: 'B', html: '<p>b</p>' }] }, markup: { b: '<p>b</p>' } }, /^the group file does not have the declared shape: \.draw\/one\.json\.screens\[0\]\.html is not a key this file takes/],
    ['a slug in two groups', { groups: { one: [{ slug: 'b', title: 'B' }], two: [{ slug: 'b', title: 'B again' }] }, markup: { b: '<p>b</p>' } }, /the screen "b" is in group "one" and in group "two"; a screen is drawn by one group/],
  ];
  for (const [name, drawing, wanted] of cases) {
    await t.test(name, () => {
      const started = turn(where, 'begin');
      writeDrawing(started.json.version_dir, drawing);
      const before = tree(started.json.version_dir);
      const refused = turn(where, 'finish', [`--version=${started.json.version}`, '--preview']);
      assert.equal(refused.code, 1, refused.stdout + refused.stderr);
      assert.deepEqual([refused.json.ok, refused.json.code], [false, 'turn-file-malformed']);
      assert.match(refused.json.message, wanted);
      assert.ok(!refused.json.message.includes('.draw\\'), 'a drawing file is named .draw/<name> on every platform');
      assert.ok(refused.json.message.split('b.html').length <= 2, 'the markup file is named once');
      assert.deepEqual(tree(started.json.version_dir), before);
    });
  }

  const special = {
    'a link in .draw/': dir => fs.symlinkSync(path.join(dir, '.draw', 'b.html'), path.join(dir, '.draw', 'c.html')),
    'an unread folder in .draw/': dir => fs.mkdirSync(path.join(dir, '.draw', 'stray')),
    'markup that is not UTF-8': dir => fs.writeFileSync(path.join(dir, '.draw', 'b.html'), Buffer.from([0x3c, 0x70, 0x3e, 0xff, 0xfe])),
    'a stylesheet that is not UTF-8': dir => fs.writeFileSync(path.join(dir, 'style.css'), Buffer.from([0x2e, 0x61, 0xc3, 0x28])),
  };
  const wanted = {
    'a link in .draw/': /holds \.draw\/c\.html, which is not a regular file/,
    'an unread folder in .draw/': /^the drawing folder of .*v\d+ holds \.draw\/stray, which is not a regular file/,
    'markup that is not UTF-8': /^the drawing file \.draw\/b\.html is not UTF-8 text\. Nothing was written/,
    'a stylesheet that is not UTF-8': /the version stylesheet .*style\.css is not UTF-8 text/,
  };
  for (const [name, damage] of Object.entries(special)) {
    if (process.platform === 'win32' && name.includes('link')) continue;
    await t.test(name, () => {
      const started = turn(where, 'begin');
      writeDrawing(started.json.version_dir, one('<p>b</p>'));
      damage(started.json.version_dir);
      const refused = turn(where, 'finish', [`--version=${started.json.version}`]);
      assert.deepEqual([refused.code, refused.json?.code], [1, 'turn-file-malformed'], refused.stdout + refused.stderr);
      assert.match(refused.json.message, wanted[name]);
      assert.match(refused.json.message, /Nothing was written and the input files are kept/);
      assert.ok(fs.existsSync(path.join(started.json.version_dir, '.turn.json')));
    });
  }

  await t.test('groups on an ascii turn', () => {
    const started = turn(where, 'begin');
    fs.writeFileSync(path.join(started.json.version_dir, 'ascii-mockups.md'), '# Mockups\n');
    writeMockupInput(started.json.version_dir, { format: 'ascii', screens: [{ slug: 'b', title: 'B' }], groups: ['one'] });
    const refused = turn(where, 'finish', [`--version=${started.json.version}`]);
    assert.equal(refused.json.code, 'turn-file-malformed');
    assert.match(refused.json.message, /lists groups, which only an html sketch takes, and this turn is ascii at sketch fidelity/);
  });
});

test('finish warns of a carried screen a stylesheet change reaches, and of drawing files it did not read', t => {
  const where = project(t);
  wholeTurn(where, { screens: [
    { slug: 'list', title: 'List', html: '<ul class="list">l</ul>', css: '.list { margin: 0; }' },
    { slug: 'form', title: 'Form', html: '<form class="form">f</form>', css: '.form { display: grid; }' },
  ] });
  const started = turn(where, 'begin');
  const dir = started.json.version_dir;
  assert.equal(fs.readFileSync(started.json.stylesheet, 'utf8'), '.list { margin: 0; }\n.form { display: grid; }', 'seeded from the version built on');
  writeDrawing(dir, {
    groups: { more: [{ slug: 'more', title: 'More' }] },
    markup: { more: '<p class="more">m</p>', stray: '<p>forgotten</p>' },
    additions: { forgotten: '.x {}' },
    style: '.list { margin: 1rem; }\n.form { display: grid; }\n.more { color: red; }',
  });
  const preview = turn(where, 'finish', [`--version=${started.json.version}`, '--preview']);
  assert.equal(preview.code, 0, preview.stdout + preview.stderr);
  const warnings = [
    { code: 'stylesheet-drift', screens: ['list'], selectors: [{ screen: 'list', selectors: ['.list'] }] },
    { code: 'draw-file-unread', files: ['.draw/forgotten.css', '.draw/stray.html'] },
  ];
  assert.deepEqual(preview.json.warnings, warnings, 'only the carried screen that uses the changed rule is named');
  const finished = turn(where, 'finish', [`--version=${started.json.version}`]);
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  assert.deepEqual(finished.json.warnings, warnings);
  assert.equal(fs.existsSync(path.join(dir, '.draw')), false, 'the unread files go with .draw/');
  assert.equal(pageStyles(path.join(dir, 'list.html')), '.list { margin: 1rem; }', 'a carried page takes the version stylesheet');
  assert.deepEqual([finished.json.changed, finished.json.restyled], [['more'], ['list']], 'restyled, never changed');
});

test('a turn that changes only style.css sends no screen: every carried screen the change reaches is restyled, never changed, and its picture is taken again', t => {
  const where = project(t);
  wholeTurn(where, { screens: [
    { slug: 'list', title: 'List', html: '<ul class="list">l</ul>', css: '.list { margin: 0; }' },
    { slug: 'form', title: 'Form', html: '<form class="form">f</form>', css: '.form { display: grid; }' },
  ] });
  const started = turn(where, 'begin');
  const dir = started.json.version_dir;
  writeDrawing(dir, { style: '.list { margin: 0; border-radius: 0; }\n.form { display: grid; }' });
  const preview = turn(where, 'finish', [`--version=${started.json.version}`, '--preview']);
  assert.equal(preview.code, 0, preview.stdout + preview.stderr);
  assert.deepEqual(preview.json.warnings, [{ code: 'stylesheet-drift', screens: ['list'], selectors: [{ screen: 'list', selectors: ['.list'] }] }], 'the preview names the screens the change reaches');
  const finished = turn(where, 'finish', [`--version=${started.json.version}`]);
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  assert.deepEqual([finished.json.screens, finished.json.changed, finished.json.restyled], [['list', 'form'], [], ['list']]);
  assert.equal(pageStyles(path.join(dir, 'list.html')), '.list { margin: 0; border-radius: 0; }', 'the carried page holds the new rule');
  assert.equal(pageStyles(path.join(dir, 'form.html')), '.form { display: grid; }', 'a screen the change does not reach keeps its styles');
  const manifest = readJson(path.join(dir, 'manifest.json'));
  assert.deepEqual(manifest.screens.map(screen => [screen.slug, screen.changed, screen.restyled ?? false]), [['list', false, true], ['form', false, false]]);
  const entry = readJson(path.join(where.versions, 'index.json')).versions.at(-1);
  assert.deepEqual([entry.changed, entry.restyled], [[], ['list']]);
  // The pictures: the restyled screen's is taken again, the unchanged one's copied from the version built on.
  const v1 = path.join(where.versions, 'v001', 'captures');
  fs.mkdirSync(v1, { recursive: true });
  for (const slug of ['list', 'form']) fs.writeFileSync(path.join(v1, `${slug}-1280.png`), 'png');
  const plan = turn(where, 'capture', [`--version=${started.json.version}`, '--plan']);
  assert.equal(plan.code, 0, plan.stdout + plan.stderr);
  assert.deepEqual(plan.json.copied.map(each => each.slug), ['form']);
  assert.deepEqual(plan.json.take.map(each => each.slug), ['list']);
});

test('a stylesheet change that reaches a sent screen marks it changed', t => {
  const where = project(t);
  const screens = css => [{ slug: 'a', title: 'A', html: '<p class="a">a</p>', css }];
  wholeTurn(where, { screens: screens('.a { color: red; }') });
  assert.deepEqual(wholeTurn(where, { screens: screens('.a { color: red; }') }).changed, [], 'the same markup and the same rules');
  assert.deepEqual(wholeTurn(where, { screens: screens('.a { color: red; }\n.unused { x: 1; }') }).changed, [], 'a rule the screen cannot use changes nothing');
  assert.deepEqual(wholeTurn(where, { screens: screens('.a { color: blue; }') }).changed, ['a']);
});

test('finish warns style-override of a group stylesheet rule that redefines a key style.css defines, naming the group and the selector', t => {
  const where = project(t);
  const started = turn(where, 'begin');
  const dir = started.json.version_dir;
  writeDrawing(dir, {
    groups: {
      inbox: [{ slug: 'inbox', title: 'Inbox' }],
      settings: [{ slug: 'settings', title: 'Settings' }],
    },
    markup: { inbox: '<ul class="list"><li class="row">a</li></ul>', settings: '<form class="form"><i class="toggle">t</i></form>' },
    additions: {
      inbox: '.row { color: blue; }\n.badge { color: red; }\n@media (max-width: 600px) { .list { margin: 0; } }',
      settings: '.toggle { display: block; }',
    },
    style: '.list { margin: 1rem; }\n.row { padding: 0; }\n.form { display: grid; }\n@media (max-width: 600px) { .list { margin: 2px; } }',
  });
  const warnings = [{ code: 'style-override', overrides: [
    { group: 'inbox', selector: '.row' },
    { group: 'inbox', selector: '@media (max-width: 600px) .list' },
  ] }];
  const preview = turn(where, 'finish', ['--version=v001', '--preview']);
  assert.equal(preview.code, 0, preview.stdout + preview.stderr);
  assert.deepEqual(preview.json.warnings, warnings, 'a new class of a group\'s own is no override');
  const finished = turn(where, 'finish', ['--version=v001']);
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  assert.deepEqual(finished.json.warnings, warnings, 'printed on publishing too');
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'), /style-override/, 'never recorded');
  assert.doesNotMatch(fs.readFileSync(path.join(where.versions, 'index.json'), 'utf8'), /style-override/);
});

test('publishing an ascii, written or prototype version removes the style.css begin seeded, and .draw/', async t => {
  const seeded = () => {
    const where = project(t);
    wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html: '<p class="a">a</p>', css: '.a { x: 1; }' }] });
    const started = turn(where, 'begin');
    assert.equal(started.json.stylesheet_seed, 'style.css');
    return { where, started: started.json };
  };
  await t.test('ascii', () => {
    const { where, started } = seeded();
    fs.writeFileSync(path.join(started.version_dir, 'ascii-mockups.md'), '# Mockups\n');
    writeMockupInput(started.version_dir, { format: 'ascii', screens: [{ slug: 'a', title: 'A' }] });
    assert.equal(turn(where, 'finish', [`--version=${started.version}`]).code, 0);
    assert.deepEqual(tree(started.version_dir), ['ascii-mockups.md', 'manifest.json']);
    assert.equal(fs.existsSync(started.draw_dir), false);
  });
  await t.test('written', () => {
    const { where, started } = seeded();
    fs.writeFileSync(path.join(started.version_dir, 'scope.md'), '# Scope\n## In scope\n- One\n');
    writeMockupInput(started.version_dir, { format: 'scope' });
    assert.equal(turn(where, 'finish', [`--version=${started.version}`]).code, 0);
    assert.deepEqual(tree(started.version_dir), ['index.html', 'manifest.json', 'scope.md']);
    assert.equal(fs.existsSync(started.draw_dir), false);
  });
  await t.test('prototype', () => {
    const { where, started } = seeded();
    fs.copyFileSync(path.join(ROOT, 'tests/fixtures/mockup-studio/prototype.html'), path.join(started.version_dir, 'prototype.html'));
    assert.equal(run(path.join(ROOT, 'plugins/maister/skills/mockup-studio/scripts/frames.mjs'), ['export', `--version-dir=${started.version_dir}`]).code, 0);
    writeMockupInput(started.version_dir, { fidelity: 'prototype' });
    const finished = turn(where, 'finish', [`--version=${started.version}`]);
    assert.equal(finished.code, 0, finished.stdout + finished.stderr);
    assert.equal(fs.existsSync(path.join(started.version_dir, 'style.css')), false);
    assert.equal(fs.existsSync(started.draw_dir), false);
  });
});

test('a begin called again in one turn leaves no empty version folder once the turn publishes, and a folder another turn drew in stays', t => {
  const where = project(t);
  wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html: '<p class="a">a</p>', css: '.a { x: 1; }' }] });
  const abandoned = turn(where, 'begin');
  assert.equal(abandoned.json.version, 'v002');
  const drawing = turn(where, 'begin');
  assert.equal(drawing.json.version, 'v003');
  fs.writeFileSync(path.join(drawing.json.version_dir, '.draw', 'other.html'), '<p>another turn</p>');
  const finished = wholeTurn(where, { screens: [{ slug: 'b', title: 'B', html: '<p>b</p>' }] });
  assert.equal(finished.version, 'v004');
  assert.equal(fs.existsSync(path.join(where.versions, 'v002')), false, 'the untouched folder is removed');
  assert.equal(fs.existsSync(path.join(where.versions, 'v003', '.draw', 'other.html')), true, 'a folder holding work stays');
  assert.deepEqual(readJson(path.join(where.versions, 'index.json')).versions.map(each => each.version), ['v001', 'v004']);
});

// A clickable version: a prototype turn linked to one option of one version
// through `clickable` in its `.turn.json`.

const DIRECTIONS = [{ id: 'direction', title: 'Direction', options: [
  { id: 'calm', title: 'Calm', screens: ['calm-inbox', 'calm-settings'] },
  { id: 'bold', title: 'Bold', screens: ['bold-inbox'] },
] }];

/** v001: a version of two directions drawn whole, one of two screens and one of one. */
function directionsVersion(where) {
  return wholeTurn(where, {
    areas: DIRECTIONS,
    screens: [
      { slug: 'calm-inbox', title: 'Inbox', html: '<p>calm inbox</p>' },
      { slug: 'calm-settings', title: 'Settings', html: '<p>calm settings</p>' },
      { slug: 'bold-inbox', title: 'Inbox', html: '<p>bold inbox</p>' },
    ],
  });
}

/** Begin a prototype turn with its page and frames in place, write `body` as its input, and finish it. */
function prototypeTurn(where, body) {
  const started = turn(where, 'begin');
  assert.equal(started.code, 0, started.stdout + started.stderr);
  const dir = started.json.version_dir;
  fs.copyFileSync(path.join(ROOT, 'tests/fixtures/mockup-studio/prototype.html'), path.join(dir, 'prototype.html'));
  const frames = run(path.join(ROOT, 'plugins/maister/skills/mockup-studio/scripts/frames.mjs'), ['export', `--version-dir=${dir}`]);
  assert.equal(frames.code, 0, frames.stdout + frames.stderr);
  writeMockupInput(dir, { fidelity: 'prototype', ...body });
  return { started: started.json, finished: turn(where, 'finish', [`--version=${started.json.version}`]) };
}

test('a clickable turn links its version to one option of the version it builds on, in the manifest and the index entry', t => {
  const where = project(t);
  directionsVersion(where);
  const flatBefore = tree(where.out).filter(file => !file.startsWith('versions/') && !file.startsWith('viewer'));
  const { started, finished } = prototypeTurn(where, { against: 'v001', clickable: 'direction/calm' });
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  const link = { version: 'v001', area: 'direction', option: 'calm' };
  const manifest = readJson(path.join(started.version_dir, 'manifest.json'));
  assert.deepEqual(manifest.clickable, link);
  assert.deepEqual(departures(manifest, { type: 'object', keys: MANIFEST_KEYS }, 'manifest'), []);
  const index = readJson(path.join(where.versions, 'index.json'));
  assert.deepEqual(index.versions.map(each => [each.version, each.clickable ?? null]), [['v001', null], ['v002', link]]);
  assert.deepEqual(departures(index, { type: 'object', keys: VERSIONS_INDEX_KEYS }, 'index'), []);
  assert.equal(index.latest, 'v001', 'a clickable version never moves latest');
  // The flat view is the directions version's, untouched: no scene page lands beside it.
  assert.deepEqual(tree(where.out).filter(file => !file.startsWith('versions/') && !file.startsWith('viewer')), flatBefore);
  assert.equal(fs.existsSync(path.join(where.out, 'order-summary.html')), false);
  assert.equal(readJson(path.join(where.out, '.mockups.json')).latestId, 'calm-inbox');
  // The next turn builds on the directions version, not on the clickable one.
  const next = turn(where, 'begin');
  assert.equal(next.json.against, 'v001');
});

test('a clickable turn keeps its direction\'s phone screens linked and pictured at a phone\'s width, and the groups of the version it links to', t => {
  const where = project(t);
  // The scenes of the prototype fixture, as one direction's screens, each with its phone screen.
  const page = path.join(ROOT, 'tests/fixtures/mockup-studio/prototype.html');
  const slugs = [...fs.readFileSync(page, 'utf8').matchAll(/\bid: '([a-z-]+)',\s*title:/g)].map(match => match[1]);
  assert.ok(slugs.length > 0, 'the fixture has scenes');
  const areas = [{ id: 'direction', title: 'Direction', options: [
    { id: 'calm', title: 'Calm', screens: slugs },
    { id: 'bold', title: 'Bold', screens: ['bold-inbox'] },
  ] }];
  wholeTurn(where, {
    areas,
    screens: [
      ...slugs.flatMap(slug => [
        { slug, title: slug, html: `<p>${slug}</p>`, existing: 'Orders', phone: `${slug}-phone` },
        { slug: `${slug}-phone`, title: `${slug} (phone)`, html: `<p>${slug}</p>`, existing: 'Orders' },
      ]),
      { slug: 'bold-inbox', title: 'Inbox', html: '<p>bold inbox</p>' },
    ],
  });
  const { started, finished } = prototypeTurn(where, { against: 'v001', clickable: 'direction/calm' });
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  const manifest = readJson(path.join(started.version_dir, 'manifest.json'));
  const screen = slug => manifest.screens.find(each => each.slug === slug);
  for (const slug of slugs) {
    assert.ok(screen(slug).live, `${slug} is a scene of the working page`);
    assert.equal(screen(slug).phone, `${slug}-phone`);
    assert.equal(screen(slug).existing, 'Orders');
    assert.deepEqual(screen(`${slug}-phone`).captures, [{ width: 390, file: `captures/${slug}-phone-390.png` }]);
    assert.deepEqual(screen(slug).captures.map(each => each.width), [1280]);
  }
  assert.deepEqual(manifest.areas, areas, 'the gallery groups the directions as the version beside it does');
  assert.deepEqual(departures(manifest, { type: 'object', keys: MANIFEST_KEYS }, 'manifest'), []);
});

test('a clickable turn marks a screen that differs in its styles alone restyled, one whose markup differs changed, and keeps each notes line and each option\'s line', t => {
  const where = project(t);
  // The screens the prototype fixture exports, read from a version of their own.
  const first = prototypeTurn(where, {});
  assert.equal(first.finished.code, 0, first.finished.stdout + first.finished.stderr);
  const slugs = first.finished.json.screens;
  assert.ok(slugs.length > 1, 'the fixture has two scenes or more');
  const areas = [{ id: 'direction', title: 'Direction', options: [{ id: 'calm', title: 'Calm', line: 'One list, read top to bottom.', screens: slugs }] }];
  // Made a drawn version of one direction: the first screen with other markup, the rest with other styles, each with a note.
  const at = path.join(first.started.version_dir, 'manifest.json');
  const drawn = readJson(at);
  drawn.areas = areas;
  for (const screen of drawn.screens) {
    delete screen.live;
    screen.notes = `What ${screen.slug} shows.`;
    const page = path.join(first.started.version_dir, `${screen.slug}.html`);
    const text = fs.readFileSync(page, 'utf8');
    const frame = '</style>\n<div id="mockup-content">';
    assert.ok(text.includes(frame));
    fs.writeFileSync(page, screen.slug === slugs[0]
      ? text.replace(frame, `${frame}<p>Drawn by hand.</p>`)
      : text.replace(frame, `.button { color: #123456; }\n${frame}`));
  }
  fs.writeFileSync(at, JSON.stringify(drawn));
  const { started, finished } = prototypeTurn(where, { against: 'v001', clickable: 'direction/calm' });
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  assert.deepEqual([finished.json.changed, finished.json.restyled], [[slugs[0]], slugs.slice(1)]);
  const manifest = readJson(path.join(started.version_dir, 'manifest.json'));
  assert.deepEqual(manifest.screens.map(screen => [screen.slug, screen.changed, screen.restyled ?? false, screen.notes]),
    slugs.map((slug, n) => [slug, n === 0, n !== 0, `What ${slug} shows.`]));
  assert.deepEqual(manifest.areas, areas, 'the option keeps its line');
  assert.deepEqual(departures(manifest, { type: 'object', keys: MANIFEST_KEYS }, 'manifest'), []);
});

test('a clickable turn reads a screen by its content: other tags, classes and whitespace around the same text are restyled, other text changed', t => {
  const where = project(t);
  const first = prototypeTurn(where, {});
  assert.equal(first.finished.code, 0, first.finished.stdout + first.finished.stderr);
  const slugs = first.finished.json.screens;
  assert.deepEqual(slugs, ['order-summary', 'empty-cart']);
  // A sketch of the direction, drawn by hand: the summary's markup is none of
  // the prototype's but its text is, the empty cart says something else.
  const drawnBy = {
    'order-summary': '<div class="card" style="padding: 2rem">\n  <h2 data-row="1">Desk   lamp</h2> <b>24.00</b>\n  <!-- a second row --><em>Notebook</em>&nbsp;6.50\n  <span class="coupon-tag">Code $&amp; applied</span><strong>Total</strong>\n</div>',
    'empty-cart': '<div class="card"><p>Your basket is empty.</p></div>',
  };
  const at = path.join(first.started.version_dir, 'manifest.json');
  const drawn = readJson(at);
  drawn.areas = [{ id: 'direction', title: 'Direction', options: [{ id: 'calm', title: 'Calm', screens: slugs }] }];
  for (const screen of drawn.screens) {
    delete screen.live;
    const page = path.join(first.started.version_dir, `${screen.slug}.html`);
    const text = fs.readFileSync(page, 'utf8');
    const open = '\n<div id="mockup-content">';
    const close = text.lastIndexOf('</div></main>');
    assert.ok(text.includes(open) && close > 0);
    fs.writeFileSync(page, `${text.slice(0, text.indexOf(open) + open.length)}${drawnBy[screen.slug]}${text.slice(close)}`);
  }
  fs.writeFileSync(at, JSON.stringify(drawn));
  const { started, finished } = prototypeTurn(where, { against: 'v001', clickable: 'direction/calm' });
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  assert.deepEqual([finished.json.changed, finished.json.restyled], [['empty-cart'], ['order-summary']]);
  const manifest = readJson(path.join(started.version_dir, 'manifest.json'));
  assert.deepEqual(manifest.screens.map(screen => [screen.slug, screen.changed, screen.restyled ?? false]), [['order-summary', false, true], ['empty-cart', true, false]]);
});

test('an option sent with no line takes the one the version built on holds for it', t => {
  const where = project(t);
  const screens = [{ slug: 'calm-inbox', title: 'Inbox', html: '<p>calm inbox</p>' }];
  const option = extra => [{ id: 'direction', title: 'Direction', options: [{ id: 'calm', title: 'Calm', ...extra, screens: ['calm-inbox'] }] }];
  wholeTurn(where, { areas: option({ line: ' One list,\n read top to bottom. ' }), screens });
  wholeTurn(where, { against: 'v001', areas: option({}), screens });
  for (const version of ['v001', 'v002']) {
    assert.equal(readJson(path.join(where.versions, version, 'manifest.json')).areas[0].options[0].line, 'One list, read top to bottom.', version);
  }
});

test('a clickable turn is refused, naming the fix, without prototype fidelity, without against, or naming no option of against', async t => {
  for (const [name, body, wanted] of [
    ['a sketch', { fidelity: 'sketch', against: 'v001', clickable: 'direction/calm', screens: [{ slug: 'calm-inbox', title: 'Inbox', html: '<p>x</p>' }] }, /clickable.*prototype/],
    ['no against', { clickable: 'direction/calm' }, /clickable.*against/],
    ['an unknown option', { against: 'v001', clickable: 'direction/loud' }, /clickable.*direction\/loud.*v001/],
    ['an unknown area', { against: 'v001', clickable: 'layout/calm' }, /clickable.*layout\/calm.*v001/],
    ['no area and option', { against: 'v001', clickable: 'calm' }, /clickable.*<area id>\/<option id>/],
  ]) {
    await t.test(name, () => {
      const where = project(t);
      directionsVersion(where);
      const attempt = body.fidelity === 'sketch'
        ? (() => {
          const started = turn(where, 'begin');
          writeMockupInput(started.json.version_dir, body);
          return { finished: turn(where, 'finish', [`--version=${started.json.version}`]) };
        })()
        : prototypeTurn(where, body);
      const { finished } = attempt;
      assert.equal(finished.code, 1, finished.stdout + finished.stderr);
      assert.equal(finished.json.code, 'turn-file-malformed');
      assert.match(finished.json.message, wanted);
      assert.deepEqual(readJson(path.join(where.versions, 'index.json')).versions.map(each => each.version), ['v001'], 'nothing was published');
    });
  }
});

test('begin builds on the latest version with no clickable link when none is named', t => {
  const where = project(t);
  directionsVersion(where);
  const { finished } = prototypeTurn(where, { against: 'v001', clickable: 'direction/bold' });
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  // An index whose latest names the clickable version (written by hand) still gives the directions version.
  const indexFile = path.join(where.versions, 'index.json');
  fs.writeFileSync(indexFile, JSON.stringify({ ...readJson(indexFile), latest: 'v002' }, null, 2));
  const next = turn(where, 'begin');
  assert.equal(next.code, 0, next.stdout + next.stderr);
  assert.equal(next.json.against, 'v001');
  assert.equal(turn(where, 'begin', ['--against=v002']).json.against, 'v002', 'a named version is taken as named');
  // So does one with no latest at all.
  const { latest, ...without } = readJson(indexFile);
  fs.writeFileSync(indexFile, JSON.stringify(without, null, 2));
  const unnamed = turn(where, 'begin');
  assert.equal(unnamed.code, 0, unnamed.stdout + unnamed.stderr);
  assert.equal(unnamed.json.against, 'v001');
  // `finish` takes the same default for an input that names no version to build on.
  writeMockupInput(unnamed.json.version_dir, { screens: [{ slug: 'calm-inbox', title: 'Inbox', html: '<p>calmer</p>' }] });
  const published = turn(where, 'finish', [`--version=${unnamed.json.version}`]);
  assert.equal(published.code, 0, published.stdout + published.stderr);
  assert.equal(published.json.against, 'v001');
});

test('a turn that only drops and carries publishes a version with nothing drawn', t => {
  const where = project(t);
  directionsVersion(where);
  const finished = wholeTurn(where, { screens: [], drop: ['bold-inbox'] });
  assert.equal(finished.version, 'v002');
  assert.deepEqual(finished.screens, ['calm-inbox', 'calm-settings']);
  assert.deepEqual(finished.changed, []);
  assert.equal(readJson(path.join(where.versions, 'index.json')).latest, 'v002');
});
