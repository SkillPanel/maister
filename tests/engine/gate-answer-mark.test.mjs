import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

import { OPERATOR, freezePatch, readState, scratch, verb } from '../helpers.mjs';
import { refreshIndex } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-index.mjs';
import { markOf } from '../../plugins/maister/skills/workflow-engine/scripts/lib/directions.mjs';
import { writeState } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state.mjs';

// The direction step's continue takes a mark: the version the direction was
// seen in and the direction's id, with pins and remarks beside them. The writer
// holds the mark to the directions the gate offers, writes the decision's text
// from the direction's title and version, and stamps who marked as any
// person's answer is stamped. Words that are no answer are kept as remarks on
// the open gate, which stays open. Every direction here is made up.

const GATE = 'direction-approval';
const ALTERNATIVES = 'analysis/alternatives.md';
const AREAS = 'analysis/decision-areas.json';
const MOCKUPS = 'analysis/mockups';

const DEFINITION = [
  'name: marking-workflow',
  'version: 1',
  'nodes:',
  '  alternatives:',
  '    uses: direct:alternatives',
  '    needs: []',
  '    outputs:',
  `      artifacts: {alternatives: ${ALTERNATIVES}, decision_areas: ${AREAS}}`,
  '  sketches:',
  '    uses: direct:sketches',
  '    needs: [alternatives]',
  '    outputs:',
  `      artifacts: {mockups: ${MOCKUPS}}`,
  `  ${GATE}:`,
  '    type: gate',
  '    needs: [alternatives, sketches]',
  '    ask: "Which direction should the brief build on?"',
  '    options:',
  '      choose-direction: {effect: continue, marks: direction}',
  '      more-directions: {effect: revise, reruns: alternatives, turn: more}',
  '      make-clickable: {effect: revise, reruns: sketches, turn: clickable}',
  '      comment-on-screen: {effect: revise, reruns: sketches, turn: comment}',
  '      stop-design: stop',
  '  brief:',
  '    uses: direct:brief',
  `    needs: [${GATE}]`,
  '',
].join('\n');

const PROSE = '# Marking workflow — node prose\n\n## `alternatives`\n\nWrite the directions.\n\n## `sketches`\n\nDraw them.\n\n## `brief`\n\nWrite it.\n';

const alternative = (id, title, description) => ({
  id, title, description, pros: ['Reads at a glance'], cons: ['Less on screen'], key_pro: 'Reads at a glance', key_con: 'Less on screen',
});

/** The areas file: one direction area of three directions, calm recommended. */
function areas(sha256) {
  return {
    version: 1,
    source: { path: ALTERNATIVES, sha256 },
    areas: [{
      id: 'direction',
      area: 'Direction',
      question: 'Which whole direction should the screens take?',
      why: 'Every later rule follows from it.',
      directions: true,
      recommendation: { alternative: 'calm', reason: 'Fewest steps for a first visit' },
      alternatives: [
        alternative('calm', 'Calm list', 'One list of calendars.'),
        alternative('bold', 'Bold board', 'Every calendar as a tile.'),
        alternative('split', 'Split view', 'Calendars left, the open one right.'),
      ],
    }],
  };
}

/** Version v002 of the directions drawn, calm as two screens and bold as one. */
function draw(run) {
  const versions = path.join(run.dir, MOCKUPS, 'versions');
  for (const version of ['v001', 'v002']) fs.mkdirSync(path.join(versions, version), { recursive: true });
  fs.writeFileSync(path.join(versions, 'index.json'), JSON.stringify({ latest: 'v002', versions: [
    { version: 'v001', created: '2026-12-15T10:00:00Z', note: 'first', parent: null, changed: [] },
    { version: 'v002', created: '2026-12-15T11:00:00Z', note: 'more', parent: 'v001', changed: [] },
  ] }));
  fs.writeFileSync(path.join(versions, 'v002', 'manifest.json'), JSON.stringify({
    version: 'v002',
    screens: [{ slug: 'calm-list', title: 'Calendars' }, { slug: 'calm-detail', title: 'One calendar' }, { slug: 'bold-board', title: 'Board' }],
    areas: [{ id: 'direction', title: 'Direction', options: [
      { id: 'calm', title: 'Calm list', screens: ['calm-list', 'calm-detail'] },
      { id: 'bold', title: 'Bold board', screens: ['bold-board'] },
    ] }],
  }));
}

/**
 * A run of the marking workflow at its direction step: the directions written,
 * the drawing step completed (v002 drawn when `drawn`), the gate pending.
 * `driver` freezes it under that driver; none is a terminal run.
 */
function atDirections(t, { drawn = true, driver = null } = {}) {
  const run = scratch(t, { type: 'marking-workflow', name: '2026-12-15-marking' });
  const dir = path.join(run.root, 'defs');
  fs.mkdirSync(dir, { recursive: true });
  const definition = path.join(dir, 'marking-workflow.yml');
  fs.writeFileSync(definition, DEFINITION);
  fs.writeFileSync(path.join(dir, 'marking-workflow.md'), PROSE);
  const orchestrator = { options: { html_output: false }, ...(driver ? { driver } : {}) };
  const { patch } = freezePatch({ definition, orchestrator });
  const frozen = verb(['write-state', `--state=${run.state}`], patch, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(frozen.code, 0, frozen.stderr);
  fs.mkdirSync(path.join(run.dir, 'analysis'), { recursive: true });
  const markdown = '# Alternatives\n\nCalm list, bold board, split view.\n';
  fs.writeFileSync(path.join(run.dir, ALTERNATIVES), markdown);
  fs.writeFileSync(path.join(run.dir, AREAS), `${JSON.stringify(areas(createHash('sha256').update(markdown).digest('hex')), null, 2)}\n`);
  if (drawn) draw(run);
  else fs.mkdirSync(path.join(run.dir, MOCKUPS), { recursive: true });
  const walked = send(run, { nodes: { alternatives: { status: 'completed' }, sketches: { status: 'completed' } } });
  assert.equal(walked.code, 0, walked.stderr);
  return run;
}

/** One `write-state` of `patch`, refused or not. */
function send(run, patch) {
  return verb(['write-state', `--state=${run.state}`], patch);
}

/** The gate completed with `decision` as its one answer item. */
const marked = decision => ({ nodes: { [GATE]: { status: 'completed' } }, node_summaries: { [GATE]: { decisions: [decision] } } });

/** The gate's answer item as recorded. */
const answerOf = run => readState(run).node_summaries[GATE].decisions.find(item => typeof item.option === 'string');

const statusOf = run => readState(run).workflow.nodes[GATE].status;

test('a mark in the terminal is recorded with the direction and version as its text, stamped as the person\'s answer', t => {
  const run = atDirections(t);
  const pins = [{ screen: 'calm-list', words: 'Fold the shares by default', spot: 'the share row' }];
  const result = send(run, marked({ option: 'choose-direction', mark: { version: 'v002', direction: 'calm', pins, remarks: ['Keep it quiet'] } }));
  assert.equal(result.code, 0, result.stderr);
  const answer = answerOf(run);
  assert.equal(answer.decision, 'Calm list, v002');
  assert.equal(answer.by, 'operator');
  assert.equal(answer.answered_by, OPERATOR);
  assert.equal(answer.at, readState(run).orchestrator.updated, 'the mark carries the time it was recorded');
  assert.equal(answer.via, 'terminal');
  assert.deepEqual(answer.actor, { kind: 'person', id: OPERATOR });
  assert.deepEqual(answer.mark, { version: 'v002', direction: 'calm', pins, remarks: ['Keep it quiet'] });
  assert.equal(statusOf(run), 'completed');
});

test('with nothing drawn the mark carries a null version, its text the title alone; a version then names nothing drawn', t => {
  const versioned = atDirections(t, { drawn: false });
  const unknown = send(versioned, marked({ option: 'choose-direction', mark: { version: 'v001', direction: 'bold' } }));
  assert.equal(unknown.code, 1);
  assert.match(unknown.stderr, /^state-mark-unknown: /m);
  assert.match(unknown.stderr, /nothing was drawn/);

  const run = atDirections(t, { drawn: false });
  const result = send(run, marked({ option: 'choose-direction', mark: { version: null, direction: 'bold' } }));
  assert.equal(result.code, 0, result.stderr);
  assert.equal(answerOf(run).decision, 'Bold board');
});

test('a mark through the driver\'s answer block is folded onto the decision, its text written and its provenance kept', t => {
  const run = atDirections(t, { driver: { kind: 'dispatch', cwd: '/work' } });
  const block = { option: 'choose-direction', mark: { version: 'v002', direction: 'bold' }, answered_by: 'dana', at: '2026-12-15T12:00:00Z', via: 'dispatch', on_behalf_of: 'dana' };
  const result = send(run, { nodes: { [GATE]: { status: 'completed' } }, node_summaries: { [GATE]: { answer: block } } });
  assert.equal(result.code, 0, result.stderr);
  const answer = answerOf(run);
  assert.deepEqual(answer.mark, { version: 'v002', direction: 'bold' });
  assert.equal(answer.decision, 'Bold board, v002');
  assert.equal(answer.answered_by, 'dana');
  assert.equal(answer.on_behalf_of, 'dana');
  assert.equal(readState(run).node_summaries[GATE].answer, undefined, 'the block is gone');
});

/**
 * The driven resume as its procedure records an answer, with editor tools while
 * the shell is closed: the gate suspended on its request, then the answer block
 * whole into the request file, the summary's answer flat, the gate completed
 * and the marker null. `given` are the block's lines beside `at` and `via`; the
 * summary names `option` and `who`.
 */
function drivenFold(run, given, { option = 'choose-direction', who = 'dana' } = {}) {
  const gates = path.join(run.dir, 'gates');
  fs.mkdirSync(gates, { recursive: true });
  const request = path.join(gates, `${GATE}.request.yml`);
  const head = [
    'version: 1',
    `node: ${GATE}`,
    'question: "Which direction should the brief build on?"',
    'options:',
    '  - {id: choose-direction, label: "Choose this direction"}',
    '  - {id: stop-design, label: "Stop here"}',
    'asked_at: "2026-12-15T11:00:00Z"',
  ].join('\n');
  fs.writeFileSync(request, `${head}\nanswer: null\n`);
  refreshIndex(run.dir);
  const suspended = send(run, {
    orchestrator: { gate_pending: { node: GATE, request: `gates/${GATE}.request.yml`, since: '2026-12-15T11:00:00Z' } },
    nodes: { [GATE]: { status: 'suspended' } },
  });
  assert.equal(suspended.code, 0, suspended.stderr);
  const stamp = ['at: "2026-12-15T12:00:00Z"', 'via: dispatch'];
  fs.writeFileSync(request, `${head}\nanswer:\n${[...given, ...stamp].map(line => `  ${line}\n`).join('')}`);
  const summary = [`answer: "${option}"`, `answered_by: ${who}`, ...stamp].map(line => `    ${line}\n`).join('');
  const before = fs.readFileSync(run.state, 'utf8');
  const text = before
    .replace(/^ {2}gate_pending: .*$/m, '  gate_pending: null')
    .replace(new RegExp(`^( {4}${GATE}: \\{kind: gate, status: )suspended`, 'm'), '$1completed');
  assert.notEqual(text, before);
  assert.doesNotMatch(text, /^node_summaries:/m, 'this run holds no summary yet');
  fs.writeFileSync(run.state, `${text.trimEnd()}\nnode_summaries:\n  ${GATE}:\n${summary}`);
}

const DRIVEN = { driver: { kind: 'dispatch', cwd: '/work' } };

test('a driven answer recorded flat takes its mark, pins and remarks from the request\'s answer block on the empty patch', t => {
  const run = atDirections(t, DRIVEN);
  drivenFold(run, [
    'option: choose-direction',
    'mark: {version: v002, direction: bold, pins: [{screen: bold-board, words: "Fewer tiles"}], remarks: ["Keep it quiet"]}',
    'answered_by: dana',
    'on_behalf_of: dana',
  ]);
  const result = send(run, {});
  assert.equal(result.code, 0, result.stderr);
  const answer = answerOf(run);
  assert.deepEqual(answer.mark, { version: 'v002', direction: 'bold', pins: [{ screen: 'bold-board', words: 'Fewer tiles' }], remarks: ['Keep it quiet'] });
  assert.equal(answer.decision, 'Bold board, v002');
  assert.equal(answer.by, 'operator');
  assert.equal(answer.answered_by, 'dana');
  assert.equal(answer.on_behalf_of, 'dana');
  assert.equal(readState(run).node_summaries[GATE].decisions.length, 1);
  assert.deepEqual(markOf({ doc: readState(run), gate: GATE }).remarks, ['Keep it quiet']);
  const again = send(run, {});
  assert.equal(again.code, 0, again.stderr);
  assert.deepEqual(answerOf(run), answer, 'a later write leaves the answer as it is');
});

test('a driven answer recorded flat is still refused with no mark in the request, another answer\'s mark, or one the gate does not take', t => {
  const mark = 'mark: {version: v002, direction: bold}';
  const cases = [
    ['no mark', ['option: choose-direction', 'answered_by: dana'], 'state-mark-missing'],
    ['another person\'s answer', ['option: choose-direction', mark, 'answered_by: robin'], 'state-mark-missing'],
    ['another option', ['option: stop-design', mark, 'answered_by: dana'], 'state-mark-missing'],
    ['a direction not listed', ['option: choose-direction', 'mark: {version: v002, direction: zigzag}', 'answered_by: dana'], 'state-mark-unknown'],
    ['a version not the drawn one', ['option: choose-direction', 'mark: {version: v001, direction: bold}', 'answered_by: dana'], 'state-mark-unknown'],
    ['a key of its own', ['option: choose-direction', 'mark: {version: v002, direction: bold, "marked by": dana}', 'answered_by: dana'], 'state-mark-invalid'],
  ];
  for (const [name, given, code] of cases) {
    const run = atDirections(t, DRIVEN);
    drivenFold(run, given);
    const before = fs.readFileSync(run.state, 'utf8');
    const result = send(run, {});
    assert.equal(result.code, 1, name);
    assert.match(result.stderr, new RegExp(`^${code}: `, 'm'), name);
    assert.equal(fs.readFileSync(run.state, 'utf8'), before, `${name}: nothing written`);
  }
});

test('the marking continue without a mark is refused state-mark-missing, and nothing is written', t => {
  const run = atDirections(t);
  const before = fs.readFileSync(run.state, 'utf8');
  const result = send(run, marked({ option: 'choose-direction' }));
  assert.equal(result.code, 1);
  assert.match(result.stderr, /^state-mark-missing: /m);
  assert.equal(fs.readFileSync(run.state, 'utf8'), before);
});

test('a mark out of shape, with a key of its own, or on an option that takes none is refused state-mark-invalid', t => {
  const run = atDirections(t);
  const cases = [
    { option: 'choose-direction', mark: 'calm' },
    { option: 'choose-direction', mark: { direction: 'calm' } },
    { option: 'choose-direction', mark: { version: 'v002', direction: '' } },
    { option: 'choose-direction', mark: { version: 'v002', direction: 'calm', marked_by: 'dana' } },
    { option: 'choose-direction', mark: { version: 'v002', direction: 'calm', pins: [{ screen: 'calm-list' }] } },
    { option: 'choose-direction', mark: { version: 'v002', direction: 'calm', pins: [{ screen: 'calm-list', words: 'two\nlines' }] } },
    { option: 'choose-direction', mark: { version: 'v002', direction: 'calm', remarks: [''] } },
    { option: 'stop-design', mark: { version: 'v002', direction: 'calm' } },
  ];
  for (const decision of cases) {
    const result = send(run, marked(decision));
    assert.equal(result.code, 1, JSON.stringify(decision));
    assert.match(result.stderr, /^state-mark-invalid: /m, JSON.stringify(decision));
  }
  assert.equal(statusOf(run), 'pending');
});

test('a direction not listed, a version that is not the drawn one or a pin on a screen not drawn is refused state-mark-unknown', t => {
  const run = atDirections(t);
  for (const mark of [
    { version: 'v002', direction: 'zigzag' },
    { version: 'v001', direction: 'calm' },
    { version: null, direction: 'calm' },
    { version: 'v002', direction: 'calm', pins: [{ screen: 'nowhere', words: 'Too dense' }] },
  ]) {
    const result = send(run, marked({ option: 'choose-direction', mark }));
    assert.equal(result.code, 1, JSON.stringify(mark));
    assert.match(result.stderr, /^state-mark-unknown: /m, JSON.stringify(mark));
  }
});

test('a remark is kept on the open gate, stamped as the person\'s, the gate still asked; the mark that follows keeps it', t => {
  const run = atDirections(t);
  const first = send(run, { node_summaries: { [GATE]: { decisions: [{ decision: 'The list feels too dense', remark: true }] } } });
  assert.equal(first.code, 0, first.stderr);
  assert.equal(statusOf(run), 'pending', 'no status change');
  const [remark] = readState(run).node_summaries[GATE].decisions;
  assert.equal(remark.remark, true);
  assert.equal(remark.by, 'operator');
  assert.equal(remark.answered_by, OPERATOR);
  assert.equal(remark.via, 'terminal');
  assert.equal(typeof remark.at, 'string');
  assert.equal(Object.hasOwn(remark, 'option'), false);

  const second = send(run, { node_summaries: { [GATE]: { decisions: [{ decision: 'Bold reads louder than I like', remark: true }] } } });
  assert.equal(second.code, 0, second.stderr);
  const brief = verb(['gate-brief', `--state=${run.state}`, `--node=${GATE}`]);
  assert.doesNotMatch(brief.stdout, /already answered/i, 'the gate is still asked');

  const answered = send(run, marked({ option: 'choose-direction', mark: { version: 'v002', direction: 'calm' } }));
  assert.equal(answered.code, 0, answered.stderr);
  const mark = markOf({ doc: readState(run), gate: GATE });
  assert.equal(mark.direction, 'calm');
  assert.deepEqual(mark.remarks, ['The list feels too dense', 'Bold reads louder than I like']);
});

test('a remark on a step, on an answered gate, with no words or carrying an option is refused state-remark-invalid', t => {
  const run = atDirections(t);
  const cases = [
    ['sketches', { decision: 'Too dense', remark: true }],
    [GATE, { decision: '  ', remark: true }],
    [GATE, { decision: 'Too dense', remark: true, option: 'choose-direction' }],
    [GATE, { decision: 'Too dense', remark: 'yes' }],
  ];
  for (const [node, item] of cases) {
    const result = send(run, { node_summaries: { [node]: { decisions: [item] } } });
    assert.equal(result.code, 1, JSON.stringify(item));
    assert.match(result.stderr, /^state-remark-invalid: /m, JSON.stringify(item));
  }
  assert.equal(send(run, marked({ option: 'choose-direction', mark: { version: 'v002', direction: 'calm' } })).code, 0);
  const late = send(run, { node_summaries: { [GATE]: { decisions: [{ decision: 'One more thought', remark: true }] } } });
  assert.equal(late.code, 1);
  assert.match(late.stderr, /^state-remark-invalid: /m);
});

const NOTE = '.ask.result.json';
const USED = '.ask.result.used.json';
const at = '2026-12-15T12:00:00.000Z';
const placeNote = (run, note) => fs.writeFileSync(path.join(run.dir, NOTE), `${JSON.stringify(note)}\n`);

test('a remark typed through Copilot\'s or Codex\'s free text is kept and the note is not retired as an answer; the gate is then answered', t => {
  for (const shipped of ['copilot', 'codex']) {
    const run = atDirections(t);
    placeNote(run, { outcome: 'person', at, questions: ['decision'], answers: 'The list feels too dense', typed: ['decision'] });
    const remark = writeState({ state: run.state, patch: { node_summaries: { [GATE]: { decisions: [{ decision: 'The list feels too dense', remark: true }] } } }, shipped });
    assert.equal(remark.ok, true, `${shipped}: ${JSON.stringify(remark.errors)}`);
    assert.equal(statusOf(run), 'pending', shipped);
    assert.equal(fs.existsSync(path.join(run.dir, NOTE)), true, `${shipped}: the note is not retired by a remark`);

    placeNote(run, { outcome: 'person', at, questions: ['decision'], answers: 'choose-direction/calm' });
    const answered = writeState({ state: run.state, patch: marked({ option: 'choose-direction', mark: { version: 'v002', direction: 'calm' } }), shipped });
    assert.equal(answered.ok, true, `${shipped}: ${JSON.stringify(answered.errors)}`);
    assert.equal(fs.existsSync(path.join(run.dir, USED)), true, `${shipped}: the answer retires the note`);
    assert.deepEqual(markOf({ doc: readState(run), gate: GATE }).remarks, ['The list feels too dense']);
  }
});

test('a direction row picked on Copilot does not cover a write that marks another direction, nor a row of no option of the gate', t => {
  for (const value of ['choose-direction/calm', 'pick-direction/bold']) {
    const run = atDirections(t);
    placeNote(run, { outcome: 'person', at, questions: ['decision'], answers: value });
    const before = fs.readFileSync(run.state, 'utf8');
    const refused = writeState({ state: run.state, patch: marked({ option: 'choose-direction', mark: { version: 'v002', direction: 'bold' } }), shipped: 'copilot' });
    assert.equal(refused.ok, false, value);
    assert.equal(refused.errors[0].code, 'state-answer-needs-person', value);
    assert.equal(fs.readFileSync(run.state, 'utf8'), before, 'nothing written');
  }
});
