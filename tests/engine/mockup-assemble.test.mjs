import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ROOT } from '../helpers.mjs';
import { readPage } from '../../plugins/maister/skills/mockup-studio/scripts/lib/assemble.mjs';
import { renderPage } from '../../plugins/maister/skills/mockup-studio/scripts/lib/render.mjs';

// The mockup studio's pure assembly module, imported directly: no I/O, so each
// case is a string in and a value out. A page is read back from the frame the
// page writer draws it in, the template filled by `renderPage`.

const TEMPLATE = fs.readFileSync(path.join(ROOT, 'plugins/maister/skills/mockup-studio/assets/template.html'), 'utf8');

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
