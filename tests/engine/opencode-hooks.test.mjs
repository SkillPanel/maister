import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { opencodeRoot } from '../helpers.mjs';
import { slashPath } from '../../plugins/maister/lib/shell-path.mjs';

// The hooks the opencode build ships, run from the built tree the way the
// plugin module starts them: Node on the script, the payload on stdin. The
// module hands each script the payload its Codex branch reads — `session_id`,
// `cwd`, `tool_name` (`shell` or `question`), `tool_input`, and `agent_id` for
// a subagent only — and after a question `tool_response` (`{answers: [[label,
// …], …]}`) or `error` (the message) when the call failed. It reads Claude
// Code's output shape back. The label map beside a question record is an array
// in call order, `[{id, labels: {<label>: <option id>}}]`.

const HOOKS = () => path.join(opencodeRoot(), 'hooks');
const LABELS = '.ask.labels.json';
const NOTE = '.ask.result.json';
const SESSION = 'ses_4f1a2b3c4d5e6f';

function hook(script, input) {
  const result = spawnSync(process.execPath, [path.join(HOOKS(), script)], {
    input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8',
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr, json: result.stdout.trim() ? JSON.parse(result.stdout) : null };
}

/** A fresh project root under the OS temp directory, removed when the test ends. */
function projectRoot(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maister-opencode-hooks-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

/** A run directory with its state, active (a node running), holding `files` (name → JSON value). */
function opencodeRun(root, name, files = {}) {
  const dir = path.join(root, '.maister/tasks/development', name);
  fs.mkdirSync(path.join(dir, 'display'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'orchestrator-state.yml'), 'workflow: {}\n');
  fs.writeFileSync(path.join(dir, 'display/status.json'), JSON.stringify({ nodes: { build: { status: 'running' } } }));
  for (const [file, value] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), `${JSON.stringify(value, null, 2)}\n`);
  return dir;
}

const readIn = (dir, file) => { try { return JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')); } catch { return null; } };
const at = note => (note === null ? null : { ...note, at: '<at>' });

// ---- the call the engine prints, and its label map

const PRINTED = {
  questions: [
    {
      header: 'Spec',
      question: 'Done: the spec is written.\nDecided by the run:\n- Default kept in the store\nApprove specification?',
      options: [
        { label: 'Continue to planning (Recommended)', description: 'Writes the implementation plan next' },
        { label: 'Stop here', description: 'Keeps everything written so far' },
      ],
      multiple: false,
    },
    {
      header: 'Follow-ups',
      question: 'Which follow-ups should be filed?',
      options: [
        { label: 'Alpha', description: 'Opens alpha' },
        { label: 'Beta', description: 'Opens beta' },
      ],
      multiple: true,
    },
  ],
};
const PRINTED_LABELS = [
  { id: 'decision', labels: { 'Continue to planning': 'continue-to-planning', 'Stop here': 'stop-development' } },
  { id: 'follow-ups', labels: { Alpha: 'alpha', Beta: 'beta' } },
];
/** The same call as a session retyped it: the run's decisions dropped, headers and labels kept. */
const RETYPED = { questions: [{ ...PRINTED.questions[0], question: 'Approve specification?' }, PRINTED.questions[1]] };

const guard = (command, extra = {}) => hook('block-destructive-commands.mjs', {
  session_id: SESSION, cwd: os.tmpdir(), tool_name: 'shell', tool_input: { command }, ...extra,
});
const handOver = (root, call, extra = {}) => hook('hand-over-question.mjs', {
  session_id: SESSION, cwd: root, tool_name: 'question', tool_input: call, ...extra,
});
const outcome = (root, call, after) => hook('record-question-outcome.mjs', {
  session_id: SESSION, cwd: root, tool_name: 'question', tool_input: call, ...after,
});

// ---------------------------------------------------------------------------
// the guard
// ---------------------------------------------------------------------------

test('guard: a payload carrying agent_id is a subagent, and its git clean is denied in Claude Code\'s shape', () => {
  const denied = guard('git clean -fd', { agent_id: 'ses_child_9z8y7x' });
  assert.equal(denied.code, 0, denied.stderr);
  assert.deepEqual(denied.json, { hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'deny',
    permissionDecisionReason: 'Destructive command blocked for subagent \'ses_child_9z8y7x\': git clean -fd',
  } });
  assert.equal(guard('git status', { agent_id: 'ses_child_9z8y7x' }).stdout, '', 'an ordinary command goes through');
});

test('guard: no name is whitelisted on opencode, so a subagent named test-suite-runner is denied too', () => {
  for (const extra of [{ agent_id: 'test-suite-runner' }, { agent_id: 'maister:test-suite-runner', agent_type: 'maister:test-suite-runner' }]) {
    const denied = guard('git clean -fd', extra);
    assert.equal(denied.code, 0, denied.stderr);
    assert.equal(denied.json?.hookSpecificOutput?.permissionDecision, 'deny', JSON.stringify(extra));
  }
});

test('guard: a subagent\'s checkout of files and restore of the working tree are denied; a branch switch goes through', () => {
  const trial = 'git checkout README.md src/index.mjs src/stats.mjs test/stats.test.mjs';
  assert.equal(guard(trial, { agent_id: 'ses_child_9z8y7x' }).json?.hookSpecificOutput?.permissionDecisionReason,
    `Destructive command blocked for subagent 'ses_child_9z8y7x': ${trial} (it discards uncommitted changes to files; switch branches with git switch)`);
  for (const command of ['git checkout -- src/a.mjs', 'git restore README.md', 'git switch -f main']) {
    assert.equal(guard(command, { agent_id: 'ses_child_9z8y7x' }).json?.hookSpecificOutput?.permissionDecision, 'deny', command);
  }
  for (const command of ['git checkout main', 'git checkout -b feat', 'git switch main', 'git restore --staged a.txt']) {
    assert.equal(guard(command, { agent_id: 'ses_child_9z8y7x' }).stdout, '', command);
  }
  assert.equal(guard('git restore README.md').stdout, '', 'the main session is never judged');
});

test('guard: the main session, a payload with no agent_id, is never judged', () => {
  for (const extra of [{}, { agent_id: '' }, { agent_type: 'maister:task-group-implementer' }]) {
    const main = guard('git clean -fd', extra);
    assert.deepEqual([main.code, main.stdout], [0, ''], JSON.stringify(extra));
  }
});

// ---------------------------------------------------------------------------
// the hand-over
// ---------------------------------------------------------------------------

test('hand-over: a retyped question call whose headers and labels match in order gets the printed call as updatedInput, once; the label map stays', t => {
  const root = projectRoot(t);
  const dir = opencodeRun(root, '2026-12-05-a', { '.ask.json': PRINTED, [LABELS]: PRINTED_LABELS });
  const labelsBefore = fs.readFileSync(path.join(dir, LABELS), 'utf8');

  // A subagent's call, a call with another header, and one with its labels in another order are left as written.
  assert.equal(handOver(root, RETYPED, { agent_id: 'ses_child_9z8y7x' }).stdout, '');
  const renamed = structuredClone(RETYPED);
  renamed.questions[0].header = 'Approval';
  assert.equal(handOver(root, renamed).stdout, '');
  const reordered = structuredClone(RETYPED);
  reordered.questions[1].options.reverse();
  assert.equal(handOver(root, reordered).stdout, '');
  assert.equal(fs.existsSync(path.join(dir, '.ask.json')), true, 'no call so far was the printed one');

  // The mark on the recommended label does not tell two calls apart.
  const unmarked = structuredClone(RETYPED);
  unmarked.questions[0].options[0].label = 'Continue to planning';
  const result = handOver(root, unmarked);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.json, { hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: PRINTED } });
  assert.equal(fs.existsSync(path.join(dir, '.ask.json')), false);
  assert.deepEqual(readIn(dir, '.ask.used.json'), PRINTED);
  assert.equal(fs.readFileSync(path.join(dir, LABELS), 'utf8'), labelsBefore, 'the label map is never renamed or removed');
  assert.equal(handOver(root, RETYPED).stdout, '', 'a used record hands nothing over');
});

test('hand-over: fails open on a stale record, on no record and on input it cannot read', t => {
  const root = projectRoot(t);
  const dir = opencodeRun(root, '2026-12-05-a', { '.ask.json': PRINTED, [LABELS]: PRINTED_LABELS });
  const old = new Date(Date.now() - 11 * 60 * 1000);
  fs.utimesSync(path.join(dir, '.ask.json'), old, old);
  const stale = handOver(root, RETYPED);
  assert.deepEqual([stale.code, stale.stdout], [0, '']);
  assert.equal(fs.existsSync(path.join(dir, '.ask.json')), true, 'a stale record is left alone');

  const empty = projectRoot(t);
  opencodeRun(empty, '2026-12-05-b');
  assert.deepEqual([handOver(empty, RETYPED).code, handOver(empty, RETYPED).stdout], [0, '']);
  const unreadable = hook('hand-over-question.mjs', 'not json');
  assert.deepEqual([unreadable.code, unreadable.stdout], [0, '']);
});

// ---------------------------------------------------------------------------
// the outcome
// ---------------------------------------------------------------------------

test('outcome: each answer list is read by position through the array label map; a label the map lacks is the person\'s own words', t => {
  const root = projectRoot(t);
  const dir = opencodeRun(root, '2026-12-05-a', { '.ask.json': PRINTED, [LABELS]: PRINTED_LABELS });
  handOver(root, RETYPED);
  assert.equal(fs.existsSync(path.join(dir, '.ask.used.json')), true, 'the hand-over has renamed the record');

  const chosen = outcome(root, PRINTED, { tool_response: { answers: [['Continue to planning (Recommended)'], ['Alpha', 'Beta']] } });
  assert.deepEqual([chosen.code, chosen.stdout], [0, ''], chosen.stderr);
  const note = readIn(dir, NOTE);
  assert.deepEqual(at(note), { outcome: 'person', at: '<at>', questions: ['decision', 'follow-ups'], answers: { decision: 'continue-to-planning', 'follow-ups': 'alpha, beta' } });
  assert.ok(!Number.isNaN(Date.parse(note.at)));

  outcome(root, PRINTED, { tool_response: { answers: [['Hold it until Monday'], ['Beta', 'And gamma']] } });
  assert.deepEqual(at(readIn(dir, NOTE)), {
    outcome: 'person', at: '<at>', questions: ['decision', 'follow-ups'],
    answers: { decision: 'Hold it until Monday', 'follow-ups': 'beta, And gamma' }, typed: ['decision', 'follow-ups'],
  });

  // A question left empty is neither answered nor listed.
  outcome(root, PRINTED, { tool_response: { answers: [['Stop here'], []] } });
  assert.deepEqual(at(readIn(dir, NOTE)), { outcome: 'person', at: '<at>', questions: ['decision'], answers: { decision: 'stop-development' } });

  // A call that asked one question records its answer as a single value.
  const single = { questions: [PRINTED.questions[0]] };
  const one = opencodeRun(root, '2026-12-05-b', { '.ask.used.json': single, [LABELS]: [PRINTED_LABELS[0]] });
  outcome(root, single, { tool_response: { answers: [['Stop here']] } });
  assert.deepEqual(at(readIn(one, NOTE)), { outcome: 'person', at: '<at>', questions: ['decision'], answers: 'stop-development' });
  assert.equal(fs.existsSync(path.join(dir, LABELS)), true, 'the hook only reads the map');
});

test('outcome: a dismissed form (error) and an answer with every list empty or Unanswered write none; a subagent\'s question writes nothing', t => {
  const root = projectRoot(t);
  const dir = opencodeRun(root, '2026-12-05-a', { '.ask.json': PRINTED, [LABELS]: PRINTED_LABELS });
  const none = { outcome: 'none', at: '<at>', questions: ['decision', 'follow-ups'] };
  const person = '{"outcome":"person","at":"earlier","questions":["decision"],"answers":"stop-development"}\n';

  for (const after of [
    { error: 'The user dismissed this question' },
    { tool_response: { answers: [[], []] } },
    { tool_response: { answers: [['Unanswered'], ['Unanswered']] } },
    { tool_response: { answers: [] } },
  ]) {
    fs.writeFileSync(path.join(dir, NOTE), person);
    const result = outcome(root, PRINTED, after);
    assert.deepEqual([result.code, result.stdout], [0, ''], result.stderr);
    assert.deepEqual(at(readIn(dir, NOTE)), none, JSON.stringify(after));
  }

  fs.writeFileSync(path.join(dir, NOTE), person);
  outcome(root, PRINTED, { agent_id: 'ses_child_9z8y7x', tool_response: { answers: [['Stop here'], []] } });
  assert.equal(readIn(dir, NOTE).at, 'earlier', 'a subagent never answers for the person');
});

test('outcome: a call no run printed is read through no label map, so a fresh gate record is left with none; a handed-over call still records the person', t => {
  const root = projectRoot(t);
  const dir = opencodeRun(root, '2026-12-05-a', { '.ask.json': PRINTED, [LABELS]: PRINTED_LABELS });
  const other = opencodeRun(root, '2026-12-05-b', { [LABELS]: [PRINTED_LABELS[0]] });
  fs.writeFileSync(path.join(other, NOTE), '{"outcome":"person","at":"earlier","questions":["decision"],"answers":"stop-development"}\n');
  const earlier = new Date(Date.now() - 60 * 60 * 1000);
  fs.utimesSync(path.join(other, 'orchestrator-state.yml'), earlier, earlier); // the first run is the fresh active one
  const none = questions => ({ outcome: 'none', at: '<at>', questions });

  // An unrelated question, and a gate call retyped with a label changed, answered while the record is fresh.
  const lunch = { questions: [{ header: 'Lunch', question: 'What for lunch?', options: [{ label: 'Pizza', description: 'Pizza' }], multiple: false }] };
  const relabelled = structuredClone(RETYPED);
  relabelled.questions[0].options[1].label = 'Approve anyway';
  for (const [call, answers] of [[lunch, [['Pizza']]], [relabelled, [['Approve anyway'], ['Alpha']]]]) {
    const result = outcome(root, call, { tool_response: { answers } });
    assert.deepEqual([result.code, result.stdout], [0, ''], result.stderr);
    assert.deepEqual(at(readIn(dir, NOTE)), none(['decision', 'follow-ups']), JSON.stringify(call.questions[0].header));
    assert.deepEqual(at(readIn(other, NOTE)), none(['decision']), 'a run holding a person note gets none too');
  }

  // The retyped gate call, handed over, records the answer whichever input the after event carries.
  handOver(root, RETYPED);
  for (const call of [PRINTED, RETYPED]) {
    fs.rmSync(path.join(dir, NOTE));
    outcome(root, call, { tool_response: { answers: [['Stop here'], ['Beta']] } });
    assert.deepEqual(at(readIn(dir, NOTE)), { outcome: 'person', at: '<at>', questions: ['decision', 'follow-ups'], answers: { decision: 'stop-development', 'follow-ups': 'beta' } });
  }
});

test('outcome: an earlier question the hand-over used up is not read through a newer question\'s label map; the newer printed call still records the person', t => {
  const root = projectRoot(t);
  const scope = {
    questions: [{
      header: 'Scope', question: 'How big is the change?',
      options: [{ label: 'Small (Recommended)', description: 'One module' }, { label: 'Large', description: 'Several modules' }],
      multiple: false,
    }],
  };
  const gate = { questions: [PRINTED.questions[0]] };
  // The Scope question was handed over and used; the engine has since printed the gate, with its own map.
  const dir = opencodeRun(root, '2026-12-05-a', { '.ask.used.json': scope, '.ask.json': gate, [LABELS]: [PRINTED_LABELS[0]] });

  // The Scope question retyped again, answered: the gate's map does not read it, so no person answer.
  const stale = outcome(root, { questions: [{ ...scope.questions[0], question: 'Scope?' }] }, { tool_response: { answers: [['Small (Recommended)']] } });
  assert.deepEqual([stale.code, stale.stdout], [0, ''], stale.stderr);
  assert.deepEqual(at(readIn(dir, NOTE)), { outcome: 'none', at: '<at>', questions: ['decision'] });

  // The gate itself, handed over and answered, records the person.
  handOver(root, gate);
  assert.deepEqual(readIn(dir, '.ask.used.json'), gate, 'the hand-over has used the gate record up');
  outcome(root, gate, { tool_response: { answers: [['Stop here']] } });
  assert.deepEqual(at(readIn(dir, NOTE)), { outcome: 'person', at: '<at>', questions: ['decision'], answers: 'stop-development' });

  // Once the gate's record is used, the Scope call it replaced matches nothing the map was written with.
  outcome(root, scope, { tool_response: { answers: [['Small (Recommended)']] } });
  assert.notEqual(readIn(dir, NOTE)?.outcome, 'person');
});

test('the built reminder script prints Claude Code\'s SessionStart shape worded for opencode and names its own tree as the plugin root', () => {
  const tree = opencodeRoot();
  const result = spawnSync(process.execPath, [path.join(tree, 'hooks', 'skill-invocation-reminder.mjs')], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const { hookSpecificOutput } = JSON.parse(result.stdout);
  assert.equal(hookSpecificOutput.hookEventName, 'SessionStart');
  const text = hookSpecificOutput.additionalContext;
  assert.ok(text.includes(`installed at ${slashPath(tree)}.`), 'the plugin root is the tree the script sits in');
  assert.match(text, /`question` tool/);
  assert.doesNotMatch(text, /AskUserQuestion|Skill tool|Task tool/);
});
