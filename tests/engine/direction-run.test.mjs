import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

import { ENGINE_DIR, freeze, reach, scratch, variantRoot, verb, walkTo } from '../helpers.mjs';
import { readDefinition } from '../../plugins/maister/skills/workflow-engine/scripts/lib/definition.mjs';

// What no single group's tests hold together: the shipped product design
// definition run from its brainstorm to the mark, the one rule that keeps a
// marking gate out of every list that passes a gate by itself, and the
// Copilot build's rendering of the direction step's picker prose.

const WORKFLOWS = path.join(ENGINE_DIR, 'workflows');
const ALTERNATIVES = 'analysis/alternatives.md';
const AREAS = 'analysis/decision-areas.json';

test('the shipped product design run, from the brainstorm to a mark written as text: the step after the gate prints the mark', t => {
  const run = scratch(t, { type: 'product-design', name: '2026-12-15-direction-run' });
  freeze(run, { definition: path.join(WORKFLOWS, 'product-design.yml'), inputs: { task_description: 'Design a notes app' } });
  const markdown = '# Alternatives\n\nCalm list and bold board.\n';
  fs.mkdirSync(path.join(run.dir, 'analysis'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, ALTERNATIVES), markdown);
  const option = (id, title) => ({ id, title, description: `${title}.`, pros: ['Reads at a glance'], cons: ['Less on screen'], key_pro: 'Reads at a glance', key_con: 'Less on screen' });
  fs.writeFileSync(path.join(run.dir, AREAS), JSON.stringify({
    version: 1,
    source: { path: ALTERNATIVES, sha256: createHash('sha256').update(markdown).digest('hex') },
    areas: [{ id: 'direction', area: 'Direction', question: 'Which whole direction should the screens take?', why: 'Every later rule follows from it.', directions: true, recommendation: null, alternatives: [option('calm', 'Calm list'), option('bold', 'Bold board')] }],
  }));
  walkTo(run, ['direction-approval']);
  // The gate is refused as a continue without its mark.
  const bare = verb(['write-state', `--state=${run.state}`], { nodes: { 'direction-approval': { status: 'completed' } }, node_summaries: { 'direction-approval': { decisions: [{ option: 'choose-direction', answered_by: 'tester', at: '2026-12-15T10:00:00Z' }] } } });
  assert.notEqual(bare.code, 0, 'a direction is never chosen for the person');
  assert.match(bare.stderr, /^state-mark-missing: /);
  reach(run, {
    nodes: { 'direction-approval': { status: 'completed' } },
    node_summaries: { 'direction-approval': { decisions: [{ option: 'choose-direction', mark: { version: null, direction: 'bold' }, by: 'operator', answered_by: 'Ola', via: 'terminal', at: '2026-12-15T10:00:00Z' }] } },
  });
  const brief = verb(['node-brief', `--state=${run.state}`, '--node=convergence']);
  assert.equal(brief.code, 0, brief.stderr);
  assert.match(brief.stdout, /^mark: Bold board \(bold\) — written as text, marked by Ola$/m);
});

test('the shipped product design run: the chosen direction\'s clickable page still reaches the brief once the final screens are a later version', t => {
  const run = scratch(t, { type: 'product-design', name: '2026-12-15-direction-run' });
  freeze(run, { definition: path.join(WORKFLOWS, 'product-design.yml'), inputs: { task_description: 'Design a notes app' } });
  const markdown = '# Alternatives\n\nCalm list and bold board.\n';
  fs.mkdirSync(path.join(run.dir, 'analysis'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, ALTERNATIVES), markdown);
  const option = (id, title) => ({ id, title, description: `${title}.`, pros: ['Reads at a glance'], cons: ['Less on screen'], key_pro: 'Reads at a glance', key_con: 'Less on screen' });
  fs.writeFileSync(path.join(run.dir, AREAS), JSON.stringify({
    version: 1,
    source: { path: ALTERNATIVES, sha256: createHash('sha256').update(markdown).digest('hex') },
    areas: [{ id: 'direction', area: 'Direction', question: 'Which whole direction should the screens take?', why: 'Every later rule follows from it.', directions: true, recommendation: null, alternatives: [option('calm', 'Calm list'), option('bold', 'Bold board')] }],
  }));
  const versions = path.join(run.dir, 'analysis', 'mockups', 'versions');
  const index = (latest, entries) => fs.writeFileSync(path.join(versions, 'index.json'), JSON.stringify({ latest, versions: entries }));
  const entry = (version, parent, extra = {}) => ({ version, created: '2026-12-15T10:00:00Z', note: version, parent, changed: [], format: 'html', ...extra });
  const first = [entry('v001', null), entry('v002', 'v001', { clickable: { version: 'v001', area: 'direction', option: 'calm' } })];
  fs.mkdirSync(path.join(versions, 'v001'), { recursive: true });
  fs.writeFileSync(path.join(versions, 'v001', 'manifest.json'), JSON.stringify({
    version: 'v001', format: 'html', screens: [{ slug: 'calm-list', title: 'Notes', changed: true, page: 'calm-list.html' }],
    areas: [{ id: 'direction', title: 'Direction', options: [{ id: 'calm', title: 'Calm list', screens: ['calm-list'] }] }],
  }));
  index('v001', first);
  reach(run, {
    nodes: { 'direction-approval': { status: 'completed' } },
    node_summaries: { 'direction-approval': { decisions: [{ option: 'choose-direction', mark: { version: 'v001', direction: 'calm' }, by: 'operator', answered_by: 'Ola', via: 'terminal', at: '2026-12-15T10:00:00Z' }] } },
  });
  const clickable = node => {
    const brief = verb(['node-brief', `--state=${run.state}`, `--node=${node}`]);
    assert.equal(brief.code, 0, brief.stderr);
    return brief.stdout.split(/\r?\n/).filter(line => line.startsWith('clickable: '));
  };
  const page = path.relative(run.root, path.join(versions, 'v002', 'prototype.html')).split(path.sep).join('/');
  assert.deepEqual(clickable('convergence'), [`clickable: ${page} (v002)`]);
  // The final screens publish a version of their own, which becomes the latest.
  index('v003', [...first, entry('v003', 'v001')]);
  walkTo(run, ['brief']);
  assert.deepEqual(clickable('brief'), [`clickable: ${page} (v002)`]);
});

test('no built-in lists a gate that takes a mark, or one it never passes, among the gates it passes by itself, and the mockup studio has no gate', () => {
  for (const file of fs.readdirSync(WORKFLOWS).filter(each => each.endsWith('.yml'))) {
    const { doc } = readDefinition(path.join(WORKFLOWS, file));
    const gates = Object.entries(doc.nodes).filter(([, node]) => node.type === 'gate');
    const listed = [...(doc.auto_continue ?? []), ...(doc.driven_auto_continue ?? [])];
    for (const id of listed) {
      const node = doc.nodes[id];
      assert.equal(node?.type, 'gate', `${file}: ${id} is a gate`);
      const marks = Object.values(node.options).some(option => typeof option === 'object' && option.marks);
      assert.equal(marks, false, `${file}: ${id} takes a mark`);
      assert.ok(!(doc.always_ask ?? []).includes(id), `${file}: ${id} is also always asked`);
    }
    if (file === 'mockup-studio.yml') assert.deepEqual(gates, [], 'the studio asks nothing');
  }
});

test('the Copilot build renders the direction step\'s picker prose as its plain passage, with no marker left', () => {
  const built = fs.readFileSync(path.join(variantRoot(), 'skills/workflow-engine/workflows/product-design.md'), 'utf8');
  const source = fs.readFileSync(path.join(WORKFLOWS, 'product-design.md'), 'utf8');
  assert.match(source, /<!-- rich-picker -->/);
  assert.doesNotMatch(built, /<!--\s*\/?rich-picker\s*-->|<!--\s*plain-picker/, 'no picker marker');
  assert.match(built, /Other \(type your answer\)/, 'the plain passage stands where the rich one was');
  assert.doesNotMatch(built, /which takes no option slot/, 'the rich passage is dropped');
  const gates = fs.readFileSync(path.join(variantRoot(), 'skills/workflow-engine/references/gates.md'), 'utf8');
  assert.match(gates, /## A gate answered with a mark/, 'the mark section ships in the build');
});

test('the shipped product design run, round after round: each question says what its round made, and the last one counts the direction among the choices', t => {
  const run = scratch(t, { type: 'product-design', name: '2026-12-15-direction-rounds' });
  freeze(run, { definition: path.join(WORKFLOWS, 'product-design.yml'), inputs: { task_description: 'Design a notes app' } });
  const GATE = 'direction-approval';
  const markdown = '# Alternatives\n\nThe directions.\n';
  const versions = path.join(run.dir, 'analysis', 'mockups', 'versions');
  const option = ([id, title]) => ({ id, title, description: `${title}, drawn whole.`, pros: ['Reads at a glance'], cons: ['Less on screen'], key_pro: 'Reads at a glance', key_con: 'Less on screen' });
  const area = { id: 'direction', area: 'Direction', question: 'Which whole direction should the screens take?', why: 'Every later rule follows from it.', directions: true, recommendation: { alternative: 'calm', reason: 'Fewest steps' } };
  const rule = id => ({ id, area: `The ${id} rule`, question: `What happens on ${id}?`, why: 'No picture shows it.', recommendation: { alternative: 'keep', reason: 'Least surprise' }, alternatives: [option(['keep', 'Keep its place']), option(['move', 'Move it'])] });
  const writeAreas = directions => {
    fs.mkdirSync(path.join(run.dir, 'analysis'), { recursive: true });
    fs.writeFileSync(path.join(run.dir, ALTERNATIVES), markdown);
    fs.writeFileSync(path.join(run.dir, AREAS), JSON.stringify({
      version: 1,
      source: { path: ALTERNATIVES, sha256: createHash('sha256').update(markdown).digest('hex') },
      areas: [{ ...area, alternatives: directions.map(option) }, rule('archive'), rule('repeat')],
    }));
  };
  const entries = [];
  const draw = (version, directions, changed, clickable = null) => {
    const parent = entries.filter(each => !each.clickable).at(-1)?.version ?? null;
    fs.mkdirSync(path.join(versions, version), { recursive: true });
    for (const page of ['index.html', ...(clickable ? ['prototype.html'] : [])]) fs.writeFileSync(path.join(versions, version, page), '<!doctype html>\n');
    fs.writeFileSync(path.join(versions, version, 'manifest.json'), JSON.stringify({
      version, format: 'html',
      screens: directions.map(([id, title]) => ({ slug: `${id}-list`, title: `${title} notes`, changed: changed.includes(`${id}-list`) })),
      areas: [{ id: 'direction', title: 'Direction', options: directions.map(([id, title]) => ({ id, title, screens: [`${id}-list`] })) }],
    }));
    entries.push({ version, created: '2026-12-15T10:00:00Z', note: version, parent, changed, format: 'html', ...(clickable ? { clickable: { version: parent, area: 'direction', option: clickable } } : {}) });
    fs.writeFileSync(path.join(versions, 'index.json'), JSON.stringify({ latest: entries.filter(each => !each.clickable).at(-1).version, versions: entries }));
  };
  const brief = node => {
    const out = verb(['gate-brief', `--state=${run.state}`, `--node=${node}`, '--json', '--picker=rich']);
    assert.equal(out.code, 0, out.stdout + out.stderr);
    return JSON.parse(out.stdout);
  };
  const revise = id => {
    const patch = path.join(run.dir, '.state-patch.json');
    fs.writeFileSync(patch, JSON.stringify({ note: 'As asked.' }));
    const out = verb(['gate-revise', `--state=${run.state}`, `--node=${GATE}`, `--option=${id}`, `--patch-file=${patch}`]);
    assert.equal(out.code, 0, out.stderr);
  };
  const patched = patch => {
    const out = verb(['write-state', `--state=${run.state}`], patch);
    assert.equal(out.code, 0, out.stderr);
  };
  const toGate = () => {
    walkTo(run, [GATE]);
    patched({ node_summaries: { alternatives: { summary: 'The directions are written.' }, sketches: { summary: 'The directions are drawn.' } } });
  };
  const first = ({ question }) => question.split('\n')[0];

  const two = [['calm', 'Calm list'], ['bold', 'Bold board']];
  writeAreas(two);
  draw('v001', two, ['calm-list', 'bold-list']);
  toGate();

  revise('comment-on-screen');
  draw('v002', two, ['bold-list']);
  toGate();
  assert.equal(first(brief(GATE)), 'Done: Drawn again for your comment: Bold board notes in Bold board.');

  const three = [...two, ['wide', 'Wide cards']];
  revise('more-directions');
  writeAreas(three);
  draw('v003', three, ['wide-list']);
  toGate();
  const more = brief(GATE);
  assert.match(first(more), /^Done: A new direction joins the list: Wide cards\./);
  assert.deepEqual(more.options.filter(each => each.mark).map(each => each.mark.direction), ['calm', 'wide', 'bold']);

  revise('make-clickable');
  draw('v004', three, ['bold-list'], 'bold');
  toGate();
  const made = 'Done: Bold board is now a page you can click through: open analysis/mockups/versions/v004/prototype.html.';
  assert.equal(first(brief(GATE)).slice(0, made.length), made);
  patched({ node_summaries: { [GATE]: { decisions: [{ decision: 'Keep it calm, no badges', remark: true, by: 'operator' }] } } });
  assert.equal(first(brief(GATE)).slice(0, made.length), made, 'a remark leaves the question as it was');

  patched({ nodes: { [GATE]: { status: 'completed' } }, node_summaries: { [GATE]: { decisions: [{ option: 'choose-direction', mark: { version: 'v003', direction: 'bold' } }] } } });
  // Both rules are answered in the same words: two questions, two choices.
  const answer = id => ({ by: 'operator', question_id: `convergence-decisions-${id}`, question: `What happens on ${id}?`, answer: 'Keep its place', recommended: 'Keep its place', as_recommended: true, chosen: ['keep'] });
  patched({ nodes: { convergence: { status: 'completed' } }, node_summaries: { convergence: { summary: 'The rules are settled.', decisions: [answer('archive'), answer('repeat')] } } });
  fs.mkdirSync(path.join(run.dir, 'outputs'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, 'outputs', 'delivery-scope.yml'), 'version: 1\nmembers:\n  - name: notes\n    title: "Notes on a board"\n    statement: "Draws the notes as a board."\n    depends_on: []\nout_of_scope: []\n');
  walkTo(run, ['brief-approval']);
  patched({ node_summaries: { screens: { summary: 'The final screens are drawn.' }, brief: { summary: 'The brief is written.' } } });
  const { question } = brief('brief-approval');
  const checkpoint = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=brief-approval', '--checkpoint']).stdout);
  assert.match(question, /^You made 3 choices; 1 differs from the recommendation: Bold board\.$/m);
  assert.doesNotMatch(question, /all as recommended/);
  assert.deepEqual(checkpoint.decisions.operator.not_recommended.map(each => [each.node, each.decision, each.recommended]), [[GATE, 'Bold board', 'Calm list']]);
});
