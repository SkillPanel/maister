import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ROOT } from '../helpers.mjs';
import {
  filterStyles, joinStyles, markupNames, markupProblem, mergeStyles, overrideKeys, readPage, replaceRegion, restyle, styleDrift, usesKey,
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

test('a page checked out with Windows line endings reads back as the page it was drawn as, its line endings kept', () => {
  const screen = { slug: 'home', title: 'Home', css: '.card{color:red}\n.row{gap:4px}', html: '<header>\n<h1>Home</h1>\n</header>' };
  const crlf = text => text.replace(/\r?\n/g, '\r\n');
  const page = crlf(renderPage(TEMPLATE, screen, [screen]));
  assert.match(page, /<\/style>\r\n<div id="mockup-content">/, 'the frame carries a CR before its line break');
  assert.deepEqual(readPage(page), { css: crlf(screen.css), html: crlf(screen.html) });
  assert.equal(readPage(page.replace('\r\n<div id="mockup-content">', '\r\r\n<div id="mockup-content">')), null, 'one CR only');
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

// ---------------------------------------------------------------------------
// replaceRegion: the element carrying data-region, found by a forward scan.
// ---------------------------------------------------------------------------

test('replaceRegion replaces the whole element, counting same-name nesting and never mistaking <divider> for <div', () => {
  const page = '<main><div data-region="list"><div class="row">a</div><divider>x</divider><div>b</div></div><p>after</p></main>';
  assert.deepEqual(replaceRegion(page, 'list', '<p>new</p>'), { html: '<main><p>new</p><p>after</p></main>' });
  assert.deepEqual(replaceRegion('<DIV data-region=\'a\'><div></DIV></div>tail', 'a', 'X'), { html: 'Xtail' });
});

test('replaceRegion takes a void element or a self-closed tag alone, and removes the element for empty html', () => {
  assert.deepEqual(replaceRegion('<p>a</p><img data-region="pic" src="x.png"><p>b</p>', 'pic', '<img src="y.png">'), { html: '<p>a</p><img src="y.png"><p>b</p>' });
  assert.deepEqual(replaceRegion('<p>a</p><span data-region="gap" /><p>b</p>', 'gap', ''), { html: '<p>a</p><p>b</p>' });
  assert.deepEqual(replaceRegion('<p>a</p><ul data-region="nav"><li>x</li></ul><p>b</p>', 'nav', ''), { html: '<p>a</p><p>b</p>' });
});

test('replaceRegion matches data-region only as an attribute of a start tag, never in text or another value', () => {
  assert.deepEqual(replaceRegion('<p>data-region="a"</p><p title=\'data-region="a"\'>x</p>', 'a', 'X'), { problem: 'not-found' });
  assert.deepEqual(replaceRegion('<p data-region="a2">x</p>', 'a', 'X'), { problem: 'not-found' });
  assert.deepEqual(replaceRegion('<p title="a > b" data-region="a">x</p>', 'a', 'X'), { html: 'X' });
});

test('replaceRegion skips comments and script contents, and reports an unclosed element and two carriers', () => {
  assert.deepEqual(replaceRegion('<div data-region="a"><!-- </div> --><script>"</div>"</script>x</div>y', 'a', ''), { html: 'y' });
  assert.deepEqual(replaceRegion('<div data-region="a"><div>x</div>', 'a', ''), { problem: 'not-closable' });
  assert.deepEqual(replaceRegion('<div data-region="a">1</div><p data-region="a">2</p>', 'a', ''), { problem: 'two' });
});

test('replaceRegion takes a tag name holding pattern characters as plain text', () => {
  assert.deepEqual(replaceRegion('<x-a( data-region="r"><p>hi</p></x-a(>tail', 'r', ''), { html: 'tail' });
  assert.deepEqual(replaceRegion('<x[*+ data-region="r"><x[*+>a</x[*+></X[*+>tail', 'r', 'Y'), { html: 'Ytail' });
  assert.deepEqual(replaceRegion('<x-a( data-region="r"><p>hi</p></x-a>', 'r', ''), { problem: 'not-closable' });
});

test('replaceRegion reads a nested start tag to its end, so a < in a quoted value opens nothing', () => {
  assert.deepEqual(replaceRegion('<DIV data-region=r>a<div title="<div>">b</div></DIV>tail', 'r', ''), { html: 'tail' });
  assert.deepEqual(replaceRegion('<div data-region="r"><span data-x=\'<div a="1">\'>b</span></div><p>after</p>', 'r', 'X'), { html: 'X<p>after</p>' });
});

test('restyle: a carried screen takes the rules the stylesheet adds or changes, keeps a rule it no longer defines, and is left as it was when nothing reaches it', () => {
  const names = markupNames('<ul class="list"><li class="row">a</li></ul>');
  const css = '.list { margin: 0; }\n@media (max-width: 600px) { .row { padding: 0; } }';
  assert.deepEqual(restyle(css, '.list { margin: 0; }\n@media (max-width: 600px) { .row { padding: 0; } }\n.form { x: 1; }', names), { css, restyled: false }, 'a rule the screen cannot use reaches nothing');
  assert.deepEqual(restyle(css, '', names), { css, restyled: false }, 'a removal alone restyles nothing');
  const changed = restyle(css, '.list { margin: 1rem; }\n@media (max-width: 600px) { .row { padding: 0; } }', names);
  assert.deepEqual(changed, { css: '.list { margin: 1rem; }\n@media (max-width: 600px) { .row { padding: 0; } }', restyled: true });
  const mixed = restyle(css, '.list { margin: 1rem; }', names);
  assert.equal(mixed.restyled, true);
  assert.match(mixed.css, /^\.list \{ margin: 1rem; \}/);
  assert.match(mixed.css, /@media \(max-width: 600px\) \{ \.row \{ padding: 0; \} \}/, 'the rule the stylesheet dropped is kept, under its group');
});
