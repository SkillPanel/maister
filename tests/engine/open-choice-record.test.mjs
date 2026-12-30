import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE, FIXTURES, OPERATOR, freeze, freezePatch, readState, run as runScript, scratch, scratchPlugin, variantRoot, verb } from '../helpers.mjs';
import { shellPath } from '../../plugins/maister/lib/shell-path.mjs';
import { creditOf, currentAnswer, revisionAttempt, withDetail } from '../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs';
import { choicesAt, owedCorrections, picksAt, runChoices } from '../../plugins/maister/skills/workflow-engine/scripts/lib/open-choices.mjs';
import { documentFaults } from '../../plugins/maister/skills/workflow-engine/scripts/lib/document-opening.mjs';
import { documentsOfRun } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state.mjs';

// The answer a person gives to an open product choice is recorded on the
// checkpoint that asked it and outlives the approval, every revise and every
// later write; a choice gone past is recorded there as left open. The writer
// gives each copy of the choice in the run its recorded state on every write.

const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const GATE = 'review-approval';
const QUESTION = 'Can a book that is lent out join the reading queue?';
const NAME = 'choice-can-a-book-that-is-lent-a9f51352';
const FORM = `Your choice: ${QUESTION} → Yes — it waits for its return | No`;
const WAYS = [{ id: 'way-1', way: 'Yes', brings: 'it waits for its return' }, { id: 'way-2', way: 'No' }];
const STORED = { risk: QUESTION, tag: 'open', ways: WAYS, choice: NAME };
const ANSWERED = { ...STORED, tag: 'resolved', answer: 'Yes' };
const LEFT_OPEN = { ...STORED, left_open: true };
const SECOND = 'Who may remove a book?';
const SECOND_FORM = `Your choice: ${SECOND} → Its owner | Anyone`;
const MARKED = `# Draft\n\n## TL;DR\nYou get a queue.\n\n## Open Questions / Risks\n- ${FORM}\n`;
const MENDED = '# Draft\n\n## TL;DR\nYou get a queue.\n\n## Key Decisions\n- A lent book joins the queue — your answer.\n';

const notesOf = result => `${result.stdout}\n${result.stderr}`.split('\n').filter(line => line.startsWith('note: '));
const risksOf = (run, node = 'draft') => readState(run).node_summaries[node].risks;
const decisionsAt = (run, gate = GATE) => readState(run).node_summaries[gate]?.decisions ?? [];
const statusOf = (run, node) => readState(run).workflow.nodes[node].status;
const draftDocument = (run, text) => fs.writeFileSync(path.join(run.dir, 'outputs/draft.md'), text);

/** Lands `patch`, or the test fails with the writer's own words. */
function lands(run, patch, engine = ENGINE) {
  const result = runScript(engine, ['write-state', `--state=${run.state}`], patch);
  assert.equal(result.code, 0, result.stderr);
  return result;
}

/** Refuses `patch` with `code`, the state file byte for byte as it was; returns what the writer said. */
function refuses(run, patch, code, engine = ENGINE) {
  const before = fs.readFileSync(run.state, 'utf8');
  const result = runScript(engine, ['write-state', `--state=${run.state}`], patch);
  assert.equal(result.code, 1, `expected ${code}, got exit ${result.code}: ${result.stdout}${result.stderr}`);
  assert.match(result.stderr, new RegExp(`^${code}: `, 'm'));
  assert.equal(fs.readFileSync(run.state, 'utf8'), before, 'nothing is written');
  return result.stderr;
}

/** A run of the review loop whose draft is declared a document, on disk as `text`. */
function frozen(t, text = MARKED) {
  const run = scratch(t);
  const dir = path.join(run.dir, '..', '..', 'definitions');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'recording.yml'), `${fs.readFileSync(REVISE, 'utf8')}document_kinds:\n  draft: {doc: document}\n`);
  fs.copyFileSync(path.join(FIXTURES, 'definitions/revise.md'), path.join(dir, 'recording.md'));
  freeze(run, { definition: path.join(dir, 'recording.yml') });
  fs.mkdirSync(path.join(run.dir, 'outputs'), { recursive: true });
  draftDocument(run, text);
  return run;
}

const drafted = (run, summary = {}) => lands(run, {
  nodes: { draft: { status: 'completed', values: { needs_figures: false } } },
  node_summaries: { draft: { summary: 'Drafted.', ...summary } },
});
const reviewed = (run, summary = {}) => lands(run, {
  nodes: { review: { status: 'completed' } },
  node_summaries: { review: { summary: 'Reviewed.', ...summary } },
});

/** The same run at its first checkpoint, `risks` recorded on the draft. */
function atCheckpoint(t, { text = MARKED, risks = undefined } = {}) {
  const run = frozen(t, text);
  drafted(run, risks === undefined ? {} : { risks });
  lands(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } });
  reviewed(run);
  return run;
}

const pick = (item, gate = GATE) => ({ node_summaries: { [gate]: { decisions: [{ choice: NAME, ...item }] } } });
const answer = (option, gate = GATE) => ({ nodes: { [gate]: { status: 'completed' } }, node_summaries: { [gate]: { decisions: [{ option }] } } });

function revised(run, option = 'send-back', gate = GATE) {
  const result = verb(['gate-revise', `--state=${run.state}`, `--node=${gate}`, `--option=${option}`], { note: 'Tighten the intro' });
  assert.equal(result.code, 0, result.stderr);
}

/** A pick as recorded, without the time it was given. */
function timeless(item) {
  const { at, ...rest } = item;
  assert.match(at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  return rest;
}

const PICKED = {
  decision: `${QUESTION} Yes`, by: 'operator', choice: NAME, question: QUESTION, way: 'way-1', answer: 'Yes', node: 'draft',
  answered_by: OPERATOR, via: 'terminal', actor: { kind: 'person', id: OPERATOR },
};

test('a rescued choice, a mend write without it, then a pick still finds it, and the document owes the answer until it says it', t => {
  const run = atCheckpoint(t);
  lands(run, { node_summaries: { draft: { risks: ['open: thin corpus'] } } });
  assert.deepEqual(risksOf(run), ['open: thin corpus', STORED]);
  assert.deepEqual(choicesAt(readState(run), GATE).map(each => [each.choice, each.state, each.node]), [[NAME, 'unanswered', 'draft']]);

  lands(run, pick({ way: 'way-1' }));
  assert.deepEqual(decisionsAt(run).map(timeless), [PICKED]);
  assert.deepEqual(risksOf(run), ['open: thin corpus', ANSWERED]);
  assert.equal(statusOf(run, GATE), 'pending', 'the checkpoint stays open');
  assert.equal(currentAnswer(decisionsAt(run)), null, 'a pick is no answer to the checkpoint');

  const doc = readState(run);
  assert.deepEqual(choicesAt(doc, GATE), []);
  const owed = owedCorrections(doc, documentsOfRun(doc, run.dir));
  assert.deepEqual(owed.map(each => [each.choice, each.answer, each.at, each.documents]), [[NAME, 'Yes', GATE, [{ node: 'draft', path: 'outputs/draft.md' }]]]);
  draftDocument(run, MENDED);
  assert.deepEqual(owedCorrections(doc, documentsOfRun(doc, run.dir)), []);
});

test('an approval keeps the pick, and so does every later write of the checkpoint', t => {
  const run = atCheckpoint(t);
  lands(run, pick({ words: 'Only for\n a week' }));
  const [own] = decisionsAt(run);
  assert.equal(own.answer, 'Only for a week');
  assert.ok(!Object.hasOwn(own, 'way'), 'own words name no way');
  assert.equal(risksOf(run)[0].answer, 'Only for a week');

  lands(run, answer('publish-draft'));
  const kept = decisionsAt(run);
  assert.deepEqual(kept[0], own);
  assert.equal(currentAnswer(kept).option, 'publish-draft');
  assert.equal(kept.length, 2, 'an answered choice is not left open');
  for (const decisions of [kept, [{ option: 'publish-draft' }], [], null]) {
    lands(run, { node_summaries: { [GATE]: { decisions } } });
    assert.deepEqual(decisionsAt(run)[0], own);
  }
});

test('a pick outlives a revise, and a step that sends the choice open again ends answered with one note', t => {
  const run = atCheckpoint(t);
  lands(run, pick({ way: 'way-1' }));
  const [held] = decisionsAt(run);
  revised(run);
  assert.deepEqual(decisionsAt(run).filter(item => item.choice), [held]);
  assert.equal(statusOf(run, GATE), 'pending');

  const again = notesOf(drafted(run, { risks: [FORM] }));
  assert.deepEqual(again, [`note: node_summaries.draft.risks[0] repeats the choice "${QUESTION}", already answered at ${GATE}: "Yes"; it is recorded as answered`]);
  assert.deepEqual(risksOf(run), [ANSWERED]);
  // Sent back as recorded it says nothing, and another step's copy gets the same state.
  assert.deepEqual(notesOf(lands(run, { node_summaries: { draft: { risks: risksOf(run) } } })), []);
  assert.equal(notesOf(reviewed(run, { risks: [FORM] })).filter(line => line.includes('repeats the choice')).length, 1);
  assert.deepEqual(risksOf(run, 'review'), [ANSWERED]);
  assert.deepEqual(choicesAt(readState(run), GATE), []);

  // A step cannot settle one: only a person's answer does.
  const unanswered = atCheckpoint(t);
  const closed = lands(unanswered, { node_summaries: { draft: { risks: [{ ...STORED, tag: 'resolved' }] } } });
  assert.equal(notesOf(closed).length, 1);
  assert.deepEqual(risksOf(unanswered), [STORED]);
});

test('a second pick at the open checkpoint replaces the first, and the same pick sent again is that pick', t => {
  const run = atCheckpoint(t, { risks: [FORM, SECOND_FORM] });
  lands(run, pick({ way: 'way-1' }));
  const first = decisionsAt(run);
  lands(run, pick({ way: 'way-1' }));
  assert.deepEqual(decisionsAt(run), first);

  lands(run, pick({ way: 'way-2' }));
  assert.deepEqual(decisionsAt(run).map(item => [item.choice, item.way, item.answer]), [[NAME, 'way-2', 'No']]);
  assert.equal(risksOf(run)[0].answer, 'No');

  // Another choice's pick stands beside it.
  const other = choicesAt(readState(run), GATE)[0];
  assert.equal(other.question, SECOND);
  lands(run, pick({ choice: other.choice, way: 'way-1' }));
  assert.deepEqual(picksAt(readState(run), GATE).map(item => item.answer), ['No', 'Its owner']);
  assert.deepEqual(runChoices(readState(run)).map(each => each.state), ['answered', 'answered']);
});

test('redo adds to the held pick and goes with the revise it names; an unknown name, way or closed checkpoint is refused', t => {
  const run = atCheckpoint(t);
  const unknown = refuses(run, pick({ choice: 'choice-nobody-asked-12345678', way: 'way-1' }), 'state-choice-unknown');
  assert.ok(unknown.includes(NAME), 'the open ones are named');
  assert.ok(refuses(run, pick({ way: 'way-9' }), 'state-choice-unknown').includes('way-2'));
  for (const item of [{}, { words: '  ' }, { way: 'way-1', words: 'Maybe' }, { redo: { option: 'send-back', because: 'x' } }, { way: 'way-1', by: 'run' }]) {
    refuses(run, pick(item), 'state-choice-unknown');
  }
  refuses(run, { nodes: { [GATE]: { status: 'completed' } }, ...pick({ way: 'way-1' }) }, 'state-choice-unknown');
  refuses(run, pick({ way: 'way-1' }, 'draft'), 'state-choice-unknown');

  lands(run, pick({ way: 'way-1' }));
  const [held] = decisionsAt(run);
  const redo = { option: 'send-back', because: 'The draft shows no queue.' };
  lands(run, pick({ redo }));
  assert.deepEqual(decisionsAt(run), [{ ...held, redo }]);
  const dropped = lands(run, pick({ redo: { option: 'publish-draft', because: 'It is built.' } }));
  assert.equal(notesOf(dropped).length, 1, 'an option that is no revise of the checkpoint is dropped with a note');
  assert.deepEqual(decisionsAt(run)[0].redo, { because: 'It is built.' });
  lands(run, pick({ redo }));
  revised(run);
  assert.deepEqual(decisionsAt(run)[0], held, 'the revise it names takes the redo, and the pick stays');

  drafted(run, { risks: [] });
  reviewed(run);
  lands(run, answer('publish-draft'));
  refuses(run, pick({ way: 'way-2' }), 'state-choice-unknown');
  refuses(run, pick({ redo }), 'state-choice-unknown');

  // A driver that suspends brings its picks in the checkpoint's answer.
  const driven = atCheckpoint(t);
  lands(driven, { orchestrator: { driver: { kind: 'cockpit' } } });
  refuses(driven, pick({ way: 'way-1' }), 'state-choice-unknown');
});

test('with an after-question note, a pick nobody gave is refused and a person\'s is taken, its note used up', t => {
  const engine = path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs');
  const NOTE = '.ask.result.json';
  const noted = (run, fields) => fs.writeFileSync(path.join(run.dir, NOTE), `${JSON.stringify({ outcome: 'person', at: new Date().toISOString(), questions: ['decision'], ...fields })}\n`);
  const refusedNotes = [
    [{ outcome: 'host' }, { way: 'way-1' }],
    [{ answers: `${NAME}/way-2` }, { way: 'way-1' }],
    [{ answers: `${NAME}/ask-first` }, { way: 'way-1' }],
    [{ answers: 'publish-draft' }, { way: 'way-1' }],
    [{ answers: `${NAME}/way-1` }, { words: 'Yes, but slowly' }],
    [{}, { way: 'way-1' }],
  ];
  for (const [fields, item] of refusedNotes) {
    const run = atCheckpoint(t);
    noted(run, fields);
    refuses(run, pick(item), 'state-answer-needs-person', engine);
    assert.ok(fs.existsSync(path.join(run.dir, NOTE)), 'a refusal never uses up the note');
  }
  for (const [fields, item] of [[{ answers: `${NAME}/way-1` }, { way: 'way-1' }], [{ answers: 'Only for a week', typed: ['decision'] }, { words: 'Only for a week' }]]) {
    const run = atCheckpoint(t);
    noted(run, fields);
    lands(run, pick(item), engine);
    assert.equal(decisionsAt(run)[0].answered_by, OPERATOR);
    assert.ok(!fs.existsSync(path.join(run.dir, NOTE)), 'the note is used up');
    // With the note gone, what contradicts finished work still needs no new answer, and another pick does.
    lands(run, pick({ redo: { option: 'send-back', because: 'The draft shows no queue.' } }), engine);
    refuses(run, pick({ way: 'way-2' }), 'state-answer-needs-person', engine);
  }

  // One note answers one question.
  const two = atCheckpoint(t, { risks: [FORM, SECOND_FORM] });
  const [, other] = choicesAt(readState(two), GATE);
  noted(two, { answers: 'Yes, and its owner', typed: ['decision'] });
  refuses(two, { node_summaries: { [GATE]: { decisions: [{ choice: NAME, way: 'way-1' }, { choice: other.choice, way: 'way-1' }] } } }, 'state-answer-needs-person', engine);
});

test('a continue leaves each unanswered choice open with who and when, the closing checkpoint\'s too, and a revise or a stop leaves none', t => {
  const run = atCheckpoint(t, { risks: [FORM, SECOND_FORM] });
  const second = choicesAt(readState(run), GATE)[1].choice;
  const leftOpen = (doc, gate) => doc.node_summaries[gate].decisions.filter(item => item.left_open);
  revised(run);
  assert.deepEqual(leftOpen(readState(run), GATE), []);
  drafted(run, { risks: [FORM, SECOND_FORM] });
  reviewed(run);

  lands(run, answer('publish-draft'));
  const decisions = decisionsAt(run);
  const at = decisions.findIndex(item => item.option === 'publish-draft');
  assert.deepEqual(decisions.slice(at + 1).map(item => [item.decision, item.choice, item.node, item.by, item.answered_by, item.via, item.at]),
    [[QUESTION, NAME], [SECOND, second]].map(([question, name]) => [`Left open: ${question}`, name, 'draft', 'operator', OPERATOR, 'terminal', decisions[at].at]));
  assert.equal(currentAnswer(decisions).option, 'publish-draft');
  assert.deepEqual(risksOf(run)[0], LEFT_OPEN);

  // The next checkpoint closes the draft again and neither asks nor repeats them.
  lands(run, { nodes: { publish: { status: 'completed' } }, node_summaries: { publish: { summary: 'Published.', risks: [FORM] } } });
  assert.deepEqual(risksOf(run, 'publish'), [LEFT_OPEN]);
  assert.deepEqual(choicesAt(readState(run), 'final-approval'), []);
  refuses(run, pick({ way: 'way-1' }, 'final-approval'), 'state-choice-unknown');
  lands(run, answer('close', 'final-approval'));
  assert.deepEqual(leftOpen(readState(run), 'final-approval'), []);
  assert.equal(leftOpen(readState(run), GATE).length, 2);

  const stopped = atCheckpoint(t);
  lands(stopped, answer('abandon'));
  assert.deepEqual(leftOpen(readState(stopped), GATE), []);
  assert.deepEqual(risksOf(stopped), [STORED]);

  // The closing checkpoint, raised for a held choice, leaves its stretch's choices open too.
  const engine = scratchPlugin(t, { policy: JSON.parse(fs.readFileSync(path.join(FIXTURES, 'policy/questions.json'), 'utf8')) });
  const closing = scratch(t);
  const send = patch => lands(closing, patch, engine);
  send(freezePatch({ definition: path.join(FIXTURES, 'definitions/held-closing.yml'), orchestrator: { options: { ceiling: 'advice' }, driver: { kind: 'dispatch', cwd: '/work' } } }).patch);
  send({ nodes: { outline: { status: 'completed' } }, node_summaries: { outline: { summary: 'Outlined.' } } });
  send(answer('continue-past-outline', 'outline-approval'));
  send({ nodes: { choosing: { status: 'running' } } });
  const options = [{ id: 'a', label: 'Choice A', recommended: true }, { id: 'b', label: 'Choice B' }];
  send({ node_summaries: { choosing: { question_set: { questions: [{ id: 'choosing-choice', question: 'Which finish?', options, triage: { version: 1, class: 'approve', family: 'area-family' } }] } } } });
  send({ nodes: { choosing: { status: 'completed', values: { wants_audit: false } }, audit: { status: 'skipped' } }, node_summaries: { choosing: { summary: 'Chose.', risks: [FORM] } } });
  send({ nodes: { tidy: { status: 'completed' }, closing: { status: 'running' } }, node_summaries: { tidy: { summary: 'Tidied.', risks: [SECOND_FORM] } } });
  send({ orchestrator: { driver: { kind: 'terminal' } } });
  const held = 'held-approval';
  send(pick({ way: 'way-2' }, held));
  send(answer('continue', held));
  const end = readState(closing);
  assert.deepEqual(picksAt(end, held).map(item => item.answer), ['No']);
  assert.deepEqual(leftOpen(end, held).map(item => [item.question, item.node, item.answered_by]), [[SECOND, 'tidy', OPERATOR]]);
});

test('a continue given after the definition was edited leaves the choice open as the question said, and a revise or a stop leaves none', t => {
  const edited = () => {
    const run = atCheckpoint(t);
    const file = path.join(run.dir, '..', '..', 'definitions', 'recording.yml');
    const text = fs.readFileSync(file, 'utf8');
    // The way on sets no value, so only the definition says that it is one.
    fs.writeFileSync(file, text.replace('uses: direct:publish', 'uses: direct:publish-later'));
    assert.notEqual(fs.readFileSync(file, 'utf8'), text);
    return run;
  };
  const leftOpen = run => decisionsAt(run).filter(item => item.left_open);

  const run = edited();
  const asked = verb(['gate-brief', `--state=${run.state}`, `--node=${GATE}`, '--ask', '--picker=rich']);
  assert.equal(asked.code, 0, asked.stderr);
  assert.match(asked.stderr, /^warning: gate-brief-graph-drift/m);
  assert.match(asked.stdout, /The choice is recorded as left open by you/);
  lands(run, answer('publish-draft'));
  assert.deepEqual(leftOpen(run).map(item => [item.question, item.choice, item.node, item.answered_by, item.via]), [[QUESTION, NAME, 'draft', OPERATOR, 'terminal']]);
  assert.deepEqual(risksOf(run), [LEFT_OPEN]);
  const context = verb(['prior-context', `--state=${run.state}`, '--node=publish']);
  assert.equal(context.code, 0, context.stderr);
  assert.ok(context.stdout.includes(`left open at ${GATE}: do not settle it`), context.stdout);

  for (const option of ['send-back', 'abandon']) {
    const other = edited();
    if (option === 'abandon') lands(other, answer(option));
    else revised(other, option);
    assert.deepEqual(leftOpen(other), [], option);
    assert.ok(risksOf(other).every(risk => risk.left_open === undefined), option);
  }
});

test('a choice sent with its ways in `change` is that one choice, before the document is read and after the answer', t => {
  const run = frozen(t);
  drafted(run, { risks: [{ risk: `Your choice: ${QUESTION}`, tag: 'open', change: 'Yes — it waits for its return | No' }] });
  assert.deepEqual(risksOf(run), [STORED]);
  reviewed(run);
  lands(run, pick({ way: 'way-1' }));
  assert.deepEqual(risksOf(run), [ANSWERED]);
  // Sent again the same way, it is still the one choice.
  lands(run, { node_summaries: { draft: { risks: [{ risk: `Your choice: ${QUESTION}`, tag: 'open', change: 'Yes — it waits for its return | No' }] } } });
  assert.deepEqual(risksOf(run), [ANSWERED]);
});

test('a question the session writes without its quotation marks is the document\'s one choice, and other ways or words are another', t => {
  const quoted = 'How long is "one week" for the readers\u2019 list?';
  const plain = 'How long is one week for the readers list?';
  const line = question => `Your choice: ${question} \u2192 Seven days \u2014 weekends count | Five days`;
  const ways = [{ way: 'Seven days', brings: 'weekends count' }, { way: 'Five days' }];
  const held = risks => {
    const run = frozen(t, MARKED.replace(FORM, line(quoted)));
    drafted(run, { risks });
    return { run, choices: runChoices(readState(run)) };
  };
  const { run, choices } = held([{ risk: plain, tag: 'open', ways }]);
  assert.equal(choices.length, 1);
  assert.equal(risksOf(run).filter(risk => risk.ways).length, 1, 'recorded once');
  // Answered under it, neither wording is left open.
  const [{ choice }] = choices;
  lands(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } });
  reviewed(run);
  lands(run, pick({ choice, way: 'way-1' }));
  assert.deepEqual(runChoices(readState(run)).map(each => [each.state, each.answer]), [['answered', 'Seven days']]);
  assert.equal(held([{ risk: plain, tag: 'open', ways: [ways[0], { way: 'Ten days' }] }]).choices.length, 2, 'other ways');
  assert.equal(held([{ risk: 'How long is one month for the readers list?', tag: 'open', ways }]).choices.length, 2, 'other words, the same ways');
});

test('a marked question sent with no ways gives way to the document\'s choice, and to the one held', t => {
  const run = frozen(t);
  drafted(run, { risks: [{ risk: 'A shelf can be full.', tag: 'tradeoff' }, { risk: `Your choice: ${QUESTION}`, tag: 'open' }] });
  assert.deepEqual(risksOf(run), [{ risk: 'A shelf can be full.', tag: 'tradeoff' }, STORED]);
  lands(run, { node_summaries: { draft: { risks: [{ risk: `Your choice: ${QUESTION}`, tag: 'open' }] } } });
  assert.deepEqual(risksOf(run), [STORED]);
});

test('a choice marked under another heading is lifted, asked, answered and corrected like any other, and once in two places', t => {
  for (const eol of ['\n', '\r\n']) {
    const text = `# Draft\n\n## TL;DR\nYou get a queue.\n\n## Choices still open\n\n${FORM}\n\n## What you approve\n- **Your choice:** nothing is left to choose.\n`.replace(/\n/g, eol);
    const run = frozen(t, text);
    assert.ok(notesOf(drafted(run)).some(line => line.includes(`added to draft's open items the choice "${QUESTION}", marked in outputs/draft.md`)));
    assert.deepEqual(risksOf(run), [STORED]);
    lands(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } });
    reviewed(run);
    assert.deepEqual(choicesAt(readState(run), GATE).map(each => each.choice), [NAME]);
    assert.ok(lands(run, pick({ way: 'way-1' })).stdout.includes(CORRECT), 'the document owes the answer');
    draftDocument(run, MENDED);
    const doc = readState(run);
    assert.deepEqual(owedCorrections(doc, documentsOfRun(doc, run.dir)), []);
  }
  const twice = frozen(t, `${MARKED}\n## Choices still open\n\n${FORM}\n`);
  drafted(twice, { risks: [FORM] });
  assert.deepEqual(risksOf(twice).map(item => (typeof item === 'string' ? item : item.choice)).length, 1, 'in the state and in two places of the document');
});

test('a marked line kept as history once it is answered is not asked again, not open and owes nothing, also in a later step\'s document', t => {
  for (const heading of ['## Key Decisions', '## Questions asked', '## Background\n\n### Questions the person answered']) {
    const kept = `# Draft\n\n## TL;DR\nYou get a queue.\n\n${heading}\n- ${FORM}\n`;
    const run = atCheckpoint(t, { text: kept });
    assert.deepEqual(choicesAt(readState(run), GATE).map(each => each.choice), [NAME], 'nobody has answered it, so it is asked');
    lands(run, pick({ way: 'way-1' }));
    assert.deepEqual(risksOf(run), [ANSWERED], heading);
    const doc = readState(run);
    assert.deepEqual([choicesAt(doc, GATE), owedCorrections(doc, documentsOfRun(doc, run.dir))], [[], []], heading);
    assert.deepEqual(documentFaults(kept, 'document', { choices: runChoices(doc) }), [], 'and the check has no word on it');
  }
  const home = fs.mkdtempSync(path.join(scratch(t).root, 'later-'));
  const file = path.join(home, 'later.yml');
  fs.writeFileSync(file, 'name: later\nversion: 1\ndescription: "Two documents."\nnodes:\n  first:\n    uses: direct:first\n    needs: []\n    outputs:\n      artifacts: {doc: outputs/first.md}\n  second:\n    uses: direct:second\n    needs: [first]\n    outputs:\n      artifacts: {doc: outputs/second.md}\n  approval:\n    type: gate\n    needs: [second]\n    ask: "Ready. Approve it?"\n    options:\n      approve: continue\n      stop-here: stop\ndocument_kinds:\n  first: {doc: document}\n  second: {doc: document}\n');
  fs.writeFileSync(path.join(home, 'later.md'), '# Later\n\n## `first`\n\nWrite.\n\n## `second`\n\nWrite.\n');
  const run = scratch(t);
  freeze(run, { definition: file });
  fs.mkdirSync(path.join(run.dir, 'outputs'), { recursive: true });
  const text = `# Notes\n\n## TL;DR\nYou get a queue.\n\n## Questions asked\n\n${FORM}\n`;
  for (const name of ['first', 'second']) fs.writeFileSync(path.join(run.dir, `outputs/${name}.md`), text);
  lands(run, { nodes: { first: { status: 'completed' } }, node_summaries: { first: { summary: 'Written.', decisions: [{ decision: 'Yes', by: 'operator', question_id: 'first-queue', question: QUESTION, answer: 'Yes' }] } } });
  lands(run, { nodes: { second: { status: 'completed' } }, node_summaries: { second: { summary: 'Written.' } } });
  const doc = readState(run);
  assert.deepEqual(choicesAt(doc, 'approval'), []);
  assert.deepEqual(runChoices(doc).filter(each => each.state !== 'answered'), []);
  assert.deepEqual(owedCorrections(doc, documentsOfRun(doc, run.dir)), []);
});

test('a line in a file the step does not declare, such as a copy carried from another run, is no choice of this run', t => {
  const run = frozen(t, '# Draft\n\n## TL;DR\nYou get a queue.\n');
  fs.mkdirSync(path.join(run.dir, 'context/research-context'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, 'context/research-context/report.md'), MARKED);
  drafted(run);
  assert.equal(risksOf(run), undefined);
});

test('a choice answered inside the step is not opened by its line under another heading', t => {
  const run = frozen(t, `# Draft\n\n## Choices\n\n${FORM}\n`);
  drafted(run, { decisions: [{ decision: 'Yes', by: 'operator', question_id: NAME, question: QUESTION, answer: 'Yes' }] });
  assert.deepEqual(choicesAt(readState(run), GATE), []);
});

test('a lifted choice beside plain open points asks the session to take out the one that says the same', t => {
  const run = frozen(t);
  const points = ['Not settled whether a lent book can wait.', 'The list is long.', 'The desk is small.', 'The shelf is full.'];
  const line = shown => `note: draft's open items also hold ${shown}. Where one of these asks the same as a choice added here, send node_summaries.draft.risks again without it, or the person is shown it twice`;
  const printed = drafted(run, { risks: [...points.map(risk => ({ risk, tag: 'open' })), { risk: 'It costs a slip.', tag: 'tradeoff' }] });
  assert.ok(notesOf(printed).includes(line(`"${points[0]}", "${points[1]}", "${points[2]}" and 1 more`)), printed.stdout + printed.stderr);
  const sole = drafted(frozen(t), { risks: [{ risk: points[0], tag: 'open' }] });
  assert.ok(notesOf(sole).includes(line(`"${points[0]}"`)));
  for (const quiet of [drafted(frozen(t)), drafted(frozen(t), { risks: [{ risk: 'It costs a slip.', tag: 'tradeoff' }] }), drafted(frozen(t), { risks: [FORM, { risk: points[0], tag: 'open' }] }),
    drafted(frozen(t), { risks: [{ risk: 'The desk would lose slips.', tag: 'stop' }, { risk: 'Who prints the slips?', tag: 'open' }, SECOND_FORM], decisions: [{ decision: 'The desk', by: 'operator', question_id: 'draft-slips', question: 'Who prints the slips?', answer: 'The desk' }] })]) {
    assert.ok(!notesOf(quiet).some(each => each.includes('also hold')), quiet.stdout + quiet.stderr);
  }
});

test('the latest pick is the one given last by the clock, whatever offset its time carries', () => {
  const picked = (answer, at) => ({ choice: NAME, question: QUESTION, answer, by: 'operator', ...(at === undefined ? {} : { at }) });
  const answered = (...decisions) => runChoices({
    workflow: { nodes: { draft: { status: 'completed' }, one: { kind: 'gate', needs: ['draft'] } } },
    node_summaries: { draft: { risks: [STORED] }, one: { decisions } },
  })[0].answer;
  assert.equal(answered(picked('No', '2026-01-05T08:45:00-02:00'), picked('Yes', '2026-01-05T09:30:00Z')), 'No');
  assert.equal(answered(picked('Yes', '2026-01-05T09:30:00Z'), picked('No', '2026-01-05T11:00:00+02:00')), 'Yes');
  assert.equal(answered(picked('Yes', '2026-01-05T09:30:00Z'), picked('No', '2026-01-05T10:30:00+01:00')), 'No', 'one moment: the one recorded last');
  assert.equal(answered(picked('Yes'), picked('No')), 'No');
  assert.equal(answered(picked('Yes', '2026-01-05T09:30:00Z'), picked('No')), 'Yes');
});

test('a change that names one way, and a question with no mark, stay ordinary points', t => {
  const run = frozen(t, '# Draft\n');
  drafted(run, { risks: [{ risk: 'Your choice: Who pays?', tag: 'open', change: 'the owner' }, { risk: 'Who may lend?', tag: 'open', change: 'Owners | Anyone' }] });
  assert.deepEqual(risksOf(run).map(({ risk, change, ways }) => [risk, change, ways]), [['Your choice: Who pays?', 'the owner', undefined], ['Who may lend?', 'Owners | Anyone', undefined]]);
});

test('an answer inside a later step under the choice\'s name closes it, and one the run gave itself settles nothing', t => {
  const run = atCheckpoint(t);
  lands(run, answer('publish-draft'));
  const inStep = item => ({ node_summaries: { publish: { decisions: [{ question_id: NAME, question: QUESTION, ...item }] } } });
  lands(run, inStep({ decision: 'Yes', answer: 'Yes', by: 'run', rationale: 'the code says so' }));
  assert.deepEqual(risksOf(run), [LEFT_OPEN]);
  lands(run, inStep({ answer: 'Yes (Recommended)', by: 'operator' }));
  assert.deepEqual(risksOf(run), [ANSWERED]);
  const [choice] = runChoices(readState(run));
  assert.deepEqual([choice.state, choice.answer, choice.way, choice.at], ['answered', 'Yes', 'way-1', 'publish']);

  // The rescue of a marked choice passes over a decision the run took, never over a person's answer.
  for (const [by, risks] of [['run', [STORED]], ['operator', undefined]]) {
    const fresh = frozen(t);
    drafted(fresh, { decisions: [{ decision: 'Yes', question: QUESTION, answer: 'Yes', by, rationale: 'the code says so' }] });
    assert.deepEqual(risksOf(fresh), risks, by);
  }

  // A patch's left_open is taken on a sub-run step alone.
  const patched = atCheckpoint(t);
  lands(patched, { node_summaries: { draft: { risks: [{ ...STORED, left_open: true }] } } });
  assert.deepEqual(risksOf(patched), [STORED]);
  const parent = scratch(t);
  freeze(parent, { definition: path.join(FIXTURES, 'definitions/held-closing.yml') });
  for (const risks of [[{ ...STORED, left_open: true }], [FORM]]) {
    lands(parent, { node_summaries: { audit: { summary: 'Audited.', risks } } });
    assert.deepEqual(risksOf(parent, 'audit'), [LEFT_OPEN]);
  }

  // The count of revisions leaves out the times a checkpoint was only asked again.
  assert.deepEqual([{}, { attempt: '3' }, { attempt: 4, asked_again: '2' }, { attempt: 1, asked_again: 5 }, null].map(revisionAttempt), [1, 3, 2, 1, 1]);
});

// ---------------------------------------------------------------------------
// the correction an answer owes, and what a write, a brief and a resume say of it
// ---------------------------------------------------------------------------

const CORRECT = 'correct: outputs/draft.md — say the answer where the choice stood: take the "Your choice:" line out, '
  + `add "${QUESTION} Yes — chosen by a person" to Key Decisions, and change every other line the answer changes. Never "you" for who chose, and no more than they said`;
const CHECK = 'check: when the answer contradicts screens already drawn or work already built, record it through write-state: '
  + `{"node_summaries": {"${GATE}": {"decisions": [{"choice": "${NAME}", "redo": {"option": "<revise id>", "because": "<what no longer matches, one line>"}}]}}}`;

/** The review run with the draft marked, as `frozen`, but with a project config and an explainer page declared when asked; `definition` edits the definition. */
function configured(t, { config = null, explainer = false, definition = source => source } = {}) {
  const run = scratch(t);
  const dir = path.join(run.dir, '..', '..', 'definitions');
  fs.mkdirSync(dir, { recursive: true });
  const source = definition(fs.readFileSync(REVISE, 'utf8')).replace('artifacts: {doc: outputs/draft.md}',
    `artifacts: {doc: outputs/draft.md${explainer ? ', page: outputs/draft-explainer.html' : ''}}`);
  fs.writeFileSync(path.join(dir, 'recording.yml'), `${source}document_kinds:\n  draft: {doc: document}\n`);
  fs.copyFileSync(path.join(FIXTURES, 'definitions/revise.md'), path.join(dir, 'recording.md'));
  if (config !== null) {
    fs.mkdirSync(path.join(run.root, '.maister'), { recursive: true });
    fs.writeFileSync(path.join(run.root, '.maister', 'config.yml'), config);
  }
  const { patch } = freezePatch({ definition: path.join(dir, 'recording.yml') });
  const frozenResult = runScript(ENGINE, ['write-state', `--state=${run.state}`], patch, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(frozenResult.code, 0, frozenResult.stderr);
  fs.mkdirSync(path.join(run.dir, 'outputs'), { recursive: true });
  draftDocument(run, MARKED);
  if (explainer) fs.writeFileSync(path.join(run.dir, 'outputs/draft-explainer.html'), '<p>page</p>');
  drafted(run);
  lands(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } });
  reviewed(run);
  return run;
}

const briefOf = (run, node = GATE) => {
  const result = runScript(ENGINE, ['node-brief', `--state=${run.state}`, `--node=${node}`], undefined, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(result.code, 0, result.stderr);
  return result.stdout;
};

test('a pick prints chosen, correct, check and then, and the correction is owed until the document says it', t => {
  const run = atCheckpoint(t);
  const result = lands(run, pick({ way: 'way-1' }));
  const lines = result.stdout.split('\n');
  const at = lines.indexOf(`chosen: ${QUESTION} Yes`);
  assert.ok(at > 0, result.stdout);
  assert.deepEqual(lines.slice(at, at + 4), [`chosen: ${QUESTION} Yes`, CORRECT, CHECK, `then: node-brief --state=${shellPath(run.state)} --node=${GATE}`]);
  assert.ok(!lines.some(line => line.startsWith('rebuild:')), 'no explainer is declared');
  // Sending the held pick again is no new answer: nothing is printed.
  assert.ok(!lands(run, pick({ way: 'way-1' })).stdout.includes('chosen:'));
  // The run's own answer settles nothing, and says nothing.
  assert.ok(!lands(run, { node_summaries: { draft: { summary: 'Drafted again.' } } }).stdout.includes('chosen:'));
});

test('a detail the document added is recorded in the answer and credited to the document, not to the person', t => {
  const answerIn = run => picksAt(readState(run), GATE)[0].answer;
  const correct = result => result.stdout.split('\n').find(line => line.startsWith('correct: '));
  const credited = `add "${QUESTION} <their choice> — chosen by a person; 7 days, as the document recommends" to Key Decisions, where <their choice> is only the part of "A few days`;
  const JOINED = 'A few days (7 days, as the document recommends)';
  for (const sent of [
    { words: 'A few days', detail: '7 days' }, { words: 'A few days', detail: '(7 days, as the document recommends).' }, { words: 'A few days.', detail: '7 days' },
    // An older session put the detail into the words by hand.
    { words: JOINED }, { words: JOINED, detail: '7 days' },
  ]) {
    const run = atCheckpoint(t);
    const result = lands(run, pick(sent));
    assert.equal(answerIn(run), sent.words === 'A few days.' ? JOINED.replace('days (', 'days. (') : JOINED, JSON.stringify(sent));
    assert.ok(result.stdout.includes(`\nchosen: ${QUESTION} ${answerIn(run)}\n`), result.stdout);
    assert.ok(correct(result).includes(credited), correct(result));
    assert.match(result.stdout, /^words: the person said "A few days\.?"\. If these words ask for anything beyond the choice/m, 'the person\'s words without the detail');
    assert.ok(!Object.hasOwn(picksAt(readState(run), GATE)[0], 'detail'), 'no key of its own is recorded');
    // The person's words alone, sent again, are the answer held.
    assert.ok(!lands(run, pick({ words: sent.words === JOINED ? 'A few days' : sent.words })).stdout.includes('chosen:'));
    assert.match(answerIn(run), /\(7 days, as the document recommends\)$/);
  }

  const way = atCheckpoint(t);
  assert.match(lands(way, pick({ way: 'way-1', detail: '7 days' })).stderr, /note: dropped the detail of node_summaries\.review-approval\.decisions\[0\]: a listed way is complete/);
  assert.equal(answerIn(way), 'Yes');
});

test('a way sent as words with the picker\'s mark is that way: no words to read again, and the document says the way', t => {
  for (const said of ['Yes (Recommended)', 'yes', 'Yes']) {
    const { stdout } = lands(atCheckpoint(t), pick({ words: said }));
    assert.match(stdout, /^chosen: /m, said);
    assert.doesNotMatch(stdout, /^words: |<their choice>/m, said);
    assert.match(stdout, /^correct: .* yes — chosen by a person" to Key Decisions, and change/im, said);
  }
});

test('the words and the detail of an answer are told apart, whatever brackets either holds', () => {
  for (const [words, detail] of [['A few days', '7 days'], ['A few (or more)', '7 days (closed days count)'], ['Soon', 'by 21:00']]) {
    assert.deepEqual(creditOf(withDetail(words, detail)), { words, detail });
  }
  assert.deepEqual(creditOf(withDetail('Soon', 'by 21:00)')), { words: 'Soon', detail: 'by 21:00' });
  assert.equal(withDetail('Soon', ''), 'Soon');
  assert.equal(withDetail('', '7 days'), '');
  for (const text of ['A few days', 'A few days (7 days)', '(7 days, as the document recommends)', '7 days, as the document recommends', undefined]) assert.equal(creditOf(text).detail, null, text);
});

test('a choice raised by a step whose documents do not mark it, or that has none, gets no correct line', t => {
  const run = atCheckpoint(t, { text: '# Draft\n\n## TL;DR\nYou get a queue.\n', risks: [FORM] });
  const result = lands(run, pick({ way: 'way-2' }));
  assert.match(result.stdout, new RegExp(`^chosen: ${QUESTION.replace('?', '\\?')} No$`, 'm'));
  assert.match(result.stdout, /^correct: outputs\/draft\.md — say the answer/m, 'the raising step\'s own document is named');

  // A step that declares no document has nothing to correct.
  const plain = scratch(t);
  freeze(plain, { definition: REVISE });
  lands(plain, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Drafted.', risks: [FORM] } } });
  lands(plain, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } });
  reviewed(plain);
  const bare = lands(plain, pick({ way: 'way-1' }));
  assert.match(bare.stdout, /^chosen: /m);
  assert.doesNotMatch(bare.stdout, /^correct:/m);
});

test('rebuild is printed only once no choice is left unanswered and an explainer is on disk', t => {
  const run = configured(t, { explainer: true });
  lands(run, { node_summaries: { draft: { risks: [FORM, SECOND_FORM] } } });
  const first = lands(run, pick({ way: 'way-1' }));
  assert.doesNotMatch(first.stdout, /^rebuild:/m, 'one choice is still unanswered');
  const second = lands(run, { node_summaries: { [GATE]: { decisions: [{ choice: choicesAt(readState(run), GATE)[0].choice, way: 'way-1' }] } } });
  assert.match(second.stdout, /^rebuild: outputs\/draft-explainer\.html — built from the corrected documents: have its writer write it again, as its step says$/m);

  const without = configured(t, { explainer: true });
  fs.rmSync(path.join(without.dir, 'outputs/draft-explainer.html'));
  assert.doesNotMatch(lands(without, pick({ way: 'way-1' })).stdout, /^rebuild:/m, 'the page is not on disk');
});

test('an answer inside a later step prints its chosen and correct lines', t => {
  const run = atCheckpoint(t);
  lands(run, answer('publish-draft'));
  const result = lands(run, { node_summaries: { publish: { decisions: [{ question_id: NAME, question: QUESTION, answer: 'Yes', by: 'operator' }] } } });
  const lines = result.stdout.split('\n');
  const at = lines.indexOf(`chosen: ${QUESTION} Yes`);
  assert.ok(at >= 0, result.stdout);
  assert.equal(lines[at + 1], CORRECT);
  assert.ok(!lines.some(line => line.startsWith('check:') || line.startsWith('then:')), 'a step has no checkpoint to go on at');
});

test('a brief names the owed correction first and stops once it is made', t => {
  const run = atCheckpoint(t);
  assert.doesNotMatch(briefOf(run), /^correct:/m);
  lands(run, pick({ way: 'way-1' }));
  const owed = briefOf(run);
  assert.ok(owed.includes(`${CORRECT}\n`), owed);
  assert.ok(owed.indexOf(CORRECT) < owed.indexOf('question:'), 'before the question');
  draftDocument(run, MENDED);
  assert.doesNotMatch(briefOf(run), /^correct:/m);
});

test('a checkpoint that passes by itself asks while a choice is open, does not pass while a correction is owed, then passes', t => {
  const run = configured(t, { config: 'workflows:\n  review-loop:\n    auto_continue: [review-approval]\n' });
  const open = briefOf(run);
  assert.doesNotMatch(open, /^decided:/m);
  assert.match(open, /a product choice is still open; the gate is asked as usual/);

  lands(run, pick({ way: 'way-1' }));
  const owed = briefOf(run);
  assert.doesNotMatch(owed, /^decided:/m);
  assert.match(owed, /outputs\/draft\.md still calls a choice open that you answered; the gate is asked as usual/);
  assert.equal(statusOf(run, GATE), 'pending');

  draftDocument(run, MENDED);
  assert.match(briefOf(run), /^decided: review-approval — publish-draft, by the project's config/m);
  assert.equal(statusOf(run, GATE), 'completed');
});

test('a pick recorded with --next asks nothing while its correction is owed: the then line leads on, past a checkpoint that passes by itself and to a normal one', t => {
  const passing = 'workflows:\n  review-loop:\n    auto_continue: [review-approval]\n';
  for (const config of [passing, null]) {
    const run = configured(t, { config });
    const result = runScript(ENGINE, ['write-state', `--state=${run.state}`, '--next'], pick({ way: 'way-1' }), { CLAUDE_PROJECT_DIR: run.root });
    assert.equal(result.code, 0, result.stderr);
    const then = `then: node-brief --state=${shellPath(run.state)} --node=${GATE}`;
    assert.ok(result.stdout.includes(`${CORRECT}\n`), result.stdout);
    assert.ok(result.stdout.trimEnd().endsWith(then), `nothing is printed after the then line: ${result.stdout}`);
    assert.equal(statusOf(run, GATE), 'pending');

    draftDocument(run, MENDED);
    const led = briefOf(run);
    if (config === null) {
      assert.doesNotMatch(led, /^decided:/m);
      assert.match(led, /^question:/m);
      assert.equal(statusOf(run, GATE), 'pending');
    } else {
      assert.match(led, /^decided: review-approval — publish-draft, by the project's config/m);
      assert.equal(statusOf(run, GATE), 'completed');
    }
  }
});

test('a checkpoint that passes by itself waits for the correction of a choice handed on from before an earlier checkpoint', t => {
  const last = 'final-approval';
  // Without the side step, the draft is behind the first checkpoint alone.
  const run = configured(t, {
    config: `workflows:\n  review-loop:\n    auto_continue: [${last}]\n`,
    definition: source => source.replace('needs: [review-approval, side-note]', 'needs: [review-approval]'),
  });
  lands(run, { node_summaries: { draft: { risks: [{ risk: FORM, tag: 'later', step: 'publish' }] } } });
  lands(run, answer('publish-draft'));
  lands(run, { nodes: { publish: { status: 'completed' } }, node_summaries: { publish: { summary: 'Published.' } } });
  assert.deepEqual(choicesAt(readState(run), last).map(each => each.choice), [NAME]);
  assert.ok(lands(run, pick({ way: 'way-1' }, last)).stdout.includes(`${CORRECT}\n`));

  const owed = briefOf(run, last);
  assert.doesNotMatch(owed, /^decided:/m);
  assert.ok(owed.includes(`${CORRECT}\n`), owed);
  assert.equal(statusOf(run, last), 'pending');

  draftDocument(run, MENDED);
  assert.match(briefOf(run, last), /^decided: final-approval — close, by the project's config/m);
  assert.equal(statusOf(run, last), 'completed');
});

test('a resumed run lists choices_owed and puts the correction first in next', t => {
  const run = atCheckpoint(t);
  const check = () => JSON.parse(verb(['resume-check', `--state=${run.state}`]).stdout);
  assert.ok(!Object.hasOwn(check(), 'choices_owed'));
  lands(run, pick({ way: 'way-1' }));
  const owed = check();
  assert.deepEqual(owed.choices_owed, [{ node: GATE, choice: NAME, question: QUESTION, answer: 'Yes', documents: ['outputs/draft.md'] }]);
  assert.ok(owed.next.startsWith(`${CORRECT}; `), owed.next);
  draftDocument(run, MENDED);
  const done = check();
  assert.ok(!Object.hasOwn(done, 'choices_owed'));
  assert.ok(!done.next.includes('correct:'));
});

test('an answer to a choice that may not have been asked draws a note naming it, and one that was asked draws none', async t => {
  const { choiceName } = await import('../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs');
  const FIRST = 'Until when may a late text go out?';
  const THEN = 'What happens to a late text that misses the latest time?';
  const risks = [`Your choice: ${FIRST} → 21:00 — early | 22:00 — late`, `Your choice: ${THEN} → Sent anyway — at night | Dropped — nobody reads it`];
  const [one, two] = [FIRST, THEN].map(choiceName);
  const sent = (run, decisions, engine = ENGINE) => notesOf(lands(run, { node_summaries: { [GATE]: { decisions } } }, engine)).filter(line => line.includes('Your answer also settled this:'));
  const tell = (answer, question) => `"Your answer also settled this: ${question} I took it as: ${answer}." Add any detail it leaves open, such as an hour or an amount`;
  const unasked = (answer, question) => `note: "${question}" was not asked, and "${answer}" is now its answer. Before anything else, tell the person: ${tell(answer, question)}`;
  const unseen = (answer, question) => `note: did you ask "${question}"? If you did, ignore this. If not, "${answer}" is now its answer and the person does not know. `
    + `Before anything else, tell them: ${tell(answer, question)}`;
  const REST = 'Send what is left the next morning';
  const fresh = () => atCheckpoint(t, { text: '# Draft\n', risks });

  for (const [what, first, then, apart, together] of [
    ['the first picked, the second in words', { way: 'way-1' }, { words: REST }, [unseen(REST, THEN)], [unasked(REST, THEN)]],
    ['a detail added to each', { words: 'Not too late (21:00, as the document recommends)' }, { words: `${REST} (at 9:00)` }, [unseen(`${REST} (at 9:00)`, THEN)], [unasked(`${REST} (at 9:00)`, THEN)]],
    ['a listed way for the second, at once', { words: 'Not too late' }, { way: 'way-1' }, [unseen('Sent anyway', THEN)], [unasked('Sent anyway', THEN)]],
  ]) {
    const each = fresh();
    assert.deepEqual(sent(each, [{ choice: one, ...first }]), [], `${what}: the first was asked`);
    assert.deepEqual(sent(each, [{ choice: two, ...then }]), apart, `${what}: in a write of its own`);
    assert.deepEqual(sent(each, [{ choice: two, ...then }]), [], `${what}: sent again, it is no news`);
    for (const decisions of [[{ choice: one, ...first }, { choice: two, ...then }], [{ choice: two, ...then }, { choice: one, ...first }]]) {
      const both = fresh();
      assert.deepEqual(sent(both, decisions), together, `${what}: in one write`);
      assert.equal(picksAt(readState(both), GATE).length, 2);
    }
  }

  const ahead = fresh();
  assert.deepEqual(sent(ahead, [{ choice: two, words: REST }]), [unasked(REST, THEN)], 'words for a choice whose turn has not come');
  assert.deepEqual(sent(ahead, [{ choice: two, words: 'Drop it' }]), [], 'an answer corrected');
  assert.deepEqual(sent(fresh(), [{ choice: two, way: 'way-1' }]), [unasked('Sent anyway', THEN)], 'a listed way for a choice whose turn has not come');

  // A listed way for the choice whose turn it is: told only when it is recorded too soon after the print, or after the answer before it, for a question to have been asked.
  const secondsAgo = seconds => new Date(Date.now() - seconds * 1000).toISOString();
  const printedAt = (run, at, node = GATE) => {
    fs.mkdirSync(path.join(run.dir, 'display'), { recursive: true });
    fs.writeFileSync(path.join(run.dir, 'display/brief.json'), `${JSON.stringify({ version: 1, node, title: 'Review', kind: 'gate', printed: at })}\n`);
  };
  const answeredAt = (run, at) => fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replace(/\bat: "[^"]*"/g, `at: "${at}"`));
  for (const [what, print, before, told] of [
    ['a second after the print', 1, 60, true],
    ['30 seconds after the print', 30, 60, false],
    ['6 seconds after the print, the quickest a question was seen to take', 6, 60, false],
    ['a print long ago and an answer a second ago', 60, 1, true],
    ['no print to read, the answer before it a second ago', null, 1, true],
    ['no print to read, the answer before it a minute ago', null, 60, false],
  ]) {
    const run = fresh();
    sent(run, [{ choice: one, way: 'way-1' }]);
    answeredAt(run, secondsAgo(before));
    assert.ok(Date.now() - Date.parse(picksAt(readState(run), GATE)[0].at) >= before * 1000, what);
    fs.rmSync(path.join(run.dir, 'display/brief.json'), { force: true });
    if (print !== null) printedAt(run, secondsAgo(print));
    assert.deepEqual(sent(run, [{ choice: two, way: 'way-1' }]), told ? [unseen('Sent anyway', THEN)] : [], what);
  }
  const elsewhere = fresh();
  sent(elsewhere, [{ choice: one, way: 'way-1' }]);
  answeredAt(elsewhere, secondsAgo(60));
  printedAt(elsewhere, secondsAgo(1), 'draft');
  assert.deepEqual(sent(elsewhere, [{ choice: two, way: 'way-1' }]), [], 'another step\'s print says nothing of this checkpoint');

  // A note that a person answered the last question says it was asked.
  const engine = path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs');
  const noted = fresh();
  const answers = value => fs.writeFileSync(path.join(noted.dir, '.ask.result.json'), `${JSON.stringify({ outcome: 'person', at: '2026-01-05T10:00:00.000Z', questions: ['decision'], answers: value, ...(value === REST ? { typed: ['decision'] } : {}) })}\n`);
  answers(`${one}/way-1`);
  assert.deepEqual(sent(noted, [{ choice: one, way: 'way-1' }], engine), []);
  answers(REST);
  assert.deepEqual(sent(noted, [{ choice: two, words: REST }], engine), []);
  const picked = fresh();
  const pick = value => fs.writeFileSync(path.join(picked.dir, '.ask.result.json'), `${JSON.stringify({ outcome: 'person', at: '2026-01-05T10:00:00.000Z', questions: ['decision'], answers: value })}\n`);
  pick(`${one}/way-1`);
  sent(picked, [{ choice: one, way: 'way-1' }], engine);
  pick(`${two}/way-1`);
  assert.deepEqual(sent(picked, [{ choice: two, way: 'way-1' }], engine), [], 'however soon');
});
