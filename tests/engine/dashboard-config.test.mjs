import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { ENGINE_DIR, FIXTURES, freezePatch, readDashboard, scratch, verb } from '../helpers.mjs';

// What the dashboard shows of the project's workflows block: a key document
// whose HTML page the config turned off has no page among the run's pages, so
// its documents row is its path with "no page" (the data names it under
// `companions_off` too), and a gate the config continued carries a "Project
// config" chip.

// A Windows checkout may give the files CRLF line ends; the slicing below looks for LF.
const html = fs.readFileSync(path.join(ENGINE_DIR, '../../skills/orchestrator-framework/assets/dashboard.js'), 'utf8').replace(/\r\n/g, '\n');
const css = fs.readFileSync(path.join(ENGINE_DIR, '../../skills/orchestrator-framework/assets/family.css'), 'utf8').replace(/\r\n/g, '\n');
const DEFINITION = path.join(FIXTURES, 'definitions', 'config-workflow.yml');

/** A top-level function of the page's script, by name. */
function lift(name) {
  const start = html.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `the page defines ${name}`);
  return html.slice(start, html.indexOf('\n}\n', start) + 3);
}

/** A top-level `const` of the page's script, by name, up to its closing line. */
function constant(name, end) {
  const start = html.indexOf(`const ${name}`);
  assert.ok(start >= 0, `the page defines ${name}`);
  return html.slice(start, html.indexOf(end, start) + end.length);
}

/** The dashboard's drawing functions, from its script run in a bare context: with no document it starts nothing. */
function viewer() {
  const context = vm.createContext({});
  vm.runInContext(html, context);
  return context;
}

const PHASES = [
  { id: 'specification', name: 'Specification', artifacts: [{ path: 'implementation/spec.md', html: 'implementation/spec.html' }] },
  { id: 'planning', name: 'Implementation planning', artifacts: [{ path: 'implementation/implementation-plan.md', html: null }] },
];

test('documents: a key document whose page the config turned off is its path with "no page"; one with its page links it', () => {
  const pages = [
    { kind: 'dashboard', name: 'Dashboard', href: 'dashboard.html', written: true, changing: false },
    { kind: 'document', name: 'Specification', href: 'implementation/spec.html', phase: 'specification', written: true, changing: false },
  ];
  const rows = viewer().documentRows({ task: { type: 'development' }, phases: PHASES, pages, companions_off: ['implementation/implementation-plan.md'] }).join('\n');
  assert.ok(rows.includes('<a class="db-drow" href="implementation/spec.html" target="_blank" rel="noopener"><span class="db-dn">Specification <span class="fs-nt">↗</span></span><span class="end">Specification</span></a>'));
  assert.ok(rows.includes('<div class="db-drow"><span class="fs-plain">implementation/implementation-plan.md</span><span class="end">no page</span></div>'));
  assert.equal(rows.split('implementation/spec.html').length - 1, 1, 'the specification is listed once');
});

test('source chip: a decision by the project config reads "Project config", and the family\'s styles style it', () => {
  const context = vm.createContext({});
  vm.runInContext(`${lift('esc')}\n${constant('SOURCE_LABEL', ';\n')}\n${constant('HOST_LABEL', ';\n')}\n${lift('onBehalf')}\n${lift('sourceChip')}\nthis.sourceChip = sourceChip;`, context);
  assert.equal(context.sourceChip({ by: 'config', option: 'continue-to-implementation' }), '<span class="src config">Project config</span>');
  assert.match(css, /\.src\.config\s*\{[^}]*var\(--/);
});

function frozen(t, config) {
  const run = scratch(t, { type: 'config-workflow', name: '2026-01-05-config' });
  if (config !== null) {
    fs.mkdirSync(path.join(run.root, '.maister'), { recursive: true });
    fs.writeFileSync(path.join(run.root, '.maister', 'config.yml'), config);
  }
  const { patch } = freezePatch({ definition: DEFINITION, orchestrator: { options: { inputs: { publish: false }, html_output: true } } });
  const result = verb(['write-state', `--state=${run.state}`], patch, { CLAUDE_PROJECT_DIR: run.root });
  assert.equal(result.code, 0, result.stderr);
  return run;
}

test('projection: companions_off names each page the config turned off, and only then', t => {
  const off = readDashboard(frozen(t, 'workflows:\n  config-workflow:\n    html_companions:\n      plan: [notes]\n'));
  // The plan's own page is off; the notes page it now owes is no key document's.
  assert.deepEqual(off.companions_off, ['implementation/implementation-plan.md']);
  assert.equal(Object.keys(off)[0], 'generated');
  assert.equal(Object.hasOwn(readDashboard(frozen(t, 'html_output: true\n')), 'companions_off'), false);
  // An auto_continue alone turns no page off.
  assert.equal(Object.hasOwn(readDashboard(frozen(t, 'workflows:\n  config-workflow:\n    auto_continue: [plan-approval]\n')), 'companions_off'), false);
});
