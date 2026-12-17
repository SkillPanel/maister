#!/usr/bin/env node
/**
 * The Antigravity CLI variant lint: what only the agy build must hold, beside
 * the shared lints `make validate` runs on every tree.
 *
 * - The manifest: `plugin.json` at the root, JSON, named `maister`, its
 *   description naming the Antigravity CLI and no key beyond the six the CLI
 *   reads. No `.claude-plugin/`, `.codex-plugin/`, `commands/` or
 *   `hooks/hooks.json`: the commands are skills, and the hooks file is at the
 *   root.
 * - The root `hooks.json`: exactly the four named hooks, each command
 *   `node ./hooks/<script>.mjs` on a script the build ships, no `modules`,
 *   `args` or `exec`. Every hook script says `HOOK_SHAPE = 'agy'`, the three
 *   hooks this host does not run are absent, and `lib/host.mjs` stamps `agy`.
 * - Names: no skill or agent `name:` carries a prefix, and every
 *   `/maister:<name>` names a skill of the build.
 * - The text of every `*.md` under `skills/` and `agents/`, and `README.md`:
 *   no other host's tools, no bare `@.maister/docs/INDEX.md` import (the
 *   docs-manager validation line that names the bare form is skipped), no
 *   `maister:`-prefixed `TypeName`, and no host or picker marker left.
 * - Skill bodies: each under 24,000 bytes, every split pointer naming an
 *   existing continuation file, every continuation file named by one pointer.
 * - Agents: no `model:` line, one `tools:` line of the six granted names,
 *   `invoke_subagent` on the two runners and nowhere else, `manage_task` and
 *   `schedule` on the test suite runner and nowhere else.
 * - In the source, every passage marked for Claude Code or Copilot has an
 *   `agy` passage beside it, so the agy build, which keeps only that host's,
 *   never loses the passage.
 *
 * Usage: `node tests/agy-variant-lint.mjs [--root=<dir>] [--variant=<dir>]`.
 * The root holds `plugins/maister/` and defaults to this repository. The
 * variant is the agy build, resolved against the root; it defaults to
 * `dist/agy`. A variant that does not exist is a usage error.
 *
 * Output: one `FAIL: <path>[:<line>]: <reason>` line per finding, the path
 * relative to the root with forward slashes. Exit 1 after printing every
 * finding, 0 when there is none, and 2 on a usage error.
 *
 * Repository tooling: it never ships under `plugins/`, and it sits outside
 * `tests/engine/` so `make test`'s glob never runs it as a test. Zero
 * dependencies, `node:` builtins only.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { passageGroups } from './codex-variant-lint.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = 'plugins/maister';
const DEFAULT_VARIANT = 'dist/agy';
const BODY_LIMIT = 24000;

/** A line of text that no agy build carries, with the reason. */
const TEXT_CHECKS = [
  [/CLAUDE\.md/, 'names `CLAUDE.md`; this host reads its own instructions file'],
  [/--host=claude/, 'names `--host=claude`; dispatch-model would answer with Claude Code models'],
  [/\$\{CLAUDE_PLUGIN_ROOT\}/, 'names `${CLAUDE_PLUGIN_ROOT}`; write `<plugin root>`'],
  [/Skill\s+tool/, 'names the Skill tool, which this host has none of; a skill is read from its `SKILL.md`'],
  [/Task\s+[Tt]ool/, 'names the Task tool, which this host has none of; an agent is one `invoke_subagent` call'],
  [/subagent_type/, 'names `subagent_type`; the call names `TypeName`'],
  [/run_in_background/, 'names `run_in_background`, which `invoke_subagent` does not take'],
  [/spawn_agent/, 'names `spawn_agent`, a Codex tool'],
  [/request_user_input/, 'names `request_user_input`, a Codex tool; this host asks with `ask_question`'],
  [/\$maister:/, 'names `$maister:`, which only Codex takes'],
  [/EnterPlanMode|ExitPlanMode/, 'names a Claude Code plan-mode tool, which this host has none of'],
  [/WebFetch|WebSearch/, 'names a Claude Code web tool; write "a web tool if the session offers one"'],
  [/AskUserQuestion/, 'names AskUserQuestion; this host asks with `ask_question`'],
  [/TypeName[:\s`"]+maister:/, 'gives a `TypeName` a `maister:` prefix; the name is the agent\'s bare name'],
  [/^\s*<!--\s*\/?(?:claude-code|copilot|codex|agy|omp)(?:\s|-->|$)/, 'carries a host marker the build should have resolved'],
  [/rich-picker|plain-picker|--picker=rich/, 'carries a picker marker or the rich profile the build should have resolved'],
];
const BARE_IMPORT = /@\.maister\/docs\/INDEX\.md/;
const BARE_IMPORT_WARNING = 'Warn if it uses a bare @';

const GRANTED = ['read_file', 'write_file', 'edit_file', 'run_command', 'search_web'];
const RUNNERS = ['implementation-runner', 'verification-runner'];
/** The agents that wait on a background task by ending their turn, and the tools that lets them watch and stop it. */
const WAITING = { 'test-suite-runner': ['manage_task', 'schedule'] };
const MANIFEST_KEYS = ['author', 'description', 'homepage', 'name', 'repository', 'version'];

/** The four hooks the agy build registers: name, event, the matcher of each of its groups and script. */
const HOOKS = {
  'maister-session-start': { event: 'SessionStart', matchers: [null], script: 'skill-invocation-reminder' },
  'maister-guard': { event: 'PreToolUse', matchers: ['run_command', 'manage_task'], script: 'block-destructive-commands' },
  'maister-question-hand-over': { event: 'PreToolUse', matchers: ['ask_question'], script: 'hand-over-question' },
  'maister-question-outcome': { event: 'PostToolUse', matchers: ['ask_question'], script: 'record-question-outcome' },
};
const ABSENT_HOOKS = ['display.mjs', 'post-compact-reminder.mjs', 'edition-check.mjs'];
const HOOK_COMMAND = /^node \.\/hooks\/([A-Za-z0-9_.-]+)\.mjs$/;

const POINTER = /This section is in its own file because this host loads at most 24,000 bytes of a skill: read `<plugin root>\/skills\/([a-z0-9-]+)\/references\/([A-Za-z0-9._-]+)\.md`/g;
const CONTINUATION = /^This file is part of `<plugin root>\/skills\/([a-z0-9-]+)\/SKILL\.md`, moved whole by the build/;

/** Every finding in the source tree under `root` and the agy build `variant`, as FAIL lines. */
export function lintRoot(root, variant = path.resolve(root, DEFAULT_VARIANT)) {
  const failures = [];
  const fail = (file, line, reason) => {
    const shown = path.relative(root, file).split(path.sep).join('/');
    failures.push(`FAIL: ${shown}${line ? `:${line}` : ''}: ${reason}`);
  };

  // The manifest and the folders.
  const manifestFile = path.join(variant, 'plugin.json');
  const manifest = readJson(manifestFile);
  if (manifest === undefined) fail(manifestFile, 0, 'the agy manifest is missing');
  else if (manifest === null || typeof manifest !== 'object') fail(manifestFile, 0, 'the agy manifest is not JSON');
  else {
    if (manifest.name !== 'maister') fail(manifestFile, 0, `the manifest is named ${JSON.stringify(manifest.name)}, not "maister"`);
    if (typeof manifest.description !== 'string' || !manifest.description.includes('Antigravity CLI')) fail(manifestFile, 0, 'the description does not name the Antigravity CLI');
    for (const key of Object.keys(manifest)) if (!MANIFEST_KEYS.includes(key)) fail(manifestFile, 0, `the manifest carries the key ${JSON.stringify(key)}, beyond the six the CLI reads`);
  }
  for (const gone of ['.claude-plugin', '.codex-plugin', 'commands', 'hooks/hooks.json']) {
    if (fs.existsSync(path.join(variant, gone))) fail(path.join(variant, gone), 0, `the build holds ${gone}, which this host does not read`);
  }
  lintHooks(variant, fail);

  // Names and text.
  const skills = new Set(listDir(path.join(variant, 'skills')).filter(name => fs.existsSync(path.join(variant, 'skills', name, 'SKILL.md'))));
  const skillFiles = [...skills].map(name => path.join(variant, 'skills', name, 'SKILL.md'));
  const agentFiles = listDir(path.join(variant, 'agents')).filter(name => name.endsWith('.md')).map(name => path.join(variant, 'agents', name));
  for (const file of [...skillFiles, ...agentFiles]) {
    const lines = readLines(file);
    if (lines[0] !== '---') continue;
    const end = lines.indexOf('---', 1);
    for (let i = 1; i < end; i++) {
      if (/^name:\s*\S*:/.test(lines[i])) fail(file, i + 1, 'the frontmatter name carries a prefix; the host adds the plugin\'s own');
    }
  }
  const texts = [...markdown(path.join(variant, 'skills')), ...markdown(path.join(variant, 'agents'))];
  if (fs.existsSync(path.join(variant, 'README.md'))) texts.push(path.join(variant, 'README.md'));
  for (const file of texts) {
    readLines(file).forEach((text, i) => {
      for (const [pattern, why] of TEXT_CHECKS) if (pattern.test(text)) fail(file, i + 1, why);
      if (BARE_IMPORT.test(text) && !text.includes(BARE_IMPORT_WARNING)) fail(file, i + 1, 'names the bare `@.maister/docs/INDEX.md` import, which this host does not expand');
      for (const [, name] of text.matchAll(/\/maister:([A-Za-z0-9_-]+)/g)) {
        if (!skills.has(name)) fail(file, i + 1, `\`/maister:${name}\` names no skill of the build`);
      }
    });
  }

  lintSkillBodies(variant, skillFiles, fail);
  lintAgents(agentFiles, fail);

  // The source's passage twins.
  const source = path.join(root, SOURCE);
  for (const file of [...markdown(path.join(source, 'skills')), ...markdown(path.join(source, 'agents'))]) {
    for (const group of passageGroups(readLines(file))) {
      if ((group.kinds.has('claude-code') || group.kinds.has('copilot')) && !group.kinds.has('agy')) fail(file, group.line, 'a passage marked for Claude Code or Copilot has no agy passage beside it');
    }
  }
  return failures;
}

/** The root hooks file, the hook scripts and the host stamp. */
function lintHooks(variant, fail) {
  const file = path.join(variant, 'hooks.json');
  const registry = readJson(file);
  if (registry === undefined) fail(file, 0, 'the agy build ships no root hooks file');
  else if (registry === null || typeof registry !== 'object' || Array.isArray(registry)) fail(file, 0, 'the hooks file is not a JSON object');
  else {
    if (registry.modules !== undefined) fail(file, 0, 'the hooks file names a hooks module, which this host does not load');
    for (const name of Object.keys(registry)) if (!HOOKS[name]) fail(file, 0, `the hooks file registers ${JSON.stringify(name)}, which is not one of the four hooks the agy build registers`);
    for (const [name, want] of Object.entries(HOOKS)) {
      const hook = registry[name];
      if (hook === undefined) {
        fail(file, 0, `the hooks file does not register ${name}`);
        continue;
      }
      const groups = hook?.[want.event];
      if (!Array.isArray(groups) || Object.keys(hook).length !== 1) {
        fail(file, 0, `${name} is not a lone ${want.event} entry`);
        continue;
      }
      const matchers = groups.map(group => group?.matcher ?? null);
      if (JSON.stringify(matchers) !== JSON.stringify(want.matchers)) fail(file, 0, `${name} matches ${JSON.stringify(matchers)}, not ${JSON.stringify(want.matchers)}`);
      const entries = [];
      for (const group of groups) {
        const held = group && Array.isArray(group.hooks) ? group.hooks : [group];
        if (held.length !== 1) fail(file, 0, `${name} holds ${held.length} entries under one matcher, not one`);
        entries.push(...held);
      }
      for (const entry of entries) {
        const script = HOOK_COMMAND.exec(entry?.command ?? '')?.[1];
        if (entry?.type !== 'command' || entry.args !== undefined || entry.exec !== undefined || !script) {
          fail(file, 0, `${name} is not \`node ./hooks/<script>.mjs\` in command form`);
        } else if (script !== want.script) fail(file, 0, `${name} runs ${script}, not ${want.script}`);
        else if (!fs.existsSync(path.join(variant, 'hooks', `${script}.mjs`))) fail(file, 0, `${name} runs ${script}, which the build does not ship`);
      }
    }
  }
  for (const gone of ABSENT_HOOKS) {
    if (fs.existsSync(path.join(variant, 'hooks', gone))) fail(path.join(variant, 'hooks', gone), 0, `the build ships ${gone}, which this host does not run`);
  }
  for (const name of listDir(path.join(variant, 'hooks')).filter(each => each.endsWith('.mjs'))) {
    const script = path.join(variant, 'hooks', name);
    if (!/^const HOOK_SHAPE = 'agy';$/m.test(fs.readFileSync(script, 'utf8'))) fail(script, 0, 'does not say HOOK_SHAPE = \'agy\'');
  }
  const host = path.join(variant, 'lib/host.mjs');
  if (!fs.existsSync(host)) fail(host, 0, 'the build ships no lib/host.mjs');
  else if (!/SHIPPED_HOST\s*=\s*'agy'/.test(fs.readFileSync(host, 'utf8'))) fail(host, 0, 'does not stamp the host `agy`');
}

/** Each skill body under the cap, each pointer on a file, each continuation file on one pointer. */
function lintSkillBodies(variant, skillFiles, fail) {
  for (const file of skillFiles) {
    const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    const front = /^---\n[\s\S]*?\n---\n/.exec(text);
    const body = text.slice(front ? front[0].length : 0);
    const size = Buffer.byteLength(body, 'utf8');
    if (size >= BODY_LIMIT) fail(file, 0, `the body is ${size} bytes; this host loads at most ${BODY_LIMIT}`);
    const skill = path.basename(path.dirname(file));
    const named = new Map();
    for (const [, owner, slug] of body.matchAll(POINTER)) {
      const target = path.join(variant, 'skills', owner, 'references', `${slug}.md`);
      named.set(target, (named.get(target) ?? 0) + 1);
      if (!fs.existsSync(target)) fail(file, 0, `a split pointer names references/${slug}.md, which the build does not hold`);
    }
    for (const [target, count] of named) if (count > 1) fail(file, 0, `${count} pointers name ${path.relative(variant, target).split(path.sep).join('/')}`);
    const dir = path.join(variant, 'skills', skill, 'references');
    for (const name of listDir(dir).filter(each => each.endsWith('.md'))) {
      const continuation = path.join(dir, name);
      if (!CONTINUATION.test(readLines(continuation)[0] ?? '')) continue;
      if (!named.has(continuation)) fail(continuation, 0, 'is a continuation file no pointer of its skill names');
    }
  }
}

/** The agents: no model, one tools line of granted names, invoke_subagent on the runners alone. */
function lintAgents(agentFiles, fail) {
  for (const file of agentFiles) {
    const agent = path.basename(file, '.md');
    const lines = readLines(file);
    if (lines[0] !== '---') continue;
    const end = lines.indexOf('---', 1);
    const front = lines.slice(1, end < 0 ? lines.length : end);
    if (front.some(line => /^model:/.test(line))) fail(file, 0, 'carries a `model:` line, which makes the CLI skip the agent');
    const tools = front.filter(line => /^tools:/.test(line));
    if (tools.length !== 1) {
      fail(file, 0, `has ${tools.length} \`tools:\` lines, not one`);
      continue;
    }
    const names = /^tools:\s*\[(.*)\]\s*$/.exec(tools[0])?.[1].split(',').map(each => each.trim()).filter(Boolean);
    if (!names) {
      fail(file, 0, 'its `tools:` line is not a bracketed list');
      continue;
    }
    const allowed = [...GRANTED, ...(RUNNERS.includes(agent) ? ['invoke_subagent'] : []), ...(WAITING[agent] ?? [])];
    for (const name of names) if (!allowed.includes(name)) fail(file, 0, `its tools line names ${name}, which is not granted to ${agent}`);
    if (RUNNERS.includes(agent) && !names.includes('invoke_subagent')) fail(file, 0, 'a runner without `invoke_subagent` cannot dispatch');
    for (const name of WAITING[agent] ?? []) if (!names.includes(name)) fail(file, 0, `without \`${name}\` it cannot tell a hung background task or stop one`);
  }
}

function* markdown(dir) {
  for (const name of listDir(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) yield* markdown(full);
    else if (name.endsWith('.md')) yield full;
  }
}

function readLines(file) {
  return fs.readFileSync(file, 'utf8').split(/\r?\n/);
}

function readJson(file) {
  if (!fs.existsSync(file)) return undefined;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function listDir(dir) {
  try {
    return fs.readdirSync(dir).sort();
  } catch {
    return [];
  }
}

function isDir(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

const USAGE = 'usage: node tests/agy-variant-lint.mjs [--root=<dir>] [--variant=<dir>]';

function main(argv) {
  let root = REPO;
  let named = null;
  for (const arg of argv) {
    if (arg.startsWith('--root=') && arg.length > '--root='.length) root = path.resolve(arg.slice('--root='.length));
    else if (arg.startsWith('--variant=') && arg.length > '--variant='.length) named = arg.slice('--variant='.length);
    else {
      process.stderr.write(`${USAGE} (unknown argument ${arg})\n`);
      return 2;
    }
  }
  const variant = path.resolve(root, named ?? DEFAULT_VARIANT);
  if (!isDir(variant)) {
    process.stderr.write(`${USAGE} (the variant folder ${variant} does not exist; run make build)\n`);
    return 2;
  }
  const failures = lintRoot(root, variant);
  for (const line of failures) process.stdout.write(`${line}\n`);
  return failures.length ? 1 : 0;
}

// Resolved the way Node resolves the main module, so a symlinked path still runs.
function invokedPath(arg) {
  try {
    return fs.realpathSync(arg);
  } catch {
    return path.resolve(arg);
  }
}

if (process.argv[1] && invokedPath(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
