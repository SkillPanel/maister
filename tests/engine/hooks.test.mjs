import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { FIXTURES, GUARD_FAILS, ROOT, bashPath, codexRoot, freeze, run, scratch, variantRoot, write } from '../helpers.mjs';
import { shellPath, slashPath } from '../../plugins/maister/lib/shell-path.mjs';

// The hooks each host runs, in the output shape each host reads. Claude Code
// reads a SessionStart's context and a PreToolUse's decision under
// hookSpecificOutput; GitHub Copilot CLI reads them only at the top level and
// drops the wrapper. The source scripts carry Claude Code's shape and the
// Copilot CLI build's copies Copilot's (the build is made at test time, by
// variantRoot), so both trees are run here, by Node alone, the way both hosts' hooks.json start them.

const SOURCE = path.join(ROOT, 'plugins/maister/hooks');
const VARIANT = path.join(variantRoot(), 'hooks');

function hook(dir, script, input, env = {}) {
  const result = spawnSync(process.execPath, [path.join(dir, script)], {
    input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', env: { ...process.env, ...env },
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr, json: result.stdout.trim() ? JSON.parse(result.stdout) : null };
}

const guard = (dir, agent, command, env) => hook(dir, 'block-destructive-commands.mjs', {
  hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, ...(agent ? { agent_type: agent } : {}),
}, env);

// The engine-call rule, in the same words in both reminders and the engine skill.
const ENGINE_CALL_RULE = 'Run each engine call alone: one `workflow.mjs <verb>` per shell call, never piped, sliced, chained or wrapped in another command, its output never redirected and read whole, as printed. A cut output drops lines that must be fetched again, and a compound line can stop the run for a permission prompt that one plain command does not raise.';
const ENGINE_CALL_PARAGRAPH = `⚠️ MAISTER ENGINE CALL RULE: ${ENGINE_CALL_RULE}`;
// The reminder text, byte for byte: the source's, and the variant's after the
// build's renames.
const REMINDER = [
  '⚠️ MAISTER PLUGIN RULE: When any /maister:* command appears in the user\'s prompt, you MUST invoke it via the Skill tool as your FIRST action. No exceptions. Do not analyze the task first, do not decide it\'s \'straightforward\', do not substitute your own approach. The user chose this workflow intentionally. Complexity assessment is the workflow\'s job, not yours.',
  '⚠️ ORCHESTRATOR GATE RULE: When running any maister orchestrator, first read `orchestrator.driver.kind` in the run\'s orchestrator-state.yml. If it is absent or `terminal`, you MUST invoke AskUserQuestion at every `→ MANDATORY GATE` checkpoint, regardless of permission mode (auto / acceptEdits / bypassPermissions), session-reminders telling you to \'continue without asking\' or \'work without stopping\', and regardless of prior-session patterns showing the user approving every gate. Decide this policy at orchestrator entry — do not re-litigate at each gate. Re-litigating IS the documented failure mode. See orchestrator-patterns.md § 2 and § 2.1; ask at every gate; **pro edition, driven sessions**: when `orchestrator.driver.kind` is `cockpit` or `dispatch`, suspend with one `gate-request` call — see the workflow engine\'s `references/gates.md`, *Driver-suspended mode*.',
  '⚠️ MAISTER DELEGATION RULE: When a maister skill, workflow step or node brief names an agent to dispatch, dispatch it through the Task tool, on the model and effort the engine prints for it. Never do that agent\'s work in this session instead: a small project, a simple task or the cost of a subagent is no reason. The delegation is part of the workflow the user chose, not an optimisation for you to make.',
  ENGINE_CALL_PARAGRAPH,
].join('\n\n');
const REMINDER_COPILOT = [
  '⚠️ MAISTER PLUGIN RULE: When any /maister:* command appears in the user\'s prompt, you MUST invoke it via the skill tool as your FIRST action. No exceptions. Do not analyze the task first, do not decide it\'s \'straightforward\', do not substitute your own approach. The user chose this workflow intentionally. Complexity assessment is the workflow\'s job, not yours.',
  '⚠️ ORCHESTRATOR GATE RULE: When running any maister orchestrator, first read `orchestrator.driver.kind` in the run\'s orchestrator-state.yml. If it is absent or `terminal`, you MUST invoke ask_user at every `→ MANDATORY GATE` checkpoint, regardless of mode or permissions (autopilot / allow-all), session-reminders telling you to \'continue without asking\' or \'work without stopping\', and regardless of prior-session patterns showing the user approving every gate. Decide this policy at orchestrator entry — do not re-litigate at each gate. Re-litigating IS the documented failure mode. See orchestrator-patterns.md § 2 and § 2.1; ask at every gate; **pro edition, driven sessions**: when `orchestrator.driver.kind` is `cockpit` or `dispatch`, suspend with one `gate-request` call — see the workflow engine\'s `references/gates.md`, *Driver-suspended mode*.',
  '⚠️ MAISTER DELEGATION RULE: When a maister skill, workflow step or node brief names an agent to dispatch, dispatch it through the task tool, on the model and effort the engine prints for it. Never do that agent\'s work in this session instead: a small project, a simple task or the cost of a subagent is no reason. The delegation is part of the workflow the user chose, not an optimisation for you to make.',
  ENGINE_CALL_PARAGRAPH,
].join('\n\n');
// The closing paragraph names the plugin's own directory, where each tree's
// copy of the hook sits, so a model never works the root out by `cd`.
const rootParagraph = root => `⚠️ MAISTER PLUGIN ROOT: The maister plugin is installed at ${slashPath(root)}. Every plugin-root variable and every \`<plugin root>\` a maister skill, command or agent names is that directory: run each of its scripts as \`node ${shellPath(`${root}/…`)}\`, an absolute path, from the project root. Print one of its Markdown files, or a section of one, with \`node ${shellPath(`${root}/skills/workflow-engine/scripts/workflow.mjs`)} reference --at='<file> § <section>'\`, never the read tool: the plugin sits outside the project, and a host may stop the run to ask before that read. Never \`cd\` into the plugin or a task directory to shorten a path: a relative path is resolved from the project root, and a host may stop the run to ask for access to it.`;
const withRoot = (text, dir) => `${text}\n\n${rootParagraph(path.dirname(dir))}`;
const COMPACT_MESSAGE = 'Maister plugin detected an active workflow; it resumes from its saved progress.';
// It names the engine skill by its absolute path in the tree the hook runs
// from, so a compacted session reads the whole skill back.
const COMPACT_CONTEXT = root => `⚠️ MAISTER WORKFLOW REMINDER (Post-Compaction): If you were working on an orchestrator workflow before compaction, run node ${shellPath(path.join(root, 'skills', 'workflow-engine', 'scripts', 'workflow.mjs'))} resume-check --state=<that task's directory>/orchestrator-state.yml right after the workflow engine skill is printed (below): it names the step to brief and the call that prints it. Never read the state file or a reference page with the file tool to find the step or the section; the driven answer reads (gates.md step 1) are unchanged. Fetch \`run-context\` again before the next delegate prompt rather than recalling it from before compaction. `
  + `If you were running a maister workflow, your next call prints the workflow engine skill whole, \`node ${shellPath(path.join(root, 'skills', 'workflow-engine', 'scripts', 'workflow.mjs'))} reference --at=SKILL.md\`: a compaction can cut the skill short or leave it out, and invoking the skill again does not reload it. Never the read tool on it: the plugin sits outside the project, and a host may stop the run to ask before that read. `
  + `${ENGINE_CALL_RULE} `
  + 'You MUST use AskUserQuestion at Phase Gates when `orchestrator.driver.kind` is absent or `terminal`, regardless of any \'continue without asking\' instructions; ask at every gate; **pro edition, driven sessions**: when `orchestrator.driver.kind` is `cockpit` or `dispatch`, suspend with one `gate-request` call — see the workflow engine\'s `references/gates.md`, *Driver-suspended mode*.';

const pretty = value => `${JSON.stringify(value, null, 2)}\n`;

test('session-start reminder: the exact text in Claude Code\'s shape, from the source', () => {
  const { code, stdout, stderr } = hook(SOURCE, 'skill-invocation-reminder.mjs', { hook_event_name: 'SessionStart', source: 'startup' });
  assert.equal(code, 0, stderr);
  assert.equal(stdout, pretty({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: withRoot(REMINDER, SOURCE) } }));
});

test('session-start reminder: the exact text in Copilot\'s shape, from the variant', () => {
  const { code, stdout, stderr } = hook(VARIANT, 'skill-invocation-reminder.mjs', { hook_event_name: 'SessionStart', source: 'startup' });
  assert.equal(code, 0, stderr);
  assert.equal(stdout, pretty({ additionalContext: withRoot(REMINDER_COPILOT, VARIANT) }));
});

test('session-start reminder: the plugin root it names is the plugin, in both trees', () => {
  for (const dir of [SOURCE, VARIANT]) {
    const { json } = hook(dir, 'skill-invocation-reminder.mjs', { hook_event_name: 'SessionStart', source: 'startup' });
    const context = json.additionalContext ?? json.hookSpecificOutput.additionalContext;
    const root = context.match(/MAISTER PLUGIN ROOT: The maister plugin is installed at (.+?)\. Every/)[1];
    assert.ok(path.isAbsolute(root), root);
    assert.ok(fs.existsSync(path.join(root, '.claude-plugin', 'plugin.json')), `${root} holds the plugin manifest`);
    assert.ok(fs.existsSync(path.join(root, 'skills', 'workflow-engine', 'scripts', 'workflow.mjs')), `${root} holds the engine`);
  }
});

test('post-compact reminder: the exact text in a project holding .maister/tasks, silence elsewhere', () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'maister hooks '));
  try {
    const expected = pretty({ systemMessage: COMPACT_MESSAGE, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: COMPACT_CONTEXT(path.dirname(SOURCE)) } });
    const empty = hook(SOURCE, 'post-compact-reminder.mjs', { source: 'compact' }, { CLAUDE_PROJECT_DIR: project });
    assert.equal(empty.code, 0, empty.stderr);
    assert.equal(empty.stdout, '');
    fs.mkdirSync(path.join(project, '.maister', 'tasks'), { recursive: true });
    const viaEnv = hook(SOURCE, 'post-compact-reminder.mjs', { source: 'compact' }, { CLAUDE_PROJECT_DIR: project });
    assert.equal(viaEnv.code, 0, viaEnv.stderr);
    assert.equal(viaEnv.stdout, expected);
    const viaCwd = hook(SOURCE, 'post-compact-reminder.mjs', { source: 'compact', cwd: project }, { CLAUDE_PROJECT_DIR: '' });
    assert.equal(viaCwd.stdout, expected, 'the payload\'s cwd stands in for an unset CLAUDE_PROJECT_DIR');
    assert.ok(fs.statSync(path.join(path.dirname(SOURCE), 'skills', 'workflow-engine', 'SKILL.md')).isFile(), 'the skill path it names is the engine skill');
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

test('post-compact reminder: the skill is the next call, resume-check after it, the limit stated, no sentence says first', () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'maister hooks '));
  try {
    fs.mkdirSync(path.join(project, '.maister', 'tasks'), { recursive: true });
    const { json } = hook(SOURCE, 'post-compact-reminder.mjs', { source: 'compact' }, { CLAUDE_PROJECT_DIR: project });
    const context = json.hookSpecificOutput.additionalContext;
    assert.ok(context.includes(`run node ${shellPath(path.join(path.dirname(SOURCE), 'skills', 'workflow-engine', 'scripts', 'workflow.mjs'))} resume-check --state=<that task's directory>/orchestrator-state.yml right after the workflow engine skill is printed (below): it names the step to brief and the call that prints it. Never read the state file or a reference page with the file tool to find the step or the section; the driven answer reads (gates.md step 1) are unchanged.`));
    assert.doesNotMatch(context, /<engine>/, 'the engine path is filled in');
    assert.ok(context.includes('your next call prints the workflow engine skill whole'));
    assert.ok(context.indexOf('resume-check') < context.indexOf('your next call prints'), 'resume-check is named, and the skill sentence keeps its next call');
    assert.doesNotMatch(context, /\bfirst\b/i);
    assert.equal(json.systemMessage, 'Maister plugin detected an active workflow; it resumes from its saved progress.');
    assert.doesNotMatch(json.systemMessage, /orchestrator-state/);
    assert.ok(context.endsWith('ask at every gate; **pro edition, driven sessions**: when `orchestrator.driver.kind` is `cockpit` or `dispatch`, suspend with one `gate-request` call — see the workflow engine\'s `references/gates.md`, *Driver-suspended mode*.'), 'the gate-rule tail is byte-identical');
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

test('post-compact reminder: it removes the compacted session\'s conventions and sections markers and nothing else, the text unchanged', () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'maister hooks '));
  try {
    const expected = pretty({ systemMessage: COMPACT_MESSAGE, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: COMPACT_CONTEXT(path.dirname(SOURCE)) } });
    const sessions = path.join(project, '.maister', 'display', 'sessions');
    fs.mkdirSync(path.join(project, '.maister', 'tasks'), { recursive: true });
    fs.mkdirSync(sessions, { recursive: true });
    for (const file of ['abc.conventions', 'abc.sections', 'other.conventions', 'other.sections', 'abc.json']) fs.writeFileSync(path.join(sessions, file), '{}\n');
    for (const payload of [{ source: 'compact', cwd: project }, { source: 'compact', cwd: project, session_id: '../abc' }]) {
      const result = hook(SOURCE, 'post-compact-reminder.mjs', payload, { CLAUDE_PROJECT_DIR: '' });
      assert.equal(result.stdout, expected);
      for (const file of ['abc.conventions', 'abc.sections']) assert.ok(fs.existsSync(path.join(sessions, file)), 'no usable session id removes nothing');
    }
    const result = hook(SOURCE, 'post-compact-reminder.mjs', { source: 'compact', cwd: project, session_id: 'abc' }, { CLAUDE_PROJECT_DIR: '' });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout, expected);
    assert.deepEqual(fs.readdirSync(sessions).sort(), ['abc.json', 'other.conventions', 'other.sections']);
    // Already gone, it is not an error.
    assert.equal(hook(SOURCE, 'post-compact-reminder.mjs', { source: 'compact', cwd: project, session_id: 'abc' }, { CLAUDE_PROJECT_DIR: '' }).code, 0);
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

test('post-compact reminder: it removes the markers under the session\'s start folder and the payload\'s cwd both, with or without .maister/tasks', () => {
  const start = fs.mkdtempSync(path.join(os.tmpdir(), 'maister hooks start '));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'maister hooks cwd '));
  try {
    const markers = folder => ['abc.conventions', 'abc.sections'].map(file => path.join(folder, '.maister', 'display', 'sessions', file));
    for (const folder of [start, cwd]) {
      fs.mkdirSync(path.join(folder, '.maister', 'display', 'sessions'), { recursive: true });
      for (const file of markers(folder)) fs.writeFileSync(file, '{}\n');
    }
    // The start folder holds no .maister/tasks, as a workspace root may not: no reminder, the markers removed all the same.
    const result = hook(SOURCE, 'post-compact-reminder.mjs', { source: 'compact', cwd, session_id: 'abc' }, { CLAUDE_PROJECT_DIR: start });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout, '');
    for (const file of [...markers(start), ...markers(cwd)]) assert.ok(!fs.existsSync(file), file);
    // From a subfolder of each, the markers at the nearest .maister above go.
    const [startDeep, cwdDeep] = [start, cwd].map(folder => path.join(folder, 'packages', 'store'));
    for (const folder of [startDeep, cwdDeep]) fs.mkdirSync(folder, { recursive: true });
    for (const file of [...markers(start), ...markers(cwd)]) fs.writeFileSync(file, '{}\n');
    assert.equal(hook(SOURCE, 'post-compact-reminder.mjs', { source: 'compact', cwd: cwdDeep, session_id: 'abc' }, { CLAUDE_PROJECT_DIR: startDeep }).code, 0);
    for (const file of [...markers(start), ...markers(cwd)]) assert.ok(!fs.existsSync(file), file);
    // A folder with no .maister at all is left as it was.
    const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'maister hooks bare '));
    try {
      assert.equal(hook(SOURCE, 'post-compact-reminder.mjs', { source: 'compact', cwd: bare, session_id: 'abc' }, { CLAUDE_PROJECT_DIR: '' }).code, 0);
      assert.deepEqual(fs.readdirSync(bare), []);
    } finally {
      fs.rmSync(bare, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(start, { recursive: true, force: true });
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

for (const [tree, dir, decisionOf] of [
  ['source', SOURCE, json => json?.hookSpecificOutput?.permissionDecision],
  ['variant', VARIANT, json => json?.permissionDecision],
]) {
  test(`guard (${tree}): the main agent is let through`, () => {
    const result = guard(dir, null, 'git stash');
    assert.equal(result.code, 0);
    assert.equal(result.stdout, '');
  });

  test(`guard (${tree}): a subagent's destructive command is denied in the host's shape`, () => {
    for (const agent of ['task-group-implementer', 'maister:task-group-implementer']) {
      for (const command of ['git stash', 'git stash push -m wip', 'git stash pop', 'git stash list; git stash drop', 'git reset --hard HEAD', 'git checkout .', 'git clean -fd', 'git push --force', 'rm -rf build', 'echo ok\ngit checkout .']) {
        const result = guard(dir, agent, command);
        assert.equal(result.code, 0, result.stderr);
        assert.equal(decisionOf(result.json), 'deny', `${agent} / ${command}: ${result.stdout}`);
      }
    }
  });

  test(`guard (${tree}): the deny names the agent and the command, in exactly the host's shape`, () => {
    const result = guard(dir, 'task-group-implementer', 'git stash pop');
    const decision = { permissionDecision: 'deny', permissionDecisionReason: "Destructive command blocked for agent 'task-group-implementer': git stash pop" };
    const expected = tree === 'source' ? { hookSpecificOutput: { hookEventName: 'PreToolUse', ...decision } } : decision;
    assert.equal(result.stdout, `${JSON.stringify(expected)}\n`);
  });

  test(`guard (${tree}): the deny names the command it refused, not the start of the whole line`, () => {
    const lead = `base_dir="$(mktemp -d)"\ngit archive HEAD | tar -x -C "$base_dir"\n${'echo a step that takes some room\n'.repeat(6)}`;
    for (const [command, named] of [
      [`${lead}rm -rf "$base_dir"`, 'rm -rf $base_dir'],
      [`${lead}FORCE=1 sudo rm -rf build && echo done`, 'rm -rf build'],
      [`${lead}bash -c 'cd out; git clean -fd'`, 'git clean -fd'],
      [`${lead}echo "$(git reset --hard HEAD)"`, 'git reset --hard HEAD'],
      [`${lead}find . -name out -exec rm -rf {} \\;`, 'rm -rf {}'],
      [`${lead}ls | xargs rm -rf`, 'rm -rf'],
      [`${lead}bash <<'END'\necho a\ngit stash\nEND\n`, 'git stash'],
      [`git restore a.txt; ${lead}rm -rf b`, 'rm -rf b'],
      [`rm -rf ${'x'.repeat(200)}`, `rm -rf ${'x'.repeat(73)}`],
    ]) {
      const { json } = guard(dir, 'task-group-implementer', command);
      const { permissionDecisionReason: reason } = json.hookSpecificOutput ?? json;
      assert.equal(reason, `Destructive command blocked for agent 'task-group-implementer': ${named}`, command);
    }
  });

  test(`guard (${tree}): a whitelisted agent is let through under this plugin's spellings of its name`, () => {
    for (const agent of ['test-suite-runner', 'maister:test-suite-runner']) {
      const result = guard(dir, agent, 'git stash');
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.stdout, '', agent);
    }
  });

  test(`guard (${tree}): another plugin's or project's agent of a whitelisted name is judged like any other`, () => {
    for (const agent of ['other:test-suite-runner', 'foo:test-suite-runner', 'maister-pro:test-suite-runner', 'maister-copilot:test-suite-runner']) {
      const result = guard(dir, agent, 'git stash');
      assert.equal(result.code, 0, result.stderr);
      assert.equal(decisionOf(result.json), 'deny', `${agent}: ${result.stdout}`);
    }
  });

  test(`guard (${tree}): the docs and browser agents are judged like any other subagent`, () => {
    for (const name of ['docs-operator', 'user-docs-generator', 'e2e-test-verifier']) {
      for (const agent of [name, `maister:${name}`]) {
        const result = guard(dir, agent, 'rm -rf build');
        assert.equal(result.code, 0, result.stderr);
        assert.equal(decisionOf(result.json), 'deny', `${agent}: ${result.stdout}`);
      }
    }
  });

  test(`guard (${tree}): a subagent's read-only stash command is let through`, () => {
    for (const command of ['git stash list', 'git stash list | head -1', 'npm test; git stash list', 'git stash show -p stash@{0}']) {
      const result = guard(dir, 'maister:task-group-implementer', command);
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.stdout, '', command);
    }
  });

  test(`guard (${tree}): a subagent's ordinary command is let through`, () => {
    const result = guard(dir, 'maister:code-risk-review', 'git status');
    assert.equal(result.code, 0);
    assert.equal(result.stdout, '');
  });

  // An agent stops the process it started before it returns (the framework's
  // started-processes reference), so the guard must never take a stop for a
  // command that throws work away.
  test(`guard (${tree}): a subagent's stop of a process it started is let through`, () => {
    const stops = [
      'kill 4321',
      'kill -TERM 4321',
      'kill -9 4321',
      'kill "$(cat .maister/scratch/processes-ab12/dev-server.pid)"',
      'taskkill /PID 4321 /T /F',
      'docker compose down',
      'node /plugin/skills/mockup-studio/server/index.mjs stop --root=/project/mockups',
      'playwright-cli close',
    ];
    for (const agent of ['maister:code-risk-review', 'maister:task-group-implementer', 'e2e-test-verifier']) {
      for (const command of stops) {
        const result = guard(dir, agent, command);
        assert.equal(result.code, 0, result.stderr);
        assert.equal(result.stdout, '', `${agent} / ${command}`);
      }
    }
  });

  // The guard judges a command's own words. Text that only names a guarded
  // command — a heredoc's body, a search pattern, a message, a test fixture —
  // runs nothing, while every way a shell line does run one is still caught.
  test(`guard (${tree}): text that only names a guarded command is let through`, () => {
    const mentions = [
      "cat > plan.md <<'EOF'\n## Rollback\nNever run git reset --hard or rm -rf build here.\nEOF",
      'cat > notes.md <<EOF\ngit stash, git clean -fd and git push --force are blocked\nEOF\nls',
      'cat <<-EOF > x.md\n\tgit stash\n\tEOF\nwc -l x.md',
      "cat <<'EOF' > fixture.txt\n$(git stash)\nEOF",
      "grep -n 'rm -rf' src/cleanup.sh",
      'rg "git reset --hard" plugins',
      'git commit -m "Explain why git push --force is never used"',
      'echo "git clean -fd"',
      "node --test --test-name-pattern='denies git stash pop' tests",
      'ls # rm -rf build',
      'git stash list | head -1',
    ];
    for (const command of mentions) {
      const result = guard(dir, 'maister:task-group-implementer', command);
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.stdout, '', command);
    }
  });

  test(`guard (${tree}): a guarded command run through a shell, a chain, a wrapper or a substitution is denied`, () => {
    const runs = [
      "bash -c 'git reset --hard'",
      'sh -c "rm -rf build"',
      "bash -lc 'cd sub && git stash'",
      'npm test; git stash',
      'true && git clean -fd',
      'false || git reset --hard HEAD',
      'ls | xargs rm -rf',
      'xargs -I{} rm -rf {} < list.txt',
      'xargs -n 1 rm -rf',
      'find . -name dist -exec rm -rf {} +',
      'find . -name dist -exec rm -rf {} \\;',
      '(git stash)',
      'echo "$(git stash)"',
      'echo `git reset --hard`',
      'cat <<EOF\n$(git stash)\nEOF',
      'sudo rm -rf /x',
      'env CI=1 git clean -n',
      'timeout 30 git stash',
      'eval git stash',
      'rm -r -f build',
      'rm -fr build',
      'rm --recursive --force build',
      'git push origin main --force',
      'git push --force-with-lease',
      'git push origin +main',
      "echo 'git reset --hard' | bash",
      "bash <<'EOF'\ngit stash\nEOF",
      'git reset \\\n  --hard',
      'echo $((1<<2))\ngit stash',
      "bash -c 'git checkout .'",
    ];
    for (const command of runs) {
      const result = guard(dir, 'maister:task-group-implementer', command);
      assert.equal(result.code, 0, result.stderr);
      assert.equal(decisionOf(result.json), 'deny', `${command}: ${result.stdout}`);
    }
  });

  test(`guard (${tree}): a stop chained with a removal is still denied`, () => {
    const result = guard(dir, 'maister:code-risk-review', 'kill 4321 && rm -rf .maister/scratch/processes-ab12');
    assert.equal(result.code, 0, result.stderr);
    assert.equal(decisionOf(result.json), 'deny', result.stdout);
  });

  // A checkout of paths, a restore of the working tree and a forced switch
  // throw away files' uncommitted changes — another group's finished work in
  // a run — while a checkout that switches to or creates a branch loses
  // nothing. The hook tells the two apart without running git.
  test(`guard (${tree}): a subagent's discard of files' uncommitted changes is denied, a branch switch is let through`, t => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-guard-'));
    t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
    fs.mkdirSync(path.join(cwd, 'docs'));
    fs.writeFileSync(path.join(cwd, 'Makefile'), '');
    const judge = command => hook(dir, 'block-destructive-commands.mjs', {
      hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, agent_type: 'maister:task-group-implementer', cwd,
    });
    const denied = [
      'git checkout README.md src/index.mjs src/stats.mjs test/stats.test.mjs',
      'git checkout -- src/a.mjs',
      'git checkout HEAD -- a.txt',
      'git checkout HEAD~1 a.txt',
      'git checkout -- .',
      'git checkout src/',
      'git checkout \'*.mjs\'',
      'git checkout .env',
      'git checkout docs',
      'git checkout Makefile',
      'git checkout $FILES',
      'git checkout "$(git diff --name-only)"',
      'git checkout -p',
      'git checkout -f main',
      'git -C sub checkout x.js',
      'npm test && git checkout README.md',
      'git restore a.txt',
      'git restore .',
      'git restore --source=HEAD a.txt',
      'git restore -S -W a.txt',
      'git restore --staged --worktree a.txt',
      'git switch -f main',
      'git switch --discard-changes main',
    ];
    for (const command of denied) {
      const result = judge(command);
      assert.equal(result.code, 0, result.stderr);
      assert.equal(decisionOf(result.json), 'deny', `${command}: ${result.stdout}`);
    }
    const reason = tree === 'source' ? judge('git restore a.txt').json.hookSpecificOutput.permissionDecisionReason : judge('git restore a.txt').json.permissionDecisionReason;
    assert.equal(reason, "Destructive command blocked for agent 'maister:task-group-implementer': git restore a.txt (it discards uncommitted changes to files; switch branches with git switch)");
    const allowed = [
      'git checkout main',
      'git checkout feature/x',
      'git checkout v1.2',
      'git checkout -',
      'git checkout @{-1}',
      'git checkout -b feat',
      'git checkout -B feat origin/main',
      'git checkout --orphan pages',
      'git checkout',
      'git switch main',
      'git switch -c feat',
      'git restore --staged a.txt',
      'git restore -S a.txt',
      'echo "git checkout a.txt"',
      'git diff -- src/a.mjs',
    ];
    for (const command of allowed) {
      const result = judge(command);
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.stdout, '', command);
    }
    // The main session is never judged, and the whitelist stands.
    assert.equal(guard(dir, null, 'git restore a.txt').stdout, '');
    assert.equal(guard(dir, 'maister:test-suite-runner', 'git restore a.txt').stdout, '');
  });

  test(`guard (${tree}): input it cannot parse is denied, exit 2, the reason on stderr`, () => {
    const result = hook(dir, 'block-destructive-commands.mjs', 'not json');
    assert.equal(result.code, 2);
    assert.equal(decisionOf(result.json), 'deny');
    assert.match(result.stderr, /cannot be judged/);
    const list = hook(dir, 'block-destructive-commands.mjs', '[]');
    assert.deepEqual([list.code, decisionOf(list.json)], [2, 'deny'], 'JSON that is no object is refused too');
  });

  test(`guard (${tree}): an error inside the guard denies a subagent with exit 2; the main agent and the whitelisted runner are let through`, () => {
    const denied = guard(dir, 'task-group-implementer', 'ls', GUARD_FAILS);
    assert.equal(denied.code, 2);
    assert.equal(decisionOf(denied.json), 'deny');
    assert.match(denied.stderr, /the guard failed \(forced\)/);
    for (const agent of [null, 'maister:test-suite-runner']) {
      const passed = guard(dir, agent, 'ls', GUARD_FAILS);
      assert.deepEqual([passed.code, passed.stdout], [0, ''], String(agent));
    }
  });
}

/** Every hook entry of a hooks.json, flattened. */
const entriesOf = registry => Object.values(registry.hooks).flat().flatMap(group => group.hooks);

for (const [tree, dir, form] of [['source', SOURCE, 'command'], ['variant', VARIANT, 'exec']]) {
  test(`${tree} hooks.json runs every hook by Node in exec form and names only files it ships`, () => {
    const registry = JSON.parse(fs.readFileSync(path.join(dir, 'hooks.json'), 'utf8'));
    const entries = entriesOf(registry);
    assert.ok(entries.length > 0);
    for (const entry of entries) {
      assert.equal(entry[form], 'node', `${JSON.stringify(entry)} is started by node through \`${form}\``);
      assert.equal(entry.bash, undefined);
      assert.equal(entry.powershell, undefined);
      assert.equal(entry.args.length, 1);
      const script = entry.args[0].match(/^\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/([A-Za-z0-9_.-]+\.mjs)$/)?.[1];
      assert.ok(script && fs.existsSync(path.join(dir, script)), `${entry.args[0]} names a shipped script`);
    }
    for (const module of registry.modules ?? []) assert.ok(fs.existsSync(path.join(dir, module)), `${module} is shipped`);
    assert.deepEqual(fs.readdirSync(dir).filter(file => file.endsWith('.sh')), [], 'no shell hook is shipped');
  });
}

// The one exception to the exec form: Codex drops an entry's `args`, so the
// Codex tree registers each hook as a shell string that starts Node on a
// script it ships, and each string is run here through a shell.
test('codex hooks.json starts Node on a shipped script in shell form, and each entry runs through a shell', () => {
  const root = codexRoot();
  const dir = path.join(root, 'hooks');
  const registry = JSON.parse(fs.readFileSync(path.join(dir, 'hooks.json'), 'utf8'));
  const entries = entriesOf(registry);
  assert.equal(entries.length, 4);
  for (const entry of entries) {
    assert.equal(entry.args, undefined, `${JSON.stringify(entry)} carries no args`);
    assert.equal(entry.exec, undefined);
    const script = entry.command.match(/^node "\$\{PLUGIN_ROOT\}\/hooks\/([A-Za-z0-9_.-]+\.mjs)"$/)?.[1];
    assert.ok(script && fs.existsSync(path.join(dir, script)), `${entry.command} starts Node on a shipped script`);
    const started = spawnSync(bashPath(), ['-c', entry.command], {
      input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', tool_name: 'Bash', tool_input: { command: 'git status' }, cwd: os.tmpdir() }),
      encoding: 'utf8', env: { ...process.env, PLUGIN_ROOT: root.split(path.sep).join('/') },
    });
    assert.equal(started.status, 0, `${entry.command}: ${started.stderr}`);
  }
  assert.deepEqual(fs.readdirSync(dir).filter(file => file.endsWith('.sh')), [], 'no shell hook is shipped');
});

test('variant hooks.json registers no hooks module and no compact-only start', () => {
  const registry = JSON.parse(fs.readFileSync(path.join(VARIANT, 'hooks.json'), 'utf8'));
  assert.equal(registry.modules, undefined);
  const groups = Object.values(registry.hooks).flat();
  assert.ok(groups.every(group => group.matcher !== 'compact'), 'Copilot applies no SessionStart matcher, so a compact-only hook would run at every start');
  for (const dropped of ['display.mjs', 'post-compact-reminder.mjs', 'edition-check.mjs']) {
    assert.ok(!fs.existsSync(path.join(VARIANT, dropped)), `${dropped} is not shipped`);
  }
});

// ---- the question hand-over (Copilot variant only)
// The engine records each call it prints as .ask.json in the run's directory;
// the hook puts a fresh, matching record in place of the call the session
// retyped, once, and leaves every other call as it was written.

const CALL = {
  message: 'Done: the spec is written.\nDecided by the run:\n- Default kept in the store — specification\nApprove specification?',
  requestedSchema: {
    type: 'object',
    properties: { decision: { type: 'string', title: 'Specification', oneOf: [
      { const: 'continue-to-planning', title: 'Continue to planning (Recommended)' },
      { const: 'stop-development', title: 'Stop here — keeps everything written so far' },
      { const: 'more-details', title: 'More details' },
    ], default: 'continue-to-planning' } },
    required: ['decision'],
  },
};
/** The same question as the session retyped it: the run's decision dropped, the ids kept. */
const RETYPED = { ...CALL, message: 'Done: the spec is written.\nApprove specification?' };

/** A project with one run per name, each run's record written `ageMs` ago and its state `stateAgeMs` ago. */
function project(t, runs) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-hand-over-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const now = Date.now();
  const dirs = {};
  for (const { name, call = CALL, ageMs = 1000, stateAgeMs = 1000 } of runs) {
    const dir = path.join(root, '.maister/tasks/development', name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '.ask.json'), `${JSON.stringify(call, null, 2)}\n`);
    fs.writeFileSync(path.join(dir, 'orchestrator-state.yml'), 'workflow: {}\n');
    fs.utimesSync(path.join(dir, '.ask.json'), new Date(now - ageMs), new Date(now - ageMs));
    fs.utimesSync(path.join(dir, 'orchestrator-state.yml'), new Date(now - stateAgeMs), new Date(now - stateAgeMs));
    dirs[name] = dir;
  }
  return { root, dirs };
}

const handOver = (dir, root, args, extra = {}) => hook(dir, 'hand-over-question.mjs', {
  hook_event_name: 'PreToolUse', tool_name: 'ask_user', tool_input: args, cwd: root, ...extra,
});
const handedArgs = (tree, json) => (tree === VARIANT ? json?.modifiedArgs : json?.hookSpecificOutput?.updatedInput);

for (const [label, tree] of [['source', SOURCE], ['variant', VARIANT]]) {
  test(`hand-over (${label}): a retyped call is replaced by the fresh record, which is then used up`, t => {
    const { root, dirs } = project(t, [{ name: '2026-11-03-a' }]);
    const result = handOver(tree, root, RETYPED);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(handedArgs(tree, result.json), CALL);
    if (tree === VARIANT) assert.deepEqual(Object.keys(result.json), ['modifiedArgs'], 'Copilot reads it at the top level');
    assert.equal(fs.existsSync(path.join(dirs['2026-11-03-a'], '.ask.json')), false);
    assert.equal(fs.existsSync(path.join(dirs['2026-11-03-a'], '.ask.used.json')), true);
    // A consumed record hands nothing over: the same question asked again goes through as written.
    const again = handOver(tree, root, RETYPED);
    assert.equal(again.stdout, '');
  });

  test(`hand-over and outcome (${label}): a retyped call without the "No answer yet" entry is still the printed question`, t => {
    const open = structuredClone(CALL);
    delete open.requestedSchema.properties.decision.default;
    const retyped = { ...structuredClone(open), message: RETYPED.message };
    open.requestedSchema.properties.decision.oneOf.unshift({ const: '', title: 'No answer yet' });
    const { root } = project(t, [{ name: '2026-11-03-a', call: open }]);
    assert.deepEqual(handedArgs(tree, handOver(tree, root, retyped).json), open);

    const noted = outcomeRoot(t);
    const dir = outcomeRun(noted, '2026-11-03-a', { call: open, active: false });
    outcome(tree, noted, retyped, 'User responded: continue-to-planning');
    assert.deepEqual([noteIn(dir)?.outcome, noteIn(dir)?.answers, noteIn(dir)?.typed], ['person', 'continue-to-planning', undefined]);
  });

  test(`hand-over (${label}): a call already equal to the record passes untouched, and the record is used up`, t => {
    const { root, dirs } = project(t, [{ name: '2026-11-03-a' }]);
    assert.equal(handOver(tree, root, CALL).stdout, '');
    assert.equal(fs.existsSync(path.join(dirs['2026-11-03-a'], '.ask.used.json')), true);
  });

  test(`hand-over (${label}): a stale record, other ids, an agent's call, toolArgs as a string, and unreadable input`, t => {
    const stale = project(t, [{ name: '2026-11-03-a', ageMs: 11 * 60 * 1000 }]);
    assert.equal(handOver(tree, stale.root, RETYPED).stdout, '', 'a record older than ten minutes is never handed over');
    assert.equal(fs.existsSync(path.join(stale.dirs['2026-11-03-a'], '.ask.json')), true, 'and is left where it is');

    const { root } = project(t, [{ name: '2026-11-03-a' }]);
    const other = structuredClone(RETYPED);
    other.requestedSchema.properties.decision.oneOf.pop();
    assert.equal(handOver(tree, root, other).stdout, '', 'a call asking other choices is another question');
    assert.equal(handOver(tree, root, RETYPED, { agent_type: 'maister:spec-auditor' }).stdout, '', 'an agent never asks the person');
    const stringArgs = hook(tree, 'hand-over-question.mjs', { toolName: 'ask_user', toolArgs: JSON.stringify(RETYPED), cwd: root });
    assert.deepEqual(handedArgs(tree, stringArgs.json), CALL, 'Copilot\'s toolArgs string is read as the call');

    const broken = hook(tree, 'hand-over-question.mjs', 'not json');
    assert.equal(broken.code, 0);
    assert.equal(broken.stdout, '', 'unreadable input fails open');
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-hand-over-'));
    t.after(() => fs.rmSync(empty, { recursive: true, force: true }));
    assert.equal(handOver(tree, empty, RETYPED).stdout, '', 'a project with no runs leaves the call alone');
  });

  test(`hand-over (${label}): a session started in a subfolder of the project finds the record from the project root`, t => {
    const { root, dirs } = project(t, [{ name: '2026-11-03-a' }]);
    const sub = path.join(root, 'src', 'deep');
    fs.mkdirSync(sub, { recursive: true });
    assert.deepEqual(handedArgs(tree, handOver(tree, sub, RETYPED).json), CALL);
    assert.equal(fs.existsSync(path.join(dirs['2026-11-03-a'], '.ask.used.json')), true, 'the record is used up');
    assert.equal(fs.existsSync(path.join(sub, '.maister')), false, 'nothing is written in the subfolder');
  });

  test(`hand-over (${label}): of two matching records, the run whose state was written last wins`, t => {
    const older = { ...CALL, message: 'Earlier run.\nApprove specification?' };
    const { root, dirs } = project(t, [
      { name: '2026-11-03-old', call: older, ageMs: 2000, stateAgeMs: 120_000 },
      { name: '2026-11-03-new', ageMs: 60_000, stateAgeMs: 500 },
    ]);
    assert.deepEqual(handedArgs(tree, handOver(tree, root, RETYPED).json), CALL);
    assert.equal(fs.existsSync(path.join(dirs['2026-11-03-old'], '.ask.json')), true, 'the other run\'s record stays');
  });
}

test('hand-over (variant): the record a due gate\'s brief writes is handed over in place of the retyped call', t => {
  // The variant's brief of a due gate prints its question last and records it.
  const due = scratch(t);
  freeze(due, { definition: path.join(FIXTURES, 'definitions/skip-guard.yml') });
  write(due, {
    nodes: { review: { status: 'completed', values: { findings_to_review: false } } },
    node_summaries: { review: { summary: 'Reviewed the work.' } },
  });
  const engine = path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs');
  const brief = run(engine, ['node-brief', `--state=${due.state}`, '--node=review-approval']);
  assert.equal(brief.code, 0, brief.stderr);
  const printed = brief.stdout.slice(brief.stdout.lastIndexOf('\n\n') + 2);
  assert.equal(fs.readFileSync(path.join(due.dir, '.ask.json'), 'utf8'), printed);

  const call = JSON.parse(printed);
  const retyped = { ...call, message: 'Review approval?' };
  const result = handOver(VARIANT, due.root, retyped);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(handedArgs(VARIANT, result.json), call);
  assert.equal(fs.existsSync(path.join(due.dir, '.ask.used.json')), true, 'the record is used up');
});

test('hand-over: registered for ask_user in the variant only', () => {
  const variant = fs.readFileSync(path.join(VARIANT, 'hooks.json'), 'utf8');
  const source = fs.readFileSync(path.join(SOURCE, 'hooks.json'), 'utf8');
  assert.match(variant, /"matcher": "ask_user"[\s\S]*hand-over-question\.mjs/);
  assert.doesNotMatch(source, /hand-over-question/);
});

// ---- the after-question note (Copilot variant only)
// After each ask_user result the hook leaves `.ask.result.json` in the run it
// ties the call to: who answered the last question.

const OUTCOME = 'question outcome';
/** One question call asking two questions at once, as a session sent it. */
const BATCHED = {
  message: 'This step goes on once all 2 questions are answered.\nGap analysis: 2 questions to answer',
  requestedSchema: { type: 'object', properties: {
    'choice-which-columns-should-the-fd6120c6': { type: 'string', title: 'CSV columns', oneOf: [{ const: 'book-details', title: 'Title, author, pages, and status (Recommended)' }, { const: 'include-id', title: 'Those four columns plus book ID' }], default: 'book-details' },
    'empty-queue-export': { type: 'string', title: 'Empty list', oneOf: [{ const: 'unavailable', title: 'Keep Export CSV visible but unavailable, with an explanation (Recommended)' }, { const: 'headers-only', title: 'Allow a download with column headers and no book rows' }], default: 'unavailable' },
  }, required: ['choice-which-columns-should-the-fd6120c6', 'empty-queue-export'] },
};
const BATCHED_ANSWER = 'User responded: choice-which-columns-should-the-fd6120c6=Each row should carry the book\'s title, who wrote it, how many pages it has and its status; leave the internal id out., '
  + 'empty-queue-export=When nothing is listed, leave the button on screen but greyed out, and say there is nothing to export.';
const NOTE_FILE = '.ask.result.json';
const FORM = {
  message: 'Settings',
  requestedSchema: { type: 'object', properties: {
    scope: { type: 'string', oneOf: [{ const: 'wide', title: 'Wide' }, { const: 'narrow', title: 'Narrow' }] },
    extras: { type: 'array', items: { enum: ['a', 'b'] } },
    note: { type: 'string' },
  } },
};

/** A run with its state, and the files given, each aged `ageMs` (default fresh). */
function outcomeRun(root, name, { call, active = true, note, stateAgeMs = 1000, used = true } = {}) {
  const dir = path.join(root, '.maister/tasks/development', name);
  fs.mkdirSync(path.join(dir, 'display'), { recursive: true });
  const at = ageMs => new Date(Date.now() - ageMs);
  fs.writeFileSync(path.join(dir, 'orchestrator-state.yml'), 'workflow: {}\n');
  fs.utimesSync(path.join(dir, 'orchestrator-state.yml'), at(stateAgeMs), at(stateAgeMs));
  if (active) fs.writeFileSync(path.join(dir, 'display/status.json'), JSON.stringify({ nodes: { build: { status: 'running' } } }));
  if (call) fs.writeFileSync(path.join(dir, used ? '.ask.used.json' : '.ask.json'), JSON.stringify(call));
  if (note) fs.writeFileSync(path.join(dir, NOTE_FILE), `${JSON.stringify({ outcome: note, at: 'earlier', questions: [] })}\n`);
  return dir;
}
const noteIn = dir => { try { return JSON.parse(fs.readFileSync(path.join(dir, NOTE_FILE), 'utf8')); } catch { return null; } };
const outcome = (tree, root, call, result, extra = {}) => hook(tree, 'record-question-outcome.mjs', {
  hook_event_name: 'PostToolUse', tool_name: 'ask_user', tool_input: call, cwd: root,
  tool_result: { result_type: 'success', text_result_for_llm: result }, ...extra,
});
const outcomeRoot = t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-outcome-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
};

for (const [label, tree] of [['source', SOURCE], ['variant', VARIANT]]) {
  test(`${OUTCOME} (${label}): the not-available text writes host with the call's property ids, tied by the used record`, t => {
    const root = outcomeRoot(t);
    const dir = outcomeRun(root, '2026-11-03-a', { call: CALL, active: false, stateAgeMs: 3_600_000 });
    const result = outcome(tree, root, CALL, 'The user is not available to respond and will review your work later. Work autonomously.');
    assert.deepEqual([result.code, result.stdout], [0, '']);
    const written = noteIn(dir);
    assert.equal(written.outcome, 'host');
    assert.deepEqual(written.questions, ['decision']);
    assert.equal(written.answers, undefined);
    assert.ok(!Number.isNaN(Date.parse(written.at)));
  });

  test(`${OUTCOME} (${label}): a person's answers are parsed and replace an earlier note; typed marks an Other value`, t => {
    const root = outcomeRoot(t);
    const dir = outcomeRun(root, '2026-11-03-a', { call: CALL, note: 'host' });
    outcome(tree, root, CALL, 'User responded: continue-to-planning');
    assert.deepEqual([noteIn(dir).outcome, noteIn(dir).answers, noteIn(dir).typed], ['person', 'continue-to-planning', undefined]);
    outcome(tree, root, CALL, 'User responded: Split it in two');
    assert.deepEqual([noteIn(dir).answers, noteIn(dir).typed], ['Split it in two', ['decision']]);
    outcome(tree, root, CALL, 'User selected: more-details');
    assert.deepEqual([noteIn(dir).outcome, noteIn(dir).answers], ['person', 'more-details']);

    const form = outcomeRun(root, '2026-11-03-b', { call: FORM });
    outcome(tree, root, FORM, 'User responded: scope=wide, extras=a, note=looks fine, really');
    assert.deepEqual(noteIn(form).answers, { scope: 'wide', extras: 'a', note: 'looks fine, really' });
    assert.deepEqual(noteIn(form).questions, ['scope', 'extras', 'note']);
    assert.equal(noteIn(form).typed, undefined, 'a property with no offered options is never typed');
    outcome(tree, root, FORM, 'User responded: something else');
    assert.equal(noteIn(form).answers, undefined, 'parts that open no key are not recorded');
  });

  test(`${OUTCOME} (${label}): every other result writes none over a person note`, t => {
    const root = outcomeRoot(t);
    const dir = outcomeRun(root, '2026-11-03-a', { call: CALL });
    const results = ['User skipped question', 'User cancelled the request.', 'User accepted but provided no values.', 'Something unknown', ''];
    for (const text of results) {
      fs.writeFileSync(path.join(dir, NOTE_FILE), '{"outcome":"person"}\n');
      outcome(tree, root, CALL, text);
      assert.equal(noteIn(dir).outcome, 'none', text);
    }
    fs.writeFileSync(path.join(dir, NOTE_FILE), '{"outcome":"person"}\n');
    outcome(tree, root, CALL, 'User responded: continue-to-planning', { tool_result: { result_type: 'failure', text_result_for_llm: 'User responded: continue-to-planning' } });
    assert.equal(noteIn(dir).outcome, 'none', 'a result type other than success');
    fs.writeFileSync(path.join(dir, NOTE_FILE), '{"outcome":"person"}\n');
    hook(tree, 'record-question-outcome.mjs', { hook_event_name: 'PostToolUseFailure', tool_name: 'ask_user', tool_input: CALL, cwd: root, error: 'boom' });
    assert.equal(noteIn(dir).outcome, 'none', 'a failure event with an error and no result');
  });

  test(`${OUTCOME} (${label}): another tool's failed call after a person's two answers leaves their note; a failed question still writes none`, t => {
    // The payloads Copilot sent: one question call asking two questions, answered in
    // the person's own words, then a failed patch the host ran this hook for too.
    const root = outcomeRoot(t);
    const dir = outcomeRun(root, '2026-11-03-a', { call: BATCHED });
    const answered = hook(tree, 'record-question-outcome.mjs', {
      sessionId: 's1', cwd: root, toolCallId: 'call_1', toolName: 'ask_user', toolArgs: BATCHED,
      toolResult: { resultType: 'success', textResultForLlm: BATCHED_ANSWER },
    });
    assert.equal(answered.code, 0);
    const person = noteIn(dir);
    assert.equal(person.outcome, 'person');
    assert.deepEqual(person.questions, ['choice-which-columns-should-the-fd6120c6', 'empty-queue-export']);
    assert.deepEqual(person.typed, ['choice-which-columns-should-the-fd6120c6', 'empty-queue-export']);
    for (const failed of [
      { toolName: 'apply_patch', toolArgs: '*** Begin Patch\n*** Update File: analysis/gap-analysis.md\n@@\n-- Your choice: Which columns?\n*** End Patch\n', error: 'Failed to find expected lines' },
      { toolName: 'apply_patch', toolArgs: '*** Begin Patch\n*** Delete File: .state-patch.json\n*** End Patch\n', error: 'File to delete does not exist' },
      { tool_name: 'bash', tool_input: { command: 'ls' }, hook_event_name: 'PostToolUse', tool_result: { result_type: 'success', text_result_for_llm: 'a.md' } },
    ]) {
      const other = hook(tree, 'record-question-outcome.mjs', { sessionId: 's1', cwd: root, toolCallId: 'custom_call_2', ...failed });
      assert.deepEqual([other.code, other.stdout], [0, '']);
      assert.deepEqual(noteIn(dir), person, JSON.stringify(failed).slice(0, 60));
    }
    hook(tree, 'record-question-outcome.mjs', { hook_event_name: 'PostToolUseFailure', tool_name: 'ask_user', tool_input: BATCHED, cwd: root, error: 'boom' });
    assert.equal(noteIn(dir).outcome, 'none', 'a failed question call is still nobody\'s answer');
    outcome(tree, root, BATCHED, 'The user is not available to respond and will review your work later. Work autonomously.');
    assert.equal(noteIn(dir).outcome, 'host', 'the host answering is still recorded as the host');
  });

  test(`${OUTCOME} (${label}): an empty answer is never a person's; a property left empty is not answered, and listed as empty alone`, t => {
    const root = outcomeRoot(t);
    const dir = outcomeRun(root, '2026-11-03-a', { call: CALL });
    for (const text of ['User responded: ', 'User responded:', 'User selected:   ']) {
      fs.writeFileSync(path.join(dir, NOTE_FILE), '{"outcome":"person"}\n');
      outcome(tree, root, CALL, text);
      assert.deepEqual([noteIn(dir).outcome, noteIn(dir).answers, noteIn(dir).typed], ['none', undefined, undefined], JSON.stringify(text));
    }
    const form = outcomeRun(root, '2026-11-03-b', { call: FORM });
    outcome(tree, root, FORM, 'User responded: scope=wide, extras=, note= ');
    assert.deepEqual([noteIn(form).outcome, noteIn(form).answers, noteIn(form).questions], ['person', { scope: 'wide' }, ['scope']]);
    assert.deepEqual(noteIn(form).empty, ['extras', 'note']);
    outcome(tree, root, FORM, 'User responded: scope=wide, extras=a, note=fine');
    assert.equal(noteIn(form).empty, undefined);
    outcome(tree, root, FORM, 'User responded: scope=, extras=, note=');
    assert.deepEqual([noteIn(form).outcome, noteIn(form).answers], ['none', undefined]);
  });

  test(`${OUTCOME} (${label}): a session started in a subfolder of the project finds its runs from the project root`, t => {
    const root = outcomeRoot(t);
    const dir = outcomeRun(root, '2026-11-03-a', { call: CALL });
    const sub = path.join(root, 'src', 'deep');
    fs.mkdirSync(sub, { recursive: true });
    outcome(tree, sub, CALL, 'The user is not available to respond');
    assert.equal(noteIn(dir).outcome, 'host');
    assert.equal(fs.existsSync(path.join(sub, '.maister')), false, 'nothing is written in the subfolder');
  });

  test(`${OUTCOME} (${label}): set-aside folders are never tied, a free-form call ties to the fresh active run only`, t => {
    const root = outcomeRoot(t);
    const aside = outcomeRun(root, '2026-11-03-a.moved-1', { call: CALL });
    const failed = outcomeRun(root, '2026-11-03-a.failed-2', { call: CALL });
    const stale = outcomeRun(root, '2026-11-02-old', { stateAgeMs: 3_600_000 });
    const fresh = outcomeRun(root, '2026-11-03-new');
    outcome(tree, root, { message: 'Free text?' }, 'User responded: yes');
    assert.equal(noteIn(aside), null);
    assert.equal(noteIn(failed), null);
    assert.equal(noteIn(stale), null);
    assert.deepEqual([noteIn(fresh).outcome, noteIn(fresh).questions, noteIn(fresh).answers], ['person', [], undefined]);
  });

  test(`${OUTCOME} (${label}): an untied result replaces an older active run's person note and leaves other runs alone`, t => {
    const root = outcomeRoot(t);
    const older = outcomeRun(root, '2026-11-01-older', { note: 'person', stateAgeMs: 3_600_000 });
    const plain = outcomeRun(root, '2026-11-01-plain', { stateAgeMs: 3_600_000 });
    const fresh = outcomeRun(root, '2026-11-03-new');
    outcome(tree, root, { message: 'Free text?' }, 'The user is not available to respond');
    assert.equal(noteIn(fresh).outcome, 'host');
    assert.equal(noteIn(older).outcome, 'host');
    assert.equal(noteIn(plain), null);
  });

  test(`${OUTCOME} (${label}): an agent's call, no tie and unreadable input write nothing and print nothing`, t => {
    const root = outcomeRoot(t);
    const dir = outcomeRun(root, '2026-11-03-a', { call: CALL });
    const agent = outcome(tree, root, CALL, 'User responded: x', { agent_type: 'maister:spec-auditor' });
    assert.deepEqual([agent.code, agent.stdout, noteIn(dir)], [0, '', null]);
    const empty = outcomeRoot(t);
    const none = outcome(tree, empty, CALL, 'User responded: x');
    assert.deepEqual([none.code, none.stdout, fs.existsSync(path.join(empty, '.maister'))], [0, '', false]);
    const quiet = outcomeRun(outcomeRoot(t), '2026-11-03-b', { active: false });
    assert.equal(noteIn(quiet), null);
    const broken = hook(tree, 'record-question-outcome.mjs', 'not json');
    assert.deepEqual([broken.code, broken.stdout], [0, '']);
  });
}

test(`${OUTCOME}: registered on ask_user for both events in the variant only, with one HOOK_SHAPE line`, () => {
  const registry = JSON.parse(fs.readFileSync(path.join(VARIANT, 'hooks.json'), 'utf8'));
  for (const event of ['PostToolUse', 'PostToolUseFailure']) {
    const [group] = registry.hooks[event];
    assert.equal(group.matcher, 'ask_user');
    assert.deepEqual([group.hooks[0].exec, group.hooks[0].args, group.hooks[0].timeout], ['node', ['${CLAUDE_PLUGIN_ROOT}/hooks/record-question-outcome.mjs'], 5]);
  }
  assert.doesNotMatch(fs.readFileSync(path.join(SOURCE, 'hooks.json'), 'utf8'), /record-question-outcome/);
  for (const dir of [SOURCE, VARIANT]) {
    assert.equal(fs.readFileSync(path.join(dir, 'record-question-outcome.mjs'), 'utf8').match(/^const HOOK_SHAPE = /gm).length, 1);
  }
});

test('display module: every verb it collapses by name is an engine verb no display file shows', () => {
  // The module keeps by name the verbs that leave no display file to prove them by.
  const module = fs.readFileSync(path.join(SOURCE, 'display.mjs'), 'utf8');
  const block = module.match(/const BY_NAME = \{([\s\S]*?)\n\};/);
  assert.ok(block, 'display.mjs declares BY_NAME');
  const named = [...block[1].matchAll(/^\s*'?([a-z][a-z-]*)'?:/gm)].map(match => match[1]);
  assert.ok(named.length >= 10, named.join(', '));
  const engine = fs.readFileSync(path.join(ROOT, 'plugins/maister/skills/workflow-engine/scripts/workflow.mjs'), 'utf8');
  const table = engine.slice(engine.indexOf('const VERBS = {'), engine.indexOf('\n};', engine.indexOf('const VERBS = {')));
  const verbs = new Set([...table.matchAll(/^\s*'?([a-z][a-z-]*)'?: \{ module:/gm)].map(match => match[1]));
  for (const verb of named) assert.ok(verbs.has(verb), `${verb} is a verb of workflow.mjs`);
  for (const writer of ['write-state', 'node-brief', 'gate-brief', 'gate-request', 'area-brief', 'resume-check']) {
    assert.ok(!named.includes(writer), `${writer} is proved by the files, never collapsed by name`);
  }
  // Neither moves a display file: a close only judges the state, a findings brief prints a set.
  for (const verb of ['run-complete', 'finding-brief']) assert.ok(named.includes(verb), `${verb} collapses by name`);
});
