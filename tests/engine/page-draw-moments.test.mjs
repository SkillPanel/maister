import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, assertPlainPage, freezePatch, readState, scratch, verb, write } from '../helpers.mjs';

// The moments the engine draws a run's pages: after the commit of every state
// write, and at each wave start and group return through the write they end
// in. A page is written only when its text changed, a refused write draws
// nothing, a page that cannot be drawn is a warning and a missing-page line,
// and a run that had already ended is never drawn again.

const PAGES = path.join(FIXTURES, 'pages');
const BRIEF_MD = 'analysis/product-brief.md';
const BRIEF_PAGE = 'analysis/product-brief.html';
const REPORT_PAGE = 'verification/implementation-verification.html';

/** A frozen pages run with its fixture documents on disk and no page drawn yet. */
function pagesRun(t, { html = true, config = null } = {}) {
  const run = scratch(t, { type: 'pages', name: '2026-01-05-pages' });
  if (config !== null) {
    fs.mkdirSync(path.join(run.root, '.maister'), { recursive: true });
    fs.writeFileSync(path.join(run.root, '.maister', 'config.yml'), config);
  }
  const { patch } = freezePatch({ definition: path.join(PAGES, 'pages.yml'), task: { title: 'Pages sample' }, orchestrator: { options: { html_output: html } } });
  const frozen = verb(['write-state', `--state=${run.state}`], patch, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(frozen.code, 0, frozen.stderr);
  fs.cpSync(path.join(PAGES, 'run'), run.dir, { recursive: true });
  return run;
}

function writeState(run, patch) {
  return verb(['write-state', `--state=${run.state}`], patch);
}

const exists = (run, relative) => fs.existsSync(path.join(run.dir, relative));
const read = (run, relative) => fs.readFileSync(path.join(run.dir, relative), 'utf8');

test('a state write draws every declared page after its commit, and links the page in the same write', t => {
  const run = pagesRun(t);
  assert.ok(!exists(run, BRIEF_PAGE), 'no page before the write');
  const result = writeState(run, { nodes: { brief: { status: 'completed' } }, node_summaries: { brief: { summary: 'Briefed.' } } });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.ok(!result.stdout.includes('companion-missing:'), result.stdout);
  assertPlainPage(read(run, BRIEF_PAGE), ['Product brief: the sample viewer, manifest first'], BRIEF_PAGE);
  assert.ok(exists(run, REPORT_PAGE), 'a document of a step still to run is drawn too once it is on disk');
  assert.ok(!exists(run, 'analysis/notes.html'), 'a document declared with no page gets none');
  const artifacts = readState(run).node_summaries.brief.artifacts;
  assert.deepEqual(artifacts.find(item => item.path === BRIEF_MD), { path: BRIEF_MD, label: null, html: BRIEF_PAGE });
});

test('an unchanged page is not written again, and a changed document is drawn at the next write', t => {
  const run = pagesRun(t);
  write(run, { nodes: { brief: { status: 'completed' } } });
  const page = path.join(run.dir, BRIEF_PAGE);
  const before = fs.readFileSync(page, 'utf8');
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(page, old, old);
  const stamp = fs.statSync(page).mtimeMs;
  write(run, { nodes: { report: { status: 'running' } } });
  assert.equal(fs.statSync(page).mtimeMs, stamp, 'the page keeps its modification time');
  assert.equal(fs.readFileSync(page, 'utf8'), before);

  fs.appendFileSync(path.join(run.dir, BRIEF_MD), '\n## A section added later\n\nWritten after the page.\n');
  write(run, {});
  assert.ok(fs.readFileSync(page, 'utf8').includes('A section added later'), 'the page follows its markdown at the next write');
});

test('a refused write draws nothing', t => {
  const run = pagesRun(t);
  const refused = writeState(run, { not_a_key: true });
  assert.equal(refused.code, 1);
  assert.ok(!exists(run, BRIEF_PAGE), 'the draw follows the commit');
  assert.ok(!exists(run, REPORT_PAGE));
});

test('a page that cannot be drawn is a warning and a companion-missing line; the write still lands', t => {
  const run = pagesRun(t);
  fs.writeFileSync(path.join(run.dir, `${BRIEF_PAGE}.tmp`), 'left by an interrupted write');
  const result = writeState(run, { nodes: { brief: { status: 'completed' } } });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stderr, new RegExp(`^warning: ${BRIEF_PAGE.replace('.', '\\.')} was not written \\(page-undrawn: .*\\); the state write is unaffected$`, 'm'));
  assert.ok(result.stdout.includes(`\ncompanion-missing: brief ${BRIEF_PAGE}\nrules: `), result.stdout);
  assert.match(result.stdout, /rules: .*writing-state\.md § A missing page\n/);
  assert.equal(readState(run).workflow.nodes.brief.status, 'completed');
  assert.ok(exists(run, REPORT_PAGE), 'the other pages are still drawn');
});

test('HTML output off draws nothing, and a page the configuration turned off is not drawn', t => {
  const off = pagesRun(t, { html: false });
  assert.equal(writeState(off, { nodes: { brief: { status: 'completed' } } }).code, 0);
  assert.ok(!exists(off, BRIEF_PAGE));
  assert.ok(!exists(off, REPORT_PAGE));

  const turned = pagesRun(t, { config: 'workflows:\n  pages:\n    html_companions:\n      report: []\n' });
  assert.equal(writeState(turned, { nodes: { brief: { status: 'completed' } } }).code, 0);
  assert.ok(exists(turned, BRIEF_PAGE));
  assert.ok(!exists(turned, REPORT_PAGE), 'the page turned off is not drawn');
});

test('the write that ends a run still draws; a write to a run that had already ended draws nothing', t => {
  const run = pagesRun(t);
  const ending = writeState(run, { task: { status: 'stopped' } });
  assert.equal(ending.code, 0, ending.stderr);
  assert.ok(exists(run, BRIEF_PAGE), 'the ending write draws');

  fs.rmSync(path.join(run.dir, BRIEF_PAGE));
  const later = writeState(run, {});
  assert.equal(later.code, 0, later.stderr);
  assert.ok(!exists(run, BRIEF_PAGE), 'a finished run is never drawn again');
});

const PLAN = `# Implementation Plan

### Task Group 1: Parser

- [ ] 1.1 Write the parser tests
- [ ] 1.2 Implement the parser

### Task Group 2: Writer

- [ ] 2.1 Write the writer tests
`;

const LOG = '# Work Log\n\n## 2026-01-05T09:00:00Z - Implementation Started\n';

test('a wave start and a group return draw the plan\'s page again, its checkboxes current', t => {
  const run = scratch(t, { type: 'plan-pages', name: '2026-01-05-plan-pages' });
  write(run, freezePatch({ definition: path.join(PAGES, 'plan.yml'), task: { title: 'Plan sample' } }).patch);
  const dir = path.join(run.dir, 'implementation');
  fs.mkdirSync(dir, { recursive: true });
  const plan = path.join(dir, 'implementation-plan.md');
  fs.writeFileSync(plan, PLAN);
  fs.writeFileSync(path.join(dir, 'work-log.md'), LOG);
  const page = path.join(dir, 'implementation-plan.html');

  const started = verb(['wave-start', `--plan=${plan}`, '--wave=1', '--groups=1']);
  assert.equal(started.code, 0, started.stderr);
  const open = fs.readFileSync(page, 'utf8');
  assertPlainPage(open, ['Task Group 1: Parser', 'Implement the parser'], 'the plan page');
  assert.equal([...open.matchAll(/data-mark="open"/g)].length, 3);

  const entry = path.join(dir, '.work-log-entry.md');
  fs.writeFileSync(entry, 'Parser done.\n');
  const done = verb(['group-done', `--plan=${plan}`, '--groups=1', `--entry-file=${entry}`]);
  assert.equal(done.code, 0, done.stderr);
  const report = JSON.parse(done.stdout);
  assert.deepEqual(report.sync, { ok: true, written: true, missing_groups: [] });
  assert.ok(!(report.warnings ?? []).some(warning => warning.startsWith('plan-sync-missed')), 'no marker is looked for');
  const ticked = fs.readFileSync(page, 'utf8');
  assert.equal([...ticked.matchAll(/data-mark="done"/g)].length, 2, 'the group\'s two steps are ticked on the page');
  assert.equal([...ticked.matchAll(/data-mark="open"/g)].length, 1);
});
