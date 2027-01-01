import { test } from 'node:test';
import assert from 'node:assert/strict';

import { isOpen, pointNow, withEntries } from '../../plugins/maister/skills/workflow-engine/scripts/lib/point-record.mjs';
import { riskOf } from '../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs';
import { ACCEPTING, CHOICE_WORDS, HARM_WORDS, hasAccepted, model, play, rows } from './point-model.mjs';
import { toldQuestion } from './told-question.mjs';

const RISK = 'Deleting a customer drops their invoices';
const ELSE = 'The export takes ten minutes';

/** The record, driven by the model's words as the writer drives it, one write a word. */
function recorded({ choice = false } = {}) {
  let points = {};
  let attempt = 1;
  let versions = 0;
  let ids = 0;
  let said = new Map();
  const listed = new Set();
  const given = [];
  const mark = choice ? { left: 'choice' } : { harm: 'fault' };
  const write = (sayings, answers = []) => {
    points = withEntries(points, {
      sayings,
      answers: [...given.map(each => ({ ...each, fresh: answers.includes(each) }))].filter(each => !each.accepts || each.attempt === attempt),
      ended: by => (by.is === 'accepted' && by.attempt !== attempt ? 'its step was sent back' : null),
    });
  };
  const words = () => (points.p === undefined ? RISK : pointNow(points.p).risk.risk);
  const answer = (node, accepts, text = accepts ? 'accept' : 'fix', question = words()) => { given.push({ node, attempt, question_id: `q${++ids}`, answer: text, ...(accepts ? { accepts } : {}), question, names: point => question === ELSE || [point.risk, ...(point.earlier ?? [])].some(risk => question.startsWith(risk)) }); return given.at(-1); };
  // The question the session is told to ask, word for word.
  const full = () => (points.p === undefined ? RISK : toldQuestion('p', points.p));
  return {
    say(step, word) {
      const node = `step-${step}`;
      if (word === '-') return;
      if (['p', 'q'].includes(word)) { write([], [answer(node, false, word === 'q' ? `other ${++versions}` : 'fix')]); return; }
      if (word === 'm') { write([], [answer(node, true, 'accept', ELSE)]); return; }
      const latest = given.findLast(each => each.node === node && !each.accepts);
      const fresh = ACCEPTING.includes(word) ? [answer(node, true, 'accept', word === 'f' ? full() : words())] : [];
      const now = words();
      const item = {
        e: null,
        r: { risk: RISK, tag: 'open', change: 'the change', ...mark },
        n: { risk: `${RISK}, version ${word === 'n' ? ++versions : ''}`, tag: 'open', ...mark },
        c: { risk: RISK, tag: 'open', change: `change ${['c', 'x'].includes(word) ? ++versions : ''}`, ...mark },
        h: { risk: RISK, tag: 'open', ...mark, harm: 'data' },
        v: { risk: `${RISK} no more, version ${word === 'v' ? ++versions : ''}`, tag: 'resolved', proof: 'the test passes' },
        s: choice ? null : { risk: RISK, tag: 'resolved', proof: 'the test passes' },
        u: { risk: now, tag: 'resolved' },
        t: { risk: now, tag: 'tradeoff', ...mark },
        a: { risk: RISK, tag: 'tradeoff', accepted: fresh[0]?.question_id, ...mark },
        w: { risk: word === 'w' && points.p !== undefined ? `${RISK}, taken ${++versions}` : RISK, tag: 'tradeoff', accepted: fresh[0]?.question_id, ...mark },
        z: { risk: RISK, tag: 'tradeoff', change: `taken ${word === 'z' ? ++versions : ''}`, accepted: fresh[0]?.question_id, ...mark },
        o: { risk: now, tag: 'tradeoff', ...mark },
        k: { risk: now, tag: 'resolved', answered: { step: node, question_id: latest?.question_id ?? 'none', answer: latest?.answer ?? 'none' } },
      }[{ x: 'c', y: 'r', f: 'a' }[word] ?? word];
      const key = JSON.stringify(item);
      write(item === null ? [] : [{ node, attempt, read: riskOf({ ...item, point: 'p' }), anew: said.get(node) !== key, first: !listed.has(node), left: ['t', 'o'].includes(word) }], fresh);
      said.set(node, key);
      if (word === 'e') listed.delete(node); else listed.add(node);
    },
    seen() { points = { p: [...points.p, { is: 'seen', node: 'gate', attempt }] }; },
    sendBack() { attempt += 1; said = new Map(); write([]); },
    entries: () => points.p,
    state() {
      if (points.p === undefined) return 'none';
      const { open, by } = pointNow(points.p);
      return open ? 'open' : by.is;
    },
  };
}

const KINDS = [['a harm', HARM_WORDS, { choice: false }], ['a choice', CHOICE_WORDS, { choice: true }]];
const agree = (row, steps, kind, sent) => {
  const [own, wanted] = [play(recorded(kind), row, steps, sent), play(model(kind), row, steps, sent)];
  if (own !== wanted) assert.fail(`${row.join('')}, ${sent ? 'sent back' : 'written again'}: the record says ${own}, the rule ${wanted}`);
};

/** Numbers from 0 to 1 that are the same in every run. */
function seeded(seed) {
  let at = seed;
  return () => { at = (at * 1664525 + 1013904223) % 4294967296; return at / 4294967296; };
}

for (const [name, words, kind] of KINDS) {
  test(`${name}: the record says what the rule says, in every row of two steps and two attempts`, () => {
    for (const sent of [true, false]) for (const row of rows(2, 2, words)) agree(row, 2, kind, sent);
  });

  test(`${name}: and in rows of three attempts, and of three steps`, () => {
    const next = seeded(47);
    for (const steps of [2, 3]) for (let count = 0; count < 20_000; count += 1) {
      const row = [];
      while (row.length < steps * 3) {
        const word = words[Math.floor(next() * words.length)];
        if (word !== 'o' || hasAccepted(row, steps)) row.push(word);
      }
      agree(row, steps, kind, count % 2 === 0);
    }
  });
}

// Every row of three attempts by two steps, some two million plays: run by hand with POINT_ROWS=all.
test('every row of two steps and three attempts', { skip: process.env.POINT_ROWS !== 'all' }, () => {
  for (const [, words, kind] of KINDS) for (const sent of [true, false]) for (const row of rows(2, 3, words)) agree(row, 2, kind, sent);
});

test('an entry already on the record is never changed or taken off', () => {
  for (const row of rows(2, 2, HARM_WORDS)) {
    const run = recorded();
    let before = [];
    row.forEach((word, at) => {
      if (at === 2) run.sendBack();
      run.say(at % 2, word);
      const now = run.entries() ?? [];
      assert.equal(JSON.stringify(now.slice(0, before.length)), JSON.stringify(before), row.join(''));
      before = structuredClone(now);
    });
  }
});

const raise = (read, more = {}) => ({ node: 'draft', attempt: 1, anew: true, read: riskOf({ risk: RISK, tag: 'open', point: 'p', ...read }), ...more });
const accept = (node, id, names = () => true, more = {}) => ({ node, attempt: 1, question_id: id, accepts: true, fresh: true, names, question: RISK, ...more });
const last = entries => entries.at(-1).is;

test('a graver harm raises the point again, a lesser one does not lower it', () => {
  const first = withEntries({}, { sayings: [raise({ harm: 'fault' })] });
  const graver = withEntries(first, { sayings: [raise({ harm: 'money' }, { node: 'review' })] });
  assert.equal(last(graver.p), 'raised');
  const lesser = withEntries(graver, { sayings: [raise({ harm: 'none' }, { node: 'publish' })] });
  assert.equal(last(lesser.p), 'said');
  assert.equal(pointNow(lesser.p).harm, 'money');
});

test('what a person read at a checkpoint need not be in a later question, and what was said since must', () => {
  for (const [words, want] of [['rcsa', 'accepted'], ['rhsa', 'accepted'], ['rcsca', 'accepted'], ['rcsha', 'open'], ['rcschf', 'accepted'], ['rsca', 'accepted'], ['rsha', 'open']]) for (const run of [recorded(), model()]) {
    // `s` is the checkpoint here.
    for (const word of words) if (word === 's') run.seen(); else run.say(0, word);
    assert.equal(run.state(), want, words);
  }
});

test('an answer in any step closes each point its question names', () => {
  const points = withEntries({}, { sayings: [raise({ harm: 'data' }), raise({ risk: 'Admins read private notes', point: 'q', harm: 'access' }), raise({ risk: 'The total is wrong', point: 'z', harm: 'money' })] });
  const after = withEntries(points, { answers: [accept('publish', 'publish-findings-1', point => ['p', 'q'].includes(point.point), { question: `${RISK}; Admins read private notes` })] });
  assert.deepEqual(['p', 'q', 'z'].map(name => isOpen(after[name])), [false, false, true]);
});

test('an answer put back under a question asked before the point was raised again does not close it', () => {
  const answer = { ...accept('review', 'review-findings-p'), accepts: false };
  const first = raise({ harm: 'fault', change: 'one way' });
  const asked = withEntries(withEntries({}, { sayings: [first] }), { answers: [answer] });
  assert.ok(!isOpen(withEntries(asked, { answers: [accept('review', 'review-findings-p')] }).p), 'put back while nothing was raised since');
  const again = withEntries(asked, { sayings: [raise({ harm: 'data', change: 'another way' })], answers: [{ ...answer, fresh: false }] });
  assert.ok(isOpen(withEntries(again, { answers: [accept('review', 'review-findings-p')] }).p));
  assert.ok(!isOpen(withEntries(again, { answers: [accept('review', 'review-findings-p-2', undefined, { question: `${RISK}; somebody's data could be lost or damaged` })] }).p), 'asked again');
});

test('another option put back at an earlier question leaves a later acceptance standing', () => {
  const first = withEntries({}, { sayings: [raise({ harm: 'data' })], answers: [accept('review', 'one')] });
  const both = withEntries(first, { answers: [{ ...accept('review', 'one'), fresh: false }, accept('review', 'two')] });
  const put = withEntries(both, { answers: [{ ...accept('review', 'one'), accepts: false }, { ...accept('review', 'two'), fresh: false }], ended: by => (by.question_id === 'one' ? 'the answer was replaced' : null) });
  assert.ok(!isOpen(put.p));
  const alone = withEntries(first, { answers: [{ ...accept('review', 'one'), accepts: false }], ended: () => 'the answer was replaced' });
  assert.ok(isOpen(alone.p));
  assert.equal(alone.p.find(each => each.is === 'reopened').because, 'the answer was replaced');
});

test('a second acceptance keeps the point closed when the first one ends', () => {
  const points = withEntries({}, { sayings: [raise({ harm: 'data' })], answers: [accept('draft', 'one')] });
  const both = withEntries(points, { answers: [{ ...accept('draft', 'one'), fresh: false }, accept('review', 'two')] });
  const after = withEntries(both, { answers: [{ ...accept('review', 'two'), fresh: false }], ended: () => 'its step was sent back' });
  assert.equal(last(after.p), 'accepted');
  assert.equal(after.p.at(-1).question_id, 'two');
  assert.equal(last(withEntries(after, { ended: () => 'its step was sent back' }).p), 'reopened');
});

test('two names in one list are two points in the same words, and one name is one point in others', () => {
  const two = withEntries({}, { sayings: [raise({ harm: 'data' }), raise({ harm: 'money', point: 'q' })] });
  assert.deepEqual(Object.keys(two), ['p', 'q']);
  const other = withEntries({ p: two.p }, { sayings: [raise({ risk: 'Orders go too', harm: 'data' })] });
  assert.deepEqual(Object.keys(other), ['p']);
});

test('an issue number used again for another fault is a point of its own', () => {
  const first = withEntries({}, { sayings: [raise({ harm: 'data', point: 'finding-1' })] });
  const second = withEntries(first, { sayings: [raise({ risk: 'Admins read private notes', point: 'finding-1', harm: 'access' })] });
  assert.deepEqual(Object.keys(second), ['finding-1', 'finding-1-2']);
  assert.ok(Object.values(second).every(isOpen));
});

test('a last word nobody knows is read as open', () => {
  const settled = withEntries({}, { sayings: [raise({ harm: 'data' })] });
  assert.ok(isOpen([...settled.p, { is: 'settled', node: 'review' }, { is: 'moved', node: 'review' }]));
  assert.ok(!isOpen([...settled.p, { is: 'settled', node: 'review' }, { is: 'said', node: 'review' }]));
});
