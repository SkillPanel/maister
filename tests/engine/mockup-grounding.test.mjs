import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { ROOT, run } from '../helpers.mjs';
import { GROUNDING_KEYS, GROUNDING_SCHEMA_VERSION } from '../../plugins/maister/skills/mockup-studio/scripts/lib/shapes.mjs';
import { blobHash, contentHash, frameRecord } from '../../plugins/maister/skills/mockup-studio/scripts/lib/grounding.mjs';

// The grounding verbs, run as a child process the way the skill runs them:
// the builder writes `<pack>/.sources.json`, `turn.mjs ground-seal` hashes
// what it names and writes `grounding.json`, and `turn.mjs ground-status`
// reads the pack back against the project. Each test works in its own scratch
// project under the OS temp directory.

const TURN = path.join(ROOT, 'plugins/maister/skills/mockup-studio/scripts/turn.mjs');
const EMPTY_BLOB = 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391';

/** A scratch project with a theme file, a lockfile, an image and a pack folder holding one file. */
function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-mockup-grounding-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const pack = path.join(root, '.maister', 'docs', 'design-context');
  fs.mkdirSync(pack, { recursive: true });
  fs.mkdirSync(path.join(root, 'src'));
  fs.writeFileSync(path.join(root, 'src', 'theme.css'), ':root { --accent: #336; }\n');
  fs.writeFileSync(path.join(root, 'logo.png'), Buffer.from([1, 2, 3]));
  fs.writeFileSync(path.join(root, 'package-lock.json'), lock('1.0.0'));
  fs.writeFileSync(path.join(pack, 'tokens.md'), '# Tokens\n');
  return { root, pack, sourcesFile: path.join(pack, '.sources.json') };
}

const lock = version => JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/ui-kit': { version }, 'node_modules/other': { version: '9.9.9' } } });

function writeSources(where, body) {
  fs.writeFileSync(where.sourcesFile, JSON.stringify(body ?? {
    sources: [
      { path: 'src/theme.css', kind: 'theme' },
      { path: 'package-lock.json', kind: 'lockfile', package: 'ui-kit' },
    ],
    images: [{ path: 'logo.png' }],
    frame: { values: [{ name: '--accent', value: '#336' }], shell: ['header'] },
  }));
}

function ground(where, verb, extra = []) {
  const result = run(TURN, [verb, `--pack=${where.pack}`, `--root=${where.root}`, ...extra], undefined, {}, where.root);
  let json = null;
  try {
    json = JSON.parse(result.stdout);
  } catch {
    // no JSON: asserted by the test
  }
  return { ...result, json };
}

function sealed(t) {
  const where = project(t);
  writeSources(where);
  const sealResult = ground(where, 'ground-seal');
  assert.equal(sealResult.code, 0, sealResult.stdout + sealResult.stderr);
  return where;
}

test('the blob hash is git\'s: the empty-blob vector, and git hash-object when git is present', t => {
  assert.equal(blobHash(Buffer.alloc(0)), EMPTY_BLOB);
  const git = spawnSync('git', ['--version'], { encoding: 'utf8' });
  if (git.status !== 0) return t.skip('git is not on PATH');
  const bytes = 'héllo\nworld\n';
  const out = spawnSync('git', ['hash-object', '--stdin'], { input: bytes, encoding: 'utf8' });
  assert.equal(blobHash(Buffer.from(bytes, 'utf8')), out.stdout.trim());
});

test('seal writes grounding.json with the declared keys and deletes the input', t => {
  const where = project(t);
  writeSources(where);
  const result = ground(where, 'ground-seal');
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.equal(result.json.ok, true);
  assert.equal(result.json.sources, 2);
  assert.equal(result.json.images, 1);
  assert.equal(fs.existsSync(where.sourcesFile), false);
  const written = JSON.parse(fs.readFileSync(path.join(where.pack, 'grounding.json'), 'utf8'));
  assert.deepEqual(Object.keys(written).sort(), Object.keys(GROUNDING_KEYS).sort());
  assert.deepEqual(written.frame, frameRecord({ values: [{ name: '--accent', value: '#336' }], shell: ['header'] }), 'the frame\'s facts are kept as their hashes and counts');
  assert.equal(written.schema_version, GROUNDING_SCHEMA_VERSION);
  assert.equal(written.digest, result.json.digest);
  const entry = written.sources.find(each => each.kind === 'lockfile');
  assert.equal(entry.package, 'ui-kit');
  assert.equal(entry.version, '1.0.0');
  assert.equal(entry.hash, blobHash(Buffer.from('ui-kit@1.0.0', 'utf8')));
  assert.deepEqual(fs.readdirSync(where.pack).filter(name => name.endsWith('.tmp')), []);
});

test('status is fresh after seal, and missing with no pack', t => {
  const where = project(t);
  const none = ground(where, 'ground-status');
  assert.equal(none.code, 0);
  assert.equal(none.json.status, 'missing');
  const done = sealed(t);
  const written = JSON.parse(fs.readFileSync(path.join(done.pack, 'grounding.json'), 'utf8'));
  const status = ground(done, 'ground-status');
  assert.equal(status.code, 0);
  assert.equal(status.json.status, 'fresh');
  assert.equal(status.json.digest, written.digest);
  assert.equal(status.json.schema_version, 1);
  assert.equal(status.json.plugin_schema_version, GROUNDING_SCHEMA_VERSION);
  assert.deepEqual([status.json.reasons, status.json.changed, status.json.gone], [[], [], []]);
});

test('a text source rewritten with CRLF line endings, and a pack file likewise, leave the pack fresh with the same digest', t => {
  const where = sealed(t);
  const written = JSON.parse(fs.readFileSync(path.join(where.pack, 'grounding.json'), 'utf8'));
  const theme = path.join(where.root, 'src', 'theme.css');
  fs.writeFileSync(theme, fs.readFileSync(theme, 'utf8').replace(/\n/g, '\r\n'));
  const tokens = path.join(where.pack, 'tokens.md');
  fs.writeFileSync(tokens, fs.readFileSync(tokens, 'utf8').replace(/\n/g, '\r\n'));
  const status = ground(where, 'ground-status').json;
  assert.equal(status.status, 'fresh');
  assert.deepEqual([status.reasons, status.changed, status.gone], [[], [], []]);
  assert.equal(status.digest, written.digest);
  assert.equal(contentHash(Buffer.from('a\r\nb\r\n', 'utf8')), blobHash(Buffer.from('a\nb\n', 'utf8')));
});

test('a binary source (a NUL byte) is hashed as it is, so a CRLF change in it makes the pack stale', t => {
  const where = project(t);
  const blob = path.join(where.root, 'src', 'font.bin');
  fs.writeFileSync(blob, Buffer.from([0, 10, 65, 10]));
  writeSources(where, { sources: [{ path: 'src/font.bin', kind: 'theme' }], images: [] });
  assert.equal(ground(where, 'ground-seal').code, 0);
  const written = JSON.parse(fs.readFileSync(path.join(where.pack, 'grounding.json'), 'utf8'));
  assert.equal(written.sources[0].hash, blobHash(Buffer.from([0, 10, 65, 10])));
  fs.writeFileSync(blob, Buffer.from([0, 13, 10, 65, 13, 10]));
  const status = ground(where, 'ground-status').json;
  assert.equal(status.status, 'stale');
  assert.deepEqual(status.changed, ['src/font.bin']);
});

test('status is stale for a changed source, a gone source and an older schema; a newer schema is reported and the pack still used', t => {
  const where = sealed(t);
  const theme = path.join(where.root, 'src', 'theme.css');
  fs.writeFileSync(theme, ':root { --accent: #633; }\n');
  let status = ground(where, 'ground-status').json;
  assert.equal(status.status, 'stale');
  assert.deepEqual(status.reasons, ['source-changed']);
  assert.deepEqual(status.changed, ['src/theme.css']);

  fs.rmSync(theme);
  status = ground(where, 'ground-status').json;
  assert.equal(status.status, 'stale');
  assert.deepEqual(status.reasons, ['source-gone']);
  assert.deepEqual(status.gone, ['src/theme.css']);

  const fresh = sealed(t);
  const file = path.join(fresh.pack, 'grounding.json');
  const document = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...document, schema_version: 0 }));
  status = ground(fresh, 'ground-status').json;
  assert.equal(status.status, 'stale');
  assert.deepEqual(status.reasons, ['schema-older']);

  fs.writeFileSync(file, JSON.stringify({ ...document, schema_version: GROUNDING_SCHEMA_VERSION + 1 }));
  status = ground(fresh, 'ground-status').json;
  assert.equal(status.status, 'fresh');
  assert.deepEqual(status.reasons, ['schema-newer']);
});

test('a changed image leaves the pack fresh, and a version change of the recorded package makes it stale', t => {
  const where = sealed(t);
  fs.writeFileSync(path.join(where.root, 'logo.png'), Buffer.from([9, 9, 9]));
  assert.equal(ground(where, 'ground-status').json.status, 'fresh');

  fs.writeFileSync(path.join(where.root, 'package-lock.json'), lock('1.0.0').replace('9.9.9', '8.8.8'));
  assert.equal(ground(where, 'ground-status').json.status, 'fresh', 'another package moving does not matter');

  fs.writeFileSync(path.join(where.root, 'package-lock.json'), lock('1.1.0'));
  const status = ground(where, 'ground-status').json;
  assert.equal(status.status, 'stale');
  assert.deepEqual(status.changed, ['package-lock.json']);
});

test('a ground-seal whose write fails is folder-unwritable, with the input kept', t => {
  const where = project(t);
  writeSources(where);
  fs.writeFileSync(path.join(where.pack, '.grounding.json.tmp'), '');
  const refused = ground(where, 'ground-seal');
  assert.equal(refused.code, 1, refused.stdout + refused.stderr);
  assert.equal(refused.json.code, 'folder-unwritable');
  assert.doesNotMatch(refused.json.message, /^[a-z-]+: /, 'the code is not repeated in the message');
  assert.match(refused.json.message, /make the pack folder writable and run ground-seal again\.$/);
  assert.ok(fs.existsSync(where.sourcesFile), 'the input file is kept');
});

test('ground-status refuses a malformed grounding.json, and ground-seal refuses a missing source', t => {
  const where = sealed(t);
  fs.writeFileSync(path.join(where.pack, 'grounding.json'), '{"schema_version": 1');
  let result = ground(where, 'ground-status');
  assert.equal(result.code, 1);
  assert.equal(result.json.code, 'grounding-malformed');
  fs.writeFileSync(path.join(where.pack, 'grounding.json'), '{"schema_version": 1}');
  assert.equal(ground(where, 'ground-status').json.code, 'grounding-malformed');

  const bare = project(t);
  writeSources(bare, { sources: [{ path: 'src/nope.css', kind: 'theme' }], images: [] });
  result = ground(bare, 'ground-seal');
  assert.equal(result.code, 1);
  assert.equal(result.json.code, 'source-missing');
  assert.equal(fs.existsSync(bare.sourcesFile), true, 'the input is kept on a refusal');
  assert.equal(fs.existsSync(path.join(bare.pack, 'grounding.json')), false);

  fs.rmSync(bare.sourcesFile);
  assert.equal(ground(bare, 'ground-seal').json.code, 'sources-file-missing');
  fs.writeFileSync(bare.sourcesFile, '{"sources": 3}');
  assert.equal(ground(bare, 'ground-seal').json.code, 'sources-file-malformed');
});

// The pack records which sources back which screen: a reference page names the
// files that produce the screen it pictures, so a turn can tell a pack stale
// for the screens it changes from one stale for others.

/**
 * A sealed project with a shell, a string catalogue and two reference pages:
 * "New outcome" (its form and a field both pages share) and "Outcome page".
 */
function screens(t) {
  const where = project(t);
  const file = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(where.root, rel)), { recursive: true });
    fs.writeFileSync(path.join(where.root, rel), text);
  };
  file('src/layout.html', '<header>App</header>\n');
  file('locales/en.json', '{"save": "Save"}\n');
  file('src/outcomes/new.html', '<form>new</form>\n');
  file('src/outcomes/show.html', '<main>show</main>\n');
  file('src/outcomes/field.html', '<input>\n');
  fs.mkdirSync(path.join(where.pack, 'reference'));
  fs.writeFileSync(path.join(where.pack, 'reference', 'new-outcome.html'), '<form>new</form>\n');
  fs.writeFileSync(path.join(where.pack, 'reference', 'outcome-page.html'), '<main>show</main>\n');
  writeSources(where, {
    sources: [
      { path: 'src/theme.css', kind: 'theme' },
      { path: 'src/layout.html', kind: 'shell' },
      { path: 'locales/en.json', kind: 'i18n' },
    ],
    images: [],
    references: [
      { slug: 'new-outcome', title: 'New outcome', sources: ['src/outcomes/new.html', 'src/outcomes/field.html'] },
      { slug: 'outcome-page', title: 'The outcome page', sources: ['./src/outcomes/show.html', 'src/outcomes/field.html'] },
    ],
  });
  const result = ground(where, 'ground-seal');
  assert.equal(result.code, 0, result.stdout + result.stderr);
  return { ...where, file, grounding: () => JSON.parse(fs.readFileSync(path.join(where.pack, 'grounding.json'), 'utf8')) };
}

const existing = (where, names) => ground(where, 'ground-status', [`--existing=${names}`]).json;

test('seal records each reference with its sources, hashing those no other kind lists as screen sources', t => {
  const where = screens(t);
  const written = where.grounding();
  assert.deepEqual(written.references, [
    { slug: 'new-outcome', title: 'New outcome', sources: ['src/outcomes/new.html', 'src/outcomes/field.html'] },
    { slug: 'outcome-page', title: 'The outcome page', sources: ['src/outcomes/show.html', 'src/outcomes/field.html'] },
  ]);
  assert.deepEqual(written.sources.map(each => `${each.kind} ${each.path}`), [
    'theme src/theme.css', 'shell src/layout.html', 'i18n locales/en.json',
    'screen src/outcomes/new.html', 'screen src/outcomes/field.html', 'screen src/outcomes/show.html',
  ]);
  assert.equal(written.sources.find(each => each.path === 'src/outcomes/new.html').hash, blobHash(Buffer.from('<form>new</form>\n')));

  const status = ground(where, 'ground-status').json;
  assert.equal(status.status, 'fresh');
  assert.deepEqual(status.references.map(each => [each.slug, each.title, each.stale]), [
    ['new-outcome', 'New outcome', false], ['outcome-page', 'The outcome page', false]]);
  assert.equal(status.existing, undefined, 'existing is printed only when asked');

  const plain = sealed(t);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(plain.pack, 'grounding.json'), 'utf8')).references, []);
  assert.deepEqual(ground(plain, 'ground-status').json.references, []);
});

test('seal refuses a reference with no page, no source, a slug that is none or one used twice, and a source that is not there', t => {
  const where = project(t);
  fs.mkdirSync(path.join(where.pack, 'reference'));
  fs.writeFileSync(path.join(where.pack, 'reference', 'home.html'), '<p>home</p>\n');
  const seal = references => {
    writeSources(where, { sources: [{ path: 'src/theme.css', kind: 'theme' }], images: [], references });
    return ground(where, 'ground-seal');
  };
  const home = { slug: 'home', title: 'Home', sources: ['src/theme.css'] };
  for (const [why, references, wanted] of [
    ['no page', [{ ...home, slug: 'settings' }], /holds no reference\/settings\.html/],
    ['no source', [{ ...home, sources: [] }], /with no source/],
    ['not a slug', [{ ...home, slug: 'Home Page' }], /is not a slug/],
    ['a slug twice', [home, home], /an earlier reference already has/],
    ['a path outside the root', [{ ...home, sources: ['../elsewhere.html'] }], /not a path inside the project root/],
  ]) {
    const refused = seal(references);
    assert.equal(refused.code, 1, why);
    assert.equal(refused.json.code, 'sources-file-malformed', why);
    assert.match(refused.json.message, wanted, why);
    assert.equal(fs.existsSync(path.join(where.pack, 'grounding.json')), false, why);
  }
  const gone = seal([{ ...home, sources: ['src/nope.html'] }]);
  assert.equal(gone.json.code, 'source-missing');
  assert.equal(seal([home]).code, 0, 'a reference may name a source another kind already lists');
  const written = JSON.parse(fs.readFileSync(path.join(where.pack, 'grounding.json'), 'utf8'));
  assert.deepEqual(written.sources.map(each => each.kind), ['theme']);
});

test('status matches the existing screens a turn names by name, slug, title or source path, and lists the rest', t => {
  const where = screens(t);
  const asked = existing(where, 'New Outcome, outcome-page ,src/outcomes/show.html,Billing,');
  assert.deepEqual(asked.existing, {
    matched: [
      { name: 'New Outcome', reference: 'new-outcome' },
      { name: 'outcome-page', reference: 'outcome-page' },
      { name: 'src/outcomes/show.html', reference: 'outcome-page' },
    ],
    unmatched: ['Billing'],
    stale: false,
    sources: [],
    stale_pages: [],
  });
  assert.deepEqual(existing(where, 'The outcome page').existing.matched, [{ name: 'The outcome page', reference: 'outcome-page' }]);

  const none = project(t);
  const { plan: named, ...missing } = existing(none, 'New outcome');
  const { plan: _plan, ...bare } = ground(none, 'ground-status').json;
  assert.deepEqual(missing, { ...bare, existing: { matched: [], unmatched: ['New outcome'], stale: false, sources: [], stale_pages: [] } });
  assert.deepEqual(named.add, [{ name: 'New outcome', why: 'missing' }], 'a first build draws the named screen too');
});

test('a stale pack is stale for a turn only when a changed source backs a screen the turn changes', async t => {
  await t.test('a screen\'s own source: stale for the turn that changes that screen, not for one that changes another', () => {
    const where = screens(t);
    where.file('src/outcomes/new.html', '<form>new, with a goal</form>\n');
    const mine = existing(where, 'New outcome');
    assert.equal(mine.status, 'stale');
    assert.deepEqual(mine.reasons, ['source-changed']);
    assert.deepEqual(mine.existing.stale, true);
    assert.deepEqual(mine.existing.sources, ['src/outcomes/new.html']);
    assert.deepEqual(mine.references.map(each => each.stale), [true, false]);
    assert.deepEqual(mine.existing.stale_pages, ['new-outcome'], 'the stale page the turn draws on is named');
    assert.deepEqual(existing(where, 'New outcome,Outcome page,src/outcomes/new.html').existing.stale_pages, ['new-outcome'], 'each stale page once, a fresh one never');

    const other = existing(where, 'Outcome page');
    assert.equal(other.status, 'stale', 'the pack is stale all the same');
    assert.deepEqual(other.existing, { matched: [{ name: 'Outcome page', reference: 'outcome-page' }], unmatched: [], stale: false, sources: [], stale_pages: [] });
    assert.equal(existing(where, 'Billing').existing.stale, false, 'a screen the pack has no reference for is not backed by another screen\'s source');
  });

  await t.test('a source two references share is stale for both, and a gone one counts as a changed one', () => {
    const where = screens(t);
    fs.rmSync(path.join(where.root, 'src/outcomes/field.html'));
    for (const name of ['New outcome', 'Outcome page']) {
      const asked = existing(where, name);
      assert.deepEqual(asked.reasons, ['source-gone']);
      assert.deepEqual([asked.existing.stale, asked.existing.sources], [true, ['src/outcomes/field.html']], name);
      assert.equal(asked.existing.stale_pages.length, 1, name);
    }
  });

  await t.test('the shell and the theme back every screen; a changed string catalogue alone backs none', () => {
    for (const [rel, text, stale] of [
      ['src/layout.html', '<header>App, renamed</header>\n', true],
      ['src/theme.css', ':root { --accent: #633; }\n', true],
      ['locales/en.json', '{"save": "Save changes"}\n', false],
    ]) {
      const where = screens(t);
      where.file(rel, text);
      const asked = existing(where, 'New outcome');
      assert.equal(asked.status, 'stale', rel);
      assert.deepEqual([asked.existing.stale, asked.existing.sources], [stale, stale ? [rel] : []], rel);
    }
  });

  await t.test('a turn that changes no existing screen is never the reason to rebuild, and an older schema always is', () => {
    const where = screens(t);
    where.file('src/layout.html', '<header>App, renamed</header>\n');
    assert.deepEqual(existing(where, ' , ').existing, { matched: [], unmatched: [], stale: false, sources: [], stale_pages: [] });
    const old = screens(t);
    fs.writeFileSync(path.join(old.pack, 'grounding.json'), JSON.stringify({ ...old.grounding(), schema_version: 0 }));
    assert.equal(existing(old, 'New outcome').existing.stale, true);
    assert.equal(existing(old, ' ').existing.stale, false);
  });
});

/** Write a reference page and its input file into a pack, then run `ground-add`. */
function add(where, body, { page = '<section>billing</section>\n' } = {}) {
  if (page !== null) {
    fs.mkdirSync(path.join(where.pack, 'reference'), { recursive: true });
    fs.writeFileSync(path.join(where.pack, 'reference', `${body.slug}.html`), page);
  }
  fs.writeFileSync(path.join(where.pack, '.reference.json'), typeof body === 'string' ? body : JSON.stringify(body));
  return ground(where, 'ground-add');
}

const BILLING = { slug: 'billing', title: 'Billing', sources: ['src/billing.html'] };

test('ground-add records one more reference in a sealed pack, hashing only its sources and taking the digest again', t => {
  const where = screens(t);
  where.file('src/billing.html', '<section>billing</section>\n');
  const before = where.grounding();
  assert.deepEqual(existing(where, 'Billing').existing.unmatched, ['Billing']);

  const added = add(where, BILLING);
  assert.equal(added.code, 0, added.stdout + added.stderr);
  const after = where.grounding();
  assert.deepEqual(added.json, { ok: true, digest: after.digest, reference: 'billing', references: 3, sources: before.sources.length + 1 });
  assert.notEqual(after.digest, before.digest, 'the pack holds one more file and one more source');
  // A pack sealed with no frame facts keeps no frame record.
  assert.deepEqual(Object.keys(after).sort(), Object.keys(GROUNDING_KEYS).filter(key => key !== 'frame').sort());
  assert.deepEqual([after.schema_version, after.built, after.images], [before.schema_version, before.built, before.images]);
  assert.deepEqual(after.sources.slice(0, before.sources.length), before.sources, 'every recorded hash is kept as it was sealed');
  assert.deepEqual(after.sources.at(-1), { path: 'src/billing.html', hash: blobHash(Buffer.from('<section>billing</section>\n')), kind: 'screen' });
  assert.deepEqual(after.references.at(-1), BILLING);
  assert.equal(fs.existsSync(path.join(where.pack, '.reference.json')), false, 'the input is consumed');
  assert.ok(fs.readFileSync(path.join(where.pack, '.gitignore'), 'utf8').split('\n').includes('.reference.json'));

  const status = existing(where, 'Billing');
  assert.equal(status.status, 'fresh');
  assert.equal(status.digest, after.digest);
  assert.deepEqual(status.existing.matched, [{ name: 'Billing', reference: 'billing' }]);

  where.file('src/billing.html', '<section>billing, with invoices</section>\n');
  assert.deepEqual(existing(where, 'Billing').existing.sources, ['src/billing.html'], 'the added screen\'s source now stales the pack for it');
});

test('ground-add leaves a stale pack stale: no recorded hash is taken again', t => {
  const where = screens(t);
  where.file('src/billing.html', '<section>billing</section>\n');
  where.file('src/outcomes/show.html', '<main>show, restructured</main>\n');
  where.file('src/theme.css', ':root { --accent: #633; }\n');
  const before = ground(where, 'ground-status').json;
  assert.deepEqual(before.changed, ['src/theme.css', 'src/outcomes/show.html']);
  const added = add(where, { ...BILLING, sources: ['src/billing.html', 'src/layout.html'] });
  assert.equal(added.code, 0, added.stdout + added.stderr);
  const after = ground(where, 'ground-status').json;
  assert.deepEqual([after.status, after.reasons, after.changed], ['stale', ['source-changed'], before.changed]);
  assert.deepEqual(where.grounding().sources.find(each => each.path === 'src/layout.html').kind, 'shell', 'a source another kind lists keeps its kind');
});

test('ground-add refuses what it cannot add, writes nothing and keeps its input', async t => {
  const where = screens(t);
  where.file('src/billing.html', '<section>billing</section>\n');
  const sealedText = fs.readFileSync(path.join(where.pack, 'grounding.json'), 'utf8');
  const refused = (result, code, wanted) => {
    assert.equal(result.code, 1, result.stdout + result.stderr);
    assert.equal(result.json.code, code);
    if (wanted) assert.match(result.json.message, wanted);
    assert.doesNotMatch(result.json.message, /^[a-z-]+: /, 'the code is not repeated in the message');
    assert.equal(fs.readFileSync(path.join(where.pack, 'grounding.json'), 'utf8'), sealedText, 'grounding.json is as it was sealed');
  };

  await t.test('no input file, and one that is not the declared shape', () => {
    refused(ground(where, 'ground-add'), 'reference-file-missing');
    refused(add(where, '{"slug": "billing"'), 'reference-file-malformed', /is not JSON/);
    refused(add(where, { slug: 'billing', title: 'Billing' }), 'reference-file-malformed', /sources is required and missing/);
    refused(add(where, { ...BILLING, kind: 'screen' }), 'reference-file-malformed', /not a key this file takes/);
    assert.equal(fs.existsSync(path.join(where.pack, '.reference.json')), true, 'the input is kept');
  });

  await t.test('a slug that is none or already recorded, a page that is not there, no source, a path outside the root', () => {
    refused(add(where, { ...BILLING, slug: 'Billing page' }, { page: null }), 'reference-file-malformed', /is not a slug/);
    refused(add(where, { ...BILLING, slug: 'new-outcome' }, { page: null }), 'reference-file-malformed', /the pack already records/);
    assert.equal(fs.readFileSync(path.join(where.pack, 'reference', 'new-outcome.html'), 'utf8'), '<form>new</form>\n');
    refused(add(where, { ...BILLING, slug: 'invoices' }, { page: null }), 'reference-file-malformed', /holds no reference\/invoices\.html/);
    refused(add(where, { ...BILLING, sources: [] }), 'reference-file-malformed', /names no source/);
    refused(add(where, { ...BILLING, sources: ['/etc/hosts'] }), 'reference-file-malformed', /not a path inside the project root/);
  });

  await t.test('a source that is not there, and one the pack records with other content', () => {
    refused(add(where, { ...BILLING, sources: ['src/nope.html'] }), 'source-missing');
    where.file('src/outcomes/field.html', '<input required>\n');
    refused(add(where, { ...BILLING, sources: ['src/billing.html', 'src/outcomes/field.html'] }), 'source-changed', /drawn without its reference this turn: run \/maister:mockup-studio --ground, which checks or redraws the pack/);
    where.file('src/outcomes/field.html', '<input>\n');
  });

  await t.test('a pack that was never sealed, and one with a build under way', () => {
    const bare = project(t);
    fs.writeFileSync(path.join(bare.root, 'src', 'billing.html'), '<section>billing</section>\n');
    const none = add(bare, BILLING);
    assert.equal(none.code, 1);
    assert.equal(none.json.code, 'pack-unsealed');
    assert.equal(fs.existsSync(path.join(bare.pack, 'grounding.json')), false);

    assert.equal(run(TURN, ['ground-clear', `--pack=${where.pack}`], undefined, {}, where.root).code, 0);
    refused(add(where, BILLING), 'pack-unsealed', /a build under way/);
  });
});
