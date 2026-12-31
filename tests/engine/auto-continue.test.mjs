import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE, FIXTURES, ROOT, delegating, freezePatch, readDashboard, readState, run as runEngine, scratch, variantRoot, verb, walkTo } from '../helpers.mjs';

/** One verb on the source engine, or on `engine` (the Copilot build's) when given. */
const call = (args, stdin, env = {}, engine = undefined) => runEngine(engine ?? ENGINE, args, stdin, env);

// `auto_continue` in the project's workflows block: at a gate the run froze in
// its workflow_config, node-brief records the gate's one plain continue
// `by: config`, prints the decision, the line to show and the next node, and
// asks nothing. A gate that offers two continues or is unknown is
// dropped at the freeze with a warning and asked as usual; a gate its guard
// skips stays skipped; a gate whose brief recommends a revise or a stop, or
// whose step recorded a stop risk, is asked with the reason first. Only the
// engine records `by: config`, and only there.

const DEFINITION = path.join(FIXTURES, 'definitions', 'config-workflow.yml');
const CONFIG = 'workflows:\n  config-workflow:\n    auto_continue: [plan-approval]\n';

function frozen(t, { config = CONFIG, inputs = { publish: false }, orchestrator = {}, engine = undefined } = {}) {
  const run = scratch(t, { type: 'config-workflow', name: '2026-01-05-config' });
  const file = path.join(run.root, '.maister', 'config.yml');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, config);
  const { patch } = freezePatch({ definition: DEFINITION, orchestrator: { ...orchestrator, options: { inputs, html_output: false } } });
  const result = call(['write-state', `--state=${run.state}`], patch, { CLAUDE_PROJECT_DIR: run.root }, engine);
  assert.equal(result.code, 0, result.stderr);
  return { run, result };
}

function send(run, patch, engine = undefined) {
  return call(['write-state', `--state=${run.state}`], patch, {}, engine);
}

/** Complete spec and plan, the plan's summary carrying `summary`. */
function planned(run, summary = {}) {
  walkTo(run, ['plan']);
  const written = send(run, { nodes: { plan: { status: 'completed' } }, node_summaries: { plan: { summary: 'Planned.', ...summary } } });
  assert.equal(written.code, 0, written.stderr);
}

function brief(run, node, engine = undefined) {
  const result = call(['node-brief', `--state=${run.state}`, `--node=${node}`], undefined, {}, engine);
  assert.equal(result.code, 0, result.stderr);
  return result.stdout;
}

const LINE = "Implementation plan approved by the project's config";
/** The headings over a continued gate's line and over why a gate is asked: each says how the person is shown it. */
const SAY_TAKEN = 'say: before your next tool call, write this line, copied as printed, as text, never only in your thinking: ';
const SAY_WHY = 'say: before your next tool call, write this line, copied as printed, as text, never only in your thinking: ';
// A due gate's question is folded into its brief: this line, a line for what
// each answer means, then `ask again:` and `details:`, and the question
// printed last below them.
const QUESTION = "question: printed last, below — the question tool's arguments, whole: pass them exactly as printed, each option's label and description, never rebuilt";
/** The question line, the answer lines and `ask again:`, one after the other. */
const ASKED = new RegExp(`^${QUESTION.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n(answer "[^\\n]*\\n)+ask again: gate-brief `, 'm');

test("a listed gate is recorded by: config with the line as its headline, and the brief asks nothing", t => {
  const { run } = frozen(t);
  planned(run);
  const out = brief(run, 'plan-approval');
  assert.doesNotMatch(out, /^ask it:/m);
  assert.ok(out.includes([
    "decided: plan-approval — continue-to-build, by the project's config (workflows.config-workflow.auto_continue); nothing to ask, nothing to write",
    `${SAY_TAKEN}${LINE}, so you were not asked.`,
    // The publishing twin is due next: its own brief takes the usual skip.
    'next: plan-approval-publish (Approve implementation plan and publish) — run node-brief for it',
  ].join('\n')), out);
  const state = readState(run);
  assert.equal(state.workflow.nodes['plan-approval'].status, 'completed');
  const summary = state.node_summaries['plan-approval'];
  assert.equal(summary.headline, LINE);
  assert.equal(summary.decisions.length, 1);
  assert.equal(summary.decisions[0].option, 'continue-to-build');
  assert.equal(summary.decisions[0].by, 'config');
  // No person answered: none is named, and no channel is stamped.
  assert.equal(Object.hasOwn(summary.decisions[0], 'answered_by'), false);
  assert.equal(Object.hasOwn(summary.decisions[0], 'actor'), false);
});

test('the dashboard shows the line on the gate phase and the decision by config', t => {
  const { run } = frozen(t);
  fs.writeFileSync(path.join(run.root, '.maister', 'config.yml'), `html_output: true\n${CONFIG}`);
  planned(run);
  brief(run, 'plan-approval');
  // html_output was frozen false for the other tests; this one projects on a later write.
  send(run, { orchestrator: { options: { html_output: true } } });
  const phase = readDashboard(run).phases.find(each => each.id === 'plan-approval');
  assert.equal(phase.headline, LINE);
  assert.equal(phase.decisions[0].by, 'config');
});

test('a gate whose step recommends revising is asked, the reason first', t => {
  const { run } = frozen(t);
  planned(run, { recommends: { option: 'revise-plan', reason: 'The plan misses the migration.' } });
  const out = brief(run, 'plan-approval');
  assert.doesNotMatch(out, /^ask it:/m);
  assert.ok(out.includes(`${SAY_WHY}The project's config would continue, but plan recommends revising; the gate is asked as usual.\n${QUESTION}\nanswer `), out);
  assert.match(out, ASKED);
  assert.equal(readState(run).workflow.nodes['plan-approval'].status, 'pending');
});

test('a gate whose step recorded a stop risk is asked, the reason first', t => {
  const { run } = frozen(t);
  planned(run, { risks: [{ risk: 'The plan deletes production data.', tag: 'stop' }] });
  const out = brief(run, 'plan-approval');
  assert.doesNotMatch(out, /^ask it:/m);
  assert.ok(out.includes(`${SAY_WHY}The project's config would continue, but plan recorded a risk that recommends stopping; the gate is asked as usual.\n${QUESTION}\nanswer `), out);
  assert.match(out, ASKED);
  assert.equal(readState(run).workflow.nodes['plan-approval'].status, 'pending');
});

test('a gate whose step withheld its recommendation is asked, the reason first', t => {
  const { run } = frozen(t);
  planned(run, { recommends: { option: null, reason: 'Whether the plan covers the export is for you to judge.' } });
  const out = brief(run, 'plan-approval');
  assert.ok(out.includes(`${SAY_WHY}The project's config would continue, but plan left the choice to you; the gate is asked as usual.\n${QUESTION}\nanswer `), out);
  assert.equal(readState(run).workflow.nodes['plan-approval'].status, 'pending');
});

test('a gate whose step left a risk open is asked, the reason first', t => {
  const { run } = frozen(t);
  planned(run, { risks: [{ risk: 'The import is not covered by a test.', tag: 'open', change: 'add a test for the import' }] });
  const out = brief(run, 'plan-approval');
  assert.ok(out.includes(`${SAY_WHY}The project's config would continue, but plan left a risk open; the gate is asked as usual.\n${QUESTION}\nanswer `), out);
  assert.equal(readState(run).workflow.nodes['plan-approval'].status, 'pending');
});

test('a point to settle first is the reason said, never that the step left the choice', t => {
  const { run } = frozen(t);
  planned(run, { risks: [{ risk: 'The import loses rows.', tag: 'open', holds: 'now', why: 'data' }] });
  const out = brief(run, 'plan-approval');
  assert.ok(out.includes(`${SAY_WHY}The project's config would continue, but a point to settle first is still open: The import loses rows; the gate is asked as usual.\n${QUESTION}\nanswer `), out);
});

test('a gate whose step took an answer by default is asked, the reason first', t => {
  const { run } = frozen(t);
  planned(run, { decisions: [{ decision: 'Keep the old endpoint', by: 'default', question_id: 'endpoint', reason: 'Nobody was there to ask.' }] });
  const out = brief(run, 'plan-approval');
  assert.ok(out.includes(`${SAY_WHY}The project's config would continue, but plan took an answer by default, with nobody asked; the gate is asked as usual.\n${QUESTION}\nanswer `), out);
  assert.equal(readState(run).workflow.nodes['plan-approval'].status, 'pending');
});

test('a step whose risks are all handled, and whose decisions are its own, is still continued', t => {
  const { run } = frozen(t);
  planned(run, {
    risks: [{ risk: 'The cache is cold after deploy.', tag: 'followup' }],
    decisions: [{ decision: 'Split the plan into two groups', by: 'run' }],
  });
  assert.match(brief(run, 'plan-approval'), /^decided: plan-approval — continue-to-build/m);
});

test('a gate whose continue carries a stale grants line is continued like any plain continue', t => {
  const { run, result } = frozen(t, { config: 'workflows:\n  config-workflow:\n    auto_continue: [plan-approval, plan-approval-publish]\n', inputs: { publish: true } });
  assert.doesNotMatch(result.stderr, /grants/);
  assert.deepEqual(readState(run).orchestrator.options.workflow_config, { auto_continue: ['plan-approval', 'plan-approval-publish'] });
  planned(run);
  // The plain gate's guard reads false under publish: it keeps today's skip, and the brief says to record it.
  const plain = brief(run, 'plan-approval');
  assert.match(plain, /^skip it: its guard .* reads false, so it is not asked — record it skipped through write-state --next: \{"nodes":\{"plan-approval":\{"status":"skipped"\}\}\}$/m);
  assert.doesNotMatch(plain, /^ask it:/m);
  send(run, { nodes: { 'plan-approval': { status: 'skipped' } } });
  const publish = brief(run, 'plan-approval-publish');
  assert.doesNotMatch(publish, /^ask it:/m);
  assert.match(publish, /^decided: plan-approval-publish — continue-to-build, by the project's config/m);
  assert.equal(readState(run).node_summaries['plan-approval-publish'].decisions[0].by, 'config');
});

test('an unknown gate is reported at the freeze, and a gate with two continues is kept; nothing else is continued', t => {
  const { run, result } = frozen(t, { config: 'workflows:\n  config-workflow:\n    auto_continue: [nonesuch, route]\n' });
  const warnings = result.stderr.split('\n').filter(line => line.startsWith('warning: workflows-config:'));
  assert.deepEqual(warnings, [
    'warning: workflows-config:.maister/config.yml:workflows.config-workflow.auto_continue.0 — config-workflow has no gate nonesuch; the entry is ignored',
  ]);
  // A gate whose continues set its values is listed: it passes only on the continue a step recommends.
  assert.deepEqual(readState(run).orchestrator.options.workflow_config, { auto_continue: ['route'] });
  planned(run);
  const out = brief(run, 'plan-approval');
  assert.doesNotMatch(out, /^ask it:/m);
  assert.match(out, ASKED);
});

test('a gate not yet due is never continued', t => {
  const { run } = frozen(t);
  // The plan has not run: the brief prints the gate, continues nothing.
  const out = brief(run, 'plan-approval');
  assert.doesNotMatch(out, /^decided:/m);
  assert.equal(readState(run).workflow.nodes['plan-approval'].status, 'pending');
});

test('a resumed run keeps the auto_continue it started with', t => {
  const { run } = frozen(t, { config: 'workflows:\n  config-workflow:\n    auto_continue: []\n' });
  fs.writeFileSync(path.join(run.root, '.maister', 'config.yml'), CONFIG);
  const resumed = verb(['resume-check', `--state=${run.state}`], undefined, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(resumed.code, 0, resumed.stderr);
  planned(run);
  const out = brief(run, 'plan-approval');
  assert.doesNotMatch(out, /^ask it:/m);
  assert.match(out, ASKED);
});

test('a driven run continues the same way, recorded the same way, and writes no gate request', t => {
  const { run } = frozen(t, { orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } });
  planned(run);
  const out = brief(run, 'plan-approval');
  assert.doesNotMatch(out, /^ask it: gate-request/m);
  assert.match(out, /^decided: plan-approval — continue-to-build/m);
  assert.equal(readState(run).node_summaries['plan-approval'].decisions[0].by, 'config');
  assert.equal(fs.existsSync(path.join(run.dir, 'gates', 'plan-approval.request.yml')), false);
});

test('only the engine records by: config, and only at a gate the run froze', t => {
  const { run } = frozen(t, { config: 'workflows:\n  config-workflow:\n    auto_continue: [plan-approval]\n' });
  planned(run);
  const onStep = send(run, { node_summaries: { plan: { decisions: [{ decision: 'Split the plan', by: 'config' }] } } });
  assert.equal(onStep.code, 1);
  assert.match(onStep.stdout + onStep.stderr, /state-config-decision-invalid[\s\S]*plan is not a gate/);
  const otherOption = send(run, {
    nodes: { 'plan-approval': { status: 'completed' } },
    node_summaries: { 'plan-approval': { decisions: [{ option: 'stop-here', by: 'config' }] } },
  });
  assert.equal(otherOption.code, 1);
  assert.match(otherOption.stdout + otherOption.stderr, /state-config-decision-invalid[\s\S]*not plan-approval's plain continue, continue-to-build/);

  const { run: unlisted } = frozen(t, { config: 'html_output: false\n' });
  planned(unlisted);
  const refused = send(unlisted, {
    nodes: { 'plan-approval': { status: 'completed' } },
    node_summaries: { 'plan-approval': { decisions: [{ option: 'continue-to-build', by: 'config' }] } },
  });
  assert.equal(refused.code, 1);
  assert.match(refused.stdout + refused.stderr, /state-config-decision-invalid[\s\S]*froze no auto_continue for plan-approval/);
});

test('on the Copilot build, a gate continued by config needs no person', t => {
  const engine = path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs');
  const { run } = frozen(t, { engine });
  walkTo(run, ['plan']);
  assert.equal(send(run, { nodes: { plan: { status: 'completed' } }, node_summaries: { plan: { summary: 'Planned.' } } }, engine).code, 0);
  // The last question found nobody there: the person check is armed, and still passes a config continue.
  fs.writeFileSync(path.join(run.dir, '.ask.result.json'), `${JSON.stringify({ outcome: 'host', at: new Date().toISOString(), questions: ['decision'] })}\n`);
  const out = brief(run, 'plan-approval', engine);
  assert.match(out, /^decided: plan-approval/m, out);
  assert.equal(readState(run).workflow.nodes['plan-approval'].status, 'completed');
});

// A gate the config continued is never asked again, and its decision is never
// replaced: gate-brief and gate-request refuse it in every form, and the writer
// refuses an answer or a status change over it. Nothing is written either way.

/** The run's state as bytes, to prove a refusal wrote nothing. */
const bytes = run => fs.readFileSync(run.state, 'utf8');

const ASK_FORMS = [[], ['--json', '--picker=rich'], ['--ask'], ['--ask', '--details'], ['--checkpoint'], ['--request'], ['--oneline']];

test('every gate-brief form refuses a gate the config continued, names the line and the next node, and writes nothing', t => {
  const { run } = frozen(t);
  planned(run);
  brief(run, 'plan-approval');
  const before = bytes(run);
  for (const form of ASK_FORMS) {
    const result = verb(['gate-brief', `--state=${run.state}`, '--node=plan-approval', ...form]);
    const label = form.join(' ') || 'plain';
    assert.equal(result.code, 1, label);
    assert.match(result.stderr, /^gate-brief-already-answered: --node=plan-approval was continued by the project's config \(workflows\.config-workflow\.auto_continue\)/, label);
    assert.ok(result.stderr.includes(LINE), label);
    assert.ok(result.stderr.includes('next: plan-approval-publish (Approve implementation plan and publish) — run node-brief for it'), label);
    // Less the checkout's own path, which the JSON form names its rules by and which may hold either word.
    assert.doesNotMatch(result.stdout.replaceAll(ROOT, ''), /"options"|decision/, label);
  }
  assert.equal(bytes(run), before);
  assert.equal(fs.existsSync(path.join(run.dir, '.ask.json')), false, 'no question call is kept');
});

test('gate-request refuses a gate the config continued, built from the node or sent whole, and writes no request', t => {
  const { run } = frozen(t, { orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } });
  planned(run);
  brief(run, 'plan-approval');
  const before = bytes(run);
  const built = verb(['gate-request', `--state=${run.state}`, '--node=plan-approval']);
  assert.equal(built.code, 1);
  assert.match(built.stderr, /^gate-brief-already-answered: --node=plan-approval was continued by the project's config/);
  const sent = verb(['gate-request', `--state=${run.state}`], { node: 'plan-approval', question: 'Approve?' });
  assert.equal(sent.code, 1);
  assert.match(sent.stderr, /^gate-brief-already-answered: --node=plan-approval was continued by the project's config/);
  assert.equal(bytes(run), before);
  assert.equal(fs.existsSync(path.join(run.dir, 'gates', 'plan-approval.request.yml')), false);
});

test('a gate a person answered is refused as already answered', t => {
  const { run } = frozen(t, { config: 'html_output: false\n' });
  planned(run);
  const answered = send(run, {
    nodes: { 'plan-approval': { status: 'completed' } },
    node_summaries: { 'plan-approval': { decisions: [{ option: 'continue-to-build' }] } },
  });
  assert.equal(answered.code, 0, answered.stderr);
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=plan-approval', '--ask']);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /^gate-brief-already-answered: --node=plan-approval is already answered \(continue-to-build\); a gate is asked once per attempt/);
  assert.ok(result.stderr.includes('next: plan-approval-publish'));
});

test('the writer refuses an answer or a status change over a decision the config recorded, and writes nothing', t => {
  const { run } = frozen(t);
  planned(run);
  brief(run, 'plan-approval');
  const before = bytes(run);
  for (const patch of [
    // The write a session sends after asking the gate by mistake.
    { nodes: { 'plan-approval': { status: 'completed' } }, node_summaries: { 'plan-approval': { decisions: [{ option: 'continue-to-build' }] } } },
    { node_summaries: { 'plan-approval': { answer: 'continue-to-build' } } },
    { nodes: { 'plan-approval': { status: 'skipped' } } },
  ]) {
    const result = send(run, patch);
    assert.equal(result.code, 1, JSON.stringify(patch));
    assert.match(result.stderr, /^state-gate-config-continued: plan-approval was continued by the project's config \(workflows\.config-workflow\.auto_continue\)/, JSON.stringify(patch));
  }
  assert.equal(bytes(run), before);
  // Completed again, with nothing else, is no answer: it lands.
  assert.equal(send(run, { nodes: { 'plan-approval': { status: 'completed' } } }).code, 0);
  assert.equal(readState(run).node_summaries['plan-approval'].decisions.at(-1).by, 'config');
});

test('a revise cannot re-open a gate the config continued', t => {
  const { run } = frozen(t);
  planned(run);
  brief(run, 'plan-approval');
  const before = bytes(run);
  const result = verb(['gate-revise', `--state=${run.state}`, '--node=plan-approval', '--option=revise-plan'], { note: 'Add the migration.' });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /^revise-gate-not-current: .*it is recorded completed/);
  assert.equal(bytes(run), before);
});

test('on the Copilot build, a person\'s answer still does not replace the config\'s decision', t => {
  const engine = path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs');
  const { run } = frozen(t, { engine });
  walkTo(run, ['plan']);
  assert.equal(send(run, { nodes: { plan: { status: 'completed' } }, node_summaries: { plan: { summary: 'Planned.' } } }, engine).code, 0);
  assert.match(brief(run, 'plan-approval', engine), /^decided: plan-approval/m);
  const asked = call(['gate-brief', `--state=${run.state}`, '--node=plan-approval', '--ask'], undefined, {}, engine);
  assert.equal(asked.code, 1);
  assert.match(asked.stderr, /^gate-brief-already-answered:/);
  fs.writeFileSync(path.join(run.dir, '.ask.result.json'), `${JSON.stringify({ outcome: 'person', at: new Date().toISOString(), questions: ['decision'] })}\n`);
  const before = bytes(run);
  const written = send(run, { nodes: { 'plan-approval': { status: 'completed' } }, node_summaries: { 'plan-approval': { decisions: [{ option: 'continue-to-build' }] } } }, engine);
  assert.equal(written.code, 1);
  assert.match(written.stderr, /^state-gate-config-continued:/);
  assert.equal(bytes(run), before);
});

// A gate with several continues, each setting the gate's values, passes by
// itself only on the continue a closing step's `recommends` names, never the
// engine's own fallback. The definition's `driven_auto_continue` lists it for
// a run under a driver that suspends, recorded `by: workflow`; in a terminal
// only the project's `auto_continue` passes it, recorded `by: config`. A
// marking gate and an `always_ask` gate never pass by themselves.

const LISTED = [
  'name: listed-workflow',
  'version: 1',
  'display:',
  '  titles:',
  '    problem: "Frame the problem"',
  '    problem-approval: "Approve the scope"',
  '  headers:',
  '    problem-approval: "Scope"',
  '  option_labels:',
  '    problem-approval:',
  '      start-small: "Start with the core"',
  '      start-wide: "Take the whole scope"',
  'driven_auto_continue: [problem-approval]',
  'always_ask: [brief-approval]',
  'nodes:',
  '  problem:',
  '    uses: direct:problem',
  '    needs: []',
  '  problem-approval:',
  '    type: gate',
  '    needs: [problem]',
  '    ask: "Which scope should the work take?"',
  '    options:',
  '      start-small: {effect: continue, sets: {wide: false}}',
  '      start-wide: {effect: continue, sets: {wide: true}}',
  '      correct-scope: {effect: revise, reruns: problem}',
  '      stop-here: stop',
  '  alternatives:',
  '    uses: direct:alternatives',
  '    needs: [problem-approval]',
  '    outputs:',
  '      artifacts: {decision_areas: analysis/decision-areas.json}',
  '  sketches:',
  '    uses: direct:sketches',
  '    needs: [alternatives]',
  '  direction-approval:',
  '    type: gate',
  '    needs: [alternatives, sketches]',
  '    ask: "Which direction should the brief build on?"',
  '    options:',
  '      choose-direction: {effect: continue, marks: direction}',
  '      more-directions: {effect: revise, reruns: alternatives, turn: more}',
  '      stop-design: stop',
  '  brief:',
  '    uses: direct:brief',
  '    needs: [direction-approval]',
  '  brief-approval:',
  '    type: gate',
  '    needs: [brief]',
  '    ask: "Brief written. Hand it on?"',
  '    options:',
  '      hand-on: continue',
  '      change-brief: {effect: revise, reruns: brief}',
  '      stop-here: stop',
  '',
].join('\n');

const LISTED_PROSE = '# Listed workflow — node prose\n\n## `problem`\n\nFrame it.\n\n## `alternatives`\n\nWrite the areas.\n\n## `sketches`\n\nDraw them.\n\n## `brief`\n\nWrite it.\n';

const DISPATCH = { kind: 'dispatch', cwd: '/work' };

/** The listed workflow frozen into a scratch run, its definition beside the project's config. */
function listed(t, { config = null, orchestrator = {} } = {}) {
  const run = scratch(t, { type: 'listed-workflow', name: '2026-01-07-listed' });
  const dir = path.join(run.root, 'defs');
  fs.mkdirSync(dir, { recursive: true });
  const definition = path.join(dir, 'listed-workflow.yml');
  fs.writeFileSync(definition, LISTED);
  fs.writeFileSync(path.join(dir, 'listed-workflow.md'), LISTED_PROSE);
  if (config !== null) {
    fs.mkdirSync(path.join(run.root, '.maister'), { recursive: true });
    fs.writeFileSync(path.join(run.root, '.maister', 'config.yml'), config);
  }
  const { patch } = freezePatch({ definition, orchestrator: { ...orchestrator, options: { html_output: false } } });
  const result = call(['write-state', `--state=${run.state}`], patch, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(result.code, 0, result.stderr);
  return { run, result };
}

/** The problem step completed with `summary`. */
function framed(run, summary = {}) {
  const written = send(run, { nodes: { problem: { status: 'completed' } }, node_summaries: { problem: { summary: 'Framed.', ...summary } } });
  assert.equal(written.code, 0, written.stderr);
}

const NAMED = { recommends: { option: 'start-small', reason: 'The request names one screen.' } };
const SCOPE_LINE = 'The scope checkpoint passed by itself: Start with the core, recommended with nothing open';

test('under a dispatch driver, a listed gate with several continues takes the continue a step recommends, by: workflow, its values stamped', t => {
  const { run } = listed(t, { orchestrator: { driver: DISPATCH } });
  assert.deepEqual(readState(run).orchestrator.options.workflow_config, { auto_continue: ['problem-approval'], by_default: ['problem-approval'] });
  framed(run, NAMED);
  const out = brief(run, 'problem-approval');
  assert.doesNotMatch(out, /^ask it:/m);
  assert.match(out, /^decided: problem-approval — start-small, by the workflow's default on a clean end/m);
  assert.ok(out.includes(`${SAY_TAKEN}${SCOPE_LINE}, so you were not asked.`), out);
  const state = readState(run);
  assert.equal(state.workflow.nodes['problem-approval'].status, 'completed');
  assert.deepEqual(state.workflow.nodes['problem-approval'].values, { wide: false });
  assert.equal(state.node_summaries['problem-approval'].headline, SCOPE_LINE);
  assert.deepEqual(state.node_summaries['problem-approval'].decisions.map(each => [each.option, each.by]), [['start-small', 'workflow']]);
  assert.equal(fs.existsSync(path.join(run.dir, 'gates', 'problem-approval.request.yml')), false);
});

test('under a dispatch driver, the listed gate is asked when a risk is open', t => {
  const { run } = listed(t, { orchestrator: { driver: DISPATCH } });
  framed(run, { ...NAMED, risks: [{ risk: 'Who signs off is not known.', tag: 'open', change: 'name the approver' }] });
  const out = brief(run, 'problem-approval');
  assert.doesNotMatch(out, /^decided:/m);
  assert.ok(out.includes(`${SAY_WHY}The workflow would continue by itself, but frame the problem left a risk open; the gate is asked as usual.`), out);
  assert.equal(readState(run).workflow.nodes['problem-approval'].status, 'pending');
});

test('under a dispatch driver, the listed gate is asked, with its reason, when no step recommends a continue', t => {
  const { run } = listed(t, { orchestrator: { driver: DISPATCH } });
  framed(run);
  const out = brief(run, 'problem-approval');
  assert.doesNotMatch(out, /^decided:/m);
  assert.ok(out.includes(`${SAY_WHY}The workflow would continue by itself, but no step recommended an outcome; the gate is asked as usual.`), out);
  assert.equal(readState(run).workflow.nodes['problem-approval'].status, 'pending');
});

test('in a terminal the listed gate is asked without config, and taken by: config with it', t => {
  const { run } = listed(t);
  assert.equal(readState(run).orchestrator.options.workflow_config, undefined);
  framed(run, NAMED);
  const asked = brief(run, 'problem-approval');
  assert.doesNotMatch(asked, /^decided:/m);
  assert.match(asked, ASKED);

  const { run: configured } = listed(t, { config: 'workflows:\n  listed-workflow:\n    auto_continue: [problem-approval]\n' });
  assert.deepEqual(readState(configured).orchestrator.options.workflow_config, { auto_continue: ['problem-approval'] });
  framed(configured, NAMED);
  const out = brief(configured, 'problem-approval');
  assert.match(out, /^decided: problem-approval — start-small, by the project's config \(workflows\.listed-workflow\.auto_continue\)/m);
  assert.ok(out.includes(`${SAY_TAKEN}${SCOPE_LINE}, so you were not asked.`), out);
  const state = readState(configured);
  assert.deepEqual(state.workflow.nodes['problem-approval'].values, { wide: false });
  assert.equal(state.node_summaries['problem-approval'].decisions[0].by, 'config');
});

test("a project's ask keeps the driven gate asked under a driver; a resumed run keeps what it froze", t => {
  const { run, result } = listed(t, { config: 'workflows:\n  listed-workflow:\n    ask: [problem-approval]\n', orchestrator: { driver: DISPATCH } });
  assert.doesNotMatch(result.stderr, /workflows-config/);
  assert.equal(readState(run).orchestrator.options.workflow_config, undefined);
  framed(run, NAMED);
  assert.doesNotMatch(brief(run, 'problem-approval'), /^decided:/m);

  const { run: kept } = listed(t, { orchestrator: { driver: DISPATCH } });
  fs.mkdirSync(path.join(kept.root, '.maister'), { recursive: true });
  fs.writeFileSync(path.join(kept.root, '.maister', 'config.yml'), 'workflows:\n  listed-workflow:\n    ask: [problem-approval]\n');
  const resumed = verb(['resume-check', `--state=${kept.state}`], undefined, { CLAUDE_PROJECT_DIR: kept.root });
  assert.equal(resumed.code, 0, resumed.stderr);
  framed(kept, NAMED);
  assert.match(brief(kept, 'problem-approval'), /^decided: problem-approval — start-small/m);
});

// Product design's scope checkpoint is the one gate of that workflow that may
// pass by itself: under a driver by the definition's driven list, in a terminal
// only when the project's config lists it. The first look's width the scope
// step takes without asking is a `by: run` fact, never an answer by default,
// so it never keeps the scope from passing; the step reads the frozen list
// from its brief's `passes by itself:` line.

const PRODUCT_DESIGN = path.join(ROOT, 'plugins/maister/skills/workflow-engine/workflows/product-design.yml');

/** Product design frozen into a scratch run, under `driver` when one is named, beside the project's `config`. */
function designed(t, { config = null, driver = null } = {}) {
  const run = scratch(t, { type: 'product-design', name: '2026-12-15-scope' });
  if (config !== null) {
    fs.mkdirSync(path.join(run.root, '.maister'), { recursive: true });
    fs.writeFileSync(path.join(run.root, '.maister', 'config.yml'), config);
  }
  const { patch } = freezePatch({
    definition: PRODUCT_DESIGN,
    inputs: { task_description: 'Share a calendar with guests' },
    orchestrator: { ...(driver ? { driver } : {}), options: { html_output: false } },
  });
  const result = call(['write-state', `--state=${run.state}`], patch, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(result.code, 0, result.stderr);
  return run;
}

/** The width the scope step takes without asking: the value, and the fact naming what settles it. */
const LET_IT_DECIDE = { decision: 'First look: let it decide', by: 'run', rationale: 'No width was given, so it is left to decide.' };

/** The scope step and the problem closed, nothing left open, the problem recording `withSpec`. */
function scoped(run, { withSpec = true, width = LET_IT_DECIDE, value = 'decide' } = {}) {
  const intake = send(run, delegating({
    nodes: { intake: { status: 'completed', values: { draws: true, first_look: value } } },
    node_summaries: { intake: { summary: 'A calendar screen to share; the first look is left to decide, as no width was given.', decisions: [width], absent: { research_context: 'No research task was named.', work_context: 'No context pack was named, or it could not be read.' } } },
  }, run));
  assert.equal(intake.code, 0, intake.stderr);
  const problem = send(run, { nodes: { problem: { status: 'completed', values: { with_spec: withSpec } } }, node_summaries: { problem: { summary: 'Guests cannot see free times; several screens and rules, so a feature specification is written.' } } });
  assert.equal(problem.code, 0, problem.stderr);
}

test('product design: under a dispatch driver the scope passes by itself on its one continue, the width a by: run fact, with_spec the problem\'s own', t => {
  const run = designed(t, { driver: DISPATCH });
  assert.deepEqual(readState(run).orchestrator.options.workflow_config, { auto_continue: ['problem-approval'], by_default: ['problem-approval'] });
  assert.ok(brief(run, 'intake').split('\n').includes('passes by itself: problem-approval'));
  scoped(run);
  const out = brief(run, 'problem-approval');
  assert.match(out, /^decided: problem-approval — approve-problem, by the workflow's default on a clean end/m);
  assert.ok(out.includes('The problem approved: it ended clean, so you were not asked.'), out);
  const state = readState(run);
  assert.equal(state.workflow.nodes['problem-approval'].status, 'completed');
  assert.equal(state.workflow.nodes['problem-approval'].values, undefined);
  assert.equal(state.workflow.nodes.problem.values.with_spec, true);
  assert.equal(state.workflow.nodes.intake.values.first_look, 'decide');
  assert.deepEqual(state.node_summaries.intake.decisions.map(each => each.by), ['run']);
  // The direction and brief checkpoints are never frozen to pass.
  assert.ok(!state.orchestrator.options.workflow_config.auto_continue.includes('direction-approval'));
  assert.ok(!state.orchestrator.options.workflow_config.auto_continue.includes('brief-approval'));
});

test('product design: in a terminal the scope step\'s brief says the scope passes by itself only when the project lists it', t => {
  const plain = designed(t);
  assert.equal(readState(plain).orchestrator.options.workflow_config, undefined);
  assert.ok(!brief(plain, 'intake').split('\n').includes('passes by itself: problem-approval'), 'without the config line the width is asked');
  scoped(plain);
  assert.doesNotMatch(brief(plain, 'problem-approval'), /^decided:/m);

  const listed = designed(t, { config: 'workflows:\n  product-design:\n    auto_continue: [problem-approval]\n' });
  assert.ok(brief(listed, 'intake').split('\n').includes('passes by itself: problem-approval'), 'no width question: let it decide stands');
  scoped(listed);
  const out = brief(listed, 'problem-approval');
  assert.match(out, /^decided: problem-approval — approve-problem, by the project's config/m);
  assert.equal(readState(listed).node_summaries['problem-approval'].decisions[0].by, 'config');
});

test('product design: a driven run whose project keeps the scope asked takes the width as a by: run fact and asks the scope', t => {
  const run = designed(t, { driver: DISPATCH, config: 'workflows:\n  product-design:\n    ask: [problem-approval]\n' });
  assert.ok(!brief(run, 'intake').split('\n').includes('passes by itself: problem-approval'));
  scoped(run);
  assert.doesNotMatch(brief(run, 'problem-approval'), /^decided:/m);
  assert.equal(readState(run).workflow.nodes['problem-approval'].status, 'pending');
  assert.equal(readState(run).workflow.nodes.intake.values.first_look, 'decide');
});

test('product design: a scope correction naming a width sets it, recorded by: operator in a terminal', t => {
  const run = designed(t);
  scoped(run);
  const revised = call(['gate-revise', `--state=${run.state}`, '--node=problem-approval', '--option=correct-scope'], { note: 'Two or three directions, please' });
  assert.equal(revised.code, 0, revised.stderr);
  scoped(run, {
    value: 'few',
    width: { decision: 'First look: two or three directions', by: 'operator', rationale: 'The scope correction names two or three directions.' },
  });
  const state = readState(run);
  assert.equal(state.workflow.nodes.intake.values.first_look, 'few');
  const width = state.node_summaries.intake.decisions.find(each => each.decision.startsWith('First look'));
  assert.equal(width.by, 'operator');
});

const UNLISTED = 'Git could not list which files changed (index file smaller than expected), so the check may have missed some.';

/** A run whose plan step ran a check that git gave no files to; with `issues` it also ended without its verdict. */
function blind(t, issues = []) {
  const { run } = frozen(t);
  walkTo(run, ['plan']);
  assert.equal(send(run, { nodes: { plan: { status: 'running' } }, verification_context: { node: 'plan', cycle: 1, suite_run: 'passed', issues_found: issues } }).code, 0);
  fs.mkdirSync(path.join(run.dir, 'verification'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, 'verification/review-brief-1.json'), JSON.stringify({ mode: 'full', unlisted: 'index file smaller than expected' }));
  planned(run);
  return run;
}
const asks = (run, node) => {
  const out = call(['gate-brief', `--state=${run.state}`, `--node=${node}`, '--json', '--picker=rich']);
  assert.equal(out.code, 0, out.stderr);
  return JSON.parse(out.stdout).question;
};

test('a check\'s note does not hold a listed gate: it is printed as the gate passes, and the next question says it once', t => {
  const run = blind(t);
  const out = brief(run, 'plan-approval');
  assert.match(out, /^decided: plan-approval — continue-to-build/m);
  assert.ok(out.includes(`${SAY_TAKEN}${LINE}, so you were not asked. ${UNLISTED}`), out);
  walkTo(run, ['build']);
  assert.equal(send(run, { nodes: { build: { status: 'completed' } }, node_summaries: { build: { summary: 'Built.' } } }).code, 0);
  assert.equal(asks(run, 'route').split(UNLISTED).length, 2, asks(run, 'route'));
});

test('a check\'s note a person was asked with is not said again at the next question', t => {
  const run = blind(t);
  assert.ok(asks(run, 'plan-approval').includes(UNLISTED));
  assert.equal(send(run, { nodes: { 'plan-approval': { status: 'completed' } }, node_summaries: { 'plan-approval': { decisions: [{ decision: 'Continue', by: 'operator', option: 'continue-to-build', answered_by: 'tester' }] } } }).code, 0);
  walkTo(run, ['build']);
  assert.equal(send(run, { nodes: { build: { status: 'completed' } }, node_summaries: { build: { summary: 'Built.' } } }).code, 0);
  assert.ok(!asks(run, 'route').includes('Git could not list'));
});

test('two checks that git gave no files to are said in one line of the next question', t => {
  const run = blind(t);
  brief(run, 'plan-approval');
  walkTo(run, ['build']);
  assert.equal(send(run, { nodes: { build: { status: 'running' } }, verification_context: { node: 'build', cycle: 2, suite_run: 'passed', issues_found: [] } }).code, 0);
  fs.writeFileSync(path.join(run.dir, 'verification/review-brief-2.json'), JSON.stringify({ mode: 'full', unlisted: 'index file smaller than expected' }));
  assert.equal(send(run, { nodes: { build: { status: 'completed' } }, node_summaries: { build: { summary: 'Built.' } } }).code, 0);
  assert.equal(readState(run).node_summaries.build.check_notes.length, 1);
  assert.equal(asks(run, 'route').split(UNLISTED).length, 2, asks(run, 'route'));
});

test('a check that ended without its verdict, with an issue open, holds a listed gate', t => {
  const run = blind(t, [{ id: 1, severity: 'info', source: 'code_risk', description: 'The list is slow', fixable: true, risky: false, fixed: false }]);
  const out = brief(run, 'plan-approval');
  assert.doesNotMatch(out, /^decided:/m);
  assert.ok(out.includes("The project's config would continue, but the check ended without its verdict; it had recorded 1 open issue: The list is slow; the gate is asked as usual."), out);
});
