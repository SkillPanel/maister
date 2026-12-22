/**
 * Engine calls without a process each: `warmCall` runs `node <script> <args>`
 * in a worker thread that keeps the engine's modules loaded, and waits for it.
 * Loading them is most of what a short verb costs, and the suite makes
 * thousands of calls.
 *
 * What a test sees is what the process gave it: the script is started from its
 * top with its own arguments, stdin, environment and folder, and its exit code,
 * stdout and stderr come back. `warmCall` returns null for a call that needs a
 * process of its own, and the caller starts one:
 *
 * - a script that is not `known`: the source tree's and the builds', which no
 *   test writes to, and the scratch copies a helper made, read afresh after any
 *   file in them changes;
 * - a variable a module reads as it loads, or the runtime reads itself: only
 *   those in `READ_PER_CALL` may differ from the suite's own;
 * - a run inside a git repository: the engine reads the operator's name from
 *   git once per process and keeps it.
 *
 * `MAISTER_TEST_SPAWN=1` gives every call its own process.
 * `engine/in-process-calls.test.mjs` holds the two ways to the same results,
 * for every verb.
 */

import fs from 'node:fs';
import path from 'node:path';
import { MessageChannel, Worker, receiveMessageOnPort } from 'node:worker_threads';

import { MAISTER_SESSION_ID, OWN_SESSION_VARIABLES } from '../plugins/maister/lib/host.mjs';
import { projectRootOf } from '../plugins/maister/lib/run-dirs.mjs';

/** The variables the engine reads on every call, so a call may bring its own. */
export const READ_PER_CALL = new Set([
  ...Object.values(OWN_SESSION_VARIABLES),
  MAISTER_SESSION_ID, 'MAISTER_SUBAGENTS', 'MAISTER_OPENCODE_PID',
  'CLAUDE_PROJECT_DIR', 'CLAUDE_CONFIG_DIR', 'CLAUDE_PID', 'CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH',
  'CODEX_HOME', 'CODEX_THREAD_ID', 'CODEX_VERSION',
  'XDG_CONFIG_HOME', 'XDG_CACHE_HOME',
]);

/** Read once, as a module or the runtime loads: a call that has one is never warm. */
const READ_AT_LOAD = ['NODE_OPTIONS', 'MAISTER_STDIN_IDLE_MS', 'MAISTER_SNAPSHOT_TIMEOUT_MS'];

/** A worker is replaced after this many calls: each leaves its copy of the entry script in memory. */
const CALLS_PER_WORKER = 100;

/** The scripts that may run warm: each with the folder to watch for changes, null when nothing writes to it. */
const known = new Map();

/** Let `script` run warm. `root`, for a tree a test may write to, is the folder whose files it loads. */
export function keepWarm(script, root = null) {
  known.set(path.resolve(script), { root, seen: null });
}

/** How many calls this process ran warm. */
export const warmCalls = { count: 0 };

let current = null;

function retire() {
  current?.worker.terminate();
  current = null;
}

function start() {
  const { port1, port2 } = new MessageChannel();
  const answered = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(new URL('./warm-engine-worker.mjs', import.meta.url), {
    workerData: { port: port2, answered }, transferList: [port2], execArgv: [], env: {},
  });
  worker.unref();
  port1.unref();
  return { worker, port: port1, answered, calls: 0 };
}

/** Every file under `root` with its size and time, as one string. */
function stampOf(root) {
  return fs.readdirSync(root, { recursive: true }).map(name => {
    const { size, mtimeMs } = fs.statSync(path.join(root, name));
    return `${name} ${size} ${mtimeMs}`;
  }).join('\n');
}

/** Whether `dir` or a folder above it is a git checkout. */
function inRepository(dir) {
  for (let at = dir; ; at = path.dirname(at)) {
    if (fs.existsSync(path.join(at, '.git'))) return true;
    if (path.dirname(at) === at) return false;
  }
}

/** Whether a call must have a process of its own. `own` names the variables this call brings. */
function needsProcess({ script, args, env, own, cwd }) {
  if (process.env.MAISTER_TEST_SPAWN === '1') return true;
  if (!known.has(path.resolve(script))) return true;
  if (own.some(key => !READ_PER_CALL.has(key))) return true;
  if (READ_AT_LOAD.some(key => env[key])) return true;
  const state = args.find(arg => arg.startsWith('--state='))?.slice('--state='.length);
  return Boolean(state) && inRepository(projectRootOf(path.dirname(path.resolve(cwd ?? process.cwd(), state))));
}

/**
 * Run `script` warm: `{code, stdout, stderr}`, `{timedOut: true}` when it did
 * not finish within `timeout`, or null when the call needs its own process.
 * `env` is the whole environment, `own` the names of the variables the call
 * laid over the suite's, `cwd` the folder it runs in when not this one.
 */
export function warmCall({ script, args, input, env, own = [], cwd, timeout }) {
  const words = args.map(String);
  if (needsProcess({ script, args: words, env, own, cwd })) return null;
  const entry = known.get(path.resolve(script));
  if (entry.root !== null) {
    const stamp = stampOf(entry.root);
    if (entry.seen !== null && entry.seen !== stamp) retire();
    entry.seen = stamp;
  }
  if (current !== null && current.calls >= CALLS_PER_WORKER) retire();
  current ??= start();
  const { port, answered } = current;
  current.calls += 1;

  // A worker has no folder of its own: it sees this thread's, moved for the call.
  const from = process.cwd();
  let waited;
  try {
    if (cwd !== undefined) process.chdir(cwd);
    Atomics.store(answered, 0, 0);
    port.postMessage({ script, args: words, input, env: spelled(env) });
    waited = Atomics.wait(answered, 0, 0, timeout);
  } finally {
    process.chdir(from);
  }
  if (waited === 'timed-out') {
    retire();
    return { timedOut: true };
  }
  const { code, stdout, stderr, spent, unloaded } = receiveMessageOnPort(port).message;
  if (spent) retire();
  if (unloaded) return null;
  warmCalls.count += 1;
  return { code, stdout, stderr };
}

/**
 * The environment as a process reads it. Windows' names have no case, and a
 * worker's copy tells `Path` from `PATH`: there every name goes in capitals.
 */
function spelled(env) {
  const entries = Object.entries(env).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)]);
  if (process.platform !== 'win32') return Object.fromEntries(entries);
  return Object.fromEntries(entries.map(([key, value]) => [key.toUpperCase(), value]));
}
