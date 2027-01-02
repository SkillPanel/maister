import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, freeze, gitScratch, readDashboard, readState, scratch, verb, write } from '../helpers.mjs';
import { RISK, X, begun, typed } from './three-gates.mjs';
import { toldQuestions } from './told-question.mjs';
import { pointName } from '../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs';
import { withHome } from './home-path.mjs';

// Fewer needless questions: points of one cause on one line, an acceptance taken
// back by a plain sentence, and a question printed only where there is one.

// ---------------------------------------------------------------------------
// one line for one cause, each point still on the record by itself
// ---------------------------------------------------------------------------

const ok = result => { assert.equal(result.code, 0, result.stderr); return result; };
const said = ({ stdout, stderr }) => stdout + stderr;
const BACKUP = 'The backup can be empty and nobody hears of it';
const LOST = { risk: RISK, tag: 'open', harm: 'fault' };
const issue = (id, description, more = {}) => ({ id, severity: 'warning', source: 'code_risk', description, fixable: true, risky: false, fixed: false, ...more });
const REWORDED = 'The file is written without a lock, so one of two bookings is gone';

/** The name a run gives the point `words` where its step gives none. */
const nameOf = words => pointName({ risk: words });
const LOSES = nameOf(RISK);

/** A run whose draft left `risks` open and whose review runs its check with `issues` recorded. */
function checked(t, { risks = [LOST], issues = [issue(3, REWORDED)], files = null, driven = false } = {}) {
  const run = files === null ? scratch(t) : gitScratch(t, files);
  freeze(run, { definition: path.join(FIXTURES, 'definitions/revise.yml'), ...(driven ? { orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } } : {}) });
  ok(write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Drafted.', risks } } }));
  ok(write(run, { nodes: { review: { status: 'running' } } }));
  ok(write(run, { verification_context: { node: 'review', cycle: 1, issues_found: issues } }));
  return Object.assign(run, {
    verdict: points => verb(['runner-result', `--state=${run.state}`, '--node=review'], { result: 'verdict', verdict: 'passed_with_issues', report_path: 'verification/implementation-verification.md', open_points: points }),
    end: (summary = {}) => said(ok(write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.', ...summary } } }))),
    asked: (node = 'review-approval') => JSON.parse(ok(verb(['gate-brief', `--state=${run.state}`, `--node=${node}`, '--json', '--picker=rich'])).stdout),
    points: () => readState(run).points,
    of: words => readState(run).points[nameOf(words)],
  });
}
const linesOf = ({ question }) => question.split('\n').filter(line => line.startsWith('- '));
const CAUSE = 'the file is written without a lock';
const isOpen = entries => !['accepted', 'answered', 'settled'].includes(entries.findLast(each => ['raised', 'reopened', 'accepted', 'answered', 'settled'].includes(each.is)).is);

test('an earlier point the check gives the cause of its own finding is one line with it, each in its own words under More details', t => {
  const run = checked(t);
  ok(run.verdict([{ finding: 3, holds: 'next', why: 'data', harm: 'data', cause: CAUSE }, { point: LOSES, holds: null, cause: CAUSE }]));
  const note = run.end();
  const asked = run.asked();
  assert.deepEqual(linesOf(asked), [`- Settle before the next step: ${REWORDED} (1 more point has the same fix, which could harm somebody)`]);
  for (const words of [RISK, REWORDED]) assert.ok(asked.more_details.includes(words), words);
  assert.match(note, /added to review's items the point ".*" \(finding-3\), which the check named\. Nothing to send: /);
  // Sent again, nothing is added and nothing is said.
  assert.doesNotMatch(said(ok(write(run, { node_summaries: { review: { headline: 'Done.', risks: [] } } }))), /added to/);
  assert.deepEqual(Object.values(run.points()).map(isOpen), [true, true], 'nothing is joined on the record');
});

test('nothing the check says of an earlier point takes it off, and its words and harm stay its own', t => {
  for (const [what, entry, patch] of [
    ['its cause alone', { point: LOSES, holds: null, cause: CAUSE }, {}],
    ['a lesser harm', { point: LOSES, holds: null, cause: CAUSE, harm: 'none' }, {}],
    ['the other one is a trade-off', { point: LOSES, holds: null, cause: CAUSE }, { risks: [{ risk: REWORDED, tag: 'tradeoff', point: 'finding-3' }] }],
    ['the other one is a follow-up', { point: LOSES, holds: null, cause: CAUSE }, { risks: [{ risk: REWORDED, tag: 'followup', point: 'finding-3' }] }],
    ['the other one is settled', { point: LOSES, holds: null, cause: CAUSE }, { risks: [{ risk: REWORDED, tag: 'resolved', proof: 'the lock is there and its test passes', point: 'finding-3' }] }],
    ['the list leaves it out', { point: LOSES, holds: null, cause: CAUSE }, { risks: [] }],
  ]) {
    const run = checked(t);
    ok(run.verdict([{ finding: 3, holds: null, cause: CAUSE }, entry]));
    run.end(patch);
    const asked = run.asked();
    assert.equal(isOpen(run.of(RISK)), true, what);
    assert.ok(asked.more_details.includes(RISK), `${what}: ${asked.more_details}`);
    assert.ok(linesOf(asked).some(line => line.includes(RISK) || /same fix, which could harm somebody/.test(line)), `${what}: ${asked.question}`);
  }
  // A choice stays one, and a graver harm than the point had is said.
  const run = checked(t, { risks: [{ ...LOST, left: 'choice' }] });
  ok(run.verdict([{ finding: 3, holds: null, cause: CAUSE }, { point: LOSES, holds: null, cause: CAUSE, harm: 'money' }]));
  run.end();
  assert.match(linesOf(run.asked()).join('\n'), /your choice|Two commands/);
  const now = run.of(RISK).findLast(each => each.risk !== undefined);
  assert.deepEqual([now.risk, now.harm], [RISK, 'money']);
});

test('a point the check names and says in its words too is one point, and what it does not say of it stays', t => {
  const run = checked(t, { risks: [{ ...LOST, holds: 'now', why: 'data', change: 'write it in one go' }] });
  const [name] = Object.keys(run.points());
  ok(run.verdict([{ finding: 3, holds: null }, { risk: RISK, holds: null, why: 'money', harm: 'money' }, { point: name, holds: null, cause: CAUSE, harm: 'none' }]));
  run.end();
  const now = run.points()[name].findLast(each => each.risk !== undefined);
  assert.deepEqual([now.holds, now.why, now.change, now.harm], ['now', 'money', 'write it in one go', 'money']);
  assert.equal(linesOf(run.asked()).filter(line => line === `- Settle first: ${RISK}`).length, 1, run.asked().question);
  assert.equal(Object.keys(run.points()).length, 1);
});

test('a cause given to points that share nothing still shows every wording under More details', t => {
  const run = checked(t, { risks: [LOST, { ...LOST, risk: BACKUP }] });
  ok(run.verdict([{ finding: 3, holds: null, cause: CAUSE }, { point: LOSES, holds: null, cause: CAUSE }, { point: nameOf(BACKUP), holds: null, cause: CAUSE }]));
  run.end();
  const asked = run.asked();
  assert.equal(linesOf(asked).length, 1, asked.question);
  for (const words of [RISK, BACKUP, REWORDED]) assert.ok(asked.more_details.includes(words), words);
});

test('a name that is no open point is refused, also one closed while the check ran, and the list without it is taken', t => {
  const run = checked(t);
  const first = { finding: 3, holds: null };
  assert.match(run.verdict([first, { point: 'nowhere', holds: null }]).stderr, /open_points\[1\]\.point: the run has no open point nowhere, or it was closed since: leave this entry out/);
  const entry = { point: LOSES, holds: null, cause: CAUSE };
  ok(write(run, { node_summaries: { draft: { decisions: [{ decision: 'Accept the risk and list it', chosen: ['accept-risk'], by: 'operator', question_id: 'draft-findings-lost', question: `${RISK} \u2014 how should it be settled?`, answer: 'Accept the risk and list it' }] } } }));
  assert.equal(isOpen(run.of(RISK)), false);
  assert.match(run.verdict([first, entry]).stderr, /the run has no open point point-\S+, or it was closed since: leave this entry out/);
  ok(run.verdict([first]));
  run.end();
  assert.equal(isOpen(run.of(RISK)), false);
  // Closed after the verdict was taken, it stays closed and nothing is in the way.
  const late = checked(t);
  ok(late.verdict([first, entry]));
  ok(write(late, { node_summaries: { draft: { risks: [{ ...LOST, tag: 'resolved', proof: 'the lock is there and its test passes' }] } } }));
  late.end();
  assert.equal(isOpen(late.of(RISK)), false);
});

test('a question that holds the words of all closes all, one with the words of one closes that one', t => {
  for (const [question, left] of [[`1. ${RISK}; 2. ${REWORDED} \u2014 how should it be settled?`, [false, false]], [`${REWORDED} \u2014 how should it be settled?`, [true, false]]]) {
    const run = checked(t);
    ok(run.verdict([{ finding: 3, holds: null, harm: 'data', cause: CAUSE }, { point: LOSES, holds: null, cause: CAUSE }]));
    run.end();
    ok(write(run, { node_summaries: { review: { decisions: [{ decision: 'Accept the risk and list it', chosen: ['accept-risk'], by: 'operator', question_id: 'review-findings-both', question, answer: 'Accept the risk and list it' }] } } }));
    assert.deepEqual(Object.entries(run.points()).sort(([a]) => (a === LOSES ? -1 : 1)).map(([, entries]) => isOpen(entries)), left, question);
  }
});

test('a point already seen stands behind a new one of its cause, and its harm is said there', t => {
  for (const cause of [CAUSE, undefined]) {
    const run = begun(t, { driven: false });
    run.step(1, [{ ...X, harm: 'money', ...(cause ? { cause } : {}) }]);
    run.question('gate-1');
    run.patch({ nodes: { 'gate-1': { status: 'completed' } }, node_summaries: { 'gate-1': { decisions: [{ option: 'go-on' }] } } });
    run.step(2, [{ risk: 'The log is hard to read', tag: 'open', ...(cause ? { cause } : {}) }]);
    const question = run.question('gate-2');
    if (cause) {
      assert.ok(question.includes('- The log is hard to read (1 more point has the same fix, which could harm somebody and is your choice)'), question);
      assert.doesNotMatch(question, /already saw/);
    } else assert.match(question, /1 risk you already saw at an earlier checkpoint/);
  }
});

test('the brief of a check names each marked point still open, and none that is closed', t => {
  const run = checked(t, { risks: [LOST, { ...LOST, risk: BACKUP }], files: { 'app.mjs': 'export const a = 1;\n' } });
  ok(write(run, { node_summaries: { draft: { risks: [LOST, { risk: BACKUP, tag: 'resolved', proof: 'a test now fails on an empty backup' }] } } }));
  const built = ok(verb(['review-brief', `--state=${run.state}`]));
  assert.deepEqual(JSON.parse(fs.readFileSync(built.stdout.trim(), 'utf8')).earlier_points, [{ point: LOSES, risk: RISK }]);
});

// ---------------------------------------------------------------------------
// what a person typed
// ---------------------------------------------------------------------------

const low = words => `${words[0].toLowerCase()}${words.slice(1)}`;
const REFUSAL = `I do not accept the risk that ${low(RISK)}`;
const say = (run, id, question, more = {}, step = 'step-1') => run.patch({ node_summaries: { [step]: { decisions: [typed(question, { question_id: id, ...more })] } } });
const kinds = run => run.points().map(each => each.join(' '));
/** A run at its first checkpoint, the question a session or a driver records for it, and how that is answered. */
function atFirst(t, driven, risks = [X]) {
  const run = begun(t, { driven });
  run.step(1, risks);
  const request = driven ? run.ask('gate-1') : null;
  const question = driven ? request.context.asked_text : run.question('gate-1');
  return { run, question, goOn: () => (driven ? run.answer('gate-1', request) : run.patch({ nodes: { 'gate-1': { status: 'completed' } }, node_summaries: { 'gate-1': { decisions: [{ option: 'go-on' }] } } })) };
}

for (const driven of [true, false]) {
  const where = driven ? 'a driven run' : 'the terminal';

  test(`a person takes an acceptance back in plain words, before and after the checkpoint was answered: ${where}`, t => {
    for (const after of [false, true]) {
      for (const [words, back] of [
        [REFUSAL, true], [`No, I don't accept that ${low(RISK)}.`, true], [`We no longer accept the risk that ${low(RISK)} after all`, true],
        [`${REFUSAL} for now`, false], [`${REFUSAL} unless a lock is added`, false], ['I do not accept the reservation risk', false],
      ]) {
        const { run, question, goOn } = atFirst(t, driven);
        assert.equal(say(run, 'step-1-typed-yes', question), '');
        if (after) { goOn(); run.step(2, []); }
        const note = say(run, 'step-1-typed-no', question, { answer: words });
        assert.equal(kinds(run)[0].endsWith('reopened'), back, `${words}: ${kinds(run)}`);
        if (back) {
          assert.match(note, /is open again: the person took back that they accepted it/);
          assert.doesNotMatch(note, /step-1 |approv|wrong/);
          const asked = run.question(after ? 'gate-2' : 'gate-1');
          assert.ok(asked.includes(`- ${RISK}`), asked);
          assert.doesNotMatch(asked, /wrongly|should not have/);
        } else {
          assert.equal(toldQuestions(note).length, 1, note);
          assert.match(note, /does not plainly take back that they accepted ".*", so it stays accepted/);
        }
      }
    }
  });

  test(`accepted, refused and accepted again, the last word stands, and a list that names the old acceptance changes nothing: ${where}`, t => {
    const { run, question } = atFirst(t, driven);
    say(run, 'step-1-typed-yes', question);
    say(run, 'step-1-typed-no', question, { answer: REFUSAL });
    const note = run.patch({ node_summaries: { 'step-1': { risks: [{ risk: RISK, tag: 'tradeoff', accepted: 'step-1-typed-yes' }] } } });
    assert.ok(kinds(run)[0].endsWith('reopened'), kinds(run)[0]);
    assert.match(note, /stays open: the person took back that they accepted it/);
    say(run, 'step-1-typed-again', question);
    assert.ok(kinds(run)[0].endsWith('accepted'), kinds(run)[0]);
  });

  test(`accepted and refused in one write, the last word stands, and what is said of it is true: ${where}`, t => {
    const both = (run, ...given) => run.patch({ node_summaries: { 'step-1': { decisions: given } } });
    const option = question_id => typed(`${RISK} \u2014 how should it be settled?`, { question_id, decision: 'Accept the risk and list it', answer: 'Accept the risk and list it', chosen: ['accept-risk'] });
    const no = question => typed(question, { question_id: 'step-1-typed-no', answer: REFUSAL });
    const yes = question => typed(question, { question_id: 'step-1-typed-yes' });
    for (const accepts of [yes, () => option('step-1-findings-a')]) {
      const { run, question } = atFirst(t, driven);
      const note = both(run, accepts(question), no(question));
      assert.ok(isOpen(Object.values(run.doc().points)[0]), kinds(run)[0]);
      assert.match(note, /^"Two commands .*" stays open: the person accepted it under step-1-(?:typed-yes|findings-a) and took that back under step-1-typed-no$/);
      assert.ok(run.question('gate-1').includes(`- ${RISK}`));
      assert.doesNotMatch(run.question('gate-1'), /You accepted/);
      // Said again by the next write, the answers are no news and change nothing.
      assert.equal(both(run, accepts(question), no(question)), '');
      assert.ok(isOpen(Object.values(run.doc().points)[0]), kinds(run)[0]);

      const back = atFirst(t, driven);
      assert.equal(both(back.run, no(back.question), accepts(back.question)), '');
      assert.ok(kinds(back.run)[0].endsWith('accepted'), kinds(back.run)[0]);
      assert.match(back.run.question('gate-1'), /You accepted/);
    }
    // In doubt it stays accepted and is asked about, and only where the doubt came last.
    const doubting = question => typed(question, { question_id: 'step-1-typed-no', answer: `${REFUSAL} for now` });
    for (const last of [true, false]) {
      const { run, question } = atFirst(t, driven);
      const given = [yes(question), doubting(question)];
      const note = both(run, ...(last ? given : given.reverse()));
      assert.ok(kinds(run)[0].endsWith('accepted'), kinds(run)[0]);
      assert.equal(/does not plainly take back that they accepted/.test(note), last, note);
      assert.equal(toldQuestions(note).length, last ? 1 : 0, note);
    }
    // Said of the words the person read, also where the same write changes them.
    for (const more of [{}, { risk: `${RISK} of a guest` }]) {
      const { run, question } = atFirst(t, driven);
      say(run, 'step-1-typed-yes', question);
      const note = run.patch({ node_summaries: { 'step-1': { risks: [{ ...X, ...more, point: Object.keys(run.doc().points)[0] }], decisions: [no(question)] } } });
      assert.ok(isOpen(Object.values(run.doc().points)[0]), kinds(run)[0]);
      assert.equal(toldQuestions(note).length, 0, note);
    }
    // First listed in the same write, it is no other risk.
    const run = begun(t, { driven });
    const asked = `${RISK} \u2014 do you accept it?`;
    run.step(1, [X], { decisions: [option('step-1-findings-a'), no(asked)] });
    assert.ok(isOpen(Object.values(run.doc().points)[0]), kinds(run)[0]);
  });

  test(`a harmful risk sent as accepted under the answer about a finding is a risk of its own and asked about: ${where}`, t => {
    const LEAK = 'The export leaks the notes of every customer';
    const given = { decision: 'Accept the risk and list it', answer: 'Accept the risk and list it', chosen: ['accept-risk'], by: 'operator', actor: { kind: 'person', id: 'Lee' }, question_id: 'review-findings-3', question: `${REWORDED} \u2014 how should it be settled?` };
    const finding = { risk: REWORDED, tag: 'tradeoff', point: 'finding-3', accepted: 'review-findings-3' };
    const leak = { risk: LEAK, tag: 'tradeoff', harm: 'access', accepted: 'review-findings-3' };
    for (const [what, risks, name] of [
      ['without a name', [finding, leak], nameOf(LEAK)],
      ['with a name of its own', [finding, { ...leak, point: 'export-leak' }], nameOf(LEAK)],
      ['the finding left out of the list', [leak], nameOf(LEAK)],
      ['before the finding', [leak, finding], nameOf(LEAK)],
    ]) {
      const run = checked(t, { risks: [], driven });
      ok(run.verdict([{ finding: 3, holds: null, harm: 'data' }]));
      const note = run.end({ decisions: [given], risks });
      const asked = run.asked();
      assert.deepEqual(Object.fromEntries(Object.entries(run.points()).map(([each, entries]) => [each, isOpen(entries)])), { 'finding-3': false, [name]: true }, what);
      assert.deepEqual(linesOf(asked), [`- ${LEAK}`], what);
      assert.match(asked.question, new RegExp(`You accepted "${REWORDED}"`), what);
      assert.ok(JSON.stringify(readDashboard(run)).includes(LEAK), what);
      const told = toldQuestions(note).filter(({ question }) => question.includes(LEAK));
      assert.equal(told.length, 1, `${what}: ${note}`);
      ok(write(run, { node_summaries: { review: { decisions: [given, { ...given, question_id: told[0].id, question: told[0].question }] } } }));
      assert.equal(isOpen(run.points()[name]), false, `${what}: asked as told, it is accepted`);
    }
    // An ordinary acceptance of the finding still counts, listed or not.
    for (const risks of [[finding], [{ ...finding, point: undefined }], [{ risk: REWORDED, tag: 'tradeoff', harm: 'data', accepted: 'review-findings-3' }], []]) {
      const run = checked(t, { risks: [], driven });
      ok(run.verdict([{ finding: 3, holds: null, harm: 'data' }]));
      run.end({ decisions: [given], risks: risks.map(each => JSON.parse(JSON.stringify(each))) });
      assert.deepEqual(Object.entries(run.points()).map(([each, entries]) => [each, isOpen(entries)]), [['finding-3', false]], JSON.stringify(risks));
      assert.deepEqual(linesOf(run.asked()), []);
    }
  });

  test(`a refusal beside an acceptance of another risk changes neither, and both are asked about in words that are right for them: ${where}`, t => {
    const Y = { ...X, risk: BACKUP };
    for (const accepted of [true, false]) {
      const { run, question } = atFirst(t, driven, [X, Y]);
      if (accepted) say(run, 'step-1-typed-yes', question);
      const before = kinds(run).map(each => each.split(' ').at(-1));
      const note = say(run, 'step-1-typed-mixed', question, { answer: `I don't accept the risk that ${low(RISK)}, but I accept the risk that ${low(BACKUP)}` });
      assert.deepEqual(kinds(run).map(each => each.replace(/ answer$/, '').split(' ').at(-1)), before, note);
      assert.equal(toldQuestions(note).length, 2, note);
      assert.equal(new RegExp(`take back that they accepted "${RISK}`).test(note), accepted, note);
      assert.equal(new RegExp(`plainly accept "${RISK}`).test(note), !accepted, note);
      assert.match(note, new RegExp(`plainly accept "${BACKUP}`));
    }
  });

  test(`what only a person can say: a refusal by somebody else, of an open risk, or of one of two that begin alike: ${where}`, t => {
    for (const more of [{ by: 'run' }, { actor: { kind: 'coordinator', id: 'c' } }, { unread: true }]) {
      const { run, question } = atFirst(t, driven);
      say(run, 'step-1-typed-yes', question);
      say(run, 'step-1-typed-no', question, { answer: REFUSAL, ...more });
      assert.ok(kinds(run)[0].endsWith('accepted'), JSON.stringify(more));
    }
    const open = atFirst(t, driven);
    assert.equal(say(open.run, 'step-1-typed-no', open.question, { answer: REFUSAL }), '', 'it is open anyway');
    const longer = { ...X, risk: `${RISK} of a guest` };
    const two = atFirst(t, driven, [X, longer]);
    say(two.run, 'step-1-typed-yes', two.question, { answer: `I accept the risk that ${low(longer.risk)}` });
    say(two.run, 'step-1-typed-no', two.question, { answer: REFUSAL });
    assert.deepEqual(kinds(two.run).map(each => each.split(' ').at(-1)), ['raised', 'accepted'], 'the longer one was not named');
  });

  test(`"the risk" alone takes back only what a question of the step's own was about: ${where}`, t => {
    for (const [asked, back] of [[`${RISK} \u2014 do you still accept it?`, true], ['Step 1 is done. Go on?', false]]) {
      const { run, question } = atFirst(t, driven);
      say(run, 'step-1-typed-yes', question);
      say(run, 'step-1-own', asked, { answer: 'I do not accept the risk' });
      assert.equal(kinds(run)[0].endsWith('reopened'), back, `${asked}: ${kinds(run)}`);
    }
    // What the checkpoint says was accepted there is no question about it.
    const { run, question } = atFirst(t, driven);
    say(run, 'step-1-typed-yes', question);
    for (const asked of [run.question('gate-1'), run.question('gate-1').replace(/\s+/g, ' ')]) {
      say(run, 'step-1-own', asked, { answer: 'I do not accept the risk' });
      say(run, 'step-1-note', asked, { decision: 'Rename the file', answer: 'Go on, but rename the file' });
      assert.ok(kinds(run)[0].endsWith('accepted'), kinds(run)[0]);
    }
  });

  test(`a risk that says something is not accepted is accepted in those words: ${where}`, t => {
    const words = 'The form does not accept a name with an accent';
    const { run, question } = atFirst(t, driven, [{ ...X, risk: words }]);
    assert.equal(say(run, 'step-1-typed-yes', question, { answer: `I accept the risk that ${low(words)}` }), '');
    assert.ok(kinds(run)[0].endsWith('accepted'));
    assert.equal(say(run, 'step-1-typed-more', question, { answer: `I accept the risk that ${low(words)}` }), '');
    say(run, 'step-1-typed-no', question, { answer: `I don't accept the risk that ${low(words)}` });
    assert.ok(kinds(run)[0].endsWith('reopened'));
  });

  test(`a late sentence is told once, of the one risk it says: ${where}`, t => {
    const near = { ...X, risk: 'A reservation is lost when two members share a name' };
    for (const asked of [null, 'Step 1 is done. Go on?', `Given that ${low(RISK)}, go on?`]) {
      const { run, question, goOn } = atFirst(t, driven, [X, near]);
      goOn();
      const note = say(run, 'step-1-typed-late', asked ?? question);
      assert.equal(toldQuestions(note).length, 1, note);
      assert.match(note, new RegExp(`recorded after the checkpoint had its answer, so it accepts nothing and "${RISK}`));
      assert.equal(note.includes(near.risk), false, note);
    }
    // In time it counts, under the checkpoint's question.
    const { run, question } = atFirst(t, driven, [X, near]);
    assert.equal(say(run, 'step-1-typed-in-time', question), '');
    assert.ok(kinds(run)[0].endsWith('accepted'));
  });

  test(`an answer that holds the word "accept" and no risk prints nothing, and the point is listed at the next checkpoint: ${where}`, t => {
    for (const asked of ['How do reservations arrive?', `Given that ${low(RISK)}, accept reservations by mail or not?`]) {
      const { run, goOn } = atFirst(t, driven);
      assert.equal(say(run, 'step-1-mail', asked, { answer: 'Accept reservations by mail' }), '');
      goOn();
      run.step(2, []);
      assert.match(run.question('gate-2'), /Two commands run|1 risk you already saw/);
    }
    const { run, question, goOn } = atFirst(t, driven);
    goOn();
    assert.equal(say(run, 'step-1-mail', 'How do reservations arrive?', { answer: 'Accept reservations by mail' }), '');
    run.step(2, []);
    assert.match(run.question('gate-2'), /1 risk you already saw/);
    assert.equal(toldQuestions(say(run, 'step-1-typed-late', question, { answer: 'I accept the reservation risk for now' })).length, 1);
  });

  test(`seven points of one cause are asked about once each: ${where}`, t => {
    const many = Array.from({ length: 7 }, (_each, at) => ({ ...X, risk: `Case ${at + 1} ${'loses what the member wrote in the form '.repeat(6)}at ${at + 1}`, cause: 'one lock' }));
    const { run } = atFirst(t, driven, many);
    const note = run.patch({ node_summaries: { 'step-1': { risks: many.map(({ risk }) => ({ risk, tag: 'tradeoff' })) } } });
    const cases = toldQuestions(note).map(({ question }) => [...new Set(question.match(/Case \d/g))]);
    assert.ok(cases.length <= 3, JSON.stringify(cases));
    assert.equal(new Set(cases.flat()).size, 7);
    assert.equal(cases.flat().length, 7, JSON.stringify(cases));
    // In a later write none of these was asked yet, so each may be named again.
    assert.ok(toldQuestions(run.patch({ node_summaries: { 'step-1': { risks: many.map(({ risk }) => ({ risk, tag: 'followup' })) } } })).length > 0);
  });

  test(`an item that follows a doubtful sentence as a trade-off prints no second question: ${where}`, t => {
    const { run, question } = atFirst(t, driven);
    assert.equal(toldQuestions(say(run, 'step-1-typed-doubt', question, { answer: 'I accept the reservation risk for now' })).length, 1);
    const note = run.patch({ node_summaries: { 'step-1': { risks: [{ risk: RISK, tag: 'tradeoff' }] } } });
    assert.deepEqual(toldQuestions(note), []);
    assert.match(note, /stays open until the person answers the question printed for it/);
  });

  test(`the next checkpoint says once which harmful risk was accepted: ${where}`, t => {
    const { run, question, goOn } = atFirst(t, driven, [X, { ...X, risk: BACKUP }]);
    say(run, 'step-1-typed-yes', question);
    assert.ok(run.question('gate-1').split('\n').includes(`You accepted "${RISK}".`), run.question('gate-1'));
    goOn();
    run.step(2, []);
    assert.doesNotMatch(run.question('gate-2'), /You accepted/);
    const four = [RISK, BACKUP, 'A guest sees the prices', 'The mail goes out twice'];
    const more = atFirst(t, driven, four.map(risk => ({ ...X, risk })));
    more.run.patch({ node_summaries: { 'step-1': { decisions: four.map((risk, at) => typed(`${risk} \u2014 how should it be settled?`, { question_id: `step-1-findings-${at}`, answer: 'Accept the risk and list it', chosen: ['accept-risk'] })) } } });
    assert.match(more.run.question('gate-1'), /^You accepted "[^"]+", "[^"]+" and 2 more, under More details\.$/m);
  });

  test(`a minus before a number is part of the risk: ${where}`, t => {
    for (const [risk, other] of [['The balance can be -5', 'the balance can be 5'], ['The balance can be 5', 'the balance can be -5']]) {
      const { run, question } = atFirst(t, driven, [{ ...X, risk }]);
      say(run, 'step-1-typed-other', question, { answer: `I accept the risk that ${other}` });
      assert.equal(kinds(run)[0].endsWith('accepted'), false, risk);
      say(run, 'step-1-typed-own', question, { answer: `I accept the risk that ${low(risk)}` });
      assert.ok(kinds(run)[0].endsWith('accepted'), risk);
    }
    const { run, question } = atFirst(t, driven, [{ ...X, risk: 'Orders of 3-5 books are lost' }]);
    say(run, 'step-1-typed-range', question, { answer: 'I accept the risk that orders of 3-5 books are lost' });
    assert.ok(kinds(run)[0].endsWith('accepted'), 'a range holds no minus');
  });
}

test('two risks a driver cannot tell apart are told of once, with what helps, and never asked about', t => {
  const twins = [{ ...X, risk: withHome('A run wipes ~/.config') }, { ...X, risk: 'A run wipes ~/.config' }];
  const { run } = atFirst(t, true, twins);
  const note = say(run, 'step-1-findings-one', 'A run wipes ~/.config \u2014 how should it be settled?', { answer: 'Accept the risk and list it', chosen: ['accept-risk'] });
  assert.deepEqual(toldQuestions(note), []);
  assert.equal(note.match(/with ~ for the home folder its question reads the same as that of/g)?.length, 1, note);
  run.patch({ node_summaries: { 'step-1': { risks: [{ ...twins[0], point: pointName(twins[0]), risk: 'A run wipes the settings of the user who starts it' }, twins[1]] } } });
  say(run, 'step-1-findings-two', 'A run wipes ~/.config \u2014 how should it be settled?', { answer: 'Accept the risk and list it', chosen: ['accept-risk'] });
  assert.deepEqual(kinds(run).map(each => each.endsWith('accepted')), [false, true]);
});

test('an acceptance no person is recorded for counts for nothing: the same id stays so, a new one counts', t => {
  // At the terminal one that names nobody is the person's own.
  for (const [driven, actor] of [[true, undefined], [true, { kind: 'coordinator', id: 'c' }], [false, { kind: 'coordinator', id: 'c' }]]) {
    const { run, question } = atFirst(t, driven);
    const first = say(run, 'step-1-typed-e', question, { actor });
    const TOLD = /what was typed under step-1-typed-e on step-1 accepts nothing, since it was not recorded as a person's answer\. If a person gave it, send it again under a new id, with its actor/;
    assert.match(first, TOLD);
    assert.equal(say(run, 'step-1-typed-e', question, { actor }), '', 'the same list once more');
    assert.match(say(run, 'step-1-typed-e', question), TOLD);
    assert.equal(kinds(run)[0].includes('accepted'), false);
    assert.equal(say(run, 'step-1-typed-new', question), '');
    assert.ok(kinds(run)[0].endsWith('accepted'));
  }
});
