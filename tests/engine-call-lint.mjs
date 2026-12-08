#!/usr/bin/env node
/**
 * The engine-call lint: an engine call is run alone. A session that pipes
 * `workflow.mjs <verb>` into `head`, adds `2>&1`, redirects it to a file,
 * chains it with `&&` or `;`, or wraps it in a substitution loses what the
 * call printed (a cut output drops lines it then fetches again), is drawn in
 * full where the Claude Code display module folds a lone engine call to one
 * line, and may be refused where one plain command passes. The rule that says
 * so, `RULE`, is copied byte for byte into the places a session learns it.
 *
 * What it checks:
 *
 * - The copies. In the source tree the workflow engine's skill, both
 *   session-start reminders and the two runner agents hold `RULE`; in a build,
 *   its engine skill, its session-start reminder and its two runner agents (no
 *   build ships the post-compaction reminder). A
 *   copy that drifted, or a build rewrite that reached it, fails.
 * - The examples. Every markdown file of the source tree and the build: each
 *   inline code span (read across a paragraph's line breaks) and each line of
 *   a fenced block that invokes the engine (`node …workflow.mjs`, or
 *   `workflow.mjs <verb>`) must be that call alone. A trailing here-string
 *   (`<<< '…'`), `<placeholders>`, quoted values and `${VARIABLE}`s are read
 *   as values; anything left that pipes, redirects, chains, wraps or runs in
 *   the background, or anything before the call itself (a `cd`, an assignment,
 *   a wrapping command), fails.
 *
 * Usage: `node tests/engine-call-lint.mjs [--root=<dir>] [--variant=<dir>]`.
 * The root holds `plugins/maister/` and defaults to this repository. The
 * variant is a build, resolved against the root; it defaults to
 * `dist/copilot`. A source tree or default variant that is absent is skipped; a
 * variant named with `--variant` that does not exist is a usage error.
 *
 * Output: one `FAIL: <path>:<line>: <reason>` line per finding (a missing copy
 * is reported at line 1), the path relative to the root. Exit 1 after printing
 * every finding, 0 when there is none, and 2 on a usage error.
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

/** The rule, word for word, as each copy carries it. */
export const RULE = 'Run each engine call alone: one `workflow.mjs <verb>` per shell call, never piped, sliced, chained or wrapped in another command, its output never redirected and read whole, as printed.';

const SKILL = 'skills/workflow-engine/SKILL.md';
const REMINDER = 'hooks/skill-invocation-reminder.mjs';
const COMPACT_REMINDER = 'hooks/post-compact-reminder.mjs';
const IMPLEMENTATION_RUNNER = 'agents/implementation-runner.md';
const VERIFICATION_RUNNER = 'agents/verification-runner.md';
/** The files that carry the rule: every one in the source tree, and all but the post-compaction reminder in a build. */
const SOURCE_COPIES = [SKILL, REMINDER, COMPACT_REMINDER, IMPLEMENTATION_RUNNER, VERIFICATION_RUNNER];
const BUILD_COPIES = [SKILL, REMINDER, IMPLEMENTATION_RUNNER, VERIFICATION_RUNNER];

const COPY_REASON = 'lacks the engine-call rule word for word (`RULE` in tests/engine-call-lint.mjs), so nothing there tells a session to run an engine call alone';
const SPAN_REASON = 'shows a compound engine call; an engine call is run alone, never piped, sliced, redirected, chained or wrapped';

/** A span that invokes the engine: `node` with the script, or the script with a verb. */
const INVOCATION = /(?:^|\s)node\s+\S*workflow\.mjs(?=\s|$)|(?:^|\s|\/)workflow\.mjs\s+(?:[a-z][a-z-]*|X)(?=\s|$)/;
/** Where the call itself opens: `node` before the script, else the script's own word. */
const CALL_START = /(?:^|\s)(node\s+\S*workflow\.mjs|\S*workflow\.mjs)(?=\s|$)/;
/** What makes a line more than one command: a pipe, a redirection, a chain, a substitution or a background run. */
const COMPOUND = /[|<>;&`]|\$\(/;

/**
 * Whether one invocation span is compound. Pure. The span's values are read as
 * values first — a trailing here-string, `<placeholders>`, quoted text (a
 * quoted path to the script still reads as the script) and `${VARIABLE}`s —
 * so only the shell's own syntax is left to judge.
 */
export function compound(span) {
  let text = span.trim().replace(/\s<<<\s.*$/, '');
  text = text.replace(/<[^\s<>](?:[^<>]*[^\s<>])?>/g, 'X');
  text = text.replace(/"[^"]*"|'[^']*'/g, value => (/workflow\.mjs/.test(value) ? 'P/workflow.mjs' : 'Q'));
  text = text.replace(/\$\{[A-Za-z_][A-Za-z0-9_]*\}/g, 'X');
  if (!INVOCATION.test(text)) return false;
  if (COMPOUND.test(text)) return true;
  const start = CALL_START.exec(text);
  return start === null || text.slice(0, start.index + start[0].length - start[1].length).trim() !== '';
}

/**
 * Every compound engine call in one markdown text, as `{line, span}` objects.
 * Pure: each line of a fenced block is a command of its own, and the rest is
 * split into paragraphs whose inline code spans are read across line breaks.
 */
export function lintText(text) {
  const findings = [];
  const lines = text.split(/\r?\n/);
  let para = [];
  let fence = null;
  const flush = () => {
    if (para.length) findings.push(...spansIn(para));
    para = [];
  };
  lines.forEach((line, i) => {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null;
      else if (compound(line)) findings.push({ line: i + 1, span: line.trim() });
      return;
    }
    if (marker) {
      flush();
      fence = marker[1];
      return;
    }
    if (line.trim() === '') flush();
    else para.push({ text: line, number: i + 1 });
  });
  flush();
  return findings;
}

/** The compound spans of one paragraph, given as `{text, number}` lines. */
function spansIn(para) {
  const findings = [];
  const joined = para.map(l => l.text).join('\n');
  const starts = [];
  let offset = 0;
  for (const l of para) {
    starts.push(offset);
    offset += l.text.length + 1;
  }
  const lineAt = index => {
    let k = 0;
    while (k + 1 < starts.length && starts[k + 1] <= index) k++;
    return para[k].number;
  };
  let i = 0;
  while (i < joined.length) {
    if (joined[i] !== '`') {
      i++;
      continue;
    }
    let run = 1;
    while (joined[i + run] === '`') run++;
    const ticks = '`'.repeat(run);
    let close = joined.indexOf(ticks, i + run);
    while (close !== -1 && (joined[close + run] === '`' || joined[close - 1] === '`')) {
      close = joined.indexOf(ticks, close + 1);
    }
    if (close === -1) {
      i += run;
      continue;
    }
    const span = joined.slice(i + run, close).replace(/\s*\n\s*/g, ' ');
    if (compound(span)) findings.push({ line: lineAt(i), span });
    i = close + run;
  }
  return findings;
}

/** Every finding in the source tree under `root` and in the variant folder `variant`, as FAIL lines. */
export function lintRoot(root, variant = path.resolve(root, DEFAULT_VARIANT)) {
  const failures = [];
  const shown = file => path.relative(root, file).split(path.sep).join('/');
  for (const [dir, copies] of [[path.join(root, SOURCE), SOURCE_COPIES], [variant, BUILD_COPIES]]) {
    if (!fs.existsSync(dir)) continue;
    for (const name of copies) {
      const file = path.join(dir, name);
      if (!readText(file).includes(RULE)) failures.push(`FAIL: ${shown(file)}:1: ${COPY_REASON}`);
    }
    for (const file of markdownFiles(dir)) {
      for (const { line } of lintText(readText(file))) failures.push(`FAIL: ${shown(file)}:${line}: ${SPAN_REASON}`);
    }
  }
  return failures;
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/** Every markdown file under `dir`, in a stable order. */
function markdownFiles(dir) {
  const files = [];
  for (const name of listDir(dir)) {
    const full = path.join(dir, name);
    const stat = fs.lstatSync(full);
    if (stat.isDirectory()) files.push(...markdownFiles(full));
    else if (stat.isFile() && name.endsWith('.md')) files.push(full);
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

const USAGE = 'usage: node tests/engine-call-lint.mjs [--root=<dir>] [--variant=<dir>]';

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

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
