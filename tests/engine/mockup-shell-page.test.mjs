import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

// The mockup studio's shell page: one self-contained file copied to a mockups
// folder's root, which reads `viewer-data.js` beside it. Its behaviour is held
// here through the named top-level functions of its script, lifted into
// `node:vm` as the dashboard's tests lift theirs; how it looks is checked
// against the final screens by eye.

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// A Windows checkout may give the page CRLF line ends; the slicing below looks for LF.
const html = fs.readFileSync(path.join(REPO, 'plugins/maister/skills/mockup-studio/assets/shell.html'), 'utf8').replace(/\r\n/g, '\n');

/** A top-level function of the page's script, by name. */
function lift(name) {
  const start = html.indexOf(`\nfunction ${name}(`);
  assert.ok(start >= 0, `the page defines ${name}`);
  return html.slice(start + 1, html.indexOf('\n}\n', start) + 3);
}

/** A top-level `const` of the page's script, by name, up to the end of its statement. */
function constant(name) {
  const start = html.indexOf(`\nconst ${name} =`);
  assert.ok(start >= 0, `the page defines ${name}`);
  return html.slice(start + 1, html.indexOf(';\n', start) + 2);
}

const PURE = ['plural', 'formatLabel', 'latestEntry', 'drawable', 'screensOf', 'phoneScreen', 'buildList', 'navRows', 'findRow',
  'readPlace', 'writePlace', 'filterList', 'changedCount', 'framedAddress', 'fitScale', 'sizeLine', 'summaryLine', 'stepRow',
  'startBands', 'pageTitle', 'noMatch'];

/** The page's pure functions, run in a context of their own with no document. */
function shell() {
  const context = vm.createContext({});
  const source = [constant('WIDTHS'), ...PURE.map(lift), `this.api = { ${PURE.join(', ')} };`].join('\n');
  vm.runInContext(source, context);
  // Values made inside the context have its own prototypes; compare them as plain data.
  return Object.fromEntries(PURE.map(name => [name, (...args) => {
    const out = context.api[name](...args);
    return out === undefined ? out : JSON.parse(JSON.stringify(out));
  }]));
}

const screen = (slug, title, extra = {}) => ({ slug, title, changed: false, page: `${slug}.html`, captures: [{ width: 1280, file: `captures/${slug}-1280.png` }], ...extra });

/** A version drawn with areas: two areas, an option of two screens, a paired and an unpaired phone, a scene and a screen in no option. */
function grouped() {
  return {
    version: 'v003', created: '2026-12-01T10:00:00Z', note: 'Inbox and empty state', parent: 'v002', format: 'html', changed: 2, readable: true,
    missing_pages: ['empty-checklist'], prototype_missing: false, kept_bases: [], new_screens: ['empty-checklist'],
    manifest: {
      version: 'v003', format: 'html', fidelity: 'sketch',
      areas: [
        { id: 'inbox-layout', title: 'Inbox layout', options: [
          { id: 'two-panes', title: 'Two panes', screens: ['inbox-two-panes'] },
          { id: 'single-list', title: 'Single list', screens: ['inbox-single', 'inbox-single-open'] },
        ] },
        { id: 'empty-state', title: 'Empty state', options: [
          { id: 'checklist', title: 'Checklist', screens: ['empty-checklist'] },
        ] },
      ],
      screens: [
        screen('inbox-two-panes', 'Two panes', { changed: true, phone: 'inbox-two-panes-phone', notes: 'The list on the left.' }),
        screen('inbox-two-panes-phone', 'Two panes on a phone', { captures: [{ width: 390, file: 'captures/inbox-two-panes-phone-390.png' }] }),
        screen('inbox-single', 'Single list'),
        screen('inbox-single-open', 'Single list, a message open'),
        screen('empty-checklist', 'Checklist', { changed: true }),
        screen('settings', 'Settings', { captures: undefined }),
        screen('flow-start', 'Start of the flow', { live: 'prototype.html#start' }),
        screen('loose-phone', 'Loose phone screen'),
      ],
    },
  };
}

/** A version drawn before the change: no areas, no `page`, no `captures`. */
function older() {
  return {
    version: 'v002', created: '2026-11-20T10:00:00Z', note: 'First draw', parent: null, format: 'html', changed: 1, readable: true,
    missing_pages: [], prototype_missing: false, kept_bases: [], new_screens: [],
    manifest: {
      version: 'v002', format: 'html', fidelity: 'sketch',
      screens: [
        { slug: 'who', title: 'Who this is for', changed: false },
        { slug: 'list-filter', title: 'List with a filter', changed: true, phone: 'list-filter-phone' },
        { slug: 'list-filter-phone', title: 'List with a filter on a phone', changed: false },
        { slug: 'summary', title: 'Summary', changed: false },
      ],
    },
  };
}

function data() {
  return { written: '2026-12-01T10:00:00Z', latest: 'v003', versions: [
    older(),
    { version: 'v001', created: '2026-11-10T10:00:00Z', note: 'Sketch', parent: null, format: 'ascii', changed: 0, readable: true, document: 'versions/v001/ascii-mockups.md' },
    grouped(),
  ] };
}

test('the address fragment: read by position with its fall-backs, and written back', () => {
  const { readPlace, writePlace } = shell();
  const all = data();
  const place = (version, screen = null, phone = false, notes = false) => ({ version, screen, phone, notes });
  assert.deepEqual(readPlace('', all), place('v003'), 'an empty fragment opens the latest start view');
  assert.deepEqual(readPlace('#v009/inbox-single', all), place('v003'), 'an unknown version opens the latest start view');
  assert.deepEqual(readPlace('#v002', all), place('v002'));
  assert.deepEqual(readPlace('#v003/nowhere/phone', all), place('v003'), 'an unknown screen opens its start view');
  assert.deepEqual(readPlace('#v003/inbox-two-panes-phone', all), place('v003'), 'a paired phone version is no row of its own');
  assert.deepEqual(readPlace('#v003/inbox-two-panes/phone/notes', all), place('v003', 'inbox-two-panes', true, true));
  assert.deepEqual(readPlace('#v003/inbox-two-panes/notes', all), place('v003', 'inbox-two-panes', false, true));
  assert.deepEqual(readPlace('#v003/inbox-single/phone/extra', all), place('v003', 'inbox-single'), 'phone without a phone version is dropped; any other part ignored');
  assert.deepEqual(readPlace('#v003/notes', all), place('v003'), 'a second part is a screen, so `notes` there is an unknown screen');
  assert.deepEqual(readPlace('#v002/list-filter/phone', all), place('v002', 'list-filter', true));
  assert.equal(readPlace('', { versions: [] }), null);
  assert.equal(readPlace('#v001', undefined), null, 'no data file reads as no version');
  assert.equal(writePlace(place('v003')), '#v003');
  assert.equal(writePlace(place('v003', 'inbox-two-panes', true, true)), '#v003/inbox-two-panes/phone/notes');
  assert.equal(writePlace(place('v003', 'inbox-two-panes', false, true)), '#v003/inbox-two-panes/notes');
  assert.equal(writePlace(place('v003', null, true, true)), '#v003', 'phone and notes go with a screen only');
  // Without a latest the last version in the index is the one opened.
  assert.deepEqual(readPlace('', { latest: null, versions: [older()] }), place('v002'));
});

test('the list: areas as headings, an option of several screens indented, phones on their screen, scenes, "Other screens" and "Screens"', () => {
  const { buildList, navRows } = shell();
  const list = buildList(grouped());
  assert.deepEqual(list.map(group => [group.title, group.kind]), [['Inbox layout', 'area'], ['Empty state', 'area'], ['Other screens', 'other']]);
  const [inbox, empty, other] = list;
  assert.deepEqual(inbox.rows.map(row => [row.slug, row.title, row.changed]), [['inbox-two-panes', 'Two panes', true], ['inbox-single', 'Single list', false]]);
  assert.deepEqual(inbox.rows[0].crumb, ['Inbox layout', 'Two panes']);
  assert.equal(inbox.rows[0].phone, 'inbox-two-panes-phone');
  const several = inbox.rows[1];
  assert.deepEqual(several.children.map(row => [row.slug, row.title, row.crumb]), [
    ['inbox-single', 'Single list', ['Inbox layout', 'Single list', 'Single list']],
    ['inbox-single-open', 'Single list, a message open', ['Inbox layout', 'Single list', 'Single list, a message open']],
  ]);
  assert.deepEqual(empty.rows.map(row => [row.slug, row.changed]), [['empty-checklist', true]], 'a new screen is changed');
  // The paired phone is no row; the unpaired one is; the scene carries its mark.
  assert.deepEqual(other.rows.map(row => [row.slug, row.scene, row.crumb]), [
    ['settings', false, ['Settings']], ['flow-start', true, ['Start of the flow']], ['loose-phone', false, ['Loose phone screen']],
  ]);
  assert.deepEqual(navRows(list).map(row => row.slug), ['inbox-two-panes', 'inbox-single', 'inbox-single-open', 'empty-checklist', 'settings', 'flow-start', 'loose-phone']);
  const flat = buildList(older());
  assert.deepEqual(flat.map(group => [group.title, group.kind]), [['Screens', 'screens']]);
  assert.deepEqual(flat[0].rows.map(row => [row.slug, row.crumb, row.changed]), [['who', ['Who this is for'], false], ['list-filter', ['List with a filter'], true], ['summary', ['Summary'], false]]);
  assert.deepEqual(buildList({ version: 'v001', format: 'ascii', readable: true }), [], 'another format draws no list');
  assert.deepEqual(buildList({ version: 'v004', format: 'html', readable: false }), [], 'an unreadable version draws no list');
});

test('the filter: title, option and area; the Changed filter and its count; no match', () => {
  const { buildList, filterList, navRows, noMatch } = shell();
  const list = buildList(grouped());
  const slugs = result => navRows(result.groups).map(row => row.slug);
  assert.equal(filterList(list, '', false).count, 2);
  assert.deepEqual(slugs(filterList(list, 'open', false)), ['inbox-single-open'], 'a screen title');
  assert.deepEqual(slugs(filterList(list, 'single LIST', false)), ['inbox-single', 'inbox-single-open'], 'an option, any case');
  assert.deepEqual(slugs(filterList(list, 'empty', false)), ['empty-checklist'], 'an area');
  assert.deepEqual(filterList(list, 'empty', false).groups.map(group => group.title), ['Empty state'], 'a heading with no row left goes');
  const changed = filterList(list, '', true);
  assert.deepEqual(slugs(changed), ['inbox-two-panes', 'empty-checklist']);
  assert.equal(changed.count, 2);
  assert.deepEqual(slugs(filterList(list, 'two', true)), ['inbox-two-panes']);
  const none = filterList(list, 'zebra', false);
  assert.deepEqual(none.groups, []);
  assert.equal(none.empty, true);
  assert.equal(filterList(list, '', false).empty, false);
  assert.equal(noMatch('zebra'), 'No screen matches “zebra”.');
});

test('the framed address: the page or the older page at its anchor, scripts off, the phone side, the missing page; the fit never above 1', () => {
  const { framedAddress, fitScale, sizeLine } = shell();
  assert.deepEqual(framedAddress(grouped(), 'inbox-two-panes', {}), { slug: 'inbox-two-panes', src: 'versions/v003/inbox-two-panes.html', scripts: false, missing: false, width: 1280 });
  assert.deepEqual(framedAddress(grouped(), 'inbox-two-panes', { phone: true }), { slug: 'inbox-two-panes-phone', src: 'versions/v003/inbox-two-panes-phone.html', scripts: false, missing: false, width: 390 });
  assert.deepEqual(framedAddress(grouped(), 'inbox-single', { phone: true }).slug, 'inbox-single', 'no phone version: the desktop page');
  assert.equal(framedAddress(grouped(), 'empty-checklist', {}).missing, true);
  assert.equal(framedAddress(grouped(), 'flow-start', {}).src, 'versions/v003/flow-start.html', 'a scene is framed as its still page');
  assert.equal(framedAddress(grouped(), 'flow-start', {}).scripts, false);
  assert.deepEqual(framedAddress(older(), 'list-filter', {}), { slug: 'list-filter', src: 'versions/v002/list-filter.html#mockup-container', scripts: false, missing: false, width: 1280 });
  assert.equal(framedAddress(older(), 'list-filter', { phone: true }).src, 'versions/v002/list-filter-phone.html#mockup-container');
  assert.equal(framedAddress(grouped(), 'nowhere', {}), null);
  assert.equal(fitScale(1280, 640), 0.5);
  assert.equal(fitScale(390, 900), 1, 'never scaled up');
  assert.equal(fitScale(1280, 0), 1, 'no room measured yet is true size');
  assert.deepEqual([sizeLine(1280, true), sizeLine(390, true), sizeLine(1280, false), sizeLine(390, false)], ['1280, fitted', '390, fitted', '1280, 100%', '390, 100%']);
});

test('the start view: its summary with singulars, its bands and cards; the next and previous row for j and k', () => {
  const { buildList, summaryLine, startBands, stepRow, navRows, pageTitle } = shell();
  assert.equal(summaryLine(grouped(), buildList(grouped())), '2 areas · 3 options · 2 changed');
  assert.equal(summaryLine(older(), buildList(older())), '3 screens · 1 changed');
  const single = grouped();
  single.manifest.areas = [{ id: 'a', title: 'A', options: [{ id: 'o', title: 'O', screens: ['inbox-two-panes'] }] }];
  single.manifest.screens = single.manifest.screens.slice(0, 2);
  single.new_screens = [];
  assert.equal(summaryLine(single, buildList(single)), '1 area · 1 option · 1 changed');
  const one = older();
  one.manifest.screens = [one.manifest.screens[0]];
  assert.equal(summaryLine(one, buildList(one)), '1 screen · 0 changed');
  const bands = startBands(grouped(), buildList(grouped()));
  assert.deepEqual(bands.map(band => band.title), ['Inbox layout', 'Empty state', 'Other screens']);
  assert.deepEqual(bands[0].cards, [
    { slug: 'inbox-two-panes', title: 'Two panes', changed: true, notes: 'The list on the left.', picture: 'versions/v003/captures/inbox-two-panes-1280.png' },
    { slug: 'inbox-single', title: 'Single list', changed: false, notes: '', picture: 'versions/v003/captures/inbox-single-1280.png' },
  ]);
  assert.equal(bands[2].cards[0].picture, null, 'a screen that declares no picture is a plain card');
  const rows = navRows(buildList(grouped()));
  assert.equal(stepRow(rows, null, 1), 'inbox-two-panes', 'j from the start view opens the first row');
  assert.equal(stepRow(rows, null, -1), 'loose-phone', 'k from the start view opens the last row');
  assert.equal(stepRow(rows, 'inbox-single', 1), 'inbox-single-open');
  assert.equal(stepRow(rows, 'inbox-single', -1), 'inbox-two-panes');
  assert.equal(stepRow(rows, 'loose-phone', 1), 'loose-phone', 'the last row stays');
  assert.equal(stepRow(rows, 'inbox-two-panes', -1), 'inbox-two-panes', 'the first row stays');
  assert.equal(stepRow([], 'x', 1), null);
  assert.equal(pageTitle(null), 'Mockups');
  assert.equal(pageTitle('v003'), 'Mockups v003');
});

test('the page loads nothing but its data file, names no storage, no other product and no font to load', () => {
  const scripts = [...html.matchAll(/<script\b([^>]*)>/gi)].map(match => match[1].trim());
  assert.deepEqual(scripts.filter(attrs => /\bsrc\s*=/.test(attrs)), ['src="viewer-data.js"'], 'one script element loads the data file');
  const forbidden = [
    ['a link element', /<link\b/i],
    ['an object', /<object\b/i],
    ['an embed', /<embed\b/i],
    ['an @import', /@import/i],
    ['a font face', /@font-face/i],
    ['a url( in a style', /url\s*\(/i],
    ['an absolute address', /https?:\/\//i],
    ['a protocol-relative address', /(?:src|href|srcset|poster)\s*=\s*["']?\/\//i],
    ['a srcset', /srcset/i],
    ['local storage', /localStorage/],
    ['session storage', /sessionStorage/],
    ['IndexedDB', /indexedDB/i],
    ['a cookie', /document\.cookie/],
    ['the cache store', /\bcaches\./],
    ['a service worker', /serviceWorker/],
    ['a web database', /openDatabase/],
    ['a font named after a product', /\bInter\b/],
    ['another product', /\bHQ\b|cockpit|Claude|Anthropic/i],
  ];
  for (const [name, pattern] of forbidden) assert.doesNotMatch(html, pattern, name);
  assert.match(html, /font-family:\s*system-ui,/, 'the system font stack');
});

test('the token set: every token with its light value at the root and its dark value under the dark attribute', () => {
  const block = selector => {
    const start = html.indexOf(`${selector} {`);
    assert.ok(start >= 0, `the page holds ${selector}`);
    return html.slice(start, html.indexOf('}', start));
  };
  const light = block(':root');
  const dark = block(':root[data-theme="dark"]');
  const tokens = {
    '--bg': ['#fbfaff', '#131118'], '--surface': ['#ffffff', '#1b1823'], '--surface-2': ['#f3f0fa', '#25212f'],
    '--surface-hover': ['#fcfbff', '#211d2a'], '--border': ['#e6e1f2', '#342e42'], '--text': ['#24212c', '#ece9f3'],
    '--dim': ['#645e73', '#a9a2b9'], '--faint': ['#8e879e', '#7b748c'], '--accent': ['#7036d6', '#a98df5'],
    '--accent-soft': ['#efe8fc', '#2c2348'], '--on-accent': ['#fbfaff', '#131118'],
    '--ok': ['#0f7a37', '#5fd08a'], '--ok-soft': ['#ecfdf3', '#12291c'], '--warn': ['#805818', '#e0b45c'], '--warn-soft': ['#fbf3df', '#2e2410'],
    '--crit': ['#934638', '#f0998a'], '--crit-soft': ['#fbede9', '#34191a'], '--info': ['#2563eb', '#7aa7f7'], '--info-soft': ['#eff6ff', '#17233b'],
    '--stage': ['#ececee', '#0c0c0e'],
    '--shadow-raised': ['0 1px 2px rgba(16,24,40,.05), 0 1px 3px rgba(16,24,40,.06)', '0 1px 2px rgba(0,0,0,.5), 0 1px 3px rgba(0,0,0,.4)'],
    '--shadow-deep': ['0 12px 32px -6px rgba(36,33,44,.16), 0 2px 6px rgba(36,33,44,.06)', '0 12px 32px -6px rgba(0,0,0,.6), 0 2px 6px rgba(0,0,0,.4)'],
  };
  for (const [token, [lightValue, darkValue]] of Object.entries(tokens)) {
    assert.ok(light.includes(`${token}: ${lightValue};`), `${token} light`);
    assert.ok(dark.includes(`${token}: ${darkValue};`), `${token} dark`);
  }
  for (const short of ['--s2', '--hover', '--soft', '--shadow', '--pop']) assert.doesNotMatch(html, new RegExp(`${short}[:)]`), `no short name ${short}`);
  // The switch sets one attribute on the root; the system's setting decides until it is used.
  assert.match(html, /prefers-color-scheme: dark/);
  assert.match(html, /prefers-reduced-motion: reduce/);
});

test('the words of the list, the start view and one screen are in the page', () => {
  const words = [
    '<title>Mockups</title>',
    'This page needs scripts. Each version lists its screens at versions/vNNN/index.html.',
    'No versions in this folder yet.',
    'Filter', 'Changed', "'Screens'", "'Other screens'", 'Clear filter',
    '</kbd> fold', '</kbd> move', '</kbd> keys',
    'Not pictured yet', 'Desktop', 'Phone', 'Fit', '100%', 'Compare', 'Notes', 'Light or dark', 'Show the list',
    "This screen's page is missing from the version folder.",
    'This version cannot be read.', "'ASCII'", "'Written scope'",
  ];
  for (const each of words) assert.ok(html.includes(each), each);
});
