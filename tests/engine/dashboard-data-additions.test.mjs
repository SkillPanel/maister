import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { gateCard, render } from '../../plugins/maister/skills/workflow-engine/scripts/lib/dashboard.mjs';
import { FIXTURES, freeze, freezePatch, readDashboard, scratch, verb, write } from '../helpers.mjs';

// The dashboard's data changes by additions only: `pages` and a phase's
// `stopped` at every projection, the three `progress` keys of the plan, and
// `waiting`, written only where a checkpoint's panel is published and gone at
// the next state write.

const PAGES = path.join(FIXTURES, 'pages');

/** A frozen run of a fixture definition under `tests/fixtures/pages/`, its project root its own. */
function frozenRun(t, file, { type, title = 'Pages sample' } = {}) {
  const run = scratch(t, { type, name: `2026-01-05-${type}` });
  const { patch } = freezePatch({ definition: path.join(PAGES, file), task: { title } });
  const frozen = verb(['write-state', `--state=${run.state}`], patch, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(frozen.code, 0, frozen.stderr);
  return run;
}

function put(run, relative, text) {
  const file = path.join(run.dir, ...relative.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/** The menu run with its documents, explainer, plan and two mockup versions on disk, the brief and the screens done. */
function menuRun(t, { shell = true } = {}) {
  const run = frozenRun(t, 'menu.yml', { type: 'menu' });
  fs.cpSync(path.join(PAGES, 'run', 'analysis'), path.join(run.dir, 'analysis'), { recursive: true });
  put(run, 'analysis/product-explainer.html', '<!DOCTYPE html>\n<title>Explainer</title>\n');
  put(run, 'implementation/implementation-plan.md', fs.readFileSync(path.join(PAGES, 'plan', 'implementation-plan.md'), 'utf8'));
  for (const version of ['v001', 'v003']) put(run, `analysis/mockups/versions/${version}/index.html`, '<!DOCTYPE html>\n');
  if (shell) put(run, 'analysis/mockups/index.html', '<!DOCTYPE html>\n');
  write(run, {
    nodes: { brief: { status: 'completed' }, screens: { status: 'completed' } },
    node_summaries: {
      brief: { summary: 'Briefed.', artifacts: ['analysis/product-brief.md', 'analysis/product-explainer.html'] },
      screens: { summary: 'Drew the screens.', artifacts: ['analysis/mockups/versions/v001/index.html', 'analysis/mockups/versions/v003/index.html'] },
    },
  });
  return run;
}

test('pages: the dashboard, each declared document under its phase, each explainer on disk, one entry per mockup step, in that order', t => {
  const run = menuRun(t);
  assert.deepEqual(readDashboard(run).pages, [
    { kind: 'dashboard', name: 'Dashboard', href: 'dashboard.html', written: true, changing: false },
    { kind: 'document', name: 'Product brief', href: 'analysis/product-brief.html', phase: 'brief', written: true, changing: false },
    { kind: 'document', name: 'Implementation plan', href: 'implementation/implementation-plan.html', phase: 'planning', written: true, changing: true },
    { kind: 'explainer', name: 'Explainer', href: 'analysis/product-explainer.html', phase: 'brief', written: true, changing: false },
    { kind: 'mockups', name: 'Final screens v003', href: 'analysis/mockups/index.html#v003', phase: 'screens', written: true, changing: false },
  ]);
  // Once the implementation step has ended, the plan's page no longer changes.
  write(run, { nodes: { approval: { status: 'completed' }, planning: { status: 'completed' }, implementation: { status: 'completed' } } });
  assert.equal(readDashboard(run).pages.find(page => page.name === 'Implementation plan').changing, false);
});

test('pages: a mockup step with no shell on disk links its registered gallery page, and a declared page not on disk is not written', t => {
  const run = menuRun(t, { shell: false });
  fs.rmSync(path.join(run.dir, 'implementation'), { recursive: true });
  write(run, {});
  const pages = readDashboard(run).pages;
  assert.deepEqual(pages.find(page => page.kind === 'mockups'), { kind: 'mockups', name: 'Final screens v003', href: 'analysis/mockups/versions/v003/index.html', phase: 'screens', written: true, changing: false });
  assert.equal(pages.find(page => page.name === 'Implementation plan').written, false, 'declared, its document not written yet');
});

test('pages: a skipped step owes no page, so its pages are left out unless one is on disk', t => {
  const run = menuRun(t, { shell: false });
  fs.rmSync(path.join(run.dir, 'implementation'), { recursive: true });
  write(run, { nodes: { approval: { status: 'completed' }, planning: { status: 'skipped' } } });
  assert.equal(readDashboard(run).pages.some(page => page.name === 'Implementation plan'), false, 'skipped, the plan\'s page is not listed as not written');
  put(run, 'implementation/implementation-plan.html', '<!DOCTYPE html>\n');
  write(run, {});
  assert.equal(readDashboard(run).pages.find(page => page.name === 'Implementation plan')?.written, true, 'a page on disk is still listed');
});

test('stopped: a phase recorded stopped carries stopped: true and keeps the status skipped; no other phase carries the key', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { nodes: { analysis: { status: 'completed' } } });
  write(run, { task: { status: 'stopped' }, nodes: { approval: { status: 'completed' }, implementation: { status: 'skipped' }, research: { status: 'skipped' } } });
  const phases = readDashboard(run).phases;
  const stopped = phases.filter(phase => phase.stopped === true);
  assert.ok(stopped.length > 0, JSON.stringify(phases.map(phase => [phase.id, phase.status])));
  for (const phase of stopped) assert.equal(phase.status, 'skipped', phase.id);
  for (const phase of phases.filter(each => each.status === 'completed')) assert.equal(Object.hasOwn(phase, 'stopped'), false, phase.id);
});

test('progress: the executor phase carries waves_total, the waves run and planned, and each group\'s stamp', t => {
  const run = frozenRun(t, 'plan.yml', { type: 'plan-pages' });
  put(run, 'implementation/implementation-plan.md', fs.readFileSync(path.join(PAGES, 'plan', 'implementation-plan.md'), 'utf8'));
  put(run, 'implementation/work-log.md', fs.readFileSync(path.join(PAGES, 'plan', 'work-log-going.md'), 'utf8'));
  write(run, { nodes: { planning: { status: 'completed' }, implementation: { status: 'running' } } });
  const progress = readDashboard(run).phases.find(phase => phase.id === 'implementation').progress;
  assert.equal(typeof progress.waves_total, 'number');
  assert.equal(progress.waves_total, progress.waves.length);
  assert.deepEqual(progress.waves[0], { wave: 1, started: '2026-12-02T20:05:30Z', groups: [1] });
  assert.ok(progress.waves.some(wave => wave.started === null), 'a planned wave has no stamp');
  assert.equal(progress.groups.find(group => String(group.group) === '1').at, '2026-12-02T20:22:00Z');
});

test('waiting: the gate-brief verb records the waiting checkpoint, keeps its first stamp, and the next state write clears it', t => {
  const run = menuRun(t);
  const first = verb(['gate-brief', `--state=${run.state}`, '--node=approval']);
  assert.equal(first.code, 0, first.stderr);
  const { waiting } = readDashboard(run);
  assert.equal(waiting.node, 'approval');
  assert.equal(typeof waiting.title, 'string');
  assert.ok(waiting.title !== '');
  assert.match(waiting.question, /\?$/, 'the question as the picker asks it');
  assert.match(waiting.since, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
  assert.ok(Array.isArray(waiting.read_first) && waiting.read_first.length <= 3);
  assert.deepEqual(waiting.read_first.find(entry => entry.path === 'analysis/product-brief.md'), { path: 'analysis/product-brief.md', href: 'analysis/product-brief.html' });
  for (const entry of waiting.read_first) assert.ok(entry.href === null || typeof entry.href === 'string');
  // A second print of the same wait keeps the stamp of the first.
  const data = path.join(run.dir, 'dashboard-data.js');
  const old = new Date(Date.now() - 5000);
  fs.utimesSync(data, old, old);
  assert.equal(verb(['gate-brief', `--state=${run.state}`, '--node=approval']).code, 0);
  assert.equal(readDashboard(run).waiting.since, waiting.since);
  // The write that records the answer is a state write: the key is gone.
  write(run, { nodes: { approval: { status: 'completed' } } });
  assert.equal(Object.hasOwn(readDashboard(run), 'waiting'), false);
});

test('waiting: the step brief that asks a checkpoint in the session records it too, and prints nothing more', t => {
  const run = scratch(t);
  freeze(run, { definition: path.join(FIXTURES, 'definitions', 'skip-guard.yml') });
  write(run, { nodes: { review: { status: 'completed', values: { findings_to_review: false } } }, node_summaries: { review: { summary: 'Reviewed the work.' } } });
  assert.equal(Object.hasOwn(readDashboard(run), 'waiting'), false);
  const brief = verb(['node-brief', `--state=${run.state}`, '--node=review-approval']);
  assert.equal(brief.code, 0, brief.stderr);
  assert.equal(brief.stderr, '');
  assert.equal(readDashboard(run).waiting.node, 'review-approval');
  write(run, { nodes: { 'review-approval': { status: 'completed' } } });
  assert.equal(Object.hasOwn(readDashboard(run), 'waiting'), false);
});

test('a fixture\'s data keeps every key it had before the additions, in its order, and the renderer adds none it was not given', t => {
  const run = scratch(t);
  freeze(run);
  const data = readDashboard(run);
  assert.deepEqual(Object.keys(data).slice(0, 5), ['generated', 'task', 'characteristics', 'phases', 'verification']);
  assert.deepEqual(Object.keys(data.task), ['title', 'type', 'status', 'description', 'path', 'current_activity']);
  for (const phase of data.phases) {
    for (const key of ['id', 'name', 'status', 'started', 'completed', 'skip_reason', 'summary', 'decisions', 'risks', 'artifacts', 'gate']) {
      assert.ok(Object.hasOwn(phase, key), `${phase.id} keeps ${key}`);
    }
    assert.ok(['pending', 'in_progress', 'completed', 'skipped', 'failed'].includes(phase.status));
  }
  const bare = JSON.parse(render({ state: {} }, { now: 'x' }).slice('window.MAISTER_DATA = '.length, -2));
  assert.deepEqual(Object.keys(bare), ['generated', 'task', 'characteristics', 'phases', 'verification']);
});

// An open product choice reads in the keys the page already draws, and a
// checkpoint asked again for one a driver answered is no revision.

const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const CHOICE = 'Can a book that is lent out join the reading queue?';
const FORM = `Your choice: ${CHOICE} → Yes — it waits for its return | No`;
const NAME = 'choice-can-a-book-that-is-lent-a9f51352';

function choiceRun(t) {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Drafted.', risks: [FORM] } } });
  write(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } });
  write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.' } } });
  return run;
}

const risksOf = run => readDashboard(run).phases.find(phase => phase.id === 'draft').risks;

test('a choice: the question with its ways, then left open or answered as its change', t => {
  const run = choiceRun(t);
  assert.deepEqual(risksOf(run), [{ risk: FORM, tag: 'open', change: null, choice: true }]);
  write(run, { nodes: { 'review-approval': { status: 'completed' } }, node_summaries: { 'review-approval': { decisions: [{ option: 'publish-draft' }] } } });
  assert.deepEqual(risksOf(run), [{ risk: FORM, tag: 'open', change: 'left open', choice: true }]);

  const answered = choiceRun(t);
  write(answered, { node_summaries: { 'review-approval': { decisions: [{ choice: NAME, way: 'way-1' }] } } });
  assert.deepEqual(risksOf(answered), [{ risk: FORM, tag: 'resolved', change: 'answered: Yes' }]);
});

/** What the dashboard lists of a risk the first step recorded as `first` once a later step recorded `later`: `[step, tag, risk]` each. */
function saidTwice(t, first, later) {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Drafted.', risks: [first] } } });
  write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.', risks: [later] } } });
  return readDashboard(run).phases.flatMap(phase => phase.risks.map(({ tag, risk }) => [phase.id, tag, risk]));
}

const LOST = 'Two commands at once lose a row';

test('a risk a later step lists as open again stands once, and one left for a later step gives way to what that step says', t => {
  assert.deepEqual(saidTwice(t, { risk: LOST, tag: 'open' }, { risk: LOST, tag: 'open' }), [['review', 'open', LOST]]);
  assert.deepEqual(saidTwice(t, { risk: LOST, tag: 'later', step: 'review' }, { risk: LOST, tag: 'resolved' }), [['review', 'resolved', LOST]]);
  assert.deepEqual(saidTwice(t, { risk: LOST, tag: 'open' }, { risk: LOST, tag: 'resolved', proof: 'both rows are kept' }), [['review', 'resolved', LOST]]);
});

test('an open risk a later step only calls settled stays open on the page', t => {
  for (const tag of ['resolved', 'tradeoff', 'followup']) {
    assert.deepEqual(saidTwice(t, { risk: LOST, tag: 'open' }, { risk: LOST, tag }), [['draft', 'open', LOST], ['review', tag, LOST]], tag);
  }
});

test('a risk that could harm somebody stays open on the page while no answer and no proof settles it', t => {
  for (const tag of ['resolved', 'tradeoff', 'followup']) {
    const listed = saidTwice(t, { risk: LOST, tag: 'open', harm: 'data' }, { risk: LOST, tag });
    assert.ok(listed.some(([, said, risk]) => said === 'open' && risk === LOST), `${tag}: ${JSON.stringify(listed)}`);
  }
  const proven = saidTwice(t, { risk: LOST, tag: 'open', harm: 'data' }, { risk: LOST, tag: 'resolved', proof: 'ran two commands at once: both rows are kept' });
  assert.deepEqual(proven, [['review', 'resolved', LOST]]);
});

test('in a run that keeps no record of its points, words alone take no marked risk off the page either', () => {
  const listed = later => {
    const done = { kind: 'direct', status: 'completed', needs: [] };
    const state = {
      workflow: { nodes: { draft: { ...done, completed: '2026-01-05T10:00:00Z' }, review: { ...done, completed: '2026-01-05T11:00:00Z' } } },
      node_summaries: { draft: { risks: [{ risk: LOST, tag: 'open', harm: 'data' }] }, review: { risks: [{ risk: LOST, ...later }] } },
    };
    const data = JSON.parse(render({ state }, { now: '2026-01-05T12:00:00Z' }).replace(/^window\.MAISTER_DATA = |;\n$/g, ''));
    return data.phases.flatMap(phase => phase.risks.map(({ tag }) => [phase.id, tag]));
  };
  assert.deepEqual(listed({ tag: 'resolved' }), [['draft', 'open'], ['review', 'resolved']]);
  assert.deepEqual(listed({ tag: 'later', step: 'review' }), [['draft', 'open'], ['review', 'later']]);
  assert.deepEqual(listed({ tag: 'open' }), [['review', 'open']]);
  assert.deepEqual(listed({ tag: 'resolved', proof: 'both rows are kept' }), [['review', 'resolved']]);
});

test('a later risk in words only alike takes no other off the page', t => {
  const alike = 'Two commands at once can lose a row';
  for (const harm of [{ harm: 'data' }, {}]) {
    assert.deepEqual(saidTwice(t, { risk: LOST, tag: 'open', ...harm }, { risk: alike, tag: 'open' }), [['draft', 'open', LOST], ['review', 'open', alike]]);
  }
});

test('attempts: a node asked again is on the attempt its revisions give, less the askings that revised nothing', t => {
  const run = choiceRun(t);
  const attemptOf = id => readDashboard(run).phases.find(phase => phase.id === id).attempt;
  const sent = verb(['gate-revise', `--state=${run.state}`, '--node=review-approval', '--option=send-back'], { note: 'Tighten the intro' });
  assert.equal(sent.code, 0, sent.stderr);
  assert.equal(attemptOf('draft'), 2);
  const state = fs.readFileSync(run.state, 'utf8');
  assert.match(state, /draft: \{kind: direct, status: pending, attempt: 2,/);
  fs.writeFileSync(run.state, state.replace('draft: {kind: direct, status: pending, attempt: 2,', 'draft: {kind: direct, status: pending, attempt: 3, asked_again: 1,'));
  assert.equal(attemptOf('draft'), 2, 'one asking more is not a revision');
  assert.equal(attemptOf('review-approval'), 2);
});

test('a checkpoint answered with picks: its card says what was answered, and a run stopped there later names the option that stopped it', t => {
  const request = {
    question: 'Publish the draft?', options: [{ id: 'abandon', label: 'Abandon' }],
    choices: [
      { choice: 'choice-a', question: 'Can a lent book join the queue', ways: [{ id: 'way-1', way: 'Yes' }, { id: 'way-2', way: 'No' }] },
      { choice: 'choice-b', question: 'Who may remove a book?', ways: [{ id: 'way-1', way: 'Its owner' }] },
      { choice: 'choice-c', question: 'How long may it be lent?', ways: [{ id: 'way-1', way: 'A week' }] },
    ],
  };
  const answer = { option: 'choices', picks: { 'choice-a': 'way-2', 'choice-b': { other: 'Only me' } }, ask_first: ['choice-c'] };
  assert.deepEqual(gateCard({ ...request, answer }), {
    question: 'Publish the draft?', answer: 'Can a lent book join the queue? No; Who may remove a book? Only me; Explain first: How long may it be lent?',
  });
  assert.deepEqual(gateCard({ ...request, answer: { option: 'abandon' } }), { question: 'Publish the draft?', answer: 'Abandon' });
  // An option really named so is told by its label.
  const real = { ...request, options: [{ id: 'choices', label: 'Take both' }], answer: { option: 'choices' } };
  assert.equal(gateCard(real).answer, 'Take both');

  const run = choiceRun(t);
  put(run, 'gates/review-approval.request.yml', [
    'question: "Publish the draft?"', 'options:', '  - {id: abandon, label: "Abandon"}', 'choices:',
    `  - {choice: ${NAME}, question: "Can a lent book join the queue?", ways: [{id: way-1, way: "Yes"}]}`,
    'answer:', '  option: choices', '  picks:', `    ${NAME}: way-1`, '',
  ].join('\n'));
  write(run, {});
  assert.equal(readDashboard(run).phases.find(phase => phase.id === 'review-approval').gate.answer, 'Can a lent book join the queue? Yes');
  write(run, { nodes: { 'review-approval': { status: 'completed' } }, node_summaries: { 'review-approval': { decisions: [{ option: 'abandon' }] } } });
  write(run, { task: { status: 'stopped' }, nodes: { publish: { status: 'stopped' }, 'final-approval': { status: 'stopped' } } });
  const ended = verb(['run-complete', `--state=${run.state}`]);
  assert.match(ended.stdout, /^run stopped: review-approval - abandon$/m, ended.stderr);
});

// A driver's request that waits is a waiting checkpoint too, read from the
// pending marker and the request file, so the dashboard and the gate index
// never disagree.

const PENDING = { node: 'approval', request: 'gates/approval.request.yml', since: '2026-01-05T09:00:00Z' };

function request(run, node, { kind = 'gate', question = 'Brief ready. Continue?', answer = 'null', artifacts = ['analysis/product-brief.md', 'analysis/notes.md'] } = {}) {
  put(run, `gates/${node}.request.yml`, [
    'version: 1', `node: ${node}`, `kind: ${kind}`, `question: "${question}"`,
    'context:', '  summary: "Briefed."', `  artifacts: [${artifacts.join(', ')}]`,
    'options:', '  - {id: approve, label: "Approve", effect: continue}', `answer: ${answer}`, '',
  ].join('\n'));
}

test('waiting: a driver\'s open request under the pending marker projects the waiting checkpoint with its definition title', t => {
  const run = menuRun(t);
  request(run, 'approval');
  write(run, { orchestrator: { gate_pending: PENDING } });
  assert.deepEqual(readDashboard(run).waiting, {
    node: 'approval', title: 'Approve the brief', question: 'Brief ready. Continue?', since: '2026-01-05T09:00:00Z',
    read_first: [{ path: 'analysis/product-brief.md', href: 'analysis/product-brief.html' }, { path: 'analysis/notes.md', href: null }],
  });
  // The answer lands in the request: the checkpoint no longer waits.
  request(run, 'approval', { answer: '{option: approve, answered_by: operator, at: "2026-01-05T09:05:00Z"}' });
  write(run, {});
  assert.equal(Object.hasOwn(readDashboard(run), 'waiting'), false, 'an answered request gives no waiting');
  // The write that clears the marker writes no waiting.
  write(run, { orchestrator: { gate_pending: null } });
  assert.equal(Object.hasOwn(readDashboard(run), 'waiting'), false);
});

test('waiting: with no definition title the record names the question; a question request gives none', t => {
  const run = choiceRun(t);
  request(run, 'review-approval', { question: 'Review complete. Publish the draft?', artifacts: [] });
  write(run, { orchestrator: { gate_pending: { ...PENDING, node: 'review-approval', request: 'gates/review-approval.request.yml' } } });
  const { waiting } = readDashboard(run);
  assert.equal(waiting.title, 'Review complete. Publish the draft?', 'the question, never the node id');
  assert.deepEqual(waiting.read_first, []);

  const asked = menuRun(t);
  request(asked, 'approval', { kind: 'question' });
  write(asked, { orchestrator: { gate_pending: PENDING } });
  assert.equal(Object.hasOwn(readDashboard(asked), 'waiting'), false, 'a request of kind question is no waiting checkpoint');
});

test('waiting: the panel path titles the checkpoint by its definition title, never the panel header', t => {
  const run = menuRun(t);
  assert.equal(verb(['gate-brief', `--state=${run.state}`, '--node=approval']).code, 0);
  assert.equal(readDashboard(run).waiting.title, 'Approve the brief');
});

// The attempts a revise kept, read from `gates/attempts/` onto the gate's phase.

test('attempts: a gate with kept copies lists them in attempt order; a gate with none carries no key', t => {
  const run = menuRun(t);
  put(run, 'gates/attempts/approval.1.request.txt', 'version: 1\n');
  put(run, 'gates/attempts/approval.1.brief.explainer.html', '<!DOCTYPE html>\n');
  put(run, 'gates/attempts/approval.10.brief.explainer.html', '<!DOCTYPE html>\n');
  put(run, 'gates/attempts/approval.2.brief.explainer.html', '<!DOCTYPE html>\n');
  put(run, 'gates/attempts/approval.2.unknown.explainer.html', '<!DOCTYPE html>\n');
  put(run, 'gates/attempts/notes.txt', 'not a copy\n');
  write(run, {});
  const phases = readDashboard(run).phases;
  const explainer = (n, step = 'brief', name = 'Explainer') => ({ href: `gates/attempts/approval.${n}.${step}.explainer.html`, name });
  assert.deepEqual(phases.find(phase => phase.id === 'approval').attempts, [
    { attempt: 1, request: 'gates/attempts/approval.1.request.txt', explainers: [explainer(1)] },
    { attempt: 2, request: null, explainers: [explainer(2), explainer(2, 'unknown')] },
    { attempt: 10, request: null, explainers: [explainer(10)] },
  ]);
  for (const phase of phases.filter(each => each.id !== 'approval')) assert.equal(Object.hasOwn(phase, 'attempts'), false, phase.id);
  // No copy is read as a live request: the gate card and the index name none.
  assert.equal(phases.find(phase => phase.id === 'approval').gate, null);
  assert.doesNotMatch(fs.readFileSync(path.join(run.dir, 'gates', 'index.yml'), 'utf8'), /attempts|request\.txt/);
});

test('attempts: the closing checkpoint\'s kept copies go beside the phases, on no phase; none carries no key', t => {
  const run = menuRun(t);
  write(run, {});
  assert.equal(Object.hasOwn(readDashboard(run), 'closing_attempts'), false);
  put(run, 'gates/attempts/held-approval.1.request.txt', 'version: 1\n');
  write(run, {});
  const data = readDashboard(run);
  assert.deepEqual(data.closing_attempts, [{ attempt: 1, request: 'gates/attempts/held-approval.1.request.txt', explainers: [] }]);
  for (const phase of data.phases) assert.equal(Object.hasOwn(phase, 'attempts'), false, phase.id);
});
