import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, codexEngine, codexRoot, freeze, reach, readState, run as runScript, scratch } from '../helpers.mjs';
import { codexNote } from '../../plugins/maister/hooks/record-question-outcome.mjs';
import { answerCovered, answerEvidence, needsPerson, writeState } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state.mjs';

// Codex's question tool, `request_user_input`, returns the labels a person
// chose, `{"answers":{"<id>":{"answers":[…]}}}` as a JSON string, while the
// engine records option ids. The outcome hook maps each label back through the
// label map the engine wrote beside the question record and leaves the note
// every host leaves; the state writer then judges a gate's answer from that
// note on Codex as it does on Copilot CLI, except that with no current note a
// typed answer stands on the session's word, as on Claude Code. Each Codex
// branch is called here with the host `codex`.

const LABELS = {
  decision: { 'Publish the draft': 'publish-draft', 'Revise it': 'revise' },
};
const at = '2026-12-04T10:00:00.000Z';
const result = answers => JSON.stringify({ answers });

test('the parse: a label maps to its option id, its (Recommended) suffix dropped', () => {
  const note = codexNote(result({ decision: { answers: ['Publish the draft (Recommended)'] } }), LABELS, at);
  assert.deepEqual(note, { outcome: 'person', at, questions: ['decision'], answers: 'publish-draft' });
  assert.deepEqual(codexNote(result({ decision: { answers: ['Revise it'] } }), LABELS, at).answers, 'revise');
});

test('the parse: a label the map does not hold is no answer', () => {
  assert.deepEqual(codexNote(result({ decision: { answers: ['Ship it'] } }), LABELS, at), { outcome: 'none', at, questions: ['decision'] });
  assert.equal(codexNote(result({ decision: { answers: ['Revise it'] } }), null, at).outcome, 'none', 'no map, no label is known');
});

test('the parse: None of the above with a note is the person\'s own words; with no note it is no answer', () => {
  const typed = codexNote(result({ decision: { answers: ['None of the above', 'user_note: hold it until Monday'] } }), LABELS, at);
  assert.deepEqual(typed, { outcome: 'person', at, questions: ['decision'], answers: 'hold it until Monday', typed: ['decision'] });
  assert.deepEqual(codexNote(result({ decision: { answers: ['None of the above'] } }), LABELS, at), { outcome: 'none', at, questions: ['decision'] });
  assert.equal(codexNote(result({ decision: { answers: ['None of the above', 'user_note:   '] } }), LABELS, at).outcome, 'none', 'a blank note is no note');
});

test('the parse: None of the above with the note "details" asks for the brief and is no answer', () => {
  for (const words of ['details', '  Details ', 'DETAILS']) {
    const asked = codexNote(result({ decision: { answers: ['None of the above', `user_note: ${words}`] } }), LABELS, at);
    assert.deepEqual(asked, { outcome: 'none', at, questions: ['decision'] }, JSON.stringify(words));
  }
  const reasoned = codexNote(result({ decision: { answers: ['None of the above', 'user_note: details are wrong, revise'] } }), LABELS, at);
  assert.equal(reasoned.outcome, 'person', 'a note that says more than "details" is the person\'s own words');
});

test('the parse: an empty result is nobody answering; anything unreadable is no answer', () => {
  assert.deepEqual(codexNote(result({}), LABELS, at), { outcome: 'host', at, questions: ['decision'] });
  assert.equal(codexNote('{"accepted":true}', LABELS, at).outcome, 'none');
  assert.equal(codexNote('not json', LABELS, at).outcome, 'none');
  assert.equal(codexNote({ answers: { decision: { answers: ['Revise it'] } } }, LABELS, at).answers, 'revise', 'an object result reads as its string would');
});

test('the parse: several questions give a map by question id, a split item\'s labels its original question\'s', () => {
  const labels = {
    ...LABELS,
    'features-1': { Yes: { question: 'features', option: 'search' } },
    'features-2': { Yes: { question: 'features', option: 'export' } },
  };
  const note = codexNote(result({ decision: { answers: ['Revise it'] }, 'features-1': { answers: ['Yes'] }, 'features-2': { answers: ['Yes'] } }), labels, at);
  assert.deepEqual(note, { outcome: 'person', at, questions: ['decision', 'features'], answers: { decision: 'revise', features: 'search, export' } });
});

// ---------------------------------------------------------------------------
// the state writer's reads of the note
// ---------------------------------------------------------------------------

const NOTE = '.ask.result.json';
const USED = '.ask.result.used.json';
const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const CONTINUE = { nodes: { 'review-approval': { status: 'completed' } }, node_summaries: { 'review-approval': { decisions: [{ option: 'publish-draft' }] } } };

const note = (dir, outcome, name = NOTE) => fs.writeFileSync(path.join(dir, name), `${JSON.stringify({ outcome, at, questions: ['decision'] })}\n`);

test('answerEvidence on Codex: null with no current note, a retired one included; a current host, none or empty note is no person\'s', t => {
  const run = scratch(t);
  assert.equal(answerEvidence(run.dir, {}, 'codex'), null, 'no note at all');
  note(run.dir, 'person', USED);
  assert.equal(answerEvidence(run.dir, {}, 'codex'), null, 'only a retired note: a typed answer stands on the session\'s word');
  assert.deepEqual(answerEvidence(run.dir, {}, 'copilot'), { person: false, host: false, questions: [] }, 'Copilot keeps its rule');
  note(run.dir, 'host');
  assert.deepEqual(answerEvidence(run.dir, {}, 'codex'), { person: false, host: true, questions: ['decision'] });
  note(run.dir, 'none');
  assert.deepEqual(answerEvidence(run.dir, {}, 'codex'), { person: false, host: false, questions: [] });
  fs.writeFileSync(path.join(run.dir, NOTE), '');
  assert.deepEqual(answerEvidence(run.dir, {}, 'codex'), { person: false, host: false, questions: [] });
  assert.equal(answerEvidence(run.dir, {}, 'claude'), null, 'Claude Code reads no note');
});

test('the refusal on Codex says to ask again, then as plain text with the turn ended, never through a tool that queues the question', () => {
  const { message, code } = needsPerson('an answer at review-approval', { host: 'codex' });
  assert.equal(code, 'state-answer-needs-person');
  assert.match(message, /then ask it with request_user_input, or as plain text in your message and end the turn, and record the answer the person types in the next turn\./);
  assert.doesNotMatch(message, /request_user_input_async|autopilot/);
});

/** A run of the review loop with its review done, its checkpoint next. */
function atCheckpoint(t) {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  reach(run, { nodes: { review: { status: 'completed' } } });
  return run;
}

test('the typed read on Codex: with no current note the answer stands; a current host, none or empty note refuses it', t => {
  const plain = atCheckpoint(t);
  const recorded = writeState({ state: plain.state, patch: CONTINUE, shipped: 'codex' });
  assert.equal(recorded.ok, true, JSON.stringify(recorded.errors));
  assert.equal(readState(plain).node_summaries['review-approval'].decisions[0].option, 'publish-draft');

  const retired = atCheckpoint(t);
  note(retired.dir, 'host', USED);
  assert.equal(writeState({ state: retired.state, patch: CONTINUE, shipped: 'codex' }).ok, true, 'a retired note does not count');

  for (const outcome of ['host', 'none', '']) {
    const run = atCheckpoint(t);
    if (outcome === '') fs.writeFileSync(path.join(run.dir, NOTE), '');
    else note(run.dir, outcome);
    const before = fs.readFileSync(run.state, 'utf8');
    const refused = writeState({ state: run.state, patch: CONTINUE, shipped: 'codex' });
    assert.equal(refused.ok, false, `a current ${outcome || 'empty'} note`);
    assert.equal(refused.errors[0].code, 'state-answer-needs-person');
    assert.equal(fs.readFileSync(run.state, 'utf8'), before, 'nothing written');
  }

  const details = atCheckpoint(t);
  const asked = codexNote(result({ decision: { answers: ['None of the above', 'user_note: details'] } }), LABELS, at);
  fs.writeFileSync(path.join(details.dir, NOTE), `${JSON.stringify(asked)}\n`);
  const own = writeState({ state: details.state, patch: CONTINUE, shipped: 'codex' });
  assert.equal(own.ok, false, 'a details request does not cover the session\'s own pick');
  assert.equal(own.errors[0].code, 'state-answer-needs-person');

  const claude = atCheckpoint(t);
  note(claude.dir, 'host');
  assert.equal(writeState({ state: claude.state, patch: CONTINUE }).ok, true, 'the source tree reads no note');
});

// A direction step's form returns a row id for each direction and each
// clickable row, `<option>/<direction id>`. The writer reads it as the option
// before the slash, and for the marking continue only when the suffix is the
// direction the mark records.

test('Codex evidence: a direction or clickable row id names its option, and a direction row only the direction the mark records', t => {
  const run = scratch(t);
  const covered = (value, answer) => {
    fs.writeFileSync(path.join(run.dir, '.ask.result.json'), `${JSON.stringify({ outcome: 'person', at: '2026-12-15T12:00:00.000Z', questions: ['decision'], answers: value })}\n`);
    return answerCovered(answerEvidence(run.dir, {}, 'codex'), answer);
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
  const asked = runScript(codexEngine(), ['gate-brief', `--state=${run.state}`, '--node=review-approval', '--ask']);
  assert.equal(asked.code, 0, asked.stderr);
  const [lines, call] = asked.stdout.replace(/\r\n/g, '\n').split(/\n\n(?=\{)/);
  const patches = new Map([...lines.matchAll(/^answer (?:named )?("[^"]*"): record it through write-state --next: (\{.*\})$/gm)].map(([, label, patch]) => [JSON.parse(label), JSON.parse(patch)]));
  return { call: JSON.parse(call), patches };
}

/** The note this build's after-question hook leaves for the answer. */
function outcomeOf(run, payload) {
  const ran = spawnSync(process.execPath, [path.join(codexRoot(), 'hooks/record-question-outcome.mjs')], { input: JSON.stringify({ cwd: run.root, ...payload }), encoding: 'utf8' });
  assert.equal(ran.status, 0, ran.stderr);
  return JSON.parse(fs.readFileSync(path.join(run.dir, '.ask.result.json'), 'utf8'));
}

test('Codex evidence: a way\'s label leaves the note that lets its own pick be recorded, and no other', t => {
  const writes = (run, patch) => runScript(codexEngine(), ['write-state', `--state=${run.state}`], patch);
  const payload = (call, answer) => ({ session_id: 'main', tool_name: 'request_user_input', tool_input: call, tool_response: JSON.stringify({ answers: { decision: { answers: [].concat(answer) } } }) });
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

  // An option the three places left out is named in None of the above's note.
  const past = atOpenChoice(t);
  const named = askChoice(past);
  assert.deepEqual(outcomeOf(past, payload(named.call, ['None of the above', 'user_note: Go on without choosing'])).typed, ['decision']);
  const gone = writes(past, named.patches.get('Go on without choosing'));
  assert.equal(gone.code, 0, gone.stderr);
  assert.equal(readState(past).node_summaries['review-approval'].decisions.at(-1).left_open, true);
});
