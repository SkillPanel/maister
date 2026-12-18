import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ENGINE_DIR, freezePatch, opencodeRoot, readState, scratch, verb } from '../helpers.mjs';
import { hostOwnSession, hostSession } from '../../plugins/maister/skills/workflow-engine/scripts/lib/display-files.mjs';
import { hostProcess } from '../../plugins/maister/skills/workflow-engine/scripts/lib/runner.mjs';
import { HOSTS, OWN_SESSION_VARIABLES, SHIPPED_HOST, sessionHost } from '../../plugins/maister/lib/host.mjs';

// A session's host is the stamp of the plugin tree it runs (`SHIPPED_HOST`):
// each host loads the tree built for it, so nothing in the environment declares
// one. A run records the host its freeze's `--host` names, else the stamp, and
// keeps it; what the resuming session's tools take follows the resuming tree.
// These tests run on the source tree, Claude Code's, and reach another host
// through `--host` or a function argument, never through a variable.

const CODEX_RECORD = { mode: 'nested', depth: 2, source: 'codex default' };
const CLAUDE_OWN = 'claude-session-1';
const CODEX_OWN = 'codex-session-1';
const HANDED = 'handed-session-1';
const DEVELOPMENT = path.join(ENGINE_DIR, 'workflows/development.yml');

test('the stamp: the source tree is Claude Code\'s, and the session\'s host is its stamp', () => {
  assert.equal(SHIPPED_HOST, 'claude');
  assert.equal(sessionHost(), SHIPPED_HOST);
  assert.deepEqual(HOSTS, ['claude', 'copilot', 'codex', 'agy', 'opencode', 'omp']);
});

test('the opencode build\'s stamp names opencode, and its session is OPENCODE_SESSION_ID', async () => {
  const tree = opencodeRoot();
  const host = await import(pathToFileURL(path.join(tree, 'lib/host.mjs')).href);
  assert.equal(host.SHIPPED_HOST, 'opencode');
  assert.equal(host.sessionHost(), 'opencode');
  assert.deepEqual(host.HOSTS, ['claude', 'copilot', 'codex', 'agy', 'opencode', 'omp']);
  assert.equal(host.OWN_SESSION_VARIABLES.opencode, 'OPENCODE_SESSION_ID');
  assert.equal(hostSession({ OPENCODE_SESSION_ID: 'ses_1', CLAUDE_CODE_SESSION_ID: 'outer' }, 'opencode'), 'ses_1');
  assert.equal(hostSession({ CLAUDE_CODE_SESSION_ID: 'outer' }, 'opencode'), null);
  const usage = verb(['write-state'], '', {});
  assert.match(usage.stderr, /claude, copilot, codex, agy, opencode or omp/);
});

test('write-state --host=codex at the freeze records Codex with no note; an invalid --host is a usage error and nothing is written', t => {
  const run = scratch(t);
  const frozen = verb(['write-state', `--state=${run.state}`, '--host=codex'], freezePatch().patch);
  assert.equal(frozen.code, 0, frozen.stderr);
  assert.equal(frozen.stderr, '');
  assert.deepEqual(readState(run).orchestrator.options.delegation, CODEX_RECORD);

  const refused = scratch(t);
  const bad = verb(['write-state', `--state=${refused.state}`, '--host=otherhost'], freezePatch().patch);
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /--host is claude, copilot, codex, agy, opencode or omp, not "otherhost"/);
  assert.equal(fs.existsSync(refused.state), false, 'nothing written');
});

test('dispatch-model --host=codex answers for codex, with and without --state, with no overruled note; the usage line lists the six hosts', t => {
  const run = scratch(t);
  assert.equal(verb(['write-state', `--state=${run.state}`, '--host=claude'], freezePatch().patch).code, 0);
  for (const state of [[`--state=${run.state}`], []]) {
    const result = verb(['dispatch-model', '--host=codex', '--agent=project-analyzer', ...state], undefined, { CLAUDE_PROJECT_DIR: run.root });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /^project-analyzer: model gpt-6-luna, effort high — source: /);
    assert.match(result.stdout, /\nnote: on Codex each agent above is one spawn_agent call/);
    assert.doesNotMatch(result.stdout, /overruled/);
  }
  const usage = verb(['dispatch-model', '--agent=project-analyzer'], undefined, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(usage.code, 2);
  assert.match(usage.stderr, /--host=<claude, copilot, codex, agy, opencode or omp>/);
});

test('hostOwnSession and hostSession: MAISTER_SESSION_ID first, then that host\'s own variable alone; another host\'s, beside it or alone, is never read', () => {
  for (const host of HOSTS) {
    const own = OWN_SESSION_VARIABLES[host];
    const others = [...new Set(Object.values(OWN_SESSION_VARIABLES))].filter(name => name !== own);
    assert.equal(hostSession({ [own]: CLAUDE_OWN, MAISTER_SESSION_ID: HANDED }, host), HANDED, `${host}: handed in first`);
    assert.equal(hostOwnSession({ [own]: CLAUDE_OWN, MAISTER_SESSION_ID: HANDED }, host), CLAUDE_OWN, `${host}: the own reader skips the handed-in id`);
    for (const other of others) {
      const beside = { [own]: CLAUDE_OWN, [other]: CODEX_OWN };
      assert.equal(hostSession(beside, host), CLAUDE_OWN, `${host}: ${other} set beside ${own}`);
      assert.equal(hostOwnSession(beside, host), CLAUDE_OWN, `${host}: ${other} set beside ${own}`);
      assert.equal(hostSession({ [other]: CODEX_OWN }, host), null, `${host}: ${other} alone`);
      assert.equal(hostOwnSession({ [other]: CODEX_OWN }, host), null, `${host}: ${other} alone`);
    }
  }
  // With no host named, the stamp's.
  assert.equal(hostOwnSession({ CLAUDE_CODE_SESSION_ID: CLAUDE_OWN, CODEX_SESSION_ID: CODEX_OWN }), CLAUDE_OWN);
  assert.equal(hostSession({ CODEX_SESSION_ID: CODEX_OWN }), null);
});

test('hostProcess(env, \'codex\') reads no host process', () => {
  assert.equal(hostProcess({ CLAUDE_PID: '4101' }, 'codex'), null);
  assert.equal(hostProcess({ CLAUDE_PID: '4101' }, 'claude'), 4101);
});

test('the interface file holds no host.variable and keeps host.hosts and host.session', () => {
  const file = JSON.parse(fs.readFileSync(path.join(ENGINE_DIR, '../../interface.json'), 'utf8'));
  assert.equal(Object.hasOwn(file.host, 'variable'), false);
  assert.deepEqual(file.host.hosts, HOSTS);
  assert.equal(file.host.session.variable, 'MAISTER_SESSION_ID');
  assert.deepEqual(file.host.session.own, OWN_SESSION_VARIABLES);
});

test('a run frozen with --host=codex and resumed on the source tree keeps its Codex delegation, while its pointer, dispatch row and model lines are Claude Code\'s', t => {
  const run = scratch(t);
  const frozen = verb(['write-state', `--state=${run.state}`, '--host=codex'],
    freezePatch({ definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } }).patch, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(frozen.code, 0, frozen.stderr);

  // The resuming session: Claude Code's own id, and a Codex id left in the shell.
  const shell = { CLAUDE_PROJECT_DIR: run.root, CLAUDE_CODE_SESSION_ID: CLAUDE_OWN, CODEX_SESSION_ID: CODEX_OWN, HOME: run.root, USERPROFILE: run.root };
  const resumed = verb(['resume-check', `--state=${run.state}`, '--no-open'], undefined, shell);
  assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
  assert.deepEqual(readState(run).orchestrator.options.delegation, CODEX_RECORD, 'the recorded host and delegation stay');
  const sessions = path.join(run.root, '.maister/display/sessions');
  assert.ok(fs.existsSync(path.join(sessions, `${CLAUDE_OWN}.json`)), 'the pointer is named by Claude Code\'s own id');
  assert.equal(fs.existsSync(path.join(sessions, `${CODEX_OWN}.json`)), false, 'never by Codex\'s');

  // The dispatch row of an agent step is Claude Code's: the Task tool's agent type, no spawn_agent.
  const brief = verb(['node-brief', `--state=${run.state}`, '--node=gap-analysis'], undefined, shell);
  assert.equal(brief.code, 0, brief.stderr);
  const runs = brief.stdout.split('\n').find(line => line.startsWith('runs: '));
  assert.match(runs, /^runs: agent:gap-analyzer — .* as maister:gap-analyzer, model /);
  assert.doesNotMatch(brief.stdout, /spawn_agent|on Codex/);
  assert.doesNotMatch(brief.stderr, /node-brief-agent-undefined/);

  // dispatch-model --host=claude --state answers for Claude Code with no note, on a run that recorded Codex.
  const model = verb(['dispatch-model', '--host=claude', `--state=${run.state}`, '--agent=project-analyzer'], undefined, shell);
  assert.equal(model.code, 0, model.stderr);
  assert.equal(model.stdout, 'project-analyzer: model haiku, effort high — source: shipped agents.project-analyzer, tier light\n');
});
