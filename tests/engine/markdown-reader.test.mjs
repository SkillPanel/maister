import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { FIXTURES, ROOT } from '../helpers.mjs';
import { blocksHtml, readMarkdown, slugOf } from '../../plugins/maister/skills/workflow-engine/scripts/lib/markdown.mjs';

// The markdown reader the document pages are drawn from: the fixed subset is
// converted as written, anything outside it is shown as the text it is, and
// every heading keeps the anchor the explainer check expects.

const SUBSET = fs.readFileSync(path.join(FIXTURES, 'pages/subset.md'), 'utf8');
const BRIEF = fs.readFileSync(path.join(FIXTURES, 'pages/run/analysis/product-brief.md'), 'utf8');
const html = blocksHtml(readMarkdown(SUBSET));

/** The explainer check's own slug and anchors. The script runs its command line when loaded, so that run is silenced and its exit code put back. */
async function explainerCheck() {
  const write = process.stderr.write;
  const exitCode = process.exitCode;
  process.stderr.write = () => true;
  try {
    return await import(pathToFileURL(path.join(ROOT, 'plugins/maister/skills/orchestrator-framework/scripts/check-explainer.mjs')).href);
  } finally {
    process.stderr.write = write;
    process.exitCode = exitCode;
  }
}

function unescape(text) {
  return text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

test('every row of the subset is converted as written', () => {
  const rows = [
    ['an ATX heading with its slug', '<h2 class="t-sect" id="lists">Lists</h2>'],
    ['a repeated heading suffixed', '<h2 class="t-sect" id="lists-1">Lists</h2>'],
    ['a paragraph whose lines read as one', '<p class="t-read doc-col">A paragraph of two lines\nthat read as one.</p>'],
    ['a line break by two spaces and by a backslash', 'A line that breaks here<br>\nand a line that breaks here<br>\nand the end.'],
    ['a list nested by indentation', '<li>two <ul class="t-body">\n<li>two, nested <ul class="t-body">\n<li>two, nested twice</li>'],
    ['a numbered list nested', '<ol class="t-body">\n<li>first</li>\n<li>second <ol class="t-body">\n<li>second, nested</li>'],
    ['an empty box', '<span class="md-box" data-mark="open">☐</span>still to do'],
    ['a ticked box', '<span class="md-box ok" data-mark="done">☑</span>done'],
    ['a struck box', '<span class="md-box" data-mark="struck">☒</span>struck'],
    ['a table aligned by its separator', '<th style="text-align:left">Left</th><th style="text-align:center">Centre</th><th style="text-align:right">Right</th>'],
    ['an escaped pipe in a cell', '<td style="text-align:left"><code>x | y</code></td>'],
    ['a table in its box', '<div class="scrollbox"><table class="doc-tbl">'],
    ['a tilde fence', '<pre class="diagram bf-diagram"><code>tilde fence</code></pre>'],
    ['an indented block', '<pre class="diagram bf-diagram"><code>indented code\n  kept as it is</code></pre>'],
    ['a block quote converted by the same rules', '<blockquote class="why">\n<p class="t-read doc-col">A quoted line with <em>emphasis</em>.</p>\n<ul class="t-body">\n<li>a list inside</li>'],
    ['inline code', '<code>inline code</code>'],
    ['emphasis both ways', '<em>emphasis</em>, <em>emphasis too</em>'],
    ['strong both ways', '<strong>strong</strong>, <strong>strong too</strong>'],
    ['an underscore inside a word kept', 'snake_case_word'],
    ['an in-page anchor as a link', '<a href="#lists">link to a section</a>'],
    ['a web address as a span', '<span class="fam-link" data-kind="web" data-href="https://example.org/page">web link</span>'],
    ['another scheme as its text alone', 'a mail link and'],
    ['a relative path as a file span', '<span class="fam-link" data-kind="file" data-href="notes.md">file</span>'],
    ['a picture beside the page', '<img src="shots/screen.png" alt="a picture" loading="lazy">'],
    ['a picture from elsewhere as its text', 'a remote picture https://example.org/picture.png'],
    ['a backslash before a mark', 'An escaped *star* and _underscore_ and # hash.'],
  ];
  for (const [what, expected] of rows) assert.ok(html.includes(expected), `${what}: ${expected}\n--- in ---\n${html}`);
  assert.equal(html.match(/<hr>/g).length, 3, 'a line of three -, * or _ is a rule');
  assert.doesNotMatch(html, /mailto:/, 'an address of any other scheme is not in the page');
  assert.doesNotMatch(html, /<input\b/, 'a box is never a form control');
});

test('text outside the subset is shown as the text it is, escaped, and nothing is dropped', () => {
  assert.ok(html.includes('&lt;div class=&quot;raw&quot;&gt;raw HTML&lt;/div&gt;'), 'raw HTML is escaped and shown');
  assert.doesNotMatch(html, /<div class="raw">/, 'no raw HTML reaches the page');
  assert.ok(html.includes('A setext heading\n================'), 'a setext heading is a paragraph');
  assert.ok(html.includes('A footnote[^1] and a [reference link][ref].'), 'a footnote and a reference link keep their characters');
  assert.ok(html.includes('[^1]: The footnote.'));
  // Every word of the document but a link's address and a fence's info word is on the page.
  const words = SUBSET.replace(/\]\([^)]*\)/g, ']').replace(/^```\w+$/m, '```').match(/[A-Za-z]{4,}/g);
  const shown = unescape(html.replace(/<[^>]+>/g, ' '));
  for (const word of words) assert.ok(shown.includes(word), `the word ${word} is on the page`);
});

test('a fenced block is kept character for character', () => {
  const blocks = readMarkdown(SUBSET);
  const code = blocks.find(block => block.type === 'code');
  assert.equal(code.text, '  keep   every\n\ttab and <tag> & space  ');
  const pre = /<pre class="diagram bf-diagram"><code>([\s\S]*?)<\/code><\/pre>/.exec(html)[1];
  assert.equal(unescape(pre), code.text);
});

test('the anchors equal the explainer check\'s on the same documents', async () => {
  const check = await explainerCheck();
  for (const [name, text] of [['subset', SUBSET], ['brief', BRIEF]]) {
    const ids = new Set();
    const walk = list => {
      for (const block of list) {
        if (block.type === 'heading') ids.add(block.id);
        if (block.type === 'quote') walk(block.blocks);
        if (block.type === 'list') for (const item of block.items) walk(item.blocks);
      }
    };
    walk(readMarkdown(text));
    assert.deepEqual([...ids].sort(), [...check.markdownAnchors(text)].sort(), name);
  }
  for (const heading of ['A — B', 'Use `draw-pages` and *marks*', 'See [the page](x.md)', 'Open Questions / Risks', 'Zażółć gęślą jaźń']) {
    assert.equal(slugOf(heading), check.slug(heading), heading);
  }
  assert.equal(slugOf('A — B'), 'a--b');
});

test('the reader is pure: the same text gives the same blocks, and a carriage return changes nothing', () => {
  assert.deepEqual(readMarkdown(SUBSET), readMarkdown(SUBSET));
  // Both copies are made from whatever the checkout holds, CRLF on Windows included: a CR added
  // before a CRLF would make `\r\r\n`, which is two line endings, a blank line, and no longer the same text.
  const lf = BRIEF.replace(/\r\n/g, '\n');
  assert.deepEqual(readMarkdown(lf.replace(/\n/g, '\r\n')), readMarkdown(lf));
});
