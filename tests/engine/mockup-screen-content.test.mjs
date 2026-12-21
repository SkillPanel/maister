// The content of a screen's markup (mockup-studio's scripts/lib/screen-content.mjs):
// what a clickable version compares to tell a changed screen from a restyled one.

import test from 'node:test';
import assert from 'node:assert/strict';

import { screenContent } from '../../plugins/maister/skills/mockup-studio/scripts/lib/screen-content.mjs';

test('the visible text, whatever the tags, classes, inline styles and whitespace around it', () => {
  const rendered = '<section class="summary"><ul><li>Desk lamp <span>24.00</span></li></ul><p class="total">Total</p></section>';
  const drawn = '<div class="card" style="color: red">\n  <h2>Desk\tlamp</h2>  <b>24.00</b>\n<strong data-x="1">Total</strong></div>';
  assert.equal(screenContent(rendered), 'Desk lamp 24.00 Total');
  assert.equal(screenContent(drawn), screenContent(rendered));
  assert.notEqual(screenContent('<p>Total due</p>'), screenContent('<p>Total</p>'));
});

test('a tag stands for a space, so words on either side of an element never run together', () => {
  assert.equal(screenContent('<p>One</p><p>Two</p>'), 'One Two');
  assert.equal(screenContent('One<br>Two'), 'One Two');
});

test('the values of alt, placeholder, value, aria-label and title are content; every other attribute is not', () => {
  const html = '<img src="a.png" alt="A lamp" class="hero"><input placeholder=\'Search books\' value=Dune name="q">'
    + '<button aria-label="Close" title="Close the panel" data-id="7" style="x">×</button>';
  assert.equal(screenContent(html), 'A lamp Search books Dune Close Close the panel ×');
  assert.equal(screenContent('<img src="b.png" alt="A lamp">'), screenContent('<IMG ALT="A lamp" SRC="a.png">'));
  assert.notEqual(screenContent('<input placeholder="Search">'), screenContent('<input placeholder="Find">'));
  assert.equal(screenContent('<a href="/x?a>b" title="Next">Go</a>'), 'Next Go', 'a > inside a quoted value ends no tag');
});

test('style and script bodies and comments are left out', () => {
  const html = '<style>.a { content: "Hidden"; }</style><p>Shown</p><!-- Not shown --><script>const t = "<p>No</p>";</script>';
  assert.equal(screenContent(html), 'Shown');
});

test('the common character references are decoded once', () => {
  assert.equal(screenContent('<p>Fish &amp; chips &lt;3 &gt; &quot;q&quot; it&#39;s &apos;a&apos;&nbsp;b &#169; &#x263A;</p>'), 'Fish & chips <3 > "q" it\'s \'a\' b © ☺');
  assert.equal(screenContent('&amp;lt;'), '&lt;', 'one pass: never decoded twice');
  assert.equal(screenContent('<p title="A &amp; B">x</p>'), 'A & B x');
  assert.equal(screenContent('&copy; &#0; &bogus;'), '&copy; &#0; &bogus;', 'any other reference is kept as written');
});

test('empty and missing markup read as no content', () => {
  assert.equal(screenContent(''), '');
  assert.equal(screenContent(undefined), '');
  assert.equal(screenContent('<div class="x"> \n </div>'), '');
});
