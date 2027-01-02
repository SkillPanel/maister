import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE, FIXTURES, freeze, readDashboard, readState, run as runScript, scratch, verb } from '../helpers.mjs';
import { choicePicker } from '../../plugins/maister/skills/workflow-engine/scripts/lib/checkpoint.mjs';
import { readDocument } from '../../plugins/maister/skills/workflow-engine/scripts/lib/document-opening.mjs';
import { CHECKPOINT_OPEN_RISK, CHOICE_LEANING, REQUEST_CHOICE } from '../../plugins/maister/skills/workflow-engine/scripts/lib/interface-shapes.mjs';
import { CHOICE_FORM, leaningSentence, parseChoice, riskOf, riskText, withWaysOfChange } from '../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs';
import { explainLines, runChoices } from '../../plugins/maister/skills/workflow-engine/scripts/lib/open-choices.mjs';

// An open choice may say, as the last part of its line, which way its step
// leans to and why, or what is missing to lean to one. The part is never a way
// and never an answer: the choice is asked as before, with one line more.

const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const GATE = 'review-approval';
const QUESTION = 'How often can a loan be renewed?';
const BARE = `Your choice: ${QUESTION} → No limit — a book can stay out | Once — it is back within 42 days | Twice — it is back within 63 days`;
const FORM = `${BARE} | Leaning: Once — the next reader waits less`;
const LEANING = { way: 'way-2', reason: 'the next reader waits less' };
const NONE = `${BARE} | No leaning: nobody has said how long readers wait`;
const WAYS = [
  { id: 'way-1', way: 'No limit', brings: 'a book can stay out' },
  { id: 'way-2', way: 'Once', brings: 'it is back within 42 days' },
  { id: 'way-3', way: 'Twice', brings: 'it is back within 63 days' },
];
const ALL = '("No limit", "Once", "Twice")';
const MEND = 'End the line with "Leaning: <way> — <why>", the way in its full words as written before its dash, or "No leaning: <what is missing to lean to one>", in the document, and send node_summaries.draft.risks again with it';

const documentOf = form => `# Draft\n\n## TL;DR\nYou can renew a loan.\n\n## Open Questions / Risks\n- ${form}\n`;
const linesOf = (result, opening) => `${result.stdout}\n${result.stderr}`.split('\n').filter(line => line.startsWith(opening));
const warned = result => linesOf(result, 'warning: choice-leaning-dropped:');
const dropped = cause => [`warning: choice-leaning-dropped:draft — the leaning of the choice "${QUESTION}" ${cause}, so it is left out; the choice itself stays. ${MEND}`];
const draftOf = run => readState(run).node_summaries.draft.risks;
const leaningIn = run => draftOf(run)[0].leaning;

function lands(run, patch) {
  const result = runScript(ENGINE, ['write-state', `--state=${run.state}`], patch);
  assert.equal(result.code, 0, result.stderr);
  return result;
}

/** A run of the review loop whose draft is a document the run reads, on disk as `text`. */
function started(t, text = '# Draft\n') {
  const run = scratch(t);
  const dir = path.join(run.dir, '..', '..', 'definitions');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'leaning.yml'), `${fs.readFileSync(REVISE, 'utf8')}document_kinds:\n  draft: {doc: document}\n`);
  fs.copyFileSync(path.join(FIXTURES, 'definitions/revise.md'), path.join(dir, 'leaning.md'));
  freeze(run, { definition: path.join(dir, 'leaning.yml') });
  fs.mkdirSync(path.join(run.dir, 'outputs'), { recursive: true });
  says(run, text);
  return run;
}

const says = (run, text) => fs.writeFileSync(path.join(run.dir, 'outputs/draft.md'), text);
const sends = (run, risks, node = 'draft') => lands(run, { node_summaries: { [node]: { summary: 'S.', risks } } });
const closes = (run, summary = {}) => lands(run, {
  nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Drafted.', ...summary } },
});

function toGate(run, review = {}) {
  lands(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } });
  return lands(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.', ...review } } });
}

function atGate(t, form = FORM) {
  const run = started(t);
  closes(run, { risks: [form] });
  toGate(run);
  return run;
}

function briefOf(run, ...flags) {
  const result = verb(['gate-brief', `--state=${run.state}`, `--node=${GATE}`, ...flags]);
  assert.equal(result.code, 0, result.stderr);
  return result.stdout;
}

test('the last part of the line is the leaning or what is missing, in any case, bold or not, and never a way', () => {
  for (const part of ['Leaning: Once — the next reader waits less', '**Leaning:** once — because the next reader waits less', '__leaning__: "Once." — the next reader waits less'.replace(/"/g, ''),
    'LEANING: Once (recommended) — the next reader waits less', 'Leaning: Once, because the next reader waits less']) {
    assert.deepEqual(parseChoice(`${BARE} | ${part}`), { question: QUESTION, ways: WAYS, leaning: LEANING }, part);
  }
  assert.deepEqual(parseChoice(NONE), { question: QUESTION, ways: WAYS, leaning: { missing: 'nobody has said how long readers wait' } });
  // Wherever it stands, it is no way.
  assert.deepEqual(parseChoice(`Your choice: ${QUESTION} → Leaning: Once — why | No limit | Once`).ways.map(each => each.way), ['No limit', 'Once']);
  assert.equal(parseChoice(`Your choice: ${QUESTION} → Once | Leaning: Once — why`).malformed, 'names fewer than two ways');
  // A line without it reads as it did.
  assert.deepEqual(parseChoice(BARE), { question: QUESTION, ways: WAYS });
  assert.ok(!Object.hasOwn(riskOf(BARE), 'leaning'));
  for (const text of [documentOf(FORM), documentOf(FORM).replace(/\n/g, '\r\n')]) assert.deepEqual(readDocument(text).choices[0].leaning, LEANING);
  for (const form of [FORM, NONE, BARE]) assert.equal(riskText(riskOf(form)), form);
  assert.equal(riskText({ ...riskOf(FORM), tag: 'resolved', answer: 'Twice' }), BARE, 'an answer stands in its place');
});

test('a typed choice may name the way by its words or its id, and its ways never hold the leaning', t => {
  const run = started(t);
  const typed = extra => ({ risk: QUESTION, tag: 'open', ways: WAYS.map(({ id: _id, ...way }) => way), ...extra });
  const reversed = [...WAYS].reverse();
  for (const [item, way] of [
    [FORM, 'way-2'],
    [typed({ leaning: { way: 'once', reason: LEANING.reason } }), 'way-2'],
    [typed({ leaning: LEANING }), 'way-2'],
    [typed({ leaning: 'Once — the next reader waits less' }), 'way-2'],
    [{ ...typed({}), ways: reversed, leaning: { way: 'way-3', reason: LEANING.reason } }, 'way-1'],
    [{ ...typed({}), ways: [...WAYS, 'Leaning: Once — the next reader waits less'] }, 'way-2'],
    [{ ...typed({}), ways: [...WAYS, { way: 'Leaning: Once', brings: LEANING.reason }] }, 'way-2'],
    [{ risk: `Your choice: ${QUESTION}`, tag: 'open', change: FORM.split(' → ')[1] }, 'way-2'],
  ]) {
    const fresh = started(t);
    const result = sends(fresh, [item]);
    assert.deepEqual(warned(result), []);
    assert.deepEqual(leaningIn(fresh), { way, reason: LEANING.reason }, JSON.stringify(item));
    assert.equal(draftOf(fresh)[0].ways.length, 3);
  }
  sends(run, [NONE]);
  assert.deepEqual(leaningIn(run), { missing: 'nobody has said how long readers wait' });
  sends(run, [typed({ leaning: null })]);
  assert.ok(!Object.hasOwn(draftOf(run)[0], 'leaning'), 'null withdraws it');
});

test('the mark is told from a way whatever inline marks, dash or quotes a writer sets, in a line, in typed ways, in `change` and in a document', t => {
  const leans = [
    '**Leaning: Once** — short', '**Leaning: Once — short**', '*Leaning: Once* — short', '*Leaning:* Once — short', '`Leaning:` Once — short', '`Leaning: Once` — short',
    '**Leaning**: Once — short', '__Leaning: Once__ — short', '***Leaning: Once*** — short', '**_Leaning:_ Once** — short', '**Leaning: *Once*** — short', '**Leaning — Once** — short',
    'Leaning — Once — short', 'Leaning – Once – short', 'Leaning - Once - short', 'Leaning: Once – short', 'Leaning: Once - short', 'Leaning: "Once" — short', 'Leaning: \u201cOnce\u201d — short',
  ];
  const none = ['**No leaning: nobody says**', '*No leaning:* nobody says', '`No leaning:` nobody says', 'No leaning — nobody says', '**No leaning** - nobody says'];
  const spellings = [...leans.map(part => [part, { way: 'way-2', reason: 'short' }]), ...none.map(part => [part, { missing: 'nobody says' }])];
  const change = BARE.split(' → ')[1];
  for (const [part, leaning] of spellings) {
    const expected = { question: QUESTION, ways: WAYS, leaning };
    assert.deepEqual(parseChoice(`${BARE} | ${part}`), expected, part);
    assert.deepEqual(readDocument(documentOf(`${BARE} | ${part}`)).choices[0].leaning, leaning, `${part}, in a document`);
    const [way, ...brings] = part.split(' — ');
    for (const item of [
      { risk: QUESTION, tag: 'open', ways: [...WAYS, part] },
      { risk: QUESTION, tag: 'open', ways: [...WAYS, brings.length ? { way, brings: brings.join(' — ') } : { way }] },
      withWaysOfChange({ risk: `Your choice: ${QUESTION}`, tag: 'open', change: `${change} | ${part}` }),
    ]) {
      const { ways, leaning: read } = riskOf(item);
      assert.deepEqual([ways, read], [WAYS, leaning], `${part}, typed`);
    }
  }
  // What is said keeps the marks inside it, and no mark whose partner went.
  assert.equal(parseChoice(`${BARE} | **Leaning: Once** — see **the desk** first`).leaning.reason, 'see **the desk** first');
  assert.equal(parseChoice(`${BARE} | **No leaning: nobody **ever** says**`).ways.length, 3);
  assert.equal(parseChoice(`${BARE} | **No leaning:** nobody **ever** says`).leaning.missing, 'nobody **ever** says');
  // A way that only begins with the word is a way, and one that holds a dash of its own is matched whole.
  for (const way of ['Leaning shelves', '**Leaning shelves**', 'Leaning-post', 'No leaning shelves']) {
    assert.deepEqual(parseChoice(`${BARE} | ${way} — they save room`).ways[3], { id: 'way-4', way, brings: 'they save room' });
  }
  assert.deepEqual(parseChoice(`Your choice: ${QUESTION} → Once | Once - a week | Leaning: Once - a week - fair`).leaning, { way: 'way-2', reason: 'fair' });
  // "No leaning" alone says nothing is chosen, and is no way either.
  const run = started(t);
  assert.deepEqual(warned(sends(run, [`${BARE} | **No leaning**`])), dropped('says there is none, and not what is missing to lean to one'));
  assert.deepEqual(draftOf(run)[0].ways, WAYS);
});

const LOOSE = part => `reads "${part}", which is not how one is written (if that is a way, word it so that it does not read as a leaning)`;

/** Every reading of one line's parts: the line, typed ways, the lift from `change`, and a document. */
const readingsOf = parts => {
  const line = parts.join(' | ');
  return {
    line: parseChoice(`Your choice: ${QUESTION} → ${line}`),
    typed: riskOf({ risk: QUESTION, tag: 'open', ways: parts }),
    change: riskOf(withWaysOfChange({ risk: `Your choice: ${QUESTION}`, tag: 'open', change: line })),
    document: readDocument(documentOf(`Your choice: ${QUESTION} → ${line}`).replace(/\n/g, '\r\n')).choices[0],
  };
};

test('one table: what is a leaning, what is one worded loosely and only warned of, and what is a way', () => {
  const three = ['No limit — a book can stay out', 'Once — it is back within 42 days', 'Twice — it is back within 63 days'];
  const short = { way: 'way-2', reason: 'short' };
  const missing = { missing: 'nobody says' };
  const table = [
    // The exact mark, whatever list mark, bracket or quote stands before it: read.
    ...['(Leaning: Once — short)', '[Leaning: Once — short]', '- Leaning: Once — short', '• Leaning: Once — short', '"Leaning: Once — short"', '“Leaning: Once — short”', 'Leaning： Once — short',
      '~~Leaning~~: Once — short', '<b>Leaning:</b> Once — short', 'Leaning -- Once -- short'].map(part => [three, part, short]),
    ...['(No leaning: nobody says)', '- No leaning: nobody says', 'No leaning：nobody says'].map(part => [three, part, missing]),
    // Worded another way, naming a way, or speaking of the writer: no way, and its words are told of.
    ...['Leaning to Once — short', 'Leaning to: Once — short', 'Leaning toward Once — short', 'Leaning towards Once — short', 'Leaning (slight): Once — short', 'My leaning: Once — short', 'Leans to: Once — short',
      'I lean to Once — short', '**Leaning to** Once — short', 'Leaning Once — short', 'Leaning, Once — short', 'Leaning against Once — short', 'Leaning to Once or Twice — short', 'My leaning: Often — short', 'Weak leaning: Often — short', 'Leaning',
      'No leaning, nobody says', 'No leaning yet: nobody says', 'No clear leaning: nobody says', 'No leaning (nobody says)', 'No leaning because nobody says', 'No leaning either way: nobody says', 'No clear leaning',
    ].map(part => [three, part, LOOSE(part)]),
    [['Leaning shelves — they save room', 'Upright — it is safe'], 'Leaning to Leaning shelves — short', LOOSE('Leaning to Leaning shelves — short')],
    // Ways, also where the choice is about leaning and one way names another.
    ...['Leaning shelves — they save room', 'Leaning-post — it saves room', 'No leaning on the counter — it stays clean', 'No leaning shelves — they stand straight', 'Lean stock — less to count', 'Leaning on the wall — it saves room',
      'Leaning shelves — twice as many books', 'Leaning shelves twice a week', 'A leaning wall — it looks odd', 'Leaning, not standing — it saves room', 'Clean — once a week'].map(part => [three, part, null]),
    [['Shelves — as now', 'Stock — as now', 'The counter — as now'], 'Leaning shelves — they save room', null],
    [['Shelves — as now', 'Stock — as now', 'The counter — as now'], 'Lean stock — less to count', null],
    // With one other way left, a part that names no way and could be one is one.
    [['Upright — it is safe'], 'Leaning — it saves room', null],
    [['Upright — it is safe'], 'Leaning', null],
    [['Upright — it is safe'], 'We lean on volunteers — they save room', null],
  ];
  for (const [ways, part, expected] of table) {
    for (const at of [0, 1, ways.length]) {
      const parts = [...ways.slice(0, at), part, ...ways.slice(at)];
      const kept = expected === null ? parts : ways;
      for (const [route, read] of Object.entries(readingsOf(parts))) {
        const where = `${part}, at ${at}, ${route}`;
        assert.deepEqual(read.ways?.map(each => (each.brings === undefined ? each.way : `${each.way} — ${each.brings}`)), kept, where);
        if (expected === null || typeof expected === 'string') assert.equal(read.leaning, undefined, where);
        else assert.deepEqual(read.leaning, expected.way ? { ...expected, way: read.ways.find(each => each.way === 'Once').id } : expected, where);
        if (route === 'line' || route === 'document') assert.equal(read.leaningFault, typeof expected === 'string' ? expected : undefined, where);
      }
    }
  }
});

test('beside one way only, a part that names it or says there is no leaning is still no way: the line has too few', () => {
  for (const part of ['Leaning to Once, the reader waits less', 'Leaning to Once — short', 'My leaning: Once — short', 'My leaning: Often — short', 'Leaning to Often — short', 'Leaning — Once — short', 'No leaning', 'No leaning — nobody says', 'No leaning, nobody says', 'No clear leaning: nobody says']) {
    for (const parts of [['Once — it is back within 42 days', part], [part, 'Once — it is back within 42 days']]) {
      const line = `Your choice: ${QUESTION} → ${parts.join(' | ')}`;
      assert.deepEqual(parseChoice(line), { malformed: 'names fewer than two ways' }, line);
      assert.equal(riskOf({ risk: QUESTION, tag: 'open', ways: parts }).ways, undefined, line);
      assert.deepEqual(readDocument(documentOf(line)).choices, [], line);
    }
  }
  assert.equal(parseChoice(`Your choice: ${QUESTION} → Leaning to Once — a | Leaning to Twice — b`).malformed, 'names no ways');
});

test('a way that reads as a leaning and is kept for want of another is told of with its words, once', t => {
  const doubtful = result => result.stderr.split('\n').filter(line => line.startsWith('warning: choice-way-doubtful:'));
  const run = started(t);
  const line = `Your choice: ${QUESTION} → Leaning — it rests on the wall | Upright — it stands free`;
  const first = doubtful(sends(run, [line]));
  assert.equal(first.length, 1);
  assert.ok(first[0].startsWith(`warning: choice-way-doubtful:draft — the choice "${QUESTION}" offers "Leaning" as a way, and it reads as a leaning. `), first[0]);
  assert.deepEqual(draftOf(run)[0].ways.map(each => each.way), ['Leaning', 'Upright']);
  assert.deepEqual(doubtful(sends(run, [line])), []);
  assert.deepEqual(doubtful(sends(started(t), [BARE])), []);
});

test('a way may be named by its words before its own colon, semicolon, comma or bracket when they fit one way only', t => {
  const long = ['7 days: until closing at 20:00 on the same weekday — a book is back sooner', '14 days (two weekends) — more time to read', 'From the text, as sent — nobody counts', 'At 21:30; never later — the desk is still open'];
  const lineOf = (ways, part) => `Your choice: ${QUESTION} → ${ways.join(' | ')} | ${part}`;
  for (const [short, way] of [['7 days', 'way-1'], ['"7 Days"', 'way-1'], ['14 days', 'way-2'], ['from the text', 'way-3'], ['At 21:30', 'way-4'], ['7 days: until closing at 20:00 on the same weekday', 'way-1']]) {
    assert.deepEqual(parseChoice(lineOf(long, `Leaning: ${short} — short`)).leaning, { way, reason: 'short' }, short);
    assert.deepEqual(riskOf({ risk: QUESTION, tag: 'open', ways: long, leaning: { way: short, reason: 'short' } }).leaning, { way, reason: 'short' }, `${short}, typed`);
  }
  const listed = '("7 days: until closing at 20:00 on the same weekday", "14 days (two weekends)", "From the text, as sent", "At 21:30; never later")';
  for (const none of ['the first', 'two', 'At 21', '7']) assert.equal(parseChoice(lineOf(long, `Leaning: ${none} — short`)).leaningFault, `names "${none}", which is none of its ways ${listed}`);
  // Worded loosely it is known by the short name too, and is no way.
  assert.deepEqual([parseChoice(lineOf(long, 'Leaning to 7 days — short'))].map(read => [read.ways.length, read.leaningFault]), [[4, LOOSE('Leaning to 7 days — short')]]);
  const two = ['7 days: until closing — a', '7 days, then a reminder — b'];
  assert.equal(parseChoice(lineOf(two, 'Leaning: 7 days — short')).leaningFault, 'names "7 days", which fits more than one of its ways ("7 days: until closing", "7 days, then a reminder")');
  // A way that is just those words is the one meant.
  assert.equal(parseChoice(lineOf([...two, '7 days — c'], 'Leaning: 7 days — short')).leaning.way, 'way-3');

  // A leaning kept from an earlier copy needs the way as it was: one reworded round the same short name is another way.
  const run = started(t);
  sends(run, [lineOf(long, 'Leaning: 7 days — short')]);
  assert.deepEqual(leaningIn(run), { way: 'way-1', reason: 'short' });
  const reworded = sends(run, [`Your choice: ${QUESTION} → 7 days: until noon — back sooner | 14 days (two weekends) — more time`]);
  assert.match(warned(reworded).join(''), /named "7 days: until closing at 20:00 on the same weekday" in an earlier copy, and none of its ways reads so now/);
  const bare = started(t);
  sends(bare, [FORM]);
  sends(bare, [`Your choice: ${QUESTION} → Once: for 21 days — back | No limit — out`]);
  assert.equal(leaningIn(bare), undefined);
});

test('an exact leaning written on at the end of the last way is read, after a sentence end, a semicolon or a bare bar only', () => {
  for (const [joined, leaning] of [['. Leaning: Once — short', { way: 'way-2', reason: 'short' }], ['; Leaning: Once — short', { way: 'way-2', reason: 'short' }], ['|Leaning: Once — short', { way: 'way-2', reason: 'short' }],
    [' |**Leaning:** Once — short', { way: 'way-2', reason: 'short' }], ['. No leaning: nobody says', { missing: 'nobody says' }]]) {
    for (const [route, read] of Object.entries(readingsOf(`${BARE.split(' → ')[1]}${joined}`.split(' | ')))) assert.deepEqual([read.ways, read.leaning], [WAYS, leaning], `${joined}, ${route}`);
  }
  for (const joined of ['. Leaning to Once — short', ', leaning: Once — short', ' Leaning: Once — short', '. The shelves are leaning.']) {
    const { ways, leaning } = parseChoice(`${BARE}${joined}`);
    assert.deepEqual([ways[2].brings, leaning], [`${WAYS[2].brings}${joined}`, undefined], joined);
  }
});

test('the words of a part that may be a way after all are always told of: beside a good leaning, one withdrawn, and a document that reads', t => {
  const part = 'Leaning to Once — short';
  const beside = started(t);
  assert.deepEqual(warned(sends(beside, [`${FORM} | ${part}`])), dropped(LOOSE(part)));
  assert.deepEqual([draftOf(beside)[0].ways, leaningIn(beside)], [WAYS, undefined]);
  const withdrawn = started(t);
  assert.deepEqual(warned(sends(withdrawn, [{ risk: QUESTION, tag: 'open', ways: [...WAYS, part], leaning: null }])), dropped(LOOSE(part)));
  const mended = started(t, documentOf(FORM));
  assert.deepEqual(warned(closes(mended, { risks: [`${BARE} | ${part}`] })), dropped(LOOSE(part)), 'the document reads, and the words sent are told of still');
  assert.deepEqual(leaningIn(mended), LEANING);
  const two = started(t, documentOf(`${BARE} | My leaning: Often`));
  assert.deepEqual(warned(closes(two, { risks: [`${BARE} | ${part}`] })), [...dropped(LOOSE(part)), ...dropped(LOOSE('My leaning: Often'))]);
});

test('a later step may send a leaning without the ways: it is read against the run\'s latest copy, and one of no recorded choice is told of', t => {
  const name = riskOf(FORM).choice;
  const TWICE = { way: 'way-3', reason: 'asked for' };
  for (const [sent, expected] of [
    [{ risk: QUESTION, tag: 'open', leaning: { way: 'Twice', reason: 'asked for' } }, TWICE],
    [{ risk: QUESTION, tag: 'open', leaning: { way: 'way-3', reason: 'asked for' } }, TWICE],
    [{ risk: 'How many renewals?', tag: 'open', choice: name, leaning: { way: 'Twice', reason: 'asked for' } }, TWICE],
    [{ risk: QUESTION, tag: 'open', choice: 'made-up', leaning: { missing: 'nobody says' } }, { missing: 'nobody says' }],
    [{ risk: QUESTION, tag: 'open', leaning: null }, undefined],
    [{ risk: QUESTION, tag: 'open', choice: name, leaning: null }, undefined],
    [`Your choice: ${QUESTION} → Leaning: Twice — asked for`, TWICE],
    [{ risk: `Your choice: ${QUESTION}`, tag: 'open', change: 'Leaning: Twice — asked for' }, TWICE],
    [{ risk: `Your choice: ${QUESTION} → Leaning: Twice — asked for`, tag: 'open' }, TWICE],
    [`Your choice: ${QUESTION} → No leaning: nobody says`, { missing: 'nobody says' }],
  ]) {
    const run = started(t);
    closes(run, { risks: [FORM] });
    const result = toGate(run, { risks: [sent] });
    const where = JSON.stringify(sent);
    const held = readState(run).node_summaries.review.risks;
    assert.deepEqual(held.map(each => [each.choice, each.ways, each.leaning, each.change]), [[name, WAYS, expected, undefined]], where);
    assert.deepEqual(runChoices(readState(run)).map(each => each.leaning), [expected], where);
    assert.deepEqual(warned(result), [], where);
    assert.equal(linesOf(result, `note: kept the ways of the choice "${QUESTION}" at node_summaries.review.risks[0]`).length, 1, where);
  }
  // A way that is none of the recorded ones is warned of as ever.
  const wrong = started(t);
  closes(wrong, { risks: [FORM] });
  assert.match(warned(toGate(wrong, { risks: [{ risk: QUESTION, tag: 'open', leaning: { way: 'Often', reason: 'r' } }] })).join(), /names "Often", which is none of its ways/);
  // Nothing to read it against: said, and the item is the open risk it reads as.
  const alone = started(t);
  const result = sends(alone, [{ risk: 'Who is told?', tag: 'open', leaning: { way: 'Twice', reason: 'r' } }]);
  assert.deepEqual(warned(result), ['warning: choice-leaning-dropped:draft — the leaning of the choice "Who is told?" comes without the ways, and this run has recorded no such choice, so it is left out and the item is an open risk nobody is asked. '
    + `Send node_summaries.draft.risks again with the ways along, as "${CHOICE_FORM}"`]);
  assert.equal(Object.hasOwn(draftOf(alone)[0], 'leaning'), false);
  // Without a leaning, a later step's item of the same words is the plain risk it was.
  const plain = started(t);
  closes(plain, { risks: [FORM] });
  toGate(plain, { risks: [{ risk: QUESTION, tag: 'open' }] });
  assert.equal(readState(plain).node_summaries.review.risks[0].ways, undefined);
  // The step that holds the choice may send the leaning alone too.
  const own = started(t);
  sends(own, [FORM]);
  sends(own, [`Your choice: ${QUESTION} → Leaning: Twice — asked for`]);
  assert.deepEqual(leaningIn(own), TWICE);
});

test('a line of the person\'s change that is not done outlives the reason of the leaning', () => {
  const words = count => 'the next reader waits '.repeat(count).trim();
  const asked = [1, 2, 3].map(at => ({ gate: GATE, line: at, text: `- Line ${at} ${words(4)}`, result: 'not_done', reason: words(3) }));
  const checkpoint = {
    node: GATE, kind: 'approval', ask: 'Publish it?', headline: 'Drafted.', closed: [], review: [], risks: { open: [] }, decisions: { operator: { count: 0 } }, asked,
    recommended: { option: null, reason: 'a choice is open' }, options: [{ id: 'go', label: 'Publish', effect: 'continue', consequence: 'Publishes it.' }],
  };
  const others = Array.from({ length: 5 }, (_, at) => ({ choice: `c${at}`, question: `Other ${at} ${words(6)}?`, ways: WAYS }));
  const ask = leaning => choicePicker(checkpoint, 'rich', { choices: [{ choice: 'a', question: QUESTION, ways: WAYS, ...(leaning ? { leaning } : {}) }, ...others], past: 'p', explained: 'e' }).question;
  const undone = text => text.split('\n').filter(line => line.startsWith('- Line ')).length;
  let shortened = 0;
  for (let at = 1; at < 40; at += 1) {
    const leaning = { way: 'way-2', reason: words(at) };
    const question = ask(leaning);
    const best = undone(ask({ way: 'way-2', reason: 'x' }));
    assert.ok(question.length <= 1800);
    if (question.includes(words(at))) assert.equal(undone(question), best, `a reason of ${at} parts`);
    else if (undone(question) === best) shortened += 1;
    assert.match(question, /^Leaning: Once[.,]/m);
  }
  assert.ok(shortened > 0);
});

test('a leaning that cannot be used goes with one warning that says what to write, and the choice stays', t => {
  for (const [part, cause] of [
    ['Leaning: Three times — it is fair', `names "Three times", which is none of its ways ${ALL}`],
    ['Leaning: Once', 'names "Once" and gives no reason'],
    ['Leaning: Once —', 'names "Once" and gives no reason'],
    ['No leaning:', 'says there is none, and not what is missing to lean to one'],
    ['Leaning: Once — a | Leaning: Twice — b', 'is given twice'],
  ]) {
    const sent = started(t);
    assert.deepEqual(warned(sends(sent, [`${BARE} | ${part}`])), dropped(cause), part);
    assert.deepEqual([draftOf(sent)[0].ways, leaningIn(sent)], [WAYS, undefined]);
    const lifted = started(t, documentOf(`${BARE} | ${part}`));
    assert.deepEqual(warned(closes(lifted)), dropped(cause), `${part}, lifted`);
    assert.deepEqual([draftOf(lifted)[0].ways, leaningIn(lifted)], [WAYS, undefined]);
  }
});

test('a leaning left out is kept by the words of its way, through a new order, and goes with a warning when the way is reworded', t => {
  const run = started(t);
  sends(run, [FORM]);
  const same = sends(run, [{ risk: QUESTION, tag: 'open' }]);
  assert.deepEqual([leaningIn(run), warned(same)], [LEANING, []], 'ways left out come back with it');
  const kept = sends(run, [`Your choice: ${QUESTION} → Once — it is back within 42 days | No limit — a book can stay out`]);
  assert.deepEqual(leaningIn(run), { way: 'way-1', reason: LEANING.reason });
  assert.deepEqual(linesOf(kept, 'note: kept the leaning'), [`note: kept the leaning of the choice "${QUESTION}" at node_summaries.draft.risks[0], which this write left out`]);
  const reworded = sends(run, [`Your choice: ${QUESTION} → One time — it is back | No limit — a book can stay out`]);
  assert.deepEqual(warned(reworded), dropped('named "Once" in an earlier copy, and none of its ways reads so now ("One time", "No limit")'));
  assert.equal(leaningIn(run), undefined, 'never another way');
});

test('an id that stood for another way in the run\'s record is not guessed at', t => {
  const run = started(t);
  sends(run, [FORM]);
  const result = sends(run, [{ risk: QUESTION, tag: 'open', ways: ['Once — back soon', 'No limit — out long'], leaning: LEANING }]);
  assert.deepEqual(warned(result), dropped('names way-2, which is "Once" in the run\'s record and "No limit" here'));
  assert.equal(leaningIn(run), undefined);
});

test('a later step that copies the choice without its leaning keeps it, and one that leans otherwise is what the checkpoint shows', t => {
  const run = started(t);
  closes(run, { risks: [FORM] });
  toGate(run, { risks: [`Your choice: ${QUESTION} → Twice — back | Once — back sooner`] });
  assert.deepEqual(runChoices(readState(run))[0].leaning, { way: 'way-2', reason: LEANING.reason });
  const other = started(t);
  closes(other, { risks: [FORM] });
  toGate(other, { risks: [`${BARE} | Leaning: Twice — most readers need it`] });
  assert.deepEqual(runChoices(readState(other))[0].leaning, { way: 'way-3', reason: 'most readers need it' });
});

test('the closing write takes the leaning its document gives, onto a copy that has none; one sent in the same write stands', t => {
  const lifted = started(t, documentOf(FORM));
  closes(lifted);
  assert.deepEqual(leaningIn(lifted), LEANING);
  const held = started(t, documentOf(FORM));
  const result = closes(held, { risks: [BARE] });
  assert.deepEqual([leaningIn(held), warned(result)], [LEANING, []]);
  const mended = started(t, documentOf(FORM));
  assert.deepEqual(warned(closes(mended, { risks: [`${BARE} | Leaning: Once`] })), [], 'the document says it after all');
  assert.deepEqual(leaningIn(mended), LEANING);
  const sent = started(t, documentOf(FORM));
  closes(sent, { risks: [`${BARE} | Leaning: Twice — most readers need it`] });
  assert.deepEqual(leaningIn(sent), { way: 'way-3', reason: 'most readers need it' });
});

test('a step that runs again and leans the other way, or no way now, is recorded as its document says', t => {
  const again = (form, summary = {}) => {
    const run = started(t, documentOf(FORM));
    closes(run);
    toGate(run);
    const revised = verb(['gate-revise', `--state=${run.state}`, `--node=${GATE}`, '--option=send-back'], { note: 'Ask the readers' });
    assert.equal(revised.code, 0, revised.stderr);
    says(run, documentOf(form));
    return { run, result: closes(run, summary) };
  };
  const twice = `${BARE} | Leaning: Twice — readers asked for it`;
  const typed = { risks: [{ risk: QUESTION, tag: 'open' }] };
  // With no risks sent, and with the choice sent without its leaning: both only keep the old one.
  for (const summary of [{}, typed]) {
    const { run, result } = again(twice, summary);
    assert.deepEqual(leaningIn(run), { way: 'way-3', reason: 'readers asked for it' });
    assert.deepEqual(warned(result), []);
    assert.deepEqual(linesOf(result, 'note: took the leaning'), [`note: took the leaning of the choice "${QUESTION}" from outputs/draft.md, which says it now`]);
    assert.deepEqual(leaningIn(again(NONE, summary).run), { missing: 'nobody has said how long readers wait' });
  }
  assert.deepEqual(leaningIn(again(BARE).run), LEANING, 'a document that says neither takes nothing away');
  const bad = again(`${BARE} | Leaning: Often — why not`);
  assert.deepEqual([leaningIn(bad.run), warned(bad.result)], [undefined, dropped(`names "Often", which is none of its ways ${ALL}`)]);
});

test('the question says it above what else is offered; the ways keep their order, none is recommended, and going on leaves the choice open', t => {
  const plain = JSON.parse(briefOf(atGate(t, BARE), '--ask', '--picker=rich').split('\n\n{')[1].replace(/^/, '{'));
  for (const [form, line] of [[FORM, 'Leaning: Once, because the next reader waits less.'], [NONE, 'No leaning: nobody has said how long readers wait.']]) {
    const run = atGate(t, form);
    const asked = JSON.parse(briefOf(run, '--ask', '--picker=rich').split('\n\n{')[1].replace(/^/, '{'));
    const text = asked.questions[0].question;
    assert.ok(text.includes(`Nothing is recommended: each way is an answer, and this checkpoint is asked again after it.\n${QUESTION}\n${line}\n`), text);
    assert.equal(text.replace(`${line}\n`, ''), plain.questions[0].question, 'nothing else changes');
    assert.deepEqual(asked.questions[0].options, plain.questions[0].options);
    assert.ok(briefOf(run, '--details').includes(form), 'More details holds the line whole');
    lands(run, { nodes: { [GATE]: { status: 'completed' } }, node_summaries: { [GATE]: { decisions: [{ option: 'publish-draft' }] } } });
    const left = readState(run).node_summaries[GATE].decisions.find(item => item.choice);
    assert.deepEqual([left.left_open, left.way, left.as_recommended], [true, undefined, undefined]);
  }
});

test('a reason opens small after "because" only where its first word is no name, and a full stop is never doubled', () => {
  const said = reason => leaningSentence({ ways: WAYS, leaning: { way: 'way-2', reason } });
  assert.equal(said('The queue is long.'), 'Leaning: Once, because the queue is long.');
  assert.equal(said('Anna asked for it'), 'Leaning: Once, because Anna asked for it.');
  assert.equal(leaningSentence({ ways: WAYS }), null);
});

test('on a crowded question the reason goes first and the text says where it is; a labels-only tool shows it whole', () => {
  const reason = `the next reader waits less, ${'and nobody has to ask at the desk, '.repeat(12)}as today`;
  const others = Array.from({ length: 8 }, (_, at) => ({ choice: `choice-${at}`, question: `${'What happens to a book that nobody collects in time, '.repeat(2)}case ${at}?`, ways: WAYS }));
  const checkpoint = {
    node: GATE, kind: 'approval', headline: 'Drafted.', ask: 'Publish?', next: null, closed: [], review: [], risks: { open: [] }, decisions: { operator: { count: 0 } },
    recommended: { option: null, reason: 'a choice is open' },
    options: [{ id: 'go', label: 'Publish', effect: 'continue', consequence: 'Publishes it.', recommended: false }, { id: 'stop', label: 'Stop', effect: 'stop', recommended: false }],
  };
  const ask = (profile, leaning, rest = others) => choicePicker(checkpoint, profile, { choices: [{ choice: 'choice-a', question: QUESTION, ways: WAYS, leaning }, ...rest], past: 'past', explained: 'explained' }).question;
  const crowded = ask('rich', { way: 'way-2', reason });
  assert.ok(crowded.length <= 1800, String(crowded.length));
  assert.ok(crowded.includes('\nLeaning: Once. The reason is under More details.\n'), crowded);
  for (const each of others) assert.ok(crowded.includes(each.question), 'the other choices are still named');
  assert.ok(ask('rich', { missing: reason }).includes('\nNo leaning: what is missing is under More details.\n'));
  assert.ok(ask('rich', { way: 'way-2', reason }, []).includes(`Leaning: Once, because ${reason}.`), 'whole while there is room, however long');
  assert.ok(ask('plain', { way: 'way-2', reason }).includes(`Leaning: Once, because ${reason}.`));
});

test('a driver reads it typed on the request and the checkpoint, and is asked to explain in line with it', t => {
  for (const [form, leaning] of [[FORM, LEANING], [NONE, { missing: 'nobody has said how long readers wait' }], [BARE, undefined]]) {
    const request = JSON.parse(briefOf(atGate(t, form), '--request'));
    const open = request.context.checkpoint.risks.open.find(risk => risk.choice);
    assert.deepEqual([request.choices[0].leaning, open.leaning], [leaning, leaning]);
    assert.equal(Object.hasOwn(request.choices[0], 'leaning'), leaning !== undefined);
    assert.ok(request.options.every(option => !option.recommended));
    assert.deepEqual([request.choices[0], open].map((each, at) => Object.keys(each).filter(key => !Object.hasOwn([REQUEST_CHOICE, CHECKPOINT_OPEN_RISK][at], key))), [[], []]);
    assert.deepEqual(Object.keys(leaning ?? {}).filter(key => !Object.hasOwn(CHOICE_LEANING, key)), []);
  }
  const target = { target: '--state=s --node=n', patchFile: 'p' };
  const [line] = explainLines([{ choice: 'choice-a', question: QUESTION, ways: WAYS, leaning: LEANING }], target);
  assert.equal(line, `explain: ${QUESTION} — Leaning: Once, because the next reader waits less.`);
});

test('later steps and the dashboard are told the line whole until a person answers, then without the leaning', t => {
  const run = atGate(t);
  const told = () => verb(['prior-context', `--state=${run.state}`]).stdout.split('\n').find(line => line.includes('Your choice:'));
  const shown = () => readDashboard(run).phases.find(phase => phase.id === 'draft').risks;
  assert.ok(told().startsWith(`- open: ${FORM} — choice: `), told());
  assert.deepEqual(shown(), [{ risk: FORM, tag: 'open', change: null, choice: true }]);
  const { choice } = draftOf(run)[0];
  lands(run, { node_summaries: { [GATE]: { decisions: [{ choice, way: 'way-3' }] } } });
  assert.equal(told(), `- resolved: ${BARE} — answered: Twice`);
  assert.deepEqual(shown(), [{ risk: BARE, tag: 'resolved', change: 'answered: Twice' }]);
  assert.deepEqual(leaningIn(run), LEANING, 'the record keeps what the step leaned to');
});
