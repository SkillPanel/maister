import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

import { scratch } from '../helpers.mjs';
import { NO_DIRECTION_AREA, NOT_MARKING, directionTitle, directionsOf, markOf, markingNeedOf } from '../../plugins/maister/skills/workflow-engine/scripts/lib/directions.mjs';

// The one source of a marking gate's directions and of its recorded mark.
// `directionsOf` reads the gate's areas file and, when a drawing step completed,
// the studio's version index; `markOf` reads the gate's answer. The graph is
// handed in as a resolved graph's nodes, so each case shapes only what it
// reads. Every direction here is made up.

const ALTERNATIVES = 'analysis/alternatives.md';
const AREAS = 'analysis/decision-areas.json';
const MOCKUPS = 'analysis/mockups';

/** A marking gate between a brainstorm and a drawing step, and a step after it. */
const NODES = [
  { id: 'alternatives', needs: [], outputs: { artifacts: { alternatives: ALTERNATIVES, decision_areas: AREAS } } },
  { id: 'sketches', needs: ['alternatives'], outputs: { artifacts: { mockups: MOCKUPS } } },
  {
    id: 'direction-approval',
    type: 'gate',
    needs: ['alternatives', 'sketches'],
    options: {
      'choose-direction': { effect: 'continue', marks: 'direction' },
      'more-directions': { effect: 'revise', reruns: 'alternatives', turn: 'more' },
      'make-clickable': { effect: 'revise', reruns: 'sketches', turn: 'clickable' },
      'comment-on-screen': { effect: 'revise', reruns: 'sketches', turn: 'comment' },
      'stop-design': 'stop',
    },
  },
  { id: 'convergence', needs: ['direction-approval', 'alternatives'], with: { decision_areas: '${alternatives.artifacts.decision_areas}' } },
];

const alternative = (id, title, description, extra = {}) => ({
  id, title, description, pros: ['Reads at a glance'], cons: ['Less on screen'], key_pro: 'Reads at a glance', key_con: 'Less on screen', ...extra,
});

/** An areas file with a direction area first and one rule area after it. */
function areasDoc() {
  return {
    version: 1,
    source: { path: ALTERNATIVES, sha256: '' },
    areas: [
      {
        id: 'direction',
        area: 'Direction',
        question: 'Which whole direction should the screens take?',
        why: 'Every later rule follows from it.',
        directions: true,
        recommendation: { alternative: 'calm', reason: 'Fewest steps for a first visit' },
        alternatives: [
          alternative('bold', 'Bold board', 'Every calendar as a tile.\nShares shown as badges.', { moves: true }),
          alternative('calm', 'Calm list', 'One list of calendars, shares folded under each.'),
          alternative('split', 'Split view', 'Calendars left, the open one right.'),
        ],
      },
      {
        id: 'access',
        area: 'Access model',
        question: 'How do guests reach a shared calendar?',
        why: 'Decides whether guests need an account.',
        recommendation: null,
        alternatives: [
          alternative('signed-link', 'Signed link', 'Share a link signed for one calendar.'),
          alternative('guest-account', 'Guest account', 'Invite guests to a light account.'),
        ],
      },
    ],
  };
}

/** A run whose brainstorm wrote `doc` (stamped from its markdown) and whose nodes are `statuses`. */
function placed(t, { doc = areasDoc(), sketches = 'completed' } = {}) {
  const run = scratch(t, { type: 'product-design', name: '2026-12-15-directions' });
  fs.mkdirSync(path.join(run.dir, 'analysis'), { recursive: true });
  const markdown = '# Alternatives\n\nCalm list, bold board, split view.\n';
  fs.writeFileSync(path.join(run.dir, ALTERNATIVES), markdown);
  doc.source.sha256 = createHash('sha256').update(markdown).digest('hex');
  fs.writeFileSync(path.join(run.dir, AREAS), `${JSON.stringify(doc, null, 2)}\n`);
  const state = { workflow: { nodes: { alternatives: { status: 'completed' }, sketches: { status: sketches } } } };
  return { run, state };
}

/** Version `v002` of the directions drawn in the run's mockup folder, with a clickable version of calm after it. */
function drawn(run, { clickable = true } = {}) {
  const versions = path.join(run.dir, MOCKUPS, 'versions');
  for (const version of ['v001', 'v002', 'v003']) fs.mkdirSync(path.join(versions, version), { recursive: true });
  const entries = [
    { version: 'v001', created: '2026-12-15T10:00:00Z', note: 'first', parent: null, changed: [] },
    { version: 'v002', created: '2026-12-15T11:00:00Z', note: 'more', parent: 'v001', changed: [] },
    ...(clickable ? [{ version: 'v003', created: '2026-12-15T12:00:00Z', note: 'clickable', parent: 'v002', changed: [], clickable: { version: 'v002', area: 'direction', option: 'calm' } }] : []),
  ];
  fs.writeFileSync(path.join(versions, 'index.json'), JSON.stringify({ latest: 'v002', versions: entries }));
  fs.writeFileSync(path.join(versions, 'v002', 'index.html'), '<!doctype html>\n');
  fs.writeFileSync(path.join(versions, 'v002', 'manifest.json'), JSON.stringify({
    version: 'v002',
    screens: [
      { slug: 'calm-list', title: 'Calendars', changed: true, page: 'calm-list.html' },
      { slug: 'calm-detail', title: 'One calendar', changed: true },
      { slug: 'bold-board', title: 'Board', changed: true },
    ],
    areas: [{ id: 'direction', title: 'Direction', options: [
      { id: 'calm', title: 'Calm list', screens: ['calm-list', 'calm-detail'] },
      { id: 'bold', title: 'Bold board', screens: ['bold-board'] },
    ] }],
  }));
}

/** A path under the run's mockup folder as the project root names it. */
const shown = (run, ...parts) => path.relative(run.root, path.join(run.dir, MOCKUPS, ...parts)).split(path.sep).join('/');

const gate = 'direction-approval';

test('directions: from the areas file alone, the directions in picker order with no version, screens or drawing roles', t => {
  const { run, state } = placed(t, { sketches: 'skipped' });
  const found = directionsOf({ doc: state, runDir: run.dir, gate, graph: NODES });
  assert.equal(found.ok, true, found.warning);
  assert.equal(found.version, null);
  assert.equal(found.gallery, null);
  assert.equal(found.area.id, 'direction');
  assert.deepEqual(found.roles, { mark: 'choose-direction', more: 'more-directions' }, 'no clickable or comment round when nothing was drawn');
  assert.deepEqual(found.list, [
    { id: 'calm', title: 'Calm list', line: 'One list of calendars, shares folded under each.', recommended: true, reason: 'Fewest steps for a first visit' },
    { id: 'bold', title: 'Bold board', line: 'Every calendar as a tile. Shares shown as badges.', moves: true },
    { id: 'split', title: 'Split view', line: 'Calendars left, the open one right.' },
  ]);
  assert.deepEqual(found.block, { version: null, roles: found.roles, list: found.list }, 'the declared block carries no gallery when there is none');
});

test('directions: from a drawn version, each direction its screens and the gallery, the version the index calls latest', t => {
  const { run, state } = placed(t);
  drawn(run, { clickable: false });
  const found = directionsOf({ doc: state, runDir: run.dir, gate, graph: { nodes: NODES } });
  assert.equal(found.ok, true, found.warning);
  assert.equal(found.version, 'v002');
  assert.equal(found.gallery, shown(run, 'versions', 'v002', 'index.html'));
  assert.deepEqual(found.roles, { mark: 'choose-direction', more: 'more-directions', clickable: 'make-clickable', comment: 'comment-on-screen' });
  const byId = Object.fromEntries(found.list.map(each => [each.id, each]));
  assert.deepEqual(byId.calm.screens, [
    { slug: 'calm-list', title: 'Calendars', page: shown(run, 'versions', 'v002', 'calm-list.html') },
    { slug: 'calm-detail', title: 'One calendar', page: shown(run, 'versions', 'v002', 'calm-detail.html') },
  ]);
  assert.deepEqual(byId.bold.screens, [{ slug: 'bold-board', title: 'Board', page: shown(run, 'versions', 'v002', 'bold-board.html') }]);
  assert.equal(Object.hasOwn(byId.split, 'screens'), false, 'a direction the version drew no screen for has none');
  assert.equal(found.block.gallery, found.gallery);
});

test('directions: a clickable version is attached to its direction only and never moves the version', t => {
  const { run, state } = placed(t);
  drawn(run);
  const found = directionsOf({ doc: state, runDir: run.dir, gate, graph: NODES });
  assert.equal(found.version, 'v002', 'the clickable v003 is not the version the directions are marked in');
  const byId = Object.fromEntries(found.list.map(each => [each.id, each]));
  assert.deepEqual(byId.calm.clickable, { version: 'v003', page: shown(run, 'versions', 'v003', 'prototype.html') });
  assert.equal(Object.hasOwn(byId.bold, 'clickable'), false);
  assert.equal(Object.hasOwn(byId.split, 'clickable'), false);
});

test('directions: a version asked for is read in place of latest, its clickable page with it; by default the page goes with the version it was made of', t => {
  const { run, state } = placed(t);
  drawn(run);
  const index = path.join(run.dir, MOCKUPS, 'versions', 'index.json');
  const doc = JSON.parse(fs.readFileSync(index, 'utf8'));
  doc.latest = 'v004';
  doc.versions.push({ version: 'v004', created: '2026-12-15T13:00:00Z', note: 'final screens', parent: 'v002', changed: [] });
  fs.writeFileSync(index, JSON.stringify(doc));
  const calm = extra => directionsOf({ doc: state, runDir: run.dir, gate, graph: NODES, ...extra }).list.find(each => each.id === 'calm');
  assert.equal(calm({}).clickable, undefined, 'v003 was made of v002, not of the latest version');
  assert.deepEqual(calm({ version: 'v002' }).clickable, { version: 'v003', page: shown(run, 'versions', 'v003', 'prototype.html') });
  const none = directionsOf({ doc: state, runDir: run.dir, gate, graph: NODES, version: null });
  assert.equal(none.version, null, 'a mark written as text names no version');
  assert.ok(none.list.every(each => !each.screens && !each.clickable));
});

test('directions: a clickable page stays with its direction in a later version while that direction\'s screens are as drawn', t => {
  const { run, state } = placed(t);
  drawn(run);
  const versions = path.join(run.dir, MOCKUPS, 'versions');
  const manifest = JSON.parse(fs.readFileSync(path.join(versions, 'v002', 'manifest.json'), 'utf8'));
  manifest.areas[0].options.push({ id: 'split', title: 'Split view', screens: ['split-main'] });
  fs.mkdirSync(path.join(versions, 'v004'));
  fs.writeFileSync(path.join(versions, 'v004', 'manifest.json'), JSON.stringify({ ...manifest, version: 'v004' }));
  const index = JSON.parse(fs.readFileSync(path.join(versions, 'index.json'), 'utf8'));
  index.versions.push({ version: 'v004', created: '2026-12-15T13:00:00Z', note: 'more', parent: 'v002', changed: ['split-main'] });
  index.latest = 'v004';
  const list = changed => {
    index.versions.at(-1).changed = changed;
    fs.writeFileSync(path.join(versions, 'index.json'), JSON.stringify(index));
    return directionsOf({ doc: state, runDir: run.dir, gate, graph: NODES }).list;
  };
  const carried = list(['split-main']);
  assert.equal(carried[0].clickable?.version, 'v003', 'another direction joined: the page still shows this one');
  assert.deepEqual(carried.map(each => each.id), ['calm', 'split', 'bold'], 'the newest direction right after the recommended one');
  assert.equal(list(['split-main', 'calm-detail'])[0].clickable, undefined, 'a screen of it was drawn again: the page shows an older one');
});

test('directions: an ASCII version points each screen at its anchor in the one document and offers no clickable round', t => {
  const { run, state } = placed(t);
  drawn(run, { clickable: false });
  const version = path.join(run.dir, MOCKUPS, 'versions', 'v002');
  fs.rmSync(path.join(version, 'index.html'));
  fs.writeFileSync(path.join(version, 'ascii-mockups.md'), '<a id="calm-list"></a>\n');
  const manifest = JSON.parse(fs.readFileSync(path.join(version, 'manifest.json'), 'utf8'));
  for (const screen of manifest.screens) delete screen.page;
  fs.writeFileSync(path.join(version, 'manifest.json'), JSON.stringify({ ...manifest, format: 'ascii' }));
  const found = directionsOf({ doc: state, runDir: run.dir, gate, graph: NODES });
  assert.equal(found.version, 'v002');
  assert.equal(found.gallery, null);
  assert.deepEqual(found.roles, { mark: 'choose-direction', more: 'more-directions', comment: 'comment-on-screen' });
  assert.deepEqual(found.list.find(each => each.id === 'calm').screens.map(each => each.page), [
    shown(run, 'versions', 'v002', 'ascii-mockups.md#calm-list'), shown(run, 'versions', 'v002', 'ascii-mockups.md#calm-detail'),
  ]);
});

test('directions: a drawing step not completed reads as nothing drawn', t => {
  const { run, state } = placed(t, { sketches: 'pending' });
  drawn(run);
  const found = directionsOf({ doc: state, runDir: run.dir, gate, graph: NODES });
  assert.equal(found.version, null);
  assert.ok(found.list.every(each => !each.screens && !each.clickable));
});

test('directions: a file with no direction area, a stale file and a gate that marks nothing are refused with a warning', t => {
  const plain = areasDoc();
  plain.areas[0] = { ...plain.areas[0] };
  delete plain.areas[0].directions;
  for (const each of plain.areas[0].alternatives) delete each.moves;
  const { run, state } = placed(t, { doc: plain });
  assert.deepEqual(directionsOf({ doc: state, runDir: run.dir, gate, graph: NODES }), { ok: false, warning: `${NO_DIRECTION_AREA}:${AREAS}` });

  const stale = placed(t);
  fs.appendFileSync(path.join(stale.run.dir, ALTERNATIVES), 'Edited after the stamp.\n');
  assert.deepEqual(directionsOf({ doc: stale.state, runDir: stale.run.dir, gate, graph: NODES }), { ok: false, warning: `decision-areas-stale:${AREAS}:${ALTERNATIVES}` });

  assert.deepEqual(directionsOf({ doc: stale.state, runDir: stale.run.dir, gate: 'convergence', graph: NODES }), { ok: false, warning: `${NOT_MARKING}:convergence` });
  const waiting = { workflow: { nodes: { alternatives: { status: 'running' } } } };
  assert.deepEqual(directionsOf({ doc: waiting, runDir: stale.run.dir, gate, graph: NODES }), { ok: false, warning: `decision-areas-missing:${AREAS}:producer-not-completed` });
});

test('mark: the recorded mark, who marked, its pins and the remarks of every attempt', () => {
  const doc = {
    node_summaries: {
      [gate]: {
        decisions: [
          { decision: 'Too busy for a first visit', remark: true, by: 'operator', at: '2026-12-15T10:30:00Z' },
          { option: 'more-directions', note: 'Draw two or three directions unlike the ones listed', attempt: 1 },
          { decision: 'The board reads like a dashboard', remark: true, by: 'operator' },
          {
            option: 'choose-direction',
            mark: { version: 'v002', direction: 'calm', pins: [{ screen: 'calm-list', words: 'Keep the share count' }], remarks: ['Fold the shares by default'] },
            decision: 'Calm list, v002',
            by: 'operator',
            answered_by: 'Ana',
            via: 'terminal',
            at: '2026-12-15T11:30:00Z',
          },
        ],
      },
    },
  };
  assert.deepEqual(markOf({ doc, gate }), {
    option: 'choose-direction',
    direction: 'calm',
    version: 'v002',
    pins: [{ screen: 'calm-list', words: 'Keep the share count' }],
    remarks: ['Too busy for a first visit', 'The board reads like a dashboard', 'Fold the shares by default'],
    provenance: { by: 'operator', answered_by: 'Ana', via: 'terminal', at: '2026-12-15T11:30:00Z' },
    decision: 'Calm list, v002',
  });
});

test('mark: none before the gate is answered with a mark, and a mark written as text has a null version', () => {
  assert.equal(markOf({ doc: {}, gate }), null);
  const remarkOnly = { node_summaries: { [gate]: { decisions: [{ decision: 'Too busy', remark: true }] } } };
  assert.equal(markOf({ doc: remarkOnly, gate }), null, 'a remark is never an answer');
  const revised = { node_summaries: { [gate]: { decisions: [{ option: 'more-directions', note: 'More' }] } } };
  assert.equal(markOf({ doc: revised, gate }), null);
  const text = { node_summaries: { [gate]: { decisions: [{ option: 'choose-direction', mark: { version: null, direction: 'split' } }] } } };
  const mark = markOf({ doc: text, gate });
  assert.equal(mark.version, null);
  assert.deepEqual(mark.pins, []);
  assert.deepEqual(mark.remarks, []);
  assert.deepEqual(mark.provenance, {});
});

test('mark: a rule card finds its marking gate among its needs, and the direction title from the file', () => {
  assert.equal(markingNeedOf(NODES[3], NODES), gate);
  assert.equal(markingNeedOf(NODES[2], NODES), null);
  const { areas } = { areas: areasDoc().areas };
  assert.equal(directionTitle(areas, 'calm'), 'Calm list');
  assert.equal(directionTitle(areas, 'gone'), 'gone', 'a direction the file no longer lists is named by its id');
});
