import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, OPERATOR, freeze, scratch } from '../helpers.mjs';
import { acceptedLines, openLines } from '../../plugins/maister/skills/workflow-engine/scripts/lib/closing-lines.mjs';
import { askedText } from '../../plugins/maister/skills/workflow-engine/scripts/lib/driven-read.mjs';
import { gateBrief, shownAt, wholeShownAt } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-brief.mjs';
import { pointNow } from '../../plugins/maister/skills/workflow-engine/scripts/lib/point-record.mjs';
import { gateRevise } from '../../plugins/maister/skills/workflow-engine/scripts/lib/revise.mjs';
import { parse } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state-read.mjs';
import { asksAbout } from '../../plugins/maister/skills/workflow-engine/scripts/lib/settled-points.mjs';
import { writeState } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state.mjs';
import { ACCEPTING, CHOICE_WORDS, HARM_WORDS, LISTED_WORDS, model } from './point-model.mjs';
import { steppedClock } from './stepped-clock.mjs';
import { toldQuestion, toldQuestions } from './told-question.mjs';

// Calls that could close a point nobody closed, or keep one open that a person
// did: what the engine itself changes in a step's list, a check's verdict and
// its numbers, and answers that name several points. Then a sample of runs with
// two points and those changes beside them, against the rule (`point-model.mjs`).

const X = 'Deleting a customer drops their invoices';
const SECRET = 'The export leaks secret notes';
const NOTES = 'A customer can read the notes of others';
const ELSE = 'The export takes ten minutes';
const OPEN = { risk: X, tag: 'open', change: 'keep the invoices', harm: 'data' };
const WORSE = { ...OPEN, change: 'keep the invoices for a year' };
const PROOF = { risk: X, tag: 'resolved', proof: 'the test passes' };
const issue = (id, description, more = {}) => ({ id, severity: 'warning', source: 'code_risk', description, fixable: true, risky: false, fixed: false, ...more });
const answer = (id, question, more = {}) => ({ decision: 'Leave it', by: 'operator', actor: { kind: 'person', id: OPERATOR }, question_id: id, question, answer: 'Accept the risk and list it', chosen: ['accept-risk'], ...more });
const fix = (id, question, more = {}) => answer(id, question, { decision: 'Fix it', answer: 'Fix it', chosen: ['fix'], ...more });

/** The acceptance of the question the notes `told` tell the session to ask, word for word. */
const asTold = told => {
  const [{ question, id } = assert.fail(told)] = toldQuestions(told);
  return answer(id, question);
};

/** A run of `draft`, `review` and `publish`, its check in `review`, written in this process. */
function begun(t, options = {}) {
  const run = scratch(t);
  freeze(run, { definition: path.join(FIXTURES, 'definitions/revise.yml'), ...options });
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
    assert.deepEqual(run.state(), { 'finding-1': 'open', 'finding-1-2': 'open' }, `${other}, asked by its number alone`);
    run.says('review', { decisions: [answer('review-findings-1', 'How should issue 1 be settled?'), answer('review-2-findings-1', other)] });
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

test('open with a graver harm wins over an acceptance in the same write, and over it later', t => {
  const fault = { ...OPEN, harm: 'fault' };
  for (const [sent, wanted] of [[{ ...WORSE, harm: 'fault' }, []], [OPEN, [X]], [WORSE, [X]], [fault, []]]) {
    const run = begun(t);
    run.says('draft', { risks: [fault] });
    run.says('review', { risks: [sent], decisions: [answer('review-findings-1', X)] });
    assert.deepEqual(run.open(), wanted);
    run.says('review', { summary: 'Done, and written again.' });
    assert.deepEqual(run.open(), wanted);
    const told = wanted.length === 0 ? undefined : asTold(run.says('review', { decisions: [answer('review-findings-1', X), answer('review-findings-2', X)] }));
    assert.deepEqual(run.open(), wanted, 'asked again in the same words');
    if (told !== undefined) run.says('review', { decisions: [answer('review-findings-1', X), answer('review-findings-2', X), told] });
    assert.deepEqual(run.open(), [], 'asked as told');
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
  const [, question, id] = told.match(/its question names no point, so these stay open: .*To close one, ask the person "([^"]+)" under the id (\S+), with accept-risk among its options/) ?? assert.fail(told);
  assert.match(id, /^review-findings-point-[0-9a-f]{8}$/, 'the whole name has no room');
  assert.ok(point.length > 30);
  assert.deepEqual(run.open(), [X]);
  run.says('review', { decisions: [answer(id, question)] });
  assert.deepEqual(run.open(), []);
});

test('an answer to the words a choice had before does not answer the ones it has now', t => {
  const choice = { risk: 'Archived rules are listed', tag: 'open', left: 'choice', harm: 'none' };
  const run = begun(t);
  run.says('draft', { risks: [choice], decisions: [fix('draft-q', choice.risk)] });
  const [point] = Object.keys(run.doc().points);
  run.says('review', {});
  run.sendBack();
  run.says('draft', { risks: [{ ...choice, risk: 'The list holds rules nobody uses', point }] });
  run.says('review', { risks: [{ risk: 'The list holds rules nobody uses', tag: 'resolved', point, answered: { step: 'draft', question_id: 'draft-q', answer: 'Fix it' } }] });
  assert.deepEqual(run.open(), ['The list holds rules nobody uses']);
  run.says('review', { decisions: [fix('review-q', 'The list holds rules nobody uses')], risks: [{ risk: 'The list holds rules nobody uses', tag: 'resolved', point, answered: { step: 'review', question_id: 'review-q', answer: 'Fix it' } }] });
  assert.deepEqual(run.open(), []);
});

test('only an answer a person read counts, whatever else `unread` holds', t => {
  for (const [unread, wanted] of [[undefined, []], [false, []], [true, [X]], ['true', [X]], ['yes', [X]], [1, [X]]]) {
    const run = begun(t);
    run.says('draft', { risks: [OPEN], decisions: [answer('draft-findings-1', X, { answered_by: OPERATOR, actor: { kind: 'person', id: OPERATOR }, ...(unread === undefined ? {} : { unread }) })] });
    assert.deepEqual(run.open(), wanted, String(unread));
  }
});

test('the question printed for a name beside the check\'s number closes that point, though another has the same words', t => {
  const run = begun(t);
  run.says('draft', { risks: [{ risk: X, tag: 'open', harm: 'data', point: 'finding-1' }, { risk: NOTES, tag: 'open', harm: 'fault' }] }, { node: 'review', cycle: 1, issues_found: [issue(1, X)] });
  const named = Object.keys(run.state()).find(name => name.startsWith('point-'));
  run.verdict([]);
  run.found([issue(1, NOTES)], { cycle: 1 });
  const told = run.says('review', { decisions: [answer('review-findings-q1', NOTES)], risks: [{ risk: NOTES, tag: 'tradeoff', accepted: 'review-findings-q1', point: named }, { risk: NOTES, tag: 'open', harm: 'data', point: 'finding-1' }] });
  assert.equal(run.state()['finding-1-2'], 'open', JSON.stringify(run.state()));
  const [{ question }] = toldQuestions(told).filter(({ id }) => id.endsWith('-findings-finding-1-2'));
  run.says('review', { decisions: [answer('review-findings-finding-1-2', question)] });
  assert.equal(run.state()['finding-1-2'], 'accepted');
});

/** Numbers from 0 to 1 that are the same in every run. */
function seeded(seed) {
  let at = seed;
  return () => { at = (at * 1664525 + 1013904223) % 4294967296; return at / 4294967296; };
}


/** Every question the notes `told` tell the session to ask closes each point whose words it holds when it is asked that way, and no other, and the run stands as before. */
function asksOnce(run, told, what) {
  const before = fs.readFileSync(run.run.state, 'utf8');
  for (const { question, id } of toldQuestions(told)) {
    const step = /^(draft|review|publish)(?:-\d+)?-findings-/.exec(id)[1];
    const name = Object.keys(run.doc().points ?? {}).find(each => asksAbout(id, each));
    // One without a mark is on no record: its step is told to ask after a send-back too.
    if (run.doc().points?.[name] === undefined) continue;
    assert.ok(pointNow(run.doc().points[name]).open, `${what}: asked of a closed point, ${name}`);
    const wordsOf = entries => pointNow(entries).risk.risk.replace(/[.;,\s]+$/, '');
    // Words two points share name neither, so the other one is asked about by itself.
    const alone = entries => Object.values(run.doc().points).filter(other => wordsOf(other) === wordsOf(entries)).length === 1;
    const held = Object.entries(run.doc().points).filter(([each, entries]) => pointNow(entries).open && (each === name || (alone(entries) && /^1\. /.test(question) && question.split(/(?:^|; )\d+\. | — how should/).some(part => part === wordsOf(entries) || part.startsWith(`${wordsOf(entries)}; `))))).map(([each]) => each);
    const open = run.open().length;
    run.patch({ node_summaries: { [step]: { decisions: [...(run.doc().node_summaries[step]?.decisions ?? []), answer(id, question)] } } });
    for (const each of held) assert.equal(pointNow(run.doc().points[each]).open, false, `${what}: asked as told, "${question}" under ${id} leaves ${each} open`);
    assert.equal(run.open().length, open - held.length, `${what}: "${question}" closes a point it does not hold`);
    fs.writeFileSync(run.run.state, before);
  }
}

/** The points the checkpoint after `review` holds in full, by name, and its question: a driver's holds every open one. */
const isDriven = run => run.doc().orchestrator?.driver !== undefined;
const shownThere = run => (isDriven(run) ? wholeShownAt : shownAt)({ doc: run.doc(), runDir: run.run.dir, gate: 'review-approval' }).listed;
const askedThere = run => (isDriven(run) ? askedText({ state: run.run.state, node: 'review-approval' }) : gateBrief({ state: run.run.state, node: 'review-approval', form: 'json' }).picker.question);
/** What makes a typed acceptance one in doubt. */
const IN_DOUBT = ['as long as a lock is added', 'please mend it', 'for this demo', 'Leave it open', 'pending an OK', 'or not'];

/** Plays one random run of two points; in half of them the second takes over the first one's number after the first attempt. `tick` is called before each step speaks. With `longer` a point may stay open where the rule closes it, once a question that closes it is printed. */
function plays(run, start, next, tick, longer = false) {
  fs.writeFileSync(run.run.state, start);
  run.verdict([]);
  const pick = list => list[Math.floor(next() * list.length)];
  const [numbers, sent, choice] = [next() < 0.5, next() < 0.6, next() < 0.3];
  // In half of them one way to mend settles both.
  const cause = next() < 0.5 ? { cause: 'nobody checks who asks' } : {};
  const both = [X, NOTES].map(text => ({ text, rule: model({ choice }), versions: 0 }));
  const nameOf = point => Object.entries(run.doc().points ?? {}).find(([, entries]) => entries.some(each => each.risk?.startsWith(point.text) || each.issue === point.text))?.[0];
  const log = [];
  const latest = {};
  const printed = new Set();
  let ids = 0;
  for (let slot = 0; slot < 4; slot += 1) {
    const step = ['draft', 'review'][slot % 2];
    tick();
    if (sent && slot === 2) {
      run.sendBack();
      both.forEach(point => point.rule.sendBack());
    }
    const holder = numbers ? both[slot < 2 ? 0 : 1] : null;
    if (numbers && slot % 2 === 0) {
      // What the check said of the number was said of the fault that had it then.
      run.verdict([]);
      run.found([issue(1, holder.text)]);
    }
    const [risks, decisions, words] = [[], [], []];
    let listed = false;
    for (const point of both) {
      const drawn = numbers && point === both[1] && slot < 2 ? '-' : pick([...(choice ? CHOICE_WORDS : HARM_WORDS.filter(each => each !== 'o')), ...LISTED_WORDS, 'j']);
      // An answer nobody gave is no word of the rule.
      const listing = ['i', 'j'].includes(drawn) && !(sent && slot === 2) && run.doc().workflow.nodes.review.status === 'completed' && shownThere(run).includes(nameOf(point));
      // A refusal says something only of what was accepted, and of the one risk in those words.
      const taken = point => Object.values(run.doc().points ?? {}).filter(entries => entries.some(each => each.risk?.startsWith(point.text))).length === 1 && pointNow(run.doc().points[nameOf(point)] ?? [{ is: 'raised', risk: '' }]).by?.is === 'accepted';
      const word = (drawn === 'g' && !taken(point)) || (drawn === 'k' && latest[`${step} ${both.indexOf(point)}`] === undefined) || (['i', 'j'].includes(drawn) && !listing) ? '-' : drawn;
      // An earlier fault in new words under a number that is another's now is taken for that one.
      // Accepted in new words before that, its marks can stay with the number: the other fault is then asked about once too often.
      words.push(numbers && point === both[0] && (slot > 1 ? ['n', 'w'] : ['w']).includes(word) ? (word === 'w' && slot < 2 ? 'a' : 'r') : word);
    }
    // What each point hears of it: a proof of the earlier fault in new words is one of the fault that has its number now, unless the list says that one too.
    const heard = words.map(word => [word]);
    // One recorded under a name of its own is named by it, whatever the number means now.
    if (numbers && slot > 1 && words[0] === 'v' && !nameOf(both[0])?.startsWith('point-')) heard.splice(0, 2, ['-'], [...(['-', 'e', 'm', 'p', 'q'].includes(words[1]) ? ['v'] : []), words[1]]);
    // A typed sentence is about what the checkpoint showed: in some rows a write says more of one of the points before it is recorded.
    const typing = both.filter((_point, at) => ['i', 'j'].includes(words[at]));
    const shown = typing.length > 0 ? askedThere(run) : '';
    const sentences = new Map(typing.map(point => [point, pointNow(run.doc().points[nameOf(point)]).risk.risk]));
    const moved = typing.length > 0 && !(numbers && slot > 1) && next() < 0.6 ? pick(typing) : null;
    if (moved !== null) {
      const word = pick(['n', 'h']);
      const marks = choice ? { harm: 'none', left: 'choice' } : { harm: 'fault' };
      run.says(step, { risks: [{ risk: word === 'n' ? `${moved.text}, version ${++moved.versions}` : moved.text, ...cause, ...marks, tag: 'open', ...(word === 'h' ? { harm: 'data' } : {}), point: nameOf(moved) }] });
      heard[both.indexOf(moved)].unshift(word);
      log.push(`${both.indexOf(moved)} first ${word}`);
    }
    // Words that changed since are not those the sentence accepts; what is in doubt says nothing.
    typing.forEach(point => {
      const at = both.indexOf(point);
      if (words[at] === 'j' || pointNow(run.doc().points[nameOf(point)]).risk.risk !== sentences.get(point)) heard[at] = heard[at].filter(each => !['i', 'j'].includes(each));
    });
    both.forEach((point, at) => {
      const word = words[at];
      const name = nameOf(point);
      const now = name === undefined ? point.text : pointNow(run.doc().points[name]).risk.risk;
      const list = item => { listed = true; risks.push({ ...item, ...(name !== undefined ? { point: name } : holder === point ? { point: 'finding-1' } : {}) }); };
      if (word === 'e') listed = true;
      const other = { p: 'Fix it', q: `Fix it in way ${ids}` }[word];
      if (['i', 'j'].includes(word)) decisions.push({ decision: 'It stays as it is', by: 'operator', actor: { kind: 'person', id: OPERATOR }, question_id: `${step}-typed-${++ids}`, question: shown, answer: `I accept the risk that ${sentences.get(point)}. ${word === 'i' ? 'List it as accepted.' : `${pick(IN_DOUBT)} (${ids})`}` });
      else if (word === 'g') decisions.push({ decision: 'It is to be settled', by: 'operator', actor: { kind: 'person', id: OPERATOR }, question_id: `${step}-typed-${++ids}`, question: 'Review complete. Publish the draft?', answer: `I do not accept the risk that ${now}` });
      else if (ACCEPTING.includes(word) || other !== undefined) decisions.push(answer(`${step}-findings-q${++ids}`, `${word === 'f' && name !== undefined ? toldQuestion(name, run.doc().points[name]).replace(/ — how should it be settled\?$/, '') : now} — how should it be settled?`, other === undefined ? {} : { decision: other, answer: other, chosen: ['fix'] }));
      if (other !== undefined) latest[`${step} ${at}`] = { step, question_id: decisions.at(-1).question_id, answer: other };
      const id = `${step}-findings-q${ids}`;
      // A choice on the record stays one, also where an item leaves it out.
      const marked = { risk: point.text, ...cause, ...(!choice ? { harm: 'fault' } : name === undefined || next() < 0.5 ? { harm: 'none', left: 'choice' } : { harm: 'none' }) };
      if (['m', 'b'].includes(word)) decisions.push(answer(`${step}-findings-m${++ids}-findings-${numbers ? 1 : name ?? 'x'}`, `${ELSE} — how should it be settled?`));
      if (word === 'h') list({ ...marked, tag: 'open', harm: 'data' });
      if (word === 'v') list({ risk: `${point.text} no more, version ${++point.versions}`, tag: 'resolved', proof: 'the test passes' });
      if (['r', 'y'].includes(word)) list({ ...marked, tag: 'open', change: 'the change' });
      if (word === 'n') list({ ...marked, risk: `${point.text}, version ${++point.versions}`, tag: 'open' });
      if (['c', 'x'].includes(word)) list({ ...marked, tag: 'open', change: `change ${++point.versions}` });
      if (word === 's') list({ risk: point.text, tag: 'resolved', proof: 'the test passes' });
      if (word === 'u') list({ risk: now, tag: 'resolved' });
      if (word === 't') list({ ...marked, risk: now, tag: 'tradeoff' });
      if (['a', 'f'].includes(word)) list({ ...marked, tag: 'tradeoff', accepted: id });
      if (word === 'w') list({ ...marked, risk: name === undefined ? point.text : `${point.text}, taken ${++point.versions}`, tag: 'tradeoff', accepted: id });
      if (['z', 'b'].includes(word)) list({ ...marked, tag: 'tradeoff', change: `taken ${++point.versions}`, accepted: word === 'b' ? decisions.at(-1).question_id : id });
      if (word === 'd') {
        // The open one is sent without a name, before the accepted one or after it.
        const two = [{ ...marked, tag: 'tradeoff', accepted: id, ...(name === undefined ? {} : { point: name }) }, { ...marked, tag: 'open', harm: 'data', change: `change ${++point.versions}` }];
        listed = true;
        risks.push(...(next() < 0.5 ? two : two.reverse()));
      }
      if (word === 'k') list({ risk: now, tag: 'resolved', answered: latest[`${step} ${at}`] ?? { step, question_id: 'none', answer: 'none' } });
    });
    const beside = pick(['', '', 'issue', 'risk']);
    if (beside === 'risk') decisions.push(answer(`${step}-findings-z${++ids}`, 'The logo is blurred'));
    log.push(`${words.join('')}${beside && ` (${beside})`}`);
    const held = run.doc().node_summaries?.[step]?.decisions ?? [];
    // The check ends with its step, and finds a harm in the issue it holds, or none.
    const finds = numbers && step === 'review' && run.doc().workflow.nodes.review.status !== 'completed' ? pick([null, 'none', ...(choice ? [] : ['fault'])]) : null;
    // It can name a point recorded before it, which says nothing new of that point.
    const earlier = step === 'review' && run.doc().workflow.nodes.review.status !== 'completed' && next() < 0.5 ? both.filter(point => point !== holder && nameOf(point) !== undefined && pointNow(run.doc().points[nameOf(point)]).open && !/^finding-/.test(nameOf(point))) : [];
    const names = earlier.map(point => ({ point: nameOf(point), holds: null, cause: 'nobody checks who asks' }));
    if (names.length > 0) log.push(`the check names ${names.length}`);
    if (finds === null && !numbers && step === 'review' && run.doc().workflow.nodes.review.status !== 'completed') {
      run.starts('review');
      run.verdict(names);
    }
    if (finds !== null) {
      run.starts('review');
      run.verdict([{ finding: 1, holds: null, harm: finds }, ...names]);
      log.push(`the check finds ${finds}`);
      if (finds === 'fault') holder.rule.found();
    }
    // What is said and what is answered can come in two writes, and mean the same.
    const context = beside === 'issue' && !numbers ? { node: 'review', issues_found: [issue(6, 'The build is slow on cold starts', { severity: 'critical' })] } : undefined;
    const split = listed && typing.length === 0 && decisions.length > 0 && risks.every(each => each.accepted === undefined) && next() < 0.5;
    if (split) log.push('in two writes');
    const told = [split ? run.says(step, { risks }, context) : '', run.says(step, { ...(listed ? { risks } : {}), ...(decisions.length ? { decisions: [...held, ...decisions] } : {}) }, split ? undefined : context)];
    asksOnce(run, told[1], log.join(' | '));
    // Each that is still open after a sentence about it is asked about, in the words it has now.
    typing.forEach(point => {
      const { open, risk } = pointNow(run.doc().points[nameOf(point)]);
      const asked = toldQuestions(told[1]).filter(({ question }) => question.includes(risk.risk.replace(/[.;,\s]+$/, '')));
      if (open) assert.ok(asked.length > 0, `${log.join(' | ')}: "${risk.risk}" stays open after a typed sentence, and no question is printed`);
    });
    both.forEach((point, at) => {
      heard[at].forEach(word => point.rule.say(slot % 2, word));
      const name = nameOf(point);
      const now = name === undefined ? 'none' : pointNow(run.doc().points[name]).open ? 'open' : 'closed';
      // Of a choice no step has listed as open the rule says nothing.
      if (choice && point.rule.state() === 'none') return;
      const rule = { none: 'none', open: 'open' }[point.rule.state()] ?? 'closed';
      // Recorded twice in the same words, one under the check's number, each is asked about by itself: it may be open longer, never shorter.
      const twins = Object.values(run.doc().points ?? {}).filter(entries => entries.some(each => each.risk === point.text));
      if (twins.length > 1) {
        assert.ok(rule !== 'open' || twins.some(entries => pointNow(entries).open), `${log.join(' | ')}: "${point.text}" is closed under each name, the rule says open`);
        return;
      }
      // Each question printed is known to close the point it names (`asksOnce`).
      if (rule === 'open' || now !== 'open') printed.delete(name);
      else if (toldQuestions(told.join('\n')).some(({ id }) => id.endsWith(`-findings-${name}`) || asksAbout(id, name))) printed.add(name);
      if (longer && printed.has(name)) return;
      assert.equal(now, rule, `${numbers ? 'numbers, ' : ''}${sent ? 'sent back' : 'written again'}: ${log.join(' | ')}: "${point.text}" is ${now}, the rule says ${rule}`);
    });
  }
}

// --- what an answer covers, and which one counts ----------------------------

const taken = (id, more = {}) => ({ risk: X, tag: 'tradeoff', harm: 'data', accepted: id, ...more });
const settledBy = (id, words, step = 'review') => ({ risk: X, tag: 'resolved', answered: { step, question_id: id, answer: words } });
const way = (id, words, question = X) => fix(id, question, { decision: words, answer: words });

test('an acceptance covers what the point said before it, not what the accepting item adds', t => {
  for (const [more, wanted] of [[{ change: 'left as it is' }, []], [{ change: 'keep the payments too' }, []], [{ harm: 'money' }, []], [{ risk: 'Deleting a customer drops payments of everybody' }, []]]) {
    const run = begun(t);
    run.says('draft', { risks: [OPEN] });
    const [point] = Object.keys(run.doc().points);
    run.says('review', { risks: [taken('review-findings-1', { point, ...more })], decisions: [answer('review-findings-1', X)] });
    assert.deepEqual(run.open(), wanted, JSON.stringify(more));
    if (wanted.length > 0) continue;
    assert.equal(run.doc().points[point].at(-1).risk, undefined, 'no words of its own');
    run.says('publish', { risks: [{ ...OPEN, point, ...more }] });
    assert.equal(run.open().length, more.risk === undefined ? 0 : 1, `${JSON.stringify(more)}, said by a later step`);
  }
  const graver = begun(t);
  graver.says('draft', { risks: [{ ...OPEN, harm: 'fault' }] });
  graver.says('review', { risks: [taken('review-findings-1')], decisions: [answer('review-findings-1', X)] });
  assert.deepEqual(graver.open(), [X]);
});

const ALL = 'Deleting a customer drops the invoices and payments of every customer';

test('an acceptance covers only the words its question held: worse words or a graver harm stay open, and the session is told what to ask', t => {
  const plain = { ...OPEN, harm: 'fault' };
  for (const id of ['review-findings-1', 'by-name']) for (const [name, first, more, before] of [
    ['a: worse words beside it', OPEN, { risk: ALL }, false],
    ['b: worse words in the write before it', OPEN, { risk: ALL }, true],
    ['c: a graver harm beside it', plain, { harm: 'money' }, false],
    ['another fix beside it', plain, { change: 'keep the payments too' }, false],
    ['the same words beside it', OPEN, {}, false],
    ['the same words in the write before it', OPEN, {}, true],
  ]) {
    const run = begun(t);
    run.says('draft', { risks: [first] });
    const [point] = Object.keys(run.doc().points);
    const asked = answer(id === 'by-name' ? `review-findings-${point}` : id, `${X} — how should it be settled?`);
    const item = { ...first, ...more, point };
    const closes = more.risk === undefined && more.harm === undefined;
    if (before) run.says('review', { risks: [item] });
    const told = run.says('review', { ...(before ? {} : { risks: [item] }), decisions: [asked] });
    assert.deepEqual(run.open(), closes ? [] : [item.risk], name);
    assert.deepEqual([openLines(run.doc()).length, acceptedLines(run.doc()).length], closes ? [0, 1] : [1, 0], name);
    if (closes) {
      assert.ok(acceptedLines(run.doc())[0].includes(X), 'in the words that were accepted');
      continue;
    }
    const [, question, again] = told.match(/the question did not hold all there is to read of it.* ask the person "([^"]+)" under the id (\S+), with accept-risk/) ?? assert.fail(`${name}: ${told}`);
    assert.ok(question.startsWith(item.risk) && again !== asked.question_id, name);
    run.says('review', { decisions: [asked, answer(again, question)] });
    assert.deepEqual(run.open(), [], `${name}, asked as told`);
    assert.ok(acceptedLines(run.doc())[0].includes(item.risk));
  }
});

test('the title of the check\'s issue is one wording and the step\'s another: an acceptance of one leaves the other open', t => {
  for (const [question, said, wanted] of [[X, ALL, [ALL]], [ALL, ALL, []], [X, X, []]]) {
    const run = begun(t);
    run.says('draft', {});
    run.starts('review');
    run.found([issue(1, X)], { cycle: 1 });
    run.patch({ node_summaries: { review: { risks: [{ ...OPEN, risk: said, point: 'finding-1' }] } } });
    run.says('review', { decisions: [answer('review-findings-1', question)] });
    assert.deepEqual(run.open(), wanted, `${said}, asked as ${question}`);
    if (wanted.length === 0) assert.ok(acceptedLines(run.doc())[0].includes(question));
  }
});

test('a step that calls a settled point open is heard, also where the engine had opened its earlier item by itself', t => {
  const { change: _change, ...plain } = OPEN;
  // Sent as settled without a proof, which the engine keeps as open.
  const run = begun(t);
  run.says('draft', { risks: [plain] });
  run.says('review', { risks: [{ risk: X, tag: 'resolved' }] });
  run.says('draft', { risks: [PROOF] });
  assert.deepEqual(run.open(), []);
  run.says('review', { risks: [plain] });
  assert.deepEqual(run.open(), [X]);
  // Its list sent back as it stands in the record says nothing twice.
  const listed = run.doc().node_summaries.review.risks;
  assert.equal(listed[0].reopened, undefined);
  run.says('draft', { risks: [{ ...PROOF, proof: 'another test passes' }] });
  run.says('review', { risks: [{ ...listed[0], reopened: true }] });
  assert.deepEqual(run.open(), []);
  // Accepted under a number that became another fault's.
  const moved = begun(t);
  moved.found([issue(1, X)]);
  moved.says('draft', {});
  moved.says('review', { risks: [taken('review-findings-1', { point: 'finding-1' })], decisions: [answer('review-findings-1', X)] });
  moved.found([issue(1, NOTES)]);
  moved.says('draft', { risks: [{ ...PROOF, point: 'finding-1' }, { risk: NOTES, tag: 'open', harm: 'data', point: 'finding-1' }] });
  assert.deepEqual(moved.open(), [NOTES]);
  const [held] = moved.doc().node_summaries.review.risks;
  moved.says('review', { risks: [{ risk: X, tag: 'open', harm: 'data', ...(held.change === undefined ? {} : { change: held.change }), point: 'finding-1' }] });
  assert.deepEqual(moved.open().sort(), [NOTES, X].sort());
});

test('nor does any other answer settle words its question did not hold', t => {
  const run = begun(t);
  run.says('draft', { risks: [OPEN] });
  const [point] = Object.keys(run.doc().points);
  run.says('review', { risks: [{ ...OPEN, risk: ALL, point }], decisions: [way('review-findings-1', 'Leave them out')] });
  const told = run.says('review', { risks: [settledBy('review-findings-1', 'Leave them out')].map(each => ({ ...each, point })) });
  assert.deepEqual(run.open(), [ALL]);
  assert.match(told, /or was asked for in less than there is to read\. To close it, ask the person "Deleting a customer drops the invoices and payments/);
  // Nor does the check, of a choice.
  const choice = begun(t);
  choice.says('draft', {});
  choice.starts('review');
  choice.found([issue(1, X)], { cycle: 1 });
  const item = { risk: X, tag: 'open', left: 'choice', harm: 'data', point: 'finding-1' };
  choice.patch({ node_summaries: { review: { risks: [item], decisions: [fix('review-findings-1', X)] } } });
  choice.patch({ node_summaries: { review: { risks: [{ ...item, risk: ALL }] } } });
  choice.found([issue(1, X, { fixed: true })], { cycle: 2 });
  assert.deepEqual(choice.open(), [ALL]);
});

test('a point two steps held under two names is still the one its question names', t => {
  const run = begun(t);
  run.found([issue(1, X)]);
  run.says('draft', { risks: [taken('draft-findings-1', { point: 'finding-1' })], decisions: [answer('draft-findings-1', X)] });
  run.starts('review');
  run.verdict([{ finding: 1, holds: null, harm: 'none' }]);
  run.says('review', { decisions: [way('review-findings-3', 'Fix it')] });
  run.found([issue(1, NOTES)]);
  run.says('draft', { risks: [{ risk: X, tag: 'tradeoff', harm: 'data', point: 'finding-1' }, { risk: NOTES, tag: 'open', harm: 'data', point: 'finding-1' }] });
  run.says('review', { risks: [{ ...settledBy('review-findings-3', 'Fix it'), point: 'finding-1' }] });
  assert.deepEqual(run.open(), [NOTES]);
});

test('another answer than the one a point was settled by opens it in the write that records it', t => {
  const first = way('review-findings-1', 'Leave them out');
  for (const [later, wanted] of [[way('review-findings-2', 'Export them'), [X]], [way('review-findings-2', 'Leave them out'), []], [answer('review-findings-2', X), []]]) {
    const run = begun(t);
    run.says('draft', { risks: [OPEN] });
    run.says('review', { risks: [settledBy('review-findings-1', 'Leave them out')], decisions: [first] });
    assert.deepEqual(run.open(), []);
    run.patch({ node_summaries: { review: { decisions: [first, later] } } });
    assert.deepEqual(run.open(), wanted, later.answer);
    const entries = run.kinds().length;
    run.patch({ node_summaries: { review: { summary: 'Written again.' } } });
    assert.equal(run.kinds().length, entries, 'a write that says nothing adds nothing');
  }
  const together = begun(t);
  together.says('draft', { risks: [OPEN] });
  together.says('review', { risks: [settledBy('review-findings-1', 'Leave them out')], decisions: [first, way('review-findings-2', 'Export them')] });
  assert.deepEqual(together.open(), [X], 'both in one write, the later one last');
});

test('an answer that accepts never settles a point as answered, and one from before a send-back closes nothing', t => {
  const old = answer('review-findings-1', X);
  for (const raises of [{}, { risks: [OPEN] }]) {
    const run = begun(t);
    run.says('draft', { risks: [OPEN] });
    run.says('review', { risks: [settledBy('review-findings-1', old.answer)], decisions: [old] });
    assert.deepEqual(Object.values(run.state()), ['accepted']);
    run.sendBack();
    run.says('draft', raises);
    run.says('review', { risks: [settledBy('review-findings-1', old.answer)], decisions: [old] });
    assert.deepEqual(run.open(), [X]);
  }
});

test('the graver harm stands, whether the check or the step said it first', t => {
  const item = { ...OPEN, harm: 'access', point: 'finding-1' };
  for (const first of ['check', 'step']) {
    const run = begun(t);
    run.says('draft', {});
    run.starts('review');
    run.found([issue(1, X)], { cycle: 1 });
    if (first === 'step') run.patch({ node_summaries: { review: { risks: [item] } } });
    run.verdict([{ finding: 1, holds: null, harm: 'none' }], { cycle: 1 });
    run.says('review', first === 'check' ? { risks: [item] } : {});
    assert.deepEqual([run.open(), pointNow(run.doc().points['finding-1']).harm], [[X], 'access'], first);
  }
});

test('a number of another step\'s check says nothing of the point, whatever its cycle', t => {
  const run = begun(t);
  run.patch({ nodes: { draft: { status: 'running' } }, verification_context: { node: 'draft', cycle: 1, issues_found: [issue(1, X)] } });
  run.says('draft', { risks: [{ ...OPEN, point: 'finding-1' }] });
  run.starts('review');
  run.found([issue(1, 'The label is long')], { cycle: 2 });
  run.patch({ node_summaries: { review: { decisions: [answer('review-findings-1', 'The label is long')] } } });
  assert.deepEqual(run.open(), [X], 'accepted');
  run.found([issue(1, 'The label is long', { fixed: true })], { cycle: 3 });
  assert.deepEqual(run.open(), [X], 'fixed');
});

test('a fault under a number that is another\'s now is a point of its own, though no step had marked it', t => {
  const run = begun(t);
  run.says('draft', {});
  run.starts('review');
  run.found([issue(1, X)]);
  run.verdict([{ finding: 1, holds: null, harm: 'none' }]);
  run.says('review', {});
  run.sendBack();
  run.says('draft', {});
  run.starts('review');
  run.found([issue(1, NOTES)]);
  run.verdict([{ finding: 1, holds: null, harm: 'data' }]);
  run.says('review', { risks: [taken('review-findings-9')], decisions: [answer('review-findings-9', X)] });
  assert.deepEqual(run.open(), [NOTES]);
});

test('a proof of an earlier fault stands beside the fault that has its number now, under whatever name that one is sent', t => {
  for (const point of ['finding-1', 'finding-1-2', undefined]) {
    const run = begun(t);
    run.says('draft', {});
    run.starts('review');
    run.found([issue(1, X)]);
    run.verdict([{ finding: 1, holds: null, harm: 'data' }]);
    run.says('review', {});
    run.found([issue(1, NOTES)]);
    run.says('draft', { risks: [{ risk: NOTES, tag: 'open', harm: 'data', point: 'finding-1' }] });
    assert.deepEqual(Object.keys(run.doc().points), ['finding-1', 'finding-1-2']);
    run.says('review', { risks: [{ ...PROOF, point: 'finding-1' }, { risk: NOTES, tag: 'open', harm: 'data', ...(point ? { point } : {}) }] });
    assert.deepEqual(run.open(), [NOTES], String(point));
  }
});

test('an answer counts where its question is about the point, not where it quotes it', t => {
  const about = [`${X} — how should it be settled?`, `"${X}": what now?`, `The label is long; ${X}`, `Two points: ${X}; The label is long`, `1. ${X}`, `2) ${X} — how should it be settled?`, `Accept "${X}"?`, `Accept ${X}?`];
  const quoted = [`You accepted "${X}". How often should the report list it?`, `The label is long; unlike "${X}", which we fix`, `Is the note (${X}) clear?`, `Accept "${X}" in the report?`, `Did you accept "${X}"?`, `About ${X}`];
  for (const [questions, counts] of [[about, true], [quoted, false]]) for (const question of questions) {
    const run = begun(t);
    run.says('draft', { risks: [OPEN] });
    run.says('review', { decisions: [answer('review-findings-9', question)] });
    assert.deepEqual(run.open(), counts ? [] : [X], `accepting: ${question}`);
    const closed = begun(t);
    closed.says('draft', { risks: [OPEN], decisions: [answer('draft-findings-1', X)] });
    closed.says('review', { decisions: [way('report', 'Weekly', question)] });
    assert.deepEqual(closed.open(), counts ? [X] : [], `reopening: ${question}`);
  }
  const named = begun(t);
  named.says('draft', { risks: [OPEN] });
  named.says('review', { decisions: [answer(`review-findings-${Object.keys(named.doc().points)[0]}`, 'Is that fine?')] });
  assert.deepEqual(named.open(), [X], 'by its name alone');
});

test('an answer sent again with its question edited is the same answer, and undoes no later acceptance', t => {
  const first = way('review-findings-1', 'Fix it');
  for (const more of [{ question: `${X}?` }, { question: `${X}: what now?` }, { round: 1 }, { question: undefined }]) {
    const run = begun(t);
    run.says('draft', { risks: [OPEN] });
    run.says('review', { decisions: [first, answer('review-findings-2', X)] });
    assert.deepEqual(run.open(), []);
    run.says('review', { decisions: [JSON.parse(JSON.stringify({ ...first, ...more })), answer('review-findings-2', X)] });
    assert.deepEqual(run.open(), [], JSON.stringify(more));
  }
  // Nor does an edited question carry an acceptance over to another point.
  const moved = begun(t);
  moved.says('draft', { risks: [OPEN, { risk: SECRET, tag: 'open', harm: 'access' }] });
  moved.says('review', { decisions: [answer('review-findings-1', X)] });
  moved.says('review', { decisions: [answer('review-findings-1', SECRET)] });
  assert.deepEqual(moved.open(), [SECRET]);
});

test('an option\'s label counts with the mark a recommended one is shown with', t => {
  const label = 'Accept the risk and list it (Recommended)';
  for (const chosen of [['accept-risk'], undefined]) {
    const run = begun(t);
    run.says('draft', { risks: [OPEN] });
    run.says('review', { decisions: [JSON.parse(JSON.stringify(answer('review-findings-1', X, { answer: label, decision: label, chosen })))] });
    assert.deepEqual(run.open(), [], String(chosen));
  }
  const answered = begun(t);
  answered.says('draft', { risks: [OPEN] });
  answered.says('review', { risks: [settledBy('review-findings-1', 'Fix it')], decisions: [way('review-findings-1', 'Fix it (Recommended)')] });
  assert.deepEqual(answered.open(), []);
});

test('a choice is closed by a person, or by a proof beside the reason it was none in one item', t => {
  const choice = { risk: X, tag: 'open', left: 'choice', harm: 'none' };
  const why = { no_choice: 'only one way exists' };
  for (const first of [{ ...choice, tag: 'resolved', ...why }, { ...choice, ...why }, { risk: X, tag: 'open', left: 'permission', harm: 'none', ...why }]) {
    const run = begun(t);
    run.says('draft', { risks: [choice] });
    run.says('review', { risks: [first] });
    assert.deepEqual(run.open(), [X], JSON.stringify(first));
    run.says('publish', { risks: [PROOF] });
    assert.deepEqual(run.open(), [X], `${JSON.stringify(first)}, then a proof alone`);
    run.says('publish', { risks: [{ ...PROOF, ...why }] });
    assert.deepEqual(run.open(), [], 'both in one item');
  }
});

test('a check that fixed a choice closes it only once a person said what to do', t => {
  for (const [given, wanted] of [[[], [X]], [[fix('review-findings-1', X)], []]]) {
    const run = begun(t);
    run.says('draft', {});
    run.starts('review');
    run.found([issue(1, X)], { cycle: 1 });
    run.patch({ node_summaries: { review: { risks: [{ risk: X, tag: 'open', left: 'choice', harm: 'data', point: 'finding-1' }], decisions: given } } });
    run.found([issue(1, X, { fixed: true })], { cycle: 2 });
    assert.deepEqual(run.open(), wanted);
  }
});

test('an answer about something else closes no point, whatever number or name it is asked under', t => {
  const ASIDE = `${ELSE} — how should it be settled?`;
  const own = { risk: ELSE, tag: 'tradeoff', accepted: 'review-findings-1' };
  const admins = { risk: 'Admins read private notes', tag: 'open', harm: 'access', point: 'finding-1' };
  for (const [name, risks] of [['with the point sent open', [admins]], ['with its own risk sent beside it', [admins, own]], ['with that risk alone', [own]], ['with no item', undefined]]) {
    const run = begun(t);
    run.says('draft', {});
    run.starts('review');
    run.found([issue(1, admins.risk)], { cycle: 1 });
    run.patch({ node_summaries: { review: { risks: [admins] } } });
    const told = run.says('review', { ...(risks === undefined ? {} : { risks }), decisions: [answer('review-findings-1', ASIDE)] });
    assert.deepEqual(run.open(), [admins.risk], name);
    assert.ok(openLines(run.doc()).some(line => line.includes(admins.risk)), name);
    run.says('review', { decisions: [answer('review-findings-1', ASIDE), asTold(told)] });
    assert.deepEqual(run.open(), [], `${name}, asked as told`);
  }
  // After a send-back the number is a new fault's, and the person accepts the old one in other words.
  const back = begun(t);
  back.says('draft', {});
  back.starts('review');
  back.found([issue(1, X)], { cycle: 1 });
  back.says('review', { risks: [{ ...OPEN, point: 'finding-1' }] });
  back.sendBack();
  back.says('draft', {});
  back.starts('review');
  back.found([issue(1, admins.risk)], { cycle: 1 });
  back.says('review', { risks: [admins], decisions: [answer('review-findings-1', 'Deleting a customer still drops their invoices — how should it be settled?')] });
  assert.deepEqual(back.open().sort(), [admins.risk, X].sort());
});

test('a graver harm said a write before the answer is to be in its question, as where one write says both, and a fix never', t => {
  const first = { risk: X, tag: 'open', harm: 'fault' };
  for (const [name, second] of [['both', { ...first, harm: 'money', change: 'refund them by hand' }], ['the fix', { ...first, change: 'refund them by hand' }], ['the harm', { ...first, harm: 'money' }]]) for (const split of [true, false]) for (const item of ['silent', 'open', 'accepted']) {
    const run = begun(t);
    run.says('draft', { risks: [first] });
    run.starts('review');
    if (split) run.patch({ node_summaries: { review: { risks: [second] } } });
    const sent = item === 'accepted' ? [{ ...second, tag: 'tradeoff', accepted: 'review-findings-1' }] : item === 'open' || !split ? [second] : undefined;
    const told = run.says('review', { ...(sent === undefined ? {} : { risks: sent }), decisions: [answer('review-findings-1', `${X} — how should it be settled?`)] });
    const what = `${name}, ${split ? 'two writes' : 'one write'}, ${item}`;
    const graver = second.harm === 'money';
    assert.deepEqual(run.open(), graver ? [X] : [], what);
    if (graver) {
      const asked = asTold(told);
      assert.equal(asked.question, `${X}; it could cost somebody money — how should it be settled?`, what);
      run.says('review', { decisions: [answer('review-findings-1', X), asked] });
      assert.deepEqual(run.open(), [], `${what}, asked as told`);
    } else assert.deepEqual(toldQuestions(told), [], what);
    // It was read, so a later step that says it again opens nothing, whatever the fix.
    run.says('publish', { risks: [{ ...second, change: 'write them off' }] });
    assert.deepEqual(run.open(), [], `${what}, said again`);
  }
});
test('what an accepted item says of how it was left asks nobody again, whatever its words: one round closes the point', t => {
  const LEFT = ['left as it is, listed as an accepted tradeoff', 'nothing, it is accepted', 'left alone for now', 'stays, as the person said'];
  for (const first of [{ ...OPEN, change: undefined }, OPEN]) {
    const run = begun(t);
    run.says('draft', { risks: [JSON.parse(JSON.stringify(first))] });
    LEFT.forEach((change, round) => {
      const id = `review-findings-${round + 1}`;
      const told = run.says('review', { risks: [{ risk: X, tag: 'tradeoff', change, accepted: id }], decisions: Array.from({ length: round + 1 }, (_, at) => answer(`review-findings-${at + 1}`, `${X} — how should it be settled?`)) });
      assert.deepEqual([run.open(), toldQuestions(told)], [[], []], `round ${round + 1}`);
    });
    assert.ok(acceptedLines(run.doc())[0].includes(X));
    // Nor does a later step that sends it as open with another fix.
    run.says('publish', { risks: [{ risk: X, tag: 'open', harm: 'data', change: 'keep the payments too' }] });
    assert.deepEqual(run.open(), []);
  }
});

test('a graver harm on the accepted item keeps the point open, and the question holds that harm and no fix', t => {
  const run = begun(t);
  run.says('draft', { risks: [{ risk: X, tag: 'open', harm: 'fault', change: 'keep the invoices' }] });
  const told = run.says('review', { risks: [{ risk: X, tag: 'tradeoff', harm: 'money', change: 'refund them by hand', accepted: 'review-findings-1' }], decisions: [answer('review-findings-1', X)] });
  assert.deepEqual(run.open(), [X]);
  assert.equal(asTold(told).question, `${X}; it could cost somebody money — how should it be settled?`);
  assert.equal(pointNow(Object.values(run.doc().points)[0]).risk.change, 'refund them by hand');
  asksOnce(run, told, 'graver');
});

test('an answer to the whole question is one accepted risk, also when the step is written again', t => {
  const run = begun(t);
  run.says('draft', { risks: [{ ...OPEN, harm: 'fault' }] });
  run.starts('review');
  run.patch({ node_summaries: { review: { risks: [WORSE] } } });
  const [[name, entries]] = Object.entries(run.doc().points);
  const given = { decisions: [answer(`review-findings-${name}`, toldQuestion(name, entries))] };
  for (let count = 0; count < 3; count += 1) {
    run.says('review', { risks: [], ...given });
    assert.deepEqual([run.open(), acceptedLines(run.doc()).length], [[], 1], `write ${count + 1}`);
  }
});

test('a proof in the words of an earlier fault settles nothing of the one that has its number now, also where the list leaves that one out', t => {
  const admins = 'Admins read private notes';
  for (const marks of [true, false]) {
    const run = begun(t);
    run.says('draft', {});
    run.starts('review');
    run.found([issue(1, X)], { cycle: 1 });
    run.says('review', { risks: [{ ...OPEN, point: 'finding-1' }] });
    run.sendBack();
    run.says('draft', {});
    run.starts('review');
    run.found([issue(1, admins)], { cycle: 1 });
    if (marks) run.verdict([{ finding: 1, holds: null, harm: 'access' }]);
    else run.patch({ node_summaries: { review: { risks: [{ risk: admins, tag: 'open', harm: 'access', point: 'finding-1' }] } } });
    const written = writeState({ state: run.run.state, patch: { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Done.', headline: 'Done.', risks: [{ risk: 'Deleting a customer keeps their invoices now', tag: 'resolved', proof: 'the test passes', point: 'finding-1' }] } } } });
    assert.ok(written.ok, JSON.stringify(written.errors));
    assert.deepEqual(run.open().sort(), [admins, X].sort());
    assert.ok(written.writeWarnings.some(each => each.startsWith('point-name-other:review') && each.includes(admins)), JSON.stringify(written.writeWarnings));
  }
});

test('a risk accepted and open in one list, the open one worse, stays open and is asked with what is worse, in either order and under any name', t => {
  const first = { risk: X, tag: 'open', harm: 'fault' };
  for (const [what, worse] of [['harm and fix', { harm: 'data', change: 'keep the payments too' }], ['the harm', { harm: 'data' }]]) {
    for (const known of [true, false]) for (const turned of [false, true]) for (const names of ['none', 'accepted', 'open', 'two']) {
      if (!known && names !== 'none') continue;
      const run = begun(t);
      run.says('draft', known ? { risks: [first] } : {});
      const point = Object.keys(run.doc().points ?? {})[0];
      const list = [
        { risk: X, tag: 'tradeoff', harm: 'fault', accepted: 'review-findings-1', ...(['accepted', 'two'].includes(names) ? { point } : {}) },
        { ...first, ...worse, ...(names === 'open' ? { point } : names === 'two' ? { point: 'another-name' } : {}) },
      ];
      const told = run.says('review', { risks: turned ? list.reverse() : list, decisions: [answer('review-findings-1', X)] });
      const row = `${what}, ${known ? 'on record' : 'first said'}, ${turned ? 'open first' : 'accepted first'}, named: ${names}`;
      assert.deepEqual(run.open(), [X], row);
      const { question } = asTold(told);
      assert.ok(question.includes('somebody\'s data could be lost'), `${row}: ${question}`);
      asksOnce(run, told, row);
    }
  }
});

test('the same risk accepted and open in one list, the open one no worse, is accepted, whatever its fix', t => {
  for (const open of [OPEN, { ...OPEN, change: 'keep the payments too' }]) {
    const run = begun(t);
    run.says('draft', { risks: [OPEN] });
    run.says('review', { risks: [{ risk: X, tag: 'tradeoff', harm: OPEN.harm, accepted: 'review-findings-1' }, open], decisions: [answer('review-findings-1', X)] });
    assert.deepEqual(run.open(), []);
  }
});

test('a proof in new words settles nothing beside the fault that has its number now, and the session is told', t => {
  const other = { risk: 'Admins read private notes', tag: 'open', harm: 'access' };
  for (const point of [undefined, 'finding-1-2', 'finding-1']) {
    const run = begun(t);
    run.says('draft', {});
    run.starts('review');
    run.found([issue(1, X)], { cycle: 1 });
    run.patch({ node_summaries: { review: { risks: [{ ...OPEN, point: 'finding-1' }] } } });
    run.found([issue(1, other.risk)], { cycle: 1 });
    run.patch({ node_summaries: { review: { risks: [{ ...other, point: 'finding-1' }] } } });
    run.says('review', { risks: [{ risk: 'Deleting a customer keeps their invoices now', tag: 'resolved', proof: 'the test passes', point: 'finding-1' }, { ...other, ...(point ? { point } : {}) }] });
    assert.ok(run.open().includes(other.risk), String(point));
    assert.equal(pointNow(run.doc().points['finding-1-2']).harm, 'access', 'nor has it the harm of the earlier fault');
    assert.ok(openLines(run.doc()).some(line => line.includes(other.risk)), String(point));
  }
});

test('a fault the check calls harmless takes no harm from the one that had its number before, also when the list is sent again', t => {
  const run = begun(t);
  run.found([issue(1, X)]);
  run.says('draft', { risks: [{ ...OPEN, point: 'finding-1' }] });
  run.says('review', {});
  run.sendBack();
  run.found([issue(1, NOTES)]);
  run.says('draft', { risks: [{ ...PROOF, point: 'finding-1' }] });
  run.starts('review');
  run.verdict([{ finding: 1, holds: null, harm: 'none' }]);
  for (let count = 0; count < 2; count += 1) {
    run.says('review', { risks: [] });
    assert.deepEqual(run.state(), { 'finding-1': 'settled' });
  }
});

test('a choice that could harm nobody stays one after a person accepted it: a proof alone settles no later wording of it', t => {
  const choice = { risk: X, tag: 'open', left: 'choice', harm: 'none' };
  const run = begun(t);
  run.says('draft', {});
  run.says('review', { risks: [choice] });
  run.says('review', { risks: [{ risk: X, tag: 'tradeoff', harm: 'none', accepted: 'review-findings-1' }], decisions: [answer('review-findings-1', X)] });
  assert.deepEqual(run.open(), []);
  run.says('review', { risks: [{ risk: ALL, tag: 'open', harm: 'none', point: Object.keys(run.doc().points)[0] }] });
  assert.deepEqual(run.open(), [ALL]);
  run.says('review', { risks: [{ ...PROOF, risk: ALL }] });
  assert.deepEqual(run.open(), [ALL]);
});

test('the question the session is told to ask closes the point, whatever its words, and holds no fix', t => {
  const words = ['1. The export leaks; it holds "secret" notes', 'Does the export leak notes?', 'Accept: the export (all of it) leaks.', 'The export leaks — how should it be settled?', 'The export leaks… twice!'];
  const changes = ['keep them; or not.', 'ask "who?" — first', 'What would change: nothing'];
  for (const risk of words) for (const change of changes) {
    const run = begun(t);
    run.says('draft', { risks: [{ risk, tag: 'open', harm: 'fault' }] });
    run.says('review', { risks: [{ risk, tag: 'open', harm: 'access', change }] });
    run.says('review', { risks: [{ risk, tag: 'open', harm: 'data', change: `${change} And more` }] });
    const told = run.says('review', { decisions: [answer('review-findings-1', risk)] });
    assert.equal(run.open().length, 1, `${risk} / ${change}`);
    asksOnce(run, told, `${risk} / ${change}`);
    assert.equal(toldQuestions(told).length, 1);
  }
});

const SEED = Number(process.env.POINT_SEED ?? 23);
for (const [seed, rows, apart, what, longer] of [
  [SEED, 24, 0, 'all in one moment', false], [SEED, 24, 1000, 'a second apart', false],
  [1, 24, 0, 'with one answer\'s id on two risks', false],
  [47, 24, 0, 'with a number that means another fault after a send-back: one may stay open longer, with the question that closes it', true],
]) {
  test(`two points and what the engine adds beside them, ${what}: the record says what the rule says`, t => {
    const wait = steppedClock(t);
    const run = begun(t);
    // Every other run has a driver, whose checkpoint holds each point whole.
    const starts = [run, begun(t, { orchestrator: { driver: { kind: 'cockpit', cwd: '/work', features: ['question-sets'] } } })].map(each => fs.readFileSync(each.run.state, 'utf8'));
    const next = seeded(seed);
    for (let count = 0; count < (process.env.POINT_ROWS === 'all' ? 600 : rows); count += 1) plays(run, starts[count % 2], next, () => wait(apart), longer);
  });
}
