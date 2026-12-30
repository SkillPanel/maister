import { test } from 'node:test';
import assert from 'node:assert/strict';

import { readDocument } from '../../plugins/maister/skills/workflow-engine/scripts/lib/document-opening.mjs';

// The pure reader of a document's opening and open items.

const CHOICE = 'Your choice: Can a lent book join the queue? → Yes — it waits | No';

test('the first sentence: with a title, without one, from a list item and over two lines', () => {
  const sentence = 'A lent book can be marked as back, and is then yours again.';
  assert.equal(readDocument(`# Spec\n\n## TL;DR\n${sentence} More follows.\n\n## Other\nx`).first, sentence);
  assert.equal(readDocument(`## TL;DR\n${sentence} More.`).first, sentence);
  assert.equal(readDocument(`## TL;DR\n- ${sentence} More.\n- Second.`).first, sentence);
  assert.equal(readDocument('## TL;DR\nA lent book can be\nmarked as back. Then more.\n').first, 'A lent book can be marked as back.');
  assert.equal(readDocument('## TL;DR\r\n> Quoted, e.g. a note 3.5 long. Next.\r\n').first, 'Quoted, e.g. a note 3.5 long.');
  assert.equal(readDocument('## Intro\nx\n\n```\n## TL;DR\nNot it.\n```\n').tldr, null);
  assert.equal(readDocument('# Only a title\n').first, null);
});

test('the left-out line is kept apart and is never the first sentence', () => {
  const read = readDocument('## TL;DR\nLeft out: screens.\n\nYou get a queue.\nLeft out: the old list.\n');
  assert.equal(read.first, 'You get a queue.');
  assert.equal(read.leftOut, 'screens.');
  const only = readDocument('## TL;DR\nLeft out: everything.\n');
  assert.equal(only.first, null);
  assert.equal(only.leftOut, 'everything.');
});

test('open items: a marked choice, a malformed one and the rest are told apart', () => {
  const read = readDocument(`## TL;DR\nYou get it.\n\n## Open Questions / Risks\n- ${CHOICE}\n- Your choice: Keep it? → Yes\n- open: Your choice: Which? → A | B\n- A plain risk. → fix it\n\n## Next\n- Your choice: Elsewhere? → A | B\n`);
  assert.deepEqual(read.choices.map(each => [each.question, each.tag, each.ways.length]),
    [['Can a lent book join the queue?', 'open', 2], ['Which?', 'open', 2], ['Elsewhere?', 'open', 2]]);
  assert.match(read.choices[0].choice, /^choice-can-a-lent-book-join-the-/);
  assert.deepEqual(read.malformed.map(each => each.reason), ['names fewer than two ways']);
  assert.deepEqual(read.items.map(each => each.first), ['A plain risk.']);
});

const OPEN = '## Open Questions / Risks';
const questions = text => readDocument(text).choices.map(each => each.question);
const bothEnds = text => [text, text.replace(/\n/g, '\r\n')];

test('a marked choice is read wherever it stands: any heading or none, a paragraph, a line inside an item, a nested item', () => {
  const question = 'Can a lent book join the queue?';
  for (const [where, text] of [
    ['under its own heading', `# Notes\n\n## Choices still open\n\n${CHOICE}\n`],
    ['with no heading', `${CHOICE}\n\n## TL;DR\nx\n`],
    ['under a third-level heading', `## Plan\n\n### Step 1\n- ${CHOICE}\n`],
    ['numbered', `## How it works\n1. It waits.\n2. ${CHOICE}\n`],
    ['a paragraph in the right section', `${OPEN}\n\n${CHOICE}\n`],
    ['on a line inside an item', `${OPEN}\n- Nobody measured the waits → affects the queue.\n  ${CHOICE}\n`],
    ['after a hard break', `${OPEN}\n- Nobody measured the waits.  \n  ${CHOICE}\n`],
    ['in an item\'s second paragraph', `${OPEN}\n- Nobody measured the waits.\n\n  ${CHOICE}\n`],
    ['in a nested item', `${OPEN}\n- Nobody measured the waits.\n  - ${CHOICE}\n`],
    ['wrapped over two lines', `## Next\n${CHOICE.replace(' → ', ' →\n')}\n`],
  ]) for (const each of bothEnds(text)) {
    const { choices, malformed } = readDocument(each);
    assert.deepEqual(choices.map(one => [one.question, one.ways.map(way => way.way)]), [[question, ['Yes', 'No']]], where);
    assert.deepEqual(malformed, [], where);
  }
  assert.deepEqual(questions(`## Next\n${CHOICE}\nYour choice: Which? → A | B\n`), [question, 'Which?'], 'two lines of one paragraph are two choices');
});

test('what stands before a marked line in an open item stays an ordinary item', () => {
  const read = readDocument(`${OPEN}\n- Nobody measured the waits.\n  ${CHOICE}\n- A plain risk.\n`);
  assert.deepEqual(read.items.map(each => each.text), ['Nobody measured the waits.', 'A plain risk.']);
});

test('nothing becomes a choice by accident: code, a quotation, a table, a comment, a template and words in a sentence', () => {
  for (const heading of ['## Next', OPEN]) for (const [what, body] of [
    ['a fenced block', `\`\`\`\n${CHOICE}\n\`\`\``],
    ['a fenced block in an item', `- So:\n  \`\`\`\n  ${CHOICE}\n  \`\`\``],
    ['an indented block', `Text.\n\n    ${CHOICE}`],
    ['inline code', `- \`${CHOICE}\``],
    ['a quotation', `> ${CHOICE}`],
    ['a quotation with a list', `> - ${CHOICE}`],
    ['a table', `| Line | Read |\n|---|---|\n| Your choice: Keep it? → Yes / No | no |`],
    ['a comment', `<!-- ${CHOICE} -->`],
    ['a comment over lines', `<!--\n${CHOICE}\n-->`],
    ['a template', 'Your choice: <question>? → <way> — <what it changes> | <way B> — <what it changes>'],
    ['a template in brackets', '- Your choice: [question]? → [way] | [way B]'],
    ['words in a sentence', `The page says ${CHOICE}`],
  ]) for (const each of bothEnds(`${heading}\n\n${body}\n`)) {
    const { choices, malformed } = readDocument(each);
    assert.deepEqual([choices, malformed], [[], []], `${what} under ${heading}`);
  }
});

test('under another heading a marked line that is no choice is told of only when it asks a question', () => {
  const read = readDocument('## What you are approving\n- **Your choice:** nothing is left to choose.\n- Your choice: nothing is left to choose; the plan follows your answers.\n\nYour choice: Keep it? → Yes\n');
  assert.deepEqual(read.choices, []);
  assert.deepEqual(read.malformed.map(each => [each.text, each.reason]), [['Your choice: Keep it? → Yes', 'names fewer than two ways']]);
  assert.deepEqual(readDocument(`${OPEN}\n- Your choice: nothing is left to choose.\n`).malformed.map(each => each.reason), ['names no ways'], 'in its own section as before');
});

test('one question marked twice in a document is one choice, as the open items word it', () => {
  const other = 'Your choice: Can a lent book join the queue? → Always | Never';
  for (const text of [`## Next\n${other}\n\n${OPEN}\n- ${CHOICE}\n`, `${OPEN}\n- ${CHOICE}\n\n## Next\n${other}\n`]) {
    assert.deepEqual(readDocument(text).choices.map(each => each.ways.map(way => way.way)), [['Yes', 'No']]);
  }
  assert.deepEqual(readDocument(`${OPEN}\n- ${CHOICE}\n\n## Next\nYour choice: Can a lent book join the queue?\n`).malformed, [], 'nor is it told of again');
  assert.deepEqual(readDocument(`${OPEN}\n- resolved: ${CHOICE}\n\n## Next\n${other}\n`).choices.map(each => each.tag), ['resolved']);
});

// ---------------------------------------------------------------------------
// The check on a document: the faults of an opening and of open items, and the
// one warning and one mend a closing write prints.

import fs from 'node:fs';
import path from 'node:path';
import { FIXTURES, freeze, readState, scratch, verb, write } from '../helpers.mjs';
import { choiceName } from '../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs';
import { codeNames, documentFaults, itemFaults, openingFaults } from '../../plugins/maister/skills/workflow-engine/scripts/lib/document-opening.mjs';

const opening = sentence => openingFaults(readDocument(`## TL;DR\n${sentence}\n`));
const items = (lines, context) => itemFaults(readDocument(`## TL;DR\nYou get it.\n\n## Open Questions / Risks\n${lines.map(line => `- ${line}`).join('\n')}\n`), context);

test('an opening that must warn: code, a path, a call, an opening word and nothing there', () => {
  for (const sentence of [
    'Add `returnBook(list, id)` beside the list.', 'Call returnBook(list, id) now.', 'Call save(id) now.', 'Use lendBook here.', 'The flag is_lent is set.',
    'See src/books.mjs for it.', 'Edit package.json first.', 'Run ./run.sh now.', 'Look in /usr/local/bin for it.', 'Open node.js files.',
    'Install phpMyAdmin and reMarkable.', 'Ask Anna(34) first.',
  ]) assert.match(opening(sentence).join(';'), /names code/, sentence);
  assert.deepEqual(codeNames('Add `returnBook(list, id)` beside lendBook in src/books.mjs and is_lent.'), ['returnBook(list, id)', 'lendBook', 'src/books.mjs']);
  assert.deepEqual(opening('**No**, the list stays.'), ['the TL;DR opens with "No"; open with what the person gets']);
  assert.match(opening('Mostly compliant: two gaps.')[0], /opens with "Mostly"/);
  assert.match(opening('No books are lost.')[0], /opens with "No"/);
  assert.match(opening('Yes, it can be planned.')[0], /opens with "Yes"/);
  assert.deepEqual(openingFaults(readDocument('# Only\n')), ['there is nothing under TL;DR; open with one plain sentence saying what the person gets']);
  assert.match(openingFaults(readDocument('## TL;DR\nLeft out: all.\n'))[0], /nothing under TL;DR/);
});

test('an opening that must not warn: plain pairs, numbers, versions, addresses, product spellings and formats', () => {
  const plain = [
    'You get book(s), box(es) and child(ren) to read (yours).', 'You read and/or write, his/her way, on/off, read/write, client/server and Settings/Books.',
    'The test/staging site and Build/test times and docs/tests stay.', 'It runs 24/7, 1/2 of it, from 19/12/2026 or 2026-12-19, at 80 km/h for $5/month, A/B with TCP/IP, 3000 mAh and 5 kWh.',
    'Version 3.2.0-beta.18 and v2.1 ship.', 'See https://example.com/docs/src/index.html, www.example.com/docs, Booking.com and me@example.com.',
    'Link [the guide](src/guide.md) opens.', 'You get Node.js and Vue.js support.', 'iPhone, iPad, iPadOS, iOS, macOS, tvOS, eBay, jQuery, GitHub, YouTube, JavaScript, PostgreSQL, mySQL, LaTeX and TL;DR work.',
    'A report.pdf, books.csv and a .csv file open.', 'C++, C#, .NET and ASP.NET code works, as does /maister:run, _emphasis_, __bold__ and *stars*.',
    'A read-only, well-known list.',
  ];
  for (const sentence of plain) assert.deepEqual(opening(sentence), [], sentence);
});

test('an opening passes with longer words, a quoted button name, abbreviations and any layout', () => {
  for (const word of ['No-show', 'None', 'Nothing', 'Not', 'Now', 'North', 'Yesterday', 'Mostly-offline']) assert.deepEqual(opening(`${word} is kept for you.`), [], word);
  assert.deepEqual(opening('“No” now keeps the book.'), []);
  assert.deepEqual(opening('You get a list, e.g. a short one, i.e. no more, etc. and 3.5 pages. Then more.'), []);
  assert.equal(readDocument('## TL;DR\nYou get e.g. a list, 3.5 long.\n').first, 'You get e.g. a list, 3.5 long.');
  for (const text of ['# Title\n\n## TL;DR\nYou get it.\n', '## TL;DR\nYou get it.\n', '## TL;DR\n- You get it.\n', '## TL;DR\n> You get it.\n', '## TL;DR\nYou get\nit.\n', '## TL;DR\r\nYou get it.\r\n',
    '```\n## TL;DR\nNo.\n```\n\n## TL;DR\nYou get it.\n']) assert.deepEqual(openingFaults(readDocument(text)), [], text);
});

test('open items: each fault, and every item that passes', () => {
  const warned = [
    'It is not yet chosen whether lent books queue.', 'We have not been asked whether to merge.', 'Confirm at this checkpoint.', 'Your call.', 'Up to you.', 'You decide.',
    'This needs your decision.', 'To be decided.', 'It is undecided.', 'TBD', 'Should it queue or wait?', 'A reader who has not yet chosen a book.',
  ];
  for (const line of warned) assert.match(items([line])[0] ?? '', /reads like a choice nobody has made/, line);
  const record = { steps: [{ id: 'specification', title: 'Specification' }, { id: 'gap-analysis', title: 'Gap analysis' }], recorded: ['Slow reports are accepted'], choices: [
    { choice: choiceName('Can a lent book queue?'), names: [choiceName('Can a lent book queue?')], question: 'Can a lent book queue?', state: 'answered', answer: 'Yes' },
    { choice: choiceName('Show the old list?'), names: [choiceName('Show the old list?')], question: 'Show the old list?', state: 'left-open' },
  ] };
  const passes = [
    'You can go up to your limit.', 'Undecidedness is not an issue here.', 'Ask your callers.', 'Does the list load?', 'A late or lost book stays listed.',
    'Should it queue or wait? → the specification asks it', 'Not yet chosen whether to queue. → Gap analysis settles it', 'It is not yet chosen. → decided in gap-analysis',
    'later: your call on tone', 'follow-up: up to you', 'trade-off: you decide', 'stop: undecided', 'resolved: your call', 'Your call is resolved.', 'The tone is answered. Up to you.',
    'Slow reports are accepted, you decide.', 'Can a lent book queue or not?', 'Show the old list, or hide it?',
    'Your choice: Show the old list? → Yes | No',
  ];
  for (const line of passes) assert.deepEqual(items([line], record), [], line);
  // The answered marked choice and a malformed one are faults; a left-open one may stay marked.
  const answered = readDocument('## Open Questions / Risks\n- Your choice: Can a lent book queue? → Yes | No\n- Your choice: Keep it? → Yes\n- Your choice: Show the old list? → Yes | No\n');
  assert.deepEqual(itemFaults(answered, record), [
    '"Your choice: Keep it? → Yes" is marked as your choice but names fewer than two ways',
    'it still calls "Can a lent book queue?" open, and the answer is "Yes"',
  ]);
});

// The write: a step's closing write prints one warning a document and one mend.

const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const BAD = '# Draft\n\n## TL;DR\nAdd `returnBook(list, id)` beside the list.\n';
const GOOD = '# Draft\n\n## TL;DR\nA lent book can be marked as back.\n';
const WARNING = 'warning: document-opening: outputs/draft.md: the TL;DR\'s first sentence names code (returnBook(list, id)); say what the person gets in plain words';

function checking(t, text, kind = 'document') {
  const run = scratch(t);
  const dir = path.join(run.dir, '..', '..', 'definitions');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'checking.yml'), `${fs.readFileSync(REVISE, 'utf8')}${kind === null ? '' : `document_kinds:\n  draft: {doc: ${kind}}\n`}`);
  fs.copyFileSync(path.join(FIXTURES, 'definitions/revise.md'), path.join(dir, 'checking.md'));
  freeze(run, { definition: path.join(dir, 'checking.yml') });
  if (text !== null) {
    fs.mkdirSync(path.join(run.dir, 'outputs'), { recursive: true });
    fs.writeFileSync(path.join(run.dir, 'outputs/draft.md'), text);
  }
  return run;
}

const closeDraft = (run, extra = {}) => write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'S.' } }, ...extra });
const lines = result => result.stdout.split('\n').filter(line => line.startsWith('warning: document-opening:') || line.startsWith('mend: '));

test('a closing write prints one warning a document and the mend once, before the next line, and exits as before', t => {
  const run = checking(t, BAD);
  const result = closeDraft(run);
  assert.equal(result.code, 0, result.stderr);
  const printed = lines(result);
  assert.equal(printed.length, 2, result.stdout);
  assert.equal(printed[0], WARNING);
  assert.match(printed[1], /^mend: correct each document named above once, now, or send it once to the agent that wrote it, then go on: it is not checked again and nothing waits on it\. Record a choice you mark among that step's risks\. When a question is printed below, run its ask again: call after the mend and ask what that prints$/);
  assert.ok(result.stdout.indexOf(printed[1]) < result.stdout.indexOf('next:'), result.stdout);
  assert.equal(fs.readFileSync(path.join(run.dir, 'outputs/draft.md'), 'utf8'), BAD, 'the document is not touched');
});

test('faults of one document are joined, and a note is checked for its opening only', t => {
  const text = '## TL;DR\nNo, see src/books.mjs.\n\n## Open Questions / Risks\n- Should it queue or wait?\n';
  const run = checking(t, text);
  const [line] = lines(closeDraft(run));
  assert.match(line, /: the TL;DR opens with "No"; open with what the person gets; also the TL;DR's first sentence names code \(src\/books\.mjs\); say what the person gets in plain words; also "Should it queue or wait\?" reads like a choice nobody has made; write it as "Your choice: <question>\? → <way> — <what it changes> \| <way> — <what it changes> \| Leaning: <way> — <why>", or say which later step settles it$/);
  const note = lines(closeDraft(checking(t, text, 'note')));
  assert.equal(note.length, 2);
  assert.doesNotMatch(note[0], /reads like a choice/);
  assert.deepEqual(documentFaults(text, 'note').length, 2);
});

test('nothing is printed for a plain document, an undeclared one or a missing one, and nothing is refused', t => {
  assert.deepEqual(lines(closeDraft(checking(t, GOOD))), []);
  assert.deepEqual(lines(closeDraft(checking(t, BAD, null))), []);
  const missing = closeDraft(checking(t, null));
  assert.equal(missing.code, 0, missing.stderr);
  assert.deepEqual(lines(missing), []);
});

test('a second write is silent, and a step a revise re-ran is checked again when it closes again', t => {
  const run = checking(t, BAD);
  assert.equal(lines(closeDraft(run)).length, 2);
  const again = write(run, { node_summaries: { draft: { summary: 'Again.' } } });
  assert.deepEqual(lines(again), []);
  assert.deepEqual(lines(closeDraft(run)), [], 'a write that completes nothing prints nothing');
  write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.' } } });
  const revised = verb(['gate-revise', `--state=${run.state}`, '--node=review-approval', '--option=send-back'], { note: 'Tighten the intro' });
  assert.equal(revised.code, 0, revised.stderr);
  assert.equal(readState(run).workflow.nodes.draft.status, 'pending');
  const second = closeDraft(run);
  assert.equal(lines(second).length, 2, second.stdout);
});

// Openings made up after the kinds of document a run writes: a specification
// and a plan that open with code, a report and a brief that open plainly.
test('a specification and a plan that open with code are warned about, a report and a brief that open plainly are not', t => {
  const opened = {
    spec: 'Put `pauseLoan(id)` next to `startLoan` in `lib/loans.mjs`: a paused loan stops counting its days.',
    plan: 'Two task groups, tests first: `pauseLoan`, then the pause button on the loan page.',
    report: 'The library and its app have no way to pause a loan. One reader in five asked for it.',
    brief: 'Give readers a pause button beside each loan. A paused loan stops counting its days.',
  };
  const said = Object.fromEntries(Object.entries(opened).map(([name, first]) => {
    const result = closeDraft(checking(t, `# Loans\n\n## TL;DR\n${first}\n\n## Open Questions / Risks\n- Readers may forget a paused loan. → a reminder later\n`));
    assert.equal(result.code, 0, result.stderr);
    return [name, lines(result)];
  }));
  assert.match(said.spec[0], /names code \(pauseLoan\(id\), startLoan, lib\/loans\.mjs\)/);
  assert.match(said.plan[0], /names code \(pauseLoan\)/);
  assert.deepEqual([said.report, said.brief], [[], []]);
});

test('a project\'s own workflow with no declared kind is never warned, and the same documents are once an overlay declares them', t => {
  const home = path.join(FIXTURES, 'custom-workflow');
  for (const declared of [false, true]) {
    const run = scratch(t, { type: 'release-audit' });
    const dir = path.join(run.root, '.maister', 'workflows');
    fs.cpSync(home, dir, { recursive: true });
    const overlay = path.join(dir, 'checked.overlay.yml');
    fs.writeFileSync(overlay, 'extends: release-audit\ndocument_kinds:\n  intake: {brief: document}\n  report: {summary: note}\n');
    freeze(run, { definition: path.join(dir, 'release-audit.yml'), overlays: declared ? [overlay] : [], inputs: { release: '1.0' } });
    const bad = '## TL;DR\nNo, see `src/books.mjs`.\n\n## Open Questions / Risks\n- Should it queue or wait?\n- Your choice: Keep the list?\n';
    for (const file of ['intake/brief.md', 'outputs/audit-summary.md']) {
      fs.mkdirSync(path.dirname(path.join(run.dir, file)), { recursive: true });
      fs.writeFileSync(path.join(run.dir, file), bad);
    }
    const close = (ids, more = {}) => lines(write(run, { nodes: Object.fromEntries(ids.map(id => [id, { status: 'completed', ...more }])), node_summaries: Object.fromEntries(ids.map(id => [id, { summary: 'S.' }])) }));
    const intake = close(['intake'], { values: { needs_security: false, risk_level: 'low' } });
    write(run, { nodes: { 'license-scan': { status: 'completed' }, 'dependency-scan': { status: 'completed' }, 'security-scan': { status: 'skipped' } }, node_summaries: { 'license-scan': { summary: 'S.', risks: [CHOICE] } } });
    // Its own checkpoint asks a choice a step recorded, declared kinds or not.
    const request = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=triage', '--request']).stdout);
    assert.deepEqual([request.choices.length, request.context.checkpoint.recommended.option], [1, null]);
    write(run, { nodes: { triage: { status: 'completed' } }, node_summaries: { triage: { decisions: [{ option: 'proceed' }] } } });
    write(run, { nodes: { 'deep-audit': { status: 'completed' } }, node_summaries: { 'deep-audit': { summary: 'S.' } } });
    const report = close(['report']);
    assert.deepEqual([intake.length, report.length], declared ? [2, 2] : [0, 0]);
    if (declared) {
      assert.match(intake[0], /^warning: document-opening: intake\/brief\.md: .*is marked as your choice but names no ways.*reads like a choice/);
      assert.doesNotMatch(report[0], /choice/, 'a note is checked for its opening alone');
    }
  }
});
