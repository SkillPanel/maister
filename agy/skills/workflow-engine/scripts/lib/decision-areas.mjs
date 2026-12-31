/**
 * The decision areas a brainstorm writes beside its markdown: read, judged
 * whole, checked for freshness, and rendered as the questions a convergence
 * node asks.
 *
 * Why this module exists. Convergence used to read the brainstorm's markdown
 * and compose each area's question itself, so the terminal picker and a
 * cockpit's question set were two model-written texts that could disagree with
 * each other and with the document. The brainstormer now writes the areas as
 * data (`decision-areas.json`), and every question is rendered from that data
 * here, the same way for every surface. Every content string a user sees comes
 * verbatim from the file; this module only selects, orders by the recorded
 * rank, fits the question to the picker's limit and the header to its length,
 * drops backticks for a labels-only picker, and adds the fixed labels below.
 *
 * The shape (version 1; the whole of it is `references/decision-areas.md`):
 *
 *     version   the bare number 1
 *     source    {path, sha256}: the markdown, task-relative, and its bytes' SHA-256
 *     areas     [{id, area, question, why, depends_on?, visual?, screen?, addressee?, subject?, directions?, recommendation, alternatives}]
 *               alternatives: [{id, title, description, pros, cons, key_pro, key_con, moves?}]
 *               recommendation: {alternative, reason} or null
 *
 * The direction area. One area, listed first, may carry `directions: true`:
 * its one to ten alternatives are whole directions, and one of them may carry
 * `moves: true`, a direction a picture alone cannot show. A marking gate asks
 * it (`directions.mjs`); no rule card ever does, so the renderers' callers ask
 * `ruleAreas` only. A file without the key reads as it always did.
 *
 * Keys are closed at every level. A file is judged whole and refused with its
 * first fault, `<reason> at <dotted.path>` (the root as `(root)`), the reason
 * one of `FAULT`'s. No area is ever rendered from a refused file.
 *
 * The codes `loadAreas` returns, as `<code>:<task-relative path>[:<detail>]`:
 *
 *     decision-areas-missing      the file is not there
 *     decision-areas-unreadable   it exists but cannot be read (detail: the error code)
 *     decision-areas-invalid      not JSON, or the shape fails (detail: the fault)
 *     decision-areas-stale        the markdown's SHA-256 differs from the stamp, or
 *                                 the file names a markdown its producer does not
 *                                 declare (detail: the source path, plus
 *                                 `:source-unreadable` or `:source-not-declared`)
 *
 * Each is a warning for the caller to relay, never a refusal: the node composes
 * the areas from the markdown instead.
 *
 * The fixed labels and separators are the only words this module adds; they
 * are listed once, in `FIXED_LABELS` below, and documented under *What the
 * verb adds* in the reference, which a test holds the list against. Each area
 * is asked and recorded as `convergence-decisions-<area id>`.
 *
 * The opt-in. Every renderer takes one more argument, `added`: what the caller
 * found for an area when the asking node's `with:` names a mockup folder,
 * `{pages, gallery}` — `pages` the `{option, title, path, section?}` of each
 * sketch found, in picker order, `gallery` the gallery's path or null. Nothing
 * here reads a page; with nothing passed, each renderer returns what it always
 * did. With it, each form offers "Investigate first" as a choice of its own and
 * carries the sketches as data (`sketches`, `gallery`) and in the write-up's
 * closing block. In the `rich` profile that choice takes the
 * slot More details has without it, and the write-up is asked for by typing
 * "details". No path ever joins the question, its why or a label, and no
 * instruction for answering but the two lines a terminal picker may close on:
 * those are read by a person who may not be at a terminal.
 *
 * `sketchFolder` is the one reader of a mockup folder's sketches: the area
 * brief finds each alternative's page through it, and a gate that closes the
 * asking step finds the chosen ones.
 *
 * Pure apart from the reads in `loadAreas` and `sketchFolder`: no stdio, no writes, and warnings
 * are returned, never printed. `node:` builtins and engine libs only, Node >= 20.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { MORE_DETAILS_ID, QUESTION_MAX, RECOMMENDED_MARK, SENTENCE_CUT, heldToLimit, markedLabel, restLine, sentencesWithin, unmarked, unrecommended, WHY_RECOMMENDED, sentenceOf } from './checkpoint.mjs';
import { QUESTION_ADDRESSEES } from './interface-shapes.mjs';
import { QUESTION_ID, TECHNICAL_NOTE, subjectFault, subjectOf } from './question-set.mjs';
import { distinctHeaders } from './display.mjs';

/** The id every area's answer is recorded under, before the area's own id. */
export const QUESTION_PREFIX = 'convergence-decisions-';

/** The one reference a convergence node may name its areas by: the producer's declared artifact, whole. */
const AREAS_REFERENCE = /^\$\{([a-z][a-z0-9-]*)\.artifacts\.decision_areas\}$/;

/**
 * The node whose decision areas `node` (a resolved graph node) asks from: the
 * producer its `with: decision_areas` names as `${<producer>.artifacts.decision_areas}`,
 * when the producer is one of its needs. Null for any other node.
 */
export function areasProducer(node) {
  const match = typeof node?.with?.decision_areas === 'string' ? AREAS_REFERENCE.exec(node.with.decision_areas) : null;
  if (!match || !Array.isArray(node.needs) || !node.needs.includes(match[1])) return null;
  return match[1];
}

/** Why a file was refused: the reason before ` at <path>`. A closed set. */
const FAULT = {
  notJson: 'not-json',
  wrongType: 'wrong-type',
  version: 'version',
  missingKey: 'missing-key',
  unknownKey: 'unknown-key',
  empty: 'empty',
  notOneLine: 'not-one-line',
  badId: 'bad-id',
  idTooLong: 'id-too-long',
  duplicate: 'duplicate',
  tooFew: 'too-few',
  reservedId: 'reserved-id',
  unknownAlternative: 'unknown-alternative',
  unknownArea: 'unknown-area',
  dependsOrder: 'depends-order',
  badPath: 'bad-path',
  badDigest: 'bad-digest',
};

/** The warning codes `loadAreas` returns, and the set form's own `unwritable`. */
export const WARNING = {
  missing: 'decision-areas-missing',
  unreadable: 'decision-areas-unreadable',
  invalid: 'decision-areas-invalid',
  stale: 'decision-areas-stale',
  unwritable: 'decision-areas-unwritable',
};

const WHY_LABEL = 'Why it matters:';
const DEPENDS_LABEL = 'Depends on:';
const PRO_LABEL = 'Pro:';
const CON_LABEL = 'Con:';
const RECOMMENDED_LABEL = 'Recommended:';
const AREA_SEPARATOR = ': ';
const DASH = ' — ';
const DOT = ' · ';
const MORE_DETAILS_LABEL = 'More details';
const MORE_DETAILS_DESCRIPTION = 'Shows every alternative in full, then asks this again. Nothing is recorded.';
const NOT_LISTED = 'Also offered, not listed:';
const NOT_LISTED_END = '; name one to choose it.';
/** The `rich` profile's last line when no option asks for the write-up: the engine's sentence for a question whose slots are taken. */
const CONTEXT_TYPED = 'Type "details" for the full context.';
const PROS_LABEL = 'Pros:';
const CONS_LABEL = 'Cons:';
const SKETCHES_LABEL = 'Sketches:';
const GALLERY_LABEL = 'Gallery:';
const INVESTIGATE_FIRST_LABEL = 'Investigate first';
const INVESTIGATE_DESCRIPTION = 'Checks what you name, or what is least certain here, in the code and the docs, then asks this again.';

/**
 * The fixed texts of a direction step, beside the area picker's own: the
 * clickable row's label, the lines its question may close on, the note a
 * "more" round takes when none is given, and the line every rule card carries
 * once a direction is marked. The two templates name their one slot
 * `<direction title>`; `clickableRow` and `chosenLine` fill it.
 */
export const CLICKABLE_ROW = 'Make <direction title> clickable';
export const CLICKABLE_LINE = 'Any direction can be made clickable: name it with the word clickable.';
/** The clickable line once a direction has its page: the round is for the others. */
export const CLICKABLE_OTHER_LINE = 'Any other direction can be made clickable: name it with the word clickable.';
export const COMMENT_LINE = 'Words that name a screen go to the next drawing as a comment on it.';
export const CEILING_LINE = 'No drawing rounds are left at this checkpoint: choose a direction, or stop.';
export const MORE_NOTE = 'Draw two or three directions unlike the ones listed';
export const CHOSEN_DIRECTION = 'Chosen direction: <direction title>';
const TITLE_SLOT = '<direction title>';

/** The clickable row's label for the direction titled `title`. */
export function clickableRow(title) {
  return CLICKABLE_ROW.replace(TITLE_SLOT, title);
}

/** The line a rule card carries once the direction titled `title` is marked. */
export function chosenLine(title) {
  return CHOSEN_DIRECTION.replace(TITLE_SLOT, title);
}

/** The most directions a direction area holds. */
const DIRECTIONS_MAX = 10;

/**
 * Every fixed label and separator the renderers add, as the shape reference
 * writes them. A test holds this list against the reference, so a label added
 * here and not documented there fails.
 */
export const FIXED_LABELS = [
  WHY_LABEL, DEPENDS_LABEL, PRO_LABEL, CON_LABEL, RECOMMENDED_LABEL, RECOMMENDED_MARK.trim(), WHY_RECOMMENDED.trim(),
  MORE_DETAILS_LABEL, MORE_DETAILS_DESCRIPTION, NOT_LISTED, NOT_LISTED_END, CONTEXT_TYPED,
  PROS_LABEL, CONS_LABEL, AREA_SEPARATOR, DASH, DOT,
  SKETCHES_LABEL, GALLERY_LABEL, INVESTIGATE_FIRST_LABEL, INVESTIGATE_DESCRIPTION,
  TECHNICAL_NOTE,
  CLICKABLE_ROW, CLICKABLE_LINE, CLICKABLE_OTHER_LINE, COMMENT_LINE, CEILING_LINE, MORE_NOTE, CHOSEN_DIRECTION,
];

/** The most alternatives the `rich` profile offers; the rest are named in the question's last line. */
const RICH_CAP = 3;

const SLUG = /^[a-z][a-z0-9-]*$/;
const DIGEST = /^[0-9a-f]{64}$/;
/** The id of the choice "Investigate first", which the opt-in adds; an alternative may not take it. */
export const INVESTIGATE_FIRST_ID = 'investigate-first';
const RESERVED = new Set(['other', MORE_DETAILS_ID, INVESTIGATE_FIRST_ID]);
const ABSENT = new Set(['ENOENT', 'ENOTDIR']);

const ROOT_KEYS = { required: ['version', 'source', 'areas'], optional: [] };
const SOURCE_KEYS = { required: ['path', 'sha256'], optional: [] };
const AREA_KEYS = { required: ['id', 'area', 'question', 'why', 'recommendation', 'alternatives'], optional: ['depends_on', 'visual', 'screen', 'addressee', 'subject', 'directions'] };
const ALTERNATIVE_KEYS = { required: ['id', 'title', 'description', 'pros', 'cons', 'key_pro', 'key_con'], optional: [] };
/** A direction: an alternative of the direction area, which alone may say it moves. */
const DIRECTION_KEYS = { ...ALTERNATIVE_KEYS, optional: ['moves'] };
const RECOMMENDATION_KEYS = { required: ['alternative', 'reason'], optional: [] };

// ---------------------------------------------------------------------------
// loading
// ---------------------------------------------------------------------------

/**
 * Read the decision areas at `file` (absolute) for the run in `taskDir`: one
 * read, the shape check, then — when `sources` lists the markdown paths the
 * producer declares — `source.path` must be one of them, and last the hash of
 * `source.path`'s bytes against the stamp. Returns `{areas, source}` — the
 * markdown's path — for a fresh, valid file, else `{warning}` — never both, so no area is ever taken from a
 * file that failed.
 */
export function loadAreas({ file, taskDir, sources = null }) {
  const where = relativeTo(taskDir, file);
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (ABSENT.has(error?.code)) return { warning: `${WARNING.missing}:${where}` };
    return { warning: `${WARNING.unreadable}:${where}:${error?.code ?? 'error'}` };
  }
  const judged = judgeAreas(text);
  if (judged.fault) return { warning: `${WARNING.invalid}:${where}:${judged.fault}` };
  const { source, areas } = judged.doc;
  if (sources !== null && !sources.includes(source.path)) {
    return { warning: `${WARNING.stale}:${where}:${source.path}:source-not-declared` };
  }
  let bytes;
  try {
    bytes = fs.readFileSync(path.join(taskDir, ...source.path.split('/')));
  } catch {
    return { warning: `${WARNING.stale}:${where}:${source.path}:source-unreadable` };
  }
  if (createHash('sha256').update(bytes).digest('hex') !== source.sha256) {
    return { warning: `${WARNING.stale}:${where}:${source.path}` };
  }
  return { areas, source: source.path };
}

/** `file` as the run names it: relative to the task directory, `/`-separated. */
function relativeTo(taskDir, file) {
  return path.relative(taskDir, file).split(path.sep).join('/');
}

// ---------------------------------------------------------------------------
// judging a file
// ---------------------------------------------------------------------------

/** A fault raised while judging; caught by `judgeAreas`, never escapes the module. */
class Fault extends Error {
  constructor(reason, where) {
    super(`${reason} at ${where || '(root)'}`);
  }
}

/**
 * Judge the file's text whole. Returns `{doc}` when it holds the version 1
 * shape, else `{fault}`: the first fault, `<reason> at <dotted.path>`.
 */
function judgeAreas(text) {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    return { fault: new Fault(FAULT.notJson, '').message };
  }
  try {
    checkDocument(doc);
    crossCheck(doc);
    return { doc };
  } catch (error) {
    if (error instanceof Fault) return { fault: error.message };
    throw error;
  }
}

function checkDocument(doc) {
  map(doc, '');
  // The version first: a later shape is refused as a version, never judged by these keys.
  if (!has(doc, 'version')) throw new Fault(FAULT.missingKey, 'version');
  if (doc.version !== 1) throw new Fault(FAULT.version, 'version');
  keys(doc, ROOT_KEYS, '');
  map(doc.source, 'source');
  keys(doc.source, SOURCE_KEYS, 'source');
  text(doc.source.path, 'source.path');
  if (!relativePath(doc.source.path)) throw new Fault(FAULT.badPath, 'source.path');
  string(doc.source.sha256, 'source.sha256');
  if (!DIGEST.test(doc.source.sha256)) throw new Fault(FAULT.badDigest, 'source.sha256');
  list(doc.areas, 'areas');
  if (!doc.areas.length) throw new Fault(FAULT.empty, 'areas');
  const ids = new Set();
  doc.areas.forEach((area, index) => checkArea(area, `areas.${index}`, ids, { first: index === 0, before: doc.areas.slice(0, index) }));
}

function checkArea(area, at, ids, { first = true, before = [] } = {}) {
  map(area, at);
  keys(area, AREA_KEYS, at);
  slug(area.id, `${at}.id`);
  // The area is asked as `convergence-decisions-<area id>`, which keeps the question id rule whole.
  if (!QUESTION_ID.test(`${QUESTION_PREFIX}${area.id}`)) throw new Fault(FAULT.idTooLong, `${at}.id`);
  if (ids.has(area.id)) throw new Fault(FAULT.duplicate, `${at}.id`);
  ids.add(area.id);
  line(area.area, `${at}.area`);
  line(area.question, `${at}.question`);
  text(area.why, `${at}.why`);
  if (has(area, 'depends_on')) {
    list(area.depends_on, `${at}.depends_on`);
    const named = new Set();
    area.depends_on.forEach((id, index) => {
      const where = `${at}.depends_on.${index}`;
      string(id, where);
      if (named.has(id)) throw new Fault(FAULT.duplicate, where);
      named.add(id);
    });
  }
  if (has(area, 'visual') && typeof area.visual !== 'boolean') throw new Fault(FAULT.wrongType, `${at}.visual`);
  // The screen the area's alternatives change, by the name the product shows, or `new`: data for whoever draws them, never rendered here.
  if (has(area, 'screen')) line(area.screen, `${at}.screen`);
  // Who the area is for when that is not the step's person: one of the question addressees, or left out.
  if (has(area, 'addressee') && !QUESTION_ADDRESSEES.includes(area.addressee)) throw new Fault(FAULT.wrongType, `${at}.addressee`);
  // What the area is about, for a driver to route by: a question subject, never beside an addressee.
  if (has(area, 'subject') && (subjectFault(area.subject) !== null || has(area, 'addressee'))) throw new Fault(FAULT.wrongType, `${at}.subject`);
  // The direction area: one, listed first; a second is a duplicate, a later one out of order.
  if (has(area, 'directions')) {
    if (typeof area.directions !== 'boolean') throw new Fault(FAULT.wrongType, `${at}.directions`);
    if (area.directions && !first) {
      throw new Fault(before.some(each => isMap(each) && each.directions === true) ? FAULT.duplicate : FAULT.dependsOrder, `${at}.directions`);
    }
  }
  const directions = area.directions === true;
  list(area.alternatives, `${at}.alternatives`);
  if (area.alternatives.length < (directions ? 1 : 2)) throw new Fault(FAULT.tooFew, `${at}.alternatives`);
  if (directions && area.alternatives.length > DIRECTIONS_MAX) throw new Fault(FAULT.wrongType, `${at}.alternatives`);
  const alternatives = new Set();
  area.alternatives.forEach((alternative, index) => checkAlternative(alternative, `${at}.alternatives.${index}`, alternatives, directions));
  const recommendation = area.recommendation;
  if (recommendation === null) return;
  map(recommendation, `${at}.recommendation`);
  keys(recommendation, RECOMMENDATION_KEYS, `${at}.recommendation`);
  string(recommendation.alternative, `${at}.recommendation.alternative`);
  if (!alternatives.has(recommendation.alternative)) throw new Fault(FAULT.unknownAlternative, `${at}.recommendation.alternative`);
  line(recommendation.reason, `${at}.recommendation.reason`);
}

function checkAlternative(alternative, at, ids, direction = false) {
  map(alternative, at);
  keys(alternative, direction ? DIRECTION_KEYS : ALTERNATIVE_KEYS, at);
  if (has(alternative, 'moves') && typeof alternative.moves !== 'boolean') throw new Fault(FAULT.wrongType, `${at}.moves`);
  slug(alternative.id, `${at}.id`);
  if (RESERVED.has(alternative.id)) throw new Fault(FAULT.reservedId, `${at}.id`);
  if (ids.has(alternative.id)) throw new Fault(FAULT.duplicate, `${at}.id`);
  ids.add(alternative.id);
  line(alternative.title, `${at}.title`);
  text(alternative.description, `${at}.description`);
  for (const key of ['pros', 'cons']) {
    list(alternative[key], `${at}.${key}`);
    if (!alternative[key].length) throw new Fault(FAULT.empty, `${at}.${key}`);
    alternative[key].forEach((item, index) => text(item, `${at}.${key}.${index}`));
  }
  line(alternative.key_pro, `${at}.key_pro`);
  line(alternative.key_con, `${at}.key_con`);
}

/** What only the whole file can tell: every `depends_on` names an area listed earlier. */
function crossCheck(doc) {
  const position = new Map(doc.areas.map((area, index) => [area.id, index]));
  doc.areas.forEach((area, index) => {
    (area.depends_on ?? []).forEach((id, at) => {
      const where = `areas.${index}.depends_on.${at}`;
      if (!position.has(id)) throw new Fault(FAULT.unknownArea, where);
      if (position.get(id) >= index) throw new Fault(FAULT.dependsOrder, where);
    });
  });
}

/** A task-relative, `/`-separated path: not absolute, no `..`, no backslash, no empty segment. */
export function relativePath(value) {
  if (value.includes('\\') || value.startsWith('/') || /^[A-Za-z]:/.test(value)) return false;
  return value.split('/').every(segment => segment !== '' && segment !== '..');
}

function join(at, key) {
  return at ? `${at}.${key}` : key;
}

function keys(value, { required, optional }, at) {
  for (const key of required) {
    if (!has(value, key)) throw new Fault(FAULT.missingKey, join(at, key));
  }
  for (const key of Object.keys(value)) {
    if (!required.includes(key) && !optional.includes(key)) throw new Fault(FAULT.unknownKey, join(at, key));
  }
}

function has(value, key) {
  return Object.hasOwn(value, key);
}

function isMap(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function map(value, at) {
  if (!isMap(value)) throw new Fault(FAULT.wrongType, at);
}

function list(value, at) {
  if (!Array.isArray(value)) throw new Fault(FAULT.wrongType, at);
}

function string(value, at) {
  if (typeof value !== 'string') throw new Fault(FAULT.wrongType, at);
}

function text(value, at) {
  string(value, at);
  if (value.trim() === '') throw new Fault(FAULT.empty, at);
}

function line(value, at) {
  text(value, at);
  if (/[\r\n]/.test(value)) throw new Fault(FAULT.notOneLine, at);
}

function slug(value, at) {
  text(value, at);
  if (!SLUG.test(value)) throw new Fault(FAULT.badId, at);
}

// ---------------------------------------------------------------------------
// the sketches
// ---------------------------------------------------------------------------

/** A version's folder, as the mockup turn names it; `latest` is read from a file, so it is checked before it joins a path. */
const VERSION = /^v\d+$/;

/**
 * What the mockup folder `dir` (absolute) holds, each path as it opens from
 * the repository `root`: `pageOf(slug)` the `{path, section?}` of the sketch
 * drawn under that slug — its HTML page, else the flat ASCII document with the
 * sketch's anchor as `section` — or null; `pagesOf(area)` the `{option, title,
 * path, section?}` of each alternative's sketch, in picker order, its slug
 * `<area id>-<alternative id>`; `screenOf(slug)` the `{title, phone}` the
 * latest version's manifest records for that screen — its title, and the slug
 * of the screen that is its phone version, each null when it names none — or
 * null for a screen the manifest does not list; and `gallery` the latest
 * version's gallery page, or null. Anything that cannot be read counts as not
 * there.
 */
export function sketchFolder(dir, root) {
  const shown = file => path.relative(root, file).split(path.sep).join('/');
  const flat = path.join(dir, 'ascii-mockups.md');
  const ascii = readOr(flat, '');
  const pageOf = slug => {
    const page = path.join(dir, `${slug}.html`);
    if (isFile(page)) return { path: shown(page) };
    return ascii.includes(`<a id="${slug}"></a>`) ? { path: shown(flat), section: slug } : null;
  };
  // Read on the first ask: only a gate naming the chosen sketches needs the manifest.
  let screens = null;
  return {
    gallery: galleryOf(dir, shown),
    pageOf,
    screenOf: slug => (screens ??= screensOf(dir)).get(slug) ?? null,
    pagesOf: area => ordered(area).flatMap(alternative => {
      const page = pageOf(`${area.id}-${alternative.id}`);
      return page ? [{ option: alternative.id, title: alternative.title, ...page }] : [];
    }),
  };
}

/** The version `versions/index.json` calls latest, or null when it names none that is a version's folder. */
function latestOf(dir) {
  let latest;
  try {
    ({ latest } = JSON.parse(readOr(path.join(dir, 'versions', 'index.json'), 'null')) ?? {});
  } catch {
    return null;
  }
  return typeof latest === 'string' && VERSION.test(latest) ? latest : null;
}

/** The gallery of the latest version, only when that page exists. */
function galleryOf(dir, shown) {
  const latest = latestOf(dir);
  if (latest === null) return null;
  const page = path.join(dir, 'versions', latest, 'index.html');
  return isFile(page) ? shown(page) : null;
}

/**
 * The screens the latest version's manifest lists, by slug: each one's title
 * and the slug of its phone version, null where the manifest names none. The
 * latest version carries every screen the flat view holds, so one manifest
 * answers for all of them. Empty when there is no manifest to read.
 */
function screensOf(dir) {
  const latest = latestOf(dir);
  let manifest = null;
  try {
    if (latest !== null) manifest = JSON.parse(readOr(path.join(dir, 'versions', latest, 'manifest.json'), 'null'));
  } catch {
    manifest = null;
  }
  const named = value => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
  const listed = isMap(manifest) && Array.isArray(manifest.screens) ? manifest.screens : [];
  return new Map(listed.filter(each => isMap(each) && named(each.slug) !== null)
    .map(each => [each.slug, { title: named(each.title), phone: named(each.phone) }]));
}

function readOr(file, otherwise) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return otherwise;
  }
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// the renderers
// ---------------------------------------------------------------------------

/** The file's direction area, the one carrying `directions: true`, or null when it holds none. */
export function directionAreaOf(areas) {
  return areas.find(area => area.directions === true) ?? null;
}

/**
 * The areas a rule card asks: every area but the direction area, in file
 * order. Each area's picker, entry and write-up are rendered against this
 * list, so the direction area is never asked, listed or checked as an answer.
 */
export function ruleAreas(areas) {
  return areas.filter(area => area.directions !== true);
}

/** The alternative the area recommends, or null when it is left open. */
function recommendedOf(area) {
  if (area.recommendation === null) return null;
  return area.alternatives.find(alternative => alternative.id === area.recommendation.alternative) ?? null;
}

/** The alternatives in picker order: the recommended first, then the rest in rank order. */
export function ordered(area) {
  const recommended = recommendedOf(area);
  if (!recommended) return [...area.alternatives];
  return [recommended, ...area.alternatives.filter(alternative => alternative !== recommended)];
}

/** `text` closed with a stop unless it already ends a sentence. */
function closed(text) {
  return /[.!?…]$/.test(text) ? text : `${text}.`;
}

/** The `Depends on:` line, or null when the area depends on none. */
function dependsLine(area, areas) {
  const ids = area.depends_on ?? [];
  if (!ids.length) return null;
  const names = ids.map(id => areas.find(each => each.id === id)?.area ?? id);
  return `${DEPENDS_LABEL} ${closed(names.join(', '))}`;
}

/** An alternative's short line: `Pro: <key_pro> · Con: <key_con>`. */
function proCon(alternative) {
  return `${PRO_LABEL} ${alternative.key_pro}${DOT}${CON_LABEL} ${alternative.key_con}`;
}

/** What an option of the area says: its short line, the recommended one's reason after it. */
function optionText(alternative, area, recommended) {
  return alternative === recommended ? `${closed(proCon(alternative))} ${WHY_RECOMMENDED}${sentenceOf(area.recommendation.reason)}` : proCon(alternative);
}

/** A sketch as a person opens it: its page, or its anchor in the flat ASCII document. */
function shownSketch(page) {
  return page.section ? `${page.path}#${page.section}` : page.path;
}

/**
 * The block the opt-in closes a write-up with: `Sketches:` and each sketch
 * found, then `Gallery:`. Null when the area has neither, so the write-up ends
 * as it does without the opt-in. A write-up is material a person opens on
 * demand, which is where a path belongs; the question never carries one.
 */
function sketchBlock(added) {
  const lines = [];
  const pages = added?.pages ?? [];
  if (pages.length) lines.push(`${SKETCHES_LABEL} ${pages.map(page => `${page.title}${DASH}${shownSketch(page)}`).join(DOT)}`);
  if (added?.gallery) lines.push(`${GALLERY_LABEL} ${added.gallery}`);
  return lines.length ? lines.join('\n') : null;
}

/** The sketches as data, for a form's reader: `sketches` and `gallery`, each only when there is one. */
function sketchKeys(added) {
  const pages = added?.pages ?? [];
  return {
    ...(pages.length
      ? { sketches: pages.map(page => ({ option: page.option, path: page.path, ...(page.section ? { section: page.section } : {}) })) }
      : {}),
    ...(added?.gallery ? { gallery: added.gallery } : {}),
  };
}

/**
 * The question every form opens with: the ask, why it matters, what it
 * depends on, each alternative. `short` names each alternative by its title
 * alone and holds *Why* to `why` characters, in whole sentences — the
 * `rich` profile's fit, where each option's description carries its pro and con.
 */
function questionLines(area, areas, { short = false, why = Infinity, chosen = null } = {}) {
  const lines = [`${area.area}${AREA_SEPARATOR}${area.question}`, `${WHY_LABEL} ${area.why.length > why ? sentencesWithin(area.why, why) : area.why}`];
  // Asked in session one person answers every area, so a technical one says what it is.
  if (area.addressee === 'technical') lines.push(TECHNICAL_NOTE);
  const depends = dependsLine(area, areas);
  if (depends) lines.push(depends);
  if (chosen !== null) lines.push(chosenLine(chosen));
  for (const alternative of area.alternatives) lines.push(short ? alternative.title : `${alternative.title}${DASH}${proCon(alternative)}`);
  return lines;
}

/**
 * The `rich` profile's question, `tail` its closing lines, within
 * `QUESTION_MAX`: whole when it fits; else each alternative by its title
 * alone, its pro and con left to its description; else *Why* to the
 * sentences that fit. The area, its question and `tail` are cut only where they
 * alone run past the limit (`heldToLimit`).
 */
function fittedAreaQuestion(area, areas, tail, chosen = null) {
  const join = lines => [...lines, ...tail].join('\n');
  const whole = join(questionLines(area, areas, { chosen }));
  if (whole.length <= QUESTION_MAX) return whole;
  const short = join(questionLines(area, areas, { short: true, chosen }));
  if (short.length <= QUESTION_MAX) return short;
  const room = Math.max(0, area.why.length - (short.length - QUESTION_MAX));
  return heldToLimit(join(questionLines(area, areas, { short: true, why: room, chosen })), tail.join('\n'));
}

/**
 * An area's header: its name's leading whole words that fit the chip, else
 * `Area <n>`, n its place in the areas file, and never one another area of
 * the file reads too (`distinctHeaders`), so the terminal and a driven set
 * label each area alike. The question opens with the name whole, so the chip
 * only labels it.
 */
function areaHeader(area, areas) {
  const at = areas.findIndex(each => each.id === area.id);
  const list = at === -1 ? [...areas, area] : areas.map((each, index) => (index === at ? area : each));
  return distinctHeaders(list.map(each => each.area), index => `Area ${index + 1}`)[at === -1 ? areas.length : at];
}

/**
 * The picker an area is asked with in the terminal, for the `rich` profile (a
 * picker with descriptions and no previews) or the plain one (labels only). Same field shape as
 * `gate-brief --json`: `{ok, picker, question, header, options, details,
 * more_details, question_id, errors, warnings}`. `more_details` is the
 * write-up, unclipped and with its markdown, in both profiles. With `added`,
 * the opt-in, the picker offers "Investigate first": in the plain profile as
 * an option with its own line in the question, before More details, and in
 * the `rich` one as the last option, always, in the slot More details has
 * without the opt-in. There the write-up is asked for by typing: the question
 * closes on `Type "details" for the full context.` and `details` is `typed`,
 * where it is `option` in every other form. The sketches come as `sketches`
 * and `gallery`, and close the write-up; no option names one, in either
 * profile. The `rich` question is held to `QUESTION_MAX`
 * (`fittedAreaQuestion`). `chosen`, the title of the direction a marking gate
 * recorded, adds the chosen-direction line to the question and the write-up;
 * null adds nothing.
 */
export function areaPicker(area, areas, profile = 'rich', added = null, chosen = null) {
  const recommended = recommendedOf(area);
  const more_details = areaDetails(area, areas, added, chosen);
  const lines = questionLines(area, areas, { chosen });
  const all = ordered(area);
  const isRecommended = alternative => alternative === recommended;
  let question;
  let header;
  let options;
  if (profile === 'plain') {
    if (added) lines.push(`${INVESTIGATE_FIRST_LABEL}${DASH}${INVESTIGATE_DESCRIPTION}`);
    if (recommended) lines.push(`${RECOMMENDED_LABEL} ${recommended.title}${DASH}${closed(area.recommendation.reason)}`);
    question = unmarked(lines.join('\n'));
    header = unmarked(area.area);
    options = all.map(alternative => ({
      id: alternative.id,
      label: unmarked(markedLabel(alternative.title, isRecommended(alternative))),
      recommended: isRecommended(alternative),
    }));
    if (added) options.push({ id: INVESTIGATE_FIRST_ID, label: INVESTIGATE_FIRST_LABEL, recommended: false });
    options.push({ id: MORE_DETAILS_ID, label: MORE_DETAILS_LABEL, recommended: false, details: true });
  } else {
    const shown = all.slice(0, RICH_CAP);
    const left = all.slice(RICH_CAP).map(alternative => alternative.title);
    const tail = [];
    if (left.length) tail.push(`${NOT_LISTED} ${left.join(', ')}${NOT_LISTED_END}`);
    // The tool lists four options, and the alternatives take three. The
    // fourth is More details, or "Investigate first" when the area offers it:
    // a choice needs a slot, and the write-up can be asked for by typing.
    if (added) tail.push(CONTEXT_TYPED);
    question = fittedAreaQuestion(area, areas, tail, chosen);
    header = areaHeader(area, areas);
    options = shown.map(alternative => ({
      id: alternative.id,
      label: markedLabel(alternative.title, isRecommended(alternative)),
      description: optionText(alternative, area, recommended),
      recommended: isRecommended(alternative),
    }));
    options.push(added
      ? {
        id: INVESTIGATE_FIRST_ID,
        label: INVESTIGATE_FIRST_LABEL,
        description: INVESTIGATE_DESCRIPTION,
        recommended: false,
      }
      : {
        id: MORE_DETAILS_ID,
        label: MORE_DETAILS_LABEL,
        description: MORE_DETAILS_DESCRIPTION,
        recommended: false,
        details: true,
      });
  }
  return {
    ok: true,
    picker: profile === 'plain' ? 'plain' : 'rich',
    question,
    header,
    options,
    details: profile !== 'plain' && added ? 'typed' : 'option',
    more_details,
    question_id: `${QUESTION_PREFIX}${area.id}`,
    ...sketchKeys(added),
    errors: [],
    warnings: [],
  };
}

/**
 * An area asked again with its write-up as the question, for the `rich`
 * profile: `{question, options, dropped}`. More details, or a typed
 * "details", asks for what the question did not show, and text written before
 * a question is not always drawn before it — so the write-up goes into the
 * question itself, as plain text, within `QUESTION_MAX`, then the first
 * asking's closing lines, the typed-details sentence dropped. `first` is that
 * first asking (`areaPicker`), and the re-ask never shows less than it did:
 * the area, its question and why, every alternative's line as the first
 * asking drew it, which opens its part, and the line naming those not listed
 * stay. When the write-up does not
 * fit, the sketches give way first, then each alternative's description and
 * then its pros and cons beyond the first asking's line, from the last
 * alternative; then the recommendation's line, whose reason the recommended
 * option's description carries; last *Why* is cut at a sentence. One line
 * (`restLine`) names `briefPath`, the file the caller writes the whole
 * write-up to, and what gave way; `dropped` lists it, empty when everything
 * fit. The options are the first asking's, More details left out.
 */
export function areaDetailsPicker(area, areas, first, added, briefPath, chosen = null) {
  const recommended = recommendedOf(area);
  const head = questionLines(area, areas, { chosen })
    .slice(0, 2 + (area.addressee === 'technical' ? 1 : 0) + (dependsLine(area, areas) ? 1 : 0) + (chosen !== null ? 1 : 0));
  const asked = new Set(first.question.split('\n'));
  // Each alternative from its fullest form down to the line the first asking drew for it.
  // Each opens on the line the first asking drew for it, then gains the rest.
  const steps = area.alternatives.map(alternative => {
    const withProCon = `${alternative.title}${DASH}${proCon(alternative)}`;
    const lead = asked.has(withProCon) ? withProCon : alternative.title;
    const listed = [`${PROS_LABEL} ${alternative.pros.join('; ')}`, `${CONS_LABEL} ${alternative.cons.join('; ')}`];
    return { name: unrecommended(alternative.title), forms: [[lead, alternative.description, ...listed], [lead, ...listed], [lead]], at: 0 };
  });
  const recommendation = recommended ? `${RECOMMENDED_LABEL} ${recommended.title}${DASH}${area.recommendation.reason}` : null;
  const sketches = sketchBlock(added);
  const tail = first.question.split('\n').filter(line => line.startsWith(NOT_LISTED)).map(line => line.replace(CONTEXT_TYPED, '').trimEnd());
  const options = first.options.filter(option => !option.details);
  const state = { sketches: sketches !== null, recommendation: recommendation !== null, why: Infinity };
  const named = () => [
    ...(sketches !== null && !state.sketches ? [SKETCHES_LABEL.replace(/:$/, '')] : []),
    ...steps.filter(step => step.at > 0).map(step => `${step.name} in full`),
    ...(recommendation !== null && !state.recommendation ? [RECOMMENDED_LABEL.replace(/:$/, '')] : []),
    ...(state.why < area.why.length ? [`the rest of ${WHY_LABEL.replace(/:$/, '')}`] : []),
  ];
  const textOf = () => {
    const lines = [...head];
    if (state.why < area.why.length) lines[1] = `${WHY_LABEL} ${sentencesWithin(area.why, state.why).replace(SENTENCE_CUT, '').trimEnd()}`;
    for (const step of steps) lines.push(...step.forms[step.at]);
    if (state.recommendation) lines.push(recommendation);
    if (state.sketches) lines.push(...sketches.split('\n'));
    const gave = named();
    if (gave.length) lines.push(restLine('write-up', briefPath, gave));
    return unmarked([...lines, ...tail].join('\n'));
  };
  const over = () => textOf().length > QUESTION_MAX;
  if (over()) state.sketches = false;
  for (const level of [1, 2]) {
    for (const step of [...steps].reverse()) {
      if (!over()) break;
      step.at = level;
    }
  }
  if (over()) state.recommendation = false;
  while (over() && state.why > 0) state.why = Math.max(0, Math.min(state.why, area.why.length) - (textOf().length - QUESTION_MAX));
  return { question: heldToLimit(textOf(), unmarked(tail.join('\n')), restLine('write-up', briefPath, ['everything else'])), options, dropped: named() };
}

/**
 * Where an area's re-ask names its whole write-up when it could not hold it:
 * `{file, shown}`, the file `briefs/<node>-<area id>.md` in the run's folder
 * and the same path from the project root, as the person opens it.
 */
export function areaBriefPath(runDir, node, areaId, projectRoot) {
  const file = path.join(runDir, 'briefs', `${node}-${areaId}.md`);
  return { file, shown: path.relative(projectRoot, file).split(path.sep).join('/') };
}

/**
 * The area's full write-up — what More details, or a typed "details", shows
 * and what a driven question carries as `details`. Markdown, blocks apart by a blank line, never
 * clipped: the area, its question, why and dependencies; each alternative in
 * rank order with its description, pros and cons; then the recommendation, and
 * last the area's sketches and gallery as a block of their own when `added`
 * holds any. `chosen` adds the chosen-direction line after the head's own.
 */
export function areaDetails(area, areas, added = null, chosen = null) {
  const recommended = recommendedOf(area);
  const head = [`**${area.area}**`, area.question, `${WHY_LABEL} ${area.why}`];
  const depends = dependsLine(area, areas);
  if (depends) head.push(depends);
  if (chosen !== null) head.push(chosenLine(chosen));
  const blocks = [head.join('\n')];
  for (const alternative of area.alternatives) {
    blocks.push([
      `**${unrecommended(alternative.title)}**${alternative === recommended ? RECOMMENDED_MARK : ''}\n${alternative.description}`,
      [PROS_LABEL, ...alternative.pros.map(item => `- ${item}`)].join('\n'),
      [CONS_LABEL, ...alternative.cons.map(item => `- ${item}`)].join('\n'),
    ].join('\n\n'));
  }
  if (recommended) blocks.push(`${RECOMMENDED_LABEL} ${recommended.title}${DASH}${area.recommendation.reason}`);
  const sketches = sketchBlock(added);
  if (sketches) blocks.push(sketches);
  return blocks.join('\n\n');
}

/**
 * The area as one entry of a driven question set: every alternative (no cap,
 * no More details), the recommended first and marked, with the descriptions
 * the `rich` profile shows. No `default` — the set check fills it from the
 * recommendation — and no `triage`, which the verb adds from the policy. With
 * `added`, the options end with "Investigate first", `sketches` and `gallery`
 * carry what was found, and `allow_other` is written out, since what to check,
 * or an approach not listed, comes back as the operator's own words. `why` is
 * the area's own either way. An area's `addressee` is carried as written: the
 * request keeps it only with the second reader's agreement (`addressed`). Its
 * `subject` is carried as written too, and needs no reader. `chosen` closes
 * `why` with the chosen-direction line and adds it to the write-up.
 */
export function areaEntry(area, areas, added = null, chosen = null) {
  const recommended = recommendedOf(area);
  const depends = dependsLine(area, areas);
  const why = [area.why, depends, chosen === null ? null : chosenLine(chosen)].filter(Boolean).join(' ');
  return {
    id: `${QUESTION_PREFIX}${area.id}`,
    header: areaHeader(area, areas),
    question: `${area.area}${AREA_SEPARATOR}${area.question}`,
    why,
    ...(added ? { allow_other: true } : {}),
    ...(has(area, 'addressee') ? { addressee: area.addressee } : {}),
    ...(has(area, 'subject') ? { subject: subjectOf(area.subject) } : {}),
    options: [
      ...ordered(area).map(alternative => ({
        id: alternative.id,
        label: alternative.title,
        description: optionText(alternative, area, recommended),
        ...(alternative === recommended ? { recommended: true } : {}),
      })),
      ...(added ? [{ id: INVESTIGATE_FIRST_ID, label: INVESTIGATE_FIRST_LABEL, description: INVESTIGATE_DESCRIPTION }] : []),
    ],
    ...sketchKeys(added),
    details: areaDetails(area, areas, added, chosen),
  };
}
