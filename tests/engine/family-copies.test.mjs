import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ROOT } from '../helpers.mjs';

// `family.css` and `family.js` are the one source of the family's look and
// script. The dashboard carries copies of them, which this test holds equal to
// the source, compared with line ends normalised; an edit of one copy alone
// fails here and never ships. The mockup viewer carries two copies of its own:
// the bar's styles and the whole script.

const ASSETS = path.join(ROOT, 'plugins/maister/skills/orchestrator-framework/assets');
const SHELL = path.join(ROOT, 'plugins/maister/skills/mockup-studio/assets/shell.html');

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const css = read(path.join(ASSETS, 'family.css'));
const js = read(path.join(ASSETS, 'family.js'));

/** The text between two marker lines, which each occur exactly once in `text`. */
function span(text, open, close, where) {
  assert.equal(text.split(open).length - 1, 1, `${where}: ${open} occurs once`);
  assert.equal(text.split(close).length - 1, 1, `${where}: ${close} occurs once`);
  const from = text.indexOf(open) + open.length;
  const to = text.indexOf(close);
  assert.ok(to > from, `${where}: ${open} comes before ${close}`);
  return text.slice(from, to).replace(/^\n/, '').replace(/\n$/, '');
}

const whole = text => text.replace(/\n$/, '');

test('the dashboard page\'s style element holds family.css whole, between its two marker lines', () => {
  const html = read(path.join(ASSETS, 'dashboard.html'));
  assert.equal(span(html, '/* family:styles */', '/* /family:styles */', 'dashboard.html'), whole(css));
});

test('the dashboard\'s script holds family.js whole, between its two marker lines, before its own code', () => {
  const script = read(path.join(ASSETS, 'dashboard.js'));
  assert.equal(span(script, '// family:bar', '// /family:bar', 'dashboard.js'), whole(js));
  assert.ok(script.startsWith('// family:bar\n'), 'the family\'s script comes first');
});

test('the mockup viewer\'s style element holds the bar part of family.css, between its marker lines', () => {
  const shell = read(SHELL);
  const style = shell.slice(shell.indexOf('<style>'), shell.indexOf('</style>'));
  const wanted = span(css, '/* family:bar */', '/* /family:bar */', 'family.css');
  assert.equal(span(style, '/* family:bar */', '/* /family:bar */', 'shell.html style'), wanted);
});

test('the mockup viewer\'s script holds family.js whole, between its marker lines, and never starts it', () => {
  const shell = read(SHELL);
  assert.equal(span(shell, '// family:bar', '// /family:bar', 'shell.html'), whole(js));
  assert.doesNotMatch(shell, /<body[^>]*data-fam-name/, 'the shell never carries the attribute that starts the script');
});

test('family.css holds its bar part once, first, and every class it names there is the root class, its dark side, or starts fam-', () => {
  const bar = span(css, '/* family:bar */', '/* /family:bar */', 'family.css');
  assert.ok(css.startsWith('/* family:bar */\n'), 'the bar part comes first');
  const classes = new Set([...bar.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/\.([a-zA-Z][\w-]*)/g)].map(match => match[1]));
  for (const name of classes) assert.ok(name === 'fam' || name === 'dark' || name.startsWith('fam-'), `the bar part names .${name}`);
  for (const rule of bar.replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{}]+\{/g) ?? []) {
    const selectors = rule.slice(0, -1).trim();
    if (selectors.startsWith('@')) continue;
    for (const selector of selectors.split(',')) assert.match(selector.trim(), /^\.fam\b/, `${selector.trim()} sits under the root class`);
  }
});

test('no class of the bar part is a selector of the mockup viewer\'s own rules', () => {
  const bar = span(css, '/* family:bar */', '/* /family:bar */', 'family.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const ours = new Set([...bar.matchAll(/\.([a-zA-Z][\w-]*)/g)].map(match => match[1]));
  const shell = read(SHELL);
  const style = shell.slice(shell.indexOf('<style>'), shell.indexOf('</style>'));
  const copy = style.includes('/* family:bar */') ? style.slice(0, style.indexOf('/* family:bar */')) + style.slice(style.indexOf('/* /family:bar */')) : style;
  const theirs = new Set([...copy.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/\.([a-zA-Z][\w-]*)/g)].map(match => match[1]));
  for (const name of ours) assert.ok(!theirs.has(name), `.${name} is a selector of the viewer's own rules`);
});
