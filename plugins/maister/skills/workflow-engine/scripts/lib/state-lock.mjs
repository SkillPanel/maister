/**
 * The lock of a run's state file, so that two commands on one run never write
 * over each other's entries: a write reads the state, changes it and renames
 * the new one into place, and without a lock the last rename wins.
 *
 * `withStateLock(state, run)` runs `run` with the lock held and returns what it
 * returns. A caller waits for a lock another command holds, up to `wait`, and
 * then gets a refused result, `state-locked`, with `run` never called. A
 * process that holds the lock already runs `run` at once, so a verb that calls
 * the state writer never waits for itself.
 *
 * **Where.** `<run>/display/state.lock`. That folder carries a `.gitignore` of
 * `*`, made before the first lock is, so neither the lock nor a leftover ever
 * reaches a commit, whoever stages the run's folder and whenever.
 *
 * **Who is dead.** A lock names its process, its machine and that machine's
 * uptime. On the same machine it is dead when that process is gone, or when the
 * machine is up for less time than the lock says it was: it was restarted, and
 * the process id may be another's by now. No clock is compared for that, so
 * neither a clock set anew nor a sleep makes a live lock look dead. A live
 * process keeps its lock however old it is. A sandbox may refuse to tell the
 * uptime: a restart can't be told then, so a lock whose process id is in use
 * goes by its age too. Another machine's or container's
 * process cannot be asked, nor one whose lock cannot be read, so only age tells
 * (`FOREIGN_MS`), and a writer checks that the lock is still its own right
 * before it renames (`assertHeld`).
 *
 * **Taking a dead lock** is one process's work: whoever creates the claim named
 * by the dead lock's own token reads the lock again and removes it only when it
 * still carries that token, so a new lock is never removed for the old one.
 *
 * **With no lock to be had**, on a read-only folder or a file system that
 * cannot create a file exclusively, `run` goes on without one, as every write
 * did before there was one, and `lockTrouble` says why.
 *
 * Nothing slow is done under the lock: a call to git, or anything else that
 * waits for a process or a person, is made before it is taken or after it is
 * let go.
 *
 * No stdio. Zero dependencies, `node:` builtins only, Node >= 20.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import { Refusal } from '../../../../lib/canonical.mjs';
import { DISPLAY_DIR, ignoreAll } from './display-files.mjs';

/** The lock's name, in the run's `display/`. */
export const LOCK_FILE = 'state.lock';

/** The refusal of a write that waited for another command and gave up. */
export const STATE_LOCKED = 'state-locked';

/** How long a write waits for another command. A write takes a fraction of a second. */
const WAIT_MS = 15_000;

/** The wait of a call that has something to print whether or not it can write. */
export const SHORT_WAIT_MS = 2_000;

/** How old a lock is before it is taken from an owner that cannot be asked. */
const FOREIGN_MS = 10 * 60_000;

/** What two readings of one uptime may differ by, in seconds. */
const UPTIME_SLACK = 5;

/** How long Windows may refuse to create a file whose namesake is just being deleted. */
const DELETING_MS = 500;

/** The locks this process holds, by lock file: `{depth, token, trouble}`, `token` null for one that could not be made. */
const held = new Map();

/** The wait in force: `wait`, or a test's shorter one. */
function waitOf(wait) {
  const set = Number(process.env.MAISTER_STATE_WAIT_MS);
  return set > 0 ? Math.min(set, wait) : wait;
}

/**
 * `run` with the lock of the state file `state` held, and its return value; a
 * refused result, in the state writer's shape, when another command keeps it
 * for longer than `wait`.
 */
export function withStateLock(state, run, { wait = WAIT_MS } = {}) {
  const place = placeOf(state);
  const mine = held.get(place.key);
  if (mine !== undefined) {
    mine.depth += 1;
    try {
      return run();
    } finally {
      mine.depth -= 1;
    }
  }
  let made = makeFolder(place.folder);
  let got = made.trouble === null ? acquire(place.lock, waitOf(wait)) : { token: null, trouble: made.trouble };
  if (got.trouble === 'ENOENT') {
    // A refused first write of another command removed the folder in between.
    made = makeFolder(place.folder);
    got = made.trouble === null ? acquire(place.lock, waitOf(wait)) : { token: null, trouble: made.trouble };
  }
  if (got.owner !== undefined) {
    const err = lockedBy(place.lock, got.owner, waitOf(wait));
    return { ok: false, changed: [], errors: [{ code: err.code, message: err.message }], warnings: [] };
  }
  held.set(place.key, { depth: 1, token: got.token, trouble: got.trouble });
  try {
    if (got.token !== null) makeFolder(place.folder);
    return run();
  } finally {
    held.delete(place.key);
    if (got.token !== null) release(place.lock, got.token);
    // A refused first write leaves no folder where there was none.
    if (made.first !== null && !fs.existsSync(state)) removeFolder(place.folder, made.first);
  }
}

/** Why the write under way holds no lock, or null when it holds one. */
export function lockTrouble(state) {
  return held.get(placeOf(state).key)?.trouble ?? null;
}

/**
 * Throws `state-locked` when the lock of `state` is no longer this process's:
 * another machine's command took it for left over. Asked right before the
 * rename, so what that command wrote meanwhile is never replaced.
 */
export function assertHeld(state) {
  const { key, lock } = placeOf(state);
  const mine = held.get(key);
  if (mine === undefined || mine.token === null) return;
  const now = readLock(lock);
  if (now !== null && now.token === mine.token) return;
  throw new Refusal(STATE_LOCKED, 'this write held the lock of the run\'s state for so long that another command took it over. '
    + 'Nothing was written. Run the same command again');
}

/** The lock of `state`: its folder, its file, and the name this process keeps it by, one for every spelling of the path. */
function placeOf(state) {
  const runDir = path.dirname(path.resolve(state));
  const folder = path.join(runDir, DISPLAY_DIR);
  let real = runDir;
  try {
    real = fs.realpathSync(runDir);
  } catch {
    // Not there yet: the first write makes it.
  }
  return { folder, lock: path.join(folder, LOCK_FILE), key: path.join(real, DISPLAY_DIR, LOCK_FILE) };
}

/** The lock's folder with its `.gitignore`: `{trouble}` why it cannot be had, or null, and `first` the topmost folder made for it, or null. */
function makeFolder(folder) {
  try {
    const first = fs.mkdirSync(folder, { recursive: true }) ?? null;
    ignoreAll(folder);
    return { trouble: null, first };
  } catch (err) {
    return { trouble: err.code ?? err.message, first: null };
  }
}

/** Remove the folders `makeFolder` made, from `folder` up to `first`, each only while it is empty. */
function removeFolder(folder, first) {
  try {
    fs.rmSync(path.join(folder, '.gitignore'), { force: true });
    for (let at = folder; at.length >= first.length; at = path.dirname(at)) fs.rmdirSync(at);
  } catch {
    // Something else is in it by now, so it stays.
  }
}

/**
 * The lock file `lock`, created: `{token}`. `{owner}` when a command keeps it
 * past `wait`, and `{token: null, trouble}` when none can be created there.
 */
function acquire(lock, wait) {
  const token = crypto.randomBytes(8).toString('hex');
  const text = `${JSON.stringify({ pid: process.pid, machine: machine(), uptime: uptimeNow(), token })}\n`;
  const start = performance.now();
  let deleting = null;
  for (;;) {
    const error = create(lock, text);
    if (error === null) return { token, trouble: null };
    if (error.code === 'EEXIST') {
      deleting = null;
      const owner = readLock(lock);
      const waited = performance.now() - start;
      if (owner === null) {
        // Let go since, as a rule; one that stays unreadable is a link to nothing.
        if (waited >= wait + DELETING_MS) return { token: null, trouble: error.code };
      } else {
        const { gone, trouble } = isDead(owner) ? removeDead(lock, owner) : { gone: false, trouble: null };
        // A dead lock that cannot be taken, in a folder read-only by now, keeps nobody waiting.
        if (trouble !== null) return { token: null, trouble };
        // Whether this process or another removed it, the next turn creates or waits.
        if (gone) continue;
        if (waited >= wait) return { owner };
      }
    } else {
      // Windows answers so while the last lock is still being deleted.
      if (process.platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) return { token: null, trouble: error.code ?? error.message };
      deleting ??= performance.now();
      if (performance.now() - deleting >= DELETING_MS) return { token: null, trouble: error.code };
    }
    pause(10 + Math.random() * 30);
  }
}

/** Create `file` with `text`, only where there is none: null, or the error. */
function create(file, text) {
  let fd;
  try {
    fd = fs.openSync(file, 'wx');
  } catch (err) {
    return err;
  }
  try {
    fs.writeSync(fd, text);
    return null;
  } catch (err) {
    // A full disk: no lock, and none left behind for others to wait on.
    remove(file);
    return err.code === 'EEXIST' ? Object.assign(new Error(err.message), { code: 'EIO' }) : err;
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * What the lock file says: `{pid, machine, uptime, token, age}`, `age` in
 * milliseconds since it was written. One with no such text, left by a process
 * that died between the two steps of `create`, is known by its stamp. Null when
 * there is none any more.
 */
function readLock(lock) {
  let stat;
  let text;
  try {
    stat = fs.statSync(lock);
    text = fs.readFileSync(lock, 'utf8');
  } catch (err) {
    return err.code === 'ENOENT' ? null : { pid: null, machine: null, uptime: null, token: 'unreadable', age: 0 };
  }
  const age = Date.now() - stat.mtimeMs;
  try {
    const { pid, machine: on, uptime, token } = JSON.parse(text);
    if (Number.isInteger(pid) && pid > 0 && typeof on === 'string' && (uptime === null || Number.isFinite(uptime)) && /^[0-9a-f]{16}$/.test(token)) return { pid, machine: on, uptime, token, age };
  } catch {
    // Not written whole.
  }
  return { pid: null, machine: null, uptime: null, token: `unwritten-${Math.floor(stat.mtimeMs)}`, age };
}

/** Whether the command that made this lock is gone; see the head of this file. */
function isDead(owner) {
  if (owner.machine !== machine()) return owner.age > FOREIGN_MS;
  const uptime = uptimeNow();
  const told = uptime !== null && owner.uptime !== null;
  if (told && uptime < owner.uptime - UPTIME_SLACK) return true;
  try {
    process.kill(owner.pid, 0);
  } catch (err) {
    // Any other answer, EPERM above all, is a process that is there.
    if (err.code === 'ESRCH') return true;
  }
  return !told && owner.age > FOREIGN_MS;
}

/** How long this machine has been up, in whole seconds, or null where a sandbox refuses to say. */
function uptimeNow() {
  try {
    return Math.floor(os.uptime());
  } catch {
    return null;
  }
}

/** Remove the dead lock `owner` read from `lock`, once: whether it is `gone`, and the `trouble` when no claim on it can be made. */
function removeDead(lock, owner) {
  // The claim is a lock too, so one left by a process that died here is taken the same way.
  const claim = `${path.join(path.dirname(lock), LOCK_FILE)}.${owner.token}`;
  const got = acquire(claim, 0);
  if (typeof got.token !== 'string') return { gone: false, trouble: got.trouble ?? null };
  try {
    const now = readLock(lock);
    return { gone: now === null || now.token !== owner.token || remove(lock), trouble: null };
  } finally {
    release(claim, got.token);
  }
}

/** Remove the lock file while it is this process's own. */
function release(lock, token) {
  if (readLock(lock)?.token === token) remove(lock);
}

/** Remove `file`, trying again for a moment where something still reads it: whether it is gone. */
function remove(file) {
  for (let turn = 0; ; turn += 1) {
    try {
      fs.rmSync(file, { force: true });
      return true;
    } catch {
      if (turn === 10) return false;
      pause(20);
    }
  }
}

let machineCache = null;

/**
 * This machine, as a lock names it: a hash, since the name may be a person's.
 * Of the host name and the platform, and on Linux of the process namespace,
 * since a container counts its processes apart from the machine's.
 */
function machine() {
  if (machineCache !== null) return machineCache;
  let space = '';
  try {
    space = fs.readlinkSync('/proc/self/ns/pid');
  } catch {
    // Only Linux has them.
  }
  machineCache = crypto.createHash('sha256').update(`${os.hostname()}\n${process.platform}\n${space}`).digest('hex').slice(0, 16);
  return machineCache;
}

/** Wait `ms` milliseconds; every write here is synchronous. */
function pause(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** The refusal of a write that `owner` kept waiting. */
function lockedBy(lock, owner, wait) {
  const here = owner.machine === machine();
  const who = here ? `another command (process ${owner.pid})` : owner.machine === null ? 'another command' : 'a command on another machine or in a container';
  const gone = here ? `process ${owner.pid} is no maister command` : 'no other command works on this run';
  return new Refusal(STATE_LOCKED, `${who} has been writing this run's state, and it did not finish within ${Math.max(1, Math.round(wait / 1000))} seconds. `
    + `Nothing was written. Run the same command again. If it is refused again and ${gone}, delete ${lock} and run it once more`);
}
