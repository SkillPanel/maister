import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, FIXTURES, delegating, freeze, readState, scratch, verb, write } from '../helpers.mjs';
import {
  DESCRIPTION_MAX, QUESTION_MAX, moreDetails, plainPicker, richPicker,
} from '../../plugins/maister/skills/workflow-engine/scripts/lib/checkpoint.mjs';

// The rich picker's question — the glance, then the ask — shows what the closed step
// found (its summary, as *Found*) beside *Done*, and every risk, fix, held
// choice and decision whole: a long one gives way to a count instead of being
// cut mid-word. These tests pin that on a real product design's problem
// checkpoint, and on built checkpoints at the edges of the budgets. That gate
// closes the intake and the problem, and the problem leads — the definition
// names the problem statement its subject: *Done* and *Found* are the problem's,
// the risks and decisions those of the whole stretch.

const PRODUCT_DESIGN = path.join(ENGINE_DIR, 'workflows/product-design.yml');

/** An intake as a product design records it: the recommended outcome as a long headline, the scope proposal as a full summary. */
const INTAKE = {
  headline: 'A design brief with screens fits this: one dialog for sharing a team calendar and one page for the guest who opens the link, built on the invite flow the product already has.',
  summary: 'Team calendars are shared per member, inside the organisation only, and guests have no identity of their own. The people affected are team leads who book outside partners and the guests they invite. An invite already carries a signed link that expires with the event. The sharing dialog and a guest page are drawn; the permission service changes behind them. Still to come: the problem and personas, then the choices for each decision area.',
  artifacts: [
    { path: 'analysis/scope.md', role: 'primary' },
    { path: 'analysis/explore/screens.md', role: 'evidence' },
  ],
};

/** A problem step as a product design records it: the recommended outcome, two open risks, five decisions. */
const PROBLEM = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'gates/problem.summary.json'), 'utf8'));

/** A product design run at its problem checkpoint, the intake closed with `intake` and the problem with `PROBLEM`. */
function atProblemGate(t, intake, problem = PROBLEM) {
  const run = scratch(t, { type: 'product-design', name: '2026-10-21-team-calendar-sharing' });
  freeze(run, { definition: PRODUCT_DESIGN, inputs: { task_description: 'Share team calendars with outside guests' } });
  fs.mkdirSync(path.join(run.dir, 'analysis/explore'), { recursive: true });
  for (const file of ['scope.md', 'explore/screens.md', 'problem-statement.md', 'personas.md']) fs.writeFileSync(path.join(run.dir, 'analysis', file), '# written\n');
  write(run, delegating({
    nodes: { intake: { status: 'completed', values: { draws: true } } },
    node_summaries: { intake },
  }, run));
  write(run, { nodes: { problem: { status: 'completed' } }, node_summaries: { problem } });
  return run;
}

function pickerOf(run, profile) {
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=problem-approval', '--json', `--picker=${profile}`]);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}

/** The glance a rich picker's question carries: every line before the ask, which is last. */
function glanceOf(picker) {
  return picker.question.split('\n').slice(0, -1).join('\n');
}

/** Every bullet of a glance, without its marker and the step that settled it. */
function bullets(lines) {
  return lines.filter(line => line.startsWith('- ')).map(line => line.slice(2).replace(/ — [a-z][a-z ]*$/, ''));
}

test('problem checkpoint: the glance shows the findings, both risks and the decisions whole', t => {
  const picker = pickerOf(atProblemGate(t, INTAKE), 'rich');
  // The problem statement is the gate's subject: its step leads Done and Found, and its file the review.
  const { headline, summary, risks, decisions } = PROBLEM;
  assert.equal(glanceOf(picker), [
    `Done: ${headline}`,
    `Found: ${summary}`,
    // The one way on names where it leads.
    'Next: Brainstorm alternatives',
    'Review: analysis/problem-statement.md, analysis/scope.md, analysis/personas.md',
    'Open risks:',
    ...risks.map(risk => `- ${risk.risk}`),
    'Decided by the run (+2 more under More details):',
    ...decisions.slice(0, 3).map(each => `- ${each.decision} — problem and personas`),
  ].join('\n'));
  assert.ok(picker.question.length <= QUESTION_MAX, `${picker.question.length} characters`);
  assert.doesNotMatch(picker.question, /…/, 'nothing is cut');
  assert.ok(picker.options.every(option => !('preview' in option)), 'no option carries a preview');
});

test('problem checkpoint: a step\'s reason stays in the recommended description however much gives way in the question', t => {
  const recommends = { option: 'approve-problem', reason: 'One dialog and one guest page, with no development run to follow at once.' };
  for (const size of [15, 40, 90]) {
    const problem = {
      ...PROBLEM,
      recommends,
      risks: Array.from({ length: 3 }, (_, index) => ({ risk: words(`risk${index}-`, size), tag: 'open' })),
      decisions: Array.from({ length: 5 }, (_, index) => ({ ...PROBLEM.decisions[0], decision: words(`decision${index}-`, size) })),
    };
    const picker = pickerOf(atProblemGate(t, INTAKE, problem), 'rich');
    const recommended = picker.options.find(option => option.recommended);
    assert.ok(recommended.description.includes(recommends.reason.replace(/\.$/, '')), `at ${size} words an item`);
    assert.ok(picker.question.length <= QUESTION_MAX, `${picker.question.length} characters at ${size} words an item`);
    assert.doesNotMatch(picker.question, /…/, 'whole items gave way, and nothing was cut');
  }
});

test('problem checkpoint: the intake closes beside the problem that leads', t => {
  const run = atProblemGate(t, INTAKE);
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=problem-approval', '--checkpoint']);
  assert.equal(result.code, 0, result.stderr);
  const checkpoint = JSON.parse(result.stdout);
  assert.deepEqual(checkpoint.closed.map(({ node, headline }) => ({ node, headline })), [
    { node: 'problem', headline: PROBLEM.headline },
    { node: 'intake', headline: INTAKE.headline },
  ]);
  assert.equal(checkpoint.headline, PROBLEM.headline);
  assert.equal(checkpoint.subject.path, 'analysis/problem-statement.md');
});

test('problem checkpoint: the plain question carries Found and the same whole items', t => {
  const question = pickerOf(atProblemGate(t, INTAKE), 'plain').question.split('\n');
  assert.equal(question[1], `Found: ${PROBLEM.summary}`);
  for (const risk of PROBLEM.risks) assert.ok(question.includes(`- ${risk.risk}`), question.join('\n'));
  assert.doesNotMatch(question.join('\n'), /…/);
});

test('problem checkpoint: an open point opens with a capital in the question and in More details, a name in code as written', t => {
  const stated = [
    ['a guest could see a private event.', 'A guest could see a private event.'],
    ['re-sent links stay valid.', 'Re-sent links stay valid.'],
    ['`rating` is dropped on import.', 'rating is dropped on import.'],
    ['retry.mjs sends the link twice.', 'retry.mjs sends the link twice.'],
    ['src/links holds old tokens.', 'src/links holds old tokens.'],
    ['payment_id is not checked.', 'payment_id is not checked.'],
    ['iPhone guests see no page.', 'iPhone guests see no page.'],
    ['--force skips the check.', '--force skips the check.'],
  ];
  // A question lists three, so the cases are asked three at a time.
  for (let from = 0; from < stated.length; from += 3) {
    const cases = stated.slice(from, from + 3);
    const run = atProblemGate(t, INTAKE, { ...PROBLEM, decisions: [], risks: cases.map(([risk]) => ({ risk, tag: 'open' })) });
    for (const profile of ['rich', 'plain']) {
      const picker = pickerOf(run, profile);
      const lines = picker.question.split('\n');
      for (const [, shown] of cases) assert.ok(lines.includes(`- ${shown}`), `${profile}: ${shown}\n${picker.question}`);
      const details = picker.more_details.replaceAll('`', '').split('\n');
      for (const [, shown] of cases) assert.ok(details.includes(`- ${shown}`), `${profile} More details: ${shown}`);
    }
    assert.deepEqual(readState(run).node_summaries.problem.risks.map(risk => risk.risk), cases.map(([risk]) => risk), 'the record keeps the step\'s own words');
    const checkpoint = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=problem-approval', '--checkpoint']).stdout);
    assert.deepEqual(checkpoint.risks.open.map(risk => risk.risk), cases.map(([risk]) => risk), 'and so does what a driver reads');
  }
});

test('problem checkpoint: a reason to stop keeps its own words after its mark', t => {
  const run = atProblemGate(t, INTAKE, { ...PROBLEM, decisions: [], risks: [{ risk: 'one bounded question', tag: 'stop' }] });
  assert.match(pickerOf(run, 'plain').question, /^- Recommends stopping: one bounded question$/m);
});

test('problem checkpoint: no Found when Done was drawn from the summary', t => {
  const { headline, ...rest } = PROBLEM;
  for (const profile of ['rich', 'plain']) {
    const picker = pickerOf(atProblemGate(t, INTAKE, rest), profile);
    const glance = picker.question;
    assert.match(glance, /^Done: Sharing stops at the organisation's edge, because guests have no identity the permission service can check\.$/m);
    assert.doesNotMatch(glance, /^Found:/m, glance);
  }
});

// ---------------------------------------------------------------------------
// the stories the problem drafted, which going on confirms
// ---------------------------------------------------------------------------

const STORIES = [
  'user-story-share-calendar: a team lead shares a calendar with a guest from its settings',
  'user-story-open-link: a guest opens the link and sees free time, with no account',
  'user-story-revoke-share: a calendar owner ends a share, and the link stops working',
];
/** The same stories as a person reads them: by name, never by key. */
const SHOWN = [
  'Share calendar: a team lead shares a calendar with a guest from its settings',
  'Open link: a guest opens the link and sees free time, with no account',
  'Revoke share: a calendar owner ends a share, and the link stops working',
];

/** Every form of checkpoint 1: what each surface reads, by name. */
function formsOf(run) {
  const text = (...flags) => {
    const result = verb(['gate-brief', `--state=${run.state}`, '--node=problem-approval', ...flags]);
    assert.equal(result.code, 0, result.stderr);
    return result.stdout;
  };
  return {
    rich: pickerOf(run, 'rich').question,
    question: pickerOf(run, 'plain').question,
    full: text(),
    details: moreDetails(JSON.parse(text('--checkpoint'))),
    oneline: text('--oneline'),
  };
}

test('problem checkpoint: each drafted story shows on a line of its own in both questions and both full briefs, and on the driven line', t => {
  const forms = formsOf(atProblemGate(t, INTAKE, { ...PROBLEM, stories: STORIES }));
  for (const name of ['rich', 'question', 'full', 'details']) {
    const lines = forms[name].split('\n');
    assert.ok(lines.some(line => /^(\*\*)?Stories to confirm(\*\*|:)?$/.test(line)), `${name}: the heading\n${forms[name]}`);
    for (const story of SHOWN) assert.ok(lines.includes(`- ${story}`), `${name}: ${story}\n${forms[name]}`);
  }
  for (const story of SHOWN) assert.ok(forms.oneline.includes(story), forms.oneline);
  for (const form of Object.values(forms)) assert.doesNotMatch(form, /user-story-/);
  assert.ok(forms.oneline.includes('Stories to confirm: '), forms.oneline);
});

test('problem checkpoint: with stories to confirm the form opens with nothing filled in, without them on the recommended option', t => {
  const answerOf = problem => {
    const { form, options } = pickerOf(atProblemGate(t, INTAKE, problem), 'plain');
    const recommended = options.find(option => option.recommended);
    assert.ok(recommended.label.endsWith('(Recommended)'), 'the recommendation stays marked');
    return [form.requestedSchema.properties.decision.default, recommended.id];
  };
  const [confirming] = answerOf({ ...PROBLEM, stories: STORIES });
  assert.equal(confirming, undefined);
  const [plain, recommended] = answerOf(PROBLEM);
  assert.equal(plain, recommended);
});

test('problem checkpoint: the stories sit ahead of the risks and count as neither a risk nor a decision', t => {
  const run = atProblemGate(t, INTAKE, { ...PROBLEM, stories: STORIES });
  const lines = pickerOf(run, 'rich').question.split('\n');
  const risksAt = lines.findIndex(line => line.startsWith('Open risks'));
  assert.ok(risksAt > 0 && lines.indexOf('Stories to confirm:') < risksAt, lines.join('\n'));
  const checkpoint = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=problem-approval', '--checkpoint']).stdout);
  assert.equal(checkpoint.risks.open.length, PROBLEM.risks.length);
  assert.equal(checkpoint.decisions.run.length, PROBLEM.decisions.length);
});

test('problem checkpoint: long summaries are cut before any story is, in the brief and the rich question', t => {
  const long = stem => Array.from({ length: 40 }, (_, index) => `${stem} finding ${index} holds for every calendar the team shares with a guest.`).join(' ');
  const run = atProblemGate(t, { ...INTAKE, summary: long('Scope') }, { ...PROBLEM, summary: long('Problem'), stories: STORIES });
  const { full, details, rich } = formsOf(run);
  assert.match(full, /more in /, 'the plain brief did trim');
  assert.match(rich, /\(The rest is under More details\.\)/, 'the rich question did cut');
  assert.ok(rich.length <= QUESTION_MAX, `${rich.length} characters`);
  for (const form of [full, details, rich]) for (const story of SHOWN) assert.ok(form.split('\n').includes(`- ${story}`), form);
});

test('problem checkpoint: only stories past the question\'s limit give way, whole, to a count and never to none', () => {
  const stories = Array.from({ length: 16 }, (_, index) => `user-story-${index}: ${words(`story${index}-`, 20)}`);
  const closed = { node: 'problem', title: 'Problem and personas', headline: 'The problem is ready.', summary: 'A summary.', stories };
  const preview = richPicker({ ...checkpointOf({ summary: 'A summary.', risks: [words('risk-', 20)] }), closed: [closed] }).question;
  assert.match(preview, /^Stories to confirm \(\+\d+ more under More details\):$/m);
  assert.ok(bullets(preview.split('\n')).includes(stories[0]), preview);
  assert.ok(preview.length <= QUESTION_MAX, `${preview.length}`);
  for (const line of preview.split('\n').filter(each => each.startsWith('- user-story'))) assert.ok(stories.includes(line.slice(2)), `cut: ${line}`);
});

test('a checkpoint with no stories names none', t => {
  const forms = formsOf(atProblemGate(t, INTAKE));
  for (const form of Object.values(forms)) assert.doesNotMatch(form, /Stories to confirm/);
});

test('the writer refuses a story that is not one line of text, and writes nothing', t => {
  const run = atProblemGate(t, INTAKE);
  for (const stories of ['one story', ['two\nlines'], [''], [{ story: 'a map' }]]) {
    const before = fs.readFileSync(run.state, 'utf8');
    const result = verb(['write-state', `--state=${run.state}`], JSON.stringify({ node_summaries: { problem: { stories } } }));
    assert.notEqual(result.code, 0, JSON.stringify(stories));
    assert.match(result.stderr + result.stdout, /state-summary-item-invalid/);
    assert.equal(fs.readFileSync(run.state, 'utf8'), before);
  }
});

// ---------------------------------------------------------------------------
// built checkpoints at the edges
// ---------------------------------------------------------------------------

const words = (stem, count) => `${Array.from({ length: count }, (_, index) => `${stem}${index}`).join(' ')}.`;

/** A gate checkpoint whose closed step has its own headline beside `summary`. */
function checkpointOf({ headline = 'The problem is ready.', summary, risks = [], fixes = [], decisions = [], held = [] }) {
  return {
    kind: 'gate',
    node: 'problem-approval',
    ask: 'Which outcome should this run produce?',
    header: 'Scope',
    headline,
    progress: { checkpoint: 2, checkpoints_max: 5 },
    next: { node: 'alternatives', title: 'Brainstorm alternatives', end: false, skipped: [] },
    review: [{ path: 'analysis/problem-statement.md', label: 'Problem statement', html: null, role: 'primary' }],
    closed: [{ node: 'problem', title: 'Problem and personas', headline, summary }],
    fixes,
    ...(held.length ? { held } : {}),
    decisions: { run: decisions.map(decision => ({ node: 'problem', decision })), audit: [], default: [], operator: { count: 0, not_recommended: [] } },
    risks: { open: risks.map(risk => ({ risk })) },
    options: [
      { id: 'continue', label: 'Continue', effect: 'continue', recommended: true, consequence: 'Goes on.' },
      { id: 'revise', label: 'Revise the problem', effect: 'revise', recommended: false, consequence: 'Re-runs it.', reruns: [{ node: 'problem', title: 'Problem and personas' }], suggestions: [] },
      { id: 'stop', label: 'Stop', effect: 'stop', recommended: false, consequence: 'Ends the run here.' },
    ],
  };
}

test('glance: no risk, fix, held choice or decision is cut mid-word at any length; the rest give way to a count', () => {
  for (const size of [5, 15, 30, 60, 120]) {
    const risks = Array.from({ length: 3 }, (_, index) => words(`risk${index}-`, size));
    const decisions = Array.from({ length: 5 }, (_, index) => words(`decision${index}-`, size));
    const fixes = Array.from({ length: 3 }, (_, index) => ({ finding: words(`finding${index}-`, size), change: 'changed' }));
    const held = [{ node: 'problem', question_id: 'scope', question: words('question-', 12), decision: words('choice-', 12) }];
    const checkpoint = checkpointOf({ summary: words('summary-', 40), risks, fixes, decisions, held });
    for (const lines of [richPicker(checkpoint).question.split('\n'), plainPicker(checkpoint).question.split('\n')]) {
      const whole = new Set([...risks, ...decisions, ...fixes.map(fix => `${fix.finding.replace(/\.$/, '')} → ${fix.change}`), `${held[0].question}: ${held[0].decision}`]);
      for (const item of bullets(lines)) assert.ok(whole.has(item), `cut at ${size} words: ${item}`);
      assert.doesNotMatch(lines.join('\n'), /…/, `nothing cut at ${size} words`);
      const shown = bullets(lines).filter(item => item.startsWith('decision')).length;
      if (shown < 3) assert.match(lines.join('\n'), shown ? new RegExp(`\\(\\+${5 - shown} more under More details\\)`) : /: 5 decisions, under More details\./);
    }
  }
});

test('glance: Done, Found and Next are never cut, the risks giving way instead', () => {
  const headline = words('headline-', 20);
  const summary = words('summary-', 60);
  const checkpoint = checkpointOf({ headline, summary, risks: Array.from({ length: 3 }, (_, index) => words(`risk${index}-`, 30)), decisions: Array.from({ length: 5 }, (_, index) => words(`decision${index}-`, 30)) });
  const lines = richPicker(checkpoint).question.split('\n');
  assert.equal(lines[0], `Done: ${headline}`);
  assert.equal(lines[1], `Found: ${summary}`);
  assert.equal(lines[2], 'Next: Brainstorm alternatives');
  assert.ok(lines.join('\n').length <= QUESTION_MAX, lines.join('\n'));
});

test('glance: the question and every description stay within their limits with a long summary, three long risks and five decisions', () => {
  const checkpoint = checkpointOf({
    headline: words('headline-', 20),
    summary: words('summary-', 45),
    risks: Array.from({ length: 3 }, (_, index) => words(`risk${index}-`, 25)),
    decisions: Array.from({ length: 5 }, (_, index) => words(`decision${index}-`, 15)),
  });
  const picker = richPicker(checkpoint);
  assert.ok(picker.question.length <= QUESTION_MAX, `${picker.question.length}`);
  for (const option of picker.options) assert.ok((option.description ?? '').length <= DESCRIPTION_MAX, `${option.id}: ${option.description.length}`);
});

test('glance: a summary too long for the question is cut at a sentence end, pointing to More details; Next stays', () => {
  const sentence = index => `Finding number ${index} holds for every calendar the team shares with a guest.`;
  let summary = '';
  for (let index = 1; summary.length < 1800; index++) summary += `${summary ? ' ' : ''}${sentence(index)}`;
  summary = summary.slice(0, 1800);
  assert.equal(summary.length, 1800);
  const checkpoint = checkpointOf({ headline: words('headline-', 20), summary, risks: [words('risk-', 20)], decisions: [words('decision-', 10)] });
  const preview = richPicker(checkpoint).question;
  assert.ok(preview.length <= QUESTION_MAX, `${preview.length} characters`);
  const lines = preview.split('\n');
  const found = lines.find(line => line.startsWith('Found: '));
  assert.match(found, /guest\. \(The rest is under More details\.\)$/, found);
  assert.ok(summary.startsWith(found.slice('Found: '.length, -' (The rest is under More details.)'.length)));
  assert.ok(lines.includes('Next: Brainstorm alternatives'));
  assert.equal(lines[0], `Done: ${words('headline-', 20)}`, 'Done stays whole while Found alone can give way');
  // The plain question has no limit to fit, so it carries the summary whole.
  assert.ok(plainPicker(checkpoint).question.includes(`Found: ${summary}`));
});
