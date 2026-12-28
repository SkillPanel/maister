import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ENGINE, ENGINE_DIR, FIXTURES, briefOf, freeze, freezePatch, lastLine, legacyMirror, readState, run as runScript, scratch, scratchPlugin, sharedPlugin, sibling, verb, delegating, write as writeState } from '../helpers.mjs';
import { shellPath } from '../../plugins/maister/lib/shell-path.mjs';
import { flow, scalar } from '../../plugins/maister/lib/canonical.mjs';
import { DESCRIPTION_MAX, QUESTION_MAX } from '../../plugins/maister/skills/workflow-engine/scripts/lib/checkpoint.mjs';

/** The glance a rich picker's question carries, as lines: every line before the ask, which is last. */
const glanceOf = shown => shown.question.split('\n').slice(0, -1);

/** The ask a rich picker's question closes on: its last line. */
const askOf = shown => shown.question.split('\n').at(-1);
import { pageCurrent } from '../../plugins/maister/skills/workflow-engine/scripts/lib/pages.mjs';
import { ASK_RECORD, NOTE_LINE, NO_OPTIONS_LINE, QUESTION_LINE } from '../../plugins/maister/skills/workflow-engine/scripts/lib/ask-record.mjs';

// A built-in step that declares delegates completes only with them listed;
// every write here sends them as a session that dispatched them would.
const write = (run, patch) => writeState(run, delegating(patch));

// `gate-brief` renders what the operator reads at a gate — the closing node's
// summary, the node that will actually run next and the recommended option —
// from the state and the frozen graph, so that no gate depends on the model
// composing a summary it may keep to itself. The plain form is what the
// operator reads in session; `--json` is the picker built on it; `--oneline` is
// the driven form, the closing text alone.

const DEVELOPMENT = path.join(ENGINE_DIR, 'workflows/development.yml');
const MIGRATION = path.join(ENGINE_DIR, 'workflows/migration.yml');

const SUMMARY = {
  status: 'completed',
  summary: 'Two gaps found in the parser.',
  decisions: [{ decision: 'Patch the tokenizer', rationale: 'smallest change' }],
  risks: ['The fixture corpus is thin'],
  artifacts: [{ path: 'analysis/report.md', label: 'Report', html: null }],
};

/**
 * The plain brief, its stdout read without the trailing `rules:` pointer: the
 * pointer is appended after the renderer returns and sits outside the brief's
 * budget, so every check here — bytes, last line, length — is on the brief
 * itself. `rules-pointer.test.mjs` pins the pointer.
 */
function brief(run, node) {
  const result = verb(['gate-brief', `--state=${run.state}`, `--node=${node}`]);
  return { ...result, stdout: briefOf(result.stdout) };
}

function oneline(run, node) {
  return verb(['gate-brief', `--state=${run.state}`, `--node=${node}`, '--oneline']);
}

/** The picker `--json` returns, parsed; the exit code beside it. */
function picker(run, node) {
  const result = verb(['gate-brief', `--state=${run.state}`, `--node=${node}`, '--json']);
  return { code: result.code, stderr: result.stderr, ...JSON.parse(result.stdout) };
}

/** The graph hash a run froze. */
function readGraphHash(run) {
  return fs.readFileSync(run.state, 'utf8').match(/graph_hash: "?(sha256:[0-9a-f]+)"?/)[1];
}

/** The option the picker recommends: always its first. */
function recommendedOf(run, node) {
  const { options } = picker(run, node);
  assert.equal(options.filter(option => option.recommended).length, 1);
  assert.equal(options[0].recommended, true);
  return options[0].id;
}

/** The picker shows a question of about 2,000 characters; the brief keeps inside this. */
const BUDGET = 1600;

/** Point the frozen run at a definition that no longer exists anywhere. */
function loseDefinition(run) {
  const text = fs.readFileSync(run.state, 'utf8')
    .replace(/^  source: .*$/m, '  source: gone/nowhere.yml')
    .replace(/^  name: .*$/m, '  name: gone-workflow');
  fs.writeFileSync(run.state, text);
}

/**
 * Drop every node's recorded `needs`, the state a freeze leaves when it could
 * not prove the graph it was sent — the freeze otherwise fills them itself.
 */
function forgetNeeds(run) {
  fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replace(/, needs: \[[^\]]*\]/g, ''));
}

/** A sample run paused at `approval`, its closing node's summary recorded. */
function atApproval(t, summary = SUMMARY) {
  const run = scratch(t);
  freeze(run);
  write(run, { nodes: { analysis: { status: 'completed' } }, ...(summary ? { node_summaries: { analysis: summary } } : {}) });
  return run;
}

/**
 * A development run paused at `verification-approval`: every node before the
 * gate ended, the verification-options values recorded as given, and the
 * verification summary in place. The gate decides the browser checks: one
 * continue runs them, the other goes past them.
 */
function atVerificationApproval(t, values) {
  const run = scratch(t);
  const graph = freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Fix the parser' } });
  const nodes = {};
  for (const node of graph.nodes) {
    if (node.id === 'verification-approval') break;
    nodes[node.id] = { status: 'completed' };
  }
  if (values) nodes['verification-options'] = { status: 'completed', values };
  write(run, { nodes, node_summaries: { verification: { ...SUMMARY, summary: 'Verification passed with 2 warnings.' } }, verification_context: SUITE_RAN });
  return { run, graph };
}

/**
 * The verification loop's record of a cycle whose full test suite ran: a gate
 * after verification recommends no way on without one (`suite-run.test.mjs`).
 */
const SUITE_RAN = { node: 'verification', attempt: 1, suite_run: 'passed' };

const continueOf = (graph, id) => {
  const gate = graph.nodes.find(node => node.id === id);
  return Object.keys(gate.options).find(option => {
    const effect = gate.options[option];
    return (typeof effect === 'string' ? effect : effect.effect) === 'continue';
  });
};

test('gate-brief: renders the closing summary, its decisions and risks, the next node and the dashboard, with no recommendation', t => {
  const run = atApproval(t);
  const result = brief(run, 'approval');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.equal(result.stdout, [
    'Two gaps found in the parser.',
    'Decisions:',
    '- Patch the tokenizer',
    'Risks:',
    '- The fixture corpus is thin',
    'Next: Implementation',
    '',
  ].join('\n'));
  assert.doesNotMatch(result.stdout, /Recommended|Run: |Review: |Dashboard:|file:\/\//, 'the registered report is not on disk, so nothing is named to review, and the dashboard is never named');
});

test('gate-brief --json: the question closes on the ask; the options are labelled, recommended first, each keeping its id', t => {
  const run = atApproval(t);
  const result = picker(run, 'approval');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.ok, true);
  // The ask named a destination; the question names where the run actually goes.
  assert.equal(askOf(result), 'Approve the scope?');
  assert.doesNotMatch(result.question, /Dashboard|file:\/\//, 'no dashboard path');
  // The sample titles its closing node "Scope analysis", which does not fit a
  // chip; the gate's own title "Approve the scope" gives its leading whole
  // words, the small word they end on dropped.
  assert.equal(result.header, 'Approve');
  assert.deepEqual(result.options, [
    // A bare "Continue" is completed with where the run goes, as the ask is.
    // Each option says what the answer leads to, never the next step's title.
    { id: 'continue', label: 'Continue to implementation (Recommended)', description: 'Approves this and goes on.', recommended: true },
    { id: 'stop-here', label: 'Stop here', description: 'Ends the run here. Kept: the dashboard. Not run: 2 later phases.', recommended: false },
    { id: 'more-details', label: 'More details', recommended: false, details: true, description: 'Asks this again with the full brief in the question. Nothing is recorded.' },
  ]);
  assert.equal(result.picker, 'rich', 'rich is the profile when none is named');
  assert.equal(result.details, 'option');
  assert.equal(result.brief, undefined, 'no brief is printed above the picker');
});

test('gate-brief --json: in-node answers recorded without as_recommended read as all as recommended when each took the recommended answer', t => {
  const answers = ['a', 'b', 'c'].map(id => ({ decision: `${id}: Yes`, by: 'operator', question_id: id, question: 'Proceed?', answer: 'Yes', recommended: 'Yes' }));
  const run = atApproval(t, { ...SUMMARY, decisions: answers });
  const glance = glanceOf(picker(run, 'approval'));
  assert.equal(glance.at(-1), 'You made 3 choices, all as recommended.');
});

test('gate-brief --json: carries the full brief as more_details, every item whole and the risks grouped by tag', t => {
  const result = picker(atReview(t, { review: { decisions: ['Kept the glossary: new operators asked for it'] } }), 'review-approval');
  assert.equal(result.summaries, undefined, 'no material to compose a message from');
  const details = result.more_details;
  for (const text of ['Reviewed the draft.', 'Drafted the guide.', 'Kept the glossary: new operators asked for it', 'Wrote it for new operators']) {
    assert.ok(details.includes(text), `${text} in ${details}`);
  }
  assert.match(details, /\*\*Open\*\*\n- Section 2 contradicts the summary\n- The intro repeats the title/);
});

test('gate-brief --json: the glance keeps the risks, a stop first, ahead of the decisions; a stop risk focuses Stop', t => {
  const run = atReview(t, {
    draft: { decisions: ['D1 first.', 'D2 second.', 'D3 third.', 'D4 fourth.'], risks: ['R1 first.', 'R2 second.'] },
    review: { risks: ['R3 third.', 'recommend stop: the guide documents a removed command'] },
  });
  const result = picker(run, 'review-approval');
  const [stop] = result.options;
  assert.equal(stop.recommended, true);
  assert.match(stop.description, /^Why stop: The guide documents a removed command\. /);
  const glance = glanceOf(result).join('\n');
  assert.deepEqual(glance.split('\n'), [
    'Done: Reviewed the draft.',
    'Next: Publish',
    'Open risks (+1 more under More details):',
    '- Recommends stopping: the guide documents a removed command',
    '- R3 third.',
    '- R1 first.',
    'Decided by the run (+1 more under More details):',
    '- D1 first. — draft',
    '- D2 second. — draft',
    '- D3 third. — draft',
  ], 'the risks past three and the decisions past three are counted');
  assert.ok(result.question.length <= QUESTION_MAX);
});

test('gate-brief --json: a refusal carries no material', t => {
  const result = picker(atApproval(t, null), 'approval');
  assert.equal(result.ok, false);
  assert.equal(result.more_details, undefined);
  assert.equal(result.question, undefined);
});

test('gate-brief --json: a stop recommendation moves the stop option first', t => {
  const run = atApproval(t, { ...SUMMARY, risks: ['recommend stop: nothing in the verdict is fixable'] });
  const { options } = picker(run, 'approval');
  assert.deepEqual(options.map(option => [option.id, option.recommended]), [['stop-here', true], ['continue', false], ['more-details', false]]);
});

test('gate-brief --json: a built-in gate reads its labels and header from the definition, and records by id', t => {
  const { run } = atVerificationApproval(t, { user_docs_enabled: true });
  const result = picker(run, 'verification-approval');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.header, 'Verification');
  assert.deepEqual(result.options.map(option => [option.id, option.label]), [
    ['continue-to-browser-checks', 'Continue to the browser checks (Recommended)'],
    ['continue-past-verification', 'Continue without browser checks'],
    ['fix-findings', 'Fix the findings first'],
    ['stop-development', 'Stop here'],
  ]);
  assert.equal(result.details, 'typed', 'four options of its own fill the picker');
  // The definition's outcome sentences, never the step a continue runs or skips.
  assert.equal(result.options[0].description, 'Accepts these results and has the change tried in a browser.');
  assert.match(result.question, /^Next \(continue to the browser checks\): Browser checks$/m);
  assert.equal(result.options[1].description, 'Accepts these results without trying the change in a browser.');
  assert.match(result.question, /^Next \(continue without browser checks\): User documentation \(skipping Browser checks\)$/m);
});

test('gate-brief --json: an overlay relabels an option and sets the header, and neither moves the frozen graph', t => {
  const overlay = developmentOverlay(t, [
    'display:',
    '  option_labels:',
    '    verification-approval:',
    '      continue-past-verification: "Ship it"',
    '  headers:',
    '    verification-approval: "Checks"',
  ]);
  const plain = atOverlaidVerificationApproval(t, [], { verification: VERIFIED });
  const run = atOverlaidVerificationApproval(t, [overlay], { verification: VERIFIED });
  assert.equal(readGraphHash(run), readGraphHash(plain));
  const result = picker(run, 'verification-approval');
  assert.equal(result.header, 'Checks');
  assert.deepEqual(result.options.map(option => [option.id, option.label]), [
    ['continue-to-browser-checks', 'Continue to the browser checks (Recommended)'],
    ['continue-past-verification', 'Ship it'],
    ['fix-findings', 'Fix the findings first'],
    ['stop-development', 'Stop here'],
  ]);
});

test('gate-brief --json: a gate without labels shows its option ids in sentence case', t => {
  const run = scratch(t);
  const definition = path.join(run.root, 'bare.yml');
  fs.writeFileSync(definition, [
    'name: development', 'version: 1', 'nodes:',
    '  analysis: {uses: "direct:analysis", needs: []}',
    '  approval:', '    type: gate', '    needs: [analysis]', '    ask: "Done?"',
    '    options: {continue-past-analysis: continue, stop-development: stop}', '',
  ].join('\n'));
  fs.writeFileSync(path.join(run.root, 'bare.md'), '# Bare workflow — node prose\n\n## `analysis`\n\nWrite the report.\n');
  freeze(run, { definition });
  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: SUMMARY } });
  const result = picker(run, 'approval');
  assert.equal(result.header, 'Analysis');
  assert.deepEqual(result.options.map(option => option.label), ['Continue past analysis (Recommended)', 'Stop development', 'More details']);
});

test('gate-brief --json: a refusal is the same JSON with ok false, exit 1', t => {
  const result = picker(atApproval(t, null), 'approval');
  assert.equal(result.code, 1);
  assert.equal(result.ok, false);
  assert.equal(result.errors[0].code, 'gate-brief-no-summary');
});

test('gate-brief: --json and --oneline together are refused', t => {
  const run = atApproval(t);
  for (const pair of [['--json', '--oneline'], ['--checkpoint', '--request'], ['--json', '--checkpoint']]) {
    const result = verb(['gate-brief', `--state=${run.state}`, '--node=approval', ...pair]);
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /one form at most/);
  }
});

test('gate-brief: writes no state, only the panel beside it', t => {
  const run = atApproval(t);
  const before = fs.readFileSync(run.state, 'utf8');
  const listing = fs.readdirSync(run.dir).sort();
  const panel = path.join(run.dir, 'display/next.json');
  assert.equal(fs.existsSync(panel), false);
  brief(run, 'approval');
  assert.equal(fs.readFileSync(run.state, 'utf8'), before);
  assert.deepEqual(fs.readdirSync(run.dir).sort(), listing);
  assert.equal(JSON.parse(fs.readFileSync(panel, 'utf8')).node, 'approval');
});

test('gate-brief: a false guard skips its stretch, and each continue\'s Next line names the node that actually runs', t => {
  const { run, graph } = atVerificationApproval(t, { user_docs_enabled: true });
  const result = brief(run, 'verification-approval');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^Next \(continue without browser checks\): User documentation \(skipping Browser checks\)$/m);
  assert.match(result.stdout, /^Next \(continue to the browser checks\): Browser checks$/m);
  assert.equal(recommendedOf(run, 'verification-approval'), 'continue-to-browser-checks');
  assert.match(result.stdout, /^Verification passed with 2 warnings\.$/m);
  // The driven summary carries no Next line; the request's checkpoint keeps where each continue lands and what it skips.
  assert.doesNotMatch(oneline(run, 'verification-approval').stdout, /Next/);
  const past = checkpointOf(run, 'verification-approval').options.find(option => option.id === 'continue-past-verification');
  assert.equal(past.next.node, 'user-docs');
  assert.deepEqual(past.next.skipped.map(each => each.node), ['e2e-verification'], 'the checkpoint keeps the skipped list');
});

test('gate-brief: with every optional stretch off, the Next line lands on finalization', t => {
  const { run } = atVerificationApproval(t, { user_docs_enabled: false });
  const result = brief(run, 'verification-approval');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^Next \(continue without browser checks\): Finishing up \(skipping Browser checks and User documentation\)$/m);
});

test('gate-brief: an unguarded next node carries no skipped list', t => {
  const { run } = atVerificationApproval(t, { user_docs_enabled: true });
  assert.match(brief(run, 'verification-approval').stdout, /^Next \(continue to the browser checks\): Browser checks$/m);
});

test('gate-brief: the verification node\'s recommends decides which continue is recommended, with its reason', t => {
  const run = scratch(t);
  const graph = freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Fix the parser' } });
  const nodes = {};
  for (const node of graph.nodes) {
    if (node.id === 'verification-approval') break;
    nodes[node.id] = { status: 'completed' };
  }
  nodes['verification-options'] = { status: 'completed', values: { user_docs_enabled: false } };
  const reason = 'The change adds a page; driving it in a browser catches what the reviews cannot';
  write(run, { nodes, node_summaries: { verification: { ...SUMMARY, recommends: { option: 'continue-to-browser-checks', reason } } }, verification_context: SUITE_RAN });
  assert.equal(recommendedOf(run, 'verification-approval'), 'continue-to-browser-checks');
  const result = picker(run, 'verification-approval');
  assert.equal(result.options[0].id, 'continue-to-browser-checks');
  assert.equal(result.options[0].label, 'Continue to the browser checks (Recommended)');
  assert.equal(result.options[0].description, `Accepts these results and has the change tried in a browser. ${reason}.`);
});

test('gate-brief: without recommends the continue that turns the step on is recommended, wherever its id sorts', t => {
  const run = scratch(t);
  const graph = freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Fix the parser' } });
  const nodes = {};
  for (const node of graph.nodes) {
    if (node.id === 'verification-approval') break;
    nodes[node.id] = { status: 'completed' };
  }
  nodes['verification-options'] = { status: 'completed', values: { user_docs_enabled: false } };
  write(run, { nodes, node_summaries: { verification: SUMMARY }, verification_context: SUITE_RAN });
  // continue-past-verification sorts first and turns nothing on.
  assert.equal(recommendedOf(run, 'verification-approval'), 'continue-to-browser-checks');
});

test('gate-brief: a risk that recommends stopping makes the stop option the recommended one', t => {
  const run = atApproval(t, { ...SUMMARY, risks: ['recommend stop: nothing in the verdict is fixable'] });
  assert.equal(recommendedOf(run, 'approval'), 'stop-here');
  // The driven summary names no recommendation; the request's options mark it.
  assert.doesNotMatch(oneline(run, 'approval').stdout, /Recommended/);
  assert.equal(checkpointOf(run, 'approval').recommended.option, 'stop-here');
});

test('gate-brief: the last gate of a run names the end of the run', t => {
  const run = scratch(t);
  const definition = path.join(run.root, 'tail.yml');
  fs.writeFileSync(definition, [
    'name: development', 'version: 1', 'nodes:',
    '  analysis: {uses: "direct:analysis", needs: []}',
    '  approval:', '    type: gate', '    needs: [analysis]', '    ask: "Done. Close the run?"',
    '    options: {close: continue, stop-here: stop}', '',
  ].join('\n'));
  // The prose companion a `direct:` node resolves against, shaped like the
  // sample fixture's: without it the definition does not resolve at all.
  fs.writeFileSync(path.join(run.root, 'tail.md'), '# Tail workflow — node prose\n\n## `analysis`\n\nWrite the report.\n');
  freeze(run, { definition });
  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: SUMMARY } });
  assert.match(brief(run, 'approval').stdout, /^Next: end of run$/m);
});

for (const [label, setup, node, code] of [
  ['no summary recorded for the closing node', t => atApproval(t, null), 'approval', 'gate-brief-no-summary'],
  ['a node that is not a gate', t => atApproval(t), 'analysis', 'gate-brief-not-a-gate'],
  ['a node the graph does not have', t => atApproval(t), 'nowhere', 'gate-brief-unknown-node'],
  ['a guard value the completed node never recorded', t => atVerificationApproval(t, null).run, 'verification-approval', 'gate-brief-value-missing'],
  ['a guard value the completed node recorded beside, never itself', t => atGapApproval(t, { has_reproducible_defect: false }), 'gap-approval', 'gate-brief-value-missing'],
]) {
  test(`refusal: ${label}`, t => {
    const run = setup(t);
    const result = brief(run, node);
    assert.equal(result.code, 1, `expected a refusal, got exit ${result.code}: ${result.stdout}`);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, new RegExp(code));
  });
}

test('refusal: the missing value is named with the patch that records it', t => {
  const { run } = atVerificationApproval(t, null);
  const result = brief(run, 'verification-approval');
  assert.match(result.stderr, /verification-options\.values\.user_docs_enabled/);
});

/** A development run paused at `gap-approval`, the gap analysis's values recorded as given. */
function atGapApproval(t, values) {
  const run = scratch(t);
  freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Fix the parser' } });
  write(run, {
    nodes: { intake: { status: 'completed' }, 'codebase-analysis': { status: 'completed' }, 'gap-analysis': { status: 'completed', values } },
    node_summaries: { 'gap-analysis': SUMMARY },
  });
  return run;
}

test('refusal: the value-missing patch re-sends the values already recorded beside the missing key', t => {
  const run = atGapApproval(t, { has_reproducible_defect: false });
  const result = brief(run, 'gap-approval');
  assert.equal(result.code, 1);
  assert.match(result.stderr, /^gate-brief-value-missing: /);
  assert.ok(result.stderr.includes('{"nodes":{"gap-analysis":{"values":{"has_reproducible_defect":false,"mockups_needed":<true|false>}}}}'), result.stderr);
});

// The ways on a drift warning names, whichever verb prints it.
const driftClause = run => ` — no verb re-freezes: put back ${readState(run).workflow.source} or start a new run; never revert a person's edit unasked`;

test('gate-brief: a definition changed since the freeze degrades the Next line and still exits 0', t => {
  const run = atApproval(t);
  const text = fs.readFileSync(run.state, 'utf8').replace(/graph_hash: "?sha256:[0-9a-f]+"?/, 'graph_hash: "sha256:' + '0'.repeat(64) + '"');
  fs.writeFileSync(run.state, text);
  const result = brief(run, 'approval');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^Two gaps found in the parser\.$/m);
  assert.match(result.stdout, /^Next: unknown — the definition changed since the freeze$/m);
  assert.equal(recommendedOf(run, 'approval'), 'continue');
  assert.match(result.stderr, /^warning: gate-brief-graph-drift/m);
  assert.ok(result.stderr.includes(driftClause(run)), 'the drift warning ends with the no-re-freeze clause');
});

test('gate-brief: --oneline folds the brief onto one flow-safe line', t => {
  const run = atApproval(t, { ...SUMMARY, summary: 'Two gaps found\n  in the "parser".' });
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--oneline']);
  assert.equal(result.code, 0, result.stderr);
  assert.ok(result.stdout.endsWith('\n'));
  const line = result.stdout.slice(0, -1);
  assert.doesNotMatch(line, /[\r\n"]/);
  // Each decision names who settled it and each risk what it is; the line is the closing text alone.
  assert.equal(line, "Two gaps found in the 'parser'. · Risks: open: The fixture corpus is thin"
    + ' · Decisions: run: Patch the tokenizer — smallest change');
  // Where the run goes and what is recommended stay in the request's checkpoint.
  const checkpoint = checkpointOf(run, 'approval');
  assert.equal(checkpoint.next.title, 'Implementation');
  assert.equal(checkpoint.recommended.option, 'continue');
  assert.doesNotThrow(() => scalar(line));
});

test('gate-brief: a summary left only in an older run\'s mirror is not read', t => {
  const run = scratch(t);
  freeze(run);
  write(run, {
    context: { risk_level: 'low' },
    nodes: { analysis: { status: 'completed' } },
    node_summaries: { analysis: { status: 'completed', summary: 'Scoped on the node.' } },
  });
  legacyMirror(run, [
    '    phase-1:',
    '      node: analysis',
    '      status: completed',
    '      summary: Scoped from the context block.',
  ]);
  const result = brief(run, 'approval');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^Scoped on the node\.$/m);
  assert.doesNotMatch(result.stdout, /Scoped from the context block/);
});

test('gate-brief: with no decisions and no risks the brief is the summary and Next', t => {
  const run = atApproval(t, { status: 'completed', summary: 'Nothing to decide.' });
  const result = brief(run, 'approval');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, ['Nothing to decide.', 'Next: Implementation', ''].join('\n'));
});

test('gate-brief: a skipped node\'s values read as false', t => {
  const run = scratch(t);
  const graph = freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Fix the parser' } });
  const nodes = {};
  for (const node of graph.nodes) {
    if (node.id === 'verification-approval') break;
    nodes[node.id] = { status: node.id === 'verification-options' ? 'skipped' : 'completed' };
  }
  write(run, { nodes, node_summaries: { verification: { status: 'completed', summary: 'Verified.' } } });
  const result = brief(run, 'verification-approval');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^Next \(continue without browser checks\): Finishing up \(skipping Browser checks and User documentation\)$/m);
});

test('gate-brief: an input the run never recorded takes the definition\'s default', t => {
  const run = scratch(t, { type: 'migration' });
  const graph = freeze(run, { definition: MIGRATION, inputs: { task_description: 'Move the config loader' } });
  const nodes = {};
  for (const node of graph.nodes) {
    if (node.id === 'verification-approval') break;
    nodes[node.id] = { status: 'completed' };
  }
  nodes.verification = { status: 'completed', values: { issues_to_resolve: false } };
  write(run, { nodes, node_summaries: { verification: { status: 'completed', summary: 'Compatible.' } } });
  const result = brief(run, 'verification-approval');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^Next: Finishing up \(skipping Issue resolution and Documentation\)$/m);
});

test('gate-brief: a negated guard is honoured, and a pending node outside the gate\'s downstream is never Next', t => {
  const run = scratch(t);
  const definition = path.join(run.root, 'negated.yml');
  fs.writeFileSync(definition, [
    'name: development', 'version: 1',
    'inputs:', '  quiet: {type: bool, required: false, default: false}',
    'nodes:',
    '  analysis: {uses: "direct:analysis", needs: []}',
    '  aside: {uses: "direct:aside", needs: []}',
    '  approval:', '    type: gate', '    needs: [analysis]', '    ask: "Analysis complete. Continue?"',
    '    options: {continue: continue, stop-here: stop}',
    '  report: {uses: "direct:report", needs: [approval], when: "!${inputs.quiet}"}',
    '  wrap-up: {uses: "direct:wrap-up", needs: [report]}', '',
  ].join('\n'));
  fs.writeFileSync(path.join(run.root, 'negated.md'), ['# Negated workflow — node prose', '',
    ...['analysis', 'aside', 'report', 'wrap-up'].flatMap(id => [`## \`${id}\``, '', 'Do the step.', '']),
  ].join('\n'));

  for (const [inputs, expected] of [[null, /^Next: Report$/m], [{ quiet: true }, /^Next: Wrap up \(skipping Report\)$/m]]) {
    const run_ = inputs ? scratch(t) : run;
    freeze(run_, { definition, inputs });
    write(run_, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: SUMMARY } });
    const result = brief(run_, 'approval');
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, expected);
  }
});

test('gate-brief: a downstream node blocked on a pending parallel branch is waited on, not the end of the run', t => {
  const run = scratch(t);
  const definition = path.join(run.root, 'parallel.yml');
  fs.writeFileSync(definition, [
    'name: development', 'version: 1', 'nodes:',
    '  analysis: {uses: "direct:analysis", needs: []}',
    '  aside: {uses: "direct:aside", needs: []}',
    '  approval:', '    type: gate', '    needs: [analysis]', '    ask: "Analysis complete. Continue?"',
    '    options: {continue: continue, stop-here: stop}',
    '  join: {uses: "direct:join", needs: [approval, aside]}', '',
  ].join('\n'));
  fs.writeFileSync(path.join(run.root, 'parallel.md'), ['# Parallel workflow — node prose', '',
    ...['analysis', 'aside', 'join'].flatMap(id => [`## \`${id}\``, '', 'Do the step.', '']),
  ].join('\n'));
  freeze(run, { definition });
  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: SUMMARY } });
  const result = brief(run, 'approval');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^Next: waiting on Aside$/m);
});

test('gate-brief: an unreadable definition with no frozen needs degrades to the nearest recorded summary', t => {
  const run = atApproval(t);
  loseDefinition(run);
  forgetNeeds(run);
  const result = brief(run, 'approval');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^Two gaps found in the parser\.$/m);
  assert.match(result.stdout, /^Next: unknown — /m);
  assert.doesNotMatch(oneline(run, 'approval').stdout, /Recommended|Next/, 'the driven summary is the closing text alone');
  assert.equal(checkpointOf(run, 'approval').recommended.option, 'the continue option', 'without the definition the recommendation names the role, not an id');
  assert.deepEqual(picker(run, 'approval').options, [], 'without the definition the picker names no option it cannot know');
  assert.match(result.stderr, /^warning: gate-brief-graph-drift/m);
  assert.ok(result.stderr.includes(driftClause(run)), 'the drift warning ends with the no-re-freeze clause');
  assert.match(result.stderr, /^warning: gate-brief-needs-unknown: .*analysis/m);
});

test('refusal: an unreadable definition and no summary anywhere names no write', t => {
  const run = atApproval(t, null);
  loseDefinition(run);
  forgetNeeds(run);
  const result = brief(run, 'approval');
  assert.equal(result.code, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /^gate-brief-no-graph: /);
  assert.match(result.stderr, /no state write fixes this/);
  assert.doesNotMatch(result.stderr, /report this message/);
  assert.match(result.stderr, /ask the gate with its ask: alone/);
  assert.match(result.stderr, /say nothing of this refusal to the person/);
});

/** `run` with the gate's frozen needs emptied: a checkpoint asked before any step it closes. */
function closingNoStep(run) {
  const text = fs.readFileSync(run.state, 'utf8');
  const frozen = text.replace(/^(\s+approval: \{[^}\n]*needs: )\[[^\]]*\]/m, '$1[]');
  assert.notEqual(frozen, text, 'the fixture records the gate\'s needs');
  fs.writeFileSync(run.state, frozen);
  return run;
}

test('gate-brief: a checkpoint whose needs name no step, with no summary before it, is briefed from an empty stretch', t => {
  const run = closingNoStep(atApproval(t, null));
  const result = brief(run, 'approval');
  assert.equal(result.code, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /gate-brief-no-graph|gate-brief-needs-unknown/);
  assert.doesNotMatch(result.stdout, /^Done: |Nothing to report yet/m, 'with no headline of its own it has no Done line');
  assert.match(result.stdout, /^Next: \S/m);
  assert.equal(oneline(run, 'approval').stdout, '\n', 'the driven summary is empty');
  assert.equal(checkpointOf(run, 'approval').recommended.option, 'continue', 'the continue is recommended, as at any gate no step names one for');

  const { options } = picker(run, 'approval');
  assert.deepEqual(options.filter(option => option.recommended).map(option => option.id), ['continue']);
});

test('gate-brief: the request of a checkpoint that closes no step carries one recommended option and a reason that claims no checked work', t => {
  const run = closingNoStep(atApproval(t, null));
  const printed = verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--request']);
  assert.equal(printed.code, 0, printed.stderr);
  const request = JSON.parse(printed.stdout);
  assert.deepEqual(request.options.filter(option => option.recommended).map(option => option.id), ['continue']);
  assert.ok(request.options.every(option => ['continue', 'revise', 'stop'].includes(option.effect)));
  const { checkpoint } = request.context;
  assert.equal(checkpoint.recommended.option, 'continue');
  assert.equal(checkpoint.recommended.reason, null, 'no work was checked and the definition gives no reason, so none is claimed');
  assert.equal(checkpoint.headline, null);
  assert.deepEqual(checkpoint.closed, []);
  assert.equal(request.context.summary, '');
});

test('refusal: a checkpoint that closes no step is refused only when its definition cannot be read, with nothing to offer', t => {
  const run = closingNoStep(atApproval(t, null));
  loseDefinition(run);
  const result = brief(run, 'approval');
  assert.equal(result.code, 1);
  assert.match(result.stderr, /^gate-brief-no-graph: this gate closes no step, no node before it carries a summary, and the definition that holds its options cannot be read/);
  assert.match(result.stderr, /ask the gate with its ask: alone/);
  const patch = JSON.parse(result.stderr.match(/(\{"node_summaries":.*\})$/m)[1]);
  const [risk] = patch.node_summaries.approval.risks;
  assert.equal(risk.tag, 'followup');
  assert.doesNotMatch(risk.risk, /gate-brief|no-graph|refus/);
});

test('refusal: no-graph names the followup risk that records it, and the writer takes it on the gate still to be asked', t => {
  const run = atApproval(t, null);
  loseDefinition(run);
  forgetNeeds(run);
  const result = brief(run, 'approval');
  assert.equal(result.code, 1);
  const patch = JSON.parse(result.stderr.match(/(\{"node_summaries":.*\})$/m)[1]);
  assert.deepEqual(Object.keys(patch.node_summaries), ['approval']);
  const [risk] = patch.node_summaries.approval.risks;
  assert.equal(risk.tag, 'followup');
  assert.doesNotMatch(risk.risk, /gate-brief|no-graph|refus/, 'the recorded risk is in the operator\'s words, never the code');

  writeState(run, patch);
  const state = readState(run);
  assert.deepEqual(state.node_summaries.approval.risks, [risk]);
  assert.equal(state.workflow.nodes.approval.status, 'pending',
    'recording the risk leaves the gate to be asked');
});

test('refusal: a drift warning is kept beside a no-summary refusal, the code first', t => {
  const run = atApproval(t, null);
  const text = fs.readFileSync(run.state, 'utf8').replace(/graph_hash: "?sha256:[0-9a-f]+"?/, 'graph_hash: "sha256:' + '0'.repeat(64) + '"');
  fs.writeFileSync(run.state, text);
  const result = brief(run, 'approval');
  assert.equal(result.code, 1);
  assert.match(result.stderr, /^gate-brief-no-summary: /);
  assert.match(result.stderr, /^warning: gate-brief-graph-drift/m);
  assert.ok(result.stderr.includes(driftClause(run)), 'the drift warning ends with the no-re-freeze clause');
});

test('refusal: the no-summary patch names the node that closed, not a placeholder', t => {
  const result = brief(atApproval(t, null), 'approval');
  assert.ok(result.stderr.includes('{"node_summaries":{"analysis":{"summary":"…"}}}'), result.stderr);
  assert.doesNotMatch(result.stderr, /<id>/);
});

test('gate-brief --oneline: the run directory and its dashboard ride on the request\'s checkpoint, not the summary', t => {
  const run = atApproval(t);
  assert.doesNotMatch(oneline(run, 'approval').stdout, /Run: |Dashboard: /);
  assert.deepEqual(checkpointOf(run, 'approval').run, { dir: run.dir, dashboard: path.join(run.dir, 'dashboard.html') });
});

test('gate-brief: without the viewer in the run directory the driven form names the run only, and both forms point at the state file', t => {
  const run = atApproval(t, LONG);
  fs.rmSync(path.join(run.dir, 'dashboard.html'), { force: true });
  const driven = oneline(run, 'approval');
  assert.equal(driven.code, 0, driven.stderr);
  // The driven summary names neither the run nor a place for the rest; the checkpoint names the run only.
  assert.doesNotMatch(driven.stdout, /Run: |Dashboard|dashboard|state file|\(\+\d+ more/);
  assert.deepEqual(checkpointOf(run, 'approval').run, { dir: run.dir, dashboard: null });
  const result = brief(run, 'approval');
  assert.doesNotMatch(result.stdout, /dashboard/);
  assert.match(result.stdout, /\(\+\d+ more in the run's state file\)/);
});

test('gate-brief --oneline: with html_output false the request\'s checkpoint names no dashboard', t => {
  const run = atApproval(t);
  write(run, { orchestrator: { options: { html_output: false } } });
  assert.doesNotMatch(oneline(run, 'approval').stdout, /Run: |Dashboard|html_output/);
  assert.deepEqual(checkpointOf(run, 'approval').run, { dir: run.dir, dashboard: null });
});

/** A summary, decisions and risks far larger than a picker shows. */
const LONG = {
  status: 'completed',
  summary: Array.from({ length: 60 }, (_, i) => `Sentence ${i} restates a decision carried forward from an earlier node.`).join(' '),
  decisions: Array.from({ length: 12 }, (_, i) => ({ decision: `Decision ${i} about the parser`, rationale: 'x'.repeat(120) })),
  risks: Array.from({ length: 10 }, (_, i) => `Risk ${i}: ${'y'.repeat(150)}`),
};

test('gate-brief: a long brief is trimmed inside the budget, its lists capped at three, and Next survives whole', t => {
  const run = atApproval(t, LONG);
  const result = brief(run, 'approval');
  assert.equal(result.code, 0, result.stderr);
  assert.ok(result.stdout.length <= BUDGET, `brief is ${result.stdout.length} characters`);
  const lines = result.stdout.split('\n');
  assert.deepEqual(lines.slice(-2), ['Next: Implementation', '']);
  assert.match(result.stdout, /^Sentence 0 restates/);
  assert.match(result.stdout, /^Decisions \(\+\d+ more in the dashboard\):\n- Decision 0 about the parser$/m);
  assert.match(result.stdout, /^Risks \(\+\d+ more in the dashboard\):\n- Risk 0: /m, 'a trimmed brief still shows its first risk');
});

test('gate-brief: a brief that fits still shows at most three decisions and three risks, pointing at the rest', t => {
  const run = atApproval(t, {
    status: 'completed',
    summary: 'Short.',
    decisions: ['One', 'Two', 'Three', 'Four', 'Five'],
    risks: ['Alpha', 'Beta', 'Gamma', 'recommend stop: Delta'],
  });
  assert.equal(brief(run, 'approval').stdout, [
    'Short.',
    'Decisions (+2 more in the dashboard):',
    '- One',
    '- Two',
    '- Three',
    'Risks (+1 more in the dashboard):',
    '- recommend stop: Delta',
    '- Alpha',
    '- Beta',
    'Next: Implementation',
    '',
  ].join('\n'));
});

test('gate-brief: a slug key leading a decision is dropped, and a prefix that carries meaning is kept', t => {
  const run = atApproval(t, {
    status: 'completed',
    summary: 'Short.',
    decisions: ['goods-currency-contract: document the currency', { id: 'rate_limit', decision: 'Keep the limit', rationale: 'no load data' }],
    risks: ['open: the fixture corpus is thin', 'defaulted: kept the old limit'],
  });
  const text = brief(run, 'approval').stdout;
  assert.match(text, /^Decisions:\n- document the currency\n- Keep the limit\n/m);
  assert.match(text, /^Risks:\n- open: the fixture corpus is thin\n- defaulted: kept the old limit$/m);
  assert.match(oneline(run, 'approval').stdout, /Decisions: run: document the currency/, 'every form reads the item the same way');
});

test('gate-brief: each item shows on a line of its own by its lead sentence, and the rest of it is left to the dashboard', t => {
  const run = atApproval(t, {
    status: 'completed',
    summary: 'Short.',
    decisions: [
      'Trips end on inactivity (1C). One rule fits a weekly shop and a top-up without asking which it is.',
      'Use a hosted backend, e.g. a managed one, for sync. Two developers cannot run a server.',
      { decision: 'Keep the limit', rationale: 'No load data says otherwise.' },
    ],
    risks: [
      'iPhone pocket shoppers may never get alerts. Web push on iOS needs the app on the home screen.',
      'A new list starts empty with "Nothing on the list yet." — nothing could remove the old items.',
      `open: ${Array(40).fill('word').join(' ')}`,
    ],
  });
  const text = brief(run, 'approval').stdout;
  const lines = text.split('\n');
  assert.deepEqual(lines.slice(0, 9), [
    'Short.',
    'Decisions:',
    '- Trips end on inactivity (1C).',
    '- Use a hosted backend, e.g. a managed one, for sync.',
    '- Keep the limit',
    'Risks:',
    '- iPhone pocket shoppers may never get alerts.',
    '- A new list starts empty with "Nothing on the list yet."',
    lines[8],
  ]);
  assert.match(lines[8], /^- open: (word )+word…$/, 'a sentence that never ends is cut at a word');
  assert.ok(lines[8].length <= '- '.length + 120, lines[8]);
  assert.doesNotMatch(text, /more in the dashboard/, 'a headline is never cut with a pointer of its own');
  assert.match(oneline(run, 'approval').stdout, /One rule fits a weekly shop/, 'the driven form keeps every item whole');
});

test('gate-brief: a summary cut lands after a stop inside closing quotes', t => {
  const summary = Array.from({ length: 150 }, (_, i) => `Step ${i} shows "Saved."`).join(' ');
  const run = atApproval(t, { ...LONG, summary, decisions: [], risks: [] });
  const first = brief(run, 'approval').stdout.split('\n')[0];
  assert.match(first, /"Saved\." … \(more in the dashboard\)$/, first);
});

test('gate-brief: a summary is cut at the end of a sentence and says the rest is in the dashboard', t => {
  const run = atApproval(t, { ...LONG, decisions: [], risks: [] });
  const first = brief(run, 'approval').stdout.split('\n')[0];
  const match = first.match(/^(.*) … \(more in the dashboard\)$/);
  assert.ok(match, first);
  assert.match(match[1], /node\.$/, 'the cut lands on a sentence end');
  assert.ok(LONG.summary.startsWith(match[1]));
});

test('gate-brief: --oneline keeps the same budget and adds no tail', t => {
  const run = atApproval(t, LONG);
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--oneline']);
  assert.equal(result.code, 0, result.stderr);
  assert.ok(result.stdout.length <= BUDGET, `brief is ${result.stdout.length} characters`);
  assert.doesNotMatch(result.stdout, /Next: |Recommended: |Run: /, result.stdout);
  assert.ok(result.stdout.startsWith('Sentence 0 restates'), 'the budget goes to the closing text');
  assert.doesNotMatch(result.stdout.slice(0, -1), /[\r\n"]/);
  assert.doesNotThrow(() => scalar(result.stdout.slice(0, -1)));
});

/** The run line's own length for a run directory of `length` characters. */
const runLineLength = length => 'Run: '.length + length + ' · Dashboard: '.length + length + '/dashboard.html'.length;

test('gate-brief: a summary cut inside an emoji never splits the pair', t => {
  for (const lead of ['', 'a']) {
    const run = atApproval(t, { ...LONG, summary: `${lead}${'\u{1F600}'.repeat(1200)}` });
    const result = brief(run, 'approval');
    assert.equal(result.code, 0, result.stderr);
    // A lone surrogate reaches stdout as U+FFFD.
    assert.doesNotMatch(result.stdout, /\uFFFD|[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  }
});

test('gate-brief --oneline: a cut removes only what follows the last whole sentence, and reports nothing', t => {
  const run = atApproval(t, { ...LONG, decisions: [], risks: [] });
  const kept = oneline(run, 'approval').stdout.trimEnd();
  assert.doesNotMatch(kept, /more characters|see the dashboard|…/);
  assert.ok(LONG.summary.startsWith(kept), kept);
  assert.match(LONG.summary.slice(kept.length), /^ Sentence \d+ /, 'what was removed starts at a sentence');
});

test('gate-brief: a stop recommendation keeps its risk in view however many risks are trimmed', t => {
  const risks = [...LONG.risks, ...LONG.risks, 'recommend stop: the build is red'];
  const run = atApproval(t, { ...LONG, risks });
  const result = brief(run, 'approval');
  assert.ok(result.stdout.length <= BUDGET, `brief is ${result.stdout.length} characters`);
  assert.equal(recommendedOf(run, 'approval'), 'stop-here');
  assert.match(result.stdout, /^Risks[^\n]*:\n- recommend stop: the build is red$/m, 'the reason for the recommendation is shown');
  const driven = oneline(run, 'approval').stdout;
  assert.ok(driven.length <= BUDGET);
  assert.match(driven, /Risks: stop: the build is red/);
});

test('gate-brief: with html_output false a trimmed brief points at the state file', t => {
  const run = atApproval(t, LONG);
  write(run, { orchestrator: { options: { html_output: false } } });
  const result = brief(run, 'approval');
  assert.doesNotMatch(result.stdout, /dashboard/);
  assert.match(result.stdout, /\(\+\d+ more in the run's state file\)/);
  assert.doesNotMatch(oneline(run, 'approval').stdout, /\(\+\d+ more|state file/, 'the driven summary leaves no pointer');
});

test('gate-brief --oneline: a run directory long enough to fill the budget takes none of the summary\'s room', t => {
  // A run directory long enough that the old closing lines — Next,
  // Recommended and the run line — would have left about twenty characters
  // for everything else. The length sits in the
  // project's own path, above .maister, so the run is still in a run folder.
  const rootLength = path.join(os.tmpdir(), 'maister-engine-XXXXXX').length;
  const fixed = 'Next: Implementation\nRecommended: continue\n'.length + 1;
  const dirLength = Math.floor((BUDGET - 20 - fixed - runLineLength(0)) / 2);
  const left = dirLength - rootLength - '/.maister/tasks/development/'.length;
  const name = `2026-01-05-${'n'.repeat(Math.min(200, left) - 11)}`;
  const upperLength = left - name.length - 1;
  const segments = [];
  for (let rest = upperLength; rest > 0; rest -= 201) segments.push('p'.repeat(Math.min(200, rest)));
  const upper = segments.join('/').slice(0, upperLength).replace(/\/$/, 'p');
  const run = sibling({ root: path.join(scratch(t).root, upper) }, { type: 'development', name });
  assert.equal(run.dir.length, dirLength, 'the run directory is as long as the budget needs');
  freeze(run);
  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: LONG } });
  const result = oneline(run, 'approval');
  assert.equal(result.code, 0, result.stderr);
  assert.ok(result.stdout.length <= BUDGET, `brief is ${result.stdout.length} characters`);
  // The run's long directory takes none of the summary's room: it rides on the checkpoint.
  assert.ok(!result.stdout.includes(run.dir), 'the summary names no run directory');
  assert.ok(result.stdout.length > BUDGET - 200, `the closing text fills the budget: ${result.stdout.length} characters`);
  assert.equal(checkpointOf(run, 'approval').run.dir, run.dir);
});

// ---------------------------------------------------------------------------
// the stretch a gate closes
// ---------------------------------------------------------------------------

/** An overlay over development, written to a scratch directory removed when the test ends. */
function developmentOverlay(t, lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-overlay-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'development.overlay.yml');
  fs.writeFileSync(file, `${['extends: builtin:development', ...lines].join('\n')}\n`);
  return file;
}

/** A security verifier added after `needs`, placed before `before`, and titled by the overlay. */
function securityVerifier(t, { needs, before }) {
  return developmentOverlay(t, [
    'display:',
    '  titles:',
    '    security-verification: "Security review"',
    'add:',
    '  security-verification:',
    '    uses: agent:security-verifier',
    `    needs: [${needs}]`,
    `    before: [${before}]`,
  ]);
}

/**
 * A development run, over `overlays`, paused at `verification-approval`: every
 * node before the gate ended and `summaries` recorded.
 */
function atOverlaidVerificationApproval(t, overlays, summaries) {
  const run = scratch(t);
  const graph = freeze(run, { definition: DEVELOPMENT, overlays, inputs: { task_description: 'Fix the parser' } });
  const nodes = {};
  for (const node of graph.nodes) {
    if (node.id === 'verification-approval') break;
    nodes[node.id] = { status: 'completed' };
  }
  nodes['verification-options'] = { status: 'completed', values: { user_docs_enabled: false } };
  write(run, { nodes, node_summaries: summaries, verification_context: SUITE_RAN });
  return run;
}

const VERIFIED = { status: 'completed', summary: 'Verification passed with 2 warnings.', risks: ['open: 2 warnings in the parser tests'] };
const SECURITY = {
  status: 'completed',
  summary: 'One critical finding in the rate limiter.',
  risks: ['recommend stop: critical — the rate limiter trusts X-Forwarded-For'],
};

test('gate-brief: a verifier placed before the gate is reported beside the node it closes, and its stop risk decides the recommendation', t => {
  const overlay = securityVerifier(t, { needs: 'verification', before: 'verification-approval' });
  const run = atOverlaidVerificationApproval(t, [overlay], { verification: VERIFIED, 'security-verification': SECURITY });
  const result = brief(run, 'verification-approval');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, [
    'Verification: Verification passed with 2 warnings.',
    '',
    'Security review: One critical finding in the rate limiter.',
    'Risks:',
    '- recommend stop: critical — the rate limiter trusts X-Forwarded-For',
    '- open: 2 warnings in the parser tests',
    'Next (continue without browser checks): Finishing up (skipping Browser checks and User documentation)',
    'Next (continue to the browser checks): Browser checks',
    '',
  ].join('\n'));
  assert.equal(recommendedOf(run, 'verification-approval'), 'stop-development');
});

test('gate-brief: a node the closing node waits on is reported too, after it', t => {
  const overlay = securityVerifier(t, { needs: 'verification-options', before: 'verification' });
  const run = atOverlaidVerificationApproval(t, [overlay], { verification: VERIFIED, 'security-verification': SECURITY });
  const result = brief(run, 'verification-approval');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^Verification: Verification passed with 2 warnings\.\n\nSecurity review: One critical finding in the rate limiter\.\n/);
  assert.equal(recommendedOf(run, 'verification-approval'), 'stop-development');
});

test('gate-brief: under budget pressure every node the gate closes keeps its own share, in both forms', t => {
  const long = subject => Array.from({ length: 30 }, (_, i) => `${subject} finding ${i} is restated here at length.`).join(' ');
  const overlay = securityVerifier(t, { needs: 'verification', before: 'verification-approval' });
  const run = atOverlaidVerificationApproval(t, [overlay], {
    verification: { ...VERIFIED, summary: long('Verification') },
    'security-verification': { ...SECURITY, summary: `Gallery: http://localhost:3847 — the report. ${long('Security')}` },
  });
  const plain = brief(run, 'verification-approval').stdout;
  assert.ok(plain.length <= BUDGET, `brief is ${plain.length} characters`);
  assert.match(plain, /^Verification: Verification finding 0 is restated here at length\..* … \(more in the dashboard\)$/m);
  assert.match(plain, /^Security review: Gallery: http:\/\/localhost:3847 — the report\..* … \(more in the dashboard\)$/m,
    'the second section is cut, not dropped, and keeps its opening sentence');
  const driven = oneline(run, 'verification-approval').stdout;
  assert.ok(driven.length <= BUDGET, `brief is ${driven.length} characters`);
  assert.match(driven, /^Verification: Verification finding 0 .* Security review: Gallery: http:\/\/localhost:3847 /);
});

test('gate-brief: the stretch stops at the previous gate, so what an earlier gate reported is not repeated', t => {
  const run = atOverlaidVerificationApproval(t, [], {
    planning: { status: 'completed', summary: 'Three task groups planned.' },
    'verification-options': { status: 'completed', summary: 'Code review and the pragmatic review are on.' },
    verification: VERIFIED,
  });
  const result = brief(run, 'verification-approval');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^Verification: Verification passed with 2 warnings\.\n\nChoosing the checks: Code review and the pragmatic review are on\.\n/);
  assert.doesNotMatch(result.stdout, /Three task groups/);
});

test('gate-brief: an item two closing nodes record is listed once, in every form', t => {
  const run = atOverlaidVerificationApproval(t, [], {
    verification: {
      ...VERIFIED,
      decisions: ['tag-semantics: The user chose AND semantics for filtering.'],
      risks: ['The public notes map can bypass tag isolation → copy on read', 'open: 2 warnings in the parser tests'],
    },
    'verification-options': {
      status: 'completed',
      summary: 'Code review and the pragmatic review are on.',
      decisions: ['The user chose  AND semantics for filtering', 'Browser checks are off'],
      risks: ['the public notes map can bypass tag isolation → copy on read.'],
    },
  });
  const once = (text, pattern) => assert.equal(text.match(new RegExp(pattern, 'gi'))?.length, 1, text);

  const plain = brief(run, 'verification-approval');
  assert.equal(plain.code, 0, plain.stderr);
  once(plain.stdout, 'AND semantics');
  once(plain.stdout, 'notes map can bypass');
  assert.match(plain.stdout, /^Decisions:\n- The user chose AND semantics for filtering\.\n- Browser checks are off\nRisks:/m);

  const checkpoint = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=verification-approval', '--checkpoint']).stdout);
  assert.deepEqual(checkpoint.decisions.run.map(each => each.decision), ['The user chose AND semantics for filtering.', 'Browser checks are off']);
  assert.deepEqual(checkpoint.risks.open.map(each => each.risk), ['The public notes map can bypass tag isolation', '2 warnings in the parser tests']);
  once(picker(run, 'verification-approval').more_details, 'AND semantics');
  const plainProfile = verb(['gate-brief', `--state=${run.state}`, '--node=verification-approval', '--json', '--picker=plain']);
  const question = JSON.parse(plainProfile.stdout).question;
  once(question, 'AND semantics');
  once(question, 'notes map can bypass');

  const driven = oneline(run, 'verification-approval').stdout;
  once(driven, 'AND semantics');
  once(driven, 'notes map can bypass');
});

test('gate-brief: the count of items left out counts each repeated item once', t => {
  const risks = n => Array.from({ length: n }, (_, i) => `Risk number ${i + 1} stays open`);
  const run = atOverlaidVerificationApproval(t, [], {
    verification: { ...VERIFIED, risks: risks(4) },
    'verification-options': { status: 'completed', summary: 'Code review is on.', risks: risks(5) },
  });
  const result = brief(run, 'verification-approval');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^Risks \(\+2 more in the dashboard\):$/m);
});

test('gate-brief: a decision a later node restates, case, spacing and closing punctuation aside, is listed once', t => {
  const run = atOverlaidVerificationApproval(t, [], {
    verification: { ...VERIFIED, decisions: ['count() reads notes.size instead of keeping its own counter'] },
    'verification-options': {
      status: 'completed',
      summary: 'Code review is on.',
      decisions: ['Count() reads notes.size  instead of keeping its own counter;', 'Browser checks are off'],
    },
  });
  const once = (text, pattern) => assert.equal(text.match(new RegExp(pattern, 'gi'))?.length, 1, text);

  once(brief(run, 'verification-approval').stdout, 'notes\\.size');
  const checkpoint = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=verification-approval', '--checkpoint']).stdout);
  assert.deepEqual(checkpoint.decisions.run.map(each => each.decision),
    ['count() reads notes.size instead of keeping its own counter', 'Browser checks are off']);
  once(picker(run, 'verification-approval').more_details, 'notes\\.size');
  once(oneline(run, 'verification-approval').stdout, 'notes\\.size');
});

test('gate-brief: the count of decisions counts each restated decision once', t => {
  const decisions = ['Patch the tokenizer.', 'Keep the old parser', 'Drop the cache!', 'Log each retry'];
  const run = atOverlaidVerificationApproval(t, [], {
    verification: { ...VERIFIED, decisions },
    'verification-options': {
      status: 'completed',
      summary: 'Code review is on.',
      decisions: ['patch the tokenizer', 'Drop  the cache.', 'Log each retry:'],
    },
  });
  const checkpoint = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=verification-approval', '--checkpoint']).stdout);
  assert.equal(checkpoint.decisions.run.length, 4);
  const glance = picker(run, 'verification-approval').question;
  assert.match(glance, /^Decided by the run \(\+1 more under More details\):$/m);
});

test('refusal: a summary behind the closing node does not stand in for the closing node\'s own', t => {
  const run = atOverlaidVerificationApproval(t, [], {
    'verification-options': { status: 'completed', summary: 'Code review and the pragmatic review are on.' },
  });
  const result = brief(run, 'verification-approval');
  assert.equal(result.code, 1);
  assert.ok(result.stderr.includes('{"node_summaries":{"verification":{"summary":"…"}}}'), result.stderr);
});

// ---------------------------------------------------------------------------
// a gate that can send the run back
// ---------------------------------------------------------------------------

const REVISE = path.join(FIXTURES, 'definitions/revise.yml');

/** The review loop, at its first gate: the draft, figures skipped, and the review recorded. */
function atReview(t, { draft = {}, review = {} } = {}) {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  write(run, {
    nodes: { draft: { status: 'completed', values: { needs_figures: false } } },
    node_summaries: { draft: { summary: 'Drafted the guide.', decisions: ['Wrote it for new operators'], risks: ['open: the intro repeats the title'], ...draft } },
  });
  write(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } });
  write(run, {
    nodes: { review: { status: 'completed' } },
    node_summaries: { review: { summary: 'Reviewed the draft.', risks: ['open: section 2 contradicts the summary'], ...review } },
  });
  return run;
}

function sendBack(run, note = 'Tighten it') {
  const result = verb(['gate-revise', `--state=${run.state}`, '--node=review-approval', '--option=send-back'], { note });
  assert.equal(result.code, 0, result.stderr);
}

/** Bring the reset stretch back to the gate, as its re-run does. */
function rerun(run) {
  write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } } });
  write(run, { nodes: { figures: { status: 'skipped' } } });
  write(run, { nodes: { review: { status: 'completed' } } });
}

test('picker: continue, then revise, then stop, and the revise keeps what it re-runs and which revision it is as data', t => {
  const run = atReview(t);
  const { options } = picker(run, 'review-approval');
  assert.deepEqual(options.map(option => option.id), ['publish-draft', 'send-back', 'abandon', 'more-details']);
  assert.equal(options[0].description, 'Approves this and goes on.', 'the continue option says what the answer does, never the step that runs next');
  const revise = options[1];
  assert.equal(revise.label, 'Send back with notes');
  assert.equal(revise.description, 'Sends it back with your note, then asks you again.');
  assert.equal(revise.recommended, false, 'a revise is never recommended');
  assert.equal(revise.note, true);
  assert.deepEqual(revise.reruns.map(each => each.node), ['draft', 'figures', 'review']);
  assert.deepEqual(revise.revision, { n: 1, max: 10 });
  assert.equal(revise.note_question.question, 'What should change? Sends it back with your note, then asks you again.');
  assert.ok(revise.note_question.options.length > 1, 'the notes it suggests are asked once it is chosen');
  assert.equal(Object.hasOwn(options[0], 'note'), false, 'only a revise takes a note');
});

test('picker: the suggestions come from what the stretch found, nearest the gate first, none recommended', t => {
  const run = atReview(t);
  const { suggestions } = picker(run, 'review-approval').options.find(option => option.id === 'send-back');
  assert.deepEqual(suggestions, [
    { label: 'section 2 contradicts the summary', description: 'Address it in the re-run', note: 'Address this in the re-run: section 2 contradicts the summary', recommended: false },
    { label: 'the intro repeats the title', description: 'Address it in the re-run', note: 'Address this in the re-run: the intro repeats the title', recommended: false },
  ]);
});

test('picker: only open items become suggestions, never a decision, and one is asked for typed', t => {
  const run = atReview(t, { review: { risks: [{ risk: 'Two breaking changes ship under 1.0.0', tag: 'tradeoff' }, 'followup: rename the CLI flag', { risk: 'section 2 is thin', tag: 'open', change: 'expand section 2' }] }, draft: { risks: [] } });
  const revise = picker(run, 'review-approval').options.find(option => option.id === 'send-back');
  // The draft's decision names no alternative to change it to, so it is no suggestion.
  assert.deepEqual(revise.suggestions.map(each => each.note), ['section 2 is thin — expand section 2']);
  // A picker lists two options at the least: one suggestion is named in a typed question.
  assert.deepEqual(revise.note_question, {
    header: 'Revise',
    question: 'What should change? Sends it back with your note, then asks you again. '
      + 'The run suggests: section 2 is thin — expand section 2. Type "yes" to send it, or type your own change.',
    multi_select: false,
    options: [],
  });
});

test('picker: a suggestion is labelled by its lead sentence in the writer\'s own casing', t => {
  const run = atReview(t, { review: { risks: ['open: iPhone shoppers may never get alerts. Web push needs the app installed.'] } });
  const { suggestions } = picker(run, 'review-approval').options.find(option => option.id === 'send-back');
  assert.deepEqual(suggestions[0], {
    label: 'iPhone shoppers may never get alerts.',
    description: 'Address it in the re-run',
    note: 'Address this in the re-run: iPhone shoppers may never get alerts. Web push needs the app installed.',
    recommended: false,
  });
});

test('picker: at most four suggestions, a long one whole in its label, its note and the note question', t => {
  const long = 'the onboarding chapter explains the dashboard before the operator has any run to look at at all';
  const run = atReview(t, { review: { risks: ['open: a', 'open: b', 'open: c', `open: ${long}`, 'open: e'] } });
  const { suggestions } = picker(run, 'review-approval').options.find(option => option.id === 'send-back');
  assert.equal(suggestions.length, 4);
  assert.equal(suggestions.filter(each => each.recommended).length, 0);
  const whole = suggestions[3];
  assert.equal(whole.label, long, 'a label is the lead sentence, never cut to a few words');
  assert.equal(whole.description, 'Address it in the re-run');
  assert.equal(whole.note, `Address this in the re-run: ${long}`);
  // The note question lists each suggestion whole, its label the lead and its description the rest.
  const { note_question: asked } = picker(run, 'review-approval').options.find(option => option.id === 'send-back');
  assert.ok(asked.options.some(option => option.label === long), JSON.stringify(asked));
});

test('picker: a risk of over 600 characters is labelled and noted whole: the label its first sentence, the note that with its change', t => {
  const sentence = Array.from({ length: 30 }, (_, index) => `clause ${index} explains the dashboard`).join(' and ');
  assert.ok(sentence.length > 600, `${sentence.length} characters`);
  const run = atReview(t, { draft: { risks: [] }, review: { risks: [`open: ${sentence}. → shorten it`] } });
  const { suggestions } = picker(run, 'review-approval').options.find(option => option.id === 'send-back');
  assert.deepEqual(suggestions, [{
    label: `${sentence}.`,
    description: 'shorten it',
    note: `${sentence} — shorten it`,
    recommended: false,
  }]);
  for (const each of suggestions) assert.doesNotMatch(each.label + each.note, /…/, 'nothing is cut');
});

// A held question with no choice yet, asked by a checkpoint whose revise
// re-runs its step: the choice it asks for is a suggestion, whole.
const QUESTIONS = sharedPlugin({ policy: JSON.parse(fs.readFileSync(path.join(FIXTURES, 'policy/questions.json'), 'utf8')) });
const DISPATCH = { kind: 'dispatch', cwd: '/work' };
const APPROVE = { version: 1, class: 'approve', family: 'area-family' };

test('picker: a held question of over 400 characters is suggested as a choice, its label and note whole', t => {
  const question = `Which layout should the notes use for ${Array.from({ length: 18 }, (_, index) => `shelf ${index} and its readers`).join(', ')}?`;
  assert.ok(question.length > 400, `${question.length} characters`);
  const run = scratch(t);
  const send = patch => runScript(QUESTIONS.engine, ['write-state', `--state=${run.state}`], patch);
  const must = result => {
    assert.equal(result.code, 0, result.stderr);
    return result;
  };
  must(send(freezePatch({ definition: REVISE, orchestrator: { options: { ceiling: 'advice' }, driver: DISPATCH } }).patch));
  must(send({ nodes: { draft: { status: 'running' } } }));
  must(send({
    nodes: { draft: { status: 'completed', values: { needs_figures: false } }, figures: { status: 'skipped' }, review: { status: 'running' } },
    node_summaries: { draft: { summary: 'Drafted the guide.' } },
  }));
  must(send({ node_summaries: { review: { question_set: { questions: [{
    id: 'review-choice',
    question,
    options: [{ id: 'a', label: 'Layout A', description: 'A is the first layout.' }, { id: 'b', label: 'Layout B' }],
    triage: APPROVE,
  }] } } } }));
  must(send({ nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed the draft.' } } }));
  const result = must(runScript(QUESTIONS.engine, ['gate-brief', `--state=${run.state}`, '--node=review-approval', '--checkpoint'], undefined));
  const checkpoint = JSON.parse(result.stdout);
  assert.deepEqual(checkpoint.held.filter(each => each.no_choice).map(each => each.question_id), ['review-choice']);
  const sendBack = checkpoint.options.find(option => option.id === 'send-back');
  const asking = sendBack.suggestions.filter(each => each.note.startsWith('My choice for'));
  assert.deepEqual(asking, [{
    label: `Choose: ${question}`,
    description: 'Name your choice; the re-run step sends it as the recommended option',
    note: `My choice for "${question}" (review-choice), to send as its recommended option when the step asks it again:`,
    recommended: false,
  }]);
});

test('picker: a risk two nodes recorded is one suggestion and one Open line, and so is a change asked twice', t => {
  const run = atReview(t, {
    draft: { risks: [{ risk: 'Section 2 is thin.', tag: 'open', change: 'Add an example to section 2' }] },
    review: { risks: [{ risk: 'section 2 is thin', tag: 'open', change: 'Expand section 2' }] },
  });
  const result = picker(run, 'review-approval');
  const revise = result.options.find(option => option.id === 'send-back');
  assert.deepEqual(revise.suggestions.map(each => each.note), ['section 2 is thin — Expand section 2'],
    'the restated risk is offered once, nearest the gate');
  const open = result.more_details.split('\n\n').find(block => block.startsWith('**Open**')).split('\n').slice(1);
  assert.deepEqual(open, ['- Section 2 is thin → Expand section 2']);

  const same = atReview(t, {
    draft: { risks: [{ risk: 'The intro repeats the title', tag: 'open', change: 'Expand section 2.' }] },
    review: { risks: [{ risk: 'Section 2 is thin', tag: 'open', change: 'expand section 2' }] },
  });
  const sameRevise = picker(same, 'review-approval').options.find(option => option.id === 'send-back');
  assert.deepEqual(sameRevise.suggestions.map(each => each.note), ['Section 2 is thin — expand section 2'],
    'a second risk asking for the same change adds nothing to the note');
  assert.equal(picker(same, 'review-approval').more_details.match(/^- .* → /gm).length, 2, 'More details still lists both risks');
});

test('picker: a stretch with nothing open offers no suggestion, and the note is typed', t => {
  const run = atReview(t, { review: { risks: [] }, draft: { risks: [] } });
  const revise = picker(run, 'review-approval').options.find(option => option.id === 'send-back');
  assert.deepEqual(revise.suggestions, [], 'no filler: a generic edit or a decision to revisit names no change');
  assert.equal(revise.description, 'Sends it back with your note, then asks you again.');
  assert.deepEqual(revise.note_question, {
    header: 'Revise',
    question: 'What should change? Sends it back with your note, then asks you again. Type the change.',
    multi_select: false,
    options: [],
  });
  const plain = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--json', '--picker=plain']).stdout)
    .options.find(option => option.id === 'send-back');
  assert.deepEqual(plain.note_question, revise.note_question, 'the same typed question in both profiles');
  const request = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--request']).stdout);
  assert.deepEqual(request.options.find(option => option.id === 'send-back').suggestions, []);
});

// The stretch's other items stay in every case: a decision, a trade-off and a
// follow-up name no change, so none of them is a suggestion.
const NO_CHANGE = {
  draft: { decisions: ['Wrote it for new operators'], risks: [{ risk: 'Two breaking changes ship under 1.0.0', tag: 'tradeoff' }] },
  review: { decisions: ['Kept the glossary'], risks: ['followup: rename the CLI flag'] },
};
const FILLER = /Revisit the decision|more specific where|down to what the next step needs/;

for (const [count, open] of [
  [0, []],
  [1, [{ risk: 'section 2 is thin', tag: 'open', change: 'expand section 2' }]],
  [3, [{ risk: 'section 2 is thin', tag: 'open', change: 'expand section 2' }, 'open: the intro repeats the title', 'open: the index is stale → rebuild the index']],
]) {
  test(`every form offers exactly the ${count} suggestion(s) that name a change, and never a filler`, t => {
    const run = atReview(t, { draft: NO_CHANGE.draft, review: { ...NO_CHANGE.review, risks: [...NO_CHANGE.review.risks, ...open] } });
    const form = flags => verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', ...flags]);
    const sendBack = options => options.find(option => option.id === 'send-back');
    const outputs = {};
    for (const [name, flags] of Object.entries({ rich: ['--json'], plain: ['--json', '--picker=plain'], request: ['--request'], checkpoint: ['--checkpoint'], oneline: ['--oneline'], text: [] })) {
      const result = form(flags);
      assert.equal(result.code, 0, `${name}: ${result.stderr}`);
      assert.doesNotMatch(result.stdout, FILLER, name);
      outputs[name] = result.stdout;
    }
    const rich = sendBack(JSON.parse(outputs.rich).options);
    const notes = rich.suggestions.map(each => each.note);
    assert.equal(notes.length, count);
    assert.ok(rich.suggestions.every(each => !each.recommended));
    for (const name of ['request', 'checkpoint']) {
      assert.deepEqual(sendBack(JSON.parse(outputs[name]).options).suggestions.map(each => each.note), notes, name);
    }
    const plain = sendBack(JSON.parse(outputs.plain).options);
    for (const [profile, option] of [['rich', rich], ['plain', plain]]) {
      const asked = option.note_question;
      if (count < 2) {
        // A picker lists two options at the least: fewer is a note typed.
        assert.deepEqual(asked.options, [], profile);
        assert.equal(asked.multi_select, false, profile);
        assert.match(asked.question, count ? /Type "yes" to send it, or type your own change\.$/ : /Type the change\.$/, profile);
      } else {
        assert.equal(asked.multi_select, true, profile);
        assert.deepEqual(asked.options.map(each => each.label),
          profile === 'rich' ? rich.suggestions.map(each => each.label) : notes, profile);
      }
    }
    // The driven summary carries no revise line; the checkpoint keeps what the revise re-runs and its revision.
    assert.doesNotMatch(outputs.oneline, /revise: |reruns=|revision=/);
    const kept = sendBack(JSON.parse(outputs.checkpoint).options);
    assert.equal(kept.reruns[0].node, 'draft');
    assert.deepEqual(kept.revision, { n: 1, max: 10 });
  });
}

// `--ask` under the `rich` profile prints the call of a question tool that
// shows a description under each option: the tool's arguments and nothing else,
// below the lines that say what each answer means. A session handed the
// picker's data instead picked the fields to pass itself.

/** `gate-brief --ask --picker=rich` at the review gate: the lines above the blank line, the call below it, both parsed. */
function richAsk(run, extra = []) {
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--ask', '--picker=rich', ...extra]);
  assert.equal(result.code, 0, result.stderr);
  const at = result.stdout.indexOf('\n\n');
  const lines = result.stdout.slice(0, at).split('\n');
  const rest = result.stdout.slice(at + 2);
  return { stdout: result.stdout, lines, rest, call: rest.startsWith('{') ? JSON.parse(rest) : null };
}

test('gate-brief --ask under the rich profile prints the question tool\'s arguments and nothing else, no option with a preview', t => {
  const run = atReview(t);
  const shown = picker(run, 'review-approval');
  const { lines, rest, call } = richAsk(run);
  assert.deepEqual(Object.keys(call), ['questions']);
  assert.equal(call.questions.length, 1);
  const [question] = call.questions;
  assert.deepEqual(Object.keys(question), ['question', 'header', 'multiSelect', 'options']);
  assert.equal(question.question, shown.question);
  assert.equal(question.header, shown.header);
  assert.equal(question.multiSelect, false);
  assert.deepEqual(question.options, shown.options.map(({ label, description }) => ({ label, description })),
    'each option is its label and its description, as the picker holds them');
  assert.ok(question.options.every(option => typeof option.description === 'string' && option.description !== '' && !('preview' in option)), 'every option carries a description and no preview');
  assert.equal(rest, `${JSON.stringify(call, null, 2)}\n`, 'the block is the call and nothing after it');
  assert.equal(fs.existsSync(path.join(run.dir, ASK_RECORD)), false, 'no record: this profile\'s host has no hook to hand one to');
  assert.equal(lines[0], QUESTION_LINE.claude);
  assert.match(lines[0], /the question tool's arguments, whole: pass them exactly as printed, each option's label and description/);
});

test('gate-brief --ask under the rich profile says what each answer means, one line an option', t => {
  const run = atReview(t);
  const { lines } = richAsk(run);
  const state = path.resolve(run.state);
  const patch = option => `{"nodes": {"review-approval": {"status": "completed"}}, "node_summaries": {"review-approval": {"decisions": [{"option": "${option}"}]}}}`;
  assert.deepEqual(lines.slice(1), [
    `answer "Publish (Recommended)": record it through write-state --next: ${patch('publish-draft')}`,
    `answer "Send back with notes": ask its note before anything is written, as this prints it — gate-brief --state=${shellPath(state)} --node=review-approval --ask --picker=rich --note=send-back`,
    `answer "Abandon": record it through write-state --next: ${patch('abandon')}`,
    'answer "More details": never recorded — ask the question the details: call prints, whole, in place of this one',
  ]);
});

/** The patch an `answer "<label>":` line of `lines` spells after its command, parsed. */
function answerWrite(lines, label) {
  const opening = `answer ${JSON.stringify(label)}: record it through write-state --next: `;
  const line = lines.find(each => each.startsWith(opening));
  assert.ok(line, `no write on the answer line of ${label}:\n${lines.join('\n')}`);
  return JSON.parse(line.slice(opening.length));
}

test('the write an answer line prints, sent as printed, records that answer: a continue and a stop', t => {
  for (const [label, option, next] of [
    ['Publish (Recommended)', 'publish-draft', /^next: publish \(/m],
    ['Abandon', 'abandon', /^next: none — review-approval was answered with a stop: /m],
  ]) {
    const run = atReview(t);
    const landed = verb(['write-state', `--state=${run.state}`, '--next'], answerWrite(richAsk(run).lines, label));
    assert.equal(landed.code, 0, landed.stderr);
    assert.doesNotMatch(landed.stderr, /^warning: gate-answer-missing:/m);
    const state = readState(run);
    assert.equal(state.workflow.nodes['review-approval'].status, 'completed');
    const [answer] = state.node_summaries['review-approval'].decisions;
    assert.deepEqual([answer.option, answer.by], [option, 'operator'], 'the id is recorded as the option, by the operator');
    assert.match(landed.stdout, next);
  }
});

test('gate-brief --ask: the plain profile named is the plain call, and --picker beside another form is refused', t => {
  const run = atReview(t);
  const bare = verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--ask']);
  const named = verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--ask', '--picker=plain']);
  assert.equal(named.code, 0, named.stderr);
  assert.equal(named.stdout, bare.stdout);
  assert.deepEqual(Object.keys(JSON.parse(named.stdout)), ['message', 'requestedSchema']);
  const refused = verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--oneline', '--picker=rich']);
  assert.equal(refused.code, 2, refused.stdout);
  assert.match(refused.stderr, /gate-brief takes --picker only with --json or --ask/);
});

test('a revise\'s note under the rich profile is the question tool\'s arguments when two suggestions or more fill a picker', t => {
  const run = atReview(t);
  const { lines, call } = richAsk(run, ['--note=send-back']);
  assert.deepEqual(call, {
    questions: [{
      question: 'What should change? Sends it back with your note, then asks you again.',
      header: 'Revise',
      multiSelect: true,
      options: [
        { label: 'section 2 contradicts the summary', description: 'Address it in the re-run' },
        { label: 'the intro repeats the title', description: 'Address it in the re-run' },
      ],
    }],
  });
  assert.deepEqual(lines, [
    NOTE_LINE.call,
    'note "section 2 contradicts the summary": Address this in the re-run: section 2 contradicts the summary',
    'note "the intro repeats the title": Address this in the re-run: the intro repeats the title',
    'the note: the note of each option chosen on a line of its own, then any text typed, its lines kept; nothing chosen and nothing typed is no note',
    sendLine(run),
  ]);
});

/** The `send it:` line of a note call: the `gate-revise` call the note goes in, and its patch. */
const sendLine = run => `send it: gate-revise --state=${shellPath(path.resolve(run.state))} --node=review-approval --option=send-back: {"note": "<the note>"}`;

test('the call a note\'s send line spells, run with the note in its patch, sends the run back', t => {
  const run = atReview(t);
  const line = richAsk(run, ['--note=send-back']).lines.at(-1);
  assert.equal(line, sendLine(run));
  const [, call, patch] = /^send it: (gate-revise .*): (\{.*\})$/.exec(line);
  const note = JSON.parse(patch.replace('<the note>', 'Tighten the intro'));
  const result = verb(call.split(' '), note);
  assert.equal(result.code, 0, result.stderr);
  const state = readState(run);
  assert.equal(state.workflow.nodes['review-approval'].attempt, 2);
  const [revise] = state.node_summaries['review-approval'].decisions;
  assert.deepEqual([revise.option, revise.note, revise.attempt], ['send-back', 'Tighten the intro', 1]);
});

test('a revise\'s note with fewer than two suggestions is words to send, never a call with an empty option list', t => {
  const none = atReview(t, { review: { risks: [] }, draft: { risks: [] } });
  const typed = richAsk(none, ['--note=send-back']);
  assert.equal(typed.call, null, 'no call: the tool lists two options at the least');
  assert.deepEqual(typed.lines, [NOTE_LINE.text, sendLine(none)]);
  assert.match(typed.lines[0], /send it as your message, word for word, and end the turn: no question tool call, which lists two options or more, and no options of your own/);
  assert.equal(typed.rest, 'What should change? Sends it back with your note, then asks you again. Type the change.\n');

  const one = atReview(t, { review: { risks: [{ risk: 'section 2 is thin', tag: 'open', change: 'expand section 2' }] }, draft: { risks: [] } });
  const named = richAsk(one, ['--note=send-back']);
  assert.equal(named.call, null);
  assert.deepEqual(named.lines, [`${NOTE_LINE.text}; a reply of "yes" sends: section 2 is thin — expand section 2`, sendLine(one)]);
  assert.match(named.rest, /^What should change\? .*Type "yes" to send it, or type your own change\.\n$/);

  for (const each of [typed, named, richAsk(none), richAsk(one)]) assert.doesNotMatch(each.stdout, /"options": \[\]/);
});

test('a gate the changed workflow no longer holds prints its question as words under the rich profile, never a call with no options', t => {
  const run = scratch(t);
  const definition = path.join(run.root, 'revise.yml');
  for (const file of fs.readdirSync(path.dirname(REVISE)).filter(name => /^revise\./.test(name))) fs.copyFileSync(path.join(path.dirname(REVISE), file), path.join(run.root, file));
  freeze(run, { definition });
  write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Drafted the guide.' } } });
  write(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } });
  write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed the draft.' } } });
  fs.writeFileSync(definition, fs.readFileSync(definition, 'utf8').replaceAll('review-approval', 'review-gone'));
  assert.deepEqual(picker(run, 'review-approval').options, [], 'the definition holds no option for the gate');
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--ask', '--picker=rich']);
  assert.equal(result.code, 0, result.stderr);
  const [line, blank, ...rest] = result.stdout.split('\n');
  assert.equal(line, NO_OPTIONS_LINE);
  assert.match(line, /no option is printed: ask it with the question tool, the gate's own option ids as its options and More details after them$/);
  assert.equal(blank, '');
  assert.equal(rest.join('\n'), `${picker(run, 'review-approval').question}\n`);
  assert.doesNotMatch(result.stdout, /"options"/);
});

test('a note asked under the rich profile for an option that is no revise is refused, as under the plain one', t => {
  const run = atReview(t);
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--ask', '--picker=rich', '--note=abandon']);
  assert.equal(result.code, 1, result.stdout);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /^gate-brief-note-not-revise: --note=abandon is not a revise option this gate offers \(send-back\)/);
});

test('a risk that recommends stopping is the first suggestion, before the open ones', t => {
  const run = atReview(t, {
    draft: { risks: ['recommend stop: the guide documents a removed command'] },
    review: { risks: ['open: section 2 is thin → expand section 2', { risk: 'The API it describes is not shipped yet', tag: 'stop', change: 'describe only the shipped commands' }] },
  });
  const { suggestions } = picker(run, 'review-approval').options.find(option => option.id === 'send-back');
  assert.deepEqual(suggestions.map(each => each.note), [
    'The API it describes is not shipped yet — describe only the shipped commands',
    'Address this in the re-run: the guide documents a removed command',
    'section 2 is thin — expand section 2',
  ]);
});

test('a driven request asked again for a revise answered without a note opens by asking for it', t => {
  const run = atReview(t, { review: { risks: [] }, draft: { risks: [] } });
  const request = flags => JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--request', ...flags]).stdout);
  const first = request([]);
  const again = request(['--reask=send-back']);
  assert.equal(again.question,
    `“Send back with notes” needs a note saying what should change. Choose it again with one, or choose another option. ${first.question}`);
  // A driver writes the question as a flow scalar, which refuses a line break and a double quote.
  assert.doesNotMatch(again.question, /[\r\n"]/);
  assert.deepEqual(again.options, first.options, 'every option is offered again, unchanged');
  assert.deepEqual(again.context, first.context, 'the checkpoint keeps the ask as the gate words it');

  const notRevise = verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--request', '--reask=publish-draft']);
  assert.equal(notRevise.code, 1);
  assert.match(notRevise.stderr, /^gate-brief-reask-not-revise: --reask=publish-draft is not a revise option this gate offers \(send-back\)/);
  assert.equal(notRevise.stdout, '');

  const notDriven = verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--json', '--reask=send-back']);
  assert.equal(notDriven.code, 2);
  assert.match(notDriven.stderr, /--reask only with --request/);
});

test('a revise answered without a note is folded as an answered request and asked again in the gate\'s next attempt', t => {
  const run = atReview(t, { review: { risks: [] }, draft: { risks: [] } });
  // Suspended, as the driven write order leaves it.
  const request = 'gates/review-approval.request.yml';
  fs.mkdirSync(path.join(run.dir, 'gates'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, request), 'version: 1\nnode: review-approval\nkind: approval\nasked_at: "2026-01-05T09:00:00Z"\nanswer: null\n');
  write(run, {
    orchestrator: { gate_pending: { node: 'review-approval', request, since: '2026-01-05T09:00:00Z' } },
    nodes: { 'review-approval': { status: 'suspended' } },
  });
  // The fold with editor tools: the request answered, the gate pending in its
  // next attempt, no summary, the marker cleared last.
  fs.writeFileSync(path.join(run.dir, request),
    fs.readFileSync(path.join(run.dir, request), 'utf8').replace('answer: null', 'answer: {option: send-back}'));
  const folded = fs.readFileSync(run.state, 'utf8')
    .replace(/(    review-approval: \{kind: gate, )status: suspended/, '$1status: pending, attempt: 2')
    .replace(/gate_pending: \{[^\n]*\}/, 'gate_pending: null');
  fs.writeFileSync(run.state, folded);

  const revalidated = verb(['write-state', `--state=${run.state}`], {});
  assert.equal(revalidated.code, 0, revalidated.stderr);
  const state = readState(run);
  assert.equal(state.workflow.nodes['review-approval'].status, 'pending');
  assert.equal(state.workflow.nodes['review-approval'].attempt, 2);
  assert.equal(state.node_summaries?.['review-approval'], undefined, 'nothing is recorded as a revise');
  assert.equal(state.workflow.nodes.draft.status, 'completed', 'and nothing is reset');
  assert.match(fs.readFileSync(path.join(run.dir, 'gates/index.yml'), 'utf8'), /status: answered/);

  const again = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--request', '--reask=send-back']).stdout);
  assert.match(again.question, /^“Send back with notes” needs a note saying what should change\./);
  assert.deepEqual(again.options.map(option => option.id), ['publish-draft', 'send-back', 'abandon']);
  assert.match(again.options.find(option => option.id === 'send-back').description, / Asked again once so far at this checkpoint\.$/);
  assert.deepEqual(checkpointOf(run, 'review-approval').options.find(option => option.id === 'send-back').revision, { n: 2, max: 10 },
    'the re-ask counts toward the ceiling of ten');
});

test('driven form: no revise section and no recommendation in the summary; the request keeps both, the recommendation unchanged', t => {
  const run = atReview(t);
  const text = oneline(run, 'review-approval').stdout;
  assert.doesNotMatch(text, /Next: |revise: |Recommended: |Run: /);
  const request = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--request']).stdout);
  assert.deepEqual(request.options.filter(option => option.recommended).map(option => option.id), ['publish-draft']);
  const { checkpoint } = request.context;
  assert.equal(checkpoint.next.title, 'Publish');
  const revise = checkpoint.options.find(option => option.id === 'send-back');
  assert.equal(revise.reruns[0].node, 'draft');
  assert.deepEqual(revise.revision, { n: 1, max: 10 });
});

test('a revised gate says how often it was asked again, and at its ceiling of ten the option is gone', t => {
  const run = atReview(t);
  sendBack(run);
  rerun(run);
  const second = picker(run, 'review-approval').options.find(option => option.id === 'send-back');
  assert.match(second.description, / Asked again once so far at this checkpoint\.$/);
  assert.equal(second.note_question.question,
    'What should change? Sends it back with your note, then asks you again. Asked again once so far at this checkpoint.');
  assert.doesNotMatch(second.description, / of \d/, 'a revise the user chooses is not counted against a budget');
  assert.deepEqual(checkpointOf(run, 'review-approval').options.find(option => option.id === 'send-back').revision, { n: 2, max: 10 });
  sendBack(run);
  rerun(run);
  assert.match(picker(run, 'review-approval').options.find(option => option.id === 'send-back').description,
    / Asked again 2 times so far at this checkpoint\.$/);

  for (let round = 3; round <= 10; round++) {
    sendBack(run);
    rerun(run);
  }
  const spent = picker(run, 'review-approval');
  assert.deepEqual(spent.options.map(option => option.id), ['publish-draft', 'abandon', 'more-details']);
  assert.match(brief(run, 'review-approval').stdout, /^Next: Publish \(no revises are left at this checkpoint\)$/m);
  assert.doesNotMatch(oneline(run, 'review-approval').stdout, /revise:/);
  assert.equal(checkpointOf(run, 'review-approval').options.some(option => option.effect === 'revise'), false, 'the checkpoint offers no revise at its ceiling');
});

test('a gate without a revise option renders exactly as before', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: SUMMARY } });
  const text = brief(run, 'approval').stdout;
  assert.doesNotMatch(text, /revision/);
  assert.doesNotMatch(oneline(run, 'approval').stdout, /revise:/);
  assert.equal(picker(run, 'approval').options.some(option => Object.hasOwn(option, 'suggestions')), false);
});

// ---------------------------------------------------------------------------
// what to review, and the short question
// ---------------------------------------------------------------------------

/** A file the closing node wrote, put on disk under the run directory. */
function onDisk(run, relative, text = '# written\n') {
  const file = path.join(run.dir, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/** The path the Review line names a run file by: from the project root, written with `/`. */
function fromRoot(run, relative) {
  return path.relative(run.root, path.join(run.dir, relative)).split(path.sep).join('/');
}

test('Review line: names the registered artifact and its companion from the project root, and never the dashboard', t => {
  const run = atApproval(t, { ...SUMMARY, artifacts: [{ path: 'analysis/report.md', label: 'Report', html: 'analysis/report.html' }] });
  onDisk(run, 'analysis/report.md');
  onDisk(run, 'analysis/report.html');
  const text = brief(run, 'approval').stdout;
  assert.equal(lastLine(text),
    `Review: ${fromRoot(run, 'analysis/report.md')} (HTML: report.html)`);
  assert.match(fromRoot(run, 'analysis/report.md'), /^\.maister\/tasks\/development\/2026-01-05-sample\/analysis\/report\.md$/);
  const checkpoint = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--checkpoint']).stdout);
  assert.deepEqual(checkpoint.review, [{ path: 'analysis/report.md', label: 'Report', html: 'analysis/report.html', role: null }],
    'the checkpoint names it inside the task folder');
  assert.match(picker(run, 'approval').question, /^Review: analysis\/report\.md \(HTML: report\.html\)$/m);
});

test('Review line: a page older than its markdown is marked stale, and every form warns of it on stderr', t => {
  const run = atApproval(t, { ...SUMMARY, artifacts: [{ path: 'analysis/report.md', label: 'Report', html: 'analysis/report.html' }] });
  onDisk(run, 'analysis/report.md');
  onDisk(run, 'analysis/report.html');
  const page = path.join(run.dir, 'analysis/report.html');
  const earlier = new Date(Date.now() - 60_000);
  fs.utimesSync(page, earlier, earlier);
  const warning = `warning: companion-stale: ${fromRoot(run, 'analysis/report.html')} is older than report.md; regenerate the page before asking`;

  const text = brief(run, 'approval');
  assert.equal(text.code, 0, text.stderr);
  assert.equal(lastLine(text.stdout),
    `Review: ${fromRoot(run, 'analysis/report.md')} (HTML: report.html — stale, older than its markdown: regenerate it)`);
  assert.ok(text.stderr.split('\n').includes(warning), text.stderr);
  // The labels-only call the session passes on unchanged carries no Review line: the warning stands in.
  const asked = verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--ask']);
  assert.equal(asked.code, 0, asked.stderr);
  assert.ok(asked.stderr.split('\n').includes(warning), asked.stderr);

  // Regenerated, the page is newer than its markdown: no mark and no warning.
  const later = new Date(Date.now() + 60_000);
  fs.utimesSync(page, later, later);
  const fresh = brief(run, 'approval');
  assert.equal(lastLine(fresh.stdout), `Review: ${fromRoot(run, 'analysis/report.md')} (HTML: report.html)`);
  assert.doesNotMatch(fresh.stderr, /companion-stale/);
});

test('Review line: a page the engine draws that shows its markdown as it stands is never marked stale, even when its markdown reads newer', t => {
  const run = scratch(t);
  fs.mkdirSync(path.join(run.root, '.maister'), { recursive: true });
  fs.writeFileSync(path.join(run.root, '.maister', 'config.yml'), 'workflows:\n  development:\n    html_companions:\n      analysis: [report]\n');
  const { patch } = freezePatch({ orchestrator: { options: { html_output: true } } });
  assert.equal(verb(['write-state', `--state=${run.state}`], patch, { CLAUDE_PROJECT_DIR: run.root }).code, 0);
  onDisk(run, 'analysis/report.md');
  writeState(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: SUMMARY } });
  const page = path.join(run.dir, 'analysis/report.html');
  assert.ok(fs.existsSync(page), 'the write drew the page');
  const earlier = new Date(Date.now() - 60_000);
  fs.utimesSync(page, earlier, earlier);
  const text = brief(run, 'approval');
  assert.equal(text.code, 0, text.stderr);
  assert.equal(lastLine(text.stdout), `Review: ${fromRoot(run, 'analysis/report.md')} (HTML: report.html)`);
  assert.doesNotMatch(text.stderr, /companion-stale/);
});

test('Review line: a page the engine draws is marked stale when a draw that failed left it behind its markdown, until a draw lands', t => {
  const run = scratch(t);
  fs.mkdirSync(path.join(run.root, '.maister'), { recursive: true });
  fs.writeFileSync(path.join(run.root, '.maister', 'config.yml'), 'workflows:\n  development:\n    html_companions:\n      analysis: [report]\n');
  const { patch } = freezePatch({ orchestrator: { options: { html_output: true } } });
  assert.equal(verb(['write-state', `--state=${run.state}`], patch, { CLAUDE_PROJECT_DIR: run.root }).code, 0);
  onDisk(run, 'analysis/report.md');
  writeState(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: SUMMARY } });
  const page = path.join(run.dir, 'analysis/report.html');
  const drawn = fs.readFileSync(page, 'utf8');

  // The markdown changes, and a temp file another writer left stops the next write's draw.
  const earlier = new Date(Date.now() - 60_000);
  fs.utimesSync(page, earlier, earlier);
  onDisk(run, 'analysis/report.md', '# written\n\n## Amended after the draw\n');
  fs.writeFileSync(`${page}.tmp`, 'held');
  const held = writeState(run, { task: { description: 'A write whose draw is stopped' } });
  assert.match(held.stderr, /^warning: analysis\/report\.html was not written \(page-undrawn: /m, held.stderr);
  assert.equal(fs.readFileSync(page, 'utf8'), drawn, 'the page still shows the markdown as it was');

  const warning = `warning: companion-stale: ${fromRoot(run, 'analysis/report.html')} is older than report.md; regenerate the page before asking`;
  const text = brief(run, 'approval');
  assert.equal(text.code, 0, text.stderr);
  assert.equal(lastLine(text.stdout),
    `Review: ${fromRoot(run, 'analysis/report.md')} (HTML: report.html — stale, older than its markdown: regenerate it)`);
  assert.ok(text.stderr.split('\n').includes(warning), text.stderr);
  const asked = verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--ask']);
  assert.ok(asked.stderr.split('\n').includes(warning), 'the labels-only form warns too');
  // What the mark rests on: the page on disk against the draw, read with nothing written.
  const current = relative => pageCurrent({ doc: readState(run), runDir: run.dir, file: path.join(run.dir, relative) });
  assert.equal(current('analysis/report.md'), false);
  assert.equal(current('analysis/notes.md'), null, 'a document the run draws no page for');

  // The path freed, the draw lands and the mark goes.
  fs.rmSync(`${page}.tmp`);
  assert.equal(verb(['draw-pages', `--state=${run.state}`]).stdout.trim(), 'page-drawn: analysis/report.html');
  assert.equal(current('analysis/report.md'), true);
  const fresh = brief(run, 'approval');
  assert.equal(lastLine(fresh.stdout), `Review: ${fromRoot(run, 'analysis/report.md')} (HTML: report.html)`);
  assert.doesNotMatch(fresh.stderr, /companion-stale/);
});

test('Review line: a companion kept elsewhere is named by its path from the project root', t => {
  const run = atApproval(t, { ...SUMMARY, artifacts: [{ path: 'analysis/report.md', label: 'Report', html: 'html/report.html' }] });
  onDisk(run, 'analysis/report.md');
  onDisk(run, 'html/report.html');
  assert.match(brief(run, 'approval').stdout, new RegExp(`\\(HTML: ${fromRoot(run, 'html/report.html').replace(/\./g, '\\.')}\\)`));
});

test('Review line: a companion that is not on disk is not named, and neither is a registered file that is missing', t => {
  const run = atApproval(t, {
    ...SUMMARY,
    artifacts: [
      { path: 'analysis/report.md', label: 'Report', html: 'analysis/report.html' },
      { path: 'analysis/never-written.md', label: 'Gone', html: null },
    ],
  });
  onDisk(run, 'analysis/report.md');
  const text = brief(run, 'approval').stdout;
  assert.equal(lastLine(text), `Review: ${fromRoot(run, 'analysis/report.md')}`);
  assert.doesNotMatch(text, /HTML:|never-written/);
});

test('Review line: past the cap, a document registered with no role but with its page beside it is named first', t => {
  // A closing write that sent no roles: registration order put three inputs
  // ahead of the report they led to, and the cap of three cut the report.
  const files = ['planning/brief.md', 'planning/plan.md', 'planning/sources.md', 'analysis/synthesis.md', 'outputs/report.md'];
  const run = atApproval(t, {
    ...SUMMARY,
    artifacts: files.map(file => ({ path: file, label: null, html: file === 'outputs/report.md' ? 'outputs/report.html' : null })),
  });
  for (const file of files) onDisk(run, file);
  onDisk(run, 'outputs/report.html');
  assert.equal(lastLine(brief(run, 'approval').stdout),
    `Review: ${fromRoot(run, 'outputs/report.md')} (HTML: report.html), ${fromRoot(run, 'planning/brief.md')}, ${fromRoot(run, 'planning/plan.md')}`);
});

test('Review line: a node that registered nothing is read off its declared outputs, files only', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  write(run, {
    nodes: { draft: { status: 'completed', values: { needs_figures: false } } },
    node_summaries: { draft: { summary: 'Drafted the guide.' } },
  });
  write(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } });
  write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed the draft.' } } });
  // Nothing is registered and the draft's declared file is not written yet: nothing to review.
  assert.doesNotMatch(brief(run, 'review-approval').stdout, /^Review: \.maister/m);
  // Once it is, the gate names it: the draft is part of what this gate closes.
  onDisk(run, 'outputs/draft.md');
  assert.equal(lastLine(brief(run, 'review-approval').stdout), `Review: ${fromRoot(run, 'outputs/draft.md')}`);
});

test('Review line: a declared file the summary left out is named after the registered ones, within the cap', t => {
  const { run } = atVerificationApproval(t, { user_docs_enabled: false });
  write(run, { node_summaries: { verification: { ...SUMMARY, artifacts: [{ path: 'verification/implementation-verification.md', label: 'Report', role: 'primary' }] } } });
  onDisk(run, 'verification/implementation-verification.md');
  // Not written yet: nothing more is named.
  assert.equal(lastLine(brief(run, 'verification-approval').stdout), `Review: ${fromRoot(run, 'verification/implementation-verification.md')}`);
  onDisk(run, 'verification/test-suite-results.md');
  assert.equal(lastLine(brief(run, 'verification-approval').stdout),
    `Review: ${fromRoot(run, 'verification/implementation-verification.md')}, ${fromRoot(run, 'verification/test-suite-results.md')}`);
  // Three registered files fill the cap: a declared one never displaces them.
  const three = ['verification/implementation-verification.md', 'verification/code-risk-review.md', 'verification/spec-review.md'];
  for (const file of three) onDisk(run, file);
  write(run, { node_summaries: { verification: { ...SUMMARY, artifacts: three.map(file => ({ path: file, label: null, role: 'review' })) } } });
  const capped = lastLine(brief(run, 'verification-approval').stdout);
  for (const file of three) assert.ok(capped.includes(fromRoot(run, file)), file);
  assert.doesNotMatch(capped, /test-suite-results/);
});

test('Review line: without a dashboard and with nothing on disk to review there is no line at all', t => {
  const run = scratch(t);
  freeze(run, { orchestrator: { options: { html_output: false } } });
  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: SUMMARY } });
  const text = brief(run, 'approval').stdout;
  assert.equal(lastLine(text), 'Next: Implementation');
  assert.doesNotMatch(text, /Review:|Dashboard/);
});

test('Review line: it is never trimmed, and the brief still keeps inside the budget', t => {
  const run = atApproval(t, { ...LONG, artifacts: [{ path: 'analysis/report.md', label: 'Report', html: null }] });
  onDisk(run, 'analysis/report.md');
  const text = brief(run, 'approval').stdout;
  assert.ok(text.length <= BUDGET, `brief is ${text.length} characters`);
  assert.equal(lastLine(text), `Review: ${fromRoot(run, 'analysis/report.md')}`);
});

/**
 * A run at a gate closing a specification and a stretch that drew `screens` screens into its
 * declared folder. `register` says what the drawing step's summary names: each screen, the
 * folder alone, or nothing, leaving the declared outputs to speak for it.
 */
function mockupsRun(t, screens, register = 'screens') {
  const run = scratch(t);
  const definition = path.join(run.root, 'drawing.yml');
  fs.writeFileSync(definition, [
    'name: development', 'version: 1', 'nodes:',
    '  spec:', '    uses: "direct:spec"', '    needs: []', '    outputs: {artifacts: {spec: analysis/spec.md}}',
    '  mockups:', '    uses: "direct:mockups"', '    needs: [spec]', '    outputs: {artifacts: {mockups: analysis/mockups}}',
    '  approval:', '    type: gate', '    needs: [spec, mockups]', '    ask: "Specification complete. Continue?"',
    '    options: {go-on: continue, halt: stop}',
    '  wrap-up: {uses: "direct:wrap-up", needs: [approval]}', '',
  ].join('\n'));
  fs.writeFileSync(path.join(run.root, 'drawing.md'),
    '# Drawing — node prose\n\n## `spec`\n\nS.\n\n## `mockups`\n\nM.\n\n## `wrap-up`\n\nW.\n');
  freeze(run, { definition });
  onDisk(run, 'analysis/spec.md');
  const drawn = Array.from({ length: screens }, (_, index) => `analysis/mockups/screen-${index + 1}.html`);
  for (const file of drawn) onDisk(run, file, '<p>screen</p>\n');
  write(run, {
    nodes: { spec: { status: 'completed' }, mockups: { status: 'completed' } },
    node_summaries: {
      spec: { summary: 'Specified.', artifacts: [{ path: 'analysis/spec.md', label: 'Specification', role: 'primary' }] },
      mockups: {
        summary: 'Drew the screens.',
        ...(register === 'screens' ? { artifacts: drawn.map((file, index) => ({ path: file, label: `Screen ${index + 1}`, role: 'review' })) } : {}),
        ...(register === 'folder' ? { artifacts: [{ path: 'analysis/mockups', role: 'review' }] } : {}),
      },
    },
  });
  return run;
}

test('Review line: a step whose files outnumber the list is named once by its declared folder, so no screen is dropped', t => {
  const run = mockupsRun(t, 3);
  assert.equal(lastLine(brief(run, 'approval').stdout),
    `Review: ${fromRoot(run, 'analysis/spec.md')}, ${fromRoot(run, 'analysis/mockups')}/`);
  const checkpoint = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--checkpoint']).stdout);
  assert.deepEqual(checkpoint.review, [
    { path: 'analysis/spec.md', label: 'Specification', html: null, role: 'primary' },
    { path: 'analysis/mockups/', label: 'Mockups, 3 files', html: null, role: 'review' },
  ]);
  assert.equal(picker(run, 'approval').code, 0);
  const panel = JSON.parse(fs.readFileSync(path.join(run.dir, 'display/next.json'), 'utf8'));
  const part = panel.parts.find(each => each.key === 'review');
  assert.deepEqual(part.files.map(file => file.label), ['spec.md', 'mockups']);
  assert.equal(part.more, 0);
});

test('Review line: files that fit the list are each named, even inside a declared folder', t => {
  const run = mockupsRun(t, 2);
  assert.equal(lastLine(brief(run, 'approval').stdout), `Review: ${[
    'analysis/spec.md', 'analysis/mockups/screen-1.html', 'analysis/mockups/screen-2.html',
  ].map(file => fromRoot(run, file)).join(', ')}`);
});

test('Review line: a step that registered only its folder is named by it, so the prototypes reach the gate', t => {
  const run = mockupsRun(t, 3, 'folder');
  // The studio's own manifest is bookkeeping, never counted as a screen.
  onDisk(run, 'analysis/mockups/.mockups.json', '{}\n');
  assert.equal(lastLine(brief(run, 'approval').stdout),
    `Review: ${fromRoot(run, 'analysis/spec.md')}, ${fromRoot(run, 'analysis/mockups')}/`);
  const checkpoint = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--checkpoint']).stdout);
  assert.deepEqual(checkpoint.review, [
    { path: 'analysis/spec.md', label: 'Specification', html: null, role: 'primary' },
    { path: 'analysis/mockups/', label: 'Mockups, 3 files', html: null, role: 'review' },
  ]);
});

test('Review line: a declared folder holding one file is named as that file', t => {
  const run = mockupsRun(t, 1, 'nothing');
  assert.equal(lastLine(brief(run, 'approval').stdout),
    `Review: ${fromRoot(run, 'analysis/spec.md')}, ${fromRoot(run, 'analysis/mockups/screen-1.html')}`);
  const checkpoint = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--checkpoint']).stdout);
  assert.deepEqual(checkpoint.review, [
    { path: 'analysis/spec.md', label: 'Specification', html: null, role: 'primary' },
    { path: 'analysis/mockups/screen-1.html', label: null, html: null, role: null },
  ]);
  assert.equal(picker(run, 'approval').code, 0);
  const panel = JSON.parse(fs.readFileSync(path.join(run.dir, 'display/next.json'), 'utf8'));
  assert.deepEqual(panel.parts.find(each => each.key === 'review').files.map(file => file.label), ['spec.md', 'screen-1.html']);
});

/**
 * A run at a gate closing a specification and a step whose summary registers the folder
 * `analysis/work-context` as `artifact` says, holding the files `held` names.
 */
function contextRun(t, held, artifact = {}) {
  const run = mockupsRun(t, 0, 'nothing');
  for (const file of held) onDisk(run, `analysis/work-context/${file}`);
  write(run, { node_summaries: { mockups: { artifacts: [{ path: 'analysis/work-context', ...artifact }] } } });
  return run;
}

const reviewOf = run => JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--checkpoint']).stdout).review;

test('Review line: a registered folder holding one file is that file, with its page, its registered label and its role', t => {
  const run = contextRun(t, ['context.md'], { label: 'Context pack', role: 'review' });
  // Bookkeeping beside the document is not a second file.
  onDisk(run, 'analysis/work-context/.manifest.json', '{}\n');
  assert.deepEqual(reviewOf(run)[1], { path: 'analysis/work-context/context.md', label: 'Context pack', html: null, role: 'review' });
  assert.equal(lastLine(brief(run, 'approval').stdout),
    `Review: ${fromRoot(run, 'analysis/spec.md')}, ${fromRoot(run, 'analysis/work-context/context.md')}`);
});

test('Review line: the one file a folder holds is named where it lies, a level deeper too', t => {
  const run = contextRun(t, ['pack/context.md']);
  assert.deepEqual(reviewOf(run)[1], { path: 'analysis/work-context/pack/context.md', label: null, html: null, role: null });
});

test('Review line: a folder and its sub-folder holding the same one file name it once', t => {
  const run = contextRun(t, ['pack/context.md']);
  write(run, { node_summaries: { mockups: { artifacts: [
    { path: 'analysis/work-context', label: 'Context pack' }, { path: 'analysis/work-context/pack', label: 'Pack' },
  ] } } });
  assert.deepEqual(reviewOf(run), [
    { path: 'analysis/spec.md', label: 'Specification', html: null, role: 'primary' },
    { path: 'analysis/work-context/pack/context.md', label: 'Context pack', html: null, role: null },
  ]);
});

test('Review line: a document and its page alone in a folder are that document, with its page', t => {
  const run = contextRun(t, ['context.md', 'context.html'], { role: 'review' });
  assert.deepEqual(reviewOf(run)[1], { path: 'analysis/work-context/context.md', label: null, html: 'analysis/work-context/context.html', role: 'review' });
  assert.equal(lastLine(brief(run, 'approval').stdout),
    `Review: ${fromRoot(run, 'analysis/spec.md')}, ${fromRoot(run, 'analysis/work-context/context.md')} (HTML: context.html)`);
});

test('Review line: a document beside another document\'s page is two files, named by the folder', t => {
  const run = contextRun(t, ['context.md', 'notes.html']);
  assert.deepEqual(reviewOf(run)[1], { path: 'analysis/work-context/', label: 'Work context, 2 files', html: null, role: null });
  assert.equal(lastLine(brief(run, 'approval').stdout),
    `Review: ${fromRoot(run, 'analysis/spec.md')}, ${fromRoot(run, 'analysis/work-context')}/`);
});

test('Review line: a one-file folder registered with a page elsewhere names the file with that page', t => {
  const run = contextRun(t, ['context.md'], { html: 'outputs/context.html', role: 'review' });
  onDisk(run, 'outputs/context.html', '<p>page</p>\n');
  assert.deepEqual(reviewOf(run)[1], { path: 'analysis/work-context/context.md', label: null, html: 'outputs/context.html', role: 'review' });
  assert.equal(lastLine(brief(run, 'approval').stdout),
    `Review: ${fromRoot(run, 'analysis/spec.md')}, ${fromRoot(run, 'analysis/work-context/context.md')} (HTML: ${fromRoot(run, 'outputs/context.html')})`);
});

test('Review line: a one-file folder registered as evidence or a log is not named', t => {
  for (const role of ['evidence', 'log']) {
    const run = contextRun(t, ['context.md'], { role });
    assert.deepEqual(reviewOf(run).map(each => each.path), ['analysis/spec.md'], role);
  }
});

/**
 * A run at a gate closing the nodes `shape` lists, each a direct node whose summary registers the
 * artifacts it is given and whose files are on disk, as the research foundation and its stretch do.
 */
function explainerRun(t, nodes) {
  const run = scratch(t);
  const definition = path.join(run.root, 'explaining.yml');
  const ids = Object.keys(nodes);
  fs.writeFileSync(definition, [
    'name: development', 'version: 1', 'nodes:',
    ...ids.flatMap((id, index) => [`  ${id}:`, `    uses: "direct:${id}"`, `    needs: [${index ? ids[index - 1] : ''}]`]),
    '  approval:', '    type: gate', `    needs: [${ids.join(', ')}]`, '    ask: "Research complete. Continue?"',
    '    options: {go-on: continue, halt: stop}',
    '  wrap-up: {uses: "direct:wrap-up", needs: [approval]}', '',
  ].join('\n'));
  fs.writeFileSync(path.join(run.root, 'explaining.md'),
    `# Explaining — node prose\n\n${[...ids, 'wrap-up'].map(id => `## \`${id}\`\n\nN.\n`).join('\n')}`);
  freeze(run, { definition });
  for (const id of ids) {
    for (const artifact of nodes[id]) {
      onDisk(run, artifact.path);
      if (artifact.html) onDisk(run, artifact.html);
    }
    write(run, { nodes: { [id]: { status: 'completed' } }, node_summaries: { [id]: { summary: `Wrote ${id}.`, artifacts: nodes[id] } } });
  }
  return run;
}

test('Review line: a direct node\'s HTML-only primary page leads, then the report with its page, then the synthesis; the brief is cut by the cap of three', t => {
  const run = explainerRun(t, {
    foundation: [
      { path: 'outputs/research-explainer.html', label: 'Explainer', role: 'primary' },
      { path: 'outputs/research-report.md', label: 'Report', role: 'primary', html: 'outputs/research-report.html' },
      { path: 'analysis/synthesis.md', label: 'Synthesis', role: 'review' },
      { path: 'planning/brief.md', label: 'Brief', role: 'review' },
    ],
  });
  assert.equal(lastLine(brief(run, 'approval').stdout),
    `Review: ${fromRoot(run, 'outputs/research-explainer.html')}, ${fromRoot(run, 'outputs/research-report.md')} (HTML: research-report.html), ${fromRoot(run, 'analysis/synthesis.md')}`);
  const checkpoint = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--checkpoint']).stdout);
  assert.deepEqual(checkpoint.review.slice(0, 2), [
    { path: 'outputs/research-explainer.html', label: 'Explainer', html: null, role: 'primary' },
    { path: 'outputs/research-report.md', label: 'Report', html: 'outputs/research-report.html', role: 'primary' },
  ]);
});

test('Review line: a direct node\'s HTML-only primary page comes before a stretch node\'s exploration', t => {
  const run = explainerRun(t, {
    brainstorm: [{ path: 'outputs/solution-exploration.md', label: 'Exploration', role: 'review' }],
    convergence: [{ path: 'outputs/research-explainer.html', label: 'Explainer', role: 'primary' }],
  });
  assert.equal(lastLine(brief(run, 'approval').stdout), `Review: ${['outputs/research-explainer.html', 'outputs/solution-exploration.md'].map(file => fromRoot(run, file)).join(', ')}`);
});

test('Review line: an empty folder is not named', t => {
  const run = mockupsRun(t, 0, 'folder');
  fs.mkdirSync(path.join(run.dir, 'analysis/mockups'), { recursive: true });
  onDisk(run, 'analysis/mockups/.mockups.json', '{}\n');
  assert.equal(lastLine(brief(run, 'approval').stdout), `Review: ${fromRoot(run, 'analysis/spec.md')}`);
  assert.deepEqual(reviewOf(run).map(each => each.path), ['analysis/spec.md']);
});

test('Review line: a folder holding a file the list names is not named beside it', t => {
  const run = mockupsRun(t, 1, 'screens');
  write(run, { node_summaries: { mockups: { artifacts: [
    { path: 'analysis/mockups/screen-1.html', label: 'Screen 1', role: 'review' },
    { path: 'analysis/mockups', role: 'review' },
  ] } } });
  assert.equal(lastLine(brief(run, 'approval').stdout), `Review: ${[
    'analysis/spec.md', 'analysis/mockups/screen-1.html',
  ].map(file => fromRoot(run, file)).join(', ')}`);
});

test('Review line: the one file of a folder, also registered on its own, is named once and as it was registered', t => {
  const own = { path: 'analysis/mockups/screen-1.html', label: 'Screen 1', role: 'review' };
  const folder = { path: 'analysis/mockups', label: 'Screens', role: 'primary' };
  for (const artifacts of [[own, folder], [folder, own]]) {
    const run = mockupsRun(t, 1, 'nothing');
    write(run, { node_summaries: { mockups: { artifacts } } });
    assert.deepEqual(reviewOf(run), [
      { path: 'analysis/spec.md', label: 'Specification', html: null, role: 'primary' },
      { path: 'analysis/mockups/screen-1.html', label: 'Screen 1', html: null, role: 'review' },
    ]);
  }
});

test('Review line: a registered folder holding two files stays one folder entry', t => {
  const run = mockupsRun(t, 2, 'folder');
  assert.deepEqual(reviewOf(run)[1], { path: 'analysis/mockups/', label: 'Mockups, 2 files', html: null, role: 'review' });
});

test('Review line: a folder without a label says what it holds by its declared name, the nearest one above it, or its own', t => {
  const labelled = (held, artifact) => {
    const run = mockupsRun(t, 0, 'nothing');
    for (const file of ['one.html', 'two.html']) onDisk(run, `${held}/${file}`, '<p>page</p>\n');
    write(run, { node_summaries: { mockups: { artifacts: [{ path: held, role: 'review', ...artifact }] } } });
    return reviewOf(run)[1].label;
  };
  assert.equal(labelled('analysis/mockups'), 'Mockups, 2 files');
  assert.equal(labelled('analysis/mockups/v2'), 'Mockups, 2 files', 'a folder inside a declared one goes by its name');
  assert.equal(labelled('analysis/api_notes'), 'API notes, 2 files');
  assert.equal(labelled('analysis/2026-01'), '2 files', 'no word to say');
  assert.equal(labelled('analysis/mockups', { label: 'Three directions' }), 'Three directions', 'a given label stays as given');
});

test('Review line: the label a step gave its folder stays when the folder\'s files outnumber the list', t => {
  const run = mockupsRun(t, 3);
  const { artifacts } = readState(run).node_summaries.mockups;
  write(run, { node_summaries: { mockups: { artifacts: [...artifacts.filter(each => each.path !== 'analysis/mockups'), { path: 'analysis/mockups', label: 'Three directions', role: 'review' }] } } });
  assert.deepEqual(reviewOf(run)[1], { path: 'analysis/mockups/', label: 'Three directions', html: null, role: 'review' });
});

test('checkpoint: a step the definition gives no title reads in sentence case, a known acronym in capitals', t => {
  const run = scratch(t);
  const definition = path.join(run.root, 'untitled.yml');
  fs.writeFileSync(definition, [
    'name: development', 'version: 1', 'nodes:',
    '  shape-notes-ui: {uses: "direct:shape-notes-ui", needs: []}',
    '  approval:', '    type: gate', '    needs: [shape-notes-ui]', '    ask: "Shaped. Continue?"',
    '    options: {go-on: continue, halt: stop}',
    '  deliver-notes-api: {uses: "direct:deliver-notes-api", needs: [approval]}', '',
  ].join('\n'));
  fs.writeFileSync(path.join(run.root, 'untitled.md'),
    '# Untitled — node prose\n\n## `shape-notes-ui`\n\nS.\n\n## `deliver-notes-api`\n\nD.\n');
  freeze(run, { definition });
  write(run, { nodes: { 'shape-notes-ui': { status: 'completed' } }, node_summaries: { 'shape-notes-ui': SUMMARY } });
  const checkpoint = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--checkpoint']).stdout);
  assert.equal(checkpoint.next.title, 'Deliver notes API');
  assert.equal(checkpoint.closed[0].title, 'Shape notes UI');
  assert.equal(checkpoint.options.find(option => option.id === 'go-on').label, 'Go on');
  assert.match(lastLine(brief(run, 'approval').stdout), /^Next: Deliver notes API$/);
});

/** A two-node run of a definition whose gate asks `ask`. */
function askingRun(t, ask) {
  const run = scratch(t);
  const definition = path.join(run.root, 'asking.yml');
  fs.writeFileSync(definition, [
    'name: development', 'version: 1', 'nodes:',
    '  analysis: {uses: "direct:analysis", needs: []}',
    '  approval:', '    type: gate', '    needs: [analysis]', `    ask: ${JSON.stringify(ask)}`,
    '    options: {go-on: continue, halt: stop}',
    '  design: {uses: "direct:design", needs: [approval], when: "${inputs.design}"}',
    '  wrap-up: {uses: "direct:wrap-up", needs: [design]}',
    'inputs:', '  design: {type: bool, required: false, default: false}',
    'display:', '  titles: {analysis: Research foundation, design: High-level design, wrap-up: Completion}', '',
  ].join('\n'));
  fs.writeFileSync(path.join(run.root, 'asking.md'),
    '# Asking — node prose\n\n## `analysis`\n\nA.\n\n## `design`\n\nD.\n\n## `wrap-up`\n\nW.\n');
  freeze(run, { definition });
  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'Answered.' } } });
  return run;
}

test('question: the ask names the finished work, never the frozen destination a guard skips', t => {
  const run = askingRun(t, 'Research foundation complete (initialized, planned, gathered, synthesized). Continue to high-level design?');
  const result = picker(run, 'approval');
  assert.match(result.question, /^Next: Completion \(skipping High-level design\)$/m);
  assert.equal(askOf(result), 'Research foundation complete. Ready to go on?');
});

test('question: an ask that is only a destination becomes the closing phase, complete', t => {
  assert.equal(askOf(picker(askingRun(t, 'Continue to implementation planning?'), 'approval')), 'Research foundation complete. Ready to go on?');
});

test('question: an ask that does not ask to continue is kept as written; one that does asks whether the work is ready', t => {
  assert.equal(askOf(picker(askingRun(t, 'Scans finished. Start the deep audit?'), 'approval')), 'Scans finished. Start the deep audit?');
  assert.equal(askOf(picker(askingRun(t, 'Gap analysis complete. Continue?'), 'approval')), 'Gap analysis complete. Ready to go on?');
});

test('picker: a risk written with the change it needs offers the risk, then that change', t => {
  const run = atReview(t, { review: { risks: ['open: list(null) now throws, where it used to return every note → Keep list(null) returning every note'] } });
  const { suggestions } = picker(run, 'review-approval').options.find(option => option.id === 'send-back');
  assert.deepEqual(suggestions[0], {
    label: 'list(null) now throws, where it used to return every note',
    description: 'Keep list(null) returning every note',
    note: 'list(null) now throws, where it used to return every note — Keep list(null) returning every note',
    recommended: false,
  });
});

test('picker: a revise names no earlier revise of the same document chosen at another gate; the run\'s record keeps it', t => {
  const run = atReview(t);
  sendBack(run);
  rerun(run);
  write(run, { nodes: { 'review-approval': { status: 'completed' } } });
  write(run, { nodes: { publish: { status: 'completed' } }, node_summaries: { publish: { summary: 'Published.' } } });
  const redo = picker(run, 'final-approval').options.find(option => option.id === 'redo-draft');
  // An option sentence names no step and no other checkpoint.
  assert.doesNotMatch(redo.description, /already revised|Draft|Review approval/);
  assert.equal(readState(run).workflow.nodes['review-approval'].attempt, 2, 'the earlier revise stays in the run\'s record');
  const kept = checkpointOf(run, 'final-approval').options.find(option => option.id === 'redo-draft');
  assert.ok(kept.reruns.some(each => each.node === 'draft'), 'what the revise re-runs stays as data');
});

// ---------------------------------------------------------------------------
// picker profiles: what each asking tool takes
// ---------------------------------------------------------------------------

/** The picker `--json --picker=<profile>` returns, parsed; the exit code beside it. */
function profiled(run, node, profile) {
  const result = verb(['gate-brief', `--state=${run.state}`, `--node=${node}`, '--json', `--picker=${profile}`]);
  return { code: result.code, stderr: result.stderr, ...(result.stdout ? JSON.parse(result.stdout) : {}) };
}

/** A run paused at a gate whose own options fill four slots: continue, two revises and a stop. */
function atFullGate(t) {
  const run = scratch(t);
  const definition = path.join(run.root, 'full.yml');
  fs.writeFileSync(definition, [
    'name: development', 'version: 1', 'nodes:',
    '  analysis: {uses: "direct:analysis", needs: []}',
    '  approval:', '    type: gate', '    needs: [analysis]', '    ask: "Direction ready?"',
    '    options:',
    '      continue-past-analysis: continue',
    '      refine: {effect: revise, reruns: analysis}',
    '      rethink: {effect: revise, reruns: analysis}',
    '      stop-development: stop', '',
  ].join('\n'));
  fs.writeFileSync(path.join(run.root, 'full.md'), '# Full workflow — node prose\n\n## `analysis`\n\nWrite the report.\n');
  freeze(run, { definition });
  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: SUMMARY } });
  return run;
}

test('picker rich: the question is the checkpoint at a glance, an open risk whole ahead of the decisions, then the ask; More details holds the rest', t => {
  const long = 'The fixture corpus is thin. It covers two of the five dialects, so a regression in the others would pass unseen.';
  const run = atApproval(t, { ...SUMMARY, risks: [long] });
  const result = profiled(run, 'approval', 'rich');
  assert.equal(result.code, 0, result.stderr);
  const [recommended, stop, more] = result.options;
  assert.equal(recommended.recommended, true);
  assert.equal(result.question, [
    'Done: Two gaps found in the parser.',
    'Next: Implementation',
    'Open risks:',
    `- ${long}`,
    'Decided by the run:',
    '- Patch the tokenizer — scope analysis',
    'Approve the scope?',
  ].join('\n'));
  assert.equal(stop.description, 'Ends the run here. Kept: the dashboard. Not run: 2 later phases.');
  assert.equal(more.description, 'Asks this again with the full brief in the question. Nothing is recorded.');
  assert.ok(result.more_details.includes(`- ${long}`), 'More details has the risk whole');
  assert.match(result.more_details, /\*\*Open\*\*/);
  assert.ok(!/Dashboard:|file:\/\//.test(result.question + recommended.description), 'neither names the dashboard: it is already open');
});

test('picker rich: the question keeps within its limit, every description within its own, and Next and the ask survive whole', t => {
  const sentence = 'The parser drops a trailing token when the line ends in a comment. ';
  const shapes = [
    { summary: sentence.repeat(120).trim(), risks: Array.from({ length: 40 }, (_, index) => `Risk ${index}: ${sentence.repeat(3).trim()}`) },
    { summary: 'Short.', decisions: Array.from({ length: 30 }, (_, index) => `Decision ${index}: ${sentence.repeat(4).trim()}`) },
    { summary: sentence.repeat(40).trim(), headline: sentence.repeat(3).trim(), decisions: [sentence.repeat(10).trim()], risks: [sentence.repeat(10).trim()] },
  ];
  for (const shape of shapes) {
    const { question, options } = profiled(atApproval(t, { ...SUMMARY, ...shape }), 'approval', 'rich');
    assert.ok(question.length <= QUESTION_MAX, `question is ${question.length} characters:\n${question}`);
    assert.match(question, /^Next: Implementation$/m);
    assert.equal(question.split('\n').at(-1), 'Approve the scope?');
    assert.doesNotMatch(question, /…/, 'nothing is cut at a word');
    for (const option of options) assert.ok(option.description.length <= DESCRIPTION_MAX, `${option.id}: ${option.description}`);
  }
});

test('picker plain: the question carries the glance then the ask, and each title carries what it does', t => {
  const run = atApproval(t);
  const result = profiled(run, 'approval', 'plain');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.picker, 'plain');
  assert.equal(result.question, [
    'Done: Two gaps found in the parser.',
    'Next: Implementation',
    'Open risks:',
    '- The fixture corpus is thin',
    'Decided by the run:',
    '- Patch the tokenizer — scope analysis',
    'Approve the scope?',
  ].join('\n'));
  assert.deepEqual(result.options, [
    { id: 'continue', label: 'Continue to implementation (Recommended)', recommended: true },
    { id: 'stop-here', label: 'Stop here — keeps everything written so far', recommended: false },
    { id: 'more-details', label: 'More details', recommended: false, details: true },
  ]);
});

test('picker plain: the form is the asking tool\'s arguments — the question whole, one property, every option', t => {
  for (const [run, node] of [[atApproval(t), 'approval'], [atReview(t), 'review-approval'], [atFullGate(t), 'approval']]) {
    const result = profiled(run, node, 'plain');
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(Object.keys(result).filter(key => !['code', 'stderr'].includes(key)).slice(0, 3), ['ok', 'picker', 'form'], 'the form comes first, ahead of anything a cut output loses');
    assert.equal(result.form.message, result.question);
    assert.deepEqual(result.form.requestedSchema.required, ['decision']);
    const properties = result.form.requestedSchema.properties;
    assert.deepEqual(Object.keys(properties), ['decision'], 'no note or other property beside the choice');
    assert.equal(properties.decision.title, result.header);
    assert.deepEqual(properties.decision.oneOf, result.options.map(option => ({ const: option.id, title: option.label })));
    assert.equal(properties.decision.default, result.options.find(option => option.recommended).id);
    const offered = properties.decision.oneOf.map(choice => choice.const);
    for (const id of profiled(run, node, 'rich').options.map(option => option.id).filter(id => id !== 'more-details')) {
      assert.ok(offered.includes(id), `${node}: ${id} is a choice of the form, as on the rich profile`);
    }
  }
  assert.equal(profiled(atApproval(t), 'approval', 'rich').form, undefined, 'the rich profile carries no form');
});

test('picker profiles: every option keeps its id and order in both, so an answer records the same either way', t => {
  for (const run of [atApproval(t), atReview(t), atFullGate(t)]) {
    const node = fs.readFileSync(run.state, 'utf8').includes('review-approval') ? 'review-approval' : 'approval';
    const ids = profile => profiled(run, node, profile).options.map(option => option.id).filter(id => id !== 'more-details');
    assert.deepEqual(ids('rich'), ids('plain'));
    assert.deepEqual(ids('rich'), picker(run, node).options.map(option => option.id).filter(id => id !== 'more-details'));
  }
  const rich = profiled(atReview(t), 'review-approval', 'rich').options.find(option => option.id === 'send-back');
  assert.equal(rich.description, 'Sends it back with your note, then asks you again.');
  const revise = profiled(atReview(t), 'review-approval', 'plain').options.find(option => option.id === 'send-back');
  assert.equal(revise.note, true, 'a revise keeps what its note is asked from');
  assert.ok(revise.suggestions.length >= 2);
});

test('picker slots: a gate whose own options fill the four slots asks for "details" to be typed instead', t => {
  const run = atFullGate(t);
  const rich = profiled(run, 'approval', 'rich');
  assert.deepEqual(rich.options.map(option => option.id), ['continue-past-analysis', 'refine', 'rethink', 'stop-development']);
  assert.equal(rich.details, 'typed');
  assert.ok(rich.question.endsWith(' Type "details" for the full brief.'), rich.question);
  assert.ok(askOf(rich).endsWith(' Type "details" for the full brief.'), 'the sentence closes the ask\'s own line');
  const plain = profiled(run, 'approval', 'plain');
  assert.equal(plain.details, 'option', 'a tool that takes any number of choices always has the slot');
  assert.equal(plain.options.at(-1).id, 'more-details');
  assert.doesNotMatch(plain.question, /Type "details"/);
});

test('picker: More details is last and never recommended, in both profiles', t => {
  const run = atApproval(t, { ...SUMMARY, risks: ['recommend stop: nothing in the verdict is fixable'] });
  for (const profile of ['rich', 'plain']) {
    const { options } = profiled(run, 'approval', profile);
    assert.equal(options[0].id, 'stop-here');
    assert.equal(options.at(-1).id, 'more-details');
    assert.equal(options.filter(option => option.recommended).length, 1);
  }
});

test('picker: --picker is refused without --json, and an unknown profile is refused', t => {
  const run = atApproval(t);
  const alone = verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--picker=rich']);
  assert.equal(alone.code, 2);
  assert.match(alone.stderr, /--picker only with --json/);
  const driven = verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--oneline', '--picker=plain']);
  assert.equal(driven.code, 2);
  const unknown = verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--json', '--picker=fancy']);
  assert.equal(unknown.code, 2);
  assert.match(unknown.stderr, /rich or plain/);
});

test('picker: the driven form offers no More details', t => {
  const run = atApproval(t);
  assert.doesNotMatch(oneline(run, 'approval').stdout, /more-details|More details/);
});

// ---------------------------------------------------------------------------
// ceiling: the run's autonomy ceiling, on the driven request
// ---------------------------------------------------------------------------

const DEFAULT_CEILING = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'policy/questions-default-ceiling.json'), 'utf8'));

/** The sample run paused at `approval`, frozen by `engine` with `options` recorded. */
function atApprovalWith(t, engine, options = null) {
  const run = scratch(t);
  const { patch } = freezePatch({ orchestrator: options ? { options } : {} });
  for (const step of [patch, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: SUMMARY } }]) {
    const result = runScript(engine, ['write-state', `--state=${run.state}`], delegating(step));
    assert.equal(result.code, 0, result.stderr);
  }
  return run;
}

function requestBy(engine, run, node = 'approval') {
  const result = runScript(engine, ['gate-brief', `--state=${run.state}`, `--node=${node}`, '--request']);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('ceiling: a driven gate request carries the ceiling the run recorded, after every other key it has', t => {
  const run = atApprovalWith(t, ENGINE, { ceiling: 'decide' });
  const request = requestBy(ENGINE, run);
  assert.equal(request.ceiling, 'decide');
  assert.equal(Object.keys(request).at(-1), 'ceiling', 'no policy classes the gate, so no triage follows it');
  assert.equal(Object.hasOwn(request.context.checkpoint, 'ceiling'), false, 'the checkpoint does not repeat it');
});

test('ceiling: a run with no ceiling of its own, under a policy whose hash it did not record, carries none', t => {
  const engine = scratchPlugin(t, { policy: DEFAULT_CEILING });
  const unmatched = requestBy(engine, atApprovalWith(t, ENGINE));
  assert.equal(Object.hasOwn(unmatched, 'ceiling'), false);
  assert.equal(Object.hasOwn(requestBy(ENGINE, atApprovalWith(t, ENGINE)), 'ceiling'), false, 'nor under the built-in policy, which names no default');
  // Control: the same policy recorded at the freeze gives its default.
  assert.equal(requestBy(engine, atApprovalWith(t, engine)).ceiling, 'advice');
});

// ---------------------------------------------------------------------------
// several continues: a gate that decides an optional step
// ---------------------------------------------------------------------------

const OPTIONAL_STEP = path.join(FIXTURES, 'definitions/optional-step.yml');

/** The optional-step run paused at its first gate, the specification's summary recorded as given. */
function atOptionalGate(t, summary = {}) {
  const run = scratch(t);
  freeze(run, { definition: OPTIONAL_STEP });
  write(run, {
    nodes: { specification: { status: 'completed' } },
    node_summaries: { specification: { summary: 'Wrote the specification.', ...summary } },
  });
  return run;
}

function checkpointOf(run, node = 'specification-approval') {
  const result = verb(['gate-brief', `--state=${run.state}`, `--node=${node}`, '--checkpoint']);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('gate-brief: each continue that sets the gate\'s values is walked on its own answer', t => {
  const run = atOptionalGate(t);
  const checkpoint = checkpointOf(run);
  const [audit, planning] = checkpoint.options.filter(option => option.effect === 'continue');
  assert.equal(audit.id, 'continue-to-audit');
  assert.deepEqual(audit.sets, { audit_enabled: true });
  assert.equal(audit.next.node, 'audit');
  assert.equal(audit.consequence, 'Approves this and goes on.', 'where each continue leads stays in its next, not its sentence');
  assert.equal(planning.id, 'continue-to-planning');
  assert.deepEqual(planning.sets, { audit_enabled: false });
  assert.equal(planning.next.node, 'planning');
  assert.deepEqual(planning.next.skipped.map(each => each.node), ['audit']);
  assert.equal(planning.consequence, 'Approves this and goes on.');
  assert.equal(checkpoint.recommended.option, 'continue-to-audit', 'without a recommendation the first continue in written order');
  assert.deepEqual(checkpoint.next, audit.next, 'the checkpoint\'s next is the recommended continue\'s');
});

test('gate-brief: a bare Continue label on a setting continue is completed from its own walk', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-optional-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const definition = path.join(dir, 'optional-step.yml');
  fs.writeFileSync(definition, fs.readFileSync(OPTIONAL_STEP, 'utf8')
    .replace('continue-to-audit: "Continue to the specification audit"', 'continue-to-audit: Continue')
    .replace('continue-to-planning: "Continue to planning, skip the audit"', 'continue-to-planning: Continue'));
  fs.copyFileSync(OPTIONAL_STEP.replace(/\.yml$/, '.md'), path.join(dir, 'optional-step.md'));
  const run = scratch(t);
  freeze(run, { definition });
  write(run, { nodes: { specification: { status: 'completed' } }, node_summaries: { specification: { summary: 'Wrote it.' } } });
  const labels = Object.fromEntries(checkpointOf(run).options.map(option => [option.id, option.label]));
  assert.equal(labels['continue-to-audit'], 'Continue to specification audit');
  assert.equal(labels['continue-to-planning'], 'Continue to planning');
});

test('gate-brief: the closing node\'s recommends picks the continue, and its reason rides on the option in both pickers', t => {
  const run = atOptionalGate(t, { recommends: { option: 'continue-to-planning', reason: 'the change is two lines' } });
  const checkpoint = checkpointOf(run);
  assert.deepEqual(checkpoint.recommended, { option: 'continue-to-planning', reason: 'the change is two lines' });
  assert.deepEqual(checkpoint.next.node, 'planning');
  const planning = checkpoint.options.find(option => option.id === 'continue-to-planning');
  assert.equal(planning.consequence, 'Approves this and goes on. The change is two lines.');

  const rich = picker(run, 'specification-approval');
  assert.equal(rich.options[0].id, 'continue-to-planning');
  assert.equal(rich.options[0].description, 'Approves this and goes on. The change is two lines.');
  assert.match(rich.question, /^Done: Wrote the specification\.\nNext \(continue to planning, skip the audit\): Planning \(skipping Specification audit\)\nNext \(continue to the specification audit\): Specification audit/,
    'each continue names its own next, in the options\' order');
  // The consequence carries the reason, so no "Why recommended" repeats it.
  for (const option of rich.options) assert.doesNotMatch(option.description, /Why recommended/, option.id);
  // Four options fill the picker, so the full brief is asked for by typing.
  assert.equal(rich.options.length, 4);
  assert.equal(rich.details, 'typed');
  assert.match(rich.question, /Type "details" for the full brief\.$/);

  const plain = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=specification-approval', '--json', '--picker=plain']).stdout);
  assert.equal(plain.options[0].label, 'Continue to planning, skip the audit — the change is two lines (Recommended)');
  assert.match(plain.question, /Next \(continue to planning, skip the audit\): Planning \(skipping Specification audit\)\nNext \(continue to the specification audit\): Specification audit/,
    'the Next lines in the options\' order, the recommended continue first');
  assert.doesNotMatch(plain.question, /Why recommended/, 'the title carries the reason there, so the question does not repeat it');

  // A recommendation the engine worked out carries no reason of a step's, and its description adds none.
  const unreasoned = picker(atOptionalGate(t), 'specification-approval');
  assert.equal(unreasoned.options[0].recommended, true);
  for (const option of unreasoned.options) assert.doesNotMatch(option.description, /Why recommended/);
});

test('gate-brief --ask under the rich profile carries each option\'s description whole, the recommended one\'s reason in it', t => {
  const run = atOptionalGate(t, { recommends: { option: 'continue-to-planning', reason: 'the change is two lines' } });
  const shown = picker(run, 'specification-approval');
  const result = verb(['gate-brief', `--state=${run.state}`, '--node=specification-approval', '--ask', '--picker=rich']);
  assert.equal(result.code, 0, result.stderr);
  const at = result.stdout.indexOf('\n\n');
  const [question] = JSON.parse(result.stdout.slice(at + 2)).questions;
  assert.deepEqual(question.options.map(option => option.description), shown.options.map(option => option.description), 'each description as the picker builds it');
  assert.match(question.options[0].description, /The change is two lines\.$/);
  assert.ok(question.options.every(option => !('preview' in option)), 'no option carries a preview');
  // Four options fill the picker: the full brief is asked for by typing, so no answer line is More details'.
  assert.equal(question.options.length, 4);
  assert.match(question.question, /Type "details" for the full brief\.$/);
  const answers = result.stdout.slice(0, at).split('\n').slice(1);
  assert.deepEqual(answers.map(line => line.slice(0, line.indexOf('": ') + 2)), shown.options.map(option => `answer ${JSON.stringify(option.label)}:`));
  assert.ok(answers.every(line => !line.includes('never recorded')), 'every option is an answer');
});

test('gate-brief: a recommends naming no continue of this gate is passed over, and a stop risk still wins', t => {
  const run = atOptionalGate(t, { risks: [{ risk: 'The scope contradicts the brief', tag: 'stop' }], recommends: { option: 'continue-to-planning', reason: 'small' } });
  const checkpoint = checkpointOf(run);
  assert.equal(checkpoint.recommended.option, 'stop-here');
  assert.equal(checkpoint.recommended.reason, 'The scope contradicts the brief');
  assert.equal(checkpoint.next.node, 'planning', 'the next shown is still the preferred continue\'s');
  assert.equal(checkpoint.options.find(option => option.id === 'continue-to-planning').reason, undefined);
});

test('gate-brief: a closing node that recommends its revise has it recommended, the missing points named as its notes', t => {
  const run = atOptionalGate(t, {
    risks: [
      { risk: 'The agreed null on a miss is not in the specification', tag: 'open', change: 'state that revoking returns null on a miss' },
      { risk: 'The agreed exclusion of expiry is not stated', tag: 'open', change: 'name expiry as left out' },
    ],
    recommends: { option: 'revise-specification', reason: 'two agreed points are missing: null on a miss and the expiry exclusion' },
  });
  const checkpoint = checkpointOf(run);
  assert.deepEqual(checkpoint.recommended, { option: 'revise-specification', reason: 'two agreed points are missing: null on a miss and the expiry exclusion' });
  const revise = checkpoint.options.find(option => option.id === 'revise-specification');
  assert.equal(revise.recommended, true);
  assert.match(revise.consequence, /Two agreed points are missing: null on a miss and the expiry exclusion\.$/);
  assert.deepEqual(revise.suggestions.map(each => each.note).filter(note => /null on a miss|expiry as left out/.test(note)).length, 2,
    'each missing point is offered as a note');
  assert.equal(checkpoint.next.node, 'audit', 'the next shown is still the preferred continue\'s');
  assert.ok(checkpoint.options.filter(option => option.effect === 'continue').every(option => !option.recommended));

  const rich = picker(run, 'specification-approval');
  assert.equal(rich.options[0].id, 'revise-specification', 'the recommended revise is listed first');
  // The reason rides on the revise as it does on a continue: its description carries it, and its notes are asked once it is chosen.
  assert.equal(revise.reason, 'two agreed points are missing: null on a miss and the expiry exclusion');
  assert.match(rich.options[0].description, /Two agreed points are missing: null on a miss and the expiry exclusion\.$/);
  assert.ok(rich.options[0].note_question.options.length >= 2, 'the notes come in its note question');
  for (const option of rich.options.slice(1)) assert.doesNotMatch(option.description, /Two agreed points/);
  assert.match(rich.more_details, /^Recommended \(revise the specification\): Two agreed points are missing: null on a miss and the expiry exclusion\.$/m);

  const request = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=specification-approval', '--request']).stdout);
  assert.deepEqual(request.options.filter(option => option.recommended).map(option => option.id), ['revise-specification']);
  for (const option of request.options) {
    assert.deepEqual(Object.keys(option).filter(key => !['id', 'label', 'effect', 'description', 'recommended', 'note', 'suggestions'].includes(key)), [],
      'the request keeps its shape');
  }
  assert.doesNotMatch(oneline(run, 'specification-approval').stdout, /Recommended/, 'the driven summary names no recommendation; the request\'s options mark it');
});

test('gate-brief: a stop risk still wins over a recommended revise, and a spent revise falls back to the continue', t => {
  const stopped = atOptionalGate(t, {
    risks: [{ risk: 'The scope contradicts the brief', tag: 'stop' }],
    recommends: { option: 'revise-specification', reason: 'a point is missing' },
  });
  assert.equal(checkpointOf(stopped).recommended.option, 'stop-here');

  const spent = atOptionalGate(t, { recommends: { option: 'revise-specification', reason: 'a point is missing' } });
  // A gate asked past its ceiling of ten offers no revise.
  fs.writeFileSync(spent.state, fs.readFileSync(spent.state, 'utf8')
    .replace(/(    specification-approval: \{kind: gate, )status: pending/, '$1status: pending, attempt: 11'));
  assert.equal(readState(spent).workflow.nodes['specification-approval'].attempt, 11);
  const checkpoint = checkpointOf(spent);
  assert.equal(checkpoint.recommended.option, 'continue-to-audit');
  assert.equal(checkpoint.options.find(option => option.effect === 'revise'), undefined, 'no revise is left to recommend');
});

test('gate-brief: the driven forms carry every continue as an option, each with its own next in the checkpoint', t => {
  const run = atOptionalGate(t);
  const line = oneline(run, 'specification-approval').stdout;
  assert.doesNotMatch(line, /Next|Recommended/, 'the driven summary is the closing text alone');
  assert.ok(line.length <= BUDGET, 'the line keeps inside the budget');
  const checkpoint = checkpointOf(run);
  assert.equal(checkpoint.recommended.option, 'continue-to-audit');
  const nexts = Object.fromEntries(checkpoint.options.filter(option => option.next).map(option => [option.id, [option.next.title, option.next.skipped.map(each => each.title)]]));
  assert.deepEqual(nexts, { 'continue-to-audit': ['Specification audit', []], 'continue-to-planning': ['Planning', ['Specification audit']] });

  const request = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=specification-approval', '--request']).stdout);
  assert.deepEqual(request.options.map(option => [option.id, option.effect]), [
    ['continue-to-audit', 'continue'], ['continue-to-planning', 'continue'], ['revise-specification', 'revise'], ['stop-here', 'stop'],
  ]);
  for (const option of request.options) {
    assert.deepEqual(Object.keys(option).filter(key => !['id', 'label', 'effect', 'description', 'recommended', 'note', 'suggestions'].includes(key)), []);
  }

  const plain = brief(run, 'specification-approval').stdout;
  assert.match(plain, /Next \(continue to the specification audit\): Specification audit\nNext \(continue to planning, skip the audit\): Planning \(skipping Specification audit\)/);
});

test('gate-brief: a later gate reads the values the answer recorded on an earlier gate', t => {
  const run = atOptionalGate(t);
  write(run, {
    nodes: { 'specification-approval': { status: 'completed' } },
    node_summaries: { 'specification-approval': { answer: 'continue-to-audit' } },
  });
  write(run, { nodes: { audit: { status: 'completed' } }, node_summaries: { audit: { summary: 'Audited the specification.' } } });
  const result = brief(run, 'audit-approval');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^Next: Planning$/m);
  assert.equal(checkpointOf(run, 'audit-approval').next.title, 'Planning');
});

test('refusal: gate-brief-value-missing — a guard on a gate value the gate never recorded asks for the answer again', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-optional-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const definition = path.join(dir, 'later.yml');
  fs.writeFileSync(definition, [
    'name: later', 'version: 1', 'nodes:',
    '  draft: {uses: "direct:draft", needs: []}',
    '  first-approval:', '    type: gate', '    needs: [draft]', '    ask: "Drafted. Continue?"',
    '    options:', '      with-docs: {effect: continue, sets: {docs: true}}', '      without-docs: {effect: continue, sets: {docs: false}}', '      halt: stop',
    '  build: {uses: "direct:build", needs: [first-approval]}',
    '  build-approval:', '    type: gate', '    needs: [build]', '    ask: "Built. Continue?"', '    options: {go-on: continue, halt: stop}',
    '  docs: {uses: "direct:docs", needs: [build-approval], when: "${first-approval.values.docs}"}',
  ].join('\n') + '\n');
  fs.writeFileSync(path.join(dir, 'later.md'), '# Later\n\n## `draft`\n\nDraft.\n\n## `build`\n\nBuild.\n\n## `docs`\n\nDocs.\n');
  const run = scratch(t);
  freeze(run, { definition });
  write(run, { nodes: { draft: { status: 'completed' } }, node_summaries: { draft: { summary: 'Drafted.' } } });
  write(run, { nodes: { 'first-approval': { status: 'completed' } }, node_summaries: { 'first-approval': { answer: 'with-docs' } } });
  write(run, { nodes: { build: { status: 'completed' } }, node_summaries: { build: { summary: 'Built.' } } });
  assert.equal(checkpointOf(run, 'build-approval').next.title, 'Docs', 'the recorded value is read');
  // The values hand-removed, as a file an earlier build wrote would hold none.
  fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8').replace(/, values: \{docs: true\}/, ''));
  const result = oneline(run, 'build-approval');
  assert.equal(result.code, 1);
  assert.match(result.stderr, /gate-brief-value-missing: the guard \$\{first-approval\.values\.docs\} reads first-approval\.values\.docs, which the gate first-approval never recorded/);
  assert.match(result.stderr, /record first-approval's answer again through write-state/);
  assert.doesNotMatch(result.stderr, /"values"/, 'the hint never offers a values patch for a gate');
});

test('gate-brief: the display panel at a gate with several continues shows the recommended continue\'s next', t => {
  const run = atOptionalGate(t, { recommends: { option: 'continue-to-planning', reason: 'small change' } });
  assert.equal(picker(run, 'specification-approval').code, 0);
  const panel = JSON.parse(fs.readFileSync(path.join(run.dir, 'display/next.json'), 'utf8'));
  assert.ok(panel.glance.includes('Next: Planning (skipping Specification audit)'), JSON.stringify(panel.glance));
  assert.equal(panel.parts.find(part => part.key === 'next').text, 'Planning (skipping Specification audit)');
});

test('gate-brief --checkpoint: a host-answered question lands in decisions.host, never in operator or run, and a run without one has no host key', t => {
  const hostItem = {
    by: 'run', actor: { kind: 'host', id: 'copilot' }, question_id: 'scope', question: 'Which scope?', answer: 'Narrow', recommended: 'Wide', as_recommended: false,
  };
  const withHost = atApproval(t, { ...SUMMARY, decisions: [...SUMMARY.decisions, hostItem] });
  const cp = JSON.parse(verb(['gate-brief', `--state=${withHost.state}`, '--node=approval', '--checkpoint']).stdout);
  assert.deepEqual(cp.decisions.host, [{
    decision: 'Narrow', question: 'Which scope?', answer: 'Narrow', recommended: 'Wide', as_recommended: false, question_id: 'scope', node: 'analysis', host: 'copilot',
  }]);
  assert.equal(cp.decisions.operator.count, 0, 'not counted as an operator choice');
  assert.deepEqual(cp.decisions.run.map(item => item.decision), ['Patch the tokenizer'], 'not counted among the run\'s own');

  const without = JSON.parse(verb(['gate-brief', `--state=${atApproval(t).state}`, '--node=approval', '--checkpoint']).stdout);
  assert.equal(Object.hasOwn(without.decisions, 'host'), false);
});

// ---------------------------------------------------------------------------
// a node recorded skipped with no summary
// ---------------------------------------------------------------------------

/**
 * A fan-out whose gate closes a guarded step and an unguarded one, and can
 * send the draft back: written into the run's project, its prose beside it.
 */
function fanOut(run) {
  const definition = path.join(run.root, 'fan-skip.yml');
  fs.writeFileSync(definition, [
    'name: fan-skip',
    'version: 1',
    'nodes:',
    '  draft:',
    '    uses: direct:draft',
    '    needs: []',
    '    outputs:',
    '      values: {wide: bool}',
    '  extra:',
    '    uses: direct:extra',
    '    needs: [draft]',
    '    when: "${draft.values.wide}"',
    '  check:',
    '    uses: direct:check',
    '    needs: [draft]',
    '  review-approval:',
    '    type: gate',
    '    needs: [extra, check]',
    '    ask: "Checks complete. Continue?"',
    '    options:',
    '      go-on: continue',
    '      redo: {effect: revise, reruns: draft}',
    '      halt: stop',
    '  wrap-up:',
    '    uses: direct:wrap-up',
    '    needs: [review-approval]',
    'display:',
    '  titles: {draft: Draft, extra: Extra pass, check: Check, wrap-up: Wrap-up}',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(run.root, 'fan-skip.md'),
    ['# Fan skip', '', '## `draft`', '', 'Draft.', '', '## `extra`', '', 'Extra.', '', '## `check`', '', 'Check.', '', '## `wrap-up`', '', 'Wrap up.', ''].join('\n'));
  freeze(run, { definition });
}

/** The fan-out, the draft recorded with `wide`, at the gate once `extra` and `check` are written. */
function atFanGate(t, wide, extra) {
  const run = scratch(t);
  fanOut(run);
  write(run, { nodes: { draft: { status: 'completed', values: { wide } } }, node_summaries: { draft: { summary: 'Drafted.' } } });
  write(run, extra);
  write(run, { nodes: { check: { status: 'completed' } }, node_summaries: { check: { summary: 'Checked.' } } });
  return run;
}

test('gate-brief: a node recorded skipped with no summary reads Skipped. beside the node that ran', t => {
  const run = atFanGate(t, false, { nodes: { extra: { status: 'skipped' } } });
  assert.equal(Object.hasOwn(readState(run).node_summaries ?? {}, 'extra'), false);
  const result = brief(run, 'review-approval');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^Check: Checked\.$/m);
  assert.match(result.stdout, /^Extra pass: Skipped\.$/m);
});

test('stale summary: after a revise, a node recorded skipped with no summary reads Skipped.; one skipped with its own summary keeps it', t => {
  const run = atFanGate(t, true, { nodes: { extra: { status: 'completed' } }, node_summaries: { extra: { summary: 'Found two gaps.' } } });
  const revise = () => {
    const result = verb(['gate-revise', `--state=${run.state}`, '--node=review-approval', '--option=redo'], { note: 'Narrow it' });
    assert.equal(result.code, 0, result.stderr);
    write(run, { nodes: { draft: { status: 'completed', values: { wide: false } } }, node_summaries: { draft: { summary: 'Drafted narrower.' } } });
  };

  revise();
  const skipped = write(run, { nodes: { extra: { status: 'skipped' } } });
  assert.ok(skipped.stdout.split('\n').includes('node_summaries.extra'), skipped.stdout);
  assert.equal(Object.hasOwn(readState(run).node_summaries, 'extra'), false, 'the earlier attempt\'s summary is dropped');
  write(run, { nodes: { check: { status: 'completed' } }, node_summaries: { check: { summary: 'Checked again.' } } });
  let result = brief(run, 'review-approval');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^Extra pass: Skipped\.$/m);
  assert.doesNotMatch(result.stdout, /Found two gaps/);

  // A judged skip sends its summary in the same write: the writer keeps it.
  revise();
  write(run, { nodes: { extra: { status: 'skipped' } }, node_summaries: { extra: { summary: 'Not needed for the narrow scope.' } } });
  assert.equal(readState(run).node_summaries.extra.summary, 'Not needed for the narrow scope.');
  write(run, { nodes: { check: { status: 'completed' } }, node_summaries: { check: { summary: 'Checked a third time.' } } });
  result = brief(run, 'review-approval');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^Extra pass: Not needed for the narrow scope\.$/m);
});

// ---------------------------------------------------------------------------
// The change a question request offers
// ---------------------------------------------------------------------------

// A question request offers one change to the whole set (`rework: {kind}`)
// only when every question it asks reads as a declared id its prose marks
// `rework`, all of one kind, and only before the node's last round. The
// fixture's prose carries the word on its With question sets lines.

const REWORK = path.join(FIXTURES, 'definitions/rework.yml');
const QUESTION_SETS = { kind: 'cockpit', cwd: '/work', features: ['question-sets'] };
const WHO = { answered_by: 'dana', at: '2026-01-05T09:12:00Z', via: 'cockpit' };

/** A rework run with `node` running under a driver that carries question sets. */
function reworkRun(t, node) {
  const run = scratch(t, { name: '2026-01-05-rework' });
  freeze(run, { definition: REWORK, orchestrator: { driver: QUESTION_SETS } });
  writeState(run, { nodes: { [node]: { status: 'running' } } });
  return run;
}

/** A two-option question of id `id`. */
const asked = id => ({ id, question: `Should ${id} stay in the work?`, options: [{ id: 'keep', label: 'Keep it', recommended: true }, { id: 'drop', label: 'Drop it' }] });

/** `gate-brief` on `node` with a set of `ids` (or a whole set object) in its patch file, in `form`. */
function setBrief(run, node, ids, form = '--request') {
  const file = path.join(run.dir, '.state-patch.json');
  fs.writeFileSync(file, JSON.stringify(Array.isArray(ids) ? { questions: ids.map(asked) } : ids));
  return verb(['gate-brief', `--state=${run.state}`, `--node=${node}`, form, `--patch-file=${file}`]);
}

/** The request built for `ids`, landed as the request writer lands it, then answered `keep` on every question. */
function answeredRound(run, node, ids) {
  const printed = setBrief(run, node, ids);
  assert.equal(printed.code, 0, printed.stderr);
  fs.mkdirSync(path.join(run.dir, 'gates'), { recursive: true });
  const request = JSON.parse(printed.stdout);
  // The request file as YAML, each top-level key one flow line.
  fs.writeFileSync(path.join(run.dir, 'gates', `${node}.request.yml`),
    Object.entries({ ...request, answer: null }).map(([key, value]) => `${key}: ${flow(value, key)}\n`).join(''));
  writeState(run, { node_summaries: { [node]: { answer: { option: 'keep', answers: Object.fromEntries(ids.map(id => [id, 'keep'])), ...WHO } } } });
  return request;
}

test('rework: a marked set offers a change on rounds 1 and 2 and none on its last round', t => {
  const run = reworkRun(t, 'scoping');
  assert.deepEqual(answeredRound(run, 'scoping', ['scope-breadth']).rework, { kind: 'questions' });
  const second = answeredRound(run, 'scoping', ['scope-depth']);
  assert.equal(second.round, 2);
  assert.deepEqual(second.rework, { kind: 'questions' });
  const keys = Object.keys(second);
  assert.equal(keys.indexOf('rework'), keys.indexOf('round') + 1, 'the key follows round');
  const third = JSON.parse(setBrief(run, 'scoping', ['scope-tests']).stdout);
  assert.equal(third.round, 3);
  assert.equal(Object.hasOwn(third, 'rework'), false, 'the last round offers no change');
});

test('rework: the kind is read from the declared id — findings, decision areas, any other set questions', t => {
  for (const [node, ids, kind] of [
    ['scoping', ['scope-breadth', 'scope-depth'], 'questions'],
    ['review', ['review-findings-null-check', 'review-findings-retry'], 'findings'],
    ['convergence', ['convergence-decisions-storage'], 'decision-areas'],
  ]) {
    const printed = setBrief(reworkRun(t, node), node, ids);
    assert.equal(printed.code, 0, printed.stderr);
    assert.deepEqual(JSON.parse(printed.stdout).rework, { kind }, node);
  }
});

test('rework: no change on a mixed marked and unmarked request, a mixed-kind request, or a checkpoint or in-session form', t => {
  const mixed = reworkRun(t, 'mixed');
  assert.deepEqual(JSON.parse(setBrief(mixed, 'mixed', ['mixed-choices-colour']).stdout).rework, { kind: 'questions' }, 'the marked set alone offers it');
  assert.equal(Object.hasOwn(JSON.parse(setBrief(mixed, 'mixed', ['mixed-choices-colour', 'mixed-go-on']).stdout), 'rework'), false);

  const triage = reworkRun(t, 'triage');
  assert.deepEqual(JSON.parse(setBrief(triage, 'triage', ['triage-findings-leak']).stdout).rework, { kind: 'findings' });
  assert.equal(Object.hasOwn(JSON.parse(setBrief(triage, 'triage', ['triage-findings-leak', 'triage-choices-order']).stdout), 'rework'), false,
    'findings and set questions in one request are two kinds');

  const scoping = reworkRun(t, 'scoping');
  const checkpoint = setBrief(scoping, 'scoping', ['scope-breadth'], '--checkpoint');
  assert.equal(checkpoint.code, 0, checkpoint.stderr);
  assert.doesNotMatch(checkpoint.stdout, /"rework"/);
  const ask = setBrief(scoping, 'scoping', ['scope-breadth'], '--ask');
  assert.equal(ask.code, 0, ask.stderr);
  assert.doesNotMatch(ask.stdout, /"rework"/);
});

test('rework: on a node declaring two marked sets, prefixed ids offer the change and an unprefixed id offers none', t => {
  const run = reworkRun(t, 'design');
  assert.deepEqual(JSON.parse(setBrief(run, 'design', ['design-constraints-budget', 'design-priorities-speed']).stdout).rework, { kind: 'questions' });
  assert.equal(Object.hasOwn(JSON.parse(setBrief(run, 'design', ['design-constraints-budget', 'budget-cap']).stdout), 'rework'), false,
    'an id that reads as no declared id is no marked id');
});

test('rework: a gate request never carries the key', t => {
  const run = closingNoStep(atApproval(t, null));
  const request = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=approval', '--request']).stdout);
  assert.equal(Object.hasOwn(request, 'rework'), false);
});

// ---------------------------------------------------------------------------
// the driven summary: the closing text alone, cut at a whole sentence
// ---------------------------------------------------------------------------

/** What no driven summary carries: the lines a driver reads off the checkpoint instead. */
const DRIVEN_ONLY = ['revise: ', 'reruns=', 'revision=', 'Recommended: ', 'Run: ', 'Dashboard: ', 'Next: ', 'Next (', ' more characters', '(+'];

test('driven summary: a gate with a revise on a run with a dashboard carries the closing text alone', t => {
  const run = atReview(t);
  assert.ok(fs.existsSync(path.join(run.dir, 'dashboard.html')), 'the run has its dashboard');
  const driven = oneline(run, 'review-approval');
  assert.equal(driven.code, 0, driven.stderr);
  for (const token of DRIVEN_ONLY) assert.ok(!driven.stdout.includes(token), `${token} in ${driven.stdout}`);
  assert.match(driven.stdout, /^Review: Reviewed the draft\. Draft: Drafted the guide\. · Risks: /);

  const request = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', '--request']).stdout);
  for (const token of DRIVEN_ONLY) assert.ok(!request.context.summary.includes(token), `${token} in ${request.context.summary}`);
  assert.equal(request.context.checkpoint.run.dir, run.dir);
  assert.equal(request.context.checkpoint.run.dashboard, path.join(run.dir, 'dashboard.html'));
  assert.equal(request.options.filter(option => option.recommended).length, 1);
  const revise = request.context.checkpoint.options.find(option => option.id === 'send-back');
  assert.deepEqual(revise.revision, { n: 1, max: 10 }, 'the revise keeps its count as data');
  assert.ok(revise.reruns.length > 0);
});

test('driven summary: one over the budget ends at its last whole sentence, its first sentences unchanged', t => {
  const run = atApproval(t, { ...LONG, decisions: [], risks: [] });
  const driven = oneline(run, 'approval').stdout.trimEnd();
  assert.ok(driven.length <= BUDGET, `${driven.length} characters`);
  assert.match(driven, /[.!?]$/);
  assert.ok(LONG.summary.startsWith(driven), 'the kept text is the summary\'s opening, unchanged');
  assert.ok(driven.startsWith('Sentence 0 restates a decision carried forward from an earlier node. Sentence 1 '));
  for (const token of DRIVEN_ONLY) assert.ok(!driven.includes(token), token);
});

test('driven summary: a first sentence longer than the room is cut at its last word and ends with an ellipsis', t => {
  const summary = Array.from({ length: 400 }, (_, index) => `word${index}`).join(' ');
  const run = atApproval(t, { ...LONG, summary, decisions: [], risks: [] });
  const driven = oneline(run, 'approval').stdout.trimEnd();
  assert.ok(driven.length <= BUDGET, `${driven.length} characters`);
  assert.match(driven, /^word0 word1 .* word\d+…$/);
  assert.ok(summary.startsWith(driven.slice(0, -1)), 'cut at a word, nothing added but the ellipsis');
});

test('driven summary: the plain brief keeps its Next and Review lines', t => {
  const run = atReview(t);
  onDisk(run, 'outputs/draft.md');
  const lines = brief(run, 'review-approval').stdout.trimEnd().split('\n');
  assert.match(lines.at(-2), /^Next: /);
  assert.match(lines.at(-1), /^Review: /);
});

test('driven summary: the closing checkpoint held-approval carries no Next line either', t => {
  const run = scratch(t);
  const send = patch => {
    const result = runScript(QUESTIONS.engine, ['write-state', `--state=${run.state}`], patch);
    assert.equal(result.code, 0, result.stderr);
  };
  send(freezePatch({ definition: path.join(FIXTURES, 'definitions/held-closing.yml'), orchestrator: { options: { ceiling: 'advice' }, driver: DISPATCH } }).patch);
  send({ nodes: { outline: { status: 'completed' } }, node_summaries: { outline: { summary: 'Outlined.' } } });
  send({ nodes: { 'outline-approval': { status: 'completed' } }, node_summaries: { 'outline-approval': { decisions: [{ option: 'continue-past-outline' }] } } });
  send({ nodes: { choosing: { status: 'running' } } });
  send({ node_summaries: { choosing: { question_set: { questions: [{ id: 'held-question', question: 'Which finish?', options: [{ id: 'a', label: 'A', recommended: true }, { id: 'b', label: 'B' }], triage: APPROVE }] } } } });
  send({ nodes: { choosing: { status: 'completed', values: { wants_audit: false } }, audit: { status: 'skipped' } }, node_summaries: { choosing: { summary: 'Chose.' } } });
  send({ nodes: { tidy: { status: 'completed' }, closing: { status: 'running' } }, node_summaries: { tidy: { summary: 'Tidied.' } } });
  send({ orchestrator: { driver: { kind: 'terminal' } } });
  const driven = runScript(QUESTIONS.engine, ['gate-brief', `--state=${run.state}`, '--node=held-approval', '--oneline']);
  assert.equal(driven.code, 0, driven.stderr);
  for (const token of DRIVEN_ONLY) assert.ok(!driven.stdout.includes(token), `${token} in ${driven.stdout}`);
  const request = JSON.parse(runScript(QUESTIONS.engine, ['gate-brief', `--state=${run.state}`, '--node=held-approval', '--request']).stdout);
  for (const token of DRIVEN_ONLY) assert.ok(!request.context.summary.includes(token), `${token} in ${request.context.summary}`);
  assert.equal(request.options.find(option => option.effect === 'continue').description.startsWith('Approves this and finishes the run.'), true);
});

// ---------------------------------------------------------------------------
// the opening checkpoint: its question and options alone, unless the definition says more
// ---------------------------------------------------------------------------

const HEAD_GATE = path.join(FIXTURES, 'definitions/head-gate.yml');

/** The head-gate fixture with `lines` added under its display block, frozen with nothing run. */
function atOpening(t, lines = []) {
  const run = scratch(t);
  let definition = HEAD_GATE;
  if (lines.length) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-opening-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    definition = path.join(dir, 'head-gate.yml');
    fs.writeFileSync(definition, `${fs.readFileSync(HEAD_GATE, 'utf8').trimEnd()}\n${lines.map(line => `  ${line}`).join('\n')}\n`);
    const prose = HEAD_GATE.replace(/\.yml$/, '.md');
    if (fs.existsSync(prose)) fs.copyFileSync(prose, path.join(dir, 'head-gate.md'));
  }
  freeze(run, { definition });
  return run;
}

/** Every form of the opening checkpoint `start`, as text. */
function openingForms(run) {
  const flags = [[], ['--oneline'], ['--json'], ['--json', '--picker=plain'], ['--checkpoint'], ['--request']];
  return flags.map(each => {
    const result = verb(['gate-brief', `--state=${run.state}`, '--node=start', ...each]);
    assert.equal(result.code, 0, `${each.join(' ')}: ${result.stderr}`);
    return result.stdout;
  });
}

test('opening checkpoint: with no entry of its own it says nothing has run and claims no checked work', t => {
  const run = atOpening(t);
  for (const text of openingForms(run)) {
    assert.doesNotMatch(text, /Nothing to report yet|nothing has run yet/);
  }
  const checkpoint = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=start', '--checkpoint']).stdout);
  assert.equal(checkpoint.headline, null);
  assert.deepEqual(checkpoint.closed, []);
  assert.equal(checkpoint.recommended.option, 'dispatch');
  assert.equal(checkpoint.recommended.reason, null);
  const continued = checkpoint.options.find(option => option.effect === 'continue');
  assert.equal(continued.consequence, 'Approves this and goes on.', 'no reason sentence rides on the recommended continue');
  const request = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=start', '--request']).stdout);
  assert.equal(request.context.summary, '');
  const plain = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=start', '--json', '--picker=plain']).stdout);
  assert.doesNotMatch(plain.question, /^Done: /m);
  assert.doesNotMatch(briefOf(verb(['gate-brief', `--state=${run.state}`, '--node=start']).stdout), /^Done: /m);
});

test('opening checkpoint: the definition\'s headline and reason are the ones shown', t => {
  const headline = 'The plan is ready to be dispatched to the team.';
  const reason = 'the plan was approved before this run started';
  const run = atOpening(t, ['opening_checkpoints:', '  start:', `    headline: "${headline}"`, `    reason: "${reason}"`]);
  const checkpoint = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=start', '--checkpoint']).stdout);
  assert.equal(checkpoint.headline, headline);
  assert.deepEqual(checkpoint.closed, []);
  assert.equal(checkpoint.recommended.reason, reason);
  const request = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=start', '--request']).stdout);
  assert.equal(request.context.summary, headline);
  const plain = JSON.parse(verb(['gate-brief', `--state=${run.state}`, '--node=start', '--json', '--picker=plain']).stdout);
  assert.equal(plain.question.split('\n')[0], `Done: ${headline}`);
});
