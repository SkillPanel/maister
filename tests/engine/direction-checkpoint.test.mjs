import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

import { freeze, readState, scratch, verb, write } from '../helpers.mjs';
import { gateBrief } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-brief.mjs';
import { CEILING_LINE, CLICKABLE_LINE, CLICKABLE_OTHER_LINE, COMMENT_LINE, MORE_NOTE } from '../../plugins/maister/skills/workflow-engine/scripts/lib/decision-areas.mjs';
import { DETAILS_TYPED, remarkLine } from '../../plugins/maister/skills/workflow-engine/scripts/lib/checkpoint.mjs';

// The picker of a gate whose continue takes a mark: one row a direction, in
// place of the bare continue, the drawing rounds after them, "Show me other
// directions" last while the gate has revises left. Each run is frozen from a
// small definition of its own, a brainstorm, a drawing step and the marking
// gate, so every case shapes only the directions it reads. Every direction
// here is made up.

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

/** The gate's picker, in process on this tree's host. `attempt` past ten puts the gate at its revise ceiling. */
function pickerOf(run, { picker = 'rich', attempt = null } = {}) {
  const doc = readState(run);
  if (attempt !== null) doc.workflow.nodes[GATE].attempt = attempt;
  const result = gateBrief({ state: run.state, node: GATE, form: 'json', picker, doc });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  return result;
}

const labels = picker => picker.options.map(option => option.label);
const closing = picker => picker.question.split('\n').at(-1);

test('rich, three drawn directions: the directions recommended first with its reason, then the more row; the stop named, the clickable and comment lines, details typed', t => {
  const { picker, checkpoint } = pickerOf(directionRun(t));
  assert.deepEqual(labels(picker), ['Calm list (Recommended)', 'Bold board', 'Split view', 'Show me other directions']);
  assert.deepEqual(picker.options.map(option => option.id), ['choose-direction/calm', 'choose-direction/bold', 'choose-direction/split', 'more-directions']);
  assert.equal(picker.options[0].description, 'Calm list as the whole screen. 1 screen. Why recommended: Fewest steps for a first visit.');
  assert.equal(picker.options[1].description, 'Bold board as the whole screen. 1 screen.');
  assert.equal(picker.details, 'typed');
  const last = closing(picker);
  assert.ok(last.startsWith('Which direction should the brief build on?'), last);
  for (const line of [DETAILS_TYPED, 'Also offered, not listed: Stop here; name one to choose it.', CLICKABLE_LINE, COMMENT_LINE]) assert.ok(last.includes(line), `${line} in ${last}`);
  assert.equal(last.includes(CEILING_LINE), false);
  assert.equal(new Set(picker.options.map(option => option.id)).size, picker.options.length, 'row ids are unique');
  assert.deepEqual(checkpoint.directions.roles, { mark: 'choose-direction', more: 'more-directions', clickable: 'make-clickable', comment: 'comment-on-screen' });
});

test('rich, one direction and five: one gets its clickable row and More details; five list three and name the rest with the stop', t => {
  const one = pickerOf(directionRun(t, { count: 1 })).picker;
  assert.deepEqual(labels(one), ['Calm list (Recommended)', 'Make Calm list clickable', 'More details', 'Show me other directions']);
  assert.equal(one.options[1].id, 'make-clickable/calm');
  assert.equal(one.details, 'option');
  assert.equal(closing(one).includes(DETAILS_TYPED), false);

  const five = pickerOf(directionRun(t, { count: 5 })).picker;
  assert.deepEqual(labels(five), ['Calm list (Recommended)', 'Bold board', 'Split view', 'Show me other directions']);
  assert.ok(closing(five).includes('Also offered, not listed: Quiet grid, Wide cards, Stop here; name one to choose it.'), closing(five));
});

test('at the ceiling: no more row and no drawing lines, the stop listed, the ceiling line closing the question', t => {
  const { picker, checkpoint } = pickerOf(directionRun(t), { attempt: 11 });
  assert.deepEqual(labels(picker), ['Calm list (Recommended)', 'Bold board', 'Split view', 'Stop here']);
  const last = closing(picker);
  assert.ok(last.endsWith(CEILING_LINE), last);
  assert.equal(last.includes(CLICKABLE_LINE) || last.includes(COMMENT_LINE), false);
  assert.deepEqual(checkpoint.directions.roles, { mark: 'choose-direction' });
});

test('a recommended stop and a recommended revise each take the last direction slot, the displaced direction named', t => {
  const stopping = pickerOf(directionRun(t, { sketches: { risks: [{ risk: 'The brief has no owner', tag: 'stop' }] } })).picker;
  assert.deepEqual(labels(stopping), ['Calm list', 'Bold board', 'Stop here (Recommended)', 'Show me other directions']);
  assert.ok(closing(stopping).includes('Also offered, not listed: Split view; name one to choose it.'), closing(stopping));

  const advised = pickerOf(directionRun(t, { sketches: { recommends: { option: 'comment-on-screen', reason: 'The list screen hides the shares' } } })).picker;
  assert.deepEqual(labels(advised), ['Calm list', 'Bold board', 'Comment on a screen (Recommended)', 'Show me other directions']);
  assert.ok(advised.options[2].note_question, 'a recommended revise of its own asks its note');
  assert.ok(closing(advised).includes('Split view'));
});

/**
 * The definition with a scope step and a scope check before the brainstorm, the
 * check skipped when the `approved` input is true, and a revise on the marking
 * gate back to the scope.
 */
const SCOPED = DEFINITION
  .replace('version: 1\n', 'version: 1\ninputs:\n  approved: {type: bool, required: false, default: false}\n')
  .replace('      stop-design: "Stop here"\n', '      back-to-scope: "The problem is wrong · correct the scope"\n      stop-design: "Stop here"\n')
  .replace('nodes:\n  alternatives:\n    uses: direct:alternatives\n    needs: []\n',
    'nodes:\n  scope:\n    uses: direct:scope\n    needs: []\n  scope-check:\n    type: gate\n    needs: [scope]\n    when: "!${inputs.approved}"\n    ask: "Is this the right problem?"\n    options:\n      approve-scope: continue\n      stop-scope: stop\n  alternatives:\n    uses: direct:alternatives\n    needs: [scope-check]\n')
  .replace('      comment-on-screen: {effect: revise, reruns: sketches, turn: comment}\n      stop-design: stop\n',
    '      comment-on-screen: {effect: revise, reruns: sketches, turn: comment}\n      back-to-scope: {effect: revise, reruns: scope}\n      stop-design: stop\n');

/** A run of `SCOPED` at the marking gate, three directions drawn, the scope check skipped by its input or approved. */
function scopedRun(t, { approved }) {
  const run = scratch(t, { type: 'product-design', name: '2026-12-15-directions' });
  const defs = path.join(run.root, 'defs');
  fs.mkdirSync(defs, { recursive: true });
  const definition = path.join(defs, 'acme.yml');
  assert.notEqual(SCOPED, DEFINITION);
  fs.writeFileSync(definition, SCOPED);
  fs.writeFileSync(path.join(defs, 'acme.md'), `${PROSE}\n## \`scope\`\n\nPropose it.\n`);
  freeze(run, { definition, inputs: { approved } });
  write(run, { nodes: { scope: { status: 'completed' } }, node_summaries: { scope: { summary: 'The scope.' } } });
  if (approved) write(run, { nodes: { 'scope-check': { status: 'skipped' } } });
  else write(run, { nodes: { 'scope-check': { status: 'completed' } }, node_summaries: { 'scope-check': { decisions: [{ option: 'approve-scope' }] } } });
  fs.mkdirSync(path.join(run.dir, 'analysis'), { recursive: true });
  const markdown = '# Directions\n\nThe directions, whole.\n';
  fs.writeFileSync(path.join(run.dir, ALTERNATIVES), markdown);
  const doc = areasDoc(3);
  doc.source.sha256 = createHash('sha256').update(markdown).digest('hex');
  fs.writeFileSync(path.join(run.dir, AREAS), `${JSON.stringify(doc, null, 2)}\n`);
  write(run, { nodes: { alternatives: { status: 'completed' } }, node_summaries: { alternatives: { summary: 'The directions are written.' } } });
  write(run, { nodes: { sketches: { status: 'completed' } }, node_summaries: { sketches: { summary: 'The directions are written as text.' } } });
  return run;
}

test('a revise back past a checkpoint this run skipped keeps a row on the rich picker, a direction named in its place; asked, it stays named', t => {
  const skipped = pickerOf(scopedRun(t, { approved: true })).picker;
  assert.ok(labels(skipped).includes('The problem is wrong · correct the scope'), JSON.stringify(labels(skipped)));
  assert.equal(labels(skipped).filter(label => ['Calm list', 'Bold board', 'Split view'].some(title => label.startsWith(title))).length, 2, JSON.stringify(labels(skipped)));
  assert.equal(labels(skipped).at(-1), 'Show me other directions');
  assert.ok(closing(skipped).includes('Also offered, not listed: Split view'), closing(skipped));
  assert.doesNotMatch(closing(skipped), /correct the scope/);
  assert.ok(skipped.options.find(option => option.id === 'back-to-scope').note_question, 'the revise asks its note');

  const asked = pickerOf(scopedRun(t, { approved: false })).picker;
  assert.ok(!labels(asked).includes('The problem is wrong · correct the scope'), JSON.stringify(labels(asked)));
  assert.match(closing(asked), /Also offered, not listed:[^\n]*The problem is wrong · correct the scope/);

  // The plain picker lists every row either way.
  const plain = pickerOf(scopedRun(t, { approved: false }), { picker: 'plain' }).picker;
  assert.ok(plain.options.some(option => option.id === 'back-to-scope'));
});

test('answer lines: a direction row writes its mark, the more and clickable rows their fixed notes through gate-revise, one typed line in words', t => {
  const run = directionRun(t, { count: 2 });
  const out = verb(['gate-brief', `--state=${run.state}`, `--node=${GATE}`, '--ask', '--picker=rich']);
  assert.equal(out.code, 0, out.stderr);
  const lines = out.stdout.slice(0, out.stdout.indexOf('\n\n')).split('\n');
  const line = start => lines.find(each => each.startsWith(start));
  assert.match(line('answer "Calm list (Recommended)":'), /write-state --next: .*"decisions": \[\{"option": "choose-direction", "mark": \{"version":"v002","direction":"calm"\}\}\]/);
  assert.match(line('answer "Make Bold board clickable":'), /gate-revise --option=make-clickable with the patch file holding \{"note":"Make Bold board clickable: direction bold"\}; no note is asked$/);
  assert.ok(line('answer "Show me other directions":').includes(`gate-revise --option=more-directions with the patch file holding ${JSON.stringify({ note: MORE_NOTE })}`));
  const typed = lines.filter(each => each.startsWith('answer typed:'));
  assert.equal(typed.length, 1);
  assert.doesNotMatch(typed[0], /"<[^>]*>"/, 'no quoted placeholder for the person\'s words');
  assert.match(typed[0], /remark: true/);
  assert.match(typed[0], /then ask again from the ask again: line, whose question says the remark is kept/);
  assert.match(typed[0], /gate-revise --option=comment-on-screen/);
  assert.ok(lines.every(each => !/workflow\.mjs/.test(each)));
});

test('plain: every direction, a clickable row for the one that moves, the stop and More details, the more row last; the form\'s values are the row ids', t => {
  const { picker } = pickerOf(directionRun(t), { picker: 'plain' });
  assert.equal(Object.hasOwn(picker.form.requestedSchema.properties.decision, 'default'), false, 'no direction is filled in for the person');
  assert.ok(picker.options.some(option => option.recommended && option.label.endsWith('(Recommended)')), 'the recommended one stays marked');
  assert.deepEqual(picker.options.map(option => option.id), [
    'choose-direction/calm', 'choose-direction/bold', 'choose-direction/split', 'make-clickable/bold', 'stop-design', 'more-details', 'more-directions',
  ]);
  assert.equal(picker.options[0].label, 'Calm list — Calm list as the whole screen. 1 screen. Why recommended: Fewest steps for a first visit. (Recommended)');
  const { oneOf } = picker.form.requestedSchema.properties.decision;
  assert.deepEqual(oneOf.map(each => each.const), ['', ...picker.options.map(option => option.id)], 'the form opens on the entry that decides nothing');
  assert.equal(new Set(oneOf.map(each => each.title)).size, oneOf.length, 'labels are unique');
  assert.ok(picker.question.includes(CLICKABLE_LINE) && picker.question.includes(COMMENT_LINE));
});

test('nothing drawn: no clickable or comment round, rows, lines or options, and the version null', t => {
  const { picker, checkpoint } = pickerOf(directionRun(t, { count: 1, drawn: false }));
  assert.deepEqual(labels(picker), ['Calm list (Recommended)', 'More details', 'Show me other directions']);
  assert.equal(checkpoint.directions.version, null);
  assert.deepEqual(checkpoint.directions.roles, { mark: 'choose-direction', more: 'more-directions' });
  assert.deepEqual(checkpoint.options.map(option => option.id).sort(), ['choose-direction', 'more-directions', 'stop-design']);
  assert.equal(closing(picker).includes(CLICKABLE_LINE) || closing(picker).includes(COMMENT_LINE), false);
  assert.deepEqual(picker.options[0].mark, { version: null, direction: 'calm' });
});

test('gate-brief-no-directions: a missing areas file, or one with no direction area, is refused in every form and asks nothing', t => {
  const plain = directionRun(t, { directions: false });
  for (const form of ['json', 'checkpoint', 'request', 'oneline', 'plain']) {
    const result = gateBrief({ state: plain.state, node: GATE, form });
    assert.equal(result.ok, false, form);
    assert.equal(result.errors[0].code, 'gate-brief-no-directions');
  }
  const { message } = gateBrief({ state: plain.state, node: GATE, form: 'json' }).errors[0];
  assert.match(message, /decision-areas-no-direction-area/);
  assert.match(message, /Run gate-revise --state=\S+ --node=direction-approval --option=more-directions first/);
  assert.ok(message.indexOf('gate-revise') < message.indexOf('area-brief'), 'the revise comes before the check');
  assert.match(message, /area-brief --node=alternatives --check before it completes\. That check answers only while alternatives runs/);

  // What it names works in that order: the check is refused at the gate and answers once the revise re-runs the step.
  const check = () => verb(['area-brief', `--state=${plain.state}`, '--node=alternatives', '--check']);
  assert.match(check().stderr, /^area-brief-not-running: /);
  const patch = path.join(plain.dir, '.state-patch.json');
  fs.writeFileSync(patch, JSON.stringify({ note: 'Write the direction area.' }));
  const revised = verb(['gate-revise', `--state=${plain.state}`, `--node=${GATE}`, '--option=more-directions', `--patch-file=${patch}`]);
  assert.equal(revised.code, 0, revised.stderr);
  write(plain, { nodes: { alternatives: { status: 'running' } } });
  assert.match(check().stderr, /^warning: decision-areas-no-direction-area:/);

  const missing = directionRun(t);
  fs.rmSync(path.join(missing.dir, AREAS));
  const out = verb(['gate-brief', `--state=${missing.state}`, `--node=${GATE}`, '--ask', '--picker=rich']);
  assert.notEqual(out.code, 0);
  assert.match(`${out.stdout}${out.stderr}`, /gate-brief-no-directions: decision-areas-missing/);
});

test('gate-brief-no-directions on a run frozen before its definition declared directions: the two ways on that work, never a revise the run lacks', t => {
  const run = scratch(t, { type: 'product-design', name: '2026-12-15-before-directions' });
  const defs = path.join(run.root, 'defs');
  fs.mkdirSync(defs, { recursive: true });
  const definition = path.join(defs, 'acme.yml');
  // As it was: the directions asked by a step before the gate, whose one revise re-runs that step.
  const before = DEFINITION
    .replace('  direction-approval:\n    type: gate\n    needs: [alternatives, sketches]', '  convergence:\n    uses: direct:convergence\n    needs: [alternatives, sketches]\n  direction-approval:\n    type: gate\n    needs: [convergence]')
    .replace(/ {6}choose-direction: \{[^]*? {6}stop-design: stop/, '      approve-direction: continue\n      revise-direction: {effect: revise, reruns: convergence}\n      stop-design: stop')
    .replace(/ {2}option_labels:[^]*?(?=nodes:)/, '');
  assert.match(before, /revise-direction/);
  fs.writeFileSync(definition, before);
  fs.writeFileSync(path.join(defs, 'acme.md'), `${PROSE}\n## \`convergence\`\n\nAsk them.\n`);
  freeze(run, { definition });
  for (const id of ['alternatives', 'sketches', 'convergence']) write(run, { nodes: { [id]: { status: 'completed' } }, node_summaries: { [id]: { summary: 'Done.' } } });
  fs.writeFileSync(definition, DEFINITION);

  const result = gateBrief({ state: run.state, node: GATE, form: 'json' });
  assert.equal(result.errors[0].code, 'gate-brief-no-directions');
  assert.ok(result.warnings.some(each => each.code === 'gate-brief-graph-drift'));
  const { message } = result.errors[0];
  assert.match(message, /finish the run on the plugin version that started it, or start a new run from its documents/);
  assert.doesNotMatch(message, /gate-revise|more-directions|revise-direction|area-brief/);
});

test('gate-brief-no-directions at the revise ceiling names no spent revise', t => {
  const run = directionRun(t, { directions: false });
  const doc = readState(run);
  doc.workflow.nodes[GATE].attempt = 11;
  const { message } = gateBrief({ state: run.state, node: GATE, form: 'json', doc }).errors[0];
  assert.match(message, /To go on, start a new run from its documents/);
  assert.doesNotMatch(message, /gate-revise|more-directions/);
});

/** The run's directions given other titles, by id. */
function retitled(run, titles) {
  const file = path.join(run.dir, AREAS);
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const each of doc.areas[0].alternatives) if (titles[each.id]) each.title = titles[each.id];
  fs.writeFileSync(file, JSON.stringify(doc));
  return run;
}

test('no two rows share a label: one title given twice, or another row\'s label as a title, is told apart by the direction\'s id', t => {
  const run = retitled(directionRun(t, { count: 5 }), { calm: 'Inbox', bold: 'inbox', split: 'Stop here', quiet: 'More details', wide: 'Make Quiet grid clickable' });
  for (const profile of ['rich', 'plain']) {
    const { picker } = pickerOf(run, { picker: profile });
    const shown = [...labels(picker), ...picker.directions.named.map(each => each.label)].map(label => label.toLowerCase());
    assert.equal(new Set(shown).size, shown.length, `${profile}: ${shown.join(' | ')}`);
  }
  const { picker } = pickerOf(run, { picker: 'plain' });
  const titles = Object.fromEntries(picker.options.filter(option => option.mark).map(option => [option.mark.direction, option.title]));
  assert.deepEqual(titles, {
    calm: 'Inbox (direction calm)', bold: 'inbox (direction bold)', split: 'Stop here (direction split)', quiet: 'More details (direction quiet)', wide: 'Make Quiet grid clickable',
  });
  assert.equal(picker.options.find(option => option.id === 'make-clickable/bold').revise_note, 'Make inbox clickable: direction bold', 'the note names the direction by its own title and id');
});

test('drawn as ASCII: no clickable row, line, option or role, and the comment round still offered', t => {
  const run = directionRun(t);
  const file = path.join(run.dir, MOCKUPS, 'versions', 'v002', 'manifest.json');
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), format: 'ascii' }));
  for (const profile of ['rich', 'plain']) {
    const { picker, checkpoint } = pickerOf(run, { picker: profile });
    assert.ok(!picker.options.some(option => /clickable/i.test(`${option.id} ${option.label}`)), profile);
    assert.equal(picker.question.includes(CLICKABLE_LINE), false);
    assert.ok(picker.question.includes(COMMENT_LINE));
    assert.deepEqual(checkpoint.directions.roles, { mark: 'choose-direction', more: 'more-directions', comment: 'comment-on-screen' });
    assert.ok(!checkpoint.options.some(option => option.id === 'make-clickable'));
  }
});

// Asked again after a drawing round. Each case below runs the round for real:
// the revise through gate-revise, the version it draws written as the studio
// writes it, and the steps it re-ran completed again.

const titleOf = new Map(TITLES);
const versionsOf = run => path.join(run.dir, MOCKUPS, 'versions');
const indexOf = run => JSON.parse(fs.readFileSync(path.join(versionsOf(run), 'index.json'), 'utf8'));

/**
 * Publish version `version` on `parent` with `ids` drawn, `changed` the slugs this turn drew, as the studio's index and manifest say it.
 * `screens` gives a direction screens of its own, `[slug, title]` pairs, in place of its one main screen.
 */
function publish(run, { version, parent = 'v002', ids, changed, clickable = null, screens = {} }) {
  const dir = path.join(versionsOf(run), version);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html>\n');
  if (clickable !== null) fs.writeFileSync(path.join(dir, 'prototype.html'), '<!doctype html>\n');
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({
    version,
    screens: ids.flatMap(id => (screens[id] ?? [[`${id}-main`, `${titleOf.get(id)} screen`]]).map(([slug, title]) => ({ slug, title, changed: changed.includes(slug) }))),
    areas: [{ id: 'direction', title: 'Direction', options: ids.map(id => ({ id, title: titleOf.get(id), screens: (screens[id] ?? [[`${id}-main`]]).map(([slug]) => slug) })) }],
  }));
  const index = indexOf(run);
  index.versions.push({ version, created: '2026-12-15T12:00:00Z', note: version, parent, changed, ...(clickable ? { clickable: { version: parent, area: 'direction', option: clickable } } : {}) });
  if (clickable === null) index.latest = version;
  fs.writeFileSync(path.join(versionsOf(run), 'index.json'), JSON.stringify(index));
}

/** One drawing round: the revise, what it draws, and the steps it re-ran closed with the words given. */
function round(run, option, { count = null, draw, said = {} }) {
  const patch = path.join(run.dir, '.state-patch.json');
  fs.writeFileSync(patch, JSON.stringify({ note: 'As asked.' }));
  const revised = verb(['gate-revise', `--state=${run.state}`, `--node=${GATE}`, `--option=${option}`, `--patch-file=${patch}`]);
  assert.equal(revised.code, 0, revised.stderr);
  if (count !== null) {
    const doc = areasDoc(count);
    doc.source.sha256 = createHash('sha256').update(fs.readFileSync(path.join(run.dir, ALTERNATIVES))).digest('hex');
    fs.writeFileSync(path.join(run.dir, AREAS), JSON.stringify(doc));
  }
  if (draw) publish(run, draw);
  for (const id of ['alternatives', 'sketches']) {
    if (readState(run).workflow.nodes[id].status === 'completed') continue;
    write(run, { nodes: { [id]: { status: 'completed' } }, node_summaries: { [id]: { summary: `The ${id} step ran again.`, ...said[id] } } });
  }
}

const done = picker => picker.question.split('\n')[0];
const reviewed = checkpoint => checkpoint.review.map(each => each.path);

test('asked again after a clickable round: the question says the page was made and where, lists it to review, and offers no second one', t => {
  const run = directionRun(t);
  round(run, 'make-clickable', { draw: { version: 'v003', ids: ['calm', 'bold', 'split'], changed: ['bold-main'], clickable: 'bold' }, said: { sketches: { summary: 'The board can be clicked through.' } } });
  const page = `${MOCKUPS}/versions/v003/prototype.html`;
  for (const picker of ['rich', 'plain']) {
    const { picker: asked, checkpoint } = pickerOf(run, { picker });
    assert.equal(done(asked), `Done: Bold board is now a page you can click through: open ${page}. Screen that differs from v002: Bold board screen.`, picker);
    assert.ok(asked.question.includes('Found: The board can be clicked through.'), 'what the drawing step found, never the brainstorm\'s words');
    assert.ok(asked.options.every(option => !option.id.startsWith('make-clickable/')), `${picker}: no second clickable page of the same direction`);
    assert.ok(asked.question.includes(CLICKABLE_OTHER_LINE) && !asked.question.includes(CLICKABLE_LINE));
    assert.deepEqual(reviewed(checkpoint).filter(file => file !== AREAS), [ALTERNATIVES, `${MOCKUPS}/versions/v002/index.html`, page], 'the pages by name, never the folder of every version');
  }
  const { request } = gateBrief({ state: run.state, node: GATE, form: 'request' });
  assert.ok(request.context.checkpoint.headline.includes(page));
  assert.ok(request.context.summary.includes(page), 'the one-line form says it too');
  assert.deepEqual(request.options.find(option => option.id === 'make-clickable').suggestions.map(each => each.label), ['Make Calm list clickable', 'Make Split view clickable']);
});

test('asked again after a clickable round: every screen that differs is named while the names fit, the rest counted past the budget', t => {
  const page = `${MOCKUPS}/versions/v003/prototype.html`;
  const four = [['bold-library', 'Library'], ['bold-queue', 'Reading Queue'], ['bold-add', 'Add a book'], ['bold-empty', 'Empty queue']];
  const run = directionRun(t);
  round(run, 'make-clickable', { draw: { version: 'v003', ids: ['calm', 'bold', 'split'], changed: four.map(([slug]) => slug), clickable: 'bold', screens: { bold: four } } });
  assert.equal(done(pickerOf(run).picker), `Done: Bold board is now a page you can click through: open ${page}. Screens that differ from v002: Library, Reading Queue, Add a book and Empty queue.`);

  const long = Array.from({ length: 8 }, (_, at) => [`bold-step-${at + 1}`, `Checkout step ${at + 1} with its summary`]);
  const crowded = directionRun(t);
  round(crowded, 'make-clickable', { draw: { version: 'v003', ids: ['calm', 'bold', 'split'], changed: long.map(([slug]) => slug), clickable: 'bold', screens: { bold: long } } });
  const listed = done(pickerOf(crowded).picker).split('Screens that differ from v002: ')[1].replace(/\.$/, '');
  assert.match(listed, /^Checkout step 1 with its summary, .* and \d+ more$/, listed);
  assert.ok(listed.length <= 120, `${listed.length}: ${listed}`);
  const named = listed.split(', ').length;
  assert.equal(Number(listed.match(/and (\d+) more$/)[1]), 8 - named, 'the names given and the count make up every screen');
});

test('asked again after a clickable round that changed no screen: the question names none, as the gallery marks none', t => {
  const run = directionRun(t);
  round(run, 'make-clickable', { draw: { version: 'v003', ids: ['calm', 'bold', 'split'], changed: [], clickable: 'bold' } });
  assert.equal(done(pickerOf(run).picker), `Done: Bold board is now a page you can click through: open ${MOCKUPS}/versions/v003/prototype.html.`);
});

test('every drawn direction says how many screens it has, however long its line runs', t => {
  const run = directionRun(t);
  const file = path.join(run.dir, AREAS);
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  doc.areas[0].recommendation.reason = `Fewest steps${' and nothing to learn'.repeat(20)}`;
  for (const each of doc.areas[0].alternatives) each.description = 'It folds every other detail away under the row it belongs to. '.repeat(8).trim();
  fs.writeFileSync(file, JSON.stringify(doc));
  const rows = pickerOf(run).picker.options.filter(option => option.mark);
  assert.equal(rows.length, 3);
  for (const row of rows) {
    assert.match(row.description, / 1 screen\.( Why recommended: |$)/, row.id);
    assert.ok(row.description.length <= 300, `${row.id}: ${row.description.length}`);
  }
  const plain = pickerOf(run, { picker: 'plain' }).picker.options.filter(option => option.id.startsWith('choose-direction/'));
  assert.equal(plain.length, 3);
  for (const row of plain) assert.match(row.label, /\. 1 screen\.( Why recommended: |$| \(Recommended\)$)/, row.id);
});

test('every direction clickable: the round is no option, row, role or line any more', t => {
  const run = directionRun(t, { count: 1 });
  round(run, 'make-clickable', { draw: { version: 'v003', ids: ['calm'], changed: ['calm-main'], clickable: 'calm' } });
  const { picker, checkpoint } = pickerOf(run);
  assert.equal(Object.hasOwn(checkpoint.directions.roles, 'clickable'), false);
  assert.ok(checkpoint.options.every(option => option.id !== 'make-clickable'));
  assert.doesNotMatch(picker.question, /can be made clickable/);
});

test('asked again after a comment: the screens drawn again are named, and a remark after it changes nothing', t => {
  const run = directionRun(t);
  round(run, 'comment-on-screen', { draw: { version: 'v003', ids: ['calm', 'bold', 'split'], changed: ['calm-main'] } });
  const wanted = 'Done: Drawn again for your comment: Calm list screen in Calm list.';
  assert.equal(done(pickerOf(run).picker), wanted);
  write(run, { node_summaries: { [GATE]: { decisions: [{ decision: 'Keep it calm', remark: true, by: 'operator' }] } } });
  assert.equal(done(pickerOf(run).picker), wanted);
});

test('asked again after more directions: the new ones named and listed right after the recommended one, with the screen a comment had drawn again', t => {
  const run = directionRun(t);
  // One typed answer split in two rounds: the person saw no question between them.
  round(run, 'comment-on-screen', { draw: { version: 'v003', ids: ['calm', 'bold', 'split'], changed: ['bold-main'] } });
  round(run, 'more-directions', {
    count: 5,
    draw: { version: 'v004', parent: 'v003', ids: ['calm', 'bold', 'split', 'quiet', 'wide'], changed: ['quiet-main', 'wide-main'] },
    said: { alternatives: { summary: 'Two directions were added and the earlier three kept as they were.' } },
  });
  const { picker, checkpoint } = pickerOf(run);
  assert.equal(done(picker), 'Done: 2 new directions join the list: Quiet grid and Wide cards. Drawn again for your comment: Bold board screen in Bold board.');
  assert.doesNotMatch(picker.question, /kept as they were/);
  assert.deepEqual(labels(picker), ['Calm list (Recommended)', 'Quiet grid', 'Wide cards', 'Show me other directions']);
  assert.ok(closing(picker).includes('Also offered, not listed: Bold board, Split view, Stop here'));
  assert.deepEqual(checkpoint.directions.list.map(each => each.id), ['calm', 'quiet', 'wide', 'bold', 'split'], 'a driver reads the same order');
  const plain = pickerOf(run, { picker: 'plain' }).picker;
  assert.deepEqual(plain.options.filter(option => option.mark).map(option => option.mark.direction), ['calm', 'quiet', 'wide', 'bold', 'split']);
});

test('a round of more directions whose note also commented on a screen says both', t => {
  const run = directionRun(t);
  round(run, 'more-directions', { count: 4, draw: { version: 'v003', ids: ['calm', 'bold', 'split', 'quiet'], changed: ['quiet-main', 'calm-main'] } });
  assert.equal(done(pickerOf(run).picker), 'Done: A new direction joins the list: Quiet grid. Drawn again for your comment: Calm list screen in Calm list.');
});

test('more directions with nothing drawn: the new ones at the end of the file are listed right after the recommended one', t => {
  const run = directionRun(t, { drawn: false });
  round(run, 'more-directions', { count: 5, said: { alternatives: { headline: 'Two more directions are written.' } } });
  const { picker } = pickerOf(run);
  assert.equal(done(picker), 'Done: Two more directions are written.', 'with no version to read, the step\'s own words stand');
  assert.deepEqual(labels(picker), ['Calm list (Recommended)', 'Wide cards', 'Quiet grid', 'Show me other directions']);
});

test('the recommended direction says what it is and why on every picker, the reason whole when the line runs long', t => {
  const run = directionRun(t);
  const file = path.join(run.dir, AREAS);
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  doc.areas[0].alternatives[0].description = `One list, read top to bottom. ${'It folds every other detail away under the row it belongs to. '.repeat(6)}`;
  fs.writeFileSync(file, JSON.stringify(doc));
  const rich = pickerOf(run).picker.options[0].description;
  assert.ok(rich.startsWith('One list, read top to bottom. It folds'), rich);
  assert.ok(rich.endsWith('under the row it belongs to. 1 screen. Why recommended: Fewest steps for a first visit.'), rich);
  assert.ok(rich.length <= 300);
  const plain = pickerOf(run, { picker: 'plain' }).picker.options[0];
  assert.ok(plain.label.endsWith('Why recommended: Fewest steps for a first visit. (Recommended)'), plain.label);
  assert.ok(plain.label.startsWith('Calm list — One list, read top to bottom.'));
});

test('the question is headed by the gate\'s own title, never the step before it', t => {
  const run = directionRun(t);
  const { picker, panel } = pickerOf(run, { picker: 'plain' });
  assert.equal(picker.header, 'Choose the direction');
  assert.equal(picker.form.requestedSchema.properties.decision.title, 'Choose the direction');
  assert.match(panel.glance[0], /· Choose the direction$/);
});

test('asked again after a remark: the question says it was kept, quotes it when short and says where it goes, on both profiles and in the printed call', t => {
  const run = directionRun(t);
  const ask = 'Which direction should the brief build on?';
  for (const picker of ['rich', 'plain']) assert.doesNotMatch(pickerOf(run, { picker }).picker.question, /remark/i, 'no line before any remark');
  write(run, { node_summaries: { [GATE]: { decisions: [{ decision: 'Keep it calm, no badges', remark: true }] } } });
  const line = 'Your remark is kept: “Keep it calm, no badges”. It goes into the brief with the direction you choose.';
  const rich = pickerOf(run).picker.question;
  assert.ok(closing({ question: rich }).startsWith(`${line} ${ask}`), rich);
  const plain = pickerOf(run, { picker: 'plain' }).picker.question.split('\n');
  assert.equal(plain[plain.indexOf(ask) - 1], line);
  for (const form of ['rich', 'plain']) {
    const out = verb(['gate-brief', `--state=${run.state}`, `--node=${GATE}`, '--ask', `--picker=${form}`]);
    assert.equal(out.code, 0, out.stderr);
    assert.ok(out.stdout.includes('Your remark is kept: “Keep it calm, no badges”.'), form);
  }
  const { request } = gateBrief({ state: run.state, node: GATE, form: 'request' });
  assert.doesNotMatch(request.question, /remark is kept/, 'a driver is not asked again in session');
});

test('the kept line: a long remark is not quoted; several are counted with the latest quoted when short', () => {
  assert.equal(remarkLine([]), '');
  assert.equal(remarkLine([' ', '']), '');
  assert.equal(remarkLine(['x'.repeat(81)]), 'Your remark is kept. It goes into the brief with the direction you choose.');
  assert.equal(remarkLine(['Keep it calm', 'Say "next" plainly']), 'Your 2 remarks are kept, the latest “Say \'next\' plainly”. They go into the brief with the direction you choose.');
  assert.equal(remarkLine(['Keep it calm', 'x'.repeat(81)]), 'Your 2 remarks are kept. They go into the brief with the direction you choose.');
});

test('over a point to settle first the question says why no direction is recommended, and no row argues for one', t => {
  const run = directionRun(t, { sketches: { risks: [{ risk: "The screens show another customer's data", tag: 'open', holds: 'now', why: 'data' }] } });
  for (const form of ['rich', 'plain']) {
    const { picker } = pickerOf(run, { picker: form });
    assert.ok(picker.question.includes("No option is recommended: A point to settle first is still open: The screens show another customer's data.\nWhich direction should the brief build on?"), picker.question);
    assert.doesNotMatch(JSON.stringify(picker.options), /Why recommended|\(Recommended\)|Leaves open/);
  }
});

test('a direction whose point can wait until the next step says so on every row, and gives it up before its own words', t => {
  const LEAVES = 'Leaves open 1 point to settle before the next step.';
  const run = directionRun(t, { sketches: { risks: [{ risk: 'Nobody saw them on a phone', tag: 'open', holds: 'next', why: 'not-seen' }] } });
  const { picker } = pickerOf(run);
  assert.equal(picker.options[0].description, `Calm list as the whole screen. 1 screen. ${LEAVES} Why recommended: Fewest steps for a first visit.`);
  assert.equal(picker.options[1].description, `Bold board as the whole screen. 1 screen. ${LEAVES}`);
  for (const row of pickerOf(run, { picker: 'plain' }).picker.options.filter(option => option.mark)) assert.ok(row.label.includes(LEAVES), row.label);
  assert.doesNotMatch(picker.question, /No option is recommended/);
  const file = path.join(run.dir, AREAS);
  const areas = JSON.parse(fs.readFileSync(file, 'utf8'));
  areas.areas[0].recommendation.reason = `Fewest steps for a first visit${', and for each one after it'.repeat(5)}`;
  areas.areas[0].alternatives[0].description = 'Calm list as the whole screen, one entry a line, with the next thing to do always on top.';
  fs.writeFileSync(file, `${JSON.stringify(areas, null, 2)}\n`);
  const [first] = pickerOf(run).picker.options;
  assert.ok(first.description.endsWith(`${areas.areas[0].recommendation.reason}.`), first.description);
  assert.doesNotMatch(first.description, /Leaves open/);
});
