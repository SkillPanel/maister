import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, ROOT } from '../helpers.mjs';

// The planning step's count of task groups has a name of its own,
// `task_group_count`. `task_groups` is the list the state writer keeps on the
// step that runs the plan and drops from any patch, so no guide, agent or
// skill tells a step to send it; the one place that describes the list says
// what a number under that name is.

const PLUGIN = path.join(ROOT, 'plugins/maister');
const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n');
const flat = text => text.replace(/\s+/g, ' ');

function named(dir, keep) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return named(full, keep);
    return keep(entry.name) ? [full] : [];
  });
}

test('development\'s planning step sends the count as task_group_count', () => {
  const guide = read(path.join(ENGINE_DIR, 'workflows/development.md'));
  const at = guide.indexOf('\n## `planning`\n');
  assert.notEqual(at, -1, 'the planning section is there');
  const planning = flat(guide.slice(at, guide.indexOf('\n## ', at + 1)));
  assert.ok(planning.includes('The entry carries the task-group count as `task_group_count`.'), planning);
});

test('the implementation planner returns the count under the same name', () => {
  const agent = read(path.join(PLUGIN, 'agents/implementation-planner.md'));
  assert.match(agent, /^  task_group_count: \[count\]$/m);
});

test('no workflow guide, agent or skill tells a step to send task_groups', () => {
  const files = [
    ...named(path.join(ENGINE_DIR, 'workflows'), name => name.endsWith('.md')),
    ...named(path.join(PLUGIN, 'agents'), name => name.endsWith('.md')),
    ...named(path.join(PLUGIN, 'skills'), name => name === 'SKILL.md'),
  ];
  assert.ok(files.length > 20, 'the guides, the agents and the skills are read');
  const naming = files.filter(file => /\btask_groups\b/.test(read(file))).map(file => path.relative(ROOT, file));
  assert.deepEqual(naming, []);
});

test('where the list is described, a number under task_groups is the older count and never the record', () => {
  const summaries = flat(read(path.join(ENGINE_DIR, 'references/node-summaries.md')));
  const section = summaries.slice(summaries.indexOf('## The standards a step applied'), summaries.indexOf('## In the reader\'s words'));
  for (const said of [
    'A planning step sends how many task groups its plan holds as `task_group_count`.',
    'a number there is that older count and never this record, so a reader takes a list as the record and a number as the count',
  ]) assert.ok(section.includes(said), `the section says ${JSON.stringify(said)}`);
});
