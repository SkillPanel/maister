import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

import { ENGINE_DIR, FIXTURES, ROOT, freezePatch, readDashboard, readState, run, scratch, verb } from '../helpers.mjs';
import { readDefinition } from '../../plugins/maister/skills/workflow-engine/scripts/lib/definition.mjs';
import { explainerOf, explainerOff } from '../../plugins/maister/skills/workflow-engine/scripts/lib/companions.mjs';

// The explainer pages beside research's: development's specification and
// change explainers, performance's and product design's. Development's
// specification explainer is the audit's to write, once its fix pass is done,
// so the page shows the specification its approval is asked about. Each is a declared
// artifact whose path ends in `-explainer.html`, which is what the engine reads
// as an explainer; its absence is sanctioned in `brief:`; `run-context` and
// `node-brief` say whether it is written, and why not; the project's config
// turns one off per step (`workflows.<w>.explainers`), which the dashboard
// honours by dropping its card.

const WORKFLOWS = path.join(ENGINE_DIR, 'workflows');
const definition = name => readDefinition(path.join(WORKFLOWS, `${name}.yml`)).doc;
const plain = value => JSON.parse(JSON.stringify(value));

const EXPLAINERS = {
  development: { 'spec-audit': 'implementation/spec-explainer.html', finalization: 'verification/change-explainer.html' },
  performance: { finalization: 'verification/performance-explainer.html' },
  'product-design': { brief: 'outputs/product-explainer.html' },
  research: { 'research-foundation': 'outputs/research-explainer.html' },
  migration: {},
  'mockup-studio': {},
};

const REASON = "HTML output is off for this run, the project's config turns this explainer off, or the explainer writer failed twice; the step's summary says which.";

// ---------------------------------------------------------------------------
// Declarations

test('each built-in declares exactly its explainers, each sanctioned absent in its brief', () => {
  for (const [name, expected] of Object.entries(EXPLAINERS)) {
    const doc = definition(name);
    const found = {};
    for (const [id, node] of Object.entries(doc.nodes)) {
      const explainer = explainerOf(node);
      if (explainer !== null) found[id] = explainer.path;
    }
    assert.deepEqual(found, expected, name);
    for (const id of Object.keys(expected)) {
      assert.equal(explainerOf(doc.nodes[id]).key, 'explainer', `${name}.${id}: declared under the key explainer`);
      assert.equal(doc.brief[id]?.absent?.explainer, REASON, `${name}.${id}: the absence is sanctioned`);
    }
  }
});

test('explainerOf reads only a literal path ending in -explainer.html; explainerOff only a literal false', () => {
  assert.deepEqual(plain(explainerOf({ outputs: { artifacts: { report: 'r.md', page: 'out/x-explainer.html' } } })), { key: 'page', path: 'out/x-explainer.html' });
  assert.equal(explainerOf({ outputs: { artifacts: { page: 'out/explainer.html' } } }), null);
  assert.equal(explainerOf({ outputs: { artifacts: { page: '${a.artifacts.b}-explainer.html' } } }), null);
  assert.equal(explainerOf({ type: 'gate' }), null);
  assert.equal(explainerOff({ explainers: { brief: false } }, 'brief'), true);
  assert.equal(explainerOff({ explainers: { brief: true } }, 'brief'), false);
  assert.equal(explainerOff({ explainers: { brief: 'no' } }, 'brief'), false);
  assert.equal(explainerOff(null, 'brief'), false);
});

// ---------------------------------------------------------------------------
// A frozen development run

function config(dir, text) {
  const file = path.join(dir, '.maister', 'config.yml');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function frozen(t, { name = 'development', text = null, html = true, inputs = { task_description: 'Add a tag filter' } } = {}) {
  const runDir = scratch(t, { type: name, name: '2026-01-05-sample' });
  if (text !== null) config(runDir.root, text);
  const { patch } = freezePatch({ definition: path.join(WORKFLOWS, `${name}.yml`), inputs, orchestrator: { options: { html_output: html } } });
  const result = verb(['write-state', `--state=${runDir.state}`], patch, { CLAUDE_PROJECT_DIR: runDir.root });
  assert.equal(result.code, 0, result.stderr);
  return { run: runDir, result };
}

const context = (runDir, node) => {
  const result = verb(['run-context', `--state=${runDir.state}`, `--node=${node}`], undefined, { CLAUDE_PROJECT_DIR: runDir.root });
  assert.equal(result.code, 0, result.stderr);
  return result.stdout;
};
const brief = (runDir, node) => {
  const result = verb(['node-brief', `--state=${runDir.state}`, `--node=${node}`], undefined, { CLAUDE_PROJECT_DIR: runDir.root });
  assert.equal(result.code, 0, result.stderr);
  return result.stdout;
};
const line = (text, key) => text.split('\n').find(each => each.startsWith(`${key}: `)) ?? null;
const STYLE = /html-report-style\.md$/;

test('run-context: an explainer to write prints its page, and the style guide even where no companion is owed', t => {
  const { run: runDir } = frozen(t);
  const finalization = context(runDir, 'finalization');
  assert.equal(line(finalization, 'explainer'), 'explainer: verification/change-explainer.html');
  assert.match(line(finalization, 'html'), STYLE);
  assert.match(finalization, /^companions: none$/m);
  const audit = context(runDir, 'spec-audit');
  assert.equal(line(audit, 'explainer'), 'explainer: implementation/spec-explainer.html');
  assert.match(line(audit, 'html'), STYLE);
  assert.match(audit, /^companions: none$/m);
  // A node declaring none prints no explainer line, and a gate never does: the
  // specification owes its page and no longer the explainer.
  const spec = context(runDir, 'specification');
  assert.equal(line(spec, 'explainer'), null);
  assert.match(spec, /implementation\/spec\.html/);
  assert.equal(line(context(runDir, 'planning'), 'explainer'), null);
  assert.equal(line(context(runDir, 'verification-approval'), 'explainer'), null);
});

test('run-context: with HTML output off every explainer is off, with that reason', t => {
  const { run: runDir } = frozen(t, { html: false });
  const finalization = context(runDir, 'finalization');
  assert.equal(line(finalization, 'explainer'), 'explainer: off — HTML output is off for this run.');
  assert.equal(line(finalization, 'html'), 'html: off');
  assert.equal(line(context(runDir, 'spec-audit'), 'explainer'), 'explainer: off — HTML output is off for this run.');
});

test('the config turns one explainer off and leaves the others; a step with only a drawn page reads html off', t => {
  const { run: runDir, result } = frozen(t, { text: 'workflows:\n  development:\n    explainers:\n      spec-audit: false\n      finalization: true\n' });
  assert.equal(result.stderr, '');
  assert.deepEqual(readState(runDir).orchestrator.options.workflow_config, { explainers: { 'spec-audit': false, finalization: true }, auto_continue: ['implementation-approval'], by_default: ['implementation-approval'] });
  const audit = context(runDir, 'spec-audit');
  assert.equal(line(audit, 'explainer'), "explainer: off — The project's config turns this explainer off.");
  assert.equal(line(audit, 'html'), 'html: off', 'the audit owes no other page');
  assert.equal(line(context(runDir, 'specification'), 'html'), 'html: off', 'the engine draws the spec\'s page; no writer reads the guide');
  assert.match(context(runDir, 'specification'), /implementation\/spec\.html$/m, 'the spec\'s page is still listed');
  assert.equal(line(context(runDir, 'finalization'), 'explainer'), 'explainer: verification/change-explainer.html');
  assert.match(line(context(runDir, 'finalization'), 'html'), STYLE, 'the explainer\'s writer keeps its guide');
});

test('a closing step whose only page is turned off reads html off', t => {
  const { run: runDir } = frozen(t, { text: 'workflows:\n  development:\n    explainers:\n      finalization: false\n' });
  const finalization = context(runDir, 'finalization');
  assert.equal(line(finalization, 'html'), 'html: off');
  assert.equal(line(finalization, 'explainer'), "explainer: off — The project's config turns this explainer off.");
});

test('node-brief: a page to write prints the writer call, the check script and the row; an off page only its line', t => {
  const { run: runDir } = frozen(t, { text: 'workflows:\n  development:\n    explainers:\n      spec-audit: false\n' });
  const finalization = brief(runDir, 'finalization');
  assert.ok(finalization.includes('\nexplainer: verification/change-explainer.html\n'));
  assert.match(finalization, /^explainer writer: maister:explainer-writer, model \S+, effort \S+ /m);
  const script = line(finalization, '- check_script');
  assert.ok(script !== null, 'the check script line');
  assert.ok(fs.existsSync(script.slice('- check_script: '.length)), 'the check script exists where the line says');
  assert.match(finalization, /^convention \(writes an explainer\): /m);
  const audit = brief(runDir, 'spec-audit');
  assert.ok(audit.includes("\nexplainer: off — The project's config turns this explainer off.\n"));
  assert.doesNotMatch(audit, /^explainer writer:/m);
  // A step declaring no explainer gets neither the line nor the row.
  const planning = brief(runDir, 'planning');
  assert.doesNotMatch(planning, /^explainer/m);
  assert.doesNotMatch(planning, /writes an explainer/);
});

test('performance and product design print their pages', t => {
  assert.equal(line(context(frozen(t, { name: 'performance' }).run, 'finalization'), 'explainer'), 'explainer: verification/performance-explainer.html');
  const design = frozen(t, { name: 'product-design', inputs: { task_description: 'A sharing panel' } }).run;
  assert.equal(line(context(design, 'brief'), 'explainer'), 'explainer: outputs/product-explainer.html');
});

// ---------------------------------------------------------------------------
// The config switch: invalid entries

const configWarnings = stderr => stderr.split('\n').filter(each => each.startsWith('warning: workflows-config:')).map(each => each.slice('warning: '.length));

test('the freeze drops each bad explainers entry with a warning naming file and dotted key', t => {
  const { run: runDir, result } = frozen(t, { text: [
    'workflows:',
    '  development:',
    '    explainers:',
    '      spec-audit: maybe',
    '      specification: false',
    '      planning: false',
    '      specification-approval: false',
    '      ghost: false',
    '      finalization: false',
    '',
  ].join('\n') });
  assert.deepEqual(readState(runDir).orchestrator.options.workflow_config, { explainers: { finalization: false }, auto_continue: ['implementation-approval'], by_default: ['implementation-approval'] });
  const at = 'workflows-config:.maister/config.yml:workflows.development.explainers';
  assert.deepEqual(configWarnings(result.stderr), [
    `${at}.spec-audit — true or false is expected, not "maybe"; the entry is ignored`,
    `${at}.specification — specification declares no explainer page (an artifact ending in -explainer.html); the entry is ignored`,
    `${at}.planning — planning declares no explainer page (an artifact ending in -explainer.html); the entry is ignored`,
    `${at}.specification-approval — specification-approval is a gate, which writes no page; the entry is ignored`,
    `${at}.ghost — development has no step ghost; the entry is ignored`,
  ]);
});

test('an explainers value that is not a mapping is ignored whole, and every explainer stays on', t => {
  const { run: runDir, result } = frozen(t, { text: 'workflows:\n  development:\n    explainers: false\n' });
  // Only development's own default is left: its implementation approval, continued on a clean end.
  assert.deepEqual(readState(runDir).orchestrator.options.workflow_config, { auto_continue: ['implementation-approval'], by_default: ['implementation-approval'] });
  assert.deepEqual(configWarnings(result.stderr), [
    'workflows-config:.maister/config.yml:workflows.development.explainers — a mapping of step id to true or false is expected, not false; it is ignored, and every explainer is written',
  ]);
  assert.equal(line(context(runDir, 'finalization'), 'explainer'), 'explainer: verification/change-explainer.html');
});

test('validate (--check) reports the same warnings and starts nothing', t => {
  const runDir = scratch(t, { type: 'development', name: '2026-01-05-sample' });
  config(runDir.root, 'workflows:\n  development:\n    explainers:\n      planning: false\n      finalization: off\n');
  const result = verb(['validate', `--definition=${path.join(WORKFLOWS, 'development.yml')}`], undefined, { CLAUDE_PROJECT_DIR: runDir.root });
  assert.equal(result.code, 0, result.stderr);
  const at = 'workflows-config:.maister/config.yml:workflows.development.explainers';
  assert.deepEqual(JSON.parse(result.stdout).warnings.filter(each => each.startsWith('workflows-config:')), [
    `${at}.planning — planning declares no explainer page (an artifact ending in -explainer.html); the entry is ignored`,
    `${at}.finalization — true or false is expected, not "off"; the entry is ignored`,
  ]);
  assert.equal(fs.existsSync(runDir.state), false);
});

// ---------------------------------------------------------------------------
// The dashboard

const script = fs.readFileSync(path.join(ROOT, 'plugins/maister/skills/orchestrator-framework/assets/dashboard.js'), 'utf8').replace(/\r\n/g, '\n');

/** The dashboard's drawing functions, from its script run in a bare context: with no document it starts nothing. */
function viewer() {
  const sandbox = vm.createContext({});
  vm.runInContext(script, sandbox);
  return sandbox;
}

/** A frozen run of `name` with each explainer it declares written on disk, then one empty write so the data lists them. */
function withExplainers(t, name, text = null) {
  const { run: runDir } = frozen(t, { name, text, inputs: { task_description: 'Add a tag filter' } });
  for (const file of Object.values(EXPLAINERS[name])) {
    fs.mkdirSync(path.dirname(path.join(runDir.dir, file)), { recursive: true });
    fs.writeFileSync(path.join(runDir.dir, file), '<!DOCTYPE html>\n');
  }
  const result = verb(['write-state', `--state=${runDir.state}`], {}, { CLAUDE_PROJECT_DIR: runDir.root });
  assert.equal(result.code, 0, result.stderr);
  return readDashboard(runDir);
}

test('pages: each workflow lists its explainers on disk, each named and under its step, and a turned-off one is not listed', t => {
  for (const name of ['development', 'performance', 'product-design']) {
    const data = withExplainers(t, name);
    const listed = data.pages.filter(page => page.kind === 'explainer');
    assert.deepEqual(listed.map(page => [page.phase, page.href]), Object.entries(EXPLAINERS[name]), name);
    for (const page of listed) assert.equal(page.name, page.href.endsWith('spec-explainer.html') ? 'Specification explainer' : 'Explainer');
    // The documents card links each one, marked an explainer.
    const rows = viewer().documentRows(data).join('\n');
    for (const page of listed) assert.ok(rows.includes(`<a class="db-drow" href="${page.href}" target="_blank" rel="noopener"><span class="db-dn">${page.name} <span class="fs-nt">↗</span></span><span class="end">Explainer</span></a>`), `${name}: ${page.href}`);
  }
  const off = withExplainers(t, 'development', 'workflows:\n  development:\n    explainers:\n      spec-audit: false\n');
  assert.deepEqual(off.pages.filter(page => page.kind === 'explainer').map(page => page.href), ['verification/change-explainer.html']);
});

test('projection: companions_off carries each explainer the config turned off, and only then', t => {
  const off = readDashboard(frozen(t, { text: 'workflows:\n  development:\n    explainers:\n      finalization: false\n      spec-audit: true\n' }).run);
  assert.deepEqual(off.companions_off, ['verification/change-explainer.html']);
  assert.equal(Object.hasOwn(readDashboard(frozen(t, { text: 'html_output: true\n' }).run), 'companions_off'), false);
  const both = readDashboard(frozen(t, { text: 'workflows:\n  development:\n    html_companions:\n      planning: []\n    explainers:\n      spec-audit: false\n' }).run);
  assert.deepEqual(both.companions_off, ['implementation/spec-explainer.html', 'implementation/implementation-plan.md']);
});

// ---------------------------------------------------------------------------
// A run frozen on an earlier definition

test('a run frozen on the definition before the explainers still resumes; the brief names the drift as designed', t => {
  const { run: runDir } = frozen(t);
  const text = fs.readFileSync(runDir.state, 'utf8');
  const before = 'sha256:70d3e772419b0fc36af0a4971ec8eefef6319a37e3355abab4e3d5d69f5b660b';
  fs.writeFileSync(runDir.state, text.replace(/graph_hash: [^\n,}]+/, `graph_hash: ${before}`));
  const env = { CLAUDE_PROJECT_DIR: runDir.root };
  const resumed = verb(['resume-check', `--state=${runDir.state}`, '--no-open'], undefined, env);
  assert.equal(resumed.code, 0, resumed.stderr);
  assert.equal(JSON.parse(resumed.stdout).ok, true);
  const nodeBrief = verb(['node-brief', `--state=${runDir.state}`, '--node=intake'], undefined, env);
  assert.equal(nodeBrief.code, 0, nodeBrief.stderr);
  assert.match(nodeBrief.stderr, /node-brief-graph-drift/);
  assert.equal(verb(['run-context', `--state=${runDir.state}`, '--node=finalization'], undefined, env).code, 0);
});

// ---------------------------------------------------------------------------
// The check on a development wrap-up page

const CHECK = path.join(ROOT, 'plugins/maister/skills/orchestrator-framework/scripts/check-explainer.mjs');
const CHANGE = path.join(FIXTURES, 'explainer', 'change');
const SOURCES = ['../implementation/spec.md', 'implementation-verification.md', 'code-risk-review.md'];

function copy(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-change-explainer-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(CHANGE, dir, { recursive: true });
  return dir;
}

function check(dir) {
  const result = run(CHECK, ['--page=change-explainer.html', ...SOURCES.map(each => `--source=${each}`)], undefined, {}, path.join(dir, 'verification'));
  return { ...result, report: JSON.parse(result.stdout) };
}

test('the check passes the change explainer fixture, every figure traced and every section linked', t => {
  const result = check(copy(t));
  assert.equal(result.code, 0, result.stdout);
  assert.deepEqual(result.report.findings, []);
  assert.equal(result.report.sections, 3);
});

test('the check flags a figure on the change explainer no source states', t => {
  const dir = copy(t);
  const page = path.join(dir, 'verification', 'change-explainer.html');
  fs.writeFileSync(page, fs.readFileSync(page, 'utf8').replace('<span>5 fixed</span>', '<span>6 fixed</span>'));
  const result = check(dir);
  assert.equal(result.code, 1, result.stdout);
  assert.deepEqual(result.report.findings.filter(each => each.code === 'untraced-number').map(each => each.figure), ['6']);
});

// ---------------------------------------------------------------------------
// The explainer shows its question: the style guide and the writer say the same.

const GUIDE_FILE = path.join(ROOT, 'plugins/maister/skills/orchestrator-framework/references/html-report-style.md');
const WRITER_FILE = path.join(ROOT, 'plugins/maister/agents/explainer-writer.md');
const readLines = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

/** The text of a heading's section: from its line to the next heading of its level or higher. */
function headed(text, heading) {
  const level = heading.match(/^#+/)[0].length;
  const start = text.indexOf(`\n${heading}\n`);
  assert.ok(start >= 0, `"${heading}" exists`);
  const rest = text.slice(start + 1);
  const next = rest.slice(heading.length).search(new RegExp(`^#{1,${level}} `, 'm'));
  return next < 0 ? rest : rest.slice(0, heading.length + next);
}

test('both files give the header\'s order: question line, headline, biggest number, tiles, evidence link', () => {
  const markers = ['<p class="question">', '<h1>', 'biggest stated number', 'tiles', '`a.evidence`'];
  for (const [file, heading] of [[GUIDE_FILE, '## Explainer page'], [WRITER_FILE, '### Answer header']]) {
    const text = headed(readLines(file), heading);
    let at = -1;
    for (const marker of markers) {
      const next = text.indexOf(marker, at + 1);
      assert.ok(next > at, `${path.basename(file)}: ${marker} is present and follows the marker before it`);
      at = next;
    }
  }
});

test('both files say the headline names no file, function or path', () => {
  assert.match(headed(readLines(GUIDE_FILE), '## Explainer page'), /no file, function or path name/);
  assert.match(headed(readLines(WRITER_FILE), '### Answer header'), /no file, function or path name/);
});

test('both files say what a figure\'s label holds, with the "Tests that pass, of 214" example', () => {
  for (const [file, heading] of [[GUIDE_FILE, '## Explainer page'], [WRITER_FILE, '### Answer header']]) {
    const text = headed(readLines(file), heading);
    assert.ok(text.includes('"Tests that pass, of 214", not "Passing"'), `${path.basename(file)} gives the example`);
    assert.match(text, /its label says what is counted, of what, and for whom or when/, `${path.basename(file)} says what a label holds`);
  }
});
