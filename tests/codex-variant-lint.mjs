#!/usr/bin/env node
/**
 * The Codex variant lint: what only the Codex build must hold, beside the
 * shared lints `make validate` runs on every tree.
 *
 * - The manifest: `.codex-plugin/plugin.json`, JSON, named `maister`, its
 *   version in the characters Codex takes (ASCII letters, digits, `.`, `+`,
 *   `_`, `-`), a description naming Codex, the skills folder and a display
 *   name, and the hooks file. No `.claude-plugin/` and no `commands/`: a
 *   plugin's commands become its skills, and a commands folder left in the
 *   tree is migrated by Codex into duplicate skills.
 * - The hooks file, `hooks/hooks.json`: the session-start reminder, the guard
 *   on Bash, and the hand-over and the outcome on `request_user_input`, and
 *   nothing else (no hooks module); each entry a shell string,
 *   `node "${PLUGIN_ROOT}/hooks/<script>.mjs"`, on a script the build ships —
 *   the one tree whose hooks are not in the exec form, since Codex drops
 *   `args`.
 * - Every skill and agent frontmatter `name` without a prefix: Codex adds the
 *   plugin's own.
 * - The text of every `*.md` under `skills/` and `agents/`, and `README.md`:
 *   no `/maister:` (a person types `$maister:<name>`), no `CLAUDE.md` (Codex
 *   reads `AGENTS.md`), no `--host=claude`, no `${CLAUDE_PLUGIN_ROOT}`, no
 *   Skill tool (a skill is read from its `SKILL.md`), no Task tool or
 *   `subagent_type` (an agent is one `spawn_agent` call), no
 *   `run_in_background` (`spawn_agent` takes no such field), no plan-mode tool,
 *   no WebFetch or WebSearch, no AskUserQuestion (Codex asks with
 *   `request_user_input`), and no host or picker marker left; every
 *   `$maister:<name>` names a skill of the build.
 * - In the source, every passage marked for Claude Code or Copilot has a
 *   `codex` passage beside it, so the Codex build, which keeps only Codex's,
 *   never loses the passage.
 *
 * Shipped code that legitimately holds these strings (the engine reading a
 * project's CLAUDE.md, the hooks reading CLAUDE_PLUGIN_ROOT) is not read: the
 * text checks are scoped to markdown, as the Copilot checks are.
 *
 * Usage: `node tests/codex-variant-lint.mjs [--root=<dir>] [--variant=<dir>]`.
 * The root holds `plugins/maister/` and defaults to this repository. The
 * variant is the Codex build, resolved against the root; it defaults to
 * `dist/codex`. A variant that does not exist is a usage error.
 *
 * Output: one `FAIL: <path>[:<line>]: <reason>` line per finding, the path
 * relative to the root. Exit 1 after printing every finding, 0 when there is
 * none, and 2 on a usage error.
 *
 * Repository tooling: it never ships under `plugins/`, and it sits outside
 * `tests/engine/` so `make test`'s glob never runs it as a test. Zero
 * dependencies, `node:` builtins only.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = 'plugins/maister';
const DEFAULT_VARIANT = 'dist/codex';

/** A line of text that no Codex build carries, with the reason. */
const TEXT_CHECKS = [
  [/\/maister:/, 'names `/maister:`; on Codex a person types `$maister:<name>`'],
  [/CLAUDE\.md/, 'names `CLAUDE.md`; Codex reads `AGENTS.md`'],
  [/--host=claude/, 'names `--host=claude`; dispatch-model would answer with Claude Code models'],
  [/\$\{CLAUDE_PLUGIN_ROOT\}/, 'names `${CLAUDE_PLUGIN_ROOT}`, which a Codex shell does not hold; write `<plugin root>`'],
  [/Skill\s+tool/, 'names the Skill tool, which Codex has none of; a skill is read from its `SKILL.md`'],
  [/Task\s+[Tt]ool/, 'names the Task tool, which Codex has none of; an agent is one `spawn_agent` call'],
  [/subagent_type/, 'names `subagent_type`, which `spawn_agent` does not take; Codex has no agent types'],
  [/run_in_background/, 'names `run_in_background`, which `spawn_agent` does not take'],
  [/EnterPlanMode|ExitPlanMode/, 'names a Claude Code plan-mode tool, which Codex has none of'],
  [/WebFetch|WebSearch/, 'names a Claude Code web tool; write "a web tool if the session offers one"'],
  [/AskUserQuestion/, 'names AskUserQuestion; Codex asks with `request_user_input`'],
  [/^\s*<!--\s*\/?(?:claude-code|copilot|codex|agy|opencode|omp)(?:\s|-->|$)/, 'carries a host marker the build should have resolved'],
  [/rich-picker|plain-picker|--picker=rich/, 'carries a picker marker or the rich profile the build should have resolved'],
];

/** The hooks the Codex build registers, as `<event>[ <matcher>] <script>`, and nothing else. */
const ALLOWED_HOOKS = [
  'SessionStart skill-invocation-reminder.mjs',
  'PreToolUse Bash block-destructive-commands.mjs',
  'PreToolUse request_user_input hand-over-question.mjs',
  'PostToolUse request_user_input record-question-outcome.mjs',
];
const HOOKS_FILE = './hooks/hooks.json';
/** A hook entry's command in shell form: Node on one script under the plugin root. */
const SHELL_ENTRY = /^node "\$\{PLUGIN_ROOT\}\/hooks\/[A-Za-z0-9_.-]+\.mjs"$/;

const HOST_OPEN = /^\s*<!--\s*(copilot|codex|agy|opencode|omp)\s*$/;
const CLAUDE_OPEN = /^\s*<!--\s*claude-code\s*-->\s*$/;
const CLAUDE_CLOSE = /^\s*<!--\s*\/claude-code\s*-->\s*$/;
const COMMENT_CLOSE = /^\s*-->\s*$/;

/** Every finding in the source tree under `root` and the Codex build `variant`, as FAIL lines. */
export function lintRoot(root, variant = path.resolve(root, DEFAULT_VARIANT)) {
  const failures = [];
  const fail = (file, line, reason) => {
    const shown = path.relative(root, file).split(path.sep).join('/');
    failures.push(`FAIL: ${shown}${line ? `:${line}` : ''}: ${reason}`);
  };

  // The manifest and the folders.
  const manifestFile = path.join(variant, '.codex-plugin/plugin.json');
  const manifest = readJson(manifestFile);
  if (manifest === undefined) fail(manifestFile, 0, 'the Codex manifest is missing');
  else if (manifest === null) fail(manifestFile, 0, 'the Codex manifest is not JSON');
  else {
    if (manifest.name !== 'maister') fail(manifestFile, 0, `the manifest is named ${JSON.stringify(manifest.name)}, not "maister"`);
    if (typeof manifest.version !== 'string' || !/^[A-Za-z0-9.+_-]+$/.test(manifest.version)) {
      fail(manifestFile, 0, `the version ${JSON.stringify(manifest.version)} holds a character Codex refuses`);
    }
    if (typeof manifest.description !== 'string' || !manifest.description.includes('Codex')) fail(manifestFile, 0, 'the description does not name Codex');
    if (manifest.skills !== './skills/') fail(manifestFile, 0, 'the manifest does not name the skills folder as "./skills/"');
    if (typeof manifest.interface?.displayName !== 'string' || !manifest.interface.displayName) fail(manifestFile, 0, 'the manifest has no interface.displayName');
  }
  for (const dir of ['.claude-plugin', 'commands']) {
    if (fs.existsSync(path.join(variant, dir))) fail(path.join(variant, dir), 0, `the build holds ${dir}/, which Codex reads into duplicate or wrong entries`);
  }
  if (manifest && manifest.hooks !== HOOKS_FILE) fail(manifestFile, 0, `the manifest does not name the hooks file as "${HOOKS_FILE}"`);
  lintHooks(variant, fail);

  // Names and text.
  const skills = new Set(listDir(path.join(variant, 'skills')).filter(name => fs.existsSync(path.join(variant, 'skills', name, 'SKILL.md'))));
  const named = [
    ...[...skills].map(name => path.join(variant, 'skills', name, 'SKILL.md')),
    ...listDir(path.join(variant, 'agents')).filter(name => name.endsWith('.md')).map(name => path.join(variant, 'agents', name)),
  ];
  for (const file of named) {
    const lines = readLines(file);
    if (lines[0] !== '---') continue;
    const end = lines.indexOf('---', 1);
    for (let i = 1; i < end; i++) {
      if (/^name:\s*\S*:/.test(lines[i])) fail(file, i + 1, 'the frontmatter name carries a prefix; Codex adds the plugin\'s own');
    }
  }
  const texts = [...markdown(path.join(variant, 'skills')), ...markdown(path.join(variant, 'agents'))];
  if (fs.existsSync(path.join(variant, 'README.md'))) texts.push(path.join(variant, 'README.md'));
  for (const file of texts) {
    readLines(file).forEach((text, i) => {
      for (const [pattern, why] of TEXT_CHECKS) if (pattern.test(text)) fail(file, i + 1, why);
      for (const [, name] of text.matchAll(/\$maister:([A-Za-z0-9_-]+)/g)) {
        if (!skills.has(name)) fail(file, i + 1, `\`$maister:${name}\` names no skill of the build`);
      }
    });
  }

  // The source's passage twins.
  const source = path.join(root, SOURCE);
  for (const file of [...markdown(path.join(source, 'skills')), ...markdown(path.join(source, 'agents'))]) {
    for (const group of passageGroups(readLines(file))) {
      if (!group.kinds.has('codex')) fail(file, group.line, 'a passage marked for Claude Code or Copilot has no codex passage beside it');
    }
  }
  return failures;
}

/**
 * The hooks file: exactly the four hooks the Codex build registers, each a
 * shell string that starts Node on a script the build ships (Codex drops an
 * exec-form entry's `args`), and no hooks module.
 */
function lintHooks(variant, fail) {
  const file = path.join(variant, 'hooks/hooks.json');
  const registry = readJson(file);
  if (registry === undefined) return fail(file, 0, 'the Codex build ships no hooks file');
  if (registry === null || typeof registry.hooks !== 'object' || registry.hooks === null) return fail(file, 0, 'the hooks file is not JSON with a hooks object');
  if (registry.modules !== undefined) fail(file, 0, 'the hooks file names a hooks module, which Codex does not load');
  const found = new Set();
  for (const [event, groups] of Object.entries(registry.hooks)) {
    for (const group of Array.isArray(groups) ? groups : []) {
      for (const entry of Array.isArray(group?.hooks) ? group.hooks : []) {
        const script = /hooks\/([A-Za-z0-9_.-]+\.mjs)/.exec(JSON.stringify(entry))?.[1] ?? '?';
        const key = [event, group.matcher, script].filter(Boolean).join(' ');
        if (!ALLOWED_HOOKS.includes(key)) {
          fail(file, 0, `${[event, group.matcher].filter(Boolean).join(' ')} runs ${script}, which is not one of the four hooks the Codex build registers`);
          continue;
        }
        found.add(key);
        if (entry?.type !== 'command' || entry.args !== undefined || entry.exec !== undefined || !SHELL_ENTRY.test(entry.command ?? '')) {
          fail(file, 0, `the ${event} entry is not \`node "\${PLUGIN_ROOT}/hooks/<script>.mjs"\` in shell form; Codex drops \`args\``);
        } else if (!fs.existsSync(path.join(variant, 'hooks', script))) fail(file, 0, `the ${event} entry runs ${script}, which the build does not ship`);
      }
    }
  }
  for (const key of ALLOWED_HOOKS) if (!found.has(key)) fail(file, 0, `the hooks file does not register ${key}`);
}

/**
 * The host passages of one file's lines, grouped: a passage that opens on the
 * line after another closes joins its group. Each group is
 * `{line, kinds}`, its first line counted from 1. A marker inside a fence is
 * text, as the engine's reader takes it.
 */
export function passageGroups(lines) {
  const groups = [];
  let open = null;
  let fence = null;
  let last = null;
  lines.forEach((text, i) => {
    const marker = /^\s*(`{3,}|~{3,})/.exec(text);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null;
      return;
    }
    if (open === null && marker) {
      fence = marker[1];
      return;
    }
    if (open === null) {
      const kind = CLAUDE_OPEN.test(text) ? 'claude-code' : HOST_OPEN.exec(text)?.[1] ?? null;
      if (!kind) return;
      if (last && last.end === i - 1) last.group.kinds.add(kind);
      else {
        last = { group: { line: i + 1, kinds: new Set([kind]) }, end: null };
        groups.push(last.group);
      }
      open = kind;
      return;
    }
    if ((open === 'claude-code' && CLAUDE_CLOSE.test(text)) || (open !== 'claude-code' && COMMENT_CLOSE.test(text))) {
      open = null;
      last.end = i;
    }
  });
  return groups;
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

const USAGE = 'usage: node tests/codex-variant-lint.mjs [--root=<dir>] [--variant=<dir>]';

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

// Node resolves symlinks in the main module's URL but not in argv[1], so the
// invoked path is resolved the same way before comparing; run through a
// symlinked directory (macOS /tmp is one) the script would otherwise do nothing.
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
