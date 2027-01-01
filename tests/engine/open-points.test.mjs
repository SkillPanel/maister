import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, freeze, readState, scratch, verb, write } from '../helpers.mjs';

// The check says with its verdict what each open point holds up. The engine
// checks that while the check can still put it right, puts it on the step's
// risks itself, and lists a point no risk names: a session that copies nothing
// loses nothing.

const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const issue = (id, extra = {}) => ({ id, severity: 'info', source: 'code_risk', description: `Finding number ${id}`, fixable: true, risky: false, fixed: false, ...extra });
const ISSUES = [issue(1), issue(2, { fixed: true }), issue(4)];
const NEVER_TRIED = 'The real package and a real send were never tried';
const PACKAGE = 'the package cannot be installed here';
const POINTS = [
  { finding: 1, holds: 'next', why: 'not-seen', settled_by: 'person', cause: PACKAGE },
  { finding: 4, holds: 'now', why: 'customer', settled_by: 'ai', cause: 'the exit code is not read' },
  { risk: NEVER_TRIED, holds: 'next', why: 'not-seen', settled_by: 'person', cause: PACKAGE },
];
const VERDICT = { result: 'verdict', verdict: 'passed_with_issues', report_path: 'verification/implementation-verification.md' };

function ok(result) {
  assert.equal(result.code, 0, result.stderr);
  return result;
}
const saidBy = ({ stdout, stderr }) => stdout + stderr;
const result = (run, points) => verb(['runner-result', `--state=${run.state}`, '--node=draft'], { ...VERDICT, ...(points === undefined ? {} : { open_points: points }) });

/** A run whose first step ran the check and recorded `issues`. */
function checking(t, issues = ISSUES) {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  ok(write(run, { nodes: { draft: { status: 'running' } } }));
  ok(write(run, { verification_context: { node: 'draft', cycle: 1, issues_found: issues } }));
  return run;
}
const close = (run, risks, summary = {}, patch = {}) => ok(write(run, {
  nodes: { draft: { status: 'completed', values: { needs_figures: false } } },
  node_summaries: { draft: { summary: 'Checked.', ...(risks === undefined ? {} : { risks }), ...summary } }, ...patch,
}));
function closed(t, { points = POINTS, risks, issues, summary } = {}) {
  const run = checking(t, issues);
  if (points !== null) ok(result(run, points));
  return Object.assign(run, { said: saidBy(close(run, risks, summary)) });
}
const risksOf = run => readState(run).node_summaries.draft.risks ?? [];
const open = run => risksOf(run).filter(risk => risk.tag === 'open').map(risk => [risk.point, risk.holds ?? null]);
const named = (run, words) => risksOf(run).find(risk => risk.risk === words);

test('a verdict that says nothing of an open issue is refused by its number, and null says it can\'t be told', t => {
  const run = checking(t);
  for (const [points, why] of [
    [undefined, /at open_points: it says nothing of the open issues 1, 4: give each an entry/],
    [[{ finding: 1, holds: 'next' }], /says nothing of the open issue 4/],
  ]) {
    const refused = result(run, points);
    assert.equal(refused.code, 1);
    assert.match(refused.stderr, /^runner-result-invalid: /);
    assert.match(refused.stderr, why);
    assert.equal(fs.existsSync(path.join(run.dir, 'verification/runner-result.json')), false);
  }
  ok(result(run, [{ finding: 1, holds: null }, { finding: 4 }]));
  const clean = checking(t, [issue(2, { fixed: true })]);
  ok(result(clean, undefined));
});

test('each fault of an entry is refused at its place, with what it should be', t => {
  const run = checking(t, [issue(1), issue(2, { fixed: true })]);
  const first = { finding: 1, holds: 'next' };
  for (const [entry, why] of [
    [{ finding: 1, holds: 'soon' }, /at open_points\[0\]\.holds: it is one of now, next, or null/],
    [{ finding: 1, holds: 'now', why: 'untested' }, /open_points\[0\]\.why: it is one of not-seen, customer/],
    [{ finding: 1, settled_by: 'team' }, /open_points\[0\]\.settled_by: it is one of ai, person/],
    [{ finding: 1, cause: 'two\nlines' }, /open_points\[0\]\.cause: it is one line/],
    [{ finding: '1', holds: 'now' }, /open_points\[0\]\.finding: it is an issue's number/],
    [{ finding: 1, risk: 'both', holds: 'now' }, /open_points\[0\]: an entry names one of/],
    [{ holds: 'now' }, /open_points\[0\]: an entry names one of/],
    [{ finding: 1, accepted: 'draft-findings-a', holds: 'now' }, /open_points\[0\]\.accepted: it is the id of the question/],
    [{ finding: 1, accepted: true }, /open_points\[0\]\.accepted: it is the id of the question/],
    [{ finding: 1, accepted: 'draft-findings-a' }, /open_points\[0\]\.accepted: the step records no person's answer to draft-findings-a/],
    [{ finding: 1, weight: 3 }, /open_points\[0\]\.weight: an entry holds only/],
  ]) assert.match(result(run, [entry]).stderr, why, JSON.stringify(entry));
  for (const [entry, why] of [
    [{ finding: 2, holds: 'now' }, /open_points\[1\]\.finding: issue 2 is fixed/],
    [{ finding: 9, holds: 'now' }, /open_points\[1\]\.finding: the check recorded no issue 9/],
    [{ finding: 1, holds: 'now' }, /open_points\[1\]\.finding: an earlier entry already speaks of it/],
    [{ risk: 'Nobody saw it', holds: 'next' }, /open_points\[1\]\.why: a point that is no issue says why/],
    [{ first: 'first-2', holds: null }, /open_points\[1\]\.first: the first run has no open point first-2/],
  ]) assert.match(result(run, [first, entry]).stderr, why, JSON.stringify(entry));
});

test('a session that copies nothing loses nothing: each point is listed with what it holds up, in the check\'s words, and one note names them', t => {
  const run = closed(t);
  assert.deepEqual(risksOf(run).map(({ risk, tag, holds, why, settled_by: by }) => [risk, tag, holds, why, by]), [
    ['Finding number 1', 'open', 'next', 'not-seen', 'person'], ['Finding number 4', 'open', 'now', 'customer', 'ai'], [NEVER_TRIED, 'open', 'next', 'not-seen', 'person'],
  ]);
  const [stuck, key, tried] = risksOf(run);
  assert.equal(stuck.cause, tried.cause, 'one cause, word for word');
  assert.match(key.cause, /^cause-the-exit-code-is-not-read-[0-9a-f]{8}$/);
  assert.equal((run.said.match(/added to draft's items/g) ?? []).length, 1);
  assert.match(run.said, /\(finding-1\).*\(finding-4\).*\(point-the-real-package[^)]*\)/);
  assert.match(run.said, /note: 3 of the 3 open points of draft say what they hold up/);
});

test('a risk that names the point takes what the check said and keeps its own words and fix, also by the name of a point that is no issue', t => {
  const run = checking(t);
  ok(result(run, POINTS));
  // The name `runner-step` prints for the step, sent before any write recorded it.
  const name = named(closed(t), NEVER_TRIED).point;
  const said = saidBy(close(run, [
    { risk: 'Every text may read as refused', tag: 'open', point: 'finding-4', change: 'read the exit code', holds: 'next', why: 'money' },
    { risk: 'The run hangs', tag: 'open', point: 'finding-1' }, { risk: 'No real send yet', tag: 'open', point: name },
  ]));
  assert.deepEqual(open(run), [['finding-4', 'now'], ['finding-1', 'next'], [name, 'next']]);
  const [key] = risksOf(run);
  assert.deepEqual([key.risk, key.change, key.why], ['Every text may read as refused', 'read the exit code', 'customer']);
  assert.doesNotMatch(said, /added to|has not recorded/);
});

test('naming the point later makes two one, and a write that sends no risks changes none', t => {
  const run = closed(t, { risks: [{ risk: 'This finding: a wrong key reads as refused', tag: 'open' }] });
  assert.equal(open(run).length, 4);
  assert.match(run.said, /note: 3 of the 4 open points of draft/);
  ok(write(run, { node_summaries: { draft: { risks: [{ risk: 'This finding: a wrong key reads as refused', tag: 'open', point: 'finding-4' }] } } }));
  assert.deepEqual(open(run).map(([, holds]) => holds), ['now', 'next', 'next']);
  ok(write(run, { node_summaries: { draft: { headline: 'Checked.' } } }));
  assert.equal(risksOf(run).length, 3);
});

test('what the check could not tell leaves the session\'s own, and is counted', t => {
  const run = closed(t, { points: [{ finding: 1, holds: null }, { finding: 4, holds: null }], risks: [{ risk: 'Mine', tag: 'open', point: 'finding-4', holds: 'now' }] });
  assert.deepEqual(open(run), [['finding-4', 'now'], ['finding-1', null]]);
  assert.match(run.said, /note: 1 of the 2 open points of draft says what it holds up/);
});

test('a check that ended with no verdict adds nothing, and says that none of its points says what it holds up', t => {
  const risks = [{ risk: 'One', tag: 'open', point: 'finding-1' }, { risk: 'Two', tag: 'open' }, { risk: 'Later', tag: 'followup' }];
  const run = closed(t, { points: null, risks });
  assert.deepEqual(risksOf(run).map(risk => [risk.risk, risk.holds]), [['One', undefined], ['Two', undefined], ['Later', undefined]]);
  assert.match(run.said, /note: none of the 2 open points of draft say what they hold up/);
  const quiet = closed(t, { points: null, risks: [] });
  assert.doesNotMatch(quiet.said, /open points? of draft/);
});

test('a point the check leaves open with a mark stays open whatever the session calls it, with a note', t => {
  const issues = [issue(1), issue(4, { severity: 'critical' })];
  for (const tag of ['followup', 'resolved', 'tradeoff', 'later']) {
    const step = tag === 'later' ? { step: 'publish' } : {};
    const run = reviewing(t, issues);
    ok(run.verdict([{ finding: 1, holds: 'now' }, { finding: 4, holds: 'next' }]));
    const said = run.end({ risks: [{ risk: 'One', tag, point: 'finding-1', ...step }, { risk: 'Four', tag, point: 'finding-4', ...step }] });
    assert.deepEqual(run.risks(), [['finding-1', 'open'], ['finding-4', 'open']], tag);
    assert.match(said, new RegExp(`\\(finding-1\\) is open on review, not ${tag}: the check leaves it open and says what it holds up`));
    assert.match(run.gate(), /Settle first: One/);
  }
  // One that can wait for a later step of the run stays that step's.
  const later = reviewing(t, [issue(1)]);
  ok(later.verdict([{ finding: 1, holds: 'next' }]));
  later.end({ risks: [{ risk: 'One', tag: 'later', step: 'publish', point: 'finding-1' }] });
  assert.deepEqual(later.risks(), [['finding-1', 'later']]);
});

test('what a step said before the check ended does not settle what the check leaves open', t => {
  const run = reviewing(t, [issue(4)]);
  ok(write(run, { node_summaries: { draft: { risks: [{ risk: 'Four was put right', tag: 'resolved', point: 'finding-4' }] } } }));
  ok(run.verdict([{ finding: 4, holds: 'now' }]));
  run.end({ risks: [] });
  assert.deepEqual(run.risks(), [['finding-4', 'open']]);
});

test('a host\'s answer accepts nothing', t => {
  const run = reviewing(t, [issue(4)]);
  const patch = accepting('Finding number 4 — how should it be settled?');
  Object.assign(patch.node_summaries.review.decisions[0], { actor: { kind: 'host', id: 'copilot' }, answered_by: 'copilot' });
  ok(write(run, patch));
  assert.equal(run.verdict([{ finding: 4, accepted: ASKED }]).code, 1);
  ok(run.verdict([{ finding: 4, holds: 'now' }]));
  run.end({});
  assert.deepEqual(run.risks(), [['finding-4', 'open']]);
});

test('a marked point that is gone by silence when the step runs again is named', t => {
  const run = reviewing(t, []);
  ok(run.verdict([POINTS[2]]));
  run.end({});
  ok(verb(['gate-revise', `--state=${run.state}`, '--node=review-approval', '--option=send-back'], { note: 'Again' }));
  close(run);
  ok(write(run, { nodes: { review: { status: 'running' } } }));
  ok(write(run, { verification_context: { node: 'review', cycle: 2, issues_found: [] } }));
  ok(run.verdict([]));
  assert.match(run.end({ risks: [] }), /review no longer lists "The real package and a real send were never tried" \(point-[^)]*\), open with what it holds up when it ran before/);
});

test('a point fixed, left for later, taken or accepted since is not brought back', t => {
  const settled = closed(t, { points: [{ finding: 1, holds: null }, { finding: 4, holds: null }, POINTS[2]], risks: [
    { risk: 'Wrong keys wait', tag: 'followup', point: 'finding-4' }, { risk: 'Finding number 1', tag: 'tradeoff' },
  ] });
  assert.deepEqual(open(settled).map(([, holds]) => holds), ['next'], 'only the point that is no issue');
  const accepted = closed(t, { summary: { decisions: [{ decision: 'Accept the risk', by: 'operator', question_id: 'draft-findings-4', question: 'Finding number 4?', answer: 'Accept the risk' }] } });
  assert.equal(open(accepted).some(([point]) => point === 'finding-4'), false);
  // Fixed in the very write that closes the step.
  const run = checking(t);
  ok(result(run, POINTS));
  close(run, undefined, {}, { verification_context: { node: 'draft', cycle: 1, issues_found: [issue(1, { fixed: true }), issue(4)] } });
  assert.deepEqual(open(run).map(([point]) => point).filter(point => point.startsWith('finding-')), ['finding-4']);
});

const ASKED = 'draft-findings-key-check';
const accepting = (question, by = 'operator') => ({ node_summaries: { review: { decisions: [{ decision: 'Accept the risk and list it', chosen: ['accept-risk'], by, question_id: ASKED, question, answer: 'Accept the risk and list it' }] } } });
/** The step the approval waits on, running its check with `issues` recorded, and a review brief unless `brief` is false. */
function reviewing(t, issues, { brief = true } = {}) {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  close(run);
  ok(write(run, { nodes: { review: { status: 'running' } } }));
  ok(write(run, { verification_context: { node: 'review', cycle: 1, issues_found: issues } }));
  if (brief) {
    fs.mkdirSync(path.join(run.dir, 'verification'), { recursive: true });
    fs.writeFileSync(path.join(run.dir, 'verification/review-brief-1.json'), '{}');
  }
  return Object.assign(run, {
    verdict: points => verb(['runner-result', `--state=${run.state}`, '--node=review'], { ...VERDICT, open_points: points }),
    end: summary => saidBy(ok(write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.', ...summary } } }))),
    gate: (...flags) => ok(verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', ...flags])).stdout,
    risks: () => (readState(run).node_summaries.review.risks ?? []).map(risk => [risk.point, risk.tag]),
  });
}
/** Every form a person or a driver is asked from, each of which holds `line`, or not. */
function everyForm(run, line, holds = true) {
  const forms = { plain: run.gate(), driver: run.gate('--oneline'), checkpoint: JSON.parse(run.gate('--checkpoint')).check_notes?.join(' ') ?? '' };
  for (const picker of ['rich', 'plain']) {
    const asked = JSON.parse(run.gate('--json', `--picker=${picker}`));
    Object.assign(forms, { [picker]: asked.question, [`${picker} details`]: asked.more_details });
  }
  for (const [form, text] of Object.entries(forms)) assert.equal(text.replaceAll('"', "'").includes(line.replaceAll('"', "'")), holds, `${form}: ${text}`);
}

test('one answer that accepts two issues lists both as trade-offs, and the question names the one it did not', t => {
  const run = reviewing(t, [issue(1), issue(4)]);
  const both = [{ finding: 1, accepted: ASKED }, { finding: 4, accepted: ASKED }];
  ok(write(run, accepting('Finding number 1 — how should it be settled?', 'default')));
  assert.equal(run.verdict(both).code, 1, 'nobody answered');
  ok(write(run, accepting('Finding number 1 — how should it be settled?', 'run')));
  assert.equal(run.verdict(both).code, 1, 'the run answered itself');
  ok(write(run, accepting('Finding number 1 — how should it be settled?')));
  ok(run.verdict(both));
  run.end({ risks: [{ risk: 'Keys are not checked: accepted', tag: 'tradeoff', point: 'finding-1' }] });
  assert.deepEqual(run.risks(), [['finding-1', 'tradeoff'], ['finding-4', 'tradeoff']]);
  everyForm(run, 'Also listed as accepted, by the answer to "Finding number 1": Finding number 4.');
});

test('a critical issue is accepted only by an answer to a question that names it, whatever the session lists', t => {
  const issues = [issue(1), issue(4, { severity: 'critical' })];
  const run = reviewing(t, issues);
  ok(write(run, accepting('Finding number 1 — how should it be settled?')));
  assert.match(run.verdict([{ finding: 1, accepted: ASKED }, { finding: 4, accepted: ASKED }]).stderr, /issue 4 is critical, and the question answered does not name it/);
  ok(run.verdict([{ finding: 1, accepted: ASKED }, { finding: 4, holds: 'now' }]));
  const said = run.end({ risks: [{ risk: 'Accepted too', tag: 'tradeoff', point: 'finding-4' }] });
  // Issue 1 was accepted by name, and no risk of the step says so: it is added as accepted.
  assert.deepEqual(run.risks(), [['finding-4', 'open'], ['finding-1', 'tradeoff']]);
  assert.match(said, /\(finding-4\) is open on review, not tradeoff: the check leaves it open and it is critical/);
  everyForm(run, 'Also listed as accepted', false);

  const named = reviewing(t, issues);
  ok(write(named, accepting('Finding number 4 — how should it be settled?')));
  ok(named.verdict([{ finding: 1, holds: null }, { finding: 4, accepted: ASKED }]));
  named.end({ risks: [{ risk: 'Accepted', tag: 'tradeoff', point: 'finding-4' }] });
  assert.deepEqual(named.risks(), [['finding-4', 'tradeoff'], ['finding-1', 'open']]);
});

/** One recorded answer of a person to a question of the check. */
const answered = (question_id, question, answer, extra = {}) => ({ decision: answer, by: 'operator', question_id, question: `${question} — how should it be settled?`, answer, chosen: [/^Accept/.test(answer) ? 'accept-risk' : 'option-1'], ...extra });
const TAKEN = 'Accept the risk and list it';
const FIRST = '2026-01-05T10:00:00Z';
const LATER = '2026-01-05T11:00:00Z';
const answers = (run, ...decisions) => ok(write(run, { node_summaries: { review: { decisions } } }));
const CRITICAL = (id, description) => issue(id, { severity: 'critical', description });

test('a question names an issue by its whole title: not by a longer number, nor by a longer title that holds it', t => {
  const issues = [CRITICAL(1, 'Finding 1'), CRITICAL(2, 'Keys are not checked')];
  const both = [{ finding: 1, holds: 'now' }, { finding: 2, holds: 'now' }];
  for (const [question, one, two] of [
    ['Finding 14', false, false],
    ['Finding 1', true, false],
    ['Finding 1.', true, false],
    ['Keys are not checked on save', false, false],
    ['Admin keys are not checked', false, false],
    ['Keys are not checked, so a save fails', false, false],
    ['The check found "Keys are not checked"', false, true],
    ['Finding 1; Keys are not checked', true, true],
  ]) {
    const run = reviewing(t, issues);
    answers(run, answered(ASKED, question, TAKEN));
    for (const [index, names] of [one, two].entries()) {
      const points = both.map((point, at) => (at === index ? { finding: point.finding, accepted: ASKED } : point));
      assert.equal(run.verdict(points).code, names ? 0 : 1, `${question} for issue ${index + 1}`);
    }
  }
});

test('a title of two sentences is not taken for the shorter issue it begins with', t => {
  const issues = [CRITICAL(1, 'Keys are not checked'), CRITICAL(2, 'Keys are not checked. A save then fails')];
  const run = reviewing(t, issues);
  answers(run, answered(ASKED, 'Keys are not checked. A save then fails', TAKEN));
  assert.match(run.verdict([{ finding: 1, accepted: ASKED }, { finding: 2, accepted: ASKED }]).stderr, /issue 1 is critical, and the question answered does not name it/);
  ok(run.verdict([{ finding: 1, holds: 'now' }, { finding: 2, accepted: ASKED }]));
});

test('the latest answer about an issue stands, under either question\'s id', t => {
  const SECOND = 'draft-findings-again';
  const first = answered(ASKED, 'Finding number 4', TAKEN, { at: FIRST });
  const back = answered(SECOND, 'Finding number 4', 'Fix it now', { at: LATER });
  for (const severity of ['critical', 'warning']) {
    const run = reviewing(t, [issue(4, { severity })]);
    answers(run, first, back);
    const refused = run.verdict([{ finding: 4, accepted: ASKED }]);
    assert.equal(refused.code, 1);
    assert.match(refused.stderr, /issue 4 was answered again later, under draft-findings-again, and not accepted, so it stays open: say what it holds up instead/);
    // Written in the other order, the time still tells.
    const turned = reviewing(t, [issue(4, { severity })]);
    answers(turned, back, first);
    assert.equal(turned.verdict([{ finding: 4, accepted: ASKED }]).code, 1);
    // Accepted again since, it stands again.
    answers(run, first, back, answered('draft-findings-third', 'Finding number 4', TAKEN, { at: '2026-01-05T12:00:00Z' }));
    ok(run.verdict([{ finding: 4, accepted: ASKED }]));
  }
  const same = reviewing(t, [issue(4)]);
  answers(same, first, answered(ASKED, 'The same matter in other words', 'Fix it now', { at: LATER, round: 2 }));
  assert.match(same.verdict([{ finding: 4, accepted: ASKED }]).stderr, /answered again later, under draft-findings-key-check/);
});

test('a later answer that names no issue takes nothing back, for a critical issue too', t => {
  const run = reviewing(t, [CRITICAL(1, 'Keys are not checked'), issue(2), issue(3)]);
  answers(run, answered(ASKED, 'Keys are not checked', TAKEN, { at: FIRST }),
    answered('draft-findings-exit', 'Three places skip the exit code', 'Fix it now', { at: LATER, round: 2 }));
  ok(run.verdict([{ finding: 1, accepted: ASKED }, { finding: 2, holds: null }, { finding: 3, holds: null }]));
  run.end({ risks: [{ risk: 'Keys: accepted', tag: 'tradeoff', point: 'finding-1' }] });
  assert.deepEqual(run.risks()[0], ['finding-1', 'tradeoff']);
});

test('an answer that takes an acceptance back after the verdict opens the issue as the step closes', t => {
  const first = answered(ASKED, 'Finding number 4', TAKEN, { at: FIRST });
  const followed = under => `the answer that accepted it was followed by another, under ${under}`;
  for (const severity of ['critical', 'warning']) {
    for (const [later, reason] of [
      [[first, answered('draft-findings-again', 'Finding number 4', 'Fix it now', { at: LATER })], followed('draft-findings-again')],
      [[first, answered(ASKED, 'Finding number 4', 'Fix it now', { at: LATER, round: 2 })], followed(ASKED)],
      [[answered(ASKED, 'Finding number 4', 'Fix it now', { at: LATER })], `the answer under ${ASKED} does not accept it any more`],
    ]) {
      for (const risks of [[{ risk: 'Accepted', tag: 'tradeoff', point: 'finding-4' }], undefined]) {
        const run = reviewing(t, [issue(4, { severity })]);
        answers(run, first);
        ok(run.verdict([{ finding: 4, accepted: ASKED }]));
        answers(run, ...later);
        const said = run.end(risks === undefined ? {} : { risks });
        assert.deepEqual(run.risks(), [['finding-4', 'open']], `${severity}: ${reason}`);
        if (risks !== undefined) assert.ok(said.includes(`(finding-4) is open on review, not tradeoff: ${reason}`), said);
      }
    }
  }
});

test('of two issues with one title, only an answer under the same question takes an acceptance back', t => {
  const TITLE = 'Keys are not checked';
  for (const severity of ['critical', 'warning']) {
    for (const at of [FIRST, LATER]) {
      const run = reviewing(t, [issue(1, { severity, description: TITLE }), issue(2, { severity, description: TITLE })]);
      const pair = [answered(ASKED, TITLE, TAKEN, { at: FIRST }), answered('draft-findings-other', TITLE, 'Fix it now', { at })];
      answers(run, ...pair);
      ok(run.verdict([{ finding: 1, accepted: ASKED }, { finding: 2, holds: 'now' }]));
      run.end();
      assert.deepEqual(run.risks(), [['finding-1', 'tradeoff'], ['finding-2', 'open']]);
    }
    const back = reviewing(t, [issue(1, { severity, description: TITLE }), issue(2, { severity, description: TITLE })]);
    answers(back, answered(ASKED, TITLE, TAKEN, { at: FIRST }), answered(ASKED, TITLE, 'Fix it now', { at: LATER, round: 2 }));
    assert.equal(back.verdict([{ finding: 1, accepted: ASKED }, { finding: 2, holds: 'now' }]).code, 1);
  }
});

test('a later answer confirms, takes back, or is the person\'s own words for the check to read', t => {
  const words = answer => ({ answer, chosen: undefined });
  for (const [what, later, critical, warning] of [
    ['the accepting option, under no findings question', { id: 'draft-followup', chosen: ['accept-risk'], answer: 'Leave it on the list' }, true, true],
    ['nothing but the acceptance, in words', { id: 'draft-followup', ...words('accept the risk.') }, true, true],
    ['words that begin with accept and say more', { id: 'draft-followup', ...words('Accept, as before') }, false, true],
    ['another option', { id: 'draft-followup', chosen: ['yes'], answer: 'Yes, open a ticket' }, false, false],
    ['the recommended option, recorded without its id', { id: 'draft-followup', ...words('Fix it now'), as_recommended: true }, false, false],
    ['own words', { id: 'draft-findings-again', ...words('I still accept it, ship it') }, false, true],
    ['own words under the same question', { id: ASKED, round: 2, ...words('Leave as it is') }, false, true],
  ]) {
    for (const [severity, stands] of [['critical', critical], ['warning', warning]]) {
      const run = reviewing(t, [issue(4, { severity })]);
      const { id, ...extra } = later;
      const second = answered(id, 'Finding number 4', later.answer, { at: LATER, ...extra });
      if (second.chosen === undefined) delete second.chosen;
      answers(run, answered(ASKED, 'Finding number 4', TAKEN, { at: FIRST }), second);
      assert.equal(run.verdict([{ finding: 4, accepted: ASKED }]).code, stands ? 0 : 1, `${what}, ${severity}`);
    }
  }
  // Own words after an acceptance was taken back do not bring it back.
  const run = reviewing(t, [issue(4)]);
  const own = answered(ASKED, 'Finding number 4', 'As you like', { at: '2026-01-05T12:00:00Z', round: 3 });
  delete own.chosen;
  answers(run, answered(ASKED, 'Finding number 4', TAKEN, { at: FIRST }), answered(ASKED, 'Finding number 4', 'Fix it now', { at: LATER, round: 2 }), own);
  assert.equal(run.verdict([{ finding: 4, accepted: ASKED }]).code, 1);
});

test('an unrelated answer without a time changes nothing about the order of two others', t => {
  const run = reviewing(t, [issue(4)]);
  const port = { decision: 'Port 80', by: 'operator', question_id: 'review-port', question: 'Which port?', answer: 'Port 80', via: 'driver' };
  answers(run, answered(ASKED, 'Finding number 4', TAKEN, { at: LATER }), port, answered('draft-findings-again', 'Finding number 4', 'Fix it now', { at: FIRST }));
  ok(run.verdict([{ finding: 4, accepted: ASKED }]));
});

test('a question names an issue by its title in the ways a question is written', t => {
  const TITLE = 'Keys are not checked';
  const names = (question, titles = [TITLE, 'Other thing']) => {
    const run = reviewing(t, titles.map((title, index) => CRITICAL(index + 1, title)));
    answers(run, { ...answered(ASKED, '', TAKEN), question });
    return run.verdict(titles.map((_, index) => (index === 0 ? { finding: 1, accepted: ASKED } : { finding: index + 1, holds: 'now' }))).code === 0;
  };
  for (const question of [`Issue 1: ${TITLE}`, `Finding 1 — ${TITLE}`, `Critical: ${TITLE}`, `${TITLE} (src/a.js:3)`, `${TITLE} [src/a.js]`, `${TITLE} — accept the risk?`,
    `${TITLE} - accept the risk?`, `${TITLE}: what now?`, `The check found \`${TITLE}\``, `**${TITLE}** — how should it be settled?`, `**${TITLE}.** What now?`, `${TITLE}.; Other thing.`]) assert.ok(names(question), question);
  for (const question of [`${TITLE}, Other thing`, `${TITLE} and Other thing`, `Admin ${TITLE.toLowerCase()}: what now?`, `${TITLE}-out: what now?`]) assert.ok(!names(question), question);
  assert.ok(names('Is it safe?; Other thing', ['Is it safe?', 'Other thing']));
  assert.ok(names('Other thing.; Is it safe?; more', ['Is it safe?', 'Other thing']));
  // The longer title is read first, wherever it stands.
  assert.ok(!names('Parser: keys are not checked — accept the risk?', [TITLE, 'Parser: keys are not checked']));
  assert.ok(!names('The admin parser: keys are not checked, again', [TITLE, 'Parser: keys are not checked']));
});

test('a check that ended without its verdict says so in every form with what it had recorded, and nothing is recommended', t => {
  const line = 'The check ended without its verdict; it had recorded 5 open issues: Finding number 1; Finding number 3; Finding number 4; and 2 more.';
  const issues = [issue(1), issue(2, { fixed: true }), issue(3), issue(4), issue(5), issue(6)];
  const run = reviewing(t, issues);
  assert.match(run.end({}), /the checkpoint after review says: The check ended without its verdict/);
  everyForm(run, line);
  const { option, withheld } = JSON.parse(run.gate('--checkpoint')).recommended;
  assert.deepEqual([option, withheld], [null, 'unfinished']);
  // A later word on the step keeps it, and a patch cannot set it.
  ok(write(run, { node_summaries: { review: { headline: 'All fine.', check_notes: [] } } }));
  everyForm(run, line);

  for (const quiet of [reviewing(t, issues, { brief: false }), reviewing(t, [issue(2, { fixed: true })])]) {
    quiet.end({});
    everyForm(quiet, 'ended without its verdict', false);
  }
});

test('a step run again with no risks sent drops what was fixed and takes this check\'s word for the rest', t => {
  const run = closed(t);
  ok(write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.' } } }));
  ok(verb(['gate-revise', `--state=${run.state}`, '--node=review-approval', '--option=send-back'], { note: 'Again' }));
  ok(write(run, { nodes: { draft: { status: 'running' } } }));
  ok(write(run, { verification_context: { node: 'draft', cycle: 2, issues_found: [issue(1, { fixed: true }), issue(4)] } }));
  ok(result(run, [{ finding: 4, holds: null }]));
  close(run);
  assert.deepEqual(open(run).slice(0, 1), [['finding-4', null]]);
  assert.equal(risksOf(run).some(risk => risk.point === 'finding-1'), false);
  assert.equal(risksOf(run).length, 2, 'a point that is no issue stays until a step says otherwise');
});

test('a point an earlier step left for the check takes what the check says of it', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  close(run, [{ risk: NEVER_TRIED, tag: 'later', step: 'review' }]);
  ok(write(run, { nodes: { review: { status: 'running' } } }));
  ok(write(run, { verification_context: { node: 'review', cycle: 1, issues_found: [] } }));
  ok(verb(['runner-result', `--state=${run.state}`, '--node=review'], { ...VERDICT, open_points: [POINTS[2]] }));
  const said = saidBy(ok(write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.' } } })));
  const { risks } = readState(run).node_summaries.review;
  assert.deepEqual(risks.map(risk => [risk.risk, risk.tag, risk.holds]), [[NEVER_TRIED, 'open', 'next']]);
  assert.doesNotMatch(said, /without a word/);
});

test('a risk sent as text keeps its words, and so does a value that is no list', t => {
  const points = [{ finding: 1 }, { finding: 4 }, { risk: 'Nobody opened the page', holds: 'next', why: 'customer' }];
  for (const sent of ['Nobody opened the page', 'open: Nobody opened the page']) {
    const run = closed(t, { points, risks: [sent] });
    assert.equal(risksOf(run).length, 3);
    assert.deepEqual([named(run, 'Nobody opened the page').tag, named(run, 'Nobody opened the page').holds], ['open', 'next']);
  }
  assert.ok(JSON.stringify(risksOf(closed(t, { points, risks: 'Nobody looked' }))).includes('Nobody looked'));
});

test('a verdict of an earlier attempt or an earlier cycle is not used', t => {
  const run = closed(t, { risks: [] });
  ok(write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.' } } }));
  ok(verb(['gate-revise', `--state=${run.state}`, '--node=review-approval', '--option=send-back'], { note: 'Again' }));
  assert.doesNotMatch(saidBy(close(run, [])), /added to/);
  const later = checking(t);
  ok(result(later, POINTS));
  ok(write(later, { verification_context: { node: 'draft', cycle: 2, issues_found: ISSUES } }));
  assert.doesNotMatch(saidBy(close(later, [])), /added to/);
});

test('a step that completes before its summary gets the points with it', t => {
  const run = checking(t);
  ok(result(run, POINTS));
  ok(write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } } }));
  ok(write(run, { node_summaries: { draft: { summary: 'Checked.' } } }));
  assert.equal(open(run).length, 3);
});

test('a verdict file that does not read, and a step that ran no check, change nothing', t => {
  const run = checking(t);
  fs.mkdirSync(path.join(run.dir, 'verification'), { recursive: true });
  for (const text of ['{', JSON.stringify({ node: 'draft', attempt: 1, cycle: 1, ...VERDICT, open_points: [{ finding: 1, holds: 'soon' }] })]) fs.writeFileSync(path.join(run.dir, 'verification/runner-result.json'), text);
  close(run, [{ risk: 'One', tag: 'open' }]);
  assert.equal(risksOf(run).length, 1);
  ok(write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.', risks: [{ risk: 'Other', tag: 'open' }] } } }));
  assert.equal(readState(run).node_summaries.review.risks.length, 1);
});

// A check that cannot list the changed files may have missed some, and says so.

const UNLISTED = 'Git could not list which files changed (index file smaller than expected), so the check may have missed some.';

/** The run of `reviewing` with the briefs its cycles were given, the last one the cycle that closes it. */
function briefed(t, briefs, issues = []) {
  const run = reviewing(t, issues, { brief: false });
  fs.mkdirSync(path.join(run.dir, 'verification'), { recursive: true });
  briefs.forEach((brief, index) => fs.writeFileSync(path.join(run.dir, `verification/review-brief-${index + 1}.json`), JSON.stringify(brief)));
  ok(write(run, { verification_context: { node: 'review', cycle: briefs.length, issues_found: issues } }));
  ok(run.verdict([]));
  return run;
}
const BLIND = { mode: 'full', changed: null, unlisted: 'index file smaller than expected' };
const SEEING = { mode: 'full', changed: [] };
const NARROW = { mode: 'recheck', changed: [] };

test('a check for which git could not list the changed files says so in every form, and recommends what it did', t => {
  const run = briefed(t, [BLIND]);
  assert.ok(run.end().includes(`the checkpoint after review says: ${UNLISTED}`));
  assert.deepEqual(readState(run).node_summaries.review.check_notes, [{ kind: 'unlisted', text: UNLISTED }]);
  everyForm(run, UNLISTED);
  const seeing = briefed(t, [SEEING]);
  seeing.end();
  assert.equal(readState(seeing).node_summaries.review.check_notes, undefined);
  everyForm(seeing, 'Git could not list', false);
  const recommended = each => JSON.parse(each.gate('--checkpoint')).recommended;
  assert.deepEqual(recommended(run), recommended(seeing));
});

test('the last full review tells: a narrow re-check after it changes nothing, a full one that lists them clears it', t => {
  for (const [briefs, says] of [[[BLIND, NARROW], true], [[BLIND, SEEING], false], [[SEEING, BLIND, NARROW], true], [[SEEING, { ...NARROW, ...BLIND, mode: 'recheck' }], false]]) {
    const run = briefed(t, briefs);
    run.end();
    everyForm(run, UNLISTED, says);
  }
});

test('a check whose brief could not be built says it had no list of the changed files', t => {
  const without = 'The check had no list of which files changed, so it may have missed some.';
  // No brief at all, then none for the narrow re-check after a brief that lists them.
  for (const [briefs, cycle, says] of [[[], 2, true], [[SEEING], 2, false]]) {
    const run = briefed(t, briefs);
    ok(write(run, { verification_context: { node: 'review', cycle, issues_found: [] } }));
    ok(run.verdict([]));
    run.end();
    assert.deepEqual(readState(run).node_summaries.review.check_notes, says ? [{ kind: 'unlisted', text: without }] : undefined);
    everyForm(run, without, says);
  }
});

test('a check without its verdict still says what git could not list', t => {
  const run = reviewing(t, [issue(4)]);
  fs.writeFileSync(path.join(run.dir, 'verification/review-brief-1.json'), JSON.stringify(BLIND));
  run.end();
  assert.deepEqual(readState(run).node_summaries.review.check_notes.map(each => each.kind), ['unlisted', 'no_verdict']);
});

test('a fix that gives only the number of its issue is recorded with the words of that issue', t => {
  const run = reviewing(t, [issue(1, { fixed: true }), issue(4, { fixed: true })]);
  ok(run.verdict([]));
  run.end({ fixes_applied: [{ finding: 1, change: 'Checked the key' }, { finding: 'finding-4', change: 'Checked it twice' }, { finding: 9, change: 'No such issue' }, { finding: 'The key was not checked', change: 'Checked' }] });
  assert.deepEqual(readState(run).node_summaries.review.fixes_applied.map(fix => fix.finding), ['Finding number 1', 'Finding number 4', 9, 'The key was not checked']);
  assert.match(JSON.parse(run.gate('--json')).question, /Finding number 1 → Checked the key/);
});

/** The checked step accepted, its approval answered with the send-back, and the step running again with `issues`. */
function sentBack(t, decision, issues) {
  const run = reviewing(t, issues);
  answers(run, decision);
  ok(run.verdict(issues.map(({ id }) => ({ finding: id, accepted: ASKED }))));
  run.end({ risks: issues.map(({ id }) => ({ risk: `Left as it is, ${id}`, tag: 'tradeoff', point: `finding-${id}` })) });
  everyForm(run, 'no longer counts', false);
  ok(verb(['gate-revise', `--state=${run.state}`, '--node=review-approval', '--option=send-back'], { note: 'Say more in the draft' }));
  close(run);
  ok(write(run, { nodes: { review: { status: 'running' } } }));
  ok(write(run, { verification_context: { node: 'review', cycle: 2, issues_found: issues } }));
  return run;
}
const ENDED = 'Before the step was sent back you accepted: Finding number 1. That answer no longer counts: it is open again and needs your answer.';
const NAMED = answered(ASKED, 'Finding number 1', TAKEN, { at: FIRST });

test('an acceptance given before the step was sent back is refused in a verdict, and the next question names the issue it was for', t => {
  const run = sentBack(t, answered(ASKED, 'Finding number 1; Finding number 4', TAKEN, { at: FIRST }), [issue(1), issue(4)]);
  const refused = run.verdict([{ finding: 1, accepted: ASKED }, { finding: 4, accepted: ASKED }]);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /the answer under draft-findings-key-check accepted a risk before the step was sent back, so it accepts nothing now: say what issue 1 holds up instead/);
  ok(write(run, { verification_context: { node: 'review', cycle: 2, issues_found: [issue(1), issue(4, { fixed: true }), issue(9)] } }));
  ok(run.verdict([{ finding: 1, holds: 'next', why: 'customer' }, { finding: 9, holds: null }]));
  const said = run.end({ risks: [] });
  assert.ok(said.includes(`${ENDED} Before the checkpoint, ask the person "Finding number 1 — how should it be settled?" under the id review-findings-finding-1, with accept-risk among its options`), said);
  everyForm(run, ENDED);
  everyForm(run, 'You made 1 choice', false);
  everyForm(run, 'Also listed as accepted', false);
});

test('an ended acceptance is told only of an issue its question names, still open and not answered again', t => {
  const quiet = (label, decision, issues, { again = [], points, found = issues }) => {
    const run = sentBack(t, decision, issues);
    if (again.length) answers(run, ...again);
    ok(write(run, { verification_context: { node: 'review', cycle: 2, issues_found: found } }));
    ok(run.verdict(points));
    const said = run.end({ risks: [] });
    assert.ok(!said.includes('no longer counts'), `${label}: ${said}`);
    everyForm(run, 'no longer counts', false);
    return run;
  };
  const group = answered(ASKED, 'How many may wait', TAKEN, { at: FIRST });
  const both = [issue(1), issue(4)];
  const fixed = both.map(({ id }) => issue(id, { fixed: true }));
  const open = [{ finding: 1, holds: null }];
  quiet('a group accepted again', group, both, { again: [answered('draft-findings-again', 'May these wait', TAKEN, { at: LATER })], points: both.map(({ id }) => ({ finding: id, accepted: 'draft-findings-again' })) });
  quiet('a named issue in a group answered again', NAMED, [issue(1)], { again: [answered('draft-findings-again', 'May these wait', 'Fix it later', { at: LATER })], points: open });
  quiet('all it covered fixed, another found', group, both, { found: [...fixed, issue(9)], points: [{ finding: 9, holds: null }] });
  quiet('the named one fixed, another found', NAMED, [issue(1)], { found: [issue(1, { fixed: true }), issue(9)], points: [{ finding: 9, holds: null }] });
  quiet('answered again with another option', NAMED, [issue(1)], { again: [answered('draft-findings-again', 'Finding number 1', 'Fix it later', { at: LATER })], points: open });
  // A question that names no issue leaves unsure what it covered: the issue stands among the open risks alone.
  const run = quiet('unsure', group, [issue(1)], { points: open });
  assert.deepEqual(run.risks(), [['finding-1', 'open']]);
});

test('an answer recorded without its attempt is of the first, also with a time ahead of the clock', t => {
  const run = sentBack(t, answered(ASKED, 'Finding number 1', TAKEN, { at: '2099-01-01T00:00:00Z' }), [issue(1)]);
  const refused = run.verdict([{ finding: 1, accepted: ASKED }]);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /accepted a risk before the step was sent back, so it accepts nothing now/);
  ok(run.verdict([{ finding: 1, holds: null }]));
  run.end({ risks: [] });
  assert.deepEqual(run.risks(), [['finding-1', 'open']]);
  everyForm(run, ENDED);
});

test('a choice that accepted a risk before the step was sent back says so wherever the choices are listed, and one of the attempt now does not', t => {
  const LABEL = '(before the step was sent back)';
  const own = { recommended: 'Remove the limit', as_recommended: false, decision: 'The limit stays and is listed as an accepted tradeoff.' };
  const group = answered(ASKED, 'Should only three members wait', TAKEN, { at: FIRST, ...own });
  const run = sentBack(t, group, [issue(1)]);
  ok(run.verdict([{ finding: 1, holds: null }]));
  run.end({ risks: [] });
  const line = `1 differs from the recommendation: The limit stays and is listed as an accepted tradeoff ${LABEL}.`;
  for (const profile of ['rich', 'plain']) {
    const said = JSON.parse(run.gate('--json', `--picker=${profile}`));
    assert.ok(said.question.includes(`You made 1 choice; ${line}`), said.question);
    assert.ok(said.question.length <= 1800);
    assert.ok(said.more_details.includes(`${TAKEN} ${LABEL} (recommended: Remove the limit)`), said.more_details);
  }
  // The checkpoint a driver's request carries holds the answer as recorded.
  assert.deepEqual(JSON.parse(run.gate('--checkpoint')).decisions.operator.not_recommended.map(each => [each.decision, each.answer]), [[own.decision, TAKEN]]);
  assert.ok(!run.gate('--checkpoint').includes(LABEL));

  // Accepted again in the same words, it is listed once, as the answer of the attempt now.
  const again = sentBack(t, group, [issue(1)]);
  answers(again, { ...group, at: LATER });
  ok(again.verdict([{ finding: 1, accepted: ASKED }]));
  again.end({ risks: [] });
  assert.match(JSON.parse(again.gate('--json')).question, /You made 1 choice; .* listed as an accepted tradeoff\.$/m);
  everyForm(again, LABEL, false);

  const now = reviewing(t, [issue(1)]);
  answers(now, group);
  ok(now.verdict([{ finding: 1, accepted: ASKED }]));
  now.end({ risks: [] });
  assert.match(JSON.parse(now.gate('--json')).question, /listed as an accepted tradeoff\.$/m);
  everyForm(now, LABEL, false);
});
