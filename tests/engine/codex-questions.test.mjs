import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ENGINE, ENGINE_DIR, FIXTURES, codexEngine, codexRoot, delegating, freeze, freezePatch, maskRoot, readState, reach, run as runScript, scratch, verb, write as writeState } from '../helpers.mjs';

// Codex's question tool, `request_user_input`, takes at most three questions
// to a call, each with an id, a header of 12 characters or fewer, the question
// and two or three options of its own, each a label and a description; Codex
// adds its own None of the above, with a note, and has no form, no free-text
// field and no multi-select. On a Codex build every builder of an in-session
// call prints that shape: a gate's question under the id `decision`, a revise
// note's under `note`, an in-node set paged by the node and a multi-select
// split into one yes-or-no question per option, a decision area with at most
// two alternatives before "Investigate first". The engine writes the label map
// beside the record, which the outcome hook reads to turn the labels a person
// chose back into option ids. Every test runs the built Codex tree, whose
// stamp is Codex's; nothing here sets a host variable.

const DEVELOPMENT = path.join(ENGINE_DIR, 'workflows/development.yml');
const PRODUCT_DESIGN = path.join(ENGINE_DIR, 'workflows/product-design.yml');
const RESEARCH = path.join(ENGINE_DIR, 'workflows/research.yml');
const AREAS = path.join(FIXTURES, 'decision-areas');
const at = '2026-12-04T10:00:00.000Z';

const RECORD = '.ask.json';
const LABELS = '.ask.labels.json';
const NOTE = '.ask.result.json';
const USED = '.ask.result.used.json';

/** A module of the built Codex tree, loaded by its path. */
const codexModule = relative => import(pathToFileURL(path.join(codexRoot(), relative)).href);
const engineLib = name => codexModule(`skills/workflow-engine/scripts/lib/${name}`);

const write = (run, patch) => writeState(run, delegating(patch));
const codex = (args, stdin) => runScript(codexEngine(), args, stdin);
const lf = text => text.replace(/\r\n/g, '\n');
const readJson = (dir, name) => JSON.parse(lf(fs.readFileSync(path.join(dir, name), 'utf8')));
const placeNote = (dir, note) => fs.writeFileSync(path.join(dir, NOTE), `${JSON.stringify({ at, ...note }, null, 2)}\n`);

/**
 * A printed Codex question: the lines above the call, up to the first blank
 * line, then the call, then whatever is printed after it (a typed question
 * under its own line). The whole of the call parses as JSON.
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

/** The call's shape holds Codex's limits: three questions, three options of its own, short headers, no Other. */
function withinLimits(call) {
  assert.deepEqual(Object.keys(call), ['questions'], 'the call is request_user_input\'s arguments and nothing else');
  assert.ok(call.questions.length >= 1 && call.questions.length <= 3, `${call.questions.length} questions`);
  for (const question of call.questions) {
    assert.deepEqual(Object.keys(question), ['id', 'header', 'question', 'options']);
    assert.match(question.id, /^[a-z][a-z0-9-]{1,40}$/);
    assert.ok([...question.header].length <= 12, `header "${question.header}"`);
    assert.ok(question.options.length >= 2 && question.options.length <= 3, `${question.options.length} options`);
    for (const option of question.options) {
      assert.deepEqual(Object.keys(option), ['label', 'description']);
      assert.ok(option.label.trim() !== '' && option.description.trim() !== '');
      assert.doesNotMatch(option.label, /^(Other|None of the above|More details)\b/);
    }
  }
}

/** A development run waiting at the specification gate, its spec carrying `risks` open risks. */
function atSpecGate(t, { risks = 2 } = {}) {
  const run = scratch(t);
  const graph = freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Tag the notes' } });
  const nodes = {};
  for (const node of graph.nodes) {
    if (node.id === 'specification-approval') break;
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
const gateAsk = (run, ...flags) => codex(['gate-brief', `--state=${run.state}`, `--node=${SPEC_GATE}`, '--ask', ...flags]);
const answerAt = option => ({ nodes: { [SPEC_GATE]: { status: 'completed' } }, node_summaries: { [SPEC_GATE]: { decisions: [{ option }] } } });
const record = (run, patch) => codex(['write-state', `--state=${run.state}`], delegating(patch));

/** The page of a set, written to the patch file and asked through `gate-brief --ask --patch-file`. */
function askSet(run, set) {
  const file = path.join(run.dir, '.state-patch.json');
  fs.writeFileSync(file, JSON.stringify(set));
  return codex(['gate-brief', `--state=${run.state}`, '--node=verification-options', '--ask', `--patch-file=${file}`]);
}

// ---------------------------------------------------------------------------
// the gate
// ---------------------------------------------------------------------------

test('gate builder: one question `decision`, a short header, three options at most, the recommended first and marked, no Other; options past three named in the question', async t => {
  const { QUESTION_LINE } = await engineLib('ask-record.mjs');
  const run = atSpecGate(t);
  const { lines, call, json } = printed(gateAsk(run));
  assert.equal(lines[0], QUESTION_LINE.codex);
  withinLimits(call);
  const [question] = call.questions;
  assert.equal(question.id, 'decision');
  assert.deepEqual(question.options.map(option => option.label), ['Continue to the implementation plan (Recommended)', 'Revise the specification', 'Stop here']);
  assert.ok(question.options.every(option => !option.label.includes(' — ')), 'the consequence is the description, never the label');
  assert.match(question.question.split('\n').at(-2), /^Approve specification\?$/, 'the ask closes the glance');
  assert.match(question.question.split('\n').at(-1), /None of the above.*"details"/, 'More details goes through None of the above\'s note');
  // One answer line an option, the revise naming the call that prints its note question.
  assert.match(lines.find(line => line.startsWith('answer "Continue to the implementation plan (Recommended)":')), /write-state --next: .*"option": "continue-to-planning"/);
  assert.match(lines.find(line => line.startsWith('answer "Revise the specification":')), /--ask --note=revise-specification$/);
  assert.ok(lines.some(line => line.startsWith('answer None of the above:')));
  // The record is the call alone; the label map maps each label, its mark dropped, to its option id.
  assert.equal(lf(fs.readFileSync(path.join(run.dir, RECORD), 'utf8')), `${json}`);
  assert.deepEqual(readJson(run.dir, LABELS), {
    decision: { 'Continue to the implementation plan': 'continue-to-planning', 'Revise the specification': 'revise-specification', 'Stop here': 'stop-development' },
  });
  // A Codex call carries no option ids, so the call is told by its question ids and labels.
  const { codexSignature } = await engineLib('ask-record.mjs');
  assert.equal(codexSignature(call), JSON.stringify([['decision', ['Continue to the implementation plan', 'Revise the specification', 'Stop here']]]));
  assert.equal(codexSignature({ message: 'a form' }), null);

  // A gate of four options lists three; the fourth is named in the question, for None of the above's note.
  const { codexGateForm } = await engineLib('checkpoint.mjs');
  const form = codexGateForm({
    question: 'Released.\nClose the run?',
    header: 'Release candidate approval',
    options: [
      { id: 'close', label: 'Close — ends the run here (Recommended)', recommended: true },
      { id: 'tag', label: 'Tag it — creates the release tag', recommended: false },
      { id: 'redo', label: 'Redo the notes — re-runs the notes with your note', recommended: false, note: true },
      { id: 'halt', label: 'Halt — keeps everything written so far', recommended: false },
      { id: 'more-details', label: 'More details', recommended: false, details: true },
    ],
  });
  withinLimits(form.call);
  const [four] = form.call.questions;
  assert.equal(four.header, 'Release can…');
  assert.deepEqual(four.options, [
    { label: 'Close (Recommended)', description: 'Ends the run here' },
    { label: 'Tag it', description: 'Creates the release tag' },
    { label: 'Redo the notes', description: 'Re-runs the notes with your note' },
  ]);
  assert.match(four.question, /Halt/, 'the fourth option is named in the question');
  assert.deepEqual(form.labels, { decision: { Close: 'close', 'Tag it': 'tag', 'Redo the notes': 'redo' } });
});

// ---------------------------------------------------------------------------
// the revise note
// ---------------------------------------------------------------------------

test('note builder: two or three suggestions are a single choice beside None of the above, each answer recorded; with fewer, the text question and its typed reply', async t => {
  const { NOTE_LINE, QUESTION_LINE } = await engineLib('ask-record.mjs');
  const { codexNote } = await codexModule('hooks/record-question-outcome.mjs');
  const revise = (run, note) => codex(['gate-revise', `--state=${run.state}`, `--node=${SPEC_GATE}`, '--option=revise-specification'], { note });

  // A suggestion chosen: its note is what the revise sends.
  const chosen = atSpecGate(t);
  const { lines, call } = printed(gateAsk(chosen, '--note=revise-specification'));
  assert.equal(lines[0], QUESTION_LINE.codex);
  withinLimits(call);
  const [question] = call.questions;
  assert.equal(question.id, 'note');
  assert.equal(question.options.length, 2);
  assert.ok(question.options.every(option => !/\(Recommended\)$/.test(option.label)), 'no suggestion is recommended');
  const labels = readJson(chosen.dir, LABELS);
  assert.deepEqual(Object.keys(labels), ['note']);
  const [first] = question.options;
  const sent = labels.note[first.label];
  assert.match(sent, /Fold tag case on input/);
  assert.ok(lines.some(line => line === `note ${JSON.stringify(first.label)}: ${sent}`));
  assert.ok(lines.some(line => line.startsWith('send it: gate-revise ')));
  placeNote(chosen.dir, codexNote(JSON.stringify({ answers: { note: { answers: [first.label] } } }), labels, at));
  const taken = revise(chosen, sent);
  assert.equal(taken.code, 0, taken.stderr);
  assert.equal(readState(chosen).node_summaries[SPEC_GATE].decisions.at(-1).note, sent);

  // None of the above with a note: the person's own words are the note.
  const own = atSpecGate(t);
  printed(gateAsk(own, '--note=revise-specification'));
  const typed = codexNote(JSON.stringify({ answers: { note: { answers: ['None of the above', 'user_note: Keep tags case-sensitive'] } } }), readJson(own.dir, LABELS), at);
  assert.deepEqual(typed.typed, ['note']);
  placeNote(own.dir, typed);
  const words = revise(own, 'Keep tags case-sensitive');
  assert.equal(words.code, 0, words.stderr);

  // One suggestion: today's text question, sent as words with no call; the typed reply is recorded.
  const single = atSpecGate(t, { risks: 1 });
  printed(gateAsk(single));
  const before = fs.readFileSync(path.join(single.dir, RECORD), 'utf8');
  const text = gateAsk(single, '--note=revise-specification');
  assert.equal(text.code, 0, text.stderr);
  const [line, send, blank, ...ask] = lf(text.stdout).split('\n');
  assert.ok(line.startsWith(NOTE_LINE.text), line);
  assert.match(send, /^send it: gate-revise /);
  assert.equal(blank, '');
  assert.match(ask.join('\n'), /^What should change\? .*Type "yes" to send it, or type your own change\.\n$/);
  assert.equal(fs.readFileSync(path.join(single.dir, RECORD), 'utf8'), before, 'no call was made, so nothing is recorded');
  const reply = revise(single, 'Fold tag case on input, and say so in the guide');
  assert.equal(reply.code, 0, reply.stderr);
});

// ---------------------------------------------------------------------------
// the in-node set and the split multi-select
// ---------------------------------------------------------------------------

const LONG_ID = 'follow-up-candidates-of-the-verifications';
const page = (id, options) => ({
  questions: [{
    id,
    header: 'Follow-up candidates',
    question: 'Which follow-ups should be filed?',
    multi_select: true,
    options: options.map(each => ({ id: each, label: `File ${each}`, description: `Opens a follow-up for ${each}.` })),
  }],
});

test('set builder: a multi-select at the id limit splits into item ids within the rule; yes answers fold across two pages, page 1\'s note kept; an empty page 2 is no person\'s answer', async t => {
  assert.equal(LONG_ID.length, 41);
  const { answerEvidence } = await engineLib('state.mjs');
  const run = asking(t);
  const first = printed(askSet(run, page(LONG_ID, ['alpha', 'beta', 'gamma'])));
  withinLimits(first.call);
  const ids = first.call.questions.map(question => question.id);
  assert.equal(new Set(ids).size, 3, 'unique within the call');
  for (const id of ids) {
    assert.ok(id.length <= 41, `${id} is within the id rule`);
    assert.match(id, /^[a-z][a-z0-9-]{1,40}$/);
  }
  assert.ok(first.call.questions.every(question => question.options.map(option => option.label).join() === 'Yes,No'));
  assert.ok(first.call.questions.every(question => question.header === 'Follow-up c…'));
  assert.match(first.call.questions[1].question, /File beta/);
  const map = readJson(run.dir, LABELS);
  assert.deepEqual(map[ids[0]], { Yes: { question: LONG_ID, option: 'alpha' }, No: { question: LONG_ID, option: null } });

  // Page 1 answered: the outcome hook folds the yes answers under the original id.
  placeNote(run.dir, { outcome: 'person', questions: [LONG_ID], answers: 'alpha, gamma' });
  printed(askSet(run, page(LONG_ID, ['delta', 'epsilon'])));
  assert.equal(readJson(run.dir, NOTE).answers, 'alpha, gamma', 'a later page keeps the note page 1 left');
  placeNote(run.dir, { outcome: 'person', questions: [LONG_ID], answers: 'alpha, gamma, epsilon' });
  const evidence = answerEvidence(run.dir, readState(run), 'codex');
  assert.equal(evidence.person, true);
  assert.deepEqual(evidence.questions, [LONG_ID]);
  assert.equal(evidence.answers, 'alpha, gamma, epsilon');

  // Page 2 came back empty: the folded note says nobody answered, and the set is no person's answer.
  placeNote(run.dir, { outcome: 'host', questions: [LONG_ID] });
  assert.deepEqual(answerEvidence(run.dir, readState(run), 'codex'), { person: false, host: true, questions: [LONG_ID] });
});

test('set builder (finding c): after an empty page 2 the whole split question is asked again from page 1, and both pages answered are recorded with the union', async t => {
  const { answerEvidence } = await engineLib('state.mjs');
  const run = asking(t);
  printed(askSet(run, page('follow-ups', ['alpha', 'beta', 'gamma'])));
  placeNote(run.dir, { outcome: 'person', questions: ['follow-ups'], answers: 'beta' });
  printed(askSet(run, page('follow-ups', ['delta', 'epsilon'])));
  placeNote(run.dir, { outcome: 'host', questions: ['follow-ups'] });

  // Asked again from its first page: that page's record retires the empty note.
  printed(askSet(run, page('follow-ups', ['alpha', 'beta', 'gamma'])));
  assert.equal(fs.existsSync(path.join(run.dir, NOTE)), false, 'page 1 asked again retires the note');
  assert.equal(readJson(run.dir, USED).outcome, 'host');
  placeNote(run.dir, { outcome: 'person', questions: ['follow-ups'], answers: 'alpha' });
  printed(askSet(run, page('follow-ups', ['delta', 'epsilon'])));
  assert.equal(readJson(run.dir, NOTE).answers, 'alpha', 'the later page builds on page 1 again');
  placeNote(run.dir, { outcome: 'person', questions: ['follow-ups'], answers: 'alpha, delta' });
  assert.equal(answerEvidence(run.dir, readState(run), 'codex').answers, 'alpha, delta');

  const recorded = record(run, {
    node_summaries: {
      'verification-options': {
        decisions: [{ decision: 'File alpha, File delta', by: 'operator', question_id: 'follow-ups', question: 'Which follow-ups should be filed?', answer: 'File alpha, File delta' }],
      },
    },
  });
  assert.equal(recorded.code, 0, recorded.stderr);
  const kept = readState(run).node_summaries['verification-options'].decisions.find(item => item.question_id === 'follow-ups');
  assert.equal(kept.answer, 'File alpha, File delta');
});

// ---------------------------------------------------------------------------
// the decision area
// ---------------------------------------------------------------------------

/** A run of `definition` frozen and walked to its convergence node, the valid areas fixture at `declared`. */
function atConvergence(t, { definition, inputs, producer, node, declared, markdown }) {
  const type = path.basename(definition, '.yml');
  const run = scratch(t, { type, name: `2026-12-04-${type}-areas` });
  freeze(run, { definition, inputs });
  reach(run, { nodes: { [producer]: { status: 'completed' }, [node]: { status: 'running' } } });
  const doc = JSON.parse(fs.readFileSync(path.join(AREAS, 'valid.json'), 'utf8'));
  doc.source.path = markdown;
  for (const relative of [declared, markdown]) fs.mkdirSync(path.join(run.dir, path.dirname(relative)), { recursive: true });
  fs.writeFileSync(path.join(run.dir, declared), `${JSON.stringify(doc, null, 2)}\n`);
  fs.copyFileSync(path.join(AREAS, 'source.md'), path.join(run.dir, markdown));
  return { ...run, node };
}

test('area builder: with "Investigate first", two alternatives the recommended first, then "Investigate first", the third named in the text; its typed check printed after the call', async t => {
  const { QUESTION_LINE, TYPED_LINE } = await engineLib('ask-record.mjs');
  const run = atConvergence(t, {
    definition: PRODUCT_DESIGN, inputs: { task_description: 'Share a calendar with guests.' },
    producer: 'alternatives', node: 'convergence', declared: 'analysis/decision-areas.json', markdown: 'analysis/alternatives.md',
  });
  const area = id => codex(['area-brief', `--state=${run.state}`, `--node=${run.node}`, `--area=${id}`, '--ask']);
  const { lines, call, after } = printed(area('sharing-screen'));
  assert.deepEqual(lines, [QUESTION_LINE.codex]);
  withinLimits(call);
  const [question] = call.questions;
  assert.deepEqual(question.options.map(option => option.label), ['Inline toggle (Recommended)', 'Share dialog', 'Investigate first']);
  assert.match(question.question, /^Also offered, not listed: Settings page — /m, 'the third alternative is named in the question');
  const labels = readJson(run.dir, LABELS)[question.id];
  assert.equal(labels['Investigate first'], 'investigate-first');
  assert.equal(labels['Inline toggle'], 'inline-toggle');
  // "Investigate first" leads to the typed check, under the line naming the reply as the area's check.
  const [checkLine, ...check] = after.split('\n');
  assert.equal(checkLine, TYPED_LINE.check);
  assert.match(check.join('\n'), /^What should be checked .*\?\n$/);

  // Without the opt-in an area offers three alternatives and no typed check.
  const plain = atConvergence(t, {
    definition: RESEARCH, inputs: { question: 'Where do shared calendars live?' },
    producer: 'solution-generation', node: 'solution-convergence', declared: 'outputs/decision-areas.json', markdown: 'outputs/solution-exploration.md',
  });
  const storage = printed(codex(['area-brief', `--state=${plain.state}`, `--node=${plain.node}`, '--area=storage', '--ask']));
  withinLimits(storage.call);
  assert.equal(storage.call.questions[0].options.length, 3);
  assert.equal(storage.after, '', 'nothing is typed after an area that offers no investigation');
});

// ---------------------------------------------------------------------------
// paging, and asking again
// ---------------------------------------------------------------------------

test('the engine refuses more than three questions in one Codex call, item questions counted after the split, naming the paging rule; ask again writes .ask.json afresh', t => {
  const single = id => ({ id, header: 'Scope', question: `Keep ${id}?`, options: [{ id: 'yes', label: 'Keep it', description: 'Stays in scope.' }, { id: 'no', label: 'Drop it', description: 'Leaves scope.' }] });
  const refusals = [
    ['four questions', { questions: ['a1', 'a2', 'a3', 'a4'].map(single) }],
    ['a multi-select of four options', page('follow-ups', ['alpha', 'beta', 'gamma', 'delta'])],
    ['a multi-select beside another question', { questions: [single('a1'), ...page('follow-ups', ['alpha', 'beta']).questions] }],
  ];
  for (const [name, set] of refusals) {
    const run = asking(t);
    const refused = askSet(run, set);
    assert.equal(refused.code, 1, `${name}: ${refused.stdout}`);
    assert.equal(refused.stdout, '');
    assert.match(refused.stderr, /^gate-brief-page-oversized: /, name);
    assert.match(refused.stderr, /at most three questions/, name);
    assert.match(refused.stderr, /page/, name);
    assert.ok(fs.existsSync(path.join(run.dir, '.state-patch.json')), `${name}: the set is kept for the node to page`);
  }
  const fits = asking(t);
  withinLimits(printed(askSet(fits, { questions: ['a1', 'a2', 'a3'].map(single) })).call);

  // The brief's ask again: line prints and records the gate's question again.
  const run = atSpecGate(t);
  const brief = codex(['node-brief', `--state=${run.state}`, `--node=${SPEC_GATE}`]);
  assert.equal(brief.code, 0, brief.stderr);
  const again = lf(brief.stdout).split('\n').find(line => line.startsWith('ask again: '));
  assert.ok(again, brief.stdout);
  fs.rmSync(path.join(run.dir, RECORD));
  fs.rmSync(path.join(run.dir, LABELS));
  const args = again.slice('ask again: '.length).split(' ');
  const { json } = printed(codex(args));
  assert.equal(lf(fs.readFileSync(path.join(run.dir, RECORD), 'utf8')), json);
  assert.deepEqual(Object.keys(readJson(run.dir, LABELS)), ['decision']);
});

// ---------------------------------------------------------------------------
// the flows a person meets
// ---------------------------------------------------------------------------

test('flows: a picker answer recorded; a picker note retired by printing the question again, then a typed answer recorded; None of the above with no note, ask again, then a typed answer recorded', async t => {
  const { codexNote } = await codexModule('hooks/record-question-outcome.mjs');
  const picked = (run, label) => {
    const note = codexNote(JSON.stringify({ answers: { decision: { answers: label === null ? ['None of the above'] : [label] } } }), readJson(run.dir, LABELS), at);
    placeNote(run.dir, note);
    return note;
  };

  // The picker's answer is recorded as the person gave it.
  const direct = atSpecGate(t);
  printed(gateAsk(direct));
  assert.equal(picked(direct, 'Continue to the implementation plan (Recommended)').answers, 'continue-to-planning');
  const recorded = record(direct, answerAt('continue-to-planning'));
  assert.equal(recorded.code, 0, recorded.stderr);

  // A picker answer, the question printed again, then a typed answer: the new print retires the note.
  const typed = atSpecGate(t);
  printed(gateAsk(typed));
  picked(typed, 'Continue to the implementation plan (Recommended)');
  const mismatch = record(typed, answerAt('stop-development'));
  assert.equal(mismatch.code, 1, 'the note names another option');
  assert.match(mismatch.stderr, /state-answer-needs-person/);
  printed(gateAsk(typed));
  assert.equal(readJson(typed.dir, USED).answers, 'continue-to-planning');
  const stood = record(typed, answerAt('stop-development'));
  assert.equal(stood.code, 0, stood.stderr);
  assert.equal(readState(typed).node_summaries[SPEC_GATE].decisions.at(-1).option, 'stop-development');

  // None of the above with no note is nobody's answer, until the question is asked again.
  const none = atSpecGate(t);
  printed(gateAsk(none));
  assert.equal(picked(none, null).outcome, 'none');
  const refused = record(none, answerAt('continue-to-planning'));
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /state-answer-needs-person/);
  assert.match(refused.stderr, /ask again/i, 'the refusal names the way on: ask again through the engine');
  printed(gateAsk(none));
  const after = record(none, answerAt('continue-to-planning'));
  assert.equal(after.code, 0, after.stderr);
});

// ---------------------------------------------------------------------------
// a run moved between trees
// ---------------------------------------------------------------------------

test('H6: a run frozen under the source tree and resumed under the Codex tree prints Codex\'s question shape and the ask-with line; back under the source tree, Claude Code\'s', async t => {
  const { QUESTION_LINE } = await engineLib('ask-record.mjs');
  const run = atSpecGate(t);
  const frozenBy = readState(run).orchestrator.options.delegation.source;
  assert.match(frozenBy, /^claude /, 'frozen under the source tree');
  const brief = codex(['node-brief', `--state=${run.state}`, `--node=${SPEC_GATE}`]);
  assert.equal(brief.code, 0, brief.stderr);
  const text = lf(brief.stdout);
  assert.ok(text.split('\n').includes(QUESTION_LINE.codex), 'the Codex question line');
  const block = JSON.parse(text.slice(text.lastIndexOf('\n{\n') + 1));
  withinLimits(block);
  assert.equal(block.questions[0].id, 'decision');
  assert.equal(readState(run).orchestrator.options.delegation.source, frozenBy, 'the run keeps its recorded delegation');

  const asks = scratch(t, { name: '2026-12-04-asks' });
  freeze(asks, { definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } });
  const askWith = engine => lf(runScript(engine, ['node-brief', `--state=${asks.state}`, '--node=gap-analysis']).stdout).split('\n').find(line => line.startsWith('ask with: '));
  const line = askWith(codexEngine());
  assert.ok(line, 'the Codex tree prints the ask-with line on a run the source tree froze');
  // The line names the run's real paths, so they carry the host's separator.
  const dir = path.join('<root>', '.maister/tasks/development/2026-12-04-asks');
  const patchFile = path.join(dir, '.state-patch.json');
  assert.equal(maskRoot(maskRoot(line, asks.root), codexRoot(), '<codex>'),
    `ask with: write each question set to ${patchFile} as the in-node questions reference shapes it — `
    + `at most three questions a page, a multi-select alone on its page with at most three of its options — then run node ${path.join('<codex>', 'skills/workflow-engine/scripts/workflow.mjs')} `
    + `gate-brief --state=${path.join(dir, 'orchestrator-state.yml')} --node=gap-analysis --ask --patch-file=${patchFile} `
    + 'once a page and pass the request_user_input call it prints whole, as printed — never compose the call yourself');
  assert.equal(askWith(ENGINE), undefined, 'the source tree prints none');

  // Frozen under the Codex tree, resumed under the source tree: Claude Code's question.
  const back = scratch(t, { name: '2026-12-04-back' });
  const { patch, graph } = freezePatch({ definition: DEVELOPMENT, inputs: { task_description: 'Tag the notes' } });
  const frozen = codex(['write-state', `--state=${back.state}`], patch);
  assert.equal(frozen.code, 0, frozen.stderr);
  assert.match(readState(back).orchestrator.options.delegation.source, /^codex /);
  const nodes = {};
  for (const node of graph.nodes) {
    if (node.id === SPEC_GATE) break;
    nodes[node.id] = { status: 'completed' };
  }
  write(back, { nodes, node_summaries: { specification: { summary: 'The spec is written.' }, 'spec-audit': { summary: 'The audit passes the spec.' } } });
  const source = verb(['node-brief', `--state=${back.state}`, `--node=${SPEC_GATE}`]);
  assert.equal(source.code, 0, source.stderr);
  assert.ok(!source.stdout.includes(QUESTION_LINE.codex));
  assert.ok(!lf(source.stdout).includes('"id": "decision"'), 'Claude Code\'s call carries no question id');
  assert.ok(lf(source.stdout).includes('"description": '), 'Claude Code\'s call carries descriptions');
  assert.ok(!lf(source.stdout).includes('"preview": '), 'and no previews');
});
