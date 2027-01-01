import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { ENGINE_DIR, ROOT, agyRoot, bashPath, codexEngine, codexRoot, freezePatch, opencodeRoot, readState, run, scratch, variantRoot, verb } from '../helpers.mjs';
import { pathToFileURL } from 'node:url';
import { lintRoot as codexLint, passageGroups } from '../codex-variant-lint.mjs';
import { lintRoot as browserLint } from '../browser-tool-lint.mjs';
import { reference } from '../../plugins/maister/skills/workflow-engine/scripts/lib/reference.mjs';

// The Codex build, run the way make and CI run it: bash with the script's
// path, its findings on stderr. Its tree, its rewrites and its refusals are
// checked here, the way copilot-build.test.mjs checks the Copilot build's; a
// refusal that needs a changed source tree runs in a scratch root holding
// copies of the builds, the interface generator and the plugin, so the guards
// are never exercised against this repository.

const BUILD_TIMEOUT_MS = 300_000;
const USAGE = 'usage: build.sh [--out DIR] [--baseline FILE] [--require-baseline]';
const COMMANDS = ['reviews-code-risk', 'reviews-simplicity', 'reviews-spec', 'reviews-spec-audit', 'work'];
const DEVELOPMENT = path.join(ENGINE_DIR, 'workflows/development.yml');

/** A path with forward slashes, the form Git Bash takes on Windows too. */
const slash = file => file.split(path.sep).join('/');

/** Run `<root>/platforms/codex/build.sh` with `args`. */
function build(args, root = ROOT) {
  const script = slash(path.join(root, 'platforms/codex/build.sh'));
  const result = spawnSync(bashPath(), [script, ...args], { encoding: 'utf8', timeout: BUILD_TIMEOUT_MS, killSignal: 'SIGKILL' });
  if (result.error) throw result.error;
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** A fresh folder under the OS temp directory, removed when the test ends. */
function tempDir(t, prefix = 'maister-codex-build-') {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A scratch root holding copies of both builds, the shared helpers, the interface generator and the plugin. */
function scratchRoot(t) {
  const root = tempDir(t, 'maister-codex-root-');
  for (const dir of ['platforms/codex', 'platforms/copilot-cli']) fs.cpSync(path.join(ROOT, dir), path.join(root, dir), { recursive: true });
  fs.cpSync(path.join(ROOT, 'platforms/lib.sh'), path.join(root, 'platforms/lib.sh'));
  fs.cpSync(path.join(ROOT, 'tools/interface.mjs'), path.join(root, 'tools/interface.mjs'));
  fs.cpSync(path.join(ROOT, 'plugins/maister'), path.join(root, 'plugins/maister'), { recursive: true });
  return root;
}

/** Rewrite `file` under the scratch root's plugin with `edit`. */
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
const frontName = text => /^---\n[\s\S]*?^name: (.*)$/m.exec(text)?.[1];

// ---------------------------------------------------------------------------
// the tree
// ---------------------------------------------------------------------------

test('the Codex tree has its own manifest with the source version, no .claude-plugin or commands, the commands as skills and every name without a prefix', () => {
  const codex = codexRoot();
  const manifest = JSON.parse(read(codex, '.codex-plugin/plugin.json'));
  const source = JSON.parse(read(ROOT, 'plugins/maister/.claude-plugin/plugin.json'));
  assert.equal(manifest.name, 'maister');
  assert.equal(manifest.version, source.version);
  assert.match(manifest.description, /for Codex$/);
  assert.equal(manifest.skills, './skills/');
  assert.equal(manifest.interface.displayName, 'Maister');
  assert.equal(Object.hasOwn(manifest, 'types'), false);
  assert.equal(fs.existsSync(path.join(codex, '.claude-plugin')), false);
  assert.equal(fs.existsSync(path.join(codex, 'commands')), false);
  for (const name of COMMANDS) {
    const skill = read(codex, `skills/${name}/SKILL.md`);
    assert.equal(frontName(skill), name, `${name} is a skill named without a prefix`);
    assert.doesNotMatch(skill, /<command-name>/, name);
  }
  for (const file of [...markdown(path.join(codex, 'skills'))].filter(each => each.endsWith('SKILL.md'))) {
    assert.doesNotMatch(frontName(read(file, '')) ?? '', /:/, path.relative(codex, file));
  }
  for (const gone of ['hooks/display.mjs', 'hooks/post-compact-reminder.mjs', 'hooks/edition-check.mjs', 'types']) {
    assert.equal(fs.existsSync(path.join(codex, gone)), false, `${gone} is not in the Codex tree`);
  }
  // Its own interface file: the commands are skills here.
  const face = JSON.parse(read(codex, 'interface.json'));
  assert.deepEqual(face.commands, []);
  for (const name of COMMANDS) assert.ok(face.skills.includes(name), `the interface lists the skill ${name}`);
  // Its own hooks file, the variant's, which the manifest names.
  assert.equal(manifest.hooks, './hooks/hooks.json');
  assert.equal(read(codex, 'hooks/hooks.json'), read(ROOT, 'platforms/codex/hooks.json'));
  assert.deepEqual(face.hooks, { events: { PostToolUse: ['request_user_input'], PreToolUse: ['Bash', 'request_user_input'], SessionStart: ['*'] }, modules: [] });
});

test('the Codex rewrites: $maister:, the skill read with the preload, AGENTS.md, the plain index line, the stamps, the plugin root and the 2.x line', () => {
  const codex = codexRoot();
  assert.match(read(codex, 'skills/quick-dev/SKILL.md'), /\$maister:init/);
  assert.doesNotMatch(read(codex, 'skills/quick-dev/SKILL.md'), /\/maister:/);
  // A Skill-tool invocation reads the skill, named as Codex lists it.
  assert.ok(squash(read(codex, 'skills/research/SKILL.md')).includes('Read `<plugin root>/skills/workflow-engine/SKILL.md` and follow it (the skill `maister:workflow-engine`), naming the workflow `builtin:research`'));
  assert.ok(squash(read(codex, 'skills/work/SKILL.md')).includes('read `<plugin root>/skills/run/SKILL.md` and follow it (the skill `maister:run`), with the task path as `args`'));
  // The one agent preload becomes a read before anything else.
  const operator = read(codex, 'agents/docs-operator.md');
  assert.doesNotMatch(operator.split('\n---\n')[0], /^skills:/m);
  assert.ok(operator.includes('read `<plugin root>/skills/docs-manager/SKILL.md` and follow it (the skill `maister:docs-manager`)'));
  // AGENTS.md, and the index named in a plain line that docs-manager's validation accepts.
  const template = read(codex, 'skills/docs-manager/references/claude-md-template.md');
  assert.match(template, /Add this section to the project's `AGENTS\.md` file/);
  assert.ok(template.includes('1. Read `.maister/docs/INDEX.md` before you work, to see what\'s documented.'));
  assert.doesNotMatch(template, /@\.maister/);
  const manager = read(codex, 'skills/docs-manager/SKILL.md');
  assert.ok(manager.includes('Verify it names the index in a plain read line: Read `.maister/docs/INDEX.md` before you work'));
  assert.ok(manager.includes('Warn if it uses an import such as @.maister/docs/INDEX.md'));
  for (const file of [...markdown(path.join(codex, 'skills')), ...markdown(path.join(codex, 'agents'))]) {
    const text = read(file, '');
    for (const gone of ['CLAUDE.md', '/maister:', '--host=claude', '${CLAUDE_PLUGIN_ROOT}', 'Skill tool', '`model` and `effort`']) {
      assert.ok(!text.includes(gone), `${path.relative(codex, file)} holds ${gone}`);
    }
  }
  assert.match(read(codex, 'lib/host.mjs'), /^export const SHIPPED_HOST = 'codex';$/m);
  assert.match(read(codex, 'skills/workflow-engine/references/verbs.md'), /--host=codex/);
  assert.match(read(codex, 'agents/implementation-runner.md'), /`model` and `reasoning_effort`/);
  assert.ok(read(codex, 'skills/update-branch/SKILL.md').includes('by the plugin root\'s absolute path (`<plugin root>`)'));
  // No 2.x line for Codex, and no Claude Code install command.
  const engine = squash(read(codex, 'skills/workflow-engine/SKILL.md'));
  assert.ok(engine.includes('since no 2.x build of maister exists for Codex to stay on'));
  assert.doesNotMatch(engine, /\/plugin (install|marketplace)/);
  // The internal skills say so; a skill a person starts does not.
  assert.match(read(codex, 'skills/workflow-engine/SKILL.md'), /^description: Internal to Maister's workflows, never started by a person\. /m);
  assert.doesNotMatch(read(codex, 'skills/development/SKILL.md'), /Internal to Maister's workflows/);
  // The variant's own install surface.
  const readme = read(codex, 'README.md');
  assert.match(readme, /codex plugin marketplace add SkillPanel\/maister --ref dist\/stable/);
  assert.match(readme, /codex plugin add maister@maister-plugins/);
});

test('the Codex passages are kept in the Codex build and dropped from the source reader and the Copilot build', () => {
  const codex = codexRoot();
  const terminal = 'references/gates.md § Terminal mode';
  const built = reference({ ats: [terminal], pluginRoot: path.join(codex, 'skills/workflow-engine') });
  assert.equal(built.ok, true);
  assert.ok(squash(built.text).includes('pass it to `request_user_input` whole, as printed, never rebuilt'), 'the Codex passage');
  assert.ok(!squash(built.text).includes('pass it to the question tool whole, as printed — its `requestedSchema`'), 'not Copilot\'s passage');
  assert.ok(!squash(built.text).includes('below its `question:`, `answer`, `ask again:`'), 'nor Claude Code\'s');
  assert.doesNotMatch(built.text, /--picker=rich/);
  const runner = squash(read(codex, 'agents/implementation-runner.md'));
  assert.ok(runner.includes('**Record the implementers before they act**, after the start returns:'));
  assert.doesNotMatch(runner, /in the same message as the start/);
  assert.ok(read(codex, 'skills/workflow-engine/references/writing-state.md').includes('Dispatch each one through `spawn_agent` as the brief\'s `delegates:` line says'));
  for (const tree of [codex, variantRoot()]) {
    for (const file of [...markdown(path.join(tree, 'skills')), ...markdown(path.join(tree, 'agents'))]) {
      assert.doesNotMatch(read(file, ''), /^\s*<!--\s*\/?(?:claude-code|copilot|codex|agy|opencode)(?:\s|-->|$)/m, path.relative(tree, file));
    }
  }
  assert.ok(!read(variantRoot(), 'skills/workflow-engine/references/gates.md').includes('request_user_input'), 'the Copilot build drops the Codex passage');
  assert.ok(!read(codex, 'skills/init/SKILL.md').includes('opencode\'s `question` tool is always on'), 'the Codex build drops the opencode passage');
});

test('the Codex engine skill prints within the Copilot budget too', () => {
  // Codex reads a skill from its file and re-attaches none after a compaction,
  // so no host cut applies; the bound keeps the Codex print no longer than the
  // Copilot one, which the twins never lengthen.
  const printed = reference({ ats: ['SKILL.md'], pluginRoot: path.join(codexRoot(), 'skills/workflow-engine') });
  assert.equal(printed.ok, true);
  assert.ok(printed.text.length <= 19906, `the Codex engine skill prints ${printed.text.length} characters`);
});

// ---------------------------------------------------------------------------
// the refusals
// ---------------------------------------------------------------------------

test('a missing or unusable baseline and an unknown argument are refused before anything is written', t => {
  const dir = tempDir(t);
  const out = path.join(dir, 'codex');
  const required = build(['--out', slash(out), '--require-baseline']);
  assert.equal(required.code, 1, required.stderr);
  assert.match(required.stderr, /^build: no interface baseline; refusing to version the interface file from 1\.0 \(give --baseline FILE\)$/m);
  const missing = build(['--out', slash(out), '--baseline', slash(path.join(dir, 'missing.json'))]);
  assert.equal(missing.code, 1, missing.stderr);
  assert.match(missing.stderr, /^build: .*missing\.json is not an interface file; refusing to version against it$/m);
  const unknown = build(['--out', slash(out), '--outt', 'x']);
  assert.equal(unknown.code, 2, unknown.stderr);
  assert.ok(unknown.stderr.includes(USAGE), unknown.stderr);
  assert.equal(fs.existsSync(out), false);
});

test('an output folder that is not a Codex build is refused and left in place, a Copilot build among them, and so is one holding the source', t => {
  const dir = tempDir(t);
  fs.mkdirSync(path.join(dir, '.claude-plugin'));
  fs.writeFileSync(path.join(dir, '.claude-plugin/plugin.json'), '{"name": "maister"}\n');
  const copilot = build(['--out', slash(dir)]);
  assert.equal(copilot.code, 2, copilot.stderr);
  assert.match(copilot.stderr, /^build: .* is not empty and holds no \.codex-plugin\/plugin\.json; refusing to replace a folder that is not a build$/m);
  assert.equal(fs.existsSync(path.join(dir, '.claude-plugin/plugin.json')), true);
  const holding = build(['--out', slash(path.join(ROOT, 'plugins'))]);
  assert.equal(holding.code, 2, holding.stderr);
  assert.match(holding.stderr, /^build: .* holds the plugin source .*; refusing to replace it$/m);
});

test('a version Codex refuses, and a manifest named otherwise, stop the build', t => {
  const root = scratchRoot(t);
  edit(root, '.claude-plugin/plugin.json', text => text.replace(/"version": "[^"]*"/, '"version": "3.0.1 beta"'));
  const spaced = build(['--out', slash(path.join(tempDir(t), 'codex'))], root);
  assert.equal(spaced.code, 1, spaced.stderr);
  assert.match(spaced.stderr, /^build: the source manifest's version '3\.0\.1 beta' holds a character Codex refuses; only ASCII letters, digits, '\.', '\+', '_' and '-' are allowed$/m);
  edit(root, '.claude-plugin/plugin.json', text => text.replace('"version": "3.0.1 beta"', '"version": "3.0.1"').replace('"name": "maister"', '"name": "maister-codex"'));
  const renamed = build(['--out', slash(path.join(tempDir(t), 'codex'))], root);
  assert.equal(renamed.code, 1, renamed.stderr);
  assert.match(renamed.stderr, /^build: the source manifest is named 'maister-codex', not 'maister'; Codex would list its skills under another prefix$/m);
});

test('each rewrite stops the build when its expected text is missing, and a Skill tool it cannot rewrite stops it too', t => {
  const root = scratchRoot(t);
  const out = () => slash(path.join(tempDir(t), 'codex'));
  edit(root, 'skills/workflow-engine/references/grammar.md', text => text.replace("A skill, through the host's Skill tool", 'A skill, through the host\'s skill loader'));
  const scheme = build(['--out', out()], root);
  assert.equal(scheme.code, 1, scheme.stderr);
  assert.match(scheme.stderr, /^build: the rewrite of the skill scheme found no text to rewrite; the source changed under it$/m);

  edit(root, 'skills/workflow-engine/references/grammar.md', text => text.replace("A skill, through the host's skill loader", 'A skill, through the host\'s Skill tool'));
  edit(root, 'skills/quick-dev/SKILL.md', text => `${text}\nAsk the Skill tool nicely.\n`);
  const leftover = build(['--out', out()], root);
  assert.equal(leftover.code, 1, leftover.stderr);
  assert.match(leftover.stderr, /^build: skills\/quick-dev\/SKILL\.md still names the Skill tool, which Codex has none of$/m);

  edit(root, 'skills/quick-dev/SKILL.md', text => text.replace('\nAsk the Skill tool nicely.\n', ''));
  edit(root, 'lib/host.mjs', text => text.replace("SHIPPED_HOST = 'claude';", 'SHIPPED_HOST = "claude";'));
  const stamp = build(['--out', out()], root);
  assert.equal(stamp.code, 1, stamp.stderr);
  assert.match(stamp.stderr, /^build: .*lib\/host\.mjs names no SHIPPED_HOST line; the engine would take this build for Claude Code's$/m);

  edit(root, 'lib/host.mjs', text => text.replace('SHIPPED_HOST = "claude";', "SHIPPED_HOST = 'claude';"));
  fs.mkdirSync(path.join(root, 'plugins/maister/skills/work'));
  fs.writeFileSync(path.join(root, 'plugins/maister/skills/work/SKILL.md'), '---\nname: work\ndescription: A clash.\n---\n');
  const clash = build(['--out', out()], root);
  assert.equal(clash.code, 1, clash.stderr);
  assert.match(clash.stderr, /^build: the command work has the name of a skill; turning it into one would replace that skill$/m);
});

test('every file a build message names is spelled with forward slashes, on Windows too', () => {
  // path.relative gives backslashes on Windows only, so the spelling is held in the source:
  // each one the build prints goes through .split(path.sep).join('/').
  for (const script of ['platforms/codex/build.sh', 'platforms/lib.sh']) {
    fs.readFileSync(path.join(ROOT, script), 'utf8').split('\n').forEach((line, index) => {
      for (const found of line.matchAll(/path\.relative\([^()]*\)/g)) {
        assert.ok(line.slice(found.index + found[0].length).startsWith(".split(path.sep).join('/')"), `${script}:${index + 1} prints ${found[0]} with the host's separator`);
      }
    });
  }
});

test('a CRLF markdown file in the source comes out with LF endings and its rewrites applied', t => {
  const root = scratchRoot(t);
  edit(root, 'skills/quick-dev/SKILL.md', text => text.replace(/\r?\n/g, '\r\n'));
  const out = path.join(tempDir(t), 'codex');
  const result = build(['--out', slash(out)], root);
  assert.equal(result.code, 0, result.stderr);
  const built = read(out, 'skills/quick-dev/SKILL.md');
  assert.equal(fs.readFileSync(path.join(out, 'skills/quick-dev/SKILL.md'), 'utf8').includes('\r'), false);
  assert.match(built, /\$maister:init/);
});

// ---------------------------------------------------------------------------
// agent dispatch, plan mode and web tools
// ---------------------------------------------------------------------------

test('a Task-tool block and a subagent_type call become one untyped spawn_agent: task_name, fork_turns none, the model and reasoning_effort, and the definition-reading message', () => {
  const codex = codexRoot();
  const block = read(codex, 'skills/reviews-spec/SKILL.md');
  assert.ok(block.includes('Call `spawn_agent` with no agent type, with the `model` and `reasoning_effort` that `dispatch-model --host=codex` printed'));
  assert.match(block, /^ {2}task_name: "spec_conformance_review"\n {2}fork_turns: "none"\n {2}message: \|\n {4}Read the agent definition at <plugin root>\/agents\/spec-conformance-review\.md and act as that agent\.\n {4}Review without a brief\./m);
  // The dash-list shape of the audit skill keeps its bullets.
  assert.match(read(codex, 'skills/reviews-spec-audit/SKILL.md'), /^- task_name: "spec_auditor"\n- fork_turns: "none"\n- message: \|\n {4}Read the agent definition at <plugin root>\/agents\/spec-auditor\.md and act as that agent\./m);
  // A call named in prose, in a bullet and with a type field, all become the same call; no allowlist step is named.
  assert.ok(squash(read(codex, 'agents/implementation-runner.md')).includes('`spawn_agent` with no agent type, `task_name: task_group_implementer`, `fork_turns: none` and a `message` that opens `Read the agent definition at <plugin root>/agents/task-group-implementer.md and act as that agent.` before the prompt'));
  assert.ok(squash(read(codex, 'skills/standards-update/SKILL.md')).includes('through `spawn_agent` (agent `maister:docs-operator`, model and effort from'));
  assert.doesNotMatch(squash(read(codex, 'skills/implementation-verifier/SKILL.md')), /allowlist/i);
});

test('an Explore dispatch becomes an untyped spawn_agent with the prompt alone', () => {
  const codex = codexRoot();
  const prompt = '`spawn_agent` with no agent type, `task_name: explore` and the prompt alone as the `message` (the built-in `Explore` has no definition)';
  assert.ok(squash(read(codex, 'skills/codebase-analyzer/SKILL.md')).includes(`Use ${prompt} — one call per selected role`));
  assert.ok(squash(read(codex, 'skills/workflow-engine/workflows/product-design.md')).includes(`through ${prompt}, and copy the two values`));
});

test('the plan-mode tools become plan-without-plan-mode, with the approval asked through request_user_input', () => {
  const codex = codexRoot();
  const plan = read(codex, 'skills/quick-plan/SKILL.md');
  assert.ok(plan.includes('2. **Plan without editing** — This host has no plan-mode tool for you to enter.'));
  assert.ok(plan.includes('ask for approval with `request_user_input`; implement only after it is approved.'));
  assert.ok(plan.includes('Do not ask for approval until the plan reflects'));
  const bugfix = read(codex, 'skills/quick-bugfix/SKILL.md');
  assert.ok(bugfix.includes('### Step 4: Plan the Fix'));
  assert.ok(bugfix.includes('ask for approval with `request_user_input`; write the test and the fix only after it is approved.'));
  assert.ok(bugfix.includes('### Approval Gate: Mandatory Sections'));
});

test('WebFetch and WebSearch become a web tool if the session offers one, and the network is said to be off in the default sandbox', () => {
  const codex = codexRoot();
  const classifier = squash(read(codex, 'agents/task-classifier.md'));
  assert.ok(classifier.includes('**A web tool** (if the session offers one; the network is off in the default sandbox): For URLs,'));
  assert.ok(classifier.includes('MCP → CLI → a web tool if the session offers one → prompt user'));
  assert.ok(squash(read(codex, 'agents/information-gatherer.md')).includes('external-focused → a web tool if the session offers one'));
  assert.ok(squash(read(codex, 'skills/research/references/research-methodologies.md')).includes('A web tool if the session offers one (the network is off in the default sandbox): find authoritative sources'));
  assert.ok(squash(read(codex, 'skills/work/SKILL.md')).includes('or a web tool if the session offers one)'));
});

test('the background field goes from every runner and implementer call: the hand-offs, their checklists and both runners', t => {
  const codex = codexRoot();
  for (const skill of ['implementation-plan-executor', 'implementation-verifier']) {
    const text = squash(read(codex, `skills/${skill}/SKILL.md`));
    assert.ok(text.includes('**No background field**: `spawn_agent` takes none, and a field it does not take fails the call. If a host starts it in the background anyway, wait for its completion notice'), skill);
    assert.ok(text.includes('The runner dispatched with no background field and the `dispatch-model` values'), skill);
  }
  assert.ok(squash(read(codex, 'agents/implementation-runner.md')).includes('printed (a field printed as `omit` left out), and its `report_path` in the prompt'));
  assert.ok(squash(read(codex, 'agents/verification-runner.md')).includes('**Every agent call you make** goes with no background field, which `spawn_agent` does not take. A host that runs it in the background anyway returns it at once'));
  // The source keeps the field for the hosts whose agent tool takes it.
  assert.match(read(ROOT, 'plugins/maister/skills/implementation-plan-executor/SKILL.md'), /\*\*`run_in_background: false`, set explicitly on every host\.\*\*/);

  const root = scratchRoot(t);
  edit(root, 'agents/implementation-runner.md', text => text.replace(', `run_in_background: false`, and its', ', `run_in_background: false` and its'));
  const refused = build(['--out', slash(path.join(tempDir(t), 'codex'))], root);
  assert.equal(refused.code, 1, refused.stderr);
  assert.match(refused.stderr, /^build: the rewrite of an implementer call's background field found no text to rewrite; the source changed under it$/m);
  assert.match(refused.stderr, /^build: agents\/implementation-runner\.md still names run_in_background, which Codex has none of$/m);
});

test('the Codex tree names no Task tool, subagent_type, plan-mode tool or web tool, and a dropped source text stops the build', t => {
  const codex = codexRoot();
  for (const file of [...markdown(path.join(codex, 'skills')), ...markdown(path.join(codex, 'agents'))]) {
    const text = read(file, '');
    for (const gone of [/Task\s+[Tt]ool/, /subagent_type/, /run_in_background/, /EnterPlanMode|ExitPlanMode/, /WebFetch|WebSearch/]) {
      assert.doesNotMatch(text, gone, path.relative(codex, file));
    }
  }
  // The row of the engine's own conventions says spawn_agent once, not twice.
  assert.equal((read(codex, 'skills/workflow-engine/references/writing-state.md').match(/through `spawn_agent`/g) ?? []).length, 1);
  const root = scratchRoot(t);
  edit(root, 'commands/reviews-spec.md', text => text.replace('Use Task tool:', 'Use the agent tool:'));
  const refused = build(['--out', slash(path.join(tempDir(t), 'codex'))], root);
  assert.notEqual(refused.code, 0);
  assert.match(refused.stderr, /build: skills\/reviews-spec\/SKILL\.md still names subagent_type|build: .*still names subagent_type/);
});

test('the Codex tree asks with request_user_input: its shape after the frontmatter of each skill asking its own questions, the Terminal-mode schema and fallback, the picker opt-in in init; a source naming no AskUserQuestion stops the build', t => {
  const codex = codexRoot();
  for (const file of [...markdown(path.join(codex, 'skills')), ...markdown(path.join(codex, 'agents'))]) {
    assert.doesNotMatch(read(file, ''), /AskUserQuestion/, path.relative(codex, file));
  }
  const RULE = /^---\n[\s\S]*?\n---\n\n\*\*Questions on this host\.\*\* Codex's question tool, `request_user_input`, takes /;
  for (const skill of ['init', 'standards-update', 'standards-discover', 'quick-design']) {
    const text = read(codex, `skills/${skill}/SKILL.md`);
    assert.match(text, RULE, `${skill} carries the tool's shape after its frontmatter`);
    assert.match(squash(text), /a multi-select is one yes-or-no question per item, "Yes" first, three to a call/);
  }
  for (const skill of ['workflow-engine', 'development', 'research']) {
    assert.doesNotMatch(read(codex, `skills/${skill}/SKILL.md`), /Questions on this host/, `${skill} names the tool in the gate rule alone`);
  }
  assert.match(read(codex, 'skills/development/SKILL.md'), /invoking `request_user_input` at a gate/);
  const terminal = read(codex, 'skills/workflow-engine/references/gates.md').split('## Terminal mode')[1].split('\n## ')[0];
  assert.doesNotMatch(terminal, /requestedSchema/, 'Copilot\'s form is not Codex\'s');
  for (const words of ['{questions: [{id, header, question,', 'three questions', 'Then ask it as plain text in your message', 'The person types the answer in the next turn', 'An empty result never counts as an answer', 'asked again whole from its first page']) {
    assert.ok(squash(terminal).includes(words), `Terminal mode says: ${words}`);
  }
  // The rule and both references send a session that does not list the tool to the deferred one.
  for (const text of [read(codex, 'skills/init/SKILL.md'), terminal, read(codex, 'skills/workflow-engine/references/in-node-questions.md')]) {
    assert.match(squash(text), /deferred tools(?:, as| for) `message_user__request_user_input`/);
  }
  assert.ok(squash(read(codex, 'skills/init/SKILL.md')).includes('with neither there, never use `request_user_input_async`, which does not wait: write the question in your message'));
  assert.ok(squash(terminal).includes('With neither there, never ask with `request_user_input_async`, which does not wait for an answer: write the printed question as plain text in your message'));
  assert.ok(squash(read(codex, 'skills/init/SKILL.md')).includes('then as plain text in your message, and end the turn; the person types the answer in the next turn.'), 'the injected question rule');
  const init = squash(read(codex, 'skills/init/SKILL.md'));
  assert.ok(init.includes('add `default_mode_request_user_input = true` under `[features]` in `.codex/config.toml`'));
  assert.ok(init.includes('Codex\'s default sandbox keeps `.codex` read-only, so a file edit there fails: make the write one shell command that asks to run outside the sandbox, and ask for that approval as soon as the person says yes'));
  assert.ok(init.includes('On no, write nothing.'));
  assert.ok(init.includes('the project\'s picker works from the next Codex session on'));
  assert.doesNotMatch(read(variantRoot(), 'skills/init/SKILL.md'), /default_mode_request_user_input/, 'Copilot\'s init asks no such thing');

  const root = scratchRoot(t);
  for (const file of markdown(path.join(root, 'plugins/maister'))) {
    const text = fs.readFileSync(file, 'utf8');
    if (text.includes('AskUserQuestion')) fs.writeFileSync(file, text.replaceAll('AskUserQuestion', 'the question tool'));
  }
  const refused = build(['--out', slash(path.join(tempDir(t), 'codex'))], root);
  assert.equal(refused.code, 1, refused.stderr);
  assert.match(refused.stderr, /^build: no file names AskUserQuestion; the rewrite to request_user_input found no text to rewrite$/m);
});

// ---------------------------------------------------------------------------
// the variant lint and the browser-tool lint on the Codex tree
// ---------------------------------------------------------------------------

/** A scratch root with a clean source tree and a clean Codex build, plus `files` written into it. */
function plant(t, files = {}) {
  const root = tempDir(t, 'maister-codex-lint-');
  const base = {
    'plugins/maister/skills/demo/SKILL.md': '---\nname: demo\n---\n\n<!-- claude-code -->\nOne message.\n<!-- /claude-code -->\n<!-- copilot\nTwo messages.\n-->\n<!-- codex\nTwo messages.\n-->\n',
    'dist/codex/.codex-plugin/plugin.json': '{"name": "maister", "version": "3.0.1-beta.1", "description": "Workflows for Codex", "skills": "./skills/", "hooks": "./hooks/hooks.json", "interface": {"displayName": "Maister"}}\n',
    'dist/codex/hooks/hooks.json': fs.readFileSync(path.join(ROOT, 'platforms/codex/hooks.json'), 'utf8'),
    ...Object.fromEntries(['skill-invocation-reminder', 'block-destructive-commands', 'hand-over-question', 'record-question-outcome'].map(name => [`dist/codex/hooks/${name}.mjs`, ''])),
    'dist/codex/skills/demo/SKILL.md': '---\nname: demo\n---\n\nType `$maister:demo`, then read `<plugin root>/skills/demo/SKILL.md`.\n',
    'dist/codex/agents/helper.md': '---\nname: helper\n---\n\nRead AGENTS.md.\n',
    'dist/codex/README.md': '# Maister for Codex\n',
  };
  for (const [name, text] of Object.entries({ ...base, ...files })) {
    if (text === null) continue;
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  return root;
}

const OFFENCES = [
  ['a passage pair without its codex twin', { 'plugins/maister/skills/demo/SKILL.md': '# Demo\n\n<!-- claude-code -->\nOne.\n<!-- /claude-code -->\n<!-- copilot\nTwo.\n-->\n' },
    'FAIL: plugins/maister/skills/demo/SKILL.md:3: a passage marked for Claude Code or Copilot has no codex passage beside it'],
  ['a missing manifest', { 'dist/codex/.codex-plugin/plugin.json': null }, 'FAIL: dist/codex/.codex-plugin/plugin.json: the Codex manifest is missing'],
  ['a version Codex refuses', { 'dist/codex/.codex-plugin/plugin.json': '{"name": "maister", "version": "3.0 beta", "description": "for Codex", "skills": "./skills/", "hooks": "./hooks/hooks.json", "interface": {"displayName": "Maister"}}\n' },
    'FAIL: dist/codex/.codex-plugin/plugin.json: the version "3.0 beta" holds a character Codex refuses'],
  ['a .claude-plugin folder', { 'dist/codex/.claude-plugin/plugin.json': '{}\n' }, 'FAIL: dist/codex/.claude-plugin: the build holds .claude-plugin/, which Codex reads into duplicate or wrong entries'],
  ['a commands folder', { 'dist/codex/commands/work.md': '---\nname: work\n---\n' }, 'FAIL: dist/codex/commands: the build holds commands/, which Codex reads into duplicate or wrong entries'],
  ['a prefixed name', { 'dist/codex/agents/helper.md': '---\nname: maister:helper\n---\n' }, 'FAIL: dist/codex/agents/helper.md:2: the frontmatter name carries a prefix; Codex adds the plugin\'s own'],
  ['a slash command', { 'dist/codex/README.md': 'Type /maister:demo.\n' }, 'FAIL: dist/codex/README.md:1: names `/maister:`; on Codex a person types `$maister:<name>`'],
  ['CLAUDE.md', { 'dist/codex/agents/helper.md': '---\nname: helper\n---\nRead CLAUDE.md.\n' }, 'FAIL: dist/codex/agents/helper.md:4: names `CLAUDE.md`; Codex reads `AGENTS.md`'],
  ['--host=claude', { 'dist/codex/skills/demo/SKILL.md': '---\nname: demo\n---\nrun dispatch-model --host=claude\n' }, 'FAIL: dist/codex/skills/demo/SKILL.md:4: names `--host=claude`; dispatch-model would answer with Claude Code models'],
  ['the plugin-root variable', { 'dist/codex/skills/demo/SKILL.md': '---\nname: demo\n---\nnode ${CLAUDE_PLUGIN_ROOT}/x.mjs\n' }, 'FAIL: dist/codex/skills/demo/SKILL.md:4: names `${CLAUDE_PLUGIN_ROOT}`, which a Codex shell does not hold; write `<plugin root>`'],
  ['the Task tool', { 'dist/codex/skills/demo/SKILL.md': '---\nname: demo\n---\nDispatch it with the Task tool.\n' }, 'FAIL: dist/codex/skills/demo/SKILL.md:4: names the Task tool, which Codex has none of; an agent is one `spawn_agent` call'],
  ['subagent_type', { 'dist/codex/skills/demo/SKILL.md': '---\nname: demo\n---\n  subagent_type: "maister:demo"\n' }, 'FAIL: dist/codex/skills/demo/SKILL.md:4: names `subagent_type`, which `spawn_agent` does not take; Codex has no agent types'],
  ['run_in_background', { 'dist/codex/agents/helper.md': '---\nname: helper\n---\nEach call carries `run_in_background: false`.\n' }, 'FAIL: dist/codex/agents/helper.md:4: names `run_in_background`, which `spawn_agent` does not take'],
  ['EnterPlanMode', { 'dist/codex/skills/demo/SKILL.md': '---\nname: demo\n---\nCall `EnterPlanMode`.\n' }, 'FAIL: dist/codex/skills/demo/SKILL.md:4: names a Claude Code plan-mode tool, which Codex has none of'],
  ['ExitPlanMode', { 'dist/codex/skills/demo/SKILL.md': '---\nname: demo\n---\nCall `ExitPlanMode`.\n' }, 'FAIL: dist/codex/skills/demo/SKILL.md:4: names a Claude Code plan-mode tool, which Codex has none of'],
  ['WebFetch', { 'dist/codex/skills/demo/SKILL.md': '---\nname: demo\n---\nUse WebFetch.\n' }, 'FAIL: dist/codex/skills/demo/SKILL.md:4: names a Claude Code web tool; write "a web tool if the session offers one"'],
  ['AskUserQuestion', { 'dist/codex/skills/demo/SKILL.md': '---\nname: demo\n---\nAsk with AskUserQuestion.\n' }, 'FAIL: dist/codex/skills/demo/SKILL.md:4: names AskUserQuestion; Codex asks with `request_user_input`'],
  ['a host marker left', { 'dist/codex/skills/demo/SKILL.md': '---\nname: demo\n---\n<!-- codex\n' }, 'FAIL: dist/codex/skills/demo/SKILL.md:4: carries a host marker the build should have resolved'],
  ['a picker marker left', { 'dist/codex/skills/demo/SKILL.md': '---\nname: demo\n---\n<!-- plain-picker\n' }, 'FAIL: dist/codex/skills/demo/SKILL.md:4: carries a picker marker or the rich profile the build should have resolved'],
  ['a skill named that the build lacks', { 'dist/codex/README.md': 'Type `$maister:ghost`.\n' }, 'FAIL: dist/codex/README.md:1: `$maister:ghost` names no skill of the build'],
];

test('codex-variant-lint: the repository\'s Codex build passes, a clean scratch root passes, and each planted offence fails with its own line', t => {
  assert.deepEqual(codexLint(ROOT, codexRoot()), []);
  assert.deepEqual(codexLint(plant(t), undefined), []);
  for (const [name, files, line] of OFFENCES) {
    assert.deepEqual(codexLint(plant(t, files), undefined), [line], name);
  }
  // A fence holds text, never a passage.
  assert.deepEqual(passageGroups(['```', '<!-- claude-code -->', '```']), []);
});

test('browser-tool-lint reads the Codex manifest for MCP servers too', t => {
  const root = plant(t, { 'dist/codex/.codex-plugin/plugin.json': '{"name": "maister", "mcpServers": {}}\n' });
  assert.deepEqual(browserLint(root, path.join(root, 'dist/codex')), ['FAIL: dist/codex/.codex-plugin/plugin.json: the manifest declares MCP servers; the plugin ships none']);
  assert.deepEqual(browserLint(ROOT, codexRoot()), []);
});

// ---------------------------------------------------------------------------
// a run moved between trees, and the conventions marker on the Codex tree
// ---------------------------------------------------------------------------

test('a run frozen under the source tree and resumed under the Codex tree keeps its Claude Code delegation, while its pointer and dispatch row are Codex\'s', t => {
  const dev = scratch(t);
  const frozen = verb(['write-state', `--state=${dev.state}`], freezePatch({ definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } }).patch, { CLAUDE_PROJECT_DIR: dev.root });
  assert.equal(frozen.code, 0, frozen.stderr);
  const recorded = readState(dev).orchestrator.options.delegation;
  assert.match(recorded.source, /^claude /, 'Claude Code\'s delegation at the freeze');

  const shell = { CLAUDE_PROJECT_DIR: dev.root, CODEX_SESSION_ID: 'codex-session-1', CLAUDE_CODE_SESSION_ID: 'claude-session-1', HOME: dev.root, USERPROFILE: dev.root };
  const resumed = run(codexEngine(), ['resume-check', `--state=${dev.state}`, '--no-open'], undefined, shell);
  assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
  assert.deepEqual(readState(dev).orchestrator.options.delegation, recorded, 'the recorded delegation stays');
  const sessions = path.join(dev.root, '.maister/display/sessions');
  assert.ok(fs.existsSync(path.join(sessions, 'codex-session-1.json')), 'the pointer is named by Codex\'s own id');
  assert.equal(fs.existsSync(path.join(sessions, 'claude-session-1.json')), false, 'never by Claude Code\'s');

  const brief = run(codexEngine(), ['node-brief', `--state=${dev.state}`, '--node=gap-analysis'], undefined, shell);
  assert.equal(brief.code, 0, brief.stderr);
  const runs = brief.stdout.split('\n').find(line => line.startsWith('runs: '));
  assert.match(runs, /^runs: agent:gap-analyzer — spawn_agent with no agent type, definition .*agents[\\/]gap-analyzer\.md, model /);
  assert.ok(runs.includes(path.join(codexRoot(), 'agents', 'gap-analyzer.md')), 'the definition in the Codex tree');
  assert.doesNotMatch(brief.stdout, /Task tool as maister:/);
});

test('the Codex tree keeps no conventions marker: its own session points it at the run and every brief prints the rows whole', t => {
  const engine = codexEngine();
  const dev = scratch(t);
  const frozen = run(engine, ['write-state', `--state=${dev.state}`], freezePatch({ definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } }).patch, { CLAUDE_PROJECT_DIR: dev.root });
  assert.equal(frozen.code, 0, frozen.stderr);
  const shell = { CODEX_SESSION_ID: 'codex-session-2', CLAUDE_CODE_SESSION_ID: 'outer-session-2', HOME: dev.root, USERPROFILE: dev.root };
  const wrote = run(engine, ['write-state', `--state=${dev.state}`], { orchestrator: { options: { html_output: false } } }, shell);
  assert.equal(wrote.code, 0, wrote.stderr);
  const sessions = path.join(dev.root, '.maister/display/sessions');
  assert.deepEqual(fs.readdirSync(sessions).filter(name => name !== '.gitignore'), ['codex-session-2.json'], 'Codex\'s own variable names the pointer');
  const briefs = [0, 1].map(() => run(engine, ['node-brief', `--state=${dev.state}`, '--node=gap-analysis'], undefined, shell));
  for (const [i, result] of briefs.entries()) {
    assert.equal(result.code, 0, result.stderr);
    const head = result.stdout.slice(0, result.stdout.indexOf('\n\n')).split('\n');
    assert.ok(head.some(line => line.startsWith('convention (every step): ')), `brief ${i + 1} prints the every-step row whole`);
    assert.ok(!head.some(line => line.startsWith('conventions in force (')), `brief ${i + 1} names no row as shown`);
  }
  assert.equal(briefs[1].stdout, briefs[0].stdout, 'the second brief is the first, whole');
  assert.deepEqual(fs.readdirSync(sessions).filter(name => name.endsWith('.conventions')), [], 'no marker on Codex');
  // The source tree, Claude Code's, keeps one for the same run.
  const claude = verb(['node-brief', `--state=${dev.state}`, '--node=gap-analysis'], undefined, { CLAUDE_CODE_SESSION_ID: 'claude-session-2', HOME: dev.root, USERPROFILE: dev.root }, dev.root);
  assert.equal(claude.code, 0, claude.stderr);
  assert.ok(fs.existsSync(path.join(sessions, 'claude-session-2.conventions')));
});

test('the mockup drawing agent ships unprefixed with no tools line, and the studio dispatches it through spawn_agent with no background field', () => {
  const codex = codexRoot();
  const drawer = read(codex, 'agents/mockup-screen-drawer.md');
  assert.equal(frontName(drawer), 'mockup-screen-drawer');
  assert.doesNotMatch(/^---\n([\s\S]*?)\n---\n/.exec(drawer)[1], /^(tools|model):/m);
  const skill = squash(read(codex, 'skills/mockup-studio/SKILL.md'));
  assert.ok(skill.includes('dispatch one `maister:mockup-screen-drawer` agent per group through `spawn_agent`, with the model and effort `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=maister:mockup-screen-drawer --host=codex`'));
  assert.ok(skill.includes('Every group\'s result is awaited before `finish`: wait for each agent the turn started.'));
  assert.doesNotMatch(skill, /run_in_background|background field|foreground mode|A dispatch returns at once/);
});

test('a message a script prints names a command as each build\'s host types it: $maister: on Codex, /maister: on the others', async () => {
  const prefix = async root => (await import(pathToFileURL(path.join(root, 'lib/host.mjs')).href)).commandPrefix();
  assert.equal(await prefix(codexRoot()), '$maister:');
  for (const root of [path.join(ROOT, 'plugins/maister'), variantRoot(), agyRoot(), opencodeRoot()]) assert.equal(await prefix(root), '/maister:', root);
  const turn = read(codexRoot(), 'skills/mockup-studio/scripts/turn.mjs');
  assert.ok(turn.includes('as ${commandPrefix()}mockup-studio --turn'), 'the record-folder refusal names the command through it');
  assert.doesNotMatch(turn, /as \/maister:mockup-studio/);
});
