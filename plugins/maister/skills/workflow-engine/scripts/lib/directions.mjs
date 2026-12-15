/**
 * The directions a marking gate offers, and the mark it was answered with.
 *
 * Why this module exists. A gate whose continue `marks: direction` is asked
 * from the directions a brainstorm wrote and the version a studio drew of
 * them, and its answer carries the mark. Five readers need the same answer —
 * the gate's picker and driver request, the state writer's check of a mark,
 * the step briefs that print the mark, the rule cards and the decisions page —
 * so the areas file and the studio's version index are read here, once, and
 * nowhere else for this purpose.
 *
 * `directionsOf({doc, runDir, gate, graph?, version?})` reads:
 *
 * - the directions: the areas file of the gate's one direct need declaring
 *   `decision_areas` (found by outputs, `areasNeedOf`), loaded through
 *   `loadAreas` with that need's other declared artifacts as its sources. The
 *   direction area is the one area carrying `directions: true`; its
 *   alternatives, recommended first, are the directions;
 * - the drawn version: when a direct need declaring an artifact `mockups` is
 *   recorded completed, that folder's `versions/index.json`. The version is
 *   its `latest`, which a clickable version never moves. The version's
 *   manifest entry for the direction area gives each direction's screens, and
 *   a clickable version linked to this version and a direction gives that
 *   direction its clickable page. An ASCII version has no page a screen: each
 *   screen's `page` is its anchor in the version's `ascii-mockups.md`, and
 *   the clickable role is left out, since a clickable version is HTML. Nothing
 *   drawn: the version is null, no direction has screens, and the clickable
 *   and comment roles are left out. `version`, when given, is read in place
 *   of `latest`: a reader of a recorded mark passes the mark's own, since the
 *   final screens, or a rule drawn on request, move `latest` past it.
 *
 * It returns, for a usable file:
 *
 *     {ok: true, gate, producer, file, areas, area, version, gallery, roles, list, block}
 *
 * `areas` every area of the file and `area` the direction area; `version` the
 * drawn version or null; `gallery` that version's gallery page or null;
 * `roles` the gate's option ids by role (`mark`, then `more`, `clickable` and
 * `comment` when the gate offers them, the last two only when something was
 * drawn, `clickable` only when it was drawn as HTML); `list` the directions,
 * each `{id, title, line, recommended?, reason?, moves?, screens?,
 * clickable?}`. `block` is the declared directions block
 * (`REQUEST_DIRECTIONS`): `{version, gallery?, roles, list}`. A spent round is
 * the caller's to drop: this module does not count revises.
 *
 * Otherwise `{ok: false, warning}`: `directions-not-marking:<gate>` for a node
 * that is no marking gate, `decision-areas-missing:not-declared` when the gate
 * has no single areas need, the producer-not-completed and file warnings
 * `loadAreas` gives, or `decision-areas-no-direction-area:<path>` for a file
 * that holds no direction area. Nothing is ever asked from such a file.
 *
 * `markOf({doc, gate})` reads the gate's recorded answer only:
 *
 *     {option, direction, version, pins, remarks, provenance, decision} or null
 *
 * null when the gate's current answer carries no mark. `pins` the mark's pins
 * as written; `remarks` every remark item of the gate's summary, in order,
 * then the mark's own remarks; `provenance` who marked — the answer's `by`,
 * `answered_by`, `via`, `at` and provenance keys, each only when present;
 * `decision` the answer's text as the writer set it, or null.
 *
 * Every path is relative to the project root, so it opens as written. Reads
 * only, no writes, nothing printed. `node:` builtins and engine libs only,
 * Node >= 20.
 */

import fs from 'node:fs';
import path from 'node:path';

import { isPlainObject } from './state-read.mjs';
import { areasNeedOf, markingContinueOf, turnOptionsOf } from './graph.mjs';
import { WARNING, directionAreaOf, loadAreas, ordered, relativePath } from './decision-areas.mjs';
import { PROVENANCE_KEYS, currentAnswer } from './items.mjs';
import { reread } from './gate-brief.mjs';
import { projectRootOf } from '../../../../lib/run-dirs.mjs';

/** The warning a file with no direction area raises: the gate has nothing to offer. */
export const NO_DIRECTION_AREA = 'decision-areas-no-direction-area';

/** The warning a node that is no marking gate raises. */
export const NOT_MARKING = 'directions-not-marking';

/** The artifact key a drawing step declares its mockup folder under. */
const MOCKUPS = 'mockups';

/** A version's folder, as the studio names it. */
const VERSION = /^v\d+$/;

/** The one document of an ASCII version; each screen is a section of it under its slug's anchor. */
const ASCII_DOCUMENT = 'ascii-mockups.md';

/** Who answered, beside the provenance keys: the keys a stamped answer carries. */
const WHO = ['by', 'answered_by', 'via', 'at', ...PROVENANCE_KEYS];

/**
 * The gate `node`'s direct need that is a gate with a marking continue, or
 * null: the step a rule card reads the chosen direction from. `nodes` as
 * `areasNeedOf` takes them.
 */
export function markingNeedOf(node, nodes) {
  const lookup = nodes instanceof Map ? id => nodes.get(id) : id => (Array.isArray(nodes) ? nodes.find(each => each?.id === id) : nodes?.[id]);
  const needs = Array.isArray(node?.needs) ? node.needs : [];
  return needs.find(id => markingContinueOf(lookup(id)) !== null) ?? null;
}

/** The directions block for the marking gate `gate`; see the module comment. */
export function directionsOf({ doc, runDir, gate, graph = null, version = undefined }) {
  const nodes = nodesOf(doc, runDir, graph);
  const byId = new Map(nodes.map(each => [each.id, each]));
  const node = byId.get(gate);
  const mark = markingContinueOf(node);
  if (mark === null) return { ok: false, warning: `${NOT_MARKING}:${gate}` };

  const producer = areasNeedOf(node, byId);
  const artifacts = producer === null ? null : byId.get(producer)?.outputs?.artifacts;
  const declared = isPlainObject(artifacts) ? artifacts.decision_areas : undefined;
  if (typeof declared !== 'string' || declared.includes('${') || !relativePath(declared)) {
    return { ok: false, warning: `${WARNING.missing}:not-declared` };
  }
  if (statusOf(doc, producer) !== 'completed') return { ok: false, warning: `${WARNING.missing}:${declared}:producer-not-completed` };
  const sources = Object.entries(artifacts)
    .filter(([key, value]) => key !== 'decision_areas' && typeof value === 'string')
    .map(([, value]) => value.split(/[\\/]/).join('/'));
  const loaded = loadAreas({ file: path.join(runDir, ...declared.split('/')), taskDir: runDir, sources });
  if (loaded.warning) return { ok: false, warning: loaded.warning };
  const area = directionAreaOf(loaded.areas);
  if (area === null) return { ok: false, warning: `${NO_DIRECTION_AREA}:${declared}` };

  const drawn = drawnOf({ doc, runDir, node, byId, area, asked: version });
  const turns = turnOptionsOf(node);
  const roles = {
    mark,
    ...(turns.more ? { more: turns.more } : {}),
    ...(drawn.version !== null && !drawn.ascii && turns.clickable ? { clickable: turns.clickable } : {}),
    ...(drawn.version !== null && turns.comment ? { comment: turns.comment } : {}),
  };
  const recommended = area.recommendation?.alternative ?? null;
  const list = ordered(area).map(direction => ({
    id: direction.id,
    title: direction.title,
    line: direction.description.replace(/\s+/g, ' ').trim(),
    ...(direction.id === recommended ? { recommended: true, reason: area.recommendation.reason } : {}),
    ...(direction.moves === true ? { moves: true } : {}),
    ...(drawn.screens.has(direction.id) ? { screens: drawn.screens.get(direction.id) } : {}),
    ...(drawn.clickable.has(direction.id) ? { clickable: drawn.clickable.get(direction.id) } : {}),
  }));
  const block = { version: drawn.version, ...(drawn.gallery ? { gallery: drawn.gallery } : {}), roles, list };
  return { ok: true, gate, producer, file: declared, areas: loaded.areas, area, version: drawn.version, gallery: drawn.gallery, roles, list, block };
}

/** The gate's recorded mark; see the module comment. */
export function markOf({ doc, gate }) {
  const summaries = isPlainObject(doc?.node_summaries) ? doc.node_summaries : {};
  const decisions = isPlainObject(summaries[gate]) && Array.isArray(summaries[gate].decisions) ? summaries[gate].decisions : [];
  const answer = currentAnswer(decisions);
  if (answer === null || !isPlainObject(answer.mark)) return null;
  const { mark } = answer;
  const lines = value => (Array.isArray(value) ? value.filter(each => typeof each === 'string' && each.trim() !== '').map(each => each.trim()) : []);
  const remarks = [
    ...decisions.filter(item => isPlainObject(item) && item.remark === true && typeof item.decision === 'string' && item.decision.trim() !== '')
      .map(item => item.decision.trim()),
    ...lines(mark.remarks),
  ];
  const provenance = Object.fromEntries(WHO.filter(key => Object.hasOwn(answer, key) && answer[key] !== null && answer[key] !== undefined)
    .map(key => [key, answer[key]]));
  return {
    option: answer.option,
    direction: mark.direction,
    version: typeof mark.version === 'string' ? mark.version : null,
    pins: Array.isArray(mark.pins) ? mark.pins.filter(isPlainObject) : [],
    remarks,
    provenance,
    decision: typeof answer.decision === 'string' ? answer.decision : null,
  };
}

/** A direction's title in `areas`, or its id when the file no longer lists it. */
export function directionTitle(areas, id) {
  const area = Array.isArray(areas) ? directionAreaOf(areas) : null;
  return area?.alternatives.find(each => each.id === id)?.title ?? id;
}

/** The resolved graph's nodes: the one passed, else the frozen definition re-read. */
function nodesOf(doc, runDir, graph) {
  if (Array.isArray(graph)) return graph;
  if (graph && Array.isArray(graph.nodes)) return graph.nodes;
  const workflow = isPlainObject(doc?.workflow) ? doc.workflow : {};
  return reread(doc, workflow, runDir).graph?.nodes ?? [];
}

function statusOf(doc, id) {
  const nodes = isPlainObject(doc?.workflow) && isPlainObject(doc.workflow.nodes) ? doc.workflow.nodes : {};
  return isPlainObject(nodes[id]) ? nodes[id].status : undefined;
}

/**
 * What the gate's drawing need drew of the direction area: `{version, ascii,
 * gallery, screens, clickable}`, `screens` and `clickable` maps by direction
 * id, `ascii` whether the version is in that format. `asked` is the version
 * to read, the index's `latest` when undefined. Empty, with a null version,
 * when nothing was drawn or the folder cannot be read.
 */
function drawnOf({ doc, runDir, node, byId, area, asked }) {
  const none = { version: null, ascii: false, gallery: null, screens: new Map(), clickable: new Map() };
  const drawer = (node.needs ?? []).find(id => typeof byId.get(id)?.outputs?.artifacts?.[MOCKUPS] === 'string');
  if (drawer === undefined || statusOf(doc, drawer) !== 'completed') return none;
  const folder = byId.get(drawer).outputs.artifacts[MOCKUPS];
  if (folder.includes('${') || !relativePath(folder)) return none;
  const dir = path.join(runDir, ...folder.split('/'));
  const index = readJson(path.join(dir, 'versions', 'index.json'));
  const wanted = asked === undefined ? index?.latest : asked;
  const version = isPlainObject(index) && typeof wanted === 'string' && VERSION.test(wanted) ? wanted : null;
  if (version === null) return none;
  const root = projectRootOf(runDir);
  const shown = (...parts) => path.relative(root, path.join(dir, 'versions', ...parts)).split(path.sep).join('/');
  const manifest = readJson(path.join(dir, 'versions', version, 'manifest.json'));
  const ascii = isPlainObject(manifest) && manifest.format === 'ascii';
  const titles = new Map((isPlainObject(manifest) && Array.isArray(manifest.screens) ? manifest.screens : [])
    .filter(each => isPlainObject(each) && typeof each.slug === 'string')
    .map(each => [each.slug, each]));
  const entry = (isPlainObject(manifest) && Array.isArray(manifest.areas) ? manifest.areas : [])
    .find(each => isPlainObject(each) && each.id === area.id);
  const screens = new Map();
  for (const option of Array.isArray(entry?.options) ? entry.options : []) {
    if (!isPlainObject(option) || !Array.isArray(option.screens)) continue;
    const listed = option.screens.filter(slug => typeof slug === 'string' && slug !== '').map(slug => {
      const screen = titles.get(slug);
      const named = typeof screen?.page === 'string' && screen.page !== '' ? screen.page : `${slug}.html`;
      const page = ascii ? `${ASCII_DOCUMENT}#${slug}` : named;
      return { slug, title: typeof screen?.title === 'string' && screen.title.trim() !== '' ? screen.title : slug, page: shown(version, page) };
    });
    if (listed.length) screens.set(option.id, listed);
  }
  // The newest clickable version made of each direction in this version.
  const clickable = new Map();
  for (const each of Array.isArray(index.versions) ? index.versions : []) {
    const link = isPlainObject(each) ? each.clickable : null;
    if (!isPlainObject(link) || link.version !== version || link.area !== area.id || typeof each.version !== 'string' || !VERSION.test(each.version)) continue;
    clickable.set(link.option, { version: each.version, page: shown(each.version, 'prototype.html') });
  }
  const gallery = isFile(path.join(dir, 'versions', version, 'index.html')) ? shown(version, 'index.html') : null;
  return { version, ascii, gallery, screens, clickable };
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}
