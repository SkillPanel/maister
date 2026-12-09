// A checkpoint's answer has one place: an item of `node_summaries.<gate>.decisions`
// holding the chosen option's id, sent with the gate's completion. The writer
// records the values a continue sets from that item and from nowhere else, so
// an answer sent on the gate's own node entry used to land as an unknown key:
// the gate completed with no values, and every guard after it could not be
// read. Such a write is refused on every host, with the patch in shape spelled;
// a value-setting gate completed with no answer at all lands with a warning;
// and the brief of a step behind it says which gate holds no value and why.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, FIXTURES, delegating, freeze, readState, scratch, verb, write } from '../helpers.mjs';

const RESEARCH = path.join(ENGINE_DIR, 'workflows/research.yml');
const DEVELOPMENT = path.join(ENGINE_DIR, 'workflows/development.yml');
const PRODUCT_DESIGN = path.join(ENGINE_DIR, 'workflows/product-design.yml');
const OPTIONAL_STEP = path.join(FIXTURES, 'definitions/optional-step.yml');

/** The patch a refusal or a warning spells for `gate`'s answer. */
const shape = (gate, option = '<chosen id>') => `{"nodes": {"${gate}": {"status": "completed"}}, "node_summaries": {"${gate}": {"decisions": [{"option": "${option}"}]}}}`;

/** One `write-state`, refused or not; `next` adds the walk after the write. */
function send(run, patch, { next = false } = {}) {
  return verb(['write-state', `--state=${run.state}`, ...(next ? ['--next'] : [])], patch);
}

/** A write that must be refused, leaving the state file as it was. */
function refused(run, patch, options) {
  const before = fs.readFileSync(run.state, 'utf8');
  const result = send(run, patch, options);
  assert.equal(result.code, 1, `expected a refusal, got exit ${result.code}: ${result.stdout}${result.stderr}`);
  assert.equal(result.stdout, '', 'a refused write reports no changed paths and walks nothing');
  assert.equal(fs.readFileSync(run.state, 'utf8'), before, 'a refused write leaves the state file byte-for-byte as it was');
  return result;
}

/** A research run waiting at the foundation gate. */
function atFoundation(t) {
  const run = scratch(t, { type: 'research', name: '2026-10-08-gate-answer-shape' });
  freeze(run, { definition: RESEARCH, inputs: { question: 'Is there anything to build?' } });
  write(run, delegating({
    nodes: { 'research-foundation': { status: 'completed', values: { confidence_level: 'medium', conclusions: 'nothing-to-build' } } },
    node_summaries: { 'research-foundation': { summary: 'Nothing has to be built.' } },
  }));
  return run;
}

/** A run of the optional-step fixture waiting at its first gate. */
function atSpecificationApproval(t) {
  const run = scratch(t);
  freeze(run, { definition: OPTIONAL_STEP });
  write(run, { nodes: { specification: { status: 'completed' } }, node_summaries: { specification: { summary: 'Wrote the specification.' } } });
  return run;
}

const statusOf = (run, id) => readState(run).workflow.nodes[id].status;
const warningsOf = result => result.stderr.split('\n').filter(line => line.startsWith('warning: gate-answer-missing:'));

test('research: an answer sent on the foundation gate\'s node entry is refused, and the patch it spells walks the run to its final summary', t => {
  const run = atFoundation(t);
  const result = refused(run, {
    nodes: { 'foundation-approval': { status: 'completed', decisions: [{ option: 'finish-with-research' }] } },
  }, { next: true });
  assert.match(result.stderr, /^state-summary-item-invalid: /);
  assert.match(result.stderr, /sends the answer on the node entry of foundation-approval/);
  assert.ok(result.stderr.includes(shape('foundation-approval', 'finish-with-research')), result.stderr);

  // The patch the refusal spells, sent as given.
  const spelled = JSON.parse(shape('foundation-approval', 'finish-with-research'));
  const landed = send(run, spelled, { next: true });
  assert.equal(landed.code, 0, landed.stderr);
  const state = readState(run);
  assert.deepEqual(state.workflow.nodes['foundation-approval'].values, { brainstorming_enabled: false, design_enabled: false });
  assert.equal(state.workflow.nodes['foundation-approval'].decisions, undefined, 'no answer is kept on the node entry');
  const [answer] = state.node_summaries['foundation-approval'].decisions;
  assert.deepEqual([answer.option, answer.by], ['finish-with-research', 'operator']);
  for (const id of ['findings-approval', 'solution-generation', 'solution-convergence', 'convergence-approval', 'high-level-design', 'design-approval']) {
    assert.equal(state.workflow.nodes[id].status, 'skipped', id);
  }
  assert.match(landed.stdout, /^next: completion \(Final summary\) — its brief follows$/m);
  assert.deepEqual(warningsOf(landed), []);
});

for (const [key, value, option] of [
  ['decisions', [{ option: 'continue-to-planning' }], 'continue-to-planning'],
  ['decisions', [{ option: 'revise-specification', note: 'Shorter.' }], 'revise-specification'],
  ['answer', 'continue-to-audit', 'continue-to-audit'],
  ['answer', { option: 'continue-to-audit', answered_by: 'operator' }, 'continue-to-audit'],
  ['option', 'stop-here', 'stop-here'],
  ['decisions', ['approved'], '<chosen id>'],
  ['answer', '', '<chosen id>'],
]) {
  test(`an answer on a gate's node entry as ${key}: ${JSON.stringify(value)} is refused, naming ${option}`, t => {
    const run = atSpecificationApproval(t);
    const result = refused(run, { nodes: { 'specification-approval': { status: 'completed', [key]: value } } });
    assert.match(result.stderr, /^state-summary-item-invalid: /);
    assert.ok(result.stderr.includes(`sends the answer on the node entry of specification-approval, as ${key}`), result.stderr);
    assert.ok(result.stderr.includes(shape('specification-approval', option)), result.stderr);
  });
}

test('the answer on the node entry is refused even when the summary carries it too, and on a gate that sets nothing', t => {
  const run = atSpecificationApproval(t);
  const both = refused(run, {
    nodes: { 'specification-approval': { status: 'completed', decisions: [{ option: 'continue-to-audit' }] } },
    node_summaries: { 'specification-approval': { decisions: [{ option: 'continue-to-audit' }] } },
  });
  assert.match(both.stderr, /^state-summary-item-invalid: /);

  write(run, JSON.parse(shape('specification-approval', 'continue-to-audit')));
  write(run, { nodes: { audit: { status: 'completed' } }, node_summaries: { audit: { summary: 'Audited.' } } });
  const plain = refused(run, { nodes: { 'audit-approval': { status: 'completed', answer: 'continue-on' } } });
  assert.ok(plain.stderr.includes(shape('audit-approval', 'continue-on')), plain.stderr);
});

test('a step\'s node entry is not judged: only a gate\'s answer has that one place', t => {
  const run = scratch(t);
  freeze(run, { definition: OPTIONAL_STEP });
  const result = send(run, { nodes: { specification: { status: 'completed', decisions: [{ option: 'x' }] } } });
  assert.equal(result.code, 0, result.stderr);
});

for (const [name, definition, inputs, gate, option] of [
  ['research', RESEARCH, { question: 'Which store?' }, 'foundation-approval', 'continue-to-design'],
  ['research', RESEARCH, { question: 'Which store?' }, 'convergence-approval', 'finish-without-design'],
  ['development', DEVELOPMENT, { task_description: 'Add a field.' }, 'verification-approval', 'continue-past-verification'],
  ['product-design', PRODUCT_DESIGN, { task_description: 'A notes page.' }, 'problem-approval', 'brief-with-spec'],
]) {
  test(`built-in ${name}: ${gate} sets values from its answer, and refuses that answer on its node entry`, t => {
    const run = scratch(t, { type: name, name: '2026-10-08-gate-answer-shape' });
    freeze(run, { definition, inputs });
    const gateEntry = readState(run).workflow.nodes[gate];
    assert.ok(gateEntry.sets && Object.hasOwn(gateEntry.sets, option), `${gate} offers ${option} with values to set`);
    const result = refused(run, { nodes: { [gate]: { status: 'completed', decisions: [{ option }] } } });
    assert.match(result.stderr, /^state-summary-item-invalid: /);
    assert.ok(result.stderr.includes(shape(gate, option)), result.stderr);
  });
}

test('no built-in gate that sets values is left out of the cases above', () => {
  const covered = { research: ['convergence-approval', 'foundation-approval'], development: ['verification-approval'], 'product-design': ['problem-approval'] };
  for (const file of fs.readdirSync(path.join(ENGINE_DIR, 'workflows')).filter(each => each.endsWith('.yml'))) {
    const resolved = verb(['resolve', `--definition=${path.join(ENGINE_DIR, 'workflows', file)}`]);
    assert.equal(resolved.code, 0, resolved.stderr);
    const graph = JSON.parse(resolved.stdout);
    const setting = graph.nodes.filter(node => node.type === 'gate'
      && Object.values(node.options ?? {}).some(each => each && typeof each === 'object' && each.sets)).map(node => node.id).sort();
    assert.deepEqual(setting, covered[graph.name] ?? [], `${graph.name}: the gates whose continue sets values`);
  }
});

test('a value-setting gate completed with no answer lands with a warning that spells the answer\'s patch', t => {
  const run = atSpecificationApproval(t);
  const result = send(run, { nodes: { 'specification-approval': { status: 'completed' } } });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(statusOf(run, 'specification-approval'), 'completed', 'the status is written as sent');
  assert.equal(readState(run).workflow.nodes['specification-approval'].values, undefined);
  const [warning, ...rest] = warningsOf(result);
  assert.deepEqual(rest, []);
  assert.match(warning, /^warning: gate-answer-missing:specification-approval — /);
  assert.ok(warning.includes(shape('specification-approval')), warning);

  // The answer recorded afterwards settles it: the values land and nothing warns.
  const answered = send(run, JSON.parse(shape('specification-approval', 'continue-to-planning')));
  assert.equal(answered.code, 0, answered.stderr);
  assert.deepEqual(warningsOf(answered), []);
  assert.deepEqual(readState(run).workflow.nodes['specification-approval'].values, { audit_enabled: false });
});

test('the warning stays quiet for an answer already held, a stop, a gate that sets nothing and a gate not moved', t => {
  // The answer first and the status second: two writes, one answer.
  const twoWrites = atSpecificationApproval(t);
  write(twoWrites, { node_summaries: { 'specification-approval': { decisions: [{ option: 'continue-to-planning' }] } } });
  assert.deepEqual(warningsOf(send(twoWrites, { nodes: { 'specification-approval': { status: 'completed' } } })), []);
  // Completed again, and an empty write: the gate is not moved by either.
  assert.deepEqual(warningsOf(send(twoWrites, { nodes: { 'specification-approval': { status: 'completed' } } })), []);
  assert.deepEqual(warningsOf(send(twoWrites, {})), []);

  // A stop is an answer, though it sets no value.
  const stopped = atSpecificationApproval(t);
  const stop = send(stopped, {
    nodes: { 'specification-approval': { status: 'completed' } },
    node_summaries: { 'specification-approval': { decisions: [{ option: 'stop-here' }] } },
  });
  assert.equal(stop.code, 0, stop.stderr);
  assert.deepEqual(warningsOf(stop), []);

  // A gate whose continue sets nothing leaves no guard unreadable.
  const plain = atSpecificationApproval(t);
  write(plain, JSON.parse(shape('specification-approval', 'continue-to-audit')));
  write(plain, { nodes: { audit: { status: 'completed' } }, node_summaries: { audit: { summary: 'Audited.' } } });
  const bare = send(plain, { nodes: { 'audit-approval': { status: 'completed' } } });
  assert.equal(bare.code, 0, bare.stderr);
  assert.deepEqual(warningsOf(bare), []);
});

test('node-brief: a guard reading a completed gate that holds no value says which gate and how to record its answer', t => {
  const run = atSpecificationApproval(t);
  const guard = '${specification-approval.values.audit_enabled}';
  const whenOf = () => {
    const brief = verb(['node-brief', `--state=${run.state}`, '--node=audit']);
    assert.equal(brief.code, 0, brief.stderr);
    return brief.stdout.split('\n').find(line => line.startsWith('when: '));
  };
  // The gate not yet answered: nothing is wrong, the guard simply cannot be read yet.
  assert.equal(whenOf(), `when: ${guard} — now not yet decidable`);

  send(run, { nodes: { 'specification-approval': { status: 'completed' } } });
  const stuck = whenOf();
  assert.ok(stuck.startsWith(`when: ${guard} — now not yet decidable: specification-approval is recorded completed with no answer`), stuck);
  assert.ok(stuck.includes(shape('specification-approval')), stuck);
  assert.equal(statusOf(run, 'audit'), 'pending', 'an undecidable guard starts nothing');

  write(run, { node_summaries: { 'specification-approval': { decisions: [{ option: 'continue-to-audit' }] } } });
  assert.equal(whenOf(), `when: ${guard} — now true`);
});

// ---------------------------------------------------------------------------
// an answer is an answer of the attempt the gate is on
// ---------------------------------------------------------------------------

/** The answer as a session wrote it with the id under `decision`: the gate completed, no `option`. */
const unoptioned = (gate, id) => ({ nodes: { [gate]: { status: 'completed' } }, node_summaries: { [gate]: { decisions: [{ decision: id, by: 'operator' }] } } });

/** The `next:` line that names no step while `gate`'s answer is missing. */
const heldBack = gate => `next: none yet — ${gate} is recorded completed with no answer, so the guard of audit (Specification audit) cannot be read: `
  + `record its answer through write-state --next: ${shape(gate)}`;

/** A run of the optional-step fixture asked its first gate a second time: revised once, the specification written again. */
function askedAgain(t) {
  const run = atSpecificationApproval(t);
  const revised = verb(['gate-revise', `--state=${run.state}`, '--node=specification-approval', '--option=revise-specification'], { note: 'Shorter.' });
  assert.equal(revised.code, 0, revised.stderr);
  write(run, { nodes: { specification: { status: 'running' } } });
  write(run, { nodes: { specification: { status: 'completed' } }, node_summaries: { specification: { summary: 'Wrote the specification again, shorter.' } } });
  const gate = readState(run).workflow.nodes['specification-approval'];
  assert.deepEqual([gate.status, gate.attempt], ['pending', 2]);
  return run;
}

/** No step is offered: no brief follows, nothing is started, and the gate holds no value. */
function nothingOffered(run, result) {
  assert.equal(result.code, 0, result.stderr);
  assert.ok(result.stdout.endsWith(`\n${heldBack('specification-approval')}\n`), result.stdout);
  assert.doesNotMatch(result.stdout, /its brief follows|run node-brief for it|^## Node: /m);
  assert.equal(readState(run).workflow.nodes['specification-approval'].values, undefined);
  for (const id of ['audit', 'audit-approval', 'planning']) assert.equal(statusOf(run, id), 'pending', id);
}

test('first ask: an answer recorded with no option is warned, and no step is named next until it is recorded', t => {
  const run = atSpecificationApproval(t);
  const result = send(run, unoptioned('specification-approval', 'continue-to-planning'), { next: true });
  const [warning, ...rest] = warningsOf(result);
  assert.deepEqual(rest, []);
  assert.ok(warning.startsWith('warning: gate-answer-missing:specification-approval — it is recorded completed with no answer among node_summaries.specification-approval.decisions, so the values'), warning);
  assert.ok(warning.endsWith(shape('specification-approval')), warning);
  nothingOffered(run, result);

  // Without the walk, the write's own line is the same one.
  const plain = atSpecificationApproval(t);
  const alone = send(plain, unoptioned('specification-approval', 'continue-to-planning'));
  assert.equal(warningsOf(alone).length, 1);
  nothingOffered(plain, alone);
});

test('second ask after a revise: the same write is warned too, the revise is no answer to it, and no step is named next', t => {
  const run = askedAgain(t);
  const result = send(run, unoptioned('specification-approval', 'continue-to-planning'), { next: true });
  const [warning, ...rest] = warningsOf(result);
  assert.deepEqual(rest, []);
  assert.ok(warning.startsWith('warning: gate-answer-missing:specification-approval — it is recorded completed with no answer of this attempt among '
    + 'node_summaries.specification-approval.decisions (the one held there answered an earlier ask), so the values'), warning);
  assert.ok(warning.endsWith(shape('specification-approval')), warning);
  nothingOffered(run, result);

  // The step behind the gate, briefed by hand, names the gate and the write as on a first ask.
  const brief = verb(['node-brief', `--state=${run.state}`, '--node=audit']);
  assert.equal(brief.code, 0, brief.stderr);
  const when = brief.stdout.split('\n').find(line => line.startsWith('when: '));
  assert.ok(when.includes('not yet decidable: specification-approval is recorded completed with no answer'), when);
  assert.ok(when.includes(shape('specification-approval')), when);
  assert.equal(statusOf(run, 'audit'), 'pending', 'an undecidable guard starts nothing');

  // An empty write judges the completed gate again and still records no value from the revise.
  assert.equal(send(run, {}).code, 0);
  assert.equal(readState(run).workflow.nodes['specification-approval'].values, undefined);
});

test('second ask after a revise, answered with its option: the values land, the walk goes on, and the revise stays as history', t => {
  // Sent at once, and sent after the write that lacked it: the same end either way.
  for (const late of [false, true]) {
    const run = askedAgain(t);
    if (late) send(run, unoptioned('specification-approval', 'continue-to-planning'), { next: true });
    const result = send(run, JSON.parse(shape('specification-approval', 'continue-to-planning')), { next: true });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(warningsOf(result), []);
    const state = readState(run);
    assert.deepEqual(state.workflow.nodes['specification-approval'].values, { audit_enabled: false });
    for (const id of ['audit', 'audit-approval']) assert.equal(state.workflow.nodes[id].status, 'skipped', id);
    assert.match(result.stdout, /^next: planning \(Planning\) — its brief follows$/m);
    assert.doesNotMatch(result.stdout, /^next: none yet/m);
    const decisions = state.node_summaries['specification-approval'].decisions.filter(item => typeof item.option === 'string');
    assert.deepEqual(decisions.map(item => [item.option, item.attempt]), [['revise-specification', 1], ['continue-to-planning', undefined]]);
  }
});

test('a completed gate asked again that holds only its earlier revise reads as not answered wherever its answer is read', t => {
  const run = askedAgain(t);
  send(run, unoptioned('specification-approval', 'continue-to-planning'));
  // The brief of the gate itself: answered, naming no option the revise would lend it.
  const asked = verb(['gate-brief', `--state=${run.state}`, '--node=specification-approval']);
  assert.equal(asked.code, 1, asked.stdout);
  assert.match(asked.stderr, /^gate-brief-already-answered: --node=specification-approval is already answered; /);
  assert.doesNotMatch(asked.stderr, /revise-specification/);
});

test('the references name the one place of a checkpoint\'s answer and the new warning', () => {
  const gates = fs.readFileSync(path.join(ENGINE_DIR, 'references/gates.md'), 'utf8');
  assert.match(gates, /node_summaries\.<gate>\.decisions/);
  assert.match(gates, /never on the gate's entry under `nodes`/);
  const writing = fs.readFileSync(path.join(ENGINE_DIR, 'references/writing-state.md'), 'utf8');
  assert.match(writing, /^- \*\*`gate-answer-missing:<gate>`\*\*/m);
  const bullet = writing.slice(writing.indexOf('- **`gate-answer-missing:<gate>`**')).split('\n- **')[0].replace(/\s+/g, ' ');
  assert.ok(bullet.includes('no answer of the gate\'s current attempt'), bullet);
  assert.ok(bullet.includes('no step is named next'), bullet);
  const row = writing.split('\n').find(line => line.startsWith('| `state-summary-item-invalid` |'));
  assert.match(row, /answer on its node entry/);
});

// ---------------------------------------------------------------------------
// a question set's answer block with a change to the whole set
// ---------------------------------------------------------------------------
//
// `rework: {note}` is the one change a set's answer may carry beside its
// `answers`: exactly a non-empty note, an `option` beside it only the literal
// `rework`. A request that offered no change (`rework` absent) takes none, and
// the writer refuses it with nothing written.

const REWORK = path.join(FIXTURES, 'definitions/rework.yml');
const SET_REQUEST = fs.readFileSync(path.join(FIXTURES, 'gates/question-set.request.yml'), 'utf8');
const WHO = { answered_by: 'dana', at: '2026-01-05T09:12:00Z', via: 'cockpit' };

/** A rework run with `scoping` running and its question-set request on disk, offering a change unless `offered` is false. */
function scopingAsked(t, { offered = true } = {}) {
  const run = scratch(t, { name: '2026-01-05-rework' });
  freeze(run, { definition: REWORK, orchestrator: { driver: { kind: 'cockpit', cwd: '/work', features: ['question-sets'] } } });
  write(run, { nodes: { scoping: { status: 'running' } } });
  fs.mkdirSync(path.join(run.dir, 'gates'), { recursive: true });
  const text = SET_REQUEST.replace(/^node: analysis$/m, 'node: scoping').replace(/^( {4}node: )analysis$/m, '$1scoping')
    .replace(/^round: 1$/m, `round: 1${offered ? '\nrework:\n  kind: questions' : ''}`);
  fs.writeFileSync(path.join(run.dir, 'gates/scoping.request.yml'), text);
  return run;
}

const answering = answer => ({ node_summaries: { scoping: { answer: { ...answer, ...WHO } } } });

for (const [what, answer, reason] of [
  ['a change beside an option other than rework', { option: 'all', rework: { note: 'Narrower.' } }, /beside a change/],
  ['a change that is not an object', { rework: 'Narrower.' }, /"rework" must be \{"note": "<text>"\}/],
  ['a change with a key beside its note', { rework: { note: 'Narrower.', scope: 'all' } }, /"rework" must be \{"note": "<text>"\}/],
  ['a change with an empty note', { rework: { note: '  ' } }, /"rework" must be \{"note": "<text>"\}/],
  ['a change naming a question the request does not ask', { answers: { 'tag-colour': 'red' }, rework: { note: 'Narrower.' } }, /names "tag-colour"/],
  ['no change, and a question left unanswered', { answers: { 'tag-filter': 'all' } }, /question "tag-case" has no answer/],
]) {
  test(`a question set's answer block refuses ${what}, state-question-answer-invalid, nothing written`, t => {
    const run = scopingAsked(t);
    const result = refused(run, answering(answer));
    assert.match(result.stderr, /^state-question-answer-invalid: the answer recorded for scoping cannot be folded: /);
    assert.match(result.stderr, reason);
  });
}

test('a change answered to a request that offered none is refused state-rework-not-offered, the state file byte-identical', t => {
  const run = scopingAsked(t, { offered: false });
  const result = refused(run, answering({ answers: { 'tag-filter': 'all' }, rework: { note: 'Narrower.' } }));
  assert.equal(result.stderr.split('\n')[0], 'state-rework-not-offered: the answer recorded for scoping asks for a change, and its request offered none: '
    + 'the set is not marked for a change, or it was its last round. Nothing was written');
});
