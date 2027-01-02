import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, OPERATOR, ROOT, freeze, readDashboard, readState, scratch, verb, write } from '../helpers.mjs';
import { openLines } from '../../plugins/maister/skills/workflow-engine/scripts/lib/closing-lines.mjs';
import { gateBrief } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-brief.mjs';
import { gateRevise } from '../../plugins/maister/skills/workflow-engine/scripts/lib/revise.mjs';
import { openInSubrun } from '../../plugins/maister/skills/workflow-engine/scripts/lib/left-points.mjs';
import { parse } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state-read.mjs';
import { writeState } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state.mjs';
import { ACCEPTING, HARM_WORDS, model, play, rows } from './point-model.mjs';
import { steppedClock } from './stepped-clock.mjs';
import { toldQuestion, toldQuestions } from './told-question.mjs';

// A point marked with a harm is in the question, on the dashboard, in the
// closing lines and handed to a parent run for as long as it is open, and in
// none of them as open once a proof or a person closed it: the real writer and
// the real displays, measured against the rule (`point-model.mjs`).

const RISK = 'Deleting a customer drops their invoices';
const ELSE = 'The export takes ten minutes';
const STEPS = ['draft', 'review'];
const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const good = result => { assert.ok(result.ok, JSON.stringify(result.errors ?? result)); return result; };
const accepting = (id, asked = RISK, more = {}) => ({ decision: 'Leave it', by: 'operator', question_id: id, question: `${asked} — how should it be settled?`, answer: 'Accept the risk and list it', chosen: ['accept-risk'], ...more });

/** A run of two steps and its checkpoint, written in this process. */
function begun(t) {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  const doc = () => parse(fs.readFileSync(run.state, 'utf8'));
  const patch = value => good(writeState({ state: run.state, patch: value }));
  return {
    run, doc, patch,
    /** `step` finishes with `more` on its summary, or, finished already, writes it again. */
    says(step, more = {}) {
      const nodes = doc().workflow.nodes;
      const summary = { node_summaries: { [step]: { summary: 'Done.', headline: 'Done.', ...more } } };
      if (nodes[step].status === 'completed') return patch(summary);
      if (step === 'review') patch({ nodes: { figures: { status: 'skipped' }, ...(nodes['side-note'].status === 'completed' ? {} : { 'side-note': { status: 'completed' } }) } });
      return patch({ nodes: { [step]: { status: 'completed', ...(step === 'draft' ? { values: { needs_figures: false } } : {}) } }, ...summary });
    },
    sendBack: () => good(gateRevise({ state: run.state, node: 'review-approval', option: 'send-back', input: { note: 'Again' } })),
    points: () => doc().points ?? {},
    name: () => Object.keys(doc().points ?? {})[0],
    brief: (form = 'json') => good(gateBrief({ state: run.state, node: 'review-approval', form })),
  };
}

/** Which displays show an open point: the checkpoint, the question's words, the dashboard, the close and the parent of a sub-run. */
function shownOpen({ run, doc, brief }) {
  const { checkpoint, picker } = brief();
  // What a person accepted is named there as that, which is no open point.
  const question = picker.question.replace(/^You accepted .*$/m, '');
  const phases = readDashboard(run).phases;
  return {
    // The risk of the answer about something else is no word of the point.
    checkpoint: checkpoint.risks.open.some(({ risk }) => risk !== ELSE),
    question: (/^Open risks/m.test(question) && question.includes(RISK)) || /^\d+ risks? you already saw/m.test(question),
    dashboard: phases.some(phase => (phase.risks ?? []).some(risk => risk.risk !== ELSE && ['open', 'later', 'stop'].includes(risk.tag))),
    close: openLines(doc()).length > 0,
    parent: openInSubrun(doc(), [], 'child').length > 0,
  };
}

/** What `word` of the model is in a step's summary, on the run as it stands. */
function said(play, word, step, given) {
  const name = play.name();
  const now = name === undefined ? RISK : play.points()[name].findLast(each => each.risk).risk;
  const point = name === undefined ? {} : { point: name };
  const mark = { harm: 'fault', ...point };
  given.count += 1;
  const list = { x: 'c', y: 'r', f: 'a', q: 'p', m: 'p' }[word] ?? word;
  // Asked in all there is to read, as the session is told to, or about something else under the point's name.
  const asked = word === 'f' && name !== undefined ? toldQuestion(name, play.points()[name]) : word === 'm' ? ELSE : now;
  const other = { p: 'Fix it', q: `Fix it in way ${given.count}` }[word];
  if (ACCEPTING.includes(word) || word === 'm' || other !== undefined) given[step] = accepting(`${step}-findings-${given.count}${word === 'm' && name !== undefined ? `-findings-${name}` : ''}`, asked, other === undefined ? {} : { decision: other, answer: other, chosen: ['fix'] });
  if (other !== undefined) given[`${step} otherwise`] = given[step];
  const last = given[`${step} otherwise`];
  const sent = {
    '-': null, p: {},
    e: { risks: [] },
    r: { risks: [{ risk: RISK, tag: 'open', change: 'the change', ...mark }] },
    n: { risks: [{ risk: `${RISK} and orders ${given.count}`, tag: 'open', ...mark }] },
    c: { risks: [{ risk: RISK, tag: 'open', change: `change ${given.count}`, ...mark }] },
    h: { risks: [{ risk: RISK, tag: 'open', ...mark, harm: 'data' }] },
    v: { risks: [{ risk: `${RISK} no more, version ${given.count}`, tag: 'resolved', proof: 'the test passes', ...point }] },
    s: { risks: [{ risk: RISK, tag: 'resolved', proof: 'the test passes', ...point }] },
    u: { risks: [{ risk: now, tag: 'resolved', ...point }] },
    t: { risks: [{ risk: now, tag: 'tradeoff', ...mark }] },
    k: last === undefined ? null : { risks: [{ risk: now, tag: 'resolved', answered: { step, question_id: last.question_id, answer: last.answer }, ...point }] },
    ...(['a', 'o', 'w', 'z'].includes(list) ? { [list]: { risks: [{ risk: word === 'w' && name !== undefined ? `${RISK} and refunds ${given.count}` : RISK, tag: 'tradeoff', ...(word === 'z' ? { change: `taken ${given.count}` } : {}), accepted: given[step].question_id, ...mark }], decisions: [given[step]] } } : {}),
  }[list];
  // A step's earlier answers stay in its list.
  const held = (play.doc().node_summaries?.[step]?.decisions ?? []).filter(each => each.question_id !== given[step]?.question_id);
  return ACCEPTING.includes(word) || ['m', 'p', 'q'].includes(word) ? { ...sent, decisions: [...held, given[step]] } : sent;
}

/**
 * Plays every `every`th row from the `from`th with real writes and looks at
 * every display; `POINT_ROWS=all` plays all. `apart` is the time between two
 * words, in milliseconds: with none, all answers bear one time.
 */
function search(t, sent, from, every, apart) {
  const wait = steppedClock(t);
  const run = begun(t);
  const start = fs.readFileSync(run.run.state, 'utf8');
  let index = 0;
  for (const row of rows(2, 2, HARM_WORDS)) {
    index += 1;
    if (process.env.POINT_ROWS !== 'all' && index % every !== from) continue;
    fs.writeFileSync(run.run.state, start);
    const given = { count: 0 };
    row.forEach((word, at) => {
      wait(apart);
      if (sent && at === 2) run.sendBack();
      const summary = said(run, word, STEPS[at % 2], given);
      if (summary !== null || run.doc().workflow.nodes[STEPS[at % 2]].status !== 'completed') run.says(STEPS[at % 2], summary ?? {});
    });
    const rule = model({ spaced: apart > 0 });
    const state = play(rule, row, 2, sent);
    // A point nobody marked is in the question and on the dashboard alone, there as each step left it.
    const plain = rule.plain();
    const wanted = state === 'none' ? { checkpoint: plain.open, question: plain.open, dashboard: plain.listed } : {};
    for (const [display, open] of Object.entries(shownOpen(run))) {
      assert.equal(open, wanted[display] ?? state === 'open', `${row.join('')}, ${sent ? 'sent back' : 'written again'}, ${apart} ms apart: the point is ${state}, and the ${display} ${open ? 'shows it as open' : 'does not list it'}`);
    }
  }
}

for (const [apart, times] of [[0, 'all in one moment'], [1000, 'a second apart']]) {
  test(`every display shows a harmful point for as long as it is open, over rows sent back, ${times}`, t => search(t, true, 3, 331, apart));
  test(`every display shows a harmful point for as long as it is open, over rows written again, ${times}`, t => search(t, false, 41, 331, apart));
}

// ---------------------------------------------------------------------------
// named rows, over two checkpoints
// ---------------------------------------------------------------------------

const TWO_GATES = `name: two-gates
version: 1
description: "Writes a page and publishes it, each approved."
nodes:
  draft: {uses: "direct:draft", needs: []}
  draft-approval:
    type: gate
    needs: [draft]
    ask: "Approve the draft?"
    options: {approve: continue, redo: {effect: revise, reruns: draft}, stop: stop}
  publish: {uses: "direct:publish", needs: [draft-approval]}
  final-approval:
    type: gate
    needs: [publish]
    ask: "Close the run?"
    options: {close: continue, stop: stop}
display:
  titles: {draft: Draft, publish: Publish}
  option_labels:
    draft-approval: {approve: Publish it, redo: Write it again, stop: Stop}
    final-approval: {close: Close, stop: Stop}
`;
const POINT = { risk: RISK, tag: 'open', change: 'keep the invoices', harm: 'data' };
const OTHER = { risk: 'A guest can read every order', tag: 'open', harm: 'access' };

function ok2(result) {
  assert.equal(result.code, 0, result.stderr);
  return result.stdout + result.stderr;
}

/** A run of two steps, each before a checkpoint, its first step closed with `risks`. */
function published(t, risks, { config, summary = {}, ...options } = {}) {
  const run = scratch(t, { type: 'two-gates' });
  const definition = path.join(path.dirname(run.dir), 'two-gates.yml');
  fs.writeFileSync(definition, TWO_GATES);
  fs.writeFileSync(definition.replace('.yml', '.md'), '## draft\n\nWrite it.\n\n## publish\n\nPublish it.\n');
  if (config !== undefined) {
    fs.mkdirSync(path.join(run.root, '.maister'), { recursive: true });
    fs.writeFileSync(path.join(run.root, '.maister', 'config.yml'), config);
  }
  freeze(run, { definition, ...options });
  const step = (id, sent, more = {}) => ok2(write(run, { nodes: { [id]: { status: 'completed' } }, node_summaries: { [id]: { summary: 'Done.', headline: 'Done.', ...(sent === undefined ? {} : { risks: sent }), ...more } } }));
  const each = {
    run, step,
    said: step('draft', risks, summary),
    approve: (more = {}) => ok2(write(run, { nodes: { 'draft-approval': { status: 'completed' } }, node_summaries: { 'draft-approval': { decisions: [{ option: 'approve', ...more }] } } })),
    question: (gate = 'final-approval') => JSON.parse(ok2(verb(['gate-brief', `--state=${run.state}`, `--node=${gate}`, '--json']))).question,
    checkpoint: gate => JSON.parse(ok2(verb(['gate-brief', `--state=${run.state}`, `--node=${gate}`, '--checkpoint']))),
    points: () => Object.values(readState(run).points ?? {}).map(entries => entries.map(entry => entry.is)),
    names: () => Object.keys(readState(run).points ?? {}),
  };
  return each;
}
const answer = (id, question, more = {}) => ({ decisions: [{ decision: 'Leave it', by: 'operator', question_id: id, question, answer: 'Accept the risk and list it', chosen: ['accept-risk'], ...more }] });

test('a point gone past is counted at the later checkpoint, and said to be in other words where it is', t => {
  const same = published(t, [POINT]);
  assert.ok(same.question('draft-approval').includes(`- ${RISK}`));
  same.approve();
  same.step('publish', []);
  assert.ok(same.question().includes('1 risk you already saw at an earlier checkpoint, under More details.'), same.question());
  assert.equal(same.question().includes(RISK), false);

  const other = published(t, [POINT, OTHER]);
  other.approve();
  other.step('publish', [{ ...POINT, risk: 'Removing a customer loses every bill', point: other.names()[0] }]);
  assert.ok(other.question().includes('2 risks you already saw at an earlier checkpoint, 1 of them now in other words, under More details.'), other.question());
});

test('a graver harm or another change after the checkpoint is listed in full again', t => {
  for (const sent of [{ ...POINT, harm: 'money' }, { ...POINT, change: 'ask before deleting' }]) {
    const run = published(t, [{ ...POINT, harm: 'fault' }]);
    run.approve();
    run.step('publish', [{ ...sent, point: run.names()[0] }]);
    assert.ok(run.question().includes(`- ${RISK}`), run.question());
  }
});

test('after a send-back the checkpoint says which acceptance no longer counts, also where the step says nothing of the risk', t => {
  for (const [name, again] of [['silent', {}], ['an empty list', { risks: [] }], ['sent again', { risks: [{ risk: RISK, tag: 'open', harm: 'data' }] }]]) for (const step of STEPS) {
    const run = begun(t);
    run.says('draft', { risks: [{ risk: RISK, tag: 'open', harm: 'data' }] });
    if (step === 'draft') run.says('draft', { decisions: [accepting('draft-findings-1')] });
    run.says('review', step === 'review' ? { decisions: [accepting('review-findings-1')] } : {});
    run.sendBack();
    run.says('draft', step === 'draft' ? again : {});
    const { notes } = run.says('review', step === 'review' ? again : {});
    const { picker } = run.brief();
    const line = `Before the step was sent back you accepted: ${RISK}. That answer no longer counts: it is open again and needs your answer.`;
    assert.ok(picker.question.includes(line), `${step}, ${name}: ${picker.question}`);
    assert.equal(picker.question.includes('You made'), false, `${step}, ${name}`);
    if (step === 'review') assert.ok(notes.some(note => note.includes(line)), name);
  }
});

test('the question the session is told to ask, asked at any later step, closes the point', t => {
  const run = published(t, [POINT]);
  run.approve();
  const told = run.step('publish', [{ risk: RISK, tag: 'resolved' }]);
  const [, question, id] = told.match(/ask the person "([^"]+)" under the id ([^\s,]+), with accept-risk among its options/) ?? assert.fail(told);
  const closed = run.step('publish', undefined, answer(id, question));
  assert.equal(closed.includes('stay open'), false, closed);
  assert.deepEqual(run.points().map(kinds => kinds.at(-1)), ['accepted']);
  assert.equal(run.question().includes('already saw'), false);
  assert.deepEqual(openLines(readState(run.run)), []);
});

test('one question that names several points answers each; one that names none closes none, and the session is told', t => {
  const both = published(t, [POINT, OTHER]);
  both.approve();
  both.step('publish', undefined, answer('publish-findings-1', `${RISK}; ${OTHER.risk}`));
  assert.deepEqual(both.points().map(kinds => kinds.at(-1)), ['accepted', 'accepted']);

  const none = published(t, [POINT]);
  none.approve();
  const told = none.step('publish', undefined, answer('publish-findings-1', 'Is that fine?'));
  assert.ok(told.includes(`the answer under publish-findings-1 on publish accepts a risk and its question names no point, so these stay open: "${RISK}". To close one, ask the person "${RISK} — how should it be settled?" under the id ${toldQuestions(told)[0].id}, with accept-risk among its options`), told);
  assert.equal(openLines(readState(none.run)).length, 1);
});

test('an approval nobody read counts as an approval, reads no point and accepts none', t => {
  const run = published(t, [POINT]);
  run.approve({ by: 'operator', answered_by: OPERATOR, actor: { kind: 'person', id: OPERATOR }, unread: true });
  const state = readState(run.run);
  assert.equal(state.workflow.nodes['draft-approval'].status, 'completed');
  assert.equal(state.node_summaries['draft-approval'].decisions[0].unread, true);
  assert.deepEqual(run.points(), [['raised']]);
  run.step('publish', []);
  assert.ok(run.question().includes(`- ${RISK}`), run.question());
  run.step('publish', undefined, answer('publish-findings-1', `${RISK} — how should it be settled?`, { unread: true }));
  assert.equal(run.points()[0].includes('accepted') || run.points()[0].includes('answer'), false);
  // The same approval, read.
  const read = published(t, [POINT]);
  read.approve();
  assert.deepEqual(read.points(), [['raised', 'seen']]);
});

test('a checkpoint that would pass by itself is asked for a harmful point nobody has read, and says so', t => {
  const config = 'workflows:\n  two-gates:\n    auto_continue: [final-approval]\n';
  const line = 'This checkpoint would pass by itself. It is asked because an open risk of an earlier step was not shown to you yet.';
  const unread = published(t, [POINT], { config });
  unread.approve({ by: 'operator', answered_by: OPERATOR, actor: { kind: 'person', id: OPERATOR }, unread: true });
  unread.step('publish', []);
  const asked = ok2(verb(['node-brief', `--state=${unread.run.state}`, '--node=final-approval']));
  assert.ok(asked.includes('but an open risk of an earlier step was not shown to you yet; the gate is asked as usual.'), asked);
  assert.ok(unread.question().includes(line), unread.question());
  assert.equal(readState(unread.run).workflow.nodes['final-approval'].status, 'pending');

  const read = published(t, [POINT], { config });
  read.approve();
  read.step('publish', []);
  const passed = ok2(verb(['node-brief', `--state=${read.run.state}`, '--node=final-approval']));
  assert.ok(passed.includes('decided: final-approval'), passed);
});

test('an acceptance recorded by mistake and replaced by the person\'s real answer opens the point again, with the reason', t => {
  const asked = `${RISK} — how should it be settled?`;
  const run = published(t, [POINT], { summary: answer('draft-findings-1', asked) });
  assert.deepEqual(run.points().map(kinds => kinds.at(-1)), ['accepted']);
  run.step('draft', undefined, answer('draft-findings-1', asked, { answer: 'Fix it first', decision: 'Fix it first', chosen: ['fix'] }));
  const last = Object.values(readState(run.run).points)[0].findLast(entry => entry.is !== 'answer');
  assert.equal(last.because, 'the answer that closed it was replaced');
  assert.ok(run.question('draft-approval').includes(`- ${RISK}`));
});

const label = index => ({ risk: `Label ${index} is a bit long`, tag: 'open', harm: 'none' });

test('among points that hold up the same the harmful ones come first, and the count says how many it hides', t => {
  const more = ['The total is wrong', 'The backup is empty', 'A guest sees the prices'].map(risk => ({ risk, tag: 'open', harm: 'fault' }));
  const open = question => question.split('\n').slice(question.split('\n').findIndex(line => line.startsWith('Open risks'))).filter(line => /^(Open risks|- )/.test(line)).slice(0, 4);
  for (const [risks, heading, first] of [
    [[label(1), label(2), label(3), POINT, OTHER], 'Open risks (+2 more under More details):', [RISK, OTHER.risk, label(1).risk]],
    [[label(1), POINT, OTHER, ...more], 'Open risks (+3 more, 2 could harm somebody, under More details):', [RISK, OTHER.risk, more[0].risk]],
    [[POINT, OTHER, ...more], 'Open risks (+2 more, both could harm somebody, under More details):', [RISK, OTHER.risk, more[0].risk]],
    [[POINT, OTHER, ...more.slice(1)], 'Open risks (+1 more, which could harm somebody, under More details):', [RISK, OTHER.risk, more[1].risk]],
    [[POINT, OTHER, ...more, { ...POINT, risk: 'The prices are shown twice', harm: 'money' }], 'Open risks (+3 more, all could harm somebody, under More details):', [RISK, OTHER.risk, more[0].risk]],
    [[POINT, { ...label(1), holds: 'now', why: 'data' }], 'Open risks:', [`Settle first: ${label(1).risk}`, RISK]],
  ]) assert.deepEqual(open(published(t, risks).question('draft-approval')), [heading, ...first.map(risk => `- ${risk}`)]);

  // And at the last checkpoint, an unread one of an earlier step before the harmless ones of the last.
  const last = published(t, [POINT]);
  last.approve({ by: 'operator', answered_by: OPERATOR, actor: { kind: 'person', id: OPERATOR }, unread: true });
  last.step('publish', [label(4), label(5), label(6)]);
  assert.equal(open(last.question())[1], `- ${RISK}`);
});

test('a step that only left a point open is no step the checkpoint closes, and has no empty heading under More details', t => {
  const run = published(t, [POINT]);
  run.approve();
  run.step('publish', []);
  assert.deepEqual(run.checkpoint('final-approval').closed.map(each => each.node), ['publish']);
  const details = ok2(verb(['gate-brief', `--state=${run.run.state}`, '--node=final-approval', '--ask', '--details']));
  assert.ok(details.includes(RISK), details);
  assert.equal(details.includes('**Draft**'), false, details);
});

test('a note names a point the person went past by its words, never by its internal name', t => {
  const run = published(t, [POINT]);
  run.approve();
  const told = run.step('publish', [{ risk: 'The logo is blurred', tag: 'tradeoff', accepted: 'publish-findings-1', point: 'point-the-logo' }], answer('publish-findings-1', 'Is that fine?'));
  assert.deepEqual(run.points(), [['raised', 'seen']]);
  assert.ok(told.includes(`its question names no point, so these stay open: "${RISK}". To close one`), told);
});

test('a stop an earlier step gave is an open risk at a later checkpoint, and advises no stop there', t => {
  const run = published(t, [{ ...POINT, tag: 'stop' }]);
  run.approve();
  run.step('publish', []);
  const checkpoint = run.checkpoint('final-approval');
  assert.deepEqual([checkpoint.risks.stop.length, checkpoint.risks.open.length, checkpoint.recommended.option], [0, 1, 'close']);
});

test('two points in the same words are both listed, each with its change', t => {
  const run = published(t, [POINT, { ...POINT, change: 'keep the receipts' }]);
  assert.equal(run.names().length, 2);
  const checkpoint = run.checkpoint('draft-approval');
  assert.deepEqual(checkpoint.risks.open.map(risk => risk.change).sort(), ['keep the invoices', 'keep the receipts']);
});

test('a harm filed as a follow-up or a trade-off nobody accepted is open, and is not said to be left', t => {
  for (const tag of ['followup', 'tradeoff']) {
    const run = published(t, [{ ...POINT, tag }]);
    assert.ok(run.question('draft-approval').includes(`- ${RISK}`), tag);
    assert.equal(openLines(readState(run.run)).length, 1, tag);
  }
});

test('a run an older version began: its marked point gets a record before a step leaves it out', t => {
  const run = published(t, [POINT]);
  const text = fs.readFileSync(run.run.state, 'utf8');
  const start = text.indexOf('\npoints:');
  const rest = text.slice(start + 1).search(/\n(?=[a-z])/);
  fs.writeFileSync(run.run.state, text.slice(0, start + 1) + (rest === -1 ? '' : text.slice(start + 1).slice(rest + 1)));
  assert.equal(readState(run.run).points, undefined);
  assert.ok(run.question('draft-approval').includes(`- ${RISK}`));
  run.step('draft', []);
  assert.deepEqual(run.points(), [['raised']]);
  assert.ok(run.question('draft-approval').includes(`- ${RISK}`));
});

test('nobody but the engine writes the record', t => {
  const run = published(t, [POINT]);
  const before = fs.readFileSync(run.run.state, 'utf8');
  assert.throws(() => write(run.run, { points: {} }), /state-patch-unknown-key: the patch key "points"/);
  assert.equal(fs.readFileSync(run.run.state, 'utf8'), before);
});

// --- what may close a point, over a send-back -------------------------------

/** Every display lists an open point, or none does. */
function everywhere(run, open, what) {
  for (const [display, shown] of Object.entries(shownOpen(run))) assert.equal(shown, open, `${what}: ${display}`);
}
const COUNT = { risk: RISK, tag: 'open', harm: 'data', change: 'the change' };
const claims = (id, words) => ({ risk: RISK, tag: 'resolved', answered: { step: 'review', question_id: id, answer: words } });
const ways = (id, words, chosen) => ({ decision: words, by: 'operator', question_id: id, question: `${RISK} — how should it be settled?`, answer: words, chosen: [chosen] });

test('a proof from before a send-back hides no point raised again after it', t => {
  for (const last of [{ risks: [{ risk: RISK, tag: 'resolved' }] }, { risks: [{ risk: RISK, tag: 'tradeoff' }] }, {}]) {
    const run = begun(t);
    run.says('draft', { risks: [COUNT] });
    run.says('review', { risks: [{ risk: RISK, tag: 'resolved', proof: 'the test passes' }] });
    everywhere(run, false, 'settled');
    run.sendBack();
    run.says('draft', { risks: [COUNT] });
    run.says('review', last);
    everywhere(run, true, JSON.stringify(last));
  }
});

test('an answer the person changed after a send-back settles nothing any more', t => {
  for (const id of ['q-count', 'q-count-2']) {
    const run = begun(t);
    run.says('draft', { risks: [COUNT] });
    const first = ways('q-count', 'Leave them out', 'leave-out');
    run.says('review', { decisions: [first], risks: [claims('q-count', 'Leave them out')] });
    everywhere(run, false, 'answered');
    run.sendBack();
    run.says('draft', {});
    run.says('review', { decisions: [first, ways(id, 'Export them', 'export')], risks: [claims('q-count', 'Leave them out')] });
    everywhere(run, true, id);
  }
});

test('an acceptance recorded in the words of a recommended option counts', t => {
  const { chosen: _chosen, ...words } = accepting('review-findings-1', RISK, { answer: 'Accept the risk and list it (Recommended)', decision: 'Accept the risk and list it (Recommended)' });
  for (const more of [{}, { risks: [{ risk: RISK, tag: 'tradeoff', accepted: 'review-findings-1' }] }]) {
    const run = begun(t);
    run.says('draft', { risks: [COUNT] });
    run.says('review', { decisions: [words], ...more });
    everywhere(run, false, JSON.stringify(more));
  }
  const own = begun(t);
  own.says('draft', { risks: [COUNT] });
  own.says('review', { decisions: [{ ...words, answer: 'Accept the risk (recommended by nobody)', decision: 'x' }] });
  everywhere(own, true, 'other words');
});

test('a choice needs a proof beside the reason it was none', t => {
  for (const harm of ['none', 'access']) {
    const choice = { risk: RISK, tag: 'open', left: 'choice', harm };
    const run = begun(t);
    run.says('draft', { risks: [choice] });
    run.says('review', { risks: [{ risk: RISK, tag: 'resolved', no_choice: 'the plan decided it' }] });
    everywhere(run, true, harm);
    run.says('review', { risks: [{ risk: RISK, tag: 'resolved', no_choice: 'the plan decided it', proof: 'plan.md says so' }] });
    everywhere(run, false, harm);
  }
});

test('a check that finds no harm takes none off what the step said', t => {
  const run = begun(t);
  run.says('draft', {});
  run.patch({ nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' }, review: { status: 'running' } } });
  run.patch({ verification_context: { node: 'review', cycle: 1, issues_found: [{ id: 1, severity: 'warning', source: 'code_risk', description: RISK, fixable: true, risky: false, fixed: false }] } });
  fs.mkdirSync(path.join(run.run.dir, 'verification'), { recursive: true });
  fs.writeFileSync(path.join(run.run.dir, 'verification/runner-result.json'), JSON.stringify({ result: 'verdict', node: 'review', attempt: 1, cycle: 1, open_points: [{ finding: 1, holds: 'next', why: 'data', harm: 'none' }] }));
  run.says('review', { risks: [{ risk: RISK, tag: 'open', harm: 'access', point: 'finding-1' }] });
  assert.equal(run.brief('checkpoint').checkpoint.risks.open[0].harm, 'access');
  run.says('review', { risks: [{ risk: RISK, tag: 'resolved', point: 'finding-1' }] });
  everywhere(run, true, 'sent as settled without a proof');
});

test('a point stays when its step is skipped the next time', t => {
  const run = begun(t);
  run.patch({ nodes: { draft: { status: 'completed', values: { needs_figures: true } } }, node_summaries: { draft: { summary: 'Done.' } } });
  run.patch({ nodes: { figures: { status: 'completed' } }, node_summaries: { figures: { summary: 'Done.', risks: [COUNT] } } });
  run.patch({ nodes: { 'side-note': { status: 'completed' } } });
  run.patch({ nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Done.' } } });
  everywhere(run, true, 'before');
  run.sendBack();
  run.says('draft', {});
  run.says('review', {});
  assert.equal(run.doc().workflow.nodes.figures.status, 'skipped');
  everywhere(run, true, 'skipped');
});

test('an acceptance from before a send-back settles nothing when it is sent as an answer', t => {
  const run = begun(t);
  const old = accepting('review-findings-1');
  run.says('draft', { risks: [COUNT] });
  run.says('review', { decisions: [old], risks: [{ risk: RISK, tag: 'tradeoff', accepted: 'review-findings-1' }] });
  everywhere(run, false, 'accepted');
  run.sendBack();
  run.says('draft', {});
  run.says('review', { decisions: [old], risks: [claims('review-findings-1', old.answer)] });
  everywhere(run, true, 'sent back');
});

test('a later checkpoint does not say that nothing is open while an earlier step\'s point to settle first is', t => {
  for (const approved of [{}, { by: 'operator', answered_by: OPERATOR, actor: { kind: 'person', id: OPERATOR }, unread: true }]) {
    const run = published(t, [{ ...POINT, holds: 'now', why: 'data' }]);
    run.approve(approved);
    run.step('publish', []);
    const { recommended, options, risks } = run.checkpoint('final-approval');
    assert.equal(risks.open.length, 1);
    assert.notEqual(recommended?.option, 'close', JSON.stringify(recommended));
    assert.doesNotMatch(recommended?.reason ?? '', /nothing open/);
    assert.equal(options.some(option => option.id === 'close' && option.recommended), false);
  }
  const later = published(t, [{ ...POINT, holds: 'later', why: 'data' }]);
  later.approve();
  later.step('publish', []);
  const { recommended } = later.checkpoint('final-approval');
  assert.equal(recommended.option, 'close');
  assert.doesNotMatch(recommended.reason, /nothing open/);
});

test('every reader of a step\'s risks reads the record too', () => {
  const lib = path.join(ROOT, 'plugins/maister/skills/workflow-engine/scripts/lib');
  // These read what one write or one document sends, answers and issues, or a product choice, none of which the record holds.
  const own = ['state.mjs', 'point-record.mjs', 'settled-points.mjs', 'open-points.mjs', 'open-choices.mjs', 'findings-merge.mjs', 'runner.mjs'];
  // These draw or list what a reader of the record built for them.
  own.push('checkpoint.mjs', 'complete.mjs', 'node-brief.mjs');
  const missed = fs.readdirSync(lib).filter(name => name.endsWith('.mjs') && !own.includes(name)).filter(name => {
    const text = fs.readFileSync(path.join(lib, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    return /node_summaries/.test(text) && /\??\.risks\b/.test(text) && !text.includes('asShown(');
  });
  assert.deepEqual(missed, []);
});
