import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE, FIXTURES, codexEngine, freeze, readDashboard, readState, run as runScript, scratch, suspendingEngine, variantRoot } from '../helpers.mjs';
import { asksForAll, namedIn } from '../../plugins/maister/skills/workflow-engine/scripts/lib/browser-scenarios.mjs';
import { askedAt, earlierAt, earlierAtClose, longNote, replyLines, unfinishedLines, withReplies } from '../../plugins/maister/skills/workflow-engine/scripts/lib/change-replies.mjs';
import { detailsPicker, earlierSentence, moreDetails, richPicker } from '../../plugins/maister/skills/workflow-engine/scripts/lib/checkpoint.mjs';
import { runChoices } from '../../plugins/maister/skills/workflow-engine/scripts/lib/open-choices.mjs';
import { noteInline, noteLines } from '../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs';

// A change a person asks for is read line by line: the note keeps its lines,
// the step it sends back is asked each and replies to each, and the next
// checkpoint shows both. The run is the review loop of `gate-revise.test.mjs`.

const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const GATE = 'review-approval';
const THREE = 'Tighten the intro\n\n  Fix section 2  \r\nAdd a price list';

function call(args, stdin, engine = ENGINE) {
  const result = runScript(engine, args, stdin);
  assert.equal(result.code, 0, result.stderr);
  return result;
}

const lands = (run, patch) => call(['write-state', `--state=${run.state}`], patch);
const revise = (run, note, { node = GATE, option = 'send-back' } = {}) =>
  call(['gate-revise', `--state=${run.state}`, `--node=${node}`, `--option=${option}`], { note });
const warnings = result => result.stderr.split('\n').filter(line => line.startsWith('warning: ')).map(line => line.slice(9));
const codes = result => warnings(result).map(line => line.split(':')[0]).filter(code => code.startsWith('change-') || code.startsWith('revise-'));
const checkpointOf = (run, node = GATE) => JSON.parse(call(['gate-brief', `--state=${run.state}`, `--node=${node}`, '--checkpoint']).stdout);
const questionOf = (run, ...flags) => JSON.parse(call(['gate-brief', `--state=${run.state}`, `--node=${GATE}`, '--ask', '--picker=rich', ...flags]).stdout.split('\n\n').slice(1).join('\n\n')).questions[0].question;
const repliesOf = (run, node = 'draft') => readState(run).node_summaries[node].change_replies;

/** The draft completed, with `replies` when given. */
function draft(run, replies, more = {}) {
  return lands(run, {
    nodes: { draft: { status: 'completed', values: { needs_figures: false } } },
    node_summaries: { draft: { summary: 'Drafted the guide.', ...(replies === undefined ? {} : { change_replies: replies }), ...more } },
  });
}

/** What stands between the draft and the checkpoint, completed. */
function onToGate(run) {
  lands(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } });
  return lands(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed the draft.' } } });
}

function atGate(t, orchestrator = {}, definition = REVISE) {
  const run = scratch(t);
  freeze(run, { definition, orchestrator });
  draft(run);
  onToGate(run);
  return run;
}

function sentBack(t, note = THREE, definition = REVISE) {
  const run = atGate(t, {}, definition);
  revise(run, note);
  return run;
}

const continues = (run, gate, option) => lands(run, { nodes: { [gate]: { status: 'completed' } }, node_summaries: { [gate]: { decisions: [{ option, answered_by: 'dana' }] } } });

// ---------------------------------------------------------------------------
// the lines
// ---------------------------------------------------------------------------

test('a note is its lines: trimmed, empty ones dropped, any line break, numbered only when there are several', () => {
  assert.deepEqual(noteLines(THREE), ['Tighten the intro', 'Fix section 2', 'Add a price list']);
  assert.deepEqual([noteLines(' \n\r\n'), noteLines(null), noteLines('a\rb')], [[], [], ['a', 'b']]);
  assert.equal(noteInline('One point.'), 'One point.');
  assert.equal(noteInline(THREE), '1. Tighten the intro 2. Fix section 2 3. Add a price list');
});

test('the record keeps the lines, and the steps that run again read them numbered', t => {
  const run = sentBack(t);
  assert.equal(readState(run).node_summaries[GATE].decisions[0].note, 'Tighten the intro\nFix section 2\nAdd a price list');
  const text = call(['prior-context', `--state=${run.state}`]).stdout;
  assert.ok(text.includes('Note, one point per line:\n1. Tighten the intro\n2. Fix section 2\n3. Add a price list\n\n`draft` replies to every line'), text);
  const shown = JSON.stringify(readDashboard(run));
  assert.ok(shown.includes('1. Tighten the intro 2. Fix section 2 3. Add a price list'));
});

test('a one-line note reads as it always did', t => {
  const run = sentBack(t, 'Tighten the intro; fix section 2');
  assert.equal(readState(run).node_summaries[GATE].decisions[0].note, 'Tighten the intro; fix section 2');
  assert.match(call(['prior-context', `--state=${run.state}`]).stdout, /^Note: Tighten the intro; fix section 2$/m);
});

test('a note past the limits is recorded whole, warned of, and shown cut with what is left out counted', t => {
  const run = atGate(t);
  const long = 'x'.repeat(1500);
  const note = [long, ...Array.from({ length: 22 }, (_, index) => `Point ${index + 2}`)].join('\n');
  const result = revise(run, note);
  assert.deepEqual(codes(result), ['revise-note-long']);
  assert.match(result.stderr, /has 23 lines, and a checkpoint lists the first 20, and runs past 1000 characters in line 1,/);
  assert.equal(readState(run).node_summaries[GATE].decisions[0].note, note);
  const brief = call(['node-brief', `--state=${run.state}`, '--node=draft']).stdout;
  assert.ok(brief.includes(`asked: 1. ${long}\n`) && brief.includes('asked: 23. Point 23\n'), 'the step is asked all of it');
  draft(run, Array.from({ length: 23 }, (_, index) => ({ line: index + 1, result: 'done' })));
  onToGate(run);
  const { asked, asked_more: more } = checkpointOf(run);
  assert.equal(asked.length, 20);
  assert.equal(more, 3);
  assert.ok(asked[0].text.length <= 1000);
  const [, left] = /… \((\d+) more characters in the run's record\)$/.exec(asked[0].text);
  assert.equal(asked[0].text.indexOf('…') + Number(left), 1500, 'what is shown and what is left out are the whole line');
  assert.match(questionOf(run), /^You asked for 23 changes: 20 done, 3 not listed\.$/m);
  assert.deepEqual(longNote(Array.from({ length: 20 }, () => 'y'.repeat(1000)).join('\n')), [], 'at the limits nothing is said');
});

test('the browser checks read a note line by line: a no on one line never reaches the next', () => {
  assert.equal(asksForAll('The header is not\nrun all scenarios again'), true);
  assert.equal(asksForAll('Do not run all scenarios again\nFix the header'), false);
  const scenarios = [{ number: '1', title: 'Borrow a book' }, { number: '2', title: 'Return a book late' }, { number: '3', title: 'Search the shelf' }];
  assert.deepEqual(namedIn('Fix the header\nScenario 2 again\nsearch the shelf', scenarios).map(each => each.number), ['2', '3']);
});

// ---------------------------------------------------------------------------
// the replies
// ---------------------------------------------------------------------------

test('only the step sent back is asked, line by line, with how to reply', t => {
  const run = sentBack(t);
  const brief = call(['node-brief', `--state=${run.state}`, '--node=draft']).stdout;
  assert.deepEqual(brief.split('\n').filter(line => line.startsWith('asked: ')), ['asked: 1. Tighten the intro', 'asked: 2. Fix section 2', 'asked: 3. Add a price list']);
  assert.match(brief, /^replies: record node_summaries\.draft\.change_replies on the closing write, one entry for each of the 3 lines above/m);
  const review = call(['node-brief', `--state=${run.state}`, '--node=review']).stdout;
  assert.doesNotMatch(review, /^(asked|replies): /m);
  const fresh = scratch(t);
  freeze(fresh, { definition: REVISE });
  assert.doesNotMatch(call(['node-brief', `--state=${fresh.state}`, '--node=draft']).stdout, /^(asked|replies): /m);
});

test('a reply to every line lands without a word, and the checkpoint asked again carries each', t => {
  const run = sentBack(t);
  const result = draft(run, [{ line: 1, result: 'done', reason: 'The intro is two sentences now.' }, { line: 3, result: 'not_done', reason: 'The review step writes the prices.' }, { line: 2, result: 'partly', reason: 'One table is left.' }]);
  assert.deepEqual(codes(result), []);
  onToGate(run);
  const asked = [
    { line: 1, text: 'Tighten the intro', result: 'done', reason: 'The intro is two sentences now.' },
    { line: 2, text: 'Fix section 2', result: 'partly', reason: 'One table is left.' },
    { line: 3, text: 'Add a price list', result: 'not_done', reason: 'The review step writes the prices.' },
  ];
  const checkpoint = checkpointOf(run);
  assert.deepEqual(checkpoint.asked, asked);
  assert.equal(Object.hasOwn(checkpoint, 'asked_more'), false);
  const question = questionOf(run);
  assert.ok(question.includes([
    'You asked for 3 changes: 1 done, 1 partly done, 1 not done:',
    '- Fix section 2: partly done — One table is left.',
    '- Add a price list: not done — The review step writes the prices.',
    '- Tighten the intro: done — The intro is two sentences now.',
  ].join('\n')), question);
  assert.ok(questionOf(run, '--details').includes('- 1. Tighten the intro — done — The intro is two sentences now.\n- 2. Fix section 2 — partly done — One table is left.'));
});

test('a line with no reply is warned of when the step completes, and the checkpoint says so without filling it in', t => {
  const run = sentBack(t);
  const result = draft(run, [{ line: 2, result: 'done', reason: 'Section 2 has its table.' }]);
  assert.deepEqual(codes(result), ['change-reply-missing']);
  assert.match(result.stderr, /draft completed with no reply to lines 1, 3 of the change asked at review-approval/);
  assert.equal(repliesOf(run).length, 1);
  // A later write may still send what was left out.
  assert.deepEqual(codes(lands(run, { node_summaries: { draft: { change_replies: [{ line: 1, result: 'done', reason: 'It is shorter.' }] } } })), []);
  onToGate(run);
  assert.deepEqual(checkpointOf(run).asked.map(item => item.result), ['done', 'done', undefined]);
  assert.match(questionOf(run), /^You asked for 3 changes: 2 done, 1 without a reply:\n- Add a price list: the step did not say\n- Tighten the intro: done — It is shorter\.\n- Fix section 2: done — Section 2 has its table\.$/m);

  const silent = sentBack(t, 'One point');
  assert.deepEqual(codes(draft(silent)), ['change-reply-missing'], 'a step that sends no summary key at all is told too');
});

test('a reply the writer cannot use is left out with a warning, a reason missing or too long is said, and no write is refused', t => {
  const run = sentBack(t);
  const result = draft(run, [
    { line: 1, result: 'done', reason: 'It is shorter.' }, { line: 1, result: 'not_done', reason: 'no' }, { line: 9, result: 'done' }, 'all of it',
    { line: 2, result: 'finished' }, { line: 3, result: 'not_done', reason: 'word '.repeat(100) },
  ]);
  assert.deepEqual(codes(result).sort(), ['change-reply-missing', 'change-reply-no-line', 'change-reply-no-line', 'change-reply-reason-long', 'change-reply-repeated', 'change-reply-result']);
  const [first, third, ...rest] = repliesOf(run);
  assert.deepEqual([first, rest], [{ line: 1, result: 'done', reason: 'It is shorter.', gate: GATE, revision: 1 }, []]);
  assert.ok(third.reason.length <= 300 && third.reason.endsWith('word…'));
  const bare = lands(run, { node_summaries: { draft: { change_replies: [{ line: 2, result: 'partly' }] } } });
  assert.deepEqual(codes(bare), ['change-reply-reason-missing']);
  assert.deepEqual(repliesOf(run).map(each => each.line), [1, 2, 3], 'kept, in line order');
  assert.deepEqual(codes(lands(run, { node_summaries: { draft: { change_replies: 'done' } } })), ['change-reply-unread']);
  assert.equal(repliesOf(run).length, 3);
});

test('a done line says what is different: asked for in the brief, warned of when missing, and listed after what was not done', t => {
  const run = sentBack(t, 'One\nTwo\nThree\nFour\nFive');
  assert.match(call(['node-brief', `--state=${run.state}`, '--node=draft']).stdout, /^replies: .*"result": "done", "reason": "[^"]+"\}; result is done, partly, not_done, each with a "reason" of at most 300 characters: for done what is different now/m);
  const result = draft(run, [
    { line: 1, result: 'done', reason: 'It has three parts.' }, { line: 2, result: 'done' }, { line: 3, result: 'not_done', reason: 'Another step does it.' },
    { line: 4, result: 'done', reason: 'It has a title.' }, { line: 5, result: 'done', reason: 'It is gone.' },
  ]);
  assert.deepEqual(codes(result), ['change-reply-reason-missing']);
  assert.match(result.stderr, /the reply to line 2 in \S+ is done with no reason; say what is different now in a write/);
  onToGate(run);
  assert.ok(questionOf(run).includes([
    'You asked for 5 changes: 4 done, 1 not done (+1 more under More details):',
    '- Three: not done — Another step does it.', '- One: done — It has three parts.', '- Four: done — It has a title.', 'Next',
  ].join('\n')), questionOf(run));

  // Done with nothing said is counted, and the line closes on it.
  const bare = sentBack(t);
  draft(bare, [1, 2, 3].map(line => ({ line, result: 'done' })));
  onToGate(bare);
  assert.match(questionOf(bare), /^You asked for 3 changes: 3 done\.\nNext/m);
});

test('when the room is short the done lines give way before a line not done', () => {
  const line = (at, result) => ({ line: at, text: `Change ${at} ${'of the guide '.repeat(8)}`.trim(), result, reason: 'word '.repeat(58).trim() });
  const checkpoint = {
    version: 1, kind: 'gate', node: GATE, header: 'Review', ask: 'Approve it?', headline: `Wrote ${'the whole guide and '.repeat(40)}the index.`, progress: { checkpoint: 1, checkpoints_max: 1, node: 1, nodes_total: 2 },
    next: { title: 'Publish' }, review: [], closed: [], recommended: { option: 'on', reason: 'nothing open' }, risks: {}, run: { dir: '/work/.maister/tasks/guide/x' },
    decisions: { operator: { count: 0, given: 0, items: [] }, run: [], default: [] }, options: [{ id: 'on', label: 'Continue', effect: 'continue', recommended: true, consequence: 'Runs Publish.' }],
    asked: [line(1, 'done'), line(2, 'done'), line(3, 'partly')],
  };
  const { question } = richPicker(checkpoint);
  assert.match(question, /^- Change 3 /m);
  assert.match(question, /^You asked for 3 changes: 2 done, 1 partly done \(\+[12] more under More details\):$/m);
});

/** A checkpoint asked again with three open risks of `size` words each and the lines `asked`. */
const crowded = (asked, size) => ({
  version: 1, kind: 'gate', node: GATE, header: 'Review', ask: 'Approve it?', headline: 'Wrote the guide.', progress: { checkpoint: 1, checkpoints_max: 1, node: 1, nodes_total: 2 },
  next: { title: 'Publish' }, review: [], closed: [], recommended: { option: 'on', reason: 'nothing open' }, run: { dir: '/work/.maister/tasks/guide/x' },
  risks: { open: ['First', 'Second', 'Third'].map(name => ({ risk: `${name} risk ${'goes on '.repeat(size)}`.trim() })) },
  decisions: { operator: { count: 0, given: 0, items: [] }, run: [], default: [] }, options: [{ id: 'on', label: 'Continue', effect: 'continue', recommended: true, consequence: 'Runs Publish.' }],
  asked,
});
const LINES = [
  { line: 1, text: 'Tighten the intro', result: 'done', reason: 'It has one paragraph now.' }, { line: 2, text: 'Fix section 2', result: 'done', reason: 'It names both prices.' },
  { line: 3, text: 'Add a price list', result: 'not_done', reason: `Nobody has given the prices${' yet, and so on'.repeat(12)}.` },
];

test('a line not done outlasts the second and third open risk, and loses its reason before the first', () => {
  const beside = richPicker(crowded(LINES, 62)).question;
  assert.match(beside, /^You asked for 3 changes: 2 done, 1 not done \(\+2 more under More details\):\n- Add a price list: not done — Nobody /m);
  assert.match(beside, /^- First risk /m);
  assert.doesNotMatch(beside, /^- Third risk /m);

  const tight = richPicker(crowded(LINES, 185)).question;
  assert.match(tight, /^You asked for 3 changes: 2 done, 1 not done \(\+2 more, and why, under More details\):\n- Add a price list: not done\n/m);
  assert.match(tight, /^- First risk /m);
});

test('More details keeps a line not done wherever the person wrote it, and lets the done ones go', () => {
  for (const size of [62, 120, 185]) {
    const checkpoint = crowded(LINES, size);
    const { question } = detailsPicker(checkpoint, richPicker(checkpoint), 'briefs/x.md');
    assert.ok(question.length <= 1800, String(question.length));
    assert.match(question, /^- (3\. )?Add a price list(:| —) not done/m, `${size}: ${question}`);
    assert.doesNotMatch(question, /under More details/);
  }
});

test('a reply from another step, or with no change asked, is left out with a warning', t => {
  const run = sentBack(t);
  assert.deepEqual(codes(lands(run, { node_summaries: { review: { change_replies: [{ line: 1, result: 'done' }] } } })), ['change-reply-unasked']);
  assert.equal(repliesOf(run, 'review'), undefined);
  const fresh = scratch(t);
  freeze(fresh, { definition: REVISE });
  assert.deepEqual(codes(draft(fresh, [{ line: 1, result: 'done' }])), ['change-reply-unasked']);
  onToGate(fresh);
  const checkpoint = checkpointOf(fresh);
  assert.equal(Object.hasOwn(checkpoint, 'asked') || Object.hasOwn(checkpoint, 'asked_more'), false, 'a run nobody sent back carries neither key');
  assert.doesNotMatch(questionOf(fresh), /You asked for/);
});

test('a second change is answered afresh: a reply to the first is never read as one to it', t => {
  const run = sentBack(t);
  draft(run, [1, 2, 3].map(line => ({ line, result: 'done' })));
  onToGate(run);
  revise(run, 'Cut it by half\nName the author');
  assert.deepEqual(codes(draft(run)), ['change-reply-missing']);
  onToGate(run);
  assert.deepEqual(checkpointOf(run).asked, [{ line: 1, text: 'Cut it by half' }, { line: 2, text: 'Name the author' }]);
  lands(run, { node_summaries: { draft: { change_replies: [{ line: 2, result: 'done' }] } } });
  assert.deepEqual(repliesOf(run), [{ line: 2, result: 'done', gate: GATE, revision: 2 }]);
});

const PARTLY = { line: 1, result: 'partly', reason: 'The review corrects the summary next.' };
const NOT_YET = { line: 2, result: 'not_done', reason: 'The review step writes the prices.' };
const review = (run, replies) => {
  lands(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } });
  return lands(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.', ...(replies ? { change_replies: replies } : {}) } } });
};

test('a later step is told what is left of a line, and its reply is the one the next checkpoint shows', t => {
  const run = sentBack(t, 'Tighten the intro\nAdd a price list\nFix section 2');
  draft(run, [PARTLY, NOT_YET, { line: 3, result: 'done', reason: 'Section 2 has its table.' }]);
  const brief = call(['node-brief', `--state=${run.state}`, '--node=review']).stdout.split('\n');
  assert.deepEqual(brief.filter(line => line.startsWith('unfinished: ')), [
    'unfinished: 1. Tighten the intro — partly, by draft: The review corrects the summary next.',
    'unfinished: 2. Add a price list — not_done, by draft: The review step writes the prices.',
  ]);
  assert.match(brief.find(line => line.startsWith('replies: ')), /add node_summaries\.review\.change_replies .*\{"line":1,"gate":"review-approval","result":"done"/);
  assert.doesNotMatch(call(['node-brief', `--state=${run.state}`, '--node=publish']).stdout, /^unfinished: /m, 'a step past the checkpoint is told nothing');
  const result = review(run, [{ line: 1, gate: GATE, result: 'done', reason: 'Intro and summary are two sentences each.' }, { line: 2, result: 'partly', reason: 'Two of five prices.' }]);
  assert.deepEqual(codes(result), []);
  assert.deepEqual(repliesOf(run, 'review'), [
    { line: 1, result: 'done', reason: 'Intro and summary are two sentences each.', gate: GATE, revision: 1, attempt: 2 },
    { line: 2, result: 'partly', reason: 'Two of five prices.', gate: GATE, revision: 1, attempt: 2 },
  ]);
  assert.deepEqual(checkpointOf(run).asked, [
    { line: 1, text: 'Tighten the intro', result: 'done', reason: 'Intro and summary are two sentences each.' },
    { line: 2, text: 'Add a price list', result: 'partly', reason: 'Two of five prices.' },
    { line: 3, text: 'Fix section 2', result: 'done', reason: 'Section 2 has its table.' },
  ]);
  assert.deepEqual(codes(lands(run, { node_summaries: { review: { change_replies: repliesOf(run, 'review') } } })), [], 'its own replies sent again as recorded land as they are');
  assert.equal(repliesOf(run, 'review').length, 2);
});

test('a line stays done, and one short of done keeps its result, beside a later step\'s reason for less', t => {
  const run = sentBack(t, 'Tighten the intro\nAdd a price list\nFix section 2');
  draft(run, [{ line: 1, result: 'done', reason: 'It is shorter.' }, { line: 2, result: 'partly', reason: 'Two prices.' }, { line: 3, result: 'done' }]);
  const locked = { result: 'not_done', reason: 'The page is locked.' };
  const result = review(run, [{ line: 1, ...locked }, { line: 2, result: 'not_done', reason: 'Not mine.' }, { line: 3, result: 'partly', reason: 'Not all.' }]);
  assert.deepEqual(codes(result), ['change-reply-behind', 'change-reply-behind'], 'and nobody is reminded of a line the last step spoke to');
  assert.match(result.stderr, /the reply to line 1 in \S+ says not_done, and draft already recorded that line as done: the line stays done and this reply is kept beside it\. If the line no longer holds, say so as an open risk$/m);
  const asked = [
    { line: 1, text: 'Tighten the intro', result: 'done', reason: 'It is shorter.', also: locked },
    { line: 2, text: 'Add a price list', result: 'partly', reason: 'Two prices.', also: { result: 'not_done', reason: 'Not mine.' } },
    { line: 3, text: 'Fix section 2', result: 'done', also: { result: 'partly', reason: 'Not all.' } },
  ];
  assert.deepEqual(checkpointOf(run).asked, asked);
  assert.deepEqual(JSON.parse(call(['gate-brief', `--state=${run.state}`, `--node=${GATE}`, '--request']).stdout).asked, asked);
  const question = questionOf(run);
  assert.match(question, /^You asked for 3 changes: 2 done, 1 partly done:$/m);
  assert.match(question, /^- Tighten the intro: done — It is shorter\. A later step said not done — The page is locked\.$/m);
  assert.match(question, /^- Add a price list: partly done — Two prices\. A later step said not done — Not mine\.$/m);
  assert.match(question, /^- Fix section 2: done\. A later step said partly done — Not all\.$/m, 'a done line with no reason of its own is listed for it');
  assert.match(moreDetails(checkpointOf(run)), /^- 1\. Tighten the intro — done — It is shorter\. A later step said not done — The page is locked\.$/m);
  assert.deepEqual(codes(lands(run, { node_summaries: { review: { change_replies: repliesOf(run, 'review') } } })), [], 'sent again as recorded it is warned of no more');
});

test('a later step\'s less on a done line needs a reason, and a second done stays out unless it answers one', t => {
  const run = sentBack(t, 'Tighten the intro');
  draft(run, [{ line: 1, result: 'done', reason: 'It is shorter.' }]);
  const silent = review(run, [{ line: 1, result: 'not_done' }]);
  assert.deepEqual(codes(silent), ['change-reply-reason-missing', 'change-reply-behind']);
  assert.match(silent.stderr, /was left out: it says not_done with no reason, and draft already recorded that line as done\. Only a reply that says why is kept beside a done line, so send it again with its reason\. If the line no longer holds, say so as an open risk$/m);
  const plain = [{ line: 1, text: 'Tighten the intro', result: 'done', reason: 'It is shorter.' }];
  assert.deepEqual(checkpointOf(run).asked, plain);
  const send = reply => lands(run, { node_summaries: { review: { change_replies: [{ line: 1, ...reply }] } } });
  assert.match(send({ result: 'done', reason: 'Mine too.' }).stderr, /was left out: it says done, and draft already recorded that line as done$/m);
  assert.deepEqual(checkpointOf(run).asked, plain);
  send({ result: 'partly', reason: 'Not all.' });
  assert.deepEqual(checkpointOf(run).asked, [{ ...plain[0], also: { result: 'partly', reason: 'Not all.' } }]);
  assert.deepEqual(codes(send({ result: 'done', reason: 'All of it now.' })), [], 'the step that said less takes it back');
  assert.deepEqual(checkpointOf(run).asked, [{ ...plain[0], reason: 'All of it now.' }]);
});

test('a step after the one that said less says done again, and that reply stands alone', t => {
  const run = atGate(t);
  continues(run, GATE, 'publish-draft');
  publishes(run);
  revise(run, 'Use the new title', { node: LAST, option: 'redo-draft' });
  draft(run, [{ line: 1, result: 'done', reason: 'On the cover.' }]);
  review(run, [{ line: 1, result: 'not_done', reason: 'The page is locked.' }]);
  assert.deepEqual(checkpointOf(run).asked, [{ line: 1, text: 'Use the new title', result: 'done', reason: 'On the cover.', also: { result: 'not_done', reason: 'The page is locked.' } }]);
  continues(run, GATE, 'publish-draft');
  assert.deepEqual(codes(publishes(run, [{ line: 1, result: 'done', reason: 'Everywhere.' }])), []);
  assert.deepEqual(checkpointOf(run, LAST).asked, [{ line: 1, text: 'Use the new title', result: 'done', reason: 'Everywhere.' }]);
});

test('a line approved as done is listed no more, so a later step that says less is told to raise a risk', t => {
  const run = approvedUnfinished(t);
  const result = publishes(run, [{ line: 3, gate: GATE, result: 'not_done', reason: 'The table is gone.' }]);
  assert.match(result.stderr, /the reply to line 3 in \S+ was left out: it says not_done, draft already recorded that line as done, and no checkpoint to come lists it\. If it no longer holds, say so as an open risk$/m);
  assert.deepEqual(repliesOf(run, 'publish') ?? [], []);
  const all = sentBack(t, 'Tighten the intro');
  draft(all, [{ line: 1, result: 'done', reason: 'It is shorter.' }]);
  review(all);
  continues(all, GATE, 'publish-draft');
  assert.match(publishes(all, [{ line: 1, gate: GATE, result: 'not_done', reason: 'It grew.' }]).stderr, /^warning: change-reply-unasked: .* If a line of an earlier change no longer holds, say so as an open risk$/m);
});

test('the last step before the checkpoint is warned once of a line that still reads as an earlier step left it', t => {
  const run = sentBack(t, 'Tighten the intro\nAdd a price list');
  assert.deepEqual(codes(draft(run, [PARTLY, NOT_YET])), []);
  const result = review(run);
  assert.deepEqual(codes(result), ['change-reply-stale']);
  assert.match(result.stderr, /change-reply-stale:review — of the change asked at review-approval, line 1 still reads partly, as draft left it; line 2 still reads not_done, as draft left it\. .*send nothing/);
  assert.deepEqual(codes(lands(run, { node_summaries: { review: { headline: 'Reviewed.' } } })), []);
  const all = sentBack(t, 'Tighten the intro');
  draft(all, [{ line: 1, result: 'done', reason: 'It is shorter.' }]);
  assert.deepEqual(codes(review(all)), []);
});

test('a later step\'s reply is no reply to the next change, nor once that step is skipped or run again', t => {
  const run = sentBack(t, 'Tighten the intro\nAdd a price list');
  draft(run, [PARTLY, NOT_YET]);
  review(run, [{ line: 1, result: 'done', reason: 'All of it.' }]);
  revise(run, 'Cut it by half\nName the author');
  draft(run, [{ line: 1, result: 'partly', reason: 'Half is cut.' }]);
  review(run);
  assert.deepEqual(checkpointOf(run).asked, [{ line: 1, text: 'Cut it by half', result: 'partly', reason: 'Half is cut.' }, { line: 2, text: 'Name the author' }], 'the reply to the first change is not read');
  const at = (status, attempt) => ({
    workflow: { nodes: {
      a: { kind: 'direct', needs: [], status: 'completed', attempt: 2 },
      b: { kind: 'direct', needs: ['a'], status, attempt },
      g: { kind: 'gate', needs: ['b'], status: 'pending', attempt: 2, reruns: { back: 'a' } },
    } },
    node_summaries: {
      a: { change_replies: [{ line: 1, result: 'partly', reason: 'Half.', gate: 'g', revision: 1 }] },
      b: { change_replies: [{ line: 1, result: 'done', reason: 'All.', gate: 'g', revision: 1, attempt: 2 }] },
      g: { decisions: [{ option: 'back', by: 'operator', attempt: 1, reruns: 'a', note: 'x', at: '2026-01-05T09:00:00Z' }] },
    },
  });
  assert.equal(askedAt(at('completed', 2), 'g').asked[0].reason, 'All.');
  assert.equal(askedAt(at('completed', 3), 'g').asked[0].reason, 'Half.', 'run again');
  assert.equal(askedAt(at('skipped', 2), 'g').asked[0].reason, 'Half.', 'skipped');
});

test('a second change sent from another checkpoint leaves no reply of a step it ran again', t => {
  const run = atGate(t);
  continues(run, GATE, 'publish-draft');
  lands(run, { nodes: { publish: { status: 'completed' } }, node_summaries: { publish: { summary: 'Published.' } } });
  revise(run, 'Use the new title', { node: 'final-approval', option: 'redo-draft' });
  draft(run, [{ line: 1, result: 'partly', reason: 'Only on the cover.' }]);
  review(run, [{ line: 1, result: 'done', reason: 'Everywhere.' }]);
  revise(run, 'Shorten it');
  draft(run, [{ line: 1, result: 'done', reason: 'Half as long.' }]);
  review(run);
  continues(run, GATE, 'publish-draft');
  lands(run, { nodes: { publish: { status: 'completed' } }, node_summaries: { publish: { summary: 'Published again.' } } });
  const [line] = checkpointOf(run, 'final-approval').asked;
  assert.equal(line.text, 'Use the new title');
  assert.notEqual(line.reason, 'Everywhere.');
});

// ---------------------------------------------------------------------------
// a line approved while it was not done
// ---------------------------------------------------------------------------

const LAST = 'final-approval';
const publishes = (run, replies, status = 'completed') => lands(run, { nodes: { publish: { status } }, node_summaries: { publish: { summary: 'Published.', ...(replies ? { change_replies: replies } : {}) } } });
const lastQuestion = run => JSON.parse(call(['gate-brief', `--state=${run.state}`, `--node=${LAST}`, '--ask', '--picker=rich']).stdout.split('\n\n').slice(1).join('\n\n')).questions[0].question;
const unfinishedIn = (run, node) => call(['node-brief', `--state=${run.state}`, `--node=${node}`]).stdout.split('\n').filter(line => line.startsWith('unfinished'));

/** The review loop with a last checkpoint that may also send the publishing step back alone. */
function republishing(t) {
  const definition = path.join(path.dirname(scratch(t).state), 'republish.yml');
  fs.writeFileSync(definition, fs.readFileSync(REVISE, 'utf8').replace(/\r\n/g, '\n')
    .replace('      redo-draft: {effect: revise, reruns: draft}\n', all => `${all}      redo-publish: {effect: revise, reruns: publish}\n`)
    .replace('redo-draft: "Redo the draft"', all => `${all}, redo-publish: "Publish again"`));
  fs.copyFileSync(REVISE.replace(/yml$/, 'md'), definition.replace(/yml$/, 'md'));
  return definition;
}

/** The run with "Tighten the intro." partly done and "Add a price list" not, approved like that. */
function approvedUnfinished(t, definition) {
  const run = sentBack(t, 'Tighten the intro.\nAdd a price list\nFix section 2', definition);
  draft(run, [PARTLY, NOT_YET, { line: 3, result: 'done', reason: 'Section 2 has its table.' }]);
  review(run);
  continues(run, GATE, 'publish-draft');
  return run;
}

test('a line approved while not done is shown to a later step, and the next checkpoint says once what became of it', t => {
  const run = approvedUnfinished(t);
  assert.deepEqual(unfinishedIn(run, 'publish'), [
    'unfinished: 1. Tighten the intro. — partly, by draft: The review corrects the summary next.',
    'unfinished: 2. Add a price list — not_done, by draft: The review step writes the prices.',
  ]);
  const result = publishes(run, [{ line: 1, gate: GATE, result: 'done', reason: 'Intro and summary are short.' }, { line: 2, gate: GATE, result: 'partly', reason: 'Two of five prices.' }]);
  assert.deepEqual(codes(result), []);
  const earlier = [
    { gate: GATE, line: 1, text: 'Tighten the intro.', before: 'partly', result: 'done', reason: 'Intro and summary are short.' },
    { gate: GATE, line: 2, text: 'Add a price list', before: 'not_done', result: 'partly', reason: 'Two of five prices.' },
  ];
  assert.deepEqual(checkpointOf(run, LAST).asked_earlier, earlier);
  assert.equal(checkpointOf(run, LAST).asked, undefined);
  const request = JSON.parse(call(['gate-brief', `--state=${run.state}`, `--node=${LAST}`, '--request']).stdout);
  assert.deepEqual(request.asked_earlier, earlier);
  assert.match(lastQuestion(run), /^Changes not finished when you approved them:\n- Add a price list: now partly done — Two of five prices\.\n- Tighten the intro: now done — Intro and summary are short\.$/m);
  assert.deepEqual(checkpointOf(run, LAST).asked_earlier, earlier, 'a second brief says the same');
});

test('a line nobody spoke to since is not called done, and the session is reminded once', t => {
  const run = approvedUnfinished(t);
  const result = publishes(run);
  assert.deepEqual(codes(result), ['change-reply-stale']);
  assert.match(result.stderr, /change-reply-stale:publish — of the change approved unfinished at review-approval, line 1 still reads partly, as draft left it; line 2 .*"gate":"review-approval"/);
  assert.deepEqual(codes(lands(run, { node_summaries: { publish: { headline: 'Published.' } } })), []);
  const question = lastQuestion(run);
  assert.match(question, /^- Tighten the intro: was left partly done, and no later step has said it is done$/m);
  assert.match(question, /^- Add a price list: was left not done, and no later step has said it is done$/m);
});

test('a later step that says less than what was approved is not said to have been silent', t => {
  const run = approvedUnfinished(t);
  const result = publishes(run, [{ line: 1, gate: GATE, result: 'not_done', reason: 'The page is locked.' }]);
  assert.deepEqual(codes(result), ['change-reply-stale']);
  assert.match(result.stderr, /approved unfinished at review-approval, line 2 still reads/, 'the reminder is for the line nobody spoke to alone');
  assert.deepEqual(checkpointOf(run, LAST).asked_earlier[0], { gate: GATE, line: 1, text: 'Tighten the intro.', before: 'partly', also: { result: 'not_done', reason: 'The page is locked.' } });
  assert.match(lastQuestion(run), /^- Tighten the intro: was left partly done\. A later step said not done — The page is locked\.$/m);
});

test('an earlier reply with no reason ends in a full stop before the step is asked to reply again', t => {
  const run = approvedUnfinished(t, republishing(t));
  publishes(run, [{ line: 1, gate: GATE, result: 'done' }]);
  revise(run, 'Use the new title', { node: LAST, option: 'redo-publish' });
  assert.match(unfinishedIn(run, 'publish')[0], /; publish said done before it ran again\. Reply again if that still holds$/);
});

test('a line said done before its step ran again is told as that: the reply is kept, never read as done now, and gone once the step replies or is skipped', t => {
  const run = approvedUnfinished(t, republishing(t));
  publishes(run, [{ line: 1, gate: GATE, result: 'done', reason: 'Intro and summary are short.' }]);
  revise(run, 'Use the new title', { node: LAST, option: 'redo-publish' });
  assert.deepEqual(unfinishedIn(run, 'publish')[0], 'unfinished: 1. Tighten the intro. — partly, by draft: The review corrects the summary next.; publish said done before it ran again: Intro and summary are short. Reply again if that still holds');
  const result = publishes(run, [{ line: 1, gate: LAST, result: 'done', reason: 'The title is new.' }]);
  assert.deepEqual(codes(result), ['change-reply-stale'], 'the step is reminded of a reply it gave before it ran again');
  assert.deepEqual(repliesOf(run, 'publish').map(each => [each.gate, each.result, each.attempt]), [[GATE, 'done', 1], [LAST, 'done', undefined]]);
  const [line] = checkpointOf(run, LAST).asked_earlier;
  assert.deepEqual(line, { gate: GATE, line: 1, text: 'Tighten the intro.', before: 'partly', also: { result: 'done', reason: 'Intro and summary are short.', run_again: true } });
  const words = 'was left partly done. A later step called it done before it ran again, and has said nothing newer since. It said: Intro and summary are short.';
  assert.ok(lastQuestion(run).includes(`- Tighten the intro: ${words}\n`), lastQuestion(run));
  assert.equal(earlierSentence(line), `say under Follow-ups, in these words: the change "Tighten the intro" ${words}`);
  publishes(run, [{ line: 1, gate: GATE, result: 'done', reason: 'Still short.' }]);
  assert.deepEqual(checkpointOf(run, LAST).asked_earlier[0], { gate: GATE, line: 1, text: 'Tighten the intro.', before: 'partly', result: 'done', reason: 'Still short.' });
});

test('a reply from before a re-run is told by its own result', () => {
  const said = also => earlierSentence({ gate: 'g', line: 1, text: 'One', before: 'not_done', also });
  const was = 'say under Follow-ups, in these words: the change "One" was left not done. A later step';
  assert.equal(said({ result: 'partly', reason: 'Half.', run_again: true }), `${was} left it partly done before it ran again, and has said nothing newer since. It said: Half.`);
  assert.equal(said({ result: 'not_done', run_again: true }), `${was} said it was not done before it ran again, and has said nothing newer since.`);
  assert.equal(said({ result: 'done', run_again: true }), `${was} called it done before it ran again, and has said nothing newer since.`);
});

test('an answer to an open choice between the change and the approval changes nothing', t => {
  const run = sentBack(t, 'Tighten the intro');
  draft(run, [PARTLY], { risks: [{ risk: 'How long is a book held?', tag: 'open', ways: [{ way: 'One week', brings: 'short' }, { way: 'Two weeks', brings: 'long' }] }] });
  review(run);
  const [open] = runChoices(readState(run));
  lands(run, { node_summaries: { [GATE]: { decisions: [{ choice: open.choice, question: open.question, words: 'Two weeks', answered_by: 'dana' }] } } });
  continues(run, GATE, 'publish-draft');
  const kept = readState(run).node_summaries[GATE].decisions;
  assert.deepEqual(kept.map(item => item.option ?? item.answer), ['send-back', 'Two weeks', 'publish-draft']);
  publishes(run, [{ line: 1, gate: GATE, result: 'done', reason: 'It is short.' }]);
  assert.equal(checkpointOf(run, LAST).asked_earlier[0].result, 'done');
});

test('the write that answers the last open choice says once which lines are short of done, and its then: line leads on whatever is sent', t => {
  const WAYS = [{ way: 'Yes', brings: 'it waits' }, { way: 'No', brings: 'it stays' }];
  const risks = ['May a lent book be queued?', 'Who looks at it?'].map(risk => ({ risk, tag: 'open', ways: WAYS }));
  const asking = 'who looks was not named, so it is asked at this checkpoint';
  const waiting = () => {
    const run = sentBack(t, 'Tighten the intro\nSay who looks at it');
    draft(run, [{ line: 1, result: 'done', reason: 'It is short.' }, { line: 2, result: 'partly', reason: asking }], { risks });
    review(run);
    return run;
  };
  const pick = (run, at) => call(['write-state', `--state=${run.state}`, '--next'],
    { node_summaries: { [GATE]: { decisions: [{ choice: runChoices(readState(run))[at].choice, way: 'way-1', answered_by: 'dana' }] } } }).stdout.split('\n');
  const replyIn = lines => lines.filter(line => line.startsWith('reply: '));

  const run = waiting();
  assert.deepEqual(replyIn(pick(run, 0)), [], 'another choice is still open');
  const last = pick(run, 1);
  assert.deepEqual(replyIn(last), ['reply: line 1 "Tighten the intro" stands as done — It is short. Only when these answers leave that reason out of date, send node_summaries.draft.change_replies '
    + '[{"line":1,"result":"done","reason":"<what is different now>"}], which replaces it; otherwise send nothing and go on', `reply: line 2 "Say who looks at it" stands as partly done — ${asking}. Only when these answers finish it, send node_summaries.draft.change_replies `
    + '[{"line":2,"result":"done","reason":"<what is different now>"}]; otherwise send nothing and go on']);
  assert.doesNotMatch(last.join('\n'), /"questions"/, 'the question is built after the reply');
  const then = last.findLast(line => line.trim() !== '');
  // The engine prints a path with forward slashes on Windows too.
  assert.equal(then, `then: node-brief --state=${run.state.replaceAll('\\', '/')} --node=${GATE}`);

  // Nothing sent: the printed call leads on to the question, and no later write says it again.
  const onward = call(then.slice('then: '.length).split(' ')).stdout;
  assert.match(onward, /"question": "Done: .*partly done — who looks was not named/);
  assert.doesNotMatch(onward, /^reply: /m);
  assert.match(questionOf(run), /^- Say who looks at it: partly done — who looks was not named/m);
  assert.deepEqual(replyIn(lands(run, { node_summaries: { review: { headline: 'Reviewed.' } } }).stdout.split('\n')), []);

  // Sent: the closed step's reply lands beside its others, and the next question says it.
  assert.deepEqual(codes(lands(run, { node_summaries: { draft: { change_replies: [{ line: 2, result: 'done', reason: 'The team lead looks at it.' }] } } })), []);
  assert.deepEqual(repliesOf(run).map(each => each.result), ['done', 'done']);
  assert.match(questionOf(run), /^You asked for 2 changes: 2 done:$/m);
  assert.match(questionOf(run), /^- Say who looks at it: done — The team lead looks at it\.$/m);
});

test('the line that asks for a reply again names the last step that spoke, whose done leaves nothing that says less', t => {
  const WAYS = [{ way: 'Yes', brings: 'it waits' }, { way: 'No', brings: 'it stays' }];
  const run = sentBack(t, 'Tighten the intro\nSay who looks at it');
  draft(run, [{ line: 1, result: 'done', reason: 'It is short.' }, { line: 2, result: 'partly', reason: 'Half.' }], { risks: [{ risk: 'Who looks at it?', tag: 'open', ways: WAYS }] });
  review(run, [{ line: 2, result: 'not_done', reason: 'Nobody is named.' }]);
  const out = call(['write-state', `--state=${run.state}`, '--next'], { node_summaries: { [GATE]: { decisions: [{ choice: runChoices(readState(run))[0].choice, way: 'way-1', answered_by: 'dana' }] } } }).stdout;
  assert.match(out, /^reply: line 2 .* send node_summaries\.review\.change_replies \[\{"line":2,"gate":"review-approval","result":"done",/m);
  lands(run, { node_summaries: { review: { change_replies: [{ line: 2, gate: GATE, result: 'done', reason: 'The team lead looks.' }] } } });
  assert.deepEqual(checkpointOf(run).asked[1], { line: 2, text: 'Say who looks at it', result: 'done', reason: 'The team lead looks.' });
});

test('the write that answers the last open choice also names a done line whose step raised it, and the new reason takes the old one\'s place', t => {
  const WAYS = [{ way: 'Sunday', brings: 'it goes out' }, { way: 'Monday', brings: 'it waits' }];
  const open = risk => ({ risks: [{ risk, tag: 'open', ways: WAYS }] });
  const asking = 'The draft sets out both ways and chooses neither, so you are asked here.';
  const answer = run => call(['write-state', `--state=${run.state}`, '--next'],
    { node_summaries: { [GATE]: { decisions: [{ choice: runChoices(readState(run)).find(each => each.state === 'unanswered').choice, way: 'way-1', answered_by: 'dana' }] } } }).stdout;
  const replyIn = text => text.split('\n').filter(line => line.startsWith('reply: '));
  const reviewed = (run, more) => { review(run); if (more) lands(run, { node_summaries: { review: more } }); };

  // Raised by the step that called the line done: named, once. The line without a reason has none to overtake.
  const run = sentBack(t, 'Say when it goes out\nTighten the intro');
  draft(run, [{ line: 1, result: 'done', reason: asking }, { line: 2, result: 'done' }], open('When does it go out?'));
  reviewed(run);
  assert.deepEqual(replyIn(answer(run)), [`reply: line 1 "Say when it goes out" stands as done — ${asking} Only when these answers leave that reason out of date, send node_summaries.draft.change_replies `
    + '[{"line":1,"result":"done","reason":"<what is different now>"}], which replaces it; otherwise send nothing and go on']);
  assert.deepEqual(replyIn(lands(run, { node_summaries: { review: { headline: 'Reviewed.' } } }).stdout), []);
  assert.deepEqual(codes(lands(run, { node_summaries: { draft: { change_replies: [{ line: 1, result: 'done', reason: 'It goes out on Sunday.' }] } } })), []);
  assert.equal(checkpointOf(run).asked[0].reason, 'It goes out on Sunday.');

  // Raised by another step: that step's choice is not what the reason was about.
  const other = sentBack(t, 'Say when it goes out');
  draft(other, [{ line: 1, result: 'done', reason: 'It says Sunday.' }]);
  reviewed(other, open('Who looks at it?'));
  assert.deepEqual(replyIn(answer(other)), []);

  // Finished by a later step, which raised the choice: that step is named, and its new reason is the one shown.
  const later = sentBack(t, 'Say when it goes out');
  draft(later, [{ line: 1, result: 'partly', reason: 'Half.' }]);
  lands(later, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } });
  lands(later, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.', change_replies: [{ line: 1, result: 'done', reason: asking }], ...open('When does it go out?') } } });
  assert.match(replyIn(answer(later))[0], /send node_summaries\.review\.change_replies \[\{"line":1,"gate":"review-approval","result":"done",/);
  assert.deepEqual(codes(lands(later, { node_summaries: { review: { change_replies: [{ line: 1, gate: GATE, result: 'done', reason: 'It goes out on Sunday.' }] } } })), []);
  assert.deepEqual(checkpointOf(later).asked, [{ line: 1, text: 'Say when it goes out', result: 'done', reason: 'It goes out on Sunday.' }]);
});

test('a done line with an objection beside it is named for the step that objected, whoever raised the choice, and its done clears both', t => {
  const WAYS = [{ way: 'Sunday', brings: 'it goes out' }, { way: 'Monday', brings: 'it waits' }];
  const choice = { risks: [{ risk: 'When does it go out?', tag: 'open', ways: WAYS }] };
  for (const raisedBy of ['draft', 'review']) {
    const run = sentBack(t, 'Say when it goes out');
    draft(run, [{ line: 1, result: 'done', reason: 'It sets out both ways.' }], raisedBy === 'draft' ? choice : {});
    review(run, [{ line: 1, result: 'not_done', reason: 'It chooses neither way' }]);
    if (raisedBy === 'review') lands(run, { node_summaries: { review: choice } });
    const out = call(['write-state', `--state=${run.state}`, '--next'], { node_summaries: { [GATE]: { decisions: [{ choice: runChoices(readState(run))[0].choice, way: 'way-1', answered_by: 'dana' }] } } }).stdout;
    assert.deepEqual(out.split('\n').filter(line => line.startsWith('reply: ')), ['reply: line 1 "Say when it goes out" stands as done — It sets out both ways. Beside it, review said not done — It chooses neither way. '
      + 'Only when these answers settle that, send node_summaries.review.change_replies [{"line":1,"gate":"review-approval","result":"done","reason":"<what is different now>"}], which replaces both; otherwise send nothing and go on'], raisedBy);
    assert.deepEqual(codes(lands(run, { node_summaries: { review: { change_replies: [{ line: 1, gate: GATE, result: 'done', reason: 'It goes out on Sunday.' }] } } })), []);
    assert.deepEqual(checkpointOf(run).asked, [{ line: 1, text: 'Say when it goes out', result: 'done', reason: 'It goes out on Sunday.' }]);
  }
});

test('a line finished since and told as done is listed no more either, though another line of its change still is', () => {
  const { doc } = chain({ statuses: { a: DONE, g: DONE, b: DONE, p: DONE, c: 'running' }, replies: { a: [[1, 'partly'], [2, 'partly']], b: [[1, 'done', 1]] }, answers: { p: ({ on }) => [on('2026-01-05T12:00:00Z')] } });
  const send = line => {
    const warnings = [];
    const summaries = { c: { change_replies: [{ line, gate: 'g', result: 'not_done', reason: 'The page is locked.' }] } };
    const written = withReplies(doc, summaries, warnings, {}, () => new Set(['c']));
    return { kept: written.c.change_replies.length, warnings };
  };
  assert.deepEqual(send(1), { kept: 0, warnings: ['change-reply-behind: the reply to line 1 in node_summaries.c.change_replies was left out: it says not_done, b already recorded that line as done, and no checkpoint to come lists it. If it no longer holds, say so as an open risk'] });
  assert.deepEqual(send(2), { kept: 1, warnings: [] });
});

test('an answer given before the change, or with it, leaves no reason to bring up to date', () => {
  const at = (answered, more = {}) => ({
    workflow: { nodes: { a: { kind: 'direct', needs: [], status: 'completed', attempt: 2 }, g: { kind: 'gate', needs: ['a'], status: 'pending', attempt: 2, reruns: { back: 'a' } } } },
    node_summaries: {
      a: { risks: [{ risk: 'When?', tag: 'open', choice: 'choice-when', ways: [{ id: 'way-1', way: 'Sunday' }, { id: 'way-2', way: 'Monday' }] }], change_replies: [{ line: 1, result: 'done', reason: 'Both ways.', gate: 'g', revision: 1 }] },
      g: { decisions: [{ option: 'back', by: 'operator', attempt: 1, reruns: 'a', note: 'x', at: '2026-01-05T09:00:00Z', ...more },
        { choice: 'choice-when', question: 'When?', answer: 'Sunday', way: 'way-1', by: 'operator', at: answered, ...more }] },
    },
  });
  assert.equal(replyLines(at('2026-01-05T09:30:00Z'), 'g').length, 1);
  assert.deepEqual(replyLines(at('2026-01-05T08:30:00Z'), 'g'), []);
  assert.equal(replyLines(at('2026-01-05T08:30:00-02:00'), 'g').length, 1, 'later by the clock, whatever its text');
  assert.deepEqual(replyLines(at('2026-01-05T09:30:00+02:00'), 'g'), []);
  assert.deepEqual(replyLines(at('2026-01-05T09:00:00Z', { via: 'cockpit', answered_by: 'dana' }), 'g'), []);
});

test('a line is quoted without the bullet the person typed and without its closing full stop', t => {
  const run = sentBack(t, '- Tighten the intro.\n- And so on...');
  draft(run, [PARTLY, NOT_YET]);
  review(run);
  const question = questionOf(run);
  assert.match(question, /^- Tighten the intro: partly done — /m);
  assert.match(question, /^- And so on\.\.\.: not done — /m);
});

/** A run as a document: a, checkpoint g, b, checkpoint p, c, checkpoint q, d. `change` is what g was asked. */
function chain({ statuses = {}, replies = {}, answers = {}, attempts = {} } = {}) {
  const ids = ['a', 'g', 'b', 'p', 'c', 'q', 'd'];
  const gates = { g: 'a', p: 'b', q: 'c' };
  const nodes = Object.fromEntries(ids.map((id, at) => [id, {
    kind: gates[id] ? 'gate' : 'direct', needs: at ? [ids[at - 1]] : [], status: statuses[id] ?? 'pending', attempt: attempts[id] ?? 1, ...(gates[id] ? { reruns: { back: gates[id] } } : {}),
  }]));
  const said = (gate, revision, given) => given.map(([line, result, attempt]) => ({ line, result, reason: `${result} there`, gate, revision, ...(attempt ? { attempt } : {}) }));
  const sent = (reruns, at, attempt = 1) => ({ option: 'back', by: 'operator', attempt, reruns, note: 'One\nTwo', at });
  const on = (at, by = 'operator') => ({ option: 'on', by, at });
  return { sent, on, doc: { workflow: { nodes }, node_summaries: {
    a: { change_replies: said('g', 1, replies.a ?? [[1, 'partly'], [2, 'done']]) },
    ...Object.fromEntries(['b', 'c', 'd'].map(id => [id, { change_replies: said('g', 1, replies[id] ?? []) }])),
    g: { decisions: [sent('a', '2026-01-05T09:00:00Z'), on('2026-01-05T10:00:00Z')] },
    ...Object.fromEntries(Object.entries(answers).map(([id, make]) => [id, { decisions: make({ sent, on }) }])),
  } } };
}
const DONE = 'completed';
const sayings = (doc, gate, builds = []) => earlierAt(doc, gate, new Set(builds)).map(each => `${each.line} ${each.result ?? 'silent'}`);

test('while the step that builds the change is ahead only a finished line is said; the rest after it, each once', () => {
  const upToP = { a: DONE, g: DONE, b: DONE };
  const silent = chain({ statuses: upToP }).doc;
  assert.deepEqual(sayings(silent, 'p', ['c']), [], 'the build is ahead');
  assert.deepEqual(sayings(silent, 'p'), ['1 silent'], 'no build ahead');
  assert.deepEqual(sayings(chain({ statuses: upToP, replies: { b: [[1, 'done', 1]] } }).doc, 'p', ['c']), ['1 done']);
  const upToQ = { ...upToP, p: DONE, c: DONE };
  const answers = { p: ({ on }) => [on('2026-01-05T11:00:00Z')] };
  assert.deepEqual(sayings(chain({ statuses: upToQ, answers }).doc, 'q', ['c']), ['1 silent']);
  assert.deepEqual(sayings(chain({ statuses: upToQ, answers, replies: { c: [[1, 'done', 1]] } }).doc, 'q', ['c']), ['1 done']);
  assert.deepEqual(sayings(chain({ statuses: upToQ, answers, replies: { b: [[1, 'done', 1]] } }).doc, 'q', ['c']), [], 'said at p');
  assert.deepEqual(sayings(chain({ statuses: upToQ, answers }).doc, 'q'), [], 'said at p as nobody\'s');
  assert.deepEqual(unfinishedLines(chain({ statuses: { ...upToQ, c: 'running' }, answers }).doc, 'c'), [], 'nor is a step shown a line already said');
});

test('a checkpoint skipped or passed by itself told nobody, so the next one says it, and with none left the run\'s close does', () => {
  const upToQ = { a: DONE, g: DONE, b: DONE, p: DONE, c: DONE };
  const replies = { b: [[1, 'done', 1]] };
  assert.deepEqual(sayings(chain({ statuses: { ...upToQ, p: 'skipped' }, replies }).doc, 'q'), ['1 done']);
  for (const by of ['config', 'workflow']) {
    assert.deepEqual(sayings(chain({ statuses: upToQ, replies, answers: { p: ({ on }) => [on('2026-01-05T11:00:00Z', by)] } }).doc, 'q'), ['1 done'], by);
  }
  const over = { ...upToQ, p: 'skipped', q: 'skipped', d: DONE };
  assert.deepEqual(earlierAtClose(chain({ statuses: over, replies: { d: [[1, 'done', 1]] } }).doc, new Set()).map(each => each.result), ['done']);
  assert.deepEqual(earlierAtClose(chain({ statuses: { ...over, p: DONE }, replies, answers: { p: ({ on }) => [on('2026-01-05T11:00:00Z')] } }).doc, new Set()), []);
});

test('the checkpoint that says it says it again when asked again, and a reply of a step run again or skipped counts nowhere', () => {
  const back = { p: ({ sent }) => [sent('b', '2026-01-05T11:00:00Z')] };
  const again = { a: DONE, g: DONE, b: DONE };
  assert.deepEqual(sayings(chain({ statuses: again, answers: back, attempts: { b: 2, p: 2 }, replies: { b: [[1, 'done', 2]] } }).doc, 'p'), ['1 done']);
  assert.deepEqual(sayings(chain({ statuses: again, answers: back, attempts: { b: 2, p: 2 }, replies: { b: [[1, 'done', 1]] } }).doc, 'p'), ['1 silent'], 'run again');
  assert.deepEqual(sayings(chain({ statuses: { ...again, b: 'skipped' }, replies: { b: [[1, 'done', 1]] } }).doc, 'p'), ['1 silent'], 'skipped');
  const others = (statuses, attempts, replies) => earlierAt(chain({ statuses, answers: back, attempts, replies }).doc, 'p', new Set()).map(each => each.also);
  assert.deepEqual(others(again, { b: 2, p: 2 }, { b: [[1, 'done', 1]] }), [{ result: 'done', reason: 'done there', run_again: true }]);
  assert.deepEqual(others({ ...again, b: 'skipped' }, { b: 2, p: 2 }, { b: [[1, 'done', 1]] }), [undefined], 'a skipped step\'s reply stays out');
});

test('nothing is carried past a change that sent the run back behind the approval, nor of a line the step never spoke to', () => {
  const statuses = { a: DONE, g: DONE, b: DONE };
  const passed = chain({ statuses, answers: { p: ({ sent }) => [sent('a', '2026-01-05T11:00:00Z')] } }).doc;
  passed.node_summaries.g.decisions.push({ option: 'on', by: 'operator', at: '2026-01-05T12:00:00Z' });
  assert.deepEqual(sayings(passed, 'p'), []);
  assert.deepEqual(sayings(chain({ statuses, replies: { a: [[2, 'done']] } }).doc, 'p'), [], 'a run from before replies');
});

test('a reply of a step\'s current run goes before one from before a step ran again, whichever step comes later', () => {
  const read = (b, c, attempts) => {
    const { doc } = chain({ statuses: { a: DONE, g: DONE, b: DONE, p: 'skipped', c: DONE }, attempts, replies: { a: [[1, 'partly'], [2, 'done']], b: [[1, ...b]], c: [[1, ...c]] } });
    return earlierAt(doc, 'q', new Set())[0].also;
  };
  const current = { result: 'not_done', reason: 'not_done there' };
  assert.deepEqual(read(['not_done', 1], ['done', 1], { c: 2 }), current);
  assert.deepEqual(read(['done', 1], ['not_done', 1], { b: 2 }), current);
  assert.deepEqual(read(['partly', 1], ['done', 1], { b: 2, c: 2 }), { result: 'done', reason: 'done there', run_again: true }, 'between equals the later step');
  const { doc } = chain({ statuses: { a: DONE, g: DONE, b: DONE, p: 'skipped', c: 'running' }, attempts: { c: 2 }, replies: { b: [[1, 'not_done', 1]], c: [[1, 'done', 1]] } });
  assert.equal(unfinishedLines(doc, 'c')[0].other.by, 'c', 'a step that runs again still reads what it said itself');
});

test('a line finished since stays done beside what a step after that says, and the close says both', () => {
  const { doc } = chain({ statuses: { a: DONE, g: DONE, b: DONE, p: 'skipped', c: DONE }, replies: { b: [[1, 'done', 1]], c: [[1, 'not_done', 1]] } });
  const [line] = earlierAt(doc, 'q', new Set());
  assert.deepEqual(line, { gate: 'g', line: 1, text: 'One', before: 'partly', result: 'done', reason: 'done there', also: { result: 'not_done', reason: 'not_done there' } });
  assert.equal(earlierSentence(line), 'say under Done, in these words: the change "One" is now done — done there. A later step said not done — not_done there.');
  assert.deepEqual(earlierAtClose(doc, new Set())[0], line);
});

test('two checkpoints approved with a line unfinished each keep their own, told apart by the checkpoint', t => {
  const { doc, sent, on } = chain({ statuses: { a: DONE, g: DONE, b: DONE, p: DONE, c: 'running' }, attempts: { b: 2 } });
  doc.node_summaries.p = { decisions: [sent('b', '2026-01-05T11:00:00Z'), on('2026-01-05T12:00:00Z')] };
  doc.node_summaries.b.change_replies = [{ line: 1, result: 'not_done', reason: 'Later.', gate: 'p', revision: 1 }];
  assert.deepEqual(unfinishedLines(doc, 'c', () => new Set(['c'])).map(each => `${each.gate} ${each.number}`), ['g 1', 'p 1']);
  assert.deepEqual(earlierAt(doc, 'q', new Set(['c'])).map(each => `${each.gate} ${each.before}`), ['g partly', 'p not_done']);
});

test('at a crowded checkpoint the lines approved earlier give way before any risk or undone line, and More details keeps them', () => {
  const long = (word, length) => `${word} ${'word '.repeat(length / 5)}`.trim();
  const base = {
    node: 'g', kind: 'gate', header: 'Review', ask: 'Go on?', headline: 'The draft is ready.', closed: [], review: [], fixes: [], next: null, decisions: { run: [], default: [], audit: [], operator: { count: 0 } },
    risks: { stop: [], open: ['A', 'B', 'C'].map(name => ({ risk: long(name, 330), tag: 'open' })), tradeoff: [], followup: [], resolved: [], later: [] },
    asked: [{ line: 1, text: 'Cut it by half', result: 'not_done', reason: long('It', 200) }],
    options: [{ id: 'on', label: 'Go on', effect: 'continue', consequence: 'Goes on.', recommended: true }, { id: 'stop', label: 'Stop here', effect: 'stop', consequence: 'Ends.' }],
    recommended: { option: 'on', reason: 'nothing' }, run: { dir: '/run', dashboard: null }, progress: {},
  };
  const earlier = ['One.', 'Two.', 'Three.', 'Four.'].map((text, at) => ({ gate: 'g0', line: at + 1, text, before: 'partly', result: at ? 'partly' : 'done', reason: long('So', 200) }));
  const own = question => question.split('\n').filter(line => /^- ([ABC] |Cut)/.test(line));
  for (const count of [1, 2, 3]) {
    const few = { ...base, risks: { ...base.risks, open: base.risks.open.slice(0, count) } };
    const crowded = { ...few, asked_earlier: earlier };
    const [without, with_] = [few, crowded].map(each => richPicker(each));
    assert.deepEqual(own(with_.question), own(without.question), `${count} risks`);
    assert.ok(with_.question.length <= 1800);
    const details = detailsPicker(crowded, with_, 'briefs/g.md');
    assert.match(details.question, /Changes not finished when you approved them/);
  }
});

test('at a crowded checkpoint a line\'s other reply goes first, to a pointer and then altogether, and pushes nothing out', () => {
  const long = (word, length) => `${word} ${'word '.repeat(length / 5)}`.trim();
  const base = size => ({
    node: 'g', kind: 'gate', header: 'Review', ask: 'Go on?', headline: 'The draft is ready.', closed: [], review: [], fixes: [], next: null, decisions: { run: [], default: [], audit: [], operator: { count: 0 } },
    risks: { stop: [], open: ['A', 'B', 'C'].map(name => ({ risk: long(name, size), tag: 'open' })), tradeoff: [], followup: [], resolved: [], later: [] },
    options: [{ id: 'on', label: 'Go on', effect: 'continue', consequence: 'Goes on.', recommended: true }, { id: 'stop', label: 'Stop here', effect: 'stop', consequence: 'Ends.' }],
    recommended: { option: 'on', reason: 'nothing' }, run: { dir: '/run', dashboard: null }, progress: {},
  });
  const seen = new Set();
  for (let size = 100; size <= 600; size += 10) {
    for (const again of [true, false]) {
      const also = { result: again ? 'done' : 'not_done', reason: long('Because', 240), ...(again ? { run_again: true } : {}) };
      const lines = more => ({
        asked: [{ line: 1, text: 'Cut it by half', result: 'partly', reason: 'Half.', ...more }],
        asked_earlier: [{ gate: 'g0', line: 1, text: 'Name it', before: 'partly', ...more }],
      });
      const [plain, full] = [lines({}), lines({ also })].map(each => ({ ...base(size), ...each }));
      const [without, with_] = [plain, full].map(each => richPicker(each));
      const [short, details] = [[plain, without], [full, with_]].map(([each, picker]) => detailsPicker(each, picker, 'briefs/g.md'));
      const items = question => question.split('\n').filter(line => /^- ([ABC] word|(1\. )?Cut|Name)/.test(line)).map(line => line.slice(0, 12));
      for (const [bare, question] of [[without.question, with_.question], [short.question, details.question]]) {
        assert.ok(question.length <= Math.max(1800, bare.length), `${size}: ${question.length}`);
        assert.deepEqual(items(bare).filter(line => !items(question).includes(line)), [], `${size}: nothing the plain line leaves room for is pushed out`);
        assert.doesNotMatch(question, /^- Name it.*no later step has said it is done/m, 'never untrue, however short');
      }
      assert.doesNotMatch(details.question, /under More details/);
      seen.add(/^- Name it: was left partly done(.{0,16})/m.exec(with_.question)?.[1].trim());
      assert.ok(moreDetails(full).includes('A later step'), 'More details holds it whole');
    }
  }
  for (const words of ['(more under Mor', '. A later step c', '']) assert.ok([...seen].some(each => each === words || (words && each?.startsWith(words.slice(0, 12)))), `${words}: ${[...seen]}`);
});

test('at a crowded checkpoint another reply beside a done line goes first, and with it gone the question is as without it', () => {
  const word = (name, length) => `${name} ${'word '.repeat(length / 5)}`.trim();
  const seen = new Set();
  for (let size = 100; size <= 600; size += 10) {
    const base = {
      node: 'g', kind: 'gate', header: 'Review', ask: 'Go on?', headline: 'The draft is ready.', closed: [], review: [], fixes: [], next: null, decisions: { run: [], default: [], audit: [], operator: { count: 0 } },
      risks: { stop: [], open: ['A', 'B', 'C'].map(name => ({ risk: word(name, size), tag: 'open' })), tradeoff: [], followup: [], resolved: [], later: [] },
      options: [{ id: 'on', label: 'Go on', effect: 'continue', consequence: 'Goes on.', recommended: true }, { id: 'stop', label: 'Stop here', effect: 'stop', consequence: 'Ends.' }],
      recommended: { option: 'on', reason: 'nothing' }, run: { dir: '/run', dashboard: null }, progress: {},
    };
    const asked = also => [{ line: 1, text: 'Cut it by half', result: 'partly', reason: 'Half.' }, { line: 2, text: 'Name it', result: 'done', reason: 'Named.' }, { line: 3, text: 'Date it', result: 'done', ...also }];
    const [plain, full] = [{}, { also: { result: 'not_done', reason: word('Because', 240) } }].map(also => ({ ...base, asked: asked(also) }));
    const [without, with_] = [plain, full].map(each => richPicker(each));
    const details = detailsPicker(full, with_, 'briefs/g.md');
    const [bare, short] = [detailsPicker(plain, without, 'briefs/g.md'), details];
    const weighs = question => question.split('\n').filter(line => /^- ([ABC] word|(1\. )?Cut)/.test(line)).map(line => line.slice(0, 12));
    for (const [one, other] of [[without, with_], [bare, short]]) assert.deepEqual(weighs(one.question).filter(line => !weighs(other.question).includes(line)), [], `${size}: no risk and no undone line is pushed out`);
    const said = /^- Date it: done(.{0,10})/m.exec(with_.question)?.[1];
    if (said === undefined && !/more under More details\)/.test(/^You asked.*$/m.exec(with_.question)[0])) assert.equal(with_.question, without.question, `${size}: as without it`);
    seen.add(said ?? 'gone');
  }
  assert.ok(seen.has('. A later ') && seen.size > 1, [...seen].join('|'));
});

test('with no checkpoint left the close of the run hands over what to say, and a line said at a checkpoint is not repeated', t => {
  const file = path.join(FIXTURES, 'definitions/revise.yml');
  const run = scratch(t);
  const definition = path.join(path.dirname(run.state), 'short.yml');
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const cut = text.slice(0, text.indexOf('  final-approval:\n')) + text.slice(text.indexOf('display:')).replace(/^ {4}final-approval:.*\n/m, '');
  fs.writeFileSync(definition, cut);
  fs.copyFileSync(file.replace(/yml$/, 'md'), definition.replace(/yml$/, 'md'));
  freeze(run, { definition });
  draft(run);
  onToGate(run);
  revise(run, 'Tighten the intro.\nAdd a price list');
  draft(run, [PARTLY, NOT_YET]);
  review(run);
  continues(run, GATE, 'publish-draft');
  lands(run, { task: { status: 'completed' }, nodes: { publish: { status: 'completed' } }, node_summaries: { publish: { summary: 'Published.', change_replies: [{ line: 1, gate: GATE, result: 'done', reason: 'It is short.' }] } } });
  const lines = call(['run-complete', `--state=${run.state}`]).stderr.split('\n').filter(line => line.startsWith('say under '));
  assert.deepEqual(lines, [
    'say under Done, in these words: the change "Tighten the intro" is now done — It is short.',
    'say under Follow-ups, in these words: the change "Add a price list" was left not done, and no later step has said it is done.',
  ]);
  const state = fs.readFileSync(run.state, 'utf8').replace(/^orchestrator:\n/m, 'orchestrator:\n  parent: {state: ../parent/orchestrator-state.yml, node: child}\n');
  fs.writeFileSync(run.state, state);
  const child = call(['run-complete', `--state=${run.state}`]).stderr;
  assert.match(child, /^child run: no wrap-up/m);
  assert.doesNotMatch(child, /^say under /m);
});

// ---------------------------------------------------------------------------
// which checkpoint carries it
// ---------------------------------------------------------------------------

test('a checkpoint on the way to the one that sent the run back carries the change, and so does that one', t => {
  const run = atGate(t);
  continues(run, GATE, 'publish-draft');
  lands(run, { nodes: { publish: { status: 'completed' } }, node_summaries: { publish: { summary: 'Published.' } } });
  revise(run, 'Use the new title\nAdd a date', { node: 'final-approval', option: 'redo-draft' });
  draft(run, [{ line: 1, result: 'done' }, { line: 2, result: 'done' }]);
  onToGate(run);
  const asked = [{ line: 1, text: 'Use the new title', result: 'done' }, { line: 2, text: 'Add a date', result: 'done' }];
  assert.deepEqual(checkpointOf(run).asked, asked);
  assert.match(questionOf(run), /^You asked for 2 changes: 2 done\.$/m);
  continues(run, GATE, 'publish-draft');
  lands(run, { nodes: { publish: { status: 'completed' } }, node_summaries: { publish: { summary: 'Published again.' } } });
  assert.deepEqual(checkpointOf(run, 'final-approval').asked, asked);
});

test('a skipped checkpoint hands the change to the next one, a branch beside it never carries it, and the closing one stands after all', () => {
  const doc = status => ({
    workflow: { nodes: {
      a: { kind: 'direct', needs: [], status: 'completed' },
      g: { kind: 'gate', needs: ['a'], status, reruns: { back: 'a' } },
      side: { kind: 'gate', needs: ['a'], status: 'pending' },
      next: { kind: 'gate', needs: ['g'], status: 'pending' },
    } },
    node_summaries: { g: { decisions: [{ option: 'back', by: 'operator', attempt: 1, reruns: 'a', note: 'x\ny', at: '2026-01-05T09:00:00Z' }] } },
  });
  assert.equal(askedAt(doc('pending'), 'g').asked.length, 2);
  for (const gate of ['side', 'next', 'held-approval']) assert.equal(askedAt(doc('pending'), gate), null, gate);
  assert.equal(askedAt(doc('skipped'), 'next').asked.length, 2);
  assert.equal(askedAt(doc('skipped'), 'side'), null);
  const passed = doc('skipped');
  passed.workflow.nodes.next.status = 'completed';
  assert.equal(askedAt(passed, 'held-approval'), null, 'the next one showed it already');
});

test('a driven request carries the lines beside its choices, in the order sent, as the checkpoint does', t => {
  const engine = suspendingEngine(t);
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  draft(run);
  onToGate(run);
  revise(run, THREE);
  draft(run, [{ line: 1, result: 'done' }, { line: 2, result: 'not_done', reason: 'The review step owns it.' }]);
  onToGate(run);
  const request = JSON.parse(call(['gate-brief', `--state=${run.state}`, `--node=${GATE}`, '--request'], undefined, engine).stdout);
  assert.deepEqual(request.asked, [
    { line: 1, text: 'Tighten the intro', result: 'done' },
    { line: 2, text: 'Fix section 2', result: 'not_done', reason: 'The review step owns it.' },
    { line: 3, text: 'Add a price list' },
  ]);
  assert.deepEqual(request.context.checkpoint.asked, request.asked);
  assert.ok(fs.existsSync(run.state));
});

// ---------------------------------------------------------------------------
// a choice settled in the note
// ---------------------------------------------------------------------------

const QUESTION = 'Can a book that is lent out join the reading queue?';
const NAME = 'choice-can-a-book-that-is-lent-a9f51352';
const CHOICES = [`Your choice: ${QUESTION} → Yes — it waits | No`, 'Your choice: Who may remove a book? → Its owner | Anyone'];
const NOTE = 'No, never lent books.\nShorten it';
const HOSTS = { claude: () => ENGINE, copilot: () => path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs'), codex: codexEngine };

/** The review loop sent back with NOTE, its two choices open; `record` is the shape the guide gives for the first. */
function choiceInNote(t, { host = 'claude', driver = null } = {}) {
  const engine = HOSTS[host]();
  const run = scratch(t);
  freeze(run, { definition: REVISE, orchestrator: driver === null ? {} : { driver: { kind: driver, cwd: '/work' } } });
  const send = patch => call(['write-state', `--state=${run.state}`], patch, engine);
  const close = more => send({ nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Drafted.', risks: CHOICES, ...more } } });
  const on = () => {
    send({ nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } });
    send({ nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.' } } });
  };
  close();
  on();
  const who = driver === null ? {} : { answered_by: 'dana', on_behalf_of: 'Ana', at: '2026-01-05T09:05:00Z', via: driver };
  // The after-question hook's report of the note the person typed, which the revise uses up.
  if (host !== 'claude' && driver === null) fs.writeFileSync(path.join(run.dir, '.ask.result.json'), JSON.stringify({ outcome: 'person', at: '2026-01-05T09:05:00Z', questions: ['note'], answers: { note: NOTE } }));
  call(['gate-revise', `--state=${run.state}`, `--node=${GATE}`, '--option=send-back'], { note: NOTE, ...who }, engine);
  const revised = readState(run).node_summaries[GATE].decisions.find(item => item.option === 'send-back');
  const answer = 'No, never lent books.';
  const record = {
    decision: `${QUESTION} ${answer}`, by: 'operator', question_id: NAME, question: QUESTION, answer, attempt: 2,
    answered_by: revised.answered_by, ...(revised.on_behalf_of ? { on_behalf_of: revised.on_behalf_of } : {}), at: revised.at,
  };
  const replies = [1, 2].map(line => ({ line, result: 'done', reason: 'The guide says it now.' }));
  // As it is recorded: given the way the change was.
  const kept = { ...record, ...(revised.via ? { via: revised.via } : {}), ...(revised.actor ? { actor: revised.actor } : {}) };
  return { run, engine, record, kept, on, close: (decisions, change = replies) => close({ decisions, change_replies: change }) };
}

const statesOf = run => runChoices(readState(run)).map(each => [each.state, each.answer]);

test('a choice settled in the note is kept exactly as the guide records it and reads as settled, terminal and driven, on each host', t => {
  for (const [host, driver] of [['claude', null], ['claude', 'cockpit'], ['claude', 'dispatch'], ['copilot', null], ['copilot', 'cockpit'], ['codex', null]]) {
    const at = `${host}, ${driver ?? 'terminal'}`;
    const { run, record, kept, close, on, engine } = choiceInNote(t, { host, driver });
    assert.deepEqual(codes(close([record])), [], at);
    on();
    assert.deepEqual(readState(run).node_summaries.draft.decisions, [kept], `${at}: the revise's person, time and route, nothing stamped`);
    assert.deepEqual(statesOf(run), [['answered', 'No, never lent books.'], ['unanswered', undefined]], at);
    const checkpoint = JSON.parse(call(['gate-brief', `--state=${run.state}`, `--node=${GATE}`, '--checkpoint'], undefined, engine).stdout);
    assert.deepEqual(checkpoint.risks.open.map(each => each.risk), ['Who may remove a book?'], `${at}: only the one the note does not name is asked`);
    assert.deepEqual(checkpoint.asked.map(each => each.result), ['done', 'done'], `${at}: the line that settled it has its reply`);
    assert.ok(call(['prior-context', `--state=${run.state}`], undefined, engine).stdout.includes(`${CHOICES[0]} — answered: No`), at);
    assert.ok(JSON.stringify(readDashboard(run)).includes(`"risk":"${CHOICES[0]}","tag":"resolved","change":"answered: No, never lent books."`), at);
  }
});

test('on a host that reports who answered, only the exact record is the person\'s: anything the revise does not prove stays the host\'s', t => {
  const { run, record, close } = choiceInNote(t, { host: 'copilot' });
  for (const wrong of [{ answer: 'Yes' }, { answer: 'ever lent book' }, { at: '2026-01-05T10:00:00Z' }, { answered_by: 'someone-else' }, { question_id: 'queue' }, { on_behalf_of: 'Ana' }]) {
    close([{ ...record, ...wrong }]);
    const [kept] = readState(run).node_summaries.draft.decisions.slice(-1);
    assert.deepEqual([kept.by, kept.actor], ['run', { kind: 'host', id: 'copilot' }], JSON.stringify(wrong));
  }
});

const SECOND = 'Who may remove a book?';
const linesOf = (text, start) => text.split('\n').filter(line => line.startsWith(start));

test('the brief hands over the record of a choice the note settles, and filled in with the note\'s words it settles it, terminal and driven', t => {
  for (const [host, driver] of [['claude', null], ['claude', 'cockpit'], ['copilot', null], ['copilot', 'cockpit']]) {
    const at = `${host}, ${driver ?? 'terminal'}`;
    const { run, record, close, engine } = choiceInNote(t, { host, driver });
    // The write first: the brief alone records the step started, and a write then names no next step.
    const next = call(['write-state', `--state=${run.state}`, '--next'], {}, engine).stdout;
    const brief = call(['node-brief', `--state=${run.state}`, '--node=draft'], undefined, engine).stdout;
    for (const text of [brief, next]) {
      assert.equal(linesOf(text, 'settled in the note: only when a line above names the answer').length, 1, `${at}: ${text}`);
      assert.equal(linesOf(text, 'record: ').length, 1, at);
      const others = linesOf(text, 'or with: ').map(line => JSON.parse(line.slice(9)));
      assert.deepEqual(others.map(each => each.question), [SECOND], `${at}: the shared part is printed once`);
    }
    const printed = JSON.parse(linesOf(brief, 'record: ')[0].slice(8));
    const { decision: _decision, ...expected } = record;
    assert.deepEqual(printed, { ...expected, answer: '<answer>' }, at);

    // What a delegate gets: it records nothing, so it returns the answer.
    const prior = call(['prior-context', `--state=${run.state}`, '--node=draft'], undefined, engine).stdout;
    assert.match(prior, /names the answer to an open choice above.*A delegate returns the choice's name and the note's own words/, at);

    assert.deepEqual(codes(close([{ ...printed, answer: 'No, never lent books.' }])), [], at);
    assert.deepEqual(statesOf(run), [['answered', 'No, never lent books.'], ['unanswered', undefined]], at);
    const later = call(['node-brief', `--state=${run.state}`, '--node=draft'], undefined, engine).stdout;
    assert.deepEqual(linesOf(later, 'or with: '), [], `${at}: a settled choice is offered no longer`);
    assert.deepEqual(linesOf(later, 'record: ').map(line => JSON.parse(line.slice(8)).question), [SECOND], at);
  }
});

test('with no choice open the brief hands over no record, and a step the change does not send back gets none', t => {
  const plain = sentBack(t, NOTE);
  const { run } = choiceInNote(t);
  for (const [state, node] of [[plain.state, 'draft'], [run.state, 'review']]) {
    const brief = call(['node-brief', `--state=${state}`, `--node=${node}`]).stdout;
    assert.doesNotMatch(brief, /^(settled in the note|record|or with): /m);
  }
  assert.doesNotMatch(call(['prior-context', `--state=${plain.state}`]).stdout, /open choice above/);
});

/** The three ways a session sent the answer half-filled. */
const HALF_FILLED = {
  'the choice under `choice`, and nobody named': { choice: NAME },
  'its question_id alone': { question_id: NAME },
  'its question_id and attempt': { question_id: NAME, attempt: 2 },
};
const turnedOf = result => warnings(result).filter(line => line.startsWith('answer-not-the-persons:'));
const lastOf = run => readState(run).node_summaries.draft.decisions.at(-1);

test('a half-filled answer from the note is never credited away in silence: the warning hands over the record, and that one counts', t => {
  for (const [what, keys] of Object.entries(HALF_FILLED)) {
    for (const [host, driver, owner] of [['claude', 'cockpit', 'the run\'s own'], ['copilot', 'cockpit', 'the run\'s own'], ['copilot', null, 'the host\'s own pick']]) {
      const at = `${what}, ${host}, ${driver ?? 'terminal'}`;
      const { run, record, close } = choiceInNote(t, { host, driver });
      const sent = { decision: `${QUESTION} No`, by: 'operator', question: QUESTION, answer: 'No', ...keys };
      const first = turnedOf(close([sent]));
      assert.equal(first.length, 1, at);
      assert.ok(first[0].startsWith(`answer-not-the-persons:draft — the answer "No" to "${QUESTION}" was sent as a person's and is recorded as ${owner}: it carries no `), first[0]);
      for (const key of ['attempt', 'answered_by', 'at', ...(record.on_behalf_of ? ['on_behalf_of'] : [])]) {
        assert.equal(first[0].includes(`no ${key}`), !Object.hasOwn(sent, key), `${at}: ${key}: ${first[0]}`);
      }
      assert.equal(lastOf(run).by, 'run', at);
      assert.deepEqual(statesOf(run)[0], ['unanswered', undefined], at);

      // The held item sent again is no second warning.
      assert.deepEqual(turnedOf(close([sent])), [], at);

      const corrected = JSON.parse(first[0].slice(first[0].indexOf('{'), first[0].lastIndexOf('}') + 1));
      const { decision: _decision, ...whole } = record;
      assert.deepEqual(corrected, { ...whole, answer: 'No' }, at);
      assert.deepEqual(turnedOf(close([corrected])), [], at);
      assert.deepEqual([lastOf(run).by, lastOf(run).answered_by], ['operator', record.answered_by], at);
      assert.equal(readState(run).node_summaries.draft.decisions.length, 1, `${at}: the half-filled copy gives way`);
      assert.deepEqual(statesOf(run)[0], ['answered', 'No'], at);
    }
  }
});

test('in a terminal that reports nobody a half-filled answer is the person\'s in session, and nothing is warned of', t => {
  for (const keys of Object.values(HALF_FILLED)) {
    const { run, close } = choiceInNote(t);
    assert.deepEqual(turnedOf(close([{ by: 'operator', question: QUESTION, answer: 'No', ...keys }])), []);
    assert.deepEqual(statesOf(run)[0], ['answered', 'No']);
  }
});

test('a choice named under `choice` is taken for its question_id only when all the rest proves the answer', t => {
  for (const [host, driver] of [['copilot', null], ['claude', 'cockpit']]) {
    const { run, record, kept, close } = choiceInNote(t, { host, driver });
    const { question_id: name, ...rest } = record;
    assert.deepEqual(turnedOf(close([{ ...rest, choice: name }])), []);
    assert.deepEqual(lastOf(run), kept);
  }
  const { run, record, close } = choiceInNote(t, { host: 'copilot' });
  const { question_id: name, ...rest } = record;
  const [warning] = turnedOf(close([{ ...rest, choice: name, at: '2026-01-05T10:00:00Z' }]));
  assert.match(warning, /its at is "2026-01-05T10:00:00Z", not "/);
  assert.deepEqual([lastOf(run).choice, lastOf(run).question_id], [name, undefined]);
});

test('words the note does not say hand back a record to fill in, and an answer that is no choice says what to do instead', t => {
  const { record, close } = choiceInNote(t, { host: 'copilot' });
  const [warning] = turnedOf(close([{ ...record, answer: 'Yes, always' }]));
  assert.match(warning, /: its words do not stand in the note of the change\. The choice stays open\. .*"answer":"<answer>"/);

  const driven = choiceInNote(t, { driver: 'cockpit' });
  const other = { by: 'operator', question_id: 'tone', question: 'Which tone?', answer: 'Plain' };
  const [plain, ...none] = turnedOf(driven.close([other]));
  assert.deepEqual(none, []);
  assert.match(plain, /^answer-not-the-persons:draft — the answer "Plain" to "Which tone\?" was sent as a person's and is recorded as the run's own: it names nobody who gave it/);
  assert.deepEqual(turnedOf(driven.close([other])), []);
  assert.equal(turnedOf(driven.close([{ ...other, answer: 'Warm' }])).length, 1, 'another answer is another item');
});

test('under a driver an answer from the note that names its person takes the note\'s time, whatever else it leaves out', t => {
  for (const driver of ['cockpit', 'dispatch']) {
    for (const extra of [{}, { via: 'terminal' }, { on_behalf_of: undefined }, { answer: 'No' }]) {
      const at = `${driver} ${JSON.stringify(extra)}`;
      const { run, record, close } = choiceInNote(t, { driver });
      const { at: given, ...untimed } = { ...record, ...extra };
      assert.deepEqual(turnedOf(close([untimed])), [], at);
      assert.deepEqual([lastOf(run).by, lastOf(run).answered_by, lastOf(run).at], ['operator', 'dana', given], at);
    }
  }
  const timeOf = (options, change) => {
    const { run, record, close } = choiceInNote(t, options);
    const { at: given, ...untimed } = record;
    close([{ ...untimed, ...change }]);
    return [lastOf(run).at, given];
  };
  for (const [what, change] of [['another person', { answered_by: 'kim' }], ['relayed for another', { on_behalf_of: 'Kim' }], ['words the note does not hold', { answer: 'Yes, always' }]]) {
    const [at, given] = timeOf({ driver: 'cockpit' }, change);
    assert.notEqual(at, given, what);
  }
  const [at, given] = timeOf({}, {});
  assert.notEqual(at, undefined, 'at the terminal the write\'s own clock, as before');
  assert.notEqual(given, undefined);
});

test('under a driver an answer from the note that leaves out which choice it answers gets that choice with the time, or neither', t => {
  for (const driver of ['cockpit', 'dispatch']) {
    for (const [what, change] of [
      ['only the question\'s words', {}],
      ['the choice under `choice`, no attempt', { choice: NAME, attempt: undefined }],
      ['the note\'s time already on it', { at: true }],
    ]) {
      const at = `${driver}, ${what}`;
      const { run, record, close } = choiceInNote(t, { driver });
      const { at: given, question_id: _id, ...bare } = record;
      assert.deepEqual(turnedOf(close([{ ...bare, ...change, ...(change.at ? { at: given } : {}) }])), [], at);
      const { by, answered_by: who, question_id: id, choice, at: time } = lastOf(run);
      assert.deepEqual([by, who, id, choice, time], ['operator', 'dana', NAME, undefined, given], at);
      assert.deepEqual(statesOf(run)[0], ['answered', 'No, never lent books.'], at);
    }
    // Which choice it answers is not certain: a time alone would stand on an answer to no question.
    const { run, record, close } = choiceInNote(t, { driver });
    const { at: _at, question_id: _id, question: _question, ...bare } = record;
    close([{ ...bare, decision: bare.answer }]);
    assert.deepEqual([lastOf(run).by, lastOf(run).question_id, lastOf(run).at], ['operator', undefined, undefined], driver);
  }
});

test('under a driver an answer from the note replaces the one the person gave before it, with no warning', t => {
  const { run, close } = choiceInNote(t, { driver: 'cockpit' });
  lands(run, { node_summaries: { draft: { decisions: [{ decision: 'Yes', by: 'operator', question_id: NAME, question: QUESTION, answer: 'Yes', attempt: 2, answered_by: 'dana', at: '2026-01-05T08:00:00Z' }] } } });
  assert.deepEqual(turnedOf(close([{ decision: 'No', by: 'operator', question_id: NAME, question: QUESTION, answer: 'No', attempt: 2, answered_by: 'dana' }])), []);
  assert.deepEqual([lastOf(run).answer, lastOf(run).by, lastOf(run).at], ['No', 'operator', '2026-01-05T09:05:00Z']);
});

test('risks rewritten without the open choices lose none, with the half-filled answer or without it, on either host', t => {
  for (const [host, driver] of [['claude', null], ['claude', 'cockpit'], ['copilot', 'cockpit']]) {
    for (const decisions of [[], [{ decision: `${QUESTION} No`, by: 'operator', question: QUESTION, answer: 'No', choice: NAME }]]) {
      const { run, engine, on } = choiceInNote(t, { host, driver });
      const result = call(['write-state', `--state=${run.state}`], {
        nodes: { draft: { status: 'completed', values: { needs_figures: false } } },
        node_summaries: { draft: { summary: 'Again.', risks: [{ risk: 'No phone yet', tag: 'open' }], decisions, change_replies: [{ line: 1, result: 'done' }, { line: 2, result: 'done' }] } },
      }, engine);
      const at = `${host}, ${driver ?? 'terminal'}, ${decisions.length} sent`;
      const answered = driver === null && decisions.length === 1;
      assert.deepEqual(warnings(result).filter(line => line.startsWith('choice-left-out:draft')).map(line => /"([^"]+)"/.exec(line)[1]), answered ? [SECOND] : [QUESTION, SECOND], at);
      assert.equal(turnedOf(result).length, driver !== null && decisions.length === 1 ? 1 : 0, at);
      on();
      const open = JSON.parse(call(['gate-brief', `--state=${run.state}`, `--node=${GATE}`, '--checkpoint'], undefined, engine).stdout).risks.open.map(each => each.risk);
      assert.deepEqual(open.filter(risk => risk !== 'No phone yet'), answered ? [SECOND] : [QUESTION, SECOND], `${at}: still asked`);
    }
  }
});

const unsaidOf = result => warnings(result).filter(line => line.startsWith('note-answer-unfound:'));

test('an answer credited to the person from a note that does not say it lands with a warning quoting both, once, in a driven run', t => {
  for (const driver of ['cockpit', 'dispatch']) {
    const { run, record, close } = choiceInNote(t, { driver });
    const sent = { ...record, decision: `${QUESTION} Yes, always`, answer: 'Yes, always' };
    const result = close([sent]);
    const [warning, ...more] = unsaidOf(result);
    assert.deepEqual([more, turnedOf(result)], [[], []], driver);
    assert.ok(warning.startsWith(`note-answer-unfound:draft — the answer "Yes, always" to "${QUESTION}" is recorded as dana's, and those words do not stand in the note of the change: "1. No, never lent books. 2. Shorten it". Check it`), warning);
    assert.deepEqual(lastOf(run), sent, 'the credit is left as it was sent');
    assert.deepEqual(unsaidOf(close([sent])), [], 'the held answer sent again is not warned of twice');
    assert.deepEqual(unsaidOf(close([record])), [], 'nor is one in the note\'s words');
  }
  // A person named with another time, or none, still claims the note: nothing else brings an answer in there.
  const { record, close } = choiceInNote(t, { driver: 'cockpit' });
  const { at: _at, ...untimed } = record;
  assert.equal(unsaidOf(close([{ ...untimed, answer: 'Yes' }])).length, 1);
});

test('a way the note names is said, alone or with what it changes, and a way it does not name is not', t => {
  for (const [answer, count] of [['No', 0], ['no, never', 0], ['Yes', 1], ['Yes — it waits', 1]]) {
    const { record, close } = choiceInNote(t, { driver: 'cockpit' });
    assert.equal(unsaidOf(close([{ ...record, answer }])).length, count, answer);
  }
  const run = atGate(t, { driver: { kind: 'cockpit', cwd: '/work' } });
  lands(run, { node_summaries: { draft: { summary: 'Drafted.', risks: CHOICES } } });
  const at = '2026-01-05T09:05:00Z';
  call(['gate-revise', `--state=${run.state}`, `--node=${GATE}`, '--option=send-back'], { note: 'Yes to the queue', answered_by: 'dana', at, via: 'cockpit' });
  const record = { by: 'operator', question_id: NAME, question: QUESTION, attempt: 2, answered_by: 'dana', at };
  assert.deepEqual(unsaidOf(draft(run, [{ line: 1, result: 'done' }], { decisions: [{ ...record, answer: 'Yes — it waits' }] })), []);
});

test('an answer given in session is not held to the note, and one that claims the note\'s time is', t => {
  const { record, close } = choiceInNote(t);
  assert.deepEqual(unsaidOf(close([{ by: 'operator', question_id: NAME, question: QUESTION, answer: 'Yes' }])), []);
  assert.equal(unsaidOf(close([{ ...record, answer: 'Yes, always' }])).length, 1);
});
