import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ENGINE, ROOT, run } from '../helpers.mjs';

// Codex keeps the operator's skills in its home (`$CODEX_HOME`, by default
// `~/.codex`) and in `~/.agents/skills`, a project's in `.agents/skills`, and
// its plugin installs under `$CODEX_HOME/plugins/cache/<marketplace>/<plugin>/
// <version>/`. The engine's lookup of a `skill:` or `agent:` target sweeps them
// beside the Claude Code and Copilot CLI places. Each test builds its own world
// in the OS temp dir and runs `validate` inside it, so the operator's own homes
// are never read.

const PLUGIN = path.join(ROOT, 'plugins/maister');

/** A scratch world: `project/`, `config/` (Claude Code's), `home/` and, unless `codexHome` is false, `codex/` as `CODEX_HOME`. */
function world(t, { codexHome = true } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maister-codex-homes-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dirs = { root, project: path.join(root, 'project'), config: path.join(root, 'config'), home: path.join(root, 'home'), codex: path.join(root, 'codex') };
  for (const dir of [dirs.project, dirs.config, dirs.home, dirs.codex]) fs.mkdirSync(dir);
  return {
    ...dirs,
    env: {
      CLAUDE_PROJECT_DIR: dirs.project,
      CLAUDE_CONFIG_DIR: dirs.config,
      HOME: dirs.home,
      USERPROFILE: dirs.home,
      CODEX_HOME: codexHome ? dirs.codex : undefined,
      CLAUDE_PLUGIN_ROOT: undefined,
      MAISTER_PLUGIN_ROOT: undefined,
    },
  };
}

function put(w, files) {
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(w.root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
}

const executor = name => `---\nname: ${name}\ndescription: A ${name} for the Codex home tests.\n---\n`;

/** Validate a definition naming each target from a node of its own; `{node: {from, at}}`, every hit inside the world or this plugin. */
function where(w, targets) {
  const lines = ['name: lookup', 'version: 1', '', 'nodes:'];
  let previous = null;
  for (const [node, target] of Object.entries(targets)) {
    lines.push(`  ${node}:`, `    uses: ${target}`, `    needs: [${previous ?? ''}]`);
    previous = node;
  }
  const file = path.join(w.root, 'definitions/lookup.yml');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
  const result = run(ENGINE, ['validate', `--definition=${file}`], undefined, w.env);
  const report = JSON.parse(result.stdout);
  assert.equal(result.code, 0, JSON.stringify(report.errors));
  for (const entry of report.resolved) {
    assert.ok(entry.at.startsWith(`${w.root}${path.sep}`) || entry.at.startsWith(`${PLUGIN}${path.sep}`), `${entry.node} resolved outside the world: ${entry.at}`);
  }
  return { found: Object.fromEntries(report.resolved.map(entry => [entry.node, { from: entry.from, at: entry.at }])), warnings: report.warnings };
}

test('user: $CODEX_HOME/skills and ~/.agents/skills are the operator\'s, after Claude Code\'s config dir', t => {
  const w = world(t);
  put(w, {
    'codex/skills/release-notes/SKILL.md': executor('release-notes'),
    'home/.agents/skills/standup-notes/SKILL.md': executor('standup-notes'),
    'config/skills/shared-notes/SKILL.md': executor('shared-notes'),
    'codex/skills/shared-notes/SKILL.md': executor('shared-notes'),
  });
  const { found } = where(w, { codex: 'skill:release-notes', agents: 'skill:standup-notes', shared: 'skill:shared-notes' });
  assert.deepEqual(found, {
    codex: { from: 'user', at: path.join(w.codex, 'skills/release-notes/SKILL.md') },
    agents: { from: 'user', at: path.join(w.home, '.agents/skills/standup-notes/SKILL.md') },
    shared: { from: 'user', at: path.join(w.config, 'skills/shared-notes/SKILL.md') },
  });
});

test('user: with no CODEX_HOME the Codex home is ~/.codex', t => {
  const w = world(t, { codexHome: false });
  put(w, { 'home/.codex/skills/default-home/SKILL.md': executor('default-home'), 'codex/skills/elsewhere/SKILL.md': executor('elsewhere') });
  const { found, warnings } = where(w, { home: 'skill:default-home', elsewhere: 'skill:elsewhere' });
  assert.deepEqual(found, { home: { from: 'user', at: path.join(w.home, '.codex/skills/default-home/SKILL.md') } });
  assert.deepEqual(warnings, ['unresolved-reference:elsewhere:skill:elsewhere']);
});

test('installed: Codex\'s plugin cache is swept, by the target alone and by the plugin\'s name', t => {
  const w = world(t);
  const kit = 'codex/plugins/cache/acme-market/codex-kit/1.2.0';
  put(w, {
    [`${kit}/.codex-plugin/plugin.json`]: '{"name": "codex-kit"}\n',
    [`${kit}/agents/license-auditor.md`]: executor('license-auditor'),
    [`${kit}/skills/changelog-writer/SKILL.md`]: executor('changelog-writer'),
  });
  const { found } = where(w, { agent: 'agent:license-auditor', named: 'agent:codex-kit:license-auditor', skill: 'skill:changelog-writer' });
  assert.deepEqual(found, {
    agent: { from: 'installed', at: path.join(w.root, kit, 'agents/license-auditor.md') },
    named: { from: 'installed', at: path.join(w.root, kit, 'agents/license-auditor.md') },
    skill: { from: 'installed', at: path.join(w.root, kit, 'skills/changelog-writer/SKILL.md') },
  });
});

test('project: .agents/skills is a project home, after .claude/ and .github/', t => {
  const w = world(t);
  put(w, {
    'project/.agents/skills/repo-notes/SKILL.md': executor('repo-notes'),
    'project/.github/skills/both-notes/SKILL.md': executor('both-notes'),
    'project/.agents/skills/both-notes/SKILL.md': executor('both-notes'),
  });
  const { found } = where(w, { agents: 'skill:repo-notes', both: 'skill:both-notes' });
  assert.deepEqual(found, {
    agents: { from: 'project', at: path.join(w.project, '.agents/skills/repo-notes/SKILL.md') },
    both: { from: 'project', at: path.join(w.project, '.github/skills/both-notes/SKILL.md') },
  });
});
