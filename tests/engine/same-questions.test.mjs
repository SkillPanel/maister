import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ENGINE_DIR } from '../helpers.mjs';
import { inNodeQuestions } from '../../plugins/maister/skills/workflow-engine/scripts/lib/question-triage.mjs';
import { BUILT_INS, DRIVERS, SNAPSHOT, TEXT_SNAPSHOT, WORKFLOWS_DIR, proseOf, writeSnapshots } from '../same-questions.mjs';

/** The in-node question ids each node-prose file names, counted by hand. */
const IN_NODE_COUNTS = {
  development: 11,
  migration: 5,
  performance: 7,
  'product-design': 4,
  research: 5,
  'mockup-studio': 0,
  'second-check': 0,
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('the in-node question parser finds every id each node-prose file names', () => {
  for (const [name, count] of Object.entries(IN_NODE_COUNTS)) {
    const found = inNodeQuestions(proseOf(name));
    assert.equal(found.length, count, `${name}.md: ${found.map(each => `${each.node}/${each.id}`).join(', ')}`);
    for (const { node } of found) assert.ok(node, `${name}.md: a question id outside any node section`);
  }
});

test('the product-design sketches and screens nodes name no in-node question: a turn asks nothing, the next step and the gates do', () => {
  const prose = proseOf('product-design');
  for (const node of ['sketches', 'screens']) {
    assert.ok(prose.includes(`## \`${node}\``), `the ${node} section is where the snapshot expects it`);
    assert.deepEqual(inNodeQuestions(prose).filter(each => each.node === node), []);
  }
  assert.ok(!prose.includes('mockup-refinement'), 'the retired in-node loop is named nowhere');
});

if (process.env.SNAPSHOT_QUESTIONS === '1') test('both snapshots are written afresh', t => writeSnapshots(t));

test('every built-in has a file asking its questions, and both snapshots pin it under every driver', () => {
  const names = Object.keys(BUILT_INS).sort();
  const shipped = fs.readdirSync(WORKFLOWS_DIR).filter(file => file.endsWith('.yml')).map(file => file.slice(0, -4)).sort();
  assert.deepEqual(names, shipped, 'every shipped definition is a built-in the projection knows');
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const files = fs.readdirSync(dir).filter(file => /^same-questions-.+\.test\.mjs$/.test(file)).sort();
  assert.deepEqual(files, names.map(name => `same-questions-${name}.test.mjs`).sort());
  for (const name of names) {
    const text = fs.readFileSync(path.join(dir, `same-questions-${name}.test.mjs`), 'utf8');
    assert.match(text, new RegExp(`^asksTheSameQuestions\\('${name}'\\);\\r?$`, 'm'), `${name}'s file asks its questions`);
  }
  const drivers = Object.keys(DRIVERS).sort();
  const asked = JSON.parse(fs.readFileSync(SNAPSHOT, 'utf8'));
  assert.deepEqual(Object.keys(asked).sort(), names);
  for (const name of names) assert.deepEqual(Object.keys(asked[name].drivers).sort(), drivers, name);
  const texts = JSON.parse(fs.readFileSync(TEXT_SNAPSHOT, 'utf8'));
  assert.deepEqual(Object.keys(texts).sort(), names.flatMap(name => drivers.map(driver => `${name}/${driver}`)).sort());
});

// ---------------------------------------------------------------------------
// The prose the classing write adds, read from the shipped files
// ---------------------------------------------------------------------------

/** The engine's SKILL.md, or one of its references, in LF: a Windows checkout gives markdown CRLF. */
function skillText(file = 'SKILL.md') {
  return fs.readFileSync(path.join(ENGINE_DIR, file), 'utf8').replace(/\r\n?/g, '\n');
}

/** The text of the section headed exactly `heading`, up to the next heading of its level or above. */
function sectionOf(text, heading) {
  const lines = text.split('\n');
  const start = lines.findIndex(line => line === heading);
  assert.ok(start >= 0, `no section headed ${heading}`);
  const level = heading.match(/^#+/)[0].length;
  const end = lines.findIndex((line, at) => at > start && /^#+ /.test(line) && line.match(/^#+/)[0].length <= level);
  return lines.slice(start, end === -1 ? undefined : end).join('\n');
}

/** The paragraphs of `text` that mention `needle`. */
function paragraphsNaming(text, needle) {
  return text.split(/\n\s*\n/).filter(paragraph => paragraph.includes(needle));
}

/** The publish paragraph every closing node carries under a dispatch driver. */
const PUBLISH = '**Under a dispatch driver, publish the close-out through the outbox close-out';

/** What the close-out order rule names. */
const HELD_BRIEF = '`gate-brief --node=held-approval`';

test('every closing node, and the engine\'s dispatched ending, asks held-approval before the close-out publish', () => {
  for (const name of Object.keys(BUILT_INS)) {
    const text = proseOf(name);
    const publish = text.indexOf(PUBLISH);
    assert.ok(publish >= 0, `${name}.md: no close-out publish paragraph`);
    const sectionStart = text.lastIndexOf('\n## `', publish);
    const section = text.slice(sectionStart, text.indexOf('\n## ', publish) === -1 ? undefined : text.indexOf('\n## ', publish));
    const rule = section.indexOf(HELD_BRIEF);
    assert.ok(rule >= 0, `${name}.md: the closing node's section never names ${HELD_BRIEF}`);
    assert.ok(sectionStart + rule < publish, `${name}.md: ${HELD_BRIEF} comes after the close-out publish`);
  }
  const ending = sectionOf(skillText('references/gates.md'), '## Ending a dispatched run');
  assert.ok(ending.includes(HELD_BRIEF), `gates.md § Ending a dispatched run never names ${HELD_BRIEF}`);
  assert.ok(ending.includes('`task.status: completed`'), 'the fallback\'s closing patch records task.status completed');
  assert.ok(ending.includes('nothing is held for approval: publish as usual'), 'gates.md § Ending a dispatched run names the nothing-held line');
  assert.ok(!skillText().includes('### Ending a dispatched run'), 'SKILL.md keeps no stub of its own: the brief\'s close-out line points at gates.md');
});

test('a dispatched run is recorded finished before its close-out, and the commit between the two never ends the turn', () => {
  const flat = text => text.replace(/\s+/g, ' ');
  for (const name of Object.keys(BUILT_INS)) {
    const paragraph = paragraphsNaming(proseOf(name), PUBLISH).map(flat);
    assert.equal(paragraph.length, 1, `${name}.md: one publish paragraph`);
    assert.ok(paragraph[0].includes('verb once the closing patch has recorded the run finished**'), `${name}.md: the close-out follows the closing patch`);
    assert.ok(paragraph[0].includes('A commit the task or the seed asks for goes between the closing patch and the close-out and never ends the turn: '
      + "the close-out and `run-complete` follow in the same turn, even when the commit's hooks or tests take a while."), `${name}.md: the commit does not end the turn`);
  }
  const ending = flat(sectionOf(skillText('references/gates.md'), '## Ending a dispatched run'));
  const order = ['1. the closing patch', '2. the commit', '3. the close-out', '4. `run-complete`'].map(step => ending.indexOf(step));
  assert.ok(order[0] >= 0 && order.every((at, i) => i === 0 || at > order[i - 1]), `the fixed order reads ${order}`);
  assert.ok(ending.includes("**The commit never ends the turn**: the close-out and `run-complete` come in the same turn as the commit, even when the commit's hooks or tests take a while."));
  assert.ok(ending.indexOf('write the closing patch recording `task.status: completed`') < ending.indexOf('then publish the close-out graded `failed`'), 'the refused request path keeps the order');
  assert.ok(skillText().includes('No commit is made or offered before the closing patch.'));
});

test('a driver\'s rule on committing the run\'s files wins: stated once, and pointed at wherever the commit is named', () => {
  const flat = text => text.replace(/\s+/g, ' ');
  const RULE = "**The driver's rule on committing the run's files wins**: when its brief says not to commit the state file, or the task folder, leave it out of every commit; whatever is committed must read finished.";
  const POINTER = /driver's rule on committing the run's files wins \(`references\/gates\.md` § \*Ending a dispatched run\*\)/g;
  assert.ok(flat(sectionOf(skillText('references/gates.md'), '## Ending a dispatched run')).includes(RULE), 'gates.md states the rule');
  const others = { 'writing-state.md': skillText('references/writing-state.md') };
  for (const name of Object.keys(BUILT_INS)) others[`${name}.md`] = proseOf(name);
  for (const [file, text] of Object.entries(others)) {
    assert.ok(!flat(text).includes('when its brief says not to commit'), `${file} restates the rule`);
    assert.equal((flat(text).match(POINTER) ?? []).length, file === 'development.md' ? 2 : 1, `${file} points at the rule`);
  }
  for (const name of Object.keys(BUILT_INS)) {
    assert.match(flat(paragraphsNaming(proseOf(name), PUBLISH)[0]), new RegExp(POINTER.source), `${name}.md: in its publish paragraph`);
  }
  // The engine skill is close to its print budget, so it carries a short clause and cites the section once, higher up.
  assert.ok(skillText().includes("No commit is made or offered before the closing patch. A driver may bar run files from it."));
  assert.ok(flat(skillText()).includes('(`references/gates.md` § *Ending a dispatched run*)'));
  // The warning about an early commit asks for a new one, which the rule may forbid.
  assert.ok(flat(others['writing-state.md']).includes("no driver's rule forbids committing that file (`references/gates.md` § *Ending a dispatched run*)"));
});

test('the close-out order rule adds no question-set marker, the parser counts stay, and the classing rule is stated once', () => {
  for (const [name, count] of Object.entries(IN_NODE_COUNTS)) {
    const text = proseOf(name);
    const publish = text.indexOf(PUBLISH);
    assert.ok(publish >= 0, `${name}.md: no close-out publish paragraph`);
    const sectionStart = text.lastIndexOf('\n## `', publish);
    const sectionEnd = text.indexOf('\n## ', publish);
    const closing = text.slice(sectionStart, sectionEnd === -1 ? undefined : sectionEnd);
    const held = paragraphsNaming(closing, 'held-approval');
    assert.ok(held.length >= 1, `${name}.md: the closing node's close-out order rule is missing`);
    for (const paragraph of held) {
      assert.ok(!/\*\*(With|Without) question sets\*\*/.test(paragraph), `${name}.md: a question-set marker in ${paragraph.slice(0, 80)}…`);
    }
    assert.equal(inNodeQuestions(text).length, count, `${name}.md: the parser count moved`);
  }
  const conventions = sectionOf(skillText('references/node-conventions.md'), '# Node conventions');
  const classing = conventions.split('\n').filter(line => line.includes('`ask:`'));
  assert.equal(classing.length, 1, 'references/node-conventions.md states the `ask:` classing rule once');
  assert.match(classing[0], /^\| asks \|/, 'the classing rule is the asks row');
  assert.ok(classing[0].includes('`classes_questions`'), 'the asks row names the fact that turns classing on');
});

test('every new refusal and warning has its row in the engine reference that holds its section', () => {
  const rows = {
    'gate-brief-nothing-to-ask': ['references/gates.md', '## Before every gate — the gate brief'],
    'gate-brief-nothing-held': ['references/gates.md', '## Before every gate — the gate brief'],
    'run-held-unapproved': ['references/writing-state.md', '## When run-complete refuses'],
    'commit-message-attribution': ['references/writing-state.md', '## When run-complete refuses'],
    'held-gate-skipped': ['references/writing-state.md', '# Writing state'],
    'autonomy-ceiling-parent-unread': ['references/writing-state.md', '# Writing state'],
  };
  for (const [code, [file, heading]] of Object.entries(rows)) {
    const section = sectionOf(skillText(file), heading);
    const row = section.split('\n').find(line => /^\s*(?:- |\| )/.test(line) && line.includes(`\`${code}`));
    assert.ok(row, `${file} ${heading} has no row for ${code}`);
  }
  const triage = sectionOf(skillText('references/in-node-questions.md'), '# In-node questions');
  assert.ok(triage.includes('## When the policy classes a question'), 'the classing subsection closes the in-node questions reference');
});
