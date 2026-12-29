// An answer a person gives inside a sub-run settles the same open choice in the
// run that started it: the child's asking step is told the parent's open
// choices with their names, and the write that adopts the completed child
// records each answer given under exactly such a name on the parent's step.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE, FIXTURES, freeze, landedRequest, readState, run as runScript, scratch, sibling, suspendingEngine } from '../helpers.mjs';
import { flow } from '../../plugins/maister/lib/canonical.mjs';
import { choiceName } from '../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs';
import { answersInWords, runChoices } from '../../plugins/maister/skills/workflow-engine/scripts/lib/open-choices.mjs';

const QUEUE = 'Can a book that is lent out join the reading queue?';
const REMOVE = 'Who may remove a book?';
const HELD = 'How long is a held book kept?';
const LINES = {
  [QUEUE]: `Your choice: ${QUEUE} → Yes — it waits for its return | No`,
  [REMOVE]: `Your choice: ${REMOVE} → Its owner | Anyone`,
  [HELD]: `Your choice: ${HELD} → Three days | Until it is collected`,
};
const NOTES = `# Notes\n\n## TL;DR\n\nThe queue is described.\n\n## Key Decisions\n\n- None yet.\n\n## Open Questions / Risks\n\n${Object.values(LINES).map(line => `- ${line}`).join('\n')}\n`;
const PERSON = { answered_by: 'casey', on_behalf_of: 'robin', at: '2026-01-05T09:30:00Z' };
const COCKPIT = { kind: 'cockpit', cwd: '/work', features: ['question-sets'] };
const ASK_ONE = "to ask one of these: give the question that id, unchanged, and the person's answer settles it in the parent run too, whatever the answer; under another id, or when this run marked the same question with ways of its own, only the same question, word for word, answered with one of the parent's ways and nothing added does. Nothing here has to be asked";

function call(engine, args, patch) {
  const result = runScript(engine, args, patch);
  assert.equal(result.code, 0, `${args.join(' ')}\n${result.stdout}${result.stderr}`);
  return { ...result, text: result.stdout + result.stderr };
}
const send = (run, patch) => call(run.engine, ['write-state', `--state=${run.state}`], patch);
const handoff = run => call(run.engine, ['subrun-handoff', `--state=${run.state}`, '--node=look']);
const brief = (run, node) => call(run.engine, ['node-brief', `--state=${run.state}`, `--node=${node}`]).stdout;
const person = (question, answer, extra = {}) => ({ by: 'operator', question_id: choiceName(question), question, answer, ...PERSON, ...extra });
const stateOf = (run, question) => runChoices(readState(run)).find(each => each.question === question);
const handed = run => (readState(run).node_summaries.look?.decisions ?? []).filter(item => item.answered_in);

/** A parent with `lines` left open by its intake, its child started. `driver` drives both; `early` is written before the child starts. */
function started(t, { driver = null, engine = ENGINE, lines = Object.values(LINES), notes = NOTES, prose = null } = {}) {
  const run = { ...scratch(t, { type: 'answers-parent', name: '2026-01-05-answers' }), engine };
  const home = path.join(run.root, '.maister', 'workflows');
  fs.cpSync(path.join(FIXTURES, 'subrun-answers'), home, { recursive: true });
  if (prose !== null) fs.writeFileSync(path.join(home, 'answers-child.md'), prose);
  freeze(run, { definition: path.join(home, 'answers-parent.yml'), task: { title: 'Answers' }, orchestrator: driver ? { driver } : {} });
  fs.mkdirSync(path.join(run.dir, 'outputs'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, 'outputs/notes.md'), notes);
  send(run, { nodes: { intake: { status: 'completed' } }, node_summaries: { intake: { summary: 'Noted.', risks: lines } } });
  handoff(run);
  const [, , type, name] = readState(run).workflow.nodes.look.values.task_path.split('/');
  return { run, child: { ...sibling(run, { type, name }), engine } };
}

/** The child run to its end with `decisions` on its asking step, and `settle`, more of its checkpoint's own. */
function finish(child, decisions, { status = 'completed', risks = [], picks = [] } = {}) {
  send(child, { nodes: { ask: { status: 'completed' } }, node_summaries: { ask: { summary: 'Asked.', decisions, risks } } });
  if (status !== 'completed') {
    send(child, { nodes: { quiet: { status: 'running' } } });
    send(child, { task: { status }, nodes: { quiet: { status }, settle: { status: 'stopped' } } });
    return;
  }
  send(child, { nodes: { quiet: { status: 'completed' } }, node_summaries: { quiet: { summary: 'Written.' } } });
  if (picks.length) send(child, { node_summaries: { settle: { decisions: picks } } });
  send(child, { nodes: { settle: { status: 'completed' } }, node_summaries: { settle: { decisions: [{ option: 'settle-it', ...PERSON }] } }, task: { status: 'completed' } });
}

/** An edit of a run's state file by hand, for a record no patch can send. */
function edited(run, from, to) {
  const text = fs.readFileSync(run.state, 'utf8');
  assert.ok(text.includes(from), `${from} in\n${text}`);
  fs.writeFileSync(run.state, text.replace(from, to));
}

const review = run => send(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.', recommends: { option: 'approve', reason: 'the review is complete' } } } });

test('terminal: two of three open choices answered in the sub-run, so the parent asks only the third and then recommends again', t => {
  const { run, child } = started(t);
  finish(child, [person(QUEUE, 'Yes'), person(HELD, 'A week, then ask (seven days — detail added by the document)')]);
  const adopted = handoff(run);
  assert.match(adopted.text, new RegExp(`chosen: ${QUEUE.replace('?', '\\?')} Yes`));
  assert.match(adopted.text, /correct: outputs\/notes\.md/, 'the parent\'s own document is named');
  assert.doesNotMatch(adopted.text, /words: the person said/, 'the child\'s session was told');

  const [first, second] = handed(run);
  assert.deepEqual(first, {
    decision: 'Yes', by: 'operator', question_id: choiceName(QUEUE), question: QUEUE, answer: 'Yes', ...PERSON,
    answered_in: { run: child.name, node: 'ask' },
  });
  assert.equal(second.answer, 'A week, then ask (seven days — detail added by the document)', 'own words and the detail stay whole');
  assert.equal(stateOf(run, QUEUE).way, 'way-1');
  assert.equal(stateOf(run, HELD).way, undefined);
  assert.equal(stateOf(run, REMOVE).state, 'unanswered');

  review(run);
  const asked = brief(run, 'approval');
  assert.match(asked, /Who may remove a book\?/);
  assert.match(asked, /Nothing is recommended: each way is an answer/);
  assert.doesNotMatch(asked, /record it[^\n]*choice-(can-a-book|how-long)/, 'neither answered choice is offered again');
  send(run, { node_summaries: { approval: { decisions: [{ choice: choiceName(REMOVE), way: 'way-1' }] } } });
  fs.writeFileSync(path.join(run.dir, 'outputs/notes.md'), NOTES.replace(/^- Your choice.*\n/gm, ''));
  const details = call(ENGINE, ['gate-brief', `--state=${run.state}`, '--node=approval', '--ask', '--picker=rich', '--details']).stdout;
  const settled = call(ENGINE, ['gate-brief', `--state=${run.state}`, '--node=approval', '--ask', '--picker=rich']).stdout;
  assert.match(settled, /Approve \(Recommended\)/, 'nothing is open, so it recommends again');
  assert.ok(details.includes(`- ${QUEUE} Yes (answered in the sub-run \\"First look\\")`), details);
  const board = fs.readFileSync(path.join(run.dir, 'dashboard-data.js'), 'utf8');
  assert.ok(board.includes('answered in the sub-run \\"First look\\": Yes'), 'the dashboard says where');
  const context = call(ENGINE, ['prior-context', `--state=${run.state}`, '--node=wrap']).stdout;
  assert.ok(context.includes(' — answered in the sub-run look: Yes'), context);
});

test('under a driver: the request\'s choices hold only what is open, and the answer keeps who gave it, for whom, when and how', t => {
  const engine = suspendingEngine(t);
  const { run, child } = started(t, { driver: COCKPIT, engine });
  finish(child, [person(QUEUE, 'Yes', { via: 'cockpit', actor: { kind: 'person', id: 'casey' } }), person(HELD, 'Three days', { via: 'cockpit', actor: { kind: 'person', id: 'casey' } })]);
  handoff(run);
  assert.deepEqual(handed(run).map(({ answer, answered_by: by, on_behalf_of: whose, at, via }) => [answer, by, whose, at, via]),
    [['Yes', 'casey', 'robin', PERSON.at, 'cockpit'], ['Three days', 'casey', 'robin', PERSON.at, 'cockpit']]);
  review(run);
  call(engine, ['gate-request', `--state=${run.state}`, '--node=approval']);
  const request = landedRequest(run, 'approval');
  assert.deepEqual(request.choices.map(each => each.question), [REMOVE]);
  assert.match(JSON.stringify(request), /a product choice is still open: Who may remove a book\?/);
  assert.deepEqual(request.context.checkpoint.picks.map(each => [each.question, each.answered_in]), [[QUEUE, 'First look'], [HELD, 'First look']]);
});

test('an answer given at the sub-run\'s own checkpoint counts too, and names that checkpoint', t => {
  const { run, child } = started(t);
  finish(child, [], { risks: [LINES[QUEUE]], picks: [{ choice: choiceName(QUEUE), way: 'way-2', ...PERSON }] });
  handoff(run);
  assert.deepEqual(handed(run).map(each => [each.answer, each.answered_in.node, each.answered_by]), [['No', 'settle', 'casey']]);
});

test('only a person\'s last answer counts: not the run\'s, a default, a config\'s or a host\'s', t => {
  const { run, child } = started(t);
  finish(child, [
    { decision: 'Yes', by: 'run', rationale: 'the code says so', question_id: choiceName(QUEUE), question: QUEUE },
    { decision: 'Its owner', by: 'default', question_id: choiceName(REMOVE), question: REMOVE },
    person(HELD, 'Three days'), person(HELD, 'Until it is collected', { attempt: 2, at: '2026-01-05T10:00:00Z' }),
  ]);
  handoff(run);
  assert.deepEqual(handed(run).map(each => [each.question, each.answer]), [[HELD, 'Until it is collected']]);

  const host = started(t);
  finish(host.child, [person(QUEUE, 'Yes')]);
  edited(host.child, 'by: operator', 'by: run');
  handoff(host.run);
  assert.deepEqual(handed(host.run), [], 'an answer the engine credits to the run is no person\'s');
});

test('an answer the parent holds stays; a choice gone past in the parent is settled by the sub-run\'s answer', t => {
  const { run, child } = started(t);
  // Recorded on the step before, as a person's answers of the parent's own.
  send(run, { node_summaries: { intake: { decisions: [person(QUEUE, 'No')] } } });
  edited(run, 'node_summaries:\n', `node_summaries:\n  approval:\n    decisions:\n      - decision: "Left open: ${REMOVE}"\n        by: operator\n        choice: ${choiceName(REMOVE)}\n        question: "${REMOVE}"\n        left_open: true\n        node: intake\n`);
  assert.equal(stateOf(run, REMOVE).state, 'left-open');
  assert.match(brief(child, 'ask'), /open in the parent run: "Who may remove a book\?" — ways: Its owner; Anyone — the person went past it, so ask it only if this step needs the answer — id: choice-who-may-remove/);
  finish(child, [person(QUEUE, 'Yes'), person(REMOVE, 'Anyone')]);
  handoff(run);
  assert.deepEqual(handed(run).map(each => each.question), [REMOVE]);
  assert.deepEqual([stateOf(run, QUEUE).answer, stateOf(run, REMOVE).answer], ['No', 'Anyone']);
});

const noteOf = (question, id) => `note: the sub-run asked "${question}" in the same words under another id (${id}) and the answer is not exactly one of the ways this run offers, so it does not settle ${choiceName(question)}, which stays as it was in this run`;

test('the same words under another id settle the choice when the answer is one of the parent\'s ways', t => {
  const { run, child } = started(t);
  finish(child, [
    { ...person(QUEUE, 'yes. (Recommended)'), question_id: 'look-question-queue', question: 'can a book that is lent out  join the reading queue' },
    { ...person(HELD, 'Until it is collected'), question_id: 'look-question-held' },
  ]);
  assert.doesNotMatch(brief(child, 'ask'), /open in the parent run: "(Can a book|How long)/, 'settled, so no longer listed');
  const adopted = handoff(run);
  assert.deepEqual(handed(run)[0], {
    decision: 'Yes', by: 'operator', question_id: choiceName(QUEUE), question: QUEUE, answer: 'Yes', ...PERSON, answered_in: { run: child.name, node: 'ask' },
  });
  assert.deepEqual([stateOf(run, QUEUE).way, stateOf(run, HELD).way, stateOf(run, REMOVE).state], ['way-1', 'way-2', 'unanswered']);
  assert.equal(readState(run).node_summaries.look.unmatched_answers, undefined);
  assert.doesNotMatch(adopted.text, /under another id/);
});

test('under a driver: the same words with a parent\'s way leave the request, and with another option stay in it', t => {
  const engine = suspendingEngine(t);
  const { run, child } = started(t, { driver: COCKPIT, engine });
  const via = { via: 'cockpit', actor: { kind: 'person', id: 'casey' } };
  finish(child, [
    { ...person(QUEUE, 'No', via), question_id: 'look-question-queue', chosen: ['n'] },
    { ...person(HELD, 'A month', via), question_id: 'look-question-held', chosen: ['three days'] },
  ]);
  handoff(run);
  assert.deepEqual(handed(run).map(each => [each.question, each.answer, each.via, each.answered_by, each.on_behalf_of]), [[QUEUE, 'No', 'cockpit', 'casey', 'robin']]);
  review(run);
  call(engine, ['gate-request', `--state=${run.state}`, '--node=approval']);
  assert.deepEqual(landedRequest(run, 'approval').choices.map(each => each.question), [REMOVE, HELD], 'the option id alone names no way');
});

test('the same words under another id with any other answer settle nothing: counted, with one note each', t => {
  for (const answer of ['Only on weekdays', 'Yes, and tell its reader', 'Yes: for a week', 'Yes (for a week — detail added by the document)', 'Yes or No']) {
    const { run, child } = started(t);
    finish(child, [{ ...person(QUEUE, answer), question_id: 'look-question-queue' }]);
    assert.ok(brief(child, 'ask').includes(`open in the parent run: "${QUEUE}"`), 'still listed');
    const adopted = handoff(run);
    assert.deepEqual(handed(run), [], answer);
    assert.equal(stateOf(run, QUEUE).state, 'unanswered');
    assert.deepEqual(readState(run).node_summaries.look.unmatched_answers, [{ choice: choiceName(QUEUE), question_id: 'look-question-queue' }]);
    assert.equal(adopted.text.split(noteOf(QUEUE, 'look-question-queue')).length, 2, adopted.text);
  }
});

test('an answer picked at a checkpoint under another name is read by its words too', () => {
  const ways = [{ id: 'way-1', way: 'Yes' }, { id: 'way-2', way: 'No' }];
  const doc = {
    workflow: { nodes: { settle: { kind: 'gate', status: 'completed', needs: [] } } },
    node_summaries: { settle: { decisions: [{ decision: `${QUEUE} No`, by: 'operator', choice: 'choice-earlier-words-11111111', question: QUEUE, way: 'way-2', answer: 'No', ...PERSON }] } },
  };
  const [found] = answersInWords(doc, [choiceName(QUEUE)], ways);
  assert.deepEqual([found.at, found.way], ['settle', ways[1]]);
  assert.deepEqual(answersInWords(doc, [choiceName(REMOVE)], ways), []);
});

test('similar words settle nothing and are not counted, whatever the answer', t => {
  const { run, child } = started(t);
  finish(child, [{ ...person('Can a lent book join the reading queue?', 'Yes'), question_id: 'look-question-queue' }]);
  const adopted = handoff(run);
  assert.deepEqual(handed(run), []);
  assert.equal(readState(run).node_summaries.look.unmatched_answers, undefined);
  assert.doesNotMatch(adopted.text, /under another id/);
});

test('a later answer in the same words with one of the parent\'s ways stands over one under the id; one that does not fit leaves it', t => {
  const at = hour => ({ at: `2026-01-05T${hour}:00:00Z` });
  const under = (question, answer, id, hour) => ({ ...person(question, answer, at(hour)), question_id: id });
  const { run, child } = started(t);
  finish(child, [
    person(QUEUE, 'Only on weekdays', at('10')), under(QUEUE, 'No', 'look-question-queue', '11'), under(QUEUE, 'Perhaps', 'look-question-again', '12'),
    person(REMOVE, 'Anyone', at('10')), under(REMOVE, 'Its owner', 'look-question-before', '09'), under(REMOVE, 'Its owner', 'look-question-same', '10'),
    under(HELD, 'Three days', 'look-question-one', '10'), under(HELD, 'As long as needed', 'look-question-two', '11'),
  ]);
  handoff(run);
  assert.deepEqual(handed(run).map(each => [each.question, each.answer, each.at]),
    [[QUEUE, 'No', at('11').at], [REMOVE, 'Anyone', at('10').at]], 'an earlier one, or one at the same moment, changes nothing');
  assert.deepEqual(readState(run).node_summaries.look.unmatched_answers, [{ choice: choiceName(HELD), question_id: 'look-question-two' }], 'with none under the id, the last one decides');
});

test('a choice the sub-run raised itself in the parent\'s words with other ways settles it only by one of the parent\'s ways', t => {
  const OWN = `Your choice: ${QUEUE} → Yes | No | Only for its owner`;
  const pick = way => ({ risks: [OWN], picks: [{ choice: choiceName(QUEUE), way, ...PERSON }] });
  const other = started(t);
  finish(other.child, [], pick('way-3'));
  const adopted = handoff(other.run);
  assert.deepEqual(handed(other.run), []);
  assert.equal(stateOf(other.run, QUEUE).state, 'unanswered');
  assert.deepEqual(readState(other.run).node_summaries.look.unmatched_answers, [{ choice: choiceName(QUEUE), question_id: choiceName(QUEUE) }]);
  const note = `note: the sub-run asked "${QUEUE}" in the same words as a choice of its own, with other ways, and the answer is not exactly one of the ways this run offers, so it does not settle ${choiceName(QUEUE)}, which stays as it was in this run`;
  assert.equal(adopted.text.split(note).length, 2, adopted.text);

  const fitting = started(t);
  finish(fitting.child, [], pick('way-2'));
  handoff(fitting.run);
  assert.deepEqual(handed(fitting.run).map(each => each.answer), ['No']);

  const asked = started(t);
  finish(asked.child, [person(QUEUE, 'Only on weekdays')], { risks: [OWN] });
  handoff(asked.run);
  assert.deepEqual(handed(asked.run), [], 'own words to it, asked by a step, neither');
});

test('a choice the sub-run marks with the parent\'s ways, in any order, takes any answer', t => {
  const { run, child } = started(t);
  finish(child, [person(QUEUE, 'Only on weekdays')], { risks: [`Your choice: ${QUEUE} → No | Yes — it waits`] });
  handoff(run);
  assert.deepEqual(handed(run).map(each => each.answer), ['Only on weekdays']);
});

test('a question reworded under the name settles the choice in the parent\'s words, and no second choice by its own', t => {
  const { run, child } = started(t);
  finish(child, [{ ...person(QUEUE, 'Yes'), question: REMOVE }]);
  handoff(run);
  assert.equal(handed(run)[0].question, QUEUE);
  assert.equal(stateOf(run, REMOVE).state, 'unanswered');
});

test('the separate W4 write records what the verb records, and neither run twice changes anything', t => {
  const byVerb = started(t);
  const byWrite = started(t);
  for (const { child } of [byVerb, byWrite]) finish(child, [person(QUEUE, 'Yes'), { ...person(HELD, 'A month'), question_id: 'look-question' }]);
  handoff(byVerb.run);
  const { run, child } = byWrite;
  const adoption = { nodes: { look: { status: 'completed', values: { task_path: child.path, run_id: child.name } } }, node_summaries: { look: { summary: `Sub-run ${child.name} completed.` } } };
  send(run, adoption);
  const summary = of => readState(of).node_summaries.look;
  assert.deepEqual(summary(run), summary(byVerb.run));
  assert.equal(handed(run).length, 1);
  const before = summary(run);
  assert.doesNotMatch(send(run, adoption).text, /under another id/);
  handoff(byVerb.run);
  assert.deepEqual(summary(run), before);
  assert.deepEqual(summary(byVerb.run), before);
});

test('a failed or stopped sub-run hands over nothing, and a run adopted before stays as it is', t => {
  for (const status of ['failed', 'stopped']) {
    const { run, child } = started(t);
    finish(child, [person(QUEUE, 'Yes')], { status });
    handoff(run);
    assert.deepEqual(handed(run), [], status);
  }
  const { run, child } = started(t);
  finish(child, [person(QUEUE, 'Yes')]);
  edited(run, 'look: {kind: workflow, status: waiting', 'look: {kind: workflow, status: completed');
  send(run, { node_summaries: { look: { summary: 'Adopted by an older engine.' } } });
  handoff(run);
  assert.deepEqual(handed(run), []);
});

test('a patch cannot settle a choice on the sub-run\'s step, write the hand-over\'s keys or lose what it recorded', t => {
  const { run, child } = started(t);
  const sent = send(run, { node_summaries: {
    look: { unmatched_answers: [{ choice: choiceName(QUEUE) }], decisions: [person(QUEUE, 'No'), { decision: 'Read three shelves', by: 'run', rationale: 'enough' }] },
    intake: { decisions: [{ decision: 'Kept short', by: 'run', rationale: 'as asked', answered_in: { run: 'other', node: 'ask' } }] },
  } });
  assert.ok(sent.text.includes(`note: dropped node_summaries.look.decisions[0]: look runs a sub-run and asks nobody itself, so only the sub-run's hand-over records an answer to "${QUEUE}" there`), sent.text);
  assert.ok(sent.text.includes('note: ignored the supplied node_summaries.look.unmatched_answers; only a sub-run\'s hand-over records it, so no patch sets it'), sent.text);
  assert.ok(sent.text.includes('note: dropped the answered_in of node_summaries.intake.decisions[0]: only a sub-run\'s hand-over records it'), sent.text);
  assert.equal(stateOf(run, QUEUE).state, 'unanswered');
  assert.deepEqual(readState(run).node_summaries.look.decisions.map(each => each.decision), ['Read three shelves']);

  finish(child, [person(QUEUE, 'Yes')]);
  handoff(run);
  const [held] = handed(run);
  for (const decisions of [[], [person(QUEUE, 'No')], [held], null]) {
    send(run, { node_summaries: { look: { decisions } } });
    assert.deepEqual(handed(run), [held], JSON.stringify(decisions));
  }
});

test('a later revise of a step after the sub-run leaves its answers', t => {
  const { run, child } = started(t, { lines: [LINES[QUEUE]], notes: '# Notes\n' });
  finish(child, [person(QUEUE, 'Yes')]);
  handoff(run);
  review(run);
  const [held] = handed(run);
  call(ENGINE, ['gate-revise', `--state=${run.state}`, '--node=approval', '--option=redo-review'], { note: 'Say more.' });
  assert.deepEqual(handed(run), [held]);
});

test('an answer goes up through two runs, each by its own hand-over, though the middle one never held the choice', t => {
  const { run, child: middle } = started(t);
  // The verb starts no sub-run inside a sub-run, so the third run is linked by hand.
  const text = fs.readFileSync(middle.state, 'utf8');
  const lowest = { ...sibling(run, { type: 'answers-child', name: '2026-01-05-lowest' }), engine: ENGINE };
  fs.writeFileSync(lowest.state, text.replace(/ {2}parent: .*/, `  parent: {run: ${middle.path}, node: quiet}`).replace(/ {2}task_path: .*/, `  task_path: ${lowest.path}`));
  edited(middle, 'quiet: {kind: task, status: pending', 'quiet: {kind: workflow, status: pending');
  assert.ok(brief(lowest, 'ask').includes(`id: ${choiceName(QUEUE)}`), 'the lowest run is told too');
  finish(lowest, [person(QUEUE, 'Yes')]);
  send(middle, { nodes: { ask: { status: 'completed' } }, node_summaries: { ask: { summary: 'Asked.' } } });
  send(middle, { nodes: { quiet: { status: 'waiting', values: { task_path: lowest.path, run_id: lowest.name } } } });
  send(middle, { nodes: { quiet: { status: 'completed', values: { task_path: lowest.path, run_id: lowest.name } } } });
  send(middle, { nodes: { settle: { status: 'completed' } }, node_summaries: { settle: { decisions: [{ option: 'settle-it', ...PERSON }] } }, task: { status: 'completed' } });
  handoff(run);
  assert.deepEqual(handed(run).map(each => [each.answer, each.answered_in]), [['Yes', { run: lowest.name, node: 'ask' }]]);
});

test('briefs: the asking step alone is told, ways up to the sixth choice, and no more once answered under the id', t => {
  const many = Array.from({ length: 8 }, (_, index) => `Your choice: Which shelf takes box ${index + 1}? → Left — nearer | Right`);
  const { run, child } = started(t, { lines: many, notes: '# Notes\n' });
  const told = brief(child, 'ask').split('\n').filter(line => line.startsWith('open in the parent run: '));
  assert.equal(told.length, 8);
  assert.equal(told[5], `open in the parent run: "Which shelf takes box 6?" — ways: Left; Right — id: ${choiceName('Which shelf takes box 6?')}`);
  assert.equal(told[6], `open in the parent run: "Which shelf takes box 7?" — id: ${choiceName('Which shelf takes box 7?')}`);
  assert.equal(brief(child, 'ask').split('\n').filter(line => line === ASK_ONE).length, 1);
  assert.doesNotMatch(brief(run, 'review'), /open in the parent run/);

  send(child, { nodes: { ask: { status: 'running' } }, node_summaries: { ask: { decisions: [person('Which shelf takes box 1?', 'Left')] } } });
  assert.doesNotMatch(brief(child, 'ask'), /takes box 1\?/);
  send(child, { nodes: { ask: { status: 'completed' } }, node_summaries: { ask: { summary: 'Asked.' } } });
  assert.doesNotMatch(brief(child, 'quiet'), /open in the parent run/, 'a step with no question of its own');
  fs.renameSync(run.state, `${run.state}.away`);
  assert.doesNotMatch(brief(child, 'ask'), /open in the parent run/, 'a parent that cannot be read');
});

test('briefs: a run nobody can be asked in is told nothing; one with question sets is', t => {
  const silent = started(t, { driver: { kind: 'cockpit', cwd: '/work' } });
  assert.doesNotMatch(brief(silent.child, 'ask'), /open in the parent run/);
  const sets = started(t, { driver: COCKPIT });
  assert.match(brief(sets.child, 'ask'), /open in the parent run/);
});

// A step that declares two ids: the parent's name reads as neither.
const TWO_MARKED = `# Child workflow — node prose

## \`ask\`

Ask what the look needs.

**With question sets** (rework, \`scope\`): ask it as a set.

**With question sets** (rework, \`wording\`): ask it as a set.

## \`quiet\`

Write down what was found.
`;
const setOf = (ids, extra = {}) => ({ questions: ids.map(([id, question]) => ({ id, question, options: [{ id: 'yes', label: 'Yes (Recommended)' }, { id: 'no', label: 'No' }] })), ...extra });

test('a set that asks a parent\'s choice beside the step\'s own questions still offers a change, also in the follow-up', t => {
  const engine = suspendingEngine(t);
  const { run, child } = started(t, { driver: COCKPIT, engine, prose: TWO_MARKED });
  const file = path.join(child.dir, '.state-patch.json');
  const ask = set => {
    fs.writeFileSync(file, JSON.stringify(set));
    call(engine, ['gate-request', `--state=${child.state}`, '--node=ask', `--patch-file=${file}`]);
    return landedRequest(child, 'ask');
  };
  const answer = block => {
    const given = { ...block, answered_by: 'casey', at: PERSON.at, via: 'cockpit' };
    fs.writeFileSync(path.join(child.dir, 'gates/ask.request.yml'), Object.entries({ ...landedRequest(child, 'ask'), answer: given }).map(([key, value]) => `${key}: ${flow(value, key)}\n`).join(''));
    fs.writeFileSync(child.state, fs.readFileSync(child.state, 'utf8').replace(/^( {4}ask: \{.*?)status: suspended/m, '$1status: running').replace(/^( {2}gate_pending: ).*$/m, '$1null'));
    send(child, { node_summaries: { ask: { answer: given } } });
  };
  send(child, { nodes: { ask: { status: 'running' } } });
  const queue = [choiceName(QUEUE), QUEUE];
  const own = ['scope-limit', 'Which limit applies?'];

  assert.deepEqual(ask(setOf([own, queue])).rework, { kind: 'questions' });
  answer({ answers: { [queue[0]]: 'yes' }, rework: { note: 'Cover the evening too.' } });
  assert.deepEqual(ask(setOf([own, queue], { reopened: [queue[0]] })).rework, { kind: 'questions' }, 'the reopened choice, answered once, is still the parent\'s');
  answer({ answers: { [queue[0]]: 'no', [own[0]]: 'yes' } });

  send(child, { nodes: { ask: { status: 'completed' } }, node_summaries: { ask: { summary: 'Asked.' } } });
  send(child, { nodes: { quiet: { status: 'completed' } }, node_summaries: { quiet: { summary: 'Written.' } } });
  send(child, { nodes: { settle: { status: 'completed' } }, node_summaries: { settle: { decisions: [{ option: 'settle-it', ...PERSON }] } }, task: { status: 'completed' } });
  handoff(run);
  assert.deepEqual(handed(run).map(each => [each.question, each.answer]), [[QUEUE, 'No']], 'the last answer, and the change is no answer');
});

test('an id that is neither the step\'s nor a choice of the parent still takes the change away', t => {
  const engine = suspendingEngine(t);
  const { child } = started(t, { driver: COCKPIT, engine, prose: TWO_MARKED });
  send(child, { nodes: { ask: { status: 'running' } } });
  const file = path.join(child.dir, '.state-patch.json');
  const offered = ids => {
    fs.writeFileSync(file, JSON.stringify(setOf(ids)));
    const brief = JSON.parse(call(engine, ['gate-brief', `--state=${child.state}`, '--node=ask', `--patch-file=${file}`, '--request']).stdout);
    return brief.rework ?? null;
  };
  assert.deepEqual(offered([['scope-limit', 'Which limit applies?'], [choiceName(QUEUE), QUEUE]]), { kind: 'questions' });
  assert.equal(offered([['scope-limit', 'Which limit applies?'], ['other', 'Which other?']]), null);
  assert.equal(offered([[choiceName(QUEUE), QUEUE]]), null, 'a set of the parent\'s choices alone, as today');
});
