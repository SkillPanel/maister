import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ROOT, codexEngine, codexRoot, opencodeEngine, opencodeRoot, run, variantRoot } from '../helpers.mjs';

// opencode keeps the operator's skills in its config folder
// (`$XDG_CONFIG_HOME/opencode`, by default `~/.config/opencode`) and installs a
// plugin into its npm cache, `<cache home>/opencode/npm/<id>/<stamp>/
// node_modules/<package>`, the cache home being `$XDG_CACHE_HOME` or
// `~/.cache`. The opencode build's lookup of a `skill:` or `agent:` target
// sweeps both; the Copilot CLI and Codex builds read exactly the homes and
// roots they read before. Each test builds its own world in the OS temp dir
// and runs `validate` inside it, so the operator's own homes are never read.

/** A scratch world: `project/`, `config/` (Claude Code's), `home/`, `xdg-config/` and `xdg-cache/`. */
function world(t, { xdg = true } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maister-opencode-homes-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dirs = {
    root, project: path.join(root, 'project'), config: path.join(root, 'config'), home: path.join(root, 'home'),
    xdgConfig: path.join(root, 'xdg-config'), xdgCache: path.join(root, 'xdg-cache'),
  };
  for (const dir of Object.values(dirs).slice(1)) fs.mkdirSync(dir);
  return {
    ...dirs,
    env: {
      CLAUDE_PROJECT_DIR: dirs.project,
      CLAUDE_CONFIG_DIR: dirs.config,
      HOME: dirs.home,
      USERPROFILE: dirs.home,
      CODEX_HOME: path.join(root, 'codex'),
      XDG_CONFIG_HOME: xdg ? dirs.xdgConfig : undefined,
      XDG_CACHE_HOME: xdg ? dirs.xdgCache : undefined,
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

const executor = name => `---\nname: ${name}\ndescription: A ${name} for the opencode home tests.\n---\n`;

/** Validate a definition naming each target from a node of its own on `engine`; `{found: {node: {from, at}}, warnings}`. */
function where(w, engine, plugin, targets) {
  const lines = ['name: lookup', 'version: 1', '', 'nodes:'];
  let previous = null;
  for (const [node, target] of Object.entries(targets)) {
    lines.push(`  ${node}:`, `    uses: ${target}`, `    needs: [${previous ?? ''}]`);
    previous = node;
  }
  const file = path.join(w.root, 'definitions/lookup.yml');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
  const result = run(engine, ['validate', `--definition=${file}`], undefined, w.env);
  const report = JSON.parse(result.stdout);
  assert.equal(result.code, 0, JSON.stringify(report.errors));
  for (const entry of report.resolved) {
    assert.ok(entry.at.startsWith(`${w.root}${path.sep}`) || entry.at.startsWith(`${plugin}${path.sep}`), `${entry.node} resolved outside the world: ${entry.at}`);
  }
  return { found: Object.fromEntries(report.resolved.map(entry => [entry.node, { from: entry.from, at: entry.at }])), warnings: report.warnings };
}

/** opencode's own homes, filled: a skill in its config folder and a plugin in its npm cache, both under the XDG homes or their defaults. */
function opencodeHomes(w, { config, cache }) {
  const kit = `${cache}/opencode/npm/kit-id/1765000000000/node_modules/opencode-kit`;
  put(w, {
    [`${config}/opencode/skills/release-notes/SKILL.md`]: executor('release-notes'),
    [`${kit}/package.json`]: '{"name": "opencode-kit"}\n',
    [`${kit}/.claude-plugin/plugin.json`]: '{"name": "opencode-kit"}\n',
    [`${kit}/agents/license-auditor.md`]: executor('license-auditor'),
  });
  return kit;
}

const TARGETS = { user: 'skill:release-notes', agent: 'agent:license-auditor', named: 'agent:opencode-kit:license-auditor' };

test('the opencode build sweeps its skill folder and its npm cache, under the XDG homes or ~/.config and ~/.cache', t => {
  for (const xdg of [true, false]) {
    const w = world(t, { xdg });
    const kit = opencodeHomes(w, xdg ? { config: 'xdg-config', cache: 'xdg-cache' } : { config: 'home/.config', cache: 'home/.cache' });
    const { found } = where(w, opencodeEngine(), opencodeRoot(), TARGETS);
    const config = xdg ? w.xdgConfig : path.join(w.home, '.config');
    assert.deepEqual(found, {
      user: { from: 'user', at: path.join(config, 'opencode/skills/release-notes/SKILL.md') },
      agent: { from: 'installed', at: path.join(w.root, kit, 'agents/license-auditor.md') },
      named: { from: 'installed', at: path.join(w.root, kit, 'agents/license-auditor.md') },
    }, xdg ? 'under the XDG homes' : 'under the default homes');
  }
});

test('the Copilot CLI and Codex builds read exactly their old homes and roots: opencode\'s are never swept there', t => {
  for (const [label, engine, plugin] of [
    ['Copilot CLI', path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs'), variantRoot()],
    ['Codex', codexEngine(), codexRoot()],
  ]) {
    const w = world(t);
    opencodeHomes(w, { config: 'xdg-config', cache: 'xdg-cache' });
    put(w, { 'codex/skills/codex-notes/SKILL.md': executor('codex-notes') });
    const { found, warnings } = where(w, engine, plugin, { ...TARGETS, codex: 'skill:codex-notes' });
    assert.deepEqual(found, { codex: { from: 'user', at: path.join(w.root, 'codex/skills/codex-notes/SKILL.md') } }, label);
    assert.deepEqual(warnings, [
      'unresolved-reference:user:skill:release-notes',
      'unresolved-reference:agent:agent:license-auditor',
      'unresolved-reference:named:agent:opencode-kit:license-auditor',
    ], label);
  }
});

test('the host-marker regex knows opencode: an opencode passage is dropped from what a reader reads, as a Codex one is', async () => {
  for (const root of [opencodeRoot(), path.join(ROOT, 'plugins/maister')]) {
    const { readerRows } = await import(pathToFileURL(path.join(root, 'skills/workflow-engine/scripts/lib/graph.mjs')).href);
    const rows = ['Before.', '<!-- codex', 'Codex only.', '-->', '<!-- opencode', 'opencode only.', '-->', '<!-- opencode-ish -->', 'After.']
      .map(text => ({ text, fenced: false }));
    assert.deepEqual(readerRows(rows).map(row => row.text), ['Before.', '<!-- opencode-ish -->', 'After.'], root);
  }
});
