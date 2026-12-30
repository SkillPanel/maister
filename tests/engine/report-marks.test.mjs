import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { marksIn } from '../../plugins/maister/skills/workflow-engine/scripts/lib/report-marks.mjs';
import { FIXTURES, freeze, readState, scratch, verb, write } from '../helpers.mjs';

// The check's report says under each open point what it holds up. The engine
// puts that on the step's risk of the same finding, and lists a marked point
// no risk names: a session that copies nothing loses nothing.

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

test('a code block, a quotation, a table and a point of a first run hold no mark', () => {
  assert.deepEqual(marksIn('- A\n```\n- Issue 1, x\n  Holds: now — data.\n```\n> Holds: now\n\n| Holds: now |\n\n- first-2, the empty file stays\n  Holds: next — data.\n- It holds: nothing here\n'), []);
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
  assert.match(run.said, /dropped holds "soon"/);
  const bare = closed(t, { report: item('Nobody opened the page', 'Holds:') });
  assert.equal(open(bare).length, 1);
  assert.match(bare.said, /holds up nothing that can be read/);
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
