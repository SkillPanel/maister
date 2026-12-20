import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { FIXTURES, agyEngine, agyRoot, delegating, freeze, reach, readState, run as runScript, scratch } from '../helpers.mjs';
import { answerCovered, answerEvidence } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state.mjs';

// The Antigravity CLI's outcome hook leaves the note every host with a hook
// leaves (`.ask.result.json`), read from `ask_question`'s `A<n>:` lines through
// the label map the engine wrote beside the record. The state writer of the
// agy build judges a gate's answer from a current note, as Codex's does: a
// note that is no person's refuses the write with the agy text, a person's
// note records it, and with no current note the answer stands on the
// session's word. Every write here runs the built agy engine, whose stamp is
// agy's; nothing sets a host variable.

const NOTE = '.ask.result.json';
const USED = '.ask.result.used.json';
const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const GATE = 'review-approval';
const CONTINUE = { nodes: { [GATE]: { status: 'completed' } }, node_summaries: { [GATE]: { decisions: [{ option: 'publish-draft' }] } } };
const at = '2026-12-05T10:00:00.000Z';

/** The call the engine prints at the gate, and its label map, as `ask_question` takes them. */
const CALL = { questions: [{ question: 'Review complete. Publish the draft?', options: ['Publish the draft (Recommended)', 'Send it back', 'Abandon', 'More details'], is_multi_select: false }] };
const LABELS = { A1: { question: 'decision', multi: false, labels: { 'Publish the draft': 'publish-draft', 'Send it back': 'send-back', Abandon: 'abandon' } } };

const agyNoteOf = async result => {
  const { agyNote } = await import(pathToFileURL(path.join(agyRoot(), 'hooks/record-question-outcome.mjs')).href);
  return agyNote(result, CALL, LABELS, at);
};
const placeNote = (dir, note, name = NOTE) => fs.writeFileSync(path.join(dir, name), `${JSON.stringify(note, null, 2)}\n`);
const record = (run, patch) => runScript(agyEngine(), ['write-state', `--state=${run.state}`], delegating(patch));

/** A run of the review loop with its review done, its checkpoint next. */
function atCheckpoint(t) {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  reach(run, { nodes: { review: { status: 'completed' } } });
  return run;
}

test('agy evidence: a current note that is no person\'s answer — User Skipped, headless, empty, or a failed call — refuses the gate write with the agy text, and nothing is written', async t => {
  for (const result of ['A1: User Skipped', 'Duration: 2s\nA1: ', '', 'A1: More details']) {
    const run = atCheckpoint(t);
    const note = await agyNoteOf(result);
    assert.equal(note.outcome, 'none', JSON.stringify(result));
    placeNote(run.dir, note);
    const before = fs.readFileSync(run.state, 'utf8');
    const refused = record(run, CONTINUE);
    assert.equal(refused.code, 1, `${JSON.stringify(result)}: ${refused.stdout}`);
    assert.match(refused.stderr, /state-answer-needs-person/);
    assert.match(refused.stderr, /ask_question returned no person's answer/);
    assert.match(refused.stderr, /User Skipped/);
    assert.match(refused.stderr, /ask it again through the engine/i);
    assert.match(refused.stderr, /print mode/);
    assert.doesNotMatch(refused.stderr, /request_user_input|autopilot/, 'neither Codex\'s nor Copilot\'s way on');
    assert.equal(fs.readFileSync(run.state, 'utf8'), before, 'nothing written');
  }
});

test('agy evidence: a current person note naming the option records the answer and retires the note; one naming another option refuses it', async t => {
  const run = atCheckpoint(t);
  placeNote(run.dir, await agyNoteOf('Duration: 5s\nA1: Publish the draft (Recommended)'));
  const recorded = record(run, CONTINUE);
  assert.equal(recorded.code, 0, recorded.stderr);
  assert.equal(readState(run).node_summaries[GATE].decisions.at(-1).option, 'publish-draft');
  assert.equal(fs.existsSync(path.join(run.dir, NOTE)), false, 'the note the write relied on is retired');
  assert.equal(fs.existsSync(path.join(run.dir, USED)), true);

  const other = atCheckpoint(t);
  placeNote(other.dir, await agyNoteOf('A1: Abandon'));
  const mismatch = record(other, CONTINUE);
  assert.equal(mismatch.code, 1, 'the note names another option');
  assert.match(mismatch.stderr, /state-answer-needs-person/);
});

test('agy evidence: with no current note — none at all, or only a retired one — the answer stands on the session\'s word, as on Codex', t => {
  const plain = atCheckpoint(t);
  const recorded = record(plain, CONTINUE);
  assert.equal(recorded.code, 0, recorded.stderr);
  assert.equal(readState(plain).node_summaries[GATE].decisions[0].option, 'publish-draft');

  const retired = atCheckpoint(t);
  placeNote(retired.dir, { outcome: 'none', at, questions: ['decision'] }, USED);
  const stood = record(retired, CONTINUE);
  assert.equal(stood.code, 0, `a retired note does not count: ${stood.stderr}`);
});

// A direction step's form returns a row id for each direction and each
// clickable row, `<option>/<direction id>`. The writer reads it as the option
// before the slash, and for the marking continue only when the suffix is the
// direction the mark records.

test('agy evidence: a direction or clickable row id names its option, and a direction row only the direction the mark records', t => {
  const run = scratch(t);
  const covered = (value, answer) => {
    fs.writeFileSync(path.join(run.dir, '.ask.result.json'), `${JSON.stringify({ outcome: 'person', at: '2026-12-15T12:00:00.000Z', questions: ['decision'], answers: value })}\n`);
    return answerCovered(answerEvidence(run.dir, {}, 'agy'), answer);
  };
  const mark = { version: 'v002', direction: 'calm' };
  assert.equal(covered('choose-direction/calm', { kind: 'checkpoint', option: 'choose-direction', mark }), true, 'the direction picked');
  assert.equal(covered('make-clickable/calm', { kind: 'send-back', option: 'make-clickable' }), true, 'the clickable revise');
  assert.equal(covered('choose-direction/calm', { kind: 'checkpoint', option: 'choose-direction', mark: { ...mark, direction: 'bold' } }), false, 'another direction than the one picked');
  assert.equal(covered('pick-direction/calm', { kind: 'checkpoint', option: 'choose-direction', mark }), false, 'a prefix that is no option of the gate');
  assert.equal(covered('make-clickable/calm', { kind: 'checkpoint', option: 'choose-direction', mark }), false, 'another option\'s row');
});

// An open product choice's options carry ids of their own, `<choice>/<way id>`
// for a way. The note the hook leaves holds the one picked, and the writer
// takes the pick the question's own line printed for it, and no other.

const CHOICE = 'choice-who-may-remove-a-book-8038bc88';

/** A run of the review loop whose draft left one choice open, its checkpoint next. */
function atOpenChoice(t) {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  reach(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.', risks: ['Your choice: Who may remove a book? → Its owner — nobody loses one | Anyone'] } } });
  return run;
}

/** The choice as this build's engine asks it: the call, and the patch printed for each option by its label. */
function askChoice(run) {
  const asked = runScript(agyEngine(), ['gate-brief', `--state=${run.state}`, '--node=review-approval', '--ask']);
  assert.equal(asked.code, 0, asked.stderr);
  const [lines, call] = asked.stdout.replace(/\r\n/g, '\n').split(/\n\n(?=\{)/);
  const patches = new Map([...lines.matchAll(/^answer (?:named )?("[^"]*"): record it through write-state --next: (\{.*\})$/gm)].map(([, label, patch]) => [JSON.parse(label), JSON.parse(patch)]));
  return { call: JSON.parse(call), patches };
}

/** The note this build's after-question hook leaves for the answer. */
function outcomeOf(run, payload) {
  const ran = spawnSync(process.execPath, [path.join(agyRoot(), 'hooks/record-question-outcome.mjs')], { input: JSON.stringify({ cwd: run.root, ...payload }), encoding: 'utf8' });
  assert.equal(ran.status, 0, ran.stderr);
  return JSON.parse(fs.readFileSync(path.join(run.dir, '.ask.result.json'), 'utf8'));
}

test('agy evidence: a way\'s label leaves the note that lets its own pick be recorded, and no other', t => {
  const writes = (run, patch) => runScript(agyEngine(), ['write-state', `--state=${run.state}`], patch);
  const payload = (call, answer) => ({ conversationId: 'main', toolCall: { name: 'ask_question', args: call }, result: `A1: ${answer}` });
  const run = atOpenChoice(t);
  const { call, patches } = askChoice(run);
  const note = outcomeOf(run, payload(call, 'Its owner'));
  assert.deepEqual([note.outcome, note.answers, note.typed], ['person', `${CHOICE}/way-1`, undefined]);
  const other = writes(run, patches.get('Anyone'));
  assert.match(other.stderr, /^state-answer-needs-person: /m);
  assert.match(writes(run, patches.get('Go on without choosing')).stderr, /^state-answer-needs-person: /m);
  const taken = writes(run, patches.get('Its owner'));
  assert.equal(taken.code, 0, taken.stderr);
  assert.deepEqual(readState(run).node_summaries['review-approval'].decisions.map(item => [item.choice, item.way, item.via]), [[CHOICE, 'way-1', 'terminal']]);
  assert.equal(fs.existsSync(path.join(run.dir, '.ask.result.json')), false, 'the pick uses the note up');

  // "Ask me first" is a person's answer that records nothing.
  const asking = atOpenChoice(t);
  const first = askChoice(asking);
  assert.equal(outcomeOf(asking, payload(first.call, 'Ask me first')).answers, `${CHOICE}/ask-first`);
  for (const patch of first.patches.values()) assert.match(writes(asking, patch).stderr, /^state-answer-needs-person: /m);
});
