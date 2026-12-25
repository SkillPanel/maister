import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ENGINE_DIR, FIXTURES, briefOf, freeze, freezePatch, run as runScript, scratch, sharedPlugin, verb, delegating, write as writeState } from '../helpers.mjs';
import { artifactOf, decisionOf, fixOf, fixText, riskOf } from '../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs';
import {
  DESCRIPTION_MAX, QUESTION_MAX, approvesHeld, choicesLine, markedLabel, moreDetails, panelOf as panelOfCheckpoint, plainPicker, requestOf, richPicker, unmarked,
} from '../../plugins/maister/skills/workflow-engine/scripts/lib/checkpoint.mjs';

test('markedLabel: one (Recommended) on a recommended label, however many it already ends with, and none on another', () => {
  assert.equal(markedLabel('Return 400', true), 'Return 400 (Recommended)');
  assert.equal(markedLabel('Return 400 (Recommended)', true), 'Return 400 (Recommended)');
  assert.equal(markedLabel('Return 400 (recommended)  (Recommended) ', true), 'Return 400 (Recommended)');
  assert.equal(markedLabel('Return 400 (Recommended)', false), 'Return 400');
  assert.equal(markedLabel('Keep the (Recommended) default as is', true), 'Keep the (Recommended) default as is (Recommended)', 'only a trailing mark is the mark');
});

// A built-in step that declares delegates completes only with them listed;
// every write here sends them as a session that dispatched them would.
const write = (run, patch) => writeState(run, delegating(patch));

// The checkpoint is the one structured object `gate-brief` builds at a gate;
// every surface — the two in-session pickers, the driven request, a cockpit
// card — is a projection of it. These tests pin its fields and their order,
// the legacy reading every state since the compatibility floor gets, and that
// each projection reproduces the gate layouts it was designed to.

const DEVELOPMENT = path.join(ENGINE_DIR, 'workflows/development.yml');
const RESEARCH = path.join(ENGINE_DIR, 'workflows/research.yml');

function gateBrief(run, node, ...flags) {
  return verb(['gate-brief', `--state=${run.state}`, `--node=${node}`, ...flags]);
}

function checkpointOf(run, node) {
  const result = gateBrief(run, node, '--checkpoint');
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function pickerOf(run, node, profile) {
  const result = gateBrief(run, node, '--json', `--picker=${profile}`);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function overlay(t, name, lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-overlay-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, `${name}.overlay.yml`);
  fs.writeFileSync(file, `${[`extends: builtin:${name}`, ...lines].join('\n')}\n`);
  return file;
}

function onDisk(run, relative) {
  const file = path.join(run.dir, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '# written\n');
}

/** A run at the workspace root, where a chain's own run lives: `.maister/umbrella/runs/<id>`. */
function umbrellaRun(t) {
  const { root } = scratch(t);
  const relative = '.maister/umbrella/runs/019260a2-1122';
  const dir = path.join(root, relative);
  fs.mkdirSync(dir, { recursive: true });
  return { root, dir, path: relative, name: '019260a2-1122', state: path.join(dir, 'orchestrator-state.yml') };
}

/** Every node before `gate` completed, then `patch` on top. */
function walkTo(t, run, definition, gate, overlays, inputs, patch) {
  const graph = freeze(run, { definition, overlays, inputs });
  const nodes = {};
  for (const node of graph.nodes) {
    if (node.id === gate) break;
    nodes[node.id] = { status: 'completed' };
  }
  write(run, { nodes: { ...nodes, ...(patch.nodes ?? {}) }, node_summaries: patch.node_summaries ?? {} });
  return graph;
}

// ---------------------------------------------------------------------------
// the legacy reading
// ---------------------------------------------------------------------------

test('legacy reading: every stored decision shape reads as {decision, by}', () => {
  assert.deepEqual(decisionOf('Tags stay inside the store'), { decision: 'Tags stay inside the store', by: 'run' });
  assert.deepEqual(decisionOf('defaulted: audit-opt-in -> the recommended option, run the audit'),
    { decision: 'the recommended option, run the audit', by: 'default', question_id: 'audit-opt-in' });
  assert.deepEqual(decisionOf('asked: Which line endings? -> Strict CRLF (answered by marek at 2026-10-05T16:30:02Z)'), {
    decision: 'Strict CRLF', by: 'operator', question: 'Which line endings?', answer: 'Strict CRLF',
    answered_by: 'marek', at: '2026-10-05T16:30:02Z',
  });
  assert.deepEqual(decisionOf({ decision: 'Keep the limit', rationale: 'no load data' }),
    { decision: 'Keep the limit', rationale: 'no load data', by: 'run' });
  assert.deepEqual(decisionOf({ question: 'Filter semantics?', answer: 'All of' }),
    { question: 'Filter semantics?', answer: 'All of', decision: 'All of', by: 'operator', as_recommended: null });
  assert.deepEqual(decisionOf({ option: 'continue-past-analysis', answered_by: 'operator', at: 't' }),
    { option: 'continue-past-analysis', answered_by: 'operator', at: 't', decision: 'Continue past analysis', by: 'operator' });
  assert.equal(decisionOf({ decision: 'x', by: 'agent' }).by, 'run', 'a source no reader knows reads as the analysis');
});

test('legacy reading: every stored risk shape reads as {risk, tag, change}', () => {
  assert.deepEqual(riskOf('list(null) now throws → keep list(null) returning every note'),
    { risk: 'list(null) now throws', tag: 'open', change: 'keep list(null) returning every note' });
  assert.deepEqual(riskOf('open: a null element still throws -> treat it like a missing tag'),
    { risk: 'a null element still throws', tag: 'open', change: 'treat it like a missing tag' });
  assert.equal(riskOf('tradeoff: two breaking changes ship under 1.0.0').tag, 'tradeoff');
  assert.equal(riskOf('followup: fix the constructor keys in their own change').tag, 'followup');
  assert.equal(riskOf('left for later: the flaky timer test').tag, 'followup');
  assert.deepEqual(riskOf('recommend stop: the build is red'), { risk: 'the build is red', tag: 'stop', change: null });
  assert.equal(riskOf('resolved: the leak is fixed').tag, 'resolved');
  assert.equal(riskOf('The cache was stale (resolved in round 2)').tag, 'resolved');
  assert.deepEqual(riskOf({ risk: 'x', tag: 'followup' }), { risk: 'x', tag: 'followup', change: null });
});

test('legacy reading: a fix reads as {finding, change}, a string as the change alone', () => {
  assert.deepEqual(fixOf({ finding: 'The tag array was read twice.', change: 'add() reads it once' }),
    { finding: 'The tag array was read twice.', change: 'add() reads it once' });
  assert.deepEqual(fixOf('released the lock'), { finding: null, change: 'released the lock' });
  assert.deepEqual(fixOf({ change: 'Trimmed the tag once' }), { finding: null, change: 'Trimmed the tag once' });
  assert.equal(fixOf({ issue: 'x' }), null, 'a fix naming neither is no fix');
  assert.equal(fixOf('  '), null);
  assert.equal(fixText(fixOf({ finding: 'The tag array was read twice.', change: 'add() reads it once' })),
    'The tag array was read twice → add() reads it once');
  assert.equal(fixText(fixOf('released the lock')), 'released the lock');
});

test('legacy reading: a bare-string artifact is a path with nothing else known', () => {
  assert.deepEqual(artifactOf('analysis/gap-analysis.md'), { path: 'analysis/gap-analysis.md', label: null, html: null, role: null });
});

// ---------------------------------------------------------------------------
// the checkpoint object
// ---------------------------------------------------------------------------

/**
 * The development run of the specification-gate mock-up: the revised and
 * audited spec with its headline, three decisions the analysis made, nine
 * choices of the user's own (one against the recommendation), typed risks, the
 * continue it recommends, and the two documents on disk. The gate is the one
 * approval after the audit, so the summary sits on `spec-audit`, the node it
 * closes; its one continue goes on to planning.
 */
const PLANNING_REASON = 'The audit left nothing the plan cannot carry';

function atSpecGate(t, extra = {}) {
  const run = scratch(t);
  const choices = Array.from({ length: 8 }, (_, index) => ({
    decision: `Scope answer ${index + 1}`, by: 'operator', answered_by: 'marek', question_id: `scope-${index + 1}`,
    question: `Scope question ${index + 1}?`, answer: `Scope answer ${index + 1}`, recommended: `Scope answer ${index + 1}`, as_recommended: true,
  }));
  walkTo(t, run, DEVELOPMENT, 'specification-approval', [], { task_description: 'Tag the notes' }, {
    nodes: {
      'ui-mockups': { status: 'skipped' },
      'mockup-approval': { status: 'skipped' },
    },
    node_summaries: {
      'spec-audit': {
        status: 'completed',
        recommends: { option: 'continue-to-planning', reason: PLANNING_REASON },
        headline: 'The revised spec makes null mean "not given" for tags and list, and keeps 11 requirements: tags with addTag/removeTag, the all-of filter, toCsv and both copy-leak fixes.',
        summary: 'Revised as you asked: null now counts as a missing value. Everything else is unchanged.',
        decisions: [
          { decision: 'Tags stay inside the store, one shared check for every entry point', by: 'run' },
          { decision: 'toCsv is a separate function exported from the package', by: 'run' },
          { decision: 'update() returns a copy and the notes Map leaves the store object', by: 'run' },
          ...choices,
          {
            decision: 'CSV line endings, strict \\r\\n', by: 'operator', answered_by: 'marek', question_id: 'csv-line-endings',
            question: 'Which line endings should toCsv write?', answer: 'Strict \\r\\n', recommended: 'Platform default (\\n)', as_recommended: false,
          },
        ],
        risks: [
          { risk: 'A null element inside the filter array still throws', tag: 'open', change: 'Treat a null element in the filter like a missing tag' },
          { risk: 'addTag(id, null) throws', tag: 'open', change: 'Keep addTag(id, null) a no-op instead of throwing' },
          { risk: 'Two breaking changes ship under 1.0.0', tag: 'tradeoff' },
          { risk: 'No spreadsheet formula guard; the README warns', tag: 'tradeoff' },
        ],
        artifacts: [
          { path: 'analysis/requirements.md', label: 'Requirements', html: null, role: 'review' },
          { path: 'implementation/spec.md', label: 'Specification', html: 'implementation/spec.html', role: 'primary' },
        ],
        ...extra,
      },
    },
  });
  for (const file of ['analysis/requirements.md', 'implementation/spec.md', 'implementation/spec.html']) onDisk(run, file);
  return run;
}

test('checkpoint: its fields, in the contract\'s order', t => {
  const checkpoint = checkpointOf(atSpecGate(t), 'specification-approval');
  assert.deepEqual(Object.keys(checkpoint), [
    'version', 'kind', 'node', 'gate_kind', 'header', 'ask', 'headline', 'progress', 'next', 'subject', 'review', 'closed',
    'fixes', 'decisions', 'risks', 'recommended', 'evidence', 'options', 'approves', 'run', 'truncated',
  ]);
  assert.equal(checkpoint.gate_kind, 'specification', 'the kind the definition declares for the gate');
  assert.deepEqual(checkpoint.evidence, [
    '.maister/tasks/development/2026-01-05-sample/analysis/requirements.md',
    '.maister/tasks/development/2026-01-05-sample/implementation/spec.md',
  ], 'every file the closing steps registered that is on disk, repository-relative and in registration order');
  assert.equal(checkpoint.version, 1);
  assert.equal(checkpoint.kind, 'gate');
  assert.equal(checkpoint.node, 'specification-approval');
  assert.equal(checkpoint.header, 'Spec');
  assert.equal(checkpoint.ask, 'Approve specification?');
  assert.deepEqual(checkpoint.next, { node: 'planning', title: 'Implementation planning', end: false, skipped: [] });
  assert.deepEqual(checkpoint.review, [
    { path: 'implementation/spec.md', label: 'Specification', html: 'implementation/spec.html', role: 'primary' },
    { path: 'analysis/requirements.md', label: 'Requirements', html: null, role: 'review' },
  ], 'the primary document first, though it was registered second');
  assert.ok(checkpoint.progress.checkpoint >= 1 && checkpoint.progress.checkpoint <= checkpoint.progress.checkpoints_max);
  assert.equal(Object.hasOwn(checkpoint, 'grants'), false, 'the checkpoint carries no grants');
  assert.deepEqual(checkpoint.approves, [], 'the specification gate approves nothing beyond going on');
  assert.deepEqual(Object.keys(checkpoint.decisions.operator), ['count', 'actors', 'not_recommended']);
  assert.deepEqual(checkpoint.fixes, [], 'nothing fixed at the specification');
  assert.equal(checkpoint.truncated, false);
  assert.match(checkpoint.run.dir, /2026-01-05-sample$/);
});

test('checkpoint: decisions grouped by who settled them, the user\'s own counted, risks grouped by tag', t => {
  const checkpoint = checkpointOf(atSpecGate(t), 'specification-approval');
  assert.deepEqual(checkpoint.decisions.run.map(each => each.decision), [
    'Tags stay inside the store, one shared check for every entry point',
    'toCsv is a separate function exported from the package',
    'update() returns a copy and the notes Map leaves the store object',
  ]);
  assert.ok(checkpoint.decisions.run.every(each => each.node === 'spec-audit'), 'settled in the stretch the gate closes, credited to its closing node');
  assert.equal(checkpoint.decisions.operator.count, 9);
  assert.deepEqual(checkpoint.decisions.operator.actors, { unknown: 9 }, 'answers recorded without provenance');
  assert.deepEqual(checkpoint.decisions.operator.not_recommended, [{
    decision: 'CSV line endings, strict \\r\\n', question: 'Which line endings should toCsv write?', answer: 'Strict \\r\\n',
    recommended: 'Platform default (\\n)', answered_by: 'marek', actor_kind: 'unknown', node: 'spec-audit',
  }]);
  assert.equal(checkpoint.risks.open.length, 2);
  assert.equal(checkpoint.risks.tradeoff.length, 2);
  assert.deepEqual(checkpoint.risks.stop, []);
  assert.equal(checkpoint.recommended.option, 'continue-to-planning');
  assert.equal(checkpoint.recommended.reason, PLANNING_REASON, 'the reason the closing node gave for the continue it recommends');
});

test('checkpoint: options carry what choosing each does, revise and stop with their details', t => {
  const { options } = checkpointOf(atSpecGate(t), 'specification-approval');
  assert.deepEqual(options.map(option => [option.id, option.effect, option.recommended]), [
    ['continue-to-planning', 'continue', true],
    ['revise-specification', 'revise', false],
    ['stop-development', 'stop', false],
  ]);
  // The one continue sets nothing: the checkpoint's own Next is where it leads.
  const [go, revise, stop] = options;
  assert.equal(go.consequence, `Approves what will be built; the run goes on to plan the work in steps. ${PLANNING_REASON}.`);
  assert.equal(go.reason, PLANNING_REASON);
  assert.equal(Object.hasOwn(go, 'sets'), false);
  assert.equal(Object.hasOwn(go, 'next'), false, 'a lone continue carries no Next of its own');
  // A revise re-runs the whole stretch the gate closes, the audit with the specification: its sentence names neither, its reruns both.
  assert.equal(revise.consequence, 'Sends the specification back with your note, then asks you again.');
  assert.deepEqual(revise.reruns, [{ node: 'specification', title: 'Specification' }, { node: 'spec-audit', title: 'Specification audit' }]);
  assert.deepEqual(revise.revision, { n: 1, max: 10 });
  assert.deepEqual(revise.suggestions, [
    {
      label: 'A null element inside the filter array still throws',
      description: 'Treat a null element in the filter like a missing tag',
      note: 'A null element inside the filter array still throws — Treat a null element in the filter like a missing tag',
      recommended: false,
    },
    {
      label: 'addTag(id, null) throws',
      description: 'Keep addTag(id, null) a no-op instead of throwing',
      note: 'addTag(id, null) throws — Keep addTag(id, null) a no-op instead of throwing',
      recommended: false,
    },
  ], 'suggestions come from the open items only, each its risk then the change, none recommended');
  assert.deepEqual(stop.keeps, ['implementation/spec.md', 'analysis/requirements.md']);
  assert.equal(stop.not_run.next, 'Implementation planning');
  assert.ok(stop.not_run.remaining > 1);

  // A gate with two continues walks each on its own answer: what it sets, and where it leads.
  const reason = 'Asked for when the run started';
  const [past, browser] = checkpointOf(atVerificationGateRecommending(t, 'continue-to-browser-checks', reason), 'verification-approval').options;
  assert.deepEqual([past.id, browser.id], ['continue-past-verification', 'continue-to-browser-checks']);
  assert.equal(past.consequence, 'Accepts these results without trying the change in a browser.');
  assert.equal(past.recommended, false);
  assert.deepEqual(past.sets, { browser_tests_enabled: false });
  assert.deepEqual(past.next, {
    node: 'user-docs', title: 'User documentation', end: false,
    skipped: [{ node: 'e2e-verification', title: 'Browser checks', reason: null }],
  });
  assert.equal(browser.consequence, `Accepts these results and has the change tried in a browser. ${reason}.`);
  assert.equal(browser.reason, reason);
  assert.equal(browser.recommended, true);
  assert.deepEqual(browser.sets, { browser_tests_enabled: true });
  assert.deepEqual(browser.next, { node: 'e2e-verification', title: 'Browser checks', end: false, skipped: [] });
});

test('checkpoint: a kept file adopted from a sub-run is named from the project root in the stop description, and keeps its spelling in the field and the request', t => {
  const report = 'outputs/report.md';
  const homes = [
    { run: scratch(t), kept: `../../research/2026-01-05-sample-research/${report}` },
    { run: umbrellaRun(t), kept: `../../../tasks/research/2026-01-05-sample-research/${report}` },
  ];
  for (const { run, kept } of homes) {
    const file = path.join(run.root, '.maister/tasks/research/2026-01-05-sample-research', report);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '# written\n');
    // The file the gate's closing node registered, the audit report: no earlier
    // step's file is on disk, so the adopted one is all the stop keeps.
    onDisk(run, 'verification/spec-audit.md');
    walkTo(t, run, DEVELOPMENT, 'specification-approval', [], { task_description: 'Tag the notes' }, {
      nodes: { 'ui-mockups': { status: 'skipped' }, 'mockup-approval': { status: 'skipped' } },
      node_summaries: { 'spec-audit': { status: 'completed', summary: 'The spec is written and audited.', artifacts: ['verification/spec-audit.md'] } },
    });
    // The writer spells an adopted file this way only when it adopts a child's
    // ending (custom-workflow.test.mjs): every other write naming one is refused.
    fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replace('verification/spec-audit.md', kept));
    // Gone from disk, the audit report is no declared file to name either.
    fs.rmSync(path.join(run.dir, 'verification/spec-audit.md'));

    const stopOf = options => options.find(option => option.effect === 'stop' || option.id === 'stop-development');
    assert.deepEqual(stopOf(checkpointOf(run, 'specification-approval').options).keeps, [kept], 'the field stays relative to the run');
    const request = JSON.parse(gateBrief(run, 'specification-approval', '--request').stdout);
    assert.deepEqual(stopOf(request.context.checkpoint.options).keeps, [kept], 'the driven request carries the field as it stands');

    const preview = stopOf(pickerOf(run, 'specification-approval', 'rich').options).description;
    assert.ok(preview.includes(`Kept: .maister/tasks/research/2026-01-05-sample-research/${report}`), preview);
    assert.ok(!preview.includes('../'), preview);
    assert.ok(!JSON.stringify(pickerOf(run, 'specification-approval', 'plain').options).includes('Kept:'), 'a labels-only picker shows no kept files');
  }
});

test('checkpoint: a stop risk, typed or written the old way, recommends stopping with its reason', t => {
  for (const stop of [{ risk: 'the spec contradicts itself on null', tag: 'stop' }, 'recommend stop: the spec contradicts itself on null']) {
    const run = atSpecGate(t, { risks: [stop] });
    const checkpoint = checkpointOf(run, 'specification-approval');
    assert.equal(checkpoint.recommended.option, 'stop-development');
    assert.equal(checkpoint.recommended.reason, 'the spec contradicts itself on null');
    assert.equal(checkpoint.ask, 'Approve specification?', 'with stopping recommended the ask still reads as a question about the work');
    const rich = pickerOf(run, 'specification-approval', 'rich');
    assert.equal(rich.options[0].id, 'stop-development');
    assert.match(rich.options[0].description, /^Why stop: The spec contradicts itself on null\. /);
    const plain = pickerOf(run, 'specification-approval', 'plain');
    assert.equal(plain.options[0].label, 'Stop here — the spec contradicts itself on null (Recommended)');
  }
});

/** Operator answers carrying the provenance an answer path writes, or none, or a kind that is not a string. */
function withActors() {
  const answer = (n, actor, extra = {}) => ({
    decision: `Answer ${n}`, by: 'operator', answered_by: 'marek', question_id: `q-${n}`,
    question: `Question ${n}?`, answer: `Answer ${n}`, recommended: `Answer ${n}`, as_recommended: true,
    ...(actor === undefined ? {} : { actor }), ...extra,
  });
  return {
    decisions: [
      { decision: 'Tags stay inside the store, one shared check for every entry point', by: 'run' },
      answer(1, { kind: 'person', id: 'marek' }),
      answer(2, { kind: 'person', id: 'marek' }),
      answer(3, { kind: 'delegate', id: 'cockpit' }),
      answer(4),
      answer(5, { kind: 42 }),
      answer(6, { kind: 'agent', id: 'reviewer' }, { recommended: 'Something else', as_recommended: false }),
    ],
  };
}

test('checkpoint: operator answers counted by actor kind, right after the count, a missing or odd kind as unknown', t => {
  const { operator } = checkpointOf(atSpecGate(t, withActors()), 'specification-approval').decisions;
  assert.deepEqual(Object.keys(operator), ['count', 'actors', 'not_recommended']);
  assert.equal(operator.count, 6);
  assert.deepEqual(operator.actors, { person: 2, delegate: 1, unknown: 2, agent: 1 });
});

test('checkpoint: a stretch with no operator answers carries no actors', t => {
  const run = atSpecGate(t, { decisions: [{ decision: 'Tags stay inside the store, one shared check for every entry point', by: 'run' }] });
  const { operator } = checkpointOf(run, 'specification-approval').decisions;
  assert.deepEqual(operator, { count: 0, not_recommended: [] });
});

test('checkpoint: each answer against the recommendation names its actor kind, not the actor', t => {
  const { operator } = checkpointOf(atSpecGate(t, withActors()), 'specification-approval').decisions;
  assert.deepEqual(operator.not_recommended, [{
    decision: 'Answer 6', question: 'Question 6?', answer: 'Answer 6', recommended: 'Something else',
    answered_by: 'marek', actor_kind: 'agent', node: 'spec-audit',
  }]);
  assert.ok(operator.not_recommended.every(each => !('actor' in each)));
});

test('checkpoint: the text a gate shows is the same with the actor grouping as without it', t => {
  const checkpoint = checkpointOf(atSpecGate(t, withActors()), 'specification-approval');
  const before = structuredClone(checkpoint);
  delete before.decisions.operator.actors;
  for (const each of before.decisions.operator.not_recommended) delete each.actor_kind;
  assert.notDeepEqual(before, checkpoint);
  const texts = cp => JSON.stringify([choicesLine(cp), moreDetails(cp), panelOfCheckpoint(cp), richPicker(cp), plainPicker(cp)]);
  assert.equal(texts(checkpoint), texts(before));
});

test('checkpoint: the text a gate shows never names the person who answered', t => {
  const checkpoint = checkpointOf(atSpecGate(t, withActors()), 'specification-approval');
  assert.ok(JSON.stringify(checkpoint).includes('marek'), 'the checkpoint record carries the answers');
  for (const text of [choicesLine(checkpoint), moreDetails(checkpoint), panelOfCheckpoint(checkpoint), richPicker(checkpoint), plainPicker(checkpoint)]) {
    assert.equal(JSON.stringify(text).includes('marek'), false, JSON.stringify(text).slice(0, 200));
  }
});

test('checkpoint: no headline falls back to the summary\'s first sentence', t => {
  const run = atSpecGate(t, { headline: undefined });
  const text = fs.readFileSync(run.state, 'utf8').replace(/^ {4}headline: .*\n/m, '');
  fs.writeFileSync(run.state, text);
  assert.equal(checkpointOf(run, 'specification-approval').headline, 'Revised as you asked: null now counts as a missing value.');
});

test('checkpoint: the last gate asks the same, and a skipped stretch lands on what actually runs', t => {
  const run = scratch(t);
  const definition = path.join(run.root, 'short.yml');
  fs.writeFileSync(definition, [
    'name: development', 'version: 1', 'nodes:',
    '  analysis: {uses: "direct:analysis", needs: []}',
    '  approval:', '    type: gate', '    needs: [analysis]', '    ask: "Analysis complete. Continue to the design?"',
    '    options: {go-on: continue, halt: stop}',
    '  design: {uses: "direct:design", needs: [approval], when: "${inputs.design}"}',
    'inputs:', '  design: {type: bool, required: false, default: false}', '',
  ].join('\n'));
  fs.writeFileSync(path.join(run.root, 'short.md'), '# Short — node prose\n\n## `analysis`\n\nA.\n\n## `design`\n\nD.\n');
  freeze(run, { definition });
  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'Answered.' } } });
  const checkpoint = checkpointOf(run, 'approval');
  assert.equal(checkpoint.ask, 'Analysis complete. Ready to go on?');
  assert.equal(checkpoint.next.end, true);
  assert.deepEqual(checkpoint.next.skipped.map(each => each.node), ['design']);
  assert.equal(checkpoint.options[0].consequence, 'Approves this and finishes the run.');
});

test('checkpoint: a step is named without an article, whatever its title\'s shape', t => {
  const run = scratch(t);
  walkTo(t, run, DEVELOPMENT, 'implementation-approval', [], { task_description: 'Tag the notes' }, {
    nodes: {
      'gap-analysis': { status: 'completed', values: { has_reproducible_defect: false, mockups_needed: false } },
      'specification-approval': { status: 'completed' },
    },
    node_summaries: { 'specification-approval': { decisions: [{ option: 'continue-to-planning' }] }, implementation: { status: 'completed', summary: 'Every group is done.' } },
  });
  // "Choosing the checks" opens with a gerund: an article in front read "the choosing the checks".
  const rich = pickerOf(run, 'implementation-approval', 'rich');
  assert.equal(rich.options[0].label, 'Continue to choosing the checks (Recommended)');
  assert.equal(rich.options[0].description, 'Accepts the change as made; the run goes on to check it.');
  assert.match(rich.options.find(option => option.id === 'stop-development').description, /Not run: \d+ later phases\.$/, 'a stop counts the phases it leaves, naming none');
  assert.doesNotMatch(JSON.stringify(rich), /the choosing/);
});

/** The specification gate of a run whose audit, the node the gate closes, recommends `option`, for `reason`. */
function atSpecGateRecommending(t, option, reason) {
  const run = scratch(t);
  walkTo(t, run, DEVELOPMENT, 'specification-approval', [], { task_description: 'Tag the notes' }, {
    nodes: {
      'ui-mockups': { status: 'skipped' },
      'mockup-approval': { status: 'skipped' },
    },
    node_summaries: { 'spec-audit': { status: 'completed', summary: 'The spec is written and audited.', recommends: { option, reason } } },
  });
  return run;
}

/**
 * The verification gate of a development run, the gate that decides the
 * browser checks with two continues, its verification node recommending
 * `option` for `reason`. Every earlier optional stretch is skipped, and user
 * documentation is on, so the continue past the browser checks lands on it.
 */
function atVerificationGateRecommending(t, option, reason) {
  const run = scratch(t);
  walkTo(t, run, DEVELOPMENT, 'verification-approval', [], { task_description: 'Tag the notes' }, {
    nodes: {
      'gap-analysis': { status: 'completed', values: { has_reproducible_defect: false, mockups_needed: false, risk_level: 'low' } },
      'tdd-red': { status: 'skipped' },
      'tdd-red-approval': { status: 'skipped' },
      'ui-mockups': { status: 'skipped' },
      'mockup-approval': { status: 'skipped' },
      'specification-approval': { status: 'completed' },
      'tdd-green': { status: 'skipped' },
      'verification-options': { status: 'completed', values: { user_docs_enabled: true } },
    },
    node_summaries: { 'specification-approval': { decisions: [{ option: 'continue-to-planning' }] }, verification: { status: 'completed', summary: 'Verified: every check passes.', recommends: { option, reason } } },
  });
  // The full suite ran, so nothing holds the recommendation back.
  write(run, { verification_context: { node: 'verification', attempt: 1, suite_run: 'passed' } });
  return run;
}

test('checkpoint: the gate that decides the browser checks names them in each continue and its Next, never in the ask', t => {
  const run = atVerificationGateRecommending(t, 'continue-to-browser-checks', 'Asked for when the run started');
  const ask = 'Approve verification?';
  const rich = pickerOf(run, 'verification-approval', 'rich');
  assert.equal(rich.question.split('\n').at(-1), `${ask} Type "details" for the full brief.`, 'two continues, the fix and a stop fill the picker, so More details is typed');
  assert.equal(rich.details, 'typed');
  assert.deepEqual(rich.options.map(option => option.id), ['continue-to-browser-checks', 'continue-past-verification', 'fix-findings', 'stop-development']);
  assert.equal(rich.options[0].label, 'Continue to the browser checks (Recommended)');
  assert.equal(rich.options[0].description, 'Accepts these results and has the change tried in a browser. Asked for when the run started.');
  assert.match(rich.question, /^Next \(continue to the browser checks\): Browser checks$/m);
  assert.equal(rich.options[1].label, 'Continue without browser checks');
  assert.equal(rich.options[1].description, 'Accepts these results without trying the change in a browser.');
  assert.match(rich.question, /^Next \(continue without browser checks\): User documentation \(skipping Browser checks\)$/m);
  const plain = pickerOf(run, 'verification-approval', 'plain');
  assert.equal(plain.question.split('\n').at(-1), ask, 'the plain question still ends with the ask');
  assert.match(plain.question, /^Next \(continue to the browser checks\): Browser checks$/m);
  assert.match(plain.question, /^Next \(continue without browser checks\): User documentation \(skipping Browser checks\)$/m);
  assert.equal(plain.options[0].label, 'Continue to the browser checks — Asked for when the run started (Recommended)');
  assert.equal(JSON.parse(gateBrief(run, 'verification-approval', '--request').stdout).question, ask);
  for (const question of [ask, plain.question.split('\n').at(-1)]) assert.doesNotMatch(question, /browser/i);
});

test('checkpoint: with the browser checks declined, the verification gate recommends going on without them', t => {
  const run = atVerificationGateRecommending(t, 'continue-past-verification', 'Declined when the run started');
  const checkpoint = checkpointOf(run, 'verification-approval');
  assert.deepEqual(checkpoint.recommended, { option: 'continue-past-verification', reason: 'Declined when the run started' });
  assert.equal(checkpoint.next.node, 'user-docs', 'the top-level Next is the recommended continue\'s walk');
  const rich = pickerOf(run, 'verification-approval', 'rich');
  assert.equal(rich.options[0].label, 'Continue without browser checks (Recommended)');
  assert.match(rich.question, /^Next \(continue without browser checks\): User documentation \(skipping Browser checks\)$/m);
  assert.equal(pickerOf(run, 'verification-approval', 'plain').options[0].label,
    'Continue without browser checks — Declined when the run started (Recommended)');
  // The driven summary carries neither Next line nor the recommendation; each continue's own next stays on its option.
  const line = gateBrief(run, 'verification-approval', '--oneline').stdout;
  assert.doesNotMatch(line, /Next|Recommended/);
  const nexts = Object.fromEntries(checkpoint.options.filter(option => option.next).map(option => [option.id, option.next.title]));
  assert.deepEqual(nexts, { 'continue-past-verification': 'User documentation', 'continue-to-browser-checks': 'Browser checks' });
});

test('plain: a recommendation reason shows whole when it fits, else its sentences that fit, else its clauses that fit, else whole; never an ellipsis; More details has it whole', t => {
  const planning = 'Continue to the implementation plan';
  const labelFor = reason => pickerOf(atSpecGateRecommending(t, 'continue-to-planning', reason), 'specification-approval', 'plain').options[0].label;
  // The reason a fixed width cut a few words before its end.
  const short = 'The audit found no validation or CSV contract gap the plan cannot carry into the work.';
  assert.equal(labelFor(short), `${planning} — ${short} (Recommended)`);
  const second = 'The audit read the specification against the codebase and placed every requirement, so nothing waits on a revise.';
  assert.equal(labelFor(`The audit found nothing open. ${second}`), `${planning} — The audit found nothing open. (Recommended)`,
    'cut at the end of the sentence that fits');
  assert.equal(labelFor(`It is cheap, e.g. a minute. ${second}`), `${planning} — It is cheap, e.g. a minute. (Recommended)`,
    'an abbreviation\'s full stop ends no sentence');
  const scope = 'The ordered list, add step and empty state can be drawn together for the existing Library; a separate specification is not needed to choose the design.';
  assert.equal(labelFor(scope), `${planning} — The ordered list, add step and empty state can be drawn together for the existing Library (Recommended)`,
    'cut before the last clause boundary that fits');
  const gap = 'The scope now defines exactly what the CSV contains, where to download it, and what happens when the Library list is empty.';
  assert.equal(labelFor(gap), `${planning} — The scope now defines exactly what the CSV contains, where to download it (Recommended)`,
    'cut before the last comma that fits');
  const long = `The audit placed ${'the specification and the codebase side by side '.repeat(2)}and then read every requirement first`;
  assert.equal(long.length, 150);
  assert.equal(labelFor(long), `${planning} — ${long} (Recommended)`, 'no boundary: kept whole, never cut at a word');
  for (const reason of [scope, gap, long]) assert.doesNotMatch(labelFor(reason), /…/);

  const run = atSpecGateRecommending(t, 'continue-to-planning', long);
  const details = pickerOf(run, 'specification-approval', 'plain').more_details;
  assert.match(details, new RegExp(`^Recommended \\(continue to the implementation plan\\): ${long}\\.$`, 'm'), 'More details carries the reason whole');
  assert.equal(pickerOf(run, 'specification-approval', 'rich').more_details, details, 'one full brief for both profiles');
});

test('plain: a stop reason shows whole when it fits; More details lists it whole under Open', t => {
  const why = 'The specification contradicts itself on what a null tag means in add() and in the filter';
  const run = atSpecGate(t, { risks: [{ risk: why, tag: 'stop' }] });
  const plain = pickerOf(run, 'specification-approval', 'plain');
  assert.equal(plain.options[0].label, `Stop here — ${why} (Recommended)`);
  assert.match(plain.more_details, new RegExp(`^- Recommends stopping: ${why.replace(/[()]/g, '\\$&')}$`, 'm'));
  assert.doesNotMatch(plain.more_details, /^Recommended \(/m, 'a stop recommends for a risk, listed with the risks');
});

test('plain: inline code reads without its backticks, the code kept; the rich options and More details keep the marks', t => {
  const run = atSpecGate(t, {
    headline: 'The spec adds `byTag(tag)` and `toCsv()` and keeps the old API.',
    recommends: { option: 'continue-to-planning', reason: 'The `byTag()` contract is settled' },
    decisions: [
      { decision: 'Preserve `list()` as text values in insertion order', by: 'run' },
      { decision: 'Keep ``a`b`` tags as written; it`s the caller\'s call', by: 'run' },
    ],
    risks: [
      { risk: 'The `toCsv()` export escapes nothing', tag: 'open', change: 'Quote every field in `toCsv()`' },
      { risk: '`add()` accepts a string as tags', tag: 'open', change: 'Refuse a non-array `tags`' },
    ],
  });
  const plain = pickerOf(run, 'specification-approval', 'plain');
  assert.match(plain.question, /^Done: The spec adds byTag\(tag\) and toCsv\(\) and keeps the old API\.$/m);
  assert.match(plain.question, /^- Preserve list\(\) as text values in insertion order — specification audit$/m);
  assert.match(plain.question, /^- Keep a`b tags as written; it`s the caller's call — specification audit$/m, 'a double-backtick span keeps its code; an unpaired backtick stays');
  assert.match(plain.question, /^- The toCsv\(\) export escapes nothing$/m);
  assert.equal(plain.options[0].label, 'Continue to the implementation plan — The byTag() contract is settled (Recommended)');
  const revise = plain.options.find(option => option.id === 'revise-specification');
  assert.deepEqual(revise.note_question.options.map(option => option.label), [
    'The toCsv() export escapes nothing — Quote every field in toCsv()',
    'add() accepts a string as tags — Refuse a non-array tags',
  ]);
  assert.doesNotMatch(JSON.stringify(plain.options) + plain.question.replace('a`b', '').replace('it`s', ''), /`/, 'no other backtick anywhere the plain picker shows');

  assert.match(plain.more_details, /- Preserve `list\(\)` as text values/, 'More details is written out as a message, read as markdown');
  const rich = pickerOf(run, 'specification-approval', 'rich');
  assert.match(rich.question, /^- Preserve list\(\) as text values/m, 'the question, printed as typed, drops the marks too');
  assert.equal(rich.options.find(option => option.id === 'revise-specification').note_question.options[0].label, 'The `toCsv()` export escapes nothing');
});

test('unmarked: drops each code span\'s backticks and keeps its code', () => {
  for (const [text, plain] of [
    ['Preserve `list()` as text', 'Preserve list() as text'],
    ['`a` and `b`', 'a and b'],
    ['``a`b`` done', 'a`b done'],
    ['`` `x` ``', '`x`'],
    ['it`s fine', 'it`s fine'],
    ['`one\ntwo`', '`one\ntwo`'],
    ['no code', 'no code'],
  ]) assert.equal(unmarked(text), plain, JSON.stringify(text));
});

test('checkpoint: the per-continue Next lines come in the options\' order on every surface, the recommended first', t => {
  for (const [option, first, second] of [
    ['continue-to-browser-checks', 'continue to the browser checks', 'continue without browser checks'],
    ['continue-past-verification', 'continue without browser checks', 'continue to the browser checks'],
  ]) {
    const run = atVerificationGateRecommending(t, option, 'Asked for when the run started');
    const plain = pickerOf(run, 'verification-approval', 'plain');
    const nexts = text => text.split('\n').filter(line => line.startsWith('Next (')).map(line => line.slice(6, line.indexOf('):')));
    assert.deepEqual(nexts(plain.question), [first, second], `${option}: the plain glance`);
    assert.deepEqual(plain.options.filter(each => each.id.startsWith('continue')).map(each => each.id)[0], option, `${option}: the options`);
    assert.deepEqual(nexts(plain.more_details), [first, second], `${option}: More details`);
    assert.deepEqual(nexts(gateBrief(run, 'verification-approval').stdout), [first, second], `${option}: the text brief`);
    // The driven summary carries no Next line; the request lists the continues in the same order, the recommended first.
    assert.doesNotMatch(gateBrief(run, 'verification-approval', '--oneline').stdout, /Next/, `${option}: the oneline`);
    const request = JSON.parse(gateBrief(run, 'verification-approval', '--request').stdout);
    assert.deepEqual(request.options.filter(each => each.effect === 'continue').map(each => each.id),
      [option, option === 'continue-past-verification' ? 'continue-to-browser-checks' : 'continue-past-verification'], `${option}: the request`);
  }
});

// ---------------------------------------------------------------------------
// the projections reproduce the designed layouts
// ---------------------------------------------------------------------------

const SPEC_GLANCE = [
  'Done: The revised spec makes null mean "not given" for tags and list, and keeps 11 requirements: tags with addTag/removeTag, the all-of filter, toCsv and both copy-leak fixes.',
  'Found: Revised as you asked: null now counts as a missing value. Everything else is unchanged.',
  'Next: Implementation planning',
  'Review: implementation/spec.md (HTML beside it), analysis/requirements.md',
  'Open risks:',
  '- A null element inside the filter array still throws',
  '- addTag(id, null) throws',
  'Decided by the run:',
  '- Tags stay inside the store, one shared check for every entry point — specification audit',
  '- toCsv is a separate function exported from the package — specification audit',
  '- update() returns a copy and the notes Map leaves the store object — specification audit',
  'You made 9 choices; 1 differs from the recommendation: CSV line endings, strict \\r\\n.',
];

test('rich: the specification gate renders as designed — the glance, then the ask, in the question; each option says what it does', t => {
  const run = atSpecGate(t);
  const rich = pickerOf(run, 'specification-approval', 'rich');
  assert.equal(rich.header, 'Spec');
  // The question is the labels-only picker's: the glance, then the ask last.
  assert.equal(rich.question, pickerOf(run, 'specification-approval', 'plain').question);
  assert.ok(rich.question.length <= QUESTION_MAX, `${rich.question.length}`);
  assert.doesNotMatch(rich.question, /breaking changes|formula guard|→/, 'no trade-off at the glance, and no risk\'s change');
  // One continue, a revise and a stop leave the fourth slot to More details.
  assert.equal(rich.details, 'option');
  assert.deepEqual(rich.options.map(option => option.label), [
    'Continue to the implementation plan (Recommended)', 'Revise the specification', 'Stop here', 'More details',
  ]);
  assert.ok(rich.options.every(option => !('preview' in option)), 'no option carries a preview');
  const [focused, revise, stop, details] = rich.options;
  assert.equal(focused.description, `Approves what will be built; the run goes on to plan the work in steps. ${PLANNING_REASON}.`, 'the consequence carries the reason once');
  for (const other of [revise, stop]) assert.doesNotMatch(other.description, /Why recommended/, 'only the recommended option says why');
  assert.equal(revise.description, 'Sends the specification back with your note, then asks you again.');
  assert.deepEqual(revise.note_question, {
    header: 'Revise',
    question: 'What should change? Sends the specification back with your note, then asks you again.',
    multi_select: true,
    options: [
      { label: 'A null element inside the filter array still throws', description: 'Treat a null element in the filter like a missing tag' },
      { label: 'addTag(id, null) throws', description: 'Keep addTag(id, null) a no-op instead of throwing' },
    ],
  });
  assert.match(stop.description, /^Ends the run here\. Kept: \.maister\/tasks\/development\/2026-01-05-sample\/implementation\/spec\.md, \.maister\/tasks\/development\/2026-01-05-sample\/analysis\/requirements\.md and the dashboard\.( Not run: \d+ later phases\.)?$/);
  for (const option of rich.options) assert.ok(option.description.length <= DESCRIPTION_MAX, `${option.id}: ${option.description.length}`);
  assert.equal(details.id, 'more-details');
  assert.match(rich.more_details, /\*\*Open\*\*\n- A null element inside the filter array still throws → Treat a null element/);
  assert.match(rich.more_details, /\*\*Trade-offs accepted\*\*\n- Two breaking changes ship under 1\.0\.0/);
});

test('plain: the specification gate renders as designed — the glance, then the ask last; titles carry consequences', t => {
  const plain = pickerOf(atSpecGate(t), 'specification-approval', 'plain');
  assert.equal(plain.header, 'Approve specification', 'a form property takes the gate\'s own title, never the short chip');
  // One continue, so one Next line, unnamed.
  const glance = SPEC_GLANCE.map(line => line.replace('(HTML beside it)', '(HTML: spec.html)'));
  assert.equal(plain.question, [...glance, 'Approve specification?'].join('\n'));
  assert.deepEqual(plain.options.map(option => option.label), [
    `Continue to the implementation plan — ${PLANNING_REASON} (Recommended)`,
    'Revise the specification — Sends the specification back with your note, then asks you again.',
    'Stop here — keeps everything written so far',
    'More details',
  ]);
  assert.ok(plain.question.length <= 1000);
});

test('rich and plain: a gate with two continues gives each its own Next, named by its label in the options\' order', t => {
  const reason = 'The change adds a page; driving it in a browser catches what the reviews cannot';
  const run = atVerificationGateRecommending(t, 'continue-to-browser-checks', reason);
  const rich = pickerOf(run, 'verification-approval', 'rich');
  const [focused, other] = rich.options;
  assert.equal(focused.id, 'continue-to-browser-checks');
  assert.equal(other.id, 'continue-past-verification');
  assert.match(rich.question, /^Next \(continue to the browser checks\): Browser checks$/m);
  assert.match(rich.question, /^Next \(continue without browser checks\): User documentation \(skipping Browser checks\)$/m, 'each continue names where it leads');
  const plain = pickerOf(run, 'verification-approval', 'plain');
  assert.equal(plain.question, [
    'Done: Verified: every check passes.',
    'Next (continue to the browser checks): Browser checks',
    'Next (continue without browser checks): User documentation (skipping Browser checks)',
    'Approve verification?',
  ].join('\n'));
  assert.deepEqual(plain.options.map(option => option.label), [
    `Continue to the browser checks — ${reason} (Recommended)`,
    'Continue without browser checks',
    'Fix the findings first — Sends the findings back with your note to be fixed and checked again, then asks you again.',
    'Stop here — keeps everything written so far',
    'More details',
  ]);
});

test('rich: the research convergence gate recommending no design goes on to what runs, skipping the design', t => {
  const run = scratch(t);
  const titles = overlay(t, 'research', ['display:', '  titles:', '    completion: "Final summary"']);
  walkTo(t, run, RESEARCH, 'convergence-approval', [titles], { question: 'Can the store corrupt a note?' }, {
    node_summaries: {
      'foundation-approval': { answer: 'continue-to-brainstorming' },
      'solution-convergence': {
        status: 'completed',
        recommends: { option: 'finish-without-design', reason: 'Design declined when the run started' },
        headline: 'The nine decision areas add up to one 2.0.0 release that is projected to close every path that can corrupt a stored note.',
        summary: 'Converged on nine areas.',
        decisions: [
          { decision: 'Ship every change together as one 2.0.0 release', by: 'run' },
          ...Array.from({ length: 10 }, (_, index) => ({ decision: `Area ${index + 1}: the recommended alternative`, by: 'operator', as_recommended: true })),
        ],
        risks: [{ risk: 'The path-closure projection has not been run', tag: 'open' }],
      },
    },
  });
  const rich = pickerOf(run, 'convergence-approval', 'rich');
  assert.equal(rich.header, 'Solutions');
  // Two continues, the revise and the stop fill the picker, so More details is typed.
  const glance = rich.question.split('\n');
  assert.equal(glance.at(-1), 'Approve brainstorming? Type "details" for the full brief.');
  assert.equal(glance[0], 'Done: The nine decision areas add up to one 2.0.0 release that is projected to close every path that can corrupt a stored note.');
  assert.equal(glance[1], 'Found: Converged on nine areas.');
  assert.match(glance[2], /^Next \(continue to final summary\): Final summary \(skipping .*High-level design.*\)$/);
  assert.ok(glance.includes('- Ship every change together as one 2.0.0 release — solution convergence'));
  assert.equal(glance.at(-2), 'You made 10 choices, all as recommended.');
  assert.ok(glance.indexOf('- The path-closure projection has not been run') < glance.indexOf('- Ship every change together as one 2.0.0 release — solution convergence'),
    'the open risk comes ahead of the decision');
  // The recommended continue is the one that finishes without the design, and says what the answer leads to.
  assert.equal(rich.options[0].label, 'Continue to final summary (Recommended)');
  assert.equal(rich.options[0].description, 'Accepts the chosen approaches as the result; the research ends with them. Design declined when the run started.');
  const plain = pickerOf(run, 'convergence-approval', 'plain');
  assert.equal(plain.options.find(option => option.id === 'revise-convergence').label,
    'Ask the decision areas again — Asks you the decision areas again with your note, then returns here.');
});

test('rich: the research convergence gate recommends the design when nothing names another, and each continue says what it leads to', t => {
  const run = scratch(t);
  walkTo(t, run, RESEARCH, 'convergence-approval', [], { question: 'Can the store corrupt a note?' }, {
    node_summaries: {
      'foundation-approval': { answer: 'continue-to-brainstorming' },
      'solution-convergence': { status: 'completed', summary: 'Converged on nine areas.' },
    },
  });
  const rich = pickerOf(run, 'convergence-approval', 'rich');
  assert.deepEqual(rich.options.slice(0, 2).map(option => [option.label, option.description]), [
    ['Continue to the design (Recommended)', 'Accepts the chosen approaches; the run goes on to design a solution from them.'],
    ['Continue to final summary', 'Accepts the chosen approaches as the result; the research ends with them.'],
  ]);
});

test('glance: open risks come ahead of the decisions, which give way first when the room runs short', t => {
  const decisions = Array.from({ length: 4 }, (_, index) => ({ decision: `Audit finding ${index + 1} holds for every entry point`, by: 'audit' }));
  const risks = [
    { risk: 'The type module setting may break the build script', tag: 'open', change: 'Check the build script under the module setting' },
    { risk: 'Test discovery depends on the file name only', tag: 'open', change: 'Name the discovery rule in the spec' },
    { risk: 'The README example was stale', tag: 'resolved' },
  ];
  const run = atSpecGate(t, { decisions, risks });
  const glance = pickerOf(run, 'specification-approval', 'rich').question.split('\n');
  assert.ok(glance.join('\n').length <= QUESTION_MAX, glance.join('\n'));
  const at = text => glance.indexOf(text);
  assert.ok(at('Open risks:') > -1, glance.join('\n'));
  assert.ok(at('- The type module setting may break the build script') > at('Open risks:'));
  assert.ok(at('- Test discovery depends on the file name only') > -1);
  const heading = glance.find(line => line.startsWith('Decided by the audit'));
  assert.ok(at(heading) > at('- Test discovery depends on the file name only'), 'the decisions come after the risks');
  assert.match(heading, /^Decided by the audit (\(\+\d+ more under More details\):|: 4 decisions, under More details\.)$/);
  assert.ok(!glance.some(line => /README example|→/.test(line)), 'neither a settled risk nor a risk\'s change at the glance');

  // The plain profile lists them in the same order, its lines not rationed.
  const question = pickerOf(run, 'specification-approval', 'plain').question.split('\n');
  const decided = question.findIndex(line => line.startsWith('Decided by the audit'));
  assert.ok(question.indexOf('- Test discovery depends on the file name only') > -1);
  assert.ok(question.indexOf('- Test discovery depends on the file name only') < decided);
  assert.ok(question.includes('- Audit finding 3 holds for every entry point — audit'));
});

test('glance: a stop risk leads the risks, and the risks past three are counted', t => {
  const risks = [
    ...Array.from({ length: 4 }, (_, index) => ({ risk: `Open risk ${index + 1}`, tag: 'open', change: `Settle risk ${index + 1}` })),
    { risk: 'The guide documents a removed command', tag: 'stop' },
  ];
  const glance = pickerOf(atSpecGate(t, { decisions: [], risks }), 'specification-approval', 'rich')
    .question.split('\n');
  const from = glance.findIndex(line => line.startsWith('Open risks'));
  assert.deepEqual(glance.slice(from, from + 4), [
    'Open risks (+2 more under More details):',
    '- Recommends stopping: The guide documents a removed command',
    '- Open risk 1',
    '- Open risk 2',
  ]);
});

test('glance: the heading names who settled what it lists — an audit, defaults, or the run beside them', t => {
  // No risk beside them, so every decision has the room to be listed under its heading.
  const headings = decisions => pickerOf(atSpecGate(t, { decisions, risks: [] }), 'specification-approval', 'rich').question
    .split('\n').find(line => /^(Decided|Taken) by/.test(line));
  assert.equal(headings([{ decision: 'Null filter elements are rejected', by: 'audit' }]), 'Decided by the audit:');
  assert.equal(headings([{ decision: 'Run the audit', by: 'default' }]), 'Taken by default:');
  assert.equal(headings([{ decision: 'Patch the tokenizer', by: 'run' }, { decision: 'Null filter elements are rejected', by: 'audit' }]),
    'Decided by the run and the audit:');
  assert.equal(headings([{ decision: 'Patch the tokenizer', by: 'run' }, { decision: 'Run the audit', by: 'default' }]),
    'Decided by the run, or by default:');
});

test('glance: each decision the run made names the step that settled it, never "analysis" for all', t => {
  const run = scratch(t);
  walkTo(t, run, DEVELOPMENT, 'verification-approval', [], { task_description: 'Tag the notes' }, {
    nodes: {
      'gap-analysis': { status: 'completed', values: { has_reproducible_defect: false, mockups_needed: false } },
      'specification-approval': { status: 'completed' },
      'tdd-green': { status: 'skipped' },
      'verification-options': { status: 'completed', values: { user_docs_enabled: false } },
    },
    node_summaries: {
      'specification-approval': { decisions: [{ option: 'continue-to-planning' }] },
      'verification-options': {
        status: 'completed', summary: 'Completeness, tests and all four reviews.',
        decisions: [{ decision: 'Browser checks are off: the change has no screen', by: 'run' }],
      },
      verification: {
        status: 'completed', headline: 'Three fixes and one re-check: 35 of 35 tests pass.', summary: 'Verified.',
        decisions: [
          { decision: 'Fixed the tag methods crashing on a note stored without tags', by: 'run' },
          { decision: 'The repeated missing-note lookup is one helper', by: 'audit' },
        ],
      },
    },
  });
  const rich = pickerOf(run, 'verification-approval', 'rich');
  const glance = rich.question.split('\n');
  assert.ok(glance.includes('Decided by the run and the audit:'), glance.join('\n'));
  assert.ok(glance.includes('- Fixed the tag methods crashing on a note stored without tags — verification'), glance.join('\n'));
  assert.ok(glance.includes('- Browser checks are off: the change has no screen — choosing the checks'), glance.join('\n'));
  assert.ok(glance.includes('- The repeated missing-note lookup is one helper — audit'), glance.join('\n'));
  assert.ok(rich.more_details.includes('- Fixed the tag methods crashing on a note stored without tags — verification'));
  assert.doesNotMatch(rich.question + rich.more_details, /— analysis/);
});

test('glance: a plan decision names the planning step on every surface, never the analysis', t => {
  const run = scratch(t);
  walkTo(t, run, DEVELOPMENT, 'planning-approval', [], { task_description: 'Tag the notes' }, {
    nodes: {
      'gap-analysis': { status: 'completed', values: { has_reproducible_defect: false, mockups_needed: false } },
      'specification-approval': { status: 'completed' },
    },
    node_summaries: {
      'specification-approval': { decisions: [{ option: 'continue-to-planning' }] },
      planning: {
        status: 'completed', headline: 'Three task groups, run one after another.', summary: 'Planned.',
        decisions: [{ decision: 'No parallel waves: every group edits the store module', by: 'run' }],
      },
    },
  });
  const line = '- No parallel waves: every group edits the store module — implementation planning';
  const rich = pickerOf(run, 'planning-approval', 'rich');
  assert.ok(rich.question.split('\n').includes(line), rich.question);
  assert.ok(pickerOf(run, 'planning-approval', 'plain').question.split('\n').includes(line));
  assert.ok(rich.more_details.includes(line));
  assert.doesNotMatch(rich.question + rich.more_details, /— analysis/);
});

test('note question: what should change, with what re-runs and how often, the same words in both profiles', t => {
  const run = atSpecGate(t);
  const rich = pickerOf(run, 'specification-approval', 'rich').options.find(option => option.effect === undefined && option.note);
  const plain = pickerOf(run, 'specification-approval', 'plain').options.find(option => option.note);
  assert.equal(plain.note_question.question, rich.note_question.question);
  assert.equal(plain.note_question.header, 'Revise');
  assert.equal(plain.note_question.multi_select, true);
  // A title-only form carries each note whole, once.
  assert.deepEqual(plain.note_question.options, rich.suggestions.map(each => ({ label: each.note })));
  assert.ok(rich.note_question.options.every(each => !/Recommended/.test(each.label)), 'no suggestion is marked recommended');
});

// ---------------------------------------------------------------------------
// the driven request
// ---------------------------------------------------------------------------

test('request: the whole gate request, its summary the one-line form, its artifacts the review list, its checkpoint beside', t => {
  const run = atSpecGate(t);
  const result = gateBrief(run, 'specification-approval', '--request');
  assert.equal(result.code, 0, result.stderr);
  const request = JSON.parse(result.stdout);
  assert.deepEqual(Object.keys(request), ['node', 'kind', 'gate_kind', 'question', 'opening', 'first_risk', 'context', 'options', 'multi_select', 'evidence']);
  assert.equal(request.gate_kind, request.context.checkpoint.gate_kind, 'the request repeats the checkpoint\'s gate kind');
  assert.deepEqual(request.evidence, request.context.checkpoint.evidence, 'the request repeats the checkpoint\'s evidence');
  for (const key of ['version', 'asked_at', 'answer']) assert.equal(Object.hasOwn(request, key), false, `${key} is the writer's`);
  assert.equal(request.kind, 'gate');
  assert.equal(request.question, 'Approve specification?');
  assert.equal(request.context.summary, gateBrief(run, 'specification-approval', '--oneline').stdout.trimEnd());
  assert.deepEqual(request.context.artifacts, ['implementation/spec.md', 'analysis/requirements.md']);
  assert.deepEqual(request.context.checkpoint, checkpointOf(run, 'specification-approval'));
  assert.deepEqual(request.options.map(option => [option.id, option.effect]), [
    ['continue-to-planning', 'continue'], ['revise-specification', 'revise'], ['stop-development', 'stop'],
  ]);
  assert.equal(request.options[0].recommended, true);
  assert.equal(request.options[0].description, `Approves what will be built; the run goes on to plan the work in steps. ${PLANNING_REASON}.`);
  assert.ok(request.options.slice(1).every(option => !option.recommended));
  assert.equal(request.options[1].note, true);
  assert.ok(request.options[1].suggestions.length >= 2);
  for (const suggestion of request.options[1].suggestions) {
    assert.deepEqual(Object.keys(suggestion), ['label', 'note', 'recommended'], 'a request suggestion carries the gate contract keys only');
  }
  assert.equal(request.multi_select, false);
});

test('oneline: each decision says who settled it and each risk what it is', t => {
  const line = gateBrief(atSpecGate(t), 'specification-approval', '--oneline').stdout;
  assert.match(line, /Decisions: run: Tags stay inside the store/);
  assert.match(line, /operator: CSV line endings, strict/);
  assert.match(line, /Risks: open: A null element inside the filter array still throws → Treat/);
  assert.match(line, /tradeoff: Two breaking changes ship under 1\.0\.0/);
});

test('checkpoint and request: read-only, and refused beside another form', t => {
  const run = atSpecGate(t);
  const before = fs.readFileSync(run.state, 'utf8');
  gateBrief(run, 'specification-approval', '--checkpoint');
  gateBrief(run, 'specification-approval', '--request');
  assert.equal(fs.readFileSync(run.state, 'utf8'), before);
  const both = gateBrief(run, 'specification-approval', '--checkpoint', '--json');
  assert.equal(both.code, 2);
  assert.match(both.stderr, /one form at most/);
});

// ---------------------------------------------------------------------------
// the panel above the question
// ---------------------------------------------------------------------------

/**
 * The rows a panel line costs and the rows a panel may fill, as Claude Code was
 * measured to count them: one row per line plus one per forty characters, twelve
 * in all around the question, two of them the panel's border.
 */
const rows = line => 1 + Math.floor(line.length / 40);
const PANEL_ROWS = 10;

function panelOf(run) {
  return JSON.parse(fs.readFileSync(path.join(run.dir, 'display/next.json'), 'utf8'));
}

function assertFits(glance) {
  assert.ok(glance.length > 0);
  for (const line of glance) {
    assert.equal(typeof line, 'string');
    assert.doesNotMatch(line, /[\r\n]/);
    assert.ok(line.trim() !== '');
  }
  const used = glance.reduce((sum, line) => sum + rows(line), 0);
  assert.ok(used <= PANEL_ROWS, `${used} rows: ${JSON.stringify(glance)}`);
}

test('panel: the brief writes the checkpoint at a glance, for the question it belongs to', t => {
  const run = atSpecGate(t);
  const rich = pickerOf(run, 'specification-approval', 'rich');
  const panel = panelOf(run);
  assert.deepEqual(Object.keys(panel), ['version', 'kind', 'node', 'header', 'question', 'glance', 'checkpoint', 'open_risks', 'parts', 'run_dir']);
  assert.equal(panel.version, 1);
  assert.equal(panel.kind, 'gate');
  assert.equal(panel.node, 'specification-approval');
  assert.equal(panel.header, rich.header);
  assert.equal(panel.question, rich.question, 'the question the session asks, verbatim');
  assert.match(panel.glance[0], /^Checkpoint \d+\/\d+ · Approve specification$/, 'titled by what the gate decides');
  assert.match(panel.glance[1], /^The revised spec makes null mean "not given"/);
  // Three decisions the run made and the user's own nine choices.
  assert.equal(panel.glance[2], 'Decided: 12 · open risks: 2');
  assert.match(rich.question, /You made 9 choices/);
  assert.equal(panel.glance[3], 'Next: Implementation planning');
  assert.match(panel.glance[4], /^Review: .*implementation\/spec\.md/);
  assertFits(panel.glance);
});

/** The rows a panel drawn from the labelled parts costs: a label, a space and the text, the files two spaces apart. */
function partsRows(parts) {
  return parts.reduce((sum, part) => {
    if (part.key === 'review') return sum + rows(`${part.label} ${part.files.map(file => file.label).join('  ')}${part.more ? `  +${part.more} more` : ''}`);
    if (part.key === 'counts') return sum + rows(`${part.label} ${part.text}${part.fixed ? ` · ${part.fixed} fixed` : ''} · ${part.risks}`);
    return sum + rows(`${part.label} ${part.text}`);
  }, 0);
}

test('panel: the parts carry each label apart from its text, and each review file as a file:// link', t => {
  const run = atSpecGate(t);
  assert.equal(gateBrief(run, 'specification-approval', '--json').code, 0);
  const panel = panelOf(run);
  const byKey = Object.fromEntries(panel.parts.map(part => [part.key, part]));
  assert.deepEqual(panel.parts.map(part => part.key), ['title', 'headline', 'counts', 'next', 'review']);
  assert.match(byKey.title.label, /^Checkpoint \d+ of \d+$/);
  assert.equal(byKey.title.text, 'Approve specification');
  assert.equal(`Checkpoint ${panel.checkpoint.index} of ${panel.checkpoint.total}`, byKey.title.label);
  assert.equal(byKey.headline.label, 'Done');
  assert.match(byKey.headline.text, /^The revised spec makes null mean "not given"/);
  assert.deepEqual(byKey.counts, { key: 'counts', label: 'Decided', text: '12', risks: '2 open risks', open: 2, fixed: 0 });
  assert.equal(panel.open_risks, 2);
  assert.deepEqual(byKey.next, { key: 'next', label: 'Next', text: 'Implementation planning' });
  assert.equal(byKey.review.label, 'Review');
  const spec = byKey.review.files.find(file => file.path === 'implementation/spec.md');
  assert.ok(spec, JSON.stringify(byKey.review));
  assert.equal(spec.label, 'spec.md');
  assert.equal(spec.href, pathToFileURL(path.join(run.dir, 'implementation/spec.md')).href);
  assert.equal(panel.run_dir, run.dir);
  assert.ok(partsRows(panel.parts) <= PANEL_ROWS);
});

test('panel: the parts hold to the rows too, the review files that do not fit counted as more', () => {
  const long = (word, n) => Array.from({ length: n }, (_, index) => `${word}${index}`).join(' ');
  const checkpoint = {
    ask: 'Ready to go on?',
    header: 'Spec',
    headline: long('headline', 40),
    progress: { checkpoint: 2, checkpoints_max: 10 },
    closed: [{ title: 'Specification' }],
    next: { title: 'Specification audit' },
    review: Array.from({ length: 8 }, (_, index) => ({ path: `implementation/document-number-${index}.md` })),
    decisions: { run: [], audit: [], default: [], operator: { count: 0, not_recommended: [] } },
    risks: { open: [{ risk: 'one' }] },
    options: [{ id: 'continue', label: 'Continue', effect: 'continue', recommended: true, consequence: 'Goes on.' }],
  };
  const { parts } = panelOfCheckpoint(checkpoint);
  assert.ok(partsRows(parts) <= PANEL_ROWS, JSON.stringify(parts));
  const review = parts.find(part => part.key === 'review');
  assert.ok(review.files.length >= 1 && review.more > 0, JSON.stringify(review));
  assert.equal(review.files.length + review.more, 8);
  assert.ok(parts.find(part => part.key === 'headline').text.endsWith('…'));
  assert.deepEqual(parts.find(part => part.key === 'counts'), { key: 'counts', label: 'Decided', text: '0', risks: '1 open risk', open: 1, fixed: 0 });
});

test('panel: the user\'s own choices count as decided, as the glance counts them', () => {
  const checkpoint = {
    ask: 'Design direction ready. Continue?',
    header: 'Direction',
    headline: 'The direction is chosen across four areas.',
    progress: { checkpoint: 2, checkpoints_max: 3 },
    closed: [{ title: 'Converge on a direction' }],
    next: { title: 'Final screens' },
    review: [],
    decisions: { run: [], audit: [], default: [], operator: { count: 4, not_recommended: [] } },
    risks: {},
    options: [{ id: 'continue', label: 'Continue', effect: 'continue', recommended: true, consequence: 'Goes on.' }],
  };
  const panel = panelOfCheckpoint(checkpoint);
  assert.ok(panel.glance.includes('Decided: 4 · open risks: 0'), panel.glance.join('\n'));
  assert.equal(panel.parts.find(part => part.key === 'counts').text, '4');
  assert.match(richPicker(checkpoint).question, /You made 4 choices, all as recommended\./);

  // The run's own decisions add to them.
  checkpoint.decisions.run = [{ node: 'convergence', decision: 'Order by priority' }];
  assert.equal(panelOfCheckpoint(checkpoint).parts.find(part => part.key === 'counts').text, '5');
});

test('panel: a step title is cut only when its rows truly run out', () => {
  const checkpoint = title => ({
    ask: 'Ready to go on?',
    header: 'Plan',
    headline: 'The plan has four groups.',
    progress: { checkpoint: 6, checkpoints_max: 10 },
    closed: [{ title }],
    next: { title: 'Implementation' },
    review: [],
    decisions: { run: [], audit: [], default: [], operator: { count: 0, not_recommended: [] } },
    risks: {},
    options: [{ id: 'continue', label: 'Continue', effect: 'continue', recommended: true, consequence: 'Goes on.' }],
  });
  const whole = panelOfCheckpoint(checkpoint('Implementation planning'));
  assert.deepEqual(whole.parts[0], { key: 'title', label: 'Checkpoint 6 of 10', text: 'Implementation planning' });
  assert.equal(whole.glance[0], 'Checkpoint 6/10 · Implementation planning');
  assert.ok(partsRows(whole.parts) <= PANEL_ROWS);
  const long = panelOfCheckpoint(checkpoint(`Implementation planning ${'and more '.repeat(10)}`));
  assert.ok(long.parts[0].text.endsWith('…'), long.parts[0].text);
  assert.ok(long.glance[0].endsWith('…'), long.glance[0]);
  assert.ok(partsRows(long.parts) <= PANEL_ROWS);
  assertFits(long.glance);
});

test('panel: every form writes the same panel', t => {
  const run = atSpecGate(t);
  const file = path.join(run.dir, 'display/next.json');
  const panels = [[], ['--oneline'], ['--json'], ['--json', '--picker=plain'], ['--checkpoint'], ['--request']].map(flags => {
    fs.rmSync(file, { force: true });
    const result = gateBrief(run, 'specification-approval', ...flags);
    assert.equal(result.code, 0, result.stderr);
    return panelOf(run);
  });
  for (const panel of panels.slice(1)) assert.deepEqual(panel, panels[0]);
});

test('panel: a gate whose every text runs long still fits the rows above the question', t => {
  const long = (word, n) => Array.from({ length: n }, (_, index) => `${word}${index}`).join(' ');
  const paths = Array.from({ length: 12 }, (_, index) => `implementation/a-rather-long-directory-name/document-number-${index}.md`);
  const run = atSpecGate(t, {
    headline: long('headline', 24).slice(0, 219),
    decisions: Array.from({ length: 50 }, (_, index) => ({ decision: long(`decision${index}-`, 30), by: 'run' })),
    risks: Array.from({ length: 30 }, (_, index) => ({ risk: long(`risk${index}-`, 20), tag: 'open' })),
    artifacts: paths.map(file => ({ path: file, label: long('label', 10), html: null, role: 'review' })),
  });
  for (const file of paths) onDisk(run, file);
  gateBrief(run, 'specification-approval', '--json');
  const { glance } = panelOf(run);
  assertFits(glance);
  assert.match(glance[0], /^Checkpoint /);
  assert.ok(glance.some(line => line.endsWith('…')), 'what does not fit is cut, and the cut is marked');
});

test('panel: a gate with no headline of its own fits too', t => {
  const run = atSpecGate(t, { headline: undefined });
  gateBrief(run, 'specification-approval');
  assertFits(panelOf(run).glance);
});

test('panel: one that cannot be written is a stderr warning; the brief prints as it would', t => {
  const run = atSpecGate(t);
  const expected = gateBrief(run, 'specification-approval', '--json').stdout;
  fs.rmSync(path.join(run.dir, 'display/next.json'));
  fs.mkdirSync(path.join(run.dir, 'display/next.json'));
  const result = gateBrief(run, 'specification-approval', '--json');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, expected);
  assert.deepEqual(JSON.parse(result.stdout).warnings, [], 'nothing for the asking model to relay');
  assert.match(result.stderr, /^warning: display\/next\.json was not written \(display-unwritable: .*\); the brief is unaffected$/m);
});

test('panel: the write that answers the gate removes it', t => {
  const run = atSpecGate(t);
  gateBrief(run, 'specification-approval', '--json');
  assert.ok(fs.existsSync(path.join(run.dir, 'display/next.json')));
  write(run, { nodes: { 'specification-approval': { status: 'completed' } } });
  assert.equal(fs.existsSync(path.join(run.dir, 'display/next.json')), false);
});

// ---------------------------------------------------------------------------
// what the run fixed: apart from what it decided
// ---------------------------------------------------------------------------

const FIXES = [
  { finding: 'add() read the caller\'s tag array twice', change: 'add() reads it once' },
  { finding: 'No test pinned the read-once check', change: 'Added one' },
];

/**
 * A development run paused at `verification-approval`, the verification node's
 * closing summary `verification` on top: what its fix loop applied in
 * `fixes_applied`, and what the reviews settled in `decisions`.
 */
function atVerificationGate(t, verification) {
  const run = scratch(t);
  walkTo(t, run, DEVELOPMENT, 'verification-approval', [], { task_description: 'Tag the notes' }, {
    nodes: {
      'gap-analysis': { status: 'completed', values: { has_reproducible_defect: false, mockups_needed: false } },
      'specification-approval': { status: 'completed' },
      'tdd-green': { status: 'skipped' },
      'verification-options': { status: 'completed', values: { user_docs_enabled: false } },
    },
    node_summaries: {
      'specification-approval': { decisions: [{ option: 'continue-to-planning' }] },
      verification: {
        status: 'completed', headline: 'Verification passes after two fixes.', summary: 'Verified: two issues found, both fixed.',
        ...verification,
      },
    },
  });
  return run;
}

const fixLines = fixes => fixes.map(fix => `- ${fix.finding} → ${fix.change}`);

test('fixes: the checkpoint carries what the run fixed apart from its decisions, each with the step that fixed it', t => {
  const run = atVerificationGate(t, {
    fixes_applied: FIXES,
    decisions: [{ decision: 'The repeated missing-note lookup is one helper', by: 'audit' }],
  });
  const checkpoint = checkpointOf(run, 'verification-approval');
  assert.deepEqual(checkpoint.fixes, FIXES.map(fix => ({ ...fix, node: 'verification' })));
  assert.deepEqual(checkpoint.decisions.run, [], 'a fix is never a decision the run made');
  assert.deepEqual(checkpoint.decisions.audit.map(each => each.decision), ['The repeated missing-note lookup is one helper']);
  assert.equal(checkpoint.version, 1, 'an additive field: the version stays');
});

test('fixes: every surface shows them as "Fixed by the run", never under the decisions', t => {
  const run = atVerificationGate(t, {
    fixes_applied: FIXES,
    decisions: [{ decision: 'The repeated missing-note lookup is one helper', by: 'audit' }],
  });

  // The rich question: the count, then each fix, ahead of the decisions.
  const rich = pickerOf(run, 'verification-approval', 'rich');
  const glance = rich.question.split('\n');
  const at = glance.indexOf('Fixed by the run: 2');
  assert.ok(at > -1, glance.join('\n'));
  assert.deepEqual(glance.slice(at + 1, at + 3), fixLines(FIXES));
  assert.ok(glance.indexOf('Decided by the audit:') > at + 2, glance.join('\n'));
  assert.ok(!glance.some(line => line.startsWith('Decided by the run')), glance.join('\n'));

  // More details: a block of their own, before the decisions.
  const details = rich.more_details;
  assert.ok(details.includes(['**Fixed by the run**', ...fixLines(FIXES)].join('\n')), details);
  assert.ok(details.indexOf('**Fixed by the run**') < details.indexOf('**Decided by the audit**'));

  // The plain profile's question carries the same lines.
  const question = pickerOf(run, 'verification-approval', 'plain').question.split('\n');
  const plainAt = question.indexOf('Fixed by the run: 2');
  assert.deepEqual(question.slice(plainAt + 1, plainAt + 3), fixLines(FIXES));

  // The text form, the one-line form and the request's summary.
  const text = gateBrief(run, 'verification-approval').stdout;
  assert.ok(text.includes(['Fixed by the run:', ...fixLines(FIXES)].join('\n')), text);
  const line = gateBrief(run, 'verification-approval', '--oneline').stdout;
  assert.ok(line.includes(`Fixed by the run: ${FIXES.map(fix => `${fix.finding} → ${fix.change}`).join('; ')}`), line);
  assert.doesNotMatch(line, /Decisions:[^·]*add\(\)/, 'no fix is listed as a decision');
  const request = JSON.parse(gateBrief(run, 'verification-approval', '--request').stdout);
  assert.equal(request.context.summary, line.trimEnd());
  assert.deepEqual(request.context.checkpoint.fixes, checkpointOf(run, 'verification-approval').fixes);

  // The panel counts them beside the decisions and the open risks.
  const panel = panelOf(run);
  assert.ok(panel.glance.includes('Decided: 1 · fixed: 2 · open risks: 0'), JSON.stringify(panel.glance));
  const counts = panel.parts.find(part => part.key === 'counts');
  assert.equal(counts.fixed, 2);
  assert.ok(partsRows(panel.parts) <= PANEL_ROWS);
  assertFits(panel.glance);
});

/**
 * The rich glance of a gate's checkpoint as its closing step's findings grow
 * a sentence at a time, each as lines: *Found* never gives way, so the items
 * behind it do, in their order, until the risks are only a count.
 */
function asFindingsGrow(checkpoint) {
  const glances = [];
  for (let count = 0; count < 200; count++) {
    const grown = structuredClone(checkpoint);
    const lead = grown.closed.find(each => each.headline === grown.headline);
    lead.summary = [lead.summary, ...Array(count).fill('Checked again.')].join(' ');
    const glance = richPicker(grown).question.split('\n');
    glances.push(glance);
    if (glance.some(line => /^Open risks: \d+, under More details\.$/.test(line))) break;
  }
  return glances;
}

test('fixes: as the findings grow the decisions give way to their count before the fixes do', t => {
  const decisions = [{ decision: 'The repeated missing-note lookup is one helper', by: 'audit' }];
  const risks = [{ risk: 'Export size is unbounded', tag: 'open', change: 'Cap the export' }];
  const glances = asFindingsGrow(checkpointOf(atVerificationGate(t, { fixes_applied: FIXES, decisions, risks }), 'verification-approval'));
  const fixesShown = glance => fixLines(FIXES).filter(line => glance.includes(line)).length;
  for (const glance of glances) {
    assert.ok(glance.join('\n').length <= QUESTION_MAX, glance.join('\n'));
    if (fixesShown(glance) < 2) assert.ok(glance.includes('Decided by the audit: 1 decision, under More details.'), glance.join('\n'));
    if (fixesShown(glance) > 0) assert.ok(glance.includes('- Export size is unbounded'), glance.join('\n'));
  }
  const one = glances.find(glance => fixesShown(glance) === 1);
  assert.ok(one, 'the fixes give way one at a time');
  assert.equal(one[one.indexOf('Fixed by the run: 2 (+1 more under More details)') + 1], fixLines(FIXES)[0], one.join('\n'));
});

test('fixes: past three the glance counts the rest under More details, which lists every one', t => {
  const many = Array.from({ length: 5 }, (_, index) => ({ finding: `Issue ${index + 1} was open`, change: `Fixed issue ${index + 1}` }));
  const rich = pickerOf(atVerificationGate(t, { fixes_applied: many }), 'verification-approval', 'rich');
  const glance = rich.question.split('\n');
  const at = glance.indexOf('Fixed by the run: 5 (+2 more under More details)');
  assert.ok(at > -1, glance.join('\n'));
  assert.deepEqual(glance.slice(at + 1, at + 4), fixLines(many.slice(0, 3)));
  assert.ok(rich.more_details.includes(['**Fixed by the run**', ...fixLines(many)].join('\n')), rich.more_details);
});

test('fixes: as the findings grow they outlast the decisions and give way to a count before the open risks do', t => {
  const many = Array.from({ length: 5 }, (_, index) => ({ finding: `Issue ${index + 1} was open`, change: `Fixed issue ${index + 1}` }));
  const risks = Array.from({ length: 3 }, (_, index) => ({ risk: `Open issue ${index + 1}`, tag: 'open', change: `Settle issue ${index + 1}` }));
  const decisions = Array.from({ length: 4 }, (_, index) => ({ decision: `Review finding ${index + 1} holds`, by: 'audit' }));
  const glances = asFindingsGrow(checkpointOf(atVerificationGate(t, { fixes_applied: many, risks, decisions }), 'verification-approval'));
  const shown = (glance, texts) => texts.filter(text => glance.includes(text)).length;
  const fixes = fixLines(many.slice(0, 3));
  const risked = risks.map(risk => `- ${risk.risk}`);
  for (const glance of glances) {
    if (shown(glance, fixes) < 3) assert.ok(glance.includes('Decided by the audit: 4 decisions, under More details.'), glance.join('\n'));
    if (shown(glance, risked) < 3) assert.ok(glance.includes('Fixed by the run: 5, under More details.'), glance.join('\n'));
  }
  assert.ok(glances.some(glance => glance.includes('Fixed by the run: 5, under More details.') && shown(glance, risked) === 3),
    'the fixes are counted while all three risks stay in view');
});

test('fixes: one a fix loop logged as a string is shown as the change it names', t => {
  const run = atVerificationGate(t, { fixes_applied: ['released the lock'] });
  const glance = pickerOf(run, 'verification-approval', 'rich').question.split('\n');
  const at = glance.indexOf('Fixed by the run: 1');
  assert.equal(glance[at + 1], '- released the lock', glance.join('\n'));
});

// ---------------------------------------------------------------------------
// held choices: listed first on every surface
// ---------------------------------------------------------------------------

/** A hand-built gate checkpoint, its run settlements classed and `held` choices waiting. */
function heldCheckpoint({ held = 1, extra = {} } = {}) {
  return {
    kind: 'gate',
    node: 'verification-approval',
    ask: 'Verification complete. Ready to go on?',
    header: 'Verify',
    headline: 'Verification passed with two fixes applied.',
    progress: { checkpoint: 4, checkpoints_max: 6 },
    next: { node: 'commit', title: 'Commit', end: false, skipped: [] },
    review: [{ path: 'verification/report.md', label: 'Report', html: null, role: 'primary' }],
    closed: [{ node: 'verification', title: 'Verification', summary: 'All checks ran.' }, { node: 'planning', title: 'Planning', summary: 'Planned.' }],
    fixes: [],
    held: Array.from({ length: held }, (_, index) => ({
      node: 'planning', question_id: `wave-${index + 1}`, question: `Which wave order ${index + 1}?`,
      decision: `Order ${index + 1} first`, class: 'approve', rationale: `Order ${index + 1} unblocks the rest.`,
    })),
    decisions: {
      run: [{ node: 'verification', decision: 'Keep the retry limit', class: 'decide', rationale: 'No load data says otherwise. More later.' }],
      audit: [], default: [], operator: { count: 0, not_recommended: [] },
    },
    risks: { open: [{ risk: 'The timer test is flaky' }] },
    options: [{ id: 'continue', label: 'Continue', effect: 'continue', recommended: true, consequence: 'Goes on.' }],
    ...extra,
  };
}

test('held: the glance lists held choices after Next and Review, ahead of the risks, in both pickers', () => {
  const checkpoint = heldCheckpoint({ held: 2 });
  const rich = richPicker(checkpoint).question.split('\n');
  const plain = plainPicker(checkpoint).question.split('\n');
  // The question lists them under the same heading; what a continue does to them is on its label.
  assert.ok(rich.includes('Held for your approval:'), rich.join('\n'));
  assert.ok(plain.includes('Held for your approval:'), plain.join('\n'));
  for (const glance of [rich, plain]) {
    const at = glance.findIndex(line => line.startsWith('Held for your approval'));
    assert.ok(at > glance.findIndex(line => line.startsWith('Review: ')), glance.join('\n'));
    assert.ok(at > glance.findIndex(line => line.startsWith('Next: ')));
    assert.equal(glance[at + 1], '- Which wave order 1?: Order 1 first — planning');
    assert.equal(glance[at + 2], '- Which wave order 2?: Order 2 first — planning');
    assert.ok(at < glance.findIndex(line => line.startsWith('Open risks')), glance.join('\n'));
  }
});

test('held: every continue says it approves the held choices — label and description on both pickers, and the request', () => {
  const checkpoint = heldCheckpoint({ held: 2 });
  const listed = [
    { id: 'continue', label: 'Continue', effect: 'continue', recommended: true, consequence: 'Goes on. Approves 2 held choices.' },
    { id: 'skip-ahead', label: 'Skip ahead', effect: 'continue', recommended: false, consequence: 'Skips ahead. Approves 2 held choices.' },
    { id: 'stop', label: 'Stop', effect: 'stop', recommended: false, consequence: 'Ends the run here.' },
  ];
  const each = { ...checkpoint, options: listed };
  const rich = richPicker(each).options;
  assert.deepEqual(rich.slice(0, 3).map(option => option.label), [
    'Continue — approves 2 held choices (Recommended)', 'Skip ahead — approves 2 held choices', 'Stop',
  ]);
  assert.deepEqual(rich.slice(0, 2).map(option => option.description), ['Goes on. Approves 2 held choices.', 'Skips ahead. Approves 2 held choices.']);
  assert.doesNotMatch(rich[2].description, /approves/);
  assert.deepEqual(plainPicker(each).options.slice(0, 3).map(option => option.label), [
    'Continue — approves 2 held choices (Recommended)', 'Skip ahead — approves 2 held choices', 'Stop — keeps everything written so far',
  ]);
  assert.deepEqual(requestOf(each, 'Verified.').options.map(option => option.description), listed.map(option => option.consequence));

  // A held question no choice was taken for is never approved by a continue: it stays held for a revise.
  const open = heldCheckpoint({ held: 2 });
  open.held[1] = { ...open.held[1], decision: 'No choice yet — needs your decision', no_choice: true };
  assert.equal(approvesHeld(open.held), 'approves 1 held choice; leaves 1 held question with no choice yet held until a revise of its step supplies one');
  assert.equal(approvesHeld([open.held[1], open.held[1]]), 'leaves 2 held questions with no choice yet held until a revise of their steps supplies one');
  assert.equal(approvesHeld(checkpoint.held), 'approves 2 held choices');
  assert.equal(approvesHeld([]), '');
  assert.match(richPicker(open).options[0].label, /^Continue — approves 1 held choice; leaves 1 held question with no choice yet held until a revise of its step supplies one/);
});

test('held: More details opens with the held choices right after Done, each with its class and rationale', () => {
  const blocks = moreDetails(heldCheckpoint()).split('\n\n');
  assert.equal(blocks[0], 'Done: Verification passed with two fixes applied.');
  assert.equal(blocks[1], '**Held for your approval**\n- Which wave order 1?: Order 1 first (needs your approval) — Order 1 unblocks the rest. — planning');
  const without = moreDetails(heldCheckpoint({ extra: { headline: undefined } })).split('\n\n');
  assert.match(without[0], /^\*\*Held for your approval\*\*/);
});

test('held: the panel\'s counts line opens with how many are held', () => {
  const panel = panelOfCheckpoint(heldCheckpoint({ held: 3 }));
  const counts = panel.glance.find(line => line.startsWith('Held: '));
  assert.ok(counts && counts.startsWith('Held: 3 · Decided: 1'), panel.glance.join('\n'));
  assert.equal(panel.parts.find(part => part.key === 'counts').held, 3);
});

test('held: the request carries the held list on its checkpoint', () => {
  const checkpoint = heldCheckpoint({ held: 2 });
  const request = requestOf(checkpoint, 'Verification passed.');
  assert.deepEqual(request.context.checkpoint.held, checkpoint.held);
});

test('held: a classed run settlement shows its class beside the decision on every surface', () => {
  const checkpoint = heldCheckpoint();
  const glance = plainPicker(checkpoint).question.split('\n');
  assert.ok(glance.includes('- Keep the retry limit (decide): No load data says otherwise. — verification'), glance.join('\n'));
  assert.ok(moreDetails(checkpoint).includes('- Keep the retry limit (decide) — No load data says otherwise. More later. — verification'));
});

test('held: many held choices are cut to one and a count, never to none; no held and no class renders as before', () => {
  const long = (word, n) => Array.from({ length: n }, (_, index) => `${word}${index}`).join(' ');
  const checkpoint = heldCheckpoint({
    held: 12,
    extra: {
      headline: long('headline', 30),
      fixes: Array.from({ length: 6 }, (_, index) => ({ finding: long(`finding${index}-`, 8), change: 'changed' })),
      risks: { open: Array.from({ length: 8 }, (_, index) => ({ risk: long(`risk${index}-`, 12) })) },
      decisions: {
        run: Array.from({ length: 9 }, (_, index) => ({ node: 'verification', decision: long(`decision${index}-`, 10), class: 'decide' })),
        audit: [], default: [], operator: { count: 4, not_recommended: [] },
      },
    },
  });
  // Each held question is long, so the characters run out: a held choice is shown whole or not at all.
  checkpoint.held = checkpoint.held.map((item, index) => ({ ...item, question: long(`question${index}-`, 50) }));
  const glance = richPicker(checkpoint).question.split('\n').filter(line => line !== '');
  assert.ok(glance.join('\n').length <= QUESTION_MAX, glance.join('\n'));
  assert.ok(glance.includes('Held for your approval (+11 more under More details):'), glance.join('\n'));
  assert.ok(glance.includes(`- ${long('question0-', 50)}: Order 1 first — planning`), glance.join('\n'));
  const panel = panelOfCheckpoint(checkpoint);
  assertFits(panel.glance);
  assert.ok(panel.glance.some(line => line.startsWith('Held: 12 ·')), panel.glance.join('\n'));
  assert.ok(partsRows(panel.parts) <= PANEL_ROWS);

  // The same checkpoint with nothing held and nothing classed renders exactly
  // as one that never had the keys.
  const bare = heldCheckpoint();
  delete bare.held;
  delete bare.decisions.run[0].class;
  const emptied = { ...bare, held: [] };
  for (const render of [cp => richPicker(cp), cp => plainPicker(cp), cp => moreDetails(cp), cp => panelOfCheckpoint(cp)]) {
    assert.deepEqual(render(emptied), render(bare));
  }
  assert.ok(!moreDetails(bare).includes('Held'));
  assert.ok(!JSON.stringify(panelOfCheckpoint(bare)).includes('Held'));
  assert.ok(plainPicker(bare).question.includes('- Keep the retry limit — verification'));
});

// The plain brief's budget, with held choices: the written state, through the
// gate-brief verb. The policy fixture classes the in-node fixture's questions;
// a question carrying an approve triage is held under a dispatch driver.
const HELD_POLICY = sharedPlugin({ policy: JSON.parse(fs.readFileSync(path.join(FIXTURES, 'policy/questions.json'), 'utf8')) });

test('held: the plain brief trims decisions, fixes and risks first, then the held list down to one and a count, never to none', t => {
  const engine = HELD_POLICY.engine;
  const send = patch => {
    const result = runScript(engine, ['write-state', `--state=${run.state}`], patch);
    assert.equal(result.code, 0, result.stderr);
  };
  const run = scratch(t);
  send(freezePatch({
    definition: path.join(FIXTURES, 'definitions/in-node-questions.yml'),
    orchestrator: { options: { ceiling: 'advice' }, driver: { kind: 'dispatch', cwd: '/work' } },
  }).patch);
  send({ nodes: { scoping: { status: 'running' } } });
  const words = (word, n) => Array.from({ length: n }, (_, index) => `${word}${index}`).join(' ');
  const approve = { version: 1, class: 'approve', family: 'area-family' };
  const questions = Array.from({ length: 12 }, (_, index) => ({
    id: `held-${index + 1}`,
    question: `Which held-${index + 1}?`,
    options: [{ id: 'a', label: `held-${index + 1} ${words('choice', 14)}`, recommended: true }, { id: 'b', label: 'Other' }],
    triage: approve,
  }));
  send({ node_summaries: { scoping: { question_set: { questions } } } });
  send({
    nodes: { scoping: { status: 'completed', values: { wants_review: true, wants_notes: false } } },
    node_summaries: {
      scoping: {
        summary: words('summary', 60),
        decisions: Array.from({ length: 5 }, (_, index) => ({ decision: `decision ${index} ${words('why', 12)}`, by: 'run' })),
        fixes_applied: Array.from({ length: 4 }, (_, index) => ({ finding: `finding ${index} ${words('f', 10)}`, change: 'changed' })),
        risks: Array.from({ length: 5 }, (_, index) => `open: risk ${index} ${words('r', 12)}`),
      },
    },
  });
  const result = runScript(engine, ['gate-brief', `--state=${run.state}`, '--node=review-approval']);
  assert.equal(result.code, 0, result.stderr);
  const lines = result.stdout.split('\n');
  const heading = lines.findIndex(line => line.startsWith('Held for your approval'));
  assert.equal(heading, 1, 'the held list comes right after the summary');
  let kept = 0;
  while (lines[heading + 1 + kept]?.startsWith('- ')) kept++;
  assert.ok(kept >= 1 && kept < 12, result.stdout);
  assert.match(lines[heading], new RegExp(`^Held for your approval \\(\\+${12 - kept} more in [^)]+\\):$`), result.stdout);
  assert.match(lines[heading + 1], /^- Which held-1\?: held-1 choice0 /);
  assert.equal(lines.filter(line => line.startsWith('- ')).length, kept, 'every decision, fix and risk went before any held choice');
  assert.ok(lines.indexOf('Decisions:') === -1 && lines.indexOf('Risks:') === -1, result.stdout);

  // A Review line that leaves room for almost nothing: the held list still
  // keeps one choice and the count of the rest.
  const deep = Array.from({ length: 3 }, (_, index) => `${String(index).repeat(150)}/${'d'.repeat(150)}/${'e'.repeat(150)}`);
  const artifacts = deep.map((dir, index) => {
    const relative = `outputs/${dir}/file-${index}.md`;
    fs.mkdirSync(path.dirname(path.join(run.dir, relative)), { recursive: true });
    fs.writeFileSync(path.join(run.dir, relative), '# written\n');
    return { path: relative };
  });
  send({ node_summaries: { scoping: { artifacts } } });
  const tight = runScript(engine, ['gate-brief', `--state=${run.state}`, '--node=review-approval']);
  assert.equal(tight.code, 0, tight.stderr);
  const tightLines = tight.stdout.split('\n');
  const at = tightLines.findIndex(line => line.startsWith('Held for your approval'));
  assert.match(tightLines[at], /^Held for your approval \(\+11 more in [^)]+\):$/, tight.stdout);
  assert.match(tightLines[at + 1], /^- Which held-1\?: /);
  assert.equal(tightLines.filter(line => line.startsWith('- ')).length, 1, tight.stdout);
  assert.ok(briefOf(tight.stdout).length > 1600, 'the brief alone, without its rules pointer, is over its budget, so only the floor of one kept the held choice');
});

test('host answers: More details lists them after the decided block and before Your choices; the glance counts them; the choices line never does', () => {
  const host = [
    { decision: 'Narrow', question: 'Which scope?', answer: 'Narrow', recommended: 'Wide', as_recommended: false, question_id: 'scope', node: 'planning', host: 'copilot' },
    { decision: 'Yes', question: 'Proceed?', answer: 'Yes', recommended: 'Yes', as_recommended: true, question_id: 'go', node: 'verification', host: 'copilot' },
  ];
  const checkpoint = heldCheckpoint({ extra: { decisions: { ...heldCheckpoint().decisions, host, operator: { count: 2, not_recommended: [] } } } });
  const blocks = moreDetails(checkpoint).split('\n\n');
  const at = blocks.findIndex(block => block.startsWith('**Answered by the host**'));
  assert.ok(at > 0, blocks.join('\n\n'));
  assert.ok(blocks[at - 1].startsWith('**Decided by the run**'), 'after the decided block');
  assert.ok(blocks[at + 1].startsWith('**Your choices**'), 'before Your choices');
  assert.equal(blocks[at], [
    '**Answered by the host**',
    'Copilot answered 2 questions while nobody was there to answer.',
    '- Which scope?: Narrow (recommended: Wide) — planning',
    '- Proceed?: Yes — verification',
  ].join('\n'));
  assert.ok(panelOfCheckpoint(checkpoint).glance.concat(richPicker(checkpoint).question).join('\n').includes('Answered by the host: 2 — see More details'));
  assert.equal(choicesLine(checkpoint), 'You made 2 choices, all as recommended.', 'host answers are not the user\'s choices');
  assert.match(panelOfCheckpoint(checkpoint).glance.find(line => line.startsWith('Held: ')) ?? '', /Decided: 5/, 'the decided count includes them');
});

// ---------------------------------------------------------------------------
// option outcomes: what each answer leads to, never the step that runs next
// ---------------------------------------------------------------------------

const REVIEW_LOOP = path.join(FIXTURES, 'definitions/revise.yml');

/** The node titles of the review loop and the sample, which no outcome, description or engine reason may hold. */
const LOOP_TITLES = ['Draft', 'Figures', 'Review', 'Side note', 'Publish', 'Review approval', 'Final approval'];
const SAMPLE_TITLES = ['Scope analysis', 'Approve the scope', 'Implementation', 'Research'];

/** Whether `text` names one of `titles`, as written or lower-cased: no option sentence names a step. */
function namesStep(text, titles) {
  return titles.some(title => new RegExp(`\\b${title}\\b`, 'i').test(text));
}

/** The review loop with `lines` added under its display block, written beside its prose in a scratch directory. */
function reviewLoopWith(t, lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-outcomes-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const text = fs.readFileSync(REVIEW_LOOP, 'utf8');
  fs.writeFileSync(path.join(dir, 'revise.yml'), `${text.trimEnd()}\n${lines.map(line => `  ${line}`).join('\n')}\n`);
  fs.copyFileSync(path.join(FIXTURES, 'definitions/revise.md'), path.join(dir, 'revise.md'));
  return path.join(dir, 'revise.yml');
}

/** The review loop at its first gate: the draft, figures skipped, the side note and the review recorded. */
function atReviewGate(t, { lines = [], draft = {}, review = {}, orchestrator = null } = {}) {
  const run = scratch(t);
  freeze(run, { definition: lines.length ? reviewLoopWith(t, lines) : REVIEW_LOOP });
  if (orchestrator) write(run, { orchestrator });
  write(run, {
    nodes: { draft: { status: 'completed', values: { needs_figures: false } } },
    node_summaries: { draft: { summary: 'Drafted the guide.', risks: [], ...draft } },
  });
  write(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } });
  write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed the draft.', risks: [], ...review } } });
  return run;
}

/** The review loop at its last gate, whose continue ends the run. */
function atFinalGate(t, { publish = [], ...options } = {}) {
  const run = atReviewGate(t, options);
  write(run, { nodes: { 'review-approval': { status: 'completed' } }, node_summaries: { 'review-approval': { decisions: [{ option: 'publish-draft' }] } } });
  write(run, { nodes: { publish: { status: 'completed' } }, node_summaries: { publish: { summary: 'Published the guide.', risks: publish } } });
  return run;
}

const SENT_BACK = 'Sends the draft back with your note for a fresh pass, then asks you again.';

test('outcome: a gate the definition gives no sentence shows the three defaults, and no option sentence names a step', t => {
  const run = atReviewGate(t);
  const checkpoint = checkpointOf(run, 'review-approval');
  const byEffect = Object.fromEntries(checkpoint.options.map(option => [option.effect, option]));
  assert.equal(byEffect.continue.outcome, 'Approves this and goes on.');
  assert.equal(byEffect.revise.outcome, 'Sends it back with your note, then asks you again.');
  assert.equal(byEffect.stop.outcome, 'Ends the run here.');
  assert.equal(byEffect.revise.consequence, byEffect.revise.outcome, 'a first revise adds nothing to its outcome');
  for (const option of checkpoint.options) {
    assert.ok(!namesStep(option.outcome, LOOP_TITLES), option.outcome);
    assert.ok(!namesStep(option.consequence, LOOP_TITLES), option.consequence);
    assert.doesNotMatch(option.consequence, /^(Runs|Re-runs|Waits on) /);
  }
  assert.deepEqual(byEffect.revise.reruns.map(each => each.node), ['draft', 'figures', 'review'], 'what a revise re-runs stays on the option as data');
  assert.deepEqual(byEffect.revise.revision, { n: 1, max: 10 });
  const rich = pickerOf(run, 'review-approval', 'rich').options;
  for (const option of rich.filter(each => each.id !== 'more-details')) {
    assert.ok(!namesStep(option.description, ['Figures', 'Review', 'Publish', 'Side note']), option.description);
  }
  assert.equal(rich.find(option => option.id === 'send-back').description, 'Sends it back with your note, then asks you again.');
});

test('outcome: a definition sentence is shown word for word on the checkpoint, both pickers, the request and the note question', t => {
  const run = atReviewGate(t, { lines: ['option_outcomes:', '  review-approval:', `    send-back: "${SENT_BACK}"`] });
  const own = checkpointOf(run, 'review-approval').options.find(option => option.id === 'send-back');
  assert.equal(own.outcome, SENT_BACK);
  assert.equal(own.consequence, SENT_BACK);
  const json = JSON.parse(gateBrief(run, 'review-approval', '--json').stdout);
  assert.equal(json.options.find(option => option.id === 'send-back').description, SENT_BACK);
  const rich = pickerOf(run, 'review-approval', 'rich').options.find(option => option.id === 'send-back');
  assert.equal(rich.description, SENT_BACK);
  assert.ok(rich.note_question.question.startsWith(`What should change? ${SENT_BACK}`), rich.note_question.question);
  const plain = pickerOf(run, 'review-approval', 'plain').options.find(option => option.id === 'send-back');
  assert.ok(plain.label.includes(SENT_BACK), plain.label);
  assert.ok(plain.note_question.question.startsWith(`What should change? ${SENT_BACK}`), plain.note_question.question);
  const request = JSON.parse(gateBrief(run, 'review-approval', '--request').stdout);
  assert.equal(request.options.find(option => option.id === 'send-back').description, SENT_BACK);
  assert.equal(request.context.checkpoint.options.find(option => option.id === 'send-back').outcome, SENT_BACK);
  assert.equal(checkpointOf(run, 'review-approval').options.find(option => option.id === 'publish-draft').outcome, 'Approves this and goes on.',
    'an option the definition gives no sentence keeps its default');
});

test('outcome: the closing step\'s reason rides on the continue it recommended, and on no other option', t => {
  const run = atReviewGate(t, { review: { recommends: { option: 'publish-draft', reason: 'the draft reads clean' } } });
  const checkpoint = checkpointOf(run, 'review-approval');
  const [chosen, ...others] = checkpoint.options;
  assert.equal(chosen.id, 'publish-draft');
  assert.equal(chosen.consequence, 'Approves this and goes on. The draft reads clean.');
  assert.equal(chosen.reason, 'the draft reads clean');
  assert.equal(checkpoint.recommended.reason, 'the draft reads clean', 'a reason the closing step gave is shown as given');
  for (const option of others) assert.doesNotMatch(option.consequence, /reads clean/i);
});

test('outcome: a revise asked a second time says so after its outcome, and its note question reads the same', t => {
  const run = atReviewGate(t);
  const sent = verb(['gate-revise', `--state=${run.state}`, '--node=review-approval', '--option=send-back'], { note: 'Tighten it' });
  assert.equal(sent.code, 0, sent.stderr);
  write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } } });
  write(run, { nodes: { figures: { status: 'skipped' } } });
  write(run, { nodes: { review: { status: 'completed' } } });
  const revise = checkpointOf(run, 'review-approval').options.find(option => option.id === 'send-back');
  assert.equal(revise.outcome, 'Sends it back with your note, then asks you again.');
  assert.equal(revise.consequence, 'Sends it back with your note, then asks you again. Asked again once so far at this checkpoint.');
  const rich = pickerOf(run, 'review-approval', 'rich').options.find(option => option.id === 'send-back');
  assert.ok(rich.note_question.question.startsWith('What should change? Sends it back with your note, then asks you again. Asked again once so far at this checkpoint.'),
    rich.note_question.question);
});

test('outcome: the run\'s last continue finishes the run, and a child run\'s ends it with its parent going on', t => {
  const last = checkpointOf(atFinalGate(t), 'final-approval');
  assert.equal(last.options.find(option => option.effect === 'continue').outcome, 'Approves this and finishes the run.');
  const child = atFinalGate(t, { orchestrator: { parent: { run: '.maister/tasks/development/2026-01-04-book-club', node: 'notes' } } });
  const nested = checkpointOf(child, 'final-approval');
  assert.equal(nested.options.find(option => option.effect === 'continue').outcome, 'Approves this and ends this run; book club goes on.');
  assert.equal(nested.options.find(option => option.effect === 'stop').outcome, 'Stops this run and book club; nothing further runs.');
});

test('outcome: a stop counts the later phases it leaves unrun, naming none', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'Scoped the change.' } } });
  const stop = pickerOf(run, 'approval', 'rich').options.find(option => option.id === 'stop-here');
  assert.match(stop.description, /Not run: 2 later phases\./);
  assert.ok(!namesStep(stop.description, SAMPLE_TITLES), stop.description);
});

test('outcome: the engine\'s own reason says going on, never the next step\'s title', t => {
  const reasonAt = risks => {
    const run = scratch(t);
    freeze(run);
    write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'Scoped the change.', risks } } });
    return checkpointOf(run, 'approval').recommended.reason;
  };
  assert.equal(reasonAt([]), 'nothing open blocks going on');
  assert.equal(reasonAt(['open: the corpus is thin']), 'the open item does not block going on');
  assert.equal(reasonAt(['open: the corpus is thin', 'open: the cache is cold', 'open: the docs lag']), 'none of the 3 open items blocks going on');
  for (const reason of [reasonAt([]), reasonAt(['open: one'])]) assert.ok(!namesStep(reason, SAMPLE_TITLES), reason);
  assert.equal(checkpointOf(atFinalGate(t, { publish: ['open: the corpus is thin'] }), 'final-approval').recommended.reason,
    'the open item does not block finishing the run');
});

test('outcome: a driver\'s request carries each outcome alone, and no node title', t => {
  const run = atReviewGate(t);
  const request = JSON.parse(gateBrief(run, 'review-approval', '--request').stdout);
  const stop = request.context.checkpoint.options.find(option => option.effect === 'stop');
  assert.equal(stop.consequence, 'Ends the run here.', 'the request carries the outcome alone; the later-phase count is the picker\'s');
  assert.equal(stop.outcome, 'Ends the run here.');
  for (const option of request.context.checkpoint.options) {
    assert.equal(typeof option.outcome, 'string', option.id);
    assert.ok(!namesStep(option.consequence, LOOP_TITLES), option.consequence);
  }
});

test('outcome: a driven summary of a gate holds no Next, Recommended or Run line, and the plain brief keeps its Next line', t => {
  const run = atReviewGate(t);
  const request = JSON.parse(gateBrief(run, 'review-approval', '--request').stdout);
  assert.doesNotMatch(request.context.summary, /^(Next|Recommended|Run):|revise: |reruns=|\(\+/m);
  assert.equal(request.context.checkpoint.options.filter(option => option.recommended).length, 1);
  assert.match(gateBrief(run, 'review-approval').stdout, /^Next:/m);
});

test('outcome: a stop that ends a run with nothing after it names no later phases', t => {
  const run = atFinalGate(t);
  const stop = checkpointOf(run, 'final-approval').options.find(option => option.effect === 'stop');
  assert.doesNotMatch(stop.consequence, /Not run: [1-9]/);
  assert.ok(!namesStep(stop.consequence, LOOP_TITLES), stop.consequence);
});
