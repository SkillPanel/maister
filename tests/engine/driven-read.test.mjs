import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { OPERATOR, freeze, scratch, verb } from '../helpers.mjs';
import { refreshIndex } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-index.mjs';
import { toldQuestions } from './told-question.mjs';
import { askedText, withPointsRead } from '../../plugins/maister/skills/workflow-engine/scripts/lib/driven-read.mjs';
import { gateBrief } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-brief.mjs';
import { parse } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state-read.mjs';
import { writeState } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state.mjs';

// A driver asks a checkpoint by a request and records the answer itself, so no
// write of the engine's sees the question and the answer together. What the
// person read there is told from the text the request keeps.

const RISK = 'Two commands run at the same moment can lose a reservation';
const X = { risk: RISK, tag: 'open', harm: 'fault', left: 'choice' };
const SENTENCE = `I accept the risk that ${RISK[0].toLowerCase()}${RISK.slice(1)}. List it as accepted.`;
const PERSON = { answered_by: OPERATOR, at: '2026-01-05T09:05:00Z', via: 'cockpit', actor: { kind: 'person', id: OPERATOR } };
const DEFINITION = `name: three-gates
version: 1
description: "Three steps, each with a checkpoint."
nodes:
${[1, 2, 3].map(n => `  step-${n}:
    uses: direct:step
    needs: [${n === 1 ? '' : `gate-${n - 1}`}]
  gate-${n}:
    type: gate
    needs: [step-${n}]
    ask: "Step ${n} is done. Go on?"
    options:
      go-on: continue
      again: {effect: revise, reruns: step-${n}}
      halt: stop
`).join('')}`;

/** A run of three checkpoints, answered by a driver, or at the terminal. */
function begun(t, { driven = true, config = null } = {}) {
  const run = scratch(t);
  const definition = path.join(run.root, 'three-gates.yml');
  fs.writeFileSync(definition, DEFINITION);
  fs.writeFileSync(path.join(run.root, 'three-gates.md'), '# Three gates\n\n## step\n\nDo the step.\n');
  if (config !== null) fs.mkdirSync(path.join(run.root, '.maister'), { recursive: true });
  if (config !== null) fs.writeFileSync(path.join(run.root, '.maister/config.yml'), config);
  freeze(run, { definition, ...(driven ? { orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } } : {}) });
  const text = () => fs.readFileSync(run.state, 'utf8');
  const doc = () => parse(text());
  const patch = value => { const result = writeState({ state: run.state, patch: value }); assert.ok(result.ok, JSON.stringify(result.errors)); return result.notes.join('\n'); };
  const brief = node => { const result = gateBrief({ state: run.state, node, form: 'json' }); assert.ok(result.ok, JSON.stringify(result)); return result; };
  const question = node => brief(node).picker.question;
  const points = () => Object.values(doc().points ?? {}).map(entries => entries.map(each => each.is));
  const fileOf = node => path.join(run.dir, 'gates', `${node}.request.yml`);
  return {
    run, text, doc, patch, question, points,
    step: (n, risks, more = {}) => patch({ nodes: { [`step-${n}`]: { status: 'completed' } }, node_summaries: { [`step-${n}`]: { summary: 'Done.', headline: 'Done.', ...(risks === undefined ? {} : { risks }), ...more } } }),
    /** Asks the checkpoint as a driver does, its request kept with the question's text, or what `change` makes of it. */
    ask(node, change = request => request) {
      const { checkpoint } = brief(node);
      const request = change({
        node, kind: 'approval', question: checkpoint.ask, options: checkpoint.options.map(({ id, label, effect }) => ({ id, label, effect })),
        context: { summary: 'Done.', artifacts: [], checkpoint: JSON.parse(JSON.stringify(checkpoint)), asked_text: askedText({ state: run.state, node }) },
      });
      fs.mkdirSync(path.join(run.dir, 'gates'), { recursive: true });
      fs.writeFileSync(fileOf(node), `${JSON.stringify({ version: 1, ...request, asked_at: '2026-01-05T09:00:00Z' })}\n`);
      refreshIndex(run.dir);
      patch({ orchestrator: { gate_pending: { node, request: `gates/${node}.request.yml`, since: '2026-01-05T09:00:00Z' } }, nodes: { [node]: { status: 'suspended' } } });
      return request;
    },
    /** Records the answer as a driver's own verb does: the request first, then the state in one write. */
    answer(node, request, more = {}) {
      const answer = { option: 'go-on', ...PERSON, ...more };
      fs.writeFileSync(fileOf(node), `${JSON.stringify({ version: 1, ...request, asked_at: '2026-01-05T09:00:00Z', answer })}\n`);
      const edited = text().replace(/^ {2}gate_pending: .*$/m, '  gate_pending: null')
        .replace(new RegExp(`^( {4}${node}: \\{kind: gate, status: )suspended`, 'm'), '$1completed')
        .replace(/^node_summaries:\n/m, `node_summaries:\n  ${node}:\n    answer: ${answer.option}\n`);
      const given = { text: edited, node, request, answer };
      const result = withPointsRead(given);
      fs.writeFileSync(run.state, result.text);
      patch({});
      return { ...result, given };
    },
    passes: node => verb(['node-brief', `--state=${run.state}`, `--node=${node}`]).stdout,
  };
}
const inFull = question => question.split('\n').includes(`- ${RISK}`);

test('a point a person read at a driven checkpoint is listed in full once and counted after that', t => {
  for (const driven of [true, false]) {
    const run = begun(t, { driven });
    run.step(1, [X]);
    for (const n of [1, 2, 3]) {
      const node = `gate-${n}`;
      const question = run.question(node);
      assert.equal(inFull(question), n === 1, `${driven}, ${n}: ${question}`);
      if (n > 1) assert.match(question, /1 risk you already saw at an earlier checkpoint/);
      if (driven) {
        const request = run.ask(node);
        assert.ok(inFull(request.context.asked_text), 'whole, also where the terminal question only counts it');
        assert.equal(run.answer(node, request).read.length, n === 1 ? 1 : 0);
      } else run.patch({ nodes: { [node]: { status: 'completed' } }, node_summaries: { [node]: { decisions: [{ option: 'go-on' }] } } });
      if (n < 3) run.step(n + 1);
    }
    assert.deepEqual(run.points(), [['raised', 'seen']]);
  }
});

test('a checkpoint that may pass by itself passes once the person has read the point, and is asked where nobody has', t => {
  const config = 'workflows:\n  three-gates:\n    auto_continue: [gate-2, gate-3]\n';
  for (const unread of [false, true]) {
    const run = begun(t, { config });
    run.step(1, [X]);
    run.answer('gate-1', run.ask('gate-1'), unread ? { unread: true } : {});
    run.step(2, []);
    assert.equal(run.passes('gate-2').includes('decided: gate-2'), !unread);
    assert.deepEqual(run.points(), [unread ? ['raised'] : ['raised', 'seen']]);
  }
});

test('only what the question listed, as it listed it, was read: what changed before the answer is listed again', t => {
  const LATE = 'The backup can be empty';
  for (const [what, write, read] of [
    ['nothing', null, 1],
    ['worse words', [{ ...X, risk: `${RISK} of any member` }], 0],
    ['a graver harm', [{ ...X, harm: 'money' }], 0],
    ['more weight', [{ ...X, holds: 'now', why: 'data' }], 0],
    ['another point', [X, { ...X, risk: LATE }], 1],
  ]) {
    const run = begun(t);
    run.step(1, [X]);
    const [name] = Object.keys(run.doc().points);
    const request = run.ask('gate-1');
    if (write !== null) run.patch({ node_summaries: { 'step-1': { risks: write.map(each => (each.risk === LATE ? each : { ...each, point: name })) } } });
    assert.equal(run.answer('gate-1', request).read.length, read, what);
    run.step(2);
    const lines = run.question('gate-2').split('\n');
    assert.equal(lines.some(line => line.startsWith('- ') && line.includes(RISK)), read === 0, what);
    if (what === 'another point') assert.ok(lines.includes(`- ${LATE}`));
  }
});

test('a point that got worse after it was read is shown again', t => {
  for (const more of [{ harm: 'money' }, { holds: 'now', why: 'data' }]) {
    const run = begun(t);
    run.step(1, [X]);
    run.answer('gate-1', run.ask('gate-1'));
    run.step(2, [{ ...X, ...more }]);
    const request = run.ask('gate-2');
    assert.ok(request.context.asked_text.includes(RISK), JSON.stringify(more));
    assert.equal(run.answer('gate-2', request).read.length, 1);
  }
});

const HOME = os.homedir();
/** What a driver makes of all it keeps and shows: no home folder, and a capital where a risk begins. */
const shown = request => {
  const masked = JSON.parse(JSON.stringify(request).replaceAll(JSON.stringify(HOME).slice(1, -1), '~'));
  for (const risk of masked.context.checkpoint.risks.open) risk.risk = risk.risk[0].toUpperCase() + risk.risk.slice(1);
  return masked;
};
const inHome = (words, more) => ({ ...X, risk: words.replace('~', HOME), ...more });

test('a point with a path in the home folder is read and accepted in the words a driver has of it, and recorded in its own', t => {
  const words = 'the export overwrites ~/notes/plan.md without asking';
  for (const before of [false, true]) {
    const run = begun(t);
    run.step(1, [X, inHome(words)]);
    const request = run.ask('gate-1', shown);
    assert.ok(request.context.asked_text.includes(words), request.context.asked_text);
    if (before) assert.equal(run.patch({ node_summaries: { 'step-1': { decisions: [typed(request.context.asked_text, { answer: `I accept the risk that ${words}` })] } } }), '');
    assert.equal(run.answer('gate-1', request).read.length, before ? 1 : 2);
    const entries = Object.values(run.doc().points)[1];
    assert.deepEqual(entries.map(each => each.is), before ? ['raised', 'answer', 'accepted'] : ['raised', 'seen']);
    assert.equal(entries[0].risk, words.replace('~', HOME));
    run.step(2);
    assert.equal(run.question('gate-2').includes('notes/plan.md'), false);
    assert.deepEqual(run.question('gate-2').match(/(\d) risks? you already saw/)?.[1], before ? '1' : '2');
  }
  // Any other change of the words counts as not read, for the point it touches alone.
  const other = begun(t);
  other.step(1, [X, inHome(words)]);
  const changed = other.ask('gate-1', request => JSON.parse(JSON.stringify(shown(request)).replaceAll('notes/plan.md', '[a file]')));
  assert.equal(other.answer('gate-1', changed).read.length, 1);
});

test('two open points that read the same once the home folder is left out are neither read nor accepted', t => {
  const words = 'the export overwrites ~/notes/plan.md without asking';
  const both = [inHome(words, { point: 'by-path', change: 'ask first' }), { ...X, risk: words, point: 'by-sign', change: 'keep a copy' }];
  const run = begun(t);
  run.step(1, [...both, X]);
  const request = run.ask('gate-1', shown);
  const note = run.patch({ node_summaries: { 'step-1': { decisions: [typed(request.context.asked_text, { answer: `I accept the risk that ${words}` })] } } });
  assert.equal(toldQuestions(note).length, 2, note);
  assert.equal(run.answer('gate-1', request).read.length, 1, 'the third point alone');
  assert.deepEqual(run.points(), [['raised', 'answer'], ['raised', 'answer'], ['raised', 'seen']].map((kinds, at) => (at < 2 ? kinds.slice(0, run.points()[at].length) : kinds)));
});

test('of five points a driven run reads and accepts each, a terminal run only those its question printed', t => {
  const five = ['The total is wrong', 'The backup is empty', 'A guest sees the prices', 'The mail goes out twice', 'The export loses a column'].map((each, at) => ({ risk: each, tag: 'open', change: `change ${at}`, harm: at === 4 ? 'data' : 'fault', left: 'choice' }));
  const sentence = risk => `I accept the risk that ${risk}`;
  const names = run => Object.fromEntries(Object.entries(run.doc().points).map(([, entries]) => [entries[0].risk, entries.map(each => each.is)]));
  const printed = question => five.map(each => each.risk).filter(risk => question.split('\n').includes(`- ${risk}`));
  for (const driven of [true, false]) {
    const run = begun(t, { driven });
    run.step(1, five);
    const question = run.question('gate-1');
    const hidden = five.map(each => each.risk).filter(risk => !printed(question).includes(risk));
    assert.equal(hidden.length, 2, question);
    const whole = askedText({ state: run.run.state, node: 'gate-1' });
    assert.deepEqual(printed(whole), five.map(each => each.risk), 'whole, in the order of the checkpoint');
    assert.doesNotMatch(whole, /more/);
    const request = driven ? run.ask('gate-1', shown) : null;
    // The session of a terminal run records the longer question: the run tells the two apart, not the text.
    const note = run.patch({ node_summaries: { 'step-1': { decisions: [typed(whole, { answer: sentence(hidden[0]) })] } } });
    assert.equal(names(run)[hidden[0]].includes('accepted'), driven, note);
    assert.equal(toldQuestions(note).length, driven ? 0 : 1, note);
    if (driven) assert.equal(run.answer('gate-1', request).read.length, 4);
    else run.patch({ nodes: { 'gate-1': { status: 'completed' } }, node_summaries: { 'gate-1': { decisions: [{ option: 'go-on' }] } } });
    const seen = Object.entries(names(run)).filter(([, kinds]) => kinds.includes('seen')).map(([risk]) => risk);
    assert.deepEqual(seen.sort(), (driven ? five.map(each => each.risk).filter(risk => risk !== hidden[0]) : printed(question)).sort());
    run.step(2);
    assert.equal(printed(run.question('gate-2')).length, driven ? 0 : 2);
  }
  // One of them was not in view: the driver says nobody read the question.
  const unread = begun(t);
  unread.step(1, five);
  assert.deepEqual(unread.answer('gate-1', unread.ask('gate-1', shown), { unread: true }).read, []);
  unread.step(2);
  assert.equal(printed(unread.question('gate-2')).length, 3);
});

test('the same call twice gives the same text, and only the record of the points changes', t => {
  const run = begun(t);
  run.step(1, [X]);
  const { given, text, read } = run.answer('gate-1', run.ask('gate-1'));
  assert.equal(read.length, 1);
  assert.deepEqual(withPointsRead(given), { text, read }, 'a call repeated from the start');
  assert.deepEqual(withPointsRead({ ...given, text }), { text, read: [] }, 'a call on a text that holds it already');
  // The answer already stands in the request.
  assert.deepEqual(withPointsRead({ ...given, request: { ...given.request, answer: given.answer } }), { text, read });
  const [before, after] = [given.text, text].map(each => { const { points, ...rest } = parse(each); return { points, rest }; });
  assert.deepEqual(after.rest, before.rest);
  const added = text.split('\n').filter(line => !given.text.split('\n').includes(line));
  assert.ok(added.every(line => /^ {4}- is: seen$|^ {6}(?:node|attempt): /.test(line)), added.join('\n'));
  assert.ok(given.text.split('\n').every(line => text.split('\n').includes(line)));
});

test('in any doubt the text comes back as it was, and nothing throws', t => {
  const run = begun(t);
  run.step(1, [X]);
  const { given } = run.answer('gate-1', run.ask('gate-1'));
  const { request, answer } = given;
  const context = more => ({ ...request, context: { ...request.context, ...more } });
  for (const [what, more] of Object.entries({
    'no text kept': { request: context({ asked_text: undefined }) }, 'a text of another kind': { request: context({ asked_text: 7 }) },
    'no checkpoint': { request: context({ checkpoint: undefined }) }, 'no risks': { request: context({ checkpoint: { risks: {} } }) },
    'a risk the host left out': { request: context({ checkpoint: { risks: { open: [] } } }) },
    'no context': { request: { ...request, context: null } }, 'no request': { request: null }, 'another gate\'s request': { request: { ...request, node: 'gate-2' } },
    'an earlier attempt\'s request': { request: { ...request, attempt: 2 } }, 'no options': { request: { ...request, options: undefined } },
    'no answer': { answer: null }, 'unread': { answer: { ...answer, unread: true } }, 'an unknown reader': { answer: { ...answer, unread: 'yes' } },
    'a coordinator': { answer: { ...answer, actor: { kind: 'coordinator', id: 'x' } } }, 'nobody named': { answer: { ...answer, actor: undefined } },
    'sent back': { answer: { ...answer, option: 'again' } }, 'no option of it': { answer: { ...answer, option: 'choices' } },
    'not completed': { text: given.text.replace(/(gate-1: \{kind: gate, status: )completed/, '$1suspended') },
    'an unknown gate': { node: 'gate-9', request: { ...request, node: 'gate-9' } }, 'a step': { node: 'step-1', request: { ...request, node: 'step-1' } },
    'the closing checkpoint': { node: 'held-approval', request: { ...request, node: 'held-approval' } },
    'no record': { text: given.text.replace(/^points:\n(?: .*\n)+/m, '') }, 'no state': { text: 'a: [' }, 'empty': { text: '' }, 'no text': { text: undefined },
  })) {
    const call = { ...given, ...more };
    assert.deepEqual(withPointsRead(call), { text: call.text, read: [] }, what);
  }
  assert.equal(askedText({ state: run.run.state, node: 'gate-9' }), null);
  assert.equal(askedText({ state: '/nowhere', node: 'gate-1' }), null);
  for (const nothing of [undefined, null, {}, 7]) {
    assert.equal(askedText(nothing), null);
    assert.deepEqual(withPointsRead(nothing), { text: undefined, read: [] });
  }
});

// --- a sentence typed at a driven checkpoint ----------------------------------

const typed = (question, more = {}) => ({ decision: 'The risk is accepted.', by: 'operator', question_id: 'step-1-typed-risk', question, answer: SENTENCE, actor: PERSON.actor, ...more });

test('a sentence written while the checkpoint still waits closes the point, once, and the answer after it changes nothing', t => {
  for (const kept of [true, false]) {
    const run = begun(t);
    run.step(1, [X]);
    const request = run.ask('gate-1', each => (kept ? each : { ...each, context: { ...each.context, asked_text: undefined } }));
    const note = run.patch({ node_summaries: { 'step-1': { decisions: [typed(request.context.asked_text ?? request.question)] } } });
    assert.equal(toldQuestions(note).length, kept ? 0 : 1, note);
    assert.equal(run.points()[0].filter(each => each === 'accepted').length, kept ? 1 : 0);
    const entries = run.points();
    run.answer('gate-1', request);
    assert.deepEqual(run.points(), entries, 'nothing to read of a closed point, and nothing kept of the other');
    run.step(2);
    assert.equal(run.question('gate-2').includes(`- ${RISK}`), !kept);
  }
});

test('a sentence written after the checkpoint had its answer accepts nothing, and one note says so and prints the question', t => {
  for (const driven of [true, false]) {
    const run = begun(t, { driven });
    run.step(1, [X]);
    const question = run.question('gate-1');
    if (driven) run.answer('gate-1', run.ask('gate-1'));
    else run.patch({ nodes: { 'gate-1': { status: 'completed' } }, node_summaries: { 'gate-1': { decisions: [{ option: 'go-on' }] } } });
    const say = more => run.patch({ node_summaries: { 'step-1': { decisions: [typed(question, more)] } } });
    for (const answer of ['Continue', 'Members accept a reservation by email', 'I accept the new colours']) assert.equal(say({ answer, question_id: 'step-1-other' }), '', answer);
    const note = say({});
    assert.match(note, /^what the person typed under step-1-typed-risk on step-1 was recorded after the checkpoint had its answer, so it accepts nothing and "Two commands .*" stays open\. To close it, ask the person /);
    assert.equal(run.points()[0].includes('accepted'), false);
    assert.equal(say({}), '');
    assert.equal(say({ question_id: 'step-1-typed-again' }), '', 'the same sentence');
    const [{ question: asked, id }] = toldQuestions(note);
    say({ question: asked, question_id: id, answer: 'Accept the risk and list it', chosen: ['accept-risk'] });
    assert.equal(run.points()[0].at(-1), 'accepted');
  }
});

/** A run past its first checkpoint, in the terminal or with a driver, and the text of that checkpoint. */
function past(t, driven, risks = [X]) {
  const run = begun(t, { driven });
  run.step(1, risks);
  const question = run.question('gate-1');
  if (driven) run.answer('gate-1', run.ask('gate-1'));
  else run.patch({ nodes: { 'gate-1': { status: 'completed' } }, node_summaries: { 'gate-1': { decisions: [{ option: 'go-on' }] } } });
  return { run, question };
}

test('the checkpoint\'s text recorded under the id of a finding is read as the checkpoint\'s, and a sentence in doubt is asked about', t => {
  const Y = { ...X, risk: 'The backup can be empty', change: 'check it' };
  for (const driven of [true, false]) for (const risks of [[X], [X, Y]]) {
    const run = begun(t, { driven });
    run.step(1, risks);
    const question = driven ? run.ask('gate-1').context.asked_text : run.question('gate-1');
    const say = more => run.patch({ node_summaries: { 'step-1': { decisions: [typed(question, { question_id: 'step-1-findings-x', ...more })] } } });
    assert.equal(toldQuestions(say({ question_id: 'step-1-findings-y', answer: `${SENTENCE} Add a lock` })).length, 1);
    assert.equal(run.points()[0].includes('accepted'), false);
    assert.equal(toldQuestions(say({})).length, 0);
    assert.deepEqual(run.points().map(kinds => kinds.includes('accepted')), risks.map(each => each === X));
    // A finding's own question that shows no point brings up none.
    assert.equal(say({ question_id: 'step-1-findings-z', question: 'Which reservation colours?', answer: 'I accept the reservation colours' }), '');
  }
});

test('a late sentence recorded on the next step while it runs gets the note too, once', t => {
  for (const driven of [true, false]) {
    const { run, question } = past(t, driven);
    run.patch({ nodes: { 'step-2': { status: 'running' } } });
    const say = more => run.patch({ node_summaries: { 'step-2': { decisions: [typed(question, { question_id: 'step-2-typed-risk', ...more })] } } });
    const note = say({});
    assert.match(note, /^what the person typed under step-2-typed-risk on step-2 was recorded after the checkpoint had its answer, so it accepts nothing/);
    assert.equal(toldQuestions(note).length, 1);
    assert.equal(run.points()[0].includes('accepted'), false);
    assert.equal(say({}), '');
  }
});

test('an ordinary answer after the checkpoint gets no late note', t => {
  for (const step of ['step-1', 'step-2']) {
    const { run, question } = past(t, true);
    if (step === 'step-2') run.patch({ nodes: { 'step-2': { status: 'running' } } });
    const say = more => run.patch({ node_summaries: { [step]: { decisions: [typed('How do reservations arrive?', { question_id: `${step}-mail`, answer: 'Accept reservations by mail', ...more })] } } });
    assert.equal(say({}), '');
    assert.equal(say({ question_id: `${step}-mail-2`, as_recommended: true }), '');
    assert.equal(say({ question_id: `${step}-mail-3`, question, answer: 'Accept reservations by post', as_recommended: true }), '');
  }
});

/** Numbers from 0 to 1 that are the same in every run. */
function seeded(seed) {
  let at = seed;
  return () => { at = (at * 1664525 + 1013904223) % 4294967296; return at / 4294967296; };
}

// The rule in its own words: a point is listed whole until a person has read
// it, and again from the write that makes it worse until a person has read that. An answer reads what its question held.
test('random runs of three driven checkpoints: each point is listed whole until it was read as it is now, and counted after that', t => {
  const next = seeded(Number(process.env.POINT_SEED ?? 48));
  const pick = list => list[Math.floor(next() * list.length)];
  for (let count = 0; count < Number(process.env.POINT_ROWS ?? 20); count += 1) {
    const run = begun(t);
    const points = ['two commands can lose ~/notes/list.md', 'A guest sees the prices'].map(words => ({ words, now: { ...X, risk: words.replace('~', HOME) }, unread: true, versions: 0 }));
    const log = [];
    /** Sends each point as it is or changed, and gives those that changed. */
    const say = (step, words) => {
      points.forEach((point, at) => {
        const word = words[at];
        if (word === 'words') { point.now = { ...point.now, risk: `${point.words.replace('~', HOME)}, version ${point.versions += 1}` }; }
        else if (word === 'harm' && point.now.harm === 'fault') point.now = { ...point.now, harm: 'money' };
        else if (word === 'weight' && point.now.holds === undefined) point.now = { ...point.now, holds: 'now', why: 'data' };
        else return;
        // One read before is still counted in other words, and said to be in other words.
        point.unread ||= word !== 'words';
      });
      log.push(words.join(', '));
      const names = Object.keys(run.doc().points ?? {});
      const risks = points.map((point, at) => ({ ...point.now, ...(names[at] === undefined ? {} : { point: names[at] }) })).filter((_risk, at) => words[at] !== 'silent');
      if (run.doc().workflow.nodes[`step-${step}`].status === 'completed') run.patch({ node_summaries: { [`step-${step}`]: { risks } } });
      else run.step(step, risks);
    };
    const WORDS = ['same', 'silent', 'words', 'harm', 'weight'];
    for (const n of [1, 2, 3]) {
      say(n, points.map(() => (n === 1 ? 'same' : pick(WORDS))));
      const question = run.question(`gate-${n}`);
      const whole = point => question.split('\n').some(line => line.startsWith('- ') && line.endsWith(point.now.risk.slice(1)));
      for (const point of points) assert.equal(whole(point), point.unread, `${log.join(' | ')}: "${point.now.risk}" is ${point.unread ? 'only counted' : 'listed again'} at checkpoint ${n}`);
      const request = run.ask(`gate-${n}`, shown);
      const held = points.map(() => true);
      if (next() < 0.4) {
        const words = points.map(() => pick(['same', 'words', 'harm', 'weight']));
        const was = points.map(point => point.now);
        say(n, words);
        points.forEach((point, at) => { held[at] = was[at] === point.now; });
      }
      const unread = next() < 0.3;
      log.push(unread ? 'nobody read it' : 'answered');
      run.answer(`gate-${n}`, request, unread ? { unread: true } : {});
      if (!unread) points.forEach((point, at) => { if (held[at]) point.unread = false; });
    }
  }
});
