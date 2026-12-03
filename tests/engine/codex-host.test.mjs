import { test } from 'node:test';
import assert from 'node:assert/strict';

import { freezePatch, readState, scratch, verb } from '../helpers.mjs';
import { hostSession } from '../../plugins/maister/skills/workflow-engine/scripts/lib/display-files.mjs';

// A session on Codex declares its host in `MAISTER_HOST`. Its shell carries
// Codex's own session id beside whatever the launching process left in the
// environment, an outer Claude Code session's id included: the engine records
// the session and the delegation of the host that was declared, never those of
// the session that launched it.

const OUTER = '97ca07cc-9756-4321-bd66-e48861d7fcc7';
const OWN = '01a23d80-f6dd-7730-8bc3-ab9262eb28e3';
const HANDED = 'launcher-session-42';

/** What a shell inside a Codex session started from a Claude Code session carries. */
const CODEX_SHELL = {
  MAISTER_HOST: 'codex',
  CODEX_SESSION_ID: OWN,
  CODEX_THREAD_ID: OWN,
  CLAUDE_CODE_SESSION_ID: OUTER,
  CLAUDECODE: '1',
};

test('a declared Codex host: the session is Codex\'s own id, never the launching session\'s', () => {
  assert.equal(hostSession(CODEX_SHELL), OWN);
});

test('a declared Codex host with no id of its own: an inherited Claude Code id is no id', () => {
  assert.equal(hostSession({ MAISTER_HOST: 'codex', CLAUDE_CODE_SESSION_ID: OUTER }), null);
});

test('MAISTER_SESSION_ID comes first on every host', () => {
  assert.equal(hostSession({ ...CODEX_SHELL, MAISTER_SESSION_ID: HANDED }), HANDED);
  assert.equal(hostSession({ CLAUDE_CODE_SESSION_ID: OUTER, MAISTER_SESSION_ID: HANDED }), HANDED);
});

for (const [label, driver, expected] of [
  ['in the terminal', null, { mode: 'nested', depth: 2, source: 'codex default' }],
  ['under a cockpit driver', { kind: 'cockpit', cwd: '/work', session: 's-1' },
    { mode: 'nested', depth: 2, source: 'cockpit driver: Codex nesting checked at 0.173 (codex default)' }],
]) {
  test(`a declared Codex host: the freeze records Codex's delegation ${label}, not Claude Code's`, t => {
    const run = scratch(t);
    const { patch } = freezePatch(driver ? { orchestrator: { driver } } : {});
    const result = verb(['write-state', `--state=${run.state}`], patch, CODEX_SHELL);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(readState(run).orchestrator.options?.delegation, expected);
  });
}
