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
 *   alternatives are the directions: the recommended one first, then the ones
 *   drawn last, then the file's order, so a picker short of rows lists what a
 *   "more" round just added. Nothing drawn, the file's order says it: a round
 *   adds its directions at the end;
 * - the drawn version: when a direct need declaring an artifact `mockups` is
 *   recorded completed, that folder's `versions/index.json`. The version is
 *   its `latest`, which a clickable version never moves. The version's
 *   manifest entry for the direction area gives each direction's screens, and
 *   a clickable version linked to a direction of this version gives that
 *   direction its clickable page, as does one linked to a version this one was
 *   built on while none of the direction's screens changed since. An ASCII version has no page a screen: each
 *   screen's `page` is its anchor in the version's `ascii-mockups.md`, and
 *   the clickable role is left out, since a clickable version is HTML. Nothing
 *   drawn: the version is null, no direction has screens, and the clickable
 *   and comment roles are left out. `version`, when given, is read in place
 *   of `latest`: a reader of a recorded mark passes the mark's own, since the
 *   final screens, or a rule drawn on request, move `latest` past it.
 *
 * It returns, for a usable file:
 *
 *     {ok: true, gate, producer, folder, file, areas, area, version, gallery, roles, list, block}
 *
 * `folder` the mockup folder, absolute, or null; `areas` every area of the file and `area` the direction area; `version` the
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
 * `lastRoundOf({doc, runDir, gate, found, graph?})` reads what the gate's last
 * drawing round produced, while the gate is asked again after one:
 *
 *     {role, drawer, clickable, added, redrawn} or null
 *
 * `markedChoice({doc, runDir, gate, graph?})` reads the mark as one choice of
 * the person's, with the recommendation it was made against.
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
import { PROVENANCE_KEYS, attemptNumber, currentAnswer, revisionAttempt } from './items.mjs';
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
  const list = newestNext(ordered(area), { recommended, batchOf: drawn.batchOf, grown: roundsOf(doc, gate).some(round => round.option === turns.more) }).map(direction => ({
    id: direction.id,
    title: direction.title,
    line: direction.description.replace(/\s+/g, ' ').trim(),
    ...(direction.id === recommended ? { recommended: true, reason: area.recommendation.reason } : {}),
    ...(direction.moves === true ? { moves: true } : {}),
    ...(drawn.screens.has(direction.id) ? { screens: drawn.screens.get(direction.id) } : {}),
    ...(drawn.clickable.has(direction.id) ? { clickable: drawn.clickable.get(direction.id) } : {}),
  }));
  const block = { version: drawn.version, ...(drawn.gallery ? { gallery: drawn.gallery } : {}), roles, list };
  return { ok: true, gate, producer, folder: drawn.dir, file: declared, areas: loaded.areas, area, version: drawn.version, gallery: drawn.gallery, roles, list, block };
}

/**
 * `list`, recommended first as it comes, with the directions after it in the
 * order they joined, the newest first: by the version each was first drawn in
 * (`batchOf`, a number per direction id, null when nothing was drawn), the
 * file's order kept within one version. With nothing drawn no version says
 * when a direction joined, so once a "more" round ran (`grown`) the file's
 * order is read from its end.
 */
function newestNext(list, { recommended, batchOf, grown }) {
  const first = list.filter(each => each.id === recommended);
  const rest = list.filter(each => each.id !== recommended);
  if (batchOf === null) return [...first, ...(grown ? rest.reverse() : rest)];
  const batch = each => batchOf.get(each.id) ?? -1;
  return [...first, ...rest.sort((a, b) => batch(b) - batch(a))];
}

/** The revises the gate was answered with, in order: its decisions carrying an `attempt` and an option. */
function roundsOf(doc, gate) {
  const summary = isPlainObject(doc?.node_summaries) ? doc.node_summaries[gate] : null;
  const decisions = isPlainObject(summary) && Array.isArray(summary.decisions) ? summary.decisions : [];
  return decisions.filter(item => isPlainObject(item) && typeof item.option === 'string' && attemptNumber(item) !== null);
}

/**
 * What the last drawing round produced, for a gate asked again after one:
 * `role` the round (`more`, `clickable` or `comment`), `drawer` the step that
 * drew it, `clickable` the page made (`{title, version, page, from, differs}`,
 * the page from the run's folder, `differs` the titles of the direction's
 * screens its gallery marks changed from the version `from`) or null, `added` the titles of the directions that joined,
 * `redrawn` the screens drawn again of directions already there, each
 * `{screen, direction}` by title. `found` is the gate's `directionsOf`.
 *
 * A comment round right before the last one is read with it: one typed answer
 * may ask for both, and the person was then shown no question in between.
 *
 * Null when the gate is on its first asking, when its last revise was no
 * drawing round, and when nothing drawn says what the round did — the steps'
 * own words are then all there is.
 */
export function lastRoundOf({ doc, runDir, gate, found, graph = null }) {
  if (!found?.ok || found.version === null) return null;
  const nodes = nodesOf(doc, runDir, graph);
  const byId = new Map(nodes.map(each => [each.id, each]));
  const node = byId.get(gate);
  const roles = new Map(Object.entries(turnOptionsOf(node)).filter(([, id]) => id !== null).map(([role, id]) => [id, role]));
  const rounds = roundsOf(doc, gate);
  const last = rounds.at(-1);
  const role = roles.get(last?.option);
  const current = revisionAttempt(doc?.workflow?.nodes?.[gate]);
  if (role === undefined || attemptNumber(last) !== current - 1) return null;
  let drawing = role === 'clickable' ? 0 : 1;
  for (let at = rounds.length - 2; at >= 0 && roles.get(rounds[at].option) === 'comment'; at -= 1) drawing += 1;

  const place = mockupsOf({ doc, runDir, node, byId });
  if (place === null) return null;
  const { drawer, folder, dir, index } = place;
  const entries = Array.isArray(index?.versions) ? index.versions.filter(isPlainObject) : [];
  const title = id => found.list.find(each => each.id === id)?.title ?? id;

  let clickable = null;
  if (role === 'clickable') {
    const newest = entries.at(-1);
    if (!isPlainObject(newest?.clickable) || newest.clickable.area !== found.area.id || !VERSION.test(newest.version)) return null;
    const manifest = manifestOf(dir, newest.version);
    const changed = new Set(Array.isArray(newest.changed) ? newest.changed : []);
    const own = optionsOf(manifest, found.area.id).find(option => option.id === newest.clickable.option)?.screens ?? [];
    clickable = {
      title: title(newest.clickable.option),
      version: newest.version,
      page: `${folder}/versions/${newest.version}/prototype.html`,
      from: newest.clickable.version,
      differs: own.filter(slug => changed.has(slug)).map(slug => screenTitle(manifest, slug)),
    };
  }

  const added = [];
  const redrawn = [];
  for (const entry of lineageOf(index, found.version).slice(0, drawing)) {
    if (typeof entry.parent !== 'string') break;
    const before = new Set(optionsOf(manifestOf(dir, entry.parent), found.area.id).map(option => option.id));
    if (before.size === 0) break;
    const manifest = manifestOf(dir, entry.version);
    const changed = new Set(Array.isArray(entry.changed) ? entry.changed : []);
    for (const option of optionsOf(manifest, found.area.id)) {
      if (!before.has(option.id)) {
        if (!added.includes(title(option.id))) added.push(title(option.id));
        continue;
      }
      for (const slug of option.screens.filter(each => changed.has(each))) {
        const screen = { screen: screenTitle(manifest, slug), direction: title(option.id) };
        if (!redrawn.some(each => each.screen === screen.screen && each.direction === screen.direction)) redrawn.push(screen);
      }
    }
  }
  if (clickable === null && !added.length && !redrawn.length) return null;
  return { role, drawer, clickable, added, redrawn };
}

/**
 * The gate's mark as one of the person's choices, or null with no mark:
 * `{decision, question, answer, recommended, as_recommended, …provenance}`,
 * as an in-step answer is recorded. `decision` and `answer` are the marked
 * direction's title, `recommended` the recommended one's, and `as_recommended`
 * null when the file recommends none or cannot be read. The recommendation is
 * read here, from the areas file, since the record of a mark holds none.
 */
export function markedChoice({ doc, runDir, gate, graph = null }) {
  const mark = markOf({ doc, gate });
  if (mark === null) return null;
  const found = directionsOf({ doc, runDir, gate, graph, version: mark.version });
  const chosen = found.ok ? found.list.find(each => each.id === mark.direction)?.title ?? null : null;
  const best = found.ok ? found.list.find(each => each.recommended === true) ?? null : null;
  const ask = nodesOf(doc, runDir, graph).find(each => each.id === gate)?.ask;
  const title = chosen ?? mark.decision ?? mark.direction;
  return {
    decision: title,
    by: 'operator',
    ...(typeof ask === 'string' ? { question: ask } : {}),
    answer: title,
    recommended: best?.title ?? null,
    as_recommended: best === null ? null : best.id === mark.direction,
    ...mark.provenance,
  };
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
 * The mockup folder the gate's drawing need drew into: `{drawer, folder, dir,
 * index}`, the step, the folder as declared and absolute, and its version
 * index or null. Null when no completed need declares one.
 */
function mockupsOf({ doc, runDir, node, byId }) {
  const drawer = (node?.needs ?? []).find(id => typeof byId.get(id)?.outputs?.artifacts?.[MOCKUPS] === 'string');
  if (drawer === undefined || statusOf(doc, drawer) !== 'completed') return null;
  const declared = byId.get(drawer).outputs.artifacts[MOCKUPS];
  if (declared.includes('${') || !relativePath(declared)) return null;
  const folder = declared.replace(/\/+$/, '');
  const dir = path.join(runDir, ...folder.split('/'));
  const index = readJson(path.join(dir, 'versions', 'index.json'));
  return { drawer, folder, dir, index: isPlainObject(index) ? index : null };
}

/** The index's entries from `version` back through what each was built on, the version's own first. */
function lineageOf(index, version) {
  const entries = new Map((Array.isArray(index?.versions) ? index.versions : [])
    .filter(each => isPlainObject(each) && typeof each.version === 'string' && VERSION.test(each.version))
    .map(each => [each.version, each]));
  const line = [];
  for (let at = entries.get(version); at !== undefined && !line.includes(at); at = entries.get(at.parent)) line.push(at);
  return line;
}

/** One version's manifest, or null when it cannot be read. */
function manifestOf(dir, version) {
  const manifest = VERSION.test(version) ? readJson(path.join(dir, 'versions', version, 'manifest.json')) : null;
  return isPlainObject(manifest) ? manifest : null;
}

/** The options a manifest lists under the area `id`, each with the slugs of its screens. */
function optionsOf(manifest, id) {
  const area = (Array.isArray(manifest?.areas) ? manifest.areas : []).find(each => isPlainObject(each) && each.id === id);
  return (Array.isArray(area?.options) ? area.options : [])
    .filter(option => isPlainObject(option) && Array.isArray(option.screens))
    .map(option => ({ id: option.id, screens: option.screens.filter(slug => typeof slug === 'string' && slug !== '') }));
}

/** The manifest's entry for a screen, or undefined. */
function screenOf(manifest, slug) {
  return (Array.isArray(manifest?.screens) ? manifest.screens : []).find(each => isPlainObject(each) && each.slug === slug);
}

/** A screen's title in a manifest, or its slug when it names none. */
function screenTitle(manifest, slug) {
  const title = screenOf(manifest, slug)?.title;
  return typeof title === 'string' && title.trim() !== '' ? title : slug;
}

/**
 * What the gate's drawing need drew of the direction area: `{dir, version, ascii,
 * gallery, screens, clickable, batchOf}`, `screens` and `clickable` maps by
 * direction id, `ascii` whether the version is in that format, `batchOf` a map
 * of the number of the version each direction was first drawn in. `asked` is
 * the version to read, the index's `latest` when undefined. Empty, with a null
 * version and a null `batchOf`, when nothing was drawn or the folder cannot be
 * read.
 */
function drawnOf({ doc, runDir, node, byId, area, asked }) {
  const none = { dir: null, version: null, ascii: false, gallery: null, screens: new Map(), clickable: new Map(), batchOf: null };
  const place = mockupsOf({ doc, runDir, node, byId });
  if (place === null || place.index === null) return none;
  const { dir, index } = place;
  const version = asked === undefined ? index.latest : asked;
  if (typeof version !== 'string' || !VERSION.test(version)) return none;
  const root = projectRootOf(runDir);
  const shown = (...parts) => path.relative(root, path.join(dir, 'versions', ...parts)).split(path.sep).join('/');
  const manifest = manifestOf(dir, version);
  const ascii = manifest?.format === 'ascii';
  const screens = new Map();
  for (const option of optionsOf(manifest, area.id)) {
    const listed = option.screens.map(slug => {
      const screen = screenOf(manifest, slug);
      const named = typeof screen?.page === 'string' && screen.page !== '' ? screen.page : `${slug}.html`;
      return { slug, title: screenTitle(manifest, slug), page: shown(version, ascii ? `${ASCII_DOCUMENT}#${slug}` : named) };
    });
    if (listed.length) screens.set(option.id, listed);
  }

  // The version each direction was first drawn in, over the versions this one was built on.
  const lineage = lineageOf(index, version);
  const batchOf = new Map([...screens.keys()].map(id => [id, Number(version.slice(1))]));
  for (const entry of lineage.slice(1)) {
    for (const option of optionsOf(manifestOf(dir, entry.version), area.id)) {
      if (batchOf.has(option.id)) batchOf.set(option.id, Number(entry.version.slice(1)));
    }
  }

  // The newest clickable version that still shows each direction as this version has it.
  const clickable = new Map();
  const asDrawn = (from, id) => {
    const at = lineage.findIndex(each => each.version === from);
    if (from === version) return true;
    if (at === -1 || !screens.has(id)) return false;
    const own = new Set(screens.get(id).map(each => each.slug));
    return lineage.slice(0, at).every(each => !(Array.isArray(each.changed) ? each.changed : []).some(slug => own.has(slug)));
  };
  for (const each of Array.isArray(index.versions) ? index.versions : []) {
    const link = isPlainObject(each) ? each.clickable : null;
    if (!isPlainObject(link) || link.area !== area.id || typeof each.version !== 'string' || !VERSION.test(each.version)) continue;
    if (asDrawn(link.version, link.option)) clickable.set(link.option, { version: each.version, page: shown(each.version, 'prototype.html') });
  }
  const gallery = isFile(path.join(dir, 'versions', version, 'index.html')) ? shown(version, 'index.html') : null;
  return { dir, version, ascii, gallery, screens, clickable, batchOf };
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
