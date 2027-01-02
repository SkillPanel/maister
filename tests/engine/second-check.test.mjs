import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, freezePatch, git, gitScratch, landedRequest, readDashboard, readState, run as runEngine, suspendingEngine, verb, write } from '../helpers.mjs';
import { detailsPicker } from '../../plugins/maister/skills/workflow-engine/scripts/lib/checkpoint.mjs';
import { secondCheckDetails, secondCheckLines } from '../../plugins/maister/skills/workflow-engine/scripts/lib/second-check-shown.mjs';

// A second check is a run of its own that checks a finished run's change
// again. These tests start one over a first run built in a git project, hand
// it reviewer files as a check would leave them, and read what a person, a
// dashboard and a driver are shown.

const PERFORMANCE = path.join(ENGINE_DIR, 'workflows/performance.yml');
const SECOND = path.join(ENGINE_DIR, 'workflows/second-check.yml');
const FIRST = '.maister/tasks/performance/2026-01-02-export';
const REVIEWS = ['spec', 'code-risk', 'simplicity', 'test-suite'];

const RISKS = [
  { risk: 'A failed export leaves an empty file behind', tag: 'open', change: 'remove the file on failure' },
  { risk: 'Nobody has seen the page in a browser', tag: 'open', why: 'not-seen' },
];
const ISSUES = [
  { id: 1, severity: 'warning', source: 'code-risk', description: 'The pdf package is not installed', fixable: true, risky: false, fixed: false },
  { id: 2, severity: 'info', source: 'simplicity', description: 'Already put right', fixable: true, risky: false, fixed: true },
];

const put = (root, file, text) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), typeof text === 'string' ? text : JSON.stringify(text, null, 2));
};

/**
 * A finished performance run in a git project: its change is `src/export.mjs`,
 * checked by a real review brief, and its record holds `issues` and `risks`.
 */
function firstRun(t, { issues = ISSUES, risks = RISKS, early = [], status = 'completed', task = {}, brief = true, checked = true, patch = {} } = {}) {
  const run = gitScratch(t, { 'src/export.mjs': 'one\n', 'src/other.mjs': 'other\n', '.gitignore': '.maister/\n' }, { type: 'performance', name: '2026-01-02-export' });
  const frozen = freezePatch({ definition: PERFORMANCE, inputs: { task_description: 'Export' }, task: { title: 'Report export', ...task } });
  write(run, frozen.patch);
  put(run.dir, 'implementation/spec.md', '# Spec\n\n## Core Requirements\n\n1. Export works\n');
  put(run.dir, 'implementation/implementation-plan.md', '# Plan\n\n### Task Group 1: Export\n\n- [x] 1.0 Export\n');
  put(run.dir, 'implementation/work-log.md', '# Work log\n\nChanged `src/export.mjs`.\n');
  put(run.root, 'src/export.mjs', 'two\n');
  if (brief) {
    assert.equal(verb(['review-brief', `--state=${run.state}`]).code, 0);
    put(run.dir, 'verification/findings-1.json', {});
    put(run.dir, 'verification/findings.json', { findings: issues.map(issue => ({ id: issue.id, location: { path: 'src/export.mjs', line: 1 } })) });
  }
  // The end is written by hand: how a run gets there is other tests' business.
  let text = fs.readFileSync(run.state, 'utf8');
  if (checked) text = text.replace(/(\n {4}verification: \{[^\n]*status: )pending/, '$1completed');
  text = text.replace(/(\n {2}status: )in_progress/, `$1${status}`);
  text += `node_summaries:\n  specification: ${JSON.stringify({ status: 'completed', summary: 'Specified.', risks: early })}\n`
    + `  verification: ${JSON.stringify({ status: 'completed', headline: 'Checked.', summary: 'Checked.', risks })}\n`;
  if (checked) text += `verification_context:\n  node: verification\n  last_status: passed_with_issues\n  issues_found: ${JSON.stringify(issues)}\n`;
  fs.writeFileSync(run.state, text);
  return Object.assign(run, { path: FIRST });
}

/** Start a second check of `given`; the run and the write's result. */
function start(first, { given = FIRST, name = '2026-01-05-again', orchestrator = {}, task = {}, env = {} } = {}) {
  const dir = path.join(first.root, '.maister/tasks/second-check', name);
  const run = { root: first.root, dir, name, state: path.join(dir, 'orchestrator-state.yml') };
  const { patch } = freezePatch({ definition: SECOND, inputs: { run: given }, orchestrator, task });
  return { run, result: verb(['write-state', `--state=${run.state}`], patch, env, first.root) };
}

function started(first, options) {
  const { run, result } = start(first, options);
  assert.equal(result.code, 0, result.stderr);
  return run;
}

function brief(run) {
  const result = verb(['review-brief', `--state=${run.state}`]);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(fs.readFileSync(path.join(run.dir, 'verification/review-brief-1.json'), 'utf8'));
}

const finding = (id, title, extra = {}) => ({ id, severity: 'warning', category: 'correctness', location: { path: 'src/export.mjs', line: 1 }, title, evidence: title, fixable: true, risky: false, suggestion: 'fix it', ...extra });

/** One cycle: every review but `without` leaves its file, the code risk review with `answers` and `findings`. */
function check(run, answers, { findings = [], without = [] } = {}) {
  for (const stem of REVIEWS.filter(each => !without.includes(each))) {
    put(run.dir, `verification/${stem}-findings.json`, {
      reviewer: stem, cycle: 1, mode: 'full', findings: stem === 'code-risk' ? findings : [],
      ...(stem === 'code-risk' ? { first_points: answers } : {}),
      ...(stem === 'test-suite' ? { tests: { status: 'passed', passed: 3, failed: 0, errors: 0, skipped: 0, command: 'npm test' }, checks: [] } : {}),
    });
  }
  assert.equal(verb(['review-brief', `--state=${run.state}`, '--refresh']).code, 0);
  const result = verb(['findings-merge', `--state=${run.state}`]);
  assert.equal(result.code, 0, result.stderr);
  return result;
}

const recorded = run => readState(run).node_summaries?.verification?.second_check ?? null;
const byId = run => Object.fromEntries(recorded(run).points.map(point => [point.id, point]));

function close(run, risks = [], extra = {}) {
  put(run.dir, 'verification/implementation-verification.md', '# Report\n\n## TL;DR\nThe export works.\n');
  return verb(['write-state', `--state=${run.state}`], {
    verification_context: { node: 'verification', last_status: 'passed_with_issues' },
    nodes: { verification: { status: 'completed' } },
    node_summaries: { verification: { status: 'completed', headline: 'The export works.', summary: 'The check ran again.', risks, ...extra } },
  });
}

function gate(run, ...flags) {
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=verification-approval', ...flags]);
  assert.equal(result.code, 0, result.stderr);
  return result.stdout;
}

/** Every file below `dir` with its hash and time of change. */
function hashes(dir) {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(each => each.isFile()).map(each => {
    const file = path.join(each.parentPath ?? each.path, each.name);
    return `${path.relative(dir, file)} ${crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')} ${fs.statSync(file).mtimeMs}`;
  }).sort();
}

const ran = shows => ({ ran: 'npm test', shows });

// --- the start ------------------------------------------------------------

test('a second check records the run it checks and takes over its start commit', t => {
  const first = firstRun(t);
  const run = started(first);
  const state = readState(run);
  assert.deepEqual(state.task.second_check, { run: FIRST, title: 'Report export', workflow: 'performance' });
  assert.equal(state.task.title, 'Second check: Report export');
  git(first.root, ['commit', '-qam', 'later']);
  assert.equal(state.task.base_commit.sha, readState(first).task.base_commit.sha);
});

test('a patch never sets which run is checked', t => {
  const first = firstRun(t);
  const run = started(first);
  const result = write(run, { task: { second_check: { run: 'elsewhere' } } });
  assert.match(result.stderr, /ignored the supplied task\.second_check/);
  assert.equal(readState(run).task.second_check.run, FIRST);
});

const refusals = [
  ['no-run', 'There is no run at .maister/tasks/performance/nothing;', () => ({ given: '.maister/tasks/performance/nothing' })],
  ['older-run', 'That run was started on the 2.x plugin', first => { fs.writeFileSync(first.state, 'task:\n  title: Old\n  status: completed\n'); }],
  ['not-ended', '"Report export" has not ended yet; finish it first', null, { status: 'in_progress' }],
  ['no-check', '"Report export" holds no finished check of a code change', null, { checked: false }],
  ['no-base', 'The first run did not record the commit it started from', first => {
    fs.writeFileSync(first.state, fs.readFileSync(first.state, 'utf8').replace(/\n {2}base_commit:[^\n]*/, ''));
  }],
  ['base-gone', 'is no longer in this repository.', first => {
    fs.writeFileSync(first.state, fs.readFileSync(first.state, 'utf8').replace(/(base_commit: \{ ?sha: "?)[0-9a-f]{40}/, `$1${'ab'.repeat(20)}`));
  }],
  ['base-elsewhere', 'is not in the history of what is checked out here', first => {
    git(first.root, ['checkout', '-q', '--orphan', 'apart']);
    git(first.root, ['commit', '-qm', 'apart']);
  }],
  ['no-change', 'Nothing here differs from the commit the first run started from', first => put(first.root, 'src/export.mjs', 'one\n')],
];
for (const [code, sentence, arrange, options = {}] of refusals) {
  test(`nothing is started when there is nothing to check: ${code}`, t => {
    const first = firstRun(t, options);
    const { run, result } = start(first, arrange?.(first) ?? {});
    assert.notEqual(result.code, 0);
    assert.ok(`${result.stdout}${result.stderr}`.includes(`second-check-${code}`), result.stderr);
    assert.ok(`${result.stdout}${result.stderr}`.includes(sentence), result.stderr);
    assert.match(`${result.stdout}${result.stderr}`, /Nothing was started\./);
    assert.equal(fs.existsSync(run.state), false);
  });
}

/** What the first run's record says of its check, put in place of its result. */
const checkedAs = (first, context) => fs.writeFileSync(first.state, fs.readFileSync(first.state, 'utf8').replace(/verification_context:\n[\s\S]*$/, context));
const NO_RESULT = 'The first run recorded no result of its check, so nothing is known of what that check said';

test('a run whose completed check recorded no result is checked, and that is said at the start and wherever the check is shown', t => {
  for (const status of ['', '  last_status: null\n']) {
    const first = firstRun(t, { risks: [] });
    checkedAs(first, `verification_context:\n  node: verification\n${status}`);
    const { run, result } = start(first);
    assert.equal(result.code, 0, result.stderr);
    assert.ok(`${result.stdout}${result.stderr}`.includes(NO_RESULT), result.stderr);
    brief(run);
    check(run, []);
    close(run);
    assert.equal(recorded(run).no_first_result, true);
    const { lines } = JSON.parse(gate(run, '--checkpoint')).second_check;
    assert.equal(lines[1], `${NO_RESULT}.`);
    assert.equal(lines.at(-1), 'It has no open points on record.');
    for (const profile of ['rich', 'plain']) assert.ok(JSON.parse(gate(run, '--json', `--picker=${profile}`)).question.includes(`${NO_RESULT}.`), profile);
    assert.ok(JSON.stringify(readDashboard(run)).includes(NO_RESULT));
  }
});

test('a first check that recorded no result but its issues is said to have recorded those, open or fixed', t => {
  for (const [issues, said] of [[ISSUES.slice(0, 1), 'only the issue it found'], [[{ ...ISSUES[0], fixed: true }, { ...ISSUES[0], id: 2, fixed: true }], 'only the 2 issues it found']]) {
    const first = firstRun(t, { risks: [], issues });
    fs.writeFileSync(first.state, fs.readFileSync(first.state, 'utf8').replace(/^ {2}last_status:.*\n/m, ''));
    const { run, result } = start(first);
    assert.equal(result.code, 0, result.stderr);
    const line = `The first run recorded no result of its check, ${said}`;
    assert.ok(`${result.stdout}${result.stderr}`.includes(line), result.stderr);
    brief(run);
    check(run, []);
    close(run);
    assert.equal(recorded(run).first_issues, issues.length);
    assert.equal(JSON.parse(gate(run, '--checkpoint')).second_check.lines[1], `${line}.`);
    assert.doesNotMatch(gate(run, '--checkpoint'), /nothing is known/);
  }
});

test('the guide has the session say in its first message that the first run recorded no result', () => {
  const guide = fs.readFileSync(path.join(ENGINE_DIR, '../second-check/SKILL.md'), 'utf8').replace(/\s+/g, ' ');
  assert.ok(guide.includes("When its `note:` says the first run recorded no result of its check, tell the person so in your first message, in the note's words."));
});

test('a long point leaves the closing option its words that closing is not recommended', t => {
  const risk = `When the export times out half way the rows written so far are kept${', the rest is dropped without a word'.repeat(4)}`;
  const run = started(firstRun(t, { risks: [{ risk, tag: 'open', holds: 'now', why: 'data' }], issues: [] }));
  brief(run);
  check(run, []);
  close(run);
  const [option] = JSON.parse(gate(run, '--json', '--picker=rich')).options;
  assert.match(option.description, /Not recommended: A point to settle first is still open: When the export times out/);
  assert.ok(option.description.length <= 300);
});

test('a run that recorded a result says nothing of a missing one', t => {
  const first = firstRun(t);
  const { run, result } = start(first);
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /recorded no result/);
  brief(run);
  check(run, []);
  close(run);
  assert.equal(Object.hasOwn(recorded(run), 'no_first_result'), false);
  assert.doesNotMatch(gate(run, '--checkpoint'), /recorded no result/);
});

for (const [name, context, options] of [
  ['no step is named', 'verification_context:\n  issues_found: []\n', {}],
  ['the named step is none of the run\'s', 'verification_context:\n  node: elsewhere\n', {}],
  ['the named step is not completed', 'verification_context:\n  node: resolution\n', {}],
  ['there is no record of a check', '', {}],
]) {
  test(`without a result the start is still refused where ${name}`, t => {
    const first = firstRun(t, options);
    checkedAs(first, context);
    const { run, result } = start(first);
    assert.notEqual(result.code, 0);
    assert.ok(result.stderr.includes('"Report export" holds no finished check of a code change, so there is nothing to check again. Nothing was started.'), result.stderr);
    assert.equal(fs.existsSync(run.state), false);
  });
}

test('a second check git refuses to read for says to try once more outside the sandbox, and only then that it cannot start', t => {
  const first = firstRun(t);
  const empty = path.join(first.root, '.maister/no-git');
  fs.mkdirSync(empty);
  const { run, result } = start(first, { env: { PATH: empty } });
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /second-check-git: git can't read this repository \(git could not be started: [^\n]*\), so there is nothing to compare\. If the host can run a command outside its sandbox, run this same call once more there, asking for its permission as usual\. If that is refused or fails too, the second check can't start: tell the person so\. Nothing was started\./);
  assert.equal(fs.existsSync(run.state), false);
  // Outside git no second try helps, so none is offered.
  fs.renameSync(path.join(first.root, '.git'), path.join(first.root, '.maister/was-git'));
  const outside = start(first).result;
  assert.match(outside.stderr, /second-check-git: git can't read this repository \(it is not inside one\), so there is nothing to compare\. Nothing was started\./);
});

test('a run of another checkout is refused with the place to start from', t => {
  const [here, there] = [firstRun(t), firstRun(t)];
  const { result } = start(here, { given: there.dir });
  assert.match(`${result.stdout}${result.stderr}`, /second-check-other-checkout[\s\S]*belongs to another checkout/);
});

test('one second check of a run is open at a time', t => {
  const first = firstRun(t);
  started(first);
  const { result } = start(first, { name: '2026-01-06-more' });
  assert.match(`${result.stdout}${result.stderr}`, /second-check-open[\s\S]*A second check of "Report export" is still open; go on with it: \/maister:second-check \.maister\/tasks\/second-check\/2026-01-05-again\./);
});

// --- what is looked at ----------------------------------------------------

test('the same files under a later commit read as the same, and the commit is named', t => {
  const first = firstRun(t);
  git(first.root, ['commit', '-qam', 'the change']);
  const run = started(first);
  const { second_check: second } = brief(run);
  assert.equal(second.compared, 'same');
  assert.equal(second.commit, git(first.root, ['rev-parse', 'HEAD']).trim());
  assert.equal(second.uncommitted_count, 0);
});

test('a moved worktree and uncommitted files are named', t => {
  const first = firstRun(t);
  git(first.root, ['commit', '-qam', 'the change']);
  put(first.root, 'src/export.mjs', 'three\n');
  const { second_check: second, changed } = brief(started(first));
  assert.equal(second.compared, 'changed');
  assert.match(secondCheckDetails(second).notes[0], /^Files git ignores, such as installed packages, are not compared\.$/);
  assert.doesNotMatch(secondCheckLines(second, { title: 'Export', workflow: 'development' }).join(' '), /git ignores/);
  assert.deepEqual(second.changed, ['src/export.mjs']);
  assert.deepEqual(second.uncommitted, ['src/export.mjs']);
  assert.equal(changed.find(entry => entry.path === 'src/export.mjs').since_first_check, true);
});

test('changed since names every file that is read and differs from the first check, whatever happened to it', t => {
  const commit = root => { git(root, ['add', '-A']); git(root, ['commit', '-qm', 'later work']); };
  const kinds = {
    'new and not committed': [root => put(root, 'test/new.test.mjs', 'the fix\n'), ['test/new.test.mjs']],
    'new, committed and named by a point': [root => { put(root, 'src/named.mjs', 'the fix\n'); commit(root); }, ['src/named.mjs']],
    'changed': [root => put(root, 'src/export.mjs', 'three\n'), ['src/export.mjs']],
    'changed and committed': [root => { put(root, 'src/export.mjs', 'three\n'); commit(root); }, ['src/export.mjs']],
    'deleted': [root => fs.rmSync(path.join(root, 'src/export.mjs')), ['src/export.mjs']],
    'renamed': [root => git(root, ['mv', 'src/export.mjs', 'src/moved.mjs']), ['src/export.mjs', 'src/moved.mjs']],
    'only others\' work': [root => { put(root, 'src/theirs.mjs', 'theirs\n'); commit(root); }, null],
    'nothing': [() => {}, null],
  };
  for (const [kind, [act, files]] of Object.entries(kinds)) {
    const first = firstRun(t, { risks: [{ risk: 'The helper src/named.mjs swallows errors', tag: 'open' }] });
    commit(first.root);
    act(first.root);
    const { second_check: second, changed } = brief(started(first));
    assert.deepEqual([second.compared, second.changed ?? null], [files === null ? 'same' : 'changed', files], kind);
    assert.deepEqual(changed.filter(entry => entry.since_first_check).map(entry => entry.path), files ?? [], `${kind}, as the reviewers read it`);
    assert.equal(second.not_read, kind.startsWith('only') ? 1 : 0, kind);
  }
});

test('on the main branch only the first check\'s files and those its points name are read', t => {
  const first = firstRun(t, { risks: [{ risk: 'The helper src/named.mjs swallows errors', tag: 'open' }] });
  for (const file of ['src/other.mjs', 'src/named.mjs', 'src/a.mjs', 'src/b.mjs']) put(first.root, file, 'of somebody else\n');
  git(first.root, ['add', '-A']);
  git(first.root, ['commit', '-qm', 'everybody\'s work']);
  const run = started(first);
  const { changed, second_check: second, diffstat } = brief(run);
  assert.deepEqual(changed.map(entry => entry.path).sort(), ['src/export.mjs', 'src/named.mjs']);
  assert.deepEqual([second.read, second.not_read, second.read_from], [2, 3, 'first_check']);
  assert.match(diffstat, /^2 files to read/);
  check(run, []);
  close(run);
  assert.match(gate(run), /3 other changed files were not read; whose work that is can't be told\./);
});

test('every uncommitted file is read, whether or not the first check covered it', t => {
  for (const recordedCheck of [true, false]) {
    const first = firstRun(t, { brief: recordedCheck });
    git(first.root, ['commit', '-qam', 'the change']);
    put(first.root, 'src/new.mjs', 'the fix, by hand\n');
    // Put back to what it was at the start commit: no difference to list, and still a fix nobody has read.
    put(first.root, 'src/export.mjs', git(first.root, ['show', `${readState(first).task.base_commit.sha}:src/export.mjs`]));
    const { changed, second_check: second } = brief(started(first));
    assert.deepEqual(second.uncommitted, ['src/export.mjs', 'src/new.mjs']);
    assert.deepEqual(changed.map(entry => entry.path), ['src/export.mjs', 'src/new.mjs']);
    assert.deepEqual([second.read, second.not_read, second.not_read_files], [2, 0, []]);
  }
});

test('the files left out are named under More details, on the dashboard and to the reviewers, those changed since the first check first', t => {
  const first = firstRun(t);
  // Changed before the first check would have been: committed, and in the tree that check saw.
  for (let i = 0; i < 25; i++) put(first.root, `lib/old-${String(i).padStart(2, '0')}.mjs`, 'theirs\n');
  git(first.root, ['add', '-A']);
  git(first.root, ['commit', '-qm', 'everybody\'s work']);
  const file = path.join(first.dir, 'verification/review-brief-1.json');
  const saw = JSON.parse(fs.readFileSync(file, 'utf8'));
  put(first.dir, 'verification/review-brief-1.json', { ...saw, snapshot: git(first.root, ['rev-parse', 'HEAD^{tree}']).trim(), snapshot_objects: null });
  put(first.root, 'src/fix.mjs', 'the fix, committed\n');
  git(first.root, ['add', '-A']);
  git(first.root, ['commit', '-qm', 'my fix']);
  const run = started(first);
  const { second_check: second, changed } = brief(run);
  assert.deepEqual(changed.map(entry => entry.path), ['src/export.mjs']);
  assert.equal(second.not_read, 26);
  assert.equal(second.not_read_files.length, 20);
  assert.deepEqual(second.not_read_files.slice(0, 2), ['src/fix.mjs', 'lib/old-00.mjs']);
  check(run, []);
  close(run);
  assert.deepEqual(recorded(run).not_read_files, second.not_read_files);
  const picker = JSON.parse(gate(run, '--json', '--picker=rich'));
  assert.match(picker.more_details, /\*\*Changed files that were not read\*\*\n- src\/fix\.mjs, lib\/old-00\.mjs, [^\n]*lib\/old-18\.mjs \(\+6 more\)/);
  assert.doesNotMatch(picker.question, /src\/fix\.mjs/);
  assert.deepEqual(readDashboard(run).verification.second_check.not_read_files, second.not_read_files);
});

test('with no record of the first check\'s files the open points and the work log say what is read', t => {
  const first = firstRun(t, { brief: false });
  put(first.root, 'src/other.mjs', 'of somebody else\n');
  git(first.root, ['add', 'src/other.mjs']);
  git(first.root, ['commit', '-qm', 'somebody else\'s work', 'src/other.mjs']);
  const run = started(first);
  const { changed, second_check: second } = brief(run);
  assert.deepEqual([second.compared, second.read_from], ['unknown', 'named']);
  assert.deepEqual(changed.map(entry => entry.path), ['src/export.mjs']);
  check(run, []);
  close(run);
  assert.match(gate(run), /it can't be told what the first run ended on\. What the first check covered is not on record/);
});

test('a tree git has cleaned up reads as can\'t be told, never as an error', t => {
  const first = firstRun(t);
  const file = path.join(first.dir, 'verification/review-brief-1.json');
  put(first.dir, 'verification/review-brief-1.json', { ...JSON.parse(fs.readFileSync(file, 'utf8')), snapshot: '2'.repeat(40), snapshot_objects: null });
  assert.equal(brief(started(first)).second_check.compared, 'unknown');
});

test('a finding the first run\'s step worded anew is one point under its number, and two without it', t => {
  const issues = [{ id: 4, severity: 'info', source: 'code_risk', description: 'Every failure reads as a refused text', fixable: true, risky: false, fixed: false }];
  const points = risks => brief(started(firstRun(t, { issues, risks }))).second_check.points.map(({ point, risk, holds }) => [point ?? null, risk, holds ?? null]);
  const own = { risk: 'A wrong key may show as every text refused', tag: 'open' };
  assert.deepEqual(points([{ ...own, point: 'finding-4', holds: 'next' }]), [['finding-4', own.risk, 'next']]);
  assert.equal(points([own]).length, 2);
});

test('a point a later step settled or accepted in its words is not checked again, and in other words it still is: a second check knows points by their words', t => {
  const raised = { risk: 'Deleting a customer drops their invoices', tag: 'open', harm: 'data', point: 'point-invoices-1' };
  const listed = later => {
    const first = firstRun(t, { issues: [], risks: [raised] });
    const last = Object.keys(readState(first).workflow.nodes).at(-1);
    const text = fs.readFileSync(first.state, 'utf8').replace(new RegExp(`(\\n {4}${last}: \\{[^\\n]*status: )pending`), '$1completed')
      .replace('\nverification_context:', `\n  ${last}: ${JSON.stringify({ status: 'completed', summary: 'Closed.', risks: [{ point: raised.point, harm: 'data', ...later }] })}\nverification_context:`);
    fs.writeFileSync(first.state, text);
    assert.equal(readState(first).workflow.nodes[last].status, 'completed');
    return brief(started(first)).second_check.points.map(({ risk, harm }) => [risk, harm]);
  };
  const { risk } = raised;
  assert.deepEqual(listed({ risk, tag: 'tradeoff', accepted: 'verification-findings-1' }), []);
  assert.deepEqual(listed({ risk, tag: 'resolved', proof: 'export.test.mjs passes' }), []);
  assert.deepEqual(listed({ risk: 'Invoices of deleted customers are left out', tag: 'tradeoff', accepted: 'verification-findings-1' }), [[risk, 'data']]);
  assert.deepEqual(listed({ risk: 'Invoices of deleted customers stay now', tag: 'resolved', proof: 'export.test.mjs passes' }), [[risk, 'data']]);
});

test('when git cannot list the changed files the question says so with its reason, closing is not recommended, and reading alone settles nothing', t => {
  const first = firstRun(t);
  // A git folder with no commit: `git add` refuses it on every system.
  put(first.root, 'inner/x.mjs', 'x\n');
  git(first.root, ['init', '-q', 'inner']);
  const run = started(first);
  const { changed, second_check: second } = brief(run);
  assert.equal(changed, null);
  assert.match(second.unlisted, /inner\//);
  assert.deepEqual([second.read, second.not_read, second.compared], [undefined, undefined, 'unknown']);
  check(run, second.points.map(({ id }, index) => ({ id, found: 'gone', evidence: index === 0 ? { read: 'src/export.mjs', shows: 'it is right' } : ran('it works') })));
  assert.deepEqual(recorded(run).points.map(point => point.found), ['could_not_tell', 'gone', 'gone']);
  close(run);
  const said = /Compared: git could not list the changed files \([^\n]*inner\/[^\n]*\), so it can't be told which were read\./;
  const picker = JSON.parse(gate(run, '--json', '--picker=rich'));
  assert.match(picker.question, said);
  assert.match(picker.more_details, said);
  assert.doesNotMatch(picker.question, /what the first run ended on/);
  assert.match(readDashboard(run).verification.second_check.lines[1], said);
  const { recommended } = JSON.parse(gate(run, '--checkpoint'));
  assert.equal(recommended.option, null);
  assert.match(recommended.reason, /git could not list the changed files/);
  assert.equal(recommended.withheld, 'unlisted');
});

test('uncommitted files git could not tell are never called none', () => {
  const lines = secondCheckLines({ commit: 'a'.repeat(40), uncommitted: [], uncommitted_count: 0, uncommitted_unknown: true, compared: 'unknown', read_from: 'first_check', points: [] }, { title: 'Export', workflow: 'development' });
  assert.match(lines[0], /and it can't be told whether files are uncommitted\.$/);
});

test('the line on the open points says how many points of earlier steps were not checked', () => {
  const said = (earlier, points = [], choices = 0) => secondCheckLines({ commit: 'a'.repeat(40), uncommitted: [], uncommitted_count: 0, compared: 'same', points, ...(earlier === undefined ? {} : { not_checked: { earlier, choices } }) }, { title: 'Export', workflow: 'development' }).at(-1);
  const points = [{ id: 'first-1', risk: 'A', found: 'gone' }];
  assert.equal(said(5), 'It left no open points from the build on. 5 open points of earlier steps were not checked.');
  assert.equal(said(1), 'It left no open points from the build on. 1 open point of earlier steps was not checked.');
  assert.equal(said(5, points), 'Its open points: 1 gone, 0 still there, 0 could not be told. 5 open points of earlier steps were not checked.');
  for (const none of [0, undefined]) {
    assert.equal(said(none, [], 2), 'It left no open points.');
    assert.equal(said(none, points), 'Its open points: 1 gone, 0 still there, 0 could not be told.');
  }
  const notes = not_checked => secondCheckDetails({ compared: 'same', points: [], not_checked }).notes;
  assert.deepEqual(notes({ earlier: 5, choices: 0 }), [], 'the question says it already');
  assert.deepEqual(notes({ earlier: 5, choices: 2 }), ['2 open choices were not checked.']);
  assert.deepEqual(notes({ earlier: 0, choices: 1 }), ['1 open choice was not checked.']);
});

test('the points of earlier steps that were not checked are said at the question and once at the close', t => {
  for (const [early, words] of [
    [[{ risk: 'The wording is loose', tag: 'open' }, { risk: 'The limit is a guess', tag: 'open' }], '2 open points of earlier steps were not checked.'],
    [[], null],
  ]) {
    const run = started(firstRun(t, { issues: [], risks: [], early }));
    brief(run);
    check(run, []);
    assert.equal(close(run).code, 0);
    const { question } = JSON.parse(gate(run, '--json', '--picker=plain'));
    assert.ok(question.length <= 1800);
    assert.ok(question.includes(words === null ? 'It left no open points.' : `It left no open points from the build on. ${words}`), question);
    assert.deepEqual(saidOpen(ended(run)), words === null ? [] : [words]);
  }
});

test('a point of an earlier step that a later one settled is not counted as unchecked when it keeps the words, and is in other words', t => {
  const early = [{ risk: 'The wording is loose', tag: 'open', point: 'point-wording-1' }, { risk: 'The limit is a guess', tag: 'open' }];
  const counted = risk => {
    const risks = [{ risk, tag: 'resolved', point: 'point-wording-1' }];
    const { second_check: second } = brief(started(firstRun(t, { issues: [], early, risks })));
    assert.equal(second.points.length, 0);
    return second.not_checked;
  };
  assert.deepEqual(counted('The wording is loose'), { earlier: 1, choices: 0 });
  assert.deepEqual(counted('The words follow the style guide now'), { earlier: 2, choices: 0 });
});

test('the brief names the first run\'s documents, and the points with the names they had', t => {
  const first = firstRun(t, { early: [{ risk: 'A question about the specification', tag: 'open' }] });
  const { documents, plan, second_check: second } = brief(started(first));
  assert.equal(documents.spec, '../../performance/2026-01-02-export/implementation/spec.md');
  assert.equal(documents.state, '../../performance/2026-01-02-export/orchestrator-state.yml');
  assert.equal(plan.path, '../../performance/2026-01-02-export/implementation/implementation-plan.md');
  assert.deepEqual(second.points.map(point => [point.id, point.point ?? null, point.risk]), [
    ['first-1', 'finding-1', 'The pdf package is not installed'],
    ['first-2', null, 'A failed export leaves an empty file behind'],
    ['first-3', null, 'Nobody has seen the page in a browser'],
  ]);
  assert.deepEqual(second.not_checked, { earlier: 1, choices: 0 });
});

test('points in exactly the same words are one with both names, and less than exact stays two', t => {
  const first = firstRun(t, { risks: [
    { risk: 'the pdf package is not installed.', tag: 'open', point: 'point-pdf-1' },
    { risk: 'The pdf package is missing', tag: 'open' },
  ] });
  const { points } = brief(started(first)).second_check;
  assert.equal(points.length, 2);
  assert.deepEqual([points[0].point, points[0].also], ['finding-1', ['point-pdf-1']]);
});

// --- the answers ----------------------------------------------------------

test('only gone with evidence removes a point; no answer and an unknown name remove nothing', t => {
  const run = started(firstRun(t));
  brief(run);
  const result = check(run, [
    { id: 'first-1', found: 'gone', evidence: ran('the package loads') },
    { id: 'first-2', found: 'gone' },
    { id: 'first-9', found: 'gone', evidence: ran('x') },
  ]);
  const points = byId(run);
  assert.deepEqual([points['first-1'].found, points['first-2'].found, points['first-3'].found], ['gone', 'could_not_tell', 'could_not_tell']);
  assert.match(result.stderr, /first-2 was answered gone without what was run or read/);
  assert.match(result.stderr, /first-3 got no answer/);
  assert.match(result.stderr, /the answer to first-9 was left out/);
});

test('a point nobody had seen working is gone only with a run as evidence', t => {
  const run = started(firstRun(t));
  brief(run);
  check(run, [
    { id: 'first-1', found: 'gone', evidence: { read: 'package.json', shows: 'it is listed' } },
    { id: 'first-3', found: 'gone', evidence: { read: 'src/export.mjs', shows: 'it looks right' } },
  ]);
  assert.equal(byId(run)['first-1'].found, 'gone');
  assert.equal(byId(run)['first-3'].found, 'could_not_tell');
});

test('finding 1 of the first run and finding 1 of the second stay apart', t => {
  const run = started(firstRun(t));
  brief(run);
  check(run, [
    { id: 'first-1', found: 'gone', evidence: ran('it loads') },
    { id: 'first-2', found: 'still_there', evidence: ran('an empty file'), finding: 'cr-1' },
    { id: 'first-3', found: 'gone', evidence: ran('a browser opened it'), finding: 'cr-2' },
  ], { findings: [finding('cr-1', 'Empty file after a failure'), finding('cr-2', 'The page is blank', { location: { path: 'src/export.mjs', line: 90 } })] });
  const points = byId(run);
  assert.deepEqual([points['first-1'].point, points['first-1'].found], ['finding-1', 'gone']);
  assert.deepEqual([points['first-2'].found, points['first-2'].finding], ['still_there', 1]);
  assert.equal(points['first-3'].found, 'still_there', 'a finding that names it says it is there');
  close(run, [
    { risk: 'Empty file after a failure', tag: 'open', point: 'finding-1' },
    { risk: 'The lock file misses the package', tag: 'open' },
  ]);
  const open = JSON.parse(gate(run, '--checkpoint')).risks.open;
  assert.deepEqual(open.map(risk => risk.risk), [
    'Still there: A failed export leaves an empty file behind', 'Still there: Nobody has seen the page in a browser', 'New: The lock file misses the package']);
  // Under `answer` a driver reads that a person settled the point, and stops listing it.
  assert.deepEqual(open.filter(risk => 'answer' in risk), []);
  assert.deepEqual(open.map(risk => [risk.first ?? null, risk.found ?? null]), [['first-2', 'still_there'], ['first-3', 'still_there'], [null, null]]);
});

test('a check that broke off closes no step and shows no result', t => {
  const run = started(firstRun(t));
  brief(run);
  const result = check(run, [{ id: 'first-1', found: 'gone', evidence: ran('x') }], { without: ['test-suite'] });
  assert.match(result.stderr, /second-check-unfinished: the test run gave no result/);
  assert.equal(recorded(run), null);
  const closed = close(run);
  assert.notEqual(closed.code, 0);
  assert.match(`${closed.stdout}${closed.stderr}`, /second-check-unfinished/);
  check(run, []);
  assert.equal(close(run).code, 0);
});

test('a patch never sets the answers', t => {
  const run = started(firstRun(t));
  brief(run);
  check(run, []);
  const closed = close(run, [], { second_check: { points: [] } });
  assert.equal(closed.code, 0, closed.stderr);
  assert.match(closed.stderr, /second_check/);
  assert.equal(recorded(run).points.length, 3);
});

// --- what is drawn --------------------------------------------------------

function answeredRun(t, options) {
  const first = firstRun(t, options);
  const run = started(first);
  brief(run);
  check(run, [
    { id: 'first-1', found: 'gone', evidence: ran('the package loads') },
    { id: 'first-2', found: 'still_there', evidence: ran('an empty file') },
  ]);
  return { first, run };
}

test('question, details, brief, dashboard and request agree on the answers', t => {
  const { run } = answeredRun(t);
  assert.equal(close(run).code, 0);
  const lines = [
    /Checked: "Report export" \(performance\), at commit [0-9a-f]{7}, with 1 uncommitted file: src\/export\.mjs\./,
    /Compared: the same files as the first run checked\. Files git ignores, such as installed packages, are not compared\./,
    /Its open points: 1 gone, 1 still there, 1 could not be told\./,
  ];
  const picker = JSON.parse(gate(run, '--json', '--picker=rich'));
  for (const text of [picker.question, gate(run), JSON.parse(gate(run, '--json', '--picker=plain')).question, JSON.stringify(readDashboard(run).verification.second_check.lines).replaceAll('\\"', '"')]) {
    for (const line of lines) assert.match(text, line);
  }
  assert.match(picker.question, /Open risks[^\n]*\n- Still there: A failed export[^\n]*\n- Could not tell: Nobody has seen/);
  const full = JSON.stringify(picker);
  assert.match(full, /Gone/);
  assert.match(full, /ran npm test: the package loads/);
  const request = JSON.parse(gate(run, '--request'));
  assert.match(request.context.summary, /second check: 1 gone, 1 still there, 1 could not be told/);
  assert.deepEqual(request.context.checkpoint.second_check.points.map(point => point.found), ['gone', 'still_there', 'could_not_tell']);
  assert.equal(request.context.checkpoint.recommended.option, 'close-check');
});

test('a critical point and one to settle first lead the open risks, and closing is not recommended', t => {
  for (const pressing of [{ risk: 'Settle me', tag: 'open', holds: 'now' }, null]) {
    const { run } = answeredRun(t, pressing
      ? { risks: [...RISKS, pressing], issues: [] }
      : { risks: RISKS, issues: [{ ...ISSUES[0], id: 4, description: 'Settle me', severity: 'critical' }] });
    const points = byId(run);
    assert.equal(points['first-1'].risk, 'Settle me');
    write(run, { orchestrator: { options: {} } });
    check(run, [{ id: 'first-2', found: 'still_there', evidence: ran('x') }]);
    close(run);
    const checkpoint = JSON.parse(gate(run, '--checkpoint'));
    assert.equal(checkpoint.risks.open[0].risk, 'Could not tell: Settle me');
    assert.equal(checkpoint.risks.open[0].holds, 'now');
    for (const profile of ['rich', 'plain']) {
      assert.match(JSON.parse(gate(run, '--json', `--picker=${profile}`)).question, /Open risks[^\n]*\n- Settle first: Could not tell: Settle me/);
    }
    assert.equal(checkpoint.recommended.option, null);
    assert.match(checkpoint.recommended.reason, /still open: Settle me/);
    assert.equal(checkpoint.recommended.withheld, 'settle-first');
  }
});

test('the dashboard lists the open points as the question does: as many, in the same words, the same ones to settle first', t => {
  const run = started(firstRun(t, { issues: [] }));
  brief(run);
  // Both points of the first run are one finding of this check.
  check(run, ['first-1', 'first-2'].map(id => ({ id, found: 'still_there', finding: 'cr-2', evidence: ran('x') })), {
    findings: [finding('cr-1', 'Data is lost', { severity: 'critical' }), finding('cr-2', 'The export is still incomplete')],
  });
  const { issues_found: issues } = readState(run).verification_context;
  const named = title => `finding-${issues.find(issue => issue.description === title).id}`;
  close(run, [
    { risk: 'Data is lost', tag: 'open', point: named('Data is lost'), holds: 'next' },
    { risk: 'The export is still incomplete', tag: 'open', point: named('The export is still incomplete') },
  ]);
  const asked = JSON.parse(gate(run, '--checkpoint')).risks.open;
  const { risks } = readDashboard(run).phases.find(phase => phase.id === 'verification');
  assert.deepEqual(risks.map(({ risk, tag, holds }) => [risk, tag, holds]), [
    ['New: Data is lost', 'open', 'now'],
    ['Still there: A failed export leaves an empty file behind', 'open', undefined],
    ['Still there: Nobody has seen the page in a browser', 'open', undefined],
  ]);
  assert.deepEqual(risks.map(({ risk, holds }) => [risk, holds]), asked.map(({ risk, holds }) => [risk, holds]));
});

test('a point accepted in a second check in its own words is open nowhere, and in other words it stays open', t => {
  const old = RISKS[0].risk;
  for (const [title, open] of [[old, []], ['The export leaves junk', [`Still there: ${old}`]]]) {
    const run = started(firstRun(t, { risks: [{ ...RISKS[0], harm: 'data' }], issues: [] }));
    brief(run);
    check(run, [{ id: 'first-1', found: 'still_there', finding: 'cr-1', evidence: ran('x') }], { findings: [finding('cr-1', title, { harm: 'data' })] });
    close(run, [{ risk: title, tag: 'open', point: 'finding-1', harm: 'data' }]);
    const id = 'verification-findings-finding-1';
    write(run, { node_summaries: { verification: {
      decisions: [{ decision: 'Accept the risk', by: 'operator', question_id: id, question: `${title}; it could lose data — how should it be settled?`, answer: 'Accept the risk and list it', option: 'accept-risk', answered_by: 'Lee', via: 'terminal' }],
      risks: [{ risk: title, tag: 'tradeoff', point: 'finding-1', accepted: id }],
    } } });
    const { risks } = readDashboard(run).phases.find(phase => phase.id === 'verification');
    assert.deepEqual(risks.filter(risk => risk.accepted !== undefined).map(({ risk }) => risk), [title]);
    assert.deepEqual(risks.filter(({ tag }) => tag === 'open').map(({ risk }) => risk), open);
    assert.deepEqual(JSON.parse(gate(run, '--checkpoint')).risks.open.map(({ risk }) => risk), open);
  }
});

test('a critical new finding leads too', t => {
  const run = started(firstRun(t));
  brief(run);
  check(run, [], { findings: [finding('cr-1', 'Data is lost', { severity: 'critical' })] });
  close(run, [{ risk: 'Data is lost', tag: 'open', point: 'finding-1' }]);
  const checkpoint = JSON.parse(gate(run, '--checkpoint'));
  assert.equal(checkpoint.risks.open[0].risk, 'New: Data is lost');
  assert.equal(checkpoint.recommended.option, null);
});

test('a new risk to settle first leads as well, and a cause of one run joins no point of the other', t => {
  const run = started(firstRun(t, { risks: [...RISKS, { risk: 'Old one', tag: 'open', holds: 'next', why: 'data', cause: 'timeout' }], issues: [] }));
  brief(run);
  check(run, []);
  close(run, [{ risk: 'Fresh one', tag: 'open', holds: 'now', why: 'customer', cause: 'timeout' }]);
  const { risks, recommended } = JSON.parse(gate(run, '--checkpoint'));
  assert.deepEqual(risks.open.slice(0, 2).map(risk => risk.risk), ['New: Fresh one', 'Could not tell: Old one']);
  assert.notEqual(risks.open[0].cause, risks.open[1].cause);
  assert.doesNotMatch(JSON.parse(gate(run, '--json', '--picker=rich')).question, /same fix/);
  assert.equal(recommended.option, null);
  assert.match(recommended.reason, /a point to settle first is still open: Fresh one/);
});

test('a crowded second check counts the points to settle first that it does not list', t => {
  const many = Array.from({ length: 12 }, (_, i) => ({ risk: `Settle number ${i + 1}`, tag: 'open', holds: 'now', why: 'data' }));
  const run = started(firstRun(t, { risks: many, issues: [] }));
  brief(run);
  check(run, []);
  close(run);
  const { question } = JSON.parse(gate(run, '--json', '--picker=rich'));
  const listed = question.split('\n').filter(line => line.startsWith('- Settle first: ')).length;
  assert.ok(listed > 0 && listed < 12, question);
  assert.match(question, new RegExp(`${12 - listed} to settle first`));
  assert.ok(question.length <= 1800);
});

test('forty open points stay within the question\'s limit and none is lost', t => {
  const many = Array.from({ length: 40 }, (_, i) => ({ risk: `Point ${i + 1} ${'with a good many words about it '.repeat(4)}end ${i + 1}`, tag: 'open' }));
  const run = started(firstRun(t, { risks: many }));
  brief(run);
  check(run, []);
  close(run);
  const checkpoint = JSON.parse(gate(run, '--checkpoint'));
  for (const profile of ['rich', 'plain']) {
    const picker = JSON.parse(gate(run, '--json', `--picker=${profile}`));
    // The question asked first, and asked again with the full brief in it.
    for (const { question } of [picker, detailsPicker(checkpoint, picker, `${FIRST}/briefs/verification-approval.md`)]) {
      assert.ok(question.length <= 1800, `${profile}: ${question.length}`);
      assert.match(question, /Its open points: 0 gone, 0 still there, 41 could not be told\./);
    }
  }
  gate(run, '--ask', '--picker=rich', '--details');
  const files = fs.readdirSync(run.dir, { recursive: true }).filter(file => /brief.*\.md$/.test(file)).map(file => fs.readFileSync(path.join(run.dir, file), 'utf8'));
  assert.ok(files.some(text => many.every((_, i) => text.includes(`end ${i + 1}`))), 'the file holds every point');
});

// --- the whole run --------------------------------------------------------

test('a whole second check leaves the first run\'s folder as it was, and another can follow', t => {
  const first = firstRun(t);
  const before = hashes(first.dir);
  const run = started(first);
  brief(run);
  check(run, [{ id: 'first-1', found: 'gone', evidence: ran('it loads') }], { findings: [finding('cr-1', 'A new fault')] });
  assert.equal(verb(['resume-check', `--state=${run.state}`]).code, 0);
  assert.equal(readState(run).task.second_check.run, FIRST);
  close(run, [{ risk: 'A new fault', tag: 'open', point: 'finding-1' }]);
  gate(run, '--json', '--picker=rich');
  const answer = write(run, {
    nodes: { 'verification-approval': { status: 'completed' } },
    node_summaries: { 'verification-approval': { decisions: [{ option: 'close-check', actor: { label: 'operator' } }] } },
    task: { status: 'completed' },
  });
  assert.equal(readState(run).task.status, 'completed', answer.stderr);
  assert.deepEqual(hashes(first.dir), before);

  // A second check of that check goes to the first run, and takes its new point on.
  const { run: next, result } = start(first, { given: path.relative(first.root, run.dir), name: '2026-01-06-more' });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stderr, /that run is itself a second check, so this checks the run it checked: \.maister\/tasks\/performance/);
  const { points } = brief(next).second_check;
  assert.deepEqual(points.map(point => point.risk), [ISSUES[0].description, RISKS[0].risk, RISKS[1].risk, 'A new fault']);
  assert.deepEqual([points[3].run, points[3].point], ['.maister/tasks/second-check/2026-01-05-again', 'finding-1']);
});

test('a point raised before the build is checked again once a later step said what it holds up', t => {
  const early = [{ risk: 'No real send was tried', tag: 'open' }, { risk: 'The wording is loose', tag: 'open' }];
  const risks = [{ risk: 'No real send was tried', tag: 'open', holds: 'next', why: 'not-seen' }];
  const checked = brief(started(firstRun(t, { issues: [], early, risks }))).second_check;
  assert.deepEqual(checked.points.map(point => [point.risk, point.holds]), [['No real send was tried', 'next']]);
  assert.equal(checked.not_checked?.earlier ?? 1, 1, 'the unmarked one is only counted');
});

test('what this check says of an old point is read on that point, by its new number, its id or its words', t => {
  const run = started(firstRun(t));
  write(run, { nodes: { verification: { status: 'running' } } });
  brief(run);
  check(run, [
    { id: 'first-1', found: 'still_there', evidence: ran('it does not load'), finding: 'cr-1' },
    { id: 'first-2', found: 'still_there', evidence: ran('an empty file') },
  ], { findings: [finding('cr-1', 'The package is still missing'), finding('cr-2', 'The date is in the wrong zone')] });
  put(run.dir, 'verification/implementation-verification.md', '# Report\n');
  const verdict = points => verb(['runner-result', `--state=${run.state}`, '--node=verification'], { result: 'verdict', verdict: 'passed_with_issues', report_path: 'verification/implementation-verification.md', open_points: points });
  assert.match(verdict([{ finding: 1, holds: 'next' }, { finding: 2, holds: null }, { first: 'first-9', holds: null }]).stderr, /the first run has no open point first-9/);
  const landed = verdict([{ finding: 2, holds: 'next', settled_by: 'person' }, { finding: 1, holds: null }, { first: 'first-2', holds: 'next', why: 'data', settled_by: 'ai' }]);
  assert.equal(landed.code, 0, landed.stderr);
  assert.equal(close(run).code, 0);
  const { risks } = JSON.parse(gate(run, '--checkpoint'));
  const by = Object.fromEntries(risks.open.filter(risk => risk.first).map(risk => [risk.first, risk]));
  assert.deepEqual([by['first-1'].holds, by['first-1'].settled_by], ['next', 'person']);
  assert.deepEqual([by['first-2'].holds, by['first-2'].why], ['next', 'data']);
  assert.deepEqual(risks.open.map(risk => risk.risk).filter(risk => risk.startsWith('New: ')), ['New: The date is in the wrong zone']);
  const text = gate(run);
  assert.match(text, /Settle before the next step: Still there: /);
  // The printed list names each point once, though a marked risk is a copy by then.
  assert.equal(text.split(RISKS[0].risk).length - 1, 1, text);
  assert.match(text, /Risks \(\+1 more in the dashboard\)/);
  assert.doesNotMatch(text, /The package is still missing/);

  // The next second check keeps the mark on the old point, and lists it once.
  assert.equal(write(run, { node_summaries: { verification: { risks: [{ risk: 'An aborted export writes a blank file', tag: 'open', point: 'first-2' }] } } }).code, 0);
  assert.equal(write(run, {
    nodes: { 'verification-approval': { status: 'completed' } },
    node_summaries: { 'verification-approval': { decisions: [{ option: 'close-check', actor: { label: 'operator' } }] } },
    task: { status: 'completed' },
  }).code, 0);
  const { points } = brief(started({ root: run.root }, { name: '2026-01-06-more' })).second_check;
  assert.equal(points.filter(point => /empty file|blank file/.test(point.risk)).length, 1);
  const old = points.find(point => point.risk === RISKS[0].risk);
  assert.deepEqual([old.holds, old.why], ['next', 'data']);
});

test('a driver gets the same link, answers and request', t => {
  const first = firstRun(t);
  const run = started(first, { orchestrator: { driver: { kind: 'dispatch' } } });
  brief(run);
  check(run, [{ id: 'first-1', found: 'gone', evidence: ran('it loads') }]);
  assert.equal(close(run).code, 0);
  const result = runEngine(suspendingEngine(t), ['gate-request', `--state=${run.state}`, '--node=verification-approval']);
  assert.equal(result.code, 0, result.stderr);
  assert.match(landedRequest(run, 'verification-approval').context.summary, /1 gone, 0 still there, 2 could not be told/);
});

// --- the close ------------------------------------------------------------

/** The run ended at its checkpoint, and what `run-complete` prints for the closing message. */
function ended(run, option = 'close-check', status = 'completed') {
  const answered = write(run, { nodes: { 'verification-approval': { status: 'completed' } }, node_summaries: { 'verification-approval': { decisions: [{ option }] } }, task: { status } });
  assert.equal(answered.code, 0, answered.stderr);
  const result = verb(['run-complete', `--state=${run.state}`]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /\nRUN-COMPLETE\n$/);
  return result.stderr;
}
const saidOpen = text => text.split('\n').filter(line => line.startsWith('say under Needs you, in these words: ')).map(line => line.slice('say under Needs you, in these words: '.length));

test('the close names each point still open as the checkpoint did, a critical one first, and what to do about it', t => {
  const run = started(firstRun(t, { issues: [] }));
  brief(run);
  check(run, [
    { id: 'first-1', found: 'still_there', evidence: { read: 'src/export.mjs:1', shows: 'the limit is switched off, not decided' } },
    { id: 'first-2', found: 'gone', evidence: ran('seen in a browser') },
  ], { findings: [finding('cr-1', 'Data is lost', { severity: 'critical' })] });
  close(run, [{ risk: 'Data is lost', tag: 'open', point: 'finding-1', change: 'write it first' }]);
  const shown = JSON.parse(gate(run, '--checkpoint')).risks.open;
  const said = saidOpen(ended(run));
  assert.deepEqual(said, [
    'Settle first: New: Data is lost → write it first',
    'Still there: A failed export leaves an empty file behind → remove the file on failure',
  ]);
  assert.equal(said.length, shown.length);
  shown.forEach((risk, index) => assert.ok(said[index].includes(risk.risk), said[index]));
});

test('how a point was checked stays out of the closing message and under More details, and a choice is called yours', t => {
  const shows = `the files are still uncommitted, ${'and nothing says who made the edits, '.repeat(7)}as before`;
  const run = started(firstRun(t, { risks: [{ risk: 'Nobody knows who edited the files', tag: 'open', change: 'read the whole diff', holds: 'next', why: 'no-cause' }], issues: [] }));
  brief(run);
  check(run, [{ id: 'first-1', found: 'still_there', evidence: { ran: 'git diff 40659b6 -- src', shows } }]);
  close(run, [{ risk: 'Nobody knows who edited the files', tag: 'open', point: 'first-1', left: 'choice' }]);
  assert.match(gate(run, '--ask', '--details'), /ran git diff 40659b6 -- src: the files are still uncommitted/);
  assert.deepEqual(saidOpen(ended(run)), ['Settle before the next step: Still there: Nobody knows who edited the files → read the whole diff (your choice)']);
});

test('a check stopped at its checkpoint names them too', t => {
  const run = started(firstRun(t, { issues: [] }));
  brief(run);
  check(run, []);
  close(run);
  assert.equal(write(run, { nodes: { 'verification-approval': { status: 'stopped' } }, task: { status: 'stopped' } }).code, 0);
  const result = verb(['run-complete', `--state=${run.state}`]);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(saidOpen(result.stderr).length, 2, result.stderr);
});

test('past five open points the close counts the rest and names the report', t => {
  const risks = Array.from({ length: 7 }, (_, index) => ({ risk: `Point ${index + 1} is open`, tag: 'open', holds: 'now', why: 'data' }));
  const run = started(firstRun(t, { risks, issues: [] }));
  brief(run);
  check(run, []);
  close(run);
  const said = saidOpen(ended(run));
  assert.equal(said.length, 6);
  assert.equal(said[5], '2 more open points, 2 of them to settle first, in .maister/tasks/second-check/2026-01-05-again/verification/implementation-verification.md');
});

test('a second check with nothing left open, and a run that is none, close as before', t => {
  const run = started(firstRun(t, { issues: [] }));
  brief(run);
  check(run, ['first-1', 'first-2'].map(id => ({ id, found: 'gone', evidence: ran('fine') })));
  close(run);
  assert.doesNotMatch(ended(run), /say under/);
  const first = verb(['run-complete', `--state=${firstRun(t).state}`]);
  assert.doesNotMatch(first.stderr, /say under/);
});

test('a point of the first run keeps the harm it could do, at the checkpoint and for the next check', t => {
  const run = started(firstRun(t, { risks: [{ risk: 'Old links break', tag: 'open', harm: 'promise', left: 'tried' }], issues: [] }));
  brief(run);
  check(run, [{ id: 'first-1', found: 'still_there', evidence: { read: 'src/export.mjs:1', shows: 'no redirect' } }]);
  close(run);
  assert.deepEqual(readState(run).node_summaries.verification.second_check.points.map(point => point.harm), ['promise']);
  const [point] = JSON.parse(gate(run, '--checkpoint')).risks.open;
  assert.deepEqual([point.harm, point.left], ['promise', undefined], 'why the first run left it is that run\'s to say');
});
