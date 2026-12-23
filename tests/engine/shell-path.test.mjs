import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ENGINE, FIXTURES, ROOT, freeze, freezePatch, heldOpen, run as runScript, scratch, scratchTree, verb } from '../helpers.mjs';
import { shellPath, slashPath, unquoted } from '../../plugins/maister/lib/shell-path.mjs';

// A command the engine or a hook prints is run as it stands, in bash, zsh, Git
// Bash or PowerShell. Bash drops a bare `\`, so on Windows a path in a command
// is written with `/`; elsewhere a `\` is part of a file's name and stays. A
// path holding any character one of those shells reads is quoted, in a spelling
// all of them read the same.

const WINDOWS = process.platform === 'win32';

test('a path in a command: / for \\ on Windows only, quotes only around a character a shell reads', () => {
  for (const [platform, file, expected] of [
    ['win32', 'C:\\Users\\dana\\plugins\\maister', 'C:/Users/dana/plugins/maister'],
    ['win32', 'C:\\Users\\RUNNER~1\\Temp', 'C:/Users/RUNNER~1/Temp'],
    ['win32', 'C:\\src\\C#\\app', 'C:/src/C#/app'],
    ['win32', 'C:\\Users\\Dana Smith\\run', "'C:/Users/Dana Smith/run'"],
    ['win32', "C:\\Users\\Dana O'Neil", `"C:/Users/Dana O'Neil"`],
    ['linux', '/home/łukasz/@scope/c++_1.0-b/x=5%/…', '/home/łukasz/@scope/c++_1.0-b/x=5%/…'],
    ['linux', '/srv/a\\b/run', "'/srv/a\\b/run'"],
    ['darwin', '/Users/dana/a\\b c', "'/Users/dana/a\\b c'"],
  ]) assert.equal(shellPath(file, platform), expected, `${platform}: ${file}`);
  for (const char of ' \t`$;&|<>(){}[]*?!#^,"') assert.equal(shellPath(`/srv/a${char}b`, 'linux'), `'/srv/a${char}b'`, char);
  assert.equal(slashPath('C:\\Program Files\\maister', 'win32'), 'C:/Program Files/maister', 'a folder named in a sentence gets no quotes');
});

// PowerShell ends a '…' string at a typographic quote too, and at the first
// quote of bash's '\'' escape, and runs a $(…) after it.
test('a path in a command: a quote never leaves a $ beside it outside quotes, in bash or in PowerShell', () => {
  for (const quote of ["'", '‘', '’', '‚', '‛']) {
    assert.equal(shellPath(`/srv/dana${quote}s`), `"/srv/dana${quote}s"`, 'nothing a shell reads inside "…"');
    for (const live of ['$(id)', '`id`', '"', '”', '!', '\\']) {
      assert.equal(shellPath(`/srv/a${quote}${live}b`, 'linux'), `'/srv/a'"${quote}"'${live}b'`, `${quote} beside ${live}`);
    }
  }
});

test('a quoted path is read back as it was, a bare one as it stands', () => {
  for (const file of ['/srv/run', '/srv/a run', "/srv/dana's", "/srv/dana's $x", '/srv/a’`b`']) assert.equal(unquoted(shellPath(file, 'linux')), file);
  assert.equal(unquoted("'/srv/dana'\\''s run'"), "/srv/dana's run", 'the escape a session writes in bash');
  assert.equal(unquoted("references/it's.md"), "references/it's.md");
});

test('a resumed run\'s call holds a folder name a shell would run as one quoted word', t => {
  const run = scratch(t, { name: '2026-01-05-a$(node)b' });
  freeze(run);
  const resumed = verb(['resume-check', `--state=${run.state}`]);
  assert.equal(resumed.code, 0, resumed.stderr);
  assert.ok(JSON.parse(resumed.stdout).step_call.endsWith(` node-brief --state='${slashPath(run.state)}' --node=analysis`), resumed.stdout);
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
