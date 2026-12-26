import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES } from '../helpers.mjs';
import { GATE_HEADER, HEADER_MAX, choiceHeader, distinctHeaders, fittedHeader, headerOf } from '../../plugins/maister/skills/workflow-engine/scripts/lib/display.mjs';
import { areaEntry, areaPicker, loadAreas } from '../../plugins/maister/skills/workflow-engine/scripts/lib/decision-areas.mjs';
import { checkSet } from '../../plugins/maister/skills/workflow-engine/scripts/lib/question-set.mjs';
import { codexHeader, opencodeHeader } from '../../plugins/maister/skills/workflow-engine/scripts/lib/checkpoint.mjs';

// A picker's chip shows about 12 characters. A header cut to fit with "…"
// ("Setting the…") reads as broken, so every header the engine prints is made
// of whole words — the leading words that fit, no small word left dangling at
// the end — or later ones that do, or, when no word fits, a short fixed word. The full name is always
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

test('header rule: an area whose leading words do not fit takes a later one, and its number when no word fits', () => {
  const file = path.join(FIXTURES, 'decision-areas/quick-design/decision-areas.json');
  const loaded = loadAreas({ file, taskDir: path.dirname(file) });
  for (const [name, header] of [['Internationalisation choices', 'Choices'], ['Internationalisation', 'Area 2']]) {
    const areas = loaded.areas.map((area, index) => (index === 1 ? { ...area, area: name } : area));
    assert.equal(areaPicker(areas[1], areas, 'rich').header, header);
    assert.equal(areaEntry(areas[1], areas).header, header);
  }
});

test('header rule: names that open on small words are labelled by their later words, no two alike', () => {
  const headers = (...names) => distinctHeaders(names, index => `Area ${index + 1}`);
  assert.deepEqual(headers('What a renewal gives', 'When renewing is refused'), ['Renewal', 'Refused'], 'not "Renewing" beside "Renewal"');
  assert.deepEqual(headers('What a renewal gives', 'What the renewal is'), ['Renewal', 'Area 2'], 'no second word is left to take');
  assert.deepEqual(headers('Notifications: who hears, and when'), ['Hears'], 'nothing past the punctuation');
  assert.deepEqual(headers('Notifications (no limit)'), ['No limit'], 'a "no" is never left out');
  assert.deepEqual(headers('Setting the goal', 'Who can see it', 'Scope'), ['Setting', 'Who can see', 'Scope'], 'a name whose first words fit keeps them');
  for (const cut of [codexHeader, opencodeHeader]) assert.equal(cut('Internationalisation choices'), 'Choices');
  assert.deepEqual(headersFor(['internationalisation', 'Internationalisation choices'], ['scope', 'Scope']), ['Choices', 'Scope']);
});

test('header rule: an open choice is labelled by the words of its question that say what it is about, apart from those before it', () => {
  const label = (question, ...before) => choiceHeader(question, before, 'Choice');
  for (const [question, header] of [
    ['How long does a requested book wait?', 'How long'],
    ['When does the first text about a late book go?', 'First text'],
    ['Does the limit count for each late book, or for each reader?', 'Limit count'],
    ['What happens to a late text after 21:00?', 'Late text'],
    ['Can a reader get more time?', 'Reader'],
    ['Internationalisation?', 'Choice'],
    ['', 'Choice'],
  ]) assert.equal(label(question), header, question);
  assert.equal(label('Can a reader get more time?', 'Is the reader told?'), 'More time');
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

test('header rule: an in-node question\'s header, given or from its id, is whole words, and a name that fits whole beats a cut one', () => {
  const option = id => ({ id, label: id, description: `Takes ${id}.` });
  const checked = checkSet({
    questions: [
      { id: 'tag-case-on-every-input', question: 'Fold tag case?', options: [option('fold'), option('keep')] },
      { id: 'storage', header: 'Where the notes are kept', question: 'Where are notes kept?', options: [option('file'), option('db')] },
      { id: 'scope', header: 'Internationalisation', question: 'Translate now?', options: [option('now'), option('later')] },
    ],
  });
  assert.ok(checked.ok, JSON.stringify(checked.errors));
  assert.deepEqual(checked.set.questions.map(question => question.header), ['Tag case', 'Storage', 'Scope']);
});

test('header rule: the Codex and opencode headers take whole words too', () => {
  for (const cut of [codexHeader, opencodeHeader]) {
    assert.equal(cut('Setting the goal'), 'Setting');
    assert.equal(cut('Plan'), 'Plan');
    assert.equal(cut('Internationalisation'), 'Question');
  }
});

// Headers in one call are told apart: two areas whose names open alike
// ("Rating control", "Rating in the list") both fit as "Rating", and two tabs
// that read the same cannot be told apart. The clashing ones give up the words
// they share, then a small word left first; else each takes its number.

/** The quick-design fixture with its first two areas renamed to share their first word. */
function sharingAreas(first, second) {
  const file = path.join(FIXTURES, 'decision-areas/quick-design/decision-areas.json');
  const loaded = loadAreas({ file, taskDir: path.dirname(file) });
  assert.ok(loaded.areas.length >= 2, loaded.warning);
  return loaded.areas.map((area, index) => (index === 0 ? { ...area, area: first } : index === 1 ? { ...area, area: second } : area));
}

/** Every header whole words within the chip, none cut with "…", no two alike. */
function assertDistinct(headers) {
  for (const header of headers) {
    assert.ok([...header].length <= HEADER_MAX, `${header}: longer than ${HEADER_MAX}`);
    assert.doesNotMatch(header, /…/, header);
  }
  assert.equal(new Set(headers.map(header => header.toLowerCase())).size, headers.length, headers.join(', '));
}

test('header rule: two areas sharing a first word get distinct headers, the same in the terminal and in a driven set', () => {
  const areas = sharingAreas('Rating control', 'Rating in the list');
  const rich = areas.map(area => areaPicker(area, areas, 'rich').header);
  const driven = areas.map(area => areaEntry(area, areas).header);
  assert.deepEqual(rich.slice(0, 2), ['Control', 'List'], 'the shared word and the small word after it give way');
  assert.deepEqual(driven, rich, 'a driven set labels each area as the terminal does');
  assertDistinct(rich);
  areas.forEach(area => assert.ok(areaPicker(area, areas, 'rich').question.startsWith(area.area), `${area.id}: the question opens with the full name`));
  const checked = checkSet({ questions: areas.map(area => areaEntry(area, areas)) });
  assert.ok(checked.ok, JSON.stringify(checked.errors));
  assert.deepEqual(checked.set.questions.map(question => question.header), rich, 'the set check keeps them');
});

test('header rule: names that leave nothing apart once their shared words go take their numbers', () => {
  const areas = sharingAreas('Rating', 'Rating');
  assert.deepEqual(areas.slice(0, 2).map(area => areaPicker(area, areas, 'rich').header), ['Rating 1', 'Rating 2']);
  assert.deepEqual(distinctHeaders(['Permissions', 'Permissions'], index => `Area ${index + 1}`), ['Area 1', 'Area 2'], 'a number that does not fit takes the fallback');
  assert.deepEqual(distinctHeaders(['Sort control', 'Sort', 'Control'], index => `Area ${index + 1}`), ['Sort control', 'Sort', 'Control'], 'headers that differ stay as they are');
  assert.deepEqual(distinctHeaders(['Rating control', 'Rating in the list', 'List'], index => `Area ${index + 1}`), ['Rating 1', 'Rating 2', 'List'], 'words that would clash with another header take the number instead');
});

test('header rule: a question set whose headers fit to the same words is told apart', () => {
  const option = id => ({ id, label: id, description: `Takes ${id}.` });
  const checked = checkSet({
    questions: [
      { id: 'storage-location', header: 'Storage location', question: 'Where are notes kept?', options: [option('file'), option('db')] },
      { id: 'storage-format', header: 'Storage format', question: 'Which format?', options: [option('json'), option('yaml')] },
      { id: 'scope', question: 'Translate now?', options: [option('now'), option('later')] },
    ],
  });
  assert.ok(checked.ok, JSON.stringify(checked.errors));
  const headers = checked.set.questions.map(question => question.header);
  assert.deepEqual(headers, ['Location', 'Format', 'Scope']);
  assertDistinct(headers);
});

// A cut can lose what a header means, and nothing in the engine can tell when
// it did. So a name that fits whole comes first: the header as sent, else the
// id's own words without the ones every id of the set opens with; only then a cut.

/** The headers `checkSet` gives questions of these `[id, header?]` pairs. */
function headersFor(...pairs) {
  const checked = checkSet({
    questions: pairs.map(([id, header]) => ({
      id, ...(header === undefined ? {} : { header }), question: 'Which?', options: [{ id: 'one', label: 'One' }, { id: 'two', label: 'Two' }],
    })),
  });
  assert.ok(checked.ok, JSON.stringify(checked.errors));
  return checked.set.questions.map(question => question.header);
}

test('header rule: a header that does not fit gives way to its id\'s own words when those fit whole', () => {
  assert.deepEqual(headersFor(['quiet-hours-held-text', 'Held, no claim yet'], ['quiet-hours-start', 'Notifications'], ['quiet-hours-end', 'Until']),
    ['Held text', 'Start', 'Until'], 'the words every id opens with are left out, and a header that fits is kept as sent');
  assert.deepEqual(headersFor(['quiet-hours', 'Notifications'], ['quiet-hours-end', 'Notifications']), ['Quiet hours', 'End'], 'an id that is only the shared words keeps them');
  assert.deepEqual(headersFor(['late-text', 'Notifications']), ['Late text'], 'the only id of a set shares nothing');
  assert.deepEqual(headersFor(['public-api', 'Notifications'], ['export', 'Export']), ['Public API', 'Export']);
});

test('header rule: with no name that fits whole, the header is cut, then the id, then the question is numbered', () => {
  assert.deepEqual(headersFor(['rules-notification-hold', 'Held, no claim yet'], ['rules-start', 'Start']), ['Held', 'Start'], 'never "Held, no"');
  assert.deepEqual(headersFor(['tag-case-on-every-input', 'Internationalisation']), ['Tag case']);
  assert.deepEqual(headersFor(['internationalisation', 'Internationalisation']), ['Question 1']);
});

test('header rule: a cut never ends on a word that needs the next one', () => {
  for (const [text, header] of [['Held, no claim yet', 'Held'], ['Texts not sent yet', 'Texts'], ['Rules that apply', 'Rules'], ['Late if unread today', 'Late']]) {
    assert.equal(fittedHeader(text, 'Question 1'), header);
  }
  assert.equal(fittedHeader('Send when', 'Question 1'), 'Send when', 'a header that fits is never changed');
  assert.deepEqual(distinctHeaders(['Reminder no limit', 'Reminder limit set'], index => `Question ${index + 1}`), ['No limit', 'Limit set'], 'words shared with another header give way, a "no" never does');
});
