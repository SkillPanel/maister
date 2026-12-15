import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ROOT, run } from '../helpers.mjs';
import { MANIFEST_KEYS, TURN_FILE, TURN_INPUTS, VERSIONS_INDEX_KEYS, departures } from '../../plugins/maister/skills/mockup-studio/scripts/lib/shapes.mjs';
import { writeMockupInput } from '../mockup-input.mjs';

// The keys a version's manifest gains for a viewer that reads the manifest
// first: `areas` and `reuse` on a version, `page`, `notes` and `captures` on a
// screen. Each turn runs the real `turn.mjs` as a child process on a scratch
// project, the way the skill runs it.

const TURN = path.join(ROOT, 'plugins/maister/skills/mockup-studio/scripts/turn.mjs');

function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-manifest-keys-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const task = path.join(root, '.maister', 'tasks', 'development', '2026-01-01-task');
  fs.mkdirSync(task, { recursive: true });
  return { root, task, versions: path.join(task, 'analysis', 'mockups', 'versions') };
}

function turn(where, verbName, args = []) {
  const result = run(TURN, [verbName, `--task-path=${where.task}`, ...args], undefined, {}, where.root);
  let json = null;
  try {
    json = JSON.parse(result.stdout);
  } catch {
    // no JSON: asserted by the test
  }
  return { ...result, json };
}

/** Begin, write the input file (and the ASCII document for that format), finish; the finish run and the begin result. */
function attempt(where, body) {
  const started = turn(where, 'begin');
  assert.equal(started.code, 0, started.stdout + started.stderr);
  const dir = started.json.version_dir;
  if (body.format === 'ascii') fs.writeFileSync(path.join(dir, 'ascii-mockups.md'), '# Mockups\n');
  writeMockupInput(dir, body);
  return { started: started.json, finished: turn(where, 'finish', [`--version=${started.json.version}`]) };
}

function wholeTurn(where, body) {
  const { started, finished } = attempt(where, body);
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  return { started, manifest: manifestOf(where, started.version) };
}

const manifestOf = (where, version) => JSON.parse(fs.readFileSync(path.join(where.versions, version, 'manifest.json'), 'utf8'));
const conforms = manifest => assert.deepEqual(departures(manifest, { type: 'object', keys: MANIFEST_KEYS }, 'manifest'), []);
const screen = (slug, more = {}) => ({ slug, title: slug.toUpperCase(), html: `<main>${slug}</main>`, ...more });

test('every screen of an html version names its page and its picture, at a phone width when another screen names it, and an ascii version names neither', t => {
  const where = project(t);
  const { manifest } = wholeTurn(where, { screens: [screen('inbox', { phone: 'inbox-phone' }), screen('inbox-phone'), screen('settings')] });
  conforms(manifest);
  assert.deepEqual(manifest.screens.map(({ slug, page, captures }) => ({ slug, page, captures })), [
    { slug: 'inbox', page: 'inbox.html', captures: [{ width: 1280, file: 'captures/inbox-1280.png' }] },
    { slug: 'inbox-phone', page: 'inbox-phone.html', captures: [{ width: 390, file: 'captures/inbox-phone-390.png' }] },
    { slug: 'settings', page: 'settings.html', captures: [{ width: 1280, file: 'captures/settings-1280.png' }] },
  ]);
  assert.equal(fs.existsSync(path.join(where.versions, 'v001', 'captures')), false, 'the manifest names the pictures; no turn file makes them');

  // A manifest written before the keys existed still reads: the next turn builds on it.
  const older = manifestOf(where, 'v001');
  for (const each of older.screens) {
    delete each.page;
    delete each.captures;
  }
  fs.writeFileSync(path.join(where.versions, 'v001', 'manifest.json'), JSON.stringify(older));
  const next = wholeTurn(where, { screens: [screen('settings', { html: '<main>settings, redrawn</main>' })] });
  conforms(next.manifest);
  assert.deepEqual(next.manifest.screens.map(each => each.page), ['inbox.html', 'inbox-phone.html', 'settings.html'], 'the keys are worked out afresh for a carried screen');

  const ascii = wholeTurn(where, { format: 'ascii', screens: [{ slug: 'home', title: 'Home' }] });
  conforms(ascii.manifest);
  assert.equal(ascii.manifest.screens.some(each => Object.hasOwn(each, 'page') || Object.hasOwn(each, 'captures')), false);
});

test('a screen\'s notes are folded to one line, carried with an unchanged screen, replaced by a sent one, absent when empty, and printed by begin', t => {
  const where = project(t);
  const first = wholeTurn(where, {
    screens: [
      screen('inbox', { notes: '  Bulk actions sit\n  above the list.\t ' }),
      screen('settings', { notes: ' \n ' }),
      screen('profile', { notes: 'Avatar on the left.' }),
    ],
  });
  conforms(first.manifest);
  assert.deepEqual(first.manifest.screens.map(each => each.notes), ['Bulk actions sit above the list.', undefined, 'Avatar on the left.']);
  assert.equal(Object.hasOwn(first.manifest.screens[1], 'notes'), false, 'an empty notes line writes no key');

  const second = wholeTurn(where, { screens: [screen('profile', { html: '<main>profile, redrawn</main>' })] });
  assert.deepEqual(second.started.screens.map(each => each.notes), ['Bulk actions sit above the list.', undefined, 'Avatar on the left.'], 'begin prints each screen\'s notes line');
  assert.deepEqual(second.manifest.screens.map(each => [each.slug, each.notes]), [
    ['inbox', 'Bulk actions sit above the list.'],
    ['settings', undefined],
    ['profile', undefined],
  ], 'the carried screen keeps its line; the sent one states its own, here none');
});

test('reuse is the list the turn sent, else the one of the version built on whatever its format, and an empty list writes no key; begin prints what would be carried', t => {
  const where = project(t);
  const first = wholeTurn(where, { reuse: ['The list row is the shared table row.', 'Badges come from the status chip.'], screens: [screen('inbox')] });
  conforms(first.manifest);
  assert.deepEqual(first.manifest.reuse, ['The list row is the shared table row.', 'Badges come from the status chip.']);

  const carried = wholeTurn(where, { format: 'ascii', screens: [{ slug: 'home', title: 'Home' }] });
  assert.deepEqual(carried.started.reuse, first.manifest.reuse, 'begin prints the list the new version would carry');
  assert.deepEqual(carried.manifest.reuse, first.manifest.reuse, 'carried across a change of format');

  const replaced = wholeTurn(where, { format: 'ascii', reuse: ['Only the header is shared.'], screens: [] });
  assert.deepEqual(replaced.manifest.reuse, ['Only the header is shared.']);

  const emptied = wholeTurn(where, { format: 'ascii', reuse: [], screens: [] });
  assert.equal(Object.hasOwn(emptied.manifest, 'reuse'), false);
  assert.deepEqual(turn(where, 'begin').json.reuse, []);
});

const areas = [
  {
    id: 'inbox-layout',
    title: 'Inbox layout',
    options: [
      { id: 'list', title: 'One list', screens: ['inbox-layout-list'] },
      { id: 'split', title: 'Split view', screens: ['inbox-layout-split', 'inbox-layout-split-detail'] },
      { id: 'cards', title: 'Cards', screens: [] },
    ],
  },
  { id: 'filters', title: 'Filters', options: [{ id: 'chips', title: 'Chips', screens: [] }] },
];
const areaScreens = () => [
  screen('inbox-layout-list', { phone: 'inbox-layout-list-phone' }),
  screen('inbox-layout-list-phone'),
  screen('inbox-layout-split'),
  screen('inbox-layout-split-detail'),
];

test('areas are written as sent, an empty option and an empty area left out, and never carried to a version whose turn sent none', t => {
  const where = project(t);
  const first = wholeTurn(where, { areas, screens: areaScreens() });
  conforms(first.manifest);
  assert.deepEqual(first.manifest.areas, [{
    id: 'inbox-layout',
    title: 'Inbox layout',
    options: [
      { id: 'list', title: 'One list', screens: ['inbox-layout-list'] },
      { id: 'split', title: 'Split view', screens: ['inbox-layout-split', 'inbox-layout-split-detail'] },
    ],
  }]);

  const next = wholeTurn(where, { screens: [screen('inbox-layout-split', { html: '<main>split, redrawn</main>' })] });
  assert.equal(Object.hasOwn(next.manifest, 'areas'), false, 'areas are never carried');

  const empty = wholeTurn(where, { areas: [{ id: 'filters', title: 'Filters', options: [] }], screens: [] });
  assert.equal(Object.hasOwn(empty.manifest, 'areas'), false, 'a list that ends empty writes no key');
});

test('areas that name a screen the version lacks, a phone version, a screen twice, an id that is no slug or an id twice are refused as a malformed turn file', async t => {
  const option = (id, screens) => ({ id, title: id, screens });
  const area = (id, options) => ({ id, title: id, options });
  for (const [label, sent, wanted] of [
    ['an unknown screen', [area('inbox-layout', [option('list', ['inbox-layout-grid'])])], /"inbox-layout-grid".*holds inbox-layout-list, inbox-layout-list-phone, inbox-layout-split, inbox-layout-split-detail/],
    ['a phone version', [area('inbox-layout', [option('list', ['inbox-layout-list-phone'])])], /"inbox-layout-list-phone".*phone/],
    ['a screen twice in one option', [area('inbox-layout', [option('list', ['inbox-layout-list', 'inbox-layout-list'])])], /"inbox-layout-list".*twice/],
    ['a screen twice across options', [area('inbox-layout', [option('list', ['inbox-layout-list']), option('split', ['inbox-layout-list'])])], /"inbox-layout-list".*twice/],
    ['an area id that is no slug', [area('Inbox layout', [option('list', ['inbox-layout-list'])])], /"Inbox layout".*not a slug/],
    ['an option id that is no slug', [area('inbox-layout', [option('One list', ['inbox-layout-list'])])], /"One list".*not a slug/],
    ['an area id twice', [area('inbox-layout', [option('list', ['inbox-layout-list'])]), area('inbox-layout', [option('split', ['inbox-layout-split'])])], /"inbox-layout".*twice/],
    ['an option id twice in one area', [area('inbox-layout', [option('list', ['inbox-layout-list']), option('list', ['inbox-layout-split'])])], /"list".*twice/],
  ]) {
    await t.test(label, () => {
      const where = project(t);
      const { started, finished } = attempt(where, { areas: sent, screens: areaScreens() });
      assert.equal(finished.code, 1, finished.stdout + finished.stderr);
      assert.equal(finished.json.code, 'turn-file-malformed');
      assert.match(finished.json.message, wanted);
      assert.match(finished.json.message, /Nothing was written and the input file is kept/);
      assert.ok(fs.existsSync(path.join(started.version_dir, '.turn.json')), 'the input file is kept');
      assert.equal(fs.existsSync(path.join(where.versions, 'index.json')), false, 'nothing was published');
    });
  }
});

test('the version-level note stays the one line the turn sent, beside screens that carry notes of their own', t => {
  const where = project(t);
  const { manifest } = wholeTurn(where, { note: 'Inbox and empty state', screens: [screen('inbox', { notes: 'Bulk actions sit above the list.' }), screen('empty')] });
  conforms(manifest);
  assert.equal(manifest.note, 'Inbox and empty state', 'the version note is the sent text, not a screen\'s line');
  assert.deepEqual(manifest.screens.map(each => Object.hasOwn(each, 'note')), [false, false], 'a screen has notes, never a note');
  assert.equal(manifest.screens[0].notes, 'Bulk actions sit above the list.');
});

test('clickable is an optional key of the manifest, of an index entry and of the turn file, and an optional turn input', () => {
  const link = { type: 'object', required: false, keys: {
    version: { type: 'string', required: true }, area: { type: 'string', required: true }, option: { type: 'string', required: true },
  } };
  assert.deepEqual(MANIFEST_KEYS.clickable, link);
  assert.deepEqual(VERSIONS_INDEX_KEYS.versions.items.keys.clickable, link);
  assert.deepEqual(TURN_FILE.clickable, { type: 'string', required: false });
  assert.deepEqual(TURN_INPUTS.clickable, { type: 'string|null', input_type: 'string', required: false, maps_to: 'turn.clickable' });
  const entry = { version: 'v002', created: 'x', note: 'n', parent: 'v001', changed: [], clickable: { version: 'v001', area: 'direction', option: 'calm' } };
  assert.deepEqual(departures({ latest: 'v001', versions: [entry] }, { type: 'object', keys: VERSIONS_INDEX_KEYS }, 'index'), []);
  assert.notDeepEqual(departures({ latest: 'v001', versions: [{ ...entry, clickable: 'direction/calm' }] }, { type: 'object', keys: VERSIONS_INDEX_KEYS }, 'index'), [],
    'the index keeps the link as an object, never the turn file\'s string');
});
