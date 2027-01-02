import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { ROOT } from '../helpers.mjs';
import { deliver, element, fakeDocument, fakeWindow, runFamily } from '../fixtures/pages/fake-dom.mjs';

// The dashboard page: one lead band that changes with the moment, the phases
// as rows, the documents, then decisions, risks and task characteristics, all
// drawn from the run's data alone by `dashboard.js`, the one script the page
// loads, which reads the data again every five seconds, calls nothing on a
// network and stores nothing.

const ASSETS = path.join(ROOT, 'plugins/maister/skills/orchestrator-framework/assets');
const read = name => fs.readFileSync(path.join(ASSETS, name), 'utf8').replace(/\r\n/g, '\n');
const script = read('dashboard.js');
const html = read('dashboard.html');

/** The page's drawing functions, from its script run in a bare context: with no document it starts nothing. */
function page() {
  const context = vm.createContext({});
  vm.runInContext(script, context);
  return context;
}

const NOW = Date.parse('2026-12-02T21:20:00Z');
const at = minutes => new Date(NOW - minutes * 60000).toISOString();

function phase(id, name, status, extra = {}) {
  return { id, name, status, started: null, completed: null, skip_reason: null, summary: null, decisions: [], risks: [], artifacts: [], gate: null, ...extra };
}

/** A development run part way through: three phases done, one skipped, the implementation running in waves. */
function going() {
  return {
    generated: at(0),
    task: { title: 'Viewer rework', type: 'development', status: 'in_progress', description: 'Rework the viewer.\nManifest first.', path: '.maister/tasks/development/2026-12-02-viewer', current_activity: null },
    characteristics: { has_ui: true, risk_level: 'medium', touches_data: false },
    phases: [
      phase('analysis', 'Explore and propose the scope', 'completed', { started: at(200), completed: at(157), headline: 'Manifest first.', decisions: [{ decision: 'Manifest first', by: 'run' }, { decision: 'Bare pages', by: 'operator' }], risks: [{ risk: 'Spellings are published', tag: 'open' }], artifacts: [{ path: 'analysis/notes.md', label: null, html: null }] }),
      phase('ui-mockups', 'UI mockups', 'skipped', { skip_reason: 'the brief already covers every view' }),
      phase('planning', 'Implementation plan', 'completed', { started: at(150), completed: at(139), headline: '12 groups in 7 waves.', artifacts: [{ path: 'implementation/implementation-plan.md', label: null, html: 'implementation/implementation-plan.html' }] }),
      phase('implementation', 'Implementation', 'in_progress', {
        started: at(72),
        headline: 'Wave 4 of 7.',
        attempt: 2,
        fixes: [{ finding: 'A test named one tool', change: 'reworded' }],
        progress: {
          groups_done: 5, groups_total: 12, current_wave: 4, running_wave: 4, skipped: [], reverted: ['Group 6 — two tests name one tool'], waves_total: 7, waves: [],
          groups: [
            ...['1', '2', '3', '4', '5'].map(group => ({ group, state: 'done', at: at(100) })),
            { group: '6', state: 'reverted', at: '2026-12-02T21:09:00Z' },
            { group: '7', state: 'running', at: at(10) },
            ...['8', '9'].map(group => ({ group, state: 'to_run', at: null })),
            { group: '10', state: 'running', at: at(10) },
            ...['11', '12'].map(group => ({ group, state: 'to_run', at: null })),
          ],
        },
      }),
      phase('verification', 'Verification', 'pending'),
    ],
    verification: { status: null, suite_run: null, suite_rule: null, issues: [], fixes: [], reverify_count: 0 },
    pages: [
      { kind: 'dashboard', name: 'Dashboard', href: 'dashboard.html', written: true, changing: false },
      { kind: 'document', name: 'Implementation plan', href: 'implementation/implementation-plan.html', phase: 'planning', written: true, changing: true },
      { kind: 'document', name: 'Verification report', href: 'verification/implementation-verification.html', phase: 'verification', written: false, changing: false },
      { kind: 'explainer', name: 'Explainer', href: 'implementation/spec-explainer.html', phase: 'planning', written: true, changing: false },
      { kind: 'mockups', name: 'Final screens v003', href: 'analysis/mockups/index.html#v003', phase: 'analysis', written: true, changing: false },
    ],
  };
}

const band = (context, data) => context.leadBand(data, NOW);
const text = markup => markup.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

test('the "Running" band: the count, the phase and its elapsed time, the group strip, the wave sentence and the plan', () => {
  const lead = band(page(), going());
  assert.match(lead, /data-band="running"/);
  assert.match(text(lead), /^Running2 of 5 phases · 1 skipped/);
  assert.ok(text(lead).includes('Implementationrunning for 1 h 12 min'), text(lead));
  assert.equal((lead.match(/<div class="strip db-groups">([\s\S]*?)<\/div>/)[1].match(/<i /g) || []).length, 12, 'one segment per group');
  assert.ok(text(lead).includes('Wave 4 of 7. Groups 7 and 10 are running side by side; group 6 was sent back at '), text(lead));
  assert.ok(text(lead).includes(' 5 of 12 groups are done. Implementation plan ↗'), text(lead));
  assert.ok(lead.includes('<a href="implementation/implementation-plan.html" target="_blank" rel="noopener">'));
  // Between phases: the first phase that has not ended; nothing started: Starting.
  const between = going();
  between.phases[3].status = 'completed';
  assert.match(band(page(), between), /data-band="between"[\s\S]*<div class="t-title">Verification<\/div>/);
  const fresh = going();
  for (const each of fresh.phases) each.status = 'pending';
  assert.ok(text(band(page(), fresh)).startsWith('StartingdevelopmentFirst phase: Explore and propose the scope'));
});

test('the Implementation row\'s chip names the wave the band names: the running wave while one runs, else the last finished one', () => {
  const context = page();
  const data = going();
  const impl = data.phases[3];
  Object.assign(impl.progress, { current_wave: 2, running_wave: 3 });
  assert.ok(text(band(context, data)).includes('Wave 3 of 7.'), text(band(context, data)));
  assert.ok(text(context.phaseRow(data, impl, NOW)).includes('5/12 groups · wave 3'), text(context.phaseRow(data, impl, NOW)));
  impl.progress.running_wave = null;
  assert.ok(text(band(context, data)).includes('Wave 2 of 7.'), text(band(context, data)));
  assert.ok(text(context.phaseRow(data, impl, NOW)).includes('5/12 groups · wave 2'), text(context.phaseRow(data, impl, NOW)));
  Object.assign(impl.progress, { current_wave: null, running_wave: null });
  assert.ok(!text(context.phaseRow(data, impl, NOW)).includes('· wave'), 'no wave known, none named');
});

test('the "Needs you" band, and the checkpoint\'s own row; with no waiting key the band is "Running"', () => {
  const context = page();
  const data = going();
  data.phases[3] = phase('approval', 'Approve the design direction', 'in_progress', { started: at(6) });
  data.waiting = { node: 'approval', title: 'Approve the design direction', question: 'Approve the direction, or send it back with a note?', since: at(6), read_first: [{ path: 'analysis/notes.md', href: null }, { path: 'implementation/implementation-plan.md', href: 'implementation/implementation-plan.html' }] };
  const lead = band(context, data);
  assert.match(lead, /class="band warn fs-lead db-band db-lead" data-band="needs-you"/);
  assert.ok(text(lead).startsWith('Needs youApprove the design direction · waiting for 6 min · 2 of 5 phases · 1 skipped'), text(lead));
  assert.ok(lead.includes('<div class="t-title db-question">Approve the direction, or send it back with a note?</div>'));
  assert.ok(text(lead).includes('Read first Implementation plan ↗'), 'the first review file that has a page');
  assert.ok(lead.includes('<b>Answer in the terminal.</b>'));
  const row = context.phaseRow(data, data.phases[3], NOW);
  assert.ok(row.includes('<span class="t-meta">A checkpoint: waits for your answer in the terminal.</span>'));
  assert.ok(row.includes('<span class="pill warn">waits for you</span>'));
  delete data.waiting;
  assert.match(band(context, data), /data-band="running"[\s\S]*Approve the design direction/);
});

test('the "Done" band: the phases, when it finished and how long it took, the outcome, the verification line, the main result by name and the other documents as a quiet row', () => {
  const data = going();
  data.task.status = 'completed';
  for (const each of data.phases) if (each.status !== 'skipped') Object.assign(each, { status: 'completed', started: each.started ?? at(30), completed: each.completed ?? at(20) });
  data.phases[4].headline = 'The viewer is built manifest first.';
  data.verification = { status: 'passed', suite_run: 'passed', issues: [{ severity: 'info', description: 'A note' }], fixes: [], reverify_count: 0 };
  data.pages.push({ kind: 'document', name: 'Product brief', href: 'analysis/product-brief.html', phase: 'analysis', written: true, changing: false });
  data.pages[2].written = true;
  data.pages[2].main = true;
  const lead = band(page(), data);
  assert.match(lead, /class="band ok fs-lead db-band db-lead" data-band="done"/);
  assert.match(text(lead), /^Done4 of 5 phases · 1 skipped · finished \d{1,2} [A-Z][a-z]{2}, \d{2}:\d{2} · took 3 h(?!\d| \d)/);
  assert.ok(lead.includes('<div class="t-sect db-outcome">The viewer is built manifest first.</div>'));
  assert.ok(text(lead).includes('Verificationpassed'));
  assert.ok(text(lead).includes('Test suite: ran and passed · 1 info · nothing to fix'), text(lead));
  // The main result's name is the one primary button, with what it is and where it came from beside it.
  assert.ok(lead.includes('<div class="db-main"><span class="over">Main result</span><a href="verification/implementation-verification.html" target="_blank" rel="noopener" class="ctl primary">Verification report <span class="fs-nt">↗</span></a><span class="t-meta db-main-kind">Document · from Verification</span></div>'), lead);
  assert.equal(lead.split('class="ctl primary"').length - 1, 1, 'one primary button');
  assert.equal(lead.split('href="verification/implementation-verification.html"').length - 1, 1, 'the band links the main result once');
  // The other written documents follow as a quiet row of plain links, newest first, every one of them.
  const quiet = lead.slice(lead.indexOf('<div class="db-links">'));
  assert.ok(text(quiet).startsWith('Also writtenExplainer ↗·Implementation plan ↗ changes as the work goes·Product brief ↗·Final screens v003 ↗'), text(quiet));
  assert.doesNotMatch(quiet, /class="ctl/, 'no button among them');
  assert.doesNotMatch(lead, /db-results|more below/, 'no row of buttons, nothing counted');
  assert.doesNotMatch(text(page().pageHtml(data, NOW)), /remaining|left to run|estimated|expected to finish/i, 'no time is predicted');
  // An explainer as the main result says what it is.
  data.pages[2].main = false;
  data.pages[3].main = true;
  assert.ok(band(page(), data).includes('<span class="t-meta db-main-kind">Explainer · the whole run told on one page · from Implementation plan</span>'));
});

test('a finished run of a workflow that names no main result: no primary button, the quiet row alone with every written document newest first', () => {
  const data = going();
  data.task.status = 'completed';
  for (const each of data.phases) if (each.status !== 'skipped') Object.assign(each, { status: 'completed', started: each.started ?? at(30), completed: each.completed ?? at(20) });
  data.pages.push({ kind: 'document', name: 'Product brief', href: 'analysis/product-brief.html', phase: 'analysis', written: true, changing: false });
  data.pages[2].written = true;
  const lead = band(page(), data);
  assert.doesNotMatch(lead, /ctl primary|Main result|db-main/);
  assert.ok(text(lead).includes('WrittenVerification report ↗·Explainer ↗·Implementation plan ↗ changes as the work goes·Product brief ↗·Final screens v003 ↗'), text(lead));
  assert.doesNotMatch(lead, /class="ctl|more below/, 'plain links, none counted away');
  const all = page().pageHtml(data, NOW);
  assert.doesNotMatch(all, /main result/i, 'no document is marked anywhere');
});

test('the "Running" band lists the documents written so far, newest first, and none as the main result', () => {
  const data = going();
  data.pages[1].main = true;
  const lead = band(page(), data);
  assert.ok(text(lead).includes('Written so farExplainer ↗Implementation plan ↗Final screens v003 ↗'), text(lead));
  assert.doesNotMatch(lead, /ctl primary|Main result/, 'a run still going has no primary button');
  const stopped = going();
  stopped.task.status = 'stopped';
  stopped.pages[1].main = true;
  const end = band(page(), stopped);
  assert.ok(text(end).includes('WrittenExplainer ↗Implementation plan ↗Final screens v003 ↗'), text(end));
  assert.doesNotMatch(end, /ctl primary|Main result/, 'a stopped run lists what it wrote, none as its result');
  const quiet = going();
  quiet.pages = quiet.pages.map(each => ({ ...each, written: each.kind === 'dashboard' }));
  assert.doesNotMatch(band(page(), quiet), /db-results/, 'nothing written, no row');
  // Past four the rest are counted, with a link that opens the documents card.
  const many = going();
  many.pages.push({ kind: 'document', name: 'Product brief', href: 'analysis/product-brief.html', phase: 'analysis', written: true, changing: false });
  many.pages.push({ kind: 'document', name: 'Specification', href: 'implementation/spec.html', phase: 'planning', written: true, changing: false });
  const counted = band(page(), many);
  assert.equal(counted.split('class="ctl"').length - 1, 4, 'four buttons');
  assert.ok(counted.includes('<a class="t-meta db-more" href="#documents">1 more below</a>'), counted);
  assert.ok(script.includes('app.querySelectorAll("a.db-more").forEach(link => link.addEventListener("click", () => { docs.open = true; docsOpen = true; }));'), 'the link opens the card it leads to');
});

test('the "Stopped" band names a failed phase with its headline, else the checkpoint where the run was stopped with its answer', () => {
  const context = page();
  const failed = going();
  failed.task.status = 'failed';
  failed.phases[3].status = 'failed';
  failed.phases[3].headline = 'Group 6 failed its tests twice.';
  const lead = band(context, failed);
  assert.match(lead, /class="band crit fs-lead db-band db-lead" data-band="stopped"/);
  assert.ok(text(lead).startsWith('Stopped2 of 5 phases · 1 skipped'));
  assert.ok(lead.includes('<span class="t-title">Implementation</span><span class="pill crit fs-r">failed</span>'));
  assert.ok(text(lead).includes('Group 6 failed its tests twice.'));
  const stopped = going();
  stopped.task.status = 'stopped';
  stopped.phases[2].gate = { question: 'Approve the plan?', answer: 'Stop here' };
  Object.assign(stopped.phases[3], { status: 'skipped', stopped: true });
  Object.assign(stopped.phases[4], { status: 'skipped', stopped: true });
  const at2 = band(context, stopped);
  assert.ok(text(at2).includes('Implementation planAnswered: Stop here'), text(at2));
  const terminal = going();
  terminal.task.status = 'stopped';
  terminal.phases[2].gate = null;
  terminal.phases[2].decisions = [{ decision: 'Approve', by: 'operator', option: 'approve' }, { decision: 'Stop here', by: 'operator', option: 'stop-here' }];
  Object.assign(terminal.phases[3], { status: 'skipped', stopped: true });
  Object.assign(terminal.phases[4], { status: 'skipped', stopped: true });
  assert.ok(text(band(context, terminal)).includes('Implementation planAnswered: Stop here'), 'with no gate card the band gives the last answer recorded at the checkpoint');
  assert.ok(context.phaseRow(stopped, stopped.phases[4], NOW).includes('<span class="t-meta">Stopped</span>'), 'a phase recorded stopped reads Stopped in place of Skipped');
});

test('the documents: a card below the phases, folded behind its counts, that opens to the written ones as whole-row links, the main one first and marked once the run is done, then the quiet ones', () => {
  const data = going();
  data.phases[0].absent = [{ artifact: 'gaps', path: 'analysis/gap-analysis.md', reason: 'nothing to compare' }];
  data.pages[1].main = true;
  const rows = page().documentRows(data).join('\n');
  assert.ok(rows.includes('<a class="db-drow" href="implementation/implementation-plan.html" target="_blank" rel="noopener"><span class="db-dn">Implementation plan <span class="fs-nt">↗</span></span><span class="end">Implementation plan · changes as the work goes</span></a>'), rows);
  assert.doesNotMatch(rows, /main result/, 'a run still going calls no document its result');
  assert.ok(rows.includes('Explainer <span class="fs-nt">↗</span></span><span class="end">Explainer</span></a>'));
  assert.ok(rows.includes('Final screens v003 <span class="fs-nt">↗</span></span><span class="end">Mockups</span></a>'));
  assert.ok(rows.includes('<div class="db-drow dim">Verification report — not written yet</div>'));
  assert.ok(rows.includes('<div class="db-drow dim">gap-analysis.md — not produced: nothing to compare</div>'));
  assert.ok(rows.includes('<div class="db-drow"><span class="fs-plain">analysis/notes.md</span><span class="end">no page</span></div>'));
  assert.equal(rows.split('implementation/implementation-plan.html').length - 1, 1, 'a registered document with a page is listed once');
  assert.ok(rows.indexOf('Final screens v003') < rows.indexOf('Implementation plan') && rows.indexOf('Implementation plan') < rows.indexOf('Verification report'), 'written ones in run order, before the quiet ones');
  const all = page().pageHtml(data, NOW);
  assert.ok(all.includes('<details class="card db-docs db-docfold" id="documents"><summary class="fs-hd"><span class="caret" aria-hidden="true">▸</span><span class="over">Documents</span><span class="t-meta fs-r">3 written · 1 not written yet · 1 not produced · 1 without a page</span></summary>'), 'folded, its counts on its one line');
  assert.ok(all.indexOf('class="card db-phases"') < all.indexOf('class="card db-docs'), 'the documents come after the phases');
  assert.ok(page().documentsCard(data).endsWith(rows.replace(/\n/g, '') + '</details>'), 'it opens to the rows, the quiet ones after the written ones, with no fold of their own');
  // Opened once, it is drawn open on every read after.
  const context = page();
  vm.runInContext('docsOpen = true', context);
  assert.ok(context.documentsCard(data).startsWith('<details class="card db-docs db-docfold" id="documents" open>'));
  assert.ok(script.includes('docs.addEventListener("toggle", () => { docsOpen = docs.open; });'), 'a reader\'s toggle is kept');
  // A run that has ended: a document it did not write is not written, not "yet"; the main result comes first, marked.
  data.task.status = 'completed';
  const done = page().documentRows(data);
  assert.ok(done.includes('<div class="db-drow dim">Verification report — not written</div>'));
  assert.ok(done[0].includes('Implementation plan <span class="fs-nt">↗</span></span><span class="pill acc">main result</span>'), 'the finished run puts it first and marks it');
  assert.deepEqual(Array.from(done.slice(1, 3), row => row.match(/<span class="db-dn">([^<]+)/)[1].trim()), ['Final screens v003', 'Explainer'], 'the rest in run order');
  assert.ok(page().pageHtml(data, NOW).includes('3 written · 1 not written · 1 not produced · 1 without a page</span></summary>'));
  // Nothing written yet: one line says so, and the quiet rows follow.
  data.task.status = 'in_progress';
  data.pages = data.pages.map(each => ({ ...each, written: each.kind === 'dashboard' }));
  data.phases[2].artifacts = [];
  const empty = page().documentsCard(data);
  assert.ok(empty.includes('<span class="t-meta fs-r">0 written · 4 not written yet · 1 not produced · 1 without a page</span></summary><div class="db-line t-body dim">No document is written yet.</div><div class="db-drow dim">'), empty);
});

test('a finished run folds each stretch of two or more skipped phases into one quiet row that opens to their rows; a lone skip, a stopped phase and a run still going keep their rows', () => {
  const data = going();
  data.task.status = 'completed';
  data.phases = [
    phase('analysis', 'Explore and propose the scope', 'completed', { started: at(60), completed: at(50) }),
    phase('tdd-red', 'Failing test', 'skipped', { skip_reason: 'no defect to reproduce' }),
    phase('ui-mockups', 'UI mockups', 'skipped'),
    phase('planning', 'Implementation plan', 'completed', { started: at(40), completed: at(30) }),
    phase('docs', 'User documentation', 'skipped'),
  ];
  const rows = page().phasesCard(data, NOW);
  assert.equal(rows.split('<details class="db-skips"').length - 1, 1, 'one fold');
  assert.ok(rows.includes('<details class="db-skips" data-skip="tdd-red"><summary class="db-prow dim"><span class="dot skip"></span><span class="db-pw"><b>2 phases skipped</b><span class="t-meta">Failing test · UI mockups</span></span><span class="db-tags" aria-hidden="true">show</span><span class="fs-chev"></span></summary><div class="db-skiprows">'), rows);
  const fold = rows.slice(rows.indexOf('<details class="db-skips"'), rows.indexOf('</details>'));
  assert.ok(fold.includes('<b>Failing test</b><span class="t-meta">Skipped: no defect to reproduce</span>') && fold.includes('<b>UI mockups</b>'), 'it opens to today\'s rows');
  assert.ok(rows.indexOf('Explore and propose the scope') < rows.indexOf('2 phases skipped') && rows.indexOf('2 phases skipped') < rows.indexOf('<b>Implementation plan</b>'), 'where the stretch stood');
  assert.ok(rows.includes('<div class="db-prow dim"><span class="dot skip"></span><span class="db-pw"><b>User documentation</b><span class="t-meta">Skipped</span>'), 'a lone skip keeps its row');
  // Opened once, it is drawn open on every read after; "Expand all" and "Collapse all" open and close it.
  const context = page();
  vm.runInContext('openSkips.add("tdd-red")', context);
  assert.ok(context.phasesCard(data, NOW).includes('<details class="db-skips" data-skip="tdd-red" open>') && context.phasesCard(data, NOW).includes('aria-hidden="true">hide</span><span class="fs-chev up">'));
  assert.ok(script.includes('app.querySelectorAll("details.db-skips").forEach(fold => { fold.open = open; });'), 'the two buttons reach the folds');
  assert.ok(script.includes('app.querySelectorAll("details.db-skips").forEach(fold => fold.addEventListener("toggle", () => toggleSkips(fold)));'), 'a reader\'s toggle is kept');
  // A run still going folds nothing.
  data.task.status = 'in_progress';
  assert.doesNotMatch(page().phasesCard(data, NOW), /db-skips/);
  // Phases recorded stopped are not folded, on any run.
  data.task.status = 'completed';
  Object.assign(data.phases[1], { stopped: true });
  Object.assign(data.phases[2], { stopped: true });
  assert.doesNotMatch(page().phasesCard(data, NOW), /db-skips/);
  data.task.status = 'stopped';
  assert.doesNotMatch(page().phasesCard(data, NOW), /db-skips/);
});

test('an open phase\'s documents: a page not written yet is its name, dim, and never a link; a written page is a link; a file no page names keeps its own link', () => {
  const context = page();
  const data = going();
  const report = { path: 'verification/implementation-verification.md', label: null, html: 'verification/implementation-verification.html' };
  const unwritten = context.artifactRow(data, report);
  assert.equal(unwritten, '<div class="db-line t-body dim">Verification report — not written yet</div>');
  assert.ok(context.documentRows(data).includes('<div class="db-drow dim">Verification report — not written yet</div>'), 'the wording of the Documents card');
  data.phases[4].artifacts = [report];
  const body = context.phaseBody(data, data.phases[4]);
  assert.ok(body.includes('<div class="over">Documents</div>' + unwritten), body);
  assert.doesNotMatch(body, /<a\b/, 'the phase links no page that is not there');
  data.pages[2].written = true;
  assert.equal(context.artifactRow(data, report), '<div class="db-line t-body"><a href="verification/implementation-verification.html" target="_blank" rel="noopener">Verification report <span class="fs-nt">↗</span></a></div>');
  const plan = { path: 'implementation/implementation-plan.md', label: null, html: 'implementation/implementation-plan.html' };
  assert.ok(context.artifactRow(data, plan).includes('Implementation plan <span class="fs-nt">↗</span></a> <span class="pill acc">changes as the work goes</span>'));
  // Data that lists no page for the file: the registered page is the link, and a file with none is plain text.
  const older = { ...data, pages: undefined };
  assert.equal(context.artifactRow(older, report), '<div class="db-line t-body"><a href="verification/implementation-verification.html" target="_blank" rel="noopener">implementation-verification.md <span class="fs-nt">↗</span></a></div>');
  assert.equal(context.artifactRow(data, { path: 'analysis/notes.md', label: null, html: null }), '<div class="db-line t-body"><span class="fs-plain">analysis/notes.md</span> <span class="t-meta">no page</span></div>');
});

test('the figures kept: the about strip, the phase rows and their pills, the right column, the fold of all files and the foot', () => {
  const data = going();
  data.phases[0].decisions.push({ decision: 'Held for you', by: 'run', triage: { held: true, class: 'approve' } }, { decision: 'Answered by the host', by: 'run', actor: { kind: 'host', id: 'copilot' } }, { decision: 'An earlier answer', by: 'operator', earlier: true, attempt: 1 }, { decision: 'Taken back', by: 'operator', answered_by: 'Dana', earlier: true, taken_back: true });
  data.verification = { status: 'passed_with_issues', suite_run: 'skipped', issues: [{ severity: 'warning', description: 'Open one', category: 'tests', fixable: true }, { severity: 'info', description: 'Fixed one', fixed: true }], fixes: ['Fixed one'], reverify_count: 2 };
  const all = page().pageHtml(data, NOW);
  const plain = text(all);
  // The about strip: the description as a fold, the workflow's name, the status pill, the updated line, the path.
  assert.ok(all.includes('<summary class="t-meta" title="open the whole description">Description</summary><p class="t-meta db-desc">Rework the viewer.\nManifest first.</p></details>'));
  assert.ok(all.includes('<span class="t-meta">development</span><span class="pill acc">in progress</span><span class="t-meta db-updated" id="dbUpdated">updated 0 s ago</span><code class="fs-path">.maister/tasks/development/2026-12-02-viewer</code>'));
  // A phase row: its pills in order, its duration; a skipped row dim with its reason; a row not started.
  const row = page().phaseRow(data, data.phases[3], NOW);
  assert.ok(text(row).includes('running5/12 groups · wave 4attempt 21 fixed1h 12m'), text(row));
  assert.ok(row.indexOf('5/12 groups · wave 4') < row.indexOf('attempt 2') && row.indexOf('attempt 2') < row.indexOf('1 fixed'));
  assert.ok(row.includes('role="button" tabindex="0" aria-expanded="true"'), 'the running phase opens by default, one target that opens with Enter');
  assert.ok(text(page().phaseRow(data, data.phases[0], NOW)).includes('4 decisions1 open risk1 document43m'), text(page().phaseRow(data, data.phases[0], NOW)));
  assert.ok(page().phaseRow(data, data.phases[1], NOW).startsWith('<div class="db-prow dim"><span class="dot skip"></span><span class="db-pw"><b>UI mockups</b><span class="t-meta">Skipped: the brief already covers every view</span>'));
  assert.ok(text(page().phaseRow(data, data.phases[4], NOW)).endsWith('not started'));
  // A reason that already opens with the row's word is not given the word again.
  const said = (reason, extra = {}) => page().phaseRow(data, { ...data.phases[1], skip_reason: reason, ...extra }, NOW).match(/<span class="t-meta">([^<]*)<\/span>/)[1];
  assert.equal(said('Skipped: no defect to reproduce.'), 'Skipped: no defect to reproduce.');
  assert.equal(said('skipped with the failing test: no defect.'), 'skipped with the failing test: no defect.');
  assert.equal(said('Skipping it saved a day'), 'Skipped: Skipping it saved a day', 'only the word itself');
  assert.equal(said('Stopped at the plan', { stopped: true }), 'Stopped at the plan');
  assert.equal(said('Skipped: earlier', { stopped: true }), 'Stopped: Skipped: earlier', 'a stopped row keeps its own word');
  assert.ok(row.includes('<div class="over">Fixed by the run</div>') && row.includes('<div class="over">Open questions and risks</div><div class="db-line t-body dim">None recorded in this phase.</div>'));
  assert.ok(row.includes('<div class="over">Skipped and sent-back groups</div>'));
  // The right column: the verification wordings, the decisions with who settled each, the risks, the characteristics.
  for (const words of ['passed with issues', '(2 re-runs)', 'Test suite: not run again; it passed during implementation', '✓ fixed', 'tests · auto-fixable', 'Fixes applied']) assert.ok(plain.includes(words), words);
  assert.ok(all.includes('<span class="over">Decisions</span><span class="t-meta fs-r">4 — 1 by you</span>'), 'counted once, an earlier answer left out');
  assert.ok(all.includes('<span class="src run">Analysis</span>') && all.includes('<span class="src operator">You</span>') && all.includes('<span class="src host">Copilot</span>'));
  assert.ok(all.includes('<span class="src held">Held</span><span class="src cls">needs your approval</span>'));
  assert.ok(all.includes('earlier answer · attempt 1'));
  assert.ok(all.includes('Taken back <span class="pill">on record before, taken back</span></div>'), 'an answer taken back is credited to nobody');
  assert.ok(all.includes('<span class="over">Open questions and risks</span><span class="t-meta fs-r">1 open risk · 0 resolved</span>'));
  assert.ok(all.includes('<div class="db-drow">has ui<span class="end">yes</span></div>'));
  assert.ok(all.indexOf('has ui') < all.indexOf('risk level'), 'detected first');
  assert.ok(plain.includes('All files2'));
  assert.ok(all.endsWith('<div class="db-foot t-meta">Workflow dashboard · data: <code>dashboard-data.js</code> · read again every 5 s</div>'));
  assert.ok(html.includes('Waiting for <code>dashboard-data.js</code>…'), 'the page\'s only line until the data is read');
});

test('a risk a person accepted is labelled accepted and counted apart, and a page with none reads as before', () => {
  const data = going();
  data.phases[2].risks = [{ risk: 'An old queue stays', tag: 'tradeoff', accepted: 'planning-findings-old-queue' }, { risk: 'Slower on a phone', tag: 'tradeoff' }];
  const card = page().risksCard(data);
  assert.ok(card.includes('1 open risk · 1 trade-off · 0 resolved · 1 accepted</span>'), card);
  assert.match(card, /<span class="pill[^"]*">accepted<\/span> An old queue stays/);
  assert.match(card, /<span class="pill[^"]*">(?!accepted)[^<]+<\/span> Slower on a phone/);
  delete data.phases[2].risks[0].accepted;
  assert.ok(page().risksCard(data).includes('1 open risk · 2 trade-offs · 0 resolved</span>'));
});

test('the open count holds only what is open; trade-offs, follow-ups and later items are counted by name', () => {
  const card = tags => {
    const data = going();
    for (const phase of data.phases) phase.risks = [];
    data.phases[2].risks = Object.entries(tags).flatMap(([tag, count]) => Array.from({ length: count }, (_, i) => ({ risk: `${tag} ${i}`, tag })));
    return /fs-r">([^<]*)</.exec(page().risksCard(data))[1];
  };
  assert.equal(card({ open: 5, tradeoff: 5, followup: 3, resolved: 4 }), '5 open risks · 5 trade-offs · 3 follow-ups · 4 resolved');
  assert.equal(card({ stop: 1, tradeoff: 1, followup: 1, later: 1 }), '1 open risk · 1 trade-off · 1 follow-up · 1 for later · 0 resolved');
  assert.equal(card({ open: 2, resolved: 1 }), '2 open risks · 1 resolved');
  assert.equal(card({ tradeoff: 1 }), 'no open risks · 1 trade-off · 0 resolved');
});

test('a choice nobody answered is an open choice, counted apart from the open risks', () => {
  const data = going();
  data.phases[0].risks = [{ risk: 'Who may see it?', tag: 'open', choice: true }, { risk: 'Rows are lost', tag: 'open' }];
  const card = page().risksCard(data);
  assert.ok(card.includes('fs-r">1 open risk · 1 open choice · 0 resolved</span>'), card);
  assert.match(card, /<span class="pill[^"]*">open choice<\/span> Who may see it\?/);
});

test("a step's row counts its open risks alone, and says nothing of risks when none is open", () => {
  const data = going();
  const accepted = { risk: 'An old queue stays', tag: 'tradeoff', accepted: 'planning-findings-old-queue' };
  const resolved = { risk: 'Tests shared a file', tag: 'resolved' };
  const rowOf = risks => page().phaseRow(data, { ...data.phases[2], risks }, NOW);
  assert.ok(rowOf([accepted, resolved, { risk: 'Rows are lost', tag: 'open' }, { risk: 'The licence forbids it', tag: 'stop' }]).includes('<span class="pill warn">2 open risks</span>'));
  const settled = rowOf([accepted, resolved]);
  assert.doesNotMatch(settled, /class="pill warn"/);
  assert.match(settled, /accepted<\/span> An old queue stays/, 'still listed in the row');
});

test('the verification card says how each requirement came out: not met first with its reason, then not confirmed, the met ones folded', () => {
  const data = going();
  data.phases[4].name = 'Browser checks';
  data.verification = {
    status: 'passed_with_issues', suite_run: 'passed', fixes: [], reverify_count: 0,
    issues: [{ id: 1, severity: 'warning', description: 'The export drops the <last> row' }],
    requirements: [
      { id: 'R1', text: 'List the reports', group: 'Browsing', result: 'met' },
      { id: 'R9', text: 'An export is written to the audit log', group: 'Exporting', result: 'open' },
      { id: 'R3', text: 'Export as <CSV>', group: 'Exporting', result: 'open', finding: 1 },
      { id: 'R7', text: 'The list keeps its filter', result: 'open', step: data.phases[4].id },
      { id: 'R8', text: 'Export twice', result: 'open', finding: 4 },
      { id: 'done-when-1', text: 'The button downloads a file', result: 'met' },
      { id: 'user-story-quiet-night', text: 'A reader gets no text at night', group: 'User Stories', result: 'met' },
    ],
  };
  const card = page().verificationCard(data);
  assert.ok(card.includes('<div class="over">Requirements</div><div class="db-line t-meta">3 not met · 1 not confirmed · 3 met</div>'), card);
  const lines = [
    '<span class="pill crit">not met</span> Export as &lt;CSV&gt;<div class="t-meta">R3 · Exporting · issue 1: The export drops the &lt;last&gt; row</div>',
    '<span class="pill crit">not met</span> The list keeps its filter<div class="t-meta">R7 · found by Browser checks</div>',
    '<span class="pill crit">not met</span> Export twice<div class="t-meta">R8 · issue 4</div>',
    '<span class="pill warn">not confirmed</span> An export is written to the audit log<div class="t-meta">R9 · Exporting · no reason recorded</div>',
    '<span class="doc-w">3 met</span>',
    'List the reports<div class="t-meta">R1 · Browsing</div>',
    'The button downloads a file<div class="t-meta">Done when</div>',
    'A reader gets no text at night<div class="t-meta">Quiet night · User Stories</div>',
    '<div class="over">Issues</div>',
  ].map(line => {
    const at = card.indexOf(line);
    assert.ok(at !== -1, `the card holds ${line}\n${card}`);
    return at;
  });
  assert.deepEqual(lines, [...lines].sort((a, b) => a - b), 'in that order');
  assert.doesNotMatch(card, /<details[^>]*\bopen\b/, 'the met ones stay folded');
});

test('the verification card with every requirement met shows the count and the fold alone, and with none recorded says nothing of them', () => {
  const data = going();
  data.verification = { status: 'passed', suite_run: 'passed', issues: [], fixes: [], reverify_count: 0, requirements: [{ id: 'R1', text: 'List the reports', result: 'met' }] };
  const card = page().verificationCard(data);
  assert.ok(card.includes('<div class="db-line t-meta">1 met</div>') && card.includes('<span class="doc-w">1 met</span>'), card);
  assert.doesNotMatch(card, /not met|not confirmed/);
  for (const requirements of [undefined, null, []]) {
    data.verification.requirements = requirements;
    assert.doesNotMatch(page().verificationCard(data), /Requirements|<div class="over">Issues/);
  }
});

test('the page loads dashboard.js and nothing else; neither file calls a network or stores anything; the data is read every five seconds', () => {
  assert.deepEqual(html.match(/<script\b[^>]*>/g), ['<script src="dashboard.js">']);
  assert.ok(html.includes('<script src="dashboard.js"></script>'));
  assert.doesNotMatch(html, /<link\b(?! rel="icon" href="data:,">)|@import|url\(/);
  assert.equal(html.match(/<link\b[^>]*>/g)?.length, 1, 'one link element: the empty icon');
  assert.ok(html.includes('<title>Workflow dashboard</title>\n<link rel="icon" href="data:,">'), 'the empty icon, so a browser asks for no favicon');
  for (const [name, source] of [['dashboard.html', html], ['dashboard.js', script]]) {
    assert.doesNotMatch(source, /\bfetch\b|XMLHttpRequest|WebSocket|https?:\/\/|localStorage|sessionStorage|indexedDB|document\.cookie/, name);
  }
  assert.ok(script.includes('s.src = "dashboard-data.js?t=" + Date.now();'), 'a script element with a changing query');
  assert.ok(script.includes('setInterval(readData, 5000);'));
  assert.ok(script.includes('MAISTER_FAMILY.bar({ data: d, name: "Dashboard", page: "dashboard.html", home: null });'), 'the bar, with the data just read');
  assert.match(html, /<body class="fam">/, 'the body carries the root class and never data-fam-name');
  assert.doesNotMatch(html, /data-fam-name/);
});

/** The family's script as the dashboard carries it, between its two marker lines. */
const FAMILY_COPY = script.slice(script.indexOf('// family:bar') + '// family:bar'.length, script.indexOf('// /family:bar'));

const MENU_DATA = {
  task: { title: 'Sample run' },
  phases: [{ id: 'brief', name: 'Product brief' }],
  pages: [
    { kind: 'dashboard', name: 'Dashboard', href: 'dashboard.html', written: true, changing: false },
    { kind: 'document', name: 'Product brief', href: 'analysis/product-brief.html', phase: 'brief', written: true, changing: false },
  ],
};

/** The dashboard's bar as `dashboard.js` draws it on a read, in a window framed or not. */
function dashboardBar(framed) {
  const document = fakeDocument({ class: 'fam' });
  const family = runFamily(FAMILY_COPY, { document, window: fakeWindow({ framed }) });
  assert.equal(document.body.children.length, 0, 'the dashboard\'s body carries no data-fam-name, so the script starts nothing by itself');
  family.bar({ data: MENU_DATA, name: 'Dashboard', page: 'dashboard.html', home: null });
  return document.body.children[0];
}

test('the dashboard\'s bar: the title as plain text, "Dashboard", the "Pages" control with the dashboard marked, the switch', () => {
  const bar = dashboardBar(false);
  assert.deepEqual(bar.children.map(child => child.className), ['fam-run', 'fam-sep', 'fam-here', 'fam-anchor', 'fam-grow', 'fam-switch']);
  assert.equal(bar.children[0].tag, 'span', 'on the dashboard the title is plain text');
  assert.equal(bar.children[2].textContent, 'Dashboard');
  const [, menu] = bar.children[3].children;
  const marked = menu.children.filter(line => line.className.includes('fam-cur'));
  assert.deepEqual(marked.map(line => [line.textContent, line.getAttribute('href')]), [['Dashboardthis page', 'dashboard.html']]);
  assert.equal(menu.children.find(line => line.textContent === 'Product brief' && line.tag === 'a').getAttribute('href'), 'analysis/product-brief.html');
});

test('shown inside another page\'s frame the dashboard\'s bar is slim: the "Pages" control only', () => {
  const bar = dashboardBar(true);
  assert.equal(bar.className, 'fam-bar fam-slim');
  assert.deepEqual(bar.children.map(child => child.className), ['fam-anchor', 'fam-grow']);
});

/** The dashboard's whole script started on a page that holds its `app` element, with the timers it set. */
function startedDashboard() {
  const document = fakeDocument({ class: 'fam' }, [element('div', { id: 'app' })]);
  const window = fakeWindow();
  const intervals = [];
  runFamily(script, { document, window, intervals });
  const again = intervals.find(each => each.ms === 5000).fn;
  const read = data => {
    deliver(document, window, data);
    return document.body.children.find(child => child.className.startsWith('fam-bar'));
  };
  const onPage = node => { for (let at = node; at; at = at.parentNode) if (at === document.body) return true; return false; };
  return { document, read, again, onPage };
}

test('a read of unchanged data leaves the bar as it stands, so an open "Pages" menu keeps the row a reader is on; changed data draws it again', () => {
  const { document, read, again, onPage } = startedDashboard();
  const bar = read(structuredClone(MENU_DATA));
  assert.ok(bar, 'the first read draws the bar');
  const [button, menu] = bar.children.find(child => child.className === 'fam-anchor').children;
  button.listeners.click();
  assert.equal(menu.hidden, false, 'the menu is open');
  const row = menu.children.find(line => line.tag === 'a' && line.textContent === 'Product brief');
  const drawn = document.getElementById('app').innerHTML;

  again();
  assert.equal(read(structuredClone(MENU_DATA)), bar);
  assert.ok(onPage(row), 'the row a reader is on is still on the page');
  assert.equal(document.getElementById('app').innerHTML, drawn);
  assert.equal(document.body.children.filter(child => child.tag === 'script').length, 0, 'each read\'s script element is taken out');

  again();
  const more = structuredClone(MENU_DATA);
  more.pages.push({ kind: 'document', name: 'Specification', href: 'implementation/spec.html', phase: 'brief', written: true, changing: false });
  assert.equal(read(more), bar, 'the bar is drawn again in place');
  const [, fresh] = bar.children.find(child => child.className === 'fam-anchor').children;
  assert.notEqual(fresh, menu, 'changed data builds the menu again');
  assert.equal(onPage(row), false, 'the row of the earlier draw is gone with it');
  assert.ok(fresh.children.some(line => line.tag === 'a' && line.textContent === 'Specification'), 'with the page the data now lists');
  assert.equal(fresh.hidden, false, 'as open as it was');
});

test('changed data draws the bar again with the focus on the row a keyboard reader is on, and on the menu\'s first row when that row is no longer listed', () => {
  const { document, read, again } = startedDashboard();
  const bar = read(structuredClone(MENU_DATA));
  const anchor = () => bar.children.find(child => child.className === 'fam-anchor');
  anchor().children[0].listeners.click();
  anchor().listeners.keydown({ key: 'ArrowDown', preventDefault() {}, stopPropagation() {} });
  const row = document.activeElement;
  assert.equal(row.textContent, 'Product brief', 'the reader is on the second row');

  again();
  const more = structuredClone(MENU_DATA);
  more.pages.push({ kind: 'document', name: 'Specification', href: 'implementation/spec.html', phase: 'brief', written: true, changing: false });
  read(more);
  assert.notEqual(document.activeElement, row, 'the menu is built again');
  assert.equal(document.activeElement.textContent, 'Product brief', 'and the focus is on the same row of it');
  assert.equal(document.activeElement.parentNode, anchor().children[1]);
  assert.equal(anchor().children[1].hidden, false);

  again();
  const fewer = structuredClone(MENU_DATA);
  fewer.pages = fewer.pages.filter(entry => entry.name !== 'Product brief');
  read(fewer);
  assert.equal(document.activeElement.textContent, 'Dashboardthis page', 'the first row, when the row is gone');
});

test('the verification line for a run the project\'s rule scoped names the rule\'s file and owes the full suite to CI, never a pass', () => {
  const data = going();
  data.verification = { status: 'passed', suite_run: 'scoped_by_rule', suite_rule: 'CLAUDE.md', issues: [], fixes: [], reverify_count: 0 };
  const plain = text(page().pageHtml(data, NOW));
  assert.ok(plain.includes("Test suite: not run locally by the project's rule (CLAUDE.md); the full suite is owed to the project's CI on the pushed head"), plain);
  assert.ok(!plain.includes('Test suite: ran and passed'));
});

test('the verification line for a project with no tests to run says so with the reason and where it looked, never a pass', () => {
  const data = going();
  data.verification = { status: 'passed', suite_run: 'no_test_command', suite_rule: null, suite_search: { reason: 'it holds only prose', looked_in: 'the CI workflow' }, issues: [], fixes: [], reverify_count: 0 };
  const plain = text(page().pageHtml(data, NOW));
  assert.ok(plain.includes('Test suite: no tests to run in this project (it holds only prose; looked in the CI workflow)'), plain);
  assert.ok(!plain.includes('Test suite: ran and passed'));
  data.verification.suite_search = null;
  assert.ok(text(page().pageHtml(data, NOW)).includes('Test suite: not run'), 'without its reason it is a suite that did not run');
});

/** The opening checkpoint waiting: two phases not begun, the first a checkpoint. */
function opening() {
  const data = going();
  data.task.description = 'Make the portal show the booking reference.';
  data.phases = [phase('approve-dispatch', 'Approve dispatch', 'pending'), phase('fix', 'Fix booking reference', 'pending')];
  data.pages = [{ kind: 'document', name: 'Implementation plan', href: 'implementation/implementation-plan.html', phase: 'approve-dispatch', written: true, changing: false }];
  data.waiting = { node: 'approve-dispatch', title: 'Approve dispatch', question: 'Start the fix?', since: at(3), read_first: [] };
  return data;
}

test('a stopped run counts only the completed phases and names the stopped apart; a finished run names its skipped one', () => {
  const data = going();
  data.task.status = 'stopped';
  data.phases = [phase('a', 'A', 'completed'), phase('b', 'B', 'completed'), phase('c', 'C', 'skipped', { stopped: true }), phase('d', 'D', 'skipped', { stopped: true })];
  assert.ok(text(page().leadBand(data, NOW)).includes('2 of 4 phases · 2 stopped'));
  const card = text(page().phasesCard(data, NOW));
  assert.ok(card.includes('2 of 4 · 2 stopped'), card);
  assert.ok(page().phaseStrip(data.phases).includes('50%'));
  data.phases[2].stopped = false;
  assert.ok(text(page().phasesCard(data, NOW)).includes('2 of 4 · 1 skipped · 1 stopped'));
});

test('the opening checkpoint: titled band, the question, a Plan row, a waiting row, no decisions card and the description in its fold', () => {
  const context = page();
  const data = opening();
  const lead = band(context, data);
  assert.ok(text(lead).startsWith('Needs youApprove dispatch · waiting for 3 min · 0 of 2 phases'), text(lead));
  assert.ok(lead.includes('<div class="t-title db-question">Start the fix?</div>'));
  assert.ok(lead.includes('<span class="dim">Plan</span> <a href="implementation/implementation-plan.html"'));
  assert.ok(lead.indexOf('Plan</span>') < lead.indexOf('Answer in the terminal.'));
  const row = context.phaseRow(data, data.phases[0], NOW);
  assert.ok(row.includes('waits for you') && !row.includes('not started'));
  const all = context.pageHtml(data, NOW);
  assert.ok(!all.includes('No decisions recorded yet') && !all.includes('db-dec'));
  assert.ok(all.includes('<summary class="t-meta" title="open the whole description">Description</summary>'));
  assert.equal(all.split('Make the portal show the booking reference.').length - 1, 1, 'the description only inside its fold');
  assert.doesNotMatch(all, /<details class="db-descfold" open/);
  data.waiting.title = '';
  assert.ok(text(band(context, data)).startsWith('Needs youStart the fix? · waiting for'));
  data.phases[0].status = 'completed';
  data.phases[0].decisions = [{ decision: 'Go', by: 'operator' }];
  assert.ok(context.pageHtml(data, NOW).includes('db-dec'), 'a phase has ended');
});

test('the decisions card shows a decision recorded before any phase has ended', () => {
  const context = page();
  const data = opening();
  data.waiting = null;
  data.phases[0].status = 'in_progress';
  data.phases[0].decisions = [{ decision: 'Keep the reference short', by: 'operator' }];
  const all = context.pageHtml(data, NOW);
  assert.ok(all.includes('db-dec') && text(all).includes('Keep the reference short'));
  assert.ok(!all.includes('No decisions recorded yet'));
});

test('the closing checkpoint\'s kept attempts draw in the band that waits at it and in the band that ends the run', () => {
  const context = page();
  const data = opening();
  data.closing_attempts = [{ attempt: 1, request: 'gates/attempts/held-approval.1.request.txt', explainers: [] }];
  const row = '<div class="db-kv t-read db-attempts"><span class="dim">First attempt</span> <a href="gates/attempts/held-approval.1.request.txt" target="_blank" rel="noopener" class="db-link">The first question</a></div>';
  assert.ok(!band(context, data).includes(row), 'a phase checkpoint waits: its own rows only');
  data.waiting = { node: 'held-approval', title: 'Approve the held choices', question: 'Approve them?', since: at(3), read_first: [] };
  assert.ok(band(context, data).includes(row));
  data.waiting = null;
  data.task.status = 'completed';
  data.phases.forEach(ph => { ph.status = 'completed'; });
  assert.ok(band(context, data).includes(row));
  delete data.closing_attempts;
  assert.doesNotMatch(band(context, data), /db-attempts/);
});

test('a gate\'s kept attempts draw as rows in the band and in the phase body; no request copy leaves the question link out; none draws no row', () => {
  const context = page();
  const data = opening();
  data.phases[0] = phase('scope-approval', 'Scope approval', 'in_progress', { attempts: [{ attempt: 1, request: 'gates/attempts/scope-approval.1.request.txt', explainers: [{ href: 'gates/attempts/scope-approval.1.scope.explainer.html', name: 'Scope explained' }] }] });
  data.waiting.node = 'scope-approval';
  const lead = band(context, data);
  const row = '<div class="db-kv t-read db-attempts"><span class="dim">First attempt</span> <a href="gates/attempts/scope-approval.1.scope.explainer.html" target="_blank" rel="noopener" class="db-link">Scope explained, as first shown</a> · <a href="gates/attempts/scope-approval.1.request.txt" target="_blank" rel="noopener" class="db-link">The first question</a></div>';
  assert.ok(lead.includes(row), lead);
  assert.ok(context.phaseBody(data, data.phases[0]).includes(row));
  data.phases[0].attempts.push({ attempt: 2, request: null, explainers: [{ href: 'gates/attempts/scope-approval.2.scope.explainer.html', name: 'Scope explained' }] });
  const second = band(context, data);
  assert.ok(text(second).includes('Attempt 2 Scope explained, as shown at attempt 2'));
  assert.ok(!text(second).includes('The question at attempt 2'));
  data.phases[0].attempts = [];
  assert.doesNotMatch(band(context, data), /db-attempts/);
});

test('the page says in one line after its placeholder that it needs a script, names no address and keeps its one script', () => {
  const line = '<noscript><p class="db-empty t-meta">This page draws the run with a script, and scripts are off in this browser. Turn them on to see the run.</p></noscript>';
  assert.equal(html.split(line).length - 1, 1);
  assert.ok(html.indexOf('<div id="app">') < html.indexOf(line) && html.indexOf(line) < html.indexOf('<script src='));
  assert.ok(html.indexOf(line) > html.indexOf('/* /family:styles */'), 'outside the family markers');
  assert.equal(html.match(/<script\b/g).length, 1);
});

test('a risk says why it is left or what settled it behind its words, and one that says neither reads as before', () => {
  const data = going();
  data.phases[2].risks = [{ risk: 'The count is off', tag: 'open', change: 'count again', said: 'tried twice' }, { risk: 'The label is cut', tag: 'resolved', said: 'settled: <seen>' }, { risk: 'Slow', tag: 'open' }];
  const card = page().risksCard(data);
  assert.ok(card.includes('→ count again</span> <span class="dim">— tried twice</span>'), card);
  assert.ok(card.includes('<span class="dim">— settled: &lt;seen&gt;</span>'));
  assert.match(card, /Slow<\/div>/);
});
