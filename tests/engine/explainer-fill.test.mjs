import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, ROOT, scratchTree, verb } from '../helpers.mjs';
import { element, fakeDocument, fakeWindow, familyScript, runFamily, deliver } from '../fixtures/pages/fake-dom.mjs';
import { fillExplainer, isMarkedExplainer } from '../../plugins/maister/skills/workflow-engine/scripts/lib/page.mjs';

// An explainer stays its writer's page: the fill puts the family's styles and
// script into its two marked places and its facts on the body, and nothing
// else changes. Filled again it is the same; an explainer with no marked
// places is left byte for byte; the explainer check finds the same before and
// after; every link stays a link in the file, and the script's rule picks the
// links to sibling files as the ones it turns to text on a page sent alone.

const ASSETS = path.join(ROOT, 'plugins/maister/skills/orchestrator-framework/assets');
const CHECK = path.join(ROOT, 'plugins/maister/skills/orchestrator-framework/scripts/check-explainer.mjs');
const MARKED = fs.readFileSync(path.join(FIXTURES, 'pages/explainer/brief-explainer.html'), 'utf8');
const OLDER = fs.readFileSync(path.join(FIXTURES, 'pages/older/analysis/brief-explainer.html'), 'utf8');
const BRIEF = fs.readFileSync(path.join(FIXTURES, 'pages/run/analysis/product-brief.md'), 'utf8');
const RUN = { title: 'Pages sample', page: 'analysis/brief-explainer.html', root: '..' };

// The fill embeds the family's two files with LF line ends, however the checkout wrote them.
const asset = name => fs.readFileSync(path.join(ASSETS, name), 'utf8').replace(/\r\n/g, '\n');
const css = asset('family.css');
const js = asset('family.js');

/** The page with what the fill puts in its two places taken out again. */
const unfilled = text => text
  .replace(/(<!-- family:styles -->)[\s\S]*?(<!-- \/family:styles -->)/, '$1$2')
  .replace(/(<!-- family:bar -->)[\s\S]*?(<!-- \/family:bar -->)/, '$1$2');

/** Every link's address in a page's markup, outside its styles and scripts. */
const hrefs = text => [...text.replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, '').matchAll(/<a\b[^>]*\shref="([^"]*)"/g)].map(match => match[1]);

function checkFindings(page, source) {
  const result = spawnSync(process.execPath, [CHECK, `--page=${page}`, `--source=${source}`], { encoding: 'utf8' });
  assert.notEqual(result.status, 2, result.stderr);
  return JSON.parse(result.stdout).findings;
}

test('a marked explainer is filled with one style and one script in its two places and its facts on the body, and filled again without change', () => {
  assert.equal(isMarkedExplainer(MARKED), true);
  const filled = fillExplainer({ text: MARKED, file: 'analysis/brief-explainer.html', run: RUN });
  assert.ok(filled.includes(`<!-- family:styles --><style>\n${css}</style><!-- /family:styles -->`), 'the first place holds family.css whole');
  assert.ok(filled.includes(`<!-- family:bar --><script>\n${js}</script><!-- /family:bar -->`), 'the second place holds family.js whole');
  assert.equal(filled.match(/<script\b/g).length, 1, 'one script element');
  assert.equal(filled.match(/<style\b/g).length, 2, 'the family\'s style element beside the writer\'s own');
  assert.ok(filled.includes('<body class="fam" data-fam-name="Explainer" data-fam-title="Pages sample" data-fam-page="analysis/brief-explainer.html" data-fam-root="..">'));
  assert.equal(unfilled(filled).replace(/<body[^>]*>/, '<body class="fam">'), MARKED, 'nothing else on the page changed');
  assert.equal(fillExplainer({ text: filled, file: 'analysis/brief-explainer.html', run: RUN }), filled, 'filled again: the same text');
  const named = fillExplainer({ text: MARKED.replace('<body class="fam">', '<body>'), file: 'implementation/spec-explainer.html', run: null });
  assert.ok(named.includes('<body class="fam" data-fam-name="Specification explainer">'), 'the root class is added; with no run only the name');
});

test('an explainer written before the change, with no marked places, is left byte for byte', t => {
  assert.equal(isMarkedExplainer(OLDER), false);
  assert.equal(fillExplainer({ text: OLDER, file: 'analysis/brief-explainer.html', run: RUN }), null);
  const half = MARKED.replace('<!-- family:bar --><!-- /family:bar -->', '');
  assert.equal(fillExplainer({ text: half, file: 'analysis/brief-explainer.html', run: RUN }), null, 'one place alone is no fill');
  const root = scratchTree(t, { 'older-explainer.html': OLDER });
  const file = path.join(root, 'older-explainer.html');
  const result = verb(['draw-pages', `--file=${file}`]);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, `page-unchanged: ${file}\n`);
  assert.equal(fs.readFileSync(file, 'utf8'), OLDER);
});

test('the explainer check finds the same before and after the fill', t => {
  const root = scratchTree(t, { 'analysis/brief-explainer.html': MARKED, 'analysis/product-brief.md': BRIEF });
  const page = path.join(root, 'analysis/brief-explainer.html');
  const source = path.join(root, 'analysis/product-brief.md');
  const before = checkFindings(page, source);
  const drawn = verb(['draw-pages', `--file=${page}`]);
  assert.equal(drawn.code, 0, drawn.stderr);
  assert.equal(drawn.stdout, `page-drawn: ${page}\n`);
  assert.notEqual(fs.readFileSync(page, 'utf8'), MARKED, 'the page was filled');
  assert.deepEqual(checkFindings(page, source), before);
  assert.deepEqual(before, [], 'the fixture explainer passes the check');
  assert.equal(verb(['draw-pages', `--file=${page}`]).stdout, `page-unchanged: ${page}\n`, 'a second fill writes nothing');
});

test('the fill leaves every link a link, and the script\'s rule picks the relative ones, never an in-page anchor or a web address, as those it turns to text', () => {
  const filled = fillExplainer({ text: MARKED, file: 'analysis/brief-explainer.html', run: RUN });
  assert.deepEqual(hrefs(filled), hrefs(MARKED), 'the same links, in the same order');
  const document = fakeDocument({ class: 'fam' });
  const family = runFamily(familyScript(ROOT), { document, window: fakeWindow() });
  const picked = hrefs(MARKED).filter(family.isSibling);
  assert.deepEqual(picked, ['product-brief.md#tldr', 'product-brief.md#what-changes-per-screen-and-step', 'product-brief.md']);
  for (const href of ['#what-the-sample-viewer-gives-you', 'https://example.org/viewer-notes', 'mailto:team@example.org', '/abs/page.html', '']) {
    assert.equal(family.isSibling(href), false, `${href} is not a sibling file`);
  }
});

/** The explainer's links as elements of a page that carries its facts. */
function explainerPage() {
  const links = hrefs(MARKED).map(href => element('a', { href, class: href.startsWith('product') ? 'evidence' : '' }, ['link']));
  const document = fakeDocument({ class: 'fam', 'data-fam-name': 'Explainer', 'data-fam-title': 'Pages sample', 'data-fam-page': 'analysis/brief-explainer.html', 'data-fam-root': '..' }, [element('main', {}, links)]);
  const window = fakeWindow();
  runFamily(familyScript(ROOT), { document, window });
  return { document, window, main: document.body.children.find(child => child.tag === 'main') };
}

test('with the script and no run\'s data an explainer\'s links to sibling pages are plain text; once the data lists the pages they stay links', () => {
  const alone = explainerPage();
  deliver(alone.document, alone.window, null);
  assert.deepEqual(alone.main.children.map(child => [child.tag, child.getAttribute('href') ?? child.className]), [
    ['span', 'fs-plain'],
    ['a', '#what-the-sample-viewer-gives-you'],
    ['span', 'fs-plain'],
    ['a', 'https://example.org/viewer-notes'],
    ['span', 'fs-plain'],
  ]);
  const inRun = explainerPage();
  deliver(inRun.document, inRun.window, { task: { title: 'Pages sample' }, phases: [], pages: [{ kind: 'dashboard', name: 'Dashboard', href: 'dashboard.html', written: true }] });
  assert.ok(inRun.main.children.every(child => child.tag === 'a'), 'in its run every link stays a link');
});
