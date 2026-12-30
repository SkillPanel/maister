import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, ROOT, freeze, readState, scratch, verb, write } from '../helpers.mjs';
import { choiceName, parseChoice, pointName, riskOf, riskText } from '../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs';
import { runChoices } from '../../plugins/maister/skills/workflow-engine/scripts/lib/open-choices.mjs';
import { QUESTION_ID } from '../../plugins/maister/skills/workflow-engine/scripts/lib/question-set.mjs';

// A product choice a document leaves open has one marked form,
// `Your choice: <question>? → <way> | <way>`. The record reads it in three
// spellings and stores it in one typed shape; a form that does not read stays
// the ordinary open risk it was, and never refuses a write.

const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const QUESTION = 'Can a book that is lent out join the reading queue?';
const NAME = 'choice-can-a-book-that-is-lent-a9f51352';
const FORM = `Your choice: ${QUESTION} → Yes — it waits for its return | No`;
const WAYS = [{ id: 'way-1', way: 'Yes', brings: 'it waits for its return' }, { id: 'way-2', way: 'No' }];
const STORED = { risk: QUESTION, tag: 'open', ways: WAYS, choice: NAME };

// A closing step is told which plain open points carry no mark; a marked choice is not counted.
const UNSAID = 'note: open points of node_summaries.draft.risks: 1 of 1 do not say why they are left: add left, one of tried, permission, choice, waits; 1 of 1 do not say what harm they could do: add harm, one of fault, access, data, money, promise, none';
const notesOf = result => `${result.stdout}\n${result.stderr}`.split('\n').filter(line => line.startsWith('note: '));

function started(t) {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  return run;
}

/** Writes `risks` on `node` and returns the write's notes and the stored list. */
function recorded(run, risks, node = 'draft') {
  const result = write(run, { node_summaries: { [node]: { summary: 'S.', risks } } });
  assert.equal(result.code, 0, result.stderr);
  return { notes: notesOf(result), risks: readState(run).node_summaries[node].risks };
}

test('the three spellings read alike, are stored in one typed shape and print back whole', t => {
  const spellings = [FORM, { risk: FORM, tag: 'open' }, { risk: QUESTION, tag: 'open', ways: [{ way: 'Yes', brings: 'it waits for its return' }, { way: 'No' }] }];
  for (const item of spellings) {
    assert.deepEqual(riskOf(item), { risk: QUESTION, tag: 'open', change: null, ways: WAYS, choice: NAME });
    assert.equal(riskText(riskOf(item)), FORM);
  }
  assert.deepEqual(riskOf({ ...STORED, tag: 'resolved', answer: 'Yes' }),
    { risk: QUESTION, tag: 'resolved', change: null, ways: WAYS, choice: NAME, answer: 'Yes' });
  assert.equal(riskOf({ ...STORED, left_open: true }).left_open, true);

  const run = started(t);
  for (const item of spellings) assert.deepEqual(recorded(run, [item]), { notes: [], risks: [STORED] });
  const bytes = fs.readFileSync(run.state, 'utf8');
  recorded(run, readState(run).node_summaries.draft.risks);
  assert.deepEqual(readState(run).node_summaries.draft.risks, [STORED], 'a stored choice sent back is the same choice');
  assert.equal(fs.readFileSync(run.state, 'utf8').split('node_summaries:')[1], bytes.split('node_summaries:')[1]);

  // A checkpoint over it still works, and shows it as an open risk.
  write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } } });
  write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed the draft.' } } });
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--checkpoint']);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).risks.open.map(each => each.risk), [QUESTION]);
  assert.ok(verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--oneline']).stdout.includes(FORM));
});

test('reading rules: bold, case, both arrows, a reason after a dash, a dropped "(recommended)", any number of ways', () => {
  const read = { question: 'Keep it?', ways: [{ id: 'way-1', way: 'Yes' }, { id: 'way-2', way: 'No' }] };
  for (const text of [
    'Your choice: Keep it? → Yes | No',
    'YOUR CHOICE: Keep it? -> Yes | No',
    '**Your choice:** Keep it? → Yes | No',
    '**your choice**: Keep it? → Yes | No',
    '**Your choice: Keep it?** → Yes | No',
    'Your choice: Keep it?\n  → Yes |\n  No',
    'Your choice: Keep it? → Yes (Recommended) | No',
    'Your choice: Keep it? → Yes | | yes | No',
  ]) assert.deepEqual(parseChoice(text), read, text);
  for (const text of ['open: Your choice: Keep it? → Yes | No', 'keep-it: Your choice: Keep it? → Yes | No']) {
    assert.deepEqual(riskOf(text).ways, read.ways, text);
  }
  assert.deepEqual(parseChoice('Your choice: Keep it? → Yes (recommended) — a — b | No — c (recommended) | Maybe | Later | Never/ever').ways, [
    { id: 'way-1', way: 'Yes', brings: 'a — b' }, { id: 'way-2', way: 'No', brings: 'c' },
    { id: 'way-3', way: 'Maybe' }, { id: 'way-4', way: 'Later' }, { id: 'way-5', way: 'Never/ever' },
  ]);
  assert.equal(riskText(riskOf('Your choice: Keep it → Yes | No')), 'Your choice: Keep it? → Yes | No', 'a missing question mark is added when shown');
  assert.equal(parseChoice('You have not yet chosen between yes and no'), null);
  assert.equal(parseChoice('Make your choice: yes or no'), null);
});

test('a malformed choice stays the open risk it was, with one exact note, and the write lands', t => {
  const run = started(t);
  const cases = [
    ['Your choice: → Yes | No', 'asks no question'],
    ['Your choice: Keep it?', 'names no ways'],
    ['Your choice: Keep it? →', 'names no ways'],
    ['Your choice: Keep it? → Yes', 'names fewer than two ways'],
    ['Your choice: Keep it? → Yes | yes', 'names fewer than two ways'],
    ...['Ask me first', 'Go on without choosing', 'more details', 'None of the above', 'Unanswered']
      .map(words => [`Your choice: Keep it? → Yes | ${words}`, `uses "${words}" as a way, which the question itself offers`]),
    [{ risk: 'Keep it?', tag: 'open', ways: [{ way: 'Yes' }] }, 'names fewer than two ways'],
    [{ risk: 'Keep it?', tag: 'open', ways: 'Yes or no' }, 'names no ways'],
  ];
  for (const [item, reason] of cases) {
    const { notes, risks } = recorded(run, ['open: thin corpus', item]);
    assert.deepEqual(notes, [`note: node_summaries.draft.risks[1] is marked as your choice but ${reason}; it is kept as an open risk. `
      + 'Write it as "Your choice: <question>? → <way> — <what it changes> | <way> — <what it changes> | Leaning: <way> — <why>"']);
    assert.deepEqual(risks, ['open: thin corpus', typeof item === 'string' ? item : { ...item, point: pointName(riskOf(item)) }]);
    assert.equal(riskOf(item).tag, 'open');
    assert.ok(!Object.hasOwn(riskOf(item), 'ways'));
  }
});

test('the name comes from the question\'s words, always fits a question id, and a sent one counts only when recorded', t => {
  assert.equal(choiceName(QUESTION), NAME);
  assert.equal(choiceName('  can a book that  is lent out\njoin the reading queue'), NAME, 'case, spaces and closing punctuation do not count');
  assert.match(choiceName('Où placer l\'été à Łódź?'), /^choice-ou-placer-l-ete-a-odz-[0-9a-f]{8}$/);
  assert.match(choiceName('この本は?'), /^choice-[0-9a-f]{8}$/);
  for (const question of [QUESTION, 'この本は?', `${'x'.repeat(60)}?`, 'Internationalisation everywhere?']) {
    assert.match(choiceName(question), QUESTION_ID);
  }

  const run = started(t);
  const reworded = { risk: 'May a lent book be queued?', tag: 'open', ways: [{ way: 'Yes' }, { way: 'No' }] };
  const own = choiceName(reworded.risk);
  const unknown = recorded(run, [{ ...reworded, choice: NAME }]);
  assert.equal(unknown.risks[0].choice, own);
  assert.deepEqual(unknown.notes, [`note: node_summaries.draft.risks[0] names the choice ${JSON.stringify(NAME)}, which this run has not recorded; it is recorded as ${own}`]);

  const other = started(t);
  recorded(other, [FORM]);
  const known = recorded(other, [{ ...reworded, choice: NAME }], 'review');
  assert.deepEqual(known.notes, []);
  assert.equal(known.risks[0].choice, NAME, 'a reworded copy is the same choice');
});

test('markup and quote style do not count in a name, and a mark inside a word does', () => {
  const alike = [
    ['May an admin remove a book?', ['May an `admin` remove a book?', 'May an **admin** remove a book?', 'May an __admin__ remove a book?', 'May an *admin* remove a book?',
      'May an _admin_ remove a book?', '**May an `admin` remove a book?**', 'May an **`admin`** remove a *book*?', 'May an ***admin*** remove a book?']],
    ["Is a reader's \"own\" list private?", ['Is a reader’s “own” list private?', 'Is a reader‘s „own‟ list private?']],
  ];
  for (const [plain, copies] of alike) for (const copy of copies) assert.equal(choiceName(copy), choiceName(plain), copy);
  for (const [one, other] of [
    ['Keep user_id_map?', 'Keep useridmap?'], ['Keep _user_id_?', 'Keep userid?'], ['Is it 2*3*4?', 'Is it 234?'],
    ['Keep *.js or *.ts?', 'Keep .js or .ts?'], ['Keep _id or _key here?', 'Keep id or key here?'],
  ]) assert.notEqual(choiceName(one), choiceName(other), one);
});

test('ways stand on a later risk and are dropped from another tag; a patch\'s answer and left_open are dropped', t => {
  const run = started(t);
  const later = recorded(run, [{ risk: FORM, tag: 'later', step: 'publish' }]);
  assert.deepEqual(later, { notes: [], risks: [{ ...STORED, tag: 'later', step: 'publish' }] });
  assert.equal(riskOf(later.risks[0]).step, 'publish');

  const fresh = started(t);
  const traded = recorded(fresh, [{ risk: QUESTION, tag: 'tradeoff', ways: WAYS }]);
  assert.deepEqual(traded.risks, [{ risk: QUESTION, tag: 'tradeoff' }]);
  assert.deepEqual(traded.notes, ['note: dropped the ways of node_summaries.draft.risks[0]: it is tagged tradeoff, and only an open, later or resolved item is a choice']);

  const settled = recorded(fresh, [{ ...STORED, answer: 'Yes', left_open: true }]);
  assert.deepEqual(settled.risks, [STORED]);
  assert.deepEqual(settled.notes, ['note: dropped the answer and left_open of node_summaries.draft.risks[0]; the writer records them from a person\'s answer, so no patch sets them']);
});

test('a choice a later write leaves out is kept after the items sent, and a copy that lost its ways gets them back', t => {
  const run = started(t);
  recorded(run, ['open: thin corpus', FORM]);
  const kept = `note: kept the choice "${QUESTION}" in node_summaries.draft.risks, which this write left out`;
  assert.deepEqual(recorded(run, ['open: the tone is uneven']), { notes: [kept], risks: ['open: the tone is uneven', STORED] });
  assert.deepEqual(recorded(run, []), { notes: [kept], risks: [STORED] });
  assert.deepEqual(recorded(run, null), { notes: [kept], risks: [STORED] });
  assert.deepEqual(recorded(run, [{ risk: QUESTION, tag: 'open' }]),
    { notes: [`note: kept the ways of the choice "${QUESTION}" at node_summaries.draft.risks[0], which this write left out`], risks: [STORED] });
  assert.deepEqual(recorded(run, [{ risk: QUESTION, tag: 'open', answer: 'Yes' }]).risks, [STORED], 'and no answer comes in with it');

  // A write that sends no risks touches none, and another step's list is its own.
  const untouched = write(run, { node_summaries: { draft: { summary: 'Again.' } } });
  assert.deepEqual(notesOf(untouched), []);
  assert.deepEqual(readState(run).node_summaries.draft.risks, [STORED]);
  assert.deepEqual(recorded(run, ['open: x'], 'review'), { notes: [], risks: ['open: x'] });
});

test('an ordinary risk with an arrow reads and is stored as before', t => {
  const risks = ['open: thin corpus → gather | sort more', { risk: 'The tone is uneven', tag: 'open', change: 'rewrite it' }, 'recommend stop: no source → find one'];
  assert.deepEqual(riskOf(risks[0]), { risk: 'thin corpus', tag: 'open', change: 'gather | sort more' });
  assert.equal(riskText(riskOf(risks[0])), 'thin corpus → gather | sort more');
  assert.deepEqual(riskOf(risks[1]), { risk: 'The tone is uneven', tag: 'open', change: 'rewrite it' });
  const run = started(t);
  assert.deepEqual(recorded(run, risks), { notes: [], risks: [risks[0], { ...risks[1], point: pointName(risks[1]) }, risks[2]] }, 'only a typed open one gains its name');
});

// The lift: a choice a step's document marks and its record lacks is added when
// the step closes. The run freezes a copy of the review loop that declares its
// draft a document.

const MARKED = `# Draft\n\n## TL;DR\nYou get a queue.\n\n## Open Questions / Risks\n- ${FORM}\n`;
const LIFTED = `note: added to draft's open items the choice "${QUESTION}", marked in outputs/draft.md`;

/** A run of the review loop whose draft is declared a document; `text` is written as its draft. */
function lifting(t, text = MARKED) {
  const run = scratch(t);
  const dir = path.join(run.dir, '..', '..', 'definitions');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'lifting.yml'), `${fs.readFileSync(REVISE, 'utf8')}document_kinds:\n  draft: {doc: document}\n`);
  fs.copyFileSync(path.join(FIXTURES, 'definitions/revise.md'), path.join(dir, 'lifting.md'));
  freeze(run, { definition: path.join(dir, 'lifting.yml') });
  if (text !== null) {
    fs.mkdirSync(path.join(run.dir, 'outputs'), { recursive: true });
    fs.writeFileSync(path.join(run.dir, 'outputs/draft.md'), text);
  }
  return run;
}

const complete = (run, summary = { summary: 'S.' }) => write(run, {
  nodes: { draft: { status: 'completed', values: { needs_figures: false } } },
  node_summaries: { draft: summary },
});

test('a marked choice missing from the record is added with its note when the step closes', t => {
  const run = lifting(t);
  const result = complete(run, { summary: 'S.', risks: ['open: thin corpus'] });
  // The plain point may be the same choice in the step's own words, which nothing can tell: the second note asks.
  assert.deepEqual(notesOf(result), [LIFTED,
    'note: draft\'s open items also hold "thin corpus". Where one of these asks the same as a choice added here, send node_summaries.draft.risks again without it, or the person is shown it twice', UNSAID]);
  assert.deepEqual(readState(run).node_summaries.draft.risks, ['open: thin corpus', STORED]);
});

test('nothing is added when the step holds the name under any tag, or a person has answered the question', t => {
  for (const risks of [[FORM], [{ ...STORED, tag: 'later', step: 'publish' }], [{ risk: QUESTION, tag: 'followup' }]]) {
    const run = lifting(t);
    const result = complete(run, { summary: 'S.', risks });
    assert.deepEqual(notesOf(result), []);
    assert.equal(readState(run).node_summaries.draft.risks.length, 1);
  }
  for (const answer of [{ question: QUESTION, answer: 'Yes', by: 'operator' }, { question_id: NAME, answer: 'Yes', by: 'operator' }]) {
    const run = lifting(t);
    const result = complete(run, { summary: 'S.', decisions: [answer] });
    assert.deepEqual(notesOf(result), []);
    assert.equal(readState(run).node_summaries.draft.risks, undefined);
  }
});

test('a later write keeps a lifted choice, and a mend write that leaves it out still ends with it in the record', t => {
  const run = lifting(t);
  complete(run);
  assert.deepEqual(readState(run).node_summaries.draft.risks, [STORED]);
  const mend = recorded(run, ['open: thin corpus']);
  assert.deepEqual(mend.risks, ['open: thin corpus', STORED]);
  assert.equal(mend.notes.length, 1);
});

/** `run` closed, reviewed and sent back, its draft's document rewritten to `text` when given. */
function again(run, text, summary, review = { summary: 'Reviewed.' }) {
  assert.equal(complete(run, summary).code, 0);
  write(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } });
  write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review } });
  const revised = verb(['gate-revise', `--state=${run.state}`, '--node=review-approval', '--option=send-back'], { note: 'Tighten the intro' });
  assert.equal(revised.code, 0, revised.stderr);
  if (text !== undefined) fs.writeFileSync(path.join(run.dir, 'outputs/draft.md'), text);
  return run;
}

const UNMARKED = '# Draft\n\n## TL;DR\nYou get a queue.\n';
const leftOutOf = result => result.stderr.split('\n').filter(line => line.startsWith('warning: choice-left-out:'));
const draftRisks = run => readState(run).node_summaries.draft.risks;

test('a step that runs again and closes without the choice in its document or list keeps it, with a warning that names it', t => {
  const run = again(lifting(t), UNMARKED);
  const result = complete(run, { summary: 'Again.', risks: ['open: x'] });
  assert.deepEqual(notesOf(result), [UNSAID]);
  assert.deepEqual(draftRisks(run), ['open: x', STORED]);
  const [warning, ...more] = leftOutOf(result);
  assert.deepEqual(more, []);
  assert.ok(warning.startsWith(`warning: choice-left-out:draft — node_summaries.draft.risks leaves out the choice "${QUESTION}", which nobody has answered, so it is kept and still asked. `), warning);
  assert.ok(warning.includes(`question_id: ${NAME}`) && warning.includes(`choice: ${NAME}`), warning);

  // The item the warning prints closes it, and nothing brings it back.
  const closed = complete(run, { summary: 'Again.', risks: [JSON.parse(/\{.*\}/.exec(warning)[0])] });
  assert.deepEqual([closed.code, leftOutOf(closed)], [0, []]);
  assert.deepEqual(runChoices(readState(run)), []);
});

test('a typed choice on a step with no document is kept the same way, and `resolved` never closes it', t => {
  const run = again(started(t), undefined, { summary: 'S.', risks: [FORM] });
  const result = complete(run, { summary: 'Again.', risks: ['open: x'] });
  assert.equal(leftOutOf(result).length, 1);
  assert.deepEqual(draftRisks(run), ['open: x', STORED]);
  complete(run, { summary: 'Again.', risks: [{ risk: QUESTION, tag: 'resolved' }] });
  assert.deepEqual(draftRisks(run), [STORED]);
});

test('a choice reworded under its name replaces the old words, and one reworded without it leaves both, warned of', t => {
  const words = 'May someone queue a book that is out?';
  const named = again(started(t), undefined, { summary: 'S.', risks: [FORM] });
  const quiet = complete(named, { summary: 'Again.', risks: [{ risk: words, tag: 'open', ways: WAYS, choice: NAME }] });
  assert.deepEqual(leftOutOf(quiet), []);
  assert.deepEqual(draftRisks(named).map(each => [each.risk, each.choice]), [[words, NAME]]);

  const bare = again(started(t), undefined, { summary: 'S.', risks: [FORM] });
  const warned = complete(bare, { summary: 'Again.', risks: [{ risk: words, tag: 'open', ways: WAYS }] });
  assert.equal(leftOutOf(warned).length, 1);
  assert.deepEqual(draftRisks(bare).map(each => each.risk), [words, QUESTION]);
});

test('an answer in the same write is no choice left out, and a choice answered before may leave the list', t => {
  const run = again(started(t), undefined, { summary: 'S.', risks: [FORM] });
  const answered = complete(run, { summary: 'Again.', risks: [], decisions: [{ by: 'operator', question_id: NAME, question: QUESTION, answer: 'No' }] });
  assert.deepEqual(leftOutOf(answered), []);
  assert.deepEqual(draftRisks(run).map(each => [each.tag, each.answer]), [['resolved', 'No']]);

  const settled = again(started(t), undefined, { summary: 'S.', risks: [FORM], decisions: [{ by: 'operator', question_id: NAME, question: QUESTION, answer: 'No' }] });
  const result = complete(settled, { summary: 'Again.', risks: ['open: x'] });
  assert.deepEqual([leftOutOf(result), notesOf(result)], [[], [UNSAID]]);
  assert.deepEqual(draftRisks(settled), ['open: x']);
  assert.equal(readState(settled).node_summaries.draft.decisions[0].answer, 'No', 'the answer stands');
});

test('each step holding the choice keeps its own copy, warned of as it closes', t => {
  const run = again(started(t), undefined, { summary: 'S.', risks: [FORM] }, { summary: 'Reviewed.', risks: [FORM] });
  assert.equal(leftOutOf(complete(run, { summary: 'Again.', risks: [] })).length, 1);
  const review = write(run, { nodes: { figures: { status: 'skipped' }, review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.', risks: [] } } });
  assert.match(leftOutOf(review)[0], /^warning: choice-left-out:review /);
  assert.deepEqual(runChoices(readState(run)).map(each => [each.choice, each.state, each.nodes]), [[NAME, 'unanswered', ['draft', 'review']]]);

  // A step the change resets keeps its summary, and one that sends no risks touches none.
  const untouched = again(started(t), undefined, { summary: 'S.', risks: [FORM] });
  assert.deepEqual(draftRisks(untouched), [STORED]);
  assert.deepEqual(leftOutOf(complete(untouched, { summary: 'Again.' })), []);
  assert.deepEqual(draftRisks(untouched), [STORED]);
});

test('a missing or unreadable document adds nothing and the write lands', t => {
  const missing = lifting(t, null);
  assert.deepEqual(notesOf(complete(missing)), []);
  assert.equal(readState(missing).node_summaries.draft.risks, undefined);
  const unreadable = lifting(t, null);
  fs.mkdirSync(path.join(unreadable.dir, 'outputs/draft.md'), { recursive: true });
  assert.deepEqual(notesOf(complete(unreadable)), []);
  assert.equal(readState(unreadable).nodes?.draft?.status ?? readState(unreadable).workflow.nodes.draft.status, 'completed');
});

test('a way that does not say what it changes is warned of once, sent or lifted from a document, and the write lands with the key left out', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  const bare = result => result.stderr.split('\n').filter(line => line.startsWith('warning: choice-way-bare:'));
  const send = risks => write(run, { node_summaries: { draft: { summary: 'Drafted.', risks } } });
  const form = `Your choice: ${QUESTION} → Yes — it waits for its return | No`;
  const first = bare(send([form, 'open: thin corpus']));
  assert.equal(first.length, 1);
  assert.ok(first[0].startsWith(`warning: choice-way-bare:draft — the choice "${QUESTION}" does not say what "No" changes, so the person choosing sees only its name.`), first[0]);
  assert.deepEqual(readState(run).node_summaries.draft.risks[0].ways, [{ id: 'way-1', way: 'Yes', brings: 'it waits for its return' }, { id: 'way-2', way: 'No' }]);
  assert.deepEqual(bare(send([form])), [], 'said once');
  assert.deepEqual(bare(send([`Your choice: ${QUESTION} → Yes — it waits for its return | No — the reader sees it is lent out`])), []);
  assert.equal(readState(run).node_summaries.draft.risks[0].ways[1].brings, 'the reader sees it is lent out', 'the mended form takes its place');

  const lifted = lifting(t, '# Draft\n\n## TL;DR\nYou get a queue.\n\n## Open Questions / Risks\n- Your choice: Who may remove a book? → Its owner | Anyone\n');
  const result = complete(lifted);
  assert.match(bare(result).join('\n'), /does not say what "Its owner" and "Anyone" change, so the person choosing sees only their names/);
});

test('every place that shows the marked form shows what each way changes', () => {
  const files = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (/\.(md|mjs)$/.test(entry.name)) files.push(file);
    }
  };
  for (const dir of ['plugins/maister', 'docs']) walk(path.join(ROOT, dir));
  let shown = 0;
  for (const file of files) {
    for (const [form] of fs.readFileSync(file, 'utf8').replace(/\n \* /g, ' ').matchAll(/Your choice: [<[][^`"']*?\?\s*→[^`"']*/g)) {
      const ways = form.slice(form.indexOf('→') + 1).split('|').filter(part => !/^\s*(?:No )?Leaning:/i.test(part));
      assert.match(form, /\| (?:Leaning: \S.* — |No leaning: )/, `${path.relative(ROOT, file)}: ${form}`);
      shown += 1;
      assert.ok(ways.length >= 2 && ways.every(way => / — /.test(way)), `${path.relative(ROOT, file)}: ${form}`);
    }
  }
  assert.ok(shown >= 10, `${shown} forms read`);
});
