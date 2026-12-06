import { test } from 'node:test';
import assert from 'node:assert/strict';

import { codexEngine, freezePatch, readState, run, scratch, verb } from '../helpers.mjs';
import { hostSession } from '../../plugins/maister/skills/workflow-engine/scripts/lib/display-files.mjs';

// A Codex session runs the plugin tree built for Codex, whose stamp names the
// host. Its shell carries Codex's own session id beside whatever the launching
// process left in the environment, an outer Claude Code session's id included:
// the engine reads the session of its tree's host, never that of the session
// that launched it. These tests pass the host to the function under test; the
// source tree is Claude Code's, so a run frozen here records Codex only when
// `--host` names it.

const OUTER = '97ca07cc-9756-4321-bd66-e48861d7fcc7';
const OWN = '01a23d80-f6dd-7730-8bc3-ab9262eb28e3';
const HANDED = 'launcher-session-42';

/** What a shell inside a Codex session started from a Claude Code session carries. */
const CODEX_SHELL = {
  CODEX_SESSION_ID: OWN,
  CODEX_THREAD_ID: OWN,
  CLAUDE_CODE_SESSION_ID: OUTER,
  CLAUDECODE: '1',
};

test('the Codex host: the session is Codex\'s own id, never the launching session\'s', () => {
  assert.equal(hostSession(CODEX_SHELL, 'codex'), OWN);
});

test('the Codex host with no id of its own: an inherited Claude Code id is no id', () => {
  assert.equal(hostSession({ CLAUDE_CODE_SESSION_ID: OUTER }, 'codex'), null);
});

test('MAISTER_SESSION_ID comes first on every host', () => {
  assert.equal(hostSession({ ...CODEX_SHELL, MAISTER_SESSION_ID: HANDED }, 'codex'), HANDED);
  assert.equal(hostSession({ CLAUDE_CODE_SESSION_ID: OUTER, MAISTER_SESSION_ID: HANDED }), HANDED);
  assert.equal(hostSession({ COPILOT_AGENT_SESSION_ID: OWN, MAISTER_SESSION_ID: HANDED }, 'copilot'), HANDED);
});

test('the Copilot host: the session is COPILOT_AGENT_SESSION_ID, never an inherited Claude Code or Codex id', () => {
  assert.equal(hostSession({ ...CODEX_SHELL, COPILOT_AGENT_SESSION_ID: 'copilot-session-7' }, 'copilot'), 'copilot-session-7');
  assert.equal(hostSession(CODEX_SHELL, 'copilot'), null);
});

for (const [label, driver, codex, claude] of [
  ['in the terminal', null,
    { mode: 'nested', depth: 2, source: 'codex default' },
    { mode: 'nested', depth: 3, source: 'claude default' }],
  ['under a cockpit driver', { kind: 'cockpit', cwd: '/work', session: 's-1' },
    { mode: 'nested', depth: 2, source: 'cockpit driver: Codex nesting checked at 0.173 (codex default)' },
    { mode: 'nested', depth: 3, source: 'cockpit driver: SDK nesting checked at 0.3.285 (claude default)' }],
]) {
  test(`--host=codex: the freeze records Codex's delegation ${label}, not Claude Code's`, t => {
    const run = scratch(t);
    const { patch } = freezePatch(driver ? { orchestrator: { driver } } : {});
    const result = verb(['write-state', `--state=${run.state}`, '--host=codex'], patch, CODEX_SHELL);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stderr, '');
    assert.deepEqual(readState(run).orchestrator.options?.delegation, codex);
  });

  test(`no --host on the source tree: a Codex shell's freeze records Claude Code's delegation ${label}`, t => {
    const run = scratch(t);
    const { patch } = freezePatch(driver ? { orchestrator: { driver } } : {});
    const result = verb(['write-state', `--state=${run.state}`], patch, CODEX_SHELL);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(readState(run).orchestrator.options?.delegation, claude);
  });
}

for (const [label, driver, expected] of [
  ['in the terminal', null, { mode: 'nested', depth: 2, source: 'codex default' }],
  ['under a cockpit driver', { kind: 'cockpit', cwd: '/work', session: 's-1' },
    { mode: 'nested', depth: 2, source: 'cockpit driver: Codex nesting checked at 0.173 (codex default)' }],
]) {
  test(`the Codex build: a freeze with no --host records Codex's delegation ${label}, not Claude Code's`, t => {
    const run2 = scratch(t);
    const { patch } = freezePatch(driver ? { orchestrator: { driver } } : {});
    const result = run(codexEngine(), ['write-state', `--state=${run2.state}`], patch, CODEX_SHELL);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(readState(run2).orchestrator.options?.delegation, expected);
  });
}
