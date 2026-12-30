import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ENGINE_DIR, gitScratch } from '../helpers.mjs';

const PLUGIN_ROOT = path.resolve(ENGINE_DIR, '../..');
const LIB = path.join(PLUGIN_ROOT, 'lib/start-program.mjs');
const { programOnPath } = await import(pathToFileURL(LIB).href);

// A sandbox that hides a folder of the PATH makes Node give up on the program
// there, although a later folder holds one it may start.

function folder(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maister-start-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('the first folder of the PATH that holds a program to run is taken, others passed over', { skip: process.platform === 'win32' }, t => {
  const [none, plain, nested, good, later] = Array.from({ length: 5 }, () => folder(t));
  fs.writeFileSync(path.join(plain, 'tool'), '', { mode: 0o644 });
  fs.mkdirSync(path.join(nested, 'tool'));
  for (const dir of [good, later]) fs.writeFileSync(path.join(dir, 'tool'), '#!/bin/sh\n', { mode: 0o755 });
  assert.equal(programOnPath('tool', { PATH: ['', 'relative', '/no/such/folder', none, plain, nested, good, later].join(':') }), path.join(good, 'tool'));
  assert.equal(programOnPath('tool', { PATH: none }), null);
  assert.equal(programOnPath('tool', {}), null);
});

test('git is started past a folder of the PATH a sandbox blocks', { skip: process.platform !== 'darwin' }, t => {
  const [blocked, repo] = [folder(t), gitScratch(t, { 'a.txt': 'a\n' })];
  // A link the process may not read, as a version manager's `current`: a plain missing file would still answer ENOENT.
  fs.mkdirSync(path.join(blocked, 'v1/bin'), { recursive: true });
  fs.symlinkSync(path.join(blocked, 'v1'), path.join(blocked, 'current'));
  const engine = path.join(PLUGIN_ROOT, 'skills/workflow-engine/scripts/lib/git-tree.mjs');
  const script = `
    const { spawnSync } = await import('node:child_process');
    const { findRepo } = await import(${JSON.stringify(pathToFileURL(engine).href)});
    console.log(JSON.stringify([spawnSync('git', ['--version']).error?.code ?? null, findRepo(${JSON.stringify(repo.root)}).ok]));`;
  const ran = spawnSync('/usr/bin/sandbox-exec', ['-p', `(version 1)(allow default)(deny file* process-exec (subpath ${JSON.stringify(blocked)}))`,
    process.execPath, '--input-type=module', '-e', script], { encoding: 'utf8', env: { ...process.env, PATH: `${path.join(blocked, 'current/bin')}:${process.env.PATH}` } });
  if (/sandbox_apply/.test(ran.stderr)) return t.skip('already inside a sandbox');
  assert.equal(ran.status, 0, ran.stderr);
  assert.deepEqual(JSON.parse(ran.stdout), ['EPERM', true]);
});
