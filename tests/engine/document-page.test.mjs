import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { FIXTURES, ROOT, assertPlainPage } from '../helpers.mjs';
import { drawPage, pageNameOf } from '../../plugins/maister/skills/workflow-engine/scripts/lib/page.mjs';
import { readMarkdown } from '../../plugins/maister/skills/workflow-engine/scripts/lib/markdown.mjs';

// The common document page: its seven parts in order, its tiles and contents,
// its name, how it carries links and pictures, and that it is complete with no
// script and the same whenever it is drawn.

const ASSETS = path.join(ROOT, 'plugins/maister/skills/orchestrator-framework/assets');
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
    at('Written by the phase Product brief · <time datetime="2026-12-02T19:02:41Z">2 Dec, 19:02 UTC</time>'),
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
  assert.ok(page.includes(fs.readFileSync(path.join(ASSETS, 'family.css'), 'utf8')), 'the style element holds family.css whole');
  assert.ok(page.includes(fs.readFileSync(path.join(ASSETS, 'family.js'), 'utf8')), 'the script element holds family.js whole');
  assert.ok(page.includes('<body class="fam" data-fam-name="Product brief" data-fam-title="Pages sample" data-fam-page="analysis/product-brief.html" data-fam-root="..">'));
});

test('the tiles count sections, decisions and open questions and risks, and a zero tile is left out', () => {
  assert.ok(page.includes('<div class="doc-tiles"><span><b>4</b>sections</span><span><b>2</b>decisions</span><span><b>3</b>open questions and risks</span></div>'));
  const bare = drawPage({ file: 'notes.md', markdown: '# Notes\n\n## TL;DR\n\nShort.\n\n## One\n\nText.\n', run: null });
  assert.ok(bare.includes('<div class="doc-tiles"><span><b>1</b>sections</span></div>'), 'no decisions and no risks: their tiles are left out');
  const none = drawPage({ file: 'notes.md', markdown: '# Notes\n\nOnly a paragraph.\n', run: null });
  assert.doesNotMatch(none, /class="doc-tiles"/, 'nothing to count: no tiles');
  assertPlainPage(none, ['Only a paragraph.'], 'a page with no sections');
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
  const css = fs.readFileSync(path.join(ASSETS, 'family.css'), 'utf8');
  assert.match(css, /\.fam \.doc-split \{ display:grid; grid-template-columns:232px minmax\(0,1fr\); \}/, 'the contents are 232 px wide');
  assert.match(css, /@media \(max-width:900px\) \{[\s\S]*?\.fam \.fs-toc \{ display:none; \}[\s\S]*?\.fam \.fs-tocfold \{ display:block; \}/, 'under 900 px the fold replaces the side');
  assert.match(css, /\.fam \.doc-tbl th:first-child, \.fam \.doc-tbl td:first-child \{ position:sticky; left:0;/, 'a table keeps its first column in place');
  assert.match(css, /\.fam \.bf-diagram \{ white-space:pre; \}/, 'a preformatted block is never wrapped');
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
  const time = { getAttribute: () => '2026-12-02T19:02:41Z', textContent: '2 Dec, 19:02 UTC' };
  const bodyClasses = new Set();
  const document = {
    createElement: fakeElement,
    body: { hasAttribute: name => name === 'data-fam-name', getAttribute: () => null, classList: { add: name => bodyClasses.add(name) }, insertBefore: () => {} },
    querySelector: selector => (selector === '.fs-toc' ? { querySelectorAll: s => (s.includes('data-section') ? rows.map(element) : subs.map(sub => Object.defineProperty(element(sub), 'hidden', { set: value => { sub.hidden = value; } }))) } : null),
    querySelectorAll: selector => (selector === 'time[datetime]' ? [time] : []),
    getElementById: id => ({ getBoundingClientRect: () => ({ top: rows.find(row => row.section === id).top }) }),
  };
  const window = { matchMedia: () => ({ matches: true }), addEventListener: () => {} };
  vm.runInNewContext(fs.readFileSync(path.join(ASSETS, 'family.js'), 'utf8'), { window, document });
  assert.deepEqual(rows.map(row => row.classes.has('cur')), [false, true, false], 'the section being read is marked');
  assert.deepEqual(subs.map(sub => sub.hidden), [false, true], 'only its own third-level headings show');
  assert.ok(bodyClasses.has('dark'), 'the system set to dark turns the page dark');
  assert.match(time.textContent, /^\d{1,2} [A-Z][a-z]{2}, \d{2}:\d{2}$/, 'the time is rewritten without the zone');
});

test('on the plan\'s page the family script hides the "Progress as recorded" line, reads the run\'s data every five seconds by a script element, and reloads only when the progress moved', () => {
  const script = fs.readFileSync(path.join(ASSETS, 'family.js'), 'utf8');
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

test('with its script the page carries the bar, the run\'s title and the light and dark switch, which changes the page and stores nothing; with no script no bar', () => {
  const script = fs.readFileSync(path.join(ASSETS, 'family.js'), 'utf8');
  const attrs = { 'data-fam-name': 'Product brief', 'data-fam-title': 'Pages sample', 'data-fam-page': 'analysis/product-brief.html', 'data-fam-root': '..' };
  const classes = new Set();
  const inserted = [];
  const document = {
    createElement: fakeElement,
    body: {
      firstChild: null,
      hasAttribute: name => Object.hasOwn(attrs, name),
      getAttribute: name => attrs[name] ?? null,
      classList: { add: name => classes.add(name), toggle: name => (classes.has(name) ? classes.delete(name) : classes.add(name)) },
      insertBefore: el => inserted.push(el),
    },
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const window = { matchMedia: () => ({ matches: false }), addEventListener: () => {} };
  window.self = window;
  window.top = window;
  vm.runInNewContext(script, { window, document, Date, setInterval: () => {} });
  assert.equal(inserted.length, 1, 'one bar, at the top of the body');
  const [bar] = inserted;
  assert.equal(bar.className, 'fam-bar');
  assert.deepEqual(bar.children.map(child => child.className), ['fam-run', 'fam-grow', 'fam-switch']);
  assert.equal(bar.children[0].textContent, 'Pages sample', 'the run\'s title as plain text');
  assert.equal(bar.children[0].tag, 'span');
  const flip = bar.children[2];
  assert.equal(flip.tag, 'button');
  assert.equal(classes.has('dark'), false, 'the system set to light: the page opens light');
  flip.listeners.click();
  assert.equal(classes.has('dark'), true, 'the switch turns the page dark');
  flip.listeners.click();
  assert.equal(classes.has('dark'), false);
  assert.doesNotMatch(script, /\bfetch\b|XMLHttpRequest|WebSocket|localStorage|sessionStorage|indexedDB|document\.cookie/, 'nothing is fetched or stored');
  // Framed by another page the bar holds the pages control only, which is not drawn yet.
  const framed = [];
  const top = {};
  const inFrame = { ...window, self: window, top };
  vm.runInNewContext(script, { window: inFrame, document: { ...document, body: { ...document.body, insertBefore: el => framed.push(el) } }, Date, setInterval: () => {} });
  assert.equal(framed.length, 0);
  assert.doesNotMatch(page, /class="fam-bar/, 'the drawn page holds no bar of its own');
  assertPlainPage(page, [], 'the brief');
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
  const css = fs.readFileSync(path.join(ASSETS, 'family.css'), 'utf8');
  assert.doesNotMatch(css, /prefers-color-scheme/, 'dark comes only from the class the script sets');
  const print = /@media print \{([\s\S]*)\}\s*$/.exec(css)[1];
  for (const rule of ['.fam.dark {', '.fam .fs-toc, .fam .fs-tocfold { display:none; }', 'details::details-content', 'a[href]::after { content:none; }', 'break-inside:avoid']) {
    assert.ok(print.includes(rule), `printed: ${rule}`);
  }
});
