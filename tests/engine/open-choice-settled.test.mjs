import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE, ENGINE_DIR, delegating, freeze, readState, run as runScript, scratch } from '../helpers.mjs';
import { choicesAt, runChoices } from '../../plugins/maister/skills/workflow-engine/scripts/lib/open-choices.mjs';
import { choiceName } from '../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs';

// A choice a step asked and a person answered inside the step is settled: the
// checkpoint after it lists no choice and recommends as the step did, and a
// document that still marks it is told once to say the answer instead.

const WORKFLOWS = path.join(ENGINE_DIR, 'workflows');
const TONE = 'how should the welcome line sound to new contributors?';
const FORM = `Your choice: ${TONE} → Formal — "Welcome to the api service." | Casual — "Hi, glad you are here!"`;
const SECOND = 'Who may remove a book?';
const OPENING = 'You get a welcome line at the top of the README.';
const LEFT_OUT = 'Left out: any other wording.';

/** A document that opens as the rule asks, with `risks` as its open items and `decisions` as its key decisions. */
const documentOf = (risks = [], decisions = []) => ['# Welcome line', '', '## TL;DR', OPENING, LEFT_OUT, '',
  ...(decisions.length ? ['## Key Decisions', ...decisions.map(each => `- ${each}`), ''] : []),
  ...(risks.length ? ['## Open Questions / Risks', ...risks.map(each => `- ${each}`), ''] : [])].join('\n');

function put(run, file, text) {
  fs.mkdirSync(path.dirname(path.join(run.dir, file)), { recursive: true });
  fs.writeFileSync(path.join(run.dir, file), text);
}

function call(args, stdin) {
  const result = runScript(ENGINE, args, stdin);
  assert.equal(result.code, 0, `${args.join(' ')}: ${result.stdout}${result.stderr}`);
  return result.stdout;
}

const lands = (run, patch) => call(['write-state', `--state=${run.state}`, '--next'], delegating(patch, run));
const request = (run, gate) => JSON.parse(call(['gate-brief', `--state=${run.state}`, `--node=${gate}`, '--request']));

/** Every step before `stop` ended, `summaries` by step, `values` by step, the gates answered with their first continue. */
function upTo(run, stop, { graph, values = {}, summaries = {}, skipped = [] }) {
  const recorded = readState(run).workflow.nodes;
  const nodes = {};
  const node_summaries = {};
  for (const node of graph.nodes.slice(0, graph.nodes.findIndex(each => each.id === stop))) {
    if (['completed', 'skipped'].includes(recorded[node.id].status)) continue;
    if (skipped.includes(node.id)) {
      nodes[node.id] = { status: 'skipped' };
      continue;
    }
    nodes[node.id] = { status: 'completed', ...(values[node.id] ? { values: values[node.id] } : {}) };
    if (node.type === 'gate') {
      const [option, { marks } = {}] = Object.entries(node.options).filter(([, each]) => (each.effect ?? each) === 'continue')[0];
      node_summaries[node.id] = { decisions: [{ option, ...(marks ? { mark: { version: null, direction: 'calm' } } : {}) }] };
    } else node_summaries[node.id] = { summary: 'Done.', ...summaries[node.id] };
  }
  return lands(run, { nodes, node_summaries });
}

const GAP_VALUES = { has_reproducible_defect: false, mockups_needed: false, risk_level: 'low' };

/** A development run whose codebase analysis marks the tone in both its documents, and whose gap analysis, which marks it too, records `answer`. */
function answeredInStep(t, answer) {
  const run = scratch(t);
  const graph = freeze(run, { definition: path.join(WORKFLOWS, 'development.yml'), inputs: { task_description: 'Add a welcome line' } });
  put(run, 'analysis/codebase-analysis.md', documentOf([FORM]));
  put(run, 'analysis/clarifications.md', documentOf([`${FORM} (asked at the scope decisions, next step)`]));
  upTo(run, 'gap-analysis', { graph });
  assert.deepEqual(runChoices(readState(run)).map(each => [each.question, each.state]), [[TONE, 'unanswered']], 'the analysis left the tone open');
  put(run, 'analysis/gap-analysis.md', documentOf([FORM]));
  const printed = lands(run, {
    nodes: { 'gap-analysis': { status: 'completed', values: GAP_VALUES } },
    node_summaries: { 'gap-analysis': { summary: 'One line is missing.', decisions: [answer], recommends: { option: 'continue-past-analysis', reason: 'The tone is answered.' } } },
  });
  return { run, graph, printed };
}

function settledAtTheGap({ run, printed }) {
  const state = readState(run);
  assert.deepEqual(runChoices(state).map(each => [each.question, each.state, each.answer]), [[TONE, 'answered', 'Formal']]);
  assert.deepEqual(choicesAt(state, 'gap-approval'), []);
  const sent = request(run, 'gap-approval');
  assert.ok(!Object.hasOwn(sent, 'choices'), JSON.stringify(sent.choices));
  assert.deepEqual(sent.options.filter(option => option.recommended).map(option => option.id), ['continue-past-analysis']);
  // The documents that still mark it are told once to say the answer.
  const corrections = printed.split('\n').filter(line => line.startsWith('correct: '));
  assert.equal(corrections.length, 1, printed);
  for (const file of ['analysis/codebase-analysis.md', 'analysis/clarifications.md', 'analysis/gap-analysis.md']) assert.ok(corrections[0].includes(file), corrections[0]);
  assert.equal(printed.split('\n').filter(line => line.startsWith('warning: document-opening: analysis/gap-analysis.md: it still calls')).length, 1, printed);
  return sent;
}

test('a choice the gap analysis asked in its own words, under its own name, stays open though the answer names one of its ways, and the checkpoint asks it', t => {
  const answer = {
    decision: 'Formal: "Welcome to the api service."', by: 'operator', question_id: 'tone',
    question: 'How should the welcome line at the top of the api README sound to new contributors?',
    answer: 'Formal: "Welcome to the api service."', chosen: ['formal'], recommended: null, as_recommended: null,
  };
  const { run } = answeredInStep(t, answer);
  const state = readState(run);
  assert.deepEqual(runChoices(state).map(each => [each.question, each.state]), [[TONE, 'unanswered']]);
  assert.deepEqual(request(run, 'gap-approval').choices.map(each => each.question), [TONE]);
  assert.deepEqual(state.node_summaries['gap-analysis'].decisions.map(each => each.question_id), ['tone'], 'the answer is recorded once, as it was asked');
});

test('an answer that opens with a way and asks for more is kept whole, names the way, and its words are handed to the step', t => {
  const said = 'Formal, and say in one sentence who reads it';
  const { run, printed } = answeredInStep(t, { decision: said, by: 'operator', question_id: choiceName(TONE), question: TONE, answer: said });
  const [choice] = runChoices(readState(run));
  assert.deepEqual([choice.state, choice.answer, choice.way], ['answered', said, 'way-1']);
  const lines = printed.split('\n');
  assert.ok(lines.includes(`chosen: ${TONE} ${said}`), printed);
  const correct = lines.find(line => line.startsWith('correct: '));
  assert.ok(correct.includes(`add "${TONE} <their choice> — chosen by a person" to Key Decisions, where <their choice> is only the part of "${said}" that answers the question`), correct);
  assert.ok(!correct.includes(`${said} — chosen`), 'the request beside the choice is not written down as chosen');
  assert.ok(lines.includes(`words: the person said "${said}". If these words ask for anything beyond the choice, do it, or tell the person in one plain sentence what you are not doing; such a request is no part of what was chosen, so leave it out of Key Decisions`), printed);
  assert.ok(call(['prior-context', `--state=${run.state}`]).includes(`answered: ${said}`), 'a later step reads it whole');
  assert.ok(JSON.stringify(request(run, 'gap-approval').context.checkpoint).includes(said), 'and so does the checkpoint');
});

test('an answer that is a way with its mark or its own description still reads as that way, and hands over no words', t => {
  for (const said of ['Formal', 'formal.', 'Formal (Recommended)', 'Formal — "Welcome to the api service."', 'Formal: "Welcome to the api service."']) {
    const { run, printed } = answeredInStep(t, { decision: said, by: 'operator', question_id: choiceName(TONE), question: TONE, answer: said });
    assert.equal(runChoices(readState(run))[0].answer, 'Formal', said);
    assert.doesNotMatch(printed, /^words: /m, said);
  }
});

test('a very long answer with a detail keeps the detail and the risk in a question within the limit', t => {
  const said = `Formal, and ${'say who reads it, where and when, '.repeat(50)}in one place (7 days, as the document recommends)`;
  const { run } = answeredInStep(t, { decision: 'Formal', by: 'operator', question_id: choiceName(TONE), question: TONE, answer: said });
  lands(run, { node_summaries: { 'gap-analysis': { risks: [{ risk: 'The guide has no owner.', tag: 'open' }] } } });
  assert.equal(runChoices(readState(run))[0].answer, said);
  for (const flags of [[], ['--details']]) {
    const text = call(['gate-brief', `--state=${run.state}`, '--node=gap-approval', '--ask', '--picker=rich', ...flags]);
    const { question } = JSON.parse(text.slice(text.indexOf('\n\n{') + 2)).questions[0];
    assert.ok(question.length <= 1800, `${question.length}`);
    if (!flags.length) assert.ok(question.includes('(7 days, as the document recommends)') && question.includes('The guide has no owner.'), question);
  }
});

test('a choice asked under its own name settles it the same way, and once the documents say the answer nothing is owed', t => {
  const name = choiceName(TONE);
  const steps = answeredInStep(t, { decision: 'Formal', by: 'operator', question_id: name, question: TONE, answer: 'Formal' });
  settledAtTheGap(steps);
  for (const file of ['analysis/codebase-analysis.md', 'analysis/clarifications.md', 'analysis/gap-analysis.md']) put(steps.run, file, documentOf([], [`${TONE} Formal — your answer`]));
  assert.ok(!Object.hasOwn(JSON.parse(call(['resume-check', `--state=${steps.run.state}`])), 'choices_owed'));
});

test('an answer that names one way settles nothing at a step that neither holds nor marks the choice, and an answer naming two ways settles nothing', t => {
  const run = scratch(t);
  const graph = freeze(run, { definition: path.join(WORKFLOWS, 'development.yml'), inputs: { task_description: 'Add a welcome line' } });
  put(run, 'analysis/codebase-analysis.md', documentOf([FORM]));
  upTo(run, 'gap-analysis', { graph });
  put(run, 'analysis/gap-analysis.md', documentOf());
  lands(run, {
    nodes: { 'gap-analysis': { status: 'completed', values: GAP_VALUES } },
    node_summaries: { 'gap-analysis': { summary: 'One line is missing.', decisions: [{ decision: 'Formal', by: 'operator', question_id: 'register', question: 'Which register do the docs use?', answer: 'Formal' }] } },
  });
  assert.deepEqual(runChoices(readState(run)).map(each => each.state), ['unanswered']);

  const again = scratch(t);
  const graphAgain = freeze(again, { definition: path.join(WORKFLOWS, 'development.yml'), inputs: { task_description: 'Add a welcome line' } });
  put(again, 'analysis/codebase-analysis.md', documentOf([FORM]));
  upTo(again, 'gap-analysis', { graph: graphAgain });
  put(again, 'analysis/gap-analysis.md', documentOf([FORM]));
  lands(again, {
    nodes: { 'gap-analysis': { status: 'completed', values: GAP_VALUES } },
    node_summaries: { 'gap-analysis': { summary: 'One line is missing.', decisions: [{ decision: 'Formal or casual', by: 'operator', question_id: 'tone', question: 'Which tone?', answer: 'Formal or casual', chosen: ['formal', 'casual'] }] } },
  });
  assert.deepEqual(runChoices(readState(again)).map(each => each.state), ['unanswered']);
  assert.equal(choicesAt(readState(again), 'gap-approval').length, 1);
});

test('one choice in two documents in the same words is asked once; two questions that only offer the same ways stay two choices', t => {
  const run = scratch(t);
  const graph = freeze(run, { definition: path.join(WORKFLOWS, 'development.yml'), inputs: { task_description: 'Add a reading queue' } });
  const remove = `Your choice: ${SECOND} → Its owner | Anyone`;
  const edit = 'Your choice: Who may edit a book? → Its owner | Anyone';
  put(run, 'analysis/codebase-analysis.md', documentOf([remove]));
  put(run, 'analysis/clarifications.md', documentOf([remove.replace('Who may', '**Who** may')]));
  put(run, 'analysis/gap-analysis.md', documentOf([remove, edit]));
  upTo(run, 'gap-approval', { graph, values: { 'gap-analysis': GAP_VALUES } });
  const sent = request(run, 'gap-approval');
  assert.deepEqual(sent.choices.map(each => [each.question, each.node]), [[SECOND, 'codebase-analysis'], ['Who may edit a book?', 'gap-analysis']]);
});
