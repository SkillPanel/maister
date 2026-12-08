import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ROOT } from '../helpers.mjs';
import {
  filterStyles, joinStyles, markupNames, markupProblem, mergeStyles, overrideKeys, readPage, styleDrift, usesKey,
} from '../../plugins/maister/skills/mockup-studio/scripts/lib/assemble.mjs';
import { renderPage } from '../../plugins/maister/skills/mockup-studio/scripts/lib/render.mjs';

// The studio's pure assembly module, imported directly: the rule model, the
// merge by selector, the class-and-id filter, drift and override keys, page
// read-back and the markup checks. No child process and no file but the
// page template, read once for the round trip.

const TEMPLATE = fs.readFileSync(path.join(ROOT, 'plugins/maister/skills/mockup-studio/assets/template.html'), 'utf8');
const lines = css => css.split('\n');

test('merge keeps the longest text per key at its first-seen place', () => {
  const merged = mergeStyles(['.a { color: red; }\n.b { x: 1; }', '.c { y: 2; }\n.a { color: red; margin: 0; }']);
  assert.deepEqual(lines(merged), ['.a { color: red; margin: 0; }', '.b { x: 1; }', '.c { y: 2; }']);
  assert.equal(mergeStyles(['.a  ,\n .b { x: 1 }', '.a , .b {x:1}']), '.a  ,\n .b { x: 1 }', 'a selector list is one key, its whitespace collapsed');
  assert.equal(mergeStyles(['/* a note */ .a { x: 1 }']), '.a { x: 1 }', 'comments are removed');
});

test('merge combines conditional groups of one prelude, keeps each font face and puts an import first', () => {
  const merged = mergeStyles([
    '@media (max-width: 600px) { .a { x: 1 } }\n@font-face { font-family: One; src: url(one.woff2); }',
    '.b { y: 2 }\n@media (max-width:  600px) { .a { x: 1; z: 3 } .c { w: 4 } }\n@font-face { font-family: Two; src: url(two.woff2); }\n@import url("theme.css");',
  ]);
  assert.deepEqual(lines(merged), [
    '@import url("theme.css");',
    '@media (max-width: 600px) {',
    '.a { x: 1; z: 3 }',
    '.c { w: 4 }',
    '}',
    '@font-face { font-family: One; src: url(one.woff2); }',
    '.b { y: 2 }',
    '@font-face { font-family: Two; src: url(two.woff2); }',
  ]);
  assert.equal(mergeStyles(['@media print { .a { x: 1 } }']), '@media print { .a { x: 1 } }', 'a group seen once is kept as written');
});

test('the filter drops a rule whose names are all absent and keeps every other kind of item', () => {
  const css = [
    '@import url("t.css");',
    ':root { --brand: red; }',
    'p { margin: 0; }',
    '.gone { x: 1; }',
    '.here { x: 2; }',
    '@font-face { font-family: F; src: url(f.woff2); }',
    '@keyframes spin { from { transform: none; } to { transform: rotate(1turn); } }',
  ].join('\n');
  const kept = filterStyles(css, markupNames('<p class="here">x</p>'));
  assert.deepEqual(lines(kept), [
    '@import url("t.css");',
    ':root { --brand: red; }',
    'p { margin: 0; }',
    '.here { x: 2; }',
    '@font-face { font-family: F; src: url(f.woff2); }',
    '@keyframes spin { from { transform: none; } to { transform: rotate(1turn); } }',
  ]);
});

test('the filter works inside @media, @container and @supports and drops a group left empty', () => {
  const css = '@media (max-width: 600px) { .a { x: 1 } .b { y: 2 } }\n@container (max-width: 500px) { .b { z: 3 } }\n@supports (display: grid) { .a { g: 1 } }';
  assert.deepEqual(lines(filterStyles(css, markupNames('<div class="a"></div>'))), [
    '@media (max-width: 600px) {',
    '.a { x: 1 }',
    '}',
    '@supports (display: grid) { .a { g: 1 } }',
  ]);
});

test('the template\'s ids and a phone page\'s class are always present', () => {
  const css = '#mockup-container { a: 1 }\n#still { b: 2 }\n#mockup-content > .x { c: 3 }\nbody.phone .y { d: 4 }';
  assert.deepEqual(lines(filterStyles(css, markupNames(''))), ['#mockup-container { a: 1 }', '#still { b: 2 }', '#mockup-content > .x { c: 3 }']);
  assert.ok(filterStyles(css, markupNames('', { phone: true })).includes('body.phone .y { d: 4 }'));
});

test('the filter errs toward keeping: functional pseudo-classes, selector lists and escapes', () => {
  const names = markupNames('<div class="card md:flex" id=main></div>');
  const keeps = [
    '.card:not(.absent) { a: 1 }',
    '.absent, .card { b: 2 }',
    '.absent, p { c: 3 }',
    ':is(.absent, .other) { d: 4 }',
    '.md\\:flex { e: 5 }',
    '#main { f: 6 }',
    '.card [data-x=".absent"] { g: 7 }',
  ];
  for (const rule of keeps) assert.equal(filterStyles(rule, names), rule, rule);
  assert.equal(filterStyles('.absent:hover { h: 8 }', names), '', 'a name outside the parentheses still counts');
  assert.equal(filterStyles('.absent { i: 9 }', markupNames('<p class=\'absent\'>')), '.absent { i: 9 }', 'a single-quoted class');
});

test('drift gives the keys added, removed and changed by collapsed text, and override the keys both define', () => {
  const before = '.a { x: 1 }\n.b { y: 2 }\n@media (max-width: 600px) { .c { z: 3 } }';
  const after = '.a {  x: 1 }\n.b { y: 3 }\n@media (max-width: 600px) { .d { w: 4 } }\np { q: 1 }';
  const drift = styleDrift(before, after);
  assert.deepEqual(drift.map(each => [each.key, each.change]), [
    ['.b', 'changed'],
    ['@media (max-width: 600px) .d', 'added'],
    ['p', 'added'],
    ['@media (max-width: 600px) .c', 'removed'],
  ]);
  const onC = markupNames('<i class="c"></i>');
  assert.deepEqual(drift.filter(each => usesKey(each, onC)).map(each => each.key), ['p', '@media (max-width: 600px) .c'], 'an element rule reaches every page');
  assert.deepEqual(overrideKeys('.a { x: 1 }\n.b { y: 2 }', '.b { y: 9 }\n.e { v: 1 }'), ['.b']);
});

test('join puts a later text\'s import ahead and keeps the texts as written otherwise', () => {
  assert.equal(joinStyles(['/* base */\n.a { x: 1 }', '', '.b { y: 2 }']), '/* base */\n.a { x: 1 }\n.b { y: 2 }');
  assert.deepEqual(lines(joinStyles(['.a { x: 1 }', '@import url(more.css);\n.b { y: 2 }'])), ['@import url(more.css);', '.a { x: 1 }', '.b { y: 2 }']);
});

test('unbalanced text is kept as one trailing item, never lost', () => {
  assert.deepEqual(lines(filterStyles('.gone { x: 1 }\n.open { y: 2', markupNames(''))), ['.open { y: 2']);
  assert.equal(filterStyles('.a { content: "}"; }', markupNames('<b class="a">')), '.a { content: "}"; }', 'a brace in a string does not close the rule');
});

test('a page read back gives the styles and the markup it was drawn from, as written', () => {
  const screens = [
    { slug: 'home', title: 'Home', css: '.card{color:red}\n@media (max-width: 600px){.card{color:blue}}', html: '<header><h1>Home</h1></header>\n<main class="page"><div>one</div><div>two</div></main>', phone: 'home-phone' },
    { slug: 'home-phone', title: 'Home', css: '', html: '' },
    { slug: 'odd', title: 'Odd', css: '.a::after{content:"$&"}', html: '<p>costs $& and </div></main> inside</p>' },
  ];
  for (const screen of screens) {
    const page = renderPage(TEMPLATE, screen, screens);
    assert.deepEqual(readPage(page), { css: screen.css, html: screen.html }, screen.slug);
  }
});

test('a page without the frame reads as none', () => {
  const page = renderPage(TEMPLATE, { slug: 'a', title: 'A', css: 'p{}', html: '<p>a</p>' }, []);
  for (const [what, text] of [
    ['an empty file', ''],
    ['a page of another kind', '<!doctype html><title>x</title><p>x</p>'],
    ['a container with no style element', page.replace('<main id="mockup-container"><style>', '<main id="mockup-container">')],
    ['a style element never closed', page.replace(/<\/style>\n<div id="mockup-content">/, '\n<div id="mockup-content">')],
    ['no content element after the styles', page.replace('\n<div id="mockup-content">', '\n<div id="other">')],
    ['a container never closed', page.replace('</div></main>', '</div>')],
  ]) {
    assert.equal(readPage(text), null, what);
  }
});

test('the markup checks refuse a whole document, a style element and the template\'s ids, by tag-name boundary', () => {
  assert.match(markupProblem('<!DOCTYPE html><p>x</p>'), /whole document.*<!DOCTYPE/);
  assert.match(markupProblem('<html lang="en"></html>'), /whole document/);
  assert.match(markupProblem('<head><title>x</title></head>'), /<head tag/);
  assert.match(markupProblem('<body>x</body>'), /<body tag/);
  assert.match(markupProblem('<p>x</p><style>.a{}</style>'), /<style> element/);
  assert.match(markupProblem('<div id="mockup-content">x</div>'), /"mockup-content"/);
  assert.match(markupProblem('<div id=still></div>'), /"still"/);
  assert.equal(markupProblem('<header class="bar"><h1>x</h1></header><bodyguard>y</bodyguard><div data-id="still"></div>'), null);
});
