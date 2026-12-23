import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ENGINE_DIR, agyEngine, agyRoot, freeze, freezePatch, readState, run, scratch, write } from '../helpers.mjs';
import { slashPath } from '../../plugins/maister/lib/shell-path.mjs';
import { hostSession } from '../../plugins/maister/skills/workflow-engine/scripts/lib/display-files.mjs';
import { pendingMarker } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state.mjs';
import { runHost } from '../../plugins/maister/skills/workflow-engine/scripts/lib/brief.mjs';

// An Antigravity CLI session runs the plugin tree built for it, whose stamp
// names the host `agy`. These tests reach the agy behaviour through the engine
// that tree carries (`agyEngine`), as the Codex tests do through Codex's.

const DEVELOPMENT = path.join(ENGINE_DIR, 'workflows/development.yml');
const PRODUCT_DESIGN = path.join(ENGINE_DIR, 'workflows/product-design.yml');

/** The wait line under an agy `runs:` line of an `agent:` step, and in the `delegates:` line. */
const WAIT_FIRST = 'invoke_subagent returns at once: end your turn and wait for each agent\'s message before you read what it writes or send the step\'s closing write.';
const WAIT = `${WAIT_FIRST} A notice that an agent went idle is not its result: ask it for its result with send_message and wait again.`;

/** The first line of every agy agent prompt, the tree's own plugin root in it. */
const rootLine = () => `"Maister plugin root: ${slashPath(agyRoot())}"`;

/** A shell inside an agy session started from a Claude Code session: the scratch project as home. */
const shellOf = root => ({ HOME: root, USERPROFILE: root });

/** The lines of a brief from its header on. */
function fromHeader(stdout) {
  const lines = stdout.split('\n');
  return lines.slice(lines.findIndex(line => line.startsWith('## ')));
}

/** An agent step and a direct step that delegates a plugin agent and Explore. */
const DEFINITION = [
  'name: agy-dispatch', 'version: 1', 'description: "Dispatches agents of each kind."',
  'brief:', '  delegating:', '    delegates: [spec-auditor, Explore]',
  'nodes:',
  '  found:', '    uses: agent:spec-auditor', '    needs: []',
  '  delegating:', '    uses: direct:delegating', '    needs: [found]', '',
].join('\n');
const GUIDE = ['# Agy dispatch', '', 'Dispatches agents of each kind.', '',
  ...['found', 'delegating'].flatMap(id => [`## \`${id}\``, '', `**Does.** The ${id} step.`, '']), ''].join('\n');

/** What `dispatch-model --host=agy` answers on the agy tree for `agent` at `node`, in the brief's spelling. */
function modelFor(sample, node, agent, shell) {
  const result = run(agyEngine(), ['dispatch-model', '--host=agy', `--state=${sample.state}`, `--node=${node}`, `--agent=${agent}`], undefined, shell);
  assert.equal(result.code, 0, result.stderr);
  const [, model, source] = result.stdout.split('\n')[0].match(/^[^:]+: (model .*, effort \S+) — source: (.*)$/);
  return `${model} (source: ${source})`;
}

test('dispatch-model --host=agy: the session\'s model and effort omit for every agent, and the call note once', t => {
  const { root } = scratch(t);
  const result = run(agyEngine(), ['dispatch-model', '--host=agy', '--agent=project-analyzer,Explore,spec-auditor,docs-operator,task-group-implementer', '--tier=standard'], undefined, shellOf(root), root);
  assert.equal(result.code, 0, result.stderr);
  const [lines, notes] = result.stdout.split('\n\n');
  assert.deepEqual(lines.split('\n'), [
    'project-analyzer: model omit, effort omit — source: shipped agents.project-analyzer, tier light',
    'Explore: model omit, effort omit — source: shipped agents.Explore, tier light',
    'spec-auditor: model omit, effort omit — source: shipped default',
    'docs-operator: model omit, effort omit — source: shipped default',
    'task-group-implementer: model omit, effort omit — source: plan tier standard within shipped agents.task-group-implementer',
  ]);
  const calls = notes.split('\n').filter(line => line.startsWith('note: on the Antigravity CLI'));
  assert.equal(calls.length, 1, notes);
  assert.match(calls[0], /each agent above is one invoke_subagent call/);
  assert.match(calls[0], /TypeName the agent's name without the plugin's prefix \(Explore: research\)/);
  assert.match(calls[0], /Model as printed \(left off when printed omit\), no effort/);
  assert.ok(calls[0].includes(`Prompt whose first line is ${rootLine()}`), calls[0]);
  assert.match(calls[0], /returns at once.*end the turn and wait for every agent started before any step that reads its output/);
  assert.doesNotMatch(result.stdout, /spawn_agent|definition:/);
});

test('dispatch-model --host=agy: a project\'s agy cell still pins its agent, with no effort', t => {
  const { root } = scratch(t);
  fs.mkdirSync(path.join(root, '.maister'), { recursive: true });
  fs.writeFileSync(path.join(root, '.maister', 'config.yml'), 'subagents:\n  tiers:\n    deep: { agy: pro }\n  agents:\n    spec-auditor: { tier: deep, effort: high }\n');
  const env = { CLAUDE_PROJECT_DIR: root, HOME: root, USERPROFILE: root };
  const result = run(agyEngine(), ['dispatch-model', '--host=agy', '--agent=spec-auditor,code-risk-review'], undefined, env, root);
  assert.equal(result.code, 0, result.stderr);
  const lines = result.stdout.split('\n');
  assert.equal(lines[0], 'spec-auditor: model pro, effort omit — source: project agents.spec-auditor, tier deep');
  assert.equal(lines[1], 'code-risk-review: model omit, effort omit — source: shipped default');
});

for (const [label, driver, expected] of [
  ['in the terminal', null, { mode: 'nested', depth: 2, source: 'agy default' }],
  ['under a cockpit driver', { kind: 'cockpit', cwd: '/work', session: 's-1' },
    { mode: 'nested', depth: 2, source: 'cockpit driver: Antigravity CLI nesting checked at 1.5.25 (agy default)' }],
]) {
  test(`the agy build: a freeze with no --host records the agy delegation ${label}, and runHost reads agy back`, t => {
    const sample = scratch(t);
    const { patch } = freezePatch(driver ? { orchestrator: { driver } } : {});
    const result = run(agyEngine(), ['write-state', `--state=${sample.state}`], patch, shellOf(sample.root));
    assert.equal(result.code, 0, result.stderr);
    const doc = readState(sample);
    assert.deepEqual(doc.orchestrator.options?.delegation, expected);
    assert.equal(runHost(doc), 'agy');
  });
}

test('the agy build: with no MAISTER_SESSION_ID a gate\'s asked_by_session is ANTIGRAVITY_CONVERSATION_ID, never an inherited Claude Code id', t => {
  const OWN = 'agy-conversation-1';
  const OUTER = 'claude-session-1';
  const HANDED = 'handed-session-1';
  for (const [label, env, asked] of [
    ['nothing handed in', { ANTIGRAVITY_CONVERSATION_ID: OWN, CLAUDE_CODE_SESSION_ID: OUTER }, OWN],
    ['handed in', { ANTIGRAVITY_CONVERSATION_ID: OWN, CLAUDE_CODE_SESSION_ID: OUTER, MAISTER_SESSION_ID: HANDED }, HANDED],
  ]) {
    const sample = scratch(t, { fixture: 'gate' });
    freeze(sample, { orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } });
    write(sample, { nodes: { analysis: { status: 'completed' } } });
    const marker = pendingMarker({ node: 'approval', since: '2026-01-05T09:00:00Z', doc: readState(sample), session: hostSession(env, 'agy') });
    assert.equal(marker.asked_by_session, asked, label);
    const result = run(agyEngine(), ['write-state', `--state=${sample.state}`], { orchestrator: { gate_pending: marker }, nodes: { approval: { status: 'suspended' } } }, env);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(readState(sample).orchestrator.gate_pending.asked_by_session, asked, label);
    const sessions = path.join(sample.root, '.maister/display/sessions');
    assert.deepEqual(fs.readdirSync(sessions).filter(name => name.endsWith('.json')), [`${OWN}.json`], label);
  }
  assert.equal(hostSession({ CLAUDE_CODE_SESSION_ID: OUTER }, 'agy'), null, 'an inherited Claude Code id is no id');
});

test('node-brief (agy tree): an agent step runs through invoke_subagent with its bare TypeName and the plugin-root line, and a delegating step lists Explore as research, each with the wait line', t => {
  const sample = scratch(t);
  fs.writeFileSync(path.join(sample.root, 'agy.yml'), DEFINITION);
  fs.writeFileSync(path.join(sample.root, 'agy.md'), GUIDE);
  const shell = shellOf(sample.root);
  const frozen = run(agyEngine(), ['write-state', `--state=${sample.state}`], freezePatch({ definition: path.join(sample.root, 'agy.yml') }).patch, shell);
  assert.equal(frozen.code, 0, frozen.stderr);
  const brief = node => run(agyEngine(), ['node-brief', `--state=${sample.state}`, `--node=${node}`], undefined, shell);

  const found = brief('found');
  assert.equal(found.code, 0, found.stderr);
  const lines = fromHeader(found.stdout);
  assert.equal(lines[1], `runs: agent:spec-auditor — invoke_subagent with TypeName spec-auditor, ${modelFor(sample, 'found', 'spec-auditor', shell)}, its Prompt opening ${rootLine()}`);
  // The wait line is the next line under it, past the `started:` line a first brief of a step puts there.
  assert.equal(lines.slice(2).find(line => !line.startsWith('started: ')), WAIT);
  assert.match(lines[1], /model omit, effort omit/);
  assert.doesNotMatch(found.stdout, /spawn_agent|Task tool|maister:spec-auditor/);

  const delegating = brief('delegating');
  assert.equal(delegating.code, 0, delegating.stderr);
  const direct = fromHeader(delegating.stdout);
  assert.equal(direct[1], 'runs: direct:delegating — inline, its delegates dispatched through invoke_subagent');
  const at = direct.findIndex(line => line.startsWith('delegates: '));
  assert.ok(at > 0, delegating.stdout);
  assert.match(direct[at], /^delegates: dispatch each agent below through invoke_subagent/);
  assert.match(direct[at], /"delegated" lists each by the name before the parenthesis/);
  assert.ok(direct[at].includes(`each prompt opens ${rootLine()}`), direct[at]);
  assert.ok(direct[at].endsWith(WAIT), direct[at]);
  assert.deepEqual(direct.slice(at + 1, at + 3), [
    `- spec-auditor (TypeName spec-auditor): ${modelFor(sample, 'delegating', 'spec-auditor', shell)}`,
    `- Explore (TypeName research): ${modelFor(sample, 'delegating', 'Explore', shell)}`,
  ]);
  assert.doesNotMatch(delegating.stdout, /spawn_agent|Task tool/);
});

test('node-brief (agy tree): on development\'s finalization, a direct step that declares an explainer, the writer line carries the wait line\'s first sentence', t => {
  const dev = scratch(t);
  const shell = shellOf(dev.root);
  const frozen = run(agyEngine(), ['write-state', `--state=${dev.state}`], freezePatch({ definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } }).patch, shell);
  assert.equal(frozen.code, 0, frozen.stderr);
  const result = run(agyEngine(), ['node-brief', `--state=${dev.state}`, '--node=finalization'], undefined, shell);
  assert.equal(result.code, 0, result.stderr);
  const lines = result.stdout.split('\n');
  const writer = lines.find(line => line.startsWith('explainer writer: '));
  assert.ok(writer, result.stdout);
  assert.ok(writer.startsWith(`explainer writer: explainer-writer through invoke_subagent, ${modelFor(dev, 'finalization', 'explainer-writer', shell)}`), writer);
  assert.ok(writer.includes(WAIT_FIRST), writer);
  assert.doesNotMatch(result.stdout, /^runs: .*invoke_subagent/m, 'a direct step: no agent runs line, so the writer line is the one that carries the wait');
});

test('the agy build: product-design\'s intake, which delegates Explore, completes with delegated naming Explore and is refused without it', t => {
  const sample = scratch(t, { type: 'product-design', name: '2026-10-02-team-calendar-sharing' });
  const shell = shellOf(sample.root);
  const { patch } = freezePatch({ definition: PRODUCT_DESIGN, inputs: { task_description: 'Let team members share their calendar with guests' } });
  assert.equal(run(agyEngine(), ['write-state', `--state=${sample.state}`], patch, shell).code, 0);
  const closing = delegated => ({
    nodes: { intake: { status: 'completed', values: { draws: true } } },
    node_summaries: { intake: { summary: 'An enhancement with a UI.', absent: { research_context: 'no research task was named', work_context: 'no context pack was named' }, delegated } },
  });
  const before = fs.readFileSync(sample.state, 'utf8');
  const refused = run(agyEngine(), ['write-state', `--state=${sample.state}`], closing([]), shell);
  assert.equal(refused.code, 1, refused.stdout);
  assert.match(refused.stderr, /state-delegates-unrecorded/);
  assert.match(refused.stderr, /Dispatch each missing agent through invoke_subagent as the brief's delegates: line says/);
  assert.equal(fs.readFileSync(sample.state, 'utf8'), before, 'nothing written');
  const landed = run(agyEngine(), ['write-state', `--state=${sample.state}`], closing(['Explore']), shell);
  assert.equal(landed.code, 0, landed.stderr);
  assert.equal(readState(sample).workflow.nodes.intake.status, 'completed');
});

test('the agy build: the 2.x refusal and the Node message name the Antigravity CLI, which has no 2.x line, and the two hosts that have one', async () => {
  const { nodeUnavailable, writtenBy2x } = await import(pathToFileURL(path.join(agyRoot(), 'skills/workflow-engine/scripts/lib/resume-check.mjs')).href);
  const refusal = writtenBy2x();
  assert.match(refusal, /started on the maister 2\.x plugin/);
  assert.match(refusal, /no 2\.x build of maister for the Antigravity CLI, so it cannot be finished here/);
  assert.match(refusal, /under Claude Code[^.]*or under Copilot CLI/);
  assert.ok(refusal.includes('`/plugin install maister@maister-plugins-2x`'), 'Claude Code\'s 2.x line');
  assert.ok(refusal.includes('`copilot plugin install maister-copilot@maister-plugins-2x`'), 'Copilot CLI\'s 2.x line');
  assert.doesNotMatch(refusal, /agy plugin|install[^.]* for the Antigravity CLI/i, 'no agy install line');

  const unavailable = nodeUnavailable('18.19.1');
  assert.equal(unavailable.marker, 'RUN-FAILED: node-unavailable');
  assert.match(unavailable.message, /needs Node\.js 20 or newer/);
  assert.match(unavailable.message, /no 2\.x build of maister for the Antigravity CLI to stay on/);
  assert.doesNotMatch(unavailable.message, /plugin (?:install|marketplace)|`/, 'no install line at all');
});

test('the agy cell check: a tier word and inherit are accepted, a Claude Code alias is refused with the agy text', t => {
  const sample = scratch(t);
  const file = path.join(sample.root, '.maister', 'config.yml');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const validate = () => {
    const result = run(agyEngine(), ['validate', `--definition=${DEVELOPMENT}`], undefined, shellOf(sample.root), sample.root);
    return JSON.parse(result.stdout).warnings;
  };
  fs.writeFileSync(file, 'subagents:\n  tiers:\n    standard: { agy: flash }\n    deep: { agy: inherit }\n');
  assert.deepEqual(validate().filter(each => each.startsWith('subagents-')), []);

  fs.writeFileSync(file, 'subagents:\n  tiers:\n    standard: { agy: sonnet }\n');
  const found = validate().filter(each => each.startsWith('subagents-error:'));
  assert.equal(found.length, 1, found.join('\n'));
  const [head, text] = found[0].split(' — ');
  assert.equal(head, 'subagents-error:.maister/config.yml:subagents.tiers.standard.agy');
  assert.match(text.split('; the whole')[0], /^"sonnet" is a Claude Code alias, which the Antigravity CLI does not take: an agy cell names a tier word such as flash, or inherit$/);
});
