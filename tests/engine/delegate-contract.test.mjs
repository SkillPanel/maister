import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ROOT } from '../helpers.mjs';

// No agent writes a document's page: the engine draws each one from its
// markdown. The agents that used to write one take no `html:` row and return
// no `companion:` field; the page writer agent draws its one page by running
// `draw-pages` and returns what that printed.

const AGENTS = path.join(ROOT, 'plugins/maister/agents');

const WRITERS = [
  'research-synthesizer',
  'solution-designer',
  'solution-brainstormer',
  'specification-creator',
  'implementation-planner',
  'html-companion-writer',
  'e2e-test-verifier',
];

function agent(name) {
  return fs.readFileSync(path.join(AGENTS, `${name}.md`), 'utf8');
}

test('no former companion writer takes the html input row or returns a companion field', () => {
  for (const name of WRITERS) {
    const text = agent(name);
    assert.doesNotMatch(text, /^\|\s*`html`\s*\|/m, `${name} takes no html input row`);
    assert.doesNotMatch(text, /^\s*companion:\s/m, `${name} returns no companion field`);
  }
});

test('the html-companion-writer draws its page with draw-pages and reads no style guide', () => {
  const text = agent('html-companion-writer');
  assert.ok(text.includes('`node <plugin root>/skills/workflow-engine/scripts/workflow.mjs draw-pages --file=<md_path>`'), 'it runs the verb under the plugin root');
  assert.doesNotMatch(text, /html-report-style/, 'it reads no style guide');
});

test('e2e-test-verifier returns its verdict in a structured result with no companion field', () => {
  const text = agent('e2e-test-verifier');
  for (const field of ['status', 'verdict', 'report_path', 'fidelity_path', 'counts', 'warnings']) {
    assert.match(text, new RegExp(`^\\s*${field}:`, 'm'), `structured result carries ${field}`);
  }
  for (const field of ['companion', 'html_paths']) assert.doesNotMatch(text, new RegExp(`^\\s*${field}:`, 'm'), `no ${field}`);
});

test('no companion writer declares a tools list', () => {
  for (const name of WRITERS) {
    const front = agent(name).split(/^---$/m)[1];
    assert.doesNotMatch(front, /^tools:/m, `${name} declares no tools:`);
  }
});

// The explainer writer builds one page from several sources, so it returns an
// `explainer:` field, and it changes no page of the suite but its own.
test('the explainer-writer takes the html row, returns each explainer status and runs the check from its plugin path', () => {
  const text = agent('explainer-writer');
  assert.match(text, /^\|\s*`html`\s*\|[^\n]*run-context[^\n]*\|[^\n]*`html: off`/m, 'it has the shared html input row');
  assert.match(text, /^\s*explainer:\s*"?written/m, 'it returns an explainer field in its structured result');
  for (const status of ['written', 'disabled', 'failed', 'not-requested']) {
    assert.match(text, new RegExp(`explainer: ${status}`), `it returns explainer: ${status}`);
  }
  const front = text.split(/^---$/m)[1];
  assert.doesNotMatch(front, /^tools:/m, 'it declares no tools:');
  assert.doesNotMatch(front, /^model:/m, 'it names no model:');
  assert.ok(text.includes('`<plugin root>/skills/orchestrator-framework/scripts/check-explainer.mjs`'), 'it names the check script under the plugin root');
  assert.match(text, /never search(ed)? for/, 'it never searches for the check script');
  assert.ok(fs.existsSync(path.join(ROOT, 'plugins/maister/skills/orchestrator-framework/scripts/check-explainer.mjs')), 'the check script is where the agent says');
});

test('the explainer-writer writes its own page and changes no other page of the suite', () => {
  const text = agent('explainer-writer');
  const workflow = text.split(/^## Workflow/m)[1]?.split(/^## /m)[0] ?? '';
  assert.ok(workflow.search(/^\d+\. \*\*Write the page/m) >= 0, 'the workflow has a step that writes the page');
  assert.ok(workflow.search(/^\d+\. \*\*Link the page from the suite/m) < 0, 'no step edits the suite\'s pages');
  assert.match(text, /NEVER change a page of the suite other than your own/);
});
