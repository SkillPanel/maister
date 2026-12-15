#!/usr/bin/env node
/**
 * The JSON-by-file lint, over the Copilot build: an engine call's JSON goes in
 * a file, never in the shell command. Copilot CLI can refuse a command carrying a
 * long here-string with a slash in it, so an unattended run told to use one
 * stops at its first state write.
 *
 * What it checks, in every markdown file of the build:
 *
 * - No `<<<` and no heredoc operator, in prose or in a command.
 * - No command or code span that invokes the engine with JSON in it, or fed by
 *   a pipe.
 * - No sentence that offers a here-string, or stdin, as a way to send JSON. A
 *   sentence that only forbids one ("no here-string", "never a heredoc") passes;
 *   an exception to a ban ("other than the here-string") is an offer.
 * - The engine skill shows the file form of the first write and of the three
 *   calls that carry JSON after it.
 *
 * What the engine's own script prints on this host is tested by running it
 * (`tests/engine/json-by-file.test.mjs`).
 *
 * Usage: `node tests/json-by-file-lint.mjs [--variant=<dir>]`, default
 * `dist/copilot`. Output: one `FAIL: <path>:<line>: <reason>` line per finding.
 * Exit 1 with findings, 0 with none, 2 on a usage error, a missing build included.
 *
 * Repository tooling: it never ships under `plugins/`. Zero dependencies,
 * `node:` builtins only.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SKILL = 'skills/workflow-engine/SKILL.md';

const CALL = 'node <plugin root>/skills/workflow-engine/scripts/workflow.mjs';
const STATE = '--state=<run>/orchestrator-state.yml';
/** The commands the engine skill must show, each a line of its own. */
export const REQUIRED = [
  `${CALL} scratch-dir --for=freeze`,
  `${CALL} write-state ${STATE} --patch-file=<printed folder>/.state-patch.json`,
  `${CALL} write-state ${STATE} --patch-file=<run>/.state-patch.json`,
  `${CALL} gate-request ${STATE} --patch-file=<run>/.state-patch.json`,
  `${CALL} gate-revise ${STATE} --node=<gate> --option=<revise option> --patch-file=<run>/.state-patch.json`,
];

const OPERATOR = /<<<|(?:^|[^<])<<-?\s*['"]?[A-Za-z_]\w*/;
const ENGINE_CALL = /workflow\.mjs\s+[a-z][a-z-]*/;
const INLINE_JSON = /['"=\s][{[]\s*["'}\]]|<json>/;
const PIPED = /\|\s*(?:node\s+)?\S*workflow\.mjs/;
const ROUTE = /here-?\s?(?:string|doc)|heredoc|JSON(?: document)? (?:on|by|through|over|via) (?:stdin|standard input)/i;
const FORBIDS = /\b(?:no|never|not|without)\b/i;
const EXCEPTION = /\b(?:other than|except|apart from|unless|but)\b[^.]*(?:here-?\s?(?:string|doc)|heredoc|stdin)/i;

const REASONS = {
  operator: 'shows a here-string or a heredoc; this host can refuse the command, so JSON goes in a file named with --patch-file',
  inline: 'shows an engine call with its JSON in the command; write the JSON to a file and name it with --patch-file',
  route: 'offers a here-string or stdin for JSON; on this host only the file is offered',
};

/** Every finding in one markdown text, as `{line, reason}`. Pure. */
export function lintText(text) {
  const findings = [];
  const add = (line, key) => {
    if (!findings.some(each => each.line === line && each.reason === REASONS[key])) findings.push({ line, reason: REASONS[key] });
  };
  let fenced = false;
  let para = [];
  const flush = () => {
    if (para.length) lintParagraph(para, add);
    para = [];
  };
  text.split(/\r?\n/).forEach((line, index) => {
    const number = index + 1;
    if (OPERATOR.test(line)) add(number, 'operator');
    if (/^\s*(?:`{3,}|~{3,})/.test(line)) {
      flush();
      fenced = !fenced;
    } else if (fenced) {
      if (inlineCall(line)) add(number, 'inline');
    } else if (line.trim() === '') flush();
    else para.push({ line, number });
  });
  flush();
  return findings;
}

function inlineCall(command) {
  return ENGINE_CALL.test(command) && (INLINE_JSON.test(command) || PIPED.test(command));
}

/** A paragraph is read whole, so a span or a sentence wrapped over two lines is still one. */
function lintParagraph(para, add) {
  const joined = para.map(each => each.line).join('\n');
  const lineAt = index => para[joined.slice(0, index).split('\n').length - 1].number;
  for (const match of joined.matchAll(/`([^`]+)`/g)) {
    if (inlineCall(match[1].replace(/\s+/g, ' '))) add(lineAt(match.index), 'inline');
  }
  let from = 0;
  for (const sentence of joined.split(/(?<=[.;:|])(?=\s)/)) {
    const flat = sentence.replace(/\s+/g, ' ');
    const route = ROUTE.exec(flat);
    if (route && (!FORBIDS.test(flat) || EXCEPTION.test(flat))) add(lineAt(from + Math.max(0, sentence.search(/\S/))), 'route');
    from += sentence.length;
  }
}

/** Every finding in the build at `dir`, as FAIL lines. */
export function lintBuild(dir) {
  const failures = [];
  for (const name of fs.readdirSync(dir, { recursive: true }).map(String).sort()) {
    if (!name.endsWith('.md')) continue;
    const shown = name.split(path.sep).join('/');
    for (const { line, reason } of lintText(fs.readFileSync(path.join(dir, name), 'utf8'))) failures.push(`FAIL: ${shown}:${line}: ${reason}`);
  }
  const skill = path.join(dir, SKILL);
  const lines = new Set(fs.existsSync(skill) ? fs.readFileSync(skill, 'utf8').split(/\r?\n/) : []);
  for (const command of REQUIRED) {
    if (!lines.has(command)) failures.push(`FAIL: ${SKILL}:1: lacks the command \`${command}\`, so nothing there tells a session how to send that JSON in a file`);
  }
  return failures;
}

function main(args) {
  let variant = path.join(REPO, 'dist/copilot');
  for (const arg of args) {
    const given = /^--variant=(.+)$/.exec(arg);
    if (!given) return usage(`unknown argument ${arg}`);
    variant = path.resolve(REPO, given[1]);
  }
  if (!fs.existsSync(variant)) return usage(`${variant} does not exist; build it with make build`);
  const failures = lintBuild(variant);
  for (const line of failures) process.stdout.write(`${line}\n`);
  return failures.length ? 1 : 0;
}

function usage(message) {
  process.stderr.write(`usage: json-by-file-lint.mjs [--variant=<dir>]: ${message}\n`);
  return 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
