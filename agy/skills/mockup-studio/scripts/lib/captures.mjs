/**
 * The pictures of one published html version: the two calls of `turn.mjs
 * capture`. The script takes no picture and starts no browser or server; the
 * turn's browser tool takes them between the two calls.
 *
 * `planCaptures` makes `versions/<version>/captures/`, copies each picture in
 * question of a screen with `changed` false and not `restyled` whose file is not there from the
 * same-named file of the version built on (a plain byte copy, when that is a
 * regular file), then lists what is still not there — under `retake` every
 * picture in question, with no copy — as lines a browser tool can follow.
 * `checkCaptures` holds each picture in question to its declared width and the
 * limits of `CAPTURE`, and to showing something: a picture that is one colour
 * from corner to corner is `blank`, a page that never loaded. It removes a file
 * that fails and names it in `removed`, with the reason, so that nobody has to
 * wonder where a picture went, and counts the rest as taken
 * or copied; it also prints those counts and reasons as the sentences a close
 * and a step's summary carry.
 *
 * Neither takes a lock: neither touches the index. Neither writes anything but
 * PNG files under the version's `captures` folder.
 *
 * Refusals owned: those of `SCRIPT_VERBS.capture.refusals`, in this order:
 * capture-version-unknown, capture-not-html, capture-undeclared,
 * capture-screen-unknown, then, for a check told the session has no browser
 * tool while its caller's probe found one, capture-browser-tool-found, before
 * any file is read or removed. Also `index-malformed` (the index or the version's
 * manifest cannot be read, or a picture's file is not in the captures folder)
 * and `folder-unwritable` (the folder cannot be made, a copy or a removal
 * fails).
 *
 * Zero dependencies, `node:` builtins only, Node >= 20.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { Refusal } from '../../../../lib/canonical.mjs';
import { HEADER_BYTES, flatColour, pngSize } from './png.mjs';
import { CAPTURE, NOT_PICTURED_REASONS, PICTURE_LINES, SCRIPT_VERBS } from './shapes.mjs';
import { published, readIndex, readManifest } from './versions.mjs';

/** The window a picture is taken in is this high: a desktop drawing's, and a phone drawing's. */
const WINDOW_HEIGHT = { desktop: 820, phone: 844 };

/** The folder a version keeps its pictures in, and the one form of a picture's file the manifest may name. */
const CAPTURES = 'captures';
const PICTURE_FILE = /^captures\/[a-z0-9]+(-[a-z0-9]+)*-\d+\.png$/;

const KIND = { ascii: 'an ascii version', scope: 'a written scope' };

const listed = names => (names.length ? names.join(', ') : 'none');

/** A refusal of the verb, its message filled in from the declared text. */
function refused(code, values) {
  const message = SCRIPT_VERBS.capture.refusals[code].replace(/<([a-z]+)>/g, (whole, name) => values[name] ?? whole);
  return new Refusal(code, message);
}

/**
 * The version a call is about and the pictures in question, after the four
 * refusals: each `{screen, width, name, file}`, `name` the manifest's spelling,
 * `file` absolute. `where` is the folder's `layout`.
 */
function resolve(where, { version: given, screens: named }) {
  const index = readIndex(where.index);
  const version = given ?? index.latest;
  if (version === null || !published(index, version)) {
    throw refused('capture-version-unknown', {
      version: version ?? 'latest', folder: where.root, versions: listed(index.versions.map(entry => entry.version)),
    });
  }
  const dir = where.dir(version);
  const manifest = readManifest(dir);
  const format = manifest.format ?? index.versions.find(entry => entry.version === version).format ?? 'html';
  if (format !== 'html') throw refused('capture-not-html', { version, kind: KIND[format] ?? `a ${format} version` });
  if (!manifest.screens.some(screen => Array.isArray(screen?.captures))) throw refused('capture-undeclared', { version });

  const slugs = manifest.screens.map(screen => screen.slug);
  let screens = manifest.screens;
  if (named !== undefined) {
    const names = named.split(',').map(name => name.trim()).filter(name => name !== '');
    const unknown = names.filter(name => !slugs.includes(name));
    if (unknown.length || names.length === 0) {
      throw refused('capture-screen-unknown', { unknown: listed(unknown), version, slugs: listed(slugs) });
    }
    screens = manifest.screens.filter(screen => names.includes(screen.slug));
  }

  const pictures = screens.flatMap(screen => (Array.isArray(screen.captures) ? screen.captures : []).map(entry => {
    if (!Number.isInteger(entry?.width) || typeof entry.file !== 'string' || !PICTURE_FILE.test(entry.file)) {
      throw new Refusal('index-malformed',
        `${path.join(dir, 'manifest.json')} names a picture of the screen "${screen.slug}" that is not a PNG file of its captures folder (${JSON.stringify(entry)}). Nothing was written; repair or restore that file and run the same command again.`);
    }
    return { screen, width: entry.width, name: entry.file, file: path.join(dir, entry.file) };
  }));
  const parent = typeof manifest.parent === 'string' && published(index, manifest.parent) ? manifest.parent : null;
  return { version, dir, parent, parentDir: parent === null ? null : where.dir(parent), pictures, captures: path.join(dir, CAPTURES) };
}

/** What is at `file`: `'none'`, `'file'` (a regular file), `'directory'` or `'other'`; a link is never followed. */
function kindAt(file) {
  try {
    const stat = fs.lstatSync(file);
    if (stat.isFile()) return 'file';
    return stat.isDirectory() ? 'directory' : 'other';
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return 'none';
    throw new Refusal('folder-unwritable', `${file} could not be read: ${err.message}`);
  }
}

/** A screen whose picture the version built on already holds: neither changed nor restyled. */
function unchanged(screen) {
  return screen.changed === false && screen.restyled !== true;
}

/** The same-named picture of the version built on, when it is a regular file; else null. */
function parentPicture(target, picture) {
  if (target.parentDir === null) return null;
  const file = path.join(target.parentDir, picture.name);
  return kindAt(file) === 'file' ? file : null;
}

const line = picture => ({ slug: picture.screen.slug, width: picture.width, file: picture.name });

/** The plan call. `options` carries `version`, `screens` and `retake` as the flags gave them. */
export function planCaptures(where, options) {
  const target = resolve(where, options);
  try {
    fs.mkdirSync(target.captures, { recursive: true });
  } catch (err) {
    throw new Refusal('folder-unwritable', `${target.captures} could not be created: ${err.message}`);
  }
  const copied = [];
  const take = [];
  let present = 0;
  for (const picture of target.pictures) {
    const kind = kindAt(picture.file);
    // A directory is no picture and the check cannot remove one, so it is listed to take, never counted or copied over.
    if (options.retake || kind === 'directory') {
      take.push(picture);
      continue;
    }
    if (kind !== 'none') {
      present += 1;
      continue;
    }
    const from = unchanged(picture.screen) ? parentPicture(target, picture) : null;
    if (from === null) {
      take.push(picture);
      continue;
    }
    try {
      fs.copyFileSync(from, picture.file);
    } catch (err) {
      throw new Refusal('folder-unwritable', `${from} could not be copied to ${picture.file}: ${err.message}`);
    }
    copied.push(line(picture));
  }
  return {
    ok: true,
    call: 'plan',
    version: target.version,
    parent: target.parent,
    captures_dir: target.captures,
    copied,
    take: take.map(picture => {
      const page = picture.screen.page ?? `${picture.screen.slug}.html`;
      return {
        ...line(picture),
        window_height: picture.width === CAPTURE.phone_width ? WINDOW_HEIGHT.phone : WINDOW_HEIGHT.desktop,
        address: `${pathToFileURL(path.join(target.dir, page)).href}#${CAPTURE.still_fragment}`,
        served: `versions/${target.version}/${page}#${CAPTURE.still_fragment}`,
        file: picture.file,
      };
    }),
    present,
  };
}

/** The first `HEADER_BYTES` of a regular file, and its size. */
function head(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const bytes = Buffer.alloc(HEADER_BYTES);
    const read = fs.readSync(fd, bytes, 0, HEADER_BYTES, 0);
    return { bytes: bytes.subarray(0, read), size: fs.fstatSync(fd).size };
  } catch (err) {
    throw new Refusal('folder-unwritable', `${file} could not be read: ${err.message}`);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** Why the picture at `picture.file` is not kept, or null when it is a valid picture. */
function fault(picture, absent) {
  const kind = kindAt(picture.file);
  if (kind === 'none') return absent;
  if (kind !== 'file') return 'not-png';
  const { bytes, size } = head(picture.file);
  const header = pngSize(bytes);
  if (header === null) return 'not-png';
  if (header.width !== picture.width) return 'wrong-width';
  if (header.height > CAPTURE.max_height) return 'too-tall';
  if (size > CAPTURE.max_bytes) return 'too-large';
  // Last, and only of a file within the limits: the pixels themselves. A PNG the reader cannot decode is not called blank.
  if (flatColour(whole(picture.file)) === true) return 'blank';
  return null;
}

/** Every byte of a picture within `CAPTURE.max_bytes`. */
function whole(file) {
  try {
    return fs.readFileSync(file);
  } catch (err) {
    throw new Refusal('folder-unwritable', `${file} could not be read: ${err.message}`);
  }
}

const sameBytes = (a, b) => {
  try {
    return fs.readFileSync(a).equals(fs.readFileSync(b));
  } catch (err) {
    throw new Refusal('folder-unwritable', `${a} could not be compared with ${b}: ${err.message}`);
  }
};

/**
 * The check call. `options` carries `version`, `screens`, `noBrowserTool`, `browserRefused` and
 * `shellBrowser`: the shell browser tool the caller's probe found, or null.
 */
export function checkCaptures(where, options) {
  const target = resolve(where, options);
  if (options.noBrowserTool && options.shellBrowser) throw refused('capture-browser-tool-found', { tool: options.shellBrowser });
  let taken = 0;
  let copied = 0;
  const notPictured = [];
  const removed = [];
  for (const picture of target.pictures) {
    const reason = fault(picture, options.browserRefused ? 'browser-refused' : options.noBrowserTool ? 'no-browser-tool' : 'missing');
    if (reason === null) {
      const from = unchanged(picture.screen) ? parentPicture(target, picture) : null;
      if (from !== null && sameBytes(from, picture.file)) copied += 1;
      else taken += 1;
      continue;
    }
    // A directory where a picture should be is named and left in place: removing one is not the check's to do.
    if (reason !== 'missing' && reason !== 'no-browser-tool' && reason !== 'browser-refused' && kindAt(picture.file) !== 'directory') {
      try {
        fs.unlinkSync(picture.file);
      } catch (err) {
        throw new Refusal('folder-unwritable', `${picture.file} could not be removed: ${err.message}`);
      }
      removed.push({ ...line(picture), reason });
    }
    notPictured.push({ ...line(picture), reason });
  }
  return {
    ok: true, call: 'check', version: target.version, taken, copied, not_pictured: notPictured, removed,
    ...pictureLines({ version: target.version, taken, copied, notPictured, removed }),
  };
}

/** One of `PICTURE_LINES`, its placeholders filled. */
const sentence = (name, values = {}) => PICTURE_LINES[name].replace(/<([a-z]+)>/g, (whole, key) => values[key] ?? whole);

/**
 * The check's result as the sentences a person reads, `{close, summary}`, so
 * that no close and no summary words the counts or a reason itself
 * (`PICTURE_LINES`).
 */
function pictureLines({ version, taken, copied, notPictured, removed }) {
  const counts = { version, taken, copied };
  const without = notPictured.filter(each => each.reason === 'no-browser-tool').length;
  const refused = notPictured.filter(each => each.reason === 'browser-refused').length;
  const named = notPictured.filter(each => each.reason !== 'no-browser-tool' && each.reason !== 'browser-refused');
  const close = [sentence('counted', counts)];
  if (named.length) close.push(sentence('not_pictured', { screens: named.map(each => `${each.slug} (${each.reason})`).join(', ') }));
  if (removed.length) close.push(sentence('removed', { files: removed.map(each => `versions/${version}/${each.file} (${each.reason})`).join(', ') }));
  if (without) close.push(without === 1 ? sentence('no_browser_tool_one') : sentence('no_browser_tool', { n: without }));
  if (refused) close.push(refused === 1 ? sentence('browser_refused_one') : sentence('browser_refused', { n: refused }));
  const reasons = NOT_PICTURED_REASONS
    .map(reason => [notPictured.filter(each => each.reason === reason).length, reason])
    .filter(([count]) => count > 0)
    .map(([count, reason]) => `${count} ${reason}`)
    .join(', ');
  const summary = notPictured.length
    ? sentence('counted_not_pictured', { ...counts, n: notPictured.length, reasons })
    : sentence('counted', counts);
  return { close, summary };
}
