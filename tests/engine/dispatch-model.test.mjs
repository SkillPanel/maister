import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, ROOT, freezePatch, maskRoot, scratch, verb } from '../helpers.mjs';

// `dispatch-model` prints the model and effort an agent call carries, one line
// per agent, resolved by one precedence order: the plan tier; every entry naming
// the agent, from the profile, the overlay, the project's node, workflow and
// agent scopes and the shipped agents; the defaults in the same order; and the
// host. `omit` leaves the field off the call.

function config(run, text) {
  const file = path.join(run.root, '.maister', 'config.yml');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function overlay(run, text) {
  const file = path.join(run.root, '.maister', 'workflows', 'development.overlay.yml');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `extends: development\nversion: 1\n${text}`);
  return file;
}

/** Freeze the sample (workflow `development`, nodes analysis, approval, implementation, research). */
function freezeRun(run, options = {}) {
  const result = verb(['write-state', `--state=${run.state}`], freezePatch(options).patch, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(result.code, 0, result.stderr);
}

/** One `dispatch-model` call; `state` false runs it standalone from the project root. */
function dispatch(run, args, { state = true, host = 'claude' } = {}) {
  const flags = [...(state ? [`--state=${run.state}`] : []), ...(host ? [`--host=${host}`] : []), ...args];
  return verb(['dispatch-model', ...flags], undefined, { CLAUDE_PROJECT_DIR: run.root });
}

/** The line for one agent, asserting the call succeeded. */
function lineOf(run, agent, args = [], options = {}) {
  const result = dispatch(run, [`--agent=${agent}`, ...args], options);
  assert.equal(result.code, 0, result.stderr);
  return result.stdout.split('\n')[0];
}

// ---------------------------------------------------------------------------
// precedence, one level each
// ---------------------------------------------------------------------------

test('level 1: the plan tier wins for an agent whose entry is choose: by-plan-tier', t => {
  const run = scratch(t);
  config(run, 'subagents:\n  default: { tier: deep }\n  agents:\n    task-group-implementer: { choose: by-plan-tier, unassessed: deep }\n');
  freezeRun(run);
  assert.equal(lineOf(run, 'task-group-implementer', ['--tier=light']),
    'task-group-implementer: model haiku, effort high — source: plan tier light within project agents.task-group-implementer');
});

test('--tier is ignored for an agent whose entry is no by-plan-tier policy, with one note naming them', t => {
  const run = scratch(t);
  config(run, 'subagents:\n  agents:\n    spec-auditor: { model: sonnet }\n    task-group-implementer: { choose: by-plan-tier, ceiling: standard }\n');
  freezeRun(run);
  const result = dispatch(run, ['--agent=explore,task-group-implementer,spec-auditor,task-classifier', '--tier=deep'], { host: 'copilot' });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, [
    'explore: model claude-haiku-5.5, effort high — source: shipped agents.Explore, tier light',
    'task-group-implementer: model claude-sonnet-5.5, effort omit — source: plan tier deep, clamped to standard within project agents.task-group-implementer',
    'spec-auditor: model claude-sonnet-5.5, effort omit — source: shipped agents.spec-auditor, tier standard',
    'task-classifier: model claude-haiku-5.5, effort high — source: shipped agents.task-classifier, tier light',
    '',
    'note: --tier=deep was ignored for explore, spec-auditor, task-classifier: a plan tier applies only to an agent whose entry is choose: by-plan-tier, so they resolve as without one',
    '',
  ].join('\n'));

  // One agent, on Claude Code: its pin answers and the note is singular.
  const one = dispatch(run, ['--agent=spec-auditor', '--tier=light']);
  assert.equal(one.stdout, 'spec-auditor: model sonnet, effort omit — source: project agents.spec-auditor\n\n'
    + 'note: --tier=light was ignored for spec-auditor: a plan tier applies only to an agent whose entry is choose: by-plan-tier, so it resolves as without one\n');
});

test('level 2: the selected profile wins over the overlay', t => {
  const run = scratch(t);
  const file = overlay(run, 'subagents:\n  agents:\n    gap-analyzer: { tier: standard }\nprofiles:\n  premium:\n    subagents: { agents: { gap-analyzer: { tier: deep } } }\n');
  freezeRun(run, { overlays: [file], profile: 'premium' });
  assert.equal(lineOf(run, 'gap-analyzer'), 'gap-analyzer: model opus, effort omit — source: profile agents.gap-analyzer, tier deep');
});

test('level 3: the overlay wins over the project\'s node scope', t => {
  const run = scratch(t);
  config(run, 'subagents:\n  workflows:\n    development:\n      nodes:\n        analysis: { agents: { Explore: { tier: deep } } }\n');
  const file = overlay(run, 'subagents:\n  agents:\n    Explore: { tier: light }\n');
  freezeRun(run, { overlays: [file] });
  assert.equal(lineOf(run, 'Explore', ['--node=analysis']), 'Explore: model haiku, effort high — source: overlay agents.Explore, tier light');
});

test('level 4: the project\'s node scope wins over its workflow scope', t => {
  const run = scratch(t);
  config(run, [
    'subagents:',
    '  workflows:',
    '    development:',
    '      agents: { Explore: { tier: light } }',
    '      nodes:',
    '        analysis: { agents: { Explore: { tier: standard, effort: high } } }',
    '',
  ].join('\n'));
  freezeRun(run);
  assert.equal(lineOf(run, 'Explore', ['--node=analysis']),
    'Explore: model sonnet, effort high — source: project workflows.development.nodes.analysis.agents.Explore, tier standard');
  // Another node of the run reads the workflow scope.
  assert.equal(lineOf(run, 'Explore', ['--node=implementation']),
    'Explore: model haiku, effort high — source: project workflows.development.agents.Explore, tier light');
});

test('level 5: the project\'s workflow scope wins over its agents', t => {
  const run = scratch(t);
  config(run, 'subagents:\n  agents:\n    information-gatherer: { tier: deep }\n  workflows:\n    development:\n      agents: { information-gatherer: { tier: light } }\n    research:\n      agents: { information-gatherer: { tier: standard } }\n');
  freezeRun(run);
  assert.equal(lineOf(run, 'information-gatherer'),
    'information-gatherer: model haiku, effort high — source: project workflows.development.agents.information-gatherer, tier light');
});

test('level 6: the project\'s agents win over its default', t => {
  const run = scratch(t);
  config(run, 'subagents:\n  default: { tier: standard }\n  agents:\n    spec-auditor: { model: opus, effort: high }\n');
  freezeRun(run);
  assert.equal(lineOf(run, 'spec-auditor'), 'spec-auditor: model opus, effort high — source: project agents.spec-auditor');
});

test('level 7: the shipped agents win over the project\'s default, which covers only the agents nobody names', t => {
  const run = scratch(t);
  config(run, 'subagents:\n  default: { tier: standard }\n');
  freezeRun(run);
  assert.equal(lineOf(run, 'project-analyzer'), 'project-analyzer: model haiku, effort high — source: shipped agents.project-analyzer, tier light');
  assert.equal(lineOf(run, 'docs-operator'), 'docs-operator: model omit, effort omit — source: shipped agents.docs-operator');
  assert.equal(lineOf(run, 'gap-analyzer'), 'gap-analyzer: model sonnet, effort omit — source: project default, tier standard');
});

test('a project entry naming a clerical agent still wins over the shipped light pick', t => {
  const run = scratch(t);
  config(run, 'subagents:\n  default: { tier: deep }\n  agents:\n    project-analyzer: { tier: standard }\n');
  freezeRun(run);
  assert.equal(lineOf(run, 'project-analyzer'), 'project-analyzer: model sonnet, effort omit — source: project agents.project-analyzer, tier standard');
  assert.equal(lineOf(run, 'task-classifier'), 'task-classifier: model haiku, effort high — source: shipped agents.task-classifier, tier light');
});

test('every entry naming the agent wins over every default, an overlay\'s default included', t => {
  const run = scratch(t);
  config(run, 'subagents:\n  agents:\n    gap-analyzer: { tier: light }\n');
  freezeRun(run, { overlays: [overlay(run, 'subagents:\n  default: { tier: deep }\n')] });
  assert.equal(lineOf(run, 'gap-analyzer'), 'gap-analyzer: model haiku, effort high — source: project agents.gap-analyzer, tier light');
  assert.equal(lineOf(run, 'project-analyzer'), 'project-analyzer: model haiku, effort high — source: shipped agents.project-analyzer, tier light');
  // An agent nobody names takes the most specific default: the overlay's over the project's.
  assert.equal(lineOf(run, 'information-gatherer'), 'information-gatherer: model opus, effort omit — source: overlay default, tier deep');
});

test('level 8: the shipped agents put the clerical agents on light', t => {
  const run = scratch(t);
  freezeRun(run);
  const result = dispatch(run, ['--agent=project-analyzer,task-classifier,test-suite-runner,html-companion-writer,question-reader']);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, [
    'project-analyzer: model haiku, effort high — source: shipped agents.project-analyzer, tier light',
    'task-classifier: model haiku, effort high — source: shipped agents.task-classifier, tier light',
    'test-suite-runner: model haiku, effort high — source: shipped agents.test-suite-runner, tier light',
    'html-companion-writer: model haiku, effort high — source: shipped agents.html-companion-writer, tier light',
    'question-reader: model haiku, effort high — source: shipped agents.question-reader, tier light',
    '',
  ].join('\n'));
});

test('the docs operator and the standards scanner run on the session\'s model on Claude Code and on standard on Copilot', t => {
  const run = scratch(t);
  const agents = ['--agent=docs-operator,standards-scanner'];
  assert.equal(dispatch(run, agents, { state: false }).stdout,
    'docs-operator: model omit, effort omit — source: shipped agents.docs-operator\n'
    + 'standards-scanner: model omit, effort omit — source: shipped agents.standards-scanner\n');
  assert.equal(dispatch(run, agents, { state: false, host: 'copilot' }).stdout,
    'docs-operator: model claude-sonnet-5.5, effort omit — source: shipped agents.docs-operator, tier standard\n'
    + 'standards-scanner: model claude-sonnet-5.5, effort omit — source: shipped agents.standards-scanner, tier standard\n');
  // Under the plugin's own prefix, and frozen into a run, the answer is the same.
  freezeRun(run);
  assert.equal(lineOf(run, 'maister:standards-scanner'), 'maister:standards-scanner: model omit, effort omit — source: shipped agents.standards-scanner');
  assert.equal(lineOf(run, 'docs-operator', [], { host: 'copilot' }), 'docs-operator: model claude-sonnet-5.5, effort omit — source: shipped agents.docs-operator, tier standard');

  // A project entry naming one wins on each host, and a per-host inherit is the project's own to write.
  const own = scratch(t);
  config(own, 'subagents:\n  agents:\n    standards-scanner: { tier: light }\n    docs-operator: { tier: { claude: standard, copilot: inherit } }\n');
  assert.equal(lineOf(own, 'standards-scanner', [], { state: false }), 'standards-scanner: model haiku, effort high — source: project agents.standards-scanner, tier light');
  assert.equal(lineOf(own, 'standards-scanner', [], { state: false, host: 'copilot' }), 'standards-scanner: model claude-haiku-5.5, effort high — source: project agents.standards-scanner, tier light');
  assert.equal(lineOf(own, 'docs-operator', [], { state: false }), 'docs-operator: model sonnet, effort omit — source: project agents.docs-operator, tier standard');
  assert.equal(lineOf(own, 'docs-operator', [], { state: false, host: 'copilot' }), 'docs-operator: model omit, effort omit — source: project agents.docs-operator');
});

test('with no config, Explore and the clerical agents run on Haiku at high effort, on either host', t => {
  const run = scratch(t);
  assert.equal(dispatch(run, ['--agent=Explore,project-analyzer'], { state: false }).stdout,
    'Explore: model haiku, effort high — source: shipped agents.Explore, tier light\n'
    + 'project-analyzer: model haiku, effort high — source: shipped agents.project-analyzer, tier light\n');
  assert.equal(dispatch(run, ['--agent=explore,project-analyzer'], { state: false, host: 'copilot' }).stdout,
    'explore: model claude-haiku-5.5, effort high — source: shipped agents.Explore, tier light\n'
    + 'project-analyzer: model claude-haiku-5.5, effort high — source: shipped agents.project-analyzer, tier light\n');
});

test('the light rung\'s high effort yields to an entry\'s own effort and to a project cell that sets one', t => {
  const own = scratch(t);
  config(own, 'subagents:\n  agents:\n    project-analyzer: { tier: light, effort: low }\n    Explore: { tier: light, effort: inherit }\n');
  assert.equal(lineOf(own, 'project-analyzer', [], { state: false }), 'project-analyzer: model haiku, effort low — source: project agents.project-analyzer, tier light');
  assert.equal(lineOf(own, 'Explore', [], { state: false }), 'Explore: model haiku, effort omit — source: project agents.Explore, tier light');

  // A project cell is laid over the shipped one: without an effort the high effort stays.
  const remapped = scratch(t);
  config(remapped, 'subagents:\n  tiers:\n    light: { claude: sonnet, copilot: gpt-6-luna }\n');
  assert.equal(lineOf(remapped, 'project-analyzer', [], { state: false }), 'project-analyzer: model sonnet, effort high — source: shipped agents.project-analyzer, tier light');
  assert.equal(lineOf(remapped, 'project-analyzer', [], { state: false, host: 'copilot' }), 'project-analyzer: model gpt-6-luna, effort high — source: shipped agents.project-analyzer, tier light');

  // A cell with its own effort uses it, and inherit sends none.
  const medium = scratch(t);
  config(medium, 'subagents:\n  tiers:\n    light: { effort: medium }\n');
  assert.equal(lineOf(medium, 'Explore', [], { state: false }), 'Explore: model haiku, effort medium — source: shipped agents.Explore, tier light');
  const off = scratch(t);
  config(off, 'subagents:\n  tiers:\n    light: { effort: inherit }\n');
  assert.equal(lineOf(off, 'Explore', [], { state: false }), 'Explore: model haiku, effort omit — source: shipped agents.Explore, tier light');
});

test('with no config the implementer runs on the planner\'s tier, unassessed on standard, with no budget on any rung', t => {
  const run = scratch(t);
  freezeRun(run);
  const within = 'within shipped agents.task-group-implementer';
  assert.equal(lineOf(run, 'task-group-implementer', ['--tier=light']), `task-group-implementer: model haiku, effort high — source: plan tier light ${within}`);
  assert.equal(lineOf(run, 'task-group-implementer', ['--tier=standard']), `task-group-implementer: model sonnet, effort omit — source: plan tier standard ${within}`);
  assert.equal(lineOf(run, 'task-group-implementer', ['--tier=deep']), `task-group-implementer: model opus, effort omit — source: plan tier deep ${within}`);
  assert.equal(lineOf(run, 'task-group-implementer'),
    'task-group-implementer: model sonnet, effort omit — source: shipped agents.task-group-implementer, unassessed: standard');

  const log = path.join(run.dir, 'implementation', 'work-log.md');
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const group = n => `## 2026-01-05 10:0${n} - Group ${n} Complete (wave ${n})\n**Model**: opus (tier deep, planner: "a schema change")\n`;
  // Four deep groups already logged: the fifth still dispatches on deep with no note to ask.
  fs.writeFileSync(log, [1, 2, 3, 4].map(group).join(''));
  assert.equal(dispatch(run, ['--agent=task-group-implementer', '--tier=deep']).stdout,
    `task-group-implementer: model opus, effort omit — source: plan tier deep ${within}\n`);
});

test('the budget init shows as a commented example still stops a run once uncommented', t => {
  const run = scratch(t);
  config(run, [
    'subagents:',
    '  agents:',
    '    task-group-implementer:',
    '      choose: by-plan-tier',
    '      allowed: [light, standard, deep]',
    '      unassessed: standard',
    '      ceiling: { claude: deep, copilot: standard }',
    '      budget: { deep: 3 }',
    '',
  ].join('\n'));
  freezeRun(run);
  const log = path.join(run.dir, 'implementation', 'work-log.md');
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const group = n => `## 2026-01-05 10:0${n} - Group ${n} Complete (wave ${n})\n**Model**: opus (tier deep, planner: "a schema change")\n`;
  fs.writeFileSync(log, group(1) + group(2));
  assert.equal(dispatch(run, ['--agent=task-group-implementer', '--tier=deep']).stdout.split('\n').slice(1).join('\n'),
    '\nnote: task-group-implementer budget: 2 of 3 groups on deep used in this run\n');
  fs.appendFileSync(log, group(3));
  assert.equal(dispatch(run, ['--agent=task-group-implementer', '--tier=deep']).stdout.split('\n').slice(1).join('\n'),
    '\nnote: task-group-implementer budget: 3 of 3 groups on deep used in this run — ask before dispatching another group on deep\n');
});

test('on Copilot the shipped implementer stops at standard, and a deep group clamped there draws no budget note', t => {
  const run = scratch(t);
  freezeRun(run);
  const within = 'within shipped agents.task-group-implementer';
  const copilot = { host: 'copilot' };
  assert.equal(lineOf(run, 'task-group-implementer', ['--tier=light'], copilot), `task-group-implementer: model claude-haiku-5.5, effort high — source: plan tier light ${within}`);
  assert.equal(lineOf(run, 'task-group-implementer', ['--tier=standard'], copilot), `task-group-implementer: model claude-sonnet-5.5, effort omit — source: plan tier standard ${within}`);
  assert.equal(lineOf(run, 'task-group-implementer', [], copilot),
    'task-group-implementer: model claude-sonnet-5.5, effort omit — source: shipped agents.task-group-implementer, unassessed: standard');
  const log = path.join(run.dir, 'implementation', 'work-log.md');
  fs.mkdirSync(path.dirname(log), { recursive: true });
  fs.writeFileSync(log, [1, 2, 3].map(n => `## Group ${n} Complete (wave 1)\n**Model**: opus (tier deep, planner: "a schema change")\n`).join(''));
  assert.equal(dispatch(run, ['--agent=task-group-implementer', '--tier=deep'], copilot).stdout,
    `task-group-implementer: model claude-sonnet-5.5, effort omit — source: plan tier deep, clamped to standard ${within}\n`);
});

test('a ceiling given per host is read for the host, and a project can raise Copilot\'s', t => {
  const run = scratch(t);
  config(run, 'subagents:\n  agents:\n    task-group-implementer: { choose: by-plan-tier, ceiling: { copilot: deep, claude: standard } }\n');
  freezeRun(run);
  const within = 'within project agents.task-group-implementer';
  assert.equal(lineOf(run, 'task-group-implementer', ['--tier=deep'], { host: 'copilot' }), `task-group-implementer: model claude-opus-5.5, effort omit — source: plan tier deep ${within}`);
  assert.equal(lineOf(run, 'task-group-implementer', ['--tier=deep']), `task-group-implementer: model sonnet, effort omit — source: plan tier deep, clamped to standard ${within}`);
  // A host the ceiling does not name has the top rung.
  const one = scratch(t);
  config(one, 'subagents:\n  agents:\n    task-group-implementer: { choose: by-plan-tier, ceiling: { copilot: light } }\n');
  assert.equal(lineOf(one, 'task-group-implementer', ['--tier=deep'], { state: false }), 'task-group-implementer: model opus, effort omit — source: plan tier deep within project agents.task-group-implementer');
  assert.equal(lineOf(one, 'task-group-implementer', ['--tier=deep'], { state: false, host: 'copilot' }),
    'task-group-implementer: model claude-haiku-5.5, effort high — source: plan tier deep, clamped to light within project agents.task-group-implementer');
});

/** The agents maister's table puts on deep on Claude Code and on standard on Copilot. */
const REVIEWERS = ['spec-conformance-review', 'code-risk-review', 'simplicity-review', 'spec-auditor'];

test('with no config the reviewers run on deep on Claude Code and on standard on Copilot', t => {
  const run = scratch(t);
  for (const [host, model, rung] of [['claude', 'opus', 'deep'], ['copilot', 'claude-sonnet-5.5', 'standard']]) {
    const result = dispatch(run, [`--agent=${REVIEWERS.join(',')}`], { state: false, host });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout, REVIEWERS.map(agent => `${agent}: model ${model}, effort omit — source: shipped agents.${agent}, tier ${rung}\n`).join(''));
  }
  // The runners and the planner keep the session's model.
  freezeRun(run);
  for (const host of ['claude', 'copilot']) {
    assert.equal(dispatch(run, ['--agent=verification-runner,implementation-planner'], { host }).stdout,
      'verification-runner: model omit, effort omit — source: shipped default\n'
      + 'implementation-planner: model omit, effort omit — source: shipped default\n');
  }
});

test('a project entry replaces a reviewer\'s built-in tier, a per-host one raising Copilot to deep', t => {
  const run = scratch(t);
  config(run, 'subagents:\n  agents:\n    code-risk-review: { tier: { claude: standard, copilot: deep } }\n    spec-auditor: { tier: light }\n');
  freezeRun(run);
  assert.equal(lineOf(run, 'code-risk-review'), 'code-risk-review: model sonnet, effort omit — source: project agents.code-risk-review, tier standard');
  assert.equal(lineOf(run, 'code-risk-review', [], { host: 'copilot' }),
    'code-risk-review: model claude-opus-5.5, effort omit — source: project agents.code-risk-review, tier deep');
  assert.equal(lineOf(run, 'spec-auditor', [], { host: 'copilot' }),
    'spec-auditor: model claude-haiku-5.5, effort high — source: project agents.spec-auditor, tier light');
  assert.equal(lineOf(run, 'simplicity-review'), 'simplicity-review: model opus, effort omit — source: shipped agents.simplicity-review, tier deep');
});

test('a per-host tier that does not name the host is passed over there, and the next level answers', t => {
  const run = scratch(t);
  config(run, 'subagents:\n  default: { tier: light }\n  agents:\n    code-risk-review: { tier: { claude: light } }\n    gap-analyzer: { tier: { claude: deep }, effort: high }\n');
  freezeRun(run);
  assert.equal(lineOf(run, 'code-risk-review'), 'code-risk-review: model haiku, effort high — source: project agents.code-risk-review, tier light');
  assert.equal(lineOf(run, 'code-risk-review', [], { host: 'copilot' }),
    'code-risk-review: model claude-sonnet-5.5, effort omit — source: shipped agents.code-risk-review, tier standard');
  assert.equal(lineOf(run, 'gap-analyzer'), 'gap-analyzer: model opus, effort high — source: project agents.gap-analyzer, tier deep');
  assert.equal(lineOf(run, 'gap-analyzer', [], { host: 'copilot' }),
    'gap-analyzer: model claude-haiku-5.5, effort high — source: project default, tier light');
  // inherit is a rung of the map too.
  const own = scratch(t);
  config(own, 'subagents:\n  agents:\n    code-risk-review: { tier: { claude: inherit, copilot: deep } }\n');
  assert.equal(lineOf(own, 'code-risk-review', [], { state: false }), 'code-risk-review: model omit, effort omit — source: project agents.code-risk-review');
});

test('a malformed per-host tier refuses the block, naming the field', t => {
  for (const tier of ['{ claude: huge }', '{ copilot: standard, otherhost: deep }', '{}', '[deep, standard]']) {
    const run = scratch(t);
    config(run, `subagents:\n  agents:\n    code-risk-review: { tier: ${tier} }\n`);
    const result = dispatch(run, ['--agent=code-risk-review'], { state: false });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout, 'code-risk-review: model opus, effort omit — source: shipped agents.code-risk-review, tier deep\n', tier);
    assert.match(result.stderr,
      /^warning: subagents-error:\.maister\/config\.yml:subagents\.agents\.code-risk-review\.tier — .* is not a tier: write one of light, standard, deep, inherit, or one per host, such as \{claude: deep, copilot: standard\}; the whole subagents block is refused and the shipped defaults apply\n$/, tier);
  }
});

const BUILT_IN_FIX_LOOPS = [['development', 'verification'], ['performance', 'verification'], ['migration', 'issue-resolution']];

/** A run frozen from one of the built-in workflow definitions, with `config` as its config.yml when given. */
function freezeBuiltIn(t, workflow, configText = null) {
  const run = scratch(t, { type: workflow });
  if (configText !== null) config(run, configText);
  freezeRun(run, { definition: path.join(ENGINE_DIR, 'workflows', `${workflow}.yml`), inputs: { task_description: 'Sample task' } });
  return run;
}

test('with no config the built-in verification fix loops hand their fixes to the session\'s model, and plan groups keep theirs', t => {
  for (const [workflow, node] of BUILT_IN_FIX_LOOPS) {
    const run = freezeBuiltIn(t, workflow);
    const source = `shipped workflows.${workflow}.nodes.${node}.agents.task-group-implementer`;
    for (const host of ['claude', 'copilot']) {
      assert.equal(lineOf(run, 'maister:task-group-implementer', [`--node=${node}`], { host }),
        `maister:task-group-implementer: model omit, effort omit — source: ${source}`, `${workflow} on ${host}`);
    }
    // A plan group without a tier, in the implementation node, still runs on standard.
    const implementation = workflow === 'migration' ? 'execution' : 'implementation';
    assert.equal(lineOf(run, 'task-group-implementer', [`--node=${implementation}`]),
      'task-group-implementer: model sonnet, effort omit — source: shipped agents.task-group-implementer, unassessed: standard');
  }
});

test('a project setting overrides the fix loops\' default, for one node or for the implementer everywhere', t => {
  const node = freezeBuiltIn(t, 'development', 'subagents:\n  workflows:\n    development:\n      nodes:\n        verification: { agents: { task-group-implementer: { tier: deep } } }\n');
  assert.equal(lineOf(node, 'task-group-implementer', ['--node=verification']),
    'task-group-implementer: model opus, effort omit — source: project workflows.development.nodes.verification.agents.task-group-implementer, tier deep');

  // Any project entry naming the implementer outranks maister's own, its node entries included.
  const everywhere = freezeBuiltIn(t, 'migration', 'subagents:\n  agents:\n    task-group-implementer: { tier: standard }\n');
  assert.equal(lineOf(everywhere, 'task-group-implementer', ['--node=issue-resolution'], { host: 'copilot' }),
    'task-group-implementer: model claude-sonnet-5.5, effort omit — source: project agents.task-group-implementer, tier standard');
});

test('inherit is the session\'s model in a tier cell, a preset cell and an entry\'s model, on both hosts', t => {
  const run = scratch(t);
  config(run, [
    'subagents:',
    '  tiers:',
    '    deep: { claude: opus, copilot: inherit }',
    '    standard: { claude: inherit, copilot: claude-sonnet-5.5 }',
    '  presets:',
    '    session: { claude: inherit, copilot: inherit, effort: low }',
    '  agents:',
    '    gap-analyzer: { tier: deep }',
    '    code-risk-review: { tier: standard }',
    '    spec-auditor: { preset: session }',
    '    simplicity-review: { model: inherit, effort: max }',
    '',
  ].join('\n'));
  const agents = '--agent=gap-analyzer,code-risk-review,spec-auditor,simplicity-review';
  const claude = dispatch(run, [agents], { state: false });
  assert.equal(claude.stderr, '', 'inherit is neither refused nor counted as a premium model');
  assert.equal(claude.stdout, 'gap-analyzer: model opus, effort omit — source: project agents.gap-analyzer, tier deep\n'
    + 'code-risk-review: model omit, effort omit — source: project agents.code-risk-review, tier standard\n'
    + 'spec-auditor: model omit, effort low — source: project agents.spec-auditor, preset session\n'
    + 'simplicity-review: model omit, effort max — source: project agents.simplicity-review\n');
  const copilot = dispatch(run, [agents], { state: false, host: 'copilot' });
  assert.equal(copilot.stderr, '');
  assert.equal(copilot.stdout, 'gap-analyzer: model omit, effort omit — source: project agents.gap-analyzer, tier deep\n'
    + 'code-risk-review: model claude-sonnet-5.5, effort omit — source: project agents.code-risk-review, tier standard\n'
    + 'spec-auditor: model omit, effort low — source: project agents.spec-auditor, preset session\n'
    + 'simplicity-review: model omit, effort max — source: project agents.simplicity-review\n');
});

test('the subagents block init writes holds exactly the built-in values', t => {
  const skill = fs.readFileSync(path.join(ROOT, 'plugins/maister/skills/init/SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
  const block = [...skill.matchAll(/```yaml\n([\s\S]*?)```/g)].map(match => match[1]).find(text => /^subagents:/m.test(text));
  assert.ok(block, 'init carries a subagents block');
  const agents = `--agent=Explore,project-analyzer,docs-operator,standards-scanner,task-classifier,test-suite-runner,html-companion-writer,question-reader,${REVIEWERS.join(',')},task-group-implementer,gap-analyzer`;
  const values = result => result.stdout.replace(/ — source: [^\n]*/g, '');
  const compare = (written, bare, args, options, label) => {
    const own = dispatch(written, args, options);
    assert.equal(own.code, 0, own.stderr);
    assert.equal(own.stderr, '', 'the written block draws no warning');
    assert.equal(values(own), values(dispatch(bare, args, options)), label);
  };
  const tiers = [[], ['--tier=light'], ['--tier=standard'], ['--tier=deep']];
  const written = scratch(t);
  config(written, block);
  const bare = scratch(t);
  for (const host of ['claude', 'copilot']) {
    for (const tier of tiers) compare(written, bare, [agents, ...tier], { state: false, host }, `${host} ${tier.join(' ')}`);
  }
  // In a run of each built-in workflow, at its fix loop and at its implementation.
  for (const [workflow, node] of BUILT_IN_FIX_LOOPS) {
    const own = freezeBuiltIn(t, workflow, block);
    const plain = freezeBuiltIn(t, workflow);
    for (const at of [node, workflow === 'migration' ? 'execution' : 'implementation']) {
      for (const host of ['claude', 'copilot']) {
        for (const tier of tiers) compare(own, plain, [agents, `--node=${at}`, ...tier], { host }, `${workflow} ${at} ${host} ${tier.join(' ')}`);
      }
    }
  }
});

test('on Copilot inherit puts a built-in agent on the session\'s own model id, which the call carries; every other agent and Claude Code still omit it', t => {
  // A Copilot built-in agent keeps a default model of its own when its call
  // carries none, and no engine process can learn the session's model: the
  // session names its own id, so the line says to pass it.
  const run = scratch(t);
  config(run, [
    'subagents:',
    '  tiers:',
    '    light: { claude: haiku, copilot: inherit }',
    '    standard: { claude: sonnet, copilot: inherit }',
    '    deep: { claude: opus, copilot: inherit }',
    '  agents:',
    '    Explore: { tier: light }',
    '    Plan: { model: inherit }',
    '',
  ].join('\n'));
  freezeRun(run);
  const session = 'session (your own model id)';
  const copilot = dispatch(run, ['--agent=Explore,explore,Plan,general-purpose,code-risk-review'], { host: 'copilot' });
  assert.equal(copilot.code, 0, copilot.stderr);
  assert.equal(copilot.stdout, `Explore: model ${session}, effort high — source: project agents.Explore, tier light\n`
    + `explore: model ${session}, effort high — source: project agents.Explore, tier light\n`
    + `Plan: model ${session}, effort omit — source: project agents.Plan\n`
    + `general-purpose: model ${session}, effort omit — source: shipped default\n`
    + 'code-risk-review: model omit, effort omit — source: shipped agents.code-risk-review, tier standard\n');
  // Claude Code is unchanged: there a call without a model runs on the session's.
  assert.equal(lineOf(run, 'Explore'), 'Explore: model haiku, effort high — source: project agents.Explore, tier light');
  assert.equal(lineOf(run, 'Plan'), 'Plan: model omit, effort omit — source: project agents.Plan');
  // A model id named for a built-in is printed as it is.
  const named = scratch(t);
  config(named, 'subagents:\n  tiers:\n    light: { copilot: gpt-6-luna }\n');
  assert.equal(lineOf(named, 'explore', [], { state: false, host: 'copilot' }), 'explore: model gpt-6-luna, effort high — source: shipped agents.Explore, tier light');
});

test('level 9: the shipped default inherits, so the call carries no model and no effort', t => {
  const run = scratch(t);
  freezeRun(run);
  assert.equal(lineOf(run, 'gap-analyzer'), 'gap-analyzer: model omit, effort omit — source: shipped default');
});

test('level 10: the host decides whenever an entry inherits, and on Copilot a Claude Code pin falls through', t => {
  const run = scratch(t);
  config(run, 'subagents:\n  agents:\n    gap-analyzer: { model: inherit, effort: low }\n    spec-auditor: { model: opus, effort: high }\n');
  freezeRun(run);
  assert.equal(lineOf(run, 'gap-analyzer'), 'gap-analyzer: model omit, effort low — source: project agents.gap-analyzer');
  assert.equal(lineOf(run, 'spec-auditor', [], { host: 'copilot' }), 'spec-auditor: model claude-sonnet-5.5, effort omit — source: shipped agents.spec-auditor, tier standard');
});

// ---------------------------------------------------------------------------
// hosts, presets and names
// ---------------------------------------------------------------------------

test('--host picks the cell: Copilot gets model ids, from the ladder and from a preset', t => {
  const run = scratch(t);
  config(run, 'subagents:\n  presets:\n    scout: { claude: haiku, copilot: gpt-6-luna, effort: low }\n  agents:\n    Explore: { preset: scout }\n    gap-analyzer: { tier: standard }\n');
  freezeRun(run);
  const claude = dispatch(run, ['--agent=Explore,gap-analyzer']);
  assert.equal(claude.stdout, 'Explore: model haiku, effort low — source: project agents.Explore, preset scout\n'
    + 'gap-analyzer: model sonnet, effort omit — source: project agents.gap-analyzer, tier standard\n');
  const copilot = dispatch(run, ['--agent=explore,gap-analyzer'], { host: 'copilot' });
  assert.equal(copilot.stdout, 'explore: model gpt-6-luna, effort low — source: project agents.Explore, preset scout\n'
    + 'gap-analyzer: model claude-sonnet-5.5, effort omit — source: project agents.gap-analyzer, tier standard\n');
});

test('a built-in agent type matches whatever its case, and a plugin prefix is read past', t => {
  const run = scratch(t);
  config(run, 'subagents:\n  agents:\n    explore: { tier: light }\n    general-Purpose: { tier: deep }\n');
  freezeRun(run);
  assert.equal(lineOf(run, 'Explore'), 'Explore: model haiku, effort high — source: project agents.explore, tier light');
  assert.equal(lineOf(run, 'GENERAL-PURPOSE'), 'GENERAL-PURPOSE: model opus, effort omit — source: project agents.general-Purpose, tier deep');
  assert.equal(lineOf(run, 'maister:task-classifier'), 'maister:task-classifier: model haiku, effort high — source: shipped agents.task-classifier, tier light');
  // A name that is no built-in matches only as spelled.
  assert.equal(lineOf(run, 'Task-Classifier'), 'Task-Classifier: model omit, effort omit — source: shipped default');
});

test('a project remaps a rung cell by cell', t => {
  const run = scratch(t);
  config(run, 'subagents:\n  tiers:\n    standard: { claude: fable, effort: medium }\n  default: { tier: standard }\n');
  freezeRun(run);
  assert.equal(lineOf(run, 'gap-analyzer'), 'gap-analyzer: model fable, effort medium — source: project default, tier standard');
  assert.equal(lineOf(run, 'gap-analyzer', [], { host: 'copilot' }), 'gap-analyzer: model claude-sonnet-5.5, effort medium — source: project default, tier standard');
});

// ---------------------------------------------------------------------------
// the plan tier: clamp and budget
// ---------------------------------------------------------------------------

const POLICY = [
  'subagents:',
  '  agents:',
  '    task-group-implementer:',
  '      choose: by-plan-tier',
  '      allowed: [standard, deep]',
  '      unassessed: standard',
  '      ceiling: standard',
  '      budget: { standard: 2 }',
  '',
].join('\n');

test('the plan tier is clamped to the cheapest allowed rung at or above it, never past the ceiling', t => {
  const run = scratch(t);
  config(run, POLICY);
  freezeRun(run);
  assert.equal(lineOf(run, 'task-group-implementer', ['--tier=light']),
    'task-group-implementer: model sonnet, effort omit — source: plan tier light, clamped to standard within project agents.task-group-implementer');
  assert.equal(lineOf(run, 'task-group-implementer', ['--tier=deep']),
    'task-group-implementer: model sonnet, effort omit — source: plan tier deep, clamped to standard within project agents.task-group-implementer');
  assert.equal(lineOf(run, 'task-group-implementer', ['--tier=standard']),
    'task-group-implementer: model sonnet, effort omit — source: plan tier standard within project agents.task-group-implementer');
  // No plan tier: the group is unassessed.
  assert.equal(lineOf(run, 'task-group-implementer'),
    'task-group-implementer: model sonnet, effort omit — source: project agents.task-group-implementer, unassessed: standard');
});

test('the budget counts the groups the work log records on the rung, and says when to ask', t => {
  const run = scratch(t);
  config(run, POLICY);
  freezeRun(run);
  const log = path.join(run.dir, 'implementation', 'work-log.md');
  fs.mkdirSync(path.dirname(log), { recursive: true });
  fs.writeFileSync(log, '## 2026-01-05 10:00 - Group 1 Complete (wave 1)\n**Model**: sonnet (tier standard, planner: "one layer")\n'
    + '## 2026-01-05 10:05 - Group 2 Complete (wave 1)\n**Model**: haiku (tier light, planner: "copy a pattern")\n');
  const under = dispatch(run, ['--agent=task-group-implementer', '--tier=standard']);
  assert.equal(under.stdout.split('\n').slice(1).join('\n'), '\nnote: task-group-implementer budget: 1 of 2 groups on standard used in this run\n');

  fs.appendFileSync(log, '## 2026-01-05 10:10 - Group 3 Complete (wave 2)\n- **Model**: sonnet (tier standard, planner: "new behaviour")\n');
  const reached = dispatch(run, ['--agent=task-group-implementer', '--tier=light']);
  assert.equal(reached.stdout.split('\n').slice(1).join('\n'),
    '\nnote: task-group-implementer budget: 2 of 2 groups on standard used in this run — ask before dispatching another group on standard\n');

  // A rung the policy does not budget prints no note.
  const unbudgeted = scratch(t);
  config(unbudgeted, POLICY.replace('budget: { standard: 2 }', 'budget: { deep: 1 }'));
  freezeRun(unbudgeted);
  assert.equal(dispatch(unbudgeted, ['--agent=task-group-implementer', '--tier=standard']).stdout,
    'task-group-implementer: model sonnet, effort omit — source: plan tier standard within project agents.task-group-implementer\n');
});

test('the budget counts the entries group-done writes, in the executor\'s own spelling', t => {
  const run = scratch(t);
  config(run, POLICY.replace('allowed: [standard, deep]', 'allowed: [light, standard, deep]')
    .replace('ceiling: standard', 'ceiling: deep').replace('budget: { standard: 2 }', 'budget: { deep: 1 }'));
  freezeRun(run);
  const dir = path.join(run.dir, 'implementation');
  fs.mkdirSync(dir, { recursive: true });
  const plan = path.join(dir, 'implementation-plan.md');
  const entry = path.join(dir, '.work-log-entry.md');
  fs.writeFileSync(plan, '# Implementation Plan\n\n### Task Group 1: Schema\n\n- [ ] 1.1 Migrate\n\n'
    + '### Task Group 2: Export\n\n- [ ] 2.1 Add the column\n');
  fs.writeFileSync(path.join(dir, 'work-log.md'), '# Work Log\n');
  const engine = (args, env) => verb(args, undefined, { CLAUDE_PROJECT_DIR: run.root, ...env });

  assert.equal(engine(['wave-start', `--plan=${plan}`, '--wave=1', '--groups=1,2']).code, 0);
  // Group 1 escalated from standard to deep; group 2 ran on light. The Escalated line and the
  // closing Models tally name rungs too, and neither may count as a group.
  fs.writeFileSync(entry, '## Group 1\n**Model**: opus (tier deep, planner: "a schema change")\n'
    + '**Escalated**: standard (sonnet) → deep (opus) after: the migration test kept failing\n**Steps**: 1.1 completed\n'
    + '## Group 2\n**Model**: haiku (tier light, planner: "copies the existing export")\n**Steps**: 2.1 completed\n');
  const done = engine(['group-done', `--plan=${plan}`, '--groups=1,2', `--entry-file=${entry}`]);
  assert.equal(done.code, 0, done.stderr);
  assert.match(fs.readFileSync(path.join(dir, 'work-log.md'), 'utf8'), /Group 1 Complete \(wave 1\)\n\n\*\*Model\*\*: opus \(tier deep/);
  fs.appendFileSync(path.join(dir, 'work-log.md'), '\n## 2026-01-05T11:00:00Z - Implementation Complete\n\n**Models**: light 1, deep 1, escalations 1\n');

  const deep = dispatch(run, ['--agent=task-group-implementer', '--tier=deep']);
  assert.equal(deep.code, 0, deep.stderr);
  assert.equal(deep.stdout, 'task-group-implementer: model opus, effort omit — source: plan tier deep within project agents.task-group-implementer\n\n'
    + 'note: task-group-implementer budget: 1 of 1 groups on deep used in this run — ask before dispatching another group on deep\n');
});

// ---------------------------------------------------------------------------
// the two modes
// ---------------------------------------------------------------------------

test('standalone, the verb reads config.yml from the project root, with no workflow or node scope', t => {
  const run = scratch(t);
  config(run, 'subagents:\n  agents:\n    code-risk-review: { tier: deep, effort: high }\n  workflows:\n    development:\n      agents: { code-risk-review: { tier: light } }\n');
  const result = dispatch(run, ['--agent=code-risk-review'], { state: false });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'code-risk-review: model opus, effort high — source: project agents.code-risk-review, tier deep\n');
  assert.equal(result.stderr, '');
});

test('standalone, a refused block falls back to the shipped defaults with a warning', t => {
  const run = scratch(t);
  config(run, 'subagents:\n  default: { tier: huge }\n');
  const result = dispatch(run, ['--agent=task-classifier,code-risk-review'], { state: false });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'task-classifier: model haiku, effort high — source: shipped agents.task-classifier, tier light\n'
    + 'code-risk-review: model opus, effort omit — source: shipped agents.code-risk-review, tier deep\n');
  assert.match(result.stderr, /^warning: subagents-error:\.maister\/config\.yml:subagents\.default\.tier — .*; the whole subagents block is refused and the shipped defaults apply\n$/);
});

test('with no config at all the verb answers from the shipped defaults, standalone and in a run', t => {
  const run = scratch(t);
  assert.equal(lineOf(run, 'project-analyzer', [], { state: false }), 'project-analyzer: model haiku, effort high — source: shipped agents.project-analyzer, tier light');
  freezeRun(run);
  const result = dispatch(run, ['--agent=project-analyzer']);
  assert.equal(result.stdout, 'project-analyzer: model haiku, effort high — source: shipped agents.project-analyzer, tier light\n');
});

test('a config.yml changed since the freeze adds one note, and the run keeps what it froze', t => {
  const run = scratch(t);
  config(run, 'subagents:\n  agents:\n    gap-analyzer: { tier: light }\n');
  freezeRun(run);
  assert.equal(dispatch(run, ['--agent=gap-analyzer']).stdout, 'gap-analyzer: model haiku, effort high — source: project agents.gap-analyzer, tier light\n');

  config(run, 'html_output: false\nsubagents:\n  agents:\n    gap-analyzer: { tier: deep }\n');
  const changed = dispatch(run, ['--agent=gap-analyzer,code-risk-review']);
  assert.equal(changed.stdout, 'gap-analyzer: model haiku, effort high — source: project agents.gap-analyzer, tier light\n'
    + 'code-risk-review: model opus, effort omit — source: shipped agents.code-risk-review, tier deep\n'
    + '\n'
    + "note: .maister/config.yml's subagents block changed since this run started; this run keeps the settings it froze, and the edits apply to the next run\n");

  // Removing the block is a change too; a run frozen with none notes a block added later.
  fs.rmSync(path.join(run.root, '.maister', 'config.yml'));
  assert.match(dispatch(run, ['--agent=gap-analyzer']).stdout, /subagents block changed since this run started/);
  const bare = scratch(t);
  freezeRun(bare);
  assert.doesNotMatch(dispatch(bare, ['--agent=gap-analyzer']).stdout, /note:/);
  config(bare, 'subagents:\n  default: { tier: light }\n');
  assert.match(dispatch(bare, ['--agent=gap-analyzer']).stdout, /subagents block changed since this run started/);
});

// ---------------------------------------------------------------------------
// usage and refusals
// ---------------------------------------------------------------------------

test('usage errors exit 2 and print nothing', t => {
  const run = scratch(t);
  freezeRun(run);
  for (const [args, host, message] of [
    [['--agent=x'], null, /dispatch-model needs --host=claude, --host=copilot or --host=codex/],
    [['--agent=x'], 'otherhost', /--host is claude, copilot or codex, not "otherhost"/],
    [[], 'claude', /dispatch-model needs --agent/],
    [['--agent=x', '--tier=huge'], 'claude', /--tier is light, standard or deep, not "huge"/],
  ]) {
    const result = dispatch(run, args, { host });
    assert.equal(result.code, 2, result.stderr);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, message);
  }
  const standalone = dispatch(run, ['--agent=x', '--node=analysis'], { state: false });
  assert.equal(standalone.code, 2);
  assert.match(standalone.stderr, /dispatch-model takes --node only with --state/);
});

test('a node the run does not carry and a state that is no run are refused', t => {
  const run = scratch(t);
  freezeRun(run);
  const unknown = dispatch(run, ['--agent=Explore', '--node=nowhere']);
  assert.equal(unknown.code, 1);
  assert.equal(unknown.stdout, '');
  assert.match(unknown.stderr, /^dispatch-model-unknown-node: nowhere is not a node of this run/);

  const bare = scratch(t);
  fs.writeFileSync(bare.state, 'task:\n  title: x\n');
  const notRun = dispatch(bare, ['--agent=Explore']);
  assert.equal(notRun.code, 1);
  assert.match(notRun.stderr, /^dispatch-model-not-a-run:/);
});

test('neither runner has an entry: both run on the session\'s model on both hosts', t => {
  const run = scratch(t);
  freezeRun(run);
  for (const host of ['claude', 'copilot']) {
    for (const runner of ['maister:verification-runner', 'maister:implementation-runner']) {
      assert.equal(lineOf(run, runner, ['--node=implementation'], { host }),
        `${runner}: model omit, effort omit — source: shipped default`);
    }
  }
});

// ---------------------------------------------------------------------------
// Codex: the cells, the per-agent entries and the host the lookup answers for
// ---------------------------------------------------------------------------

/** One `dispatch-model` call with an environment laid over the isolated one. */
function dispatchWith(run, args, { env = {}, state = true } = {}) {
  const flags = [...(state ? [`--state=${run.state}`] : []), ...args];
  return verb(['dispatch-model', ...flags], undefined, { CLAUDE_PROJECT_DIR: run.root, ...env });
}

/** Freeze the sample with an environment, so the run records the host that environment declares. */
function freezeWith(run, env) {
  const result = verb(['write-state', `--state=${run.state}`], freezePatch().patch, { CLAUDE_PROJECT_DIR: run.root, ...env });
  assert.equal(result.code, 0, result.stderr);
}

test('codex: each rung answers its own model id, and the light rung keeps its effort', t => {
  const run = scratch(t);
  for (const [agent, model, effort] of [
    ['project-analyzer', 'gpt-6-luna', 'high'],
    ['task-group-implementer', 'gpt-6.2-sol', 'omit'],
  ]) {
    const flags = agent === 'task-group-implementer' ? ['--tier=standard'] : [];
    assert.equal(lineOf(run, agent, flags, { state: false, host: 'codex' }).replace(/ — source: .*/, ''), `${agent}: model ${model}, effort ${effort}`);
  }
  assert.equal(lineOf(run, 'task-group-implementer', ['--tier=deep'], { state: false, host: 'codex' }).replace(/ — source: .*/, ''),
    'task-group-implementer: model gpt-6.2-astra, effort omit');
  assert.equal(lineOf(run, 'task-group-implementer', ['--tier=light'], { state: false, host: 'codex' }).replace(/ — source: .*/, ''),
    'task-group-implementer: model gpt-6-luna, effort high');
});

test('codex: the per-agent entries read their own cell, and a built-in agent type that inherits stays omit', t => {
  const run = scratch(t);
  const values = agent => lineOf(run, agent, [], { state: false, host: 'codex' }).replace(/ — source: .*/, '');
  for (const agent of ['docs-operator', 'standards-scanner']) assert.equal(values(agent), `${agent}: model omit, effort omit`);
  for (const agent of REVIEWERS) assert.equal(values(agent), `${agent}: model gpt-6.2-astra, effort omit`);
  assert.equal(values('Explore'), 'Explore: model gpt-6-luna, effort high');
  assert.equal(values('Plan'), 'Plan: model omit, effort omit');
  // The implementer's ceiling is the top rung on Codex: a deep plan tier is not clamped.
  assert.match(lineOf(run, 'task-group-implementer', ['--tier=deep'], { state: false, host: 'codex' }), /source: plan tier deep within shipped agents\.task-group-implementer$/);
});

test('codex: a pinned model is skipped, as on Copilot, and the next level answers', t => {
  const run = scratch(t);
  config(run, 'subagents:\n  agents:\n    spec-auditor: { model: sonnet }\n    Plan: { model: opus }\n');
  freezeRun(run);
  assert.equal(lineOf(run, 'spec-auditor', [], { host: 'claude' }), 'spec-auditor: model sonnet, effort omit — source: project agents.spec-auditor');
  assert.equal(lineOf(run, 'spec-auditor', [], { host: 'codex' }), 'spec-auditor: model gpt-6.2-astra, effort omit — source: shipped agents.spec-auditor, tier deep');
  assert.equal(lineOf(run, 'Plan', [], { host: 'codex' }), 'Plan: model omit, effort omit — source: shipped default');
});

test('codex: a project block that names no codex resolves to the shipped values', t => {
  const run = scratch(t);
  config(run, [
    'subagents:',
    '  tiers:',
    '    deep: { claude: opus, copilot: claude-opus-5.5, premium: true }',
    '  agents:',
    '    docs-operator: { tier: { claude: inherit, copilot: standard } }',
    '    spec-auditor: { tier: { claude: deep } }',
    '    task-group-implementer: { choose: by-plan-tier, ceiling: { claude: deep, copilot: standard } }',
  ].join('\n'));
  freezeRun(run);
  const values = (agent, args = []) => lineOf(run, agent, args, { host: 'codex' }).replace(/ — source: .*/, '');
  assert.equal(values('docs-operator'), 'docs-operator: model omit, effort omit');
  assert.equal(values('spec-auditor'), 'spec-auditor: model gpt-6.2-astra, effort omit');
  assert.equal(values('task-group-implementer', ['--tier=deep']), 'task-group-implementer: model gpt-6.2-astra, effort omit');
  assert.equal(values('task-group-implementer', ['--tier=light']), 'task-group-implementer: model gpt-6-luna, effort high');
});

test('the subagents block init writes resolves, on codex, to the values of no block', t => {
  const skill = fs.readFileSync(path.join(ROOT, 'plugins/maister/skills/init/SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
  const block = [...skill.matchAll(/```yaml\n([\s\S]*?)```/g)].map(match => match[1]).find(text => /^subagents:/m.test(text));
  assert.ok(block, 'init carries a subagents block');
  const agents = `--agent=Explore,project-analyzer,docs-operator,standards-scanner,task-classifier,test-suite-runner,html-companion-writer,question-reader,${REVIEWERS.join(',')},task-group-implementer,gap-analyzer`;
  const values = result => result.stdout.replace(/ — source: [^\n]*/g, '');
  const written = scratch(t);
  config(written, block);
  const bare = scratch(t);
  for (const tier of [[], ['--tier=light'], ['--tier=standard'], ['--tier=deep']]) {
    const own = dispatch(written, [agents, ...tier], { state: false, host: 'codex' });
    assert.equal(own.code, 0, own.stderr);
    assert.equal(own.stderr, '', 'the written block draws no warning');
    assert.equal(values(own), values(dispatch(bare, [agents, ...tier], { state: false, host: 'codex' })), tier.join(' '));
  }
  for (const [workflow, node] of BUILT_IN_FIX_LOOPS) {
    const own = freezeBuiltIn(t, workflow, block);
    const plain = freezeBuiltIn(t, workflow);
    for (const at of [node, workflow === 'migration' ? 'execution' : 'implementation']) {
      assert.equal(values(dispatch(own, [agents, `--node=${at}`], { host: 'codex' })), values(dispatch(plain, [agents, `--node=${at}`], { host: 'codex' })), `${workflow} ${at}`);
    }
  }
});

const DECLARED_NOTE = (typed, declared) => `note: --host=${typed} was overruled: this session declares ${declared} in MAISTER_HOST, so every line above is for ${declared}`;
const RUN_NOTE = typed => `note: --host=${typed} was overruled: this run recorded codex as its host, so every line above is for codex`;
const LUNA = 'project-analyzer: model gpt-6-luna, effort high — source: shipped agents.project-analyzer, tier light\n';
/** The note every answer for codex closes on: how each agent above is called there. */
const CODEX_CALL = 'note: on Codex each agent above is one spawn_agent call with no agent type: task_name the agent\'s name with dashes as underscores, '
  + 'fork_turns none, the model and reasoning_effort printed (a field printed omit left off), and a message that opens '
  + '"Read the agent definition at <its definition> and act as that agent." before the prompt';
/** A whole answer for codex, the plugin root masked: `line`, then the host's note when one is due, the call form and the agent's definition. */
const codexOut = (line, note = null, agent = 'project-analyzer') => `${line}\n\n${[
  ...(note === null ? [] : [note]),
  CODEX_CALL,
  `note: ${agent} definition: ${path.join('<root>', 'plugins', 'maister', 'agents', `${agent}.md`)}`,
].join('\n')}\n`;
const LUNA_LINE = LUNA.trimEnd();

test('the lookup\'s host: a declared host overrules a typed one with its note, and a note only when they differ', t => {
  const run = scratch(t);
  for (const [declared, typed, line, note] of [
    ['codex', 'claude', LUNA, DECLARED_NOTE('claude', 'codex')],
    ['codex', 'copilot', LUNA, DECLARED_NOTE('copilot', 'codex')],
    ['codex', 'codex', LUNA, null],
    ['claude', 'codex', 'project-analyzer: model haiku, effort high — source: shipped agents.project-analyzer, tier light\n', DECLARED_NOTE('codex', 'claude')],
  ]) {
    const result = dispatchWith(run, [`--host=${typed}`, '--agent=project-analyzer'], { state: false, env: { MAISTER_HOST: declared } });
    assert.equal(result.code, 0, result.stderr);
    const expected = declared === 'codex' ? codexOut(line.trimEnd(), note) : `${line}${note === null ? '' : `\n${note}\n`}`;
    assert.equal(maskRoot(result.stdout, ROOT), expected, `${declared} over ${typed}`);
  }
  // Nothing declared, or an empty declaration: the typed host answers, with no note.
  for (const env of [{}, { MAISTER_HOST: '' }]) {
    const result = dispatchWith(run, ['--host=copilot', '--agent=project-analyzer'], { state: false, env });
    assert.equal(result.stdout, 'project-analyzer: model claude-haiku-5.5, effort high — source: shipped agents.project-analyzer, tier light\n');
  }
});

test('the lookup\'s host: with --state a run that recorded codex answers for codex with its own note, alone when both rules apply', t => {
  const run = scratch(t);
  freezeWith(run, { MAISTER_HOST: 'codex' });
  const args = ['--host=claude', '--agent=project-analyzer'];
  // Typed only: the run's note.
  assert.equal(maskRoot(dispatchWith(run, args).stdout, ROOT), codexOut(LUNA_LINE, RUN_NOTE('claude')));
  // Declared another host too: the run's note alone, for codex.
  const both = dispatchWith(run, args, { env: { MAISTER_HOST: 'copilot' } });
  assert.equal(maskRoot(both.stdout, ROOT), codexOut(LUNA_LINE, RUN_NOTE('claude')));
  // Typed codex: no note.
  assert.equal(maskRoot(dispatchWith(run, ['--host=codex', '--agent=project-analyzer']).stdout, ROOT), codexOut(LUNA_LINE));
  // Without --state the run is not read: the typed host answers.
  assert.match(dispatchWith(run, args, { state: false }).stdout, /^project-analyzer: model haiku/);
});

test('the lookup\'s host: a Claude Code or Copilot record never overrules what is typed', t => {
  for (const [host, model] of [['claude', 'haiku'], ['copilot', 'claude-haiku-5.5']]) {
    const run = scratch(t);
    freezeWith(run, { MAISTER_HOST: host });
    const result = dispatchWith(run, ['--host=codex', '--agent=project-analyzer']);
    assert.equal(maskRoot(result.stdout, ROOT), codexOut(LUNA_LINE), `a ${host} run, typed codex`);
    const typed = dispatchWith(run, [`--host=${host}`, '--agent=project-analyzer']);
    assert.match(typed.stdout, new RegExp(`^project-analyzer: model ${model.replace('.', '\\.')},`));
    assert.equal(typed.stdout.includes('note:'), false);
  }
});

test('the lookup\'s host: a MAISTER_HOST that names no host is refused at exit 2, and --host stays required', t => {
  const run = scratch(t);
  const bad = dispatchWith(run, ['--host=codex', '--agent=project-analyzer'], { state: false, env: { MAISTER_HOST: 'otherhost' } });
  assert.equal(bad.code, 2);
  assert.equal(bad.stdout, '');
  assert.match(bad.stderr, /MAISTER_HOST is claude, copilot or codex, not "otherhost"/);
  const missing = dispatchWith(run, ['--agent=project-analyzer'], { state: false, env: { MAISTER_HOST: 'codex' } });
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /dispatch-model needs --host=claude, --host=copilot or --host=codex/);
});

test('codex: the notes say how each agent is called, once, and where each definition is; an agent with no file warns on stderr and still exits 0', t => {
  const run = scratch(t);
  freezeWith(run, { MAISTER_HOST: 'codex' });
  // The person's home is the scratch project, so no agent installed on this machine is found.
  const home = { HOME: run.root, USERPROFILE: run.root };
  const agents = ['spec-auditor', 'maister:question-reader', 'Explore', 'ghost-agent'];
  for (const state of [true, false]) {
    const result = dispatchWith(run, ['--host=codex', `--agent=${agents.join(',')}`], { state, env: home });
    assert.equal(result.code, 0, result.stderr);
    const [lines, notes] = maskRoot(result.stdout, ROOT).split('\n\n');
    assert.equal(lines.split('\n').length, agents.length, 'one line per agent, in its own format');
    const definition = agent => path.join('<root>', 'plugins', 'maister', 'agents', `${agent}.md`);
    assert.deepEqual(notes.trimEnd().split('\n'), [
      CODEX_CALL,
      `note: spec-auditor definition: ${definition('spec-auditor')}`,
      `note: maister:question-reader definition: ${definition('question-reader')}`,
      'note: Explore is a built-in agent type with no definition: its message is the prompt alone',
      'note: ghost-agent has no definition file: do not dispatch it; stop and report the missing agent',
    ], `state: ${state}`);
    for (const agent of ['spec-auditor', 'question-reader']) {
      assert.ok(fs.existsSync(path.join(ROOT, 'plugins', 'maister', 'agents', `${agent}.md`)), `${agent}: the note names a file on disk`);
    }
    assert.equal(result.stderr,
      "warning: dispatch-model-agent-undefined: ghost-agent is no built-in agent type and has no definition file under the project's, the person's or a plugin's agents\n");
  }
  // The project's own agent comes first, spelt from the project the lookup reads.
  const own = path.join(run.root, '.claude', 'agents', 'ghost-agent.md');
  fs.mkdirSync(path.dirname(own), { recursive: true });
  fs.writeFileSync(own, '---\nname: ghost-agent\ndescription: A project agent.\n---\n');
  const found = dispatchWith(run, ['--host=codex', '--agent=ghost-agent'], { env: home });
  assert.equal(found.stderr, '');
  assert.ok(maskRoot(found.stdout, run.root).includes(`note: ghost-agent definition: ${path.join('<root>', '.claude', 'agents', 'ghost-agent.md')}\n`), found.stdout);
});

test('codex notes: the answer for claude and for copilot is unchanged, with no call note and no definition', t => {
  const run = scratch(t);
  for (const host of ['claude', 'copilot']) {
    const result = dispatchWith(run, [`--host=${host}`, '--agent=spec-auditor,ghost-agent'], { state: false });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout.includes('\n\n'), false, `${host}: no notes`);
    assert.doesNotMatch(result.stdout, /spawn_agent|definition/);
    assert.equal(result.stderr, '');
    assert.equal(result.stdout.split('\n').filter(Boolean).length, 2);
  }
});

test('the dispatch-model usage line names the three hosts', () => {
  const usage = verb(['dispatch-model', '--bogus'], '', {});
  assert.equal(usage.code, 2, usage.stderr);
  assert.equal(usage.stdout, '');
  assert.match(usage.stderr, /--host=<claude, copilot or codex>/);
});
