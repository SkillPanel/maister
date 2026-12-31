import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, agyEngine, codexEngine, delegating, freeze, opencodeEngine, readDashboard, readState, run as runScript, scratch, variantRoot, verb, write as writeState } from '../helpers.mjs';

// `verification_context.suite_run` records whether a verification cycle's full
// test suite ran: `findings-merge` derives it from the cycle's test result,
// the writer refuses a value no reader knows, the dashboard projects it, and
// the gate after verification recommends no way on when the suite did not run
// or its run is not recorded — nor when the verification node withholds a
// recommendation over work it could not confirm.

const write = (run, patch) => writeState(run, delegating(patch));

const DEVELOPMENT = path.join(ENGINE_DIR, 'workflows/development.yml');
const PERFORMANCE = path.join(ENGINE_DIR, 'workflows/performance.yml');
const MIGRATION = path.join(ENGINE_DIR, 'workflows/migration.yml');

const SUMMARY = {
  status: 'completed',
  summary: 'Verification passed with 2 warnings.',
  decisions: [],
  risks: [],
  artifacts: [{ path: 'verification/implementation-verification.md', label: 'Report', html: null }],
};

function put(run, name, value) {
  const dir = path.join(run.dir, 'verification');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), JSON.stringify(value, null, 2));
}

/** One cycle whose test suite reported `tests` (none when null), merged with --state. */
function mergeWith(t, tests, briefTests = undefined) {
  const run = scratch(t);
  freeze(run);
  put(run, 'review-brief-1.json', { cycle: 1, mode: 'full', fix: null, recheck: null, ...(briefTests === undefined ? {} : { tests: briefTests }) });
  put(run, 'test-suite-findings.json', { reviewer: 'test-suite', cycle: 1, mode: 'full', findings: [], ...(tests === null ? {} : { tests }) });
  const result = verb(['findings-merge', `--state=${run.state}`]);
  assert.equal(result.code, 0, result.stderr);
  return { run, report: JSON.parse(result.stdout) };
}

for (const [status, expected] of [
  ['passed', 'passed'],
  ['passed_with_issues', 'failed'],
  ['failed', 'failed'],
  ['skipped', 'skipped'],
  ['pending', 'not_run'],
]) {
  test(`suite-run: a cycle whose suite reported ${status} records suite_run ${expected}`, t => {
    const { run, report } = mergeWith(t, { status, passed: 10, failed: 0, errors: 0, skipped: 0, command: 'npm test' });
    assert.equal(report.suite_run, expected);
    assert.equal(readState(run).verification_context.suite_run, expected);
  });
}

test('suite-run: a cycle with no test result anywhere records not_run, never a run', t => {
  const { run, report } = mergeWith(t, null);
  assert.equal(report.suite_run, 'not_run');
  assert.equal(readState(run).verification_context.suite_run, 'not_run');
});

test('suite-run: the brief\'s skipped result stands when the suite wrote no tests block', t => {
  const { report } = mergeWith(t, null, { status: 'skipped', reason: 'the full suite passed during implementation' });
  assert.equal(report.suite_run, 'skipped');
});

test('suite-run: the writer refuses a value no reader knows, and takes each known one and null', t => {
  const run = scratch(t);
  freeze(run);
  const refused = verb(['write-state', `--state=${run.state}`], JSON.stringify({ verification_context: { suite_run: 'ran' } }));
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /state-patch-invalid/);
  assert.match(refused.stderr, /suite_run/);
  for (const value of ['passed', 'failed', 'skipped', 'no_test_command', 'not_run', null]) {
    write(run, { verification_context: { suite_run: value } });
    assert.equal(readState(run).verification_context.suite_run ?? null, value);
  }
});

test('suite-run: the dashboard projects suite_run, null when the run never recorded it', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { verification_context: { last_status: null, issues_found: [] } });
  assert.equal(readDashboard(run).verification.suite_run, null);
  write(run, { verification_context: { suite_run: 'skipped' } });
  assert.equal(readDashboard(run).verification.suite_run, 'skipped');
});

/** A run of `definition` paused at its `verification-approval`, with `context` as its verification_context. */
function atGate(t, { definition = DEVELOPMENT, context, summary = {} } = {}) {
  const run = scratch(t);
  const graph = freeze(run, { definition, inputs: { task_description: 'Fix the parser' } });
  const nodes = {};
  for (const node of graph.nodes) {
    if (node.id === 'verification-approval') break;
    nodes[node.id] = { status: 'completed' };
  }
  // The values the gate's later guards read, as each workflow's nodes record them.
  if (nodes['verification-options'] && definition === DEVELOPMENT) nodes['verification-options'].values = { user_docs_enabled: false };
  if (definition === MIGRATION) nodes.verification.values = { issues_to_resolve: false };
  write(run, { nodes, node_summaries: { verification: { ...SUMMARY, ...summary } } });
  if (context !== undefined) write(run, { verification_context: context });
  return run;
}

function picker(run) {
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=verification-approval', '--json']);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function checkpoint(run) {
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=verification-approval', '--checkpoint']);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function oneline(run) {
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=verification-approval', '--oneline']);
  assert.equal(result.code, 0, result.stderr);
  return result.stdout;
}

const ran = suite => ({ node: 'verification', attempt: 1, suite_run: suite });

function assertNoneRecommended(run, reason, word = 'suite') {
  const { options } = picker(run);
  assert.deepEqual(options.filter(option => option.recommended), [], 'no option is marked');
  // The driven summary names no recommendation; the request's options mark none.
  assert.doesNotMatch(oneline(run), /Recommended/);
  const request = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=verification-approval', '--request']).stdout);
  assert.deepEqual(request.options.filter(option => option.recommended), [], 'no request option is marked');
  const shown = checkpoint(run);
  assert.equal(shown.recommended.option, null);
  assert.match(shown.recommended.reason, reason);
  assert.equal(shown.recommended.withheld, word);
  for (const option of shown.options.filter(each => each.effect === 'continue')) {
    assert.match(option.consequence, /Not recommended: /, `${option.id} says why it is not marked`);
  }
}

test('suite-run: the gate recommends no continue when the suite did not run', t => {
  assertNoneRecommended(atGate(t, { context: ran('not_run') }), /did not run/);
});

test('suite-run: the gate recommends no continue when the run never recorded whether the suite ran', t => {
  assertNoneRecommended(atGate(t, { context: { node: 'verification', attempt: 1, last_status: 'passed' } }), /not recorded/);
  assertNoneRecommended(atGate(t), /not recorded/);
});

/** "Fix the findings first" at the gate: the revise that sends verification to its next attempt. */
function fixFindings(run) {
  const result = verb(['gate-revise', `--state=${run.state}`, '--node=verification-approval', '--option=fix-findings'], { note: 'Name the new command in the tech stack page' });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(readState(run).workflow.nodes.verification.attempt, 2);
}

/** Verification closed again, as the node closes after its runner returned a verdict. */
function closeVerification(run) {
  write(run, { nodes: { verification: { status: 'completed' } }, node_summaries: { verification: SUMMARY } });
}

test('suite-run: a suite_run recorded before a revise is not the rerun\'s record', t => {
  const run = atGate(t, { context: ran('passed') });
  fixFindings(run);
  closeVerification(run);
  assert.equal(readState(run).verification_context.attempt, 1, 'nothing wrote the block in the new attempt');
  assertNoneRecommended(run, /not recorded/);
});

// The attempt is the writer's to record: a runner knows its node, not how many
// times a gate sent it back. The rerun's cycle is written as the runner writes
// it — the entry write, the merge's record of the suite, the verdict.
for (const [sent, said] of [[{ attempt: 1 }, 'an earlier attempt'], [{}, 'no attempt']]) {
  test(`suite-run: a rerun after "Fix the findings first" whose entry write sends ${said} is recorded on the node's attempt, and the gate recommends its continue again`, t => {
    const run = atGate(t, { context: ran('passed') });
    const first = checkpoint(run).recommended.option;
    assert.equal(typeof first, 'string');
    fixFindings(run);
    write(run, { nodes: { verification: { status: 'running' } } });

    const entry = write(run, { verification_context: { cycle: 2, snapshot: 'tree-2', node: 'verification', ...sent, last_status: null, issues_found: [], suite_run: 'not_run', reverify_count: 0 } });
    const note = /^note: recorded verification_context\.attempt as 2, the attempt node verification is on, not the 1 sent: the writer records it$/m;
    if (Object.hasOwn(sent, 'attempt')) assert.match(entry.stderr, note);
    else assert.doesNotMatch(entry.stderr, /verification_context\.attempt/);
    assert.equal(readState(run).verification_context.attempt, 2);

    put(run, 'review-brief-2.json', { cycle: 2, mode: 'full', fix: null, recheck: null });
    put(run, 'test-suite-findings.json', { reviewer: 'test-suite', cycle: 2, mode: 'full', findings: [], tests: { status: 'passed', passed: 10, failed: 0, errors: 0, skipped: 0, command: 'npm test' } });
    const merged = verb(['findings-merge', `--state=${run.state}`]);
    assert.equal(merged.code, 0, merged.stderr);
    write(run, { verification_context: { last_status: 'passed', reviews: { chosen: [], done: [] } } });
    closeVerification(run);

    const context = readState(run).verification_context;
    assert.deepEqual([context.node, context.attempt, context.suite_run], ['verification', 2, 'passed']);
    assert.equal(checkpoint(run).recommended.option, first, 'the second checkpoint recommends as the first did');
    assert.equal(picker(run).options[0].recommended, true);
  });
}

test('suite-run: the attempt is read from the node the block names, and a block naming no node of the run is written as sent', t => {
  const run = atGate(t, { context: ran('passed') });
  fixFindings(run);
  // An attempt sent alone is the recorded node's.
  const alone = write(run, { verification_context: { attempt: 7 } });
  assert.match(alone.stderr, /^note: recorded verification_context\.attempt as 2, the attempt node verification is on, not the 7 sent/m);
  assert.equal(readState(run).verification_context.attempt, 2);
  // Another node of the run: its own attempt, 1 before any revise of it.
  write(run, { verification_context: { node: 'specification' } });
  assert.equal(readState(run).verification_context.attempt, 1);
  // A name the run did not freeze: nothing to read an attempt from.
  const unknown = write(run, { verification_context: { node: 'elsewhere', attempt: 4 } });
  assert.doesNotMatch(unknown.stderr, /verification_context\.attempt/);
  assert.equal(readState(run).verification_context.attempt, 4);
});

for (const suite of ['passed', 'failed', 'skipped']) {
  test(`suite-run: a suite recorded ${suite} keeps the usual recommendation`, t => {
    const { options } = picker(atGate(t, { context: ran(suite) }));
    assert.equal(options.filter(option => option.recommended).length, 1);
    assert.equal(options[0].effect ?? 'continue', 'continue');
  });
}

test('suite-run: a stop risk still recommends the stop over an unchecked suite', t => {
  const run = atGate(t, { context: ran('not_run'), summary: { risks: [{ risk: 'A critical issue is still open', tag: 'stop' }] } });
  const shown = checkpoint(run);
  assert.equal(shown.recommended.option, 'stop-development');
});

test('suite-run: a verification node that withholds a recommendation over unconfirmed done-when lines gets none', t => {
  const run = atGate(t, {
    context: ran('passed'),
    summary: {
      risks: [{ risk: 'Not confirmed: done when the parser accepts empty input', tag: 'open' }],
      recommends: { option: null, reason: 'One done-when line is not confirmed: the parser accepts empty input' },
    },
  });
  assertNoneRecommended(run, /done-when line is not confirmed/, 'step');
  assert.ok(checkpoint(run).risks.open.some(each => /Not confirmed: done when/.test(each.risk)), 'the gate names the line');
});

test('suite-run: the writer refuses a null recommendation without its reason', t => {
  const run = atGate(t, { context: ran('passed') });
  const refused = verb(['write-state', `--state=${run.state}`], JSON.stringify({ node_summaries: { verification: { recommends: { option: null } } } }));
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /state-summary-item-invalid/);
});

for (const [name, definition] of [['performance', PERFORMANCE], ['migration', MIGRATION]]) {
  test(`suite-run: ${name}'s verification gate recommends no continue when the suite did not run`, t => {
    assertNoneRecommended(atGate(t, { definition, context: ran('not_run') }), /did not run/);
  });
}

// A run the project's own written rule scoped: `scoped_by_rule`, with the
// rule's file and text in `suite_rule`. Its failures count as any run's, and
// the gate after verification recommends as usual while every way on says the
// full suite is owed to the project's CI.

const RULE = { file: '.maister/docs/standards/testing/scope.md', rule: 'Run the full suite in CI only; locally run the added and touched test classes.' };
const OWED = `The full test suite was not run locally, by the project's rule in ${RULE.file}; it is owed to the project's CI on the pushed head.`;
const scopedTests = (extra = {}) => ({ status: 'scoped_by_rule', passed: 12, failed: 0, errors: 0, skipped: 0, command: 'npm test -- parser', scope: RULE, ...extra });

test('suite-run: a run scoped by a rule the project wrote down records scoped_by_rule and the rule', t => {
  const { run, report } = mergeWith(t, scopedTests());
  assert.equal(report.suite_run, 'scoped_by_rule');
  assert.deepEqual(report.suite_rule, RULE);
  const context = readState(run).verification_context;
  assert.equal(context.suite_run, 'scoped_by_rule');
  assert.deepEqual({ ...context.suite_rule }, RULE);
});

for (const [said, scope] of [['no scope', undefined], ['a scope with no rule', { file: RULE.file, rule: ' ' }], ['a scope with no file', { rule: RULE.rule }]]) {
  test(`suite-run: a scoped run with ${said} is still not_run`, t => {
    const { run, report } = mergeWith(t, scopedTests({ scope }));
    assert.equal(report.suite_run, 'not_run');
    assert.equal(report.suite_rule, null);
    assert.equal(readState(run).verification_context.suite_rule ?? null, null);
  });
}

test('suite-run: a narrower run reported not_run, the rule beside it or not, stays not_run', t => {
  const { report } = mergeWith(t, scopedTests({ status: 'not_run' }));
  assert.equal(report.suite_run, 'not_run');
  assert.equal(report.suite_rule, null);
});

test('suite-run: a scoped run\'s failing tests count as any run\'s failures', t => {
  const { run, report } = mergeWith(t, scopedTests({ passed: 10, failed: 2 }), scopedTests({ passed: 10, failed: 2 }));
  assert.equal(report.suite_run, 'scoped_by_rule');
  assert.equal(report.failures.introduced.tests, 2);
  const merged = JSON.parse(fs.readFileSync(path.join(run.dir, 'verification', 'findings.json'), 'utf8'));
  assert.equal(merged.failures.introduced.tests, 2);
});

test('suite-run: the writer takes scoped_by_rule with its rule, and refuses a rule out of shape', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { verification_context: { suite_run: 'scoped_by_rule', suite_rule: RULE } });
  assert.equal(readState(run).verification_context.suite_run, 'scoped_by_rule');
  for (const bad of [{ file: RULE.file }, { file: '', rule: RULE.rule }, 'scope.md', { ...RULE, passed: true }]) {
    const refused = verb(['write-state', `--state=${run.state}`], JSON.stringify({ verification_context: { suite_rule: bad } }));
    assert.equal(refused.code, 1, JSON.stringify(bad));
    assert.match(refused.stderr, /state-patch-invalid/);
    assert.match(refused.stderr, /suite_rule/);
  }
  write(run, { verification_context: { suite_rule: null } });
  assert.equal(readState(run).verification_context.suite_rule ?? null, null);
});

test('suite-run: the gate recommends its continue on a scoped run, and the checkpoint says once that the full suite is owed to CI', t => {
  const run = atGate(t, { context: { ...ran('scoped_by_rule'), suite_rule: RULE } });
  const { options } = picker(run);
  assert.equal(options.filter(option => option.recommended).length, 1);
  assert.equal(options[0].effect ?? 'continue', 'continue');
  const shown = checkpoint(run);
  assert.equal(typeof shown.recommended.option, 'string');
  assert.equal(shown.owed_suite, OWED);
  // The sentence stands on its own line, never on an option a picker may cut.
  for (const option of shown.options) {
    assert.ok(!option.consequence.includes(OWED), option.consequence);
    assert.doesNotMatch(option.consequence, /Not recommended|passed/);
  }
});

// A recommendation reason long enough that every picker cuts the recommended
// option's line: the owed sentence still reaches the person whole, on a line
// of its own, in every form the engine prints the gate.
const LONG_REASON = `Browser checks were declined when the run started, ${'and this logic-only change has no user interface to drive, '.repeat(6)}so nothing a browser shows depends on it`;

/** `text` holds OWED as a line of its own, whole. */
const ownLine = text => text.split('\n').some(line => line.trim() === OWED);

test('suite-run: with a long recommendation reason, the owed sentence is a line of its own in every form of the gate', t => {
  const run = atGate(t, { context: { ...ran('scoped_by_rule'), suite_rule: RULE }, summary: { recommends: { option: 'continue-past-verification', reason: LONG_REASON } } });
  const gate = ['gate-brief', `--state=${run.state}`, '--node=verification-approval'];
  // The plain picker's question, on a line of its own.
  const plain = JSON.parse(verb([...gate, '--json', '--picker=plain']).stdout);
  assert.ok(ownLine(plain.question), plain.question);
  // The rich picker's question, on a line of its own too: the question is what
  // the person reads, and no option's description repeats it.
  const rich = JSON.parse(verb([...gate, '--json', '--picker=rich']).stdout);
  assert.ok(ownLine(rich.question), rich.question);
  for (const option of rich.options) assert.ok(!(option.description ?? '').includes(OWED), option.description);
  // The Claude Code call, from the source engine: the question tool's own question text.
  const call = verb([...gate, '--ask', '--picker=rich']);
  assert.equal(call.code, 0, call.stderr);
  const asked = JSON.parse(call.stdout.slice(call.stdout.indexOf('\n{') + 1));
  assert.ok(ownLine(asked.questions[0].question), asked.questions[0].question);
  // The readable and the driven text forms.
  for (const flags of [[], ['--oneline']]) {
    const result = verb([...gate, ...flags]);
    assert.equal(result.code, 0, result.stderr);
    assert.ok(result.stdout.includes(OWED), `${flags.join(' ') || 'text'}: ${result.stdout}`);
  }
  // The driver's request: its question opens with the sentence, its summary carries it.
  const request = JSON.parse(verb([...gate, '--request']).stdout);
  assert.ok(request.question.startsWith(OWED), request.question);
  assert.ok(request.context.summary.includes(OWED));
  // The call each host's session passes on, from its own build's engine.
  for (const [host, engine] of [['copilot', () => `${variantRoot()}/skills/workflow-engine/scripts/workflow.mjs`], ['codex', codexEngine], ['agy', agyEngine], ['opencode', opencodeEngine]]) {
    const result = runScript(engine(), [...gate, '--ask']);
    assert.equal(result.code, 0, `${host}: ${result.stderr}`);
    // The question travels JSON-encoded: the sentence sits between two encoded line breaks.
    const quoted = JSON.stringify(OWED).slice(1, -1);
    assert.ok(result.stdout.includes(`\\n${quoted}\\n`), `${host}: ${result.stdout}`);
  }
});

test('suite-run: a gate that owes no suite asks with no owed line in the rich picker', t => {
  const run = atGate(t, { context: ran('passed') });
  const rich = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=verification-approval', '--json', '--picker=rich']).stdout);
  assert.ok(!rich.question.includes('owed to the project'), rich.question);
  assert.ok(rich.question.split('\n').at(-1).startsWith(checkpoint(run).ask), rich.question);
});

test('suite-run: the brief with the owed sentence keeps inside the picker\'s budget', t => {
  const run = atGate(t, { context: { ...ran('scoped_by_rule'), suite_rule: RULE } });
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=verification-approval']);
  assert.equal(result.code, 0, result.stderr);
  const brief = result.stdout.split('\n\nrules: ')[0];
  assert.ok(brief.includes(OWED), brief);
  assert.ok(brief.length <= 1600, `brief is ${brief.length} characters`);
});

test('suite-run: scoped_by_rule with no rule recorded is read as not run, and not_run still withholds', t => {
  assertNoneRecommended(atGate(t, { context: ran('scoped_by_rule') }), /did not run/);
  const notRun = atGate(t, { context: { ...ran('not_run'), suite_rule: RULE } });
  assertNoneRecommended(notRun, /did not run/);
  assert.ok(!JSON.stringify(checkpoint(notRun)).includes('owed to the project'));
});

test('suite-run: the dashboard projects the scoped run\'s rule file, null for any other run', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { verification_context: { suite_run: 'scoped_by_rule', suite_rule: RULE } });
  assert.deepEqual([readDashboard(run).verification.suite_run, readDashboard(run).verification.suite_rule], ['scoped_by_rule', RULE.file]);
  write(run, { verification_context: { suite_run: 'not_run' } });
  assert.equal(readDashboard(run).verification.suite_rule, null);
});

const SEARCH = { reason: 'it holds only documentation, with no test file and no test framework', looked_in: 'package.json, the Makefile, the CI workflow, the project documents and the file tree' };
// The one sentence every question shows, and why and where the checkpoint's `no_tests` and its details add.
const NO_TESTS = 'This project has no tests to run.';
const WHY_NONE = `It holds only documentation, with no test file and no test framework. Looked in: ${SEARCH.looked_in}.`;
const noTests = (extra = {}) => ({ status: 'no_test_command', passed: null, failed: null, errors: null, skipped: null, command: null, search: SEARCH, ...extra });

test('suite-run: a project with no test command records no_test_command with the reason and where it looked, and no failure', t => {
  const { run, report } = mergeWith(t, noTests(), noTests());
  assert.equal(report.suite_run, 'no_test_command');
  assert.deepEqual(report.suite_search, SEARCH);
  assert.equal(report.failures, null, 'no test result, so nothing failed and nothing passed');
  assert.deepEqual(report.issues_found, []);
  const context = readState(run).verification_context;
  assert.equal(context.suite_run, 'no_test_command');
  assert.deepEqual({ ...context.suite_search }, SEARCH);
});

for (const [said, extra] of [
  ['no search', { search: undefined }],
  ['a search with no reason', { search: { ...SEARCH, reason: ' ' } }],
  ['a search that names no place', { search: { reason: SEARCH.reason } }],
  ['a command', { command: 'npm test' }],
  ['a counted test', { skipped: 3 }],
]) {
  test(`suite-run: no_test_command with ${said} is not_run, a problem`, t => {
    const { run, report } = mergeWith(t, noTests(extra));
    assert.equal(report.suite_run, 'not_run');
    assert.equal(report.suite_search, null);
    assert.equal(readState(run).verification_context.suite_search ?? null, null);
  });
}

test('suite-run: with no tests to run, a failing lint check still fails, and a test counted as failed is never dropped', t => {
  const run = scratch(t);
  freeze(run);
  const merge = tests => {
    put(run, 'review-brief-1.json', { cycle: 1, mode: 'full', fix: null, recheck: null, tests, checks: [{ name: 'lint', command: 'npm run lint', status: 'failed' }] });
    put(run, 'test-suite-findings.json', { reviewer: 'test-suite', cycle: 1, mode: 'full', findings: [], tests });
    const result = verb(['findings-merge', `--state=${run.state}`]);
    assert.equal(result.code, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  assert.deepEqual(merge(noTests()).failures.introduced, { checks: ['lint'], tests: 0 });
  assert.deepEqual(merge(noTests({ failed: 2 })).failures.introduced, { checks: ['lint'], tests: 2 });
});

test('suite-run: tests run by a command the runner chose pass as any others, and the note about it stays in the issues', t => {
  const run = scratch(t);
  freeze(run);
  const tests = { status: 'passed', passed: 1, failed: 0, errors: 0, skipped: 0, command: 'node --test', command_by_runner: true };
  const note = { id: 'ts-1', severity: 'info', category: 'tests', location: { path: 'package.json' }, title: 'The project names no test command; its tests ran with node --test', evidence: 'package.json holds only the placeholder script', fixable: true, risky: false };
  put(run, 'review-brief-1.json', { cycle: 1, mode: 'full', fix: null, recheck: null, tests });
  put(run, 'test-suite-findings.json', { reviewer: 'test-suite', cycle: 1, mode: 'full', findings: [note], tests });
  const result = verb(['findings-merge', `--state=${run.state}`]);
  assert.equal(result.code, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.suite_run, 'passed');
  assert.deepEqual(report.failures.introduced, { checks: [], tests: 0 });
  assert.deepEqual(readDashboard(run).verification.issues.map(issue => [issue.severity, issue.description]), [['info', note.title]]);
});

/** Issue 1 found by the simplicity review in cycle 1, then a tests-only re-check whose suite reported `tests`; the issue afterwards. */
function recheckedWith(t, tests) {
  const run = scratch(t);
  freeze(run);
  put(run, 'review-brief-1.json', { cycle: 1, mode: 'full', fix: null, recheck: null });
  put(run, 'simplicity-findings.json', { reviewer: 'simplicity', cycle: 1, mode: 'full', findings: [{ id: 's-1', severity: 'warning', category: 'docs', location: { path: 'docs/guide.md', line: 2 }, title: 'The guide names a removed page', evidence: 'guide.md:2', fixable: true, risky: false }] });
  const first = verb(['findings-merge', `--state=${run.state}`]);
  assert.equal(first.code, 0, first.stderr);
  put(run, 'review-brief-2.json', { cycle: 2, mode: 'recheck', fix: null, recheck: { kind: 'tests-only', issues: [{ id: 1 }] }, tests });
  put(run, 'test-suite-findings.json', { reviewer: 'test-suite', cycle: 2, mode: 'recheck', findings: [], tests });
  const second = verb(['findings-merge', `--state=${run.state}`]);
  assert.equal(second.code, 0, second.stderr);
  const [issue] = JSON.parse(fs.readFileSync(path.join(run.dir, 'verification', 'findings.json'), 'utf8')).findings;
  return issue;
}

test('suite-run: a tests-only re-check with no tests to run leaves the fix unconfirmed and says what would confirm it', t => {
  const issue = recheckedWith(t, noTests());
  assert.notEqual(issue.status, 'resolved');
  assert.equal(issue.note, 'the project has no tests to run, so cycle 2 could not confirm the fix; re-check it with the reviews');
});

test('suite-run: a tests-only re-check whose suite could not start confirms no fix, and one that passed does', t => {
  const counts = { passed: null, failed: null, errors: null, skipped: null, command: 'npm test' };
  assert.notEqual(recheckedWith(t, { status: 'not_run', ...counts }).status, 'resolved');
  assert.equal(recheckedWith(t, { status: 'passed', ...counts, passed: 4 }).status, 'resolved');
});

test('suite-run: the writer refuses a suite_search out of shape, and the next cycle clears the last one', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { verification_context: { suite_run: 'no_test_command', suite_search: SEARCH } });
  for (const bad of [{ reason: SEARCH.reason }, { ...SEARCH, looked_in: '' }, 'nowhere', { ...SEARCH, passed: true }]) {
    const refused = verb(['write-state', `--state=${run.state}`], JSON.stringify({ verification_context: { suite_search: bad } }));
    assert.equal(refused.code, 1, JSON.stringify(bad));
    assert.match(refused.stderr, /state-patch-invalid/);
    assert.match(refused.stderr, /suite_search/);
  }
  put(run, 'review-brief-1.json', { cycle: 1, mode: 'full', fix: null, recheck: null });
  put(run, 'test-suite-findings.json', { reviewer: 'test-suite', cycle: 1, mode: 'full', findings: [], tests: { status: 'passed', passed: 4, failed: 0, errors: 0, skipped: 0, command: 'npm test' } });
  assert.equal(verb(['findings-merge', `--state=${run.state}`]).code, 0);
  assert.equal(readState(run).verification_context.suite_search ?? null, null);
});

test('suite-run: with no tests to run the gate recommends its continue and says so on a line of its own, in every form and on every host', t => {
  const run = atGate(t, { context: { ...ran('no_test_command'), suite_search: SEARCH } });
  const gate = ['gate-brief', `--state=${run.state}`, '--node=verification-approval'];
  assert.equal(picker(run).options.filter(option => option.recommended).length, 1);
  const shown = checkpoint(run);
  assert.equal(shown.no_tests, `${NO_TESTS} ${WHY_NONE}`, 'the checkpoint carries why and where, whole');
  assert.equal(Object.hasOwn(shown, 'owed_suite'), false, 'nothing is owed to CI');
  for (const option of shown.options) assert.doesNotMatch(option.consequence, /Not recommended|tests? passed/);
  const short = text => !text.includes('Looked in') && !text.includes('only documentation');
  const alone = text => text.split('\n').filter(line => line.trim() === NO_TESTS).length === 1 && short(text);
  for (const style of ['plain', 'rich']) {
    const { question } = JSON.parse(verb([...gate, '--json', `--picker=${style}`]).stdout);
    assert.ok(alone(question), question);
  }
  for (const flags of [[], ['--oneline']]) {
    const { stdout } = verb([...gate, ...flags]);
    assert.ok(stdout.includes(NO_TESTS) && short(stdout), stdout);
  }
  const details = JSON.parse(verb([...gate, '--json']).stdout).more_details;
  assert.ok(details.includes(`**Why there are no tests to run**\n${WHY_NONE}`), details);
  const request = JSON.parse(verb([...gate, '--request']).stdout);
  assert.ok(request.question.startsWith(`${NO_TESTS} `) && short(request.question), request.question);
  assert.ok(request.context.summary.includes(NO_TESTS) && short(request.context.summary), request.context.summary);
  for (const [host, engine] of [['copilot', () => `${variantRoot()}/skills/workflow-engine/scripts/workflow.mjs`], ['codex', codexEngine], ['agy', agyEngine], ['opencode', opencodeEngine]]) {
    const result = runScript(engine(), [...gate, '--ask']);
    assert.equal(result.code, 0, `${host}: ${result.stderr}`);
    assert.ok(result.stdout.includes(`\\n${JSON.stringify(NO_TESTS).slice(1, -1)}\\n`), `${host}: ${result.stdout}`);
  }
});

test('suite-run: no_test_command with no search recorded still withholds the recommendation, and another node\'s record says nothing here', t => {
  assertNoneRecommended(atGate(t, { context: ran('no_test_command') }), /did not run/);
  const earlier = atGate(t, { context: { ...ran('no_test_command'), node: 'implementation', suite_search: SEARCH } });
  assert.equal(Object.hasOwn(checkpoint(earlier), 'no_tests'), false, 'another node\'s record is not this one\'s');
});

test('suite-run: a long reason is whole in the checkpoint, the details and the dashboard, and in no question', t => {
  const reason = `it holds only documentation, ${'and nothing in it runs, '.repeat(90)}as its plan says`;
  const run = atGate(t, { context: { ...ran('no_test_command'), suite_search: { ...SEARCH, reason } } });
  const why = `I${reason.slice(1)}. Looked in: ${SEARCH.looked_in}.`;
  assert.equal(checkpoint(run).no_tests, `${NO_TESTS} ${why}`);
  assert.ok(picker(run).more_details.includes(why));
  // The details question cannot hold it: it gives way whole, never cut, and the closing line names the file that has it.
  const details = verb(['gate-brief', `--state=${run.state}`, '--node=verification-approval', '--ask', '--picker=rich', '--details']);
  assert.equal(details.code, 0, details.stderr);
  assert.ok(details.stdout.includes(NO_TESTS), details.stdout);
  assert.ok(!details.stdout.includes('nothing in it runs'), details.stdout);
  assert.match(details.stdout, /The rest of the brief is in [^:]*briefs\/verification-approval\.md: Why there are no tests to run/);
  assert.ok(fs.readFileSync(path.join(run.dir, 'briefs', 'verification-approval.md'), 'utf8').includes(why));
  assert.deepEqual(readDashboard(run).verification.suite_search, { reason, looked_in: SEARCH.looked_in });
  write(run, { verification_context: { suite_run: 'not_run' } });
  assert.equal(readDashboard(run).verification.suite_search, null);
});
