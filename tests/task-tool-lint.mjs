#!/usr/bin/env node
/**
 * The task-tool lint: no shipped file names Claude Code's task tools
 * (`TaskCreate`, `TaskUpdate`, `TaskList`, `TaskGet`) or its older `TodoWrite`.
 * Every host keeps a task list its own way, and some keep none, so shipped
 * prose says "the session's task list, if it has one" and leaves the tool to
 * the session. The source tree and each host build are read whole.
 *
 * Usage: `node tests/task-tool-lint.mjs [--root=<dir>] [--variant=<dir>]`.
 * The root holds `plugins/maister/` and defaults to this repository. The
 * variant is a host build (`make validate` names each build in turn), resolved
 * against the root; it defaults to `dist/copilot`. A source tree or default
 * variant that is absent is skipped; a variant named with `--variant` that
 * does not exist is a usage error.
 *
 * Output: one `FAIL: <path>:<line>: <reason>` line per finding, the path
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
const DEFAULT_VARIANT = 'dist/copilot';
const TOOLS = /\b(TaskCreate|TaskUpdate|TaskList|TaskGet|TodoWrite)\b/g;
export const REASON = "a Claude Code task tool, which other hosts do not have; say the session's task list, if it has one";

/** Every finding in the source tree under `root` and in the variant folder `variant`, as FAIL lines. */
export function lintRoot(root, variant = path.resolve(root, DEFAULT_VARIANT)) {
  const failures = [];
  for (const dir of [path.join(root, SOURCE), variant]) {
    if (!fs.existsSync(dir)) continue;
    for (const file of textFiles(dir)) {
      const shown = path.relative(root, file).split(path.sep).join('/');
      fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((text, i) => {
        for (const [, name] of text.matchAll(TOOLS)) failures.push(`FAIL: ${shown}:${i + 1}: names \`${name}\`, ${REASON}`);
      });
    }
  }
  return failures;
}

/** Every file under `dir` that reads as text, in a stable order. */
function textFiles(dir) {
  const files = [];
  for (const name of listDir(dir)) {
    const full = path.join(dir, name);
    const stat = fs.lstatSync(full);
    if (stat.isDirectory()) files.push(...textFiles(full));
    else if (stat.isFile() && !fs.readFileSync(full).includes(0)) files.push(full);
  }
  return files;
}

function isDir(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function listDir(dir) {
  try {
    return fs.readdirSync(dir).sort();
  } catch {
    return [];
  }
}

const USAGE = 'usage: node tests/task-tool-lint.mjs [--root=<dir>] [--variant=<dir>]';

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
  if (named !== null && !isDir(variant)) {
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
