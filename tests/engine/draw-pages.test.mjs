import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, ROOT, assertPlainPage, freezePatch, scratch, scratchTree, verb, write } from '../helpers.mjs';

// The draw-pages verb: each of its four calls, the lines it prints, the
// no-page cases that are not refusals, its seven refusals and its exit codes,
// over a frozen run whose steps declare document pages.

const PAGES = path.join(FIXTURES, 'pages');
const DEFINITION = path.join(PAGES, 'pages.yml');
const INTERFACE = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugins/maister/interface.json'), 'utf8'));

const BRIEF_PAGE = 'analysis/product-brief.html';
const REPORT_PAGE = 'verification/implementation-verification.html';

/**
 * A frozen pages run holding the fixture documents, its brief step completed.
 * `html` is the run's HTML output; `config` the project's config.yml, read at
 * the freeze.
 */
function pagesRun(t, { html = true, config = null } = {}) {
  const run = scratch(t, { type: 'pages', name: '2026-01-05-pages' });
  if (config !== null) {
    fs.mkdirSync(path.join(run.root, '.maister'), { recursive: true });
    fs.writeFileSync(path.join(run.root, '.maister', 'config.yml'), config);
  }
  const { patch } = freezePatch({ definition: DEFINITION, task: { title: 'Pages sample' }, orchestrator: { options: { html_output: html } } });
  const frozen = verb(['write-state', `--state=${run.state}`], patch, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(frozen.code, 0, frozen.stderr);
  // The brief completed before its documents are copied in: a state write
  // draws every page whose markdown is on disk, and these tests are the verb's.
  write(run, { nodes: { brief: { status: 'completed' } } });
  fs.cpSync(path.join(PAGES, 'run'), run.dir, { recursive: true });
  return run;
}

/** The run's state with its task's status set by hand, as a run that has ended records it. */
function ended(run, status) {
  const text = fs.readFileSync(run.state, 'utf8');
  fs.writeFileSync(run.state, text.replace(/^(task:\n(?:  .*\n)*?  status: )in_progress$/m, `$1${status}`));
}

function draw(args, cwd = undefined) {
  return verb(['draw-pages', ...args], undefined, cwd ? { CLAUDE_PROJECT_DIR: cwd } : {});
}

function lines(stdout) {
  return stdout.split('\n').filter(line => line !== '');
}

/** A refusal: exit 1, nothing on stdout, the code first on stderr. */
function refused(result, code, message) {
  assert.equal(result.code, 1, result.stderr);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, `${code}: ${message}\n`);
}

test('--state draws every declared page whose markdown is on disk, and a second call writes nothing', t => {
  const run = pagesRun(t);
  const first = draw([`--state=${run.state}`]);
  assert.equal(first.code, 0, first.stderr);
  assert.deepEqual(lines(first.stdout), [`page-drawn: ${BRIEF_PAGE}`, `page-drawn: ${REPORT_PAGE}`]);
  assert.equal(first.stderr, '');
  assert.ok(!fs.existsSync(path.join(run.dir, 'analysis/notes.html')), 'a document declared with no page gets none');
  const brief = fs.readFileSync(path.join(run.dir, BRIEF_PAGE), 'utf8');
  assertPlainPage(brief, ['Product brief: the sample viewer, manifest first', 'Written by the phase Product brief'], BRIEF_PAGE);
  assert.ok(brief.includes('data-fam-title="Pages sample" data-fam-page="analysis/product-brief.html" data-fam-root=".."'));
  assert.ok(brief.includes('data-kind="page" data-href="../verification/implementation-verification.html#findings"'));
  const report = fs.readFileSync(path.join(run.dir, REPORT_PAGE), 'utf8');
  assertPlainPage(report, ['Nothing to fix.'], REPORT_PAGE);
  assert.ok(report.includes('<div class="t-meta">Written by the phase Verification</div>'), 'a phase still to run: the line ends after its title');

  const stamp = fs.statSync(path.join(run.dir, BRIEF_PAGE)).mtimeMs;
  const second = draw([`--state=${run.state}`]);
  assert.equal(second.code, 0, second.stderr);
  assert.deepEqual(lines(second.stdout), [`page-unchanged: ${BRIEF_PAGE}`, `page-unchanged: ${REPORT_PAGE}`]);
  assert.equal(fs.statSync(path.join(run.dir, BRIEF_PAGE)).mtimeMs, stamp, 'an unchanged page is not written');
  assert.equal(fs.readFileSync(path.join(run.dir, BRIEF_PAGE), 'utf8'), brief, 'the same bytes');
});

test('--file draws that document\'s page in its run, and both flags draw it in the run --state names', t => {
  const run = pagesRun(t);
  const alone = draw([`--file=${path.join(run.dir, 'analysis/product-brief.md')}`]);
  assert.equal(alone.code, 0, alone.stderr);
  assert.deepEqual(lines(alone.stdout), [`page-drawn: ${BRIEF_PAGE}`]);
  assert.ok(!fs.existsSync(path.join(run.dir, REPORT_PAGE)), 'only the named document is drawn');
  const both = draw([`--state=${run.state}`, `--file=${path.join(run.dir, 'verification/implementation-verification.md')}`]);
  assert.equal(both.code, 0, both.stderr);
  assert.deepEqual(lines(both.stdout), [`page-drawn: ${REPORT_PAGE}`]);
  assert.deepEqual(lines(draw([`--state=${run.state}`, `--file=${path.join(run.dir, 'analysis/product-brief.md')}`]).stdout), [`page-unchanged: ${BRIEF_PAGE}`]);
});

test('--file with no run around it draws the page beside the document from the markdown alone', t => {
  const root = scratchTree(t, { '.maister/.keep': '', 'notes/subset.md': fs.readFileSync(path.join(PAGES, 'subset.md'), 'utf8') });
  const file = path.join(root, 'notes/subset.md');
  const first = draw([`--file=${file}`]);
  assert.equal(first.code, 0, first.stderr);
  assert.deepEqual(lines(first.stdout), [`page-drawn: ${file.replace(/\.md$/, '.html')}`]);
  const page = fs.readFileSync(path.join(root, 'notes/subset.html'), 'utf8');
  assertPlainPage(page, ['The subset, row by row', 'tilde fence'], 'a page with no run');
  assert.ok(page.includes('<body class="fam" data-fam-name="The subset, row by row">'));
  assert.deepEqual(lines(draw([`--file=${file}`]).stdout), [`page-unchanged: ${file.replace(/\.md$/, '.html')}`]);
});

test('a document with no page in its run prints no-page with its reason and exits 0, for each of the three reasons', t => {
  const run = pagesRun(t);
  const notes = draw([`--file=${path.join(run.dir, 'analysis/notes.md')}`]);
  assert.equal(notes.code, 0, notes.stderr);
  assert.deepEqual(lines(notes.stdout), ['no-page: analysis/notes.md — no step of the workflow declares a page for it']);
  assert.ok(!fs.existsSync(path.join(run.dir, 'analysis/notes.html')));

  const off = pagesRun(t, { html: false });
  const offFile = draw([`--file=${path.join(off.dir, 'analysis/product-brief.md')}`]);
  assert.equal(offFile.code, 0, offFile.stderr);
  assert.deepEqual(lines(offFile.stdout), ['no-page: analysis/product-brief.md — the run\'s HTML output is off']);
  const offState = draw([`--state=${off.state}`]);
  assert.equal(offState.code, 0, offState.stderr);
  assert.deepEqual(lines(offState.stdout), [`pages-off: ${off.state}`]);
  assert.ok(!fs.existsSync(path.join(off.dir, BRIEF_PAGE)), 'nothing is drawn with HTML output off');

  const config = pagesRun(t, { config: 'workflows:\n  pages:\n    html_companions:\n      report: []\n' });
  const turned = draw([`--file=${path.join(config.dir, 'verification/implementation-verification.md')}`]);
  assert.equal(turned.code, 0, turned.stderr);
  assert.deepEqual(lines(turned.stdout), ['no-page: verification/implementation-verification.md — the project\'s configuration turned its page off']);
  assert.deepEqual(lines(draw([`--state=${config.state}`]).stdout), [`page-drawn: ${BRIEF_PAGE}`], 'the page turned off is not drawn with --state either');
});

test('an explainer page is left byte for byte: page-unchanged in a run that draws pages, no-page alone with HTML output off', t => {
  const explainer = '<!DOCTYPE html>\n<html><body><nav class="crumbs">Older explainer</nav></body></html>\n';
  for (const html of [true, false]) {
    const run = pagesRun(t, { html });
    const file = path.join(run.dir, 'outputs/brief-explainer.html');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, explainer);
    const result = draw([`--file=${file}`]);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(lines(result.stdout), [html ? 'page-unchanged: outputs/brief-explainer.html' : 'no-page: outputs/brief-explainer.html — the run\'s HTML output is off']);
    assert.equal(fs.readFileSync(file, 'utf8'), explainer, 'the explainer is as it was');
  }
});

test('--file on a marked explainer fills it in place, and --state fills each declared explainer on disk with the pages', t => {
  const run = scratch(t, { type: 'pages', name: '2026-01-05-explained' });
  const { patch } = freezePatch({ definition: path.join(PAGES, 'explained.yml'), task: { title: 'Explained sample' }, orchestrator: { options: { html_output: true } } });
  assert.equal(verb(['write-state', `--state=${run.state}`], patch, { CLAUDE_PROJECT_DIR: run.root }).code, 0);
  write(run, { nodes: { brief: { status: 'completed' } } });
  fs.cpSync(path.join(PAGES, 'run'), run.dir, { recursive: true });
  const explainer = path.join(run.dir, 'analysis/brief-explainer.html');
  const marked = fs.readFileSync(path.join(PAGES, 'explainer/brief-explainer.html'), 'utf8');
  fs.writeFileSync(explainer, marked);
  const filled = draw([`--file=${explainer}`]);
  assert.equal(filled.code, 0, filled.stderr);
  assert.deepEqual(lines(filled.stdout), ['page-drawn: analysis/brief-explainer.html']);
  const text = fs.readFileSync(explainer, 'utf8');
  assert.ok(text.includes('<body class="fam" data-fam-name="Explainer" data-fam-title="Explained sample" data-fam-page="analysis/brief-explainer.html" data-fam-root="..">'));
  assert.ok(text.includes('<!-- family:bar --><script>\n'));
  assert.deepEqual(lines(draw([`--file=${explainer}`]).stdout), ['page-unchanged: analysis/brief-explainer.html']);
  fs.writeFileSync(explainer, marked);
  const all = draw([`--state=${run.state}`]);
  assert.equal(all.code, 0, all.stderr);
  assert.deepEqual(lines(all.stdout), [`page-drawn: ${BRIEF_PAGE}`, 'page-drawn: analysis/brief-explainer.html'], 'the explainer follows the documents\' pages');
  assert.equal(fs.readFileSync(explainer, 'utf8'), text, 'the same fill as --file');
  fs.writeFileSync(explainer, '<!DOCTYPE html>\n<html><body><nav class="crumbs">Older explainer</nav></body></html>\n');
  assert.deepEqual(lines(draw([`--state=${run.state}`]).stdout), [`page-unchanged: ${BRIEF_PAGE}`], 'an explainer with no marked places is left out');
});

test('each refusal exits 1 with its code first on stderr and nothing drawn', t => {
  const run = pagesRun(t);
  const missing = path.join(run.dir, 'nowhere.yml');
  const missingState = draw([`--state=${missing}`]);
  assert.equal(missingState.code, 1);
  assert.match(missingState.stderr, new RegExp(`^draw-pages-state-unreadable: ${missing.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} cannot be read as a state document \\(.+\\)\\. Nothing was drawn; point --state at the run's orchestrator-state\\.yml\\.\\n$`));

  const bare = path.join(run.root, 'bare-state.yml');
  fs.writeFileSync(bare, 'task:\n  title: "No workflow"\n');
  refused(draw([`--state=${bare}`]), 'draw-pages-not-a-run', `${bare} carries no workflow block, so the engine never froze it. Nothing was drawn; name a frozen run's state, or draw one document with --file alone.`);

  const absent = path.join(run.dir, 'analysis/absent.md');
  const unreadable = draw([`--file=${absent}`]);
  assert.equal(unreadable.code, 1);
  assert.match(unreadable.stderr, /^draw-pages-file-unreadable: .+absent\.md cannot be read \(.+\)\. Nothing was drawn; name a markdown document or an explainer page that is on disk\.\n$/);

  const text = path.join(run.dir, 'analysis/notes.txt');
  fs.writeFileSync(text, 'notes');
  refused(draw([`--file=${text}`]), 'draw-pages-file-kind', `${text} is neither a markdown document nor an explainer page. Nothing was drawn; a page is drawn from its markdown, so name the document.`);

  const outside = path.join(PAGES, 'subset.md');
  refused(draw([`--state=${run.state}`, `--file=${outside}`]), 'draw-pages-file-outside', `${outside} is not inside the run of ${run.state}. Nothing was drawn; name a document of that run, or leave --state out to draw the file by itself.`);

  const tmp = path.join(run.dir, `${BRIEF_PAGE}.tmp`);
  fs.writeFileSync(tmp, 'a write in progress');
  const unwritable = draw([`--file=${path.join(run.dir, 'analysis/product-brief.md')}`]);
  assert.equal(unwritable.code, 1);
  assert.equal(unwritable.stdout, '');
  assert.match(unwritable.stderr, new RegExp(`^draw-pages-page-unwritable: ${BRIEF_PAGE} could not be written \\(.+\\)\\. The document is unchanged; free the path and run the same command again\\.\\n$`));
  // With --state alone the page it cannot write is a line and a warning, and the others are still drawn.
  const state = draw([`--state=${run.state}`]);
  assert.equal(state.code, 0, state.stderr);
  assert.deepEqual(lines(state.stdout), [`page-undrawn: ${BRIEF_PAGE}`, `page-drawn: ${REPORT_PAGE}`]);
  assert.match(state.stderr, new RegExp(`^warning: ${BRIEF_PAGE} could not be drawn \\(.+\\); the other pages were drawn\\n$`));
  fs.rmSync(tmp);

  for (const status of ['completed', 'failed', 'stopped']) {
    const over = pagesRun(t);
    ended(over, status);
    refused(draw([`--state=${over.state}`]), 'draw-pages-run-ended', `The run of ${over.state} has ended (${status}), and a finished run's pages are never drawn again. Nothing was written.`);
    const byFile = draw([`--file=${path.join(over.dir, 'analysis/product-brief.md')}`]);
    assert.equal(byFile.code, 1);
    assert.match(byFile.stderr, new RegExp(`^draw-pages-run-ended: The run of .+orchestrator-state\\.yml has ended \\(${status}\\)`));
    assert.ok(!fs.existsSync(path.join(over.dir, BRIEF_PAGE)), `${status}: nothing is drawn`);
  }
});

test('neither flag is a usage error, exit 2', () => {
  const result = draw([]);
  assert.equal(result.code, 2);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /^usage: draw-pages needs --state, --file, or both\nusage: workflow\.mjs draw-pages /);
});

test('the interface file lists exactly the seven codes under draw-pages and the four under sync-plan', () => {
  const verbs = INTERFACE.engine.verbs;
  assert.deepEqual(verbs['draw-pages'].flags, ['file', 'state']);
  assert.deepEqual(verbs['draw-pages'].refusals, [
    'draw-pages-file-kind',
    'draw-pages-file-outside',
    'draw-pages-file-unreadable',
    'draw-pages-not-a-run',
    'draw-pages-page-unwritable',
    'draw-pages-run-ended',
    'draw-pages-state-unreadable',
  ]);
  assert.deepEqual(verbs['sync-plan'].refusals, ['companion-unreadable', 'companion-unwritable', 'plan-duplicate-group', 'plan-unreadable']);
});
