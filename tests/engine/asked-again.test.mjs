import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE, FIXTURES, freeze, landedRequest, readState, run as runScript, scratch, suspendingEngine, variantRoot, verb } from '../helpers.mjs';
import { displayOf, revisedAskOf } from '../../plugins/maister/skills/workflow-engine/scripts/lib/display.mjs';

// A checkpoint that comes back after its own change asks the question its
// definition gives for that, `display.revised_asks`; and a run in flight goes on
// when such words, a title or a label change in the file it reads. The run is
// the review loop of `gate-revise.test.mjs`.

const LOOP = fs.readFileSync(path.join(FIXTURES, 'definitions/revise.yml'), 'utf8').replace(/\r\n/g, '\n');
const GUIDE = path.join(FIXTURES, 'definitions/revise.md');
const GATE = 'review-approval';
const LAST = 'final-approval';
const PLAIN = 'Review complete. Publish the draft?';
const AGAIN = 'The draft is back after your note. Publish it?';
const PART = "Keep the card and the deposit's days with the booking";

/** The loop with a `part` input and `display` lines, written where the run reads it. */
function definition(run, display, edit = text => text) {
  const file = path.join(run.root, '.maister/workflows/revise.yml');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.copyFileSync(GUIDE, file.replace(/\.yml$/, '.md'));
  fs.writeFileSync(file, `${edit(LOOP).replace('\nnodes:\n', '\ninputs:\n  part: {type: string, required: false}\nnodes:\n').trimEnd()}\n${display.map(line => `  ${line}\n`).join('')}`);
  return file;
}
const REVISED = ['revised_asks:', `  ${GATE}: "${AGAIN}"`];
const PART_ASK = ['part_asks:', `  ${GATE}: "The draft for “\${inputs.part}” is ready. Publish it?"`];

function call(run, args, stdin) {
  const result = runScript(run.engine, [args[0], `--state=${run.state}`, ...args.slice(1)], stdin);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.doesNotMatch(result.stderr, /graph-drift/);
  return result.stdout;
}

function toGate(run) {
  call(run, ['write-state'], { nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Drafted.' } } });
  call(run, ['write-state'], { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } });
  call(run, ['write-state'], { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed the draft.' } } });
}

function atGate(t, display, { inputs = null, driven = false, edit } = {}) {
  const run = { ...scratch(t), engine: driven ? suspendingEngine(t) : ENGINE };
  freeze(run, { definition: definition(run, display, edit), inputs, orchestrator: driven ? { driver: { kind: 'cockpit', cwd: '/work' } } : {} });
  toGate(run);
  return run;
}

const checkpointOf = (run, node = GATE) => JSON.parse(call(run, ['gate-brief', `--node=${node}`, '--checkpoint']));
const requestOf = (run, node = GATE) => JSON.parse(call(run, ['gate-brief', `--node=${node}`, '--request']));
const revise = (run, node = GATE, option = 'send-back') => call(run, ['gate-revise', `--node=${node}`, `--option=${option}`], { note: 'Tighten it' });
const answer = (run, node, option) => call(run, ['write-state', '--next'], { nodes: { [node]: { status: 'completed' } }, node_summaries: { [node]: { decisions: [{ option }] } } });
/** The question as the picker asks it, on Claude Code or the host that takes a message. */
function pickedOf(run, engine = run.engine, flags = ['--picker=rich']) {
  const text = call({ ...run, engine }, ['gate-brief', `--node=${GATE}`, '--ask', ...flags]);
  const picker = JSON.parse(text.slice(text.indexOf('\n\n{') + 2));
  return picker.message ?? picker.questions[0].question;
}

test('a checkpoint its own change sent back asks the revised question, in the picker and the request, until it is answered', t => {
  const run = atGate(t, REVISED);
  assert.deepEqual([checkpointOf(run).ask, requestOf(run).question], [PLAIN, PLAIN], 'the first asking');
  revise(run);
  toGate(run);
  assert.deepEqual([checkpointOf(run).ask, requestOf(run).question], [AGAIN, AGAIN]);
  assert.ok(pickedOf(run).includes(AGAIN));
  assert.ok(pickedOf(run, path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs'), []).includes(AGAIN));

  // Continued, then reset by another checkpoint's change: the last answer here was no change.
  answer(run, GATE, 'publish-draft');
  call(run, ['write-state'], { nodes: { publish: { status: 'completed' } }, node_summaries: { publish: { summary: 'Published.' } } });
  revise(run, LAST, 'redo-draft');
  toGate(run);
  assert.equal(checkpointOf(run).ask, PLAIN);
});

test('a checkpoint with no revised question asks its own again', t => {
  const run = atGate(t, []);
  revise(run);
  toGate(run);
  assert.equal(checkpointOf(run).ask, PLAIN);
});

const FIRST = 'Here is what the draft says. Publish it?';
const ASKS = ['asks:', `  ${GATE}: "${FIRST}"`];

test('a question of the definition\'s own is asked in place of the title, until the change it asks for; the title stays the gate\'s name', t => {
  const run = atGate(t, [...ASKS, ...REVISED]);
  assert.deepEqual([checkpointOf(run).ask, requestOf(run).question], [FIRST, FIRST]);
  assert.ok(pickedOf(run).includes(FIRST), pickedOf(run));
  revise(run);
  toGate(run);
  assert.equal(checkpointOf(run).ask, AGAIN);
  const part = atGate(t, [...ASKS, ...PART_ASK], { inputs: { part: 'Billing' } });
  assert.equal(checkpointOf(part).ask, 'The draft for “Billing” is ready. Publish it?', 'a part\'s question names the part');
});

test('a layer that titles the gate drops the question of the layer before, unless it gives its own', () => {
  const definition = { display: { titles: { g: 'Approve' }, asks: { g: FIRST, h: 'Go on?', bad: '${inputs.part}?' } } };
  const asked = (...overlays) => ({ ...displayOf({ definition, overlays: overlays.map(display => ({ display })) }).asks });
  assert.deepEqual(asked(), { g: FIRST, h: 'Go on?' });
  assert.deepEqual(asked({ titles: { g: 'Check the draft' } }), { h: 'Go on?' });
  assert.deepEqual(asked({ titles: { g: 'Check the draft' }, asks: { g: 'All well?' } }), { g: 'All well?', h: 'Go on?' });
});

test('a run given a part keeps the part named, in quotation marks, however long its name', t => {
  const run = atGate(t, [...PART_ASK, ...REVISED], { inputs: { part: PART } });
  const first = `The draft for “${PART}” is ready. Publish it?`;
  assert.deepEqual([checkpointOf(run).ask, requestOf(run).question], [first, first]);
  assert.ok(pickedOf(run).includes(first), pickedOf(run));
  revise(run);
  toGate(run);
  const again = `Part “${PART}”: ${AGAIN}`;
  assert.deepEqual([checkpointOf(run).ask, requestOf(run).question], [again, again]);
  assert.ok(pickedOf(run).includes(again));

  // A gate that never names the part asks the revised question as it is.
  const display = displayOf({ definition: { display: { revised_asks: { other: 'Back. Go on?', bad: '${inputs.part} is back?' } } } });
  assert.equal(revisedAskOf(display, 'other', PART), 'Back. Go on?');
  assert.equal(revisedAskOf(display, 'bad', PART), null, 'a reference never reaches a reader');
});

test('validate refuses a revised question a person could not be shown, and warns of one that is never asked', t => {
  const validated = (display) => {
    const run = scratch(t);
    const { code, stdout } = verb(['validate', `--definition=${definition(run, display)}`]);
    return { code, report: JSON.parse(stdout) };
  };
  for (const [lines, where] of [
    [['revised_asks:', `  ${GATE}: "\${inputs.part} is back?"`], `display.revised_asks.${GATE}`],
    [['revised_asks:', `  ${GATE}: "It is\\nback?"`], `display.revised_asks.${GATE}`],
    [['revised_asks: [a]'], 'display.revised_asks'],
    [['asks: [a]'], 'display.asks'],
    [['asks:', `  ${GATE}: "\${inputs.part}?"`], `display.asks.${GATE}`],
  ]) {
    const { code, report } = validated(lines);
    assert.equal(code, 1);
    assert.deepEqual(report.errors.map(error => error.path), [where]);
  }
  assert.deepEqual(validated(REVISED).report.warnings.filter(each => each.startsWith('revised')), []);
  const { code, report } = validated(['revised_asks:', '  draft: "Back?"', '  ghost: "Back again?"']);
  assert.equal(code, 0);
  assert.deepEqual(report.warnings.filter(each => each.startsWith('revised')).sort(), ['revised-ask-unknown-node:display.revised_asks.draft:draft', 'revised-ask-unknown-node:display.revised_asks.ghost:ghost']);
  assert.ok(validated(['asks:', '  draft: "Go?"']).report.warnings.includes('ask-unknown-node:display.asks.draft:draft'));
  const run = scratch(t);
  const plain = verb(['validate', `--definition=${definition(run, REVISED, text => text.replace('      send-back: {effect: revise, reruns: draft}\n', '').replace('send-back: "Send back with notes", ', ''))}`]);
  assert.ok(JSON.parse(plain.stdout).warnings.includes(`revised-ask-no-revise:display.revised_asks.${GATE}:${GATE}`), plain.stdout);
});

// ---------------------------------------------------------------------------
// a run in flight while the words change
// ---------------------------------------------------------------------------

/** Every kind of display text a release may reword: a title, a label, the part ask and the revised question. */
const REWORD = text => text.replace('publish: Publish\n', 'publish: Finishing up\n').replace('publish-draft: Publish,', 'publish-draft: Finish up,');
const OLD = ['part_asks:', `  ${GATE}: "\${inputs.part}'s draft is ready. Publish it?"`];
const NEW = [...ASKS, ...PART_ASK, ...REVISED];
const hashOf = file => JSON.parse(verb(['resolve', `--definition=${file}`]).stdout).graph_hash;

test('a changed title, label, part question and revised question leave the graph hash alone; a changed ask moves it', t => {
  const run = scratch(t);
  const before = hashOf(definition(run, OLD));
  assert.match(before, /^sha256:/);
  assert.equal(hashOf(definition(run, NEW, REWORD)), before);
  assert.notEqual(hashOf(definition(run, NEW, text => text.replace(PLAIN, 'Publish it?'))), before);
});

test('files replaced, in a terminal: the run resumes, asks in the new words, is sent back, and finishes', t => {
  const run = atGate(t, OLD, { inputs: { part: 'Billing' } });
  assert.equal(checkpointOf(run).ask, "Billing's draft is ready. Publish it?");
  definition(run, NEW, REWORD);
  assert.match(call(run, ['resume-check', '--no-open']), new RegExp(`"step": "${GATE}"`));
  const checkpoint = checkpointOf(run);
  assert.equal(checkpoint.ask, 'The draft for “Billing” is ready. Publish it?');
  assert.deepEqual([checkpoint.next.title, checkpoint.options[0].id, checkpoint.options[0].label], ['Finishing up', 'publish-draft', 'Finish up']);
  revise(run);
  toGate(run);
  assert.equal(checkpointOf(run).ask, `Part “Billing”: ${AGAIN}`);
  finishes(run, () => answer(run, GATE, 'publish-draft'));
});

test('files replaced, under a driver: a request already written keeps its words and is answered by its option id, and the run finishes', t => {
  const run = atGate(t, OLD, { inputs: { part: 'Billing' }, driven: true });
  call(run, ['gate-request', `--node=${GATE}`]);
  const written = landedRequest(run, GATE);
  assert.equal(written.question, "Billing's draft is ready. Publish it?");
  definition(run, NEW, REWORD);
  call(run, ['resume-check', '--no-open']);
  assert.deepEqual(landedRequest(run, GATE), written);
  finishes(run, () => {
    // What a driver's answer leaves behind.
    const state = fs.readFileSync(run.state, 'utf8').replace(/^ {2}gate_pending: .*$/m, '  gate_pending: null').replace(new RegExp(`^( {4}${GATE}: \\{kind: gate, status: )\\w+`, 'm'), '$1completed');
    fs.writeFileSync(run.state, `${state}  ${GATE}:\n    decisions:\n      - {option: ${written.options[0].id}, answered_by: dana, at: "2026-01-05T09:05:00Z", via: cockpit}\n    status: completed\n`);
    return call(run, ['write-state', '--next'], {});
  });
});

/** Take the run from its checkpoint to its end. */
function finishes(run, goOn) {
  assert.match(goOn(), /^next: publish/m);
  call(run, ['write-state'], { nodes: { publish: { status: 'completed' } }, node_summaries: { publish: { summary: 'Published.' } } });
  assert.equal(requestOf(run, LAST).question, 'Published. Close the run?');
  answer(run, LAST, 'close');
  call(run, ['write-state'], { task: { status: 'completed' } });
  call(run, ['run-complete']);
  assert.equal(readState(run).task.status, 'completed');
}
