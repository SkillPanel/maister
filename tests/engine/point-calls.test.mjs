import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, OPERATOR, freeze, scratch } from '../helpers.mjs';
import { pointNow } from '../../plugins/maister/skills/workflow-engine/scripts/lib/point-record.mjs';
import { gateRevise } from '../../plugins/maister/skills/workflow-engine/scripts/lib/revise.mjs';
import { parse } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state-read.mjs';
import { writeState } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state.mjs';
import { model } from './point-model.mjs';

// Calls that could close a point nobody closed, or keep one open that a person
// did: what the engine itself changes in a step's list, a check's verdict and
// its numbers, and answers that name several points. Then a sample of runs with
// two points and those changes beside them, against the rule (`point-model.mjs`).

const X = 'Deleting a customer drops their invoices';
const SECRET = 'The export leaks secret notes';
const NOTES = 'A customer can read the notes of others';
const OPEN = { risk: X, tag: 'open', change: 'keep the invoices', harm: 'data' };
const WORSE = { ...OPEN, change: 'keep the invoices, and now the payments go too' };
const PROOF = { risk: X, tag: 'resolved', proof: 'the test passes' };
const issue = (id, description, more = {}) => ({ id, severity: 'warning', source: 'code_risk', description, fixable: true, risky: false, fixed: false, ...more });
const answer = (id, question, more = {}) => ({ decision: 'Leave it', by: 'operator', question_id: id, question, answer: 'Accept the risk and list it', chosen: ['accept-risk'], ...more });
const fix = (id, question, more = {}) => answer(id, question, { decision: 'Fix it', answer: 'Fix it', chosen: ['fix'], ...more });

/** A run of `draft`, `review` and `publish`, its check in `review`, written in this process. */
function begun(t) {
  const run = scratch(t);
  freeze(run, { definition: path.join(FIXTURES, 'definitions/revise.yml') });
  const doc = () => parse(fs.readFileSync(run.state, 'utf8'));
  const patch = value => {
    const written = writeState({ state: run.state, patch: value });
    assert.ok(written.ok, JSON.stringify(written.errors));
    return written.notes.join('\n');
  };
  const summary = more => ({ summary: 'Done.', headline: 'Done.', ...more });
  return {
    run, doc, patch,
    /** `step` finishes with `more`, or, finished already, writes it again; `context` is what the check records in the same write. */
    says(step, more = {}, context) {
      const { nodes } = doc().workflow;
      const checked = context === undefined ? {} : { verification_context: context };
      if (nodes[step].status === 'completed') return patch({ node_summaries: { [step]: summary(more) }, ...checked });
      if (step === 'review') patch({ nodes: { figures: { status: 'skipped' }, ...(nodes['side-note'].status === 'completed' ? {} : { 'side-note': { status: 'completed' } }) } });
      if (step === 'publish') patch({ nodes: { 'review-approval': { status: 'completed' } }, node_summaries: { 'review-approval': { decisions: [{ option: 'publish-draft' }] } } });
      return patch({ nodes: { [step]: { status: 'completed', ...(step === 'draft' ? { values: { needs_figures: false } } : {}) } }, node_summaries: { [step]: summary(more) }, ...checked });
    },
    starts(step) {
      if (step === 'review') patch({ nodes: { figures: { status: 'skipped' }, ...(doc().workflow.nodes['side-note'].status === 'completed' ? {} : { 'side-note': { status: 'completed' } }) } });
      patch({ nodes: { [step]: { status: 'running' } } });
    },
    found: (issues, more = {}) => patch({ verification_context: { node: 'review', issues_found: issues, ...more } }),
    /** The check's verdict of this attempt, as its agent leaves it. */
    verdict(points, more = {}) {
      const file = path.join(run.dir, 'verification', 'runner-result.json');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ result: 'verdict', node: 'review', attempt: doc().workflow.nodes.review.attempt ?? 1, open_points: points, ...more }));
    },
    sendBack: () => assert.ok(gateRevise({ state: run.state, node: 'review-approval', option: 'send-back', input: { note: 'Again' } }).ok),
    kinds: name => (doc().points?.[name ?? Object.keys(doc().points)[0]] ?? []).map(each => each.is),
    /** Each recorded point, by its latest words: open or closed. */
    state: () => Object.fromEntries(Object.entries(doc().points ?? {}).map(([name, entries]) => { const now = pointNow(entries); return [name, now.open ? 'open' : now.by.is]; })),
    open: () => Object.values(doc().points ?? {}).filter(entries => pointNow(entries).open).map(entries => pointNow(entries).risk.risk),
  };
}

test('a plain risk a person accepted does not close the harm a later step finds in it', t => {
  const run = begun(t);
  run.says('draft', { risks: [{ risk: X, tag: 'tradeoff', accepted: 'draft-findings-1' }], decisions: [answer('draft-findings-1', X)] });
  assert.equal(run.doc().points, undefined);
  run.says('review', { risks: [WORSE] });
  assert.deepEqual(run.open(), [X]);
});

test('nor in a run an older version began, nor for a choice that could harm nobody', t => {
  const older = begun(t);
  older.says('draft', {});
  older.says('review', { risks: [{ ...OPEN, tag: 'tradeoff', accepted: 'review-findings-1' }], decisions: [answer('review-findings-1', X)] });
  const text = fs.readFileSync(older.run.state, 'utf8');
  const [before, after] = [text.slice(0, text.indexOf('\npoints:') + 1), text.slice(text.indexOf('\npoints:') + 1)];
  const rest = after.slice(1).search(/^[a-z]/m);
  fs.writeFileSync(older.run.state, before + (rest === -1 ? '' : after.slice(rest + 1)));
  assert.equal(older.doc().points, undefined);
  older.says('publish', { risks: [WORSE] });
  assert.deepEqual(older.open(), [X]);

  const choice = begun(t);
  choice.says('draft', { risks: [{ risk: X, tag: 'tradeoff', accepted: 'draft-findings-1' }], decisions: [answer('draft-findings-1', X)] });
  choice.says('review', { risks: [{ risk: X, tag: 'open', left: 'choice', harm: 'none', change: 'ask first' }] });
  assert.deepEqual(choice.open(), [X]);
});

test('a harm the check\'s verdict finds in a risk accepted before is open', t => {
  const run = begun(t);
  run.says('draft', { risks: [{ risk: X, tag: 'tradeoff', accepted: 'draft-findings-1' }], decisions: [answer('draft-findings-1', X)] });
  run.starts('review');
  run.found([issue(1, X)], { cycle: 1 });
  run.verdict([{ finding: 1, holds: 'next', why: 'data', harm: 'data' }], { cycle: 1 });
  run.says('review', {});
  assert.deepEqual(run.open(), [X]);
});

test('a proof of an earlier attempt closes nothing raised since, whatever the engine adds to the list that holds it', t => {
  const adds = {
    'an issue of the check': run => run.says('review', {}, { node: 'review', issues_found: [issue(6, 'The build is slow on cold starts', { severity: 'critical' })] }),
    'an acceptance of another risk': run => run.says('review', { decisions: [answer('review-findings-logo', 'The logo is blurred')] }),
    'nothing at all': run => run.says('review', {}),
  };
  for (const [what, second] of Object.entries(adds)) {
    const run = begun(t);
    run.says('draft', { risks: [OPEN] });
    run.says('review', { risks: [PROOF] });
    assert.deepEqual(run.open(), []);
    run.sendBack();
    run.says('draft', { risks: [WORSE] });
    second(run);
    assert.deepEqual(run.open(), [X], what);
  }
});

test('an issue\'s number that comes back is another fault: an answer or a fix is the latest one\'s alone', t => {
  for (const other of [SECRET, NOTES]) {
    const back = () => {
      const run = begun(t);
      run.says('draft', {});
      run.says('review', { risks: [{ ...OPEN, point: 'finding-1' }] }, { node: 'review', cycle: 1, issues_found: [issue(1, X)] });
      run.sendBack();
      run.says('draft', {});
      run.starts('review');
      run.found([issue(1, other)], { cycle: 1 });
      run.patch({ node_summaries: { review: { risks: [{ risk: other, tag: 'open', harm: 'access', point: 'finding-1' }] } } });
      return run;
    };
    const run = back();
    assert.deepEqual(run.state(), { 'finding-1': 'open', 'finding-1-2': 'open' }, other);
    assert.equal(run.doc().points['finding-1'].some(each => each.risk === other || each.issue === other), false);
    run.says('review', { decisions: [answer('review-findings-1', 'How should issue 1 be settled?')] });
    assert.deepEqual(run.state(), { 'finding-1': 'open', 'finding-1-2': 'accepted' }, other);

    const fixed = back();
    fixed.found([issue(1, other, { fixed: true })]);
    assert.deepEqual(fixed.state(), { 'finding-1': 'open', 'finding-1-2': 'settled' }, other);

    // Asked about in its own words, the earlier one is closed and the later one is not.
    const words = back();
    words.says('review', { decisions: [answer('review-findings-9', `${X} — how should it be settled?`)] });
    assert.deepEqual(words.state(), { 'finding-1': 'accepted', 'finding-1-2': 'open' }, other);
  }
});

test('a number the check keeps in its next cycle is one fault in other words', t => {
  const run = begun(t);
  run.says('draft', {});
  run.starts('review');
  run.found([issue(1, X)], { cycle: 1 });
  run.patch({ node_summaries: { review: { risks: [{ ...OPEN, point: 'finding-1' }] } } });
  run.found([issue(1, 'Removing a client loses the bills')], { cycle: 2 });
  run.patch({ node_summaries: { review: { risks: [{ risk: 'Removing a client loses the bills', tag: 'open', harm: 'data', point: 'finding-1' }] } } });
  assert.deepEqual(run.state(), { 'finding-1': 'open' });
  run.found([issue(1, 'Removing a client loses the bills', { fixed: true })], { cycle: 2 });
  assert.deepEqual(run.state(), { 'finding-1': 'settled' });
});

test('a verdict is said once: an acceptance or a proof given after it stands when the step closes', t => {
  const checked = more => {
    const run = begun(t);
    run.says('draft', { risks: [{ ...OPEN, point: 'finding-1' }] });
    run.starts('review');
    run.found([issue(1, X)], { cycle: 1 });
    run.verdict([{ finding: 1, holds: 'next', why: 'money', harm: 'money' }], { cycle: 1 });
    run.patch({ node_summaries: { review: more } });
    return run;
  };
  const accepted = checked({ decisions: [answer('review-findings-1', X)] });
  assert.deepEqual(accepted.open(), []);
  accepted.says('review', {});
  assert.deepEqual(accepted.open(), []);
  // A session that files the point as a follow-up takes nothing off.
  const filed = checked({});
  filed.says('review', { risks: [{ risk: X, tag: 'followup', point: 'finding-1' }] });
  assert.deepEqual(filed.open(), [X]);
});

test('open with another change or a graver harm wins over an acceptance in the same write, and over it later', t => {
  const fault = { ...OPEN, harm: 'fault' };
  for (const [sent, wanted] of [[{ ...WORSE, harm: 'fault' }, [X]], [OPEN, [X]], [fault, []]]) {
    const run = begun(t);
    run.says('draft', { risks: [fault] });
    run.says('review', { risks: [sent], decisions: [answer('review-findings-1', X)] });
    assert.deepEqual(run.open(), wanted);
    run.says('review', { summary: 'Done, and written again.' });
    assert.deepEqual(run.open(), wanted);
    run.says('review', { decisions: [answer('review-findings-1', X), answer('review-findings-2', X)] });
    assert.deepEqual(run.open(), [], 'asked again');
  }
});

test('any later answer about an accepted point opens it, under whatever id and in whatever words', t => {
  const later = [fix('review-findings-9', X), fix('what-now', `What about this: ${X}?`), { ...fix('own-words', X, { answer: 'No, I changed my mind: fix it' }), chosen: undefined }];
  for (const given of later) {
    const run = begun(t);
    run.says('draft', { risks: [OPEN], decisions: [answer('draft-findings-1', X)] });
    assert.deepEqual(run.open(), []);
    run.says('review', { decisions: [JSON.parse(JSON.stringify(given))] });
    assert.deepEqual(run.open(), [X], given.question_id);
    assert.equal(run.kinds().at(-1), 'reopened');
  }
});

test('a step that lists an accepted point again says nothing new; one settled with a proof opens', t => {
  const accepted = begun(t);
  accepted.says('draft', { risks: [OPEN], decisions: [answer('draft-findings-1', X)] });
  const before = accepted.kinds().length;
  accepted.says('review', { risks: [OPEN] });
  assert.equal(accepted.kinds().length, before);
  accepted.says('publish', { risks: [{ ...OPEN, risk: 'Removing a client loses every bill', point: Object.keys(accepted.doc().points)[0] }] });
  assert.equal(accepted.open().length, 1, 'in new words it is open');

  const settled = begun(t);
  settled.says('draft', { risks: [OPEN] });
  settled.says('review', { risks: [PROOF] });
  settled.says('publish', { risks: [OPEN] });
  assert.deepEqual(settled.open(), [X]);
});

test('a point sent as less keeps its words for a later question, and opens again only with a graver harm', t => {
  const reworded = 'Removing a customer loses every bill';
  const run = begun(t);
  run.says('draft', { risks: [{ ...OPEN, harm: 'fault' }] });
  const [point] = Object.keys(run.doc().points);
  run.says('review', { risks: [{ risk: reworded, tag: 'tradeoff', harm: 'fault', point }] });
  assert.deepEqual(run.open(), [reworded]);
  run.says('review', { decisions: [answer('review-findings-9', `${reworded} — how should it be settled?`)] });
  assert.deepEqual(run.open(), []);
  run.says('publish', { risks: [{ risk: reworded, tag: 'followup', harm: 'fault', point }] });
  assert.deepEqual(run.open(), []);
  run.says('publish', { risks: [{ risk: reworded, tag: 'followup', harm: 'data', point }] });
  assert.deepEqual(run.open(), [reworded]);
});

test('a question that names two points answers each, whether or not the step sends them', t => {
  for (const sent of [undefined, []]) {
    const run = begun(t);
    run.says('draft', { risks: [OPEN, { risk: SECRET, tag: 'open', harm: 'access' }] });
    run.says('review', { ...(sent === undefined ? {} : { risks: sent }), decisions: [answer('review-findings-both', `${X}; ${SECRET}`)] });
    assert.deepEqual(run.open(), []);
    assert.deepEqual(run.doc().node_summaries.review.risks ?? [], [], 'no third point in the question\'s words');
  }
});

test('an acceptance that names no marked point closes none, and the session is told the question that would', t => {
  const run = begun(t);
  run.says('draft', { risks: [OPEN] });
  const [point] = Object.keys(run.doc().points);
  const told = run.says('review', { decisions: [answer('review-findings-1', 'Is that fine?')] });
  const [, question, id] = told.match(/names none of these points, so they stay open: .*To close one, ask the person "([^"]+)" under the id (\S+), with accept-risk among its options/) ?? assert.fail(told);
  assert.equal(id, `review-findings-${point}`);
  assert.deepEqual(run.open(), [X]);
  run.says('review', { decisions: [answer(id, question)] });
  assert.deepEqual(run.open(), []);
});

test('an answer to the words a choice had before still answers it', t => {
  const choice = { risk: 'Archived rules are listed', tag: 'open', left: 'choice', harm: 'none' };
  const run = begun(t);
  run.says('draft', { risks: [choice], decisions: [fix('draft-q', choice.risk)] });
  const [point] = Object.keys(run.doc().points);
  run.says('review', {});
  run.sendBack();
  run.says('draft', { risks: [{ ...choice, risk: 'The list holds rules nobody uses', point }] });
  run.says('review', { risks: [{ risk: 'The list holds rules nobody uses', tag: 'resolved', point, answered: { step: 'draft', question_id: 'draft-q', answer: 'Fix it' } }] });
  assert.deepEqual(run.open(), []);
});

test('only an answer a person read counts, whatever else `unread` holds', t => {
  for (const [unread, wanted] of [[undefined, []], [false, []], [true, [X]], ['true', [X]], ['yes', [X]], [1, [X]]]) {
    const run = begun(t);
    run.says('draft', { risks: [OPEN], decisions: [answer('draft-findings-1', X, { answered_by: OPERATOR, actor: { kind: 'person', id: OPERATOR }, ...(unread === undefined ? {} : { unread }) })] });
    assert.deepEqual(run.open(), wanted, String(unread));
  }
});

/** Numbers from 0 to 1 that are the same in every run. */
function seeded(seed) {
  let at = seed;
  return () => { at = (at * 1664525 + 1013904223) % 4294967296; return at / 4294967296; };
}

const WORDS = ['-', 'e', 'r', 'n', 'c', 's', 'u', 't', 'a', 'p', 'x', 'y'];

/** Plays one random run of two points; in half of them the second takes over the first one's number after the first attempt. */
function plays(run, start, next) {
  fs.writeFileSync(run.run.state, start);
  const pick = list => list[Math.floor(next() * list.length)];
  const [numbers, sent] = [next() < 0.5, next() < 0.6];
  const both = [X, NOTES].map(text => ({ text, rule: model(), versions: 0 }));
  const nameOf = point => Object.entries(run.doc().points ?? {}).find(([, entries]) => entries.some(each => each.risk?.startsWith(point.text) || each.issue === point.text))?.[0];
  const log = [];
  let ids = 0;
  for (let slot = 0; slot < 4; slot += 1) {
    const step = ['draft', 'review'][slot % 2];
    if (sent && slot === 2) {
      run.sendBack();
      both.forEach(point => point.rule.sendBack());
    }
    const holder = numbers ? both[slot < 2 ? 0 : 1] : null;
    if (numbers && slot % 2 === 0) run.found([issue(1, holder.text)]);
    const [risks, decisions, words] = [[], [], []];
    let listed = false;
    for (const point of both) {
      const word = numbers && point === both[1] && slot < 2 ? '-' : pick(WORDS);
      // An earlier fault in new words under a number that is another's now is taken for that one.
      words.push(numbers && point === both[0] && slot > 1 && word === 'n' ? 'r' : word);
    }
    both.forEach((point, at) => {
      const word = words[at];
      const name = nameOf(point);
      const now = name === undefined ? point.text : pointNow(run.doc().points[name]).risk.risk;
      const list = item => { listed = true; risks.push({ ...item, ...(name !== undefined ? { point: name } : holder === point ? { point: 'finding-1' } : {}) }); };
      if (word === 'e') listed = true;
      if (['a', 'x', 'y', 'p'].includes(word)) decisions.push((word === 'p' ? fix : answer)(`${step}-findings-q${++ids}`, `${now} — how should it be settled?`));
      const id = `${step}-findings-q${ids}`;
      const marked = { risk: point.text, harm: 'data' };
      if (['r', 'y'].includes(word)) list({ ...marked, tag: 'open', change: 'the change' });
      if (word === 'n') list({ ...marked, risk: `${point.text}, version ${++point.versions}`, tag: 'open' });
      if (['c', 'x'].includes(word)) list({ ...marked, tag: 'open', change: `change ${++point.versions}` });
      if (word === 's') list({ risk: point.text, tag: 'resolved', proof: 'the test passes' });
      if (word === 'u') list({ risk: point.text, tag: 'resolved' });
      if (word === 't') list({ ...marked, tag: 'tradeoff' });
      if (word === 'a') list({ ...marked, tag: 'tradeoff', accepted: id });
    });
    const beside = pick(['', '', 'issue', 'risk']);
    if (beside === 'risk') decisions.push(answer(`${step}-findings-z${++ids}`, 'The logo is blurred'));
    log.push(`${words.join('')}${beside && ` (${beside})`}`);
    const held = run.doc().node_summaries?.[step]?.decisions ?? [];
    run.says(step, { ...(listed ? { risks } : {}), ...(decisions.length ? { decisions: [...held, ...decisions] } : {}) },
      beside === 'issue' && !numbers ? { node: 'review', issues_found: [issue(6, 'The build is slow on cold starts', { severity: 'critical' })] } : undefined);
    both.forEach((point, at) => {
      point.rule.say(slot % 2, words[at]);
      const name = nameOf(point);
      const now = name === undefined ? 'none' : pointNow(run.doc().points[name]).open ? 'open' : 'closed';
      const rule = { none: 'none', open: 'open' }[point.rule.state()] ?? 'closed';
      assert.equal(now, rule, `${numbers ? 'numbers, ' : ''}${sent ? 'sent back' : 'written again'}: ${log.join(' | ')}: "${point.text}" is ${now}, the rule says ${rule}`);
    });
  }
}

test('two points and what the engine adds beside them: the record says what the rule says', t => {
  const run = begun(t);
  const start = fs.readFileSync(run.run.state, 'utf8');
  const next = seeded(Number(process.env.POINT_SEED ?? 47));
  for (let count = 0; count < (process.env.POINT_ROWS === 'all' ? 600 : 24); count += 1) plays(run, start, next);
});
