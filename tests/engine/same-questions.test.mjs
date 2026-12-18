import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

import { ENGINE_DIR, FIXTURES, freeze, readState, scratch, verb, delegating, write as writeState } from '../helpers.mjs';
import { readDefinition } from '../../plugins/maister/skills/workflow-engine/scripts/lib/definition.mjs';
import { walk } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-brief.mjs';
import { inNodeQuestions } from '../../plugins/maister/skills/workflow-engine/scripts/lib/question-triage.mjs';

// A built-in step that declares delegates completes only with them listed;
// every write here sends them as a session that dispatched them would.
const write = (run, patch) => writeState(run, delegating(patch, run));

/** A step that declares a delivery scope closes only with one on disk that holds its shape: write it first. */
function scopeFor(run, node) {
  const areas = node.outputs?.artifacts?.decision_areas;
  const alternatives = node.outputs?.artifacts?.alternatives;
  if (typeof areas === 'string' && typeof alternatives === 'string') {
    // The directions a marking gate draws its picker from, stamped from the brainstorm's markdown.
    const markdown = '# Alternatives\n\nCalm list and bold board.\n';
    const option = (id, title) => ({ id, title, description: `${title}.`, pros: ['Reads at a glance'], cons: ['Less on screen'], key_pro: 'Reads at a glance', key_con: 'Less on screen' });
    fs.mkdirSync(path.dirname(path.join(run.dir, alternatives)), { recursive: true });
    fs.writeFileSync(path.join(run.dir, alternatives), markdown);
    fs.writeFileSync(path.join(run.dir, areas), JSON.stringify({
      version: 1,
      source: { path: alternatives, sha256: createHash('sha256').update(markdown).digest('hex') },
      areas: [{ id: 'direction', area: 'Direction', question: 'Which whole direction should the screens take?', why: 'Every later rule follows from it.', directions: true, recommendation: null, alternatives: [option('calm', 'Calm list'), option('bold', 'Bold board')] }],
    }));
  }
  const scope = node.outputs?.artifacts?.delivery_scope;
  if (typeof scope !== 'string') return;
  fs.mkdirSync(path.dirname(path.join(run.dir, scope)), { recursive: true });
  fs.copyFileSync(path.join(FIXTURES, 'runs/team-calendar-sharing/outputs/delivery-scope.yml'), path.join(run.dir, scope));
}

/** The decision a gate records when answered with its first continue: a marking continue carries a mark written as text. */
function firstDecision(gate) {
  const option = firstContinue(gate);
  const marks = typeof gate.options[option] === 'object' && gate.options[option].marks;
  return { option, ...(marks ? { mark: { version: null, direction: 'calm' } } : {}), answered_by: 'operator', at: '2026-10-09T09:00:00Z' };
}

// What every built-in asks, and how each question reaches a person under each
// driver, pinned against a snapshot taken from the engine before the autonomy
// model changed anything. A change that moves a gate, an option, an in-node
// question or the way any of them is carried shows here as a diff against
// `fixtures/asked-questions.json`.
//
// The projection holds questions, options and transports only — no hash,
// timestamp or state key — so a change that adds bookkeeping beside a question
// leaves the snapshot as it is. Regenerate it only when a question is meant to
// change: `SNAPSHOT_QUESTIONS=1 node --test tests/engine/same-questions.test.mjs`.
//
// A second snapshot, `fixtures/asked-questions-text.json`, pins the words: per
// built-in and driver, each gate's question, header and option labels as the
// rich picker (`gate-brief --json --picker=rich`) or the gate request
// (`--request`, its checkpoint included, less the run's own paths) puts them, and the gates a walk from
// the start reaches when every gate is answered with its first continue. The
// checkpoint's `decisions.operator.actors` and every `actor_kind` are masked:
// they are bookkeeping the autonomy model added beside the question. It was
// taken after the autonomy model landed, which is sound: under the built-in
// default policy an independent comparison of every gate's brief, pickers,
// checkpoint and request, old engine against new, found no difference beyond
// those masked keys, so this text is the text from before. Regenerate it with
// the same variable, and only when a question's words are meant to change.

const WORKFLOWS_DIR = path.join(ENGINE_DIR, 'workflows');
const SNAPSHOT = path.join(FIXTURES, 'asked-questions.json');
const TEXT_SNAPSHOT = path.join(FIXTURES, 'asked-questions-text.json');

/** The built-ins, each with the required inputs a freeze takes. */
const BUILT_INS = {
  development: { task_description: 'Add a settings page' },
  migration: { task_description: 'Move the store to SQLite' },
  performance: { task_description: 'Speed up the report' },
  'product-design': { task_description: 'Design a notes app' },
  research: { question: 'Which store keeps notes safe?' },
  'mockup-studio': { note: 'Draw the settings page' },
};

/**
 * The three drivers. A gate goes to the in-session picker when no driver asks
 * for it and to a gate request under a cockpit or a dispatch driver — the gate
 * rule every orchestrator follows; the engine renders each form.
 */
const DRIVERS = {
  terminal: { driver: { kind: 'terminal' }, gate: 'picker' },
  cockpit: { driver: { kind: 'cockpit', cwd: '/work', features: ['question-sets'] }, gate: 'gate-request' },
  dispatch: { driver: { kind: 'dispatch', cwd: '/work' }, gate: 'gate-request' },
};

/** The in-node question ids each node-prose file names, counted by hand. */
const IN_NODE_COUNTS = {
  development: 11,
  migration: 5,
  performance: 7,
  'product-design': 4,
  research: 5,
  'mockup-studio': 0,
};

/** The built-in default policy's hash, which every run frozen under it records. */
const DEFAULT_HASH = 'sha256:2430f1a2ad2982d0067885488a4c89e21ad1d7c83b115ba8f1b20acc88dfaea8';

/**
 * What the projection saw beside the questions, kept out of the snapshot: each
 * frozen run's state after its last write, and every gate request it built.
 * `texts` is what the second snapshot pins, keyed `<built-in>/<driver>`.
 */
const seen = { states: [], requests: [], texts: {} };

/** The dotted paths of every `triage` key anywhere in `value`. */
function triageKeys(value, at = '') {
  if (Array.isArray(value)) return value.flatMap((each, index) => triageKeys(each, `${at}.${index}`));
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, each]) => [
    ...(key === 'triage' ? [`${at}.${key}`] : []),
    ...triageKeys(each, `${at}.${key}`),
  ]);
}

/** The summary every node before a gate records, so each gate's brief renders. */
const SUMMARY = { status: 'completed', summary: 'Done.', decisions: [], risks: [] };

// ---------------------------------------------------------------------------
// In-node questions, parsed from the node prose by the engine's own parser
// ---------------------------------------------------------------------------

/** A built-in's node prose, in LF: a Windows checkout gives markdown CRLF. */
function proseOf(name) {
  return fs.readFileSync(path.join(WORKFLOWS_DIR, `${name}.md`), 'utf8').replace(/\r\n?/g, '\n');
}

// ---------------------------------------------------------------------------
// The projection
// ---------------------------------------------------------------------------

/** A value a declared output type accepts: false for a bool, the first member of an enum. */
function valueOf(type) {
  if (type === 'bool') return false;
  if (type && Array.isArray(type.enum)) return type.enum[0];
  return 'x';
}

/** The option ids of a gate, in the definition's order. */
function optionIds(gate) {
  return Object.keys(gate.options ?? {});
}

/** A gate's first continue option: the answer each gate before the asked one records. */
function firstContinue(gate) {
  return Object.entries(gate.options ?? {})
    .find(([, option]) => (typeof option === 'string' ? option : option.effect) === 'continue')?.[0];
}

/** The record a node before the asked gate leaves: completed, its declared values set. */
function completedEntry(node) {
  const entry = { status: 'completed' };
  if (node.outputs?.values) {
    entry.values = Object.fromEntries(Object.entries(node.outputs.values).map(([key, type]) => [key, valueOf(type)]));
  }
  return entry;
}

function ok(result, what) {
  if (result.code !== 0) throw new Error(`${what} exited ${result.code}: ${result.stdout}${result.stderr}`);
  return result.stdout;
}

/**
 * A gate whose guard reads false is refused `gate-guard-false`, never briefed:
 * when it is, the first value its guard reads plainly is turned true — an
 * input, a step's value, or an earlier gate answered with the continue that
 * sets it — so the gate's words are pinned as a run that asks it reads them.
 * Returns what puts the run back as it was, so no later gate reads the change.
 */
function askable(run, graph, gate, args) {
  const first = verb(args);
  if (first.code === 0 || !/^gate-guard-false: /.test(first.stderr)) return () => {};
  const state = readState(run);
  const recorded = state.workflow.nodes;
  const [, owner, key] = String(gate.when).match(/(?<!!)\$\{([^.}]+)\.(?:values\.)?([^.}]+)\}/) ?? [];
  if (owner === 'inputs') {
    const options = state.orchestrator.options ?? {};
    write(run, { orchestrator: { options: { ...options, inputs: { ...options.inputs, [key]: true } } } });
    return () => write(run, { orchestrator: { options } });
  }
  const source = graph.nodes.find(node => node.id === owner);
  if (!source) throw new Error(`${gate.id}: its guard ${gate.when} reads false and no value turns it`);
  if (source.type !== 'gate') {
    const values = recorded[owner]?.values;
    write(run, { nodes: { [owner]: { values: { ...values, [key]: true } } } });
    return () => write(run, { nodes: { [owner]: { values } } });
  }
  const [option] = Object.entries(source.options ?? {}).find(([, each]) => each?.sets?.[key] === true) ?? [];
  if (!option) throw new Error(`${gate.id}: no continue of ${owner} sets ${key}`);
  const answer = chosen => write(run, {
    nodes: { [owner]: { status: 'completed' } },
    node_summaries: { [owner]: { decisions: [{ option: chosen, answered_by: 'operator', at: '2026-10-09T09:00:00Z' }] } },
  });
  answer(option);
  return () => answer(firstContinue(source));
}

/** How each gate of `name` is carried under `driverName`: its form and the options it offers. */
function gatesUnder(t, name, driverName) {
  const { driver, gate: form } = DRIVERS[driverName];
  const run = scratch(t, { type: name, name: `2026-10-09-${name}-${driverName}` });
  const graph = freeze(run, {
    definition: path.join(WORKFLOWS_DIR, `${name}.yml`),
    inputs: BUILT_INS[name],
    orchestrator: { driver },
  });
  const gates = {};
  const texts = {};
  let done = 0;
  for (const [index, node] of graph.nodes.entries()) {
    // The second plan checkpoint asks only a run started on an earlier version (in-flight-runs.test.mjs).
    if (node.type !== 'gate' || node.id === 'planning-approval-publish') continue;
    // Everything before this gate ends: a node with a summary, a gate with its first continue.
    const nodes = {};
    const node_summaries = {};
    for (const earlier of graph.nodes.slice(done, index)) {
      nodes[earlier.id] = completedEntry(earlier);
      scopeFor(run, earlier);
      node_summaries[earlier.id] = earlier.type === 'gate'
        ? { decisions: [firstDecision(earlier)] }
        : SUMMARY;
    }
    // A verification before the gate ran its full suite, as its loop records
    // it: the gate after one that did not recommends no way on.
    const verifier = graph.nodes.slice(done, index).find(earlier => earlier.uses === 'skill:implementation-verifier');
    const ran = verifier ? { verification_context: { node: verifier.id, attempt: 1, suite_run: 'passed' } } : {};
    if (Object.keys(nodes).length) write(run, { nodes, node_summaries, ...ran });
    done = index;
    const base = ['gate-brief', `--state=${run.state}`, `--node=${node.id}`];
    const restore = askable(run, graph, node, [...base, '--checkpoint']);
    let offered;
    if (form === 'picker') {
      const picker = JSON.parse(ok(verb([...base, '--json', '--picker=rich']), `gate-brief ${node.id}`));
      offered = { transport: 'picker', options: picker.options.map(option => option.id) };
      texts[node.id] = {
        question: picker.question,
        header: picker.header,
        options: picker.options.map(({ id, label, description }) => ({ id, label, description })),
      };
    } else {
      const request = JSON.parse(ok(verb([...base, '--request']), `gate-brief ${node.id}`));
      seen.requests.push({ at: `${name}/${driverName}/${node.id}`, request });
      offered = { transport: 'gate-request', kind: request.kind, options: request.options.map(option => option.id) };
      // The checkpoint less `run`, which names the scratch directory.
      const { run: _run, ...checkpoint } = request.context.checkpoint;
      texts[node.id] = { question: request.question, options: request.options, checkpoint: withoutActors(checkpoint) };
    }
    gates[node.id] = offered;
    restore();
  }
  seen.states.push({ at: `${name}/${driverName}`, state: readState(run) });
  seen.texts[`${name}/${driverName}`] = { gates: texts, reached: reachedUnder(t, name, driverName) };
  return { graph, gates };
}

/** `value` without `decisions.operator.actors` or any `actor_kind`, the keys the text snapshot masks. */
function withoutActors(value) {
  if (Array.isArray(value)) return value.map(withoutActors);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => key !== 'actor_kind')
    .map(([key, each]) => {
      if (key === 'decisions' && each?.operator && typeof each.operator === 'object') {
        const { actors: _actors, ...operator } = each.operator;
        return [key, withoutActors({ ...each, operator })];
      }
      return [key, withoutActors(each)];
    }));
}

/** The defaults a built-in's inputs declare, which its guards read when the run sets none. */
function defaultsOf(name) {
  const inputs = readDefinition(path.join(WORKFLOWS_DIR, `${name}.yml`)).doc?.inputs ?? {};
  return Object.fromEntries(Object.entries(inputs)
    .filter(([, declared]) => declared && typeof declared === 'object' && Object.hasOwn(declared, 'default'))
    .map(([key, declared]) => [key, declared.default]));
}

/**
 * The gates a run of `name` under `driverName` reaches from its start, every
 * node recorded through the writer as it ends — a task completed with its
 * declared values, a gate with its first continue — and each next node found
 * by the engine's own walker over what the run recorded, the nodes it skips
 * recorded skipped.
 */
function reachedUnder(t, name, driverName) {
  const { driver } = DRIVERS[driverName];
  const run = scratch(t, { type: name, name: `2026-10-09-${name}-${driverName}-walk` });
  const inputs = BUILT_INS[name];
  const graph = freeze(run, { definition: path.join(WORKFLOWS_DIR, `${name}.yml`), inputs, orchestrator: { driver } });
  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  const defaults = defaultsOf(name);
  const reached = [];
  let current = graph.nodes.find(node => !(node.needs ?? []).length) ?? null;
  while (current) {
    const { id } = current;
    if (current.type === 'gate') {
      reached.push(id);
      write(run, {
        nodes: { [id]: { status: 'completed' } },
        node_summaries: { [id]: { decisions: [firstDecision(current)] } },
      });
    } else {
      scopeFor(run, current);
      write(run, { nodes: { [id]: completedEntry(current) }, node_summaries: { [id]: SUMMARY } });
    }
    const step = walk({ graph, recorded: readState(run).workflow.nodes, gate: id, inputs, defaults });
    if (!step.ok) throw new Error(`${name}/${driverName}: the walk from ${id} failed: ${JSON.stringify(step.errors)}`);
    if (step.skipped.length) write(run, { nodes: Object.fromEntries(step.skipped.map(each => [each, { status: 'skipped' }])) });
    current = step.next === null ? null : byId.get(step.next);
  }
  return reached;
}

/**
 * How an in-node question is carried under a driver, as the engine decides it:
 * a question-set request when it builds one, else in session when no driver
 * asks for it, else the default the node prose names.
 */
function inNodeUnder(t, name, driverName, questions) {
  const { driver } = DRIVERS[driverName];
  const run = scratch(t, { type: name, name: `2026-10-09-${name}-${driverName}-asked` });
  freeze(run, { definition: path.join(WORKFLOWS_DIR, `${name}.yml`), inputs: BUILT_INS[name], orchestrator: { driver } });
  const file = path.join(run.dir, '.state-patch.json');
  const carried = [];
  for (const { node, id } of questions) {
    write(run, { nodes: { [node]: { status: 'running' } } });
    fs.writeFileSync(file, JSON.stringify({ questions: [probe(id)] }));
    const result = verb(['gate-brief', `--state=${run.state}`, `--node=${node}`, '--request', `--patch-file=${file}`]);
    let transport;
    if (result.code === 0) {
      const request = JSON.parse(result.stdout);
      seen.requests.push({ at: `${name}/${driverName}/${node}/${id}`, request });
      transport = request.kind === 'question' ? 'question-set' : `request:${request.kind}`;
    } else if (/^gate-brief-questions-unsupported: /.test(result.stderr)) {
      transport = driver.kind === 'terminal' ? 'in-session' : 'default';
    } else {
      throw new Error(`gate-brief ${node}/${id} exited ${result.code}: ${result.stderr}`);
    }
    carried.push({ node, id, transport });
    write(run, { nodes: { [node]: { status: 'pending' } } });
  }
  seen.states.push({ at: `${name}/${driverName}/asked`, state: readState(run) });
  return carried;
}

/** A one-question set carrying `id`, the smallest the engine accepts. */
function probe(id) {
  return {
    id,
    header: 'Probe',
    question: 'Which way?',
    multi_select: false,
    allow_other: false,
    options: [
      { id: 'one', label: 'One', description: 'The first way.', recommended: true },
      { id: 'two', label: 'Two', description: 'The second way.' },
    ],
  };
}

/** The whole projection: per built-in, its gates and in-node questions under each driver. */
function project(t) {
  const out = {};
  for (const name of Object.keys(BUILT_INS)) {
    const questions = inNodeQuestions(proseOf(name));
    const perDriver = {};
    let graph = null;
    for (const driverName of Object.keys(DRIVERS)) {
      const gated = gatesUnder(t, name, driverName);
      graph = gated.graph;
      perDriver[driverName] = { gates: gated.gates, in_node: inNodeUnder(t, name, driverName, questions) };
    }
    const gates = graph.nodes.filter(node => node.type === 'gate').map(node => ({ id: node.id, options: optionIds(node) }));
    out[name] = { gates, in_node: questions, drivers: perDriver };
  }
  return out;
}

/** JSON with every object's keys sorted, two-space indented, a trailing newline. */
function stable(value) {
  const sort = each => Array.isArray(each) ? each.map(sort)
    : each && typeof each === 'object' ? Object.fromEntries(Object.keys(each).sort().map(key => [key, sort(each[key])]))
      : each;
  return `${JSON.stringify(sort(value), null, 2)}\n`;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('the in-node question parser finds every id each node-prose file names', () => {
  for (const [name, count] of Object.entries(IN_NODE_COUNTS)) {
    const found = inNodeQuestions(proseOf(name));
    assert.equal(found.length, count, `${name}.md: ${found.map(each => `${each.node}/${each.id}`).join(', ')}`);
    for (const { node } of found) assert.ok(node, `${name}.md: a question id outside any node section`);
  }
});

test('the product-design sketches and screens nodes name no in-node question: a turn asks nothing, the next step and the gates do', () => {
  const prose = proseOf('product-design');
  for (const node of ['sketches', 'screens']) {
    assert.ok(prose.includes(`## \`${node}\``), `the ${node} section is where the snapshot expects it`);
    assert.deepEqual(inNodeQuestions(prose).filter(each => each.node === node), []);
  }
  assert.ok(!prose.includes('mockup-refinement'), 'the retired in-node loop is named nowhere');
});

test('every built-in asks the same questions, carried the same way, under each driver', t => {
  const projected = stable(project(t));
  if (process.env.SNAPSHOT_QUESTIONS === '1') fs.writeFileSync(SNAPSHOT, projected);
  const snapshot = JSON.parse(fs.readFileSync(SNAPSHOT, 'utf8'));
  assert.deepEqual(Object.keys(snapshot).sort(), Object.keys(BUILT_INS).sort());
  for (const [name, built] of Object.entries(snapshot)) {
    assert.deepEqual(Object.keys(built.drivers).sort(), Object.keys(DRIVERS).sort(), name);
    for (const gate of built.gates) assert.ok(gate.options.length, `${name}: ${gate.id} offers no option`);
    for (const carried of Object.values(built.drivers)) {
      for (const [id, gate] of Object.entries(carried.gates)) assert.ok(gate.options.length, `${name}: ${id} carries no option`);
    }
  }
  assert.deepEqual(JSON.parse(projected), snapshot);

  // Under the built-in default every frozen built-in records the default's
  // hash, and nothing the runs wrote or were asked carries a triage.
  assert.equal(seen.states.length, Object.keys(BUILT_INS).length * Object.keys(DRIVERS).length * 2);
  for (const { at, state } of seen.states) {
    assert.equal(state.orchestrator.policy_hash, DEFAULT_HASH, at);
    assert.deepEqual(triageKeys(state), [], at);
  }
  assert.ok(seen.requests.length, 'the projection built gate requests');
  for (const { at, request } of seen.requests) assert.deepEqual(triageKeys(request), [], at);

  // The words: every gate's question and option labels under each driver, and
  // the gates a walk from the start reaches on each gate's first continue.
  const texts = stable(seen.texts);
  if (process.env.SNAPSHOT_QUESTIONS === '1') fs.writeFileSync(TEXT_SNAPSHOT, texts);
  const pinned = JSON.parse(fs.readFileSync(TEXT_SNAPSHOT, 'utf8'));
  assert.equal(Object.keys(pinned).length, Object.keys(BUILT_INS).length * Object.keys(DRIVERS).length);
  for (const [at, { gates, reached }] of Object.entries(pinned)) {
    // Empty exactly when the graph has no gate: mockup-studio has none.
    assert.equal(reached.length === 0, Object.keys(gates).length === 0, `${at}: the walk reached ${reached.length} gates of ${Object.keys(gates).length}`);
    for (const id of reached) assert.ok(Object.hasOwn(gates, id), `${at}: the walk reached ${id}, which has no pinned text`);
  }
  assert.deepEqual(JSON.parse(texts), pinned);
});

// ---------------------------------------------------------------------------
// The prose the classing write adds, read from the shipped files
// ---------------------------------------------------------------------------

/** The engine's SKILL.md, or one of its references, in LF: a Windows checkout gives markdown CRLF. */
function skillText(file = 'SKILL.md') {
  return fs.readFileSync(path.join(ENGINE_DIR, file), 'utf8').replace(/\r\n?/g, '\n');
}

/** The text of the section headed exactly `heading`, up to the next heading of its level or above. */
function sectionOf(text, heading) {
  const lines = text.split('\n');
  const start = lines.findIndex(line => line === heading);
  assert.ok(start >= 0, `no section headed ${heading}`);
  const level = heading.match(/^#+/)[0].length;
  const end = lines.findIndex((line, at) => at > start && /^#+ /.test(line) && line.match(/^#+/)[0].length <= level);
  return lines.slice(start, end === -1 ? undefined : end).join('\n');
}

/** The paragraphs of `text` that mention `needle`. */
function paragraphsNaming(text, needle) {
  return text.split(/\n\s*\n/).filter(paragraph => paragraph.includes(needle));
}

/** The publish paragraph every closing node carries under a dispatch driver. */
const PUBLISH = '**Under a dispatch driver, publish the close-out through the outbox close-out';

/** What the close-out order rule names. */
const HELD_BRIEF = '`gate-brief --node=held-approval`';

test('every closing node, and the engine\'s dispatched ending, asks held-approval before the close-out publish', () => {
  for (const name of Object.keys(BUILT_INS)) {
    const text = proseOf(name);
    const publish = text.indexOf(PUBLISH);
    assert.ok(publish >= 0, `${name}.md: no close-out publish paragraph`);
    const sectionStart = text.lastIndexOf('\n## `', publish);
    const section = text.slice(sectionStart, text.indexOf('\n## ', publish) === -1 ? undefined : text.indexOf('\n## ', publish));
    const rule = section.indexOf(HELD_BRIEF);
    assert.ok(rule >= 0, `${name}.md: the closing node's section never names ${HELD_BRIEF}`);
    assert.ok(sectionStart + rule < publish, `${name}.md: ${HELD_BRIEF} comes after the close-out publish`);
  }
  const ending = sectionOf(skillText('references/gates.md'), '## Ending a dispatched run');
  assert.ok(ending.includes(HELD_BRIEF), `gates.md § Ending a dispatched run never names ${HELD_BRIEF}`);
  assert.ok(ending.includes('`task.status: completed`'), 'the fallback\'s closing patch records task.status completed');
  assert.ok(ending.includes('nothing is held for approval: publish as usual'), 'gates.md § Ending a dispatched run names the nothing-held line');
  assert.ok(!skillText().includes('### Ending a dispatched run'), 'SKILL.md keeps no stub of its own: the brief\'s close-out line points at gates.md');
});

test('a dispatched run is recorded finished before its close-out, and the commit between the two never ends the turn', () => {
  const flat = text => text.replace(/\s+/g, ' ');
  for (const name of Object.keys(BUILT_INS)) {
    const paragraph = paragraphsNaming(proseOf(name), PUBLISH).map(flat);
    assert.equal(paragraph.length, 1, `${name}.md: one publish paragraph`);
    assert.ok(paragraph[0].includes('verb once the closing patch has recorded the run finished**'), `${name}.md: the close-out follows the closing patch`);
    assert.ok(paragraph[0].includes('A commit the task or the seed asks for goes between the closing patch and the close-out and never ends the turn: '
      + "the close-out and `run-complete` follow in the same turn, even when the commit's hooks or tests take a while."), `${name}.md: the commit does not end the turn`);
  }
  const ending = flat(sectionOf(skillText('references/gates.md'), '## Ending a dispatched run'));
  const order = ['1. the closing patch', '2. the commit', '3. the close-out', '4. `run-complete`'].map(step => ending.indexOf(step));
  assert.ok(order[0] >= 0 && order.every((at, i) => i === 0 || at > order[i - 1]), `the fixed order reads ${order}`);
  assert.ok(ending.includes("**The commit never ends the turn**: the close-out and `run-complete` come in the same turn as the commit, even when the commit's hooks or tests take a while."));
  assert.ok(ending.indexOf('write the closing patch recording `task.status: completed`') < ending.indexOf('then publish the close-out graded `failed`'), 'the refused request path keeps the order');
  assert.ok(skillText().includes('No commit is made or offered before the closing patch.'));
});

test('a driver\'s rule on committing the run\'s files wins: stated once, and pointed at wherever the commit is named', () => {
  const flat = text => text.replace(/\s+/g, ' ');
  const RULE = "**The driver's rule on committing the run's files wins**: when its brief says not to commit the state file, or the task folder, leave it out of every commit; whatever is committed must read finished.";
  const POINTER = /driver's rule on committing the run's files wins \(`references\/gates\.md` § \*Ending a dispatched run\*\)/g;
  assert.ok(flat(sectionOf(skillText('references/gates.md'), '## Ending a dispatched run')).includes(RULE), 'gates.md states the rule');
  const others = { 'writing-state.md': skillText('references/writing-state.md') };
  for (const name of Object.keys(BUILT_INS)) others[`${name}.md`] = proseOf(name);
  for (const [file, text] of Object.entries(others)) {
    assert.ok(!flat(text).includes('when its brief says not to commit'), `${file} restates the rule`);
    assert.equal((flat(text).match(POINTER) ?? []).length, file === 'development.md' ? 2 : 1, `${file} points at the rule`);
  }
  for (const name of Object.keys(BUILT_INS)) {
    assert.match(flat(paragraphsNaming(proseOf(name), PUBLISH)[0]), new RegExp(POINTER.source), `${name}.md: in its publish paragraph`);
  }
  // The engine skill is close to its print budget, so it carries a short clause and cites the section once, higher up.
  assert.ok(skillText().includes("No commit is made or offered before the closing patch. A driver may bar run files from it."));
  assert.ok(flat(skillText()).includes('(`references/gates.md` § *Ending a dispatched run*)'));
  // The warning about an early commit asks for a new one, which the rule may forbid.
  assert.ok(flat(others['writing-state.md']).includes("no driver's rule forbids committing that file (`references/gates.md` § *Ending a dispatched run*)"));
});

test('the close-out order rule adds no question-set marker, the parser counts stay, and the classing rule is stated once', () => {
  for (const [name, count] of Object.entries(IN_NODE_COUNTS)) {
    const text = proseOf(name);
    const publish = text.indexOf(PUBLISH);
    assert.ok(publish >= 0, `${name}.md: no close-out publish paragraph`);
    const sectionStart = text.lastIndexOf('\n## `', publish);
    const sectionEnd = text.indexOf('\n## ', publish);
    const closing = text.slice(sectionStart, sectionEnd === -1 ? undefined : sectionEnd);
    const held = paragraphsNaming(closing, 'held-approval');
    assert.ok(held.length >= 1, `${name}.md: the closing node's close-out order rule is missing`);
    for (const paragraph of held) {
      assert.ok(!/\*\*(With|Without) question sets\*\*/.test(paragraph), `${name}.md: a question-set marker in ${paragraph.slice(0, 80)}…`);
    }
    assert.equal(inNodeQuestions(text).length, count, `${name}.md: the parser count moved`);
  }
  const conventions = sectionOf(skillText('references/node-conventions.md'), '# Node conventions');
  const classing = conventions.split('\n').filter(line => line.includes('`ask:`'));
  assert.equal(classing.length, 1, 'references/node-conventions.md states the `ask:` classing rule once');
  assert.match(classing[0], /^\| asks \|/, 'the classing rule is the asks row');
  assert.ok(classing[0].includes('`classes_questions`'), 'the asks row names the fact that turns classing on');
});

test('every new refusal and warning has its row in the engine reference that holds its section', () => {
  const rows = {
    'gate-brief-nothing-to-ask': ['references/gates.md', '## Before every gate — the gate brief'],
    'gate-brief-nothing-held': ['references/gates.md', '## Before every gate — the gate brief'],
    'run-held-unapproved': ['references/writing-state.md', '## When run-complete refuses'],
    'commit-message-attribution': ['references/writing-state.md', '## When run-complete refuses'],
    'held-gate-skipped': ['references/writing-state.md', '# Writing state'],
    'autonomy-ceiling-parent-unread': ['references/writing-state.md', '# Writing state'],
  };
  for (const [code, [file, heading]] of Object.entries(rows)) {
    const section = sectionOf(skillText(file), heading);
    const row = section.split('\n').find(line => /^\s*(?:- |\| )/.test(line) && line.includes(`\`${code}`));
    assert.ok(row, `${file} ${heading} has no row for ${code}`);
  }
  const triage = sectionOf(skillText('references/in-node-questions.md'), '# In-node questions');
  assert.ok(triage.includes('## When the policy classes a question'), 'the classing subsection closes the in-node questions reference');
});
