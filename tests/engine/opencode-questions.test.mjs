import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

import { ENGINE, ENGINE_DIR, FIXTURES, delegating, freeze, opencodeEngine, readState, opencodeRoot, reach, run as runScript, scratch, write as writeState } from '../helpers.mjs';
import { shellPath } from '../../plugins/maister/lib/shell-path.mjs';

// opencode's question tool, `question`, takes `{questions: [{header,
// question, options: [{label, description}], multiple}]}`: no question id, no
// count limit on questions or options, a typed answer offered on every
// question, and a multi-select asked whole. On an opencode build every
// builder of an in-session call prints that shape from the plain profile's
// fields, the recommended option first and marked, More details still an
// option, and writes beside the record a label map that is an array in call
// order, `[{id, labels: {<label>: <option id>}}]`, which the outcome hook
// reads by position. Every test runs the built opencode tree, whose stamp is
// opencode's; nothing here sets a host variable.

const DEVELOPMENT = path.join(ENGINE_DIR, 'workflows/development.yml');
const PRODUCT_DESIGN = path.join(ENGINE_DIR, 'workflows/product-design.yml');
const AREAS = path.join(FIXTURES, 'decision-areas');

const RECORD = '.ask.json';
const LABELS = '.ask.labels.json';
const NOTE = '.ask.result.json';
const USED = '.ask.result.used.json';

/** A module of the built opencode tree, loaded by its path. */
const opencodeModule = relative => import(pathToFileURL(path.join(opencodeRoot(), relative)).href);
const engineLib = name => opencodeModule(`skills/workflow-engine/scripts/lib/${name}`);

const write = (run, patch) => writeState(run, delegating(patch));
const opencode = (args, stdin) => runScript(opencodeEngine(), args, stdin);
const lf = text => text.replace(/\r\n/g, '\n');
const readJson = (dir, name) => JSON.parse(lf(fs.readFileSync(path.join(dir, name), 'utf8')));

/**
 * A printed opencode question: the lines above the call, up to the first
 * blank line, then the call, then whatever is printed after it (a typed
 * question under its own line). The whole of the call parses as JSON.
 */
function printed(result) {
  assert.equal(result.code, 0, result.stderr);
  const text = lf(result.stdout);
  const blank = text.indexOf('\n\n');
  const lines = text.slice(0, blank).split('\n');
  const rest = text.slice(blank + 2);
  const end = rest.indexOf('\n}\n') + 3;
  const json = rest.slice(0, end);
  return { lines, call: JSON.parse(json), json, after: rest.slice(end).replace(/^\n/, '') };
}

/** The call's shape: the question tool's arguments and nothing else, each option a label and a description, no Other. */
function opencodeShape(call) {
  assert.deepEqual(Object.keys(call), ['questions'], 'the call is the question tool\'s arguments and nothing else');
  assert.ok(call.questions.length >= 1);
  for (const question of call.questions) {
    assert.deepEqual(Object.keys(question), ['header', 'question', 'options', 'multiple']);
    assert.equal(typeof question.multiple, 'boolean');
    assert.ok([...question.header].length <= 12, `header "${question.header}"`);
    for (const option of question.options) {
      assert.deepEqual(Object.keys(option), ['label', 'description']);
      assert.ok(option.label.trim() !== '' && option.description.trim() !== '');
      assert.doesNotMatch(option.label, /^(Other|None of the above)\b/);
      assert.ok(!option.label.includes(' — '), 'the consequence is the description, never the label');
    }
  }
}

/** A development run waiting at the specification gate, its spec carrying two open risks. */
function atSpecGate(t) {
  const run = scratch(t);
  const graph = freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Tag the notes' } });
  const nodes = {};
  for (const node of graph.nodes) {
    if (node.id === SPEC_GATE) break;
    nodes[node.id] = { status: 'completed' };
  }
  write(run, {
    nodes,
    node_summaries: {
      specification: {
        summary: 'The spec is written.',
        risks: [
          { risk: 'Tags are assumed lowercase', tag: 'open', change: 'Fold tag case on input' },
          { risk: 'No migration is assumed', tag: 'open', change: 'Backfill old notes' },
        ],
      },
      'spec-audit': { summary: 'The audit passes the spec.', recommends: { option: 'continue-to-planning', reason: 'The audit left nothing that blocks a plan' } },
    },
  });
  return run;
}

/** A development run whose verification-options node is running, so it may ask its own set. */
function asking(t) {
  const run = scratch(t);
  const graph = freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Tag the notes' } });
  const nodes = {};
  for (const node of graph.nodes) {
    if (node.id === 'verification-options') break;
    nodes[node.id] = { status: 'completed' };
  }
  write(run, { nodes });
  write(run, { nodes: { 'verification-options': { status: 'running' } } });
  return run;
}

const SPEC_GATE = 'specification-approval';
const gateAsk = (run, ...flags) => opencode(['gate-brief', `--state=${run.state}`, `--node=${SPEC_GATE}`, '--ask', ...flags]);

/** The set, written to the patch file and asked through `gate-brief --ask --patch-file`. */
function askSet(run, set) {
  const file = path.join(run.dir, '.state-patch.json');
  fs.writeFileSync(file, JSON.stringify(set));
  return opencode(['gate-brief', `--state=${run.state}`, '--node=verification-options', '--ask', `--patch-file=${file}`]);
}

// ---------------------------------------------------------------------------
// the gate
// ---------------------------------------------------------------------------

test('gate: one question of the plain profile\'s options, the recommended first and marked, each title split into label and description, More details still an option, no Other', async t => {
  const { QUESTION_LINE } = await engineLib('ask-record.mjs');
  const run = atSpecGate(t);
  const { lines, call, json } = printed(gateAsk(run));
  assert.equal(lines[0], QUESTION_LINE.opencode);
  opencodeShape(call);
  assert.equal(call.questions.length, 1);
  const [question] = call.questions;
  assert.equal(question.multiple, false);
  assert.deepEqual(question.options.map(option => option.label), ['Continue to the implementation plan (Recommended)', 'Revise the specification', 'Stop here', 'More details']);
  assert.equal(question.options[1].description, 'Sends the specification back with your note, then asks you again.', 'the part after the dash is the description');
  assert.equal(question.options[2].description, 'Keeps everything written so far', 'its first letter raised');
  assert.match(question.options[3].description, /full brief/, 'More details says what it shows');
  assert.match(question.question.split('\n').at(-1), /^Approve specification\?$/, 'the ask closes the glance');
  // One answer line an option, More details never recorded, then a typed answer.
  assert.match(lines.find(line => line.startsWith('answer "Continue to the implementation plan (Recommended)":')), /write-state --next: .*"option": "continue-to-planning"/);
  assert.match(lines.find(line => line.startsWith('answer "Revise the specification":')), /--ask --note=revise-specification$/);
  assert.match(lines.find(line => line.startsWith('answer "More details":')), /never recorded — write out what gate-brief .* --details prints/);
  assert.match(lines.find(line => line.startsWith('answer typed:')), /"details" is More details.*dismissed, empty or Unanswered, nobody answered: ask again$/);
  assert.equal(lf(fs.readFileSync(path.join(run.dir, RECORD), 'utf8')), json, 'the record is the call alone');

  // A builder of its own: a title with no dash keeps the title as both; the option count is never capped.
  const { opencodeGateForm } = await engineLib('checkpoint.mjs');
  const form = opencodeGateForm({
    question: 'Released.\nClose the run?',
    header: 'Release candidate approval',
    options: [
      { id: 'close', label: 'Close — ends the run here (Recommended)', recommended: true },
      { id: 'tag', label: 'Tag it — creates the release tag', recommended: false },
      { id: 'redo', label: 'Redo the notes — re-runs the notes with your note', recommended: false, note: true },
      { id: 'halt', label: 'Halt', recommended: false },
      { id: 'publish', label: 'Publish — sends it out', recommended: false },
      { id: 'more-details', label: 'More details', recommended: false, details: true },
    ],
  });
  opencodeShape(form.call);
  const [six] = form.call.questions;
  assert.equal(six.header, 'Release');
  assert.deepEqual(six.options.slice(0, 5), [
    { label: 'Close (Recommended)', description: 'Ends the run here' },
    { label: 'Tag it', description: 'Creates the release tag' },
    { label: 'Redo the notes', description: 'Re-runs the notes with your note' },
    { label: 'Halt', description: 'Halt' },
    { label: 'Publish', description: 'Sends it out' },
  ]);
  assert.equal(six.options.length, 6, 'every option is listed');
  assert.deepEqual(form.labels, [{ id: 'decision', labels: { Close: 'close', 'Tag it': 'tag', 'Redo the notes': 'redo', Halt: 'halt', Publish: 'publish', 'More details': 'more-details' } }]);
});

// ---------------------------------------------------------------------------
// the label map
// ---------------------------------------------------------------------------

test('label map: an array in call order with no split arm; recordAsk writes the map, then retires the note, then writes the record', async t => {
  const { ASK_LABELS, ASK_RECORD, ASK_RESULT, ASK_RESULT_USED, recordAsk } = await engineLib('ask-record.mjs');
  const run = atSpecGate(t);
  printed(gateAsk(run));
  const map = readJson(run.dir, LABELS);
  assert.deepEqual(map, [{
    id: 'decision',
    labels: {
      'Continue to the implementation plan': 'continue-to-planning',
      'Revise the specification': 'revise-specification',
      'Stop here': 'stop-development',
      'More details': 'more-details',
    },
  }]);
  // No `{question, option}` value: every label maps to an option id.
  for (const entry of map) for (const value of Object.values(entry.labels)) assert.equal(typeof value, 'string');

  // The order of the writes, each through a temporary file and a rename.
  const dir = scratch(t).dir;
  fs.writeFileSync(path.join(dir, ASK_RESULT), '{"outcome":"person","questions":["decision"],"answers":"stop"}\n');
  const renames = [];
  const original = fs.renameSync;
  fs.renameSync = (from, to) => {
    original(from, to);
    renames.push(path.basename(String(to)));
  };
  const labels = [{ id: 'decision', labels: { Go: 'go' } }];
  const call = { questions: [{ header: 'Go', question: 'Go?', options: [{ label: 'Go', description: 'Goes.' }], multiple: false }] };
  try {
    recordAsk({ runDir: dir, call, host: 'opencode', labels });
  } finally {
    fs.renameSync = original;
  }
  assert.deepEqual(renames, [ASK_LABELS, ASK_RESULT_USED, ASK_RECORD], 'the map, then the note retired, then the record');
  assert.deepEqual(readJson(dir, ASK_LABELS), labels);
  // A record with no labels leaves an empty array, never the previous question's map.
  recordAsk({ runDir: dir, call, host: 'opencode' });
  assert.deepEqual(readJson(dir, ASK_LABELS), []);
});

// ---------------------------------------------------------------------------
// the in-node set
// ---------------------------------------------------------------------------

test('set: a multi-select is one question with multiple: true, never split nor refused for its size; the free-text property comes after the call as the typed line', async t => {
  const { QUESTION_LINE, TYPED_LINE } = await engineLib('ask-record.mjs');
  const run = asking(t);
  const set = {
    questions: [
      { id: 'scope', header: 'Scope', question: 'Keep the export?', options: [{ id: 'keep', label: 'Keep it', description: 'Stays in scope.' }, { id: 'drop', label: 'Drop it', description: 'Leaves scope.', recommended: true }] },
      {
        id: 'follow-ups',
        header: 'Follow-up candidates',
        question: 'Which follow-ups should be filed?',
        multi_select: true,
        options: ['alpha', 'beta', 'gamma', 'delta', 'epsilon'].map(each => ({ id: each, label: `File ${each}`, description: `Opens a follow-up for ${each}.` })),
      },
    ],
  };
  const { lines, call, after } = printed(askSet(run, set));
  assert.deepEqual(lines, [QUESTION_LINE.opencode]);
  opencodeShape(call);
  assert.equal(call.questions.length, 2, 'two questions, the multi-select whole');
  const [scope, follow] = call.questions;
  assert.equal(scope.multiple, false);
  assert.deepEqual(scope.options.map(option => option.label), ['Drop it (Recommended)', 'Keep it']);
  assert.equal(follow.multiple, true);
  assert.equal(follow.header, 'Follow ups');
  assert.deepEqual(follow.options.map(option => option.label), ['File alpha', 'File beta', 'File gamma', 'File delta', 'File epsilon']);
  assert.deepEqual(readJson(run.dir, LABELS), [
    { id: 'scope', labels: { 'Drop it': 'drop', 'Keep it': 'keep' } },
    { id: 'follow-ups', labels: { 'File alpha': 'alpha', 'File beta': 'beta', 'File gamma': 'gamma', 'File delta': 'delta', 'File epsilon': 'epsilon' } },
  ]);
  assert.equal(after, `${TYPED_LINE.property}\n`, 'the free-text property is asked as typed text after the call');
  assert.equal(fs.existsSync(path.join(run.dir, '.state-patch.json')), false, 'the set has become the call');
});

// ---------------------------------------------------------------------------
// the decision area
// ---------------------------------------------------------------------------

/** A product-design run frozen and walked to its convergence node, the valid areas fixture in place. */
function atConvergence(t) {
  const run = scratch(t, { type: 'product-design', name: '2026-12-05-product-design-areas' });
  freeze(run, { definition: PRODUCT_DESIGN, inputs: { task_description: 'Share a calendar with guests.' } });
  reach(run, { nodes: { alternatives: { status: 'completed' }, convergence: { status: 'running' } } });
  const doc = JSON.parse(fs.readFileSync(path.join(AREAS, 'valid.json'), 'utf8'));
  const declared = 'analysis/decision-areas.json';
  const markdown = 'analysis/alternatives.md';
  doc.source.path = markdown;
  fs.mkdirSync(path.join(run.dir, 'analysis'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, declared), `${JSON.stringify(doc, null, 2)}\n`);
  fs.copyFileSync(path.join(AREAS, 'source.md'), path.join(run.dir, markdown));
  return run;
}

test('area: every alternative listed, the recommended first, "Investigate first" and More details as options; its check comes after the call as the typed line', async t => {
  const { QUESTION_LINE, TYPED_LINE } = await engineLib('ask-record.mjs');
  const run = atConvergence(t);
  const { lines, call, after } = printed(opencode(['area-brief', `--state=${run.state}`, '--node=convergence', '--area=sharing-screen', '--ask']));
  assert.deepEqual(lines, [QUESTION_LINE.opencode]);
  opencodeShape(call);
  const [question] = call.questions;
  assert.equal(question.multiple, false);
  assert.deepEqual(question.options.map(option => option.label), ['Inline toggle (Recommended)', 'Share dialog', 'Settings page', 'Investigate first', 'More details']);
  assert.ok(question.options.every(option => option.description !== option.label), 'each option carries a description of its own');
  const [map] = readJson(run.dir, LABELS);
  assert.equal(map.id, 'decision');
  assert.equal(map.labels['Inline toggle'], 'inline-toggle');
  assert.equal(map.labels['Investigate first'], 'investigate-first');
  const [checkLine, ...check] = after.split('\n');
  assert.equal(checkLine, TYPED_LINE.check);
  assert.match(check.join('\n'), /^What should be checked .*\?\n$/);
});

// ---------------------------------------------------------------------------
// the brief
// ---------------------------------------------------------------------------

test('brief: a due gate prints the opencode question line, the answers, ask again with --ask and the call last; an asking step prints the opencode ask with line', async t => {
  const { QUESTION_LINE } = await engineLib('ask-record.mjs');
  const { FOLDED_QUESTION } = await engineLib('node-brief.mjs');
  assert.equal(FOLDED_QUESTION.opencode, true);
  const run = atSpecGate(t);
  const brief = opencode(['node-brief', `--state=${run.state}`, `--node=${SPEC_GATE}`]);
  assert.equal(brief.code, 0, brief.stderr);
  const text = lf(brief.stdout);
  const all = text.split('\n');
  assert.ok(all.includes(QUESTION_LINE.opencode), 'the opencode question line');
  assert.ok(all.some(line => line.startsWith('answer typed:')), 'what a typed answer means');
  const again = all.find(line => line.startsWith('ask again: '));
  assert.equal(again, `ask again: gate-brief --state=${shellPath(run.state)} --node=${SPEC_GATE} --ask`);
  const block = JSON.parse(text.slice(text.lastIndexOf('\n{\n') + 1));
  opencodeShape(block);
  assert.equal(lf(fs.readFileSync(path.join(run.dir, RECORD), 'utf8')), `${JSON.stringify(block, null, 2)}\n`);
  assert.equal(readJson(run.dir, LABELS)[0].id, 'decision');

  // Printing the question again retires the note an earlier answer left.
  fs.writeFileSync(path.join(run.dir, NOTE), '{"outcome":"person","questions":["decision"],"answers":"stop-development"}\n');
  printed(opencode(again.slice('ask again: '.length).split(' ')));
  assert.equal(fs.existsSync(path.join(run.dir, NOTE)), false);
  assert.equal(readJson(run.dir, USED).answers, 'stop-development');

  const asks = scratch(t, { name: '2026-12-05-asks' });
  freeze(asks, { definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } });
  const askWith = engine => lf(runScript(engine, ['node-brief', `--state=${asks.state}`, '--node=gap-analysis']).stdout).split('\n').find(line => line.startsWith('ask with: '));
  const line = askWith(opencodeEngine());
  assert.ok(line, 'the opencode tree prints the ask-with line');
  assert.match(line, / gate-brief --state=\S+ --node=gap-analysis --ask --patch-file=\S+ and pass the question tool call it prints whole, as printed — never compose the call yourself$/);
  assert.doesNotMatch(line, /request_user_input|requestedSchema|three questions/);
  assert.equal(askWith(ENGINE), undefined, 'the source tree prints none');
});

// ---------------------------------------------------------------------------
// a marking gate: the direction form
// ---------------------------------------------------------------------------

// A gate whose continue takes a mark lists its directions in place of the bare
// continue, "Show me other directions" in the last row while revises are left.
// The run is frozen from a small definition of its own; every direction is
// made up.

const DIRECTION_GATE = 'direction-approval';
const DIRECTION_ALTERNATIVES = 'analysis/alternatives.md';
const DIRECTION_AREAS = 'analysis/decision-areas.json';
const DIRECTION_MOCKUPS = 'analysis/mockups';

const DIRECTION_DEFINITION = `name: acme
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
      artifacts: {alternatives: ${DIRECTION_ALTERNATIVES}, decision_areas: ${DIRECTION_AREAS}}
  sketches:
    uses: direct:sketches
    needs: [alternatives]
    outputs:
      artifacts: {mockups: ${DIRECTION_MOCKUPS}}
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
const DIRECTION_PROSE = '# Acme\n\n## `alternatives`\n\nWrite the areas.\n\n## `sketches`\n\nDraw them.\n\n## `brief`\n\nWrite it.\n';

const DIRECTION_TITLES = [['calm', 'Calm list'], ['bold', 'Bold board'], ['split', 'Split view'], ['quiet', 'Quiet grid'], ['wide', 'Wide cards']];

/** The areas file: `count` directions, Calm list recommended, Bold board the one that moves. */
function areasDoc(count, { directions = true } = {}) {
  const alternative = ([id, title]) => ({
    id, title, description: `${title} as the whole screen.`, pros: ['Reads at a glance'], cons: ['Less on screen'], key_pro: 'Reads at a glance', key_con: 'Less on screen',
    ...(directions && id === 'bold' ? { moves: true } : {}),
  });
  return {
    version: 1,
    source: { path: DIRECTION_ALTERNATIVES, sha256: '' },
    areas: [{
      id: 'direction', area: 'Direction', question: 'Which whole direction should the screens take?', why: 'Every later rule follows from it.',
      ...(directions ? { directions: true } : {}),
      recommendation: { alternative: 'calm', reason: 'Fewest steps for a first visit' },
      alternatives: DIRECTION_TITLES.slice(0, count).map(alternative),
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
  fs.writeFileSync(definition, DIRECTION_DEFINITION);
  fs.writeFileSync(path.join(defs, 'acme.md'), DIRECTION_PROSE);
  freeze(run, { definition });
  fs.mkdirSync(path.join(run.dir, 'analysis'), { recursive: true });
  const markdown = '# Directions\n\nThe directions, whole.\n';
  fs.writeFileSync(path.join(run.dir, DIRECTION_ALTERNATIVES), markdown);
  const doc = areasDoc(count, { directions });
  doc.source.sha256 = createHash('sha256').update(markdown).digest('hex');
  fs.writeFileSync(path.join(run.dir, DIRECTION_AREAS), `${JSON.stringify(doc, null, 2)}\n`);
  if (drawn) {
    const versions = path.join(run.dir, DIRECTION_MOCKUPS, 'versions');
    fs.mkdirSync(path.join(versions, 'v002'), { recursive: true });
    fs.writeFileSync(path.join(versions, 'index.json'), JSON.stringify({ latest: 'v002', versions: [{ version: 'v002', created: '2026-12-15T11:00:00Z', note: 'first', parent: null, changed: [] }] }));
    fs.writeFileSync(path.join(versions, 'v002', 'index.html'), '<!doctype html>\n');
    const listed = DIRECTION_TITLES.slice(0, count);
    fs.writeFileSync(path.join(versions, 'v002', 'manifest.json'), JSON.stringify({
      version: 'v002',
      screens: listed.map(([id, title]) => ({ slug: `${id}-main`, title, changed: true })),
      areas: [{ id: 'direction', title: 'Direction', options: listed.map(([id, title]) => ({ id, title, screens: [`${id}-main`] })) }],
    }));
  }
  writeState(run, { nodes: { alternatives: { status: 'completed' } }, node_summaries: { alternatives: { summary: 'The directions are written.' } } });
  writeState(run, { nodes: { sketches: { status: 'completed' } }, node_summaries: { sketches: { summary: 'The directions are drawn.', ...sketches } } });
  return run;
}

/** The direction gate's picker on this host's tree, in process; `attempt` past ten puts it at its ceiling. */
async function directionPicker(run, { attempt = null } = {}) {
  const { gateBrief } = await engineLib('gate-brief.mjs');
  const doc = readState(run);
  if (attempt !== null) doc.workflow.nodes[DIRECTION_GATE].attempt = attempt;
  const result = gateBrief({ state: run.state, node: DIRECTION_GATE, form: 'json', picker: 'plain', doc });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  return result.picker;
}

test('direction gate: every row in the plain order with its description, More details an option, Show me other directions last; none at the ceiling', async t => {
  const { opencodeAnswerLines } = await engineLib('checkpoint.mjs');
  const picker = await directionPicker(directionRun(t));
  const [question] = picker.form.questions;
  assert.deepEqual(question.options.map(option => option.label), ['Calm list (Recommended)', 'Bold board', 'Split view', 'Make Bold board clickable', 'Stop here', 'More details', 'Show me other directions']);
  assert.ok(question.options.every(option => option.description.trim() !== ''));
  assert.equal(picker.labels[0].labels['Calm list'], 'choose-direction/calm');
  assert.equal(picker.labels[0].labels['Show me other directions'], 'more-directions');
  const lines = opencodeAnswerLines(picker, { gate: DIRECTION_GATE, noteCall: id => `gate-brief --note=${id}`, details: 'gate-brief --details' });
  const typed = lines.filter(line => line.startsWith('answer typed:'));
  assert.equal(typed.length, 1, 'one typed line, carrying the direction reading');
  assert.match(typed[0], /any other words: a direction's name/);

  const spent = await directionPicker(directionRun(t), { attempt: 11 });
  assert.deepEqual(spent.form.questions[0].options.map(option => option.label), ['Calm list (Recommended)', 'Bold board', 'Split view', 'Stop here', 'More details']);
});

/** The run's directions given other titles, by id. */
function retitled(run, titles) {
  const file = path.join(run.dir, DIRECTION_AREAS);
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const each of doc.areas[0].alternatives) if (titles[each.id]) each.title = titles[each.id];
  fs.writeFileSync(file, JSON.stringify(doc));
  return run;
}

test('direction gate: titles sharing the words before a dash stay whole, two rows and two answers', async t => {
  const picker = await directionPicker(retitled(directionRun(t, { count: 2 }), { calm: 'Inbox — one list', bold: 'Inbox — two panes' }));
  const { options } = picker.form.questions[0];
  assert.deepEqual(options.map(option => option.label), ['Inbox — one list (Recommended)', 'Inbox — two panes', 'Make Inbox — two panes clickable', 'Stop here', 'More details', 'Show me other directions']);
  assert.equal(options[1].description, 'Bold board as the whole screen. 1 screen.');
  const { labels } = picker.labels[0];
  assert.equal(labels['Inbox — one list'], 'choose-direction/calm');
  assert.equal(labels['Inbox — two panes'], 'choose-direction/bold');
  assert.equal(Object.keys(labels).length, options.length, 'one label a row');
});
