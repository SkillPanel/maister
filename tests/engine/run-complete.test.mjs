import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, FIXTURES, freeze, git, gitScratch, lastLine, readState, run as runScript, scratch, scratchPlugin, sibling, publishOutbox, verb, delegating, write as writeState } from '../helpers.mjs';
import { parse } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state-read.mjs';
import { readDefinition } from '../../plugins/maister/skills/workflow-engine/scripts/lib/definition.mjs';
import { flow } from '../../plugins/maister/lib/canonical.mjs';
import { published } from '../../plugins/maister/lib/outbox-files.mjs';

// A built-in step that declares delegates completes only with them listed;
// every write here sends them as a session that dispatched them would.
const write = (run, patch) => writeState(run, delegating(patch));

/** The line a successful close under a terminal driver prints on stderr, naming where the wrap-up is written. */
/** The wrap-up's six sections, printed inline on stderr by a terminal run's successful close. */
const WRAP_UP = 'wrap-up sections: Done, Needs you, Follow-ups, Next, Files, Dashboard — one last message, these six labelled in this order and nothing else; a missing- line goes under Needs you in words, never raw\n';
const CHILD_LINE = 'child run: no wrap-up — the parent\'s walk goes on\n';

function complete(run, extra = []) {
  return verb(['run-complete', `--state=${run.state}`, ...extra]);
}

/**
 * A sample run, frozen and closed by `patch`. The analysis report its first node
 * declares is on disk unless `report` is false, so a test about the marker
 * reads the marker alone.
 */
function ended(t, patch, { orchestrator = {}, task = {}, fixture = null, report = true } = {}) {
  const run = scratch(t, { fixture });
  freeze(run, { orchestrator, task });
  if (report) put(run.dir, 'analysis/report.md');
  write(run, patch);
  return run;
}

/** Write an empty file at `relative` under `dir`, creating its directory. */
function put(dir, relative) {
  const file = path.join(dir, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '');
}

/** The sample's every node recorded `completed`: a completed run that owes nothing. */
const SAMPLE_DONE = {
  analysis: { status: 'completed' },
  approval: { status: 'completed' },
  implementation: { status: 'completed' },
  research: { status: 'completed' },
};

test('completed: RUN-COMPLETE is the whole of stdout, exit 0', t => {
  const run = ended(t, { task: { status: 'completed' }, nodes: SAMPLE_DONE });
  const result = complete(run);
  assert.equal(result.code, 0);
  assert.equal(result.stdout, 'RUN-COMPLETE\n');
  assert.equal(result.stderr, WRAP_UP);
});

test('failed: the marker names the first failed node in graph order, exit 1', t => {
  const run = ended(t, {
    task: { status: 'failed' },
    nodes: { analysis: { status: 'completed' }, implementation: { status: 'failed' }, research: { status: 'failed' } },
  });
  const result = complete(run);
  assert.equal(result.code, 1);
  assert.equal(result.stdout, 'RUN-FAILED: node implementation failed\n');
  assert.match(result.stderr, /task\.status failed/);
});

test('failed with no failed node still fails: the status decides the marker, never the nodes alone', t => {
  const run = ended(t, { task: { status: 'failed' }, nodes: { analysis: { status: 'completed' } } });
  const result = complete(run);
  assert.equal(result.code, 1);
  assert.equal(lastLine(result.stdout), 'RUN-FAILED: task-failed');
});

test('stopped at a driven gate: the notice names the option label, RUN-COMPLETE stays last', t => {
  const run = ended(t, {
    task: { status: 'stopped' },
    nodes: { analysis: { status: 'completed' }, approval: { status: 'completed' }, implementation: { status: 'stopped' }, research: { status: 'stopped' } },
  }, { fixture: 'gate' });
  fs.copyFileSync(path.join(FIXTURES, 'gates/approval.stopped.yml'), path.join(run.dir, 'gates/approval.request.yml'));
  const result = complete(run);
  assert.equal(result.code, 0);
  assert.equal(result.stdout, 'run stopped: approval - Stop here\nRUN-COMPLETE\n');
});

test('stopped at an in-session gate: the option comes from the gate\'s recorded decision', t => {
  const run = ended(t, {
    task: { status: 'stopped' },
    nodes: { analysis: { status: 'completed' }, approval: { status: 'completed' }, implementation: { status: 'stopped' } },
    node_summaries: { approval: { status: 'completed', decisions: [{ option: 'stop-here', answered_by: 'operator', at: '2026-01-05T09:05:00Z' }] } },
  });
  const result = complete(run);
  assert.equal(result.stdout, 'run stopped: approval - stop-here\nRUN-COMPLETE\n');
});

test('a run still in progress has recorded no ending: refused, exit 1', t => {
  const run = scratch(t);
  freeze(run);
  const result = complete(run);
  assert.equal(result.code, 1);
  assert.equal(result.stdout, 'RUN-FAILED: run-not-ended\n');
  assert.match(result.stderr, /^run-not-ended\b/);
});

test('a missing state file is no run to close: refused, exit 1', t => {
  const run = scratch(t);
  const result = complete(run);
  assert.equal(result.code, 1);
  assert.equal(result.stdout, 'RUN-FAILED: state-missing\n');
  assert.match(result.stderr, /does not exist/);
});

// ---------------------------------------------------------------------------
// a dispatched run owes its chain a close-out in the outbox
// ---------------------------------------------------------------------------

const DISPATCH = id => ({ driver: { kind: 'dispatch', cwd: `/work/${id}` } });

test('dispatch: completed but no --outbox given is closeout-unpublished', t => {
  const run = ended(t, { task: { status: 'completed' }, nodes: SAMPLE_DONE }, { orchestrator: DISPATCH('a') });
  const result = complete(run);
  assert.equal(result.code, 1);
  assert.equal(result.stdout, 'RUN-FAILED: closeout-unpublished\n');
  assert.match(result.stderr, /neither --outbox nor --dispatch-id was given/);
});

test('dispatch: an outbox holding no close-out is closeout-unpublished', t => {
  const run = ended(t, { task: { status: 'completed' }, nodes: SAMPLE_DONE }, { orchestrator: DISPATCH('b') });
  const outbox = path.join(run.root, 'outbox');
  const result = complete(run, [`--outbox=${outbox}`, '--dispatch-id=d-1']);
  assert.equal(result.stdout, 'RUN-FAILED: closeout-unpublished\n');
  assert.match(result.stderr, /no message at all/);
});

test('dispatch: once the close-out is published the run completes', t => {
  const run = ended(t, { task: { status: 'completed' }, nodes: SAMPLE_DONE }, { orchestrator: DISPATCH('c') });
  const outbox = path.join(run.root, 'outbox');
  publishOutbox(outbox, 'd-1', 'closeout', { grade: 'success', summary: 'done' });
  const result = complete(run, [`--outbox=${outbox}`, '--dispatch-id=d-1']);
  assert.equal(result.code, 0);
  assert.equal(result.stdout, 'RUN-COMPLETE\n');
});

/** Sentences a close-out may hold, each one the strict one-line form refuses or would have to spell with care. */
const CLOSEOUT_TEXTS = [
  'The "Save" button is fixed',
  '"Save" works',
  'The \u201cSave\u201d button is fixed',
  '[UI] Save is renamed',
  '[UI] "Save" is renamed',
  '[a, b]',
  '{k: "v"}',
  'C:\\app holds "it\'s"',
  'one line # and: another',
];

test('dispatch: a close-out summary is published as written, whatever quotes or brackets it holds', t => {
  for (const [i, text] of CLOSEOUT_TEXTS.entries()) {
    const run = ended(t, { task: { status: 'completed' }, nodes: SAMPLE_DONE }, { orchestrator: DISPATCH(`q${i}`) });
    const outbox = path.join(run.root, 'outbox');
    const file = publishOutbox(outbox, 'd-1', 'closeout', {});
    const field = (key, value) => `${key}: ${flow(value, key, { text: true })}\n`;
    fs.appendFileSync(file, field('grade', 'success') + field('summary', text) + field('commits', ['abc1234']));
    const { doc, errors } = readDefinition(file);
    assert.deepEqual(errors, [], text);
    assert.equal(doc.summary, text);
    assert.equal(doc.grade, 'success', text);
    assert.deepEqual([...doc.commits], ['abc1234'], `the field after the summary is kept: ${text}`);
    assert.equal(complete(run, [`--outbox=${outbox}`, '--dispatch-id=d-1']).stdout, 'RUN-COMPLETE\n', text);
  }
});

// the last commit may not keep an unfinished copy of a finished run
// ------------------------------------------------------------------

/** A sample run in a repository: frozen, its running state committed when `early`, then closed by `patch`. */
function closedInRepo(t, patch, { early = true, orchestrator = {} } = {}) {
  const run = gitScratch(t);
  freeze(run, { orchestrator });
  put(run.dir, 'analysis/report.md');
  if (early) commitState(run);
  write(run, patch);
  return run;
}

/** Commit the run's state file as it stands. */
function commitState(run) {
  git(run.root, ['add', '-f', '--', run.state]);
  git(run.root, ['commit', '-q', '-m', 'state']);
}

const UNFINISHED = /^warning: the last commit holds an unfinished copy of this run's state \(task\.status [a-z_]+\): commit (.+) again, in a new commit, so no checkout carries this run as unfinished$/m;

test('committed state: every ending warns when HEAD holds the run unfinished, and the marker and exit code stay', t => {
  const stopped = { analysis: { status: 'completed' }, approval: { status: 'completed' }, implementation: { status: 'stopped' }, research: { status: 'stopped' } };
  for (const [status, nodes, code, marker] of [
    ['completed', SAMPLE_DONE, 0, 'RUN-COMPLETE'],
    ['stopped', stopped, 0, 'RUN-COMPLETE'],
    ['failed', { analysis: { status: 'failed' } }, 1, 'RUN-FAILED: node analysis failed'],
  ]) {
    const run = closedInRepo(t, { task: { status }, nodes });
    const result = complete(run);
    assert.equal(result.code, code, status);
    assert.equal(lastLine(result.stdout), marker);
    assert.ok(!result.stdout.includes('warning'), 'stdout carries no warning');
    assert.equal(result.stderr.match(UNFINISHED)?.[1], run.state, result.stderr);
    // The finished state committed again clears it.
    commitState(run);
    assert.doesNotMatch(complete(run).stderr, /unfinished copy/, status);
  }
});

test('committed state: nothing is said when HEAD does not hold the file, there is no repository, or git cannot run', t => {
  const done = { task: { status: 'completed' }, nodes: SAMPLE_DONE };
  const uncommitted = complete(closedInRepo(t, done, { early: false }));
  assert.equal(uncommitted.code, 0);
  assert.equal(uncommitted.stderr, WRAP_UP);
  assert.equal(complete(ended(t, done)).stderr, WRAP_UP, 'no repository');
  const run = closedInRepo(t, done);
  const noGit = verb(['run-complete', `--state=${run.state}`], undefined, { PATH: path.join(run.root, 'no-such-folder') });
  assert.equal(noGit.code, 0, noGit.stderr);
  assert.equal(noGit.stderr, WRAP_UP, 'no git');
});

test('committed state: a dispatched run finished first, committed, then closed out says nothing', t => {
  const run = closedInRepo(t, { task: { status: 'completed' }, nodes: SAMPLE_DONE }, { early: false, orchestrator: DISPATCH('early') });
  commitState(run);
  const outbox = path.join(run.root, 'outbox');
  const flags = [`--outbox=${outbox}`, '--dispatch-id=d-1'];
  assert.equal(complete(run, flags).stdout, 'RUN-FAILED: closeout-unpublished\n', 'a finished state alone does not close a dispatch');
  publishOutbox(outbox, 'd-1', 'closeout', { grade: 'success', summary: 'done' });
  const result = complete(run, flags);
  assert.equal(result.stdout, 'RUN-COMPLETE\n');
  assert.doesNotMatch(result.stderr, /unfinished copy/);
});

test('dispatch: a failed run is still checked for its close-out before its failure is reported', t => {
  const run = ended(t, { task: { status: 'failed' }, nodes: { analysis: { status: 'failed' } } }, { orchestrator: DISPATCH('d') });
  const outbox = path.join(run.root, 'outbox');
  assert.equal(complete(run, [`--outbox=${outbox}`, '--dispatch-id=d-1']).stdout, 'RUN-FAILED: closeout-unpublished\n');
  publishOutbox(outbox, 'd-1', 'closeout', { grade: 'failed', summary: 'analysis failed' });
  assert.equal(complete(run, [`--outbox=${outbox}`, '--dispatch-id=d-1']).stdout, 'RUN-FAILED: node analysis failed\n');
});

test('dispatch: run-complete loads and judges the close-out from a copy of the plugin alone', t => {
  // The engine reads an outbox through the plugin-root library and needs no
  // umbrella skill beside it; the copy is checked to hold none.
  const engine = scratchPlugin(t);
  fs.rmSync(path.join(path.dirname(engine), '..', '..', 'umbrella'), { recursive: true, force: true });
  assert.equal(fs.existsSync(path.join(path.dirname(engine), '..', '..', 'umbrella')), false);

  const run = ended(t, { task: { status: 'completed' }, nodes: SAMPLE_DONE }, { orchestrator: DISPATCH('e') });
  const outbox = path.join(run.root, 'outbox');
  const flags = ['run-complete', `--state=${run.state}`, `--outbox=${outbox}`, '--dispatch-id=d-1'];
  const before = runScript(engine, flags);
  assert.equal(before.stdout, 'RUN-FAILED: closeout-unpublished\n', before.stderr);

  publishOutbox(outbox, 'd-1', 'closeout', { grade: 'success', summary: 'done' });
  const after = runScript(engine, flags);
  assert.equal(after.code, 0, after.stderr);
  assert.equal(after.stdout, 'RUN-COMPLETE\n');
});

test('the shared outbox reader lists message files by sequence and ignores anything else', t => {
  const run = scratch(t);
  const outbox = path.join(run.root, 'outbox');
  assert.deepEqual(published({ outbox, dispatch_id: 'd-9' }), [], 'a dispatch that published nothing has no directory');

  const dir = path.join(outbox, 'd-9');
  fs.mkdirSync(path.join(dir, '0003-status.yml'), { recursive: true });
  for (const name of ['0010-closeout.yml', '0002-status.yml', 'notes.txt', '.umbrella-input.json']) {
    fs.writeFileSync(path.join(dir, name), 'x\n');
  }
  assert.deepEqual(published({ outbox, dispatch_id: 'd-9' }).map(m => [m.seq, m.type]), [[2, 'status'], [10, 'closeout']]);
  assert.throws(() => published({ outbox, dispatch_id: '../d-9' }), { code: 'outbox-message-invalid' });
});

// ---------------------------------------------------------------------------
// a completed run owes every node the ready set can still reach
// ---------------------------------------------------------------------------

const DEFINITIONS = path.join(FIXTURES, 'definitions');
const CLOSING = path.join(DEFINITIONS, 'closing.yml');
const CLOSING_OVERLAY = path.join(DEFINITIONS, 'closing.overlay.yml');
const CLOSING_CHILD = path.join(DEFINITIONS, 'closing-child.yml');
const RECOVERY = path.join(DEFINITIONS, 'recovery.yml');

/** A run of `definition`, frozen, with every node pending. */
function frozen(t, { definition = CLOSING, overlays = [], inputs = null, orchestrator = {} } = {}) {
  const run = scratch(t, { type: 'closing', name: '2026-01-05-closing' });
  freeze(run, { definition, overlays, inputs, orchestrator });
  return run;
}

/**
 * The closing run as a driver that never skipped a thing leaves it: every node
 * completed, the intake recording `needs_review`, with `overrides` laid over.
 */
function closingNodes(overrides = {}) {
  return {
    intake: { status: 'completed', values: { needs_review: true } },
    review: { status: 'completed' },
    'deep-dive': { status: 'completed' },
    audit: { status: 'completed' },
    report: { status: 'completed' },
    notify: { status: 'completed' },
    ...overrides,
  };
}

/** Close the run as `completed` with `nodes`, and judge it. */
function closeWith(run, nodes, status = 'completed') {
  write(run, { task: { status }, nodes });
  return complete(run);
}

/** The refusal's shape: its marker alone on stdout, its code first on stderr, exit 1. */
function assertUnfinished(result, named) {
  assert.equal(result.code, 1, result.stderr);
  assert.equal(result.stdout, 'RUN-FAILED: run-nodes-unfinished\n');
  assert.match(result.stderr, /^run-nodes-unfinished\b/);
  const listed = /not finished: (.*?)\. /.exec(result.stderr)?.[1] ?? '';
  assert.deepEqual(listed.split(', ').map(item => item.replace(/ \(.*$/, '')), named, result.stderr);
  // No owed node here is a gate the skip-guard rule asks, so the rule is not explained.
  assert.doesNotMatch(result.stderr, /asked whatever its guard reads/);
}

test('completed with every node ended: RUN-COMPLETE', t => {
  const run = frozen(t);
  const result = closeWith(run, closingNodes());
  assert.equal(result.code, 0, result.stderr);
  assert.equal(lastLine(result.stdout), 'RUN-COMPLETE');
});

test('a node an overlay added and nobody ran is owed; running it lets the run close', t => {
  const run = frozen(t, { overlays: [CLOSING_OVERLAY] });
  const result = closeWith(run, closingNodes());
  assertUnfinished(result, ['security-review']);
  assert.match(result.stderr, /security-review \(pending\)/);
  assert.match(result.stderr, /record skipped for one whose guard is false/, 'the refusal names its recovery');

  write(run, { nodes: { 'security-review': { status: 'completed' } } });
  const again = complete(run);
  assert.equal(again.code, 0, again.stderr);
  assert.equal(lastLine(again.stdout), 'RUN-COMPLETE');
});

test('an on: always node that never ran is owed', t => {
  const run = frozen(t);
  assertUnfinished(closeWith(run, closingNodes({ notify: { status: 'pending' } })), ['notify']);
});

test('a node that started and never ended is owed, whatever its needs', t => {
  const run = frozen(t);
  const result = closeWith(run, closingNodes({ report: { status: 'running' } }));
  assertUnfinished(result, ['report']);
  assert.match(result.stderr, /report \(running\)/);
});

test('a suspended gate is owed, and so is every node behind it', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { task: { status: 'completed' }, nodes: { analysis: { status: 'completed' }, approval: { status: 'suspended' } } });
  const result = complete(run);
  assertUnfinished(result, ['approval', 'implementation', 'research']);
  assert.match(result.stderr, /approval \(suspended\)/);
});

test('a node a false guard keeps off the path is not owed, even left pending', t => {
  const run = frozen(t);
  const result = closeWith(run, closingNodes({
    intake: { status: 'completed', values: { needs_review: false } },
    review: { status: 'pending' },
    'deep-dive': { status: 'pending' },
  }));
  assert.equal(result.code, 0, result.stderr);
  assert.equal(lastLine(result.stdout), 'RUN-COMPLETE');
});

test('a skip satisfies what follows: the nodes behind a false guard are owed', t => {
  const run = frozen(t);
  const result = closeWith(run, {
    intake: { status: 'completed', values: { needs_review: false } },
  });
  assertUnfinished(result, ['audit', 'notify', 'report']);
});

/**
 * The writer's refusal of a node completed past `need`, still on the path:
 * exit 1, the code first, the pair named, the state left byte for byte.
 */
function assertNeedRefused(run, patch, pair) {
  const before = fs.readFileSync(run.state, 'utf8');
  const refused = verb(['write-state', `--state=${run.state}`], patch);
  assert.equal(refused.code, 1, refused.stdout);
  assert.match(refused.stderr, /^state-node-needs-unmet: /);
  assert.ok(refused.stderr.includes(pair), refused.stderr);
  assert.equal(fs.readFileSync(run.state, 'utf8'), before, 'nothing was written');
}

// A completed node behind a pending need is refused by the writer as it lands
// (`state-node-needs-unmet`), so each guard below is judged with the nodes
// behind it left pending: the walk owes the guarded node and everything after.

test('a node whose guard is true is owed', t => {
  const run = frozen(t);
  assertNeedRefused(run, { task: { status: 'completed' }, nodes: closingNodes({ review: { status: 'pending' } }) }, 'audit needs review');
  assertUnfinished(closeWith(run, { intake: closingNodes().intake, 'deep-dive': { status: 'skipped' } }), ['review', 'audit', 'notify', 'report']);
});

test('a guard on an input reads the inputs the run froze', t => {
  const run = frozen(t, { inputs: { deep: true } });
  assertNeedRefused(run, { task: { status: 'completed' }, nodes: closingNodes({ 'deep-dive': { status: 'pending' } }) }, 'audit needs deep-dive');
  const { intake, review } = closingNodes();
  assertUnfinished(closeWith(run, { intake, review }), ['deep-dive', 'audit', 'notify', 'report']);
});

test('a guard that reads a value never recorded cannot rule its node out, and the refusal says so', t => {
  const run = frozen(t);
  // The writer cannot rule it out either: it refuses rather than record the node skipped.
  assertNeedRefused(run, { task: { status: 'completed' }, nodes: closingNodes({ intake: { status: 'completed' }, review: { status: 'pending' } }) }, 'audit needs review');
  const result = closeWith(run, { intake: { status: 'completed' }, 'deep-dive': { status: 'skipped' } });
  assertUnfinished(result, ['review', 'audit', 'notify', 'report']);
  assert.match(result.stderr, /its guard \$\{intake\.values\.needs_review\} reads a value that was never recorded/);
});

test('behind a failed need the default on: is off the path, and on: always is not', t => {
  const run = frozen(t);
  const failedAudit = closingNodes({ audit: { status: 'failed' }, report: { status: 'pending' }, notify: { status: 'pending' } });
  assertUnfinished(closeWith(run, failedAudit), ['notify']);

  write(run, { nodes: { notify: { status: 'completed' } } });
  const result = complete(run);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(lastLine(result.stdout), 'RUN-COMPLETE');
});

test('a definition changed since the freeze: no guard is evaluated, and recording the skip closes the run', t => {
  const run = scratch(t, { type: 'closing', name: '2026-01-05-drifted' });
  const copy = path.join(run.root, 'definitions');
  fs.mkdirSync(copy);
  for (const name of ['closing.yml', 'closing.md']) fs.copyFileSync(path.join(DEFINITIONS, name), path.join(copy, name));
  const definition = path.join(copy, 'closing.yml');
  freeze(run, { definition });
  fs.writeFileSync(definition, fs.readFileSync(definition, 'utf8').replace('"the intake"', '"the intake, revised"'));

  // The writer evaluates no guard either: it refuses the completion behind the
  // pending node rather than record it skipped.
  assertNeedRefused(run, { task: { status: 'completed' }, nodes: closingNodes({
    intake: { status: 'completed', values: { needs_review: false } },
    review: { status: 'pending' },
  }) }, 'audit needs review');
  const { intake: _intake, review: _review, audit, report, notify, ...ahead } = closingNodes();
  const result = closeWith(run, { ...ahead, intake: { status: 'completed', values: { needs_review: false } } });
  assertUnfinished(result, ['review', 'audit', 'notify', 'report']);
  assert.match(result.stderr, /has changed since the freeze, so no guard was evaluated/);

  write(run, { nodes: { review: { status: 'skipped' }, audit, report, notify } });
  const again = complete(run);
  assert.equal(again.code, 0, again.stderr);
  assert.equal(again.stdout, 'RUN-COMPLETE\n', 'no artifact is judged against a definition the run did not freeze');
  assert.match(again.stderr, /^warning: declared artifacts were not checked\b/);
});

test('only a completed run is judged: a stopped or failed one keeps its own ending', t => {
  const stopped = frozen(t);
  const stop = closeWith(stopped, closingNodes({ notify: { status: 'pending' } }), 'stopped');
  assert.equal(stop.code, 0, stop.stderr);
  assert.equal(lastLine(stop.stdout), 'RUN-COMPLETE');

  const failed = frozen(t);
  const fail = closeWith(failed, closingNodes({ audit: { status: 'failed' }, report: { status: 'pending' }, notify: { status: 'pending' } }), 'failed');
  assert.equal(fail.code, 1);
  assert.equal(lastLine(fail.stdout), 'RUN-FAILED: node audit failed');
});

test('dispatch: unfinished nodes are refused before the close-out is checked, published or not', t => {
  const run = frozen(t, { orchestrator: DISPATCH('e') });
  const outbox = path.join(run.root, 'outbox');
  const flags = [`--outbox=${outbox}`, '--dispatch-id=d-1'];
  assertUnfinished(closeWith(run, closingNodes({ notify: { status: 'pending' } })), ['notify']);
  assertUnfinished(complete(run, flags), ['notify']);

  publishOutbox(outbox, 'd-1', 'closeout', { grade: 'success', summary: 'done' });
  assertUnfinished(complete(run, flags), ['notify']);
});

test('a state with no workflow block closes on its status alone', t => {
  const run = scratch(t);
  fs.writeFileSync(run.state, 'orchestrator:\n  completed_phases: [analysis]\n\ntask:\n  title: Prose run\n  status: completed\n');
  const result = complete(run);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'RUN-COMPLETE\n');
});

// The ready-set rule skips an `on: failure` node whose needs all completed, so
// `recover` is off the path on the happy run and not owed.
test('an on: failure node whose needs all completed is off the path', t => {
  const run = frozen(t, { definition: RECOVERY });
  const result = closeWith(run, { work: { status: 'completed' }, finish: { status: 'completed' } });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(lastLine(result.stdout), 'RUN-COMPLETE');
});

// ---------------------------------------------------------------------------
// the same rule on both sides of a sub-run
// ---------------------------------------------------------------------------

/**
 * A closing parent whose `audit` node has started its child run: the child
 * frozen beside it with its parent link and `embedded` set, the parent node
 * `waiting` on it with the child's address recorded.
 */
function subRun(t) {
  const parent = frozen(t);
  write(parent, { nodes: {
    intake: { status: 'completed', values: { needs_review: false } },
    review: { status: 'skipped' },
    'deep-dive': { status: 'skipped' },
    audit: { status: 'running' },
  } });
  const child = sibling(parent, { type: 'closing-child', name: '2026-01-05-child' });
  freeze(child, {
    definition: CLOSING_CHILD,
    inputs: { subject: 'the intake', embedded: true },
    orchestrator: { driver: { kind: 'terminal' }, parent: { run: parent.path, node: 'audit' } },
  });
  write(parent, { nodes: { audit: { status: 'waiting', values: { task_path: child.path, run_id: child.name } } } });
  return { parent, child };
}

test('child: the guard cascade keeps an unneeded fix and the wrap-up off the path', t => {
  const { child } = subRun(t);
  const result = closeWith(child, { scan: { status: 'completed', values: { blocking: false } } });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(lastLine(result.stdout), 'RUN-COMPLETE');
});

test('child: a blocking scan owes its fix, and only its fix', t => {
  const { child } = subRun(t);
  assertUnfinished(closeWith(child, { scan: { status: 'completed', values: { blocking: true } } }), ['fix']);
});

test('parent: completed while its sub-run node still waits is refused, naming what waits behind it', t => {
  const { parent } = subRun(t);
  const result = closeWith(parent, {});
  assertUnfinished(result, ['audit', 'notify', 'report']);
  assert.match(result.stderr, /audit \(waiting\)/);
});

// ---------------------------------------------------------------------------
// the artifacts a completed node declared and did not leave on disk
// ---------------------------------------------------------------------------

/** Every artifact the closing run's own nodes declare, on disk. */
function writeClosingArtifacts(run) {
  put(run.dir, 'analysis/intake.md');
  put(run.dir, 'outputs/summary.md');
  fs.mkdirSync(path.join(run.dir, 'outputs/evidence'), { recursive: true });
}

/** A child run directory beside `run` holding the findings the audit node exposes, and its address. */
function childWithFindings(run, { findings = true } = {}) {
  const child = sibling(run, { type: 'closing-child', name: '2026-01-05-child' });
  if (findings) put(child.dir, 'analysis/findings.md');
  return { task_path: child.path, run_id: child.name };
}

test('every declared artifact on disk, a directory among them: the marker alone', t => {
  const run = frozen(t);
  writeClosingArtifacts(run);
  const result = closeWith(run, closingNodes({ audit: { status: 'completed', values: childWithFindings(run) } }));
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'RUN-COMPLETE\n');
  assert.equal(result.stderr, WRAP_UP);
});

test('a declared artifact moved away after its node completed: one line above RUN-COMPLETE, exit 0', t => {
  const run = frozen(t);
  writeClosingArtifacts(run);
  fs.rmSync(path.join(run.dir, 'analysis/intake.md'));
  const result = closeWith(run, closingNodes({ audit: { status: 'completed', values: childWithFindings(run) } }));
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'missing-artifact: intake analysis/intake.md\nRUN-COMPLETE\n');
});

test('a closing node that never wrote its outputs: a line per declared path, the directory included', t => {
  const run = frozen(t);
  put(run.dir, 'analysis/intake.md');
  const result = closeWith(run, closingNodes({ audit: { status: 'completed', values: childWithFindings(run) } }));
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'missing-artifact: report outputs/evidence\nmissing-artifact: report outputs/summary.md\nRUN-COMPLETE\n');
});

test('a node that did not complete is not held to its artifacts', t => {
  const run = frozen(t);
  put(run.dir, 'analysis/intake.md');
  const result = closeWith(run, {
    intake: { status: 'completed', values: { needs_review: false } },
    review: { status: 'skipped' },
    'deep-dive': { status: 'skipped' },
    audit: { status: 'failed' },
    notify: { status: 'completed' },
  });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'RUN-COMPLETE\n', 'neither the failed audit nor the report it blocked is held to its artifacts');
});

test('a node an overlay added is held to the artifacts the overlay declared for it', t => {
  const run = frozen(t, { overlays: [CLOSING_OVERLAY] });
  writeClosingArtifacts(run);
  const result = closeWith(run, closingNodes({
    audit: { status: 'completed', values: childWithFindings(run) },
    'security-review': { status: 'completed' },
  }));
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'missing-artifact: security-review verification/security.md\nRUN-COMPLETE\n');
});

test('stopped: the lines sit above the stop notice, and the marker stays last', t => {
  const run = ended(t, {
    task: { status: 'stopped' },
    nodes: { analysis: { status: 'completed' }, approval: { status: 'completed' }, implementation: { status: 'stopped' }, research: { status: 'stopped' } },
    node_summaries: { approval: { status: 'completed', decisions: [{ option: 'stop-here', answered_by: 'operator', at: '2026-01-05T09:05:00Z' }] } },
  }, { report: false });
  const result = complete(run);
  assert.equal(result.code, 0);
  assert.equal(result.stdout, 'missing-artifact: analysis analysis/report.md\nrun stopped: approval - stop-here\nRUN-COMPLETE\n');
});

test('failed: the lines sit above the failure marker, and the exit stays the failure\'s', t => {
  const run = ended(t, {
    task: { status: 'failed' },
    nodes: { analysis: { status: 'completed' }, approval: { status: 'completed' }, implementation: { status: 'failed' } },
  }, { report: false });
  const result = complete(run);
  assert.equal(result.code, 1);
  assert.equal(result.stdout, 'missing-artifact: analysis analysis/report.md\nRUN-FAILED: node implementation failed\n');
});

test('a refusal prints its marker alone, whatever is missing', t => {
  const run = frozen(t);
  const result = closeWith(run, closingNodes({ notify: { status: 'pending' } }));
  assert.equal(result.stdout, 'RUN-FAILED: run-nodes-unfinished\n');
});

test('parent: a sub-run node\'s artifact is looked for in its child\'s directory, never the parent\'s', t => {
  const run = frozen(t);
  writeClosingArtifacts(run);
  const address = childWithFindings(run, { findings: false });
  put(run.dir, 'analysis/findings.md');
  const result = closeWith(run, closingNodes({ audit: { status: 'completed', values: address } }));
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, `missing-artifact: audit ${address.task_path}/analysis/findings.md\nRUN-COMPLETE\n`);
});

test('parent: a sub-run node that recorded no child address has nowhere its artifact could be', t => {
  const run = frozen(t);
  writeClosingArtifacts(run);
  put(run.dir, 'analysis/findings.md');
  const result = closeWith(run, closingNodes());
  assert.equal(result.stdout, 'missing-artifact: audit analysis/findings.md\nRUN-COMPLETE\n');
});

test('parent and child close in turn, each reconciling its own declarations', t => {
  const { parent, child } = subRun(t);
  put(child.dir, 'analysis/findings.md');
  const childResult = closeWith(child, { scan: { status: 'completed', values: { blocking: false } } });
  assert.equal(childResult.stdout, 'RUN-COMPLETE\n');

  writeClosingArtifacts(parent);
  fs.rmSync(path.join(parent.dir, 'outputs/summary.md'));
  const parentResult = closeWith(parent, {
    audit: { status: 'completed', values: { task_path: child.path, run_id: child.name } },
    report: { status: 'completed' },
    notify: { status: 'completed' },
  });
  assert.equal(parentResult.code, 0, parentResult.stderr);
  assert.equal(parentResult.stdout, 'missing-artifact: report outputs/summary.md\nRUN-COMPLETE\n');
});

// ---------------------------------------------------------------------------
// an absence the node sanctioned on its own summary is not a gap
// ---------------------------------------------------------------------------

/** Write `summaries` onto the closing run's node summaries before it closes. */
function sanction(run, summaries) {
  write(run, { node_summaries: summaries });
}

test('a sanctioned absence prints nothing: the marker alone', t => {
  const run = frozen(t);
  put(run.dir, 'analysis/intake.md');
  put(run.dir, 'outputs/summary.md');
  sanction(run, { report: { summary: 'written', absent: { evidence: 'nothing to collect for this subject' } } });
  const result = closeWith(run, closingNodes({ audit: { status: 'completed', values: childWithFindings(run) } }));
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'RUN-COMPLETE\n');
});

test('a sanctioned absence beside a real one: only the real one is printed', t => {
  const run = frozen(t);
  put(run.dir, 'analysis/intake.md');
  sanction(run, { report: { summary: 'written', absent: { evidence: 'nothing to collect for this subject' } } });
  const result = closeWith(run, closingNodes({ audit: { status: 'completed', values: childWithFindings(run) } }));
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'missing-artifact: report outputs/summary.md\nRUN-COMPLETE\n');
});

test('an absence sanctioned on another node does not excuse this one', t => {
  const run = frozen(t);
  writeClosingArtifacts(run);
  fs.rmSync(path.join(run.dir, 'analysis/intake.md'));
  sanction(run, { report: { summary: 'written', absent: { summary: 'a different node\'s artifact' } } });
  const result = closeWith(run, closingNodes({ audit: { status: 'completed', values: childWithFindings(run) } }));
  assert.equal(result.stdout, 'missing-artifact: intake analysis/intake.md\nRUN-COMPLETE\n');
});

test('parent: a sub-run node sanctions an artifact its child never wrote', t => {
  const run = frozen(t);
  writeClosingArtifacts(run);
  const address = childWithFindings(run, { findings: false });
  sanction(run, { audit: { summary: 'the child skipped its scan', absent: { findings: 'the child skipped the node that writes it' } } });
  const result = closeWith(run, closingNodes({ audit: { status: 'completed', values: address } }));
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'RUN-COMPLETE\n');
});

test('a sanctioned artifact that was written after all is simply present', t => {
  const run = frozen(t);
  writeClosingArtifacts(run);
  sanction(run, { report: { summary: 'written', absent: { evidence: 'expected none' } } });
  const result = closeWith(run, closingNodes({ audit: { status: 'completed', values: childWithFindings(run) } }));
  assert.equal(result.stdout, 'RUN-COMPLETE\n');
});

test('a hand-edited absence with no reason sanctions nothing', t => {
  const run = frozen(t);
  put(run.dir, 'analysis/intake.md');
  put(run.dir, 'outputs/summary.md');
  closeWith(run, closingNodes({ audit: { status: 'completed', values: childWithFindings(run) } }));
  fs.appendFileSync(run.state, 'node_summaries:\n  report:\n    absent:\n      evidence: ""\n');
  const result = complete(run);
  assert.equal(result.stdout, 'missing-artifact: report outputs/evidence\nRUN-COMPLETE\n');
});

// ---------------------------------------------------------------------------
// a real development run, replayed against the shipped definition
// ---------------------------------------------------------------------------

/**
 * The attended development run the fixture was taken from: its state as it
 * recorded it, and its task directory with every file it wrote (emptied). The
 * run is frozen afresh against the shipped `development.yml`, so the fixture
 * does not stale when the definition's hash moves, and then replays the
 * recorded node outcomes and summaries in one closing write. `absent` is laid
 * over the recorded summaries by node id. A recorded node the shipped
 * definition no longer has is left out of the replay: the run recorded it,
 * the graph it is replayed against has no such node to write.
 *
 * The recorded run predates two changes of the graph. The audit and
 * browser-check choices were values of `specification` and
 * `verification-options`; those values are dropped from the task nodes. And
 * the specification gate stood before the audit, with an approval of the
 * audit's own after it; the audit now runs before the one specification
 * approval, whose continue goes on to planning, so the recorded answer is
 * replayed as that continue and the audit's own approval, which the shipped
 * graph no longer has, is left out.
 */
const MOVED_VALUES = { specification: ['spec_audit_enabled'], 'verification-options': ['browser_tests_enabled'] };
const SPLIT_ANSWERS = { 'specification-approval': { 'continue-past-specification': 'continue-to-planning' } };

function replayRecorded(t, absent = {}) {
  const run = scratch(t, { fixture: 'free-delivery-threshold', name: '2026-09-30-free-delivery-threshold-per-country' });
  const recorded = parse(fs.readFileSync(path.join(run.dir, 'recorded-state.yml'), 'utf8'));
  freeze(run, {
    definition: path.join(ENGINE_DIR, 'workflows/development.yml'),
    inputs: { ...recorded.orchestrator.options.inputs },
  });
  const shipped = new Set(Object.keys(readState(run).workflow.nodes));
  const nodes = {};
  for (const [id, entry] of Object.entries(recorded.workflow.nodes)) {
    if (!shipped.has(id)) continue;
    const values = entry.values ? { ...entry.values } : null;
    for (const key of MOVED_VALUES[id] ?? []) delete values?.[key];
    nodes[id] = { status: entry.status, ...(values ? { values } : {}) };
  }
  const summaries = {};
  for (const [id, summary] of Object.entries(recorded.node_summaries)) {
    if (!shipped.has(id)) continue;
    summaries[id] = JSON.parse(JSON.stringify(summary));
    if (Object.hasOwn(absent, id)) summaries[id].absent = absent[id];
    const answer = SPLIT_ANSWERS[id]?.[summaries[id].answer];
    if (answer) summaries[id].answer = answer;
  }
  write(run, { task: { status: recorded.task.status }, nodes, node_summaries: summaries });
  return run;
}

test('recorded run: as it closed, six conditional artifacts and the two explainers it predates read as missing', t => {
  const result = complete(replayRecorded(t));
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, [
    'missing-artifact: intake analysis/architecture-context',
    'missing-artifact: intake analysis/design-context/INDEX.md',
    'missing-artifact: intake analysis/research-context',
    'missing-artifact: intake analysis/work-context',
    'missing-artifact: spec-audit implementation/spec-explainer.html',
    'missing-artifact: planning implementation/visual-coverage.md',
    'missing-artifact: implementation implementation/test-suite-results.md',
    'missing-artifact: finalization verification/change-explainer.html',
    'RUN-COMPLETE',
    '',
  ].join('\n'));
});

test('recorded run: with the absences its nodes sanction recorded, it ends on RUN-COMPLETE alone', t => {
  const run = replayRecorded(t, {
    intake: {
      research_context: 'no research was passed in',
      design_index: 'no design context was passed in',
      architecture_context: 'no architecture was passed in',
      work_context: 'no context pack was passed in',
    },
    planning: { visual_coverage: 'no design index exists, so there is nothing to cover' },
    implementation: { test_results: 'the suite results were written by the verification step only' },
    'spec-audit': { explainer: 'HTML output is off for this run.' },
    finalization: { explainer: 'HTML output is off for this run.' },
  });
  const result = complete(run);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'RUN-COMPLETE\n');
  assert.equal(result.stderr, WRAP_UP);
});

// ---------------------------------------------------------------------------
// the wrap-up pointer: a terminal driver only, and none for a child run
// ---------------------------------------------------------------------------

test('wrap-up: a terminal-driver run prints the pointer, and a stopped run does too', t => {
  const run = ended(t, { task: { status: 'completed' }, nodes: SAMPLE_DONE }, { orchestrator: { driver: { kind: 'terminal' } } });
  const result = complete(run);
  assert.equal(result.stdout, 'RUN-COMPLETE\n');
  assert.equal(result.stderr, WRAP_UP);
});

test('wrap-up: a child run prints the child line, never the pointer', t => {
  const { child } = subRun(t);
  put(child.dir, 'analysis/findings.md');
  const result = closeWith(child, { scan: { status: 'completed', values: { blocking: false } } });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, CHILD_LINE);
  assert.ok(!result.stderr.includes('rules:'));
});

test('wrap-up: nothing is printed under a cockpit driver, and a failed run prints none', t => {
  const driven = ended(t, { task: { status: 'completed' }, nodes: SAMPLE_DONE }, { orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } });
  const result = complete(driven);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
  const failed = ended(t, {
    task: { status: 'failed' },
    nodes: { analysis: { status: 'completed' }, implementation: { status: 'failed' }, research: { status: 'failed' } },
  });
  assert.ok(!complete(failed).stderr.includes('wrap-up'));
});

test('--json: one line above the marker holds the lines left open of a completed top-level run, and the marker alone for any other ending', t => {
  const facts = (run, extra = []) => {
    const plain = complete(run, extra);
    const result = complete(run, [...extra, '--json']);
    const lines = result.stdout.trimEnd().split('\n');
    const json = lines.splice(-2, 1)[0];
    assert.deepEqual([result.code, result.stderr, `${lines.join('\n')}\n`], [plain.code, plain.stderr, plain.stdout], 'everything else is as without the flag');
    assert.equal(JSON.parse(json).marker, lines.at(-1), 'the marker stays last');
    return JSON.parse(json);
  };
  const done = { task: { status: 'completed' }, nodes: SAMPLE_DONE };
  const cockpit = { orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } };
  // The approval was given with the first line of a change to the analysis not done.
  const change = { approval: { decisions: [
    { option: 'revise', by: 'operator', attempt: 1, reruns: 'analysis', note: 'Add a price list\nFix section 2', at: '2026-01-05T09:00:00Z' },
    { option: 'approve', by: 'operator', at: '2026-01-05T10:00:00Z' },
  ] }, analysis: { change_replies: [{ line: 1, result: 'not_done', reason: 'No prices yet.', gate: 'approval', revision: 1 }, { line: 2, result: 'done', reason: 'It has its table.', gate: 'approval', revision: 1 }] } };
  const left = (run, more = {}) => {
    const doc = parse(fs.readFileSync(run.state, 'utf8'));
    const text = fs.readFileSync(run.state, 'utf8').replace(/^node_summaries:[^]*?(?=^\S)/m, '');
    const summaries = { ...doc.node_summaries, analysis: { ...doc.node_summaries?.analysis, ...change.analysis }, approval: change.approval, ...more };
    fs.writeFileSync(run.state, `${text}node_summaries: ${JSON.stringify(summaries)}\n`);
    return run;
  };
  const line = { gate: 'approval', line: 1, text: 'Add a price list', before: 'not_done', sentence: 'The change "Add a price list" was left not done, and no later step has said it is done.' };

  assert.deepEqual(facts(left(ended(t, done, cockpit))), { marker: 'RUN-COMPLETE', asked_earlier: [line] });
  assert.deepEqual(facts(left(ended(t, done))), { marker: 'RUN-COMPLETE', asked_earlier: [line] }, 'under the terminal too');
  assert.deepEqual(facts(ended(t, done, cockpit)), { marker: 'RUN-COMPLETE', asked_earlier: [] }, 'nothing open');

  const said = (result, reason) => ({ change_replies: [{ line: 1, result, reason, gate: 'approval', revision: 1, attempt: 1 }] });
  const finished = { gate: 'approval', line: 1, text: 'Add a price list', before: 'not_done', result: 'done', reason: 'Five prices.', also: { result: 'partly', reason: 'Two are old.' },
    sentence: 'The change "Add a price list" is now done — Five prices. A later step said partly done — Two are old.' };
  assert.deepEqual(facts(left(ended(t, done, cockpit), { implementation: said('done', 'Five prices.'), research: said('partly', 'Two are old.') })).asked_earlier, [finished], 'done, beside what a step after that said');

  const dispatched = left(ended(t, done, { orchestrator: DISPATCH('c') }));
  assert.deepEqual(facts(dispatched), { marker: 'RUN-FAILED: closeout-unpublished' }, 'without the outbox and the dispatch id the close is refused');
  const outbox = path.join(dispatched.root, 'outbox');
  publishOutbox(outbox, 'd-1', 'closeout', { grade: 'success', summary: 'done' });
  assert.deepEqual(facts(dispatched, [`--outbox=${outbox}`, '--dispatch-id=d-1']).asked_earlier, [line]);

  const child = left(ended(t, done, cockpit));
  fs.writeFileSync(child.state, fs.readFileSync(child.state, 'utf8').replace(/^orchestrator:\r?\n/m, all => `${all}  parent: {state: ../parent/orchestrator-state.yml, node: child}\n`));
  assert.deepEqual(facts(child), { marker: 'RUN-COMPLETE' }, 'a child run');
  const stopped = { task: { status: 'stopped' }, nodes: { analysis: { status: 'completed' }, approval: { status: 'completed' }, implementation: { status: 'stopped' }, research: { status: 'stopped' } } };
  assert.deepEqual(facts(left(ended(t, stopped, cockpit))), { marker: 'RUN-COMPLETE' }, 'a stopped run');
  const failed = facts(left(ended(t, { task: { status: 'failed' }, nodes: { analysis: { status: 'completed' }, implementation: { status: 'failed' }, research: { status: 'failed' } } }, cockpit)));
  assert.deepEqual(Object.keys(failed), ['marker']);
  assert.match(failed.marker, /^RUN-FAILED: /);
  const running = scratch(t);
  freeze(running);
  assert.deepEqual(facts(running), { marker: 'RUN-FAILED: run-not-ended' }, 'a refused one');
});

test('run-complete: the wrap-up line names the six sections writing-state.md labels, in its order', () => {
  const text = fs.readFileSync(path.join(ENGINE_DIR, 'references/writing-state.md'), 'utf8').replace(/\r\n?/g, '\n');
  const section = text.split('\n## Ending the run — the wrap-up\n')[1].split('\n## ')[0];
  const labels = [...section.matchAll(/^- \*\*([^*]+):\*\*/gm)].map(match => match[1]);
  assert.equal(labels.length, 6, labels.join(', '));
  assert.ok(WRAP_UP.startsWith(`wrap-up sections: ${labels.join(', ')} — `), `${labels.join(', ')} vs ${WRAP_UP}`);
});

// The wrap-up carries the run's standard candidate lines, as the store's close prints them.

const CANDIDATES = path.join(ENGINE_DIR, '..', 'standards-update', 'scripts', 'candidates.mjs');

/**
 * The store script's verb for `run`, its tasks folder named, so the store is the
 * scratch project's, and from the run's checkout, as `complete` runs: it names
 * the store relative to that folder.
 */
const candidates = (run, verbName) => runScript(CANDIDATES, [verbName, `--run=${run.dir}`, `--tasks=${path.join(run.root, '.maister', 'tasks')}`], undefined, {}, run.root);

/** Write `doc` as the run's candidates file and file it in the project's store, as finalization does. */
function filedCandidates(run, doc) {
  fs.writeFileSync(path.join(run.dir, 'standard-candidates.json'), JSON.stringify({ version: 3, ...doc }));
  const filed = runScript(CANDIDATES, ['file', `--run=${run.dir}`, `--tasks=${path.join(run.root, '.maister', 'tasks')}`]);
  assert.equal(filed.code, 0, filed.stderr);
}

const LESSON = {
  id: 'c1', label: 'Reject bad options early', line: '- Reject a bad option before the database opens — why: it left a lock behind; where: every command',
  action: 'new', destination: 'standards/global/conventions.md', evidence: 'group 1',
};

test('wrap-up: a run that filed standard candidates prints their lines after the pointer, on stderr, as the store\'s close prints them', t => {
  const run = ended(t, { task: { status: 'completed' }, nodes: SAMPLE_DONE });
  filedCandidates(run, { candidates: [LESSON], already_held: [{ line: '- Held — why: x', held_by: 'standards/global/errors.md § Errors' }] });
  const close = candidates(run, 'close');
  assert.equal(close.code, 0, close.stderr);
  assert.match(close.stdout, /^Standard candidates of development\/2026-01-05-sample \(/);
  assert.match(close.stdout, /\n- New, seen in 1 run: Reject bad options early → /);
  assert.equal(close.stdout.split('\n').filter(Boolean).length, 3);
  const result = complete(run);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'RUN-COMPLETE\n', 'stdout stays the marker');
  assert.equal(result.stderr, WRAP_UP + close.stdout);
});

test('wrap-up: a run that filed nothing prints the pointer alone, and a candidates file the store cannot read is a warning', t => {
  const empty = ended(t, { task: { status: 'completed' }, nodes: SAMPLE_DONE });
  filedCandidates(empty, { candidates: [] });
  assert.equal(complete(empty).stderr, WRAP_UP);

  const broken = ended(t, { task: { status: 'completed' }, nodes: SAMPLE_DONE });
  fs.writeFileSync(path.join(broken.dir, 'standard-candidates.json'), '{ not json');
  const result = complete(broken);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'RUN-COMPLETE\n');
  const [pointer, ...rest] = result.stderr.split('\n').filter(Boolean);
  assert.equal(`${pointer}\n`, WRAP_UP);
  assert.equal(rest.length, 1, result.stderr);
  assert.match(rest[0], /^warning: candidates: .*standard-candidates\.json: could not read the candidates/);
});

test('wrap-up: a child run and a driven run print no candidate lines', t => {
  const { child } = subRun(t);
  put(child.dir, 'analysis/findings.md');
  filedCandidates(child, { candidates: [LESSON] });
  const closed = closeWith(child, { scan: { status: 'completed', values: { blocking: false } } });
  assert.equal(closed.code, 0, closed.stderr);
  assert.equal(closed.stderr, CHILD_LINE);

  const driven = ended(t, { task: { status: 'completed' }, nodes: SAMPLE_DONE }, { orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } });
  filedCandidates(driven, { candidates: [LESSON] });
  const result = complete(driven);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
});

test('a node recorded skipped with no summary owes no artifact and no companion at the close', t => {
  const run = scratch(t, { type: 'closing', name: '2026-01-05-skip-reads' });
  const definition = path.join(run.root, 'skip-reads.yml');
  fs.writeFileSync(definition, [
    'name: skip-reads',
    'version: 1',
    'html_companions:',
    '  draft: [doc]',
    '  extra: [notes]',
    'nodes:',
    '  draft:',
    '    uses: direct:draft',
    '    needs: []',
    '    outputs:',
    '      artifacts: {doc: outputs/draft.md}',
    '      values: {wide: bool}',
    '  extra:',
    '    uses: direct:extra',
    '    needs: [draft]',
    '    when: "${draft.values.wide}"',
    '    outputs:',
    '      artifacts: {notes: outputs/extra.md}',
    '  wrap-up:',
    '    uses: direct:wrap-up',
    '    needs: [extra]',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(run.root, 'skip-reads.md'),
    ['# Skip reads', '', '## `draft`', '', 'Draft.', '', '## `extra`', '', 'Extra.', '', '## `wrap-up`', '', 'Wrap up.', ''].join('\n'));
  freeze(run, { definition, orchestrator: { options: { html_output: true } } });
  put(run.dir, 'outputs/draft.md');
  put(run.dir, 'outputs/draft.html');
  write(run, { nodes: { draft: { status: 'completed', values: { wide: false } } }, node_summaries: { draft: { summary: 'Drafted.' } } });
  write(run, { nodes: { extra: { status: 'skipped' } } });
  assert.equal(Object.hasOwn(readState(run).node_summaries, 'extra'), false);
  write(run, { task: { status: 'completed' }, nodes: { 'wrap-up': { status: 'completed' } } });
  const result = complete(run);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'RUN-COMPLETE\n');
  assert.doesNotMatch(result.stdout + result.stderr, /missing-(artifact|companion)/);
});

// ---------------------------------------------------------------------------
// a completed run's commit message credits no tool and no co-author

const MESSAGE = 'Show the status on the book page\n\nThe status sits beside the title.\n';

/** The sample ended as `patch` says, with `text` as the commit message it left. */
function endedWithMessage(t, text, patch = { task: { status: 'completed' }, nodes: SAMPLE_DONE }, options = {}) {
  const run = ended(t, patch, options);
  fs.writeFileSync(path.join(run.dir, 'commit-message.txt'), text);
  return run;
}

test('commit message: each attribution form is refused with the line quoted, and deleting it completes the run', t => {
  const forms = [
    'Co-Authored-By: Some Tool <noreply@example.com>',
    'co-authored-by: Some Tool <noreply@example.com>',
    '\u{1F916} Generated with [Some Tool](https://example.com)',
    'Some-Session: https://example.com/session/1',
  ];
  for (const line of forms) {
    const run = endedWithMessage(t, `${MESSAGE}\n${line}\n`);
    const result = complete(run);
    assert.equal(result.code, 1, line);
    assert.equal(result.stdout, 'RUN-FAILED: commit-message-attribution\n', line);
    assert.ok(result.stderr.includes(JSON.stringify(line)), result.stderr);
    assert.match(result.stderr, /commit-message\.txt ends with an attribution line .* Delete that line from the file/);
    assert.match(result.stderr, /If a commit already carries this message, do not commit again or change that commit: .* tell the person which commit carries the lines/);
    fs.writeFileSync(path.join(run.dir, 'commit-message.txt'), MESSAGE);
    assert.equal(complete(run).stdout, 'RUN-COMPLETE\n', 'nothing but the file had to change');
  }
});

test('commit message: every line of the closing block is named, past other trailers, links and a closing fence', t => {
  const run = endedWithMessage(t, `${MESSAGE}\r\nGenerated with Some Tool\r\n\r\nCo-Authored-By: A <a@example.com>\r\nRefs: #12\r\nhttps://example.com/x\r\n\`\`\`\r\n`);
  const { stderr } = complete(run);
  assert.match(stderr, /ends with attribution lines .*"Generated with Some Tool", "Co-Authored-By: A <a@example\.com>"\. Delete those lines/);
});

test('commit message: a clean one, other trailers, a sentence about one and none at all complete', t => {
  for (const text of [
    MESSAGE,
    `${MESSAGE}\nRefs: #12\nSigned-off-by: Ann <ann@example.com>\n`,
    'Strip the trailers\n\nCo-authored-by: lines are dropped on import.\nGenerated with the old script, they were never right.\nThe importer now skips them.\n',
    '',
  ]) {
    assert.equal(complete(endedWithMessage(t, text)).stdout, 'RUN-COMPLETE\n', text);
  }
});

test('commit message: --attribution-asked-by keeps the line when it names a file of the project, and nothing else does', t => {
  const run = endedWithMessage(t, `${MESSAGE}\nCo-Authored-By: A <a@example.com>\n`);
  fs.writeFileSync(path.join(run.root, 'CONTRIBUTING.md'), 'Credit the tool with a Co-Authored-By trailer.\n');
  const outside = path.join(path.dirname(run.root), path.basename(run.root) + '-elsewhere.md');
  fs.writeFileSync(outside, '');
  t.after(() => fs.rmSync(outside, { force: true }));
  for (const file of ['NOTHING.md', '.', outside, '']) {
    const result = complete(run, [`--attribution-asked-by=${file}`]);
    assert.equal(lastLine(result.stdout), 'RUN-FAILED: commit-message-attribution', file);
    assert.ok(result.stderr.includes(`was given ${JSON.stringify(file)}, which is not a file in the project`), result.stderr);
  }
  assert.equal(complete(run, ['--attribution-asked-by=CONTRIBUTING.md']).stdout, 'RUN-COMPLETE\n');
});

test('commit message: a line the task holds word for word is the person\'s own; any other is still refused', t => {
  const asked = 'Co-Authored-By: Jo Kim <jo@example.com>';
  const description = `Show the status on the book page. End the commit message with the line ${asked}`;
  const withTask = text => endedWithMessage(t, text, undefined, { task: { description } });
  assert.equal(complete(withTask(`${MESSAGE}\n${asked}\n`)).stdout, 'RUN-COMPLETE\n');
  assert.equal(complete(withTask(`${MESSAGE}\nCo-authored-by:  Jo Kim <jo@example.com>\n`)).stdout, 'RUN-COMPLETE\n', 'case and spacing aside');
  const result = complete(withTask(`${MESSAGE}\n${asked}\nCo-Authored-By: Some Tool <noreply@example.com>\n`));
  assert.equal(result.stdout, 'RUN-FAILED: commit-message-attribution\n');
  assert.match(result.stderr, /ends with an attribution line neither the task nor the project asked for: "Co-Authored-By: Some Tool <noreply@example\.com>"\. Delete that line/);
});

test('commit message: only a completed run is judged, and before its close-out', t => {
  const line = `${MESSAGE}\nCo-Authored-By: A <a@example.com>\n`;
  const stopped = endedWithMessage(t, line, {
    task: { status: 'stopped' },
    nodes: { analysis: { status: 'completed' }, approval: { status: 'completed' }, implementation: { status: 'stopped' }, research: { status: 'stopped' } },
  });
  assert.equal(lastLine(complete(stopped).stdout), 'RUN-COMPLETE');
  const dispatched = endedWithMessage(t, line, undefined, { orchestrator: { driver: { kind: 'dispatch' } } });
  assert.equal(lastLine(complete(dispatched).stdout), 'RUN-FAILED: commit-message-attribution');
});
