/**
 * The draw's one caller: the one module that reads a run's documents and
 * writes their pages.
 *
 * `drawRunPages({doc, runDir, only})` draws every page the run owes
 * whose markdown is on disk: the documents `owedPages` lists for the run
 * (`html_companions` of the frozen definition with the project configuration's
 * additions, less the pages the configuration turned off, less a sanctioned
 * absence), only when the run's HTML output is not off, and never a page in a
 * sub-run's task directory, which belongs to the sub-run. `only` narrows the
 * draw to one document. Each page is compared with the file on disk and
 * written, through `<page>.tmp`, only when its text differs. It raises no
 * refusal of its own: it returns each page as drawn, unchanged or undrawn
 * (with the reason), with the document's shape departures, and each caller
 * names its own codes. Each declared explainer on disk that holds the two
 * marked places is filled again the same way (`fillExplainer`); one that holds
 * neither is left byte for byte and is not listed. Each entry says its `kind`,
 * `document` or `explainer`, so a caller can count the two apart.
 *
 * `pageCurrent({doc, runDir, file})` says, writing nothing, whether the page
 * on disk for one document reads as the draw gives it now.
 *
 * `drawPages({state, file})` is the `draw-pages` verb's entry: it raises the
 * verb's seven refusals and returns the lines it prints.
 */

import fs from 'node:fs';
import path from 'node:path';
import { commit } from '../../../../lib/canonical.mjs';
import { parse as parseState, isPlainObject } from './state-read.mjs';
import { CONTEXT_BLOCKS, companionsOfRun, companionsOffOf, displayOfRun, explainerState, htmlOutput, owedPages, optionEffectOf, projectRootOf, sanctionedAbsences } from './state.mjs';
import { resultRefParts, titleOf } from './display.mjs';
import { RUN_ENDED } from './resume-check.mjs';
import { readMarkdown } from './markdown.mjs';
import { drawPage, fillExplainer, pageNameOf } from './page.mjs';
import { specificationTemplate } from './page-specification.mjs';
import { designDecisionsTemplate } from './page-design-decisions.mjs';
import { implementationPlanTemplate } from './page-implementation-plan.mjs';
import { areasProducer, loadAreas } from './decision-areas.mjs';
import { directionTitle, directionsOf, markOf, markedChoice, markingNeedOf } from './directions.mjs';
import { reread } from './gate-brief.mjs';
import { withAcceptance } from './closing-lines.mjs';
import { asShown } from './point-record.mjs';
import { currentAnswer, decisionOf, fixOf, riskOf } from './items.mjs';
import { closedSteps, runChoices } from './open-choices.mjs';
import { shapeOf } from './page-shape.mjs';
import { frozenIds } from './question-triage.mjs';
import { EXPLAINER_SUFFIX } from './companions.mjs';

const STATE_FILE = 'orchestrator-state.yml';

/** The step that audits the specification: its completion and its fixes' `requirement` mark the page. */
const AUDIT_NODE = 'spec-audit';

/** A document's kind by its file name: a template's document, or any other. */
export function kindOf(file) {
  const base = path.basename(String(file));
  if (base === 'spec.md') return 'spec';
  if (base === 'feature-spec.md') return 'feature-spec';
  if (base === 'design-decisions.md') return 'design-decisions';
  if (base === 'implementation-plan.md') return 'implementation-plan';
  return 'document';
}

/**
 * The page's text: a template's document by its template, any other by the
 * common page. The plan's template reads the work log beside the plan.
 */
export function pageText({ file, markdown, run }) {
  const kind = kindOf(file);
  let template = null;
  if (kind === 'spec' || kind === 'feature-spec') template = specificationTemplate(kind);
  else if (kind === 'design-decisions') template = designDecisionsTemplate();
  else if (kind === 'implementation-plan') {
    template = implementationPlanTemplate({ log: () => readText(path.join(path.dirname(String(file)), WORK_LOG)) });
  }
  return drawPage({ file, markdown, run, template });
}

/** The work log beside the plan, which the plan's page reads for its waves and states. */
const WORK_LOG = 'work-log.md';

/** A file's text, or null when it cannot be read. */
function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function toPosix(value) {
  return value.split(path.sep).join('/');
}

function fromRun(runDir, file) {
  return toPosix(path.relative(runDir, file));
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** The pages of this run's own documents it owes, as `owedPages` gives them; null when its HTML output is off. */
function runPages(doc, runDir) {
  if (!htmlOutput(doc)) return null;
  const nodes = isPlainObject(doc.workflow) && isPlainObject(doc.workflow.nodes) ? doc.workflow.nodes : {};
  const owed = owedPages({ companions: companionsOfRun(doc, runDir), nodes, ids: Object.keys(nodes), runDir, absences: sanctionedAbsences(doc) });
  // A sub-run's pages resolve into its own task directory and are its own to draw.
  return owed.filter(page => path.resolve(runDir, page.shown) === page.html);
}

/** Every page the run owes whose markdown is on disk, drawn; `only`, an absolute path, narrows it to one document. */
export function drawRunPages({ doc, runDir, only = null }) {
  const owed = runPages(doc, runDir);
  if (owed === null) return { off: true, pages: [] };
  const facts = runFacts(doc, runDir, owed);
  const pages = [];
  for (const entry of owed) {
    if (only !== null && entry.md !== path.resolve(only)) continue;
    if (!isFile(entry.md)) continue;
    const run = facts(entry);
    pages.push({ kind: 'document', ...drawOne({ md: entry.md, html: entry.html, document: run.document, page: run.page, run }) });
  }
  for (const file of explainersOf(doc, runDir)) {
    if (only !== null && file !== path.resolve(only)) continue;
    const filled = fillOne({ file, run: explainerRun(doc, runDir, file) });
    if (filled !== null) pages.push({ kind: 'explainer', ...filled, document: fromRun(runDir, file), page: fromRun(runDir, file) });
  }
  return { off: false, pages };
}

/** The declared explainers of the run's own steps that are on disk, as absolute paths, in run order. */
function explainersOf(doc, runDir) {
  const nodes = isPlainObject(doc.workflow) && isPlainObject(doc.workflow.nodes) ? doc.workflow.nodes : {};
  const definition = companionsOfRun(doc, runDir)?.definition ?? undefined;
  const files = [];
  for (const id of Object.keys(nodes)) {
    const explainer = explainerState(doc, runDir, id, definition);
    if (explainer === null || explainer.off) continue;
    const file = path.resolve(runDir, explainer.path);
    if (isFile(file) && !files.includes(file)) files.push(file);
  }
  return files;
}

/** The run's facts an explainer's body carries: the run's title, the page's address and the way back to the run directory. */
function explainerRun(doc, runDir, file) {
  const task = isPlainObject(doc.task) ? doc.task : {};
  const page = fromRun(runDir, file);
  return { title: typeof task.title === 'string' ? task.title : '', page, root: path.posix.relative(path.posix.dirname(page), '.') || '.' };
}

/**
 * One explainer filled and written when its text changed: `{status, reason,
 * departures}`, or null when it holds no marked places and is left as it is.
 */
function fillOne({ file, run }) {
  const result = { status: 'undrawn', reason: null, departures: [] };
  let current;
  try {
    current = fs.readFileSync(file, 'utf8');
  } catch (err) {
    result.reason = `the explainer cannot be read: ${err.message}`;
    return result;
  }
  const text = fillExplainer({ text: current, file, run });
  if (text === null) return null;
  if (text === current) {
    result.status = 'unchanged';
    return result;
  }
  try {
    commit({ target: file, text, tmp: `${file}.tmp`, codes: { unwritable: 'draw-pages-page-unwritable', tempExists: 'draw-pages-page-unwritable' } });
  } catch (err) {
    result.reason = err.message;
    return result;
  }
  result.status = 'drawn';
  return result;
}

/**
 * The page the run owes for the document at `file`, an absolute path, as
 * `{md, html, run}` — the two files absolute, `run` the facts its page is
 * drawn with — or null when the run draws no page for it: its HTML output is
 * off, or no step declares one. The plan sync draws the plan's page by it.
 */
export function owedPageOf({ doc, runDir, file }) {
  const owed = runPages(doc, runDir);
  if (owed === null) return null;
  const entry = owed.find(page => page.md === path.resolve(file));
  return entry === undefined ? null : { md: entry.md, html: entry.html, run: runFacts(doc, runDir, owed)(entry) };
}

/**
 * Whether the page on disk for the document at `file`, an absolute path, reads
 * as the draw gives it now: false when its text differs or either file cannot
 * be read or drawn, null when the run draws no page for it. Writes nothing. A
 * page is written only when its text changed, so its age says nothing; this is
 * how a checkpoint tells a page a failed draw left behind from one that needed
 * no write.
 */
export function pageCurrent({ doc, runDir, file }) {
  try {
    const owed = owedPageOf({ doc, runDir, file });
    if (owed === null) return null;
    return fs.readFileSync(owed.html, 'utf8') === pageText({ file: owed.md, markdown: fs.readFileSync(owed.md, 'utf8'), run: owed.run });
  } catch {
    return false;
  }
}

/** A function from one owed page to the run's facts its page is drawn with. */
function runFacts(run, runDir, owed) {
  const doc = asShown(run);
  const documents = new Set(owed.map(page => fromRun(runDir, page.md)));
  const nodes = isPlainObject(doc.workflow) && isPlainObject(doc.workflow.nodes) ? doc.workflow.nodes : {};
  const { titles } = displayOfRun(doc, runDir);
  const task = isPlainObject(doc.task) ? doc.task : {};
  const summaries = isPlainObject(doc.node_summaries) ? doc.node_summaries : {};
  const audit = nodes[AUDIT_NODE];
  const graph = graphReader(doc, runDir);
  const requirements = [];
  if (isPlainObject(summaries[AUDIT_NODE]) && Array.isArray(summaries[AUDIT_NODE].fixes_applied)) {
    for (const item of summaries[AUDIT_NODE].fixes_applied) {
      const fix = fixOf(item);
      if (fix && fix.requirement) requirements.push(...fix.requirement);
    }
  }
  const shownRisks = withAcceptance(doc);
  return entry => {
    const node = isPlainObject(nodes[entry.node]) ? nodes[entry.node] : {};
    const page = fromRun(runDir, entry.html);
    const written = isPlainObject(summaries[entry.node]) && Array.isArray(summaries[entry.node].risks) ? summaries[entry.node].risks : [];
    const facts = {
      audit: { completed: isPlainObject(audit) && audit.status === 'completed', requirements },
      confirmed: kindOf(entry.md).endsWith('spec') ? confirmedStories({ doc, node: entry.node, nodes, summaries, graph }) : [],
      openRisks: shownRisks(entry.node, written).map(riskOf).filter(risk => risk !== null && (risk.tag === 'open' || risk.tag === 'stop')).length,
      title: typeof task.title === 'string' ? task.title : '',
      phase: { title: titleOf(titles, entry.node), completed: node.status === 'completed' && typeof node.completed === 'string' ? node.completed : null },
      document: fromRun(runDir, entry.md),
      page,
      root: path.posix.relative(path.posix.dirname(page), '.') || '.',
      pages: documents,
      sequential: isPlainObject(doc.orchestrator) && isPlainObject(doc.orchestrator.options) && doc.orchestrator.options.sequential === true,
    };
    if (kindOf(entry.md) === 'design-decisions') facts.design = designFacts({ doc, runDir, entry, node: entry.node, summaries, graph: graph() });
    return facts;
  };
}

/**
 * The lines a person confirmed as the stories of the step `node`: those every
 * step its checkpoint closes listed (`stories`), once a person answered that
 * checkpoint with a continue; empty before, after a revise or a stop, and when
 * the project's configuration or the host answered. When the graph cannot be
 * proven the option's effect is unknown, and a step at work or done behind the
 * checkpoint shows the run went on.
 */
function confirmedStories({ doc, node, nodes, summaries, graph }) {
  const listed = step => (Array.isArray(summaries[step]?.stories) ? summaries[step].stories.filter(line => typeof line === 'string') : []);
  const order = frozenIds(nodes);
  if (!order.some(step => listed(step).length > 0)) return [];
  const byId = new Map((graph()?.nodes ?? []).map(each => [each.id, each]));
  const gate = order.slice(order.indexOf(node) + 1).find(id => nodes[id]?.kind === 'gate' && nodes[id].status !== 'skipped' && closedSteps(doc, id, byId).includes(node));
  if (gate === undefined || nodes[gate].status !== 'completed') return [];
  const answer = currentAnswer(summaries[gate]?.decisions);
  if (answer === null || decisionOf(answer)?.by !== 'operator') return [];
  const effect = optionEffectOf(gate, answer.option, nodes, graph);
  const wentOn = () => order.slice(order.indexOf(gate) + 1).some(id => nodes[id]?.kind !== 'gate' && ['running', 'completed'].includes(nodes[id]?.status));
  if (effect !== 'continue' && !(effect === null && wentOn())) return [];
  return closedSteps(doc, gate, byId).flatMap(listed);
}

/** The graph the run's definition resolves to, read once and only for a page that needs the declared artifacts. */
function graphReader(doc, runDir) {
  let read = null;
  return () => {
    read ??= (() => {
      try {
        return reread(doc, isPlainObject(doc.workflow) ? doc.workflow : {}, runDir).graph ?? null;
      } catch {
        return null;
      }
    })();
    return read;
  };
}

/** The entries of a context block's list, over every block the run keeps. */
function contextList(doc, key) {
  return CONTEXT_BLOCKS.flatMap(block => (isPlainObject(doc[block]) && Array.isArray(doc[block][key]) ? doc[block][key] : []));
}

/**
 * The mark recorded at `gate` as the template draws it, or null: `markOf`'s
 * answer with the direction's `title`, `as_recommended` (null when the file
 * recommends none) and `clickable`, `{version, page}` with the page from the
 * document's folder `base`, or null when the direction has none.
 */
function markedFacts({ doc, runDir, base, gate, graph, areas }) {
  const marked = markOf({ doc, gate });
  if (marked === null) return null;
  const found = directionsOf({ doc, runDir, gate, graph, version: marked.version });
  const page = found.ok ? found.list.find(each => each.id === marked.direction)?.clickable ?? null : null;
  return {
    ...marked,
    title: directionTitle(areas, marked.direction),
    as_recommended: markedChoice({ doc, runDir, gate, graph })?.as_recommended ?? null,
    clickable: page === null ? null : { version: page.version, page: toPosix(path.relative(base, path.resolve(projectRootOf(runDir), page.page))) },
  };
}

/**
 * What the design decisions' template reads: the areas file beside the
 * document (loaded as the convergence step loads it, against the sources its
 * producer declares), the writing phase's own lists, the run's sketch records,
 * the chosen direction the step's marking need recorded (`markedFacts`, null
 * with no mark), and two reads of the folder the
 * document is in.
 */
function designFacts({ doc, runDir, entry, node, summaries, graph }) {
  const base = path.dirname(entry.md);
  const summary = isPlainObject(summaries[node]) ? summaries[node] : {};
  const asked = list => (Array.isArray(list) ? list : []);
  let sources = null;
  const nodes = graph && Array.isArray(graph.nodes) ? graph.nodes : [];
  const byId = new Map(nodes.map(each => [each.id, each]));
  const producer = areasProducer(byId.get(node));
  const artifacts = producer ? byId.get(producer)?.outputs?.artifacts : null;
  if (isPlainObject(artifacts)) {
    sources = Object.entries(artifacts).filter(([key, value]) => key !== 'decision_areas' && typeof value === 'string').map(([, value]) => value.split(/[\\/]/).join('/'));
  }
  const loaded = loadAreas({ file: path.join(base, 'decision-areas.json'), taskDir: runDir, sources });
  const inside = relative => path.join(base, ...String(relative).split('/'));
  const marking = markingNeedOf(byId.get(node), byId);
  return {
    areas: loaded.areas ?? null,
    mark: marking === null ? null : markedFacts({ doc, runDir, base, gate: marking, graph, areas: loaded.areas }),
    warning: loaded.warning ?? null,
    decisions: asked(summary.decisions).map(item => decisionOf(item)).filter(Boolean),
    decisionAreas: asked(summary.decision_areas).filter(isPlainObject),
    tradeOffs: asked(summary.trade_offs_accepted),
    risks: asked(summary.risks).map(riskOf).filter(Boolean),
    choices: runChoices(doc),
    resources: contextList(doc, 'design_resources'),
    midway: contextList(doc, 'midway_options'),
    root: toPosix(path.relative(runDir, base)) || '.',
    mockups: 'mockups',
    exists: relative => isFile(inside(relative)),
    manifest: (folder, version) => {
      try {
        const value = JSON.parse(fs.readFileSync(inside(`${folder}/versions/${version}/manifest.json`), 'utf8'));
        return isPlainObject(value) ? value : null;
      } catch {
        return null;
      }
    },
  };
}

/** The step that draws mockups, by what it uses. */
const MOCKUP_STUDIO = 'skill:mockup-studio';

/** A mockup version's folder in a registered path: `versions/<vNNN>/`. */
const VERSION = /(?:^|\/)versions\/(v\d+)\//;

/** The statuses that end a step. */
const STEP_ENDED = new Set(['completed', 'skipped', 'failed', 'stopped']);

/**
 * The run's pages for the dashboard's data, in the run's order, as `{kind,
 * name, href, phase, written, changing}`: the dashboard; each declared
 * document under its phase, phases in run order, documents in the order they
 * are declared, a skipped step's left out unless its page is on disk; each declared explainer on disk; one entry per mockup step
 * that registered a version. `href` is the page's address from the run
 * directory, `phase` the step that writes it (absent on the dashboard),
 * `written` whether the file is on disk, `changing` true only on the
 * implementation plan's page while `executor`, the step that runs the plan,
 * has not ended. The run's main result carries `main: true` as well, and no
 * other page carries the key: the first entry of the definition's
 * `display.main_result` whose page is written (`mainPageOf`). [] when the
 * run's HTML output is off.
 */
export function pagesOfRun({ doc, runDir, executor = null }) {
  if (!htmlOutput(doc)) return [];
  const nodes = isPlainObject(doc.workflow) && isPlainObject(doc.workflow.nodes) ? doc.workflow.nodes : {};
  const summaries = isPlainObject(doc.node_summaries) ? doc.node_summaries : {};
  const statusOf = id => (isPlainObject(nodes[id]) ? nodes[id].status : undefined);
  const companions = companionsOfRun(doc, runDir);
  const definition = isPlainObject(companions?.definition?.nodes) ? companions.definition.nodes : {};
  const { titles, main_result: results } = displayOfRun(doc, runDir);
  // Each entry keeps, until the main result is chosen, the artifact key its page is owed for.
  const pages = [{ kind: 'dashboard', name: 'Dashboard', href: 'dashboard.html', written: isFile(path.join(runDir, 'dashboard.html')), changing: false }];
  for (const entry of runPages(doc, runDir) ?? []) {
    // A skipped step owes no page: listed, its pages would read as not written.
    if (statusOf(entry.node) === 'skipped' && !isFile(entry.html)) continue;
    const markdown = readText(entry.md);
    pages.push({
      kind: 'document',
      name: pageNameOf(entry.md, markdown === null ? [] : readMarkdown(markdown)),
      href: fromRun(runDir, entry.html),
      phase: entry.node,
      written: isFile(entry.html),
      changing: kindOf(entry.md) === 'implementation-plan' && executor !== null && !STEP_ENDED.has(statusOf(executor)),
      key: entry.key,
    });
  }
  for (const id of Object.keys(nodes)) {
    const explainer = explainerState(doc, runDir, id, companions?.definition ?? undefined);
    if (explainer === null || explainer.off) continue;
    const file = path.resolve(runDir, explainer.path);
    if (!isFile(file)) continue;
    pages.push({ kind: 'explainer', name: pageNameOf(explainer.path), href: fromRun(runDir, file), phase: id, written: true, changing: false, key: explainer.key });
  }
  for (const id of Object.keys(nodes)) {
    const step = isPlainObject(definition[id]) ? definition[id] : null;
    if (!step || step.uses !== MOCKUP_STUDIO || !isPlainObject(step.with)) continue;
    const folder = withInputs(step.with.output_subdir, doc, companions?.definition);
    if (folder === null) continue;
    const registered = isPlainObject(summaries[id]) && Array.isArray(summaries[id].artifacts) ? summaries[id].artifacts : [];
    const paths = registered.map(item => (typeof item === 'string' ? item : isPlainObject(item) ? item.path : null)).filter(each => typeof each === 'string');
    const versions = paths.map(each => VERSION.exec(each.split('\\').join('/'))?.[1]).filter(Boolean);
    if (!versions.length) continue;
    const version = versions.sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))).at(-1);
    const base = folder.split(/[\\/]/).filter(Boolean).join('/');
    // A step given a task folder of its own draws there; its page is reached from this run's folder.
    const target = withInputs(step.with.task_path, doc, companions?.definition);
    const home = target === null ? runDir : path.resolve(projectRootOf(runDir), target);
    const lead = fromRun(runDir, home) === '' ? '' : `${fromRun(runDir, home)}/`;
    const shell = `${base}/index.html`;
    const gallery = paths.find(each => each.split('\\').join('/').includes(`versions/${version}/`) && each.endsWith('.html')) ?? `${base}/versions/${version}/index.html`;
    const href = isFile(path.join(home, shell)) ? `${lead}${shell}#${version}` : gallery.split('\\').join('/');
    const declared = isPlainObject(step.outputs) && isPlainObject(step.outputs.artifacts) ? step.outputs.artifacts : {};
    const key = Object.keys(declared).find(name => typeof declared[name] === 'string' && declared[name].split(/[\\/]/).filter(Boolean).join('/') === base) ?? null;
    pages.push({ kind: 'mockups', name: `${titleOf(titles, id)} ${version}`, href, phase: id, written: isFile(path.join(runDir, href.split('#')[0])), changing: false, key });
  }
  const main = mainPageOf(pages, results);
  if (main !== null) main.main = true;
  return pages.map(({ key, ...page }) => page);
}

/**
 * The run's main result among `pages`: the first reference of `results` (the
 * merged `display.main_result`) whose page is written — a bare node any page of
 * that step, a `node.key` the page owed for that artifact. Null when the
 * definition names none, or none is written yet.
 */
function mainPageOf(pages, results) {
  for (const ref of Array.isArray(results) ? results : []) {
    const { node, key } = resultRefParts(ref);
    const page = pages.find(each => each.kind !== 'dashboard' && each.phase === node && each.written && (key === null || each.key === key));
    if (page) return page;
  }
  return null;
}

/**
 * A mockup step's `with:` path with each `${inputs.<name>}` read from the
 * run's recorded inputs, else the input's declared default. Null when the value
 * is absent or a reference stays unresolved.
 */
function withInputs(value, doc, definition) {
  if (typeof value !== 'string' || value === '') return null;
  const options = isPlainObject(doc.orchestrator) && isPlainObject(doc.orchestrator.options) ? doc.orchestrator.options : {};
  const recorded = isPlainObject(options.inputs) ? options.inputs : {};
  const declared = isPlainObject(definition?.inputs) ? definition.inputs : {};
  const resolved = value.replace(/\$\{inputs\.([a-z][a-z0-9_]*)\}/g, (whole, name) => {
    if (typeof recorded[name] === 'string' && recorded[name] !== '') return recorded[name];
    const spec = declared[name];
    if (isPlainObject(spec) && typeof spec.default === 'string' && spec.default !== '') return spec.default;
    return whole;
  });
  return resolved.includes('${') || resolved.trim() === '' ? null : resolved;
}

/** One page drawn and written when its text changed: `{document, page, status, reason, departures}`. */
function drawOne({ md, html, document, page, run }) {
  const result = { document, page, status: 'undrawn', reason: null, departures: [] };
  let markdown;
  try {
    markdown = fs.readFileSync(md, 'utf8');
  } catch (err) {
    result.reason = `its document cannot be read: ${err.message}`;
    return result;
  }
  let text;
  try {
    result.departures = shapeOf(kindOf(md), readMarkdown(markdown));
    text = pageText({ file: md, markdown, run });
  } catch (err) {
    result.reason = `the page could not be drawn: ${err.message}`;
    return result;
  }
  let current = null;
  try {
    current = fs.readFileSync(html, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') {
      result.reason = `the page on disk cannot be read: ${err.message}`;
      return result;
    }
  }
  if (current === text) {
    result.status = 'unchanged';
    return result;
  }
  try {
    commit({ target: html, text, tmp: `${html}.tmp`, codes: { unwritable: 'draw-pages-page-unwritable', tempExists: 'draw-pages-page-unwritable' } });
  } catch (err) {
    result.reason = err.message;
    return result;
  }
  result.status = 'drawn';
  return result;
}

/** The line of one shape departure. */
function departureLine(document, { heading, expected }) {
  return `shape-departure: ${document} § ${heading} — expected ${expected}`;
}

/**
 * The nearest folder above `file` that holds a run's state, looked for no
 * higher than the folder holding the nearest `.maister`; null when there is
 * none.
 */
function stateAround(file) {
  let dir = path.dirname(path.resolve(file));
  for (;;) {
    const state = path.join(dir, STATE_FILE);
    if (isFile(state)) return state;
    if (fs.existsSync(path.join(dir, '.maister'))) return null;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** A state document read and parsed, or the reason it cannot be. */
function readRun(state) {
  try {
    return { doc: parseState(fs.readFileSync(state, 'utf8')) };
  } catch (err) {
    return { reason: err.message };
  }
}

/**
 * The `draw-pages` verb. Returns `{ok: true, lines, warnings}` or a refusal
 * `{ok: false, errors}`; at least one of `state` and `file` is given.
 */
export function drawPages({ state = null, file = null }) {
  let doc = null;
  let runDir = null;
  let named = state;
  if (state !== null) {
    const read = readRun(state);
    if (read.reason !== undefined) {
      return refuse('draw-pages-state-unreadable', `${state} cannot be read as a state document (${read.reason}). Nothing was drawn; point --state at the run's orchestrator-state.yml.`);
    }
    if (!isPlainObject(read.doc.workflow)) {
      return refuse('draw-pages-not-a-run', `${state} carries no workflow block, so the engine never froze it. Nothing was drawn; name a frozen run's state, or draw one document with --file alone.`);
    }
    doc = read.doc;
    runDir = path.dirname(path.resolve(state));
  }

  let markdown = null;
  const explainer = file !== null && path.basename(file).endsWith(EXPLAINER_SUFFIX);
  if (file !== null) {
    if (!explainer && !/\.md$/i.test(file)) {
      return refuse('draw-pages-file-kind', `${file} is neither a markdown document nor an explainer page. Nothing was drawn; a page is drawn from its markdown, so name the document.`);
    }
    try {
      markdown = fs.readFileSync(file, 'utf8');
    } catch (err) {
      return refuse('draw-pages-file-unreadable', `${file} cannot be read (${err.message}). Nothing was drawn; name a markdown document or an explainer page that is on disk.`);
    }
    if (runDir !== null) {
      const inside = path.relative(runDir, path.resolve(file));
      if (inside === '' || inside.startsWith('..') || path.isAbsolute(inside)) {
        return refuse('draw-pages-file-outside', `${file} is not inside the run of ${state}. Nothing was drawn; name a document of that run, or leave --state out to draw the file by itself.`);
      }
    } else {
      const around = stateAround(file);
      if (around !== null) {
        named = path.relative(process.cwd(), around) || around;
        const read = readRun(around);
        if (read.reason !== undefined) {
          return refuse('draw-pages-state-unreadable', `${named} cannot be read as a state document (${read.reason}). Nothing was drawn; point --state at the run's orchestrator-state.yml.`);
        }
        if (isPlainObject(read.doc.workflow)) {
          doc = read.doc;
          runDir = path.dirname(around);
        }
      }
    }
  }

  if (doc !== null) {
    const task = isPlainObject(doc.task) ? doc.task : {};
    if (RUN_ENDED.has(task.status)) {
      return refuse('draw-pages-run-ended', `The run of ${named} has ended (${task.status}), and a finished run's pages are never drawn again. Nothing was written.`);
    }
  }

  if (file === null) return drawState({ state, doc, runDir });
  if (explainer) return drawExplainer({ file, doc, runDir });
  return drawDocument({ file, markdown, doc, runDir });
}

/** `--state` alone: every page of the run, each with its departures after it. */
function drawState({ state, doc, runDir }) {
  if (!htmlOutput(doc)) return { ok: true, lines: [`pages-off: ${state}`], warnings: [] };
  const lines = [];
  const warnings = [];
  for (const page of drawRunPages({ doc, runDir }).pages) {
    if (page.status === 'undrawn') {
      lines.push(`page-undrawn: ${page.page}`);
      warnings.push(`${page.page} could not be drawn (${page.reason}); the other pages were drawn`);
    } else lines.push(`page-${page.status}: ${page.page}`);
    for (const departure of page.departures) lines.push(departureLine(page.document, departure));
  }
  return { ok: true, lines, warnings };
}

/**
 * `--file` on an explainer page: filled in place when it holds the two marked
 * places, with the run's facts when it sits in a run; left byte for byte, as
 * `page-unchanged`, when it holds neither. With the run's HTML output off, the
 * one line says it has no page and nothing is filled.
 */
function drawExplainer({ file, doc, runDir }) {
  const resolved = path.resolve(file);
  const shown = runDir === null ? file : fromRun(runDir, resolved);
  if (doc !== null && !htmlOutput(doc)) return { ok: true, lines: [`no-page: ${shown} — the run's HTML output is off`], warnings: [] };
  const filled = fillOne({ file: resolved, run: doc === null ? null : explainerRun(doc, runDir, resolved) });
  if (filled === null) return { ok: true, lines: [`page-unchanged: ${shown}`], warnings: [] };
  if (filled.status === 'undrawn') {
    return refuse('draw-pages-page-unwritable', `${shown} could not be written (${filled.reason}). The document is unchanged; free the path and run the same command again.`);
  }
  return { ok: true, lines: [`page-${filled.status}: ${shown}`], warnings: [] };
}

/**
 * `--file` on a markdown document: its departures first, then its page's line,
 * or `no-page:` with the reason when its run draws none for it.
 */
function drawDocument({ file, markdown, doc, runDir }) {
  const resolved = path.resolve(file);
  const shown = runDir === null ? file : fromRun(runDir, resolved);
  const lines = shapeOf(kindOf(file), readMarkdown(markdown)).map(departure => departureLine(shown, departure));

  if (doc === null) {
    const page = file.replace(/\.md$/i, '.html');
    const target = resolved.replace(/\.md$/i, '.html');
    const text = pageText({ file, markdown, run: null });
    let current = null;
    try {
      current = fs.readFileSync(target, 'utf8');
    } catch {
      current = null;
    }
    if (current === text) return { ok: true, lines: [...lines, `page-unchanged: ${page}`], warnings: [] };
    try {
      commit({ target, text, tmp: `${target}.tmp`, codes: { unwritable: 'draw-pages-page-unwritable', tempExists: 'draw-pages-page-unwritable' } });
    } catch (err) {
      return refuse('draw-pages-page-unwritable', `${page} could not be written (${err.message}). The document is unchanged; free the path and run the same command again.`);
    }
    return { ok: true, lines: [...lines, `page-drawn: ${page}`], warnings: [] };
  }

  if (!htmlOutput(doc)) return { ok: true, lines: [...lines, `no-page: ${shown} — the run's HTML output is off`], warnings: [] };
  const owed = runPages(doc, runDir).find(page => page.md === resolved);
  if (owed === undefined) {
    const why = companionsOffOf(doc, runDir).includes(shown)
      ? "the project's configuration turned its page off"
      : 'no step of the workflow declares a page for it';
    return { ok: true, lines: [...lines, `no-page: ${shown} — ${why}`], warnings: [] };
  }
  const [page] = drawRunPages({ doc, runDir, only: resolved }).pages;
  if (page.status === 'undrawn') {
    return refuse('draw-pages-page-unwritable', `${page.page} could not be written (${page.reason}). The document is unchanged; free the path and run the same command again.`);
  }
  return { ok: true, lines: [...lines, `page-${page.status}: ${page.page}`], warnings: [] };
}

function refuse(code, message) {
  return { ok: false, errors: [{ code, message: `${code}: ${message}` }] };
}
