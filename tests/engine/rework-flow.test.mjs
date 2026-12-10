import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { delegating, freeze, landedRequest, readState, run as runScript, scratch, scratchTree, suspendingEngine, verb, write as writeState } from '../helpers.mjs';
import { flow } from '../../plugins/maister/lib/canonical.mjs';

// The whole driven flow of a change to a question set, through the stand-in
// request writer: a marked set is asked with `rework: {kind}`, the answer picks
// one question and sends a change, the step's follow-up holds only the question
// the change reopened, and the checkpoint after the step lists the change among
// the person's choices. A change that leaves nothing open is recorded and sent
// no request, and the run goes on to the checkpoint.

const COCKPIT = { kind: 'cockpit', cwd: '/work', features: ['question-sets'] };
const WHO = { answered_by: 'dana', at: '2026-01-05T09:12:00Z', via: 'cockpit' };
const NOTE = 'Cover the tests too.';

const DEFINITION = `name: rework-flow
version: 1
description: "Scopes the work, then asks whether to go on."
nodes:
  scoping:
    uses: direct:scoping
    needs: []
  approval:
    type: gate
    needs: [scoping]
    ask: "Scoping complete. Continue?"
    options:
      continue: continue
      stop-here: stop
`;

const PROSE = `# Rework flow — node prose

## \`scoping\`

Settle what the work covers.

**With question sets** (rework, \`scope-questions\`): asked through a driver. Default: the narrower scope.

**Without question sets** (\`scope-questions\`): the narrower scope, recorded as the node's assumption.
`;

const write = (run, patch) => writeState(run, delegating(patch));
const keepOrDrop = id => ({ id, question: `Should ${id} stay in the work?`, options: [{ id: 'keep', label: 'Keep it (Recommended)' }, { id: 'drop', label: 'Drop it' }] });
const setOf = (ids, extra = {}) => ({ questions: ids.map(keepOrDrop), ...extra });

/** A run of a definition whose `scoping` node asks one marked set, running under a cockpit that carries question sets. */
function scoping(t) {
  const root = scratchTree(t, { 'rework-flow.yml': DEFINITION, 'rework-flow.md': PROSE });
  const run = scratch(t, { name: '2026-01-05-rework-flow' });
  freeze(run, { definition: path.join(root, 'rework-flow.yml'), orchestrator: { driver: COCKPIT } });
  write(run, { nodes: { scoping: { status: 'running' } } });
  return run;
}

/** `gate-request` for `scoping` with `set`, through the stand-in writer. */
function ask(engine, run, set) {
  const file = path.join(run.dir, '.state-patch.json');
  fs.writeFileSync(file, JSON.stringify(set));
  return runScript(engine, ['gate-request', `--state=${run.state}`, '--node=scoping', `--patch-file=${file}`]);
}

/** Answer the landed request as the driver does: the answer block into the request file as YAML, the node running, the marker null, then the node's answer. */
function answer(run, block) {
  const requestFile = path.join(run.dir, 'gates/scoping.request.yml');
  const request = { ...landedRequest(run, 'scoping'), answer: { ...block, ...WHO } };
  fs.writeFileSync(requestFile, Object.entries(request).map(([key, value]) => `${key}: ${flow(value, key)}\n`).join(''));
  const text = fs.readFileSync(run.state, 'utf8')
    .replace(/^( {4}scoping: \{.*?)status: suspended/m, '$1status: running')
    .replace(/^( {2}gate_pending: ).*$/m, '$1null');
  fs.writeFileSync(run.state, text);
  write(run, { node_summaries: { scoping: { answer: { ...block, ...WHO } } } });
}

const decisionsOf = run => JSON.parse(JSON.stringify(readState(run).node_summaries.scoping.decisions));

test('a change through a marked set: the follow-up asks only the reopened question, and the checkpoint lists the change', t => {
  const engine = suspendingEngine(t);
  const run = scoping(t);

  const first = ask(engine, run, setOf(['scope-breadth', 'scope-depth']));
  assert.equal(first.code, 0, first.stderr);
  const request = landedRequest(run, 'scoping');
  assert.deepEqual(request.rework, { kind: 'questions' });
  assert.equal(request.round, 1);

  answer(run, { answers: { 'scope-breadth': 'keep' }, rework: { note: NOTE } });
  const recorded = decisionsOf(run);
  assert.deepEqual(recorded.map(item => item.question_id), ['scope-breadth', 'scoping-rework']);
  assert.equal(recorded[0].answer, 'Keep it');
  assert.equal(recorded[1].rework, true);
  assert.equal(recorded[1].by, 'operator');
  assert.equal(recorded[1].answer, NOTE);

  // The follow-up asks the question the change reopened, and an answered one not listed is refused.
  const unlisted = ask(engine, run, setOf(['scope-breadth', 'scope-depth']));
  assert.equal(unlisted.code, 1, unlisted.stdout);
  assert.match(unlisted.stderr, /^gate-brief-not-reopened: .*scope-breadth/);
  const listed = ask(engine, run, setOf(['scope-breadth', 'scope-depth'], { reopened: ['scope-breadth'] }));
  assert.equal(listed.code, 0, listed.stderr);
  const followUp = landedRequest(run, 'scoping');
  assert.equal(followUp.round, 2);
  assert.deepEqual(followUp.questions.map(question => question.id), ['scope-breadth', 'scope-depth']);

  answer(run, { answers: { 'scope-breadth': 'drop', 'scope-depth': 'keep' } });
  const folded = decisionsOf(run);
  assert.equal(folded.filter(item => item.rework === true).length, 1, 'the change record stays');
  assert.deepEqual(folded.filter(item => item.question_id === 'scope-breadth').map(item => item.answer), ['Drop it'], 'the reopened answer replaces the earlier one');
  assert.equal(folded.find(item => item.question_id === 'scope-depth').answer, 'Keep it');

  write(run, {
    nodes: { scoping: { status: 'completed' } },
    node_summaries: { scoping: { summary: 'Scoped against the change.' } },
  });
  const checkpoint = verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--checkpoint']);
  assert.equal(checkpoint.code, 0, checkpoint.stderr);
  const { operator } = JSON.parse(checkpoint.stdout).decisions;
  assert.equal(operator.count, 3, 'the two answers in effect and the change are the person\'s three choices');
});

test('a change that leaves nothing open is recorded by the run, asks nothing, and the run goes on to the checkpoint', t => {
  const engine = suspendingEngine(t);
  const run = scoping(t);
  const first = ask(engine, run, setOf(['scope-breadth']));
  assert.equal(first.code, 0, first.stderr);
  answer(run, { rework: { note: 'Nothing to cover after all.' } });

  const settled = 'Nothing left to decide after the change: the scope stays as it was';
  write(run, {
    nodes: { scoping: { status: 'completed' } },
    node_summaries: { scoping: { summary: 'Applied the change; nothing was left open.', decisions: [{ decision: settled, by: 'run' }] } },
  });
  const decisions = decisionsOf(run);
  assert.deepEqual(decisions.map(item => item.by), ['operator', 'run']);
  assert.equal(decisions[1].decision, settled);
  assert.equal(fs.readdirSync(path.join(run.dir, 'gates')).filter(name => name.endsWith('.request.yml')).length, 1, 'no second request was written');

  const checkpoint = verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--checkpoint']);
  assert.equal(checkpoint.code, 0, checkpoint.stderr);
  assert.match(checkpoint.stdout, /Nothing left to decide after the change/);
});
