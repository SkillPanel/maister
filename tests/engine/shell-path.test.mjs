import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ENGINE, FIXTURES, ROOT, freeze, freezePatch, heldOpen, run as runScript, scratch, scratchTree, verb } from '../helpers.mjs';
import { shellPath, slashPath } from '../../plugins/maister/lib/shell-path.mjs';

// A command the engine or a hook prints is run as it stands, in bash, zsh, Git
// Bash or PowerShell. Bash drops a bare `\`, so on Windows a path in a command
// is written with `/`; elsewhere a `\` is part of a file's name and stays.

const WINDOWS = process.platform === 'win32';

test('a path in a command: / for \\ on Windows only, single quotes only around whitespace', () => {
  for (const [platform, file, expected] of [
    ['win32', 'C:\\Users\\dana\\plugins\\maister', 'C:/Users/dana/plugins/maister'],
    ['win32', 'C:\\Users\\Dana Smith\\it\'s', "'C:/Users/Dana Smith/it'\\''s'"],
    ['linux', '/srv/a\\b/run', '/srv/a\\b/run'],
    ['darwin', '/Users/dana/a\\b c', "'/Users/dana/a\\b c'"],
  ]) assert.equal(shellPath(file, platform), expected, `${platform}: ${file}`);
  assert.equal(slashPath('C:\\Program Files\\maister', 'win32'), 'C:/Program Files/maister', 'a folder named in a sentence gets no quotes');
});

test('under Windows the engine prints / where a session builds a command, and \\ in a path field a program compares', t => {
  // Off Windows the child is told it runs there, in a project whose name holds a `\`.
  const folder = WINDOWS ? 'project' : 'pro\\ject';
  const root = path.join(scratchTree(t), folder);
  const dir = path.join(root, '.maister', 'tasks', 'development', '2026-01-05-sample');
  fs.mkdirSync(dir, { recursive: true });
  const run = { root, dir, state: path.join(dir, 'orchestrator-state.yml') };
  freeze(run);
  const windows = path.join(path.dirname(root), 'windows.mjs');
  fs.writeFileSync(windows, "Object.defineProperty(process, 'platform', { value: 'win32' });\n");
  const engine = (...args) => {
    const result = runScript(ENGINE, [...args, `--state=${run.state}`], undefined, WINDOWS ? {} : { NODE_OPTIONS: `--import=${pathToFileURL(windows).href}` }, root);
    assert.equal(result.code, 0, result.stderr);
    return result.stdout;
  };
  const slashed = file => file.replaceAll('\\', '/');

  const resumed = JSON.parse(engine('resume-check'));
  assert.equal(resumed.step_call, `node ${slashed(ENGINE)} node-brief --state=${slashed(run.state)} --node=analysis`);
  assert.equal(resumed.task_path, run.dir, 'a path field keeps the platform\'s spelling');

  const context = engine('run-context', '--node=analysis').split('\n');
  assert.ok(context.includes(`task_path: ${slashed(run.dir)}`), context.join('\n'));

  const made = engine('scratch-dir', '--for=probe').trim();
  assert.ok(made.startsWith(`${slashed(run.dir)}/scratch/probe-`), made);
});

test('the session start\'s script call keeps a plugin root holding a space inside one pair of quotes', t => {
  const plugin = path.join(fs.realpathSync(scratchTree(t)), 'plugin root', 'maister');
  for (const folder of ['hooks', 'lib']) fs.cpSync(path.join(ROOT, 'plugins/maister', folder), path.join(plugin, folder), { recursive: true });
  const { stdout, stderr } = runScript(path.join(plugin, 'hooks', 'skill-invocation-reminder.mjs'), [], { source: 'startup' });
  const context = JSON.parse(stdout || '{}').hookSpecificOutput?.additionalContext ?? stderr;
  const shown = plugin.replaceAll(path.sep, '/');
  assert.ok(context.includes(`run each of its scripts as \`node '${shown}/…'\``), context);
  assert.ok(context.includes(`The maister plugin is installed at ${shown}.`), context);
});

test('a refusal that names a call quotes a path holding a space', async t => {
  const quoted = file => `'${file.replaceAll(path.sep, '/')}'`;

  await t.test('the write a revise waits on', t => {
    const run = scratch(t, { name: '2026-01-05-a sample' });
    freeze(run, { definition: path.join(FIXTURES, 'definitions/revise.yml') });
    fs.appendFileSync(run.state, 'node_summaries:\n  review-approval: {answer: send-back}\n');
    const result = verb(['gate-revise', `--state=${run.state}`, '--node=review-approval', '--option=send-back'], { note: 'Tighten the intro' });
    assert.ok(result.stderr.includes(`Run write-state --state=${quoted(run.state)} --next with {} first`), result.stderr);
  });

  await t.test('the freeze of a run in the wrong folder', t => {
    const root = path.join(scratchTree(t), 'a project');
    const deep = path.join(root, '.maister', 'tasks', '2026-01-05-shallow');
    fs.mkdirSync(deep, { recursive: true });
    const result = verb(['write-state', `--state=${path.join(deep, 'orchestrator-state.yml')}`], freezePatch().patch);
    const right = path.join(root, '.maister', 'tasks', 'development', '2026-01-05-shallow', 'orchestrator-state.yml');
    assert.ok(result.stderr.includes(`Freeze it with --state=${quoted(right)}; the freeze creates the folder`), result.stderr);
  });

  await t.test('the draft an update-branch result never got', async t => {
    const folder = path.join(scratchTree(t), 'a project');
    fs.mkdirSync(folder);
    const result = await heldOpen(ENGINE, ['update-branch-result', `--result=${path.join(folder, 'update-branch-result.json')}`], [], { MAISTER_STDIN_IDLE_MS: '300' });
    const file = /--patch-file=(.+)$/m.exec(result.stderr)?.[1] ?? result.stderr;
    assert.ok(file.startsWith(quoted(folder).slice(0, -1)) && file.endsWith(".json'"), result.stderr);
  });
});
