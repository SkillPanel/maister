import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { FIXTURES, ROOT, run, verb } from '../helpers.mjs';
import { loadAreas } from '../../plugins/maister/skills/workflow-engine/scripts/lib/decision-areas.mjs';
import { MANIFEST_KEYS, departures } from '../../plugins/maister/skills/mockup-studio/scripts/lib/shapes.mjs';
import { writeMockupInput } from '../mockup-input.mjs';

// A quick design's sketches are grouped by decision area. Quick design has no
// brainstormer, so it writes the decision areas file itself, beside
// `decision.md`, and hands it to its one sketch turn as `areas`. The fixture is
// such a task folder after its output step: `decision.md` whole, and the areas
// file written again from it. The turns here run the real `turn.mjs` as a
// child process on a scratch project, the way the skill runs it.

const QUICK = path.join(FIXTURES, 'decision-areas/quick-design');
const TURN = path.join(ROOT, 'plugins/maister/skills/mockup-studio/scripts/turn.mjs');
const PLUGIN = path.join(ROOT, 'plugins/maister');
const AREAS_FILE = 'decision-areas.json';
const LEFT_OUT = ['depends_on', 'visual', 'screen', 'addressee'];

const flat = relative => fs.readFileSync(path.join(PLUGIN, relative), 'utf8').replace(/\r\n?/g, '\n').replace(/\s+/g, ' ');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const fixtureDoc = () => JSON.parse(fs.readFileSync(path.join(QUICK, AREAS_FILE), 'utf8'));

/** A scratch project holding a quick-design task folder, empty. */
function designTask(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-quick-design-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const task = path.join(root, '.maister', 'tasks', 'design', '2026-01-01-overdue-items');
  fs.mkdirSync(task, { recursive: true });
  return { root, task };
}

const loaded = task => loadAreas({ file: path.join(task, AREAS_FILE), taskDir: task });

test('the areas file a quick design writes holds only what quick design can fill, and is valid and fresh against decision.md', () => {
  const result = loaded(QUICK);
  assert.ok(result.areas, `the quick design's areas file did not load: ${result.warning}`);
  assert.equal(result.source, 'decision.md');
  assert.deepEqual(result.areas.map(area => [area.id, area.alternatives.map(each => each.id)]), [
    ['overdue-marker', ['red-badge', 'tinted-row', 'date-in-red']],
    ['placement', ['own-section', 'in-place']],
  ]);
  for (const area of fixtureDoc().areas) {
    assert.deepEqual(Object.keys(area).sort(), ['alternatives', 'area', 'id', 'question', 'recommendation', 'why'], `${area.id}: the required keys and no other`);
    for (const key of LEFT_OUT) assert.equal(Object.hasOwn(area, key), false, `${area.id} leaves out ${key}`);
  }
});

test('the two passes: the file written before the sketches loads with no recommendation, is stale once decision.md is completed, and loads again when rewritten', t => {
  const { task } = designTask(t);
  const whole = fs.readFileSync(path.join(QUICK, 'decision.md'), 'utf8');
  const cut = whole.indexOf('\n## Decision\n');
  assert.ok(cut > 0, 'the fixture has a Decision section');
  // Before the sketches: Context and Options considered alone, and no recommendation made yet.
  const begun = whole.slice(0, cut + 1);
  fs.writeFileSync(path.join(task, 'decision.md'), begun);
  const first = fixtureDoc();
  first.source.sha256 = sha256(begun);
  for (const area of first.areas) area.recommendation = null;
  fs.writeFileSync(path.join(task, AREAS_FILE), JSON.stringify(first));
  const early = loaded(task);
  assert.ok(early.areas, `the file written before the sketches did not load: ${early.warning}`);
  assert.deepEqual(early.areas.map(area => area.recommendation), [null, null]);

  // The output step completes decision.md: the earlier stamp no longer matches its bytes.
  fs.writeFileSync(path.join(task, 'decision.md'), whole);
  assert.deepEqual(loaded(task), { warning: `decision-areas-stale:${AREAS_FILE}:decision.md` });

  // So the file is written again, whole, from the finished document.
  fs.copyFileSync(path.join(QUICK, AREAS_FILE), path.join(task, AREAS_FILE));
  const late = loaded(task);
  assert.ok(late.areas, `the rewritten file did not load: ${late.warning}`);
  assert.deepEqual(late.areas.map(area => area.recommendation.alternative), ['red-badge', 'own-section']);
});

/**
 * The `areas` a turn handed `file`'s areas sends for `slugs`, by the studio's
 * one matching rule: the longest area id a slug starts with, then the longest
 * alternative id of that area. The skill's step 4 does this from the file; the
 * script only checks the list it is sent.
 */
function areasFor(areas, slugs) {
  const longest = (ids, slug) => ids.filter(id => slug === id || slug.startsWith(`${id}-`)).sort((a, b) => b.length - a.length)[0];
  return areas.map(area => ({
    id: area.id,
    title: area.area,
    options: area.alternatives.map(option => ({
      id: option.id,
      title: option.title,
      screens: slugs.filter(slug => {
        if (longest(areas.map(each => each.id), slug) !== area.id) return false;
        return longest(area.alternatives.map(each => each.id), slug.slice(area.id.length + 1)) === option.id;
      }),
    })),
  }));
}

test('a sketch turn handed the file lists each option\'s screen under its area and option, with no recommended or chosen mark', t => {
  const { root, task } = designTask(t);
  for (const name of ['decision.md', AREAS_FILE]) fs.copyFileSync(path.join(QUICK, name), path.join(task, name));
  const { areas } = loaded(task);
  const turn = (name, args = []) => {
    const result = run(TURN, [name, `--task-path=${task}`, '--subdir=mockups', ...args], undefined, {}, root);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    return JSON.parse(result.stdout);
  };
  // One screen per option, `<area id>-<option id>`, and the existing screen one option also changes, under that slug followed by the screen's.
  const screens = [
    ...areas.flatMap(area => area.alternatives.map(option => ({ slug: `${area.id}-${option.id}`, title: option.title }))),
    { slug: 'overdue-marker-red-badge-todo-detail', title: 'Red badge on the todo detail' },
  ].map(each => ({ ...each, html: `<main>${each.title}</main>` }));
  const begun = turn('begin');
  writeMockupInput(begun.version_dir, {
    note: 'One sketch per option.', against: begun.against,
    scope: screens.map(each => each.slug), areas: areasFor(areas, screens.map(each => each.slug)), screens,
  });
  const finished = turn('finish', [`--version=${begun.version}`]);
  assert.equal(finished.gallery, 'mockups/versions/v001/index.html');

  const manifest = JSON.parse(fs.readFileSync(path.join(task, 'mockups/versions/v001/manifest.json'), 'utf8'));
  assert.deepEqual(departures(manifest, { type: 'object', keys: MANIFEST_KEYS }, 'manifest'), []);
  assert.deepEqual(manifest.areas, [
    { id: 'overdue-marker', title: 'Overdue marker', options: [
      { id: 'red-badge', title: 'Red badge', screens: ['overdue-marker-red-badge', 'overdue-marker-red-badge-todo-detail'] },
      { id: 'tinted-row', title: 'Tinted row', screens: ['overdue-marker-tinted-row'] },
      { id: 'date-in-red', title: 'Date in red', screens: ['overdue-marker-date-in-red'] },
    ] },
    { id: 'placement', title: 'Placement', options: [
      { id: 'own-section', title: 'Own section', screens: ['placement-own-section'] },
      { id: 'in-place', title: 'In place', screens: ['placement-in-place'] },
    ] },
  ]);
  // The file recommends an option of each area; the manifest says nothing of it, as after a product-design sketch turn.
  assert.doesNotMatch(JSON.stringify(manifest), /recommend|chosen/i);
  // The file is the caller's: the turn left it as it was.
  assert.equal(fs.readFileSync(path.join(task, AREAS_FILE), 'utf8'), fs.readFileSync(path.join(QUICK, AREAS_FILE), 'utf8'));
});

test('the skill says what the file holds, when it is written and written again, how it reaches the turn and how a screen is tied to its option', () => {
  const skill = flat('skills/quick-design/SKILL.md');
  const sketches = skill.slice(skill.indexOf('### 3. Options'), skill.indexOf('### 4. Recommendation'));
  assert.match(sketches, /`areas` the decision areas file below as an absolute path/);
  assert.match(sketches, /its slug `<area id>-<option id>`, the two ids as the decision areas file gives them, so the gallery lists it under its area and option/);
  assert.match(sketches, /two files are written in the task directory before the turn\. First `decision\.md` as far as it can be written: its \*\*Context\*\* and \*\*Options considered\*\*/);
  const pointer = 'skills/workflow-engine/references/decision-areas.md § The shape';
  assert.ok(sketches.includes(`Then \`decision-areas.json\`, in the shape \`node <plugin root>/skills/workflow-engine/scripts/workflow.mjs reference --at="${pointer}"\` prints`));
  assert.match(sketches, /\*\*`recommendation`\*\* is step 4's, and `null` while step 4 has not made it/);
  assert.match(sketches, /\*\*Left out:\*\* `depends_on`, `visual`, `screen` and `addressee`/);
  assert.match(sketches, /Nothing in the file says which option was chosen: `decision\.md` does/);

  // The pointer prints the shape, its key table included.
  const printed = verb(['reference', `--at=${pointer}`]);
  assert.equal(printed.code, 0, printed.stderr);
  assert.match(printed.stdout, /\| `source\.sha256` \|/);

  // One way to hash the markdown: the brainstormer's command, word for word.
  const brainstormer = fs.readFileSync(path.join(PLUGIN, 'agents/solution-brainstormer.md'), 'utf8');
  const command = brainstormer.match(/`(node -e "[^`]+digest\('hex'\)\)") <markdown path>`/);
  assert.ok(command, 'the brainstormer names its hash command');
  assert.ok(sketches.includes(`\`${command[1]} <path of decision.md>\``), 'quick design hashes decision.md the same way');

  assert.match(skill, /\*\*"Show me mockups first"\*\* makes the sketches as in step 3, its two files first/);
  const output = skill.slice(skill.indexOf('### 6. Output'));
  assert.match(output, /\*\*When the sketches began `decision\.md`\*\*, this step writes it whole, with the same areas and options, and then writes `decision-areas\.json` again, whole, from the finished document: each area's `recommendation` filled and `source` stamped again/);
  assert.match(output, /"Skip the mockups" changes none of this: the file stays with the sketches\. A decision made without sketches has no areas file\./);
});

test('development reads a chosen option\'s slug from the areas file\'s ids when the decision gives no link, and keeps the older naming for a task without the file', () => {
  const guide = flat('skills/workflow-engine/workflows/development.md');
  assert.match(guide, /Otherwise, in a task that holds `decision-areas\.json`, it is `<area id>-<option id>`, the two ids as that file gives them; in a task without the file it is the option's name in kebab case, with the area added when two areas share an option name\./);
  // The fixture's decision links its chosen screens by those slugs.
  const decision = fs.readFileSync(path.join(QUICK, 'decision.md'), 'utf8');
  for (const slug of ['overdue-marker-red-badge', 'placement-own-section']) assert.ok(decision.includes(`(mockups/${slug}.html)`), slug);
});

test('each sketched option names its sketch by path, last and never cut, and the gallery goes once in the question text', () => {
  const skill = flat('skills/quick-design/SKILL.md');
  const step = skill.slice(skill.indexOf('### 5. The decision step'), skill.indexOf('### 6. Output'));
  const shared = step.slice(0, step.indexOf('<!-- rich-picker -->'));
  assert.match(shared, /\*\*When sketches were made, each option names its sketch\.\*\* Its description ends with the path of that option's screen from the project root, so the person can open it before choosing/,
    'outside the picker markers: every host\'s build keeps it');
  assert.match(shared, /`\.maister\/tasks\/design\/<YYYY-MM-DD-name>\/mockups\/<slug>\.html` for HTML, or `\.maister\/tasks\/design\/<YYYY-MM-DD-name>\/mockups\/ascii-mockups\.md#<slug>` for ASCII/);
  assert.match(shared, /The path comes last and is never shortened or dropped: within the description's 300 characters, the pro, con and cost before it give way, in whole sentences\./);
  assert.match(shared, /The first area question's text ends with `Sketches side by side: <path>`, once/);
  assert.match(skill, /\*\*"Show me mockups first"\*\* makes the sketches as in step 3, its two files first, and asks the area questions once more, each option naming its sketch as above/);
  assert.doesNotMatch(skill, /Show the sketches with the options\./, 'no message of sketches written ahead of the question');
});
