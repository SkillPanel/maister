import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ENGINE_DIR, ROOT, delegating, freeze, gitScratch, snapshot, verb, write } from '../helpers.mjs';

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
    reviewed(run);
    // The first review was over long before the answer, not in the same second.
    const file = path.join(run.dir, 'verification/review-brief-1.json');
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), built_at: '2026-12-01T09:00:00Z' }));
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

/** A run whose fix, after `fix-browser-findings`, changed `files`, its review cycle recorded. */
function fixed(t, files, options = {}) {
  const run = sentBack(t, { option: 'fix-browser-findings', note: 'Fix what the checks found', ...options });
  for (const file of files) put(run, file, `fixed ${file}\n`);
  reviewed(run);
  return run;
}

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
});

test('the verifier takes the list as settled, and its report template writes the records the verb reads', () => {
  const agent = read('agents/e2e-test-verifier.md');
  assert.match(agent, /\| `rerun_set` \|/);
  assert.match(agent.replace(/\s+/g, ' '), /re-run exactly those/);
  assert.match(agent, /\*\*Re-run\*\*: not re-run — <why>/);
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
