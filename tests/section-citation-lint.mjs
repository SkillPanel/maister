#!/usr/bin/env node
/**
 * The section-citation lint: every section of a plugin file that the plugin
 * cites by `§` exists, and can be asked for in single quotes.
 *
 * Why. A session prints a cited section with `workflow.mjs reference
 * --at='<file> § <heading>'`. A heading that holds a backtick is run as a
 * command when the call is written in double quotes, and one that holds an
 * apostrophe ends a single-quoted argument early; either way nothing prints.
 * A citation of a heading the file does not have, or of a file that does not
 * exist, prints nothing either.
 *
 * What it reads: every `.md` and `.mjs` file of the source tree,
 * `plugins/maister/`, with each paragraph's lines joined, since a citation
 * may wrap. A citation is one of:
 *
 *   --at='<file> § <heading>[ § <row>]'     (either quote)
 *   `<file>.md` § *<heading>*                (and `, § *…*` / ` and § *…*` after it)
 *   `<file>.md` § <number>                   (and ` and § <number>` after it)
 *   `<file>.md`, *<heading>*
 *
 * A file or heading holding a placeholder (`<…>`, `${…}`, `$…`) is skipped. The
 * file is resolved, the first hit winning: after a leading `<plugin root>/`
 * is dropped, against the citing file's folder, the citing skill's folder and
 * its `references/`, the workflow engine's skill folder, then the plugin root.
 * The heading is matched as the `reference` verb matches it.
 *
 * What fails: a file that does not resolve; a heading the file does not have;
 * a matched heading that holds a backtick or an apostrophe; and any
 * `--at="…"`, since a shown call quotes its argument in single quotes.
 *
 * Usage: `node tests/section-citation-lint.mjs [--root=<dir>]`. The root holds
 * `plugins/maister/` and defaults to this repository. Output: one
 * `FAIL: <path>:<line>: <reason>` line per finding, the path relative to the
 * root. Exit 1 after printing every finding, 0 when there is none, and 2 on a
 * usage error.
 *
 * Repository tooling: it never ships under `plugins/`, and it sits outside
 * `tests/engine/` so `make test`'s glob never runs it as a test. Zero
 * dependencies, `node:` builtins and the engine's own heading matcher only.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { headingsOf, matchSections } from '../plugins/maister/skills/workflow-engine/scripts/lib/reference.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = 'plugins/maister';
const ROOT_PREFIX = /^(?:<plugin[ _]root>|\$\{CLAUDE_PLUGIN_ROOT\}|\$CLAUDE_PLUGIN_ROOT)\//;
const PLACEHOLDER = /[<>]|\$/;
const UNSAFE = /[`'’]/;

/**
 * The text with every line break inside a paragraph folded into one space (a
 * line's leading comment marker with it), and `lineOf(index)`, the original
 * line a character of the folded text stands on.
 */
function fold(text) {
  const lines = text.split(/\r?\n/);
  let out = '';
  const starts = [];
  lines.forEach((line, i) => {
    const blank = line.trim() === '' || /^\s*(?:\*|\/\/)\s*$/.test(line);
    if (i > 0) {
      if (blank || lines[i - 1].trim() === '') out += '\n';
      else out += ' ';
    }
    starts.push({ at: out.length, number: i + 1 });
    out += i > 0 && !blank ? line.replace(/^\s*(?:\*(?!\*)\s?|\/\/\s?)?\s*/, '') : line;
  });
  const lineOf = index => {
    let k = 0;
    while (k + 1 < starts.length && starts[k + 1].at <= index) k++;
    return starts[k].number;
  };
  return { text: out, lineOf };
}

/** Every citation in one text, as `{line, file, heading, quote}` — `quote` the `--at` form's quote mark, else null. */
export function citationsIn(text) {
  const { text: flat, lineOf } = fold(text);
  const found = [];
  for (const m of flat.matchAll(/--at=\\?(["'])(.*?)\\?\1/g)) {
    const [file, heading = null] = m[2].split('§').map(part => part.trim());
    found.push({ line: lineOf(m.index), file, heading: heading || null, quote: m[1] });
  }
  const italic = /`([^`\s]+\.md)`(\s*§\s*|,\s*)\*([^*]+)\*((?:\s*(?:,|and|or)\s*§\s*\*[^*]+\*)*)/g;
  for (const m of flat.matchAll(italic)) {
    const line = lineOf(m.index);
    found.push({ line, file: m[1], heading: m[3].trim(), quote: null });
    for (const more of m[4].matchAll(/§\s*\*([^*]+)\*/g)) found.push({ line, file: m[1], heading: more[1].trim(), quote: null });
  }
  for (const m of flat.matchAll(/`([^`\s]+\.md)`\s*§\s*(\d+(?:\.\d+)*)((?:\s*(?:,|and|or|to)\s*§\s*\d+(?:\.\d+)*)*)/g)) {
    const line = lineOf(m.index);
    found.push({ line, file: m[1], heading: m[2], quote: null });
    for (const more of m[3].matchAll(/§\s*(\d+(?:\.\d+)*)/g)) found.push({ line, file: m[1], heading: more[1], quote: null });
  }
  return found;
}

/** The plugin file `given`, cited from the plugin file `from`, or null. */
function resolve(plugin, from, given) {
  const bare = given.replace(ROOT_PREFIX, '');
  const parts = path.relative(plugin, from).split(path.sep);
  const skill = parts[0] === 'skills' && parts.length > 2 ? path.join(plugin, 'skills', parts[1]) : null;
  const candidates = [
    path.join(path.dirname(from), bare),
    skill && path.join(skill, bare),
    skill && path.join(skill, 'references', bare),
    path.join(plugin, 'skills', 'workflow-engine', bare),
    path.join(plugin, bare),
  ].filter(Boolean);
  return candidates.find(isFile) ?? null;
}

/** Every finding under `root`, as FAIL lines. */
export function lintRoot(root) {
  const plugin = path.join(root, SOURCE);
  if (!fs.existsSync(plugin)) return [];
  const failures = [];
  const sections = new Map();
  const sectionsOf = file => {
    if (!sections.has(file)) sections.set(file, headingsOf(fs.readFileSync(file, 'utf8')));
    return sections.get(file);
  };
  for (const from of walk(plugin).filter(file => /\.(?:md|mjs)$/.test(file))) {
    const shown = path.relative(root, from).split(path.sep).join('/');
    for (const { line, file, heading, quote } of citationsIn(fs.readFileSync(from, 'utf8'))) {
      const where = `FAIL: ${shown}:${line}:`;
      if (quote === '"') failures.push(`${where} --at="${file}${heading ? ` § ${heading}` : ''}" quotes the argument in double quotes; a shell runs a backtick in it as a command — write --at='…'`);
      if (PLACEHOLDER.test(file.replace(ROOT_PREFIX, '')) || (heading !== null && PLACEHOLDER.test(heading))) continue;
      if (!file.endsWith('.md')) continue;
      const target = resolve(plugin, from, file);
      if (!target) {
        failures.push(`${where} ${file} names no file of the plugin from here; name it from the plugin root, <plugin root>/skills/…`);
        continue;
      }
      if (heading === null) continue;
      const matched = matchSections(sectionsOf(target), heading);
      const named = path.relative(plugin, target).split(path.sep).join('/');
      if (!matched.length) {
        failures.push(`${where} ${named} has no heading "${heading}"; cite a heading it has, or make the passage one`);
        continue;
      }
      for (const section of matched) {
        if (UNSAFE.test(section.title)) failures.push(`${where} ${named} § ${section.title} is cited, and a cited heading holds no backtick or apostrophe; reword the heading and its citations`);
      }
    }
  }
  return [...new Set(failures)];
}

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    .flatMap(entry => entry.name === 'node_modules' ? [] : entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]);
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

const USAGE = 'usage: node tests/section-citation-lint.mjs [--root=<dir>]';

function main(argv) {
  let root = REPO;
  for (const arg of argv) {
    if (arg.startsWith('--root=') && arg.length > '--root='.length) root = path.resolve(arg.slice('--root='.length));
    else {
      process.stderr.write(`${USAGE} (unknown argument ${arg})\n`);
      return 2;
    }
  }
  const failures = lintRoot(root);
  for (const line of failures) process.stdout.write(`${line}\n`);
  return failures.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
