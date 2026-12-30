import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { plainReason } from '../../plugins/maister/skills/workflow-engine/scripts/lib/review-brief.mjs';
import { ENGINE, delegating, freeze, git, gitScratch, readState, run as runScript, verb, write as writeState } from '../helpers.mjs';

// The freeze records the commit a run starts from, and `review-brief` measures
// one verification cycle from it, once: changed files through a temporary
// index that never touches the user's own, marked untracked, generated or
// data; the run's documents by path; the plan, the test result and, on a
// re-check, the fix's snapshots and files. No patch file, no parsed spec ids
// and no matched standards: the reviewers' prompts carry those judgements.

const FILES = {
  'src/app.mjs': 'export const a = 1;\nexport const b = 2;\n',
  'src/gone.mjs': 'export const gone = true;\n',
  'README.md': '# App\n',
};

/** A git project with a frozen run; `before` runs between the first commit and the freeze. */
function frozen(t, before = () => {}) {
  const run = gitScratch(t, FILES);
  before(run);
  freeze(run);
  return run;
}

function brief(run, flags = [], env = {}) {
  const result = verb(['review-brief', `--state=${run.state}`, ...flags], undefined, env);
  const file = result.stdout.trim();
  const json = result.code === 0 ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  return { ...result, file, json };
}

function merge(run) {
  const result = verb(['findings-merge', `--state=${run.state}`]);
  return { ...result, report: result.code === 0 ? JSON.parse(result.stdout) : null };
}

function write(run, file, text) {
  fs.mkdirSync(path.dirname(path.join(run.root, file)), { recursive: true });
  fs.writeFileSync(path.join(run.root, file), text);
}

function verification(run, name, value) {
  fs.mkdirSync(path.join(run.dir, 'verification'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, 'verification', name), typeof value === 'string' ? value : JSON.stringify(value, null, 2));
}

/** The build's full suite, recorded as its runner is sent and passed on the files as they stand; the check may leave its own out. */
function suitePassed(run) {
  writeState(run, { nodes: { analysis: { status: 'completed' }, approval: { status: 'completed' }, implementation: { status: 'running' } } });
  const sent = verb(['in-flight', `--state=${run.state}`, '--node=implementation', '--runner=implementation', '--record=suite:implementation/test-suite-results.md']);
  assert.equal(sent.code, 0, sent.stderr);
  fs.writeFileSync(path.join(run.dir, 'implementation', 'test-suite-results.md'), '# Test suite\n\n12 passed\n');
  writeState(run, delegating({ orchestrator: { options: { skip_test_suite: true } } }));
  return JSON.parse(sent.stdout).agents.suite;
}

test('review-brief: a modified, an added, an untracked and a deleted file, measured without touching the user\'s index', t => {
  const run = frozen(t, project => write(project, 'README.md', '# App\n\nedited before the run\n'));
  write(run, 'src/app.mjs', 'export const a = 1;\nexport const b = 3;\nexport const c = 4;\n');
  write(run, 'src/staged.mjs', 'export const staged = 1;\n');
  git(run.root, ['add', 'src/staged.mjs']);
  write(run, 'src/untracked.mjs', 'export const loose = 1;\nexport const more = 2;\n');
  fs.rmSync(path.join(run.root, 'src/gone.mjs'));
  const index = fs.readFileSync(path.join(run.root, '.git/index'));
  const head = git(run.root, ['rev-parse', 'HEAD']);

  const { code, stderr, json, file } = brief(run);
  assert.equal(code, 0, stderr);
  assert.equal(file, path.join(run.dir, 'verification', 'review-brief-1.json'));
  assert.equal(json.cycle, 1);
  assert.equal(json.mode, 'full');
  assert.match(json.snapshot, /^[0-9a-f]{40,64}$/);
  assert.deepEqual(json.changed, [
    { path: 'README.md', status: 'M', added: 2, removed: 0, dirty_at_freeze: true },
    { path: 'src/app.mjs', status: 'M', added: 2, removed: 1 },
    { path: 'src/gone.mjs', status: 'D', added: 0, removed: 1 },
    { path: 'src/staged.mjs', status: 'A', added: 1, removed: 0 },
    { path: 'src/untracked.mjs', status: 'A', added: 2, removed: 0, untracked: true },
  ]);
  assert.equal(json.diffstat, '5 files changed, 7 insertions(+), 2 deletions(-)');
  assert.deepEqual(json.excluded, ['.maister/**']);
  assert.ok(!json.changed.some(entry => entry.path.startsWith('.maister/')), 'the run directory is never part of the change');
  for (const gone of ['diff_path', 'spec', 'standards']) assert.ok(!Object.hasOwn(json, gone), `the brief carries no ${gone}`);
  assert.ok(!fs.readdirSync(path.join(run.dir, 'verification')).some(name => name.endsWith('.patch')), 'no patch file is written');
  assert.match(json.contract, /implementation-verifier[\\/]references[\\/]review-findings\.md$/);
  assert.ok(fs.existsSync(json.contract), 'the contract the brief names ships with the plugin');

  assert.deepEqual(fs.readFileSync(path.join(run.root, '.git/index')), index, 'the user\'s index is byte for byte as it was');
  assert.equal(git(run.root, ['rev-parse', 'HEAD']), head);
  assert.equal(git(run.root, ['stash', 'list']), '');
  assert.match(git(run.root, ['status', '--porcelain']), /^\?\? src\/untracked\.mjs$/m, 'an untracked file stays untracked');
});

test('review-brief: a re-check carries the fix diff since the previous cycle and the issues with their reviewers', t => {
  const run = frozen(t);
  write(run, 'src/app.mjs', 'export const a = 1;\nexport const b = 3;\n');
  write(run, 'src/other.mjs', 'export const other = 1;\n');
  assert.equal(brief(run).code, 0);
  verification(run, 'code-review-findings.json', {
    reviewer: 'code-review', cycle: 1, mode: 'full',
    findings: [{ id: 'cr-1', severity: 'warning', category: 'correctness', location: { path: 'src/app.mjs', line: 2 }, title: 'b is off by one', evidence: 'app.mjs:2', fixable: true, risky: false }],
  });
  assert.equal(merge(run).code, 0);

  write(run, 'src/app.mjs', 'export const a = 1;\nexport const b = 2;\n');
  const { code, stderr, json } = brief(run, ['--recheck=reviews', '--fixed-issues=1']);
  assert.equal(code, 0, stderr);
  assert.equal(json.cycle, 2);
  assert.equal(json.mode, 'recheck');
  assert.equal(json.fix.from, json.previous_snapshot);
  assert.deepEqual(json.fix, { from: json.previous_snapshot, to: json.snapshot, files: ['src/app.mjs'] }, 'the fix names its snapshots and only what changed since cycle 1; the merge works out the hunks');
  assert.match(git(run.root, ['diff', json.fix.from, json.fix.to, '--', 'src/app.mjs']), /-export const b = 3;\n\+export const b = 2;/, 'a reviewer diffs the fix\'s files between its two snapshots');
  assert.deepEqual(json.recheck, {
    kind: 'reviews',
    issues: [{ id: 1, severity: 'warning', title: 'b is off by one', location: { path: 'src/app.mjs', line: 2 }, sources: ['code-review'] }],
    by_reviewer: { 'code-review': [1] },
  });
  assert.ok(json.changed.some(entry => entry.path === 'src/other.mjs'), 'the whole change is still listed beside the fix');
});

test('review-brief: a project whose .gitignore excludes .maister/ gets the same changed files, diffstat and fix', t => {
  const run = gitScratch(t, { ...FILES, '.gitignore': '.maister/\n' });
  freeze(run);
  write(run, 'src/app.mjs', 'export const a = 1;\nexport const b = 3;\n');
  write(run, 'src/untracked.mjs', 'export const loose = 1;\n');
  fs.rmSync(path.join(run.root, 'src/gone.mjs'));

  const first = brief(run);
  assert.equal(first.code, 0, first.stderr);
  assert.doesNotMatch(first.stderr, /review-brief-snapshot/, 'the snapshot is taken with the run directory ignored');
  assert.match(first.json.snapshot, /^[0-9a-f]{40,64}$/);
  assert.deepEqual(first.json.changed, [
    { path: 'src/app.mjs', status: 'M', added: 1, removed: 1 },
    { path: 'src/gone.mjs', status: 'D', added: 0, removed: 1 },
    { path: 'src/untracked.mjs', status: 'A', added: 1, removed: 0, untracked: true },
  ]);
  assert.equal(first.json.diffstat, '3 files changed, 2 insertions(+), 2 deletions(-)');
  verification(run, 'code-review-findings.json', { reviewer: 'code-review', cycle: 1, mode: 'full', findings: [] });
  assert.equal(merge(run).code, 0);

  write(run, 'src/app.mjs', 'export const a = 1;\nexport const b = 2;\n');
  const second = brief(run);
  assert.equal(second.code, 0, second.stderr);
  assert.deepEqual(second.json.fix, { from: first.json.snapshot, to: second.json.snapshot, files: ['src/app.mjs'] });
});

test('review-brief: a cycle never merged is built again under its number; a merged one moves to the next', t => {
  const run = frozen(t);
  assert.equal(brief(run).json.cycle, 1);
  assert.equal(brief(run).json.cycle, 1, 'a restarted cycle keeps its number');
  assert.equal(merge(run).code, 0);
  assert.equal(brief(run).json.cycle, 2);
  assert.equal(brief(run, ['--cycle=7']).json.cycle, 7);
});

test('review-brief: a run with no base refuses without --base and measures from it with one', t => {
  const run = frozen(t);
  const text = fs.readFileSync(run.state, 'utf8');
  fs.writeFileSync(run.state, text.replace(/^ {2}base_commit: .*\n/m, ''));
  assert.equal(readState(run).task.base_commit, undefined);

  const refused = brief(run);
  assert.equal(refused.code, 1);
  assert.equal(refused.stdout, '');
  assert.match(refused.stderr, /^review-brief-no-base: .*--base=/);
  assert.ok(!fs.existsSync(path.join(run.dir, 'verification', 'review-brief-1.json')), 'nothing was written');

  write(run, 'src/app.mjs', 'export const a = 9;\nexport const b = 2;\n');
  const based = brief(run, ['--base=HEAD']);
  assert.equal(based.code, 0, based.stderr);
  assert.deepEqual(based.json.changed.map(entry => entry.path), ['src/app.mjs']);

  const bad = brief(run, ['--base=no-such-ref']);
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /^review-brief-bad-base: /);
});

test('review-brief: standalone, a task directory and a base; --task-path without --base is a usage error', t => {
  const run = gitScratch(t, FILES);
  write(run, 'src/app.mjs', 'changed\n');
  const usage = verb(['review-brief', `--task-path=${run.dir}`]);
  assert.equal(usage.code, 2);
  assert.match(usage.stderr, /--base/);
  const result = verb(['review-brief', `--task-path=${run.dir}`, '--base=HEAD']);
  assert.equal(result.code, 0, result.stderr);
  const json = JSON.parse(fs.readFileSync(result.stdout.trim(), 'utf8'));
  assert.deepEqual(json.changed.map(entry => entry.path), ['src/app.mjs']);
  assert.equal(json.tests.status, 'pending');
});

test('review-brief: a standalone brief has no run, so a missing plan is not warned', t => {
  const run = gitScratch(t, FILES);
  write(run, 'src/app.mjs', 'changed\n');
  // As /maister:update-branch builds it: a scratch-dir directory under the
  // project's .maister/scratch/, outside .maister/tasks/, so no run.
  const made = runScript(ENGINE, ['scratch-dir', '--for=update-branch'], undefined, {}, run.root);
  assert.equal(made.code, 0, made.stderr);
  const scratch = made.stdout.trim();
  const result = runScript(ENGINE, ['review-brief', `--task-path=${scratch}`, '--base=HEAD'], undefined, {}, run.root);
  assert.equal(result.code, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /review-brief-plan/);
  assert.doesNotMatch(result.stderr, /not in the run/);
  const json = JSON.parse(fs.readFileSync(result.stdout.trim(), 'utf8'));
  assert.equal(json.plan, null);
});

test('review-brief: the run\'s documents by path, the plan\'s groups, and the test result on --refresh', t => {
  const run = frozen(t);
  write(run, '.maister/docs/INDEX.md', '# Documentation Index\n\n### Coding Style (`standards/global/coding-style.md`)\n');
  fs.mkdirSync(path.join(run.dir, 'implementation'), { recursive: true });
  fs.mkdirSync(path.join(run.dir, 'analysis'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, 'implementation', 'spec.md'), '# Specification: Sample\n\n- **R1** Upload a file\n');
  fs.writeFileSync(path.join(run.dir, 'implementation', 'implementation-plan.md'), [
    '# Plan', '', '### Task Group 1: Upload', '- [x] 1.0 Group', '- [x] 1.1 Step', '',
    '### Task Group 2: Retry', '- [x] 2.0 Group', '- [ ] 2.1 Step', '',
  ].join('\n'));
  fs.writeFileSync(path.join(run.dir, 'implementation', 'work-log.md'), '# Work Log\n');
  fs.writeFileSync(path.join(run.dir, 'analysis', 'clarifications.md'), '# Clarifications\n');
  write(run, 'src/billing/invoice.mjs', 'export {};\n');

  const built = brief(run);
  assert.equal(built.code, 0, built.stderr);
  assert.doesNotMatch(built.stderr, /warning:/);
  assert.deepEqual(built.json.documents, {
    spec: 'implementation/spec.md',
    plan: 'implementation/implementation-plan.md',
    work_log: 'implementation/work-log.md',
    clarifications: 'analysis/clarifications.md',
    state: 'orchestrator-state.yml',
  }, 'only the documents the run holds, by path, and the state that records its decisions');
  assert.deepEqual(built.json.plan, { path: 'implementation/implementation-plan.md', groups: 2, done: 1 });
  assert.ok(!Object.hasOwn(built.json, 'standards'), 'standards are named by the reviewers\' prompts, never matched here');
  assert.equal(built.json.tests.status, 'pending');

  const missing = brief(run, ['--refresh']);
  assert.equal(missing.code, 0);
  assert.match(missing.stderr, /^warning: review-brief-tests: /m);

  verification(run, 'test-suite-findings.json', {
    reviewer: 'test-suite', cycle: 1, mode: 'full', findings: [],
    tests: { status: 'passed', passed: 12, failed: 0, errors: 0, skipped: 1, command: 'npm test' },
  });
  const snapshotBefore = built.json.snapshot;
  write(run, 'src/after-tests.mjs', 'export {};\n');
  const refreshed = brief(run, ['--refresh']);
  assert.equal(refreshed.code, 0, refreshed.stderr);
  assert.equal(refreshed.json.cycle, 1);
  assert.deepEqual(refreshed.json.tests, {
    status: 'passed', passed: 12, failed: 0, errors: 0, skipped: 1, command: 'npm test',
    results: 'verification/test-suite-results.md', findings: 'verification/test-suite-findings.json',
  });
  assert.equal(refreshed.json.snapshot, snapshotBefore, '--refresh keeps the cycle\'s snapshot');
  assert.ok(!refreshed.json.changed.some(entry => entry.path === 'src/after-tests.mjs'));
  assert.equal(refreshed.json.checks, null, 'no checks written for the cycle is null, never an empty pass');
});

test('review-brief: the project\'s other checks travel beside the test result, the suite skipped or not', t => {
  const run = frozen(t);
  const built = brief(run);
  assert.equal(built.code, 0, built.stderr);
  assert.equal(built.json.checks, null);

  verification(run, 'test-suite-findings.json', {
    reviewer: 'test-suite', cycle: 1, mode: 'full', findings: [],
    tests: { status: 'passed', passed: 3, failed: 0, errors: 0, skipped: 0, command: 'npm test' },
    checks: [
      { name: 'lint', command: 'npm run lint', status: 'failed' },
      { name: 'format', command: 'npm run format:check', status: 'passed' },
      { name: 'typecheck', status: 'passed' },
      { name: '', command: 'x', status: 'passed' },
      { name: 'build', command: 'npm run build', status: 'flaky' },
    ],
  });
  const refreshed = brief(run, ['--refresh']);
  assert.equal(refreshed.code, 0, refreshed.stderr);
  assert.deepEqual(refreshed.json.checks, [
    { name: 'lint', command: 'npm run lint', status: 'failed' },
    { name: 'format', command: 'npm run format:check', status: 'passed' },
    { name: 'typecheck', command: null, status: 'passed' },
  ], 'each check by name and status; an entry with no name or an unknown status is left out');
});

test('review-brief: a failure the base has too keeps its mark, on a check and in the test result', t => {
  const run = frozen(t);
  assert.equal(brief(run).code, 0);
  verification(run, 'test-suite-findings.json', {
    reviewer: 'test-suite', cycle: 1, mode: 'full', findings: [],
    tests: { status: 'passed_with_issues', passed: 9, failed: 2, errors: 0, skipped: 0, command: 'npm test', failed_on_base: 1 },
    checks: [
      { name: 'typecheck', command: 'npm run typecheck', status: 'failed', fails_on_base: true },
      { name: 'lint', command: 'npm run lint', status: 'failed', fails_on_base: false },
      { name: 'format', command: 'npm run format:check', status: 'failed', fails_on_base: 'same' },
      { name: 'build', command: 'npm run build', status: 'passed', fails_on_base: true },
    ],
  });
  const refreshed = brief(run, ['--refresh']);
  assert.equal(refreshed.code, 0, refreshed.stderr);
  assert.equal(refreshed.json.tests.failed_on_base, 1);
  assert.deepEqual(refreshed.json.checks, [
    { name: 'typecheck', command: 'npm run typecheck', status: 'failed', fails_on_base: true },
    { name: 'lint', command: 'npm run lint', status: 'failed', fails_on_base: false },
    { name: 'format', command: 'npm run format:check', status: 'failed' },
    { name: 'build', command: 'npm run build', status: 'passed' },
  ], 'the mark is kept only as a boolean, and only on a failed check');

  verification(run, 'test-suite-findings.json', {
    reviewer: 'test-suite', cycle: 1, mode: 'full', findings: [],
    tests: { status: 'failed', passed: 9, failed: 2, errors: 0, skipped: 0, command: 'npm test', failed_on_base: -1 },
  });
  const unknown = brief(run, ['--refresh']);
  assert.equal(Object.hasOwn(unknown.json.tests, 'failed_on_base'), false, 'a count that is not a whole number is left out: nobody established it');
});

test('review-brief: lock files, linguist-generated paths and minified output are generated; fixtures, data files and large bulk files are data', t => {
  const run = frozen(t);
  const lines = count => Array.from({ length: count }, (_, i) => `line ${i}`).join('\n') + '\n';
  write(run, '.gitattributes', 'src/schema.gen.ts linguist-generated\n');
  write(run, 'package-lock.json', '{}\n');
  write(run, 'src/schema.gen.ts', 'export {};\n');
  write(run, 'dist/app.min.js', 'x\n');
  write(run, 'tests/fixtures/recorded.mjs', 'export {};\n');
  write(run, 'gates/results.csv', 'a,b\n');
  write(run, 'gates/huge.json', lines(6000));
  write(run, 'config/small.json', '{}\n');
  write(run, 'src/huge.ts', lines(6000));

  const { code, stderr, json } = brief(run);
  assert.equal(code, 0, stderr);
  const marks = Object.fromEntries(json.changed.map(entry => [entry.path, [entry.generated ? 'generated' : null, entry.data ? 'data' : null].filter(Boolean).join()]));
  assert.deepEqual(marks, {
    '.gitattributes': '',
    'config/small.json': '',
    'dist/app.min.js': 'generated',
    'gates/huge.json': 'data',
    'gates/results.csv': 'data',
    'package-lock.json': 'generated',
    'src/huge.ts': '',
    'src/schema.gen.ts': 'generated',
    'tests/fixtures/recorded.mjs': 'data',
  });
  assert.equal(json.changed.find(entry => entry.path === 'src/huge.ts').added, 6000, 'a 6000-line source file is past the line threshold, and still never marked data');
});

test('review-brief: a part it cannot fill is one warning line, exit 0', t => {
  const run = frozen(t);
  const { code, stderr, json } = brief(run);
  assert.equal(code, 0);
  assert.match(stderr, /^warning: review-brief-plan: /m);
  assert.equal(json.plan, null);
  assert.deepEqual(json.documents, { state: 'orchestrator-state.yml' }, 'a document the run lacks is left out, never a warning');
});

test('review-brief: a snapshot that outruns its budget degrades to a warning, and the brief is written without the diff parts', t => {
  const run = frozen(t);
  write(run, 'src/app.mjs', 'changed\n');
  const started = Date.now();
  const { code, stderr, json } = brief(run, [], { MAISTER_SNAPSHOT_TIMEOUT_MS: '1' });
  assert.equal(code, 0, stderr);
  assert.ok(Date.now() - started < 30_000, 'the verb does not wait on git past its budget');
  assert.match(stderr, /^warning: review-brief-snapshot: git \S+ did not finish within \d+ ms; the brief is written without its diff parts/m);
  assert.equal(json.snapshot, null);
  assert.equal(json.changed, null);
  assert.equal(json.diffstat, null);
  assert.equal(json.fix, null);
  assert.deepEqual(json.documents, { state: 'orchestrator-state.yml' }, 'the parts that need no snapshot are still filled');
});

test('review-brief: a snapshot git cannot take degrades the same way, never a refusal', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, t => {
  const run = frozen(t);
  write(run, 'src/locked.mjs', 'secret\n');
  fs.chmodSync(path.join(run.root, 'src/locked.mjs'), 0o000);
  let result;
  try {
    result = brief(run);
  } finally {
    fs.chmodSync(path.join(run.root, 'src/locked.mjs'), 0o644);
  }
  const { code, stderr, json } = result;
  assert.equal(code, 0, stderr);
  assert.match(stderr, /^warning: review-brief-snapshot: git add exited/m);
  assert.equal(json.snapshot, null);
  assert.equal(json.changed, null);
});

/**
 * A run on a feature branch with cycle 1 briefed and merged, then the default
 * branch merged in and the run's base moved: the next brief starts from a new base.
 */
function movedAfterCycleOne(t) {
  const run = gitScratch(t, FILES);
  git(run.root, ['checkout', '-q', '-b', 'feature']);
  freeze(run);
  write(run, 'src/feature.mjs', 'export const feature = 1;\n');
  git(run.root, ['add', 'src/feature.mjs']);
  git(run.root, ['commit', '-q', '-m', 'the run\'s work']);
  const first = brief(run);
  assert.equal(first.code, 0, first.stderr);
  assert.equal(merge(run).code, 0);
  git(run.root, ['checkout', '-q', 'main']);
  write(run, 'lib/one.mjs', 'export const one = 1;\n');
  git(run.root, ['add', 'lib']);
  git(run.root, ['commit', '-q', '-m', 'the default branch moves on']);
  git(run.root, ['checkout', '-q', 'feature']);
  git(run.root, ['merge', '-q', '--no-ff', '-m', 'merge main', 'main']);
  const moved = verb(['move-base', `--state=${run.state}`]);
  assert.equal(moved.code, 0, moved.stderr);
  return { run, firstBase: first.json.base };
}

test('review-brief: after the base moved, the next cycle is a full brief with no fix and names the old base', t => {
  const { run, firstBase } = movedAfterCycleOne(t);
  const { code, stderr, json } = brief(run);
  assert.equal(code, 0, stderr);
  assert.equal(json.cycle, 2);
  assert.equal(json.mode, 'full');
  assert.equal(json.fix, null);
  assert.equal(json.recheck, null);
  assert.equal(json.base_moved_from, firstBase);
  assert.notEqual(json.base, firstBase);
  assert.ok(!/review-brief-base-moved/.test(stderr), 'no re-check was asked, so no warning');
});

test('review-brief: a re-check after the base moved becomes a full cycle with one warning naming both bases', t => {
  const { run, firstBase } = movedAfterCycleOne(t);
  const { code, stderr, json } = brief(run, ['--recheck=reviews', '--fixed-issues=1']);
  assert.equal(code, 0, stderr);
  assert.equal(json.mode, 'full');
  assert.equal(json.fix, null);
  assert.equal(json.recheck, null);
  assert.equal(json.base_moved_from, firstBase);
  assert.equal(json.tests.status, 'pending', 'the tests block is the full cycle\'s');
  const lines = stderr.split('\n').filter(line => line.startsWith('warning: review-brief-base-moved:'));
  assert.equal(lines.length, 1);
  assert.ok(lines[0].includes(firstBase) && lines[0].includes(json.base), 'both bases are named');
  assert.match(lines[0], /full review/);
});

test('review-brief: a re-check with no previous brief is still refused after a move', t => {
  const { run } = movedAfterCycleOne(t);
  const refused = brief(run, ['--cycle=5', '--recheck=reviews', '--fixed-issues=1']);
  assert.notEqual(refused.code, 0);
  assert.match(refused.stderr, /^review-brief-no-previous: /);
});

test('review-brief: with no move, cycle 2 has no base_moved_from, keeps its fix and its key list', t => {
  const run = frozen(t);
  const first = brief(run);
  assert.equal(merge(run).code, 0);
  write(run, 'src/app.mjs', 'export const a = 1;\nexport const b = 3;\n');
  const { code, stderr, json } = brief(run, ['--base=' + first.json.base]);
  assert.equal(code, 0, stderr);
  assert.ok(!Object.hasOwn(json, 'base_moved_from'));
  assert.deepEqual(json.fix.files, ['src/app.mjs']);
  assert.deepEqual(Object.keys(json), ['cycle', 'built_at', 'mode', 'base', 'snapshot', 'previous_snapshot', 'contract', 'changed', 'diffstat', 'excluded', 'fix', 'recheck', 'documents', 'plan', 'tests', 'checks', 'profile']);
});

test('review-brief: a run the project\'s rule scoped carries its rule, and the runner\'s result wins over a skip', t => {
  const run = frozen(t);
  write(run, 'src/app.mjs', 'changed\n');
  suitePassed(run);
  const first = brief(run);
  assert.equal(first.code, 0, first.stderr);
  assert.equal(first.json.tests.status, 'skipped', 'no result for the cycle yet: the skip stands');
  const rule = { file: 'CLAUDE.md', rule: 'The full suite runs in CI only.' };
  verification(run, 'test-suite-findings.json', { reviewer: 'test-suite', cycle: first.json.cycle, mode: 'full', findings: [], tests: { status: 'scoped_by_rule', passed: 3, failed: 0, errors: 0, skipped: 0, command: 'node --test src', scope: rule } });
  const refreshed = brief(run, ['--refresh']);
  assert.equal(refreshed.code, 0, refreshed.stderr);
  assert.equal(refreshed.json.tests.status, 'scoped_by_rule');
  assert.deepEqual(refreshed.json.tests.scope, rule);
});

// The build's full pass stands in for the check's own run only while the files
// are the ones it ran on: a pass never speaks for code it did not see.

for (const [name, change, status] of [
  ['nothing changed', () => {}, 'skipped'],
  ['a file is changed and put back', run => { write(run, 'src/app.mjs', 'other\n'); write(run, 'src/app.mjs', 'built\n'); }, 'skipped'],
  ['only the run\'s own files changed', run => write(run, '.maister/docs/note.md', 'a note\n'), 'skipped'],
  ['the work was committed as it stood', run => { git(run.root, ['add', 'src']); git(run.root, ['commit', '-q', '-m', 'work']); }, 'skipped'],
  ['a file is edited', run => write(run, 'src/app.mjs', 'edited\n'), 'pending'],
  ['a new file is added', run => write(run, 'src/new.mjs', 'new\n'), 'pending'],
  ['a file is deleted', run => fs.rmSync(path.join(run.root, 'src/gone.mjs')), 'pending'],
  ['the results are gone', run => fs.rmSync(path.join(run.dir, 'implementation/test-suite-results.md')), 'pending'],
]) {
  test(`review-brief: after the build's full pass, when ${name}, the suite is ${status}`, t => {
    const run = frozen(t);
    write(run, 'src/app.mjs', 'built\n');
    assert.match(suitePassed(run).tree, /^[0-9a-f]{40,64}$/);
    change(run);
    const { json } = brief(run);
    assert.equal(json.tests.status, status);
  });
}

test('review-brief: a pass whose record names no files, as an older run\'s, does not stand', t => {
  const run = frozen(t);
  suitePassed(run);
  const file = path.join(run.dir, 'implementation', 'in-flight.json');
  const record = JSON.parse(fs.readFileSync(file, 'utf8'));
  delete record.agents.suite.tree;
  fs.writeFileSync(file, JSON.stringify(record));
  assert.equal(brief(run).json.tests.status, 'pending');
});

test('review-brief: a runner that skips a suite the brief asked for is read as not run', t => {
  const run = frozen(t);
  suitePassed(run);
  write(run, 'src/app.mjs', 'edited\n');
  const { json } = brief(run);
  verification(run, 'test-suite-findings.json', { reviewer: 'test-suite', cycle: json.cycle, mode: 'full', findings: [], tests: { status: 'skipped', passed: null, failed: null, errors: null, skipped: null, command: null } });
  assert.equal(merge(run).report.suite_run, 'not_run', 'before the refresh');
  for (const round of ['once', 'twice']) {
    const refreshed = brief(run, ['--refresh']);
    assert.equal(refreshed.json.tests.status, 'not_run', round);
    assert.match(refreshed.stderr, /reports the suite skipped in cycle 1, whose brief asked for a run/);
  }
  assert.equal(merge(run).report.suite_run, 'not_run', 'after it');
});

test('review-brief: without the option, a skip a workflow proves its own way stays a skip', t => {
  const run = frozen(t);
  write(run, 'src/app.mjs', 'edited\n');
  const { json } = brief(run);
  assert.equal(json.tests.status, 'pending');
  verification(run, 'test-suite-findings.json', { reviewer: 'test-suite', cycle: json.cycle, mode: 'full', findings: [], tests: { status: 'skipped', passed: null, failed: null, errors: null, skipped: null, command: null } });
  const closes = when => {
    assert.equal(merge(run).report.suite_run, 'skipped', when);
    writeState(run, delegating({ verification_context: { suite_run: 'skipped' } }));
    assert.equal(readState(run).verification_context.suite_run, 'skipped', when);
  };
  closes('before the refresh');
  const refreshed = brief(run, ['--refresh']);
  assert.equal(refreshed.json.tests.status, 'skipped');
  assert.doesNotMatch(refreshed.stderr, /whose brief asked for a run/);
  closes('after it');
});

test('review-brief: a project with no tests to run carries why and where it looked', t => {
  const run = frozen(t);
  write(run, 'src/app.mjs', 'changed\n');
  const first = brief(run);
  assert.equal(first.code, 0, first.stderr);
  const search = { reason: 'it holds only prose', looked_in: 'the CI workflow' };
  verification(run, 'test-suite-findings.json', { reviewer: 'test-suite', cycle: first.json.cycle, mode: 'full', findings: [], tests: { status: 'no_test_command', passed: null, failed: null, errors: null, skipped: null, command: null, search } });
  const refreshed = brief(run, ['--refresh']);
  assert.equal(refreshed.code, 0, refreshed.stderr);
  assert.equal(refreshed.json.tests.status, 'no_test_command');
  assert.deepEqual(refreshed.json.tests.search, search);
});

test('review-brief: a command the runner chose is marked as its own, and only beside a command whose tests ran', t => {
  const run = frozen(t);
  write(run, 'src/app.mjs', 'changed\n');
  const first = brief(run);
  assert.equal(first.code, 0, first.stderr);
  const carried = extra => {
    verification(run, 'test-suite-findings.json', { reviewer: 'test-suite', cycle: first.json.cycle, mode: 'full', findings: [], tests: { status: 'passed', passed: 1, failed: 0, errors: 0, skipped: 0, command: 'node --test', ...extra } });
    const refreshed = brief(run, ['--refresh']);
    assert.equal(refreshed.code, 0, refreshed.stderr);
    return refreshed.json.tests;
  };
  const chosen = carried({ command_by_runner: true });
  assert.deepEqual([chosen.status, chosen.command, chosen.command_by_runner], ['passed', 'node --test', true]);
  for (const extra of [{}, { command_by_runner: false }, { command_by_runner: 'yes' }, { command_by_runner: true, command: null }]) {
    assert.equal(Object.hasOwn(carried(extra), 'command_by_runner'), false, JSON.stringify(extra));
  }
  const none = { passed: null, failed: null, errors: null, skipped: null };
  const unrun = carried({ command_by_runner: true, status: 'not_run', ...none });
  assert.deepEqual([unrun.status, unrun.command, Object.hasOwn(unrun, 'command_by_runner')], ['not_run', 'node --test', false], 'the command that fits stays, the mark goes');
  const skipped = carried({ command_by_runner: true, status: 'skipped', ...none });
  assert.deepEqual([skipped.status, skipped.command_by_runner], ['skipped', true], 'a suite skipped after a run by that command keeps the mark');
});

// A fix a later checkpoint sent back — what the browser checks found, which
// no reviewer numbered — is re-checked on its own diff: the spec conformance
// and code risk reviews look at it, with the owner of any numbered issue the
// fix also closed. A fix that leaves the files it was handed, or one past the
// line budget, is re-checked in full instead, and the brief says why.

/** A run with one merged full cycle holding issue 1 on src/app.mjs, by the simplicity review. */
function afterOneCycle(t) {
  const run = frozen(t);
  write(run, 'src/app.mjs', 'export const a = 1;\nexport const b = 3;\n');
  assert.equal(brief(run).code, 0);
  verification(run, 'simplicity-findings.json', {
    reviewer: 'simplicity', cycle: 1, mode: 'full',
    findings: [{ id: 's-1', severity: 'warning', category: 'complexity', location: { path: 'src/app.mjs', line: 2 }, title: 'b is computed twice', evidence: 'app.mjs:2', fixable: true, risky: false }],
  });
  assert.equal(merge(run).code, 0);
  return run;
}

function widenedWarnings(stderr) {
  return stderr.split('\n').filter(line => line.startsWith('warning: review-brief-recheck-widened:'));
}

test('review-brief: a fix re-check inside its scope sends spec conformance and code risk, with the owner of a numbered issue', t => {
  const run = afterOneCycle(t);
  write(run, 'src/app.mjs', 'export const a = 1;\nexport const b = 2;\n');
  write(run, 'src/form.mjs', 'export const form = true;\n');
  const { code, stderr, json } = brief(run, ['--recheck=fix', '--fix-scope=src/form.mjs', '--fixed-issues=1']);
  assert.equal(code, 0, stderr);
  assert.equal(json.mode, 'recheck');
  assert.deepEqual(json.fix.files, ['src/app.mjs', 'src/form.mjs']);
  assert.equal(json.recheck.kind, 'fix');
  assert.deepEqual(json.recheck.by_reviewer, { 'spec-conformance': [], 'code-risk': [], simplicity: [1] });
  assert.deepEqual(json.recheck.scope, ['src/form.mjs', 'src/app.mjs'], 'the scope is the files named plus each fixed issue\'s');
  assert.ok(!Object.hasOwn(json, 'recheck_widened'));
  assert.deepEqual(widenedWarnings(stderr), []);
});

test('review-brief: a fix re-check with no numbered issue sends the two reviews with empty lists, a folder holding its files', t => {
  const run = afterOneCycle(t);
  write(run, 'src/forms/date.mjs', 'export const keepZone = true;\n');
  const { code, stderr, json } = brief(run, ['--recheck=fix', '--fix-scope=./src/forms/']);
  assert.equal(code, 0, stderr);
  assert.equal(json.mode, 'recheck');
  assert.deepEqual(json.recheck, { kind: 'fix', issues: [], by_reviewer: { 'spec-conformance': [], 'code-risk': [] }, scope: ['src/forms/'] });
});

test('review-brief: a fix that changes a file outside its scope is re-checked in full, and the brief says why', t => {
  const run = afterOneCycle(t);
  write(run, 'src/form.mjs', 'export const form = true;\n');
  write(run, 'src/router.mjs', 'export const routes = [];\n');
  const { code, stderr, json } = brief(run, ['--recheck=fix', '--fix-scope=src/form.mjs']);
  assert.equal(code, 0, stderr);
  assert.equal(json.mode, 'full');
  assert.equal(json.recheck, null);
  assert.deepEqual(json.recheck_widened, { kind: 'fix', reason: 'outside_scope', files: ['src/router.mjs'], lines: 2 });
  assert.deepEqual(json.fix.files, ['src/form.mjs', 'src/router.mjs'], 'the fix diff is still measured');
  const lines = widenedWarnings(stderr);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /src\/router\.mjs/);
  assert.match(lines[0], /full review/);
  assert.equal(Object.keys(json).indexOf('recheck_widened'), Object.keys(json).indexOf('recheck') + 1);
});

test('review-brief: lines in a lock file are not counted toward the budget, and exactly 300 counted lines stay narrow', t => {
  const big = n => Array.from({ length: n }, (_, i) => `export const v${i} = ${i};`).join('\n') + '\n';
  const run = afterOneCycle(t);
  write(run, 'package-lock.json', big(400));
  write(run, 'src/form.mjs', big(10));
  const narrow = brief(run, ['--recheck=fix', '--fix-scope=src/form.mjs,package-lock.json']);
  assert.equal(narrow.code, 0, narrow.stderr);
  assert.equal(narrow.json.mode, 'recheck', 'a lock file\'s lines are not counted');
  assert.equal(merge(run).code, 0);

  write(run, 'src/form.mjs', big(310));
  const edge = brief(run, ['--recheck=fix', '--fix-scope=src/form.mjs']);
  assert.equal(edge.code, 0, edge.stderr);
  assert.equal(edge.json.mode, 'recheck', 'exactly 300 changed lines is still a re-check');
  assert.deepEqual(widenedWarnings(edge.stderr), []);
});

test('review-brief: a fix of 301 counted lines is past the budget', t => {
  const big = n => Array.from({ length: n }, (_, i) => `export const v${i} = ${i};`).join('\n') + '\n';
  const run = afterOneCycle(t);
  write(run, 'src/form.mjs', big(301));
  const { code, stderr, json } = brief(run, ['--recheck=fix', '--fix-scope=src/form.mjs']);
  assert.equal(code, 0, stderr);
  assert.equal(json.mode, 'full');
  assert.deepEqual(json.recheck_widened, { kind: 'fix', reason: 'large', files: ['src/form.mjs'], lines: 301 });
  assert.match(widenedWarnings(stderr)[0], /301 lines, past the 300/);
});

test('review-brief: --fix-scope on a reviews re-check applies the same fallback', t => {
  const run = afterOneCycle(t);
  write(run, 'src/app.mjs', 'export const a = 1;\nexport const b = 2;\n');
  const inside = brief(run, ['--recheck=reviews', '--fixed-issues=1', '--fix-scope=src/app.test.mjs']);
  assert.equal(inside.code, 0, inside.stderr);
  assert.equal(inside.json.mode, 'recheck');
  assert.deepEqual(inside.json.recheck.by_reviewer, { simplicity: [1] }, 'a reviews re-check sends only the owners');
  assert.deepEqual(inside.json.recheck.scope, ['src/app.test.mjs', 'src/app.mjs']);

  write(run, 'README.md', '# App\n\nmore\n');
  const outside = brief(run, ['--recheck=reviews', '--fixed-issues=1', '--fix-scope=src/app.test.mjs']);
  assert.equal(outside.code, 0, outside.stderr);
  assert.equal(outside.json.mode, 'full');
  assert.equal(outside.json.recheck_widened.kind, 'reviews');
  assert.equal(outside.json.recheck_widened.reason, 'outside_scope');
});

test('review-brief: a reviews re-check without --fix-scope keeps its shape and is never widened', t => {
  const run = afterOneCycle(t);
  write(run, 'src/router.mjs', 'export const routes = [];\n');
  const { code, stderr, json } = brief(run, ['--recheck=reviews', '--fixed-issues=1']);
  assert.equal(code, 0, stderr);
  assert.equal(json.mode, 'recheck');
  assert.ok(!Object.hasOwn(json.recheck, 'scope'));
});

test('review-brief: the fix re-check\'s usage errors', t => {
  const run = afterOneCycle(t);
  for (const [flags, said] of [
    [['--recheck=fix'], /--fix-scope/],
    [['--recheck=fix', '--fixed-issues=1'], /--fix-scope/],
    [['--fix-scope=src/app.mjs'], /only with --recheck/],
    [['--refresh', '--fix-scope=src/app.mjs'], /--refresh/],
    [['--recheck=tests-only', '--fix-scope=src/app.mjs'], /--fixed-issues together/],
    [['--recheck=later', '--fixed-issues=1'], /tests-only, reviews or fix/],
  ]) {
    const result = verb(['review-brief', `--state=${run.state}`, ...flags]);
    assert.equal(result.code, 2, `${flags.join(' ')}: ${result.stderr}`);
    assert.match(result.stderr, said);
  }
});

test('a brief whose changed files git could not list keeps the reason, in git\'s words and with no path of this computer', t => {
  const run = frozen(t);
  assert.equal(Object.hasOwn(brief(run).json, 'unlisted'), false);
  fs.writeFileSync(path.join(run.root, '.git/index'), 'broken');
  const { json, stderr } = brief(run);
  assert.equal(json.changed, null);
  assert.match(json.unlisted, /index file smaller than expected$/, stderr);
  assert.ok(!json.unlisted.includes(run.root) && !/exited|fatal/.test(json.unlisted), json.unlisted);
});

test('each failure of git reads in plain words', () => {
  for (const [error, reason] of [
    ['git diff-tree exited 128: fatal: .git/index: index file smaller than expected', '.git/index: index file smaller than expected'],
    ['unable to create temporary file: Permission denied', 'unable to create temporary file: Permission denied'],
    ['git write-tree exited 128: fatal: /home/ada/app/.git/objects is not writable.', '.git/objects is not writable'],
    ['git diff-tree did not finish within 30000 ms', 'git did not answer in time'],
    ['git could not be started: it is not installed or not on the PATH (ENOENT)', 'git could not be started'],
    ['git diff-tree exited 1', 'git gave no reason'],
    ['', 'git gave no reason'],
    ['git add exited 128: fatal:', 'git gave no reason'],
    ['git diff-tree could not run: spawnSync git ENOBUFS', 'the list of changes is too large to read'],
    ["git add exited 128: fatal: detected dubious ownership in repository at '/home/ada/app'", 'detected dubious ownership in repository at the project folder'],
    ["git add exited 128: fatal: Unable to create '/home/ada/main/.git/worktrees/app/index.lock': File exists.", "Unable to create '.git/worktrees/app/index.lock': File exists"],
    ['open("/home/ada/appdata/secret"): Permission denied', 'open("/home/ada/appdata/secret"): Permission denied'],
    ['open("/home/ada/app.old/secret"): Permission denied', 'open("/home/ada/app.old/secret"): Permission denied'],
  ]) assert.equal(plainReason(error, ['/home/ada/app', '/home/ada/app/pkg'], '/home/ada/main'), reason);
  for (const at of ['C:/Users/ada/app', 'C:\\Users\\ada\\app', 'c:/Users/ada/app']) {
    assert.equal(plainReason(`git write-tree exited 128: fatal: Unable to create '${at}/.git/index.lock': File exists.`, ['C:\\Users\\ada\\app']), "Unable to create '.git/index.lock': File exists");
  }
  assert.equal(plainReason('fatal: /etc/x is bad', ['/']), '/etc/x is bad');
  assert.ok(plainReason('x '.repeat(200)).length <= 161);
});

test('a linked worktree\'s brief gives git\'s reason without the path of the checkout it belongs to', t => {
  const main = gitScratch(t, FILES);
  const tree = path.join(main.root, '..', `${path.basename(main.root)}-linked`);
  git(main.root, ['worktree', 'add', '-q', tree]);
  t.after(() => fs.rmSync(tree, { recursive: true, force: true }));
  const task = path.join(tree, path.relative(main.root, main.dir));
  fs.cpSync(main.dir, task, { recursive: true });
  const run = { ...main, root: tree, dir: task, state: path.join(task, path.basename(main.state)) };
  freeze(run);
  const at = git(tree, ['rev-parse', '--absolute-git-dir']).trim();
  fs.writeFileSync(path.join(at, 'index'), 'broken');
  const { json, stderr } = brief(run);
  assert.equal(json.unlisted, `.git/worktrees/${path.basename(tree)}/index: index file smaller than expected`, stderr);
});
