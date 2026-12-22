/**
 * The viewer's data, `viewer-data.js` in a mockups folder's root: one
 * statement assigning one JSON value to `window.MAISTER_MOCKUPS`, which the
 * shell (`index.html` beside it) loads with a script element, so it works from
 * a plain file. Its shape is `VIEWER_DATA` in `shapes.mjs`, the shell's own.
 *
 * Built from the versions index and each version's folder: one entry per index
 * entry, oldest first. An html version carries its manifest as it is on disk
 * and what was found when the data was written, since a framed local page
 * cannot report that it failed to load: the screens whose page was not there,
 * whether the working prototype was not there, the references kept under
 * `base/`, and the changed screens the version built on does not list. Another
 * format names its own document. A clickable version carries the link its
 * index entry holds, which the shell reads to keep it out of the version
 * picker and to show it beside the option it makes clickable. A manifest
 * that cannot be read never refuses: an html version is listed as
 * unreadable, and every other read that fails reads as nothing found.
 *
 * It also names how a person types the studio's `--ground` on this copy's
 * host, which the notes panel names beside a reference page that may be out
 * of date.
 *
 * It holds manifests only, no markup, no style and no picture data, and is
 * written without indentation, so it stays small with many screens.
 *
 * Zero dependencies, `node:` builtins only, Node >= 20.
 */

import fs from 'node:fs';
import path from 'node:path';

import { stamp } from '../../../../lib/canonical.mjs';
import { commandPrefix } from '../../../../lib/host.mjs';
import { parse as parseState } from '../../../workflow-engine/scripts/lib/state-read.mjs';
import { htmlOutput } from '../../../workflow-engine/scripts/lib/state.mjs';
import { scriptJson } from './render.mjs';
import { FORMATS } from './shapes.mjs';
import { isVersion, readIndex } from './versions.mjs';

const known = value => (FORMATS.includes(value) ? value : null);
const isFile = file => fs.statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;

/** A version's `manifest.json` as it is on disk, or null when it cannot be read as a manifest. */
function manifestOf(versionDir) {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(versionDir, 'manifest.json'), 'utf8'));
    return manifest !== null && typeof manifest === 'object' && Array.isArray(manifest.screens) ? manifest : null;
  } catch {
    return null;
  }
}

/** The reference slugs a version keeps a copy of, `base/<reference>.html`. */
function keptBases(versionDir) {
  try {
    return fs.readdirSync(path.join(versionDir, 'base'), { withFileTypes: true })
      .filter(entry => entry.isFile() && entry.name.endsWith('.html'))
      .map(entry => entry.name.slice(0, -'.html'.length))
      .sort();
  } catch {
    return [];
  }
}

/** What a readable html version's screens lacked when the data was written. */
function extras(where, manifest, versionDir) {
  const screens = manifest.screens.filter(screen => screen !== null && typeof screen === 'object');
  const page = screen => (typeof screen.page === 'string' && screen.page !== '' ? screen.page : `${screen.slug}.html`);
  const parent = isVersion(manifest.parent) ? manifestOf(where.dir(manifest.parent)) : null;
  const before = new Set(parent === null ? [] : parent.screens.map(screen => screen?.slug));
  const changed = screens.filter(screen => screen.changed === true).map(screen => screen.slug);
  return {
    missing_pages: screens.filter(screen => !isFile(path.join(versionDir, page(screen)))).map(screen => screen.slug),
    prototype_missing: Boolean(manifest.prototype || screens.some(screen => screen.live)) && !isFile(path.join(versionDir, 'prototype.html')),
    kept_bases: keptBases(versionDir),
    new_screens: parent === null ? changed : changed.filter(slug => !before.has(slug)),
  };
}

/** The document another format opens, from the folder's root. */
function documentOf(versionDir, version, format) {
  if (format === 'ascii') return `versions/${version}/ascii-mockups.md`;
  return isFile(path.join(versionDir, 'index.html')) ? `versions/${version}/index.html` : `versions/${version}/scope.md`;
}

/** A clickable version's link as its index entry holds it, `{version, area, option}`; false for anything else. */
const clickableLink = link => link !== null && typeof link === 'object'
  && ['version', 'area', 'option'].every(key => typeof link[key] === 'string');

/** One entry of the data for one index entry; a clickable version carries its link. */
function entryOf(where, item) {
  const versionDir = where.dir(item.version);
  const manifest = manifestOf(versionDir);
  const format = known(item.format) ?? known(manifest?.format) ?? 'html';
  const entry = {
    version: item.version,
    created: typeof item.created === 'string' ? item.created : '',
    note: typeof item.note === 'string' ? item.note : '',
    parent: typeof item.parent === 'string' ? item.parent : null,
    format,
    readable: format !== 'html' || manifest !== null,
    ...(clickableLink(item.clickable) ? { clickable: item.clickable } : {}),
  };
  if (format !== 'html') return { ...entry, document: documentOf(versionDir, item.version, format) };
  if (manifest === null) return entry;
  return { ...entry, manifest, ...extras(where, manifest, versionDir) };
}

/**
 * The run around the folder, `runDir` its folder: the title and the addresses,
 * from the mockups folder, of the run's dashboard page and data file. Null
 * when there is no state file, it cannot be read, it has no workflow block, or
 * its HTML output is off, so the viewer then draws no menu.
 */
function runOf(where, runDir) {
  if (typeof runDir !== 'string') return null;
  try {
    const doc = parseState(fs.readFileSync(path.join(runDir, 'orchestrator-state.yml'), 'utf8'));
    const isMap = value => value !== null && typeof value === 'object' && !Array.isArray(value);
    if (!isMap(doc) || !isMap(doc.workflow) || !htmlOutput(doc)) return null;
    const title = isMap(doc.task) && typeof doc.task.title === 'string' && doc.task.title !== '' ? doc.task.title : path.basename(path.resolve(runDir));
    const from = file => path.relative(where.root, path.join(runDir, file)).split(path.sep).join('/');
    return { title, dashboard: from('dashboard.html'), data: from('dashboard-data.js') };
  } catch {
    return null;
  }
}

/**
 * The data of one mockups folder, `where` its `layout()`, and the folder of the
 * run it belongs to when there is one. Throws the index's own refusal
 * (`index-malformed`) when the index cannot be read.
 */
export function viewerData(where, runDir = null) {
  const index = readIndex(where.index);
  const run = runOf(where, runDir);
  return {
    written: stamp(),
    latest: index.latest,
    versions: index.versions.map(item => entryOf(where, item)),
    ...(run === null ? {} : { run }),
    ground_command: `${commandPrefix()}mockup-studio --ground`,
  };
}

/** The data file's text: one statement, the JSON unindented. */
export function viewerDataScript(data) {
  return `window.MAISTER_MOCKUPS = ${scriptJson(data)};\n`;
}
