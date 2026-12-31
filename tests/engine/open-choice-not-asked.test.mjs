import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, delegating, freeze, readState, scratch, verb } from '../helpers.mjs';

// A line a step's document marks as the person's choice, with too few ways to
// ask it: the checkpoint that closes the step says that it was not asked and
// why. It is no question, no button and no record, and goes once the line is
// corrected, the choice is settled or a risk says it.

const QUESTION = 'How long is a held book kept?';
const SPEC = 'implementation/spec.md';
const GATE = 'specification-approval';
const ONE = `Your choice: ${QUESTION} → 7 days — the shelf is free again soon`;
const LINE = `Not asked: ${QUESTION} Only one option was given: 7 days.`;
const documentOf = risks => ['# Holds', '', '## TL;DR', 'A reader can hold a book.', '', '## Open Questions / Risks', ...risks.map(each => `- ${each}`), ''].join('\n');

function call(args, stdin) {
  const result = verb(args, stdin);
  assert.equal(result.code, 0, `${args.join(' ')}: ${result.stdout}${result.stderr}`);
  return result.stdout;
}
const lands = (run, patch) => call(['write-state', `--state=${run.state}`], delegating(patch, run));
const put = (run, text) => {
  fs.mkdirSync(path.join(run.dir, 'implementation'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, SPEC), text);
};
const brief = (run, ...flags) => call(['gate-brief', `--state=${run.state}`, `--node=${GATE}`, ...flags]);
const callOf = printed => JSON.parse(printed.slice(printed.indexOf('\n\n{') + 2)).questions[0];
const asked = (run, ...flags) => callOf(brief(run, '--ask', '--picker=rich', ...flags));
const requestOf = run => JSON.parse(brief(run, '--request'));

/** A development run at its specification checkpoint, `lines` in the specification's open questions and `summary` on the step. */
function specified(t, lines, summary = {}, { write = documentOf } = {}) {
  const run = scratch(t);
  const graph = freeze(run, { definition: path.join(ENGINE_DIR, 'workflows/development.yml'), inputs: { task_description: 'Hold a book' } });
  put(run, write(lines));
  const skipped = ['tdd-red', 'tdd-red-approval', 'ui-mockups', 'mockup-approval'];
  const nodes = {};
  const node_summaries = {};
  for (const node of graph.nodes.slice(0, graph.nodes.findIndex(each => each.id === GATE))) {
    if (skipped.includes(node.id)) {
      nodes[node.id] = { status: 'skipped' };
      continue;
    }
    nodes[node.id] = { status: 'completed', ...(node.id === 'gap-analysis' ? { values: { has_reproducible_defect: false, mockups_needed: false, risk_level: 'low' } } : {}) };
    node_summaries[node.id] = node.type === 'gate'
      ? { decisions: [{ option: Object.entries(node.options).find(([, each]) => (each.effect ?? each) === 'continue')[0] }] }
      : { summary: 'Done.', ...(node.id === 'specification' ? summary : {}) };
  }
  lands(run, { nodes, node_summaries });
  return run;
}

test('each kind of line is named with its reason, beside the same question, options and record as without it', t => {
  const cases = [
    [ONE, LINE],
    [`Your choice: ${QUESTION}`, `Not asked: ${QUESTION} No option was given.`],
    [`Your choice: ${QUESTION} → 7 days | More details`, `Not asked: ${QUESTION} One of its options was "More details", which the question itself offers.`],
    [`Your choice: ${QUESTION} → 7 days | Leaning: 7 days — the shelf is free`, LINE],
    [`**Your choice: How long is a held book kept**? → **7 days**`, LINE],
  ];
  for (const [line, shown] of cases) {
    const run = specified(t, [line]);
    const state = fs.readFileSync(run.state, 'utf8');
    const { question, options } = asked(run);
    assert.ok(question.split('\n').includes(shown), question);
    assert.ok(brief(run, '--ask', '--details').includes(`**Not asked**\n- ${shown.slice('Not asked: '.length)}`));
    assert.ok(asked(run, '--details').question.includes(shown.slice('Not asked: '.length)));
    assert.equal(fs.readFileSync(run.state, 'utf8'), state, 'nothing is recorded');
    put(run, documentOf([]));
    const without = asked(run);
    assert.deepEqual(options, without.options, 'no button, and the same recommendation');
    assert.equal(question.replace(`${shown}\n`, ''), without.question, 'corrected, the line is gone');
  }
});

test('a document with Windows line ends reads the same', t => {
  const run = specified(t, [ONE], {}, { write: lines => documentOf(lines).replace(/\n/g, '\r\n') });
  assert.ok(asked(run).question.includes(LINE));
});

test('under another heading only a line that asks a question is told, and a sentence is not', t => {
  const under = lines => `${documentOf([])}\n## What you are approving\n${lines.map(line => `- ${line}`).join('\n')}\n`;
  const run = specified(t, [ONE, '**Your choice:** nothing is left to choose.'], {}, { write: under });
  const { question } = asked(run);
  assert.ok(question.split('\n').includes(LINE), question);
  assert.doesNotMatch(brief(run, '--ask', '--details'), /nothing is left/i);
  const quiet = specified(t, ['**Your choice:** nothing is left to choose; the plan follows your answers.'], {}, { write: under });
  assert.doesNotMatch(brief(quiet, '--ask', '--picker=rich'), /Not asked|could not be asked/);
});

test('it is not said twice: a risk with the same question under any tag stands for it', t => {
  const risks = [
    { risk: `${QUESTION} Only 7 days was considered.`, tag: 'open' }, { risk: ONE, tag: 'open' }, `Your choice: ${QUESTION} → 7 days`,
    { risk: QUESTION, tag: 'followup' }, { risk: QUESTION, tag: 'tradeoff' },
  ];
  for (const risk of risks) {
    const run = specified(t, [ONE], { risks: [risk] });
    assert.doesNotMatch(brief(run, '--ask', '--picker=rich'), /Not asked|could not be asked/, JSON.stringify(risk));
    assert.ok(!requestOf(run).context.checkpoint.risks.open.some(each => /it was not asked/.test(each.change ?? '')), JSON.stringify(risk));
  }
});

test('it goes once a person answered the question or the choice is asked with its ways', t => {
  const answered = specified(t, [ONE], { decisions: [{ decision: '14 days', question: QUESTION, answer: '14 days', by: 'operator' }] });
  assert.doesNotMatch(asked(answered).question, /Not asked/);
  const proper = specified(t, [ONE], { risks: [{ risk: `Your choice: ${QUESTION} → 7 days | 14 days`, tag: 'open' }] });
  const { question, options } = asked(proper);
  assert.doesNotMatch(question, /Not asked|could not be asked/);
  assert.deepEqual(options.slice(0, 2).map(option => option.label), ['7 days', '14 days']);
  const byRun = specified(t, [ONE], { decisions: [{ decision: '7 days', question: QUESTION, by: 'run' }] });
  assert.ok(asked(byRun).question.includes(LINE), 'what the run settled by itself is no answer');
});

test('more than three are listed with a count of the rest, and a crowded question gives them up before a risk', t => {
  const lines = [1, 2, 3, 4].map(n => `Your choice: How long is hold ${n} kept? → ${n} days`);
  const run = specified(t, lines);
  assert.ok(asked(run).question.includes('Not asked: How long is hold 3 kept? Only one option was given: 3 days.\n(+1 more under More details)\n'), asked(run).question);
  assert.ok(brief(run, '--ask', '--details').includes('- How long is hold 4 kept? Only one option was given: 4 days.'));

  for (const [marked, count] of [[lines, '4 choices could not be asked, under More details.'], [[ONE], '1 choice could not be asked, under More details.']]) {
    const risks = [1, 2, 3].map(n => ({ risk: `Risk ${n}: ${'the desk may read an old due date '.repeat(15).trim()}${n === 1 ? ' and so on'.repeat(6) : ''}`.trim(), tag: 'open' }));
    const crowded = specified(t, marked, { risks });
    const { question } = asked(crowded);
    assert.ok(question.length <= 1800, String(question.length));
    for (const { risk } of risks) assert.ok(question.includes(risk), risk.slice(0, 7));
    assert.ok(question.split('\n').includes(count), question);
    const whole = asked(crowded, '--details').question;
    assert.ok(whole.length <= 1800, String(whole.length));
    assert.match(whole, /^The rest (?:of the brief )?is in .*Not asked/m);
    for (const { risk } of risks) assert.ok(whole.includes(risk), risk.slice(0, 7));
  }
});

test('in a question three risks fill, even the count gives way, and the full brief still names it', t => {
  const risks = [1, 2, 3].map(n => ({ risk: `Risk ${n}: ${'the desk may read an old due date '.repeat(16)}`.trim().slice(0, 552), tag: 'open' }));
  const run = specified(t, [ONE], { risks });
  const { question } = asked(run);
  assert.ok(question.length <= 1800, String(question.length));
  for (const { risk } of risks) assert.ok(question.includes(risk), risk.slice(0, 7));
  assert.doesNotMatch(question, /ot asked|not be asked/);
  assert.match(asked(run, '--details').question, /^The rest is in briefs\/specification-approval\.md: Open risks, Not asked and more\.$/m);
});

test('a checkpoint that first asks another choice says how many could not be asked', t => {
  const run = specified(t, [ONE, 'Your choice: Who may hold a book? → Anyone | Its owner']);
  const { question, options } = asked(run);
  assert.equal(options[0].label, 'Anyone');
  assert.ok(question.split('\n').includes('1 choice could not be asked, under More details.'), question);
});

test('a driver gets it as a plain open point, with no name, no ways and no mark of a choice gone past', t => {
  const run = specified(t, [ONE, 'Your choice: Who is told?', 'Your choice: Where is it kept? → The shelf | Unanswered']);
  const request = requestOf(run);
  assert.deepEqual(request.context.checkpoint.risks.open, [
    { risk: QUESTION, change: 'it was not asked: only one option was given: 7 days', node: 'specification' },
    { risk: 'Who is told?', change: 'it was not asked: no option was given', node: 'specification' },
    { risk: 'Where is it kept?', change: 'it was not asked: one of its options was "Unanswered", which the question itself offers', node: 'specification' },
  ]);
  assert.ok(!Object.hasOwn(request, 'choices'));
  assert.ok(!Object.hasOwn(request.context.checkpoint, 'unasked'));
  assert.equal(request.context.checkpoint.recommended.option, 'continue-to-planning');
});

test('only the checkpoint that closes the step says it', t => {
  const run = specified(t, [ONE]);
  const { nodes } = readState(run).workflow;
  assert.equal(nodes[GATE].status, 'pending');
  lands(run, { nodes: { [GATE]: { status: 'completed' }, planning: { status: 'completed' } }, node_summaries: { [GATE]: { decisions: [{ option: 'continue-to-planning' }] }, planning: { summary: 'Planned.' } } });
  assert.doesNotMatch(call(['gate-brief', `--state=${run.state}`, '--node=planning-approval', '--ask', '--picker=rich']), /Not asked|could not be asked/);
});

test('a long summary gives up its later sentences for the count of what could not be asked', t => {
  const summary = Array.from({ length: 22 }, (_, n) => `Sentence ${n + 1} of the summary says what the specification settles for the desk.`).join(' ');
  const { question } = asked(specified(t, [ONE], { headline: 'The specification is ready.', summary }));
  assert.ok(question.length <= 1800, String(question.length));
  assert.ok(question.split('\n').includes('1 choice could not be asked, under More details.'), question);
  assert.match(question, /^Found: Sentence 1 of the summary /m);
});
