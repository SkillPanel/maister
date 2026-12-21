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
  'readPlace', 'writePlace', 'openSide', 'filterList', 'changedCount', 'framedAddress', 'fitScale', 'sizeLine', 'stageLine', 'summaryLine', 'stepRow',
  'cardNotes', 'startBands', 'pageTitle', 'noMatch', 'compareOffer', 'compareStart', 'compareToggle', 'compareTitle', 'compareStep', 'paneOf',
  'notesFor', 'sceneOf', 'sceneCrumb', 'pickerRows', 'pickTarget', 'liveAddress', 'liveAnswer', 'liveVerdict', 'readyVersion',
  'readyText', 'arrivedPictures', 'served'];

/** The page's pure functions, run in a context of their own with no document. */
function shell() {
  const context = vm.createContext({});
  const source = [constant('WIDTHS'), constant('COMPARE_MAX'), ...PURE.map(lift), `this.api = { ${PURE.join(', ')} };`].join('\n');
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
    version: 'v003', created: '2026-12-01T10:00:00Z', note: 'Inbox and empty state', parent: 'v002', format: 'html', readable: true,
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
    version: 'v002', created: '2026-11-20T10:00:00Z', note: 'First draw', parent: null, format: 'html', readable: true,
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
    { version: 'v001', created: '2026-11-10T10:00:00Z', note: 'Sketch', parent: null, format: 'ascii', readable: true, document: 'versions/v001/ascii-mockups.md' },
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

test('an option\'s card shows the option\'s own line; without one, its screen\'s note up to what the drawing assumed', () => {
  const { buildList, startBands, notesFor } = shell();
  const entry = grouped();
  entry.manifest.areas[0].options[1].line = 'One list, read top to bottom.';
  entry.manifest.screens.find(each => each.slug === 'inbox-two-panes').notes = 'The list on the left. Assumed: `page heading`.';
  entry.manifest.screens.find(each => each.slug === 'empty-checklist').notes = 'Assumed: `page heading`.';
  const bands = startBands(entry, buildList(entry));
  assert.deepEqual(bands[0].cards.map(card => card.notes), ['The list on the left.', 'One list, read top to bottom.']);
  assert.equal(bands[1].cards[0].notes, '');
  assert.equal(notesFor(entry, 'inbox-two-panes', false).notes, 'The list on the left. Assumed: `page heading`.', 'the panel keeps the whole note');
  assert.doesNotMatch(html.match(/\.card \.t \.label \{[^}]*\}/)[0], /nowrap|ellipsis/, 'a card\'s title is never cut');
});

test('the page reads its data file and, with a run, the run\'s data file, names no storage, no other product and no font to load', () => {
  const scripts = [...html.matchAll(/<script\b([^>]*)>/gi)].map(match => match[1].trim());
  assert.deepEqual(scripts.filter(attrs => /\bsrc\s*=/.test(attrs)), ['src="viewer-data.js"'], 'one script element loads the data file');
  assert.match(html, /el\.src = run\.data;/, 'the run\'s data file is read by one script element the page adds, only when the data names a run');
  const forbidden = [
    ['a link element', /<link\b(?! rel="icon" href="data:,">)/i],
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
  // The family's bar part is a copy with its own token names, under its own root class; the viewer's rules never use them.
  const own = html.replace(/\/\* family:bar \*\/[\s\S]*?\/\* \/family:bar \*\//, '');
  for (const short of ['--s2', '--hover', '--soft', '--shadow', '--pop']) assert.doesNotMatch(own, new RegExp(`${short}[:)]`), `no short name ${short}`);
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

/** An area of four options, for the three-at-a-time rule. */
function fourOptions() {
  const entry = grouped();
  entry.manifest.areas[0].options.push(
    { id: 'cards', title: 'Cards', screens: ['settings'] },
    { id: 'loose', title: 'Loose', screens: ['loose-phone'] },
  );
  return entry;
}

test('compare: offered for an area of two or more options, by "Add a screen" elsewhere, three at a time, a fourth turning the oldest off', () => {
  const { buildList, compareOffer, compareStart, compareToggle, compareTitle, compareStep, paneOf } = shell();
  const list = buildList(grouped());
  const inbox = compareOffer(list, 'inbox-single-open');
  assert.equal(inbox.kind, 'area');
  assert.equal(compareTitle(inbox), 'Compare: Inbox layout');
  assert.deepEqual(inbox.options.map(option => [option.key, option.title, option.slugs]), [
    ['inbox-two-panes', 'Two panes', ['inbox-two-panes']], ['inbox-single', 'Single list', ['inbox-single', 'inbox-single-open']],
  ]);
  assert.deepEqual(compareStart(inbox, 'inbox-single-open'), ['inbox-two-panes', 'inbox-single'], 'two or three options are all shown');
  assert.equal(compareOffer(list, 'empty-checklist'), null, 'an area with one option: not offered');
  assert.equal(compareOffer(list, 'nowhere'), null);
  const other = compareOffer(list, 'settings');
  assert.equal(other.kind, 'pick');
  assert.equal(compareTitle(other), 'Compare: Other screens');
  assert.deepEqual(compareStart(other, 'settings'), ['settings'], 'it opens with the screen in view');
  assert.ok(other.options.some(option => option.key === 'inbox-single-open'), '"Add a screen" picks from the whole list');
  assert.equal(compareTitle(compareOffer(buildList(older()), 'who')), 'Compare: Screens');
  const four = compareOffer(buildList(fourOptions()), 'settings');
  assert.deepEqual(compareStart(four, 'settings'), ['inbox-two-panes', 'settings', 'loose-phone'], 'the option in view and the ones after it, in list order');
  assert.deepEqual(compareToggle(['inbox-two-panes', 'inbox-single', 'settings'], 'loose-phone'), ['inbox-single', 'settings', 'loose-phone'], 'a fourth turns the oldest off');
  assert.deepEqual(compareToggle(['inbox-two-panes', 'settings'], 'settings'), ['inbox-two-panes']);
  assert.deepEqual(compareToggle(['settings'], 'settings'), ['settings'], 'the last one stays on');
  assert.equal(compareStep('Inbox layout', 1, 3), 'Inbox layout · 2 of 3');
  // A pane: the option's screen at its step, the phone version or "No phone version", a scene as its still frame.
  const several = inbox.options[1];
  assert.equal(paneOf(grouped(), several, 1, false).address.slug, 'inbox-single-open');
  assert.equal(paneOf(grouped(), several, 5, false).address.slug, 'inbox-single-open', 'the step stays inside the option');
  assert.equal(paneOf(grouped(), inbox.options[0], 0, true).address.width, 390);
  assert.deepEqual(paneOf(grouped(), several, 0, true), { slug: 'inbox-single', index: 0, count: 2, address: null, noPhone: true });
  assert.equal(paneOf(grouped(), { key: 'flow-start', slugs: ['flow-start'] }, 0, false).address.scripts, false);
});

test('the notes panel: changed or new, the notes line and behaviour, "Changes" with its link and its line, about the version', () => {
  const { notesFor } = shell();
  const entry = grouped();
  entry.kept_bases = ['inbox'];
  entry.manifest.reuse = ['The list row from the inbox'];
  Object.assign(entry.manifest.screens[0], { behaviour: ['Choosing a row opens it'], existing: 'Inbox', base: 'inbox' });
  Object.assign(entry.manifest.screens[2], { existing: 'Inbox' });
  Object.assign(entry.manifest.screens[3], { existing: 'Inbox', base: 'gone' });
  const changed = notesFor(entry, 'inbox-two-panes');
  assert.equal(changed.status, 'Changed in v003');
  assert.equal(changed.notes, 'The list on the left.');
  assert.deepEqual(changed.behaviour, ['Choosing a row opens it']);
  assert.deepEqual(changed.changes, { name: 'Inbox', href: 'versions/v003/base/inbox.html', notCurrent: false, stale: false });
  assert.equal(changed.empty, false);
  assert.deepEqual(changed.about, { title: 'About v003', note: 'Inbox and empty state', reuse: ['The list row from the inbox'] });
  assert.equal(notesFor(entry, 'empty-checklist').status, 'New in v003', 'a slug in new_screens is new');
  assert.deepEqual(notesFor(entry, 'inbox-single').changes, { name: 'Inbox', href: null, notCurrent: true, stale: false }, '`existing` and no `base`');
  assert.deepEqual(notesFor(entry, 'inbox-single-open').changes, { name: 'Inbox', href: null, notCurrent: false, stale: false }, 'a base the version keeps no copy of');
  entry.manifest.screens[0].base_stale = true;
  assert.equal(notesFor(entry, 'inbox-two-panes').changes.stale, true, 'a screen drawn on a stale reference page says so');
  assert.match(html, /notes\.changes\.stale \? '<p class="dim">This reference page may be out of date: run ' \+ esc\(groundCommand\(\)\) \+ ' to check it\.<\/p>'/);
  assert.match(lift('groundCommand'), /: '\/maister:mockup-studio --ground';/, 'the data names the command; a page with older data falls back to this one');
  const plain = notesFor(older(), 'list-filter');
  assert.equal(plain.status, 'Changed in v002');
  assert.equal(plain.empty, true, 'no notes line and no behaviour: "No notes for this screen."');
  assert.equal(plain.changes, null);
  assert.deepEqual(plain.about, { title: 'About v002', note: 'First draw', reuse: [] }, 'a note alone');
  assert.equal(notesFor(older(), 'who').status, null);
});

test('the notes panel on the Phone side: the phone version\'s own notes line when it has one, else the screen\'s', () => {
  const { notesFor } = shell();
  const entry = grouped();
  assert.equal(notesFor(entry, 'inbox-two-panes', true).notes, 'The list on the left.', 'a phone version with no line of its own shows its screen\'s');
  entry.manifest.screens[1].notes = 'The list alone; a message opens over it.';
  const phone = notesFor(entry, 'inbox-two-panes', true);
  assert.equal(phone.notes, 'The list alone; a message opens over it.');
  assert.equal(phone.status, 'Changed in v003', 'the rest of the panel stays the screen\'s');
  assert.equal(notesFor(entry, 'inbox-two-panes', false).notes, 'The list on the left.', 'the Desktop side keeps the screen\'s own line');
  assert.equal(notesFor(entry, 'inbox-two-panes').notes, 'The list on the left.');
  assert.equal(notesFor(entry, 'inbox-single', true).notes, '', 'a screen with no phone version has no other line');
  // A line the phone version alone has is a line all the same: the panel is not empty on that side.
  delete entry.manifest.screens[0].notes;
  assert.equal(notesFor(entry, 'inbox-two-panes', true).empty, false);
  assert.equal(notesFor(entry, 'inbox-two-panes', false).empty, true);
  // The page hands the side over: the screen's switch, and in Compare the panes'.
  assert.ok(html.includes('notesHtml(notesFor(state.entry, state.place.screen, state.place.phone))'));
  assert.ok(html.includes('notesFor(state.entry, option.slugs[0], state.compare.phone)'));
});

test('a version with no note and no reuse hints has nothing about it: no heading and no empty block', () => {
  const { notesFor } = shell();
  const bare = older();
  bare.note = '';
  assert.equal(notesFor(bare, 'list-filter').about, null);
  bare.note = '  ';
  assert.equal(notesFor(bare, 'list-filter').about, null, 'a note of spaces is no note');
  delete bare.note;
  assert.equal(notesFor(bare, 'list-filter').about, null);
  bare.manifest.reuse = ['The filter chips from the list'];
  assert.deepEqual(notesFor(bare, 'list-filter').about, { title: 'About v002', note: '', reuse: ['The filter chips from the list'] },
    'reuse hints alone keep the heading they sit under');

  // The panel's markup, from the page's own function.
  const context = vm.createContext({});
  vm.runInContext([lift('esc'), lift('notesHtml'), 'this.notesHtml = notesHtml;'].join('\n'), context);
  const markup = about => context.notesHtml({ status: 'Changed in v002', notes: 'The list.', behaviour: [], changes: null, empty: false, about });
  assert.equal(markup(null), '<p><span class="pill info"><i></i>Changed in v002</span></p><p>The list.</p>');
  assert.ok(!markup(null).includes('About') && !markup(null).includes('<details'));
  assert.ok(markup({ title: 'About v002', note: 'First draw', reuse: [] }).endsWith('<details class="fold" open><summary class="lab">About v002</summary><p>First draw</p></details>'));
  assert.ok(markup({ title: 'About v002', note: '', reuse: ['A hint'] }).endsWith('<summary class="lab">About v002</summary><div class="lab reuse">Reuse</div><ul><li>A hint</li></ul></details>'));
});

test('a prototype scene: Live frames its working page with scripts on, Still its page; a missing prototype opens the still frame', () => {
  const { framedAddress, sceneOf, sceneCrumb, stageLine } = shell();
  const entry = grouped();
  assert.equal(stageLine(1280, true, true), 'the working prototype: clicks work here', 'a scene framed live says what the frame is');
  assert.equal(stageLine(1280, true, false), '1280, fitted', 'Still, and every other screen, reads its size');
  assert.equal(stageLine(390, false, false), '390, 100%');
  assert.deepEqual(framedAddress(entry, 'flow-start', { live: true }), { slug: 'flow-start', src: 'versions/v003/prototype.html#start', scripts: true, missing: false, width: 1280 });
  assert.equal(framedAddress(entry, 'flow-start', { live: false }).src, 'versions/v003/flow-start.html');
  assert.equal(framedAddress(entry, 'inbox-single', { live: true }).scripts, false, 'a still screen stays still');
  assert.deepEqual(sceneOf(entry, 'flow-start', true), { scene: true, live: true, prototypeMissing: false });
  assert.deepEqual(sceneOf(entry, 'inbox-single', true), { scene: false, live: false, prototypeMissing: false });
  entry.prototype_missing = true;
  assert.deepEqual(framedAddress(entry, 'flow-start', { live: true }), { slug: 'flow-start', src: 'versions/v003/flow-start.html', scripts: false, missing: false, width: 1280 });
  assert.deepEqual(sceneOf(entry, 'flow-start', true), { scene: true, live: false, prototypeMissing: true });
  assert.equal(sceneCrumb('Empty'), 'Prototype · from Empty');
});

test('the version picker: newest first, the count or the format, the version in view, the unreadable one; where a pick goes', () => {
  const { pickerRows, pickTarget } = shell();
  const all = data();
  all.versions.push({ version: 'v004', created: '', note: 'Broken', parent: 'v003', format: 'html', readable: false },
    { version: 'v005', created: '', note: 'Scope', parent: 'v004', format: 'scope', readable: true, document: 'versions/v005/index.html' });
  // The index order is oldest first (here v002, v001, v003, v004, v005); the picker lists it reversed.
  assert.deepEqual(pickerRows(all, 'v003'), [
    { version: 'v005', note: 'Scope', tag: 'Written scope', readable: true, on: false },
    { version: 'v004', note: 'This version cannot be read.', tag: '', readable: false, on: false },
    { version: 'v003', note: 'Inbox and empty state', tag: '2 changed', readable: true, on: true },
    { version: 'v001', note: 'Sketch', tag: 'ASCII', readable: true, on: false },
    { version: 'v002', note: 'First draw', tag: '1 changed', readable: true, on: false },
  ]);
  // One count in both places: the picker's is the list's, the one the bar and the Changed pill show.
  const { summaryLine, buildList, changedCount } = shell();
  for (const entry of [grouped(), older()]) {
    const tag = pickerRows(all, 'v003').find(row => row.version === entry.version).tag;
    assert.equal(tag, `${changedCount(buildList(entry))} changed`, entry.version);
    assert.ok(summaryLine(entry, buildList(entry)).endsWith(` · ${tag}`), `${entry.version}: the bar ends with the picker's count`);
  }
  // A screen and its phone version are one entry, however many of the two pages changed.
  const paired = data();
  paired.versions[0].manifest.screens[2].changed = true;
  paired.versions[2].manifest.screens[1].changed = true;
  assert.deepEqual(pickerRows(paired, 'v003').filter(row => row.readable && / changed$/.test(row.tag)).map(row => [row.version, row.tag]),
    [['v003', '2 changed'], ['v002', '1 changed']], 'a changed phone page adds nothing to its screen\'s count');
  assert.deepEqual(pickTarget(all, 'v002', 'list-filter', true), { place: { version: 'v002', screen: 'list-filter', phone: false, notes: true } });
  assert.deepEqual(pickTarget(all, 'v002', 'inbox-two-panes', false), { place: { version: 'v002', screen: null, phone: false, notes: false } }, 'no screen of that slug: its start view');
  assert.deepEqual(pickTarget(all, 'v001', 'who', false), { document: 'versions/v001/ascii-mockups.md' });
  assert.deepEqual(pickTarget(all, 'v005', null, false), { document: 'versions/v005/index.html' });
  assert.equal(pickTarget(all, 'v004', null, false), null, 'an unreadable version opens nothing');
  assert.equal(pickTarget(all, 'v009', null, false), null);
});

test('live reload: the interval address, what a first answer decides, the ready version and the pictures that arrived', () => {
  const { liveAddress, liveAnswer, liveVerdict, readyVersion, readyText, arrivedPictures, served } = shell();
  assert.equal(constant('LIVE_INTERVAL_MS'), 'const LIVE_INTERVAL_MS = 3000;\n', 'asked every 3 seconds, one constant');
  assert.equal(served('http:'), true);
  assert.equal(served('file:'), false, 'opened from a plain file the page asks nothing');
  // The one request the page makes is the interval request, made only when served.
  assert.deepEqual([...html.matchAll(/\bfetch\(/g)].length, 1);
  assert.match(html, /if \(served\(location\.protocol\) && typeof fetch === 'function'\) ask\(\);/);
  // An empty folder, or no data file, asks `live` alone under the same rules, and shows the ready line for a first version.
  assert.match(lift('start'), /drawVoid\(\);[\s\S]*?startAsking\(\);\n\s*return;/, 'the empty folder asks too');
  const bare = { folder: 'aaaa', latest: 'v001', version: null, captures: [] };
  assert.equal(liveVerdict(null, bare), 'apply');
  assert.equal(readyVersion({ written: 'now', latest: null, versions: [] }, bare), 'v001', 'a first version in an empty folder');
  assert.equal(readyVersion(undefined, bare), 'v001', 'no data file');
  assert.equal(readyVersion(undefined, { latest: null, version: null, captures: [] }), null, 'still nothing published');
  assert.deepEqual(arrivedPictures({ version: 'v001', format: 'ascii' }, bare), [], 'no pictures without a version in view');
  assert.doesNotMatch(html, /XMLHttpRequest|EventSource|WebSocket|sendBeacon/);
  assert.equal(liveAddress('v003'), 'live/v003');
  assert.equal(liveAddress(null), 'live');
  const good = { folder: 'aaaa', latest: 'v004', version: 'v003', captures: ['inbox-single-1280.png'] };
  assert.equal(liveAnswer(good), true);
  assert.equal(liveAnswer({ folder: 'aaaa', latest: null, version: null, captures: [] }), true);
  assert.equal(liveAnswer({ folder: 'aaaa', latest: 'v004', captures: [] }), false, 'a key missing');
  assert.equal(liveAnswer({ latest: 'v004', version: 'v003', captures: [] }), false, 'no folder token');
  assert.equal(liveAnswer({ folder: '', latest: 'v004', version: 'v003', captures: [] }), false, 'an empty folder token');
  assert.equal(liveAnswer(null), false);
  assert.equal(liveVerdict(null, null), 'stop', 'a first answer that fails ends the asking');
  assert.equal(liveVerdict(null, { folder: 'aaaa', latest: 'v004' }), 'stop', 'a first answer that lacks a key ends the asking');
  assert.equal(liveVerdict(null, { latest: 'v004', version: 'v003', captures: [] }), 'stop', 'a first answer that names no folder ends the asking');
  assert.equal(liveVerdict('aaaa', null), 'skip', 'after a first answer that held, a failure changes nothing');
  assert.equal(liveVerdict(null, good), 'apply');
  assert.equal(liveVerdict('aaaa', good), 'apply', 'the same folder again');
  // Another folder's server on the same address: its answer ends the asking, and nothing of it is applied.
  const other = { folder: 'bbbb', latest: 'v009', version: 'v003', captures: ['inbox-single-1280.png'] };
  assert.equal(liveVerdict('aaaa', other), 'stop');
  assert.match(lift('ask'), /if \(verdict === 'stop'\) \{[\s\S]*?return;\n\s*\}[\s\S]*?state\.liveHeld = answer\.folder;\n\s*applyLive\(answer\);/, 'the first answer\'s folder is kept, and a stop applies nothing');
  assert.equal(readyVersion(data(), good), 'v004');
  assert.equal(readyVersion(data(), { latest: 'v003', version: 'v003', captures: [] }), null, 'the same latest');
  assert.equal(readyVersion(data(), { latest: null, version: null, captures: [] }), null);
  assert.equal(readyText('v004'), 'v004 is ready');
  assert.deepEqual(arrivedPictures(grouped(), good), ['versions/v003/captures/inbox-single-1280.png']);
  assert.deepEqual(arrivedPictures(grouped(), { folder: 'aaaa', latest: 'v003', version: 'v002', captures: ['inbox-single-1280.png'] }), [], 'pictures of another version');
});

/** `render` run once at an address, with the page's drawing left out; returns the addresses it put in place of that one. */
function renderAt(hash, data) {
  const replaced = [];
  const context = vm.createContext({
    state: { data, place: null, compare: null, epoch: 0 },
    location: { hash },
    history: { replaceState: (state, title, address) => replaced.push(address) },
    document: {},
    byId: () => ({ classList: { toggle() {} } }),
    ...Object.fromEntries(['drawVoid', 'drawList', 'drawBar', 'drawNotice', 'drawView', 'drawMenu'].map(name => [name, () => {}])),
  });
  const pure = ['latestEntry', 'drawable', 'screensOf', 'phoneScreen', 'buildList', 'navRows', 'findRow', 'readPlace', 'writePlace', 'pageTitle'];
  vm.runInContext([...pure, 'render'].map(lift).concat('render();').join('\n'), context);
  return replaced;
}

test('a part of the address the place dropped leaves the address too, with no new history entry; any other address stays', () => {
  const data = { latest: 'v003', versions: [older(), grouped()] };
  assert.deepEqual(renderAt('#v003/inbox-single/phone', data), ['#v003/inbox-single'], '`phone` on a screen with no phone version');
  assert.deepEqual(renderAt('#v003/inbox-single/notes/more', data), ['#v003/inbox-single/notes'], 'a part the place ignores');
  assert.deepEqual(renderAt('#v003/inbox-two-panes/phone/notes', data), [], 'an address that is the place');
  assert.deepEqual(renderAt('', data), [], 'a bare address still opens the latest version each time');
  assert.deepEqual(renderAt('#v009', data), [], 'an unknown version');
  assert.deepEqual(renderAt('#v003/nowhere/phone', data), [], 'an unknown screen');
});

/** The addresses the list's rows open, by slug, built by the page's own `rowLink` for a place and a window width. */
function rowAddresses(entry, place, narrow) {
  const { buildList, navRows } = shell();
  const list = buildList(entry);
  const context = vm.createContext({ state: { place, list, narrow } });
  const source = [constant('DOT'), ...['esc', 'navRows', 'findRow', 'writePlace', 'openSide', 'placeOf', 'rowLink'].map(lift),
    'this.rowLink = rowLink;'].join('\n');
  vm.runInContext(source, context);
  return Object.fromEntries(navRows(list).map(row => [row.slug, /href="([^"]*)"/.exec(context.rowLink(row, ''))[1]]));
}

test('at phone width a screen that has a phone version opens at it; the switch keeps the side it was put on', () => {
  const { openSide } = shell();
  const both = { slug: 'inbox-two-panes', phone: 'inbox-two-panes-phone' };
  const one = { slug: 'inbox-single', phone: null };
  // From the start view: the width decides.
  assert.equal(openSide(null, false, both, true), true, 'at phone width, the phone version');
  assert.equal(openSide(null, false, both, false), false, 'on a wide window, the desktop version, as before');
  assert.equal(openSide(null, false, one, true), false, 'no phone version, no Phone side');
  // From a screen with both sides: the side in view, at any width.
  assert.equal(openSide(both, true, both, false), true);
  assert.equal(openSide(both, false, both, true), false, 'the desktop side a person switched to is kept');
  // From a screen with one side, nobody chose a side: the width decides again.
  assert.equal(openSide(one, false, both, true), true);
  assert.equal(openSide(one, false, both, false), false);
  assert.equal(openSide(both, true, one, true), false);
  assert.equal(openSide(null, false, null, true), false);

  const start = { version: 'v003', screen: null, phone: false, notes: false };
  const narrow = rowAddresses(grouped(), start, true);
  assert.equal(narrow['inbox-two-panes'], '#v003/inbox-two-panes/phone', 'the address says the Phone side is shown');
  assert.equal(narrow['inbox-single'], '#v003/inbox-single');
  assert.equal(narrow['flow-start'], '#v003/flow-start');
  const wide = rowAddresses(grouped(), start, false);
  assert.equal(wide['inbox-two-panes'], '#v003/inbox-two-panes');
  const switched = rowAddresses(grouped(), { version: 'v003', screen: 'inbox-two-panes', phone: false, notes: true }, true);
  assert.equal(switched['inbox-two-panes'], '#v003/inbox-two-panes/notes', 'switched to Desktop at phone width: the address and the next move keep it');

  // The width's listener draws the list again, and a version picked keeps the side in view.
  assert.match(lift('start'), /state\.narrow = event\.matches;[\s\S]*?drawList\(\);/);
  assert.match(lift('pick'), /go\(Object\.assign\(\{\}, target\.place, \{ phone: !!target\.place\.screen && state\.place\.phone \}\), false\);/);
});

/** `ask` run once against one answer, with the page's drawing replaced by a record of what was drawn. */
async function askOnce(state, answer) {
  const drawn = [];
  const context = vm.createContext({
    state,
    fetch: () => Promise.resolve({ ok: true, json: () => answer }),
    setTimeout: () => drawn.push('asks again'),
    applyLive: () => drawn.push('applies'),
    ...Object.fromEntries(['drawBar', 'drawNotice', 'drawMenu', 'layoutFrame'].map(name => [name, () => drawn.push(name)])),
  });
  vm.runInContext([constant('LIVE_INTERVAL_MS'), ...['liveAddress', 'liveAnswer', 'liveVerdict', 'clearReady', 'ask'].map(lift), 'ask();'].join('\n'), context);
  await new Promise(resolve => setImmediate(resolve));
  return drawn;
}

test('another folder\'s answer takes away a ready line already shown, so Show cannot load that folder', async () => {
  const other = { folder: 'bbbb', latest: 'v009', version: 'v003', captures: [] };
  const place = { version: 'v003' };

  const shown = { place, ready: 'v004', liveHeld: 'aaaa' };
  assert.deepEqual(await askOnce(shown, other), ['drawNotice', 'drawBar', 'drawMenu', 'layoutFrame'], 'the line, the bar\'s dot and the menu are drawn again, and the asking ends');
  assert.equal(shown.ready, null);
  assert.equal(shown.liveHeld, 'aaaa', 'the folder held is not replaced');

  const empty = { place: null, ready: 'v001', liveHeld: 'aaaa' };
  assert.deepEqual(await askOnce(empty, other), ['drawNotice'], 'with no version in view only the line is drawn');
  assert.equal(empty.ready, null);

  assert.deepEqual(await askOnce({ place, ready: null, liveHeld: 'aaaa' }, other), [], 'no line shown: nothing is drawn');

  // The same folder's answer, and a failure after one that held, leave the line as it is.
  const same = { place, ready: 'v004', liveHeld: 'aaaa' };
  assert.deepEqual(await askOnce(same, { ...other, folder: 'aaaa' }), ['applies', 'asks again']);
  assert.deepEqual(await askOnce(same, null), ['asks again']);
  assert.equal(same.ready, 'v004');
});

test('every sentence the shell shows is in the page, spelled as the specification spells it', () => {
  const words = [
    'Mockups', 'This page needs scripts. Each version lists its screens at versions/vNNN/index.html.',
    'Filter', 'Changed', 'Screens', 'Other screens', '</kbd> fold', '</kbd> move', '</kbd> keys',
    'No screen matches “', 'Clear filter', 'No versions in this folder yet.',
    "'area', 'areas'", "'option', 'options'", "'screen', 'screens'", "' changed'", "' · '",
    'Not pictured yet',
    'Desktop', 'Phone', 'Fit', '100%', 'Compare', 'Notes', 'Light or dark', 'Show the list',
    "'fitted'", "'100%'", "This screen's page is missing from the version folder.",
    "'Compare: '", 'Esc', 'No phone version', 'Add a screen', 'Previous screen', 'Next screen',
    "'Changed in '", "'New in '", 'Behaviour', 'Changes', 'Not from the current screen', "'About '", 'Reuse', 'No notes for this screen.',
    'Live', 'Still', 'Back to this scene', "'Prototype · from '", "'the working prototype: clicks work here'", 'The working prototype is missing from this version.',
    "'ASCII'", "'Written scope'", 'This version cannot be read.',
    "' is ready'", '>Show<',
    'Back to the list', 'More', 'Versions', "' of '", 'Previous option', 'Next option',
    'Keys', 'Next and previous screen', 'Fold or unfold the list', 'Desktop or phone', 'Fit or 100%', 'This list', 'Close',
  ];
  for (const each of words) assert.ok(html.includes(each), each);
});

/** A clickable version linked to an option of v003: a prototype version that is no set of options of its own. */
function clickableOf(version, option) {
  return {
    version, created: '2026-12-02T10:00:00Z', note: 'Make it clickable', parent: 'v003', format: 'html', readable: true,
    clickable: { version: 'v003', area: 'inbox-layout', option },
    missing_pages: [], prototype_missing: false, kept_bases: [], new_screens: [],
    manifest: {
      version, format: 'html', fidelity: 'prototype', prototype: 'prototype.html',
      clickable: { version: 'v003', area: 'inbox-layout', option },
      screens: [screen('flow-start', 'Start of the flow', { live: 'prototype.html#start' })],
    },
  };
}

test('a clickable version: out of the version picker, and a Clickable line under the option it makes clickable in the version it links to', () => {
  const { pickerRows, buildList, latestEntry, changedCount } = shell();
  const all = data();
  all.versions.push(clickableOf('v004', 'single-list'), clickableOf('v005', 'two-panes'));
  assert.deepEqual(pickerRows(all, 'v003').map(row => row.version), ['v003', 'v001', 'v002'], 'no clickable version is listed');
  // The option of several screens and the option of one each gain the link; no other row does.
  const [inbox, empty] = buildList(grouped(), all);
  assert.deepEqual(inbox.rows.map(row => [row.title, row.clickable ?? null]), [
    ['Two panes', { title: 'Clickable', version: 'v005', href: 'versions/v005/prototype.html' }],
    ['Single list', { title: 'Clickable', version: 'v004', href: 'versions/v004/prototype.html' }],
  ]);
  assert.equal(empty.rows[0].clickable, undefined);
  // The link adds no screen and no count, and without the data the list is as before.
  assert.equal(changedCount(buildList(grouped(), all)), changedCount(buildList(grouped())));
  assert.equal(buildList(grouped()).flatMap(group => group.rows).some(row => row.clickable), false);
  assert.deepEqual(buildList(older(), all).flatMap(group => group.rows).filter(row => row.clickable), [], 'another version gains nothing');
  // With no latest the start falls back to the last version that is not a clickable one.
  assert.equal(latestEntry({ latest: null, versions: [grouped(), clickableOf('v004', 'single-list')] }).version, 'v003');
  assert.match(html, /'Clickable'/, 'the page names the line');
});

test('a mockup page loads nothing but its empty icon: a stylesheet link is refused, the icon line is not', () => {
  const link = /<link\b(?! rel="icon" href="data:,">)/i;
  assert.ok(link.test('<link rel="stylesheet" href="theme.css">'), 'another link is refused');
  assert.ok(link.test('<link rel="icon" href="favicon.ico">'), 'an icon from a file is refused');
  assert.ok(!link.test('<link rel="icon" href="data:,">'), 'the empty icon is allowed');
});
