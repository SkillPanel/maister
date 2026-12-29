import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, freeze, freezePatch, git, gitScratch, readState, scratch, sibling, verb, write as patch } from '../helpers.mjs';

// A freeze whose git cannot read the repository (a sandbox that shows a
// worktree and not the repository it belongs to) says so, and the run gets its
// start commit later, only when the checkout's own log shows it for certain.
// Where it does not, `review-brief` works out what the change can still be
// compared with, and asks only when that is more than one thing.

const FILES = { 'src/app.mjs': 'export const a = 1;\n', 'README.md': '# App\n' };

const head = run => git(run.root, ['rev-parse', 'HEAD']).trim();
const logOf = run => path.join(run.root, '.git', 'logs', 'HEAD');
const entriesOf = run => fs.readFileSync(logOf(run), 'utf8').split('\n').filter(Boolean);

/** Rewrites the times of the entries of HEAD's log from `from` on: `start` seconds from now, one second apart. */
function dated(run, start, from = 0) {
  const base = Math.floor(Date.now() / 1000) + start;
  const lines = entriesOf(run).map((line, index) => (index < from ? line : line.replace(/> \d+ /, `> ${base + index} `)));
  fs.writeFileSync(logOf(run), `${lines.join('\n')}\n`);
}

function edit(run, file, text) {
  fs.mkdirSync(path.dirname(path.join(run.root, file)), { recursive: true });
  fs.writeFileSync(path.join(run.root, file), text);
}

function commit(run, file, text, ...flags) {
  edit(run, file, text);
  git(run.root, ['add', '--', file]);
  git(run.root, ['commit', '-q', '-m', `change ${file}`, ...flags]);
}

/** `call` with the repository out of reach: `.git` names a folder that is not there. */
function hidden(run, call) {
  const real = path.join(run.root, '.git');
  const aside = path.join(run.root, '.git-aside');
  fs.renameSync(real, aside);
  fs.writeFileSync(real, 'gitdir: /nowhere/at/all\n');
  try {
    return call();
  } finally {
    fs.unlinkSync(real);
    fs.renameSync(aside, real);
  }
}

/** A project whose run was frozen while git could not read it; `before` runs ahead of the freeze, `after` past it. */
function unread(t, { before = () => {}, after = () => {} } = {}) {
  const run = gitScratch(t, FILES);
  before(run);
  dated(run, -1000);
  const start = head(run);
  const count = entriesOf(run).length;
  const frozen = hidden(run, () => verb(['write-state', `--state=${run.state}`], freezePatch().patch));
  assert.equal(frozen.code, 0, frozen.stderr);
  after(run);
  if (fs.existsSync(logOf(run))) dated(run, 100, count);
  return { ...run, start, frozen };
}

const nextWrite = run => {
  const result = verb(['write-state', `--state=${run.state}`], { task: { title: 'Renamed' } });
  assert.equal(result.code, 0, result.stderr);
  return result;
};

const brief = (run, flags = []) => {
  const result = verb(['review-brief', `--state=${run.state}`, ...flags]);
  return { ...result, json: result.code === 0 ? JSON.parse(fs.readFileSync(result.stdout.trim(), 'utf8')) : null };
};

/** The findings list and the label-to-commit lines of a refused brief. */
function choicesOf(result) {
  assert.equal(result.code, 1, result.stdout);
  assert.match(result.stderr, /^review-brief-no-base: /);
  const lines = result.stderr.split(/\r?\n/);
  const flags = Object.fromEntries(lines.map(line => /^base "(.+)": --base=([0-9a-f]+)$/.exec(line)).filter(Boolean).map(([, label, sha]) => [label, sha]));
  const list = lines.find(line => line.startsWith('findings: '));
  return { flags, findings: list === undefined ? null : JSON.parse(list.slice('findings: '.length)) };
}

test('unread base: a .git that git cannot read warns at the freeze, at the project root and above it', t => {
  const run = unread(t);
  assert.match(run.frozen.stderr, /warning: base-commit-unrecorded: git can't read this project's repository \(.+\), so the run does not know yet which commit its changes start from\. The work can go on\. The run tries again at each step; if it can't be certain, the check of the finished work may ask you what to compare with\. If this session runs in a sandbox, let it read the folder that holds the repository's \.git data/);
  const { task } = readState(run);
  assert.equal(task.base_commit, undefined);
  assert.equal(task.base_unread.why, 'unreadable');
  assert.match(task.base_unread.at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);

  const outer = scratch(t).root;
  fs.writeFileSync(path.join(outer, '.git'), 'gitdir: /nowhere/at/all\n');
  const below = sibling({ root: path.join(outer, 'packages', 'app') }, { type: 'development', name: '2026-01-05-sample' });
  const frozen = verb(['write-state', `--state=${below.state}`], freezePatch().patch);
  assert.equal(frozen.code, 0, frozen.stderr);
  assert.match(frozen.stderr, /warning: base-commit-unrecorded: git can't read/);
});

test('unread base: a base_unread sent in a patch is dropped with a note', t => {
  const run = gitScratch(t, FILES);
  freeze(run);
  const result = verb(['write-state', `--state=${run.state}`], { task: { base_unread: { at: '2026-01-01T00:00:00Z', why: 'unreadable' } } });
  assert.match(result.stderr, /note: ignored the supplied task\.base_unread/);
  assert.equal(readState(run).task.base_unread, undefined);
});

const CERTAIN = {
  'nothing moved': {},
  'the run committed': { after: run => { commit(run, 'src/b.mjs', 'b\n'); commit(run, 'src/c.mjs', 'c\n'); } },
  'the run amended its own commit': { after: run => { commit(run, 'src/b.mjs', 'b\n'); commit(run, 'src/b.mjs', 'b2\n', '--amend'); } },
  'the run opened a branch at the same commit': { after: run => { git(run.root, ['switch', '-q', '-c', 'work']); commit(run, 'src/b.mjs', 'b\n'); } },
  'the branch was cut from another feature branch': {
    before: run => { git(run.root, ['switch', '-q', '-c', 'first']); commit(run, 'src/first.mjs', '1\n'); git(run.root, ['switch', '-q', '-c', 'second']); },
    after: run => commit(run, 'src/b.mjs', 'b\n'),
  },
};
for (const [name, moves] of Object.entries(CERTAIN)) {
  test(`unread base: filled in where the log is certain: ${name}`, t => {
    const run = unread(t, moves);
    const result = nextWrite(run);
    assert.match(result.stderr, /note: filled in the commit this run started from, which git could not read at the start; taken from the repository's own log of this checkout/);
    const { task } = readState(run);
    assert.equal(task.base_unread, undefined);
    assert.equal(task.base_commit.sha, run.start);
    assert.deepEqual(task.base_commit.dirty, []);
    assert.equal(task.base_commit.filled.from, "the repository's own log of this checkout");
    assert.doesNotMatch(nextWrite(run).stderr, /filled in/, 'once');
    assert.deepEqual(readState(run).task.base_commit, task.base_commit);
  });
}

/** Another line of work: a branch `other` one commit ahead of where HEAD stands. */
function other(run) {
  const on = git(run.root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  git(run.root, ['switch', '-q', '-c', 'other']);
  commit(run, 'src/other.mjs', 'o\n');
  git(run.root, ['switch', '-q', on]);
}
const UNCERTAIN = {
  'a merge': { before: other, after: run => { commit(run, 'src/b.mjs', 'b\n'); git(run.root, ['merge', '-q', '--no-edit', 'other']); } },
  'a fast-forward': { before: other, after: run => git(run.root, ['merge', '-q', '--ff-only', 'other']) },
  'a pull': { before: run => { other(run); git(run.root, ['remote', 'add', 'here', '.']); }, after: run => git(run.root, ['pull', '-q', '--ff-only', 'here', 'other']) },
  'a rebase': { before: other, after: run => { commit(run, 'src/b.mjs', 'b\n'); git(run.root, ['rebase', '-q', 'other']); } },
  'a reset': { before: other, after: run => git(run.root, ['reset', '-q', '--hard', 'other']) },
  'a switch to another branch': { before: other, after: run => git(run.root, ['switch', '-q', 'other']) },
  'a log with a gap': { after: run => { commit(run, 'src/b.mjs', 'b\n'); commit(run, 'src/c.mjs', 'c\n'); fs.writeFileSync(logOf(run), `${entriesOf(run).filter((_, index) => index !== 1).join('\n')}\n`); } },
  'no log': { after: run => fs.rmSync(logOf(run)) },
};
for (const [name, moves] of Object.entries(UNCERTAIN)) {
  test(`unread base: not filled in after ${name}`, t => {
    const run = unread(t, moves);
    assert.doesNotMatch(nextWrite(run).stderr, /filled in/);
    const { task } = readState(run);
    assert.equal(task.base_commit, undefined);
    assert.equal(task.base_unread.why, 'unreadable');
  });
}

test('unread base: not filled in when a move falls in the second of the freeze, or the log goes back in time', t => {
  const same = unread(t);
  dated(same, Math.floor(Date.parse(readState(same).task.base_unread.at) / 1000) - Math.floor(Date.now() / 1000));
  nextWrite(same);
  assert.equal(readState(same).task.base_commit, undefined);

  const back = unread(t, { before: run => commit(run, 'src/b.mjs', 'b\n') });
  const [first, second] = entriesOf(back);
  fs.writeFileSync(logOf(back), `${first.replace(/> \d+ /, '> 2000000 ')}\n${second.replace(/> \d+ /, '> 1000000 ')}\n`);
  nextWrite(back);
  assert.equal(readState(back).task.base_commit, undefined);
});

test('unread base: a run frozen before base_unread was recorded is never filled in', t => {
  const run = unread(t);
  fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replace(/^ {2}base_unread: .*\n/m, ''));
  nextWrite(run);
  assert.equal(readState(run).task.base_commit, undefined);
});

test('unread base: review-brief fills it in itself and says where the base comes from, and a move keeps the record', t => {
  const run = unread(t, { after: each => { git(each.root, ['switch', '-q', '-c', 'work']); commit(each, 'src/b.mjs', 'b\n'); } });
  const built = brief(run);
  assert.equal(built.code, 0, built.stderr);
  assert.equal(built.json.base, run.start);
  const said = "The start commit was filled in after the start, from the repository's own log. Files that were already changed when the run started are not told apart.";
  assert.equal(built.json.base_from, said);
  const { filled } = readState(run).task.base_commit;

  git(run.root, ['switch', '-q', 'main']);
  commit(run, 'src/other.mjs', 'o\n');
  git(run.root, ['switch', '-q', 'work']);
  git(run.root, ['merge', '-q', '--no-edit', 'main']);
  const moved = verb(['move-base', `--state=${run.state}`, '--to=main']);
  assert.equal(moved.code, 0, moved.stderr);
  const record = readState(run).task.base_commit;
  assert.equal(record.filled, undefined);
  assert.deepEqual(record.previous[0].filled, filled);
  assert.equal(brief(run).json.base_from, said);
});

/** A branch with its own work before the run, which then merged `other` and left an edit uncommitted. */
const THREE = {
  before: run => { other(run); git(run.root, ['switch', '-q', '-c', 'work']); commit(run, 'src/early.mjs', 'e\n'); },
  after: run => { commit(run, 'src/b.mjs', 'b\n'); git(run.root, ['merge', '-q', '--no-edit', 'other']); edit(run, 'README.md', '# Edited\n'); },
};

test('unread base: several comparisons are asked in plain words with their file counts and no commit id', t => {
  const run = unread(t, THREE);
  const refused = brief(run);
  const { flags, findings } = choicesOf(refused);
  assert.deepEqual(flags, {
    'Everything since the run started': run.start,
    'Everything that is not in main yet': git(run.root, ['rev-parse', 'main']).trim(),
    'Only what is not committed yet': head(run),
  });
  assert.deepEqual(findings, { findings: [{
    id: 'start-commit',
    severity: 'warning',
    title: 'git could not be read when this run started, so where its changes begin is not certain',
    evidence: 'The check compares the project as it is now with an earlier state and looks only at the difference. Each choice sets that earlier state.',
    options: [
      { label: 'Everything since the run started', description: '3 files. Includes what a merge or an update brought in since.' },
      { label: 'Everything that is not in main yet', description: '4 files. Includes work done on this branch before the run.' },
      { label: 'Only what is not committed yet', description: '1 file. Leaves out everything already committed.' },
    ],
    recommended: null,
  }] });
  assert.doesNotMatch(JSON.stringify(findings), /[0-9a-f]{12}/);

  const chosen = brief(run, [`--base=${run.start}`]);
  assert.equal(chosen.json.base_from, 'The run did not record its start commit. You chose what to compare with: Everything since the run started.');
  fs.writeFileSync(path.join(run.dir, 'verification', 'findings-1.json'), '{}');
  const later = brief(run);
  assert.equal(later.code, 0, later.stderr);
  assert.equal(later.json.cycle, 2);
  assert.equal(later.json.base, run.start, 'the next cycle keeps the choice');
  assert.equal(later.json.base_from, chosen.json.base_from);

  const partly = brief(run, ['--base=HEAD']);
  assert.equal(partly.json.base_from, 'The run did not record its start commit. You chose to compare only the work that is not committed yet; anything this run already committed was not checked.');
});

test('unread base: finding-brief takes the printed list as it stands', t => {
  const run = unread(t, THREE);
  const { findings } = choicesOf(brief(run));
  const reviewing = scratch(t);
  freeze(reviewing, { definition: path.join(FIXTURES, 'definitions/finding-review.yml') });
  patch(reviewing, { nodes: { review: { status: 'running' } } });
  fs.writeFileSync(path.join(reviewing.dir, 'list.json'), JSON.stringify(findings));
  const asked = verb(['finding-brief', `--state=${reviewing.state}`, '--node=review', '--findings-file=list.json']);
  assert.equal(asked.code, 0, asked.stderr);
  const { questions } = JSON.parse(asked.stdout);
  assert.equal(questions.length, 1);
  assert.equal(questions[0].question, 'git could not be read when this run started, so where its changes begin is not certain — how should it be settled?');
  assert.deepEqual(questions[0].options.map(option => option.label), [...findings.findings[0].options.map(option => option.label), 'Accept the risk and list it']);
});

test('unread base: comparisons that show the same difference are one, and it is taken without a question', t => {
  // Cut from main with no work of its own before the run: "not in main" and "since the start" are the same.
  const run = unread(t, {
    before: each => { git(each.root, ['switch', '-q', '-c', 'work']); },
    after: each => { commit(each, 'src/b.mjs', 'b\n'); git(each.root, ['switch', '-q', '-c', 'side']); git(each.root, ['reset', '-q', '--soft', 'HEAD~1']); git(each.root, ['commit', '-q', '-m', 'again']); },
  });
  const built = brief(run);
  assert.equal(built.code, 0, built.stderr);
  assert.equal(built.json.base, run.start);
  assert.match(built.stderr, /warning: review-brief-base-worked-out: the run recorded no start commit and only one comparison is possible \(Everything since the run started\), so it is used; say so in the report and ask nobody/);
  assert.equal(built.json.base_from, 'The run did not record its start commit. Only one comparison was possible: Everything since the run started.');
});

const PARTLY = {
  'the run works on the default branch': () => {},
  'no default branch is found': run => git(run.root, ['branch', '-q', '-m', 'main', 'trunk']),
};
for (const [name, prepare] of Object.entries(PARTLY)) {
  test(`unread base: only uncommitted work left to compare says committed work was not checked: ${name}`, t => {
    const run = unread(t, { after: each => { commit(each, 'src/b.mjs', 'b\n'); prepare(each); edit(each, 'README.md', '# Edited\n'); fs.rmSync(logOf(each)); } });
    const built = brief(run);
    assert.equal(built.code, 0, built.stderr);
    assert.deepEqual(built.json.changed.map(each => each.path), ['README.md']);
    assert.match(built.stderr, /warning: review-brief-base-worked-out: the run recorded no start commit and only the work that is not committed yet can be compared; anything this run already committed is not checked\. Say so in the report, never that the whole run was checked, and ask nobody/);
    assert.equal(built.json.base_from, 'The run did not record its start commit. Only the work that is not committed yet could be compared; anything this run already committed was not checked.');
  });
}

test('unread base: with no comparison left nobody is asked, and a repository git cannot read is not called a folder outside git', t => {
  const run = unread(t, { after: each => fs.rmSync(logOf(each)) });
  const refused = brief(run);
  assert.equal(choicesOf(refused).findings, null);
  assert.match(refused.stderr, /No comparison is left to offer: none shows a changed file\. Ask nobody/);

  const blind = hidden(run, () => brief(run));
  assert.equal(blind.code, 1);
  assert.match(blind.stderr, /^review-brief-git-unavailable: /);
});
