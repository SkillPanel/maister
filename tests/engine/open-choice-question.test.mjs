import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE, FIXTURES, agyEngine, codexEngine, freeze, freezePatch, opencodeEngine, readState, run as runScript, scratch, sharedPlugin, variantRoot, verb } from '../helpers.mjs';
import { shellPath } from '../../plugins/maister/lib/shell-path.mjs';
import { answerLines, choicePicker, detailsPicker, plainPicker, richPicker } from '../../plugins/maister/skills/workflow-engine/scripts/lib/checkpoint.mjs';
import { answersAt } from '../../plugins/maister/skills/workflow-engine/scripts/lib/open-choices.mjs';
import { gateBrief } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-brief.mjs';

// An open product choice is asked in the terminal before the checkpoint it
// waits at: its ways are the options, nothing is recommended, and what the
// host's question tool has no place for is named in the question. Past it, or
// beside a recommended stop, the checkpoint's own question is asked.

const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const OPTIONAL = path.join(FIXTURES, 'definitions/optional-step.yml');
const GATE = 'review-approval';
const QUESTION = 'Can a book that is lent out join the reading queue?';
const NAME = 'choice-can-a-book-that-is-lent-a9f51352';
const FORM = `Your choice: ${QUESTION} → Yes — it waits for its return | No`;
const SECOND = 'Who may remove a book?';
const SECOND_FORM = `Your choice: ${SECOND} → Its owner | Anyone`;
const RECORDED = 'Recorded as your answer; the document then says it.';
const EXPLAINS = 'Explains what each way changes and for whom, then asks this again. Nothing is recorded.';
const LEFT = 'The choice is recorded as left open by you; a later step that needs it asks you.';
const NOTHING = 'Nothing is recommended: each way is an answer, and this checkpoint is asked again after it.';
const DETAILS = 'Type "details" for the full brief.';

/** Each host's engine, the flags its question is asked with, and the labels of the call it prints. */
const listed = call => call.questions[0].options.map(option => option.label);
const HOSTS = {
  claude: { engine: () => ENGINE, flags: ['--picker=rich'], labels: listed },
  codex: { engine: codexEngine, flags: [], labels: listed },
  copilot: { engine: () => path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs'), flags: [], labels: call => call.requestedSchema.properties.decision.oneOf.map(option => option.title.split(' — ')[0]) },
  agy: { engine: agyEngine, flags: [], labels: call => call.questions[0].options },
  opencode: { engine: opencodeEngine, flags: [], labels: listed },
};
const textOf = call => call.message ?? call.questions[0].question;

function lands(run, patch, engine = ENGINE) {
  const result = runScript(engine, ['write-state', `--state=${run.state}`], patch);
  assert.equal(result.code, 0, result.stderr);
  return result;
}

/** A run of the review loop at its first checkpoint, `risks` recorded on the draft and `review` on the review. */
function atCheckpoint(t, risks = [FORM], review = {}) {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  lands(run, {
    nodes: { draft: { status: 'completed', values: { needs_figures: false } }, figures: { status: 'skipped' }, 'side-note': { status: 'completed' }, review: { status: 'completed' } },
    node_summaries: { draft: { summary: 'Drafted.', risks }, review: { summary: 'Reviewed the guide. It reads well.', ...review } },
  });
  return run;
}

/** The engine with a policy that holds a question for approval. */
const QUESTIONS = sharedPlugin({ policy: fs.readFileSync(path.join(FIXTURES, 'policy/questions.json'), 'utf8') });

/** What the line on typed words says of a detail they leave out. */
const DETAIL_LEFT_OUT = 'A detail those words leave out: use the one the document recommends, send it beside "words" as "detail": "<the detail alone>", never inside "words", and say which you used in your reply and in the document. '
  + 'When the document recommends none, record nothing yet: ask once more, now, by the "Ask me first" call, its explanation naming the missing detail and two to four complete answers, then record both answers together in "words"';

/** A run at its closing checkpoint, one question held, with an option `recommended` or with no choice yet, and one choice open. */
function heldAtClose(t, recommended) {
  const run = scratch(t);
  const send = patch => lands(run, patch, QUESTIONS.engine);
  const question = {
    id: 'choosing-choice', question: 'Which finish?', triage: { version: 1, class: 'approve', family: 'area-family' },
    options: [{ id: 'a', label: 'A', ...(recommended ? { recommended } : {}) }, { id: 'b', label: 'B' }],
  };
  send(freezePatch({ definition: path.join(FIXTURES, 'definitions/held-closing.yml'), orchestrator: { options: { ceiling: 'advice' }, driver: { kind: 'dispatch', cwd: '/work' } } }).patch);
  send({ nodes: { outline: { status: 'completed' } }, node_summaries: { outline: { summary: 'Outlined.' } } });
  send({ nodes: { 'outline-approval': { status: 'completed' } }, node_summaries: { 'outline-approval': { decisions: [{ option: 'continue-past-outline' }] } } });
  send({ nodes: { choosing: { status: 'running' } } });
  send({ node_summaries: { choosing: { question_set: { questions: [question] } } } });
  send({ nodes: { choosing: { status: 'completed', values: { wants_audit: false } }, audit: { status: 'skipped' } }, node_summaries: { choosing: { summary: 'Chose.', risks: [FORM] } } });
  send({ nodes: { tidy: { status: 'completed' }, closing: { status: 'running' } }, node_summaries: { tidy: { summary: 'Tidied.' } } });
  send({ orchestrator: { driver: { kind: 'terminal' } } });
  return run;
}

/** What `--ask` prints at the checkpoint: the lines above the call, and the call. */
function askedOn(run, { host = 'claude', flags = [], node = GATE } = {}) {
  const { engine, flags: own } = HOSTS[host];
  const result = runScript(engine(), ['gate-brief', `--state=${run.state}`, `--node=${node}`, '--ask', ...own, ...flags]);
  assert.equal(result.code, 0, result.stderr);
  const at = result.stdout.indexOf('\n\n{');
  return { lines: result.stdout.slice(0, at).split('\n'), call: JSON.parse(result.stdout.slice(at + 2)) };
}

const askCall = (run, node = GATE) => `gate-brief --state=${shellPath(run.state)} --node=${node} --ask --picker=rich`;
const lineFor = (asked, label, named = '') => {
  const opening = `answer ${named}${JSON.stringify(label)}: `;
  return asked.lines.find(line => line.startsWith(opening))?.slice(opening.length);
};
/** The JSON at the end of a printed answer line, as the writer takes it. */
const patchIn = line => JSON.parse(line.slice(line.indexOf('{')));

test('two, three and four ways fill each host\'s places in one order, none recommended, and the question names what got none', t => {
  const table = {
    claude: [['Yes', 'No', 'Ask me first', 'Go on without choosing'], ['A', 'B', 'C', 'Ask me first'], ['A', 'B', 'C', 'D']],
    codex: [['Yes', 'No', 'Ask me first'], ['A', 'B', 'C'], ['A', 'B', 'C']],
    copilot: [['Yes', 'No', 'Ask me first', 'Go on without choosing'], ['A', 'B', 'C', 'Ask me first', 'Go on without choosing'], ['A', 'B', 'C', 'D', 'Ask me first', 'Go on without choosing']],
  };
  const all = [['Yes', 'No'], ['A', 'B', 'C'], ['A', 'B', 'C', 'D']].map(ways => [...ways, 'Ask me first', 'Go on without choosing']);
  const runs = [FORM, 'Your choice: Which? → A | B | C (recommended)', 'Your choice: Which? → A | B | C | D'].map(form => atCheckpoint(t, [form]));
  for (const host of Object.keys(HOSTS)) {
    for (const [index, run] of runs.entries()) {
      const { call } = askedOn(run, { host });
      const shown = (table[host] ?? table.copilot)[index];
      // Copilot's form opens on the entry that decides nothing; no other host has one.
      assert.deepEqual(HOSTS[host].labels(call), host === 'copilot' ? ['No answer yet', ...shown] : shown, `${host}, ${index + 2} ways`);
      assert.doesNotMatch(JSON.stringify(call), /\(Recommended\)|"default"/);
      const rest = [...all[index].slice(shown.length), 'Send back with notes', 'Abandon'];
      const named = host === 'codex'
        ? `Also offered, not listed: ${rest.join('; ')} — choose None of the above and name one in its note to take it.\nFor the full brief, choose None of the above and write "details" in its note.`
        : `Also offered, not listed: ${rest.join(', ')}; name one to choose it. ${DETAILS}`;
      assert.ok(textOf(call).includes(`\n${named}`), `${host}: ${textOf(call)}`);
    }
  }

  const [run] = runs;
  const { call, lines } = askedOn(run);
  assert.equal(call.questions[0].header, 'Book');
  assert.deepEqual(call.questions[0].options.map(option => option.description), ['it waits for its return', RECORDED, EXPLAINS, `Approves this and goes on. ${LEFT}`]);
  assert.deepEqual(call.questions[0].question.split('\n'), [
    'Done: Reviewed the guide.', NOTHING, QUESTION, `Also offered, not listed: Send back with notes, Abandon; name one to choose it. ${DETAILS}`,
  ].toSpliced(1, 0, ...call.questions[0].question.split('\n').filter(line => line.startsWith('Review: '))));
  assert.equal(askedOn(run, { host: 'copilot' }).call.requestedSchema.properties.decision.title, 'Book');
  assert.equal(lines.at(-1), 'answer typed: the person\'s own words — a listed or named option is that option; "details" is More details; anything else answers the choice: record it whole with "words" in place of "way", also when it opens with a listed way and asks for more. '
    + DETAIL_LEFT_OUT);
  for (const host of Object.keys(HOSTS)) {
    const typed = askedOn(run, { host }).lines.filter(line => line.includes(DETAIL_LEFT_OUT));
    assert.equal(typed.length, 1, `${host} says once what becomes of a detail left out`);
  }

  // Every printed call is taken by the writer as printed, and the checkpoint is then asked as usual.
  for (const [label, named, check] of [
    ['No', '', asked => assert.match(asked.call.questions[0].question, /Publish the draft\?/)],
    ['Go on without choosing', '', null],
    ['Abandon', 'named ', null],
  ]) {
    const each = atCheckpoint(t);
    const line = lineFor(askedOn(each), label, named);
    assert.match(line, /^record it through write-state --next: \{/);
    lands(each, patchIn(line));
    if (check) check(askedOn(each));
    else assert.equal(readState(each).workflow.nodes[GATE].status, 'completed');
    assert.equal(readState(each).node_summaries[GATE].decisions.some(item => item.left_open === true), label.startsWith('Go on'));
  }
  const note = lineFor(askedOn(run), 'Send back with notes', 'named ');
  assert.equal(note, `ask its note before anything is written, as this prints it — ${askCall(run)} --note=send-back`);
  for (const host of Object.keys(HOSTS)) {
    const noted = runScript(HOSTS[host].engine(), ['gate-brief', `--state=${run.state}`, `--node=${GATE}`, '--ask', ...HOSTS[host].flags, '--note=send-back']);
    assert.equal(noted.code, 0, `${host}: ${noted.stderr}`);
    assert.match(noted.stdout, /What should change\?/);
  }
});

test('with two open choices the first is asked and the second named; the answer is said and the second is asked next', t => {
  const run = atCheckpoint(t, [FORM, SECOND_FORM]);
  const first = askedOn(run);
  const text = first.call.questions[0].question;
  assert.ok(text.includes(`\n2 choices are open and this is the first. Then: "${SECOND}"\n${NOTHING}\n${QUESTION}\n`), text);
  const ALSO = `${DETAIL_LEFT_OUT}; when the words also settle another open choice, first tell the person which question and what you take as its answer, then record it under that choice's own name`;
  for (const host of Object.keys(HOSTS)) assert.equal(askedOn(run, { host }).lines.filter(line => line.endsWith(ALSO)).length, 1, host);
  lands(run, patchIn(lineFor(first, 'Yes')));
  for (const host of Object.keys(HOSTS)) assert.equal(askedOn(run, { host }).lines.some(line => line.includes('another open choice')), false, `${host}: the last one open`);
  const next = askedOn(run).call.questions[0];
  assert.deepEqual(next.options.map(option => option.label).slice(0, 2), ['Its owner', 'Anyone']);
  assert.ok(next.question.includes(`\nYou chose: ${QUESTION} Yes\n`), next.question);
  assert.doesNotMatch(next.question, /choices are open/);

  // A checkpoint that passes by itself says so.
  const doc = { ...readState(run), node_summaries: { draft: { summary: 'Drafted.', risks: [FORM] }, review: { summary: 'Reviewed.' } } };
  doc.orchestrator = { ...doc.orchestrator, options: { ...doc.orchestrator.options, workflow_config: { auto_continue: [GATE] } } };
  const { picker } = gateBrief({ state: run.state, node: GATE, form: 'json', doc });
  assert.ok(picker.question.includes('\nNothing is recommended: each way is an answer, and the run goes on by itself after it when nothing else is open.\n'), picker.question);
});

/** `count` answered choices at the review checkpoint, each in long words of the person's own with a detail the document added. */
const LONG = 'Not too late in the evening, and send whatever is left over the next morning, once the doors are open and somebody is there to answer the telephone';
function answeredMany(t, count, words = LONG) {
  const asks = Array.from({ length: count }, (_, at) => `What happens in case ${at + 1} of the late texts?`);
  const run = atCheckpoint(t, asks.map(ask => `Your choice: ${ask} → One | Two`));
  for (const [at, open] of gateBrief({ state: run.state, node: GATE, form: 'json', doc: readState(run) }).checkpoint.risks.open.filter(risk => risk.ways).entries()) {
    lands(run, { node_summaries: { [GATE]: { decisions: [{ choice: open.choice, words, detail: `${at + 1}:00` }] } } });
  }
  return { run, asks };
}

test('the checkpoint that asks for approval lists every answer given at it, a detail filled in with it, on every host', t => {
  const run = atCheckpoint(t, [FORM, SECOND_FORM]);
  lands(run, { node_summaries: { [GATE]: { decisions: [{ choice: NAME, words: 'After a few days', detail: '7 days' }] } } });
  const second = lineFor(askedOn(run), 'Anyone');
  assert.doesNotMatch(textOf(askedOn(atCheckpoint(t, [])).call), /You chose/, 'none was open');
  lands(run, patchIn(second));
  const lines = [`You chose: ${QUESTION} After a few days (7 days, as the document recommends)`, `You chose: ${SECOND} Anyone`];
  for (const host of Object.keys(HOSTS)) {
    const text = textOf(askedOn(run, { host }).call);
    assert.ok(text.includes(`\n${lines.join('\n')}\n`), `${host}: ${text}`);
    assert.doesNotMatch(text, /Nothing is recommended/, `${host}: the checkpoint's own question`);
  }
  assert.ok(textOf(askedOn(run, { flags: ['--details'] }).call).includes(`You chose:\n- ${QUESTION} After a few days (7 days, as the document recommends)\n- ${SECOND} Anyone\n`));
  const { checkpoint } = gateBrief({ state: run.state, node: GATE, form: 'checkpoint', doc: readState(run) });
  assert.deepEqual(checkpoint.picks.map(pick => pick.answer), ['After a few days (7 days, as the document recommends)', 'Anyone'], 'a request carries them in its checkpoint');
});

test('many answers: the person\'s own words are cut first, never a question or a detail filled in, and the end of the list only when that is not enough', t => {
  const few = answeredMany(t, 8);
  const text = textOf(askedOn(few.run).call);
  assert.ok(text.length <= 1800, `${text.length}`);
  for (const [at, ask] of few.asks.entries()) assert.match(text, new RegExp(`\\nYou chose: ${ask.replace('?', '\\?')} Not too late.*… ?\\(${at + 1}:00, as the document recommends\\)\\n`));
  for (const host of ['copilot', 'codex']) {
    const whole = textOf(askedOn(few.run, { host }).call);
    for (const [at, ask] of few.asks.entries()) assert.ok(whole.includes(`\nYou chose: ${ask} ${LONG} (${at + 1}:00, as the document recommends)\n`), `${host} has no limit`);
  }

  const many = answeredMany(t, 16);
  const cut = textOf(askedOn(many.run).call);
  assert.ok(cut.length <= 1800, `${cut.length}`);
  const listed = cut.split('\n').filter(line => line.startsWith('You chose: '));
  assert.ok(listed.length > 5 && listed.length < 16, `${listed.length}`);
  assert.ok(cut.includes(`\n(+${16 - listed.length} more answers under More details)\n`), cut);
  assert.match(cut, /^Done: Reviewed the guide\./);
  const details = textOf(askedOn(many.run, { flags: ['--details'] }).call);
  assert.ok(details.length <= 1800, `${details.length}`);
  assert.match(details, /The rest of the brief is in .*You chose/);
});

test('an open choice answered inside a step the checkpoint closes is listed there, and one answered at an earlier checkpoint is not', t => {
  const run = atCheckpoint(t, [FORM]);
  lands(run, { node_summaries: { review: { decisions: [{ by: 'operator', decision: 'Yes', question_id: NAME, question: QUESTION, answer: 'Yes' }] } } });
  assert.ok(textOf(askedOn(run).call).includes(`\nYou chose: ${QUESTION} Yes\n`));
  const doc = readState(run);
  assert.deepEqual(answersAt(doc, GATE).map(({ question, answer }) => [question, answer]), [[QUESTION, 'Yes']]);
  // The same answer, given at another checkpoint.
  delete doc.node_summaries.review.decisions;
  doc.workflow.nodes['outline-approval'] = { kind: 'gate', status: 'completed' };
  doc.node_summaries['outline-approval'] = { decisions: [{ by: 'operator', decision: 'Yes', choice: NAME, question: QUESTION, answer: 'Yes' }] };
  assert.deepEqual(answersAt(doc, GATE), []);
});

test('an answer under a choice\'s name is listed though no step holds the choice any more, and so is any answer with a detail filled in', t => {
  const answer = (question, words, extra = {}) => ({ by: 'operator', decision: words, question, answer: words, ...extra });
  const run = atCheckpoint(t, []);
  lands(run, { node_summaries: { draft: { decisions: [
    answer(QUESTION, 'After a few days (7 days, as the document recommends)', { question_id: NAME }),
    answer('Which colour has the sign?', 'A warm one (red, as the document recommends)', { question_id: 'sign-colour' }),
    answer('Where does the sign stand?', 'At the door', { question_id: 'sign-place' }),
    { by: 'run', decision: 'Weekly', question_id: 'choice-how-often-is-it-read-a9f51353', question: 'How often is it read?', rationale: 'As today.' },
  ] } } });
  const lines = [`You chose: ${QUESTION} After a few days (7 days, as the document recommends)`, 'You chose: Which colour has the sign? A warm one (red, as the document recommends)'];
  for (const host of Object.keys(HOSTS)) {
    const text = textOf(askedOn(run, { host }).call);
    assert.deepEqual(text.split('\n').filter(line => line.startsWith('You chose: ')), lines, `${host}: ${text}`);
  }
  assert.ok(textOf(askedOn(run, { flags: ['--details'] }).call).includes(lines.map(line => line.replace('You chose: ', '- ')).join('\n')));
  // Answered again in a later step, the later answer stands, once.
  lands(run, { node_summaries: { review: { decisions: [answer(QUESTION, 'Yes', { question_id: NAME })] } } });
  assert.deepEqual(answersAt(readState(run), GATE).map(each => each.answer), ['Yes', 'A warm one (red, as the document recommends)']);
});

test('More details lists every answer the first question listed, and an open risk, before it repeats what was found', t => {
  const { run } = answeredMany(t, 4);
  const summary = `Reviewed the guide. ${'The guide says nothing on this point and nobody could name a rule for it. '.repeat(9).trim()}`;
  const risks = [1, 2, 3].map(at => `Nobody knows how often case ${at} comes up, so any number of days could be too short for the readers it is meant to help`);
  lands(run, { node_summaries: { review: { summary, risks } } });
  const first = textOf(askedOn(run).call);
  const details = textOf(askedOn(run, { flags: ['--details'] }).call);
  assert.ok(details.length <= 1800, `${details.length}`);
  for (const at of [1, 2, 3, 4]) {
    for (const [where, text] of [['first', first], ['details', details]]) assert.match(text, new RegExp(`What happens in case ${at} of the late texts\\? Not too late[^\\n]*\\(${at}:00, as the document recommends\\)`), `${where}: ${text}`);
  }
  assert.match(details, /\nOpen( risks \(\+2 more in the file below\))?:\n- Nobody knows how often case 1 comes up/, details);
  assert.match(details, /The rest of the brief is in /);
});

test('one choice asked in two steps in other words is listed once, the later time, and what may be two questions stays two', t => {
  const answer = (question, words, id) => ({ by: 'operator', decision: words, question, answer: words, question_id: id });
  const LATER = 'How long does a book wait at the desk?';
  const listedFor = (draft, review) => {
    const run = atCheckpoint(t, []);
    lands(run, { node_summaries: { draft: { decisions: draft }, review: { decisions: review } } });
    return answersAt(readState(run), GATE).map(each => [each.question, each.answer]);
  };
  const other = 'choice-how-often-is-it-read-a9f51353';
  assert.deepEqual(listedFor([answer('How long is a book kept?', '7 days', NAME)], [answer(LATER, '7 days', NAME)]), [[LATER, '7 days']]);
  const both = (first, second) => [[first.question, first.answer], [second.question, second.answer]];
  for (const [why, first, second] of [
    ['the answers differ', answer('How long is a book kept?', '7 days', NAME), answer(LATER, '5 days', NAME)],
    ['the names differ', answer('How long is a book kept?', '7 days', NAME), answer(LATER, '7 days', other)],
    // An id a step made up is used again by the next step for another question; the detail is what lists the answer.
    ['the id is a step\'s own', answer('How long is a book kept?', 'A week (7 days, as the document recommends)', 'q1'), answer(LATER, 'A week (7 days, as the document recommends)', 'q1')],
  ]) assert.deepEqual(listedFor([first], [second]), both(first, second), why);
  const pair = [answer('How long is a book kept?', '7 days', NAME), answer(LATER, '7 days', NAME)];
  assert.deepEqual(listedFor(pair, []), both(...pair), 'two questions of one step');
});

/** A checkpoint with three ways on, three open risks and so many answers that More details has no room for them all. */
function crowded({ answers = 8, risk = 24, suite = {} } = {}) {
  const way = (id, label, title, skipped = []) => ({ id, label, effect: 'continue', consequence: `Runs ${title}.`, next: { title, skipped: skipped.map(each => ({ title: each })) } });
  const headline = 'A set-aside book waits one week, then goes to the next reader.';
  return {
    version: 1, kind: 'gate', node: 'report-approval', header: 'Research', ask: 'Approve the report?', headline,
    progress: { checkpoint: 1, checkpoints_max: 2, node: 2, nodes_total: 5 }, next: { title: 'Design' },
    review: [{ path: 'outputs/research-report.md', label: 'Report', html: 'outputs/research-report.html' }],
    closed: [{ node: 'report', title: 'Research', headline, summary: headline }],
    recommended: { option: null, reason: 'the ways differ' }, decisions: { operator: { count: 0, given: 0, items: [] }, run: [], default: [] },
    run: { dir: '/work/.maister/tasks/research/shelf' }, ...suite,
    risks: { open: [1, 2, 3].map(at => ({ risk: `Readers in case ${at} could be given ${'far '.repeat(risk)}too few days` })) },
    picks: Array.from({ length: answers }, (_, at) => ({ choice: `choice-${at}`, question: `What happens ${'to the waiting reader '.repeat(5)}in case ${at + 1}?`, answer: 'They are told by text and the book goes on to the next reader in the queue' })),
    options: [
      way('design', 'Continue to the design', 'High-level design', ['Solution brainstorming', 'Solution convergence']),
      way('ideas', 'Continue to brainstorming', 'Solution brainstorming'),
      way('close', 'Continue to the end', 'Closing', ['Solution brainstorming', 'Solution convergence', 'High-level design']),
      { id: 'stop', label: 'Stop', effect: 'stop', consequence: 'Ends the run here.' },
    ],
  };
}

test('More details shortens where each way leads before the last open risk goes, when the first question listed it', () => {
  const checkpoint = crowded();
  const first = richPicker(checkpoint);
  assert.match(first.question, /^Next \(continue to the design\): High-level design \(skipping Solution brainstorming and Solution convergence\)$/m);
  assert.match(first.question, /^Open risks: 3, under More details\.$/m);
  const { question } = detailsPicker(checkpoint, first, 'briefs/report-approval.md');
  assert.ok(question.length <= 1800, `${question.length}`);
  assert.match(question, /^Open risks \(\+2 more in the file below\):\n- Readers in case 1 could be given/m);
  assert.deepEqual(question.split('\n').filter(line => line.startsWith('Next')), ['Next (continue to the design): High-level design', 'Next (continue to brainstorming): Solution brainstorming', 'Next (continue to the end): Closing']);
  assert.match(question, /^The rest of the brief is in briefs\/report-approval\.md: .*Next in full/m);
  // The line on the project's tests stands among them and is never shortened.
  const owing = crowded({ suite: { owed_suite: 'The full test suite did not run here (skipping it is a rule of the project).' } });
  assert.match(detailsPicker(owing, richPicker(owing), 'briefs/report-approval.md').question, /^The full test suite did not run here \(skipping it is a rule of the project\)\.$/m);
  // Where the first question did not say it, nothing is taken away here.
  const unsaid = detailsPicker(checkpoint, { ...first, question: first.question.replace(/^Next .*\n/gm, '') }, 'briefs/report-approval.md').question;
  assert.match(unsaid, /^Next \(continue to the design\): High-level design \(skipping /m);
  // With room for a risk, every line stays whole.
  const roomy = crowded({ answers: 2, risk: 1 });
  assert.match(detailsPicker(roomy, richPicker(roomy), 'briefs/report-approval.md').question, /^Next \(continue to the design\): High-level design \(skipping /m);
});

test('several ways on ask which one after the choice, and a checkpoint with none offers no going past', t => {
  const run = scratch(t);
  freeze(run, { definition: OPTIONAL });
  lands(run, { nodes: { specification: { status: 'completed' } }, node_summaries: { specification: { summary: 'Specified.', risks: [FORM] } } });
  const node = 'specification-approval';
  const asked = askedOn(run, { node });
  const past = asked.call.questions[0].options.at(-1);
  assert.deepEqual([past.label, past.description], ['Go on without choosing', 'Asks which way on next. The choice is then recorded as left open by you.']);
  assert.equal(lineFor(asked, past.label), `not recorded yet — run ${askCall(run, node)} --choices=past and ask what it prints`);
  const json = JSON.parse(verb(['gate-brief', `--state=${run.state}`, `--node=${node}`, '--json']).stdout);
  assert.equal(json.options.at(-1).id, `${NAME}/go-on`);
  const ways = askedOn(run, { node, flags: ['--choices=past'] });
  assert.ok(ways.call.questions[0].question.includes(`Stays open if you go on: "${QUESTION}"`));
  assert.match(ways.lines[1], /record it through write-state --next: /);
  assert.match(ways.lines.at(-1), /^answer typed "details": .* --details --choices=past prints/, 'four options leave no place for More details');

  // A way on that takes a direction is asked for it next, and the round with a fixed note sends that note.
  const marking = choicePicker({
    ask: 'Which direction?', headline: null, closed: [], review: [], recommended: { option: null, reason: 'a product choice is still open' }, directions: { roles: { mark: 'choose', more: 'others' } },
    options: [{ id: 'choose', label: 'Build on it', effect: 'continue', consequence: 'Runs brief next.' }, { id: 'others', label: 'Show others', effect: 'revise', suggestions: [{ note: 'Draw others' }] }],
  }, 'rich', { choices: [{ choice: NAME, question: QUESTION, ways: [{ id: 'way-1', way: 'Yes' }, { id: 'way-2', way: 'No' }] }], past: 'CALL --choices=past', explained: 'CALL --choices=explained' });
  const said = answerLines(marking, { gate: GATE, noteCall: id => id, detailsAsk: true });
  assert.equal(said[3], 'answer "Go on without choosing": not recorded yet — run CALL --choices=past and ask what it prints');
  assert.equal(said[4], 'answer named "Show others": record it through gate-revise --option=others with the patch file holding {"note":"Draw others"}; no note is asked');

  // The closing checkpoint asks first too, and has no way on while a held question has no choice yet.
  for (const [recommended, last] of [[true, 'Go on without choosing'], [false, 'Ask me first']]) {
    const held = heldAtClose(t, recommended);
    const result = runScript(QUESTIONS.engine, ['gate-brief', `--state=${held.state}`, '--node=held-approval', '--json']);
    assert.equal(result.code, 0, result.stderr);
    const picker = JSON.parse(result.stdout);
    assert.deepEqual([picker.header, picker.options[0].label, picker.options.at(-1).label], ['Book', 'Yes', last]);
    assert.ok(picker.question.includes('Also offered, not listed: Revise choosing, Stop'), picker.question);
    if (recommended) assert.deepEqual([picker.options.at(-1).id, picker.options.at(-1).description], ['continue', `Approves this and finishes the run. Approves 1 held choice. ${LEFT}`]);
  }
});

test('the closing checkpoint for held choices names a choice gone past, since nothing asks after it', t => {
  const run = heldAtClose(t, true);
  const text = fs.readFileSync(run.state, 'utf8');
  const item = { choice: NAME, question: QUESTION, by: 'operator', left_open: true, decision: `${QUESTION} Left open`, at: '2026-01-05T10:00:00Z' };
  fs.writeFileSync(run.state, text.replace(/(\n {2}outline-approval:\n {4}decisions:\n)/, `$1      - ${JSON.stringify(item)}\n`));
  assert.equal(readState(run).node_summaries['outline-approval'].decisions[0].left_open, true);
  const brief = (...flags) => runScript(QUESTIONS.engine, ['gate-brief', `--state=${run.state}`, '--node=held-approval', ...flags]);
  const picker = JSON.parse(brief('--json').stdout);
  assert.ok(picker.question.includes(`1 choice still open, because you went on without choosing:\n- ${QUESTION}`), picker.question);
  const [note] = JSON.parse(brief('--request').stdout).context.checkpoint.risks.open;
  assert.deepEqual([note.choice, note.left_open, Object.hasOwn(note, 'ways')], [NAME, true, false]);
});

test('the explanation is put into the question once and its file deleted; past asks the checkpoint; ask asks beside a stop; with nothing open the flag does nothing', t => {
  const run = atCheckpoint(t, [FORM, SECOND_FORM]);
  const patch = path.join(run.dir, '.state-patch.json');
  const line = lineFor(askedOn(run), 'Ask me first');
  assert.equal(line, 'never recorded — write {"explanation": "<what each way changes and for whom, and what the document says, in a few plain sentences>"} to the patch file — '
    + 'say which way the step leans to and why, or what is missing to lean to one, when the choice says so, and recommend none of your own, '
    + `then run ${askCall(run)} --choices=explained --patch-file=${shellPath(patch)} and ask what it prints`);
  const before = fs.readFileSync(run.state, 'utf8');
  fs.writeFileSync(patch, JSON.stringify({ explanation: 'Yes lets a reader wait.\nNo hides the book.' }));
  const explained = askedOn(run, { flags: ['--choices=explained', `--patch-file=${patch}`] });
  assert.ok(explained.call.questions[0].question.includes('\nAbout this choice: Yes lets a reader wait. No hides the book.\n2 choices are open'), explained.call.questions[0].question);
  assert.equal(explained.call.questions[0].options[2].label, 'Ask me first', 'it may be asked again');
  assert.equal(fs.existsSync(patch), false);
  assert.equal(fs.readFileSync(run.state, 'utf8'), before, 'nothing is recorded');
  // However long, the explanation leaves the question whole within what the host draws.
  fs.writeFileSync(patch, JSON.stringify({ explanation: 'A reader waits for the book. '.repeat(120) }));
  const long = askedOn(run, { flags: ['--choices=explained', `--patch-file=${patch}`] }).call.questions[0].question;
  assert.ok(long.length <= 1800 && long.includes(`\n${QUESTION}\n`) && long.startsWith('Done: '), String(long.length));

  const past = askedOn(run, { flags: ['--choices=past'] });
  const text = past.call.questions[0].question;
  assert.ok(text.includes(`\nStays open if you go on: "${QUESTION}"\nStays open if you go on: "${SECOND}"\n`), text);
  assert.ok(text.includes('Publish the draft?'));
  assert.ok(past.call.questions[0].options.every(option => !option.label.includes('Recommended')));
  assert.match(lineFor(past, 'More details'), / --ask --picker=rich --details --choices=past prints/);
  lands(run, patchIn(past.lines.find(each => each.includes('publish-draft'))));
  assert.equal(readState(run).node_summaries[GATE].decisions.filter(item => item.left_open).length, 2);

  const stopping = atCheckpoint(t, [FORM, 'recommend stop: no reader asked']);
  const beside = askedOn(stopping);
  assert.ok(beside.call.questions[0].question.includes(`Open choice, asked if you go on: "${QUESTION}"`));
  assert.match(beside.call.questions[0].options[0].label, /^Abandon \(Recommended\)$/);
  const on = beside.call.questions[0].options[1].label;
  assert.equal(lineFor(beside, on), `not recorded yet — run ${askCall(stopping)} --choices=ask and ask what it prints`);
  const asked = askedOn(stopping, { flags: ['--choices=ask'] });
  assert.deepEqual(listed(asked.call), ['Yes', 'No', 'Ask me first', 'Go on without choosing']);
  assert.match(lineFor(asked, 'Go on without choosing'), /^record it through write-state --next: /);
  const gone = askedOn(stopping, { flags: ['--choices=past'] });
  assert.match(gone.lines.find(each => each.includes('publish-draft')), /record it through write-state --next: /);
  assert.ok(listed(gone.call).every(label => !label.includes('Recommended')));
  // Copilot's tool returns ids, and here too the way on is no answer yet.
  assert.ok(askedOn(stopping, { host: 'copilot' }).lines.some(each => each.includes('--ask --choices=ask and ask what it prints')));

  const plain = atCheckpoint(t, ['open: thin corpus']);
  const usual = askedOn(plain);
  for (const flag of ['ask', 'past']) assert.deepEqual(askedOn(plain, { flags: [`--choices=${flag}`] }), usual);
  assert.doesNotMatch(JSON.stringify(usual), /choice-|--choices/);

  const usage = (flags, file = null) => {
    if (file !== null) fs.writeFileSync(path.join(plain.dir, '.state-patch.json'), file);
    const result = verb(['gate-brief', `--state=${plain.state}`, `--node=${GATE}`, ...flags]);
    assert.equal(result.code, 2, `${flags.join(' ')}: ${result.stdout}`);
    assert.match(result.stderr, /^usage: gate-brief/);
  };
  const named = `--patch-file=${path.join(plain.dir, '.state-patch.json')}`;
  usage(['--ask', '--choices=later']);
  usage(['--choices=ask']);
  usage(['--oneline', '--choices=ask']);
  usage(['--ask', '--choices=explained']);
  usage(['--ask', '--choices=ask', named], '{"explanation": "Words."}');
  usage(['--ask', '--choices=explained', named], '{"explanations": {}}');
  usage(['--ask', '--choices=explained', named], '{"explanation": "  "}');
  for (const form of ['--json', '--checkpoint', '--request']) {
    assert.equal(verb(['gate-brief', `--state=${plain.state}`, `--node=${GATE}`, form, '--choices=ask']).code, 0, form);
  }
});

test('an explanation the question has no room for is shortened, and the session is told how much was left out', t => {
  const run = atCheckpoint(t);
  const patch = path.join(run.dir, '.state-patch.json');
  const sentences = count => Array.from({ length: count }, (_, i) => `Sentence ${i + 1} says what one of the ways changes and for whom it does so.`).join(' ');
  const explained = (text, host = 'claude', form = '--ask') => {
    fs.writeFileSync(patch, JSON.stringify({ explanation: text }));
    const { engine, flags } = HOSTS[host];
    const result = runScript(engine(), ['gate-brief', `--state=${run.state}`, `--node=${GATE}`, form, ...(form === '--json' ? ['--picker=rich'] : flags), '--choices=explained', `--patch-file=${patch}`]);
    assert.equal(result.code, 0, result.stderr);
    return result;
  };
  const note = shown => `explanation-shortened: the question shows ${shown} of your explanation and does not say so; `
    + 'to show all of it, write a shorter explanation to the patch file and run this call again before you ask';
  const shownIn = text => [...text.matchAll(/Sentence (\d+) says/g)].length;

  const cut = explained(sentences(30));
  const shown = shownIn(cut.stdout);
  assert.ok(shown > 0 && shown < 30, String(shown));
  assert.equal(cut.stderr, `warning: ${note(`${shown} of the 30 sentences`)}\n`);
  assert.doesNotMatch(cut.stdout, /explanation-shortened|shows \d+ of/, 'the question and the call above it say nothing of it');

  const data = JSON.parse(explained(sentences(30), 'claude', '--json').stdout);
  assert.deepEqual(data.warnings, [note(`${shown} of the 30 sentences`)]);
  assert.equal(shownIn(data.question), shown);
  // One sentence that alone is too long is cut at a word.
  assert.equal(explained(`${'very '.repeat(600)}long.`).stderr, `warning: ${note('only the start of the first sentence')}\n`);

  assert.equal(explained('Yes lets a reader wait. No hides the book.').stderr, '', 'nothing was cut');
  for (const host of ['codex', 'copilot', 'agy', 'opencode']) {
    const whole = explained(sentences(30), host);
    assert.equal(shownIn(whole.stdout), 30, host);
    assert.equal(whole.stderr, '', host);
  }
});

test('an advised revise is the run\'s suggestion, a withheld way on says why, and "details" opens the full brief with the choice still asked', t => {
  const run = atCheckpoint(t, [FORM], { recommends: { option: 'send-back', reason: 'The intro is missing' } });
  const asked = askedOn(run).call.questions[0];
  assert.ok(asked.question.includes(`\nThe run suggests "Send back with notes": The intro is missing\n${NOTHING}`), asked.question);
  assert.doesNotMatch(JSON.stringify(asked), /\(Recommended\)/);
  const withheld = atCheckpoint(t, [FORM], { recommends: { option: null, reason: 'Nobody read it aloud' } });
  assert.ok(askedOn(withheld).call.questions[0].question.includes('\nThe run recommends nothing here: Nobody read it aloud\n'));

  const details = askedOn(run, { flags: ['--details'] });
  const text = details.call.questions[0].question;
  assert.ok(text.includes('Drafted.') && text.includes('It reads well.'), text);
  assert.ok(text.includes(`${NOTHING}\n${QUESTION}\nAlso offered, not listed: Send back with notes, Abandon; name one to choose it.`), text);
  assert.doesNotMatch(text, /Type "details"/);
  assert.deepEqual(listed(details.call), ['Yes', 'No', 'Ask me first', 'Go on without choosing']);
  const brief = verb(['gate-brief', `--state=${run.state}`, `--node=${GATE}`, '--details']);
  assert.match(brief.stdout, /Drafted\./);
});

test('on Copilot the checkpoint\'s own brief says what each answer records, as --ask does, only where an id is no checkpoint answer', t => {
  const briefed = run => {
    const result = runScript(HOSTS.copilot.engine(), ['node-brief', `--state=${run.state}`, `--node=${GATE}`]);
    assert.equal(result.code, 0, result.stderr);
    const text = result.stdout.replace(/\r\n/g, '\n');
    return { lines: text.split('\n').filter(line => line.startsWith('answer ')), call: JSON.parse(text.slice(text.indexOf('\n\n{') + 2)) };
  };
  for (const risks of [[FORM], [FORM, 'recommend stop: no reader asked']]) {
    const run = atCheckpoint(t, risks);
    const asked = askedOn(run, { host: 'copilot' });
    const { lines, call } = briefed(run);
    assert.deepEqual(lines, asked.lines.filter(line => line.startsWith('answer ')));
    assert.ok(lines.length > 3, lines.join('\n'));
    assert.deepEqual(call, asked.call);
  }
  const run = atCheckpoint(t);
  lands(run, patchIn(briefed(run).lines.find(line => line.startsWith('answer "No": '))));
  assert.deepEqual(briefed(run).lines, [], 'the checkpoint\'s own question needs none');
});

test('going past one open choice speaks of it, and going past several says how many stay open', () => {
  const checkpoint = on => ({
    ask: 'Approve?', headline: null, closed: [], review: [], recommended: { option: null, reason: 'a product choice is still open' },
    options: on.map(id => ({ id, label: id, effect: 'continue', consequence: 'Runs the next step.' })),
  });
  const one = { choice: NAME, question: QUESTION, ways: [{ id: 'way-1', way: 'Yes' }, { id: 'way-2', way: 'No' }] };
  const two = [one, { choice: 'choice-who-may-remove', question: SECOND, ways: [{ id: 'way-1', way: 'Its owner' }, { id: 'way-2', way: 'Anyone' }] }];
  const pastOf = (on, choices) => choicePicker(checkpoint(on), 'rich', { choices, past: 'CALL --choices=past', explained: 'CALL --choices=explained' })
    .options.find(option => option.label === 'Go on without choosing').description;
  assert.equal(pastOf(['approve'], [one]), `Runs the next step. ${LEFT}`);
  assert.equal(pastOf(['approve'], two), 'Runs the next step. The 2 open choices are recorded as left open by you; a later step that needs one asks you.');
  assert.equal(pastOf(['approve', 'approve-fast'], [one]), 'Asks which way on next. The choice is then recorded as left open by you.');
  assert.equal(pastOf(['approve', 'approve-fast'], two), 'Asks which way on next. The 2 open choices are then recorded as left open by you.');
});

// ---------------------------------------------------------------------------
// the replies to a change, in the question asked first
// ---------------------------------------------------------------------------

const ONE = { choice: NAME, question: QUESTION, ways: [{ id: 'way-1', way: 'Yes' }, { id: 'way-2', way: 'No' }] };
const THREE = [ONE,
  { choice: 'choice-who-may-remove', question: SECOND, ways: [{ id: 'way-1', way: 'Its owner' }, { id: 'way-2', way: 'Anyone' }] },
  { choice: 'choice-is-it-shown', question: 'Does a reader see how many wait before them?', ways: [{ id: 'way-1', way: 'Yes' }, { id: 'way-2', way: 'No' }] }];
const HEADING = 'Changes you asked for, updated since you last saw them';
const REVIEW = 'Review: docs/spec.md';
const CLOSING = `${NOTHING}\n${QUESTION}\nAlso offered, not listed: Send back with notes, Abandon; name one to choose it. ${DETAILS}`;
const WORSE = { line: 2, text: 'Drop the export', result: 'not_done', reason: 'The monthly report still reads it.', before: 'done' };
const BETTER = { line: 1, text: 'Cover the tests too', result: 'done', before: 'partly' };
const WORSE_LINE = '- Drop the export: now not done (was done) — The monthly report still reads it.';
const BETTER_LINE = '- Cover the tests too: now done (was partly done)';
/** A reply about as long as the engine records one. */
const longReply = (line, result = 'not_done', before = 'done') => ({ line, text: `Point ${line} ${'names a screen '.repeat(7)}`.trim(), result, before, reason: `Reason ${line} ${'says why at length '.repeat(15)}`.trim() });
const replyLines = text => text.split('\n').filter(line => line.startsWith('- '));

const withAsked = (asked, more = {}) => ({
  ask: 'Go on?', headline: 'Scoped the export.', closed: [], review: [{ path: 'docs/spec.md' }], next: null,
  recommended: { option: null, reason: 'a product choice is still open' },
  options: [
    { id: 'go', label: 'Continue', effect: 'continue', consequence: 'Approves this and goes on.' },
    { id: 'send-back', label: 'Send back with notes', effect: 'revise', suggestions: [] },
    { id: 'abandon', label: 'Abandon', effect: 'stop' },
  ],
  ...(asked ? { asked } : {}), ...more,
});
const choiceOf = (checkpoint, { profile = 'rich', choices = [ONE], ...rest } = {}) => choicePicker(checkpoint, profile, { choices, past: 'CALL --choices=past', explained: 'CALL --choices=explained', ...rest });
const sentencesOf = count => Array.from({ length: count }, (_, i) => `Sentence ${i + 1} says what one of the ways changes and for whom.`).join(' ');

test('without replies the question asked first reads as it did, on both profiles, explained and with several choices open', () => {
  const several = `3 choices are open and this is the first. Then: "${SECOND}"; "Does a reader see how many wait before them?"`;
  const explained = 'About this choice: Yes lets a reader wait. No hides the book.';
  for (const profile of ['rich', 'plain']) {
    const drawn = (choices, explanation = null) => choiceOf(withAsked(null), { profile, choices, explanation }).question;
    assert.equal(drawn([ONE]), `Done: Scoped the export.\n${REVIEW}\n${CLOSING}`);
    assert.equal(drawn(THREE, 'Yes lets a reader wait.\nNo hides the book.'), `Done: Scoped the export.\n${REVIEW}\n${explained}\n${several}\n${CLOSING}`);
  }
  const answered = withAsked(null, { picks: [{ choice: 'x', question: 'Which one?', answer: 'The first' }] });
  assert.equal(choiceOf(answered, { advised: { option: 'send-back', reason: 'It is short' } }).question,
    `Done: Scoped the export.\n${REVIEW}\nYou chose: Which one? The first\nThe run suggests "Send back with notes": It is short\n${CLOSING}`);
});

test('the checkpoint\'s own question counts the replies it leaves out in its own words, worse or not', () => {
  const asked = [1, 2, 3, 4].map(line => ({ ...WORSE, line }));
  for (const picker of [richPicker, plainPicker]) {
    const { question } = picker(withAsked(asked));
    assert.ok(question.startsWith(`Done: Scoped the export.\n${HEADING} (+1 more under More details):\n${[WORSE_LINE, WORSE_LINE, WORSE_LINE].join('\n')}\nNext: `), question);
  }
});

test('the question asked first shows the replies that changed, worse first, as the checkpoint\'s own question does', () => {
  const checkpoint = withAsked([BETTER, WORSE]);
  const lines = [`${HEADING}:`, WORSE_LINE, BETTER_LINE].join('\n');
  for (const [profile, own] of [['rich', richPicker], ['plain', plainPicker]]) {
    assert.equal(choiceOf(checkpoint, { profile }).question, `Done: Scoped the export.\n${lines}\n${REVIEW}\n${CLOSING}`);
    assert.ok(own(checkpoint).question.includes(`\n${lines}\n`));
  }
});

test('the replies of a change shown for the first time are in the question asked first too', () => {
  const asked = [{ line: 1, text: 'Tighten it', result: 'done' }, { line: 2, text: 'Split it', result: 'not_done', reason: 'It is one screen.' }, { ...WORSE, line: 4 }];
  const lines = ['You asked for 2 changes: 1 done, 1 not done:', '- Split it: not done — It is one screen.', `${HEADING}:`, WORSE_LINE].join('\n');
  for (const profile of ['rich', 'plain']) assert.ok(choiceOf(withAsked(asked), { profile }).question.includes(`\n${lines}\n${REVIEW}\n`));
});

test('a count of replies left out says how many of them got worse, and keeps the plain words when none did', () => {
  const four = change => [1, 2, 3, 4, 5].map(line => ({ ...change(line), line }));
  for (const profile of ['rich', 'plain']) {
    const headed = asked => choiceOf(withAsked(asked), { profile }).question.split('\n').find(line => line.startsWith(HEADING));
    assert.equal(headed(four(() => WORSE)), `${HEADING} (+2 more, 2 worse, under More details):`);
    assert.equal(headed(four(line => (line > 4 ? BETTER : WORSE))), `${HEADING} (+2 more, 1 worse, under More details):`);
    assert.equal(headed(four(line => (line > 3 ? BETTER : WORSE))), `${HEADING} (+2 more under More details):`);
    assert.equal(headed(four(() => BETTER)), `${HEADING} (+2 more under More details):`);
  }
});

test('with no room for one reply the count is left, and says whether any got worse', () => {
  const wordy = { ...ONE, question: `${'May a book that is lent out join the queue '.repeat(30)}?` };
  const counted = asked => {
    const { question, closing } = choiceOf(withAsked(asked), { choices: [wordy] });
    assert.ok(question.length <= 1800 && question.endsWith(closing), String(question.length));
    assert.deepEqual(replyLines(question), []);
    return question.split('\n').find(line => line.startsWith(HEADING));
  };
  assert.equal(counted([longReply(1), longReply(2, 'done', 'partly'), longReply(3)]), `${HEADING}: 3, 2 worse, under More details.`);
  assert.equal(counted([longReply(1, 'done', 'partly'), longReply(2, 'done', 'partly')]), `${HEADING}: 2, under More details.`);
});

test('a reply that got worse outlasts the better ones and the end of a long explanation', () => {
  const asked = [1, 2, 3].map(line => longReply(line, 'done', 'partly')).concat({ ...WORSE, line: 4 });
  const { question, shortened } = choiceOf(withAsked(asked), { choices: THREE, explanation: sentencesOf(40) });
  assert.ok(question.length <= 1800, String(question.length));
  assert.ok(question.includes(`\n${HEADING} (+3 more under More details):\n${WORSE_LINE}\n`), question);
  assert.deepEqual(replyLines(question), [WORSE_LINE]);
  assert.match(shortened, /^\d+ of the 40 sentences$/);
  assert.ok(question.includes(`Then: "${SECOND}"`), 'the other choices keep their names while there is room');
  assert.ok(question.endsWith(CLOSING), question);
});

test('several long replies that got worse: the names of the other choices go, then the explanation down to a sentence, then the last replies', () => {
  const asked = [1, 2, 3].map(line => longReply(line)).concat({ ...BETTER, line: 4 });
  const { question } = choiceOf(withAsked(asked), { choices: THREE, explanation: sentencesOf(40) });
  assert.ok(question.length <= 1800, String(question.length));
  assert.ok(question.includes('\nAbout this choice: Sentence 1 says what one of the ways changes and for whom.'), question);
  assert.ok(question.includes('\n3 choices are open and this is the first; the others are under More details.\n'), question);
  assert.ok(question.includes(`\n${HEADING} (+2 more, 1 worse, under More details):\n- Point 1 `), question);
  assert.equal(replyLines(question).length, 2);
  assert.ok(question.endsWith(CLOSING), question);

  const alone = choiceOf(withAsked(asked)).question;
  assert.ok(alone.length <= 1800 && alone.endsWith(CLOSING), String(alone.length));
  assert.deepEqual(replyLines(alone).map(line => line.slice(0, 9)), ['- Point 1', '- Point 2', '- Point 3']);
});

test('the answers given at the checkpoint become a count before a reply that got worse goes', () => {
  const picks = [1, 2, 3].map(each => ({ choice: `choice-${each}`, question: `Question ${each} ${'asks at some length '.repeat(18)}?`, answer: 'Yes' }));
  const { question } = choiceOf(withAsked([longReply(1)], { picks }));
  assert.ok(question.length <= 1800 && question.endsWith(CLOSING), String(question.length));
  assert.ok(question.includes('\nYou answered 3 choices here already.\n'), question);
  assert.equal(replyLines(question).length, 1);
  assert.equal(choiceOf(withAsked([WORSE], { picks: picks.slice(0, 1) })).question.includes('\nYou chose: Question 1 '), true, 'they stay while there is room');
});

test('the details of the question asked first keep the replies, and a count drawn again points to the file', () => {
  const asked = [1, 2, 3, 4].map(line => longReply(line));
  const { question } = detailsPicker(withAsked(asked), choiceOf(withAsked(asked)), 'briefs/approval.md');
  assert.ok(question.length <= 1800 && question.includes(`${NOTHING}\n${QUESTION}\n`), String(question.length));
  assert.ok(question.includes(`\n${HEADING} (+2 more, 2 worse, in the file below):\n- Point 1 `), question);
  assert.match(question, new RegExp(`\\nThe rest of the brief is in briefs/approval\\.md: .*${HEADING} in full`));
  assert.doesNotMatch(question, /under More details/);

  // Replies that all fit are listed whole, in the order they were asked.
  const few = withAsked([BETTER, WORSE]);
  assert.ok(detailsPicker(few, choiceOf(few), 'briefs/approval.md').question.includes(`\n${HEADING}:\n- 1. Cover the tests too — `));
});

test('the question that asks an open choice counts what the run settled and what was answered before, on every host', t => {
  const proof = 'count.test.mjs passes';
  const wrong = { risk: 'The count is wrong after a search', tag: 'open', harm: 'fault' };
  const drafts = { risk: 'Should drafts be exported', tag: 'open', harm: 'data' };
  const answer = { decision: 'Leave them out', by: 'operator', question_id: 'drafts', question: 'Should drafts be exported?', answer: 'Leave them out', as_recommended: true };
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  lands(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } }, figures: { status: 'skipped' } }, node_summaries: { draft: { summary: 'Drafted.', risks: [FORM, wrong, drafts], decisions: [answer] } } });
  lands(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.', risks: [
    { risk: wrong.risk, tag: 'resolved', proof }, { risk: drafts.risk, tag: 'resolved', answered: { step: 'draft', question_id: 'drafts', answer: 'Leave them out' } },
  ] } } });
  for (const host of Object.keys(HOSTS)) {
    const text = textOf(askedOn(run, { host }).call);
    const lines = text.split('\n');
    assert.ok(text.includes(QUESTION), `${host}: ${text}`);
    assert.ok(lines.includes('1 point settled by the run, under More details.'), `${host}: ${text}`);
    assert.ok(lines.includes('1 point you already answered, under More details.'), `${host}: ${text}`);
    assert.ok(!text.includes(proof) && !text.includes(wrong.risk), `${host}: ${text}`);
    assert.ok(text.length <= 1800, host);
  }
});
