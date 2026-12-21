import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, FIXTURES, delegating, freeze, scratch, verb, write } from '../helpers.mjs';
import { DESCRIPTION_MAX, QUESTION_MAX, callOf, richPicker } from '../../plugins/maister/skills/workflow-engine/scripts/lib/checkpoint.mjs';
import { areaPicker, loadAreas } from '../../plugins/maister/skills/workflow-engine/scripts/lib/decision-areas.mjs';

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
  write(run, { nodes: { problem: { status: 'completed' } }, node_summaries: { problem: { ...problem, stories } } });
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=problem-approval', '--json', '--picker=rich']);
  assert.equal(result.code, 0, result.stderr);
  const picker = JSON.parse(result.stdout);
  assert.ok(picker.question.length <= QUESTION_MAX, `${picker.question.length} characters`);
  assert.match(picker.question.split('\n').at(-1), /^The scope proposal, the problem and the personas are ready\. Which outcome should this run produce\?/);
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
  assert.match(picker.question, /^\(\+\d+ more lines? under More details\)$/m, 'the lines that went are counted');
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
