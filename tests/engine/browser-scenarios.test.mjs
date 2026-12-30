import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ENGINE_DIR, ROOT, delegating, freeze, gitScratch, scratch, snapshot, verb, write } from '../helpers.mjs';

// Which browser scenarios a re-run runs again is the engine's to work out, from
// the last browser report, the person's note and the files a fix changed. The
// session that writes the verifier's prompt hands the list over as printed, so
// a note that names no scenario can no longer become "run them all" by a line
// of the session's own.

const { asksForAll, namedIn, readReport } = await import(pathToFileURL(path.join(ENGINE_DIR, 'scripts/lib/browser-scenarios.mjs')).href);

const DEVELOPMENT = path.join(ENGINE_DIR, 'workflows/development.yml');

const FILES = {
  'src/label.js': 'label\n',
  'src/table.js': 'table\n',
  'src/router.js': 'router\n',
  'src/export/csv.js': 'csv\n',
  'tests/label.test.js': 'test\n',
};

/** Scenarios as `[title, result, files]`, in the report's own template. */
const SCENARIOS = [
  ['The label reads "Show bookings"', '✅ Passed', ['/', 'src/label.js:12']],
  ['Pending hides the other rows', '✅ Passed', ['/', 'src/table.js', 'src/label.js']],
  ['Exporting keeps the chosen status', '✅ Passed', ['/export', 'src/export/']],
  ['An empty month says so', '✅ Passed', ['/month', 'src/table.js']],
];

function reportText(scenarios, shared = ['src/router.js']) {
  return [
    '# E2E Verification Report', '', '## 3. Executive Summary', '### 4.9 Not a scenario — ❌ Failed', '',
    '## 4. Verification Scenarios', `**Shared code**: ${shared.map(file => `\`${file}\``).join(', ') || '_None._'}`, '',
    ...scenarios.flatMap(([title, result, files], index) => [
      `### 4.${index + 1} ${title} — ${result}`,
      ...(files ? [`- **Screens and code**: ${files.map(file => `\`${file}\``).join(', ')}`] : []),
      '- **Preconditions**: none', '',
    ]),
    '## 5. Discrepancies', '### 4.8 Nor this — ❌ Failed', '',
  ].join('\n');
}

/** The scenarios with the results of some changed, by number. */
const withResults = results => SCENARIOS.map(([title, result, files], index) => [title, results[index + 1] ?? result, files]);

function put(run, file, text) {
  fs.mkdirSync(path.dirname(path.join(run.root, file)), { recursive: true });
  fs.writeFileSync(path.join(run.root, file), text);
}

/**
 * A development run sent back from the browser checkpoint by `option` with
 * `note`. The first review cycle is recorded before it, as in a real run.
 */
function sentBack(t, { option = 'revise-browser-checks', note = 'please look once more before I approve', report = reportText(SCENARIOS), briefed = true } = {}) {
  const run = gitScratch(t, FILES, { name: '2026-12-01-status-filter' });
  const graph = freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Add a status filter' } });
  if (briefed) {
    reviewedLongAgo(run);
  }
  const nodes = {};
  for (const node of graph.nodes) {
    if (node.id === 'e2e-approval') break;
    nodes[node.id] = { status: 'completed' };
  }
  write(run, delegating({ nodes }, run));
  write(run, { node_summaries: { 'verification-approval': { decisions: [{ option: 'continue-to-browser-checks' }] } } });
  if (report !== null) {
    fs.mkdirSync(path.join(run.dir, 'verification'), { recursive: true });
    fs.writeFileSync(path.join(run.dir, 'verification/e2e-verification-report.md'), report);
  }
  const revised = verb(['gate-revise', `--state=${run.state}`, '--node=e2e-approval', `--option=${option}`], { note });
  assert.equal(revised.code, 0, revised.stderr);
  return run;
}

/** One review cycle, built and merged. */
function reviewed(run) {
  for (const name of ['review-brief', 'findings-merge']) {
    const result = verb([name, `--state=${run.state}`]);
    assert.equal(result.code, 0, `${name}: ${result.stderr}`);
  }
}

/** The first review cycle, over long before any answer: the engine's times are whole seconds, and a test can answer within the same one. */
function reviewedLongAgo(run) {
  reviewed(run);
  const file = path.join(run.dir, 'verification/review-brief-1.json');
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), built_at: '2026-12-01T09:00:00Z' }));
}

/** A run whose fix, after `fix-browser-findings`, changed `files`, its review cycle recorded. */
function fixed(t, files, options = {}) {
  const run = sentBack(t, { option: 'fix-browser-findings', note: 'Fix what the checks found', ...options });
  for (const file of files) put(run, file, `fixed ${file}\n`);
  reviewed(run);
  return run;
}

const UNMEASURED = 'Changes since the last browser checks were not measured: the code those checks ran on was not recorded, so files may have changed since.';

function list(run) {
  const result = verb(['browser-scenarios', `--state=${run.state}`, '--node=e2e-verification']);
  assert.equal(result.code, 0, result.stderr);
  const [again, rest = ''] = result.stdout.split('\nNot run again');
  const numbers = text => [...text.matchAll(/^- 4\.(\d+) /gm)].map(match => Number(match[1]));
  return { text: result.stdout, line: result.stdout.split('\n')[2], again: numbers(again), rest: numbers(rest) };
}

test('failed and blocked scenarios run again, and the others are listed as not run again with why', t => {
  const { text, again, rest } = list(sentBack(t, { report: reportText(withResults({ 2: '❌ Failed', 4: '❌ Blocked' })) }));
  assert.equal(text, [
    '## Browser scenarios to run again', '',
    'Run again: 2 of 4 scenarios. Run exactly these, and carry the others over.',
    '- 4.2 Pending hides the other rows — failed',
    '- 4.4 An empty month says so — blocked', '',
    'Not run again: 2 scenarios.',
    '- 4.1 The label reads "Show bookings" — passed, and the note does not name it',
    '- 4.3 Exporting keeps the chosen status — passed, and the note does not name it', '',
    UNMEASURED, '',
  ].join('\n'));
  assert.deepEqual([again, rest], [[2, 4], [1, 3]]);
});

test('a note that names a scenario brings it back, beside the failed ones, by number, title or its own words', t => {
  for (const note of ['look at 4.3 again', 'scenario 3 looked odd', 'Check "Exporting keeps the chosen status" once more', 'is the status still chosen when exporting?']) {
    const { text, again } = list(sentBack(t, { note, report: reportText(withResults({ 2: '❌ Failed' })) }));
    assert.deepEqual(again, [2, 3], note);
    assert.match(text, /^- 4\.3 Exporting keeps the chosen status — named in the note$/m);
  }
});

test('with nothing failed and a note naming no scenario, the whole set runs and the list says why', t => {
  const { line, again } = list(sentBack(t));
  assert.equal(line, 'Run again: the whole set, 4 scenarios — no scenario failed or was blocked, and the note names none.');
  assert.deepEqual(again, []);
});

test('the checks alone sent back with no record of the code they ran on say the changes were not measured, on both lists', t => {
  const whole = sentBack(t);
  put(whole, 'src/table.js', 'by hand\n');
  assert.equal(list(whole).text, [
    '## Browser scenarios to run again', '',
    'Run again: the whole set, 4 scenarios — no scenario failed or was blocked, and the note names none.', '',
    UNMEASURED, '',
  ].join('\n'));
  // An edit by hand on a scenario's file is not listed, and the list never reads as if there were none.
  const some = sentBack(t, { note: 'look at 4.3 again' });
  put(some, 'src/table.js', 'by hand\n');
  const { text, again } = list(some);
  assert.deepEqual(again, [3]);
  assert.ok(text.endsWith(`\n\n${UNMEASURED}\n`), text);
  assert.doesNotMatch(text, /src\/table\.js|no file/);
});

test('a list that measured the changes, or gives the reason it could not, does not end with that line', t => {
  const run = checked(t);
  sendBack(run, 'revise-browser-checks', 'please look once more before I approve');
  assert.doesNotMatch(list(run).text, /were not measured/);
  assert.doesNotMatch(list(fixed(t, ['src/label.js'])).text, /were not measured/);
  assert.doesNotMatch(list(sentBack(t, { report: null })).text, /were not measured/);
});

test('a note asking for all of them runs the whole set, for that reason', t => {
  const { line } = list(sentBack(t, { note: 'Run all the scenarios again', report: reportText(withResults({ 2: '❌ Failed' })) }));
  assert.equal(line, 'Run again: the whole set, 4 scenarios — the note asks for all of them.');
});

test('after a fix, the scenarios whose files it changed run again; a test and a Markdown file are set aside', t => {
  const { text, again, rest } = list(fixed(t, ['src/table.js', 'tests/label.test.js', 'NOTES.md'], { report: reportText(withResults({ 3: '❌ Failed' })) }));
  assert.deepEqual([again, rest], [[2, 3, 4], [1]]);
  assert.match(text, /^- 4\.2 .* — the fix changed `src\/table\.js`$/m);
  assert.match(text, /^- 4\.3 .* — failed$/m);
  assert.match(text, /^- 4\.1 .* — passed, and the fix changed none of its files and the note does not name it$/m);
  assert.match(text, /^Changed by the fix: `NOTES\.md`, `src\/table\.js`, `tests\/label\.test\.js`$/m);
  assert.match(text, /^Set aside, as they draw no screen: `NOTES\.md`, `tests\/label\.test\.js`$/m);
});

test('a folder a scenario names holds the files below it, and a line number after a path is no part of it', t => {
  assert.deepEqual(list(fixed(t, ['src/export/csv.js'])).again, [3]);
  assert.deepEqual(list(fixed(t, ['src/label.js'])).again, [1, 2]);
});

test('a fix that changed shared code runs the whole set and names the file', t => {
  const { line } = list(fixed(t, ['src/router.js', 'src/label.js']));
  assert.equal(line, 'Run again: the whole set, 4 scenarios — the fix changed shared code, `src/router.js`.');
  const every = SCENARIOS.map(([title, result]) => [title, result, ['index.html']]);
  assert.match(list(fixed(t, ['index.html'], { report: reportText(every, []) })).line, /the whole set, 4 scenarios — the fix changed shared code, `index\.html`\.$/, 'a file every scenario names is shared');
});

test('a changed file no scenario names, as with a report that records none, runs the whole set', t => {
  assert.match(list(fixed(t, ['src/new.js', 'src/label.js'])).line, /the whole set, 4 scenarios — the fix changed `src\/new\.js`, which no scenario names, so what it reaches is unknown\.$/);
  const older = SCENARIOS.map(([title, result]) => [title, result, null]);
  assert.match(list(fixed(t, ['src/label.js'], { report: reportText(older, []) })).line, /the whole set, 4 scenarios — the fix changed `src\/label\.js`, which no scenario names/);
});

test('every fix cycle since the answer counts, and so does an edit after the last one', t => {
  const run = fixed(t, ['src/label.js']);
  put(run, 'src/export/csv.js', 'second cycle\n');
  reviewed(run);
  put(run, 'src/table.js', 'by hand\n');
  const { text } = list(run);
  assert.match(text, /^Changed by the fix: `src\/export\/csv\.js`, `src\/label\.js`, `src\/table\.js`$/m);
});

test('a fix that changed only tests, with nothing failed or named, runs the whole set', t => {
  assert.match(list(fixed(t, ['tests/label.test.js'])).line, /the whole set, 4 scenarios — no scenario failed or was blocked, none uses a file the fix changed, and the note names none\.$/);
});

test('changed files that cannot be measured run the whole set, never a narrow one', t => {
  const unreviewed = sentBack(t, { option: 'fix-browser-findings', note: 'Fix it', report: reportText(withResults({ 2: '❌ Failed' })) });
  assert.match(list(unreviewed).line, /the whole set, 4 scenarios — the files the fix changed could not be measured \(no review of the fix was recorded\)\.$/);
  const first = fixed(t, ['src/label.js'], { briefed: false });
  assert.match(list(first).line, /could not be measured \(the code as it was before the fix was not kept\)\.$/);
});

/**
 * A run whose browser checks ran for real, as far as the engine sees: a review,
 * then `edits` by hand, then the step started, its report written and the step
 * completed, which records the code the checks ran on.
 */
function checked(t, { edits = {}, report = reportText(SCENARIOS), git = true } = {}) {
  const run = git ? gitScratch(t, FILES, { name: '2026-12-01-status-filter' }) : scratch(t, { name: '2026-12-01-status-filter' });
  const graph = freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Add a status filter' } });
  if (git) reviewedLongAgo(run);
  const nodes = {};
  for (const node of graph.nodes) {
    if (node.id === 'e2e-verification') break;
    nodes[node.id] = { status: 'completed' };
  }
  write(run, delegating({ nodes }, run));
  write(run, { node_summaries: { 'verification-approval': { decisions: [{ option: 'continue-to-browser-checks' }] } } });
  for (const [file, text] of Object.entries(edits)) put(run, file, text);
  run.completed = check(run, report);
  return run;
}

/** One round of browser checks; with no `report` the step ends without writing one. */
function check(run, report) {
  write(run, { nodes: { 'e2e-verification': { status: 'running' } } });
  if (report !== null) {
    fs.mkdirSync(path.join(run.dir, 'verification'), { recursive: true });
    fs.writeFileSync(path.join(run.dir, REPORT), report);
  }
  return write(run, { nodes: { 'e2e-verification': { status: 'completed' } } });
}

function sendBack(run, option = 'fix-browser-findings', note = 'Fix what the checks found') {
  const revised = verb(['gate-revise', `--state=${run.state}`, '--node=e2e-approval', `--option=${option}`], { note });
  assert.equal(revised.code, 0, revised.stderr);
}

const REPORT = 'verification/e2e-verification-report.md';
const RECORD = 'verification/browser-checks.json';
const recordOf = run => JSON.parse(fs.readFileSync(path.join(run.dir, RECORD), 'utf8'));

/** An edit by hand after the review, seen by the browser checks and undone by the fix. */
function undone(t) {
  const run = checked(t, { edits: { 'src/table.js': 'by hand\n' }, report: reportText(withResults({ 3: '❌ Failed' })) });
  sendBack(run);
  put(run, 'src/table.js', FILES['src/table.js']);
  put(run, 'src/export/csv.js', 'fixed\n');
  reviewed(run);
  return run;
}

test('a fix that undoes an edit made after the review runs that file\'s scenarios again: the browser saw the edit', t => {
  const run = undone(t);
  const { text } = list(run);
  assert.equal(text, [
    '## Browser scenarios to run again', '',
    'Run again: 3 of 4 scenarios. Run exactly these, and carry the others over.',
    '- 4.2 Pending hides the other rows — `src/table.js` changed since the last browser checks',
    '- 4.3 Exporting keeps the chosen status — failed; `src/export/csv.js` changed since the last browser checks',
    '- 4.4 An empty month says so — `src/table.js` changed since the last browser checks', '',
    'Not run again: 1 scenario.',
    '- 4.1 The label reads "Show bookings" — passed, and none of its files changed since the last browser checks and the note does not name it', '',
    'Changed since the last browser checks: `src/export/csv.js`, `src/table.js`', '',
  ].join('\n'));
});

test('a run whose checks ended before their code was recorded compares with the last review, as before', t => {
  const run = undone(t);
  fs.rmSync(path.join(run.dir, RECORD));
  const { text, again } = list(run);
  assert.deepEqual(again, [3]);
  assert.match(text, /^- 4\.2 .* — passed, and the fix changed none of its files and the note does not name it$/m);
  // The review never saw the edit by hand, so undoing it reads as no change.
  assert.match(text, /^Changed by the fix: `src\/export\/csv\.js`$/m);
});

test('the checks alone sent back count an edit made by hand since the last ones', t => {
  const run = checked(t);
  sendBack(run, 'revise-browser-checks', 'please look once more before I approve');
  put(run, 'src/export/csv.js', 'by hand\n');
  const { text, again, rest } = list(run);
  assert.deepEqual([again, rest], [[3], [1, 2, 4]]);
  assert.match(text, /^Changed since the last browser checks: `src\/export\/csv\.js`$/m);
  put(run, 'src/export/csv.js', FILES['src/export/csv.js']);
  assert.equal(list(run).line, 'Run again: the whole set, 4 scenarios — no scenario failed or was blocked, none uses a file changed since the last browser checks, and the note names none.');
  assert.match(list(run).text, /^Changed since the last browser checks: no file$/m);
});

test('a fix is measured from the checks with no review of it, and shared or unnamed files run the whole set', t => {
  const run = checked(t);
  sendBack(run);
  put(run, 'src/label.js', 'fixed\n');
  assert.deepEqual(list(run).again, [1, 2]);
  put(run, 'src/new.js', 'new\n');
  assert.match(list(run).line, /the whole set, 4 scenarios — `src\/new\.js` changed since the last browser checks, and no scenario names it, so what it reaches is unknown\.$/);
  fs.rmSync(path.join(run.root, 'src/new.js'));
  put(run, 'src/router.js', 'fixed\n');
  assert.match(list(run).line, /the whole set, 4 scenarios — shared code changed since the last browser checks, `src\/router\.js`\.$/);
});

test('each round of checks moves the point, and one that wrote no report leaves it', t => {
  const run = checked(t);
  const first = recordOf(run);
  assert.deepEqual(Object.keys(first), ['recorded_at', 'node', 'base', 'snapshot', 'reviewed', 'review_cycle', 'unreviewed']);
  assert.equal(first.node, 'e2e-verification');
  sendBack(run, 'revise-browser-checks');
  put(run, 'src/label.js', 'second\n');
  // The earlier report is from long before this attempt.
  fs.utimesSync(path.join(run.dir, REPORT), new Date('2026-12-01T09:00:00Z'), new Date('2026-12-01T09:00:00Z'));
  check(run, null);
  assert.deepEqual(recordOf(run), first, 'no browser tool, so the last checks are still the first');
  sendBack(run, 'revise-browser-checks');
  assert.deepEqual(list(run).again, [1, 2]);
  check(run, reportText(SCENARIOS));
  assert.notEqual(recordOf(run).snapshot, first.snapshot);
  sendBack(run, 'revise-browser-checks');
  put(run, 'src/export/csv.js', 'third\n');
  assert.deepEqual(list(run).again, [3], 'compared with the last checks, not the first');
});

test('a point that could not be recorded, or is no longer kept, runs the whole set and never the review\'s narrower one', t => {
  const run = checked(t);
  sendBack(run);
  put(run, 'src/label.js', 'fixed\n');
  reviewed(run);
  const record = recordOf(run);
  const keep = snapshot => fs.writeFileSync(path.join(run.dir, RECORD), JSON.stringify({ ...record, snapshot }));
  keep(null);
  assert.match(list(run).line, /the whole set, 4 scenarios — the files changed since the last browser checks could not be measured \(the code they ran on could not be recorded\)\.$/);
  keep('0'.repeat(40));
  assert.match(list(run).line, /could not be measured \(the code they ran on was not kept\)\.$/);
});

test('outside git the checks complete with no record and no word about it', t => {
  const run = checked(t, { git: false });
  assert.equal(fs.existsSync(path.join(run.dir, RECORD)), false);
  assert.doesNotMatch(run.completed.stderr, /browser-checks/);
});

test('a tree that cannot be taken is a warning; the step still completes and the record says so', t => {
  const run = checked(t);
  sendBack(run, 'revise-browser-checks');
  fs.writeFileSync(path.join(run.root, '.git/HEAD'), 'ref: refs/heads/none\n');
  const state = fs.readFileSync(run.state, 'utf8');
  fs.writeFileSync(run.state, state.replace(/^  base_commit: .*\n/m, ''));
  const { stderr } = check(run, reportText(SCENARIOS));
  assert.match(stderr, /^warning: the code the browser checks ran on, in verification\/browser-checks\.json, was not written \(browser-checks-unrecorded: the repository has no commit yet\); the state write is unaffected$/m);
  assert.equal(recordOf(run).snapshot, null);
});

test('no report, or one with no readable scenario, runs the whole set', t => {
  assert.match(list(sentBack(t, { report: null })).line, /^Run again: the whole set — there is no earlier browser report\.$/);
  assert.match(list(sentBack(t, { report: '# Report\n\n### Login works\n' })).line, /lists no scenario that can be read\.$/);
});

test('the verb writes no file of the run', t => {
  const run = fixed(t, ['src/table.js']);
  const before = snapshot(run.dir);
  list(run);
  assert.deepEqual(snapshot(run.dir), before);
});

test('the refusals: an unreadable state, and a node the run does not have', t => {
  const run = sentBack(t);
  const missing = verb(['browser-scenarios', `--state=${path.join(run.dir, 'none.yml')}`, '--node=e2e-verification']);
  assert.deepEqual([missing.code, missing.stdout], [1, '']);
  assert.match(missing.stderr, /^browser-scenarios-state-unreadable: /);
  const unknown = verb(['browser-scenarios', `--state=${run.state}`, '--node=browser']);
  assert.deepEqual([unknown.code, unknown.stdout], [1, '']);
  assert.match(unknown.stderr, /^browser-scenarios-node-unknown: /);
});

test('a heading\'s first icon decides, and a blocked scenario is read however it is written', () => {
  const headings = [
    ['Login — ✅ Passed (re-check; first run ❌ Failed)', 'passed'],
    ['Login: ⚠️ Passed with issues', 'passed with issues'],
    ['Login — ❌ Failed (blocked: not run)', 'blocked'],
    ['Login — ⛔ Blocked', 'blocked'],
    ['Login — Blocked', 'blocked'],
    ['Login — ⚠️ Passed with issues (not run)', 'blocked'],
    ['Login — ❌ Failed', 'failed'],
    ['Login — done', 'its result could not be read'],
  ];
  const text = ['## 4. Verification Scenarios', '```', '### 4.99 In a fence — ❌ Failed', '```', ...headings.map(([heading], index) => `### 4.${index + 1} ${heading}`)].join('\r\n');
  const { scenarios } = readReport(text);
  assert.deepEqual(scenarios.map(each => each.result), headings.map(([, result]) => result));
  assert.deepEqual(scenarios.slice(0, 7).map(each => each.title), Array(7).fill('Login'));
});

test('a note names scenarios by number, list and range, and not by a version or a shared word', () => {
  const scenarios = Array.from({ length: 13 }, (_, index) => ({ number: String(index + 1), title: `Bookings table case ${index + 1}` }));
  const named = note => namedIn(note, scenarios).map(each => Number(each.number));
  assert.deepEqual(named('check 4.3.'), [3]);
  assert.deepEqual(named('4.13 only'), [13]);
  assert.deepEqual(named('scenarios 2, 5 and 7'), [2, 5, 7]);
  assert.deepEqual(named('Scenarios 2-4'), [2, 3, 4]);
  assert.deepEqual(named('we are on 3.4.3 and 4.3.1 now'), []);
  assert.deepEqual(named('the bookings table once more'), []);
});

test('asking for all is told from describing them or ruling them out', () => {
  for (const note of ['Run all scenarios again', 'redo the whole set', 'please rerun everything', 'every check, please', 'run all of the 9 browser checks']) assert.equal(asksForAll(note), true, note);
  for (const note of ['all the checks passed, look at the label', 'do not run the whole set', 'no need to run all the scenarios', 'please look once more before I approve', 'all rows are missing']) assert.equal(asksForAll(note), false, note);
});

const read = file => fs.readFileSync(path.join(ROOT, 'plugins/maister', file), 'utf8');

test('the guide hands the printed list over beside the note and lets the session add nothing', () => {
  const guide = read('skills/workflow-engine/workflows/development.md');
  const section = guide.slice(guide.indexOf('## `e2e-verification`'), guide.indexOf('## `user-docs`')).replace(/\s+/g, ' ');
  assert.match(section, /workflow\.mjs browser-scenarios --state=<state> --node=e2e-verification`/);
  assert.match(section, /what it printed, whole, as its `rerun_set`, and the person's note word for word as its `note`/);
  assert.match(section, /add nothing to the prompt/);
  assert.doesNotMatch(section, /after_fix/);
  // What the list does not know, the summary does not claim: the words quoted are the verb's own.
  assert.ok(section.includes(`"${UNMEASURED.split(':')[0]}", the summary says so too`));
  assert.match(section, /nothing changed only when the list reads "Changed since the last browser checks: no file"/);
});

test('the verifier takes the list as settled, and its report template writes the records the verb reads', () => {
  const agent = read('agents/e2e-test-verifier.md');
  assert.match(agent, /\| `rerun_set` \|/);
  assert.match(agent.replace(/\s+/g, ' '), /re-run exactly those/);
  assert.match(agent, /\*\*Re-run\*\*: not re-run — <why>/);
  assert.match(agent.replace(/\s+/g, ' '), /changes since the last checks were not measured, §8 repeats that sentence, and the report never says that the code is unchanged/);
  assert.doesNotMatch(agent, /after_fix/);

  const template = agent.slice(agent.indexOf('## 4. Verification Scenarios'), agent.indexOf('## 5. Discrepancies'));
  assert.match(template, /❌ Blocked/);
  const filled = template
    .replace(/### 4\.X \{Scenario name\} — .*/, '### 4.1 Login — ❌ Blocked')
    .replace(/(\*\*Shared code\*\*: ).*/, '$1`src/router.js`')
    .replace(/(\*\*Screens and code\*\*: ).*/, '$1`/login`, `src/login.js`');
  assert.deepEqual(readReport(filled), {
    scenarios: [{ number: '1', title: 'Login', result: 'blocked', files: ['/login', 'src/login.js'] }],
    shared: ['src/router.js'],
  });
});

// ---------------------------------------------------------------------------
// what no reviewer has read
// ---------------------------------------------------------------------------

/** The browser checks' step closed again with `summary`, after `edits`. */
function closedWith(run, edits, summary) {
  write(run, { nodes: { 'e2e-verification': { status: 'running' }, 'verification-options': { values: { user_docs_enabled: true } } } });
  for (const [file, text] of Object.entries(edits)) put(run, file, text);
  fs.writeFileSync(path.join(run.dir, REPORT), reportText(SCENARIOS));
  const said = write(run, { nodes: { 'e2e-verification': { status: 'completed' } }, node_summaries: { 'e2e-verification': { summary: 'Checked.', headline: 'Checked.', ...summary } } });
  assert.equal(said.code, 0, said.stderr);
  return said;
}
const atCheckpoint = run => {
  const read = flags => {
    const { code, stdout, stderr } = verb(['gate-brief', `--state=${run.state}`, '--node=e2e-approval', ...flags]);
    assert.equal(code, 0, stderr);
    return JSON.parse(stdout);
  };
  return { question: read(['--json', '--picker=rich']).question, unread: read(['--checkpoint']).unreviewed_fixes };
};
const FIX = { finding: 'The label is cut', change: 'widened it' };
const SETTLED = { risk: 'The label is cut', tag: 'resolved', harm: 'fault', proof: 'label.test.js passes; no reviewer has read this fix' };

test('the question counts the fixes no reviewer has read, with the files that differ from what the review read', t => {
  const run = checked(t);
  sendBack(run, 'revise-browser-checks');
  closedWith(run, { 'src/label.js': 'wider\n' }, { fixes_applied: [FIX], risks: [SETTLED] });
  const one = atCheckpoint(run);
  assert.ok(one.question.split('\n').includes('1 fix no reviewer has read, in 1 file.'), one.question);
  assert.deepEqual(one.unread, { count: 1, files: 1 });
  // A second round adds to them while no review came between.
  sendBack(run, 'revise-browser-checks');
  closedWith(run, { 'src/table.js': 'wider\n' }, { fixes_applied: [{ finding: 'The table is cut', change: 'widened it' }], risks: [] });
  assert.deepEqual(atCheckpoint(run).unread, { count: 2, files: 2 });
  // A review of them ends the count.
  sendBack(run);
  reviewed(run);
  write(run, delegating({ nodes: { verification: { status: 'completed' }, 'verification-approval': { status: 'completed' } } }, run));
  write(run, { node_summaries: { 'verification-approval': { decisions: [{ option: 'continue-to-browser-checks' }] } } });
  closedWith(run, {}, { fixes_applied: [], risks: [] });
  assert.deepEqual([atCheckpoint(run).unread, /no reviewer/.test(atCheckpoint(run).question)], [undefined, false]);
});

test('the fixes no reviewer has read are counted in a question that asks an open choice too', t => {
  const run = checked(t);
  sendBack(run, 'revise-browser-checks');
  closedWith(run, { 'src/label.js': 'wider\n' }, { fixes_applied: [FIX], risks: [SETTLED, 'Your choice: Which label comes first? → The name — it is found by name | The date'] });
  const { stdout, stderr, code } = verb(['gate-brief', `--state=${run.state}`, '--node=e2e-approval', '--ask', '--picker=rich']);
  assert.equal(code, 0, stderr);
  const lines = JSON.parse(stdout.slice(stdout.indexOf('\n\n{') + 2)).questions[0].question.split('\n');
  assert.ok(lines.some(line => line.includes('Which label comes first?')), lines.join('\n'));
  assert.ok(lines.includes('1 fix no reviewer has read, in 1 file.'), lines.join('\n'));
  assert.ok(lines.includes('1 point settled by the run, under More details.'), lines.join('\n'));
});

test('each unread fix counts once, whether a round sends only its own, none again or all so far', t => {
  const run = checked(t);
  const table = { finding: 'The table is cut', change: 'widened it' };
  const round = (edits, summary) => {
    sendBack(run, 'revise-browser-checks');
    closedWith(run, edits, { risks: [], ...summary });
    return atCheckpoint(run).unread;
  };
  assert.deepEqual(round({ 'src/label.js': 'wider\n' }, { fixes_applied: [FIX] }), { count: 1, files: 1 });
  assert.deepEqual(round({}, {}), { count: 1, files: 1 }, 'none sent leaves the earlier list on the step');
  assert.deepEqual(round({}, { fixes_applied: [FIX, table] }), { count: 2, files: 1 });
  assert.deepEqual(round({}, { fixes_applied: [table] }), { count: 2, files: 1 });
  // A review reads them; the list the step still holds is not unread again.
  sendBack(run);
  reviewed(run);
  write(run, delegating({ nodes: { verification: { status: 'completed' }, 'verification-approval': { status: 'completed' } } }, run));
  write(run, { node_summaries: { 'verification-approval': { decisions: [{ option: 'continue-to-browser-checks' }] } } });
  closedWith(run, {}, {});
  assert.equal(atCheckpoint(run).unread, undefined);
  assert.deepEqual(round({ 'src/table.js': 'taller\n' }, { fixes_applied: [FIX, table, { finding: 'The table is flat', change: 'made it taller' }] }), { count: 1, files: 1 });
});

test('a point the browser checks once marked as money is not settled as a mere fault', t => {
  const run = checked(t);
  const total = { risk: 'The total is wrong', tag: 'open', harm: 'money' };
  sendBack(run, 'revise-browser-checks');
  closedWith(run, {}, { risks: [total] });
  sendBack(run, 'revise-browser-checks');
  const { stdout, stderr } = closedWith(run, {}, { risks: [{ risk: total.risk, tag: 'resolved', harm: 'fault', proof: 'total.test.js passes' }] });
  assert.ok((stdout + stderr).includes('it is marked harm money, which the browser checks do not settle'), stdout + stderr);
  assert.ok(atCheckpoint(run).question.includes(total.risk));
});

test('changed files with no fix listed are said beside a settled point, and an edit alone is not', t => {
  const run = checked(t);
  sendBack(run, 'revise-browser-checks');
  closedWith(run, { 'src/label.js': 'wider\n' }, { risks: [SETTLED] });
  assert.ok(atCheckpoint(run).question.split('\n').includes('Changes in 1 file no reviewer has read.'));
  const plain = checked(t);
  sendBack(plain, 'revise-browser-checks');
  closedWith(plain, { 'src/label.js': 'wider\n' }, {});
  assert.equal(atCheckpoint(plain).unread, undefined);
});

test('the browser checks settle no point about access, data, money or a promise with a proof', t => {
  for (const harm of ['access', 'data', 'money', 'promise']) {
    const run = checked(t);
    sendBack(run, 'revise-browser-checks');
    const { stdout, stderr } = closedWith(run, {}, { risks: [{ ...SETTLED, harm }] });
    assert.ok((stdout + stderr).includes(`it is marked harm ${harm}, which the browser checks do not settle; leave it open with its option`), stdout + stderr);
    assert.match(fs.readFileSync(run.state, 'utf8'), new RegExp(`tag: open[^]*?harm: ${harm}|harm: ${harm}[^]*?tag: open`));
  }
});
