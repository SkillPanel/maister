import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, freeze, scratch, verb } from '../helpers.mjs';

// An edition with no gate module cannot record a driver's answer to a
// suspended gate. `gate-answer` says so by name, reads and writes nothing and
// keeps the answer file, so every run reaching it stops the same way rather
// than folding the answer by hand or taking a default.

const GATE_MODULE = path.join(ENGINE_DIR, 'scripts/lib/gate.mjs');
const UNAVAILABLE = /^gate-answer-unavailable: .*Stop with RUN-FAILED: gate-answer-unavailable; never edit the request file or the state by hand and never take a default answer\.$/m;

/** Every file under `dir`, path to bytes. */
function snapshot(dir) {
  const files = {};
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) {
      const file = path.join(entry.parentPath ?? entry.path, entry.name);
      files[path.relative(dir, file)] = fs.readFileSync(file, 'utf8');
    }
  }
  return files;
}

const skip = fs.existsSync(GATE_MODULE) && 'this edition carries the gate module';

test('gate-answer: without the gate module it refuses by name, writing nothing and keeping the answer file', { skip }, t => {
  const run = scratch(t);
  freeze(run);
  const gates = path.join(run.dir, 'gates');
  fs.mkdirSync(gates);
  const answer = path.join(gates, 'approval.answer.operator.yml');
  fs.writeFileSync(answer, 'answer:\n  option: continue\n  answered_by: operator\n  at: "2026-01-05T10:00:00Z"\n');
  const before = snapshot(run.dir);

  const result = verb(['gate-answer', `--state=${run.state}`, '--node=approval', `--answer-file=${answer}`]);
  assert.equal(result.code, 1, result.stderr);
  assert.match(result.stderr, UNAVAILABLE);
  assert.equal(result.stdout, '');
  assert.deepEqual(snapshot(run.dir), before, 'nothing was written and the answer file is kept');
});

test('gate-answer: the answer as JSON on stdin is refused the same way', { skip }, t => {
  const run = scratch(t);
  freeze(run);
  const before = snapshot(run.dir);
  const result = verb(['gate-answer', `--state=${run.state}`, '--node=approval'], { option: 'continue' });
  assert.equal(result.code, 1, result.stderr);
  assert.match(result.stderr, UNAVAILABLE);
  assert.equal(result.stdout, '');
  assert.deepEqual(snapshot(run.dir), before);
});

test('gate-answer: no --node, or an answer file outside the gate\'s own name in gates/, is a usage error', t => {
  const run = scratch(t);
  freeze(run);
  const missing = verb(['gate-answer', `--state=${run.state}`], { option: 'continue' });
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /^usage: gate-answer needs --node/);
  assert.match(missing.stderr, /usage: workflow\.mjs gate-answer --state=<orchestrator-state\.yml> --node=<the suspended gate> \(--answer-file=/);

  const stray = path.join(run.dir, 'answer.yml');
  fs.writeFileSync(stray, 'answer: {option: continue}\n');
  const elsewhere = verb(['gate-answer', `--state=${run.state}`, '--node=approval', `--answer-file=${stray}`]);
  assert.equal(elsewhere.code, 2);
  assert.match(elsewhere.stderr, /^usage: the answer file must be .*gates.approval\.answer\.<who>\.yml/);
  assert.ok(fs.existsSync(stray), 'the file is kept');
});
