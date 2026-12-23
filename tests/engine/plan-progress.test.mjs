import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { deriveProgress } from '../../plugins/maister/skills/workflow-engine/scripts/lib/dashboard.mjs';
import { readPlan } from '../../plugins/maister/skills/workflow-engine/scripts/lib/plan-sync.mjs';
import { ENGINE_DIR, FIXTURES, freeze, readDashboard, readState, scratch, verb, write } from '../helpers.mjs';

// `wave-start` and `group-done`: the implementation phase's bookkeeping, one
// call per moment. Each test runs the verbs as subprocesses against a scratch
// run frozen from the sample definition, whose `implementation` node is the
// executor, so the dashboard's progress is the one the verbs re-project.

const PLAN = `# Implementation Plan

### Task Group 1: Parser

- [ ] 1.1 Write the parser tests
- [ ] 1.2 Implement the parser

### Task Group 2: Writer

- [ ] 2.1 Write the writer tests
- [~] 2.2 SKIPPED: no fixture for the Windows path yet
- [ ] 2.3 Implement the writer

### Task Group 3: Documentation

- [ ] 3.1 Document the parser

### Acceptance Criteria

- [ ] Not a step: a section that closes Task Group 3
`;

const LOG = `# Work Log

## 2026-01-05T09:00:00Z - Implementation Started

**Total Steps**: 6
`;

const STAMP = '\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z';

/** A run with the plan and the work log above; frozen unless `standalone`. */
function planned(t, { standalone = false } = {}) {
  const run = scratch(t);
  if (!standalone) freeze(run);
  const dir = path.join(run.dir, 'implementation');
  fs.mkdirSync(dir, { recursive: true });
  run.plan = path.join(dir, 'implementation-plan.md');
  run.log = path.join(dir, 'work-log.md');
  run.entry = path.join(dir, '.work-log-entry.md');
  fs.writeFileSync(run.plan, PLAN);
  fs.writeFileSync(run.log, LOG);
  return run;
}

function waveStart(run, wave, groups) {
  const result = verb(['wave-start', `--plan=${run.plan}`, `--wave=${wave}`, `--groups=${groups}`]);
  return { ...result, report: result.stdout ? JSON.parse(result.stdout) : null };
}

function groupDone(run, groups, entry) {
  fs.writeFileSync(run.entry, entry);
  const result = verb(['group-done', `--plan=${run.plan}`, `--groups=${groups}`, `--entry-file=${run.entry}`]);
  return { ...result, report: result.stdout ? JSON.parse(result.stdout) : null };
}

const read = file => fs.readFileSync(file, 'utf8');
const progress = run => readDashboard(run).phases.find(phase => phase.id === 'implementation').progress;

test('wave-start: logs the start heading from the clock and re-projects the groups as running', t => {
  const run = planned(t);
  const { code, report, stderr } = waveStart(run, 1, '1,2');
  assert.equal(code, 0, stderr);
  assert.deepEqual(report, { ok: true, wave: 1, groups: [1, 2], logged: true, reprojected: true, errors: [] });
  assert.match(read(run.log), new RegExp(`\\n\\n## ${STAMP} - Wave 1 Started: Groups 1, 2\\n$`));
  assert.equal(progress(run).running_wave, 1);
  assert.deepEqual(progress(run).groups.map(group => group.state), ['running', 'running', 'to_run']);
});

test('wave-start: a repeated call appends nothing; a wave of one says Group', t => {
  const run = planned(t);
  waveStart(run, 1, '3');
  const once = read(run.log);
  assert.match(once, /Wave 1 Started: Group 3\n$/);
  const again = waveStart(run, 1, '3');
  assert.equal(again.code, 0);
  assert.equal(again.report.logged, false);
  assert.equal(read(run.log), once);
});

test('wave-start: a group the plan marks done, or does not carry, is refused and nothing is written', t => {
  const run = planned(t);
  fs.writeFileSync(run.plan, PLAN.replace('- [ ] 3.1', '- [x] 3.1'));
  const done = waveStart(run, 1, '3');
  assert.equal(done.code, 1);
  assert.match(done.stderr, /^wave-start-group-done: /m);
  const unknown = waveStart(run, 1, '4');
  assert.equal(unknown.code, 1);
  assert.match(unknown.stderr, /^wave-start-unknown-group: .*Group 4/m);
  assert.equal(read(run.log), LOG);
});

test('group-done: marks the group, logs its entry under its wave, syncs and re-projects in one call', t => {
  const run = planned(t);
  waveStart(run, 1, '1');
  const before = readState(run).orchestrator.updated;
  const { code, report, stderr } = groupDone(run, '1', '**Steps**: 1.1 through 1.2 completed\n**Tests**: 4 passed\n');
  assert.equal(code, 0, stderr);
  assert.deepEqual(report.groups, [{ group: 1, wave: 1, marked: 2, logged: true, standards: null }]);
  assert.deepEqual(report.sync, { ok: true, skipped: 'no-companion' });
  assert.equal(report.reprojected, true);
  assert.match(read(run.plan), /- \[x\] 1\.1 Write the parser tests\n- \[x\] 1\.2/);
  assert.match(read(run.plan), /- \[ \] 2\.1/, 'another group is left as it was');
  assert.match(read(run.log), new RegExp(`\\n## ${STAMP} - Group 1 Complete \\(wave 1\\)\\n\\n\\*\\*Steps\\*\\*: 1\\.1 through 1\\.2 completed\\n\\*\\*Tests\\*\\*: 4 passed\\n$`));
  assert.equal(fs.existsSync(run.entry), false, 'the entry file is consumed once the entry is in the log');
  assert.deepEqual(progress(run).groups.map(group => group.state), ['done', 'to_run', 'to_run']);
  assert.equal(progress(run).current_wave, 1);
  assert.ok(readState(run).orchestrator.updated >= before, 'the re-projection is a state write');
});

test('group-done: a repeated call is idempotent — the plan and the log keep their bytes', t => {
  const run = planned(t);
  waveStart(run, 1, '1');
  groupDone(run, '1', 'Done.');
  const plan = read(run.plan);
  const log = read(run.log);
  const again = groupDone(run, '1', 'Done.');
  assert.equal(again.code, 0, again.stderr);
  assert.deepEqual(again.report.groups, [{ group: 1, wave: 1, marked: 0, logged: false, standards: null }]);
  assert.equal(read(run.plan), plan);
  assert.equal(read(run.log), log);
});

test('group-done: keeps a skipped step skipped and marks only the open ones', t => {
  const run = planned(t);
  waveStart(run, 1, '2');
  const { report } = groupDone(run, '2', 'Done.');
  assert.equal(report.groups[0].marked, 2);
  assert.match(read(run.plan), /- \[x\] 2\.1 .*\n- \[~\] 2\.2 SKIPPED: .*\n- \[x\] 2\.3/);
  assert.deepEqual(progress(run).groups.map(group => group.state), ['to_run', 'skipped', 'to_run']);
});

test('group-done: a plan section that is not a group keeps its boxes', t => {
  const run = planned(t);
  waveStart(run, 1, '3');
  groupDone(run, '3', 'Done.');
  assert.match(read(run.plan), /- \[ \] Not a step/);
});

test('group-done: a closing section of the plan is no part of the last group — it holds its boxes and does not hold the group open', t => {
  const run = planned(t);
  const closing = '\n## Standards Checklist\n\n- [ ] Names are plain\n- [ ] Errors are typed\n';
  const plan = PLAN.slice(0, PLAN.indexOf('\n### Acceptance Criteria')) + closing;
  fs.writeFileSync(run.plan, plan);
  waveStart(run, 1, '3');
  const { code, stderr } = groupDone(run, '3', '**Steps**: 3.1 completed\n');
  assert.equal(code, 0, stderr);
  assert.equal(read(run.plan), plan.replace('- [ ] 3.1', '- [x] 3.1'), 'its one step is ticked and the checklist is left');
  assert.equal(progress(run).groups[2].state, 'done');
  const again = waveStart(run, 2, '3');
  assert.match(again.stderr, /^wave-start-group-done: /m, 'the verb reads the group as done too');
});

/** The marks each group holds, by the three readers of a plan: they agree, or the test fails. */
function doneBy(plan) {
  const states = deriveProgress(plan, '').groups;
  const { groups } = readPlan(plan);
  assert.deepEqual(states.map(each => each.state !== 'to_run'), [...groups.values()], 'the dashboard and the plan sync agree');
  return [...groups.values()];
}

test('a group ends at a `## ` heading outside a fence, and a sample in a fence ends none', () => {
  const plan = (body, second = '- [x] 2.1 Done\n') => `# Plan\n\n## Implementation Steps\n\n### Task Group 1: One\n${body}\n### Task Group 2: Two\n${second}`;
  const open = '- [ ] 1.2 Left\n';
  for (const [name, sample] of [
    ['backticks', '```markdown\n## Heading\n```\n'],
    ['tildes', '~~~\n## Heading\n~~~\n'],
    ['a fence indented under its step', '    ```sh\n## comment\n    ```\n'],
    ['a longer fence holding a shorter one', '````\n```\n## Heading\n```\n````\n'],
    ['CRLF', '```\r\n## Heading\r\n```\r\n'],
    ['inline code that opens a line', '```x``` is code\n'],
    ['a deeper heading', '#### Notes\n'],
  ]) assert.deepEqual(doneBy(plan(`- [x] 1.1 Done\n${sample}${open}`)), [false, true], name);
  // After a fence has closed, a heading ends the group again.
  assert.deepEqual(doneBy(plan(`- [x] 1.1 Done\n\`\`\`\nx\n\`\`\`\n\n## Later groups\n\n${open}`)), [true, true]);
  assert.deepEqual(doneBy(plan('- [x] 1.1 Done\n', '- [x] 2.1 Done\n\n## Checklist\n\n- [ ] Names are plain\n')), [true, true]);
});

test('the layout the planner writes counts the same boxes for every group, its closing sections beside it', () => {
  const agent = fs.readFileSync(path.join(ENGINE_DIR, '../../agents/implementation-planner.md'), 'utf8').replace(/\r\n/g, '\n');
  const samples = [...agent.matchAll(/^```markdown\n([\s\S]*?)^```$/gm)].map(match => match[1]);
  const groups = samples.filter(text => text.startsWith('### Task Group N:')).map((text, index) => text.replace(/\bN(?=[:.])/g, String(index + 1)));
  const whole = samples.find(text => text.startsWith('# Implementation Plan:'));
  assert.equal(groups.length, 2);
  const plan = whole.replace('[All task groups with test-driven pattern]', groups.join('\n'));
  assert.ok(plan.includes('## Execution Order') && plan.includes('## Standards Compliance'));
  assert.deepEqual(doneBy(plan), [false, false]);
  const ticked = text => text.replace(/- \[ \]/g, '- [x]');
  assert.deepEqual(doneBy(plan.replace(groups[0], ticked(groups[0]))), [true, false]);
  assert.deepEqual(doneBy(plan.replace(groups[0], ticked(groups[0])).replace(groups[1], ticked(groups[1]))), [true, true]);
  // The last box of either group left open holds it open: no step is lost to a heading.
  for (const [index, group] of groups.entries()) {
    const boxes = ticked(group);
    const last = boxes.lastIndexOf('- [x]');
    const left = plan.replace(groups[1 - index], ticked(groups[1 - index])).replace(group, `${boxes.slice(0, last)}- [ ]${boxes.slice(last + 5)}`);
    assert.deepEqual(doneBy(left), index === 0 ? [false, true] : [true, false]);
  }
});

test('a plan that names its cases: they add no boxes, and a ticked "No tests" step leaves its group done, not skipped', () => {
  const plan = read(path.join(FIXTURES, 'pages/plan/plan-with-cases.md'));
  const stepsOf = text => deriveProgress(text, '').groups.map(each => [each.group, each.state]);
  assert.deepEqual(stepsOf(plan), [[1, 'to_run'], [2, 'to_run'], ['M.1', 'to_run']]);
  // Only the boxes are ticked: a case that counted as one would hold its group open.
  const ticked = plan.replace(/- \[ \] /g, '- [x] ');
  assert.equal(ticked.match(/- \[x\] /g).length, 11, 'three group lines and eight steps');
  assert.deepEqual(stepsOf(ticked), [[1, 'done'], [2, 'done'], ['M.1', 'done']]);
  assert.deepEqual(stepsOf(ticked.replace('- [x] 2.1 No tests: text only;', '- [ ] 2.1 No tests: text only;'))[1], [2, 'to_run'], 'its box counts like any other');
  assert.deepEqual(doneBy(ticked), [true, true, true]);
});

test('group-done: a line saying a case is not tested stays as written, its step is ticked and the group is done', t => {
  const run = planned(t);
  const line = '  - Not tested: the queue is full: no test can start the queue; checked by a manual run: refused';
  fs.writeFileSync(run.plan, PLAN.replace('- [ ] 1.2', `  - the queue is full: refused\n${line}\n- [ ] 1.2`));
  waveStart(run, 1, '1');
  // The runner's own note of a send-back is no heading, so the wave is still found.
  fs.appendFileSync(run.log, '\nGroup 1 sent back for: the queue is full\n');
  const { code, report, stderr } = groupDone(run, '1', 'Group 1 notes.');
  assert.equal(code, 0, stderr);
  assert.equal(report.groups[0].wave, 1);
  assert.ok(read(run.plan).includes(`- [x] 1.1 Write the parser tests\n  - the queue is full: refused\n${line}\n- [x] 1.2`));
  assert.equal(progress(run).groups[0].state, 'done');
});

test('group-done: several groups of one wave, returned one at a time, leave the siblings running', t => {
  const run = planned(t);
  waveStart(run, 1, '1,3');
  const first = groupDone(run, '1', 'Group 1 notes.');
  assert.equal(first.code, 0, first.stderr);
  assert.deepEqual(progress(run).groups.map(group => group.state), ['done', 'to_run', 'running']);
  assert.equal(progress(run).running_wave, 1);
  groupDone(run, '3', 'Group 3 notes.');
  assert.deepEqual(progress(run).groups.map(group => group.state), ['done', 'to_run', 'done']);
  assert.equal(progress(run).running_wave, null);
});

test('group-done: several groups of one wave in one call, each under its own heading', t => {
  const run = planned(t);
  waveStart(run, 2, '1,3');
  const { code, report, stderr } = groupDone(run, '3,1', '## Group 1\n**Tests**: 4 passed\n\n## Group 3\n**Tests**: 1 passed\n');
  assert.equal(code, 0, stderr);
  assert.deepEqual(report.groups.map(group => [group.group, group.wave, group.logged]), [[3, 2, true], [1, 2, true]]);
  const log = read(run.log);
  assert.match(log, /Group 3 Complete \(wave 2\)\n\n\*\*Tests\*\*: 1 passed\n/);
  assert.match(log, /Group 1 Complete \(wave 2\)\n\n\*\*Tests\*\*: 4 passed\n/);
  assert.equal(progress(run).groups_done, 2);
  assert.equal(progress(run).current_wave, 2);
});

test('group-done: a group sent back and run again in a later wave is logged again under that wave', t => {
  const run = planned(t);
  waveStart(run, 1, '1');
  groupDone(run, '1', 'First attempt.');
  fs.writeFileSync(run.plan, read(run.plan).replace(/- \[x\] 1\./g, '- [ ] 1.'));
  fs.appendFileSync(run.log, '\n## 2026-01-05T10:00:00Z - Group 1 Reverted (wave 1): the parser broke the build\n');
  waveStart(run, 2, '1');
  const again = groupDone(run, '1', 'Second attempt.');
  assert.deepEqual(again.report.groups, [{ group: 1, wave: 2, marked: 2, logged: true, standards: null }]);
  assert.match(read(run.log), /Group 1 Complete \(wave 2\)\n\nSecond attempt\.\n$/);
});

test('group-done: refusals write nothing — unknown group, no wave start, entry that does not match', t => {
  const run = planned(t);
  const noWave = groupDone(run, '1', 'Done.');
  assert.equal(noWave.code, 1);
  assert.match(noWave.stderr, /^group-done-no-wave: .*Group 1/m);
  assert.ok(fs.existsSync(run.entry), 'a refusal keeps the entry file');

  waveStart(run, 1, '1,3');
  const plan = read(run.plan);
  const log = read(run.log);
  const cases = [
    ['4', 'Done.', /^group-done-unknown-group: /m],
    ['1,3', 'One body for two groups.', /^group-done-entry-invalid: .*give each group its own part/m],
    ['1', '## Group 3\nWrong group.', /^group-done-entry-invalid: .*same groups/m],
    ['1', '## 2026-01-05T09:00:00Z - Group 1 Complete (wave 1)\nA heading of its own.', /^group-done-entry-invalid: .*heading/m],
    ['1', '   \n', /^group-done-entry-invalid: the entry is empty/m],
  ];
  for (const [groups, entry, pattern] of cases) {
    const result = groupDone(run, groups, entry);
    assert.equal(result.code, 1, entry);
    assert.match(result.stderr, pattern);
  }
  assert.equal(read(run.plan), plan);
  assert.equal(read(run.log), log);
});

test('group-done: the entry file is read from one place only', t => {
  const run = planned(t);
  waveStart(run, 1, '1');
  const elsewhere = path.join(run.dir, 'entry.md');
  fs.writeFileSync(elsewhere, 'Done.');
  const result = verb(['group-done', `--plan=${run.plan}`, '--groups=1', `--entry-file=${elsewhere}`]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /the entry file must be .*\.work-log-entry\.md/);
});

test('group-done: a log that cannot be written leaves the plan marked, says so, and the same call finishes it', t => {
  const run = planned(t);
  waveStart(run, 1, '1');
  const state = read(run.state);
  // The temp twin taken by a directory: the plan's write lands, the log's cannot.
  const blocker = `${run.log}.tmp`;
  fs.mkdirSync(blocker);
  const failed = groupDone(run, '1', 'Done.');
  assert.equal(failed.code, 1);
  assert.match(failed.stderr, /^group-done-log-unwritable: .*checkboxes for Group 1 are marked.*Run the same call again/m);
  assert.match(read(run.plan), /- \[x\] 1\.1/);
  assert.doesNotMatch(read(run.log), /Group 1 Complete/);
  assert.ok(fs.existsSync(run.entry), 'the entry file is kept for the re-run');
  assert.equal(read(run.state), state, 'a refused call writes no state');
  assert.equal(verb(['resume-check', `--state=${run.state}`]).code, 0, 'the run still resumes');

  fs.rmdirSync(blocker);
  const again = verb(['group-done', `--plan=${run.plan}`, '--groups=1', `--entry-file=${run.entry}`]);
  assert.equal(again.code, 0, again.stderr);
  assert.equal((read(run.log).match(/Group 1 Complete \(wave 1\)/g) ?? []).length, 1);
  assert.equal(progress(run).groups_done, 1);
});

test('group-done: a refused re-projection is a warning in the output and in the log, never a refusal', t => {
  const run = planned(t);
  waveStart(run, 1, '1');
  fs.writeFileSync(`${run.state}.tmp`, 'held by another writer\n');
  const { code, report, stderr } = groupDone(run, '1', 'Done.');
  assert.equal(code, 0);
  assert.equal(report.reprojected, false);
  assert.match(stderr, /^warning: reprojection-refused: state-temp-exists after Group 1;/m);
  assert.match(read(run.log), /Dashboard re-projection failed after Group 1\.\n$/);
  fs.rmSync(`${run.state}.tmp`);
});

test('group-done and wave-start: a standalone plan has nothing to re-project', t => {
  const run = planned(t, { standalone: true });
  assert.equal(waveStart(run, 1, '1').report.reprojected, 'no-run');
  const { code, report } = groupDone(run, '1', 'Done.');
  assert.equal(code, 0);
  assert.equal(report.reprojected, 'no-run');
  assert.equal(fs.existsSync(run.state), false);
});

test('group-done: the plan\'s page is drawn again in the same call, its boxes ticked, and nothing is logged of it', t => {
  const run = planned(t, { standalone: true });
  // A run whose definition declares the plan's page.
  freeze(run, { definition: path.join(FIXTURES, 'pages/plan.yml') });
  const page = path.join(path.dirname(run.plan), 'implementation-plan.html');
  fs.writeFileSync(page, '<section data-group="1" class="group todo"><li data-step="1.1" class="step todo"></li></section>\n');
  waveStart(run, 1, '1,2');
  const one = groupDone(run, '1', 'Done.');
  assert.equal(one.code, 0, one.stderr);
  assert.deepEqual(one.report.sync, { ok: true, written: true, missing_groups: [] });
  const html = read(page);
  assert.doesNotMatch(html, /data-(?:group|step)="/, 'the hand-written markers are gone');
  assert.match(html, /data-mark="done">[^<]*<\/span><span>1\.1<\/span>/, 'the step\'s box is ticked beside its label');
  assert.doesNotMatch(one.stderr, /plan-sync-missed/);
  const two = groupDone(run, '2', 'Done.');
  assert.equal(two.code, 0);
  assert.match(read(run.log), /Group 2 Complete \(wave 1\)\n\nDone\.\n$/);
});

test('resume: the verbs leave the state a hand-kept log and an empty write leave', t => {
  // The same moments, kept two ways: by the verbs, and by hand — the plan
  // ticked, the headings typed, an empty write sent — as the executor did
  // before. Resume reads the state and derives progress from the plan and the
  // log, so the two must agree on all three, the clock fields aside.
  const verbs = planned(t);
  waveStart(verbs, 1, '1,3');
  groupDone(verbs, '1', 'Done.');

  const hand = planned(t);
  fs.appendFileSync(hand.log, '\n## 2026-01-05T09:10:00Z - Wave 1 Started: Groups 1, 3\n');
  write(hand, {});
  fs.writeFileSync(hand.plan, read(hand.plan).replace(/- \[ \] 1\./g, '- [x] 1.'));
  fs.appendFileSync(hand.log, '\n## 2026-01-05T09:20:00Z - Group 1 Complete (wave 1)\n\nDone.\n');
  write(hand, {});

  // The one thing the verbs add: the group's return on the step's summary,
  // which no hand-kept log records.
  assert.deepEqual(readState(verbs).node_summaries.implementation.task_groups, [{ group: 1, wave: 1, standards_applied: null }]);
  const unclocked = run => {
    const doc = readState(run);
    delete doc.node_summaries;
    delete doc.orchestrator.updated;
    delete doc.orchestrator.created;
    for (const node of Object.values(doc.workflow.nodes)) {
      delete node.started;
      delete node.completed;
    }
    return doc;
  };
  assert.deepEqual(unclocked(verbs), unclocked(hand));
  const check = run => JSON.parse(verb(['resume-check', `--state=${run.state}`]).stdout);
  assert.deepEqual({ ...check(verbs), root: null, dashboard: null, task_path: null, next: null, step_call: null }, { ...check(hand), root: null, dashboard: null, task_path: null, next: null, step_call: null });
  // A group's `at` and a wave's `started` are the log's own stamps, clock fields too.
  const unstamped = derived => ({
    ...derived,
    groups: derived.groups.map(({ at, ...group }) => group),
    waves: derived.waves.map(({ started, ...wave }) => ({ ...wave, started: started === null ? null : 'stamp' })),
  });
  assert.deepEqual(unstamped(deriveProgress(read(verbs.plan), read(verbs.log))), unstamped(deriveProgress(read(hand.plan), read(hand.log))));
  assert.deepEqual(unstamped(progress(verbs)), unstamped(progress(hand)));
});

// ---------------------------------------------------------------------------
// the standards each group applied
// ---------------------------------------------------------------------------

const API = '.maister/docs/standards/backend/api.md';
const NAMING = '.maister/docs/standards/global/naming.md';

/** A planned run whose project holds two standards files. */
function withStandards(t, options) {
  const run = planned(t, options);
  for (const [rel, content] of Object.entries({
    [API]: '## API\n\n### Paginate list endpoints\n\nCap the page size.\n',
    [NAMING]: '## Naming\n\n### Name a file for what it holds\n\nNo process ids.\n',
  })) {
    fs.mkdirSync(path.dirname(path.join(run.root, rel)), { recursive: true });
    fs.writeFileSync(path.join(run.root, rel), content);
  }
  return run;
}

/** Write a group's report as its implementer does, its applied standards as the table's rows. */
function report(run, slug, rows) {
  const dir = path.join(path.dirname(run.plan), 'group-reports');
  fs.mkdirSync(dir, { recursive: true });
  const body = rows === 'None' ? ['None'] : ['| File | Rule | Source | How it was applied |', '|------|------|--------|--------------------|', ...rows];
  fs.writeFileSync(path.join(dir, `group-${slug}.md`), [`## Group ${slug} Execution Report`, '', '### Status: SUCCESS', '', '### Standards Applied', '', ...body, '', '### Test Results', '', 'ok', ''].join('\n'));
}

const taskGroups = (run, node = 'implementation') => readState(run).node_summaries?.[node]?.task_groups;

test('group-done: the standards a group\'s report names as applied are recorded on the step\'s summary, one item per group', t => {
  const run = withStandards(t);
  waveStart(run, 1, '1,3');
  report(run, '1', [`| ${API} | Paginate list endpoints | plan | the list endpoint caps its page |`, '| standards/global/naming.md | | discovered, step 1.2 | followed throughout |']);
  const first = groupDone(run, '1', 'Done.');
  assert.equal(first.code, 0, first.stderr);
  assert.doesNotMatch(first.stderr, /standard/);
  assert.deepEqual(first.report.groups, [{ group: 1, wave: 1, marked: 2, logged: true, standards: 2 }]);
  assert.deepEqual(taskGroups(run), [
    { group: 1, wave: 1, standards_applied: [{ file: API, rule: 'Paginate list endpoints' }, { file: NAMING, rule: null }] },
  ]);

  report(run, '3', 'None');
  const third = groupDone(run, '3', 'Done.');
  assert.deepEqual(third.report.groups.map(group => group.standards), [0]);
  waveStart(run, 2, '2');
  const second = groupDone(run, '2', 'Done.');
  assert.match(second.stderr, /^warning: standards-unread: Group 2: group-reports\/group-2\.md cannot be read, so its standards are not recorded$/m);
  assert.deepEqual(taskGroups(run), [
    { group: 1, wave: 1, standards_applied: [{ file: API, rule: 'Paginate list endpoints' }, { file: NAMING, rule: null }] },
    { group: 2, wave: 2, standards_applied: null },
    { group: 3, wave: 1, standards_applied: [] },
  ], 'in the plan\'s order: none applied is an empty list, a report that could not be read is null');
  assert.doesNotMatch(JSON.stringify(readDashboard(run)), /task_groups|standards_applied/, 'nothing of it is drawn');
});

test('group-done: a row it cannot use is a warning and the group is still recorded; a repeated call writes the same record', t => {
  const run = withStandards(t);
  waveStart(run, 1, '1');
  report(run, '1', ['| CONTRIBUTING.md | | plan | outside the docs |', `| ${API} | No such rule | plan | x |`, '| .maister/docs/standards/gone.md | | plan | x |']);
  const { code, report: result, stderr } = groupDone(run, '1', 'Done.');
  assert.equal(code, 0, stderr);
  assert.match(stderr, /^warning: standard-file-outside: Group 1: CONTRIBUTING\.md is not a path from the project root inside \.maister\/docs\/; the row is dropped$/m);
  assert.match(stderr, new RegExp(`^warning: standard-rule-unknown: Group 1: ${API.replace(/\./g, '\\.')} holds no rule headed No such rule; the file is recorded without a rule$`, 'm'));
  assert.match(stderr, /^warning: standard-file-missing: Group 1: \.maister\/docs\/standards\/gone\.md is not a file in the project; the row is dropped$/m);
  assert.equal(result.groups[0].standards, 1);
  assert.deepEqual(taskGroups(run), [{ group: 1, wave: 1, standards_applied: [{ file: API, rule: null }] }]);

  const state = read(run.state).replace(/^ {2}updated: .*$/m, '');
  groupDone(run, '1', 'Done.');
  assert.equal(read(run.state).replace(/^ {2}updated: .*$/m, ''), state);
});

test('group-done: a group that returns again replaces its item, and one sent back leaves the list at the next wave start', t => {
  const run = withStandards(t);
  waveStart(run, 1, '1,3');
  report(run, '1', [`| ${API} | Paginate list endpoints | plan | x |`]);
  report(run, '3', [`| ${NAMING} | | plan | x |`]);
  groupDone(run, '1,3', '## Group 1\nDone.\n\n## Group 3\nDone.\n');
  assert.deepEqual(taskGroups(run).map(item => item.group), [1, 3]);

  // Group 1 is undone: its checkboxes cleared, as a revert leaves them.
  fs.writeFileSync(run.plan, read(run.plan).replace(/- \[x\] 1\./g, '- [ ] 1.'));
  waveStart(run, 2, '1');
  assert.deepEqual(taskGroups(run), [{ group: 3, wave: 1, standards_applied: [{ file: NAMING, rule: null }] }]);

  report(run, '1', [`| ${NAMING} | Name a file for what it holds | plan | x |`]);
  groupDone(run, '1', 'Done again.');
  assert.deepEqual(taskGroups(run), [
    { group: 1, wave: 2, standards_applied: [{ file: NAMING, rule: 'Name a file for what it holds' }] },
    { group: 3, wave: 1, standards_applied: [{ file: NAMING, rule: null }] },
  ]);
});

test('group-done: the record is the writer\'s — the step\'s own summary write keeps it, and a list a patch sends is dropped', t => {
  const run = withStandards(t);
  waveStart(run, 1, '1');
  report(run, '1', [`| ${API} | Paginate list endpoints | plan | x |`]);
  groupDone(run, '1', 'Done.');
  const recorded = taskGroups(run);

  const sent = write(run, { node_summaries: { implementation: { headline: 'One group landed.', summary: 'Group 1.', task_groups: [{ group: 9, wave: 9, standards_applied: [] }] } } });
  assert.match(sent.stderr, /^note: ignored the supplied node_summaries\.implementation\.task_groups; the writer records it from each group return, so no patch sets it$/m);
  const summary = readState(run).node_summaries.implementation;
  assert.deepEqual(summary.task_groups, recorded);
  assert.equal(summary.headline, 'One group landed.');
});

test('group-done: a group id that is no whole number is recorded as written, from the report its slug names', t => {
  const run = withStandards(t);
  fs.writeFileSync(run.plan, PLAN.replace('### Task Group 2: Writer', '### Task Group M.1: Writer').replace(/- \[( |~)\] 2\./g, '- [$1] M.1.'));
  waveStart(run, 1, 'M.1');
  report(run, 'm-1', [`| ${API} | Paginate list endpoints | plan | x |`]);
  const { code, report: result, stderr } = groupDone(run, 'M.1', 'Done.');
  assert.equal(code, 0, stderr);
  assert.equal(result.groups[0].standards, 1);
  assert.deepEqual(taskGroups(run), [{ group: 'M.1', wave: 1, standards_applied: [{ file: API, rule: 'Paginate list endpoints' }] }]);
});

test('group-done: the step that runs the plan is found under any name, and a run with none says so', t => {
  const named = withStandards(t, { standalone: true });
  freeze(named, { definition: path.join(FIXTURES, 'definitions/standards-applied.yml') });
  waveStart(named, 1, '1');
  report(named, '1', [`| ${API} | Paginate list endpoints | plan | x |`]);
  const done = groupDone(named, '1', 'Done.');
  assert.equal(done.code, 0, done.stderr);
  assert.deepEqual(taskGroups(named, 'build'), [{ group: 1, wave: 1, standards_applied: [{ file: API, rule: 'Paginate list endpoints' }] }]);
  assert.deepEqual(readState(named).node_summaries.build.artifacts, [{ path: 'implementation/group-reports/group-1.md', label: 'Group 1 report', html: null }],
    'a project\'s own step that runs the plan lists the report too');

  const none = withStandards(t, { standalone: true });
  freeze(none, { definition: path.join(FIXTURES, 'definitions/optional-step.yml') });
  waveStart(none, 1, '1');
  report(none, '1', [`| ${API} | Paginate list endpoints | plan | x |`]);
  const unrecorded = groupDone(none, '1', 'Done.');
  assert.equal(unrecorded.code, 0, unrecorded.stderr);
  assert.match(unrecorded.stderr, /^warning: standards-unrecorded: the run names no step that runs the plan, so the groups' standards are not recorded$/m);
  assert.equal(Object.hasOwn(readState(none), 'node_summaries'), false);
});

test('group-done: a plan with no run reads no report and records nothing', t => {
  const run = withStandards(t, { standalone: true });
  waveStart(run, 1, '1');
  report(run, '1', ['| CONTRIBUTING.md | | plan | would be a warning in a run |']);
  const { code, report: result, stderr } = groupDone(run, '1', 'Done.');
  assert.equal(code, 0, stderr);
  assert.equal(stderr, '');
  assert.deepEqual(result.groups, [{ group: 1, wave: 1, marked: 2, logged: true }], 'with no run the result is what it always was');
  assert.equal(result.reprojected, 'no-run');
});

test('group-done: a table past the cap is cut there, and the item says how many standards it holds', t => {
  const run = withStandards(t);
  waveStart(run, 1, '1');
  const rows = [];
  for (let n = 1; n <= 70; n += 1) rows.push(`| ${n % 2 ? API : NAMING} | | plan | row ${n} |`);
  report(run, '1', rows);
  const { stderr } = groupDone(run, '1', 'Done.');
  assert.match(stderr, /^warning: standards-truncated: Group 1: the Standards Applied table holds 70 rows; the first 64 are read and the other 6 dropped$/m);
  assert.deepEqual(taskGroups(run), [{ group: 1, wave: 1, standards_applied: [{ file: API, rule: null }, { file: NAMING, rule: null }], standards_kept: 2 }]);
});

// ---------------------------------------------------------------------------
// the groups' reports among the step's documents
// ---------------------------------------------------------------------------

const artifacts = (run, node = 'implementation') => readState(run).node_summaries?.[node]?.artifacts;
const paths = (run, node) => (artifacts(run, node) ?? []).map(item => (typeof item === 'string' ? item : item.path));
const reportOf = id => ({ path: `implementation/group-reports/group-${id}.md`, label: `Group ${id.toUpperCase()} report`, html: null });

/** A planned run whose first step runs the plan, and the gate after it can send it back. */
function building(t) {
  const run = withStandards(t, { standalone: true });
  freeze(run, { definition: path.join(FIXTURES, 'definitions/implementation-revise.yml') });
  return run;
}

test('group-done: each done group\'s report is listed among the step\'s documents, once, and the closing write keeps them', t => {
  const run = building(t);
  waveStart(run, 1, '1,3');
  report(run, '1', 'None');
  groupDone(run, '1', 'Done.');
  assert.deepEqual(artifacts(run), [reportOf('1')]);

  report(run, '3', 'None');
  groupDone(run, '3', 'Done.');
  assert.deepEqual(artifacts(run), [reportOf('1'), reportOf('3')], 'in the plan\'s order');

  // A group that returns with no report has nothing to list.
  waveStart(run, 2, '2');
  groupDone(run, '2', 'Done.');
  assert.deepEqual(artifacts(run), [reportOf('1'), reportOf('3')]);

  // A repeated call writes the same record.
  const state = read(run.state).replace(/^ {2}updated: .*$/m, '');
  groupDone(run, '2', 'Done.');
  assert.equal(read(run.state).replace(/^ {2}updated: .*$/m, ''), state);

  // The session's closing write lists what it wrote; the reports stay, and one
  // it names again takes its form in place rather than a second entry.
  fs.writeFileSync(path.join(run.dir, 'implementation/test-suite-results.md'), '# Suite\n');
  const closing = write(run, {
    nodes: { implementation: { status: 'completed' } },
    node_summaries: {
      implementation: {
        headline: 'Three groups landed.',
        summary: 'Groups 1 to 3.',
        artifacts: [
          { path: 'implementation/work-log.md', role: 'log' },
          { path: 'implementation/test-suite-results.md', role: 'evidence' },
          { path: 'implementation/group-reports/group-1.md', label: 'Parser report', role: 'evidence' },
        ],
      },
    },
  });
  assert.equal(closing.code, 0, closing.stderr);
  assert.deepEqual(paths(run), [
    'implementation/group-reports/group-1.md',
    'implementation/group-reports/group-3.md',
    'implementation/work-log.md',
    'implementation/test-suite-results.md',
  ]);
  assert.equal(artifacts(run)[0].label, 'Parser report');
  const listed = readDashboard(run).phases.find(phase => phase.id === 'implementation').artifacts.map(item => item.path);
  assert.ok(listed.includes('implementation/group-reports/group-3.md'), 'the dashboard lists them');
});

test('group-done: after a revise adds a group, the earlier groups\' reports and the added one are all listed, each once', t => {
  const run = building(t);
  waveStart(run, 1, '1,3');
  report(run, '1', 'None');
  report(run, '3', 'None');
  groupDone(run, '1,3', '## Group 1\nDone.\n\n## Group 3\nDone.\n');
  waveStart(run, 2, '2');
  report(run, '2', 'None');
  groupDone(run, '2', 'Done.');
  const close = () => write(run, {
    nodes: { implementation: { status: 'completed' } },
    node_summaries: { implementation: { headline: 'Groups landed.', summary: 'Done.', artifacts: [{ path: 'implementation/work-log.md', role: 'log' }] } },
  });
  assert.equal(close().code, 0);

  const revised = verb(['gate-revise', `--state=${run.state}`, '--node=implementation-approval', '--option=revise-implementation'], { note: 'Add a revision group' });
  assert.equal(revised.code, 0, revised.stderr);
  assert.equal(readState(run).workflow.nodes.implementation.status, 'pending');

  fs.appendFileSync(run.plan, '\n### Task Group R1: Revision\n\n- [ ] R1.1 Apply the note\n');
  waveStart(run, 3, 'R1');
  report(run, 'r1', 'None');
  groupDone(run, 'R1', 'Done.');
  const again = close();
  assert.equal(again.code, 0, again.stderr);
  assert.deepEqual(paths(run), [
    'implementation/group-reports/group-1.md',
    'implementation/group-reports/group-3.md',
    'implementation/group-reports/group-2.md',
    'implementation/work-log.md',
    'implementation/group-reports/group-r1.md',
  ]);
  assert.deepEqual(artifacts(run).find(item => item.path.endsWith('group-r1.md')), reportOf('r1'));
});

test('group-done: a resumed run lists every done group\'s report it is missing, and drops one whose file is gone', t => {
  const run = withStandards(t);
  waveStart(run, 1, '1,3');
  report(run, '1', 'None');
  report(run, '3', 'None');
  groupDone(run, '1,3', '## Group 1\nDone.\n\n## Group 3\nDone.\n');
  // A summary that lists none of them, as a run recorded before the engine listed them holds.
  write(run, { node_summaries: { implementation: { artifacts: null } } });
  assert.equal(artifacts(run) ?? null, null);

  waveStart(run, 2, '2');
  assert.deepEqual(artifacts(run), [reportOf('1'), reportOf('3')], 'the next wave start lists them');

  fs.rmSync(path.join(run.dir, 'implementation/group-reports/group-3.md'));
  report(run, '2', 'None');
  groupDone(run, '2', 'Done.');
  assert.deepEqual(artifacts(run), [reportOf('1'), reportOf('2')], 'a report whose file is gone leaves the list');

  // Gone with nothing to add: the same call drops it too.
  fs.rmSync(path.join(run.dir, 'implementation/group-reports/group-1.md'));
  groupDone(run, '2', 'Done.');
  assert.deepEqual(artifacts(run), [reportOf('2')]);
});

test('group-done: every built-in workflow that runs a plan lists the reports on its own step', t => {
  for (const [name, node] of [['development', 'implementation'], ['performance', 'implementation'], ['migration', 'execution']]) {
    const run = withStandards(t, { standalone: true });
    freeze(run, { definition: path.join(ENGINE_DIR, 'workflows', `${name}.yml`), inputs: { task_description: 'Add a helper' } });
    waveStart(run, 1, '1');
    report(run, '1', 'None');
    const done = groupDone(run, '1', 'Done.');
    assert.equal(done.code, 0, `${name}: ${done.stderr}`);
    assert.deepEqual(artifacts(run, node), [reportOf('1')], name);
  }
});
