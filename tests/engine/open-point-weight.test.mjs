import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { detailsPicker, richPicker } from '../../plugins/maister/skills/workflow-engine/scripts/lib/checkpoint.mjs';
import { FIXTURES, OPERATOR, ROOT, freeze, readDashboard, readState, scratch, verb, write } from '../helpers.mjs';

// An open point may say what it holds up. The checkpoint lists what must be
// settled first and says points one fix settles once. No point is left out,
// and a field that breaks a rule is dropped with a note.

const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const ISSUES = [
  { id: 1, severity: 'critical', source: 'code_risk', description: 'The export loses rows on a timeout', fixable: true, risky: true, fixed: false },
  { id: 2, severity: 'warning', source: 'simplicity', description: 'The initials rule is copied a third time', fixable: true, risky: false, fixed: false },
  { id: 3, severity: 'info', source: 'simplicity', description: 'The phone hook stands beside another hook', fixable: true, risky: false, fixed: false },
  { id: 4, severity: 'info', source: 'simplicity', description: 'The label carries a value nobody shows', fixable: true, risky: false, fixed: false },
];
const LOSES = { risk: 'The export loses rows', tag: 'open', change: 'retry the export', point: 'finding-1', holds: 'now' };
const UNSEEN = { risk: 'Nobody has opened the page on a phone', tag: 'open', holds: 'next', why: 'not-seen' };
const PLAIN = { risk: 'The wording differs from the guide', tag: 'open' };
const INITIALS = { risk: 'A third copy of the initials rule', tag: 'open', change: 'use the shared one', point: 'finding-2', holds: 'next' };
const HOOK = { risk: 'A second phone hook', tag: 'open', point: 'finding-3' };
const LABEL = { risk: 'The label holds an unused value', tag: 'open', point: 'finding-4' };

function ok(result) {
  assert.equal(result.code, 0, result.stderr);
  return result;
}

/** A run whose first step closed with `risks`, beside the check's `issues`; `said` is what the write printed. */
function closed(t, risks, issues = ISSUES) {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  if (issues) ok(write(run, { verification_context: { issues_found: issues } }));
  const { stdout, stderr } = ok(write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Drafted the document.', headline: 'Drafted the document.', risks } } }));
  return Object.assign(run, { said: stdout + stderr });
}
const review = (run, risks) => { ok(write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed the draft.', ...(risks ? { risks } : {}) } } })); return run; };
const atFirst = (t, risks, issues) => review(closed(t, risks, issues));
function atLast(run, risks) {
  ok(write(run, { nodes: { 'review-approval': { status: 'completed' } }, node_summaries: { 'review-approval': { decisions: [{ decision: 'Publish', by: 'operator', option: 'publish-draft', answered_by: OPERATOR, via: 'terminal' }] } } }));
  ok(write(run, { nodes: { 'side-note': { status: 'completed' } }, node_summaries: { 'side-note': { summary: 'Noted.' } } }));
  ok(write(run, { nodes: { publish: { status: 'completed' } }, node_summaries: { publish: { summary: 'Published.', ...(risks ? { risks } : {}) } } }));
  return run;
}
const shownOf = run => JSON.parse(out(run, 'review-approval', '--checkpoint'));
const changed = (id, keys) => ISSUES.map(issue => (issue.id === id ? { ...issue, ...keys } : issue));

const recorded = (run, node = 'draft') => readState(run).node_summaries[node].risks;
const out = (run, node, ...flags) => ok(verb(['gate-brief', `--state=${run.state}`, `--node=${node}`, ...flags])).stdout;
const asked = (run, node = 'review-approval', profile = 'rich') => JSON.parse(out(run, node, '--json', `--picker=${profile}`)).question;
const details = (run, node = 'review-approval') => out(run, node, '--ask', '--details');
const json = (run, form, node = 'review-approval') => JSON.parse(out(run, node, form));
/** The part of a question that tells of the open points. */
function told(question) {
  const lines = question.split('\n');
  const at = lines.findIndex(line => line.startsWith('Open risks'));
  if (at < 0) return [];
  const rest = lines.slice(at + 1).findIndex(line => !line.startsWith('- '));
  return lines.slice(at, rest < 0 ? undefined : at + 1 + rest);
}

// ---------------------------------------------------------------------------
// what the writer takes
// ---------------------------------------------------------------------------

test('a field that breaks a rule is dropped with a note that says why, and the write lands', t => {
  const cases = [
    [{ ...INITIALS, holds: 'later' }, 'holds', 'dropped holds "later" of node_summaries.draft.risks[0]: it is none of now, next'],
    [{ ...UNSEEN, why: 'untested', holds: undefined }, 'why', 'dropped why "untested" of node_summaries.draft.risks[0]: it is none of not-seen, customer, data, access, money, no-cause'],
    [{ ...UNSEEN, settled_by: 'team' }, 'settled_by', 'dropped settled_by "team" of node_summaries.draft.risks[0]: it is none of ai, person'],
    [{ ...INITIALS, holds: ['now'] }, 'holds', 'dropped holds ["now"] of node_summaries.draft.risks[0]: it is none of now, next'],
    [{ ...PLAIN, holds: 'now' }, 'holds', 'it names no finding of the check, so it needs a why: not-seen, customer, data, access, money or no-cause'],
    [{ ...PLAIN, holds: 'next' }, 'holds', 'it names no finding of the check, so it needs a why: not-seen, customer, data, access, money or no-cause'],
    [{ ...PLAIN, cause: 'cause-old-1a2b3c4d' }, 'cause', 'this run has not recorded that cause; send the shared cause in words'],
  ];
  for (const [sent, field, note] of cases) {
    const run = closed(t, [JSON.parse(JSON.stringify(sent))]);
    assert.ok(run.said.includes('note: dropped ') && run.said.includes(note), `${note}\n${run.said}`);
    const [held] = recorded(run);
    assert.equal(Object.hasOwn(held, field), false, note);
    assert.equal(held.risk, sent.risk);
  }
});

test('a stop, another tag and a choice say nothing of what they hold up', t => {
  const why = 'only an open risk that is no choice says what it holds up';
  const choice = { risk: 'Which plan should see it?', tag: 'open', ways: ['Free — everyone sees it', 'Paid — only payers do'] };
  for (const item of [{ risk: 'The export loses rows', tag: 'stop' }, { risk: 'The export loses rows', tag: 'tradeoff' }, choice]) {
    const run = closed(t, [{ ...item, holds: 'now', settled_by: 'ai' }]);
    assert.ok(run.said.includes(`note: dropped holds "now", settled_by "ai" of node_summaries.draft.risks[0]: ${why}`), run.said);
    assert.equal(['holds', 'why', 'settled_by', 'cause'].some(key => Object.hasOwn(recorded(run)[0], key)), false);
  }
});

test('what keeps the rules is recorded as sent, with a why, or on a finding of the check', t => {
  const run = closed(t, [LOSES, { ...UNSEEN, settled_by: 'person' }, INITIALS]);
  assert.doesNotMatch(run.said, /dropped/);
  assert.deepEqual(recorded(run).map(({ holds, why, settled_by: by, point }) => [holds, why, by, point.replace(/^point-.*/, 'point')]),
    [['now', undefined, undefined, 'finding-1'], ['next', 'not-seen', 'person', 'point'], ['next', undefined, undefined, 'finding-2']]);
});

test('a finding is named by a number the check recorded, also in the very write that records it', t => {
  const unknown = closed(t, [{ ...HOOK, point: 'finding-9', holds: 'next' }]);
  assert.match(unknown.said, /names the point "finding-9", which this run has not recorded/);
  assert.match(recorded(unknown)[0].point, /^point-a-second-phone-hook-/);
  assert.equal(Object.hasOwn(recorded(unknown)[0], 'holds'), false);
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  ok(write(run, { verification_context: { issues_found: ISSUES }, nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Drafted.', risks: [{ ...HOOK, holds: 'next' }] } } }));
  assert.deepEqual([recorded(run)[0].point, recorded(run)[0].holds], ['finding-3', 'next']);
});

test('the same cause in words is one name, other words are two, and a recorded name stands', t => {
  const run = closed(t, [{ ...PLAIN, cause: 'The package cannot be installed here' }, { ...UNSEEN, cause: 'the package  cannot be installed here.' }, { ...HOOK, cause: 'No browser' }]);
  const [one, two, three] = recorded(run).map(each => each.cause);
  assert.match(one, /^cause-the-package-cannot-be-installed-here-[0-9a-f]{8}$|^cause-the-package-cannot-be-[a-z-]*[0-9a-f]{8}$/);
  assert.equal(two, one);
  assert.notEqual(three, one);
  review(run, [{ risk: 'The guide cannot be tried', tag: 'open', cause: one }]);
  assert.equal(recorded(run, 'review')[0].cause, one);
});

// ---------------------------------------------------------------------------
// the question
// ---------------------------------------------------------------------------

test('the question lists what must be settled first, then what comes next, then what says nothing, and More details in the same order', t => {
  const run = atFirst(t, [PLAIN, UNSEEN, LOSES]);
  const lines = ['Open risks:', '- Settle first: The export loses rows', '- Settle before the next step: Nobody has opened the page on a phone', '- The wording differs from the guide'];
  for (const profile of ['rich', 'plain']) assert.deepEqual(told(asked(run, 'review-approval', profile)), lines, profile);
  const more = atFirst(t, [HOOK, PLAIN, INITIALS, UNSEEN, LOSES]);
  assert.equal(told(asked(more))[0], 'Open risks (+2 more under More details):');
  const all = details(more);
  const order = ['- Settle first: The export loses rows → retry the export', '- Settle before the next step: A third copy of the initials rule → use the shared one', '- Settle before the next step: Nobody has opened the page on a phone',
    '- A second phone hook', '- The wording differs from the guide'].map(line => all.indexOf(line));
  assert.ok(order.every((at, index) => at > -1 && (index === 0 || at > order[index - 1])), all);
});

test('a value on no list leaves the point listed whole, whatever its finding is', t => {
  for (const point of ['finding-1', 'finding-3']) {
    const run = atFirst(t, [{ ...HOOK, point, holds: 'later' }]);
    assert.match(run.said, /dropped holds "later"/);
    assert.deepEqual(told(asked(run)), ['Open risks:', '- A second phone hook']);
  }
});

test('three points with one cause take one line, opened by the strongest', t => {
  const cause = 'the package cannot be installed here';
  const run = atFirst(t, [{ ...HOOK, cause }, { ...PLAIN, cause, change: 'install it' }, { ...LOSES, cause }, LABEL]);
  assert.deepEqual(told(asked(run)), ['Open risks:', '- Settle first: The export loses rows (2 more points have the same fix)', '- The label holds an unused value']);
  assert.match(details(run), /- Settle first: The export loses rows → retry the export\n- Same fix: A second phone hook\n- Same fix: The wording differs from the guide → install it\n- The label/);
  const two = atFirst(t, [{ ...UNSEEN, cause }, { ...PLAIN, cause }]);
  assert.deepEqual(told(asked(two)), ['Open risks:', '- Settle before the next step: Nobody has opened the page on a phone (1 more point has the same fix)']);
});

test('a line that stands for other points with one fix says how many of them could harm somebody and which are the person\'s choice', t => {
  const cause = 'one fix';
  const [harmful, choice, both, plain] = [{ harm: 'data' }, { harm: 'none', left: 'choice' }, { harm: 'access', left: 'choice' }, {}];
  const rows = [
    [[harmful], '(1 more point has the same fix, which could harm somebody)'],
    [[choice], '(1 more point has the same fix, which is your choice)'],
    [[both], '(1 more point has the same fix, which could harm somebody and is your choice)'],
    [[harmful, plain], '(2 more points have the same fix, 1 could harm somebody)'],
    [[both, harmful], '(2 more points have the same fix, both could harm somebody, 1 is your choice)'],
    [[choice, choice, plain], '(3 more points have the same fix, 2 are your choice)'],
    [[both, both, both], '(3 more points have the same fix, all could harm somebody, all are your choice)'],
    [[plain], '(1 more point has the same fix)'],
  ];
  for (const [marks, words] of rows) {
    // What the named point could do stands on its own line under More details, and is not counted here.
    const run = atFirst(t, [{ ...LOSES, cause, harm: 'data' }, ...marks.map((mark, index) => ({ risk: `Point ${index + 1} differs`, tag: 'open', cause, ...mark }))]);
    assert.deepEqual(told(asked(run)), ['Open risks:', `- Settle first: The export loses rows ${words}`]);
  }
});

test('what the question has no line for is counted in points', t => {
  const cause = 'one fix';
  const next = ['One fails', 'Two fails', 'Three fails'].map(risk => ({ ...UNSEEN, risk }));
  const run = atFirst(t, [{ ...PLAIN, cause }, { risk: 'Another differs', tag: 'open', cause }, ...next, HOOK]);
  assert.deepEqual(told(asked(run)), ['Open risks (+3 more under More details):', ...next.map(({ risk }) => `- Settle before the next step: ${risk}`)]);
});

test('the same words from two steps are one point, and the stronger word stands', t => {
  const next = { ...HOOK, holds: 'next' };
  for (const [first, second, line] of [
    [next, { ...HOOK, point: undefined, holds: 'now', why: 'access' }, '- Settle first: A second phone hook'],
    [next, { ...HOOK, point: undefined }, '- Settle before the next step: A second phone hook'],
    [HOOK, next, '- Settle before the next step: A second phone hook'],
    [HOOK, HOOK, '- A second phone hook'],
  ]) {
    const run = review(closed(t, [first]), [JSON.parse(JSON.stringify(second))]);
    assert.deepEqual(told(asked(run)), ['Open risks:', line]);
  }
});

test('a crowded question stays within its limit, and lists or counts every point', t => {
  const long = (word, n) => `${word} ${'keeps failing in the nightly export of the finance team and '.repeat(n)}stops`;
  const seen = new Set();
  for (let n = 2; n <= 11; n += 1) {
    const run = atFirst(t, [{ ...UNSEEN, risk: long('Alpha', n) }, { ...UNSEEN, risk: long('Beta', n) }, { ...UNSEEN, risk: long('Gamma', n) }, HOOK, LABEL]);
    for (const profile of ['rich', 'plain']) {
      const question = asked(run, 'review-approval', profile);
      // The labels-only picker draws in a pane that scrolls, and has no limit.
      if (profile === 'rich') assert.ok(question.length <= 1800, `${n}: ${question.length}`);
      const lines = told(question);
      const items = lines.filter(line => line.startsWith('- ')).length;
      const more = Number(/\(\+(\d+) more/.exec(lines[0])?.[1] ?? /^Open risks: (\d+)/.exec(lines[0])?.[1] ?? 0);
      assert.equal(items + more, 5, `${profile} ${n}: every point is listed or counted\n${lines.join('\n')}`);
      seen.add(items);
    }
    const { question: whole } = detailsPicker(shownOf(run), JSON.parse(out(run, 'review-approval', '--json', '--picker=rich')), 'briefs/review-approval.md');
    assert.ok(whole.length <= 1800, `${n}: ${whole.length}`);
    const first = told(asked(run)).filter(line => line.startsWith('- ')).length;
    assert.ok(whole.split('\n').filter(line => line.startsWith('- Settle before')).length >= first, `${n}: it lists what the first asking listed\n${whole}`);
  }
  assert.ok(seen.size > 1, 'the question was crowded in some of these');
});

// ---------------------------------------------------------------------------
// a point to settle first that has no line of its own
// ---------------------------------------------------------------------------

const many = (count, holds, words = '') => Array.from({ length: count }, (_, index) => ({ ...UNSEEN, risk: `${['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'][index]} fails${words}`, holds }));

test('the count beside the heading says how many of the points left over are to be settled first', t => {
  for (const [risks, heading] of [
    [[...many(4, 'now'), PLAIN, HOOK], 'Open risks (+3 more, 1 to settle first, under More details):'],
    [many(5, 'now'), 'Open risks (+2 more, 2 to settle first, under More details):'],
    [[...many(3, 'now'), PLAIN], 'Open risks (+1 more under More details):'],
    [[...many(4, 'next')], 'Open risks (+1 more, 1 before the next step, under More details):'],
    [[...many(4, 'now'), ...many(6, 'next').slice(4)], 'Open risks (+3 more, 1 to settle first, 2 before the next step, under More details):'],
  ]) {
    const run = atFirst(t, risks);
    for (const profile of ['rich', 'plain']) assert.equal(told(asked(run, 'review-approval', profile))[0], heading, profile);
  }
});

test('a question with room for no risk still says how many are to be settled first', t => {
  const wide = ` ${'in the nightly export '.repeat(90)}`.trimEnd();
  for (const [risks, line] of [
    [[...many(1, 'now', wide), PLAIN, HOOK, LABEL], 'Open risks: 4, 1 to settle first, under More details.'],
    [[...many(2, 'now', wide), PLAIN], 'Open risks: 3, 2 to settle first, under More details.'],
    [[...many(2, 'next', wide), PLAIN], 'Open risks: 3, 2 before the next step, under More details.'],
  ]) {
    const run = atFirst(t, risks);
    assert.deepEqual(told(asked(run)), [line]);
    const { question } = detailsPicker(shownOf(run), JSON.parse(out(run, 'review-approval', '--json', '--picker=rich')), 'briefs/review-approval.md');
    assert.ok(question.length <= 1800, `${question.length}`);
  }
});

test('the short count stands only where the words do not fit, and never for a risk', t => {
  const bare = question => question.replace(/, \d (to settle first|before the next step),/, '').replace(/^(Open risks: \d), under/m, '$1 under');
  const forms = [];
  for (let size = 1600; size <= 1650; size += 1) {
    const risk = `${'in the nightly export '.repeat(90)}`.slice(0, size - 1).replace(/ $/, 'x').concat('x');
    const [now, next] = ['now', 'next'].map(holds => {
      // The second never has room, so only the count tells of it.
      return asked(atFirst(t, [{ ...UNSEEN, risk, holds: 'now' }, ...many(1, holds, ` ${'in the nightly export '.repeat(90)}`.trimEnd())]));
    });
    assert.ok(now.length <= 1800, `${size}: ${now.length}`);
    const [heading] = told(now);
    // Listed as many as where no point left over is to be settled first: only the count's own words differ.
    assert.equal(bare(now), bare(next), `${size}`);
    if (!told(now).some(line => line.startsWith('- '))) continue;
    const said = heading.includes(', 1 to settle first,');
    if (!said) assert.ok(now.length + ', 1 to settle first,'.length > 1800, `${size}: there was room for it, ${now.length}`);
    forms.push(said ? 'long' : 'short');
  }
  assert.ok(forms.includes('long') && forms.includes('short'), forms.join());
});

test('the count costs no listed risk its place', t => {
  for (let n = 2; n <= 14; n += 1) {
    const words = ` ${'in the nightly export '.repeat(n)}`.trimEnd();
    // The same words under `next`, whose opening is longer, never list more than under `now`.
    const [now, next] = ['now', 'next'].map(holds => told(asked(atFirst(t, [...many(5, holds, words)]))).filter(line => line.startsWith('- ')).length);
    assert.ok(now >= next, `${n}: ${now} listed, ${next} without the words`);
  }
});

test('the details question points to the file below with the same words', t => {
  const words = ` ${'in the nightly export of the finance team '.repeat(9)}`.trimEnd();
  const seen = new Set();
  for (let n = 2; n <= 6; n += 1) {
    const run = atFirst(t, many(n, 'now', words));
    const { question } = detailsPicker(shownOf(run), JSON.parse(out(run, 'review-approval', '--json', '--picker=rich')), 'briefs/review-approval.md');
    assert.ok(question.length <= 1800);
    assert.doesNotMatch(question, /under More details/);
    const listed = question.split('\n').filter(line => line.startsWith('- Settle first: ')).length;
    const count = n - listed;
    if (count === 0) continue;
    const said = [`(+${count} more, ${count} to settle first, in the file below)`, `Open risks: ${n}, ${n} to settle first, in the file below.`, `Open (${count} more, ${count} to settle first)`].find(text => question.includes(text));
    assert.ok(said, question);
    seen.add(said);
  }
  assert.ok(seen.size > 0);
});

test('the text brief and a driver\'s one line say it too, and a point already seen is not in the question\'s count', t => {
  const run = atFirst(t, [PLAIN, HOOK, LABEL, { risk: 'A slower start', tag: 'tradeoff' }, ...many(10, 'now', ` ${'in the nightly export '.repeat(18)}`.trimEnd())]);
  const text = out(run, 'review-approval');
  const [, more, first] = /Risks \(\+(\d+) more, (\d+) to settle first, in /.exec(text) ?? [];
  assert.equal(Number(first), 10 - (text.match(/- Settle first: /g) ?? []).length, text);
  assert.ok(Number(more) >= Number(first));
  const line = json(run, '--request').context.summary;
  const left = 10 - (line.match(/open \(settle first\): /g) ?? []).length;
  assert.ok(left > 0 && line.includes(`; ${left} more to settle first`), line);
  assert.equal(json(run, '--request').context.checkpoint.risks.open.filter(risk => risk.holds === 'now').length, 10);

  const past = atLast(atFirst(t, many(3, 'now')), [...many(4, 'next').slice(3).map(risk => ({ ...risk, holds: 'now' })), PLAIN]);
  assert.deepEqual(told(asked(past, 'final-approval')), ['Open risks:', '- Settle first: Four fails', '- The wording differs from the guide']);
});

// ---------------------------------------------------------------------------
// a later checkpoint
// ---------------------------------------------------------------------------

test('a point that returns in new words under its finding\'s number is one point', t => {
  const run = review(closed(t, [{ ...HOOK, holds: 'next' }]), [{ ...HOOK, risk: 'The phone hook is still there twice', holds: 'next' }]);
  assert.deepEqual(told(asked(run)), ['Open risks:', '- Settle before the next step: The phone hook is still there twice']);
});

test('a point already seen is listed again once it is to be settled first', t => {
  const past = '1 risk you already saw at an earlier checkpoint, under More details.';
  const same = atLast(atFirst(t, [{ ...HOOK, holds: 'next' }]), [{ ...HOOK, holds: 'next' }]);
  assert.ok(asked(same, 'final-approval').includes(past));
  const now = atLast(atFirst(t, [{ ...HOOK, holds: 'next' }]), [{ ...HOOK, holds: 'now' }]);
  assert.deepEqual(told(asked(now, 'final-approval')), ['Open risks:', '- Settle first: A second phone hook']);
  assert.doesNotMatch(asked(now, 'final-approval'), /you already saw/);
});

test('a point already seen without a mark is listed again once it gets one, and not again when the mark weakens', t => {
  const { holds: _holds, ...bare } = HOOK;
  const marked = atLast(atFirst(t, [bare]), [{ ...bare, holds: 'next' }]);
  assert.deepEqual(told(asked(marked, 'final-approval')), ['Open risks:', '- Settle before the next step: A second phone hook']);
  assert.doesNotMatch(asked(marked, 'final-approval'), /you already saw/);
  for (const later of [{ ...bare, holds: 'next' }, bare]) {
    const weaker = atLast(atFirst(t, [{ ...bare, holds: 'now' }]), [later]);
    assert.match(asked(weaker, 'final-approval'), /1 risk you already saw/);
  }
});

test('a point whose words an earlier question had no room for is not past', t => {
  const wide = n => ` ${'in the nightly export '.repeat(n)}`.trimEnd();
  const none = atLast(atFirst(t, many(3, 'next', wide(90))));
  assert.doesNotMatch(asked(none, 'final-approval'), /you already saw/);
  // Two of four listed there: those two are past, and the others are listed now.
  const run = atFirst(t, many(4, 'next', wide(28)));
  const shown = told(asked(run)).filter(line => line.startsWith('- '));
  assert.ok(shown.length > 0 && shown.length < 3, asked(run));
  const later = asked(atLast(run), 'final-approval');
  assert.match(later, new RegExp(`${shown.length} risks? you already saw`));
  for (const line of shown) assert.equal(later.includes(line), false);
});

test('an open choice asked in place of the checkpoint counts the marked points, and going past it is no reading of them', t => {
  const choice = { risk: 'Which plan should see it?', tag: 'open', ways: ['Free — everyone sees it', 'Paid — only payers do'] };
  const run = atFirst(t, [UNSEEN, { ...LOSES }, PLAIN, choice]);
  for (const profile of ['rich', 'plain']) assert.match(asked(run, 'review-approval', profile), /^Open risks: 3, 1 to settle first, 1 before the next step, under More details\.$/m, profile);
  const later = asked(atLast(run), 'final-approval');
  assert.doesNotMatch(later, /you already saw/);
  assert.deepEqual(told(later).slice(0, 3), ['Open risks:', '- Settle first: The export loses rows', '- Settle before the next step: Nobody has opened the page on a phone']);
  assert.doesNotMatch(asked(atFirst(t, [PLAIN, choice])), /Open risks/, 'unmarked points leave that question as it was');
});

test('the text brief and a driver\'s line count the points before the next step they leave out', t => {
  const run = atFirst(t, [{ risk: 'A slower start', tag: 'tradeoff' }, { risk: 'No undo', tag: 'tradeoff' }, { risk: 'One size', tag: 'tradeoff' }, UNSEEN]);
  assert.match(out(run, 'review-approval'), /- Settle before the next step: Nobody has opened/);
  const line = json(atFirst(t, many(10, 'next', ` ${'in the nightly export '.repeat(18)}`.trimEnd())), '--request').context.summary;
  const left = 10 - (line.match(/open \(before the next step\): /g) ?? []).length;
  assert.ok(left > 0 && line.includes(`; ${left} more before the next step`), line);
});

test('a point joined to another was not read at that checkpoint', t => {
  const cause = 'one fix';
  const joined = atLast(atFirst(t, [{ ...UNSEEN, cause }, { ...PLAIN, cause }]));
  const question = asked(joined, 'final-approval');
  assert.deepEqual(told(question), ['Open risks:', '- The wording differs from the guide (1 more point has the same fix, 1 before the next step)']);
  assert.doesNotMatch(question, /already saw/);
});

test('two points under one finding are past only when both were read', t => {
  const more = ['One fails', 'Two fails', 'Three fails'].map(risk => ({ ...UNSEEN, risk, holds: 'now' }));
  const run = atLast(atFirst(t, [...more.slice(0, 2), { ...HOOK, holds: 'next' }, { ...HOOK, risk: 'The phone hook breaks rotation', holds: 'next' }]));
  assert.ok(told(asked(run, 'final-approval')).includes('- Settle before the next step: The phone hook breaks rotation'), asked(run, 'final-approval'));
});

// ---------------------------------------------------------------------------
// every other place
// ---------------------------------------------------------------------------

test('a driver reads every point singly, in the same order, with the fields and the same words in its one line', t => {
  const run = atFirst(t, [HOOK, PLAIN, { ...UNSEEN, settled_by: 'person' }, LOSES]);
  const request = json(run, '--request');
  assert.deepEqual(request.context.checkpoint.risks.open, json(run, '--checkpoint').risks.open);
  assert.deepEqual(request.context.checkpoint.risks.open.map(({ risk, holds, why, settled_by: by }) => [risk, holds, why, by]), [
    [LOSES.risk, 'now', undefined, undefined], [UNSEEN.risk, 'next', 'not-seen', 'person'], [HOOK.risk, undefined, undefined, undefined], [PLAIN.risk, undefined, undefined, undefined]]);
  const line = request.context.summary;
  const at = ['open (settle first): The export loses rows', 'open (before the next step): Nobody', 'open: A second phone hook', 'open: The wording'].map(text => line.indexOf(text));
  assert.ok(at.every((each, index) => each > -1 && (index === 0 || each > at[index - 1])), line);
  assert.doesNotMatch(JSON.stringify(request), /"stops"|went_past/);
});

const bared = risks => risks.map(({ holds: _holds, why: _why, ...rest }) => rest);
const optionsOf = checkpoint => Object.fromEntries(checkpoint.options.map(option => [option.id, option]));

test('a point for before the next step leaves the recommendation, and the way on says it stays open', t => {
  const risks = [HOOK, PLAIN, UNSEEN, INITIALS];
  const [one, two] = [atFirst(t, risks), atFirst(t, bared(risks))].map(run => json(run, '--checkpoint'));
  assert.equal(one.recommended.option, two.recommended.option);
  assert.equal(one.recommended.reason, 'none of the 4 open items has to be settled before this answer');
  assert.equal(two.recommended.reason, 'none of the 4 open items blocks going on');
  const [marked, bare] = [optionsOf(one), optionsOf(two)];
  assert.equal(marked['publish-draft'].consequence, `${bare['publish-draft'].consequence} Leaves open 2 points to settle before the next step.`);
  for (const id of Object.keys(bare).filter(each => each !== 'publish-draft')) assert.deepEqual(marked[id], bare[id], id);
  assert.equal(one.risks.open.length, two.risks.open.length);
});

test('every form of the question says so on the way on, and none does without such a point', t => {
  const LEAVES = 'Leaves open 1 point to settle before the next step.';
  const [run, bare] = [atFirst(t, [UNSEEN, PLAIN]), atFirst(t, [PLAIN])];
  const wayOn = (each, profile) => JSON.parse(out(each, 'review-approval', '--json', `--picker=${profile}`)).options.find(option => option.id === 'publish-draft');
  assert.ok(wayOn(run, 'rich').description.includes(LEAVES), wayOn(run, 'rich').description);
  assert.ok(wayOn(run, 'plain').label.includes(` — ${LEAVES}`), wayOn(run, 'plain').label);
  for (const profile of ['rich', 'plain']) {
    assert.match(wayOn(run, profile).label, /\(Recommended\)$/);
    assert.doesNotMatch(JSON.stringify(wayOn(bare, profile)), /Leaves open/);
  }
});

test('while a point to settle first is open no way on is recommended, and the way on says why', t => {
  const checkpoint = json(atFirst(t, [HOOK, UNSEEN, LOSES]), '--checkpoint');
  assert.deepEqual(checkpoint.recommended, { option: null, reason: 'a point to settle first is still open: The export loses rows', withheld: 'settle-first' });
  assert.ok(checkpoint.options.every(option => !option.recommended));
  assert.match(optionsOf(checkpoint)['publish-draft'].consequence, / Not recommended: A point to settle first is still open: The export loses rows\.$/);
  assert.doesNotMatch(JSON.stringify(checkpoint.options), /Leaves open/);
  assert.equal(json(atFirst(t, [HOOK, { ...LOSES, tag: 'resolved' }]), '--checkpoint').recommended.option, 'publish-draft');
});

test('a long point to settle first is cut between two words where it is the reason', t => {
  const { reason } = json(atFirst(t, [{ ...LOSES, risk: `The export loses ${'many rows '.repeat(30)}` }]), '--checkpoint').recommended;
  assert.match(reason, /^a point to settle first is still open: "The export loses (many rows )*(many|many rows)…"$/);
  assert.ok(reason.length < 170, reason);
  // One with parts is cut after the last that fits.
  const parts = json(atFirst(t, [{ ...LOSES, risk: `Rows are lost: the export prints "total:" where the spec says so; ${'many rows '.repeat(30)}` }]), '--checkpoint').recommended;
  assert.equal(parts.reason, 'a point to settle first is still open: Rows are lost: the export prints "total:" where the spec says so');
});

test('beside a point to settle first a recommended stop stays, and so does a step\'s advice to go back', t => {
  const stopped = json(atFirst(t, [LOSES, { risk: 'The licence forbids it', tag: 'stop' }]), '--checkpoint');
  assert.equal(optionsOf(stopped)[stopped.recommended.option].effect, 'stop');
  const run = closed(t, [LOSES]);
  ok(write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.', recommends: { option: 'send-back', reason: 'The export has to keep its rows.' } } } }));
  assert.deepEqual(json(run, '--checkpoint').recommended, { option: 'send-back', reason: 'The export has to keep its rows.' });
});

test('a picker of labels alone, and the ready call, say why nothing is recommended, with the point\'s name, also at a later checkpoint', t => {
  const says = 'No option is recommended: A point to settle first is still open: The export loses rows.';
  const run = atFirst(t, [LOSES]);
  const plain = (each, node) => asked(each, node, 'plain').split('\n').slice(-2);
  assert.deepEqual(plain(run, 'review-approval'), [says, 'Review complete. Publish the draft?']);
  assert.ok(json(run, '--ask').message.includes(says));
  assert.equal(details(run).split(says).length, 2, 'once under More details');
  atLast(run, [LOSES]);
  assert.deepEqual(plain(run, 'final-approval'), [says, 'Published. Close the run?']);
  assert.doesNotMatch(asked(atFirst(t, [UNSEEN]), 'review-approval', 'plain'), /No option is recommended/);
});

test('why nothing is recommended stays in the option however long its outcome is: the point gives way', t => {
  const run = atFirst(t, [{ ...LOSES, risk: `The export ${'loses many rows '.repeat(12)}` }]);
  const description = () => JSON.parse(out(run, 'review-approval', '--json', '--picker=rich')).options.find(option => option.id === 'publish-draft').description;
  assert.match(description(), /Not recommended: A point to settle first is still open: "The export loses/);
  const checkpoint = json(run, '--checkpoint');
  for (const outcome of ['Publishes the draft. ', `Publishes the draft for everybody who reads the site${', in each of its languages'.repeat(5)}. `, 'Publishes the draft. '.repeat(20)]) {
    const why = ` Not recommended: ${checkpoint.recommended.reason.replace(/^a/, 'A')}.`;
    const options = checkpoint.options.map(option => (option.id === 'publish-draft' ? { ...option, consequence: `${outcome.trim()}${why} Approves 1 held choice.` } : option));
    const shown = richPicker({ ...checkpoint, options }).options.find(option => option.id === 'publish-draft').description;
    assert.ok(shown.length <= 300, shown);
    assert.match(shown, /^Publishes the draft/);
    assert.match(shown, /Not recommended: A point to settle first is still open: "The export loses many/);
  }
});

test('a reason of several sentences for recommending nothing is cut after a whole one', t => {
  const run = closed(t, []);
  const reason = `One line of the task is not confirmed: how fast the list opens with a year of entries in it. ${'The browser checks would not show it either, since they run on ten entries. '.repeat(4)}`.trim();
  ok(write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.', recommends: { option: null, reason } } } }));
  const { description } = JSON.parse(out(run, 'review-approval', '--json', '--picker=rich')).options.find(option => option.id === 'publish-draft');
  assert.match(description, /Not recommended: One line of the task .*[.] [(]The rest is under More details[.][)]$/);
  assert.ok(description.length <= 300);
});

test('a step\'s own long reason stays whole on the way on: the count of points left gives way', t => {
  const reason = 'The review read every changed file and ran the export against the three sample projects, and all of them kept their rows, so publishing now is the safest next move and nothing speaks against it.';
  const shown = risks => {
    const run = closed(t, risks);
    ok(write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.', recommends: { option: 'publish-draft', reason } } } }));
    return JSON.parse(out(run, 'review-approval', '--json', '--picker=rich')).options.find(option => option.id === 'publish-draft').description;
  };
  assert.ok(shown([UNSEEN]).includes(reason), shown([UNSEEN]));
  assert.equal(shown([UNSEEN]), shown([PLAIN]));
});

test('a later step is told what a point holds up, after its name', t => {
  const run = closed(t, [{ ...UNSEEN, settled_by: 'ai', cause: 'no phone here' }, PLAIN]);
  const text = ok(verb(['prior-context', `--state=${run.state}`])).stdout;
  assert.match(text, /open: Nobody has opened the page on a phone — point: point-[a-z0-9-]+ — holds: next — why: not-seen — settled_by: ai — cause: cause-no-phone-here-[0-9a-f]{8}\n/);
  assert.match(text, /open: The wording differs from the guide — point: point-[a-z0-9-]+\n/);
  assert.match(text, /What follows a risk as `holds`/);
});

test('the dashboard marks what a point holds up and lists it in that order, and carries no more of it', t => {
  const run = closed(t, [HOOK, PLAIN, { ...UNSEEN, settled_by: 'ai', cause: 'no phone here' }, LOSES]);
  const { risks } = readDashboard(run).phases.find(phase => phase.id === 'draft');
  assert.deepEqual(risks.map(risk => risk.holds), [undefined, undefined, 'next', 'now']);
  assert.doesNotMatch(fs.readFileSync(path.join(run.dir, 'dashboard-data.js'), 'utf8'), /cause-no-phone|not-seen|settled_by|finding-3/);
  const source = fs.readFileSync(path.join(ROOT, 'plugins/maister/skills/orchestrator-framework/assets/dashboard.js'), 'utf8').replace(/\r\n/g, '\n');
  const cut = source.slice(source.indexOf('function riskOf(r)'), source.indexOf('/* A fix the run applied'));
  const drawn = vm.runInNewContext(`${cut}; byTag(risks).map(riskHtml)`, { risks, esc: String });
  assert.deepEqual(Array.from(drawn, html => /<span class="pill[^>]*>([^<]*)</.exec(html)[1]), ['open · settle first', 'open · settle before the next step', 'open', 'open']);
});

test('the brief as text and the last approval list the points in the same order', t => {
  const run = atLast(atFirst(t, []), [HOOK, UNSEEN, LOSES]);
  assert.match(out(run, 'final-approval'), /- Settle first: The export loses rows[\s\S]*- Settle before the next step: Nobody[\s\S]*- A second phone hook/);
  assert.deepEqual(told(asked(run, 'final-approval')).slice(1), ['- Settle first: The export loses rows', '- Settle before the next step: Nobody has opened the page on a phone', '- A second phone hook']);
});

test('a stop stays ahead of what must be settled first', t => {
  const run = atFirst(t, [LOSES, { risk: 'The licence forbids it', tag: 'stop' }]);
  assert.deepEqual(told(asked(run)).slice(1), ['- Recommends stopping: The licence forbids it', '- Settle first: The export loses rows']);
});

// ---------------------------------------------------------------------------
// what the check is told, which no test here can see it follow
// ---------------------------------------------------------------------------

const PLUGIN = path.join(ROOT, 'plugins/maister');
const flat = text => text.replace(/\r\n?/g, '\n').replace(/\s+/g, ' ');

test('the check is told what each value means, what each severity may say, where to look for a deadline, and when a remark is fixed', () => {
  const source = fs.readFileSync(path.join(PLUGIN, 'agents/verification-runner.md'), 'utf8').replace(/\r\n?/g, '\n');
  // A Windows checkout may give the file CRLF line ends.
  for (const text of [source, source.replace(/\n/g, '\r\n')].map(flat)) {
    for (const rule of ['A critical issue is `now` or `next`; a `warning` and an `info` issue are judged by what they hold up.', 'Look for a deadline in the finding, such as "before it ships" or "before the next release": that is `next`.', 'a point that is no issue says one', 'What you cannot tell is `holds: null`, never left out',
      '`{finding: 4, holds: next, why: customer, settled_by: ai, cause: "the exit code is not read"}`', 'takes each open `info` issue that is fixable, not risky and in what the change itself wrote.',
      'An `info` issue never starts a round, a re-check or a question', 'Any other `info` issue is listed in the report and never fixed, unless a person chooses its fix.']) assert.ok(text.includes(rule), rule);
    for (const why of ['not-seen', 'customer', 'data', 'access', 'money', 'no-cause']) assert.ok(text.includes(`\`${why}\``), why);
  }
});

test('the summary contract and the gate rules name the fields the writer takes', () => {
  const read = file => flat(fs.readFileSync(path.join(PLUGIN, 'skills/workflow-engine/references', file), 'utf8'));
  const summaries = read('node-summaries.md');
  for (const key of ['holds', 'why', 'settled_by', 'cause', 'point: finding-<number>']) assert.ok(summaries.includes(`\`${key}\``), key);
  assert.ok(read('gates.md').includes('by it the engine puts on what the check said it'));
});
