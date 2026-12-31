import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE, ENGINE_DIR, FIXTURES, freeze, freezePatch, run as runScript, scratch, sharedPlugin, verb, delegating } from '../helpers.mjs';
import { choiceName } from '../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs';
import { readDefinition } from '../../plugins/maister/skills/workflow-engine/scripts/lib/definition.mjs';

// Every gate request the engine builds says which option it recommends and
// why, in one line: `context.checkpoint.recommended` carries the option and a
// reason, and that option alone is marked among the request's options. When
// no closing step named one, both are generated — the continue that turns the
// most steps on, and a reason read off what is open and where it leads. The
// one request with no marked option is the one that withholds it on purpose,
// and it still says why. Pinned here over every gate of every built-in
// definition that can be reached by completing the steps before it.

const WORKFLOWS = path.join(ENGINE_DIR, 'workflows');
const BUILT_INS = fs.readdirSync(WORKFLOWS).filter(file => file.endsWith('.yml')).map(file => file.slice(0, -4)).sort();

/** Refusals that say the gate is not asked on this path, never that its request is short of anything. */
const NOT_ASKED = /^(gate-guard-false|gate-brief-value-missing|gate-brief-no-directions): /;

function resolved(name) {
  const result = verb(['resolve', `--definition=${path.join(WORKFLOWS, `${name}.yml`)}`]);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}

/** A value for each input the definition `name` requires and gives no default: text for a string, true for a bool. */
function requiredInputs(name) {
  const declared = readDefinition(path.join(WORKFLOWS, `${name}.yml`)).doc?.inputs ?? {};
  return Object.fromEntries(Object.entries(declared)
    .filter(([, input]) => input && input.required === true && !Object.hasOwn(input, 'default'))
    .map(([key, input]) => [key, input.type === 'bool' ? true : 'Add a settings page']));
}

/**
 * What `gate-brief --request` prints for `gate` of a fresh run of `name`,
 * every node before it completed with a summary — or null when that one write
 * is refused, for a step that completes only with a file this walk never
 * writes: such a gate is reached by its own tests, not here.
 */
function requestAt(t, name, graph, gate) {
  const run = scratch(t, { type: name, name: `2026-10-06-${gate}` });
  freeze(run, { definition: path.join(WORKFLOWS, `${name}.yml`), inputs: requiredInputs(name) });
  const before = graph.nodes.slice(0, graph.nodes.findIndex(node => node.id === gate));
  if (before.length) {
    const walked = verb(['write-state', `--state=${run.state}`], delegating({
      nodes: Object.fromEntries(before.map(node => [node.id, { status: 'completed' }])),
      node_summaries: Object.fromEntries(before.filter(node => node.type !== 'gate').map(node => [node.id, { summary: `Finished ${node.id}.` }])),
    }, run));
    if (walked.code !== 0) return null;
  }
  return verb(['gate-brief', `--state=${run.state}`, `--node=${gate}`, '--request']);
}

for (const name of BUILT_INS) {
  test(`${name}: every gate request the engine builds carries one recommended option and a one-line reason`, t => {
    const graph = resolved(name);
    const gates = graph.nodes.filter(node => node.type === 'gate').map(node => node.id);
    let built = 0;
    for (const gate of gates) {
      const printed = requestAt(t, name, graph, gate);
      if (printed === null) continue;
      if (printed.code !== 0) {
        assert.match(printed.stderr, NOT_ASKED, `${gate}: ${printed.stderr}`);
        continue;
      }
      built++;
      const request = JSON.parse(printed.stdout);
      const { recommended } = request.context.checkpoint;
      assert.equal(typeof recommended.reason, 'string', `${gate}: a reason`);
      assert.notEqual(recommended.reason.trim(), '', `${gate}: a reason that says something`);
      assert.doesNotMatch(recommended.reason, /[\r\n]/, `${gate}: on one line`);
      const marked = request.options.filter(option => option.recommended === true).map(option => option.id);
      assert.deepEqual(marked, recommended.option === null ? [] : [recommended.option], `${gate}: the recommended option alone is marked`);
    }
    if (gates.length) assert.ok(built > 0, `${name}: at least one of ${gates.join(', ')} was built`);
  });
}

// While a product choice is open no way on and no revise is recommended; once
// none is, a pick that contradicts finished work recommends the revise it names.

const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const QUESTIONS = sharedPlugin({ policy: JSON.parse(fs.readFileSync(path.join(FIXTURES, 'policy/questions.json'), 'utf8')) });
const DISPATCH = { kind: 'dispatch', cwd: '/work' };
const GATE = 'review-approval';
const QUESTION = 'Can a book that is lent out join the reading queue?';
const NAME = 'choice-can-a-book-that-is-lent-a9f51352';
const CHOICE = `Your choice: ${QUESTION} → Yes — it waits for its return | No`;
const SECOND = 'Your choice: Who may remove a book? → Its owner | Anyone';
const WAITING = `a product choice is still open: ${QUESTION}`;
const HELD = { id: 'held-question', question: 'Which finish?', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], triage: { version: 1, class: 'approve', family: 'area-family' } };

function lands(run, patch, engine = ENGINE) {
  const result = runScript(engine, ['write-state', `--state=${run.state}`], patch);
  assert.equal(result.code, 0, result.stderr);
  return result;
}

/** What `gate-brief` prints for `gate` with `flags`; the whole text, or the JSON it holds. */
function brief(run, flags, { gate = GATE, engine = ENGINE } = {}) {
  const result = runScript(engine, ['gate-brief', `--state=${run.state}`, `--node=${gate}`, ...flags]);
  assert.equal(result.code, 0, result.stderr);
  return flags.includes('--oneline') ? result.stdout : JSON.parse(result.stdout);
}

/** A run of the review loop at its first checkpoint, `draft` and `review` added to those steps' summaries. */
function atReview(t, { draft = {}, review = {} } = {}) {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  lands(run, {
    nodes: { draft: { status: 'completed', values: { needs_figures: false } }, figures: { status: 'skipped' }, 'side-note': { status: 'completed' }, review: { status: 'completed' } },
    node_summaries: { draft: { summary: 'Drafted.', ...draft }, review: { summary: 'Reviewed.', ...review } },
  });
  return run;
}

const pick = (item, gate = GATE) => ({ node_summaries: { [gate]: { decisions: [{ choice: NAME, ...item }] } } });
const redo = (option, because = 'The list screen shows no queue') => ({ choice: NAME, redo: { ...(option === null ? {} : { option }), because } });

/** The checkpoint recommends `option` for `reason`, and every form marks that option or none; with none, `withheld` is the word for why. */
function recommends(run, option, reason, at = {}, withheld = 'choice') {
  const expected = { option, reason, ...(option === null ? { withheld } : {}) };
  const checkpoint = brief(run, ['--checkpoint'], at);
  assert.deepEqual(checkpoint.recommended, expected);
  const marks = each => (Array.isArray(each.options) ? each.options : []).filter(entry => entry.recommended).map(entry => entry.id);
  const wanted = option === null ? [] : [option];
  assert.deepEqual(marks(checkpoint), wanted);
  assert.deepEqual(marks(brief(run, ['--request'], at)), wanted);
  for (const picker of ['rich', 'plain']) {
    const shaped = brief(run, ['--json', `--picker=${picker}`], at);
    assert.deepEqual(marks(shaped), wanted, picker);
    assert.equal(shaped.options.filter(each => /\(recommended\)/i.test(each.label)).length, wanted.length, picker);
  }
  // The driven summary names no recommendation: the request carries it, on its options and its checkpoint.
  assert.doesNotMatch(brief(run, ['--oneline'], at), /Recommended/);
  assert.deepEqual(brief(run, ['--request'], at).context.checkpoint.recommended, expected);
  return checkpoint;
}

test('an open choice recommends nothing, an advised revise included, and the choice is no suggestion and no listed risk', t => {
  const advised = { recommends: { option: 'send-back', reason: 'the intro is too long' } };
  const run = atReview(t, { draft: { risks: [CHOICE, 'open: thin corpus'] }, review: advised });
  const checkpoint = recommends(run, null, WAITING);
  const [on, back] = checkpoint.options;
  assert.match(on.consequence, /Not recommended: A product choice is still open: Can a book that is lent out join the reading queue\?$/);
  assert.deepEqual(back.suggestions.map(each => each.label), ['thin corpus']);
  assert.deepEqual(checkpoint.risks.open, [
    { risk: QUESTION, node: 'draft', ways: [{ id: 'way-1', way: 'Yes', brings: 'it waits for its return' }, { id: 'way-2', way: 'No' }], choice: NAME },
    { risk: 'thin corpus', node: 'draft' },
  ]);
  const { question, more_details: details } = brief(run, ['--json', '--picker=rich', '--choices=past']);
  assert.match(question, /Open risks:\n- Thin corpus\n(?!- )/);
  assert.doesNotMatch(question, /^- .*lent out/m);
  assert.match(details, /- Your choice: Can a book that is lent out join the reading queue\? → Yes — it waits for its return \| No/);

  recommends(atReview(t, { draft: { risks: [CHOICE] }, review: { ...advised, risks: [SECOND] } }), null, '2 product choices are still open');
});

test('a held question with no choice yet waits for the open choice, then its revise is recommended as before', t => {
  const run = scratch(t);
  const { engine } = QUESTIONS;
  const send = patch => lands(run, patch, engine);
  send(freezePatch({ definition: REVISE, orchestrator: { options: { ceiling: 'advice' }, driver: DISPATCH } }).patch);
  send({ nodes: { draft: { status: 'completed', values: { needs_figures: false } }, figures: { status: 'skipped' }, review: { status: 'running' } }, node_summaries: { draft: { summary: 'Drafted.', risks: [CHOICE] } } });
  send({ node_summaries: { review: { question_set: { questions: [HELD] } } } });
  send({ nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.' } } });
  recommends(run, null, WAITING, { engine });
  send({ orchestrator: { driver: { kind: 'terminal' } } });
  send({ node_summaries: { [GATE]: { decisions: [{ choice: NAME, way: 'way-1' }, redo('send-back')] } } });
  const { options } = recommends(run, 'send-back', '"Which finish?" has no choice yet: revise with the choice in your note', { engine });
  assert.deepEqual(options[1].suggestions.map(each => each.label), ['Choose: Which finish?', `Follow your choice: ${QUESTION}`]);
});

test('a recommended stop stays recommended beside an open choice, which is named as asked later', t => {
  const run = atReview(t, { draft: { risks: [CHOICE, SECOND] }, review: { risks: ['recommend stop: the store is empty'] } });
  recommends(run, 'abandon', 'the store is empty');
  for (const picker of ['rich', 'plain']) {
    const { question } = brief(run, ['--json', `--picker=${picker}`]);
    assert.ok(question.includes(`\nOpen choice, asked if you go on: "${QUESTION}"\nOpen choice, asked if you go on: "Who may remove a book?"\n`), question);
  }
});

test('a pick that contradicts finished work recommends its revise with the note ready, ahead of a withheld recommendation', t => {
  const run = atReview(t, { draft: { risks: [CHOICE, SECOND] }, review: { recommends: { option: null, reason: 'the print layout is unseen' } } });
  const second = brief(run, ['--checkpoint']).risks.open[1].choice;
  lands(run, { node_summaries: { [GATE]: { decisions: [{ choice: NAME, way: 'way-1' }, { choice: second, words: 'Only Anna' }] } } });
  assert.deepEqual(recommends(run, null, 'it was last judged before your answers', {}, 'step').picks, [
    { choice: NAME, question: QUESTION, answer: 'Yes' }, { choice: second, question: 'Who may remove a book?', answer: 'Only Anna' },
  ]);
  lands(run, { node_summaries: { [GATE]: { decisions: [redo('send-back'), { ...redo('send-back', 'Anyone may remove one today'), choice: second }] } } });
  const checkpoint = recommends(run, 'send-back', 'The list screen shows no queue');
  assert.deepEqual(checkpoint.picks[0].redo, { option: 'send-back', because: 'The list screen shows no queue' });
  const back = checkpoint.options.find(option => option.id === 'send-back');
  assert.match(back.consequence, /The list screen shows no queue\.$/);
  assert.deepEqual(back.suggestions, [{
    label: `Follow your choice: ${QUESTION}`,
    description: 'The list screen shows no queue',
    note: `You chose "Yes" for "${QUESTION}". The list screen shows no queue`,
    recommended: false,
  }, {
    label: 'Follow your choice: Who may remove a book?',
    description: 'Anyone may remove one today',
    note: 'You chose "Only Anna" for "Who may remove a book?". Anyone may remove one today',
    recommended: false,
  }]);
});

test('a contradiction with no revise offered, or with none left, recommends nothing and gives its reason', t => {
  const run = atReview(t, { draft: { risks: [CHOICE] } });
  lands(run, pick({ way: 'way-1' }));
  lands(run, pick(redo(null)));
  recommends(run, null, 'The list screen shows no queue', {}, 'rework');

  const spent = atReview(t, { draft: { risks: [CHOICE] } });
  lands(spent, pick({ way: 'way-1' }));
  lands(spent, pick(redo('send-back')));
  const text = fs.readFileSync(spent.state, 'utf8');
  fs.writeFileSync(spent.state, text.replace(/(review-approval: \{kind: gate, )status: pending/, '$1status: pending, attempt: 11'));
  assert.notEqual(fs.readFileSync(spent.state, 'utf8'), text);
  const checkpoint = recommends(spent, null, 'The list screen shows no queue', {}, 'rework');
  assert.deepEqual(checkpoint.options.map(option => option.id), ['publish-draft', 'abandon']);
  assert.match(checkpoint.options[0].consequence, /Not recommended: The list screen shows no queue\.$/);
});

test('the closing checkpoint recommends nothing while a choice is open, then the revise a pick asks for, then going on', t => {
  const { engine } = QUESTIONS;
  const at = { gate: 'held-approval', engine };
  const run = scratch(t);
  const send = patch => lands(run, patch, engine);
  send(freezePatch({ definition: path.join(FIXTURES, 'definitions/held-closing.yml'), orchestrator: { options: { ceiling: 'advice' }, driver: DISPATCH } }).patch);
  send({ nodes: { outline: { status: 'completed' } }, node_summaries: { outline: { summary: 'Outlined.' } } });
  send({ nodes: { 'outline-approval': { status: 'completed' } }, node_summaries: { 'outline-approval': { decisions: [{ option: 'continue-past-outline' }] } } });
  send({ nodes: { choosing: { status: 'running' } } });
  send({ node_summaries: { choosing: { question_set: { questions: [{ ...HELD, options: [{ id: 'a', label: 'A', recommended: true }, { id: 'b', label: 'B' }] }] } } } });
  send({ nodes: { choosing: { status: 'completed', values: { wants_audit: false } }, audit: { status: 'skipped' } }, node_summaries: { choosing: { summary: 'Chose.', risks: [CHOICE] } } });
  send({ nodes: { tidy: { status: 'completed' }, closing: { status: 'running' } }, node_summaries: { tidy: { summary: 'Tidied.' } } });
  send({ orchestrator: { driver: { kind: 'terminal' } } });

  const open = recommends(run, null, WAITING, at);
  assert.match(open.options[0].consequence, /finishes the run\. Not recommended: A product choice is still open: /);
  send(pick({ way: 'way-2' }, at.gate));
  assert.equal(recommends(run, 'continue', '1 choice waits for your approval', at).picks.length, 1);
  send(pick(redo('revise-choosing'), at.gate));
  const asked = recommends(run, 'revise-choosing', 'The list screen shows no queue', at);
  assert.equal(asked.options.find(option => option.recommended).suggestions[0].label, `Follow your choice: ${QUESTION}`);
});

test('a choice left open changes no later recommendation, suggestion or option; the last approval only names it', t => {
  const later = risks => {
    const run = atReview(t, { draft: { risks } });
    lands(run, { nodes: { [GATE]: { status: 'completed' } }, node_summaries: { [GATE]: { decisions: [{ option: 'publish-draft' }] } } });
    lands(run, { nodes: { publish: { status: 'completed' } }, node_summaries: { publish: { summary: 'Published.', risks } } });
    const at = { gate: 'final-approval' };
    const { run: _run, ...checkpoint } = brief(run, ['--checkpoint'], at);
    const { question, options } = brief(run, ['--json', '--picker=rich'], at);
    return { checkpoint, question, options };
  };
  const left = later([CHOICE, 'open: thin corpus']);
  const [{ risk, choice }] = left.checkpoint.risks.open.splice(-1);
  assert.equal(choice, NAME);
  left.question = left.question.replace(`1 choice still open, because you went on without choosing:\n- ${risk}\n`, '');
  // The choice was asked in place of the first checkpoint, so its open point was never listed and is listed now.
  const plain = later(['open: thin corpus']);
  const [listed, seen] = ['Open risks:\n- Thin corpus\n', '1 risk you already saw at an earlier checkpoint, under More details.\n'];
  assert.ok(left.question.includes(listed) && plain.question.includes(seen));
  left.question = left.question.replace(listed, seen);
  assert.deepEqual(left, plain);
});

test('a reason written before the open choices were answered is no longer shown: the option stays, and the step is asked to judge it again', t => {
  const STALE = 'the queue is still open, and the rest is ready';
  const advised = { recommends: { option: 'publish-draft', reason: STALE } };
  const asks = 'recommend: review recommended "publish-draft" before these answers, so its reason is no longer shown. '
    + 'Judge it again from the answers and send node_summaries.review.recommends {"option": …, "reason": …}';
  const recommendIn = result => result.stdout.split('\n').filter(line => line.startsWith('recommend: '));

  const run = atReview(t, { draft: { risks: [CHOICE, SECOND] }, review: advised });
  assert.deepEqual(recommendIn(lands(run, pick({ way: 'way-1' }))), [], 'another choice is still open');
  const second = choiceName('Who may remove a book?');
  const last = lands(run, { node_summaries: { [GATE]: { decisions: [{ choice: second, way: 'way-1' }] } } });
  assert.deepEqual(recommendIn(last), [asks]);
  assert.ok(last.stdout.indexOf('recommend: ') < last.stdout.indexOf('then: '), last.stdout);
  const checkpoint = recommends(run, 'publish-draft', 'nothing open blocks going on');
  assert.doesNotMatch(JSON.stringify(checkpoint), /still open/);

  const together = atReview(t, { draft: { risks: [CHOICE, SECOND] }, review: advised });
  const two = lands(together, { node_summaries: { [GATE]: { decisions: [{ choice: NAME, way: 'way-1' }, { choice: second, way: 'way-1' }] } } });
  assert.deepEqual(recommendIn(two), [asks], 'two answers in one write ask it once');

  // Judged again, the new reason is the one shown, and a later write keeps it.
  const FRESH = 'both answers fit the draft as it is';
  lands(run, { node_summaries: { review: { recommends: { option: 'publish-draft', reason: FRESH } } } });
  lands(run, { node_summaries: { draft: { summary: 'Drafted again.' } } });
  recommends(run, 'publish-draft', FRESH);

  // Sent beside the answer it stands.
  const beside = atReview(t, { draft: { risks: [CHOICE] }, review: advised });
  const both = lands(beside, { node_summaries: { ...pick({ way: 'way-1' }).node_summaries, review: { recommends: { option: 'publish-draft', reason: FRESH } } } });
  assert.deepEqual(recommendIn(both), []);
  recommends(beside, 'publish-draft', FRESH);

  // A change, or nothing, was judged with the choice open too: what is recommended stays, never going on in its place.
  for (const [option, named, reason] of [['send-back', '"send-back"', 'it was recommended before your answers'], [null, 'nothing', 'it was last judged before your answers']]) {
    const old = { recommends: { option, reason: STALE } };
    const other = atReview(t, { draft: { risks: [CHOICE] }, review: old });
    assert.deepEqual(recommendIn(lands(other, pick({ way: 'way-1' }))), [asks.replace('"publish-draft"', named)]);
    assert.doesNotMatch(JSON.stringify(recommends(other, option, reason, {}, 'step')), /still open/);
    lands(other, { node_summaries: { review: { recommends: { option, reason: FRESH } } } });
    recommends(other, option, FRESH, {}, 'step');

    const sent = atReview(t, { draft: { risks: [CHOICE] }, review: old });
    assert.deepEqual(recommendIn(lands(sent, { node_summaries: { ...pick({ way: 'way-1' }).node_summaries, review: { recommends: { option, reason: FRESH } } } })), []);
    recommends(sent, option, FRESH, {}, 'step');
  }
});
