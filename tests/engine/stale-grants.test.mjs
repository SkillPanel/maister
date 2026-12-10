// A `grants:` line on a gate option is retired: a definition carrying one
// still loads, the line is dropped before validation, the skip-guard rule and
// the project's auto_continue read the option, and each option it sat on is
// one warning, whichever layer wrote it. It still counts in the hash, so a
// file nobody edited matches the runs that froze it (in-flight-runs.test.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { FIXTURES, scratch, verb } from '../helpers.mjs';

const STALE = "grants no longer do anything; publishing is up to your CLI's permissions";

const BASE = [
  'name: acme',
  'version: 1',
  'nodes:',
  '  intake:',
  '    uses: direct:intake',
  '    needs: []',
  '    outputs:',
  '      values: {deep: bool}',
  '  review-approval:',
  '    type: gate',
  '    needs: [intake]',
  '    ask: "Intake done. Continue?"',
  '    options:',
  '      continue-on: continue',
  '      stop-here: stop',
  '  wrapup:',
  '    uses: direct:wrapup',
  '    needs: [review-approval]',
];

const PROSE = '# Acme — node prose\n\n## `intake`\n\nRead the topic.\n\n## `wrapup`\n\nClose out.\n';

function workspace(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-stale-grants-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** BASE with the continue written as `continueOn`, beside its prose; returns the definition's path. */
function definition(t, continueOn = 'continue', { dir = workspace(t), extra = [] } = {}) {
  const lines = BASE.map(line => (line === '      continue-on: continue' ? `      continue-on: ${continueOn}` : line));
  const file = path.join(dir, 'acme.yml');
  fs.writeFileSync(file, `${[...lines, ...extra].join('\n')}\n`);
  fs.writeFileSync(path.join(dir, 'acme.md'), PROSE);
  return file;
}

function report(args) {
  const result = verb(args);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  return JSON.parse(result.stdout);
}

const staleWarnings = found => found.warnings.filter(warning => warning.startsWith('option-retired-key:'));

test('a grants line on a gate option loads with one warning and no error', t => {
  const found = report(['validate', `--definition=${definition(t, '{effect: continue, grants: [push, pr-create]}')}`]);
  assert.equal(found.ok, true, JSON.stringify(found.errors));
  assert.deepEqual(staleWarnings(found), [
    `option-retired-key:nodes.review-approval.options.continue-on.grants:review-approval — ${STALE}`,
  ]);
});

test('a grants line is ignored whatever it names, on any option, one warning per option', t => {
  const dir = workspace(t);
  const file = definition(t, '{effect: continue, grants: [merge, merge]}', { dir });
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('stop-here: stop', 'stop-here: {effect: stop, grants: []}'));
  const found = report(['validate', `--definition=${file}`]);
  assert.equal(found.ok, true, JSON.stringify(found.errors));
  assert.deepEqual(staleWarnings(found).map(warning => warning.split(' ')[0]), [
    'option-retired-key:nodes.review-approval.options.continue-on.grants:review-approval',
    'option-retired-key:nodes.review-approval.options.stop-here.grants:review-approval',
  ]);
});

test('the line counts in the hash and in nothing else resolve prints', t => {
  const plain = report(['resolve', `--definition=${definition(t)}`]);
  const stale = report(['resolve', `--definition=${definition(t, '{effect: continue, grants: [push]}')}`]);
  assert.notEqual(stale.graph_hash, plain.graph_hash);
  assert.deepEqual(stale.nodes, plain.nodes, 'the resolved option carries no grants');
  assert.equal(staleWarnings(stale).length, 1, 'resolve carries the warning too');
});

test('a skip-guarded single continue with a stale line is still a pure confirmation', t => {
  const fixture = path.join(FIXTURES, 'definitions/skip-guard.yml');
  const dir = workspace(t);
  const file = path.join(dir, 'skip-guard.yml');
  fs.writeFileSync(file, fs.readFileSync(fixture, 'utf8')
    .replace('continue-to-design: continue', 'continue-to-design: {effect: continue, grants: [push]}'));
  fs.copyFileSync(fixture.replace(/\.yml$/, '.md'), path.join(dir, 'skip-guard.md'));
  const found = report(['validate', `--definition=${file}`]);
  const rule = found.warnings.filter(warning => warning.startsWith('skip-guard-not-pure:')).map(warning => warning.split(' ')[0]);
  assert.deepEqual(rule, ['skip-guard-not-pure:findings-approval'], 'confirmation is not flagged');
  assert.equal(staleWarnings(found).length, 1);
});

test('auto_continue accepts a gate whose continue has a stale line, with no grant warning', t => {
  const run = scratch(t, { type: 'config-workflow', name: '2026-01-05-config' });
  const config = path.join(run.root, '.maister', 'config.yml');
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, 'workflows:\n  config-workflow:\n    auto_continue: [plan-approval-publish]\n');
  const result = verb(['validate', `--definition=${path.join(FIXTURES, 'definitions/config-workflow.yml')}`], undefined, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(result.code, 0, result.stderr);
  const found = JSON.parse(result.stdout);
  assert.deepEqual(found.warnings.filter(warning => warning.startsWith('workflows-config:')), []);
  assert.deepEqual(staleWarnings(found).map(warning => warning.split(' ')[0]),
    ['option-retired-key:nodes.plan-approval-publish.options.continue-to-build.grants:plan-approval-publish']);
});

test('a gate an overlay adds with a stale line warns exactly once, at the entry that added it', t => {
  const dir = workspace(t);
  const file = definition(t, 'continue', { dir });
  const lay = path.join(dir, 'acme.overlay.yml');
  fs.writeFileSync(lay, [
    'extends: acme',
    'add:',
    '  extra-approval:',
    '    type: gate',
    '    needs: [intake]',
    '    before: [review-approval]',
    '    ask: "Intake checked. Continue?"',
    '    options:',
    '      go-on: {effect: continue, grants: [tag]}',
    '      halt: stop',
    '',
  ].join('\n'));
  const found = report(['validate', `--definition=${file}`, `--overlay=${lay}`]);
  assert.equal(found.ok, true, JSON.stringify(found.errors));
  assert.deepEqual(staleWarnings(found), [`option-retired-key:add.extra-approval.options.go-on.grants:extra-approval — ${STALE}`]);
  const resolved = report(['resolve', `--definition=${file}`, `--overlay=${lay}`]);
  assert.equal(staleWarnings(resolved).length, 1);
});

test('grants outside a gate option are still refused by the node key set', t => {
  const found = verb(['validate', `--definition=${definition(t, 'continue', { extra: ['    grants: [push]'] })}`]);
  assert.equal(found.code, 1);
  const error = JSON.parse(found.stdout).errors.find(each => each.path === 'nodes.wrapup.grants');
  assert.match(error.message, /"grants" is not a node key/);
});

test('a gate a profile adds with a stale line warns once when the profile is selected, and loads either way', t => {
  const file = definition(t);
  const lay = path.join(path.dirname(file), 'acme.overlay.yml');
  fs.writeFileSync(lay, [
    'extends: acme',
    'profiles:',
    '  strict:',
    '    add:',
    '      extra-approval:',
    '        type: gate',
    '        needs: [intake]',
    '        before: [review-approval]',
    '        ask: "Intake checked. Continue?"',
    '        options:',
    '          go-on: {effect: continue, grants: [push]}',
    '          halt: stop',
    '',
  ].join('\n'));
  const selected = report(['validate', `--definition=${file}`, `--overlay=${lay}`, '--profile=strict']);
  assert.equal(selected.ok, true, JSON.stringify(selected.errors));
  assert.equal(staleWarnings(selected).length, 1);
  assert.match(staleWarnings(selected)[0], /extra-approval\.options\.go-on\.grants:extra-approval — /);
  const plain = report(['validate', `--definition=${file}`, `--overlay=${lay}`]);
  assert.equal(plain.ok, true, JSON.stringify(plain.errors));
});

test('a stale line on a revise option is dropped and warned once', t => {
  const revise = (stale) => {
    const dir = workspace(t);
    const file = definition(t, 'continue', { dir });
    const send = stale ? '{effect: revise, reruns: intake, grants: [push]}' : '{effect: revise, reruns: intake}';
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('      stop-here: stop', `      send-back: ${send}\n      stop-here: stop`));
    return file;
  };
  const stale = report(['resolve', `--definition=${revise(true)}`]);
  const plain = report(['resolve', `--definition=${revise(false)}`]);
  assert.deepEqual(stale.nodes, plain.nodes);
  assert.deepEqual(staleWarnings(stale).map(warning => warning.split(' ')[0]),
    ['option-retired-key:nodes.review-approval.options.send-back.grants:review-approval']);
});
