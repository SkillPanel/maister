import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, freezePatch, readState, scratch, verb, withoutDelegation, write } from '../helpers.mjs';

// The verification runner's contract in code. The runner ends every dispatch
// with one result, written through `runner-result`; the node reads its next
// step from `runner-step`: keep the loop inline, dispatch the runner (fresh,
// continuing from the cycle files, or with a decisions file), ask the decision
// the runner returned, or close on its verdict. A crash at any point is one
// more `runner-step`, which picks the same path from the files. Every finding
// here is made up.

const OVERLAY = path.join(FIXTURES, 'definitions/sample.overlay.yml');
const DEPTH_ENV = 'CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH';
const NODE = 'review';
const qid = id => `${NODE}-findings-${id}`;
const answer = (id, label) => ({ decision: label, by: 'operator', question_id: qid(id), question: 'Q', answer: label });

/** A run of the sample with the verifier node `review` running, frozen on `host` under `env`. */
function verifying(t, { host = 'claude', env = {}, orchestrator = {} } = {}) {
  const run = scratch(t);
  const { patch } = freezePatch({ overlays: [OVERLAY], orchestrator });
  const frozen = verb(['write-state', `--state=${run.state}`, ...(host === null ? [] : [`--host=${host}`])], patch, env);
  assert.equal(frozen.code, 0, frozen.stderr);
  write(run, { nodes: { analysis: { status: 'completed' }, approval: { status: 'completed' }, implementation: { status: 'completed' }, [NODE]: { status: 'running' } } });
  return { ...run, verification: path.join(run.dir, 'verification') };
}

const step = (run, extra = []) => verb(['runner-step', `--state=${run.state}`, `--node=${NODE}`, ...extra]);
const stepOf = (run, extra) => {
  const result = step(run, extra);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
};
const record = (run, result) => verb(['runner-result', `--state=${run.state}`, `--node=${NODE}`], result);

/** What the runner writes at a cycle's entry; the write records the attempt its node is on. */
const cycleEntry = (run, cycle, { node = NODE } = {}) => write(run, {
  verification_context: { cycle, snapshot: `tree-${cycle}`, node, last_status: null, issues_found: [] },
});

/** A findings list as the runner writes it for a decision. */
function placeFindings(run, file = 'verification/verification-findings.json') {
  const findings = {
    findings: [
      {
        id: 'empty-upload', severity: 'critical', title: 'Server crashes on an empty upload',
        evidence: 'src/upload.ts:42 reads body.length of undefined',
        options: [{ label: 'Guard the empty body', description: 'Return 400 before reading the body' }],
        recommended: 0, reason: 'One guard closes the crash',
      },
      {
        id: 'public-route', severity: 'warning', title: 'The export route is public',
        evidence: 'src/routes.ts:8 has no auth guard',
        options: [{ label: 'Require a session', description: 'Callers without one get 401' }],
        recommended: null,
      },
    ],
  };
  const target = path.join(run.dir, ...file.split('/'));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(findings, null, 2));
  return file;
}

const VERDICT = {
  result: 'verdict', verdict: 'passed_with_issues',
  report_path: 'verification/implementation-verification.md', findings_path: 'verification/findings.json',
  html_path: 'verification/implementation-verification.html', counts: { critical: 0, warning: 2, info: 1, fixed: 5 },
};
const needs = (cycle, kind = 'findings', findingsFile = 'verification/verification-findings.json') => ({
  result: 'needs_decision',
  report_path: 'verification/implementation-verification.md', findings_path: 'verification/findings.json',
  counts: { critical: 1, warning: 1, info: 0, fixed: 3 },
  decision: { kind, findings_file: findingsFile, resume_token: { cycle, snapshot: `tree-${cycle}` } },
});
const UNAVAILABLE = { result: 'unavailable', reason: 'No agent tool in this session: the runner cannot dispatch the reviews' };

// ---------------------------------------------------------------------------
// runner-result
// ---------------------------------------------------------------------------

test('the closing step lists the open points of the verdict by name, and leaves the key out with none', t => {
  const run = verifying(t);
  assert.equal(record(run, VERDICT).code, 0);
  assert.equal(Object.hasOwn(stepOf(run), 'open_points'), false);
  write(run, { verification_context: { cycle: 1, snapshot: 'tree-1', node: NODE, last_status: 'passed', issues_found: [{ id: 1, severity: 'info', source: 'code_risk', description: 'A run may not end', fixable: true, risky: false, fixed: false }] } });
  assert.equal(record(run, { ...VERDICT, open_points: [{ finding: 1, holds: null }, { risk: 'No real send was seen', holds: 'next', why: 'not-seen' }] }).code, 0);
  const { open_points: [issue, other] } = stepOf(run);
  assert.deepEqual(issue, { point: 'finding-1', risk: 'A run may not end' });
  assert.match(other.point, /^point-no-real-send-was-seen-[0-9a-f]{8}$/);
});

for (const [label, result] of [['a verdict', VERDICT], ['a decision', needs(2)], ['unavailable', UNAVAILABLE]]) {
  test(`runner-result writes ${label}, stamped with the node, its attempt and the cycle`, t => {
    const run = verifying(t);
    cycleEntry(run, 2);
    if (result.result === 'needs_decision') placeFindings(run);
    const written = record(run, result);
    assert.equal(written.code, 0, written.stderr);
    const expected = { node: NODE, attempt: 1, cycle: 2, ...result };
    assert.deepEqual(JSON.parse(written.stdout), expected, 'the final message is the file as written');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(run.verification, 'runner-result.json'), 'utf8')), expected);
  });
}

test('runner-result before any cycle stamps a null cycle', t => {
  const run = verifying(t);
  const written = record(run, UNAVAILABLE);
  assert.equal(written.code, 0, written.stderr);
  assert.equal(JSON.parse(written.stdout).cycle, null);
});

const INVALID = [
  ['an unknown key', { ...VERDICT, extra: 1 }, 'extra'],
  ['open points on another result', { ...needs(2), open_points: [] }, 'open_points'],
  ['an unknown result', { ...VERDICT, result: 'done' }, 'result'],
  ['a verdict outside the three', { ...VERDICT, verdict: 'ok' }, 'verdict'],
  ['a verdict with no report', (({ report_path: _r, ...rest }) => rest)(VERDICT), 'report_path'],
  ['a report path leaving the run', { ...VERDICT, report_path: '../elsewhere.md' }, 'report_path'],
  ['an absolute html path', { ...VERDICT, html_path: '/tmp/x.html' }, 'html_path'],
  ['a count that is no whole number', { ...VERDICT, counts: { critical: 0, warning: 1.5, info: 0, fixed: 0 } }, 'counts.warning'],
  ['a count missing', { ...VERDICT, counts: { critical: 0, warning: 0, info: 0 } }, 'counts.fixed'],
  ['a verdict carrying a decision', { ...VERDICT, decision: needs(1).decision }, 'decision'],
  ['a decision with a verdict', { ...needs(1), verdict: 'passed' }, 'verdict'],
  ['a decision of an unknown kind', { ...needs(1), decision: { ...needs(1).decision, kind: 'other' } }, 'decision.kind'],
  ['a findings decision with no list', { ...needs(1), decision: { ...needs(1).decision, findings_file: null } }, 'decision.findings_file'],
  ['a resume token with no cycle', { ...needs(1), decision: { ...needs(1).decision, resume_token: { snapshot: 'x' } } }, 'decision.resume_token.cycle'],
  ['unavailable with no reason', { result: 'unavailable' }, 'reason'],
  ['a reason of two lines', { result: 'unavailable', reason: 'one\ntwo' }, 'reason'],
];

for (const [label, result, field] of INVALID) {
  test(`runner-result refuses ${label}, naming ${field}, and writes nothing`, t => {
    const run = verifying(t);
    const refused = record(run, result);
    assert.equal(refused.code, 1);
    assert.match(refused.stderr, new RegExp(`^runner-result-invalid: .* at ${field.replace(/\./g, '\\.')}\\. Nothing was written`));
    assert.equal(fs.existsSync(path.join(run.verification, 'runner-result.json')), false);
  });
}

test('a budget decision may carry no findings list', t => {
  const run = verifying(t);
  cycleEntry(run, 3);
  assert.equal(record(run, needs(3, 'budget', null)).code, 0);
});

test('runner-result and runner-step refuse a node that is not running, or no node, or a gate', t => {
  const run = verifying(t);
  for (const name of ['runner-result', 'runner-step']) {
    const pending = verb([name, `--state=${run.state}`, '--node=implementation'], name === 'runner-result' ? VERDICT : undefined);
    assert.equal(pending.code, 1);
    assert.match(pending.stderr, new RegExp(`^${name}-not-running: --node=implementation is "completed"`));
    const unknown = verb([name, `--state=${run.state}`, '--node=nowhere'], name === 'runner-result' ? VERDICT : undefined);
    assert.equal(unknown.code, 1);
    assert.match(unknown.stderr, new RegExp(`^${name}-unknown-node: `));
    const unreadable = verb([name, `--state=${path.join(run.dir, 'missing.yml')}`, `--node=${NODE}`], name === 'runner-result' ? VERDICT : undefined);
    assert.equal(unreadable.code, 1);
    assert.match(unreadable.stderr, new RegExp(`^${name}-state-unreadable: `));
  }
});

test('runner-result reads the patch file and deletes it once the result landed', t => {
  const run = verifying(t);
  const patch = path.join(run.dir, '.state-patch.json');
  fs.writeFileSync(patch, JSON.stringify({ ...VERDICT, verdict: 'nope' }));
  assert.equal(verb(['runner-result', `--state=${run.state}`, `--node=${NODE}`, `--patch-file=${patch}`]).code, 1);
  assert.equal(fs.existsSync(patch), true, 'a refusal keeps the patch for correcting');
  fs.writeFileSync(patch, JSON.stringify(VERDICT));
  assert.equal(verb(['runner-result', `--state=${run.state}`, `--node=${NODE}`, `--patch-file=${patch}`]).code, 0);
  assert.equal(fs.existsSync(patch), false);
});

// ---------------------------------------------------------------------------
// runner-step
// ---------------------------------------------------------------------------

test('runner-step keeps the loop inline when the run is not nested, saying why', t => {
  const shallow = verifying(t, { env: { [DEPTH_ENV]: '1' } });
  assert.deepEqual(stepOf(shallow), { next: 'inline', reason: `delegation is inline (${DEPTH_ENV})` });
  // Every freeze records a delegation now, so a run without one is built by hand.
  const bare = verifying(t, { host: null });
  withoutDelegation(bare);
  assert.equal(readState(bare).orchestrator.options.delegation, undefined);
  assert.deepEqual(stepOf(bare), { next: 'inline', reason: 'the run recorded no delegation' });
});

test('runner-step keeps the loop inline on Copilot, also for a run frozen nested there earlier', t => {
  const reason = 'Copilot runs every subagent level under a session of its own, so the runners do not nest on this host';
  const copilot = verifying(t, { host: 'copilot' });
  assert.deepEqual(stepOf(copilot), { next: 'inline', reason });

  // A record written before Copilot runs were frozen inline: nested at
  // Copilot's depth, by hand here because no patch can set it.
  for (const source of ['copilot default', 'cockpit driver: SDK nesting checked at 0.3.285 (copilot default)']) {
    const earlier = verifying(t);
    const text = fs.readFileSync(earlier.state, 'utf8');
    const stale = text.replace('delegation: {mode: nested, depth: 3, source: "claude default"}', `delegation: {mode: nested, depth: 4, source: "${source}"}`);
    assert.notEqual(stale, text);
    fs.writeFileSync(earlier.state, stale);
    assert.deepEqual(stepOf(earlier), { next: 'inline', reason });
  }
});

test('runner-step dispatches fresh with no cycle recorded, and continues from the files after one', t => {
  const run = verifying(t);
  assert.deepEqual(stepOf(run), { next: 'dispatch', resume: 'fresh' });
  cycleEntry(run, 1);
  assert.deepEqual(stepOf(run), { next: 'dispatch', resume: 'auto' }, 'a cycle under way and no result: the crash path');
});

test('runner-step closes on a verdict of this attempt, and reports unavailable', t => {
  const run = verifying(t);
  cycleEntry(run, 2);
  assert.equal(record(run, VERDICT).code, 0);
  const { result: _r, ...rest } = VERDICT;
  assert.deepEqual(stepOf(run), { next: 'close', ...rest });

  const other = verifying(t);
  assert.equal(record(other, UNAVAILABLE).code, 0);
  assert.deepEqual(stepOf(other), { next: 'unavailable', reason: UNAVAILABLE.reason });
});

test('a result of another node or attempt is not acted on', t => {
  const run = verifying(t);
  cycleEntry(run, 1);
  assert.equal(record(run, VERDICT).code, 0);
  const file = path.join(run.verification, 'runner-result.json');
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...doc, attempt: 0 }));
  assert.deepEqual(stepOf(run), { next: 'dispatch', resume: 'auto' });
  fs.writeFileSync(file, JSON.stringify({ ...doc, node: 'other' }));
  assert.deepEqual(stepOf(run), { next: 'dispatch', resume: 'auto' });
});

test('a result file that cannot be used is a warning, and the runner continues from the files', t => {
  const run = verifying(t);
  cycleEntry(run, 1);
  fs.mkdirSync(run.verification, { recursive: true });
  const file = path.join(run.verification, 'runner-result.json');
  fs.writeFileSync(file, '{not json');
  let result = step(run);
  assert.equal(result.code, 0);
  assert.deepEqual(JSON.parse(result.stdout), { next: 'dispatch', resume: 'auto' });
  assert.match(result.stderr, /^warning: runner-result-unusable: verification\/runner-result\.json is not JSON/);
  fs.writeFileSync(file, JSON.stringify({ node: NODE, attempt: 1, cycle: 1, result: 'verdict', verdict: 'maybe', report_path: 'r.md' }));
  result = step(run);
  assert.match(result.stderr, /breaks the result shape at verdict/);
});

test('a migration-style hand-over: another node\'s cycle is continued, not restarted', t => {
  const run = verifying(t);
  cycleEntry(run, 1, { node: 'verification' });
  assert.deepEqual(stepOf(run), { next: 'dispatch', resume: 'auto' });
});

test('a new attempt of the same node starts a fresh cycle', t => {
  const run = verifying(t);
  cycleEntry(run, 2);
  assert.equal(readState(run).verification_context.attempt, 1);
  // A gate's revise sent the node back: it is on its next attempt, and the
  // block still names the attempt that wrote it.
  const text = fs.readFileSync(run.state, 'utf8');
  const moved = text.replace(/^( {4}review: \{kind: [a-z]+, status: running)/m, '$1, attempt: 2');
  assert.notEqual(moved, text);
  fs.writeFileSync(run.state, moved);
  assert.deepEqual(stepOf(run), { next: 'dispatch', resume: 'fresh' });
});

test('in session a decision is asked, then the recorded answers become the decisions file', t => {
  const run = verifying(t);
  cycleEntry(run, 2);
  const findingsFile = placeFindings(run);
  assert.equal(record(run, needs(2)).code, 0);
  assert.deepEqual(stepOf(run), {
    next: 'ask', cycle: 2, kind: 'findings', findings_file: findingsFile, stop_question: false, asking: 'session', round: 1, classes_questions: false,
  });

  write(run, {
    node_summaries: {
      [NODE]: {
        decisions: [{ decision: 'Guard the empty body', by: 'operator', question_id: qid('empty-upload'), question: 'Server crashes on an empty upload — how should it be settled?', answer: 'Guard the empty body' }],
      },
    },
  });
  const answered = step(run, ['--answered']);
  assert.equal(answered.code, 0, answered.stderr);
  assert.deepEqual(JSON.parse(answered.stdout), { next: 'dispatch', resume: { cycle: 2, decisions_file: 'verification/decisions-2.json' } });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(run.verification, 'decisions-2.json'), 'utf8')), {
    node: NODE, attempt: 1, cycle: 2, kind: 'findings',
    answers: [{ id: 'empty-upload', answer: 'Guard the empty body', by: 'operator' }, { id: 'public-route', answer: null, by: 'default' }],
    stop: null, rounds_seen: 1,
  });
  // Asked again before the runner moved on: the same decisions file, never a second question.
  assert.deepEqual(stepOf(run), { next: 'dispatch', resume: { cycle: 2, decisions_file: 'verification/decisions-2.json' } });
});

test('an answer recorded by its option id is read as the option\'s label', t => {
  const run = verifying(t);
  cycleEntry(run, 1);
  placeFindings(run);
  assert.equal(record(run, needs(1)).code, 0);
  write(run, { node_summaries: { [NODE]: { decisions: [answer('empty-upload', 'option-1'), answer('public-route', 'accept-risk')] } } });
  stepOf(run, ['--answered']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(run.verification, 'decisions-1.json'), 'utf8')).answers.map(item => item.answer),
    ['Guard the empty body', 'Accept the risk and list it']);
});

test('the stopping question is asked with the findings, and its label read as more, continue or stop', t => {
  for (const [label, stop] of [['One more round', 'more'], ['Continue as is', 'continue'], ['Stop here (Recommended): roll back', 'stop']]) {
    const run = verifying(t);
    cycleEntry(run, 3);
    placeFindings(run);
    assert.equal(record(run, needs(3, 'budget')).code, 0);
    assert.equal(stepOf(run).stop_question, true);
    write(run, { node_summaries: { [NODE]: { decisions: [{ decision: label, by: 'operator', question_id: 'verification-fix-loop', question: 'Two re-checks spent. What now?', answer: label }] } } });
    stepOf(run, ['--answered']);
    const decisions = JSON.parse(fs.readFileSync(path.join(run.verification, 'decisions-3.json'), 'utf8'));
    assert.equal(decisions.stop, stop, label);
    assert.equal(decisions.kind, 'budget');
  }
});

test('an answer from an earlier attempt is history, not this decision\'s answer', t => {
  const run = verifying(t);
  cycleEntry(run, 1);
  placeFindings(run);
  assert.equal(record(run, needs(1)).code, 0);
  const state = fs.readFileSync(run.state, 'utf8');
  write(run, { node_summaries: { [NODE]: { decisions: [{ decision: 'Guard the empty body', by: 'operator', question_id: qid('empty-upload'), question: 'Q', answer: 'Guard the empty body', attempt: 0 }] } } });
  assert.notEqual(fs.readFileSync(run.state, 'utf8'), state);
  stepOf(run, ['--answered']);
  const decisions = JSON.parse(fs.readFileSync(path.join(run.verification, 'decisions-1.json'), 'utf8'));
  assert.equal(decisions.answers[0].answer, null);
});

// ---------------------------------------------------------------------------
// under a driver
// ---------------------------------------------------------------------------

const COCKPIT = { kind: 'cockpit', cwd: '/work', session: 's-1', features: ['question-sets'] };

// An answer as the writer folds it from a request: an operator's, with the
// `via` the fold carries and, from a follow-up, its round.
const folded = (id, label, round = 1) => ({ ...answer(id, label), via: 'cockpit', ...(round > 1 ? { round } : {}) });
const decisionsOf = (run, cycle) => JSON.parse(fs.readFileSync(path.join(run.verification, `decisions-${cycle}.json`), 'utf8'));

test('under a cockpit with question sets each decision suspends while a round is left, and a fourth takes the defaults', t => {
  const run = verifying(t, { orchestrator: { driver: COCKPIT } });
  cycleEntry(run, 1);
  placeFindings(run);
  assert.equal(record(run, needs(1)).code, 0);
  assert.equal(stepOf(run).asking, 'suspend');

  // The answer comes back to a fresh session: no --answered, the fold is on the summary.
  const first = [folded('empty-upload', 'Guard the empty body'), folded('public-route', 'Accept the risk and list it')];
  write(run, { node_summaries: { [NODE]: { decisions: first } } });
  assert.deepEqual(stepOf(run), { next: 'dispatch', resume: { cycle: 1, decisions_file: 'verification/decisions-1.json' } });
  assert.deepEqual(decisionsOf(run, 1).answers, [
    { id: 'empty-upload', answer: 'Guard the empty body', by: 'operator' },
    { id: 'public-route', answer: 'Accept the risk and list it', by: 'operator' },
  ]);
  assert.equal(decisionsOf(run, 1).rounds_seen, 1, 'the file records the rounds answered when it was written');

  // A later decision of the attempt is a follow-up round: it suspends, and its answer is used.
  cycleEntry(run, 2);
  assert.equal(record(run, needs(2)).code, 0);
  assert.equal(stepOf(run).asking, 'suspend', 'the first round\'s answers are not read as the second\'s');
  const second = [folded('empty-upload', 'Guard the empty body', 2), folded('public-route', 'Accept the risk and list it', 2)];
  write(run, { node_summaries: { [NODE]: { decisions: second } } });
  assert.deepEqual(stepOf(run), { next: 'dispatch', resume: { cycle: 2, decisions_file: 'verification/decisions-2.json' } });
  assert.equal(decisionsOf(run, 2).rounds_seen, 2);
  assert.ok(decisionsOf(run, 2).answers.every(item => item.by === 'operator'));

  // The third round is the last.
  cycleEntry(run, 3);
  assert.equal(record(run, needs(3)).code, 0);
  assert.equal(stepOf(run).asking, 'suspend');
  write(run, { node_summaries: { [NODE]: { decisions: [folded('empty-upload', 'Guard the empty body', 3), folded('public-route', 'Accept the risk and list it', 3)] } } });
  assert.equal(stepOf(run).next, 'dispatch');
  assert.equal(decisionsOf(run, 3).rounds_seen, 3);

  // With the rounds spent, a fourth decision cannot ask: the defaults, and with
  // a critical and a warning open the loop ends undecided rather than going on.
  cycleEntry(run, 4);
  assert.equal(record(run, needs(4, 'budget')).code, 0);
  assert.deepEqual(stepOf(run), { next: 'dispatch', resume: { cycle: 4, decisions_file: 'verification/decisions-4.json' } });
  const later = decisionsOf(run, 4);
  assert.equal(later.stop, 'undecided');
  assert.ok(later.answers.every(item => item.answer === null && item.by === 'default'));
  assert.equal(later.rounds_seen, 3);
});

test('a decisions file of the attempt written without rounds_seen spent its one request: a later decision takes the defaults', t => {
  const run = verifying(t, { orchestrator: { driver: COCKPIT } });
  cycleEntry(run, 1);
  placeFindings(run);
  fs.mkdirSync(run.verification, { recursive: true });
  const attempt = Number(readState(run).workflow.nodes[NODE].attempt ?? 1);
  fs.writeFileSync(path.join(run.verification, 'decisions-1.json'),
    JSON.stringify({ node: NODE, attempt, cycle: 1, kind: 'findings', answers: [], stop: null }));
  write(run, { node_summaries: { [NODE]: { decisions: [folded('empty-upload', 'Guard the empty body')] } } });
  cycleEntry(run, 2);
  assert.equal(record(run, needs(2)).code, 0);
  assert.deepEqual(stepOf(run), { next: 'dispatch', resume: { cycle: 2, decisions_file: 'verification/decisions-2.json' } });
  assert.ok(decisionsOf(run, 2).answers.every(item => item.by === 'default'));
});

test('a dispatched run asks as a cockpit does when its driver lists question-sets, and takes the defaults at once when it does not', t => {
  const asking = verifying(t, { orchestrator: { driver: { ...COCKPIT, dispatch_id: 'd-1' } } });
  cycleEntry(asking, 1);
  placeFindings(asking);
  assert.equal(record(asking, needs(1)).code, 0);
  assert.equal(stepOf(asking).asking, 'suspend');

  const { features: _features, ...bare } = COCKPIT;
  const run = verifying(t, { orchestrator: { driver: { ...bare, dispatch_id: 'd-1' } } });
  cycleEntry(run, 1);
  placeFindings(run);
  assert.equal(record(run, needs(1)).code, 0);
  assert.deepEqual(stepOf(run), { next: 'dispatch', resume: { cycle: 1, decisions_file: 'verification/decisions-1.json' } });
  const decisions = JSON.parse(fs.readFileSync(path.join(run.verification, 'decisions-1.json'), 'utf8'));
  assert.deepEqual(decisions.answers.map(item => [item.answer, item.by]), [[null, 'default'], [null, 'default']]);
});

test('a cockpit without question sets cannot ask either', t => {
  const run = verifying(t, { orchestrator: { driver: { kind: 'cockpit', cwd: '/work', session: 's-1' } } });
  cycleEntry(run, 1);
  placeFindings(run);
  assert.equal(record(run, needs(1)).code, 0);
  assert.equal(stepOf(run).next, 'dispatch');
});

// ---------------------------------------------------------------------------
// going on past an open warning or critical finding
// ---------------------------------------------------------------------------

const GO_ON = 'verification-go-on';
/** A stopping point with `counts` left open. */
const stopping = (cycle, counts, kind = 'budget') => ({ ...needs(cycle, kind), counts: { info: 0, fixed: 2, ...counts } });

test('once the rounds are spent, a stopping point with a warning or a critical open does not go on as is', t => {
  for (const counts of [{ critical: 0, warning: 1 }, { critical: 1, warning: 0 }]) {
    const run = verifying(t, { orchestrator: { driver: COCKPIT } });
    placeFindings(run);
    for (const cycle of [1, 2, 3]) {
      cycleEntry(run, cycle);
      assert.equal(record(run, needs(cycle)).code, 0);
      assert.equal(stepOf(run).asking, 'suspend');
      write(run, { node_summaries: { [NODE]: { decisions: [folded('empty-upload', 'Guard the empty body', cycle)] } } });
      assert.equal(stepOf(run).next, 'dispatch');
    }
    cycleEntry(run, 4);
    assert.equal(record(run, stopping(4, counts)).code, 0);
    assert.equal(stepOf(run).next, 'dispatch');
    assert.equal(decisionsOf(run, 4).stop, 'undecided', JSON.stringify(counts));
  }
});

test('a driver that neither asks nor classes leaves the loop undecided past a warning, and as is past info alone', t => {
  const { features: _features, ...bare } = COCKPIT;
  for (const [counts, stop] of [[{ critical: 0, warning: 1 }, 'undecided'], [{ critical: 0, warning: 0, info: 2 }, 'continue']]) {
    const run = verifying(t, { orchestrator: { driver: bare } });
    cycleEntry(run, 1);
    placeFindings(run);
    assert.equal(record(run, stopping(1, counts, 'no_progress')).code, 0);
    assert.equal(stepOf(run).next, 'dispatch');
    assert.equal(decisionsOf(run, 1).stop, stop, JSON.stringify(counts));
  }
});

test('a dispatched run without question sets leaves the stopping point undecided past a warning', t => {
  const { features: _features, ...bare } = COCKPIT;
  const run = verifying(t, { orchestrator: { driver: { ...bare, dispatch_id: 'd-1' } } });
  cycleEntry(run, 1);
  placeFindings(run);
  assert.equal(record(run, stopping(1, { critical: 0, warning: 1 })).code, 0);
  assert.equal(stepOf(run).next, 'dispatch');
  assert.equal(decisionsOf(run, 1).stop, 'undecided');
});

test('the go-on question is read under its own id, and an answer nobody gave ends the loop undecided', t => {
  for (const [item, stop] of [
    [{ decision: 'Continue as is', by: 'operator', question_id: GO_ON, question: 'Go on with a warning open?', answer: 'Continue as is' }, 'continue'],
    [{ decision: 'Stop', by: 'operator', question_id: GO_ON, question: 'Go on with a critical open?', answer: 'Stop' }, 'stop'],
    [{ decision: 'Continue as is', by: 'default', question_id: GO_ON, question: 'Go on with a warning open?' }, 'undecided'],
  ]) {
    const run = verifying(t);
    cycleEntry(run, 3);
    placeFindings(run);
    assert.equal(record(run, stopping(3, { critical: 0, warning: 1 })).code, 0);
    write(run, { node_summaries: { [NODE]: { decisions: [item] } } });
    stepOf(run, ['--answered']);
    assert.equal(decisionsOf(run, 3).stop, stop, `${item.by} ${item.decision}`);
  }
});

test('the stopping question is asked with the warnings and criticals still open', t => {
  const run = verifying(t);
  cycleEntry(run, 3);
  const findingsFile = placeFindings(run);
  assert.equal(record(run, stopping(3, { critical: 1, warning: 2 })).code, 0);
  assert.deepEqual(stepOf(run), {
    next: 'ask', cycle: 3, kind: 'budget', findings_file: findingsFile, stop_question: true, asking: 'session', round: 1, classes_questions: false,
    open: { critical: 1, warning: 2 },
  });
});

/** A stopping point whose result carries no counts: the open ones come from elsewhere. */
const uncounted = cycle => (({ counts: _counts, ...rest }) => rest)(stopping(cycle, {}));
const countsUnread = stderr => (stderr.match(/runner-counts-unread: /g) ?? []).length;

test('the open counts fall back to the findings file, then to a critical open, warned once', t => {
  // The findings file the merge wrote holds the counts.
  const merged = verifying(t);
  cycleEntry(merged, 2);
  placeFindings(merged);
  fs.mkdirSync(merged.verification, { recursive: true });
  fs.writeFileSync(path.join(merged.verification, 'findings.json'),
    JSON.stringify({ findings: [], counts: { critical: 0, warning: 1, info: 3, fixed: 0 } }));
  assert.equal(record(merged, uncounted(2)).code, 0);
  let result = step(merged);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).open, { critical: 0, warning: 1 });
  assert.equal(countsUnread(result.stderr), 0);

  // No counts anywhere: read as a critical open, with one warning.
  const unread = verifying(t);
  cycleEntry(unread, 2);
  placeFindings(unread);
  assert.equal(record(unread, uncounted(2)).code, 0);
  result = step(unread);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).open, { critical: 1, warning: 0 });
  assert.equal(countsUnread(result.stderr), 1, result.stderr);
  assert.match(result.stderr, /runner-counts-unread: .*; read as a critical open/);

  // A driver that neither asks nor classes ends the loop undecided on that reading.
  const { features: _features, ...bare } = COCKPIT;
  const nobody = verifying(t, { orchestrator: { driver: bare } });
  cycleEntry(nobody, 1);
  placeFindings(nobody);
  assert.equal(record(nobody, uncounted(1)).code, 0);
  result = step(nobody);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(decisionsOf(nobody, 1).stop, 'undecided');
  assert.equal(countsUnread(result.stderr), 1, result.stderr);

  // One call that collects the answers and then takes the defaults still warns once.
  const spent = verifying(t, { orchestrator: { driver: COCKPIT } });
  cycleEntry(spent, 1);
  placeFindings(spent);
  // Three rounds answered, none of them this decision's: it cannot be asked again.
  write(spent, { node_summaries: { [NODE]: { decisions: [{ decision: 'Later', by: 'operator', via: 'cockpit', question_id: 'other-question', question: 'Q', answer: 'Later', round: 3 }] } } });
  assert.equal(record(spent, uncounted(1)).code, 0);
  result = step(spent);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).next, 'dispatch');
  assert.equal(decisionsOf(spent, 1).stop, 'undecided');
  assert.equal(countsUnread(result.stderr), 1, result.stderr);
});

test('close reports a loop that ended undecided, from the attempt\'s latest decisions file by cycle', t => {
  // The engine writes the undecided ending, then the runner closes on a verdict.
  const { features: _features, ...bare } = COCKPIT;
  const run = verifying(t, { orchestrator: { driver: bare } });
  cycleEntry(run, 1);
  placeFindings(run);
  assert.equal(record(run, stopping(1, { critical: 0, warning: 1 })).code, 0);
  assert.equal(stepOf(run).next, 'dispatch');
  assert.equal(decisionsOf(run, 1).stop, 'undecided');
  cycleEntry(run, 2);
  assert.equal(record(run, VERDICT).code, 0);
  const { result: _r, ...rest } = VERDICT;
  assert.deepEqual(stepOf(run), { next: 'close', ...rest, undecided: true });

  // A later decision that went on as is: no undecided key. Cycle 10 is later
  // than cycle 2, though a directory lists decisions-10.json first.
  const attempt = Number(readState(run).workflow.nodes[NODE].attempt ?? 1);
  const decisions = (cycle, stop) => fs.writeFileSync(path.join(run.verification, `decisions-${cycle}.json`),
    JSON.stringify({ node: NODE, attempt, cycle, kind: 'budget', answers: [], stop }));
  decisions(2, 'undecided');
  decisions(10, 'continue');
  assert.deepEqual(stepOf(run), { next: 'close', ...rest });
  decisions(2, 'continue');
  decisions(10, 'undecided');
  assert.deepEqual(stepOf(run), { next: 'close', ...rest, undecided: true });
});

test('close with no stop recorded yet reads no undecided ending and never throws', t => {
  // A verdict on the first cycle: no decisions file at all.
  const run = verifying(t);
  cycleEntry(run, 1);
  assert.equal(record(run, VERDICT).code, 0);
  const { result: _r, ...rest } = VERDICT;
  assert.deepEqual(stepOf(run), { next: 'close', ...rest });

  // Decisions files that record no stop — a findings-only decision, one with
  // the key left out, one whose stop is not a word — and one that is not JSON.
  const attempt = Number(readState(run).workflow.nodes[NODE].attempt ?? 1);
  const place = (cycle, body) => fs.writeFileSync(path.join(run.verification, `decisions-${cycle}.json`), body);
  place(1, JSON.stringify({ node: NODE, attempt, cycle: 1, kind: 'findings', answers: [], stop: null }));
  assert.deepEqual(stepOf(run), { next: 'close', ...rest });
  place(2, JSON.stringify({ node: NODE, attempt, cycle: 2, kind: 'findings', answers: [] }));
  assert.deepEqual(stepOf(run), { next: 'close', ...rest });
  place(3, JSON.stringify({ node: NODE, attempt, cycle: 3, kind: 'budget', answers: [], stop: { undecided: true } }));
  assert.deepEqual(stepOf(run), { next: 'close', ...rest });
  place(4, '{ not json');
  assert.deepEqual(stepOf(run), { next: 'close', ...rest });
});

test('the latest stop answer of either id is read, and a run answer only when the run classes it', t => {
  const fixLoop = label => ({ decision: label, by: 'operator', question_id: 'verification-fix-loop', question: 'Two re-checks spent. What now?', answer: label });
  const goOn = (label, extra = {}) => ({ decision: label, by: 'operator', question_id: GO_ON, question: 'Go on with a warning open?', answer: label, ...extra });
  const classed = goOn('Continue as is', { by: 'run', triage: { version: 1, class: 'decide-alone' } });
  const { triage: _triage, ...untriaged } = classed;
  const noChoice = goOn('No choice yet — needs your decision', { by: 'default', no_choice: true, triage: { version: 1, class: 'approve', held: true } });
  for (const [label, items, stop, classes = false] of [
    ['one more round, then stop', [fixLoop('One more round'), goOn('Stop')], 'stop'],
    ['stop, then one more round', [goOn('Stop'), fixLoop('One more round')], 'more'],
    ['a writer-classed continue in a classing run', [classed], 'continue', true],
    ['a triaged continue in a run that classes nothing', [classed], 'undecided'],
    ['an untriaged run continue', [untriaged], 'undecided'],
    ['a held no-choice item', [noChoice], 'undecided'],
  ]) {
    const run = verifying(t);
    cycleEntry(run, 3);
    placeFindings(run);
    assert.equal(record(run, stopping(3, { critical: 0, warning: 1 })).code, 0);
    write(run, { node_summaries: { [NODE]: { decisions: items } } });
    // The freeze records whether the run's policy classes questions; no patch sets it.
    if (classes) fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replace(/^orchestrator:\n/m, 'orchestrator:\n  classes_questions: true\n'));
    stepOf(run, ['--answered']);
    assert.equal(decisionsOf(run, 3).stop, stop, label);
  }
});

test('a run grants itself one more round only after progress, and at most twice; then a person answers', t => {
  // The freeze records whether the run's policy classes questions; no patch
  // sets it. The writer keeps a classed item only from its own classing
  // write, so an item stands in for one written while the run classes nothing.
  const classes = (run, on) => {
    const text = fs.readFileSync(run.state, 'utf8').replace(/^  classes_questions: true\n/m, '');
    fs.writeFileSync(run.state, on ? text.replace(/^orchestrator:\n/m, 'orchestrator:\n  classes_questions: true\n') : text);
  };
  const own = (label, by = 'run') => ({
    decision: label, by, question_id: 'verification-fix-loop', question: 'Two re-checks spent. What now?', answer: label,
    ...(by === 'run' ? { triage: { version: 1, class: 'decide-alone' } } : {}),
  });
  const PERSON_ONLY = { version: 1, class: 'approve' };
  const selfBounded = stderr => (stderr.match(/runner-stop-self-bounded: /g) ?? []).length;
  /** One stopping point at `cycle`, answered by `item`: the ask, then the answered step's stderr. */
  const stopAt = (run, cycle, item, kind = 'budget') => {
    cycleEntry(run, cycle);
    placeFindings(run);
    assert.equal(record(run, stopping(cycle, { critical: 0, warning: 1 }, kind)).code, 0);
    const asked = stepOf(run);
    assert.equal(asked.next, 'ask');
    const on = /classes_questions: true/.test(fs.readFileSync(run.state, 'utf8'));
    classes(run, false);
    write(run, { node_summaries: { [NODE]: { decisions: [item] } } });
    classes(run, on);
    const answered = step(run, ['--answered']);
    assert.equal(answered.code, 0, answered.stderr);
    return { asked, stderr: answered.stderr };
  };

  // Two rounds after progress the run takes itself; the third goes to a person.
  const run = verifying(t);
  classes(run, true);
  for (const cycle of [1, 2]) {
    const { asked, stderr } = stopAt(run, cycle, own('One more round'));
    assert.equal(asked.stop_triage, undefined, `cycle ${cycle}`);
    assert.equal(selfBounded(stderr), 0, stderr);
    assert.deepEqual([decisionsOf(run, cycle).stop, decisionsOf(run, cycle).stop_by], ['more', 'run']);
  }
  const third = stopAt(run, 3, own('One more round'));
  assert.deepEqual(third.asked.stop_triage, PERSON_ONLY);
  assert.equal(selfBounded(third.stderr), 1, third.stderr);
  assert.deepEqual([decisionsOf(run, 3).stop, decisionsOf(run, 3).stop_by], ['undecided', 'default']);
  // A person's round is never bounded.
  const person = stopAt(run, 4, own('One more round', 'operator'));
  assert.deepEqual(person.asked.stop_triage, PERSON_ONLY);
  assert.deepEqual([decisionsOf(run, 4).stop, decisionsOf(run, 4).stop_by], ['more', 'operator']);

  // After a round without progress the run's own round is nobody's answer.
  const stuck = verifying(t);
  classes(stuck, true);
  const none = stopAt(stuck, 1, own('One more round'), 'no_progress');
  assert.equal(none.asked.stop_triage, undefined);
  assert.equal(selfBounded(none.stderr), 1, none.stderr);
  assert.equal(decisionsOf(stuck, 1).stop, 'undecided');
  // The run's own continue there is still taken.
  const settled = stopAt(stuck, 2, { ...own('Continue as is'), question_id: GO_ON }, 'no_progress');
  assert.equal(selfBounded(settled.stderr), 0, settled.stderr);
  assert.deepEqual([decisionsOf(stuck, 2).stop, decisionsOf(stuck, 2).stop_by], ['continue', 'run']);

  // A run whose policy classes nothing is never printed the triage.
  const plain = verifying(t);
  cycleEntry(plain, 1);
  placeFindings(plain);
  assert.equal(record(plain, stopping(1, { critical: 0, warning: 1 })).code, 0);
  assert.equal(stepOf(plain).stop_triage, undefined);
});

test('a stop answer that cannot be read ends undecided with a warning open, and as is with info alone', t => {
  for (const [counts, stop] of [[{ critical: 0, warning: 1 }, 'undecided'], [{ critical: 0, warning: 0, info: 2 }, 'continue']]) {
    const run = verifying(t);
    cycleEntry(run, 3);
    placeFindings(run);
    assert.equal(record(run, stopping(3, counts)).code, 0);
    write(run, { node_summaries: { [NODE]: { decisions: [{ decision: 'Maybe later', by: 'operator', question_id: GO_ON, question: 'Go on?', answer: 'Maybe later' }] } } });
    const result = step(run, ['--answered']);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(decisionsOf(run, 3).stop, stop, JSON.stringify(counts));
    assert.match(result.stderr, new RegExp(`runner-stop-unread: the stopping answer "Maybe later" .*; read as ${stop}`));
  }
});

// ---------------------------------------------------------------------------
// an answer counts only for the round it was given in
// ---------------------------------------------------------------------------

// A terminal run's files: the person chose a fix for one finding in round 2
// (`decisions-2.json`, the first decisions file of the attempt, its answers
// recorded with no round), the fix made no progress, and the loop stopped again.
const STALE = path.join(FIXTURES, 'runs/stale-round-answers');
const staleJson = name => JSON.parse(fs.readFileSync(path.join(STALE, name), 'utf8'));
const asNode = item => ({ ...item, question_id: item.question_id.replace(/^verification-/, `${NODE}-`) });

/** The run as it stood at the stop after the fix that made no progress. */
function afterNoProgress(t) {
  const run = verifying(t);
  cycleEntry(run, 3);
  const findingsFile = 'verification/decision-findings.json';
  fs.mkdirSync(run.verification, { recursive: true });
  fs.copyFileSync(path.join(STALE, 'decision-findings.json'), path.join(run.dir, ...findingsFile.split('/')));
  fs.writeFileSync(path.join(run.verification, 'decisions-2.json'), JSON.stringify({ ...staleJson('decisions-2.json'), node: NODE }));
  write(run, { node_summaries: { [NODE]: { decisions: staleJson('node-summary-decisions.json').map(asNode) } } });
  assert.equal(record(run, stopping(3, { critical: 1, warning: 0 }, 'no_progress')).code, 0);
  const result = JSON.parse(fs.readFileSync(path.join(run.verification, 'runner-result.json'), 'utf8'));
  result.decision.findings_file = findingsFile;
  fs.writeFileSync(path.join(run.verification, 'runner-result.json'), JSON.stringify(result));
  return run;
}

test('in session a stop after an answered round asks again, and never reuses the earlier round\'s answer', t => {
  const run = afterNoProgress(t);
  const asked = stepOf(run);
  assert.equal(asked.next, 'ask');
  assert.equal(asked.round, 2, 'the answer of this stop is the attempt\'s second round');

  // --answered with only the earlier round's answer on the summary: asked again, nothing written.
  const again = step(run, ['--answered']);
  assert.equal(again.code, 0, again.stderr);
  assert.equal(JSON.parse(again.stdout).next, 'ask');
  assert.match(again.stderr, /runner-answers-not-this-round: .*round: 2/);
  assert.equal(fs.existsSync(path.join(run.verification, 'decisions-3.json')), false);

  // A stopping answer recorded with no round reads as the first round's: still asked.
  const goOn = label => ({ decision: label, by: 'operator', question_id: GO_ON, question: 'How should verification end?', answer: label });
  write(run, { node_summaries: { [NODE]: { decisions: [...staleJson('node-summary-decisions.json').map(asNode), goOn('Continue as is')] } } });
  assert.equal(stepOf(run, ['--answered']).next, 'ask');
  assert.equal(fs.existsSync(path.join(run.verification, 'decisions-3.json')), false);

  // Recorded with the round printed, the stop is this decision's, and the finding is not re-sent.
  write(run, { node_summaries: { [NODE]: { decisions: [...staleJson('node-summary-decisions.json').map(asNode), { ...goOn('Continue as is'), round: 2 }] } } });
  assert.deepEqual(stepOf(run, ['--answered']), { next: 'dispatch', resume: { cycle: 3, decisions_file: 'verification/decisions-3.json' } });
  const decisions = decisionsOf(run, 3);
  assert.deepEqual(decisions.answers, [{ id: 'composition-flaky', answer: null, by: 'default' }]);
  assert.equal(decisions.stop, 'continue');
  assert.equal(decisions.stop_by, 'operator');
  assert.equal(decisions.rounds_seen, 2);
});

test('two decisions files written before rounds were recorded took a round each: the next is the third', t => {
  const run = afterNoProgress(t);
  const attempt = Number(readState(run).workflow.nodes[NODE].attempt ?? 1);
  fs.writeFileSync(path.join(run.verification, 'decisions-3.json'),
    JSON.stringify({ node: NODE, attempt, cycle: 3, kind: 'no_progress', answers: [{ id: 'composition-flaky', answer: null, by: 'default' }], stop: 'more', stop_by: 'operator' }));
  cycleEntry(run, 4);
  assert.equal(record(run, stopping(4, { critical: 1, warning: 0 }, 'no_progress')).code, 0);
  const result = JSON.parse(fs.readFileSync(path.join(run.verification, 'runner-result.json'), 'utf8'));
  result.decision.findings_file = 'verification/decision-findings.json';
  fs.writeFileSync(path.join(run.verification, 'runner-result.json'), JSON.stringify(result));
  assert.equal(stepOf(run).round, 3);
  write(run, { node_summaries: { [NODE]: { decisions: [...staleJson('node-summary-decisions.json').map(asNode), { decision: 'Stop', by: 'operator', question_id: GO_ON, question: 'Q', answer: 'Stop', round: 3 }] } } });
  assert.equal(stepOf(run, ['--answered']).next, 'dispatch');
  assert.equal(decisionsOf(run, 4).stop, 'stop');
  assert.equal(decisionsOf(run, 4).answers[0].answer, null);
});

test('a finding asked again in the new round takes that round\'s answer', t => {
  const run = afterNoProgress(t);
  const flaky = staleJson('node-summary-decisions.json').map(asNode)[0];
  write(run, { node_summaries: { [NODE]: { decisions: [flaky, { ...flaky, answer: 'Treat as a flaky test and file it', round: 2 }, { decision: 'Stop', by: 'operator', question_id: GO_ON, question: 'Q', answer: 'Stop', round: 2 }] } } });
  stepOf(run, ['--answered']);
  assert.deepEqual(decisionsOf(run, 3).answers, [{ id: 'composition-flaky', answer: 'Treat as a flaky test and file it', by: 'operator' }]);
  assert.equal(decisionsOf(run, 3).stop, 'stop');
});

test('under question sets a later round reads only its own answers, never an earlier round\'s', t => {
  const run = verifying(t, { orchestrator: { driver: COCKPIT } });
  cycleEntry(run, 1);
  placeFindings(run);
  assert.equal(record(run, needs(1)).code, 0);
  assert.equal(stepOf(run).asking, 'suspend');
  write(run, { node_summaries: { [NODE]: { decisions: [folded('empty-upload', 'Guard the empty body')] } } });
  assert.equal(stepOf(run).next, 'dispatch');
  assert.equal(decisionsOf(run, 1).answers[0].answer, 'Guard the empty body');

  // Round 2 answers only the stopping question.
  cycleEntry(run, 2);
  assert.equal(record(run, stopping(2, { critical: 1, warning: 0 }, 'no_progress')).code, 0);
  assert.equal(stepOf(run).round, 2);
  write(run, { node_summaries: { [NODE]: { decisions: [folded('empty-upload', 'Guard the empty body'), { decision: 'Stop', by: 'operator', via: 'cockpit', question_id: GO_ON, question: 'Q', answer: 'Stop', round: 2 }] } } });
  assert.equal(stepOf(run).next, 'dispatch');
  const later = decisionsOf(run, 2);
  assert.ok(later.answers.every(item => item.answer === null && item.by === 'default'), 'round 1\'s fix is not chosen again');
  assert.equal(later.stop, 'stop');
});

// ---------------------------------------------------------------------------
// the crash table: a kill at any point resumes into the same end
// ---------------------------------------------------------------------------

/**
 * Each crash point leaves the files as they stand there; one `runner-step`
 * names the next move, and following the contract from there reaches the
 * verdict the uninterrupted run reached.
 */
const CRASHES = [
  ['before the first dispatch', () => {}, { next: 'dispatch', resume: 'fresh' }],
  ['mid-cycle, the runner killed', run => cycleEntry(run, 1), { next: 'dispatch', resume: 'auto' }],
  ['after the decision was returned, before it was asked', run => {
    cycleEntry(run, 1); placeFindings(run); assert.equal(record(run, needs(1)).code, 0);
  }, { next: 'ask' }],
  ['after the answers were recorded, before the decisions file', run => {
    cycleEntry(run, 1); placeFindings(run); assert.equal(record(run, needs(1)).code, 0);
    write(run, { node_summaries: { [NODE]: { decisions: [{ decision: 'Guard the empty body', by: 'operator', question_id: qid('empty-upload'), question: 'Q', answer: 'Guard the empty body' }] } } });
  }, { next: 'ask' }],
  ['after the decisions file, before the re-dispatch', run => {
    cycleEntry(run, 1); placeFindings(run); assert.equal(record(run, needs(1)).code, 0);
    write(run, { node_summaries: { [NODE]: { decisions: [{ decision: 'Guard the empty body', by: 'operator', question_id: qid('empty-upload'), question: 'Q', answer: 'Guard the empty body' }] } } });
    stepOf(run, ['--answered']);
  }, { next: 'dispatch', resume: { cycle: 1, decisions_file: 'verification/decisions-1.json' } }],
  ['after the re-dispatched runner started its next cycle', run => {
    cycleEntry(run, 1); placeFindings(run); assert.equal(record(run, needs(1)).code, 0);
    stepOf(run, ['--answered']);
    cycleEntry(run, 2);
  }, { next: 'dispatch', resume: 'auto' }],
  ['after the verdict, before the node closed', run => {
    cycleEntry(run, 2); assert.equal(record(run, VERDICT).code, 0);
  }, { next: 'close' }],
];

for (const [label, arrange, expected] of CRASHES) {
  test(`a crash ${label} resumes through runner-step`, t => {
    const run = verifying(t);
    arrange(run);
    const next = stepOf(run);
    for (const [key, value] of Object.entries(expected)) assert.deepEqual(next[key], value, `${label}: ${key}`);
    // Following the contract from here reaches the same end: the runner, once
    // dispatched, records its cycle and its verdict, and the node closes.
    if (next.next === 'ask') stepOf(run, ['--answered']);
    cycleEntry(run, 3);
    assert.equal(record(run, VERDICT).code, 0);
    assert.equal(stepOf(run).next, 'close');
    assert.equal(readState(run).workflow.nodes[NODE].status, 'running', 'only the node closes itself');
  });
}

// ---------------------------------------------------------------------------
// the delegation may narrow after the freeze, never widen
// ---------------------------------------------------------------------------

test('a nested run narrows to inline with a reason; the depth and the source stay', t => {
  const run = verifying(t);
  const reason = 'The runner had no agent tool in this session';
  const narrowed = verb(['write-state', `--state=${run.state}`], { orchestrator: { options: { delegation: { mode: 'inline', reason } } } });
  assert.equal(narrowed.code, 0, narrowed.stderr);
  assert.equal(narrowed.stderr, '');
  assert.deepEqual(readState(run).orchestrator.options.delegation, { mode: 'inline', depth: 3, source: 'claude default', reason });
  assert.deepEqual(stepOf(run), { next: 'inline', reason });
});

const NOTE = 'note: ignored the supplied orchestrator.options.delegation; the freeze records it from the host it names, so no patch sets it — after the freeze a nested run may only narrow it, as {mode: inline, reason}\n';

for (const [label, delegation, env] of [
  ['a widening to nested', { mode: 'nested', reason: 'try it' }, { [DEPTH_ENV]: '1' }],
  ['a narrowing with no reason', { mode: 'inline' }, {}],
  ['a narrowing that also sets the depth', { mode: 'inline', reason: 'r', depth: 1 }, {}],
  ['a narrowing whose reason is two lines', { mode: 'inline', reason: 'a\nb' }, {}],
]) {
  test(`write-state drops ${label}, with the note`, t => {
    const run = verifying(t, { env });
    const before = readState(run).orchestrator.options.delegation;
    const result = verb(['write-state', `--state=${run.state}`], { orchestrator: { options: { delegation } } });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stderr, NOTE);
    assert.deepEqual(readState(run).orchestrator.options.delegation, before);
  });
}

test('the status line names the narrowed mode while the verifier runs', t => {
  const run = verifying(t);
  write(run, { orchestrator: { options: { delegation: { mode: 'inline', reason: 'No agent tool' } } } });
  const status = JSON.parse(fs.readFileSync(path.join(run.dir, 'display', 'status.json'), 'utf8'));
  assert.match(status.line, / · inline · /);
});

test('runner-step dispatches on a nested Codex record, and keeps the loop inline once it narrowed', t => {
  const run = verifying(t, { host: 'codex' });
  assert.deepEqual(readState(run).orchestrator.options.delegation, { mode: 'nested', depth: 2, source: 'codex default' });
  assert.deepEqual(stepOf(run), { next: 'dispatch', resume: 'fresh' });
  const reason = 'The runner had no agent tool in this session';
  write(run, { orchestrator: { options: { delegation: { mode: 'inline', reason } } } });
  assert.deepEqual(stepOf(run), { next: 'inline', reason });
});

test('a change for the whole findings set is recorded as `change` and counts as an answer that came back', t => {
  const run = verifying(t);
  cycleEntry(run, 1);
  placeFindings(run);
  assert.equal(record(run, needs(1)).code, 0);
  const change = { decision: 'Fix both, and keep the public route', by: 'operator', rework: true, question_id: `${NODE}-rework`, question: 'What should change in this set?', answer: 'Fix both, and keep the public route' };
  write(run, { node_summaries: { [NODE]: { decisions: [change] } } });
  const answered = step(run, ['--answered']);
  assert.equal(answered.code, 0, answered.stderr);
  assert.deepEqual(JSON.parse(answered.stdout), { next: 'dispatch', resume: { cycle: 1, decisions_file: 'verification/decisions-1.json' } });
  const decisions = JSON.parse(fs.readFileSync(path.join(run.verification, 'decisions-1.json'), 'utf8'));
  assert.equal(decisions.change, 'Fix both, and keep the public route');
  assert.deepEqual(decisions.answers.map(item => item.answer), [null, null]);
});

test('a decisions file carries no `change` key when the round holds no change record', t => {
  const run = verifying(t);
  cycleEntry(run, 1);
  placeFindings(run);
  assert.equal(record(run, needs(1)).code, 0);
  write(run, { node_summaries: { [NODE]: { decisions: [answer('empty-upload', 'option-1')] } } });
  stepOf(run, ['--answered']);
  const decisions = JSON.parse(fs.readFileSync(path.join(run.verification, 'decisions-1.json'), 'utf8'));
  assert.equal(Object.hasOwn(decisions, 'change'), false);
});

test('a change from an earlier round is not sent again with a later round\'s plain answers', t => {
  const run = verifying(t, { orchestrator: { driver: COCKPIT } });
  cycleEntry(run, 1);
  placeFindings(run);
  assert.equal(record(run, needs(1)).code, 0);
  assert.equal(stepOf(run).asking, 'suspend');
  const change = { decision: 'Fix both, and keep the public route', by: 'operator', via: 'cockpit', rework: true, question_id: `${NODE}-rework`, question: 'What should change in this set?', answer: 'Fix both, and keep the public route' };
  write(run, { node_summaries: { [NODE]: { decisions: [change] } } });
  assert.equal(stepOf(run).next, 'dispatch');
  assert.equal(decisionsOf(run, 1).change, 'Fix both, and keep the public route');

  cycleEntry(run, 2);
  assert.equal(record(run, needs(2)).code, 0);
  assert.equal(stepOf(run).asking, 'suspend');
  const second = [folded('empty-upload', 'Guard the empty body', 2), folded('public-route', 'Accept the risk and list it', 2)];
  write(run, { node_summaries: { [NODE]: { decisions: [change, ...second] } } });
  assert.equal(stepOf(run).next, 'dispatch');
  const later = decisionsOf(run, 2);
  assert.equal(later.rounds_seen, 2);
  assert.equal(Object.hasOwn(later, 'change'), false, 'the round-1 change was applied with round 1');
  assert.ok(later.answers.every(item => item.by === 'operator'));
});

// ---------------------------------------------------------------------------
// an answer counts in the attempt it was given in
// ---------------------------------------------------------------------------

/** The node sent back by a gate's re-run: it is on `attempt`, the way the writer records it. */
function toAttempt(run, attempt) {
  const text = fs.readFileSync(run.state, 'utf8');
  const moved = text.replace(/^( {4}review: \{kind: [a-z]+, status: running)/m, `$1, attempt: ${attempt}`);
  assert.notEqual(moved, text);
  fs.writeFileSync(run.state, moved);
}
const summaryOf = run => readState(run).node_summaries[NODE].decisions;
const withRound = (item, round) => ({ ...item, round });

test('past a node\'s first attempt an answer counts in its own attempt, and a stop with no new answer asks again', t => {
  const run = verifying(t);
  // The first attempt's answer, recorded before a gate sent the node back.
  write(run, { node_summaries: { [NODE]: { decisions: [withRound(answer('empty-upload', 'Guard the empty body'), 1)] } } });
  toAttempt(run, 2);
  cycleEntry(run, 1);
  placeFindings(run);
  assert.equal(record(run, needs(1)).code, 0);
  const asked = stepOf(run);
  assert.equal(asked.round, 1, 'the first attempt\'s round is not this attempt\'s');
  assert.equal(asked.attempt, 2);

  // One answer recorded as printed, one with no attempt: the writer stamps it.
  write(run, { node_summaries: { [NODE]: { decisions: [
    { ...withRound(answer('empty-upload', 'Guard the empty body'), 1), attempt: 2 },
    withRound(answer('public-route', 'Require a session'), 1),
  ] } } });
  const items = summaryOf(run);
  assert.deepEqual(items.map(item => [item.question_id, item.attempt]), [
    [qid('empty-upload'), undefined], [qid('empty-upload'), 2], [qid('public-route'), 2],
  ], 'the first attempt\'s answer stays as history');
  assert.equal(stepOf(run, ['--answered']).next, 'dispatch');
  assert.deepEqual(decisionsOf(run, 1).answers, [
    { id: 'empty-upload', answer: 'Guard the empty body', by: 'operator' },
    { id: 'public-route', answer: 'Require a session', by: 'operator' },
  ]);
  assert.equal(decisionsOf(run, 1).rounds_seen, 1);
  assert.equal(decisionsOf(run, 1).attempt, 2);

  // The fix made no progress: the next stop is round 2, and the round-1 answers are not its own.
  cycleEntry(run, 2);
  assert.equal(record(run, stopping(2, { critical: 1, warning: 0 }, 'no_progress')).code, 0);
  assert.equal(stepOf(run).round, 2);
  const again = step(run, ['--answered']);
  assert.equal(again.code, 0, again.stderr);
  assert.equal(JSON.parse(again.stdout).next, 'ask');
  assert.match(again.stderr, /runner-answers-not-this-round: .*round: 2 and attempt: 2/);
  assert.equal(fs.existsSync(path.join(run.verification, 'decisions-2.json')), false);
});

test('an attempt-2 answer an earlier engine wrote with no attempt is history, and its decisions file took round 1', t => {
  const STALE2 = path.join(FIXTURES, 'runs/stale-round-answers-attempt-2');
  const fixture = name => JSON.parse(fs.readFileSync(path.join(STALE2, name), 'utf8'));
  const run = verifying(t);
  // The state as the earlier engine left it: the answer without `attempt`, the node on attempt 2.
  write(run, { node_summaries: { [NODE]: { decisions: fixture('node-summary-decisions.json').map(asNode) } } });
  toAttempt(run, 2);
  fs.mkdirSync(run.verification, { recursive: true });
  fs.copyFileSync(path.join(STALE2, 'decision-findings.json'), path.join(run.verification, 'decision-findings.json'));
  fs.writeFileSync(path.join(run.verification, 'decisions-3.json'), JSON.stringify({ ...fixture('decisions-3.json'), node: NODE }));
  cycleEntry(run, 5);
  assert.equal(record(run, stopping(5, { critical: 0, warning: 1 }, 'no_progress')).code, 0);
  const result = JSON.parse(fs.readFileSync(path.join(run.verification, 'runner-result.json'), 'utf8'));
  result.decision.findings_file = 'verification/decision-findings.json';
  fs.writeFileSync(path.join(run.verification, 'runner-result.json'), JSON.stringify(result));

  const asked = stepOf(run);
  assert.equal(asked.round, 2);
  assert.equal(asked.attempt, 2);
  const again = step(run, ['--answered']);
  assert.equal(JSON.parse(again.stdout).next, 'ask');
  assert.match(again.stderr, /runner-answers-not-this-round/);
  assert.equal(fs.existsSync(path.join(run.verification, 'decisions-5.json')), false, 'the earlier stop\'s answer is not taken again');
});

test('the writer keeps a re-sent answer\'s attempt and stamps a new one with the node\'s', t => {
  const run = verifying(t);
  const first = withRound(answer('empty-upload', 'Guard the empty body'), 1);
  write(run, { node_summaries: { [NODE]: { decisions: [first] } } });
  toAttempt(run, 2);
  // The first attempt's answer sent again stays its history, with no copy in attempt 2.
  write(run, { node_summaries: { [NODE]: { decisions: [first] } } });
  assert.deepEqual(summaryOf(run).map(item => item.attempt), [undefined]);
  // A different answer to the same question is attempt 2's; sent again, it keeps attempt 2.
  const second = withRound(answer('empty-upload', 'Accept the risk and list it'), 1);
  write(run, { node_summaries: { [NODE]: { decisions: [second] } } });
  write(run, { node_summaries: { [NODE]: { decisions: [second] } } });
  assert.deepEqual(summaryOf(run).map(item => [item.answer, item.attempt]), [
    ['Guard the empty body', undefined], ['Accept the risk and list it', 2],
  ]);
});
