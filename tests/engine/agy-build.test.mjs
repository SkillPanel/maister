import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { ROOT, agyRoot, agyEngine, bashPath, codexRoot, run, variantRoot } from '../helpers.mjs';

// The Antigravity CLI build, run the way make and CI run it: bash with the
// script's path, its findings on stderr. Each test reads a tree the build
// makes, never a hand-made copy; a refusal that needs a changed source tree
// runs in a scratch root holding copies of the builds, the shared helpers,
// the interface generator and the plugin, so the guards are never exercised
// against this repository.

const BUILD_TIMEOUT_MS = 300_000;
const GRANTED = ['read_file', 'write_file', 'edit_file', 'run_command', 'search_web'];
const RUNNERS = ['implementation-runner', 'verification-runner'];
const WAITING = { 'test-suite-runner': ['manage_task', 'schedule'] };
const SEND_MESSAGE = 'On this host your reply is not passed back: send your final message\'s text to the agent that started you with `send_message`, then end.';
const HOOKS = {
  'maister-session-start': { event: 'SessionStart', matcher: null, script: 'skill-invocation-reminder', timeout: 10 },
  'maister-guard': { event: 'PreToolUse', matcher: 'run_command', script: 'block-destructive-commands', timeout: 30 },
  'maister-question-hand-over': { event: 'PreToolUse', matcher: 'ask_question', script: 'hand-over-question', timeout: 5 },
  'maister-question-outcome': { event: 'PostToolUse', matcher: 'ask_question', script: 'record-question-outcome', timeout: 5 },
};

/** A path with forward slashes, the form Git Bash takes on Windows too. */
const slash = file => file.split(path.sep).join('/');

/** Run `<root>/platforms/agy/build.sh` with `args`. */
function build(args, root = ROOT) {
  const script = slash(path.join(root, 'platforms/agy/build.sh'));
  const result = spawnSync(bashPath(), [script, ...args], { encoding: 'utf8', timeout: BUILD_TIMEOUT_MS, killSignal: 'SIGKILL' });
  if (result.error) throw result.error;
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** A fresh folder under the OS temp directory, removed when the test ends. */
function tempDir(t, prefix = 'maister-agy-build-') {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A scratch root holding copies of the builds, the shared helpers, the interface generator and the plugin. */
function scratchRoot(t) {
  const root = tempDir(t, 'maister-agy-root-');
  for (const dir of ['platforms/agy', 'platforms/codex', 'platforms/copilot-cli']) fs.cpSync(path.join(ROOT, dir), path.join(root, dir), { recursive: true });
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

function* markdown(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* markdown(file);
    else if (entry.name.endsWith('.md')) yield file;
  }
}

const read = (root, file) => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const squash = text => text.replace(/\s+/g, ' ');
const frontOf = text => /^---\n([\s\S]*?)\n---\n/.exec(text);
const treeMarkdown = tree => [...markdown(path.join(tree, 'skills')), ...markdown(path.join(tree, 'agents'))];

// ---------------------------------------------------------------------------
// 1. the manifest, the dropped files and the root hooks file
// ---------------------------------------------------------------------------

test('the agy tree has a root plugin.json of the six keys the CLI reads, no Claude-only file, the commands as skills and a root hooks.json of four named hooks', () => {
  const agy = agyRoot();
  const manifest = JSON.parse(read(agy, 'plugin.json'));
  const source = JSON.parse(read(ROOT, 'plugins/maister/.claude-plugin/plugin.json'));
  assert.deepEqual(Object.keys(manifest).sort(), ['author', 'description', 'homepage', 'name', 'repository', 'version']);
  assert.equal(manifest.name, 'maister');
  assert.equal(manifest.version, source.version);
  assert.match(manifest.description, /for the Antigravity CLI$/);
  for (const gone of ['types', '.claude-plugin', '.codex-plugin', 'commands', 'tsconfig.json', 'hooks/display.mjs', 'hooks/post-compact-reminder.mjs', 'hooks/edition-check.mjs', 'hooks/hooks.json']) {
    assert.equal(fs.existsSync(path.join(agy, gone)), false, `${gone} is not in the agy tree`);
  }
  for (const name of ['reviews-code-risk', 'reviews-simplicity', 'reviews-spec', 'reviews-spec-audit', 'work']) {
    assert.match(read(agy, `skills/${name}/SKILL.md`), new RegExp(`^name: ${name}$`, 'm'), `${name} is a skill named without a prefix`);
  }
  for (const file of treeMarkdown(agy)) {
    assert.doesNotMatch(frontOf(read(file, ''))?.[1] ?? '', /^name: .*:/m, slash(path.relative(agy, file)));
  }
  // The root hooks file is the variant's, its top-level keys the four hook names.
  const hooks = JSON.parse(read(agy, 'hooks.json'));
  assert.equal(read(agy, 'hooks.json'), read(ROOT, 'platforms/agy/hooks.json'));
  assert.deepEqual(Object.keys(hooks).sort(), Object.keys(HOOKS).sort());
  for (const [name, { event, matcher, script, timeout }] of Object.entries(HOOKS)) {
    assert.deepEqual(Object.keys(hooks[name]), [event], `${name} registers ${event} alone`);
    const command = `node ./hooks/${script}.mjs`;
    const entries = hooks[name][event];
    assert.equal(entries.length, 1, name);
    const entry = matcher === null ? entries[0] : entries[0].hooks[0];
    if (matcher !== null) assert.equal(entries[0].matcher, matcher, name);
    assert.deepEqual(entry, { type: 'command', command, timeout }, name);
    assert.equal(fs.existsSync(path.join(agy, `hooks/${script}.mjs`)), true, `${script}.mjs ships`);
  }
  // The tree's own interface file reads the named hooks.
  const face = JSON.parse(read(agy, 'interface.json'));
  assert.deepEqual(face.hooks, { events: { PostToolUse: ['ask_question'], PreToolUse: ['ask_question', 'run_command'], SessionStart: ['*'] }, modules: [] });
  assert.deepEqual(face.commands, []);
  // The variant's own install surface.
  const readme = read(agy, 'README.md');
  assert.ok(readme.includes('agy plugin install https://github.com/SkillPanel/maister/tree/dist/stable/agy'));
  assert.ok(readme.includes('agy plugin install https://github.com/SkillPanel/maister/tree/dist/beta/agy'));
  assert.ok(readme.includes('~/.gemini/config/plugins/maister'));
});

// ---------------------------------------------------------------------------
// 2. the agents' frontmatter
// ---------------------------------------------------------------------------

test('every agent has one tools line of granted names after its name, invoke_subagent only on the two runners, manage_task and schedule only on the test suite runner, no model line, the send_message line after its frontmatter and the source\'s three sentences unchanged', () => {
  const agy = agyRoot();
  const agents = fs.readdirSync(path.join(agy, 'agents')).filter(name => name.endsWith('.md'));
  assert.ok(agents.length > 20, 'the agents ship');
  for (const name of agents) {
    const text = read(agy, `agents/${name}`);
    const front = frontOf(text);
    assert.ok(front, `${name} has frontmatter`);
    const lines = front[1].split('\n');
    assert.equal(lines.filter(line => /^model:/.test(line)).length, 0, `${name} names no model`);
    const tools = lines.filter(line => /^tools:/.test(line));
    assert.equal(tools.length, 1, `${name} has one tools line`);
    assert.match(lines[lines.findIndex(line => /^name:/.test(line)) + 1], /^tools: /, `${name}'s tools line follows its name`);
    const agent = name.replace(/\.md$/, '');
    const expected = [...GRANTED, ...(RUNNERS.includes(agent) ? ['invoke_subagent'] : []), ...(WAITING[agent] ?? [])];
    assert.equal(tools[0], `tools: [${expected.join(', ')}]`, name);
    assert.equal(text.slice(front[0].length).split('\n').filter(Boolean)[0], SEND_MESSAGE, `${name} opens its body with the send_message line`);
    // The containment, scratch-file and search-scope sentences as the source carries them.
    const source = read(ROOT, `plugins/maister/agents/${name}`);
    for (const lead of ['**You are a dispatched agent', '**Scratch files go in the project scratch folder.**', '**Search only inside the project.**']) {
      const line = source.split('\n').find(each => each.startsWith(lead));
      assert.ok(line, `the source ${name} carries ${lead}`);
      assert.ok(text.split('\n').includes(line), `${name} keeps ${lead} byte for byte`);
    }
  }
  // The source declares no tools of its own.
  for (const name of agents) assert.doesNotMatch(frontOf(read(ROOT, `plugins/maister/agents/${name}`))[1], /^tools:/m, name);
  // The skill preload is a read line.
  const operator = read(agy, 'agents/docs-operator.md');
  assert.doesNotMatch(frontOf(operator)[1], /^skills:/m);
  assert.ok(operator.includes('read `<plugin root>/skills/docs-manager/SKILL.md` and follow it (the skill `maister:docs-manager`)'));
});

// ---------------------------------------------------------------------------
// 3. the stamps
// ---------------------------------------------------------------------------

test('the host stamp, each hook\'s shape and the call flags are the Antigravity CLI\'s, and no Claude Code variable is left', () => {
  const agy = agyRoot();
  assert.match(read(agy, 'lib/host.mjs'), /^export const SHIPPED_HOST = 'agy';$/m);
  const scripts = fs.readdirSync(path.join(agy, 'hooks')).filter(name => name.endsWith('.mjs'));
  assert.deepEqual(scripts.sort(), ['block-destructive-commands.mjs', 'hand-over-question.mjs', 'record-question-outcome.mjs', 'skill-invocation-reminder.mjs']);
  for (const name of scripts) assert.match(read(agy, `hooks/${name}`), /^const HOOK_SHAPE = 'agy';$/m, name);
  for (const file of treeMarkdown(agy)) {
    const text = read(file, '');
    for (const gone of ['--host=claude', '${CLAUDE_PLUGIN_ROOT}', 'CLAUDE.md', 'AskUserQuestion', 'Skill tool', '`model` and `effort`', 'EnterPlanMode', 'ExitPlanMode']) {
      assert.ok(!text.includes(gone), `${slash(path.relative(agy, file))} holds ${gone}`);
    }
  }
  assert.match(read(agy, 'skills/workflow-engine/references/verbs.md'), /--host=agy/);
  // The reminder speaks this CLI's words, and keeps the gate-rule sentence's tail.
  const reminder = read(agy, 'hooks/skill-invocation-reminder.mjs');
  for (const words of ['you MUST invoke ask_question at every', 'request-review', 'invoke_subagent returns at once: end your turn and wait for each agent\'s message before you read what it writes or send the step\'s closing write.', 'except a skill\'s \\`SKILL.md\\` and a section file its pointer names, which you read and follow']) {
    assert.ok(reminder.includes(words), `the reminder says ${words}`);
  }
  assert.ok(reminder.includes('ask at every gate; **pro edition, driven sessions**: when `orchestrator.driver.kind` is `cockpit` or `dispatch`, suspend with one `gate-request` call'));
  for (const gone of ['AskUserQuestion', 'Skill tool', 'Task tool']) assert.ok(!reminder.includes(gone), `the reminder names no ${gone}`);
  // The plugin root is the folder holding the root manifest.
  assert.ok(squash(read(agy, 'skills/workflow-engine/SKILL.md')).includes('The plugin root is the directory holding `plugin.json` at its root,'));
  assert.ok(squash(read(agy, 'skills/mockup-studio/SKILL.md')).includes('the directory holding `plugin.json` at its root, two levels above'));
  // The internal skills say so.
  assert.match(read(agy, 'skills/workflow-engine/SKILL.md'), /^description: Internal to Maister's workflows, never started by a person\. /m);
  assert.doesNotMatch(read(agy, 'skills/development/SKILL.md'), /Internal to Maister's workflows/);
  assert.ok(squash(read(agy, 'skills/workflow-engine/SKILL.md')).includes('to install Node.js 20 or newer, since no 2.x build of maister exists for the Antigravity CLI'));
});

// ---------------------------------------------------------------------------
// 4. the refusals
// ---------------------------------------------------------------------------

test('a source agent that declares tools, and a rewrite whose source text is gone, stop the build', t => {
  const root = scratchRoot(t);
  const out = () => slash(path.join(tempDir(t), 'agy'));
  edit(root, 'agents/gap-analyzer.md', text => text.replace(/^name: (.*)$/m, 'name: $1\ntools: [Read]'));
  const tools = build(['--out', out()], root);
  assert.equal(tools.code, 1, tools.stderr);
  assert.match(tools.stderr, /^build: agents\/gap-analyzer\.md already declares tools:; the agy tools line would override it$/m);

  edit(root, 'agents/gap-analyzer.md', text => text.replace('\ntools: [Read]', ''));
  edit(root, 'skills/workflow-engine/references/verbs.md', text => text.replace('copy its two values', 'copy both values'));
  const field = build(['--out', out()], root);
  assert.equal(field.code, 1, field.stderr);
  assert.match(field.stderr, /^build: the rewrite of the copy of the two values found no text to rewrite; the source changed under it$/m);

  edit(root, 'skills/workflow-engine/references/verbs.md', text => text.replace('copy both values', 'copy its two values'));
  edit(root, 'agents/implementation-runner.md', text => text.replace(', `run_in_background: false`, and its', ', `run_in_background: false` and its'));
  const background = build(['--out', out()], root);
  assert.equal(background.code, 1, background.stderr);
  assert.match(background.stderr, /^build: the rewrite of an implementer call's background field found no text to rewrite; the source changed under it$/m);

  // A Task tool no rule rewrites is caught once the host passages are resolved.
  edit(root, 'agents/implementation-runner.md', text => text.replace(', `run_in_background: false` and its', ', `run_in_background: false`, and its'));
  edit(root, 'skills/quick-dev/SKILL.md', text => `${text}\nAsk the Task tool nicely.\n`);
  const leftover = build(['--out', out()], root);
  assert.equal(leftover.code, 1, leftover.stderr);
  assert.match(leftover.stderr, /^build: skills\/quick-dev\/SKILL\.md still names the Task tool, which the Antigravity CLI has none of$/m);
});

// ---------------------------------------------------------------------------
// 5. forward slashes in every build message
// ---------------------------------------------------------------------------

test('every path a build message prints is spelled with forward slashes, on Windows too', t => {
  // The success line and a refusal, as printed here.
  const ok = build(['--out', slash(path.join(tempDir(t), 'agy'))]);
  assert.equal(ok.code, 0, ok.stderr);
  assert.match(ok.stdout, /^Built Antigravity CLI variant at \/?[^\\\n]*\/agy$/m);
  for (const text of [ok.stdout, ok.stderr]) assert.ok(!text.includes('\\'), text);
  // The split prints one line for each skill it split, its files spelled with slashes.
  const splitLines = ok.stdout.split('\n').filter(line => line.startsWith('split '));
  assert.ok(splitLines.length >= 5, ok.stdout);
  for (const line of splitLines) assert.match(line, /^split [a-z-]+: body \d+ bytes to \d+; wrote skills\/[a-z-]+\/references\/[a-z0-9-]+\.md(, skills\/[a-z-]+\/references\/[a-z0-9-]+\.md)*$/, line);
  const root = scratchRoot(t);
  edit(root, 'agents/gap-analyzer.md', text => text.replace(/^name: (.*)$/m, 'name: $1\ntools: [Read]'));
  const refused = build(['--out', slash(path.join(tempDir(t), 'agy'))], root);
  assert.equal(refused.code, 1);
  for (const text of [refused.stdout, refused.stderr]) assert.ok(!text.includes('\\'), text);

  // path.relative and path.join give backslashes on Windows only, so the
  // spelling is held in the source: every path a node block prints goes
  // through .split(path.sep).join('/'), and each such expression, run with
  // Windows' path module, prints forward slashes.
  const script = fs.readFileSync(path.join(ROOT, 'platforms/agy/build.sh'), 'utf8');
  const lines = [...script.split('\n'), ...fs.readFileSync(path.join(ROOT, 'platforms/lib.sh'), 'utf8').split('\n')];
  lines.forEach((line, index) => {
    for (const found of line.matchAll(/path\.relative\([^()]*\)/g)) {
      assert.ok(line.slice(found.index + found[0].length).startsWith(".split(path.sep).join('/')"), `line ${index + 1} prints ${found[0]} with the host's separator`);
    }
  });
  const PLAIN = new Set(['name', 'what', 'message', 'error.message', 'from', 'agent', 'skill', 'count', 'manifest.name', 'list', 'value', 'before', 'after', 'title', 'slug', 'size', 'LIMIT']);
  const windows = new Proxy({}, {
    has: () => true,
    get: (target, key) => (key === Symbol.unscopables ? undefined : key === 'path' ? path.win32 : /^(out|OUT|root|dir|base)$/.test(key) ? 'C:\\work\\agy' : 'C:\\work\\agy\\agents\\demo.md'),
  });
  let checked = 0;
  lines.forEach((line, index) => {
    if (!/process\.(?:stderr|stdout)\.write\(|\bfail\(/.test(line)) return;
    for (const [, expression] of line.matchAll(/\$\{([^{}]*(?:\([^()]*\)[^{}]*)*)\}/g)) {
      if (PLAIN.has(expression)) continue;
      assert.match(expression, /\.split\(path\.sep\)\.join\('\/'\)$/, `line ${index + 1} prints \${${expression}} unsplit`);
      // eslint-disable-next-line no-new-func
      const printed = new Function('scope', `with (scope) { return (${expression}); }`)(windows);
      assert.ok(!printed.includes('\\'), `line ${index + 1}: ${expression} prints ${printed} under Windows`);
      checked += 1;
    }
  });
  assert.ok(checked > 0, 'the build prints at least one path from node');
});

test('a CRLF checkout builds with LF endings and its rewrites applied, though grep cannot see a carriage return', t => {
  // A Windows checkout gives every markdown file CRLF, and Git for Windows'
  // grep reads in text mode, where a carriage return never reaches the
  // pattern. The grep here does the same, as an exported function the build's
  // own bash takes too.
  const root = scratchRoot(t);
  const files = { 'commands/work.md': 'skills/work/SKILL.md', 'skills/quick-dev/SKILL.md': 'skills/quick-dev/SKILL.md', 'agents/gap-analyzer.md': 'agents/gap-analyzer.md' };
  for (const file of Object.keys(files)) edit(root, file, text => text.replace(/\r?\n/g, '\r\n'));
  const out = path.join(tempDir(t), 'agy');
  const shim = 'grep() { local a; for a in "$@"; do [ "$a" = $\'\\r\' ] && return 1; done; command grep "$@"; }; export -f grep; ';
  const result = spawnSync(bashPath(), ['-c', `${shim}"$BASH" "$1" --out "$2"`, 'bash', slash(path.join(root, 'platforms/agy/build.sh')), slash(out)], { encoding: 'utf8', timeout: BUILD_TIMEOUT_MS, killSignal: 'SIGKILL' });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr);
  for (const built of Object.values(files)) {
    assert.equal(fs.readFileSync(path.join(out, built), 'utf8').includes('\r'), false, `${built} holds a carriage return`);
  }
  assert.match(fs.readFileSync(path.join(out, 'skills/work/SKILL.md'), 'utf8'), /^Read <plugin root>\/skills\/\[orchestrator-name\]\/SKILL\.md and follow it, with:\n {2}skill: /m);
});

// ---------------------------------------------------------------------------
// 6. the docs-index include
// ---------------------------------------------------------------------------

test('the instructions file is AGENTS.md with the docs-index include, and the bare import is named on the validation line alone', () => {
  const agy = agyRoot();
  const template = read(agy, 'skills/docs-manager/references/claude-md-template.md');
  assert.match(template, /Add this section to the project's `AGENTS\.md` file/);
  assert.ok(template.includes('Read @[Project docs](.maister/docs/INDEX.md) to see what\'s documented.'));
  // The validation sits in the section the split moves to its own file.
  const manager = read(agy, 'skills/docs-manager/references/capabilities.md');
  assert.ok(manager.includes('@[Project docs](.maister/docs/INDEX.md)'), 'the validation names the include');
  const warn = manager.split('\n').filter(line => line.includes('Warn if it uses a bare @'));
  assert.equal(warn.length, 1);
  assert.ok(warn[0].includes('Warn if it uses a bare @.maister/docs/INDEX.md import, which the Antigravity CLI leaves as plain text'));
  // The bare import appears on that line and on no other line of the tree's markdown.
  const bare = [];
  for (const file of [...markdown(agy)]) {
    read(file, '').split('\n').forEach((line, index) => {
      if (line.includes('@.maister/docs/INDEX.md')) bare.push(`${slash(path.relative(agy, file))}:${index + 1}`);
    });
  }
  assert.equal(bare.length, 1, bare.join(', '));
  assert.match(bare[0], /^skills\/docs-manager\/references\/capabilities\.md:/);
});

// ---------------------------------------------------------------------------
// 7. the dispatch text
// ---------------------------------------------------------------------------

test('an agent call is invoke_subagent everywhere: verbs.md names the agy call form once and no spawn_agent, the field-pair lines read whole, and no other host\'s dispatch or web tool is left', () => {
  const agy = agyRoot();
  const verbs = read(agy, 'skills/workflow-engine/references/verbs.md');
  assert.doesNotMatch(verbs, /spawn_agent/);
  const row = verbs.split('\n').find(line => line.startsWith('| `dispatch-model` |'));
  assert.equal(row.split('one `invoke_subagent` call: the bare `TypeName`, a `Role`, the `Model`, no effort, the plugin-root first line').length, 2, 'the row names the agy call form once');
  assert.ok(row.includes('always, first, the call form of an agent (one `invoke_subagent` call'));
  // The field pair, rewritten into whole sentences.
  const copy = verbs.split('\n').find(line => line.startsWith('- **Copy, never work out.**'));
  assert.ok(copy.includes('copy its model into the call\'s `Model` field, beside `TypeName`'), copy);
  assert.ok(squash(read(agy, 'agents/verification-runner.md')).includes('Their `Model` is what `node'));
  for (const file of treeMarkdown(agy)) {
    read(file, '').split('\n').forEach((line, index) => {
      if (!line.includes('`Model`')) return;
      for (const broken of ['`Model` field (', 'the the', 'two values']) {
        assert.ok(!line.includes(broken), `${slash(path.relative(agy, file))}:${index + 1} reads ${broken}`);
      }
    });
  }
  for (const file of treeMarkdown(agy)) {
    const text = read(file, '');
    for (const gone of [/Task\s+[Tt]ool/, /subagent_type/, /run_in_background/, /spawn_agent/, /WebFetch|WebSearch/, /TypeName: "?maister:/]) {
      assert.doesNotMatch(text, gone, slash(path.relative(agy, file)));
    }
  }
  // A call block, an Explore launch, the convention row and the dispatch rule.
  const block = read(agy, 'skills/reviews-spec/SKILL.md');
  assert.ok(block.includes('Call `invoke_subagent` with the `Model` `dispatch-model --host=agy` printed (left off when printed `omit`):'));
  assert.match(block, /^ {2}TypeName: "spec-conformance-review"\n {2}Role: "spec-conformance-review"\n {2}Prompt: \|\n {4}Maister plugin root: <plugin root>\n/m);
  assert.ok(squash(read(agy, 'skills/codebase-analyzer/SKILL.md')).includes('`invoke_subagent` with `TypeName: research` (the CLI\'s built-in read-and-search type, which stands for `Explore`)'));
  assert.ok(read(agy, 'skills/workflow-engine/references/node-conventions.md').includes('| `agent:` step | `invoke_subagent` with `TypeName` the agent\'s name without its prefix, passing the `Model` the `runs:` line prints (no effort); invoke_subagent returns at once: end your turn and wait for each agent\'s message before you read what it writes or send the step\'s closing write.'));
  const RULE = /^---\n[\s\S]*?\n---\n\n(?:\*\*Questions on this host\.\*\*[^\n]*\n\n)?\*\*Dispatch on this host\.\*\* An agent is one `invoke_subagent` call:\n/;
  for (const file of ['skills/codebase-analyzer/SKILL.md', 'skills/reviews-spec/SKILL.md', 'agents/implementation-runner.md']) {
    const text = read(agy, file);
    if (file.startsWith('agents/')) assert.ok(text.includes(`\n\n**Dispatch on this host.** An agent is one \`invoke_subagent\` call:\n`), file);
    else assert.match(text, RULE, file);
    assert.ok(text.includes('A notice that an agent went idle is not its result: ask it for its result with `send_message` and wait again.'), file);
  }
  // The web tools: search_web for the agents, read_url_content for the main session.
  assert.ok(read(agy, 'skills/work/SKILL.md').includes('read_url_content'));
  assert.doesNotMatch(read(agy, 'agents/task-classifier.md'), /read_url_content/);
  assert.ok(read(agy, 'agents/information-gatherer.md').includes('external-focused → search_web'));
});

// ---------------------------------------------------------------------------
// 8. the wait rule
// ---------------------------------------------------------------------------

test('a runner is dispatched with no background field and the session waits for its message: no "never end the turn" in the hand-offs, a whole checklist line, and a fan-out that stays one message', () => {
  const agy = agyRoot();
  for (const skill of ['implementation-plan-executor', 'implementation-verifier']) {
    const text = read(agy, `skills/${skill}/SKILL.md`);
    assert.doesNotMatch(squash(text), /never end the turn/, skill);
    assert.ok(squash(text).includes('**No background field**: `invoke_subagent` takes none and always returns at once: end the turn and wait for the runner\'s message;'), skill);
    assert.ok(text.split('\n').includes('- The runner dispatched with no background field and the `dispatch-model` values'), `${skill}'s checklist line`);
    assert.ok(squash(text).includes('end the turn and wait for the next message, never running `runner-step` while one is out'), `${skill}'s wait bullet`);
  }
  const runner = read(agy, 'agents/implementation-runner.md');
  const fanOut = runner.slice(runner.indexOf('4. **Fan out in one message.**'), runner.indexOf('\n5. ', runner.indexOf('4. **Fan out in one message.**')));
  assert.ok(fanOut.startsWith('4. **Fan out in one message.**'), 'the fan-out step stays');
  assert.doesNotMatch(squash(fanOut), /end the turn/, fanOut);
  assert.ok(squash(fanOut).includes('printed (a field printed as `omit` left out), and its `report_path` in the prompt'));
  assert.ok(squash(read(agy, 'agents/verification-runner.md')).includes('goes with no background field, which `invoke_subagent` does not take'));
});

// ---------------------------------------------------------------------------
// 9. the skill split
// ---------------------------------------------------------------------------

const bodyOf = text => text.slice(frontOf(text)?.[0].length ?? 0);
const skillFiles = tree => fs.readdirSync(path.join(tree, 'skills')).filter(name => fs.existsSync(path.join(tree, 'skills', name, 'SKILL.md')));
const POINTER = /read `<plugin root>\/skills\/([a-z-]+)\/references\/([a-z0-9-]+)\.md` now and follow it as this section, then go on below\./g;

test('every skill body is under 24,000 bytes', () => {
  const agy = agyRoot();
  for (const name of skillFiles(agy)) {
    const bytes = Buffer.byteLength(bodyOf(read(agy, `skills/${name}/SKILL.md`)), 'utf8');
    assert.ok(bytes < 24000, `${name} is ${bytes} bytes`);
  }
});

test('every split pointer names an existing continuation file that opens with its part-of line, and each continuation file is named once', () => {
  const agy = agyRoot();
  const named = new Map();
  for (const name of skillFiles(agy)) {
    const text = read(agy, `skills/${name}/SKILL.md`);
    for (const [, skill, slug] of text.matchAll(POINTER)) {
      assert.equal(skill, name, `${name} points into its own folder`);
      const file = `skills/${skill}/references/${slug}.md`;
      assert.ok(fs.existsSync(path.join(agy, file)), `${file} exists`);
      named.set(file, (named.get(file) ?? 0) + 1);
      assert.ok(read(agy, file).startsWith(`This file is part of \`<plugin root>/skills/${skill}/SKILL.md\`, moved whole by the build;`), `${file} opens with its part-of line`);
    }
  }
  assert.ok(named.size >= 5, 'the oversize skills are split');
  for (const [file, count] of named) assert.equal(count, 1, `${file} is named by one pointer`);
  // Every continuation file the split wrote is among them: it is the one kind of file that opens so.
  for (const file of treeMarkdown(agy)) {
    const rel = slash(path.relative(agy, file));
    if (read(file, '').startsWith('This file is part of `<plugin root>/skills/')) assert.ok(named.has(rel), `${rel} is named by a pointer`);
  }
});

test('the docs-index include in a moved section keeps its target, and no link in the tree reaches ../.maister', () => {
  const agy = agyRoot();
  assert.ok(read(agy, 'skills/docs-manager/references/capabilities.md').includes('@[Project docs](.maister/docs/INDEX.md)'));
  for (const file of markdown(agy)) assert.ok(!read(file, '').includes('../.maister/docs/INDEX.md'), slash(path.relative(agy, file)));
});

test('the engine skill\'s reference print on the agy tree stays under 20,000 characters', () => {
  const printed = run(agyEngine(), ['reference', '--at=SKILL.md']);
  assert.equal(printed.code, 0, printed.stderr);
  assert.ok(printed.stdout.length < 20000, `${printed.stdout.length} characters`);
});

test('the built gate and question references describe ask_question, and the delegates row names invoke_subagent', () => {
  const agy = agyRoot();
  for (const name of ['gates', 'in-node-questions']) {
    const text = read(agy, `skills/workflow-engine/references/${name}.md`);
    assert.ok(text.includes('ask_question'), `${name}.md names ask_question`);
    assert.ok(text.includes('is_multi_select'), `${name}.md names is_multi_select`);
    assert.ok(!text.includes('request_user_input'), `${name}.md names no request_user_input`);
  }
  const row = read(agy, 'skills/workflow-engine/references/writing-state.md').split('\n').filter(line => line.startsWith('| `state-delegates-unrecorded`'));
  assert.equal(row.length, 1);
  assert.ok(row[0].includes('invoke_subagent') && !row[0].includes('spawn_agent') && !row[0].includes('Task tool'), row[0]);
});

test('the Copilot and Codex trees carry no agy passage: the files that hold twins name no invoke_subagent and no ask_question', () => {
  const twinned = [
    'agents/implementation-runner.md',
    ...['development', 'migration', 'performance', 'product-design', 'research', 'workflow-engine'].map(name => `skills/${name}/SKILL.md`),
    ...['writing-state', 'gates', 'in-node-questions'].map(name => `skills/workflow-engine/references/${name}.md`),
  ];
  for (const [name, tree] of [['copilot', variantRoot()], ['codex', codexRoot()]]) {
    for (const file of twinned) {
      const text = read(tree, file);
      assert.ok(!text.includes('invoke_subagent'), `${name}: ${file} names invoke_subagent`);
      assert.ok(!text.includes('ask_question'), `${name}: ${file} names ask_question`);
    }
  }
});

test('the split leaves the source untouched and gives the same skills tree on a second build', t => {
  const before = new Map();
  for (const file of markdown(path.join(ROOT, 'plugins/maister/skills'))) before.set(file, fs.readFileSync(file));
  const first = path.join(tempDir(t), 'agy');
  const second = path.join(tempDir(t), 'agy');
  assert.equal(build(['--out', slash(first)]).code, 0);
  assert.equal(build(['--out', slash(second)]).code, 0);
  for (const [file, bytes] of before) assert.ok(fs.readFileSync(file).equals(bytes), `${slash(path.relative(ROOT, file))} keeps its bytes`);
  const files = dir => [...markdown(dir)].map(file => slash(path.relative(dir, file))).sort();
  assert.deepEqual(files(path.join(first, 'skills')), files(path.join(second, 'skills')));
  for (const file of files(path.join(first, 'skills'))) assert.equal(read(first, `skills/${file}`), read(second, `skills/${file}`), file);
});

test('a source references file that a moved section would overwrite stops the build, naming the skill', t => {
  const root = scratchRoot(t);
  const folder = path.join(root, 'plugins/maister/skills/mockup-studio/references');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'the-turn.md'), 'held\n');
  const refused = build(['--out', slash(path.join(tempDir(t), 'agy'))], root);
  assert.equal(refused.code, 1, refused.stderr);
  assert.match(refused.stderr, /^build: moving the section "The turn" of skill mockup-studio would overwrite references\/the-turn\.md/m);
});

// ---------------------------------------------------------------------------
// the question rule paragraph and the interface files the trees carry
// ---------------------------------------------------------------------------

const QUESTION_RULE = /^\*\*Questions on this host\.\*\* [^\n]*$/gm;
const HAND_OFFS = ['development', 'migration', 'performance', 'product-design', 'research'];

test('the question rule sits right after the frontmatter, once, in a file that asks of its own, and never in a file whose only mention is the gate rule', () => {
  const agy = agyRoot();
  const carriers = [];
  for (const file of treeMarkdown(agy)) {
    const text = read(agy, slash(path.relative(agy, file)));
    const rules = text.match(QUESTION_RULE) ?? [];
    if (rules.length === 0) continue;
    const name = slash(path.relative(agy, file));
    carriers.push(name);
    assert.equal(rules.length, 1, `${name} carries the rule once`);
    const front = frontOf(text);
    assert.ok(front, `${name} has frontmatter`);
    let body = text.slice(front[0].length);
    if (name.startsWith('agents/')) {
      assert.ok(body.startsWith(`\n${SEND_MESSAGE}\n`), `${name} opens with the send_message line`);
      body = body.slice(SEND_MESSAGE.length + 2);
    }
    assert.ok(body.startsWith(`\n${rules[0]}\n`), `${name} opens its body with the question rule`);
  }
  for (const name of ['quick-design', 'run', 'init', 'workflow-author']) assert.ok(carriers.includes(`skills/${name}/SKILL.md`), `${name} asks questions of its own and carries the rule`);
  for (const name of [...HAND_OFFS, 'workflow-engine']) assert.ok(!carriers.includes(`skills/${name}/SKILL.md`), `${name} names ask_question only in the gate rule and carries no rule`);
  // What the paragraph tells a session, each point of the spec's rule.
  const [rule] = read(agy, 'skills/quick-design/SKILL.md').match(QUESTION_RULE);
  for (const point of [
    '`ask_question`, takes `{questions: [{question, options: [<label>, …], is_multi_select}]}`',
    'each option is a plain label, its description written in the question text',
    'The recommended option comes first, its label ending ` (Recommended)`',
    'the CLI adds Write-in, for the person\'s own words, itself, so no option is Other',
    'a form\'s properties are the call\'s questions, and a free-text answer is asked as typed text after the call, and the turn ends',
    'A call the engine prints is passed whole, as printed',
    'An answer of `User Skipped`, or none, is no answer: ask again through the engine',
    'In print mode nobody can answer: stop and say so',
  ]) assert.ok(rule.includes(point), point);
});

test('the agy tree\'s interface file carries the source\'s host block and departs from the source only in its commands, hooks and skills', () => {
  const agy = agyRoot();
  const source = JSON.parse(read(ROOT, 'plugins/maister/interface.json'));
  const face = JSON.parse(read(agy, 'interface.json'));
  assert.deepEqual(face.host, source.host);
  assert.deepEqual(face.host.hosts, ['claude', 'copilot', 'codex', 'agy', 'opencode']);
  assert.equal(face.host.session.own.agy, 'ANTIGRAVITY_CONVERSATION_ID');
  assert.equal(face.host.questions.agy.tool, 'ask_question');
  const differing = Object.keys(source).filter(key => JSON.stringify(source[key]) !== JSON.stringify(face[key]));
  assert.deepEqual(differing.filter(key => key !== 'interface_version'), ['commands', 'hooks', 'skills']);
});

test('the Codex tree\'s interface file steps by the agy additions alone: one minor step over a file without them', t => {
  const codex = codexRoot();
  const source = JSON.parse(read(ROOT, 'plugins/maister/interface.json'));
  const face = JSON.parse(read(codex, 'interface.json'));
  assert.deepEqual(face.host, source.host, 'the Codex tree carries the agy host block too');
  // A baseline at 1.0 that is today's file with the agy additions taken out.
  const baseline = structuredClone(face);
  baseline.interface_version = '1.0';
  baseline.host.hosts = baseline.host.hosts.filter(host => host !== 'agy');
  delete baseline.host.session.own.agy;
  delete baseline.host.questions.agy;
  const dir = tempDir(t, 'maister-agy-codex-face-');
  const tree = path.join(dir, 'codex');
  fs.cpSync(codex, tree, { recursive: true });
  const file = path.join(dir, 'baseline.json');
  fs.writeFileSync(file, `${JSON.stringify(baseline, null, 2)}\n`);
  const result = run(path.join(ROOT, 'tools/interface.mjs'), ['--root', tree, '--baseline', file]);
  assert.equal(result.code, 0, result.stderr);
  const stepped = JSON.parse(fs.readFileSync(path.join(tree, 'interface.json'), 'utf8'));
  assert.equal(stepped.interface_version, '1.1', 'additions only: a minor step');
  assert.deepEqual({ ...stepped, interface_version: face.interface_version }, face, 'nothing else moves');
});

test('the mockup drawing agent ships with the granted tools, and the studio dispatches it through invoke_subagent and waits for every group\'s message', () => {
  const agy = agyRoot();
  const drawer = read(agy, 'agents/mockup-screen-drawer.md');
  assert.match(frontOf(drawer)[1], /^name: mockup-screen-drawer\ntools: \[read_file, write_file, edit_file, run_command, search_web\]$/m);
  const turn = squash(read(agy, 'skills/mockup-studio/references/the-turn.md'));
  assert.ok(turn.includes('dispatch one `maister:mockup-screen-drawer` agent per group through `invoke_subagent`, with the model and effort `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=maister:mockup-screen-drawer --host=agy`'));
  assert.ok(turn.includes('A dispatch returns at once and its result arrives as a later message: wait for every group\'s result message, and then run `finish`. The turn goes on until `finish`.'));
  assert.doesNotMatch(turn, /run_in_background|foreground mode|wait for each agent the turn started/);
});
