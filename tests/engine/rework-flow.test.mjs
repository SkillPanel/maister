import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE, agyEngine, codexEngine, delegating, freeze, landedRequest, maskRoot, opencodeEngine, readState, run as runScript, scratch, scratchTree, suspendingEngine, variantRoot, verb, write as writeState } from '../helpers.mjs';
import { flow } from '../../plugins/maister/lib/canonical.mjs';

// The whole driven flow of a change to a question set, through the stand-in
// request writer: a marked set is asked with `rework: {kind}`, the answer picks
// one question and sends a change, the step's follow-up holds only the question
// the change reopened, and the checkpoint after the step lists the change among
// the person's choices. A change that leaves nothing open is recorded and sent
// no request, and the run goes on to the checkpoint.

const COCKPIT = { kind: 'cockpit', cwd: '/work', features: ['question-sets'] };
const WHO = { answered_by: 'dana', at: '2026-01-05T09:12:00Z', via: 'cockpit' };
const NOTE = 'Cover the tests too.';

const DEFINITION = `name: rework-flow
version: 1
description: "Scopes the work, then asks whether to go on."
nodes:
  scoping:
    uses: direct:scoping
    needs: []
  approval:
    type: gate
    needs: [scoping]
    ask: "Scoping complete. Continue?"
    options:
      continue: continue
      stop-here: stop
`;

const PROSE = `# Rework flow — node prose

## \`scoping\`

Settle what the work covers.

**With question sets** (rework, \`scope-questions\`): asked through a driver. Default: the narrower scope.

**Without question sets** (\`scope-questions\`): the narrower scope, recorded as the node's assumption.
`;

const write = (run, patch) => writeState(run, delegating(patch));
const keepOrDrop = id => ({ id, question: `Should ${id} stay in the work?`, options: [{ id: 'keep', label: 'Keep it (Recommended)' }, { id: 'drop', label: 'Drop it' }] });
const setOf = (ids, extra = {}) => ({ questions: ids.map(keepOrDrop), ...extra });

/** A run of a definition whose `scoping` node asks one marked set, running under a cockpit that carries question sets. */
function scoping(t) {
  const root = scratchTree(t, { 'rework-flow.yml': DEFINITION, 'rework-flow.md': PROSE });
  const run = scratch(t, { name: '2026-01-05-rework-flow' });
  freeze(run, { definition: path.join(root, 'rework-flow.yml'), orchestrator: { driver: COCKPIT } });
  write(run, { nodes: { scoping: { status: 'running' } } });
  return run;
}

/** `gate-request` for `scoping` with `set`, through the stand-in writer. */
function ask(engine, run, set) {
  const file = path.join(run.dir, '.state-patch.json');
  fs.writeFileSync(file, JSON.stringify(set));
  return runScript(engine, ['gate-request', `--state=${run.state}`, '--node=scoping', `--patch-file=${file}`]);
}

/** Answer the landed request as the driver does: the answer block into the request file as YAML, the node running, the marker null, then the node's answer. */
function answer(run, block) {
  const requestFile = path.join(run.dir, 'gates/scoping.request.yml');
  const request = { ...landedRequest(run, 'scoping'), answer: { ...block, ...WHO } };
  fs.writeFileSync(requestFile, Object.entries(request).map(([key, value]) => `${key}: ${flow(value, key)}\n`).join(''));
  const text = fs.readFileSync(run.state, 'utf8')
    .replace(/^( {4}scoping: \{.*?)status: suspended/m, '$1status: running')
    .replace(/^( {2}gate_pending: ).*$/m, '$1null');
  fs.writeFileSync(run.state, text);
  write(run, { node_summaries: { scoping: { answer: { ...block, ...WHO } } } });
}

const decisionsOf = run => JSON.parse(JSON.stringify(readState(run).node_summaries.scoping.decisions));

test('a change through a marked set: the follow-up asks only the reopened question, and the checkpoint lists the change', t => {
  const engine = suspendingEngine(t);
  const run = scoping(t);

  const first = ask(engine, run, setOf(['scope-breadth', 'scope-depth']));
  assert.equal(first.code, 0, first.stderr);
  const request = landedRequest(run, 'scoping');
  assert.deepEqual(request.rework, { kind: 'questions' });
  assert.equal(request.round, 1);

  answer(run, { answers: { 'scope-breadth': 'keep' }, rework: { note: NOTE } });
  const recorded = decisionsOf(run);
  assert.deepEqual(recorded.map(item => item.question_id), ['scope-breadth', 'scoping-rework']);
  assert.equal(recorded[0].answer, 'Keep it');
  assert.equal(recorded[1].rework, true);
  assert.equal(recorded[1].by, 'operator');
  assert.equal(recorded[1].answer, NOTE);

  // The follow-up asks the question the change reopened, and an answered one not listed is refused.
  const unlisted = ask(engine, run, setOf(['scope-breadth', 'scope-depth']));
  assert.equal(unlisted.code, 1, unlisted.stdout);
  assert.match(unlisted.stderr, /^gate-brief-not-reopened: .*scope-breadth/);
  const listed = ask(engine, run, setOf(['scope-breadth', 'scope-depth'], { reopened: ['scope-breadth'] }));
  assert.equal(listed.code, 0, listed.stderr);
  const followUp = landedRequest(run, 'scoping');
  assert.equal(followUp.round, 2);
  assert.deepEqual(followUp.questions.map(question => question.id), ['scope-breadth', 'scope-depth']);

  answer(run, { answers: { 'scope-breadth': 'drop', 'scope-depth': 'keep' } });
  const folded = decisionsOf(run);
  assert.equal(folded.filter(item => item.rework === true).length, 1, 'the change record stays');
  assert.deepEqual(folded.filter(item => item.question_id === 'scope-breadth').map(item => item.answer), ['Drop it'], 'the reopened answer replaces the earlier one');
  assert.equal(folded.find(item => item.question_id === 'scope-depth').answer, 'Keep it');

  write(run, {
    nodes: { scoping: { status: 'completed' } },
    node_summaries: { scoping: { summary: 'Scoped against the change.' } },
  });
  const checkpoint = verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--checkpoint']);
  assert.equal(checkpoint.code, 0, checkpoint.stderr);
  const { operator } = JSON.parse(checkpoint.stdout).decisions;
  assert.equal(operator.count, 3, 'the two answers in effect and the change are the person\'s three choices');
});

test('a change that leaves nothing open is recorded by the run, asks nothing, and the run goes on to the checkpoint', t => {
  const engine = suspendingEngine(t);
  const run = scoping(t);
  const first = ask(engine, run, setOf(['scope-breadth']));
  assert.equal(first.code, 0, first.stderr);
  answer(run, { rework: { note: 'Nothing to cover after all.' } });

  const settled = 'Nothing left to decide after the change: the scope stays as it was';
  write(run, {
    nodes: { scoping: { status: 'completed' } },
    node_summaries: { scoping: { summary: 'Applied the change; nothing was left open.', decisions: [{ decision: settled, by: 'run' }] } },
  });
  const decisions = decisionsOf(run);
  assert.deepEqual(decisions.map(item => item.by), ['operator', 'run']);
  assert.equal(decisions[1].decision, settled);
  assert.equal(fs.readdirSync(path.join(run.dir, 'gates')).filter(name => name.endsWith('.request.yml')).length, 1, 'no second request was written');

  const checkpoint = verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--checkpoint']);
  assert.equal(checkpoint.code, 0, checkpoint.stderr);
  assert.match(checkpoint.stdout, /Nothing left to decide after the change/);
});

// ---------------------------------------------------------------------------
// the change line by line: asked, replied to, shown
// ---------------------------------------------------------------------------

// Two steps that each ask a marked set before one checkpoint, which can send
// the run back to the first, and a second checkpoint further on.
const LINES_DEFINITION = `name: set-lines
version: 1
description: "Scopes and details the work, asks, builds it and asks again."
nodes:
  scoping:
    uses: direct:scoping
    needs: []
  detailing:
    uses: direct:detailing
    needs: [scoping]
  approval:
    type: gate
    needs: [detailing]
    ask: "Scoping complete. Continue?"
    options:
      continue: continue
      send-back: {effect: revise, reruns: scoping}
      stop-here: stop
  build:
    uses: direct:build
    needs: [approval]
  final-approval:
    type: gate
    needs: [build]
    ask: "Built. Close the run?"
    options:
      close: continue
      stop-here: stop
`;

const LINES_PROSE = `# Set lines — node prose

## \`scoping\`

Settle what the work covers.

**With question sets** (rework, \`scope-questions\`): asked through a driver. Default: the narrower scope.

**Without question sets** (\`scope-questions\`): the narrower scope, recorded as the node's assumption.

## \`detailing\`

Settle the details.

**With question sets** (rework, \`detail-questions\`): asked through a driver. Default: the shorter list.

**Without question sets** (\`detail-questions\`): the shorter list, recorded as the node's assumption.

## \`build\`

Build it.
`;

const LATER = { answered_by: 'dana', at: '2026-01-05T10:00:00Z', via: 'cockpit' };
const TWO = 'Cover the tests too\n\n  Drop the export  ';

function linesRun(t) {
  const root = scratchTree(t, { 'set-lines.yml': LINES_DEFINITION, 'set-lines.md': LINES_PROSE });
  const run = scratch(t, { name: '2026-01-05-set-lines' });
  freeze(run, { definition: path.join(root, 'set-lines.yml'), orchestrator: { driver: COCKPIT } });
  write(run, { nodes: { scoping: { status: 'running' } } });
  return run;
}

/** Ask `ids` of `node`'s set, call `waiting`, and answer as the driver does, with `beside` in the same write; returns the write that recorded the answer. */
function roundOf(engine, run, node, ids, block, { who = WHO, extra = {}, beside = {}, waiting = () => {} } = {}) {
  const asked = askOf(engine, run, node, ids, extra);
  waiting();
  const file = path.join(run.dir, `gates/${node}.request.yml`);
  // The writer reads the questions here and the answer from the patch, so a note's line breaks need no block scalar.
  const kept = { ...block, ...who, ...(block.rework ? { rework: { note: block.rework.note.replace(/\n/g, ' ') } } : {}) };
  fs.writeFileSync(file, Object.entries({ ...asked, answer: kept }).map(([key, value]) => `${key}: ${flow(value, key)}\n`).join(''));
  fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8')
    .replace(new RegExp(`^( {4}${node}: \\{.*?)status: suspended`, 'm'), '$1status: running')
    .replace(/^( {2}gate_pending: ).*$/m, '$1null'));
  return write(run, { node_summaries: { [node]: { answer: { ...block, ...who }, ...beside } } });
}

/** The request `node`'s follow-up lands. */
function askOf(engine, run, node, ids, extra = {}) {
  const file = path.join(run.dir, '.state-patch.json');
  fs.writeFileSync(file, JSON.stringify(setOf(ids, extra)));
  const result = runScript(engine, ['gate-request', `--state=${run.state}`, `--node=${node}`, `--patch-file=${file}`]);
  assert.equal(result.code, 0, result.stderr);
  return landedRequest(run, node);
}

const summaryOf = (run, node = 'scoping') => JSON.parse(JSON.stringify(readState(run).node_summaries[node]));
const reply = (run, replies, node = 'scoping') => write(run, { node_summaries: { [node]: { change_replies: replies } } });
const closes = (run, node = 'scoping', more = {}) => write(run, { nodes: { [node]: { status: 'completed' } }, node_summaries: { [node]: { summary: `Did ${node}.`, ...more } } });
const opens = (run, node) => write(run, { nodes: { [node]: { status: 'running' } } });
const linesIn = text => text.split('\n').filter(line => /^(asked|replies|record): /.test(line));
const briefOf = (run, node = 'scoping') => {
  const result = verb(['node-brief', `--state=${run.state}`, `--node=${node}`]);
  assert.equal(result.code, 0, result.stderr);
  return result.stdout;
};
const checkpointAt = (run, gate, form = '--checkpoint') => {
  const result = verb(['gate-brief', `--state=${run.state}`, `--node=${gate}`, form]);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
};
const warned = result => result.stderr.split('\n').map(line => /^warning: ([a-z-]+)/.exec(line)?.[1]).filter(Boolean);

test('a one-line change is asked, replied to, and shown on the follow-up request and its checkpoint', t => {
  const engine = suspendingEngine(t);
  const run = linesRun(t);
  const recorded = roundOf(engine, run, 'scoping', ['scope-breadth'], { rework: { note: NOTE } });
  const shown = linesIn(recorded.stdout);
  assert.deepEqual(shown[0], `asked: 1. ${NOTE}`);
  assert.match(shown[1], /^replies: record node_summaries\.scoping\.change_replies before you ask again/);
  reply(run, [{ line: 1, result: 'done' }]);
  assert.deepEqual(summaryOf(run).change_replies, [{ line: 1, result: 'done', round: 1, attempt: 1 }]);
  const request = askOf(engine, run, 'scoping', ['scope-breadth']);
  assert.deepEqual(request.asked, [{ line: 1, text: NOTE, result: 'done' }]);
  assert.deepEqual(request.context.checkpoint.asked, request.asked);
  assert.equal(Object.hasOwn(request, 'asked_more'), false);
});

test('each line of a change is asked by its number, and a line with no reply is shown without a result; a first request carries neither key', t => {
  const engine = suspendingEngine(t);
  const run = linesRun(t);
  const first = askOf(engine, run, 'scoping', ['scope-breadth']);
  assert.equal(Object.hasOwn(first, 'asked') || Object.hasOwn(first.context.checkpoint, 'asked'), false);
  const recorded = roundOf(engine, linesRunAgain(run), 'scoping', ['scope-breadth'], { rework: { note: TWO } });
  assert.deepEqual(linesIn(recorded.stdout).slice(0, 2), ['asked: 1. Cover the tests too', 'asked: 2. Drop the export']);
  reply(run, [{ line: 2, result: 'not_done', reason: 'The plan step owns it.' }]);
  assert.deepEqual(askOf(engine, run, 'scoping', ['scope-breadth']).asked, [
    { line: 1, text: 'Cover the tests too' },
    { line: 2, text: 'Drop the export', result: 'not_done', reason: 'The plan step owns it.' },
  ]);
});

/** The run taken off its unanswered request, so the same set is asked afresh. */
function linesRunAgain(run) {
  fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8')
    .replace(/^( {4}scoping: \{.*?)status: suspended/m, '$1status: running').replace(/^( {2}gate_pending: ).*$/m, '$1null'));
  return run;
}

test('a note past the limits is asked whole, warned of, and shown cut with the rest counted', t => {
  const engine = suspendingEngine(t);
  const run = linesRun(t);
  const note = ['x'.repeat(1200), ...Array.from({ length: 22 }, (_, index) => `point ${index + 2}`)].join('\n');
  const recorded = roundOf(engine, run, 'scoping', ['scope-breadth'], { rework: { note } });
  assert.ok(warned(recorded).includes('revise-note-long'), recorded.stderr);
  assert.equal(linesIn(briefOf(run)).filter(line => line.startsWith('asked: ')).length, 23);
  assert.ok(briefOf(run).includes('x'.repeat(1200)));
  const request = askOf(engine, run, 'scoping', ['scope-breadth']);
  assert.deepEqual([request.asked.length, request.asked_more], [20, 3]);
  assert.equal(request.context.checkpoint.asked_more, 3);
  assert.ok(request.asked[0].text.length <= 1000, 'a line is cut to the limit');
  assert.match(request.asked[0].text, /more characters in the run's record\)$/);
});

test('a second change is asked afresh, and once a follow-up is answered with no change the checkpoint carries none', t => {
  const engine = suspendingEngine(t);
  const run = linesRun(t);
  roundOf(engine, run, 'scoping', ['scope-breadth'], { rework: { note: TWO } });
  reply(run, [{ line: 1, result: 'done' }, { line: 2, result: 'done' }]);
  roundOf(engine, run, 'scoping', ['scope-breadth'], { rework: { note: 'Name the owner\nAdd a date' } }, { who: LATER });
  assert.deepEqual(linesIn(briefOf(run)).slice(0, 2), ['asked: 1. Name the owner', 'asked: 2. Add a date']);
  reply(run, [{ line: 2, result: 'done' }]);
  assert.deepEqual(summaryOf(run).change_replies, [{ line: 2, result: 'done', round: 2, attempt: 1 }]);
  roundOf(engine, run, 'scoping', ['scope-breadth'], { answers: { 'scope-breadth': 'keep' } }, { who: { ...LATER, at: '2026-01-05T11:00:00Z' } });
  assert.deepEqual(linesIn(briefOf(run)), []);
  assert.deepEqual(warned(closes(run)).filter(code => code.startsWith('change-')), []);
  closes(run, 'detailing');
  assert.equal(Object.hasOwn(checkpointAt(run, 'approval'), 'asked'), false);
});

test('a set not asked again hands its change to the next checkpoint and its request, and to no later one', t => {
  const engine = suspendingEngine(t);
  const run = linesRun(t);
  roundOf(engine, run, 'scoping', ['scope-breadth'], { rework: { note: TWO } });
  const closing = closes(run, 'scoping', { change_replies: [{ line: 1, result: 'done' }] });
  assert.match(closing.stderr, /change-reply-missing: scoping completed with no reply to line 2 of the change asked of its question set/);
  closes(run, 'detailing');
  const asked = [{ line: 1, text: 'Cover the tests too', result: 'done' }, { line: 2, text: 'Drop the export' }];
  assert.deepEqual(checkpointAt(run, 'approval').asked, asked);
  assert.deepEqual(checkpointAt(run, 'approval', '--request').asked, asked);
  write(run, { nodes: { approval: { status: 'completed' } }, node_summaries: { approval: { decisions: [{ option: 'continue', ...LATER }] } } });
  closes(run, 'build');
  assert.equal(Object.hasOwn(checkpointAt(run, 'final-approval'), 'asked'), false);
});

test('a resumed session is shown the same lines by the call the resume check gives, and so are the step\'s delegates', t => {
  const engine = suspendingEngine(t);
  const run = linesRun(t);
  const recorded = roundOf(engine, run, 'scoping', ['scope-breadth'], { rework: { note: TWO } });
  const check = JSON.parse(verb(['resume-check', `--state=${run.state}`, '--no-open']).stdout);
  assert.equal(check.step, 'scoping');
  assert.match(check.step_call, /node-brief .*--node=scoping$/);
  assert.deepEqual(linesIn(briefOf(run)), linesIn(recorded.stdout));
  const walked = verb(['write-state', `--state=${run.state}`, '--next'], { node_summaries: { scoping: { answer: { rework: { note: TWO }, ...WHO } } } });
  assert.equal(walked.code, 0, walked.stderr);
  assert.equal(linesIn(walked.stdout).length, 3, 'printed once, whether or not the write walks on');
  assert.match(verb(['prior-context', `--state=${run.state}`]).stdout, /1\. Cover the tests too\n2\. Drop the export/);
});

test('a change recorded before replies existed is shown without them, and a reply where nothing was asked is still left out', t => {
  const run = linesRun(t);
  const unasked = reply(run, [{ line: 1, result: 'done' }]);
  assert.deepEqual(warned(unasked).filter(code => code.startsWith('change-')), ['change-reply-unasked']);
  assert.equal(Object.hasOwn(readState(run).node_summaries?.scoping ?? {}, 'change_replies'), false);
  const change = { decision: `Asked for a change: ${NOTE}`, by: 'operator', rework: true, question_id: 'scoping-rework', question: 'What?', answer: NOTE, recommended: null, as_recommended: null, round: 1, attempt: 1, ...WHO };
  fs.appendFileSync(run.state, fs.readFileSync(run.state, 'utf8').includes('\nnode_summaries:') ? '' : 'node_summaries:\n');
  write(run, { nodes: { scoping: { status: 'completed' } }, node_summaries: { scoping: { summary: 'Scoped.', decisions: [change] } } });
  closes(run, 'detailing');
  assert.deepEqual(checkpointAt(run, 'approval').asked, [{ line: 1, text: NOTE }]);
});

test('a checkpoint\'s change and a set\'s stand in one list, and each reply is stamped with the change its line belongs to', t => {
  const engine = suspendingEngine(t);
  const run = linesRun(t);
  closes(run);
  closes(run, 'detailing');
  const sent = runScript(engine, ['gate-revise', `--state=${run.state}`, '--node=approval', '--option=send-back'], { note: 'Tighten it\nSplit it', ...WHO });
  assert.equal(sent.code, 0, sent.stderr);
  opens(run, 'scoping');
  roundOf(engine, run, 'scoping', ['scope-breadth'], { rework: { note: TWO } }, { who: LATER });
  assert.deepEqual(linesIn(briefOf(run)).slice(0, 4), ['asked: 1. Tighten it', 'asked: 2. Split it', 'asked: 3. Cover the tests too', 'asked: 4. Drop the export']);
  assert.match(verb(['prior-context', `--state=${run.state}`]).stdout, /3\. Cover the tests too\n4\. Drop the export/, 'a delegate reads the same numbers');
  closes(run, 'scoping', { change_replies: [{ line: 1, result: 'done' }, { line: 2, result: 'done' }, { line: 4, result: 'done' }] });
  const held = [{ line: 1, result: 'done', gate: 'approval', revision: 1 }, { line: 2, result: 'done', gate: 'approval', revision: 1 }, { line: 2, result: 'done', round: 1, attempt: 2 }];
  assert.deepEqual(summaryOf(run).change_replies, held);
  reply(run, [{ line: 3, result: 'partly', reason: 'Only the unit tests.' }]);
  opens(run, 'detailing');
  roundOf(engine, run, 'detailing', ['detail-list'], { rework: { note: 'Shorten the list' } }, { who: { ...LATER, at: '2026-01-05T11:00:00Z' } });
  closes(run, 'detailing', { change_replies: [{ line: 1, result: 'done' }] });
  assert.deepEqual(checkpointAt(run, 'approval').asked, [
    { line: 1, text: 'Tighten it', result: 'done' }, { line: 2, text: 'Split it', result: 'done' },
    { line: 3, text: 'Cover the tests too', result: 'partly', reason: 'Only the unit tests.' }, { line: 4, text: 'Drop the export', result: 'done' },
    { line: 5, text: 'Shorten the list', result: 'done' },
  ]);
});

test('a later step with a change to its own set finishes a checkpoint\'s line only by naming the checkpoint', t => {
  const engine = suspendingEngine(t);
  const run = linesRun(t);
  closes(run);
  closes(run, 'detailing');
  runScript(engine, ['gate-revise', `--state=${run.state}`, '--node=approval', '--option=send-back'], { note: 'Tighten it\nSplit it', ...WHO });
  closes(run, 'scoping', { change_replies: [{ line: 1, result: 'partly', reason: 'The details are next.' }, { line: 2, result: 'done', reason: 'Two parts.' }] });
  opens(run, 'detailing');
  roundOf(engine, run, 'detailing', ['detail-list'], { rework: { note: 'Shorten the list' } }, { who: LATER });
  assert.match(briefOf(run, 'detailing'), /^asked: 1\. Shorten the list\n[^]*^unfinished: 1\. Tighten it — partly, by scoping: The details are next\.$/m);
  closes(run, 'detailing', { change_replies: [{ line: 1, result: 'done', reason: 'Four items.' }, { line: 1, gate: 'approval', result: 'done', reason: 'Every part is shorter.' }] });
  assert.deepEqual(checkpointAt(run, 'approval').asked, [
    { line: 1, text: 'Tighten it', result: 'done', reason: 'Every part is shorter.' }, { line: 2, text: 'Split it', result: 'done', reason: 'Two parts.' },
    { line: 3, text: 'Shorten the list', result: 'done', reason: 'Four items.' },
  ]);
});

test('the follow-up of a step sent back from a checkpoint lists the set\'s change alone, numbered from 1', t => {
  const engine = suspendingEngine(t);
  const run = linesRun(t);
  closes(run);
  closes(run, 'detailing');
  runScript(engine, ['gate-revise', `--state=${run.state}`, '--node=approval', '--option=send-back'], { note: 'Tighten it', ...WHO });
  opens(run, 'scoping');
  roundOf(engine, run, 'scoping', ['scope-breadth'], { rework: { note: 'Drop the export' } }, { who: LATER });
  reply(run, [{ line: 2, result: 'done' }]);
  assert.deepEqual(askOf(engine, run, 'scoping', ['scope-breadth']).asked, [{ line: 1, text: 'Drop the export', result: 'done' }]);
});

// ---------------------------------------------------------------------------
// an open choice answered in the note
// ---------------------------------------------------------------------------

const QUESTION = 'Can a book that is lent out join the reading queue?';
const CHOICE = 'choice-can-a-book-that-is-lent-a9f51352';
const CHOICE_NOTE = 'No, never lent books.\nShorten it';

/** `detailing` sent a change whose note answers the choice `scoping` left open, with the record its brief hands over. */
function choiceRun(t, block = {}, ids = ['detail-list']) {
  const engine = suspendingEngine(t);
  const run = linesRun(t);
  closes(run, 'scoping', { risks: [`Your choice: ${QUESTION} → Yes — it waits | No — it stays out`] });
  opens(run, 'detailing');
  const set = ids.includes(CHOICE) ? { questions: [{ id: CHOICE, question: QUESTION, options: [{ id: 'way-1', label: 'Yes' }, { id: 'way-2', label: 'No' }] }, keepOrDrop('detail-list')] } : undefined;
  roundOf(engine, run, 'detailing', ids, { ...block, rework: { note: CHOICE_NOTE } }, { extra: set });
  return run;
}

const recordIn = run => JSON.parse(linesIn(briefOf(run, 'detailing')).find(line => line.startsWith('record: ')).slice(8));
const answersOf = run => (summaryOf(run, 'detailing').decisions ?? []).filter(item => item.question_id === CHOICE);

test('the brief hands over the record of an open choice, and filled in with the note\'s words it is the person\'s answer', t => {
  const run = choiceRun(t);
  const record = recordIn(run);
  assert.deepEqual([record.question_id, record.answered_by, record.at, record.attempt], [CHOICE, WHO.answered_by, WHO.at, 1]);
  const landed = closes(run, 'detailing', { decisions: [{ ...record, answer: 'No, never lent books.' }] });
  assert.deepEqual(warned(landed).filter(code => /answer/.test(code)), []);
  assert.deepEqual(answersOf(run).map(item => [item.by, item.answer]), [['operator', 'No, never lent books.']]);
});

test('an answer the change does not prove never passes as read from its note', async t => {
  const { noteAnswer } = await import('../../plugins/maister/skills/workflow-engine/scripts/lib/change-replies.mjs');
  const run = choiceRun(t);
  const item = { ...recordIn(run), answer: 'No, never lent books.' };
  const doc = () => JSON.parse(JSON.stringify(readState(run)));
  assert.equal(noteAnswer(doc(), 'detailing', item), 'note');
  for (const wrong of [{ at: '2026-01-05T09:13:00Z' }, { answered_by: 'sam' }, { on_behalf_of: 'sam' }, { attempt: 2 }, { answer: 'Yes, always.' }, { question_id: 'detail-list' }]) {
    assert.equal(noteAnswer(doc(), 'detailing', { ...item, ...wrong }), null, JSON.stringify(wrong));
  }
  for (const via of ['terminal', undefined]) {
    const bare = doc();
    bare.node_summaries.detailing.decisions.find(each => each.rework === true).via = via;
    assert.equal(noteAnswer(bare, 'detailing', item), null, `via ${via}`);
  }
  const unnamed = write(run, { node_summaries: { detailing: { decisions: [{ by: 'operator', question_id: CHOICE, question: QUESTION, answer: 'No, never lent books.' }] } } });
  assert.match(unnamed.stderr, /answer-not-the-persons:detailing .*it carries no answered_by, no at/);
  assert.deepEqual(answersOf(run).filter(each => each.by === 'operator'), []);
});

test('an answer picked beside the change stands: another one read from the note is left out, the same one sent again is kept once', t => {
  const run = choiceRun(t, { answers: { [CHOICE]: 'way-1' } }, [CHOICE]);
  const picked = answersOf(run);
  assert.deepEqual(picked.map(item => item.answer), ['Yes']);
  const record = { by: 'operator', question_id: CHOICE, question: QUESTION, answer: 'No, never lent books.', attempt: 1, answered_by: WHO.answered_by, at: WHO.at };
  const differing = write(run, { node_summaries: { detailing: { decisions: [record] } } });
  assert.ok(warned(differing).includes('choice-already-picked'), differing.stderr);
  assert.deepEqual(answersOf(run), picked);
  const same = write(run, { node_summaries: { detailing: { decisions: picked } } });
  assert.equal(warned(same).includes('choice-already-picked'), false);
  assert.deepEqual(answersOf(run), picked);
});

test('with a checkpoint\'s change and a set\'s on one step, the brief gives a record for each, and an answer counts from the note that gives it', async t => {
  const { noteAnswer } = await import('../../plugins/maister/skills/workflow-engine/scripts/lib/change-replies.mjs');
  const engine = suspendingEngine(t);
  const run = linesRun(t);
  const risks = [`Your choice: ${QUESTION} → Yes — it waits | No — it stays out`];
  closes(run, 'scoping', { risks });
  closes(run, 'detailing');
  const sent = runScript(engine, ['gate-revise', `--state=${run.state}`, '--node=approval', '--option=send-back'], { note: CHOICE_NOTE, ...WHO });
  assert.equal(sent.code, 0, sent.stderr);
  opens(run, 'scoping');
  roundOf(engine, run, 'scoping', ['scope-breadth'], { rework: { note: 'Drop the export' } }, { who: LATER });
  const records = briefOf(run).split('\n').flatMap(line => {
    const match = /^record for (lines? .*?): (\{.*)$/.exec(line);
    return match ? [[match[1], JSON.parse(match[2])]] : [];
  });
  assert.deepEqual(records.map(([lines, record]) => [lines, record.at]), [['lines 1 to 2', WHO.at], ['line 3', LATER.at]]);
  const doc = JSON.parse(JSON.stringify(readState(run)));
  assert.deepEqual(records.map(([, record]) => noteAnswer(doc, 'scoping', { ...record, answer: 'No, never lent books.' })), ['note', null]);
});

// ---------------------------------------------------------------------------
// an answer held to the note until the step closes, after a follow-up too
// ---------------------------------------------------------------------------

const RESERVED = 'What should happen to a reserved book nobody collects?';
const RESERVED_WAYS = 'Pass it on — the next reader gets it | Shelve it — it goes back';
const UNSURE = 'Not sure yet what should happen to a reserved book nobody collects';
const LAST = { ...LATER, at: '2026-01-05T11:00:00Z' };
const REPLIED = { change_replies: [{ line: 1, result: 'done' }] };
const unfound = result => result.stderr.split('\n').filter(line => line.startsWith('warning: note-answer-unfound:'));
const heldFor = (run, id, node = 'detailing') => (summaryOf(run, node).decisions ?? []).filter(item => item.question_id === id);

/** `detailing` sent the change `note` while `question` is open, with the record its brief hands over. */
function openRun(t, note, { question = QUESTION, ways = 'Yes — it waits | No — it stays out' } = {}) {
  const engine = suspendingEngine(t);
  const run = linesRun(t);
  closes(run, 'scoping', { risks: [`Your choice: ${question} → ${ways}`] });
  opens(run, 'detailing');
  roundOf(engine, run, 'detailing', ['detail-list'], { rework: { note } });
  return { engine, run, record: recordIn(run) };
}

/** The follow-up answered with no further change: `detail-list` kept, and `extra` asked and answered beside it. */
const followedUp = ({ engine, run }, extra = null) => roundOf(engine, run, 'detailing', ['detail-list'],
  { answers: { 'detail-list': 'keep', ...(extra ? { [extra.id]: extra.picked } : {}) } },
  { who: LAST, ...(extra ? { extra: { questions: [{ id: extra.id, question: extra.question, options: [{ id: 'way-1', label: 'Yes' }, { id: 'way-2', label: 'No' }] }, keepOrDrop('detail-list')] } } : {}) });

test('after the follow-up an answer credited to a note that only mentions its choice is still warned of, and still recorded', t => {
  const cases = [
    [UNSURE, 'Pass it on', { question: RESERVED, ways: RESERVED_WAYS }],
    ['Think again about lent books in the queue', 'Yes', {}],
  ];
  for (const [note, answer, choice] of cases) {
    const at = openRun(t, note, choice);
    followedUp(at);
    const landed = closes(at.run, 'detailing', { decisions: [{ ...at.record, answer }] });
    const [warning, ...more] = unfound(landed);
    assert.deepEqual(more, [], landed.stderr);
    assert.ok(warning?.includes(`the answer "${answer}" to "${at.record.question}" is recorded as dana's, and those words do not stand in the note of the change: "${note}"`), landed.stderr);
    assert.deepEqual(heldFor(at.run, at.record.question_id).map(item => [item.by, item.answer, item.at]), [['operator', answer, WHO.at]]);
  }
});

test('after the follow-up an answer the note gives is credited with the change\'s person and time, and draws no warning', async t => {
  const { noteAnswer } = await import('../../plugins/maister/skills/workflow-engine/scripts/lib/change-replies.mjs');
  const at = openRun(t, CHOICE_NOTE);
  followedUp(at);
  const item = { ...at.record, answer: 'No, never lent books.' };
  assert.equal(noteAnswer(JSON.parse(JSON.stringify(readState(at.run))), 'detailing', item), 'note');
  const landed = closes(at.run, 'detailing', { decisions: [item] });
  assert.deepEqual(warned(landed).filter(code => /answer/.test(code)), []);
  assert.deepEqual(answersOf(at.run).map(each => [each.by, each.answer, each.answered_by, each.at]), [['operator', item.answer, WHO.answered_by, WHO.at]]);
});

test('with two changes in one attempt an answer is held to the note that gives it, the earlier one too', async t => {
  const { noteAnswer } = await import('../../plugins/maister/skills/workflow-engine/scripts/lib/change-replies.mjs');
  for (const answered of [false, true]) {
    for (const timed of [true, false]) {
      const what = `third round ${answered ? 'answered' : 'not asked'}, ${timed ? 'timed' : 'untimed'}`;
      const at = openRun(t, CHOICE_NOTE);
      roundOf(at.engine, at.run, 'detailing', ['detail-list'], { rework: { note: 'Name the owner' } }, { who: LATER });
      if (answered) followedUp(at);
      const { at: given, ...rest } = at.record;
      const item = { ...rest, ...(timed ? { at: given } : {}), answer: 'No, never lent books.' };
      assert.equal(noteAnswer(JSON.parse(JSON.stringify(readState(at.run))), 'detailing', item), timed ? 'note' : null, what);
      const landed = closes(at.run, 'detailing', { ...REPLIED, decisions: [item] });
      assert.deepEqual(unfound(landed), [], what);
      assert.deepEqual(answersOf(at.run).map(each => [each.by, each.answered_by]), [['operator', WHO.answered_by]], what);
      if (timed) assert.equal(answersOf(at.run)[0].at, WHO.at, what);
    }
  }
});

test('an answer given in the follow-up itself is not held to the note, and stands for the choice only when asked by its name', t => {
  const own = openRun(t, 'Think again about lent books in the queue');
  followedUp(own, { id: CHOICE, question: QUESTION, picked: 'way-1' });
  const [folded] = answersOf(own.run);
  assert.deepEqual([folded.answer, folded.round, folded.at], ['Yes', 2, LAST.at], 'recorded under the choice, with its own round and time');
  assert.deepEqual(unfound(closes(own.run, 'detailing', { decisions: [{ ...own.record, answer: 'Yes', at: LAST.at }] })), []);

  for (const [time, count] of [[{ at: LAST.at }, 0], [{}, 0], [{ at: WHO.at }, 1]]) {
    const other = openRun(t, 'Think again about lent books in the queue');
    followedUp(other, { id: 'queue-lent', question: 'Should lent books be allowed to queue?', picked: 'way-1' });
    const { at: _at, ...untimed } = other.record;
    const landed = closes(other.run, 'detailing', { decisions: [{ ...untimed, ...time, answer: 'Yes' }] });
    assert.equal(unfound(landed).length, count, `${JSON.stringify(time)}: ${landed.stderr}`);
    // With the follow-up's own name on a question it never asked, and its time or none, it is a copy, and the run's own.
    const copy = time.at !== WHO.at;
    assert.equal(notTheirs(landed).length, copy ? 1 : 0, landed.stderr);
    assert.deepEqual(heldFor(other.run, CHOICE).map(item => item.by), [copy ? 'run' : 'operator']);
    // Words the person did not give there are held to the note as before.
    const again = openRun(t, 'Think again about lent books in the queue');
    followedUp(again, { id: 'queue-lent', question: 'Should lent books be allowed to queue?', picked: 'way-1' });
    assert.equal(unfound(closes(again.run, 'detailing', { decisions: [{ ...untimed, ...time, answer: 'No' }] })).length, copy ? 0 : 1, JSON.stringify(time));
  }
});

/** `scoping` with its own choice open, changed in attempt 1 by CHOICE_NOTE or answered `Yes`, closed, and sent back from the checkpoint. */
function sentBackRun(t, first) {
  const engine = suspendingEngine(t);
  const run = linesRun(t);
  write(run, { node_summaries: { scoping: { summary: 'Scoping.', risks: [`Your choice: ${QUESTION} → Yes — it waits | No — it stays out`] } } });
  roundOf(engine, run, 'scoping', [], first, { extra: { questions: [CHOICE_SET] } });
  closes(run, 'scoping');
  closes(run, 'detailing');
  const sent = runScript(engine, ['gate-revise', `--state=${run.state}`, '--node=approval', '--option=send-back'], { note: 'Tighten it', ...LATER });
  assert.equal(sent.code, 0, sent.stderr);
  opens(run, 'scoping');
  return { engine, run };
}
const CHOICE_SET = { id: CHOICE, question: QUESTION, options: [{ id: 'way-1', label: 'Yes' }, { id: 'way-2', label: 'No' }] };

test('a set\'s change of an earlier attempt proves nothing and is not quoted', async t => {
  const { noteAnswer } = await import('../../plugins/maister/skills/workflow-engine/scripts/lib/change-replies.mjs');
  const { run } = sentBackRun(t, { rework: { note: CHOICE_NOTE } });
  const item = { by: 'operator', question_id: CHOICE, question: QUESTION, answer: 'No, never lent books.', attempt: 2, answered_by: WHO.answered_by, at: WHO.at };
  assert.equal(noteAnswer(JSON.parse(JSON.stringify(readState(run))), 'scoping', item), null);
  const [warning, ...more] = unfound(write(run, { node_summaries: { scoping: { decisions: [item] } } }));
  assert.deepEqual(more, []);
  assert.match(warning, /do not stand in the note of the change: "Tighten it"/);
});

test('an earlier attempt\'s answer sent back as the step holds it is not held to a later note', t => {
  const { engine, run } = sentBackRun(t, { answers: { [CHOICE]: 'way-1' } });
  roundOf(engine, run, 'scoping', ['scope-breadth'], { rework: { note: 'Drop the export' } }, { who: LATER });
  const folded = roundOf(engine, run, 'scoping', [], { answers: { [CHOICE]: 'way-2' } }, { who: LAST, extra: { questions: [CHOICE_SET] } });
  assert.deepEqual(notTheirs(folded), [], 'the earlier answer is no other words for the new one');
  const { decisions } = summaryOf(run);
  assert.deepEqual(heldFor(run, CHOICE, 'scoping').map(item => [item.answer, item.attempt]), [['Yes', 1], ['No', 2]]);
  assert.deepEqual(unfound(closes(run, 'scoping', { decisions })), []);
  assert.deepEqual(heldFor(run, CHOICE, 'scoping').map(item => [item.answer, item.attempt]), [['Yes', 1], ['No', 2]]);
});

test('an answer picked beside the change stands after the follow-up too', t => {
  const run = choiceRun(t, { answers: { [CHOICE]: 'way-1' } }, [CHOICE]);
  followedUp({ engine: suspendingEngine(t), run });
  const picked = answersOf(run);
  assert.deepEqual(picked.map(item => item.answer), ['Yes']);
  const record = { by: 'operator', question_id: CHOICE, question: QUESTION, answer: 'No, never lent books.', attempt: 1, answered_by: WHO.answered_by, at: WHO.at };
  const differing = closes(run, 'detailing', { decisions: [record] });
  assert.ok(warned(differing).includes('choice-already-picked'), differing.stderr);
  assert.deepEqual(answersOf(run), picked);
});

test('a checkpoint that already showed a set\'s change does not show it again when it sends a later step back', async () => {
  const { askedAt } = await import('../../plugins/maister/skills/workflow-engine/scripts/lib/change-replies.mjs');
  const doc = decisions => ({
    workflow: { nodes: {
      a: { kind: 'direct', needs: [], status: 'completed' },
      b: { kind: 'direct', needs: ['a'], status: 'completed', attempt: 2 },
      side: { kind: 'gate', needs: [], status: 'pending' },
      g: { kind: 'gate', needs: ['b'], status: 'pending', reruns: { back: 'b' } },
    } },
    node_summaries: {
      a: { decisions: [{ decision: 'Asked for a change: x', by: 'operator', rework: true, question_id: 'a-rework', answer: 'x', round: 1, attempt: 1, at: '2026-01-05T09:00:00Z', via: 'cockpit' }] },
      g: { decisions },
    },
  });
  assert.deepEqual(askedAt(doc([]), 'g').asked, [{ line: 1, text: 'x' }]);
  assert.deepEqual(askedAt(doc([]), 'held-approval').asked, [{ line: 1, text: 'x' }]);
  assert.equal(askedAt(doc([]), 'side'), null);
  const back = { option: 'back', by: 'operator', attempt: 1, reruns: 'b', note: 'y', at: '2026-01-05T10:00:00Z' };
  assert.deepEqual(askedAt(doc([back]), 'g').asked, [{ line: 1, text: 'y' }]);
});

// ---------------------------------------------------------------------------
// the newer answer stands: a later round's over the note of an earlier change
// ---------------------------------------------------------------------------

const NO = 'No, never lent books.';
const answerCodes = result => warned(result).filter(code => /answer|picked/.test(code));
const pickedLines = result => result.stderr.split('\n').filter(line => line.startsWith('warning: choice-already-picked:'));
const roundTwo = run => answersOf(run).map(item => [item.by, item.answer, item.round, item.at]);

test('the follow-up\'s answer stands over the older note\'s: the note\'s record is left out with one warning, with its time, without it, or naming nobody', t => {
  for (const [what, less] of [['whole', []], ['no time', ['at']], ['nobody named', ['at', 'answered_by']]]) {
    const at = openRun(t, CHOICE_NOTE);
    followedUp(at, { id: CHOICE, question: QUESTION, picked: 'way-1' });
    const item = Object.fromEntries(Object.entries({ ...at.record, answer: NO }).filter(([key]) => !less.includes(key)));
    const landed = closes(at.run, 'detailing', { ...REPLIED, decisions: [item] });
    assert.deepEqual(pickedLines(landed), [`warning: choice-already-picked: an answer to ${CHOICE} on node_summaries.detailing was left out: the person answered that choice later, "Yes" in round 2, and the later answer stands`], what);
    assert.deepEqual(answerCodes(landed), ['choice-already-picked'], what);
    assert.deepEqual(roundTwo(at.run), [['operator', 'Yes', 2, LAST.at]], what);
  }
});

test('under a driver an answer in words no note gives does not replace the follow-up\'s either', t => {
  const at = openRun(t, 'Think again about lent books in the queue');
  followedUp(at, { id: CHOICE, question: QUESTION, picked: 'way-1' });
  const { at: _at, ...untimed } = at.record;
  for (const time of [{ at: WHO.at }, {}]) {
    const landed = write(at.run, { node_summaries: { detailing: { decisions: [{ ...untimed, ...time, answer: 'Never' }] } } });
    assert.deepEqual(answerCodes(landed), ['choice-already-picked'], landed.stderr);
    assert.deepEqual(roundTwo(at.run), [['operator', 'Yes', 2, LAST.at]]);
  }
});

test('a follow-up that asked in the choice\'s own words under another id is known to be about it; one in other words is not', t => {
  const known = openRun(t, CHOICE_NOTE);
  followedUp(known, { id: 'queue-lent', question: QUESTION, picked: 'way-1' });
  const left = closes(known.run, 'detailing', { ...REPLIED, decisions: [{ ...known.record, answer: NO }] });
  assert.deepEqual(answerCodes(left), ['choice-already-picked'], left.stderr);
  assert.deepEqual(answersOf(known.run), []);
  assert.deepEqual(heldFor(known.run, 'queue-lent').map(item => item.answer), ['Yes']);

  const unknown = openRun(t, CHOICE_NOTE);
  followedUp(unknown, { id: 'queue-lent', question: 'Should lent books be allowed to queue?', picked: 'way-1' });
  const kept = closes(unknown.run, 'detailing', { ...REPLIED, decisions: [{ ...unknown.record, answer: NO }] });
  assert.deepEqual(answerCodes(kept), [], kept.stderr);
  assert.deepEqual(answersOf(unknown.run).map(item => item.answer), [NO]);
});

test('the same answer again is no conflict: the note\'s copy leaves the follow-up\'s record whole, and that record sent again is kept once', t => {
  const at = openRun(t, CHOICE_NOTE);
  followedUp(at, { id: CHOICE, question: QUESTION, picked: 'way-2' });
  const held = answersOf(at.run);
  assert.deepEqual(held.map(item => [item.answer, item.round]), [['No', 2]]);
  for (const item of [{ ...at.record, answer: NO }, { ...at.record, answer: 'No' }, held[0], { ...at.record, answer: 'No', at: LAST.at }]) {
    const landed = write(at.run, { node_summaries: { detailing: { decisions: [item] } } });
    assert.deepEqual(answerCodes(landed), [], landed.stderr);
    assert.deepEqual(roundTwo(at.run), [['operator', 'No', 2, LAST.at]]);
  }
});

test('a change newer than the follow-up\'s answer wins with the answer its note gives', async t => {
  const { withoutPicked } = await import('../../plugins/maister/skills/workflow-engine/scripts/lib/change-replies.mjs');
  // A checkpoint that sends the step back after the follow-up opens a new attempt.
  const engine = suspendingEngine(t);
  const run = linesRun(t);
  write(run, { node_summaries: { scoping: { summary: 'Scoping.', risks: [`Your choice: ${QUESTION} → Yes — it waits | No — it stays out`] } } });
  roundOf(engine, run, 'scoping', ['scope-breadth'], { rework: { note: 'Think again about lent books' } });
  roundOf(engine, run, 'scoping', [], { answers: { [CHOICE]: 'way-1' } }, { who: LATER, extra: { questions: [CHOICE_SET] } });
  closes(run, 'scoping', REPLIED);
  closes(run, 'detailing');
  const sent = runScript(engine, ['gate-revise', `--state=${run.state}`, '--node=approval', '--option=send-back'], { note: CHOICE_NOTE, ...LAST });
  assert.equal(sent.code, 0, sent.stderr);
  opens(run, 'scoping');
  const item = { by: 'operator', question_id: CHOICE, question: QUESTION, answer: NO, attempt: 2, answered_by: LAST.answered_by, at: LAST.at };
  const landed = write(run, { node_summaries: { scoping: { decisions: [item] } } });
  assert.deepEqual(answerCodes(landed), [], landed.stderr);
  assert.deepEqual(heldFor(run, CHOICE, 'scoping').map(each => [each.answer, each.attempt ?? 1]), [['Yes', 1], [NO, 2]]);

  // And so does a later change to the set in the same attempt, timed or not, over a first note that says the same.
  const at = openRun(t, CHOICE_NOTE);
  followedUp(at, { id: CHOICE, question: QUESTION, picked: 'way-1' });
  const doc = JSON.parse(JSON.stringify(readState(at.run)));
  const { decisions } = doc.node_summaries.detailing;
  decisions.push({ ...decisions.find(each => each.rework === true), round: 3, at: '2026-01-05T12:00:00Z' });
  const { at: _at, ...untimed } = { ...at.record, answer: NO };
  for (const [time, kept] of [['2026-01-05T12:00:00Z', 1], [undefined, 1], [WHO.at, 0]]) {
    const warnings = [];
    assert.equal(withoutPicked(doc, 'detailing', [{ ...untimed, ...(time ? { at: time } : {}) }], warnings, { driven: true }).length, kept, String(time));
    assert.equal(warnings.length, 1 - kept);
  }
});

// ---------------------------------------------------------------------------
// a reply updated after the follow-up, until the step closes
// ---------------------------------------------------------------------------

const PARTLY = { line: 1, result: 'partly', reason: 'The rest is asked.' };
// The replies here are bare on purpose, so the warning that asks each for a reason is left out.
const changeCodes = result => warned(result).filter(code => code.startsWith('change-') && code !== 'change-reply-reason-missing');
const KEEP = { answers: { 'scope-breadth': 'keep' } };

/** `scoping` sent the change TWO, its replies `held`, and the follow-up answered with no further change. */
function repliedRun(t, held) {
  const engine = suspendingEngine(t);
  const run = linesRun(t);
  roundOf(engine, run, 'scoping', ['scope-breadth'], { rework: { note: TWO } });
  reply(run, held);
  roundOf(engine, run, 'scoping', ['scope-breadth'], KEEP, { who: LAST });
  return run;
}

test('a reply sent again after the follow-up replaces the one held for its line, in an open write and in the closing one; a closed step\'s stands', t => {
  const updated = [{ line: 1, result: 'done', before: 'partly', round: 1, attempt: 1 }, { line: 2, result: 'done', round: 1, attempt: 1 }];
  for (const send of [run => reply(run, [{ line: 1, result: 'done' }]), run => closes(run, 'scoping', { change_replies: [{ line: 1, result: 'done' }] })]) {
    const run = repliedRun(t, [PARTLY, { line: 2, result: 'done' }]);
    const landed = send(run);
    assert.deepEqual(changeCodes(landed), [], landed.stderr);
    assert.deepEqual(summaryOf(run).change_replies, updated);
    if (readState(run).workflow.nodes.scoping.status !== 'completed') closes(run);
    assert.deepEqual(changeCodes(reply(run, [{ line: 1, result: 'not_done', reason: 'Late.' }])), ['change-reply-unasked']);
    assert.deepEqual(summaryOf(run).change_replies, updated);
    closes(run, 'detailing');
    assert.deepEqual(checkpointAt(run, 'approval').asked, [{ line: 1, text: 'Cover the tests too', result: 'done', before: 'partly' }], 'the line that changed, and not the one the follow-up showed as it is');
  }
});

test('after the follow-up nobody is newly told to reply, and a line the change has not is still refused a place', t => {
  const run = repliedRun(t, [PARTLY]);
  assert.deepEqual(changeCodes(reply(run, [{ line: 3, result: 'done' }])), ['change-reply-no-line']);
  assert.deepEqual(changeCodes(closes(run)), []);
  assert.deepEqual(summaryOf(run).change_replies, [{ ...PARTLY, round: 1, attempt: 1 }]);
});

/** `scoping` sent back with two lines, then sent a set change of `note`, replied to with `held`, and its follow-up answered. */
function bothRun(t, note, held) {
  const engine = suspendingEngine(t);
  const run = linesRun(t);
  closes(run);
  closes(run, 'detailing');
  const sent = runScript(engine, ['gate-revise', `--state=${run.state}`, '--node=approval', '--option=send-back'], { note: 'Tighten it\nSplit it', ...WHO });
  assert.equal(sent.code, 0, sent.stderr);
  opens(run, 'scoping');
  roundOf(engine, run, 'scoping', ['scope-breadth'], { rework: { note } }, { who: LATER });
  reply(run, held);
  roundOf(engine, run, 'scoping', ['scope-breadth'], KEEP, { who: LAST });
  return run;
}
const AT_GATE = [{ line: 1, result: 'done', gate: 'approval', revision: 1 }, { line: 2, result: 'done', gate: 'approval', revision: 1 }];
const BOTH = [{ line: 1, result: 'done' }, { line: 2, result: 'done' }, { ...PARTLY, line: 3 }];

test('with a checkpoint\'s change open too, the numbers the step was given still name the same lines after the follow-up', t => {
  const run = bothRun(t, TWO, BOTH);
  const landed = reply(run, [{ line: 3, result: 'done' }]);
  assert.deepEqual(changeCodes(landed), [], landed.stderr);
  assert.deepEqual(summaryOf(run).change_replies, [...AT_GATE, { line: 1, result: 'done', before: 'partly', round: 1, attempt: 2 }]);
  reply(run, [{ line: 1, result: 'not_done', reason: 'It grew.' }]);
  assert.deepEqual(summaryOf(run).change_replies.map(each => [each.gate ?? 'set', each.line, each.result]), [['approval', 1, 'not_done'], ['approval', 2, 'done'], ['set', 1, 'done']]);
});

test('after a second change to the set its numbers mean the new lines, also once that one\'s follow-up is answered', t => {
  const engine = suspendingEngine(t);
  const run = linesRun(t);
  roundOf(engine, run, 'scoping', ['scope-breadth'], { rework: { note: TWO } });
  reply(run, [PARTLY]);
  roundOf(engine, run, 'scoping', ['scope-breadth'], { rework: { note: 'Name the owner' } }, { who: LATER });
  // The first change's own record, copied back, is no reply to the second's line.
  assert.deepEqual(changeCodes(reply(run, [{ ...PARTLY, round: 1, attempt: 1 }])), ['change-reply-unclear']);
  roundOf(engine, run, 'scoping', ['scope-breadth'], KEEP, { who: LAST });
  assert.deepEqual(changeCodes(reply(run, [{ line: 2, result: 'done' }])), ['change-reply-no-line']);
  assert.deepEqual(changeCodes(reply(run, [{ line: 1, result: 'done' }])), []);
  assert.deepEqual(summaryOf(run).change_replies, [{ line: 1, result: 'done', before: 'not_said', round: 2, attempt: 1 }]);
});

test('a reply copied from the record, with its change\'s stamp, lands on that change\'s line or on none', t => {
  const run = bothRun(t, `${TWO}\nAdd a date\nName the owner`, BOTH);
  const stamp = { round: 1, attempt: 2 };
  // Its own line 2 is the checkpoint's 2 in the one list: the stamp says which. Line 1 is the same.
  const clear = reply(run, [{ line: 1, result: 'done', ...stamp }, { line: 2, result: 'done', ...stamp }]);
  assert.deepEqual(changeCodes(clear), [], clear.stderr);
  const held = [...AT_GATE, { line: 1, result: 'done', before: 'partly', ...stamp }, { line: 2, result: 'done', before: 'not_said', ...stamp }];
  assert.deepEqual(summaryOf(run).change_replies, held);
  // 3 is the set's first line in the one list and its third in its own; the other stamps fit no line.
  for (const item of [{ line: 3, ...stamp }, { line: 1, round: 2, attempt: 2 }, { line: 5, gate: 'approval', revision: 1 }]) {
    const unclear = reply(run, [{ result: 'not_done', reason: 'No.', ...item }]);
    assert.deepEqual(changeCodes(unclear), ['change-reply-unclear'], JSON.stringify(item));
    assert.match(unclear.stderr, /Send it again as \{line, result, reason\} alone, its line counted in the one list of 6 the step was asked/);
    assert.deepEqual(summaryOf(run).change_replies, held);
  }
});

test('when another checkpoint sent the run back since the lines were numbered, a bare number is left out and a stamped one lands', async () => {
  const { withReplies } = await import('../../plugins/maister/skills/workflow-engine/scripts/lib/change-replies.mjs');
  const back = (reruns, note, at) => ({ decisions: [{ option: 'back', by: 'operator', attempt: 1, reruns, note, at }] });
  const doc = other => ({
    workflow: { nodes: {
      a: { kind: 'direct', needs: [], status: 'running', attempt: 2 },
      g: { kind: 'gate', needs: ['a'], status: 'pending', reruns: { back: 'a' } },
      b: { kind: 'direct', needs: [], status: 'pending', attempt: 2 },
      side: { kind: 'gate', needs: ['b'], status: 'pending', reruns: { back: 'b' } },
    } },
    node_summaries: {
      a: { decisions: [{ decision: 'Asked for a change: x', by: 'operator', rework: true, question_id: 'a-rework', answer: 'x\ny', round: 1, attempt: 2, at: '2026-01-05T10:00:00Z', via: 'cockpit' }] },
      g: back('a', 'one\ntwo', '2026-01-05T09:00:00Z'),
      side: back('b', 'z', other),
    },
  });
  const sendTo = (state, item) => {
    const warnings = [];
    const { a } = withReplies(state, { a: { change_replies: [{ result: 'done', ...item }] } }, warnings, { a: 'running' });
    return [a.change_replies, warnings.filter(line => !line.startsWith('change-reply-reason-missing'))];
  };
  const landed = { line: 1, result: 'done', round: 1, attempt: 2 };
  assert.deepEqual(sendTo(doc('2026-01-05T08:00:00Z'), { line: 3 }), [[landed], []], 'an earlier revise elsewhere moved nothing');
  const [none, [warning]] = sendTo(doc('2026-01-05T11:00:00Z'), { line: 1 });
  assert.deepEqual(none, []);
  assert.match(warning, /^change-reply-unclear: .*Send it again with \{"round":1,"attempt":2\} beside it, its line counted in that change alone$/);
  assert.deepEqual(sendTo(doc('2026-01-05T11:00:00Z'), { line: 1, round: 1, attempt: 2 }), [[landed], []]);
});

test('the brief says a reply may be sent again until the step closes', t => {
  const engine = suspendingEngine(t);
  const run = linesRun(t);
  const recorded = roundOf(engine, run, 'scoping', ['scope-breadth'], { rework: { note: TWO } });
  for (const text of [recorded.stdout, briefOf(run)]) {
    assert.match(text, /^replies: .*; when a result changes before the step closes, send that line again under the same number$/m);
  }
});

// ---------------------------------------------------------------------------
// the next checkpoint says which replies changed since the person read them
// ---------------------------------------------------------------------------

const DONE_TWO = { line: 2, result: 'done' };
const WORSE = { line: 2, result: 'not_done', reason: 'The monthly report still reads it.' };
const TESTS = 'Cover the tests too';
const EXPORT = 'Drop the export';

/** The steps up to `approval` closed, `scoping` with `more`. */
function toApproval(run, more = {}) {
  const landed = closes(run, 'scoping', more);
  closes(run, 'detailing');
  return landed;
}
/** The question `approval` asks in the terminal, its first form or the one after More details. */
const questionAt = (run, ...flags) => {
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--ask', '--picker=rich', ...flags]);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout.split('\n\n').slice(1).join('\n\n')).questions[0].question;
};

test('the checkpoint says which replies changed since the follow-up, better or worse, with what each was before', t => {
  const run = repliedRun(t, [PARTLY, DONE_TWO]);
  const landed = toApproval(run, { change_replies: [{ line: 1, result: 'done' }, WORSE] });
  assert.deepEqual(changeCodes(landed), [], landed.stderr);
  const asked = [{ line: 1, text: TESTS, result: 'done', before: 'partly' }, { line: 2, text: EXPORT, result: 'not_done', reason: WORSE.reason, before: 'done' }];
  assert.deepEqual(checkpointAt(run, 'approval').asked, asked);
  const request = checkpointAt(run, 'approval', '--request');
  assert.deepEqual([request.asked, request.context.checkpoint.asked], [asked, asked]);
  const question = questionAt(run);
  assert.ok(question.includes([
    'Changes you asked for, updated since you last saw them:',
    '- Drop the export: now not done (was done) — The monthly report still reads it.',
    '- Cover the tests too: now done (was partly done)',
  ].join('\n')), question);
  assert.doesNotMatch(question, /^You asked for/m);
  const details = questionAt(run, '--details');
  assert.ok(details.includes([
    'Changes you asked for, updated since you last saw them:',
    '- 1. Cover the tests too — now done (was partly done)',
    '- 2. Drop the export — now not done (was done) — The monthly report still reads it.',
  ].join('\n')), details);
});

test('a first reply sent after the follow-up says the step had not said, and nobody is told to send one', t => {
  const run = repliedRun(t, [DONE_TWO]);
  assert.deepEqual(changeCodes(toApproval(run, { change_replies: [{ line: 1, result: 'done' }] })), []);
  assert.deepEqual(checkpointAt(run, 'approval').asked, [{ line: 1, text: TESTS, result: 'done', before: 'not_said' }]);
  assert.match(questionAt(run), /^- Cover the tests too: now done \(the step had not said\)$/m);
});

test('a reply updated more than once is held against what the person read, a `before` the step sends is not taken, and one back where it was is no news', t => {
  const run = repliedRun(t, [PARTLY, DONE_TWO]);
  reply(run, [{ line: 1, result: 'not_done', reason: 'It grew.' }]);
  reply(run, [{ line: 1, result: 'done', before: 'not_done' }]);
  assert.deepEqual(summaryOf(run).change_replies[0], { line: 1, result: 'done', before: 'partly', round: 1, attempt: 1 });
  reply(run, [{ ...PARTLY, before: 'done' }]);
  assert.deepEqual(summaryOf(run).change_replies[0], { ...PARTLY, round: 1, attempt: 1 });
  toApproval(run);
  assert.equal(Object.hasOwn(checkpointAt(run, 'approval'), 'asked'), false);
});

test('an update sent with the follow-up\'s answer, or while the follow-up waits, is still told', t => {
  const update = { change_replies: [{ line: 1, result: 'done' }] };
  for (const how of [() => ({ beside: update }), run => ({ waiting: () => reply(run, update.change_replies) })]) {
    const engine = suspendingEngine(t);
    const run = linesRun(t);
    roundOf(engine, run, 'scoping', ['scope-breadth'], { rework: { note: TWO } });
    reply(run, [PARTLY, DONE_TWO]);
    roundOf(engine, run, 'scoping', ['scope-breadth'], KEEP, { who: LAST, ...how(run) });
    toApproval(run);
    assert.deepEqual(checkpointAt(run, 'approval').asked, [{ line: 1, text: TESTS, result: 'done', before: 'partly' }]);
  }
});

test('a follow-up built again after an update lists the change whole, no line with `before`', t => {
  const engine = suspendingEngine(t);
  const run = linesRun(t);
  roundOf(engine, run, 'scoping', ['scope-breadth'], { rework: { note: TWO } });
  reply(run, [PARTLY, DONE_TWO]);
  askOf(engine, run, 'scoping', ['scope-breadth']);
  reply(run, [{ line: 1, result: 'done' }]);
  assert.equal(summaryOf(run).change_replies[0].before, 'partly', 'the update waits to be told');
  const again = askOf(engine, linesRunAgain(run), 'scoping', ['scope-breadth']);
  const whole = [{ line: 1, text: TESTS, result: 'done' }, { line: 2, text: EXPORT, result: 'done' }];
  assert.deepEqual([again.asked, again.context.checkpoint.asked], [whole, whole]);
});

test('an update between two follow-ups is told at the checkpoint', t => {
  const run = repliedRun(t, [PARTLY, DONE_TWO]);
  reply(run, [{ line: 1, result: 'done' }]);
  const third = roundOf(suspendingEngine(t), run, 'scoping', ['scope-depth'], { answers: { 'scope-depth': 'keep' } }, { who: { ...LAST, at: '2026-01-05T12:00:00Z' } });
  assert.deepEqual(changeCodes(third), []);
  toApproval(run);
  assert.deepEqual(checkpointAt(run, 'approval').asked, [{ line: 1, text: TESTS, result: 'done', before: 'partly' }]);
});

test('beside a checkpoint\'s own change only the updated line carries `before`, under the number its step was given', t => {
  const run = bothRun(t, TWO, [...BOTH, { line: 4, result: 'done' }]);
  toApproval(run, { change_replies: [{ ...WORSE, line: 4 }] });
  assert.deepEqual(checkpointAt(run, 'approval').asked, [
    { line: 1, text: 'Tighten it', result: 'done' }, { line: 2, text: 'Split it', result: 'done' },
    { line: 4, text: EXPORT, result: 'not_done', reason: WORSE.reason, before: 'done' },
  ]);
  const both = ['You asked for 2 changes: 2 done.', 'Changes you asked for, updated since you last saw them:', '- Drop the export: now not done (was done) — The monthly report still reads it.'];
  assert.ok(questionAt(run).includes(both.join('\n')), questionAt(run));
  assert.match(questionAt(run, '--details'), /^You asked for 2 changes: 2 done:\n- 1\. Tighten it — done\n- 2\. Split it — done\nChanges you asked for, updated since you last saw them:\n- 4\. Drop the export — now not done/m);
});

test('more updated lines than the question lists are counted, and those past the limit too', t => {
  const run = (() => {
    const engine = suspendingEngine(t);
    const made = linesRun(t);
    const note = Array.from({ length: 23 }, (_, index) => `point ${index + 1}`).join('\n');
    roundOf(engine, made, 'scoping', ['scope-breadth'], { rework: { note } });
    roundOf(engine, made, 'scoping', ['scope-breadth'], KEEP, { who: LAST });
    return made;
  })();
  toApproval(run, { change_replies: Array.from({ length: 23 }, (_, index) => ({ line: index + 1, result: 'done' })) });
  const checkpoint = checkpointAt(run, 'approval');
  assert.deepEqual([checkpoint.asked.length, checkpoint.asked_more], [20, 3]);
  assert.match(questionAt(run), /^Changes you asked for, updated since you last saw them \(\+20 more under More details\):\n(- point \d: now done \(the step had not said\)\n){3}(?!- )/m);
  assert.match(questionAt(run, '--details'), /^- 20\. point 20 — now done \(the step had not said\)\n- 3 more in the run's record, past the 20 listed here$/m);
});

/** One line of a step's open choices as its document gives it. */
const choiceLine = question => `Your choice: ${question} → Yes — it waits | No — it stays out`;
const CHOICES = ['May a lent book be queued?', 'May a reader leave the queue?', 'Is the queue shown to all?'];
/** Each host's engine and the flags its question is asked with. */
const ASKED_ON = {
  claude: [() => ENGINE, ['--picker=rich']],
  codex: [codexEngine, []],
  copilot: [() => path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs'), []],
  agy: [agyEngine, []],
  opencode: [opencodeEngine, []],
};
/** What `approval` prints on a host: the lines above the call, and the question's text. */
function askedOn(run, host, ...flags) {
  const [engine, own] = ASKED_ON[host];
  const result = runScript(engine(), ['gate-brief', `--state=${run.state}`, '--node=approval', '--ask', ...own, ...flags]);
  assert.equal(result.code, 0, result.stderr);
  const at = result.stdout.indexOf('\n\n{');
  const call = JSON.parse(result.stdout.slice(at + 2));
  return { lines: result.stdout.slice(0, at).split('\n'), text: call.message ?? call.questions[0].question };
}
const UPDATED_BOTH = [
  'Changes you asked for, updated since you last saw them:',
  '- Drop the export: now not done (was done) — The monthly report still reads it.',
  '- Cover the tests too: now done (was partly done)',
].join('\n');

test('with a choice open the question asked first shows the changed replies, on every host and however it is asked', t => {
  const run = repliedRun(t, [PARTLY, DONE_TWO]);
  toApproval(run, { change_replies: [{ line: 1, result: 'done' }, WORSE], risks: [choiceLine(CHOICES[0])] });
  const file = path.join(run.dir, '.state-patch.json');
  for (const host of Object.keys(ASKED_ON)) {
    for (const flags of [[], ['--choices=ask'], ['--choices=explained', `--patch-file=${file}`]]) {
      if (flags.length > 1) fs.writeFileSync(file, JSON.stringify({ explanation: 'Yes lets a reader wait.' }));
      const { text } = askedOn(run, host, ...flags);
      assert.ok(text.includes(`\n${UPDATED_BOTH}\n`) && text.includes(`\n${CHOICES[0]}\n`), `${host} ${flags.join(' ')}: ${text}`);
      assert.equal(text.includes('\nAbout this choice: Yes lets a reader wait.\n'), flags.length > 1);
    }
  }
  const details = questionAt(run, '--details');
  assert.ok(details.includes('- 2. Drop the export — now not done (was done)') && details.includes(`\n${CHOICES[0]}\n`), details);
});

test('the second and third of several choices show the changed replies again, and so does the checkpoint after them', t => {
  const run = repliedRun(t, [PARTLY, DONE_TWO]);
  toApproval(run, { change_replies: [{ line: 1, result: 'done' }, WORSE], risks: CHOICES.map(choiceLine) });
  write(run, { orchestrator: { driver: { kind: 'terminal' } } });
  for (const question of CHOICES) {
    const { lines, text } = askedOn(run, 'claude');
    assert.ok(text.includes(`\n${UPDATED_BOTH}\n`) && text.includes(`\n${question}\n`), text);
    const line = lines.find(each => each.startsWith('answer "Yes": '));
    write(run, JSON.parse(line.slice(line.indexOf('{'))));
  }
  const { text } = askedOn(run, 'claude');
  assert.ok(text.includes(`\n${UPDATED_BOTH}\n`) && !text.includes('Nothing is recommended: each way'), text);
});

test('with a choice open, a reply sent again with the same result changes no question, and a driver\'s request keeps its `asked`', t => {
  const drawn = later => {
    const run = repliedRun(t, [PARTLY, DONE_TWO]);
    toApproval(run, { risks: [choiceLine(CHOICES[0])], ...(later ? { change_replies: later } : {}) });
    return Object.keys(ASKED_ON).map(host => maskRoot(askedOn(run, host).text, run.root));
  };
  const plain = drawn(null);
  assert.deepEqual(drawn([PARTLY, DONE_TWO]), plain);
  assert.ok(plain.every(text => !text.includes('you asked for')), plain[0]);

  const run = repliedRun(t, [PARTLY, DONE_TWO]);
  toApproval(run, { change_replies: [WORSE], risks: [choiceLine(CHOICES[0])] });
  const request = checkpointAt(run, 'approval', '--request');
  const asked = [{ line: 2, text: EXPORT, result: 'not_done', reason: WORSE.reason, before: 'done' }];
  assert.deepEqual([request.asked, request.context.checkpoint.asked], [asked, asked]);
});

test('with no result changed the checkpoint reads as it does without the later reply', t => {
  const drawn = later => {
    const run = repliedRun(t, [PARTLY, DONE_TWO]);
    if (later) reply(run, later);
    toApproval(run);
    assert.equal(Object.hasOwn(checkpointAt(run, 'approval'), 'asked'), false);
    return ['--checkpoint', '--request'].map(form => maskRoot(JSON.stringify(checkpointAt(run, 'approval', form)), run.root))
      .concat(maskRoot(questionAt(run), run.root), maskRoot(questionAt(run, '--details'), run.root));
  };
  const plain = drawn(null);
  assert.deepEqual(drawn([PARTLY, DONE_TWO]), plain, 'the same replies again');
  assert.deepEqual(drawn([{ ...PARTLY, reason: 'Two of them are left.' }]), plain, 'other words for the same result');
});

test('an updated reply is told at the next checkpoint alone', t => {
  const run = repliedRun(t, [PARTLY, DONE_TWO]);
  toApproval(run, { change_replies: [{ line: 1, result: 'done' }] });
  assert.equal(checkpointAt(run, 'approval').asked.length, 1);
  write(run, { nodes: { approval: { status: 'completed' } }, node_summaries: { approval: { decisions: [{ option: 'continue', ...LAST, at: '2026-01-05T12:00:00Z' }] } } });
  closes(run, 'build');
  assert.equal(Object.hasOwn(checkpointAt(run, 'final-approval'), 'asked'), false);
});

test('after a second change to the set only its own updated lines are told, under its own numbers', t => {
  const engine = suspendingEngine(t);
  const run = linesRun(t);
  roundOf(engine, run, 'scoping', ['scope-breadth'], { rework: { note: TWO } });
  reply(run, [PARTLY, DONE_TWO]);
  roundOf(engine, run, 'scoping', ['scope-breadth'], { rework: { note: 'Add a date\nName the owner' } }, { who: LATER });
  reply(run, [{ line: 1, result: 'done' }, { line: 2, result: 'done' }]);
  roundOf(engine, run, 'scoping', ['scope-breadth'], KEEP, { who: LAST });
  toApproval(run, { change_replies: [{ line: 2, result: 'partly', reason: 'One is unnamed.' }] });
  assert.deepEqual(checkpointAt(run, 'approval').asked, [{ line: 2, text: 'Name the owner', result: 'partly', reason: 'One is unnamed.', before: 'done' }]);
});

test('an updated line is told at no checkpoint beside its step, after one that showed it, or in a later attempt, and a state without `before` tells nothing', async () => {
  const { askedAt } = await import('../../plugins/maister/skills/workflow-engine/scripts/lib/change-replies.mjs');
  const stamp = { round: 1, attempt: 1 };
  const doc = ({ before = { before: 'partly' }, attempt = 1, g = [], b = {} } = {}) => ({
    workflow: { nodes: {
      a: { kind: 'direct', needs: [], status: 'completed', attempt },
      b: { kind: 'direct', needs: ['a'], status: 'completed' },
      side: { kind: 'gate', needs: [], status: 'pending' },
      g: { kind: 'gate', needs: ['b'], status: 'pending', reruns: { back: 'b' } },
    } },
    node_summaries: {
      a: {
        decisions: [
          { decision: 'Asked for a change: x', by: 'operator', rework: true, question_id: 'a-rework', answer: 'x\ny', ...stamp, at: '2026-01-05T09:00:00Z', via: 'cockpit' },
          { decision: 'Keep it', by: 'operator', question_id: 'a-breadth', question: 'Keep?', answer: 'Keep it', round: 2, attempt: 1, at: '2026-01-05T09:30:00Z', via: 'cockpit' },
        ],
        change_replies: [{ line: 1, result: 'done', ...stamp }, { line: 2, result: 'done', ...before, ...stamp }],
      },
      b,
      g: { decisions: g },
    },
  });
  const told = { line: 2, text: 'y', result: 'done', before: 'partly' };
  assert.deepEqual(askedAt(doc(), 'g').asked, [told]);
  assert.deepEqual(askedAt(doc(), 'held-approval').asked, [told]);
  assert.equal(askedAt(doc(), 'side'), null);
  assert.equal(askedAt(doc({ before: {} }), 'g'), null, 'a state written before the value was kept');
  assert.equal(askedAt(doc({ attempt: 2 }), 'g'), null, 'the step runs again');
  const back = { option: 'back', by: 'operator', attempt: 1, reruns: 'b', note: 'z', at: '2026-01-05T10:00:00Z' };
  assert.deepEqual(askedAt(doc({ g: [back] }), 'g').asked, [{ line: 1, text: 'z' }], 'the checkpoint showed it, then sent a later step back');
  // Another step's open change keeps the numbers it has today; the updated line counts on from it.
  const open = { decisions: [{ decision: 'Asked for a change: z', by: 'operator', rework: true, question_id: 'b-rework', answer: 'z', ...stamp, at: '2026-01-05T09:40:00Z', via: 'cockpit' }] };
  assert.deepEqual(askedAt(doc({ b: open }), 'g').asked, [{ line: 1, text: 'z' }, { ...told, line: 3 }]);
});

// ---------------------------------------------------------------------------
// a person's name and time copied onto a question nobody asked
// ---------------------------------------------------------------------------

const MARKS = ['What does a release with no date say when no claim was closed?', 'How are several open claims named after a release?'];
const MARK_WAYS = [[{ id: 'way-1', way: 'The plain release', brings: 'the date is dropped' }, { id: 'way-2', way: 'Another wording', brings: 'you write it' }],
  [{ id: 'way-1', way: 'One sentence each', brings: 'each claim is named' }, { id: 'way-2', way: 'One sentence for all', brings: 'a row links each' }]];
const markLine = index => `Your choice: ${MARKS[index]} → ${MARK_WAYS[index].map(each => `${each.way} — ${each.brings}`).join(' | ')}`;
const REPORT = `# Report\n\n## TL;DR\nYou get a panel.\n\n## Open Questions / Risks\n- ${markLine(0)}\n- ${markLine(1)}\n`;
/** The person's name copied without the time of the answer it was taken from. */
const UNTIMED = { answered_by: WHO.answered_by, via: WHO.via };
const copiesOf = (names, who = WHO) => MARKS.map((question, index) => ({
  decision: `Settled ${index}`, by: 'operator', question_id: names[index], question, answer: 'Keep it', recommended: 'Keep it', as_recommended: true, ...who,
}));
const notTheirs = result => result.stderr.split('\n').filter(line => line.startsWith('warning: answer-not-the-persons:'));

/** `scoping`, whose report marks two choices, asked two of its own questions in other words and answered; `beside` lands with the answer. */
async function copiedRun(t, { report = REPORT, beside = {}, ids = ['scope-breadth', 'scope-depth'], extra = {} } = {}) {
  const { choiceName } = await import('../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs');
  const engine = suspendingEngine(t);
  const root = scratchTree(t, { 'set-lines.yml': `${LINES_DEFINITION.replace('    uses: direct:scoping\n', '    uses: direct:scoping\n    outputs: {artifacts: {report: outputs/report.md}}\n')}document_kinds:\n  scoping: {report: document}\n`, 'set-lines.md': LINES_PROSE });
  const run = scratch(t, { name: '2026-01-05-set-lines' });
  freeze(run, { definition: path.join(root, 'set-lines.yml'), orchestrator: { driver: COCKPIT } });
  write(run, { nodes: { scoping: { status: 'running' } } });
  fs.mkdirSync(path.join(run.dir, 'outputs'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, 'outputs/report.md'), report);
  const names = MARKS.map(choiceName);
  const folded = roundOf(engine, run, 'scoping', ids, { answers: Object.fromEntries([...ids, ...(extra.questions ?? []).map(each => each.id)].map(id => [id, 'keep'])) }, { beside: typeof beside === 'function' ? beside(names) : beside, extra });
  return { engine, run, names, folded };
}

const RESOLVED = {
  'with its ways': (name, index) => ({ risk: MARKS[index], tag: 'resolved', ways: MARK_WAYS[index], choice: name, answer: 'Keep it' }),
  'without its ways': (name, index) => ({ risk: MARKS[index], tag: 'resolved', choice: name, answer: 'Keep it' }),
  'as its words alone': (_name, index) => `resolved: ${MARKS[index]}`,
};

test('an answer copied onto a marked choice nobody asked is the run\'s own, and the next checkpoint still asks the choice', async t => {
  for (const [shape, risk] of Object.entries(RESOLVED)) {
    for (const [once, who] of [[true, WHO], [false, WHO], [true, UNTIMED], [false, UNTIMED], [false, { ...UNTIMED, at: null }]]) {
      const what = `${shape}, ${once ? 'in the write that records the answers' : 'in a later one'}, ${who.at ? 'timed' : 'untimed'}`;
      const sent = names => ({ decisions: copiesOf(names, who), risks: names.map(risk) });
      const { run, names, folded } = await copiedRun(t, { beside: once ? sent : {} });
      const landed = once ? folded : closes(run, 'scoping', sent(names));
      const warnings = notTheirs(landed);
      assert.equal(warnings.length, 2, `${what}: ${landed.stderr}`);
      assert.equal(warnings[0], `warning: answer-not-the-persons:scoping — the answer "Keep it" to "${MARKS[0]}" was sent as a person's and is recorded as the run's own: `
        + (who.at ? 'it carries the name and time of the answers to this step\'s questions, and none of those was asked under its question_id. '
          : 'it carries the name of a person who answered other questions and no time, and this step asked nothing under its question_id. ')
        + 'The person\'s answer stands under the question that was asked; record nothing more for it', what);
      if (once) closes(run, 'scoping');
      const { decisions } = summaryOf(run);
      assert.deepEqual(decisions.filter(item => item.by === 'operator').map(item => item.question_id), ['scope-breadth', 'scope-depth'], what);
      const copies = decisions.filter(item => names.includes(item.question_id));
      assert.deepEqual(copies.map(item => [item.by, ...['answered_by', 'at', 'via', 'actor'].map(key => Object.hasOwn(item, key))]), names.map(() => ['run', false, false, false, false]), what);
      closes(run, 'detailing');
      const [request] = [verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--request'])];
      assert.equal(request.code, 0, request.stderr);
      assert.deepEqual((JSON.parse(request.stdout).choices ?? []).map(each => [each.choice, each.ways.map(way => way.id)]), names.map(name => [name, ['way-1', 'way-2']]), what);
    }
  }
});

test('a choice nobody was asked stays open when a person\'s name is put on it, whatever time or id comes with it or is missing', async t => {
  const NO_TIME = 'it names a person and no time, and nobody was asked that choice';
  const NO_SUCH = 'it carries a time that no answer of that person has, and nobody was asked that choice';
  const NO_ID = 'it carries the time of another answer and no question_id, and nobody was asked that choice';
  const bare = ({ question_id: _id, ...item }) => item;
  const cases = [
    ['a time no answer has', item => ({ ...item, ...LATER }), NO_SUCH],
    ['a name the run does not know, no time', item => ({ ...item, ...UNTIMED, answered_by: 'robin', at: undefined }), NO_TIME],
    ['a name the run does not know, the time of the set', item => ({ ...item, answered_by: 'robin' }), NO_SUCH],
    ['no question_id, no time', item => ({ ...bare(item), at: undefined }), NO_TIME],
    ['no question_id, a time no answer has', item => ({ ...bare(item), ...LATER }), NO_SUCH],
    ['no question_id, the time of the set', item => bare(item), NO_ID],
    ['the choice under `choice`', (item, name) => ({ ...bare(item), question: undefined, choice: name, ...LATER }), NO_SUCH],
  ];
  for (const [what, change, why] of cases) {
    const { run, names } = await copiedRun(t);
    const landed = closes(run, 'scoping', { decisions: copiesOf(names).slice(0, 1).map(item => JSON.parse(JSON.stringify(change(item, names[0])))), risks: [RESOLVED['without its ways'](names[0], 0)] });
    assert.deepEqual(notTheirs(landed).map(line => line.includes(`is recorded as the run's own: ${why}. `)), [true], `${what}: ${landed.stderr}`);
    const settled = summaryOf(run).decisions.at(-1);
    assert.deepEqual([settled.by, settled.answered_by, settled.at], ['run', undefined, undefined], what);
    closes(run, 'detailing');
    const request = verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--request']);
    assert.ok((JSON.parse(request.stdout).choices ?? []).some(each => each.choice === names[0]), `${what}: ${request.stdout}`);

    // The same at the terminal is the person's, as they said it in session.
    const session = await copiedRun(t);
    fs.writeFileSync(session.run.state, fs.readFileSync(session.run.state, 'utf8').replace(/^ {2}driver:.*\n(?: {4}.*\n)*/m, ''));
    assert.deepEqual(notTheirs(closes(session.run, 'scoping', { decisions: copiesOf(names).slice(0, 1).map(item => JSON.parse(JSON.stringify(change(item, names[0])))) })), [], what);
    assert.equal(summaryOf(session.run).decisions.at(-1).by, 'operator', what);
  }
});

test('a person\'s words on what is no open choice of the run stay theirs, with no id and no time', async t => {
  const { run } = await copiedRun(t);
  const landed = closes(run, 'scoping', { decisions: [{ decision: 'The queue comes first, chosen by a person', by: 'operator', answered_by: 'dana' }, { decision: 'Weekly', by: 'operator', question_id: 'rhythm', question: 'How often?', answer: 'Weekly', ...LATER }] });
  assert.deepEqual(notTheirs(landed), []);
  assert.deepEqual(summaryOf(run).decisions.slice(-2).map(item => [item.by, item.answered_by]), [['operator', 'dana'], ['operator', LATER.answered_by]]);
});

test('a resolved item for a choice the report no longer marks is left open beside the copy that claimed to settle it', async t => {
  const { run, names } = await copiedRun(t, { report: '# Report\n\n## TL;DR\nYou get a panel.\n' });
  const landed = closes(run, 'scoping', { decisions: copiesOf(names).slice(0, 1), risks: [RESOLVED['without its ways'](names[0], 0)] });
  assert.equal(notTheirs(landed).length, 1, landed.stderr);
  assert.deepEqual(summaryOf(run).risks.map(each => [each.risk, each.tag, Object.hasOwn(each, 'answer')]), [[MARKS[0], 'open', false]]);
});

test('an answer the set asked under the choice\'s name, one whose time another step\'s answer has, and one a terminal run records stay the person\'s', async t => {
  const shared = await copiedRun(t, { ids: ['scope-breadth'], extra: await (async () => {
    const { choiceName } = await import('../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs');
    return { questions: [keepOrDrop('scope-breadth'), ...MARKS.map((question, index) => ({ id: choiceName(question), question, options: MARK_WAYS[index].map((way, place) => ({ id: place ? 'drop' : 'keep', label: way.way })) }))] };
  })() });
  const landed = closes(shared.run, 'scoping', { decisions: summaryOf(shared.run).decisions });
  assert.deepEqual(notTheirs(landed), []);
  assert.deepEqual(summaryOf(shared.run).decisions.map(item => item.by), ['operator', 'operator', 'operator']);
  // In other words with the time of the answer held, it takes nothing's place: the person's own answers stay.
  const held = summaryOf(shared.run).decisions;
  const reworded = notTheirs(write(shared.run, { node_summaries: { scoping: { decisions: copiesOf(shared.names) } } }));
  assert.deepEqual(reworded.map(line => line.includes('is not recorded: the answer the person gave')), [true, true]);
  assert.deepEqual(summaryOf(shared.run).decisions, held);

  const timed = await copiedRun(t);
  closes(timed.run, 'scoping');
  assert.deepEqual(notTheirs(closes(timed.run, 'detailing', { decisions: copiesOf(timed.names) })), []);

  const session = await copiedRun(t);
  fs.writeFileSync(session.run.state, fs.readFileSync(session.run.state, 'utf8').replace(/^ {2}driver:.*\n(?: {4}.*\n)*/m, ''));
  assert.equal(readState(session.run).orchestrator.driver, undefined);
  assert.deepEqual(notTheirs(closes(session.run, 'scoping', { decisions: copiesOf(session.names) })), []);
});

test('with no time, an answer relayed, held before or given elsewhere, and one in a terminal run stay as sent', async t => {
  const first = names => copiesOf(names, UNTIMED).slice(0, 1);
  const relayed = await copiedRun(t);
  assert.deepEqual(notTheirs(closes(relayed.run, 'scoping', { decisions: first(relayed.names).map(each => ({ ...each, on_behalf_of: 'kim' })) })), []);

  // One an earlier version let in is held as it is: sent again, it is no news.
  const older = await copiedRun(t);
  closes(older.run, 'scoping', { decisions: first(older.names).map(each => ({ ...each, on_behalf_of: 'kim' })) });
  fs.writeFileSync(older.run.state, fs.readFileSync(older.run.state, 'utf8').replace(/^ *on_behalf_of: .*\n/m, ''));
  assert.deepEqual(summaryOf(older.run).decisions.map(item => item.on_behalf_of), [undefined, undefined, undefined]);
  assert.deepEqual(notTheirs(write(older.run, { node_summaries: { scoping: { decisions: first(older.names) } } })), []);
  assert.deepEqual(summaryOf(older.run).decisions.map(item => item.by), ['operator', 'operator', 'operator']);

  // Asked and answered in one step, said again in the next.
  const { choiceName } = await import('../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs');
  const name = choiceName(MARKS[0]);
  const again = await copiedRun(t, { ids: ['scope-breadth', name], extra: { questions: [keepOrDrop('scope-breadth'), { ...keepOrDrop(name), question: MARKS[0] }] } });
  closes(again.run, 'scoping');
  assert.deepEqual(notTheirs(closes(again.run, 'detailing', { decisions: first([name]) })), []);
  assert.deepEqual(summaryOf(again.run, 'detailing').decisions.map(item => [item.by, item.answered_by]), [['operator', 'dana']]);

  // Asked in the marked choice's words under an id of the step's own, then said again under the choice's.
  for (const step of ['scoping', 'detailing']) {
    const own = await copiedRun(t, { ids: ['scope-breadth', 'no-date'], extra: { questions: [keepOrDrop('scope-breadth'), { ...keepOrDrop('no-date'), question: MARKS[0] }] } });
    if (step === 'detailing') closes(own.run, 'scoping');
    const landed = closes(own.run, step, { decisions: copiesOf(own.names, UNTIMED) });
    assert.deepEqual(notTheirs(landed).map(line => line.includes(MARKS[1])), [true], `${step}: only the choice nobody asked is a copy: ${landed.stderr}`);
    const sent = summaryOf(own.run, step).decisions.filter(item => own.names.includes(item.question_id));
    assert.deepEqual(sent.map(item => [item.by, item.answered_by]), [['operator', 'dana'], ['run', undefined]], step);
  }

  // Another answer to a question the person answered is theirs only with a time of its own.
  for (const step of ['scoping', 'detailing']) {
    for (const [time, by] of [[{}, 'run'], [{ at: LATER.at }, 'operator']]) {
      const own = await copiedRun(t, { ids: ['scope-breadth', 'no-date'], extra: { questions: [keepOrDrop('scope-breadth'), { ...keepOrDrop('no-date'), question: MARKS[0] }] } });
      if (step === 'detailing') closes(own.run, 'scoping');
      for (const id of step === 'detailing' ? [own.names[0], 'no-date'] : [own.names[0]]) {
        const landed = closes(own.run, step, { decisions: first([id]).map(each => ({ ...each, ...time, answer: 'Drop it' })) });
        const what = `${step}, ${id}, ${by}`;
        assert.deepEqual(notTheirs(landed).map(line => line.includes('it carries no time, and the person who is named answered this question in other words. ')), by === 'run' ? [true] : [], `${what}: ${landed.stderr}`);
        assert.deepEqual(summaryOf(own.run, step).decisions.filter(item => item.question_id === id).map(item => [item.by, item.answer]), [[by, 'Drop it']], what);
        assert.equal(summaryOf(own.run).decisions.find(item => item.question_id === 'no-date').answer, 'Keep it', what);
      }
    }
  }

  const session = await copiedRun(t);
  fs.writeFileSync(session.run.state, fs.readFileSync(session.run.state, 'utf8').replace(/^ {2}driver:.*\n(?: {4}.*\n)*/m, ''));
  assert.equal(readState(session.run).orchestrator.driver, undefined);
  assert.deepEqual(notTheirs(closes(session.run, 'scoping', { decisions: first(session.names) })), []);
});
