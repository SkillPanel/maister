import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ROOT, run } from '../helpers.mjs';
import { CAPTURE } from '../../plugins/maister/skills/mockup-studio/scripts/lib/shapes.mjs';

// The bare page a turn writes for each screen: the screen alone, no script, both
// anchors, and one empty element a reader targets (`#still`) to see the page after
// its motion has ended. Each turn runs the real `turn.mjs` as a child process on a
// scratch project, the way the skill runs it.

const SKILL = path.join(ROOT, 'plugins/maister/skills/mockup-studio');
const TURN = path.join(SKILL, 'scripts/turn.mjs');
const FRAMES = path.join(SKILL, 'scripts/frames.mjs');
const TEMPLATE = fs.readFileSync(path.join(SKILL, 'assets/template.html'), 'utf8');

function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-bare-page-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const task = path.join(root, '.maister', 'tasks', 'development', '2026-01-01-task');
  fs.mkdirSync(task, { recursive: true });
  return { root, task, versions: path.join(task, 'analysis', 'mockups', 'versions'), out: path.join(task, 'analysis', 'mockups') };
}

function turn(where, verb, args = []) {
  const result = run(TURN, [verb, `--task-path=${where.task}`, ...args], undefined, {}, where.root);
  let json = null;
  try {
    json = JSON.parse(result.stdout);
  } catch {
    // no JSON: asserted by the test
  }
  return { ...result, json };
}

const turnFile = body => ({ note: 'a note', format: 'html', fidelity: 'sketch', grounding: { digest: null, stale: false }, ...body });

function wholeTurn(where, body, prepare) {
  const started = turn(where, 'begin');
  assert.equal(started.code, 0, started.stdout + started.stderr);
  if (prepare) prepare(started.json.version_dir);
  fs.writeFileSync(path.join(started.json.version_dir, '.turn.json'), JSON.stringify(turnFile(body)));
  const finished = turn(where, 'finish', [`--version=${started.json.version}`]);
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  return { dir: started.json.version_dir, version: started.json.version };
}

const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8');

test('a page holds no script element and keeps both anchors', t => {
  const where = project(t);
  const { dir } = wholeTurn(where, { screens: [{ slug: 'home', title: 'Home', html: '<main>home</main>' }] });
  const page = read(dir, 'home.html');
  assert.doesNotMatch(page, /<script\b/i);
  assert.match(page, /<main id="mockup-container"><style><\/style>\s*<div id="mockup-content"><main>home<\/main><\/div><\/main>/);
  assert.doesNotMatch(page, /annotation|screen-nav|data-screen|<nav\b/);
});

test('the still element comes before the container, and its rule holds under the fragment and the reduced-motion setting', t => {
  const where = project(t);
  const { dir } = wholeTurn(where, { screens: [{ slug: 'home', title: 'Home', html: '<p>home</p>' }] });
  const page = read(dir, 'home.html');
  assert.ok(page.indexOf('<div id="still"></div>') > 0 && page.indexOf('<div id="still"></div>') < page.indexOf('<main id="mockup-container">'));
  const sheet = page.slice(page.indexOf('<style>'), page.indexOf('</style>'));
  const declarations = ['animation-delay: 0s', 'animation-duration: 0.001s', 'animation-iteration-count: 1', 'transition-delay: 0s', 'transition-duration: 0s', 'scroll-behavior: auto'];
  const targeted = sheet.match(/([^{}]*#still:target[^{}]*)\{([^}]*)\}/);
  assert.ok(targeted, 'a rule under the fragment');
  const media = sheet.match(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?\})\s*\}/);
  assert.ok(media, 'a rule under the reduced-motion setting');
  for (const body of [targeted[2], media[1]]) {
    for (const declaration of declarations) assert.ok(body.includes(`${declaration} !important;`), `${declaration} is important`);
  }
  assert.match(targeted[1], /::before/);
  assert.match(targeted[1], /::after/);
});

test('the fragment in the template is the published still fragment', () => {
  assert.equal(CAPTURE.still_fragment, 'still');
  const ids = [...TEMPLATE.matchAll(/id="([^"]+)"/g)].map(match => match[1]);
  assert.ok(ids.includes(CAPTURE.still_fragment));
  assert.ok(TEMPLATE.includes(`#${CAPTURE.still_fragment}:target`));
  assert.doesNotMatch(TEMPLATE, /<script\b/i);
  assert.deepEqual([...new Set(TEMPLATE.match(/\{\{[A-Z]+\}\}/g))].sort(), ['{{BODY}}', '{{CONTENT}}', '{{TITLE}}']);
});

test('a prototype scene\'s still page carries the rule and the working prototype page is not touched', t => {
  const where = project(t);
  const fixture = path.join(ROOT, 'tests/fixtures/mockup-studio/prototype.html');
  const { dir } = wholeTurn(where, { fidelity: 'prototype' }, versionDir => {
    fs.copyFileSync(fixture, path.join(versionDir, 'prototype.html'));
    const frames = run(FRAMES, ['export', `--version-dir=${versionDir}`]);
    assert.equal(frames.code, 0, frames.stdout + frames.stderr);
  });
  for (const slug of ['order-summary', 'empty-cart']) {
    const page = read(dir, `${slug}.html`);
    assert.ok(page.includes('<div id="still"></div>'));
    assert.match(page, /#still:target/);
    assert.doesNotMatch(page, /<script\b/i);
  }
  assert.equal(read(dir, 'prototype.html'), fs.readFileSync(fixture, 'utf8'));
  assert.doesNotMatch(read(dir, 'prototype.html'), /#still:target/);
});

test('the flat copy is the same text as the version\'s page', t => {
  const where = project(t);
  const { dir } = wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html: '<p>a</p>' }, { slug: 'b', title: 'B', html: '<p>b</p>', phone: 'a' }] });
  for (const slug of ['a', 'b']) assert.equal(read(where.out, `${slug}.html`), read(dir, `${slug}.html`));
});

test('annotations are kept in .mockups.json as sent and drawn on no page', t => {
  const where = project(t);
  const annotations = [{ selector: 'p', note: 'a <b>note</b>' }];
  const { dir } = wholeTurn(where, { screens: [{ slug: 'a', title: 'A', html: '<p>a</p>', annotations }] });
  assert.deepEqual(JSON.parse(read(dir, '.mockups.json')).mockups[0].annotations, annotations);
  const page = read(dir, 'a.html');
  assert.doesNotMatch(page, /a <b>note|a &lt;b&gt;note|annotation/);
  assert.doesNotMatch(read(dir, 'index.html'), /a &lt;b&gt;note/);
});
