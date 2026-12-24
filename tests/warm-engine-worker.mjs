/**
 * The worker thread behind `warm-engine.mjs`: it runs one engine call at a time
 * the way a process of its own would, and posts back what that process would
 * have left: the exit code, stdout and stderr.
 *
 * The entry script is imported under a new address for every call, so its top
 * level (the arguments read, the verb run, the exit code set) runs each time;
 * the modules it imports stay loaded, which is the whole saving.
 */

import fs from 'node:fs';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { workerData } from 'node:worker_threads';

const { port, answered } = workerData;
const exit = process.exit.bind(process);

// A write is synced to disk to outlive a crash of the machine, which no test
// makes, and the scratch folders are gone within seconds: here the sync is
// skipped, a large part of a call's time. A call in a process of its own syncs.
fs.fsyncSync = () => {};

let out = [];
let err = [];
let calls = 0;
let running = false;

/** A stream's `write` that keeps the bytes in `into()`. */
const keep = into => (chunk, encoding, done) => {
  into().push(typeof chunk === 'string' ? Buffer.from(chunk, typeof encoding === 'string' ? encoding : 'utf8') : Buffer.from(chunk));
  const callback = typeof encoding === 'function' ? encoding : done;
  if (typeof callback === 'function') process.nextTick(callback);
  return true;
};
process.stdout.write = keep(() => out);
process.stderr.write = keep(() => err);

/** Post the call's result and wake the caller. `spent` ends this worker's use; `unloaded` says the script never started. */
function answer(code, { spent = false, unloaded = false } = {}) {
  if (!running) return;
  running = false;
  port.postMessage({ code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8'), spent, unloaded });
  Atomics.store(answered, 0, 1);
  Atomics.notify(answered, 0);
}

// What ends a process ends this worker, its result posted first.
process.exit = code => {
  answer(code ?? process.exitCode ?? 0, { spent: true });
  exit();
};
for (const event of ['uncaughtException', 'unhandledRejection']) {
  process.on(event, error => {
    process.stderr.write(`${error?.stack ?? error}\n`);
    answer(1, { spent: true });
  });
}

port.on('message', async ({ script, args, input, env }) => {
  out = [];
  err = [];
  for (const key of Object.keys(process.env)) if (!Object.hasOwn(env, key)) delete process.env[key];
  Object.assign(process.env, env);
  process.argv = [process.execPath, script, ...args];
  Object.defineProperty(process, 'stdin', { configurable: true, value: Readable.from(input === '' ? [] : [Buffer.from(input)]) });
  process.exitCode = undefined;
  calls += 1;
  running = true;
  try {
    await import(`${pathToFileURL(script).href}?call=${calls}`);
  } catch {
    // A module that does not load ends a process before the script's first
    // line, in Node's own words: the caller has a real one say them.
    answer(1, { spent: true, unloaded: true });
    return;
  }
  // A failure the script left behind it is that call's own.
  await new Promise(resolve => setImmediate(resolve));
  const code = process.exitCode ?? 0;
  process.exitCode = undefined;
  answer(code);
});
