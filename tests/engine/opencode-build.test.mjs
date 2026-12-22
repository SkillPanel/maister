import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { ROOT, bashPath, opencodeRoot } from '../helpers.mjs';

// The opencode build, run the way make and CI run it: bash with the script's
// path, its findings on stderr. A refusal that needs a changed source tree runs
// in a scratch root holding copies of the build, the shared helpers, the
// interface generator and the plugin, so the guards are never exercised
// against this repository.

const BUILD_TIMEOUT_MS = 300_000;
const HOOKS = ['block-destructive-commands', 'hand-over-question', 'record-question-outcome', 'skill-invocation-reminder'];

/** A path with forward slashes, the form Git Bash takes on Windows too. */
const slash = file => file.split(path.sep).join('/');

/** Run `<root>/platforms/opencode/build.sh` with `args`. */
function build(args, root = ROOT) {
  const script = slash(path.join(root, 'platforms/opencode/build.sh'));
  const result = spawnSync(bashPath(), [script, ...args], { encoding: 'utf8', timeout: BUILD_TIMEOUT_MS, killSignal: 'SIGKILL' });
  if (result.error) throw result.error;
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** A fresh folder under the OS temp directory, removed when the test ends. */
function tempDir(t, prefix = 'maister-opencode-build-') {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A scratch root holding copies of the build, its helpers, the interface generator and the plugin. */
function scratchRoot(t) {
  const root = tempDir(t, 'maister-opencode-root-');
  fs.cpSync(path.join(ROOT, 'platforms/opencode'), path.join(root, 'platforms/opencode'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'platforms/lib.sh'), path.join(root, 'platforms/lib.sh'));
  fs.cpSync(path.join(ROOT, 'tools/interface.mjs'), path.join(root, 'tools/interface.mjs'));
  fs.cpSync(path.join(ROOT, 'plugins/maister'), path.join(root, 'plugins/maister'), { recursive: true });
  return root;
}

/** Rewrite `file` under the scratch root's plugin with `change`. */
function edit(root, file, change) {
  const full = path.join(root, 'plugins/maister', file);
  fs.writeFileSync(full, change(fs.readFileSync(full, 'utf8')));
}

const read = (root, file) => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');

test('the opencode tree holds a package.json named maister at the source version, an ES module naming plugin.mjs', () => {
  const tree = opencodeRoot();
  const source = JSON.parse(read(ROOT, 'plugins/maister/.claude-plugin/plugin.json'));
  const pkg = JSON.parse(read(tree, 'package.json'));
  assert.equal(pkg.name, 'maister');
  assert.equal(pkg.version, source.version);
  assert.equal(pkg.type, 'module');
  assert.match(pkg.main, /plugin\.mjs$/);
  assert.match(String(pkg.exports), /plugin\.mjs/);
});

test('the opencode tree keeps .claude-plugin/plugin.json, its description naming opencode and no types key', () => {
  const tree = opencodeRoot();
  const manifest = JSON.parse(read(tree, '.claude-plugin/plugin.json'));
  const source = JSON.parse(read(ROOT, 'plugins/maister/.claude-plugin/plugin.json'));
  assert.equal(manifest.name, 'maister');
  assert.equal(manifest.version, source.version);
  assert.match(manifest.description, /for opencode$/);
  assert.equal(Object.hasOwn(manifest, 'types'), false);
});

test('what opencode cannot run is absent: the types, the tsconfig and three hooks with the hooks file', () => {
  const tree = opencodeRoot();
  for (const gone of ['types', 'tsconfig.json', 'hooks/display.mjs', 'hooks/post-compact-reminder.mjs', 'hooks/edition-check.mjs', 'hooks/hooks.json', '.claude-plugin/types']) {
    assert.equal(fs.existsSync(path.join(tree, gone)), false, `${gone} is not in the opencode tree`);
  }
  for (const kept of HOOKS) assert.equal(fs.existsSync(path.join(tree, `hooks/${kept}.mjs`)), true, `${kept} stays`);
  assert.equal(fs.existsSync(path.join(tree, 'README.md')), true);
});

test('the host stamp and each hook shape read opencode, and the source stays Claude Code\'s', () => {
  const tree = opencodeRoot();
  assert.match(read(tree, 'lib/host.mjs'), /^export const SHIPPED_HOST = 'opencode';$/m);
  assert.match(read(ROOT, 'plugins/maister/lib/host.mjs'), /^export const SHIPPED_HOST = 'claude';$/m);
  for (const hook of HOOKS) {
    assert.match(read(tree, `hooks/${hook}.mjs`), /^const HOOK_SHAPE = 'opencode';$/m, hook);
    assert.match(read(ROOT, `plugins/maister/hooks/${hook}.mjs`), /^const HOOK_SHAPE = 'claude';$/m, hook);
  }
});

test('a missing stamp line or hook shape line stops the build with a message', t => {
  const root = scratchRoot(t);
  const out = () => slash(path.join(tempDir(t), 'opencode'));
  edit(root, 'lib/host.mjs', text => text.replace("SHIPPED_HOST = 'claude';", 'SHIPPED_HOST = "claude";'));
  const stamp = build(['--out', out()], root);
  assert.equal(stamp.code, 1, stamp.stderr);
  assert.match(stamp.stderr, /^build: .*lib\/host\.mjs names no SHIPPED_HOST line; the engine would take this build for Claude Code's$/m);

  edit(root, 'lib/host.mjs', text => text.replace('SHIPPED_HOST = "claude";', "SHIPPED_HOST = 'claude';"));
  edit(root, 'hooks/hand-over-question.mjs', text => text.replace("const HOOK_SHAPE = 'claude';", 'const HOOK_SHAPE = "claude";'));
  const shape = build(['--out', out()], root);
  assert.equal(shape.code, 1, shape.stderr);
  assert.match(shape.stderr, /^build: hooks\/hand-over-question\.mjs names no HOOK_SHAPE line; opencode would read its payload as Claude Code's$/m);
});

test('an output folder that is another variant\'s build is refused and left in place, and an unknown argument is refused', t => {
  const dir = tempDir(t);
  fs.mkdirSync(path.join(dir, '.codex-plugin'));
  fs.writeFileSync(path.join(dir, '.codex-plugin/plugin.json'), '{"name": "maister"}\n');
  const other = build(['--out', slash(dir)]);
  assert.equal(other.code, 2, other.stderr);
  assert.match(other.stderr, /^build: .* is not empty and holds no package\.json; refusing to replace a folder that is not a build$/m);
  assert.equal(fs.existsSync(path.join(dir, '.codex-plugin/plugin.json')), true);
  const unknown = build(['--out', slash(path.join(dir, 'x')), '--outt', 'x']);
  assert.equal(unknown.code, 2, unknown.stderr);
  assert.ok(unknown.stderr.includes('usage: build.sh [--out DIR] [--baseline FILE] [--require-baseline]'), unknown.stderr);
});

test('every file a build message names is spelled with forward slashes, on Windows too', () => {
  // path.relative gives backslashes on Windows only, so the spelling is held in the source:
  // each one the build prints goes through .split(path.sep).join('/').
  for (const script of ['platforms/opencode/build.sh', 'platforms/lib.sh']) {
    fs.readFileSync(path.join(ROOT, script), 'utf8').split('\n').forEach((line, index) => {
      for (const found of line.matchAll(/path\.relative\([^()]*\)/g)) {
        assert.ok(line.slice(found.index + found[0].length).startsWith(".split(path.sep).join('/')"), `${script}:${index + 1} prints ${found[0]} with the host's separator`);
      }
    });
  }
  // Every other value a node block prints that is not plain text is a path, and
  // run with Windows' path module and a backslashed path it prints none.
  const PLAIN = new Set(['name', 'what', 'message', 'error.message', 'from', 'index + 1', 'manifest.name', 'manifest.version']);
  const windows = new Proxy({}, {
    has: () => true,
    get: (target, key) => (key === Symbol.unscopables ? undefined : key === 'path' ? path.win32 : /^(out|dir)$/.test(key) ? 'C:\\work\\opencode' : 'C:\\work\\opencode\\commands\\work.md'),
  });
  let checked = 0;
  for (const script of ['platforms/opencode/build.sh', 'platforms/lib.sh']) {
    fs.readFileSync(path.join(ROOT, script), 'utf8').split('\n').forEach((line, index) => {
      if (!/process\.(?:stderr|stdout)\.write\(|\bfail\(/.test(line)) return;
      for (const [, expression] of line.matchAll(/\$\{([^{}]*(?:\([^()]*\)[^{}]*)*)\}/g)) {
        if (PLAIN.has(expression)) continue;
        assert.match(expression, /\.split\(path\.sep\)\.join\('\/'\)$/, `${script}:${index + 1} prints \${${expression}} unsplit`);
        // eslint-disable-next-line no-new-func
        const printed = new Function('scope', `with (scope) { return (${expression}); }`)(windows);
        assert.ok(!printed.includes('\\'), `${script}:${index + 1}: ${expression} prints ${printed} under Windows`);
        checked += 1;
      }
    });
  }
  assert.ok(checked > 0, 'the build prints at least one path from node');
});

/**
 * Bash run with a grep that reads as Git for Windows' grep does: in text mode,
 * where a carriage return never reaches the pattern, so a search for one finds
 * nothing. Everything else goes to the real grep. A function, exported, so the
 * build's own bash takes it too, on every platform.
 */
function textModeBash(script, args) {
  const shim = 'grep() { local a; for a in "$@"; do [ "$a" = $\'\\r\' ] && return 1; done; command grep "$@"; }; export -f grep; ';
  const result = spawnSync(bashPath(), ['-c', `${shim}${script}`, 'bash', ...args], { encoding: 'utf8', timeout: BUILD_TIMEOUT_MS, killSignal: 'SIGKILL' });
  if (result.error) throw result.error;
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

const crlf = text => text.replace(/\r?\n/g, '\r\n');

test('a CRLF checkout builds with LF endings and its rewrites applied, a command\'s two-line rule included, though grep cannot see a carriage return', t => {
  // A Windows checkout gives every markdown file CRLF, and Git for Windows' grep
  // reads in text mode; the command files pass through no sed or awk before the
  // prose rewrites, so only the build's own strip can make them LF.
  const root = scratchRoot(t);
  for (const file of ['commands/work.md', 'skills/quick-dev/SKILL.md', 'agents/gap-analyzer.md']) edit(root, file, crlf);
  const out = path.join(tempDir(t), 'opencode');
  const result = textModeBash('"$BASH" "$1" --out "$2"', [slash(path.join(root, 'platforms/opencode/build.sh')), slash(out)]);
  assert.equal(result.code, 0, result.stderr);
  for (const file of ['commands/work.md', 'skills/quick-dev/SKILL.md', 'agents/gap-analyzer.md']) {
    assert.equal(fs.readFileSync(path.join(out, file), 'utf8').includes('\r'), false, `${file} holds a carriage return`);
  }
  assert.match(fs.readFileSync(path.join(out, 'commands/work.md'), 'utf8'), /^Load the skill with the skill tool and follow it, with:\n {2}skill: "\[orchestrator-name\]"$/m);
});

test('strip_crlf takes every carriage return out of each markdown file under a folder and leaves every other file as it is', t => {
  const dir = path.join(tempDir(t), 'a folder');
  const files = {
    'top.md': 'one\r\ntwo\r\n',
    'commands/deep/nested.md': '---\r\nname: x\r\n---\r\nbody\r\n',
    'lone.md': 'a\rb\n',
    'plain.md': 'already\nlf\n',
    'notes.txt': 'kept\r\n',
  };
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  }
  const plain = path.join(dir, 'plain.md');
  const stamp = new Date('2026-01-01T00:00:00Z');
  fs.utimesSync(plain, stamp, stamp);
  const result = textModeBash('. "$1"; strip_crlf "$2"', [slash(path.join(ROOT, 'platforms/lib.sh')), slash(dir)]);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(fs.readFileSync(path.join(dir, 'top.md'), 'utf8'), 'one\ntwo\n');
  assert.equal(fs.readFileSync(path.join(dir, 'commands/deep/nested.md'), 'utf8'), '---\nname: x\n---\nbody\n');
  assert.equal(fs.readFileSync(path.join(dir, 'lone.md'), 'utf8'), 'ab\n');
  assert.equal(fs.readFileSync(plain, 'utf8'), 'already\nlf\n');
  assert.equal(fs.statSync(plain).mtimeMs, stamp.getTime(), 'a file with no carriage return is not written');
  assert.equal(fs.readFileSync(path.join(dir, 'notes.txt'), 'utf8'), 'kept\r\n');
});

// ---------------------------------------------------------------------------
// the prose rewrites and the opencode passages
// ---------------------------------------------------------------------------

function* markdown(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* markdown(file);
    else if (entry.name.endsWith('.md')) yield file;
  }
}

/** Every markdown file of a tree's skills, agents and commands. */
const prose = tree => ['skills', 'agents', 'commands'].flatMap(dir => [...markdown(path.join(tree, dir))]);
const squash = text => text.replace(/\s+/g, ' ');

test('a Skill-tool invocation becomes loading the skill by its id with the skill tool, and no Skill tool or <command-name> is left', () => {
  const tree = opencodeRoot();
  assert.ok(squash(read(tree, 'skills/research/SKILL.md')).includes('Load the skill `workflow-engine` with the skill tool and follow it, naming the workflow `builtin:research`'));
  assert.ok(squash(read(tree, 'commands/work.md')).includes('load the skill `run` with the skill tool, with the task path as `args`'));
  assert.ok(squash(read(tree, 'commands/work.md')).includes('Where a step below names another skill, load it with the skill tool and follow it.'));
  assert.ok(read(tree, 'commands/work.md').includes('  skill: "[orchestrator-name]"'));
  for (const file of prose(tree)) {
    const text = read(file, '');
    for (const gone of [/Skill\s+tool/, /<command-name>/]) assert.doesNotMatch(text, gone, path.relative(tree, file));
  }
});

test('a maister:<name> naming a skill becomes its id, while a /maister: command and a frontmatter name keep the prefix', () => {
  const tree = opencodeRoot();
  const skills = fs.readdirSync(path.join(tree, 'skills'));
  const named = new RegExp(`(?<![/\\w-])maister:(?:${skills.join('|')})(?![\\w-])`);
  for (const file of prose(tree)) {
    const lines = read(file, '').split('\n');
    lines.forEach((line, index) => {
      if (/^name: maister:/.test(line)) return;
      assert.doesNotMatch(line, named, `${path.relative(tree, file)}:${index + 1}`);
    });
  }
  assert.match(read(tree, 'skills/research/SKILL.md'), /^name: maister:research$/m);
  assert.match(read(tree, 'skills/quick-dev/SKILL.md'), /\/maister:init/);
  assert.ok(read(tree, 'commands/work.md').includes('skill: "development"'));
  // An agent keeps its prefix: the engine names agents that way.
  assert.ok(read(tree, 'skills/init/SKILL.md').includes('--agent=maister:project-analyzer'));
});

test('a Task-tool block becomes one subagent call by path, Explore becomes the explore agent, and no Task tool, subagent_type or run_in_background is left', () => {
  const tree = opencodeRoot();
  const block = read(tree, 'commands/reviews-spec.md');
  assert.ok(block.includes('Call the `subagent` tool with agent `general` and the `model` that `dispatch-model --host=opencode` printed, left off when it prints none; then end the turn: the reply arrives as a later message:'));
  assert.match(block, /^ {2}agent: "general"\n {2}description: "Spec conformance review"\n {2}prompt: \|\n {4}Read the agent definition at <plugin root>\/agents\/spec-conformance-review\.md and act as that agent\.\n {4}Review without a brief\./m);
  assert.match(read(tree, 'commands/reviews-spec-audit.md'), /^- agent: "general"\n- description: "Specification audit"\n- prompt: \|\n {4}Read the agent definition at <plugin root>\/agents\/spec-auditor\.md and act as that agent\./m);
  assert.ok(squash(read(tree, 'skills/implementation-plan-executor/SKILL.md')).includes('the `subagent` tool with agent `general`, `description: Run the implementation waves` and a `prompt` that opens `Read the agent definition at <plugin root>/agents/implementation-runner.md and act as that agent.` before the prompt;'));
  assert.ok(squash(read(tree, 'skills/implementation-plan-executor/SKILL.md')).includes('**No background field**: the `subagent` tool takes none. Its reply arrives as a later message'));
  assert.ok(squash(read(tree, 'skills/codebase-analyzer/SKILL.md')).includes('Use the `subagent` tool with agent `explore` and the prompt alone (the built-in explore agent has no definition) — one call per selected role'));
  assert.ok(squash(read(tree, 'skills/workflow-engine/references/writing-state.md')).includes('Dispatch each one through the `subagent` tool as the brief\'s `delegates:` line says'));
  for (const file of prose(tree)) {
    const text = read(file, '');
    for (const gone of [/Task\s+[Tt]ool/, /subagent_type/, /run_in_background/, /spawn_agent/]) assert.doesNotMatch(text, gone, path.relative(tree, file));
  }
});

test('an agent\'s skill preload becomes a line telling it to load the skill first, and a preload naming no skill of the build stops it', t => {
  const operator = read(opencodeRoot(), 'agents/docs-operator.md');
  assert.doesNotMatch(operator.split('\n---\n')[0], /^skills:/m);
  assert.ok(operator.includes('**Load the skill you work from first.** On this host an agent preloads no skill: before anything else, load the skill `docs-manager` with the skill tool and follow it.'));

  const root = scratchRoot(t);
  edit(root, 'agents/docs-operator.md', text => text.replace(/^(skills:\r?\n\s+- )docs-manager$/m, '$1ghost-skill'));
  const refused = build(['--out', slash(path.join(tempDir(t), 'opencode'))], root);
  assert.equal(refused.code, 1, refused.stderr);
  assert.match(refused.stderr, /^build: .*agents\/docs-operator\.md preloads the skill ghost-skill, which the build does not hold$/m);
});

test('AskUserQuestion becomes the question tool, with the question rule after the frontmatter of each file that asks its own, a form mapped to the call\'s questions', () => {
  const tree = opencodeRoot();
  for (const file of prose(tree)) assert.doesNotMatch(read(file, ''), /AskUserQuestion|request_user_input/, path.relative(tree, file));
  const RULE = /^---\n[\s\S]*?\n---\n\n\*\*Questions on this host\.\*\* opencode's `question` tool takes `\{questions: \[\{header, question, options: \[\{label, description\}\], multiple\}\]\}`/;
  for (const skill of ['init', 'standards-update', 'quick-design']) {
    const text = read(tree, `skills/${skill}/SKILL.md`);
    assert.match(text, RULE, `${skill} carries the rule after its frontmatter`);
    for (const words of ['A dismissed question or an empty answer is no answer', 'its properties are the call\'s questions, in order', 'each `oneOf` or `anyOf` entry an option, its title the label', 'an `array` property a question with `multiple: true`', 'a free-text property asked as typed text after the call']) {
      assert.ok(squash(text).includes(words), `${skill}: ${words}`);
    }
  }
  for (const skill of ['workflow-engine', 'development', 'research']) {
    assert.doesNotMatch(read(tree, `skills/${skill}/SKILL.md`), /Questions on this host/, `${skill} names the tool in the gate rule alone`);
  }
  assert.match(read(tree, 'skills/development/SKILL.md'), /invoking the `question` tool at a gate/);
  assert.ok(squash(read(tree, 'skills/init/SKILL.md')).includes('One `question` tool call whose question lists'));
});

test('the reminder names the skill tool, the question tool and the subagent tool, drops the permission modes and keeps the plugin root', () => {
  const tree = opencodeRoot();
  const text = read(tree, 'hooks/skill-invocation-reminder.mjs');
  assert.ok(text.includes("When any /maister:* command appears in the user's prompt, you MUST load its skill with the skill tool as your FIRST action"));
  assert.ok(text.includes('you MUST invoke the `question` tool at every'));
  assert.ok(text.includes('regardless of permission mode, session-reminders'));
  assert.ok(text.includes('dispatch it through the `subagent` tool, on the model the engine prints for it.'));
  assert.ok(text.includes('MAISTER PLUGIN ROOT: The maister plugin is installed at'));
  for (const gone of ['AskUserQuestion', 'Skill tool', 'Task tool', 'acceptEdits', 'model and effort']) assert.ok(!text.includes(gone), gone);
  assert.ok(read(ROOT, 'plugins/maister/hooks/skill-invocation-reminder.mjs').includes('via the Skill tool'), 'the source keeps Claude Code\'s text');
});

test('an opencode passage is kept only in the opencode tree', () => {
  const tree = opencodeRoot();
  const gates = read(tree, 'skills/workflow-engine/references/gates.md');
  assert.ok(squash(gates).includes('pass it to the `question` tool whole, as printed, never rebuilt'), 'the opencode passage');
  assert.ok(!gates.includes('request_user_input'), 'not Codex\'s');
  assert.ok(!squash(gates).includes('its `requestedSchema` with `type` and `required` included'), 'nor Copilot\'s');
  assert.ok(squash(read(tree, 'skills/init/SKILL.md')).includes('opencode\'s `question` tool is always on'));
  for (const file of prose(tree)) {
    assert.doesNotMatch(read(file, ''), /^\s*<!--\s*\/?(?:claude-code|copilot|codex|opencode|rich-picker|plain-picker)(?:\s|-->|$)/m, path.relative(tree, file));
  }
  // The source holds one opencode passage after each Codex one, right after it
  // or after the Antigravity CLI passage that follows it.
  for (const file of prose(path.join(ROOT, 'plugins/maister'))) {
    const lines = read(file, '').split('\n');
    const closeAfter = from => lines.findIndex((each, at) => at > from && /^\s*-->\s*$/.test(each));
    lines.forEach((line, index) => {
      if (!/^\s*<!-- codex\s*$/.test(line)) return;
      let close = closeAfter(index);
      if (/^\s*<!-- agy\s*$/.test(lines[close + 1] ?? '')) close = closeAfter(close + 1);
      assert.match(lines[close + 1] ?? '', /^\s*<!-- opencode\s*$/, `${path.relative(ROOT, file)}:${index + 1}`);
    });
  }
});

test('each prose rewrite stops the build when its source text is missing, and a leftover Claude Code tool stops it too', t => {
  const root = scratchRoot(t);
  const out = () => slash(path.join(tempDir(t), 'opencode'));
  edit(root, 'skills/workflow-engine/references/grammar.md', text => text.replace("A skill, through the host's Skill tool", 'A skill, through the host\'s skill loader'));
  const scheme = build(['--out', out()], root);
  assert.equal(scheme.code, 1, scheme.stderr);
  assert.match(scheme.stderr, /^build: the rewrite of the skill scheme found no text to rewrite; the source changed under it$/m);

  edit(root, 'skills/workflow-engine/references/grammar.md', text => text.replace("A skill, through the host's skill loader", 'A skill, through the host\'s Skill tool'));
  edit(root, 'skills/quick-dev/SKILL.md', text => `${text}\nAsk the Skill tool nicely.\n`);
  const leftover = build(['--out', out()], root);
  assert.equal(leftover.code, 1, leftover.stderr);
  assert.match(leftover.stderr, /^build: skills\/quick-dev\/SKILL\.md still names the Skill tool, which opencode has none of$/m);

  edit(root, 'skills/quick-dev/SKILL.md', text => text.replace('\nAsk the Skill tool nicely.\n', ''));
  edit(root, 'hooks/skill-invocation-reminder.mjs', text => text.replace(' (auto / acceptEdits / bypassPermissions)', ''));
  const reminder = build(['--out', out()], root);
  assert.equal(reminder.code, 1, reminder.stderr);
  assert.match(reminder.stderr, /^build: the reminder does not hold "[^"]*acceptEdits[^"]*" once; the source changed under the rewrite$/m);

  // Every file a message names goes through the forward-slash spelling (the scan above covers the script).
  for (const message of [scheme.stderr, leftover.stderr, reminder.stderr]) assert.doesNotMatch(message, /\\/);
});

// The opencode variant lint, run on the shared build and on scratch copies of it.

const LINT = path.join(ROOT, 'tests/opencode-variant-lint.mjs');

/** Run the lint on `variant`; its FAIL lines come back with the exit code. */
function lint(variant) {
  const result = spawnSync(process.execPath, [LINT, `--variant=${slash(variant)}`], { encoding: 'utf8', timeout: BUILD_TIMEOUT_MS });
  if (result.error) throw result.error;
  return { code: result.status, lines: result.stdout.split('\n').filter(Boolean), stderr: result.stderr };
}

/** A copy of the shared opencode build that a test may change. */
function treeCopy(t) {
  const copy = path.join(tempDir(t, 'maister-opencode-tree-'), 'opencode');
  fs.cpSync(opencodeRoot(), copy, { recursive: true });
  return copy;
}

const append = (tree, file, text) => fs.appendFileSync(path.join(tree, file), text);

test('the opencode variant lint passes on a fresh opencode build', () => {
  const result = lint(opencodeRoot());
  assert.deepEqual(result.lines, []);
  assert.equal(result.code, 0, result.stderr);
});

test('the opencode variant lint fails on a tree carrying spawn_agent', t => {
  const tree = treeCopy(t);
  append(tree, 'skills/quick-dev/SKILL.md', '\nDispatch it with one `spawn_agent` call.\n');
  const result = lint(tree);
  assert.equal(result.code, 1);
  assert.ok(result.lines.some(line => /skills\/quick-dev\/SKILL\.md:\d+: names `spawn_agent`/.test(line)), result.lines.join('\n'));
});

test('the opencode variant lint accepts /maister:development in text and refuses a bare maister:research outside a name line', t => {
  const tree = treeCopy(t);
  append(tree, 'skills/quick-dev/SKILL.md', '\nStart it with /maister:development when the task grows.\n');
  assert.deepEqual(lint(tree).lines, []);
  append(tree, 'skills/quick-dev/SKILL.md', '\nLoad maister:research for that.\n');
  const result = lint(tree);
  assert.equal(result.code, 1);
  assert.equal(result.lines.length, 1, result.lines.join('\n'));
  assert.match(result.lines[0], /skills\/quick-dev\/SKILL\.md:\d+: `maister:research` is a prefixed skill name/);
});

test('the hook-runtime check refuses a plugin.mjs with shell: true, and does not trip on execute', t => {
  const tree = treeCopy(t);
  assert.deepEqual(lint(tree).lines, [], 'the shipped module has `execute` and passes');
  append(tree, 'plugin.mjs', "\nspawn('node', ['x.mjs'], { shell: true });\n");
  const result = lint(tree);
  assert.equal(result.code, 1);
  assert.ok(result.lines.some(line => /plugin\.mjs:\d+: plugin\.mjs starts a process with `shell: true`/.test(line)), result.lines.join('\n'));
  const hooks = treeCopy(t);
  append(hooks, 'hooks/hand-over-question.mjs', "\nimport { exec } from 'node:child_process';\n");
  assert.ok(lint(hooks).lines.some(line => /hand-over-question\.mjs: a hook starts a process/.test(line)));
});

// The documentation: the install lines match the publish path, and every host
// list the README and CLAUDE.md carry names opencode.

const readDoc = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('docs/opencode.md names the stable and beta install lines and the 2.4.4 floor', () => {
  const page = readDoc('docs/opencode.md');
  for (const channel of ['stable', 'beta']) {
    assert.ok(page.includes(`opencode plugin add 'github:SkillPanel/maister#dist/${channel}::path:opencode'`), `the ${channel} install line`);
  }
  assert.match(page, /opencode 2\.4\.4 or newer/);
  assert.match(readDoc('README.md'), /opencode 2\.4\.4 or newer/);
});

test('the host lists in README.md and CLAUDE.md name opencode', () => {
  const readme = readDoc('README.md');
  assert.match(readme, /^\*\*Structured, standards-aware development workflows for .*opencode\*\*$/m);
  assert.match(readme, /^## Claude Code, GitHub Copilot CLI, Codex, the Antigravity CLI and opencode$/m);
  assert.match(readme, /^\| \| Claude Code \| GitHub Copilot CLI \| Codex \| Antigravity CLI \| opencode \|$/m);
  assert.match(readme, /<summary><b>On opencode<\/b><\/summary>/);
  assert.match(readme, /\(docs\/opencode\.md\)/);
  const claude = readDoc('CLAUDE.md');
  assert.match(claude, /the opencode variant into the ignored `dist\/opencode\/`/);
  assert.match(claude, /^dist\/opencode\/ /m);
  assert.match(claude, /Never commit a Copilot, Codex, Antigravity CLI or opencode build/);
  assert.match(claude, /`make clean` \| Delete all four builds/);
  assert.match(claude, /The opencode build rewrites source too/);
});

test('make builds, validates, tests and cleans the opencode variant beside the other two', () => {
  const makefile = read(ROOT, 'Makefile');
  assert.match(makefile, /^OPENCODE_VARIANT \?= dist\/opencode$/m);
  assert.ok(makefile.includes('bash platforms/opencode/build.sh --out "$(OPENCODE_VARIANT)"'), 'build and validate build it');
  assert.ok(makefile.includes('node tests/opencode-variant-lint.mjs --variant="$(OPENCODE_VARIANT)"'), 'validate lints it');
  assert.ok(makefile.includes('MAISTER_TEST_OPENCODE_VARIANT="$$dir/opencode"'), 'test hands the suites one build');
  assert.match(makefile, /^clean:\n\t[^\n]*"\$\(OPENCODE_VARIANT\)"/m, 'clean removes it');
});

test('CI builds the opencode variant for the tests on Linux and Windows, publishes it and installs it with opencode 2.4.4; the release checks both of its version files', () => {
  const ci = read(ROOT, '.github/workflows/test.yml');
  const release = read(ROOT, '.github/workflows/release.yml');
  assert.ok(ci.includes('bash platforms/opencode/build.sh --out'), 'a job builds it');
  assert.ok(ci.includes('MAISTER_TEST_OPENCODE_VARIANT='), 'the suites are told where it is');
  const windows = ci.slice(ci.indexOf('\n  windows:'), ci.indexOf('\n  windows-shells:'));
  assert.match(windows, /^    runs-on: windows-latest$/m);
  assert.ok(/windows:[\s\S]*MAISTER_TEST_OPENCODE_VARIANT=/.test(windows), 'the Windows job gets it too');
  assert.match(ci, /OPENCODE_VERSION: 2\.4\.4/);
  assert.ok(release.includes('opencode/.claude-plugin/plugin.json opencode/package.json'));
});

test('what the opencode build adds ships no attribution, no issue number and no script path as a user instruction', () => {
  const texts = {
    'docs/opencode.md': read(ROOT, 'docs/opencode.md'),
    'platforms/opencode/build.sh': read(ROOT, 'platforms/opencode/build.sh'),
    'platforms/opencode/plugin.mjs': read(ROOT, 'platforms/opencode/plugin.mjs'),
    'the built plugin.mjs': read(opencodeRoot(), 'plugin.mjs'),
  };
  for (const [name, text] of Object.entries(texts)) {
    assert.doesNotMatch(text, /Co-Authored-By|Claude-Session|Generated with/i, name);
    assert.doesNotMatch(text, /(?:^|[\s(])#\d{2,}\b|issues\/\d+/, `${name} names an issue number`);
  }
  assert.doesNotMatch(texts['docs/opencode.md'], /node [^\n]*workflow\.mjs/, 'the doc never tells a person to run the engine script');
});

test('the mockup drawing agent ships as written, and the studio dispatches it through the subagent tool and waits for every group\'s message', () => {
  const tree = opencodeRoot();
  const drawer = read(tree, 'agents/mockup-screen-drawer.md');
  assert.match(drawer, /^---\nname: mockup-screen-drawer\ndescription: [^\n]+\ncolor: cyan\n---\n/);
  const skill = squash(read(tree, 'skills/mockup-studio/SKILL.md'));
  assert.ok(skill.includes('dispatch one `maister:mockup-screen-drawer` agent per group through the `subagent` tool, with the model and effort `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=maister:mockup-screen-drawer --host=opencode`'));
  assert.ok(skill.includes('A dispatch returns at once and its result arrives as a later message: wait for every group\'s result message, and then run `finish`. The turn goes on until `finish`.'));
  assert.doesNotMatch(skill, /run_in_background|foreground mode|wait for each agent the turn started/);
});
