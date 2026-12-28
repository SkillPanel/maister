/**
 * The run-scoped context block, rendered from state for a delegate prompt.
 *
 * Why this module exists at all. Every delegate an engine run dispatches needs
 * the same handful of run facts: where the task directory is, the style guide
 * when it writes an explainer, the project documentation to read, the
 * grounding pack it must leave alone, how to make a scratch copy, how a path
 * is written into a document, what a
 * markdown artifact opens with, what to leave alone when the tests rewrite a
 * tracked file, and which pages the engine draws for it. Each
 * paragraph is printed only where it is used: the summary contract for a node
 * that declares a markdown artifact, the grounding pack and the rewritten files
 * in a run whose workflow changes code. When the definition the run froze cannot
 * be re-read, all three are printed. Left to the orchestrating model, each of those is
 * a sentence it must remember to compose into every prompt, and the one that
 * is forgotten is never noticed — the delegate does its work without it. So the
 * facts are fetched, the way `prior-context` fetches the prior phases'
 * decisions: the node runs this verb and pastes what it prints.
 *
 * It is a module of its own, not a second mode of `prior-context`: that one
 * renders summaries and refuses on their shape; this one renders run facts and
 * refuses on the node. `prior-context --node` prints this block first and then
 * its own, so an artifact writer still makes one call.
 *
 * What it does not do. It does not write — no state, no dashboard, no display
 * panel. It reads the state file and the definition the run froze, renders,
 * and returns `{ok, text, errors, warnings}`.
 *
 * Refusals, each with a recovery row in the engine skill:
 * - `run-context-state-unreadable` — `--state` cannot be read or parsed.
 * - `run-context-not-a-run` — the file carries no `workflow:` block, so the
 *   engine never froze it.
 * - `run-context-unknown-node` — `--node` is not a node of the run's frozen
 *   graph; `held-approval`, which delegates nothing, is refused too.
 *
 * A node that declares an explainer page (`companions.mjs`, `explainerOf`)
 * gets an `explainer:` line under `html:` — the page's path, or `off` with the
 * reason its step records — and the `html:` line names the style guide only
 * while that page is to be written; it reads `off` otherwise, since every
 * other page is drawn by the engine and its writer writes none.
 *
 * One warning, never a refusal: `run-context-definition-unread`, when HTML
 * output is on and the definition the run froze cannot be re-read, so which
 * companions the node owes cannot be said.
 *
 * Zero dependencies, `node:` builtins only, Node >= 20.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parse, isPlainObject } from './state-read.mjs';
// The writer decides what a context block is, whether HTML output is on, where
// the project root is and what the run owes; this module asks it rather than
// keeping a second answer that could drift from the checks that hold a node to
// the same companions.
import { companionsOfRun, explainerState, htmlOutput, isContextBlock, projectRootOf, sourcesOf } from './state.mjs';
import { isMarkdown, owedCompanions } from './companions.mjs';
import { briefOfRun, delegatesFor, runHost } from './brief.mjs';
import { changesCodeOf, pluginRoot } from './graph.mjs';
import { HELD_APPROVAL } from './question-triage.mjs';
import { attemptNumber, creditedWords, decisionOf, isChangeRecord, isEarlierAnswer, oneLine } from './items.mjs';
// The host this tree is built for; the Copilot build switches the constant.
import { SHIPPED_HOST } from '../../../../lib/host.mjs';
import { shellPath, slashPath } from '../../../../lib/shell-path.mjs';

/**
 * The two plugin files the block names, built from this module's own location
 * as the dashboard viewer's source is: the variant a build generates resolves
 * its own copy, and a delegate is pointed at the files of the plugin it runs.
 */
const REFERENCES = new URL('../../../orchestrator-framework/references/', import.meta.url);
export const STYLE_GUIDE = fileURLToPath(new URL('html-report-style.md', REFERENCES));
const PATTERNS = fileURLToPath(new URL('orchestrator-patterns.md', REFERENCES));

/** Where a project's standards index lives, relative to its root; listed when it exists. */
const STANDARDS_INDEX = path.join('.maister', 'docs', 'INDEX.md');

/**
 * The project instructions file checked for the index import, relative to the
 * root. An import (`@.maister/docs/INDEX.md`) in the root instructions puts the
 * index in a Claude Code session and in every plugin subagent, so listing it
 * again would only invite a second read of the same file. `.claude/CLAUDE.md`
 * is not checked: its relative import resolves under `.claude/`, so it never
 * reaches the index.
 */
const INSTRUCTIONS = 'CLAUDE.md';
const INDEX_IMPORT = /(?:^|\s)@\.maister\/docs\/INDEX\.md(?=\s|$)/m;

/**
 * The mockup studio's grounding pack, relative to the project root. It sits
 * under the docs directory but outside the index, so the docs list never names
 * it, and a delegate that meets its files while searching the code reads them
 * as project docs a change has to keep true. They are not: the studio draws the
 * pack from the sources it records, in a mockup turn that needs a page or with
 * `--ground`, and no other step of a run does. So when a project has a pack, and
 * the run's workflow declares that it changes code, the block says so in one
 * line: a run that changes no code makes no edit the line could keep off the pack.
 */
const GROUNDING_PACK = path.join('.maister', 'docs', 'design-context');

/** The one line the block carries for a project's grounding pack, at its absolute path. */
export function groundingPackLine(pack) {
  return `grounding pack (not this change's to edit): ${pack} — the mockup studio's picture of the product's look, `
    + 'drawn only from the sources it records, by a mockup turn that needs a page or by the studio\'s --ground, '
    + 'so a change that leaves it out of date is finished without it. No gap, scope question, requirement, task group or edit names a file under it, '
    + 'and no step runs --ground: the change edits the product\'s own sources. The task folder\'s analysis/design-context/ '
    + '(mockups and design intent) is a different folder and is read as before';
}

/**
 * The one line the block carries on tracked files a test run rewrites, in a run
 * whose workflow changes code. The analysis is the first step to notice such a
 * file, and what it advises travels through the specification and the plan into
 * every later prompt, so the line reaches each step that could ask for a restore.
 */
const REWRITTEN_FILES = 'files the tests rewrite: a tracked file that a test or check rewrites, and that this change does not need, stays out of the commit, and you say so. '
  + 'Never write, plan or ask that it be restored, reset or checked out: a person\'s uncommitted edits in it would be lost. '
  + 'A file the change must update, such as a snapshot, is committed with it';

/** The scheme of a node that starts a sub-run, whose files land in the child's task directory. */
const WORKFLOW_SCHEME = 'workflow:';

/** The engine's entry point, whose `scratch-dir` verb makes a delegate's scratch directory. */
const ENGINE_SCRIPT = fileURLToPath(new URL('../workflow.mjs', import.meta.url));

/**
 * The scratch line of a delegate prompt: the directory the engine makes inside
 * the run, ignored by git, so a file is read back with no prompt for a path
 * outside the project.
 */
function scratchLine(state, own) {
  if (own) {
    return `scratch: make any throwaway file in the directory node ${shellPath(ENGINE_SCRIPT)} scratch-dir --for=<what it holds> --state=${shellPath(path.resolve(state))} makes and prints, inside the run and ignored by git; `
      + 'name every path absolute and never cd; your instructions carry the rest of the rule';
  }
  return `scratch: make any throwaway file — a helper script, a copy, a probe, a benchmark — in the directory node ${shellPath(ENGINE_SCRIPT)} scratch-dir --for=<what it holds> --state=${shellPath(path.resolve(state))} makes and prints, inside the run and ignored by git, and leave it there; `
    + 'never the system temp directory or a literal /tmp path, which sit outside the project and can stop the run for a permission prompt — no cleanup step, no rm -rf. '
    + 'Name every path absolute and never cd, into it or into the task directory: a relative path is resolved from the project root, and a host may stop the run to ask for access to it; '
    + 'name any file you make for what it holds, never with a name that starts with report, summary, findings or analysis and ends in .md, which Claude Code refuses when a subagent writes it';
}

/**
 * Whether the step's helpers are all this plugin's own: the set is the agent of
 * an `agent:` step plus the delegates its brief declares, it is not empty, and
 * each member, bare or as `maister:<name>`, names an agent file this plugin
 * ships, which carries the scratch sentence itself. A host type such as Explore
 * and a project's own agent are not.
 */
function helpersAreOwn(doc, runDir, sources, declared, node) {
  const helpers = [];
  if (typeof declared?.uses === 'string' && declared.uses.startsWith('agent:')) helpers.push(declared.uses.slice('agent:'.length));
  const brief = sources === null ? null : briefOfRun(doc, runDir, sources);
  helpers.push(...delegatesFor(brief?.[node], runHost(doc)));
  if (!helpers.length) return false;
  return helpers.every(helper => {
    if (typeof helper !== 'string') return false;
    const name = helper.startsWith('maister:') ? helper.slice('maister:'.length) : helper;
    return /^[A-Za-z0-9_-]+$/.test(name) && fs.existsSync(path.join(pluginRoot(), 'agents', `${name}.md`));
  });
}

const CONTRACT = 'summary contract: open every markdown artifact you write with ## TL;DR (at most 5 lines; The first sentence of the TL;DR says what the person gets, in plain words that make sense alone: no file, function or path names, and never opening with yes, no or mostly. Add one line starting exactly `Left out:` when something is left out.), '
  + '## Key Decisions (- what you settled — what settles it; a recommendation goes in the TL;DR, never here) and ## Open Questions / Risks (- what could go wrong and for whom in one plain sentence, then the technical detail → what would change, or the later step of this run that settles it), omitting an empty section; '
  + 'a product choice you could not settle, one that changes what people get or who may do something, is written "- Your choice: <question>? → <way> — <what it changes> | <way> — <what it changes> | Leaning: <way> — <why>", or "No leaning: <what is missing to lean to one>" as the last part, the way you lean to in its full words as written before its dash, every way with what it changes and complete as picked, its details in it ("until 21:30, then hold it until 9:00", never "a set limit"), the two to four likeliest; '
  + 'a choice the step also asks as a question is marked in that question\'s exact words, one already answered not at all; '
  + 'what a person chose reads "chosen by a person", never "you", "your answer" or a name, and only what they said: a detail they left out is named as the document\'s or the run\'s; '
  + 'a risk that an earlier phase or a document you were given lists, and that is still open, is copied word for word with its change, reworded only when its meaning changed; a risk never names a role as the one who decides; '
  + `the full contract is § 7 of ${PATTERNS}`;

/**
 * How a path is written into any file a step leaves, whether it declares the
 * file or not: a group's report and a test result travel with the documents. The
 * paths this block prints stay absolute, since a delegate opens them.
 */
const DOCUMENT_PATHS = 'paths in documents: in every file you write for the run, name a path inside the project from the project\'s root (src/books.mjs) and one outside it with ~ for the home folder, never as an absolute path, also in a command you quote; '
  + 'the absolute paths you are given are for opening files';

const UNKNOWN = 'companions: unknown — the definition this run froze cannot be re-read';

/**
 * Render the run context of `node` in the run whose state file is `state`.
 *
 * Returns `{ok, text, errors, warnings}`; `text` is the block, every line ended
 * by a newline and no blank line after the last.
 */
export function runContext({ state, node }) {
  let doc;
  try {
    doc = parse(fs.readFileSync(state, 'utf8'));
  } catch (err) {
    return refuse('run-context-state-unreadable',
      `${state} cannot be read as a state document (${err.message}). Point --state at the run's orchestrator-state.yml; nothing was read further.`);
  }
  if (!isPlainObject(doc) || !isPlainObject(doc.workflow)) {
    return refuse('run-context-not-a-run',
      `${state} carries no workflow block, so the engine never froze it. Run the verb on a frozen run's state.`);
  }
  const nodes = isPlainObject(doc.workflow.nodes) ? doc.workflow.nodes : {};
  if (node === HELD_APPROVAL || !Object.hasOwn(nodes, node)) {
    return refuse('run-context-unknown-node',
      `${node} is not a node of this run${node === HELD_APPROVAL ? ' that delegates anything' : ''}. Name a node of this run; no state write fixes this.`);
  }

  const runDir = path.dirname(path.resolve(state));
  const root = projectRootOf(runDir);
  const entry = isPlainObject(nodes[node]) ? nodes[node] : {};
  const warnings = [];

  // The definition the run froze, read once: what the node declares decides the
  // contract line, the workflow's changes_code the pack line and the rewritten
  // files line, and the owed pages the companions. Unreadable, all three print.
  const sources = readSources(doc, runDir);
  const owing = sources === null ? null : companionsOfRun(doc, runDir, sources);
  const declared = owing === null ? null : declaredNode(owing.definition, node);

  let html = 'off';
  let companions = ['companions: none'];
  // A gate asks; it never delegates a file, so it owes nothing whatever a block
  // says. Nor does a `dir:` node, whose work lands in another repository: the
  // write-state and run-complete checks skip it, so the block says the same.
  // The pages listed are the ones the engine draws for the step: its writer
  // writes none of them.
  if (htmlOutput(doc) && entry.kind !== 'gate' && !isDispatch(entry)) {
    if (owing === null) {
      companions = [UNKNOWN];
      warnings.push(`run-context-definition-unread: ${state}`);
    } else {
      const lines = isDispatch(owing.definition?.nodes?.[node]) ? [] : owedLines(owing, node, entry);
      if (lines.length) companions = ['companions:', ...lines];
    }
  }
  // The explainer page the node declares, when it declares one: the page to
  // write, or why it is not written. The style guide is an explainer writer's
  // alone, so `html:` names it only while the step has an explainer to write.
  const explainer = owing === null || entry.kind === 'gate' || isDispatch(entry) ? null : explainerState(doc, runDir, node, owing.definition);
  if (explainer !== null && !explainer.off) html = STYLE_GUIDE;

  const docs = docsOf(doc, root);
  const pack = path.resolve(root, GROUNDING_PACK);
  const code = sources === null || changesCode(sources);
  const text = [
    '## Run context',
    '',
    `task_path: ${slashPath(taskPathOf(doc, runDir, root))}`,
    `html: ${html}`,
    ...(explainer === null ? [] : [explainerLine(explainer)]),
    ...(docs.length ? ['docs (read-only):', ...docs.map(file => `- ${file}`)] : ['docs: none']),
    ...(isDirectory(pack) && code ? [groundingPackLine(pack)] : []),
    ...(code ? [REWRITTEN_FILES] : []),
    scratchLine(state, helpersAreOwn(doc, runDir, sources, declared, node)),
    DOCUMENT_PATHS,
    ...(declared === null || writesMarkdown(declared) ? [CONTRACT, ...answeredLines(doc, node, entry)] : []),
    ...companions,
  ];
  return { ok: true, text: `${text.join('\n')}\n`, errors: [], warnings };
}

/**
 * One `answered:` line for each answer a person has given inside the step in
 * its current attempt, for the document written after it: a question already
 * answered is no open choice, and its words are the ones the person read. A
 * detail the document added to them is credited to the document.
 */
function answeredLines(doc, node, entry) {
  const summaries = isPlainObject(doc.node_summaries) ? doc.node_summaries : {};
  const held = Object.hasOwn(summaries, node) && Array.isArray(summaries[node]?.decisions) ? summaries[node].decisions : [];
  const attempt = attemptNumber(entry) ?? 1;
  return held.flatMap(item => {
    const read = decisionOf(item);
    const question = oneLine(read?.question);
    if (read?.by !== 'operator' || question === '' || isChangeRecord(item) || isEarlierAnswer(item, held) || (attemptNumber(item) ?? 1) !== attempt) return [];
    const { words, close } = creditedWords(oneLine(item.answer) || read.decision);
    return [`answered: "${question}" → "${words}" — say it under Key Decisions in these words, ending "${close}", never as a "Your choice:" line`];
  });
}

/**
 * The `explainer:` line: the declared page, relative to the task directory, or
 * `off` with the reason the step records under `absent`. `node-brief` prints
 * the same line.
 */
export function explainerLine(explainer) {
  return explainer.off ? `explainer: off — ${explainer.off}` : `explainer: ${explainer.path}`;
}

/** The run's sources (`sourcesOf`), or null when they, or the definition among them, cannot be read. */
function readSources(doc, runDir) {
  try {
    const sources = sourcesOf(isPlainObject(doc.workflow) ? doc.workflow : {}, runDir);
    return isPlainObject(sources?.definition?.doc) ? sources : null;
  } catch {
    return null;
  }
}

/** Whether the run's workflow, over its overlays and profile, declares that it changes code. */
function changesCode(sources) {
  return changesCodeOf({ ...sources, overlays: sources.overlays.filter(overlay => overlay.doc) });
}

/** The node as the folded definition declares it, or null when it does not. */
function declaredNode(definition, node) {
  return isPlainObject(definition?.nodes) && isPlainObject(definition.nodes[node]) ? definition.nodes[node] : null;
}

/**
 * Whether a declared node writes a markdown artifact, the only kind the summary
 * contract governs: a node that writes none has no artifact to open with it.
 */
function writesMarkdown(declared) {
  const artifacts = isPlainObject(declared.outputs?.artifacts) ? declared.outputs.artifacts : {};
  return Object.values(artifacts).some(value => typeof value === 'string' && isMarkdown(value));
}

/** Whether a node entry, recorded or declared, carries `dir:`. */
function isDispatch(entry) {
  return isPlainObject(entry) && typeof entry.dir === 'string' && entry.dir !== '';
}

/**
 * Whether a recorded string can be printed as one line. A value holding a line
 * break was not written by the writer, and printed it would add a line the
 * block never meant to carry, so it is skipped.
 */
function isLine(value) {
  return typeof value === 'string' && value.trim() !== '' && !/[\r\n]/.test(value);
}

function refuse(code, message) {
  return { ok: false, text: '', errors: [{ code, message: `${code}: ${message}` }], warnings: [] };
}

/**
 * The task directory as an absolute path: `orchestrator.task_path` when the run
 * recorded one, taken against the project root as every other recorded path is,
 * and otherwise — or when it holds a line break — the directory the state file
 * is in.
 */
function taskPathOf(doc, runDir, root) {
  const recorded = isPlainObject(doc.orchestrator) ? doc.orchestrator.task_path : undefined;
  return isLine(recorded) ? path.resolve(root, recorded) : runDir;
}

/**
 * The project documentation a delegate reads, absolute and listed once: the
 * shared `project_context` paths, then each context block's in key order, then
 * the standards index when the project has one. On Claude Code the root
 * instructions importing it leave it out, even where a list names it, because
 * the session and every plugin subagent already carry it. A Copilot subagent is
 * given no repository instructions, so on the Copilot build this listing is its
 * one route to the index and an existing index is always listed; so it is on
 * the Codex build, whose subagents do not read CLAUDE.md either. A
 * value that is not a list, or an item that is not a one-line string, was not
 * written by the writer and is skipped. The list is printed read-only: a
 * delegate reads these files, and changes one only when its own task names it.
 */
function docsOf(doc, root) {
  const lists = [isPlainObject(doc.project_context) ? doc.project_context.project_doc_paths : undefined];
  for (const key of Object.keys(doc)) {
    if (isContextBlock(key) && isPlainObject(doc[key])) lists.push(doc[key].project_doc_paths);
  }
  // A Set keeps the first place a path was listed, which is the order printed.
  const seen = new Set();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) if (isLine(item)) seen.add(path.resolve(root, item));
  }
  const index = path.resolve(root, STANDARDS_INDEX);
  if (SHIPPED_HOST === 'claude' && importsIndex(root)) seen.delete(index);
  else if (fs.existsSync(index)) seen.add(index);
  return [...seen];
}

/** Whether `dir` is a directory; an unreadable path is not. */
function isDirectory(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/** Whether the root instructions file imports the standards index. */
function importsIndex(root) {
  try {
    return INDEX_IMPORT.test(fs.readFileSync(path.join(root, INSTRUCTIONS), 'utf8'));
  } catch {
    return false;
  }
}

/**
 * The owed companions as list lines, in declaration order. A sub-run's pages
 * are written in its child's task directory, so once the node recorded where
 * that is the line names it the way `missing-artifact:` does — project-root
 * relative — and before that it says where the path is taken from.
 */
function owedLines(owing, node, entry) {
  const owed = owedCompanions(owing, node);
  if (!owed.length) return [];
  const declared = isPlainObject(owing.definition?.nodes) && isPlainObject(owing.definition.nodes[node])
    ? owing.definition.nodes[node]
    : {};
  if (typeof declared.uses !== 'string' || !declared.uses.startsWith(WORKFLOW_SCHEME)) {
    return owed.map(({ html }) => `- ${html}`);
  }
  const taskPath = isPlainObject(entry.values) ? entry.values.task_path : undefined;
  if (typeof taskPath === 'string' && taskPath !== '') {
    return owed.map(({ html }) => `- ${path.posix.join(taskPath, html)}`);
  }
  return owed.map(({ html }) => `- ${html} (in the sub-run's task directory)`);
}
