import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES } from '../helpers.mjs';
import { GATE_HEADER, HEADER_MAX, fittedHeader, headerOf } from '../../plugins/maister/skills/workflow-engine/scripts/lib/display.mjs';
import { areaEntry, areaPicker, loadAreas } from '../../plugins/maister/skills/workflow-engine/scripts/lib/decision-areas.mjs';
import { checkSet } from '../../plugins/maister/skills/workflow-engine/scripts/lib/question-set.mjs';
import { codexHeader, opencodeHeader } from '../../plugins/maister/skills/workflow-engine/scripts/lib/checkpoint.mjs';

// A picker's chip shows about 12 characters. A header cut to fit with "…"
// ("Setting the…") reads as broken, so every header the engine prints is made
// of whole words — the leading words that fit, no small word left dangling at
// the end — or, when no word fits, a short fixed word. The full name is always
// in the question text, which the chip only labels.

/** A header the rule allows for `source`: whole, its leading whole words, or one of `fallbacks`. */
function assertHeader(header, source, fallbacks) {
  assert.ok([...header].length <= HEADER_MAX, `${header}: longer than ${HEADER_MAX}`);
  assert.doesNotMatch(header, /…/, `${header}: cut with an ellipsis`);
  if (fallbacks.includes(header)) return;
  const words = source.replace(/\s+/g, ' ').trim();
  assert.ok(words === header || words.startsWith(`${header} `), `${header}: not the leading whole words of "${source}"`);
}

test('header rule: whole when it fits, else the leading whole words with no small word last, else the fallback', () => {
  assert.equal(fittedHeader('Placement', 'Area 1'), 'Placement');
  assert.equal(fittedHeader('Setting the goal', 'Area 1'), 'Setting');
  assert.equal(fittedHeader('Showing progress', 'Area 2'), 'Showing');
  assert.equal(fittedHeader('Overdue marker', 'Area 1'), 'Overdue');
  assert.equal(fittedHeader('Who can see it', 'Area 1'), 'Who can see');
  assert.equal(fittedHeader('Internationalisation', 'Area 2'), 'Area 2', 'no word fits: the fallback');
  assert.equal(fittedHeader('', 'Question 1'), 'Question 1');
});

test('header rule: every chip header of every decision-areas fixture, the rich picker\'s and the driven entry\'s, is whole words', () => {
  const fixtures = [
    [path.join(FIXTURES, 'decision-areas/valid.json'), path.join(FIXTURES, 'decision-areas')],
    [path.join(FIXTURES, 'decision-areas/quick-design/decision-areas.json'), path.join(FIXTURES, 'decision-areas/quick-design')],
    [path.join(FIXTURES, 'runs/team-calendar-sharing/analysis/decision-areas.json'), path.join(FIXTURES, 'runs/team-calendar-sharing')],
  ];
  let seen = 0;
  for (const [file, taskDir] of fixtures) {
    const loaded = loadAreas({ file, taskDir });
    assert.ok(loaded.areas, `${file}: ${loaded.warning}`);
    loaded.areas.forEach((area, index) => {
      const fallback = [`Area ${index + 1}`];
      const rich = areaPicker(area, loaded.areas, 'rich');
      assertHeader(rich.header, area.area, fallback);
      assert.ok(rich.question.includes(area.area), `${area.id}: the full name is in the question`);
      // The plain profile titles a form property, which has no chip: it keeps the name whole.
      assert.equal(areaPicker(area, loaded.areas, 'plain').header, area.area);
      const entry = areaEntry(area, loaded.areas);
      assertHeader(entry.header, area.area, fallback);
      assert.ok(entry.question.startsWith(area.area), `${area.id}: the driven question opens with the full name`);
      seen += 1;
    });
  }
  assert.ok(seen >= 6, `the fixtures hold several areas, ${seen} seen`);
});

test('header rule: an area whose name has no word that fits takes its number', () => {
  const file = path.join(FIXTURES, 'decision-areas/quick-design/decision-areas.json');
  const loaded = loadAreas({ file, taskDir: path.dirname(file) });
  const areas = loaded.areas.map((area, index) => (index === 1 ? { ...area, area: 'Internationalisation choices' } : area));
  assert.equal(areaPicker(areas[1], areas, 'rich').header, 'Area 2');
  assert.equal(areaEntry(areas[1], areas).header, 'Area 2');
});

test('header rule: every gate header the built-ins print, on every driver, is within the chip and never cut with "…"', () => {
  const text = fs.readFileSync(path.join(FIXTURES, 'asked-questions-text.json'), 'utf8');
  const headers = [...text.matchAll(/"header": "([^"]*)"/g)].map(match => match[1]);
  assert.ok(headers.length > 20, `${headers.length} headers in the snapshot`);
  for (const header of headers) {
    assert.ok([...header].length <= HEADER_MAX, header);
    assert.doesNotMatch(header, /…/, header);
  }
});

test('header rule: a gate with no declared header takes whole words of its title, then of the closing title, then the fixed word', () => {
  const display = titles => ({ headers: {}, titles: Object.assign(Object.create(null), titles) });
  assert.equal(headerOf(display({ gate: 'Approve the specification', spec: 'Specification' }), 'gate', 'spec'), 'Approve');
  assert.equal(headerOf(display({ gate: 'Implementation approval', impl: 'Code' }), 'gate', 'impl'), 'Code', 'the closing title that fits whole comes first');
  assert.equal(headerOf(display({ gate: 'Implementation approval', impl: 'Implementation' }), 'gate', 'impl'), GATE_HEADER);
  assert.equal(headerOf(display({ gate: 'Implementation approval', impl: 'Coding the change' }), 'gate', 'impl'), 'Coding');
});

test('header rule: an in-node question\'s header, given or from its id, is whole words, else its number', () => {
  const option = id => ({ id, label: id, description: `Takes ${id}.` });
  const checked = checkSet({
    questions: [
      { id: 'tag-case-on-every-input', question: 'Fold tag case?', options: [option('fold'), option('keep')] },
      { id: 'storage', header: 'Where the notes are kept', question: 'Where are notes kept?', options: [option('file'), option('db')] },
      { id: 'scope', header: 'Internationalisation', question: 'Translate now?', options: [option('now'), option('later')] },
    ],
  });
  assert.ok(checked.ok, JSON.stringify(checked.errors));
  assert.deepEqual(checked.set.questions.map(question => question.header), ['Tag case', 'Where', 'Question 3']);
});

test('header rule: the Codex and opencode headers take whole words too', () => {
  for (const cut of [codexHeader, opencodeHeader]) {
    assert.equal(cut('Setting the goal'), 'Setting');
    assert.equal(cut('Plan'), 'Plan');
    assert.equal(cut('Internationalisation'), 'Question');
  }
});
