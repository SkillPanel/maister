/**
 * The run's display files: what a screen beside the session draws, written by
 * the engine so nothing that draws it has to work anything out.
 *
 * Why this module exists. A gate's context and a run's progress reached the
 * operator only through what the orchestrating model chose to write, and runs
 * showed it skipping both: the start banner sat in a collapsed tool result, a
 * checkpoint's context was written at some gates and not at others. An editor
 * extension can draw them where the model cannot leave them out — beside the
 * prompt, above the question — but only if it is handed them whole. One that
 * found the run by reading the model's shell commands, or counted phases for
 * itself, broke on the first command quoted differently and counted gates as
 * phases. So the engine writes small files, already composed, and a reader
 * draws them as they stand.
 *
 * The files:
 *
 * - `<run>/display/status.json`, from every state write: the workflow, the
 *   task, the phase by `phaseOf`'s rule, the next checkpoint by
 *   `checkpointOf`'s, the run's status, `line`, the status line composed —
 *   with the run's delegation mode after the phase while the executor's or
 *   the verifier's phase is under way — when the run started (the phase's
 *   own start is `phase.started`), the nodes — each one's title and
 *   status, and the ones this write changed — the artifact paths the nodes declare, relative to
 *   the run directory, and `parts`: the parts of the phase under way, when it
 *   has any — the implementation plan's task groups, or the reviews the
 *   verification phase dispatched — one state each and a line composed to
 *   name them.
 * - `<run>/display/banner.json`, from the freeze: the start banner's lines, the
 *   ones the freeze prints for the model, without the line addressed to it, and
 *   the same facts as fields, for a reader that draws a card of its own.
 * - `<run>/display/next.json`, from `gate-brief`: the checkpoint's panel, the
 *   question it belongs to and the glance fitted to the rows a panel above that
 *   question holds (`panelOf` in `checkpoint.mjs`) — or, for a question set a
 *   step asks, the step, its place among the phases, the first question's
 *   header and the count (`questionPanelOf`), its `kind` saying which. Every
 *   state write removes it: a write after a brief means its gate or its set
 *   was answered or sent back.
 * - `<run>/display/brief.json`, from every `node-brief` that prints: the node,
 *   its title, whether it is a gate, and the stamp of the print, moved on by
 *   every brief. A brief that starts no node writes no state, so this is the
 *   one proof a reader has that the call printed a brief.
 * - `<session folder>/.maister/display/sessions/<session id>.json`, from every state
 *   write and every accepted resume check: the run this session wrote or resumed
 *   last, so a run resumed in a new session draws before its next write. A reader
 *   knows its own session and nothing else, so this is how it finds the run. It is
 *   keyed by the session because the session is its caller: one fixed file for the
 *   project would be shared by two sessions running two workflows there, and each
 *   would draw the other's run. Without a session id — no host that sets one —
 *   none is written. Its one reader is Claude Code's hooks module
 *   (`display.mjs`), which the other hosts' builds do not ship; it is written
 *   on every host all the same, named by that host's own session id.
 * - `<session folder>/.maister/display/sessions/<session id>.conventions`, from
 *   `node-brief`, on Claude Code only: the node convention rows this session's
 *   briefs printed whole, so a later brief names them instead of printing them
 *   again. `resume-check` and the post-compaction hook remove it, so the next
 *   brief prints them whole again. The other hosts run no post-compaction
 *   hook, so nothing would clear it there: they keep none. Without one every brief prints the rows whole.
 * - `<session folder>/.maister/display/sessions/<session id>.sections`, from
 *   `resume-check`, on Claude Code only: the reference sections the engine
 *   printed whole for this session after a result — today one, the section a
 *   resume of a waiting gate reads — so a later check names the print in one
 *   line instead of printing the section again. Only the post-compaction hook
 *   removes it. A resume does not: the check that reads it is the resume, and
 *   a session resumed under its own id comes back with what it was printed.
 *   That line also names the call that prints the section, for a session whose
 *   context lost it with no compaction. The other hosts keep none, so every
 *   check there prints the section whole.
 *
 * The pointer and the two markers sit under the session folder by one rule
 * (`sessionFolder`): the nearest folder that holds a `.maister`, at or above
 * the one the session's engine calls run from, whatever checkout the run is in.
 * What reads them knows the session and not the run: the hooks module that
 * draws from the pointer, and the post-compaction hook that removes the
 * markers. A session started at a workspace root or outside a worktree drives
 * a run whose checkout is another folder, so a pointer kept there would never
 * be drawn, and a marker would outlive the compaction it is meant to end. Both
 * hooks take the same rule from the folder the session started in and from the
 * one it is in now; a change to it here is made in `hooks/display.mjs` and
 * `hooks/post-compact-reminder.mjs` too. With no `.maister` at or above the
 * session none of the three is kept, so nothing is created in a folder that is
 * not a project: nothing is drawn, and every brief and check prints whole.
 *
 * Every write here is a projection of something that already landed, so a
 * failure is a warning and never a refusal, on the dashboard's terms: the state
 * write or the brief stands, and the warning names the file. None of these
 * files is reported among a write's changed paths: they are for the screen,
 * and the model reading those paths has no use for them. Nor does any of them
 * show in the project's `git status`: each display directory carries a
 * `.gitignore` of its own that ignores everything in it.
 *
 * No stdio. Zero dependencies, `node:` builtins only, Node >= 20.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as canonical from '../../../../lib/canonical.mjs';
import { isPlainObject } from './state-read.mjs';
import { delegationOf, humanize, titleOf } from './display.mjs';
import { frozenIds } from './question-triage.mjs';
import { MAISTER_SESSION_ID, OWN_SESSION_VARIABLES } from './interface-shapes.mjs';
import { SHIPPED_HOST } from '../../../../lib/host.mjs';

/** The directory beside the state file that holds a run's display files. */
export const DISPLAY_DIR = 'display';

/** The four files of a run, by what they hold. */
export const STATUS = 'status.json';
export const BANNER = 'banner.json';
export const NEXT = 'next.json';
export const BRIEF = 'brief.json';

/** Where a session's run pointer and markers live, under the session's folder (`sessionFolder`). */
export const SESSIONS_DIR = path.join('.maister', 'display', 'sessions');

/** The shape a session id must have to name a file. */
export const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

/** `value` when it can name a file, else null. */
function sessionId(value) {
  return typeof value === 'string' && SESSION_ID.test(value) ? value : null;
}

/**
 * The asking session: the id a starter handed in `MAISTER_SESSION_ID` when it
 * set one, else the host's own (`hostOwnSession`); null when neither names one
 * that can name a file. A handed-in id that cannot name a file is no id, and
 * the host's own is then not tried. The pending marker of a driven gate and
 * the in-flight record of a runner's agents take it here. `host` is this
 * copy's stamp unless a caller names another.
 */
export function hostSession(env = process.env, host = SHIPPED_HOST) {
  const handed = env[MAISTER_SESSION_ID];
  if (typeof handed === 'string' && handed !== '') return sessionId(handed);
  return hostOwnSession(env, host);
}

/**
 * The session's own id, as its host names it: the variable of `host`, this
 * copy's stamp unless a caller names another, and no other host's, so Codex's
 * is never read under Claude Code or Copilot, nor Claude Code's under Codex,
 * whether it is set beside the host's own or alone. Null when that variable
 * names none that can name a file. The run pointer and the conventions marker
 * beside it take it here, because the display finds them by the host's own
 * session id; they never follow `MAISTER_SESSION_ID`. Each host's variable is
 * `OWN_SESSION_VARIABLES`'s: `CLAUDE_CODE_SESSION_ID` on Claude Code,
 * `COPILOT_AGENT_SESSION_ID` on Copilot CLI and `CODEX_SESSION_ID` on Codex.
 */
export function hostOwnSession(env = process.env, host = SHIPPED_HOST) {
  return sessionId(env[OWN_SESSION_VARIABLES[host]]);
}

/** The format every display file declares, for a reader to refuse one it does not know. */
const VERSION = 1;

/** A display directory's own `.gitignore`: everything in it, itself included. */
const IGNORE_ALL = '*\n';

/**
 * The two codes a display write can fail with — injected into the shared
 * publish path as the dashboard's are, and never leaving this module as
 * refusals: each becomes a warning.
 */
const CODES = { unwritable: 'display-unwritable', tempExists: 'display-temp-exists' };

/** The run statuses after which the status line names how the run ended rather than a phase. */
const ENDINGS = new Set(['completed', 'failed', 'stopped']);

/** How long the task may run in the status line before it is cut. */
const TASK_MAX = 60;

/** The node statuses of a phase under way. */
const ONGOING = new Set(['running', 'waiting', 'suspended']);

/** The states a part can be in. */
const PART_STATES = new Set(['done', 'running', 'reverted', 'skipped', 'to_run']);

/** The node statuses after which a gate is behind the run. */
const SETTLED = new Set(['completed', 'skipped']);

/**
 * The phase a run is in, by the one rule every display file uses: the frozen
 * nodes in frozen order, less its gates — a checkpoint is not a phase. `total`
 * counts those, and holds for the whole run: a node recorded skipped keeps its
 * place, and `skipped` lists the places of those, counted from one, so a
 * reader can draw it apart from one done or one still to come. The current
 * phase is the first under way; when none is — the run waits at a checkpoint,
 * or has just started or finished — it is the last one completed, or else the
 * first not skipped. `index` is its place, `title` its title; both are null
 * only for a run with no phase at all. `started` is when that phase's node
 * went running, while it is under way, else null: the run's own start is the
 * status file's `started`, and a clock beside a phase reads as the phase's.
 *
 * Never a pending node after a completed one: a guard may skip it, and only
 * the brief's walk knows, so naming it would name work that never runs.
 */
export function phaseOf(doc, titles) {
  const { phases, at, nodes } = currentPhase(doc);
  if (!phases.length) return { index: null, total: 0, title: null, skipped: [], started: null };
  const skipped = phases.flatMap((id, place) => (nodes[id].status === 'skipped' ? [place + 1] : []));
  const current = nodes[phases[at]];
  const started = ONGOING.has(current.status) && typeof current.started === 'string' ? current.started : null;
  return { index: at + 1, total: phases.length, title: titleOf(titles, phases[at]), skipped, started };
}

/** The phases `phaseOf` counts, and the place of the current one among them. */
function currentPhase(doc) {
  const nodes = nodesOf(doc);
  const phases = Object.keys(nodes).filter(id => nodes[id].kind !== 'gate');
  let at = phases.findIndex(id => ONGOING.has(nodes[id].status));
  if (at === -1) at = phases.findLastIndex(id => nodes[id].status === 'completed');
  if (at === -1) at = phases.findIndex(id => nodes[id].status !== 'skipped');
  if (at === -1) at = 0;
  return { phases, at, nodes };
}

/**
 * The checkpoint the run reaches next: the first frozen gate neither completed
 * nor skipped, `index` its place among all the frozen gates and `total` their
 * count — the numbering a gate's brief uses. Null once no gate is left. The
 * reserved closing checkpoint's status entry is no frozen gate: it is never
 * counted, and never the next checkpoint.
 */
export function checkpointOf(doc, titles) {
  const nodes = nodesOf(doc);
  const gates = frozenIds(nodes).filter(id => nodes[id].kind === 'gate');
  const at = gates.findIndex(id => !SETTLED.has(nodes[id].status));
  if (at === -1) return null;
  return { index: at + 1, total: gates.length, title: titleOf(titles, gates[at]) };
}

/**
 * Publish the run's display files after a state write: the status, the banner
 * when this write was the freeze, the session's pointer, and the removal of a
 * gate's panel the write has answered. `doc` is the committed state, parsed;
 * `banner` the freeze's banner (`{lines, ...fields}`) or null; `dashboard` the
 * run's link or null; `artifacts` the declared artifact paths, run-relative;
 * `progress` the implementation progress keyed by its node, as the dashboard
 * projects it; `verifier` the node that runs the reviews, or null.
 * Returns the warnings, `{file, code, message}` each.
 *
 * The files carry the write's display stamp (`displayStamp`), not the state's
 * one-second clock `now`: the status's `updated` is what tells a reader a call
 * moved the run, and two writes a second apart must never read as one.
 */
export function publishRun({ runDir, doc, now, titles, dashboard, artifacts = [], progress = {}, verifier = null, executor = null, banner = null, session = hostOwnSession() }) {
  const warnings = [];
  const dir = path.join(runDir, DISPLAY_DIR);
  const at = displayStamp(dir, now);
  attempt(warnings, `${DISPLAY_DIR}/${NEXT}`, () => remove(path.join(dir, NEXT)));
  const started = banner !== null ? at : startedOf(dir, doc);
  const before = previousNodes(dir);
  attempt(warnings, `${DISPLAY_DIR}/${STATUS}`, () => publish(dir, STATUS, statusOf({ runDir, doc, now: at, titles, dashboard, artifacts, progress, verifier, executor, started, before })));
  if (banner !== null) {
    const { lines, ...card } = banner;
    attempt(warnings, `${DISPLAY_DIR}/${BANNER}`, () => publish(dir, BANNER, { version: VERSION, frozen: at, lines, ...card }));
  }
  warnings.push(...publishPointer({ runDir, now: at, session }));
  return warnings;
}

/**
 * The stamp a write's display files carry: the clock to the millisecond, never
 * before the write's own clock `now`, and always after the `updated` of the
 * status file it replaces — or the `field` of the `file` named — so every
 * write moves it, however close two writes come. ISO 8601 with milliseconds, which every reader of the stamp parses and
 * compares as it did the one-second form.
 */
export function displayStamp(dir, now = null, { file = STATUS, field = 'updated' } = {}) {
  const floor = [Date.now(), Date.parse(now ?? '')].filter(Number.isFinite);
  const previous = Date.parse(readDisplay(path.join(dir, file))?.[field] ?? '');
  const at = Math.max(...floor, Number.isFinite(previous) ? previous + 1 : -Infinity);
  return new Date(at).toISOString();
}

/**
 * Point the session at the run it is driving, whatever checkout the run is in:
 * `root` is the session's folder, whose `.maister/` holds the pointer. Nothing
 * is written without one, or without a session id that can name a file.
 * Returns the warnings, as `publishRun` does.
 */
export function publishPointer({ runDir, now, root = sessionFolder(), session = hostOwnSession() }) {
  const warnings = [];
  if (root === null || typeof session !== 'string' || !SESSION_ID.test(session)) return warnings;
  const file = `${session}.json`;
  attempt(warnings, path.join(SESSIONS_DIR, file).split(path.sep).join('/'),
    () => publish(path.join(root, SESSIONS_DIR), file, { version: VERSION, run_dir: runDir, updated: now }, path.dirname(path.join(root, SESSIONS_DIR))));
  return warnings;
}

/** The suffix of a session's conventions marker, under the session's folder. */
export const CONVENTIONS_SHOWN = '.conventions';

/**
 * The folder a session's pointer and markers sit under: the nearest one that
 * holds a `.maister` directory, `from` itself or a folder above it; null when
 * none does. `from` is the folder the session's engine calls run from.
 */
export function sessionFolder(from = process.cwd()) {
  for (let dir = path.resolve(from); ; dir = path.dirname(dir)) {
    if (holdsMaister(dir)) return dir;
    if (path.dirname(dir) === dir) return null;
  }
}

/** Whether `dir` holds a `.maister` directory. */
function holdsMaister(dir) {
  try {
    return fs.statSync(path.join(dir, '.maister')).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Whether a marker is kept under `root`: on Claude Code, whose post-compaction
 * hook clears it, and only where the session has a folder to keep it in
 * (`sessionFolder`). `host` is this copy's stamp unless a caller names another.
 */
function keepsMarker(host, root) {
  return host === 'claude' && root !== null;
}

/**
 * The convention rows this session's briefs have printed whole since its last
 * resume or compaction, as a Set of their first cells; null on a host that
 * keeps no marker (`keepsMarker`) or without a session id that can name a
 * file, which means none counts as shown. A marker that cannot be read counts
 * as empty: the rows print whole again.
 */
export function conventionsShown({ root, host = SHIPPED_HOST, session = hostOwnSession(process.env, host) }) {
  if (!keepsMarker(host, root) || typeof session !== 'string' || !SESSION_ID.test(session)) return null;
  try {
    const doc = JSON.parse(fs.readFileSync(path.join(root, SESSIONS_DIR, `${session}${CONVENTIONS_SHOWN}`), 'utf8'));
    return new Set(Array.isArray(doc?.rows) ? doc.rows.filter(row => typeof row === 'string') : []);
  } catch {
    return new Set();
  }
}

/** Record `rows` as printed whole in this session; nothing on a host that keeps no marker. Returns the warnings, as `publishPointer` does. */
export function markConventionsShown({ root, rows, host = SHIPPED_HOST, session = hostOwnSession(process.env, host) }) {
  const warnings = [];
  if (!keepsMarker(host, root) || typeof session !== 'string' || !SESSION_ID.test(session)) return warnings;
  const file = `${session}${CONVENTIONS_SHOWN}`;
  attempt(warnings, path.join(SESSIONS_DIR, file).split(path.sep).join('/'),
    () => publish(path.join(root, SESSIONS_DIR), file, { version: VERSION, rows: [...rows] }, path.dirname(path.join(root, SESSIONS_DIR))));
  return warnings;
}

/** Forget what this session was shown, so its next brief prints every row whole; nothing on a host that keeps no marker. Returns the warnings. */
export function forgetConventionsShown({ root, host = SHIPPED_HOST, session = hostOwnSession(process.env, host) }) {
  const warnings = [];
  if (!keepsMarker(host, root) || typeof session !== 'string' || !SESSION_ID.test(session)) return warnings;
  const file = `${session}${CONVENTIONS_SHOWN}`;
  attempt(warnings, path.join(SESSIONS_DIR, file).split(path.sep).join('/'), () => remove(path.join(root, SESSIONS_DIR, file)));
  return warnings;
}

/** The suffix of the marker naming the sections a session was printed whole, under the session's folder. */
export const SECTIONS_SHOWN = '.sections';

/**
 * Whether this session was printed the section `at` whole since its last
 * compaction; null on a host that keeps no marker (`keepsMarker`) or without a
 * session id that can name a file, which means none counts as shown. A marker
 * that cannot be read counts as empty: the section prints whole again.
 */
export function sectionShown({ root, at, host = SHIPPED_HOST, session = hostOwnSession(process.env, host) }) {
  if (!keepsMarker(host, root) || typeof session !== 'string' || !SESSION_ID.test(session)) return null;
  return sectionsOf(root, session).includes(at);
}

/** Record the section `at` as printed whole in this session; nothing on a host that keeps no marker. Returns the warnings, as `publishPointer` does. */
export function markSectionShown({ root, at, host = SHIPPED_HOST, session = hostOwnSession(process.env, host) }) {
  const warnings = [];
  if (!keepsMarker(host, root) || typeof session !== 'string' || !SESSION_ID.test(session)) return warnings;
  const file = `${session}${SECTIONS_SHOWN}`;
  attempt(warnings, path.join(SESSIONS_DIR, file).split(path.sep).join('/'), () => {
    const sections = [...new Set([...sectionsOf(root, session), at])];
    publish(path.join(root, SESSIONS_DIR), file, { version: VERSION, sections }, path.dirname(path.join(root, SESSIONS_DIR)));
  });
  return warnings;
}

/** The sections a session's marker names; none when it is absent or cannot be read. */
function sectionsOf(root, session) {
  const doc = readDisplay(path.join(root, SESSIONS_DIR, `${session}${SECTIONS_SHOWN}`));
  return Array.isArray(doc?.sections) ? doc.sections.filter(each => typeof each === 'string') : [];
}

/**
 * Publish a brief's panel: `{node, header, question, glance, parts}`, a gate's
 * unless the panel names its own `kind`. Returns the warnings, as `publishRun`
 * does.
 */
export function publishNext({ runDir, panel }) {
  const warnings = [];
  attempt(warnings, `${DISPLAY_DIR}/${NEXT}`, () => publish(path.join(runDir, DISPLAY_DIR), NEXT, { version: VERSION, kind: 'gate', ...panel }));
  return warnings;
}

/**
 * Stamp a brief's print: `{node, title, kind}` with `printed`, a stamp after
 * the one it replaces, so two briefs of one node a millisecond apart still
 * differ. Returns the warnings, as `publishRun` does.
 */
export function publishBrief({ runDir, node, title, kind }) {
  const warnings = [];
  const dir = path.join(runDir, DISPLAY_DIR);
  attempt(warnings, `${DISPLAY_DIR}/${BRIEF}`, () => {
    const printed = displayStamp(dir, null, { file: BRIEF, field: 'printed' });
    publish(dir, BRIEF, { version: VERSION, node, title, kind, printed });
  });
  return warnings;
}

/** When `node`'s brief was printed, or null when the last brief printed was another node's or its stamp cannot be read. */
export function briefPrinted({ runDir, node }) {
  const brief = readDisplay(path.join(runDir, DISPLAY_DIR, BRIEF));
  return brief?.node === node && typeof brief.printed === 'string' ? brief.printed : null;
}

/**
 * The status file's document, its `line` composed for a status line to show as
 * it stands. Beside it: when the run started, the checkpoint it reaches next,
 * every frozen node's title and status, the nodes this write changed against
 * the status file it replaces (`saved`), whether a gate is under way now, the
 * declared artifact paths (`artifacts`) and the running phase's `parts`.
 */
function statusOf({ runDir, doc, now, titles, dashboard, artifacts, progress, verifier, executor, started, before }) {
  const workflow = isPlainObject(doc.workflow) ? doc.workflow : {};
  const task = isPlainObject(doc.task) ? doc.task : {};
  const name = typeof workflow.name === 'string' && workflow.name !== '' ? humanize(workflow.name) : 'Workflow';
  const title = typeof task.title === 'string' ? task.title.replace(/\s+/g, ' ').trim() : '';
  const status = typeof task.status === 'string' && task.status !== '' ? task.status : null;
  const phase = phaseOf(doc, titles);
  let where = status ?? 'not started';
  if (!ENDINGS.has(status) && phase.title) where = `phase ${phase.index}/${phase.total} · ${phase.title}`;
  const mode = !ENDINGS.has(status) && phase.title && delegating(doc, verifier, executor) ? delegationOf(doc) : null;
  const line = [name, where, ...(mode ? [mode] : []), ...(title ? [clip(title, TASK_MAX)] : [])].join(' · ');
  const nodes = {};
  for (const [id, entry] of Object.entries(nodesOf(doc))) {
    nodes[id] = { title: titleOf(titles, id), status: typeof entry.status === 'string' ? entry.status : 'pending' };
  }
  const saved = before === null ? [] : Object.entries(nodes)
    .filter(([id, node]) => before[id]?.status !== node.status)
    .map(([id, node]) => ({ node: id, title: node.title, status: node.status }));
  const gateOpen = Object.values(nodesOf(doc)).some(entry => entry.kind === 'gate' && ONGOING.has(entry.status));
  return {
    version: VERSION,
    workflow: name,
    task: title || null,
    phase,
    checkpoint: checkpointOf(doc, titles),
    status,
    line,
    run_dir: runDir,
    run_url: pathToFileURL(runDir).href,
    dashboard,
    started,
    nodes,
    saved,
    gate_open: gateOpen,
    artifacts,
    parts: partsOf(doc, progress, verifier),
    updated: now,
  };
}

/** Whether the current phase, by `phaseOf`'s rule, is the node that runs the reviews. */
function delegating(doc, verifier, executor) {
  const { phases, at, nodes } = currentPhase(doc);
  return phases[at] !== undefined && (phases[at] === reviewerOf(nodes, verifier) || phases[at] === executor);
}

/** The node that runs the reviews: the one the definition names, else a node called `verification`. */
function reviewerOf(nodes, verifier) {
  return verifier ?? (Object.hasOwn(nodes, 'verification') ? 'verification' : null);
}

/**
 * The parts of the phase under way, or null: the current phase by `phaseOf`'s
 * rule, while it runs, when it has parts to show — the implementation plan's
 * groups from `progress`, or the reviews the verifier recorded it dispatched
 * (`verification_context.reviews`). Each part carries one state, and `line`
 * names them, its counts adding up to the total.
 */
function partsOf(doc, progress, verifier) {
  const nodes = nodesOf(doc);
  const { phases, at } = currentPhase(doc);
  const node = phases[at];
  if (node === undefined || !ONGOING.has(nodes[node].status)) return null;
  const derived = isPlainObject(progress) && Object.hasOwn(progress, node) ? progress[node] : null;
  if (isPlainObject(derived) && Array.isArray(derived.groups) && derived.groups.length) return groupParts(node, derived);
  if (node === reviewerOf(nodes, verifier)) return reviewParts(node, doc.verification_context);
  return null;
}

/** The task groups as parts: `groups 3 of 7 done · 2 running in wave 2 · 2 to run`. */
function groupParts(node, derived) {
  const items = derived.groups.map(group => ({ state: PART_STATES.has(group?.state) ? group.state : 'to_run' }));
  const count = state => items.filter(item => item.state === state).length;
  const wave = Number.isInteger(derived.running_wave) ? derived.running_wave : null;
  const terms = [`groups ${count('done')} of ${items.length} done`];
  if (count('running')) terms.push(`${count('running')} running${wave === null ? '' : ` in wave ${wave}`}`);
  if (count('reverted')) terms.push(`${count('reverted')} reverted`);
  if (count('skipped')) terms.push(`${count('skipped')} skipped`);
  if (count('to_run')) terms.push(`${count('to_run')} to run`);
  return { node, kind: 'groups', wave, items, line: terms.join(' · ') };
}

/** The reviews as parts: `reviews 1 of 3 done · 2 running: code risk, simplicity`. */
function reviewParts(node, context) {
  const reviews = isPlainObject(context) && isPlainObject(context.reviews) ? context.reviews : {};
  const names = list => (Array.isArray(list) ? list.filter(name => typeof name === 'string' && name.trim() !== '').map(name => name.trim()) : []);
  const chosen = [...new Set(names(reviews.chosen))];
  if (!chosen.length) return null;
  const done = new Set(names(reviews.done));
  const items = chosen.map(name => ({ name, state: done.has(name) ? 'done' : 'running' }));
  const running = items.filter(item => item.state === 'running').map(item => item.name);
  const terms = [`reviews ${items.length - running.length} of ${items.length} done`];
  if (running.length) terms.push(`${running.length} running: ${running.join(', ')}`);
  return { node, kind: 'reviews', wave: null, items, line: terms.join(' · ') };
}

/** The frozen nodes, each a plain object. */
function nodesOf(doc) {
  const workflow = isPlainObject(doc.workflow) ? doc.workflow : {};
  const nodes = isPlainObject(workflow.nodes) ? workflow.nodes : {};
  return Object.fromEntries(Object.entries(nodes).map(([id, entry]) => [id, isPlainObject(entry) ? entry : {}]));
}

/**
 * When a run that is not freezing now started: the freeze stamp its banner file
 * holds, else the earliest node start the state records, else null.
 */
function startedOf(dir, doc) {
  const frozen = readDisplay(path.join(dir, BANNER))?.frozen;
  if (typeof frozen === 'string') return frozen;
  const stamps = Object.values(nodesOf(doc)).map(entry => entry.started).filter(stamp => typeof stamp === 'string').sort();
  return stamps[0] ?? null;
}

/** The node map of the status file this write replaces; null when there is none to compare with. */
function previousNodes(dir) {
  const nodes = readDisplay(path.join(dir, STATUS))?.nodes;
  return isPlainObject(nodes) ? nodes : null;
}

/** One of the run's own display files, parsed; null when it is missing or unreadable. */
function readDisplay(file) {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    return isPlainObject(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * One display file, `name` in `dir`, written whole through the shared publish
 * path under its own temp name. `home` — `dir` unless given — first gets a
 * `.gitignore` of its own that ignores everything, itself included: what a
 * display directory holds belongs to this machine and this session, so none of
 * it ever shows in the project's `git status`.
 */
function publish(dir, name, document, home = dir) {
  ignoreAll(home);
  const target = path.join(dir, name);
  canonical.commit({ target, text: `${JSON.stringify(document, null, 2)}\n`, tmp: `${target}.tmp`, codes: CODES });
}

/** `dir/.gitignore` holding `*`, written once and never over a file already there. */
export function ignoreAll(dir) {
  const file = path.join(dir, '.gitignore');
  if (fs.existsSync(file)) return;
  fs.mkdirSync(dir, { recursive: true });
  try {
    fs.writeFileSync(file, IGNORE_ALL, { flag: 'wx' });
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
  }
}

/** A display file removed; already absent is fine. */
function remove(target) {
  try {
    fs.rmSync(target, { force: true });
  } catch (err) {
    throw new canonical.Refusal(CODES.unwritable, `${target} could not be removed: ${err.message}`);
  }
}

/**
 * Run one display write, turning any failure into a warning for `file`. A
 * refusal's message opens with its code, which the warning carries as a field,
 * so the prefix is stripped rather than printed twice.
 */
function attempt(warnings, file, write) {
  try {
    write();
  } catch (err) {
    const code = err instanceof canonical.Refusal ? err.code : CODES.unwritable;
    const raw = err && err.message ? String(err.message) : String(err);
    const prefix = `${code}: `;
    warnings.push({ file, code, message: raw.startsWith(prefix) ? raw.slice(prefix.length) : raw });
  }
}

/** `text` cut at a word to at most `max` characters, an ellipsis marking the cut. */
function clip(text, max) {
  if (text.length <= max) return text;
  let cut = text.slice(0, Math.max(0, max - 1));
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  const word = cut.lastIndexOf(' ');
  return `${(word > max / 2 ? cut.slice(0, word) : cut).trimEnd()}…`;
}
