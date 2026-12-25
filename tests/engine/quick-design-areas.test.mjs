import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { FIXTURES, ROOT, agyRoot, codexRoot, opencodeRoot, run, variantRoot, verb } from '../helpers.mjs';
import { loadAreas } from '../../plugins/maister/skills/workflow-engine/scripts/lib/decision-areas.mjs';
import { CODEX_ASK } from '../../plugins/maister/skills/workflow-engine/scripts/lib/interface-shapes.mjs';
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
  assert.ok(sketches.includes(`Then \`decision-areas.json\`, in the shape \`node <plugin root>/skills/workflow-engine/scripts/workflow.mjs reference --at='${pointer}'\` prints`));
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

// Step 5's option lines. The rich passage and each host's own are read from the
// raw skill text, each flattened, and the shared part is what stands outside
// the markers, which every host's build keeps.
const squash = text => text.replace(/\s+/g, ' ').trim();
const CLICKABLE_LINE = 'Any option can be made clickable: name it with the word clickable.';
const COMMENT_LINE = 'Words that name a screen go to the next drawing as a comment on it.';
const NOT_LISTED_LINE = 'Also offered, not listed: <option titles>; name one to choose it.';

function decisionStep() {
  const text = fs.readFileSync(path.join(PLUGIN, 'skills/quick-design/SKILL.md'), 'utf8').replace(/\r\n?/g, '\n');
  const step = text.slice(text.indexOf('### 5. The decision step'), text.indexOf('### 6. Output'));
  const richOpen = step.indexOf('<!-- rich-picker -->');
  const richClose = step.indexOf('<!-- /rich-picker -->');
  const hosts = Object.fromEntries(['copilot', 'codex', 'agy', 'opencode'].map(host => {
    const passage = step.match(new RegExp(`^<!-- ${host}\\n([\\s\\S]*?)^-->$`, 'm'));
    assert.ok(passage, `step 5 holds a passage for ${host}`);
    return [host, squash(passage[1])];
  }));
  const lastClose = step.lastIndexOf('\n-->\n');
  return {
    rich: squash(step.slice(richOpen + '<!-- rich-picker -->'.length, richClose)),
    hosts,
    plain: hosts.copilot,
    shared: squash(step.slice(0, richOpen) + step.slice(lastClose + '\n-->\n'.length)),
    step,
  };
}

test('both picker passages offer at most three option rows, with "Show me other options" in the last slot and the rest named in the not-listed line', () => {
  const { rich, plain } = decisionStep();
  for (const [host, passage] of [['rich', rich], ['plain', plain]]) {
    assert.match(passage, /at most three option rows/, `${host}: the three-row limit`);
    assert.match(passage, /"Show me other options"/, `${host}: the more row`);
    assert.match(passage, /last (row|oneOf entry|slot)/, `${host}: the more row is last`);
    assert.ok(passage.includes(NOT_LISTED_LINE), `${host}: the not-listed line`);
  }
  // The more row is one of the rows the question holds: three options and the round, four rows at most.
  assert.match(rich, /four rows at most/);
});

test('the hosts that take any number of option rows share one passage, word for word', () => {
  const { hosts } = decisionStep();
  assert.equal(hosts.agy, hosts.copilot);
  assert.equal(hosts.opencode, hosts.copilot);
});

test('both picker passages carry the clickable line and the comment line, with the fixed wording', () => {
  const { rich, plain } = decisionStep();
  for (const [host, passage] of [['rich', rich], ['plain', plain]]) {
    assert.ok(passage.includes(CLICKABLE_LINE), `${host}: the clickable line`);
    assert.ok(passage.includes(COMMENT_LINE), `${host}: the comment line`);
  }
});

test('"Show me other options" runs one more sketch turn for the area and asks the same question set again, rewriting decision.md and decision-areas.json', () => {
  const { shared } = decisionStep();
  const round = shared.slice(shared.indexOf('**"Show me other options"**'), shared.indexOf('**"Show me mockups first"**'));
  assert.ok(round.length > 0, 'the round paragraph sits in step 5, outside the picker markers');
  assert.match(round, /runs one more sketch turn for that area/);
  assert.match(round, /`against` the version the last sketch turn wrote/);
  assert.match(round, /two or three options the earlier ones do not cover/);
  assert.match(round, /rewrites `decision\.md` \(Options considered, with the new options\) and `decision-areas\.json`/);
  assert.match(round, /asks the same question set again/);
  assert.match(round, /No run record is kept/);
});

test('a typed clickable request runs a prototype turn with clickable set to that option, and a typed comment is the next sketch turn\'s note', () => {
  const { shared } = decisionStep();
  const clickable = shared.slice(shared.indexOf('**A typed clickable request.**'), shared.indexOf('**A typed comment.**'));
  assert.ok(clickable.length > 0, 'the clickable paragraph is in step 5');
  assert.match(clickable, /the word clickable with an option's name/);
  assert.match(clickable, /`fidelity: prototype`/);
  assert.match(clickable, /`clickable: <area id>\/<option id>`/);
  assert.match(clickable, /`against` the version that holds the option/);
  assert.match(clickable, /`mockups\/versions\/<version>\/prototype\.html`/);
  assert.match(clickable, /the sketches stay as they are/);

  const comment = shared.slice(shared.indexOf('**A typed comment.**'), shared.indexOf('**"Show me mockups first"**'));
  assert.match(comment, /are the note of the next sketch turn, run for that area as the round above is/);
  assert.match(comment, /carries no decision/);
});

test('the mockup question is asked only when an option changes a screen, and mockups can still be asked for in the person\'s own words', () => {
  const { shared, rich, hosts } = decisionStep();
  // Outside the host markers, so every build keeps the condition.
  assert.match(shared, /one question per decision area, plus one question for the mockups when a screen is affected\./);
  assert.match(shared, /\*\*The mockup question\*\* is asked only when an option of any area changes what a screen shows or how it is laid out\. Otherwise it is left out, and the decision's mockup line still says no and why\./);
  assert.match(shared, /A person who asks for mockups in their own words gets them, as "Show me mockups first" does\./);
  assert.match(flat('skills/quick-design/SKILL.md'), /the line says so: "Mockups: no, no option changes a screen"\./);
  // A typed request for mockups is no decision for the area it was typed at.
  for (const [host, passage] of [['rich', rich], ['codex', hosts.codex]]) assert.match(passage, /unless it asks for mockups, or is a clickable request or a comment/, host);
  // The one passage that splits its calls by count says what the count is without the question.
  assert.match(hosts.codex, /Without the mockup question, up to three areas are one call\./);
  for (const root of [variantRoot(), codexRoot(), agyRoot(), opencodeRoot()]) assert.match(squash(builtStep(root)), /\*\*The mockup question\*\* is asked only when an option of any area changes what a screen shows/, root);
});

/** Step 5 as the build at `root` ships it, its line breaks kept; the Antigravity CLI build may move it to a file of its own. */
function builtStep(root) {
  const dir = path.join(root, 'skills/quick-design');
  const files = fs.readdirSync(dir, { recursive: true }).map(String).filter(name => name.endsWith('.md'));
  const text = files.map(name => fs.readFileSync(path.join(dir, name), 'utf8')).find(each => each.includes('### 5. The decision step'));
  assert.ok(text, `${dir} holds step 5`);
  return text.slice(text.indexOf('### 5. The decision step'), text.indexOf('### 6. Output'));
}

test('each build renders step 5 with its own host\'s passage alone, and keeps the more row and the two lines', () => {
  const { hosts } = decisionStep();
  for (const [host, root] of [['copilot', variantRoot()], ['codex', codexRoot()], ['agy', agyRoot()], ['opencode', opencodeRoot()]]) {
    const raw = builtStep(root);
    const step = squash(raw);
    assert.doesNotMatch(raw, /<!--|^\s*-->\s*$/m, `${host}: every marker is consumed`);
    assert.ok(step.includes(hosts[host]), `${host}: its own passage is kept`);
    assert.ok(hosts[host].includes('"Show me other options"'), `${host}: the more row`);
    for (const line of [NOT_LISTED_LINE, CLICKABLE_LINE, COMMENT_LINE]) assert.equal(step.split(line).length - 1, 1, `${host}: said once: ${line}`);
    assert.doesNotMatch(step, /No option carries a preview/, `${host}: the rich passage is gone`);
  }
});

test('the Codex build asks step 5 within its question tool\'s limits: three options to a question, the more row among them, and three questions to a call', () => {
  // The limits the engine's own Codex calls are built to; the passage spells them out.
  assert.deepEqual([CODEX_ASK.questions, CODEX_ASK.options], [3, 3]);
  const step = squash(builtStep(codexRoot()));
  assert.match(step, /A call takes three questions at most, and a question three options of its own\./);
  assert.match(step, /An area with sketches lists two options, the recommended one first, and "Show me other options" as its last row, three rows at most\./);
  assert.match(step, /An area without sketches lists at most three options, the recommended one first\./);
  assert.ok(step.includes(NOT_LISTED_LINE), 'the rest are named');
  assert.match(step, /Three areas and the mockup question are four questions, so two calls: the three area questions first, then the mockup question alone\./);
  assert.doesNotMatch(step, /at most three option rows|takes all its options|oneOf|one form with one property/, 'no other host\'s form or limits');
});
