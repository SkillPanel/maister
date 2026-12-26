import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

import { FIXTURES, assertPlainPage, freezePatch, reach, readState, scratch, verb, write } from '../helpers.mjs';
import { pageText } from '../../plugins/maister/skills/workflow-engine/scripts/lib/pages.mjs';
import { decisionOf, SOURCE_LABELS } from '../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs';

// The design decisions' template: its views in order, the five cases of its
// table, who chose in the run's own words, the "Why" row left out when nothing
// holds a reason, the option found by `chosen` and by its title, and an area
// matched by the step's question id and its own id, never by the ending alone.

const DIR = path.join(FIXTURES, 'pages/design');
const read = name => fs.readFileSync(path.join(DIR, name), 'utf8');
const AREAS = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'decision-areas/valid.json'), 'utf8')).areas;
const body = html => html.slice(html.indexOf('<body'), html.indexOf('<script>'));

const operator = (area, fields) => ({ decision: fields.answer, by: 'operator', question_id: `convergence-decisions-${area}`, via: 'terminal', ...fields });

const DECISIONS = [
  operator('storage', { answer: 'Same database', chosen: ['same-db'], as_recommended: true }),
  operator('sharing-screen', { answer: 'Investigate first', chosen: ['investigate-first'], as_recommended: false, round: 1 }),
  operator('sharing-screen', { answer: 'Share dialog', chosen: ['dialog'], as_recommended: false, round: 2, answered_by: 'Ola', rationale: 'People expect a list of who can see it.' }),
];
const FILES = new Set(['mockups/index.html']);

function design(over = {}) {
  return {
    areas: AREAS,
    warning: null,
    decisions: DECISIONS,
    decisionAreas: [
      { area: 'Storage', chosen_approach: 'same-db' },
      { area: 'Access model' },
      { area: 'Sharing screen', chosen_approach: 'dialog' },
    ],
    tradeOffs: ['A vendor never holds the data.', 'Two clicks to share.'],
    risks: [{ risk: 'Guests may not see the feed', tag: 'open', change: 'say how a link is revoked' }, { risk: 'Two clicks to share.', tag: 'tradeoff', change: null }, { risk: 'Check the quota', tag: 'followup', change: null }],
    resources: [{ version: 'v001', screens: ['storage-same-db'] }, { version: 'v002', screens: ['storage-same-db', 'sharing-screen-dialog', 'sharing-screen-inline-toggle'] }],
    midway: [],
    root: '.',
    mockups: 'mockups',
    exists: file => FILES.has(file),
    manifest: () => null,
    ...over,
  };
}

const RUN = (over = {}) => ({
  title: 'Sample run',
  phase: { title: 'Converge on a direction', completed: '2026-12-02T18:41:00Z' },
  document: 'analysis/design-decisions.md',
  page: 'analysis/design-decisions.html',
  root: '..',
  pages: new Set(['analysis/design-decisions.md']),
  design: design(over),
});

const draw = (over = {}, name = 'design-decisions.md', run = RUN(over)) => pageText({ file: 'design-decisions.md', markdown: read(name), run });

function inOrder(html, texts) {
  const at = texts.map(text => {
    const index = html.indexOf(text);
    assert.ok(index !== -1, `the page holds ${text}`);
    return index;
  });
  assert.deepEqual(at, [...at].sort((a, b) => a - b), `in order: ${texts.join(' | ')}`);
}

test('the page shows the card and tiles, the ledger, the chosen direction, one record per area, then trade-offs and risks, with the line gaining its clause', () => {
  const html = draw();
  const page = body(html);
  assert.ok(html.includes('data-lead=" · "></time> · answers as the run records them</div>'));
  inOrder(page, [
    '<div class="over">Design decisions</div>',
    '<section class="card flat fs-sum">',
    '<div class="doc-tiles">',
    '<h2 class="t-sect" id="dd-decisions">The decisions</h2>',
    '<h2 class="t-sect" id="the-chosen-direction">The chosen direction</h2>',
    '<h2 class="t-sect" id="dd-areas">The decision per area</h2>',
    '<h3 class="t-row dd-h3" id="dd-area-storage">',
    '<h3 class="t-row dd-h3" id="dd-area-access">',
    '<h3 class="t-row dd-h3" id="dd-area-sharing-screen">',
    '<h2 class="t-sect" id="dd-risks">Trade-offs and risks</h2>',
    '<h2 class="t-sect" id="notes">Notes</h2>',
    'Source: <span class="fam-link" data-kind="source" data-href="design-decisions.md">',
  ]);
  assert.ok(page.includes('<div class="doc-tiles"><a href="#dd-decisions"><b>3</b>areas</a><a href="#dd-areas"><b>2</b>areas decided</a><a href="#dd-decisions"><b>1</b>answers as recommended · 1 not</a><a href="#dd-areas"><b>9</b>alternatives considered</a><a href="#dd-risks"><b>2</b>trade-offs accepted</a></div>'));
  assert.match(page, /<pre class="diagram bf-diagram"><code>\+-+\+\n\| Share calendar/, 'the picture is the preformatted block under the heading');
  const side = /<nav class="side fs-toc"[^]*?<\/nav>/.exec(html)[0];
  for (const id of ['dd-decisions', 'the-chosen-direction', 'dd-areas', 'dd-risks', 'notes']) assert.ok(side.includes(`data-section="${id}"`), id);
  assert.ok(side.includes('1 Storage') && side.includes('3 Sharing screen'));
});

test('the ledger reads one row per area: the choice, as recommended or not, who chose, asked for midway, and the sketch or no sketch', () => {
  const page = body(draw());
  const ledger = /<div class="lrows dd-ledger">[^]*?<\/div><h2|<div class="lrows dd-ledger">[^]*?(?=<h2 class="t-sect" id="the-chosen)/.exec(page)[0];
  assert.ok(ledger.includes('<a class="lrow" href="#dd-area-storage"><span class="id">1</span><div class="words dd-pair"><b>Storage</b><span>Same database</span></div><span class="go">›</span><div class="labels"><span class="pill ok">as recommended</span><span>A person, in the terminal</span><span>sketch storage-same-db</span></div></a>'));
  assert.ok(ledger.includes('<b>Access model</b><span>not chosen yet</span>'));
  assert.ok(ledger.includes('<span class="pill warn">not as recommended</span><span>A person, in the terminal</span><span>sketch sharing-screen-dialog</span>'));
  const none = body(draw({ resources: [] }));
  assert.ok(none.includes('<span>no sketch</span>'));
});

test('who chose reads as You for any person, a relayed answer too, and by its source otherwise: in the terminal, Analysis, Audit, Default, Project config', () => {
  const words = (fields) => {
    const html = body(draw({ decisions: [operator('storage', { answer: 'Same database', chosen: ['same-db'], ...fields })] }));
    return /<a class="lrow" href="#dd-area-storage">[^]*?<\/a>/.exec(html)[0];
  };
  assert.ok(words({}).includes('<span>A person, in the terminal</span>'));
  assert.ok(words({ via: undefined }).includes('<span>A person, in the terminal</span>'));
  assert.ok(words({ via: 'cockpit' }).includes('<span>A person</span>'));
  assert.ok(words({ via: 'cockpit', answered_by: 'Ola' }).includes('<span>A person</span>'));
  assert.ok(words({ answered_by: 'Ola' }).includes('<span>A person, in the terminal</span>'));
  assert.ok(words({ via: 'cockpit', answered_by: 'Ola', on_behalf_of: 'Lee' }).includes('<span>A person</span>'));
  assert.ok(words({ answered_by: 'operator' }).includes('<span>A person, in the terminal</span>'));
  assert.ok(words({ by: 'run' }).includes('<span>Analysis</span>'));
  assert.ok(words({ by: 'audit' }).includes('<span>Audit</span>'));
  assert.ok(words({ by: 'default' }).includes('<span>Default</span>'));
  assert.ok(words({ by: 'config' }).includes('<span>Project config</span>'));
});

test('a record shows the question and why it matters, "Chosen", "Why", "Accepted with it", "Sketch" and one closed row of the options not taken', () => {
  const page = body(draw());
  const record = /<h3 class="t-row dd-h3" id="dd-area-storage">[^]*?(?=<h3 class="t-row dd-h3" id="dd-area-access">)/.exec(page)[0];
  inOrder(record, ['<p class="t-read"><b>Where do shared calendars live?</b></p>', '<p class="t-meta">It fixes what a later migration costs.</p>', '<div class="over">Chosen</div>', '<b>Same database</b> <code>same-db</code>', 'as recommended', 'chosen by a person, in the terminal', '<div class="over">Why</div>', 'Reuses the <code>calendars</code> schema with no new service', '<div class="over">Accepted with it</div>', '<li>Couples the schemas</li>', '<div class="over">Sketch</div>', 'storage-same-db <span class="fs-nt">↗</span>', 'v002 · opens in the mockup viewer', '<b>Options not taken</b> <span class="t-meta">3 · Hosted calendar API · Own service · Document store</span>']);
  assert.match(record, /<details class="dd-folds dd-gap"><summary class="fold">/);
  assert.doesNotMatch(record.match(/<details class="dd-folds[^>]*>/)[0], / open/, 'the row is closed');
  assert.ok(record.includes('<b>Hosted calendar API</b> <code>hosted-api</code></div><div class="t-body"><span class="pill ok">Pro</span> Sharing built in</div><div class="t-body"><span class="pill crit">Con</span> A vendor holds the data</div>'));
  assert.ok(record.includes('data-kind="file" data-href="mockups/index.html#v002/storage-same-db"'), 'the link opens the mockup viewer at the version and screen');
});

test('"Why" is the recommendation\'s reason for the recommended answer, else the decision\'s rationale, and is left out when neither holds one', () => {
  const page = body(draw());
  const sharing = /<h3 class="t-row dd-h3" id="dd-area-sharing-screen">[^]*?<div class="over">Sketch/.exec(page)[0];
  assert.ok(sharing.includes('<div class="over">Why</div>\n<div class="t-body">People expect a list of who can see it.</div>'));
  const plain = body(draw({ decisions: [operator('storage', { answer: 'Hosted calendar API', chosen: ['hosted-api'], as_recommended: false })] }));
  const record = /<h3 class="t-row dd-h3" id="dd-area-storage">[^]*?<div class="over">Sketch/.exec(plain)[0];
  assert.doesNotMatch(record, /Why<\/div>/, 'neither the record nor the areas file holds a reason');
  assert.ok(record.includes('not as recommended'));
});

test('the option is found by chosen, by its title for a decision recorded without it, and an answer no option matches is shown as the person\'s words', () => {
  const byTitle = body(draw({ decisions: [operator('storage', { answer: 'same database' })] }));
  assert.ok(byTitle.includes('<b>Storage</b><span>Same database</span>'));
  assert.ok(byTitle.includes('<span class="pill ok">as recommended</span>'));
  const own = body(draw({
    decisionAreas: [{ area: 'Storage', chosen_approach: 'A calendar feed' }],
    decisions: [operator('storage', { answer: 'A calendar feed', as_recommended: false })],
  }));
  assert.ok(own.includes('<b>Storage</b><span>A calendar feed</span>'));
  const record = /<h3 class="t-row dd-h3" id="dd-area-storage">[^]*?(?=<h3 class="t-row dd-h3" id="dd-area-access">)/.exec(own)[0];
  assert.ok(record.includes('<b>A calendar feed</b>') && !record.includes('<code>same-db</code></b>'));
  assert.ok(record.includes('<b>Options not taken</b> <span class="t-meta">4 ·'), 'every option is one not taken');
  assert.doesNotMatch(record, /Accepted with it/);
});

test('an older decision whose answer reads "<option title> (Recommended)" is matched to that option with the mark taken off', () => {
  const older = body(draw({ decisions: [operator('storage', { answer: 'Same database (Recommended)' })] }));
  assert.ok(older.includes('<b>Storage</b><span>Same database</span>'), 'the ledger names the option, not the person\'s words');
  assert.ok(older.includes('<span class="pill ok">as recommended</span>'));
  const record = /<h3 class="t-row dd-h3" id="dd-area-storage">[^]*?(?=<h3 class="t-row dd-h3" id="dd-area-access">)/.exec(older)[0];
  assert.doesNotMatch(record, /\(Recommended\)/);
  assert.ok(record.includes('<b>Options not taken</b> <span class="t-meta">3 ·'), 'the chosen option is not among those not taken');
});

test('an area is matched by the step\'s question id and its own id, so layout is never taken for dashboard-layout', () => {
  const clone = (id, area) => ({ ...AREAS[0], id, area });
  const areas = [clone('layout', 'Layout'), clone('dashboard-layout', 'Dashboard layout')];
  const page = body(draw({
    areas,
    decisionAreas: [{ area: 'Dashboard layout', chosen_approach: 'hosted-api' }, { area: 'Layout' }],
    decisions: [operator('dashboard-layout', { answer: 'Hosted calendar API', chosen: ['hosted-api'] })],
  }));
  assert.ok(page.includes('<b>Layout</b><span>not chosen yet</span>'));
  assert.ok(page.includes('<b>Dashboard layout</b><span>Hosted calendar API</span>'));
});

test('case: an area not decided yet reads "not chosen yet" and its record shows the recommendation and every option open', () => {
  const page = body(draw());
  assert.ok(page.includes('<b>Access model</b><span>not chosen yet</span>'));
  const record = /<h3 class="t-row dd-h3" id="dd-area-access">[^]*?(?=<h3 class="t-row dd-h3" id="dd-area-sharing-screen">)/.exec(page)[0];
  assert.ok(record.includes('<b>Not chosen yet</b>'));
  assert.ok(record.includes('<b>Signed link</b> <code>signed-link</code>') && record.includes('<b>Guest account</b> <code>guest-account</code>'), 'every option is open');
  assert.doesNotMatch(record, /<details/);
  const storage = body(draw({ decisions: [], decisionAreas: [{ area: 'Storage' }, { area: 'Access model' }, { area: 'Sharing screen' }] }));
  const open = /<h3 class="t-row dd-h3" id="dd-area-storage">[^]*?(?=<h3 class="t-row dd-h3" id="dd-area-access">)/.exec(storage)[0];
  assert.ok(open.includes('<div class="over">Recommended</div>') && open.includes('<b>Same database</b> <code>same-db</code>') && open.includes('Reuses the <code>calendars</code> schema'));
  assert.ok(!storage.includes('<span class="pill'+ ' ok">as recommended'), 'nothing was answered, so none is as recommended');
});

test('case: an area answered in more than one round shows each round in order, the last marked in effect', () => {
  const page = body(draw());
  const record = /<h3 class="t-row dd-h3" id="dd-area-sharing-screen">[^]*?<div class="over">Why/.exec(page)[0];
  inOrder(record, ['<div class="over">Answers</div>', '<b>Round 1</b> · A check asked for <span class="pill">replaced by round 2</span>', '<b>Round 2</b> · Share dialog <span class="pill ok">in effect</span>']);
  assert.ok(record.includes('chosen by a person, in the terminal, in the second round'));
  assert.equal((page.match(/in effect/g) ?? []).length, 1);
  const single = body(draw({ decisions: [DECISIONS[0]] }));
  assert.doesNotMatch(single, /Round 1/);
});

test('case: an option asked for midway reads "asked for midway" in the ledger and the record, and its sketch is the entry\'s slug and version', () => {
  const page = body(draw({
    decisionAreas: [{ area: 'Storage', chosen_approach: 'A calendar feed' }, { area: 'Access model' }, { area: 'Sharing screen', chosen_approach: 'dialog' }],
    decisions: [operator('storage', { answer: 'A calendar feed', as_recommended: false })],
    midway: [{ area: 'storage', slug: 'storage-calendar-feed', version: 'v002' }],
  }));
  assert.ok(page.includes('<span class="pill warn">not as recommended</span><span>A person, in the terminal</span><span class="pill acc">asked for midway</span><span>sketch storage-calendar-feed</span>'));
  const record = /<h3 class="t-row dd-h3" id="dd-area-storage">[^]*?(?=<h3 class="t-row dd-h3" id="dd-area-access">)/.exec(page)[0];
  assert.ok(record.includes('<span class="pill acc">asked for midway</span>'));
  assert.ok(record.includes('storage-calendar-feed <span class="fs-nt">↗</span>') && record.includes('v002 · opens in the mockup viewer · drawn midway'));
});

test('case: no areas file, or no run, draws neither the ledger nor the records and says what the view needs; any loadAreas warning is the first case', () => {
  const none = draw({ areas: null, warning: 'decision-areas-stale:analysis/decision-areas.json:analysis/alternatives.md' });
  const page = body(none);
  assert.ok(page.includes('<h2 class="t-sect" id="dd-decisions">The decisions</h2>\n<p class="t-meta">Shown as written: this view needs a current decision areas file beside the document.</p>'));
  assert.doesNotMatch(page, /class="lrows dd-ledger"|dd-record|dd-area-/);
  assert.ok(page.includes('<h2 class="t-sect" id="notes">Notes</h2>'), 'the sections follow as written');
  assert.ok(page.includes('id="the-chosen-direction"'), 'the direction still shows');
  const bare = body(pageText({ file: 'design-decisions.md', markdown: read('design-decisions.md'), run: null }));
  assert.ok(bare.includes("Shown as written: this view needs the run&#39;s record."));
  assert.doesNotMatch(bare, /dd-record|class="doc-tiles"/);
  const pageless = body(pageText({ file: 'design-decisions.md', markdown: read('design-decisions-departing.md'), run: RUN() }));
  assert.ok(pageless.includes('<h2 class="t-sect" id="the-direction">The direction</h2>'), 'a document that departs is shown as written');
  assert.doesNotMatch(pageless, /id="the-chosen-direction"/);
});

test('case: a sketch is a link and a picture only where the version\'s manifest declares one that is on disk', () => {
  const files = new Set(['mockups/versions/v002/storage-same-db.html']);
  const link = body(draw({ exists: file => files.has(file) }));
  assert.ok(link.includes('data-href="mockups/versions/v002/storage-same-db.html"'), 'with no shell, the screen\'s own page');
  assert.doesNotMatch(link, /opens in the mockup viewer/);
  assert.doesNotMatch(link, /<img /);
  const manifest = { screens: [{ slug: 'storage-same-db', captures: [{ width: 1280, file: 'captures/storage-same-db-1280.png' }] }] };
  const withPicture = body(draw({ exists: file => FILES.has(file) || file === 'mockups/versions/v002/captures/storage-same-db-1280.png', manifest: () => manifest }));
  assert.ok(withPicture.includes('<img src="mockups/versions/v002/captures/storage-same-db-1280.png"'));
  assert.equal((withPicture.match(/<img /g) ?? []).length, 1, 'only the screen the manifest declares a picture for');
  const missing = body(draw({ exists: file => FILES.has(file), manifest: () => manifest }));
  assert.doesNotMatch(missing, /<img /, 'a declared picture that is not on disk is not drawn');
  const none = body(draw({ exists: () => false }));
  assert.ok(none.includes('<div>storage-same-db <span class="t-meta">v002</span></div>') || none.includes('storage-same-db <span class="t-meta">v002'), 'no link without a page: the slug alone');
});

test('trade-offs accepted come first, then the phase\'s other risks by tag', () => {
  const page = body(draw());
  const risks = page.slice(page.indexOf('id="dd-risks"'));
  inOrder(risks, ['accepted trade-off <span class="doc-n">2</span>', 'A vendor never holds the data.', 'open <span class="doc-n">1</span>', 'Guests may not see the feed → say how a link is revoked', 'follow-up <span class="doc-n">1</span>', 'Check the quota']);
  assert.equal((risks.match(/Two clicks to share/g) ?? []).length, 1, 'a trade-off is not listed twice');
});

test('decisionOf carries the folded answer\'s chosen ids as a list, and the key is never taken for a checkpoint\'s option', () => {
  assert.deepEqual(decisionOf({ decision: 'Same database', by: 'operator', chosen: ['same-db'] }).chosen, ['same-db']);
  assert.deepEqual(decisionOf({ decision: 'x', by: 'operator', chosen: 'a' }).chosen, ['a']);
  assert.equal(Object.hasOwn(decisionOf({ decision: 'x', by: 'operator', chosen: [] }), 'chosen'), false);
  assert.equal(Object.hasOwn(decisionOf({ answer: 'Yes', question: 'Ok?', chosen: [3] }), 'chosen'), false);
  assert.equal(decisionOf({ option: 'approve', by: 'operator' }).chosen, undefined);
});

test('the page is complete with no script and the same whenever it is drawn', () => {
  const html = draw();
  assertPlainPage(html, ['Same database', 'Options not taken', 'Round 2'], 'the design decisions page');
  assert.equal(html, draw());
});

test('inside a run, the page is drawn from the areas file beside the document and the record, and a stale areas file leaves the views as written', t => {
  const run = scratch(t, { type: 'product-design', name: '2026-01-05-sharing' });
  const definition = path.join(FIXTURES, '../../plugins/maister/skills/workflow-engine/workflows/product-design.yml');
  const { patch } = freezePatch({ definition, task: { title: 'Sharing' }, inputs: { task_description: 'Share a calendar' } });
  const frozen = verb(['write-state', `--state=${run.state}`], patch, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(frozen.code, 0, frozen.stderr);
  const analysis = path.join(run.dir, 'analysis');
  fs.mkdirSync(analysis, { recursive: true });
  const source = fs.readFileSync(path.join(FIXTURES, 'decision-areas/source.md'));
  fs.writeFileSync(path.join(analysis, 'alternatives.md'), source);
  const areas = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'decision-areas/valid.json'), 'utf8'));
  areas.source = { path: 'analysis/alternatives.md', sha256: createHash('sha256').update(source).digest('hex') };
  fs.writeFileSync(path.join(analysis, 'decision-areas.json'), JSON.stringify(areas));
  fs.writeFileSync(path.join(analysis, 'design-decisions.md'), read('design-decisions.md'));
  const page = () => fs.readFileSync(path.join(analysis, 'design-decisions.html'), 'utf8');

  reach(run, {
    nodes: { convergence: { status: 'completed' } },
    node_summaries: {
      convergence: {
        summary: 'Chosen.',
        decisions: [operator('storage', { answer: 'Same database', chosen: ['same-db'], as_recommended: true })],
        decision_areas: [{ area: 'Storage', alternatives_count: 4, recommended: 'same-db', chosen_approach: 'same-db' }],
        trade_offs_accepted: ['Couples the schemas.'],
      },
    },
  });
  assertPlainPage(page(), ['<h2 class="t-sect" id="dd-decisions">The decisions</h2>', '<b>Storage</b><span>Same database</span>'], 'the design decisions page');
  assert.ok(page().includes('<b>1</b>trade-offs accepted'));
  assert.deepEqual(readState(run).node_summaries.convergence.decisions[0].chosen, ['same-db'], 'the writer keeps chosen');

  fs.writeFileSync(path.join(analysis, 'alternatives.md'), `${source}\nchanged\n`);
  write(run, { node_summaries: { convergence: { summary: 'Chosen again.' } } });
  assert.ok(page().includes('Shown as written: this view needs a current decision areas file beside the document.'), 'a source whose hash moved is stale');
});

test('the dashboard\'s static copy of the source words equals the engine\'s map', () => {
  const assets = path.join(FIXTURES, '..', '..', 'plugins', 'maister', 'skills', 'orchestrator-framework', 'assets');
  const holder = ['dashboard.html', 'dashboard.js'].map(name => path.join(assets, name)).filter(file => fs.existsSync(file)).map(file => fs.readFileSync(file, 'utf8')).find(code => /const SOURCE_LABEL = \{/.test(code));
  assert.ok(holder, 'the dashboard\'s script holds the SOURCE_LABEL object');
  const literal = /const SOURCE_LABEL = (\{[^}]*\})/.exec(holder)[1];
  const copy = new Function(`return (${literal});`)();
  assert.deepEqual(copy, SOURCE_LABELS);
});

// With a recorded mark the page draws "The chosen direction" from it, and the
// ledger and the records cover the rule areas only.

const DIRECTION_AREA = {
  id: 'direction', area: 'Direction', question: 'Which whole direction should the screens take?', why: 'Every later rule follows from it.', directions: true,
  recommendation: null,
  alternatives: ['calm', 'bold'].map(id => ({ id, title: id === 'calm' ? 'Calm list' : 'Bold board', description: 'Whole screens.', pros: ['Clear'], cons: ['Less'], key_pro: 'Clear', key_con: 'Less' })),
};

const MARK = {
  title: 'Calm list', direction: 'calm', version: 'v002', option: 'choose-direction',
  provenance: { by: 'operator', answered_by: 'Ola', via: 'terminal' },
  pins: [{ screen: 'calm-list', words: 'Keep the share badge', spot: 'top right' }],
  remarks: ['Guests are rare', 'Fold the history'],
};

test('the chosen direction is drawn from the mark: title, version, who marked, pins and remarks', () => {
  const html = draw({ areas: [DIRECTION_AREA, ...AREAS], mark: MARK });
  const page = body(html);
  assert.equal(page.split('id="dd-direction"').length, 2, 'one section');
  inOrder(page, ['id="dd-decisions"', 'id="dd-direction"', 'id="dd-areas"']);
  const section = page.slice(page.indexOf('id="dd-direction"'), page.indexOf('id="dd-areas"'));
  inOrder(section, ['Calm list', 'version v002', 'chosen by a person, in the terminal', 'Pins', 'calm-list', 'Keep the share badge', 'top right', 'Remarks', 'Guests are rare', 'Fold the history']);
  assert.ok(!section.includes('Shown as written'));
  assertPlainPage(html);
});

test('the page says a person chose and never names them, whoever gave or relayed the answer', () => {
  const at = body(draw({ areas: [DIRECTION_AREA, ...AREAS], mark: { ...MARK, provenance: { ...MARK.provenance, answered_by: '@Ola' } } }));
  assert.ok(at.includes('chosen by a person, in the terminal'), 'a person chose, not the run');
  assert.doesNotMatch(at, /\bOla\b/);
  const relayed = body(draw({ areas: [DIRECTION_AREA, ...AREAS], mark: { ...MARK, provenance: { ...MARK.provenance, answered_by: '@Ola', on_behalf_of: '@Lee', via: 'cockpit' } } }));
  assert.ok(relayed.includes('chosen by a person</span>'));
  assert.doesNotMatch(relayed, /\b(?:Lee|Ola)\b/);
});

test('the chosen direction links its clickable page and is counted with the answers as recommended or not', () => {
  const page = body(draw({ areas: [DIRECTION_AREA, ...AREAS], mark: { ...MARK, as_recommended: false, clickable: { version: 'v003', page: 'mockups/versions/v003/prototype.html' } } }));
  const section = page.slice(page.indexOf('id="dd-direction"'), page.indexOf('id="dd-areas"'));
  inOrder(section, ['not as recommended', 'chosen by a person', 'Clickable page', 'mockups/versions/v003/prototype.html', 'Open the clickable page', 'Pins']);
  const not = text => Number(/answers as recommended · (\d+) not/.exec(text)[1]);
  assert.equal(not(page), not(body(draw({ areas: [DIRECTION_AREA, ...AREAS], mark: MARK }))) + 1, 'one more choice that was not the recommended one');
  assert.ok(!body(draw({ areas: [DIRECTION_AREA, ...AREAS], mark: MARK })).includes('Clickable page'), 'no row with no page');
});

test('a mark written as text says so, and with no mark the document\'s own section stands as written', () => {
  const text = body(draw({ mark: { ...MARK, version: null, pins: [], remarks: [] } }));
  const section = text.slice(text.indexOf('id="dd-direction"'), text.indexOf('id="dd-areas"'));
  assert.ok(section.includes('written as text'), section);
  assert.ok(!section.includes('Pins') && !section.includes('Remarks'));
  const written = body(draw({ mark: null }));
  assert.ok(written.includes('The chosen direction'));
  assert.ok(!written.includes('id="dd-direction"'));
});

test('the ledger and the records cover the rule areas only, never the direction area', () => {
  const page = body(draw({ areas: [DIRECTION_AREA, ...AREAS], mark: MARK }));
  assert.ok(!page.includes('id="dd-area-direction"'), 'no record for the direction area');
  const ledger = page.slice(page.indexOf('dd-ledger'), page.indexOf('id="dd-direction"'));
  assert.equal((ledger.match(/<a class="lrow"/g) ?? []).length, AREAS.length, 'one ledger row per rule area');
  assert.ok(!ledger.includes('Direction</b>'));
});

test('inside a run, a recorded mark draws the chosen direction from the record: its title, how it was drawn and who chose it', t => {
  const run = scratch(t, { type: 'product-design', name: '2026-12-15-marked' });
  const definition = path.join(FIXTURES, '../../plugins/maister/skills/workflow-engine/workflows/product-design.yml');
  const { patch } = freezePatch({ definition, task: { title: 'Sharing' }, inputs: { task_description: 'Share a calendar' } });
  const frozen = verb(['write-state', `--state=${run.state}`], patch, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(frozen.code, 0, frozen.stderr);
  const analysis = path.join(run.dir, 'analysis');
  fs.mkdirSync(analysis, { recursive: true });
  const source = fs.readFileSync(path.join(FIXTURES, 'decision-areas/source.md'));
  fs.writeFileSync(path.join(analysis, 'alternatives.md'), source);
  const areas = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'decision-areas/valid.json'), 'utf8'));
  areas.source = { path: 'analysis/alternatives.md', sha256: createHash('sha256').update(source).digest('hex') };
  areas.areas.unshift(DIRECTION_AREA);
  fs.writeFileSync(path.join(analysis, 'decision-areas.json'), JSON.stringify(areas));
  fs.writeFileSync(path.join(analysis, 'design-decisions.md'), read('design-decisions.md'));
  const page = () => body(fs.readFileSync(path.join(analysis, 'design-decisions.html'), 'utf8'));

  // Nothing drawn (no version in the folder), so the direction is marked as text.
  reach(run, {
    nodes: { 'direction-approval': { status: 'completed' } },
    node_summaries: { 'direction-approval': { decisions: [{ option: 'choose-direction', mark: { version: null, direction: 'bold', remarks: ['Guests are rare'] } }] } },
  });
  write(run, {
    nodes: { convergence: { status: 'completed' } },
    node_summaries: { convergence: { summary: 'Chosen.', decisions: [operator('storage', { answer: 'Same database', chosen: ['same-db'], as_recommended: true })] } },
  });
  const html = page();
  assert.equal(html.split('id="dd-direction"').length, 2, 'the section is drawn from the mark');
  const section = html.slice(html.indexOf('id="dd-direction"'), html.indexOf('id="dd-areas"'));
  for (const text of ['Bold board', 'written as text', 'Guests are rare']) assert.ok(section.includes(text), `${text}: ${section}`);
  assert.ok(!html.includes('id="dd-area-direction"'), 'no record for the direction area');
});

// The choices the run holds: an area's pick, or "left open", found by the area's own question.
const choiceOf = (area, over) => ({ choice: `choice-${area.id}`, question: area.question, ways: [], state: 'unanswered', ...over });

test('choices: an area the step never answered shows the pick recorded for its question, as recommended or not', () => {
  const choices = [choiceOf(AREAS[1], { state: 'answered', answer: 'Guest account', item: { by: 'operator', via: 'terminal' } })];
  const page = body(draw({ decisions: [], decisionAreas: [{ area: 'Storage' }, { area: 'Access model' }, { area: 'Sharing screen' }], choices }));
  assert.ok(page.includes('<b>Access model</b><span>Guest account</span>'), 'the ledger names the pick');
  const record = /<h3 class="t-row dd-h3" id="dd-area-access">[^]*?(?=<h3 class="t-row dd-h3" id="dd-area-sharing-screen">)/.exec(page)[0];
  assert.ok(record.includes('<b>Guest account</b> <code>guest-account</code>'));
  assert.doesNotMatch(record, /Not chosen yet/);
});

test('choices: a question is matched by its words alone, and a choice gone past reads "left open"', () => {
  const choices = [choiceOf(AREAS[1], { question: 'how do guests reach a shared calendar', state: 'left-open' })];
  const page = body(draw({ decisions: [], decisionAreas: [{ area: 'Storage' }, { area: 'Access model' }, { area: 'Sharing screen' }], choices }));
  assert.ok(page.includes('<b>Access model</b><span>left open</span>'));
  assert.match(page, /<div class="over">Chosen<\/div>\n<div><b>Left open<\/b>/);
  const none = body(draw({ decisions: [], decisionAreas: [{ area: 'Storage' }, { area: 'Access model' }, { area: 'Sharing screen' }], choices: [choiceOf(AREAS[1], {})] }));
  assert.ok(none.includes('<b>Access model</b><span>not chosen yet</span>'), 'an unanswered choice is still not chosen yet');
});
