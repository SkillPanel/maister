/**
 * The `finding-brief` verb: a reviewer's findings, each rendered as one
 * question of the reviewing node's question set.
 *
 * Why this module exists. A node that runs a review used to turn each finding
 * into a question itself, so what the terminal asked and what a cockpit was
 * sent were two model-written texts, and a finding could reach the operator as
 * an open "what now?" with no choices. The reviewer now writes its findings as
 * data — each with the fix it proposes and up to two alternatives — and this
 * verb checks that file and builds the set from it, adding the one choice every
 * finding offers: accept the risk and list it.
 *
 * The contract. `--state` and `--node` name the run and the reviewing node that
 * is asking; `--findings-file` names the findings list, required to resolve
 * inside the run directory: a relative path is read from the run directory, or
 * from the project root when that names a file of the run, as every other path
 * a session passes is spelled. Without
 * `--patch-file` the set, `{questions: [...]}`, is the verb's output; with it,
 * the set is written to the patch file for `gate-brief --request --patch-file`
 * or the classing write to take.
 *
 * The findings list is JSON with closed keys: `{findings: [...]}`, a non-empty
 * list, each finding `{id, severity, title, evidence, cites?, options,
 * recommended, reason}`. `id` is a kebab id, unique in the list; `severity` one of
 * `SEVERITIES`; `title` and `evidence` text, the title one line; `options` one
 * to three `{label, description}`, the first the reviewer's proposed fix, the
 * labels one line, unique in the finding and never the accept label;
 * `recommended` an option index, `"accept"`, or null; `reason` the text the
 * recommendation rests on, required when one is made; `cites`, optional, the
 * places the finding rests on, each `{path, lines?: {start, end}, section?}`
 * (`evidence.mjs`): the files with the line range it names, and the report
 * with the anchor of the section that discusses it.
 *
 * Each finding is one question, ordered by severity and otherwise as listed:
 * id `<node>-findings-<finding id>` — the prose's declared id plus the
 * finding's — its id in words as its header (`empty-upload` reads "Empty
 * upload"), since a chip holds a name and not a sentence, the title in its
 * question, with what else an answer needs to have held where the run has the
 * finding on record as an open point that got worse (`questionAbout`), the evidence as its why, the
 * reviewer's options as `option-1..n`, then `accept-risk`. The recommended
 * option carries `recommended: true` and the reason at the end of its
 * description; with no recommendation nothing is recommended and the set names
 * no default. The finding's `cites`, checked as every question's are, are its
 * question's `cites`; a cite whose file is not on disk is dropped with a
 * `question-cite-dropped` warning. The question's `evidence` is plain paths:
 * the file each kept cite names a section of — the report — or none. The
 * findings list itself is neither: it only restates the question, so a cite
 * naming it is dropped with the reason `findings-list`. The verb never classes: no
 * `triage` is written — the classing write classes the set it is sent.
 *
 * Checks run in one order: the state, the node, whether it runs, the declared
 * id, then the file. A file that cannot be reached is a fallback: one warning,
 * exit 0 and nothing to paste, so the node asks its findings itself.
 * `finding-list-missing:<path>` (no file, or `:outside-run` for a path that
 * leaves the run directory), `finding-list-invalid:<path>:unreadable` (the
 * file cannot be read) and `finding-list-unwritable:<run-relative patch
 * path>:<error code>` (the patch write failed, its temp removed).
 *
 * The refusals, none of them fixed by a state write; each says nothing was
 * written. `finding-brief-state-unreadable` (the run is not where the caller
 * thinks), `finding-brief-unknown-node` (no node of the run, or a gate),
 * `finding-brief-not-running` (only a running node asks),
 * `finding-brief-undeclared` (the node's prose declares no `<node>-findings`
 * question id, so the set would carry ids no policy row or prose names) and
 * `finding-brief-list-invalid` (the file is not JSON, or breaks the shape: the
 * message names the first problem, spells the shape from the keys this reader
 * accepts and the `reference` call that prints the section defining it, so the
 * file is rewritten and the verb run again rather than the questions composed
 * by hand from a file that was meant to hold them).
 *
 * A dropped cite is a warning beside the set, never a fallback.
 *
 * After a change was answered in the node's last round the set also carries
 * `reopened`, the ids of the findings of the file already answered in this
 * attempt; it lives in the patch file alone, `gate-brief` never carries it on.
 *
 * Reads only: no state write and no `display/next.json` — the patch file is its
 * one write. Returns `{ok, …, errors, warnings}` and leaves printing to
 * `workflow.mjs`. `node:` builtins and engine libs only, Node >= 20.
 */

import fs from 'node:fs';
import path from 'node:path';

import { Refusal, openTemp } from '../../../../lib/canonical.mjs';
import { parse, isPlainObject } from './state-read.mjs';
import { attemptOf, definitionPathOf, projectRootOf } from './state.mjs';
import { declaredQuestionIds } from './question-triage.mjs';
import { QUESTION_ID, QUESTION_ID_MAX, clipHeader, roundsAsked } from './question-set.mjs';
import { answeredIds, changedLastRound } from './gate-brief.mjs';
import { distinctHeaders } from './display.mjs';
import { FINDING_ASK, askedKey, oneLine } from './items.mjs';
import { runChoices } from './open-choices.mjs';
import { questionAbout } from './point-record.mjs';
import { checkCites, citesKey, evidenceKey, isCite, repositoryOf } from './evidence.mjs';

/** The severities a finding may carry, most severe first: the order the questions are asked in. */
export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'warning', 'info'];

/** The choice every finding offers after the reviewer's own. */
export const ACCEPT_OPTION = {
  id: 'accept-risk',
  label: 'Accept the risk and list it',
  description: 'Leave it as it is; it is listed as a tradeoff at the next checkpoint',
};

/** The `recommended` value that recommends accepting the risk. */
const ACCEPT = 'accept';

/** The reason a cite naming the findings list itself is dropped with. */
const FINDINGS_LIST = 'findings-list';

/** The suffix of the question id a reviewing node's prose declares. */
const DECLARED_SUFFIX = '-findings';

/** The most options a reviewer may propose for one finding. */
const OPTIONS_MAX = 3;

const FINDINGS_KEYS = ['findings'];
const FINDING_KEYS = ['id', 'severity', 'title', 'evidence', 'cites', 'options', 'recommended', 'reason'];
const OPTION_KEYS = ['label', 'description'];
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const WARNING = {
  missing: 'finding-list-missing',
  invalid: 'finding-list-invalid',
  unwritable: 'finding-list-unwritable',
};

/** The names `openTemp` refuses under; a live writer's temp is reported as `EEXIST`. */
const TEMP_CODES = { unwritable: WARNING.unwritable, tempExists: WARNING.unwritable };

/** Where the findings list's shape is defined, as `reference --at` prints it. */
const SHAPE_SECTION = 'references/in-node-questions.md § Findings that need a decision';

/** The shape a findings list takes, spelled from the keys this reader accepts. */
const SHAPE = `{"findings": [{${FINDING_KEYS.map(key => (key === 'cites' ? `"${key}"?` : `"${key}"`)).join(', ')}}]}`
  + `, each option {${OPTION_KEYS.map(key => `"${key}"`).join(', ')}}, severity one of ${SEVERITIES.join(', ')}`;

const isText = value => typeof value === 'string' && value.trim() !== '';
const isLine = value => isText(value) && !/[\r\n]/.test(value);

/**
 * The reviewing node's findings as its question set: printed (`set`) when
 * `patchFile` is null, else written there (`file`).
 */
export function findingBrief({ state, node, findingsFile, patchFile = null }) {
  let doc;
  try {
    doc = parse(fs.readFileSync(state, 'utf8'));
  } catch (err) {
    return refuse('finding-brief-state-unreadable',
      `${state} cannot be read as a state document: ${err.message}. Nothing was written. Point --state at the run's orchestrator-state.yml`);
  }
  const workflow = isPlainObject(doc.workflow) ? doc.workflow : {};
  const recorded = isPlainObject(workflow.nodes) ? workflow.nodes : {};
  const entry = Object.hasOwn(recorded, node) && isPlainObject(recorded[node]) ? recorded[node] : null;
  if (entry === null || entry.kind === 'gate') {
    return refuse('finding-brief-unknown-node',
      entry === null
        ? `--node=${node} names no node of this run (workflow.nodes has no "${node}"). Nothing was written. Name the reviewing node that is asking`
        : `--node=${node} is a gate, and a gate is asked from its own brief. Nothing was written. Name the reviewing node that is asking`);
  }
  if ((entry.status ?? 'pending') !== 'running') {
    return refuse('finding-brief-not-running',
      `--node=${node} is ${JSON.stringify(entry.status ?? 'pending')}, and only a running node asks. Nothing was written. `
      + 'Name the node that is asking, or start it first');
  }

  const runDir = path.dirname(path.resolve(state));
  const declared = `${node}${DECLARED_SUFFIX}`;
  const definition = definitionPathOf(doc, runDir);
  if (!declaredQuestionIds(definition, node).includes(declared)) {
    const prose = definition === null ? 'the run\'s definition, which cannot be found' : definition.replace(/\.ya?ml$/i, '.md');
    return refuse('finding-brief-undeclared',
      `--node=${node} declares no "${declared}" question id in ${prose}. Nothing was written. `
      + `Ask the findings as the node's prose says, or declare "${declared}" on its With and Without question sets lines`);
  }

  const loaded = loadFindings(findingsFile, runDir, declared);
  if (loaded.warning) return fallback(loaded.warning);
  if (loaded.invalid) {
    return refuse('finding-brief-list-invalid',
      `${loaded.invalid.where} is not a findings list (${loaded.invalid.fault === 'not-json' ? 'not JSON' : `first problem at ${loaded.invalid.fault}`}). Nothing was written. `
      + `A findings file is ${SHAPE}. Print the section that defines it with workflow.mjs reference --at='${SHAPE_SECTION}', rewrite the file and run the verb again`);
  }
  const warnings = [];
  const ordered = order(loaded.findings);
  const choices = new Set(runChoices(doc).map(choice => askedKey(choice.question)));
  const headers = distinctHeaders(ordered.map(finding => headerWords(finding.id)), () => 'Finding');
  const questions = ordered.map((finding, index) => {
    const title = finding.title.trim();
    // A product choice is known by its title word for word, so that one is asked as it is.
    const question = questionOf(finding, declared, choices.has(askedKey(title)) ? title : questionAbout(doc, title));
    const checked = checkCites(finding.cites, { runDir, where: question.id });
    warnings.push(...checked.warnings);
    const cites = checked.cites.filter(cite => {
      if (cite.path !== loaded.record) return true;
      warnings.push(`question-cite-dropped:${question.id}:${cite.path}:${FINDINGS_LIST}`);
      return false;
    });
    const sectioned = [...new Set(cites.filter(cite => cite.section !== undefined).map(cite => cite.path))];
    return { ...question, header: headers[index], ...evidenceKey(sectioned), ...citesKey(cites) };
  });
  const set = { questions, ...reopenedKey(doc, node, entry, questions) };
  if (patchFile === null) return { ok: true, set, errors: [], warnings };
  const published = publish(set, patchFile, runDir);
  return published.fallback ? published : { ...published, warnings };
}

/**
 * The `reopened` key of a set after a change: when a change was answered in
 * the node's last round, the ids of the findings' questions already answered
 * in this attempt, so the follow-up asks them again; nothing before a change.
 * Read from the findings file's own questions, never from a flag.
 */
function reopenedKey(doc, node, entry, questions) {
  const summaries = isPlainObject(doc.node_summaries) ? doc.node_summaries : {};
  const decisions = isPlainObject(summaries[node]) ? summaries[node].decisions : undefined;
  const attempt = attemptOf(entry);
  if (!changedLastRound(decisions, attempt, roundsAsked(decisions, attempt))) return {};
  const answered = answeredIds(decisions, attempt);
  return { reopened: questions.map(question => question.id).filter(id => answered.has(id)) };
}

/**
 * The findings list at `given`, checked: `{findings, record}` — `record` its
 * repository-relative path, as a kept cite's path spells it — `{warning}` when
 * it cannot be reached, or `{invalid: {where, fault}}` when it breaks the shape. A
 * relative path is resolved against the run directory, then the project root,
 * and must stay inside the run directory.
 */
function loadFindings(given, runDir, declared) {
  const inside = file => {
    const relative = path.relative(runDir, file);
    return relative !== '' && relative.split(path.sep)[0] !== '..' && !path.isAbsolute(relative);
  };
  // A relative path is read from the run directory, or from the project root
  // when that is where it names a file of the run: every other path a session
  // passes is spelled from the project root.
  const bases = path.isAbsolute(given) ? [runDir] : [runDir, projectRootOf(runDir)];
  const candidates = [...new Set(bases.map(base => path.resolve(base, given)))].filter(inside);
  if (candidates.length === 0) {
    return { warning: `${WARNING.missing}:${given.split(path.sep).join('/')}:outside-run` };
  }
  const file = candidates.find(each => fs.existsSync(each)) ?? candidates[0];
  const relative = path.relative(runDir, file);
  const where = relative.split(path.sep).join('/');
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return { warning: `${WARNING.missing}:${where}` };
    return { warning: `${WARNING.invalid}:${where}:unreadable` };
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { invalid: { where, fault: 'not-json' } };
  }
  const fault = shapeFault(data, declared);
  if (fault !== null) return { invalid: { where, fault } };
  return { findings: data.findings, record: path.relative(repositoryOf(runDir), file).split(path.sep).join('/') };
}

/**
 * The location of the first shape violation, or null when the list is sound.
 * A finding's id becomes the question id `<declared>-<id>`, which keeps the
 * question id rule whole, so an id that would push it past the rule is one.
 */
function shapeFault(data, declared) {
  if (!isPlainObject(data)) return '(root)';
  const extra = Object.keys(data).find(key => !FINDINGS_KEYS.includes(key));
  if (extra !== undefined) return extra;
  if (!Array.isArray(data.findings) || data.findings.length === 0) return 'findings';
  const ids = new Set();
  for (const [index, finding] of data.findings.entries()) {
    const at = `findings[${index}]`;
    if (!isPlainObject(finding)) return at;
    const unknown = Object.keys(finding).find(key => !FINDING_KEYS.includes(key));
    if (unknown !== undefined) return `${at}.${unknown}`;
    if (typeof finding.id !== 'string' || !ID.test(finding.id) || ids.has(finding.id)) return `${at}.id`;
    if (!QUESTION_ID.test(`${declared}-${finding.id}`)) {
      return `${at}.id: "${finding.id}" has ${finding.id.length} characters, and a finding id here has at most `
        + `${Math.max(0, QUESTION_ID_MAX - declared.length - 1)}: its question id ${declared}-<id> must fit the ${QUESTION_ID_MAX} characters a question id holds`;
    }
    ids.add(finding.id);
    if (!SEVERITIES.includes(finding.severity)) return `${at}.severity`;
    if (!isLine(finding.title)) return `${at}.title`;
    if (!isText(finding.evidence)) return `${at}.evidence`;
    if (finding.cites !== undefined && finding.cites !== null) {
      if (!Array.isArray(finding.cites)) return `${at}.cites`;
      const bad = finding.cites.findIndex(cite => !isCite(cite));
      if (bad !== -1) return `${at}.cites[${bad}]`;
    }
    if (!Array.isArray(finding.options) || finding.options.length === 0 || finding.options.length > OPTIONS_MAX) return `${at}.options`;
    const labels = new Set([ACCEPT_OPTION.label]);
    for (const [i, option] of finding.options.entries()) {
      const on = `${at}.options[${i}]`;
      if (!isPlainObject(option)) return on;
      const stray = Object.keys(option).find(key => !OPTION_KEYS.includes(key));
      if (stray !== undefined) return `${on}.${stray}`;
      if (!isLine(option.label) || labels.has(option.label.trim())) return `${on}.label`;
      labels.add(option.label.trim());
      if (!isText(option.description)) return `${on}.description`;
    }
    const recommended = finding.recommended;
    const pick = recommended === null || recommended === undefined || recommended === ACCEPT
      || (Number.isInteger(recommended) && recommended >= 0 && recommended < finding.options.length);
    if (!pick) return `${at}.recommended`;
    const recommends = recommended !== null && recommended !== undefined;
    if (recommends ? !isText(finding.reason) : finding.reason !== undefined && finding.reason !== null && typeof finding.reason !== 'string') {
      return `${at}.reason`;
    }
  }
  return null;
}

/** The findings by severity, most severe first, the list's own order kept within one. */
function order(findings) {
  return findings
    .map((finding, index) => ({ finding, index }))
    .sort((a, b) => SEVERITIES.indexOf(a.finding.severity) - SEVERITIES.indexOf(b.finding.severity) || a.index - b.index)
    .map(each => each.finding);
}

/** One finding as one question of the set, asked as `asked`; its cites and evidence are added from its cites. */
function questionOf(finding, declared, asked) {
  const title = finding.title.trim();
  const severity = sentence(finding.severity);
  const evidence = oneLine(finding.evidence);
  const recommends = finding.recommended !== null && finding.recommended !== undefined;
  const reason = recommends ? oneLine(finding.reason) : null;
  const choices = [
    ...finding.options.map((option, index) => ({
      id: `option-${index + 1}`, label: option.label.trim(), description: option.description.trim(), pick: index,
    })),
    { ...ACCEPT_OPTION, pick: ACCEPT },
  ];
  const options = choices.map(({ pick, ...option }) => (recommends && pick === finding.recommended
    ? { ...option, description: `${closed(option.description)} Recommended: ${reason}`, recommended: true }
    : option));
  return {
    id: `${declared}-${finding.id}`,
    header: headerOf(finding.id),
    question: `${asked}${FINDING_ASK}`,
    why: `${severity}: ${evidence}`,
    multi_select: false,
    options,
    details: detailsOf({ title, severity, evidence: finding.evidence.trim(), choices, recommended: recommends ? finding.recommended : null, reason }),
  };
}

/** The finding's full write-up, the text More details shows. */
function detailsOf({ title, severity, evidence, choices, recommended, reason }) {
  const lines = [`**${title}**`, '', `**Severity**: ${severity}`, '', `**Evidence**: ${evidence}`, '', '**Choices**'];
  for (const choice of choices) {
    const mark = recommended !== null && choice.pick === recommended ? ' (recommended)' : '';
    lines.push(`- **${choice.label}**${mark} — ${choice.description}`);
  }
  if (reason !== null) lines.push('', `**Why recommended**: ${reason}`);
  return lines.join('\n');
}

/** Text ending in a full stop, so a sentence can follow it. */
function closed(text) {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

function sentence(word) {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/**
 * Write the set to the patch file through the engine's publish path: the temp
 * opened exclusively, fsynced and renamed over the patch file. A failed write
 * removes only the temp it created and is a fallback, never a throw.
 */
function publish(set, file, runDir) {
  const tmp = `${file}.tmp`;
  let fd = null;
  let opened = false;
  try {
    fd = openTemp({ tmp, codes: TEMP_CODES });
    opened = true;
    fs.writeFileSync(fd, `${JSON.stringify(set, null, 2)}\n`, 'utf8');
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
  return { ok: true, file, errors: [], warnings: [] };
}

function fallback(warning) {
  return { ok: true, fallback: true, errors: [], warnings: [warning] };
}

function refuse(code, message) {
  return { ok: false, errors: [{ code, message: `${code}: ${message}` }], warnings: [] };
}

/** A finding's id as words, sentence case: `empty-upload` reads "Empty upload". */
function headerWords(id) {
  const words = id.split('-').join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * A finding's chip: its id as words, their leading whole words that fit, else
 * "Finding". The set's chips are then made distinct (`distinctHeaders`).
 */
function headerOf(id) {
  return clipHeader(headerWords(id), 'Finding');
}
