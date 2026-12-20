import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, FIXTURES, ROOT, delegating, freeze, opencodeEngine, opencodeRoot, reach, readState, run as runScript, scratch, write as writeState } from '../helpers.mjs';
import { answerCovered, answerEvidence, needsPerson } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state.mjs';
import { opencodeSignature } from '../../plugins/maister/skills/workflow-engine/scripts/lib/ask-record.mjs';

// opencode's question tool returns one label list a question, in call order,
// or fails when the person dismisses the form. The outcome hook the opencode
// build ships maps each label back through the array label map the engine
// wrote beside the record and leaves the note every host leaves; the state
// writer then judges a gate's answer from that note by the Codex rule: only a
// current note counts, so with none a typed reply stands on the session's
// word. Each case runs end to end: the opencode engine prints the question,
// the built hook records the answer, the opencode engine writes the state.

const DEVELOPMENT = path.join(ENGINE_DIR, 'workflows/development.yml');
const SPEC_GATE = 'specification-approval';
const NOTE = '.ask.result.json';
const SESSION = 'ses_4f1a2b3c4d5e6f';

const write = (run, patch) => writeState(run, delegating(patch));
const opencode = (args, stdin) => runScript(opencodeEngine(), args, stdin);
const lf = text => text.replace(/\r\n/g, '\n');
const answerAt = option => ({ nodes: { [SPEC_GATE]: { status: 'completed' } }, node_summaries: { [SPEC_GATE]: { decisions: [{ option }] } } });
const record = (run, patch) => opencode(['write-state', `--state=${run.state}`], delegating(patch));

/** A development run waiting at the specification gate. */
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
      specification: { summary: 'The spec is written.', risks: [{ risk: 'Tags are assumed lowercase', tag: 'open', change: 'Fold tag case on input' }] },
      'spec-audit': { summary: 'The audit passes the spec.', recommends: { option: 'continue-to-planning', reason: 'The audit left nothing that blocks a plan' } },
    },
  });
  return run;
}

/** The gate's call as the opencode engine prints it, recorded beside the state with its label map. */
function askGate(run) {
  const result = opencode(['gate-brief', `--state=${run.state}`, `--node=${SPEC_GATE}`, '--ask']);
  assert.equal(result.code, 0, result.stderr);
  const text = lf(result.stdout);
  return JSON.parse(text.slice(text.indexOf('\n\n') + 2));
}

/** One of the opencode build's hooks, started as the plugin module starts it: Node on the script, the payload on stdin. */
function hook(script, payload) {
  const result = spawnSync(process.execPath, [path.join(opencodeRoot(), 'hooks', script)], { input: JSON.stringify(payload), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

/** The after-question hook for the main session's call `call`, then the note it left. */
function answered(run, call, after) {
  hook('record-question-outcome.mjs', { session_id: SESSION, cwd: run.root, tool_name: 'question', tool_input: call, ...after });
  return JSON.parse(fs.readFileSync(path.join(run.dir, NOTE), 'utf8'));
}

test('a current note counts as the person\'s answer, a label naming another option refused; with no current note a typed reply stands on the session\'s word', t => {
  const picked = atSpecGate(t);
  const call = askGate(picked);
  const note = answered(picked, call, { tool_response: { answers: [['Continue to the implementation plan (Recommended)']] } });
  assert.deepEqual([note.outcome, note.answers], ['person', 'continue-to-planning']);
  assert.equal(answerEvidence(picked.dir, readState(picked), 'opencode').person, true);
  const recorded = record(picked, answerAt('continue-to-planning'));
  assert.equal(recorded.code, 0, recorded.stderr);
  assert.equal(readState(picked).node_summaries[SPEC_GATE].decisions.at(-1).option, 'continue-to-planning');

  const other = atSpecGate(t);
  answered(other, askGate(other), { tool_response: { answers: [['Stop here']] } });
  const refused = record(other, answerAt('continue-to-planning'));
  assert.equal(refused.code, 1, 'the note names another option');
  assert.match(refused.stderr, /state-answer-needs-person/);

  // The person's own words: a label the map lacks, which the session maps to an option.
  const typed = atSpecGate(t);
  const own = answered(typed, askGate(typed), { tool_response: { answers: [['Stop, the spec needs a rewrite first']] } });
  assert.deepEqual(own.typed, ['decision']);
  const stood = record(typed, answerAt('stop-development'));
  assert.equal(stood.code, 0, stood.stderr);

  // With no current note a typed reply stands on the session's word, a retired note included.
  const plain = atSpecGate(t);
  assert.equal(answerEvidence(plain.dir, readState(plain), 'opencode'), null, 'no note at all');
  const bare = record(plain, answerAt('stop-development'));
  assert.equal(bare.code, 0, bare.stderr);
  const retired = atSpecGate(t);
  answered(retired, askGate(retired), { error: 'The user dismissed this question' });
  askGate(retired);
  assert.equal(fs.existsSync(path.join(retired.dir, NOTE)), false, 'asking again retires the note');
  assert.equal(answerEvidence(retired.dir, readState(retired), 'opencode'), null);
  const after = record(retired, answerAt('continue-to-planning'));
  assert.equal(after.code, 0, after.stderr);
});

test('a dismissed form, an empty list or Unanswered is outcome none and never recorded; the refusal names no autopilot', t => {
  for (const after of [
    { error: 'The user dismissed this question' },
    { tool_response: { answers: [[]] } },
    { tool_response: { answers: [['Unanswered']] } },
  ]) {
    const run = atSpecGate(t);
    const note = answered(run, askGate(run), after);
    assert.equal(note.outcome, 'none', JSON.stringify(after));
    assert.deepEqual(answerEvidence(run.dir, readState(run), 'opencode'), { person: false, host: false, questions: [] });
    const before = fs.readFileSync(run.state, 'utf8');
    const refused = record(run, answerAt('continue-to-planning'));
    assert.equal(refused.code, 1, JSON.stringify(after));
    assert.match(refused.stderr, /^state-answer-needs-person: /m);
    assert.match(refused.stderr, /the question tool returned no person's answer to it — the form was dismissed, or it came back empty or Unanswered/);
    assert.doesNotMatch(refused.stderr, /autopilot|request_user_input/);
    assert.equal(fs.readFileSync(run.state, 'utf8'), before, 'nothing written');
  }

  const { message, code } = needsPerson('an answer at review-approval', { host: 'opencode' });
  assert.equal(code, 'state-answer-needs-person');
  assert.match(message, /Ask it again through the engine — .* — which records the question afresh, then ask it with the question tool, or as plain text in your message and end the turn/);
  assert.match(message, /Never send the answer again with a name/);
  assert.doesNotMatch(message, /autopilot|request_user_input|Copilot/);
  assert.match(needsPerson('an answer at review-approval', { host: 'codex' }).message, /request_user_input/, 'Codex keeps its text');
});

test('opencodeSignature in the engine is the hand-over hook\'s copy, and the hook hands the engine\'s printed call over for a retyped one', t => {
  const body = (file, exported) => {
    const source = lf(fs.readFileSync(file, 'utf8'));
    const start = source.indexOf(`${exported ? 'export ' : ''}function opencodeSignature(call) {`);
    assert.ok(start >= 0, `${file} holds opencodeSignature`);
    const open = source.indexOf('{', start);
    return source.slice(open, source.indexOf('\n}\n', open) + 2);
  };
  const engine = body(path.join(ROOT, 'plugins/maister/skills/workflow-engine/scripts/lib/ask-record.mjs'), true);
  assert.equal(engine, body(path.join(ROOT, 'plugins/maister/hooks/hand-over-question.mjs'), false), 'the hand-over hook\'s copy');
  assert.equal(engine, body(path.join(ROOT, 'plugins/maister/hooks/record-question-outcome.mjs'), false), 'the outcome hook\'s copy');

  const run = atSpecGate(t);
  const call = askGate(run);
  const retyped = structuredClone(call);
  retyped.questions[0].question = 'Approve specification?';
  retyped.questions[0].options[0].label = 'Continue to the implementation plan';
  assert.equal(opencodeSignature(retyped), opencodeSignature(call), 'the mark and the question text do not tell two calls apart');
  assert.equal(opencodeSignature({ message: 'a form' }), null);
  const out = hook('hand-over-question.mjs', { session_id: SESSION, cwd: run.root, tool_name: 'question', tool_input: retyped });
  assert.deepEqual(JSON.parse(out), { hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: call } });
});

// A direction step's form returns a row id for each direction and each
// clickable row, `<option>/<direction id>`. The writer reads it as the option
// before the slash, and for the marking continue only when the suffix is the
// direction the mark records.

test('opencode evidence: a direction or clickable row id names its option, and a direction row only the direction the mark records', t => {
  const run = scratch(t);
  const covered = (value, answer) => {
    fs.writeFileSync(path.join(run.dir, '.ask.result.json'), `${JSON.stringify({ outcome: 'person', at: '2026-12-15T12:00:00.000Z', questions: ['decision'], answers: value })}\n`);
    return answerCovered(answerEvidence(run.dir, {}, 'opencode'), answer);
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
  freeze(run, { definition: path.join(FIXTURES, 'definitions/revise.yml') });
  reach(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.', risks: ['Your choice: Who may remove a book? → Its owner — nobody loses one | Anyone'] } } });
  return run;
}

/** The choice as this build's engine asks it: the call, and the patch printed for each option by its label. */
function askChoice(run) {
  const asked = runScript(opencodeEngine(), ['gate-brief', `--state=${run.state}`, '--node=review-approval', '--ask']);
  assert.equal(asked.code, 0, asked.stderr);
  const [lines, call] = asked.stdout.replace(/\r\n/g, '\n').split(/\n\n(?=\{)/);
  const patches = new Map([...lines.matchAll(/^answer (?:named )?("[^"]*"): record it through write-state --next: (\{.*\})$/gm)].map(([, label, patch]) => [JSON.parse(label), JSON.parse(patch)]));
  return { call: JSON.parse(call), patches };
}

/** The note this build's after-question hook leaves for the answer. */
function outcomeOf(run, payload) {
  const ran = spawnSync(process.execPath, [path.join(opencodeRoot(), 'hooks/record-question-outcome.mjs')], { input: JSON.stringify({ cwd: run.root, ...payload }), encoding: 'utf8' });
  assert.equal(ran.status, 0, ran.stderr);
  return JSON.parse(fs.readFileSync(path.join(run.dir, '.ask.result.json'), 'utf8'));
}

test('opencode evidence: a way\'s label leaves the note that lets its own pick be recorded, and no other', t => {
  const writes = (run, patch) => runScript(opencodeEngine(), ['write-state', `--state=${run.state}`], patch);
  const payload = (call, answer) => ({ session_id: SESSION, tool_name: 'question', tool_input: call, tool_response: { answers: [[answer]] } });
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
