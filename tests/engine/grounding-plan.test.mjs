import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ROOT, agyRoot, codexRoot, opencodeRoot, run, variantRoot } from '../helpers.mjs';
import { MAX_DRAWERS, compareFrame, frameHash, frameRecord, groundPlan, hashSource } from '../../plugins/maister/skills/mockup-studio/scripts/lib/grounding.mjs';
import { FRAME_FACTS, FRAME_SHAPE, GROUND_PLAN, departures } from '../../plugins/maister/skills/mockup-studio/scripts/lib/shapes.mjs';

// `--ground` draws only what changed. `ground-status` prints the plan as data,
// `ground-clear --plan` clears only what the plan draws, each drawing agent
// writes its own `.sources/<group>.json`, and `ground-seal` keeps every page
// the refresh did not draw as it was sealed and records `last_build`.
// `ground-ask` prints the one question a person is asked, before a full
// rebuild of a pack that is there.

const TURN = 'skills/mockup-studio/scripts/turn.mjs';
const SOURCE_TURN = path.join(ROOT, 'plugins/maister', TURN);

/** A sealed pack's document: a theme, a shell, strings and the given references. */
function sealedDocument(references, extra = []) {
  const screens = [...new Set(references.flatMap(each => each.sources))].map(source => ({ path: source, hash: 'h', kind: 'screen' }));
  return {
    schema_version: 1,
    sources: [
      { path: 'src/theme.css', hash: 'h', kind: 'theme' },
      { path: 'src/layout.tsx', hash: 'h', kind: 'shell' },
      { path: 'src/en.json', hash: 'h', kind: 'i18n' },
      ...screens,
      ...extra,
    ],
    images: [],
    references,
  };
}

const ref = (slug, ...sources) => ({ slug, title: slug.toUpperCase(), sources });

test('plan: a full rebuild for a missing pack, a frame that differs, --all or an older schema, and asked only for a pack that is there', () => {
  const doc = sealedDocument([ref('a', 'src/a.tsx'), ref('b', 'src/b.tsx')]);
  const cases = [
    [groundPlan(null, {}), ['pack-missing'], false],
    [groundPlan(null, {}, { malformed: true }), ['pack-malformed'], true],
    [groundPlan(doc, {}, { unfinished: true }), ['build-unfinished'], false],
    [groundPlan(doc, {}, { all: true }), ['asked'], true],
    [groundPlan(doc, { changed: ['src/theme.css'] }, { frameChanged: ['tokens-changed'] }), ['tokens-changed'], true],
    [groundPlan(doc, { gone: ['src/layout.tsx'] }, { frameChanged: ['shell-changed'] }), ['shell-changed'], true],
    [groundPlan(doc, {}, { schemaOlder: true }), ['schema-older'], true],
  ];
  for (const [plan, why, asks] of cases) {
    assert.deepEqual(departures(plan, { type: 'object', keys: GROUND_PLAN }, 'plan'), [], 'the plan has its declared shape');
    assert.equal(plan.kind, 'full');
    assert.deepEqual(plan.why, why);
    assert.equal(plan.asks, asks, why.join());
    assert.equal(plan.frame, true);
  }
  const full = groundPlan(doc, {}, { all: true });
  assert.deepEqual(full.redraw.map(each => [each.slug, each.why]), [['a', 'full'], ['b', 'full']], 'every recorded page is drawn again');
  assert.equal(full.agents, full.groups.length + 1, 'the frame agent goes first');
});

test('plan: a refresh redraws only the stale pages, never a fresh one, and asks nothing', () => {
  const doc = sealedDocument([ref('a', 'src/a.tsx'), ref('b', 'src/b.tsx'), ref('c', 'src/c.tsx')]);
  const plan = groundPlan(doc, { changed: ['src/b.tsx'] });
  assert.equal(plan.kind, 'refresh');
  assert.deepEqual(plan.redraw, [{ slug: 'b', why: 'stale', sources: ['src/b.tsx'] }]);
  assert.equal(plan.kept, 2);
  assert.equal(plan.asks, false);
  assert.deepEqual(plan.groups, [{ id: 'pages-1', pages: ['b'], strings: false }]);
  assert.equal(groundPlan(doc, {}).kind, 'none', 'nothing changed draws nothing');
  const strings = groundPlan(doc, { changed: ['src/en.json'] });
  assert.deepEqual([strings.kind, strings.strings, strings.redraw], ['refresh', { why: 'strings-changed', sources: ['src/en.json'] }, []]);
  assert.equal(groundPlan(doc, { changed: ['src/en.json'] }, { names: ['A'] }).kind, 'none', 'a scoped refresh leaves the strings alone');
});

test('plan: names scope the refresh, add the missing screens, and pull in every stale page that shares a changed source', () => {
  const doc = sealedDocument([ref('a', 'src/a.tsx', 'src/shared.tsx'), ref('b', 'src/b.tsx', 'src/shared.tsx', 'src/other.tsx'), ref('c', 'src/c.tsx', 'src/other.tsx'), ref('d', 'src/d.tsx')]);
  const moved = { changed: ['src/shared.tsx', 'src/other.tsx', 'src/d.tsx'] };
  const plan = groundPlan(doc, moved, { names: ['A', 'Billing'] });
  assert.deepEqual(plan.redraw.map(each => each.slug), ['a', 'b', 'c'], 'b shares a changed source with a, and c one with b; d is left stale');
  assert.deepEqual(plan.add, [{ name: 'Billing', why: 'missing' }]);
  const fresh = groundPlan(doc, {}, { names: ['D'] });
  assert.equal(fresh.kind, 'none', 'a named page that is fresh is not drawn again');
  const forced = groundPlan(doc, {}, { names: ['D'], all: true });
  assert.deepEqual([forced.kind, forced.redraw], ['refresh', [{ slug: 'd', why: 'asked', sources: [] }]], '--all with names redraws the named pages');
  assert.equal(forced.asks, false);
});

test('plan: a named page that lists a changed catalogue brings the strings, and every page a changed catalogue backs', () => {
  const doc = sealedDocument([ref('a', 'src/a.tsx')]);
  doc.sources.push({ path: 'src/fr.json', hash: 'h', kind: 'i18n' });
  doc.references = [ref('a', 'src/en.json'), ref('b', 'src/fr.json'), ref('c', 'src/a.tsx')];
  const plan = groundPlan(doc, { changed: ['src/en.json', 'src/fr.json', 'src/a.tsx'] }, { names: ['A'] });
  assert.deepEqual(plan.redraw.map(each => each.slug), ['a', 'b']);
  assert.deepEqual(plan.strings, { why: 'strings-changed', sources: ['src/en.json', 'src/fr.json'] });
});

test('plan: at most four drawing agents, three units each before another is added, the heaviest spread first', () => {
  const three = groundPlan(sealedDocument([]), {}, { names: ['One', 'Two', 'Three'] });
  assert.deepEqual([three.groups.length, three.agents, three.groups[0].pages], [1, 1, ['One', 'Two', 'Three']], 'three small additions are one agent');
  const many = Array.from({ length: 29 }, (_, at) => ref(`p${at}`, `src/p${at}.tsx`));
  const full = groundPlan(sealedDocument(many), {}, { all: true });
  assert.equal(full.groups.length, MAX_DRAWERS);
  assert.deepEqual(full.groups.map(group => group.pages.length).sort(), [7, 7, 7, 8]);
  assert.equal(full.groups.flatMap(group => group.pages).length, 29, 'every page is in one group');
  const heavy = groundPlan(sealedDocument([ref('big', 'a', 'b', 'c', 'd', 'e', 'f'), ...['s1', 's2', 's3', 's4'].map(slug => ref(slug, `${slug}.tsx`))]), { changed: ['a', 's1.tsx', 's2.tsx', 's3.tsx', 's4.tsx'] });
  assert.deepEqual(heavy.groups.map(group => group.pages), [['big'], ['s1', 's2', 's3', 's4']], 'the heavy page gets a group to itself');
});

// ------------------------------------------------------------------ verbs

function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-grounding-plan-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const files = {
    'src/theme.css': ':root { --accent: #336; }\n',
    'src/layout.tsx': 'export const Layout = 1;\n',
    'src/en.json': '{"title": "Hello"}\n',
    'src/a.tsx': 'a\n',
    'src/b.tsx': 'b\n',
    'src/c.tsx': 'c\n',
    'src/shared.tsx': 'shared\n',
  };
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  return { root, pack: path.join(root, '.maister/docs/design-context') };
}

function ground(where, verbName, extra = [], script = SOURCE_TURN) {
  const result = run(script, [verbName, `--pack=${where.pack}`, `--root=${where.root}`, ...extra], undefined, {}, where.root);
  let json = null;
  try {
    json = JSON.parse(result.stdout);
  } catch {
    // not JSON: a question call, or asserted by the test
  }
  return { ...result, json };
}

const page = (where, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(where.pack, rel)), { recursive: true });
  fs.writeFileSync(path.join(where.pack, rel), text);
};
const part = (where, id, body) => page(where, `.sources/${id}.json`, JSON.stringify(body));
/** The frame's facts as the frame agent of `built` records them. */
const FACTS = { values: [{ name: '--accent', value: '#336' }, { name: 'font-body', value: 'Inter, sans-serif' }], shell: ['header', 'nav: Home', 'nav: Billing'] };
const grounding = where => JSON.parse(fs.readFileSync(path.join(where.pack, 'grounding.json'), 'utf8'));

/** A pack built the way `--ground` builds it: a planned clear, the frame agent's and a pages agent's input, one seal. */
function built(t) {
  const where = project(t);
  const cleared = ground(where, 'ground-clear', ['--plan']);
  assert.equal(cleared.code, 0, cleared.stdout + cleared.stderr);
  assert.deepEqual(cleared.json.plan.why, ['pack-missing']);
  page(where, 'tokens.md', '# Tokens\n');
  page(where, 'shell.html', '<main></main>\n');
  page(where, 'strings/en.md', 'Hello\n');
  part(where, 'frame', {
    sources: [{ path: 'src/theme.css', kind: 'theme' }, { path: 'src/layout.tsx', kind: 'shell' }, { path: 'src/en.json', kind: 'i18n' }],
    images: [],
    frame: FACTS,
  });
  for (const slug of ['a', 'b', 'c']) page(where, `reference/${slug}.html`, `<p>${slug}</p>\n`);
  part(where, 'pages-1', {
    references: [
      { slug: 'a', title: 'A', sources: ['src/a.tsx', 'src/shared.tsx'] },
      { slug: 'b', title: 'B', sources: ['src/b.tsx', 'src/shared.tsx'] },
      { slug: 'c', title: 'C', sources: ['src/c.tsx'] },
    ],
  });
  const sealed = ground(where, 'ground-seal');
  assert.equal(sealed.code, 0, sealed.stdout + sealed.stderr);
  assert.deepEqual(sealed.json.build, { ...sealed.json.build, kind: 'full', why: ['pack-missing'], added: ['a', 'b', 'c'], redrawn: [], dropped: [] });
  assert.equal(fs.existsSync(path.join(where.pack, '.sources')), false, 'the agents\' inputs are consumed');
  return where;
}

test('refresh: only the stale page is cleared and drawn; every other hash stays as sealed, and last_build says what was drawn', async t => {
  const where = built(t);
  const before = grounding(where);
  fs.writeFileSync(path.join(where.root, 'src/c.tsx'), 'c changed\n');
  const status = ground(where, 'ground-status');
  assert.deepEqual([status.json.status, status.json.plan.kind, status.json.plan.redraw.map(each => each.slug), status.json.plan.agents], ['stale', 'refresh', ['c'], 1]);

  const cleared = ground(where, 'ground-clear', ['--plan']);
  assert.equal(cleared.json.cleared, 1);
  assert.deepEqual(['a', 'b', 'c'].map(slug => fs.existsSync(path.join(where.pack, `reference/${slug}.html`))), [true, true, false], 'only the stale page is gone');
  assert.equal(fs.existsSync(path.join(where.pack, 'tokens.md')), true);
  await new Promise(resolve => setTimeout(resolve, 20));
  page(where, 'reference/c.html', '<p>c, again</p>\n');
  part(where, 'pages-1', { references: [{ slug: 'c', title: 'C', sources: ['src/c.tsx'] }] });
  const sealed = ground(where, 'ground-seal');
  assert.equal(sealed.code, 0, sealed.stdout + sealed.stderr);
  assert.deepEqual(sealed.json.build, { ...sealed.json.build, kind: 'refresh', why: [], redrawn: [{ slug: 'c', why: 'stale', sources: ['src/c.tsx'] }], added: [], dropped: [], strings: false, kept: 2 });

  const after = grounding(where);
  assert.notEqual(after.digest, before.digest);
  const hash = (doc, file) => doc.sources.find(each => each.path === file).hash;
  for (const file of ['src/theme.css', 'src/a.tsx', 'src/shared.tsx']) assert.equal(hash(after, file), hash(before, file), `${file} is kept as sealed`);
  assert.notEqual(hash(after, 'src/c.tsx'), hash(before, 'src/c.tsx'));
  assert.deepEqual(after.last_build, sealed.json.build);
  assert.equal(after.built, before.built, 'the pack keeps the time of its full build');
  assert.equal(ground(where, 'ground-status').json.status, 'fresh');
  assert.equal(fs.existsSync(path.join(where.pack, '.build-started')), false);
});

test('refresh: --existing names a missing screen; the page is added through a pages agent', async t => {
  const where = built(t);
  fs.writeFileSync(path.join(where.root, 'src/billing.tsx'), 'billing\n');
  const cleared = ground(where, 'ground-clear', ['--plan', '--existing=Billing']);
  assert.deepEqual([cleared.json.plan.kind, cleared.json.plan.add, cleared.json.cleared], ['refresh', [{ name: 'Billing', why: 'missing' }], 0]);
  page(where, 'reference/billing.html', '<p>billing</p>\n');
  part(where, 'pages-1', { references: [{ slug: 'billing', title: 'Billing', sources: ['src/billing.tsx'] }] });
  const sealed = ground(where, 'ground-seal');
  assert.equal(sealed.code, 0, sealed.stdout + sealed.stderr);
  assert.deepEqual([sealed.json.build.added, sealed.json.build.redrawn], [['billing'], []]);
  assert.deepEqual(grounding(where).references.map(each => each.slug), ['a', 'b', 'c', 'billing']);
});

test('refresh: a page the plan does not draw, or one it planned and nobody drew, is refused and nothing is written', async t => {
  const where = built(t);
  fs.writeFileSync(path.join(where.root, 'src/c.tsx'), 'c changed\n');
  assert.equal(ground(where, 'ground-clear', ['--plan']).code, 0);
  const before = fs.readFileSync(path.join(where.pack, 'grounding.json'), 'utf8');
  await new Promise(resolve => setTimeout(resolve, 20));
  page(where, 'reference/a.html', '<p>a, patched</p>\n');
  part(where, 'pages-1', { references: [{ slug: 'a', title: 'A', sources: ['src/a.tsx'] }] });
  const unplanned = ground(where, 'ground-seal');
  assert.equal(unplanned.json.code, 'sources-file-malformed');
  assert.match(unplanned.json.message, /"a", which this refresh does not redraw/);
  part(where, 'pages-1', { references: [] });
  const undone = ground(where, 'ground-seal');
  assert.equal(undone.json.code, 'pack-not-rebuilt');
  assert.match(undone.json.message, /reference\/c\.html was to be drawn again and was neither drawn nor dropped/);
  assert.equal(fs.readFileSync(path.join(where.pack, 'grounding.json'), 'utf8'), before);
  part(where, 'pages-1', { references: [], dropped: ['c'] });
  const dropped = ground(where, 'ground-seal');
  assert.equal(dropped.code, 0, dropped.stdout + dropped.stderr);
  assert.deepEqual(dropped.json.build.dropped, ['c']);
  assert.equal(grounding(where).sources.some(each => each.path === 'src/c.tsx'), false, 'a screen source no page lists goes with its page');
});

test('refresh: a source a kept page shares, changed after the clear, is refused rather than sealed as fresh', t => {
  const where = built(t);
  fs.writeFileSync(path.join(where.root, 'src/a.tsx'), 'a changed\n');
  assert.deepEqual(ground(where, 'ground-clear', ['--plan']).json.plan.redraw.map(each => each.slug), ['a']);
  fs.writeFileSync(path.join(where.root, 'src/shared.tsx'), 'shared changed\n');
  page(where, 'reference/a.html', '<p>a, again</p>\n');
  part(where, 'pages-1', { references: [{ slug: 'a', title: 'A', sources: ['src/a.tsx', 'src/shared.tsx'] }] });
  const refused = ground(where, 'ground-seal');
  assert.equal(refused.json.code, 'pack-not-rebuilt');
  assert.match(refused.json.message, /^src\/shared\.tsx changed after this refresh was planned/);
  assert.deepEqual(ground(where, 'ground-clear', ['--plan']).json.plan.redraw.map(each => each.slug), ['a', 'b'], 'planned again, it draws both');
});

test('refresh: changed strings are drawn again and their sources hashed again', async t => {
  const where = built(t);
  fs.writeFileSync(path.join(where.root, 'src/en.json'), '{"title": "Hi"}\n');
  assert.equal(ground(where, 'ground-clear', ['--plan']).json.plan.groups[0].strings, true);
  assert.equal(fs.existsSync(path.join(where.pack, 'strings')), false);
  await new Promise(resolve => setTimeout(resolve, 20));
  page(where, 'strings/en.md', 'Hi\n');
  part(where, 'pages-1', { sources: [{ path: 'src/en.json', kind: 'i18n' }] });
  const sealed = ground(where, 'ground-seal');
  assert.equal(sealed.code, 0, sealed.stdout + sealed.stderr);
  assert.deepEqual([sealed.json.build.strings, sealed.json.build.kept], [true, 3]);
  assert.equal(ground(where, 'ground-status').json.status, 'fresh');
});

test('refresh: strings updated with a redrawn page are recorded as drawn, with no catalogue hashed again', async t => {
  const where = built(t);
  const before = grounding(where);
  fs.writeFileSync(path.join(where.root, 'src/c.tsx'), 'c with a new label\n');
  const cleared = ground(where, 'ground-clear', ['--plan']);
  assert.deepEqual([cleared.json.plan.strings, cleared.json.plan.groups], [null, [{ id: 'pages-1', pages: ['c'], strings: false }]]);
  assert.equal(fs.readFileSync(path.join(where.pack, 'strings/en.md'), 'utf8'), 'Hello\n', 'the clear leaves the strings for the agent to update');
  await new Promise(resolve => setTimeout(resolve, 20));
  page(where, 'reference/c.html', '<p>c, a new label</p>\n');
  page(where, 'strings/en.md', 'Hello\nA new label\n');
  part(where, 'pages-1', { references: [{ slug: 'c', title: 'C', sources: ['src/c.tsx'] }] });
  // The catalogue changes while the page is drawn: the update takes none of its content as current.
  fs.writeFileSync(path.join(where.root, 'src/en.json'), '{"title": "Hi"}\n');
  const sealed = ground(where, 'ground-seal');
  assert.equal(sealed.code, 0, sealed.stdout + sealed.stderr);
  assert.deepEqual([sealed.json.build.kind, sealed.json.build.redrawn.map(each => each.slug), sealed.json.build.strings, sealed.json.build.kept], ['refresh', ['c'], true, 2]);
  const after = grounding(where);
  assert.deepEqual(after.last_build, sealed.json.build);
  assert.deepEqual(after.sources.find(each => each.path === 'src/en.json'), before.sources.find(each => each.path === 'src/en.json'));
  const status = ground(where, 'ground-status').json;
  assert.deepEqual([status.status, status.changed], ['stale', ['src/en.json']], 'only the catalogue is out of date');
});

test('clear --plan: nothing to draw clears nothing and starts no build', t => {
  const where = built(t);
  const cleared = ground(where, 'ground-clear', ['--plan']);
  assert.deepEqual([cleared.code, cleared.json.plan.kind, cleared.json.cleared, cleared.json.started], [0, 'none', 0, null]);
  assert.equal(fs.existsSync(path.join(where.pack, '.build-started')), false);
  const usage = ground(where, 'ground-clear', ['--all']);
  assert.equal(usage.code, 2, '--all goes with --plan only');
});

test('a full rebuild whose tokens or shell went missing after the clear is finished in full', t => {
  const where = built(t);
  fs.writeFileSync(path.join(where.root, 'src/theme.css'), ':root { --accent: #fff; }\n');
  assert.equal(ground(where, 'ground-clear', ['--plan', '--all']).json.plan.kind, 'full');
  const status = ground(where, 'ground-status');
  assert.deepEqual(status.json.plan.why, ['build-unfinished']);
  assert.equal(status.json.plan.frame_check, false, 'an unfinished build is finished in full, with no check first');
  assert.equal(status.json.plan.asks, false, 'a pack already cleared is not asked about again');
});

test('plan: a router sealed as shell asks for one frame check; once it is left out, a route redraws nothing and a frame change checks the frame first', async t => {
  const where = project(t);
  const router = path.join(where.root, 'src/routes.tsx');
  fs.writeFileSync(router, 'a, b\n');
  const whole = async sources => {
    const cleared = ground(where, 'ground-clear', ['--plan', '--all']);
    assert.equal(cleared.json.plan.kind, 'full');
    await new Promise(resolve => setTimeout(resolve, 20));
    page(where, 'tokens.md', '# Tokens\n');
    page(where, 'shell.html', '<main></main>\n');
    page(where, 'reference/a.html', '<p>a</p>\n');
    part(where, 'frame', { sources, images: [], references: [{ slug: 'a', title: 'A', sources: ['src/a.tsx'] }] });
    const sealed = ground(where, 'ground-seal');
    assert.equal(sealed.code, 0, sealed.stdout + sealed.stderr);
  };
  const plan = () => ground(where, 'ground-status').json.plan;
  const frame = [{ path: 'src/theme.css', kind: 'theme' }, { path: 'src/layout.tsx', kind: 'shell' }];

  await whole([...frame, { path: 'src/routes.tsx', kind: 'shell' }]);
  fs.writeFileSync(router, 'a, b, c\n');
  assert.deepEqual([plan().kind, plan().frame_check, plan().agents, plan().asks], ['refresh', true, 1, true], 'a pack already sealed so checks its frame once, with one agent');

  await whole(frame);
  fs.writeFileSync(router, 'a, b, c, d\n');
  assert.deepEqual([plan().kind, plan().asks], ['none', false], 'the next route draws nothing');
  fs.writeFileSync(path.join(where.root, 'src/layout.tsx'), 'export const Layout = 2;\n');
  assert.deepEqual([plan().kind, plan().frame_check, plan().if_frame_differs], ['refresh', true, { pages: 1, agents: 1 }], 'a change to the frame draws the frame, and every page only if it differs');
});

test('last_build: a full rebuild names each page\'s own changed files, and a pack sealed without them still reads', async t => {
  const where = built(t);
  fs.writeFileSync(path.join(where.root, 'src/theme.css'), ':root { --accent: #933; }\n');
  fs.writeFileSync(path.join(where.root, 'src/c.tsx'), 'c changed\n');
  assert.equal(ground(where, 'ground-clear', ['--plan', '--all']).json.plan.kind, 'full');
  await new Promise(resolve => setTimeout(resolve, 20));
  page(where, 'tokens.md', '# Tokens\n');
  page(where, 'shell.html', '<main></main>\n');
  for (const slug of ['a', 'c']) page(where, `reference/${slug}.html`, `<p>${slug}</p>\n`);
  part(where, 'frame', {
    sources: [{ path: 'src/theme.css', kind: 'theme' }, { path: 'src/layout.tsx', kind: 'shell' }],
    references: ['a', 'c'].map(slug => ({ slug, title: slug.toUpperCase(), sources: [`src/${slug}.tsx`] })),
  });
  const sealed = ground(where, 'ground-seal');
  assert.equal(sealed.code, 0, sealed.stdout + sealed.stderr);
  assert.deepEqual(sealed.json.build.redrawn, [{ slug: 'a', why: 'full', sources: [] }, { slug: 'c', why: 'full', sources: ['src/c.tsx'] }]);

  const before = grounding(where);
  for (const each of before.last_build.redrawn) delete each.sources;
  fs.writeFileSync(path.join(where.pack, 'grounding.json'), JSON.stringify(before));
  assert.equal(ground(where, 'ground-status').json?.status, 'fresh');
});

// ------------------------------------------------------------------ the question

test('ask: no question for a refresh; before a full rebuild, the call offers to redraw everything or leave the pack', t => {
  const where = built(t);
  fs.writeFileSync(path.join(where.root, 'src/c.tsx'), 'c changed\n');
  const refused = ground(where, 'ground-ask');
  assert.deepEqual([refused.code, refused.json.code], [1, 'ground-no-question']);
  assert.match(refused.json.message, /The plan for this pack is refresh/);

  const all = ground(where, 'ground-ask', ['--all']);
  assert.equal(all.code, 0, all.stderr);
  const asked = all.json.questions[0];
  assert.deepEqual(asked.options.map(option => option.label), ['Only what changed (Recommended)', 'Redraw everything', 'Leave the pack as it is']);
  assert.match(asked.options[0].description, /^Redraw 1 stale page; the other 2 pages stay as sealed$/);
  assert.match(asked.question, /^Redraw the whole grounding pack\? You asked for all of it\. A full rebuild draws the tokens, shell and strings, then 3 reference pages: 2 drawing agents, at most 4 at once\.$/);

  fs.writeFileSync(path.join(where.root, 'src/theme.css'), ':root { --accent: #fff; }\n');
  const tokens = ground(where, 'ground-ask').json.questions[0];
  assert.match(tokens.question, /^The design tokens or the app shell changed \(src\/theme\.css\)\. The tokens and shell are drawn again first and compared with the sealed ones\. If they differ, redraw all 3 reference pages too \(2 more drawing agents, at most 4 at once\)\?$/, 'the strings, which a frame check does not draw, join the pages');
  assert.deepEqual(tokens.options.map(option => option.label), ['Every page if the frame differs (Recommended)', 'Only the stale pages', 'Leave the pack as it is']);
  assert.match(tokens.options[1].description, /^Redraw the frame and 1 stale page; when the frame differs, the other pages stay marked stale/);
  assert.equal(ground(where, 'ground-clear', ['--plan']).json.plan.asks, true, 'the clear records the same plan; asking is the caller\'s');

  const abandoned = ground(where, 'ground-status').json.plan;
  assert.deepEqual([abandoned.kind, abandoned.why, abandoned.asks], ['full', ['build-unfinished'], false], 'a frame check cleared and left is finished in full, unasked');
});

test('ask: each build prints the question in its own host\'s form', t => {
  const where = built(t);
  fs.writeFileSync(path.join(where.root, 'src/layout.tsx'), 'export const Layout = 2;\n');
  const copilot = ground(where, 'ground-ask', [], path.join(variantRoot(), TURN));
  assert.equal(copilot.code, 0, copilot.stderr);
  const form = JSON.parse(copilot.stdout.slice(copilot.stdout.indexOf('{')));
  assert.match(copilot.stdout, /^question: /);
  assert.equal(form.requestedSchema.properties.decision.default, 'check');
  const codex = ground(where, 'ground-ask', [], path.join(codexRoot(), TURN));
  assert.equal(codex.code, 0, codex.stderr);
  assert.match(codex.stdout, /^question: printed below — request_user_input/);
  assert.match(codex.stdout, /"label": "Every page if the frame differs \(Recommended\)/);
  for (const host of [agyRoot, opencodeRoot]) {
    const printed = ground(where, 'ground-ask', [], path.join(host(), TURN));
    assert.equal(printed.code, 0, printed.stderr);
    assert.match(printed.stdout, /The design tokens or the app shell changed \(src\/layout\.tsx\)/);
  }
});

// ------------------------------------------------------------------ the frame check

test('plan: a component change refreshes its pages; a token change checks the frame first, and only a difference costs every page', () => {
  const doc = sealedDocument([ref('a', 'src/a.tsx', 'src/chip.tsx'), ref('b', 'src/b.tsx'), ref('c', 'src/c.tsx')]);
  const component = groundPlan(doc, { changed: ['src/chip.tsx'] });
  assert.deepEqual([component.kind, component.frame_check, component.frame, component.redraw.map(each => each.slug)], ['refresh', false, false, ['a']]);

  const tokens = groundPlan(doc, { changed: ['src/theme.css'] });
  assert.deepEqual(departures(tokens, { type: 'object', keys: GROUND_PLAN }, 'plan'), []);
  assert.deepEqual([tokens.kind, tokens.why, tokens.frame_check, tokens.frame, tokens.agents, tokens.redraw], ['refresh', [], true, true, 1, []]);
  assert.deepEqual(tokens.if_frame_differs, { pages: 3, agents: 2 }, 'the full rebuild it may turn into is named before it starts');
  assert.equal(tokens.asks, true, 'a person running --ground is asked what a difference is to cost');

  const narrow = groundPlan(doc, { changed: ['src/theme.css', 'src/b.tsx'] }, { names: ['B'], narrow: true });
  assert.deepEqual([narrow.frame_check, narrow.narrow, narrow.if_frame_differs, narrow.asks, narrow.agents], [true, true, null, false, 2]);
  assert.deepEqual(narrow.redraw.map(each => each.slug), ['b']);

  const widened = groundPlan(doc, { changed: ['src/theme.css'] }, { frameChanged: ['tokens-changed'], frameDrawn: true });
  assert.deepEqual([widened.kind, widened.why, widened.frame, widened.asks], ['full', ['tokens-changed'], false, false]);
  assert.equal(widened.agents, widened.groups.length, 'the frame is already drawn: no frame agent');
  assert.ok(widened.groups.some(group => group.strings), 'a pages group draws the strings');

  doc.references[2] = { ...doc.references[2], frame_stale: true };
  const later = groundPlan(doc, {});
  assert.deepEqual(later.redraw, [{ slug: 'c', why: 'frame', sources: [] }], 'a page drawn under an older frame is stale');
});

/** Clear for a frame check, then draw the frame as its agent does and decide it. */
async function checkFrame(where, flags, facts) {
  const cleared = ground(where, 'ground-clear', ['--plan', ...flags]);
  assert.equal(cleared.code, 0, cleared.stdout + cleared.stderr);
  assert.equal(cleared.json.plan.frame_check, true);
  assert.equal(fs.existsSync(path.join(where.pack, 'tokens.md')), false, 'the frame is cleared for its agent');
  await new Promise(resolve => setTimeout(resolve, 20));
  page(where, 'tokens.md', '# Tokens, drawn again\n');
  page(where, 'shell.html', '<main class="again"></main>\n');
  part(where, 'frame', { sources: [{ path: 'src/theme.css', kind: 'theme' }, { path: 'src/layout.tsx', kind: 'shell' }], images: [], frame: facts });
  const decided = ground(where, 'ground-frame');
  assert.equal(decided.code, 0, decided.stdout + decided.stderr);
  return { cleared: cleared.json, decided: decided.json };
}

test('frame check: the same facts, written differently, keep the refresh; only the stale page is drawn', async t => {
  const where = built(t);
  const before = grounding(where);
  const aPage = fs.statSync(path.join(where.pack, 'reference/a.html')).mtimeMs;
  fs.writeFileSync(path.join(where.root, 'src/theme.css'), ':root {\n  --accent: #336;\n}\n');
  fs.writeFileSync(path.join(where.root, 'src/c.tsx'), 'c changed\n');
  const same = { values: [{ name: 'font-body', value: ' Inter,  sans-serif ' }, { name: '--accent', value: '#336' }], shell: ['header', 'nav:  Home', 'nav: Billing'] };
  const { decided } = await checkFrame(where, [], same);
  assert.deepEqual([decided.frame, decided.plan.kind, decided.plan.redraw.map(each => each.slug)], ['same', 'refresh', ['c']]);
  page(where, 'reference/c.html', '<p>c again</p>\n');
  part(where, 'pages-1', { references: [{ slug: 'c', title: 'C', sources: ['src/c.tsx'] }] });
  const sealed = ground(where, 'ground-seal');
  assert.equal(sealed.code, 0, sealed.stdout + sealed.stderr);
  assert.deepEqual([sealed.json.build.kind, sealed.json.build.frame, sealed.json.build.left_stale, sealed.json.build.kept], ['refresh', 'same', [], 2]);
  const after = grounding(where);
  assert.equal(after.frame.hash, before.frame.hash, 'the frame reads as it was sealed');
  assert.notEqual(after.sources.find(each => each.path === 'src/theme.css').hash, before.sources.find(each => each.path === 'src/theme.css').hash, 'the frame\'s sources are hashed again');
  assert.equal(fs.statSync(path.join(where.pack, 'reference/a.html')).mtimeMs, aPage, 'a page the refresh did not draw is left alone');
  assert.equal(ground(where, 'ground-status').json.status, 'fresh');
});

test('frame check: facts that differ widen the plan to a full rebuild, counted before the pages start', async t => {
  const where = built(t);
  fs.writeFileSync(path.join(where.root, 'src/theme.css'), ':root { --accent: #933; }\n');
  const differs = { ...FACTS, values: [{ name: '--accent', value: '#933' }, FACTS.values[1]] };
  const { cleared, decided } = await checkFrame(where, [], differs);
  assert.deepEqual(cleared.plan.if_frame_differs, { pages: 3, agents: 2 });
  assert.deepEqual([decided.frame, decided.plan.kind, decided.plan.why, decided.plan.frame], ['changed', 'full', ['tokens-changed'], false]);
  assert.equal(decided.plan.redraw.length + decided.plan.add.length, cleared.plan.if_frame_differs.pages);
  assert.equal(decided.plan.agents, cleared.plan.if_frame_differs.agents);
  assert.equal(fs.existsSync(path.join(where.pack, 'reference')), false, 'every page is cleared');
  assert.equal(fs.existsSync(path.join(where.pack, 'tokens.md')), true, 'the frame just drawn is kept');
  assert.equal(ground(where, 'ground-frame').json.frame, 'changed', 'a second call prints the decision again');

  page(where, 'strings/en.md', 'Hello\n');
  for (const slug of ['a', 'b', 'c']) page(where, `reference/${slug}.html`, `<p>${slug} again</p>\n`);
  part(where, 'pages-1', {
    sources: [{ path: 'src/en.json', kind: 'i18n' }],
    references: [
      { slug: 'a', title: 'A', sources: ['src/a.tsx', 'src/shared.tsx'] },
      { slug: 'b', title: 'B', sources: ['src/b.tsx', 'src/shared.tsx'] },
      { slug: 'c', title: 'C', sources: ['src/c.tsx'] },
    ],
  });
  const sealed = ground(where, 'ground-seal');
  assert.equal(sealed.code, 0, sealed.stdout + sealed.stderr);
  assert.deepEqual([sealed.json.build.kind, sealed.json.build.why, sealed.json.build.frame], ['full', ['tokens-changed'], 'changed']);
  assert.equal(grounding(where).frame.hash, frameHash(differs));
  assert.equal(ground(where, 'ground-status').json.status, 'fresh');
});

test('frame check: keyframes added to the theme leave the values alone, so a shell worded anew redraws only the stale page', async t => {
  const where = built(t);
  fs.writeFileSync(path.join(where.root, 'src/theme.css'), ':root { --accent: #336; }\n@keyframes turn-in { from { opacity: 0 } to { opacity: 1 } }\n');
  fs.writeFileSync(path.join(where.root, 'src/c.tsx'), 'c changed\n');
  const drift = { values: FACTS.values, shell: ['Global row', 'Open the menu', 'Home', 'Billing', 'Main'] };
  const { decided } = await checkFrame(where, [], drift);
  assert.deepEqual([decided.frame, decided.compared, decided.plan.kind, decided.plan.redraw.map(each => each.slug)], ['same', ['values'], 'refresh', ['c']]);
  page(where, 'reference/c.html', '<p>c again</p>\n');
  part(where, 'pages-1', { references: [{ slug: 'c', title: 'C', sources: ['src/c.tsx'] }] });
  const sealed = ground(where, 'ground-seal');
  assert.equal(sealed.code, 0, sealed.stdout + sealed.stderr);
  assert.deepEqual([sealed.json.build.frame, sealed.json.build.frame_compared, sealed.json.build.redrawn.length, sealed.json.build.kept], ['same', ['values'], 1, 2]);
  assert.deepEqual(grounding(where).frame, frameRecord(drift), 'the seal keeps the facts of the frame on disk');
  assert.equal(ground(where, 'ground-status').json.status, 'fresh');
});

test('frame check: each part is compared only when its own sources changed, and the reasons name the parts that differ', () => {
  const doc = { ...sealedDocument([]), frame: frameRecord(FACTS) };
  const values = { ...FACTS, values: [{ name: '--accent', value: '#933' }] };
  const shell = { ...FACTS, shell: ['header', 'nav: Home'] };
  const both = { values: values.values, shell: shell.shell };
  const [theme, layout] = ['src/theme.css', 'src/layout.tsx'];
  const cases = [
    [[theme], shell, 'same', ['values'], []],
    [[theme], values, 'changed', ['values'], ['tokens-changed']],
    [[layout], values, 'same', ['shell'], []],
    [[layout], shell, 'changed', ['shell'], ['shell-changed']],
    [[theme, layout], shell, 'changed', ['values', 'shell'], ['shell-changed']],
    [[layout, theme], both, 'changed', ['values', 'shell'], ['tokens-changed', 'shell-changed']],
    [[], both, 'same', ['values', 'shell'], []],
  ];
  for (const [changed, facts, frame, compared, reasons] of cases) {
    assert.deepEqual(compareFrame(doc, { changed, gone: [] }, facts), { frame, compared, reasons }, `${changed} ${frame}`);
    assert.deepEqual(compareFrame(doc, { changed: [], gone: changed }, facts), { frame, compared, reasons }, 'a source that went counts as changed');
  }
});

test('frame check: a pack sealed with one hash over both parts is the same when it matches, and has nothing to compare when it does not', async t => {
  const where = built(t);
  const old = grounding(where);
  const { values_hash: _values, shell_hash: _shell, ...single } = old.frame;
  fs.writeFileSync(path.join(where.pack, 'grounding.json'), JSON.stringify({ ...old, frame: single }));
  assert.equal(ground(where, 'ground-status').json.status, 'fresh', 'the old record still reads');
  const doc = { ...sealedDocument([]), frame: single };
  assert.deepEqual(compareFrame(doc, { changed: ['src/theme.css'], gone: [] }, FACTS), { frame: 'same', compared: ['values'], reasons: [] });

  fs.writeFileSync(path.join(where.root, 'src/theme.css'), ':root { --accent: #933; }\n');
  const now = { values: [{ name: '--accent', value: '#933' }], shell: ['Global row'] };
  const { decided } = await checkFrame(where, [], now);
  assert.deepEqual([decided.frame, decided.compared, decided.plan.kind, decided.plan.redraw], ['same', [], 'refresh', []], 'no page is redrawn for the new record');
  const sealed = ground(where, 'ground-seal');
  assert.equal(sealed.code, 0, sealed.stdout + sealed.stderr);
  assert.deepEqual([sealed.json.build.frame, sealed.json.build.frame_compared], ['same', []], 'the build says nothing was compared');
  assert.deepEqual(grounding(where).frame, frameRecord(now), 'the next check has both hashes to compare');

  fs.writeFileSync(path.join(where.root, 'src/theme.css'), ':root { --accent: #363; }\n');
  const next = await checkFrame(where, [], { ...now, values: [{ name: '--accent', value: '#363' }] });
  assert.deepEqual([next.decided.frame, next.decided.plan.why], ['changed', ['tokens-changed']], 'and finds a real change');
});

test('frame check, narrow: a turn draws the frame and its own page; the others stay marked stale for a later --ground', async t => {
  const where = built(t);
  fs.writeFileSync(path.join(where.root, 'src/theme.css'), ':root { --accent: #933; }\n');
  fs.writeFileSync(path.join(where.root, 'src/c.tsx'), 'c changed\n');
  const status = ground(where, 'ground-status', ['--existing=C']).json;
  assert.equal(status.existing.stale, true, 'the turn refreshes: a frame source backs its screen');
  const differs = { ...FACTS, values: [{ name: '--accent', value: '#933' }, FACTS.values[1]] };
  const { cleared, decided } = await checkFrame(where, ['--narrow', '--existing=C'], differs);
  assert.deepEqual([cleared.plan.narrow, cleared.plan.if_frame_differs, cleared.plan.agents], [true, null, 2]);
  assert.deepEqual([decided.frame, decided.plan.kind, decided.left_stale], ['changed', 'refresh', ['a', 'b']]);
  page(where, 'reference/c.html', '<p>c again</p>\n');
  part(where, 'pages-1', { references: [{ slug: 'c', title: 'C', sources: ['src/c.tsx'] }] });
  const sealed = ground(where, 'ground-seal');
  assert.equal(sealed.code, 0, sealed.stdout + sealed.stderr);
  assert.deepEqual([sealed.json.build.frame, sealed.json.build.left_stale], ['changed', ['a', 'b']]);

  const after = ground(where, 'ground-status', ['--existing=A']).json;
  assert.deepEqual([after.status, after.reasons], ['stale', ['frame-stale']]);
  assert.deepEqual(after.references.map(each => [each.slug, each.stale]), [['a', true], ['b', true], ['c', false]]);
  assert.equal(after.existing.stale, true, 'a turn that changes A redraws its page under the new frame');
  assert.deepEqual(after.plan.redraw, [{ slug: 'a', why: 'frame', sources: [] }]);
  assert.equal(after.plan.frame_check, false, 'the frame is current: no second check');

  const later = ground(where, 'ground-clear', ['--plan']).json.plan;
  assert.deepEqual(later.redraw.map(each => [each.slug, each.why]), [['a', 'frame'], ['b', 'frame']]);
  await new Promise(resolve => setTimeout(resolve, 20));
  for (const slug of ['a', 'b']) page(where, `reference/${slug}.html`, `<p>${slug} again</p>\n`);
  part(where, 'pages-1', { references: ['a', 'b'].map(slug => ({ slug, title: slug.toUpperCase(), sources: [`src/${slug}.tsx`, 'src/shared.tsx'] })) });
  assert.equal(ground(where, 'ground-seal').code, 0);
  assert.deepEqual(grounding(where).references.filter(each => each.frame_stale), [], 'a page drawn again loses the mark');
  assert.equal(ground(where, 'ground-status').json.status, 'fresh');
});

test('old pack: components recorded as frame sources check the frame, never rebuild in full, and are recorded under the rule after', async t => {
  const where = built(t);
  const old = grounding(where);
  delete old.frame;
  old.sources.find(each => each.path === 'src/shared.tsx').kind = 'tokens';
  fs.writeFileSync(path.join(where.pack, 'grounding.json'), JSON.stringify(old));
  assert.equal(ground(where, 'ground-status').json.status, 'fresh', 'the old pack reads as it was sealed');

  fs.writeFileSync(path.join(where.root, 'src/shared.tsx'), 'shared changed\n');
  const plan = ground(where, 'ground-status').json.plan;
  assert.deepEqual([plan.kind, plan.frame_check, plan.redraw.map(each => each.slug)], ['refresh', true, ['a', 'b']], 'a component change is no full rebuild');

  const { decided } = await checkFrame(where, ['--narrow'], FACTS);
  assert.deepEqual([decided.frame, decided.left_stale], ['same', undefined], 'a pack sealed with no frame facts has nothing to differ from');
  for (const slug of ['a', 'b']) page(where, `reference/${slug}.html`, `<p>${slug} again</p>\n`);
  part(where, 'pages-1', { references: ['a', 'b'].map(slug => ({ slug, title: slug.toUpperCase(), sources: [`src/${slug}.tsx`, 'src/shared.tsx'] })) });
  const sealed = ground(where, 'ground-seal');
  assert.equal(sealed.code, 0, sealed.stdout + sealed.stderr);
  const after = grounding(where);
  assert.equal(after.sources.find(each => each.path === 'src/shared.tsx').kind, 'screen', 'the component is a source of its pages now');
  assert.deepEqual(after.sources.filter(each => ['theme', 'tokens', 'shell'].includes(each.kind)).map(each => each.path), ['src/theme.css', 'src/layout.tsx']);
  assert.equal(after.frame.hash, frameHash(FACTS));

  fs.writeFileSync(path.join(where.root, 'src/shared.tsx'), 'shared changed again\n');
  const next = ground(where, 'ground-status').json.plan;
  assert.deepEqual([next.frame_check, next.redraw.map(each => [each.slug, each.why])], [false, [['a', 'stale'], ['b', 'stale']]], 'the next component change refreshes its pages, with no frame check');
});

test('frame check: a frame file that is missing or not in its shape is refused with the shape, and decides nothing', async t => {
  const where = built(t);
  fs.writeFileSync(path.join(where.root, 'src/theme.css'), ':root { --accent:  #336; }\n');
  assert.equal(ground(where, 'ground-clear', ['--plan']).json.plan.frame_check, true);
  await new Promise(resolve => setTimeout(resolve, 20));
  page(where, 'tokens.md', '# Tokens, drawn again\n');
  page(where, 'shell.html', '<main class="again"></main>\n');
  const marker = fs.readFileSync(path.join(where.pack, '.build-started'), 'utf8');
  const sources = [{ path: 'src/theme.css', kind: 'theme' }, { path: 'src/layout.tsx', kind: 'shell' }];
  const asMaps = { values: { '--accent': '#336' }, shell: { regions: ['header'], navigation: ['Home', 'Billing'] } };
  const shape = /"values": \[\{"name": "--accent", "value": "#336"\}\], "shell": \["region: header", "nav: Home"\]/;
  const cases = [
    ['no file', null, 'sources-file-missing', /frame\.json does not exist/],
    ['maps', JSON.stringify({ sources, frame: asMaps }), 'sources-file-malformed', /frame\.values is a map, not array; .*frame\.shell is a map, not array/],
    ['entries as strings', JSON.stringify({ sources, frame: { values: ['--accent: #336'], shell: [] } }), 'sources-file-malformed', /frame\.values/],
    ['no facts', JSON.stringify({ sources }), 'sources-file-malformed', /records no "frame"/],
    ['not JSON', '{', 'sources-file-malformed', /is not JSON/],
  ];
  for (const [name, text, code, why] of cases) {
    if (text !== null) page(where, '.sources/frame.json', text);
    const refused = ground(where, 'ground-frame');
    assert.deepEqual([refused.code, refused.json.code], [1, code], name);
    assert.match(refused.json.message, why, name);
    assert.match(refused.json.message, /Nothing was decided/, name);
    if (name !== 'not JSON') assert.match(refused.json.message, shape, name);
    assert.equal(fs.readFileSync(path.join(where.pack, '.build-started'), 'utf8'), marker, `${name}: the build stands as it was`);
    assert.equal(fs.existsSync(path.join(where.pack, 'reference/a.html')), true, `${name}: no page is cleared`);
  }
  part(where, 'frame', { sources, frame: asMaps });
  assert.match(ground(where, 'ground-seal').json.message, shape, 'the seal says the shape too');
  part(where, 'frame', { sources, frame: FACTS });
  const decided = ground(where, 'ground-frame');
  assert.deepEqual([decided.code, decided.json.frame], [0, 'same'], 'the same facts in their shape are compared');
  assert.equal(ground(where, 'ground-seal').code, 0);
});

test('frame check: the build rules and the frame agent state the shape the check takes', () => {
  const read = file => fs.readFileSync(path.join(ROOT, 'plugins/maister', file), 'utf8');
  const example = '{"values": [{"name": "--accent", "value": "#336"}], "shell": ["region: header", "nav: Home"]}';
  for (const file of ['skills/mockup-studio/references/grounding-pack.md', 'agents/grounding-pack-builder.md']) assert.ok(read(file).includes(example), file);
  assert.ok(FRAME_SHAPE.includes(example), 'the refusals show the same example');
  assert.deepEqual(departures(JSON.parse(example), { type: 'object', keys: FRAME_FACTS }, 'frame'), [], 'and it has the declared shape');
});

test('ground-frame refuses when no build under way checks the frame, and writes nothing', t => {
  const where = built(t);
  const refused = ground(where, 'ground-frame');
  assert.deepEqual([refused.code, refused.json.code], [1, 'frame-not-planned']);
  assert.equal(fs.existsSync(path.join(where.pack, '.build-started')), false);
  assert.equal(ground(where, 'ground-clear', ['--narrow']).code, 2, '--narrow goes with --plan only');
});

// ------------------------------------------------- logic is no page's source

test('logic: a page that stops listing a logic module stays fresh through later changes to it', async t => {
  const where = built(t);
  // src/shared.tsx stands for the logic module an earlier build recorded for two pages.
  fs.writeFileSync(path.join(where.root, 'src/shared.tsx'), 'logic, changed\n');
  const cleared = ground(where, 'ground-clear', ['--plan']);
  assert.deepEqual(cleared.json.plan.redraw.map(each => each.slug), ['a', 'b']);
  await new Promise(resolve => setTimeout(resolve, 20));
  for (const slug of ['a', 'b']) page(where, `reference/${slug}.html`, `<p>${slug}, again</p>\n`);
  part(where, 'pages-1', { references: [{ slug: 'a', title: 'A', sources: ['src/a.tsx'] }, { slug: 'b', title: 'B', sources: ['src/b.tsx'] }] });
  const sealed = ground(where, 'ground-seal');
  assert.equal(sealed.code, 0, sealed.stdout + sealed.stderr);
  assert.equal(grounding(where).sources.some(each => each.path === 'src/shared.tsx'), false, 'a source no page lists is no longer recorded');

  fs.writeFileSync(path.join(where.root, 'src/shared.tsx'), 'logic, changed again\n');
  const status = ground(where, 'ground-status', ['--existing=A']).json;
  assert.deepEqual([status.status, status.existing.stale, status.plan.kind], ['fresh', false, 'none']);
});

test('--ground --yes for one screen draws again only its stale page, with one agent', t => {
  const where = built(t);
  for (const file of ['src/a.tsx', 'src/c.tsx']) fs.writeFileSync(path.join(where.root, file), 'changed\n');
  const { plan } = ground(where, 'ground-clear', ['--plan', '--narrow', '--existing=A']).json;
  assert.deepEqual([plan.kind, plan.redraw.map(each => each.slug), plan.agents, plan.kept], ['refresh', ['a'], 1, 2]);
});

test('a mockup turn draws nothing in a stale pack: its Ground step neither clears, draws nor seals, and names the stale pages it drew on', () => {
  const raw = fs.readFileSync(path.join(ROOT, 'plugins/maister/skills/mockup-studio/SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
  const step = raw.slice(raw.indexOf('2. **Ground.**'), raw.indexOf('3. **Begin.**')).replace(/\s+/g, ' ');
  assert.ok(step.length > 0, 'the skill carries the Ground step');
  for (const verb of ['ground-clear', 'ground-seal', 'ground-frame', 'grounding-pack-builder', '--narrow']) assert.ok(!step.includes(verb), `the Ground step names no ${verb}`);
  assert.match(step, /- `stale`: use it as it is and record it stale\. A turn never refreshes the pack/);
  assert.match(step, /When `existing\.stale_pages` names pages, the screens the turn changes are drawn on them as they were sealed/);
});

/**
 * A sealed pack of 39 pages. The first 30 share five components, six pages to
 * one, so five named screens reach all 30 through them; the next six have only
 * a file of their own, and the last three never change.
 */
function wide(t) {
  const where = project(t);
  const write = (file, text) => fs.writeFileSync(path.join(where.root, 'src', file), text);
  const pages = Array.from({ length: 39 }, (_, at) => ({ slug: `screen-${at}`, title: `Screen ${at}`, sources: [`src/screen-${at}.tsx`, ...(at < 30 ? [`src/part-${at % 5}.tsx`] : [])] }));
  for (const each of pages) write(`${each.slug}.tsx`, each.slug);
  for (let at = 0; at < 5; at += 1) write(`part-${at}.tsx`, `part ${at}`);
  page(where, 'tokens.md', '# Tokens\n');
  page(where, 'shell.html', '<main></main>\n');
  for (const each of pages) page(where, `reference/${each.slug}.html`, `<p>${each.title}</p>\n`);
  page(where, '.sources.json', JSON.stringify({ sources: [{ path: 'src/theme.css', kind: 'theme' }, { path: 'src/layout.tsx', kind: 'shell' }], images: [], references: pages, frame: FACTS }));
  const sealed = ground(where, 'ground-seal');
  assert.equal(sealed.code, 0, sealed.stdout + sealed.stderr);
  const change = text => {
    for (let at = 0; at < 5; at += 1) write(`part-${at}.tsx`, `part ${at}, ${text}`);
    for (let at = 30; at < 36; at += 1) write(`screen-${at}.tsx`, `${at}, ${text}`);
  };
  return { where, pages, change };
}

const NAMED = [0, 1, 2, 3, 4].map(at => `screen-${at}`);

/** Draw the pages a plan names again, as its drawing agents do, and seal. */
async function drawAndSeal(where, plan, pages) {
  await new Promise(resolve => setTimeout(resolve, 20));
  for (const group of plan.groups) {
    for (const slug of group.pages) page(where, `reference/${slug}.html`, `<p>${slug}, again</p>\n`);
    part(where, group.id, { references: pages.filter(each => group.pages.includes(each.slug)) });
  }
  const sealed = ground(where, 'ground-seal');
  assert.equal(sealed.code, 0, sealed.stdout + sealed.stderr);
  return sealed.json;
}

test('narrow: a turn naming five screens draws five pages, not the thirty that share a changed component, and marks the rest', async t => {
  const { where, pages, change } = wide(t);
  change('changed');
  const names = `--existing=${NAMED.join()}`;
  assert.equal(ground(where, 'ground-status', [names]).json.plan.redraw.length, 30, 'drawn with every page that shares a source, it is thirty');

  const { plan } = ground(where, 'ground-clear', ['--plan', '--narrow', names]).json;
  assert.deepEqual([plan.redraw.map(each => each.slug), plan.agents, plan.kept, plan.narrow], [NAMED, 2, 34, true]);
  await drawAndSeal(where, plan, pages);

  const marked = grounding(where).references.filter(each => each.stale_sources);
  assert.equal(marked.length, 25, 'every page that shares a source hashed again is marked');
  assert.deepEqual(marked[0], { ...pages[5], stale_sources: ['src/part-0.tsx'] });
  const status = ground(where, 'ground-status', ['--existing=screen-7']).json;
  assert.deepEqual([status.status, status.reasons, status.changed.length], ['stale', ['source-changed', 'page-stale'], 6], 'the components read as sealed; the six pages of their own still count');
  assert.equal(status.references.filter(each => each.stale).length, 31, 'no page reads fresh that was not drawn');
  assert.deepEqual([status.existing.stale, status.existing.sources], [true, ['src/part-2.tsx']], 'a turn that changes a marked screen finds it stale');
  assert.deepEqual(ground(where, 'ground-status', [`--existing=${NAMED}`]).json.existing.stale, false, 'the five drawn are fresh');

  const next = ground(where, 'ground-clear', ['--plan', '--narrow', '--existing=screen-7']).json.plan;
  assert.deepEqual(next.redraw, [{ slug: 'screen-7', why: 'stale', sources: ['src/part-2.tsx'] }], 'that turn draws its page alone');
  await drawAndSeal(where, next, pages);
  assert.equal(grounding(where).references.find(each => each.slug === 'screen-7').stale_sources, undefined, 'a page drawn again loses the mark');
  assert.equal(grounding(where).references.filter(each => each.stale_sources).length, 24, 'and the others keep theirs');

  const rest = ground(where, 'ground-clear', ['--plan']).json.plan;
  assert.deepEqual([rest.redraw.length, rest.redraw.every(each => each.why === 'stale' && each.sources.length === 1), rest.kept], [30, true, 9], 'a later --ground draws what is left');
  await drawAndSeal(where, rest, pages);
  assert.equal(ground(where, 'ground-status').json.status, 'fresh');
});

test('narrow: a page left behind a shared source brings no fresh page that shares it', () => {
  const doc = sealedDocument([ref('a', 'src/shared.tsx'), { ...ref('b', 'src/shared.tsx'), stale_sources: ['src/shared.tsx'] }, { ...ref('c', 'src/shared.tsx'), stale_sources: ['src/shared.tsx'] }]);
  assert.deepEqual(groundPlan(doc, {}, { names: ['B'] }).redraw.map(each => each.slug), ['b']);
  assert.deepEqual(groundPlan(doc, {}).redraw.map(each => each.slug), ['b', 'c']);
});

test('narrow: strings drawn for a named page mark the kept page that lists a changed catalogue', async t => {
  const where = built(t);
  const doc = grounding(where);
  for (const slug of ['a', 'c']) doc.references.find(each => each.slug === slug).sources.push('src/en.json');
  fs.writeFileSync(path.join(where.pack, 'grounding.json'), JSON.stringify(doc));
  fs.writeFileSync(path.join(where.root, 'src/en.json'), '{"title": "Hi"}\n');
  const { plan } = ground(where, 'ground-clear', ['--plan', '--narrow', '--existing=A']).json;
  assert.deepEqual([plan.redraw.map(each => each.slug), plan.strings.sources], [['a'], ['src/en.json']]);
  await new Promise(resolve => setTimeout(resolve, 20));
  page(where, 'strings/en.md', 'Hi\n');
  page(where, 'reference/a.html', '<p>a again</p>\n');
  part(where, 'pages-1', { sources: [{ path: 'src/en.json', kind: 'i18n' }], references: [{ slug: 'a', title: 'A', sources: ['src/a.tsx', 'src/shared.tsx', 'src/en.json'] }] });
  const sealed = ground(where, 'ground-seal');
  assert.equal(sealed.code, 0, sealed.stdout + sealed.stderr);
  assert.deepEqual(grounding(where).references.map(each => [each.slug, each.stale_sources]), [['a', undefined], ['b', undefined], ['c', ['src/en.json']]]);
});

test('refresh: a lockfile recorded for two packages is not read as changed', async t => {
  const where = built(t);
  const version = name => ({ version: name === 'kit' ? '1.0.0' : '2.0.0' });
  fs.writeFileSync(path.join(where.root, 'package-lock.json'), JSON.stringify({ packages: { 'node_modules/kit': version('kit'), 'node_modules/icons': version('icons') } }));
  const doc = grounding(where);
  for (const name of ['kit', 'icons']) {
    const source = { path: 'package-lock.json', kind: 'lockfile', package: name };
    doc.sources.push({ ...source, ...hashSource(where.root, source) });
  }
  fs.writeFileSync(path.join(where.pack, 'grounding.json'), JSON.stringify(doc));
  fs.writeFileSync(path.join(where.root, 'src/c.tsx'), 'c changed\n');
  const { plan } = ground(where, 'ground-clear', ['--plan', '--narrow', '--existing=C']).json;
  assert.equal(plan.frame_check, false);
  await drawAndSeal(where, plan, [{ slug: 'c', title: 'C', sources: ['src/c.tsx'] }]);
  assert.equal(ground(where, 'ground-status').json.status, 'fresh');
});

test('--ground --yes: a changed frame marks the other pages, a second one leaves them, and only a person\'s --ground or --all draws them', async t => {
  const where = built(t);
  const all = [['a', 'src/a.tsx', 'src/shared.tsx'], ['b', 'src/b.tsx', 'src/shared.tsx'], ['c', 'src/c.tsx']].map(([slug, ...sources]) => ({ slug, title: slug.toUpperCase(), sources }));
  fs.writeFileSync(path.join(where.root, 'src/theme.css'), ':root { --accent: #933; }\n');
  fs.writeFileSync(path.join(where.root, 'src/c.tsx'), 'c changed\n');
  const differs = { ...FACTS, values: [{ name: '--accent', value: '#933' }, FACTS.values[1]] };
  const { cleared, decided } = await checkFrame(where, ['--narrow'], differs);
  assert.deepEqual([cleared.plan.asks, cleared.plan.if_frame_differs, cleared.plan.redraw.map(each => each.slug)], [false, null, ['c']]);
  assert.deepEqual([decided.frame, decided.plan.kind, decided.left_stale], ['changed', 'refresh', ['a', 'b']], 'no page is added for the frame');
  const sealed = await drawAndSeal(where, decided.plan, all);
  assert.deepEqual([sealed.build.left_stale, sealed.stale], [['a', 'b'], ['a', 'b']], 'the close counts the pages left');

  const again = ground(where, 'ground-clear', ['--plan', '--narrow']).json;
  assert.deepEqual([again.plan.kind, again.cleared, again.started], ['none', 0, null], 'a second --yes draws none of them');
  fs.writeFileSync(path.join(where.root, 'src/b.tsx'), 'b changed\n');
  const own = ground(where, 'ground-clear', ['--plan', '--narrow']).json.plan;
  assert.deepEqual(own.redraw, [{ slug: 'b', why: 'stale', sources: ['src/b.tsx'] }], 'but a page whose own file changed is drawn');
  assert.deepEqual((await drawAndSeal(where, own, all)).stale, ['a']);

  assert.deepEqual(ground(where, 'ground-status').json.plan.redraw, [{ slug: 'a', why: 'frame', sources: [] }], 'a person\'s --ground draws what is left');
  assert.deepEqual(ground(where, 'ground-clear', ['--plan', '--narrow', '--all']).json.plan.redraw.length, 3, 'and --all everything');
});

test('--ground --yes: the rules take the narrow plan, and leave every page to a person\'s answer or --all', () => {
  const read = file => fs.readFileSync(path.join(ROOT, 'plugins/maister', file), 'utf8').replace(/\s+/g, ' ');
  const rules = read('skills/mockup-studio/references/grounding-pack.md');
  assert.match(rules, /With `--yes`, go straight to the clear, with `--narrow` beside the same flags/);
  assert.match(rules, /Only "Every page if the frame differs", or `--all`, lets a changed frame redraw every page/);
  assert.match(rules, /The tokens or shell changed: <n> pages not drawn again are marked stale\./);
  assert.match(read('skills/mockup-studio/SKILL.md'), /`--yes`, never ask, and draw only the pages whose own files changed/);
});

test('logic: the build rules and the drawing agent leave a logic module out of a page\'s sources', () => {
  const read = file => fs.readFileSync(path.join(ROOT, 'plugins/maister', file), 'utf8').replace(/\s+/g, ' ');
  const rules = read('skills/mockup-studio/references/grounding-pack.md');
  assert.match(rules, /\*\*A page's sources are the files whose markup, copy or style it shows\*\*/);
  assert.match(rules, /A module that only computes, stores or fetches values — [^.]+ — is read when the page needs it and left out of the page's `sources`/);
  assert.match(rules, /A file that does both is a source/);
  assert.match(read('agents/grounding-pack-builder.md'), /a module that only computes, stores or fetches values is read when you need it and never listed, even when the old pack recorded it for that page/);
});
