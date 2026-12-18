/**
 * The `area-brief` verb: one decision area of a brainstorm, rendered for the
 * convergence node that asks it.
 *
 * Why this module exists. A convergence node used to compose each decision
 * area's question from the brainstorm's markdown, so what the terminal asked
 * and what a cockpit was sent were two model-written texts. The brainstorm now
 * writes its areas as data, and this verb finds that file for the asking node,
 * checks it, and prints what `decision-areas.mjs` renders from it. It is a
 * module of its own so that the gate brief, whose output is pinned, gains no
 * more than the one export it shares (`reread`).
 *
 * The contract. `--state` and `--node` name the run and the convergence node
 * that is asking, and the flags pick one form:
 *
 *     picker     --area=<id> --json [--picker=rich|plain]   the in-session
 *                picker as JSON, the field shape of `gate-brief --json`, its
 *                answer recorded as `convergence-decisions-<area id>`
 *     re-ask     --area=<id> --json --picker=rich --details   the picker
 *                asked again with the write-up as its question, within the
 *                question limit, never showing less than the first asking
 *                (`areaDetailsPicker`); when it could not hold the whole
 *                write-up, `brief` names the file the entry point writes it to
 *     write-up   --area=<id>        the area's full write-up as markdown, the
 *                text the picker's More details shows
 *     set        --patch-file=<run>/.state-patch.json, --area repeated or not:
 *                every area as a driven question set, written to the patch file.
 *                After a change was answered in the node's last round the file
 *                also carries `reopened`: the named areas already answered in
 *                this attempt, none without `--area` (no new flag)
 *     check      --check alone: whether the file is usable — valid and stamped
 *                from the markdown as it stands — reported as
 *                `{ok, file, source, areas}` with the area ids in order, or
 *                the fallback warning. `--node` may also be the brainstorm
 *                node itself, running, which then checks its own declared
 *                file: the check a brainstorm, first run or corrected, makes
 *                before it completes, so a markdown corrected without its
 *                areas file is caught where both are written. A brainstorm
 *                whose areas a marking gate asks also needs a direction area:
 *                a file without one is the fallback
 *                `decision-areas-no-direction-area:<path>`
 *
 * Only the set form classes an area: each entry carries the `triage` the
 * policy on disk gives the declared question id `convergence-decisions`, when
 * the run's recorded policy hash is that policy's own. A policy that changed
 * since the freeze classes nothing and warns `policy-hash-mismatch:<node>`
 * once; a refused one relays `policy-refused`. The class never comes from the
 * file.
 *
 * The file is found through the asking node's `with: decision_areas` in the
 * frozen definition, re-read and re-resolved as the gate brief does — the
 * re-read graph is used even when the definition drifted. The value must be
 * exactly `${<producer>.artifacts.decision_areas}`, the producer one of the
 * node's needs and `completed` in state; the path is the producer's declared
 * artifact under the run directory. Nothing is interpolated, so a producer
 * that was skipped is never read. The file's `source.path` must be one of the
 * producer's other declared artifacts — its markdown — or the file reads as
 * stale with the detail `source-not-declared`.
 *
 * Checks run in one order: the state, the node, the file, then the area ids.
 * A file that cannot be used is a fallback, never a refusal: one warning,
 * `decision-areas-<missing|unreadable|invalid|stale>:<path>[:<detail>]`, exit
 * 0, and nothing to paste — `{ok: true, fallback: true}` under `--json`,
 * nothing on stdout otherwise — so the node composes the area itself. Every
 * miss before a path is known reads `decision-areas-missing:not-declared`; a
 * producer not completed reads `decision-areas-missing:<path>:producer-not-completed`.
 * The set form adds one more: a patch file it cannot write warns
 * `decision-areas-unwritable:<task-relative patch path>:<error code>` and
 * leaves no temp behind, with the same exit 0 and nothing on stdout.
 *
 * The sketches opt-in. When the asking node's `with:` names `sketches`, every
 * form offers "Investigate first" as a choice, and a `visual` area's forms
 * carry the page of each alternative found in that folder and the latest
 * version's gallery — as data (`sketches`, `gallery`) and at the write-up's
 * end, never in the question's text or its why. Without
 * the key no form changes by a byte. The folder is read here; the renderers
 * are only handed what was found. Two warnings go with it, neither of them a
 * fallback —
 * the question is still rendered from the file, and the node relays the warning
 * in its summary:
 *
 *     area-sketches-invalid:<value>            the value is not a literal,
 *                                              task-relative path: no `${`, not
 *                                              absolute, no `..`, `/`-separated.
 *                                              No sketch follows; "Investigate
 *                                              first" is still offered
 *     area-sketches-missing:<folder>:<area id> a visual area has no page for any
 *                                              alternative, the folder absent
 *                                              included: it names no sketch,
 *                                              which is expected when nothing was
 *                                              drawn
 *
 * The refusals, none of them fixed by a state write; each says nothing was
 * written. The invocation is wrong: `area-brief-unknown-node` (no node of the
 * run, or a gate) and `area-brief-not-running` (only a running node asks). The
 * run is not where the caller thinks: `area-brief-state-unreadable`. The area
 * is not in the file: `area-brief-unknown-area`, judged only after the file
 * passed, whose message lists the file's ids in order.
 *
 * The direction area. A file whose first area carries `directions: true`
 * holds the directions a marking gate asks, never a rule card: every form
 * here lists, asks and checks the other areas only, and `--area` naming it is
 * refused as unknown. When one of the asking node's needs is a gate with a
 * marking continue and its answer carries a mark (`markOf`), every rule card's
 * question and write-up gain the line `Chosen direction: <title>`, the title
 * the areas file gives the marked direction.
 *
 * Reads only: no state write and no `display/next.json` — the set form's patch
 * file is its one write, and the re-ask's brief file, which the entry point
 * writes, the other. Pure apart from those reads; returns `{ok, …, errors,
 * warnings}` and leaves printing to `workflow.mjs`. `node:` builtins and engine
 * libs only, Node >= 20.
 */

import fs from 'node:fs';
import path from 'node:path';

import { Refusal, openTemp } from '../../../../lib/canonical.mjs';
import { parse, isPlainObject } from './state-read.mjs';
import { answeredIds, changedLastRound, reread } from './gate-brief.mjs';
import { roundsAsked } from './question-set.mjs';
import { CODEX_DETAILS, FORM_PROPERTY, agyQuestion, codexQuestion, formOf as pickerForm, ompFieldset, opencodeQuestion, unrecommended } from './checkpoint.mjs';
import { SHIPPED_HOST } from '../../../../lib/host.mjs';
import {
  INVESTIGATE_FIRST_ID, QUESTION_PREFIX, WARNING, areaBriefPath, areaDetailsPicker, areasProducer, areaDetails, areaEntry, areaPicker, directionAreaOf, loadAreas, relativePath, ruleAreas, sketchFolder,
} from './decision-areas.mjs';
import { NO_DIRECTION_AREA, directionTitle, markOf, markingNeedOf } from './directions.mjs';
import { loadPolicy, triageFor } from './policy.mjs';
import { areasNeedOf, markingContinueOf } from './graph.mjs';
import { attemptOf, policyWorkflowOf, projectRootOf } from './state.mjs';

/** The question id both convergence nodes declare; each area's own id is it plus `-<area id>`. */
const DECLARED_ID = QUESTION_PREFIX.replace(/-$/, '');

/**
 * The names `openTemp` refuses under. Only `tempExists` is ever raised — a
 * live writer's temp — and it is reported as the warning's `EEXIST`, never
 * as a refusal of this verb.
 */
const TEMP_CODES = { unwritable: 'decision-areas-unwritable', tempExists: 'decision-areas-unwritable' };

/** Every miss before a path is known. */
const NOT_DECLARED = `${WARNING.missing}:not-declared`;

/**
 * The question tool's call for an area, for `area-brief --ask`: the verb loads
 * this module alone. It carries the choice and nothing else: what to check is
 * asked after it, only when "Investigate first" is chosen (`checkOf`), since a
 * second field is one every other answer has to pass over empty.
 */
export function formOf(picker) {
  if (SHIPPED_HOST === 'codex') return codexAreaForm(picker).call;
  if (SHIPPED_HOST === 'agy') return agyAreaForm(picker).call;
  if (SHIPPED_HOST === 'opencode') return opencodeAreaForm(picker).call;
  if (SHIPPED_HOST === 'omp') return ompAreaForm(picker).call;
  return pickerForm(picker);
}

/** What to check, asked as typed text once "Investigate first" is chosen; null when the area does not offer it. */
export function checkOf(picker) {
  return picker.options.some(option => option.id === INVESTIGATE_FIRST_ID)
    ? `What should be checked first, in the code and the docs, for ${picker.header}?` : null;
}

/**
 * An area as Codex's question tool takes it, `{call, labels, check}`: one
 * question, `decision`, carrying only the choice. Its three slots hold the
 * alternatives in order, the recommended first, and "Investigate first" in the
 * last when the area offers it — so two alternatives then — and the question
 * names the rest, to be taken through None of the above's note, and ends with
 * how to ask for the write-up. There is no text field for what to check:
 * `check` is the question asked as typed text when "Investigate first" is
 * chosen, null when the area does not offer it. Each option's description is
 * the one the `rich` profile gives it, where `areaBrief` added it.
 */
export function codexAreaForm(picker) {
  const own = picker.options.filter(option => !option.details);
  const investigate = own.find(option => option.id === INVESTIGATE_FIRST_ID) ?? null;
  const option = each => ({ id: each.id, label: unrecommended(each.label), description: each.description ?? '', recommended: each.recommended === true });
  const asked = codexQuestion({
    id: FORM_PROPERTY,
    header: picker.header,
    question: picker.question,
    options: own.filter(each => each !== investigate).map(option),
    last: investigate ? option(investigate) : null,
    lines: [CODEX_DETAILS.context],
  });
  const check = checkOf(picker);
  return { call: { questions: [asked.question] }, labels: { [FORM_PROPERTY]: asked.labels }, check };
}

/**
 * An area as the Antigravity CLI's question tool takes it, `{call, labels,
 * check}`: one single-select question, `decision`, carrying only the choice.
 * Every alternative is listed, the recommended first, then "Investigate
 * first" when the area offers it, then More details, never an answer; each
 * description is in the question's text. `check` is what to look at, asked as
 * typed text when "Investigate first" is chosen, null when the area does not
 * offer it. Each description is the one the `rich` profile gives it, where
 * `areaBrief` added it.
 */
export function agyAreaForm(picker) {
  const own = picker.options.filter(option => !option.details);
  const investigate = own.find(option => option.id === INVESTIGATE_FIRST_ID) ?? null;
  const option = each => ({ id: each.id, label: unrecommended(each.label), description: each.description ?? '', recommended: each.recommended === true });
  const asked = agyQuestion({
    id: FORM_PROPERTY,
    question: picker.question,
    options: own.filter(each => each !== investigate).map(option),
    last: investigate ? option(investigate) : null,
    unmapped: picker.options.filter(each => each.details).map(each => each.label),
  });
  const check = checkOf(picker);
  return { call: { questions: [asked.question] }, labels: { A1: asked.labels }, check };
}

/**
 * An area as opencode's question tool takes it, `{call, labels, check}`: one
 * question carrying only the choice, every option of the plain profile listed
 * — the alternatives, the recommended first, "Investigate first" when the area
 * offers it, and More details — since the tool limits no count. Its label map
 * is an array of one entry, `decision`. There is no text field for what to
 * check: `check` is the question asked as typed text when "Investigate first"
 * is chosen, null when the area does not offer it. Each option's description
 * is the one `areaBrief` carried over.
 */
export function opencodeAreaForm(picker) {
  const asked = opencodeQuestion({
    header: picker.header,
    question: picker.question,
    options: picker.options.map(each => ({ id: each.id, label: unrecommended(each.label), description: each.description ?? '', recommended: each.recommended === true })),
  });
  const check = checkOf(picker);
  return { call: { questions: [asked.question] }, labels: [{ id: FORM_PROPERTY, labels: asked.labels }], check };
}

/**
 * An area as omp's ask tool takes it, `{call, check}`: one form, one fieldset,
 * the choice alone, every option of the plain profile listed — each its id as
 * the radio's value, the recommended one marked in its label — since the tool limits no
 * count. No label map goes beside it: the answer is the id. There is no text
 * field for what to check: `check` is the question asked as typed text when
 * "Investigate first" is chosen, null when the area does not offer it. Each
 * option's description is the one `areaBrief` carried over.
 */
export function ompAreaForm(picker) {
  const fieldset = ompFieldset({
    id: FORM_PROPERTY,
    question: picker.question,
    header: picker.header,
    rows: picker.options.map(each => ({ id: each.id, label: unrecommended(each.label), description: each.description ?? '', recommended: each.recommended === true })),
  });
  const check = checkOf(picker);
  return { call: { html: `<form>${fieldset}</form>` }, check };
}

/**
 * One area of the run's decision areas in the form asked for: `form` is
 * `picker`, `write-up`, `set` or `check` (no area: the file's usability); `areas` the `--area` ids (exactly one for the
 * first two forms, which the entry point checks); `picker` the profile.
 */
export function areaBrief({ state, node, areas: ids = [], form, picker = 'rich', patchFile = null, details = false }) {
  let doc;
  try {
    doc = parse(fs.readFileSync(state, 'utf8'));
  } catch (err) {
    return refuse('area-brief-state-unreadable',
      `${state} cannot be read as a state document: ${err.message}. Nothing was written. Point --state at the run's orchestrator-state.yml`);
  }
  const workflow = isPlainObject(doc.workflow) ? doc.workflow : {};
  const recorded = isPlainObject(workflow.nodes) ? workflow.nodes : {};
  const entry = Object.hasOwn(recorded, node) && isPlainObject(recorded[node]) ? recorded[node] : null;
  if (entry === null || entry.kind === 'gate') {
    return refuse('area-brief-unknown-node',
      entry === null
        ? `--node=${node} names no node of this run (workflow.nodes has no "${node}"). Nothing was written. Name the convergence node that is asking`
        : `--node=${node} is a gate, and a gate is asked from its own brief. Nothing was written. Name the convergence node that is asking`);
  }
  if ((entry.status ?? 'pending') !== 'running') {
    return refuse('area-brief-not-running',
      `--node=${node} is ${JSON.stringify(entry.status ?? 'pending')}, and only a running node asks. Nothing was written. `
      + 'Name the node that is asking, or start it first');
  }

  const runDir = path.dirname(path.resolve(state));
  const located = locate(doc, workflow, recorded, node, runDir, { own: form === 'check' });
  if (located.warning) return fallback(located.warning);
  const loaded = loadAreas({ file: located.file, taskDir: runDir, sources: located.sources });
  if (loaded.warning) return fallback(loaded.warning);

  const all = ruleAreas(loaded.areas);
  const mark = located.marking === null ? null : markOf({ doc, gate: located.marking });
  const chosen = mark === null ? null : directionTitle(loaded.areas, mark.direction);
  if (form === 'check') {
    if (located.directed && directionAreaOf(loaded.areas) === null) return fallback(`${NO_DIRECTION_AREA}:${located.relative}`);
    return { ok: true, file: located.relative, source: loaded.source, areas: all.map(area => area.id), errors: [], warnings: [] };
  }
  const known = new Set(all.map(area => area.id));
  const unknown = ids.filter(id => !known.has(id));
  if (unknown.length) {
    return refuse('area-brief-unknown-area',
      `--area=${unknown.join(', ')} names no area of ${located.relative}, whose areas are, in order: ${all.map(area => area.id).join(', ')}. `
      + 'Nothing was written. Take the area ids from that file');
  }

  const asked = form === 'set'
    ? (ids.length ? all.filter(area => ids.includes(area.id)) : all)
    : all.filter(area => area.id === ids[0]);
  const { found, warnings } = sketched(located.sketches, asked, runDir);
  if (form === 'set') return driven({ doc, workflow, node, entry, named: ids.length > 0, all, asked, found, sketchWarnings: warnings, runDir, patchFile, sources: located.sources, chosen });
  const [area] = asked;
  const added = found.get(area.id) ?? null;
  if (form === 'picker' && picker === 'plain' && (SHIPPED_HOST === 'codex' || SHIPPED_HOST === 'agy')) {
    // Codex's tool shows each option's description, and the Antigravity CLI's
    // question carries them in its text, which the plain profile leaves out:
    // each one the rich profile gives is carried over.
    const rich = new Map(areaPicker(area, all, 'rich', added, chosen).options.map(option => [option.id, option.description]));
    const plain = areaPicker(area, all, picker, added, chosen);
    return { ...plain, options: plain.options.map(option => (rich.get(option.id) ? { ...option, description: rich.get(option.id) } : option)), warnings };
  }
  if (form === 'picker' && picker === 'plain' && SHIPPED_HOST === 'opencode') {
    // opencode's tool shows each option's description too: every
    // alternative's and "Investigate first"'s is the driven entry's, which
    // caps none, and More details' the rich profile's.
    const described = new Map([...areaPicker(area, all, 'rich', null, chosen).options, ...areaEntry(area, all, added, chosen).options].map(option => [option.id, option.description]));
    const plain = areaPicker(area, all, picker, added, chosen);
    return { ...plain, options: plain.options.map(option => (described.get(option.id) ? { ...option, description: described.get(option.id) } : option)), warnings };
  }
  if (form === 'picker' && picker === 'rich' && details) {
    // The area asked again with its write-up as the question; the caller
    // writes the whole write-up to `brief_file` when anything gave way.
    const { details: _offered, ...first } = areaPicker(area, all, 'rich', added, chosen);
    const brief = areaBriefPath(runDir, node, area.id, projectRootOf(runDir));
    const asked = areaDetailsPicker(area, all, first, added, brief.shown, chosen);
    return { ...first, ...asked, ...(asked.dropped.length ? { brief: brief.shown, brief_file: brief.file } : {}), warnings };
  }
  if (form === 'picker') return { ...areaPicker(area, all, picker, added, chosen), warnings };
  return { ok: true, text: areaDetails(area, all, added, chosen), errors: [], warnings };
}

/**
 * Where the asking node's decision areas are: `{file, relative, sources,
 * sketches, marking, directed}` — `sources` the producer's other declared artifacts, the markdown
 * the file must be stamped from, `sketches` the node's `with: sketches` as
 * written, undefined without the key, `marking` the need that is a marking
 * gate, or null, `directed` whether the node checks its own file and a marking
 * gate asks from it — or `{warning}` for the fallback. Read off
 * the re-resolved definition, since the frozen state carries no `with:` and no
 * declared artifacts.
 */
function locate(doc, workflow, recorded, node, runDir, { own = false } = {}) {
  const { graph } = reread(doc, workflow, runDir);
  const byId = new Map((graph?.nodes ?? []).map(entry => [entry.id, entry]));
  const asking = byId.get(node);
  // The check may be made by the brainstorm itself, which declares the file:
  // it is running, so its own status is not asked for.
  const self = own && asking?.outputs?.artifacts?.decision_areas !== undefined;
  const producer = self ? node : areasProducer(asking);
  if (!producer) return { warning: NOT_DECLARED };
  const artifacts = byId.get(producer)?.outputs?.artifacts;
  const declared = artifacts?.decision_areas;
  if (typeof declared !== 'string' || declared === '' || path.isAbsolute(declared) || declared.split(/[\\/]/).includes('..')) {
    return { warning: NOT_DECLARED };
  }
  const relative = declared.split(/[\\/]/).join('/');
  const status = isPlainObject(recorded[producer]) ? recorded[producer].status : undefined;
  if (!self && status !== 'completed') return { warning: `${WARNING.missing}:${relative}:producer-not-completed` };
  const sources = Object.entries(artifacts)
    .filter(([key, value]) => key !== 'decision_areas' && typeof value === 'string')
    .map(([, value]) => value.split(/[\\/]/).join('/'));
  return {
    file: path.join(runDir, ...relative.split('/')), relative, sources, sketches: asking.with?.sketches, marking: self ? null : markingNeedOf(asking, byId),
    directed: self && [...byId.values()].some(each => markingContinueOf(each) !== null && areasNeedOf(each, byId) === node),
  };
}

/**
 * The opt-in for the areas being asked: `found`, each area id's `{pages,
 * gallery}`, and the `warnings` that go with them. Without the key `found` is
 * empty, which the renderers read as no opt-in.
 */
function sketched(sketches, asked, runDir) {
  const found = new Map();
  const warnings = [];
  if (sketches === undefined) return { found, warnings };
  const literal = typeof sketches === 'string' && sketches !== '' && !sketches.includes('${') && relativePath(sketches);
  if (!literal) warnings.push(`area-sketches-invalid:${sketches}`);
  const folder = literal ? sketchFolder(path.join(runDir, ...sketches.split('/')), projectRootOf(runDir)) : null;
  for (const area of asked) {
    const pages = folder && area.visual === true ? folder.pagesOf(area) : [];
    if (folder && area.visual === true && !pages.length) warnings.push(`area-sketches-missing:${sketches}:${area.id}`);
    found.set(area.id, { pages, gallery: pages.length ? folder.gallery : null });
  }
  return { found, warnings };
}

/**
 * The driven set: every area — or only the `--area` ones, in file order — as
 * the asking node's question set, `{questions: [...]}`, written whole to the
 * patch file so `gate-brief --request --patch-file` builds the one request.
 * No `ask`, `headline` or `default`: the request generates them, the
 * default from each recommendation. An entry with a recommendation carries
 * `evidence`: the producer's other declared artifacts, its markdown. Whatever the file held is replaced.
 * Returns the file for the entry point to print.
 *
 * The write is the engine's publish path: the temp opened exclusively — so a
 * link planted at its name is never followed, and a live writer's temp is
 * never touched, while one older than a minute is reclaimed — then fsynced
 * and renamed over the patch file. A write that fails removes only the temp
 * it created and is a fallback, `decision-areas-unwritable`, never a throw:
 * the node composes the areas as it does when the file cannot be used.
 */
function driven({ doc, workflow, node, entry, named, all, asked, found, sketchWarnings, runDir, patchFile, sources = [], chosen = null }) {
  // An area with a recommendation names the brainstorm it was argued in as its
  // evidence; the request checks each path against the disk.
  const questions = asked.map(area => {
    const entry = areaEntry(area, all, found.get(area.id) ?? null, chosen);
    return entry.options.some(option => option.recommended) && sources.length ? { ...entry, evidence: sources } : entry;
  });
  const warnings = [...sketchWarnings, ...classify(doc, runDir, node, questions)];
  const reopened = reopenedOf({ doc, node, entry, named, questions });
  const file = patchFile ?? path.join(runDir, '.state-patch.json');
  const tmp = `${file}.tmp`;
  let fd = null;
  let opened = false;
  try {
    fd = openTemp({ tmp, codes: TEMP_CODES });
    opened = true;
    fs.writeFileSync(fd, `${JSON.stringify({ questions, ...(reopened ? { reopened } : {}) }, null, 2)}\n`, 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmp, file);
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // The descriptor is abandoned either way.
      }
    }
    if (opened) fs.rmSync(tmp, { force: true });
    const code = err instanceof Refusal ? 'EEXIST' : (err?.code ?? 'error');
    const where = path.relative(runDir, file).split(path.sep).join('/');
    return fallback(`${WARNING.unwritable}:${where}:${code}`);
  }
  return { ok: true, file, errors: [], warnings };
}

/**
 * The `reopened` list a set after a change carries, or null when no change
 * was answered in the node's last round: the ids of the questions of this set
 * already answered in this attempt, and only when `--area` named areas — the
 * named ones are the person's to decide again, an area left unnamed is not
 * asked. Without `--area` the list is empty and the gate brief refuses to ask
 * an answered area again. An "Investigate first" area named with `--area` is
 * asked like any other.
 */
function reopenedOf({ doc, node, entry, named, questions }) {
  const summaries = isPlainObject(doc.node_summaries) ? doc.node_summaries : {};
  const decisions = isPlainObject(summaries[node]) ? summaries[node].decisions : undefined;
  const attempt = attemptOf(entry);
  if (!changedLastRound(decisions, attempt, roundsAsked(decisions, attempt))) return null;
  if (!named) return [];
  const answered = answeredIds(decisions, attempt);
  return questions.map(question => question.id).filter(id => answered.has(id));
}

/**
 * Each entry's `triage`, from the policy on disk and never from the file: the
 * class the policy gives the declared question id, set only when the run's
 * recorded policy hash is that policy's own and left out when the policy
 * classes nothing. When the hashes differ and the policy would class an entry,
 * no entry is classed and one `policy-hash-mismatch:<node>` warning is raised.
 * A refused policy relays its `policy-refused` warning. Returns the warnings.
 */
function classify(doc, runDir, node, questions) {
  const { policy, hash, warnings } = loadPolicy();
  const recorded = isPlainObject(doc.orchestrator) ? doc.orchestrator.policy_hash : undefined;
  const matches = typeof recorded === 'string' && recorded === hash;
  const classes = questions.map(question => triageFor({
    policy, workflow: policyWorkflowOf(doc, runDir), kind: 'question', id: question.id, declaredIds: [DECLARED_ID],
  }));
  const raised = [...warnings];
  if (!classes.some(triage => triage !== null)) return raised;
  if (!matches) return [...raised, `policy-hash-mismatch:${node}`];
  for (const [i, triage] of classes.entries()) if (triage !== null) questions[i].triage = triage;
  return raised;
}

function fallback(warning) {
  return { ok: true, fallback: true, errors: [], warnings: [warning] };
}

function refuse(code, message) {
  return { ok: false, errors: [{ code, message: `${code}: ${message}` }], warnings: [] };
}
