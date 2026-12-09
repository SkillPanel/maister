import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { ENGINE, agyEngine, codexEngine, freezePatch, opencodeEngine, run, scratch, variantRoot } from '../helpers.mjs';

// The mockup step's brief: the step runs the studio skill, and the brief says
// so in each build's own words, then says that a turn of four screens or more
// in two groups or more dispatches its drawing agents rather than drawing them
// in the session. Each build's engine prints the brief from its own tree.

const BUILDS = {
  claude: { engine: () => ENGINE, runs: 'Skill tool', dispatch: 'through the Task tool' },
  copilot: { engine: () => path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs'), runs: 'skill tool', dispatch: 'through the Task tool' },
  codex: { engine: codexEngine, runs: 'its SKILL.md read and followed', dispatch: 'through `spawn_agent`' },
  agy: { engine: agyEngine, runs: 'its SKILL.md read and followed', dispatch: 'through `invoke_subagent`' },
  opencode: { engine: opencodeEngine, runs: 'the skill tool, id mockup-studio', dispatch: 'through the `subagent` tool' },
};

for (const [host, build] of Object.entries(BUILDS)) {
  test(`the mockup step's brief on ${host} names how the skill runs and that the groups are drawn by agents`, t => {
    const target = scratch(t, { type: 'mockup-studio', name: '2026-01-05-screens' });
    const engine = build.engine();
    const definition = path.join(path.dirname(path.dirname(engine)), 'workflows/mockup-studio.yml');
    const frozen = run(engine, ['write-state', `--state=${target.state}`], freezePatch({ definition, inputs: { note: 'Two screens' } }).patch);
    assert.equal(frozen.code, 0, frozen.stderr);
    const result = run(engine, ['node-brief', `--state=${target.state}`, '--node=turn']);
    assert.equal(result.code, 0, result.stderr);
    const lines = result.stdout.split('\n');
    const at = lines.findIndex(line => line.startsWith('## Node: turn'));
    assert.equal(lines[at + 1], `runs: skill:mockup-studio — ${build.runs}`);
    const text = result.stdout.replace(/\s+/g, ' ');
    assert.ok(text.includes('**Does.** The groups are drawn by agents: a turn that sends four screens or more in two groups or more dispatches one `'), text);
    assert.ok(text.includes(`mockup-screen-drawer\` agent per group ${build.dispatch}, as the skill's step 4 says; this session never draws those groups itself.`), text);
  });
}
