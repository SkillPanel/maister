import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { marksIn as readReport } from '../../plugins/maister/skills/workflow-engine/scripts/lib/report-marks.mjs';
import { FIXTURES, freeze, readState, scratch, verb, write } from '../helpers.mjs';

// The check's report says under each open point what it holds up. The engine
// puts that on the step's risk of the same finding, and lists a marked point
// no risk names: a session that copies nothing loses nothing.

const marksIn = text => readReport(text).marks;
const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const REPORT = `# Report

## TL;DR
The evening run sends the late texts.

## Open Questions / Risks

- **Issue 1, a finished run may not end** if the phone line keeps a connection open.
  Holds: next — not-seen. Settled by: person. Cause: the package cannot be
  installed here.
- **Issue 4, a wrong key or no network may show as every text refused**, and the run ends as if all went well.
  Holds: now — customer. Settled by: ai. Cause: the exit code is not read.
- **The real package and a real send were never tried.**
  Holds: next — not-seen. Settled by: person. Cause: the package cannot be installed here.
- **The specification and the code differ on the evening limit.**
`;
const NEVER_TRIED = 'The real package and a real send were never tried.';
const issue = (id, extra = {}) => ({ id, severity: 'info', source: 'code_risk', description: `Finding number ${id}`, fixable: true, risky: false, fixed: false, ...extra });
const ISSUES = [issue(1), issue(2), issue(4)];

function ok(result) {
  assert.equal(result.code, 0, result.stderr);
  return result;
}

/** A run whose first step ran the check, left `report` and closes with `risks`; `said` is what the write printed. */
function closed(t, { report = REPORT, risks, issues = ISSUES, summary = {} } = {}) {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  ok(write(run, { verification_context: { node: 'draft', issues_found: issues } }));
  if (report !== null) {
    fs.mkdirSync(path.join(run.dir, 'verification'), { recursive: true });
    fs.writeFileSync(path.join(run.dir, 'verification/implementation-verification.md'), report);
  }
  const { stdout, stderr } = ok(write(run, {
    nodes: { draft: { status: 'completed', values: { needs_figures: false } } },
    node_summaries: { draft: { summary: 'Checked.', ...(risks ? { risks } : {}), ...summary } },
  }));
  return Object.assign(run, { said: stdout + stderr });
}
const risksOf = run => readState(run).node_summaries.draft.risks ?? [];
const open = run => risksOf(run).filter(risk => risk.tag === 'open').map(risk => [risk.point, risk.holds ?? null]);
const item = (opening, mark = 'Holds: next — customer.') => `# R\n\n## Open Questions / Risks\n- ${opening}\n  ${mark}\n`;

test('a mark is read under an item, a heading or a paragraph, over two lines, and by the issue number its point opens with', () => {
  const read = text => marksIn(text).map(({ numbers, risk, fields }) => [numbers, risk, fields.holds ?? null]);
  assert.deepEqual(read(REPORT), [
    [[1], 'A finished run may not end if the phone line keeps a connection open.', 'next'],
    [[4], 'A wrong key or no network may show as every text refused, and the run ends as if all went well.', 'now'],
    [[], NEVER_TRIED, 'next'],
  ]);
  assert.deepEqual(marksIn(REPORT)[0].fields, { holds: 'next', why: 'not-seen', settled_by: 'person', cause: 'the package cannot be installed here' });
  assert.deepEqual(read('### Issue 7: The lock stays\n\nAfter a crash the lock is there.\n\nHolds: next — data.\n'), [[[7], 'The lock stays', 'next']]);
  assert.deepEqual(read('## Risks\n\nEarlier words.\n\nNobody opened the page.\n**Holds:** next — not-seen.\n'), [[[], 'Nobody opened the page.', 'next']]);
  assert.deepEqual(read('- Issue 2: the date is wrong\n  - Location: `src/a.mjs`\n  - Holds: next - customer\n'), [[[2], 'The date is wrong', 'next']]);
  assert.deepEqual(read('- Issues 1 and 4 share a cause. Holds: next — customer.\n'), [[[1, 4], 'Share a cause.', 'next']]);
  assert.deepEqual(read('- **24 rows are lost.**\n  Holds: now — data.\n'), [[[], '24 rows are lost.', 'now']]);
  // A point marked in two places is one.
  assert.equal(marksIn(`${REPORT}\n## Issues\n\n### Issue 4\n\nHolds: next — customer.\n`).length, 3);
});

test('a detail between a point and its mark takes nothing: the mark is the nearest thing that names an issue', () => {
  const M = 'Holds: next — customer. Settled by: ai. Cause: no package here.';
  const owners = text => marksIn(text).map(({ numbers, risk }) => [numbers, risk]);
  assert.deepEqual(owners(`### Issue 4: wrong key\n\n- Severity: info\n- Location: a.mjs\n- ${M}\n\n### Issue 1: no end\n\n- Severity: info\n- ${M}\n`), [[[4], 'Wrong key'], [[1], 'No end']]);
  assert.deepEqual(owners(`### Issue 4: wrong key\n\n#### Evidence\n\nFoo bar.\n\n${M}\n`), [[[4], 'Wrong key']]);
  assert.deepEqual(owners(`- **Issue 4, wrong key**\n  - Fix: read the code\n  ${M}\n`), [[[4], 'Wrong key']]);
  assert.deepEqual(owners(`- **Issue 4, wrong key**\n\n  \`\`\`\n  exit 0\n  \`\`\`\n\n  ${M}\n`), [[[4], 'Wrong key']]);
  assert.deepEqual(owners(`- **Issue 4, wrong key**\n\n${M}\n`), [[[4], 'Wrong key']]);
  // A section that ended names nothing any more.
  assert.deepEqual(owners(`### Issue 4: wrong key\n\nWords.\n\n### Other\n\nNobody opened the page.\n\n${M}\n`), [[[], 'Nobody opened the page.']]);
  assert.deepEqual(owners(`- Issue 4, wrong key\n- Nobody opened the page\n  ${M}\n`), [[[], 'Nobody opened the page']]);
});

test('the singular names one issue, whatever figure follows, and the plural each of them', () => {
  const numbers = opening => marksIn(item(opening)).map(mark => mark.numbers)[0];
  for (const [opening, expected] of [
    ['Issue 1, 2 texts are lost', [1]], ['Issues 1, 2 and 4 share a cause', [1, 2, 4]], ['Issues 1–4 share a cause', [1, 2, 3, 4]], ['Issues 1/4 share a cause', [1, 4]],
    ['Issue 4 and issue 5 share a cause', [4, 5]], ['Finding 3 of 5 tests fail', []], ['Issue 1.5 seconds late', []], ['#4 the date', [4]],
    ['**[warning] Issue 4: the date**', [4]], ['[Issue 4] the date', [4]], ['(Issue 4) the date', [4]], ['[ ] Issue 4, the date', [4]],
  ]) assert.deepEqual(numbers(opening), expected, opening);
});

test('other spellings of the mark are read, and one nothing is taken from is told', t => {
  const fields = mark => marksIn(item('Issue 4, the date', mark))[0]?.fields;
  for (const mark of ['**Holds**: now — customer.', 'holds: now — customer', '`Holds: now — customer.`', '(Holds: now — customer)', 'Holds: now (customer)', 'Holds: now. Why: customer.']) {
    assert.deepEqual(fields(mark), { holds: 'now', why: 'customer' }, mark);
  }
  assert.deepEqual(fields('Holds: next (not seen)'), { holds: 'next', why: 'not-seen' });
  assert.deepEqual(marksIn('- Issue 4, the date\n  - Holds: next — customer\n  - Settled by: person\n  - Cause: no package\n')[0].fields, { holds: 'next', why: 'customer', settled_by: 'person', cause: 'no package' });
  const run = closed(t, { report: '# R\n\n- **Issue 4, wrong.** Holds: soon — customer.\n\n| Issue 1 | Holds: now — data. |\n' });
  assert.equal(risksOf(run).length, 0);
  assert.match(run.said, /md:3 holds a Holds: line nothing is taken from/);
  assert.match(run.said, /md:5 holds a Holds: line nothing is taken from/);
});

test('a code block, a quotation, a table and a point of a first run hold no mark', () => {
  assert.deepEqual(readReport('- A\n```\n- Issue 1, x\n  Holds: now — data.\n```\n> Holds: now\n\n| Holds: now |\n\n- first-2, the empty file stays\n  Holds: next — data.\n- It holds: nothing here\n'), { marks: [], unread: [6, 8] });
  assert.deepEqual(marksIn('### first-2: the empty file\n\nIt stays.\n\nHolds: next — data.\n'), []);
});

test('the marks go on the risk that names the finding, and a marked point no risk names is listed in the report\'s words with one note', t => {
  const run = closed(t, { risks: [{ risk: 'Every text may read as refused', tag: 'open', point: 'finding-4', change: 'read the exit code' }] });
  const [key, stuck, tried] = risksOf(run);
  assert.deepEqual([key.risk, key.holds, key.why, key.settled_by, key.change], ['Every text may read as refused', 'now', 'customer', 'ai', 'read the exit code']);
  assert.match(key.cause, /^cause-the-exit-code-is-not-read-[0-9a-f]{8}$/);
  assert.deepEqual([stuck.point, stuck.holds, stuck.tag], ['finding-1', 'next', 'open']);
  assert.deepEqual([tried.risk, tried.holds, tried.why], [NEVER_TRIED, 'next', 'not-seen']);
  assert.equal(stuck.cause, tried.cause, 'one cause, word for word');
  assert.equal(risksOf(run).length, 3, 'the item with no mark is not added');
  assert.equal((run.said.match(/added to draft's open items/g) ?? []).length, 1);
  assert.match(run.said, /\(finding-1\).*\(point-the-real-package[^)]*\)/);
});

test('a session that copied nothing loses nothing, and naming the finding on its own risk makes the two one', t => {
  const run = closed(t, { risks: [{ risk: 'A wrong key reads as refused', tag: 'open' }, { risk: 'No real send yet', tag: 'open' }] });
  assert.equal(open(run).length, 5);
  const tried = risksOf(run).find(risk => risk.risk === NEVER_TRIED).point;
  ok(write(run, { node_summaries: { draft: { risks: [
    { risk: 'A wrong key reads as refused', tag: 'open', point: 'finding-4' },
    { risk: 'No real send yet: the package was never tried', tag: 'open', point: tried },
  ] } } }));
  assert.deepEqual(open(run), [['finding-4', 'now'], [tried, 'next'], ['finding-1', 'next']]);
  const before = fs.readFileSync(run.state, 'utf8');
  ok(write(run, { node_summaries: { draft: { headline: 'Checked.' } } }));
  assert.deepEqual(readState(run).node_summaries.draft.risks.length, 3, 'a write that sends no risks changes none');
  assert.ok(before.includes('finding-1'));
});

test('the report\'s word stands over the session\'s, and the session\'s own stands where the report says nothing', t => {
  const run = closed(t, { risks: [
    { risk: 'Every text may read as refused', tag: 'open', point: 'finding-4', holds: 'next', why: 'money' },
    { risk: 'Another finding', tag: 'open', point: 'finding-2', holds: 'now' },
  ] });
  const [key, other] = risksOf(run);
  assert.deepEqual([key.holds, key.why], ['now', 'customer']);
  assert.equal(other.holds, 'now');
});

test('a point fixed, left for later or accepted since is not brought back', t => {
  const fixed = closed(t, { issues: [issue(1, { fixed: true }), issue(4, { fixed: true })] });
  assert.deepEqual(open(fixed).map(([, holds]) => holds), ['next'], 'only the point that is no issue');
  const settled = closed(t, { risks: [
    { risk: 'Wrong keys wait for the next change', tag: 'followup', point: 'finding-4' },
    { risk: 'The run may not end, and that is taken', tag: 'tradeoff', point: 'finding-1' },
  ] });
  assert.equal(open(settled).length, 1);
  const accepted = closed(t, { summary: { decisions: [{ decision: 'Accept the risk', by: 'operator', question_id: 'draft-findings-4', question: 'Finding number 4?', answer: 'Accept the risk' }] } });
  assert.deepEqual(open(accepted).map(([point]) => point).filter(point => point.startsWith('finding-')), ['finding-1']);
});

test('a mark that cannot be read is told and its point is listed all the same', t => {
  const run = closed(t, { report: item('Issue 1, a run may not end', 'Holds: soon — customer.') });
  assert.deepEqual(open(run), [['finding-1', null]]);
  assert.match(run.said, /says holds "soon" of "A run may not end", which is none of now, next: left out/);
  const bare = closed(t, { report: item('Nobody opened the page', 'Holds:') });
  assert.equal(open(bare).length, 1);
  assert.match(bare.said, /says nothing that can be read of what "Nobody opened the page" holds up/);
  const alone = closed(t, { report: 'Holds: next — data.\n' });
  assert.match(alone.said, /stands under none/);
  assert.equal(risksOf(alone).length, 0);
  const unknown = closed(t, { report: item('Issue 9, nobody opened the page') });
  assert.match(unknown.said, /names the issue 9, which the check did not record/);
  assert.equal(open(unknown).length, 1);
});

test('a report with no mark, and no report, change nothing and print nothing', t => {
  const risks = [{ risk: 'Every text may read as refused', tag: 'open', point: 'finding-4', holds: 'now' }];
  const [plain, none] = [closed(t, { report: '# R\n\n## Open Questions / Risks\n- Issue 1, a run may not end.\n', risks }), closed(t, { report: null, risks })];
  assert.deepEqual(risksOf(plain), risksOf(none));
  assert.equal(risksOf(plain).length, 1);
  assert.doesNotMatch(plain.said, /added to|holds/);
});

test('a step that ran no check takes no mark from the report', t => {
  const run = closed(t);
  ok(write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.' } } }));
  assert.equal(readState(run).node_summaries.review.risks, undefined);
});

test('a risk sent as a string keeps its words, and so does a value that is no list', t => {
  const report = item('Nobody opened the page');
  for (const sent of ['Nobody opened the page', 'open: Nobody opened the page']) {
    const run = closed(t, { report, risks: [sent] });
    assert.deepEqual(risksOf(run).map(({ risk, tag, holds, why }) => [risk, tag, holds, why]), [['Nobody opened the page', 'open', 'next', 'customer']]);
  }
  const other = closed(t, { report, risks: ['Another matter'] });
  assert.deepEqual(risksOf(other).map(risk => risk.risk ?? risk), ['Another matter', 'Nobody opened the page']);
  const text = closed(t, { report, risks: 'Nobody looked' });
  assert.ok(JSON.stringify(risksOf(text)).includes('Nobody looked'));
});

test('a mark for several issues counts for each of them on its own', t => {
  const report = item('Issues 1 and 4 share a cause');
  const points = risks => closed(t, { report, risks });
  assert.deepEqual(open(points([])), [['finding-1', 'next'], ['finding-4', 'next']]);
  assert.deepEqual(risksOf(points([])).map(risk => risk.risk), ['Finding number 1', 'Finding number 4']);
  assert.deepEqual(open(points([{ risk: 'One', tag: 'followup', point: 'finding-1' }])), [['finding-4', 'next']]);
});

test('findings sent in the closing write itself count as recorded', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  ok(write(run, { verification_context: { node: 'draft', issues_found: ISSUES } }));
  fs.mkdirSync(path.join(run.dir, 'verification'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, 'verification/implementation-verification.md'), `${item('Issue 1, a run may not end')}- Issue 7, the date is wrong\n  Holds: now — data.\n`);
  const { stdout, stderr } = ok(write(run, {
    verification_context: { node: 'draft', issues_found: [issue(1, { fixed: true }), issue(7)] },
    nodes: { draft: { status: 'completed', values: { needs_figures: false } } },
    node_summaries: { draft: { summary: 'Checked.', risks: [{ risk: 'Finding number 7 is open', tag: 'open', point: 'finding-7' }] } },
  }));
  assert.deepEqual(open(run), [['finding-7', 'now']]);
  assert.doesNotMatch(stdout + stderr, /did not record/);
});

test('what the report does not say, or says in no value that reads, leaves the session\'s own', t => {
  const own = { risk: 'Finding number 4 stays', tag: 'open', point: 'finding-4', holds: 'now', why: 'money', settled_by: 'person' };
  const [unread] = risksOf(closed(t, { report: item('Issue 4, wrong', 'Holds: soon.'), risks: [own] }));
  assert.deepEqual([unread.holds, unread.why, unread.settled_by], ['now', 'money', 'person']);
  const [partly] = risksOf(closed(t, { report: item('Issue 4, wrong'), risks: [own] }));
  assert.deepEqual([partly.holds, partly.why, partly.settled_by], ['next', 'customer', 'person']);
});

test('a report of an earlier attempt is not read again', t => {
  const run = closed(t, { risks: [] });
  assert.equal(open(run).length, 3);
  ok(write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.' } } }));
  ok(verb(['gate-revise', `--state=${run.state}`, '--node=review-approval', '--option=send-back'], { note: 'Again' }));
  const { stdout, stderr } = ok(write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Closed by hand.', risks: [] } } }));
  assert.doesNotMatch(stdout + stderr, /added to draft's open items/);
});

test('a step that completes before its summary gets the marks with it', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  ok(write(run, { verification_context: { node: 'draft', issues_found: ISSUES } }));
  fs.mkdirSync(path.join(run.dir, 'verification'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, 'verification/implementation-verification.md'), REPORT);
  ok(write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } } }));
  ok(write(run, { node_summaries: { draft: { summary: 'Checked.' } } }));
  assert.equal(open(run).length, 3);
});

test('a finding set aside under its own title, without its number, is not brought back', t => {
  const run = closed(t, { report: item('Issue 4, a wrong key'), risks: [{ risk: 'Finding number 4', tag: 'followup' }] });
  assert.equal(open(run).length, 0);
});
