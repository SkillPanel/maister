import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { artifactOf, decisionOf, deriveProgress, issueOf, render } from '../../plugins/maister/skills/workflow-engine/scripts/lib/dashboard.mjs';
import { FIXTURES, freeze, legacyMirror, readDashboard, readState, scratch, write } from '../helpers.mjs';

// ---------------------------------------------------------------------------
// the projection, through write-state
// ---------------------------------------------------------------------------

test('every state write republishes dashboard-data.js beside the state', t => {
  const run = scratch(t);
  freeze(run);
  const data = readDashboard(run);
  assert.equal(data.task.title, 'Sample run');
  assert.equal(data.task.type, 'development');
  assert.equal(data.task.current_activity, null);
  assert.deepEqual(data.phases.map(phase => phase.id), ['analysis', 'approval', 'implementation', 'research']);
  assert.deepEqual(data.phases.map(phase => phase.icon_hint), ['analysis', 'spec', 'code', 'analysis']);
  assert.deepEqual(data.verification, { status: null, suite_run: null, suite_rule: null, suite_search: null, issues: [], fixes: [], reverify_count: 0 });
});

test('the type is read from a task path recorded with either separator', t => {
  for (const taskPath of ['.maister/tasks/research/2026-01-05-sample', '.maister\\tasks\\research\\2026-01-05-sample']) {
    // The freeze records the run's own folder; a later write of the path is
    // taken as sent, so the backslash spelling reaches the projection too.
    const run = scratch(t, { type: 'research' });
    freeze(run);
    write(run, { orchestrator: { task_path: taskPath } });
    const data = readDashboard(run);
    assert.equal(data.task.type, 'research', taskPath);
    assert.equal(data.task.path, taskPath);
  }
});

test('a phase is named by its title, else by its id made readable; the id stays the id', t => {
  const run = scratch(t);
  freeze(run);
  const phases = readDashboard(run).phases;
  assert.deepEqual(phases.map(phase => phase.id), ['analysis', 'approval', 'implementation', 'research']);
  assert.deepEqual(phases.map(phase => phase.name), ['Scope analysis', 'Approve the scope', 'Implementation', 'Research']);
});

test('an overlay titles the node it adds and retitles the base; the run\'s profile has the last word', t => {
  const overlay = path.join(FIXTURES, 'definitions/sample.overlay.yml');
  for (const [profile, review] of [[null, 'Peer review'], ['quick', 'Quick review']]) {
    const run = scratch(t);
    freeze(run, { overlays: [overlay], profile });
    const names = Object.fromEntries(readDashboard(run).phases.map(phase => [phase.id, phase.name]));
    assert.equal(names.analysis, 'Impact analysis');
    assert.equal(names.review, review);
    assert.equal(names.implementation, 'Implementation');
  }
});

test('node statuses are mirrored onto the shorter phase vocabulary', t => {
  const run = scratch(t);
  freeze(run);
  write(run, {
    nodes: {
      analysis: { status: 'completed' },
      approval: { status: 'skipped' },
      implementation: { status: 'running' },
      research: { status: 'waiting' },
    },
  });
  const phases = readDashboard(run).phases;
  assert.deepEqual(phases.map(phase => phase.status), ['completed', 'skipped', 'in_progress', 'in_progress']);
});

test('summary lists are normalized: artifacts to objects, gate answers to decisions, junk dropped', t => {
  const run = scratch(t);
  freeze(run);
  write(run, {
    node_summaries: {
      analysis: {
        status: 'completed',
        summary: 'Scoped the change.',
        decisions: ['keep the parser', { option: 'continue', answered_by: 'marek', at: '2026-01-05T09:05:00Z' }, 42],
        risks: ['the writer is untested on Windows'],
        artifacts: ['analysis/report.md', { path: 'analysis/notes.md', label: 'Notes', html: null }, 7],
      },
    },
  });
  const analysis = readDashboard(run).phases[0];
  assert.equal(analysis.summary, 'Scoped the change.');
  assert.deepEqual(analysis.decisions, [
    { decision: 'keep the parser', by: 'run' },
    // A terminal run's dashboard names nobody: the chip reads "You".
    { decision: 'Continue', by: 'operator', option: 'continue', at: '2026-01-05T09:05:00Z', via: 'terminal' },
  ]);
  assert.deepEqual(analysis.risks, [{ risk: 'the writer is untested on Windows', tag: 'open', change: null }]);
  assert.deepEqual(analysis.artifacts, [
    { path: 'analysis/report.md', label: null, html: null, role: null },
    { path: 'analysis/notes.md', label: 'Notes', html: null },
  ]);
});

test('what a node fixed without asking projects apart from its decisions, and only when it fixed something', t => {
  const run = scratch(t);
  freeze(run);
  write(run, {
    node_summaries: {
      analysis: {
        status: 'completed',
        summary: 'Scoped the change.',
        fixes_applied: [{ finding: 'The parser dropped a trailing comma', change: 'Kept the comma' }, 'released the lock'],
        decisions: [{ decision: 'keep the parser', by: 'run' }],
      },
    },
  });
  const [analysis, next] = readDashboard(run).phases;
  assert.deepEqual(analysis.fixes, [
    { finding: 'The parser dropped a trailing comma', change: 'Kept the comma' },
    { finding: null, change: 'released the lock' },
  ]);
  assert.deepEqual(analysis.decisions, [{ decision: 'keep the parser', by: 'run' }]);
  assert.equal(Object.hasOwn(next, 'fixes'), false, 'a phase that fixed nothing carries no fixes key');
});

test('a phase card reads its node summary alone', t => {
  const run = scratch(t);
  freeze(run);
  write(run, {
    context: { risk_level: 'low' },
    node_summaries: {
      analysis: { summary: 'Scoped on the node.', decisions: [], risks: ['node risk'], artifacts: [] },
    },
  });
  // The mirror an older run carries, with every field filled where the node's is empty.
  legacyMirror(run, [
    '    analysis:',
    '      summary: Scoped on the phase.',
    '      decisions:',
    '        - keep the parser',
    '      risks:',
    '        - phase risk',
    '      artifacts:',
    '        - analysis/report.md',
  ]);
  write(run, {});
  const analysis = readDashboard(run).phases.find(phase => phase.id === 'analysis');
  assert.equal(analysis.summary, 'Scoped on the node.');
  assert.deepEqual(analysis.decisions, []);
  assert.deepEqual(analysis.risks, [{ risk: 'node risk', tag: 'open', change: null }]);
  assert.deepEqual(analysis.artifacts, []);
});

test('verification issues are normalized to objects; a bare count is dropped', t => {
  const run = scratch(t);
  freeze(run);
  write(run, {
    verification_context: {
      last_status: 'passed_with_issues',
      issues_found: ['critical: the lock is never released', 'e2e minor: the focus ring', { severity: 'low', description: 'kept' }, 9],
      fixes_applied: ['released the lock'],
      reverify_count: 1,
    },
  });
  assert.deepEqual(readDashboard(run).verification, {
    status: 'passed_with_issues',
    suite_run: null,
    suite_rule: null, suite_search: null,
    issues: [
      { severity: 'critical', description: 'the lock is never released' },
      { severity: 'info', description: 'e2e minor: the focus ring' },
      { severity: 'low', description: 'kept' },
    ],
    fixes: ['released the lock'],
    reverify_count: 1,
  });
});

test('the executor phase carries progress derived from the plan and the work log', t => {
  const run = scratch(t, { fixture: 'plan' });
  freeze(run);
  const phases = readDashboard(run).phases;
  const implementation = phases.find(phase => phase.id === 'implementation');
  assert.deepEqual(implementation.progress, {
    groups_done: 2,
    groups_total: 3,
    current_wave: 2,
    skipped: ['Group 2 — no fixture for the Windows path yet'],
    reverted: [],
    running_wave: null,
    groups: [
      { group: 1, state: 'done', at: '2026-01-05 10:00' },
      { group: 2, state: 'skipped', at: '2026-01-05 11:30' },
      { group: 11, state: 'to_run', at: null },
    ],
    // The additions: no wave started is in this log, so the one group left is planned, alone
    // since it has no file list.
    waves_total: 1,
    waves: [{ wave: 1, started: null, groups: [11] }],
  });
  for (const phase of phases.filter(phase => phase.id !== 'implementation')) {
    assert.equal(Object.hasOwn(phase, 'progress'), false, `${phase.id} carries no progress key`);
  }
});

test('html_output: false writes no dashboard file, and removes one a previous write left', t => {
  const run = scratch(t);
  freeze(run);
  const file = path.join(run.dir, 'dashboard-data.js');
  assert.ok(fs.existsSync(file));
  const off = write(run, { orchestrator: { options: { html_output: false } } });
  assert.equal(fs.existsSync(file), false);
  assert.match(off.stdout, /^dashboard-data\.js$/m, 'the removal is reported among the changed paths');
  write(run, { nodes: { analysis: { status: 'running' } } });
  assert.equal(fs.existsSync(file), false);
});

test('html_output: false from the freeze on never publishes a dashboard', t => {
  const run = scratch(t);
  freeze(run, { orchestrator: { options: { html_output: false } } });
  assert.equal(readDashboard(run), null);
});

// ---------------------------------------------------------------------------
// the normalizers the projection is built from
// ---------------------------------------------------------------------------

test('issueOf: a severity prefix is read only when it names a severity', () => {
  assert.deepEqual(issueOf('HIGH: slow query'), { severity: 'high', description: 'slow query' });
  assert.deepEqual(issueOf('note: not a severity'), { severity: 'info', description: 'note: not a severity' });
  assert.deepEqual(issueOf('no prefix at all'), { severity: 'info', description: 'no prefix at all' });
  const object = { severity: 'odd', description: 'passes through' };
  assert.equal(issueOf(object), object);
  for (const junk of [9, true, null, ['a']]) assert.equal(issueOf(junk), null);
});

test('issueOf: the issue-id shapes verification writes carry their severity', () => {
  assert.deepEqual(issueOf('W3 no files allow-list in package.json (deferred by operator)'),
    { id: 'W3', severity: 'warning', description: 'no files allow-list in package.json (deferred by operator)' });
  assert.deepEqual(
    issueOf('W5 warning (fixable, pre-existing, accepted by operator): fromEnv walks inherited keys — src/env.js:8-13'),
    { id: 'W5', severity: 'warning', description: 'fromEnv walks inherited keys — src/env.js:8-13 (fixable, pre-existing, accepted by operator)' });
  assert.deepEqual(issueOf('I10 info: literal source flattens a Map target'),
    { id: 'I10', severity: 'info', description: 'literal source flattens a Map target' });
  assert.deepEqual(issueOf('C2 the lock is never released'),
    { id: 'C2', severity: 'critical', description: 'the lock is never released' });
  assert.deepEqual(issueOf('M1 a medium-looking id names no severity'),
    { id: 'M1', severity: 'info', description: 'a medium-looking id names no severity' });
  assert.deepEqual(issueOf('CHANGELOG.md not in tarball — operator call, left as-is'),
    { severity: 'info', description: 'CHANGELOG.md not in tarball — operator call, left as-is' });
});

test('artifactOf: a string is a path, an object passes, anything else is dropped', () => {
  assert.deepEqual(artifactOf('a/b.md'), { path: 'a/b.md', label: null, html: null, role: null });
  const object = { path: 'x.md', label: 'X' };
  assert.equal(artifactOf(object), object);
  for (const junk of [1, false, null, ['a/b.md']]) assert.equal(artifactOf(junk), null);
});

test('decisionOf: every shape a run wrote reads as {decision, by}; a gate answer by its label', () => {
  assert.deepEqual(decisionOf('plain'), { decision: 'plain', by: 'run' });
  assert.deepEqual(decisionOf({ decision: 'd', rationale: 'r' }), { decision: 'd', rationale: 'r', by: 'run' });
  assert.deepEqual(decisionOf({ question: 'q', answer: 'a' }),
    { question: 'q', answer: 'a', decision: 'a', by: 'operator', as_recommended: null });
  assert.deepEqual(decisionOf({ option: 'stop-here', answered_by: 'op', at: 't' }),
    { option: 'stop-here', answered_by: 'op', at: 't', decision: 'Stop here', by: 'operator' });
  assert.deepEqual(decisionOf({ option: 'stop-here' }, option => `Label of ${option}`),
    { option: 'stop-here', decision: 'Label of stop-here', by: 'operator' });
  for (const junk of [{ note: 'n' }, 3, null]) assert.equal(decisionOf(junk), null);
});

test('deriveProgress: counts groups, not the sections that close them', () => {
  const plan = fs.readFileSync(path.join(FIXTURES, 'runs/plan/implementation/implementation-plan.md'), 'utf8');
  const progress = deriveProgress(plan, '');
  assert.equal(progress.groups_total, 3);
  assert.equal(progress.groups_done, 2);
  assert.equal(progress.current_wave, null, 'an empty log has no wave, and that is not doubt');
});

test('deriveProgress: plan-side doubt yields null rather than a guess', () => {
  assert.equal(deriveProgress('# no groups here\n', ''), null);
  assert.equal(deriveProgress('### Task Group 1: Empty\n\nprose only\n', ''), null);
});

test('deriveProgress: a reverted group is labelled with its reason', () => {
  const plan = '### Task Group 4: Schema\n\n- [ ] 4.1 migrate\n';
  const log = '## 2026-01-05 15:10 - Group 4 Reverted (wave 3): migration left the schema half-applied\n';
  assert.deepEqual(deriveProgress(plan, log), {
    groups_done: 0,
    groups_total: 1,
    current_wave: 3,
    skipped: [],
    reverted: ['Group 4 — migration left the schema half-applied'],
    running_wave: null,
    groups: [{ group: 4, state: 'reverted', at: '2026-01-05 15:10' }],
    waves_total: 1,
    waves: [{ wave: 1, started: null, groups: [4] }],
  });
});

test('deriveProgress: the last wave started runs until its groups finish or revert', () => {
  const plan = ['### Task Group 1: A', '', '- [x] 1.1 a', '', '### Task Group 2: B', '', '- [ ] 2.1 b', '',
    '### Task Group 3: C', '', '- [ ] 3.1 c', '', '### Task Group 4: D', '', '- [ ] 4.1 d', ''].join('\n');
  const start = '## 2026-01-05 10:00 - wave 2 started: Groups 1, 2 and 3\n';
  const progress = deriveProgress(plan, start);
  assert.equal(progress.running_wave, 2);
  assert.deepEqual(progress.groups.map(group => group.state), ['done', 'running', 'running', 'to_run']);

  const reverted = deriveProgress(plan, `${start}## 2026-01-05 10:40 - Group 3 Reverted (wave 2): tests hung\n`);
  assert.deepEqual(reverted.groups.map(group => group.state), ['done', 'running', 'reverted', 'to_run']);

  const older = deriveProgress(plan, `## … - Wave 1 Started: Group 4\n${start}`);
  assert.equal(older.groups[3].state, 'to_run', 'only the last wave started is running');
});

test('deriveProgress: waves run come from the log and waves still to run from the plan, a group sent back in both, each group stamped by the heading that last set it', () => {
  const group = (id, deps, files, mark = ' ') => [`### Task Group ${id}: G${id}`, `**Dependencies:** ${deps}`, `**Files to Modify:** ${files}`, '', `- [${mark}] ${id}.1 step`, ''];
  const plan = [
    ...group(1, 'None', 'a.mjs', 'x'), ...group(2, '1', 'b.mjs'), ...group(3, '1', 'c.mjs'), ...group(4, '2, 3', 'd.mjs'),
  ].join('\n');
  const log = [
    '## 2026-01-05T09:00:00Z - Wave 1 Started: Group 1',
    '## 2026-01-05T09:20:00Z - Group 1 Complete (wave 1)',
    '## 2026-01-05T09:21:00Z - Wave 2 Started: Groups 2, 3',
    '## 2026-01-05T09:40:00Z - Group 3 Reverted (wave 2): tests hung',
    '',
  ].join('\n');
  const progress = deriveProgress(plan, log);
  // Every earlier key as before.
  assert.equal(progress.groups_done, 1);
  assert.equal(progress.running_wave, 2);
  assert.deepEqual(progress.reverted, ['Group 3 — tests hung']);
  assert.deepEqual(progress.groups, [
    { group: 1, state: 'done', at: '2026-01-05T09:20:00Z' },
    { group: 2, state: 'running', at: '2026-01-05T09:21:00Z' },
    { group: 3, state: 'reverted', at: '2026-01-05T09:40:00Z' },
    { group: 4, state: 'to_run', at: null },
  ]);
  assert.deepEqual(progress.waves, [
    { wave: 1, started: '2026-01-05T09:00:00Z', groups: [1] },
    { wave: 2, started: '2026-01-05T09:21:00Z', groups: [2, 3] },
    { wave: 3, started: null, groups: [3] },
    { wave: 4, started: null, groups: [4] },
  ]);
  assert.equal(progress.waves_total, 4);
  // In sequence, the same groups still to run go one by one, which here is already the case.
  assert.equal(deriveProgress(plan, log, { sequential: true }).waves_total, 4);
  assert.equal(deriveProgress(plan.replace('**Dependencies:** 2, 3', '**Dependencies:** 2'), log).waves_total, 3, 'a group no longer waiting for the one sent back joins it');
});

// ---------------------------------------------------------------------------
// nodes an overlay added
// ---------------------------------------------------------------------------

/** An overlay over the sample, written to a scratch directory removed when the test ends. */
function sampleOverlay(t, lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-overlay-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'sample.overlay.yml');
  fs.writeFileSync(file, `${['extends: sample.yml', ...lines].join('\n')}\n`);
  return file;
}

test('a node an overlay added gets its declared artifact registered on completion, and its icon', t => {
  const overlay = sampleOverlay(t, [
    'display:',
    '  icons:',
    '    check: verify',
    'add:',
    '  check:',
    '    uses: skill:implementation-verifier',
    '    needs: [analysis]',
    '    before: [approval]',
    '    outputs:',
    '      artifacts:',
    '        report: check/report.md',
  ]);
  const run = scratch(t);
  freeze(run, { overlays: [overlay] });
  fs.mkdirSync(path.join(run.dir, 'check'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, 'check/report.md'), '# Check\n');
  write(run, { nodes: { analysis: { status: 'completed' }, check: { status: 'completed' } }, node_summaries: { check: { summary: 'Checked.' } } });
  const expected = [{ path: 'check/report.md', label: null, html: null }];
  assert.deepEqual(readState(run).node_summaries.check.artifacts, expected);
  const phase = readDashboard(run).phases.find(entry => entry.id === 'check');
  assert.equal(phase.icon_hint, 'verify');
  assert.deepEqual(phase.artifacts, expected);
});

test('an executor node an overlay added in place of the base\'s carries the plan progress', t => {
  const overlay = sampleOverlay(t, [
    'disable: [implementation]',
    'add:',
    '  build:',
    '    uses: skill:implementation-plan-executor',
    '    needs: [approval]',
    '    before: [research]',
  ]);
  const run = scratch(t, { fixture: 'plan' });
  freeze(run, { overlays: [overlay] });
  const phases = readDashboard(run).phases;
  assert.equal(phases.find(phase => phase.id === 'build').progress?.groups_total, 3);
  assert.ok(phases.every(phase => phase.id === 'build' || !Object.hasOwn(phase, 'progress')));
});

// ---------------------------------------------------------------------------
// a sanctioned absence reads "not produced", with its reason
// ---------------------------------------------------------------------------

test('a sanctioned absence projects as an additive phase field carrying the declared path and the reason', t => {
  const run = scratch(t);
  freeze(run);
  write(run, {
    nodes: { analysis: { status: 'completed' } },
    node_summaries: { analysis: { summary: 'Nothing to analyse.', absent: { report: 'the ticket names no code' } } },
  });
  const phases = readDashboard(run).phases;
  const analysis = phases.find(phase => phase.id === 'analysis');
  assert.deepEqual(analysis.absent, [{ artifact: 'report', path: 'analysis/report.md', reason: 'the ticket names no code' }]);
  assert.deepEqual(analysis.artifacts, [], 'an absence is never listed as an artifact');
  assert.ok(phases.every(phase => phase.id === 'analysis' || !Object.hasOwn(phase, 'absent')), 'a phase with no absence carries no key');
});

test('a sub-run node\'s absence names the path in its child\'s directory, as its artifacts are registered', t => {
  const run = scratch(t, { type: 'closing', name: '2026-01-05-closing' });
  freeze(run, { definition: path.join(FIXTURES, 'definitions/closing.yml') });
  const child = '.maister/tasks/closing-child/2026-01-05-child';
  write(run, {
    nodes: {
      intake: { status: 'completed', values: { needs_review: false } },
      review: { status: 'skipped' },
      'deep-dive': { status: 'skipped' },
      audit: { status: 'completed', values: { task_path: child, run_id: '2026-01-05-child' } },
    },
    node_summaries: { audit: { summary: 'The child skipped its scan.', absent: { findings: 'the child skipped the node that writes it' } } },
  });
  const audit = readDashboard(run).phases.find(phase => phase.id === 'audit');
  assert.deepEqual(audit.absent, [{
    artifact: 'findings',
    path: '../../closing-child/2026-01-05-child/analysis/findings.md',
    reason: 'the child skipped the node that writes it',
  }]);
});

test('with the definition gone the absence keeps its reason and carries no path', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-definition-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const definition = path.join(dir, 'sample.yml');
  for (const file of ['sample.yml', 'sample.md']) fs.copyFileSync(path.join(FIXTURES, 'definitions', file), path.join(dir, file));
  const run = scratch(t);
  freeze(run, { definition });
  for (const file of ['sample.yml', 'sample.md']) fs.rmSync(path.join(dir, file));
  write(run, {
    nodes: { analysis: { status: 'completed' } },
    node_summaries: { analysis: { absent: { report: 'the ticket names no code' } } },
  });
  const analysis = readDashboard(run).phases.find(phase => phase.id === 'analysis');
  assert.deepEqual(analysis.absent, [{ artifact: 'report', path: null, reason: 'the ticket names no code' }]);
});

// ---------------------------------------------------------------------------
// held and approved choices, through the pure render
// ---------------------------------------------------------------------------

const NOW = '2026-01-05T09:00:00Z';

/** A held choice the run made on `analysis`, classed `approve`. */
const held = (extra = {}) => ({
  decision: 'q-scope: keep the parser', by: 'run', question_id: 'q-scope',
  triage: { class: 'approve', held: true }, ...extra,
});

/** A driver that names the people who answered. */
const COCKPIT = { kind: 'cockpit' };

/** The approval a checkpoint's continue records for it. */
const approval = (extra = {}) => ({
  decision: 'q-scope: keep the parser', by: 'operator', node: 'analysis', question_id: 'q-scope',
  triage: { class: 'approve' }, ...extra,
});

/** The projected decisions of each phase, keyed by node id; `driver` is the run's, none by default. */
function decisionsByNode(summaries, { classes = true, driver = null } = {}) {
  const orchestrator = { ...(classes ? { classes_questions: true } : {}), ...(driver ? { driver } : {}) };
  const state = {
    ...(Object.keys(orchestrator).length ? { orchestrator } : {}),
    workflow: { nodes: { analysis: { status: 'completed' }, checkpoint: { status: 'completed' } } },
    node_summaries: summaries,
  };
  const text = render({ state }, { now: NOW });
  const data = JSON.parse(text.slice('window.MAISTER_DATA = '.length, -2));
  return { text, byNode: Object.fromEntries(data.phases.map(phase => [phase.id, phase.decisions])) };
}

test('a held choice an approval matches anywhere in the run is marked approved by its approver', () => {
  const { byNode } = decisionsByNode({
    analysis: { decisions: [held()] },
    checkpoint: { decisions: [{ option: 'continue', answered_by: 'marek' }, approval({ answered_by: 'marek' })] },
  }, { driver: COCKPIT });
  assert.deepEqual(byNode.analysis[0].approved, { by: 'marek' });
  assert.equal(Object.hasOwn(byNode.checkpoint[1], 'approved'), false, 'the approval item itself gains nothing');
});

test('a relayed approval names the person it came from beside the operator who recorded it', () => {
  const { byNode } = decisionsByNode({
    analysis: { decisions: [held(), { decision: 'Kept the parser', by: 'operator', answered_by: 'marek', on_behalf_of: 'lee' }] },
    checkpoint: { decisions: [{ option: 'continue', answered_by: 'marek', on_behalf_of: 'lee' }, approval({ answered_by: 'marek', on_behalf_of: 'lee' })] },
  }, { driver: COCKPIT });
  assert.deepEqual(byNode.analysis[0].approved, { by: 'marek', on_behalf_of: 'lee' });
  assert.equal(byNode.analysis[1].on_behalf_of, 'lee', 'a projected answer keeps on_behalf_of for the viewer');
});

test('a projected name recorded with an @ before it is shown without it', () => {
  const { byNode } = decisionsByNode({
    analysis: { decisions: [held(), { decision: 'Kept the parser', by: 'operator', answered_by: '@dana', on_behalf_of: '@lee' }] },
    checkpoint: { decisions: [{ option: 'continue', answered_by: '@dana', on_behalf_of: '@lee' }, approval({ answered_by: '@dana', on_behalf_of: '@lee' })] },
  }, { driver: COCKPIT });
  assert.deepEqual(byNode.analysis[0].approved, { by: 'dana', on_behalf_of: 'lee' });
  assert.equal(byNode.analysis[1].answered_by, 'dana');
  assert.equal(byNode.analysis[1].on_behalf_of, 'lee');
});

test('a run that records no classing marks nothing approved, as it holds nothing', () => {
  const { byNode } = decisionsByNode({
    analysis: { decisions: [held()] },
    checkpoint: { decisions: [{ option: 'continue', answered_by: 'marek' }, approval({ answered_by: 'marek' })] },
  }, { classes: false });
  assert.equal(Object.hasOwn(byNode.analysis[0], 'approved'), false);
});

test('an approval with no answered_by credits the operator', () => {
  const { byNode } = decisionsByNode({
    analysis: { decisions: [held({ attempt: 2 })] },
    checkpoint: { decisions: [approval({ attempt: 2 })] },
  });
  assert.deepEqual(byNode.analysis[0].approved, { by: 'operator' });
});

test('a held choice no approval matches gains nothing', () => {
  const { byNode } = decisionsByNode({
    analysis: { decisions: [held({ attempt: 2 }), held({ question_id: 'q-other', decision: 'q-other: x' })] },
    // Same question, another attempt; another node's same question.
    checkpoint: { decisions: [approval(), approval({ node: 'checkpoint', question_id: 'q-other' })] },
  });
  for (const decision of byNode.analysis) assert.equal(Object.hasOwn(decision, 'approved'), false);
  assert.equal(byNode.analysis[0].triage.held, true, 'the held mark stays as history');
});

test('with no classed choices the projection is unchanged: every decision is decisionOf of its entry', () => {
  const entries = ['keep the parser', { decision: 'd', by: 'run' }, { option: 'continue', answered_by: 'marek' }];
  const { text, byNode } = decisionsByNode({ analysis: { decisions: entries }, checkpoint: { decisions: [] } }, { driver: COCKPIT });
  assert.deepEqual(byNode.analysis, entries.map(entry => decisionOf(entry)).map(d =>
    d.option === 'continue' ? { ...d, decision: 'Continue' } : d));
  assert.equal(text.includes('"approved"'), false);
});

test('a run answered at its terminal names nobody on its dashboard; a cockpit or dispatch run names who answered', () => {
  const summaries = {
    analysis: { decisions: [held(), { decision: 'Kept the parser', by: 'operator', question_id: 'q-keep', answered_by: 'lee', via: 'terminal', actor: { kind: 'person', id: 'lee' } },
      { decision: 'Narrow', by: 'run', question_id: 'q-host', actor: { kind: 'host', id: 'copilot' } }] },
    checkpoint: { decisions: [{ option: 'continue', answered_by: 'lee' }, approval({ answered_by: 'lee' })] },
  };
  for (const driver of [null, { kind: 'terminal' }]) {
    const { text, byNode } = decisionsByNode(summaries, { driver });
    assert.equal(text.includes('lee'), false, `no person's name in a ${driver?.kind ?? 'driverless'} run's dashboard data`);
    assert.deepEqual(byNode.analysis[0].approved, { by: 'operator' });
    const answer = byNode.analysis[1];
    for (const key of ['answered_by', 'on_behalf_of', 'actor']) assert.equal(Object.hasOwn(answer, key), false, key);
    assert.equal(answer.via, 'terminal');
    assert.deepEqual(byNode.analysis[2].actor, { kind: 'host', id: 'copilot' }, 'a host keeps its chip');
    assert.equal(Object.hasOwn(byNode.checkpoint[0], 'answered_by'), false);
  }
  for (const kind of ['cockpit', 'dispatch']) {
    const { byNode } = decisionsByNode(summaries, { driver: { kind } });
    assert.deepEqual(byNode.analysis[0].approved, { by: 'lee' }, kind);
    assert.equal(byNode.analysis[1].answered_by, 'lee', kind);
    assert.deepEqual(byNode.analysis[1].actor, { kind: 'person', id: 'lee' }, kind);
  }
});

test('a terminal run\'s recorded answered_by stays in state; only the dashboard leaves it out', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { node_summaries: { analysis: { status: 'completed', decisions: [{ option: 'continue', answered_by: 'lee', at: '2026-01-05T09:05:00Z' }] } } });
  assert.equal(readState(run).node_summaries.analysis.decisions[0].answered_by, 'lee');
  assert.equal(fs.readFileSync(path.join(run.dir, 'dashboard-data.js'), 'utf8').includes('lee'), false);
});

test('a node recorded skipped with no summary projects with skip_reason null', t => {
  const run = scratch(t);
  freeze(run, { definition: path.join(FIXTURES, 'definitions/revise.yml') });
  write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Drafted the guide.' } } });
  write(run, { nodes: { figures: { status: 'skipped' } } });
  assert.equal(Object.hasOwn(readState(run).node_summaries ?? {}, 'figures'), false);
  const figures = readDashboard(run).phases.find(phase => phase.id === 'figures');
  assert.equal(figures.status, 'skipped');
  assert.equal(figures.skip_reason, null);
  assert.equal(figures.summary, null);
});

test('risks: a later item reads resolved once its step took the person\'s choice, by an answer or by a mark, and stands as written otherwise', () => {
  const state = ({ status = 'completed', decisions = [], mark = null } = {}) => ({
    task: { title: 'Queue', status: 'completed' },
    workflow: { name: 'acme', nodes: {
      scope: { kind: 'task', status: 'completed', needs: [] },
      direction: { kind: 'gate', status: 'completed', needs: ['scope'] },
      rules: { kind: 'task', status, needs: ['direction'] },
    } },
    node_summaries: {
      scope: { summary: 'Scoped.', risks: [{ risk: 'You have not yet chosen where the queue lives', tag: 'later', step: 'rules', change: 'compare the sketches' }] },
      direction: { decisions: [{ option: 'choose', by: 'operator', ...(mark ? { mark } : {}) }] },
      rules: { summary: 'Settled.', decisions },
    },
  });
  const tagOf = given => {
    const text = render({ state: state(given) }, { now: '2026-12-15T12:00:00Z' });
    return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)).phases.find(phase => phase.id === 'scope').risks[0];
  };
  const mark = { version: 'v001', direction: 'calm' };
  assert.equal(tagOf({ mark }).tag, 'resolved', 'the direction was marked at the gate the step needs');
  assert.equal(tagOf({ decisions: [{ decision: 'Beside the list', by: 'operator', question_id: 'rules-place' }] }).tag, 'resolved');
  assert.equal(tagOf({ decisions: [{ decision: 'Beside the list', by: 'run' }] }).tag, 'later', 'nobody chose');
  assert.equal(tagOf({ status: 'pending', mark }).tag, 'later', 'the step has not run');
});
