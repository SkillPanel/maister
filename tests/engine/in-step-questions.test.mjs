import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, freeze, readDashboard, readState, run as runScript, scratch, suspendingEngine, verb, write } from '../helpers.mjs';
import { flow } from '../../plugins/maister/lib/canonical.mjs';
import { parse } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state-read.mjs';
import { scanState } from '../../plugins/maister/lib/state-scan.mjs';
import { isEarlierAnswer } from '../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs';
import { checkSet, questionCheckpoint, roundsAsked } from '../../plugins/maister/skills/workflow-engine/scripts/lib/question-set.mjs';

// A question a node asks inside itself suspends to the operator only under a
// cockpit driver that lists `question-sets`. The node writes its set to the
// patch file, `gate-brief --request` builds the request from it, and once the
// answer is folded the writer records one operator decision per question from
// the answer block. The request-writing verb is not part of this edition, so
// the suspension is set up the way it lands on disk, as in gates.test.mjs.

const COCKPIT = { kind: 'cockpit', cwd: '/work', features: ['question-sets'] };
const REQUEST = path.join(FIXTURES, 'gates/question-set.request.yml');
const ANSWER = path.join(FIXTURES, 'gates/question-set.answer.yml');
const OTHER = path.join(FIXTURES, 'gates/question-set.other.answer.yml');
const MARKER = { node: 'analysis', request: 'gates/analysis.request.yml', since: '2026-01-05T09:00:00Z' };

const read = file => parse(fs.readFileSync(file, 'utf8'));
const plain = value => JSON.parse(JSON.stringify(value));

/** The set the asking node writes: the fixture's questions as a node states them, defaults left to the verb. */
function questionSet() {
  const questions = plain(read(REQUEST).context.checkpoint.questions).map(({ default: _default, ...question }) => question);
  return { questions };
}

function running(t, driver = COCKPIT) {
  const run = scratch(t);
  freeze(run, { orchestrator: driver ? { driver } : {} });
  write(run, { nodes: { analysis: { status: 'running' } } });
  return run;
}

function brief(run, set, form = '--request', node = 'analysis') {
  const file = path.join(run.dir, '.state-patch.json');
  fs.writeFileSync(file, typeof set === 'string' ? set : JSON.stringify(set));
  return verb(['gate-brief', `--state=${run.state}`, `--node=${node}`, form, `--patch-file=${file}`]);
}

function refused(result, code) {
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.match(result.stderr, new RegExp(`^${code}: `));
  assert.equal(result.stdout, '');
  return result;
}

/**
 * Suspend on the fixture request, then fold the answer as the driver does: the
 * answer block into the request file, the node back to running and the marker
 * null with editor tools — here, text edits — then the empty patch.
 */
function folded(t, answerFile = ANSWER) {
  const run = running(t);
  fs.mkdirSync(path.join(run.dir, 'gates'), { recursive: true });
  fs.copyFileSync(REQUEST, path.join(run.dir, 'gates/analysis.request.yml'));
  write(run, { orchestrator: { gate_pending: MARKER }, nodes: { analysis: { status: 'suspended' } } });
  const block = fs.readFileSync(answerFile, 'utf8');
  const requestFile = path.join(run.dir, 'gates/analysis.request.yml');
  fs.writeFileSync(requestFile, fs.readFileSync(requestFile, 'utf8').replace(/^answer: null\n$/m, block));
  const text = fs.readFileSync(run.state, 'utf8')
    .replace(/^( {4}analysis: \{.*?)status: suspended/m, '$1status: running')
    .replace(/^( {2}gate_pending: ).*$/m, '$1null');
  fs.writeFileSync(run.state, text);
  write(run, {});
  return { run, answer: plain(read(answerFile).answer) };
}

// ---------------------------------------------------------------------------
// the request
// ---------------------------------------------------------------------------

test('request: a question set becomes one kind: question request, the committed fixture as it stands', t => {
  const run = running(t);
  const result = brief(run, questionSet());
  assert.equal(result.code, 0, result.stderr);
  const request = JSON.parse(result.stdout);

  assert.deepEqual(Object.keys(request), ['node', 'kind', 'question', 'context', 'options', 'multi_select', 'questions', 'round']);
  assert.equal(request.round, 1, 'the first request of an attempt is round 1');
  assert.equal(request.kind, 'question');
  assert.equal(request.question, request.questions[0].question, 'the top level repeats the first question');
  assert.deepEqual(request.options, request.questions[0].options);
  for (const question of request.questions) assert.deepEqual(Object.keys(question), ['id', 'question', 'options', 'multi_select']);

  const { checkpoint } = request.context;
  assert.equal(checkpoint.version, 1);
  assert.equal(checkpoint.kind, 'question');
  assert.equal(checkpoint.ask, 'Scope analysis: 3 questions to answer');
  assert.equal(checkpoint.headline, 'This step goes on once all 3 questions are answered.');
  assert.deepEqual(checkpoint.questions.map(question => question.default), ['all', undefined, ['timestamp', 'operator']],
    'the default is the recommendation, absent when nothing is recommended');
  assert.deepEqual(checkpoint.questions.map(question => question.allow_other), [true, false, true]);

  // The fixture a cockpit renders from is this output, with the fields the
  // request writer adds and the run's own directory set aside.
  const fixture = plain(read(REQUEST));
  for (const key of ['version', 'asked_at', 'answer']) delete fixture[key];
  delete fixture.context.checkpoint.run;
  delete checkpoint.run;
  assert.deepEqual(request, fixture);
});

test('the sentence over a question set holds for any step title and any count, and a sent one is kept', () => {
  const at = (count, sent = {}) => questionCheckpoint({
    set: { ask: null, headline: null, ...sent, questions: Array.from({ length: count }, (_, index) => ({ id: `q-${index}`, options: [] })) },
    node: 'rules', title: 'Decide the rules for the shop', header: 'Rules', progress: {}, run: {},
  });
  assert.equal(at(4).headline, 'This step goes on once all 4 questions are answered.');
  assert.equal(at(4).ask, 'Decide the rules for the shop: 4 questions to answer');
  assert.equal(at(1).headline, 'This step goes on once the question is answered.');
  assert.equal(at(1).ask, 'Decide the rules for the shop: 1 question to answer');
  const sent = at(2, { ask: 'Two rules are open', headline: 'The shop rules need you.' });
  assert.deepEqual([sent.ask, sent.headline], ['Two rules are open', 'The shop rules need you.']);
});

test('request: a recommendation read from a label mark or a "Recommended:" description is stated in the written request, leaving a second reader nothing to derive', t => {
  const run = running(t);
  const set = {
    questions: [{
      // A typed mark wins over a description that also says "Recommended:".
      id: 'bad-filter', question: 'What does an invalid ?priority= return?', options: [
        { id: 'reject', label: 'Return 400 (Recommended)', description: 'Rejects bad input early.' },
        { id: 'ignore', label: 'Ignore it', description: 'Recommended: matches ?done=.' },
      ],
    }, {
      // The description alone recommends, and keeps only its reason.
      id: 'user-docs', question: 'Write an end-user guide?', options: [
        { id: 'off', label: 'No user guide', description: 'Recommended: nothing to document.' },
        { id: 'on', label: 'Write a user guide', description: 'A guide in the task directory.' },
      ],
    }, {
      // A multi-select whose marks recommend two of three.
      id: 'csv-extras', question: 'Which extra columns?', multi_select: true, options: [
        { id: 'timestamp', label: 'Timestamp (Recommended)' },
        { id: 'operator', label: 'Operator (recommended)' },
        { id: 'emoji', label: 'Emoji' },
      ],
    }, {
      // The writer's flag stands, and another option's "Recommended" opening goes.
      id: 'tag-case', question: 'Ignore letter case?', options: [
        { id: 'exact', label: 'Exact match', description: '(Recommended) - the tags are typed by hand.' },
        { id: 'folded', label: 'Ignore case', recommended: true },
      ],
    }, {
      // Nothing recommended: an option flagged false keeps no opening to adopt.
      id: 'export', question: 'Export format?', options: [
        { id: 'csv', label: 'CSV', description: 'Recommended: spreadsheets read it.', recommended: false },
        { id: 'json', label: 'JSON' },
      ],
    }],
  };
  const result = brief(run, set);
  assert.equal(result.code, 0, result.stderr);
  const request = JSON.parse(result.stdout);
  const { checkpoint } = request.context;
  const expected = { 'bad-filter': ['reject'], 'user-docs': ['off'], 'csv-extras': ['timestamp', 'operator'], 'tag-case': ['folded'], export: null };

  // Every copy of the options a reader may take: the top level, each request question, the checkpoint.
  const copies = [
    ['options', 'bad-filter', request.options],
    ...request.questions.map(question => ['questions', question.id, question.options]),
    ...checkpoint.questions.map(question => ['checkpoint', question.id, question.options]),
  ];
  assert.equal(copies.length, 11);
  for (const [where, id, options] of copies) {
    const at = `${where} ${id}`;
    for (const option of options) {
      assert.doesNotMatch(option.label, /\(recommended\)/i, `${at} ${option.id}: no mark left in a label`);
      if (option.description !== undefined) assert.doesNotMatch(option.description, /^\s*\(?recommended\)?\s*[:.—–-]/i, `${at} ${option.id}: no "Recommended:" opening`);
    }
    if (expected[id] === null) {
      assert.ok(options.every(option => !Object.hasOwn(option, 'recommended')), `${at}: nothing recommended, nothing flagged`);
      continue;
    }
    assert.ok(options.every(option => typeof option.recommended === 'boolean'), `${at}: every option says true or false`);
    assert.deepEqual(options.filter(option => option.recommended).map(option => option.id), expected[id], at);
  }
  // The reasons stay, without the opening.
  const options = Object.fromEntries(checkpoint.questions.map(question => [question.id, question.options]));
  assert.equal(options['user-docs'][0].description, 'Nothing to document.');
  assert.equal(options['bad-filter'][1].description, 'Matches ?done=.');
  assert.equal(options['tag-case'][0].description, 'The tags are typed by hand.');
  assert.equal(options.export[0].description, 'Spreadsheets read it.');
  assert.deepEqual(checkpoint.questions.map(question => question.default), ['reject', 'off', ['timestamp', 'operator'], 'folded', undefined]);

  // A second reader that normalises the written checkpoint again reads the same set, option for option.
  const reread = checkSet({ questions: checkpoint.questions });
  assert.ok(reread.ok, reread.errors?.join('; '));
  assert.deepEqual(reread.set.questions.map(question => question.options), checkpoint.questions.map(question => question.options));
  assert.deepEqual(reread.set.questions.map(question => question.default), checkpoint.questions.map(question => question.default));
});

test('request: --checkpoint prints the same checkpoint, and the set may name its own ask, headline and triage', t => {
  const run = running(t);
  const set = { ask: 'Two choices the analysis left open', headline: 'Answer both to continue.', questions: questionSet().questions.slice(0, 2) };
  set.questions[0].triage = { version: 1, class: 'consult' };
  const result = brief(run, set, '--checkpoint');
  assert.equal(result.code, 0, result.stderr);
  const checkpoint = JSON.parse(result.stdout);
  assert.equal(checkpoint.ask, set.ask);
  assert.equal(checkpoint.headline, set.headline);
  assert.deepEqual(checkpoint.questions[0].triage, { version: 1, class: 'consult' }, 'a triage with a class is passed through as written');
  assert.deepEqual(checkpoint.progress, { node: 1, nodes_total: 4 });
});

test('request: each question it carries is one line with no double quote, the checkpoint keeping the node\'s text', t => {
  const run = running(t);
  const set = questionSet();
  set.questions[0].question = 'Which notes does "tag filter" keep?\nAll of them, or only the tagged ones?';
  set.questions[1].question = 'Does "Work" match "work"?';
  const result = brief(run, set);
  assert.equal(result.code, 0, result.stderr);
  const request = JSON.parse(result.stdout);
  // A driver writes each question as a flow scalar, which refuses a line break and a double quote.
  for (const question of [request.question, ...request.questions.map(each => each.question)]) assert.doesNotMatch(question, /[\r\n"]/);
  assert.equal(request.question, "Which notes does 'tag filter' keep? All of them, or only the tagged ones?");
  assert.equal(request.context.checkpoint.questions[0].question, set.questions[0].question);
});

test('request: a question\'s details reach the checkpoint item only, as written', t => {
  const run = running(t);
  const set = questionSet();
  const details = '**Access model**\nHow do guests reach the calendar?\n\nPros:\n- `signed-link` needs no account';
  set.questions[0].details = details;
  const result = brief(run, set);
  assert.equal(result.code, 0, result.stderr);
  const request = JSON.parse(result.stdout);
  assert.equal(request.context.checkpoint.questions[0].details, details, 'multi-line text kept byte for byte');
  assert.equal(Object.hasOwn(request.context.checkpoint.questions[1], 'details'), false, 'absent where the set gave none');
  for (const question of request.questions) assert.equal(Object.hasOwn(question, 'details'), false, 'never on the top-level questions');
  assert.doesNotMatch(request.context.summary, /Access model/, 'never folded into the summary');
});

test('request: a gate request carries the multi-choice flag under its contract name', t => {
  const run = scratch(t, { fixture: 'gate' });
  freeze(run);
  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'Scoped.' } } });
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--request']);
  assert.equal(result.code, 0, result.stderr);
  const request = JSON.parse(result.stdout);
  assert.equal(request.multi_select, false);
  assert.equal(Object.hasOwn(request, 'multiple'), false);
});

// ---------------------------------------------------------------------------
// what the verb refuses
// ---------------------------------------------------------------------------

test('provoked: a question set carrying round is refused, naming the keys it takes and that the engine sets the round', t => {
  const run = running(t);
  const result = refused(brief(run, { round: 1, ...questionSet() }), 'gate-brief-questions-invalid');
  assert.match(result.stderr, /the key "round" is not one of ask, headline, questions, reopened: the engine sets a request's round itself, so a question set never carries it/);
  assert.equal(fs.existsSync(path.join(run.dir, 'gates')), false, 'nothing is written');
  // Any other unknown key names the keys a set takes, and says nothing of the round.
  const other = refused(brief(run, { title: 'x', ...questionSet() }), 'gate-brief-questions-invalid');
  assert.match(other.stderr, /the key "title" is not one of ask, headline, questions, reopened/);
  assert.doesNotMatch(other.stderr, /round/);
});

test('provoked: gate-brief-questions-invalid names the question and the field', t => {
  const run = running(t);
  const base = questionSet().questions;
  const cases = [
    [{ questions: [] }, /non-empty list/],
    [{ questions: [base[0], { ...base[1], id: base[0].id }] }, /used twice/],
    [{ questions: [{ ...base[0], options: base[0].options.map(option => ({ ...option, recommended: true })) }] }, /recommend one at most/],
    [{ questions: [{ ...base[1], options: [{ id: 'exact' }, base[1].options[1]] }] }, /"label" must be one line/],
    [{ questions: [{ ...base[0], hint: 'x' }] }, /the key "hint"/],
    [{ questions: [{ ...base[0], default: 'none' }] }, /"default" must name one option/],
    [{ questions: [{ ...base[1], options: [{ ...base[1].options[0], id: 'other' }, base[1].options[1]] }] },
      /the id "other" is reserved for an answer in the operator's own words/],
    [{ questions: [{ ...base[0], details: 42 }] }, /question "tag-filter": "details" must be text/],
    [{ questions: [{ ...base[0], details: ['a', 'b'] }] }, /question "tag-filter": "details" must be text/],
  ];
  for (const [set, reason] of cases) assert.match(refused(brief(run, set), 'gate-brief-questions-invalid').stderr, reason);
});

test('provoked: gate-brief-questions-unsupported without a cockpit that lists question-sets, dispatched or not', t => {
  for (const driver of [null, { kind: 'terminal' }, { kind: 'cockpit', cwd: '/work' }, { kind: 'dispatch', cwd: '/work', features: ['question-sets'] },
    { kind: 'cockpit', cwd: '/work', dispatch_id: 'd-0001' }]) {
    const run = running(t, driver);
    assert.match(refused(brief(run, questionSet()), 'gate-brief-questions-unsupported').stderr, /by: default/);
  }
});

test('provoked: gate-brief-not-askable for a node not running, and for a gate', t => {
  const run = scratch(t);
  freeze(run, { orchestrator: { driver: COCKPIT } });
  refused(brief(run, questionSet()), 'gate-brief-not-askable');
  write(run, { nodes: { analysis: { status: 'completed' } } });
  refused(brief(run, questionSet()), 'gate-brief-not-askable');
  assert.match(refused(brief(run, questionSet(), '--request', 'approval'), 'gate-brief-not-askable').stderr, /is a gate/);
});

test('usage: a question set renders as the checkpoint or the request only', t => {
  const run = running(t);
  for (const form of ['--json', '--oneline']) {
    const result = brief(run, questionSet(), form);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /--patch-file only with --request, --checkpoint or --ask/);
  }
  assert.equal(brief(run, '{not json', '--request').code, 2);
});

test('usage: a question set asked again takes --patch-file alone, never --reask', t => {
  const run = running(t);
  const file = path.join(run.dir, '.state-patch.json');
  fs.writeFileSync(file, JSON.stringify(questionSet()));
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=analysis', '--request', `--patch-file=${file}`, '--reask=revise-analysis']);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /--reask or --patch-file, not both/);
  assert.equal(result.stdout, '');
});

test('a task node without a question set is still not a gate, and the message names the set', t => {
  const run = running(t);
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=analysis', '--request']);
  assert.match(refused(result, 'gate-brief-not-a-gate').stderr, /question set, sent with --patch-file/);
});

// ---------------------------------------------------------------------------
// the fold
// ---------------------------------------------------------------------------

test('fold: the answer block becomes one operator decision per question, and the node keeps running', t => {
  const { run, answer } = folded(t);
  let state = readState(run);
  assert.equal(state.orchestrator.gate_pending, null);
  assert.equal(state.workflow.nodes.analysis.status, 'running');

  write(run, { node_summaries: { analysis: { answer } } });
  state = readState(run);
  assert.equal(state.workflow.nodes.analysis.status, 'running', 'the fold never completes the node');
  const summary = state.node_summaries.analysis;
  assert.equal(Object.hasOwn(summary, 'answer'), false, 'the block is folded away, not stored');
  assert.deepEqual(plain(summary.decisions), [
    { decision: 'Match all requested tags', by: 'operator', question_id: 'tag-filter',
      question: "For list({tags: ['work','urgent']}), match all requested tags or any?", answer: 'Match all requested tags', chosen: ['all'],
      recommended: 'Match all requested tags', as_recommended: true, answered_by: 'dana', at: '2026-01-05T09:12:00Z', via: 'cockpit' },
    { decision: 'Ignore case', by: 'operator', question_id: 'tag-case', question: 'Should tag matching ignore letter case?',
      answer: 'Ignore case', chosen: ['folded'], recommended: null, as_recommended: null, answered_by: 'dana', at: '2026-01-05T09:12:00Z', via: 'cockpit' },
    { decision: 'Timestamp, Emoji', by: 'operator', question_id: 'csv-extras', question: 'Which extra columns should the CSV export carry?',
      answer: 'Timestamp, Emoji', chosen: ['timestamp', 'emoji'], recommended: 'Timestamp, Operator', as_recommended: false, answered_by: 'dana', at: '2026-01-05T09:12:00Z', via: 'cockpit' },
  ]);
});

test('fold: an answer in the operator\'s own words, and a multi-select in another order, read as given', t => {
  const { run, answer } = folded(t, OTHER);
  assert.equal(answer.option, 'other', 'a first question answered in own words sends option: other');
  write(run, { node_summaries: { analysis: { answer } } });
  const [filter, , extras] = plain(readState(run).node_summaries.analysis.decisions);
  assert.equal(filter.decision, 'Match all by default, any when the caller passes mode: any');
  assert.equal(filter.as_recommended, false);
  assert.equal(extras.answer, 'Operator, Timestamp');
  assert.equal(extras.as_recommended, true, 'the recommended set, in any order, is as recommended');
});

test('fold: the node\'s closing write keeps the answers, and the next gate counts them as the operator\'s', t => {
  const { run, answer } = folded(t);
  write(run, { node_summaries: { analysis: { answer } } });
  write(run, {
    nodes: { analysis: { status: 'completed' } },
    node_summaries: { analysis: { summary: 'Scoped against the three answers.', decisions: [{ decision: 'Filters live in the store', by: 'run' }] } },
  });
  const decisions = plain(readState(run).node_summaries.analysis.decisions);
  assert.deepEqual(decisions.map(item => item.question_id ?? item.decision), ['tag-filter', 'tag-case', 'csv-extras', 'Filters live in the store']);

  const result = verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--checkpoint']);
  assert.equal(result.code, 0, result.stderr);
  const { operator } = JSON.parse(result.stdout).decisions;
  assert.equal(operator.count, 3);
  assert.deepEqual(operator.not_recommended.map(item => item.question), ['Which extra columns should the CSV export carry?']);
});

test('provoked: state-question-answer-invalid leaves the state file byte-identical', t => {
  const { run, answer } = folded(t);
  const before = fs.readFileSync(run.state, 'utf8');
  const cases = [
    [{ ...answer, answers: { ...answer.answers, 'tag-case': 'loose' } }, /its options are exact, folded/],
    [{ ...answer, answers: { ...answer.answers, 'tag-filter': ['all'] } }, /single choice and was answered with a list/],
    [{ ...answer, option: undefined, answers: { 'tag-case': 'exact', 'csv-extras': ['emoji'] } }, /"tag-filter" has no answer/],
    [{ ...answer, answers: { ...answer.answers, 'tag-case': { other: 'sometimes' } } }, /does not take an answer in the operator's own words/],
    [{ ...answer, answers: { ...answer.answers, colour: 'teal' } }, /"colour", which is not a question/],
  ];
  for (const [given, reason] of cases) {
    const result = verb(['write-state', `--state=${run.state}`], { node_summaries: { analysis: { answer: given } } });
    assert.equal(result.code, 1, result.stderr);
    assert.match(result.stderr, /^state-question-answer-invalid: /);
    assert.match(result.stderr, reason);
    assert.equal(fs.readFileSync(run.state, 'utf8'), before);
  }
  fs.rmSync(path.join(run.dir, 'gates/analysis.request.yml'));
  const missing = verb(['write-state', `--state=${run.state}`], { node_summaries: { analysis: { answer } } });
  assert.match(missing.stderr, /^state-question-answer-invalid: .*does not exist/);
  assert.equal(fs.readFileSync(run.state, 'utf8'), before);
});

// ---------------------------------------------------------------------------
// a dispatched run, and follow-up rounds
// ---------------------------------------------------------------------------

const DISPATCHED = { ...COCKPIT, dispatch_id: 'd-0001' };

test('a dispatched run whose cockpit driver lists question-sets is given a request as a direct one is; without the feature it is refused', t => {
  const asking = running(t, DISPATCHED);
  const result = brief(asking, questionSet());
  assert.equal(result.code, 0, result.stderr);
  const request = JSON.parse(result.stdout);
  assert.equal(request.kind, 'question');
  assert.equal(request.round, 1);

  const { features: _features, ...bare } = DISPATCHED;
  refused(brief(running(t, bare), questionSet()), 'gate-brief-questions-unsupported');
});

/**
 * Round `round` suspended and answered: the request file as the writer lands
 * it — the fixture, carrying that round — then the answer block folded from
 * the summary, as the resumed node sends it.
 */
function answerRound(run, round) {
  fs.mkdirSync(path.join(run.dir, 'gates'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, 'gates/analysis.request.yml'),
    fs.readFileSync(REQUEST, 'utf8').replace(/^round: 1$/m, `round: ${round}`));
  write(run, { node_summaries: { analysis: { answer: plain(read(ANSWER).answer) } } });
}

/** The follow-up set a node forms from an answer: questions it could not have asked before. */
function followUp(round) {
  return { questions: [{
    id: `follow-up-${round}`, question: `Which of the matched tags should the export list first (round ${round})?`,
    options: [{ id: 'first', label: 'The first matched', recommended: true }, { id: 'last', label: 'The last matched' }],
  }] };
}

test('rounds: a step sends two follow-up sets in one attempt, each request carrying its round, and a fourth is refused gate-brief-rounds-spent', t => {
  const run = running(t, DISPATCHED);
  const sets = [questionSet(), followUp(2), followUp(3)];
  for (const [index, set] of sets.entries()) {
    const round = index + 1;
    const result = brief(run, set);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).round, round);
    // Rebuilt before it is answered, a request keeps its round.
    assert.equal(JSON.parse(brief(run, set).stdout).round, round, 'a rebuilt request is the same round');
    // Write before asking: the earlier rounds' answers are on disk before this round suspends.
    const before = readState(run).node_summaries?.analysis?.decisions ?? [];
    assert.equal(before.filter(item => item.by === 'operator').length, index === 0 ? 0 : 3,
      'every earlier answer is in the state before the round is asked');
    answerRound(run, round);
  }

  const decisions = readState(run).node_summaries.analysis.decisions;
  assert.deepEqual(decisions.map(item => [item.question_id, item.round === undefined ? null : Number(item.round)]),
    [['tag-filter', 3], ['tag-case', 3], ['csv-extras', 3]],
    'a follow-up\'s answers carry their round; the fixture answers the same ids each round, so the last fold replaces the earlier');

  const spent = refused(brief(run, followUp(4)), 'gate-brief-rounds-spent');
  assert.match(spent.stderr, /Nothing was written/);
  assert.match(spent.stderr, /by: default/);
  // Asked in session, the set is the session's question tool: no request, no cap.
  assert.equal(brief(run, followUp(4), '--ask').code, 0);
});

test('rounds: the first round\'s answers carry no round, the second\'s carry 2, and a closing write re-sending them keeps it', t => {
  const run = running(t);
  answerRound(run, 1);
  assert.equal(readState(run).node_summaries.analysis.decisions.some(item => Object.hasOwn(item, 'round')), false);
  answerRound(run, 2);
  const held = plain(readState(run).node_summaries.analysis.decisions);
  assert.ok(held.every(item => Number(item.round) === 2));
  const resent = held.map(({ round: _round, ...item }) => item);
  write(run, { node_summaries: { analysis: { decisions: resent } } });
  assert.ok(readState(run).node_summaries.analysis.decisions.every(item => Number(item.round) === 2), 'the round survives a re-send');
  assert.equal(JSON.parse(brief(run, followUp(3)).stdout).round, 3);
});

test('rounds: a new attempt starts again at round 1', t => {
  const run = running(t);
  for (const round of [1, 2, 3]) answerRound(run, round);
  refused(brief(run, followUp(4)), 'gate-brief-rounds-spent');
  const text = fs.readFileSync(run.state, 'utf8').replace(/^( {4}analysis: \{.*?status: running)/m, '$1, attempt: 2');
  fs.writeFileSync(run.state, text);
  const result = brief(run, questionSet());
  assert.equal(result.code, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).round, 1);
});

/** Round 2 answered with the case question reworded, as a follow-up that words a question differently sends it. */
function answerRewordedRound(run) {
  fs.writeFileSync(path.join(run.dir, 'gates/analysis.request.yml'),
    fs.readFileSync(REQUEST, 'utf8').replace(/^round: 1$/m, 'round: 2')
      .replaceAll('Should tag matching ignore letter case?', 'Should a tag match regardless of letter case?'));
  write(run, { node_summaries: { analysis: { answer: plain(read(ANSWER).answer) } } });
}

/** The approval checkpoint's operator count once the node has ended. */
function operatorCount(run) {
  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'Scoped.' } } });
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--checkpoint']);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout).decisions.operator.count;
}

test('rounds: a question reworded in a follow-up round keeps both answers, the first marked earlier, and the checkpoint counts it once', t => {
  const run = running(t);
  answerRound(run, 1);
  answerRewordedRound(run);
  const held = plain(readState(run).node_summaries.analysis.decisions);
  const caseAnswers = held.filter(item => item.question_id === 'tag-case');
  assert.deepEqual(caseAnswers.map(item => item.round === undefined ? null : Number(item.round)), [null, 2],
    'both rounds\' answers are held, the second stamped round 2');
  assert.deepEqual(readDashboard(run).phases.find(each => each.id === 'analysis').decisions
    .filter(item => item.question_id === 'tag-case').map(item => item.earlier === true), [true, false]);
  assert.equal(operatorCount(run), 3, 'the reworded question is counted once, as answered in the later round');
});

test('rounds: a node\'s own write recording a re-asked answer with round 2 beside the first reads the same way', t => {
  const run = running(t);
  const answer = (round, text) => ({ decision: text, question_id: 'tag-case', question: text, answer: text, by: 'operator',
    ...(round === undefined ? {} : { round }) });
  write(run, { node_summaries: { analysis: { decisions: [answer(undefined, 'Ignore case?'), answer(2, 'Match case exactly?')] } } });
  const phase = readDashboard(run).phases.find(each => each.id === 'analysis');
  assert.deepEqual(phase.decisions.map(item => item.earlier === true), [true, false]);
  assert.equal(plain(readState(run).node_summaries.analysis.decisions).length, 2, 'the earlier answer stays as history');
});

// In session, where the node records its own answers: under a driver the writer credits a bare answer to the run.
test('rounds: in session, a closing write sending both answers again, the round left off the later, keeps the first earlier and the later in effect', t => {
  const run = running(t, null);
  const answer = (text, extra = {}) => ({ decision: text, question_id: 'tag-case', question: text, answer: text, by: 'operator', ...extra });
  write(run, { node_summaries: { analysis: { decisions: [answer('Check the tag table first'), answer('Ignore case', { round: 2 })] } } });
  write(run, { node_summaries: { analysis: { decisions: [answer('Check the tag table first'), answer('Ignore case')] } } });
  const held = plain(readState(run).node_summaries.analysis.decisions);
  assert.deepEqual(held.map(item => [item.answer, item.round === undefined ? null : Number(item.round)]),
    [['Check the tag table first', null], ['Ignore case', 2]]);
  assert.ok(held.every(item => item.by === 'operator'), 'both are the operator\'s');
  assert.deepEqual(readDashboard(run).phases.find(each => each.id === 'analysis').decisions.map(item => item.earlier === true), [true, false]);
  assert.equal(operatorCount(run), 1, 'the later round\'s answer is the one counted');
});

test('rounds: a round never outranks an attempt', t => {
  const run = running(t);
  const answer = (attempt, round) => ({ decision: `a${attempt}r${round}`, question_id: 'q', question: `q${attempt}${round}`,
    answer: `a${attempt}r${round}`, by: 'operator', attempt, round });
  write(run, { node_summaries: { analysis: { decisions: [answer(1, 3), answer(2, 1)] } } });
  const phase = readDashboard(run).phases.find(each => each.id === 'analysis');
  assert.deepEqual(phase.decisions.map(item => item.earlier === true), [true, false],
    'attempt 1 round 3 is earlier than attempt 2 round 1, which stays current');
});

test('rounds: isEarlierAnswer is false for a non-map item and for one with no question_id', () => {
  const list = [{ question_id: 'q', round: 2 }, { question_id: 'q', round: 1 }];
  assert.equal(isEarlierAnswer('text', list), false);
  assert.equal(isEarlierAnswer(null, list), false);
  assert.equal(isEarlierAnswer({ round: 1 }, [{ round: 2 }, { round: 1 }]), false);
});

// ---------------------------------------------------------------------------
// a set asked again after a revise
// ---------------------------------------------------------------------------

/**
 * Attempt 1 answered and folded, then the node sent back the way `gate-revise`
 * leaves it — `attempt: 2`, running — and the same set asked again and
 * answered with `answerFile`, its block folded in place of the first.
 */
function reasked(t, answerFile = OTHER) {
  const { run, answer: first } = folded(t);
  write(run, { node_summaries: { analysis: { answer: first } } });
  const text = fs.readFileSync(run.state, 'utf8').replace(/^( {4}analysis: \{.*?status: running)/m, '$1, attempt: 2');
  fs.writeFileSync(run.state, text);
  fs.writeFileSync(path.join(run.dir, 'gates/analysis.request.yml'),
    fs.readFileSync(REQUEST, 'utf8').replace(/^answer: null\n$/m, fs.readFileSync(answerFile, 'utf8')));
  return { run, first, answer: plain(read(answerFile).answer) };
}

const QUESTIONS = ['tag-filter', 'tag-case', 'csv-extras'];

test('re-asked: both attempts\' answers stay, the first stamped attempt 1 ahead of the second\'s', t => {
  const { run, answer } = reasked(t);
  assert.equal(Number(readState(run).workflow.nodes.analysis.attempt), 2);
  write(run, { node_summaries: { analysis: { answer } } });
  const decisions = plain(readState(run).node_summaries.analysis.decisions);
  assert.deepEqual(decisions.map(item => [item.question_id, Number(item.attempt)]),
    [...QUESTIONS.map(id => [id, 1]), ...QUESTIONS.map(id => [id, 2])]);
  assert.deepEqual(decisions.slice(0, 3).map(item => item.answer), ['Match all requested tags', 'Ignore case', 'Timestamp, Emoji']);
  assert.deepEqual(decisions.slice(3).map(item => item.answer),
    ['Match all by default, any when the caller passes mode: any', 'Exact match', 'Operator, Timestamp']);
  assert.deepEqual(decisions.map(item => item.at), [...Array(3).fill('2026-01-05T09:12:00Z'), ...Array(3).fill('2026-01-05T09:14:00Z')]);

  write(run, { node_summaries: { analysis: { answer } } });
  assert.deepEqual(plain(readState(run).node_summaries.analysis.decisions), decisions, 'folding the same answer again changes nothing');
});

test('re-asked: the closing write keeps both attempts, and the gate counts the current one only', t => {
  const { run, answer } = reasked(t);
  write(run, { node_summaries: { analysis: { answer } } });
  write(run, {
    nodes: { analysis: { status: 'completed' } },
    node_summaries: { analysis: { summary: 'Scoped against the second answers.', decisions: [{ decision: 'Filters live in the store', by: 'run' }] } },
  });
  const decisions = plain(readState(run).node_summaries.analysis.decisions);
  assert.deepEqual(decisions.map(item => item.question_id ?? item.decision),
    [...QUESTIONS, ...QUESTIONS, 'Filters live in the store']);
  assert.deepEqual(decisions.slice(0, 6).map(item => Number(item.attempt)), [1, 1, 1, 2, 2, 2]);

  const result = verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--checkpoint']);
  assert.equal(result.code, 0, result.stderr);
  const { operator } = JSON.parse(result.stdout).decisions;
  assert.equal(operator.count, 3, 'an earlier attempt\'s answers are history, not choices');
  assert.deepEqual(operator.not_recommended.map(item => item.answer),
    ['Match all by default, any when the caller passes mode: any'], 'the current answers are the ones weighed');
});

test('re-asked: a closing write that re-sends the current answers replaces only them, keeping their attempt', t => {
  const { run, answer } = reasked(t);
  write(run, { node_summaries: { analysis: { answer } } });
  const held = plain(readState(run).node_summaries.analysis.decisions);
  const resent = held.slice(3).map(({ attempt: _attempt, ...item }) => item);
  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'Scoped.', decisions: resent } } });
  const decisions = plain(readState(run).node_summaries.analysis.decisions);
  assert.deepEqual(decisions.map(item => [item.question_id, Number(item.attempt)]),
    [...QUESTIONS.map(id => [id, 1]), ...QUESTIONS.map(id => [id, 2])]);
});

test('re-asked: a question reworded in the new attempt keeps the earlier answer as history, matched by its id', t => {
  const { run, answer } = reasked(t);
  const requestFile = path.join(run.dir, 'gates/analysis.request.yml');
  fs.writeFileSync(requestFile, fs.readFileSync(requestFile, 'utf8')
    .replaceAll('Should tag matching ignore letter case?', 'Should a tag match regardless of letter case?'));
  write(run, { node_summaries: { analysis: { answer } } });
  const held = plain(readState(run).node_summaries.analysis.decisions);
  const caseAnswers = held.filter(item => item.question_id === 'tag-case');
  assert.deepEqual(caseAnswers.map(item => [item.question, Number(item.attempt)]),
    [['Should tag matching ignore letter case?', 1], ['Should a tag match regardless of letter case?', 2]]);

  const resent = held.slice(3).map(({ attempt: _attempt, ...item }) => item);
  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'Scoped.', decisions: resent } } });
  const decisions = plain(readState(run).node_summaries.analysis.decisions);
  assert.deepEqual(decisions, held, 'the current answers re-sent replace themselves; the earlier attempt stays history');
  assert.deepEqual(readDashboard(run).phases.find(each => each.id === 'analysis').decisions.map(item => item.earlier === true),
    [true, true, true, false, false, false]);
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--checkpoint']);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).decisions.operator.count, 3, 'the reworded question is counted once, as answered now');
});

test('re-asked: the dashboard marks the earlier attempt\'s answers as history', t => {
  const { run, answer } = reasked(t);
  write(run, { node_summaries: { analysis: { answer } } });
  const phase = readDashboard(run).phases.find(each => each.id === 'analysis');
  assert.deepEqual(phase.decisions.map(item => item.earlier === true), [true, true, true, false, false, false]);
});

test('re-asked: a first attempt alone stamps nothing', t => {
  const { run, answer } = folded(t);
  write(run, { node_summaries: { analysis: { answer } } });
  const decisions = plain(readState(run).node_summaries.analysis.decisions);
  assert.equal(decisions.some(item => Object.hasOwn(item, 'attempt')), false);
  assert.equal(readDashboard(run).phases.find(each => each.id === 'analysis').decisions.some(item => item.earlier), false);
});

/** The request attempt 2 holds when a revise reopens only the case question: that one question, unanswered. */
const REOPENED_REQUEST = `version: 1
node: analysis
kind: question
question: "Should tag matching ignore letter case?"
multi_select: false
questions:
  - id: tag-case
    question: "Should tag matching ignore letter case?"
    multi_select: false
    options:
      - {id: exact, label: "Exact match", effect: continue, description: "Work and work are different tags."}
      - {id: folded, label: "Ignore case", effect: continue, description: "Work and work are the same tag."}
answer: null
`;

/** The answer to the reopened question, as the node records it once the operator has answered. */
const REOPENED_ANSWER = { answers: { 'tag-case': 'exact' }, answered_by: 'dana', at: '2026-01-05T09:20:00Z', via: 'cockpit' };

/**
 * Attempt 1 answered and folded in full, then the node sent back the way
 * `gate-revise` leaves it — `attempt: 2`, running — and asked again with only
 * the case question, its request holding that one question and the answer
 * block folded in place of the empty one.
 */
function reopenedOne(t) {
  const { run, answer: first } = folded(t);
  write(run, { node_summaries: { analysis: { answer: first } } });
  const text = fs.readFileSync(run.state, 'utf8').replace(/^( {4}analysis: \{.*?status: running)/m, '$1, attempt: 2');
  fs.writeFileSync(run.state, text);
  const block = 'answer:\n  answers:\n    tag-case: exact\n  answered_by: dana\n  at: "2026-01-05T09:20:00Z"\n  via: cockpit\n';
  fs.writeFileSync(path.join(run.dir, 'gates/analysis.request.yml'), REOPENED_REQUEST.replace(/^answer: null\n$/m, block));
  return { run };
}

test('re-asked: a revise that reopens one question keeps the other answers in effect, and the gate brief lists them', t => {
  const { run } = reopenedOne(t);
  write(run, { node_summaries: { analysis: { answer: REOPENED_ANSWER } } });
  const decisions = plain(readState(run).node_summaries.analysis.decisions);
  // An answer the revise did not reopen is kept as it was recorded: no attempt is the first.
  assert.deepEqual(decisions.map(item => [item.question_id, item.attempt === undefined ? 1 : Number(item.attempt)]),
    [['tag-filter', 1], ['tag-case', 1], ['csv-extras', 1], ['tag-case', 2]]);
  assert.deepEqual(decisions.map(item => isEarlierAnswer(item, decisions)), [false, true, false, false],
    'only the case answer the reopened question replaced is earlier');

  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'Scoped against the reopened answer.' } } });
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--checkpoint']);
  assert.equal(result.code, 0, result.stderr);
  const { operator } = JSON.parse(result.stdout).decisions;
  assert.equal(operator.count, 3, 'the untouched answers and the reopened one are the three in effect');
});

test('re-asked: the reopened question\'s new answer replaces its earlier one, and its rounds count afresh from 1', t => {
  const { run } = reopenedOne(t);
  write(run, { node_summaries: { analysis: { answer: REOPENED_ANSWER } } });
  const decisions = plain(readState(run).node_summaries.analysis.decisions);
  const caseAnswers = decisions.filter(item => item.question_id === 'tag-case');
  assert.deepEqual(caseAnswers.map(item => [item.answer, Number(item.attempt)]), [['Ignore case', 1], ['Exact match', 2]]);
  assert.equal(isEarlierAnswer(caseAnswers[0], decisions), true);
  assert.equal(isEarlierAnswer(caseAnswers[1], decisions), false);
  assert.equal(roundsAsked(decisions, 2), 1, 'the new attempt\'s round is the first');
  assert.equal(caseAnswers[1].round, undefined, 'a first round carries no round');
});

// ---------------------------------------------------------------------------
// without question sets, nothing changes
// ---------------------------------------------------------------------------

test('default path: without the feature a question is recorded by: default, exactly as before', t => {
  const run = running(t, { kind: 'cockpit', cwd: '/work' });
  write(run, { node_summaries: { analysis: { decisions: [{ decision: 'Match all requested tags', by: 'default', question_id: 'tag-filter' }] } } });
  assert.deepEqual(plain(readState(run).node_summaries.analysis.decisions), [{ decision: 'Match all requested tags', by: 'default', question_id: 'tag-filter' }]);
});

test('the shared state reader still reads the driver line when it lists features', t => {
  const run = running(t, { kind: 'dispatch', cwd: '/work', features: ['question-sets'], session: { id: 's-1', provider: 'claude' } });
  const scanned = scanState(fs.readFileSync(run.state, 'utf8'));
  assert.equal(scanned.driverKind, 'dispatch');
  assert.equal(scanned.driverSession, 's-1');
});

test('rounds: roundsAsked counts a host-answered round the way it counts an operator one', () => {
  const host = round => ({ by: 'run', actor: { kind: 'host', id: 'copilot' }, question_id: `q${round}`, question: 'Which?', answer: 'A', recommended: 'A', as_recommended: true, ...(round > 1 ? { round } : {}) });
  const operator = { decision: 'B', by: 'operator', question_id: 'other', question: 'Which?', answer: 'B' };
  assert.equal(roundsAsked([host(1)]), 1);
  assert.equal(roundsAsked([operator, host(2)]), 2);
  assert.equal(roundsAsked([host(3)], 2), 0, 'another attempt is not counted');
  assert.equal(roundsAsked([{ decision: 'plain', by: 'run', question_id: 'x' }]), 0, 'a run decision without the host actor is not an answer');
});

// ---------------------------------------------------------------------------
// reopened: a follow-up after a change asks again only what the change reopened
// ---------------------------------------------------------------------------

const REWORK = path.join(FIXTURES, 'definitions/rework.yml');
const WHO = { answered_by: 'dana', at: '2026-01-05T09:12:00Z', via: 'cockpit' };
const keepOrDrop = id => ({ id, question: `Should ${id} stay in the work?`, options: [{ id: 'keep', label: 'Keep it', recommended: true }, { id: 'drop', label: 'Drop it' }] });
const scopeSet = (ids, extra = {}) => ({ questions: ids.map(keepOrDrop), ...extra });

/** The rework fixture's `scoping` node running under a cockpit that carries question sets. */
function scoping(t) {
  const run = scratch(t, { name: '2026-01-05-rework' });
  freeze(run, { definition: REWORK, orchestrator: { driver: COCKPIT } });
  write(run, { nodes: { scoping: { status: 'running' } } });
  return run;
}

/** `ids` asked as `scoping`'s request, landed as the writer lands it, then answered: `answer` beside `keep` on each id in `kept`. */
function answeredScope(run, ids, { kept = ids, answer = {} } = {}) {
  const printed = brief(run, scopeSet(ids), '--request', 'scoping');
  assert.equal(printed.code, 0, printed.stderr);
  fs.mkdirSync(path.join(run.dir, 'gates'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, 'gates/scoping.request.yml'),
    Object.entries({ ...JSON.parse(printed.stdout), answer: null }).map(([key, value]) => `${key}: ${flow(value, key)}\n`).join(''));
  write(run, { node_summaries: { scoping: { answer: { ...(kept.length ? { answers: Object.fromEntries(kept.map(id => [id, 'keep'])) } : {}), ...answer, ...WHO } } } });
}

/** A run whose first round asked two questions and was answered with a change, one question answered beside it. */
function changed(t) {
  const run = scoping(t);
  answeredScope(run, ['scope-breadth', 'scope-depth'], { kept: ['scope-breadth'], answer: { option: 'rework', rework: { note: 'Cover the tests too.' } } });
  return run;
}

test('reopened: after a change, an answered question not listed is refused gate-brief-not-reopened naming it, and nothing is written', t => {
  const run = changed(t);
  const before = fs.readFileSync(run.state, 'utf8');
  const result = refused(brief(run, scopeSet(['scope-breadth', 'scope-depth', 'scope-tests']), '--request', 'scoping'), 'gate-brief-not-reopened');
  assert.match(result.stderr, /scope-breadth/);
  assert.doesNotMatch(result.stderr.split('\n')[0], /scope-depth|scope-tests/, 'a never-answered question is not named');
  assert.match(result.stderr, /Nothing was written/);
  assert.equal(fs.readFileSync(run.state, 'utf8'), before, 'the state file is byte-identical');
});

test('reopened: a listed answered question passes, a never-answered one passes unlisted, and neither request nor checkpoint carries the list', t => {
  const run = changed(t);
  const open = brief(run, scopeSet(['scope-depth', 'scope-tests']), '--request', 'scoping');
  assert.equal(open.code, 0, open.stderr);
  for (const form of ['--request', '--checkpoint']) {
    const result = brief(run, scopeSet(['scope-breadth', 'scope-tests'], { reopened: ['scope-breadth'] }), form, 'scoping');
    assert.equal(result.code, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /reopened/, form);
  }
  assert.equal(JSON.parse(open.stdout).round, 2, 'the change was round 1');
});

test('reopened: gate-brief-questions-invalid for a listed id that is no question of the set, and for a list sent with no change before', t => {
  const stray = refused(brief(changed(t), scopeSet(['scope-breadth'], { reopened: ['scope-breadth', 'scope-colour'] }), '--request', 'scoping'), 'gate-brief-questions-invalid');
  assert.match(stray.stderr, /scope-colour/);
  assert.match(stray.stderr, /Nothing was written/);

  const fresh = scoping(t);
  const first = refused(brief(fresh, scopeSet(['scope-breadth'], { reopened: ['scope-breadth'] }), '--request', 'scoping'), 'gate-brief-questions-invalid');
  assert.match(first.stderr, /only a follow-up after a change lists reopened questions/);
  answeredScope(fresh, ['scope-breadth']);
  refused(brief(fresh, scopeSet(['scope-breadth'], { reopened: ['scope-breadth'] }), '--request', 'scoping'), 'gate-brief-questions-invalid');
  assert.equal(brief(fresh, scopeSet(['scope-breadth']), '--request', 'scoping').code, 0, 'a plain follow-up after an answered round re-asks as before');
});

test('reopened: gate-request --node --patch-file reaches the same refusal and writes nothing', t => {
  const engine = suspendingEngine(t);
  const run = changed(t);
  const before = fs.readFileSync(run.state, 'utf8');
  const landed = () => fs.readdirSync(path.join(run.dir, 'gates')).map(name => [name, fs.readFileSync(path.join(run.dir, 'gates', name), 'utf8')]);
  const gates = landed();
  const file = path.join(run.dir, '.state-patch.json');
  const set = JSON.stringify(scopeSet(['scope-breadth', 'scope-tests']));
  fs.writeFileSync(file, set);
  const result = runScript(engine, ['gate-request', `--state=${run.state}`, '--node=scoping', `--patch-file=${file}`]);
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.match(result.stderr, /^gate-brief-not-reopened: .*scope-breadth/);
  assert.equal(fs.readFileSync(run.state, 'utf8'), before, 'the state file is byte-identical');
  assert.equal(fs.readFileSync(file, 'utf8'), set, 'the set is kept');
  assert.deepEqual(landed(), gates, 'no request landed');
});

