import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

import { ROOT, run, snapshot } from '../helpers.mjs';
import { SCRIPT_VERBS, VIEWER_DATA, departures } from '../../plugins/maister/skills/mockup-studio/scripts/lib/shapes.mjs';
import { writeMockupInput } from '../mockup-input.mjs';

// The shell's data file and the `shell` verb. Every publish writes
// `viewer-data.js` and then the shell, `index.html`, into the mockups folder's
// root, whatever the version's format; a preview writes neither; the `shell`
// verb writes the same two files for a folder whose versions were drawn before
// the shell existed, and nothing else. Every call runs the real script as a
// child process on a scratch project, the way the skill runs it.

const TURN = path.join(ROOT, 'plugins/maister/skills/mockup-studio/scripts/turn.mjs');
const SHELL_ASSET = path.join(ROOT, 'plugins/maister/skills/mockup-studio/assets/shell.html');

function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-viewer-data-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const task = path.join(root, '.maister', 'tasks', 'development', '2026-01-01-task');
  fs.mkdirSync(task, { recursive: true });
  const mockups = path.join(task, 'analysis', 'mockups');
  return { root, task, mockups, versions: path.join(mockups, 'versions') };
}

function turn(where, verbName, args = []) {
  const result = run(TURN, [verbName, `--task-path=${where.task}`, ...args], undefined, {}, where.root);
  let json = null;
  try {
    json = JSON.parse(result.stdout);
  } catch {
    // no JSON: asserted by the test
  }
  return { ...result, json };
}

/** Begin a version and write its input file (and the format's own file); returns the version id. */
function draft(where, body) {
  const started = turn(where, 'begin');
  assert.equal(started.code, 0, started.stdout + started.stderr);
  const dir = started.json.version_dir;
  if (body.format === 'ascii') {
    fs.writeFileSync(path.join(dir, 'ascii-mockups.md'), `# Mockups\n${(body.screens ?? []).map(each => `\n<a id="${each.slug}"></a>\n`).join('')}`);
  }
  if (body.format === 'scope') fs.writeFileSync(path.join(dir, 'scope.md'), '# Scope\n## In scope\n- The inbox\n');
  writeMockupInput(dir, body);
  return started.json.version;
}

function publish(where, body) {
  const version = draft(where, body);
  const finished = turn(where, 'finish', [`--version=${version}`]);
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  return version;
}

const screen = (slug, more = {}) => ({ slug, title: slug, html: `<main>${slug}</main>`, ...more });

/** The data file's text, checked to be one statement, and the value it assigns. */
function readData(where) {
  const text = fs.readFileSync(path.join(where.mockups, 'viewer-data.js'), 'utf8');
  assert.match(text, /^window\.MAISTER_MOCKUPS = \{.*\};\n$/s, 'one statement assigning one JSON value');
  assert.equal(text.trimEnd().split('\n').length, 1, 'written without indentation, on one line');
  const sandbox = { window: {} };
  vm.runInNewContext(text, sandbox);
  const data = JSON.parse(JSON.stringify(sandbox.window.MAISTER_MOCKUPS));
  assert.deepEqual(departures(data, { type: 'object', keys: VIEWER_DATA }, 'data'), [], 'the declared shape');
  assert.equal(data.ground_command, '/maister:mockup-studio --ground', 'how a person types --ground on this host');
  return data;
}

const rootFiles = where => (fs.existsSync(where.mockups) ? fs.readdirSync(where.mockups).filter(name => name !== 'versions').sort() : []);

test('the shell verb refuses a folder no turn has published into, in the declared words, and writes nothing', t => {
  const where = project(t);
  const refused = turn(where, 'shell');
  assert.equal(refused.code, 1, refused.stdout + refused.stderr);
  assert.deepEqual(refused.json, {
    ok: false,
    code: 'shell-folder-unknown',
    message: SCRIPT_VERBS.shell.refusals['shell-folder-unknown'].replace('<folder>', where.mockups),
  });
  assert.equal(fs.existsSync(where.mockups), false, 'not even the folder is made');

  // A version begun and never published leaves no index either.
  draft(where, { screens: [screen('home')] });
  assert.equal(turn(where, 'shell').json.code, 'shell-folder-unknown');
  assert.deepEqual(rootFiles(where), []);
});

test('a publish of an html version writes the data and the shell; the data lists each version with its manifest and its exceptions', t => {
  const where = project(t);
  publish(where, { screens: [screen('inbox', { phone: 'inbox-phone' }), screen('inbox-phone'), screen('settings')] });
  assert.deepEqual(rootFiles(where), ['.mockups.json', 'inbox-phone.html', 'inbox.html', 'index.html', 'settings.html', 'viewer-data.js']);
  assert.equal(fs.readFileSync(path.join(where.mockups, 'index.html'), 'utf8'), fs.readFileSync(SHELL_ASSET, 'utf8'), 'the shell is the asset as it is');

  publish(where, { screens: [screen('settings', { html: '<main>settings, redrawn</main>' }), screen('billing')] });
  const data = readData(where);
  assert.match(data.written, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  assert.equal(data.latest, 'v002');
  const index = JSON.parse(fs.readFileSync(path.join(where.versions, 'index.json'), 'utf8'));
  assert.deepEqual(data.versions.map(entry => entry.version), ['v001', 'v002'], 'the index\'s order, oldest first');
  const [first, second] = data.versions;
  assert.deepEqual(first, {
    version: 'v001', created: index.versions[0].created, note: 'a note', parent: null, format: 'html', readable: true,
    manifest: JSON.parse(fs.readFileSync(path.join(where.versions, 'v001', 'manifest.json'), 'utf8')),
    missing_pages: [], prototype_missing: false, kept_bases: [], new_screens: ['inbox', 'inbox-phone', 'settings'],
  });
  assert.equal(second.parent, 'v001');
  assert.equal(Object.hasOwn(second, 'changed'), false, 'the data carries no count of its own: the shell counts its list');
  assert.deepEqual(second.new_screens, ['billing'], 'a changed screen the version built on lists is changed, not new');
  for (const entry of data.versions) assert.equal(Object.hasOwn(entry, 'document'), false, 'an html version has no document of its own');
});

test('the data says what was missing when it was written: a page, the working prototype, and the copies kept under base', t => {
  const where = project(t);
  publish(where, { screens: [screen('inbox'), screen('settings')] });
  const dir = path.join(where.versions, 'v001');
  fs.unlinkSync(path.join(dir, 'settings.html'));
  const manifestFile = path.join(dir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  manifest.screens[0].live = 'prototype.html#inbox';
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  fs.mkdirSync(path.join(dir, 'base'));
  fs.writeFileSync(path.join(dir, 'base', 'new-outcome.html'), '<main>as it is</main>');

  const shell = turn(where, 'shell');
  assert.equal(shell.code, 0, shell.stdout + shell.stderr);
  let [entry] = readData(where).versions;
  assert.deepEqual([entry.missing_pages, entry.prototype_missing, entry.kept_bases], [['settings'], true, ['new-outcome']]);

  fs.writeFileSync(path.join(dir, 'prototype.html'), '<main>prototype</main>');
  assert.equal(turn(where, 'shell').code, 0);
  [entry] = readData(where).versions;
  assert.equal(entry.prototype_missing, false, 'the prototype is there now');
});

test('every format is listed: an ascii version and a written scope by their document, an unreadable html version as unreadable', t => {
  const where = project(t);
  publish(where, { screens: [screen('inbox')] });
  publish(where, { format: 'ascii', screens: [{ slug: 'inbox', title: 'Inbox' }] });
  assert.ok(fs.existsSync(path.join(where.mockups, 'viewer-data.js')), 'an ascii publish writes the data');
  publish(where, { format: 'scope' });
  assert.ok(fs.existsSync(path.join(where.mockups, 'index.html')), 'a written publish writes the shell');
  publish(where, { format: 'scope' });
  fs.unlinkSync(path.join(where.versions, 'v004', 'index.html'));
  fs.writeFileSync(path.join(where.versions, 'v001', 'manifest.json'), '{not json');

  const shell = turn(where, 'shell');
  assert.equal(shell.code, 0, shell.stdout + shell.stderr);
  const data = readData(where);
  assert.deepEqual(data.versions.map(({ version, format, readable, document }) => ({ version, format, readable, document })), [
    { version: 'v001', format: 'html', readable: false, document: undefined },
    { version: 'v002', format: 'ascii', readable: true, document: 'versions/v002/ascii-mockups.md' },
    { version: 'v003', format: 'scope', readable: true, document: 'versions/v003/index.html' },
    { version: 'v004', format: 'scope', readable: true, document: 'versions/v004/scope.md' },
  ]);
  for (const entry of data.versions) {
    for (const key of ['manifest', 'missing_pages', 'prototype_missing', 'kept_bases', 'new_screens']) {
      assert.equal(Object.hasOwn(entry, key), false, `${entry.version} carries no ${key}`);
    }
  }
});

test('a preview writes neither file, and no byte of an older version changes by a publish or by the verb', t => {
  const where = project(t);
  const first = draft(where, { screens: [screen('inbox')] });
  assert.equal(turn(where, 'finish', [`--version=${first}`, '--preview']).code, 0);
  assert.deepEqual(rootFiles(where), [], 'a first preview writes no shell and no data');
  assert.equal(turn(where, 'finish', [`--version=${first}`]).code, 0);

  const older = snapshot(path.join(where.versions, 'v001'));
  const shellBefore = fs.readFileSync(path.join(where.mockups, 'viewer-data.js'), 'utf8');
  const second = draft(where, { screens: [screen('inbox', { html: '<main>inbox, redrawn</main>' })] });
  assert.equal(turn(where, 'finish', [`--version=${second}`, '--preview']).code, 0);
  assert.equal(fs.readFileSync(path.join(where.mockups, 'viewer-data.js'), 'utf8'), shellBefore, 'a later preview leaves the data as it was');

  assert.equal(turn(where, 'finish', [`--version=${second}`]).code, 0);
  assert.deepEqual(snapshot(path.join(where.versions, 'v001')), older, 'the publish left v001 as it was');
  assert.equal(readData(where).latest, 'v002');

  const both = snapshot(where.versions);
  const shell = turn(where, 'shell');
  assert.equal(shell.code, 0, shell.stdout + shell.stderr);
  assert.deepEqual(snapshot(where.versions), both, 'the verb changes no file of any version');
});

test('the shell verb prints where it wrote, takes the folder\'s lock and refuses while another holds it', t => {
  const where = project(t);
  publish(where, { screens: [screen('inbox')] });
  publish(where, { format: 'ascii', screens: [{ slug: 'inbox', title: 'Inbox' }] });
  fs.rmSync(path.join(where.mockups, 'index.html'));
  fs.rmSync(path.join(where.mockups, 'viewer-data.js'));

  const shell = turn(where, 'shell');
  assert.equal(shell.code, 0, shell.stdout + shell.stderr);
  assert.deepEqual(shell.json, {
    ok: true,
    root: where.mockups,
    shell: path.join(where.mockups, 'index.html'),
    data: path.join(where.mockups, 'viewer-data.js'),
    latest: 'v002',
    versions: 2,
  });
  assert.deepEqual(departures(shell.json, { type: 'object', keys: SCRIPT_VERBS.shell.result }), []);
  assert.equal(fs.existsSync(path.join(where.versions, '.lock')), false, 'the lock is released');

  fs.rmSync(path.join(where.mockups, 'viewer-data.js'));
  fs.writeFileSync(path.join(where.versions, '.lock'), '');
  const locked = turn(where, 'shell');
  assert.equal(locked.code, 1, locked.stdout + locked.stderr);
  assert.equal(locked.json.code, 'index-locked');
  assert.match(locked.json.message, /Nothing was written/);
  assert.equal(fs.existsSync(path.join(where.mockups, 'viewer-data.js')), false, 'nothing is written while the lock is held');
  assert.ok(SCRIPT_VERBS.shell.other_refusals.includes('index-locked'));
});

test('the data survives text that would end a script or a line, and the shell reads the global and the file the data file is written under', t => {
  const where = project(t);
  const awkward = 'Close </script> and "quote" and a back\\slash';
  publish(where, { note: awkward, screens: [screen('inbox', { title: awkward, notes: awkward })] });
  const data = readData(where);
  assert.equal(data.versions[0].note, awkward);
  assert.equal(data.versions[0].manifest.screens[0].title, awkward);
  assert.equal(data.versions[0].manifest.screens[0].notes, awkward);

  const shellPage = fs.readFileSync(SHELL_ASSET, 'utf8');
  assert.match(shellPage, /<script src="viewer-data\.js"><\/script>/, 'the shell loads the data file by the name the verb writes');
  assert.match(shellPage, /window\.MAISTER_MOCKUPS\b/, 'the shell reads the global the data file assigns');
});

test('the data of a folder in a run carries `run` in the declared shape, beside the versions', t => {
  const where = project(t);
  fs.writeFileSync(path.join(where.task, 'orchestrator-state.yml'), 'task:\n  title: Inbox rework\norchestrator:\n  task_path: x\nworkflow:\n  name: development\n');
  publish(where, { screens: [screen('inbox')] });
  const data = readData(where);
  assert.equal(data.run.title, 'Inbox rework');
  assert.ok(Array.isArray(data.versions) && data.versions.length === 1, 'the versions are listed as before');
});

test('a clickable version is listed with its link, and the data\'s latest stays the version it links to', t => {
  const where = project(t);
  publish(where, {
    areas: [{ id: 'direction', title: 'Direction', options: [{ id: 'calm', title: 'Calm', screens: ['calm-inbox'] }, { id: 'bold', title: 'Bold', screens: ['bold-inbox'] }] }],
    screens: [screen('calm-inbox'), screen('bold-inbox')],
  });
  const started = turn(where, 'begin');
  const dir = started.json.version_dir;
  fs.copyFileSync(path.join(ROOT, 'tests/fixtures/mockup-studio/prototype.html'), path.join(dir, 'prototype.html'));
  assert.equal(run(path.join(ROOT, 'plugins/maister/skills/mockup-studio/scripts/frames.mjs'), ['export', `--version-dir=${dir}`]).code, 0);
  writeMockupInput(dir, { fidelity: 'prototype', against: 'v001', clickable: 'direction/bold' });
  const finished = turn(where, 'finish', [`--version=${started.json.version}`]);
  assert.equal(finished.code, 0, finished.stdout + finished.stderr);
  const data = readData(where);
  assert.equal(data.latest, 'v001');
  assert.deepEqual(data.versions.map(entry => [entry.version, entry.clickable ?? null]),
    [['v001', null], ['v002', { version: 'v001', area: 'direction', option: 'bold' }]]);
});
