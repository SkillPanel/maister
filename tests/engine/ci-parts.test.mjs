import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ROOT } from '../helpers.mjs';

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
    ['windows', 'node --test --test-shard=${{ matrix.part }}/${{ strategy.job-total }} tests/engine/*.test.mjs'],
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
