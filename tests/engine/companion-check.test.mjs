import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, FIXTURES, freeze, readState, scratch, sibling, verb, walkTo, write } from '../helpers.mjs';

// The missing-page checks and the registration, on a custom definition: a
// node that completes owes the pages its definition declares, every state
// write draws them, and when the draw cannot leave one on disk the writer
// names it, and the close names it again.

const DEFINITIONS = path.join(FIXTURES, 'definitions');
const CHECK = path.join(DEFINITIONS, 'companion-check.yml');
const CHECK_OVERLAY = path.join(DEFINITIONS, 'companion-check.overlay.yml');

/** The line that closes the companion paragraph: the section holding the recovery. */
const COMPANION_RULES = `rules: ${path.join(ENGINE_DIR, 'references/writing-state.md')} § A missing page`;

/**
 * A frozen companion-check run with every node pending; the guarded deep-dive
 * is off. Its `remote` node hands work to a member repository, which makes the
 * graph a chain, so the run is frozen under a driver that dispatches one.
 */
function frozen(t, { html = true, overlays = [] } = {}) {
  const run = scratch(t, { type: 'companion-check', name: '2026-01-05-companion-check' });
  freeze(run, { definition: CHECK, overlays, orchestrator: { driver: { kind: 'cockpit', cwd: '/work' }, options: { inputs: { deep: false }, html_output: html } } });
  return run;
}

/** Write a file at `relative` under `dir`, creating its directory. */
function put(dir, relative) {
  const file = path.join(dir, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '# Page\n');
}

/** Keep the draw from writing the page at `relative`: its temp file is already there. */
function block(dir, relative) {
  put(dir, `${relative}.tmp`);
}

/** Let the draw write the page at `relative` again. */
function unblock(dir, relative) {
  fs.rmSync(path.join(dir, `${relative}.tmp`));
}

/** The `warning:` line of a page the write could not draw. */
const undrawn = page => new RegExp(`^warning: ${page.replace(/\./g, '\\.')} was not written \\(page-undrawn: .*\\); the state write is unaffected$`, 'm');

function writeState(run, patch) {
  return verb(['write-state', `--state=${run.state}`], patch);
}

/** The `companion-missing:` paragraph a write printed, as its lines; [] when there is none. */
function companionLines(stdout) {
  return stdout.split('\n').filter(line => line.startsWith('companion-missing: '));
}

test('a node completed through nodes: alone names the page it owes that the draw could not write', t => {
  const run = frozen(t);
  put(run.dir, 'analysis/report.md');
  put(run.dir, 'analysis/data.json');
  block(run.dir, 'analysis/report.html');
  const result = writeState(run, { nodes: { draft: { status: 'completed' } } });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stderr, undrawn('analysis/report.html'));
  // The JSON artifact owes nothing: a companion is written for markdown only.
  // The paragraph closes on its recovery's pointer, and the write's next step
  // follows it: the guarded deep-dive, first in frozen order, whose brief reads its guard.
  assert.ok(result.stdout.endsWith(`\n\ncompanion-missing: draft analysis/report.html\n${COMPANION_RULES}\n`
    + '\nnext: deep-dive (Deep dive) — run node-brief for it\n'), result.stdout);
  assert.deepEqual(companionLines(result.stdout), ['companion-missing: draft analysis/report.html']);
});

test('silent when the page is drawn, the markdown is missing, the key is sanctioned, the node skipped, or completed before', t => {
  const run = frozen(t);
  // The write draws the page beside its markdown.
  put(run.dir, 'analysis/report.md');
  let result = writeState(run, { nodes: { draft: { status: 'completed' } } });
  assert.equal(result.code, 0, result.stderr);
  assert.ok(fs.existsSync(path.join(run.dir, 'analysis/report.html')), 'the write drew the page');
  assert.deepEqual(companionLines(result.stdout), []);

  // The notes were never written, and the log is sanctioned absent with a reason.
  put(run.dir, 'review/log.md');
  result = writeState(run, {
    nodes: { review: { status: 'completed' } },
    node_summaries: { review: { summary: 'Reviewed.', absent: { log: 'nothing to log this time' } } },
  });
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(companionLines(result.stdout), []);

  // A skipped node never completed, so it owes nothing.
  put(run.dir, 'analysis/deep.md');
  result = writeState(run, { nodes: { 'deep-dive': { status: 'skipped' } } });
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(companionLines(result.stdout), []);

  // A node completed by an earlier write is not judged again by a later one.
  const late = frozen(t);
  put(late.dir, 'analysis/report.md');
  block(late.dir, 'analysis/report.html');
  assert.equal(companionLines(writeState(late, { nodes: { draft: { status: 'completed' } } }).stdout).length, 1);
  result = writeState(late, { nodes: { review: { status: 'running' } } });
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(companionLines(result.stdout), []);
});

test('an overlay-added node owes the page its overlay declares', t => {
  const run = frozen(t, { overlays: [CHECK_OVERLAY] });
  put(run.dir, 'verification/extra.md');
  block(run.dir, 'verification/extra.html');
  put(run.dir, 'review/notes.md');
  put(run.dir, 'review/notes.html');
  walkTo(run, ['review']);
  const result = writeState(run, { nodes: { review: { status: 'completed' }, extra: { status: 'completed' } } });
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(companionLines(result.stdout), ['companion-missing: extra verification/extra.html']);
});

test('a sub-run node is held to the companion in its child\'s directory, joined through task_path', t => {
  const run = frozen(t);
  const child = sibling(run, { type: 'companion-check-child', name: '2026-01-05-child' });
  put(child.dir, 'analysis/findings.md');
  // A file of the same name in the parent's directory is not the child's.
  put(run.dir, 'analysis/findings.html');
  walkTo(run, ['audit']);
  const result = writeState(run, { nodes: { audit: { status: 'completed', values: { task_path: child.path, run_id: child.name } } } });
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(companionLines(result.stdout), [`companion-missing: audit ${child.path}/analysis/findings.html`]);

  // Without the child's address there is nowhere to look, and nothing is printed.
  const bare = frozen(t);
  put(bare.dir, 'analysis/findings.md');
  walkTo(bare, ['audit']);
  const silent = writeState(bare, { nodes: { audit: { status: 'completed' } } });
  assert.equal(silent.code, 0, silent.stderr);
  assert.deepEqual(companionLines(silent.stdout), []);
});

test('registration fix: a summary written before the node completed gains the companion; none is created', t => {
  const run = frozen(t);
  write(run, { nodes: { draft: { status: 'running' } }, node_summaries: { draft: { summary: 'Drafted.' } } });
  put(run.dir, 'analysis/report.md');
  put(run.dir, 'analysis/report.html');
  const result = writeState(run, { nodes: { draft: { status: 'completed' } } });
  assert.equal(result.code, 0, result.stderr);
  assert.ok(result.stdout.split('\n').includes('node_summaries.draft'), result.stdout);
  const summary = readState(run).node_summaries.draft;
  assert.equal(summary.status, 'completed');
  assert.equal(summary.summary, 'Drafted.');
  assert.deepEqual(summary.artifacts, [{ path: 'analysis/report.md', label: null, html: 'analysis/report.html' }]);

  // A node with no summary gets none created by its completion.
  put(run.dir, 'review/notes.md');
  put(run.dir, 'review/notes.html');
  const review = writeState(run, { nodes: { review: { status: 'completed' } } });
  assert.equal(review.code, 0, review.stderr);
  assert.equal(Object.hasOwn(readState(run).node_summaries, 'review'), false);
});

test('recovery: the page is linked at once, and draw-pages draws it once its path is free', t => {
  const run = frozen(t);
  put(run.dir, 'analysis/report.md');
  block(run.dir, 'analysis/report.html');
  const first = writeState(run, { nodes: { draft: { status: 'completed' } }, node_summaries: { draft: { summary: 'Drafted.' } } });
  assert.deepEqual(companionLines(first.stdout), ['companion-missing: draft analysis/report.html']);
  assert.equal(readState(run).node_summaries.draft.artifacts[0].html, 'analysis/report.html', 'a declared page is linked whether or not it is on disk');

  unblock(run.dir, 'analysis/report.html');
  const drawn = verb(['draw-pages', `--state=${run.state}`]);
  assert.equal(drawn.code, 0, drawn.stderr);
  assert.ok(drawn.stdout.includes('page-drawn: analysis/report.html'), drawn.stdout);
  assert.ok(fs.existsSync(path.join(run.dir, 'analysis/report.html')));
});

test('run-complete: every missing-artifact line, then every missing-companion line, then the stop notice, the marker last', t => {
  const run = frozen(t);
  put(run.dir, 'analysis/report.md');
  put(run.dir, 'analysis/data.json');
  block(run.dir, 'analysis/report.html');
  write(run, {
    task: { status: 'stopped' },
    nodes: {
      draft: { status: 'completed' },
      review: { status: 'completed' },
      'deep-dive': { status: 'stopped' },
      audit: { status: 'stopped' },
      remote: { status: 'stopped' },
      'wrap-up': { status: 'stopped' },
    },
  });
  const result = verb(['run-complete', `--state=${run.state}`]);
  assert.equal(result.code, 0, result.stderr);
  const lines = result.stdout.split('\n');
  // The artifact lines in the resolved graph's own order, which sorts a node's keys.
  assert.deepEqual(lines.slice(0, 3), [
    'missing-artifact: review review/log.md',
    'missing-artifact: review review/notes.md',
    'missing-companion: draft analysis/report.html',
  ]);
  assert.match(lines[3], /^run stopped: /);
  assert.deepEqual(lines.slice(4), ['RUN-COMPLETE', '']);

  // A failed ending keeps its own exit code, the lines above its marker.
  const failed = frozen(t);
  put(failed.dir, 'analysis/report.md');
  put(failed.dir, 'analysis/data.json');
  block(failed.dir, 'analysis/report.html');
  write(failed, { task: { status: 'failed' }, nodes: { draft: { status: 'completed' }, review: { status: 'failed' } } });
  const failure = verb(['run-complete', `--state=${failed.state}`]);
  assert.equal(failure.code, 1);
  assert.equal(failure.stdout, 'missing-companion: draft analysis/report.html\nRUN-FAILED: node review failed\n');
});

/** Close a companion-check run as completed, every artifact on disk and every companion but `without`. */
function closeCompleted(t, { html = true, without = [] } = {}) {
  const run = frozen(t, { html });
  const child = sibling(run, { type: 'companion-check-child', name: '2026-01-05-child' });
  for (const file of ['analysis/report.md', 'analysis/data.json', 'review/notes.md', 'review/log.md']) put(run.dir, file);
  for (const file of ['analysis/report.html', 'review/notes.html', 'review/log.html']) {
    if (!without.includes(file)) put(run.dir, file);
  }
  put(child.dir, 'analysis/findings.md');
  put(child.dir, 'analysis/findings.html');
  // The dispatched node's work lands in a member repository: its markdown is
  // here, its companion is not, and neither check looks.
  put(child.dir, 'analysis/remote.md');
  const address = { task_path: child.path, run_id: child.name };
  const written = writeState(run, {
    task: { status: 'completed' },
    nodes: {
      draft: { status: 'completed' },
      review: { status: 'completed' },
      'deep-dive': { status: 'skipped' },
      audit: { status: 'completed', values: address },
      remote: { status: 'completed', values: address },
      'wrap-up': { status: 'completed' },
    },
  });
  assert.equal(written.code, 0, written.stderr);
  return { run, written, closed: verb(['run-complete', `--state=${run.state}`]) };
}

test('run-complete: silent with the HTML output off, and a dir: node is never held to a companion', t => {
  const off = closeCompleted(t, { html: false, without: ['analysis/report.html', 'review/notes.html', 'review/log.html'] });
  assert.deepEqual(companionLines(off.written.stdout), []);
  assert.equal(off.closed.code, 0, off.closed.stderr);
  assert.equal(off.closed.stdout, 'RUN-COMPLETE\n');

  const on = closeCompleted(t);
  assert.deepEqual(companionLines(on.written.stdout), []);
  assert.equal(on.closed.code, 0, on.closed.stderr);
  assert.equal(on.closed.stdout, 'RUN-COMPLETE\n');
  // A run with a `dir:` node is driven, so no wrap-up pointer is printed.
  assert.equal(on.closed.stderr, '');
});

test('recovery without a summary: the page is registered by the summary write still owed', t => {
  const run = frozen(t);
  put(run.dir, 'review/notes.md');
  put(run.dir, 'review/log.md');
  block(run.dir, 'review/notes.html');
  block(run.dir, 'review/log.html');
  walkTo(run, ['review']);
  const first = writeState(run, { nodes: { review: { status: 'completed' } } });
  assert.equal(first.code, 0, first.stderr);
  assert.deepEqual(companionLines(first.stdout),
    ['companion-missing: review review/notes.html', 'companion-missing: review review/log.html']);
  assert.equal(Object.hasOwn(readState(run).node_summaries ?? {}, 'review'), false, 'no summary is invented');

  unblock(run.dir, 'review/notes.html');
  unblock(run.dir, 'review/log.html');
  const owed = writeState(run, { node_summaries: { review: { summary: 'Reviewed.' } } });
  assert.equal(owed.code, 0, owed.stderr);
  assert.deepEqual(companionLines(owed.stdout), []);
  const artifacts = readState(run).node_summaries.review.artifacts;
  assert.deepEqual(artifacts.map(artifact => artifact.html), ['review/notes.html', 'review/log.html']);
});

/** Date the file at `relative` under `dir` `seconds` from now, its access and modification times both. */
function age(dir, relative, seconds) {
  const when = new Date(Date.now() + seconds * 1000);
  fs.utimesSync(path.join(dir, relative), when, when);
}

test('a page older than its markdown is drawn again by the next write, and no companion-stale line is printed', t => {
  const run = frozen(t);
  put(run.dir, 'analysis/report.md');
  let result = writeState(run, { nodes: { draft: { status: 'completed' } } });
  assert.equal(result.code, 0, result.stderr);

  // A later step edits the draft's markdown and registers nothing of it.
  age(run.dir, 'analysis/report.html', -60);
  fs.appendFileSync(path.join(run.dir, 'analysis/report.md'), '\n## Amended by the audit\n');
  put(run.dir, 'review/notes.md');
  result = writeState(run, { nodes: { review: { status: 'completed' } } });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.doesNotMatch(result.stdout, /companion-stale:/);
  assert.deepEqual(companionLines(result.stdout), []);
  assert.ok(fs.readFileSync(path.join(run.dir, 'analysis/report.html'), 'utf8').includes('Amended by the audit'), 'the page shows the markdown as it is now');

  const off = frozen(t, { html: false });
  put(off.dir, 'analysis/report.md');
  const silent = writeState(off, { nodes: { draft: { status: 'completed' } } });
  assert.equal(silent.code, 0, silent.stderr);
  assert.equal(silent.stdout.includes('companion-'), false);
  assert.ok(!fs.existsSync(path.join(off.dir, 'analysis/report.html')), 'nothing is drawn with HTML output off');
});
