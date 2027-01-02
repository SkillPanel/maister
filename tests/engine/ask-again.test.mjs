import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE, FIXTURES, freeze, landedRequest, readDashboard, readState, run as runScript, scratch, sibling, snapshot, suspendingEngine } from '../helpers.mjs';
import { choiceName } from '../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs';
import { runChoices } from '../../plugins/maister/skills/workflow-engine/scripts/lib/open-choices.mjs';
import { writeState } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state.mjs';

// A person's recorded answer taken back: the run asks that question again, and
// nothing else, until a person answers. The work stays, every earlier answer is
// kept whole, and only a person's answer closes the question.

const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const GATE = 'review-approval';
const ID = 'reminder-until';
const QUESTION = 'Until when may a reminder be sent?';
const OTHER = { question_id: 'who-gets-it', question: 'Who gets a reminder?', answer: 'Only the person who booked', by: 'operator', answered_by: 'Dana', at: '2026-01-05T09:00:00Z' };
const ANSWER = { question_id: ID, question: QUESTION, answer: '18:00', by: 'operator', answered_by: 'Dana', at: '2026-01-05T09:00:00Z' };
const WORDS = { words: "I didn't choose 18:00. Ask me that again." };
const PRESS = { asked_by: 'Dana', at: '2026-01-06T10:00:00Z' };
const DRIVER = { driver: { kind: 'cockpit', cwd: '/work', features: ['question-sets'] } };

const option = (id, label) => ({ id, label, description: `What ${label} brings` });
const setOf = (...questions) => ({ questions: questions.length ? questions : [{ id: ID, header: 'Reminder', question: QUESTION, options: [option('six', '18:00'), option('late', '21:30')] }] });
const OTHER_ASKED = { id: OTHER.question_id, header: 'Who', question: OTHER.question, options: [option('booker', OTHER.answer), option('all', 'Everybody on the booking')] };

const send = (run, patch, { engine = ENGINE, args = [] } = {}) => runScript(engine, ['write-state', `--state=${run.state}`, ...args], JSON.stringify(patch));
const landed = result => { assert.equal(result.code, 0, `${result.stderr}${result.stdout}`); return result; };
const refused = (result, code) => { assert.equal(result.code, 1, result.stdout); assert.ok(result.stderr.startsWith(`${code}: `), result.stderr); return result.stderr; };
const nodeOf = (run, id) => readState(run).workflow.nodes[id];
const decisionsOf = (run, id = 'draft') => readState(run).node_summaries[id].decisions ?? [];
const last = run => readState(run).reopened.at(-1);

/** The review loop with the draft's answers recorded and, unless told otherwise, the two steps after it done. */
function asked(t, { orchestrator, decisions = [ANSWER], later = true, definition = REVISE, draft = {}, engine = ENGINE } = {}) {
  const run = scratch(t);
  freeze(run, { definition, ...(orchestrator ? { orchestrator } : {}) });
  fs.mkdirSync(path.join(run.dir, 'outputs'), { recursive: true });
  for (const name of ['draft', 'review']) fs.writeFileSync(path.join(run.dir, `outputs/${name}.md`), `# ${name}\n\n## TL;DR\nIt is here.\n`);
  landed(send(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Drafted.', artifacts: [{ path: 'outputs/draft.md' }], decisions, ...draft } } }, { engine }));
  if (later) {
    landed(send(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' }, review: { status: 'completed' } },
      node_summaries: { review: { summary: 'Reviewed.', artifacts: [{ path: 'outputs/review.md' }] }, 'side-note': { summary: 'Noted.' } } }, { engine }));
  }
  return run;
}

const again = (run, input = WORDS, { choices = [ID], node, engine = ENGINE } = {}) => runScript(engine,
  ['ask-again', `--state=${run.state}`, ...choices.map(id => `--choice=${id}`), ...(node ? [`--node=${node}`] : [])], choices.length ? JSON.stringify(input) : undefined);
const opened = (...args) => JSON.parse(landed(again(...args)).stdout);
const reply = (run, answer, extra = {}) => send(run, { node_summaries: { draft: { decisions: [{ question_id: ID, question: QUESTION, answer, by: 'operator', ...extra }] } } });
const keepOrStop = (run, answer, id = 'changed-answer-1', extra = {}) => send(run, { node_summaries: { draft: { decisions: [{ question_id: id, answer, by: 'operator', ...extra }] } } });
const CORRECT = `correct: outputs/draft.md — the answer to "${QUESTION}" is now "21:30" instead of "18:00": say the new one there first`;

/** Put a question set in the run's patch file and ask it. */
function ask(run, set, { verb = 'gate-brief', node = 'draft', engine = ENGINE, form = verb === 'gate-brief' ? ['--ask'] : [] } = {}) {
  const file = path.join(run.dir, '.state-patch.json');
  if (set !== null) fs.writeFileSync(file, JSON.stringify(set));
  return runScript(engine, [verb, `--state=${run.state}`, `--node=${node}`, ...form, ...(set === null ? [] : [`--patch-file=${file}`])]);
}

/** A driver's answer to the request `node` waits on, recorded as the edition's writer does and folded by the session; `between` sees what that writer's last call printed. */
function drive(run, answers, { engine, node = 'draft', by = 'Dana', at = '2026-01-06T10:05:00Z', option: picked, between = null, note }) {
  const file = path.join(run.dir, 'gates', `${node}.request.yml`);
  const answer = { ...(picked ? { option: picked } : { answers }), answered_by: by, at, via: 'cockpit', ...(note ? { note } : {}) };
  const text = fs.readFileSync(file, 'utf8');
  // An edition's writer leaves the answer's line to fill in; the stand-in writes the whole request as JSON.
  const lines = /^answer: /m.test(text) ? text : `${Object.entries({ ...landedRequest(run, node), answer: null }).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join('\n')}\n`;
  fs.writeFileSync(file, lines.replace(/^answer: .*$/m, () => `answer: ${JSON.stringify(answer)}`));
  fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replace(/^ {2}gate_pending: .*$/m, '  gate_pending: null')
    .replace(new RegExp(`^( {4}${node}: \\{kind: \\w+, status: )suspended`, 'm'), '$1running'));
  const printed = landed(send(run, {}, { engine, args: ['--next'] })).stdout;
  if (between !== null) between(printed, answer);
  return send(run, { ...(picked ? { nodes: { [node]: { status: 'completed' } } } : {}), node_summaries: { [node]: { answer } } }, { engine });
}

test('opening an answer two steps later moves it whole, names what came after and changes no status', t => {
  const run = asked(t);
  const before = readState(run);
  const result = opened(run);
  const after = readState(run);
  assert.deepEqual(after.workflow.nodes, before.workflow.nodes);
  assert.equal(after.task.status, before.task.status);
  assert.deepEqual(after.node_summaries.draft.decisions, []);
  assert.deepEqual(after.reopened[0].choices, [{ choice: ID, held_at: 'draft', question: QUESTION, items: before.node_summaries.draft.decisions }]);
  assert.equal(after.reopened[0].words, WORDS.words);
  assert.deepEqual({ ...result, asked_at: null, asked_by: null }, {
    ok: true, opened: true, node: 'draft', step: 'Draft', asked_by: null, asked_at: null, withdrawn: null,
    choices: [{ choice: ID, question: QUESTION, options: null, taken_back: { answer: '18:00', answered_by: 'Dana', at: '2026-01-05T09:00:00Z' } }],
    built_on: [{ node: 'review', step: 'Review', documents: ['outputs/review.md'] }, { node: 'side-note', step: 'Side note', documents: [] }],
  });
});

test('the same call again prints the same and writes nothing', t => {
  const run = asked(t);
  const first = opened(run);
  const before = snapshot(run.dir);
  assert.deepEqual(opened(run), { ...first, opened: false });
  assert.deepEqual(snapshot(run.dir), before);
});

test('every answer of every round and attempt leaves the decisions, and the last one is what was taken back', t => {
  const items = [{ ...ANSWER, answer: '16:00', at: '2026-01-05T08:00:00Z' }, { ...ANSWER, answer: '17:00', round: 2, at: '2026-01-05T08:10:00Z' },
    { ...ANSWER, answer: '19:00', round: 3, at: '2026-01-05T08:20:00Z' }, { ...ANSWER, attempt: 2 }];
  const run = asked(t, { decisions: items });
  const held = decisionsOf(run);
  assert.equal(held.length, 4);
  assert.equal(opened(run).choices[0].taken_back.answer, '18:00');
  assert.deepEqual(decisionsOf(run), []);
  assert.deepEqual(new Set(last(run).choices[0].items.map(each => each.answer)), new Set(['16:00', '17:00', '19:00', '18:00']));
  landed(reply(run, '18:00'));
  assert.equal(decisionsOf(run)[0].round, 4);
});

test('the question is asked with its earlier answer shown, in no option marked and none filled in', t => {
  const run = asked(t);
  opened(run);
  const printed = landed(ask(run, setOf())).stdout;
  assert.ok(printed.includes(QUESTION) && printed.includes('The run had \\"18:00\\" on record; that is taken back.'), printed);
  assert.doesNotMatch(printed, /Recommended|"default"/);
});

test('another id, other words, a question more or a question less is refused and nothing is written', t => {
  const run = asked(t, { decisions: [ANSWER, OTHER] });
  opened(run);
  const before = fs.readFileSync(run.state, 'utf8');
  const [question] = setOf().questions;
  for (const set of [setOf({ ...question, id: 'reminder' }), setOf({ ...question, question: 'When do reminders stop?' }), setOf(question, OTHER_ASKED), setOf(OTHER_ASKED)]) {
    refused(ask(run, set), 'gate-brief-questions-invalid');
  }
  assert.equal(fs.readFileSync(run.state, 'utf8'), before);
});

test('the same answer leaves nothing to redo, and the run goes on where it was', t => {
  const run = asked(t);
  const was = nodeOf(run, 'draft');
  opened(run);
  const result = landed(reply(run, '18:00'));
  assert.match(result.stdout, /^same: the answer to "Until when may a reminder be sent\?" is "18:00", as the run had it recorded, so nothing is redone$/m);
  assert.match(result.stdout, /^next: review-approval/m);
  assert.deepEqual(nodeOf(run, 'draft'), was);
  assert.deepEqual(last(run).answers, [{ choice: ID, answer: '18:00', same: true }]);
  assert.equal(decisionsOf(run)[0].round, 2);
  landed(send(run, { nodes: { [GATE]: { status: 'completed' } }, node_summaries: { [GATE]: { decisions: [{ option: 'publish-draft', by: 'operator' }] } } }));
});

test('a different answer with no later step names the documents to correct and asks nothing more', t => {
  const run = asked(t, { later: false });
  assert.deepEqual(opened(run).built_on, []);
  const result = landed(reply(run, '21:30'));
  assert.match(result.stdout, /^correct: outputs\/draft\.md — the answer to "Until when may a reminder be sent\?" is now "21:30" instead of "18:00": say the new one there first$/m);
  assert.match(result.stdout, /^next: (?:figures|side-note)/m);
  assert.doesNotMatch(result.stdout, /^open: /m);
});

test('a different answer after later steps is followed by keep or stop, which promises only what the checkpoint can send back', t => {
  const run = asked(t);
  opened(run);
  const result = landed(reply(run, '21:30'));
  assert.match(result.stdout, /^open: .*changed-answer-1.*gate-brief .*--node=draft --ask;/m);
  assert.doesNotMatch(result.stdout, /^next: /m);
  // The first answer is none to the second question, nor the other way round.
  refused(reply(run, '21:30'), 'state-choice-open');
  const resumed = JSON.parse(landed(runScript(ENGINE, ['resume-check', `--state=${run.state}`, '--no-open'])).stdout).next;
  assert.ok(resumed.includes(CORRECT), resumed);
  for (const words of ['I am not sure', 'stop asking me, keep them', 'Keep nothing, redo them', 'Keep them', 'Stop it']) refused(keepOrStop(run, words), 'state-choice-open');
  // What was picked and what was said are one answer, or none.
  refused(keepOrStop(run, 'Keep them and go on', 'changed-answer-1', { chosen: ['stop'] }), 'state-choice-open');
  refused(send(run, { nodes: { [GATE]: { status: 'completed' } }, node_summaries: { [GATE]: { decisions: [{ option: 'publish-draft', by: 'operator' }] } } }), 'state-choice-open');
  const printed = landed(ask(run, null)).stdout;
  assert.ok(printed.includes('The answer to \\"Until when may a reminder be sent?\\" is now \\"21:30\\" instead of \\"18:00\\". Review and Side note came after the first answer and may rest on it. What should happen with them?'), printed);
  assert.ok(printed.includes('Later steps follow \\"21:30\\". You can ask for a change to Review at the next checkpoint, \\"Review approval\\". Side note stays as it is.'), printed);
  assert.doesNotMatch(printed, /Recommended|"default"/);

  const kept = landed(keepOrStop(run, 'Keep them and go on', 'changed-answer-1', { note: 'Stop asking me this.' }));
  assert.match(kept.stdout, /^next: review-approval/m);
  assert.ok(kept.stdout.split('\n').includes(CORRECT), kept.stdout);
  assert.equal(decisionsOf(run).at(-1).note, 'Stop asking me this.');
  assert.equal(last(run).is, 'kept');
  const line = 'The answer to "Until when may a reminder be sent?" is now "21:30" instead of "18:00". Review and Side note were made before that and kept. You can ask for a change to Review here. Side note stays as it is.';
  assert.ok(landed(runScript(ENGINE, ['gate-brief', `--state=${run.state}`, `--node=${GATE}`])).stdout.includes(line));
  const context = landed(runScript(ENGINE, ['prior-context', `--state=${run.state}`])).stdout;
  assert.ok(context.includes('- The answer to "Until when may a reminder be sent?" is now "21:30" instead of "18:00".'), context);
  assert.ok(context.includes('Review (outputs/review.md); Side note.'), context);
});

test('the kept work is listed until a person answers a checkpoint', t => {
  const run = asked(t);
  opened(run);
  landed(reply(run, '21:30'));
  landed(keepOrStop(run, 'Keep them and go on'));
  const at = new Date(Date.now() + 60_000).toISOString().replace(/\.\d+Z$/, 'Z');
  landed(send(run, { nodes: { [GATE]: { status: 'completed' } }, node_summaries: { [GATE]: { decisions: [{ option: 'publish-draft', by: 'operator', at }] } } }));
  landed(send(run, { nodes: { publish: { status: 'completed' } }, node_summaries: { publish: { summary: 'Published.' } } }));
  const final = landed(runScript(ENGINE, ['gate-brief', `--state=${run.state}`, '--node=final-approval'])).stdout;
  assert.doesNotMatch(final, /were made before that/);
  landed(send(run, { nodes: { 'final-approval': { status: 'completed' } }, node_summaries: { 'final-approval': { decisions: [{ option: 'close', by: 'operator' }] } } }));
  landed(send(run, { task: { status: 'completed' } }));
  assert.match(landed(runScript(ENGINE, ['run-complete', `--state=${run.state}`])).stdout, /RUN-COMPLETE/);
});

test('nothing is promised where the next checkpoint has no change left or may be skipped', t => {
  const spent = asked(t);
  fs.writeFileSync(spent.state, fs.readFileSync(spent.state, 'utf8').replace(/^( {4}review-approval: \{kind: gate, status: pending)/m, '$1, attempt: 11'));
  const auto = asked(t);
  fs.writeFileSync(auto.state, fs.readFileSync(auto.state, 'utf8').replace(/^( {2}options: \{)/m, '$1workflow_config: {auto_continue: [review-approval]}, '));
  for (const [name, run] of Object.entries({ spent, auto })) {
    opened(run);
    landed(reply(run, '21:30'));
    const printed = landed(ask(run, null)).stdout;
    assert.ok(printed.includes('Later steps follow \\"21:30\\". They stay as they are.'), `${name}: ${printed}`);
  }
});

test('stop lets the closing patch alone follow, and the run ends stopped', t => {
  const run = asked(t);
  opened(run);
  landed(reply(run, '21:30'));
  const result = landed(keepOrStop(run, 'Stop the run here'));
  assert.match(result.stdout, /^open: the person stopped the run here/m);
  assert.doesNotMatch(result.stdout, /^correct: /m);
  refused(send(run, { nodes: { publish: { status: 'running' } } }), 'state-choice-open');
  refused(runScript(ENGINE, ['node-brief', `--state=${run.state}`, '--node=publish']), 'state-choice-open');
  const stopped = Object.fromEntries([GATE, 'publish', 'final-approval'].map(id => [id, { status: 'stopped' }]));
  landed(send(run, { task: { status: 'stopped' }, nodes: stopped }));
  assert.equal(readState(run).task.status, 'stopped');
  refused(again(run), 'ask-again-run-ended');
});

test('while a choice is open no step moves, and nothing in the run changes', t => {
  const run = asked(t);
  opened(run);
  const before = snapshot(run.dir);
  const plan = path.join(run.dir, 'implementation/implementation-plan.md');
  refused(send(run, { nodes: { publish: { status: 'running' } } }), 'state-choice-open');
  refused(send(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Again.' } } }), 'state-choice-open');
  refused(send(run, { node_summaries: { draft: { summary: 'More.', decisions: [{ ...ANSWER, answer: '21:30' }] } } }), 'state-choice-open');
  refused(send(run, { task: { status: 'completed' } }), 'state-choice-open');
  for (const args of [['gate-revise', `--node=${GATE}`, '--option=send-back'], ['run-complete'], ['node-brief', `--node=${GATE}`], ['gate-brief', `--node=${GATE}`], ['gate-request', `--node=${GATE}`],
    ['move-base'], ['runner-step', '--node=review'], ['subrun-handoff', '--node=review']]) {
    refused(runScript(ENGINE, [args[0], `--state=${run.state}`, ...args.slice(1)], '{"note":"x"}'), 'state-choice-open');
  }
  refused(runScript(ENGINE, ['wave-start', `--plan=${plan}`, '--wave=1', '--groups=1']), 'state-choice-open');
  refused(runScript(ENGINE, ['group-done', `--plan=${plan}`, '--groups=1', `--entry-file=${path.join(run.dir, 'implementation/.work-log-entry.md')}`]), 'state-choice-open');
  assert.deepEqual(snapshot(run.dir), before);
  landed(send(run, {}));
});

test('a resume names the open question first', t => {
  const run = asked(t);
  opened(run);
  const result = JSON.parse(landed(runScript(ENGINE, ['resume-check', `--state=${run.state}`, '--no-open'])).stdout);
  assert.match(result.next, /^a choice is open again: ask "Until when may a reminder be sent\?" \(reminder-until\) with gate-brief /);
  assert.deepEqual(result.choice_open, { node: 'draft', stage: 'answer', choices: [{ choice: ID, question: QUESTION }] });
});

test('the dashboard shows the answer taken back as an earlier one', t => {
  const run = asked(t);
  opened(run);
  const shown = JSON.stringify(readDashboard(run));
  assert.match(shown, /"earlier":true,"taken_back":true/);
});

test('only a person opens a choice, and the state stays as it was', t => {
  const run = asked(t);
  const driven = asked(t, { orchestrator: DRIVER });
  const before = [run, driven].map(each => fs.readFileSync(each.state, 'utf8'));
  for (const input of [{}, { words: ' ' }, { ...WORDS, by: 'run' }, ...['coordinator', 'policy', 'host'].map(kind => ({ ...WORDS, actor: { kind } }))]) refused(again(run, input), 'ask-again-needs-person');
  for (const input of [{ at: PRESS.at }, { asked_by: 'Dana' }, { ...PRESS, at: 'yesterday' }, { ...PRESS, actor: { kind: 'policy', id: 'x' } }, WORDS]) refused(again(driven, input), 'ask-again-needs-person');
  assert.deepEqual([run, driven].map(each => fs.readFileSync(each.state, 'utf8')), before);
});

test('a terminal opens one choice at a time', t => {
  const run = asked(t, { decisions: [ANSWER, OTHER] });
  const before = fs.readFileSync(run.state, 'utf8');
  const result = again(run, WORDS, { choices: [ID, OTHER.question_id] });
  assert.notEqual(result.code, 0);
  assert.equal(fs.readFileSync(run.state, 'utf8'), before);
});

test('an unknown choice, one nobody settled, an approval, a risk and a second opening are each refused by name', t => {
  const risk = { risk: 'mail may be lost', tag: 'open', change: 'retry it' };
  const run = asked(t, { decisions: [ANSWER, OTHER, { ...ANSWER, question_id: 'finding', question: 'Logs hold names — how should it be settled?', answer: 'Accept the risk' }, { ...ANSWER, question_id: 'seat', question: 'Two people can get one seat — how should it be settled?', answer: 'Add a lock' }], draft: { risks: [risk] } });
  refused(again(run, WORDS, { choices: ['nothing-here'] }), 'ask-again-choice-unknown');
  assert.match(refused(again(run, WORDS, { choices: ['finding'] }), 'ask-again-risk'), /That is recorded as a risk you accepted\. To take it back, say: I do not accept the risk that Logs hold names/);
  assert.ok(refused(again(run, WORDS, { choices: ['seat'] }), 'ask-again-finding').includes('That answer says how to settle "Two people can get one seat", and the run has gone on from it. You can ask for a change at the next checkpoint, "Review approval".'));
  landed(send(run, { nodes: { [GATE]: { status: 'completed' } }, node_summaries: { [GATE]: { decisions: [{ option: 'publish-draft', by: 'operator' }] } } }));
  assert.match(refused(again(run, WORDS, { choices: [GATE] }), 'ask-again-approval'), /That is recorded as your approval at a checkpoint, and the run has gone on from it\./);
  opened(run);
  refused(again(run, WORDS, { choices: [OTHER.question_id] }), 'ask-again-other-open');
});

test('an accepted risk of the record is refused with the sentence that takes it back, in the risk\'s own words', t => {
  const risk = 'two people can get one seat';
  const run = asked(t, { later: false, draft: { risks: [{ risk, tag: 'open', harm: 'fault' }] } });
  landed(send(run, { node_summaries: { draft: { decisions: [ANSWER, { question_id: 'seat-risk', question: 'Two people can get one seat. Accept it?', answer: 'Accept it', by: 'operator', at: '2026-01-05T09:10:00Z' }], risks: [{ risk, tag: 'resolved', accepted: 'seat-risk' }] } } }));
  const before = fs.readFileSync(run.state, 'utf8');
  assert.match(before, /^points:/m);
  assert.ok(refused(again(run, WORDS, { choices: ['seat-risk'] }), 'ask-again-risk').includes(`say: I do not accept the risk that ${risk}\n`));
  assert.equal(fs.readFileSync(run.state, 'utf8'), before);
});

test('a choice the run or a default settled is named as such and listed, never opened', t => {
  const run = asked(t, { decisions: [ANSWER, { question_id: 'channel', question: 'How is it sent?', decision: 'Reminders go out by e-mail', by: 'run', rationale: 'The other messages do.' }, { question_id: 'tone', question: 'Which tone?', decision: 'Plain', by: 'default' }] });
  const text = refused(again(run, WORDS, { choices: ['channel'] }), 'ask-again-run-settled');
  assert.ok(text.includes('No person is recorded as choosing that. The run settled it itself: "Reminders go out by e-mail". You can ask for a change at the next checkpoint, "Review approval".'), text);
  const before = snapshot(run.dir);
  const { choices } = opened(run, null, { choices: [] });
  assert.deepEqual(snapshot(run.dir), before);
  assert.deepEqual(choices.map(each => [each.choice, each.settled_by, each.can_open]), [[ID, 'person', true], ['channel', 'run', false], ['tone', 'default', false]]);
});

test('an answer that set a value of its finished step is not asked again', t => {
  const run = asked(t, { decisions: [{ ...ANSWER, question_id: 'needs-figures', question: 'Does it need figures?', answer: 'No' }] });
  assert.match(refused(again(run, WORDS, { choices: ['needs-figures'] }), 'ask-again-steers-run'), /That answer decided which steps run/);
});

test('two steps holding one id ask for the step, and --node names it', t => {
  const run = asked(t);
  landed(send(run, { node_summaries: { review: { decisions: [{ ...ANSWER, question: 'Until when is it read?' }] } } }));
  refused(again(run), 'ask-again-choice-unclear');
  assert.equal(opened(run, WORDS, { node: 'review' }).node, 'review');
  assert.equal(decisionsOf(run).length, 1);
});

test('driven: two choices of one step are asked in one request and answered together', t => {
  const engine = suspendingEngine(t);
  const run = asked(t, { orchestrator: DRIVER, decisions: [ANSWER, OTHER], engine });
  const driver = JSON.stringify(readState(run).orchestrator.driver);
  const was = nodeOf(run, 'draft');
  const result = opened(run, PRESS, { choices: [ID, OTHER.question_id], engine });
  assert.deepEqual(result.choices.map(each => each.choice), [ID, OTHER.question_id]);
  const [question] = setOf().questions;
  landed(ask(run, setOf(question, OTHER_ASKED), { verb: 'gate-request', engine }));
  const request = landedRequest(run, 'draft');
  assert.equal(request.round, 2);
  assert.equal(request.question, "Until when may a reminder be sent? The run had '18:00' recorded as Dana's answer; that is taken back.");
  assert.deepEqual(request.questions.map(each => each.earlier.answer), ['18:00', OTHER.answer]);
  assert.equal(request.context.checkpoint.questions[0].question, QUESTION);
  assert.equal(nodeOf(run, 'draft').status, 'suspended');
  // A decision the session writes itself answers nothing.
  refused(send(run, { node_summaries: { draft: { decisions: [{ ...ANSWER, answer: '21:30' }, OTHER] } } }, { engine }), 'state-choice-open');
  refused(drive(run, { [ID]: 'late' }, { engine }), 'state-question-answer-invalid');
  const answered = landed(drive(run, { [ID]: 'late', [OTHER.question_id]: 'booker' }, { engine }));
  assert.match(answered.stdout, /^open: .*changed-answer-1/m);
  assert.deepEqual(nodeOf(run, 'draft'), was);
  assert.deepEqual(decisionsOf(run).map(each => each.round), [2, 2]);

  landed(ask(run, null, { verb: 'gate-request', engine }));
  const keep = landedRequest(run, 'draft');
  assert.equal(keep.round, 3);
  assert.ok(keep.question.includes('18:00') && !keep.question.includes(OTHER.question), keep.question);
  landed(drive(run, { 'changed-answer-1': 'keep' }, { engine, at: '2026-01-06T10:06:00Z' }));
  assert.equal(last(run).is, 'kept');
  assert.equal(JSON.stringify(readState(run).orchestrator.driver), driver);
});

test('a choice recorded under a name no question can have is listed with a reason and never opened', t => {
  for (const id of ['spec-audit-findings-continuation-without-pr-or-origin', 'reminder.until', 'reminder/until']) {
    for (const orchestrator of [undefined, DRIVER]) {
      const run = asked(t, { orchestrator, decisions: [{ ...ANSWER, question_id: id }] });
      const before = snapshot(run.dir);
      const sentence = 'The run recorded that answer under a name it can\'t ask a question by. You can ask for a change at the next checkpoint, "Review approval".';
      assert.ok(refused(again(run, orchestrator ? PRESS : WORDS, { choices: [id] }), 'ask-again-not-askable').includes(sentence));
      const [listed] = opened(run, null, { choices: [] }).choices;
      assert.deepEqual([listed.choice, listed.can_open, listed.why_not], [id, false, sentence]);
      assert.deepEqual(snapshot(run.dir), before);
    }
  }
});

test('driven: an answer given and not recorded yet is to be recorded, and nothing asks again over it', t => {
  const engine = suspendingEngine(t);
  for (const more of [[], [OTHER]]) {
    const run = asked(t, { orchestrator: DRIVER, decisions: [ANSWER, ...more], engine });
    opened(run, PRESS, { choices: [ID, ...more.map(each => each.question_id)], engine });
    const set = setOf(...setOf().questions, ...more.map(() => OTHER_ASKED));
    const waits = question => (printed, answer) => {
      const given = new RegExp(`the answer to "${question}.* given and not recorded yet: ask nothing, and record it with write-state .*"draft": \\{"answer": <the answer block of gates/draft\\.request\\.yml, whole>`);
      assert.match(printed, new RegExp(`^open: ${given.source}`, 'm'));
      const request = fs.readFileSync(path.join(run.dir, 'gates/draft.request.yml'), 'utf8');
      assert.match(JSON.parse(landed(runScript(engine, ['resume-check', `--state=${run.state}`, '--no-open'])).stdout).next, new RegExp(`^${given.source}`));
      for (const verb of [['node-brief', '--node=publish'], ['gate-request', '--node=draft', `--patch-file=${path.join(run.dir, '.state-patch.json')}`]]) {
        fs.writeFileSync(path.join(run.dir, '.state-patch.json'), JSON.stringify(set));
        assert.match(refused(runScript(engine, [verb[0], `--state=${run.state}`, ...verb.slice(1)]), 'state-choice-open'), given);
      }
      fs.rmSync(path.join(run.dir, '.state-patch.json'));
      assert.equal(fs.readFileSync(path.join(run.dir, 'gates/draft.request.yml'), 'utf8'), request);
      assert.ok(JSON.stringify(landedRequest(run, 'draft').answer).includes(answer.at));
    };
    landed(ask(run, set, { verb: 'gate-request', engine }));
    const answers = { [ID]: 'late', ...(more.length ? { [OTHER.question_id]: 'all' } : {}) };
    const next = landed(drive(run, answers, { engine, between: waits('Until when') })).stdout;
    assert.match(next, /^open: a choice is open again: ask .*changed-answer-1.* with gate-request/m);
    landed(ask(run, null, { verb: 'gate-request', engine }));
    // No box for own words is offered where only the two options count, and words are refused.
    const keep = landedRequest(run, 'draft');
    assert.equal(keep.context.checkpoint.questions[0].allow_other, false);
    assert.equal(keep.rework, undefined);
    refused(drive(run, { 'changed-answer-1': { other: 'keep' } }, { engine, at: '2026-01-06T10:06:00Z' }), 'state-question-answer-invalid');
    // An answer that cannot be recorded may be asked for again.
    landed(ask(run, null, { verb: 'gate-request', engine }));
    const kept = landed(drive(run, { 'changed-answer-1': 'keep' }, { engine, at: '2026-01-06T10:07:00Z', note: 'Stop asking me this.', between: waits('The answer to') }));
    assert.ok(kept.stdout.split('\n').includes(CORRECT), kept.stdout);
    assert.equal(last(run).is, 'kept');
  }
});

test('driven: a set where one choice cannot be opened, or of two steps, opens nothing', t => {
  const run = asked(t, { orchestrator: DRIVER, decisions: [ANSWER, { question_id: 'tone', question: 'Which tone?', decision: 'Plain', by: 'default' }] });
  landed(send(run, { node_summaries: { review: { decisions: [OTHER] } } }));
  const before = fs.readFileSync(run.state, 'utf8');
  refused(again(run, PRESS, { choices: [ID, 'tone'] }), 'ask-again-run-settled');
  refused(again(run, PRESS, { choices: [ID, OTHER.question_id] }), 'ask-again-several-steps');
  assert.equal(fs.readFileSync(run.state, 'utf8'), before);
});

test('driven: what the person was shown is checked against the record', t => {
  const relayed = { ...ANSWER, on_behalf_of: 'Sam' };
  const run = asked(t, { orchestrator: DRIVER, decisions: [relayed] });
  const before = fs.readFileSync(run.state, 'utf8');
  for (const shown of [{ answered_by: 'Sam', at: ANSWER.at }, { answered_by: 'Dana', at: '2026-01-05T09:00:01Z' }]) refused(again(run, { ...PRESS, shown: { [ID]: shown } }), 'ask-again-record-changed');
  assert.equal(fs.readFileSync(run.state, 'utf8'), before);
  // The press may carry milliseconds.
  assert.deepEqual(opened(run, { ...PRESS, at: '2026-01-06T10:00:00.123Z', shown: { [ID]: { answered_by: 'Dana', at: ANSWER.at } } }).choices[0].taken_back, { answer: '18:00', answered_by: 'Dana', at: ANSWER.at, on_behalf_of: 'Sam' });
});

test('driven: a run held from outside is opened with its status as it is, and one closed by its own patch is not', t => {
  const engine = suspendingEngine(t);
  const run = asked(t, { orchestrator: DRIVER, engine });
  const status = value => fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replace(/^ {2}status: \w+$/m, `  status: ${value}`));
  status('stopped');
  opened(run, PRESS, { engine });
  assert.match(fs.readFileSync(run.state, 'utf8'), /^ {2}status: stopped$/m);
  status('in_progress');
  landed(ask(run, setOf(), { verb: 'gate-request', engine }));
  assert.match(landed(drive(run, { [ID]: 'six' }, { engine })).stdout, /^same: /m);
  landed(send(run, { task: { status: 'stopped' }, nodes: Object.fromEntries([GATE, 'publish', 'final-approval'].map(id => [id, { status: 'stopped' }])) }, { engine }));
  refused(again(run, PRESS, { engine }), 'ask-again-run-ended');
});

test('driven: a waiting checkpoint is withdrawn, kept aside and asked again under a higher attempt', t => {
  const engine = suspendingEngine(t);
  const run = asked(t, { orchestrator: DRIVER, engine });
  landed(ask(run, null, { verb: 'gate-request', node: GATE, engine }));
  const request = fs.readFileSync(path.join(run.dir, `gates/${GATE}.request.yml`), 'utf8');
  assert.deepEqual(opened(run, PRESS, { engine }).withdrawn, { node: GATE, attempt: 1, round: 1 });
  assert.equal(readState(run).orchestrator.gate_pending, null);
  assert.equal(fs.existsSync(path.join(run.dir, `gates/${GATE}.request.yml`)), false);
  assert.equal(fs.readFileSync(path.join(run.dir, `gates/attempts/${GATE}.1.1.withdrawn.request.txt`), 'utf8'), request);
  const { status, attempt, asked_again: count } = nodeOf(run, GATE);
  assert.deepEqual({ status, attempt, count }, { status: 'pending', attempt: 2, count: 1 });
  refused(ask(run, null, { verb: 'gate-request', node: GATE, engine }), 'state-choice-open');
  landed(ask(run, setOf(), { verb: 'gate-request', engine }));
  landed(drive(run, { [ID]: 'six' }, { engine }));
  landed(ask(run, null, { verb: 'gate-request', node: GATE, engine }));
  assert.equal(nodeOf(run, GATE).status, 'suspended');
  // No revision is used up.
  assert.deepEqual(landedRequest(run, GATE).options.map(each => each.id), ['publish-draft', 'send-back', 'abandon']);
  // The run goes on to its end.
  landed(drive(run, null, { engine, node: GATE, option: 'publish-draft', at: '2026-01-06T10:10:00Z' }));
  landed(send(run, { nodes: { publish: { status: 'completed' } }, node_summaries: { publish: { summary: 'Published.' } } }, { engine }));
  landed(ask(run, null, { verb: 'gate-request', node: 'final-approval', engine }));
  landed(drive(run, null, { engine, node: 'final-approval', option: 'close', at: '2026-01-06T10:20:00Z' }));
  landed(send(run, { task: { status: 'completed' } }, { engine }));
  assert.match(landed(runScript(engine, ['run-complete', `--state=${run.state}`])).stdout, /RUN-COMPLETE/);
});

test('driven: a withdrawn question set is asked again one round higher, and no round is used up', t => {
  const engine = suspendingEngine(t);
  const run = asked(t, { orchestrator: DRIVER, later: false, engine });
  landed(send(run, { nodes: { figures: { status: 'skipped' }, review: { status: 'running' } } }, { engine }));
  const set = setOf(OTHER_ASKED);
  landed(ask(run, set, { verb: 'gate-request', node: 'review', engine }));
  assert.deepEqual(opened(run, PRESS, { engine }).withdrawn, { node: 'review', attempt: 1, round: 1 });
  assert.equal(nodeOf(run, 'review').status, 'running');
  landed(ask(run, setOf(), { verb: 'gate-request', engine }));
  landed(drive(run, { [ID]: 'six' }, { engine }));
  for (const round of [2, 3, 4]) {
    landed(ask(run, set, { verb: 'gate-request', node: 'review', engine }));
    assert.equal(landedRequest(run, 'review').round, round);
    landed(drive(run, { [OTHER.question_id]: 'booker' }, { engine, node: 'review', at: `2026-01-06T11:0${round}:00Z` }));
  }
  refused(ask(run, set, { verb: 'gate-request', node: 'review', engine }), 'gate-brief-rounds-spent');
});

test('the taken-back value sent again is refused while the question is open and left out once another stands', t => {
  const run = asked(t, { later: false });
  opened(run);
  refused(send(run, { node_summaries: { draft: { summary: 'Same.', decisions: [ANSWER] } } }), 'state-choice-open');
  landed(reply(run, '21:30'));
  const result = landed(send(run, { node_summaries: { draft: { decisions: [ANSWER] } } }));
  assert.match(result.stderr, /choice-taken-back: "Until when may a reminder be sent\?" was answered again with "21:30"/);
  assert.deepEqual(decisionsOf(run).map(each => each.answer), ['21:30']);
});

test('a choice opened a second time is asked above every round before', t => {
  const run = asked(t, { later: false });
  for (const [answer, round] of [['21:30', 2], ['18:00', 3]]) {
    opened(run);
    landed(reply(run, answer));
    assert.equal(decisionsOf(run)[0].round, round);
  }
  assert.deepEqual(readState(run).reopened.map(each => each.is), ['taken_back', 'answered', 'taken_back', 'answered']);
});

test('a choice picked at a checkpoint is asked from the step that raised it, and the new answer settles it', t => {
  const question = 'May a lent book join the queue?';
  const run = asked(t, { draft: { risks: [`Your choice: ${question} → Yes — it waits for its return | No`] } });
  const id = choiceName(question);
  landed(send(run, { node_summaries: { [GATE]: { decisions: [{ choice: id, way: 'way-1' }] } } }));
  landed(send(run, { nodes: { [GATE]: { status: 'completed' } }, node_summaries: { [GATE]: { decisions: [{ option: 'publish-draft', by: 'operator' }] } } }));
  const standing = () => runChoices(readState(run)).find(each => each.choice === id);
  assert.equal(standing().state, 'answered');
  const result = opened(run, WORDS, { choices: [id] });
  assert.equal(result.node, 'draft');
  assert.deepEqual(result.choices[0].options.map(each => each.label), ['Yes', 'No']);
  assert.equal(standing().state, 'unanswered');
  assert.deepEqual(decisionsOf(run, GATE).map(each => each.option), ['publish-draft']);
  landed(ask(run, setOf({ id, header: 'Queue', question, options: [option('way-1', 'Yes'), option('way-2', 'No')] })));
  landed(send(run, { node_summaries: { draft: { decisions: [{ question_id: id, question, answer: 'No', by: 'operator' }] } } }));
  assert.deepEqual([standing().state, standing().item.answer], ['answered', 'No']);
});

test('an answer taken over from a sub-run is opened in the parent, and the sub-run keeps its files', t => {
  const run = scratch(t, { type: 'answers-parent', name: '2026-01-05-answers' });
  const home = path.join(run.root, '.maister', 'workflows');
  fs.cpSync(path.join(FIXTURES, 'subrun-answers'), home, { recursive: true });
  freeze(run, { definition: path.join(home, 'answers-parent.yml'), task: { title: 'Answers' } });
  const question = 'Who may remove a book?';
  const id = choiceName(question);
  landed(send(run, { nodes: { intake: { status: 'completed' } }, node_summaries: { intake: { summary: 'Noted.', risks: [`Your choice: ${question} → Its owner | Anyone`] } } }));
  const handoff = () => landed(runScript(ENGINE, ['subrun-handoff', `--state=${run.state}`, '--node=look']));
  handoff();
  refused(again(run, WORDS, { choices: [id] }), 'ask-again-choice-unsettled');
  const [, , type, name] = nodeOf(run, 'look').values.task_path.split('/');
  const child = sibling(run, { type, name });
  const person = { by: 'operator', answered_by: 'casey', on_behalf_of: 'robin', at: '2026-01-05T09:30:00Z' };
  landed(send(child, { nodes: { ask: { status: 'completed' } }, node_summaries: { ask: { summary: 'Asked.', decisions: [{ question_id: id, question, answer: 'Anyone', ...person }] } } }));
  landed(send(child, { nodes: { quiet: { status: 'completed' } }, node_summaries: { quiet: { summary: 'Written.' } } }));
  landed(send(child, { nodes: { settle: { status: 'completed' } }, node_summaries: { settle: { decisions: [{ option: 'settle-it', ...person }] } }, task: { status: 'completed' } }));
  handoff();
  const before = snapshot(child.dir);
  const result = opened(run, WORDS, { choices: [id] });
  const { answer, answered_by: by, on_behalf_of: behalf, answered_in: where } = result.choices[0].taken_back;
  assert.deepEqual([answer, by, behalf, where.node], ['Anyone', 'casey', 'robin', 'ask']);
  const { node } = result;
  landed(ask(run, setOf({ id, header: 'Books', question, options: [option('way-1', 'Its owner'), option('way-2', 'Anyone')] }), { node }));
  landed(send(run, { node_summaries: { [node]: { decisions: [{ question_id: id, question, answer: 'Its owner', by: 'operator' }] } } }));
  assert.equal(runChoices(readState(run)).find(each => each.choice === id).item.answer, 'Its owner');
  assert.deepEqual(snapshot(child.dir), before);
  // The review had started by then, so the person is asked about it.
  landed(send(run, { node_summaries: { [node]: { decisions: [{ question_id: 'changed-answer-1', answer: 'Keep it and go on', by: 'operator' }] } } }));
  landed(send(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.' } } }));
  landed(send(run, { nodes: { approval: { status: 'completed' } }, node_summaries: { approval: { decisions: [{ option: 'approve', by: 'operator' }] } } }));
  landed(send(run, { nodes: { wrap: { status: 'completed' } }, node_summaries: { wrap: { summary: 'Wrapped up.' } }, task: { status: 'completed' } }));
  assert.match(landed(runScript(ENGINE, ['run-complete', `--state=${run.state}`])).stdout, /RUN-COMPLETE/);
  assert.deepEqual(snapshot(child.dir), before);
});

test('nothing is opened while a sub-run is at work', t => {
  const run = scratch(t, { type: 'answers-parent', name: '2026-01-05-answers' });
  const home = path.join(run.root, '.maister', 'workflows');
  fs.cpSync(path.join(FIXTURES, 'subrun-answers'), home, { recursive: true });
  freeze(run, { definition: path.join(home, 'answers-parent.yml'), task: { title: 'Answers' } });
  landed(send(run, { nodes: { intake: { status: 'completed' } }, node_summaries: { intake: { summary: 'Noted.', decisions: [ANSWER] } } }));
  landed(runScript(ENGINE, ['subrun-handoff', `--state=${run.state}`, '--node=look']));
  refused(again(run), 'ask-again-subrun-running');
});

test('driven: an answer no write has recorded yet comes first, and an answer to an older question fits none', t => {
  const engine = suspendingEngine(t);
  const run = asked(t, { orchestrator: DRIVER, later: false, engine });
  landed(send(run, { nodes: { figures: { status: 'skipped' }, review: { status: 'running' } } }, { engine }));
  landed(ask(run, setOf(OTHER_ASKED), { verb: 'gate-request', node: 'review', engine }));
  const file = path.join(run.dir, 'gates/review.request.yml');
  const waiting = fs.readFileSync(file, 'utf8');
  const given = { answers: { [OTHER.question_id]: 'booker' }, answered_by: 'Dana', at: '2026-01-06T09:59:00Z', via: 'cockpit' };
  fs.writeFileSync(file, `${Object.entries({ ...landedRequest(run, 'review'), answer: given }).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join('\n')}\n`);
  refused(again(run, PRESS, { engine }), 'ask-again-answer-waiting');
  fs.writeFileSync(file, waiting);
  opened(run, PRESS, { engine });
  refused(send(run, { node_summaries: { review: { answer: given } } }, { engine }), 'state-choice-open');
  // The step's own request of round 1, answered late, is not the one asked now.
  fs.writeFileSync(path.join(run.dir, 'gates/draft.request.yml'), `node: draft\nkind: question\nround: 1\nquestions: ${JSON.stringify(setOf().questions)}\nanswer: ${JSON.stringify({ answers: { [ID]: 'six' }, answered_by: 'Dana', at: PRESS.at })}\n`);
  refused(send(run, { node_summaries: { draft: { answer: { answers: { [ID]: 'six' }, answered_by: 'Dana', at: PRESS.at } } } }, { engine }), 'state-choice-open');
});

test('a pick the host reports nobody made answers nothing, and the choice stays open', t => {
  const run = asked(t);
  opened(run);
  const before = fs.readFileSync(run.state, 'utf8');
  fs.writeFileSync(path.join(run.dir, '.ask.result.json'), `${JSON.stringify({ outcome: 'host', at: new Date().toISOString(), questions: [ID] })}\n`);
  const patch = { node_summaries: { draft: { decisions: [{ question_id: ID, question: QUESTION, answer: '21:30', by: 'operator' }] } } };
  const result = writeState({ state: run.state, patch, host: 'copilot', shipped: 'copilot' });
  assert.equal(result.ok, false);
  assert.match(result.errors[0].message, /^state-answer-needs-person: /);
  assert.equal(fs.readFileSync(run.state, 'utf8'), before);
});

test('a patch never writes the record of reopened choices itself', t => {
  const run = asked(t);
  send(run, { reopened: [{ is: 'taken_back' }] });
  assert.doesNotMatch(fs.readFileSync(run.state, 'utf8'), /^reopened:/m);
  opened(run);
  const held = readState(run).reopened;
  assert.notEqual(send(run, { reopened: [] }).code, 0);
  assert.deepEqual(readState(run).reopened, held);
});
