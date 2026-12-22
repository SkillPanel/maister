import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, scratchTree, verb } from '../helpers.mjs';
import { ID, SHAPE_KINDS, readPlanGroups, readSpecification, shapeOf } from '../../plugins/maister/skills/workflow-engine/scripts/lib/page-shape.mjs';
import { readMarkdown } from '../../plugins/maister/skills/workflow-engine/scripts/lib/markdown.mjs';

// The shape check reports how a document departs from its kind's fixed shape.
// It is pure and never changes a document. The specification, the feature
// specification, the design decisions and the implementation plan have rules;
// every other kind departs from nothing, and so does a plan with no group.

const SPECS = path.join(FIXTURES, 'pages/specification');
const read = name => fs.readFileSync(path.join(SPECS, name), 'utf8');
const check = (kind, name) => shapeOf(kind, readMarkdown(read(name)));
const lineOf = (document, { heading, expected }) => `shape-departure: ${document} § ${heading} — expected ${expected}`;

const GOAL = 'a second-level heading named "Goal" with a paragraph under it';
const STORY = 'a heading of the form "user-story-<id> (confirmed)" or "user-story-<id> (drafted, not confirmed)"';
const TABLE = 'one table with the columns Id, Requirement, Serves, Settled in';

test('a kind with no rule departs from nothing, and the blocks the check reads are left as they were', () => {
  for (const kind of ['implementation-plan', 'document']) {
    for (const name of ['spec-departing.md', 'feature-spec-departing.md']) {
      const blocks = readMarkdown(read(name));
      const before = JSON.stringify(blocks);
      assert.deepEqual(shapeOf(kind, blocks), [], kind);
      assert.equal(JSON.stringify(blocks), before, `${kind}: the blocks are unchanged`);
    }
  }
  assert.ok(SHAPE_KINDS.includes('spec') && SHAPE_KINDS.includes('feature-spec'));
});

test('a specification in the fixed shape departs from nothing, and so does a feature specification', () => {
  assert.deepEqual(check('spec', 'spec.md'), []);
  assert.deepEqual(check('feature-spec', 'feature-spec.md'), []);
  const before = JSON.stringify(readMarkdown(read('spec.md')));
  const blocks = readMarkdown(read('spec.md'));
  shapeOf('spec', blocks);
  assert.equal(JSON.stringify(blocks), before);
});

test('each rule of the specification prints its heading and the words after "expected", exactly', () => {
  assert.deepEqual(check('spec', 'spec-departing.md'), [
    { heading: 'Goal', expected: GOAL },
    { heading: 'The first story', expected: STORY },
    { heading: 'The first story', expected: 'a list item labelled "Action"' },
    { heading: 'user-story-second (maybe)', expected: STORY },
    { heading: 'Core Requirements', expected: TABLE },
    { heading: 'Out of Scope', expected: 'a list' },
  ]);
  assert.deepEqual(check('spec', 'spec-bad-cells.md'), [
    { heading: 'Core Requirements', expected: 'row 1 to serve story ids of this document or "all"' },
    { heading: 'Core Requirements', expected: 'row 1 to name headings of this document under "Settled in"' },
    { heading: 'Core Requirements', expected: 'row 2 to name headings of this document under "Settled in"' },
  ]);
  const missing = shapeOf('spec', readMarkdown('# Title\n\nNo sections at all.\n'));
  assert.deepEqual(missing, [
    { heading: 'Goal', expected: GOAL },
    { heading: 'Core Requirements', expected: TABLE },
    { heading: 'Out of Scope', expected: 'a list' },
  ]);
});

test('a specification with no "User Stories" heading departs from nothing for its stories or its Serves cells', () => {
  assert.deepEqual(check('spec', 'spec-no-stories.md'), []);
});

test('each rule of the feature specification prints its heading and the words after "expected", exactly', () => {
  assert.deepEqual(check('feature-spec', 'feature-spec-departing.md'), [
    { heading: '1. A screen with no label', expected: 'the section to open with a line labelled "Serves" listing story ids' },
    { heading: '2. A screen with a bad label', expected: 'the section to open with a line labelled "Serves" listing story ids' },
    { heading: 'Out of scope', expected: 'a list' },
  ]);
  const none = shapeOf('feature-spec', readMarkdown('# T\n\n## Goal\n\nA paragraph.\n\n## Out of scope\n\n- One.\n'));
  assert.deepEqual(none, [{ heading: 'Screens and steps', expected: 'one numbered second-level heading per screen or step, as "1. <title>"' }]);
});

test('heading names are matched without regard to case, and ids may carry letters and dotted parts', () => {
  const text = '# T\n\n## GOAL\n\nA paragraph.\n\n## user STORIES\n\n### user-story-a-b-1 (Confirmed by you)\n\n- **action**: x\n\n## core requirements\n\n| ID | requirement | SERVES | settled IN |\n|---|---|---|---|\n| AB10.2.1 | Text. | all | goal |\n\n## OUT OF SCOPE\n\n- Nothing.\n';
  assert.deepEqual(shapeOf('spec', readMarkdown(text)), []);
});

test('draw-pages prints one shape-departure line per departure, the document is not changed, and a conforming one prints none', t => {
  const root = scratchTree(t, { '.maister/.keep': '', 'docs/spec.md': read('spec-departing.md'), 'docs/ok/spec.md': read('spec.md'), 'docs/feature-spec.md': read('feature-spec-departing.md') });
  const file = path.join(root, 'docs/spec.md');
  const bytes = fs.readFileSync(file);
  const result = verb(['draw-pages', `--file=${file}`]);
  assert.equal(result.code, 0, result.stderr);
  const printed = result.stdout.split('\n').filter(line => line.startsWith('shape-departure: '));
  assert.deepEqual(printed, check('spec', 'spec-departing.md').map(departure => lineOf(file, departure)));
  assert.deepEqual(fs.readFileSync(file), bytes, 'the document is unchanged');

  const feature = path.join(root, 'docs/feature-spec.md');
  const fed = verb(['draw-pages', `--file=${feature}`]);
  assert.equal(fed.code, 0, fed.stderr);
  assert.equal(fed.stdout.split('\n').filter(line => line.startsWith('shape-departure: ')).length, 3);

  const ok = verb(['draw-pages', `--file=${path.join(root, 'docs/ok/spec.md')}`]);
  assert.equal(ok.code, 0, ok.stderr);
  assert.doesNotMatch(ok.stdout, /^shape-departure: /m);
});

test('the design decisions have one rule: a second-level heading named "The chosen direction", matched without regard to case, printed by draw-pages with its line', t => {
  const DIRECTION = 'a second-level heading named "The chosen direction"';
  const design = name => fs.readFileSync(path.join(FIXTURES, 'pages/design', name), 'utf8');
  assert.deepEqual(shapeOf('design-decisions', readMarkdown(design('design-decisions.md'))), []);
  assert.deepEqual(shapeOf('design-decisions', readMarkdown(design('design-decisions-departing.md'))), [{ heading: 'The chosen direction', expected: DIRECTION }]);
  assert.deepEqual(shapeOf('design-decisions', readMarkdown('# T\n\n## the CHOSEN direction\n\nText.\n')), []);
  assert.equal(shapeOf('design-decisions', readMarkdown('# T\n\n### The chosen direction\n\nA third-level heading is not it.\n')).length, 1);

  const root = scratchTree(t, { '.maister/.keep': '', 'docs/design-decisions.md': design('design-decisions-departing.md'), 'docs/ok/design-decisions.md': design('design-decisions.md') });
  const file = path.join(root, 'docs/design-decisions.md');
  const bytes = fs.readFileSync(file);
  const result = verb(['draw-pages', `--file=${file}`]);
  assert.equal(result.code, 0, result.stderr);
  assert.ok(result.stdout.split('\n').includes(lineOf(file, { heading: 'The chosen direction', expected: DIRECTION })));
  assert.deepEqual(fs.readFileSync(file), bytes, 'the document is unchanged');
  const ok = verb(['draw-pages', `--file=${path.join(root, 'docs/ok/design-decisions.md')}`]);
  assert.doesNotMatch(ok.stdout, /^shape-departure: /m);
});

test('each rule of the implementation plan prints "Task Group <id>" and the words after "expected"; a plan in the fixed shape departs from nothing', t => {
  const plan = name => fs.readFileSync(path.join(FIXTURES, 'pages/plan', name), 'utf8');
  const DEPS = '"Dependencies" as group ids separated by commas, or "None"';
  const FILES = '"Files to Modify" as paths separated by commas, or "None"';
  const TIER = '"Tier" to open with light, standard or deep';
  const SERVES = '"Serves" as requirement ids separated by commas, or "None"';
  const CRITERIA = '"Acceptance Criteria" followed by a list';
  assert.deepEqual(shapeOf('implementation-plan', readMarkdown(plan('implementation-plan.md'))), []);
  assert.deepEqual(shapeOf('implementation-plan', readMarkdown(plan('plan-with-cases.md'))), [], 'a plan that names its cases, or says "No tests", departs from nothing');
  const blocks = readMarkdown(plan('plan-departing.md'));
  const before = JSON.stringify(blocks);
  const departures = shapeOf('implementation-plan', blocks);
  assert.equal(JSON.stringify(blocks), before, 'the blocks are unchanged');
  assert.deepEqual(departures, [
    ...[DEPS, FILES, TIER, SERVES, CRITERIA].map(expected => ({ heading: 'Task Group 2', expected })),
    ...[DEPS, FILES, TIER, SERVES, CRITERIA].map(expected => ({ heading: 'Task Group 3', expected })),
  ]);
  assert.deepEqual(shapeOf('implementation-plan', readMarkdown(plan('plan-all-previous.md'))), [{ heading: 'Task Group 3', expected: DEPS }], 'the last group writes ids where it wrote "All previous groups"');

  const root = scratchTree(t, { '.maister/.keep': '', 'docs/implementation-plan.md': plan('plan-departing.md') });
  const file = path.join(root, 'docs/implementation-plan.md');
  const bytes = fs.readFileSync(file);
  const result = verb(['draw-pages', `--file=${file}`]);
  assert.equal(result.code, 0, result.stderr);
  assert.ok(result.stdout.split('\n').includes(lineOf(file, { heading: 'Task Group 3', expected: TIER })));
  assert.equal(result.stdout.split('\n').filter(line => line.startsWith('shape-departure: ')).length, 10);
  assert.deepEqual(fs.readFileSync(file), bytes, 'the document is unchanged');
});

test('a requirement id may put one hyphen between its letters and its number, and every form accepted before still is', () => {
  for (const id of ['7', 'R10.1', 'AB10.2.1', 'FR1', 'FR-1', 'NFR-2.1', 'r-3']) assert.ok(ID.test(id), `${id} is an id`);
  for (const id of ['-1', 'FR--1', 'ABCD-1', 'ABCD1', 'FR-', 'FR-1-2', 'FR-1.', 'FR 1', '1-2', '']) assert.ok(!ID.test(id), `${id} is not an id`);

  const spec = read('spec.md').replace('| 2 |', '| FR-2 |').replace('### Requirement 2', '### Requirement FR-2').replace('| R3.1 |', '| NFR-3.1 |');
  assert.deepEqual(shapeOf('spec', readMarkdown(spec)), [], 'a specification with hyphenated ids departs from nothing');
  const requirements = readSpecification('spec', readMarkdown(spec)).requirements;
  assert.deepEqual(requirements.rows.map(row => row.id), ['1', 'FR-2', 'NFR-3.1']);
  assert.deepEqual(requirements.sections.map(section => section.id), ['FR-2'], 'the Requirement FR-2 section is read as its row\'s');

  const SERVES = '"Serves" as requirement ids separated by commas, or "None"';
  const plan = fs.readFileSync(path.join(FIXTURES, 'pages/plan/implementation-plan.md'), 'utf8');
  const serving = list => shapeOf('implementation-plan', readMarkdown(plan.replace('**Serves:** 9, 10', `**Serves:** ${list}`)));
  assert.deepEqual(serving('FR-9, NFR-10.1'), [], 'a plan serving hyphenated ids departs from nothing');
  for (const list of ['-9', 'FR--9', 'ABCD-9', 'FR-9, FR-']) {
    assert.deepEqual(serving(list).map(each => each.expected), [SERVES], `${list} is refused`);
  }
});

test('an id may carry several letter groups, each followed by a hyphen; a doubled, empty or leading hyphen is refused', () => {
  for (const id of ['R-MED-1', 'R-MED-2.1', 'NFR-UI-3']) assert.ok(ID.test(id), `${id} is an id`);
  for (const id of ['R-MED--1', 'R--MED-1', 'R-MED-', '-R-MED-1']) assert.ok(!ID.test(id), `${id} is not an id`);
  for (const id of ['FR1', 'FR-1', '3', 'R2.1']) assert.ok(ID.test(id), `${id} stays an id`);
  for (const id of ['ABCD-1', 'FR-1-2']) assert.ok(!ID.test(id), `${id} stays refused`);
});

test('the plain lists under a group\'s own first step are its cases, whatever the group is called; the lines under any other step are notes', () => {
  const listed = list => list.items.map(item => item.blocks[0].text);
  const groupOf = (id, steps) => readPlanGroups(readMarkdown(`### Task Group ${id}: One\n\n${steps}`)).groups[0];
  const casesOf = group => Object.fromEntries(group.steps.map(step => [step.label, step.cases.flatMap(listed)]));
  for (const id of ['1', '12', '2b', 'M', 'M.1', '2b.1', 'api-2']) {
    const nested = groupOf(id, `- [ ] ${id}.0 Complete it\n  - [ ] ${id}.1 Tests\n    - a case\n    - another\n  - [ ] ${id}.2 Build it\n    - a detail\n`);
    assert.deepEqual(casesOf(nested), { [`${id}.1`]: ['a case', 'another'], [`${id}.2`]: [] }, `${id}, under ${id}.0`);
    assert.ok(JSON.stringify(nested.notes).includes('a detail') && !JSON.stringify(nested.notes).includes('a case'), id);
    const flat = groupOf(id, `- [ ] ${id}.1 Tests\n  - a case\n- [ ] ${id}.2 Build it\n  - a detail\n`);
    assert.deepEqual(casesOf(flat), { [`${id}.1`]: ['a case'], [`${id}.2`]: [] }, `${id}, with no ${id}.0`);
  }
  // The label is read against its own group: `M.1` is the first step of `M`, and none of `M.1`.
  const other = groupOf('M.1', '- [ ] M.1 Prepare\n  - a detail\n- [ ] M.1.1 Tests\n  - a case\n');
  assert.deepEqual(casesOf(other), { 'M.1': [], 'M.1.1': ['a case'] });
  assert.ok(JSON.stringify(other.notes).includes('a detail'));
  // A whole number is compared by value, as everywhere else in a plan.
  assert.deepEqual(casesOf(groupOf('03', '- [ ] 3.1 Tests\n  - a case\n')), { 3.1: ['a case'] });
  // Steps under the first step stay steps, their own lines stay notes, and the cases beside them stay cases.
  const deeper = groupOf('1', '- [ ] 1.1 Tests\n  - a case\n\n  1. a numbered case\n\n  Said in words.\n\n  - [ ] 1.1.1 The first half\n    - a detail\n');
  assert.deepEqual(casesOf(deeper), { 1.1: ['a case', 'a numbered case'], '1.1.1': [] });
  assert.ok(JSON.stringify(deeper.notes).includes('Said in words.') && JSON.stringify(deeper.notes).includes('a detail'));
});
