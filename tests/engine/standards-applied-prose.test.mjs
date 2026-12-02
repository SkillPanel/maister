import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { STANDARD_NOTES } from '../../plugins/maister/skills/workflow-engine/scripts/lib/interface-shapes.mjs';
import { readApplied } from '../../plugins/maister/skills/workflow-engine/scripts/lib/standards-applied.mjs';
import { ROOT, scratchTree } from '../helpers.mjs';

// The prose that asks for the Standards Applied table, held to the reader that
// records it: the implementer's own example reads as the record, the shape is
// described in one section, and every other file points there.

const API = '.maister/docs/standards/backend/api.md';
const NAMING = '.maister/docs/standards/global/naming.md';
const FILES = {
  [API]: '## API\n\n### Paginate list endpoints\n\nCap the page size.\n',
  [NAMING]: '## Naming\n\n### Name a file for what it holds\n\nNo process ids.\n',
};

const read = (root, report) => readApplied({ report, root, name: 'group-reports/group-1.md', subject: 'Group 1' });

const plugin = file => fs.readFileSync(path.join(ROOT, 'plugins/maister', file), 'utf8').replace(/\r\n?/g, '\n');

test('the implementer\'s own example of the table reads as the record, and the shape is described in one place', t => {
  const agent = plugin('agents/task-group-implementer.md');
  const example = agent.slice(agent.indexOf('### Standards Applied'), agent.indexOf('### Visual Compliance'));
  assert.match(example, /^\| File \| Rule \| Source \| How it was applied \|$/m);
  const result = read(scratchTree(t, FILES), example);
  assert.deepEqual(result.applied, [{ file: API, rule: 'Paginate list endpoints' }, { file: NAMING, rule: null }]);
  assert.deepEqual(result.notes, []);
  assert.match(example, /shaped a change this group made/, 'applied is a standard that shaped a change, not one that was read');

  const home = '`references/node-summaries.md` § *The standards a step applied*';
  const summaries = plugin('skills/workflow-engine/references/node-summaries.md');
  const section = summaries.slice(summaries.indexOf('## The standards a step applied'), summaries.indexOf('## In the reader\'s words'));
  for (const said of ['relative to the root of the\nrepository the run runs in', '`task_groups`', '`standards_from`', '`standards_kept`', 'At most 64 rows', '*not recorded*']) {
    assert.ok(section.includes(said), `the section says ${JSON.stringify(said)}`);
  }
  assert.ok(agent.includes('`<plugin root>/skills/workflow-engine/references/node-summaries.md` § *The standards a step applied*'));
  for (const file of ['skills/workflow-engine/references/verbs.md', 'skills/workflow-engine/references/writing-state.md', 'skills/docs-manager/references/standard-candidates.md']) {
    assert.ok(plugin(file).includes(home), `${file} points at the section`);
  }
  const verbs = plugin('skills/workflow-engine/references/verbs.md');
  for (const code of Object.keys(STANDARD_NOTES)) assert.ok(verbs.includes(`| \`${code}\` |`), `verbs.md lists the warning ${code}`);
  const runner = plugin('agents/implementation-runner.md');
  assert.match(runner, /you copy no list anywhere/, 'whoever runs the loop transcribes nothing');
});
