/**
 * Runs one part of the engine suite, the parts even in time:
 *
 *   node tests/run-part.mjs 2/6 tests/engine/*.test.mjs
 *
 * `node --test-shard` deals the files out by their place in the alphabet, and
 * `node --test` starts them in that order, so one part could take twice as long
 * as another, and a slow file late in the alphabet held its part up alone. Here
 * the longest file goes first, each to the part with the least to do so far,
 * and a part starts its files in the same order.
 *
 * The seconds come from `windows-seconds.txt`. A file it does not list counts
 * as a short one, so a stale list makes the parts uneven and never leaves a
 * test out. Each part ends its output with the seconds it measured; to renew
 * the list from a CI run:
 *
 *   gh run view <run id> --log | sed -n 's/.*# seconds: //p' | sort -rn > tests/windows-seconds.txt
 */

import fs from 'node:fs';
import path from 'node:path';
import { run } from 'node:test';
import { tap } from 'node:test/reporters';
import { fileURLToPath } from 'node:url';

/** The seconds a file the list does not hold counts as. */
const UNLISTED = 1;

/** `files` dealt into `total` parts by `seconds`, a map from file name to seconds. */
export function partsOf(files, total, seconds) {
  const timed = files.map(file => ({ file, name: path.basename(file), time: seconds.get(path.basename(file)) ?? UNLISTED }));
  timed.sort((a, b) => b.time - a.time || (a.name < b.name ? -1 : 1));
  const parts = Array.from({ length: total }, () => ({ time: 0, files: [] }));
  for (const { file, time } of timed) {
    const least = parts.reduce((a, b) => (b.time < a.time ? b : a));
    least.time += time;
    least.files.push(file);
  }
  return parts.map(part => part.files);
}

/** The list beside this script, as `partsOf` takes it. */
export function listedSeconds() {
  const text = fs.readFileSync(new URL('./windows-seconds.txt', import.meta.url), 'utf8');
  return new Map([...text.matchAll(/^(\d+) (\S+)$/gm)].map(([, time, name]) => [name, Number(time)]));
}

function main([which = '', ...files]) {
  const [, part, total] = (which.match(/^(\d+)\/(\d+)$/) ?? []).map(Number);
  if (!(part >= 1 && part <= total) || files.length === 0) {
    process.stderr.write('usage: run-part.mjs <part>/<total> <test file>...\n');
    process.exitCode = 2;
    return;
  }
  // Failed until the last event says otherwise, so a run that stops short never passes.
  process.exitCode = 1;
  let ran = 0;
  let failed = false;
  const mine = partsOf(files, total, listedSeconds())[part - 1];
  const stream = run({ files: mine.map(file => path.resolve(file)), concurrency: true });
  stream.on('test:pass', () => { ran += 1; });
  stream.on('test:fail', ({ todo }) => {
    ran += 1;
    if (!todo) failed = true;
  });
  // A file ends with an event of its own, named for it. A test's own event names
  // the file that defines the test, which may be a helper several files share.
  const names = new Set(mine.map(file => path.basename(file)));
  const measured = [];
  stream.on('test:complete', ({ nesting, name, details }) => {
    if (nesting === 0 && names.has(path.basename(name))) measured.push(`# seconds: ${Math.ceil(details.duration_ms / 1000)} ${path.basename(name)}\n`);
  });
  stream.on('end', () => {
    if (ran > 0 && !failed) process.exitCode = 0;
  });
  const report = stream.compose(tap);
  report.on('end', () => {
    process.stdout.write(measured.join(''));
  });
  report.pipe(process.stdout);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
