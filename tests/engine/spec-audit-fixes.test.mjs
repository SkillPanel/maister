import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, freeze, readDashboard, readState, scratch, verb, delegating, write as writeState } from '../helpers.mjs';

// A built-in step that declares delegates completes only with them listed;
// every write here sends them as a session that dispatched them would.
const write = (run, patch) => writeState(run, delegating(patch));

// The specification audit runs on every run, between the specification and
// its one approval, and fixes the findings that have one obvious fix before
// that approval asks: each fix is recorded on the audit's node summary in
// `fixes_applied`, never as a decision, and only the findings left are open
// risks. The approval shows the audit and the specification together — the
// fixes as fixed by the run, apart from what the audit decided, the findings
// still open, the specification's own open assumptions and the stories nobody
// confirmed — and its revise suggestions come from the open items alone.

const WORKFLOWS = path.join(ENGINE_DIR, 'workflows');

const FIXES = [
  { finding: 'No test covers an unknown customer listed before a known one', change: 'Added the test case to the testing approach' },
  { finding: 'The spec says both "tags are optional" and "every note has a tag"', change: 'Kept "tags are optional", the side the requirements chose' },
];

const AUDIT = {
  status: 'completed',
  headline: 'The audit passes the spec after two fixes; one concern is left.',
  summary: 'Pass with concerns: three findings, two fixed by the run, one left.',
  decisions: [{ decision: 'The export stays CSV-only, as the codebase already writes it', by: 'audit' }],
  risks: [{ risk: 'Export size is unbounded', tag: 'open', change: 'cap the export at 10,000 rows' }],
  fixes_applied: FIXES,
  reaudit_count: 0,
};

const SPECIFICATION = {
  status: 'completed',
  headline: 'The spec adds tag filtering to the notes list, with 6 requirements.',
  summary: 'Tag filtering on list(), scoped to the notes list.',
  risks: [{ risk: 'Tags are matched case-insensitively', tag: 'open', change: 'match tags exactly' }],
  stories: ['user-story-filter: a reader filters the notes list by one tag'],
};

/**
 * A run of `workflow` paused at `specification-approval`: every node before the
 * gate ended, the specification's summary and the audit's recorded as its fix
 * pass leaves it.
 */
function atSpecApproval(t, workflow) {
  const run = scratch(t, { type: workflow });
  const graph = freeze(run, { definition: path.join(WORKFLOWS, `${workflow}.yml`), inputs: { task_description: 'Tag the notes' } });
  const nodes = {};
  for (const node of graph.nodes) {
    if (node.id === 'specification-approval') break;
    nodes[node.id] = { status: 'completed' };
  }
  write(run, { nodes, node_summaries: { specification: SPECIFICATION, 'spec-audit': AUDIT } });
  return run;
}

const specBrief = run => {
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=specification-approval', '--json']);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
};

for (const workflow of ['development', 'performance']) {
  test(`${workflow}: the specification approval shows the audit's fixes apart from its decisions, its open finding and the spec's own open items`, t => {
    const brief = specBrief(atSpecApproval(t, workflow));
    // One approval, closing both steps: the audit leads and the specification follows it.
    assert.match(brief.more_details, /\*\*Specification audit\*\*\n[^\n]+\n\n?\*\*Specification\*\*\n/);
    assert.match(brief.more_details, /^Next: Implementation planning$/m);
    const [settled, open] = brief.more_details.split('**Open**');
    const fixed = FIXES.map(fix => `- ${fix.finding} → ${fix.change}`);
    assert.ok(settled.includes(['**Fixed by the run**', ...fixed].join('\n')), settled);
    assert.match(settled, /\*\*Decided by the audit\*\*\n- The export stays CSV-only, as the codebase already writes it — audit/);
    assert.doesNotMatch(settled, /Decided by the run/, 'no fix is a decision the run made');
    for (const fix of FIXES) assert.ok(!open.includes(fix.finding.slice(0, 40)), `the fix "${fix.finding}" is not open`);
    assert.match(open, /^- Export size is unbounded → cap the export at 10,000 rows$/m);
    assert.match(open, /^- Tags are matched case-insensitively → match tags exactly$/m, 'the specification\'s open assumption is open too');
    assert.match(brief.more_details, /^- Filter: a reader filters the notes list by one tag$/m);
    // The rich question is the glance the person reads first.
    const preview = brief.question;
    assert.equal(brief.options[0].id, 'continue-to-planning');
    assert.match(preview, /Open risks:\n- Export size is unbounded/);
    assert.match(preview, /Tags are matched case-insensitively/);
    assert.ok(preview.includes(['Fixed by the run: 2', ...fixed].join('\n')), preview);
    assert.match(preview, /^Decided by the audit:\n- The export stays CSV-only, as the codebase already writes it — audit$/m);
    assert.match(preview, /^- Filter: a reader filters the notes list by one tag$/m);
    assert.doesNotMatch(preview + brief.more_details, /user-story-/);
  });

  test(`${workflow}: requirements the audit added are counted at the approval and on the dashboard, and the record stays as written`, t => {
    const run = atSpecApproval(t, workflow);
    const rows = Array.from({ length: 8 }, (_, at) => `| ${at + 1} | Rule ${at + 1} | all | |`);
    fs.mkdirSync(path.join(run.dir, 'implementation'), { recursive: true });
    fs.writeFileSync(path.join(run.dir, 'implementation', 'spec.md'), ['# Tags', '', '## Core Requirements', '', '| Id | Requirement | Serves | Settled in |', '|---|---|---|---|', ...rows, ''].join('\n'));
    write(run, { node_summaries: { specification: { artifacts: [{ path: 'implementation/spec.md', role: 'primary' }] } } });
    const brief = specBrief(run);
    const now = 'The spec adds tag filtering to the notes list, with 8 requirements.';
    assert.ok(brief.question.includes(`Done: ${now}`), brief.question);
    assert.doesNotMatch(brief.question + brief.more_details, /6 requirements/);
    assert.equal(readDashboard(run).phases.find(each => each.id === 'specification').headline, now);
    assert.equal(readState(run).node_summaries.specification.headline, SPECIFICATION.headline);
  });

  test(`${workflow}: the revise suggestions come from the open items alone, never from a fix`, t => {
    const revise = specBrief(atSpecApproval(t, workflow)).options.find(option => option.id === 'revise-specification');
    const notes = [...(revise.suggestions ?? []).map(each => each.note), revise.note_question?.question ?? ''].join('\n');
    assert.match(notes, /Export size is unbounded/);
    for (const fix of FIXES) assert.doesNotMatch(notes, new RegExp(fix.finding.slice(0, 20)));
  });

  test(`${workflow}: the audit's node summary keeps its fixes when a later write sends only its risks`, t => {
    const run = atSpecApproval(t, workflow);
    write(run, { node_summaries: { 'spec-audit': { risks: [{ risk: 'Export size is unbounded', tag: 'resolved' }] } } });
    const summary = readState(run).node_summaries['spec-audit'];
    assert.deepEqual(summary.fixes_applied, FIXES);
    assert.equal(summary.reaudit_count, 0);
    assert.equal(summary.risks[0].tag, 'resolved');
  });
}

// The auditor's re-check mode and the fix pass's change step are prose the
// agents and the reference carry; these hold the words they depend on.
const PLUGIN = path.join(ENGINE_DIR, '..', '..');
const proseOf = file => fs.readFileSync(path.join(PLUGIN, file), 'utf8');

test('the spec auditor carries a re-check mode that writes no file', () => {
  const text = proseOf('agents/spec-auditor.md');
  assert.match(text, /\*\*Re-check mode\*\*/);
  for (const key of ['open_findings', 'change_note', 'spec_before', 'requirements_before', 'spec_path', 'requirements_path', 'report_path', 'recheck', 'caused_by_change']) {
    assert.ok(text.includes(key), key);
  }
});

test('the specification creator applies a person\'s own change as asked unless it contradicts a recorded answer', () => {
  const text = proseOf('agents/specification-creator.md');
  assert.match(text, /person's own change/);
  assert.match(text, /contradicts a recorded\s+answer/);
});

test('the fix pass reference names the before copy, one auditor call and recheck_count', () => {
  const text = proseOf('skills/workflow-engine/references/in-node-questions.md');
  assert.ok(text.includes('scratch-dir --for=spec-before-change'));
  assert.ok(text.includes('recheck_count'));
  assert.match(text, /one\s+auditor call/);
});

test('the audit summary keeps recheck_count beside reaudit_count when a later write sends only its risks', t => {
  const run = atSpecApproval(t, 'development');
  write(run, { node_summaries: { 'spec-audit': { recheck_count: 1 } } });
  write(run, { node_summaries: { 'spec-audit': { risks: [{ risk: 'Export size is unbounded', tag: 'resolved' }] } } });
  const summary = readState(run).node_summaries['spec-audit'];
  assert.equal(summary.recheck_count, 1);
  assert.equal(summary.reaudit_count, 0);
  assert.deepEqual(summary.fixes_applied, FIXES);
});
