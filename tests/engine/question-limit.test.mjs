import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, FIXTURES, delegating, freeze, scratch, verb, write } from '../helpers.mjs';
import { DESCRIPTION_MAX, QUESTION_MAX, callOf, choicePicker, detailsPicker, directionPicker, richPicker } from '../../plugins/maister/skills/workflow-engine/scripts/lib/checkpoint.mjs';
import { areaDetailsPicker, areaPicker, loadAreas } from '../../plugins/maister/skills/workflow-engine/scripts/lib/decision-areas.mjs';

// Claude Code draws about the first 2,000 characters of a question and shows no
// option preview, so the question the rich profile builds is everything a
// person reads before choosing. These tests hold it under QUESTION_MAX on the
// longest recorded checkpoint and on built ones past every limit, the ask, the
// owed-suite line and Next always whole, and nothing cut at a word.

/** No line of `question` is cut at a word: the only cut a question carries ends on a sentence and names More details. */
function assertNoWordCut(question) {
  assert.doesNotMatch(question, /…/, question);
}

/** The intake a product design records before its problem checkpoint, as long as a real one runs. */
const INTAKE = {
  headline: 'A design brief with screens fits this: one dialog for sharing a team calendar and one page for the guest who opens the link, built on the invite flow the product already has.',
  summary: 'Team calendars are shared per member, inside the organisation only, and guests have no identity of their own. The people affected are team leads who book outside partners and the guests they invite. An invite already carries a signed link that expires with the event. The sharing dialog and a guest page are drawn; the permission service changes behind them. Still to come: the problem and personas, then the choices for each decision area.',
  artifacts: [{ path: 'analysis/scope.md', role: 'primary' }],
};

test('question limit: the longest recorded checkpoint, with its stories, asks within the limit, the ask last', t => {
  const problem = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'gates/problem.summary.json'), 'utf8'));
  const stories = Array.from({ length: 6 }, (_, index) => `user-story-${index + 1}: a team lead shares calendar ${index + 1} with a guest from its settings, and the guest opens it with no account`);
  const run = scratch(t, { type: 'product-design', name: '2026-10-21-team-calendar-sharing' });
  freeze(run, { definition: path.join(ENGINE_DIR, 'workflows/product-design.yml'), inputs: { task_description: 'Share team calendars with outside guests' } });
  fs.mkdirSync(path.join(run.dir, 'analysis'), { recursive: true });
  for (const file of ['scope.md', 'problem-statement.md', 'personas.md']) fs.writeFileSync(path.join(run.dir, 'analysis', file), '# written\n');
  write(run, delegating({ nodes: { intake: { status: 'completed', values: { draws: true } } }, node_summaries: { intake: INTAKE } }, run));
  write(run, { nodes: { problem: { status: 'completed', values: { with_spec: false } } }, node_summaries: { problem: { ...problem, stories } } });
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=problem-approval', '--json', '--picker=rich']);
  assert.equal(result.code, 0, result.stderr);
  const picker = JSON.parse(result.stdout);
  assert.ok(picker.question.length <= QUESTION_MAX, `${picker.question.length} characters`);
  assert.match(picker.question.split('\n').at(-1), /^Is this the right problem to design for\?/);
  assert.ok(picker.question.split('\n').some(line => line.startsWith('Next')), picker.question);
  assertNoWordCut(picker.question);
  for (const option of picker.options) {
    assert.equal('preview' in option, false, option.id);
    assert.ok(option.description.length <= DESCRIPTION_MAX, `${option.id}: ${option.description}`);
  }
  // The call the session passes is the same question and the options' labels and descriptions alone.
  const [asked] = callOf(picker).questions;
  assert.equal(asked.question, picker.question);
  assert.ok(asked.options.every(option => Object.keys(option).every(key => key === 'label' || key === 'description')));
});

test('question limit: every area of every decision-areas fixture asks within the limit, no option with a preview', () => {
  const files = [['valid.json', '.'], ['quick-design/decision-areas.json', 'quick-design']];
  let asked = 0;
  for (const [file, dir] of files) {
    const loaded = loadAreas({ file: path.join(FIXTURES, 'decision-areas', file), taskDir: path.join(FIXTURES, 'decision-areas', dir) });
    assert.ok(loaded.areas, `${file}: ${loaded.warning}`);
    for (const area of loaded.areas) {
      const picker = areaPicker(area, loaded.areas, 'rich');
      assert.ok(picker.question.length <= QUESTION_MAX, `${file} ${area.id}: ${picker.question.length}`);
      assert.ok(picker.options.every(option => !('preview' in option)), `${file} ${area.id}`);
      asked += 1;
    }
  }
  assert.ok(asked > 2, 'the fixtures hold several areas');
});

/** `count` words of `stem`, closed by a stop: an item with no sentence end inside it. */
const words = (stem, count) => `${Array.from({ length: count }, (_, index) => `${stem}${index}`).join(' ')}.`;

/** A sentence-rich text of about `size` characters. */
const sentences = (stem, size) => {
  let text = '';
  for (let index = 1; text.length < size; index++) text += `${text ? ' ' : ''}${stem} finding ${index} holds for every calendar the team shares.`;
  return text;
};

const OWED = 'The full test suite was not run locally, by the project\'s rule in .maister/docs/standards/testing/test-writing.md; it is owed to the project\'s CI on the pushed head.';
const ASK = 'Approve verification?';

/** A verification checkpoint past every limit: long Done and Found, twelve risks, six held choices, stories, fixes, decisions, the owed suite. */
function worstCase(extra = {}) {
  return {
    kind: 'gate',
    node: 'verification-approval',
    ask: ASK,
    header: 'Verification',
    headline: sentences('Done', 600),
    owed_suite: OWED,
    progress: { checkpoint: 6, checkpoints_max: 9 },
    next: { node: 'user-docs', title: 'User documentation', end: false, skipped: [{ node: 'e2e', title: 'Browser checks' }] },
    review: [{ path: 'verification/verification-report.md', label: 'Report', html: 'verification/verification-report.html', role: 'primary' }],
    closed: [{ node: 'verification', title: 'Verification', headline: sentences('Done', 600), summary: sentences('Found', 1500), stories: Array.from({ length: 8 }, (_, index) => words(`story${index}-`, 18)) }],
    held: Array.from({ length: 6 }, (_, index) => ({ node: 'verification', question_id: `held-${index}`, question: words(`question${index}-`, 20), decision: words(`choice${index}-`, 10) })),
    fixes: Array.from({ length: 5 }, (_, index) => ({ finding: words(`finding${index}-`, 20), change: 'changed' })),
    decisions: { run: Array.from({ length: 6 }, (_, index) => ({ node: 'verification', decision: words(`decision${index}-`, 20) })), audit: [], default: [], operator: { count: 3, not_recommended: [] } },
    risks: { open: Array.from({ length: 12 }, (_, index) => ({ risk: words(`risk${index}-`, 25) })) },
    options: [
      { id: 'continue-past-verification', label: 'Continue', effect: 'continue', recommended: true, consequence: 'Accepts these results without trying the change in a browser.', reason: sentences('Why', 400) },
      { id: 'continue-to-browser-checks', label: 'Continue to the browser checks', effect: 'continue', recommended: false, consequence: 'Accepts these results and has the change tried in a browser.' },
      { id: 'fix-findings', label: 'Fix the findings first', effect: 'revise', recommended: false, consequence: 'Sends the findings back with your note to be fixed and checked again, then asks you again.', reruns: [{ node: 'verification', title: 'Verification' }], suggestions: [] },
      { id: 'stop-development', label: 'Stop here', effect: 'stop', recommended: false, consequence: 'Ends the run here.' },
    ],
    ...extra,
  };
}

test('question limit: a checkpoint past every limit keeps the question within it, the owed line, Next and the ask whole', () => {
  for (const also of ['', 'Also offered, not listed: Revise the plan (revise-plan); name one to choose it.']) {
    const picker = richPicker(worstCase(), { also });
    const lines = picker.question.split('\n');
    assert.ok(picker.question.length <= QUESTION_MAX, `${picker.question.length} characters`);
    assert.ok(lines.includes(OWED), 'the owed-suite line is a line of its own, whole');
    assert.ok(lines.some(line => line === 'Next: User documentation (skipping Browser checks)'), picker.question);
    assert.ok(lines.at(-1).startsWith(`${ASK} Type "details" for the full brief.`), 'four options fill the slots: the ask, then the typed line');
    if (also) assert.ok(lines.at(-1).endsWith(also), 'and the options left unlisted last');
    assertNoWordCut(picker.question);
    assert.match(picker.question, /\(The rest is under More details\.\)/, 'what gave way says where it is');
    for (const option of picker.options) assert.ok(option.description.length <= DESCRIPTION_MAX, `${option.id}: ${option.description.length}`);
  }
});

test('question limit: a line too long on its own goes whole, counted; Done, Next and the owed line stay', () => {
  const long = words('held-', 400);
  const picker = richPicker(worstCase({ held: [{ node: 'verification', question_id: 'held', question: 'Which one?', decision: long }] }));
  const lines = picker.question.split('\n');
  assert.ok(picker.question.length <= QUESTION_MAX, `${picker.question.length} characters`);
  assert.ok(!picker.question.includes(long), 'the line too long for the question is not in it');
  assert.ok(lines.some(line => line.startsWith('Done: ')));
  assert.ok(lines.includes(OWED));
  assert.ok(lines.some(line => line.startsWith('Next: ')));
  assert.match(picker.question, /^\(\+\d+ more lines? under More details: open risks, held for your approval\)$/m, 'the lines that went are counted');
  assertNoWordCut(picker.question);
});

test('question limit: one Done sentence longer than the whole limit is the one thing cut, the ask and the owed line whole', () => {
  const picker = richPicker(worstCase({ headline: words('done-', 600), closed: [{ node: 'verification', title: 'Verification', headline: words('done-', 600), summary: 'Verified.' }] }));
  const lines = picker.question.split('\n');
  assert.ok(picker.question.length <= QUESTION_MAX, `${picker.question.length} characters`);
  assert.match(lines[0], /^Done: done-0 done-1 .*\(The rest is under More details\.\)$/);
  assert.ok(lines.includes(OWED));
  assert.ok(lines.at(-1).startsWith(ASK));
});

const BRIEF = '.maister/tasks/development/2026-01-01-share-the-team-calendar/briefs/verification-approval.md';
const REST = /The rest (?:of the (?:brief|write-up) )?is in \S+\.md: \S/;

/** `count` texts of `size` words each: what a part of a question holds when a step wrote a lot. */
const many = (stem, count, size, shape = text => text) => Array.from({ length: count }, (_, index) => shape(words(`${stem}${index}-`, size), index));

/** Every part a checkpoint's question draws, each as `count` items of `size` words. */
const PARTS = {
  headline: (count, size) => ({ headline: words('done-', count * size) }),
  closed: (count, size) => ({ closed: many('found', count, size, (summary, index) => ({ node: `step-${index}`, title: `Step ${index}`, headline: summary, summary, stories: many(`story${index}-`, count, size) })) }),
  check_notes: (count, size) => ({ check_notes: many('note', count, size) }),
  second_check: (count, size) => ({ second_check: { lines: many('second', count, size), points: many('gone', count, size, risk => ({ risk, found: 'gone', evidence: { read: risk, shows: risk } })) } }),
  asked: (count, size) => ({ asked: many('asked', count, size, (text, index) => ({ line: index + 1, text, result: index % 2 ? 'done' : 'not_done', reason: text })) }),
  asked_earlier: (count, size) => ({ asked_earlier: many('earlier', count, size, (text, index) => ({ line: index + 1, text, result: 'not_done', reason: text })) }),
  updated: (count, size) => ({ asked: many('updated', count, size, (text, index) => ({ line: index + 1, text, result: 'not_done', before: 'done', reason: text })) }),
  picks: (count, size) => ({ picks: many('pick', count, size, text => ({ question: text, answer: text, words: text })) }),
  passed: (count, size) => ({ passed: many('passed', count, size, question => ({ question, ways: [{ id: 'a', way: 'One' }, { id: 'b', way: 'Two' }], at: 'Approve the plan' })) }),
  unasked: (count, size) => ({ unasked: many('unasked', count, size, question => ({ question, why: question })) }),
  held: (count, size) => ({ held: many('held', count, size, (text, index) => ({ node: 'verification', question_id: `held-${index}`, question: text, decision: text })) }),
  fixes: (count, size) => ({ fixes: many('fix', count, size, finding => ({ finding, change: finding })) }),
  decisions: (count, size) => ({ decisions: { run: many('decided', count, size, decision => ({ node: 'verification', decision })), audit: [], default: [], operator: { count, actors: { person: count }, not_recommended: many('chose', count, size, text => ({ decision: text, question: text, answer: text, recommended: text })) } } }),
  risks: (count, size) => ({ risks: Object.fromEntries(['open', 'tradeoff', 'followup', 'resolved', 'later'].map(tag => [tag, many(`${tag}-`, count, size, risk => ({ risk, change: risk, node: 'verification', ...(tag === 'resolved' ? { proof: risk } : {}) }))])) }),
  review: (count, size) => ({ review: many('file', count, 1, (text, index) => ({ path: `verification/${'long-folder-name/'.repeat(size)}report-${index}.md`, label: text, html: `verification/report-${index}.html`, role: 'primary' })) }),
  next: (count, size) => ({ next: { node: 'user-docs', title: 'User documentation', end: false, skipped: many('skipped', count, size, title => ({ node: 'e2e', title })) } }),
  owed_suite: (count, size) => ({ owed_suite: words('owed-', count * size) }),
};
const COUNTS = [[1, 4], [2, 25], [6, 20], [12, 40], [1, 400]];
const every = (count, size) => Object.assign({}, ...Object.values(PARTS).map(part => part(count, size)));

/** A question within the limit whose cuts are named: `parts` is what it was drawn from, `file` that the details name one. */
function assertHeld(question, label, { file = false, cut = true } = {}) {
  assert.ok(question.length <= QUESTION_MAX, `${label}: ${question.length} characters`);
  if (cut) assert.match(question, file ? REST : /under More details|"details" for the full brief/, `${label}: ${question}`);
}

/** What waits on the person and is not whole in `question` is named, the open risks first, by `where`, the line saying where the rest is. */
function assertWaitingNamed(checkpoint, question, label, where) {
  const texts = [['open risks', (checkpoint.risks?.open ?? []).map(risk => risk.risk)], ['held for your approval', (checkpoint.held ?? []).map(item => item.decision)]];
  const lost = texts.filter(([, items]) => items.some(text => !question.includes(text))).map(([name]) => name);
  if (lost.length === 0) return;
  const lines = question.split('\n').map(line => line.toLowerCase());
  const rest = where === undefined ? null : lines.find(line => where.test(line));
  if (rest) assert.match(rest, /\.md: (?:open risks|open \(|open in full|held for your approval)/, `${label}: what waits is named first`);
  for (const name of lost) assert.ok(lines.some(line => line.includes(name) && /more|under more details|rest /.test(line)) || (rest && name === 'open risks' && /: open (?:\(|in full)/.test(rest)), `${label}: ${name} went unnamed: ${question}`);
}

/** The four questions a checkpoint can ask, each drawn from `checkpoint`. */
function assertEveryForm(checkpoint, label, cut) {
  const picker = richPicker(checkpoint);
  assertHeld(picker.question, `${label}, first question`, { cut });
  assert.ok(picker.question.includes(ASK), `${label}: the ask stands`);
  assertWaitingNamed(checkpoint, picker.question, `${label}, first question`);
  const details = detailsPicker(checkpoint, picker, BRIEF);
  assertHeld(details.question, `${label}, More details`, { file: true, cut });
  assert.ok(details.question.endsWith(ASK), `${label}: the ask closes More details`);
  assertWaitingNamed(checkpoint, details.question, `${label}, More details`, /^the rest .*\.md: /);
  const choices = [0, 1, 2].map(index => ({ choice: `choice-${index}`, question: `Which calendar opens first, ${index}?`, ways: [{ id: 'own', way: 'Their own' }, { id: 'team', way: 'The team\'s' }], leaning: { way: 'own', reason: words('why-', 60) } }));
  const choice = choicePicker(checkpoint, 'rich', { choices, past: 'past', explained: 'explained', explanation: words('because-', 300) });
  assertHeld(choice.question, `${label}, open choice`, { cut });
  assert.ok(choice.question.includes('Which calendar opens first, 0?'), `${label}: the choice stands`);
  assertHeld(detailsPicker(checkpoint, choice, BRIEF).question, `${label}, open choice, More details`, { file: true, cut });
  const directed = { ...checkpoint, directions: { version: 'v002', roles: { mark: 'continue-past-verification' }, list: [{ id: 'calm', title: 'Calm list', line: 'One list.', recommended: true }, { id: 'bold', title: 'Bold board', line: 'A board.' }] } };
  const direction = directionPicker(directed, 'rich', { spent: false, reopens: [], remarks: cut ? [words('remark-', 40)] : [], comment_line: '', clickable: title => title, clickable_note: () => '' });
  assertHeld(direction.question, `${label}, directions`, { cut });
}

test('question limit: with every part of the checkpoint long at once, no question passes it and each says where the rest is', () => {
  for (const [count, size] of COUNTS.slice(2)) assertEveryForm(worstCase(every(count, size)), `every part ${count} by ${size}`, true);
});

test('question limit: with any one part long beside the others as they are, no question passes it', () => {
  for (const [name, part] of Object.entries(PARTS)) {
    for (const [count, size] of COUNTS) assertEveryForm(worstCase(part(count, size)), `${name} ${count} by ${size}`, true);
  }
});

test('question limit: what the last cuts of More details take is named with the file, the open risks after the rest', () => {
  const checkpoint = worstCase({ ...PARTS.check_notes(3, 40), ...PARTS.review(6, 6), owed_suite: undefined, risks: { open: [{ risk: 'Two people can lose a booking' }] }, held: [], closed: [], fixes: [], headline: 'Verified.', decisions: { run: [], audit: [], default: [], operator: { count: 0, not_recommended: [] } } });
  const { question } = detailsPicker(checkpoint, richPicker(checkpoint), BRIEF);
  assertHeld(question, 'notes and files', { file: true });
  assert.match(question, /Two people can lose a booking/);
  assert.match(question, new RegExp(`^The rest of the brief is in ${BRIEF.replace(/[.]/g, '\\.')}: .*Files`, 'm'));
});

test('question limit: a decision area long in every part keeps both its questions within it', () => {
  for (const [count, size] of COUNTS) {
    const area = {
      id: 'sharing', area: words('area-', size), question: `${words('ask-', size)}?`, why: words('why-', count * size),
      alternatives: many('alternative', Math.max(2, count), size, (text, index) => ({ id: `a${index}`, title: text, description: text, pros: [text, text], cons: [text] })),
      recommendation: { alternative: 'a0', reason: words('reason-', count * size) },
    };
    for (const chosen of [null, 'a1']) {
      const picker = areaPicker(area, [area], 'rich', null, chosen);
      assert.ok(picker.question.length <= QUESTION_MAX, `${count} by ${size}: ${picker.question.length}`);
      const { question } = areaDetailsPicker(area, [area], picker, null, BRIEF, chosen);
      assert.ok(question.length <= QUESTION_MAX, `${count} by ${size}, More details: ${question.length}`);
      if (count > 2) assert.match(question, REST);
    }
  }
});
