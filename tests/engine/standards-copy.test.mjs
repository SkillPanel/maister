import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ROOT, run, scratchTree, snapshot, variantRoot } from '../helpers.mjs';

// The standards script's `copy` verb, run as a child process the way the
// docs-manager's first setup runs it: from a scratch project root, the JSON
// report and the exit code asserted. A shell copy keeps the source's modes, so
// a read-only plugin folder left read-only project files and the next write to
// them failed; the verb's copy is writable whatever the source is.

const DOCS_MANAGER = path.join(ROOT, 'plugins/maister/skills/docs-manager');
const SCRIPT = path.join(DOCS_MANAGER, 'scripts/standards.mjs');
const POSIX = process.platform !== 'win32';

/** Run `copy` with `args` from `root`; the report parsed when stdout holds one. */
function copy(root, args, script = SCRIPT) {
  const result = run(script, ['copy', ...args], undefined, {}, root);
  let report = null;
  try {
    report = JSON.parse(result.stdout);
  } catch {
    // no report: an internal failure, asserted by the test
  }
  return { ...result, report };
}

/** A call expected to succeed: exit 0, the report returned. */
function copied(root, args, script) {
  const result = copy(root, args, script);
  assert.equal(result.code, 0, `exit ${result.code}: ${result.stderr}`);
  assert.equal(result.report.ok, true);
  return result.report;
}

/** A call expected to be refused: exit 1, its errors' codes returned. */
function refused(root, args) {
  const result = copy(root, args);
  assert.equal(result.code, 1, `exit ${result.code}: ${result.stdout}`);
  assert.equal(result.report.ok, false);
  return result.report.errors.map(each => each.code);
}

/** Every folder and file under `dir`, itself included. */
function everything(dir) {
  const found = [dir];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) found.push(...everything(path.join(dir, entry.name)));
    else found.push(path.join(dir, entry.name));
  }
  return found;
}

/** Set every folder under `dir` to `folderMode` and every file to `fileMode`, the deepest first. */
function setModes(dir, folderMode, fileMode) {
  for (const each of everything(dir).reverse()) fs.chmodSync(each, fs.statSync(each).isDirectory() ? folderMode : fileMode);
}

/**
 * A scratch tree a test may make read-only. Hooks run in the order they were
 * registered, so the one that makes it writable again is registered before
 * the tree's own removal.
 */
function lockableTree(t, files) {
  let root = null;
  t.after(() => {
    if (root !== null) setModes(root, 0o755, 0o644);
  });
  root = scratchTree(t, files);
  return root;
}

/** A source standards folder made read-only, as a read-only plugin install holds it. */
function readOnlySource(t) {
  const source = lockableTree(t, {
    'global/conventions.md': '# Conventions\n\n### Names\n\nName things for what they hold.\n',
    'global/security.md': '# Security\n',
    'frontend/components.md': '# Components\n',
    'frontend/forms/validation.md': '# Validation\n',
  });
  setModes(source, 0o555, 0o444);
  return source;
}

const modeOf = file => fs.statSync(file).mode & 0o777;
const standardsOf = root => path.join(root, '.maister/docs/standards');

/** Every copied folder is 0755 and every file 0644, and each still takes a write. */
function assertWritable(dir) {
  for (const each of everything(dir)) {
    const folder = fs.statSync(each).isDirectory();
    if (POSIX) assert.equal(modeOf(each), folder ? 0o755 : 0o644, each);
    if (folder) {
      const probe = path.join(each, 'added-later.md');
      fs.writeFileSync(probe, '# Added later\n');
      fs.rmSync(probe);
    } else {
      fs.appendFileSync(each, '');
    }
  }
}

test('copy: a read-only source gives writable project files — 0644 files, 0755 folders — with every sub-folder', t => {
  const source = readOnlySource(t);
  const root = scratchTree(t);
  const report = copied(root, ['--chosen=global,frontend', `--from=${source}`]);

  assert.deepEqual(Object.keys(report), ['ok', 'from', 'to', 'copied', 'empty', 'warnings']);
  assert.equal(report.from, source);
  assert.equal(report.to, standardsOf(root));
  assert.deepEqual(report.copied, [{ folder: 'global', files: 2 }, { folder: 'frontend', files: 2 }]);
  assert.deepEqual(report.empty, []);
  assert.deepEqual(report.warnings, []);
  assert.deepEqual(snapshot(standardsOf(root)), snapshot(source), 'the copy holds the source\'s files, byte for byte');
  assertWritable(standardsOf(root));
  if (POSIX) assert.equal(modeOf(path.join(source, 'global/conventions.md')), 0o444, 'the source is left as it was');
});

test('copy: only the chosen folders are copied, and a name the source lacks is made empty', t => {
  const source = readOnlySource(t);
  const root = scratchTree(t);
  const report = copied(root, ['--chosen=global, payments ,global', `--from=${source}`]);

  assert.deepEqual(report.copied, [{ folder: 'global', files: 2 }], 'a name given twice is copied once');
  assert.deepEqual(report.empty, ['payments']);
  assert.deepEqual(fs.readdirSync(standardsOf(root)).sort(), ['global', 'payments']);
  assert.deepEqual(fs.readdirSync(path.join(standardsOf(root), 'payments')), []);
  assertWritable(standardsOf(root));

  // An empty selection copies nothing and still leaves the standards folder.
  const bare = scratchTree(t);
  const none = copied(bare, ['--chosen=', `--from=${source}`]);
  assert.deepEqual([none.copied, none.empty], [[], []]);
  assert.deepEqual(fs.readdirSync(standardsOf(bare)), []);
});

test('copy: a second run replaces an earlier read-only copy, keeps the project\'s other files, and --root names the project', t => {
  const source = readOnlySource(t);
  const root = lockableTree(t, {
    '.maister/docs/standards/global/conventions.md': '# Stale\n',
    '.maister/docs/standards/global/ours.md': '# Ours\n',
    '.maister/docs/standards/payments/refunds.md': '# Refunds\n',
  });
  // The earlier copy as a shell copy of a read-only source left it.
  setModes(standardsOf(root), 0o555, 0o444);

  // Run from another folder: --root names the project.
  const elsewhere = scratchTree(t);
  const report = copied(elsewhere, ['--chosen=global,payments', `--from=${source}`, `--root=${root}`]);
  assert.equal(report.to, standardsOf(root));
  assert.deepEqual(report.copied, [{ folder: 'global', files: 2 }]);
  assert.deepEqual(report.empty, ['payments'], 'the source holds no payments folder');
  assert.equal(fs.readFileSync(path.join(standardsOf(root), 'global/conventions.md'), 'utf8'), fs.readFileSync(path.join(source, 'global/conventions.md'), 'utf8'));
  assert.equal(fs.readFileSync(path.join(standardsOf(root), 'global/ours.md'), 'utf8'), '# Ours\n', 'a file the source lacks is kept');
  assert.equal(fs.readFileSync(path.join(standardsOf(root), 'payments/refunds.md'), 'utf8'), '# Refunds\n', 'a folder the source lacks is left as it is');
  assert.equal(fs.existsSync(path.join(elsewhere, '.maister')), false, 'nothing is written where the verb ran');
  for (const folder of ['', 'global', 'payments']) {
    const probe = path.join(standardsOf(root), folder, 'added-later.md');
    fs.writeFileSync(probe, '# Added later\n');
    fs.rmSync(probe);
  }
});

test('copy: with no --from the bundled standards are copied, by the source build and the Copilot build alike', t => {
  // Each build is held to its own bundled folder: a checkout may give the
  // source's Markdown other line endings than the build writes.
  for (const docsManager of [DOCS_MANAGER, path.join(variantRoot(), 'skills/docs-manager')]) {
    const script = path.join(docsManager, 'scripts/standards.mjs');
    const expected = snapshot(path.join(docsManager, 'docs/standards/global'));
    assert.ok(Object.keys(expected).length > 0, `${docsManager} bundles no global standards`);
    const root = scratchTree(t);
    const report = copied(root, ['--chosen=global,testing'], script);
    assert.deepEqual(report.copied.map(each => each.folder), ['global', 'testing']);
    assert.equal(report.copied[0].files, Object.keys(expected).length);
    assert.deepEqual(snapshot(path.join(standardsOf(root), 'global')), expected);
    assertWritable(standardsOf(root));
  }
});

test('copy: a link in the source is skipped with a warning', { skip: !POSIX }, t => {
  const source = scratchTree(t, { 'global/conventions.md': '# Conventions\n', 'outside.md': '# Outside\n' });
  fs.symlinkSync(path.join(source, 'outside.md'), path.join(source, 'global/linked.md'));
  const root = scratchTree(t);
  const report = copied(root, ['--chosen=global', `--from=${source}`]);
  assert.deepEqual(report.copied, [{ folder: 'global', files: 1 }]);
  assert.deepEqual(report.warnings, ['global/linked.md is neither a file nor a folder and was not copied']);
  assert.deepEqual(fs.readdirSync(path.join(standardsOf(root), 'global')), ['conventions.md']);
});

test('copy: a missing selection, a path for a name, a source that is no folder or the project\'s own, and a flag of another verb are refused, nothing written', t => {
  const source = readOnlySource(t);
  const root = scratchTree(t);
  assert.deepEqual(refused(root, [`--from=${source}`]), ['standards-flag-needs-value']);
  assert.deepEqual(refused(root, ['--chosen=global,../elsewhere,frontend/forms,..', `--from=${source}`]), ['standards-bad-value', 'standards-bad-value', 'standards-bad-value']);
  assert.deepEqual(refused(root, ['--chosen=global', `--from=${path.join(source, 'absent')}`]), ['standards-bad-root']);
  assert.deepEqual(refused(root, ['--chosen=global', '--signals=server', `--from=${source}`]), ['standards-unknown-flag']);
  assert.equal(fs.existsSync(path.join(root, '.maister')), false, 'a refusal writes nothing');

  const own = scratchTree(t, { '.maister/docs/standards/global/conventions.md': '# Conventions\n' });
  assert.deepEqual(refused(own, ['--chosen=global', `--from=${standardsOf(own)}`]), ['standards-bad-root']);
});
