import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { freeze, git, gitScratch, verb } from '../helpers.mjs';

// A verification cycle captures the working tree as a tree id by writing its
// objects into the repository. Where the object store refuses that write — a
// sandbox that keeps `.git` read-only — the snapshot is written once more into
// a folder of the run's own under `verification/`, with the repository's
// objects as its alternate. The folder lasts across cycles, since a cycle diffs
// against the one before, and every later read of a snapshot tree, the
// findings merge's included, goes through it.

/** `src/upload.mjs`, line n reading `line n`, with the lines in `edited` rewritten. */
function upload(edited = []) {
  return Array.from({ length: 80 }, (_, i) => (edited.includes(i + 1) ? `fixed ${i + 1}` : `line ${i + 1}`)).join('\n') + '\n';
}

/** Every directory and file under `dir` set to `dirMode` and `fileMode`. */
function chmodTree(dir, dirMode, fileMode) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) chmodTree(target, dirMode, fileMode);
    else fs.chmodSync(target, fileMode);
  }
  fs.chmodSync(dir, dirMode);
}

/** Make the object store read-only; false when this process can still write into it (root, or a host that ignores the mode). */
function lockObjects(objects) {
  chmodTree(objects, 0o555, 0o444);
  try {
    fs.writeFileSync(path.join(objects, 'probe'), '');
    fs.rmSync(path.join(objects, 'probe'));
    chmodTree(objects, 0o755, 0o444);
    return false;
  } catch {
    return true;
  }
}

const put = (run, name, value) => fs.writeFileSync(path.join(run.dir, 'verification', name), JSON.stringify(value, null, 2));
const at = (file, line) => ({ path: file, line });
const finding = (id, severity, location, title) => ({ id, severity, category: 'correctness', location, title, evidence: `${title} (evidence)`, fixable: true, risky: false, suggestion: `fix ${title}` });
const full = (reviewer, cycle, findings) => ({ reviewer, cycle, mode: 'full', findings });

function brief(run) {
  const result = verb(['review-brief', `--state=${run.state}`]);
  assert.equal(result.code, 0, result.stderr);
  return { stderr: result.stderr, json: JSON.parse(fs.readFileSync(result.stdout.trim(), 'utf8')) };
}

test('snapshot: with .git/objects read-only, two cycles diff through the run\'s object folder and the merge reads the fix\'s hunks', t => {
  const run = gitScratch(t, { 'src/upload.mjs': upload() });
  freeze(run);
  const objects = path.join(run.root, '.git/objects');
  if (!lockObjects(objects)) {
    t.skip('this process can write into a read-only directory, so the store cannot refuse the snapshot here');
    return;
  }
  try {
    fs.writeFileSync(path.join(run.root, 'src/upload.mjs'), upload([20]));
    const first = brief(run);
    const folder = path.join(run.dir, 'verification/snapshot-objects');
    assert.match(first.stderr, /^warning: review-brief-snapshot-objects: .*verification[\\/]snapshot-objects/m);
    assert.doesNotMatch(first.stderr, /^warning: review-brief-snapshot: /m, 'the snapshot was taken');
    assert.match(first.json.snapshot, /^[0-9a-f]{40,64}$/);
    assert.equal(first.json.snapshot_objects, folder, 'the brief names the folder beside the tree id');
    assert.equal(fs.readFileSync(path.join(folder, '.gitignore'), 'utf8'), '*\n');
    assert.deepEqual(first.json.changed, [{ path: 'src/upload.mjs', status: 'M', added: 1, removed: 1 }]);
    assert.equal(first.json.diffstat, '1 file changed, 1 insertion(+), 1 deletion(-)');
    const inside = path.relative(run.root, path.join(folder, 'info/alternates')).split(path.sep).join('/');
    assert.equal(git(run.root, ['check-ignore', inside]).trim(), inside, 'the folder is ignored by git');

    // Cycle 1: one finding the fix will touch (line 60), one it will not (line 30).
    put(run, 'code-risk-findings.json', full('code-risk', 1, [
      finding('cr-1', 'warning', at('src/upload.mjs', 60), 'No timeout on the request'),
      finding('cr-2', 'warning', at('src/upload.mjs', 30), 'No backoff on 503'),
    ]));
    assert.equal(verb(['findings-merge', `--state=${run.state}`]).code, 0);

    // Cycle 2: the fix rewrote line 60 only.
    fs.writeFileSync(path.join(run.root, 'src/upload.mjs'), upload([20, 60]));
    const second = brief(run);
    assert.doesNotMatch(second.stderr, /review-brief-fix-diff|review-brief-snapshot: /);
    assert.equal(second.json.snapshot_objects, folder);
    assert.deepEqual(second.json.fix, { from: first.json.snapshot, to: second.json.snapshot, files: ['src/upload.mjs'] }, 'the second cycle diffs against the first');
    put(run, 'code-risk-findings.json', full('code-risk', 2, []));
    const merged = verb(['findings-merge', `--state=${run.state}`]);
    assert.equal(merged.code, 0, merged.stderr);
    assert.doesNotMatch(merged.stderr, /findings-merge-fix-hunks/, 'the merge read the fix\'s patch through the folder');
    const byTitle = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(run.dir, 'verification/findings.json'), 'utf8')).findings.map(each => [each.title, each]));
    assert.equal(byTitle['No timeout on the request'].status, 'resolved', 'the fix\'s hunk covers line 60');
    assert.equal(byTitle['No backoff on 503'].status, 'open', 'line 30 lies outside every hunk, which only the patch tells');
  } finally {
    chmodTree(objects, 0o755, 0o444);
  }
});

test('snapshot: on a writable .git nothing changes — no folder, no key, no warning', t => {
  const run = gitScratch(t, { 'src/upload.mjs': upload() });
  freeze(run);
  fs.writeFileSync(path.join(run.root, 'src/upload.mjs'), upload([20]));
  const { stderr, json } = brief(run);
  assert.doesNotMatch(stderr, /review-brief-snapshot/);
  assert.equal(Object.hasOwn(json, 'snapshot_objects'), false);
  assert.equal(fs.existsSync(path.join(run.dir, 'verification/snapshot-objects')), false);
});

test('snapshot: an inherited GIT_OBJECT_DIRECTORY or GIT_ALTERNATE_OBJECT_DIRECTORIES is never read', t => {
  const run = gitScratch(t, { 'src/upload.mjs': upload() });
  freeze(run);
  fs.writeFileSync(path.join(run.root, 'src/upload.mjs'), upload([20]));
  const elsewhere = path.join(run.root, 'elsewhere-objects');
  const result = verb(['review-brief', `--state=${run.state}`], undefined, { GIT_OBJECT_DIRECTORY: elsewhere, GIT_ALTERNATE_OBJECT_DIRECTORIES: elsewhere });
  assert.equal(result.code, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /review-brief-(snapshot|changed|diffstat)/);
  const json = JSON.parse(fs.readFileSync(result.stdout.trim(), 'utf8'));
  assert.deepEqual(json.changed, [{ path: 'src/upload.mjs', status: 'M', added: 1, removed: 1 }]);
  assert.equal(fs.existsSync(elsewhere), false, 'nothing was written where the inherited variable pointed');
  assert.equal(git(run.root, ['cat-file', '-t', json.snapshot]), 'tree\n', 'the tree landed in the repository\'s own store');
});
