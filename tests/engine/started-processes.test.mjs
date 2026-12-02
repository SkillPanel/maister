import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ROOT } from '../helpers.mjs';

// A process an agent starts — a dev server, a probe server, a watcher — is
// stopped by the agent that started it, before it returns. The rule is written
// once, in the framework's started-processes reference, and every agent that
// may start one names that file: a pointer lost here is an agent that leaves a
// server running after the run.

const PLUGIN = path.join(ROOT, 'plugins/maister');
const REFERENCE = 'skills/orchestrator-framework/references/started-processes.md';
const POINTER = `\`<plugin root>/${REFERENCE}\``;
const read = rel => fs.readFileSync(path.join(PLUGIN, rel), 'utf8');

/** Runs of whitespace as one space, so a pointer wrapped over two lines still reads. */
const flat = text => text.replace(/\s+/g, ' ');

// Every agent that may start a process, the two runners that carry what their
// agents name, and the mockup viewer's page.
const POINTING = [
  'agents/code-risk-review.md',
  'agents/simplicity-review.md',
  'agents/spec-conformance-review.md',
  'agents/test-suite-runner.md',
  'agents/task-group-implementer.md',
  'agents/e2e-test-verifier.md',
  'agents/user-docs-generator.md',
  'agents/bottleneck-analyzer.md',
  'agents/verification-runner.md',
  'agents/implementation-runner.md',
  'skills/mockup-studio/references/visual-companion.md',
];

test('the started-processes reference holds the rule: start, stop, never another\'s, what the result says', () => {
  const text = read(REFERENCE);
  const headings = text.split(/\r?\n/).filter(line => line.startsWith('## ')).map(line => line.slice(3));
  assert.deepEqual(headings, [
    'Start it so it can be stopped',
    'Stop it before you return',
    'Never one you did not start',
    'What the result says',
    'The browser and the mockup viewer',
  ]);
  const said = flat(text);
  assert.match(said, /Record it before its first use/);
  assert.match(said, /scratch-dir --for=processes/);
  assert.match(said, /stopped before your final message, whatever the outcome/);
  assert.match(said, /Never by name or by port/);
  assert.match(said, /Never stop, restart or reconfigure it/);
  assert.match(said, /An agent that dispatches other agents stops none of their processes/);
  assert.match(said, /Name each process you started and could not stop/);
});

test('every agent that may start a process names the reference under the plugin root', () => {
  for (const file of POINTING) {
    assert.ok(flat(read(file)).includes(POINTER), `${file} names ${POINTER}`);
  }
});

test('an agent with a result says where a process it could not stop is named', () => {
  for (const file of ['agents/code-risk-review.md', 'agents/simplicity-review.md', 'agents/spec-conformance-review.md']) {
    assert.match(flat(read(file)), /Your final message: [^.]*and any process you started and could not stop\./, file);
  }
  for (const file of ['agents/e2e-test-verifier.md', 'agents/user-docs-generator.md']) {
    const said = flat(read(file));
    assert.match(said, /The application at `base_url` is not yours: never stop or restart it/, file);
    assert.match(said, /name it in `warnings` when you could not/, file);
  }
  assert.match(flat(read('agents/test-suite-runner.md')), /name in your results file and your reply anything you could not stop/);
  assert.match(flat(read('agents/task-group-implementer.md')), /name it under Issues Encountered when you could not/);
});

test('a runner stops none of its agents\' processes and carries the ones they name', () => {
  const verification = flat(read('agents/verification-runner.md'));
  assert.match(verification, /You start no process, and stop none of your agents'/);
  assert.match(verification, /named as started and not stopped is one line under Open Questions \/ Risks/);
  const implementation = flat(read('agents/implementation-runner.md'));
  assert.match(implementation, /You start no process, and stop none of your agents'/);
  assert.match(implementation, /goes under the closing entry's Known open problems/);
});

test('a browser step closes the browser it opened, and never the person\'s own', () => {
  const said = flat(read('skills/orchestrator-framework/references/browser-tools.md'));
  assert.match(said, /\*\*A step closes the browser it opened\.\*\*/);
  assert.match(said, /closed with `close` before the step returns, when the step fails too/);
  assert.match(said, /the step closes only the tab it opened, never the browser/);
  assert.doesNotMatch(said, /for the rest of the session/, 'no browser is left for the session');
  assert.match(flat(read('skills/mockup-studio/SKILL.md')), /\*\*Stop the viewer\*\* if step 5 started one, close the browser step 5 opened through the shell/);
  for (const file of ['agents/e2e-test-verifier.md', 'agents/user-docs-generator.md']) {
    assert.match(flat(read(file)), /The browser you opened is closed as the browser tools reference says\./, file);
  }
});
