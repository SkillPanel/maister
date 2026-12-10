import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR } from '../helpers.mjs';
import { declaredReworkIds } from '../../plugins/maister/skills/workflow-engine/scripts/lib/question-triage.mjs';

// The word `rework` stands on exactly the question-set lines whose whole set a
// driver may change in one answer, and the three nodes that declare more than
// one set spell each question id with its declared prefix.

const WORKFLOWS_DIR = path.join(ENGINE_DIR, 'workflows');
const definition = name => path.join(WORKFLOWS_DIR, `${name}.yml`);
const guide = name => fs.readFileSync(path.join(WORKFLOWS_DIR, `${name}.md`), 'utf8');

const MARKED = {
  development: {
    'codebase-analysis': ['clarifications'],
    'gap-analysis': ['scope-decisions'],
    specification: ['technical-questions', 'user-story', 'specification-requirements'],
    'spec-audit': ['spec-audit-findings'],
    verification: ['verification-findings'],
    'user-docs': ['docs-fixes'],
  },
  migration: {
    'current-state-analysis': ['clarifications'],
    specification: ['specification-requirements'],
    'issue-resolution': ['issue-resolution-findings'],
  },
  performance: {
    'codebase-analysis': ['clarifications'],
    specification: ['optimization-priorities'],
    'spec-audit': ['spec-audit-findings'],
    verification: ['verification-findings'],
  },
  research: {
    'research-foundation': ['question-clarification'],
    'solution-convergence': ['convergence-decisions'],
    'high-level-design': ['design-constraints'],
  },
  'product-design': {
    intake: ['scope-questions'],
    convergence: ['convergence-decisions'],
  },
};

test('the built-in guides mark exactly the 20 question sets that take a change', () => {
  let total = 0;
  for (const [workflow, nodes] of Object.entries(MARKED)) {
    for (const [node, ids] of Object.entries(nodes)) {
      assert.deepEqual([...declaredReworkIds(definition(workflow), node)].sort(), [...ids].sort(), `${workflow} ${node}`);
      total += ids.length;
    }
  }
  assert.equal(total, 20);
});

test('no retry, stop, go-on, opt-in or material-request line carries the word', () => {
  const unmarked = {
    development: [['user-docs', ['user-docs']], ['verification', ['verification-fix-loop', 'verification-go-on']]],
    migration: [['issue-resolution', ['verification-fix-loop', 'verification-go-on']]],
    performance: [['codebase-analysis', ['profiling-data']], ['verification', ['verification-fix-loop', 'verification-go-on']]],
    research: [['solution-convergence', ['brainstormer-retry']], ['high-level-design', ['designer-retry']]],
    'product-design': [['convergence', ['brainstormer-retry']]],
  };
  for (const [workflow, rows] of Object.entries(unmarked)) {
    for (const [node, ids] of rows) {
      const marked = declaredReworkIds(definition(workflow), node);
      for (const id of ids) assert.ok(!marked.includes(id), `${workflow} ${node} ${id}`);
    }
  }
});

test('the nodes that declare more than one set spell the ids with the declared prefix and name the room left', () => {
  const cases = [
    ['development', ['technical-questions-', 'specification-requirements-', 'user-story-'], ['21', '14']],
    ['performance', ['clarifications-'], ['26']],
    ['research', ['design-constraints-'], ['22']],
  ];
  for (const [workflow, prefixes, rooms] of cases) {
    const text = guide(workflow);
    for (const prefix of prefixes) assert.ok(text.includes(`\`${prefix}<topic>\``), `${workflow} ${prefix}`);
    for (const room of rooms) assert.ok(new RegExp(`${room}\\s+characters`).test(text), `${workflow} room ${room}`);
  }
});

test('no guide names the cockpit as the place a question is asked', () => {
  for (const name of ['migration', 'performance', 'research']) {
    assert.ok(!/through the cockpit/.test(guide(name)), name);
  }
});
