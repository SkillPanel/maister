import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ROOT, git, gitScratch, run } from '../helpers.mjs';
import { DIFF_LINE_CAP, GROUNDING_KEYS, SCRIPT_VERBS, departures } from '../../plugins/maister/skills/mockup-studio/scripts/lib/shapes.mjs';

// Before `--ground` redraws a stale reference page it checks whether the
// change shows on it at all: `turn.mjs ground-diff` takes, from git, the diff
// between the content each changed source was sealed with and the file now,
// a checking agent answers per page in `.checks/<group>.json`, and
// `turn.mjs ground-reseal` takes again the hashes of the pages answered not
// visible. Each test works in its own git project under the OS temp directory.

const TURN = path.join(ROOT, 'plugins/maister/skills/mockup-studio/scripts/turn.mjs');
const PACK = '.maister/docs/design-context';

const FILES = {
  'src/theme.css': ':root { --accent: #336; }\n',
  'src/layout.html': '<header>App</header>\n',
  'locales/en.json': '{"hello": "Hello"}\n',
  'src/home.html': '<main>\n  <h1>Home</h1>\n  <p>Welcome</p>\n</main>\n',
  'src/list.html': '<ul>\n  <li>one</li>\n</ul>\n',
  'src/shared.html': '<nav>shared</nav>\n',
  'src/greet.html': '<p>{{hello}}</p>\n',
  'src/logo.bin': Buffer.from([0, 1, 2, 3]),
};

const REFERENCES = [
  { slug: 'home', title: 'Home', sources: ['src/home.html', 'src/shared.html'] },
  { slug: 'list', title: 'The list', sources: ['src/list.html', 'src/shared.html'] },
  { slug: 'greet', title: 'Greeting', sources: ['src/greet.html', 'locales/en.json'] },
  { slug: 'logo', title: 'Logo', sources: ['src/logo.bin'] },
];

function write(project, file, content) {
  fs.mkdirSync(path.dirname(path.join(project.root, file)), { recursive: true });
  fs.writeFileSync(path.join(project.root, file), content);
}

function ground(project, verbName, extra = []) {
  const result = run(TURN, [verbName, `--pack=${project.pack}`, `--root=${project.root}`, ...extra], undefined, {}, project.root);
  let json = null;
  try {
    json = JSON.parse(result.stdout);
  } catch {
    // no JSON: asserted by the test
  }
  return { ...result, json };
}

const grounding = project => JSON.parse(fs.readFileSync(path.join(project.pack, 'grounding.json'), 'utf8'));
const staleOf = project => ground(project, 'ground-status').json.references.filter(each => each.stale).map(each => each.slug);

/** A git project with every source committed and a pack sealed over it; `extra` references are added to the seal. */
function sealedProject(t, { extra = [], before = () => {} } = {}) {
  const project = gitScratch(t, FILES);
  project.pack = path.join(project.root, PACK);
  before(project);
  fs.mkdirSync(path.join(project.pack, 'reference'), { recursive: true });
  fs.writeFileSync(path.join(project.pack, 'tokens.md'), '# Tokens\n');
  fs.writeFileSync(path.join(project.pack, 'shell.html'), '<header>App</header>\n');
  const references = [...REFERENCES, ...extra];
  for (const each of references) fs.writeFileSync(path.join(project.pack, 'reference', `${each.slug}.html`), `<main>${each.title}</main>\n`);
  fs.writeFileSync(path.join(project.pack, '.sources.json'), JSON.stringify({
    sources: [
      { path: 'src/theme.css', kind: 'theme' },
      { path: 'src/layout.html', kind: 'shell' },
      { path: 'locales/en.json', kind: 'i18n' },
    ],
    images: [],
    references,
  }));
  const sealed = ground(project, 'ground-seal');
  assert.equal(sealed.code, 0, sealed.stdout + sealed.stderr);
  return project;
}

function answer(project, group, pages) {
  fs.mkdirSync(path.join(project.pack, '.checks'), { recursive: true });
  fs.writeFileSync(path.join(project.pack, '.checks', `${group}.json`), JSON.stringify({ pages }));
}

const exists = (project, rel) => fs.existsSync(path.join(project.pack, rel));

// ---------------------------------------------------------------- ground-diff

test('ground-diff writes the diff of a committed source, read as text, and prints the pages to check in groups', t => {
  const project = sealedProject(t);
  // The working copy is CRLF: the diff reads it as LF, the way the hash does.
  write(project, 'src/home.html', '<main>\r\n  <h1>Home</h1>\r\n  <p>Welcome back</p>\r\n</main>\r\n');
  const diffed = ground(project, 'ground-diff');
  assert.equal(diffed.code, 0, diffed.stdout + diffed.stderr);
  assert.deepEqual(departures(diffed.json, { type: 'object', keys: SCRIPT_VERBS['ground-diff'].result }, 'result'), []);
  const file = path.join(project.pack, '.diffs', 'home.diff');
  assert.deepEqual(diffed.json.pages, [{ slug: 'home', title: 'Home', page: path.join(project.pack, 'reference', 'home.html'), diff: file, lines: diffed.json.pages[0].lines }]);
  assert.deepEqual(diffed.json.unchecked, []);
  assert.deepEqual(diffed.json.groups, [{ id: 'check-1', pages: ['home'] }]);
  assert.equal(diffed.json.agents, 1);

  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /^diff --git a\/src\/home\.html b\/src\/home\.html\n/);
  assert.match(text, /\n--- a\/src\/home\.html\n\+\+\+ b\/src\/home\.html\n/);
  assert.match(text, /\n-  <p>Welcome<\/p>\n\+  <p>Welcome back<\/p>\n/);
  assert.doesNotMatch(text, /\r/, 'no line ending shows as a change');
  assert.equal(diffed.json.pages[0].lines, text.split('\n').length - 1);
  assert.equal(exists(project, '.diffs/.work'), false, 'the work folder is removed');

  const check = JSON.parse(fs.readFileSync(path.join(project.pack, '.diff-check.json'), 'utf8'));
  const sealedHash = grounding(project).sources.find(each => each.path === 'src/home.html').hash;
  assert.deepEqual(check.pages, [{ slug: 'home', sources: [{ path: 'src/home.html', sealed: sealedHash, now: check.pages[0].sources[0].now }] }]);
  assert.notEqual(check.pages[0].sources[0].now, sealedHash);
  const ignore = fs.readFileSync(path.join(project.pack, '.gitignore'), 'utf8').split('\n');
  for (const name of ['.diffs/', '.diff-check.json', '.checks/']) assert.ok(ignore.includes(name), name);
});

test('ground-diff with nothing stale prints no page and writes nothing, and removes a check left before', t => {
  const project = sealedProject(t);
  fs.mkdirSync(path.join(project.pack, '.checks'));
  fs.writeFileSync(path.join(project.pack, '.checks', 'check-1.json'), '{}');
  const diffed = ground(project, 'ground-diff');
  assert.equal(diffed.code, 0, diffed.stdout + diffed.stderr);
  assert.deepEqual(diffed.json, { ok: true, pages: [], unchecked: [], groups: [], agents: 0 });
  for (const rel of ['.diffs', '.diff-check.json', '.checks']) assert.equal(exists(project, rel), false, rel);
});

test('ground-diff leaves unchecked a page whose change a diff cannot speak for, each with its reason', t => {
  const fresh = { slug: 'fresh', title: 'Fresh', sources: ['src/fresh.html'] };
  const big = { slug: 'big', title: 'Big', sources: ['src/big.html'] };
  const gone = { slug: 'gone', title: 'Gone', sources: ['src/gone.html'] };
  const framed = { slug: 'framed', title: 'Framed', sources: ['src/framed.html'] };
  const behind = { slug: 'behind', title: 'Behind', sources: ['src/behind.html'] };
  const lines = n => Array.from({ length: n }, (_, at) => `line ${at}`).join('\n') + '\n';
  const project = sealedProject(t, {
    extra: [fresh, big, gone, framed, behind],
    before: p => {
      for (const [file, content] of [['src/big.html', lines(DIFF_LINE_CAP)], ['src/gone.html', 'g\n'], ['src/framed.html', 'f\n'], ['src/behind.html', 'b\n']]) write(p, file, content);
      git(p.root, ['add', '--', 'src/big.html', 'src/gone.html', 'src/framed.html', 'src/behind.html']);
      git(p.root, ['commit', '-qm', 'more screens']);
      // Sealed while never committed or staged: git holds no old content for it.
      write(p, 'src/fresh.html', '<p>fresh</p>\n');
    },
  });
  // A page drawn under an older frame, and one a narrow build left behind.
  const document = grounding(project);
  document.references = document.references.map(each => (each.slug === 'framed' ? { ...each, frame_stale: true }
    : each.slug === 'behind' ? { ...each, stale_sources: ['src/behind.html'] } : each));
  fs.writeFileSync(path.join(project.pack, 'grounding.json'), JSON.stringify(document));

  write(project, 'src/fresh.html', '<p>fresh, changed</p>\n');
  write(project, 'src/big.html', lines(DIFF_LINE_CAP).replace(/line/g, 'row'));
  fs.unlinkSync(path.join(project.root, 'src/gone.html'));
  write(project, 'locales/en.json', '{"hello": "Hi"}\n');
  write(project, 'src/logo.bin', Buffer.from([0, 9, 9, 9]));
  write(project, 'src/list.html', '<ul>\n  <li>two</li>\n</ul>\n');

  const diffed = ground(project, 'ground-diff');
  assert.equal(diffed.code, 0, diffed.stdout + diffed.stderr);
  assert.deepEqual(diffed.json.pages.map(each => each.slug), ['list']);
  assert.deepEqual(diffed.json.unchecked, [
    { slug: 'greet', why: 'not-own-source' },
    { slug: 'logo', why: 'binary' },
    { slug: 'fresh', why: 'no-old-content' },
    { slug: 'big', why: 'too-large' },
    { slug: 'gone', why: 'source-gone' },
    { slug: 'framed', why: 'frame-stale' },
    { slug: 'behind', why: 'page-stale' },
  ]);
  for (const slug of ['greet', 'logo', 'fresh', 'big']) assert.equal(exists(project, `.diffs/${slug}.diff`), false, slug);
  const check = JSON.parse(fs.readFileSync(path.join(project.pack, '.diff-check.json'), 'utf8'));
  assert.deepEqual(check.pages.map(each => each.slug), ['list']);
});

test('ground-diff with --existing checks only the pages those names match', t => {
  const project = sealedProject(t);
  write(project, 'src/home.html', '<main>changed</main>\n');
  write(project, 'src/list.html', '<ul>changed</ul>\n');
  const all = ground(project, 'ground-diff');
  assert.deepEqual(all.json.pages.map(each => each.slug), ['home', 'list']);
  const scoped = ground(project, 'ground-diff', ['--existing=Home']);
  assert.equal(scoped.code, 0, scoped.stdout + scoped.stderr);
  assert.deepEqual(scoped.json.pages.map(each => each.slug), ['home']);
  assert.deepEqual(scoped.json.unchecked, []);
  assert.equal(exists(project, '.diffs/list.diff'), false, 'the earlier call\'s diffs are removed');
});

test('ground-diff splits many pages into at most four groups', t => {
  const extra = Array.from({ length: 14 }, (_, at) => ({ slug: `page-${at}`, title: `Page ${at}`, sources: [`src/page-${at}.html`] }));
  const project = sealedProject(t, {
    extra,
    before: p => {
      for (const each of extra) write(p, each.sources[0], `<p>${each.title}</p>\n`);
      git(p.root, ['add', '--', ...extra.map(each => each.sources[0])]);
      git(p.root, ['commit', '-qm', 'pages']);
    },
  });
  for (const each of extra) write(project, each.sources[0], `<p>${each.title}, changed</p>\n`);
  const diffed = ground(project, 'ground-diff');
  assert.equal(diffed.json.pages.length, 14);
  assert.equal(diffed.json.groups.length, 4);
  assert.deepEqual(diffed.json.groups.map(each => each.id), ['check-1', 'check-2', 'check-3', 'check-4']);
  assert.deepEqual(diffed.json.groups.flatMap(each => each.pages).sort(), extra.map(each => each.slug).sort());
});

test('ground-diff refuses a pack with no grounding.json or a build under way, and writes nothing', t => {
  const project = sealedProject(t);
  write(project, 'src/home.html', '<main>changed</main>\n');
  fs.writeFileSync(path.join(project.pack, '.build-started'), '{}');
  const underWay = ground(project, 'ground-diff');
  assert.equal(underWay.code, 1);
  assert.equal(underWay.json.code, 'pack-unsealed');
  assert.match(underWay.json.message, /has a build under way that was never sealed.*Nothing was written/);
  assert.equal(exists(project, '.diffs'), false);
  fs.unlinkSync(path.join(project.pack, '.build-started'));
  fs.unlinkSync(path.join(project.pack, 'grounding.json'));
  const none = ground(project, 'ground-diff');
  assert.equal(none.json.code, 'pack-unsealed');
  assert.match(none.json.message, /holds no grounding\.json/);
});

// ---------------------------------------------------------------- ground-reseal

test('ground-reseal makes a page answered not visible fresh, records it as a re-seal and deletes the check', t => {
  const project = sealedProject(t);
  write(project, 'src/home.html', '<main>\n  <h1>Home</h1>\n  <p>Welcome</p>\n</main>\n<!-- a comment -->\n');
  assert.deepEqual(staleOf(project), ['home']);
  const digest = grounding(project).digest;
  ground(project, 'ground-diff');
  answer(project, 'check-1', [{ slug: 'home', visible: false, why: 'a comment only' }]);
  const resealed = ground(project, 'ground-reseal');
  assert.equal(resealed.code, 0, resealed.stdout + resealed.stderr);
  assert.deepEqual(departures(resealed.json, { type: 'object', keys: SCRIPT_VERBS['ground-reseal'].result }, 'result'), []);
  assert.deepEqual(resealed.json.resealed, [{ slug: 'home', sources: ['src/home.html'] }]);
  assert.deepEqual(resealed.json.still_stale, []);
  assert.notEqual(resealed.json.digest, digest);

  const written = grounding(project);
  assert.deepEqual(departures(written, { type: 'object', keys: GROUNDING_KEYS }, 'grounding'), []);
  assert.equal(written.digest, resealed.json.digest);
  const { at, ...record } = written.last_build;
  assert.ok(at);
  assert.deepEqual(record, { kind: 'reseal', why: [], redrawn: [], added: [], dropped: [], strings: false, kept: 3, resealed: [{ slug: 'home', sources: ['src/home.html'] }] });
  assert.deepEqual(staleOf(project), []);
  assert.equal(ground(project, 'ground-status').json.status, 'fresh');
  for (const rel of ['.diffs', '.diff-check.json', '.checks']) assert.equal(exists(project, rel), false, rel);

  // A second check in the same --ground run merges into the one record.
  write(project, 'src/list.html', '<ul>\n  <li>one</li>\n</ul>\n\n');
  ground(project, 'ground-diff');
  answer(project, 'check-1', [{ slug: 'list', visible: false }]);
  const again = ground(project, 'ground-reseal');
  assert.equal(again.code, 0, again.stdout + again.stderr);
  assert.deepEqual(grounding(project).last_build.resealed, [{ slug: 'home', sources: ['src/home.html'] }, { slug: 'list', sources: ['src/list.html'] }]);
});

test('ground-reseal of a source two pages share leaves the page answered visible stale, behind that source', t => {
  const project = sealedProject(t);
  write(project, 'src/shared.html', '<nav>shared, renamed</nav>\n');
  assert.deepEqual(staleOf(project), ['home', 'list']);
  ground(project, 'ground-diff');
  answer(project, 'check-1', [{ slug: 'home', visible: false }, { slug: 'list', visible: true, why: 'the label shows' }]);
  const resealed = ground(project, 'ground-reseal');
  assert.equal(resealed.code, 0, resealed.stdout + resealed.stderr);
  assert.deepEqual(resealed.json.resealed, [{ slug: 'home', sources: ['src/shared.html'] }]);
  assert.deepEqual(resealed.json.still_stale, ['list']);
  const list = grounding(project).references.find(each => each.slug === 'list');
  assert.deepEqual(list.stale_sources, ['src/shared.html']);
  assert.equal(grounding(project).references.find(each => each.slug === 'home').stale_sources, undefined);
  assert.deepEqual(staleOf(project), ['list']);
  assert.deepEqual(ground(project, 'ground-status').json.plan.redraw.map(each => each.slug), ['list'], '--ground redraws it');
});

test('ground-reseal counts a page with no answer as visible', t => {
  const project = sealedProject(t);
  write(project, 'src/home.html', '<main>changed</main>\n');
  write(project, 'src/list.html', '<ul>changed</ul>\n');
  ground(project, 'ground-diff');
  answer(project, 'check-1', [{ slug: 'home', visible: false }]);
  const resealed = ground(project, 'ground-reseal');
  assert.equal(resealed.code, 0, resealed.stdout + resealed.stderr);
  assert.deepEqual(resealed.json.resealed.map(each => each.slug), ['home']);
  assert.deepEqual(resealed.json.still_stale, ['list']);

  // With no answers at all nothing is re-sealed and the pack stays as it was.
  write(project, 'src/home.html', '<main>changed again</main>\n');
  ground(project, 'ground-diff');
  const before = fs.readFileSync(path.join(project.pack, 'grounding.json'));
  const none = ground(project, 'ground-reseal');
  assert.equal(none.code, 0, none.stdout + none.stderr);
  assert.deepEqual(none.json.resealed, []);
  assert.deepEqual(fs.readFileSync(path.join(project.pack, 'grounding.json')), before);
  assert.equal(exists(project, '.diff-check.json'), false);
});

test('ground-reseal refuses answers given on a diff the source has moved past, and writes nothing', t => {
  const project = sealedProject(t);
  write(project, 'src/home.html', '<main>changed</main>\n');
  ground(project, 'ground-diff');
  answer(project, 'check-1', [{ slug: 'home', visible: false }]);
  write(project, 'src/home.html', '<main>changed twice</main>\n');
  const before = fs.readFileSync(path.join(project.pack, 'grounding.json'));
  const refused = ground(project, 'ground-reseal');
  assert.equal(refused.code, 1);
  assert.equal(refused.json.code, 'diff-outdated');
  assert.match(refused.json.message, /^src\/home\.html no longer read as they did.*Nothing was written; run ground-diff again/);
  assert.deepEqual(fs.readFileSync(path.join(project.pack, 'grounding.json')), before);
  assert.equal(exists(project, '.checks/check-1.json'), true, 'the answers are kept');
});

test('ground-reseal refuses with no check, and answers that are not their shape or answer for a page not checked', t => {
  const project = sealedProject(t);
  const missing = ground(project, 'ground-reseal');
  assert.equal(missing.code, 1);
  assert.equal(missing.json.code, 'check-file-missing');
  assert.match(missing.json.message, /\.diff-check\.json does not exist.*Nothing was written; run ground-diff/);

  write(project, 'src/home.html', '<main>changed</main>\n');
  ground(project, 'ground-diff');
  const before = fs.readFileSync(path.join(project.pack, 'grounding.json'));
  for (const [why, body, wanted] of [
    ['not JSON', '{"pages": [', /is not JSON/],
    ['a string for visible', JSON.stringify({ pages: [{ slug: 'home', visible: 'no' }] }), /does not have the declared shape/],
    ['a page not checked', JSON.stringify({ pages: [{ slug: 'list', visible: false }] }), /answers for "list", a page ground-diff did not take a diff for/],
  ]) {
    fs.mkdirSync(path.join(project.pack, '.checks'), { recursive: true });
    fs.writeFileSync(path.join(project.pack, '.checks', 'check-1.json'), body);
    const refused = ground(project, 'ground-reseal');
    assert.equal(refused.code, 1, why);
    assert.equal(refused.json.code, 'check-answers-malformed', why);
    assert.match(refused.json.message, wanted, why);
    assert.match(refused.json.message, /Nothing was written and the check's files are kept/, why);
    assert.deepEqual(fs.readFileSync(path.join(project.pack, 'grounding.json')), before, why);
  }
});

test('the next seal carries the pages re-sealed since the previous build in its own record', t => {
  const project = sealedProject(t);
  write(project, 'src/shared.html', '<nav>shared, renamed</nav>\n');
  ground(project, 'ground-diff');
  answer(project, 'check-1', [{ slug: 'home', visible: false }, { slug: 'list', visible: true }]);
  assert.equal(ground(project, 'ground-reseal').code, 0);

  const cleared = ground(project, 'ground-clear', ['--plan']);
  assert.equal(cleared.code, 0, cleared.stdout + cleared.stderr);
  assert.deepEqual(cleared.json.plan.redraw.map(each => each.slug), ['list']);
  fs.writeFileSync(path.join(project.pack, 'reference', 'list.html'), '<main>The list, drawn again</main>\n');
  fs.mkdirSync(path.join(project.pack, '.sources'), { recursive: true });
  fs.writeFileSync(path.join(project.pack, '.sources', 'pages-1.json'), JSON.stringify({ references: [REFERENCES[1]] }));
  const sealed = ground(project, 'ground-seal');
  assert.equal(sealed.code, 0, sealed.stdout + sealed.stderr);
  assert.equal(sealed.json.build.kind, 'refresh');
  assert.deepEqual(sealed.json.build.resealed, [{ slug: 'home', sources: ['src/shared.html'] }]);
  assert.deepEqual(sealed.json.stale, []);
  assert.equal(grounding(project).references.find(each => each.slug === 'list').stale_sources, undefined);

  // A build after that one carries none: nothing was re-sealed since it.
  write(project, 'src/list.html', '<ul>three</ul>\n');
  ground(project, 'ground-clear', ['--plan']);
  fs.writeFileSync(path.join(project.pack, 'reference', 'list.html'), '<main>The list, once more</main>\n');
  fs.mkdirSync(path.join(project.pack, '.sources'), { recursive: true });
  fs.writeFileSync(path.join(project.pack, '.sources', 'pages-1.json'), JSON.stringify({ references: [REFERENCES[1]] }));
  const next = ground(project, 'ground-seal');
  assert.equal(next.code, 0, next.stdout + next.stderr);
  assert.equal(Object.hasOwn(next.json.build, 'resealed'), false);
});
