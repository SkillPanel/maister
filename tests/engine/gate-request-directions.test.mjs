import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

import { ENGINE_DIR, freeze, readState, scratch, write } from '../helpers.mjs';
import { gateBrief } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-brief.mjs';
import { MORE_NOTE } from '../../plugins/maister/skills/workflow-engine/scripts/lib/decision-areas.mjs';

const { GATE_REQUEST, REQUEST_DIRECTIONS } = await import(pathToFileURL(path.join(ENGINE_DIR, 'scripts/lib/interface-shapes.mjs')).href);
const { validate } = await import(pathToFileURL(path.join(ENGINE_DIR, 'scripts/lib/update-branch-result.mjs')).href);

// A driver reads a marking gate from its request: the declared directions
// block (the drawn version, its gallery, the option ids by role and the
// directions) beside the options, the `more` round carrying its fixed note as
// its one suggestion, the clickable round one a drawn direction, the comment
// round none. The checkpoint kept with the request carries the same block. At
// the revise ceiling the block's roles hold the mark alone. The run is frozen
// from a small definition of its own; every direction is made up.

const GATE = 'direction-approval';
const ALTERNATIVES = 'analysis/alternatives.md';
const AREAS = 'analysis/decision-areas.json';
const MOCKUPS = 'analysis/mockups';

const DEFINITION = `name: acme
version: 1
display:
  titles:
    alternatives: "Directions"
    sketches: "Sketches"
    direction-approval: "Choose the direction"
  option_labels:
    direction-approval:
      choose-direction: "Build on this direction"
      more-directions: "Show me other directions"
      make-clickable: "Make it clickable"
      comment-on-screen: "Comment on a screen"
      stop-design: "Stop here"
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
  direction-approval:
    type: gate
    needs: [alternatives, sketches]
    ask: "Which direction should the brief build on?"
    options:
      choose-direction: {effect: continue, marks: direction}
      more-directions: {effect: revise, reruns: alternatives, turn: more}
      make-clickable: {effect: revise, reruns: sketches, turn: clickable}
      comment-on-screen: {effect: revise, reruns: sketches, turn: comment}
      stop-design: stop
  brief:
    uses: direct:brief
    needs: [direction-approval]
`;
const PROSE = '# Acme\n\n## `alternatives`\n\nWrite the areas.\n\n## `sketches`\n\nDraw them.\n\n## `brief`\n\nWrite it.\n';

const TITLES = [['calm', 'Calm list'], ['bold', 'Bold board'], ['split', 'Split view'], ['quiet', 'Quiet grid'], ['wide', 'Wide cards']];

/** The areas file: `count` directions, Calm list recommended, Bold board the one that moves. */
function areasDoc(count, { directions = true } = {}) {
  const alternative = ([id, title]) => ({
    id, title, description: `${title} as the whole screen.`, pros: ['Reads at a glance'], cons: ['Less on screen'], key_pro: 'Reads at a glance', key_con: 'Less on screen',
    ...(directions && id === 'bold' ? { moves: true } : {}),
  });
  return {
    version: 1,
    source: { path: ALTERNATIVES, sha256: '' },
    areas: [{
      id: 'direction', area: 'Direction', question: 'Which whole direction should the screens take?', why: 'Every later rule follows from it.',
      ...(directions ? { directions: true } : {}),
      recommendation: { alternative: 'calm', reason: 'Fewest steps for a first visit' },
      alternatives: TITLES.slice(0, count).map(alternative),
    }, ...(directions ? [] : [{
      id: 'access', area: 'Access', question: 'How do guests reach a calendar?', why: 'Decides accounts.', recommendation: null,
      alternatives: [alternative(['link', 'Signed link']), alternative(['guest', 'Guest account'])],
    }])],
  };
}

/**
 * A run waiting at the marking gate: `count` directions, drawn as version
 * v002 unless `drawn` is false, the drawing step's summary carrying `sketches`.
 */
function directionRun(t, { count = 3, drawn = true, sketches = {}, directions = true } = {}) {
  const run = scratch(t, { type: 'product-design', name: '2026-12-15-directions' });
  const defs = path.join(run.root, 'defs');
  fs.mkdirSync(defs, { recursive: true });
  const definition = path.join(defs, 'acme.yml');
  fs.writeFileSync(definition, DEFINITION);
  fs.writeFileSync(path.join(defs, 'acme.md'), PROSE);
  freeze(run, { definition });
  fs.mkdirSync(path.join(run.dir, 'analysis'), { recursive: true });
  const markdown = '# Directions\n\nThe directions, whole.\n';
  fs.writeFileSync(path.join(run.dir, ALTERNATIVES), markdown);
  const doc = areasDoc(count, { directions });
  doc.source.sha256 = createHash('sha256').update(markdown).digest('hex');
  fs.writeFileSync(path.join(run.dir, AREAS), `${JSON.stringify(doc, null, 2)}\n`);
  if (drawn) {
    const versions = path.join(run.dir, MOCKUPS, 'versions');
    fs.mkdirSync(path.join(versions, 'v002'), { recursive: true });
    fs.writeFileSync(path.join(versions, 'index.json'), JSON.stringify({ latest: 'v002', versions: [{ version: 'v002', created: '2026-12-15T11:00:00Z', note: 'first', parent: null, changed: [] }] }));
    fs.writeFileSync(path.join(versions, 'v002', 'index.html'), '<!doctype html>\n');
    const listed = TITLES.slice(0, count);
    fs.writeFileSync(path.join(versions, 'v002', 'manifest.json'), JSON.stringify({
      version: 'v002',
      screens: listed.map(([id, title]) => ({ slug: `${id}-main`, title, changed: true })),
      areas: [{ id: 'direction', title: 'Direction', options: listed.map(([id, title]) => ({ id, title, screens: [`${id}-main`] })) }],
    }));
  }
  write(run, { nodes: { alternatives: { status: 'completed' } }, node_summaries: { alternatives: { summary: 'The directions are written.' } } });
  write(run, { nodes: { sketches: { status: 'completed' } }, node_summaries: { sketches: { summary: 'The directions are drawn.', ...sketches } } });
  return run;
}

function formOf(run, form, { attempt = null } = {}) {
  const doc = readState(run);
  if (attempt !== null) doc.workflow.nodes[GATE].attempt = attempt;
  const result = gateBrief({ state: run.state, node: GATE, form, doc });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  return result;
}

const shapeErrors = (value, keys) => {
  const errors = [];
  validate(value, { type: 'object', keys }, 'the block', errors);
  return errors;
};

test('request and checkpoint: the declared directions block, validated, the same on both', t => {
  const run = directionRun(t, { count: 3 });
  const { request } = formOf(run, 'request');
  const { directions } = request;
  assert.deepEqual(shapeErrors(directions, REQUEST_DIRECTIONS), []);
  assert.equal(directions.version, 'v002');
  assert.match(directions.gallery, /analysis\/mockups\/versions\/v002\/index\.html$/);
  assert.deepEqual(directions.roles, { mark: 'choose-direction', more: 'more-directions', clickable: 'make-clickable', comment: 'comment-on-screen' });
  assert.deepEqual(directions.list.map(each => each.id), ['calm', 'bold', 'split']);
  assert.equal(directions.list[1].moves, true, 'a moving direction validates as a flag');
  assert.equal(directions.list[0].screens[0].slug, 'calm-main');
  assert.deepEqual(request.context.checkpoint.directions, directions);
  assert.deepEqual(formOf(run, 'checkpoint').checkpoint.directions, directions);
  // The whole request holds to its declared keys.
  const errors = [];
  validate(request, { type: 'object', keys: { ...GATE_REQUEST, context: { type: 'object', required: true } } }, 'the request', errors);
  assert.deepEqual(errors, []);
});

test('request suggestions: the more round its fixed note, the clickable round one a drawn direction within the cap, the comment round none', t => {
  const { request } = formOf(directionRun(t, { count: 5 }), 'request');
  const option = id => request.options.find(each => each.id === id);
  assert.deepEqual(option('more-directions').suggestions, [{ label: MORE_NOTE, note: MORE_NOTE, recommended: false }]);
  const clickable = option('make-clickable').suggestions;
  assert.equal(clickable.length, 4, 'one a drawn direction, up to the most a revise carries');
  assert.deepEqual(clickable[0], { label: 'Make Calm list clickable', note: 'Make Calm list clickable: direction calm', recommended: false });
  assert.deepEqual(option('comment-on-screen').suggestions, []);
  assert.equal(option('choose-direction').effect, 'continue');
});

test('at the ceiling: roles hold the mark alone and no drawing round is offered', t => {
  const { request } = formOf(directionRun(t), 'request', { attempt: 11 });
  assert.deepEqual(request.directions.roles, { mark: 'choose-direction' });
  assert.deepEqual(request.options.map(each => each.effect).sort(), ['continue', 'stop']);
  assert.deepEqual(shapeErrors(request.directions, REQUEST_DIRECTIONS), []);
});

test('nothing drawn: version null, no gallery and no screens, the clickable and comment rounds not offered', t => {
  const { request } = formOf(directionRun(t, { count: 2, drawn: false }), 'request');
  assert.equal(request.directions.version, null);
  assert.equal(Object.hasOwn(request.directions, 'gallery'), false);
  assert.ok(request.directions.list.every(each => !each.screens));
  assert.deepEqual(request.options.map(each => each.id).sort(), ['choose-direction', 'more-directions', 'stop-design']);
});
