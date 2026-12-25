import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

import { ENGINE, ENGINE_DIR, FIXTURES, delegating, freeze, readState, run as runScript, scratch } from '../helpers.mjs';
import { choicesAt, runChoices } from '../../plugins/maister/skills/workflow-engine/scripts/lib/open-choices.mjs';
import { choiceName } from '../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs';

// A choice a step asked and a person answered inside the step is settled: the
// checkpoint after it lists no choice and recommends as the step did, and a
// document that still marks it is told once to say the answer instead. And
// every checkpoint of every built-in whose steps declare a document tells a
// driver that document's opening and what it leaves out.

const WORKFLOWS = path.join(ENGINE_DIR, 'workflows');
const TONE = 'how should the welcome line sound to new contributors?';
const FORM = `Your choice: ${TONE} → Formal — "Welcome to the api service." | Casual — "Hi, glad you are here!"`;
const SECOND = 'Who may remove a book?';
const OPENING = 'You get a welcome line at the top of the README.';
const LEFT_OUT = 'Left out: any other wording.';

/** A document that opens as the rule asks, with `risks` as its open items and `decisions` as its key decisions. */
const documentOf = (risks = [], decisions = [], opening = OPENING) => ['# Welcome line', '', '## TL;DR', opening, LEFT_OUT, '',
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

// ---------------------------------------------------------------------------
// The opening a driver is told, at every checkpoint of every built-in.

const INPUTS = { development: 'task_description', migration: 'task_description', performance: 'task_description', 'product-design': 'task_description', research: 'question' };

/** The definition's declared documents, by step: `document_kinds` read from the file as written. */
function declaredDocuments(name) {
  const text = fs.readFileSync(path.join(WORKFLOWS, `${name}.yml`), 'utf8');
  const block = text.match(/^document_kinds:\n((?: {2}.*\n)+)/m);
  if (!block) return {};
  return Object.fromEntries(block[1].trim().split('\n').map(line => {
    const [, step, body] = line.trim().match(/^([\w-]+): \{(.*)\}$/);
    return [step, body.split(',').map(each => each.trim().split(': ')).filter(([, kind]) => kind === 'document').map(([key]) => key)];
  }));
}

/** A product design's scope and decision areas, which its checkpoints read before they ask. */
function scopeAndAreas(run) {
  put(run, 'outputs/delivery-scope.yml', fs.readFileSync(path.join(FIXTURES, 'runs/team-calendar-sharing/outputs/delivery-scope.yml'), 'utf8'));
  const markdown = documentOf([], [], 'You can pick a calm list or a bold board.');
  const option = (id, title) => ({ id, title, description: `${title}.`, pros: ['Clear'], cons: ['Less'], key_pro: 'Clear', key_con: 'Less' });
  put(run, 'analysis/alternatives.md', markdown);
  put(run, 'analysis/decision-areas.json', JSON.stringify({
    version: 1, source: { path: 'analysis/alternatives.md', sha256: createHash('sha256').update(markdown).digest('hex') },
    areas: [{ id: 'direction', area: 'Direction', question: 'Which whole direction should the screens take?', why: 'Every later rule follows from it.', directions: true, recommendation: null, alternatives: [option('calm', 'Calm list'), option('bold', 'Bold board')] }],
  }));
}

test('every checkpoint of every built-in whose steps declare a document tells a driver its opening and what it leaves out', t => {
  const told = [];
  const without = [];
  for (const [name, input] of Object.entries(INPUTS)) {
    const documents = declaredDocuments(name);
    for (const negated of [false, true]) {
      const run = scratch(t, { type: name });
      const graph = freeze(run, { definition: path.join(WORKFLOWS, `${name}.yml`), inputs: { [input]: 'Add a reading queue', ...(name === 'research' ? { findings_only: negated } : {}) } });
      if (name === 'product-design') scopeAndAreas(run);
      const values = Object.fromEntries(graph.nodes.filter(node => node.outputs?.values).map(node => [node.id,
        Object.fromEntries(Object.entries(node.outputs.values).map(([key, type]) => [key, type === 'bool' ? !negated : type.enum ? type.enum[0] : 'x']))]));
      for (const [index, node] of graph.nodes.entries()) {
        if (node.type !== 'gate' || node.id === 'planning-approval-publish') continue;
        // The steps since the checkpoint before, each document opening with words of its own.
        const since = graph.nodes.slice(0, index).findLastIndex(each => each.type === 'gate');
        const closers = graph.nodes.slice(since + 1, index).filter(each => each.type !== 'gate');
        // A checkpoint that follows another closes the last step before them both.
        if (closers.length === 0) closers.push(graph.nodes.slice(0, index).filter(each => each.type !== 'gate').at(-1));
        const declaredBy = step => (documents[step.id] ?? []).map(key => step.outputs?.artifacts?.[key]).filter(file => typeof file === 'string' && !file.includes('${') && file.endsWith('.md'));
        const openingOf = step => `You get the ${step.id.replace(/-/g, ' ')} in plain words.`;
        // A document already written, such as the one the decision areas are checked against, keeps its words.
        const opening = [];
        for (const step of closers) {
          for (const file of declaredBy(step)) {
            if (!fs.existsSync(path.join(run.dir, file))) put(run, file, documentOf([], [], openingOf(step)));
            opening.push(fs.readFileSync(path.join(run.dir, file), 'utf8').split('## TL;DR\n')[1]?.split('\n')[0]);
          }
        }
        const declared = closers.flatMap(declaredBy);
        upTo(run, node.id, { graph, values });
        const result = runScript(ENGINE, ['gate-brief', `--state=${run.state}`, `--node=${node.id}`, '--request']);
        // A checkpoint that passed by itself is asked of nobody; one the run's values skip is met in the other walk.
        if (/^gate-brief-already-answered: /.test(result.stderr)) continue;
        if (result.code !== 0) {
          assert.match(result.stderr, /^gate-guard-false: /, `${name} ${node.id}: ${result.stderr}`);
          lands(run, { nodes: { [node.id]: { status: 'skipped' } } });
          continue;
        }
        const key = `${name} ${node.id}`;
        if (told.includes(key) || without.includes(key)) continue;
        const sent = JSON.parse(result.stdout);
        if (declared.length === 0) {
          without.push(key);
          continue;
        }
        told.push(key);
        assert.ok(opening.includes(sent.opening), `${key}: ${sent.opening}`);
        assert.equal(sent.left_out, LEFT_OUT.replace('Left out: ', ''), `${key}: ${sent.left_out}`);
      }
    }
  }
  // A checkpoint whose last step declares no document is named here, so a new one is seen.
  assert.deepEqual(without.sort(), ['development docs-approval', 'development mockup-approval', 'development tdd-red-approval',
    'migration execution-approval', 'migration resolution-approval', 'performance implementation-approval'], `told: ${told.join(', ')}`);
  assert.ok(told.includes('development gap-approval'), told.join(', '));
});
