import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { FIXTURES, ROOT, assertPlainPage, scratchTree } from '../helpers.mjs';
import { deliver, element, fakeDocument, fakeWindow, familyScript, linkSpansOf, markup, runFamily } from '../fixtures/pages/fake-dom.mjs';
import { drawPage, pageNameOf } from '../../plugins/maister/skills/workflow-engine/scripts/lib/page.mjs';
import { pageText } from '../../plugins/maister/skills/workflow-engine/scripts/lib/pages.mjs';
import { readMarkdown } from '../../plugins/maister/skills/workflow-engine/scripts/lib/markdown.mjs';

// The common document page: its seven parts in order, its tiles and contents,
// its name, how it carries links and pictures, and that it is complete with no
// script and the same whenever it is drawn.

const ASSETS = path.join(ROOT, 'plugins/maister/skills/orchestrator-framework/assets');
// A page embeds the family's two files with LF line ends, however the checkout wrote them.
const asset = name => fs.readFileSync(path.join(ASSETS, name), 'utf8').replace(/\r\n/g, '\n');
const BRIEF = fs.readFileSync(path.join(FIXTURES, 'pages/run/analysis/product-brief.md'), 'utf8');
const SUBSET = fs.readFileSync(path.join(FIXTURES, 'pages/subset.md'), 'utf8');

const RUN = {
  title: 'Pages sample',
  phase: { title: 'Product brief', completed: '2026-12-02T19:02:41Z' },
  document: 'analysis/product-brief.md',
  page: 'analysis/product-brief.html',
  root: '..',
  pages: new Set(['analysis/product-brief.md', 'verification/implementation-verification.md']),
};

const page = drawPage({ file: 'analysis/product-brief.md', markdown: BRIEF, run: RUN });

/** A stand-in for a DOM element: its class, text, attributes, children and listeners. */
function fakeElement(tag) {
  const el = {
    tag,
    className: '',
    attrs: {},
    children: [],
    listeners: {},
    get textContent() { return this.text ?? this.children.map(child => child.textContent).join(''); },
    set textContent(value) { this.text = value; this.children = []; },
    setAttribute(name, value) { this.attrs[name] = String(value); },
    appendChild(child) { this.text = undefined; this.children.push(child); return child; },
    addEventListener(name, fn) { this.listeners[name] = fn; },
  };
  return el;
}

/** The markup between `<body>` and the page's script. */
function bodyOf(html) {
  return html.slice(html.indexOf('<body'), html.indexOf('<script>'));
}

test('the page holds its parts in order: over-label, title, the phase line, the summary card, tiles, sections, foot', () => {
  const body = bodyOf(page);
  const at = text => {
    const index = body.indexOf(text);
    assert.ok(index !== -1, `the page holds ${text}`);
    return index;
  };
  const order = [
    at('<div class="over">Product brief</div>'),
    at('>Product brief: the sample viewer, manifest first</h1>'),
    at('<div class="t-meta" title="2026-12-02T19:02:41Z">Written by the phase Product brief<time datetime="2026-12-02T19:02:41Z" data-lead=" · "></time></div>'),
    at('<h2 class="over" id="tldr">TL;DR</h2>'),
    at('id="key-decisions">Key Decisions</h2>'),
    at('id="open-questions--risks">Open Questions / Risks</h2>'),
    at('<div class="doc-tiles">'),
    at('<h2 class="t-sect" id="core">Core</h2>'),
    at('<h2 class="t-sect" id="references">References</h2>'),
    at('Source: <span class="fam-link" data-kind="source" data-href="product-brief.md"><code>product-brief.md</code></span>'),
  ];
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.ok(body.includes('<div class="doc-split">\n<nav class="side fs-toc" aria-label="Contents">'), 'the contents sit beside the text');
  assert.match(page, /^<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport"/);
  assert.equal(page.match(/<style>/g).length, 1, 'one style element');
  assert.equal(page.match(/<script>/g).length, 1, 'one script element');
  assert.ok(page.includes(asset('family.css')), 'the style element holds family.css whole');
  assert.ok(page.includes(asset('family.js')), 'the script element holds family.js whole');
  assert.match(fs.readFileSync(path.join(ROOT, '.gitattributes'), 'utf8'), /^\*\.css\s+text eol=lf$/m, 'the stylesheet is checked out with LF line ends, as the script is');
  assert.ok(page.includes('<body class="fam" data-fam-name="Product brief" data-fam-title="Pages sample" data-fam-page="analysis/product-brief.html" data-fam-root="..">'));
});

test('the tiles count sections, decisions and open questions and risks, and a zero tile is left out', () => {
  assert.ok(page.includes('<div class="doc-tiles"><span><b>4</b>sections</span><span><b>2</b>decisions</span><span><b>3</b>open questions and risks</span></div>'));
  const bare = drawPage({ file: 'notes.md', markdown: '# Notes\n\n## TL;DR\n\nShort.\n\n## One\n\nText.\n', run: null });
  assert.ok(bare.includes('<div class="doc-tiles"><span><b>1</b>section</span></div>'), 'no decisions and no risks: their tiles are left out');
  const none = drawPage({ file: 'notes.md', markdown: '# Notes\n\nOnly a paragraph.\n', run: null });
  assert.doesNotMatch(none, /class="doc-tiles"/, 'nothing to count: no tiles');
  assertPlainPage(none, ['Only a paragraph.'], 'a page with no sections');
});

test('an item that only says there is none is not counted, a real one that starts like it is, and one of a kind reads in the singular', () => {
  const tilesFor = (items, heading = 'Open Questions / Risks', eol = '\n') => /<div class="doc-tiles">.*?<\/div>/.exec(drawPage({
    file: 'notes.md', markdown: ['# Notes', '', '## TL;DR', '', 'Short.', '', `## ${heading}`, '', ...items.map(item => `- ${item}`), '', '## One', '', 'Text.', ''].join(eol), run: null,
  }))[0].replace(/<\/?(?:div|span)[^>]*>/g, ' ').replace(/<\/?b>/g, ' ').replace(/\s+/g, ' ').trim();
  for (const none of ['None.', 'none', '**None.**', '_None_', 'None open.', 'Nothing', 'N/A', 'No open question.', 'No open questions or risks.', 'No known risks so far', 'None. Both files also pass whole.',
    'None open: every story was confirmed as drafted.', 'None — all settled in the interview.', 'None (see the audit).', 'None - all settled.',
    'None at this time.', 'None at present', 'None at the moment.', 'None for now.', 'There are none.', 'There is nothing open.', 'There are no open questions at this time.', '**There are none.**',
    'None. All were settled in the interview.', 'None. Nothing is still open.', 'None: no point remains open.', 'None open. No process was started that is still running.']) {
    for (const eol of ['\n', '\r\n']) assert.equal(tilesFor([none], undefined, eol), '1 section', none);
    assert.equal(tilesFor([none], 'Key Decisions'), '1 section', none);
  }
  for (const real of ['None of the findings below blocks merge.', 'None blocks this change. Four items are follow-ups.', 'None that need a person.', 'No text goes out from 20:30 until 8:00.', 'None, except the retry limit.',
    'None. But who may delete a book is not settled.', 'None-blocking: the cache is cold.', 'No questions asked at checkout', 'None.\n  - The limit is a guess.',
    'None. The retry limit is still open.', 'None — the start date still has to be agreed with the desk.', 'None (the hour is not yet decided).', 'None: who may delete a book remains unclear.', 'None. All settled; the price is not known.',
    'None at this time. The date needs to be confirmed.', 'There are none of the usual limits.', 'There is no question the desk may skip.', 'None at this time blocks merge.']) {
    for (const eol of ['\n', '\r\n']) assert.equal(tilesFor([real], undefined, eol), '1 section 1 open question or risk', real);
  }
  assert.equal(tilesFor(['Books are held a week'], 'Key Decisions'), '1 section 1 decision');
  assert.equal(tilesFor(['None.', 'The limit is a guess', 'The cache is cold']), '1 section 2 open questions and risks');
});

test('the contents: one row per section ending in its count, every third-level heading in the markup, and a closed fold with the count', () => {
  const side = /<nav class="side fs-toc"[\s\S]*?<\/nav>/.exec(page)[0];
  assert.ok(side.includes('<a class="row" href="#persona-cards" data-section="persona-cards"><span class="doc-w">Persona cards</span><span class="end">3</span></a>'));
  assert.ok(side.includes('<a class="row" href="#core" data-section="core"><span class="doc-w">Core</span></a>'), 'a section with no third-level heading has no count');
  for (const id of ['the-person-choosing', 'the-reviewer', 'the-step-that-takes-pictures']) {
    assert.ok(side.includes(`href="#${id}" data-under="persona-cards"`), `${id} is listed under its section`);
  }
  for (const id of ['the-views-of-the-shell', 'what-the-manifest-gains', 'taking-the-pictures']) {
    assert.ok(side.includes(`href="#${id}" data-under="what-changes-per-screen-and-step"`), `${id} is listed under its section`);
  }
  assert.doesNotMatch(side, /hidden/, 'with no script every third-level heading shows');
  assert.ok(page.includes('<details class="fs-tocfold">\n<summary class="fold"><span class="caret">▸</span><span class="doc-w">Contents</span><span class="end">5 headings</span></summary>'), 'the narrow form is a closed details labelled Contents with its count');
  const css = asset('family.css');
  assert.match(css, /\.fam \.doc-split \{ display:grid; grid-template-columns:232px minmax\(0,1fr\); \}/, 'the contents are 232 px wide');
  assert.match(css, /@media \(max-width:900px\) \{[\s\S]*?\.fam \.fs-toc \{ display:none; \}[\s\S]*?\.fam \.fs-tocfold \{ display:block; \}/, 'under 900 px the fold replaces the side');
  assert.match(css, /\.fam \.doc-tbl th:first-child, \.fam \.doc-tbl td:first-child \{ position:sticky; left:0;/, 'a table keeps its first column in place');
  assert.match(css, /\.fam \.bf-diagram \{ white-space:pre; \}/, 'a preformatted block is never wrapped');
});

/** The declarations of every rule of `css` whose selector list names `selector` exactly, in order. */
function declarationsOf(css, selector) {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(match => match[1].split(',').map(each => each.trim()).includes(selector))
    .map(match => match[2]);
}

test('inline code wraps where it would overflow and stays whole where it fits, a fenced block keeps its lines, and a contents row the script hides stays hidden', () => {
  const css = asset('family.css');
  const inline = declarationsOf(css, '.fam code');
  const last = inline.at(-1);
  assert.match(last, /overflow-wrap:\s*anywhere/, 'the last rule for inline code lets a long one break where it would overflow');
  assert.doesNotMatch(inline.join(';'), /white-space:\s*nowrap/, 'no rule keeps inline code on one line whatever its width');
  assert.match(declarationsOf(css, '.fam pre code').join(';'), /white-space:\s*pre\b/, 'the code inside a fenced block keeps its line breaks');
  assert.match(declarationsOf(css, '.fam pre code').join(';'), /overflow-wrap:\s*normal/, 'and is never broken inside a line');
  assert.match(declarationsOf(css, '.fam pre.diagram').join(';'), /overflow-x:\s*auto/, 'a fenced block scrolls inside its own box');
  assert.match(declarationsOf(css, '.fam .row[hidden]').join(';'), /display:\s*none/, 'a row with the hidden attribute is not drawn, whatever display a row has');
  assert.ok(css.indexOf('.fam .row[hidden]') > css.indexOf('.fam .row { display:flex'), 'the hidden rule comes after the row\'s display');
});

test('code in a drawing or a scrolling table lets the box\'s shadow through on screen, and is printed on its own colour as before', () => {
  const css = asset('family.css');
  const print = css.indexOf('@media print', css.indexOf('/* Printed:'));
  assert.ok(print > 0);
  const [screen, printed] = [css.slice(0, print), css.slice(print)];
  const solid = selector => declarationsOf(screen, selector).filter(rule => /background/.test(rule)).at(-1) ?? '';
  assert.match(solid('.fam pre.diagram code'), /background:\s*none/, 'a drawing\'s text has no background of its own');
  for (const selector of ['.fam .scrollbox code', '.fam.dark .scrollbox code']) {
    assert.match(solid(selector), /background:\s*rgba\([^)]*,\s*\.\d+\)/, `${selector}: a see-through tint`);
  }
  assert.match(printed, /\.fam pre\.diagram code, \.fam \.scrollbox code, \.fam\.dark \.scrollbox code \{ background:var\(--surface-2\); \}/);
});

test('a click outside the open "Pages" menu closes it and leaves the focus where it was, a click on the control or in the menu does not, and Escape keeps working afterwards', () => {
  const { document, window, bar } = opened();
  deliver(document, window, DATA);
  const anchor = bar().children[3];
  const [button, menu] = anchor.children;
  const rows = menu.children.filter(line => line.tag === 'a');
  const outside = element('main');
  document.body.appendChild(outside);
  button.listeners.click();
  assert.equal(menu.hidden, false);
  window.listeners.click({ target: rows[1] });
  window.listeners.click({ target: button });
  assert.equal(menu.hidden, false, 'a click inside the control or the menu leaves it to them');
  outside.focus();
  window.listeners.click({ target: outside });
  assert.equal(menu.hidden, true, 'a click elsewhere closes the menu');
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  assert.notEqual(document.activeElement, button, 'the focus is not moved to the control by a pointer close');
  window.listeners.click({ target: outside });
  assert.equal(menu.hidden, true, 'a click with the menu closed changes nothing');
  button.listeners.click();
  assert.equal(menu.hidden, false, 'the control opens it again');
  press(anchor, 'Escape');
  assert.equal(menu.hidden, true, 'and Escape closes it, as before');
  assert.equal(document.activeElement, button);
});

test('the family script marks the section being read and leaves third-level headings only under it, and writes local time', () => {
  const rows = [
    { section: 'core', top: -400 },
    { section: 'persona-cards', top: 20 },
    { section: 'references', top: 900 },
  ].map(each => ({ ...each, classes: new Set(), attrs: { 'data-section': each.section } }));
  const subs = [
    { attrs: { 'data-under': 'persona-cards' }, hidden: false },
    { attrs: { 'data-under': 'references' }, hidden: false },
  ];
  const element = row => ({
    getAttribute: name => row.attrs[name] ?? null,
    classList: { toggle: (name, on) => (on ? row.classes.add(name) : row.classes.delete(name)), add: name => row.classes.add(name) },
  });
  const time = { getAttribute: () => '2026-12-02T19:02:41Z', textContent: '' };
  const bodyClasses = new Set();
  const document = {
    createElement: fakeElement,
    body: { hasAttribute: name => name === 'data-fam-name', getAttribute: () => null, classList: { add: name => bodyClasses.add(name) }, insertBefore: () => {} },
    querySelector: selector => (selector === '.fs-toc' ? { querySelectorAll: s => (s.includes('data-section') ? rows.map(element) : subs.map(sub => Object.defineProperty(element(sub), 'hidden', { set: value => { sub.hidden = value; } }))) } : null),
    querySelectorAll: selector => (selector === 'time[datetime]' ? [time] : []),
    getElementById: id => ({ getBoundingClientRect: () => ({ top: rows.find(row => row.section === id).top }) }),
  };
  const window = { matchMedia: () => ({ matches: true }), addEventListener: () => {} };
  vm.runInNewContext(asset('family.js'), { window, document });
  assert.deepEqual(rows.map(row => row.classes.has('cur')), [false, true, false], 'the section being read is marked');
  assert.deepEqual(subs.map(sub => sub.hidden), [false, true], 'only its own third-level headings show');
  assert.ok(bodyClasses.has('dark'), 'the system set to dark turns the page dark');
  assert.match(time.textContent, /^\d{1,2} [A-Z][a-z]{2}, \d{2}:\d{2}$/, 'the empty time is filled, without a zone');
});

test('on the plan\'s page the family script hides the "Progress as recorded" line, reads the run\'s data every five seconds by a script element, and reloads only when the progress moved', () => {
  const script = asset('family.js');
  assert.doesNotMatch(script, /\bfetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/, 'no fetch and no storage');
  const asOf = { hidden: false };
  const added = [];
  const timers = [];
  let reloads = 0;
  const attrs = { 'data-fam-name': 'Implementation plan', 'data-fam-root': '..', 'data-fam-progress': '3:3' };
  const document = {
    body: {
      hasAttribute: name => Object.hasOwn(attrs, name),
      getAttribute: name => attrs[name] ?? null,
      classList: { add: () => {} },
      appendChild: tag => added.push(tag),
      insertBefore: () => {},
    },
    createElement: tag => Object.assign(fakeElement(tag), { remove: () => {} }),
    querySelector: () => null,
    querySelectorAll: selector => (selector === '.pl-asof' ? [asOf] : []),
  };
  const window = { matchMedia: () => ({ matches: false }), addEventListener: () => {}, location: { reload: () => { reloads += 1; } } };
  const context = { window, document, Date, setInterval: (fn, ms) => timers.push({ fn, ms }) };
  vm.runInNewContext(script, context);
  assert.equal(asOf.hidden, true, 'the line the script cannot keep current is hidden');
  assert.deepEqual(timers.map(timer => timer.ms), [5000]);
  const tick = data => {
    timers[0].fn();
    const tag = added.at(-1);
    assert.match(tag.src, /^\.\.\/dashboard-data\.js\?t=\d+$/, 'the data file is read from the run directory');
    window.MAISTER_DATA = data;
    tag.onload();
  };
  const phase = (done, waves) => ({ phases: [{ id: 'planning' }, { id: 'implementation', progress: { groups_done: done, waves } }] });
  tick(phase(3, [{ wave: 3, started: 'x' }, { wave: 4, started: null }]));
  assert.equal(reloads, 0, 'the same progress keeps the page');
  tick({ phases: [] });
  assert.equal(reloads, 0, 'data with no progress keeps the page');
  tick(phase(4, [{ wave: 3, started: 'x' }, { wave: 4, started: null }]));
  assert.equal(reloads, 1, 'a group done since the draw reloads the page');
});

const FAMILY = familyScript(ROOT);
const FACTS = { class: 'fam', 'data-fam-name': 'Product brief', 'data-fam-title': 'Pages sample', 'data-fam-page': 'analysis/product-brief.html', 'data-fam-root': '..' };

/** The run's data as the dashboard's projection writes it: two phases, each kind of page, one document not written yet. */
const DATA = {
  task: { title: 'Pages sample' },
  phases: [{ id: 'brief', name: 'Product brief' }, { id: 'report', name: 'Verification' }],
  pages: [
    { kind: 'dashboard', name: 'Dashboard', href: 'dashboard.html', written: true, changing: false },
    { kind: 'document', name: 'Product brief', href: 'analysis/product-brief.html', phase: 'brief', written: true, changing: false },
    { kind: 'document', name: 'Alternatives', href: 'analysis/alternatives.html', phase: 'brief', written: false, changing: false },
    { kind: 'document', name: 'Verification report', href: 'verification/implementation-verification.html', phase: 'report', written: true, changing: false },
    { kind: 'explainer', name: 'Explainer', href: 'analysis/product-explainer.html', phase: 'brief', written: true, changing: false },
    { kind: 'mockups', name: 'Final screens v003', href: 'analysis/mockups/index.html#v003', phase: 'brief', written: true, changing: false },
  ],
};

/** A drawn page's body with its link spans, run under the family's script. */
function opened({ framed = false } = {}) {
  const spans = linkSpansOf(page);
  const document = fakeDocument(FACTS, [element('main', {}, spans)]);
  const window = fakeWindow({ framed });
  const family = runFamily(FAMILY, { document, window });
  const bar = () => document.body.children.find(child => child.attrs.class && child.attrs.class.startsWith('fam-bar')) ?? null;
  return { document, window, family, bar, main: document.body.children.find(child => child.tag === 'main') };
}

test('with its script and no run\'s data the bar holds the run\'s title as text, the page\'s name and the switch, no "Pages" control, and the spans stay text', () => {
  const { document, window, bar, main } = opened();
  assert.equal(document.body.children[0], bar(), 'one bar, at the top of the body');
  assert.deepEqual(bar().children.map(child => child.className), ['fam-run', 'fam-sep', 'fam-here', 'fam-grow', 'fam-switch']);
  assert.equal(bar().children[0].tag, 'span', 'the title is plain text before the data is read');
  assert.equal(bar().children[0].textContent, 'Pages sample');
  assert.equal(bar().children[2].textContent, 'Product brief', 'the page\'s name');
  deliver(document, window, null);
  assert.equal(bar().children[0].tag, 'span', 'with no data the title stays text');
  assert.ok(!markup(bar()).includes('fam-pages'), 'and the "Pages" control is absent');
  const web = linkSpansOf(page).filter(span => span.getAttribute('data-kind') === 'web').length;
  assert.ok(main.children.length > web, 'the brief carries page, file and source spans');
  assert.equal(main.children.filter(child => child.tag === 'span').length, main.children.length - web, 'the page, file and source spans stay text; only a web address is a link');
  assert.doesNotMatch(FAMILY, /\bfetch\b|XMLHttpRequest|WebSocket|localStorage|sessionStorage|indexedDB|document\.cookie/, 'nothing is fetched or stored');
  assert.doesNotMatch(page, /class="fam-bar/, 'the drawn page holds no bar of its own');
  assertPlainPage(page, [], 'the brief');
});

test('once the run\'s data lists its pages the title links to the dashboard, the menu lists the pages in the data\'s order with this page marked, and the spans become links in a new tab', () => {
  const { document, window, family, bar, main } = opened();
  deliver(document, window, DATA);
  const [title] = bar().children;
  assert.equal(title.tag, 'a');
  assert.equal(title.getAttribute('href'), '../dashboard.html', 'the title opens the dashboard');
  assert.deepEqual(bar().children.map(child => child.className), ['fam-run', 'fam-sep', 'fam-here', 'fam-anchor', 'fam-grow', 'fam-switch'], 'title, name, "Pages", switch, left to right');
  const [button, menu] = bar().children[3].children;
  assert.equal(button.textContent, 'Pages ▾');
  assert.equal(menu.hidden, true, 'the menu starts closed');
  button.listeners.click();
  assert.equal(menu.hidden, false, 'the control opens it');
  const lines = menu.children.map(line => (line.className === 'fam-group' ? `[${line.textContent}]` : `${line.textContent} -> ${line.getAttribute('href')}`));
  assert.deepEqual(lines, [
    'Dashboard -> ../dashboard.html',
    '[Product brief]',
    'Product briefthis page -> ../analysis/product-brief.html',
    '[Verification]',
    'Verification report -> ../verification/implementation-verification.html',
    '[Explainers]',
    'Explainer -> ../analysis/product-explainer.html',
    '[Mockups]',
    'Final screens v003 -> ../analysis/mockups/index.html#v003',
  ], 'a document with no page written is not listed');
  const marked = menu.children.filter(line => line.className.includes('fam-cur'));
  assert.equal(marked.length, 1);
  assert.equal(marked[0].getAttribute('aria-current'), 'page');
  // Every span the page carries for a sibling page, a file or the markdown is a link now.
  const links = main.children;
  assert.ok(links.length >= 2, 'the brief carries a source span and a link span');
  for (const link of links) {
    assert.equal(link.tag, 'a', `${link.getAttribute('data-kind') ?? link.className} became a link`);
    assert.equal(link.getAttribute('target'), '_blank');
    assert.equal(link.getAttribute('rel'), 'noopener');
  }
  assert.ok(links.some(link => link.getAttribute('href') === 'product-brief.md'), 'the foot\'s markdown is a link');
  family.bar({ data: DATA, name: 'Product brief', page: 'analysis/product-brief.html', home: '../dashboard.html' });
  assert.equal(bar().children[3].children[1].hidden, false, 'drawn again, the menu stays open as it was left');
  bar().children[3].children[0].listeners.click();
  assert.equal(bar().children[3].children[1].hidden, true);
});

test('inside another page\'s frame the bar is slim: the "Pages" control only, once the data lists the pages', () => {
  const { document, window, bar } = opened({ framed: true });
  assert.equal(bar(), null, 'framed and with no data: no bar at all');
  deliver(document, window, DATA);
  assert.equal(bar().className, 'fam-bar fam-slim');
  assert.deepEqual(bar().children.map(child => child.className), ['fam-anchor', 'fam-grow'], 'no title, no name, no switch');
});

/** A key press as the menu's listener gets it, counting what the listener did with it. */
function press(anchor, key) {
  const event = { key, prevented: 0, stopped: 0, preventDefault() { this.prevented += 1; }, stopPropagation() { this.stopped += 1; } };
  anchor.listeners.keydown(event);
  return event;
}

test('the "Pages" menu takes the keys its role names: the focus on its first row when it opens, the arrows, Home and End between the rows, Space on a row, and the focus back on the control when it closes', () => {
  const { document, window, bar } = opened();
  deliver(document, window, DATA);
  const anchor = bar().children[3];
  const [button, menu] = anchor.children;
  const rows = menu.children.filter(line => line.tag === 'a');
  const on = () => document.activeElement.textContent;
  assert.equal(button.getAttribute('aria-haspopup'), 'true');
  assert.equal(menu.getAttribute('role'), 'menu');
  for (const row of rows) {
    assert.equal(row.getAttribute('role'), 'menuitem');
    assert.equal(row.getAttribute('tabindex'), '-1', 'a row is reached by the arrows, never by Tab');
  }
  assert.equal(menu.children.filter(line => line.tag !== 'a').every(line => line.className === 'fam-group' && !line.hasAttribute('tabindex')), true, 'a group label takes no focus');

  button.listeners.click();
  assert.equal(document.activeElement, rows[0], 'opened, the menu holds the focus on its first row');
  const down = press(anchor, 'ArrowDown');
  assert.equal(document.activeElement, rows[1]);
  assert.deepEqual([down.prevented, down.stopped], [1, 1], 'the key is the menu\'s: the page does not scroll by it');
  press(anchor, 'ArrowUp');
  press(anchor, 'ArrowUp');
  assert.equal(document.activeElement, rows.at(-1), 'up from the first row goes round to the last');
  press(anchor, 'ArrowDown');
  assert.equal(document.activeElement, rows[0], 'down from the last row goes round to the first');
  press(anchor, 'End');
  assert.equal(on(), 'Final screens v003');
  press(anchor, 'Home');
  assert.equal(on(), 'Dashboard');
  press(anchor, 'ArrowDown');
  const space = press(anchor, ' ');
  assert.equal(rows[1].clicks, 1, 'Space follows the row, as Enter does by itself');
  assert.equal(space.prevented, 1);
  const enter = press(anchor, 'Enter');
  assert.deepEqual([enter.prevented, enter.stopped], [0, 0], 'Enter is left to the link');

  const escape = press(anchor, 'Escape');
  assert.equal(menu.hidden, true, 'Escape closes the menu');
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  assert.equal(document.activeElement, button, 'with the focus back on the control');
  assert.equal(escape.stopped, 1, 'and nothing around the bar closes by the same key');
  const idle = press(anchor, 'Escape');
  assert.deepEqual([idle.prevented, idle.stopped], [0, 0], 'Escape on a closed menu is not the menu\'s key');
  assert.deepEqual([press(anchor, 'Home').prevented, press(anchor, 'End').prevented], [0, 0], 'nor are Home and End');

  press(anchor, 'ArrowDown');
  assert.equal(menu.hidden, false, 'the down arrow on the control opens the menu');
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  assert.equal(document.activeElement, rows[0], 'on its first row');
  press(anchor, 'Escape');
  press(anchor, 'ArrowUp');
  assert.equal(menu.hidden, false, 'the up arrow on the control opens it');
  assert.equal(document.activeElement, rows.at(-1), 'on its last row');

  const tab = press(anchor, 'Tab');
  assert.equal(menu.hidden, true, 'Tab closes the menu');
  assert.deepEqual([tab.prevented, tab.stopped], [0, 0], 'and moves on as Tab does');
  assert.equal(document.activeElement, document.body, 'no row holds the focus once the menu is closed');

  button.listeners.click();
  press(anchor, 'ArrowDown');
  button.listeners.click();
  assert.equal(menu.hidden, true, 'the control closes the menu it opened');
  assert.equal(document.activeElement, button, 'with the focus on the control');
});

test('drawn again, the bar hands the focus back: to the same row of the menu, to its first row when that row is gone, to the control or the switch that held it, and to nothing when the focus was elsewhere', () => {
  const { document, window, family, bar } = opened();
  deliver(document, window, DATA);
  const facts = { name: 'Product brief', page: 'analysis/product-brief.html', home: '../dashboard.html' };
  const anchor = () => bar().children.find(child => child.className === 'fam-anchor');
  anchor().children[0].listeners.click();
  press(anchor(), 'End');
  const before = document.activeElement;
  assert.equal(before.textContent, 'Final screens v003');
  anchor().children[1].scrollTop = 120;

  family.bar({ ...facts, data: structuredClone(DATA) });
  const after = document.activeElement;
  assert.notEqual(after, before, 'the row is a new element');
  assert.equal(after.textContent, 'Final screens v003', 'the focus is on the same row');
  assert.equal(after.getAttribute('href'), before.getAttribute('href'));
  assert.equal(after.focusOptions.preventScroll, true, 'the page is not scrolled to it');
  assert.equal(anchor().children[1].scrollTop, 120, 'and the menu is scrolled where it was');
  assert.equal(anchor().children[1].hidden, false);
  assert.equal(press(anchor(), 'ArrowUp').prevented, 1);
  assert.equal(document.activeElement.textContent, 'Explainer', 'the arrows go on from that row');

  const fewer = structuredClone(DATA);
  fewer.pages = fewer.pages.filter(entry => entry.kind !== 'explainer');
  family.bar({ ...facts, data: fewer });
  assert.equal(document.activeElement.textContent, 'Dashboard', 'a row no longer listed leaves the focus on the menu\'s first row');
  assert.equal(anchor().children[1].hidden, false, 'in the menu still open');

  press(anchor(), 'Escape');
  assert.equal(document.activeElement.className, 'fam-pages');
  family.bar({ ...facts, data: structuredClone(DATA) });
  assert.equal(document.activeElement, anchor().children[0], 'the control keeps the focus over a draw');
  bar().children.at(-1).focus();
  family.bar({ ...facts, data: structuredClone(DATA) });
  assert.equal(document.activeElement, bar().children.at(-1), 'and so does the switch');
  bar().children[0].focus();
  family.bar({ ...facts, data: structuredClone(DATA) });
  assert.equal(document.activeElement, bar().children[0], 'and the title\'s link');

  const outside = element('button', {});
  document.body.appendChild(outside);
  outside.focus();
  family.bar({ ...facts, data: structuredClone(DATA) });
  assert.equal(document.activeElement, outside, 'a draw never takes the focus from the page');
});

test('the switch changes the page while it is open and stores nothing; the page opens on the system\'s side', () => {
  const dark = fakeDocument(FACTS);
  runFamily(FAMILY, { document: dark, window: fakeWindow({ dark: true }) });
  assert.ok(dark.body.classList.contains('dark'), 'the system set to dark opens the page dark');
  const { document, bar } = opened();
  assert.equal(document.body.classList.contains('dark'), false, 'the system set to light opens it light');
  const flip = bar().children.at(-1);
  assert.equal(flip.tag, 'button');
  flip.listeners.click();
  assert.equal(document.body.classList.contains('dark'), true);
  flip.listeners.click();
  assert.equal(document.body.classList.contains('dark'), false);
});

test('a web address is a link with the script whether or not the data arrives', () => {
  const document = fakeDocument(FACTS, [element('span', { class: 'fam-link', 'data-kind': 'web', 'data-href': 'https://example.org/notes' }, ['notes'])]);
  runFamily(FAMILY, { document, window: fakeWindow() });
  const [web] = document.body.children.filter(child => child.tag !== 'div' && child.tag !== 'script');
  assert.equal(web.tag, 'a');
  assert.equal(web.getAttribute('href'), 'https://example.org/notes');
});

test('a heading that names no line height of its own never prints over itself', () => {
  assert.match(asset('family.css'), /\.fam h1, \.fam h2, [^{]*\{[^}]*line-height:max\(18px, 1\.25em\);/);
});

test('under 900 px the page\'s name drops out of the bar and the menu opens as a full-width sheet with rows 44 px tall', () => {
  const css = asset('family.css');
  const bar = css.slice(css.indexOf('/* family:bar */'), css.indexOf('/* /family:bar */'));
  const narrow = /@media \(max-width:900px\) \{([\s\S]*?)\n\}/.exec(bar)[1];
  assert.match(narrow, /\.fam \.fam-sep, \.fam \.fam-here \{ display:none; \}/);
  assert.match(narrow, /\.fam \.fam-menu \{ top:100%; left:0; right:0;/);
  assert.match(narrow, /\.fam \.fam-row \{ min-height:44px; \}/);
  assert.doesNotMatch(narrow, /fam-run|fam-pages|fam-switch/, 'the title, the control and the switch stay in the row');
  assert.match(bar, /@media print \{\n  \.fam \.fam-bar \{ display:none; \}/, 'never printed');
});

test('the requirement spans of the plan\'s page and the sketch link of the design decisions\' page become links once the data lists the pages', t => {
  const root = scratchTree(t, {
    'implementation/implementation-plan.md': fs.readFileSync(path.join(FIXTURES, 'pages/plan/implementation-plan.md'), 'utf8'),
  });
  const plan = pageText({
    file: path.join(root, 'implementation/implementation-plan.md'),
    markdown: fs.readFileSync(path.join(root, 'implementation/implementation-plan.md'), 'utf8'),
    run: { title: 'Sample viewer', phase: null, document: 'implementation/implementation-plan.md', page: 'implementation/implementation-plan.html', root: '..', pages: new Set(['implementation/implementation-plan.md', 'implementation/spec.md']) },
  });
  const design = pageText({
    file: 'analysis/design-decisions.md',
    markdown: fs.readFileSync(path.join(FIXTURES, 'pages/design/design-decisions.md'), 'utf8'),
    run: {
      title: 'Sample run', phase: null, document: 'analysis/design-decisions.md', page: 'analysis/design-decisions.html', root: '..', pages: new Set(['analysis/design-decisions.md']),
      design: {
        areas: JSON.parse(fs.readFileSync(path.join(FIXTURES, 'decision-areas/valid.json'), 'utf8')).areas,
        warning: null,
        decisions: [{ decision: 'Same database', by: 'operator', question_id: 'convergence-decisions-storage', via: 'terminal', answer: 'Same database', chosen: ['same-db'], as_recommended: true }],
        decisionAreas: [{ area: 'Storage', chosen_approach: 'same-db' }],
        tradeOffs: [], risks: [], midway: [], root: '.', mockups: 'mockups',
        resources: [{ version: 'v002', screens: ['storage-same-db'] }],
        exists: file => file === 'mockups/versions/v002/storage-same-db.html',
        manifest: () => null,
      },
    },
  });
  const requirement = linkSpansOf(plan).filter(span => /spec\.html#sp-req-/.test(span.getAttribute('data-href')));
  const sketch = linkSpansOf(design).filter(span => span.className.includes('dd-sketch'));
  assert.ok(requirement.length > 0, 'the plan\'s page carries requirement spans');
  assert.ok(sketch.length > 0, 'the design decisions\' page carries a sketch span');
  for (const spans of [requirement, sketch]) {
    const document = fakeDocument(FACTS, spans);
    const window = fakeWindow();
    runFamily(FAMILY, { document, window });
    assert.ok(spans.every(span => span.parentNode === null || span.tag === 'span'), 'before the data: text');
    assert.ok(document.body.children.filter(child => child.tag === 'span').length === spans.length, 'the spans stay text until the data arrives');
    deliver(document, window, DATA);
    const links = document.body.children.filter(child => child.tag === 'a');
    assert.equal(links.length, spans.length, 'each became a link');
    assert.deepEqual(links.map(link => link.getAttribute('href')), spans.map(span => span.getAttribute('data-href')));
  }
});

test('the page is named by its file name, else by its first heading before a colon, else by the file name', () => {
  const names = {
    'spec.md': 'Specification',
    'feature-spec.md': 'Feature specification',
    'design-decisions.md': 'Design decisions',
    'implementation-plan.md': 'Implementation plan',
    'implementation-verification.md': 'Verification report',
    'e2e-verification-report.md': 'Browser check report',
    'visual-fidelity.md': 'Visual fidelity',
    'alternatives.md': 'Alternatives',
    'product-brief.md': 'Product brief',
    'research-report.md': 'Research report',
    'solution-exploration.md': 'Solution exploration',
    'high-level-design.md': 'High-level design',
    'decision-log.md': 'Decision log',
    'spec-explainer.html': 'Specification explainer',
    'outputs/research-explainer.html': 'Explainer',
  };
  for (const [file, name] of Object.entries(names)) assert.equal(pageNameOf(file), name, file);
  assert.equal(pageNameOf('analysis/gap-analysis.md', readMarkdown('# Gap analysis: the threshold\n')), 'Gap analysis');
  assert.equal(pageNameOf('analysis/notes.md', readMarkdown('No heading here.\n')), 'notes.md');
  assert.equal(pageNameOf('analysis/problem-statement.md', readMarkdown('## TL;DR\n\nShort.\n\n## The problem\n')), 'Problem statement', 'a summary heading names no document');
});

test('a document that opens on its summary is titled by its name, once, and keeps its TL;DR in the summary card', () => {
  for (const [file, name] of [['outputs/product-brief.md', 'Product brief'], ['analysis/design-decisions.md', 'Design decisions'], ['analysis/scope.md', 'Scope']]) {
    const drawn = drawPage({ file, markdown: '## TL;DR\n\nA calm queue.\n\n## Key Decisions\n\n- One entry a book.\n\n## Core\n\nText.\n' });
    assert.ok(drawn.includes(`<title>${name}</title>`), file);
    assert.ok(drawn.includes(`<h1 class="t-title">${name}</h1>`), file);
    assert.doesNotMatch(bodyOf(drawn), /<div class="over">(Product brief|Design decisions|Scope)</, 'the name is not said twice');
    assert.match(bodyOf(drawn), /TL;DR[\s\S]*A calm queue\.[\s\S]*One entry a book\.[\s\S]*Core/);
  }
});

test('links are carried as spans by kind, an in-page anchor stays a link, and a picture is drawn from beside the page', () => {
  assert.ok(page.includes('<a href="#what-the-manifest-gains">What the manifest gains</a>'), 'an in-page anchor');
  assert.ok(page.includes('<span class="fam-link" data-kind="page" data-href="../verification/implementation-verification.html#findings">The verification report</span>'), 'a document of the run with a page, addressed to its page from this one');
  assert.ok(page.includes('<span class="fam-link" data-kind="file" data-href="notes.md">The notes</span>'), 'a document with no page');
  assert.ok(page.includes('<span class="fam-link" data-kind="web" data-href="https://example.org/viewer">The project site</span>'), 'a web address');
  assert.ok(page.includes('<li>Write to us, any other scheme.</li>'), 'any other scheme: the text alone');
  assert.doesNotMatch(page, /mailto:/);
  assert.ok(page.includes('<img src="shots/shell.png" alt="The shell at desktop width" loading="lazy">'), 'a picture');
  const alone = drawPage({ file: 'analysis/product-brief.md', markdown: BRIEF, run: null });
  assert.ok(alone.includes('<span class="fam-link" data-kind="file" data-href="../verification/implementation-verification.md#findings">'), 'with no run a sibling document is a file span');
  assert.ok(alone.includes('<body class="fam" data-fam-name="Product brief">'), 'with no run the body carries the name alone');
  assert.doesNotMatch(alone, /Written by the phase/, 'with no run there is no phase line');
});

test('two draws at different times give the same text, with nothing of where or when it was drawn', async () => {
  const again = await new Promise(resolve => setTimeout(() => resolve(drawPage({ file: 'analysis/product-brief.md', markdown: BRIEF, run: RUN })), 1100));
  assert.equal(again, page);
  assert.ok(!page.includes(ROOT), 'no absolute path');
  const running = drawPage({ file: 'analysis/product-brief.md', markdown: BRIEF, run: { ...RUN, phase: { title: 'Product brief', completed: null } } });
  assert.ok(running.includes('<div class="t-meta">Written by the phase Product brief</div>'), 'while the phase runs the line ends after its title');
});

test('every drawn page is complete with no script', () => {
  assertPlainPage(page, [
    'Product brief: the sample viewer, manifest first',
    'What is built: a manifest that says everything a viewer needs.',
    'The person choosing',
    '| filter...    / | v003 v  Two panes|',
    'the decision areas, each with its options and their screens',
    'The verification report',
    'product-brief.md',
  ], 'the brief');
  assertPlainPage(drawPage({ file: 'subset.md', markdown: SUBSET, run: null }), ['A quoted line with', 'tilde fence'], 'the subset');
  const css = asset('family.css');
  assert.doesNotMatch(css, /prefers-color-scheme/, 'dark comes only from the class the script sets');
  const print = /@media print \{([\s\S]*)\}\s*$/.exec(css)[1];
  for (const rule of ['.fam.dark {', '.fam .fs-toc, .fam .fs-tocfold { display:none; }', 'details::details-content', 'a[href]::after { content:none; }', 'break-inside:avoid']) {
    assert.ok(print.includes(rule), `printed: ${rule}`);
  }
});
