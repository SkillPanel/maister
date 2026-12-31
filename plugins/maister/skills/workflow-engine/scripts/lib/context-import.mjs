/**
 * Copy context into a run's task directory: the one way a node brings a file
 * or a directory in from elsewhere.
 *
 * Why this module exists. A node that imports context — a research report, a
 * product brief and its mockups, an architecture document, a context pack —
 * used to copy it with a shell command. A driven session's permissions allow
 * the file tools inside the task directory and this engine's script, and not
 * an arbitrary shell copy, so the copy was refused and the node failed with it.
 * The file tools are no substitute: a mockup is often binary, and they write
 * text. So the copy is done here, by the script every session can already run,
 * byte for byte.
 *
 * Given the run's state, a destination directory inside the run and one or
 * more sources, it copies each source to `<to>/<its name>` — a directory
 * recursively — or, with `as`, the one source to `<to>/<as>`. Links are copied
 * as what they point at, so nothing in the run points outside it, and a copy
 * already there is replaced, so importing again on a re-run gives the source as
 * it is now. Each source is judged on its own: one that is missing, lies
 * outside the area it may come from, overlaps the destination or fails to
 * copy is reported and the rest are still copied.
 *
 * Sources come from inside the project only, judged with every link resolved:
 * a path outside it, a link out of it, or a directory holding such a link is
 * skipped and nothing of it is copied. The call is allowed where an arbitrary
 * read is not, and a task directory may leave the machine, so it must not
 * carry a file the host's own permissions would have asked about. The
 * directory is checked whole before anything is copied, so a refused one
 * leaves no part of itself in the run.
 *
 * The same check refuses a link that cannot be copied as what it points at: one
 * that leads back to itself, whose copy would have no end, one that points at
 * nothing, and one whose target holds the destination or lies in it. It also
 * refuses links that lead to the same folders so often that the copy would
 * write far more than the source holds.
 *
 * The check lists what is to be copied by real path, and the copy reads that
 * list and follows no link of its own, so it can reach nothing the check did
 * not see. It is not `fs.cpSync`: with `dereference` that call still leaves a
 * link inside a directory a link on Node 22 and 24, and on a link to itself it
 * ends the process there, past any `catch`. The copy is made in the run's
 * scratch folder and moved to its place once whole, so one that fails leaves an
 * earlier copy as it was, and one cut short leaves nothing where a step reads.
 * A named pipe or a socket inside a directory holds nothing to copy and is left
 * out.
 *
 * One wider area is admitted: the workspace a member run belongs to. A run the
 * cockpit starts in a member of a workspace lives in that member's checkout,
 * or in a worktree under its `.worktrees/`, while every input it is handed —
 * the context pack, a research report, a design — lies under the workspace
 * root, which the session is already granted. So for a run the cockpit drives,
 * the workspace root is admitted beside the project, by the same rule: a link
 * out of it, or a directory holding one, is still skipped. A terminal run is
 * judged against its project alone, wherever it lies.
 *
 * The workspace is found on disk, never taken from a path a session gives or
 * records: it is the nearest directory above the project holding
 * `.maister/umbrella.yml`, and it counts only when that manifest declares a
 * member whose checkout is this project, or holds it directly under
 * `.worktrees/`, compared with links resolved. A member is a link to a
 * repository elsewhere as often as not, so a run reached by its real path
 * has no workspace above it; the cwd its driver records is then searched the
 * same way, and only when it is the project under another spelling. A member
 * path that is absolute or climbs with `..` declares nothing here. A
 * manifest a session could write itself lies inside its project or inside the
 * workspace already, so no state or argument widens the area further.
 *
 * It writes no state. Recording what was imported, and what a skipped source
 * means for the node, stays with the node's own `write-state`.
 *
 * Refusals of the whole call, as `{ok: false, code, message}`, nothing copied:
 * `import-state-unreadable`, `import-not-a-run`, `import-destination-outside`,
 * `import-destination-reserved`. A skipped source carries one of
 * `import-source-missing`, `import-source-outside`, `import-source-overlaps`,
 * `import-copy-failed`.
 *
 * Zero dependencies, `node:` builtins only, Node >= 20.
 */

import fs from 'node:fs';
import path from 'node:path';
import { parse, isPlainObject } from './state-read.mjs';
import { projectRootOf } from './state.mjs';
import { readDefinition } from './definition.mjs';
import { isTerminalDriver } from './driver.mjs';
import { SCRATCH_DIR, scratchDir } from './scratch-dir.mjs';
import { replaceFile } from '../../../../lib/canonical.mjs';

/** The run's own folders, written by the engine alone: never a destination. */
const RESERVED = ['gates', 'display'];

/** The workspace manifest, under the workspace root, and the folder a member's worktrees sit in. */
const MANIFEST = ['.maister', 'umbrella.yml'];
const WORKTREES = '.worktrees';

/**
 * How much of a source may be written a second time or more because several
 * links lead to it. A source with no such links is never held to it.
 */
const REPEATED = { entries: 100_000, bytes: 1024 ** 3 };

/** What a skipped source says for each fault `survey` finds, one that leaves the project aside. */
const FAULTS = {
  overlaps: (given, { link, real }) => ({
    code: 'import-source-overlaps',
    message: `${given} cannot be copied: its link ${link} leads to ${real}, which holds the destination or lies inside it. Remove the link, or import the files it needs one by one.`,
  }),
  loop: (given, { link }) => ({
    code: 'import-copy-failed',
    message: `${given} could not be copied: its link ${link} leads back to itself, so the copy would never end. Remove the link, or import the files it needs one by one.`,
  }),
  broken: (given, { link, reason }) => ({
    code: 'import-copy-failed',
    message: `${given} could not be copied: its link ${link} cannot be followed (${reason}). Remove or mend the link, then import again.`,
  }),
  special: given => ({
    code: 'import-copy-failed',
    message: `${given} could not be copied: it is neither a file nor a directory.`,
  }),
  repeated: given => ({
    code: 'import-copy-failed',
    message: `${given} could not be copied: its links lead to the same folders so often that the copy would write far more than it holds. Remove those links, or import the files it needs one by one.`,
  }),
};

/**
 * Copy `from` (a list of paths, each absolute or relative to the project root)
 * into `to` (a directory relative to the run directory of `state`), the one
 * source renamed to `as` when it is given.
 *
 * Returns `{ok, to, copied: [{from, to, files}], skipped: [{from, code,
 * message}]}` — `ok` true when at least one source was copied, the others
 * still listed under `skipped`, and false when none was — or `{ok: false, code,
 * message}` for a refusal. Every path it reports is relative to the run
 * directory and spelled with `/`.
 */
export function importContext({ state, to, from, as = null }) {
  let doc;
  try {
    doc = parse(fs.readFileSync(state, 'utf8'));
  } catch (err) {
    return refuse('import-state-unreadable',
      `${state} cannot be read as a state document (${err.message}). Point --state at the run's orchestrator-state.yml.`);
  }
  if (!isPlainObject(doc) || !isPlainObject(doc.workflow)) {
    return refuse('import-not-a-run',
      `${state} carries no workflow block, so the engine never froze it. Import into a frozen run.`);
  }

  const runDir = path.dirname(path.resolve(state));
  const destination = destinationOf(runDir, to);
  if (!destination.ok) return destination;
  const { dir } = destination;

  const root = projectRootOf(runDir);
  const project = realOf(root);
  const workspace = workspaceOf(doc, root, project);
  const areas = workspace === null ? [project] : [project, workspace];
  const reach = workspace === null ? 'the project' : 'the project and its workspace';
  const admitted = workspace === null ? root : `${root} or the workspace it belongs to, ${workspace}`;
  const copied = [];
  const skipped = [];
  for (const given of from) {
    const source = path.resolve(root, given);
    if (!isPresent(source)) {
      skipped.push({ from: given, code: 'import-source-missing', message: `${given} does not exist (read as ${source})` });
      continue;
    }
    const target = path.join(dir, as ?? path.basename(source));
    let found;
    try {
      found = survey(source, areas, realOf(target));
    } catch (err) {
      skipped.push({ from: given, code: 'import-copy-failed', message: `${given} could not be read to check its links: ${err.message}` });
      continue;
    }
    const { fault, start, nodes } = found;
    if (fault?.kind === 'outside') {
      const through = fault.link === null ? '' : ` through the link ${fault.link}`;
      skipped.push({ from: given, code: 'import-source-outside', message: `${given} reaches outside ${reach}${through} (read as ${fault.real}); import copies only from inside ${admitted}. Have the person copy the file into the project first, then import it from there.` });
      continue;
    }
    if (overlaps(realOf(source), realOf(target))) {
      skipped.push({ from: given, code: 'import-source-overlaps', message: `${given} holds the destination or lies inside it, so it cannot be copied there` });
      continue;
    }
    if (fault !== null) {
      skipped.push({ from: given, ...FAULTS[fault.kind](given, fault) });
      continue;
    }
    try {
      copied.push({ from: given, to: posix(runDir, target), files: place({ nodes, start, state, target }) });
    } catch (err) {
      skipped.push({ from: given, code: 'import-copy-failed', message: `${given} could not be copied: ${err.message}` });
    }
  }
  return { ok: copied.length > 0, to: posix(runDir, dir), copied, skipped };
}

/**
 * The destination directory `to` names inside `runDir`, or the refusal: one
 * that is absolute, climbs with `..` or reaches outside the run through a link
 * is outside it, and so is one through a link that leads nowhere yet, since what
 * the import makes could decide where it leads; the run directory itself and the engine's own folders are
 * reserved.
 */
function destinationOf(runDir, to) {
  const segments = to.split(/[\\/]+/).filter(segment => segment !== '' && segment !== '.');
  if (path.isAbsolute(to) || /^[a-zA-Z]:/.test(to) || segments.includes('..')) {
    return refuse('import-destination-outside',
      `--to=${to} is not a directory inside the run. Name it relative to the run directory, with no "..".`);
  }
  if (segments.length === 0 || RESERVED.includes(segments[0])) {
    return refuse('import-destination-reserved',
      `--to=${to} is ${segments.length === 0 ? 'the run directory itself' : `under ${segments[0]}/, which the engine writes`}. Import into a folder of the run's own, such as analysis/research-context.`);
  }
  const dir = path.join(runDir, ...segments);
  const dead = segments.map((_, n) => path.join(runDir, ...segments.slice(0, n + 1))).find(isDeadLink);
  if (dead !== undefined) {
    return refuse('import-destination-outside',
      `--to=${to} goes through the link ${dead}, which leads nowhere. Remove the link, or name another folder inside the run directory.`);
  }
  if (!isWithin(realOf(dir), realOf(runDir))) {
    return refuse('import-destination-outside',
      `--to=${to} leads outside the run through a link. Name a folder that lies inside the run directory.`);
  }
  return { ok: true, dir };
}

/**
 * `file` with every link in its existing part resolved: the real path of its
 * deepest ancestor that exists, the rest appended as written.
 *
 * Resolved by the system, not by Node's own `fs.realpathSync`: that one drops a
 * `..` in a link's text together with the name before it, a link or not, so on
 * Node 22 and 24 it can answer another path than the one a read opens.
 */
function realOf(file) {
  const rest = [];
  let at = path.resolve(file);
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(at), ...rest.reverse());
    } catch {
      const parent = path.dirname(at);
      if (parent === at) return path.join(at, ...rest.reverse());
      rest.push(path.basename(at));
      at = parent;
    }
  }
}

/**
 * The real path of the workspace a run the cockpit drives belongs to, or null:
 * the nearest directory above `root` whose manifest declares `project` (the
 * real project root) as a member checkout or a worktree of one. `root` as the
 * run reached it is searched first, then the driver's recorded cwd when that
 * is the same directory spelled another way — the spelling through a member's
 * link. A terminal run belongs to no workspace here.
 */
function workspaceOf(doc, root, project) {
  if (isTerminalDriver(doc)) return null;
  const spellings = [root];
  const cwd = doc.orchestrator.driver.cwd;
  if (typeof cwd === 'string' && path.isAbsolute(cwd) && realOf(cwd) === project) spellings.push(path.resolve(cwd));
  for (const spelled of spellings) {
    const found = manifestAbove(spelled, project);
    if (found !== null) return found;
  }
  return null;
}

/**
 * The real path of the nearest directory above `spelled` holding a workspace
 * manifest, when that manifest declares `project`; null otherwise, the nearest
 * manifest deciding alone.
 */
function manifestAbove(spelled, project) {
  let at = path.resolve(spelled);
  while (path.dirname(at) !== at) {
    at = path.dirname(at);
    const file = path.join(at, ...MANIFEST);
    if (isFile(file)) return declares(at, readDefinition(file).doc, project) ? realOf(at) : null;
  }
  return null;
}

/**
 * Whether the manifest `doc`, read at `base`, declares a member whose checkout
 * is `project`, or holds it directly under its worktrees folder. A member's
 * path defaults to its name, as the dispatch envelope reads it; one that is
 * absolute or holds `..` is not inside the workspace and declares nothing.
 */
function declares(base, doc, project) {
  const members = isPlainObject(doc?.members) ? doc.members : {};
  return Object.entries(members).some(([name, entry]) => {
    const declared = isPlainObject(entry) && typeof entry.path === 'string' && entry.path !== '' ? entry.path : name;
    if (path.isAbsolute(declared) || /^[a-zA-Z]:/.test(declared) || declared.split(/[\\/]+/).includes('..')) return false;
    const checkout = path.join(base, declared);
    return realOf(checkout) === project || realOf(path.join(checkout, WORKTREES)) === path.dirname(project);
  });
}

/**
 * Everything a copy of `source` to `target` (a real path) reads, its links
 * resolved, as `{start, nodes}`: `nodes` maps each real path to `{size,
 * entries}`, `entries` null for a file and `[{name, real}]` for a directory,
 * and `start` is the real path of the source. What is neither maps to null and
 * is no directory's entry.
 *
 * With them comes `fault`, null when nothing keeps the source from being
 * copied. `link` is the link at fault, and `real` what it leads to:
 *
 * - `outside`: it leaves every one of `areas` (real paths); `link` is null for
 *   the source itself;
 * - `overlaps`: it leads to a place that holds `target` or lies inside it, and
 *   is followed no further;
 * - `loop`: it leads back to itself, through other links or alone;
 * - `broken`: it cannot be followed, `reason` saying why;
 * - `special`: the source is neither a file nor a directory;
 * - `repeated`: the links lead to the same places more often than `REPEATED`
 *   allows.
 *
 * Each real directory is read once, so the walk ends on a loop too. It ends at
 * the first link that leaves the areas and goes on past any other fault, of
 * which the first is reported. Two links to one directory are no loop.
 */
function survey(source, areas, target) {
  const inside = file => areas.some(area => isWithin(file, area));
  const nodes = new Map();
  const open = new Set();
  let other = null;
  const resolve = at => {
    try {
      return fs.realpathSync.native(at);
    } catch (err) {
      other ??= err.code === 'ELOOP' ? { kind: 'loop', link: at } : { kind: 'broken', link: at, reason: err.message };
      return null;
    }
  };
  // Returns the link that leaves the areas, or null. `via` is the last link
  // followed on the way to `real`: a directory met again while it is still open
  // was reached from itself, and only a link leads back.
  const visit = (real, via) => {
    if (open.has(real)) other ??= { kind: 'loop', link: via };
    if (nodes.has(real)) return null;
    const stat = fs.statSync(real);
    if (!stat.isDirectory()) {
      nodes.set(real, stat.isFile() ? { size: stat.size, entries: null } : null);
      return null;
    }
    const entries = [];
    nodes.set(real, { size: 0, entries });
    open.add(real);
    for (const entry of fs.readdirSync(real, { withFileTypes: true })) {
      const at = path.join(real, entry.name);
      const isLink = entry.isSymbolicLink();
      const next = isLink ? resolve(at) : at;
      if (next === null) continue;
      if (isLink && !inside(next)) return { kind: 'outside', link: at, real: next };
      if (isLink && overlaps(next, target)) {
        other ??= { kind: 'overlaps', link: at, real: next };
        continue;
      }
      const found = visit(next, isLink ? at : via);
      if (found !== null) return found;
      if (nodes.get(next) !== null) entries.push({ name: entry.name, real: next });
    }
    open.delete(real);
    return null;
  };

  const start = resolve(source);
  if (start === null) return { fault: other };
  if (!inside(start)) return { fault: { kind: 'outside', link: null, real: start } };
  const fault = visit(start, null) ?? other;
  if (fault !== null) return { fault };
  if (nodes.get(start) === null) return { fault: { kind: 'special' } };
  return { fault: repeatsTooMuch(nodes, start) ? { kind: 'repeated' } : null, start, nodes };
}

/**
 * Whether a copy of `start` writes more than `REPEATED` beyond one copy of each
 * of `nodes`, which hold no loop. Each directory is summed once, so the answer
 * comes at once however large the copy would be.
 */
function repeatsTooMuch(nodes, start) {
  const sums = new Map();
  const sum = real => {
    if (!sums.has(real)) {
      const { size, entries } = nodes.get(real);
      const own = { entries: 1, bytes: size };
      for (const entry of entries ?? []) {
        const below = sum(entry.real);
        own.entries += below.entries;
        own.bytes += below.bytes;
      }
      sums.set(real, own);
    }
    return sums.get(real);
  };
  const whole = sum(start);
  let bytes = 0;
  for (const real of sums.keys()) bytes += nodes.get(real).size;
  return whole.entries - sums.size > REPEATED.entries || whole.bytes - bytes > REPEATED.bytes;
}

/**
 * Copy `start` of `nodes` to `target`, in place of what is there, and return how
 * many files that wrote. The copy is made in a scratch folder of the run of
 * `state` and moved once it is whole. What it replaces is put back when that
 * move fails; when even that fails, it stays in the scratch folder and the
 * error names it. `move` is a parameter for the tests alone.
 *
 * Both ends are held to the run: a scratch folder that is a link is refused
 * before anything is written through it, and the destination is judged again
 * once it is there, before anything in it is moved.
 */
export function place({ nodes, start, state, target, move = replaceFile }) {
  const runDir = path.dirname(path.resolve(state));
  const home = path.join(runDir, SCRATCH_DIR);
  if (isLink(home)) throw new Error(`the run's scratch folder ${home} is a link, and a copy is made only inside the run. Remove the link, then import again`);
  const scratch = scratchDir({ label: 'import', state });
  if (!scratch.ok) throw scratch.errors[0];
  const made = path.join(scratch.path, 'copy');
  const earlier = path.join(scratch.path, 'earlier');
  let keep = false;
  try {
    const files = copyNode(nodes, start, made);
    const into = path.dirname(target);
    fs.mkdirSync(into, { recursive: true });
    if (!isWithin(realOf(into), realOf(runDir))) throw new Error(`${into} leads outside the run`);
    const replaces = isPresent(target);
    if (replaces) move(target, earlier);
    try {
      move(made, target);
    } catch (err) {
      if (!replaces) throw err;
      keep = true;
      try {
        move(earlier, target);
        keep = false;
      } catch {
        throw new Error(`${err.message}. The earlier copy could not be put back either and is kept at ${earlier}`);
      }
      throw err;
    }
    return files;
  } finally {
    if (!keep) discard(scratch.path);
  }
}

/**
 * Remove a scratch folder. One that Windows holds open stays, ignored by git:
 * the copy is made or has failed by then, and this must not change which.
 */
function discard(folder) {
  try {
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    // left where it is
  }
}

/** Copy `real` of `nodes` to `to`, a directory with all its entries, and return how many files that wrote. */
function copyNode(nodes, real, to) {
  const { entries } = nodes.get(real);
  if (entries === null) {
    fs.copyFileSync(real, to);
    return 1;
  }
  fs.mkdirSync(to);
  let files = 0;
  for (const entry of entries) files += copyNode(nodes, entry.real, path.join(to, entry.name));
  return files;
}

/** Whether `file` is there, a link that leads nowhere included. */
function isPresent(file) {
  try {
    fs.lstatSync(file);
    return true;
  } catch {
    return false;
  }
}

/** Whether `file` is itself a link, a Windows junction included. */
function isLink(file) {
  return fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
}

/** Whether `file` is a link that cannot be followed to anything. */
function isDeadLink(file) {
  return isLink(file) && !fs.existsSync(file);
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** Whether `inner` is `outer` or lies inside it. */
function isWithin(inner, outer) {
  const relative = path.relative(outer, inner);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/** Whether copying `source` to `target` would copy a directory into itself, or a file onto itself. */
function overlaps(source, target) {
  return isWithin(target, source) || isWithin(source, target);
}

/** `file` relative to `runDir`, spelled with `/` on every platform. */
function posix(runDir, file) {
  return path.relative(runDir, file).split(path.sep).join('/');
}

function refuse(code, message) {
  return { ok: false, code, message };
}
