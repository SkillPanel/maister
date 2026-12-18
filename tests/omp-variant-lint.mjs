#!/usr/bin/env node
/**
 * The oh-my-pi variant lint: what only the omp build must hold, beside the
 * shared lints `make validate` runs on every tree.
 *
 * - The package: `package.json` and `.claude-plugin/plugin.json`, JSON, both
 *   named `maister` at the source plugin's version (the second is omp's
 *   Claude-dialect marker); the package an ES module whose `main` and
 *   `omp.extensions` name an `extension.mjs` the tree ships.
 * - The stamps: `lib/host.mjs`'s `SHIPPED_HOST` and the guard's and the
 *   reminder's `HOOK_SHAPE` read `omp`.
 * - Files the build drops: `types/`, `tsconfig.json`, `hooks/hooks.json`, the
 *   Claude Code hooks module, the two question hooks and the post-compaction
 *   reminder, none of which runs on omp.
 * - The hook runtime: no `*.sh` and no `hooks.json` in `hooks/`, no
 *   `child_process` in a hook script, and `extension.mjs` starts only `node`
 *   with an argument list.
 * - The text of every `*.md` under `skills/`, `agents/` and `commands/`, and
 *   `README.md`: none of the other hosts' tool vocabulary, no host or picker
 *   marker left, no `--host=claude`, no agent named `maister:<agent>` (omp's
 *   task tool finds an agent by its bare name), and every `skill://` URI names
 *   a skill as omp registers it, by its frontmatter `name` (a placeholder
 *   opening with `maister:` passes).
 * - The source's passage twins: every group of host-marked passages that holds
 *   a Claude Code or a Copilot passage holds an `omp` one too, since the omp
 *   build keeps only its own and would otherwise lose the sentence the other
 *   hosts keep.
 *
 * Usage: `node tests/omp-variant-lint.mjs [--root=<dir>] [--variant=<dir>]`,
 * the variant defaulting to `dist/omp`. Output: one `FAIL: <path>[:<line>]:
 * <reason>` line per finding; exit 1 after every finding, 0 with none, 2 on a
 * usage error. Repository tooling, never shipped; `node:` builtins only.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { passageGroups } from './codex-variant-lint.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = 'plugins/maister';
const DEFAULT_VARIANT = 'dist/omp';
const HOOKS = ['block-destructive-commands', 'skill-invocation-reminder'];
const DROPPED = ['types', 'tsconfig.json', 'hooks/display.mjs', 'hooks/hooks.json', 'hooks/hand-over-question.mjs', 'hooks/record-question-outcome.mjs', 'hooks/post-compact-reminder.mjs'];

/** A line of text that no omp build carries, with the reason. */
const TEXT_CHECKS = [
  [/AskUserQuestion/, 'names AskUserQuestion; omp asks with its `ask` tool'],
  [/Skill\s+tool/, 'names the Skill tool; omp loads a skill by reading its `skill://` URI'],
  [/Task\s+[Tt]ool/, 'names the Task tool; omp dispatches an agent with its `task` tool'],
  [/subagent_type/, 'names `subagent_type`, a Claude Code field'],
  [/run_in_background/, 'names `run_in_background`, a Claude Code field'],
  [/WebFetch|WebSearch/, 'names a Claude Code web tool'],
  [/EnterPlanMode|ExitPlanMode/, 'names a Claude Code plan-mode tool, which omp has none of'],
  [/CLAUDE_PLUGIN_ROOT/, 'names `CLAUDE_PLUGIN_ROOT`, which an omp shell does not hold; write `<plugin root>`'],
  [/<command-name>/, 'names `<command-name>`, a Claude Code prompt tag'],
  [/\/plugin\s+(?:install|uninstall|marketplace)|copilot\s+plugin\s|codex\s+plugin\s/, 'gives another host\'s plugin install command'],
  [/\$maister:/, 'names `$maister:`, which is how a person types a skill on Codex'],
  [/spawn_agent/, 'names `spawn_agent`, which is Codex\'s dispatch'],
  [/request_user_input|ask_question|\bask_user\b/, 'names another host\'s question tool'],
  [/--host=claude/, 'asks dispatch-model for Claude Code\'s models; omp takes --host=omp'],
  [/^\s*<!--\s*\/?(?:claude-code|copilot|codex|agy|opencode|omp)(?:\s|-->|$)/, 'carries a host marker the build should have resolved'],
  [/rich-picker|plain-picker|--picker=rich/, 'carries a picker marker or the rich profile the build should have resolved'],
];

/** The extension module's calls that start a shell, as a pattern and its reason. */
const MODULE_CHECKS = [
  [/\bshell\s*:\s*true\b/, 'starts a process with `shell: true`'],
  [/\bexec(?:Sync|File|FileSync)?\s*\(/, 'calls `exec`, which starts a shell'],
  [/\bsh\s+-c\b/, 'runs `sh -c`'],
];

/** A SKILL.md's frontmatter `name`, or null. */
function skillName(file) {
  const found = /^---\r?\n(?:[^\n]*\r?\n)*?name:[ \t]*["']?([^"'\r\n]+?)["']?[ \t]*\r?\n/.exec(fs.readFileSync(file, 'utf8'));
  return found ? found[1] : null;
}

/** Every finding in the omp build `variant` under `root`, as FAIL lines. */
export function lintRoot(root, variant = path.resolve(root, DEFAULT_VARIANT)) {
  const failures = [];
  const fail = (file, line, reason) => {
    const shown = path.relative(root, file).split(path.sep).join('/');
    failures.push(`FAIL: ${shown}${line ? `:${line}` : ''}: ${reason}`);
  };

  // The package, the manifest and the stamps.
  const version = readJson(path.join(root, SOURCE, '.claude-plugin/plugin.json'))?.version;
  const pkgFile = path.join(variant, 'package.json');
  const pkg = readJson(pkgFile);
  if (pkg === undefined) fail(pkgFile, 0, 'the omp package.json is missing');
  else if (pkg === null) fail(pkgFile, 0, 'the omp package.json is not JSON');
  else {
    if (pkg.name !== 'maister') fail(pkgFile, 0, `the package is named ${JSON.stringify(pkg.name)}, not "maister"`);
    if (version !== undefined && pkg.version !== version) fail(pkgFile, 0, `the package version ${JSON.stringify(pkg.version)} is not the source version ${JSON.stringify(version)}`);
    if (pkg.type !== 'module') fail(pkgFile, 0, 'the package is not an ES module (`type: module`)');
    const extensions = Array.isArray(pkg.omp?.extensions) ? pkg.omp.extensions : [];
    if (extensions.length !== 1 || !/(^|\/)extension\.mjs$/.test(extensions[0])) fail(pkgFile, 0, 'the package\'s `omp.extensions` does not name extension.mjs alone; omp would load no module, or load it twice');
    else if (!fs.existsSync(path.join(variant, extensions[0]))) fail(pkgFile, 0, `\`omp.extensions\` names ${extensions[0]}, which the build does not ship`);
  }
  const manifestFile = path.join(variant, '.claude-plugin/plugin.json');
  const manifest = readJson(manifestFile);
  if (manifest === undefined) fail(manifestFile, 0, 'the plugin manifest is missing; omp would read the agents without the Claude dialect');
  else if (manifest === null) fail(manifestFile, 0, 'the plugin manifest is not JSON');
  else {
    if (manifest.name !== 'maister') fail(manifestFile, 0, `the manifest is named ${JSON.stringify(manifest.name)}, not "maister"`);
    if (version !== undefined && manifest.version !== version) fail(manifestFile, 0, `the manifest version ${JSON.stringify(manifest.version)} is not the source version ${JSON.stringify(version)}`);
  }
  const stamp = (file, pattern, what) => {
    const full = path.join(variant, file);
    if (!fs.existsSync(full)) return fail(full, 0, `${what}: the file is missing`);
    if (!pattern.test(fs.readFileSync(full, 'utf8'))) fail(full, 0, `${what} does not read omp`);
  };
  stamp('lib/host.mjs', /^export const SHIPPED_HOST = 'omp';$/m, 'SHIPPED_HOST');
  for (const hook of HOOKS) stamp(`hooks/${hook}.mjs`, /^const HOOK_SHAPE = 'omp';$/m, 'HOOK_SHAPE');

  // Files the build drops.
  for (const rel of DROPPED) {
    if (fs.existsSync(path.join(variant, rel))) fail(path.join(variant, rel), 0, 'the omp build ships this file, which it drops');
  }

  // The hook runtime.
  const hooksDir = path.join(variant, 'hooks');
  for (const name of listDir(hooksDir)) {
    const file = path.join(hooksDir, name);
    if (name.endsWith('.sh')) fail(file, 0, 'a shell hook is shipped; hooks are Node');
    if (name.endsWith('.mjs') && /child_process/.test(fs.readFileSync(file, 'utf8'))) fail(file, 0, 'a hook starts a process (`child_process`), which may need a shell');
  }
  const moduleFile = path.join(variant, 'extension.mjs');
  if (fs.existsSync(moduleFile)) {
    readLines(moduleFile).forEach((text, i) => {
      for (const [pattern, why] of MODULE_CHECKS) if (pattern.test(text)) fail(moduleFile, i + 1, `extension.mjs ${why}; it starts only \`node\` with an argument list`);
    });
  }

  // Text.
  const registered = new Set();
  for (const name of listDir(path.join(variant, 'skills'))) {
    const file = path.join(variant, 'skills', name, 'SKILL.md');
    if (fs.existsSync(file)) registered.add(skillName(file) ?? name);
  }
  const agents = new Set(listDir(path.join(variant, 'agents')).filter(name => name.endsWith('.md')).map(name => name.slice(0, -3)));
  const texts = [...markdown(path.join(variant, 'skills')), ...markdown(path.join(variant, 'agents')), ...markdown(path.join(variant, 'commands'))];
  if (fs.existsSync(path.join(variant, 'README.md'))) texts.push(path.join(variant, 'README.md'));
  for (const file of texts) {
    readLines(file).forEach((text, i) => {
      for (const [pattern, why] of TEXT_CHECKS) if (pattern.test(text)) fail(file, i + 1, why);
      for (const match of text.matchAll(/(^|[^/A-Za-z0-9_-])maister:([A-Za-z0-9_-]+)(?![\w-])/g)) {
        if (agents.has(match[2])) fail(file, i + 1, `\`maister:${match[2]}\` names an agent by a prefixed name, which omp's task tool does not find; write the bare name`);
      }
      for (const match of text.matchAll(/skill:\/\/([A-Za-z0-9:_\/\[\]<>-]+)/g)) {
        const ref = match[1];
        if (/[[<]/.test(ref) ? !ref.startsWith('maister:') : !registered.has(ref)) fail(file, i + 1, `\`skill://${ref}\` names no skill as omp registers it (its frontmatter name)`);
      }
    });
  }

  // The source's passage twins.
  const source = path.join(root, SOURCE);
  for (const file of [...markdown(path.join(source, 'skills')), ...markdown(path.join(source, 'agents'))]) {
    for (const group of passageGroups(readLines(file))) {
      if ((group.kinds.has('claude-code') || group.kinds.has('copilot')) && !group.kinds.has('omp')) fail(file, group.line, 'a passage marked for Claude Code or Copilot has no omp passage beside it');
    }
  }
  return failures;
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

const USAGE = 'usage: node tests/omp-variant-lint.mjs [--root=<dir>] [--variant=<dir>]';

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
