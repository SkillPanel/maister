/**
 * The grounding pack's hashes and staleness: what `turn.mjs ground-seal`
 * records and `ground-status` compares.
 *
 * A hash is a git blob sha1, `sha1("blob <byteLength>\0" + bytes)`, computed
 * here so no git is needed. A source or pack file with no NUL byte is text: its
 * CRLF line endings are hashed as LF, the way git stores text under
 * `core.autocrlf`, so a pack sealed on one platform stays fresh on a checkout
 * that converts line endings. A file with a NUL byte is hashed as it is. A
 * `package-lock.json` source that names a package
 * hashes the line `<package>@<version>` instead of the file, so a lockfile
 * change for other packages does not stale the pack; any other lockfile is
 * hashed whole. The digest is the sha1 over the sorted UTF-8 lines
 * `schema <n>`, `<hash> <path>` for each source and image, and
 * `<hash> pack:<path>` for each pack file except `grounding.json` and
 * dot-files.
 *
 * `touchedSince` answers a different question from staleness: which recorded
 * sources a run changed, comparing each source as the run's base commit holds
 * it (read with `git cat-file`) with the working tree now, by the same hashing
 * rules. A pack already stale at the base is not touched by a run that leaves
 * its sources alone.
 *
 * A third question is the turn's: is the pack stale for the screens this turn
 * changes. The pack records, per reference page, the source files that
 * produce the screen it pictures. `matchReferences` finds the reference of
 * each existing screen a turn names, and `staleFor` keeps, of the sources that
 * changed or went, those that back one of them: the reference's own sources,
 * and the sources that back every screen (`PACK_WIDE_KINDS`: the frame and the
 * look). A changed string catalogue, or a source only other references name,
 * backs none of them. A reference drawn under an older frame than the pack's
 * (`frame_stale`) is stale too, with no source of its own behind it, and so is
 * one a narrow build kept while it hashed a source of that page again for
 * another (`stale_sources`, those sources).
 *
 * A change to a frame source does not by itself redraw every page. The plan
 * draws the frame again first (`frame_check`), and `compareFrame` compares
 * the facts its agent records — the resolved token values and the shell's
 * regions and labels, each with a hash of its own — with the hashes the seal
 * kept, for the part whose sources changed and no other. Only a difference
 * makes the rebuild full.
 *
 * A fourth question is `--ground`'s before it redraws: does a page's change
 * show on it at all. `checkablePages` names the stale pages whose change is
 * their own screen sources alone, each with the hash sealed and the hash now;
 * `oldContent` reads the sealed content back from git, so the change can be
 * shown as a diff; and `reseal` takes again the hashes of the pages a reader
 * found the change does not show on, marking every other page that lists one
 * of those sources behind it (`stale_sources`).
 *
 * Refusals owned: `source-missing` (a source or image is not a file, or the
 * lockfile does not hold the package), `grounding-malformed` (`grounding.json`
 * cannot be read as its shape), `base-unknown` (the base names no commit git
 * can read in the project).
 *
 * Zero dependencies, `node:` builtins only, Node >= 20.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { Refusal } from '../../../../lib/canonical.mjs';
import { startProgram } from '../../../../lib/start-program.mjs';
import { GROUNDING_KEYS, departures } from './shapes.mjs';
import { foldTitle } from './slugs.mjs';

export const GROUNDING_FILE = 'grounding.json';

const sha1 = bytes => crypto.createHash('sha1').update(bytes).digest('hex');

/** The git blob hash of `bytes`. */
export function blobHash(bytes) {
  return sha1(Buffer.concat([Buffer.from(`blob ${bytes.byteLength}\0`, 'utf8'), bytes]));
}

/**
 * The hash of a source or pack file: text (no NUL byte) with CRLF read as LF,
 * binary as it is, so a line-ending conversion on checkout changes nothing.
 */
export function contentHash(bytes) {
  if (bytes.includes(0)) return blobHash(bytes);
  return blobHash(Buffer.from(bytes.toString('latin1').replace(/\r\n/g, '\n'), 'latin1'));
}

const slash = value => value.split(path.sep).join('/');

/** A project-relative path that stays inside the root, `/`-separated; null when it does not. */
export function inside(value) {
  const rel = value.replace(/\\/g, '/').replace(/^(\.\/)+/, '');
  if (rel === '' || path.isAbsolute(value) || /^[A-Za-z]:/.test(rel) || rel.split('/').includes('..')) return null;
  return rel;
}

/** The bytes of one regular file, or null when it is absent or not a regular file. */
function readBytes(file) {
  try {
    if (!fs.statSync(file).isFile()) return null;
    return fs.readFileSync(file);
  } catch {
    return null;
  }
}

/** The version a package-lock.json holds for `name`, or null. */
function lockedVersion(bytes, name) {
  let lock;
  try {
    lock = JSON.parse(bytes.toString('utf8'));
  } catch {
    return null;
  }
  const entry = lock?.packages?.[`node_modules/${name}`] ?? lock?.dependencies?.[name];
  return typeof entry?.version === 'string' ? entry.version : null;
}

/**
 * Hash one source. Returns `{hash, version?}`, or null when the file is gone
 * (or, for a package, when the lockfile no longer holds it).
 */
export function hashSource(root, source) {
  return hashSourceBytes(readBytes(path.join(root, source.path)), source);
}

/** `hashSource` over bytes already read; null bytes are a file that is not there. */
function hashSourceBytes(bytes, source) {
  if (bytes === null) return null;
  if (source.kind === 'lockfile' && source.package !== undefined && path.posix.basename(source.path) === 'package-lock.json') {
    const version = lockedVersion(bytes, source.package);
    if (version === null) return null;
    return { hash: blobHash(Buffer.from(`${source.package}@${version}`, 'utf8')), version };
  }
  return { hash: contentHash(bytes) };
}

/** Whether the lockfile entry hashes a package rather than the whole file. */
export const hashesPackage = source => source.kind === 'lockfile' && source.package !== undefined
  && path.posix.basename(source.path) === 'package-lock.json';

/** The pack's own files as `/`-separated paths below the pack, `grounding.json` and dot-files left out. */
export function packFiles(pack) {
  const found = [];
  const walk = (dir, prefix) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) walk(path.join(dir, entry.name), rel);
      else if (entry.isFile() && rel !== GROUNDING_FILE) found.push(rel);
    }
  };
  walk(pack, '');
  return found;
}

/** The digest over the schema version, the sources, the images and the pack's files. */
export function digestOf({ schema, sources, images, pack }) {
  const lines = [
    ...sources.map(each => [each.path, `${each.hash} ${each.path}`]),
    ...images.map(each => [each.path, `${each.hash} ${each.path}`]),
    ...packFiles(pack).map(rel => {
      const hash = contentHash(fs.readFileSync(path.join(pack, rel)));
      return [`pack:${rel}`, `${hash} pack:${rel}`];
    }),
  ].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, line]) => line);
  return sha1(Buffer.from([`schema ${schema}`, ...lines].join('\n'), 'utf8'));
}

/** `grounding.json` read and checked against its shape; null when there is none. */
export function readGrounding(pack) {
  const file = path.join(pack, GROUNDING_FILE);
  let stat;
  try {
    stat = fs.lstatSync(file);
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw malformed(file, `it could not be read (${err.message})`);
  }
  if (!stat.isFile()) throw malformed(file, 'it is not a regular file');
  let document;
  try {
    document = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw malformed(file, `it is not JSON (${err.message})`);
  }
  const found = departures(document, { type: 'object', keys: GROUNDING_KEYS }, GROUNDING_FILE);
  if (found.length) throw malformed(file, `it does not have the declared shape: ${found.slice(0, 5).join('; ')}`);
  return document;
}

const malformed = (file, why) => new Refusal('grounding-malformed',
  `${file} cannot be used: ${why}. Nothing was changed; run --ground, which builds the pack again and replaces it.`);

/** What changed since `document` was sealed: sources whose hash differs and sources that are gone. */
export function compare(root, document) {
  const changed = [];
  const gone = [];
  for (const source of document.sources) {
    const now = inside(source.path) === null ? null : hashSource(root, source);
    if (now === null) gone.push(source.path);
    else if (now.hash !== source.hash) changed.push(source.path);
  }
  return { changed, gone };
}

/** The bytes of `rel` as commit `sha` holds it, or null when the commit has no such file. */
function bytesAt(root, sha, rel) {
  const out = startProgram('git', ['cat-file', 'blob', `${sha}:./${rel}`], { cwd: root, maxBuffer: 256 * 1024 * 1024 });
  return out.status === 0 ? out.stdout : null;
}

/**
 * The recorded sources whose content at commit `sha` differs from the working
 * tree now, or that exist on one side only, as their recorded paths.
 */
export function touchedSince(root, document, sha) {
  const commit = startProgram('git', ['cat-file', '-e', `${sha}^{commit}`], { cwd: root, encoding: 'utf8' });
  if (commit.error || commit.status !== 0) {
    throw new Refusal('base-unknown',
      `${sha}, the commit the run started from, is not a commit git can read in ${root}. Nothing was written; `
      + 'the run cannot tell which sources it changed, so leave the pack as it is and refresh it with --ground if the change touched it.');
  }
  const touched = [];
  for (const source of document.sources) {
    const rel = inside(source.path);
    if (rel === null) continue;
    const before = hashSourceBytes(bytesAt(root, sha, rel), source);
    const now = hashSource(root, { ...source, path: rel });
    if ((before === null) !== (now === null) || (before !== null && before.hash !== now.hash)) touched.push(source.path);
  }
  return touched;
}

/**
 * The hash of a frame's facts (`FRAME_FACTS`), over a canonical form so a
 * frame drawn again from unchanged sources hashes the same: each value and
 * shell entry trimmed with its inner whitespace collapsed, hex colours in
 * lower case, the values sorted by name then value with exact repeats
 * folded, the shell entries kept in their order.
 */
export const frameHash = facts => frameHashes(facts).hash;

/** `frameHash`, with the hash of each part alone: a part is compared by its own. */
function frameHashes(facts) {
  const tidy = value => String(value).trim().replace(/\s+/g, ' ');
  const hex = value => tidy(value).replace(/#[0-9a-fA-F]{3,8}\b/g, match => match.toLowerCase());
  const values = [...new Set(facts.values.map(each => JSON.stringify([tidy(each.name), hex(each.value)])))].sort();
  const shell = facts.shell.map(tidy).filter(each => each !== '');
  const parts = { values: values.map(each => JSON.parse(each)), shell };
  const hashOf = value => sha1(Buffer.from(JSON.stringify(value), 'utf8'));
  return { hash: hashOf(parts), values_hash: hashOf(parts.values), shell_hash: hashOf(parts.shell) };
}

/** What `grounding.json` keeps of a frame's facts: the hash of both parts, of each alone, and their counts. */
export const frameRecord = facts => ({ ...frameHashes(facts), values: facts.values.length, shell: facts.shell.length });

/** The part of the frame's facts each reason for a full rebuild speaks of. */
const FRAME_PARTS = { 'tokens-changed': 'values', 'shell-changed': 'shell' };

/**
 * Whether a frame drawn again differs from the sealed one: `{frame, compared,
 * reasons}`, `frame` same or changed, `compared` the parts that were
 * compared and `reasons` the full rebuild's reason for each that differs.
 *
 * A part is compared only when a source of its own changed or went: an agent
 * words the shell anew on every drawing, so a part whose sources stand as
 * sealed differs in wording alone. With no source changed any more, the frame
 * is the sealed one. A pack sealed with one hash over both parts matches when
 * that hash does; otherwise, as in a pack sealed with none, nothing tells
 * which part differs or whether only its words do, so there is nothing to
 * compare (`compared` empty), the frame counts as the same and this seal
 * records the hashes the next check compares.
 */
export function compareFrame(document, { changed, gone }, facts) {
  const sealed = document?.frame;
  const now = frameHashes(facts);
  const moved = frameReasons(document, [...changed, ...gone]);
  const same = reasons => ({ frame: 'same', compared: reasons.map(reason => FRAME_PARTS[reason]), reasons: [] });
  if (!moved.length) return same(Object.keys(FRAME_PARTS));
  if (sealed?.values_hash === undefined || sealed.shell_hash === undefined) return same(sealed?.hash === now.hash ? moved : []);
  const differs = moved.filter(reason => sealed[`${FRAME_PARTS[reason]}_hash`] !== now[`${FRAME_PARTS[reason]}_hash`]);
  return { ...same(moved), frame: differs.length ? 'changed' : 'same', reasons: differs };
}

/** The source kinds that back every screen: the app's frame and its look. */
export const PACK_WIDE_KINDS = ['shell', 'theme', 'tokens', 'lockfile'];

/** The references a pack records; none for a pack sealed before they were recorded. */
export const referencesOf = document => document?.references ?? [];

/**
 * The reference of each named existing screen. A name matches a reference when
 * it folds to the reference's slug or to its folded title, or when it is one
 * of the reference's source paths; the first reference that matches is taken.
 * Returns `{matched: [{name, reference}], unmatched: [name]}`, in the order given.
 */
export function matchReferences(document, names) {
  const references = referencesOf(document);
  const matched = [];
  const unmatched = [];
  for (const name of names) {
    const folded = foldTitle(name, '');
    const rel = inside(name);
    const found = references.find(each => (folded !== '' && (each.slug === folded || foldTitle(each.title, '') === folded))
      || (rel !== null && each.sources.includes(rel)));
    if (found) matched.push({ name, reference: found.slug });
    else unmatched.push(name);
  }
  return { matched, unmatched };
}

/**
 * The sources of a reference that are newer than its page: those in `moved`,
 * and those hashed again since for a page that was drawn while this one was
 * kept (`stale_sources`), whose recorded hash is no longer this page's.
 */
const newerThanPage = (reference, moved) => reference.sources.filter(source => moved.has(source) || reference.stale_sources?.includes(source));

/** Each recorded reference with whether a source of its own is newer than its page, or it was drawn under an older frame. */
export function referenceStates(document, { changed, gone }) {
  const moved = new Set([...changed, ...gone]);
  return referencesOf(document).map(each => ({
    slug: each.slug,
    title: each.title,
    sources: each.sources,
    stale: each.frame_stale === true || newerThanPage(each, moved).length > 0,
    ...(each.stale_sources === undefined ? {} : { stale_sources: each.stale_sources }),
  }));
}

/** Whether a narrow build left a page behind sources it hashed again. */
export const holdsStalePages = document => referencesOf(document).some(each => each.stale_sources?.length > 0);

/** The slugs of the references drawn under an older frame than the pack's. */
export const frameStaleOf = document => referencesOf(document).filter(each => each.frame_stale === true).map(each => each.slug);

/**
 * Of the sources that changed or went, those that back one of the references
 * `slugs` names: a pack-wide source, or a source one of those references lists.
 * With them, the sources a narrow build left one of those pages behind.
 */
export function staleFor(document, { changed, gone }, slugs) {
  const kinds = new Map(document.sources.map(each => [each.path, each.kind]));
  const named = referencesOf(document).filter(each => slugs.includes(each.slug));
  const own = new Set(named.flatMap(each => each.sources));
  const moved = [...changed, ...gone].filter(source => PACK_WIDE_KINDS.includes(kinds.get(source)) || own.has(source));
  return [...new Set([...moved, ...named.flatMap(each => each.stale_sources ?? [])])];
}

/**
 * Why a change to a source of each pack-wide kind redraws the whole pack: the
 * shell frames every page, and the theme, tokens and lockfile give every page
 * its look.
 */
const FRAME_REASONS = { shell: 'shell-changed', theme: 'tokens-changed', tokens: 'tokens-changed', lockfile: 'tokens-changed' };

/** The reasons the sources in `moved` give, the tokens' before the shell's; none when no pack-wide source is among them. */
function frameReasons(document, moved) {
  const kinds = new Map((document?.sources ?? []).map(each => [each.path, each.kind]));
  const found = new Set(moved.map(source => FRAME_REASONS[kinds.get(source)]));
  return Object.keys(FRAME_PARTS).filter(reason => found.has(reason));
}

/** The most drawing agents a plan sends at once, and the pages one agent is given before another is added. */
export const MAX_DRAWERS = 4;
export const PAGES_PER_DRAWER = 3;

/**
 * Units of work split into at most `MAX_DRAWERS` groups, one agent each, a
 * new group for every `PAGES_PER_DRAWER` units: heaviest first into the
 * lightest group so far, each group then in the units' own order. A unit is
 * `{weight, order, ...}`; each group is returned as its units.
 */
export function groupUnits(units) {
  const count = Math.min(MAX_DRAWERS, Math.ceil(units.length / PAGES_PER_DRAWER));
  const bins = Array.from({ length: count }, () => ({ load: 0, units: [] }));
  for (const unit of [...units].sort((a, b) => b.weight - a.weight || a.order - b.order)) {
    const lightest = bins.reduce((best, bin) => (bin.load < best.load ? bin : best), bins[0]);
    lightest.load += unit.weight;
    lightest.units.push(unit);
  }
  return bins.map(bin => bin.units.sort((a, b) => a.order - b.order));
}

/**
 * What `--ground` would draw, as data: the plan `ground-status` prints and
 * `ground-clear --plan` clears for.
 *
 * The rebuild is `full` when there is no pack (`pack-missing`), when its
 * `grounding.json` cannot be read (`pack-malformed`), when its tokens or
 * shell are gone, as after a full build cleared and never sealed
 * (`build-unfinished`), when `all` is given with no names (`asked`), when
 * the pack's schema is older than the plugin's (`schema-older`), or — with
 * `frameChanged`, the reasons only `ground-frame` passes — when the frame drawn
 * again differs from the sealed one (`tokens-changed`, `shell-changed`):
 * every recorded reference is redrawn after the frame. Otherwise it is a
 * `refresh` of the references whose own sources changed or went, or that
 * were drawn under an older frame (`stale`, `frame`) — only the named ones
 * when `names` are given, with `all` the named ones whether stale or not
 * (`asked`) — and, unless the plan is `narrow`, of every other reference that
 * shares a changed source with one of them, since its source is hashed again;
 * the named screens with no
 * reference are added (`missing`); and the strings when an i18n source
 * changed (`strings-changed`), with names only when a page drawn lists one.
 * Nothing to draw is `none`.
 *
 * A pack-wide source that changed or went makes a refresh a `frame_check`:
 * the frame agent goes first, and `ground-frame` widens the plan to the full
 * rebuild `if_frame_differs` names only when the frame's facts differ. A
 * `narrow` plan, a mockup turn's, never widens: it draws its own pages, and
 * the seal marks the ones it left behind. With no names it leaves the pages
 * drawn only under an older frame as they are too, so narrow plans run one
 * after another never add up to a full rebuild nobody asked for. With `frameDrawn` the
 * frame is already drawn: the full plan sends no frame agent, and the first
 * pages group draws the strings.
 *
 * The pages, and the strings when a pages group draws them, are split into at
 * most `MAX_DRAWERS` groups, one drawing agent each, a new group for every
 * `PAGES_PER_DRAWER` units: heaviest first (a page weighs its recorded
 * sources, an added page two, the strings their sources) into the lightest
 * group so far, each group then in plan order. A frame agent goes before
 * them, so no more than `MAX_DRAWERS` draw at once. `asks` is whether a
 * person running `--ground` is asked before it: a full rebuild of a pack
 * that is there, or a frame check that may turn into one.
 */
export function groundPlan(document, { changed = [], gone = [] } = {}, {
  names = null, all = false, schemaOlder = false, malformed = false, unfinished = false,
  narrow = false, frameChanged = [], frameDrawn = false,
} = {}) {
  const moved = new Set([...changed, ...gone]);
  const kinds = new Map((document?.sources ?? []).map(each => [each.path, each.kind]));
  const frameMoved = frameReasons(document, [...moved]);
  const why = [];
  if (malformed) why.push('pack-malformed');
  else if (document === null) why.push('pack-missing');
  else {
    if (unfinished) why.push('build-unfinished');
    if (all && names === null) why.push('asked');
    why.push(...frameChanged);
    if (schemaOlder) why.push('schema-older');
  }
  const full = why.length > 0;
  const frameCheck = !full && frameMoved.length > 0;
  const references = referencesOf(document);
  const own = reference => newerThanPage(reference, moved);
  const isStale = reference => own(reference).length > 0 || reference.frame_stale === true;
  const { matched, unmatched } = names === null ? { matched: [], unmatched: [] } : matchReferences(document, names);
  const i18n = [...moved].filter(source => kinds.get(source) === 'i18n');

  let picked;
  if (full) picked = references;
  else if (names === null) picked = references.filter(narrow ? each => own(each).length > 0 : isStale);
  else {
    const named = new Set(matched.map(each => each.reference));
    picked = references.filter(each => named.has(each.slug) && (all || isStale(each)));
    // A changed source is hashed again for every page that lists it, so every
    // stale page that lists one is redrawn too, until no more join. A page
    // that lists a changed catalogue brings the strings, and with them every
    // changed catalogue. A page drawn under an older frame brings no other. A
    // narrow plan brings none: the seal marks each page it left behind.
    for (let grew = !narrow; grew;) {
      const rehashed = new Set(picked.flatMap(each => each.sources.filter(source => moved.has(source))));
      if (i18n.some(source => rehashed.has(source))) for (const source of i18n) rehashed.add(source);
      const more = references.filter(each => !picked.includes(each) && each.sources.some(source => rehashed.has(source)));
      grew = more.length > 0;
      picked = [...picked, ...more];
    }
    picked = references.filter(each => picked.includes(each));
  }
  const pageWhy = each => (full ? 'full' : own(each).length ? 'stale' : each.frame_stale === true ? 'frame' : 'asked');
  const redraw = picked.map(each => ({ slug: each.slug, why: pageWhy(each), sources: own(each) }));
  const add = unmatched.map(name => ({ name, why: 'missing' }));
  const drawsStrings = names === null || picked.some(each => own(each).some(source => i18n.includes(source)));
  const strings = (!full || frameDrawn) && drawsStrings && i18n.length ? { why: 'strings-changed', sources: i18n } : null;
  const kind = full ? 'full' : redraw.length || add.length || strings || frameCheck ? 'refresh' : 'none';
  const frameAgent = (full && !frameDrawn) || frameCheck;

  const weightOf = new Map(references.map(each => [each.slug, Math.max(1, each.sources.length)]));
  const units = [
    ...redraw.map(each => ({ page: each.slug, weight: weightOf.get(each.slug) })),
    ...add.map(each => ({ page: each.name, weight: 2 })),
    // A full rebuild after the frame was drawn has no frame agent to draw the
    // strings, so a pages group draws them, changed or not.
    ...(strings || (full && frameDrawn)
      ? [{ strings: true, weight: Math.max(1, (strings?.sources ?? [...kinds].filter(([, kind]) => kind === 'i18n')).length) }]
      : []),
  ].map((unit, order) => ({ ...unit, order }));
  const groups = groupUnits(units).map((ordered, at) => (
    { id: `pages-${at + 1}`, pages: ordered.filter(unit => unit.page !== undefined).map(unit => unit.page), strings: ordered.some(unit => unit.strings) }));
  // What the check would turn into when the frame differs: the frame is then
  // already drawn, so only the pages groups are sent after it.
  const widened = frameCheck && !narrow
    ? groundPlan(document, { changed, gone }, { names, all, schemaOlder, malformed, unfinished, frameChanged: frameMoved, frameDrawn: true })
    : null;
  return {
    kind,
    why,
    redraw,
    add,
    strings,
    kept: references.length - picked.length,
    frame: frameAgent,
    groups,
    agents: groups.length + (frameAgent ? 1 : 0),
    asks: (full && !frameDrawn && (document !== null || malformed) && !unfinished) || (frameCheck && !narrow),
    frame_check: frameCheck,
    narrow: narrow && kind === 'refresh',
    if_frame_differs: widened === null ? null : { pages: widened.redraw.length + widened.add.length, agents: widened.agents },
  };
}

/**
 * The content git holds for blob `hash` in the project at `root`, or null when
 * `root` is no git work tree or git has no blob of that hash: a source sealed
 * while it was never committed or staged has no old content to compare.
 */
export function oldContent(root, hash) {
  if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(hash)) return null;
  const type = startProgram('git', ['cat-file', '-t', hash], { cwd: root, encoding: 'utf8' });
  if (type.error || type.status !== 0 || type.stdout.trim() !== 'blob') return null;
  const out = startProgram('git', ['cat-file', 'blob', hash], { cwd: root, maxBuffer: 256 * 1024 * 1024 });
  return out.error || out.status !== 0 ? null : out.stdout;
}

/**
 * Of the stale references (only those `names` match, when given), the ones
 * whose change a reader can check without drawing the page again:
 * `{slug, title, sources: [{path, sealed, now}]}`, each source of its own that
 * changed with the hash sealed and the hash now. Any other stale reference is
 * `{slug, why}`: drawn under an older frame (`frame-stale`), left behind
 * sources hashed again for another page (`page-stale`), a source of its own
 * gone (`source-gone`), or a changed source of its own that is not a `screen`
 * source (`not-own-source`) — the frame's sources go through the frame check,
 * and a string catalogue backs the strings too.
 */
export function checkablePages(document, root, { changed, gone }, names = null) {
  const moved = new Set([...changed, ...gone]);
  const byPath = new Map(document.sources.map(each => [each.path, each]));
  const scope = names === null ? null : new Set(matchReferences(document, names).matched.map(each => each.reference));
  const checkable = [];
  const unchecked = [];
  for (const reference of referencesOf(document)) {
    if (scope !== null && !scope.has(reference.slug)) continue;
    const newer = newerThanPage(reference, moved);
    if (reference.frame_stale !== true && newer.length === 0) continue;
    let why = null;
    if (reference.frame_stale === true) why = 'frame-stale';
    else if (reference.stale_sources?.length) why = 'page-stale';
    else if (newer.some(source => gone.includes(source))) why = 'source-gone';
    else if (newer.some(source => byPath.get(source)?.kind !== 'screen')) why = 'not-own-source';
    if (why !== null) {
      unchecked.push({ slug: reference.slug, why });
      continue;
    }
    const sources = newer.map(source => ({ path: source, sealed: byPath.get(source).hash, now: hashSource(root, byPath.get(source))?.hash ?? null }));
    if (sources.some(each => each.now === null)) unchecked.push({ slug: reference.slug, why: 'source-gone' });
    else checkable.push({ slug: reference.slug, title: reference.title, sources });
  }
  return { checkable, unchecked };
}

/**
 * Take again the hashes of the pages a check found their change does not show
 * on: `resealed` is `[{slug, sources}]`, each page with the paths of its
 * checked sources. Each of those sources is hashed as it is now, so those
 * pages read fresh; every other reference that lists one of them gets it in
 * `stale_sources`, the way a narrow build marks a page it kept, so a page the
 * change may show on stays stale until it is drawn again. Returns the new
 * `sources` and `references`.
 */
export function reseal(document, root, resealed) {
  const rehashed = new Set(resealed.flatMap(each => each.sources));
  const pages = new Set(resealed.map(each => each.slug));
  const sources = document.sources.map(each => {
    if (!rehashed.has(each.path)) return { ...each };
    const now = hashSource(root, each);
    return { ...each, hash: now.hash, ...(now.version === undefined ? {} : { version: now.version }) };
  });
  const references = referencesOf(document).map(each => {
    if (pages.has(each.slug)) return { ...each };
    const behind = each.sources.filter(source => rehashed.has(source) || each.stale_sources?.includes(source));
    return behind.length ? { ...each, stale_sources: behind } : { ...each };
  });
  return { sources, references };
}
