import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The brainstormer's directions mode is prose: an opt-in pair of inputs, absent
// for research. These tests hold the agent's text to what the mode must say.

const AGENT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../plugins/maister/agents/solution-brainstormer.md');
const text = fs.readFileSync(AGENT, 'utf8');
const modeStart = text.indexOf('### Directions mode');
const mode = modeStart < 0 ? '' : text.slice(modeStart, text.indexOf('\n### ', modeStart + 5) < 0 ? undefined : text.indexOf('\n### ', modeStart + 5));

test('brainstormer directions: both inputs are named, optional and absent by default', () => {
  assert.match(text, /\|\s*`directions`\s*\|\s*absent\s*\|/);
  assert.match(text, /\|\s*`first_look`\s*\|\s*absent\s*\|/);
  assert.ok(mode.length > 0, 'a Directions mode section exists');
});

test('brainstormer directions: the direction area is written first with directions and moves keys', () => {
  assert.match(mode, /direction area first/);
  assert.match(mode, /`directions: true`/);
  assert.match(mode, /`moves: true`/);
  assert.match(mode, /motion or live state/);
  assert.match(mode, /recommended direction/);
});

test('brainstormer directions: first_look sizes the area as decide, few and wide', () => {
  assert.match(mode, /`decide`[^\n]*as many as are really open/);
  assert.match(mode, /`few`[^\n]*two or three/);
  assert.match(mode, /`wide`[^\n]*eight to ten/);
});

test('brainstormer directions: a more re-run keeps earlier directions and adds two or three unlike them', () => {
  assert.match(mode, /keep every earlier direction as it stands/i);
  assert.match(mode, /two or three[^\n]*unlike/);
});

test('brainstormer directions: one proposed direction when one is open, rules only where no picture decides', () => {
  assert.match(mode, /one proposed direction/);
  assert.match(mode, /fold/i);
  assert.match(mode, /no picture decides[^\n]*two or three/);
});

test('brainstormer directions: containment, scratch and search sentences stay, and no tools key', () => {
  const frontmatter = text.split('---')[1];
  assert.equal(/^tools:/m.test(frontmatter), false);
  assert.match(text, /You are a dispatched agent: do the work of this task yourself\./);
  assert.match(text, /Scratch files go in the project scratch folder\./);
  assert.match(text, /Search only inside the project\./);
});
