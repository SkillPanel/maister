/**
 * Whether a task directory is a run this engine resumes, and what it froze.
 *
 * A resume arrives by three routes — the work command, the run command and a
 * workflow's own command, each given a directory — and every one of them has to
 * answer the same question before anything runs: was this directory written by
 * the engine? A directory whose state carries a `workflow:` block holds a
 * frozen graph and resumes from it. One without the block was written by the
 * 2.x plugin, which kept state by hand: there is no graph to resume and no
 * second interpreter to hand it to, so it is refused, with the one message
 * that says where it can be finished. The message lives here, once, so every route prints the same words.
 *
 * The refusal cannot name the version that wrote the directory: 2.x state never
 * recorded one, so the directory is told apart by its shape alone. Every
 * workflow runs on this engine, so the rule has no exception by workflow: a
 * directory under any type folder that carries no `workflow:` block is a 2.x
 * one. No message here spells a command's namespaced name: this file ships to
 * every host unchanged, and each host names the plugin's commands its own way.
 * The install line it gives is the one for the host this copy ships in, told
 * apart by `SHIPPED_HOST`, which the build records in `lib/host.mjs`: the plugin
 * carries the same name on every host, and the Copilot CLI copy installs from
 * Copilot's shell commands rather than Claude Code's slash commands. No 2.x
 * build exists for Codex, so a Codex copy gives no install line: it names the
 * two hosts a 2.x task can still be resumed under. Nor does one exist for the
 * Antigravity CLI, whose copy says the same with that host's name.
 *
 * A run waiting on a gate is also told what is on disk for that gate, because a
 * session given no stamped line reports where the run stands and may have nothing
 * else to go on: its tools may not list `gates/`, and nothing else names the file
 * an answer sits in. Which answer file can be used is judged here, once, so no
 * prose re-derives it. A record left part-way through is named and never repaired.
 * With no state named, `findWaiting` finds the runs waiting under the project root.
 *
 * It never writes the state file. In a run it accepts that has not ended, with
 * HTML output on, it draws the run's pages again (`redraw`): the dashboard's
 * two files copied over the ones there when their bytes differ, every declared
 * page drawn, and the dashboard's data projected again when either wrote a
 * file or the data lists no pages; each only when its text changed, so a
 * second resume writes nothing. A run that has ended (completed, failed or
 * stopped) has nothing in it written, so a finished run nobody resumes stays
 * byte for byte. Its one other write is outside the run and only for a run it
 * accepts: the session's pointer (`display-files.mjs`), so a screen beside a
 * session that resumes a run draws it from here on. A pointer that cannot be
 * written, and a page or file the redraw could not write, is a warning.
 * Finding runs writes nothing at all, that pointer included.
 *
 * While a gate is pending the verb prints the section a resume of it reads
 * after the JSON. That section is most of the output, and a session that
 * answers several gates, or is given several lines at one, would hold a copy
 * per call. So on Claude Code the print is recorded under the session's
 * folder, the one its compaction hook clears, whatever checkout the run is in
 * (`resumeSectionShown`, `markResumeSectionShown`), and a later check
 * of the same session prints `resumeSectionPointer`'s one line in its place.
 * The record outlives a resume, unlike the conventions marker this check
 * removes: a session resumed under its own id is given back what it was
 * printed, and a cleared one has a new id. Only a compaction clears it. The
 * line names the call that prints the section, for a context that lost it
 * some other way. Zero dependencies, `node:` builtins only, Node >= 20.
 */

import fs from 'node:fs';
import path from 'node:path';
import { parse, isPlainObject } from './state-read.mjs';
import { BLOCK_KEY, TIMESTAMP, dashboardUrl, documentsOfRun, heldPicksFault, htmlOutput, legacyMirrorWarning, projectRootOf, projectRun, refreshViewer } from './state.mjs';
import { drawRunPages } from './pages.mjs';
import { stamp } from '../../../../lib/canonical.mjs';
import { SHIPPED_HOST } from '../../../../lib/host.mjs';
import { shellPath } from '../../../../lib/shell-path.mjs';
import { isSetAside, runFolders } from '../../../../lib/run-dirs.mjs';
import { forgetConventionsShown, markSectionShown, publishPointer, sectionShown, sessionFolder } from './display-files.mjs';
import { openRevision, openRevisions, unfoldedAnswer } from './revise.mjs';
import { dueNext, reread } from './gate-brief.mjs';
import { titleOf } from './display.mjs';
import { isTerminalDriver } from './driver.mjs';
import { frozenIds } from './question-triage.mjs';
import { correctLine, isChoicesAnswer, owedCorrections } from './open-choices.mjs';
import { fileURLToPath } from 'node:url';
import { correctLines, heldLine, openChoice } from './reopened.mjs';

/** The engine's entry script, which the step and section calls name by its absolute path. */
const ENGINE = fileURLToPath(new URL('../workflow.mjs', import.meta.url));

/** The statuses a node, or the run, has ended in. */
const ENDED = new Set(['completed', 'skipped', 'failed', 'stopped']);
export const RUN_ENDED = new Set(['completed', 'failed', 'stopped']);

/** The two sections a driven resume prints in one call. */
export const DRIVEN_SECTION_CALL = "reference --at='references/gates.md § Driver-suspended mode — the write order' "
  + "--at='references/gates.md § Driver-suspended mode — resume'";

/** The section a resume of a waiting gate reads, as `reference --at` takes it. */
export const RESUME_SECTION = 'references/gates.md § Driver-suspended mode — resume';

/** Whether this session was already printed the resuming section whole (`sectionShown`); false where no marker is kept. */
export function resumeSectionShown({ root = sessionFolder() } = {}) {
  return sectionShown({ root, at: RESUME_SECTION }) === true;
}

/** Record the resuming section as printed whole in this session. Returns the warnings, one line each. */
export function markResumeSectionShown({ root = sessionFolder() } = {}) {
  return markSectionShown({ root, at: RESUME_SECTION })
    .map(({ file, code, message }) => `${file} was not written (${code}: ${message}); the resume check is unaffected`);
}

/** The line that stands in for the resuming section once this session was printed it whole. */
export function resumeSectionPointer() {
  return 'resuming section: printed whole by an earlier resume-check of this session; follow it as printed there, '
    + `or when it is no longer in this context print it with node ${shellPath(ENGINE)} reference --at='references/gates.md § Driver-suspended mode — resume'`;
}

/**
 * What a resume briefs next, in the order the spec's table lists: `{step, step_title,
 * step_call, section_call}`, each null when nothing is named. Reads the state and the
 * definition only; a due node's guard is not read.
 */
function stepOf({ doc, dir, state, gate, revision }) {
  const none = { step: null, step_title: null, step_call: null };
  const task = isPlainObject(doc.task) ? doc.task : {};
  if (RUN_ENDED.has(task.status)) return { ...none, section_call: null };
  if (gate) return { ...none, section_call: null };
  const section_call = isTerminalDriver(doc) ? null : `node ${shellPath(ENGINE)} ${DRIVEN_SECTION_CALL}`;
  if (revision && revision.applied === false) return { ...none, section_call };
  const workflow = isPlainObject(doc.workflow) ? doc.workflow : {};
  const recorded = isPlainObject(workflow.nodes) ? workflow.nodes : {};
  const entry = id => (isPlainObject(recorded[id]) ? recorded[id] : {});
  const started = frozenIds(recorded).filter(id => {
    const status = entry(id).status ?? 'pending';
    return status !== 'pending' && !ENDED.has(status);
  });
  const subrun = started.find(id => entry(id).kind === 'workflow');
  const id = subrun ?? started[0] ?? dueNext({ doc, runDir: dir })?.id ?? null;
  if (id === null) return { ...none, section_call };
  const verb = subrun === id ? 'subrun-handoff' : 'node-brief';
  return {
    step: id,
    step_title: titleOf(reread(doc, workflow, dir).display.titles, id),
    step_call: `node ${shellPath(ENGINE)} ${verb} --state=${shellPath(path.resolve(state))} --node=${id}`,
    section_call,
  };
}

/** The hosts with no 2.x build, each by the name a message gives it. */
const NO_2X = { codex: 'Codex', agy: 'the Antigravity CLI', opencode: 'opencode' };

/** The 2.x line's install commands, per host; Codex, the Antigravity CLI and opencode have none, since no 2.x build exists for them. */
const INSTALL_2X = {
  claude: '`/plugin marketplace add SkillPanel/maister#release/2.x`, then `/plugin install maister@maister-plugins-2x` '
    + '(uninstall any other maister channel first, for example `/plugin uninstall maister@maister-plugins`). ',
  copilot: '`copilot plugin marketplace add SkillPanel/maister#release/2.x`, then '
    + '`copilot plugin install maister-copilot@maister-plugins-2x` (uninstall any other maister channel first, '
    + 'for example `copilot plugin uninstall maister@maister-plugins`). ',
};

/** The oldest Node.js major release the engine runs on. */
export const NODE_MAJOR = 20;

/** The marker a run that cannot start for want of Node.js ends on. */
export const NODE_UNAVAILABLE = 'RUN-FAILED: node-unavailable';

/**
 * Whether the Node.js running the engine is too old for it: null when it is
 * `NODE_MAJOR` or newer, else `{marker, message}` — the marker for stdout and
 * the message, with the 2.x line's install commands for this host, for stderr.
 * `locate` and `resume-check`, the first verbs a start and a resume run, print
 * it in place of their result and exit 1, before anything is read or written.
 * It is a marker and not a refusal: the run never began, so there is no code
 * for a driver to recover from, only an install to change.
 *
 * `version` is `process.versions.node` unless given, which is how a test fakes
 * an older one; no flag takes it. A version that cannot be read is let through:
 * the check only refuses a release it knows is too old. `host` is the host
 * this copy ships for unless a caller names another; on Codex, the
 * Antigravity CLI and opencode, which have no 2.x line to stay on, the
 * message names no install line.
 */
export function nodeUnavailable(version = process.versions.node, host = SHIPPED_HOST) {
  const major = Number.parseInt(String(version).replace(/^v/, ''), 10);
  if (!Number.isFinite(major) || major >= NODE_MAJOR) return null;
  const opening = `This workflow needs Node.js ${NODE_MAJOR} or newer, and this is Node.js ${String(version).replace(/^v/, '')}. `;
  if (Object.hasOwn(NO_2X, host)) {
    return {
      marker: NODE_UNAVAILABLE,
      message: `${opening}Nothing was written. There is no 2.x build of maister for ${NO_2X[host]} to stay on, so the fix is to `
        + `install Node.js ${NODE_MAJOR} or newer and run the command again.`,
    };
  }
  return {
    marker: NODE_UNAVAILABLE,
    message: [
      opening,
      `Nothing was written. Install Node.js ${NODE_MAJOR} or newer and run the command again; an install that cannot run it `,
      'stays on the 2.x line: ',
      (INSTALL_2X[host] ?? INSTALL_2X.claude).trimEnd(),
    ].join(''),
  };
}

/**
 * What an operator reads when a 2.x directory is offered for resume, with the
 * install line for `host`, the host this copy ships for unless a caller names
 * another. On Codex, the Antigravity CLI and opencode, which have no 2.x
 * build, it names the two hosts the task can still be resumed under, each
 * with its own 2.x line.
 */
export function writtenBy2x(host = SHIPPED_HOST) {
  const resume = Object.hasOwn(NO_2X, host)
    ? `There is no 2.x build of maister for ${NO_2X[host]}, so it cannot be finished here. To finish it, resume it on the 2.x line `
      + `under Claude Code or under Copilot CLI. Under Claude Code: ${INSTALL_2X.claude}Under Copilot CLI: ${INSTALL_2X.copilot}`
    : `To finish it, install the 2.x line and resume it there: ${INSTALL_2X[host] ?? INSTALL_2X.claude}`;
  return [
    'This task was started on the maister 2.x plugin — its `orchestrator-state.yml` has no `workflow:` block — ',
    'and maister 3.0 does not resume it. Nothing in the directory was changed, and its artifacts are still ',
    'readable in place. ',
    resume,
    'To start the work over on 3.0, run the command again without a task path; a development, research or product design run ',
    'started with `--context=<this task directory>` reads this task\'s files as background.',
  ].join('');
}

/**
 * Judge the run whose state file is `state`.
 *
 * Returns `{ok: true, workflow: {name, overlays, profile}, title, status, driver_kind,
 * task_path, root, dashboard, revision?, unfolded_answer?, gate?}` for a run the engine froze — `root`
 * the run's checkout, derived from where the state file is (`runRoot`) — `driver_kind`
 * the kind its driver records, or null — `revision` only while a gate's revise is open
 * (`openRevision`) — `unfolded_answer` only while a completed gate's summary holds
 * an answer no decision records (`unfoldedAnswer`) — `gate` only while a gate is pending (`waitingGate`) — `dashboard`
 * the `file://` link a resume shows the operator once, or null when the run has none —
 * or `{ok: false, code, message, next}` for one it does not resume; both carry `next`, one string saying what to do now.
 *
 * A run whose context block still carries the retired phase-summary mirror
 * resumes all the same; the result then carries `warnings`, the one
 * `legacy-mirror-ignored` line (`legacyMirrorWarning`), which the verb prints
 * on stderr and keeps out of the JSON. A session pointer that could not be
 * written is a line there too, and so is a conventions marker that could not
 * be removed: an accepted resume removes this session's, so the run's next
 * `node-brief` prints the node conventions whole.
 */
export function resumeCheck({ state }) {
  const dir = path.dirname(path.resolve(state));
  if (isSetAside(dir)) {
    return refuse('run-set-aside',
      `${dir} is a copy set aside beside a run — a folder named \`<run>.moved-<digits>\` is kept after the run moved, `
      + 'one named `<run>.failed-<digits>` after a rollback — not a run, so it is not resumed. Nothing was changed. '
      + 'Resume the run from its own directory, the same path without the suffix, on the machine that holds it.');
  }

  let raw;
  try {
    raw = fs.readFileSync(state, 'utf8');
  } catch (err) {
    return refuse('state-unreadable', `${state} cannot be read: ${err.message}`);
  }

  let doc;
  try {
    doc = parse(raw);
  } catch (err) {
    return refuse('state-unreadable', `${state} cannot be read as a state document: ${err.message}`);
  }

  const workflow = doc.workflow;
  if (!isPlainObject(workflow)) return refuse('written-by-2x', writtenBy2x());

  if (typeof workflow.name !== 'string' || workflow.name === '') {
    return refuse('state-unreadable', `${state} carries a workflow block with no name, so there is no workflow to resume`);
  }
  const foreign = foreignName(doc);
  if (foreign !== null) return refuse('state-unreadable', `${state} cannot be read as a state document: ${foreign}`);
  const task = isPlainObject(doc.task) ? doc.task : {};
  const revision = openRevision(doc);
  const unfolded = unfoldedAnswer(doc);
  const mirror = legacyMirrorWarning(doc);
  const root = runRoot(doc, dir);
  const gate = waitingGate(doc, dir);
  const warnings = [
    ...(mirror === null ? [] : [mirror]),
    ...publishPointer({ runDir: dir, now: stamp() })
      .map(({ file, code, message }) => `${file} was not written (${code}: ${message}); the resume check is unaffected`),
    // A resumed run's next brief prints the node conventions whole again.
    ...forgetConventionsShown({ root: sessionFolder() })
      .map(({ file, code, message }) => `${file} was not removed (${code}: ${message}); the resume check is unaffected`),
  ];
  const redrawn = RUN_ENDED.has(task.status) ? null : redraw({ state, doc, dir, warnings });
  const dashboard = dashboardUrl(doc, dir);
  // An older file may hold the option's words where its id goes. The run can still be carried on, so it
  // is not refused, but only an id is put into the document `next` has the session write.
  const answer = unfolded !== null && BLOCK_KEY.test(unfolded.option) ? unfolded.option : '<the id of the option it names>';
  // A revise of the gate whose answer sits unfolded is run once that answer is written flat.
  const reviseUnfolded = unfolded !== null && revision?.applied === false && revision.gate === unfolded.gate && revision.option === unfolded.option;
  const owed = RUN_ENDED.has(task.status) ? [] : correctionsOwed(doc, dir);
  const unrecorded = RUN_ENDED.has(task.status) ? [] : Object.keys(isPlainObject(doc.node_summaries) ? doc.node_summaries : {})
    .map(id => heldPicksFault(doc, id, dir)).filter(fault => fault !== null);
  const open = openChoice(doc);
  const next = [
    ...(open === null ? [] : [heldLine(doc, state), ...correctLines(doc, open)]),
    ...unrecorded.map(fault => `before anything else, ${fault}`),
    ...owed.map(each => each.line),
    ...(unfolded === null ? [] : [`the answer at ${unfolded.gate} is not recorded: write node_summaries.${unfolded.gate} flat through write-state — `
      + `{"answer": "${answer}", "answered_by": ..., "at": ..., "via": ...} from its answer block — `
      + (reviseUnfolded ? `then run gate-revise --node=${unfolded.gate} --option=${unfolded.option} with the note, ` : '')
      + 'before anything else']),
    ...(revision && revision.applied === false && !reviseUnfolded
      ? [`run gate-revise --node=${revision.gate} --option=${revision.option} with the note before anything else`] : []),
    ...(dashboard === null || dashboard === undefined ? [] : [`show Dashboard: ${dashboard} once; run no opener`]),
    ...(redrawn === null ? [] : [`show ${redrawn} once`]),
    gate ? 'a gate is pending: take the first line through references/gates.md § Driver-suspended mode — resume'
      : 'resume the ready set from the frozen graph; a node update goes under the patch\'s top-level nodes, never under workflow',
  ].join('; ');
  return {
    ok: true,
    workflow: {
      name: workflow.name,
      overlays: Array.isArray(workflow.overlays) ? workflow.overlays.map(String) : [],
      profile: workflow.profile ?? null,
    },
    title: typeof task.title === 'string' ? task.title : null,
    status: typeof task.status === 'string' ? task.status : null,
    driver_kind: driverKindOf(doc),
    task_path: dir,
    root,
    dashboard,
    ...(redrawn === null ? {} : { redrawn }),
    // Additive, and only while a gate's revise is open: a resume that finds it
    // not yet applied runs `gate-revise` before it walks the ready set.
    ...(revision ? { revision: { gate: revision.gate, option: revision.option, reruns: revision.reruns, revision: revision.revision, applied: revision.applied } } : {}),
    // Additive, and only while a gate's answer sits unfolded on its summary.
    ...(unfolded ? { unfolded_answer: unfolded } : {}),
    // Additive, and only while an answered choice is still called open by a finished document.
    ...(owed.length ? { choices_owed: owed.map(({ line: _line, ...each }) => each) } : {}),
    // Additive, and only while a choice opened again holds the run.
    ...(open === null ? {} : { choice_open: { node: open.node, stage: open.stage, choices: open.choices.map(({ choice, question }) => ({ choice, question })) } }),
    ...(gate ? { gate } : {}),
    ...stepOf({ doc, dir, state, gate, revision }),
    next,
    ...(warnings.length ? { warnings } : {}),
  };
}

/**
 * The answered choices a finished document still calls open: `[{node, choice, question,
 * answer, documents, line}]`, `node` the checkpoint or step holding the answer, `documents` the task-relative paths to correct and
 * `line` the `correct:` line that says how. Empty when none, or when the documents
 * or the definition cannot be read.
 */
function correctionsOwed(doc, dir) {
  try {
    return owedCorrections(doc, documentsOfRun(doc, dir)).map(each => {
      const documents = [...new Set(each.documents.map(found => found.path))];
      return { node: each.at, choice: each.choice, question: each.question, answer: each.answer, documents, line: correctLine(each, documents) };
    });
  } catch {
    return [];
  }
}

/**
 * A resumed run's pages drawn again, for a run that has not ended: the
 * dashboard's two files copied over the ones there when their bytes differ
 * (`refreshViewer`), every declared page drawn (`drawRunPages`), and the data
 * projected again (`projectRun`, which never writes the state file) when
 * either wrote a file or the data on disk lists no pages. Nothing runs with
 * HTML output off. Returns the one line a resume shows, or null when nothing
 * was written. Everything is caught: a failure is a warning, and the check's
 * answer stands.
 */
function redraw({ state, doc, dir, warnings }) {
  try {
    if (!htmlOutput(doc)) return null;
    const viewer = refreshViewer(dir);
    for (const { file, code, message } of viewer.warnings) warnings.push(`${file} was not copied (${code}: ${message}); the resume check is unaffected`);
    const drawn = drawRunPages({ doc, runDir: dir });
    let documents = 0;
    let explainers = 0;
    for (const page of drawn.pages) {
      if (page.status === 'drawn' && page.kind === 'explainer') explainers += 1;
      else if (page.status === 'drawn') documents += 1;
      else if (page.status === 'undrawn') warnings.push(`${page.page} was not drawn (${page.reason}); the resume check is unaffected`);
    }
    if (viewer.written.length || documents || explainers || !dataListsPages(dir)) {
      for (const { code, message } of projectRun({ state })) warnings.push(`dashboard-data.js was not written (${code}: ${message}); the resume check is unaffected`);
    }
    return redrawnLine({ documents, explainers, dashboard: viewer.written.length > 0 });
  } catch (err) {
    warnings.push(`the run's pages were not drawn again (${err && err.message ? err.message : String(err)}); the resume check is unaffected`);
    return null;
  }
}

/**
 * The line a resume shows once when it wrote a page or the dashboard's files;
 * null when it wrote none. Document pages and explainers are counted apart, so
 * the line says what it counted, and a count of none is left out.
 */
export function redrawnLine({ documents = 0, explainers = 0, dashboard = false }) {
  const parts = [
    documents ? (documents === 1 ? '1 document page' : `${documents} document pages`) : null,
    explainers ? (explainers === 1 ? '1 explainer' : `${explainers} explainers`) : null,
    dashboard ? 'the dashboard' : null,
  ].filter(Boolean);
  if (!parts.length) return null;
  return `Pages drawn again: ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]}`;
}

/**
 * What in a state document is no name the engine writes, in the words a refusal
 * ends with, or null. The step and option ids of a state go into the commands of
 * a run, some only once a later step prints them, so every one is judged here,
 * where each resume begins, by the rule the writer holds a key to (`BLOCK_KEY`),
 * which no character a shell reads gets past. The words give the place and not
 * the name itself, which may hold anything.
 */
function foreignName(doc) {
  const nodes = isPlainObject(doc.workflow?.nodes) ? doc.workflow.nodes : {};
  const entries = Object.values(nodes).filter(isPlainObject);
  const maps = key => entries.map(entry => entry[key]).filter(isPlainObject);
  const waiting = isPlainObject(doc.orchestrator?.gate_pending) ? doc.orchestrator.gate_pending.node : null;
  const found = [
    ['a step id under workflow.nodes', [...Object.keys(nodes), ...entries.flatMap(entry => entry.needs ?? []), ...maps('reruns').flatMap(Object.values)]],
    ['an option id under workflow.nodes', [...maps('reruns'), ...maps('sets')].flatMap(Object.keys)],
    ['a step id under node_summaries', Object.keys(isPlainObject(doc.node_summaries) ? doc.node_summaries : {})],
    ['the step id in orchestrator.gate_pending', typeof waiting === 'string' ? [waiting] : []],
    ['the option of a revise under node_summaries', openRevisions(doc).map(each => each.option)],
  ].find(([, names]) => names.some(name => !BLOCK_KEY.test(name)));
  return found === undefined ? null
    : `${found[0]} is not one the engine writes, which holds only letters, digits, dots, hyphens and underscores. The file was changed `
      + 'outside the engine, and that name would go into the commands a session runs. Nothing was changed. Check the file, and where it came from, before you use it';
}

/** Whether the dashboard's data on disk lists the run's pages; false when it cannot be read. */
function dataListsPages(dir) {
  try {
    const text = fs.readFileSync(path.join(dir, 'dashboard-data.js'), 'utf8');
    const data = JSON.parse(text.slice(text.indexOf('=') + 1).trim().replace(/;\s*$/, ''));
    return isPlainObject(data) && Array.isArray(data.pages);
  } catch {
    return false;
  }
}

/**
 * The runs under the project root `root` waiting on a gate, for a session that
 * was told no run. Always `{ok: true, root, waiting, unreadable?}`: none, one and
 * several are each an answer, not a refusal. Each entry of `waiting` carries the
 * whole `gate`, so one run found needs no second call. A state with no `workflow:`
 * block is no run of this engine and is left unparsed; one that cannot be read may
 * be waiting, so it is named under `unreadable` rather than taken as not waiting,
 * and so is a waiting one holding a name no engine wrote (`foreignName`): one run
 * found is taken up without a second call.
 *
 * Writes nothing: no pointer, because no run was chosen.
 */
export function findWaiting({ root }) {
  const waiting = [];
  const unreadable = [];
  for (const dir of runFolders(root)) {
    const state = path.join(dir, 'orchestrator-state.yml');
    try {
      const raw = fs.readFileSync(state, 'utf8');
      if (!/^workflow:/m.test(raw)) continue;
      const doc = parse(raw);
      const gate = waitingGate(doc, dir);
      if (!gate) continue;
      const foreign = foreignName(doc);
      if (foreign !== null) throw new Error(foreign);
      const task = isPlainObject(doc.task) ? doc.task : {};
      waiting.push({
        task_path: dir,
        state,
        title: typeof task.title === 'string' ? task.title : null,
        status: typeof task.status === 'string' ? task.status : null,
        driver_kind: driverKindOf(doc),
        gate,
      });
    } catch (err) {
      if (err.code !== 'ENOENT') unreadable.push({ task_path: dir, message: `${state} cannot be read: ${err.message}` });
    }
  }
  return { ok: true, root: path.resolve(root), waiting, ...(unreadable.length ? { unreadable } : {}) };
}

/** The kind of driver a run records, or null. */
function driverKindOf(doc) {
  const driver = isPlainObject(doc.orchestrator) ? doc.orchestrator.driver : null;
  return isPlainObject(driver) && typeof driver.kind === 'string' && driver.kind !== '' ? driver.kind : null;
}

/**
 * What is on disk for the gate a run waits on, or null when it waits on none:
 * `{node, request, asked_at, answer_state, answer_files, part_recorded?}`. `answer_state` is the verdict a
 * session chooses its words from: `none` with no answer file, `one` or `several`
 * by how many are usable, `unusable` with files of which none is. Files stay on
 * disk after a revise asks the gate again, so a usable file beside an earlier
 * round's still reads `one`.
 *
 * `part_recorded` is there only when a fold stopped before its last write: the
 * marker is cleared last, so a marker still set beside an answer block in the
 * request or a completed node is a record part-way through, and the verdict alone
 * would read as a clean wait. It lists what is already written.
 */
function waitingGate(doc, dir) {
  const pending = isPlainObject(doc.orchestrator) ? doc.orchestrator.gate_pending : null;
  if (!isPlainObject(pending) || typeof pending.node !== 'string') return null;
  const { node } = pending;
  const gates = path.join(dir, 'gates');
  const request = `${node}.request.yml`;
  const held = readRequest(path.join(gates, request));
  const askedAt = askedAtOf(held);
  const files = answerFileNames(gates, node).map(file => judgeAnswerFile(gates, file, askedAt));
  const usable = files.filter(each => each.usable).length;
  const written = partRecorded(doc, node, held);
  return {
    node,
    request: `gates/${request}`,
    asked_at: askedAt,
    answer_state: files.length === 0 ? 'none' : usable === 0 ? 'unusable' : usable === 1 ? 'one' : 'several',
    answer_files: files,
    ...(written.length ? { part_recorded: written } : {}),
  };
}

/** The parsed request, or null when it cannot be read. */
export function readRequest(file) {
  try {
    return parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** The request's `asked_at`, or null when the request cannot be read or holds no valid one. */
function askedAtOf(request) {
  const askedAt = request?.asked_at;
  return typeof askedAt === 'string' && TIMESTAMP.test(askedAt) ? askedAt : null;
}

/** What a fold has already written for a gate whose marker is still set. */
function partRecorded(doc, node, request) {
  const entry = isPlainObject(doc.workflow?.nodes) ? doc.workflow.nodes[node] : null;
  return [
    ...(request?.answer !== null && request?.answer !== undefined ? ['answer-block'] : []),
    ...(isPlainObject(entry) && entry.status === 'completed' ? ['node-completed'] : []),
  ];
}

/** The names of the answer files beside a node's request, `<node>.answer.<actor>.yml`, sorted. */
function answerFileNames(gates, node) {
  try {
    return fs.readdirSync(gates).filter(name => name.startsWith(`${node}.answer.`) && name.endsWith('.yml')).sort();
  } catch {
    return [];
  }
}

/** One answer file as a session is told it: its name and path, what it holds, whether it can be used. */
function judgeAnswerFile(gates, file, askedAt) {
  const named = { file, path: path.join(gates, file) };
  let doc;
  try {
    doc = parse(fs.readFileSync(named.path, 'utf8'));
  } catch {
    return { ...named, usable: false, reason: 'it cannot be read' };
  }
  const answer = isPlainObject(doc) && isPlainObject(doc.answer) ? doc.answer : null;
  if (answer === null) return { ...named, usable: false, reason: 'it holds no answer' };
  // An answer to open choices says what it answers beside the word `choices`.
  const held = Object.fromEntries(['option', 'answers', ...(isChoicesAnswer(answer) ? ['picks', 'ask_first'] : []), 'answered_by', 'at']
    .filter(key => answer[key] !== undefined && answer[key] !== null)
    .map(key => [key, answer[key]]));
  const reason = whyUnusable(answer, askedAt);
  return reason === null ? { ...named, usable: true, ...held } : { ...named, usable: false, reason, ...held };
}

/**
 * Why an answer block cannot be used, in words a person can be shown; null when it
 * can. A valid `at` not earlier than the request's `asked_at` is what ties an
 * answer to the question now being asked, and nothing else can supply it.
 */
function whyUnusable(answer, askedAt) {
  if (typeof answer.answered_by !== 'string' || answer.answered_by === '') return 'it does not say who answered';
  if (typeof answer.at !== 'string' || !TIMESTAMP.test(answer.at)) return 'it does not say when it was answered, as a UTC time';
  const chosen = (typeof answer.option === 'string' && answer.option !== '')
    || (isPlainObject(answer.answers) && Object.keys(answer.answers).length > 0);
  if (!chosen) return 'it holds no choice';
  if (askedAt === null) return 'the question it answers cannot be read';
  return answer.at < askedAt ? 'it is earlier than the question now being asked' : null;
}

/**
 * The run's checkout, from where its state file is and from nothing else:
 * `orchestrator.driver.cwd` names the directory the run was started in, which a
 * run moved to another machine no longer has. The root is the one the freeze
 * took (`projectRootOf`): the folder holding the `.maister/` the run sits in,
 * whichever run folder that is, with the run's parent link for a child placed
 * outside any. The umbrella's run listing reports the same root through the facade.
 */
export function runRoot(doc, dir) {
  const parent = isPlainObject(doc.orchestrator) ? doc.orchestrator.parent : null;
  return projectRootOf(dir, isPlainObject(parent) ? parent : null);
}

function refuse(code, message) {
  return { ok: false, code, message, next: 'relay the message verbatim and stop; write nothing, create no task directory, print no marker' };
}
