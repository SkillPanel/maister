import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

import { ENGINE, ENGINE_DIR, FIXTURES, agyEngine, codexEngine, delegating, freeze, landedRequest, opencodeEngine, readDashboard, readState, run as runScript, scratch, sibling, suspendingEngine, variantRoot } from '../helpers.mjs';
import { refreshIndex } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-index.mjs';
import { choicesAt, picksAt, runChoices } from '../../plugins/maister/skills/workflow-engine/scripts/lib/open-choices.mjs';

// Whole runs over an open product choice, on the workflows as shipped: from the
// document that marks it to the approval that follows its answer, in a terminal
// and through a driver, across a sub-run, in a run an older version left and
// with a definition that changed. The parts are tested one by one in the
// `open-choice-*` files beside this one; here each call is the one the engine
// printed before it.

const WORKFLOWS = path.join(ENGINE_DIR, 'workflows');
const QUESTION = 'Can a book that is lent out join the reading queue?';
const FORM = `Your choice: ${QUESTION} → Yes — it waits for its return | No`;
const SECOND = 'Who may remove a book?';
const SECOND_FORM = `Your choice: ${SECOND} → Its owner | Anyone`;

/** A document that opens as the rule asks, with `risks` and `decisions` as its items. */
const documentOf = (risks = [], decisions = []) => ['# Reading queue', '', '## TL;DR', 'You get a queue of the books you want to read next.', 'Left out: covers and ratings.', '',
  ...(decisions.length ? ['## Key Decisions', ...decisions.map(each => `- ${each}`), ''] : []),
  ...(risks.length ? ['## Open Questions / Risks', ...risks.map(each => `- ${each}`), ''] : [])].join('\n');

function put(run, file, text) {
  fs.mkdirSync(path.dirname(path.join(run.dir, file)), { recursive: true });
  fs.writeFileSync(path.join(run.dir, file), text);
}

/** One engine call that must land; its stdout. */
function call(args, stdin, engine = ENGINE) {
  const result = runScript(engine, args, stdin);
  assert.equal(result.code, 0, `${args.join(' ')}: ${result.stdout}${result.stderr}`);
  return result.stdout;
}

const lands = (run, patch, engine = ENGINE) => call(['write-state', `--state=${run.state}`, '--next'], delegating(patch, run), engine);

/** Every step from the first pending one up to `gate` ended through the writer, `summaries` by step, every other gate answered with its first continue, or with `last` its last. */
function upTo(run, gate, { graph, values = {}, summaries = {}, engine = ENGINE, skipped = [], last = false }) {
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
    node_summaries[node.id] = node.type === 'gate' ? { decisions: [answerOf(node, last)] } : { summary: 'Done.', ...summaries[node.id] };
  }
  return lands(run, { nodes, node_summaries }, engine);
}

/** A gate's first continue as its answer, or its last one, with the direction chosen where it takes one. */
function answerOf(gate, last = false) {
  const [option, { marks } = {}] = Object.entries(gate.options).filter(([, each]) => (each.effect ?? each) === 'continue').at(last ? -1 : 0);
  return { option, ...(marks ? { mark: { version: null, direction: 'calm' } } : {}) };
}

/** The question `--ask` prints for Claude Code: the answer lines by label, the question and its options. */
function asked(run, gate, flags = []) {
  const printed = call(['gate-brief', `--state=${run.state}`, `--node=${gate}`, '--ask', '--picker=rich', ...flags]);
  const at = printed.indexOf('\n\n{');
  const [{ question, options }] = JSON.parse(printed.slice(at + 2)).questions;
  const lineFor = label => printed.slice(0, at).split('\n').find(line => line.startsWith(`answer ${JSON.stringify(label)}: `));
  return { question, labels: options.map(option => option.label), lineFor, patchFor: label => JSON.parse(lineFor(label).slice(lineFor(label).indexOf('{"'))) };
}

const marksNothing = labels => labels.every(label => !/recommended/i.test(label));
const stateOf = run => fs.readFileSync(run.state, 'utf8');
const choicesOf = run => runChoices(readState(run)).map(each => [each.question, each.state]);

test('a development run in a terminal: two choices marked in the specification, one answered and one gone past, reach the plan, and no later checkpoint asks them', t => {
  const run = scratch(t);
  const graph = freeze(run, { definition: path.join(WORKFLOWS, 'development.yml'), inputs: { task_description: 'Add a reading queue' } });
  const spec = 'implementation/spec.md';
  put(run, spec, documentOf([FORM, SECOND_FORM]));
  const closed = upTo(run, 'specification-approval', {
    graph, values: { 'gap-analysis': { has_reproducible_defect: false, mockups_needed: false, risk_level: 'low' } }, skipped: ['tdd-red', 'tdd-red-approval', 'ui-mockups', 'mockup-approval'],
  });
  assert.doesNotMatch(closed, /document-opening/, 'a plain opening is not warned about');

  const first = asked(run, 'specification-approval');
  assert.deepEqual(first.labels, ['Yes', 'No', 'Ask me first', 'Go on without choosing']);
  assert.ok(first.question.includes(QUESTION) && first.question.includes(`Then: "${SECOND}"`), first.question);
  // Asking first leaves the run as it was and brings the same question back.
  const before = stateOf(run);
  put(run, '.state-patch.json', JSON.stringify({ explanation: 'Yes keeps a lent book waiting for you.' }));
  const explained = asked(run, 'specification-approval', ['--choices=explained', `--patch-file=${path.join(run.dir, '.state-patch.json')}`]);
  assert.ok(explained.question.includes('Yes keeps a lent book waiting for you.'));
  assert.deepEqual(explained.labels, first.labels);
  assert.equal(stateOf(run), before);

  const printed = lands(run, first.patchFor('Yes'));
  assert.match(printed, /^correct: implementation\/spec\.md — /m);
  put(run, spec, documentOf([SECOND_FORM], [`${QUESTION} Yes — your answer`]));
  const second = asked(run, 'specification-approval');
  assert.ok(second.question.includes(`You chose: ${QUESTION} Yes`) && second.question.includes(SECOND), second.question);
  assert.ok(marksNothing(second.labels));
  lands(run, second.patchFor('Go on without choosing'));

  assert.equal(readState(run).workflow.nodes['specification-approval'].status, 'completed');
  assert.deepEqual(choicesOf(run), [[QUESTION, 'answered'], [SECOND, 'left-open']]);
  const context = call(['prior-context', `--state=${run.state}`, '--node=planning']);
  assert.match(context, /Can a book that is lent out join the reading queue\?.* — answered: Yes/);
  assert.match(context, /Who may remove a book\?.* — left open at specification-approval: do not settle it/);
  assert.ok(!Object.hasOwn(JSON.parse(call(['resume-check', `--state=${run.state}`])), 'choices_owed'), 'the document says the answer');

  // The plan repeats the choice left open: it is the same one, and is not asked.
  put(run, 'implementation/implementation-plan.md', documentOf([SECOND_FORM]));
  upTo(run, 'planning-approval', { graph });
  const plan = asked(run, 'planning-approval');
  assert.ok(!plan.question.includes(SECOND) && !plan.question.includes(QUESTION), plan.question);
  assert.match(plan.labels[0], /\(Recommended\)$/);
  assert.deepEqual(choicesOf(run), [[QUESTION, 'answered'], [SECOND, 'left-open']]);
});

/** A development run whose gap analysis hands its choice to the specification. */
function handedOn(t) {
  const run = scratch(t);
  const graph = freeze(run, { definition: path.join(WORKFLOWS, 'development.yml'), inputs: { task_description: 'Add a reading queue' } });
  put(run, 'implementation/spec.md', documentOf());
  const options = {
    graph, values: { 'gap-analysis': { has_reproducible_defect: false, mockups_needed: false, risk_level: 'low' } }, skipped: ['tdd-red', 'tdd-red-approval', 'ui-mockups', 'mockup-approval'],
    summaries: { 'gap-analysis': { risks: [{ risk: FORM, tag: 'later', step: 'specification' }] } },
  };
  return { run, graph, options };
}

test('a choice handed to a later step is asked at the checkpoint that closes that step when it ended without an answer, and not before', t => {
  for (const [label, state] of [['No', 'answered'], ['Go on without choosing', 'left-open']]) {
    const { run, graph, options } = handedOn(t);
    upTo(run, 'specification', options);
    assert.equal(runChoices(readState(run))[0].waits, 'specification');
    const earlier = graph.nodes.slice(0, graph.nodes.findIndex(each => each.id === 'specification')).filter(each => each.type === 'gate');
    for (const gate of earlier) assert.deepEqual(choicesAt(readState(run), gate.id, new Map(graph.nodes.map(each => [each.id, each]))), [], gate.id);

    upTo(run, 'specification-approval', options);
    const choice = asked(run, 'specification-approval');
    assert.ok(choice.question.includes(QUESTION), choice.question);
    assert.deepEqual(choice.labels, ['Yes', 'No', 'Ask me first', 'Go on without choosing']);
    const request = JSON.parse(call(['gate-brief', `--state=${run.state}`, '--node=specification-approval', '--request']));
    assert.equal(request.context.checkpoint.recommended.option, null);
    assert.ok(request.options.every(option => !option.recommended));
    lands(run, choice.patchFor(label));
    assert.deepEqual(choicesOf(run), [[QUESTION, state]]);
    if (state === 'answered') assert.match(asked(run, 'specification-approval').labels[0], /\(Recommended\)$/);
    else assert.equal(readState(run).workflow.nodes['specification-approval'].status, 'completed');
    upTo(run, 'planning-approval', { graph });
    const plan = asked(run, 'planning-approval');
    assert.ok(!plan.question.includes(QUESTION), plan.question);
    assert.match(plan.labels[0], /\(Recommended\)$/);
  }
});

test('a choice handed to a checkpoint is asked at the next checkpoint that runs after it, and by none after that', t => {
  for (const [label, state] of [['No', 'answered'], ['Go on without choosing', 'left-open']]) {
    const run = scratch(t);
    const graph = freeze(run, { definition: path.join(WORKFLOWS, 'development.yml'), inputs: { task_description: 'Add a reading queue' } });
    const byId = new Map(graph.nodes.map(each => [each.id, each]));
    put(run, 'analysis/gap-analysis.md', documentOf([FORM]));
    put(run, 'implementation/spec.md', documentOf());
    const options = {
      graph, values: { 'gap-analysis': { has_reproducible_defect: false, mockups_needed: false, risk_level: 'low' } }, skipped: ['tdd-red', 'tdd-red-approval', 'ui-mockups', 'mockup-approval'],
      summaries: { 'gap-analysis': { risks: [{ risk: FORM, tag: 'later', step: 'specification' }] } },
    };
    upTo(run, 'gap-approval', options);
    // The writer keeps a new one open, so this is a run a definition changed under or an older version wrote.
    const text = stateOf(run);
    assert.equal(text.match(/step: "?specification"?/g)?.length, 1, text);
    fs.writeFileSync(run.state, text.replace(/step: "?specification"?/, 'step: gap-approval'));
    assert.equal(runChoices(readState(run))[0].waits, 'gap-approval');
    const gap = asked(run, 'gap-approval');
    assert.ok(!gap.question.includes(QUESTION), gap.question);
    assert.match(gap.labels[0], /\(Recommended\)$/);

    // Its continue leaves the choice for the next checkpoint, not open at itself.
    upTo(run, 'specification', options);
    assert.deepEqual(choicesOf(run), [[QUESTION, 'unanswered']]);
    assert.equal(runChoices(readState(run))[0].ended, 'gap-approval');
    assert.deepEqual(choicesAt(readState(run), 'gap-approval', byId), []);

    upTo(run, 'specification-approval', options);
    const choice = asked(run, 'specification-approval');
    assert.ok(choice.question.includes(QUESTION), choice.question);
    assert.ok(marksNothing(choice.labels), choice.labels.join());
    const request = JSON.parse(call(['gate-brief', `--state=${run.state}`, '--node=specification-approval', '--request']));
    assert.equal(request.context.checkpoint.recommended.option, null);
    const printed = lands(run, choice.patchFor(label));
    assert.deepEqual(choicesOf(run), [[QUESTION, state]]);
    if (state === 'answered') {
      assert.match(printed, /^correct: analysis\/gap-analysis\.md — /m);
      assert.match(call(['node-brief', `--state=${run.state}`, '--node=specification-approval']), /analysis\/gap-analysis\.md/);
      put(run, 'analysis/gap-analysis.md', documentOf([], [`${QUESTION} No — your answer`]));
      assert.match(asked(run, 'specification-approval').labels[0], /\(Recommended\)$/);
    } else assert.equal(readState(run).workflow.nodes['specification-approval'].status, 'completed');
    upTo(run, 'planning-approval', { graph });
    const plan = asked(run, 'planning-approval');
    assert.ok(!plan.question.includes(QUESTION), plan.question);
    assert.match(plan.labels[0], /\(Recommended\)$/);
  }
});

test('a choice the brainstorming document marks is asked at the brainstorming checkpoint, unless the step before it asked it', t => {
  const gate = 'convergence-approval';
  for (const answered of [false, true]) {
    const run = scratch(t, { type: 'research' });
    const graph = freeze(run, { definition: path.join(WORKFLOWS, 'research.yml'), inputs: { question: 'What should a reading queue do?', brainstorm: 'yes' } });
    put(run, 'outputs/solution-exploration.md', documentOf([FORM]));
    upTo(run, gate, {
      graph, values: { 'research-foundation': { confidence_level: 'high', conclusions: 'A queue' } },
      summaries: {
        'solution-generation': { risks: ['open: Few readers were asked. → ask more'] },
        ...(answered ? { 'solution-convergence': { decisions: [{ question_id: 'convergence-decisions-lent', question: QUESTION, answer: 'No', by: 'operator' }] } } : {}),
      },
    });
    assert.deepEqual(choicesOf(run), [[QUESTION, answered ? 'answered' : 'unanswered']]);
    const first = asked(run, gate);
    assert.equal(first.labels.some(label => /\(Recommended\)$/.test(label)), answered, first.labels.join());
    if (!answered) {
      assert.ok(first.question.includes(QUESTION), first.question);
      const printed = lands(run, first.patchFor('Yes'));
      assert.match(printed, /^correct: outputs\/solution-exploration\.md — /m);
      put(run, 'outputs/solution-exploration.md', documentOf([], [`${QUESTION} Yes — your answer`]));
      assert.ok(asked(run, gate).labels.some(label => /\(Recommended\)$/.test(label)));
    }
    // An ordinary risk written before the areas were asked is still not raised.
    assert.ok(!JSON.stringify(JSON.parse(call(['gate-brief', `--state=${run.state}`, `--node=${gate}`, '--checkpoint'])).risks.open).includes('Few readers'));
  }
});

const WHO = { answered_by: 'dana', at: '2026-01-05T09:05:00Z', via: 'cockpit' };

/** Suspends the run on `gate` and leaves the request file as an edition writes one. */
function requested(run, gate, engine) {
  call(['gate-request', `--state=${run.state}`, `--node=${gate}`], undefined, engine);
  const request = landedRequest(run, gate);
  put(run, `gates/${gate}.request.yml`, ['version: 1', `node: ${gate}`, 'kind: approval', `question: "${request.question}"`, 'options:',
    ...request.options.map(option => `  - {id: ${option.id}, label: "${option.label}"}`), 'asked_at: "2026-01-05T09:00:00Z"', 'answer: null', ''].join('\n'));
  refreshIndex(run.dir);
  return request;
}

/** A session's fold of a driver's answer, with file edits as `references/gates.md` orders them; `entry` is the gate's line after it. */
function folded(run, gate, answer, entry, engine) {
  const lines = Object.entries(answer).map(([key, value]) => `${key}: ${typeof value === 'string' ? JSON.stringify(value) : `{${Object.entries(value).map(([name, way]) => `${name}: ${JSON.stringify(way)}`).join(', ')}}`}`);
  const request = path.join(run.dir, `gates/${gate}.request.yml`);
  fs.writeFileSync(request, fs.readFileSync(request, 'utf8').replace('answer: null\n', `answer:\n  ${lines.join('\n  ')}\n`));
  const text = stateOf(run);
  const head = `\n  ${gate}:\n`;
  const block = `    answer:\n      ${lines.join('\n      ')}\n`;
  const at = text.indexOf('\nnode_summaries:');
  const summaries = text.slice(at);
  fs.writeFileSync(run.state, `${text.slice(0, at).replace(new RegExp(`^( {4}${gate}: \\{.*?)status: suspended(?:, attempt: \\d+)?`, 'm'), `$1${entry}`)
    .replace(/^ {2}gate_pending: .*$(?:\n {4}.*$)*/m, '  gate_pending: null')}${summaries.includes(head) ? summaries.replace(head, () => head + block) : `${summaries}${head.slice(1)}${block}`}`);
  return call(['write-state', `--state=${run.state}`, '--next'], {}, engine);
}

test('a research run through a driver: the request is about the report and carries its choice, the pick comes back, and the next request asks for approval', t => {
  const engine = suspendingEngine(t);
  const run = scratch(t, { type: 'research' });
  const gate = 'foundation-approval';
  const graph = freeze(run, { definition: path.join(path.dirname(path.dirname(engine)), 'workflows/research.yml'), inputs: { question: 'What should a reading queue do?', brainstorm: 'yes' }, orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } });
  put(run, 'planning/research-brief.md', '# Question\n');
  put(run, 'outputs/research-report.md', documentOf(['Few readers were asked. Their wishes may differ. → ask more', FORM]));
  upTo(run, gate, { graph, engine, values: { 'research-foundation': { confidence_level: 'high', conclusions: 'A queue' } }, summaries: { 'research-foundation': { recommends: { option: 'continue-to-brainstorming', reason: 'ideas were asked for' }, risks: ['open: Few readers were asked. → ask more'] } } });

  const request = requested(run, gate, engine);
  assert.equal(request.context.checkpoint.subject.kind, 'report');
  assert.deepEqual([request.opening, request.first_risk, request.left_out], ['You get a queue of the books you want to read next.', 'Few readers were asked.', 'covers and ratings.']);
  assert.ok(request.options.every(option => !option.recommended));
  const [{ choice, question, ways }] = request.choices;
  assert.deepEqual([question, ways.map(each => each.way)], [QUESTION, ['Yes', 'No']]);

  const printed = folded(run, gate, { option: 'choices', picks: { [choice]: 'way-2' }, ...WHO }, 'status: pending, attempt: 2, asked_again: 1', engine);
  assert.match(printed, /^chosen: .* No\ncorrect: outputs\/research-report\.md — /m);
  put(run, 'outputs/research-report.md', documentOf(['Few readers were asked. → ask more'], [`${QUESTION} No — your answer`]));
  assert.deepEqual(picksAt(readState(run), gate).map(each => [each.answer, each.answered_by, each.at, each.via]), [['No', WHO.answered_by, WHO.at, WHO.via]]);

  const again = requested(run, gate, engine);
  assert.ok(!Object.hasOwn(again, 'choices'));
  assert.deepEqual(again.options.filter(option => option.recommended).map(option => option.id), ['continue-to-brainstorming']);
  folded(run, gate, { option: 'continue-to-brainstorming', ...WHO }, 'status: completed, attempt: 2', engine);
  const state = readState(run);
  assert.equal(state.workflow.nodes[gate].values.brainstorming_enabled, true);
  assert.equal(picksAt(state, gate).length, 1, 'the approval keeps the pick');
  assert.match(call(['prior-context', `--state=${run.state}`, '--node=solution-generation'], undefined, engine), / — answered: No/);
});

test('a choice a child run left open is asked by a later step of its parent, and one the child could not ask at the parent\'s next checkpoint', t => {
  const run = scratch(t, { type: 'handoff-parent', name: '2026-01-05-handoff' });
  const home = path.join(run.root, '.maister', 'workflows');
  fs.cpSync(path.join(FIXTURES, 'subrun-handoff'), home, { recursive: true });
  freeze(run, { definition: path.join(home, 'handoff-parent.yml'), inputs: { topic: 'the store' } });
  lands(run, { nodes: { intake: { status: 'completed' } }, node_summaries: { intake: { summary: 'Took the topic in.' } } });
  const handoff = node => call(['subrun-handoff', `--state=${run.state}`, `--node=${node}`]);
  /** The child of `node` run to its end: `risks` before its checkpoint, `late` after it. */
  const child = (node, risks, late) => {
    handoff(node);
    const [, , type, name] = readState(run).workflow.nodes[node].values.task_path.split('/');
    const own = sibling(run, { type, name });
    put(own, 'notes/probe-notes.md', 'notes\n');
    lands(own, { nodes: { probe: { status: 'completed', values: { blocking: false } }, deepen: { status: 'skipped' } }, node_summaries: { probe: { summary: 'Probed.', risks } } });
    lands(own, { nodes: { settle: { status: 'completed' } }, node_summaries: { settle: { decisions: [{ option: 'leave-open' }] } } });
    lands(own, { task: { status: 'completed' }, nodes: { 'wrap-up': { status: 'skipped' } }, node_summaries: { probe: { risks: [...risks, ...late] } } });
    handoff(node);
  };
  child('first', [FORM], [SECOND_FORM]);
  assert.deepEqual(choicesOf(run), [[QUESTION, 'left-open'], [SECOND, 'unanswered']]);

  // The step before the checkpoint was skipped: it needs a summary to be asked over.
  lands(run, { node_summaries: { remedy: { summary: 'Nothing had to be mended.' } } });
  const confirm = asked(run, 'confirm');
  assert.ok(confirm.question.includes(SECOND) && !confirm.question.includes(QUESTION), confirm.question);
  lands(run, confirm.patchFor('Its owner'));
  const normal = asked(run, 'confirm');
  assert.ok(!normal.question.includes(QUESTION), 'the one left open is not asked again');
  lands(run, { nodes: { confirm: { status: 'completed' } }, node_summaries: { confirm: { decisions: [{ option: 'continue-past-probe' }] } } });
  child('second', [], []);

  const name = runChoices(readState(run))[0].choice;
  const context = call(['prior-context', `--state=${run.state}`, '--node=wrap']);
  assert.ok(context.includes(name) && context.includes('do not settle it'), context);
  const printed = lands(run, { node_summaries: { wrap: { decisions: [{ question_id: name, question: QUESTION, answer: 'No', by: 'operator' }] } } });
  assert.ok(printed.split('\n').includes(`chosen: ${QUESTION} No`), printed);
  assert.deepEqual(choicesOf(run), [[QUESTION, 'answered'], [SECOND, 'answered']]);
});

test('a product design: proposed rules are asked at the brief, and a pick against the drawn screens suggests redoing them with the note ready', t => {
  const run = scratch(t, { type: 'product-design' });
  const gate = 'brief-approval';
  const graph = freeze(run, { definition: path.join(WORKFLOWS, 'product-design.yml'), inputs: { task_description: 'Design a reading queue' } });
  scopeAndAreas(run);
  // The two rules as `convergence` records them when nobody could be asked; the brief repeats one of them.
  const rules = [`Your choice: ${QUESTION} → No — the design leans to it: the queue shows books you can start | Yes — it waits for its return`, SECOND_FORM];
  put(run, 'analysis/design-decisions.md', documentOf(rules));
  put(run, 'outputs/product-brief.md', documentOf([rules[0]]));
  upTo(run, gate, {
    graph, skipped: ['specification'],
    values: { intake: { draws: true, first_look: 'few' }, alternatives: { visual_areas: true } },
  });
  const first = asked(run, gate);
  assert.ok(marksNothing(first.labels), first.labels.join());
  assert.deepEqual(first.labels.slice(0, 2), ['No', 'Yes'], 'the way the design leans to comes first');
  const printed = lands(run, first.patchFor('Yes'));
  assert.match(printed, /^correct: analysis\/design-decisions\.md, outputs\/product-brief\.md — /m);
  put(run, 'analysis/design-decisions.md', documentOf([SECOND_FORM], [`${QUESTION} Yes — your answer`]));
  put(run, 'outputs/product-brief.md', documentOf([], [`${QUESTION} Yes — your answer`]));
  const check = printed.split('\n').find(line => line.startsWith('check: '));
  const because = 'The screens hide lent books.';
  lands(run, JSON.parse(check.slice(check.indexOf('{"')).replace('<revise id>', 'change-screens-and-brief').replace('<what no longer matches, one line>', because)));
  lands(run, asked(run, gate).patchFor('Its owner'));

  const normal = asked(run, gate);
  assert.deepEqual(normal.labels.filter(label => /\(Recommended\)$/.test(label)), ['Change the screens and brief (Recommended)']);
  const note = `You chose "Yes" for "${QUESTION}". ${because}`;
  const noted = call(['gate-brief', `--state=${run.state}`, `--node=${gate}`, '--ask', '--picker=rich', '--note=change-screens-and-brief']);
  assert.ok(noted.includes(`The run suggests: ${note}`), noted);
  call(['gate-revise', `--state=${run.state}`, `--node=${gate}`, '--option=change-screens-and-brief'], { note });
  const state = readState(run);
  assert.deepEqual(['convergence', 'screens', 'brief', gate].map(id => state.workflow.nodes[id].status), ['pending', 'pending', 'pending', 'pending']);
  assert.deepEqual(picksAt(state, gate).map(pick => [pick.answer, Object.hasOwn(pick, 'redo')]), [['Yes', false], ['Its owner', false]], 'the picks stay, the reason to redo goes');

  // Drawn again, the checkpoint asks for approval and asks no rule twice, though the new brief marks one again.
  put(run, 'outputs/product-brief.md', documentOf([SECOND_FORM]));
  const closing = upTo(run, gate, { graph, skipped: ['specification'] });
  assert.match(closing, /^warning: document-opening: outputs\/product-brief\.md: it still calls "Who may remove a book\?" open, and the answer is "Its owner"$/m);
  assert.deepEqual(choicesOf(run).map(([, state]) => state), ['answered', 'answered']);
  assert.match(asked(run, gate).labels[0], /^Approve the brief \(Recommended\)$/);
});

/** The delivery scope a brief closes with, and the directions the direction checkpoint reads. */
function scopeAndAreas(run) {
  put(run, 'outputs/delivery-scope.yml', fs.readFileSync(path.join(FIXTURES, 'runs/team-calendar-sharing/outputs/delivery-scope.yml'), 'utf8'));
  const markdown = '# Alternatives\n\n## TL;DR\nYou can pick a calm list or a bold board.\n';
  const option = (id, title) => ({ id, title, description: `${title}.`, pros: ['Clear'], cons: ['Less'], key_pro: 'Clear', key_con: 'Less' });
  put(run, 'analysis/alternatives.md', markdown);
  put(run, 'analysis/decision-areas.json', JSON.stringify({
    version: 1, source: { path: 'analysis/alternatives.md', sha256: createHash('sha256').update(markdown).digest('hex') },
    areas: [{ id: 'direction', area: 'Direction', question: 'Which whole direction should the screens take?', why: 'Every later rule follows from it.', directions: true, recommendation: null, alternatives: [option('calm', 'Calm list'), option('bold', 'Bold board')] }],
  }));
}

test('the runs older versions left resume or are refused as before, are asked no choice, and the choice flag changes nothing for them', t => {
  const files = { 'free-delivery-threshold': 'recorded-state.yml', 'team-calendar-sharing': 'recorded-state.yml' };
  const refused = ['prose-2x', 'prose-2x-product-design', 'prose-2x-research'];
  const seen = [];
  for (const fixture of fs.readdirSync(path.join(FIXTURES, 'runs'))) {
    const file = files[fixture] ?? 'orchestrator-state.yml';
    if (!fs.existsSync(path.join(FIXTURES, 'runs', fixture, file))) continue;
    seen.push(fixture);
    const run = scratch(t, { fixture });
    const text = fs.readFileSync(path.join(run.dir, file), 'utf8').replaceAll('<engine>', ENGINE_DIR).replace('<publish>', 'false').replace('<driver>', '{kind: terminal}');
    fs.writeFileSync(run.state, text);
    const resumed = runScript(ENGINE, ['resume-check', `--state=${run.state}`, '--no-open']);
    const report = JSON.parse(resumed.stdout);
    assert.equal(report.ok, !refused.includes(fixture), `${fixture}: ${resumed.stdout}`);
    if (!report.ok) continue;
    assert.ok(!Object.hasOwn(report, 'choices_owed'), fixture);
    const written = call(['write-state', `--state=${run.state}`, '--no-open'], {});
    assert.doesNotMatch(written, /document-opening|^mend:|^chosen:/m, fixture);
    assert.doesNotMatch(stateOf(run), /\bways:|left_open|asked_again/, fixture);
    for (const [, gate] of text.matchAll(/^ {4}([\w-]+): \{kind: gate, status: pending/gm)) {
      const brief = flags => runScript(ENGINE, ['gate-brief', `--state=${run.state}`, `--node=${gate}`, ...flags]);
      const ask = brief(['--ask', '--picker=rich']);
      for (const value of ['ask', 'past']) assert.deepEqual(brief(['--ask', '--picker=rich', `--choices=${value}`]), ask, `${fixture} ${gate} ${value}`);
      assert.doesNotMatch(ask.stdout, /"header": "Choice"/);
      const request = brief(['--request']);
      if (request.code === 0) assert.ok(!Object.hasOwn(JSON.parse(request.stdout), 'choices'), `${fixture} ${gate}`);
      if (gate === 'planning-approval') assert.match(ask.stdout, /"label": "Continue to the implementation \(Recommended\)"/);
    }
  }
  assert.deepEqual(seen, ['free-delivery-threshold', ...refused, 'team-calendar-sharing', 'two-plan-checkpoints', 'unproven']);
});

test('a definition that changed or is gone still has its choice asked from the record, then its checkpoint in words', t => {
  for (const change of ['edited', 'gone']) {
    const run = scratch(t);
    const file = path.join(run.root, 'asking.yml');
    fs.copyFileSync(path.join(FIXTURES, 'definitions/revise.yml'), file);
    fs.copyFileSync(path.join(FIXTURES, 'definitions/revise.md'), path.join(run.root, 'asking.md'));
    const graph = freeze(run, { definition: file });
    upTo(run, 'review-approval', { graph, skipped: ['figures'], values: { draft: { needs_figures: false } }, summaries: { draft: { risks: [FORM] } } });
    if (change === 'gone') fs.rmSync(file);
    else fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('uses: direct:publish', 'uses: direct:publish-later'));

    const choice = asked(run, 'review-approval');
    assert.ok(choice.question.includes(QUESTION), change);
    assert.deepEqual(choice.labels, ['Yes', 'No', 'Ask me first', ...(change === 'gone' ? [] : ['Go on without choosing'])], change);
    lands(run, choice.patchFor('No'));
    assert.deepEqual(choicesOf(run), [[QUESTION, 'answered']]);
    const normal = call(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--ask', '--picker=rich']);
    if (change === 'edited') assert.match(normal, /"label": "Publish \(Recommended\)"/);
    else {
      assert.match(normal, /^question: printed last, below, as words/m);
      assert.match(normal, /\nReview complete\. Ready to go on\?\n$/);
      assert.doesNotMatch(normal, /"questions"/);
    }
  }
});

/** Each host's engine, the flags its question is asked with, and where its call holds the labels. */
const HOSTS = {
  claude: [() => ENGINE, ['--picker=rich']],
  copilot: [() => path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs'), []],
  codex: [codexEngine, []],
  agy: [agyEngine, []],
  opencode: [opencodeEngine, []],
};
const INPUTS = { development: 'task_description', migration: 'task_description', performance: 'task_description', 'product-design': 'task_description', research: 'question' };

test('at every checkpoint of every built-in, under a driver and on the five hosts in turn, an open choice is asked and nothing is recommended', t => {
  const asking = [];
  for (const [name, input] of Object.entries(INPUTS)) {
    for (const negated of [false, true]) {
      const run = scratch(t, { type: name });
      const graph = freeze(run, { definition: path.join(WORKFLOWS, `${name}.yml`), inputs: { [input]: 'Add a reading queue', ...(name === 'research' ? { findings_only: negated } : {}) } });
      if (name === 'product-design') scopeAndAreas(run);
      const values = Object.fromEntries(graph.nodes.filter(node => node.outputs?.values).map(node => [node.id,
        Object.fromEntries(Object.entries(node.outputs.values).map(([key, type]) => [key, type === 'bool' ? !negated : type.enum ? type.enum[0] : 'x']))]));
      for (const [index, node] of graph.nodes.entries()) {
        if (node.type !== 'gate' || node.id === 'planning-approval-publish') continue;
        const closer = graph.nodes.slice(0, index).filter(each => each.type !== 'gate').at(-1).id;
        upTo(run, node.id, { graph, values, last: negated, summaries: { [closer]: { risks: [`Your choice: Who decides after ${closer}? → You | Everyone`] } } });
        const args = ['gate-brief', `--state=${run.state}`, `--node=${node.id}`];
        const request = runScript(ENGINE, [...args, '--request']);
        // A checkpoint the run's values skip is asked in the other walk.
        if (request.code !== 0) {
          assert.match(request.stderr, /^gate-guard-false: /, `${name} ${node.id}: ${request.stderr}`);
          lands(run, { nodes: { [node.id]: { status: 'skipped' } } });
          continue;
        }
        if (asking.includes(`${name} ${node.id}`)) continue;
        asking.push(`${name} ${node.id}`);
        const sent = JSON.parse(request.stdout);
        assert.equal(sent.choices.at(-1).question, `Who decides after ${closer}?`);
        assert.equal(sent.context.checkpoint.recommended.option, null, node.id);
        assert.ok([...sent.options, ...sent.context.checkpoint.options].every(option => !option.recommended), node.id);
        // One host a checkpoint, in turn: every host asks several, and each checkpoint is asked.
        const [host, [engine, flags]] = Object.entries(HOSTS)[asking.length % 5];
        const printed = call([...args, '--ask', ...flags], undefined, engine());
        const question = printed.slice(printed.indexOf('\n\n{'));
        assert.ok(question.includes(`Who decides after ${closer}?`), `${host} ${node.id}: ${question}`);
        assert.doesNotMatch(question, /\(Recommended\)/i, `${host} ${node.id}`);
      }
    }
  }
  const gates = Object.keys(INPUTS).flatMap(name => fs.readFileSync(path.join(WORKFLOWS, `${name}.yml`), 'utf8').match(/^ {2}[\w-]+:\n {4}type: gate$/gm).map(line => `${name} ${line.trim().split(':')[0]}`));
  assert.deepEqual(asking.sort(), gates.filter(gate => !gate.endsWith('planning-approval-publish')).sort());
});

test('a research report that proposed a way: the checkpoint and the dashboard propose until the choice is answered, then say what was chosen, and the record stays', t => {
  const run = scratch(t, { type: 'research' });
  const graph = freeze(run, { definition: path.join(WORKFLOWS, 'research.yml'), inputs: { question: 'May a lent book join the queue?' } });
  put(run, 'outputs/research-report.md', documentOf([FORM, SECOND_FORM]));
  const headline = 'Proposed: a lent book joins the queue. This is judgement.';
  const summary = 'Proposal: yes, and it waits. Confidence is low. The project sets no rule today.';
  const values = { 'research-foundation': { confidence_level: 'low', conclusions: 'No rule' } };
  upTo(run, 'foundation-approval', { graph, values, summaries: { 'research-foundation': { headline, summary, artifacts: ['outputs/research-report.md'] } } });
  const phase = () => readDashboard(run).phases.find(each => each.id === 'research-foundation');
  assert.equal(phase().headline, headline);

  const gate = 'foundation-approval';
  const first = asked(run, gate);
  lands(run, first.patchFor('No'));
  const chosen = `You chose: ${QUESTION} No.`;
  const { headline: done, closed } = JSON.parse(call(['gate-brief', `--state=${run.state}`, `--node=${gate}`, '--checkpoint']));
  assert.equal(done, chosen);
  assert.equal(closed.find(each => each.node === 'research-foundation').summary, 'Confidence is low. The project sets no rule today.');
  assert.equal(phase().headline, chosen);
  assert.equal(phase().summary, 'Confidence is low. The project sets no rule today.');
  assert.equal(readState(run).node_summaries['research-foundation'].headline, headline);
});
