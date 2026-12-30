import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

import { ENGINE, ENGINE_DIR, FIXTURES, ROOT, codexEngine, codexRoot, freeze, freezePatch, maskRoot, reach, readState, scratch, scratchPlugin, sharedPlugin, run, sibling, variantRoot, verb, walkTo, write } from '../helpers.mjs';
import { shellPath, slashPath } from '../../plugins/maister/lib/shell-path.mjs';
import { conventionsShown, forgetConventionsShown, markConventionsShown } from '../../plugins/maister/skills/workflow-engine/scripts/lib/display-files.mjs';
import { BANNER_RELAY } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state.mjs';

// The brief a step reads before it runs: the facts the engine derives for it —
// how it runs, its guard, its attempt, its inputs filled in, the files it
// writes, the questions it asks under this run's driver, the checkpoint it
// feeds, its brief: data and the convention rows that apply — then the step's
// own section of the guide. Its one write is the start of a ready step
// (`run-status.test.mjs`); nothing else is written. Lines that would
// say only the default are left out, and a row that may apply later is named
// on one line rather than printed whole.

const DEFINITIONS = path.join(FIXTURES, 'definitions');
const NODE_BRIEF = path.join(DEFINITIONS, 'node-brief.yml');
const NODE_BRIEF_OVERLAY = path.join(DEFINITIONS, 'node-brief.overlay.yml');
const DEVELOPMENT = path.join(ENGINE_DIR, 'workflows/development.yml');
const SKILL = path.join(ENGINE_DIR, 'references/node-conventions.md');
const RULES = `rules: ${shellPath(SKILL)} § Node conventions`;
/** The line every brief opens with: the command that prints the engine skill whole. */
const engineSkill = (dir = ENGINE_DIR) => `engine skill: print it whole now with node ${shellPath(path.join(dir, 'scripts', 'workflow.mjs'))} reference --at=SKILL.md, unless it is in this context`;
const ENGINE_SKILL = engineSkill();
/** The line after it: the one-command form every call takes. */
const COMMANDS = 'commands: one per call, from the project root — no cd, chain or pipe; a patch as a here-string';
/** The line after that: plugin files are printed, and a patch file is never /dev/stdin. */
const FILES = 'plugin files: print them only with reference, never the file tool, sed or cat; a patch file is .state-patch.json beside the state file, never /dev/stdin';
/** The three lines every brief opens with. */
const OPENING = [ENGINE_SKILL, COMMANDS, FILES];
/** The asks line's tail, naming the section a node prints before its first question, by driver. */
const asksTail = section => ` — before the first, print reference --at='references/in-node-questions.md § ${section}'`;
const ASKS_TAIL = asksTail('In-node questions');
/** `text` as a regular expression matching it literally. */
const esc = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const REFUSALS = ['node-brief-state-unreadable', 'node-brief-not-a-run', 'node-brief-unknown-node'];
const RUN_PATH = '.maister/tasks/development/2026-01-05-sample';

/** The brief's lines from its `## ` header on, past the lines a brief may open with. */
function fromHeader(stdout) {
  const lines = stdout.split('\n');
  return lines.slice(lines.findIndex(line => line.startsWith('## ')));
}

function nodeBrief(state, node, engine = null) {
  const args = ['node-brief', `--state=${state}`, `--node=${node}`];
  return engine ? run(engine, args) : verb(args);
}

/** The convention rows of the engine skill, by their first cell, read the way a reader of the table reads them. */
function conventions(skill = SKILL) {
  // A Windows checkout gives `.md` files CRLF.
  const lines = fs.readFileSync(skill, 'utf8').split(/\r?\n/);
  const start = lines.indexOf('# Node conventions');
  const rows = {};
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('#')) break;
    if (!line.startsWith('|') || /^\|\s*-/.test(line) || line.startsWith('| Applies to')) continue;
    const cells = line.slice(1).replace(/\|\s*$/, '');
    const at = cells.indexOf('|');
    rows[cells.slice(0, at).trim()] = cells.slice(at + 1).trim();
  }
  return rows;
}

const row = key => `convention (${key}): ${conventions()[key]}`;
const LATER = 'convention (named by a revise, has a budget): see rules';

/** The closing patch skeleton a step's brief prints: its node entry, any summary keys beyond the four every step has, and the context keys it declares. */
const SUMMARY_KEYS = '"headline": "<one sentence, at most 220 characters>", "summary": "<what was found and what it means>", "decisions": [{"decision": "<…>", "by": "operator|run|audit|default"}], "risks": [{"risk": "<…>", "tag": "open|tradeoff|followup|stop|resolved|later"}]';
/** The steps after a step, which a `later` risk of it may name. */
const laterSteps = (...ids) => `later steps: ${ids.join(', ')} — the step a later risk names`;
const closing = (node, entry = '"status": "completed"', extra = '', context = '') => 'closing patch (fill each <…>;'
  + `${context && ' leave out a context key with nothing to record;'} never re-send workflow): `
  + `{"nodes": {"${node}": {${entry}}}, "node_summaries": {"${node}": {${SUMMARY_KEYS}${extra}}}${context && `, "context": {${context}}`}}`;

/** Every file under `dir`, by relative path, with its text: equal before and after means nothing was written. */
function snapshot(dir) {
  const files = {};
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath ?? entry.path, entry.name);
    files[path.relative(dir, file)] = fs.readFileSync(file, 'utf8');
  }
  return files;
}

function sampleRun(t, { overlays = [], options = { html_output: true } } = {}) {
  const sample = scratch(t);
  freeze(sample, { definition: NODE_BRIEF, overlays, orchestrator: { options } });
  return sample;
}

test('node-brief: a step of a fresh development run — the lines that always print, the empty and default ones omitted, the inputs filled in', t => {
  const dev = scratch(t);
  freeze(dev, { definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } });

  const gap = nodeBrief(dev.state, 'gap-analysis');
  assert.equal(gap.code, 0, gap.stderr);
  assert.equal(gap.stderr, '');
  const [header, slice] = [gap.stdout.slice(0, gap.stdout.indexOf('\n\n')), gap.stdout.slice(gap.stdout.indexOf('\n\n') + 2)];
  assert.deepEqual(header.split('\n'), [
    ...OPENING,
    '## Node: gap-analysis — Gap analysis',
    'runs: agent:gap-analyzer — Task tool as maister:gap-analyzer, model omit, effort omit (source: shipped default)',
    'say: right after launching, write this line, copied as printed, as text before any other tool call: "Gap analysis is running. Nothing needed from you; I\'ll continue when it finishes."',
    'with:',
    `- analysis: ${RUN_PATH}/analysis/codebase-analysis.md`,
    `- clarifications: ${RUN_PATH}/analysis/clarifications.md`,
    `- design_index: ${RUN_PATH}/analysis/design-context/INDEX.md`,
    '- task_description: Add a page',
    'writes:',
    `- gap: ${RUN_PATH}/analysis/gap-analysis.md`,
    `- scope: ${RUN_PATH}/analysis/scope-clarifications.md`,
    'records: has_reproducible_defect (bool), mockups_needed (bool), risk_level (enum: high, medium, low)',
    `asks (in session): scope-decisions${ASKS_TAIL}`,
    'feeds: gap-approval — continues: continue-past-analysis; revise: revise-gap-analysis → gap-analysis',
    'budget: 2 attempts — a prose rule; nothing enforces it',
    row('`agent:` step'),
    row('every step'),
    row('asks'),
    row('feeds a checkpoint'),
    LATER,
    closing('gap-analysis', '"status": "completed", "values": {"has_reproducible_defect": true|false, "mockups_needed": true|false, "risk_level": "high|medium|low"}', '',
      '"task_characteristics": {"has_reproducible_defect": true|false, "modifies_existing_code": true|false, "creates_new_entities": true|false, '
        + '"involves_data_operations": true|false, "ui_heavy": true|false}, "risk_level": "low|medium|high", "scope_expanded": true|false'),
    laterSteps('tdd-red', 'ui-mockups', 'specification', 'spec-audit', 'planning', 'implementation', 'tdd-green', 'verification-options', 'verification', 'e2e-verification', 'user-docs', 'finalization'),
    RULES,
  ]);
  assert.ok(slice.trim().length > 0 && !slice.startsWith('\n'), 'the section follows the one blank line');
  assert.doesNotMatch(header, /^when:/m, 'an unguarded step prints no when line');
  assert.doesNotMatch(header, /^attempt:/m, 'a first attempt nothing has run prints no attempt line');

  // A retry on its last budgeted attempt, with no revise behind it: the attempt
  // prints and the budget row prints whole; the revise row stays named, since
  // no recorded revise names the step.
  const before = fs.readFileSync(dev.state, 'utf8');
  const retried = before.replace(/(    gap-analysis: \{kind: [a-z]+, )status: pending/, '$1status: pending, attempt: 2');
  assert.notEqual(retried, before, 'the node line carries the attempt');
  fs.writeFileSync(dev.state, retried);
  const again = nodeBrief(dev.state, 'gap-analysis').stdout.split('\n');
  assert.ok(again.includes('attempt: 2 — pending'));
  assert.ok(again.includes(row('has a budget')), 'the last budgeted attempt prints the budget row');
  assert.ok(!again.includes(row('named by a revise')), 'a retry is no revise');
  assert.ok(again.includes('convention (named by a revise): see rules'));

  // A direct step that owes no companion, keeps its section, asks nothing and feeds no checkpoint, and declares only its explainer page: its header is its facts, the page with its writer, and the pointer.
  const finalization = nodeBrief(dev.state, 'finalization').stdout;
  const finalHeader = finalization.slice(0, finalization.indexOf('\n\n')).split('\n');
  assert.deepEqual(finalHeader.filter(line => !line.startsWith('- ')), [
    ...OPENING,
    '## Node: finalization — Finishing up',
    'runs: direct:finalization — inline',
    'with:',
    'writes:',
    'explainer: verification/change-explainer.html',
    'explainer writer: maister:explainer-writer, model omit, effort omit (source: shipped default) — the call that writes the page, as the `writes an explainer` row says; its prompt carries the step\'s run-context and this check script as check_script',
    row('every step'),
    row('writes an explainer'),
    closing('finalization', undefined, ', "absent": {"explainer": "<reason, only when not written>"}'),
    RULES,
  ]);

  // A guarded step: its guard as written, and a value no node has recorded yet.
  const red = nodeBrief(dev.state, 'tdd-red');
  assert.equal(red.code, 0, red.stderr);
  assert.match(red.stdout, /^when: \$\{gap-analysis\.values\.has_reproducible_defect\} — now not yet decidable$/m);
  reach(dev, { nodes: { 'gap-analysis': { status: 'completed', values: { has_reproducible_defect: true, mockups_needed: false, risk_level: 'low' } } } });
  assert.match(nodeBrief(dev.state, 'tdd-red').stdout, /^when: .* — now true$/m);
  assert.match(nodeBrief(dev.state, 'ui-mockups').stdout, /^when: .* — now false$/m);

  // No picker marker reaches a built-in's slice; the sample's draft section shows the rich text kept.
  for (const id of ['intake', 'specification', 'verification-options']) {
    assert.doesNotMatch(nodeBrief(dev.state, id).stdout, /rich-picker|plain-picker/, id);
  }
});

test('node-brief: an agent step is told to paste the context output whole, never piped through a filter', t => {
  const dev = scratch(t);
  freeze(dev, { definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } });
  const lines = nodeBrief(dev.state, 'gap-analysis').stdout.split('\n');
  const agentRow = lines.find(line => line.startsWith('convention (`agent:` step): '));
  assert.ok(agentRow, lines.join('\n'));
  assert.match(agentRow, /`prior-context --node` pasted whole and unedited/);
  assert.match(agentRow, /never piped through `head`, `sed` or any filter/);
});

test('node-brief: the exact brief of a step with brief: data, a renamed section and an owed page', t => {
  const sample = sampleRun(t);
  const result = nodeBrief(sample.state, 'draft');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
  const relative = path.relative(sample.root, sample.dir).split(path.sep).join('/');
  assert.equal(result.stdout, [
    ...OPENING,
    '## Node: draft — Drafting',
    'runs: direct:draft-notes — inline',
    'with:',
    '- audit_flag: null',
    '- deep: false',
    '- focus: (not recorded yet)',
    '- label: Focus: (not recorded yet)',
    `- sources: {"list":["plain",false],"notes":"${relative}/analysis/scope.md"}`,
    'missing: focus from scope — re-drive scope or record the value; never substitute one',
    'writes:',
    `- extras: ${relative}/drafts/extras.md — may be absent: Written only when the draft raises open questions. Not written, its reason goes on the summary: absent: {extras: <why>}`,
    `- notes: ${relative}/drafts/notes.md — page drawn by the engine: notes.html beside it`,
    `asks (in session): tone${ASKS_TAIL}`,
    'feeds: approval — continues: continue-to-audit, continue-to-wrap-up; revise: revise-draft → draft',
    'budget: 2 attempts — a prose rule; nothing enforces it',
    row('`direct:` step'),
    row('every step'),
    row('asks'),
    row('feeds a checkpoint'),
    LATER,
    `see: ${path.join(DEFINITIONS, 'node-brief.md')} § Embedded mode`,
    closing('draft', undefined, ', "absent": {"extras": "<reason, only when not written>"}, "recommends": {"option": "continue-to-audit|continue-to-wrap-up", "reason": "<one line>"}'),
    laterSteps('audit', 'wrap-up'),
    RULES,
    '',
    '**Does.** Write the notes from the scope. As a child run, *Embedded mode* applies.',
    '',
    '### Checks',
    '',
    'Read the notes back before completing.',
    '',
    '**Asks.**',
    '',
    'Each tone\'s option carries a sample sentence as its preview.',
    '',
    '**With question sets** (`tone`): in this step\'s one request. Default: a plain tone.',
    '',
    '**Without question sets** (`tone`): a plain tone, as the step\'s assumption.',
    '',
    '```',
    '## `not-a-heading`',
    '```',
    '',
    '**Budget.** Re-draft from the scope on the second attempt.',
    '',
  ].join('\n'));

  // An input set recommends its option; a recorded value fills its reference, inside text too.
  write(sample, {
    orchestrator: { options: { inputs: { audit: 'yes' } } },
    nodes: { scope: { status: 'completed', values: { wants_audit: true, focus: 'narrow' } } },
  });
  const set = nodeBrief(sample.state, 'draft').stdout;
  assert.match(set, /^recommends: audit_flag = yes → continue-to-audit$/m);
  assert.doesNotMatch(nodeBrief(sampleRun(t).state, 'draft').stdout, /^recommends:/m, 'an unset input recommends nothing, and says nothing');
  assert.match(set, /^- focus: narrow$/m);
  assert.match(set, /^- label: Focus: narrow$/m);
  assert.doesNotMatch(set, /^missing:/m, 'a recorded value is missing no longer');
});

test('node-brief: every rule a step of a built-in can trigger reaches it — the four that must print whole wherever they apply', t => {
  const always = { agent: '`agent:` step', skill: '`skill:` step', workflow: '`workflow:` step' };
  const required = { research: { question: 'A question' }, 'mockup-studio': { note: 'Draw the settings page' }, 'second-check': {} };
  for (const name of ['development', 'migration', 'mockup-studio', 'performance', 'product-design', 'research', 'second-check']) {
    const run = scratch(t, { type: name });
    const graph = freeze(run, { definition: path.join(ENGINE_DIR, 'workflows', `${name}.yml`), inputs: required[name] ?? { task_description: 'A task' }, orchestrator: { options: { html_output: true } } });
    for (const node of graph.nodes.filter(each => each.type !== 'gate')) {
      const text = nodeBrief(run.state, node.id).stdout;
      const header = text.slice(0, text.indexOf('\n\n')).split('\n');
      const has = key => header.includes(row(key));
      const where = `${name}/${node.id}`;
      const scheme = node.uses.slice(0, node.uses.indexOf(':'));
      if (always[scheme]) assert.ok(has(always[scheme]), `${where}: its scheme's row`);
      if (header.some(line => /^(writes|records):/.test(line))) assert.ok(has('every step'), `${where}: the artifact self-check`);
      if (header.some(line => line.startsWith('asks ('))) assert.ok(has('asks'), `${where}: the answer-recording rule`);
      if (header.some(line => line.startsWith('feeds: '))) assert.ok(has('feeds a checkpoint'), `${where}: the summary contract`);
      for (const key of ['named by a revise', 'has a budget']) {
        const named = header.some(line => /^convention \(.*\): see rules$/.test(line) && line.includes(key));
        assert.ok(!(has(key) && named), `${where}: ${key} printed and named both`);
      }
      assert.equal(header.at(-1), RULES, `${where}: the pointer closes the header`);
    }
  }
});

test('node-brief: a step run in the main session is told where its throwaway files go, never a fixed /tmp', t => {
  const run = scratch(t, { type: 'research' });
  freeze(run, { definition: path.join(ENGINE_DIR, 'workflows', 'research.yml'), inputs: { question: 'A question' } });
  const text = nodeBrief(run.state, 'research-foundation').stdout;
  const line = text.split('\n').find(each => each.startsWith('convention (every step): '));
  assert.ok(line, text);
  assert.match(line, /throwaway file .* goes in the directory `scratch-dir --for=<what it holds> --state=<state>` makes, inside the run and ignored by git; never the system temp directory or a literal `\/tmp` path/);
  assert.doesNotMatch(line, /mktemp|TMPDIR/);
});

test('node-brief: the asks line follows the driver — in session, in a question set, or the Without line nobody is asked', t => {
  const sample = sampleRun(t);
  write(sample, { orchestrator: { driver: { kind: 'cockpit', features: ['question-sets'] } } });
  assert.match(nodeBrief(sample.state, 'draft').stdout, new RegExp(`^asks \\(question sets\\): tone${esc(asksTail('When a question suspends'))}$`, 'm'));

  // Nobody can be asked: one line, pointing at the Without line the section carries, never a second copy of the default.
  write(sample, { orchestrator: { driver: { kind: 'dispatch' } } });
  const driven = nodeBrief(sample.state, 'draft').stdout;
  assert.match(driven, new RegExp(`^asks \\(nobody can be asked\\): tone — the Without line of each applies${esc(asksTail('When nobody can be asked'))}$`, 'm'));
  assert.doesNotMatch(driven, /not asked — default/);
  assert.match(driven, /^\*\*Without question sets\*\* \(`tone`\): a plain tone/m, 'the slice carries the default');

  const dev = scratch(t);
  freeze(dev, { definition: DEVELOPMENT, inputs: { task_description: 'Add a page' }, orchestrator: { driver: { kind: 'dispatch' } } });
  assert.match(nodeBrief(dev.state, 'specification').stdout,
    new RegExp(`^asks \\(nobody can be asked\\): technical-questions, user-story, specification-requirements — the Without line of each applies${esc(asksTail('When nobody can be asked'))}$`, 'm'));
});

test('node-brief: the revise row prints whole only while a recorded revise names the step', t => {
  const sample = sampleRun(t);
  write(sample, { nodes: { scope: { status: 'completed', values: { wants_audit: false, focus: 'narrow' } } } });
  write(sample, { nodes: { draft: { status: 'completed' } }, node_summaries: { draft: { summary: 'Drafted the notes.' } } });
  assert.ok(nodeBrief(sample.state, 'draft').stdout.split('\n').includes(LATER), 'before a revise, both rows are named');

  const revised = verb(['gate-revise', `--state=${sample.state}`, '--node=approval', '--option=revise-draft'], { note: 'Shorten the notes' });
  assert.equal(revised.code, 0, revised.stderr);
  const after = nodeBrief(sample.state, 'draft').stdout.split('\n');
  assert.ok(after.includes('attempt: 2 — pending'));
  for (const key of ['named by a revise', 'has a budget']) assert.ok(after.includes(row(key)), key);
  assert.ok(!after.some(line => /^convention \(.*\): see rules$/.test(line)), 'no row is left to name');
  // Another step of the run is not the one the revise names.
  assert.doesNotMatch(nodeBrief(sample.state, 'scope').stdout, /^convention \(named by a revise\): [^s]/m);
});

test('node-brief: every brief that prints stamps display/brief.json — a gate, a step not ready, a started one — each stamp after the last', t => {
  const sample = sampleRun(t);
  const file = path.join(sample.dir, 'display', 'brief.json');
  const seen = [];
  for (const [node, kind] of [['approval', 'gate'], ['audit', 'step'], ['approval', 'gate'], ['scope', 'step']]) {
    const result = nodeBrief(sample.state, node);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stderr, '', 'a stamp written is no warning');
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual({ ...doc, printed: undefined }, { version: 1, node, title: doc.title, kind, printed: undefined });
    assert.equal(typeof doc.title, 'string');
    assert.match(doc.printed, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    seen.push(doc.printed);
  }
  for (let at = 1; at < seen.length; at += 1) assert.ok(seen[at] > seen[at - 1], `${seen[at]} after ${seen[at - 1]}`);
  // A refused brief leaves the stamp where it was.
  assert.equal(nodeBrief(sample.state, 'nope').code, 1);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).printed, seen.at(-1));
});

test('node-brief: a gate points at gate-brief unless its section carries an exception', t => {
  const sample = sampleRun(t);
  const plain = nodeBrief(sample.state, 'approval');
  assert.equal(plain.code, 0, plain.stderr);
  assert.equal(plain.stdout, [
    ...OPENING,
    '## Gate: approval — Approval',
    'closes: draft',
    'options: continue-to-audit (continue), continue-to-wrap-up (continue), revise-draft (revise → draft), stop-here (stop)',
    row('gate'),
    RULES,
    '',
    `ask it: gate-brief --state=${shellPath(sample.state)} --node=approval --ask --picker=rich`,
    '',
  ].join('\n'));

  const excepted = nodeBrief(sample.state, 'audit-approval');
  assert.equal(excepted.code, 0, excepted.stderr);
  assert.equal(excepted.stdout, [
    ...OPENING,
    '## Gate: audit-approval — Audit approval',
    'when: ${approval.values.audit_enabled} — now not yet decidable',
    'closes: audit',
    'options: continue-to-wrap-up (continue), revise-draft (revise → draft), stop-here (stop)',
    row('gate'),
    RULES,
    '',
    `ask it: gate-brief --state=${shellPath(sample.state)} --node=audit-approval --ask --picker=rich`,
    '',
    '**Exception.** Ask it even when the audit found nothing, so the operator sees the audit ran.',
    '',
  ].join('\n'));
});

test('node-brief: a section-less step runs from the conventions; an added step is sliced from its overlay\'s guide', t => {
  const sample = sampleRun(t, { overlays: [NODE_BRIEF_OVERLAY] });
  const wrap = nodeBrief(sample.state, 'wrap-up');
  assert.equal(wrap.code, 0, wrap.stderr);
  assert.ok(wrap.stdout.endsWith(`${RULES}\n\nsection: none — the conventions above apply\n`), wrap.stdout);

  const polish = nodeBrief(sample.state, 'polish');
  assert.equal(polish.code, 0, polish.stderr);
  assert.ok(polish.stdout.endsWith(`${RULES}\n\n**Does.** Polish the notes the draft wrote.\n`), polish.stdout);
  // The gate it was placed before now closes both.
  assert.match(nodeBrief(sample.state, 'approval').stdout, /^closes: draft, polish$/m);
  assert.match(polish.stdout, /^feeds: approval — continues: continue-to-audit, continue-to-wrap-up; revise: revise-draft → draft$/m);
});

// The ways on a drift warning names, whichever verb prints it.
const driftClause = run => ` — no verb re-freezes: put back ${readState(run).workflow.source} or start a new run; never revert a person's edit unasked`;

test('node-brief: graph drift and an unread definition warn and still print; unread conventions point at the rules', t => {
  // A copy of the fixture, frozen, then changed: the header follows the definition as it now reads.
  const drifted = scratch(t, { type: 'node-brief', name: '2026-01-05-drift' });
  for (const name of ['node-brief.yml', 'node-brief.md']) fs.copyFileSync(path.join(DEFINITIONS, name), path.join(drifted.root, name));
  const definition = path.join(drifted.root, 'node-brief.yml');
  freeze(drifted, { definition });
  fs.writeFileSync(definition, fs.readFileSync(definition, 'utf8').replace('notes: "${draft.artifacts.notes}"', 'notes: "${draft.artifacts.notes}"\n      strict: true'));
  const drift = nodeBrief(drifted.state, 'audit');
  assert.equal(drift.code, 0, drift.stderr);
  assert.match(drift.stderr, /^warning: node-brief-graph-drift: [^\n]+\n$/);
  assert.ok(drift.stderr.includes(driftClause(drifted) + '\n'), 'the warning ends with the no-re-freeze clause');
  assert.match(drift.stdout, /^- strict: true$/m);

  fs.rmSync(definition);
  const unread = nodeBrief(drifted.state, 'draft');
  assert.equal(unread.code, 0, unread.stderr);
  assert.equal(unread.stderr, `warning: node-brief-definition-unread: ${drifted.state}\n`);
  assert.match(unread.stdout, /^engine skill: .*\ncommands: .*\nplugin files: .*\n## Node: draft — Draft\nruns: direct — inline\nconvention \(`direct:` step\): /, 'unread, every row of its scheme prints whole');
  assert.ok(unread.stdout.endsWith(`${RULES}\n\nsection: unknown — the definition this run froze cannot be re-read\n`), unread.stdout);

  // A plugin whose skill has lost the conventions table: one line points at the rules instead.
  const engine = scratchPlugin(t);
  const skill = path.join(path.dirname(path.dirname(engine)), 'references/node-conventions.md');
  fs.writeFileSync(skill, fs.readFileSync(skill, 'utf8').replace('# Node conventions', '# Conventions elsewhere'));
  const sample = sampleRun(t);
  const blind = nodeBrief(sample.state, 'draft', engine);
  assert.equal(blind.code, 0, blind.stderr);
  assert.equal(blind.stderr, `warning: node-brief-conventions-unread: ${skill}\n`);
  assert.match(blind.stdout, /^convention: see rules$/m);
  assert.doesNotMatch(blind.stdout, /^convention \(/m);
});

test('node-brief: three refusals and the usage errors, none of which writes a file; the codes agree everywhere', t => {
  const sample = sampleRun(t);
  // gate-brief writes a panel under display/; the snapshot, display/ included, shows node-brief writes nothing.
  const before = snapshot(sample.root);

  const missing = verb(['node-brief', `--state=${path.join(sample.dir, 'absent.yml')}`, '--node=draft']);
  const other = sibling(sample, { type: 'development', name: '2026-01-06-other' });
  fs.writeFileSync(other.state, 'orchestrator:\n  started_phase: null\n');
  const notRun = nodeBrief(other.state, 'draft');
  const unknown = nodeBrief(sample.state, 'nope');
  const held = nodeBrief(sample.state, 'held-approval');
  for (const [result, code] of [[missing, REFUSALS[0]], [notRun, REFUSALS[1]], [unknown, REFUSALS[2]], [held, REFUSALS[2]]]) {
    assert.equal(result.code, 1, result.stderr);
    assert.equal(result.stdout, '');
    assert.ok(result.stderr.startsWith(`${code}: `), result.stderr);
  }

  for (const [args, message] of [
    [['node-brief', '--node=draft'], 'node-brief needs --state'],
    [['node-brief', `--state=${sample.state}`], 'node-brief needs --node'],
    [['node-brief', `--state=${sample.state}`, '--node=draft', '--json'], 'takes no --json flag'],
  ]) {
    const result = verb(args);
    assert.equal(result.code, 2, result.stderr);
    assert.equal(result.stdout, '');
    assert.ok(result.stderr.includes(message), result.stderr);
  }

  // A refusal writes nothing at all, the display's brief stamp included.
  const refused = snapshot(sample.root);
  delete refused[path.join('.maister', 'tasks', 'development', '2026-01-06-other', 'orchestrator-state.yml')];
  assert.deepEqual(refused, before);

  // None of these is a step ready to start, so briefing them writes nothing but the brief stamp.
  const stamp = path.join(path.relative(sample.root, sample.dir), 'display', 'brief.json');
  for (const node of ['draft', 'approval', 'audit', 'audit-approval', 'wrap-up']) {
    assert.equal(nodeBrief(sample.state, node).code, 0, node);
  }
  const after = snapshot(sample.root);
  delete after[path.join('.maister', 'tasks', 'development', '2026-01-06-other', 'orchestrator-state.yml')];
  assert.ok(Object.hasOwn(after, stamp), 'every brief that printed stamps display/brief.json');
  delete after[stamp];
  assert.deepEqual(after, before);
  // The one write a brief makes: the start of the step ready to run.
  assert.equal(nodeBrief(sample.state, 'scope').code, 0);
  assert.notDeepEqual(snapshot(sample.root), after, 'briefing the ready step records its start');
  assert.ok(Object.keys(before).some(file => file.includes(`${path.sep}display${path.sep}`)), 'the snapshot covers the run\'s display files');
  assert.ok(!fs.existsSync(path.join(sample.dir, 'display', 'next.json')), 'no gate panel is written');

  const source = fs.readFileSync(path.join(ENGINE_DIR, 'scripts/lib/node-brief.mjs'), 'utf8');
  const raised = new Set([...source.matchAll(/refuse\('(node-brief-[a-z-]+)'/g)].map(match => match[1]));
  assert.deepEqual([...raised].sort(), [...REFUSALS].sort());
  const header = source.slice(0, source.indexOf('\nimport '));
  assert.doesNotMatch(header, /docs\//, 'the header cites no file under docs/');
  const skill = fs.readFileSync(path.join(ENGINE_DIR, 'references/verbs.md'), 'utf8');
  for (const code of [...REFUSALS, 'node-brief-graph-drift', 'node-brief-definition-unread', 'node-brief-conventions-unread', 'node-brief-start-unrecorded']) {
    assert.ok(header.includes(`\`${code}\``), `the module header does not list ${code}`);
  }
  for (const code of REFUSALS) {
    const tableRow = skill.split('\n').find(line => line.startsWith('|') && line.includes(`\`${code}\``));
    assert.ok(tableRow, `no refusal row names ${code}`);
    assert.ok(tableRow.length > 160, `the row for ${code} is too short to tell an operator what to do`);
  }
});

/** A scratch project holding copies of the node-brief sample, its guide passed through `guide`, and any extra files. */
function copiedSample(t, { guide = text => text, files = {} } = {}) {
  const sample = scratch(t);
  fs.copyFileSync(NODE_BRIEF, path.join(sample.root, 'node-brief.yml'));
  fs.writeFileSync(path.join(sample.root, 'node-brief.md'), guide(fs.readFileSync(path.join(DEFINITIONS, 'node-brief.md'), 'utf8')));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(sample.root, name), text);
  return sample;
}

test('node-brief: recommends compares the filled-in value as text, so a bool true finds "true"; an unmapped value leaves it to the section', t => {
  const overlay = 'extends: node-brief.yml\nbrief:\n  draft:\n    recommends:\n      deep:\n        "true": continue-to-audit\n';
  const sample = copiedSample(t, { files: { 'rec.overlay.yml': overlay } });
  freeze(sample, { definition: path.join(sample.root, 'node-brief.yml'), overlays: [path.join(sample.root, 'rec.overlay.yml')] });

  const unmapped = nodeBrief(sample.state, 'draft');
  assert.equal(unmapped.code, 0, unmapped.stderr);
  assert.match(unmapped.stdout, /^recommends: deep = false — the section decides$/m);
  assert.doesNotMatch(unmapped.stdout, /^recommends: audit_flag/m, 'the overlay\'s recommends replaces the base\'s');

  write(sample, { orchestrator: { options: { inputs: { deep: true } } } });
  const mapped = nodeBrief(sample.state, 'draft');
  assert.match(mapped.stdout, /^- deep: true$/m);
  assert.match(mapped.stdout, /^recommends: deep = true → continue-to-audit$/m);
});

test('node-brief: a brief: block that only a profile carries reaches the brief when that profile is frozen', t => {
  const overlay = 'extends: node-brief.yml\nprofiles:\n  lean:\n    brief:\n      draft:\n        budget: 5\n';
  const plain = copiedSample(t, { files: { 'lean.overlay.yml': overlay } });
  freeze(plain, { definition: path.join(plain.root, 'node-brief.yml'), overlays: [path.join(plain.root, 'lean.overlay.yml')] });
  assert.match(nodeBrief(plain.state, 'draft').stdout, /^budget: 2 attempts — a prose rule; nothing enforces it$/m);

  const lean = copiedSample(t, { files: { 'lean.overlay.yml': overlay } });
  freeze(lean, { definition: path.join(lean.root, 'node-brief.yml'), overlays: [path.join(lean.root, 'lean.overlay.yml')], profile: 'lean' });
  const result = nodeBrief(lean.state, 'draft');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^budget: 5 attempts — a prose rule; nothing enforces it$/m);
  assert.match(result.stdout, / — may be absent: Written only when the draft raises open questions\. Not written, its reason goes on the summary: absent: \{extras: <why>\}$/m, 'the base\'s other brief: keys stay');
});

test('node-brief: a CRLF guide gives the same brief as its LF copy, see: line included, with no CR in it', t => {
  // Each copy is converted from whatever the checkout holds, CRLF on Windows included.
  const lf = copiedSample(t, { guide: text => text.replace(/\r\n/g, '\n') });
  const crlf = copiedSample(t, { guide: text => text.replace(/\r?\n/g, '\r\n') });
  for (const each of [lf, crlf]) freeze(each, { definition: path.join(each.root, 'node-brief.yml'), orchestrator: { options: { html_output: true } } });
  for (const node of ['scope', 'draft', 'audit-approval']) {
    const [a, b] = [nodeBrief(lf.state, node), nodeBrief(crlf.state, node)];
    assert.equal(b.code, 0, b.stderr);
    assert.ok(!b.stdout.includes('\r'), node);
    assert.equal(maskRoot(b.stdout, crlf.root), maskRoot(a.stdout, lf.root), node);
  }
  assert.match(nodeBrief(crlf.state, 'draft').stdout, /^see: .+ § Embedded mode$/m);
});

test('node-brief: a plain-picker passage at the end of a section is dropped there and never reaches the next node\'s slice', t => {
  const baseline = copiedSample(t);
  const edited = copiedSample(t, {
    guide: text => text
      // Unclosed when the section ends: dropped through the end of `scope`.
      .replace('## `draft-notes`', '<!-- plain-picker\nThe question lists each focus.\n\n## `draft-notes`')
      // Closed as the section's last lines: dropped with the blank line before it.
      .replace('## `approval`', '<!-- plain-picker\nA plain list of tones.\n-->\n\n## `approval`'),
  });
  for (const each of [baseline, edited]) freeze(each, { definition: path.join(each.root, 'node-brief.yml') });

  const scope = nodeBrief(edited.state, 'scope');
  assert.equal(scope.code, 0, scope.stderr);
  assert.ok(scope.stdout.endsWith(`${RULES}\n\n**Does.** Settle what the note covers and record \`wants_audit\` and \`focus\`.\n`), scope.stdout);
  assert.equal(maskRoot(nodeBrief(edited.state, 'draft').stdout, edited.root), maskRoot(nodeBrief(baseline.state, 'draft').stdout, baseline.root));
  assert.doesNotMatch(nodeBrief(edited.state, 'draft').stdout, /plain-picker|each focus|plain list of tones/);
});

test('node-brief: a recommended option prints only when it is a continue of a gate the step feeds', t => {
  const overlay = 'extends: node-brief.yml\nbrief:\n  draft:\n    recommends:\n      audit_flag:\n        "yes": revise-draft\n        "no": continue-to-wrap-up\n';
  const sample = copiedSample(t, { files: { 'odd.overlay.yml': overlay } });
  freeze(sample, { definition: path.join(sample.root, 'node-brief.yml'), overlays: [path.join(sample.root, 'odd.overlay.yml')] });

  write(sample, { orchestrator: { options: { inputs: { audit: 'yes' } } } });
  assert.doesNotMatch(nodeBrief(sample.state, 'draft').stdout, /^recommends:/m, 'a revise option is no continue: nothing is printed for it');
  write(sample, { orchestrator: { options: { inputs: { audit: 'no' } } } });
  assert.match(nodeBrief(sample.state, 'draft').stdout, /^recommends: audit_flag = no → continue-to-wrap-up$/m);
});

test('node-brief: a node drift removed says so in its own words, apart from an unread definition', t => {
  const sample = copiedSample(t);
  const definition = path.join(sample.root, 'node-brief.yml');
  freeze(sample, { definition });
  const text = fs.readFileSync(definition, 'utf8');
  fs.writeFileSync(definition, text.slice(0, text.indexOf('\n  wrap-up:\n') + 1));

  const gone = nodeBrief(sample.state, 'wrap-up');
  assert.equal(gone.code, 0, gone.stderr);
  assert.match(gone.stderr, /^warning: node-brief-node-gone: wrap-up is not in the definition as it reads now; /m);
  assert.doesNotMatch(gone.stderr, /node-brief-definition-unread/);
  assert.ok(gone.stdout.endsWith('\n\nsection: unknown — the node is not in the definition as it reads now\n'), gone.stdout);

  const source = fs.readFileSync(path.join(ENGINE_DIR, 'scripts/lib/node-brief.mjs'), 'utf8');
  assert.ok(source.slice(0, source.indexOf('\nimport ')).includes('`node-brief-node-gone`'), 'the module header lists the warning');
});

test('node-brief: a heading is hashes then a space, and a fenced heading names no shared section', t => {
  const sample = copiedSample(t, {
    guide: text => text
      .replace('record `wants_audit` and `focus`.', 'record `wants_audit` and `focus`.\n\n#tag stays text, so the section goes on.\n\nScope is done.')
      .replace('As a child run, *Embedded mode* applies.', 'As a child run, *Embedded mode* applies; *Fenced only* is an example.')
      .replace('```\n## `not-a-heading`\n```', '```\n## `not-a-heading`\n## Fenced only\n```'),
  });
  freeze(sample, { definition: path.join(sample.root, 'node-brief.yml') });

  const scope = nodeBrief(sample.state, 'scope');
  assert.equal(scope.code, 0, scope.stderr);
  assert.ok(scope.stdout.endsWith('#tag stays text, so the section goes on.\n\nScope is done.\n'), scope.stdout);

  const draft = nodeBrief(sample.state, 'draft').stdout;
  assert.match(draft, /^see: .+ § Embedded mode$/m);
  assert.doesNotMatch(draft, /§ Fenced only/, 'a heading inside a fence is no shared section');
});

test('node-brief: a path holding a space is quoted on the rules line and in the gate-brief call', async t => {
  const { nodeBrief: render } = await import('../../plugins/maister/skills/workflow-engine/scripts/lib/node-brief.mjs');
  const sample = scratch(t, { name: '2026-01-05-a sample' });
  freeze(sample, { definition: NODE_BRIEF });
  const rules = path.join(sample.root, 'plugin dir', 'references', 'node-conventions.md');

  const gate = render({ state: sample.state, node: 'approval', rules: `${rules} § Node conventions` });
  assert.equal(gate.ok, true);
  assert.match(gate.text, new RegExp(`^rules: '${slashPath(rules).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}' § Node conventions$`, 'm'));
  assert.ok(gate.text.split('\n').includes(`ask it: gate-brief --state='${slashPath(path.resolve(sample.state))}' --node=approval --ask --picker=rich`), gate.text);

  // A path without one stays bare, as the built-in pointer prints.
  assert.match(nodeBrief(scratchRun(t).state, 'draft').stdout, new RegExp(`^${RULES.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));
});

/** A frozen run of the node-brief sample in a path without a space. */
function scratchRun(t) {
  const sample = scratch(t);
  freeze(sample, { definition: NODE_BRIEF });
  return sample;
}

test('node-brief: a dispatched node prints its dir: filled in, as its with: values are', t => {
  const overlay = 'extends: node-brief.yml\nadd:\n  remote:\n    uses: workflow:node-brief\n    dir: "members/${scope.values.focus}"\n    needs: [scope]\n    before: [draft]\n';
  const sample = copiedSample(t, { files: { 'dir.overlay.yml': overlay } });
  // A dir: node makes the graph a chain, which starts only under a driver that dispatches it.
  freeze(sample, { definition: path.join(sample.root, 'node-brief.yml'), overlays: [path.join(sample.root, 'dir.overlay.yml')], orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } });

  assert.match(nodeBrief(sample.state, 'remote').stdout, /^runs: workflow:node-brief — dispatched to members\/\(not recorded yet\)$/m);
  write(sample, { nodes: { scope: { status: 'completed', values: { wants_audit: false, focus: 'narrow' } } } });
  assert.match(nodeBrief(sample.state, 'remote').stdout, /^runs: workflow:node-brief — dispatched to members\/narrow$/m);
});

test('node-brief: an agent step\'s runs line carries the model and effort the run froze, for the host the plugin ships for', t => {
  const dev = scratch(t);
  const config = path.join(dev.root, '.maister', 'config.yml');
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, [
    'subagents:',
    '  agents:',
    '    gap-analyzer: { tier: standard }',
    '  workflows:',
    '    development:',
    '      nodes:',
    '        gap-analysis: { agents: { gap-analyzer: { tier: deep, effort: high } } }',
    '',
  ].join('\n'));
  const { patch } = freezePatch({ definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } });
  const frozen = verb(['write-state', `--state=${dev.state}`], patch, { CLAUDE_PROJECT_DIR: dev.root });
  assert.equal(frozen.code, 0, frozen.stderr);

  const runsOf = result => result.stdout.split('\n').find(line => line.startsWith('runs:'));
  const claude = nodeBrief(dev.state, 'gap-analysis');
  assert.equal(claude.code, 0, claude.stderr);
  assert.equal(runsOf(claude), 'runs: agent:gap-analyzer — Task tool as maister:gap-analyzer, model opus, effort high (source: project workflows.development.nodes.gap-analysis.agents.gap-analyzer, tier deep)');

  // The Copilot build is made at test time, so the same run's brief names Copilot's model id.
  const copilot = run(path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs'), ['node-brief', `--state=${dev.state}`, '--node=gap-analysis']);
  assert.equal(copilot.code, 0, copilot.stderr);
  assert.equal(runsOf(copilot), 'runs: agent:gap-analyzer — Task tool as maister:gap-analyzer, model claude-opus-5.5, effort high (source: project workflows.development.nodes.gap-analysis.agents.gap-analyzer, tier deep)');

  // A direct or skill step's runs line is as it was.
  assert.equal(runsOf(nodeBrief(dev.state, 'finalization')), 'runs: direct:finalization — inline');
});

test('node-brief: asked in session on Copilot, a step that asks names the question-set command with the run\'s real paths', t => {
  // The run is frozen through the Copilot build, so its delegation records the Copilot host.
  const dev = scratch(t);
  const copilotEngine = path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs');
  const frozen = run(copilotEngine, ['write-state', `--state=${dev.state}`], freezePatch({ definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } }).patch);
  assert.equal(frozen.code, 0, frozen.stderr);
  // A run frozen on Claude Code, for the brief Claude Code prints.
  const claudeRun = scratch(t, { name: '2026-01-05-claude' });
  freeze(claudeRun, { definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } });
  const patch = shellPath(path.join(dev.dir, '.state-patch.json'));
  const askWith = node => 'ask with: write each question set to ' + patch + ' as the in-node questions reference shapes it, then run node '
    + shellPath(copilotEngine) + ' gate-brief --state=' + shellPath(path.resolve(dev.state)) + ' --node=' + node + ' --ask --patch-file=' + patch
    + ' and pass the question it prints to the question tool whole, its requestedSchema\'s type and required included — never compose the form yourself';

  for (const node of ['gap-analysis', 'verification-options']) {
    const lines = nodeBrief(dev.state, node, copilotEngine).stdout.split('\n');
    const at = lines.findIndex(line => line.startsWith('asks (in session): '));
    assert.ok(at > 0, node);
    assert.equal(lines[at + 1], askWith(node), `${node}: the line follows the asks line`);
    // Claude Code's picker is composed in the session: its brief names no command.
    assert.ok(!nodeBrief(claudeRun.state, node).stdout.includes('ask with:'), `${node}: no line on Claude Code`);
  }
  // A step that asks nothing gets no line.
  for (const node of ['implementation', 'finalization']) assert.ok(!nodeBrief(dev.state, node, copilotEngine).stdout.includes('ask with:'), node);

  // Nobody can be asked, or a cockpit asks the sets: no command to run in session.
  write(dev, { orchestrator: { driver: { kind: 'dispatch' } } });
  assert.ok(!nodeBrief(dev.state, 'gap-analysis', copilotEngine).stdout.includes('ask with:'));
  write(dev, { orchestrator: { driver: { kind: 'cockpit', features: ['question-sets'] } } });
  assert.ok(!nodeBrief(dev.state, 'gap-analysis', copilotEngine).stdout.includes('ask with:'));
});

test('node-brief: the closing patch skeleton names the exact keys, and no gate or child run gets one', t => {
  const dev = scratch(t);
  freeze(dev, { definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } });
  const lines = id => nodeBrief(dev.state, id).stdout.split('\n');
  const skeleton = lines('gap-analysis').find(line => line.startsWith('closing patch'));
  const json = JSON.parse(skeleton.slice(skeleton.indexOf('{')).replace(/true\|false/g, 'true'));
  assert.deepEqual(Object.keys(json), ['nodes', 'node_summaries', 'context'], 'nodes, summaries and the declared context at the top level, never workflow');
  assert.deepEqual(Object.keys(json.nodes['gap-analysis']), ['status', 'values']);
  assert.deepEqual(Object.keys(json.node_summaries['gap-analysis']), ['headline', 'summary', 'decisions', 'risks']);
  assert.ok(!lines('gap-approval').some(line => line.startsWith('closing patch')), 'a gate is closed from gate-brief');
  const sample = scratch(t);
  freeze(sample);
  const child = nodeBrief(sample.state, 'research');
  assert.equal(child.code, 0, child.stderr);
  assert.doesNotMatch(child.stdout, /^closing patch/m, 'a child run\'s outcome is mapped, not written from a skeleton');
});

test('node-brief: the last step\'s closing patch carries task.status completed only when nothing else is owed', t => {
  const TASK = ', "task": {"status": "completed"}}';
  const patchOf = (run, node) => {
    const result = nodeBrief(run.state, node);
    assert.equal(result.code, 0, result.stderr);
    return result.stdout.split('\n').find(line => line.startsWith('closing patch'));
  };
  // Every other node ended and no choice is held: the patch closes the run.
  const last = sampleRun(t);
  reach(last, { nodes: { 'audit-approval': { status: 'completed' } } });
  assert.ok(patchOf(last, 'wrap-up').endsWith(`]}}${TASK}`), patchOf(last, 'wrap-up'));
  // A step with a node still to run after it closes nothing.
  const early = sampleRun(t);
  assert.ok(!patchOf(early, 'scope').includes('"task"'));
  const dispatched = sampleRun(t);
  reach(dispatched, { nodes: { 'audit-approval': { status: 'completed' } }, orchestrator: { driver: { kind: 'dispatch' } } });
  // A dispatched run is recorded finished by the same patch: its close-out follows it.
  assert.ok(patchOf(dispatched, 'wrap-up').endsWith(`]}}${TASK}`), patchOf(dispatched, 'wrap-up'));
});

test('node-brief: a step whose page the engine draws marks the write and names no writer\'s call; with pages off it marks none', t => {
  const dev = scratch(t);
  freeze(dev, { definition: DEVELOPMENT, inputs: { task_description: 'Add a page' }, orchestrator: { options: { html_output: true } } });
  const pages = { specification: 'implementation/spec.md', planning: 'implementation/implementation-plan.md', verification: 'verification/implementation-verification.md' };
  for (const [node, md] of Object.entries(pages)) {
    const brief = nodeBrief(dev.state, node);
    assert.equal(brief.code, 0, brief.stderr);
    const lines = brief.stdout.split('\n');
    assert.ok(lines.some(line => line.startsWith('- ') && line.includes(md) && line.includes(`page drawn by the engine: ${path.basename(md, '.md')}.html beside it`)), node);
    assert.ok(!lines.some(line => /^companion writer:|^- (html|md_path): /.test(line)), `${node} names no writer's call`);
    // No writer of the step reads the style guide: the run context's html line reads off.
    const context = verb(['run-context', `--state=${dev.state}`, `--node=${node}`]);
    assert.equal(context.code, 0, context.stderr);
    assert.ok(context.stdout.split('\n').includes('html: off'), node);
  }

  const off = scratch(t);
  freeze(off, { definition: DEVELOPMENT, inputs: { task_description: 'Add a page' }, orchestrator: { options: { html_output: false } } });
  for (const node of ['specification', 'planning']) assert.doesNotMatch(nodeBrief(off.state, node).stdout, /page drawn by the engine/, node);
});

test('node-brief: a session is shown each convention row whole once, and again after a resume or a compaction', t => {
  const dev = scratch(t);
  freeze(dev, { definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } });
  // Run from the project, the session's folder, where its markers sit.
  const as = session => node => verb(['node-brief', `--state=${dev.state}`, `--node=${node}`], undefined, session ? { CLAUDE_CODE_SESSION_ID: session } : {}, dev.root);
  const header = result => {
    assert.equal(result.code, 0, result.stderr);
    return result.stdout.slice(0, result.stdout.indexOf('\n\n')).split('\n');
  };
  const STEP_ROWS = ['`agent:` step', 'every step', 'asks', 'feeds a checkpoint'];
  const whole = (lines, keys) => keys.every(key => lines.includes(row(key)));
  const named = (lines, keys) => lines.includes(`conventions in force (${keys.join(', ')}): printed whole by an earlier brief of this session; follow them as printed there, or print them from rules with reference`);
  const one = as('session-one');

  // The session's first brief prints every row whole; the next names them on one line.
  assert.ok(whole(header(one('gap-analysis')), STEP_ROWS), 'the first brief prints the rows whole');
  const second = header(one('gap-analysis'));
  assert.ok(named(second, STEP_ROWS), second.join('\n'));
  assert.ok(!second.some(line => line.startsWith('convention (`agent:` step): ')), 'no row printed twice in a session');
  assert.ok(second.includes(LATER), 'a row that applies only later stays named as before');
  assert.ok(second.includes(RULES), 'the rules pointer stays');

  // A row this session has not met yet is printed whole beside the ones it has.
  const gate = header(one('gap-approval'));
  assert.ok(gate.includes(row('gate')), 'the first gate prints its row whole');
  assert.ok(named(header(one('gap-approval')), ['gate']), 'the next gate names it');
  const planning = header(one('planning'));
  assert.ok(named(planning, ['`agent:` step', 'every step', 'feeds a checkpoint']), 'another node names the rows the session was shown');

  // Another session has seen nothing; with no session id every brief is whole.
  assert.ok(whole(header(as('session-two')('gap-analysis')), STEP_ROWS), 'another session gets the rows whole');
  for (let i = 0; i < 2; i += 1) assert.ok(whole(header(as(null)('gap-analysis')), STEP_ROWS), 'no session id: whole every time');

  // A resume clears what the session was shown.
  assert.ok(named(header(one('gap-analysis')), STEP_ROWS));
  const resumed = verb(['resume-check', `--state=${dev.state}`, '--no-open'], undefined, { CLAUDE_CODE_SESSION_ID: 'session-one' }, dev.root);
  assert.equal(resumed.code, 0, resumed.stderr);
  assert.ok(whole(header(one('gap-analysis')), STEP_ROWS), 'the first brief after a resume prints the rows whole');
  assert.ok(named(header(one('gap-analysis')), STEP_ROWS));

  // So does a compaction: the post-compaction hook removes the session's marker.
  const marker = path.join(dev.root, '.maister/display/sessions/session-one.conventions');
  assert.ok(fs.existsSync(marker), 'the marker sits under the session\'s folder');
  const compacted = run(path.join(ROOT, 'plugins/maister/hooks/post-compact-reminder.mjs'), [], { source: 'compact', session_id: 'session-one', cwd: dev.root });
  assert.equal(compacted.code, 0, compacted.stderr);
  assert.match(compacted.stdout, /Post-Compaction/, 'the reminder still prints');
  assert.ok(!fs.existsSync(marker), 'the hook removed the marker');
  assert.ok(whole(header(one('gap-analysis')), STEP_ROWS), 'the first brief after a compaction prints the rows whole');
  assert.ok(fs.existsSync(path.join(dev.root, '.maister/display/.gitignore')), 'the marker is ignored by git with the other display files');
});

test('node-brief (copilot build): the session\'s own id points it at the run, but no conventions marker is kept, so every brief prints the rows whole', t => {
  const variant = path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs');
  const variantRows = conventions(path.join(variantRoot(), 'skills/workflow-engine/references/node-conventions.md'));
  const dev = scratch(t);
  freeze(dev, { definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } });
  const shell = { COPILOT_AGENT_SESSION_ID: 'copilot-session-1', CLAUDE_CODE_SESSION_ID: 'outer-session-1' };
  const wrote = run(variant, ['write-state', `--state=${dev.state}`], { orchestrator: { options: { html_output: false } } }, shell);
  assert.equal(wrote.code, 0, wrote.stderr);
  const sessions = path.join(dev.root, '.maister/display/sessions');
  assert.deepEqual(fs.readdirSync(sessions).filter(name => name !== '.gitignore'), ['copilot-session-1.json'], 'Copilot\'s own variable names the pointer, never the inherited one');
  const STEP_ROWS = ['`agent:` step', 'every step', 'asks', 'feeds a checkpoint'];
  for (let i = 0; i < 2; i += 1) {
    const result = run(variant, ['node-brief', `--state=${dev.state}`, '--node=gap-analysis'], undefined, shell);
    assert.equal(result.code, 0, result.stderr);
    const lines = result.stdout.slice(0, result.stdout.indexOf('\n\n')).split('\n');
    for (const key of STEP_ROWS) assert.ok(lines.includes(`convention (${key}): ${variantRows[key]}`), `brief ${i + 1} prints ${key} whole`);
    assert.ok(!lines.some(line => line.startsWith('conventions in force (')), `brief ${i + 1} names no row as shown`);
  }
  assert.deepEqual(fs.readdirSync(sessions).filter(name => name.endsWith('.conventions')), [], 'no marker on Copilot');
});

test('the conventions marker on Codex, by the host argument: none read, none written, none removed', t => {
  const root = scratch(t).root;
  const sessions = path.join(root, '.maister/display/sessions');
  assert.equal(conventionsShown({ root, host: 'codex', session: 'codex-session-1' }), null, 'no row counts as shown');
  assert.deepEqual(markConventionsShown({ root, host: 'codex', session: 'codex-session-1', rows: new Set(['asks']) }), []);
  assert.equal(fs.existsSync(path.join(sessions, 'codex-session-1.conventions')), false);
  markConventionsShown({ root, host: 'claude', session: 'codex-session-1', rows: new Set(['asks']) });
  assert.deepEqual([...conventionsShown({ root, host: 'claude', session: 'codex-session-1' })], ['asks'], 'Claude Code keeps it');
  assert.deepEqual(forgetConventionsShown({ root, host: 'codex', session: 'codex-session-1' }), []);
  assert.equal(fs.existsSync(path.join(sessions, 'codex-session-1.conventions')), true, 'Codex removes nothing either');
  assert.equal(conventionsShown({ root, host: 'copilot', session: 'codex-session-1' }), null, 'nor does Copilot read one');
  forgetConventionsShown({ root, host: 'claude', session: 'codex-session-1' });
  assert.equal(fs.existsSync(path.join(sessions, 'codex-session-1.conventions')), false);
});

// ---------------------------------------------------------------------------
// the lines that carry a rule the engine skill held
// ---------------------------------------------------------------------------

/** The plugin copy whose policy classes the in-node questions fixture, so a choice can be held. */
const CLASSING = sharedPlugin({ policy: JSON.parse(fs.readFileSync(path.join(FIXTURES, 'policy', 'questions.json'), 'utf8')) });
const IN_NODE = path.join(DEFINITIONS, 'in-node-questions.yml');

/** A run of the in-node questions fixture through the classing copy, `scoping` closed with one choice held. */
function heldRun(t, driver) {
  const engine = CLASSING.engine;
  const sample = scratch(t);
  const send = patch => {
    const result = run(engine, ['write-state', `--state=${sample.state}`], patch);
    assert.equal(result.code, 0, result.stderr);
  };
  send(freezePatch({ definition: IN_NODE, orchestrator: { options: { ceiling: 'advice' }, ...(driver ? { driver } : {}) } }).patch);
  send({ nodes: { scoping: { status: 'running' } } });
  const question = id => ({ id, question: `Which ${id}?`, options: [{ id: 'a', label: `${id} A`, description: 'A is the safe pick.', recommended: true }, { id: 'b', label: `${id} B` }] });
  send({ node_summaries: { scoping: { question_set: { questions: ['quick-choice', 'signed-choice'].map(question) } } } });
  send({ nodes: { scoping: { status: 'completed', values: { wants_review: true, wants_notes: false } } }, node_summaries: { scoping: { summary: 'Scoped the work.' } } });
  return { sample, engine, skill: path.dirname(path.dirname(engine)) };
}

test('node-brief: every brief, step and gate alike, opens on the engine skill to read now and the command form, and the variant names its own', t => {
  const sample = sampleRun(t, { overlays: [NODE_BRIEF_OVERLAY] });
  for (const node of ['scope', 'draft', 'polish', 'approval', 'audit-approval', 'wrap-up']) {
    const lines = nodeBrief(sample.state, node).stdout.split('\n');
    assert.deepEqual(lines.slice(0, 3), OPENING, `${node}: the brief opens on the three lines`);
    assert.equal(lines.filter(line => line.startsWith('engine skill: ')).length, 1, `${node}: one line`);
    assert.ok(lines.includes(RULES), `${node}: the rules line stays`);
  }
  assert.ok(fs.existsSync(path.join(ENGINE_DIR, 'scripts', 'workflow.mjs')), 'the line names a script that exists');
  assert.doesNotMatch(ENGINE_SKILL, /invoke|\bif\b|read tool/, 'the line says print now, never invoke the skill again or open it, and states no condition to judge');
  const printed = run(path.join(ENGINE_DIR, 'scripts', 'workflow.mjs'), ['reference', '--at=SKILL.md']);
  assert.equal(printed.code, 0, printed.stderr);
  assert.ok(printed.stdout.includes('## Before anything else'), 'the command prints the skill');
  assert.match(COMMANDS, /no cd, chain or pipe/);
  assert.match(COMMANDS, /here-string/);
  // After a compaction a session read plugin files with the file tool or sed and sent a patch as /dev/stdin.
  assert.match(FILES, /only with reference, never the file tool, sed or cat/);
  assert.match(FILES, /\.state-patch\.json beside the state file, never \/dev\/stdin/);
  assert.ok(FILES.length <= 160, `the line stays short: ${FILES.length} characters`);

  // The Copilot variant's brief names the variant's own skill, from its own location.
  const variant = path.join(variantRoot(), 'skills/workflow-engine');
  const copilot = nodeBrief(sample.state, 'approval', path.join(variant, 'scripts/workflow.mjs')).stdout.split('\n');
  assert.ok(copilot.includes(engineSkill(variant)), copilot.join('\n'));
  assert.ok(fs.existsSync(path.join(variant, 'SKILL.md')));
});

test('node-brief: start: yours prints for a ready step whose start the brief does not record, never for one not ready or dispatched', t => {
  // The start of a workflow: step, its child's freeze and the link are one subrun-handoff call.
  const START = (node, state) => `start: yours — run node ${shellPath(ENGINE)} subrun-handoff --state=${shellPath(state)} --node=${node}`;
  const STARTED = 'started: recorded running by this brief — the start needs no write of its own';
  const has = (text, prefix) => text.split('\n').some(line => line.startsWith(prefix));

  // A workflow: step: its start brackets its child's freeze, so a ready one is told the call that makes it.
  const child = scratch(t);
  freeze(child);
  assert.ok(!has(nodeBrief(child.state, 'research').stdout, 'start: '), 'needs unmet: no start line');
  reach(child, { nodes: { implementation: { status: 'completed' } } });
  const ready = fromHeader(nodeBrief(child.state, 'research').stdout);
  assert.equal(ready[2], START('research', path.resolve(child.state)));
  assert.ok(!ready.includes(STARTED), 'never beside started:');

  // A step whose start the brief records prints started:, never start: yours.
  const sample = sampleRun(t);
  const scope = fromHeader(nodeBrief(sample.state, 'scope').stdout);
  assert.equal(scope[2], STARTED);
  assert.ok(!scope.some(line => line.startsWith('start: yours')));

  // Needs settled and pending, but a false guard: nothing to start, nothing written.
  write(sample, { nodes: { scope: { status: 'completed', values: { wants_audit: false, focus: 'narrow' } } } });
  write(sample, { nodes: { draft: { status: 'completed' } }, node_summaries: { draft: { summary: 'Drafted the notes.' } } });
  write(sample, { nodes: { approval: { status: 'completed' } }, node_summaries: { approval: { decisions: [{ option: 'continue-to-wrap-up' }] } } });
  const audit = nodeBrief(sample.state, 'audit');
  assert.equal(audit.code, 0, audit.stderr);
  assert.match(audit.stdout, /^when: .* — now false$/m);
  assert.ok(!has(audit.stdout, 'start: ') && !has(audit.stdout, 'started: '), audit.stdout);

  // A dispatched node never gets one, its needs settled or not.
  const overlay = 'extends: node-brief.yml\nadd:\n  remote:\n    uses: workflow:node-brief\n    dir: "members/${scope.values.focus}"\n    needs: [scope]\n    before: [draft]\n';
  const remote = copiedSample(t, { files: { 'dir.overlay.yml': overlay } });
  freeze(remote, { definition: path.join(remote.root, 'node-brief.yml'), overlays: [path.join(remote.root, 'dir.overlay.yml')], orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } });
  write(remote, { nodes: { scope: { status: 'completed', values: { wants_audit: false, focus: 'narrow' } } } });
  assert.ok(!has(nodeBrief(remote.state, 'remote').stdout, 'start: '));
});

test('node-brief: a start the writer refuses prints the refusal and its rules line, never start: yours to send the same write', { skip: process.platform === 'win32' || process.getuid?.() === 0 ? 'permissions do not stop this user from writing' : false }, t => {
  const sample = sampleRun(t);
  fs.chmodSync(sample.state, 0o444);
  fs.chmodSync(sample.dir, 0o555);
  let result;
  try {
    result = nodeBrief(sample.state, 'scope');
  } finally {
    // Before the scratch folder's own clean-up, which runs first among the after hooks.
    fs.chmodSync(sample.dir, 0o755);
    fs.chmodSync(sample.state, 0o644);
  }
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stderr, /^warning: node-brief-start-unrecorded: state-unwritable$/m);
  const lines = fromHeader(result.stdout);
  assert.match(lines[2], /^start: refused — state-unwritable: .*orchestrator-state\.yml could not be written: /, lines.join('\n'));
  assert.equal(lines[3], `rules: ${shellPath(path.join(ENGINE_DIR, 'references/writing-state.md'))} § When a write is refused § state-unwritable`);
  assert.ok(!lines.some(line => line.startsWith('start: yours') || line.startsWith('started: ')), lines.join('\n'));
});

test('node-brief: a run\'s first brief repeats the start banner as a say: step, once, and no other brief does', t => {
  const SAY = 'say: the run\'s start — write these lines, each copied as printed, as text before your next tool call in this same turn, unless your last reply showed them; never a reply of their own:';
  // Both lines name the one action every host takes: text ahead of the next call, in the same turn.
  for (const line of [SAY, BANNER_RELAY]) {
    assert.match(line, /as text before your next tool call/, line);
    assert.match(line, /this same turn/, line);
    assert.match(line, /never a reply of (its|their) own/, line);
  }
  const sample = sampleRun(t);
  const banner = JSON.parse(fs.readFileSync(path.join(sample.dir, 'display', 'banner.json'), 'utf8')).lines;
  assert.equal(banner[0], 'Maister run started: Node brief');

  // Any other node of the fresh run: no banner.
  assert.doesNotMatch(nodeBrief(sample.state, 'draft').stdout, /^say: the run's start/m, 'only the first node repeats it');

  const first = nodeBrief(sample.state, 'scope');
  assert.equal(first.code, 0, first.stderr);
  const lines = first.stdout.split('\n');
  const at = lines.indexOf(SAY);
  assert.ok(at >= 0, first.stdout);
  assert.deepEqual(lines.slice(at + 1, at + 1 + banner.length), banner, 'the banner lines follow, exactly as the freeze printed them');
  assert.ok(at + banner.length < lines.findIndex(line => line.startsWith('## ')), 'before the node\'s header');

  // The brief recorded the start, so the next one is past the run's start.
  assert.doesNotMatch(nodeBrief(sample.state, 'scope').stdout, /^say: the run's start/m, 'printed once');
});

test('node-brief: a waiting node says it is not run again; an agent step and a step with delegates carry the line to say', t => {
  const child = scratch(t);
  freeze(child);
  reach(child, { nodes: { implementation: { status: 'completed' } } });
  const before = fs.readFileSync(child.state, 'utf8');
  const waiting = before.replace(/(    research: \{kind: [a-z]+, )status: pending/, '$1status: waiting');
  assert.notEqual(waiting, before, 'the node line carries the status');
  fs.writeFileSync(child.state, waiting);
  const lines = nodeBrief(child.state, 'research').stdout.split('\n');
  assert.ok(lines.includes('attempt: 1 — waiting'), lines.join('\n'));
  assert.equal(lines[lines.indexOf('attempt: 1 — waiting') + 1], 'waiting: its child run or dispatch has not ended — do not run it again');
  assert.ok(!lines.some(line => line.startsWith('start: ')), 'a waiting node is not ready');
  assert.ok(!lines.some(line => line.startsWith('say: ')), 'a child run is no delegate');

  // A step run inline, with no delegate, says nothing of the kind.
  // (The run's first brief carries the start banner's say: line, which is no delegate's.)
  assert.ok(!nodeBrief(scratchRun(t).state, 'scope').stdout.includes('\nsay: right after launching'));
});

test('node-brief: a gate a held choice asks says how many wait, and the closing node of a dispatched or classing run names its close-out', t => {
  const dispatched = heldRun(t, { kind: 'dispatch', cwd: '/work' });
  const brief = node => run(dispatched.engine, ['node-brief', `--state=${dispatched.sample.state}`, `--node=${node}`]);
  const HELD = 'held: 1 choice waits for approval — asked whatever its guard reads; its continue approves it';
  const review = brief('review-approval');
  assert.equal(review.code, 0, review.stderr);
  assert.ok(review.stdout.split('\n').includes(HELD), review.stdout);
  // Under a driver that suspends, the gate is asked through its request.
  assert.ok(review.stdout.split('\n').includes(`ask it: gate-request --state=${shellPath(dispatched.sample.state)} --node=review-approval`), review.stdout);
  // A gate guarded only by an input is still skipped by its guard: no held line.
  assert.ok(!brief('depth-approval').stdout.includes('\nheld: '));

  const gates = path.join(dispatched.skill, 'references/gates.md');
  const closeOut = text => text.split('\n').filter(line => line.startsWith('close-out: '));
  assert.deepEqual(closeOut(brief('finish').stdout), [
    `close-out: gate-brief --node=held-approval first, then write the closing patch, then publish through the outbox verb in the same turn, before run-complete — rules: ${shellPath(gates)} § Ending a dispatched run`,
  ]);
  assert.deepEqual(closeOut(brief('drafting').stdout), [], 'only the closing node');
  // With a choice still held, the closing patch does not end the run.
  assert.ok(!brief('finish').stdout.split('\n').find(line => line.startsWith('closing patch')).includes('"task"'));
  const headings = fs.readFileSync(gates, 'utf8').split(/\r?\n/).filter(line => line.startsWith('## '));
  for (const heading of ['## Ending a dispatched run', '## The closing checkpoint held-approval']) assert.ok(headings.includes(heading), heading);

  // A classing run asked in session: held-approval first, and no outbox.
  const terminal = heldRun(t, null);
  const finish = run(terminal.engine, ['node-brief', `--state=${terminal.sample.state}`, '--node=finish']);
  assert.deepEqual(closeOut(finish.stdout), [
    `close-out: gate-brief --node=held-approval first, before recording this step's outcome — rules: ${shellPath(path.join(terminal.skill, 'references/gates.md'))} § The closing checkpoint held-approval`,
  ]);

  // A dispatched run that classes nothing: the outbox alone; a terminal one that classes nothing: no line at all.
  const sample = sampleRun(t);
  assert.deepEqual(closeOut(nodeBrief(sample.state, 'wrap-up').stdout), []);
  assert.ok(!nodeBrief(sample.state, 'approval').stdout.includes('\nheld: '), 'nothing held, no held line');
  write(sample, { orchestrator: { driver: { kind: 'dispatch' } } });
  assert.deepEqual(closeOut(nodeBrief(sample.state, 'wrap-up').stdout), [
    `close-out: write the closing patch, then publish through the outbox verb in the same turn, before run-complete — rules: ${shellPath(path.join(ENGINE_DIR, 'references/gates.md'))} § Ending a dispatched run`,
  ]);
  assert.deepEqual(closeOut(nodeBrief(sample.state, 'draft').stdout), []);
});

test('node-brief: the ask it line is the whole call — the rich profile on Claude Code, the question tool\'s arguments on Copilot, the request under a driver', t => {
  const sample = sampleRun(t);
  const askIt = (text) => text.split('\n').find(line => line.startsWith('ask it: '));
  assert.equal(askIt(nodeBrief(sample.state, 'approval').stdout), `ask it: gate-brief --state=${shellPath(sample.state)} --node=approval --ask --picker=rich`);
  const variant = path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs');
  assert.equal(askIt(nodeBrief(sample.state, 'approval', variant).stdout), `ask it: gate-brief --state=${shellPath(sample.state)} --node=approval --ask`);
  for (const driver of [{ kind: 'cockpit', features: ['question-sets'] }, { kind: 'dispatch' }]) {
    write(sample, { orchestrator: { driver } });
    for (const engine of [null, variant]) {
      assert.equal(askIt(nodeBrief(sample.state, 'approval', engine).stdout), `ask it: gate-request --state=${shellPath(sample.state)} --node=approval`, driver.kind);
    }
  }
});

// A gate its guard skips asks nothing: the brief names the skip write in place of
// the `ask it:` line, on both builds and under every driver, and a gate whose
// guard is true keeps its call word for word.

function skipGuardRun(t, findings) {
  const guarded = scratch(t);
  freeze(guarded, { definition: path.join(DEFINITIONS, 'skip-guard.yml') });
  write(guarded, {
    nodes: { review: { status: 'completed', values: { findings_to_review: findings } } },
    node_summaries: { review: { summary: 'Reviewed the work.' } },
  });
  return guarded;
}

test('node-brief: a gate its guard skips prints the skip line, never an ask it line, on both builds', t => {
  const guarded = skipGuardRun(t, true);
  const variant = path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs');
  const skipLine = 'skip it: its guard !${review.values.findings_to_review} reads false, so it is not asked — record it skipped through write-state --next: {"nodes":{"confirmation":{"status":"skipped"}}}';
  for (const engine of [null, variant]) {
    const lines = nodeBrief(guarded.state, 'confirmation', engine).stdout.split('\n');
    assert.ok(lines.includes(skipLine), lines.join('\n'));
    assert.ok(!lines.some(line => line.startsWith('ask it: ')), 'no ask it line');
  }
  assert.equal(fs.existsSync(path.join(guarded.dir, '.ask.json')), false);
});

test('node-brief: a driven gate whose guard is true keeps its gate-request line', t => {
  const guarded = skipGuardRun(t, false);
  for (const driver of [{ kind: 'cockpit', features: ['question-sets'] }, { kind: 'dispatch' }]) {
    write(guarded, { orchestrator: { driver } });
    const lines = nodeBrief(guarded.state, 'confirmation').stdout.split('\n');
    assert.ok(lines.includes(`ask it: gate-request --state=${shellPath(guarded.state)} --node=confirmation`), driver.kind);
    assert.ok(!lines.some(line => line.startsWith('skip it: ')), driver.kind);
  }
});

// The config continue as a function of its own, which the closing walk runs
// once per gate: `{lines}` (the decided: and say: lines only) when it recorded
// the continue, `{say}` when the gate's brief advises against it, `{refused}`
// when its write was refused and `{}` when the config does not continue the
// gate. node-brief alone still attempts it and prints the inner next: line.

const CONFIG_WORKFLOW = path.join(DEFINITIONS, 'config-workflow.yml');
const CONTINUES = 'workflows:\n  config-workflow:\n    auto_continue: [plan-approval]\n';
const CONTINUE_TREES = [['source', () => path.join(ROOT, 'plugins', 'maister')], ['variant', () => variantRoot()]];

/** A run of the config workflow, the project's `config` beside it, its plan completed with `summary` in its summary. */
function plannedRun(t, { config = CONTINUES, summary = {} } = {}) {
  const run = scratch(t, { type: 'config-workflow', name: '2026-01-05-config' });
  fs.mkdirSync(path.join(run.root, '.maister'), { recursive: true });
  fs.writeFileSync(path.join(run.root, '.maister', 'config.yml'), config);
  freeze(run, { definition: CONFIG_WORKFLOW, orchestrator: { options: { inputs: { publish: false }, html_output: false } } });
  walkTo(run, ['plan']);
  write(run, { nodes: { plan: { status: 'completed' } }, node_summaries: { plan: { summary: 'Planned.', ...summary } } });
  return run;
}

/** The config continue one tree exports. */
async function configContinueOf(tree) {
  return (await import(pathToFileURL(path.join(tree, 'skills', 'workflow-engine', 'scripts', 'lib', 'node-brief.mjs')).href)).configContinue;
}

const CONFIG_DECIDED = "decided: plan-approval — continue-to-build, by the project's config (workflows.config-workflow.auto_continue); nothing to ask, nothing to write";
const CONFIG_SAY = 'say: before your next tool call, write this line, copied as printed, as text, never only in your thinking: ';
const CONFIG_WHY = 'say: before your next tool call, write this line, copied as printed, as text, never only in your thinking: ';
const CONFIG_LINE = "Implementation plan approved by the project's config";

for (const [name, treeOf] of CONTINUE_TREES) {
  test(`node-brief (${name}): the exported configContinue returns {lines}, {say} or {}, and node-brief alone keeps the inner next: line`, async t => {
    const configContinue = await configContinueOf(treeOf());
    const engine = path.join(treeOf(), 'skills', 'workflow-engine', 'scripts', 'workflow.mjs');

    const continued = plannedRun(t);
    assert.deepEqual(configContinue({ state: continued.state, node: 'plan-approval' }), { lines: [CONFIG_DECIDED, `${CONFIG_SAY}${CONFIG_LINE}, so you were not asked.`] });
    assert.equal(readState(continued).workflow.nodes['plan-approval'].status, 'completed');
    assert.equal(readState(continued).node_summaries['plan-approval'].decisions[0].by, 'config');

    const advised = plannedRun(t, { summary: { recommends: { option: 'revise-plan', reason: 'The plan misses the migration.' } } });
    assert.deepEqual(configContinue({ state: advised.state, node: 'plan-approval' }),
      { say: [`${CONFIG_WHY}The project's config would continue, but plan recommends revising; the gate is asked as usual.`] });
    assert.equal(readState(advised).workflow.nodes['plan-approval'].status, 'pending');

    const unlisted = plannedRun(t, { config: 'html_output: false\n' });
    assert.deepEqual(configContinue({ state: unlisted.state, node: 'plan-approval' }), {});
    assert.deepEqual(configContinue({ state: unlisted.state, node: 'plan' }), {}, 'a step is never continued');
    assert.equal(readState(unlisted).workflow.nodes['plan-approval'].status, 'pending');

    // node-brief, with nothing handed in, attempts the continue itself and prints the node due next.
    const briefed = plannedRun(t);
    const result = nodeBrief(briefed.state, 'plan-approval', engine);
    assert.equal(result.code, 0, result.stderr);
    assert.ok(result.stdout.endsWith(`\n${CONFIG_DECIDED}\n${CONFIG_SAY}${CONFIG_LINE}, so you were not asked.\nnext: plan-approval-publish (Approve implementation plan and publish) — run node-brief for it\n`), result.stdout);
    assert.equal(result.stderr, '');
  });

  test(`node-brief (${name}): the exported configContinue returns {refused} when its write is refused, and node-brief warns once and asks`, { skip: process.platform === 'win32' || process.getuid?.() === 0 ? 'permissions do not stop this user from writing' : false }, async t => {
    const configContinue = await configContinueOf(treeOf());
    const engine = path.join(treeOf(), 'skills', 'workflow-engine', 'scripts', 'workflow.mjs');
    const readOnly = (run, action) => {
      fs.chmodSync(run.state, 0o444);
      fs.chmodSync(run.dir, 0o555);
      try {
        return action();
      } finally {
        fs.chmodSync(run.dir, 0o755);
        fs.chmodSync(run.state, 0o644);
      }
    };
    const refused = plannedRun(t);
    assert.deepEqual(readOnly(refused, () => configContinue({ state: refused.state, node: 'plan-approval' })), { refused: 'state-unwritable' });

    const briefed = plannedRun(t);
    const result = readOnly(briefed, () => nodeBrief(briefed.state, 'plan-approval', engine));
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.stderr.split('\n').filter(line => line.includes('config-continue')),
      ['warning: node-brief-config-continue-refused: state-unwritable; the gate is asked as usual']);
    // The gate is due, so it is asked from the question its brief prints last.
    assert.match(result.stdout, /^question: printed last, below/m);
    assert.equal(readState(briefed).workflow.nodes['plan-approval'].status, 'pending');
  });
}

// A due gate asked in session prints its question last: the `question:`,
// `ask again:` and `details:` lines stand where `ask it:` stood, any exception
// text follows them, then a blank line and the question — the question tool's
// arguments on both hosts, as `gate-brief --ask` prints them: under the `rich`
// profile on Claude Code, with a line for what each answer means between the
// `question:` line and `ask again:`; on Copilot also written to `.ask.json`
// with the note before it retired.
// The panel is published on both. A gate not yet due, a driven gate and a gate
// under drift keep the `ask it:` line; a question that cannot be built keeps it
// too, with one warning.

const FOLD_TREES = [['source', 'claude', () => path.join(ROOT, 'plugins', 'maister')], ['variant', 'copilot', () => variantRoot()]];
const engineOf = tree => path.join(tree, 'skills', 'workflow-engine', 'scripts', 'workflow.mjs');
// Each host's line; Copilot's names the schema keys a session must keep.
const QUESTION_LINES = {
  claude: "question: printed last, below — the question tool's arguments, whole: pass them exactly as printed, each option's label and description, never rebuilt",
  copilot: "question: printed last, below — pass it to the question tool whole, exactly as printed, its requestedSchema's type and required included, never rebuilt. An empty answer, \"No answer yet\", is nobody's: never record it, ask that question again through the engine",
};
const UNBUILT = 'warning: node-brief-question-unbuilt: gate-brief-value-missing: the question could not be built; ask it with the ask it line';

/** The flags that print each host's question as its tool's arguments. */
const ASK_FLAGS = { claude: '--ask --picker=rich', copilot: '--ask' };

/** The flags of each host's details call: the gate asked again on Claude Code, the brief as text elsewhere. */
const DETAILS_FLAGS = { claude: '--ask --picker=rich --details', copilot: '--details' };

/** The lines a folded gate prints in place of its `ask it:` line: the three, and between them what each answer means where the call carries no ids. */
function foldedLines(state, node, host, answers = []) {
  const target = `--state=${shellPath(state)} --node=${node}`;
  return [QUESTION_LINES[host], ...answers, `ask again: gate-brief ${target} ${ASK_FLAGS[host]}`, `details: gate-brief ${target} ${DETAILS_FLAGS[host]}`];
}

/** The brief's last block: everything after its last blank line. */
const lastBlock = text => text.slice(text.lastIndexOf('\n\n') + 2);

/**
 * The question a host's tool takes, as the gate-brief verb prints it for the
 * folded brief to match: `{block, answers}`, the call below the verb's blank
 * line and the lines between its `question:` line and that blank.
 */
function verbQuestion(engine, state, node, host) {
  const asked = run(engine, ['gate-brief', `--state=${state}`, `--node=${node}`, ...ASK_FLAGS[host].split(' ')]);
  assert.equal(asked.code, 0, asked.stderr);
  // The verb prints the brief's own question line above its call; the block is the call.
  const at = asked.stdout.indexOf('\n\n');
  const [line, ...answers] = asked.stdout.slice(0, at).split('\n');
  assert.equal(line, QUESTION_LINES[host], asked.stdout);
  return { block: asked.stdout.slice(at + 2), answers };
}

for (const [name, host, treeOf] of FOLD_TREES) {
  test(`node-brief (${name}): a due gate asked in session prints its lines, then its question as the last block, and publishes the panel`, t => {
    const engine = engineOf(treeOf());
    const due = skipGuardRun(t, false);
    const panel = path.join(due.dir, 'display', 'next.json');
    assert.equal(fs.existsSync(panel), false);
    if (host === 'copilot') fs.writeFileSync(path.join(due.dir, '.ask.result.json'), '{"answered_by":"person"}\n');

    const brief = nodeBrief(due.state, 'review-approval', engine);
    assert.equal(brief.code, 0, brief.stderr);
    assert.equal(brief.stderr, '');
    const lines = brief.stdout.split('\n');
    assert.ok(!lines.some(line => line.startsWith('ask it: ')), 'no ask it line');
    const rules = lines.findIndex(line => line.startsWith('rules: '));
    const block = lastBlock(brief.stdout);
    // The verb's own print of the same gate, on a run of its own: on Copilot a second call would retire the note checked below.
    const fresh = skipGuardRun(t, false);
    const asked = verbQuestion(engine, fresh.state, 'review-approval', host);
    const folded = ['', ...foldedLines(due.state, 'review-approval', host, asked.answers.map(line => line.replaceAll(fresh.state, due.state)))];
    assert.deepEqual(lines.slice(rules + 1, rules + 1 + folded.length), folded);
    assert.equal(brief.stdout, `${lines.slice(0, rules + 1 + folded.length).join('\n')}\n\n${block}`, 'the question follows the lines after one blank line');
    assert.equal(JSON.parse(fs.readFileSync(panel, 'utf8')).node, 'review-approval', 'the panel is published');

    if (host === 'copilot') {
      assert.equal(fs.readFileSync(path.join(due.dir, '.ask.json'), 'utf8'), block, 'the record holds the printed bytes');
      assert.equal(fs.existsSync(path.join(due.dir, '.ask.result.json')), false, 'the note is retired');
      assert.equal(fs.existsSync(path.join(due.dir, '.ask.result.used.json')), true);
    } else {
      assert.equal(fs.existsSync(path.join(due.dir, '.ask.json')), false, 'Claude Code keeps no record');
      const call = JSON.parse(block);
      assert.deepEqual(Object.keys(call), ['questions'], 'the block is the question tool\'s arguments and nothing else');
      const [question] = call.questions;
      assert.deepEqual(Object.keys(question), ['question', 'header', 'multiSelect', 'options']);
      for (const option of question.options) assert.deepEqual(Object.keys(option), ['label', 'description']);
      assert.equal(question.options.at(-1).label, 'More details', 'More details keeps its slot and its description');
      assert.equal(asked.answers.length, question.options.length, 'one answer line an option');
    }
    assert.equal(block, asked.block.replaceAll(fresh.state, due.state), 'the block is what gate-brief prints');
  });

  test(`node-brief (${name}): an exception's text sits between the three lines and the question`, t => {
    const engine = engineOf(treeOf());
    const sample = scratch(t, { type: 'node-brief', name: '2026-01-05-exception' });
    freeze(sample, { definition: NODE_BRIEF, orchestrator: { options: { html_output: false } } });
    write(sample, { nodes: { scope: { status: 'completed', values: { wants_audit: true, focus: 'narrow' } } } });
    write(sample, { nodes: { draft: { status: 'completed' } }, node_summaries: { draft: { summary: 'Drafted.' } } });
    write(sample, { nodes: { approval: { status: 'completed' } }, node_summaries: { approval: { decisions: [{ option: 'continue-to-audit', by: 'operator' }] } } });
    write(sample, { nodes: { audit: { status: 'completed' } }, node_summaries: { audit: { summary: 'Audited.', delegated: ['spec-auditor'] } } });
    const brief = nodeBrief(sample.state, 'audit-approval', engine);
    assert.equal(brief.code, 0, brief.stderr);
    const block = lastBlock(brief.stdout);
    const asked = verbQuestion(engine, sample.state, 'audit-approval', host);
    assert.ok(brief.stdout.endsWith([
      ...foldedLines(sample.state, 'audit-approval', host, asked.answers),
      '',
      '**Exception.** Ask it even when the audit found nothing, so the operator sees the audit ran.',
      '',
      block,
    ].join('\n')), brief.stdout);
    assert.equal(block, asked.block);
  });

  test(`node-brief (${name}): a second brief of the same due gate prints the question again${host === 'copilot' ? ', writing a fresh record and retiring the note' : ''}`, t => {
    const engine = engineOf(treeOf());
    const due = skipGuardRun(t, false);
    const first = nodeBrief(due.state, 'review-approval', engine);
    assert.equal(first.code, 0, first.stderr);
    const record = path.join(due.dir, '.ask.json');
    if (host === 'copilot') {
      // The hand-over used the record up, and the person's answer left its note.
      fs.renameSync(record, path.join(due.dir, '.ask.used.json'));
      fs.writeFileSync(path.join(due.dir, '.ask.result.json'), '{"answered_by":"person"}\n');
    }
    const second = nodeBrief(due.state, 'review-approval', engine);
    assert.equal(second.code, 0, second.stderr);
    assert.equal(fromHeader(second.stdout).join('\n'), fromHeader(first.stdout).join('\n'));
    assert.ok(second.stdout.split('\n').includes(QUESTION_LINES[host]));
    if (host === 'copilot') {
      assert.equal(fs.readFileSync(record, 'utf8'), lastBlock(second.stdout), 'a fresh record');
      assert.equal(fs.existsSync(path.join(due.dir, '.ask.result.json')), false, 'the note is retired again');
    }
  });

  test(`node-brief (${name}): a gate not yet due, a driven gate and a gate under drift keep the ask it line word for word, and write no question`, t => {
    const engine = engineOf(treeOf());
    const call = ASK_FLAGS[host];
    /** The brief's lines after its `rules:` line: today's are a blank, the call, and the end. */
    const tail = text => {
      const lines = text.split('\n');
      return lines.slice(lines.findIndex(line => line.startsWith('rules: ')) + 1);
    };

    // Not yet due: the gate before it is still pending.
    const early = skipGuardRun(t, false);
    const notDue = nodeBrief(early.state, 'findings-approval', engine);
    assert.equal(notDue.code, 0, notDue.stderr);
    assert.deepEqual(tail(notDue.stdout), ['', `ask it: gate-brief --state=${shellPath(early.state)} --node=findings-approval ${call}`, '']);

    // Driven: the request, as before.
    const driven = skipGuardRun(t, false);
    write(driven, { orchestrator: { driver: { kind: 'dispatch' } } });
    const requested = nodeBrief(driven.state, 'review-approval', engine);
    assert.equal(requested.code, 0, requested.stderr);
    assert.deepEqual(tail(requested.stdout), ['', `ask it: gate-request --state=${shellPath(driven.state)} --node=review-approval`, '']);

    // Drift: the definition changed after the freeze.
    const drifted = scratch(t, { type: 'skip-guard', name: '2026-01-05-drift' });
    for (const file of ['skip-guard.yml', 'skip-guard.md']) fs.copyFileSync(path.join(DEFINITIONS, file), path.join(drifted.root, file));
    const definition = path.join(drifted.root, 'skip-guard.yml');
    freeze(drifted, { definition });
    write(drifted, { nodes: { review: { status: 'completed', values: { findings_to_review: false } } }, node_summaries: { review: { summary: 'Reviewed the work.' } } });
    fs.writeFileSync(definition, fs.readFileSync(definition, 'utf8').replace('ask: "Review complete. Continue?"', 'ask: "Review complete. Go on?"'));
    const moved = nodeBrief(drifted.state, 'review-approval', engine);
    assert.equal(moved.code, 0, moved.stderr);
    assert.match(moved.stderr, /^warning: node-brief-graph-drift: /m);
    assert.deepEqual(tail(moved.stdout), ['', `ask it: gate-brief --state=${shellPath(drifted.state)} --node=review-approval ${call}`, '']);

    for (const each of [early, driven, drifted]) {
      assert.equal(fs.existsSync(path.join(each.dir, '.ask.json')), false, 'no question record');
      assert.equal(fs.existsSync(path.join(each.dir, 'display', 'next.json')), false, 'no panel');
    }
  });

  test(`node-brief (${name}): a due gate whose question cannot be built keeps its ask it line and warns once`, t => {
    const engine = engineOf(treeOf());
    const unread = scratch(t);
    freeze(unread, { definition: path.join(DEFINITIONS, 'skip-guard.yml') });
    // The review records no value, so the next gate's guard cannot be read.
    write(unread, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed the work.' } } });
    write(unread, { nodes: { 'review-approval': { status: 'completed' } }, node_summaries: { 'review-approval': { decisions: [{ option: 'continue-on', by: 'operator' }] } } });
    const brief = nodeBrief(unread.state, 'findings-approval', engine);
    assert.equal(brief.code, 0, brief.stderr);
    assert.equal(brief.stderr, `${UNBUILT}\n`);
    assert.ok(brief.stdout.endsWith(`\n\nask it: gate-brief --state=${shellPath(unread.state)} --node=findings-approval ${ASK_FLAGS[host]}\n`), brief.stdout);
    assert.ok(!brief.stdout.split('\n').includes(QUESTION_LINES[host]));
    assert.equal(fs.existsSync(path.join(unread.dir, '.ask.json')), false);
    assert.equal(fs.existsSync(path.join(unread.dir, 'display', 'next.json')), false);
  });

  test(`node-brief (${name}): one constant switches each host back — the exported foldedAsk gives the ask it line word for word where the host's entry is false`, async t => {
    const lib = await import(pathToFileURL(path.join(treeOf(), 'skills', 'workflow-engine', 'scripts', 'lib', 'node-brief.mjs')).href);
    assert.deepEqual(lib.FOLDED_QUESTION, { claude: true, copilot: true, codex: true, agy: true, opencode: true });
    assert.deepEqual({ claude: lib.QUESTION_LINE.claude, copilot: lib.QUESTION_LINE.copilot }, QUESTION_LINES, 'Claude Code\'s line names the labels and descriptions, and Copilot\'s type and required');
    const early = skipGuardRun(t, false);
    // Today's line, as a gate that is not yet due prints it.
    const askIt = nodeBrief(early.state, 'findings-approval', engineOf(treeOf())).stdout.split('\n').find(line => line.startsWith('ask it: '));
    const args = { host, state: early.state, node: 'findings-approval', askIt, question: '{\n  "q": 1\n}\n' };
    assert.deepEqual(lib.foldedAsk({ ...args, folded: { ...lib.FOLDED_QUESTION, [host]: false } }), { lines: [askIt], block: null });
    assert.deepEqual(lib.foldedAsk({ ...args, question: null }), { lines: [askIt], block: null }, 'no question built');
    assert.deepEqual(lib.foldedAsk(args), { lines: foldedLines(early.state, 'findings-approval', host), block: '{\n  "q": 1\n}' });
    assert.deepEqual(lib.foldedAsk({ ...args, answers: ['answer "Go on": record go-on'] }).lines, foldedLines(early.state, 'findings-approval', host, ['answer "Go on": record go-on']),
      'what each answer means sits between the question line and ask again');
  });
}

for (const [name, host, treeOf] of FOLD_TREES) {
  test(`node-brief (${name}): a gate in a run whose ending is recorded keeps the ask it line, and writes no question or panel`, t => {
    const engine = engineOf(treeOf());
    const ended = skipGuardRun(t, false);
    write(ended, { task: { status: 'stopped' } });
    const brief = nodeBrief(ended.state, 'review-approval', engine);
    assert.equal(brief.code, 0, brief.stderr);
    const lines = brief.stdout.split('\n');
    const call = ASK_FLAGS[host];
    assert.ok(lines.includes(`ask it: gate-brief --state=${shellPath(ended.state)} --node=review-approval ${call}`), brief.stdout);
    assert.ok(!lines.includes(QUESTION_LINES[host]));
    assert.equal(fs.existsSync(path.join(ended.dir, '.ask.json')), false, 'no question record');
    assert.equal(fs.existsSync(path.join(ended.dir, 'display', 'next.json')), false, 'no panel');
  });
}

test('node-brief: the state writer takes the answer note\'s name from the question-record module, which holds the three file names', () => {
  const lib = path.join(ROOT, 'plugins', 'maister', 'skills', 'workflow-engine', 'scripts', 'lib');
  const record = fs.readFileSync(path.join(lib, 'ask-record.mjs'), 'utf8');
  for (const name of ['.ask.json', '.ask.result.json', '.ask.result.used.json']) assert.ok(record.includes(`'${name}'`), `${name} is named in the module`);
  const state = fs.readFileSync(path.join(lib, 'state.mjs'), 'utf8');
  assert.match(state, /import \{[^}]*\bASK_RESULT\b[^}]*\} from '\.\/ask-record\.mjs'/);
  assert.ok(!state.includes('.ask.result.json'), 'the writer holds no copy of the name');
});

// ---------------------------------------------------------------------------
// a run that recorded Codex, briefed on the source tree: Claude Code's calls
// ---------------------------------------------------------------------------

/**
 * The definition a Codex run's briefs are read from: an agent step of each
 * kind, and a direct step with one delegate of each. Two of the agent steps
 * write a file, so their briefs print a row the conventions marker keeps.
 */
const CODEX_DEFINITION = [
  'name: codex-dispatch', 'version: 1', 'description: "Dispatches agents of each kind."',
  'brief:', '  delegating:', '    delegates: [spec-auditor, Explore, ghost-agent]',
  'nodes:',
  '  found:', '    uses: agent:spec-auditor', '    needs: []', '    outputs:', '      artifacts:', '        audit: verification/audit.md',
  '  builtin:', '    uses: agent:general-purpose', '    needs: [found]',
  '  missing:', '    uses: agent:ghost-agent', '    needs: [builtin]', '    outputs:', '      artifacts:', '        notes: verification/notes.md',
  '  delegating:', '    uses: direct:delegating', '    needs: [missing]', '',
].join('\n');
const CODEX_GUIDE = ['# Codex dispatch', '', 'Dispatches agents of each kind.', '',
  ...['found', 'builtin', 'missing', 'delegating'].flatMap(id => [`## \`${id}\``, '', `**Does.** The ${id} step.`, '']), ''].join('\n');
/** A Codex session's own id, which names its conventions marker. */
const CODEX_SESSION = '01a23d80-f6dd-7730-8bc3-ab9262eb28e3';
const UNDEFINED = "is no built-in agent type and has no definition file under the project's, the person's or a plugin's agents";
const STOP = name => `stop: ${name} has no definition file to point a subagent at — do not dispatch it and do not do its work here; stop this step and report the missing agent`;
const CODEX_ROW = '`agent:` step on Codex';
const CODEX_OPENING = '`spawn_agent` with no agent type: `task_name` the agent\'s name in lower case with each dash turned to an underscore, `fork_turns` `none`, '
  + 'and the `model` and `reasoning_effort` the line prints for the agent, a field it prints as `omit` left off the call. '
  + 'The `message` opens `Read the agent definition at <the definition path the line prints> and act as that agent.` and then carries the prompt; '
  + 'where the line prints no definition, the agent is a built-in type and the message is the prompt alone.';
/** The Codex row as the brief prints it: its opening, then the `agent:` step row's text from "The prompt carries" on, read from the table. */
const codexRow = () => {
  const agentRow = conventions()['`agent:` step'];
  assert.ok(agentRow.includes('The prompt carries'), 'the agent row carries the part the Codex row joins');
  return `convention (${CODEX_ROW}): ${CODEX_OPENING} ${agentRow.slice(agentRow.indexOf('The prompt carries'))}`;
};

/**
 * A scratch project holding the Codex definition, its run frozen through
 * `engine` with `--host` naming `host` (null: no --host). The person's home is
 * the scratch project, so no agent installed on this machine is found.
 */
function codexRun(t, { host = 'codex', engine = ENGINE, env = {} } = {}) {
  const sample = scratch(t);
  fs.writeFileSync(path.join(sample.root, 'codex.yml'), CODEX_DEFINITION);
  fs.writeFileSync(path.join(sample.root, 'codex.md'), CODEX_GUIDE);
  const shell = { HOME: sample.root, USERPROFILE: sample.root, ...env };
  const flags = host ? [`--host=${host}`] : [];
  const frozen = run(engine, ['write-state', `--state=${sample.state}`, ...flags], freezePatch({ definition: path.join(sample.root, 'codex.yml') }).patch, shell);
  assert.equal(frozen.code, 0, frozen.stderr);
  const brief = node => run(engine, ['node-brief', `--state=${sample.state}`, `--node=${node}`], undefined, shell, sample.root);
  return { sample, shell, brief };
}

/** What `dispatch-model` resolves for `host` for `agent` at `node`, in the brief's spelling. */
function modelFor(sample, node, agent, shell, host = 'claude') {
  const result = verb(['dispatch-model', `--host=${host}`, `--state=${sample.state}`, `--node=${node}`, `--agent=${agent}`], undefined, shell);
  assert.equal(result.code, 0, result.stderr);
  const [, model, source] = result.stdout.split('\n')[0].match(/^[^:]+(?::[^:]+)?: (model .*, effort \S+) — source: (.*)$/);
  return `${model} (source: ${source})`;
}

// The source tree is Claude Code's, so a run frozen with --host=codex keeps its
// Codex delegation while every line that dispatches an agent is Claude Code's.

test('node-brief (codex run, source tree): the runs line of each agent step is Claude Code\'s Task tool line, with Claude Code\'s model', t => {
  const { sample, shell, brief } = codexRun(t);
  for (const [node, agent, name] of [
    ['found', 'spec-auditor', 'maister:spec-auditor'],
    ['builtin', 'general-purpose', 'general-purpose'],
    ['missing', 'ghost-agent', 'maister:ghost-agent'],
  ]) {
    const result = brief(node);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(fromHeader(result.stdout)[1], `runs: agent:${agent} — Task tool as ${name}, ${modelFor(sample, node, agent, shell)}`, node);
  }
  assert.equal(readState(sample).orchestrator.options.delegation.source, 'codex default', 'the run keeps its Codex delegation');
});

test('node-brief (codex run, source tree): a direct step with delegates dispatches each through the Task tool, beside its model and effort', t => {
  const { sample, shell, brief } = codexRun(t);
  const result = brief('delegating');
  assert.equal(result.code, 0, result.stderr);
  const lines = fromHeader(result.stdout);
  assert.equal(lines[1], 'runs: direct:delegating — inline, its delegates dispatched through the Task tool');
  const at = lines.findIndex(line => line.startsWith('delegates: '));
  assert.ok(lines[at].startsWith('delegates: dispatch each agent below through the Task tool, on the model and effort beside it, '), lines[at]);
  const model = agent => modelFor(sample, 'delegating', agent, shell);
  assert.deepEqual(lines.slice(at + 1, at + 4), [
    `- maister:spec-auditor: ${model('spec-auditor')}`,
    `- Explore: ${model('Explore')}`,
    `- maister:ghost-agent: ${model('ghost-agent')}`,
  ]);
});

test('node-brief (codex run, source tree): an agent with no definition file stops nothing and warns nothing', t => {
  const { brief } = codexRun(t);
  for (const node of ['found', 'builtin', 'missing', 'delegating']) {
    const result = brief(node);
    assert.equal(result.code, 0, result.stderr);
    assert.ok(!result.stdout.split('\n').includes(STOP('ghost-agent')), node);
    assert.doesNotMatch(result.stdout, /^stop: /m, node);
    assert.ok(!result.stderr.includes(UNDEFINED), node);
  }
});

test('node-brief (codex run, source tree): the agent row prints, the Codex row never does, nor on a Claude Code or Copilot run', t => {
  const { brief } = codexRun(t);
  const row = codexRow();
  for (const node of ['found', 'builtin', 'missing', 'delegating']) {
    const result = brief(node);
    assert.ok(!result.stdout.split('\n').includes(row), `${node}: no Codex row`);
    assert.doesNotMatch(result.stdout, /spawn_agent|on Codex|definition not found/, node);
  }
  assert.ok(brief('found').stdout.split('\n').includes(`convention (\`agent:\` step): ${conventions()['\`agent:\` step']}`), 'the agent row');
  // Its opening is the code's, so the conventions table keeps its rows.
  assert.equal(Object.hasOwn(conventions(), CODEX_ROW), false);

  // A Claude Code run and a Copilot run of the same definition: the agent row, and no word of Codex.
  const variant = path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs');
  for (const [label, engine, skill] of [['claude', ENGINE, SKILL], ['copilot', variant, path.join(variantRoot(), 'skills/workflow-engine/references/node-conventions.md')]]) {
    const other = codexRun(t, { host: null, engine });
    for (const node of ['found', 'missing', 'delegating']) {
      const result = other.brief(node);
      assert.equal(result.code, 0, result.stderr);
      assert.doesNotMatch(result.stdout, /spawn_agent|on Codex|definition not found|^stop: /m, `${label} ${node}`);
      assert.doesNotMatch(result.stderr, /node-brief-agent-undefined/, `${label} ${node}`);
    }
    assert.ok(other.brief('found').stdout.split('\n').includes(`convention (\`agent:\` step): ${conventions(skill)['\`agent:\` step']}`), label);
  }
});

test('node-brief (codex run, source tree): Codex\'s session variable names no conventions marker, and Claude Code\'s does', t => {
  const codex = codexRun(t, { env: { CODEX_SESSION_ID: CODEX_SESSION } });
  assert.equal(codex.brief('found').code, 0);
  const sessions = path.join(codex.sample.root, '.maister', 'display', 'sessions');
  assert.equal(fs.existsSync(path.join(sessions, `${CODEX_SESSION}.conventions`)), false, 'the source tree never reads CODEX_SESSION_ID');

  const claude = codexRun(t, { env: { CLAUDE_CODE_SESSION_ID: CODEX_SESSION } });
  assert.equal(claude.brief('found').code, 0);
  const marker = path.join(claude.sample.root, '.maister', 'display', 'sessions', `${CODEX_SESSION}.conventions`);
  assert.ok(JSON.parse(fs.readFileSync(marker, 'utf8')).rows.includes('`agent:` step'), 'the marker keeps the agent row');
});

/** The in-node classing policy with a row whose second family needs the reader's agreement, as the choice guard's tests read it. */
const READER_POLICY = (() => {
  const base = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'policy', 'questions.json'), 'utf8'));
  const rows = [
    { workflow: 'in-node-questions', id: 'scope-choice', kind: 'question', families: ['asked-family', 'noted-family'] },
    { workflow: 'in-node-questions', id: 'review-wanted', kind: 'question', families: ['noted-family'] },
  ];
  return { ...base, unknown_family: 'noted-family', table: [...base.table, ...rows] };
})();
const READER = sharedPlugin({ policy: READER_POLICY });

/**
 * A Codex run of the in-node questions fixture, `review-wanted` marked a
 * clarification, frozen through `engine` under a cockpit driver that carries
 * question sets — the run whose `scoping` brief prints the families, reader
 * and technical lines.
 */
function readerRun(t, engine) {
  const sample = scratch(t);
  const definition = path.join(sample.root, 'in-node-questions.yml');
  fs.copyFileSync(path.join(DEFINITIONS, 'in-node-questions.yml'), definition);
  fs.writeFileSync(definition.replace(/\.yml$/, '.md'), fs.readFileSync(path.join(DEFINITIONS, 'in-node-questions.md'), 'utf8')
    .replace('**With question sets** (`review-wanted`)', '**With question sets** (clarification, `review-wanted`)'));
  const shell = { HOME: sample.root, USERPROFILE: sample.root };
  const orchestrator = { options: { ceiling: 'advice' }, driver: { kind: 'cockpit', cwd: '/work', features: ['question-sets'] } };
  const frozen = run(engine, ['write-state', `--state=${sample.state}`, '--host=codex'], freezePatch({ definition, orchestrator }).patch, shell);
  assert.equal(frozen.code, 0, frozen.stderr);
  return { sample, shell, brief: node => run(engine, ['node-brief', `--state=${sample.state}`, `--node=${node}`], undefined, shell) };
}

test('node-brief (codex run, source tree): the explainer writer line names the writer by Claude Code\'s agent type', t => {
  const dev = scratch(t);
  const shell = { HOME: dev.root, USERPROFILE: dev.root };
  const frozen = verb(['write-state', `--state=${dev.state}`, '--host=codex'], freezePatch({ definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } }).patch, shell);
  assert.equal(frozen.code, 0, frozen.stderr);
  const result = verb(['node-brief', `--state=${dev.state}`, '--node=finalization'], undefined, shell);
  assert.equal(result.code, 0, result.stderr);
  const lines = result.stdout.split('\n');
  const at = lines.findIndex(line => line.startsWith('explainer writer: '));
  assert.equal(lines[at], `explainer writer: maister:explainer-writer, ${modelFor(dev, 'finalization', 'explainer-writer', shell)} — the call that writes the page, as the \`writes an explainer\` row says; `
    + 'its prompt carries the step\'s run-context and this check script as check_script');
  assert.ok(lines[at + 1].startsWith('- check_script: '), 'the rest of the lines unchanged');
  assert.doesNotMatch(result.stdout, /spawn_agent/);
});

test('node-brief (codex run, source tree): the families, reader and technical lines name the question reader by Claude Code\'s agent type', t => {
  const { sample, shell, brief } = readerRun(t, READER.engine);
  const result = brief('scoping');
  assert.equal(result.code, 0, result.stderr);
  const lines = result.stdout.split('\n');
  const reader = `maister:question-reader, ${modelFor(sample, 'scoping', 'question-reader', shell)}`;
  for (const start of ['families (scope-choice): ', 'reader (review-wanted): ', 'technical: ']) {
    const found = lines.find(each => each.startsWith(start));
    assert.ok(found, `${start} in ${result.stdout}`);
    assert.ok(found.includes(`the verdict of ${reader}`), found);
  }
  assert.doesNotMatch(result.stdout, /spawn_agent|^stop: /m);
});

test('node-brief (codex run, source tree): a question reader with no definition file prints no stop line and no warning', t => {
  const engine = scratchPlugin(t, { policy: READER_POLICY });
  fs.rmSync(path.resolve(path.dirname(engine), '..', '..', '..', 'agents', 'question-reader.md'));
  const { brief } = readerRun(t, engine);
  const result = brief('scoping');
  assert.equal(result.code, 0, result.stderr);
  assert.ok(!result.stdout.split('\n').includes(STOP('question-reader')));
  assert.doesNotMatch(result.stderr, /node-brief-agent-undefined/);
});

// ---------------------------------------------------------------------------
// a Codex run briefed on the built Codex tree: each agent through spawn_agent, by its definition
// ---------------------------------------------------------------------------

/** The definition path a line names, masked, checked to be a file on disk. */
function definitionOf(line, root = ROOT) {
  const at = line.match(/definition (\S+\.md),/);
  assert.ok(at, line);
  assert.ok(fs.statSync(at[1]).isFile(), `${at[1]} is a file on disk`);
  return maskRoot(line, root);
}

/** The Codex definition's run, frozen and briefed on the built Codex tree with no --host: the tree's stamp records Codex. */
const codexTreeRun = (t, env = {}) => codexRun(t, { host: null, engine: codexEngine(), env });

/** The Codex row as the Codex tree's conventions table gives it. */
const codexTreeRow = () => {
  const agentRow = conventions(path.join(codexRoot(), 'skills/workflow-engine/references/node-conventions.md'))['`agent:` step'];
  return `convention (${CODEX_ROW}): ${CODEX_OPENING} ${agentRow.slice(agentRow.indexOf('The prompt carries'))}`;
};

test('node-brief (codex tree): the freeze with no --host records Codex, and the runs line of an agent step names spawn_agent with no agent type, and the definition, a built-in type or none', t => {
  const { sample, shell, brief } = codexTreeRun(t);
  assert.equal(readState(sample).orchestrator.options.delegation.source, 'codex default');
  for (const [node, agent, line] of [
    ['found', 'spec-auditor', model => `runs: agent:spec-auditor — spawn_agent with no agent type, definition ${path.join('<root>', 'agents', 'spec-auditor.md')}, ${model}`],
    ['builtin', 'general-purpose', model => `runs: agent:general-purpose — spawn_agent with no agent type and no definition: task_name general_purpose, the prompt alone, ${model}`],
    ['missing', 'ghost-agent', model => `runs: agent:ghost-agent — spawn_agent with no agent type, definition not found, ${model}`],
  ]) {
    const result = brief(node);
    assert.equal(result.code, 0, result.stderr);
    const runs = fromHeader(result.stdout)[1];
    assert.equal(node === 'found' ? definitionOf(runs, codexRoot()) : runs, line(modelFor(sample, node, agent, shell, 'codex')), node);
  }
  // The lookup's model for codex is the one the brief prints: the deep rung's codex cell for the auditor.
  assert.match(modelFor(sample, 'found', 'spec-auditor', shell, 'codex'), /^model gpt-6\.2-astra, /);
});

test('node-brief (codex tree): a direct step with delegates dispatches each through spawn_agent, beside its definition, model and effort', t => {
  const { sample, shell, brief } = codexTreeRun(t);
  const result = brief('delegating');
  assert.equal(result.code, 0, result.stderr);
  const lines = fromHeader(result.stdout);
  assert.equal(lines[1], 'runs: direct:delegating — inline, its delegates dispatched through spawn_agent');
  const at = lines.findIndex(line => line.startsWith('delegates: '));
  assert.equal(lines[at], 'delegates: dispatch each agent below through spawn_agent, pointed at the definition beside it, on the model and effort beside it, '
    + 'whatever the size of the project or the task — never do its work in this session. '
    + 'The closing write lists each in "delegated" and is refused without it — each prompt carries run-context --node=delegating pasted unedited');
  const model = agent => modelFor(sample, 'delegating', agent, shell, 'codex');
  assert.deepEqual([definitionOf(lines[at + 1], codexRoot()), ...lines.slice(at + 2, at + 5)], [
    `- spec-auditor: definition ${path.join('<root>', 'agents', 'spec-auditor.md')}, ${model('spec-auditor')}`,
    `- Explore: no definition: task_name explore, the prompt alone, ${model('Explore')}`,
    `- ghost-agent: definition not found, ${model('ghost-agent')}`,
    STOP('ghost-agent'),
  ]);
});

test('node-brief (codex tree): an agent with no definition file stops the step under its line and warns once on stderr, exit 0', t => {
  const { brief } = codexTreeRun(t);
  for (const [node, under] of [['missing', 'runs: agent:ghost-agent — '], ['delegating', '- ghost-agent: ']]) {
    const result = brief(node);
    assert.equal(result.code, 0, result.stderr);
    const lines = fromHeader(result.stdout);
    const at = lines.findIndex(line => line.startsWith(under));
    assert.ok(at > 0, result.stdout);
    assert.equal(lines[at + 1], STOP('ghost-agent'), `${node}: directly under its line`);
    assert.equal(lines.filter(line => line.startsWith('stop: ')).length, 1, node);
    const warnings = result.stderr.split('\n').filter(line => line.includes('node-brief-agent-undefined'));
    assert.deepEqual(warnings, [`warning: node-brief-agent-undefined: ghost-agent ${UNDEFINED}; on Codex an agent is dispatched by its definition`], node);
  }
  // An agent with a definition, or a built-in type, stops nothing and warns nothing.
  for (const node of ['found', 'builtin']) {
    const result = brief(node);
    assert.doesNotMatch(result.stdout, /^stop: /m, node);
    assert.doesNotMatch(result.stderr, /node-brief-agent-undefined/, node);
  }
});

test('node-brief (codex tree): the Codex convention row stands in for the agent row and joins a direct step with delegates', t => {
  const { brief } = codexTreeRun(t);
  const row = codexTreeRow();
  for (const node of ['found', 'builtin', 'missing']) {
    const lines = brief(node).stdout.split('\n');
    assert.ok(lines.includes(row), `${node}: the Codex row`);
    assert.ok(!lines.some(line => line.startsWith('convention (`agent:` step):')), `${node}: in place of the agent row`);
  }
  assert.ok(brief('delegating').stdout.split('\n').includes(row), 'beside the direct step row');
});

test('node-brief (codex tree): the Codex convention row prints whole on every brief of a session, which keeps no conventions marker', t => {
  const { sample, brief } = codexTreeRun(t, { CODEX_SESSION_ID: CODEX_SESSION });
  const row = codexTreeRow();
  const sessions = path.join(sample.root, '.maister', 'display', 'sessions');
  for (const node of ['found', 'missing']) {
    const result = brief(node);
    assert.equal(result.code, 0, result.stderr);
    const lines = result.stdout.split('\n');
    assert.ok(lines.includes(row), `${node}: printed whole`);
    assert.ok(!lines.some(line => line.startsWith('conventions in force (')), `${node}: no row counted as shown`);
  }
  assert.equal(fs.existsSync(path.join(sessions, `${CODEX_SESSION}.conventions`)), false, 'no marker on Codex');
});

test('node-brief (codex tree): the explainer writer line names the writer through spawn_agent and its definition', t => {
  const dev = scratch(t);
  const shell = { HOME: dev.root, USERPROFILE: dev.root };
  const frozen = run(codexEngine(), ['write-state', `--state=${dev.state}`], freezePatch({ definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } }).patch, shell);
  assert.equal(frozen.code, 0, frozen.stderr);
  const result = run(codexEngine(), ['node-brief', `--state=${dev.state}`, '--node=finalization'], undefined, shell);
  assert.equal(result.code, 0, result.stderr);
  const lines = result.stdout.split('\n');
  const at = lines.findIndex(line => line.startsWith('explainer writer: '));
  assert.equal(definitionOf(lines[at], codexRoot()), `explainer writer: explainer-writer through spawn_agent, definition ${path.join('<root>', 'agents', 'explainer-writer.md')}, `
    + `${modelFor(dev, 'finalization', 'explainer-writer', shell, 'codex')} — the call that writes the page, as the \`writes an explainer\` row says; its prompt carries the step's run-context and this check script as check_script`);
  assert.ok(lines[at + 1].startsWith('- check_script: '), 'the rest of the lines unchanged');
});

/** The Codex build copied with the reader's policy, for the question reader's lines. */
const codexReaderEngine = t => scratchPlugin(t, { policy: READER_POLICY, from: codexRoot() });

test('node-brief (codex tree): the families, reader and technical lines name the question reader through spawn_agent and its definition', t => {
  const engine = codexReaderEngine(t);
  const plugin = path.resolve(path.dirname(engine), '..', '..', '..');
  const { sample, shell, brief } = readerRun(t, engine);
  const result = brief('scoping');
  assert.equal(result.code, 0, result.stderr);
  const lines = result.stdout.split('\n');
  const reader = `question-reader through spawn_agent, definition ${path.join('<plugin>', 'agents', 'question-reader.md')}, ${modelFor(sample, 'scoping', 'question-reader', shell, 'codex')}`;
  const line = start => {
    const found = lines.find(each => each.startsWith(start));
    assert.ok(found, `${start} in ${result.stdout}`);
    return definitionOf(found, plugin).replaceAll('<root>', '<plugin>');
  };
  assert.ok(line('families (scope-choice): ').includes(` — a family marked as needing the reader's agreement is taken only with the verdict of ${reader}; never for a question worded as a choice (`));
  assert.ok(line('reader (review-wanted): ').startsWith(`reader (review-wanted): a clarification is settled as a fact only with the verdict of ${reader} — dispatch it for each question`));
  assert.ok(line('technical: ').startsWith(`technical: a question marked addressee: technical goes to the step's technical person only with the verdict of ${reader} — dispatch it for each marked question`));
  assert.doesNotMatch(result.stdout, /maister:question-reader|^stop: /m);
});

test('node-brief (codex tree): a question reader with no definition file prints the not-found form, the stop line under each line, and one warning', t => {
  const engine = codexReaderEngine(t);
  fs.rmSync(path.resolve(path.dirname(engine), '..', '..', '..', 'agents', 'question-reader.md'));
  const { sample, shell, brief } = readerRun(t, engine);
  const result = brief('scoping');
  assert.equal(result.code, 0, result.stderr);
  const lines = result.stdout.split('\n');
  const reader = `question-reader through spawn_agent, definition not found, ${modelFor(sample, 'scoping', 'question-reader', shell, 'codex')}`;
  for (const start of ['families (scope-choice): ', 'reader (review-wanted): ', 'technical: ']) {
    const at = lines.findIndex(each => each.startsWith(start));
    assert.ok(at >= 0 && lines[at].includes(`the verdict of ${reader}`), `${start}: ${lines[at]}`);
    assert.equal(lines[at + 1], STOP('question-reader'), `${start}: the stop line directly under it`);
  }
  assert.deepEqual(result.stderr.split('\n').filter(each => each.includes('node-brief-agent-undefined')),
    [`warning: node-brief-agent-undefined: question-reader ${UNDEFINED}; on Codex an agent is dispatched by its definition`]);
});

// A step that directly closes a gate the run froze to pass by itself (its
// `workflow_config.auto_continue`) is told so in one line per such gate, so it
// can leave unasked what the pass would settle. The line says the gate was
// frozen to pass, never that it will.

function configRun(t, text) {
  const configured = scratch(t, { type: 'config-workflow', name: '2026-01-05-config' });
  if (text !== null) {
    fs.mkdirSync(path.join(configured.root, '.maister'), { recursive: true });
    fs.writeFileSync(path.join(configured.root, '.maister', 'config.yml'), text);
  }
  const { patch } = freezePatch({ definition: CONFIG_WORKFLOW, orchestrator: { options: { inputs: { publish: false }, html_output: false } } });
  const result = verb(['write-state', `--state=${configured.state}`], patch, { CLAUDE_PROJECT_DIR: configured.root });
  assert.equal(result.code, 0, result.stderr);
  return configured;
}

const passesLines = stdout => stdout.split('\n').filter(line => line.startsWith('passes by itself:'));

test('node-brief: a step closing a gate frozen to pass by itself says so, one line per gate; others print none', t => {
  const listed = configRun(t, 'workflows:\n  config-workflow:\n    auto_continue: [plan-approval]\n');
  const plan = nodeBrief(listed.state, 'plan');
  assert.equal(plan.code, 0, plan.stderr);
  assert.deepEqual(passesLines(plan.stdout), ['passes by itself: plan-approval']);
  // The line follows the gate's feeds line.
  const lines = plan.stdout.split('\n');
  assert.ok(lines[lines.indexOf('passes by itself: plan-approval') - 1].startsWith('feeds: plan-approval'), plan.stdout);
  // A step that closes no listed gate prints none.
  assert.deepEqual(passesLines(nodeBrief(listed.state, 'spec').stdout), []);

  const unlisted = configRun(t, null);
  assert.deepEqual(passesLines(nodeBrief(unlisted.state, 'plan').stdout), []);
});

test("node-brief: development's implementation step prints that its approval passes by itself", t => {
  const dev = scratch(t);
  freeze(dev, { definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } });
  assert.deepEqual(passesLines(nodeBrief(dev.state, 'implementation').stdout), ['passes by itself: implementation-approval']);
  assert.deepEqual(passesLines(nodeBrief(dev.state, 'planning').stdout), []);
});

// The mark of a marking gate in a step's needs closure: `mark:`, one `pin:`
// per pin, one `remark:` per remark of every attempt, and `clickable:` when
// the chosen direction has a page. All of it is read through `markOf`; a run
// with no mark prints none of these lines.

const MARK_SOURCE = 'analysis/alternatives.md';
const MARK_AREAS = 'analysis/decision-areas.json';
const MARK_MOCKUPS = 'analysis/mockups';

function markDefinition(t) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'node-brief-mark-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'mark-sample.yml');
  fs.writeFileSync(file, `name: mark-sample
version: 1
nodes:
  alternatives:
    uses: direct:alternatives
    needs: []
    outputs:
      artifacts:
        alternatives: ${MARK_SOURCE}
        decision_areas: ${MARK_AREAS}
  sketches:
    uses: skill:mockup-studio
    needs: [alternatives]
    outputs:
      artifacts:
        mockups: ${MARK_MOCKUPS}
  direction-approval:
    type: gate
    needs: [alternatives, sketches]
    ask: "Which direction should the brief build on?"
    options:
      choose-direction: {effect: continue, marks: direction}
      more-directions: {effect: revise, reruns: alternatives, turn: more}
      stop-design: stop
  convergence:
    uses: direct:convergence
    needs: [direction-approval, alternatives]
  specification:
    uses: direct:specification
    needs: [convergence]
`);
  fs.writeFileSync(path.join(dir, 'mark-sample.md'), '# Mark sample\n\n## convergence\n\nAsk the rule cards.\n\n## specification\n\nWrite it.\n');
  return file;
}

const markDirection = (id, title) => ({ id, title, description: `${title} across every screen.`, pros: ['Reads at a glance'], cons: ['Less on screen'], key_pro: 'Reads at a glance', key_con: 'Less on screen' });

/** A run walked to `convergence`, its areas file and a drawn version on disk, the gate answered with `answer` and `extra` summary items. */
function markRun(t, { answer = null, items = [], drawn = true } = {}) {
  const run = scratch(t, { type: 'mark-sample', name: '2026-12-15-mark' });
  const definition = markDefinition(t);
  freeze(run, { definition });
  reach(run, { nodes: { alternatives: { status: 'completed' }, sketches: { status: 'completed' } } });
  const markdown = '# Alternatives\n\nCalm list and bold board.\n';
  fs.mkdirSync(path.join(run.dir, 'analysis'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, MARK_SOURCE), markdown);
  fs.writeFileSync(path.join(run.dir, MARK_AREAS), JSON.stringify({
    version: 1,
    source: { path: MARK_SOURCE, sha256: createHash('sha256').update(markdown).digest('hex') },
    areas: [{
      id: 'direction', area: 'Direction', question: 'Which whole direction should the screens take?', why: 'Every later rule follows from it.', directions: true,
      recommendation: null, alternatives: [markDirection('calm', 'Calm list'), markDirection('bold', 'Bold board')],
    }],
  }));
  const versions = path.join(run.dir, MARK_MOCKUPS, 'versions');
  if (drawn) {
  fs.mkdirSync(path.join(versions, 'v002'), { recursive: true });
  fs.mkdirSync(path.join(versions, 'v003'), { recursive: true });
  fs.writeFileSync(path.join(versions, 'index.json'), JSON.stringify({
    latest: 'v002',
    versions: [
      { version: 'v002', created: '2026-12-15T11:00:00Z', note: 'more', parent: null, changed: [] },
      { version: 'v003', created: '2026-12-15T12:00:00Z', note: 'clickable', parent: 'v002', changed: [], clickable: { version: 'v002', area: 'direction', option: 'calm' } },
    ],
  }));
  fs.writeFileSync(path.join(versions, 'v002', 'manifest.json'), JSON.stringify({ version: 'v002', screens: [{ slug: 'calm-list', title: 'Calendars', changed: true }, { slug: 'calm-detail', title: 'One calendar', changed: true }], areas: [{ id: 'direction', title: 'Direction', options: [{ id: 'calm', title: 'Calm list', screens: ['calm-list', 'calm-detail'] }, { id: 'bold', title: 'Bold board', screens: [] }] }] }));
  }
  // A remark is its own write, at a gate still open; the answer that completes the gate follows.
  for (const item of items) write(run, { node_summaries: { 'direction-approval': { decisions: [item] } } });
  if (answer !== null) {
    write(run, {
      nodes: { 'direction-approval': { status: 'completed' } },
      node_summaries: { 'direction-approval': { decisions: [{ option: 'choose-direction', by: 'operator', answered_by: 'Ola', via: 'terminal', at: '2026-12-15T13:00:00Z', ...answer }] } },
    });
  }
  return run;
}

const markLines = stdout => stdout.split('\n').filter(line => /^(mark|pin|remark|clickable): /.test(line));

test('node-brief: a step after a marked gate prints the mark, its pins, every remark and the clickable page', t => {
  const run = markRun(t, {
    items: [{ decision: 'Earlier attempt: too dense', remark: true, by: 'operator', answered_by: 'Ola' }],
    answer: { mark: { version: 'v002', direction: 'calm', pins: [{ screen: 'calm-list', words: 'Keep the share badge', spot: 'top right' }, { screen: 'calm-detail', words: 'Fold the history' }], remarks: ['Guests are rare'] } },
  });
  for (const node of ['convergence', 'specification']) {
    const result = nodeBrief(run.state, node);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(markLines(result.stdout), [
      'mark: Calm list (calm) — v002',
      'pin: calm-list — Keep the share badge (top right)',
      'pin: calm-detail — Fold the history',
      'remark: Earlier attempt: too dense',
      'remark: Guests are rare',
      'clickable: analysis/mockups/versions/v003/prototype.html (v003)',
    ].map(line => line.replace('analysis/mockups', path.relative(run.root, path.join(run.dir, MARK_MOCKUPS)).split(path.sep).join('/'))), node);
  }
});

test('node-brief: a mark written as text says so, and a step ahead of the gate or a run with no mark prints no mark line', t => {
  const run = markRun(t, { drawn: false, answer: { mark: { version: null, direction: 'bold' } } });
  assert.deepEqual(markLines(nodeBrief(run.state, 'convergence').stdout), ['mark: Bold board (bold) — written as text']);
  assert.deepEqual(markLines(nodeBrief(run.state, 'sketches').stdout), [], 'a step the gate comes after');
  const bare = markRun(t);
  assert.deepEqual(markLines(nodeBrief(bare.state, 'convergence').stdout), []);
});

test('node-brief: a mark recorded with an @ before the name prints the name without it, and the record keeps it', t => {
  const run = markRun(t, { drawn: false, answer: { answered_by: '@Ola', mark: { version: null, direction: 'bold' } } });
  assert.deepEqual(markLines(nodeBrief(run.state, 'convergence').stdout), ['mark: Bold board (bold) — written as text']);
  assert.match(fs.readFileSync(run.state, 'utf8'), /answered_by: "?@Ola"?/, 'state keeps the name as recorded');
});

/** The `- answers:` line of a brief, parsed, or null when it prints none. */
function answersOf(stdout) {
  const line = stdout.split('\n').find(each => each.startsWith('- answers: '));
  return line === undefined ? null : JSON.parse(line.slice('- answers: '.length));
}

test('node-brief: an explainer step lists the answers of the checkpoint it feeds, in picker order, with the options\' own outcomes', t => {
  const dev = scratch(t);
  freeze(dev, { definition: DEVELOPMENT, inputs: { task_description: 'Add a page' }, orchestrator: { options: { html_output: true } } });
  const brief = nodeBrief(dev.state, 'spec-audit');
  assert.equal(brief.code, 0, brief.stderr);
  const answers = answersOf(brief.stdout);
  assert.ok(Array.isArray(answers) && answers.length === 3, brief.stdout);
  // The line follows the check_script line.
  const lines = brief.stdout.split('\n');
  assert.ok(lines.findIndex(line => line.startsWith('- answers: ')) === lines.findIndex(line => line.startsWith('- check_script: ')) + 1);
  const gate = YAML_OPTIONS(DEVELOPMENT, 'specification-approval');
  assert.deepEqual(Object.values(gate).map(option => (typeof option === 'string' ? option : option.effect)), ['continue', 'revise', 'stop']);
  for (const each of answers) assert.ok(each.label !== '' && each.outcome !== '' && !/\n/.test(each.outcome), JSON.stringify(each));
  assert.equal(new Set(answers.map(each => each.outcome)).size, 3, 'three different outcomes');

  // A step that feeds no checkpoint prints none.
  assert.equal(answersOf(nodeBrief(dev.state, 'finalization').stdout), null);
});

test('node-brief: a step feeding two checkpoints lists the answers of the one whose guard holds', t => {
  const answersFor = findingsOnly => {
    const research = scratch(t, { type: 'research' });
    freeze(research, { definition: path.join(ENGINE_DIR, 'workflows', 'research.yml'), inputs: { question: 'A question', findings_only: findingsOnly } });
    const brief = nodeBrief(research.state, 'research-foundation');
    assert.equal(brief.code, 0, brief.stderr);
    return answersOf(brief.stdout);
  };
  const findings = answersFor(true);
  const foundation = answersFor(false);
  assert.equal(findings.length, 3);
  assert.equal(foundation.length, 5);
  assert.deepEqual(foundation.map(each => each.label).slice(0, 3), ['Continue to brainstorming', 'Continue to the design, skip brainstorming', 'Continue']);
});

test('node-brief: an answer\'s label prints as the definition gives it, a bare Continue included', t => {
  const research = scratch(t, { type: 'research' });
  freeze(research, { definition: path.join(ENGINE_DIR, 'workflows', 'research.yml'), inputs: { question: 'A question', findings_only: true } });
  const answers = answersOf(nodeBrief(research.state, 'research-foundation').stdout);
  assert.equal(answers[0].label, 'Continue');
});

/** A definition whose one step writes an explainer and feeds the run's last checkpoint, which gives no outcome sentences. */
function lastGateDefinition(t) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'node-brief-last-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'last-gate.yml');
  fs.writeFileSync(file, `name: last-gate
version: 1
nodes:
  draft:
    uses: direct:draft
    needs: []
    outputs:
      artifacts:
        draft: analysis/draft.md
        explainer: analysis/draft-explainer.html
  last-approval:
    type: gate
    needs: [draft]
    ask: "Approve the draft?"
    options:
      approve-draft: continue
      revise-draft: {effect: revise, reruns: draft}
      stop-here: stop
`);
  fs.writeFileSync(path.join(dir, 'last-gate.md'), '# Last gate\n\n## draft\n\nWrite the draft.\n');
  return file;
}

test('node-brief: the explainer\'s answers say what the checkpoint\'s own options say at the run\'s last gate and in a child run', t => {
  const outcomesOf = (orchestrator = {}) => {
    const run = scratch(t, { type: 'last-gate', name: '2026-12-21-last' });
    freeze(run, { definition: lastGateDefinition(t), orchestrator: { options: { html_output: true }, ...orchestrator } });
    const brief = nodeBrief(run.state, 'draft');
    assert.equal(brief.code, 0, brief.stderr);
    const answers = answersOf(brief.stdout);
    assert.ok(Array.isArray(answers), brief.stdout);
    return answers.map(each => each.outcome);
  };
  assert.deepEqual(outcomesOf(), ['Approves this and finishes the run.', 'Sends it back with your note, then asks you again.', 'Ends the run here.']);
  const parent = { parent: { run: '.maister/tasks/development/2026-01-04-book-club', node: 'notes' } };
  assert.deepEqual(outcomesOf(parent), [
    'Approves this and ends this run; book club goes on.',
    'Sends it back with your note, then asks you again.',
    'Stops this run and book club; nothing further runs.',
  ]);
});

/**
 * A definition whose checkpoint needs two steps, the explainer's and another
 * still pending when the explainer is briefed, and whose next step names that
 * other step in its own needs again.
 */
function repeatedNeedDefinition(t) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'node-brief-repeat-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'repeated-need.yml');
  fs.writeFileSync(file, `name: repeated-need
version: 1
nodes:
  draft:
    uses: direct:draft
    needs: []
    outputs:
      artifacts:
        draft: analysis/draft.md
        explainer: analysis/draft-explainer.html
  notes:
    uses: direct:notes
    needs: []
  draft-approval:
    type: gate
    needs: [draft, notes]
    ask: "Approve the draft?"
    options:
      approve-draft: continue
      revise-draft: {effect: revise, reruns: draft}
      stop-here: stop
  publish:
    uses: direct:publish
    needs: [draft-approval, notes]
`);
  fs.writeFileSync(path.join(dir, 'repeated-need.md'), '# Repeated need\n\n## draft\n\nWrite the draft.\n\n## notes\n\nWrite the notes.\n\n## publish\n\nPublish it.\n');
  return file;
}

test('node-brief: the explainer\'s continue answer reads every step the checkpoint needs as done, as the checkpoint does', t => {
  const run = scratch(t, { type: 'repeated-need', name: '2026-12-21-repeat' });
  freeze(run, { definition: repeatedNeedDefinition(t), orchestrator: { options: { html_output: true } } });
  const brief = nodeBrief(run.state, 'draft');
  assert.equal(brief.code, 0, brief.stderr);
  const answers = answersOf(brief.stdout);
  assert.ok(Array.isArray(answers), brief.stdout);
  write(run, { nodes: { draft: { status: 'completed' }, notes: { status: 'completed' } }, node_summaries: { draft: { summary: 'Drafted.' }, notes: { summary: 'Noted.' } } });
  const asked = verb(['gate-brief', `--state=${run.state}`, '--node=draft-approval', '--ask', '--picker=rich']);
  assert.equal(asked.code, 0, asked.stderr);
  for (const each of answers) assert.ok(asked.stdout.includes(each.outcome), `${each.outcome}\n${asked.stdout}`);
});

/** The options of one gate in a built-in definition, as written. */
function YAML_OPTIONS(file, gate) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const at = lines.findIndex(line => line === `  ${gate}:`);
  const start = lines.findIndex((line, index) => index > at && line.trim() === 'options:');
  const options = {};
  for (const line of lines.slice(start + 1)) {
    const match = /^ {6}([a-z-]+):\s*(.*)$/.exec(line);
    if (!match) break;
    options[match[1]] = /effect: ([a-z]+)/.exec(match[2])?.[1] ?? match[2];
  }
  return options;
}
