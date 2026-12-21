import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

import { ROOT, run } from '../helpers.mjs';
import { writeMockupInput } from '../mockup-input.mjs';

// A version's gallery page, `versions/<version>/index.html`, keeps its path and
// stays the turn's `gallery` result. After a publish it hands over to the
// shell at that version with one inline script; with scripts off, and always
// in a preview, it is a plain list of the version's screens. A written
// version's page stays its rendered scope.

const TURN = path.join(ROOT, 'plugins/maister/skills/mockup-studio/scripts/turn.mjs');

function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-gallery-page-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const task = path.join(root, '.maister', 'tasks', 'development', '2026-01-01-task');
  fs.mkdirSync(task, { recursive: true });
  return { root, task, versions: path.join(task, 'analysis', 'mockups', 'versions') };
}

function turn(where, verbName, args = []) {
  const result = run(TURN, [verbName, `--task-path=${where.task}`, ...args], undefined, {}, where.root);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  return JSON.parse(result.stdout);
}

function draft(where, body) {
  const started = turn(where, 'begin');
  if (body.format === 'scope') fs.writeFileSync(path.join(started.version_dir, 'scope.md'), '# Scope\n## In scope\n- The inbox\n');
  writeMockupInput(started.version_dir, body);
  return started.version;
}

const gallery = (where, version) => fs.readFileSync(path.join(where.versions, version, 'index.html'), 'utf8');
const scripts = page => [...page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].map(match => ({ attributes: match[1], body: match[2] }));

/** Where the page's scripts send the browser, run in a sandbox holding only `location`. */
function handedTo(page) {
  const moves = [];
  const location = { replace: url => moves.push(['replace', url]), assign: url => moves.push(['assign', url]) };
  for (const { body } of scripts(page)) vm.runInNewContext(body, { location, window: { location } });
  return moves;
}

test('a published gallery hands over to the shell at its version, replacing the address; a preview\'s page carries no hand-over', t => {
  const where = project(t);
  const version = draft(where, { screens: [{ slug: 'inbox', title: 'Inbox', html: '<main>inbox</main>' }] });
  const preview = turn(where, 'finish', [`--version=${version}`, '--preview']);
  assert.equal(preview.gallery, 'analysis/mockups/versions/v001/index.html');
  assert.deepEqual(scripts(gallery(where, version)), [], 'no script in a preview');

  const published = turn(where, 'finish', [`--version=${version}`]);
  assert.equal(published.gallery, 'analysis/mockups/versions/v001/index.html', 'the gallery\'s path does not move');
  const page = gallery(where, version);
  const found = scripts(page);
  assert.equal(found.length, 1, 'one inline script');
  assert.equal(found[0].attributes.trim(), '', 'it loads nothing');
  assert.deepEqual(handedTo(page), [['replace', '../../index.html#v001']], 'Back does not return to the hand-over');
});

test('with scripts off the gallery is a plain list: heading, note, the shell link, each screen with its marks, no frame and no previous version', t => {
  const where = project(t);
  const first = draft(where, { screens: [{ slug: 'home', title: 'Home', html: '<p>home</p>' }] });
  turn(where, 'finish', [`--version=${first}`]);
  const second = draft(where, {
    note: 'Inbox <and> settings',
    screens: [
      { slug: 'inbox', title: 'Inbox & more', html: '<main>inbox</main>', phone: 'inbox-phone', existing: 'Inbox' },
      { slug: 'inbox-phone', title: 'Inbox on a phone', html: '<main>inbox, stacked</main>' },
    ],
  });
  turn(where, 'finish', [`--version=${second}`]);
  const page = gallery(where, second);
  const plain = page.replace(/<script\b[\s\S]*?<\/script>/g, '');

  assert.match(plain, /<h1>Mockups v002 — 2 of 3 screens changed<\/h1>/);
  assert.match(plain, /<p>Inbox &lt;and&gt; settings<\/p>/, 'the note, escaped');
  assert.match(plain, /<a href="\.\.\/\.\.\/index\.html#v002">Open all versions<\/a>/);
  assert.doesNotMatch(plain, /<iframe\b|Previous version|\.\.\/v001\//, 'no frame, no preview, no previous version');
  assert.doesNotMatch(plain, /<link\b(?! rel="icon" href="data:,">)|<style\b[^>]*\bsrc=|<img\b/, 'nothing loaded from outside');

  const items = [...plain.matchAll(/<li>([\s\S]*?)<\/li>/g)].map(match => match[1]);
  assert.deepEqual(items, [
    '<a href="home.html">Home</a>',
    '<a href="inbox.html">Inbox &amp; more</a> — Changed · <a href="inbox-phone.html">Phone</a> · Not from the current screen',
  ], 'the version\'s screens, each a plain link; a phone version is reached by its screen\'s Phone link');
});

test('a written version\'s page stays its rendered scope, with no hand-over', t => {
  const where = project(t);
  const version = draft(where, { format: 'scope' });
  const result = turn(where, 'finish', [`--version=${version}`]);
  assert.equal(result.gallery, 'analysis/mockups/versions/v001/index.html');
  const page = gallery(where, version);
  assert.match(page, /<title>Written scope v001<\/title>/);
  assert.match(page, /<section id="in-scope">/);
  assert.deepEqual(scripts(page), []);
});

test('a gallery page loads nothing but its empty icon: a stylesheet link is refused, the icon line is not', () => {
  const link = /<link\b(?! rel="icon" href="data:,">)/i;
  assert.ok(link.test('<link rel="stylesheet" href="theme.css">'), 'another link is refused');
  assert.ok(link.test('<link rel="icon" href="favicon.ico">'), 'an icon from a file is refused');
  assert.ok(!link.test('<link rel="icon" href="data:,">'), 'the empty icon is allowed');
});
