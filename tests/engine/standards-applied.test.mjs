import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { STANDARDS_CAP, STANDARD_NOTES } from '../../plugins/maister/skills/workflow-engine/scripts/lib/interface-shapes.mjs';
import { readApplied } from '../../plugins/maister/skills/workflow-engine/scripts/lib/standards-applied.mjs';
import { FIXTURES, freeze, readDashboard, readState, scratch, scratchTree, verb, write } from '../helpers.mjs';

// The standards a report names as applied: the table reader on its own, then
// the two records the state writer keeps from it — a step's own list, read
// from the file its summary names, and the cap both share. The task groups'
// record is with the verbs that write it, in plan-progress.test.mjs.

const API = '.maister/docs/standards/backend/api.md';
const NAMING = '.maister/docs/standards/global/naming.md';

const FILES = {
  [API]: '## API\n\n### Paginate list endpoints\n\nCap the page size.\n\n### Use `problem+json` for *errors*\n\nOne error shape.\n\n```\n### Not a rule\n```\n',
  [NAMING]: '## Naming\n\n### Name a file for what it holds\n\nNo process ids.\n',
  'CONTRIBUTING.md': '# Contributing\n\n### Commit messages\n\nPlain subjects.\n',
};

const table = rows => ['## Group 1 Execution Report', '', '### Standards Applied', '',
  '| File | Rule | Source | How it was applied |', '|------|------|--------|--------------------|', ...rows, '', '### Test Results', '', 'ok', ''].join('\n');

const read = (root, report, subject = 'Group 1') => readApplied({ report, root, name: 'group-reports/group-1.md', subject });
const codes = result => result.notes.map(note => note.code);

test('the table reader: each row is a file and its rule, as the standards file writes the heading', t => {
  const root = scratchTree(t, FILES);
  const result = read(root, table([
    `| ${API} | Paginate list endpoints | plan | the list endpoint caps its page |`,
    `| \`${API}\` | use problem+json for errors | index | the error body |`,
    `| ${NAMING} | | discovered, step 1.2 | followed throughout |`,
    `| ${NAMING} | — | plan | the same file, named twice |`,
    `| ${API} | ### Paginate list endpoints | plan | the same rule, named twice |`,
  ]));
  assert.deepEqual(result.applied, [
    { file: API, rule: 'Paginate list endpoints' },
    { file: API, rule: 'Use `problem+json` for *errors*' },
    { file: NAMING, rule: null },
  ]);
  assert.deepEqual(result.notes, []);
  assert.equal(result.truncated, false);
});

test('the table reader: a path from the docs folder or an absolute one inside the project is recorded from the project root', t => {
  const root = scratchTree(t, FILES);
  const result = read(root, table([
    '| standards/backend/api.md | Paginate list endpoints | plan | x |',
    `| ${path.join(root, ...NAMING.split('/'))} | | plan | x |`,
  ]));
  assert.deepEqual(result.applied, [{ file: API, rule: 'Paginate list endpoints' }, { file: NAMING, rule: null }]);
  assert.deepEqual(result.notes, []);
});

test('the table reader: a row it cannot use is dropped with its note, and a rule the file lacks is left out', t => {
  const root = scratchTree(t, FILES);
  const result = read(root, table([
    '| CONTRIBUTING.md | Commit messages | plan | outside the docs |',
    '| ../elsewhere/standards.md | | plan | steps out |',
    '| .maister/docs/standards/backend/gone.md | A rule | plan | no such file |',
    '| | Paginate list endpoints | plan | no file |',
    `| ${API} | Not a rule | plan | a heading inside a fence |`,
    `| ${API} | Paginate list endpoints | plan | kept |`,
  ]), 'Group 2b.1');
  assert.deepEqual(result.applied, [{ file: API, rule: null }, { file: API, rule: 'Paginate list endpoints' }]);
  assert.deepEqual(result.notes, [
    { code: 'standard-file-outside', message: 'Group 2b.1: CONTRIBUTING.md is not a path from the project root inside .maister/docs/; the row is dropped' },
    { code: 'standard-file-outside', message: 'Group 2b.1: ../elsewhere/standards.md is not a path from the project root inside .maister/docs/; the row is dropped' },
    { code: 'standard-file-missing', message: 'Group 2b.1: .maister/docs/standards/backend/gone.md is not a file in the project; the row is dropped' },
    { code: 'standard-row-malformed', message: 'Group 2b.1: a row of the Standards Applied table names no file; the row is dropped' },
    { code: 'standard-rule-unknown', message: `Group 2b.1: ${API} holds no rule headed Not a rule; the file is recorded without a rule` },
  ]);
  for (const code of codes(result)) assert.ok(Object.hasOwn(STANDARD_NOTES, code), `${code} is a declared note`);
});

test('the table reader: None is an empty list; no section, no table or no report is not recorded', t => {
  const root = scratchTree(t, FILES);
  assert.deepEqual(read(root, '### Standards Applied\n\nNone\n\n### Test Results\n'), { applied: [], truncated: false, notes: [] });
  assert.deepEqual(read(root, table([])).applied, []);
  assert.deepEqual(read(root, table(['| None | | | |'])), { applied: [], truncated: false, notes: [] });

  const prose = read(root, `### Standards Applied\n\n**From Implementation Plan**:\n- ${API} - followed\n`);
  assert.equal(prose.applied, null);
  assert.deepEqual(prose.notes, [{ code: 'standards-unread', message: 'Group 1: group-reports/group-1.md holds no "### Standards Applied" table, so its standards are not recorded' }]);
  assert.equal(read(root, '## Group 1 Execution Report\n\n### Test Results\n').applied, null);
  assert.deepEqual(read(root, null).notes, [{ code: 'standards-unread', message: 'Group 1: group-reports/group-1.md cannot be read, so its standards are not recorded' }]);
});

test(`the table reader: the rows past ${STANDARDS_CAP} are dropped, with one note`, t => {
  const files = { ...FILES };
  const rows = [];
  for (let n = 1; n <= STANDARDS_CAP + 6; n += 1) {
    files[`.maister/docs/standards/global/rule-${n}.md`] = `### Rule ${n}\n\nText.\n`;
    rows.push(`| .maister/docs/standards/global/rule-${n}.md | Rule ${n} | plan | x |`);
  }
  const result = read(scratchTree(t, files), table(rows));
  assert.equal(result.applied.length, STANDARDS_CAP);
  assert.equal(result.truncated, true);
  assert.deepEqual(result.applied.at(-1), { file: `.maister/docs/standards/global/rule-${STANDARDS_CAP}.md`, rule: `Rule ${STANDARDS_CAP}` });
  assert.deepEqual(result.notes, [{ code: 'standards-truncated', message: `Group 1: the Standards Applied table holds ${STANDARDS_CAP + 6} rows; the first ${STANDARDS_CAP} are read and the other 6 dropped` }]);
});

// ---------------------------------------------------------------------------
// a step's own record
// ---------------------------------------------------------------------------

const DEFINITION = path.join(FIXTURES, 'definitions/standards-applied.yml');
const REPORT = 'implementation/change-report.md';

/** A run of the fixture definition whose project holds the standards above, the direct step's report written. */
function implemented(t, rows) {
  const run = scratch(t, { type: 'standards-applied' });
  for (const [rel, content] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(run.root, rel)), { recursive: true });
    fs.writeFileSync(path.join(run.root, rel), content);
  }
  freeze(run, { definition: DEFINITION });
  fs.mkdirSync(path.join(run.dir, 'implementation'), { recursive: true });
  if (rows !== null) fs.writeFileSync(path.join(run.dir, REPORT), table(rows));
  return run;
}

const closing = extra => ({
  nodes: { implement: { status: 'completed' } },
  node_summaries: { implement: { headline: 'The change landed.', summary: 'One file changed.', artifacts: [{ path: REPORT, label: 'Change report' }], ...extra } },
});

test('a step with no task groups: its closing write names its report, and the writer records the standards from it', t => {
  const run = implemented(t, [
    `| ${API} | Paginate list endpoints | plan | the list endpoint caps its page |`,
    '| standards/global/naming.md | | discovered | followed throughout |',
  ]);
  const result = write(run, closing({ standards_from: REPORT }));
  assert.doesNotMatch(result.stderr, /standard/);
  const summary = readState(run).node_summaries.implement;
  assert.equal(summary.standards_from, REPORT);
  assert.deepEqual(summary.standards_applied, [{ file: API, rule: 'Paginate list endpoints' }, { file: NAMING, rule: null }]);
  assert.equal(Object.hasOwn(summary, 'standards_kept'), false, 'the count is there only beside a list the cap cut short');
  assert.equal(Object.hasOwn(summary, 'task_groups'), false);
  assert.equal(summary.headline, 'The change landed.');

  // A later write of another field keeps the record.
  write(run, { node_summaries: { implement: { risks: [] } } });
  assert.deepEqual(readState(run).node_summaries.implement.standards_applied, summary.standards_applied);
  assert.doesNotMatch(JSON.stringify(readDashboard(run)), /standards_applied|standards_from/, 'nothing of it is drawn');
});

test('a step with no task groups: a list a patch sends is dropped with a note, and a step that names no file records nothing', t => {
  const run = implemented(t, [`| ${API} | Paginate list endpoints | plan | x |`]);
  const sent = write(run, closing({ standards_applied: [{ file: API, rule: 'Copied by hand' }], standards_kept: 9, task_groups: [{ group: 1 }] }));
  assert.match(sent.stderr, /^note: ignored the supplied node_summaries\.implement\.standards_applied; the writer records it from the file standards_from names, so no patch sets it$/m);
  assert.match(sent.stderr, /^note: ignored the supplied node_summaries\.implement\.standards_kept; the writer records it from the file standards_from names, so no patch sets it$/m);
  assert.match(sent.stderr, /^note: ignored the supplied node_summaries\.implement\.task_groups; the writer records it from each group return, so no patch sets it$/m);
  const summary = readState(run).node_summaries.implement;
  for (const key of ['standards_applied', 'standards_kept', 'task_groups', 'standards_from']) {
    assert.equal(Object.hasOwn(summary, key), false, `${key} is not recorded`);
  }
});

test('a count of task groups is kept under its own name, and one sent as task_groups is dropped like the list', t => {
  const run = implemented(t, null);
  const sent = write(run, closing({ task_groups: 4, task_group_count: 4 }));
  assert.match(sent.stderr, /^note: ignored the supplied node_summaries\.implement\.task_groups; the writer records it from each group return, so no patch sets it$/m);
  assert.doesNotMatch(sent.stderr, /task_group_count/);
  const summary = readState(run).node_summaries.implement;
  assert.equal(summary.task_group_count, 4);
  assert.equal(Object.hasOwn(summary, 'task_groups'), false);
});

test('a step with no task groups: a file that cannot be used records null with its warning, and null clears the record', t => {
  const run = implemented(t, null);
  const missing = write(run, closing({ standards_from: REPORT }));
  assert.match(missing.stderr, /^warning: standards-unread: Step implement: implementation\/change-report\.md cannot be read, so its standards are not recorded$/m);
  assert.equal(readState(run).node_summaries.implement.standards_applied, null);

  const outside = write(run, { node_summaries: { implement: { standards_from: '../../../../CONTRIBUTING.md' } } });
  assert.match(outside.stderr, /^warning: standards-unread: Step implement: \.\.\/\.\.\/\.\.\/\.\.\/CONTRIBUTING\.md cannot be read/m);
  assert.equal(readState(run).node_summaries.implement.standards_applied, null);

  fs.writeFileSync(path.join(run.dir, REPORT), table([`| ${API} | No such rule | plan | x |`, '| CONTRIBUTING.md | | plan | x |']));
  const partly = write(run, { node_summaries: { implement: { standards_from: REPORT } } });
  assert.match(partly.stderr, /^warning: standard-rule-unknown: Step implement: /m);
  assert.match(partly.stderr, /^warning: standard-file-outside: Step implement: CONTRIBUTING\.md /m);
  assert.deepEqual(readState(run).node_summaries.implement.standards_applied, [{ file: API, rule: null }]);

  write(run, { node_summaries: { implement: { standards_from: null } } });
  const cleared = readState(run).node_summaries.implement;
  assert.equal(cleared.standards_applied, null);
  assert.equal(cleared.standards_from, null);
});

test(`a step with no task groups: a table past ${STANDARDS_CAP} rows is cut there, and the record says how many it holds`, t => {
  const rows = [];
  for (let n = 1; n <= STANDARDS_CAP + 3; n += 1) rows.push(`| ${NAMING} | | plan | row ${n} |`, `| ${API} | Paginate list endpoints | plan | row ${n} |`);
  const run = implemented(t, rows);
  const result = write(run, closing({ standards_from: REPORT }));
  assert.match(result.stderr, new RegExp(`^warning: standards-truncated: Step implement: the Standards Applied table holds ${2 * (STANDARDS_CAP + 3)} rows; the first ${STANDARDS_CAP} are read and the other ${STANDARDS_CAP + 6} dropped$`, 'm'));
  const summary = readState(run).node_summaries.implement;
  assert.deepEqual(summary.standards_applied, [{ file: NAMING, rule: null }, { file: API, rule: 'Paginate list endpoints' }]);
  assert.equal(summary.standards_kept, 2);

  // A report read again within the cap drops the count.
  fs.writeFileSync(path.join(run.dir, REPORT), table([`| ${NAMING} | | plan | x |`]));
  write(run, { node_summaries: { implement: { standards_from: REPORT } } });
  const again = readState(run).node_summaries.implement;
  assert.deepEqual(again.standards_applied, [{ file: NAMING, rule: null }]);
  assert.equal(Object.hasOwn(again, 'standards_kept'), false);
});

test('the fixture definition is one the engine resolves', () => {
  const resolved = verb(['resolve', `--definition=${DEFINITION}`]);
  assert.equal(resolved.code, 0, resolved.stderr);
});
