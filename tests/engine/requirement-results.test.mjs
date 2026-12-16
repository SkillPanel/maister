import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, freeze, readState, scratch, verb, write } from '../helpers.mjs';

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
  assert.match(`${result.stdout}${result.stderr}`, /ignored the supplied node_summaries\.verification\.requirement_results; the writer records it from the spec conformance reviewer's findings file, through findings-merge/);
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
