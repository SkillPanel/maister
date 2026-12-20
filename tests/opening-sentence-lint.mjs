#!/usr/bin/env node
/**
 * The opening-sentence lint: the sentence that tells a writer how a document's
 * TL;DR opens is copied, byte for byte, into the artifact summary contract
 * (§ 7), the contract line of the run context and the twelve agents that write
 * a document. A copy that drifts tells one writer a different rule than the
 * others, so every copy must read the same. The count is exact, and each file
 * holds one copy: a floor would let an extra copy hide a lost one.
 *
 * A copy is found by its opening words, `ANCHOR`, and runs to the end of the
 * sentence, `END`, on the same line (to the line's end when `END` is missing,
 * so a truncated copy differs too).
 *
 * Usage: `node tests/opening-sentence-lint.mjs [--root=<dir>]`. `--root` names
 * a tree laid out like this repository (default: this repository). Output: on a
 * mismatch, a `FAIL:` line, then each distinct wording with the files and lines
 * carrying it. Exit 1 on a mismatch or a wrong count, 0 otherwise.
 *
 * Repository tooling: it never ships under `plugins/`, and it sits outside
 * `tests/engine/` so `make test`'s glob never runs it as a test. `node:`
 * builtins only.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rootArg = process.argv.slice(2).find(a => a.startsWith('--root='));
const ROOT = rootArg ? path.resolve(rootArg.slice('--root='.length)) : HERE;
const PLUGIN = path.join(ROOT, 'plugins/maister');
const ANCHOR = 'The first sentence of the TL;DR says what the person gets';
const END = 'when something is left out.';
/** The copies kept on purpose; a copy added or removed on purpose updates it. */
const COPIES = 14;
/** The one source file that is not markdown and carries a copy. */
const CODE = 'skills/workflow-engine/scripts/lib/run-context.mjs';

/** Every file under `dir` that is markdown, sorted. */
function markdown(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...markdown(full));
    else if (entry.name.endsWith('.md')) out.push(full);
  }
  return out.sort();
}

/** Each copy of the sentence: `{where, text}`. */
function copies(files) {
  const found = [];
  for (const file of files) {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, index) => {
      let from = line.indexOf(ANCHOR);
      while (from !== -1) {
        const stop = line.indexOf(END, from);
        const text = stop === -1 ? line.slice(from).trimEnd() : line.slice(from, stop + END.length);
        found.push({ where: `${path.relative(ROOT, file).split(path.sep).join('/')}:${index + 1}`, text });
        from = line.indexOf(ANCHOR, from + ANCHOR.length);
      }
    });
  }
  return found;
}

function main() {
  const files = markdown(PLUGIN);
  const code = path.join(PLUGIN, CODE);
  if (fs.existsSync(code)) files.push(code);
  const found = copies(files);
  const wordings = new Map();
  for (const { where, text } of found) wordings.set(text, [...(wordings.get(text) ?? []), where]);
  const perFile = new Map();
  for (const { where } of found) {
    const file = where.slice(0, where.lastIndexOf(':'));
    perFile.set(file, (perFile.get(file) ?? 0) + 1);
  }
  const doubled = [...perFile].filter(([, n]) => n > 1).map(([file]) => file);
  if (wordings.size <= 1 && found.length === COPIES && doubled.length === 0) {
    console.log(`  the opening sentence reads the same in all ${found.length} copies`);
    return 0;
  }
  if (wordings.size > 1) console.log(`FAIL: the opening sentence reads ${wordings.size} ways across its ${found.length} copies; make every copy the same`);
  if (found.length !== COPIES) console.log(`FAIL: the opening sentence has ${found.length} copies (${COPIES} expected); a copy was lost, reworded past its opening words or added`);
  if (doubled.length > 0) console.log(`FAIL: more than one copy in ${doubled.join(', ')}; each file holds one`);
  for (const [text, where] of wordings) {
    console.log(`  ${where.join(', ')}:`);
    console.log(`    ${text}`);
  }
  return 1;
}

process.exitCode = main();
