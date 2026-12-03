import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, FIXTURES, freeze, freezePatch, scratch, verb, write } from '../helpers.mjs';

function planned(t) {
  const run = scratch(t, { fixture: 'plan' });
  run.plan = path.join(run.dir, 'implementation/implementation-plan.md');
  run.companion = path.join(run.dir, 'implementation/implementation-plan.html');
  return run;
}

function sync(run) {
  const result = verb(['sync-plan', `--plan=${run.plan}`]);
  return { ...result, report: JSON.parse(result.stdout) };
}

/** Each checkbox the page shows, as {step id or text: mark}: a group's step by its label, any other by its first word. */
function marks(run) {
  const html = fs.readFileSync(run.companion, 'utf8');
  return Object.fromEntries([...html.matchAll(/data-mark="(\w+)">[^<]*<\/span>(?:<span>([^<]+)<\/span>|([^\s<]+))/g)].map(match => [match[2] ?? match[3], match[1]]));
}

test('draws the plan\'s page again from the plan, every checkbox as the plan has it, in both directions', t => {
  const run = planned(t);
  const { code, report } = sync(run);
  assert.equal(code, 0);
  assert.equal(report.written, true);
  assert.deepEqual(report.groups_done, ['1', '2']);
  assert.deepEqual(report.groups_todo, ['11']);
  assert.deepEqual(report.missing_groups, []);
  assert.deepEqual(report.missing_steps, []);
  assert.deepEqual(marks(run), {
    '1.1': 'done', '1.2': 'done', '2.1': 'done', '2.2': 'struck', '11.1': 'open', '11.2': 'done', Not: 'open',
  });
  // The page the fixture held, with its hand-written markers, is gone.
  assert.doesNotMatch(fs.readFileSync(run.companion, 'utf8'), /data-(?:group|step)="/);
});

test('idempotent: a second sync writes nothing and changes no byte', t => {
  const run = planned(t);
  sync(run);
  const first = fs.readFileSync(run.companion, 'utf8');
  const again = sync(run);
  assert.equal(again.report.written, false);
  assert.equal(fs.readFileSync(run.companion, 'utf8'), first);
});

test('a reverted group reads as outstanding again, and its page shows the box open', t => {
  const run = planned(t);
  sync(run);
  const plan = fs.readFileSync(run.plan, 'utf8').replace('- [x] 1.2 Implement the parser', '- [ ] 1.2 Implement the parser');
  fs.writeFileSync(run.plan, plan);
  const { report } = sync(run);
  assert.equal(report.written, true);
  assert.deepEqual(report.groups_todo, ['1', '11']);
  assert.equal(marks(run)['1.2'], 'open');
});

test('a group\'s own N.0 checkbox, as the planner writes it, settles the group', t => {
  const run = planned(t);
  fs.writeFileSync(run.plan, [
    '# Implementation Plan', '',
    '### Task Group 1: Parser', '',
    '- [x] 1.0 Complete the parser layer',
    '  - [x] 1.1 Write the parser tests',
    '  - [x] 1.2 Implement the parser', '',
    '### Task Group 2: Writer', '',
    '- [ ] 2.0 Complete the writer layer',
    '  - [x] 2.1 Write the writer tests', '',
  ].join('\n'));
  const { code, report } = sync(run);
  assert.equal(code, 0);
  assert.deepEqual(report.groups_done, ['1']);
  assert.deepEqual(report.groups_todo, ['2'], 'a group stays outstanding until its own checkbox is ticked too');
  assert.deepEqual(report.missing_steps, []);
  assert.equal(marks(run)['2.0'], 'open');
});

test('a plan with a group heading twice is refused, and its page is left as it was', t => {
  const run = planned(t);
  fs.appendFileSync(run.plan, '\n### Task Group 1: Parser again\n\n- [ ] 1.9 Twice\n');
  const before = fs.readFileSync(run.companion, 'utf8');
  const result = verb(['sync-plan', `--plan=${run.plan}`]);
  assert.equal(result.code, 1);
  assert.equal(JSON.parse(result.stdout).errors[0].code, 'plan-duplicate-group');
  assert.equal(fs.readFileSync(run.companion, 'utf8'), before);
});

test('a page whose temp file is already there is refused as unwritable', t => {
  const run = planned(t);
  fs.writeFileSync(`${run.companion}.tmp`, '');
  const result = verb(['sync-plan', `--plan=${run.plan}`]);
  assert.equal(result.code, 1);
  assert.equal(JSON.parse(result.stdout).errors[0].code, 'companion-unwritable');
});

test('in a run that declares the plan\'s page, the page is drawn even when none is on disk yet', t => {
  const run = scratch(t, { type: 'plan-pages', name: '2026-01-05-plan-pages', fixture: 'plan' });
  run.plan = path.join(run.dir, 'implementation/implementation-plan.md');
  run.companion = path.join(run.dir, 'implementation/implementation-plan.html');
  write(run, freezePatch({ definition: path.join(FIXTURES, 'pages/plan.yml'), task: { title: 'Plan sample' } }).patch);
  fs.rmSync(run.companion);
  const { code, report } = sync(run);
  assert.equal(code, 0, JSON.stringify(report));
  assert.equal(report.written, true);
  assert.equal(marks(run)['11.1'], 'open');
});

test('html_output: false in the run\'s state is a no-op that names its reason', t => {
  const run = planned(t);
  freeze(run, { orchestrator: { options: { html_output: false } } });
  const before = fs.readFileSync(run.companion, 'utf8');
  const { code, report } = sync(run);
  assert.equal(code, 0);
  assert.equal(report.skipped, 'html-output-off');
  assert.equal(report.written, false);
  assert.equal(fs.readFileSync(run.companion, 'utf8'), before);
});

test('no companion beside the plan is a no-op that names its reason', t => {
  const run = planned(t);
  fs.rmSync(run.companion);
  const { code, report } = sync(run);
  assert.equal(code, 0);
  assert.equal(report.skipped, 'no-companion');
  assert.equal(fs.existsSync(run.companion), false);
});

test('an unreadable plan is refused, exit 1', t => {
  const run = planned(t);
  run.plan = path.join(run.dir, 'implementation/no-such-plan.md');
  const result = verb(['sync-plan', `--plan=${run.plan}`]);
  assert.equal(result.code, 1);
  assert.equal(JSON.parse(result.stdout).errors[0].code, 'plan-unreadable');
  assert.match(result.stderr, /^plan-unreadable: /);
});

test('sync-plan: each guide whose implementation step runs it spells the whole call, so a run reads no verb row for it', () => {
  const call = 'node <plugin root>/skills/workflow-engine/scripts/workflow.mjs sync-plan --plan=<task path>/implementation/implementation-plan.md';
  for (const name of ['development', 'performance', 'migration']) {
    const text = fs.readFileSync(path.join(ENGINE_DIR, 'workflows', `${name}.md`), 'utf8').replace(/\r\n?/g, '\n');
    assert.ok(text.includes(`\`${call}\``), `${name}.md spells the sync-plan call`);
    assert.doesNotMatch(text, /`sync-plan` verb \(its row:/, `${name}.md points at no verb row for sync-plan`);
  }
});
