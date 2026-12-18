import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ENGINE, ENGINE_DIR, FIXTURES, delegating, freeze, freezePatch, ompEngine, ompRoot, readState, reach, run as runScript, scratch, write as writeState } from '../helpers.mjs';

// omp's question tool, `ask`, takes `{html}`: one HTML <form>, the session's to
// pass whole. On an omp build every builder of an in-session call prints that
// shape: a fieldset a question named by its id, each option a radio of the
// option's id as its value (a checkbox group for a multi-select), the
// recommended one marked in its label and none checked — omp submits a form's
// current values on a timeout, so a checked default would answer for nobody —
// so an answer comes back as the ids the engine
// records — no label map goes beside the record, and the answer arrives as the
// tool's result. The lines above the call say what each answer means, each
// keyed by the value its radio submits. Every test runs the built omp tree,
// whose stamp is omp's; nothing here sets a host variable.

const DEVELOPMENT = path.join(ENGINE_DIR, 'workflows/development.yml');
const PRODUCT_DESIGN = path.join(ENGINE_DIR, 'workflows/product-design.yml');
const AREAS = path.join(FIXTURES, 'decision-areas');

const OMP_REASON = 'oh-my-pi caps task nesting at task.maxRecursionDepth 1 by default, so the runners do not nest on this host';

/** A module of the built omp tree, loaded by its path. */
const ompModule = relative => import(pathToFileURL(path.join(ompRoot(), relative)).href);
const engineLib = name => ompModule(`skills/workflow-engine/scripts/lib/${name}`);

const omp = (args, stdin) => runScript(ompEngine(), args, stdin);
const lf = text => text.replace(/\r\n/g, '\n');
const write = (run, patch) => writeState(run, delegating(patch));

/**
 * A printed omp question: the lines above the call, up to the first blank line,
 * then the call, then whatever is printed after it (a typed line under its own
 * line). The whole of the call parses as JSON.
 */
function printed(result) {
  assert.equal(result.code, 0, result.stderr);
  const text = lf(result.stdout);
  const blank = text.indexOf('\n\n');
  const lines = text.slice(0, blank).split('\n');
  const rest = text.slice(blank + 2);
  const end = rest.indexOf('\n}\n') + 3;
  const json = rest.slice(0, end);
  return { lines, call: JSON.parse(json), json, after: rest.slice(end).replace(/^\n/, '') };
}

/** The call's shape: the form and nothing else. */
function ompShape(call) {
  assert.deepEqual(Object.keys(call), ['html'], 'the call is the ask tool\'s arguments and nothing else');
  assert.match(call.html, /^<form>/);
  assert.ok(call.html.endsWith('</form>'));
}

/** The radios of one name: `[value, checked]` per input, in call order. */
function radios(html, name) {
  return [...html.matchAll(new RegExp(`<input type="radio" name="${name}" value="([^"]+)"( required)?( checked)?`, 'g'))].map(m => [m[1], m[3] === ' checked']);
}

/** A development run waiting at the specification gate, its spec carrying two open risks. */
function atSpecGate(t) {
  const run = scratch(t);
  const graph = freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Tag the notes' } });
  const nodes = {};
  for (const node of graph.nodes) {
    if (node.id === SPEC_GATE) break;
    nodes[node.id] = { status: 'completed' };
  }
  write(run, {
    nodes,
    node_summaries: {
      specification: {
        summary: 'The spec is written.',
        risks: [
          { risk: 'Tags are assumed lowercase', tag: 'open', change: 'Fold tag case on input' },
          { risk: 'No migration is assumed', tag: 'open', change: 'Backfill old notes' },
        ],
      },
      'spec-audit': { summary: 'The audit passes the spec.', recommends: { option: 'continue-to-planning', reason: 'The audit left nothing that blocks a plan' } },
    },
  });
  return run;
}

/** A development run whose verification-options node is running, so it may ask its own set. */
function asking(t) {
  const run = scratch(t);
  const graph = freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Tag the notes' } });
  const nodes = {};
  for (const node of graph.nodes) {
    if (node.id === 'verification-options') break;
    nodes[node.id] = { status: 'completed' };
  }
  write(run, { nodes });
  write(run, { nodes: { 'verification-options': { status: 'running' } } });
  return run;
}

const SPEC_GATE = 'specification-approval';
const gateAsk = (run, ...flags) => omp(['gate-brief', `--state=${run.state}`, `--node=${SPEC_GATE}`, '--ask', ...flags]);

/** The set, written to the patch file and asked through `gate-brief --ask --patch-file`. */
function askSet(run, set) {
  const file = path.join(run.dir, '.state-patch.json');
  fs.writeFileSync(file, JSON.stringify(set));
  return omp(['gate-brief', `--state=${run.state}`, '--node=verification-options', '--ask', `--patch-file=${file}`]);
}

// ---------------------------------------------------------------------------
// the gate
// ---------------------------------------------------------------------------

test('gate: one form, the decision a fieldset of radios named decision, each its option\'s id as its value, the recommended one marked, none checked; the answer lines keyed by those ids', async t => {
  const { QUESTION_LINE } = await engineLib('ask-record.mjs');
  const run = atSpecGate(t);
  const { lines, call } = printed(gateAsk(run));
  assert.equal(lines[0], QUESTION_LINE.omp);
  ompShape(call);
  assert.match(call.html, /<fieldset><legend>Spec<\/legend>/);
  assert.match(call.html, /<p>Approve specification\?<\/p>/, 'the ask closes the glance');
  assert.deepEqual(radios(call.html, 'decision').map(([id]) => id), ['continue-to-planning', 'revise-specification', 'stop-development', 'more-details'], 'every option is listed, More details among them');
  assert.deepEqual(radios(call.html, 'decision').filter(([, checked]) => checked), [], 'nothing is checked: a timeout submits no answer');
  assert.equal(radios(call.html, 'decision').length, [...call.html.matchAll(/type="radio"[^>]* required>/g)].length, 'every radio is required, so a timeout that chose nothing is omp\'s own no answer');
  assert.match(call.html, /value="continue-to-planning" required> [^<]*\(Recommended\)/, 'the recommended one is marked in its label');
  assert.match(call.html, /<label><input type="radio" name="decision" value="stop-development" required> Stop here — Ends the run here/, 'the label and the description are the option\'s words');
  // One answer line an option, keyed by the value its radio submits.
  assert.match(lines.find(line => line.startsWith('answer "continue-to-planning":')), /write-state --next: .*"option": "continue-to-planning"/);
  assert.match(lines.find(line => line.startsWith('answer "revise-specification":')), /--ask --note=revise-specification$/);
  assert.match(lines.find(line => line.startsWith('answer "stop-development":')), /write-state --next: .*"option": "stop-development"/);
  assert.match(lines.find(line => line.startsWith('answer "more-details":')), /never recorded — ask the question the details: call prints, whole, in place of this one$/);
  assert.equal(lines.some(line => line.startsWith('answer typed:')), false, 'a typed answer arrives through the form\'s own free-text, so no typed line');

  // A builder of its own: the header and the words escaped, the mark never split.
  const { ompForm } = await engineLib('checkpoint.mjs');
  const form = ompForm({
    question: 'Released.\nClose the run?',
    header: 'Release <candidate>',
    options: [
      { id: 'close', label: 'Close — ends the run here (Recommended)', recommended: true },
      { id: 'halt', label: 'Halt & stop', recommended: false },
    ],
  });
  ompShape(form.call);
  assert.ok(form.call.html.includes('<legend>Release &lt;candidate&gt;</legend>'), 'the header is escaped');
  assert.ok(form.call.html.includes('Halt &amp; stop'), 'the label is escaped');
  assert.deepEqual(radios(form.call.html, 'decision'), [['close', false], ['halt', false]]);
  assert.ok(form.call.html.includes('value="close" required> Close — ends the run here (Recommended)<'), 'the mark is kept once');
});

// ---------------------------------------------------------------------------
// the in-node set
// ---------------------------------------------------------------------------

test('set: one fieldset a question named by its id, a multi-select a checkbox group, no label map, the free-text property as the typed line after the call', async t => {
  const { QUESTION_LINE, TYPED_LINE } = await engineLib('ask-record.mjs');
  const run = asking(t);
  const set = {
    questions: [
      { id: 'scope', header: 'Scope', question: 'Keep the export?', options: [{ id: 'keep', label: 'Keep it', description: 'Stays in scope.' }, { id: 'drop', label: 'Drop it', description: 'Leaves scope.', recommended: true }] },
      {
        id: 'follow-ups',
        header: 'Follow-up candidates',
        question: 'Which follow-ups should be filed?',
        multi_select: true,
        options: ['alpha', 'beta'].map(each => ({ id: each, label: `File ${each}`, description: `Opens a follow-up for ${each}.` })),
      },
    ],
  };
  const { lines, call, after } = printed(askSet(run, set));
  assert.deepEqual(lines, [QUESTION_LINE.omp]);
  ompShape(call);
  assert.match(call.html, /<fieldset><legend>Scope<\/legend><p>Keep the export\?<\/p>.*name="scope"/s);
  assert.deepEqual(radios(call.html, 'scope'), [['keep', false], ['drop', false]], 'a radio group, nothing checked');
  assert.ok(call.html.includes('value="drop" required> Drop it (Recommended)'), 'the recommended one is marked');
  assert.match(call.html, /<input type="checkbox" name="follow-ups" value="alpha">/, 'a multi-select may come back empty, so it is not required');
  assert.equal(radios(call.html, 'follow-ups').length, 0, 'a multi-select is a checkbox group, never radios');
  assert.equal(fs.existsSync(path.join(run.dir, '.ask.labels.json')), false, 'no label map goes beside the record');
  assert.equal(after, `${TYPED_LINE.property}\n`, 'the free-text property is asked as typed text after the call');
  assert.equal(fs.existsSync(path.join(run.dir, '.state-patch.json')), false, 'the set has become the call');
});

// ---------------------------------------------------------------------------
// the decision area
// ---------------------------------------------------------------------------

/** A product-design run frozen and walked to its convergence node, the valid areas fixture in place. */
function atConvergence(t) {
  const run = scratch(t, { type: 'product-design', name: '2026-12-05-product-design-areas' });
  freeze(run, { definition: PRODUCT_DESIGN, inputs: { task_description: 'Share a calendar with guests.' } });
  reach(run, { nodes: { alternatives: { status: 'completed' }, convergence: { status: 'running' } } });
  const doc = JSON.parse(fs.readFileSync(path.join(AREAS, 'valid.json'), 'utf8'));
  const declared = 'analysis/decision-areas.json';
  const markdown = 'analysis/alternatives.md';
  doc.source.path = markdown;
  fs.mkdirSync(path.join(run.dir, 'analysis'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, declared), `${JSON.stringify(doc, null, 2)}\n`);
  fs.copyFileSync(path.join(AREAS, 'source.md'), path.join(run.dir, markdown));
  return run;
}

test('area: one form carrying the choice, every option a radio of its id, its check asked as typed text after the call', async t => {
  const { QUESTION_LINE, TYPED_LINE } = await engineLib('ask-record.mjs');
  const run = atConvergence(t);
  const { lines, call, after } = printed(omp(['area-brief', `--state=${run.state}`, '--node=convergence', '--area=sharing-screen', '--ask']));
  assert.deepEqual(lines, [QUESTION_LINE.omp]);
  ompShape(call);
  assert.deepEqual(radios(call.html, 'decision').map(([id]) => id), ['inline-toggle', 'dialog', 'settings-page', 'investigate-first', 'more-details']);
  assert.deepEqual(radios(call.html, 'decision').filter(([, checked]) => checked), []);
  assert.match(call.html, /value="inline-toggle" required> [^<]*\(Recommended\)/);
  const [checkLine, ...check] = after.split('\n');
  assert.equal(checkLine, TYPED_LINE.check);
  assert.match(check.join('\n'), /^What should be checked .*\?\n$/);
});

// ---------------------------------------------------------------------------
// the brief
// ---------------------------------------------------------------------------

test('brief: a due gate prints the omp question line, the answers keyed by the ids and the form last; an asking step prints the omp ask-with line', async t => {
  const { QUESTION_LINE } = await engineLib('ask-record.mjs');
  const { FOLDED_QUESTION } = await engineLib('node-brief.mjs');
  assert.equal(FOLDED_QUESTION.omp, true);
  const run = atSpecGate(t);
  const brief = omp(['node-brief', `--state=${run.state}`, `--node=${SPEC_GATE}`]);
  assert.equal(brief.code, 0, brief.stderr);
  const text = lf(brief.stdout);
  assert.ok(text.includes(QUESTION_LINE.omp), 'the omp question line');
  assert.ok(text.includes('answer "continue-to-planning":'), 'the answers keyed by the ids');
  const again = text.split('\n').find(line => line.startsWith('ask again: '));
  assert.equal(again, `ask again: gate-brief --state=${run.state} --node=${SPEC_GATE} --ask`);
  // More details is asked as a form, as the answer line says, so the details call prints one.
  const details = text.split('\n').find(line => line.startsWith('details: '));
  assert.equal(details, `details: gate-brief --state=${run.state} --node=${SPEC_GATE} --ask --details`);
  const asked = printed(gateAsk(run, '--details'));
  assert.equal(asked.lines[0], QUESTION_LINE.omp, 'the details call prints the gate asked again');
  ompShape(asked.call);
  const block = JSON.parse(text.slice(text.lastIndexOf('\n{\n') + 1));
  ompShape(block);
  assert.equal(fs.existsSync(path.join(run.dir, '.ask.labels.json')), false, 'no label map on omp');

  const asks = scratch(t, { name: '2026-12-05-asks' });
  freeze(asks, { definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } });
  const line = lf(runScript(ompEngine(), ['node-brief', `--state=${asks.state}`, '--node=gap-analysis']).stdout).split('\n').find(each => each.startsWith('ask with: '));
  assert.ok(line, 'the omp tree prints the ask-with line');
  assert.match(line, / and pass the ask tool's call it prints whole, as printed — never compose the form yourself$/);
  assert.doesNotMatch(line, /requestedSchema/);
});

// ---------------------------------------------------------------------------
// the freeze and the dispatch lines
// ---------------------------------------------------------------------------

test('a run frozen on the omp build reads back omp, inline at depth 1 with its reason; the source tree records --host=omp the same', async t => {
  const { runHost } = await ompModule('skills/workflow-engine/scripts/lib/brief.mjs');
  const run = scratch(t);
  const landed = runScript(ompEngine(), ['write-state', `--state=${run.state}`], freezePatch().patch);
  assert.equal(landed.code, 0, landed.stderr);
  assert.deepEqual(readState(run).orchestrator.options.delegation, { mode: 'inline', depth: 1, source: 'omp default', reason: OMP_REASON });
  assert.equal(runHost(readState(run)), 'omp');

  const source = scratch(t, { name: '2026-01-05-omp' });
  const frozen = runScript(ENGINE, ['write-state', `--state=${source.state}`, '--host=omp'], freezePatch().patch);
  assert.equal(frozen.code, 0, frozen.stderr);
  assert.deepEqual(readState(source).orchestrator.options.delegation, { mode: 'inline', depth: 1, source: 'omp default', reason: OMP_REASON });
  const { runHost: sourceHost } = await import(pathToFileURL(path.join(ENGINE_DIR, 'scripts/lib/brief.mjs')).href);
  assert.equal(sourceHost(readState(source)), 'omp', 'the source tree reads an omp freeze back as omp');
});

test('dispatch: an agent step and a direct step\'s delegates name the task tool with the bare name and the model alone, never the Task tool or an effort', async t => {
  const run = scratch(t);
  freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } });
  const agent = omp(['node-brief', `--state=${run.state}`, '--node=planning']);
  assert.equal(agent.code, 0, agent.stderr);
  const runsLine = lf(agent.stdout).split('\n').find(line => line.startsWith('runs: '));
  assert.match(runsLine, /runs: agent:implementation-planner — the task tool with agent implementation-planner, (model .*|the session's own model) \(source: [^)]+\), its solutionSpace one line on how open the task is; the call starts the agent and returns at once/, 'the agent step\'s runs line');
  assert.doesNotMatch(runsLine, /Task tool|effort/, 'no Claude vocabulary and no effort on omp');

  const direct = omp(['node-brief', `--state=${run.state}`, '--node=specification']);
  assert.equal(direct.code, 0, direct.stderr);
  const dtext = lf(direct.stdout);
  assert.ok(dtext.includes('runs: direct:specification — inline, its delegates dispatched through the task tool'), 'the direct step\'s runs line');
  assert.ok(dtext.includes('dispatch each agent below through the task tool, by the bare name beside it'), 'the omp delegates line');
  assert.match(dtext, /- specification-creator: (model .*|the session's own model) \(source: [^)]+\)/, 'the delegate listed by its bare name');
});
