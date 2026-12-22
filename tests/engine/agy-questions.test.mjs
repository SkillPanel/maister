import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

import { ENGINE_DIR, FIXTURES, agyEngine, agyRoot, delegating, freeze, reach, readState, run as runScript, scratch, write as writeState } from '../helpers.mjs';

// The Antigravity CLI's question tool, `ask_question`, takes
// `{questions: [{question, options: [<label>, …], is_multi_select}]}`, its
// options plain strings, and adds its own `Write-in...`. In the terminal it
// returns one `A<n>: <label as offered>` line per question, the labels of a
// multi-select joined with `, `, a write-in's own words, `User Skipped` when
// the person pressed Esc, and an empty value headless; a `Duration:` line, and
// the notice of a hook's overwrite, may come first. The engine writes the
// label map beside the record (`.ask.labels.json`, keys `A1`, `A2`, … in call
// order), which the outcome hook reads to turn the labels a person chose back
// into option ids. Every test runs the built agy tree, whose stamp is agy's.

const at = '2026-12-05T10:00:00.000Z';

/** A module of the built agy tree, loaded by its path. */
const agyModule = relative => import(pathToFileURL(path.join(agyRoot(), relative)).href);
const outcomeHook = () => agyModule('hooks/record-question-outcome.mjs');

// ---------------------------------------------------------------------------
// agyNote: the outcome hook's reading of a result, pure
// ---------------------------------------------------------------------------

/** A gate: one single-select question, the recommended option first and marked. */
const GATE = {
  call: { questions: [{ question: 'Approve specification?', options: ['Continue to planning (Recommended)', 'Stop here', 'Rework', 'More details'], is_multi_select: false }] },
  labels: { A1: { question: 'decision', multi: false, labels: { 'Continue to planning': 'continue-to-planning', 'Stop here': 'stop-development', Rework: 'rework' } } },
};
const OVERWRITTEN = 'A pre-tool hook changed the arguments of this tool call before it ran. Changed: questions.';

test('agyNote, single answers: a label with or without (Recommended), lines before A1 ignored, User Skipped, an empty answer and an offered label the map lacks', async () => {
  const { agyNote } = await outcomeHook();
  const note = result => agyNote(result, GATE.call, GATE.labels, at);
  const person = answers => ({ outcome: 'person', at, questions: ['decision'], answers });
  const nobody = { outcome: 'none', at, questions: ['decision'] };

  assert.deepEqual(note('A1: Stop here'), person('stop-development'));
  assert.deepEqual(note('A1: Continue to planning (Recommended)'), person('continue-to-planning'));
  assert.deepEqual(note('A1: Continue to planning'), person('continue-to-planning'), 'the mark is dropped on both sides');
  assert.deepEqual(note('Duration: 11s\nA1: Rework'), person('rework'));
  assert.deepEqual(note(`${OVERWRITTEN}\nDuration: 3s\nA1: Stop here\n`), person('stop-development'));
  assert.deepEqual(note('A1: User Skipped'), nobody);
  assert.deepEqual(note('A1: '), nobody, 'headless, nobody answered');
  assert.deepEqual(note('A1:'), nobody);
  assert.deepEqual(note(''), nobody);
  assert.deepEqual(note('A1: More details'), nobody, 'an offered label the map lacks leaves the question unanswered');
  // Words that match no offered label are the person's own, kept with their line breaks.
  assert.deepEqual(note('A1: Hold it until Monday\nthen continue'), { ...person('Hold it until Monday\nthen continue'), typed: ['decision'] });
});

/** A question set: a multi-select whose labels include one holding `, `, then a single-select. */
const SET = {
  call: { questions: [
    { question: 'Which follow-ups?', options: ['Tests', 'Docs, guides', 'Docs', 'Release notes'], is_multi_select: true },
    { question: 'Which store?', options: ['Disk (Recommended)', 'Memory'], is_multi_select: false },
  ] },
  labels: {
    A1: { question: 'follow-ups', multi: true, labels: { Tests: 'tests', 'Docs, guides': 'docs-guides', Docs: 'docs' } },
    A2: { question: 'store', multi: false, labels: { Disk: 'disk', Memory: 'memory' } },
  },
};

test('agyNote, multi-select and Write-in: the answer split left to right on the longest offered label, values joined with ", ", Write-in text listed in typed', async () => {
  const { agyNote } = await outcomeHook();
  const note = result => agyNote(result, SET.call, SET.labels, at);
  const asked = ['follow-ups', 'store'];

  assert.deepEqual(note('A1: Tests, Docs\nA2: Disk (Recommended)'),
    { outcome: 'person', at, questions: asked, answers: { 'follow-ups': 'tests, docs', store: 'disk' } });
  assert.deepEqual(note('A1: Docs, guides, Tests\nA2: Memory'),
    { outcome: 'person', at, questions: asked, answers: { 'follow-ups': 'docs-guides, tests', store: 'memory' } }, 'the longest label that ends at ", " or the end wins');
  assert.deepEqual(note('A1: Docs, Docs, guides\nA2: Memory'),
    { outcome: 'person', at, questions: asked, answers: { 'follow-ups': 'docs, docs-guides', store: 'memory' } });
  // An offered part the map lacks leaves the whole question unanswered.
  assert.deepEqual(note('A1: Tests, Release notes\nA2: Memory'), { outcome: 'person', at, questions: ['store'], answers: { store: 'memory' } });
  // An answer that does not split is the person's own words.
  assert.deepEqual(note('A1: Tests and a changelog\nA2: User Skipped'),
    { outcome: 'person', at, questions: ['follow-ups'], answers: { 'follow-ups': 'Tests and a changelog' }, typed: ['follow-ups'] });
  assert.deepEqual(note('A1: \nA2: Keep it in a file'),
    { outcome: 'person', at, questions: ['store'], answers: { store: 'Keep it in a file' }, typed: ['store'] });
  assert.deepEqual(note('A1: User Skipped\nA2: '), { outcome: 'none', at, questions: asked });
});

test('agyNote, a call made for another question: an entry is read only when its question offers every label the entry maps, so an unrelated call and a reordered set answer nothing', async () => {
  const { agyNote } = await outcomeHook();
  const gate = { A1: { question: 'decision', multi: false, labels: { Approve: 'approve', Revise: 'revise' } } };
  const nobody = { outcome: 'none', at, questions: ['decision'] };

  // The gate's own call, the hand-over's or retyped: its options and its Write-in still count.
  const own = { questions: [{ question: 'Approve the plan?', options: ['Approve (Recommended)', 'Revise', 'More details'], is_multi_select: false }] };
  assert.deepEqual(agyNote('A1: Approve (Recommended)', own, gate, at), { outcome: 'person', at, questions: ['decision'], answers: 'approve' });
  assert.deepEqual(agyNote('A1: Approve once the tests pass', own, gate, at),
    { outcome: 'person', at, questions: ['decision'], answers: 'Approve once the tests pass', typed: ['decision'] });

  // A call the session made for something else, against the same current map.
  const unrelated = { questions: [{ question: 'Run the slow tests too?', options: ['Approve', 'Skip'], is_multi_select: false }] };
  assert.deepEqual(agyNote('A1: Approve', unrelated, gate, at), nobody, 'a label the gate shares is not the gate\'s answer');
  assert.deepEqual(agyNote('A1: Only the fast ones', unrelated, gate, at), nobody, 'Write-in text to another question is not typed text for the gate');
  assert.deepEqual(agyNote('A1: Approve', null, gate, at), nobody, 'a call with no questions answers nothing');

  // The set's questions in another order: neither entry's labels are offered at its position.
  const reordered = { questions: [SET.call.questions[1], SET.call.questions[0]] };
  const asked = ['follow-ups', 'store'];
  assert.deepEqual(agyNote('A1: Memory\nA2: Tests, Docs', reordered, SET.labels, at), { outcome: 'none', at, questions: asked });
  assert.deepEqual(agyNote('A1: Keep it in a file\nA2: Some of the docs', reordered, SET.labels, at), { outcome: 'none', at, questions: asked },
    'Write-in text is not put under the question id of another position');
});

// ---------------------------------------------------------------------------
// the builders, through the built agy engine
// ---------------------------------------------------------------------------

const DEVELOPMENT = path.join(ENGINE_DIR, 'workflows/development.yml');
const PRODUCT_DESIGN = path.join(ENGINE_DIR, 'workflows/product-design.yml');
const AREAS = path.join(FIXTURES, 'decision-areas');
const RECORD = '.ask.json';
const LABELS = '.ask.labels.json';
const NOTE = '.ask.result.json';
const SPEC_GATE = 'specification-approval';

const engineLib = name => agyModule(`skills/workflow-engine/scripts/lib/${name}`);
const agy = (args, stdin) => runScript(agyEngine(), args, stdin);
const lf = text => text.replace(/\r\n/g, '\n');
const readJson = (dir, name) => JSON.parse(lf(fs.readFileSync(path.join(dir, name), 'utf8')));
const write = (run, patch) => writeState(run, delegating(patch));

/**
 * A printed agy question: the lines above the call, up to the first blank
 * line, then the call, then whatever is printed after it. The call parses as
 * JSON, and is `ask_question`'s arguments and nothing else.
 */
function printed(result) {
  assert.equal(result.code, 0, result.stderr);
  const text = lf(result.stdout);
  const blank = text.indexOf('\n\n');
  const rest = text.slice(blank + 2);
  const end = rest.indexOf('\n}\n') + 3;
  const call = JSON.parse(rest.slice(0, end));
  assert.deepEqual(Object.keys(call), ['questions']);
  for (const question of call.questions) {
    assert.deepEqual(Object.keys(question), ['question', 'options', 'is_multi_select']);
    assert.equal(typeof question.question, 'string');
    assert.equal(typeof question.is_multi_select, 'boolean');
    assert.ok(question.options.every(option => typeof option === 'string' && option.trim() !== ''), 'options are plain labels');
    assert.ok(!question.options.some(option => /^(Other|Write-in)\b/.test(option)), 'the CLI adds Write-in itself');
  }
  return { lines: text.slice(0, blank).split('\n'), call, json: rest.slice(0, end), after: rest.slice(end).replace(/^\n/, '') };
}

/** A development run waiting at the specification gate, its spec carrying `risks` open risks. */
function atSpecGate(t, { risks = 2 } = {}) {
  const run = scratch(t);
  const graph = freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Tag the notes' } });
  const nodes = {};
  for (const node of graph.nodes) {
    if (node.id === SPEC_GATE) break;
    nodes[node.id] = { status: 'completed' };
  }
  const open = [
    { risk: 'Tags are assumed lowercase', tag: 'open', change: 'Fold tag case on input' },
    { risk: 'No migration is assumed', tag: 'open', change: 'Backfill old notes' },
  ].slice(0, risks);
  write(run, {
    nodes,
    node_summaries: {
      specification: { summary: 'The spec is written.', risks: open },
      'spec-audit': { summary: 'The audit passes the spec.', recommends: { option: 'continue-to-planning', reason: 'The audit left nothing that blocks a plan' } },
    },
  });
  return run;
}

const gateAsk = (run, ...flags) => agy(['gate-brief', `--state=${run.state}`, `--node=${SPEC_GATE}`, '--ask', ...flags]);

test('gate builder: QUESTION_LINE.agy, one single-select question, the recommended first and marked, More details listed, descriptions in the text; the label map A1 written before the record', async t => {
  const { QUESTION_LINE, agySignature } = await engineLib('ask-record.mjs');
  const run = atSpecGate(t);
  const { lines, call, json } = printed(gateAsk(run));
  assert.equal(lines[0], QUESTION_LINE.agy);
  assert.equal(call.questions.length, 1);
  const [question] = call.questions;
  assert.equal(question.is_multi_select, false);
  assert.deepEqual(question.options, ['Continue to the implementation plan (Recommended)', 'Revise the specification', 'Stop here', 'More details']);
  assert.ok(question.options.every(option => !option.includes(' — ')), 'the consequence goes in the text, never the label');
  const text = question.question.split('\n');
  assert.ok(text.includes('Approve specification?'), 'the ask is in the text');
  assert.equal(text.find(line => line.startsWith('- Revise the specification: ')), '- Revise the specification: Sends the specification back with your note, then asks you again.');
  assert.ok(text.some(line => line.startsWith('- Continue to the implementation plan: ')));
  // One answer line an option, More details never recorded, Write-in mapped, User Skipped asked again.
  assert.match(lines.find(line => line.startsWith('answer "Continue to the implementation plan (Recommended)":')), /write-state --next: .*"option": "continue-to-planning"/);
  assert.match(lines.find(line => line.startsWith('answer "Revise the specification":')), /--ask --note=revise-specification$/);
  assert.match(lines.find(line => line.startsWith('answer "More details":')), /never recorded.*--details.*ask this again/);
  assert.ok(lines.some(line => line.startsWith('answer Write-in:')));
  assert.match(lines.find(line => line.startsWith('answer User Skipped')), /no answer.*ask again/);
  // The record is the call alone; the label map, position-keyed, maps each label, its mark dropped, to its option id.
  assert.equal(lf(fs.readFileSync(path.join(run.dir, RECORD), 'utf8')), json);
  assert.deepEqual(readJson(run.dir, LABELS), {
    A1: { question: 'decision', multi: false, labels: { 'Continue to the implementation plan': 'continue-to-planning', 'Revise the specification': 'revise-specification', 'Stop here': 'stop-development' } },
  });
  const stamp = name => fs.statSync(path.join(run.dir, name), { bigint: true }).mtimeNs;
  assert.ok(stamp(LABELS) <= stamp(RECORD), 'the label map is written before the record');
  assert.equal(agySignature(call), JSON.stringify([[false, ['Continue to the implementation plan', 'More details', 'Revise the specification', 'Stop here']]]));
  assert.equal(agySignature({ message: 'a form' }), null);
});

test('note builder: two suggestions are one multi-select question, none recommended, with their note lines and the rule for the note; one suggestion is words to send, nothing recorded', async t => {
  const { NOTE_LINE, QUESTION_LINE } = await engineLib('ask-record.mjs');
  const run = atSpecGate(t);
  const { lines, call } = printed(gateAsk(run, '--note=revise-specification'));
  assert.equal(lines[0], QUESTION_LINE.agy);
  const [question] = call.questions;
  assert.equal(call.questions.length, 1);
  assert.equal(question.is_multi_select, true);
  assert.equal(question.options.length, 2);
  assert.ok(question.options.every(option => !/\(Recommended\)$/.test(option)), 'no suggestion is recommended');
  const map = readJson(run.dir, LABELS);
  assert.deepEqual(Object.keys(map), ['A1']);
  assert.equal(map.A1.question, 'note');
  assert.equal(map.A1.multi, true);
  const [first] = question.options;
  assert.match(map.A1.labels[first], /Fold tag case on input/);
  assert.ok(lines.includes(`note ${JSON.stringify(first)}: ${map.A1.labels[first]}`));
  assert.ok(lines.includes('the note: each note chosen on a line of its own, or the Write-in text, its lines kept'));
  assert.ok(lines.some(line => line.startsWith('send it: gate-revise ')));

  const single = atSpecGate(t, { risks: 1 });
  printed(gateAsk(single));
  const before = fs.readFileSync(path.join(single.dir, RECORD), 'utf8');
  const text = gateAsk(single, '--note=revise-specification');
  assert.equal(text.code, 0, text.stderr);
  const [line, send, blank] = lf(text.stdout).split('\n');
  assert.ok(line.startsWith(NOTE_LINE.text), line);
  assert.match(send, /^send it: gate-revise /);
  assert.equal(blank, '');
  assert.equal(fs.readFileSync(path.join(single.dir, RECORD), 'utf8'), before, 'no call was made, so nothing is recorded');
});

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

test('set builder: one question an entry, a native multi-select, no page limit, the typed line after the call; the label map keyed A1… in call order', async t => {
  const { TYPED_LINE } = await engineLib('ask-record.mjs');
  const run = asking(t);
  const single = id => ({
    id, header: 'Scope', question: `Keep ${id}?`, why: `It decides whether ${id} ships.`,
    options: [{ id: 'drop', label: 'Drop it', description: 'Leaves scope.' }, { id: 'keep', label: 'Keep it', description: 'Stays in scope.', recommended: true }],
  });
  const multi = {
    id: 'follow-ups', header: 'Follow-ups', question: 'Which follow-ups should be filed?', multi_select: true,
    options: ['alpha', 'beta', 'gamma', 'delta', 'epsilon'].map(each => ({ id: each, label: `File ${each}`, description: `Opens a follow-up for ${each}.` })),
  };
  const file = path.join(run.dir, '.state-patch.json');
  fs.writeFileSync(file, JSON.stringify({ questions: [single('a1'), single('a2'), single('a3'), multi] }));
  const { call, after } = printed(agy(['gate-brief', `--state=${run.state}`, '--node=verification-options', '--ask', `--patch-file=${file}`]));
  assert.equal(call.questions.length, 4, 'more than three questions in one call');
  const [first, , , last] = call.questions;
  assert.deepEqual(first.options, ['Keep it (Recommended)', 'Drop it']);
  assert.equal(first.is_multi_select, false);
  assert.deepEqual(first.question.split('\n'), ['Keep a1?', 'It decides whether a1 ships.', '- Keep it: Stays in scope.', '- Drop it: Leaves scope.']);
  assert.equal(last.is_multi_select, true);
  assert.equal(last.options.length, 5, 'every option of a multi-select, natively');
  assert.equal(after, `${TYPED_LINE.property}\n`);
  const map = readJson(run.dir, LABELS);
  assert.deepEqual(Object.keys(map), ['A1', 'A2', 'A3', 'A4']);
  assert.deepEqual(map.A1, { question: 'a1', multi: false, labels: { 'Keep it': 'keep', 'Drop it': 'drop' } });
  assert.deepEqual(map.A4.labels['File gamma'], 'gamma');
  assert.equal(map.A4.multi, true);
  assert.equal(fs.existsSync(file), false, 'the set has become the call');

  // The outcome hook reads the set's answer back into option ids.
  const { agyNote } = await outcomeHook();
  assert.deepEqual(agyNote('A1: Keep it (Recommended)\nA2: Drop it\nA3: User Skipped\nA4: File alpha, File delta', call, map, at),
    { outcome: 'person', at, questions: ['a1', 'a2', 'follow-ups'], answers: { a1: 'keep', a2: 'drop', 'follow-ups': 'alpha, delta' } });
});

/** A product-design run walked to its convergence node, the valid areas fixture in place. */
function atConvergence(t) {
  const run = scratch(t, { type: 'product-design', name: '2026-12-05-product-design-areas' });
  freeze(run, { definition: PRODUCT_DESIGN, inputs: { task_description: 'Share a calendar with guests.' } });
  reach(run, { nodes: { alternatives: { status: 'completed' }, convergence: { status: 'running' } } });
  const doc = JSON.parse(fs.readFileSync(path.join(AREAS, 'valid.json'), 'utf8'));
  doc.source.path = 'analysis/alternatives.md';
  fs.mkdirSync(path.join(run.dir, 'analysis'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, 'analysis/decision-areas.json'), `${JSON.stringify(doc, null, 2)}\n`);
  fs.copyFileSync(path.join(AREAS, 'source.md'), path.join(run.dir, 'analysis/alternatives.md'));
  return run;
}

test('area builder: every alternative, the recommended first, then Investigate first, then More details; each description in the text; the check line after the call', async t => {
  const { QUESTION_LINE, TYPED_LINE } = await engineLib('ask-record.mjs');
  const run = atConvergence(t);
  const { lines, call, after } = printed(agy(['area-brief', `--state=${run.state}`, '--node=convergence', '--area=sharing-screen', '--ask']));
  assert.deepEqual(lines, [QUESTION_LINE.agy]);
  const [question] = call.questions;
  assert.equal(question.is_multi_select, false);
  assert.deepEqual(question.options, ['Inline toggle (Recommended)', 'Share dialog', 'Settings page', 'Investigate first', 'More details']);
  assert.ok(question.question.split('\n').some(line => line.startsWith('- Settings page: ')), 'each alternative\'s description is in the text');
  const map = readJson(run.dir, LABELS);
  assert.equal(map.A1.question, 'decision');
  assert.equal(map.A1.labels['Investigate first'], 'investigate-first');
  assert.equal(map.A1.labels['Inline toggle'], 'inline-toggle');
  assert.equal(map.A1.labels['More details'], undefined, 'More details is never an answer');
  const [checkLine, ...check] = after.split('\n');
  assert.equal(checkLine, TYPED_LINE.check);
  assert.match(check.join('\n'), /^What should be checked .*\?\n$/);
});

test('round trip: a printed gate call, retyped by the session, goes through the built hand-over and outcome hooks; the engine\'s signature is the hooks\', the note maps to the option id and the write records it', async t => {
  const { agySignature } = await engineLib('ask-record.mjs');
  const run = atSpecGate(t);
  const { call } = printed(gateAsk(run));
  // The session retyped the call: the text shortened, the labels kept, the mark moved.
  const [printedQuestion] = call.questions;
  const retyped = { questions: [{ question: 'Approve specification?', options: [...printedQuestion.options].reverse().map(label => label.replace(' (Recommended)', '')), is_multi_select: false }] };
  assert.equal(agySignature(retyped), agySignature(call));
  const payload = (event, extra) => ({ hookEventName: event, conversationId: 'conv-main', rootConversationId: 'conv-main', cwd: run.root, workspacePaths: [], toolCall: { name: 'ask_question', args: retyped }, ...extra });
  const hook = (script, input) => runScript(`./hooks/${script}`, [], input, {}, agyRoot());

  const handed = hook('hand-over-question.mjs', payload('PreToolUse'));
  assert.equal(handed.code, 0, handed.stderr);
  assert.deepEqual(JSON.parse(handed.stdout), { decision: 'allow', overwrite: { questions: call.questions } }, 'the hook\'s signature matched the engine\'s record');
  assert.equal(fs.existsSync(path.join(run.dir, '.ask.used.json')), true);

  // The CLI ran the record's call and returned its answer lines; the hook sees the rewritten call.
  const answered = hook('record-question-outcome.mjs', payload('PostToolUse', {
    toolCall: { name: 'ask_question', args: call },
    result: 'A pre-tool hook changed the arguments of this tool call before it ran. Changed: questions.\nDuration: 6s\nA1: Continue to the implementation plan (Recommended)',
  }));
  assert.equal(answered.code, 0, answered.stderr);
  const note = readJson(run.dir, NOTE);
  assert.deepEqual({ ...note, at }, { outcome: 'person', at, questions: ['decision'], answers: 'continue-to-planning' });

  const recorded = agy(['write-state', `--state=${run.state}`], delegating({ nodes: { [SPEC_GATE]: { status: 'completed' } }, node_summaries: { [SPEC_GATE]: { decisions: [{ option: 'continue-to-planning' }] } } }));
  assert.equal(recorded.code, 0, recorded.stderr);
  assert.equal(readState(run).node_summaries[SPEC_GATE].decisions.at(-1).option, 'continue-to-planning');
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

test('direction gate: every row in the plain order, More details listed and unmapped, Show me other directions last; none at the ceiling', async t => {
  const { agyAnswerLines } = await engineLib('checkpoint.mjs');
  const picker = await directionPicker(directionRun(t));
  const [question] = picker.form.questions;
  assert.deepEqual(question.options, ['Calm list (Recommended)', 'Bold board', 'Split view', 'Make Bold board clickable', 'Stop here', 'More details', 'Show me other directions']);
  assert.equal(question.is_multi_select, false);
  assert.deepEqual(picker.labels.A1.labels, {
    'Calm list': 'choose-direction/calm', 'Bold board': 'choose-direction/bold', 'Split view': 'choose-direction/split',
    'Make Bold board clickable': 'make-clickable/bold', 'Stop here': 'stop-design', 'Show me other directions': 'more-directions',
  });
  // A drawing round's row reads the option's outcome, never the step it re-runs.
  assert.match(question.question, /^- Make Bold board clickable: Sends it back with your note, then asks you again\.$/m);
  assert.match(question.question, /^- Show me other directions: Sends it back, then asks you again\.$/m, 'the round that asks no note says so');
  const lines = agyAnswerLines(picker, { gate: DIRECTION_GATE, noteCall: id => `gate-brief --note=${id}`, details: 'gate-brief --details' });
  assert.match(lines.find(line => line.startsWith('answer "Make Bold board clickable":')), /gate-revise --option=make-clickable/);
  assert.match(lines.find(line => line.startsWith('answer Write-in:')), /any other words: a direction's name/);

  const spent = await directionPicker(directionRun(t), { attempt: 11 });
  assert.deepEqual(spent.form.questions[0].options, ['Calm list (Recommended)', 'Bold board', 'Split view', 'Stop here', 'More details']);
  assert.ok(spent.form.questions[0].question.includes('No drawing rounds are left at this checkpoint: choose a direction, or stop.'));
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
  const [question] = picker.form.questions;
  assert.deepEqual(question.options, ['Inbox — one list (Recommended)', 'Inbox — two panes', 'Make Inbox — two panes clickable', 'Stop here', 'More details', 'Show me other directions']);
  assert.match(question.question, /^- Inbox — two panes: Bold board as the whole screen\. 1 screen\.$/m);
  const { labels } = picker.labels.A1;
  assert.equal(labels['Inbox — one list'], 'choose-direction/calm');
  assert.equal(labels['Inbox — two panes'], 'choose-direction/bold');
  assert.equal(labels['Make Inbox — two panes clickable'], 'make-clickable/bold');
});
