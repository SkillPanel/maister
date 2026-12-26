import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, assertPlainPage, freezePatch, readState, scratch, verb, write } from '../helpers.mjs';
import { pageText } from '../../plugins/maister/skills/workflow-engine/scripts/lib/pages.mjs';
import { fixOf } from '../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs';

// The specification's template: its views in order, the four cases of its
// table, the audit mark read from the record, and that a view that cannot be
// filled is the section as written under one line. The page is complete with no
// script, and carries no priority.

const SPECS = path.join(FIXTURES, 'pages/specification');
const read = name => fs.readFileSync(path.join(SPECS, name), 'utf8');

const RUN = {
  title: 'Sample viewer',
  phase: { title: 'Specification', completed: '2026-12-02T19:31:00Z' },
  document: 'implementation/spec.md',
  page: 'implementation/spec.html',
  root: '..',
  pages: new Set(['implementation/spec.md']),
  audit: { completed: false, requirements: [] },
  openRisks: 1,
};

const draw = (name, file = 'spec.md', run = RUN) => pageText({ file, markdown: read(name), run });
const body = html => html.slice(html.indexOf('<body'), html.indexOf('<script>'));

/** The offsets of each text in the page, which must come in this order. */
function inOrder(html, texts) {
  const at = texts.map(text => {
    const index = html.indexOf(text);
    assert.ok(index !== -1, `the page holds ${text}`);
    return index;
  });
  assert.deepEqual(at, [...at].sort((a, b) => a - b), `in order: ${texts.join(' | ')}`);
}

test('the specification page shows its views in order: goal, summary card and tiles, scope band, requirements, stories, technical sections, success criteria, then the other sections as written', () => {
  const html = body(draw('spec.md'));
  inOrder(html, [
    '<div class="over">Specification</div>',
    '<h2 class="over" id="goal">Goal</h2>',
    '<section class="card flat fs-sum">',
    '<div class="doc-tiles">',
    '<h2 class="t-sect" id="sp-scope">Scope</h2>',
    '<div class="over">What this covers <span class="doc-n">2</span></div>',
    '<div class="over">Left out <span class="doc-n">2</span></div>',
    '<h2 class="t-sect" id="core-requirements">Requirements <span class="doc-n">3</span></h2>',
    '<h2 class="t-sect" id="user-stories">Stories <span class="doc-n">2</span></h2>',
    '<h2 class="t-sect" id="technical-approach">Technical Approach <span class="doc-n">3</span></h2>',
    '<h2 class="t-sect" id="success-criteria">Success Criteria</h2>',
    '<h2 class="t-sect" id="assumptions">Assumptions</h2>',
    '<h2 class="t-sect" id="notes">Notes</h2>',
    'Source: <span class="fam-link" data-kind="source" data-href="spec.md">',
  ]);
  assert.ok(html.includes('<div class="doc-tiles"><a href="#core-requirements"><b>3</b>requirements</a><a href="#user-stories"><b>2</b>stories · 1 not confirmed</a><a href="#sp-scope"><b>2</b>left out</a><a href="#open-questions--risks"><b>1</b>open risks</a></div>'));
  assert.ok(html.includes('<span class="t-body sp-act">they open an option and put two side by side.</span>'), 'a covered story carries the text of its Action line');
  assert.ok(html.includes('<span class="pill ok">confirmed</span>') && html.includes('<span class="pill warn">drafted</span>'));
  assert.ok(html.includes('<div class="lrow"><span class="id">2</span><span class="words">Storing a person&#39;s place.</span></div>'), 'the left-out items are numbered');
  assert.doesNotMatch(html, /priority/i, 'no priority anywhere');
});

test('a story is shown by its name on its card, in the scope band and in links, never by its key; its anchor stays', () => {
  const html = body(draw('spec.md'));
  assert.ok(html.includes('<b class="sp-link">Choose option</b>'));
  assert.ok(html.includes('<h3 class="t-row" id="user-story-choose-option-confirmed">Choose option</h3>'));
  assert.doesNotMatch(html.replace(/<[^>]*>/g, ' '), /user-story-/);
});

test('a requirement row names the stories it serves and the sections that settle it, and a Requirement section opens in place', () => {
  const html = body(draw('spec.md'));
  assert.ok(html.includes('serves <a href="#user-story-choose-option-confirmed">Choose option</a> <span class="fs-settle">settled in <a href="#manifest-keys">Manifest keys ›</a></span>'));
  assert.ok(html.includes('serves <span class="pill">every story</span>'), 'all reads "every story"');
  assert.ok(html.includes('serves <a href="#user-story-choose-option-confirmed">Choose option</a> <a href="#user-story-start-viewer-drafted-not-confirmed">Start viewer</a>'), 'story ids with and without their prefix both link');
  assert.ok(html.includes('settled in <a href="#the-shell-page">The shell page ›</a> <a href="#manifest-keys">Manifest keys ›</a>'));
  assert.match(html, /<details class="fs-under"[^>]*><summary class="over"><span class="caret">▸<\/span> Requirement <code>2<\/code>, in full<\/summary>\n<p class="t-read doc-col">The interface file lists each addition/);
  assert.equal((html.match(/Requirement <code>/g) ?? []).length, 1, 'only the requirement with a section opens');
  // a story card links back, a technical section is a closed row naming what it settles
  assert.ok(html.includes('<div class="t-meta sp-served"><span>Served by requirements</span> <a href="#sp-req-1">1</a> <a href="#sp-req-2">2</a> <a href="#sp-req-R3.1">R3.1</a></div>'));
  assert.ok(html.includes('<details class="sp-fold" id="manifest-keys"><summary class="fold"><span class="caret">▸</span><span class="doc-w">Manifest keys</span><span class="end">settles <a href="#sp-req-1">1</a> <a href="#sp-req-R3.1">R3.1</a></span></summary>'));
  assert.doesNotMatch(html.match(/<details class="sp-fold"[^>]*>/)[0], / open/, 'a technical section is closed');
});

test('the line under the title gains the record clause, and "after its audit" once the audit phase has completed; the audit mark follows it', () => {
  const before = draw('spec.md');
  assert.ok(before.includes('data-lead=" · "></time> · marks and counts from the run&#39;s record</div>'));
  assert.doesNotMatch(before, /changed by the audit/, 'no audit marks before the audit has completed');
  const early = draw('spec.md', 'spec.md', { ...RUN, audit: { completed: false, requirements: ['2'] } });
  assert.doesNotMatch(early, /changed by the audit/, 'a fix named before the phase completed shows no mark');

  const after = draw('spec.md', 'spec.md', { ...RUN, audit: { completed: true, requirements: ['2', 'R3.1'] } });
  assert.ok(after.includes("marks and counts from the run&#39;s record after its audit</div>"));
  assert.equal((after.match(/changed by the audit/g) ?? []).length, 2);
  assert.match(after, /id="sp-req-2">[^]*?<span class="pill info">changed by the audit<\/span>/);
  assert.doesNotMatch(after.match(/id="sp-req-1">[^]*?id="sp-req-2"/)[0], /changed by the audit/, 'a requirement no fix names carries none');
  const none = pageText({ file: 'spec.md', markdown: read('spec.md'), run: null });
  assert.doesNotMatch(none, /marks and counts/, 'with no run there is no line');
});

test('the audit mark is read from the fix\'s requirement in the run\'s record, and only once the audit step has completed', t => {
  const run = scratch(t, { type: 'spec-run', name: '2026-01-05-spec-run' });
  const { patch } = freezePatch({ definition: path.join(FIXTURES, 'pages/spec-run.yml'), task: { title: 'Sample viewer' } });
  const frozen = verb(['write-state', `--state=${run.state}`], patch, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(frozen.code, 0, frozen.stderr);
  fs.mkdirSync(path.join(run.dir, 'implementation'), { recursive: true });
  fs.copyFileSync(path.join(SPECS, 'spec.md'), path.join(run.dir, 'implementation/spec.md'));
  const page = () => fs.readFileSync(path.join(run.dir, 'implementation/spec.html'), 'utf8');

  write(run, { nodes: { specification: { status: 'completed' } }, node_summaries: { specification: { summary: 'Specified.', risks: ['Open: the first story is unconfirmed', 'Trade-off: one file'] } } });
  assertPlainPage(page(), ['Requirement <code>2</code>, in full'], 'the specification page');
  assert.ok(page().includes('<b>1</b>open risks'), 'open risks count the writing phase\'s recorded risks tagged open');
  assert.doesNotMatch(page(), /changed by the audit/);

  write(run, { nodes: { 'spec-audit': { status: 'running' } } });
  write(run, { node_summaries: { 'spec-audit': { fixes_applied: [{ finding: 'Requirement 2 was ambiguous', change: 'Reworded it', requirement: ['2'] }, { finding: 'A typo', change: 'Fixed it' }] } } });
  assert.doesNotMatch(page(), /changed by the audit/, 'the audit phase has not completed');

  write(run, { nodes: { 'spec-audit': { status: 'completed' } } });
  assert.equal((page().match(/changed by the audit/g) ?? []).length, 1);
  assert.ok(page().includes('after its audit'));
  const fix = readState(run).node_summaries['spec-audit'].fixes_applied[0];
  assert.deepEqual(fix.requirement, ['2'], 'the writer keeps the key');
});

const DRAFTED = (...ids) => `# Specification\n\n## Goal\n\nLoans can be renewed.\n\n## User Stories\n\n${ids.map(id => `### user-story-${id} (drafted, not confirmed)\n\n- **Actor**: a volunteer.\n- **Action**: they use ${id}.\n\n`).join('')}`;
const LISTED = ['renew: a volunteer renews a loan', '`user-story-late-text` (drafted): a reader gets a text', 'Share list — a member shares a list'];

/** A run of `spec-approval-run.yml` with its specification written and its stories listed, at its checkpoint. */
function approvalRun(t, { text = DRAFTED('renew', 'late-text', 'share-list'), stories = LISTED, driver = null } = {}) {
  const run = scratch(t, { type: 'spec-approval-run', name: '2026-01-05-spec-approval-run' });
  const { patch } = freezePatch({ definition: path.join(FIXTURES, 'pages/spec-approval-run.yml'), task: { title: 'Sample viewer' }, orchestrator: driver === null ? {} : { driver } });
  const frozen = verb(['write-state', `--state=${run.state}`], patch, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(frozen.code, 0, frozen.stderr);
  fs.mkdirSync(path.join(run.dir, 'implementation'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, 'implementation/spec.md'), text);
  write(run, { nodes: { specification: { status: 'completed' } }, node_summaries: { specification: { summary: 'Specified.', stories } } });
  return run;
}
const approves = (run, item) => write(run, { nodes: { 'specification-approval': { status: 'completed' } }, node_summaries: { 'specification-approval': { decisions: [item] } } });
const specPage = run => body(fs.readFileSync(path.join(run.dir, 'implementation/spec.html'), 'utf8'));
const UNCONFIRMED = '<b>3</b>stories · 3 not confirmed';

test('approving the specification confirms the stories its checkpoint listed, in a terminal and under a driver, with either line ending', t => {
  const answered = { answered_by: 'dana', via: 'cockpit', at: '2026-01-05T10:00:00Z' };
  for (const [where, driver, who] of [['a terminal', null, {}], ['a driver', { kind: 'cockpit', cwd: '/work' }, answered]]) {
    for (const text of [DRAFTED('renew', 'late-text', 'share-list'), DRAFTED('renew', 'late-text', 'share-list').replaceAll('\n', '\r\n')]) {
      const run = approvalRun(t, { driver, text });
      assert.ok(specPage(run).includes(UNCONFIRMED), `${where}: before the answer`);
      approves(run, { option: 'continue-to-planning', ...who });
      const page = specPage(run);
      assert.ok(page.includes('<b>3</b>stories · all confirmed'), `${where}: ${page.match(/stories · [^<]*/)}`);
      assert.equal((page.match(/<span class="pill ok">confirmed<\/span><span class="t-meta">by approving the specification<\/span>/g) ?? []).length, 3);
      assert.doesNotMatch(page, /<span class="pill warn">drafted/);
      assert.equal(fs.readFileSync(path.join(run.dir, 'implementation/spec.md'), 'utf8'), text, 'the document keeps its own mark');
    }
  }
});

test('a story the checkpoint did not list stays not confirmed after the approval, and so do all when it listed none', t => {
  const one = approvalRun(t, { stories: LISTED.slice(0, 2) });
  approves(one, { option: 'continue-to-planning' });
  assert.ok(specPage(one).includes('<b>3</b>stories · 1 not confirmed'));
  assert.match(specPage(one), /Share list<\/h3><span class="pill warn">drafted<\/span><span class="t-meta">not confirmed<\/span>/);
  const none = approvalRun(t, { stories: [] });
  approves(none, { option: 'continue-to-planning' });
  assert.ok(specPage(none).includes(UNCONFIRMED));
});

test('a stop, a send back and a continue nobody gave confirm no story', t => {
  const stopped = approvalRun(t);
  approves(stopped, { option: 'stop-run' });
  assert.ok(specPage(stopped).includes(UNCONFIRMED), 'stopped');

  const sent = approvalRun(t);
  approves(sent, { option: 'continue-to-planning' });
  assert.ok(specPage(sent).includes('all confirmed'));
  const again = fs.readFileSync(sent.state, 'utf8').replace(/^( {4}specification-approval: \{.*status: )completed/m, '$1pending');
  fs.writeFileSync(sent.state, again);
  write(sent, { nodes: { specification: { status: 'completed' } } });
  assert.ok(specPage(sent).includes(UNCONFIRMED), 'the checkpoint is asked again');

  // As the engine records a continue the project's configuration took.
  const config = approvalRun(t);
  approves(config, { option: 'continue-to-planning' });
  fs.writeFileSync(config.state, fs.readFileSync(config.state, 'utf8').replace(/^( {8}by: )operator$/m, '$1config'));
  write(config, { nodes: { planning: { status: 'running' } } });
  assert.match(fs.readFileSync(config.state, 'utf8'), /by: config/);
  assert.ok(specPage(config).includes(UNCONFIRMED), 'the configuration went on');
});

test('fixOf carries a fix\'s requirement as a list, an id or a list of ids, and leaves it out when none is named', () => {
  assert.deepEqual(fixOf({ finding: 'f', change: 'c', requirement: '4' }), { finding: 'f', change: 'c', requirement: ['4'] });
  assert.deepEqual(fixOf({ finding: 'f', change: 'c', requirement: ['4', 'R5.1', 7] }), { finding: 'f', change: 'c', requirement: ['4', 'R5.1', '7'] });
  assert.deepEqual(fixOf({ finding: 'f', change: 'c' }), { finding: 'f', change: 'c' });
  assert.deepEqual(fixOf({ finding: 'f', change: 'c', requirement: [] }), { finding: 'f', change: 'c' });
  assert.deepEqual(fixOf('only a change'), { finding: null, change: 'only a change' });
});

test('case: no stories heading shows the scope band as "Left out" alone and rows with no story links', () => {
  const html = body(draw('spec-no-stories.md'));
  assert.ok(html.includes('class="grid2 sp-pair sp-scope sp-one"'));
  assert.doesNotMatch(html, /What this covers/);
  assert.ok(html.includes('<div class="over">Left out <span class="doc-n">1</span></div>'));
  assert.ok(html.includes('<h2 class="t-sect" id="core-requirements">Requirements <span class="doc-n">2</span></h2>'));
  assert.doesNotMatch(html, /serves <a/, 'no story links');
  assert.doesNotMatch(html, /Shown as written/);
  assert.doesNotMatch(html, /Served by requirements/);
});

test('case: requirements not in the fixed form are the section as written under one line, and so are the other views that cannot be filled', () => {
  const html = body(draw('spec-departing.md'));
  assert.ok(html.includes('<h2 class="t-sect" id="core-requirements">Core Requirements</h2>\n<p class="t-meta">Shown as written: this view needs one table with the columns Id, Requirement, Serves, Settled in.</p>'));
  assert.doesNotMatch(html, /class="lrows sp-reqrows"/, 'no requirement rows');
  assert.ok(html.includes('Shown as written: this view needs a second-level heading named &quot;Goal&quot; with a paragraph under it.'));
  assert.ok(html.includes('<td>A requirement.</td>'), 'the table is shown as written');
  assert.ok(html.includes('Nothing is listed.') && html.includes('The first story'), 'no section is left off the page');
  const cells = body(draw('spec-bad-cells.md'));
  assert.ok(cells.includes('Shown as written: this view needs row 1 to serve story ids of this document or &quot;all&quot;.'));
  assert.ok(cells.includes('<td>missing-story</td>'));
});

test('case: a feature specification shows "Screens and steps" in the requirements\' place, one row per numbered section with the stories its Serves line names', () => {
  const html = body(draw('feature-spec.md', 'feature-spec.md'));
  inOrder(html, ['<h2 class="t-sect" id="sp-scope">Scope</h2>', '<h2 class="t-sect" id="sp-screens">Screens and steps <span class="doc-n">2</span></h2>', '<h2 class="t-sect" id="user-stories">Stories', '<h2 class="t-sect" id="1-the-list">1. The list</h2>', '<h2 class="t-sect" id="2-the-compare-view">2. The compare view</h2>']);
  assert.ok(html.includes('<span class="id">1</span><span class="words"><a href="#1-the-list">The list</a></span><span class="go">›</span><div class="labels">serves <a href="#user-story-pick-confirmed">Pick</a> <a href="#user-story-compare-drafted-not-confirmed">Compare</a></div>'));
  assert.ok(html.includes('serves <span class="pill">every story</span>'));
  assert.ok(html.includes('<a href="#sp-screens"><b>2</b>screens and steps</a>'));
  assert.doesNotMatch(html, /Served by requirements/);
  assert.ok(html.includes('data-fam-name="Feature specification"') || draw('feature-spec.md', 'feature-spec.md').includes('data-fam-name="Feature specification"'));
  const bad = body(draw('feature-spec-departing.md', 'feature-spec.md'));
  assert.ok(bad.includes('Shown as written: this view needs the section to open with a line labelled &quot;Serves&quot; listing story ids.'));
  assert.ok(bad.includes('The text comes first.'), 'a numbered section is kept as written');
});

test('the page is complete with no script, the same whenever it is drawn, and names the sections in its contents', () => {
  const html = draw('spec.md', 'spec.md', { ...RUN, audit: { completed: true, requirements: ['2'] } });
  assertPlainPage(html, ['Show a folder of mockups', 'changed by the audit', 'Requirement <code>2</code>, in full', 'The version gains <code>areas</code>.', 'Written after the audit.'], 'the specification page');
  assert.equal(html, draw('spec.md', 'spec.md', { ...RUN, audit: { completed: true, requirements: ['2'] } }));
  const side = /<nav class="side fs-toc"[^]*?<\/nav>/.exec(html)[0];
  for (const id of ['goal', 'tldr', 'sp-scope', 'core-requirements', 'user-stories', 'technical-approach', 'success-criteria', 'assumptions', 'notes']) {
    assert.ok(side.includes(`data-section="${id}"`), `${id} has a contents entry`);
    assert.ok(html.includes(` id="${id}"`), `${id} is on the page`);
  }
  assert.ok(html.indexOf('data-section="goal"') < html.indexOf('data-section="tldr"'), 'the goal has its own entry at the top');
});

test('hyphenated requirement ids anchor their rows, open their Requirement section and take the audit mark', () => {
  const markdown = read('spec.md').replace('| 2 |', '| FR-2 |').replace('### Requirement 2', '### Requirement FR-2').replace('| R3.1 |', '| NFR-3.1 |');
  const html = body(pageText({ file: 'spec.md', markdown, run: { ...RUN, audit: { completed: true, requirements: ['FR-2'] } } }));
  assert.match(html, /id="sp-req-FR-2">[^]*?<span class="pill info">changed by the audit<\/span>/);
  assert.equal((html.match(/changed by the audit/g) ?? []).length, 1);
  assert.ok(html.includes('id="sp-req-NFR-3.1"'));
  assert.match(html, /<summary class="over"><span class="caret">▸<\/span> Requirement <code>FR-2<\/code>, in full<\/summary>/);
  assert.ok(html.includes('<div class="t-meta sp-served"><span>Served by requirements</span> <a href="#sp-req-1">1</a> <a href="#sp-req-FR-2">FR-2</a> <a href="#sp-req-NFR-3.1">NFR-3.1</a></div>'));
  assert.ok(html.includes('settles <a href="#sp-req-1">1</a> <a href="#sp-req-NFR-3.1">NFR-3.1</a>'));
});
