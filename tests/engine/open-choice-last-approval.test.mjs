import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, FIXTURES, delegating, freeze, readState, scratch, verb } from '../helpers.mjs';
import { runChoices } from '../../plugins/maister/skills/workflow-engine/scripts/lib/open-choices.mjs';
import { CHECKPOINT_OPEN_RISK } from '../../plugins/maister/skills/workflow-engine/scripts/lib/interface-shapes.mjs';

// The product choices a person went past without choosing, at the run's last
// approval: named in its question with the count that is right then, listed
// with their ways under More details, and told to a driver as notes. No
// earlier checkpoint names them.

const WORKFLOWS = path.join(ENGINE_DIR, 'workflows');
const LINK = 'Which text carries the renewal link?';
const LASTS = 'How long does the link work?';
const WHO = 'Who can use the link?';
const markOf = (question, ways) => ({ risk: `Your choice: ${question} → ${ways}`, tag: 'open' });
const THREE = [markOf(LINK, 'The late text | A new text before the due date'), markOf(LASTS, 'Two days | A week'), markOf(WHO, 'Only the reader | Anyone holding the text')];
const HEADING = 'choices still open, because you went on without choosing:';

function call(args, stdin) {
  const result = verb(args, stdin);
  assert.equal(result.code, 0, `${args.join(' ')}: ${result.stdout}${result.stderr}`);
  return result.stdout;
}
const lands = (run, patch) => call(['write-state', `--state=${run.state}`], delegating(patch, run));

/** A run of the built-in `name` frozen, and `to(gate)`, which ends every step before `gate`; each gate on the way takes its first continue. */
function started(t, name, { inputs = {}, values = {}, skipped = [], summaries = {} } = {}) {
  const run = scratch(t, { type: name });
  const graph = freeze(run, { definition: path.join(WORKFLOWS, `${name}.yml`), inputs: { ...(name === 'research' ? { research_question: 'How?' } : { task_description: 'Renew from a text' }), ...inputs } });
  const to = (gate, answers = {}) => {
    const recorded = readState(run).workflow.nodes;
    const nodes = {};
    const node_summaries = {};
    for (const node of graph.nodes.slice(0, graph.nodes.findIndex(each => each.id === gate))) {
      if (['completed', 'skipped'].includes(recorded[node.id].status)) continue;
      if (skipped.includes(node.id)) {
        nodes[node.id] = { status: 'skipped' };
        continue;
      }
      nodes[node.id] = { status: 'completed', ...(values[node.id] ? { values: values[node.id] } : {}) };
      const [option, { marks } = {}] = Object.entries(node.options ?? {}).find(([, each]) => (each.effect ?? each) === 'continue') ?? [];
      node_summaries[node.id] = node.type === 'gate'
        ? { decisions: [{ option: answers[node.id] ?? option, ...(marks ? { mark: { version: null, direction: 'calm' } } : {}) }] } : { summary: 'Done.', ...summaries[node.id] };
    }
    if (Object.keys(nodes).length) lands(run, { nodes, node_summaries });
    return gate;
  };
  return { ...run, graph, to };
}

const asked = (run, gate, ...flags) => {
  const printed = call(['gate-brief', `--state=${run.state}`, `--node=${gate}`, '--ask', '--picker=rich', ...flags]);
  return JSON.parse(printed.slice(printed.indexOf('\n\n{') + 2)).questions[0].question;
};
const details = (run, gate) => call(['gate-brief', `--state=${run.state}`, `--node=${gate}`, '--ask', '--details']);
const requestOf = (run, gate) => JSON.parse(call(['gate-brief', `--state=${run.state}`, `--node=${gate}`, '--request']));
const checkpointIn = (run, gate) => JSON.parse(call(['gate-brief', `--state=${run.state}`, `--node=${gate}`, '--checkpoint']));

/** A product design that asks nothing about screens, its three rules marked by the problem step and gone past at `problem-approval`. */
const design = (t, extra = {}) => withScope(started(t, 'product-design', {
  skipped: ['sketches', 'direction-approval', 'alternatives', 'specification', 'screens'], values: { intake: { draws: false, first_look: 'few' } }, summaries: { problem: { risks: THREE }, ...extra.summaries }, ...extra.start,
}));

function withScope(run) {
  fs.mkdirSync(path.join(run.dir, 'outputs'), { recursive: true });
  fs.copyFileSync(path.join(FIXTURES, 'runs/team-calendar-sharing/outputs/delivery-scope.yml'), path.join(run.dir, 'outputs/delivery-scope.yml'));
  return run;
}

const namesNone = text => ![LINK, LASTS, WHO].some(question => text.includes(question));

test('a product design: the approval of the brief names the three choices gone past, and More details holds their ways', t => {
  const run = design(t);
  const gate = run.to('brief-approval');
  assert.deepEqual(runChoices(readState(run)).map(choice => choice.state), ['left-open', 'left-open', 'left-open']);
  const question = asked(run, gate);
  assert.ok(question.includes(`\n3 ${HEADING}\n- ${LINK}\n- ${LASTS}\n- ${WHO}\n`), question);
  assert.doesNotMatch(question, /Open risks/);
  assert.ok(details(run, gate).includes([
    '**Choices still open: you went on without choosing**',
    `- ${LINK} → The late text | A new text before the due date (left open at "Approve the problem")`,
    `- ${LASTS} → Two days | A week (left open at "Approve the problem")`,
    `- ${WHO} → Only the reader | Anyone holding the text (left open at "Approve the problem")`,
  ].join('\n')), details(run, gate));
});

test('the count is of what is open at that moment: a choice answered since is not in it, and with none left nothing is said', t => {
  const run = design(t, { summaries: { brief: { decisions: [{ decision: 'A week', question: LASTS, answer: 'A week', by: 'operator' }] } } });
  const gate = run.to('brief-approval');
  const question = asked(run, gate);
  assert.ok(question.includes(`2 ${HEADING}\n- ${LINK}\n- ${WHO}\n`), question);

  const answered = design(t, { summaries: { brief: { decisions: [LINK, LASTS, WHO].map(each => ({ decision: 'Yes', question: each, answer: 'Yes', by: 'operator' })) } } });
  answered.to('brief-approval');
  assert.ok(!asked(answered, 'brief-approval').includes('till open'));
  assert.ok(!details(answered, 'brief-approval').includes('till open'));
});

test('an earlier checkpoint names none of them, in a terminal or to a driver', t => {
  const run = started(t, 'migration', { summaries: { 'current-state-analysis': { risks: THREE } } });
  const [first, ...later] = run.graph.nodes.filter(node => node.type === 'gate').map(node => node.id);
  assert.equal(first, 'gap-approval');
  for (const gate of later.filter(id => !['verification-approval', 'resolution-approval'].includes(id))) {
    run.to(gate);
    assert.equal(runChoices(readState(run)).filter(choice => choice.state === 'left-open').length, 3);
    assert.ok(namesNone(asked(run, gate)) && !details(run, gate).includes('till open'), gate);
    assert.deepEqual(requestOf(run, gate).context.checkpoint.risks.open, [], gate);
  }
});

const namesAll = text => [LINK, LASTS, WHO].every(question => text.includes(question));
const later = gate => ({ summaries: { [gate]: { risks: THREE } } });

test('development: the approval of the verification names them when it can be the last, and a browser or documentation approval when it is asked', t => {
  const values = { 'gap-analysis': { has_reproducible_defect: false, mockups_needed: false, risk_level: 'low' }, verification: { issues_to_resolve: false } };
  const plain = ['tdd-red', 'tdd-red-approval', 'ui-mockups', 'mockup-approval', 'planning-approval-publish', 'tdd-green'];
  const run = started(t, 'development', { ...later('gap-analysis'), values: { ...values, 'verification-options': { user_docs_enabled: false } }, skipped: plain });
  for (const gate of ['planning-approval', 'implementation-approval']) assert.ok(namesNone(asked(run, run.to(gate))), gate);
  assert.ok(namesAll(asked(run, run.to('verification-approval'))), 'going on without browser checks ends the approvals');
  const browser = run.to('e2e-approval', { 'verification-approval': 'continue-to-browser-checks' });
  assert.ok(namesAll(asked(run, browser)), 'nothing asks after the browser checks');

  const documented = started(t, 'development', { ...later('gap-analysis'), values: { ...values, 'verification-options': { user_docs_enabled: true } }, skipped: [...plain, 'e2e-verification', 'e2e-approval'] });
  assert.ok(namesNone(asked(documented, documented.to('verification-approval'))), 'the documentation is still to be approved');
  assert.ok(namesAll(asked(documented, documented.to('docs-approval'))));
});

test('migration, performance and research: the approval nothing asks after names them', t => {
  const migration = started(t, 'migration', { ...later('current-state-analysis'), values: { verification: { issues_to_resolve: false } } });
  assert.ok(namesAll(asked(migration, migration.to('verification-approval'))));

  const performance = started(t, 'performance', later('bottleneck-analysis'));
  assert.ok(namesNone(asked(performance, performance.to('implementation-approval'))));
  assert.ok(namesAll(asked(performance, performance.to('verification-approval'))));

  const research = started(t, 'research', {
    inputs: { question: 'How?' }, summaries: { 'research-foundation': { risks: THREE } }, skipped: ['findings-approval', 'solution-generation', 'solution-convergence', 'convergence-approval'],
  });
  assert.ok(namesAll(asked(research, research.to('design-approval', { 'foundation-approval': 'continue-to-design' }))));
});

test('a driver gets each as a note with left_open, the choice by name and no ways, and may record the request', t => {
  const run = design(t);
  const gate = run.to('brief-approval');
  const request = requestOf(run, gate);
  const [first, ...rest] = request.context.checkpoint.risks.open;
  assert.deepEqual(first, { risk: LINK, change: 'you went on without choosing at "Approve the problem"', node: 'problem', choice: runChoices(readState(run))[0].choice, left_open: true });
  assert.deepEqual(rest.map(note => [note.risk, note.left_open, Object.hasOwn(note, 'ways')]), [[LASTS, true, false], [WHO, true, false]]);
  assert.deepEqual(Object.keys(first).filter(key => !Object.hasOwn(CHECKPOINT_OPEN_RISK, key)), []);
  assert.ok(!Object.hasOwn(request, 'choices'), 'nothing is asked');
  assert.ok(!Object.hasOwn(request.context.checkpoint, 'passed'));
  assert.deepEqual(request.options.filter(option => option.recommended).map(option => option.id), ['approve-brief'], 'what is recommended does not change');
  assert.equal(request.context.checkpoint.recommended.reason, 'nothing open blocks going on');
  assert.deepEqual(checkpointIn(run, gate).risks.open, request.context.checkpoint.risks.open);
});

test('a crowded question gives them up down to their count before an open risk, and the details question says where they are', t => {
  const crowded = words => {
    const risks = [1, 2, 3].map(n => ({ risk: `Risk ${n}: ${'the desk may read an old due date '.repeat(words)}`.trim(), tag: 'open' }));
    const run = design(t, { summaries: { brief: { headline: 'The brief is ready.', risks } } });
    return { run, risks, gate: run.to('brief-approval') };
  };
  const roomy = crowded(8);
  assert.ok(namesAll(asked(roomy.run, roomy.gate)));

  const { run, risks, gate } = crowded(15);
  const question = asked(run, gate);
  assert.ok(question.length <= 1800, String(question.length));
  for (const { risk } of risks) assert.ok(question.includes(risk), risk.slice(0, 7));
  assert.ok(question.includes('\n3 choices you went past are still open, under More details.\n'), question);
  // The full brief as a question: never past the limit, no risk shorter than before, and the file named for what it left out.
  for (const each of [crowded(12), crowded(13), crowded(14), { run, risks, gate }]) {
    const whole = asked(each.run, gate, '--details');
    assert.ok(whole.length <= 1800, String(whole.length));
    for (const { risk } of each.risks) assert.ok(whole.includes(risk), risk.slice(0, 7));
    assert.match(whole, /^The rest (?:of the brief )?is in .*Choices still open/m);
    assert.doesNotMatch(whole, /under More details/);
    assert.ok(namesAll(fs.readFileSync(path.join(each.run.dir, 'briefs', `${gate}.md`), 'utf8')));
  }
});

test('more than three are listed with a count of the rest, and one is worded as one', t => {
  const five = [...THREE, markOf('Is a second renewal possible?', 'Yes | No'), markOf('Does the desk see it?', 'Yes | No')];
  const many = design(t, { summaries: { problem: { risks: five } } });
  const question = asked(many, many.to('brief-approval'));
  assert.ok(question.includes(`5 ${HEADING}\n- ${LINK}\n- ${LASTS}\n- ${WHO}\n(+2 more under More details)\n`), question);
  assert.ok(details(many, 'brief-approval').includes('- Does the desk see it? → Yes | No (left open at "Approve the problem")'));
});

test('a last approval that first asks another choice says how many were gone past', t => {
  const run = design(t, { summaries: { brief: { risks: [markOf('Is a second renewal possible?', 'Yes | No')] } } });
  const question = asked(run, run.to('brief-approval'));
  assert.ok(question.includes('Is a second renewal possible?') && question.includes('\n3 choices you went past are still open, under More details.\n'), question);
  assert.ok(namesNone(question));
});

test('a long summary gives up its later sentences for the count, in the question and under More details', t => {
  const sentences = count => Array.from({ length: count }, (_, n) => `Sentence ${n + 1} of the summary says what the brief settles for the reader and the desk.`).join(' ');
  const risks = [1, 2, 3].map(n => ({ risk: `Risk ${n}: ${'the desk may read an old due date '.repeat(5)}`.trim(), tag: 'open' }));
  for (const count of [16, 19, 22, 30]) {
    const run = design(t, { summaries: { brief: { headline: 'The brief is ready.', summary: sentences(count), risks } } });
    const question = asked(run, run.to('brief-approval'));
    assert.ok(question.length <= 1800, String(question.length));
    assert.ok(question.split('\n').includes('3 choices you went past are still open, under More details.'), question);
    assert.match(question, /^Found: Sentence 1 of the summary /m);
    const whole = asked(run, 'brief-approval', '--details');
    assert.ok(whole.length <= 1800, String(whole.length));
    assert.match(whole, /^3 choices you went past are still open, in the file below\.$|^Choices still open: you went on without choosing/m);
    assert.ok(whole.includes(risks[0].risk), whole);
  }
});
