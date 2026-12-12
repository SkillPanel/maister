import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { codexRoot, GUARD_FAILS, maskRoot } from '../helpers.mjs';
import { lintRoot as codexLint } from '../codex-variant-lint.mjs';

// The hooks the Codex build ships, run from the built tree the way Codex starts
// them: Node on the script, the payload on stdin. Codex reads Claude Code's
// output shape (hookSpecificOutput), so only what the scripts read differs:
// a subagent is a payload with `agent_id`, the question tool is
// `request_user_input`, whose call carries labels and whose result is a JSON
// string, mapped to option ids through the label map the engine writes beside
// the question record.

const HOOKS = () => path.join(codexRoot(), 'hooks');
const LABELS = '.ask.labels.json';
const NOTE = '.ask.result.json';
const GATE_TAIL = 'ask at every gate; **pro edition, driven sessions**: when `orchestrator.driver.kind` is `cockpit` or `dispatch`, suspend with one `gate-request` call — see the workflow engine\'s `references/gates.md`, *Driver-suspended mode*.';

function hook(script, input, env = {}) {
  const result = spawnSync(process.execPath, [path.join(HOOKS(), script)], {
    input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', env: { ...process.env, ...env },
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr, json: result.stdout.trim() ? JSON.parse(result.stdout) : null };
}

/** A fresh project root under the OS temp directory, removed when the test ends. */
function projectRoot(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maister-codex-hooks-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

/** A run directory with its state, active (a node running), holding `files` (name → JSON value). */
function codexRun(root, name, files = {}) {
  const dir = path.join(root, '.maister/tasks/development', name);
  fs.mkdirSync(path.join(dir, 'display'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'orchestrator-state.yml'), 'workflow: {}\n');
  fs.writeFileSync(path.join(dir, 'display/status.json'), JSON.stringify({ nodes: { build: { status: 'running' } } }));
  for (const [file, value] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), `${JSON.stringify(value, null, 2)}\n`);
  return dir;
}

const readIn = (dir, file) => { try { return JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')); } catch { return null; } };

// ---- the call the engine prints, and its label map

const PRINTED = {
  questions: [{
    id: 'decision',
    header: 'Spec',
    question: 'Done: the spec is written.\nDecided by the run:\n- Default kept in the store\nApprove specification?',
    options: [
      { label: 'Continue to planning (Recommended)', description: 'Writes the implementation plan next' },
      { label: 'Stop here', description: 'Keeps everything written so far' },
    ],
  }],
};
const PRINTED_LABELS = { decision: { 'Continue to planning': 'continue-to-planning', 'Stop here': 'stop-development' } };
/** The same question as a session retyped it: the run's decisions dropped, the ids and labels kept. */
const RETYPED = { questions: [{ ...PRINTED.questions[0], question: 'Approve specification?' }] };

const handOver = (root, call, extra = {}) => hook('hand-over-question.mjs', {
  hook_event_name: 'PreToolUse', tool_name: 'request_user_input', tool_input: call, cwd: root, ...extra,
});
const outcome = (root, call, response, extra = {}) => hook('record-question-outcome.mjs', {
  hook_event_name: 'PostToolUse', tool_name: 'request_user_input', tool_input: call, cwd: root,
  tool_response: typeof response === 'string' ? response : JSON.stringify(response), ...extra,
});
const answers = map => ({ answers: Object.fromEntries(Object.entries(map).map(([id, given]) => [id, { answers: given }])) });

// ---------------------------------------------------------------------------
// the guard
// ---------------------------------------------------------------------------

test('guard: a payload with agent_id is a subagent, its git clean and rm -rf denied in Claude Code\'s shape; the main session goes through', () => {
  const guard = (command, extra) => hook('block-destructive-commands.mjs', {
    hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, ...extra,
  });
  const subagent = { agent_id: '01a24043-55c8-7533-95cd-d69e517ebbf8', agent_type: 'default' };
  for (const command of ['git clean -fd', 'rm -rf build']) {
    const denied = guard(command, subagent);
    assert.equal(denied.code, 0, denied.stderr);
    assert.deepEqual(denied.json, { hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `Destructive command blocked for subagent '01a24043-55c8-7533-95cd-d69e517ebbf8': ${command}`,
    } });
    const main = guard(command, {});
    assert.deepEqual([main.code, main.stdout], [0, ''], `the main session runs ${command}`);
  }
  // Codex names no agent: no name is whitelisted, and agent_type alone is no subagent.
  assert.equal(guard('git clean -fd', { agent_id: 'a1', agent_type: 'maister:test-suite-runner' }).json?.hookSpecificOutput?.permissionDecision, 'deny');
  assert.equal(guard('git clean -fd', { agent_type: 'default' }).stdout, '');
  assert.equal(guard('git status', subagent).stdout, '', 'an ordinary command goes through');
});

test('guard: an error inside the guard denies a subagent\'s call with exit 2 and lets the main session through', () => {
  const broken = extra => hook('block-destructive-commands.mjs', { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, ...extra }, GUARD_FAILS);
  const denied = broken({ agent_id: 'a1', agent_type: 'default' });
  assert.equal(denied.code, 2);
  assert.equal(denied.json?.hookSpecificOutput?.permissionDecision, 'deny');
  assert.match(denied.stderr, /the guard failed \(forced\)/);
  const main = broken({});
  assert.deepEqual([main.code, main.stdout], [0, '']);
});

test('guard: a subagent\'s checkout of files and restore of the working tree are denied in Claude Code\'s shape; a branch switch goes through', () => {
  const guard = command => hook('block-destructive-commands.mjs', {
    hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: os.tmpdir(), agent_id: 'a1', agent_type: 'default',
  });
  const trial = 'git checkout README.md src/index.mjs src/stats.mjs test/stats.test.mjs';
  assert.deepEqual(guard(trial).json, { hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'deny',
    permissionDecisionReason: `Destructive command blocked for subagent 'a1': ${trial} (it discards uncommitted changes to files; switch branches with git switch)`,
  } });
  for (const command of ['git checkout -- src/a.mjs', 'git restore README.md', 'git checkout -f main']) {
    assert.equal(guard(command).json?.hookSpecificOutput?.permissionDecision, 'deny', command);
  }
  for (const command of ['git checkout main', 'git checkout -b feat', 'git switch main', 'git restore --staged a.txt']) {
    assert.equal(guard(command).stdout, '', command);
  }
});

// ---------------------------------------------------------------------------
// the hand-over
// ---------------------------------------------------------------------------

test('hand-over: a retyped request_user_input call is answered allow with the printed call as updatedInput; the record is used up and the label map left in place', t => {
  const root = projectRoot(t);
  const dir = codexRun(root, '2026-12-04-a', { '.ask.json': PRINTED, [LABELS]: PRINTED_LABELS });
  const labelsBefore = fs.readFileSync(path.join(dir, LABELS), 'utf8');
  const result = handOver(root, RETYPED);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.json, { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', updatedInput: PRINTED } });
  assert.equal(fs.existsSync(path.join(dir, '.ask.json')), false);
  assert.deepEqual(readIn(dir, '.ask.used.json'), PRINTED);
  assert.equal(fs.readFileSync(path.join(dir, LABELS), 'utf8'), labelsBefore, 'the label map is never renamed or removed');
  assert.equal(handOver(root, RETYPED).stdout, '', 'a used record hands nothing over');

  // A subagent's call, and a call asking other labels, are left as written.
  const other = codexRun(root, '2026-12-04-b', { '.ask.json': PRINTED, [LABELS]: PRINTED_LABELS });
  assert.equal(handOver(root, RETYPED, { agent_id: 'a1', agent_type: 'default' }).stdout, '');
  const relabelled = structuredClone(RETYPED);
  relabelled.questions[0].options[1].label = 'Halt';
  assert.equal(handOver(root, relabelled).stdout, '');
  assert.equal(fs.existsSync(path.join(other, '.ask.json')), true);
});

// ---------------------------------------------------------------------------
// the outcome
// ---------------------------------------------------------------------------

test('outcome: a JSON-string result maps its labels through the label map after the hand-over renamed the record; an unknown label is no answer', t => {
  const root = projectRoot(t);
  const dir = codexRun(root, '2026-12-04-a', { '.ask.json': PRINTED, [LABELS]: PRINTED_LABELS });
  handOver(root, RETYPED);
  assert.equal(fs.existsSync(path.join(dir, '.ask.used.json')), true, 'the hand-over has renamed the record');

  const chosen = outcome(root, PRINTED, answers({ decision: ['Continue to planning (Recommended)'] }));
  assert.deepEqual([chosen.code, chosen.stdout], [0, '']);
  const note = readIn(dir, NOTE);
  assert.deepEqual({ ...note, at: '<at>' }, { outcome: 'person', at: '<at>', questions: ['decision'], answers: 'continue-to-planning' });
  assert.ok(!Number.isNaN(Date.parse(note.at)));

  outcome(root, PRINTED, answers({ decision: ['Ship it'] }));
  assert.deepEqual({ ...readIn(dir, NOTE), at: '<at>' }, { outcome: 'none', at: '<at>', questions: ['decision'] }, 'a label not in the map is no answer');

  outcome(root, PRINTED, answers({ decision: ['None of the above', 'user_note: hold it until Monday'] }));
  assert.deepEqual([readIn(dir, NOTE).answers, readIn(dir, NOTE).typed], ['hold it until Monday', ['decision']]);
  outcome(root, PRINTED, '{"answers":{}}');
  assert.equal(readIn(dir, NOTE).outcome, 'host', 'an empty result is nobody answering');
  assert.equal(fs.existsSync(path.join(dir, LABELS)), true, 'the hook only reads the map');
});

/** One page of the split multi-select `follow-ups`: each option one Yes/No item question. */
const SPLIT = 'follow-ups';
function splitPage(options, first = 1) {
  const ids = options.map((option, i) => `${SPLIT}-${first + i}`);
  const call = { questions: options.map((option, i) => ({
    id: ids[i], header: 'Follow-ups', question: `File ${option}?`,
    options: [{ label: 'Yes', description: `Opens ${option}` }, { label: 'No', description: `Leaves ${option}` }],
  })) };
  const labels = Object.fromEntries(options.map((option, i) => [ids[i], { Yes: { question: SPLIT, option }, No: { question: SPLIT, option: null } }]));
  return { call, labels, ids };
}
/** Print a page as the engine does: the map, then the record. A later page keeps the note in place. */
function printPage(dir, page) {
  fs.writeFileSync(path.join(dir, LABELS), `${JSON.stringify(page.labels, null, 2)}\n`);
  fs.writeFileSync(path.join(dir, '.ask.json'), `${JSON.stringify(page.call, null, 2)}\n`);
}

test('outcome: a split item\'s yes answers fold into the original question id; a later page adds to them, an all-No page keeps them, and host or none sets the folded note', t => {
  const root = projectRoot(t);
  const dir = codexRun(root, '2026-12-04-a');
  const first = splitPage(['alpha', 'beta', 'gamma']);
  printPage(dir, first);
  outcome(root, first.call, answers({ [first.ids[0]]: ['Yes'], [first.ids[1]]: ['No'], [first.ids[2]]: ['Yes'] }));
  assert.deepEqual({ ...readIn(dir, NOTE), at: '<at>' }, { outcome: 'person', at: '<at>', questions: [SPLIT], answers: 'alpha, gamma' });

  const second = splitPage(['delta', 'epsilon'], 4);
  printPage(dir, second);
  outcome(root, second.call, answers({ [second.ids[0]]: ['No'], [second.ids[1]]: ['No'] }));
  assert.equal(readIn(dir, NOTE).answers, 'alpha, gamma', 'an all-No page adds nothing and keeps the folded note');
  outcome(root, second.call, answers({ [second.ids[0]]: ['No'], [second.ids[1]]: ['Yes'] }));
  assert.deepEqual({ ...readIn(dir, NOTE), at: '<at>' }, { outcome: 'person', at: '<at>', questions: [SPLIT], answers: 'alpha, gamma, epsilon' });

  // A later page nobody answered sets the folded note to host; one with None of the above and no note, to none.
  fs.writeFileSync(path.join(dir, NOTE), `${JSON.stringify({ outcome: 'person', at: 'earlier', questions: [SPLIT], answers: 'alpha' })}\n`);
  outcome(root, second.call, '{"answers":{}}');
  assert.deepEqual({ ...readIn(dir, NOTE), at: '<at>' }, { outcome: 'host', at: '<at>', questions: [SPLIT] });
  fs.writeFileSync(path.join(dir, NOTE), `${JSON.stringify({ outcome: 'person', at: 'earlier', questions: [SPLIT], answers: 'alpha' })}\n`);
  outcome(root, second.call, answers({ [second.ids[0]]: ['None of the above'], [second.ids[1]]: ['No'] }));
  assert.deepEqual({ ...readIn(dir, NOTE), at: '<at>' }, { outcome: 'none', at: '<at>', questions: [SPLIT] });
});

test('outcome: a result with no answers object (accepted:true) writes no note, and a refused call leaves none', t => {
  const root = projectRoot(t);
  const dir = codexRun(root, '2026-12-04-a', { '.ask.json': PRINTED, [LABELS]: PRINTED_LABELS });
  const asynchronous = hook('record-question-outcome.mjs', {
    hook_event_name: 'PostToolUse', tool_name: 'request_user_input', cwd: root,
    tool_input: { questions: [{ title: 'Approve specification?', options: ['Continue to planning (Recommended)', 'Stop here'] }] },
    tool_response: '{"accepted":true}',
  });
  assert.deepEqual([asynchronous.code, asynchronous.stdout], [0, '']);
  assert.equal(fs.existsSync(path.join(dir, NOTE)), false, 'accepted is not an answer, and no note says it is none');

  // A refused call fires the hand-over and no PostToolUse; a result that is not an answer writes nothing either.
  handOver(root, RETYPED);
  outcome(root, PRINTED, 'request_user_input is unavailable in Default mode');
  assert.equal(fs.existsSync(path.join(dir, NOTE)), false);

  // An earlier note is left as it was.
  fs.writeFileSync(path.join(dir, NOTE), '{"outcome":"person","at":"earlier","questions":["decision"],"answers":"stop-development"}\n');
  outcome(root, PRINTED, '{"accepted":true}');
  assert.equal(readIn(dir, NOTE).at, 'earlier');
});

// ---------------------------------------------------------------------------
// the reminder
// ---------------------------------------------------------------------------

test('reminder: Codex\'s text, at a start and a resume alike, names $maister:, reading a skill\'s SKILL.md and request_user_input, and keeps the gate rule', () => {
  const outputs = ['startup', 'resume'].map(source => hook('skill-invocation-reminder.mjs', { hook_event_name: 'SessionStart', source }));
  for (const result of outputs) assert.equal(result.code, 0, result.stderr);
  assert.equal(outputs[0].stdout, outputs[1].stdout, 'a resumed session gets the same text');
  const { hookSpecificOutput } = outputs[0].json;
  assert.equal(hookSpecificOutput.hookEventName, 'SessionStart');
  const context = maskRoot(hookSpecificOutput.additionalContext, codexRoot());
  assert.match(context, /When any \$maister:\* skill appears in the user's prompt, you MUST read its `SKILL\.md` \(`<plugin root>\/skills\/<name>\/SKILL\.md`\) and follow it as your FIRST action\./);
  assert.match(context, /you MUST invoke request_user_input at every `→ MANDATORY GATE` checkpoint, regardless of approval policy or sandbox mode/);
  assert.match(context, /dispatch it with one `spawn_agent` call/);
  assert.ok(context.includes(GATE_TAIL), 'the gate rule\'s tail is byte-identical');
  assert.match(context, /The maister plugin is installed at <root>\./);
  for (const gone of [/AskUserQuestion/, /\/maister:/, /Skill tool/, /Task tool/, /acceptEdits/]) assert.doesNotMatch(context, gone);
});

// ---------------------------------------------------------------------------
// the variant lint's hooks file
// ---------------------------------------------------------------------------

test('codex-variant-lint: the built hooks file passes; an exec-form entry and a hook outside the allowlist each fail', t => {
  const root = projectRoot(t);
  const variant = path.join(root, 'dist/codex');
  fs.cpSync(codexRoot(), variant, { recursive: true });
  assert.deepEqual(codexLint(root, variant), []);
  const file = path.join(variant, 'hooks/hooks.json');
  const clean = fs.readFileSync(file, 'utf8');
  const plant = change => {
    const registry = JSON.parse(clean);
    change(registry);
    fs.writeFileSync(file, `${JSON.stringify(registry, null, 2)}\n`);
    return codexLint(root, variant);
  };
  assert.deepEqual(plant(registry => {
    const [entry] = registry.hooks.SessionStart[0].hooks;
    delete entry.command;
    Object.assign(entry, { command: 'node', args: ['${PLUGIN_ROOT}/hooks/skill-invocation-reminder.mjs'] });
  }), ['FAIL: dist/codex/hooks/hooks.json: the SessionStart entry is not `node "${PLUGIN_ROOT}/hooks/<script>.mjs"` in shell form; Codex drops `args`']);
  assert.deepEqual(plant(registry => {
    registry.hooks.SessionStart.push({ matcher: 'compact', hooks: [{ type: 'command', command: 'node "${PLUGIN_ROOT}/hooks/post-compact-reminder.mjs"', timeout: 10 }] });
  }), ['FAIL: dist/codex/hooks/hooks.json: SessionStart compact runs post-compact-reminder.mjs, which is not one of the four hooks the Codex build registers']);
  assert.deepEqual(plant(registry => {
    registry.hooks.PostToolUseFailure = [{ matcher: 'request_user_input', hooks: [{ type: 'command', command: 'node "${PLUGIN_ROOT}/hooks/record-question-outcome.mjs"', timeout: 5 }] }];
  }), ['FAIL: dist/codex/hooks/hooks.json: PostToolUseFailure request_user_input runs record-question-outcome.mjs, which is not one of the four hooks the Codex build registers']);
});
