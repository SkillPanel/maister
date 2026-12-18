import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ROOT, ompRoot, scratch } from '../helpers.mjs';

// The built omp tree's extension module, driven through a stand-in for omp's
// extension API: the handlers it registers are called as omp calls them, with
// the agent identity omp hands every handler (`ctx.agent.kind`).

async function load() {
  const module = await import(pathToFileURL(path.join(ompRoot(), 'extension.mjs')).href);
  const handlers = new Map();
  module.default({ on: (event, handler) => handlers.set(event, [...(handlers.get(event) ?? []), handler]) });
  return { module, handlers };
}

const ctxOf = (kind, cwd, extra = {}) => ({ agent: { kind, name: kind === 'sub' ? 'implementation-planner' : 'main' }, cwd, sessionManager: { getSessionId: () => 'session-1' }, ...extra });

test('the extension registers the guard and the system-prompt texts, and no question hook', async () => {
  const { handlers } = await load();
  assert.deepEqual([...handlers.keys()].sort(), ['before_agent_start', 'tool_call']);
  assert.equal(handlers.get('tool_call').length, 1, 'one tool_call handler: the guard');
});

test('a subagent\'s destructive bash call is blocked; the main session\'s is left to omp', async t => {
  const run = scratch(t);
  const { handlers } = await load();
  const [guard] = handlers.get('tool_call');
  const event = { toolName: 'bash', input: { command: 'git reset --hard' } };
  const blocked = await guard(event, ctxOf('sub', run.root));
  assert.equal(blocked?.block, true, 'the subagent call is blocked');
  assert.match(blocked.reason, /reset --hard|destructive/i);
  assert.equal(await guard(event, ctxOf('main', run.root)), undefined, 'the main session\'s call starts no guard');
  assert.equal(await guard({ toolName: 'bash', input: { command: 'git status' } }, ctxOf('sub', run.root)), undefined, 'a safe call goes through');
});

test('a subagent\'s eval cell that reaches a shell or a process is blocked and sent to bash; plain code and the main session\'s cells pass', async t => {
  const run = scratch(t);
  const { handlers } = await load();
  const [guard] = handlers.get('tool_call');
  const cell = (language, code) => ({ toolName: 'eval', input: { language, code } });
  for (const [language, code] of [
    ['py', 'sh("git reset --hard")'],
    ['py', 'out = sh ("git clean -fd")'],
    ['py', '%%bash\ngit push --force'],
    ['py', '!rm -rf build'],
    ['py', 'import subprocess\nsubprocess.run(["git", "stash"])'],
    ['py', 'import os\nos.system("git checkout -- .")'],
    ['js', 'const { execSync } = require("node:child_process");'],
    ['js', 'await Bun.spawn(["git", "reset", "--hard"]).exited;'],
    ['js', 'await $`git clean -fdx`;'],
  ]) {
    const blocked = await guard(cell(language, code), ctxOf('sub', run.root));
    assert.equal(blocked?.block, true, code);
    assert.match(blocked.reason, /bash tool/, code);
  }
  for (const code of ['print(sum(range(10)))', 'fresh(1)\nobj.sh(2)', 'const total = `${a} items`;']) {
    assert.equal(await guard(cell('py', code), ctxOf('sub', run.root)), undefined, code);
  }
  assert.equal(await guard(cell('py', 'sh("git reset --hard")'), ctxOf('main', run.root)), undefined, 'the main session\'s cell is left to omp');
});

test('a subagent\'s system prompt gets the plugin root; the main session\'s gets the start texts on every turn, once each', async t => {
  const run = scratch(t);
  const { module, handlers } = await load();
  const [start] = handlers.get('before_agent_start');
  const sub = await start({ systemPrompt: ['base'] }, ctxOf('sub', run.root));
  assert.deepEqual(sub.systemPrompt, ['base', module.SUBAGENT_ROOT]);
  assert.ok(module.SUBAGENT_ROOT.includes(ompRoot()), 'the root named is the tree\'s own');

  const first = await start({ systemPrompt: ['base'] }, ctxOf('main', run.root, { ui: { notify() {} } }));
  assert.equal(first.systemPrompt[0], 'base');
  assert.equal(first.systemPrompt.length, 2);
  assert.match(first.systemPrompt[1], /MAISTER PLUGIN ROOT/);
  // omp rebuilds the prompt from its base every turn: the texts come again, the same.
  const second = await start({ systemPrompt: ['base'] }, ctxOf('main', run.root, { ui: { notify() {} } }));
  assert.deepEqual(second.systemPrompt, first.systemPrompt);
  assert.equal(await start({ systemPrompt: first.systemPrompt }, ctxOf('main', run.root)), undefined, 'a prompt that holds them already is left alone');
});

test('the repository docs name the oh-my-pi build as experimental and unpublished, and CI never publishes it', () => {
  const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
  assert.match(read('CLAUDE.md'), /The oh-my-pi build rewrites source too, and is experimental/);
  assert.match(read('README.md'), /\(docs\/omp\.md\)/);
  assert.match(read('docs/omp.md'), /\*\*not published yet\*\*/);
  assert.match(read('platforms/omp/README.md'), /experimental and not published/);
  assert.doesNotMatch(read('tools/publish-dist.sh'), /platforms\/omp\/build\.sh/, 'the publish builds no oh-my-pi tree');
});
