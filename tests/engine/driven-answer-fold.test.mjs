import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, freeze, readState, scratch, verb, write } from '../helpers.mjs';
import { refreshIndex } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-index.mjs';
import { isChangeRecord, isEarlierAnswer } from '../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs';
import { roundsAsked } from '../../plugins/maister/skills/workflow-engine/scripts/lib/question-set.mjs';

// A driven resume writes a gate's summary with editor tools, so what it holds is
// what the session spelled. The re-validation write that closes the gate's index
// row folds a person's answer the way a patch's is folded: `by: operator` and the
// label, each only where the session left it out. Nothing else on the gate moves,
// and a write that closes no row folds nothing.

const OPTIONAL = path.join(FIXTURES, 'definitions/optional-step.yml');
const GATE = 'specification-approval';
const ASKED_LABEL = 'Continue to the audit, as the person read it';
const REVISE_LABEL = 'Revise the specification, as the person read it';
const PERSON = 'answered_by: dana, at: "2026-01-05T09:05:00Z", via: cockpit';

/** The optional-step run under a cockpit driver, its specification written, the gate the question now. */
function atGate(t) {
  const run = scratch(t);
  freeze(run, { definition: OPTIONAL, orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } });
  write(run, {
    nodes: { specification: { status: 'completed' } },
    node_summaries: { specification: { summary: 'Wrote the specification.' } },
  });
  return run;
}

/** Suspend on the gate, then record the answer as step 4 has a session write it, each of `items` a flow-map line. */
function sessionFold(run, option, items) {
  const gates = path.join(run.dir, 'gates');
  fs.mkdirSync(gates, { recursive: true });
  const request = path.join(gates, `${GATE}.request.yml`);
  const head = [
    'version: 1',
    `node: ${GATE}`,
    'kind: approval',
    'question: "Specification complete. Continue?"',
    'multiple: false',
    'options:',
    `  - {id: continue-to-audit, label: "${ASKED_LABEL}"}`,
    `  - {id: revise-specification, label: "${REVISE_LABEL}"}`,
    'asked_at: "2026-01-05T09:00:00Z"',
  ].join('\n');
  fs.writeFileSync(request, `${head}\nanswer: null\n`);
  refreshIndex(run.dir);
  write(run, {
    orchestrator: { gate_pending: { node: GATE, request: `gates/${GATE}.request.yml`, since: '2026-01-05T09:00:00Z' } },
    nodes: { [GATE]: { status: 'suspended' } },
  });
  fs.writeFileSync(request, `${head}\nanswer:\n  option: ${option}\n  answered_by: dana\n  at: "2026-01-05T09:05:00Z"\n  via: cockpit\n`);
  const text = fs.readFileSync(run.state, 'utf8')
    .replace(/^ {2}gate_pending: .*$/m, '  gate_pending: null')
    .replace(new RegExp(`^( {4}${GATE}: \\{kind: gate, status: )suspended`, 'm'), '$1completed');
  const lines = items.map(item => `      - ${item}\n`).join('');
  fs.writeFileSync(run.state, `${text}  ${GATE}:\n    decisions:\n${lines}    status: completed\n`);
}

const decisionsOf = run => readState(run).node_summaries[GATE].decisions;
const withoutClock = text => text.replace(/^ {2}updated: .*$/m, '');

test('a hand-written answer that leaves out by and decision gains both from the re-validation, under the label the person read', t => {
  const run = atGate(t);
  sessionFold(run, 'continue-to-audit', [`{option: continue-to-audit, ${PERSON}}`]);
  write(run, {});
  assert.deepEqual(decisionsOf(run), [{
    option: 'continue-to-audit',
    answered_by: 'dana',
    at: '2026-01-05T09:05:00Z',
    via: 'cockpit',
    decision: ASKED_LABEL,
    by: 'operator',
  }]);
});

/** The same fold with the answer written flat on the gate's summary — `answer: <option>` and who answered beside it. */
function flatFold(run, option) {
  sessionFold(run, option, []);
  const flat = `    answer: ${option}\n    answered_by: dana\n    at: "2026-01-05T09:05:00Z"\n    via: cockpit\n`;
  fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replace(/^ {4}decisions:\n/m, flat));
}

test('a hand-written flat answer becomes the gate\'s decision on the re-validation, with by and the label the person read', t => {
  const run = atGate(t);
  flatFold(run, 'continue-to-audit');
  write(run, {});
  const summary = readState(run).node_summaries[GATE];
  for (const key of ['answer', 'answered_by', 'at', 'via']) assert.equal(Object.hasOwn(summary, key), false, key);
  assert.deepEqual(summary.decisions, [{
    option: 'continue-to-audit',
    answered_by: 'dana',
    at: '2026-01-05T09:05:00Z',
    via: 'cockpit',
    decision: ASKED_LABEL,
    by: 'operator',
  }]);
});

test('a flat answer on a write that closes no row is left alone', t => {
  const run = atGate(t);
  flatFold(run, 'continue-to-audit');
  refreshIndex(run.dir);
  write(run, {});
  const summary = readState(run).node_summaries[GATE];
  assert.equal(summary.answer, 'continue-to-audit');
  assert.equal(Object.hasOwn(summary, 'decisions'), false);
});

test('an option the request does not list takes the definition\'s label', t => {
  const run = atGate(t);
  sessionFold(run, 'continue-to-planning', [`{option: continue-to-planning, ${PERSON}}`]);
  write(run, {});
  const [answer] = decisionsOf(run);
  assert.equal(answer.by, 'operator');
  assert.equal(answer.decision, 'Continue to planning, skip the audit');
});

test('a by and a decision the session spelled are kept', t => {
  const run = atGate(t);
  sessionFold(run, 'continue-to-audit', [`{option: continue-to-audit, decision: "In the session's own words", by: operator, ${PERSON}}`]);
  write(run, {});
  const [answer] = decisionsOf(run);
  assert.equal(answer.decision, 'In the session\'s own words');
  assert.equal(answer.by, 'operator');
});

test('a by alone gains the label, and a decision alone gains the by', t => {
  const byOnly = atGate(t);
  sessionFold(byOnly, 'continue-to-audit', [`{option: continue-to-audit, by: operator, ${PERSON}}`]);
  write(byOnly, {});
  assert.equal(decisionsOf(byOnly)[0].decision, ASKED_LABEL);

  const decisionOnly = atGate(t);
  sessionFold(decisionOnly, 'continue-to-audit', [`{option: continue-to-audit, decision: "Go on", ${PERSON}}`]);
  write(decisionOnly, {});
  assert.equal(decisionsOf(decisionOnly)[0].decision, 'Go on');
  assert.equal(decisionsOf(decisionOnly)[0].by, 'operator');
});

test('a second empty write changes nothing', t => {
  const run = atGate(t);
  sessionFold(run, 'continue-to-audit', [`{option: continue-to-audit, ${PERSON}}`]);
  write(run, {});
  const once = fs.readFileSync(run.state, 'utf8');
  const again = verb(['write-state', `--state=${run.state}`], {});
  assert.equal(again.code, 0, again.stderr);
  assert.doesNotMatch(again.stdout, /node_summaries/);
  assert.equal(withoutClock(fs.readFileSync(run.state, 'utf8')), withoutClock(once));
});

test('a decision the run, an audit or a default settled, and a free-text note, stay as they are', t => {
  const run = atGate(t);
  sessionFold(run, 'continue-to-audit', [
    '{option: stop-here, by: run}',
    '{option: stop-here, by: audit}',
    '{option: stop-here, by: default}',
    '{decision: "A note the run recorded", by: run}',
    'A note in plain words',
    `{option: continue-to-audit, ${PERSON}}`,
  ]);
  write(run, {});
  const decisions = decisionsOf(run);
  assert.deepEqual(decisions.slice(0, 5), [
    { option: 'stop-here', by: 'run' },
    { option: 'stop-here', by: 'audit' },
    { option: 'stop-here', by: 'default' },
    { decision: 'A note the run recorded', by: 'run' },
    'A note in plain words',
  ]);
  assert.equal(decisions[5].by, 'operator');
  assert.equal(decisions[5].decision, ASKED_LABEL);
});

test('a revise answer folded this way is completed by gate-revise, one decision with its attempt, credited and labelled', t => {
  const run = atGate(t);
  sessionFold(run, 'revise-specification', [`{option: revise-specification, ${PERSON}}`]);
  write(run, {});
  const [held] = decisionsOf(run);
  assert.equal(held.by, 'operator');
  assert.equal(held.decision, REVISE_LABEL);

  const revised = verb(['gate-revise', `--state=${run.state}`, `--node=${GATE}`, '--option=revise-specification'],
    { note: 'Tighten the scope.', answered_by: 'dana', at: '2026-01-05T09:05:00Z' });
  assert.equal(revised.code, 0, revised.stderr);
  const decisions = decisionsOf(run);
  assert.equal(decisions.length, 1, JSON.stringify(decisions));
  const [revise] = decisions;
  assert.equal(revise.option, 'revise-specification');
  assert.equal(revise.attempt, 1);
  assert.equal(revise.by, 'operator');
  assert.equal(revise.answered_by, 'dana');
  assert.equal(typeof revise.decision, 'string');
  assert.notEqual(revise.decision, '');
});

test('an earlier revise beside the new answer is folded once, and a later write of the summary does not repeat it', t => {
  const run = atGate(t);
  const earlier = `{option: revise-specification, ${PERSON}, attempt: 1, reruns: specification, note: "Tighten the scope."}`;
  sessionFold(run, 'continue-to-audit', [earlier, `{option: continue-to-audit, ${PERSON}}`]);
  write(run, {});
  const folded = decisionsOf(run);
  assert.deepEqual(folded.map(item => item.option), ['revise-specification', 'continue-to-audit']);
  assert.equal(folded[0].by, 'operator');
  assert.equal(folded[0].decision, REVISE_LABEL);

  // The same list sent again, as gate-revise and a closing write send it.
  write(run, { node_summaries: { [GATE]: { decisions: folded } } });
  assert.deepEqual(decisionsOf(run).map(item => item.option), ['revise-specification', 'continue-to-audit']);

  // The answer alone: the revise is history, and stays once.
  write(run, { node_summaries: { [GATE]: { decisions: [folded[1]] } } });
  assert.deepEqual(decisionsOf(run).map(item => item.option), ['revise-specification', 'continue-to-audit']);
});

test('an earlier revise folded here still matches the same revise re-sent bare, so it is held once', t => {
  const run = atGate(t);
  // The request does not list it, so the fold and the re-send both take the definition's label.
  const earlier = { option: 'stop-here', answered_by: 'dana', at: '2026-01-05T09:05:00Z', via: 'cockpit', attempt: 1, reruns: 'specification', note: 'Tighten the scope.' };
  sessionFold(run, 'continue-to-audit', [`{option: stop-here, ${PERSON}, attempt: 1, reruns: specification, note: "Tighten the scope."}`, `{option: continue-to-audit, ${PERSON}}`]);
  write(run, {});
  const [, answer] = decisionsOf(run);
  write(run, { node_summaries: { [GATE]: { decisions: [earlier, answer] } } });
  assert.deepEqual(decisionsOf(run).map(item => item.option), ['stop-here', 'continue-to-audit']);
});

test('an answer held without by, on a write that closes no row, is left alone', t => {
  const run = atGate(t);
  sessionFold(run, 'continue-to-audit', [`{option: continue-to-audit, ${PERSON}}`]);
  // The row closed before the fold existed: the index already reads answered.
  refreshIndex(run.dir);
  assert.match(fs.readFileSync(path.join(run.dir, 'gates/index.yml'), 'utf8'), /status: answered/);
  for (const patch of [{}, { nodes: { audit: { status: 'running' } } }]) {
    write(run, patch);
    const [answer] = decisionsOf(run);
    assert.equal(Object.hasOwn(answer, 'by'), false);
    assert.equal(Object.hasOwn(answer, 'decision'), false);
  }
});

test('a request whose options cannot be read costs the answer only the asked label, never the write', t => {
  const run = atGate(t);
  sessionFold(run, 'continue-to-audit', [`{option: continue-to-audit, ${PERSON}}`]);
  const file = path.join(run.dir, 'gates', `${GATE}.request.yml`);
  const text = fs.readFileSync(file, 'utf8').replace(/^options:\n(?: {2}- .*\n)+/m, 'options: none\n');
  fs.writeFileSync(file, text);
  write(run, {});
  const [answer] = decisionsOf(run);
  assert.equal(answer.by, 'operator');
  assert.equal(answer.decision, 'Continue to the specification audit');
});

// The fold is typed by a session, so a value can reach the file as a plain
// scalar holding ": " — which the engine's own reader takes as text and every
// YAML parser rejects as a nested mapping. The re-validation write re-emits
// such an entry in the writer's own spelling, so no reader is left failing on it.

/** Fold an answer that needs nothing from the re-validation, plus one hand-typed line under the gate's summary. */
function foldWithLine(run, line) {
  sessionFold(run, 'continue-to-audit', [`{option: continue-to-audit, decision: "${ASKED_LABEL}", by: operator, ${PERSON}}`]);
  const text = fs.readFileSync(run.state, 'utf8').replace(/^ {4}status: completed\n(?![\s\S]*^ {4}status: completed$)/m, `    status: completed\n    ${line}\n`);
  fs.writeFileSync(run.state, text);
}

test('a hand-typed headline holding ": " is quoted by the re-validation, and reads back as typed', t => {
  const run = atGate(t);
  foldWithLine(run, 'headline: Approved: continue to close-out.');
  assert.match(fs.readFileSync(run.state, 'utf8'), /^ {4}headline: Approved: continue to close-out\.$/m);
  write(run, {});
  const text = fs.readFileSync(run.state, 'utf8');
  assert.match(text, /^ {4}headline: "Approved: continue to close-out\."$/m);
  assert.equal(readState(run).node_summaries[GATE].headline, 'Approved: continue to close-out.');
  assert.equal(decisionsOf(run)[0].decision, ASKED_LABEL);
});

test('a plain value a YAML parser misreads is quoted wherever it sits in a summary, and a clean one is left alone', t => {
  const cases = [
    ['summary: Ends on a colon:', 'Ends on a colon:'],
    ['summary: @mention leads', '@mention leads'],
    ['summary: - a leading dash', '- a leading dash'],
    ['summary: *alias-like', '*alias-like'],
  ];
  for (const [line, value] of cases) {
    const run = atGate(t);
    foldWithLine(run, line);
    write(run, {});
    const lines = fs.readFileSync(run.state, 'utf8').split('\n');
    assert.ok(lines.includes(`    summary: ${JSON.stringify(value)}`), line);
    assert.equal(readState(run).node_summaries[GATE].summary, value, line);
  }

  const clean = atGate(t);
  foldWithLine(clean, 'headline: Approved, continue to close-out.');
  write(clean, {});
  assert.match(fs.readFileSync(clean.state, 'utf8'), /^ {4}headline: Approved, continue to close-out\.$/m);
});

test('a decision item typed with a plain value holding ": " is quoted too', t => {
  const run = atGate(t);
  sessionFold(run, 'continue-to-audit', [
    `{option: continue-to-audit, decision: "${ASKED_LABEL}", by: operator, ${PERSON}}`,
  ]);
  const text = fs.readFileSync(run.state, 'utf8').replace(/^ {6}- \{option: continue-to-audit/m,
    '      - decision: Scope: kept as agreed\n        by: run\n      - {option: continue-to-audit');
  fs.writeFileSync(run.state, text);
  write(run, {});
  assert.match(fs.readFileSync(run.state, 'utf8'), /decision: "Scope: kept as agreed"$/m);
  assert.deepEqual(decisionsOf(run)[0], { decision: 'Scope: kept as agreed', by: 'run' });
});

// ---------------------------------------------------------------------------
// a change to the whole set
// ---------------------------------------------------------------------------
//
// A question set whose request offers a change (`rework: {kind}`) takes one
// change note beside any answers picked. The writer folds the picked answers as
// it always did, then one change record last: an operator decision marked
// `rework: true`, its id `<node>-rework`, the note as its answer, stamped with
// its round and attempt and the block's provenance. A change is told apart by
// the marker alone, and no later change in the same attempt replaces it.

const REWORK = path.join(FIXTURES, 'definitions/rework.yml');
const SET_REQUEST = fs.readFileSync(path.join(FIXTURES, 'gates/question-set.request.yml'), 'utf8');
const COCKPIT_SETS = { kind: 'cockpit', cwd: '/work', features: ['question-sets'] };
const WHO = { answered_by: 'dana', at: '2026-01-05T09:12:00Z', via: 'cockpit' };
const ASK = 'Scope analysis: 3 questions to answer';

/** A rework run under a driver that carries question sets, its `scoping` node running. */
function scoping(t) {
  const run = scratch(t, { name: '2026-01-05-rework' });
  freeze(run, { definition: REWORK, orchestrator: { driver: COCKPIT_SETS } });
  write(run, { nodes: { scoping: { status: 'running' } } });
  return run;
}

/** The committed question-set request, as `scoping`'s, in `round`, offering a change unless `offered` is false. */
function setRequest(run, { round = 1, offered = true, edit = text => text } = {}) {
  fs.mkdirSync(path.join(run.dir, 'gates'), { recursive: true });
  let text = SET_REQUEST.replace(/^node: analysis$/m, 'node: scoping').replace(/^( {4}node: )analysis$/m, '$1scoping')
    .replace(/^round: 1$/m, `round: ${round}${offered ? '\nrework:\n  kind: questions' : ''}`);
  text = edit(text);
  fs.writeFileSync(path.join(run.dir, 'gates/scoping.request.yml'), text);
}

const decisionsAt = run => readState(run).node_summaries.scoping.decisions;
const changeRecord = (note, extra = {}) => ({
  decision: `Asked for a change: ${note}`,
  by: 'operator',
  rework: true,
  question_id: 'scoping-rework',
  question: ASK,
  answer: note,
  recommended: null,
  as_recommended: null,
  round: 1,
  attempt: 1,
  ...WHO,
  ...extra,
});

test('a change beside picked answers folds the answers first and one change record last', t => {
  const run = scoping(t);
  setRequest(run);
  write(run, { node_summaries: { scoping: { answer: {
    answers: { 'tag-filter': 'all', 'tag-case': 'folded' },
    rework: { note: 'Drop the CSV export from this change.' },
    ...WHO,
  } } } });
  const decisions = decisionsAt(run);
  assert.deepEqual(decisions.map(item => item.question_id), ['tag-filter', 'tag-case', 'scoping-rework']);
  assert.deepEqual(decisions[2], changeRecord('Drop the CSV export from this change.'));
  for (const item of decisions.slice(0, 2)) assert.equal(Object.hasOwn(item, 'rework'), false, item.question_id);
});

test('a change alone leaves every question unanswered; option rework is never read as the first question\'s answer', t => {
  for (const option of [undefined, 'rework']) {
    const run = scoping(t);
    setRequest(run, { edit: text => text.replace(/^ {4}ask: .*\n/m, '') });
    write(run, { node_summaries: { scoping: { answer: {
      ...(option ? { option } : {}),
      rework: { note: 'Ask about archiving instead.' },
      ...WHO,
    } } } });
    assert.deepEqual(decisionsAt(run), [changeRecord('Ask about archiving instead.', { question: 'What should change in this set?' })], String(option));
  }
});

test('a follow-up round stamps its round on the change record as on the answers beside it', t => {
  const run = scoping(t);
  setRequest(run, { round: 2 });
  write(run, { node_summaries: { scoping: { answer: { answers: { 'tag-case': 'exact' }, rework: { note: 'Narrower.' }, ...WHO } } } });
  const decisions = decisionsAt(run);
  assert.deepEqual(decisions.map(item => [item.question_id, item.round]), [['tag-case', 2], ['scoping-rework', 2]]);
  assert.equal(decisions[1].attempt, 1);
});

test('a second change in one attempt keeps the first; a node write re-sending only the second keeps both', t => {
  const run = scoping(t);
  setRequest(run);
  write(run, { node_summaries: { scoping: { answer: { rework: { note: 'First change.' }, ...WHO } } } });
  setRequest(run, { round: 2 });
  write(run, { node_summaries: { scoping: { answer: { rework: { note: 'Second change.' }, ...WHO } } } });
  const both = decisionsAt(run);
  assert.deepEqual(both, [changeRecord('First change.'), changeRecord('Second change.', { round: 2 })]);
  for (const item of both) assert.equal(isChangeRecord(item), true);
  assert.equal(roundsAsked(both, 1), 2, 'each change counts as the round it answered');

  write(run, { node_summaries: { scoping: { decisions: [both[1]] } } });
  assert.deepEqual(decisionsAt(run), both, 'a write re-sending one change never drops the other');
});

test('a later attempt keeps an earlier change record with its own attempt', t => {
  const run = scoping(t);
  setRequest(run);
  write(run, { node_summaries: { scoping: { answer: { rework: { note: 'First attempt change.' }, ...WHO } } } });
  const text = fs.readFileSync(run.state, 'utf8').replace(/^( {4}scoping: \{.*?status: running)/m, '$1, attempt: 2');
  fs.writeFileSync(run.state, text);
  setRequest(run);
  write(run, { node_summaries: { scoping: { answer: { rework: { note: 'Second attempt change.' }, ...WHO } } } });
  assert.deepEqual(decisionsAt(run), [changeRecord('First attempt change.'), changeRecord('Second attempt change.', { attempt: 2 })]);
});

test('an answer to a set question whose id is <node>-rework is an ordinary answer, and a later change neither replaces it nor stands as its answer', t => {
  const run = scoping(t);
  setRequest(run, { edit: text => text.replaceAll('id: tag-case', 'id: scoping-rework') });
  write(run, { node_summaries: { scoping: { answer: {
    answers: { 'tag-filter': 'all', 'scoping-rework': 'exact', 'csv-extras': ['timestamp'] },
    ...WHO,
  } } } });
  setRequest(run, { round: 2, edit: text => text.replaceAll('id: tag-case', 'id: scoping-rework') });
  write(run, { node_summaries: { scoping: { answer: { rework: { note: 'Keep it small.' }, ...WHO } } } });
  const decisions = decisionsAt(run);
  assert.equal(decisions.length, 4, JSON.stringify(decisions));
  const asked = decisions.find(item => item.question_id === 'scoping-rework' && item.answer === 'Exact match');
  assert.ok(asked, JSON.stringify(decisions));
  assert.equal(Object.hasOwn(asked, 'rework'), false);
  assert.equal(isChangeRecord(asked), false, 'the id alone never makes a change record');
  assert.equal(isEarlierAnswer(asked, decisions), false, 'the change record does not stand as that question\'s later answer');
  assert.equal(decisions.filter(isChangeRecord).length, 1);
  assert.equal(isChangeRecord({ by: 'run', rework: true, question_id: 'x', decision: 'x' }), false, 'only an operator decision is a change');
});

// The driver's time, person and route. Step 4 writes the gate's summary flat
// with the option alone, so who answered, when and by which route stay in the
// request's answer block; the re-validation and the revise that follows read
// them from there (or from the answer file), never from the engine's clock.

const STAMP = '2026-01-05T09:05:00Z';

/** The fold as step 4 spells it: the option alone, flat on the gate's summary. */
function bareFold(run, option) {
  sessionFold(run, option, []);
  fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replace(/^ {4}decisions:\n/m, `    answer: "${option}"\n`));
}

/** `gate-revise` at the gate with a patch of `input` alone. */
function reviseWith(run, input) {
  return verb(['gate-revise', `--state=${run.state}`, `--node=${GATE}`, '--option=revise-specification'], input);
}

test('a flat answer of the option alone takes who answered, when and by which route from the request on the re-validation', t => {
  const run = atGate(t);
  bareFold(run, 'continue-to-audit');
  write(run, {});
  assert.deepEqual(decisionsOf(run), [{
    option: 'continue-to-audit', answered_by: 'dana', at: STAMP, via: 'cockpit', decision: ASKED_LABEL, by: 'operator',
  }]);
});

test('a revise folded with the option alone and sent a note-only patch keeps the driver\'s stamp, person and route', t => {
  const run = atGate(t);
  bareFold(run, 'revise-specification');
  write(run, {});
  const revised = reviseWith(run, { note: 'Tighten the scope.' });
  assert.equal(revised.code, 0, revised.stderr);
  const [decision, ...rest] = decisionsOf(run);
  assert.deepEqual(rest, []);
  assert.equal(decision.at, STAMP);
  assert.equal(decision.answered_by, 'dana');
  assert.equal(decision.via, 'cockpit');
  assert.equal(decision.attempt, 1);
});

test('a revise whose folded decision carries no stamp still takes it from the request\'s answer block', t => {
  const run = atGate(t);
  sessionFold(run, 'revise-specification', ['{option: revise-specification}']);
  const revised = reviseWith(run, { note: 'Tighten the scope.' });
  assert.equal(revised.code, 0, revised.stderr);
  const [decision] = decisionsOf(run);
  assert.deepEqual([decision.answered_by, decision.at, decision.via], ['dana', STAMP, 'cockpit']);
});

test('with no answer block in the request, the one answer file beside it gives the stamp, person and route', t => {
  const run = atGate(t);
  sessionFold(run, 'revise-specification', ['{option: revise-specification}']);
  const request = path.join(run.dir, 'gates', `${GATE}.request.yml`);
  fs.writeFileSync(request, fs.readFileSync(request, 'utf8').replace(/\nanswer:\n[\s\S]*$/, '\nanswer: null\n'));
  fs.writeFileSync(path.join(run.dir, 'gates', `${GATE}.answer.ana.yml`),
    'answer:\n  option: revise-specification\n  note: Tighten the scope.\n  answered_by: ana\n  at: "2026-01-05T09:07:00Z"\n  via: dispatch\n');
  const revised = reviseWith(run, { note: 'Tighten the scope.' });
  assert.equal(revised.code, 0, revised.stderr);
  const [decision] = decisionsOf(run);
  assert.deepEqual([decision.answered_by, decision.at, decision.via], ['ana', '2026-01-05T09:07:00Z', 'dispatch']);
});

test('a patch whose stamp differs from the driver\'s answer is set aside with a warning; the answer\'s own is recorded', t => {
  const run = atGate(t);
  bareFold(run, 'revise-specification');
  write(run, {});
  const revised = reviseWith(run, { note: 'Tighten the scope.', at: '2026-01-05T09:41:32Z', answered_by: 'dana' });
  assert.equal(revised.code, 0, revised.stderr);
  assert.match(revised.stderr, /^warning: revise-answer-differs:at: /m);
  assert.doesNotMatch(revised.stderr, /revise-answer-differs:answered_by/);
  assert.equal(decisionsOf(run)[0].at, STAMP);
});

test('a leftover answer file from an applied revise does not stamp a later revise given in session', t => {
  const run = atGate(t);
  bareFold(run, 'revise-specification');
  write(run, {});
  assert.equal(reviseWith(run, { note: 'Tighten the scope.' }).code, 0);
  // The request is asked again in a later round and answered in session; the
  // earlier round's request block and an answer file stay on disk.
  fs.writeFileSync(path.join(run.dir, 'gates', `${GATE}.answer.dana.yml`),
    `answer:\n  option: revise-specification\n  answered_by: dana\n  at: "${STAMP}"\n  via: cockpit\n`);
  write(run, { orchestrator: { driver: { kind: 'terminal' } } });
  write(run, { nodes: { specification: { status: 'completed' } }, node_summaries: { specification: { summary: 'Rewrote it.' } } });
  const again = reviseWith(run, { note: 'Once more.' });
  assert.equal(again.code, 0, again.stderr);
  const latest = decisionsOf(run).at(-1);
  assert.equal(latest.attempt, 2);
  assert.notEqual(latest.at, STAMP, 'the spent answer is not this one');
  assert.notEqual(latest.via, 'cockpit');
});

// ---------------------------------------------------------------------------
// the right option with no name, while the answer stands only in the request
// ---------------------------------------------------------------------------

/** The request answered by the driver with `more` in its block, and the checkpoint closed with `item`, by a patch or by hand. */
function closedBare(t, item, { more = [], who = 'dana', at = '2026-01-05T09:05:00Z', byHand = false } = {}) {
  const run = atGate(t);
  sessionFold(run, 'continue-to-audit', byHand ? [item] : []);
  const request = path.join(run.dir, 'gates', `${GATE}.request.yml`);
  fs.writeFileSync(request, fs.readFileSync(request, 'utf8').replace(/^answer:[^]*$/m, ['answer:', '  option: continue-to-audit', `  answered_by: ${who}`, `  at: "${at}"`, '  via: cockpit', ...more.map(line => `  ${line}`), ''].join('\n')));
  if (byHand) return { run, landed: write(run, {}) };
  // The state as it was before anything of the answer reached it.
  const text = fs.readFileSync(run.state, 'utf8').replace(new RegExp(`^  ${GATE}:\\n    decisions:\\n    status: completed\\n`, 'm'), '')
    .replace(new RegExp(`^( {4}${GATE}: \\{kind: gate, status: )completed`, 'm'), '$1pending');
  fs.writeFileSync(run.state, text);
  return { run, landed: write(run, { nodes: { [GATE]: { status: 'completed' } }, node_summaries: { [GATE]: item } }) };
}

const NOTED = ['note: "Watch the limits."'];
const PERSONS = { option: 'continue-to-audit', answered_by: 'dana', at: '2026-01-05T09:05:00Z', via: 'cockpit', note: 'Watch the limits.', decision: 'Continue to the specification audit', by: 'operator' };
const answerWarnings = landed => landed.stderr.split('\n').filter(line => /^warning: (answer|provenance)-/.test(line));

test('the right option closed with no name takes the name, the time, the route and the note from the request', t => {
  const forms = [{ decisions: [{ option: 'continue-to-audit' }] }, { decisions: [{ option: 'continue-to-audit', by: 'operator', answered_by: 'operator' }] },
    { answer: 'continue-to-audit' }, { answer: { option: 'continue-to-audit' } }, { decisions: [{ option: 'continue-to-audit', at: '2026-01-05T11:00:00Z' }] }];
  for (const form of forms) {
    const { run, landed } = closedBare(t, form, { more: NOTED });
    assert.deepEqual(decisionsOf(run), [PERSONS], JSON.stringify(form));
    assert.deepEqual(answerWarnings(landed), []);
  }
  for (const item of ['{option: continue-to-audit}', '{option: continue-to-audit, by: operator, answered_by: operator}']) {
    const { run, landed } = closedBare(t, item, { more: NOTED, byHand: true });
    assert.deepEqual(decisionsOf(run), [{ ...PERSONS, decision: ASKED_LABEL }], item);
    assert.deepEqual(answerWarnings(landed), []);
  }
});

test('what else the session wrote on that answer stays, and only one passed on for somebody asks who did', t => {
  const { run } = closedBare(t, { decisions: [{ option: 'continue-to-audit', rationale: 'The person agreed.', note: 'From memory.' }] }, { more: NOTED });
  assert.deepEqual(decisionsOf(run), [{ ...PERSONS, rationale: 'The person agreed.' }]);
  const own = closedBare(t, { decisions: [{ option: 'continue-to-audit', note: 'From memory.' }] });
  assert.equal(decisionsOf(own.run)[0].note, 'From memory.');
  const passed = closedBare(t, { decisions: [{ option: 'continue-to-audit', on_behalf_of: 'Ana' }] }, { more: NOTED });
  assert.deepEqual(decisionsOf(passed.run), [PERSONS]);
  assert.equal(answerWarnings(passed.landed).length, 1);
});

test('a value of the request that cannot be written never refuses that write', t => {
  const provenance = closedBare(t, { decisions: [{ option: 'continue-to-audit' }] }, { more: [...NOTED, 'grants: [x]', 'actor:', '  kind: person', '  "a key": 1'] });
  assert.deepEqual(decisionsOf(provenance.run), [PERSONS]);
  assert.equal(answerWarnings(provenance.landed).filter(line => line.includes('provenance-unusable')).length, 1);
  const other = closedBare(t, { decisions: [{ option: 'revise-specification', by: 'default' }] }, { more: [...NOTED, 'actor:', '  "a key": 1'] });
  assert.equal(decisionsOf(other.run)[0].answered_by, 'dana');
  const time = closedBare(t, { decisions: [{ option: 'continue-to-audit' }] }, { more: NOTED, at: 'this morning' });
  assert.equal(decisionsOf(time.run)[0].answered_by, 'dana');
  assert.notEqual(decisionsOf(time.run)[0].at, 'this morning');
});

test('a named answer with that option, and a request that names nobody, are taken as before', t => {
  const named = closedBare(t, { decisions: [{ option: 'continue-to-audit', answered_by: 'kim', at: '2026-01-05T09:06:00Z' }] }, { more: NOTED });
  assert.deepEqual([decisionsOf(named.run)[0].answered_by, decisionsOf(named.run)[0].at, decisionsOf(named.run)[0].note], ['kim', '2026-01-05T09:06:00Z', undefined]);
  const nobody = closedBare(t, { decisions: [{ option: 'continue-to-audit' }] }, { who: 'operator' });
  assert.equal(decisionsOf(nobody.run)[0].option, 'continue-to-audit');
});
