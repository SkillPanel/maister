import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { SAMPLE, freezePatch, opencodeEngine, opencodeRoot, readState, run, scratch } from '../helpers.mjs';
import { HOSTS } from '../../plugins/maister/lib/host.mjs';

// An opencode session runs the plugin tree built for opencode, whose stamp
// names the host. These tests reach opencode only through that build
// (`opencodeEngine`, `opencodeRoot`), never by changing the stamp in the source.
// opencode lets a subagent start no subagent of its own by default, so a run
// frozen there keeps its runners in the main session; its shells carry the
// session's own id and the server's process id, which the plugin module sets.

const OWN = 'ses_opencode_own_1';
const OUTER = '97ca07cc-9756-4321-bd66-e48861d7fcc7';

/** What a shell inside an opencode session started from a Claude Code session carries. */
const OPENCODE_SHELL = {
  OPENCODE_SESSION_ID: OWN,
  MAISTER_OPENCODE_PID: '4101',
  CLAUDE_CODE_SESSION_ID: OUTER,
  CLAUDE_PID: '9001',
};

const OPENCODE_REASON = 'opencode lets a subagent start no subagent of its own by default, so the runners do not nest on this host';

/** A module of the opencode build, imported from its own tree so its stamp is opencode's. */
const fromBuild = relative => import(pathToFileURL(path.join(opencodeRoot(), relative)).href);

/** Send a patch through the opencode build's writer. */
function write(target, patch, flags = [], env = OPENCODE_SHELL) {
  const result = run(opencodeEngine(), ['write-state', `--state=${target.state}`, ...flags], patch, env);
  assert.equal(result.code, 0, result.stderr);
  return result;
}

test('a run frozen on every host the engine names reads that host back', async t => {
  const { runHost } = await fromBuild('skills/workflow-engine/scripts/lib/brief.mjs');
  for (const host of HOSTS) {
    const target = scratch(t, { name: `2026-01-05-${host}` });
    write(target, freezePatch().patch, [`--host=${host}`]);
    assert.equal(runHost(readState(target)), host, `a run frozen with --host=${host}`);
  }
  const unnamed = scratch(t, { name: '2026-01-05-unnamed' });
  write(unnamed, freezePatch().patch);
  assert.equal(runHost(readState(unnamed)), 'opencode', 'a freeze naming no host is the build\'s own');
});

test('the opencode build freezes a run inline at depth 1 with its reason, and a driven run names the release it was checked under', t => {
  const terminal = scratch(t, { name: '2026-01-05-terminal' });
  write(terminal, freezePatch().patch);
  assert.deepEqual(readState(terminal).orchestrator.options.delegation,
    { mode: 'inline', depth: 1, source: 'opencode default', reason: OPENCODE_REASON });

  const driven = scratch(t, { name: '2026-01-05-driven' });
  write(driven, freezePatch({ orchestrator: { driver: { kind: 'cockpit', cwd: '/work', session: 's-1' } } }).patch);
  assert.deepEqual(readState(driven).orchestrator.options.delegation,
    { mode: 'inline', depth: 1, source: 'cockpit driver: opencode nesting checked at 2.4.4 (opencode default)', reason: OPENCODE_REASON });

  // runner-step keeps the loop in the main session and says why.
  write(terminal, { nodes: { analysis: { status: 'completed' }, approval: { status: 'completed' }, implementation: { status: 'running' } } });
  const step = run(opencodeEngine(), ['runner-step', `--state=${terminal.state}`, '--node=implementation', '--runner=implementation'], undefined, OPENCODE_SHELL);
  assert.equal(step.code, 0, step.stderr);
  assert.deepEqual(JSON.parse(step.stdout), { next: 'inline', reason: OPENCODE_REASON });
});

/** The project's config.yml, then `validate` of the sample from the project root on the opencode build. */
function validateWith(t, text) {
  const target = scratch(t);
  const file = path.join(target.root, '.maister', 'config.yml');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  const result = run(opencodeEngine(), ['validate', `--definition=${SAMPLE}`], undefined, { CLAUDE_PROJECT_DIR: target.root });
  return { target, warnings: JSON.parse(result.stdout).warnings };
}

test('an opencode cell takes inherit and provider/model with an optional #variant, and refuses an alias or a bare id naming the accepted form', t => {
  const accepted = validateWith(t, 'subagents:\n  tiers:\n    light: { opencode: inherit }\n    standard: { opencode: openai/gpt-6.2-sol }\n    deep: { opencode: "openrouter/acme/coder-2:free#high" }\n');
  assert.deepEqual(accepted.warnings, []);
  const frozen = scratch(t, { name: '2026-01-05-cells' });
  fs.cpSync(path.join(accepted.target.root, '.maister'), path.join(frozen.root, '.maister'), { recursive: true });
  const { patch } = freezePatch();
  const result = run(opencodeEngine(), ['write-state', `--state=${frozen.state}`], patch, { ...OPENCODE_SHELL, CLAUDE_PROJECT_DIR: frozen.root });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(readState(frozen).orchestrator.options.subagents.tiers.deep.opencode, 'openrouter/acme/coder-2:free#high', 'the variant survives the freeze');

  const form = 'an opencode cell names a model as provider/model, with an optional #variant, such as openai/gpt-6.2-sol#high, or inherit';
  for (const [value, opening] of [
    ['haiku', '"haiku" is a Claude Code alias, which opencode does not take'],
    ['sonnet', '"sonnet" is a Claude Code alias, which opencode does not take'],
    ['opus', '"opus" is a Claude Code alias, which opencode does not take'],
    ['gpt-6.2-sol', '"gpt-6.2-sol" names no provider'],
  ]) {
    const errors = validateWith(t, `subagents:\n  tiers:\n    light: { opencode: ${value} }\n`).warnings.filter(each => each.startsWith('subagents-error:'));
    assert.equal(errors.length, 1, errors.join('\n'));
    const [head, text] = errors[0].split(' — ');
    assert.equal(head, 'subagents-error:.maister/config.yml:subagents.tiers.light.opencode');
    assert.equal(text.split('; the whole')[0], `${opening}: ${form}`);
  }
});

const PLAN = `# Implementation Plan

### Task Group 1: Parser
**Dependencies:** none
**Files to Modify:** src/parser.js

- [ ] 1.1 Write the parser tests
- [ ] 1.2 Implement the parser
`;

test('a record another opencode server process sent is not waited for, whatever CLAUDE_PID says', t => {
  // A run handed its runners nested (frozen under a host that nests), resumed
  // on opencode: the wait reads the process opencode's shells name.
  const target = scratch(t);
  write(target, freezePatch().patch, ['--host=claude']);
  write(target, { nodes: { analysis: { status: 'completed' }, approval: { status: 'completed' }, implementation: { status: 'running' } } });
  const impl = path.join(target.dir, 'implementation');
  fs.mkdirSync(impl, { recursive: true });
  const plan = path.join(impl, 'implementation-plan.md');
  fs.writeFileSync(plan, PLAN);
  fs.writeFileSync(path.join(impl, 'work-log.md'), '# Work Log\n\n## 2026-01-05T09:00:00Z - Implementation Started\n');
  assert.equal(run(opencodeEngine(), ['wave-start', `--plan=${plan}`, '--wave=1', '--groups=1']).code, 0);

  const flags = ['--state=' + target.state, '--node=implementation', '--runner=implementation'];
  const sent = run(opencodeEngine(), ['in-flight', ...flags, '--record=group-1:implementation/group-reports/group-1.md'], undefined, OPENCODE_SHELL);
  assert.equal(sent.code, 0, sent.stderr);
  const agent = JSON.parse(fs.readFileSync(path.join(impl, 'in-flight.json'), 'utf8')).agents['group-1'];
  assert.equal(agent.session, OWN);
  assert.equal(agent.host_pid, 4101, 'the server\'s process, never CLAUDE_PID');

  const step = env => JSON.parse(run(opencodeEngine(), ['runner-step', ...flags], undefined, { ...OPENCODE_SHELL, ...env }).stdout);
  assert.equal(step({}).next, 'wait', 'the same server: its agent may still run');
  assert.equal(step({ CLAUDE_PID: '9002' }).next, 'wait', 'an inherited CLAUDE_PID is never read');
  assert.deepEqual(step({ MAISTER_OPENCODE_PID: '4202' }), { next: 'dispatch', resume: 'auto' }, 'a new server: the agent went with the old one');
});

test('resume-check on opencode: Node.js too old names no 2.x install line', async () => {
  const { nodeUnavailable } = await fromBuild('skills/workflow-engine/scripts/lib/resume-check.mjs');
  const unavailable = nodeUnavailable('18.19.1');
  assert.equal(unavailable.marker, 'RUN-FAILED: node-unavailable');
  assert.match(unavailable.message, /needs Node\.js 20 or newer, and this is Node\.js 18\.19\.1/);
  assert.match(unavailable.message, /no 2\.x build of maister for opencode/);
  assert.match(unavailable.message, /install Node\.js 20 or newer and run the command again/);
  assert.doesNotMatch(unavailable.message, /plugin (?:install|marketplace|add)|`/, 'no install line at all');
});

test('resume-check on opencode: a 2.x directory names the 2.x line under Claude Code and Copilot CLI, and no opencode install line', t => {
  const target = scratch(t, { fixture: 'prose-2x' });
  const result = run(opencodeEngine(), ['resume-check', `--state=${target.state}`], undefined, OPENCODE_SHELL);
  assert.equal(result.code, 1, result.stderr);
  const { code, message } = JSON.parse(result.stdout);
  assert.equal(code, 'written-by-2x');
  assert.match(message, /started on the maister 2\.x plugin/);
  assert.match(message, /no 2\.x build of maister for opencode/);
  assert.match(message, /under Claude Code[^.]*or under Copilot CLI/);
  assert.ok(message.includes('`/plugin install maister@maister-plugins-2x`'), 'Claude Code\'s 2.x line');
  assert.ok(message.includes('`copilot plugin install maister-copilot@maister-plugins-2x`'), 'Copilot CLI\'s 2.x line');
  assert.ok(message.includes('`--context=<this task directory>`'), 'the start-over route on 3.0 stays');
  assert.doesNotMatch(message, /opencode plugin|install[^.]* for opencode/i, 'no opencode install line');
});
