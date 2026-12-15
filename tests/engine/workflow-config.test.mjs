import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, freezePatch, readState, scratch, verb, walkTo } from '../helpers.mjs';

// The `workflows:` block of a project's config.yml: per workflow, the HTML
// pages its steps write (`html_companions`, the last layer over the
// definition, its overlays and the profile) and the gates it continues
// without asking (`auto_continue`, in auto-continue.test.mjs). Judged against
// the folded graph at the freeze and recorded in
// orchestrator.options.workflow_config, so a resumed run keeps what it
// started with; `validate` (`--check`) reports each bad entry with its file
// and dotted key.

const DEFINITION = path.join(FIXTURES, 'definitions', 'config-workflow.yml');
const NOTE = "note: ignored the supplied orchestrator.options.workflow_config; the freeze records it from the workflows block of the project's config.yml, so no patch sets it\n";

function config(run, text) {
  const file = path.join(run.root, '.maister', 'config.yml');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function frozen(t, text = null, { inputs = { publish: false } } = {}) {
  const run = scratch(t, { type: 'config-workflow', name: '2026-01-05-config' });
  if (text !== null) config(run, text);
  const { patch } = freezePatch({ definition: DEFINITION, orchestrator: { options: { inputs, html_output: true } } });
  const result = verb(['write-state', `--state=${run.state}`], patch, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(result.code, 0, result.stderr);
  return { run, result };
}

function put(dir, relative) {
  const file = path.join(dir, ...relative.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '# Page\n');
}

const recorded = run => readState(run).orchestrator.options?.workflow_config;
const configWarnings = stderr => stderr.split('\n').filter(line => line.startsWith('warning: workflows-config:')).map(line => line.slice('warning: '.length));
const missing = stdout => stdout.split('\n').filter(line => line.startsWith('companion-missing: '));

/**
 * Complete spec and plan with every markdown file on disk and the plan step's
 * pages kept from being drawn, their temp files left beside them, so the write
 * names each page the step owes.
 */
function completePlan(run) {
  put(run.dir, 'implementation/spec.md');
  put(run.dir, 'implementation/implementation-plan.md');
  put(run.dir, 'implementation/notes.md');
  put(run.dir, 'implementation/implementation-plan.html.tmp');
  put(run.dir, 'implementation/notes.html.tmp');
  walkTo(run, ['plan']);
  return verb(['write-state', `--state=${run.state}`], { nodes: { plan: { status: 'completed' } } });
}

test('a project with no workflows block freezes exactly the keys it always did', t => {
  const { run, result } = frozen(t, 'html_output: true\n');
  assert.equal(result.stderr, '');
  assert.doesNotMatch(fs.readFileSync(run.state, 'utf8'), /workflow_config/);
  assert.deepEqual(missing(completePlan(run).stdout), ['companion-missing: plan implementation/implementation-plan.html']);
});

test('the freeze records the entry for its workflow, and drops each bad entry with a warning naming file and key', t => {
  const { run, result } = frozen(t, [
    'html_output: true',
    'subagents:',
    '  workflows:',
    '    config-workflow: {}',
    'workflows:',
    '  config-workflow:',
    '    html_companions:',
    '      plan: []',
    '      ghost: [report]',
    '    auto_continue: [plan-approval, plan-approval-publish]',
    '  other-workflow:',
    '    auto_continue: [x]',
    '',
  ].join('\n'));
  assert.deepEqual(recorded(run), { html_companions: { plan: [] }, auto_continue: ['plan-approval', 'plan-approval-publish'] });
  // Only its own workflow's entry is judged at the freeze; another name is `--check`'s to report.
  assert.deepEqual(configWarnings(result.stderr), [
    'workflows-config:.maister/config.yml:workflows.config-workflow.html_companions.ghost — config-workflow has no step ghost; the entry is ignored',
  ]);
});

test('a step turned off owes no page: the write, run-context and run-complete all agree', t => {
  const { run } = frozen(t, 'workflows:\n  config-workflow:\n    html_companions:\n      plan: []\n');
  assert.deepEqual(missing(completePlan(run).stdout), []);
  const context = verb(['run-context', `--state=${run.state}`, '--node=plan']);
  assert.equal(context.code, 0, context.stderr);
  assert.match(context.stdout, /^companions: none$/m);
  // The step it leaves alone still owes its page.
  const spec = verb(['run-context', `--state=${run.state}`, '--node=spec']);
  assert.match(spec.stdout, /implementation\/spec\.html/);
});

test("a step's list replaces the definition's whole", t => {
  const { run } = frozen(t, 'workflows:\n  config-workflow:\n    html_companions:\n      plan: [notes]\n');
  assert.deepEqual(recorded(run), { html_companions: { plan: ['notes'] } });
  assert.deepEqual(missing(completePlan(run).stdout), ['companion-missing: plan implementation/notes.html']);
});

test('a list whose every key is unknown turns nothing off; only a list written empty does', t => {
  const { run, result } = frozen(t, 'workflows:\n  config-workflow:\n    html_companions:\n      plan: [nope]\n');
  assert.equal(recorded(run), undefined);
  assert.deepEqual(configWarnings(result.stderr), [
    'workflows-config:.maister/config.yml:workflows.config-workflow.html_companions.plan.0 — plan declares no artifact nope; it is ignored',
  ]);
  assert.deepEqual(missing(completePlan(run).stdout), ['companion-missing: plan implementation/implementation-plan.html']);
});

test('a resumed run keeps the config it started with, whatever the file says now', t => {
  const { run } = frozen(t, 'workflows:\n  config-workflow:\n    html_companions:\n      plan: []\n    auto_continue: [plan-approval]\n');
  config(run, 'workflows:\n  config-workflow:\n    html_companions:\n      plan: [plan, notes]\n');
  const resumed = verb(['resume-check', `--state=${run.state}`], undefined, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(resumed.code, 0, resumed.stderr);
  assert.deepEqual(recorded(run), { html_companions: { plan: [] }, auto_continue: ['plan-approval'] });
  assert.deepEqual(missing(completePlan(run).stdout), []);
});

test('a patch never sets options.workflow_config, at the freeze or after it', t => {
  const run = scratch(t, { type: 'config-workflow', name: '2026-01-05-config' });
  const { patch } = freezePatch({ definition: DEFINITION, orchestrator: { options: { inputs: { publish: false }, workflow_config: { auto_continue: ['plan-approval'] } } } });
  const frozenWrite = verb(['write-state', `--state=${run.state}`], patch, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(frozenWrite.code, 0, frozenWrite.stderr);
  assert.equal(frozenWrite.stderr, NOTE);
  assert.equal(recorded(run), undefined);
  const later = verb(['write-state', `--state=${run.state}`], { orchestrator: { options: { workflow_config: { auto_continue: ['plan-approval'] } } } });
  assert.equal(later.code, 0, later.stderr);
  assert.equal(later.stderr, NOTE);
  assert.equal(recorded(run), undefined);
});

test('a config.yml with CRLF line ends is read the same', t => {
  const { run } = frozen(t, 'html_output: true\r\nworkflows:\r\n  config-workflow:\r\n    html_companions:\r\n      plan: []\r\n');
  assert.deepEqual(recorded(run), { html_companions: { plan: [] } });
});

test('validate (--check) reports each bad entry with its file and dotted key, and starts nothing', t => {
  const run = scratch(t, { type: 'config-workflow', name: '2026-01-05-config' });
  config(run, [
    'workflows:',
    '  config-workflow:',
    '    html_companions:',
    '      plan: [plan, plan]',
    '      ghost: []',
    '    auto_continue: [plan-approval-publish, nonesuch, route, build]',
    '    approve: yes',
    '  nonesuch-workflow:',
    '    auto_continue: [x]',
    '  development:',
    '    auto_continue: [planning-approval]',
    '',
  ].join('\n'));
  const result = verb(['validate', `--definition=${DEFINITION}`], undefined, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(result.code, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, true);
  const at = '.maister/config.yml';
  assert.deepEqual(report.warnings.filter(each => each.startsWith('workflows-config:')), [
    `workflows-config:${at}:workflows.nonesuch-workflow — no workflow named nonesuch-workflow; the entry is ignored`,
    `workflows-config:${at}:workflows.config-workflow.approve — not a key here, so it is ignored; the accepted keys are html_companions, explainers, auto_continue, ask`,
    `workflows-config:${at}:workflows.config-workflow.html_companions.plan — a list of the step's artifact keys, none twice, is expected, not a list; the entry is ignored`,
    `workflows-config:${at}:workflows.config-workflow.html_companions.ghost — config-workflow has no step ghost; the entry is ignored`,
    `workflows-config:${at}:workflows.config-workflow.auto_continue.1 — config-workflow has no gate nonesuch; the entry is ignored`,
    `workflows-config:${at}:workflows.config-workflow.auto_continue.3 — build is a step, not a gate; only a gate may be listed, so the entry is ignored`,
  ]);
  assert.equal(fs.existsSync(run.state), false);
});

test('validate reports a workflows block that is not a mapping, or that the reader refuses', t => {
  const run = scratch(t, { type: 'config-workflow', name: '2026-01-05-config' });
  config(run, 'workflows: [development]\n');
  const listed = JSON.parse(verb(['validate', `--definition=${DEFINITION}`], undefined, { CLAUDE_PROJECT_DIR: run.root }).stdout);
  assert.deepEqual(listed.warnings.filter(each => each.startsWith('workflows-config:')), [
    'workflows-config:.maister/config.yml:workflows — a mapping of workflow name to its settings is expected, not a list; it is ignored',
  ]);
  config(run, 'workflows:\n  config-workflow:\n    auto_continue: plan-approval\n');
  const scalar = JSON.parse(verb(['validate', `--definition=${DEFINITION}`], undefined, { CLAUDE_PROJECT_DIR: run.root }).stdout);
  assert.deepEqual(scalar.warnings.filter(each => each.startsWith('workflows-config:')), [
    'workflows-config:.maister/config.yml:workflows.config-workflow.auto_continue — a list of gate ids is expected, not "plan-approval"; it is ignored, and every gate is asked',
  ]);
});

// The lists of gates a run passes by itself: a project's `auto_continue` may
// name a gate with several continues, never one whose continue takes a mark or
// one the definition always asks; the definition's `driven_auto_continue`
// joins the defaults only under a driver that suspends, and a project's `ask`
// naming one of its gates keeps it asked there and draws no warning anywhere.

const LISTED = [
  'name: listed-workflow',
  'version: 1',
  'driven_auto_continue: [problem-approval]',
  'always_ask: [brief-approval]',
  'nodes:',
  '  problem: {uses: direct:problem, needs: []}',
  '  problem-approval:',
  '    type: gate',
  '    needs: [problem]',
  '    ask: "Which scope should the work take?"',
  '    options:',
  '      start-small: {effect: continue, sets: {wide: false}}',
  '      start-wide: {effect: continue, sets: {wide: true}}',
  '      stop-here: stop',
  '  alternatives:',
  '    uses: direct:alternatives',
  '    needs: [problem-approval]',
  '    outputs:',
  '      artifacts: {decision_areas: analysis/decision-areas.json}',
  '  direction-approval:',
  '    type: gate',
  '    needs: [alternatives]',
  '    ask: "Which direction should the brief build on?"',
  '    options:',
  '      choose-direction: {effect: continue, marks: direction}',
  '      stop-design: stop',
  '  brief: {uses: direct:brief, needs: [direction-approval]}',
  '  brief-approval:',
  '    type: gate',
  '    needs: [brief]',
  '    ask: "Brief written. Hand it on?"',
  '    options:',
  '      hand-on: continue',
  '      stop-here: stop',
  '  wrap-approval:',
  '    type: gate',
  '    needs: [brief-approval]',
  '    ask: "Wrapped up. Close?"',
  '    options:',
  '      close: continue',
  '      stop-here: stop',
  '',
].join('\n');

/** The listed workflow's definition written into the scratch project, its path returned. */
function listedDefinition(run) {
  const dir = path.join(run.root, 'defs');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'listed-workflow.yml');
  fs.writeFileSync(file, LISTED);
  fs.writeFileSync(path.join(dir, 'listed-workflow.md'), '# Listed workflow — node prose\n\n## `problem`\n\nFrame it.\n\n## `alternatives`\n\nWrite the areas.\n\n## `brief`\n\nWrite it.\n');
  return file;
}

function listedFrozen(t, text = null, orchestrator = {}) {
  const run = scratch(t, { type: 'listed-workflow', name: '2026-01-07-listed' });
  if (text !== null) config(run, text);
  const { patch } = freezePatch({ definition: listedDefinition(run), orchestrator: { ...orchestrator, options: { html_output: false } } });
  const result = verb(['write-state', `--state=${run.state}`], patch, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(result.code, 0, result.stderr);
  return { run, result };
}

const at = '.maister/config.yml';

test("a project's auto_continue naming a marking or an always-asked gate is ignored with a warning; a gate with several continues is kept", t => {
  const { run, result } = listedFrozen(t, 'workflows:\n  listed-workflow:\n    auto_continue: [problem-approval, direction-approval, brief-approval]\n');
  assert.deepEqual(configWarnings(result.stderr), [
    `workflows-config:${at}:workflows.listed-workflow.auto_continue.1 — direction-approval has a continue that takes a mark, which only a person or a driver gives; the gate is asked as usual`,
    `workflows-config:${at}:workflows.listed-workflow.auto_continue.2 — brief-approval is in the workflow's always_ask: the workflow always asks it, so the entry is ignored`,
  ]);
  assert.deepEqual(recorded(run), { auto_continue: ['problem-approval'] });
});

test('the driven list joins the defaults only under a driver that suspends', t => {
  const { run: terminal } = listedFrozen(t);
  assert.equal(recorded(terminal), undefined);
  for (const kind of ['dispatch', 'cockpit']) {
    const { run } = listedFrozen(t, null, { driver: { kind, cwd: '/work' } });
    assert.deepEqual(recorded(run), { auto_continue: ['problem-approval'], by_default: ['problem-approval'] }, kind);
  }
});

test("a project's ask naming a driven gate draws no warning, in a terminal freeze or a check; one naming a gate in neither list still warns", t => {
  const text = 'workflows:\n  listed-workflow:\n    ask: [problem-approval, wrap-approval]\n';
  const warned = `workflows-config:${at}:workflows.listed-workflow.ask.1 — listed-workflow does not continue wrap-approval by itself, so it is asked already; the entry is ignored`;
  const { run, result } = listedFrozen(t, text);
  assert.deepEqual(configWarnings(result.stderr), [warned]);
  assert.equal(recorded(run), undefined);
  const check = verb(['validate', `--definition=${path.join(run.root, 'defs', 'listed-workflow.yml')}`], undefined, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(check.code, 0, check.stderr);
  assert.deepEqual(JSON.parse(check.stdout).warnings.filter(each => each.startsWith('workflows-config:')), [warned]);
  const { result: driven } = listedFrozen(t, text, { driver: { kind: 'dispatch', cwd: '/work' } });
  assert.deepEqual(configWarnings(driven.stderr), [warned]);
});

test("a definition's auto_continue naming a gate with several continues is kept at the freeze", t => {
  const run = scratch(t, { type: 'config-workflow', name: '2026-01-05-config' });
  const dir = path.join(run.root, 'defs');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'config-workflow.yml');
  fs.writeFileSync(file, fs.readFileSync(DEFINITION, 'utf8').replace('html_companions:', 'auto_continue: [route]\n\nhtml_companions:'));
  fs.copyFileSync(DEFINITION.replace(/\.yml$/, '.md'), path.join(dir, 'config-workflow.md'));
  const { patch } = freezePatch({ definition: file, orchestrator: { options: { inputs: { publish: false }, html_output: false } } });
  const result = verb(['write-state', `--state=${run.state}`], patch, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(recorded(run), { auto_continue: ['route'], by_default: ['route'] });
});
