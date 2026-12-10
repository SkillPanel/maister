import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE, ENGINE_DIR, FIXTURES, freeze, landedRequest, reach, readState, run as runScript, scratch, suspendingEngine, verb } from '../helpers.mjs';

// A run in flight when the retired `grants` line stopped counting for anything
// but the hash, and when development went from two plan checkpoints to one. The
// state fixture is what release 3.1.0 wrote once a plan was ready, with that
// release's own graph hash; the definition fixture is the one it shipped.
//
// A run reads its definition where it started: where the plugin's files were
// replaced, this engine's development, which keeps the second checkpoint's
// entry for such a run; where they were kept, the older one, which must still
// read as the one the run froze.

const FROZEN = path.join(FIXTURES, 'runs/two-plan-checkpoints/orchestrator-state.yml');
const OLDER = path.join(FIXTURES, 'definitions/development-two-plan-checkpoints.yml');
const PLAN = 'planning-approval';
const SECOND = 'planning-approval-publish';
const CONTINUE = 'continue-to-implementation';
const OPTIONS = [[CONTINUE, 'continue'], ['revise-plan', 'revise'], ['stop-development', 'stop']];
const PLAIN = 'The plan is ready. Approve it and continue to the implementation?';
const PUSHES = 'Plan ready. Build it and push the branch?';

/** `text` as a definition at `file`, with a guide holding a section for every node. */
function place(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  const nodes = text.slice(text.search(/^nodes:/m)).match(/^ {2}[\w-]+(?=:)/gm).map(id => id.trim());
  fs.writeFileSync(file.replace(/\.yml$/, '.md'), `# Guide\n\n${nodes.map(id => `## \`${id}\`\n\nDo it.\n`).join('\n')}`);
  return file;
}

/** The run 3.1.0 left, the plan written: `home` is where a kept definition sits, null where it was replaced. */
function frozenRun(t, { publish, driven = false, home = null, edit = text => text }) {
  const run = { ...scratch(t), engine: driven ? suspendingEngine(t) : ENGINE };
  const source = home === null
    ? path.join(path.dirname(path.dirname(run.engine)), 'workflows/development.yml')
    : place(path.join(run.root, home), edit(fs.readFileSync(OLDER, 'utf8')));
  fs.writeFileSync(run.state, fs.readFileSync(FROZEN, 'utf8')
    .replace('<publish>', String(publish))
    .replace('<driver>', driven ? '{kind: cockpit, cwd: /work, features: [question-sets]}' : '{kind: terminal}')
    .replace('<engine>/workflows/development.yml', source));
  // 3.1.0 skipped the first checkpoint of a run started to publish as it walked to the second.
  if (publish) setStatus(run, PLAN, 'skipped');
  return run;
}

function setStatus(run, id, status) {
  const text = fs.readFileSync(run.state, 'utf8');
  const line = new RegExp(`^( {4}${id}: \\{kind: gate, status: )\\w+`, 'm');
  assert.match(text, line);
  fs.writeFileSync(run.state, text.replace(line, `$1${status}, completed: "2026-01-05T09:01:00Z"`));
}

const call = (run, args, stdin) => runScript(run.engine, [args[0], `--state=${run.state}`, ...args.slice(1)], stdin);
const statuses = run => [PLAN, SECOND].map(id => readState(run).workflow.nodes[id].status);

function accepted(result) {
  assert.equal(result.code, 0, result.stdout + result.stderr);
  return result.stdout;
}

const nextOf = stdout => stdout.match(/^next: ([\w-]+)/m)?.[1];
const resumedAt = run => accepted(call(run, ['resume-check', '--no-open'])).match(/"step": "([\w-]+)"/)?.[1];

/** The checkpoint `id` is due with its three options, and no implementation completes before its answer. */
function asks(run, id, question, driven) {
  const before = fs.readFileSync(run.state, 'utf8');
  const early = call(run, ['write-state'], { nodes: { implementation: { status: 'completed' } } });
  assert.equal(early.code, 1);
  assert.match(early.stderr, /^state-node-needs-unmet: /m);
  assert.equal(fs.readFileSync(run.state, 'utf8'), before);
  const request = JSON.parse(accepted(call(run, ['gate-brief', `--node=${id}`, '--request'])));
  assert.equal(request.question, question);
  assert.deepEqual(request.options.map(option => [option.id, option.effect]), OPTIONS);
  if (driven) return;
  const asked = accepted(call(run, ['gate-brief', `--node=${id}`, '--ask', '--picker=rich']));
  const picker = JSON.parse(asked.slice(asked.indexOf('{\n  "questions"'))).questions[0];
  assert.ok(picker.question.endsWith(question), picker.question);
  assert.deepEqual(picker.options.slice(0, 3).map(option => option.label.replace(' (Recommended)', '')),
    ['Continue to the implementation', 'Revise the plan', 'Stop here']);
}

/** Continue at `id` as this run's driver does, and return the step due next. */
function continued(run, id, driven) {
  if (!driven) {
    return nextOf(accepted(call(run, ['write-state', '--next'],
      { nodes: { [id]: { status: 'completed' } }, node_summaries: { [id]: { decisions: [{ option: CONTINUE }] } } })));
  }
  accepted(call(run, ['gate-request', `--node=${id}`]));
  assert.deepEqual(landedRequest(run, id).options.map(option => option.id), OPTIONS.map(([option]) => option));
  fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replace(/^ {2}gate_pending: .*$/m, '  gate_pending: null'));
  setStatus(run, id, 'completed');
  fs.appendFileSync(run.state, `  ${id}:\n    decisions:\n      - {option: ${CONTINUE}, answered_by: dana, at: "2026-01-05T09:05:00Z", via: cockpit}\n    status: completed\n`);
  return nextOf(accepted(call(run, ['write-state', '--next'], {})));
}

const builds = run => accepted(call(run, ['write-state'], { nodes: { implementation: { status: 'completed' } } }));

for (const driven of [false, true]) {
  const way = driven ? 'under a driver' : 'in a terminal';

  test(`files replaced, started to publish, ${way}: the second checkpoint asks plainly to approve the plan`, t => {
    const run = frozenRun(t, { publish: true, driven });
    assert.equal(resumedAt(run), SECOND);
    asks(run, SECOND, PLAIN, driven);
    assert.equal(continued(run, SECOND, driven), 'implementation');
    builds(run);
  });

  test(`files replaced, started plain, ${way}: the plan is approved at both checkpoints`, t => {
    const run = frozenRun(t, { publish: false, driven });
    assert.equal(resumedAt(run), PLAN);
    asks(run, PLAN, 'Approve implementation plan?', driven);
    assert.equal(continued(run, PLAN, driven), SECOND);
    asks(run, SECOND, PLAIN, driven);
    assert.equal(continued(run, SECOND, driven), 'implementation');
    builds(run);
  });

  for (const [where, home] of [
    ['older plugin kept', 'plugins-cache/3.1.0/skills/workflow-engine/workflows/development.yml'],
    ['unedited ejected development', '.maister/workflows/development.yml'],
  ]) {
    test(`${where}, started plain, ${way}: one approval, and the push question is skipped`, t => {
      const run = frozenRun(t, { publish: false, driven, home });
      assert.equal(resumedAt(run), PLAN);
      asks(run, PLAN, 'Approve implementation plan?', driven);
      assert.equal(continued(run, PLAN, driven), 'implementation');
      assert.deepEqual(statuses(run), ['completed', 'skipped']);
      builds(run);
    });

    test(`${where}, started to publish, ${way}: it asks what it was started for`, t => {
      const run = frozenRun(t, { publish: true, driven, home });
      assert.equal(resumedAt(run), SECOND);
      asks(run, SECOND, PUSHES, driven);
      assert.equal(continued(run, SECOND, driven), 'implementation');
      builds(run);
    });
  }
}

test('an ejected development somebody edited still reads as changed', t => {
  const home = '.maister/workflows/development.yml';
  const brief = options => call(frozenRun(t, { publish: false, home, ...options }), ['gate-brief', `--node=${PLAN}`]).stderr;
  assert.doesNotMatch(brief({}), /graph-drift/);
  assert.match(brief({ edit: text => text.replace(PUSHES, 'Build it?') }), /gate-brief-graph-drift/);
  assert.match(brief({ edit: text => text.replace('grants: [push, pr-create]', 'grants: [push]') }), /gate-brief-graph-drift/);
});

for (const publish of [false, true]) {
  test(`a new run ${publish ? 'started to publish' : 'started plain'} never reaches the second checkpoint`, t => {
    const run = { ...scratch(t), engine: ENGINE };
    freeze(run, { definition: path.join(ENGINE_DIR, 'workflows/development.yml'), inputs: { task_description: 'Add a page', publish } });
    reach(run, { nodes: { 'gap-analysis': { status: 'completed', values: { has_reproducible_defect: false, mockups_needed: false, risk_level: 'low' } } } });
    reach(run, { nodes: { planning: { status: 'completed' } }, node_summaries: { planning: { headline: 'Ready.', summary: 'A plan.' } } });
    assert.equal(continued(run, PLAN, false), 'implementation');
    assert.deepEqual(statuses(run), ['completed', 'skipped']);
  });
}

// An own workflow: its list is out of the order grants once hashed in, beside a
// plain spelling. Each expected hash was printed by the last engine that still
// read grants as a key, 3.1.0's definition included.
const OWN = [
  'name: own-ship', 'version: 1',
  'inputs:', '  ship: {type: bool, required: false, default: false}',
  'nodes:',
  '  build:', '    uses: direct:build', '    needs: []',
  '  ship-approval:', '    type: gate', '    needs: [build]', '    when: "${inputs.ship}"', '    ask: "Built. Ship it?"', '    options:',
  '      ship: {grants: [tag, spend, pr-create, push], effect: continue}', '      halt: stop',
  '  wrapup:', '    uses: direct:wrapup', '    needs: [ship-approval]', '',
].join('\n');

const resolved = file => JSON.parse(accepted(verb(['resolve', `--definition=${file}`])));

test('a retired grants line counts in the hash as it always did, and nothing prints it', t => {
  const { root } = scratch(t);
  for (const [file, hash] of [
    [place(path.join(root, 'older/development.yml'), fs.readFileSync(OLDER, 'utf8')), 'sha256:75d23dbd6f811df3cb0c8441b4bb97b8969ca1ba34b362be46a782c4c6caf868'],
    [place(path.join(root, 'own/own-ship.yml'), OWN), 'sha256:24b92b9fabed56ba23f033cfb8fb16c87225628933b31dfbe40baf00fd38455f'],
  ]) {
    const graph = resolved(file);
    assert.equal(graph.graph_hash, hash, file);
    assert.doesNotMatch(JSON.stringify(graph.nodes), /grants/);
  }
});

test("an own workflow with a grants line, in flight, still skips the checkpoint its guard turns off", t => {
  const run = { ...scratch(t, { type: 'own-ship' }), engine: ENGINE };
  const definition = place(path.join(run.root, '.maister/workflows/own-ship.yml'), OWN);
  freeze(run, { definition });
  // The hash the older engine froze, whatever this one would write.
  fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replace(/^( {2}graph_hash: ).*$/m, '$1"sha256:24b92b9fabed56ba23f033cfb8fb16c87225628933b31dfbe40baf00fd38455f"'));
  const next = accepted(call(run, ['write-state', '--next'], { nodes: { build: { status: 'completed' } }, node_summaries: { build: { headline: 'Built.', summary: 'Built.' } } }));
  assert.match(next, /^skipped: ship-approval /m);
  assert.equal(nextOf(next), 'wrapup');
});
