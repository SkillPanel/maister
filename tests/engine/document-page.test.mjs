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
  assert.ok(page.includes(asset('family.css')), 'the style element holds family.css whole');
  assert.ok(page.includes(asset('family.js')), 'the script element holds family.js whole');
  assert.match(fs.readFileSync(path.join(ROOT, '.gitattributes'), 'utf8'), /^\*\.css\s+text eol=lf$/m, 'the stylesheet is checked out with LF line ends, as the script is');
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
  const css = asset('family.css');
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
  vm.runInNewContext(asset('family.js'), { window, document });
  assert.deepEqual(rows.map(row => row.classes.has('cur')), [false, true, false], 'the section being read is marked');
  assert.deepEqual(subs.map(sub => sub.hidden), [false, true], 'only its own third-level headings show');
  assert.ok(bodyClasses.has('dark'), 'the system set to dark turns the page dark');
  assert.match(time.textContent, /^\d{1,2} [A-Z][a-z]{2}, \d{2}:\d{2}$/, 'the time is rewritten without the zone');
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
