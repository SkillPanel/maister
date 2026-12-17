#!/usr/bin/env node
/**
 * The opencode variant lint: what only the opencode build must hold, beside
 * the shared lints `make validate` runs on every tree.
 *
 * - The package: `package.json` and `.claude-plugin/plugin.json`, JSON, both
 *   named `maister` at the source plugin's version; the package an ES module
 *   (`type: module`) whose `main` names a `plugin.mjs` the tree ships.
 * - The stamps: `lib/host.mjs`'s `SHIPPED_HOST` and each hook script's
 *   `HOOK_SHAPE` read `opencode`.
 * - Files the build drops: `types/`, `tsconfig.json`, and the hooks the plugin
 *   module replaces (`hooks/display.mjs`, `hooks/post-compact-reminder.mjs`,
 *   `hooks/edition-check.mjs`, `hooks/hooks.json`).
 * - The hook runtime: no `*.sh` and no `hooks.json` in `hooks/`, and no
 *   `child_process` in a hook script. `plugin.mjs` starts only `node` with an
 *   argument list: no `shell: true`, no `exec` or `execSync` call, no `bash`
 *   and no `sh -c`.
 * - The text of every `*.md` under `skills/`, `agents/` and `commands/`, and
 *   `README.md`: none of the Claude Code, Copilot or Codex vocabulary
 *   (AskUserQuestion, the Skill and Task tools, `subagent_type`,
 *   `run_in_background`, the plan-mode and web tools, `CLAUDE.md`,
 *   `CLAUDE_PLUGIN_ROOT`, `<command-name>`, a plugin install command,
 *   `$maister:`, `spawn_agent`, `request_user_input`), no host or picker
 *   marker left, and no `maister:<skill>` outside a frontmatter `name:` line
 *   or a `/maister:<name>` command (`/maister:<name>` is how a person starts a
 *   workflow on opencode and passes).
 *
 * Shipped code that legitimately holds these strings (the engine reading a
 * project's CLAUDE.md, the hooks reading CLAUDE_PLUGIN_ROOT) is not read: the
 * text checks are scoped to markdown, as the Codex and Copilot checks are.
 *
 * Usage: `node tests/opencode-variant-lint.mjs [--root=<dir>] [--variant=<dir>]`.
 * The root holds `plugins/maister/` and defaults to this repository. The
 * variant is the opencode build, resolved against the root; it defaults to
 * `dist/opencode`. A variant that does not exist is a usage error.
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
const DEFAULT_VARIANT = 'dist/opencode';
const HOOKS = ['block-destructive-commands', 'hand-over-question', 'record-question-outcome', 'skill-invocation-reminder'];
const DROPPED = ['types', 'tsconfig.json', 'hooks/display.mjs', 'hooks/post-compact-reminder.mjs', 'hooks/edition-check.mjs', 'hooks/hooks.json'];

/** A line of text that no opencode build carries, with the reason. */
const TEXT_CHECKS = [
  [/AskUserQuestion/, 'names AskUserQuestion; opencode asks with its `question` tool'],
  [/Skill\s+tool/, 'names the Skill tool; opencode loads a skill with its skill tool'],
  [/Task\s+[Tt]ool/, 'names the Task tool; opencode dispatches an agent with its subagent tool'],
  [/subagent_type/, 'names `subagent_type`, a Claude Code field'],
  [/run_in_background/, 'names `run_in_background`, a Claude Code field'],
  [/WebFetch|WebSearch/, 'names a Claude Code web tool; write "a web tool if the session offers one"'],
  [/EnterPlanMode|ExitPlanMode/, 'names a Claude Code plan-mode tool, which opencode has none of'],
  [/CLAUDE\.md/, 'names `CLAUDE.md`; opencode reads `AGENTS.md`'],
  [/CLAUDE_PLUGIN_ROOT/, 'names `CLAUDE_PLUGIN_ROOT`, which an opencode shell does not hold; write `<plugin root>`'],
  [/<command-name>/, 'names `<command-name>`, a Claude Code prompt tag'],
  [/\/plugin\s+(?:install|uninstall|marketplace)|copilot\s+plugin\s|codex\s+plugin\s/, 'gives a Claude Code, Copilot or Codex plugin install command'],
  [/\$maister:/, 'names `$maister:`, which is how a person types a skill on Codex'],
  [/spawn_agent/, 'names `spawn_agent`, which is Codex\'s dispatch'],
  [/request_user_input/, 'names `request_user_input`, which is Codex\'s question tool'],
  [/^\s*<!--\s*\/?(?:claude-code|copilot|codex|opencode|omp)(?:\s|-->|$)/, 'carries a host marker the build should have resolved'],
  [/rich-picker|plain-picker|--picker=rich/, 'carries a picker marker or the rich profile the build should have resolved'],
];

/** The plugin module's calls that start a shell, as a pattern and its reason. */
const MODULE_CHECKS = [
  [/\bshell\s*:\s*true\b/, 'starts a process with `shell: true`'],
  [/\bexec(?:Sync|File|FileSync)?\s*\(/, 'calls `exec`, which starts a shell'],
  [/\bbash\b/, 'names `bash`'],
  [/\bsh\s+-c\b/, 'runs `sh -c`'],
];

/** Every finding in the opencode build `variant` under `root`, as FAIL lines. */
export function lintRoot(root, variant = path.resolve(root, DEFAULT_VARIANT)) {
  const failures = [];
  const fail = (file, line, reason) => {
    const shown = path.relative(root, file).split(path.sep).join('/');
    failures.push(`FAIL: ${shown}${line ? `:${line}` : ''}: ${reason}`);
  };

  // The package, the manifest and the stamps.
  const sourceManifest = readJson(path.join(root, SOURCE, '.claude-plugin/plugin.json'));
  const version = sourceManifest?.version;
  const pkgFile = path.join(variant, 'package.json');
  const pkg = readJson(pkgFile);
  if (pkg === undefined) fail(pkgFile, 0, 'the opencode package.json is missing');
  else if (pkg === null) fail(pkgFile, 0, 'the opencode package.json is not JSON');
  else {
    if (pkg.name !== 'maister') fail(pkgFile, 0, `the package is named ${JSON.stringify(pkg.name)}, not "maister"`);
    if (version !== undefined && pkg.version !== version) fail(pkgFile, 0, `the package version ${JSON.stringify(pkg.version)} is not the source version ${JSON.stringify(version)}`);
    if (pkg.type !== 'module') fail(pkgFile, 0, 'the package is not an ES module (`type: module`)');
    if (typeof pkg.main !== 'string' || !/(^|\/)plugin\.mjs$/.test(pkg.main)) fail(pkgFile, 0, 'the package `main` does not name plugin.mjs');
    else if (!fs.existsSync(path.join(variant, pkg.main))) fail(pkgFile, 0, `the package \`main\` names ${pkg.main}, which the build does not ship`);
  }
  const manifestFile = path.join(variant, '.claude-plugin/plugin.json');
  const manifest = readJson(manifestFile);
  if (manifest === undefined) fail(manifestFile, 0, 'the plugin manifest is missing');
  else if (manifest === null) fail(manifestFile, 0, 'the plugin manifest is not JSON');
  else {
    if (manifest.name !== 'maister') fail(manifestFile, 0, `the manifest is named ${JSON.stringify(manifest.name)}, not "maister"`);
    if (version !== undefined && manifest.version !== version) fail(manifestFile, 0, `the manifest version ${JSON.stringify(manifest.version)} is not the source version ${JSON.stringify(version)}`);
  }
  const stamp = (file, pattern, what) => {
    const full = path.join(variant, file);
    if (!fs.existsSync(full)) return fail(full, 0, `${what}: the file is missing`);
    if (!pattern.test(fs.readFileSync(full, 'utf8'))) fail(full, 0, `${what} does not read opencode`);
  };
  stamp('lib/host.mjs', /^export const SHIPPED_HOST = 'opencode';$/m, 'SHIPPED_HOST');
  for (const hook of HOOKS) stamp(`hooks/${hook}.mjs`, /^const HOOK_SHAPE = 'opencode';$/m, 'HOOK_SHAPE');

  // Files the build drops.
  for (const rel of DROPPED) {
    if (fs.existsSync(path.join(variant, rel))) fail(path.join(variant, rel), 0, 'the opencode build ships this file, which it drops');
  }

  // The hook runtime.
  const hooksDir = path.join(variant, 'hooks');
  for (const name of listDir(hooksDir)) {
    const file = path.join(hooksDir, name);
    if (name.endsWith('.sh')) fail(file, 0, 'a shell hook is shipped; hooks are Node');
    if (name === 'hooks.json') fail(file, 0, 'the opencode build registers its hooks in plugin.mjs, not a hooks.json');
    if (name.endsWith('.mjs') && /child_process/.test(fs.readFileSync(file, 'utf8'))) fail(file, 0, 'a hook starts a process (`child_process`), which may need a shell');
  }
  const moduleFile = path.join(variant, 'plugin.mjs');
  if (fs.existsSync(moduleFile)) lintModule(moduleFile, fail);

  // Text.
  const skills = new Set(listDir(path.join(variant, 'skills')).filter(name => fs.existsSync(path.join(variant, 'skills', name, 'SKILL.md'))));
  const texts = [...markdown(path.join(variant, 'skills')), ...markdown(path.join(variant, 'agents')), ...markdown(path.join(variant, 'commands'))];
  if (fs.existsSync(path.join(variant, 'README.md'))) texts.push(path.join(variant, 'README.md'));
  for (const file of texts) {
    const lines = readLines(file);
    const frontmatter = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
    lines.forEach((text, i) => {
      for (const [pattern, why] of TEXT_CHECKS) if (pattern.test(text)) fail(file, i + 1, why);
      if (i <= frontmatter && /^name:/.test(text)) return;
      // A `/maister:<name>` is a command a person types; any other `maister:<skill>` is a prefix opencode has no use for.
      for (const match of text.matchAll(/(^|[^/A-Za-z0-9_-])maister:([A-Za-z0-9_-]+)/g)) {
        if (skills.has(match[2])) fail(file, i + 1, `\`maister:${match[2]}\` is a prefixed skill name; write the bare name, or \`/maister:${match[2]}\` for the command`);
      }
    });
  }
  return failures;
}

/** The plugin module starts only `node` with an argument list. */
function lintModule(file, fail) {
  readLines(file).forEach((text, i) => {
    for (const [pattern, why] of MODULE_CHECKS) if (pattern.test(text)) fail(file, i + 1, `plugin.mjs ${why}; it starts only \`node\` with an argument list`);
  });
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

const USAGE = 'usage: node tests/opencode-variant-lint.mjs [--root=<dir>] [--variant=<dir>]';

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
    process.stderr.write(`${USAGE} (the variant folder ${variant.split(path.sep).join('/')} does not exist; run make build)\n`);
    return 2;
  }
  const failures = lintRoot(root, variant);
  for (const line of failures) process.stdout.write(`${line}\n`);
  return failures.length ? 1 : 0;
}

// Node resolves symlinks in the main module's URL but not in argv[1], so the
// invoked path is resolved the same way before comparing.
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
