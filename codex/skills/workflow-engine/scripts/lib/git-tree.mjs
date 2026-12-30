/**
 * The engine's git reads: the commit a run starts from, and the trees a
 * verification cycle reviews.
 *
 * Why this module exists. Maister commits only when a run is finalized, so
 * what a run changed is the distance from the commit it was frozen on to the
 * working tree, untracked files included. Each verification reviewer used to
 * work that out with its own `git diff` and `git log`, differently every time.
 * The freeze now records the base (`task.base_commit`), and `review-brief`
 * measures from it once per cycle, here. One verb moves it afterwards:
 * `move-base`, once the default branch has been merged into the run's branch,
 * so the merged-in work stops counting as the run's own. It reads the same
 * dirty paths the freeze reads (`dirtyPaths`) and checks ancestry here
 * (`isAncestor`); the state writer records the move.
 *
 * What it never does. It never writes the user's index, never commits, never
 * stashes and never moves a ref. The working tree is captured as a tree id
 * through a temporary index of its own (`GIT_INDEX_FILE` pointed at a file in
 * the OS temp directory, removed afterwards): `read-tree` of the base, `add -u`
 * for the tracked files, the untracked, not-ignored ones added by name, then
 * `write-tree`. Never `add -A` with the exclude: when the project's .gitignore
 * already ignores `.maister/`, git takes the exclude pathspec as naming an
 * ignored path and exits 1, which would drop the whole snapshot. The blobs and the tree land in the object
 * store as unreferenced objects, which is what lets a later cycle diff against
 * an earlier one with no commit to point at. `status` runs with
 * `GIT_OPTIONAL_LOCKS=0`, so it does not refresh the user's index either.
 *
 * Where the object store refuses that write — a sandbox that keeps `.git`
 * read-only — the snapshot is written once more into an object folder the
 * caller names (`snapshot`'s `fallback`), with the repository's own objects as
 * its alternate. Every read of a snapshot tree then names that folder
 * (`objects`), and the folder lasts, because a later cycle diffs against an
 * earlier one.
 *
 * Every call has a deadline. A fresh temporary index has no stat cache, so the
 * snapshot hashes every tracked file of the project: it gets a generous budget
 * (`SNAPSHOT_TIMEOUT_MS`, overridable through `MAISTER_SNAPSHOT_TIMEOUT_MS`)
 * and the other reads a short one. A call that fails or runs out of time comes
 * back as `{ok: false, error}`; nothing here throws, so a caller turns a
 * failure into a warning and never stalls.
 *
 * Paths are as git spells them: relative to the repository's top, with `/`.
 * The project's own `.maister/` is excluded from every read, wherever the
 * project root sits inside the repository.
 *
 * Zero dependencies, `node:` builtins only, Node >= 20.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { startProgram } from '../../../../lib/start-program.mjs';
import { ignoreAll } from './display-files.mjs';

/** The budget of one ordinary git read. */
const READ_TIMEOUT_MS = 30_000;

/** The budget of the whole snapshot: every tracked file is hashed through a cold index. */
export const SNAPSHOT_TIMEOUT_MS = Number(process.env.MAISTER_SNAPSHOT_TIMEOUT_MS) > 0
  ? Number(process.env.MAISTER_SNAPSHOT_TIMEOUT_MS)
  : 300_000;

/** Large enough for a patch of a big change; a larger one is a failed read, reported. */
const MAX_BUFFER = 512 * 1024 * 1024;

/** The most dirty paths a freeze records; a tree past it is named in a warning instead. */
export const DIRTY_MAX = 1000;

/** The project's own directory, never part of what a run changed. */
const OWN_DIR = '.maister';

/** The spawn errors that mean git never started: not found, not allowed to run, or refused by a sandbox. */
const START_FAILURES = new Set(['ENOENT', 'EACCES', 'EPERM']);

/**
 * Why git never started, as a sentence naming the cause, or null when `error`
 * is no start failure. A sandbox that refuses a child process answers EPERM,
 * a `git` the system may not run EACCES, and a missing one ENOENT; none of
 * them says anything about whether the project is a repository.
 */
export function startFailure(error) {
  if (!error || !START_FAILURES.has(error.code)) return null;
  const raw = typeof error.message === 'string' && error.message !== '' ? ` (${error.message})` : ` (${error.code})`;
  return error.code === 'ENOENT'
    ? `git could not be started: it is not installed or not on the PATH${raw}`
    : `git could not be started: the system refused to run it, as a sandbox around the session may${raw}`;
}

/**
 * Run one git command. `{ok, stdout}` on exit 0, else `{ok: false, error,
 * timedOut, status}` with git's last stderr line or the reason it never ran;
 * `status` is git's exit code, null when it never ran or was killed. A git
 * that could not be started at all also carries `started: false`. `why` is
 * the first `error:` line git printed, where it did: the last one often only
 * says that something failed, the first names the file it stumbled over.
 */
function git(cwd, args, { env = {}, timeout = READ_TIMEOUT_MS, input = null } = {}) {
  const childEnv = { ...process.env, GIT_OPTIONAL_LOCKS: '0', ...env };
  // An index or an object store inherited from a caller's environment would be
  // read, or written, in place of the one each call means; only the snapshot
  // names an index, and only a call on a snapshot's object folder names a store.
  for (const name of ['GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES']) {
    if (!Object.hasOwn(env, name)) delete childEnv[name];
  }
  const result = startProgram('git', ['-c', 'core.quotepath=false', ...args], {
    cwd,
    env: childEnv,
    encoding: 'utf8',
    stdio: [input === null ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    ...(input === null ? {} : { input }),
    timeout,
    killSignal: 'SIGKILL',
    maxBuffer: MAX_BUFFER,
    windowsHide: true,
  });
  if (result.error) {
    const failed = startFailure(result.error);
    if (failed !== null) return { ok: false, timedOut: false, status: null, started: false, error: failed };
    const timedOut = result.error.code === 'ETIMEDOUT';
    return { ok: false, timedOut, status: null, error: timedOut ? `git ${args[0]} did not finish within ${timeout} ms` : `git ${args[0]} could not run: ${result.error.message}` };
  }
  if (result.status !== 0) {
    const lines = String(result.stderr ?? '').trim().split(/\r?\n/).filter(Boolean);
    const last = lines.at(-1);
    const why = lines.find(line => line.startsWith('error: '))?.slice('error: '.length).trim();
    return { ok: false, timedOut: false, status: result.status, ...(why ? { why } : {}), error: `git ${args[0]} exited ${result.status ?? result.signal}${last ? `: ${last}` : ''}` };
  }
  return { ok: true, stdout: result.stdout };
}

/**
 * The repository holding the project root: `{ok: true, repo}`, the repo being
 * its top and the project root's place inside it as a `/`-ended prefix (`''`
 * when they are one). `{ok: false, cause: 'git-unavailable', error}` when git
 * could not be started, so whether the project is a repository is unknown;
 * `{ok: false, cause: 'unreadable', error}` when git ran and failed although a
 * `.git` entry stands at the root or above it, as in a sandbox that shows a
 * linked worktree and not the repository it belongs to;
 * `{ok: false, cause: 'not-a-repository'}` when git ran and there is none.
 */
export function findRepo(projectRoot) {
  const none = { ok: false, cause: 'not-a-repository' };
  let root;
  try {
    root = fs.realpathSync.native(projectRoot);
  } catch {
    return none;
  }
  const found = git(root, ['rev-parse', '--show-toplevel']);
  if (!found.ok && found.started === false) return { ok: false, cause: 'git-unavailable', error: found.error };
  if (!found.ok) return gitEntryAbove(root) ? { ok: false, cause: 'unreadable', error: found.error } : none;
  let top = found.stdout.trim();
  try {
    top = fs.realpathSync.native(top);
  } catch {
    return none;
  }
  const relative = path.relative(top, root);
  if (relative.startsWith('..') || path.isAbsolute(relative)) return none;
  const prefix = relative === '' ? '' : `${relative.split(path.sep).join('/')}/`;
  return { ok: true, repo: { top, prefix } };
}

/** Whether a `.git` file or folder stands in `dir` or in a folder above it. */
function gitEntryAbove(dir) {
  for (let at = dir; ; at = path.dirname(at)) {
    if (fs.lstatSync(path.join(at, '.git'), { throwIfNoEntry: false })) return true;
    if (path.dirname(at) === at) return false;
  }
}

/** The repository holding the project root, as `findRepo` finds it, or null when there is none to read. */
export function repoOf(projectRoot) {
  const found = findRepo(projectRoot);
  return found.ok ? found.repo : null;
}

/** The project's own directory, as a repository-relative path. */
export function ownDirOf(repo) {
  return `${repo.prefix}${OWN_DIR}`;
}

/** The pathspec every read takes: the whole repository but the project's own directory. */
function scope(repo) {
  return ['--', '.', `:(top,exclude)${ownDirOf(repo)}`];
}

/**
 * The text of a repository-relative `file` as the last commit holds it, or null
 * when there is none to read: no commit yet, the file not in it, or no git.
 */
export function committedText(repo, file) {
  const found = git(repo.top, ['cat-file', 'blob', `HEAD:${file}`]);
  return found.ok ? found.stdout : null;
}

/** The commit `rev` names, or null when it names none. */
export function commitOf(repo, rev) {
  const found = git(repo.top, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`]);
  return found.ok ? found.stdout.trim() : null;
}

/**
 * Whether commit `a` is an ancestor of commit `b`, a commit counting as its
 * own: `{ok: true, ancestor}`, or `{ok: false, error}` when git could not
 * answer. `merge-base --is-ancestor` exits 1 for "no", and anything else
 * that is not 0 is a failed read.
 */
export function isAncestor(repo, a, b) {
  const found = git(repo.top, ['merge-base', '--is-ancestor', a, b]);
  if (found.ok) return { ok: true, ancestor: true };
  if (found.status === 1) return { ok: true, ancestor: false };
  return found;
}

/**
 * The environment of a call that reads, or writes, a snapshot's object folder:
 * the folder as the object directory and the repository's own store as its
 * alternate. `objects` is one folder, or a list when a read needs the trees of
 * several. Empty when there is none, so the call uses the repository's store
 * alone.
 */
function storeEnv(repo, objects) {
  const [folder, ...more] = [objects].flat().filter(Boolean);
  if (folder === undefined) return {};
  const store = git(repo.top, ['rev-parse', '--git-path', 'objects']);
  const others = [...more, ...(store.ok ? [path.resolve(repo.top, store.stdout.trim())] : [])];
  return { GIT_OBJECT_DIRECTORY: folder, ...(others.length ? { GIT_ALTERNATE_OBJECT_DIRECTORIES: others.join(path.delimiter) } : {}) };
}

/** Whether a tree (or any object) is still in the object store, or in a snapshot's object folder `objects`. */
export function hasObject(repo, id, objects = null) {
  return typeof id === 'string' && /^[0-9a-f]{7,64}$/.test(id) && git(repo.top, ['cat-file', '-e', `${id}^{tree}`], { env: storeEnv(repo, objects) }).ok;
}

/**
 * What a freeze records: HEAD, and the paths already dirty then — modified,
 * staged or untracked, the project's own directory left out. Null when the
 * project is not in a repository (nothing to record and nothing to say);
 * `{warning, unread}` when git could not be started or could not read the
 * repository, so no base is recorded, the reason is said and a later write
 * tries again (`baseLater`); `{warning}` when HEAD has no commit; `{sha, dirty, warning?}`
 * otherwise, the warning naming a status that could not be read or a dirty
 * list cut at `DIRTY_MAX`.
 */
export function baseAtFreeze(projectRoot) {
  const found = findRepo(projectRoot);
  if (!found.ok && found.cause === 'not-a-repository') return null;
  if (!found.ok) {
    const cause = found.cause === 'git-unavailable' ? found.error : `git can't read this project's repository (${found.error})`;
    return {
      unread: found.cause === 'git-unavailable' ? 'not-started' : 'unreadable',
      warning: `base-commit-unrecorded: ${cause}, so the run does not know yet which commit its changes start from. The work can go on. `
        + "The run tries again at each step; if it can't be certain, the check of the finished work may ask you what to compare with. "
        + "If this session runs in a sandbox, let it read the folder that holds the repository's .git data",
    };
  }
  const { repo } = found;
  const sha = commitOf(repo, 'HEAD');
  if (sha === null) {
    return { warning: 'base-commit-unrecorded: the repository has no commit yet, so the run records no base; review-brief will need --base' };
  }
  const status = dirtyPaths(repo);
  if (!status.ok) {
    return { sha, dirty: [], warning: `base-dirty-unread: ${status.error}; the base is recorded with no dirty paths` };
  }
  const { dirty } = status;
  if (dirty.length > DIRTY_MAX) {
    return { sha, dirty: dirty.slice(0, DIRTY_MAX), warning: `base-dirty-cut: ${dirty.length} paths were dirty at the freeze; the first ${DIRTY_MAX} are recorded` };
  }
  return { sha, dirty };
}

/** What a base filled in after the freeze was read from, as the run records it. */
const FILLED_FROM = "the repository's own log of this checkout";

/**
 * The base of a run whose freeze could not read git, looked for later: `{sha,
 * dirty: [], from}`, or null while git still cannot say it for certain. `at` is
 * the freeze's stamp. Which paths were dirty then is lost.
 */
export function baseLater(projectRoot, at) {
  const found = findRepo(projectRoot);
  if (!found.ok) return null;
  const { sha, certain } = startByLog(found.repo, at);
  return certain ? { sha, dirty: [], from: FILLED_FROM } : null;
}

/** An entry of HEAD's log: the commit left, the commit reached, when, and what moved it. */
const LOG_ENTRY = /^([0-9a-f]{40,64}) ([0-9a-f]{40,64}) .*?> (\d+) [+-]\d{4}(?:\t(.*))?$/;

/** The moves that add the run's own work and bring in nobody else's. */
const OWN_COMMIT = /^commit(?: \(amend\))?: /;

/** The seconds round the freeze in which a move cannot be told as before or after it: stamps are whole seconds. */
const LOG_SLACK = 1;

/**
 * Where HEAD stood at the time `at`, by its own log in this checkout: `{sha,
 * certain}`, `sha` null when the log does not say. The log is per worktree and
 * holds every move, so it needs no guess from a branch. It is believed only
 * when it is whole (each entry leaves the commit the last one reached, times
 * never go back, the last reaches HEAD) and no move falls round `at`.
 *
 * `certain` also asks that everything since is the run's own: only plain or
 * amended commits, or moves to the same commit, with `sha` behind HEAD and no
 * merge between. After a merge, a pull or a rebase the commit is still where
 * the run started, but what came in would count as the run's work.
 *
 * What the log cannot show: a commit made after `at` whose committer date was
 * set by hand to a time between the last move and `at` reads as made before.
 */
export function startByLog(repo, at) {
  const unknown = { sha: null, certain: false };
  const frozen = Math.floor(Date.parse(at) / 1000);
  const place = git(repo.top, ['rev-parse', '--git-path', 'logs/HEAD']);
  const head = commitOf(repo, 'HEAD');
  if (!Number.isFinite(frozen) || !place.ok || head === null) return unknown;
  let text;
  try {
    text = fs.readFileSync(path.resolve(repo.top, place.stdout.trim()), 'utf8');
  } catch {
    return unknown;
  }
  const moves = text.split('\n').filter(line => line !== '').map(line => LOG_ENTRY.exec(line));
  if (moves.length === 0 || moves.includes(null)) return unknown;
  const entries = moves.map(([, from, to, time, what = '']) => ({ from, to, time: Number(time), what }));
  const whole = entries.every((entry, index) => index === 0 || (entry.from === entries[index - 1].to && entry.time >= entries[index - 1].time));
  if (!whole || entries.at(-1).to !== head || entries.some(({ time }) => Math.abs(time - frozen) <= LOG_SLACK)) return unknown;
  const before = entries.findLast(({ time }) => time < frozen);
  if (before === undefined) return unknown;
  const sha = before.to;
  const own = entries.filter(({ time }) => time > frozen).every(({ from, to, what }) => from === to || OWN_COMMIT.test(what));
  const merges = git(repo.top, ['rev-list', '--merges', '--max-count=1', `${sha}..HEAD`]);
  const behind = isAncestor(repo, sha, head);
  return { sha, certain: own && merges.ok && merges.stdout.trim() === '' && behind.ok && behind.ancestor };
}

/**
 * The default branch as `{name, sha}`, the remote's own mark first, or null
 * when none of the usual names is there.
 */
export function defaultBranch(repo) {
  const marked = git(repo.top, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
  for (const name of [...(marked.ok ? [marked.stdout.trim()] : []), 'origin/main', 'origin/master', 'main', 'master']) {
    const sha = commitOf(repo, name);
    if (sha !== null) return { name: name.replace(/^origin\//, ''), sha };
  }
  return null;
}

/** The commit `a` and `b` last had in common, or null. */
export function mergeBase(repo, a, b) {
  const found = git(repo.top, ['merge-base', a, b]);
  return found.ok ? found.stdout.trim() : null;
}

/**
 * The paths dirty now — modified, staged or untracked, the project's own
 * directory left out — sorted, each once: `{ok: true, dirty}`, or `{ok: false,
 * error}` for a status that could not be read. Every path, uncut: the freeze
 * cuts its record at `DIRTY_MAX`, and a move keeps only the paths its record
 * already holds.
 */
export function dirtyPaths(repo) {
  const status = git(repo.top, ['status', '--porcelain=v1', '-z', '--untracked-files=all', ...scope(repo)]);
  if (!status.ok) return status;
  return { ok: true, dirty: [...new Set(statusPaths(status.stdout))].sort() };
}

/** The paths of `status --porcelain=v1 -z`: `XY path`, and a rename's or copy's source after it. */
function statusPaths(text) {
  const tokens = text.split('\0');
  const paths = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.length < 4) continue;
    paths.push(token.slice(3));
    if (/[RC]/.test(token.slice(0, 2))) {
      if (tokens[i + 1]) paths.push(tokens[i + 1]);
      i++;
    }
  }
  return paths;
}

/**
 * The working tree as a tree id, through a temporary index seeded from
 * `base`. `{ok: true, tree}`, or `{ok: false, error}` for a step that failed
 * or a budget that ran out; the temporary index is removed either way.
 *
 * `fallback` names the object folder to write into when the repository refuses
 * the objects: once, only when `add` or `write-tree` failed without running
 * out of time, and within the same budget. The folder is made with a
 * `.gitignore` of `*` and an `info/alternates` naming the repository's store,
 * and removed again when it was new and the second capture fails too. A
 * capture written there comes back with `objects` (the folder) and a
 * `warning`; a failed one with the first error, or the second when that one
 * ran out of time.
 */
export function snapshot(repo, base, { timeout = SNAPSHOT_TIMEOUT_MS, fallback = null } = {}) {
  const deadline = Date.now() + timeout;
  const left = () => Math.max(1, deadline - Date.now());
  const first = capture(repo, base, {}, left);
  if (first.ok || fallback === null || first.timedOut || !WRITING_STEPS.has(first.step)) return first;
  const fresh = !fs.existsSync(fallback);
  try {
    prepareFolder(repo, fallback);
  } catch {
    return first;
  }
  const second = capture(repo, base, storeEnv(repo, fallback), left);
  if (!second.ok) {
    if (fresh) fs.rmSync(fallback, { recursive: true, force: true });
    return second.timedOut ? second : first;
  }
  return {
    ...second,
    objects: fallback,
    warning: `the repository refused the snapshot's objects (${first.error}), so they were written to ${fallback}, with the repository's own objects as its alternate`,
  };
}

/** The steps of a capture that write objects, whose failure the fallback answers. */
const WRITING_STEPS = new Set(['add', 'write-tree']);

/**
 * One capture of the working tree through a temporary index, under `store`
 * (`storeEnv`): `{ok: true, tree}`, or the failed call's result with `step`,
 * the git command that failed.
 */
function capture(repo, base, store, left) {
  let dir = null;
  const failed = (step, result) => ({ ...result, step });
  try {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-snapshot-'));
    const env = { ...store, GIT_INDEX_FILE: path.join(dir, 'index') };
    const seeded = git(repo.top, ['read-tree', base], { env, timeout: left() });
    if (!seeded.ok) return failed('read-tree', seeded);
    const updated = git(repo.top, ['add', '-u', ...scope(repo)], { env, timeout: left() });
    if (!updated.ok) return failed('add', updated);
    // Untracked against the base, as `add -A` would see them: the same scope,
    // the standard ignore rules, each path added literally by name.
    const others = git(repo.top, ['ls-files', '--others', '--exclude-standard', '-z', ...scope(repo)], { env, timeout: left() });
    if (!others.ok) return failed('ls-files', others);
    if (others.stdout.split('\0').some(Boolean)) {
      const added = git(repo.top, ['add', '--pathspec-from-file=-', '--pathspec-file-nul'], { env: { ...env, GIT_LITERAL_PATHSPECS: '1' }, timeout: left(), input: others.stdout });
      if (!added.ok) return failed('add', added);
    }
    const written = git(repo.top, ['write-tree'], { env, timeout: left() });
    if (!written.ok) return failed('write-tree', written);
    return { ok: true, tree: written.stdout.trim() };
  } catch (err) {
    return { ok: false, timedOut: false, step: null, error: `the temporary index could not be prepared: ${err.message}` };
  } finally {
    if (dir !== null) fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * A snapshot's object folder made ready: ignored by git as a whole, and naming
 * the repository's store as its alternate in `info/alternates`, so a reader
 * that sets only `GIT_OBJECT_DIRECTORY` to it still reads every object. Kept
 * as it is when it already holds both.
 */
function prepareFolder(repo, folder) {
  ignoreAll(folder);
  const alternates = path.join(folder, 'info', 'alternates');
  if (fs.existsSync(alternates)) return;
  const store = git(repo.top, ['rev-parse', '--git-path', 'objects']);
  if (!store.ok) throw new Error(store.error);
  fs.mkdirSync(path.dirname(alternates), { recursive: true });
  fs.writeFileSync(alternates, `${path.resolve(repo.top, store.stdout.trim())}\n`);
}

/**
 * The files that differ between two trees, one entry per path in path order:
 * `{path, status, added, removed}` — `status` git's letter (A, M, D, T), the
 * counts null and `binary: true` for a binary file. Renames are not detected,
 * so a moved file reads as one deleted and one added. Read through `objects`
 * when either tree is a snapshot written to that folder.
 */
export function changedBetween(repo, from, to, objects = null) {
  const env = storeEnv(repo, objects);
  const names = git(repo.top, ['diff-tree', '-r', '--no-renames', '--name-status', '-z', from, to, ...scope(repo)], { env });
  if (!names.ok) return names;
  const counts = git(repo.top, ['diff-tree', '-r', '--no-renames', '--numstat', '-z', from, to, ...scope(repo)], { env });
  if (!counts.ok) return counts;
  const byPath = new Map();
  const tokens = names.stdout.split('\0');
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    if (tokens[i] === '') break;
    byPath.set(tokens[i + 1], { path: tokens[i + 1], status: tokens[i].charAt(0), added: null, removed: null });
  }
  for (const record of counts.stdout.split('\0')) {
    const match = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(record);
    if (!match || !byPath.has(match[3])) continue;
    const entry = byPath.get(match[3]);
    if (match[1] === '-') entry.binary = true;
    else Object.assign(entry, { added: Number(match[1]), removed: Number(match[2]) });
  }
  return { ok: true, changed: [...byPath.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) };
}

/** `N files changed, I insertions(+), D deletions(-)` between two trees, read through `objects` when one is a snapshot's there. */
export function shortstat(repo, from, to, objects = null) {
  const found = git(repo.top, ['diff-tree', '-r', '--no-renames', '--shortstat', from, to, ...scope(repo)], { env: storeEnv(repo, objects) });
  if (!found.ok) return found;
  return { ok: true, text: found.stdout.trim() || '0 files changed' };
}

/** The patch between two trees, as `git diff` prints it, read through `objects` when one is a snapshot's there. */
export function patch(repo, from, to, objects = null) {
  const found = git(repo.top, ['diff-tree', '-r', '-p', '--no-renames', '--no-color', from, to, ...scope(repo)], { env: storeEnv(repo, objects) });
  if (!found.ok) return found;
  return { ok: true, text: found.stdout };
}

/** The untracked, not-ignored paths of the working tree, read from the user's index without writing it. */
export function untrackedPaths(repo) {
  const found = git(repo.top, ['ls-files', '--others', '--exclude-standard', '-z', ...scope(repo)]);
  if (!found.ok) return found;
  return { ok: true, paths: new Set(found.stdout.split('\0').filter(Boolean)) };
}

/** How many paths one `check-attr` call names, so a large change never outgrows a command line. */
const ATTR_BATCH = 200;

/**
 * The paths among `paths` the repository's attributes mark
 * `linguist-generated` (set, or any value but `false`), read from the
 * working tree's `.gitattributes`.
 */
export function generatedPaths(repo, paths) {
  const marked = new Set();
  for (let at = 0; at < paths.length; at += ATTR_BATCH) {
    const found = git(repo.top, ['check-attr', '-z', 'linguist-generated', '--', ...paths.slice(at, at + ATTR_BATCH)]);
    if (!found.ok) return found;
    const tokens = found.stdout.split('\0');
    for (let i = 0; i + 2 < tokens.length; i += 3) {
      const value = tokens[i + 2];
      if (value !== 'unspecified' && value !== 'unset' && value !== 'false') marked.add(tokens[i]);
    }
  }
  return { ok: true, paths: marked };
}

/**
 * The new-side line ranges a patch touches, `[{path, start, end}]`, and the
 * paths it touches at all. A hunk's range includes its context lines, so a
 * finding a line or two beside a change still reads as inside it; a pure
 * deletion is the one line it sits before. A deleted file has no new side and
 * is named in `files` only.
 */
export function parseHunks(text) {
  const hunks = [];
  const files = new Set();
  let current = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      current = null;
      continue;
    }
    if (line.startsWith('--- ')) {
      const old = pathOfHeader(line.slice(4), 'a/');
      if (old !== null) files.add(old);
      continue;
    }
    if (line.startsWith('+++ ')) {
      current = pathOfHeader(line.slice(4), 'b/');
      if (current !== null) files.add(current);
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk && current !== null) {
      const start = Number(hunk[1]);
      const length = hunk[2] === undefined ? 1 : Number(hunk[2]);
      hunks.push({ path: current, start: Math.max(1, start), end: Math.max(1, start + Math.max(length, 1) - 1) });
    }
  }
  return { hunks, files: [...files].sort() };
}

/** A `---`/`+++` header's path without its prefix; null for `/dev/null`. */
function pathOfHeader(raw, prefix) {
  let value = raw.replace(/\t.*$/, '');
  if (value === '/dev/null') return null;
  if (value.startsWith('"') && value.endsWith('"')) value = unquote(value.slice(1, -1));
  return value.startsWith(prefix) ? value.slice(prefix.length) : value;
}

/** Git's C-style quoting undone: `\\`, `\"`, `\t`, `\n` and octal bytes. */
function unquote(text) {
  const bytes = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch !== '\\') {
      bytes.push(...Buffer.from(ch, 'utf8'));
      continue;
    }
    const next = text[++i];
    if (/[0-7]/.test(next)) {
      bytes.push(parseInt(text.slice(i, i + 3), 8));
      i += 2;
    } else {
      bytes.push(({ t: 9, n: 10, r: 13, '"': 34, '\\': 92 })[next] ?? next.charCodeAt(0));
    }
  }
  return Buffer.from(bytes).toString('utf8');
}
