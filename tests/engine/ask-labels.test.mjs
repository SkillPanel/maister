import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ROOT, scratch } from '../helpers.mjs';
import { ASK_LABELS, ASK_RECORD, ASK_RESULT, ASK_RESULT_USED, recordAsk } from '../../plugins/maister/skills/workflow-engine/scripts/lib/ask-record.mjs';

// A Codex question call carries labels only, while the engine records option
// ids. So when the engine records a Codex question it also writes the label
// map, `.ask.labels.json`, beside the record: the map first and the record
// second, each through a temporary file and a rename, so the hand-over never
// pairs a new call with the previous question's labels. Every record retires
// the earlier answer note, except a later page of a split multi-select, whose
// answers add to the note the earlier page left.

const call = (...ids) => ({ questions: ids.map(id => ({ id, header: id, question: `Which ${id}?`, options: [{ label: 'Yes', description: 'Yes.' }, { label: 'No', description: 'No.' }] })) });
const DECISION = { decision: { 'Publish the draft': 'publish-draft', 'Revise it': 'revise' } };
const read = (dir, name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
const note = (dir, fields) => fs.writeFileSync(path.join(dir, ASK_RESULT), `${JSON.stringify({ outcome: 'person', at: '2026-12-04T10:00:00.000Z', questions: ['decision'], ...fields })}\n`);

test('the label map\'s name sits beside the other three, and the outcome hook carries the same literal', () => {
  assert.equal(ASK_LABELS, '.ask.labels.json');
  assert.deepEqual([ASK_RECORD, ASK_RESULT, ASK_RESULT_USED], ['.ask.json', '.ask.result.json', '.ask.result.used.json']);
  const hook = fs.readFileSync(path.join(ROOT, 'plugins/maister/hooks/record-question-outcome.mjs'), 'utf8');
  assert.match(hook, /const LABELS = '\.ask\.labels\.json';/);
  assert.doesNotMatch(hook, /writeFileSync\([^)]*LABELS|renameSync\([^)]*LABELS|rmSync\([^)]*LABELS/, 'the hook only reads the map');
});

test('a Codex record writes the map first and the record second, each through a temporary file and a rename', t => {
  const run = scratch(t);
  const renames = [];
  const original = fs.renameSync;
  fs.renameSync = (from, to) => {
    original(from, to);
    renames.push([path.basename(String(from)), path.basename(String(to))]);
  };
  try {
    recordAsk({ runDir: run.dir, call: call('decision'), host: 'codex', labels: DECISION });
  } finally {
    fs.renameSync = original;
  }
  const targets = renames.map(([, to]) => to);
  assert.deepEqual(targets, [ASK_LABELS, ASK_RECORD], 'the map lands before the record');
  for (const [from, to] of renames) assert.ok(from.startsWith(`${to}.`) && from.endsWith('.tmp'), `${from} is a temporary file beside ${to}`);
  assert.deepEqual(read(run.dir, ASK_LABELS), DECISION);
  assert.deepEqual(read(run.dir, ASK_RECORD), call('decision'));
});

test('a re-print replaces the map and retires the earlier note', t => {
  const run = scratch(t);
  recordAsk({ runDir: run.dir, call: call('decision'), host: 'codex', labels: DECISION });
  note(run.dir, { answers: 'publish-draft' });
  const again = { decision: { 'Publish the draft': 'publish-draft', 'Stop here': 'stop' } };
  recordAsk({ runDir: run.dir, call: call('decision'), host: 'codex', labels: again });
  assert.deepEqual(read(run.dir, ASK_LABELS), again, 'the map is the new call\'s');
  assert.equal(fs.existsSync(path.join(run.dir, ASK_RESULT)), false, 'no current note is left');
  assert.equal(read(run.dir, ASK_RESULT_USED).answers, 'publish-draft', 'the earlier note is retired');
  recordAsk({ runDir: run.dir, call: { message: 'typed' }, host: 'codex' });
  assert.deepEqual(read(run.dir, ASK_LABELS), {}, 'a record with no labels leaves an empty map, never the previous question\'s');
});

test('a later page of a split multi-select keeps the person\'s note the earlier page left; anything else retires it', t => {
  const items = {
    'features-3': { Yes: { question: 'features', option: 'audit' } },
    'features-4': { Yes: { question: 'features', option: 'billing' } },
  };
  const kept = scratch(t);
  note(kept.dir, { questions: ['features'], answers: 'search' });
  recordAsk({ runDir: kept.dir, call: call('features-3', 'features-4'), host: 'codex', labels: items });
  assert.equal(read(kept.dir, ASK_RESULT).answers, 'search', 'the note stays for the page to add to');
  assert.deepEqual(read(kept.dir, ASK_LABELS), items);

  for (const [label, fields, labels, ids] of [
    ['a note of another question', { questions: ['scope'] }, items, ['features-3', 'features-4']],
    ['a note nobody answered', { outcome: 'host', questions: ['features'] }, items, ['features-3', 'features-4']],
    ['a call holding a question of its own beside the items', { questions: ['features'] }, { ...items, ...DECISION }, ['features-3', 'features-4', 'decision']],
    ['items of two split questions', { questions: ['features'] }, { ...items, 'plans-1': { Yes: { question: 'plans', option: 'pro' } } }, ['features-3', 'features-4', 'plans-1']],
  ]) {
    const run = scratch(t);
    note(run.dir, fields);
    recordAsk({ runDir: run.dir, call: call(...ids), host: 'codex', labels });
    assert.equal(fs.existsSync(path.join(run.dir, ASK_RESULT)), false, label);
    assert.equal(fs.existsSync(path.join(run.dir, ASK_RESULT_USED)), true, label);
  }
});

test('Claude Code writes no map and retires no note; Copilot retires the note and writes no map', t => {
  const claude = scratch(t);
  note(claude.dir, {});
  recordAsk({ runDir: claude.dir, call: call('decision'), host: 'claude', labels: DECISION });
  assert.equal(fs.existsSync(path.join(claude.dir, ASK_LABELS)), false);
  assert.equal(fs.existsSync(path.join(claude.dir, ASK_RESULT)), true);
  const copilot = scratch(t);
  note(copilot.dir, {});
  recordAsk({ runDir: copilot.dir, call: call('decision'), host: 'copilot' });
  assert.equal(fs.existsSync(path.join(copilot.dir, ASK_LABELS)), false);
  assert.equal(fs.existsSync(path.join(copilot.dir, ASK_RESULT)), false);
});
