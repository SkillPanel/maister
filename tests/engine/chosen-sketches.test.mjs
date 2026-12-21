import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, freeze, scratch, verb, write } from '../helpers.mjs';

// The review list of a gate that closes a step which asked decision areas with
// sketches: the pages of the chosen alternatives, never the folder they were
// drawn in. The built-in product design asks its direction another way, so the
// run here is frozen from a project's own copy of it, cut to what the list
// reads: a brainstorm, a drawing step, the step that asks the areas and the gate
// after it. The copy keeps the name, which the midway approaches' block follows.

const GATE = 'direction-approval';
const ALTERNATIVES = 'analysis/alternatives.md';
const AREAS = 'analysis/decision-areas.json';
const MOCKUPS = 'analysis/mockups';
const GALLERY = `${MOCKUPS}/versions/v001/index.html`;

const DEFINITION = `name: product-design
version: 1
nodes:
  alternatives:
    uses: direct:alternatives
    needs: []
    outputs:
      artifacts: {alternatives: ${ALTERNATIVES}, decision_areas: ${AREAS}}
  sketches:
    uses: direct:sketches
    needs: [alternatives]
    outputs:
      artifacts: {mockups: ${MOCKUPS}}
  convergence:
    uses: direct:convergence
    needs: [alternatives, sketches]
    with:
      decision_areas: "\${alternatives.artifacts.decision_areas}"
      sketches: ${MOCKUPS}
    outputs:
      artifacts: {decisions: analysis/design-decisions.md}
  direction-approval:
    type: gate
    needs: [convergence]
    ask: "Design direction ready. Continue?"
    options:
      approve-direction: continue
      revise-direction: {effect: revise, reruns: convergence}
      stop-design: stop
  brief:
    uses: direct:brief
    needs: [direction-approval]
`;
const PROSE = ['alternatives', 'sketches', 'convergence', 'brief'].reduce((text, id) => `${text}\n## \`${id}\`\n\nDo it.\n`, '# Product design\n');

/** The same run with the final screens drawn after the areas are asked, as the built-in's last gate closes them. */
const WITH_SCREENS = DEFINITION.replace(`  direction-approval:
    type: gate
    needs: [convergence]`, `  screens:
    uses: direct:screens
    needs: [convergence]
    outputs:
      artifacts: {mockups: ${MOCKUPS}}
  direction-approval:
    type: gate
    needs: [convergence, screens]`);

const STORAGE_PAGES = ['storage-hosted-api', 'storage-same-db'];
const SCREEN_PAGES = ['sharing-screen-inline-toggle', 'sharing-screen-dialog'];

/** An area matched by name or by id, its alternative by id or by title; the second has no sketch. */
const CHOSEN = [
  { area: 'Storage', alternatives_count: 4, chosen_approach: 'same-db' },
  { area: 'access', alternatives_count: 2, chosen_approach: 'signed-link' },
  { area: 'Sharing screen', alternatives_count: 3, chosen_approach: 'Share dialog' },
];

/**
 * A run waiting at the gate: the fixture's areas (Storage, Access model,
 * Sharing screen), one flat page per slug in `pages` — or, with `ascii`, one
 * document holding an anchor per slug — the version's manifest listing
 * `screens`, and `areas` recorded by the step that asked them. `screensAfter`
 * puts a step drawing the final screens into the same folder between that step
 * and the gate, and records it with that status.
 */
function atGate(t, { areas = CHOSEN, pages = [...STORAGE_PAGES, ...SCREEN_PAGES], ascii = false, screens = [], midway = null, driver = null, screensAfter = null } = {}) {
  const run = scratch(t, { type: 'product-design', name: '2026-12-15-chosen-sketches' });
  const at = relative => path.join(run.dir, ...relative.split('/'));
  const defs = path.join(run.root, '.maister/workflows');
  fs.mkdirSync(defs, { recursive: true });
  fs.writeFileSync(path.join(defs, 'product-design.yml'), screensAfter ? WITH_SCREENS : DEFINITION);
  fs.writeFileSync(path.join(defs, 'product-design.md'), screensAfter ? `${PROSE}\n## \`screens\`\n\nDraw them.\n` : PROSE);
  freeze(run, { definition: path.join(defs, 'product-design.yml'), orchestrator: driver ? { driver } : {} });

  fs.mkdirSync(path.dirname(at(GALLERY)), { recursive: true });
  const doc = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'decision-areas/valid.json'), 'utf8'));
  doc.source.path = ALTERNATIVES;
  fs.writeFileSync(at(AREAS), JSON.stringify(doc));
  fs.copyFileSync(path.join(FIXTURES, 'decision-areas/source.md'), at(ALTERNATIVES));
  fs.writeFileSync(at('analysis/design-decisions.md'), '# Design decisions\n');
  fs.writeFileSync(at(GALLERY), '<!doctype html>\n');
  fs.writeFileSync(at(`${MOCKUPS}/versions/index.json`), JSON.stringify({ latest: 'v001', versions: [{ version: 'v001' }] }));
  fs.writeFileSync(at(`${MOCKUPS}/versions/v001/manifest.json`), JSON.stringify({ version: 'v001', screens }));
  if (ascii) fs.writeFileSync(at(`${MOCKUPS}/ascii-mockups.md`), pages.map(slug => `<a id="${slug}"></a>\n\n## ${slug}\n`).join('\n'));
  else for (const slug of pages) fs.writeFileSync(at(`${MOCKUPS}/${slug}.html`), '<!doctype html>\n');

  write(run, { nodes: { alternatives: { status: 'completed' } }, node_summaries: { alternatives: { summary: 'Three areas.' } } });
  write(run, {
    nodes: { sketches: { status: 'completed' } },
    node_summaries: { sketches: { summary: 'One page per option.', artifacts: [{ path: GALLERY, label: 'Sketch gallery', role: 'primary' }, { path: MOCKUPS }] } },
  });
  write(run, {
    nodes: { convergence: { status: 'completed' } },
    node_summaries: { convergence: { summary: 'The same database, behind a share dialog.', ...(areas ? { decision_areas: areas } : {}) } },
    ...(midway ? { context: { midway_options: midway } } : {}),
  });
  if (screensAfter === 'completed') {
    write(run, {
      nodes: { screens: { status: 'completed' } },
      node_summaries: { screens: { summary: 'The final screens.', artifacts: [{ path: GALLERY, label: 'Final screens', role: 'primary' }, { path: MOCKUPS }] } },
    });
  } else if (screensAfter) write(run, { nodes: { screens: { status: screensAfter } }, node_summaries: { screens: { summary: 'Nothing to draw.' } } });
  return run;
}

function checkpointOf(run) {
  const result = verb(['gate-brief', `--state=${run.state}`, `--node=${GATE}`, '--checkpoint']);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}

const inFolder = each => each.path.startsWith(`${MOCKUPS}/`);
const page = slug => `${MOCKUPS}/${slug}.html`;
/** The checkpoint's entries inside the mockup folder, as `[path, label]`. */
const sketchesOf = checkpoint => checkpoint.review.filter(inFolder).filter(each => each.path !== `${MOCKUPS}/`).map(each => [each.path, each.label]);

test('the list names each chosen sketch by its area and alternative after the documents, and neither the folder, its gallery nor a folder subject', t => {
  const run = atGate(t);
  const checkpoint = checkpointOf(run);
  const chosen = [[page('storage-same-db'), 'Storage: Same database'], [page('sharing-screen-dialog'), 'Sharing screen: Share dialog']];
  assert.deepEqual(sketchesOf(checkpoint), chosen, 'an area with no sketch names none');
  assert.deepEqual(checkpoint.review.slice(-2).map(each => each.path), chosen.map(([file]) => file), 'the sketches follow the documents');
  assert.ok(checkpoint.review.some(each => each.path === 'analysis/design-decisions.md'), 'the documents stay');
  assert.equal(Object.hasOwn(checkpoint, 'subject'), false, 'the folder holds the sketches nobody chose too');

  const plain = verb(['gate-brief', `--state=${run.state}`, `--node=${GATE}`]).stdout;
  assert.match(plain, /^Review: .*storage-same-db\.html, \S*sharing-screen-dialog\.html$/m);
  assert.doesNotMatch(plain, /versions\/v001\/index\.html|storage-hosted-api/);
});

test('a driven request carries the chosen sketches among its artifacts', t => {
  const run = atGate(t, { driver: { kind: 'cockpit', cwd: '/work' } });
  const result = verb(['gate-brief', `--state=${run.state}`, `--node=${GATE}`, '--request']);
  assert.equal(result.code, 0, result.stderr);
  const { context } = JSON.parse(result.stdout);
  assert.deepEqual(context.artifacts.filter(file => file.startsWith(`${MOCKUPS}/`)), [page('storage-same-db'), page('sharing-screen-dialog')]);
  assert.equal(Object.hasOwn(context.checkpoint, 'subject'), false);
});

test('a chosen sketch whose screen names a phone version is followed by that page, only while the page is on disk', t => {
  const run = atGate(t, {
    pages: [...STORAGE_PAGES, 'storage-same-db-phone', ...SCREEN_PAGES],
    screens: [{ slug: 'storage-same-db', title: 'One database', phone: 'storage-same-db-phone' }, { slug: 'storage-same-db-phone', title: 'One database, narrow' }],
  });
  assert.deepEqual(sketchesOf(checkpointOf(run)), [
    [page('storage-same-db'), 'Storage: Same database'],
    [page('storage-same-db-phone'), 'Storage: Same database (phone)'],
    [page('sharing-screen-dialog'), 'Sharing screen: Share dialog'],
  ]);
  fs.rmSync(path.join(run.dir, page('storage-same-db-phone')));
  assert.deepEqual(sketchesOf(checkpointOf(run)).map(([file]) => file), [page('storage-same-db'), page('sharing-screen-dialog')]);
});

test('an area with no choice yet keeps every sketch of it, the recommended one first', t => {
  const areas = [CHOSEN[0], CHOSEN[1], { area: 'Sharing screen', alternatives_count: 3, chosen_approach: null }];
  assert.deepEqual(sketchesOf(checkpointOf(atGate(t, { areas }))), [
    [page('storage-same-db'), 'Storage: Same database'],
    [page('sharing-screen-inline-toggle'), 'Sharing screen: Inline toggle'],
    [page('sharing-screen-dialog'), 'Sharing screen: Share dialog'],
  ]);
});

test('an approach asked for midway names the latest page drawn for it, by its screen\'s title, else by the step\'s own words', t => {
  const options = {
    areas: [{ area: 'Storage', alternatives_count: 4, chosen_approach: 'A calendar feed' }, ...CHOSEN.slice(1)],
    pages: [...STORAGE_PAGES, 'storage-first-try', 'storage-calendar-feed', ...SCREEN_PAGES],
    midway: [{ area: 'storage', slug: 'storage-first-try', version: 'v002' }, { area: 'storage', slug: 'storage-calendar-feed', version: 'v003' }],
  };
  assert.deepEqual(sketchesOf(checkpointOf(atGate(t, options)))[0], [page('storage-calendar-feed'), 'Storage: A calendar feed']);
  const titled = title => sketchesOf(checkpointOf(atGate(t, { ...options, screens: [{ slug: 'storage-calendar-feed', title }] })))[0][1];
  assert.equal(titled('A feed guests subscribe to'), 'Storage: A feed guests subscribe to');
  assert.equal(titled('Storage: a feed'), 'Storage: a feed', 'a title that opens with its area is not given it twice');
});

test('sketches in one ASCII document share one entry, its label their names', t => {
  assert.deepEqual(sketchesOf(checkpointOf(atGate(t, { ascii: true }))),
    [[`${MOCKUPS}/ascii-mockups.md`, 'Storage: Same database; Sharing screen: Share dialog']]);
});

test('with no recorded areas, a stale areas file or no chosen page on disk, the list and the subject stay as the steps registered them', t => {
  const stale = atGate(t);
  fs.appendFileSync(path.join(stale.dir, ALTERNATIVES), '\nEdited after the stamp.\n');
  for (const run of [atGate(t, { areas: null }), stale, atGate(t, { pages: ['storage-hosted-api'] })]) {
    const checkpoint = checkpointOf(run);
    assert.deepEqual(checkpoint.subject, { path: `${MOCKUPS}/`, kind: 'mockups' });
    assert.deepEqual(sketchesOf(checkpoint), [[GALLERY, 'Sketch gallery']]);
    assert.equal(checkpoint.review[0].path, `${MOCKUPS}/`, 'a folder subject leads the list as one entry ending in a slash');
  }
});

test('a later step of the same gate that drew into the folder: the final screens stay listed, a page left over for a chosen rule or not', t => {
  for (const pages of [[...STORAGE_PAGES, ...SCREEN_PAGES], []]) {
    const checkpoint = checkpointOf(atGate(t, { pages, screensAfter: 'completed' }));
    assert.deepEqual(checkpoint.subject, { path: `${MOCKUPS}/`, kind: 'mockups' });
    assert.deepEqual(checkpoint.review.filter(inFolder).map(each => each.path), [`${MOCKUPS}/`, GALLERY], 'the folder subject leads, the gallery follows');
  }
  const skipped = checkpointOf(atGate(t, { screensAfter: 'skipped' }));
  assert.deepEqual(sketchesOf(skipped).map(([file]) => file), [page('storage-same-db'), page('sharing-screen-dialog')], 'a skipped step drew nothing');
});
