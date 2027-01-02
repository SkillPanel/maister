import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ENGINE_DIR, freeze, freezePatch, gitScratch, readState, scratch, verb } from '../helpers.mjs';

const { findRepo, startFailure } = await import(pathToFileURL(path.join(ENGINE_DIR, 'scripts/lib/git-tree.mjs')).href);

// A git the engine could not start says nothing about whether the project is
// a repository: a sandbox that refuses a child process answers EPERM, a git
// the system may not run EACCES, and a missing one ENOENT. Every verb that
// reads the repository answers with its own refusal naming the cause, never
// with "not a repository", and a freeze that could not start git says why it
// records no base.

const FILES = { 'src/app.mjs': 'export const a = 1;\n' };

/** A PATH that holds no git at all. */
function noGit(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-no-git-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A PATH whose only git is a file the system may not run. */
function unrunnableGit(t) {
  const dir = noGit(t);
  fs.writeFileSync(path.join(dir, 'git'), '#!/bin/sh\nexit 0\n', { mode: 0o644 });
  return dir;
}

const CASES = [
  ['ENOENT', noGit, /git could not be started: it is not installed or not on the PATH/],
  ['EACCES', unrunnableGit, /git could not be started: the system refused to run it/],
];

test('git-tree: a start failure names its cause, and only EPERM, EACCES and ENOENT are start failures', () => {
  assert.match(startFailure({ code: 'EPERM', message: 'spawnSync git EPERM' }),
    /^git could not be started: the system refused to run it, as a sandbox around the session may \(spawnSync git EPERM\)$/);
  assert.match(startFailure({ code: 'EACCES', message: 'spawnSync git EACCES' }), /the system refused to run it, .*EACCES/);
  assert.match(startFailure({ code: 'ENOENT', message: 'spawnSync git ENOENT' }), /^git could not be started: it is not installed or not on the PATH \(spawnSync git ENOENT\)$/);
  assert.match(startFailure({ code: 'EPERM' }), /\(EPERM\)$/, 'an error with no message still names its code');
  for (const code of ['ETIMEDOUT', 'ENOBUFS', undefined]) assert.equal(startFailure({ code, message: 'x' }), null, String(code));
  assert.equal(startFailure(undefined), null);
});

test('git-tree: findRepo tells a project outside git from a git that could not run', t => {
  const plain = scratch(t);
  assert.deepEqual(findRepo(plain.root), { ok: false, cause: 'not-a-repository' });
  const repo = gitScratch(t, FILES);
  const found = findRepo(repo.root);
  assert.equal(found.ok, true);
  assert.equal(found.repo.prefix, '');
});

for (const [code, pathOf, cause] of CASES) {
  if (code === 'EACCES' && process.platform === 'win32') continue;

  test(`git unavailable (${code}): the freeze records no base and says why, rather than taking the project for one outside git`, t => {
    const run = gitScratch(t, FILES);
    const result = verb(['write-state', `--state=${run.state}`], freezePatch().patch, { PATH: pathOf(t) });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stderr, /warning: base-commit-unrecorded: git could not be started/);
    assert.match(result.stderr, cause);
    assert.match(result.stderr, /so the run does not know yet which commit its changes start from\. The work can go on\./);
    assert.equal(readState(run).task.base_commit, undefined);
    assert.equal(readState(run).task.base_unread.why, 'not-started');
  });

  test(`git unavailable (${code}): review-brief refuses with review-brief-git-unavailable, naming the cause`, t => {
    const run = gitScratch(t, FILES);
    freeze(run);
    const result = verb(['review-brief', `--state=${run.state}`], undefined, { PATH: pathOf(t) });
    assert.equal(result.code, 1, result.stdout);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^review-brief-git-unavailable: git could not be started/);
    assert.match(result.stderr, cause);
    assert.match(result.stderr, /Nothing was written\. If the host can run a command outside its sandbox, run this same call once more there, asking for its permission as usual\. If that is refused or fails too, go on without a brief/);
    assert.doesNotMatch(result.stderr, /not inside a git repository/);
    assert.equal(fs.existsSync(path.join(run.dir, 'verification', 'review-brief-1.json')), false);
  });

  test(`git unavailable (${code}): move-base refuses with move-base-git-unavailable and leaves the state as it was`, t => {
    const run = gitScratch(t, FILES);
    freeze(run);
    const before = fs.readFileSync(run.state, 'utf8');
    const result = verb(['move-base', `--state=${run.state}`, '--reason=merged main'], undefined, { PATH: pathOf(t) });
    assert.equal(result.code, 1, result.stdout);
    assert.match(result.stderr, /^move-base-git-unavailable: git could not be started/);
    assert.match(result.stderr, cause);
    assert.match(result.stderr, /Nothing was written\. If the host can run a command outside its sandbox, run this same call once more there, asking for its permission as usual\. If that is refused or fails too, leave the run's start commit where it is, and say that its next review will count the merged-in work as the run's own/);
    assert.equal(fs.readFileSync(run.state, 'utf8'), before);
  });

  test(`git unavailable (${code}): update-branch-result refuses with update-branch-result-git-unavailable`, t => {
    const run = gitScratch(t, FILES);
    freeze(run);
    const result = verb(['update-branch-result', `--state=${run.state}`], {
      outcome: 'up-to-date', merged_ref: 'main', merged_tip: 'deadbeef', base_status: 'unchanged', checks_reason: 'no checks in this project',
    }, { PATH: pathOf(t) });
    assert.equal(result.code, 1, result.stdout);
    assert.match(result.stderr, /^update-branch-result-git-unavailable: git could not be started/);
    assert.match(result.stderr, cause);
    assert.match(result.stderr, /Nothing was written\. If the host can run a command outside its sandbox, run this same call once more there, asking for its permission as usual\. If that is refused or fails too, go on without the result file, and say in the report that none was written and why/);
    assert.equal(fs.existsSync(path.join(run.dir, 'update-branch.json')), false);
  });
}

test('git unavailable: a project outside git still answers not-a-repository, with no word about installing git', t => {
  const run = scratch(t);
  freeze(run);
  const brief = verb(['review-brief', `--state=${run.state}`]);
  assert.equal(brief.code, 1);
  assert.match(brief.stderr, /^review-brief-not-a-repository: .* is not inside a git repository, so there is no change to measure/);
  assert.doesNotMatch(brief.stderr, /not installed/);
  const moved = verb(['move-base', `--state=${run.state}`, '--reason=merged main']);
  assert.match(moved.stderr, /^move-base-no-repository: the project at .* is not inside a git repository\. Nothing was written\./);
});
