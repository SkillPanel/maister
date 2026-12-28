import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { refreshIndex } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-index.mjs';
import { delegating, ENGINE_DIR, FIXTURES, freeze, freezePatch, readDashboard, readState, run as runScript, scratch, verb, write } from '../helpers.mjs';
import { parse } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state-read.mjs';
import { parseDefinition } from '../../plugins/maister/skills/workflow-engine/scripts/lib/definition.mjs';
import { parseChoice } from '../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs';
import { loadAreas } from '../../plugins/maister/skills/workflow-engine/scripts/lib/decision-areas.mjs';
import { panelOf as panelOfCheckpoint } from '../../plugins/maister/skills/workflow-engine/scripts/lib/checkpoint.mjs';

// The product-design workflow on the engine. A synthetic run — an invented
// enhancement with a UI, whose specification is skipped and whose directions and
// final screens are drawn — is replayed against the shipped definition, and
// short walks built here stand a fresh run at each of its three gates, for the
// guards that steer the route and the ways back each gate offers. The direction
// step is the version checkpoint: its continue records a mark, the version and
// the direction chosen in it, which the writer holds to the areas file's
// direction area and the version drawn.

const PRODUCT_DESIGN = path.join(ENGINE_DIR, 'workflows/product-design.yml');
const RUN_NAME = '2026-10-02-team-calendar-sharing';
const TASK = 'Let team members share their calendar with guests outside the organisation';

function complete(run) {
  return verb(['run-complete', `--state=${run.state}`]);
}

function brief(run, node, form = '--json') {
  const flags = form.startsWith('--picker=') ? ['--json', form] : [form];
  const result = verb(['gate-brief', `--state=${run.state}`, `--node=${node}`, ...flags]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  if (form === '--oneline') return result.stdout;
  // The plain text form beside the picker: what each closing node reported,
  // section by section, which the picker itself no longer carries whole.
  const text = verb(['gate-brief', `--state=${run.state}`, `--node=${node}`]).stdout;
  return { ...JSON.parse(result.stdout), brief: text };
}

function revise(run, node, option, note) {
  return verb(['gate-revise', `--state=${run.state}`, `--node=${node}`, `--option=${option}`], { note });
}

/**
 * The synthetic run the fixture records: frozen afresh against the shipped
 * definition, so the fixture does not stale when the definition's hash moves,
 * with the options it recorded, then the recorded outcomes, summaries and design
 * context replayed in one closing write. A gate's values are the writer's own,
 * recorded from the option its summary names, so they are not sent. `absent` is
 * laid over the recorded summaries by node id.
 */
function replayRecorded(t, absent = null, { inputs = {}, unrun = [] } = {}) {
  const run = scratch(t, { fixture: 'team-calendar-sharing', type: 'product-design', name: RUN_NAME });
  const recorded = parse(fs.readFileSync(path.join(run.dir, 'recorded-state.yml'), 'utf8'));
  // The recorded run predates the version checkpoint: its areas file gains a
  // direction area, and its direction step the mark the person gave, in the
  // version the folder's index names when the run closes.
  addDirectionArea(path.join(run.dir, 'analysis/decision-areas.json'));
  const { inputs: recordedInputs, ...options } = recorded.orchestrator.options;
  freeze(run, { definition: PRODUCT_DESIGN, orchestrator: { options }, inputs: { ...recordedInputs, ...inputs } });
  const nodes = {};
  for (const [id, entry] of Object.entries(recorded.workflow.nodes)) {
    if (unrun.includes(id)) continue;
    const sent = entry.values && entry.kind !== 'gate' ? { values: { ...entry.values } } : {};
    nodes[id] = { status: entry.status, ...sent };
  }
  const summaries = JSON.parse(JSON.stringify(recorded.node_summaries));
  for (const id of unrun) delete summaries[id];
  summaries['direction-approval'].decisions = summaries['direction-approval'].decisions.map(({ option: _old, ...rest }) => (
    { ...rest, option: 'choose-direction', mark: { version: 'v002', direction: 'calm' } }));
  // The recorded run predates the product explainer: its brief records the
  // page absent, with a reason its brief: block sanctions.
  if (summaries.brief) summaries.brief.absent = { ...summaries.brief.absent, explainer: 'HTML output is off for this run.' };
  if (absent !== null) {
    for (const [id, entries] of Object.entries(absent)) {
      if (entries === null) delete summaries[id].absent;
      else summaries[id].absent = entries;
    }
  }
  write(run, {
    task: { status: recorded.task.status },
    nodes,
    context: JSON.parse(JSON.stringify(recorded.design_context)),
    project_context: JSON.parse(JSON.stringify(recorded.project_context)),
    node_summaries: summaries,
  });
  return run;
}

/** A fresh run of the shipped definition, frozen with `inputs` beside the task, under `driver` when one is named. */
function freshRun(t, inputs = {}, driver = null, engine = null) {
  const run = scratch(t, { type: 'product-design', name: RUN_NAME });
  const options = { definition: PRODUCT_DESIGN, inputs: { task_description: TASK, ...inputs }, orchestrator: driver ? { driver } : {} };
  // Frozen by `engine` when one is given, so the run records that engine's policy.
  if (engine === null) freeze(run, options);
  else assert.equal(runScript(engine, ['write-state', `--state=${run.state}`], freezePatch(options).patch).code, 0);
  return run;
}

/** The direction area a brainstorm in directions mode writes first: two directions, the second one that moves. */
const DIRECTION_AREA = {
  id: 'direction',
  area: 'Direction',
  question: 'Which whole direction should the screens take?',
  why: 'Every later rule follows from it.',
  directions: true,
  recommendation: { alternative: 'calm', reason: 'Guests read it at a glance' },
  alternatives: [
    { id: 'calm', title: 'Calm list', description: 'A plain list of free and busy times across every screen.', pros: ['Reads at a glance'], cons: ['Less on screen'], key_pro: 'Reads at a glance', key_con: 'Less on screen' },
    { id: 'bold', title: 'Bold board', description: 'A live board of the week that updates as events move.', pros: ['Shows the week'], cons: ['Busy on a phone'], key_pro: 'Shows the week', key_con: 'Busy on a phone', moves: true },
  ],
};

/** The areas file at `file` with the direction area listed first. */
function addDirectionArea(file) {
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  doc.areas.unshift(structuredClone(DIRECTION_AREA));
  fs.writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
}

const AREAS_FIXTURE = path.join(FIXTURES, 'decision-areas');
const MOCKUPS = 'analysis/mockups';
/** Each direction's screens in the version drawn, by direction id. */
const DIRECTION_SCREENS = { calm: ['calm-list', 'calm-detail'], bold: ['bold-board'] };

/**
 * What a brainstorm in directions mode and its drawing leave in `run`: the
 * fixture's rule areas (Storage, Access model, Sharing screen) behind the
 * direction area, stamped from the alternatives document; with `drawn`, the
 * directions version `v001`, each direction an option of the direction area
 * drawn as several screens.
 */
function placeDirections(run, { drawn = true } = {}) {
  const at = relative => path.join(run.dir, ...relative.split('/'));
  fs.mkdirSync(at('analysis'), { recursive: true });
  const doc = JSON.parse(fs.readFileSync(path.join(AREAS_FIXTURE, 'valid.json'), 'utf8'));
  doc.source.path = 'analysis/alternatives.md';
  fs.writeFileSync(at('analysis/decision-areas.json'), `${JSON.stringify(doc, null, 2)}\n`);
  fs.copyFileSync(path.join(AREAS_FIXTURE, 'source.md'), at('analysis/alternatives.md'));
  addDirectionArea(at('analysis/decision-areas.json'));
  if (!drawn) return;
  const version = `${MOCKUPS}/versions/v001`;
  fs.mkdirSync(at(version), { recursive: true });
  const slugs = Object.values(DIRECTION_SCREENS).flat();
  fs.writeFileSync(at(`${MOCKUPS}/versions/index.json`), JSON.stringify({ latest: 'v001', versions: [{ version: 'v001', created: '2026-12-15T09:00:00Z', note: 'The directions', parent: null, changed: slugs }] }));
  fs.writeFileSync(at(`${version}/manifest.json`), JSON.stringify({
    version: 'v001',
    screens: slugs.map(slug => ({ slug, title: slug.replace(/-/g, ' '), page: `${slug}.html` })),
    areas: [{ id: 'direction', area: 'Direction', options: Object.entries(DIRECTION_SCREENS).map(([id, screens]) => ({ id, screens })) }],
  }));
  for (const slug of slugs) fs.writeFileSync(at(`${version}/${slug}.html`), '<!doctype html>\n');
  fs.writeFileSync(at(`${version}/index.html`), '<!doctype html>\n');
}

/** The direction step answered with the mark of `direction`, as its answer line writes it. */
function mark(run, direction = 'calm', extra = {}) {
  const version = readState(run).workflow.nodes.sketches.status === 'completed' ? 'v001' : null;
  return write(run, {
    nodes: { 'direction-approval': { status: 'completed' } },
    node_summaries: { 'direction-approval': { decisions: [{ option: 'choose-direction', mark: { version, direction, ...extra } }] } },
  });
}

/** The single-repository scope the recorded run wrote, which a walked brief writes before it closes. */
const SINGLE_SCOPE = path.join(FIXTURES, 'runs/team-calendar-sharing/outputs/delivery-scope.yml');

/**
 * One write of a walk, with the delegates a session that dispatched them would
 * list; a write closing `brief` first writes the delivery scope it owes, when
 * none is on disk, since the closing write refuses a brief without one.
 */
function walk(run, patch) {
  const scope = path.join(run.dir, 'outputs/delivery-scope.yml');
  if (patch.nodes?.brief?.status === 'completed' && !fs.existsSync(scope)) {
    fs.mkdirSync(path.dirname(scope), { recursive: true });
    fs.copyFileSync(SINGLE_SCOPE, scope);
  }
  return write(run, delegating(patch, run));
}

/** A gate answered with `option`, as the session records an answer. */
function answer(run, gate, option) {
  return write(run, { nodes: { [gate]: { status: 'completed' } }, node_summaries: { [gate]: { decisions: [{ option }] } } });
}

/**
 * A fresh run walked to `problem-approval`: the intake recorded `draws`, the
 * problem recorded `with_spec` (`withSpec`), and the problem's summary is the
 * default one with `problem` laid over it.
 */
function atProblemApproval(t, { draws = true, withSpec = false, inputs = {}, intake = {}, problem = {}, driver = null, engine = null } = {}) {
  const run = freshRun(t, inputs, driver, engine);
  walk(run, {
    nodes: { intake: { status: 'completed', values: { draws } } },
    node_summaries: { intake: { summary: 'An enhancement with a UI.', absent: { research_context: 'no research task was named', work_context: 'no context pack was named' }, ...intake } },
  });
  walk(run, {
    nodes: { problem: { status: 'completed', values: { with_spec: withSpec } } },
    node_summaries: {
      problem: {
        summary: 'Teams cannot show availability to outside guests.',
        decisions: ['External guests get no account'],
        risks: ['open: assumes guests accept a link instead of a login'],
        ...problem,
      },
    },
  });
  return run;
}

/**
 * A fresh run walked to `direction-approval`: the scope approved at the first
 * gate, or the gate recorded skipped when the `problem_approved` input skips it,
 * the brainstorm's direction area and rule areas on disk, and the
 * directions drawn when the intake said so. `drawn` is called with the run
 * before the brainstorm closes, to put more files in its folder.
 */
function atDirectionApproval(t, {
  draws = true, inputs = {}, intake = {}, problem = {}, withSpec = false, visualAreas = true, driver = null, engine = null,
  alternatives = {}, sketches = {}, drawn = null,
} = {}) {
  const run = atProblemApproval(t, { draws, withSpec, inputs, intake, problem, driver, engine });
  placeDirections(run, { drawn: draws });
  drawn?.(run);
  if (inputs.problem_approved === true) walk(run, { nodes: { 'problem-approval': { status: 'skipped' } } });
  else answer(run, 'problem-approval', 'approve-problem');
  walk(run, {
    nodes: { alternatives: { status: 'completed', values: { visual_areas: visualAreas } } },
    node_summaries: { alternatives: { summary: 'Two directions, three rule areas.', ...alternatives } },
  });
  if (draws) {
    walk(run, {
      nodes: { sketches: { status: 'completed' } },
      node_summaries: { sketches: { summary: 'v001, two directions drawn whole.', ...sketches } },
    });
  }
  return run;
}

/** The run past the mark with the rule cards closed by `convergence`, the next step not yet run. */
function pastRules(t, options = {}) {
  const { convergence = { summary: 'Link-based sharing.', decisions: ['access model: signed link'] } } = options;
  const run = atDirectionApproval(t, options);
  const marked = mark(run);
  assert.equal(marked.code, 0, marked.stderr);
  walk(run, { nodes: { convergence: { status: 'completed' } }, node_summaries: { convergence } });
  return run;
}

/**
 * A fresh run walked to `brief-approval`: the direction marked, the rules decided, the specification
 * written when the problem or the input asks for it, the final screens drawn when
 * the intake said so, and the brief closed.
 */
function atBriefApproval(t, options = {}) {
  const { draws = true, inputs = {}, withSpec = false } = options;
  const run = pastRules(t, options);
  if (withSpec || inputs.specification === true) {
    walk(run, {
      nodes: { specification: { status: 'completed' } },
      node_summaries: { specification: { summary: 'Three screens, from the share dialog to the guest calendar.' } },
    });
  }
  if (draws) {
    walk(run, {
      nodes: { screens: { status: 'completed' } },
      node_summaries: { screens: { summary: 'v002 — the share dialog and the guest calendar; open analysis/mockups/versions/v002/index.html.' } },
    });
  }
  walk(run, {
    nodes: { brief: { status: 'completed' } },
    node_summaries: { brief: { summary: 'The brief and the delivery scope, one member in scope.' } },
  });
  return run;
}

// ---------------------------------------------------------------------------
// the recorded run, closed
// ---------------------------------------------------------------------------

test('recorded run: with the absences its nodes sanction recorded, it ends on RUN-COMPLETE alone', t => {
  const result = complete(replayRecorded(t));
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'RUN-COMPLETE\n');
});

test('recorded run: an unsanctioned research context reads as the one missing artifact', t => {
  const result = complete(replayRecorded(t, { intake: { work_context: 'no context pack was named' } }));
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'missing-artifact: intake context/research-context\nRUN-COMPLETE\n');
});

test('recorded run: the skipped specification owes no page, while a drawn step still owes its own', t => {
  const run = replayRecorded(t);
  assert.equal(readState(run).workflow.nodes.problem.values.with_spec, false);
  assert.equal(readState(run).workflow.nodes.specification.status, 'skipped');
  for (const file of ['analysis/feature-spec.md', 'analysis/feature-spec.html']) {
    assert.equal(fs.existsSync(path.join(run.dir, file)), false, file);
  }
  assert.equal(complete(run).stdout, 'RUN-COMPLETE\n');
  fs.rmSync(path.join(run.dir, 'analysis/alternatives.html'));
  assert.equal(complete(run).stdout, 'missing-companion: alternatives analysis/alternatives.html\nRUN-COMPLETE\n');
});

test('recorded run: the dashboard projects a product-design run with its icons and no characteristics', t => {
  const data = readDashboard(replayRecorded(t));
  assert.equal(data.task.type, 'product-design');
  assert.deepEqual(data.characteristics, {});
  const phase = id => data.phases.find(entry => entry.id === id);
  assert.equal(phase('intake').icon_hint, 'analysis');
  assert.equal(phase('convergence').icon_hint, 'plan');
  assert.equal(phase('specification').icon_hint, 'spec');
  assert.equal(phase('screens').icon_hint, 'spec');
  assert.equal(phase('brief').icon_hint, 'docs');
  assert.equal(phase('completion').icon_hint, 'done');
  assert.equal(phase('specification').status, 'skipped');
  assert.equal(phase('sketches').status, 'completed');
});

test('recorded run: resume-check reads it as an engine run of product-design', t => {
  const result = verb(['resume-check', `--state=${replayRecorded(t).state}`]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.workflow.name, 'product-design');
  assert.equal(report.status, 'completed');
});

test('recorded run: a missing delivery scope reads as the one missing artifact, on a single-repository run too', t => {
  const run = replayRecorded(t);
  fs.rmSync(path.join(run.dir, 'outputs/delivery-scope.yml'));
  const result = complete(run);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'missing-artifact: brief outputs/delivery-scope.yml\nRUN-COMPLETE\n');
});

// ---------------------------------------------------------------------------
// what a chain step may bind, and the delivery scope's shape
// ---------------------------------------------------------------------------

test('outputs: the brief, the delivery scope and the mockups are exposed under those names', () => {
  const { doc, errors } = parseDefinition(fs.readFileSync(PRODUCT_DESIGN, 'utf8'), PRODUCT_DESIGN);
  assert.deepEqual(errors, []);
  assert.deepEqual(JSON.parse(JSON.stringify(doc.outputs)), {
    artifacts: {
      brief: 'brief.artifacts.brief',
      delivery_scope: 'brief.artifacts.delivery_scope',
      mockups: 'screens.artifacts.mockups',
    },
  });
});

/** A chain whose design step binds the named artifacts of product design and hands them on. */
function chainBinding(t, artifacts, inputs = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-chain-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const declared = Object.entries(artifacts).map(([key, at]) => `        ${key}: ${at}`);
  const handed = Object.keys(artifacts).map(key => `      ${key}: "\${design.artifacts.${key}}"`);
  fs.writeFileSync(path.join(dir, 'discovery.yml'), [
    'name: discovery', 'version: 1', 'inputs:', '  task_description: {type: string, required: true}', 'nodes:',
    '  design:', '    uses: workflow:product-design', '    needs: []', '    with:',
    '      task_description: "${inputs.task_description}"',
    ...Object.entries(inputs).map(([key, value]) => `      ${key}: ${value}`),
    '    outputs:', '      artifacts:', ...declared,
    '  delivery:', '    uses: direct:delivery', '    needs: [design]', '    with:', ...handed, '',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'discovery.md'), '# Discovery\n\n## `delivery`\n\nPlans the delivery.\n');
  return verb(['validate', `--definition=${path.join(dir, 'discovery.yml')}`]);
}

test('outputs: a chain binds the brief and the delivery scope of a product-design step', t => {
  const result = chainBinding(t, { brief: 'outputs/product-brief.md', delivery_scope: 'outputs/delivery-scope.yml' });
  const report = JSON.parse(result.stdout);
  assert.equal(result.code, 0);
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.warnings, []);
});

test('outputs: binding an artifact the workflow does not expose is named at validation', t => {
  const report = JSON.parse(chainBinding(t, { spec: 'analysis/feature-spec.md' }).stdout);
  assert.ok(report.warnings.includes('unresolved-subrun-output:design:spec'), report.warnings.join('\n'));
});

/** The documented rules of a delivery scope, checked over a parsed document. */
function assertDeliveryScope(scope) {
  assert.equal(scope.version, 1);
  assert.ok(Array.isArray(scope.members) && scope.members.length > 0);
  assert.ok(Array.isArray(scope.out_of_scope));
  const inScope = scope.members.map(member => member.name);
  const outOfScope = scope.out_of_scope.map(member => member.name);
  assert.equal(new Set([...inScope, ...outOfScope]).size, inScope.length + outOfScope.length);
  for (const member of scope.members) {
    assert.equal(typeof member.statement, 'string');
    if (Object.hasOwn(member, 'title')) assert.equal(typeof member.title, 'string');
    assert.ok(Array.isArray(member.depends_on));
    for (const needed of member.depends_on) {
      assert.ok(inScope.includes(needed) && needed !== member.name, `${member.name} depends on ${needed}`);
    }
  }
  for (const member of scope.out_of_scope) assert.equal(typeof member.reason, 'string');
}

for (const [label, file] of [
  ['a single repository', 'runs/team-calendar-sharing/outputs/delivery-scope.yml'],
  ['a workspace', 'delivery-scope/workspace.yml'],
]) {
  test(`delivery scope: ${label} is written in the engine's YAML subset and keeps the documented rules`, () => {
    const at = path.join(FIXTURES, file);
    const { doc, errors } = parseDefinition(fs.readFileSync(at, 'utf8'), at);
    assert.deepEqual(errors, []);
    assertDeliveryScope(doc);
  });
}

// Every point the recorded run agreed — a decision a task step recorded, or a
// constraint of the problem — paired with the words that carry it in the
// scope. The decisions are read from the recorded summaries, so a point the
// fixture adds and the scope leaves out fails here.
const AGREED = {
  'reuse the existing invitation email for the share link': /existing invitation email/,
  'external guests get no account': /no guest accounts/,
  'access model: signed link': /signed link/,
  'detail shown: free and busy only': /free and busy only[^;]*;.*no event details shown/,
  'links expire after 30 days unless renewed': /expire after 30 days unless renewed/,
  'no guest accounts': /no guest accounts/,
  'revocable at any time': /revocable at any time/,
};

test('delivery scope: the recorded scope carries every point the run agreed, inclusions and exclusions alike', () => {
  const run = path.join(FIXTURES, 'runs/team-calendar-sharing');
  const recorded = parse(fs.readFileSync(path.join(run, 'recorded-state.yml'), 'utf8'));
  const tasks = Object.entries(recorded.node_summaries).filter(([id]) => recorded.workflow.nodes[id]?.kind !== 'gate' && recorded.node_summaries[id].status === 'completed');
  const agreed = new Set(tasks.flatMap(([, entry]) => [
    ...(entry.decisions ?? []).filter(decision => typeof decision === 'string' && !decision.endsWith(' recommended')),
    ...(entry.constraints ?? []),
  ]));
  assert.ok(agreed.size > 0);
  const at = path.join(run, 'outputs/delivery-scope.yml');
  const { doc } = parseDefinition(fs.readFileSync(at, 'utf8'), at);
  const statements = doc.members.map(member => member.statement).join(' ');
  for (const point of agreed) {
    assert.ok(Object.hasOwn(AGREED, point), `the agreed point "${point}" has no place in the scope`);
    assert.match(statements, AGREED[point], `the scope drops "${point}"`);
  }
});

// ---------------------------------------------------------------------------
// the definition, and the run as a sub-run
// ---------------------------------------------------------------------------

test('inputs: the outcome, the approved problem and the embedded flag are optional bools that default false, the first look an optional width with no default, and no depth or visual switch is left', () => {
  const { doc, errors } = parseDefinition(fs.readFileSync(PRODUCT_DESIGN, 'utf8'), PRODUCT_DESIGN);
  assert.deepEqual(errors, []);
  assert.deepEqual({ ...doc.inputs.specification }, { type: 'bool', required: false, default: false });
  assert.deepEqual({ ...doc.inputs.problem_approved }, { type: 'bool', required: false, default: false });
  assert.deepEqual({ ...doc.inputs.embedded }, { type: 'bool', required: false, default: false });
  assert.deepEqual({ ...doc.inputs.first_look }, { type: 'string', required: false }, 'absent means not given');
  assert.deepEqual(Object.keys(doc.inputs).sort(), ['context', 'embedded', 'first_look', 'problem_approved', 'research', 'specification', 'task_description']);
  assert.equal(doc.nodes['problem-approval'].when, '!${inputs.problem_approved}');
  assert.equal(doc.nodes.specification.when, '${inputs.specification} || ${problem.values.with_spec}');
  assert.equal(doc.nodes.problem.outputs.values.with_spec, 'bool');
  assert.equal(doc.brief.problem.recommends, undefined, 'no step recommends a continue');
  assert.equal(doc.nodes.completion.when, '!${inputs.embedded}');

  // The intake takes the width and records it; the brainstorm and the drawing read the recorded value.
  assert.equal(doc.nodes.intake.with.first_look, '${inputs.first_look}');
  assert.deepEqual({ ...doc.nodes.intake.outputs.values.first_look }, { enum: ['decide', 'few', 'wide'] });
  assert.equal(doc.nodes.alternatives.with.first_look, '${intake.values.first_look}');
  assert.equal(doc.nodes.alternatives.with.directions, true);
  assert.equal(doc.nodes.alternatives.with.visual_marks, true);
  assert.equal(doc.nodes.sketches.with.first_look, '${intake.values.first_look}');
});

test('graph: brainstorm, draw, the version checkpoint, the rule cards, the specification, the final screens, the brief', () => {
  const { doc, errors } = parseDefinition(fs.readFileSync(PRODUCT_DESIGN, 'utf8'), PRODUCT_DESIGN);
  assert.deepEqual(errors, []);
  assert.deepEqual(Object.keys(doc.nodes), ['intake', 'problem', 'problem-approval', 'alternatives', 'sketches', 'direction-approval',
    'convergence', 'specification', 'screens', 'brief', 'brief-approval', 'completion']);
  const needs = id => [...doc.nodes[id].needs];
  assert.deepEqual(needs('sketches'), ['alternatives']);
  assert.deepEqual(needs('direction-approval'), ['problem', 'alternatives', 'sketches']);
  assert.deepEqual(needs('convergence'), ['direction-approval', 'alternatives']);
  assert.deepEqual(needs('specification'), ['convergence']);
  assert.deepEqual(needs('screens'), ['specification']);
  assert.deepEqual(needs('brief'), ['screens']);
  assert.equal(doc.nodes.sketches.when, '${intake.values.draws}', 'drawn whenever the intake found something to see');
  assert.equal(doc.nodes.screens.when, '${intake.values.draws}');

  const gate = doc.nodes['direction-approval'];
  assert.equal(gate.ask, 'Which direction should the brief build on?');
  assert.deepEqual(JSON.parse(JSON.stringify(gate.options)), {
    'choose-direction': { effect: 'continue', marks: 'direction' },
    'more-directions': { effect: 'revise', reruns: 'alternatives', turn: 'more' },
    'make-clickable': { effect: 'revise', reruns: 'sketches', turn: 'clickable' },
    'comment-on-screen': { effect: 'revise', reruns: 'sketches', turn: 'comment' },
    'correct-scope': { effect: 'revise', reruns: 'intake' },
    'stop-design': 'stop',
  });
  assert.deepEqual({ ...doc.display.option_labels['direction-approval'] }, {
    'choose-direction': 'Choose this direction',
    'more-directions': 'Show me other directions',
    'make-clickable': 'Make it clickable',
    'comment-on-screen': 'Comment on a screen',
    'correct-scope': 'The problem is wrong · correct the scope',
    'stop-design': 'Stop here',
  });
  assert.equal(doc.display.titles.sketches, 'Draw the directions');
  assert.equal(doc.display.titles['direction-approval'], 'Choose the direction');
  assert.equal(doc.display.titles.convergence, 'Decide the rules no picture shows');
  assert.deepEqual({ ...doc.nodes['brief-approval'].options['change-screens-and-brief'] }, { effect: 'revise', reruns: 'convergence' });

  // Only the scope can pass by itself, and only under a driver unless a project's config lists it.
  assert.deepEqual([...doc.driven_auto_continue], ['problem-approval']);
  assert.deepEqual([...doc.always_ask], ['brief-approval']);
  assert.equal(doc.auto_continue, undefined);
  assert.equal(doc.brief.alternatives.absent, undefined, 'in directions mode the areas file is required');
  assert.match(doc.description, /draws whole directions to choose from/);
  const skill = fs.readFileSync(path.join(ENGINE_DIR, '../product-design/SKILL.md'), 'utf8');
  assert.match(skill.split('\n').find(line => line.startsWith('description:')), /draws whole directions to choose from/);
});

test('inputs: the shipped definition validates with no error, no warning and no impure skip guard', () => {
  const result = verb(['validate', `--definition=${PRODUCT_DESIGN}`]);
  const report = JSON.parse(result.stdout);
  assert.equal(result.code, 0);
  assert.doesNotMatch(result.stdout, /skip-guard-not-pure/);
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.warnings, []);
});

test('decision areas: the alternatives declare the areas file, and the convergence is handed it and the sketch folder', () => {
  const result = verb(['resolve', `--definition=${PRODUCT_DESIGN}`]);
  assert.equal(result.code, 0, result.stderr);
  const nodes = Object.fromEntries(JSON.parse(result.stdout).nodes.map(node => [node.id, node]));
  assert.equal(nodes.alternatives.with.areas_output_path, 'analysis/decision-areas.json');
  assert.equal(nodes.alternatives.outputs.artifacts.decision_areas, 'analysis/decision-areas.json');
  assert.equal(nodes.convergence.with.decision_areas, '${alternatives.artifacts.decision_areas}');
  assert.equal(nodes.convergence.with.sketches, 'analysis/mockups');
  assert.ok(nodes.convergence.needs.includes('alternatives'), 'area-brief finds the file only through a direct need');
  assert.ok(nodes['direction-approval'].needs.includes('alternatives'), 'the directions are found through the one direct need that declares the file');

  // The recorded file is real: valid, marked, and fresh against the markdown it was stamped from.
  const taskDir = path.join(FIXTURES, 'runs/team-calendar-sharing');
  const file = path.join(taskDir, nodes.alternatives.outputs.artifacts.decision_areas);
  const loaded = loadAreas({ file, taskDir, sources: [nodes.alternatives.outputs.artifacts.alternatives] });
  assert.ok(loaded.areas, `the recorded areas file did not load: ${loaded.warning}`);
  assert.deepEqual(loaded.areas.map(area => [area.id, area.visual]), [['access-model', false], ['detail-shown', true]]);
});

// Each guard reads a node its own needs closure holds, and each revise stretch stays
// short and re-runnable. The closures are read off the definition; the stretches are
// what the walks below see the writer reset.
test('closures: every guarded read is behind its need, and each revise stretch is short and holds no sub-run', () => {
  const { doc, errors } = parseDefinition(fs.readFileSync(PRODUCT_DESIGN, 'utf8'), PRODUCT_DESIGN);
  assert.deepEqual(errors, []);
  const closureOf = id => {
    const held = new Set();
    const visit = node => { for (const need of doc.nodes[node].needs) if (!held.has(need)) { held.add(need); visit(need); } };
    visit(id);
    return held;
  };
  const closures = {
    sketches: ['alternatives', 'intake'],
    'direction-approval': ['problem', 'alternatives', 'sketches', 'problem-approval'],
    convergence: ['direction-approval', 'alternatives', 'sketches'],
    specification: ['convergence', 'direction-approval', 'sketches', 'alternatives', 'problem'],
    screens: ['intake'],
    'brief-approval': ['screens', 'specification', 'convergence'],
  };
  for (const [id, holds] of Object.entries(closures)) {
    for (const need of holds) assert.ok(closureOf(id).has(need), `${id}'s closure holds ${need}`);
  }

  const stretches = {
    'problem-approval': { 'correct-scope': ['intake', 'problem', 'problem-approval'], 'revise-problem': ['problem', 'problem-approval'] },
    'direction-approval': {
      'more-directions': ['alternatives', 'sketches', 'direction-approval'],
      'make-clickable': ['sketches', 'direction-approval'],
      'comment-on-screen': ['sketches', 'direction-approval'],
      'correct-scope': ['intake', 'problem', 'problem-approval', 'alternatives', 'sketches', 'direction-approval'],
    },
    'brief-approval': {
      'change-screens-and-brief': ['convergence', 'specification', 'screens', 'brief', 'brief-approval'],
      'change-brief': ['brief', 'brief-approval'],
    },
  };
  for (const [gate, options] of Object.entries(stretches)) {
    for (const [option, stretch] of Object.entries(options)) {
      assert.equal(doc.nodes[gate].options[option].reruns, stretch[0], option);
      assert.ok(stretch.length <= 10, option);
      assert.ok(closureOf(gate).has(stretch[0]), `${option}: the target waits behind the gate`);
      for (const id of stretch) assert.doesNotMatch(doc.nodes[id].uses ?? '', /^workflow:/, `${option}: ${id}`);
      // Every node of the stretch waits on the target and the gate waits on it, so nothing else belongs in it.
      for (const id of Object.keys(doc.nodes)) {
        const between = id === stretch[0] || id === gate || (closureOf(id).has(stretch[0]) && closureOf(gate).has(id));
        assert.equal(stretch.includes(id), between, `${option}: ${id}`);
      }
    }
  }
});

// A skipped node wrote nothing, so nothing it writes is interpolated into a node
// that still runs: a reader looks on disk, and only when the state records it completed.
test('guards: no node that may still run interpolates anything from a node a guard may skip', () => {
  const { doc } = parseDefinition(fs.readFileSync(PRODUCT_DESIGN, 'utf8'), PRODUCT_DESIGN);
  for (const [id, node] of Object.entries(doc.nodes)) {
    const refs = [...JSON.stringify(node.with ?? {}).matchAll(/\$\{([a-z0-9-]+)\./g)].map(match => match[1]);
    for (const ref of refs.filter(ref => ref !== 'inputs')) {
      const guard = doc.nodes[ref].when;
      assert.ok(!guard, `${id} interpolates ${ref}, which ${guard} may skip`);
    }
  }
});

test('outputs: a parent runs product design embedded and asks for the specification, binding the brief and the scope with no warning', t => {
  const result = chainBinding(t,
    { brief: 'outputs/product-brief.md', delivery_scope: 'outputs/delivery-scope.yml' },
    { embedded: 'true', specification: 'true' });
  const report = JSON.parse(result.stdout);
  assert.equal(result.code, 0);
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.warnings, []);
});

test('embedded: the guard keeps completion off the path, so the child ends with the brief written', t => {
  const run = replayRecorded(t, null, { inputs: { embedded: true }, unrun: ['completion'] });
  assert.equal(readState(run).workflow.nodes.completion.status, 'pending');
  const result = complete(run);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'RUN-COMPLETE\n');
});

test('embedded: a standalone run that never reached completion is refused as unfinished', t => {
  const result = complete(replayRecorded(t, null, { unrun: ['completion'] }));
  assert.equal(result.stdout, 'RUN-FAILED: run-nodes-unfinished\n');
  assert.match(result.stderr, /completion/);
});

// ---------------------------------------------------------------------------
// the guards that steer the route
// ---------------------------------------------------------------------------

/** The status the run records for `node`. */
function statusOf(run, node) {
  return readState(run).workflow.nodes[node].status;
}

/** Completing `node` is refused and writes nothing, because `need` is still on the path the run takes. */
function assertHeldBy(run, node, need) {
  const before = fs.readFileSync(run.state, 'utf8');
  const refused = verb(['write-state', `--state=${run.state}`], { nodes: { [node]: { status: 'completed' } } });
  assert.equal(refused.code, 1, refused.stdout);
  assert.match(refused.stderr, /state-node-needs-unmet/);
  assert.match(refused.stderr, new RegExp(`${need} is on the path`));
  assert.equal(fs.readFileSync(run.state, 'utf8'), before);
}

test('guards: with_spec, the problem calling for a specification runs it, and a brief alone records it skipped', t => {
  const withSpec = pastRules(t, { withSpec: true });
  assert.equal(readState(withSpec).workflow.nodes.problem.values.with_spec, true);
  assert.equal(readState(withSpec).workflow.nodes['problem-approval'].values, undefined, 'the scope check sets nothing');
  assertHeldBy(withSpec, 'screens', 'specification');
  const written = atBriefApproval(t, { withSpec: true });
  assert.equal(statusOf(written, 'specification'), 'completed');
  assert.equal(statusOf(written, 'screens'), 'completed');

  const withoutSpec = atBriefApproval(t, { withSpec: false });
  assert.equal(readState(withoutSpec).workflow.nodes.problem.values.with_spec, false);
  assert.equal(statusOf(withoutSpec, 'specification'), 'skipped');
  assert.equal(statusOf(withoutSpec, 'screens'), 'completed');
});

test('guards: the specification input runs the specification whatever the problem recorded, and the problem\'s brief asks it to record with_spec and recommends nothing', t => {
  const inputs = { specification: true };
  const asked = pastRules(t, { inputs, withSpec: false });
  assert.equal(readState(asked).workflow.nodes.problem.values.with_spec, false);
  assertHeldBy(asked, 'screens', 'specification');
  assert.equal(statusOf(atBriefApproval(t, { inputs, withSpec: false }), 'specification'), 'completed');

  const problemBrief = run => {
    const result = verb(['node-brief', `--state=${run.state}`, '--node=problem']);
    assert.equal(result.code, 0, result.stderr);
    return result.stdout;
  };
  const text = problemBrief(freshRun(t, inputs));
  assert.match(text, /with_spec \(bool\)/);
  assert.match(text, /\*\*Record `with_spec`\*\*/);
  assert.doesNotMatch(text, /^recommends:/m);
  assert.doesNotMatch(text, /brief-with-/);
});

test('guards: draws false skips the sketches and the screens, and the run completes with the brief and the scope and no mockups', t => {
  const run = atBriefApproval(t, { draws: false });
  assert.equal(statusOf(run, 'sketches'), 'skipped');
  assert.equal(statusOf(run, 'screens'), 'skipped');
  assert.equal(statusOf(run, 'brief'), 'completed');
  answer(run, 'brief-approval', 'approve-brief');
  walk(run, { task: { status: 'completed' }, nodes: { completion: { status: 'completed' } }, node_summaries: { completion: { summary: 'The brief is ready for the development workflow.' } } });

  // What the completed nodes declared, and the companions they owe; nothing the skipped nodes would have drawn.
  for (const file of [
    'analysis/scope.md', 'analysis/explore/project.md', 'analysis/problem-statement.md', 'analysis/personas.md',
    'analysis/alternatives.md', 'analysis/alternatives.html', 'analysis/decision-areas.json',
    'analysis/design-decisions.md', 'analysis/design-decisions.html',
    'outputs/product-brief.md', 'outputs/product-brief.html', 'outputs/delivery-scope.yml', 'outputs/product-explainer.html',
  ]) {
    const at = path.join(run.dir, file);
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.writeFileSync(at, 'written\n');
  }
  const result = complete(run);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'RUN-COMPLETE\n');
  assert.equal(fs.existsSync(path.join(run.dir, 'analysis/mockups')), false);

  // The same run with the drawing on cannot reach the brief without its screens.
  assertHeldBy(pastRules(t, { draws: true }), 'brief', 'screens');
});

test('guards: the directions are drawn whenever the intake found something to see, whatever the brainstorm marks visual', t => {
  const run = atBriefApproval(t, { draws: true, visualAreas: false });
  assert.equal(statusOf(run, 'sketches'), 'completed');
  assert.equal(statusOf(run, 'screens'), 'completed');

  // With the drawing on, the checkpoint waits for the directions drawn.
  const drawn = atProblemApproval(t);
  placeDirections(drawn);
  answer(drawn, 'problem-approval', 'approve-problem');
  walk(drawn, { nodes: { alternatives: { status: 'completed', values: { visual_areas: false } } } });
  assertHeldBy(drawn, 'direction-approval', 'sketches');
});

test('brief-approval: under a driver, an approval with a long note stays when a change arrives with no name and the note\'s words, and nothing is sent back', t => {
  const note = 'Approved. One thing for whoever builds it: the brief should say that a guest never sees another guest\'s bookings, that the calendar opens '
    + 'on the current week, and that the empty state names the next free day. Change the brief only, the screens stay as they are; nothing here needs another round with me.';
  for (const nodes of [{}, { 'brief-approval': { status: 'completed' } }]) {
    const run = atBriefApproval(t, { driver: { kind: 'cockpit', cwd: '/work' } });
    write(run, {
      nodes: { 'brief-approval': { status: 'completed' } },
      node_summaries: { 'brief-approval': { decisions: [{ option: 'approve-brief', answered_by: 'dana', at: '2026-01-05T09:05:00Z', via: 'cockpit', note }] } },
    });
    const before = readState(run);
    assert.equal(before.node_summaries['brief-approval'].decisions[0].note, note);
    const result = write(run, { nodes, node_summaries: { 'brief-approval': { summary: 'The brief is approved.', decisions: [{ option: 'change-brief', decision: 'Change the brief only', note }] } } });
    assert.match(result.stderr, /answer-not-the-persons:brief-approval — the answer "Change the brief only" at this checkpoint was sent as a person's with no name and is not recorded: the answer the person gave, "Approve the brief", stays with its name and time/);
    const after = readState(run);
    assert.deepEqual(after.node_summaries['brief-approval'], { ...before.node_summaries['brief-approval'], summary: 'The brief is approved.' });
    assert.deepEqual(after.workflow.nodes, before.workflow.nodes, 'no step is sent back');

    // The change the write claimed cannot be carried out after it either.
    const sent = revise(run, 'brief-approval', 'change-brief', note);
    assert.match(sent.stderr, /revise-gate-not-current/);
    assert.deepEqual(readState(run).workflow.nodes, before.workflow.nodes);
  }
});

// The shape of a recorded run: the driver's request holds the approval and its note, the session wrote another answer into the
// record in its place, naming nobody, and the write that closes the request took it.
test('brief-approval: an approval that stands in the request alone is recorded, with its note, in the place of a change the session wrote with no name', t => {
  const gate = 'brief-approval';
  const note = 'Fill in the date for every booking made before the change, not only bookings still open. Say what the panel shows when a booking has no date. Change the brief only, the screens stay.';
  const forms = [['the option', '      - {option: change-brief, decision: "Change the brief only"}\n'], ['only words', '      - {decision: "Change the brief only", by: operator}\n'],
    ['words credited to nobody', '      - {decision: "Change the brief only"}\n'], ['a default', '      - {option: change-brief, by: default}\n']];
  for (const [form, item] of forms) {
    const run = atBriefApproval(t, { driver: { kind: 'cockpit', cwd: '/work' } });
    const before = readState(run).workflow.nodes;
    const file = path.join(run.dir, `gates/${gate}.request.yml`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const head = `version: 1\nnode: ${gate}\nkind: gate\nquestion: "Approve the brief and the screens?"\noptions:\n  - {id: approve-brief, label: "Approve the brief"}\n`
      + '  - {id: change-brief, label: "Change the brief only"}\nasked_at: "2026-01-05T09:00:00Z"\n';
    fs.writeFileSync(file, `${head}answer: null\n`);
    refreshIndex(run.dir);
    write(run, { orchestrator: { gate_pending: { node: gate, request: `gates/${gate}.request.yml`, since: '2026-01-05T09:00:00Z' } }, nodes: { [gate]: { status: 'suspended' } } });
    fs.writeFileSync(file, `${head}answer:\n  option: "approve-brief"\n  note: ${JSON.stringify(note)}\n  answered_by: "dana"\n  at: "2026-01-05T09:05:00Z"\n  via: "cockpit"\n  actor: {kind: "person", id: "dana"}\n`);
    const text = fs.readFileSync(run.state, 'utf8').replace(/^ {2}gate_pending: .*$/m, '  gate_pending: null').replace(new RegExp(`^( {4}${gate}: \\{kind: gate, status: )suspended`, 'm'), '$1completed');
    fs.writeFileSync(run.state, `${text}  ${gate}:\n    headline: "Sent back: change the brief."\n    decisions:\n${item}    status: completed\n`);

    const result = write(run, {});
    const { decisions, headline } = readState(run).node_summaries[gate];
    assert.deepEqual(decisions, [{ option: 'approve-brief', note, answered_by: 'dana', at: '2026-01-05T09:05:00Z', via: 'cockpit', actor: { kind: 'person', id: 'dana' }, decision: 'Approve the brief', by: 'operator' }], form);
    assert.equal(headline, 'Sent back: change the brief.');
    assert.match(result.stderr, form === 'a default' ? /answer-kept:brief-approval/ : /answer-not-the-persons:brief-approval — the answer "Change the brief only" at this checkpoint was sent as a person's with no name/, form);
    const after = readState(run).workflow.nodes;
    assert.deepEqual([after.brief, after[gate].status, after[gate].attempt], [before.brief, 'completed', undefined], 'nothing is sent back');
    assert.match(revise(run, gate, 'change-brief', note).stderr, /revise-gate-not-current/);
  }
});

test('brief-approval: with the screens skipped, the checkpoint marks them skipped and its panel is titled by the brief', t => {
  const run = atBriefApproval(t, { draws: false });
  const checkpoint = checkpointOf(run, 'brief-approval');
  const screens = checkpoint.closed.find(each => each.node === 'screens');
  assert.equal(screens.skipped, true);
  assert.equal(checkpoint.closed.find(each => each.node === 'brief').skipped, undefined);
  const panel = panelOfCheckpoint(checkpoint);
  assert.match(panel.glance[0], / · Product brief and delivery scope$/);
  assert.deepEqual(panel.parts[0], { key: 'title', label: `Checkpoint ${checkpoint.progress.checkpoint} of ${checkpoint.progress.checkpoints_max}`, text: 'Product brief and delivery scope' });

  // With the screens drawn, nothing is marked skipped.
  const drawn = checkpointOf(atBriefApproval(t, { draws: true }), 'brief-approval');
  assert.ok(drawn.closed.every(each => each.skipped === undefined), JSON.stringify(drawn.closed));

  // The question names the brief whether or not screens were drawn.
  assert.equal(checkpoint.ask, 'Approve the product brief?');
  assert.equal(drawn.ask, 'Approve the product brief?');
});

// The intake records `draws` afresh, so a corrected scope decides the drawing from
// then on, either way, whatever the first intake said.
test('guards: correct-scope records draws afresh, switching the sketches and the screens off or on', t => {
  const rescoped = (first, then) => {
    const run = atProblemApproval(t, { draws: first });
    const result = revise(run, 'problem-approval', 'correct-scope', first ? 'Nothing a person sees' : 'It has a screen after all');
    assert.equal(result.code, 0, result.stderr);
    walk(run, { nodes: { intake: { status: 'completed', values: { draws: then } } }, node_summaries: { intake: { summary: 'The scope, corrected.', absent: { research_context: 'no research task was named', work_context: 'no context pack was named' } } } });
    walk(run, { nodes: { problem: { status: 'completed', values: { with_spec: false } } }, node_summaries: { problem: { summary: 'The problem, again.' } } });
    answer(run, 'problem-approval', 'approve-problem');
    placeDirections(run, { drawn: then });
    walk(run, { nodes: { alternatives: { status: 'completed', values: { visual_areas: true } } }, node_summaries: { alternatives: { summary: 'Two directions.' } } });
    return run;
  };

  // With nothing drawn, the directions are text: the mark names no version.
  const off = rescoped(true, false);
  const marked = mark(off);
  assert.equal(marked.code, 0, marked.stderr);
  assert.equal(statusOf(off, 'sketches'), 'skipped');
  assert.equal(readState(off).node_summaries['direction-approval'].decisions[0].decision, 'Calm list');
  walk(off, { nodes: { convergence: { status: 'completed' } }, node_summaries: { convergence: { summary: 'Link-based sharing.' } } });
  walk(off, { nodes: { brief: { status: 'completed' } }, node_summaries: { brief: { summary: 'The brief.' } } });
  assert.equal(statusOf(off, 'screens'), 'skipped');

  assertHeldBy(rescoped(false, true), 'direction-approval', 'sketches');
});

// ---------------------------------------------------------------------------
// the three gates
// ---------------------------------------------------------------------------

/** What `gate-brief` decides about a gate, before a picker shapes it. */
function checkpointOf(run, node) {
  const result = verb(['gate-brief', `--state=${run.state}`, `--node=${node}`, '--checkpoint']);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}

/** A gate's options as `{id: label}`, so a comparison pins no order the spec does not state. */
function labelsOf(run, node) {
  return Object.fromEntries(checkpointOf(run, node).options.map(option => [option.id, option.label]));
}

const REVISED = (node, reruns, reset) => new RegExp(`^revised: ${node} reruns=${reruns} revision=1/10 reset=${reset.join(',')}$`, 'm');

test('problem-approval: a plain scope check, four options with their labels and header, its one continue walked to the brainstorm, all four listed', t => {
  const run = atProblemApproval(t);
  assert.deepEqual(labelsOf(run, 'problem-approval'), {
    'approve-problem': 'Yes, design for this problem',
    'correct-scope': 'Correct the scope',
    'revise-problem': 'Revise the problem',
    'use-quick-design': 'Settle one small design question instead',
  });
  const checkpoint = checkpointOf(run, 'problem-approval');
  assert.equal(checkpoint.ask, 'Is this the right problem to design for?');
  assert.ok(checkpoint.options.every(option => !/brief-with-/.test(option.id)), 'no outcome is chosen here');

  const rich = brief(run, 'problem-approval', '--picker=rich');
  assert.equal(rich.header, 'Scope');
  assert.match(rich.brief, /^Next: Brainstorm alternatives/m);
  assert.equal(checkpoint.options.filter(option => option.effect === 'continue').length, 1, 'one way on');

  // With nothing to stop for, the one continue is recommended.
  const marked = rich.options.filter(option => option.label.endsWith('(Recommended)')).map(option => option.id);
  assert.deepEqual(marked, ['approve-problem']);
  assert.equal(rich.options.find(option => option.id === 'approve-problem').label, 'Yes, design for this problem (Recommended)');

  // Four options fit the rich picker's rows: none is named in the question.
  assert.deepEqual(rich.options.map(option => option.id).filter(id => id !== 'more-details').sort(), ['approve-problem', 'correct-scope', 'revise-problem', 'use-quick-design']);
  assert.match(rich.question, /Is this the right problem to design for\?/);
  assert.doesNotMatch(rich.question, /Also offered/);
});

test('problem-approval: a stop risk recommends the small design question, and both pickers list all four', t => {
  const run = atProblemApproval(t, { problem: { risks: [{ risk: 'How the share card behaves: one bounded question', tag: 'stop' }] } });
  const rich = brief(run, 'problem-approval', '--picker=rich');
  assert.deepEqual(rich.options.map(option => option.id).filter(id => id !== 'more-details').sort(), ['approve-problem', 'correct-scope', 'revise-problem', 'use-quick-design']);
  assert.equal(rich.options.find(option => option.id === 'use-quick-design').label, 'Settle one small design question instead (Recommended)');
  assert.doesNotMatch(rich.question, /Also offered/);

  const plain = brief(run, 'problem-approval', '--picker=plain');
  const ids = plain.options.map(option => option.id);
  assert.equal(ids.at(-1), 'more-details');
  assert.deepEqual(ids.slice(0, -1).sort(), ['approve-problem', 'correct-scope', 'revise-problem', 'use-quick-design']);
  assert.doesNotMatch(plain.question, /Also offered/);
});

test('problem-approval: a stop ends the run, every unexecuted node stopped', t => {
  const run = atProblemApproval(t);
  const unexecuted = ['alternatives', 'sketches', 'direction-approval', 'convergence', 'specification', 'screens', 'brief', 'brief-approval', 'completion'];
  const stopped = write(run, {
    task: { status: 'stopped' },
    nodes: Object.fromEntries([['problem-approval', { status: 'completed' }], ...unexecuted.map(id => [id, { status: 'stopped' }])]),
    node_summaries: { 'problem-approval': { decisions: [{ option: 'use-quick-design' }] } },
  });
  assert.equal(stopped.code, 0, stopped.stderr);
  for (const id of unexecuted) assert.equal(statusOf(run, id), 'stopped', id);
  const close = complete(run);
  assert.equal(close.code, 0, close.stderr);
  assert.ok(close.stdout.endsWith('run stopped: problem-approval - use-quick-design\nRUN-COMPLETE\n'), close.stdout);
});

test('direction-approval and brief-approval: a stop ends the run, every unexecuted node stopped', t => {
  const close = (run, gate, unexecuted) => {
    const stopped = write(run, {
      task: { status: 'stopped' },
      nodes: Object.fromEntries([[gate, { status: 'completed' }], ...unexecuted.map(id => [id, { status: 'stopped' }])]),
      node_summaries: { [gate]: { decisions: [{ option: 'stop-design' }] } },
    });
    assert.equal(stopped.code, 0, stopped.stderr);
    for (const id of unexecuted) assert.equal(statusOf(run, id), 'stopped', id);
    const result = complete(run);
    assert.equal(result.code, 0, result.stderr);
    assert.ok(result.stdout.endsWith(`run stopped: ${gate} - stop-design\nRUN-COMPLETE\n`), result.stdout);
  };
  close(atDirectionApproval(t), 'direction-approval', ['convergence', 'specification', 'screens', 'brief', 'brief-approval', 'completion']);
  close(atBriefApproval(t), 'brief-approval', ['completion']);
});

test('problem-approval: correct-scope re-runs the intake, the problem and the gate, and revise-problem the problem and the gate', t => {
  const scope = atProblemApproval(t);
  const corrected = revise(scope, 'problem-approval', 'correct-scope', 'Guests are outside the organisation only');
  assert.equal(corrected.code, 0, corrected.stderr);
  assert.match(corrected.stdout, REVISED('problem-approval', 'intake', ['intake', 'problem', 'problem-approval']));
  for (const id of ['intake', 'problem', 'problem-approval']) assert.equal(statusOf(scope, id), 'pending', id);

  const problem = atProblemApproval(t);
  const revised = revise(problem, 'problem-approval', 'revise-problem', 'Name the guest persona');
  assert.equal(revised.code, 0, revised.stderr);
  assert.match(revised.stdout, REVISED('problem-approval', 'problem', ['problem', 'problem-approval']));
  assert.equal(statusOf(problem, 'intake'), 'completed', 'the intake is not run again');
  assert.equal(statusOf(problem, 'problem'), 'pending');
});

test('problem_approved: the scope check is skipped, the run goes from the problem to the brainstorm, and it completes with the brief', t => {
  const run = atBriefApproval(t, { inputs: { problem_approved: true } });
  assert.equal(statusOf(run, 'problem-approval'), 'skipped');
  assert.equal(statusOf(run, 'alternatives'), 'completed');
  assert.equal(statusOf(run, 'specification'), 'skipped');
  answer(run, 'brief-approval', 'approve-brief');
  walk(run, { task: { status: 'completed' }, nodes: { completion: { status: 'completed' } }, node_summaries: { completion: { summary: 'The brief is ready for the development workflow.' } } });
  for (const file of [
    'analysis/scope.md', 'analysis/explore/project.md', 'analysis/problem-statement.md', 'analysis/personas.md',
    'analysis/alternatives.md', 'analysis/alternatives.html', 'analysis/design-decisions.md', 'analysis/design-decisions.html',
    'outputs/product-brief.md', 'outputs/product-brief.html', 'outputs/delivery-scope.yml', 'outputs/product-explainer.html',
  ]) {
    const at = path.join(run.dir, file);
    fs.mkdirSync(path.dirname(at), { recursive: true });
    if (!fs.existsSync(at)) fs.writeFileSync(at, 'written\n');
  }
  const result = complete(run);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'RUN-COMPLETE\n');

  // Asking the skipped gate is refused: its guard reads false.
  const refused = verb(['gate-brief', `--state=${atProblemApproval(t, { inputs: { problem_approved: true } }).state}`, '--node=problem-approval']);
  assert.equal(refused.code, 1, refused.stdout);
  assert.match(refused.stderr, /gate-guard-false/);
});

test('problem: with_spec true runs the specification without a question, and the specification input runs it with with_spec false', t => {
  const asked = atBriefApproval(t, { withSpec: true, inputs: { problem_approved: true } });
  assert.equal(readState(asked).workflow.nodes.problem.values.with_spec, true);
  assert.equal(statusOf(asked, 'specification'), 'completed');
  const byInput = atBriefApproval(t, { withSpec: false, inputs: { problem_approved: true, specification: true } });
  assert.equal(statusOf(byInput, 'specification'), 'completed');
  const neither = atBriefApproval(t, { withSpec: false, inputs: { problem_approved: true } });
  assert.equal(statusOf(neither, 'specification'), 'skipped');

  // The problem's brief asks for the value in its closing patch.
  const problem = verb(['node-brief', `--state=${freshRun(t).state}`, '--node=problem']);
  assert.equal(problem.code, 0, problem.stderr);
  assert.match(problem.stdout, /"values": \{"with_spec": true\|false\}/);
});

test('direction-approval: correct-scope re-runs the intake, the problem and the directions, and the scope check only when it was asked', t => {
  const asked = atDirectionApproval(t);
  const corrected = revise(asked, 'direction-approval', 'correct-scope', 'Guests are outside the organisation only');
  assert.equal(corrected.code, 0, corrected.stderr);
  assert.match(corrected.stdout, REVISED('direction-approval', 'intake', ['intake', 'problem', 'problem-approval', 'alternatives', 'sketches', 'direction-approval']));
  for (const id of ['intake', 'problem', 'problem-approval', 'alternatives', 'sketches', 'direction-approval']) assert.equal(statusOf(asked, id), 'pending', id);

  const skipped = atDirectionApproval(t, { inputs: { problem_approved: true } });
  assert.equal(revise(skipped, 'direction-approval', 'correct-scope', 'Guests are outside the organisation only').code, 0);
  assert.equal(statusOf(skipped, 'intake'), 'pending');
  // Re-run, the scope check stays skipped by its input.
  walk(skipped, { nodes: { intake: { status: 'completed', values: { draws: true } } }, node_summaries: { intake: { summary: 'The scope, corrected.', absent: { research_context: 'no research task was named', work_context: 'no context pack was named' } } } });
  walk(skipped, { nodes: { problem: { status: 'completed', values: { with_spec: false } } }, node_summaries: { problem: { summary: 'The problem, again.' } } });
  const gate = verb(['gate-brief', `--state=${skipped.state}`, '--node=problem-approval']);
  assert.match(gate.stderr, /gate-guard-false/);
});

test('direction-approval: with the scope check skipped the rich picker lists the scope correction, and names it when the scope was asked', t => {
  const labelled = 'The problem is wrong · correct the scope';
  const skipped = brief(atDirectionApproval(t, { inputs: { problem_approved: true } }), 'direction-approval', '--picker=rich');
  const ids = skipped.options.map(option => option.id);
  assert.ok(ids.includes('correct-scope'), JSON.stringify(ids));
  assert.equal(skipped.options.find(option => option.id === 'correct-scope').label, labelled);
  assert.ok(ids.includes('choose-direction/calm'), 'the recommended direction keeps its row');
  assert.equal(ids.at(-1), 'more-directions');
  assert.doesNotMatch(skipped.question, /Also offered[^\n]*correct the scope/);

  const asked = brief(atDirectionApproval(t), 'direction-approval', '--picker=rich');
  assert.ok(!asked.options.some(option => option.id === 'correct-scope'));
  assert.match(asked.question, /Also offered, not listed:[^\n]*The problem is wrong · correct the scope/);

  // The plain picker lists it either way.
  const plain = brief(atDirectionApproval(t), 'direction-approval', '--picker=plain');
  assert.ok(plain.options.some(option => option.id === 'correct-scope'));
});

test('direction-approval: its review list carries the problem statement and the personas beside the directions', t => {
  const run = atDirectionApproval(t, {
    inputs: { problem_approved: true },
    problem: { artifacts: [{ path: 'analysis/problem-statement.md', role: 'primary' }, { path: 'analysis/personas.md', role: 'review' }] },
  });
  for (const file of ['analysis/problem-statement.md', 'analysis/personas.md']) fs.writeFileSync(path.join(run.dir, file), '# written\n');
  const text = verb(['gate-brief', `--state=${run.state}`, '--node=direction-approval']).stdout;
  const review = text.split('\n').find(line => line.startsWith('Review:')) ?? '';
  assert.match(review, /analysis\/problem-statement\.md/, text);
  assert.match(review, /analysis\/personas\.md/, text);
});

test('direction-approval: a step that registers several documents keeps them all on the review list, past the cap of three', t => {
  // The roles a run registers: every file but the personas is a deliverable.
  const documents = ['analysis/alternatives.md', 'analysis/problem-statement.md', 'analysis/personas.md', 'analysis/scope.md'];
  const at = ({ asked, draws }) => {
    const run = atDirectionApproval(t, {
      draws,
      inputs: asked ? {} : { problem_approved: true },
      intake: { artifacts: [{ path: 'analysis/scope.md', role: 'primary' }] },
      problem: { artifacts: [{ path: 'analysis/problem-statement.md', role: 'primary' }, { path: 'analysis/personas.md', role: 'review' }] },
      alternatives: { artifacts: [{ path: 'analysis/alternatives.md', role: 'primary' }] },
    });
    for (const file of documents.filter(each => each !== 'analysis/alternatives.md')) fs.writeFileSync(path.join(run.dir, file), '# written\n');
    return run;
  };
  for (const asked of [false, true]) {
    for (const draws of [true, false]) {
      const what = `asked ${asked}, drawn ${draws}`;
      const run = at({ asked, draws });
      const listed = [...documents, ...(draws ? [`${MOCKUPS}/versions/v001/index.html`] : [])];
      const checkpoint = checkpointOf(run, 'direction-approval');
      assert.deepEqual(checkpoint.review.map(each => each.path), listed, what);
      const text = verb(['gate-brief', `--state=${run.state}`, '--node=direction-approval']).stdout;
      const review = text.split('\n').find(line => line.startsWith('Review:')) ?? '';
      const places = listed.map(file => review.indexOf(file));
      assert.ok(places.every((place, index) => place > (places[index - 1] ?? 0)), `${what}: ${review}`);
      const request = verb(['gate-brief', `--state=${run.state}`, '--node=direction-approval', '--request']);
      assert.equal(request.code, 0, request.stderr);
      assert.deepEqual(JSON.parse(request.stdout).context.artifacts.slice(0, listed.length), listed, what);
    }
  }
});

test('direction-approval: its header and question, the directions as rows, recommended first, and "Show me other directions" last', t => {
  const run = atDirectionApproval(t);
  const rich = brief(run, 'direction-approval', '--picker=rich');
  assert.equal(rich.header, 'Direction');
  assert.match(rich.question, /Which direction should the brief build on\?/);
  const ids = rich.options.map(option => option.id);
  assert.equal(ids[0], 'choose-direction/calm', 'the recommended direction first');
  assert.ok(ids.includes('choose-direction/bold'));
  assert.equal(ids.at(-1), 'more-directions');
  assert.equal(rich.options.at(-1).label, 'Show me other directions');
  assert.ok(rich.options[0].label.startsWith('Calm list'), rich.options[0].label);

  const checkpoint = checkpointOf(run, 'direction-approval');
  assert.equal(checkpoint.directions.version, 'v001');
  assert.deepEqual(checkpoint.directions.list.map(each => each.id), ['calm', 'bold']);
  assert.deepEqual(checkpoint.directions.list.find(each => each.id === 'calm').screens.map(each => each.slug), DIRECTION_SCREENS.calm);

  // With nothing drawn, the directions are text and no clickable or comment round is offered.
  const text = checkpointOf(atDirectionApproval(t, { draws: false }), 'direction-approval');
  assert.equal(text.directions.version, null);
  assert.deepEqual(Object.keys(text.directions.roles).sort(), ['mark', 'more']);
});

test('direction-approval: the mark is the continue, its text the direction and its version, and the rule cards and the brief read it', t => {
  const run = atDirectionApproval(t);
  const missing = verb(['write-state', `--state=${run.state}`], { nodes: { 'direction-approval': { status: 'completed' } }, node_summaries: { 'direction-approval': { decisions: [{ option: 'choose-direction' }] } } });
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /^state-mark-missing: /m);
  const marked = mark(run, 'calm', { pins: [{ screen: 'calm-list', words: 'Keep the share badge' }] });
  assert.equal(marked.code, 0, marked.stderr);
  assert.equal(readState(run).node_summaries['direction-approval'].decisions[0].decision, 'Calm list, v001');

  write(run, { nodes: { convergence: { status: 'running' } } });
  const lines = verb(['node-brief', `--state=${run.state}`, '--node=convergence']).stdout.split('\n');
  assert.ok(lines.some(line => /^mark: Calm list \(calm\) — v001$/.test(line)), lines.join('\n'));
  assert.ok(lines.includes('pin: calm-list — Keep the share badge'), lines.join('\n'));
  const card = verb(['area-brief', `--state=${run.state}`, '--node=convergence', '--area=storage', '--json', '--picker=rich']);
  assert.equal(card.code, 0, card.stderr);
  assert.ok(JSON.parse(card.stdout).question.split('\n').includes('Chosen direction: Calm list'));
});

test('direction-approval: more re-runs the brainstorm and the drawing, clickable and comment the drawing alone, each naming its round', t => {
  const more = atDirectionApproval(t);
  const asked = revise(more, 'direction-approval', 'more-directions', 'Draw two or three directions unlike the ones listed');
  assert.equal(asked.code, 0, asked.stderr);
  assert.match(asked.stdout, REVISED('direction-approval', 'alternatives', ['alternatives', 'sketches', 'direction-approval']));
  assert.equal(statusOf(more, 'problem-approval'), 'completed', 'the scope is not asked again');

  for (const [option, note, label] of [
    ['make-clickable', 'Make Bold board clickable: direction bold', 'Make it clickable'],
    ['comment-on-screen', 'The week starts on Monday', 'Comment on a screen'],
  ]) {
    const run = atDirectionApproval(t);
    const result = revise(run, 'direction-approval', option, note);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, REVISED('direction-approval', 'sketches', ['sketches', 'direction-approval']));
    assert.equal(statusOf(run, 'alternatives'), 'completed', `${option}: the brainstorm is not run again`);
    const context = verb(['prior-context', `--state=${run.state}`, '--node=sketches']).stdout;
    assert.ok(context.includes(`Option: \`${option}\` — ${label}`), context);
    assert.ok(context.includes(`Note: ${note}`), context);
  }
});

test('brief-approval: change-screens-and-brief reopens the rule cards with the mark kept, resets a skipped specification and skips it again, and re-runs a written one with the rest', t => {
  const stretch = ['convergence', 'specification', 'screens', 'brief', 'brief-approval'];
  const closeBehind = run => {
    walk(run, { nodes: { screens: { status: 'completed' } }, node_summaries: { screens: { summary: 'v003 of the final screens.' } } });
    walk(run, { nodes: { brief: { status: 'completed' } }, node_summaries: { brief: { summary: 'The brief, rewritten.' } } });
  };

  // Skipped: the stretch is reset whole, and the false guard skips it again on the way.
  const skipped = atBriefApproval(t);
  const screensOnly = brief(skipped, 'brief-approval', '--picker=rich').options.find(option => option.id === 'change-screens-and-brief');
  assert.equal(screensOnly.description, 'Sends the screens and the brief back with your note, then asks you again.');
  assert.deepEqual(screensOnly.reruns.map(each => each.node), ['convergence', 'screens', 'brief'], 'the skipped specification is no re-run of its own');
  const reset = revise(skipped, 'brief-approval', 'change-screens-and-brief', 'Add the guest view');
  assert.equal(reset.code, 0, reset.stderr);
  assert.match(reset.stdout, REVISED('brief-approval', 'convergence', stretch));
  for (const id of stretch) assert.equal(statusOf(skipped, id), 'pending', id);
  // The direction checkpoint is not in the stretch: the mark stays, and the rule cards are asked again with it.
  assert.equal(statusOf(skipped, 'direction-approval'), 'completed');
  assert.equal(readState(skipped).node_summaries['direction-approval'].decisions[0].mark.direction, 'calm');
  walk(skipped, { nodes: { convergence: { status: 'running' } } });
  const card = verb(['area-brief', `--state=${skipped.state}`, '--node=convergence', '--area=access', '--json', '--picker=rich']);
  assert.equal(card.code, 0, card.stderr);
  assert.ok(JSON.parse(card.stdout).question.split('\n').includes('Chosen direction: Calm list'));
  walk(skipped, { nodes: { convergence: { status: 'completed' } }, node_summaries: { convergence: { summary: 'The guest view added to the rules.' } } });
  closeBehind(skipped);
  assert.equal(statusOf(skipped, 'specification'), 'skipped', 'its guard still reads false');
  assert.equal(statusOf(skipped, 'screens'), 'completed');
  assert.equal(statusOf(skipped, 'brief'), 'completed');

  // Written: the guard reads true, so the screens wait for the specification again.
  const written = atBriefApproval(t, { withSpec: true });
  const allThree = brief(written, 'brief-approval', '--picker=rich').options.find(option => option.id === 'change-screens-and-brief');
  assert.equal(allThree.description, 'Sends the screens and the brief back with your note, then asks you again.');
  assert.deepEqual(allThree.reruns.map(each => each.node), ['convergence', 'specification', 'screens', 'brief']);
  const again = revise(written, 'brief-approval', 'change-screens-and-brief', 'Add the guest view');
  assert.equal(again.code, 0, again.stderr);
  assert.match(again.stdout, REVISED('brief-approval', 'convergence', stretch));
  walk(written, { nodes: { convergence: { status: 'completed' } }, node_summaries: { convergence: { summary: 'The guest view added to the rules.' } } });
  assertHeldBy(written, 'screens', 'specification');
  walk(written, { nodes: { specification: { status: 'completed' } }, node_summaries: { specification: { summary: 'The guest view added.' } } });
  closeBehind(written);
  for (const id of ['specification', 'screens', 'brief']) assert.equal(statusOf(written, id), 'completed', id);
});

test('brief-approval: its labels and header, the review naming the brief it approves first and the screens beside it, and change-brief re-runs the brief alone', t => {
  const run = atBriefApproval(t);
  for (const file of ['outputs/product-brief.md', 'analysis/mockups/index.html']) {
    fs.mkdirSync(path.dirname(path.join(run.dir, file)), { recursive: true });
    fs.writeFileSync(path.join(run.dir, file), 'written\n');
  }
  assert.deepEqual(labelsOf(run, 'brief-approval'), {
    'approve-brief': 'Approve the brief',
    'change-screens-and-brief': 'Change the screens and brief',
    'change-brief': 'Change the brief only',
    'stop-design': 'Stop here',
  });
  const rich = brief(run, 'brief-approval', '--picker=rich');
  assert.equal(rich.header, 'Brief');
  const review = rich.brief.split('\n').find(line => line.startsWith('Review:'));
  assert.ok(review, rich.brief);
  // The brief leads the review: the definition names it the gate's subject. The
  // screens the gate needs beside the brief follow it, so the line names both
  // things the question asks to approve within the cap of three.
  assert.match(review, /^Review: \S*outputs\/product-brief\.md, \S*analysis\/mockups\/, /);
  assert.equal(checkpointOf(run, 'brief-approval').subject.path, 'outputs/product-brief.md');
  // A driver still reads the delivery scope the brief step wrote from the
  // request's artifacts, though the Review line has no room left for it.
  assert.doesNotMatch(review, /delivery-scope\.yml/);
  const request = verb(['gate-brief', `--state=${run.state}`, '--node=brief-approval', '--request']);
  assert.equal(request.code, 0, request.stderr);
  const { artifacts } = JSON.parse(request.stdout).context;
  assert.deepEqual(artifacts.slice(0, 2), ['outputs/product-brief.md', 'analysis/mockups/']);
  assert.ok(artifacts.includes('outputs/delivery-scope.yml'), artifacts.join(', '));

  const result = revise(run, 'brief-approval', 'change-brief', 'Tighten the scope section');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, REVISED('brief-approval', 'brief', ['brief', 'brief-approval']));
  assert.equal(statusOf(run, 'brief'), 'pending');
  assert.equal(statusOf(run, 'screens'), 'completed', 'the screens are not drawn again');
});

test('brief-approval: a rule drawn on request and dropped by the final screens leaves the final screens in the review', t => {
  const run = atBriefApproval(t, { convergence: {
    summary: 'The same database.',
    decision_areas: [{ area: 'storage', alternatives_count: 4, recommended: 'same-db', chosen_approach: 'same-db' }],
  } });
  const { review } = checkpointOf(run, 'brief-approval');
  assert.deepEqual(review.map(each => each.path).filter(each => each.startsWith(MOCKUPS)), [`${MOCKUPS}/`]);
});

// The brief-approval card pools the risks of the specification, the screens and
// the brief. An earlier step's risk is listed from that step's own entry, so
// the brief records only what it found itself: a copy it restated, off by a
// word, would be a second item, and the specification is not re-run by
// change-brief, so the pair would outlast the revise.
const SPEC_RISK = 'Guest links expire after a week, and no test covers the expiry';

test('brief-approval: an earlier step\'s risk is listed once from its own entry, and a revise replaces the brief\'s own risks rather than adding to them', t => {
  const run = atBriefApproval(t, { withSpec: true });
  walk(run, { node_summaries: { specification: { risks: [{ risk: SPEC_RISK, tag: 'open', change: 'add the expiry test' }] } } });
  walk(run, { node_summaries: { brief: { risks: [{ risk: 'Mobile is left out with no reason stated', tag: 'open', change: 'state why mobile is left out' }] } } });
  assert.deepEqual(checkpointOf(run, 'brief-approval').risks.open.map(each => each.risk).sort(),
    ['Guest links expire after a week, and no test covers the expiry', 'Mobile is left out with no reason stated']);

  const result = revise(run, 'brief-approval', 'change-brief', 'State why mobile is left out');
  assert.equal(result.code, 0, result.stderr);
  walk(run, {
    nodes: { brief: { status: 'completed' } },
    node_summaries: { brief: { summary: 'The brief, rewritten.', risks: [{ risk: 'Mobile is left out with no reason stated', tag: 'resolved' }] } },
  });
  const after = checkpointOf(run, 'brief-approval').risks;
  assert.deepEqual(after.open.map(each => each.risk), [SPEC_RISK], 'the earlier attempt\'s open risk is gone, the specification\'s kept once');
  assert.deepEqual(after.resolved.map(each => each.risk), ['Mobile is left out with no reason stated']);
});

test('brief: the step records only the risks it found, never an earlier step\'s restated', () => {
  const guide = fs.readFileSync(path.join(ENGINE_DIR, 'workflows/product-design.md'), 'utf8');
  const section = guide.slice(guide.indexOf('## `brief`'), guide.indexOf('## `completion`'));
  const summary = section.slice(section.indexOf('**Summary.**'), section.indexOf('**Re-run.**'));
  assert.doesNotMatch(summary, /risk carried from an earlier step/i, 'no earlier risk is carried into the brief');
  assert.doesNotMatch(summary, /so a parent's scope gate sees it/, 'a parent reads the outputs, not the brief\'s risks');
  assert.match(summary, /an earlier step's risk is not restated/i);
  assert.match(summary, /retag(?:ged|s)? `resolved` on (?:the|that) step/i);
});

// ---------------------------------------------------------------------------
// the node prose: the first look, the drawing rounds and the version checkpoint
// ---------------------------------------------------------------------------

/** The guide's section for `node`, up to the next node section. */
function sectionOf(node) {
  const guide = fs.readFileSync(path.join(ENGINE_DIR, 'workflows/product-design.md'), 'utf8');
  const start = guide.indexOf(`## \`${node}\``);
  assert.ok(start >= 0, node);
  const end = guide.indexOf('\n## ', start + 1);
  return guide.slice(start, end === -1 ? undefined : end);
}

/** A part of a section, from its run-in label to the next one. */
function partOf(section, label) {
  const start = section.indexOf(`**${label}.**`);
  assert.ok(start >= 0, label);
  const next = section.slice(start + 1).search(/\n\*\*(Does|Asks|Writes|Summary|Re-run|Budget)\.\*\*/);
  return section.slice(start, next === -1 ? undefined : start + 1 + next);
}

test('intake: the first look is its own question, asked only in a terminal, and otherwise a by: run fact the summary states', () => {
  const section = sectionOf('intake');
  const does = partOf(section, 'Does');
  assert.match(does, /question id `first-look`/);
  assert.match(does, /"How wide should the first\s+look be\?"/);
  assert.match(does, /"Let it decide" \(recommended/);
  assert.match(does, /"Two or three directions"/);
  assert.match(does, /"Explore widely"/);
  assert.match(does, /`passes by itself: problem-approval` line/);
  assert.match(does, /the `problem_approved` input\s+is not true/, 'a problem approved upstream is not asked the width');
  assert.match(does, /`by: run` fact/);
  assert.match(does, /never a `by: default`\s+answer/);
  assert.match(does, /unknown value is read as `decide`/);

  // Outside the scope's set: the gap page's set never holds it, and its own line says no driver asks it.
  const asks = partOf(section, 'Asks');
  const lines = asks.split(/\r?\n\r?\n/);
  assert.ok(lines.some(each => /^\*\*Without question sets\*\* \(`first-look`\): no width is asked under any driver/.test(each)), asks);
  assert.ok(!lines.some(each => /^\*\*With question sets\*\* \([^)]*`first-look`/.test(each)), 'never suspended to a person');
  assert.doesNotMatch(lines.find(each => each.startsWith('**With question sets**')), /first-look/);

  assert.match(partOf(section, 'Summary'), /the first look's width and\s+why it was taken/);
  const rerun = partOf(section, 'Re-run');
  assert.match(rerun, /A note that names a width/);
  assert.match(rerun, /recorded `by: operator`/);
});

test('sketches and alternatives: every direction drawn whole, the rounds read from the revise option, and no recommendation written', () => {
  const sketches = sectionOf('sketches');
  assert.match(partOf(sketches, 'Does'), /`<direction id>-<screen>`/);
  assert.match(partOf(sketches, 'Does'), /writes no `recommends`/);
  const rerun = partOf(sketches, 'Re-run');
  for (const option of ['more-directions', 'make-clickable', 'comment-on-screen']) assert.match(rerun, new RegExp(`\\*\\*\`${option}\`\\*\\*`));
  assert.match(rerun, /`fidelity: prototype`, `clickable` `<direction area id>\/<direction id>`/);
  assert.match(rerun, /a clickable version never moves/);
  assert.match(rerun, /An ASCII version never gets this round/);
  assert.match(sectionOf('direction-approval'), /drawn as ASCII, no clickable round is offered/);
  const alternatives = sectionOf('alternatives');
  assert.match(partOf(alternatives, 'Does'), /`directions` and `first_look`/);
  assert.match(partOf(alternatives, 'Does'), /after a second failure the node is recorded `failed`/);
  assert.match(partOf(alternatives, 'Re-run'), /every earlier\s+direction is kept as it stands/);
});

test('direction-approval: the prose reads typed words and remarks, maps a form\'s row id to the mark on every host, and is never passed by itself', () => {
  const section = sectionOf('direction-approval');
  assert.match(section, /\*\*Exception\.\*\* This is the version checkpoint/);
  assert.match(section, /never passes by itself/);
  assert.match(section, /`remark: true`/);
  assert.match(section, /a remark in the write\s+that completes the gate is refused/);
  assert.match(section, /`choose-direction\/<direction\s+id>`/);
  assert.match(section, /`directions\.version` in `gate-brief --checkpoint`/);
  assert.doesNotMatch(section, /adopting\s+every recommendation/, 'the old exception is gone');
  for (const host of ['<!-- claude-code -->', '<!-- copilot', '<!-- codex', '<!-- agy', '<!-- opencode']) assert.ok(section.includes(host), host);

  // The rule cards follow the mark and ask nothing of the gate before them.
  const convergence = sectionOf('convergence');
  assert.match(partOf(convergence, 'Does'), /It runs after the mark/);
  assert.match(partOf(convergence, 'Does'), /With no rule area, nothing is asked/);
  assert.doesNotMatch(convergence, /gate_family|approve-direction|revise-direction/);
  assert.match(partOf(convergence, 'Asks'), /stay proposed until `brief-approval`/);
  assert.match(partOf(sectionOf('screens'), 'Does'), /`against`/);
  assert.match(partOf(sectionOf('brief'), 'Does'), /\*\*The chosen direction\*\*/);
});

// ---------------------------------------------------------------------------
// the intake's delegate, and the flags beside the inputs
// ---------------------------------------------------------------------------

test('delegates: completing the intake without Explore listed is refused and writes nothing', t => {
  const closing = delegated => ({
    nodes: { intake: { status: 'completed', values: { draws: true } } },
    node_summaries: { intake: { summary: 'An enhancement with a UI.', absent: { research_context: 'no research task was named', work_context: 'no context pack was named' }, ...delegated } },
  });
  const run = freshRun(t);
  const before = fs.readFileSync(run.state, 'utf8');
  for (const delegated of [{}, { delegated: [] }, { delegated: ['general-purpose'] }]) {
    const refused = verb(['write-state', `--state=${run.state}`], closing(delegated));
    assert.equal(refused.code, 1, refused.stdout);
    assert.match(refused.stderr, /state-delegates-unrecorded/);
    assert.match(refused.stderr, /Explore/);
    assert.equal(fs.readFileSync(run.state, 'utf8'), before);
  }
  const landed = verb(['write-state', `--state=${run.state}`], closing({ delegated: ['Explore'] }));
  assert.equal(landed.code, 0, landed.stderr);
  assert.equal(statusOf(run, 'intake'), 'completed');
});

test('parity: every flag the skill maps names a declared input, and every input an operator sets has a flag', () => {
  const skill = fs.readFileSync(path.join(ENGINE_DIR, '../product-design/SKILL.md'), 'utf8');
  const bullets = skill.split(/^- /m).filter(bullet => bullet.includes('input of the definition'));
  assert.equal(bullets.length, 1, 'the flags bullet');
  const mapped = new Map([...bullets[0].matchAll(/`--([a-z-]+)(?:=[A-Z]+)?` is `([a-z_]+)`/g)].map(match => [match[1], match[2]]));
  assert.ok(mapped.size > 0, 'the flags bullet maps no flag');
  assert.deepEqual([...bullets[0].matchAll(/--([a-z-]+)/g)].map(match => match[1]), [...mapped.keys()], 'a flag the bullet names and does not map');

  const { doc, errors } = parseDefinition(fs.readFileSync(PRODUCT_DESIGN, 'utf8'), PRODUCT_DESIGN);
  assert.deepEqual(errors, []);
  for (const [flag, input] of mapped) assert.ok(Object.hasOwn(doc.inputs, input), `--${flag} names ${input}, which is not an input`);
  const flagged = new Set(mapped.values());
  for (const input of Object.keys(doc.inputs)) {
    if (['task_description', 'embedded', 'specification', 'problem_approved'].includes(input)) continue;
    assert.ok(flagged.has(input), `the input ${input} has no flag`);
  }
});

// Rules nobody was asked about: each proposed rule is a marked choice, asked at the brief checkpoint.
const GUIDES = path.join(ENGINE_DIR, 'workflows');
const guideSection = (name, from, to) => {
  const guide = fs.readFileSync(path.join(GUIDES, name), 'utf8');
  return guide.slice(guide.indexOf(from), guide.indexOf(to, guide.indexOf(from) + 1));
};

test('rules: the convergence guide asks each proposed rule at the brief checkpoint and never says approving adopts it', () => {
  const guide = fs.readFileSync(path.join(GUIDES, 'product-design.md'), 'utf8');
  const section = guideSection('product-design.md', '## `convergence`', '## `specification`');
  assert.match(section, /asked at the brief checkpoint/);
  assert.doesNotMatch(guide, /is adopted if you approve/);
  assert.doesNotMatch(guide, /approving (the brief|it) adopts/);
  assert.doesNotMatch(guide, /you have not yet chosen between/i);
  const brief = guideSection('product-design.md', '## `brief`', '1. **Assemble');
  assert.doesNotMatch(brief, /adopts/);
  assert.match(brief, /asked at the brief checkpoint|asks each/);
});

test('rules: the example is a well-formed choice, the ways in the file\'s order and the recommended one as its leaning', () => {
  const section = guideSection('product-design.md', '## `convergence`', '## `specification`');
  const line = /Your choice: [^`\n]*→[^`\n]*/.exec(section);
  assert.ok(line, 'the guide shows the marked form');
  const choice = parseChoice(line[0].replace(/<[^>]*>/g, m => m.replace(/[<>]/g, '')));
  assert.ok(choice, 'the example reads as a choice');
  assert.ok(choice.ways.length >= 2);
  assert.match(line[0], /\| Leaning: <recommended alternative> — <its reason>/);
  assert.doesNotMatch(section, /the design leans to it|the recommended one first/);
});

test('rules: an area with no recommendation takes the same form, in product design and in research', () => {
  const design = guideSection('product-design.md', '## `convergence`', '## `specification`');
  assert.match(design, /no recommendation[^]*?(same\s+form|in the file's order)/);
  const research = guideSection('research.md', '## `solution-convergence`', '## `high-level-design`');
  assert.match(research, /Your choice: /);
  assert.doesNotMatch(research, /you have not yet chosen between/i);
  assert.match(research, /\{decision, by:\s+default, question_id\}/, 'the recorded default of an area with a recommendation stays');
});

// ---------------------------------------------------------------------------
// what the guide tells a writer about the words a person reads
// ---------------------------------------------------------------------------

/** One second-level section of a markdown file under the engine, its lines joined. */
function proseOf(file, heading) {
  // A Windows checkout ends the lines of a markdown file with CRLF.
  const text = fs.readFileSync(path.join(ENGINE_DIR, file), 'utf8').replace(/\r\n/g, '\n');
  const [, body] = text.split(`\n## ${heading}\n`);
  assert.ok(body, `${file} has a section "${heading}"`);
  return body.split(/\n## /)[0].replace(/\s+/g, ' ');
}

test('guide: the problem statement names each story in plain words, with no id, no mark and nobody\'s account', () => {
  const problem = proseOf('workflows/product-design.md', '`problem`');
  assert.doesNotMatch(problem, /marked drafted/);
  assert.doesNotMatch(problem, /id `user-story-<topic>`/);
  assert.match(problem, /each story opens with a short name of its own in bold and plain words/);
  assert.match(problem, /says they are drafts until confirmed there: no id and no mark on a story/);
  assert.match(problem, /never with the account or the name of who answered/);
  assert.match(problem, /opening with its name as in the statement and carrying no id/, 'and the checkpoint\'s list reads the same');
});

test('guide: the feature specification takes each story\'s id from its name, so its fixed form still holds', () => {
  const specification = proseOf('workflows/product-design.md', '`specification`');
  assert.match(specification, /`user-story-` and the story's name there as a slug/);
  assert.match(specification, /third-level `user-story-<id> \(confirmed\)`/);
});

test('guide: an option says what people see or get, a code only when it is what is decided', () => {
  assert.match(proseOf('references/in-node-questions.md', 'When a question suspends'), /\*\*An option says what people will see or get\*\*/);
  assert.match(proseOf('references/decision-areas.md', 'The shape'), /A title and a description say what people will see or get/);
});
