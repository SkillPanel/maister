import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { FIXTURES, ROOT, assertPlainPage, scratchTree } from '../helpers.mjs';

// The implementation plan's template: the tiles, the lead band by moment, the
// waves run and planned, and the task groups — open as cards or closed as rows
// by the moment. A group sent back stands in both of its waves and is counted
// once; dependencies that are not ids leave the waves view out. The page is
// complete with no script.

const LIB = path.join(ROOT, 'plugins/maister/skills/workflow-engine/scripts/lib');
const load = name => import(pathToFileURL(path.join(LIB, name)).href);
const { drawPage } = await load('page.mjs');
const { pageText } = await load('pages.mjs');
const { implementationPlanTemplate } = await load('page-implementation-plan.mjs');

const PLANS = path.join(FIXTURES, 'pages/plan');
const read = name => fs.readFileSync(path.join(PLANS, name), 'utf8');

const RUN = {
  title: 'Sample viewer',
  phase: { title: 'Implementation planning', completed: '2026-12-02T20:03:00Z' },
  document: 'implementation/implementation-plan.md',
  page: 'implementation/implementation-plan.html',
  root: '..',
  pages: new Set(['implementation/implementation-plan.md', 'implementation/spec.md']),
};

/** The plan with the steps of the named groups ticked, and `skip` steps marked skipped with a reason. */
function ticked(ids, skip = {}) {
  let text = read('implementation-plan.md').replace(/### Task Group (\d+):[\s\S]*?(?=\n### |\n## |$)/g, (section, id) => (ids.includes(id) ? section.replace(/- \[ \]/g, '- [x]') : section));
  for (const [label, reason] of Object.entries(skip)) text = text.replace(new RegExp(`- \\[x\\] ${label.replace('.', '\\.')} .*`), `- [~] ${label} SKIPPED: ${reason}`);
  return text;
}

const MOMENTS = {
  before: () => ({ markdown: read('implementation-plan.md'), log: read('work-log-before.md') }),
  going: () => ({ markdown: ticked(['1', '2', '3']), log: read('work-log-going.md') }),
  done: () => ({ markdown: ticked(['1', '2', '3', '4', '5', '6', '7'], { '6.2': 'nothing to regenerate' }), log: read('work-log-done.md') }),
};

function draw(moment, run = RUN) {
  const { markdown, log } = MOMENTS[moment]();
  return drawPage({ file: 'implementation-plan.md', markdown, run, template: implementationPlanTemplate({ log: () => log }) });
}

const body = html => html.slice(html.indexOf('<body'), html.indexOf('<script>'));
const closed = html => [...html.matchAll(/<details class="tg-fold"><summary class="fold tg-closed">.*?<b>(\d+)<\/b>/g)].map(match => match[1]);
/** The groups drawn as an open card: every card that is not inside a closed row. */
const open = html => [...html.matchAll(/<article class="tg-card[^"]*">\n<div class="tg-strip"><span class="over">Group (\d+)/g)].map(match => match[1]).filter(id => !closed(html).includes(id));

test('before any wave: the tiles, the band "The plan", every wave worked out, and every group open as a card', () => {
  const html = draw('before');
  const shown = body(html);
  assert.ok(shown.includes('<div class="doc-tiles"><a href="#implementation-steps"><b>7</b>groups</a><span><b>18</b>steps</span><a href="#pl-waves"><b>4</b>waves</a><span><b>18</b>files touched</span></div>'));
  assert.ok(shown.includes('<div class="over">The plan</div>\n<div class="t-sect">7 groups in 4 waves · 18 steps</div>\n<div class="t-meta">2 waves run groups side by side · no group started</div>'));
  assert.ok(shown.includes('<p class="t-meta">Every wave is worked out from each group&#39;s dependencies and files; the groups of one row run side by side.</p>'));
  assert.match(shown, /<span>Wave 3<\/span><span class="pill">3 side by side<\/span>/);
  assert.ok(shown.includes('<span class="wv-m">2 steps · after 1 · to run</span>'), 'a group shows its steps, what it waits for and its state');
  assert.equal((shown.match(/<span><span class="dot [a-z]+"><\/span>(?:done|running|to run|skipped|sent back)<\/span>/g) ?? []).length, 5, 'the key names the five states');
  assert.deepEqual(open(shown), ['1', '2', '3', '4', '5', '6', '7']);
  assert.deepEqual(closed(shown), []);
  assert.doesNotMatch(shown, /Progress as recorded/, 'before the first wave there is no line to hide');
  assert.match(shown, /data-fam-progress="0:0"/);
  assertPlainPage(html, ['7 groups in 4 waves', 'Manifest keys and the turn file', 'Test review and gap analysis'], 'the plan before work');
});

test('while the work goes: the band "Now", the waves run and planned, a group sent back kept with its mark and planned again, and only running, sent back or skipped-step groups open', () => {
  const shown = body(draw('going'));
  assert.ok(shown.includes('<div class="over">Now</div>\n<div class="t-sect">Wave 3 of 5 · groups 5 and 6 running side by side · group 4 sent back</div>'));
  assert.ok(shown.includes('<div class="t-meta">3 of 7 groups done · 8 of 18 steps<time datetime="2026-12-02T20:57:00Z" data-lead=" · since "></time></div>'));
  assert.ok(shown.includes('<p class="t-meta">Waves 1 to 3 are as the work log records them; waves 4 and 5 are worked out from each group&#39;s dependencies and files.</p>'));
  // Group 4 stands in wave 3 with its mark and in wave 4 to run again; it is counted once.
  assert.match(shown, /<span>Wave 3<\/span><span class="pill">3 side by side<\/span><\/div><div class="wv-lane"><a class="wv-g back" href="#task-group-4-the-capture-verb">/);
  assert.match(shown, /<span>Wave 4<\/span><\/div><div class="wv-lane"><a class="wv-g todo" href="#task-group-4-the-capture-verb">/);
  assert.ok(shown.includes('<b>7</b>groups'));
  assert.deepEqual(open(shown), ['4', '5', '6']);
  assert.deepEqual(closed(shown), ['1', '2', '3', '7']);
  assert.ok(shown.includes('<div class="tg-why t-body"><b>Sent back<time datetime="2026-12-02T21:09:00Z" data-lead=" at "></time>.</b> The work log records: two tests name one browser tool; the implementer rewrites them</div>'));
  assert.ok(shown.includes('<span class="over">Group 5 · wave 3 · running<time datetime="2026-12-02T20:57:00Z" data-lead=" since "></time></span>'));
  assert.ok(shown.includes('<span class="end">done<time datetime="2026-12-02T20:22:00Z" data-lead=" "></time> · 3 steps · deep</span>'), 'a closed row: state and stamp, steps, tier');
  assert.ok(shown.includes('<a href="#task-group-1-manifest-keys-and-the-turn-file">1</a>'), '"after" links to the group it waits for');
  assert.ok(shown.includes('serves requirements <span class="fam-link" data-kind="page" data-href="spec.html#sp-req-9">9</span>'), 'requirements are page spans into the specification\'s page');
  assert.ok(shown.includes('<div class="t-meta pl-asof">Progress as recorded when wave 3 started.</div>'));
  assert.match(shown, /data-fam-progress="3:3"/);
});

test('the page prints no time of its own, reads whole without one, and is the same bytes in any time zone', () => {
  const zone = process.env.TZ;
  try {
    const drawn = ['Pacific/Auckland', 'America/Los_Angeles'].map(name => {
      process.env.TZ = name;
      return draw('going');
    });
    assert.equal(drawn[0], drawn[1]);
    const shown = body(drawn[0]);
    assert.doesNotMatch(shown, /UTC/);
    // Without scripts every time is empty, and no word is left waiting for one.
    const read = shown.replace(/<[^>]*>/g, '');
    assert.match(read, /^3 of 7 groups done · 8 of 18 steps$/m);
    assert.match(read, /Sent back\. The work log records:/);
    assert.match(read, /Group 5 · wave 3 · running/);
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test('once every group is done: the band "Done" with what was skipped, what was sent back and the time taken, and only the group holding a skipped step open', () => {
  const html = draw('done');
  const shown = body(html);
  assert.ok(shown.includes('<div class="band ok pl-lead">\n<div class="over">Done</div>\n<div class="t-sect">7 groups in 5 waves</div>\n<div class="t-meta">1 step skipped · 1 group sent back · took 2 h 30 min</div>'));
  assert.ok(shown.includes('<div class="t-meta pl-asof">Progress as recorded when wave 5 started.</div>'));
  assert.deepEqual(open(shown), ['6']);
  assert.ok(shown.includes('<li class="skipped"><span class="tg-mk"><span class="tg-box" data-mark="struck">–</span><span>6.2</span></span><span class="tg-tx"><span class="t-meta">Skipped: nothing to regenerate</span></span></li>'));
  assert.ok(shown.includes('<span class="pill">1 step skipped</span>'));
  // The group sent back stands in wave 3 with its mark and in wave 4 done, and is counted once.
  assert.match(shown, /<span>Wave 3<\/span>.*?<a class="wv-g back" href="#task-group-4-the-capture-verb">/);
  assert.match(shown, /<span>Wave 4<\/span><\/div><div class="wv-lane"><a class="wv-g ok" href="#task-group-4-the-capture-verb">/);
  assert.match(shown, /<b>7<\/b>groups/);
  assertPlainPage(html, ['7 groups in 5 waves', 'Skipped: nothing to regenerate'], 'the plan when done');
});

test('files touched counts each entry once, a glob as one and "None" as nothing; a card lists five files and opens the rest in place', () => {
  const shown = body(draw('before'));
  assert.ok(shown.includes('<b>18</b>files touched'));
  assert.ok(shown.includes('<div class="over">Files 7</div>'));
  assert.ok(shown.includes('<li><details class="tg-more"><summary><span class="caret">▸</span> 2 more</summary><ul class="tg-files"><li><code>e.mjs</code></li><li><code>f.mjs</code></li></ul></details></li>'));
  const none = read('implementation-plan.md').replace('**Files to Modify:** tests/engine/**', '**Files to Modify:** None');
  const page = body(drawPage({ file: 'implementation-plan.md', markdown: none, run: null, template: implementationPlanTemplate() }));
  assert.ok(page.includes('<b>17</b>files touched'));
  assert.ok(page.includes('<div class="over">Files</div><p class="t-meta">None</p>'));
});

test('dependencies that are not ids: no waves view, the groups in the plan\'s order under the one line', () => {
  const markdown = read('plan-all-previous.md');
  const html = drawPage({ file: 'implementation-plan.md', markdown, run: RUN, template: implementationPlanTemplate() });
  const shown = body(html);
  assert.doesNotMatch(shown, /id="pl-waves"/);
  assert.doesNotMatch(shown, /<b>\d+<\/b>waves/, 'no waves tile');
  assert.ok(shown.includes('<p class="t-meta">Shown as written: this view needs &quot;Dependencies&quot; as group ids separated by commas, or &quot;None&quot;.</p>'));
  assert.ok(shown.includes('<div class="t-sect">3 groups · 3 steps</div>'));
  assert.deepEqual(open(shown), ['1', '2', '3']);
  assert.ok(shown.includes('<span>after All previous groups</span>'));
  assertPlainPage(html, ['Test review'], 'a plan whose last group waits for "All previous groups"');
});

test('the run\'s "in sequence" setting comes from the run\'s facts, through the template and through the run\'s own draw: each wave is one group', () => {
  const said = 'The run goes in sequence, so each wave is one group.';
  const { markdown, log } = MOMENTS.before();
  const inSequence = { ...RUN, sequential: true };
  for (const [how, html] of [['the template', draw('before', inSequence)], ['the draw', pageText({ file: 'implementation-plan.md', markdown, run: inSequence })]]) {
    const shown = body(html);
    assert.ok(shown.includes('<a href="#pl-waves"><b>7</b>waves</a>'), `${how}: seven groups, seven waves`);
    assert.ok(shown.includes('<div class="t-sect">7 groups in 7 waves · 18 steps</div>\n<div class="t-meta">no group started</div>'), `${how}: no wave runs groups side by side`);
    assert.ok(shown.includes(said), how);
    assert.doesNotMatch(shown, /side by side<\/span>/, how);
  }
  assert.ok(log.length > 0);
  assert.doesNotMatch(body(draw('before')), new RegExp(said), 'a run not in sequence keeps its four waves');
});

test('the page is picked by file name and reads the work log beside the plan; with no run it carries no progress to reread', t => {
  const root = scratchTree(t, { 'docs/implementation-plan.md': ticked(['1', '2', '3']), 'docs/work-log.md': read('work-log-going.md') });
  const file = path.join(root, 'docs/implementation-plan.md');
  const html = pageText({ file, markdown: fs.readFileSync(file, 'utf8'), run: null });
  assert.ok(html.includes('Wave 3 of 5 · groups 5 and 6 running side by side · group 4 sent back'));
  assert.ok(html.includes('Progress as recorded when wave 3 started.'));
  assert.doesNotMatch(body(html), /data-fam-progress/);
  assert.ok(html.includes('serves requirements 9 10'), 'with no specification page the ids are text');
  const css = fs.readFileSync(path.join(ROOT, 'plugins/maister/skills/orchestrator-framework/assets/family.css'), 'utf8');
  assert.match(css, /@media print \{[\s\S]*?\.fam details::details-content \{ content-visibility:visible; display:block; \}[\s\S]*?\.fam \.tg-fold > summary \{ display:none; \}/, 'printed, every group is open');
  assert.match(css, /@media \(max-width:900px\) \{[\s\S]*?\.fam \.wv-g \{ flex-basis:100%; \}[\s\S]*?\.fam \.tg-two \{ grid-template-columns:minmax\(0,1fr\); \}/, 'under 900 px a wave\'s groups stack and the files go under the steps');
});

test('a group serving hyphenated requirement ids links each into the specification\'s page', () => {
  const markdown = read('implementation-plan.md').replace('**Serves:** 9, 10', '**Serves:** FR-9, NFR-10.1');
  const shown = body(drawPage({ file: 'implementation-plan.md', markdown, run: RUN, template: implementationPlanTemplate({ log: () => read('work-log-before.md') }) }));
  assert.ok(shown.includes('serves requirements <span class="fam-link" data-kind="page" data-href="spec.html#sp-req-FR-9">FR-9</span> <span class="fam-link" data-kind="page" data-href="spec.html#sp-req-NFR-10.1">NFR-10.1</span>'));
});

/** One group's card, from its strip to its end. */
const cardOf = (shown, id) => shown.slice(shown.indexOf(`<span class="over">Group ${id} `)).split('</article>')[0];
const notesOf = card => card.split('<details class="tg-notes">')[1] ?? '';
const plain = markdown => body(drawPage({ file: 'implementation-plan.md', markdown, run: null, template: implementationPlanTemplate() }));

test('a group\'s cases stand openly under its first step, whole and escaped; the lines of a later step stay in the notes', () => {
  const html = drawPage({ file: 'implementation-plan.md', markdown: read('plan-with-cases.md'), run: null, template: implementationPlanTemplate() });
  const shown = body(html);
  const card = cardOf(shown, '1');
  const [above, notes] = [card.split('<details class="tg-notes">')[0], notesOf(card)];
  const step = /<span>1\.1<\/span><\/span><div class="tg-tx">Tests<ul class="[^"]*">([\s\S]*?)<\/ul><\/div><\/li>/.exec(above);
  assert.ok(step, 'the list is under the step it belongs to');
  assert.equal(step[1].match(/<li>/g).length, 4);
  assert.ok(step[1].includes('A guest edits a locked order: refused, order unchanged'));
  assert.ok(step[1].includes('A title holding <code>&lt;b&gt;</code> or &lt;b&gt;bold&lt;/b&gt;: shown as typed'));
  assert.ok(step[1].includes('keeps_the_last_saved_order_when_the_store_answers_with_an_error_after_the_second_try_too'), 'a long name is not cut');
  assert.ok(step[1].includes('Already guarded: an empty title'));
  assert.doesNotMatch(notes, /A guest edits/);
  assert.ok(notes.includes('Reuse: the message bar') && !above.includes('Reuse: the message bar'));
  assert.match(cardOf(shown, 'M.1'), /<span>M\.1\.1<\/span><\/span><div class="tg-tx">Tests<ul class="[^"]*">[\s\S]*?Reshaping only\./, 'a group whose id holds a dot');
  assert.ok(shown.includes('<div class="t-sect">3 groups in 2 waves · 8 steps</div>'), 'a case is no step');
  assert.match(shown, /Requirement Checks[\s\S]*already guarded by/);
  assertPlainPage(html, ['A guest edits a locked order', 'Requirement Checks'], 'a plan that names its cases');
});

test('a "No tests" step is one line like any other, ticked when done', () => {
  const markdown = read('plan-with-cases.md');
  const line = box => `<li><span class="tg-mk">${box}<span>2.1</span></span><span class="tg-tx">No tests: text only; checked by the project&#39;s link check</span></li>`;
  assert.ok(plain(markdown).includes(line('<span class="tg-box" data-mark="open">☐</span>')));
  const done = cardOf(plain(markdown.replace(/- \[ \] 2\./g, '- [x] 2.')), '2');
  assert.ok(done.includes(line('<span class="tg-box ok" data-mark="done">☑</span>')));
  assert.match(done, /^<span class="over">Group 2 · done<\/span><\/div>/);
});

test('a case with no test is said under the ticked first step, whose group is done and not skipped', () => {
  const line = '    - Not tested: The order fails to load: no test can reach the store; checked by a run with the store stopped: message shown\n';
  const markdown = read('plan-with-cases.md').replace('  - [ ] 1.2 Refuse', `${line}  - [ ] 1.2 Refuse`).replace(/- \[ \] /g, '- [x] ');
  const shown = plain(markdown);
  const card = cardOf(shown, '1');
  const step = /<li><span class="tg-mk"><span class="tg-box ok" data-mark="done">☑<\/span><span>1\.1<\/span><\/span><div class="tg-tx">Tests<ul class="[^"]*">([\s\S]*?)<\/ul><\/div><\/li>/.exec(card);
  assert.ok(step, 'the step is ticked, with its lines under it');
  assert.equal(step[1].match(/<li>/g).length, 5, 'the line is one of its own, after the four cases');
  assert.ok(step[1].includes('Not tested: The order fails to load: no test can reach the store; checked by a run with the store stopped: message shown'));
  assert.doesNotMatch(notesOf(card), /Not tested/);
  assert.match(card, /^<span class="over">Group 1 · done<\/span><\/div>/);
  assert.doesNotMatch(shown, /class="skipped"|steps? skipped/);
});

test('an older plan\'s line stands under its first step, and a first step left out keeps its cases', () => {
  const old = cardOf(body(draw('before')), '1');
  assert.match(old, /<span>1\.1<\/span><\/span><div class="tg-tx">Write 2 to 8 focused tests for the keys<ul class="[^"]*">\s*<li>Test only critical behaviours<\/li>\s*<\/ul><\/div><\/li>/);
  assert.doesNotMatch(notesOf(old), /Test only critical behaviours/);
  const left = cardOf(plain(read('plan-with-cases.md').replace('- [ ] 1.1 Tests', '- [~] 1.1 SKIPPED: no store to fail')), '1');
  assert.match(left, /<li class="skipped">[\s\S]*?<div class="tg-tx"><span class="t-meta">Skipped: no store to fail<\/span><ul class="[^"]*">[\s\S]*?A guest edits a locked order/);
});
