import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { agyRoot, GUARD_FAILS, maskRoot, run } from '../helpers.mjs';

// The hooks the Antigravity CLI build ships, run from the built tree the way
// the CLI starts them: `node ./hooks/<script>.mjs` with the plugin folder as
// the working directory, the payload on stdin. The payload's fields are
// camelCase; a subagent is a payload whose `conversationId` differs from its
// `rootConversationId`; the project is found from the payload's `cwd` and
// `workspacePaths`, never from the working directory, which is the plugin
// folder. A pre-tool hook answers with an explicit `decision`.

const NOTE = '.ask.result.json';
const LABELS = '.ask.labels.json';
const MAIN = { conversationId: 'conv-main', rootConversationId: 'conv-main' };
const SUBAGENT = { conversationId: 'conv-sub', rootConversationId: 'conv-main' };

/** One hook run as the CLI runs it, from the built tree. */
function hook(script, input, env = {}) {
  const result = run(`./hooks/${script}`, [], input, env, agyRoot());
  return { ...result, json: result.stdout.trim() ? JSON.parse(result.stdout) : null };
}

/** A fresh project root under the OS temp directory, removed when the test ends. */
function projectRoot(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maister-agy-hooks-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

/** A run directory with its state, active (a node running), holding `files` (name → JSON value). */
function agyRun(root, name, files = {}) {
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
    question: 'Done: the spec is written.\nDecided by the run:\n- Default kept in the store\nApprove specification?\n- Continue to planning: Writes the implementation plan next',
    options: ['Continue to planning (Recommended)', 'Stop here', 'More details'],
    is_multi_select: false,
  }],
};
const PRINTED_LABELS = { A1: { question: 'decision', multi: false, labels: { 'Continue to planning': 'continue-to-planning', 'Stop here': 'stop-development' } } };
/** The same question as a session retyped it: the run's decisions dropped, the labels kept, the mark moved. */
const RETYPED = { questions: [{ question: 'Approve specification?', options: ['Stop here', 'More details', 'Continue to planning'], is_multi_select: false }] };

const askPayload = (event, args, extra = {}) => ({ hookEventName: event, ...MAIN, toolCall: { name: 'ask_question', args }, ...extra });
const handOver = (args, extra) => hook('hand-over-question.mjs', askPayload('PreToolUse', args, extra));
const outcome = (args, extra) => hook('record-question-outcome.mjs', askPayload('PostToolUse', args, extra));

// ---------------------------------------------------------------------------
// the guard
// ---------------------------------------------------------------------------

test('guard: a subagent\'s rm -rf and git stash are denied with an explicit decision; the main session and a harmless command are allowed; unreadable input is denied with exit 0', () => {
  const guard = (command, who) => hook('block-destructive-commands.mjs', {
    hookEventName: 'PreToolUse', ...who, cwd: agyRoot(), toolCall: { name: 'run_command', args: { CommandLine: command, Cwd: '/work' } },
  });
  for (const command of ['rm -rf build', 'git stash']) {
    const denied = guard(command, SUBAGENT);
    assert.equal(denied.code, 0, denied.stderr);
    assert.deepEqual(denied.json, { decision: 'deny', reason: `Destructive command blocked for subagent 'conv-sub': ${command}` });
    const main = guard(command, MAIN);
    assert.deepEqual([main.code, main.json], [0, { decision: 'allow' }], `the main session runs ${command}`);
  }
  assert.deepEqual(guard('git status', SUBAGENT).json, { decision: 'allow' }, 'a harmless subagent command goes through');
  // A payload naming no root conversation is the main session's.
  assert.deepEqual(guard('rm -rf build', { conversationId: 'conv-sub' }).json, { decision: 'allow' });
  // Another tool is let through, whatever its arguments hold.
  const other = hook('block-destructive-commands.mjs', { ...SUBAGENT, toolCall: { name: 'write_file', args: { CommandLine: 'rm -rf /' } } });
  assert.deepEqual(other.json, { decision: 'allow' });

  const unreadable = hook('block-destructive-commands.mjs', 'not json {');
  assert.equal(unreadable.code, 0, 'only the decision on stdout was seen to act, so the exit is 0');
  assert.equal(unreadable.json.decision, 'deny');
  assert.match(unreadable.stderr, /not JSON/);
});

test('guard: a subagent\'s checkout of files and restore of the working tree are denied, read against the call\'s Cwd; a branch switch is allowed', t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-agy-guard-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  fs.mkdirSync(path.join(cwd, 'docs'));
  const guard = (command, who = SUBAGENT) => hook('block-destructive-commands.mjs', {
    hookEventName: 'PreToolUse', ...who, cwd: agyRoot(), toolCall: { name: 'run_command', args: { CommandLine: command, Cwd: cwd } },
  });
  const trial = 'git checkout README.md src/index.mjs src/stats.mjs test/stats.test.mjs';
  assert.deepEqual(guard(trial).json, { decision: 'deny', reason: `Destructive command blocked for subagent 'conv-sub': ${trial} (it discards uncommitted changes to files; switch branches with git switch)` });
  for (const command of ['git checkout -- src/a.mjs', 'git restore README.md', 'git checkout docs', 'git switch --discard-changes main']) {
    assert.equal(guard(command).json.decision, 'deny', command);
  }
  for (const command of ['git checkout main', 'git checkout -b feat', 'git switch main', 'git restore --staged a.txt']) {
    assert.deepEqual(guard(command).json, { decision: 'allow' }, command);
  }
  assert.deepEqual(guard('git restore README.md', MAIN).json, { decision: 'allow' }, 'the main session runs it');
});

test('guard: input that is no JSON object, and a subagent\'s call naming no tool or no command line, are denied; the main session\'s is allowed', () => {
  for (const input of ['null', '[]', '"run_command"', '']) {
    const refused = hook('block-destructive-commands.mjs', input);
    assert.deepEqual([refused.code, refused.json?.decision], [0, 'deny'], JSON.stringify(input));
  }
  for (const broken of [{}, { toolCall: null }, { toolCall: { args: {} } }, { toolCall: { name: 'run_command' } }, { toolCall: { name: 'run_command', args: { CommandLine: ['rm', '-rf'] } } }]) {
    const denied = hook('block-destructive-commands.mjs', { ...SUBAGENT, ...broken });
    assert.deepEqual([denied.code, denied.json?.decision], [0, 'deny'], JSON.stringify(broken));
    assert.match(denied.json.reason, /names no command to judge for subagent 'conv-sub'/);
    assert.deepEqual(hook('block-destructive-commands.mjs', { ...MAIN, ...broken }).json, { decision: 'allow' }, JSON.stringify(broken));
  }
});

test('guard: a blocked command a subagent types into a running command is denied by the rules of a command line; the main session, harmless input and the other manage_task actions are allowed', t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-agy-input-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  fs.mkdirSync(path.join(cwd, 'docs'));
  const task = (args, who = SUBAGENT) => hook('block-destructive-commands.mjs', {
    hookEventName: 'PreToolUse', ...who, cwd, toolCall: { name: 'manage_task', args: { TaskId: 'task-1', ...args } },
  });
  const type = (text, who) => task({ Action: 'send_input', Input: text }, who);
  assert.deepEqual(type('rm -rf build\n').json, { decision: 'deny', reason: "Destructive command blocked for subagent 'conv-sub': rm -rf build\n" });
  // `docs` is a path only by the agent's own folder, which the payload's `cwd` names.
  for (const text of ['git stash\n', 'cd app && git reset --hard\n', 'git restore README.md\n', 'git checkout docs\n']) {
    const denied = type(text);
    assert.deepEqual([denied.code, denied.json?.decision], [0, 'deny'], text);
    assert.deepEqual(type(text, MAIN).json, { decision: 'allow' }, `the main session types ${text}`);
  }
  for (const text of ['', 'y\n', 'npm test\n', 'git checkout main\n', 'git stash list\n']) {
    assert.deepEqual(type(text).json, { decision: 'allow' }, JSON.stringify(text));
  }
  // What the test suite runner waits on and stops a suite with: no input, so nothing to judge.
  for (const Action of ['status', 'kill', 'list']) assert.deepEqual(task({ Action }).json, { decision: 'allow' }, Action);
  // Input the guard cannot read is denied.
  assert.equal(task({ Action: 'send_input' }).json.decision, 'deny');
});

test('guard: an error inside the guard denies a subagent\'s call with exit 0 and lets the main session through', () => {
  const broken = who => hook('block-destructive-commands.mjs', { ...who, toolCall: { name: 'run_command', args: { CommandLine: 'ls' } } }, GUARD_FAILS);
  const denied = broken(SUBAGENT);
  assert.equal(denied.code, 0, 'the CLI lets a call through when a hook exits with another code');
  assert.deepEqual(denied.json, { decision: 'deny', reason: 'maister guard: the guard failed' });
  assert.match(denied.stderr, /the guard failed \(forced\)/);
  assert.deepEqual(broken(MAIN).json, { decision: 'allow' });
});

// ---------------------------------------------------------------------------
// the hand-over
// ---------------------------------------------------------------------------

test('hand-over: a fresh matching record is handed over as overwrite and renamed .ask.used.json; a stale, unmatched or subagent call gets a plain allow', t => {
  const root = projectRoot(t);
  const dir = agyRun(root, '2026-12-05-a', { '.ask.json': PRINTED, [LABELS]: PRINTED_LABELS });
  const labelsBefore = fs.readFileSync(path.join(dir, LABELS), 'utf8');

  // A subagent's call and a call asking other labels are left as written.
  assert.deepEqual(handOver(RETYPED, { ...SUBAGENT, cwd: root }).json, { decision: 'allow' });
  const relabelled = structuredClone(RETYPED);
  relabelled.questions[0].options[0] = 'Halt';
  assert.deepEqual(handOver(relabelled, { cwd: root }).json, { decision: 'allow' });
  const multi = structuredClone(RETYPED);
  multi.questions[0].is_multi_select = true;
  assert.deepEqual(handOver(multi, { cwd: root }).json, { decision: 'allow' }, 'a multi-select is not the same question');
  assert.equal(fs.existsSync(path.join(dir, '.ask.json')), true);

  const result = handOver(RETYPED, { cwd: root });
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.json, { decision: 'allow', overwrite: { questions: PRINTED.questions } });
  assert.equal(fs.existsSync(path.join(dir, '.ask.json')), false);
  assert.deepEqual(readIn(dir, '.ask.used.json'), PRINTED);
  assert.equal(fs.readFileSync(path.join(dir, LABELS), 'utf8'), labelsBefore, 'the label map is never renamed or removed');
  assert.deepEqual(handOver(RETYPED, { cwd: root }).json, { decision: 'allow' }, 'a used record hands nothing over');

  // A record older than ten minutes is not the call being made.
  const stale = agyRun(root, '2026-12-05-b', { '.ask.json': PRINTED });
  const old = new Date(Date.now() - 11 * 60 * 1000);
  fs.utimesSync(path.join(stale, '.ask.json'), old, old);
  assert.deepEqual(handOver(RETYPED, { cwd: root }).json, { decision: 'allow' });
  assert.equal(fs.existsSync(path.join(stale, '.ask.json')), true);

  // Input it cannot read fails open with an explicit allow.
  const unreadable = hook('hand-over-question.mjs', 'not json {');
  assert.deepEqual([unreadable.code, unreadable.json], [0, { decision: 'allow' }]);
});

test('project root: found from workspacePaths when cwd is the plugin folder, and from cwd first when it holds .maister/tasks', t => {
  const workspace = projectRoot(t);
  const fromWorkspace = agyRun(workspace, '2026-12-05-a', { '.ask.json': PRINTED });
  // The plugin folder is skipped even where a walk up from it would find a project.
  const viaWorkspace = handOver(RETYPED, { cwd: agyRoot(), workspacePaths: [agyRoot(), workspace] });
  assert.deepEqual(viaWorkspace.json, { decision: 'allow', overwrite: { questions: PRINTED.questions } });
  assert.equal(fs.existsSync(path.join(fromWorkspace, '.ask.used.json')), true);

  const first = projectRoot(t);
  const second = projectRoot(t);
  const own = agyRun(first, '2026-12-05-a', { '.ask.json': PRINTED });
  const elsewhere = agyRun(second, '2026-12-05-a', { '.ask.json': PRINTED });
  handOver(RETYPED, { cwd: first, workspacePaths: [second] });
  assert.equal(fs.existsSync(path.join(own, '.ask.used.json')), true, 'cwd is read first');
  assert.equal(fs.existsSync(path.join(elsewhere, '.ask.json')), true, 'the workspace path is left alone');

  // With no project anywhere, no run is touched and the call goes through.
  assert.deepEqual(handOver(RETYPED, { cwd: agyRoot(), workspacePaths: [] }).json, { decision: 'allow' });
});

// ---------------------------------------------------------------------------
// the reminder
// ---------------------------------------------------------------------------

test('reminder: the main session gets the whole rules text in injectSteps; a subagent gets only the plugin-root paragraph', () => {
  const start = who => hook('skill-invocation-reminder.mjs', { hookEventName: 'SessionStart', ...who, cwd: agyRoot() });
  const textOf = result => {
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(Object.keys(result.json), ['injectSteps']);
    assert.equal(result.json.injectSteps.length, 1);
    return maskRoot(result.json.injectSteps[0].systemMessage.systemMessage, agyRoot());
  };

  const main = textOf(start(MAIN));
  assert.match(main, /you MUST follow that skill as your FIRST action; when the CLI has not expanded it, read `<plugin root>\/skills\/<name>\/SKILL\.md` and follow it\./);
  assert.match(main, /you MUST invoke ask_question at every `→ MANDATORY GATE` checkpoint/);
  assert.match(main, /dispatch it as one `invoke_subagent` call/);
  assert.match(main, /⚠️ MAISTER PLUGIN ROOT: The maister plugin is installed at <root>\./);
  for (const gone of [/AskUserQuestion/, /Skill tool/, /Task tool/, /acceptEdits/]) assert.doesNotMatch(main, gone);

  const sub = textOf(start(SUBAGENT));
  assert.match(sub, /^⚠️ MAISTER PLUGIN ROOT: The maister plugin is installed at <root>\./);
  assert.match(sub, /never the read tool, except a skill's `SKILL\.md` and a section file its pointer names, which you read and follow:/);
  assert.ok(main.endsWith(sub), 'the subagent\'s paragraph is the main session\'s last one, word for word');
  for (const rule of [/PLUGIN RULE/, /GATE RULE/, /DELEGATION RULE/, /ask_question/, /invoke_subagent/]) assert.doesNotMatch(sub, rule);
});

// ---------------------------------------------------------------------------
// the outcome
// ---------------------------------------------------------------------------

test('outcome: a matching answer writes a person note, a non-empty error writes a none note, and the hook prints {}', t => {
  const root = projectRoot(t);
  const dir = agyRun(root, '2026-12-05-a', { '.ask.json': PRINTED, [LABELS]: PRINTED_LABELS });
  handOver(RETYPED, { cwd: root });
  assert.equal(fs.existsSync(path.join(dir, '.ask.used.json')), true, 'the hand-over has renamed the record');

  const chosen = outcome(PRINTED, { cwd: root, result: 'Duration: 4s\nA1: Continue to planning (Recommended)', error: '' });
  assert.deepEqual([chosen.code, chosen.json, chosen.stderr], [0, {}, '']);
  const note = readIn(dir, NOTE);
  assert.deepEqual({ ...note, at: '<at>' }, { outcome: 'person', at: '<at>', questions: ['decision'], answers: 'continue-to-planning' });
  assert.ok(!Number.isNaN(Date.parse(note.at)));

  const failed = outcome(PRINTED, { cwd: root, result: '', error: 'the tool call was cancelled' });
  assert.deepEqual([failed.code, failed.json], [0, {}]);
  assert.deepEqual({ ...readIn(dir, NOTE), at: '<at>' }, { outcome: 'none', at: '<at>', questions: ['decision'] });

  // A subagent's question writes nothing, and still answers {}.
  fs.rmSync(path.join(dir, NOTE));
  const sub = outcome(PRINTED, { ...SUBAGENT, cwd: root, result: 'A1: Stop here' });
  assert.deepEqual([sub.code, sub.json], [0, {}]);
  assert.equal(fs.existsSync(path.join(dir, NOTE)), false);
  assert.equal(fs.existsSync(path.join(dir, LABELS)), true, 'the hook only reads the map');
});

test('outcome: a payload with no result key, or a result that is not a string, writes no note and prints one warning on stderr', t => {
  const root = projectRoot(t);
  const dir = agyRun(root, '2026-12-05-a', { '.ask.json': PRINTED, [LABELS]: PRINTED_LABELS });
  for (const extra of [{}, { result: { A1: 'Stop here' } }]) {
    const result = outcome(PRINTED, { cwd: root, ...extra });
    assert.deepEqual([result.code, result.json], [0, {}]);
    assert.equal(fs.existsSync(path.join(dir, NOTE)), false, 'the answer stands on the session\'s word');
    const lines = result.stderr.split('\n').filter(line => line.trim() !== '');
    assert.equal(lines.length, 1, result.stderr);
    assert.match(lines[0], /maister/);
  }
});
