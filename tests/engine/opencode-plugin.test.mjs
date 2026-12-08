import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { opencodeRoot } from '../helpers.mjs';

// The opencode plugin module, loaded from a built tree and handed a fake
// context that records what it registers. Where a test needs to see which hook
// script ran and with what, it loads the module from a stub tree: the built
// plugin.mjs beside four stub scripts that log their payload and print a fixed
// output, since the module finds its scripts from its own location.

const SCRIPTS = ['block-destructive-commands', 'hand-over-question', 'record-question-outcome', 'skill-invocation-reminder'];
const MAIN = 'ses_main';
const SUB = 'ses_sub';

/** A fresh folder under the OS temp directory, removed when the test ends. */
function tempDir(t, prefix) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** The module's default export, loaded from `root`. */
async function loadPlugin(root) {
  return (await import(pathToFileURL(path.join(root, 'plugin.mjs')).href)).default;
}

/** A frontmatter value of a markdown file, or undefined. */
function frontmatter(text, key) {
  const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const line = head && new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(head[1]);
  return line ? line[1].trim().replace(/^(['"])(.*)\1$/, '$2') : undefined;
}

/**
 * A fake opencode context. `sessions` maps a session id to `{parentID?}`; a
 * lookup of any other id, or of every id when `getFails`, throws. Everything
 * the module registers lands in the returned `rec`.
 */
function fakeCtx({ version = '2.4.4', directory, sessions = { [MAIN]: {}, [SUB]: { parentID: MAIN } }, getFails = false } = {}) {
  const rec = { skills: [], commands: [], prompts: [], tool: {}, session: {}, shell: {} };
  const disposable = { dispose() {} };
  const ctx = {
    app: version === undefined ? {} : { version },
    location: { directory },
    skill: { transform: async fn => { fn({ add: skill => rec.skills.push(skill) }); return disposable; } },
    command: { transform: async fn => { fn({ add: command => rec.commands.push(command) }); return disposable; } },
    session: {
      get: async ({ sessionID }) => {
        if (getFails || !(sessionID in sessions)) throw new Error(`no session ${sessionID}`);
        return { id: sessionID, ...sessions[sessionID], location: { directory } };
      },
      prompt: async input => { rec.prompts.push(input); return {}; },
      hook: async (name, fn) => { rec.session[name] = fn; return disposable; },
    },
    tool: { hook: async (name, fn) => { rec.tool[name] = fn; return disposable; } },
    shell: { hook: async (name, fn) => { rec.shell[name] = fn; return disposable; } },
  };
  rec.count = () => rec.skills.length + rec.commands.length + Object.keys(rec.tool).length + Object.keys(rec.session).length + Object.keys(rec.shell).length;
  return { ctx, rec };
}

/**
 * A stub tree in a temp folder: the built plugin.mjs, and each hook script a
 * stub that appends `{script, cwd, input}` to calls.jsonl and prints
 * `outputs[script]` (nothing when absent).
 */
function stubTree(t, outputs = {}) {
  const root = tempDir(t, 'maister-opencode-plugin-');
  fs.copyFileSync(path.join(opencodeRoot(), 'plugin.mjs'), path.join(root, 'plugin.mjs'));
  fs.mkdirSync(path.join(root, 'hooks'));
  const calls = path.join(root, 'calls.jsonl');
  for (const script of SCRIPTS) {
    const output = outputs[script] === undefined ? '' : JSON.stringify(outputs[script]);
    fs.writeFileSync(path.join(root, 'hooks', `${script}.mjs`), [
      "import fs from 'node:fs';",
      "const text = fs.readFileSync(0, 'utf8');",
      `fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ script: ${JSON.stringify(script)}, cwd: process.cwd(), input: text ? JSON.parse(text) : null }) + '\\n');`,
      `process.stdout.write(${JSON.stringify(output)});`,
      '',
    ].join('\n'));
  }
  const read = () => (fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : []);
  return { root, calls: read };
}

/** A tool event as opencode hands it to `execute.before`. */
const toolEvent = (tool, sessionID, input, agent = sessionID === SUB ? 'general' : 'build') => ({ tool, sessionID, agent, messageID: 'msg_1', id: 'call_1', input });

const QUESTION = { questions: [{ header: 'Go', question: 'Go on?', options: [{ label: 'Yes', description: 'y' }, { label: 'No', description: 'n' }] }] };

test('below opencode 2.4.4 no skill or hook is registered and every /maister: command answers with the floor; 2.4.4, a pre-release of it, a later minor and an unreadable version run whole', async t => {
  const plugin = await loadPlugin(opencodeRoot());
  assert.equal(plugin.id, 'maister');
  const directory = tempDir(t, 'maister-opencode-project-');
  const whole = fakeCtx({ version: '2.4.4', directory });
  await plugin.setup(whole.ctx);
  const names = whole.rec.commands.map(command => command.name);
  const logged = t.mock.method(console, 'error', () => {});
  for (const version of ['2.4.3', '1.99.99', '2.3.10']) {
    const floor = `Maister needs opencode 2.4.4 or newer; this is opencode ${version}.`;
    const { ctx, rec } = fakeCtx({ version, directory });
    await plugin.setup(ctx);
    assert.equal(rec.skills.length, 0, `${version} registered a skill`);
    assert.deepEqual([rec.tool, rec.session, rec.shell].map(hooks => Object.keys(hooks).length), [0, 0, 0], `${version} registered a hook`);
    assert.deepEqual(rec.commands.map(command => command.name), names, `${version} did not register every command`);
    for (const command of rec.commands) {
      assert.equal(command.description, floor);
      await assert.rejects(async () => command.execute({ sessionID: MAIN, prompt: { text: 'a task' } }), { message: floor });
    }
    assert.equal(rec.prompts.length, 0, `${version} prompted the session`);
    assert.ok(logged.mock.calls.some(call => String(call.arguments[0]).includes(floor)), `${version} logged no floor`);
  }
  logged.mock.restore();
  for (const version of ['2.4.4', '2.4.4-beta.1', '2.10.0', undefined, 'local']) {
    const { ctx, rec } = fakeCtx({ version, directory });
    await plugin.setup(ctx);
    assert.ok(rec.skills.length > 0 && rec.commands.length > 0, `${version} registered no skill or command`);
    assert.ok(rec.tool['execute.before'] && rec.tool['execute.after'] && rec.session.context && rec.shell['create.before'], `${version} registered no hooks`);
  }
});

test('every skill is registered by folder id with its absolute path, and one maister:<name> command per user-invocable skill and per commands/*.md', async t => {
  const tree = opencodeRoot();
  const plugin = await loadPlugin(tree);
  const { ctx, rec } = fakeCtx({ directory: tempDir(t, 'maister-opencode-project-') });
  await plugin.setup(ctx);

  const ids = fs.readdirSync(path.join(tree, 'skills')).filter(id => fs.existsSync(path.join(tree, 'skills', id, 'SKILL.md'))).sort();
  assert.deepEqual(rec.skills.map(skill => skill.id).sort(), ids);
  assert.ok(ids.includes('workflow-engine'), 'the internal workflow-engine skill is in the tree');
  const expected = [];
  for (const skill of rec.skills) {
    const file = path.join(tree, 'skills', skill.id, 'SKILL.md');
    const text = fs.readFileSync(file, 'utf8');
    assert.equal(skill.path, file);
    assert.ok(path.isAbsolute(skill.path));
    assert.equal(skill.name, frontmatter(text, 'name'));
    assert.equal(skill.description, frontmatter(text, 'description'));
    assert.ok(skill.content.trim().length > 0 && !skill.content.startsWith('---'), `${skill.id} content is empty or keeps its frontmatter`);
    if (frontmatter(text, 'user-invocable') !== 'false') expected.push(`maister:${skill.id}`);
  }
  for (const file of fs.readdirSync(path.join(tree, 'commands')).filter(name => name.endsWith('.md'))) {
    expected.push(`maister:${file.slice(0, -3)}`);
  }
  assert.deepEqual(rec.commands.map(command => command.name).sort(), expected.sort());
  assert.ok(!rec.commands.some(command => command.name === 'maister:workflow-engine'), 'an internal skill got a command');
  const development = rec.commands.find(command => command.name === 'maister:development');
  assert.equal(development.description, frontmatter(fs.readFileSync(path.join(tree, 'skills/development/SKILL.md'), 'utf8'), 'description'));
  assert.equal(typeof development.execute, 'function');
});

test("a command submits one prompt: load the skill with the skill tool, then the typed arguments word for word as a block of their own; empty arguments give the prompt alone", async t => {
  const tree = opencodeRoot();
  const plugin = await loadPlugin(tree);
  const { ctx, rec } = fakeCtx({ directory: tempDir(t, 'maister-opencode-project-') });
  await plugin.setup(ctx);
  const command = name => rec.commands.find(entry => entry.name === name);
  const typed = 'add a "dark mode" toggle\n  to the settings page, keep `--flags` as they are';

  await command('maister:development').execute({ sessionID: MAIN, prompt: { text: typed } });
  await command('maister:development').execute({ sessionID: MAIN, prompt: { text: '' } });
  assert.equal(rec.prompts.length, 2);
  const [withArgs, alone] = rec.prompts;
  assert.equal(withArgs.sessionID, MAIN);
  assert.ok(withArgs.text.endsWith(`\n\n${typed}`), withArgs.text);
  assert.equal(alone.text, withArgs.text.slice(0, -`\n\n${typed}`.length));
  assert.match(alone.text, /`development`/);
  assert.match(alone.text, /skill tool/);
  assert.ok(!alone.text.includes('\n\n'), 'the prompt alone holds no argument block');

  await command('maister:work').execute({ sessionID: MAIN, prompt: { text: typed } });
  const body = fs.readFileSync(path.join(tree, 'commands/work.md'), 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim();
  assert.equal(rec.prompts[2].text, `${body}\n\n${typed}`);
});

test("a subagent's destructive shell call is blocked with the guard's reason, and the main session's shell calls never start the guard", async t => {
  const directory = tempDir(t, 'maister-opencode-project-');
  const plugin = await loadPlugin(opencodeRoot());
  const { ctx, rec } = fakeCtx({ directory });
  await plugin.setup(ctx);
  await assert.rejects(
    async () => rec.tool['execute.before'](toolEvent('shell', SUB, { command: 'git clean -fd' })),
    { message: `Destructive command blocked for subagent '${SUB}': git clean -fd` },
  );
  await rec.tool['execute.before'](toolEvent('shell', SUB, { command: 'git status' }));
  // A restore of the working tree discards files' uncommitted changes; a branch switch does not.
  await assert.rejects(
    async () => rec.tool['execute.before'](toolEvent('shell', SUB, { command: 'git restore src/a.mjs' })),
    { message: `Destructive command blocked for subagent '${SUB}': git restore src/a.mjs (it discards uncommitted changes to files; switch branches with git switch)` },
  );
  await rec.tool['execute.before'](toolEvent('shell', SUB, { command: 'git checkout -b feat' }));

  const stub = stubTree(t);
  const stubbed = fakeCtx({ directory });
  await (await loadPlugin(stub.root)).setup(stubbed.ctx);
  await stubbed.rec.tool['execute.before'](toolEvent('shell', MAIN, { command: 'git clean -fd' }));
  assert.deepEqual(stub.calls(), [], 'the main session started a hook script for a shell call');
  await stubbed.rec.tool['execute.before'](toolEvent('shell', SUB, { command: 'git clean -fd' }));
  const [call] = stub.calls();
  assert.equal(call.script, 'block-destructive-commands');
  assert.equal(call.cwd, directory);
  assert.deepEqual(call.input, { session_id: SUB, cwd: directory, tool_name: 'shell', tool_input: { command: 'git clean -fd' }, agent_id: SUB });

  // With the session lookup failing, the agent decides: general and explore are subagents, build is not.
  const blind = fakeCtx({ directory, getFails: true });
  await (await loadPlugin(stub.root)).setup(blind.ctx);
  await blind.rec.tool['execute.before'](toolEvent('shell', 'ses_x', { command: 'ls' }, 'build'));
  assert.equal(stub.calls().length, 1);
  await blind.rec.tool['execute.before'](toolEvent('shell', 'ses_y', { command: 'ls' }, 'explore'));
  assert.equal(stub.calls().length, 2);
});

test("a main session's question runs the hand-over before (its updatedInput becomes the call) and the record after (with the answers or the error); a subagent's runs neither", async t => {
  const directory = tempDir(t, 'maister-opencode-project-');
  const printed = { questions: [{ header: 'Scope', question: 'Which scope?', options: [{ label: 'Small (Recommended)', description: 'a' }] }] };
  const stub = stubTree(t, { 'hand-over-question': { hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: printed } } });
  const { ctx, rec } = fakeCtx({ directory });
  await (await loadPlugin(stub.root)).setup(ctx);

  const before = toolEvent('question', MAIN, structuredClone(QUESTION));
  await rec.tool['execute.before'](before);
  assert.deepEqual(before.input, printed);
  await rec.tool['execute.after']({ ...toolEvent('question', MAIN, printed), status: 'completed', result: { output: { answers: [['Small (Recommended)']] } } });
  await rec.tool['execute.after']({ ...toolEvent('question', MAIN, printed), status: 'error', error: new Error('The user dismissed this question') });

  const sub = toolEvent('question', SUB, structuredClone(QUESTION));
  await rec.tool['execute.before'](sub);
  await rec.tool['execute.after']({ ...toolEvent('question', SUB, QUESTION), status: 'completed', result: { output: { answers: [['Yes']] } } });
  assert.deepEqual(sub.input, QUESTION);

  const calls = stub.calls();
  assert.deepEqual(calls.map(call => call.script), ['hand-over-question', 'record-question-outcome', 'record-question-outcome']);
  assert.deepEqual(calls[0].input, { session_id: MAIN, cwd: directory, tool_name: 'question', tool_input: QUESTION });
  assert.deepEqual(calls[1].input, { session_id: MAIN, cwd: directory, tool_name: 'question', tool_input: printed, tool_response: { answers: [['Small (Recommended)']] } });
  assert.deepEqual(calls[2].input, { session_id: MAIN, cwd: directory, tool_name: 'question', tool_input: printed, error: 'The user dismissed this question' });
});

test('the session context gets the reminder in its system prompt for a main session only, and the reminder script runs once per setup', async t => {
  const directory = tempDir(t, 'maister-opencode-project-');
  const stub = stubTree(t, { 'skill-invocation-reminder': { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'REMINDER TEXT' } } });
  const { ctx, rec } = fakeCtx({ directory });
  await (await loadPlugin(stub.root)).setup(ctx);

  const first = { sessionID: MAIN, agent: 'build', system: ['base'], messages: [] };
  const second = { sessionID: MAIN, agent: 'build', system: ['base'], messages: [] };
  const subagent = { sessionID: SUB, agent: 'general', system: ['base'], messages: [] };
  await rec.session.context(first);
  await rec.session.context(subagent);
  await rec.session.context(second);
  assert.deepEqual(first.system, ['base', 'REMINDER TEXT']);
  assert.deepEqual(second.system, ['base', 'REMINDER TEXT']);
  assert.deepEqual(subagent.system, ['base']);
  assert.deepEqual(stub.calls().map(call => call.script), ['skill-invocation-reminder']);
});

test('the reminder goes into the system prompt in the shape it already has, and never twice', async t => {
  const stub = stubTree(t, { 'skill-invocation-reminder': { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'REMINDER TEXT' } } });
  const { ctx, rec } = fakeCtx({ directory: tempDir(t, 'maister-opencode-project-') });
  await (await loadPlugin(stub.root)).setup(ctx);
  const part = { type: 'text', text: 'REMINDER TEXT' };
  const parts = () => [{ type: 'text', text: 'a' }, { type: 'text', text: 'b', metadata: { source: 'x' } }, { type: 'text', text: 'c', cache: { type: 'ephemeral' } }];

  const cases = [
    ['a list of system parts', parts(), [...parts(), part]],
    ['a list of strings', ['base'], ['base', 'REMINDER TEXT']],
    ['a string', 'base', 'base\n\nREMINDER TEXT'],
    ['an empty string', '', 'REMINDER TEXT'],
    ['an empty list', [], [part]],
    ['a null system', null, [part]],
    ['no system', undefined, [part]],
  ];
  for (const [shape, system, expected] of cases) {
    const event = { sessionID: MAIN, agent: 'build', messages: [] };
    if (system !== undefined) event.system = system;
    await rec.session.context(event);
    assert.deepEqual(event.system, expected, `${shape}: the reminder was not added in its shape`);
    if (Array.isArray(system) && system.length > 0) assert.equal(event.system, system, `${shape}: the list was replaced, not changed in place`);
    const once = structuredClone(event.system);
    await rec.session.context(event);
    assert.deepEqual(event.system, once, `${shape}: the reminder was added twice`);
  }
});

test("every shell opencode creates carries MAISTER_OPENCODE_PID, the server's process id, and stamping it starts no Node", async t => {
  const stub = stubTree(t);
  const { ctx, rec } = fakeCtx({ directory: tempDir(t, 'maister-opencode-project-') });
  await (await loadPlugin(stub.root)).setup(ctx);
  const event = { sessionID: MAIN, env: { PATH: '/usr/bin' } };
  await rec.shell['create.before'](event);
  assert.deepEqual(event.env, { PATH: '/usr/bin', MAISTER_OPENCODE_PID: String(process.pid) });
  assert.deepEqual(stub.calls(), []);
});

test('with Node missing from PATH the guard blocks naming Node, the hand-over lets the call through, the record writes nothing and the reminder adds nothing', {
  skip: process.platform === 'win32' && 'Windows finds node.exe through the system folders and PATHEXT as well as PATH, so an empty PATH does not hide Node there',
}, async t => {
  const directory = tempDir(t, 'maister-opencode-project-');
  const run = path.join(directory, '.maister/tasks/development/2026-01-01-demo');
  fs.mkdirSync(run, { recursive: true });
  fs.writeFileSync(path.join(run, 'orchestrator-state.yml'), 'task: {}\n');
  const listing = () => fs.readdirSync(directory, { recursive: true }).map(String).sort();
  const before = listing();

  const plugin = await loadPlugin(opencodeRoot());
  const { ctx, rec } = fakeCtx({ directory });
  await plugin.setup(ctx);
  const logged = t.mock.method(console, 'error', () => {});
  const savedPath = process.env.PATH;
  process.env.PATH = tempDir(t, 'maister-opencode-empty-path-');
  try {
    await assert.rejects(async () => rec.tool['execute.before'](toolEvent('shell', SUB, { command: 'ls' })), /Node/);
    const question = toolEvent('question', MAIN, structuredClone(QUESTION));
    await rec.tool['execute.before'](question);
    assert.deepEqual(question.input, QUESTION);
    await rec.tool['execute.after']({ ...toolEvent('question', MAIN, QUESTION), status: 'completed', result: { output: { answers: [['Yes']] } } });
    const first = { sessionID: MAIN, agent: 'build', system: ['base'] };
    const second = { sessionID: MAIN, agent: 'build', system: ['base'] };
    await rec.session.context(first);
    await rec.session.context(second);
    assert.deepEqual(first.system, ['base']);
    assert.deepEqual(second.system, ['base']);
  } finally {
    process.env.PATH = savedPath;
  }
  assert.deepEqual(listing(), before, 'something was written in the project');
  assert.equal(logged.mock.callCount(), 1, 'the reminder failure is logged once');
});

test("a tool other than shell and question starts no hook script, for a main session or a subagent, before or after", async t => {
  const directory = tempDir(t, 'maister-opencode-project-');
  const stub = stubTree(t);
  const { ctx, rec } = fakeCtx({ directory });
  await (await loadPlugin(stub.root)).setup(ctx);
  for (const session of [MAIN, SUB]) {
    await rec.tool['execute.before'](toolEvent('read', session, { filePath: '/tmp/a' }));
    await rec.tool['execute.after']({ ...toolEvent('edit', session, { filePath: '/tmp/a' }), status: 'completed', result: { output: {} } });
  }
  assert.deepEqual(stub.calls(), []);
});
