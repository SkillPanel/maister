import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ROOT, scratchPlugin, scratchTree } from '../helpers.mjs';
import { pluginManifest } from '../../plugins/maister/skills/workflow-engine/scripts/lib/graph.mjs';

// The plugin's manifest sits where its host looks for it: `.codex-plugin/
// plugin.json` in the tree built for Codex, `.claude-plugin/plugin.json` in
// Claude Code's and Copilot CLI's. One reader tries the two in that order, and
// every place that reads the plugin's own name or servers goes through it: the
// namespaced lookup of a target, the prefix an agent is dispatched by, and the
// interface file's MCP servers.

const PLUGIN = path.join(ROOT, 'plugins/maister');

/** A copy of the plugin whose only manifest is Codex's, naming `name` and one server. */
function codexCopy(t, name) {
  const engine = scratchPlugin(t);
  const root = path.resolve(path.dirname(engine), '..', '..', '..');
  fs.rmSync(path.join(root, '.claude-plugin'), { recursive: true, force: true });
  fs.mkdirSync(path.join(root, '.codex-plugin'));
  fs.writeFileSync(path.join(root, '.codex-plugin/plugin.json'), `${JSON.stringify({ name, mcpServers: { 'probe-server': { command: 'node' } } }, null, 2)}\n`);
  return root;
}

const load = (root, relative) => import(pathToFileURL(path.join(root, relative)).href);

test('pluginManifest: Codex\'s manifest first, then Claude Code\'s, else null', t => {
  assert.equal(pluginManifest(PLUGIN).name, 'maister', 'the source tree carries Claude Code\'s manifest only');
  const both = scratchTree(t, {
    '.codex-plugin/plugin.json': '{"name": "from-codex"}\n',
    '.claude-plugin/plugin.json': '{"name": "from-claude"}\n',
  });
  assert.equal(pluginManifest(both).name, 'from-codex');
  const claudeOnly = scratchTree(t, { '.claude-plugin/plugin.json': '{"name": "from-claude"}\n' });
  assert.equal(pluginManifest(claudeOnly).name, 'from-claude');
  const unreadable = scratchTree(t, { '.codex-plugin/plugin.json': 'not json', '.claude-plugin/plugin.json': '{"name": "from-claude"}\n' });
  assert.equal(pluginManifest(unreadable).name, 'from-claude', 'a manifest that cannot be read is passed over');
  assert.equal(pluginManifest(scratchTree(t, { 'README.md': '# none\n' })), null);
});

test('a tree with only Codex\'s manifest: the namespaced lookup and the dispatch prefix take its name', async t => {
  const root = codexCopy(t, 'kit-under-test');
  const graph = await load(root, 'skills/workflow-engine/scripts/lib/graph.mjs');
  const found = graph.locateTarget('agent', 'kit-under-test:code-risk-review');
  assert.deepEqual(found, { at: path.join(root, 'agents/code-risk-review.md'), from: 'plugin' });
  const subagents = await load(root, 'skills/workflow-engine/scripts/lib/subagents.mjs');
  assert.equal(subagents.shippedPluginName(), 'kit-under-test');
});

test('a tree with only Codex\'s manifest: the interface file lists the servers it declares', async t => {
  const root = codexCopy(t, 'kit-under-test');
  const { describe } = await import(pathToFileURL(path.join(ROOT, 'tools/interface.mjs')).href);
  assert.deepEqual((await describe(root)).mcp.servers, ['probe-server']);
  assert.deepEqual((await describe(PLUGIN)).mcp.servers, [], 'the source tree declares none');
});
