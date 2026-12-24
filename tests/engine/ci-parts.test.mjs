import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { ROOT, scratchTree } from '../helpers.mjs';
import { listedSeconds, partsOf } from '../run-part.mjs';

// The shape of `.github/workflows/test.yml` that keeps every test run and
// nothing published without them: the suite's parts, the one check over every
// job, and what a push to each branch reaches. Read as text, in LF.

const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n?/g, '\n');

const CI = read('.github/workflows/test.yml');

/** The jobs of the workflow: each name with its text, comments left out. */
const JOBS = Object.fromEntries(CI.slice(CI.indexOf('\njobs:\n') + 7)
  .split('\n').filter(line => !/^\s*#/.test(line)).join('\n')
  .split(/^(?=  [\w-]+:\n)/m)
  .map(text => [text.match(/^  ([\w-]+):\n/)?.[1], text])
  .filter(([name]) => name));

/** The jobs that check a push, which `all-passed` stands for. */
const CHECKING = ['checks', 'test', 'windows', 'windows-shells'];

const needsOf = name => JOBS[name].match(/^    needs: \[?([^\]\n]+)\]?$/m)?.[1].split(', ') ?? [];
const conditionOf = name => JOBS[name].match(/^    if: (.+)$/m)?.[1];

test('the suite runs in parts numbered 1 to n, each part to its end, the total taken from the list', () => {
  for (const [name, command] of [
    ['test', 'make test PART=${{ matrix.part }}/${{ strategy.job-total }}'],
    ['windows', 'node tests/run-part.mjs ${{ matrix.part }}/${{ strategy.job-total }} tests/engine/*.test.mjs'],
  ]) {
    const job = JOBS[name];
    const [, matrix] = job.match(/^      matrix:\n((?:        .+\n)+)/m);
    const parts = matrix.match(/^        part: \[([\d, ]+)\]\n$/)?.[1].split(', ').map(Number);
    assert.ok(parts?.length > 1, `${name}: its matrix is one list of parts`);
    assert.deepEqual(parts, parts.map((_, index) => index + 1), `${name}: every part once, from 1`);
    assert.match(job, /^      fail-fast: false$/m, name);
    assert.ok(job.includes(`        run: ${command}\n`), `${name} runs its part`);
  }
  assert.match(read('Makefile'), /node --test \$\(if \$\(PART\),--test-shard=\$\(PART\)\) tests\/engine\/\*\.test\.mjs;/);
  assert.match(read('Makefile'), /^PART =$/m, 'make test alone is the whole suite');
});

test('the Windows parts hold every test file once, whatever the list of times says', () => {
  const files = fs.readdirSync(path.join(ROOT, 'tests/engine')).filter(name => name.endsWith('.test.mjs')).map(name => `tests/engine/${name}`);
  const listed = listedSeconds();
  assert.ok(listed.size > 0, 'the list of times is read');
  for (const seconds of [listed, new Map(), new Map([['gone.test.mjs', 500], ['ci-parts.test.mjs', 900]])]) {
    for (const total of [1, 6, 7]) {
      const parts = partsOf(files, total, seconds);
      assert.equal(parts.length, total);
      assert.ok(parts.every(part => part.length > 0));
      assert.deepEqual(parts.flat().sort(), [...files].sort());
      assert.deepEqual(partsOf([...files].reverse(), total, seconds), parts, 'each job deals the same parts, in whatever order it lists the files');
    }
  }
});

test('the longest file goes first, each to the part with the least to do', () => {
  const seconds = new Map([['a', 10], ['b', 20], ['c', 30], ['d', 25]]);
  assert.deepEqual(partsOf(['a', 'b', 'c', 'd', 'new'], 2, seconds), [['c', 'a', 'new'], ['d', 'b']]);
});

test('a part passes only when every test in it ran and passed', t => {
  const root = scratchTree(t, {
    'pass.test.mjs': "import { test } from 'node:test';\ntest('fine', () => {});\n",
    'shared.mjs': "import { test } from 'node:test';\nexport const shared = () => test('shared', () => {});\n",
    'one.test.mjs': "import { shared } from './shared.mjs';\nshared();\n",
    'two.test.mjs': "import { shared } from './shared.mjs';\nshared();\n",
    'todo.test.mjs': "import { test } from 'node:test';\ntest('later', { todo: true }, () => { throw new Error('not yet'); });\n",
    'fail.test.mjs': "import { test } from 'node:test';\ntest('broken', () => { throw new Error('no'); });\n",
    'load.test.mjs': "import './missing.mjs';\n",
    'exit.test.mjs': "import { test } from 'node:test';\ntest('fine', () => {});\nsetTimeout(() => process.exit(3), 20);\n",
  });
  // Node marks a test's process with this, and a runner that sees it runs no file.
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const part = (which, ...names) => spawnSync(process.execPath, [path.join(ROOT, 'tests/run-part.mjs'), which, ...names.map(name => path.join(root, `${name}.test.mjs`))], { encoding: 'utf8', env });

  const passed = part('1/1', 'pass', 'todo');
  assert.equal(passed.status, 0, passed.stdout + passed.stderr);
  assert.match(passed.stdout, /^# tests 2$/m);
  for (const name of ['fail', 'load', 'exit', 'absent']) {
    const failed = part('1/1', 'pass', name);
    assert.equal(failed.status, 1, `${name}: ${failed.stdout}`);
    assert.match(failed.stdout, /^ok \d+ - fine$/m, `${name}: the other file still runs`);
  }
  // The times are each test file's own, also when a helper defines its tests.
  const timed = [...part('1/1', 'one', 'two').stdout.matchAll(/^# seconds: [1-9]\d* (\S+)$/gm)].map(([, name]) => name);
  assert.deepEqual(timed.sort(), ['one.test.mjs', 'two.test.mjs']);
  // A part that would run nothing is refused or fails, never passed.
  assert.equal(part('2/2', 'pass').status, 1);
  for (const which of ['0/2', '3/2', '1', '']) assert.equal(part(which, 'pass').status, 2, which);
  assert.equal(part('1/1').status, 2);
});

test('all-passed runs whatever the jobs did, and reads the result of every job that checks a push', () => {
  assert.deepEqual(needsOf('all-passed'), CHECKING);
  assert.equal(conditionOf('all-passed'), '${{ always() }}');
  assert.ok(JOBS['all-passed'].includes(`for job in ${CHECKING.join(' ')}; do`));
  assert.ok(JOBS['all-passed'].includes('if [ "$result" != success ]; then'));
  for (const name of CHECKING) {
    assert.deepEqual(needsOf(name), [], `${name} waits on nothing`);
    assert.equal(conditionOf(name), undefined, `${name} runs on every trigger`);
  }
  assert.doesNotMatch(CI, /continue-on-error/);
  // A job added later is one of these, or is added to the check over them.
  const after = ['all-passed', 'notify', 'publish'];
  for (const name of Object.keys(JOBS)) {
    if (!CHECKING.includes(name) && !after.includes(name)) assert.deepEqual(needsOf(name), ['publish'], name);
  }
});

test('a push to release/** runs every check, and reaches neither the notification nor the publish', () => {
  assert.match(CI, /^on:\n  push:\n    branches: \[master, beta, 'release\/\*\*'\]\n  pull_request:\n/m);
  assert.deepEqual(needsOf('notify'), ['checks', 'test']);
  assert.deepEqual(needsOf('publish'), ['all-passed', 'notify']);
  assert.equal(conditionOf('notify'), "github.event_name == 'push' && (github.ref == 'refs/heads/master' || github.ref == 'refs/heads/beta')");
  assert.equal(conditionOf('publish'), "github.event_name == 'push' && github.repository == 'SkillPanel/maister' && (github.ref == 'refs/heads/beta' || github.ref == 'refs/heads/master')");
});

test('one job reads a secret and one may write', () => {
  assert.deepEqual(Object.keys(JOBS).filter(name => JOBS[name].includes('secrets.')), ['notify']);
  assert.deepEqual(Object.keys(JOBS).filter(name => /: write\b/.test(JOBS[name])), ['publish']);
  assert.match(CI, /^permissions:\n  contents: read\n/m);
});
