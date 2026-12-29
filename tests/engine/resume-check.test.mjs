import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ENGINE, ENGINE_DIR, FIXTURES, freeze, legacyMirror, reach, run as runScript, scratch, sibling, variantRoot, verb, write } from '../helpers.mjs';
import { shellPath } from '../../plugins/maister/lib/shell-path.mjs';

/** Run `resume-check` against a run and parse the JSON it always prints. */
function resumeCheck(run) {
  const result = verb(['resume-check', `--state=${run.state}`]);
  return { ...result, json: result.stdout ? JSON.parse(result.stdout) : null };
}

/** Every file under a directory with its bytes, so "nothing was written" is a comparison. */
function snapshot(dir) {
  const files = {};
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath ?? entry.path, entry.name);
    files[path.relative(dir, file)] = fs.readFileSync(file, 'utf8');
  }
  return files;
}

for (const type of ['development', 'performance', 'migrations']) {
  test(`resume-check: a 2.x ${type} directory is refused and left untouched`, t => {
    const run = scratch(t, { fixture: 'prose-2x', type });
    const before = snapshot(run.dir);
    const result = resumeCheck(run);
    assert.equal(result.code, 1, result.stderr);
    assert.equal(result.json.ok, false);
    assert.equal(result.json.code, 'written-by-2x');
    assert.deepEqual(snapshot(run.dir), before);
  });
}

test('resume-check: a 2.x research directory is refused the same way', t => {
  const run = scratch(t, { fixture: 'prose-2x-research', type: 'research' });
  const result = resumeCheck(run);
  assert.equal(result.code, 1, result.stderr);
  assert.equal(result.json.code, 'written-by-2x');
});

test('resume-check: the refusal says 2.x, names both install lines, and guesses no version', t => {
  const run = scratch(t, { fixture: 'prose-2x' });
  const { message } = resumeCheck(run).json;
  assert.match(message, /started on the maister 2\.x plugin/);
  assert.match(message, /maister 3\.0 does not resume it/);
  assert.match(message, /Nothing in the directory was changed/);
  assert.match(message, /artifacts are still readable in place/);
  assert.ok(message.includes('`/plugin marketplace add SkillPanel/maister#release/2.x`'));
  assert.ok(message.includes('`/plugin install maister@maister-plugins-2x`'));
  assert.ok(message.includes('`--context=<this task directory>`'), 'names the context-pack route on 3.0');
  assert.doesNotMatch(message, /\b2\.\d+\.\d+\b/, 'no exact 2.x version: the state never recorded one');
});

test('resume-check: the Copilot build gives the 2.x install line in Copilot CLI commands', t => {
  const run = scratch(t, { fixture: 'prose-2x' });
  const variantEngine = path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs');
  const result = runScript(variantEngine, ['resume-check', `--state=${run.state}`]);
  assert.equal(result.code, 1, result.stderr);
  const { code, message } = JSON.parse(result.stdout);
  assert.equal(code, 'written-by-2x');
  assert.match(message, /started on the maister 2\.x plugin/);
  assert.ok(message.includes('`copilot plugin marketplace add SkillPanel/maister#release/2.x`'));
  assert.ok(message.includes('`copilot plugin install maister-copilot@maister-plugins-2x`'));
  assert.ok(message.includes('`copilot plugin uninstall maister@maister-plugins`'));
  assert.doesNotMatch(message, /\/plugin /, 'no Claude Code slash command');
});

test('resume-check: a 2.x product-design directory is refused the same way and left untouched', t => {
  const run = scratch(t, { fixture: 'prose-2x-product-design', type: 'product-design' });
  const before = snapshot(run.dir);
  const result = resumeCheck(run);
  assert.equal(result.code, 1, result.stderr);
  assert.equal(result.json.code, 'written-by-2x');
  assert.match(result.json.message, /started on the maister 2\.x plugin/);
  assert.doesNotMatch(result.json.message, /product-design/, 'one message for every workflow, naming none');
  assert.deepEqual(snapshot(run.dir), before);
});

test('resume-check: a run the engine froze resumes, with its name, overlays and profile', t => {
  const run = scratch(t);
  const graph = freeze(run, { task: { title: 'Frozen run' } });
  const result = resumeCheck(run);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.equal(result.json.ok, true);
  assert.equal(result.json.workflow.name, graph.name);
  assert.deepEqual(result.json.workflow.overlays, []);
  assert.equal(result.json.workflow.profile, null);
  assert.equal(result.json.title, 'Frozen run');
  assert.equal(result.json.status, 'in_progress');
  assert.equal(result.json.task_path, run.dir);
  assert.equal(result.json.dashboard, pathToFileURL(path.join(run.dir, 'dashboard.html')).href);
});

test('resume-check: a run without a dashboard reports none, so a resume shows no link; one whose page went missing has it copied again', t => {
  const run = scratch(t);
  freeze(run);
  fs.rmSync(path.join(run.dir, 'dashboard.html'));
  const resumed = resumeCheck(run).json;
  assert.equal(resumed.dashboard, pathToFileURL(path.join(run.dir, 'dashboard.html')).href, 'a run that has not ended has its viewer copied again');
  assert.equal(resumed.redrawn, 'Pages drawn again: the dashboard');
  const off = scratch(t, { name: '2026-01-06-off' });
  freeze(off, { orchestrator: { options: { html_output: false } } });
  assert.equal(resumeCheck(off).json.dashboard, null, 'html_output is false');
});

test('resume-check: a missing state file is unreadable, not 2.x', t => {
  const run = scratch(t);
  const result = resumeCheck(run);
  assert.equal(result.code, 1);
  assert.equal(result.json.code, 'state-unreadable');
});

// A step id and a revise option go into the commands a resume prints, so a state
// file holding one the engine never writes is not a run to resume.
const FOREIGN = '$(id)';
const heldRevise = option => 'node_summaries:\n  held-approval:\n    decisions:\n'
  + `      - {option: "${option}", answered_by: "cockpit:ana", at: "2026-01-05T09:40:00Z"}\n`;
const frozen = t => {
  const run = scratch(t);
  freeze(run);
  return run;
};

/** A run frozen from the review loop, its gate not yet reached: the entry holds what each revise goes back to. */
const looped = t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  return run;
};

test('resume-check: a name no engine wrote is refused by its place, never repeated, and nothing is written', async t => {
  for (const [name, make, change, place] of [
    ['a step id', frozen, text => text.replaceAll('analysis', `analysis${FOREIGN}`), 'a step id under workflow.nodes'],
    ['a waiting gate', frozen, text => text.replace(/^orchestrator:\n/m, `$&  gate_pending: {node: "approval${FOREIGN}"}\n`), 'the step id in orchestrator.gate_pending'],
    ['a revise option', sentBack, text => text.replaceAll('send-back', `send-back${FOREIGN}`), 'an option id under workflow.nodes'],
    ['a revise option no one has chosen yet', looped, text => text.replace(/reruns: \{/, `$&"redo${FOREIGN}": draft, `), 'an option id under workflow.nodes'],
    ['the step a revise goes back to', looped, text => text.replace(/(reruns: \{[a-z-]+: )[a-z-]+/, `$1"draft${FOREIGN}"`), 'a step id under workflow.nodes'],
    ['an option that sets a value', looped, text => text.replace(/( review-approval: \{.*)\}$/m, `$1, sets: {"go${FOREIGN}": {done: true}}}`), 'an option id under workflow.nodes'],
    ['what a step waits on', frozen, text => text.replace(/needs: \[analysis\]/, `needs: ["analysis${FOREIGN}"]`), 'a step id under workflow.nodes'],
    // The closing checkpoint offers one revise per key that holds a choice for approval.
    ['a summary', frozen, text => `${text}node_summaries:\n  "analysis${FOREIGN}":\n    summary: "Done."\n`, 'a step id under node_summaries'],
    ['a revise option of the closing checkpoint', frozen, text => text + heldRevise(`revise-${FOREIGN}`), 'the option of a revise under node_summaries'],
    // The later one is applied first, and only then does a write name the earlier.
    ['a revise option behind a later one', sentBack, text => `${text}  held-approval:\n    decisions:\n      - {option: "revise-${FOREIGN}", answered_by: "cockpit:ana", at: "2026-01-05T09:00:00Z"}\n`,
      'the option of a revise under node_summaries'],
  ]) {
    await t.test(name, t => {
      const run = make(t);
      const text = change(fs.readFileSync(run.state, 'utf8'));
      assert.ok(text.includes(FOREIGN), 'the case holds the name');
      fs.writeFileSync(run.state, text);
      const before = snapshot(run.root);
      const result = resumeCheck(run);
      assert.equal(result.code, 1, result.stdout);
      assert.equal(result.json.code, 'state-unreadable');
      assert.ok(result.json.message.includes(`: ${place} is not one the engine writes`), result.json.message);
      assert.ok(!(result.stdout + result.stderr).includes(FOREIGN), 'the name is not repeated');
      assert.deepEqual(snapshot(run.root), before);
    });
  }
});

test('resume-check: every key the writer takes resumes, a step\'s own id or not', t => {
  const run = frozen(t);
  write(run, { node_summaries: { My_Step: { summary: 'Noted.' }, 'phase.1': { summary: 'Noted.' } } });
  assert.equal(resumeCheck(run).code, 0);
});

/** A state as 3.0 wrote it, a summary under a step id the writer took though no workflow declares it. */
const STATE_3_0 = definition => `orchestrator:
  completed_phases: [draft]
  failed_phases: []
  task_ids: {}
  started_phase: draft
  created: "2026-01-05T09:00:00Z"
  options: {html_output: true, mockup_format: html, delegation: {mode: nested, depth: 3, source: "claude default"}}
  task_path: .maister/tasks/development/2026-01-05-sample
  updated: "2026-01-05T09:10:00Z"

task:
  title: "Sample run"
  status: in_progress

workflow:
  source: ${JSON.stringify(definition)}
  overlays: []
  profile: null
  graph_hash: "sha256:64eee7857f96bd6d624dc355762265c9bf351cbeccd0f8a5208dbc60f6e9f690"
  grammar_version: 1
  name: review-loop
  nodes:
    draft: {kind: direct, status: completed, completed: "2026-01-05T09:10:00Z", needs: []}
    figures: {kind: direct, status: pending, needs: [draft]}
    review: {kind: direct, status: pending, needs: [figures]}
    review-approval: {kind: gate, status: pending, needs: [review], reruns: {send-back: draft}}
    side-note: {kind: direct, status: pending, needs: [draft]}
    publish: {kind: direct, status: pending, needs: [review-approval, side-note]}
    final-approval: {kind: gate, status: pending, needs: [publish], reruns: {redo-draft: draft}}

node_summaries:
  draft:
    summary: Drafted.
    status: completed
  Spec_Review:
    summary: Reviewed.
`;

test('resume-check: a state 3.0 wrote, with a step id holding a capital and an underscore, resumes', t => {
  const run = scratch(t);
  fs.writeFileSync(run.state, STATE_3_0(REVISE));
  const result = resumeCheck(run);
  assert.deepEqual([result.code, result.json.workflow.name, result.json.step], [0, 'review-loop', 'figures'], result.stdout);
  write(run, { nodes: { figures: { status: 'skipped' }, review: { status: 'running' } } });
  assert.equal(resumeCheck(run).code, 0, 'and still does once the run went on');
});

test('resume-check: a run of a project\'s own workflow resumes under its own step names, overlaid or not', t => {
  for (const overlaid of [false, true]) {
    const run = scratch(t, { type: 'audits', name: '2026-01-05-release-audit' });
    const home = path.join(run.root, '.maister/workflows');
    fs.cpSync(path.join(FIXTURES, 'custom-workflow'), home, { recursive: true });
    const definition = path.join(home, 'release-audit.yml');
    const graph = freeze(run, { definition, overlays: overlaid ? [path.join(home, 'hardening.overlay.yml')] : [], inputs: { release: 'v2.4.0' } });
    write(run, { nodes: { intake: { status: 'completed' } }, node_summaries: { intake: { summary: 'Listed.' } } });
    const result = resumeCheck(run);
    assert.deepEqual([result.code, result.json.workflow.name, result.json.step], [0, 'release-audit', 'dependency-scan'], result.stdout);
    assert.ok(graph.nodes.some(node => node.id === 'license-scan'), 'a step no built-in has');
  }
});

test('resume-check: a run of an ejected and of an overlaid built-in resumes, with a step of the project\'s own in it', t => {
  const builtin = path.join(ENGINE_DIR, 'workflows');
  const own = 'project-own-check-2';
  const cases = {
    ejected: home => {
      for (const name of ['performance.yml', 'performance.md']) fs.copyFileSync(path.join(builtin, name), path.join(home, name));
      const file = path.join(home, 'performance.yml');
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll('bottleneck-analysis', own));
      fs.writeFileSync(path.join(home, 'performance.md'), fs.readFileSync(path.join(home, 'performance.md'), 'utf8').replaceAll('bottleneck-analysis', own));
      return { definition: file };
    },
    overlaid: home => {
      const file = path.join(home, 'performance.overlay.yml');
      fs.writeFileSync(file, `extends: performance.yml\nadd:\n  ${own}:\n    uses: skill:implementation-verifier\n    needs: [verification]\n`);
      return { definition: path.join(builtin, 'performance.yml'), overlays: [file] };
    },
  };
  for (const [name, make] of Object.entries(cases)) {
    const run = scratch(t, { type: 'performance', name: `2026-01-05-${name}` });
    const home = path.join(run.root, '.maister/workflows');
    fs.mkdirSync(home, { recursive: true });
    const options = make(home);
    const graph = freeze(run, { ...options, inputs: { task_description: 'Make the list load faster' } });
    assert.ok(graph.nodes.some(node => node.id === own), name);
    write(run, { nodes: { [graph.nodes[0].id]: { status: 'completed' } }, node_summaries: { [graph.nodes[0].id]: { summary: 'Done.' } } });
    const result = resumeCheck(run);
    assert.deepEqual([result.code, result.json.workflow.name, result.json.step], [0, 'performance', graph.nodes[1].id], `${name}: ${result.stdout}`);
  }
});

test('resume-check: an unrecorded answer that is no option id leaves the run resumable, and next asks for the id instead of repeating it', async t => {
  for (const answer of ['Continue to the audit', "x'; id; '"]) {
    await t.test(answer, t => {
      const run = frozen(t);
      fs.writeFileSync(run.state, `${fs.readFileSync(run.state, 'utf8').replace(/^( +approval: \{kind: gate, status: )pending/m, '$1completed')}`
        + `node_summaries:\n  approval:\n    answer: {option: "${answer}", answered_by: "cockpit:ana", at: "2026-01-05T09:00:00Z", via: cockpit}\n`);
      const { json } = resumeCheck(run);
      assert.deepEqual(json.unfolded_answer, { gate: 'approval', option: answer });
      assert.ok(json.next.startsWith('the answer at approval is not recorded: write node_summaries.approval flat through write-state — '
        + '{"answer": "<the id of the option it names>", "answered_by": ..., "at": ..., "via": ...} from its answer block — before anything else'), json.next);
      assert.ok(!json.next.includes(answer));
    });
  }
});

test('resume-check: no flag but --state and --no-open is taken', () => {
  assert.equal(verb(['resume-check', '--state=x', '--node=y']).code, 2);
});

test('resume-check: a phase-summary mirror an older run carries is announced once, and changes nothing else', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { context: { risk_level: 'low' } });
  legacyMirror(run, [
    '    analysis:',
    '      decisions:',
    '        - only on the mirror',
    '        - also on the mirror',
    '      risks:',
    '        - a mirrored risk',
    '    specification:',
    '      decisions: not a list',
    '    gap: not a map',
  ]);
  const before = snapshot(run.dir);
  const result = resumeCheck(run);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.json.ok, true);
  assert.ok(!Object.hasOwn(result.json, 'warnings'), 'the JSON keeps its shape');
  assert.deepEqual(result.stderr.split(/\r?\n/).filter(line => line !== ''), [
    'warning: legacy-mirror-ignored: task_context.phase_summaries holds 2 decisions and 1 risk that no step reads; '
      + 'the phase-summary mirror is retired (see the Upgrading note in the changelog)',
  ]);
  assert.deepEqual(snapshot(run.dir), before);
});

test('resume-check: no mirror, or an empty one, prints no warning', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { context: { risk_level: 'low' } });
  assert.equal(resumeCheck(run).stderr, '');
  legacyMirror(run, []);
  const result = resumeCheck(run);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
});

test('resume-check: a mirror whose entries hold no decision and no risk prints no warning', t => {
  const run = scratch(t);
  freeze(run);
  write(run, { context: { risk_level: 'low' } });
  legacyMirror(run, [
    '    analysis:',
    '      summary: Scoped on the mirror.',
    '      decisions: []',
    '      risks: []',
    '    specification:',
    '      summary: Specified.',
  ]);
  const result = resumeCheck(run);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
});

/** A run directory under the umbrella root of a fresh scratch checkout, removed when the test ends. */
function umbrellaRun(t, id = 'r-0001') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-engine-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, '.maister', 'umbrella', 'runs', id);
  fs.mkdirSync(dir, { recursive: true });
  return { root, dir, state: path.join(dir, 'orchestrator-state.yml') };
}

/** A driver recorded on a machine the run has since left: its cwd names no directory here. */
const MOVED_DRIVER = { driver: { kind: 'dispatch', cwd: path.join(os.tmpdir(), 'maister-gone', 'old-machine', 'checkout') } };

test('resume-check: root is the checkout four levels above the state file', t => {
  const run = scratch(t);
  freeze(run);
  const result = resumeCheck(run);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.json.root, run.root);
});

test('resume-check: a moved run resolves to its real checkout, not to the cwd its driver recorded', t => {
  const run = scratch(t);
  freeze(run, { orchestrator: MOVED_DRIVER });
  assert.ok(!fs.existsSync(MOVED_DRIVER.driver.cwd), 'the recorded cwd names no directory');
  const result = resumeCheck(run);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.json.root, run.root);
  assert.equal(result.json.task_path, run.dir);
});

test('resume-check: a moved umbrella-root run resolves to its workspace, not to the recorded cwd', t => {
  const run = umbrellaRun(t);
  freeze(run, { orchestrator: MOVED_DRIVER });
  const result = resumeCheck(run);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.json.root, run.root);
  assert.equal(result.json.task_path, run.dir);
});

for (const suffix of ['moved-1739000000', 'failed-2']) {
  test(`resume-check: a .${suffix.split('-')[0]}-<digits> copy beside a run is refused and left untouched`, t => {
    const run = scratch(t);
    freeze(run);
    const copy = `${run.dir}.${suffix}`;
    fs.cpSync(run.dir, copy, { recursive: true });
    const before = snapshot(copy);
    const result = resumeCheck({ state: path.join(copy, 'orchestrator-state.yml') });
    assert.equal(result.code, 1, result.stdout);
    assert.equal(result.json.ok, false);
    assert.equal(result.json.code, 'run-set-aside');
    assert.match(result.json.message, /not a run/);
    assert.deepEqual(snapshot(copy), before);
    assert.equal(resumeCheck(run).json.ok, true, 'the run itself still resumes');
  });
}

test('resume-check: a set-aside copy of an umbrella-root run is refused too', t => {
  const run = umbrellaRun(t, 'r-0001.moved-42');
  freeze(run);
  assert.equal(resumeCheck(run).json.code, 'run-set-aside');
});

/** The check a session sends: its id in the environment. */
function resumeAs(run, session) {
  const result = verb(['resume-check', `--state=${run.state}`], undefined, { CLAUDE_CODE_SESSION_ID: session });
  return { ...result, json: result.stdout ? JSON.parse(result.stdout) : null };
}

/** The session's pointer under the checkout, parsed, or null. */
function pointerOf(root, session) {
  const file = path.join(root, '.maister/display/sessions', `${session}.json`);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}

test('resume-check: a run it accepts points the session at it, as a state write does, and changes nothing in a run whose pages are current', t => {
  const run = scratch(t);
  freeze(run);
  const before = snapshot(run.dir);
  const result = resumeAs(run, 'session-new');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
  const written = pointerOf(run.root, 'session-new');
  assert.deepEqual(Object.keys(written).sort(), ['run_dir', 'updated', 'version']);
  assert.equal(written.version, 1);
  assert.equal(written.run_dir, run.dir);
  assert.match(written.updated, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.deepEqual(snapshot(run.dir), before, 'the pointer lives outside the run');
  assert.equal(fs.readFileSync(path.join(run.root, '.maister/display/.gitignore'), 'utf8'), '*\n');

  const wrote = verb(['write-state', `--state=${run.state}`], { nodes: { analysis: { status: 'completed' } } }, { CLAUDE_CODE_SESSION_ID: 'session-writer' });
  assert.equal(wrote.code, 0, wrote.stderr);
  const { updated: _resumed, ...resumed } = written;
  const { updated: _wrote, ...writer } = pointerOf(run.root, 'session-writer');
  assert.deepEqual(resumed, writer, 'one shape for both writers');
});

test('resume-check: a session in another folder than the run\'s checkout is pointed at the run from its own folder', t => {
  const run = scratch(t);
  freeze(run);
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maister session ')));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  fs.mkdirSync(path.join(folder, '.maister'));
  const result = verb(['resume-check', `--state=${run.state}`, '--no-open'], undefined, { CLAUDE_CODE_SESSION_ID: 'session-new' }, folder);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.equal(pointerOf(folder, 'session-new').run_dir, run.dir);
  assert.equal(pointerOf(run.root, 'session-new'), null, 'none under the run\'s checkout');
});

test('resume-check (copilot build): COPILOT_AGENT_SESSION_ID names the pointer, never an inherited Claude Code id', t => {
  const run = scratch(t);
  freeze(run);
  const variantEngine = path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs');
  const result = runScript(variantEngine, ['resume-check', `--state=${run.state}`, '--no-open'], undefined, { COPILOT_AGENT_SESSION_ID: 'copilot-session-1', CLAUDE_CODE_SESSION_ID: 'outer-session-1' });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(pointerOf(run.root, 'copilot-session-1').run_dir, run.dir);
  assert.equal(pointerOf(run.root, 'outer-session-1'), null);
});

test('resume-check: a session id changes neither what it prints nor how it exits', t => {
  const run = scratch(t);
  freeze(run, { task: { title: 'Frozen run' } });
  const plain = resumeCheck(run);
  const named = resumeAs(run, 'session-new');
  assert.equal(named.code, plain.code);
  assert.equal(named.stdout, plain.stdout);
  assert.equal(named.stderr, plain.stderr);
});

test('resume-check: a later resume in the same session moves its pointer to that run', t => {
  const first = scratch(t);
  freeze(first);
  const second = sibling(first, { type: 'development', name: '2026-01-06-second' });
  freeze(second);
  resumeAs(first, 'session-new');
  resumeAs(second, 'session-new');
  assert.equal(pointerOf(first.root, 'session-new').run_dir, second.dir);
});

test('resume-check: with no session id, or one that cannot name a file, it writes no pointer', t => {
  const run = scratch(t);
  freeze(run);
  assert.equal(resumeCheck(run).code, 0);
  for (const session of ['../escape', '', '-leading']) {
    const result = resumeAs(run, session);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stderr, '');
  }
  assert.equal(fs.existsSync(path.join(run.root, '.maister/display')), false);
  assert.equal(fs.existsSync(path.join(run.root, '.maister/escape.json')), false);
});

test('resume-check: a refused directory gets no pointer', t => {
  const run = scratch(t, { fixture: 'prose-2x' });
  const result = resumeAs(run, 'session-new');
  assert.equal(result.code, 1, result.stderr);
  assert.equal(result.json.code, 'written-by-2x');
  assert.equal(fs.existsSync(path.join(run.root, '.maister/display')), false);

  const frozen = scratch(t, { name: '2026-01-06-frozen' });
  freeze(frozen);
  const copy = `${frozen.dir}.moved-42`;
  fs.cpSync(frozen.dir, copy, { recursive: true });
  const aside = resumeAs({ state: path.join(copy, 'orchestrator-state.yml') }, 'session-aside');
  assert.equal(aside.json.code, 'run-set-aside');
  assert.equal(pointerOf(frozen.root, 'session-aside'), null);
});

test('resume-check: a pointer that cannot be written is a warning naming it, and the check still accepts', t => {
  const run = scratch(t);
  freeze(run);
  const plain = resumeCheck(run);
  fs.mkdirSync(path.join(run.root, '.maister/display'), { recursive: true });
  fs.writeFileSync(path.join(run.root, '.maister/display/sessions'), 'not a directory');
  const result = resumeAs(run, 'session-new');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, plain.stdout, 'the JSON keeps its shape');
  assert.match(result.stderr, /^warning: \.maister\/display\/sessions\/session-new\.json was not written \(display-unwritable: .*\); the resume check is unaffected$/m);
});

test('resume-check: a suffix that is not digits does not set a run aside', t => {
  const run = scratch(t, { name: '2026-01-05-sample.moved-later' });
  freeze(run);
  assert.equal(resumeCheck(run).json.ok, true);
});

// ---------------------------------------------------------------------------
// `next`: what the session does first, clauses in a fixed order
// ---------------------------------------------------------------------------

const NEXT_REFUSED = 'relay the message verbatim and stop; write nothing, create no task directory, print no marker';
/** A resumed session sent a node update under workflow.nodes, which the writer refuses: the clause says where it goes. */
const NEXT_READY = 'resume the ready set from the frozen graph; a node update goes under the patch\'s top-level nodes, never under workflow';
const NEXT_GATE = 'a gate is pending: take the first line through references/gates.md § Driver-suspended mode — resume';
const NEXT_DASHBOARD = run => `show Dashboard: ${pathToFileURL(path.join(run.dir, 'dashboard.html')).href} once; run no opener`;
const NEXT_REVISE = 'run gate-revise --node=review-approval --option=send-back with the note before anything else';
const REVISE = path.join(FIXTURES, 'definitions/revise.yml');

/** A run frozen from the review loop, its gate answered with a send-back the run has not yet applied. */
function sentBack(t) {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  write(run, {
    nodes: { draft: { status: 'completed', values: { needs_figures: false } } },
    node_summaries: { draft: { summary: 'Drafted the guide.' } },
  });
  write(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } });
  write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed the draft.' } } });
  write(run, {
    nodes: { 'review-approval': { status: 'completed' } },
    node_summaries: { 'review-approval': { decisions: [{ option: 'send-back', answered_by: 'cockpit:ana', at: '2026-01-05T09:40:00Z' }] } },
  });
  return run;
}

test('resume-check next: a refusal says to relay it and write nothing', t => {
  const run = scratch(t, { fixture: 'prose-2x' });
  assert.equal(resumeCheck(run).json.next, NEXT_REFUSED);
  const gone = resumeCheck({ state: path.join(run.dir, 'nothing.yml') });
  assert.equal(gone.json.next, NEXT_REFUSED);
});

test('resume-check next: a run with a dashboard shows it once, then resumes the ready set', t => {
  const run = scratch(t);
  freeze(run);
  assert.equal(resumeCheck(run).json.next, `${NEXT_DASHBOARD(run)}; ${NEXT_READY}`);
});

test('resume-check next: a run with neither a dashboard nor a gate resumes the ready set alone', t => {
  const run = scratch(t);
  freeze(run, { orchestrator: { options: { html_output: false } } });
  assert.equal(resumeCheck(run).json.next, NEXT_READY);
});

test('resume-check next: a dashboard copied again is shown once, directly after the dashboard\'s address', t => {
  const run = scratch(t);
  freeze(run);
  fs.rmSync(path.join(run.dir, 'dashboard.html'));
  assert.equal(resumeCheck(run).json.next, `${NEXT_DASHBOARD(run)}; show Pages drawn again: the dashboard once; ${NEXT_READY}`);
  assert.equal(resumeCheck(run).json.next, `${NEXT_DASHBOARD(run)}; ${NEXT_READY}`, 'a second resume says nothing');
});

test('resume-check next: an unapplied revise comes first, then the dashboard, then the ready set', t => {
  const run = sentBack(t);
  const result = resumeCheck(run);
  assert.equal(result.json.revision.applied, false);
  assert.equal(result.json.next, `${NEXT_REVISE}; ${NEXT_DASHBOARD(run)}; ${NEXT_READY}`);
  fs.rmSync(path.join(run.dir, 'dashboard.html'));
  assert.equal(resumeCheck(run).json.next, `${NEXT_REVISE}; ${NEXT_DASHBOARD(run)}; show Pages drawn again: the dashboard once; ${NEXT_READY}`);
});

test('resume-check next: an applied revise adds no clause', t => {
  const run = sentBack(t);
  const sent = verb(['gate-revise', `--state=${run.state}`, '--node=review-approval', '--option=send-back'], { note: 'Fix section 2' });
  assert.equal(sent.code, 0, sent.stdout + sent.stderr);
  const result = resumeCheck(run);
  assert.equal(result.json.revision.applied, true);
  assert.ok(!result.json.next.includes('gate-revise'), result.json.next);
});

test('resume-check next: the listing form, with no --state, carries none', t => {
  const run = scratch(t);
  freeze(run);
  const result = verb(['resume-check']);
  assert.equal(result.code, 0, result.stderr);
  assert.ok(!Object.hasOwn(JSON.parse(result.stdout), 'next'));
});

// The Node.js check at entry: `locate` and `resume-check` print the marker in
// place of their result below Node.js 20, and let a newer one through. The
// version is faked through the exported function's parameter; no flag takes it.

const RESUME_CHECK_MODULE = path.join(ENGINE_DIR, 'scripts/lib/resume-check.mjs');

test('node check: below Node.js 20 the marker and the 2.x install line come back, and nothing else', async () => {
  const { nodeUnavailable } = await import(pathToFileURL(RESUME_CHECK_MODULE).href);
  for (const version of ['19.9.0', 'v18.19.1', '16.20.2']) {
    const unavailable = nodeUnavailable(version);
    assert.equal(unavailable.marker, 'RUN-FAILED: node-unavailable', version);
    assert.match(unavailable.message, /needs Node\.js 20 or newer/, version);
    assert.ok(unavailable.message.includes(`this is Node.js ${version.replace(/^v/, '')}`), unavailable.message);
    assert.ok(unavailable.message.includes('`/plugin install maister@maister-plugins-2x`'), 'the source tree ships for Claude Code');
    assert.doesNotMatch(unavailable.message, /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+: /, 'a marker, never a refusal code first');
  }
});

test('node check and the 2.x refusal on Codex: no 2.x Codex build exists, and neither message gives a Codex install line', async () => {
  const { nodeUnavailable, writtenBy2x } = await import(pathToFileURL(RESUME_CHECK_MODULE).href);
  const refusal = writtenBy2x('codex');
  assert.match(refusal, /started on the maister 2\.x plugin/);
  assert.match(refusal, /no 2\.x build of maister for Codex/);
  assert.ok(refusal.includes('`/plugin install maister@maister-plugins-2x`'), 'Claude Code\'s 2.x line, as where the task resumes');
  assert.ok(refusal.includes('`copilot plugin install maister-copilot@maister-plugins-2x`'), 'Copilot CLI\'s 2.x line, as where the task resumes');
  assert.match(refusal, /under Claude Code[^.]*or under Copilot CLI/, 'each line is named under its own host');
  assert.ok(refusal.includes('`--context=<this task directory>`'), 'the start-over route on 3.0 stays');
  assert.doesNotMatch(refusal, /codex plugin|\$maister|install[^.]* for Codex/i, 'no Codex install line');

  const unavailable = nodeUnavailable('18.19.1', 'codex');
  assert.equal(unavailable.marker, 'RUN-FAILED: node-unavailable');
  assert.match(unavailable.message, /needs Node\.js 20 or newer/);
  assert.match(unavailable.message, /no 2\.x build of maister for Codex/);
  assert.match(unavailable.message, /install Node\.js 20 or newer/i);
  assert.doesNotMatch(unavailable.message, /plugin (?:install|marketplace)|`/, 'no install line at all');

  assert.equal(writtenBy2x(), writtenBy2x('claude'), 'the source tree ships for Claude Code');
  assert.ok(nodeUnavailable('18.19.1', 'copilot').message.includes('`copilot plugin install maister-copilot@maister-plugins-2x`'));
});

test('node check and the 2.x refusal on opencode: worded as on Codex, naming opencode, with no opencode install line', async () => {
  const { nodeUnavailable, writtenBy2x } = await import(pathToFileURL(RESUME_CHECK_MODULE).href);
  assert.equal(writtenBy2x('opencode'), writtenBy2x('codex').replace('for Codex', 'for opencode'));
  assert.deepEqual(nodeUnavailable('18.19.1', 'opencode'),
    { ...nodeUnavailable('18.19.1', 'codex'), message: nodeUnavailable('18.19.1', 'codex').message.replace('for Codex', 'for opencode') });
});

test('node check: Node.js 20 and newer pass, and so does this one, so resume-check answers as before', async t => {
  const { nodeUnavailable } = await import(pathToFileURL(RESUME_CHECK_MODULE).href);
  for (const version of ['20.0.0', 'v20.19.0', '22.22.2', '24.1.0', process.versions.node]) assert.equal(nodeUnavailable(version), null, version);
  const run = scratch(t);
  freeze(run);
  const result = resumeCheck(run);
  assert.equal(result.code, 0, result.stderr);
  assert.ok(!result.stdout.includes('node-unavailable'), result.stdout);
  assert.equal(result.json.ok, true);
});

// ---------------------------------------------------------------------------
// the step to brief and the section to print
// ---------------------------------------------------------------------------

const KEYS = ['step', 'step_title', 'step_call', 'section_call'];
const DRIVEN_CALL = engine => `node ${shellPath(engine)} reference --at='references/gates.md § Driver-suspended mode — the write order' `
  + "--at='references/gates.md § Driver-suspended mode — resume'";

/** The four keys of a check, whole, run on `engine` (the source's unless given). */
function named(run, engine = ENGINE) {
  const result = runScript(engine, ['resume-check', `--state=${run.state}`, '--no-open']);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.equal(result.stdout.includes('\n\n== '), false, 'no section prints while no gate waits');
  const json = JSON.parse(result.stdout);
  return Object.fromEntries(KEYS.map(key => [key, json[key]]));
}

const call = (engine, verbName, run, id) => `node ${shellPath(engine)} ${verbName} --state=${shellPath(run.state)} --node=${id}`;

for (const [label, engine] of [['source', () => ENGINE], ['variant', () => path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs')]]) {
  test(`resume-check (${label}): a node due, a node running, a sub-run running and an ended run each read as the table says`, t => {
    const eng = engine();
    // Row 6: nothing started, a node due. The guard is not read; the title is the definition's.
    const fresh = scratch(t);
    freeze(fresh);
    assert.deepEqual(named(fresh, eng), { step: 'analysis', step_title: 'Scope analysis', step_call: call(eng, 'node-brief', fresh, 'analysis'), section_call: null });

    // Row 5: a node started and not ended, with a humanized title.
    const running = scratch(t, { name: '2026-01-06-running' });
    freeze(running);
    reach(running, { nodes: { implementation: { status: 'running' } } });
    assert.deepEqual(named(running, eng), { step: 'implementation', step_title: 'Implementation', step_call: call(eng, 'node-brief', running, 'implementation'), section_call: null });

    // Row 4: a workflow: node running reads the hand-off.
    const sub = scratch(t, { name: '2026-01-07-sub' });
    freeze(sub);
    reach(sub, { nodes: { research: { status: 'running' } } });
    assert.deepEqual(named(sub, eng), { step: 'research', step_title: 'Research', step_call: call(eng, 'subrun-handoff', sub, 'research'), section_call: null });

    // Row 7: only the closing patch left.
    const closing = scratch(t, { name: '2026-01-08-closing' });
    freeze(closing);
    reach(closing, { nodes: { research: { status: 'completed' } } });
    assert.deepEqual(named(closing, eng), { step: null, step_title: null, step_call: null, section_call: null });

    // Row 1: the run has ended; the same state, now stopped, names nothing.
    write(closing, { task: { status: 'completed' } });
    assert.deepEqual(named(closing, eng), { step: null, step_title: null, step_call: null, section_call: null });
  });
}

test('resume-check: a driven run names the two-section call, and a terminal run names none', t => {
  const run = scratch(t);
  freeze(run, { orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } });
  const driven = named(run);
  assert.equal(driven.section_call, DRIVEN_CALL(ENGINE));
  assert.equal(driven.step, 'analysis', 'the due step is named beside the section');
});

test('resume-check: a revise not yet applied outranks a running node and a running sub-run', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE, orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } });
  write(run, {
    nodes: { draft: { status: 'completed', values: { needs_figures: false } } },
    node_summaries: { draft: { summary: 'Drafted.' } },
  });
  write(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } });
  write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.' } } });
  write(run, {
    nodes: { 'review-approval': { status: 'completed' } },
    node_summaries: { 'review-approval': { decisions: [{ option: 'send-back', answered_by: 'cockpit:ana', at: '2026-01-05T09:40:00Z' }] } },
  });
  write(run, { nodes: { publish: { status: 'running' } } });
  assert.deepEqual(named(run), { step: null, step_title: null, step_call: null, section_call: DRIVEN_CALL(ENGINE) });

  const sub = scratch(t, { name: '2026-01-09-sub' });
  freeze(sub);
  reach(sub, { nodes: { research: { status: 'running' } } });
  assert.equal(named(sub).step_call, call(ENGINE, 'subrun-handoff', sub, 'research'));
});

test('resume-check: a refusal carries none of the four keys and prints as it did', t => {
  const run = scratch(t, { fixture: 'prose-2x' });
  const result = resumeCheck(run);
  assert.equal(result.code, 1);
  assert.deepEqual(Object.keys(result.json), ['ok', 'code', 'message', 'next']);
  assert.equal(result.stdout.endsWith('}\n'), true);
  assert.equal(result.stdout.includes('\n\n== '), false);
});

test('resume-check: the run folder is byte for byte the same after every check', t => {
  const run = scratch(t);
  freeze(run, { orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } });
  reach(run, { nodes: { implementation: { status: 'running' } } });
  const before = snapshot(run.dir);
  named(run);
  named(run, path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs'));
  assert.deepEqual(snapshot(run.dir), before);
});

test('resume-check: a terminal run with a revise not yet applied names no step and no section', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  write(run, {
    nodes: { draft: { status: 'completed', values: { needs_figures: false } } },
    node_summaries: { draft: { summary: 'Drafted.' } },
  });
  write(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } });
  write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.' } } });
  write(run, {
    nodes: { 'review-approval': { status: 'completed' } },
    node_summaries: { 'review-approval': { decisions: [{ option: 'send-back', answered_by: 'tester', at: '2026-01-05T09:40:00Z' }] } },
  });
  write(run, { nodes: { publish: { status: 'running' } } });
  assert.deepEqual(named(run), { step: null, step_title: null, step_call: null, section_call: null });
});

test('resume-check: with only the closing patch left, a driven run names the two-section call and no step', t => {
  const run = scratch(t, { name: '2026-01-10-driven-closing' });
  freeze(run, { orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } });
  reach(run, { nodes: { research: { status: 'completed' } } });
  assert.deepEqual(named(run), { step: null, step_title: null, step_call: null, section_call: DRIVEN_CALL(ENGINE) });
});

test('resume-check: a node due is named without its guard being read, on both trees', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  write(run, {
    nodes: { draft: { status: 'completed', values: { needs_figures: false } } },
    node_summaries: { draft: { summary: 'Drafted.' } },
  });
  for (const engine of [ENGINE, path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs')]) {
    assert.deepEqual(named(run, engine), { step: 'figures', step_title: 'Figures', step_call: call(engine, 'node-brief', run, 'figures'), section_call: null });
  }
});
