import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { DOCS_ROOT, EDITS_ROOT, pathFromRoot } from '../../plugins/maister/lib/standards-shapes.mjs';
import { ROOT, run } from '../helpers.mjs';

// Exact edits to rules: a caller hands in an edits file, and the standards
// script writes each edit word for word where its rule still reads as the text
// the edit was made from, refuses the ones whose rule moved and applies the
// rest. Run as a child process against a scratch project.

const SCRIPT = path.join(ROOT, 'plugins/maister/skills/docs-manager/scripts/standards.mjs');
const ERRORS = '.maister/docs/standards/global/errors.md';
const TESTING = '.maister/docs/standards/testing/tests.md';

const ERRORS_TEXT = [
  '## Errors',
  '',
  'How failures are handled.',
  '',
  '### Retries',
  '',
  'Retry three  times,',
  'then stop.   ',
  '',
  '```',
  '### Not a heading',
  '```',
  '',
  '### Logging',
  '',
  'Log once.',
  '',
  '## Timeouts',
  '',
  '### Deadlines',
  '',
  'Set one.',
  '',
].join('\n');

const RETRIES = '### Retries\n\nRetry three times,\nthen stop.\n\n```\n### Not a heading\n```';
const LOGGING = '### Logging\n\nLog once.';

/** A scratch project holding two standards files; removed when the test ends. */
function project(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maister-edits-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  put(root, ERRORS, ERRORS_TEXT);
  put(root, TESTING, '## Tests\n\n### Names\n\nName the behaviour.\n');
  return root;
}

function put(root, file, text) {
  const full = path.join(root, ...file.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
}

const read = (root, file) => fs.readFileSync(path.join(root, ...file.split('/')), 'utf8');

/** Every file under the project with its text and time, for a test that nothing was written. */
function snapshot(root) {
  const out = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push([path.relative(root, full), fs.readFileSync(full, 'utf8'), fs.statSync(full).mtimeMs]);
    }
  };
  walk(root);
  return out;
}

/** Run the edits verb from the project root over `doc`, written as `edits.json` there. */
function edits(root, doc, flags = []) {
  fs.writeFileSync(path.join(root, 'edits.json'), typeof doc === 'string' ? doc : JSON.stringify(doc));
  const result = run(SCRIPT, ['edits', '--edits=edits.json', ...flags], undefined, {}, root);
  let report = null;
  try {
    report = JSON.parse(result.stdout);
  } catch {
    // no report: asserted by the test
  }
  return { ...result, report };
}

const edit = (rule, extra = {}) => ({ file: ERRORS, rule, by: 'Ola Nowak', ...extra });

test('edits: a replace, an add and a retire are written word for word, and nothing else in the file moves', t => {
  const root = project(t);
  const done = edits(root, { version: 1, edits: [
    edit('Retries', { base: RETRIES, text: '### Retries\n\nRetry twice,   then stop.\n\n- never on a 4xx\n', reason: 'three was too many' }),
    edit('Idempotency', { text: '\n### Idempotency\n\nA retried call changes nothing twice.\n\n' }),
    edit(' Deadlines ', { base: '### Deadlines\n\nSet one.', text: null, by: ' Dana ' }),
  ] });
  assert.equal(done.code, 0, done.stderr);
  assert.deepEqual(Object.keys(done.report), ['ok', 'check', 'applied', 'refused', 'invalid', 'files']);
  assert.deepEqual(done.report, {
    ok: true,
    check: false,
    applied: [
      { index: 1, file: ERRORS, rule: 'Retries', kind: 'replace', by: 'Ola Nowak', heading: 'Retries' },
      { index: 2, file: ERRORS, rule: 'Idempotency', kind: 'add', by: 'Ola Nowak', heading: 'Idempotency' },
      { index: 3, file: ERRORS, rule: 'Deadlines', kind: 'retire', by: 'Dana', heading: null },
    ],
    refused: [],
    invalid: [],
    files: [ERRORS],
  });
  assert.equal(read(root, ERRORS), [
    '## Errors',
    '',
    'How failures are handled.',
    '',
    '### Retries',
    '',
    'Retry twice,   then stop.',
    '',
    '- never on a 4xx',
    '',
    '### Logging',
    '',
    'Log once.',
    '',
    '## Timeouts',
    '',
    '### Idempotency',
    '',
    'A retried call changes nothing twice.',
    '',
  ].join('\n'), 'the text as given, the section\'s place kept, the retired rule gone and the new one at the end');
  assert.equal(read(root, TESTING), '## Tests\n\n### Names\n\nName the behaviour.\n', 'a file no edit names is not touched');
});

test('edits: the base is compared normalised, so spacing and line endings never refuse an edit, and a changed word does', t => {
  const root = project(t);
  const spaced = edits(root, { version: 1, edits: [edit('Retries', { base: `\r\n${RETRIES.replace(/\n/g, '\r\n').replace('three times', 'three \t times')}\r\n\r\n`, text: '### Retries\n\nNever retry.' })] });
  assert.deepEqual([spaced.code, spaced.report.applied.length, spaced.report.refused], [0, 1, []]);

  const moved = edits(root, { version: 1, edits: [
    edit('Retries', { base: RETRIES, text: '### Retries\n\nRetry once.' }),
    edit('Logging', { base: LOGGING, text: '### Logging\n\nLog once, at the edge.' }),
  ] });
  assert.equal(moved.code, 0, 'a refused edit is reported, not a failure');
  assert.deepEqual(moved.report.refused, [{
    index: 1, file: ERRORS, rule: 'Retries', kind: 'replace', by: 'Ola Nowak', code: 'edit-base-moved',
    message: `${ERRORS} "Retries": the rule no longer reads as the base text the edit was made from; nothing of this edit was written`,
    current: '### Retries\n\nNever retry.',
  }], 'the refusal carries the rule as it reads now');
  assert.deepEqual(moved.report.applied.map(each => [each.index, each.rule]), [[2, 'Logging']], 'the rest is applied');
  assert.ok(read(root, ERRORS).includes('### Retries\n\nNever retry.\n\n### Logging\n\nLog once, at the edge.\n'), 'the moved rule is left as it was');

  const reflowed = edits(root, { version: 1, edits: [edit('Logging', { base: '### Logging\n\nLog once,\nat the edge.', text: null })] });
  assert.deepEqual(reflowed.report.refused.map(each => each.code), ['edit-base-moved'], 'a moved line break is a moved rule');
});

test('edits: each edit that cannot be applied as its file stands is refused with its code, and the others go in', t => {
  const root = project(t);
  put(root, '.maister/docs/standards/global/twice.md', '### Same\n\nOne.\n\n### Same\n\nTwo.\n');
  const result = edits(root, { version: 1, edits: [
    edit('Backoff', { base: '### Backoff\n\nWait.', text: '### Backoff\n\nWait longer.' }),
    { file: '.maister/docs/standards/global/missing.md', rule: 'Anything', text: '### Anything\n\nNew.', by: 'Ola' },
    { file: '.maister/docs/standards/global', rule: 'Folder', text: '### Folder\n\nNew.', by: 'Ola' },
    { file: '.maister/docs/standards/global/twice.md', rule: 'Same', base: '### Same\n\nOne.', text: null, by: 'Ola' },
    edit('Logging', { text: '### Logging\n\nA second one.' }),
    edit('Retries', { base: RETRIES, text: '### Logging\n\nRenamed onto its neighbour.' }),
    edit('Deadlines', { base: '### Deadlines\n\nSet one.', text: '### Time limits\n\nSet one, always.' }),
    edit('Not a heading', { base: '### Not a heading', text: null }),
  ] });
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.report.refused.map(each => [each.index, each.kind, each.code, each.message, each.current]), [
    [1, 'replace', 'edit-rule-missing', `${ERRORS} holds no rule headed Backoff`, null],
    [2, 'add', 'edit-file-missing', '.maister/docs/standards/global/missing.md is not a file in the project', null],
    [3, 'add', 'edit-file-missing', '.maister/docs/standards/global is not a file in the project', null],
    [4, 'retire', 'edit-rule-ambiguous', '.maister/docs/standards/global/twice.md holds more than one rule headed Same', null],
    [5, 'add', 'edit-rule-exists', `${ERRORS} already holds a rule headed Logging`, LOGGING],
    [6, 'replace', 'edit-rule-exists', `${ERRORS} already holds a rule headed Logging`, LOGGING],
    [8, 'retire', 'edit-rule-missing', `${ERRORS} holds no rule headed Not a heading`, null],
  ], 'a heading inside a fence is no rule');
  assert.deepEqual(result.report.applied, [{ index: 7, file: ERRORS, rule: 'Deadlines', kind: 'replace', by: 'Ola Nowak', heading: 'Time limits' }], 'a replace may rename its rule');
  assert.deepEqual(result.report.files, [ERRORS]);
  assert.equal(read(root, ERRORS), ERRORS_TEXT.replace('### Deadlines\n\nSet one.', '### Time limits\n\nSet one, always.'));
  assert.equal(fs.existsSync(path.join(root, '.maister/docs/standards/global/missing.md')), false, 'an edit never creates a file');
});

test('edits: --check writes nothing and reports what would happen; --out holds the report; a retire may leave a file empty', t => {
  const root = project(t);
  const doc = { version: 1, edits: [
    edit('Retries', { base: RETRIES, text: '### Retries\n\nRetry once.' }),
    edit('Logging', { base: '### Logging\n\nLog twice.', text: null }),
    { file: TESTING, rule: 'Names', base: '### Names\n\nName the behaviour.', text: null, by: 'Ola' },
  ] };
  fs.writeFileSync(path.join(root, 'edits.json'), JSON.stringify(doc));
  const before = snapshot(root);
  const checked = edits(root, doc, ['--check']);
  assert.equal(checked.code, 0, checked.stderr);
  assert.deepEqual([checked.report.check, checked.report.applied.map(each => each.index), checked.report.refused.map(each => each.code), checked.report.files], [true, [1, 3], ['edit-base-moved'], [ERRORS, TESTING]]);
  assert.deepEqual(snapshot(root).map(([name, text]) => [name, text]), before.map(([name, text]) => [name, text]), '--check changes no file');

  const out = path.join(root, 'reports', 'edits-report.json');
  const written = edits(root, doc, [`--out=${out}`]);
  assert.equal(fs.readFileSync(out, 'utf8'), written.stdout, '--out holds what stdout printed, its folder made');
  assert.deepEqual({ ...written.report, check: true }, checked.report, 'the write does what the check said');
  assert.equal(read(root, TESTING), '## Tests\n', 'the last rule retired, the file stays with its title');

  const again = edits(root, doc);
  assert.deepEqual(again.report.refused.map(each => [each.index, each.code]), [[1, 'edit-base-moved'], [2, 'edit-base-moved'], [3, 'edit-rule-missing']], 'applied once, the same edits no longer match');
  assert.deepEqual(again.report.files, []);
});

test('edits: a file with CRLF line endings keeps them, and the text written takes them', t => {
  const root = project(t);
  put(root, ERRORS, ERRORS_TEXT.replace(/\n/g, '\r\n'));
  const done = edits(root, { version: 1, edits: [
    edit('Logging', { base: LOGGING, text: '### Logging\n\nLog once,\nat the edge.' }),
    edit('Budgets', { text: '### Budgets\r\n\r\nSet a budget.' }),
  ] });
  assert.deepEqual(done.report.refused, []);
  const text = read(root, ERRORS);
  assert.equal(text, ERRORS_TEXT.replace('Log once.', 'Log once,\nat the edge.').replace(/\n$/, '\n\n### Budgets\n\nSet a budget.\n').replace(/\n/g, '\r\n'));
  assert.equal(/[^\r]\n/.test(text), false, 'no bare line feed is left');
});

test('edits: a file that cannot be read as an edits file is refused whole, every departure named, and nothing is written', t => {
  const root = project(t);
  const before = snapshot(root).filter(([name]) => name !== 'edits.json');
  const refused = doc => {
    const result = edits(root, doc);
    assert.equal(result.code, 1, JSON.stringify(doc));
    assert.deepEqual([result.report.ok, result.report.applied, result.report.refused, result.report.files], [false, [], [], []]);
    assert.deepEqual(result.stderr.split('\n').filter(Boolean), result.report.invalid.map(each => `standards: ${each.message}`), 'each message is on stderr too');
    return result.report.invalid;
  };
  const missing = run(SCRIPT, ['edits', '--edits=nowhere.json'], undefined, {}, root);
  assert.equal(missing.code, 1);
  assert.deepEqual(JSON.parse(missing.stdout).invalid.map(each => [each.index, each.code]), [[null, 'edits-unreadable']]);
  assert.match(JSON.parse(missing.stdout).invalid[0].message, /^nowhere\.json: could not read the edits: ENOENT/);
  assert.match(refused('{ not json')[0].message, /^edits\.json: could not read the edits: /);
  assert.deepEqual(refused('"edits"'), [{ index: null, code: 'edits-unreadable', message: 'edits.json: could not read the edits: it holds no JSON object' }]);
  assert.deepEqual(refused({ version: '1', edits: [], note: 'x' }), [
    { index: null, code: 'edits-bad-version', message: 'edits.json: version is "1", and version 1 is the one read' },
    { index: null, code: 'edits-unknown-key', message: 'edits.json: unknown key note; the keys are version and edits' },
  ]);
  assert.deepEqual(refused({ version: 1 }), [{ index: null, code: 'edits-not-a-list', message: 'edits.json: edits is not a list' }]);

  assert.deepEqual(refused({ version: 1, edits: [
    null,
    edit('Retries', { base: RETRIES, text: '### Retries\n\nOnce.', lesson: 'x' }),
    { file: ERRORS, text: '### New\n\nText.' },
    edit('Retries'),
    edit('Logging', { base: 'Log once.', text: '### Logging\n\nNew.\n\n### Second\n\nRule.' }),
    edit('Deadlines', { base: '## Timeouts\n\n### Deadlines\n\nSet one.', text: 7 }),
    { file: 'docs/errors.md', rule: 'A', text: '### A\n\nText.', by: 'Ola' },
    { file: '.maister/docs/../../outside.md', rule: 'B', text: '### B\n\nText.', by: 'Ola' },
    { file: path.join(root, ERRORS), rule: 'C', text: '### C\n\nText.', by: 'Ola' },
    edit('Idempotency', { text: '### Idempotency\n\nOne.' }),
    edit(' Idempotency', { text: '### Idempotency\n\nTwo.' }),
  ] }), [
    { index: 1, code: 'edit-not-an-object', message: 'edit 1 is not an object' },
    { index: 2, code: 'edit-unknown-key', message: 'edit 2 has an unknown key lesson; the keys are file, rule, base, text, by and reason' },
    { index: 3, code: 'edit-missing-field', message: 'edit 3 has no rule, by' },
    { index: 4, code: 'edit-no-text', message: 'edit 4 has neither base nor text' },
    { index: 5, code: 'edit-text-not-a-rule', message: 'edit 5\'s base is not one rule: it opens with its ### line and holds no other #, ## or ### heading' },
    { index: 5, code: 'edit-text-not-a-rule', message: 'edit 5\'s text is not one rule: it opens with its ### line and holds no other #, ## or ### heading' },
    { index: 6, code: 'edit-text-not-a-rule', message: 'edit 6\'s base is not one rule: it opens with its ### line and holds no other #, ## or ### heading' },
    { index: 6, code: 'edit-text-not-a-rule', message: 'edit 6\'s text is not one rule: it opens with its ### line and holds no other #, ## or ### heading' },
    { index: 7, code: 'edit-file-outside', message: 'edit 7\'s file docs/errors.md is not a path from the project root inside .maister/docs/' },
    { index: 8, code: 'edit-file-outside', message: 'edit 8\'s file .maister/docs/../../outside.md is not a path from the project root inside .maister/docs/' },
    { index: 9, code: 'edit-file-outside', message: `edit 9's file ${path.join(root, ERRORS)} is not a path from the project root inside .maister/docs/` },
    { index: 11, code: 'edit-duplicate-rule', message: `edits 10 and 11 both edit Idempotency in ${ERRORS}` },
  ]);
  assert.deepEqual(snapshot(root).filter(([name]) => name !== 'edits.json'), before, 'an invalid file writes nothing, its valid edits included');
});

test('edits: the flags are checked as the script\'s others are, and --root names another project', t => {
  const root = project(t);
  const refusedWith = args => {
    const result = run(SCRIPT, args, undefined, {}, root);
    assert.equal(result.code, 1, args.join(' '));
    return JSON.parse(result.stdout).errors;
  };
  assert.deepEqual(refusedWith(['edits']), [{ code: 'standards-flag-needs-value', message: 'edits needs --edits: the edits file, a JSON file' }]);
  assert.deepEqual(refusedWith(['edits', '--edits=x.json', '--check=yes']).map(each => each.code), ['standards-bad-value']);
  assert.deepEqual(refusedWith(['edits', '--edits=x.json', '--chosen=a']), [{ code: 'standards-unknown-flag', message: 'unknown argument "--chosen=a"; the flags are --edits, --check, --out, --root, each written --name=value' }]);
  assert.deepEqual(refusedWith(['edits', '--edits=x.json', '--root=nowhere']).map(each => each.code), ['standards-bad-root']);
  assert.deepEqual(refusedWith(['groups', '--check']).map(each => each.code), ['standards-unknown-flag'], '--check belongs to edits alone');

  const elsewhere = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maister-edits-cwd-')));
  t.after(() => fs.rmSync(elsewhere, { recursive: true, force: true }));
  const file = path.join(elsewhere, 'handed in.json');
  fs.writeFileSync(file, JSON.stringify({ version: 1, edits: [edit('Logging', { base: LOGGING, text: null })] }));
  const result = run(SCRIPT, ['edits', `--edits=${file}`, `--root=${root}`], undefined, {}, elsewhere);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).files, [ERRORS]);
  assert.equal(read(root, ERRORS).includes('### Logging'), false);
});

test('a path from the project root: forward slashes, no drive, no leading slash, no step out', () => {
  assert.deepEqual(pathFromRoot(ERRORS), ['.maister', 'docs', 'standards', 'global', 'errors.md']);
  assert.deepEqual(pathFromRoot('CONTRIBUTING.md'), ['CONTRIBUTING.md']);
  for (const outside of ['/etc/passwd', 'C:/docs/a.md', 'c:a.md', '.maister\\docs\\a.md', '../a.md', '.maister/docs/../../a.md',
    './a.md', '.maister//a.md', '.maister/docs/', '', null, undefined, 3]) {
    assert.equal(pathFromRoot(outside), null, String(outside));
  }
  assert.equal(EDITS_ROOT, DOCS_ROOT, 'an edit sits in the project\'s docs, one spelling of the folder');
  assert.equal(DOCS_ROOT, '.maister/docs/');
});
