import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ROOT } from '../helpers.mjs';
import { QUESTION_ID_MAX } from '../../plugins/maister/skills/workflow-engine/scripts/lib/question-set.mjs';

// A finding's question id is `<node>-findings-<id>`, held to the question id's
// 41 characters. The agents that mint finding ids state a length budget; this
// holds each stated budget to the longest node id that asks their findings,
// as the built-in workflows declare them, so the prose never promises an id
// the engine refuses.

const PLUGIN = path.join(ROOT, 'plugins/maister');
const WORKFLOWS = path.join(PLUGIN, 'skills/workflow-engine/workflows');
const read = file => fs.readFileSync(path.join(PLUGIN, file), 'utf8');

/** Every `<node>-findings` question id a built-in workflow's prose declares on a question sets line. */
function declaredFindings() {
  const ids = new Set();
  for (const file of fs.readdirSync(WORKFLOWS).filter(name => name.endsWith('.md'))) {
    const text = fs.readFileSync(path.join(WORKFLOWS, file), 'utf8');
    for (const match of text.matchAll(/\*\*With(?:out)? question sets\*\* \(([^)]*)\)/g)) {
      for (const id of match[1].matchAll(/`([a-z0-9-]+-findings)`/g)) ids.add(id[1]);
    }
  }
  return ids;
}

const budget = declared => QUESTION_ID_MAX - declared.length - 1;

test('finding id budgets: the agents\' stated limits fit the longest node that asks their findings', () => {
  const declared = declaredFindings();
  for (const id of ['spec-audit-findings', 'verification-findings', 'issue-resolution-findings']) {
    assert.ok(declared.has(id), `a built-in workflow declares ${id}`);
  }
  const auditor = read('agents/spec-auditor.md').match(/name: "[a-z-]+" +# kebab-case, at most (\d+) characters/);
  assert.ok(auditor, 'spec-auditor states its finding name budget');
  assert.ok(Number(auditor[1]) <= budget('spec-audit-findings'), `spec-auditor's ${auditor[1]} fits spec-audit`);
  assert.equal(Number(auditor[1]), budget('spec-audit-findings'), 'and is the whole budget, not less');

  const runner = read('agents/verification-runner.md').match(/kebab-case `name` of at most (\d+) characters/);
  assert.ok(runner, 'verification-runner states its finding id budget');
  const runnerNodes = ['verification-findings', 'issue-resolution-findings'];
  assert.equal(Number(runner[1]), Math.min(...runnerNodes.map(budget)), 'the runner\'s budget is the tighter of its two nodes');

  const reference = read('skills/workflow-engine/references/in-node-questions.md');
  for (const [node, declaredId] of [['spec-audit', 'spec-audit-findings'], ['verification', 'verification-findings'], ['issue-resolution', 'issue-resolution-findings']]) {
    assert.ok(reference.includes(`${budget(declaredId)} at \`${node}\``), `in-node-questions.md states ${budget(declaredId)} at ${node}`);
  }
});
