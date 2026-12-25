import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, freeze, readDashboard, readState, scratch, verb, write } from '../helpers.mjs';

// `requirement_results`: one verdict per specification requirement and per
// done-when line the task states, from the spec conformance reviewer's
// findings file, recorded by `findings-merge` on the verification step's
// summary. The merge maps each open entry's finding label to the run's issue
// number, refuses a list that breaks the shape before writing anything, and
// in a cycle without a fresh list carries the previous one forward, so a
// requirement moves from open to met under the same id.

const DEVELOPMENT = path.join(ENGINE_DIR, 'workflows/development.yml');

function project(t) {
  const run = scratch(t);
  freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Add a CSV export. Done when: the export button downloads a file' } });
  fs.mkdirSync(path.join(run.dir, 'verification'), { recursive: true });
  return run;
}

function put(run, name, value) {
  fs.writeFileSync(path.join(run.dir, 'verification', name), JSON.stringify(value, null, 2));
}

function merge(run) {
  const result = verb(['findings-merge', `--state=${run.state}`]);
  return { ...result, report: result.code === 0 ? JSON.parse(result.stdout) : null };
}

function merged(run, name = 'findings.json') {
  return JSON.parse(fs.readFileSync(path.join(run.dir, 'verification', name), 'utf8'));
}

const delivery = (id, title, line) => ({
  id, severity: 'warning', category: 'delivery', location: { path: 'src/export.mjs', line }, title,
  evidence: `${title} (evidence)`, fixable: true, risky: false, suggestion: `fix ${title}`, refs: ['R3'],
});

const REQUIREMENTS = [
  { id: 'R1', text: 'List the reports', group: 'Browsing', result: 'met' },
  { id: 'R3', text: 'Export as CSV', group: 'Exporting', result: 'open', finding: 'sc-1' },
  { id: 'done-when-1', text: 'The export button downloads a file', result: 'met' },
];

/** Cycle 1: a full review whose spec reviewer leaves R3 open by its finding sc-1. */
function cycleOne(run, requirements = REQUIREMENTS, findings = [delivery('sc-1', 'CSV export is missing', 12)]) {
  put(run, 'review-brief-1.json', { cycle: 1, mode: 'full', fix: null, recheck: null });
  put(run, 'spec-findings.json', { reviewer: 'spec', cycle: 1, mode: 'full', findings, requirements });
  put(run, 'code-risk-findings.json', { reviewer: 'code-risk', cycle: 1, mode: 'full', findings: [] });
  return merge(run);
}

const recorded = run => readState(run).node_summaries?.verification?.requirement_results;

test('requirement-results: a full review records one result per requirement on the verification step, each open one by its issue number', t => {
  const run = project(t);
  const { code, stderr, report } = cycleOne(run);
  assert.equal(code, 0, stderr);
  assert.doesNotMatch(stderr, /findings-merge-state-unwritten/);
  const expected = [
    { id: 'R1', text: 'List the reports', group: 'Browsing', result: 'met' },
    { id: 'R3', text: 'Export as CSV', group: 'Exporting', result: 'open', finding: 1 },
    { id: 'done-when-1', text: 'The export button downloads a file', result: 'met' },
  ];
  assert.deepEqual(recorded(run), expected);
  assert.deepEqual(report.requirement_results, expected);
  assert.deepEqual(merged(run).requirement_results, expected, 'the merged file carries the list for the next cycle');
  assert.ok(!Object.hasOwn(recorded(run)[2], 'group'), 'a requirement with no heading records no group');
});

for (const [name, requirements, pattern] of [
  ['an unknown result', [{ id: 'R1', text: 'List the reports', result: 'partly' }], /\[0\] \(R1\) has the result "partly", which is not one of met, open/],
  ['a missing id', [{ text: 'List the reports', result: 'met' }], /\[0\] has no id/],
  ['a finding on a met entry', [{ id: 'R3', text: 'Export as CSV', result: 'met', finding: 'sc-1' }], /\(R3\) is met and names the finding "sc-1"/],
  ['an open entry without a finding where findings exist', [{ id: 'R3', text: 'Export as CSV', result: 'open' }], /\(R3\) is open and names no finding/],
  ['a finding label that names no issue', [{ id: 'R3', text: 'Export as CSV', result: 'open', finding: 'sc-9' }], /\(R3\) names the finding "sc-9", which is no issue of the run/],
]) {
  test(`requirement-results: ${name} refuses the merge, and nothing is written`, t => {
    const run = project(t);
    const before = fs.readFileSync(run.state, 'utf8');
    const { code, stdout, stderr } = cycleOne(run, requirements);
    assert.notEqual(code, 0);
    const output = `${stdout}${stderr}`;
    assert.match(output, /findings-merge-requirements-invalid: spec-findings\.json requirements /);
    assert.match(output, pattern);
    assert.match(output, /Nothing was written\. Have the spec conformance reviewer correct its findings file, then merge again/);
    assert.ok(!fs.existsSync(path.join(run.dir, 'verification', 'findings.json')));
    assert.ok(!fs.existsSync(path.join(run.dir, 'verification', 'findings-1.json')));
    assert.equal(fs.readFileSync(run.state, 'utf8'), before);
  });
}

test('requirement-results: an open entry may name no finding when the reviewer reported none', t => {
  const run = project(t);
  const { code, stderr } = cycleOne(run, [{ id: 'R3', text: 'Export as CSV', result: 'open' }], []);
  assert.equal(code, 0, stderr);
  assert.deepEqual(recorded(run), [{ id: 'R3', text: 'Export as CSV', result: 'open' }]);
});

test('requirement-results: a patch that sends requirement_results has it ignored with a note', t => {
  const run = project(t);
  cycleOne(run);
  const result = write(run, { node_summaries: { verification: { summary: 'checked', requirement_results: [{ id: 'R9', text: 'Made up', result: 'met' }] } } });
  assert.match(`${result.stdout}${result.stderr}`, /ignored the supplied node_summaries\.verification\.requirement_results; the writer records it from the spec conformance reviewer's findings file, through findings-merge, and from a later step's requirements_checked/);
  assert.equal(recorded(run).length, 3, 'the merge\'s list stands');
  assert.equal(readState(run).node_summaries.verification.summary, 'checked');
});

test('requirement-results: the same id moves from open to met when a re-check resolves its finding', t => {
  const run = project(t);
  cycleOne(run);
  assert.equal(recorded(run).find(each => each.id === 'R3').result, 'open');
  put(run, 'review-brief-2.json', { cycle: 2, mode: 'recheck', fix: null, recheck: { kind: 'reviews', issues: [{ id: 1 }] } });
  put(run, 'spec-findings.json', { reviewer: 'spec', cycle: 2, mode: 'recheck', results: [{ id: 1, status: 'resolved', evidence: 'export.mjs:12 writes the CSV' }], new: [] });
  const { code, stderr, report } = merge(run);
  assert.equal(code, 0, stderr);
  const expected = [
    { id: 'R1', text: 'List the reports', group: 'Browsing', result: 'met' },
    { id: 'R3', text: 'Export as CSV', group: 'Exporting', result: 'met' },
    { id: 'done-when-1', text: 'The export button downloads a file', result: 'met' },
  ];
  assert.deepEqual(recorded(run), expected);
  assert.deepEqual(report.requirement_results, expected);
  assert.deepEqual(merged(run, 'findings-2.json').requirement_results, expected);
});

test('requirement-results: a later full review replaces the list, an open requirement turning met under its id', t => {
  const run = project(t);
  cycleOne(run);
  put(run, 'review-brief-2.json', { cycle: 2, mode: 'full', fix: null, recheck: null });
  put(run, 'spec-findings.json', { reviewer: 'spec', cycle: 2, mode: 'full', findings: [], requirements: REQUIREMENTS.map(({ finding: _finding, ...each }) => ({ ...each, result: 'met' })) });
  put(run, 'code-risk-findings.json', { reviewer: 'code-risk', cycle: 2, mode: 'full', findings: [] });
  const { code, stderr } = merge(run);
  assert.equal(code, 0, stderr);
  assert.deepEqual(recorded(run).map(each => [each.id, each.result, each.finding]), [['R1', 'met', undefined], ['R3', 'met', undefined], ['done-when-1', 'met', undefined]]);
});

test('requirement-results: a cycle with no list and none before records nothing', t => {
  const run = project(t);
  put(run, 'review-brief-1.json', { cycle: 1, mode: 'full', fix: null, recheck: null });
  put(run, 'spec-findings.json', { reviewer: 'spec', cycle: 1, mode: 'full', findings: [] });
  const { code, stderr, report } = merge(run);
  assert.equal(code, 0, stderr);
  assert.equal(report.requirement_results, null);
  assert.equal(recorded(run), undefined);
  assert.ok(!Object.hasOwn(merged(run), 'requirement_results'));
});

// A step after the verification checks requirements itself and sends what it
// found as `requirements_checked`; the writer brings the one list up to date.

const checkPatch = (checks, node = 'e2e-verification') => ({ node_summaries: { [node]: { summary: 'Checked in a browser.', requirements_checked: checks } } });
const check = (run, checks) => write(run, checkPatch(checks));
const entry = (run, id) => recorded(run).find(each => each.id === id);

test('requirement-results: a requirement a later step finds unmet turns open by that step, and met once it passes', t => {
  const run = project(t);
  cycleOne(run);
  const others = recorded(run).filter(each => each.id !== 'R1');
  const first = check(run, [{ id: 'R1', result: 'open' }, { id: 'done-when-1', result: 'met' }]);
  assert.equal(first.code, 0, first.stderr);
  assert.match(first.stdout, /node_summaries\.verification/, 'the write says it moved the verification summary');
  assert.deepEqual(entry(run, 'R1'), { id: 'R1', text: 'List the reports', group: 'Browsing', result: 'open', step: 'e2e-verification' });
  assert.deepEqual(recorded(run).filter(each => each.id !== 'R1'), others, 'every other requirement is as it was');
  assert.deepEqual(readState(run).node_summaries['e2e-verification'].requirements_checked, [{ id: 'R1', result: 'open' }, { id: 'done-when-1', result: 'met' }], 'the step keeps its own record');
  check(run, [{ id: 'done-when-1', result: 'met' }]);
  assert.equal(entry(run, 'R1').result, 'open', 'a check that does not name it leaves it open');
  check(run, [{ id: 'R1', result: 'met' }]);
  assert.deepEqual(entry(run, 'R1'), { id: 'R1', text: 'List the reports', group: 'Browsing', result: 'met' });
});

test('requirement-results: a passing check never closes a review finding, and a failing one stands beside it', t => {
  const run = project(t);
  cycleOne(run);
  check(run, [{ id: 'R3', result: 'met' }]);
  assert.deepEqual(entry(run, 'R3'), { id: 'R3', text: 'Export as CSV', group: 'Exporting', result: 'open', finding: 1 });
  check(run, [{ id: 'R3', result: 'open' }]);
  assert.deepEqual(entry(run, 'R3'), { id: 'R3', text: 'Export as CSV', group: 'Exporting', result: 'open', finding: 1, step: 'e2e-verification' });
  check(run, [{ id: 'R3', result: 'met' }]);
  assert.deepEqual(entry(run, 'R3'), { id: 'R3', text: 'Export as CSV', group: 'Exporting', result: 'open', finding: 1 });
});

test('requirement-results: a requirement two steps found unmet is met only once both pass it', t => {
  const run = project(t);
  cycleOne(run);
  const from = (node, result) => write(run, checkPatch([{ id: 'R1', result }], node));
  from('e2e-verification', 'open');
  from('user-docs', 'open');
  assert.equal(entry(run, 'R1').step, 'user-docs', 'the latest step to find it unmet is named');
  from('user-docs', 'met');
  assert.deepEqual([entry(run, 'R1').result, entry(run, 'R1').step], ['open', 'e2e-verification'], 'the other step still leaves it open');
  from('e2e-verification', 'met');
  assert.deepEqual([entry(run, 'R1').result, entry(run, 'R1').step], ['met', undefined]);
});

test('requirement-results: a later review keeps open what a step found unmet, until that step passes it', t => {
  const run = project(t);
  cycleOne(run);
  check(run, [{ id: 'R1', result: 'open' }, { id: 'R3', result: 'open' }]);
  put(run, 'review-brief-2.json', { cycle: 2, mode: 'full', fix: null, recheck: null });
  put(run, 'spec-findings.json', { reviewer: 'spec', cycle: 2, mode: 'full', findings: [], requirements: REQUIREMENTS.map(({ finding: _finding, ...each }) => ({ ...each, result: 'met' })) });
  const { code, stderr } = merge(run);
  assert.equal(code, 0, stderr);
  assert.deepEqual(recorded(run).map(each => [each.id, each.result, each.finding, each.step]), [
    ['R1', 'open', undefined, 'e2e-verification'], ['R3', 'open', undefined, 'e2e-verification'], ['done-when-1', 'met', undefined, undefined],
  ]);
  check(run, [{ id: 'R1', result: 'met' }, { id: 'R3', result: 'met' }]);
  assert.ok(recorded(run).every(each => each.result === 'met' && !Object.hasOwn(each, 'step')));
});

for (const [name, checks, pattern, node] of [
  ['an id the verification did not record', [{ id: 'R9', result: 'open' }], /\[0\] names the requirement "R9", which the verification did not record; it recorded R1, R3, done-when-1/],
  ['an id twice', [{ id: 'R1', result: 'open' }, { id: 'R1', result: 'met' }], /\[1\] repeats the id "R1"/],
  ['an unknown result', [{ id: 'R1', result: 'failed' }], /\[0\] is .*which is not \{id, result\}.*a result of met or open/],
  ['a key of its own', [{ id: 'R1', result: 'open', note: 'x' }], /which is not \{id, result\}/],
  ['no list', 'R1', /is "R1", which is not a list of \{id, result\}/],
  ['a checkpoint as its step', [{ id: 'R1', result: 'open' }], /is sent on a checkpoint/, 'e2e-approval'],
  ['the verification step as its step', [{ id: 'R1', result: 'open' }], /is sent on the verification step/, 'verification'],
]) {
  test(`requirement-results: a check with ${name} is refused, and nothing is written`, t => {
    const run = project(t);
    cycleOne(run);
    const before = fs.readFileSync(run.state, 'utf8');
    const { code, stderr } = verb(['write-state', `--state=${run.state}`], checkPatch(checks, node));
    assert.notEqual(code, 0);
    assert.match(stderr, /state-summary-item-invalid: node_summaries\./);
    assert.match(stderr, pattern);
    assert.equal(fs.readFileSync(run.state, 'utf8'), before);
  });
}

test('requirement-results: a check in a run with no recorded results stays on its step, with a warning', t => {
  const run = project(t);
  const { code, stdout, stderr } = check(run, [{ id: 'R1', result: 'open' }]);
  assert.equal(code, 0, stderr);
  assert.match(`${stdout}${stderr}`, /requirement-results-absent:e2e-verification/);
  assert.deepEqual(readState(run).node_summaries['e2e-verification'].requirements_checked, [{ id: 'R1', result: 'open' }]);
  assert.equal(recorded(run), undefined);
});

test('requirement-results: a reviewer that names a step is refused', t => {
  const run = project(t);
  const { code, stderr, stdout } = cycleOne(run, [{ id: 'R1', text: 'List the reports', result: 'open', step: 'e2e-verification' }], []);
  assert.notEqual(code, 0);
  assert.match(`${stdout}${stderr}`, /\[0\] carries step, which is not one of id, text, group, result, finding/);
});

// `group` is the heading a requirement sits under in the specification. An
// entry the reviewer sent without one takes it from there.

const SPEC = `# Specification: Export

## User Stories

### user-story-export (drafted, not confirmed)
They press the button.

## Core Requirements
| Id | Requirement | Serves | Settled in |
|---|---|---|---|
| R1 | List the reports. | all | Listing |
| \`R3\` | Export as CSV. | export | Export |

### Requirement R1
More about the list.

## Later Requirements

### Requirement FR-9
Only a heading.

## Success Criteria
| Measure | Target |
|---|---|
| R7 | not a requirement |
`;

function withSpec(run) {
  fs.mkdirSync(path.join(run.dir, 'implementation'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, 'implementation/spec.md'), SPEC);
}

test('requirement-results: an entry sent with no group takes the heading it sits under in the specification', t => {
  const run = project(t);
  withSpec(run);
  const ids = ['R1', 'R3', 'user-story-export', 'FR-9', 'R7', 'done-when-1'];
  const { code, stderr } = cycleOne(run, [...ids.map(id => ({ id, text: `Text of ${id}`, result: 'met' })), { id: 'R2', text: 'Own group', group: 'Listing', result: 'met' }], []);
  assert.equal(code, 0, stderr);
  assert.deepEqual(recorded(run).map(each => [each.id, each.group]), [
    ['R1', 'Core Requirements'], ['R3', 'Core Requirements'], ['user-story-export', 'User Stories'], ['FR-9', 'Later Requirements'],
    ['R7', undefined], ['done-when-1', undefined], ['R2', 'Listing'],
  ]);
});

test('requirement-results: the group the reviewer gives stands, and a list carried forward gains one it lacks', t => {
  const run = project(t);
  cycleOne(run, [{ id: 'R1', text: 'List the reports', group: 'Browsing', result: 'met' }, { id: 'R3', text: 'Export as CSV', result: 'met' }], []);
  assert.deepEqual(recorded(run).map(each => each.group), ['Browsing', undefined], 'with no specification on disk nothing is filled in');
  withSpec(run);
  put(run, 'review-brief-2.json', { cycle: 2, mode: 'recheck', fix: null, recheck: { kind: 'tests-only', issues: [] } });
  const { code, stderr } = merge(run);
  assert.equal(code, 0, stderr);
  assert.deepEqual(recorded(run).map(each => each.group), ['Browsing', 'Core Requirements']);
});

test('requirement-results: an open info finding may name a requirement that is met, and leaves it met', t => {
  const run = project(t);
  const note = { ...delivery('sc-1', 'The download address is released at once', 44), severity: 'info', refs: ['R1'] };
  const { code, stderr } = cycleOne(run, [{ id: 'R1', text: 'List the reports', group: 'Browsing', result: 'met' }], [note]);
  assert.equal(code, 0, stderr);
  assert.deepEqual(entry(run, 'R1'), { id: 'R1', text: 'List the reports', group: 'Browsing', result: 'met' });
  const [finding] = merged(run).findings;
  assert.deepEqual([finding.status, finding.refs], ['open', ['R1']]);
});

test('requirement-results: the dashboard\'s data carries them as recorded, each open one\'s issue findable, and no key when none are', t => {
  const run = project(t);
  write(run, {});
  assert.equal(Object.hasOwn(readDashboard(run).verification, 'requirements'), false);
  assert.equal(cycleOne(run).code, 0);
  write(run, {});
  const { verification } = readDashboard(run);
  assert.deepEqual(verification.requirements, JSON.parse(JSON.stringify(recorded(run))));
  const open = verification.requirements.find(each => each.id === 'R3');
  const issue = verification.issues.find(each => String(each.id) === String(open.finding));
  assert.match(issue.description, /CSV export is missing/);
});
