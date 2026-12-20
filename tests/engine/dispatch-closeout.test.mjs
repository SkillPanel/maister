import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { FIXTURES, freeze, readState, scratch, verb, write } from '../helpers.mjs';

// A close-out marked `on: always` behind a node dispatched into a member
// repository runs after that dispatch failed: the walk names it next, its
// brief starts it, and once it ends the run can be closed.

const DEFINITION = path.join(FIXTURES, 'definitions/dispatch-closeout.yml');
const COCKPIT = { kind: 'cockpit', cwd: '/work' };

test('a failed dispatched node: the on: always close-out is next, runs, and the run closes', t => {
  const run = scratch(t, { type: 'dispatch-closeout', name: '2026-01-05-dispatch-closeout' });
  freeze(run, { definition: DEFINITION, orchestrator: { driver: COCKPIT, options: { inputs: {}, html_output: false } } });
  write(run, { nodes: { intake: { status: 'completed' } }, node_summaries: { intake: { summary: 'Read the task.' } } });
  write(run, { nodes: { remote: { status: 'waiting' } } });

  const failed = verb(['write-state', `--state=${run.state}`, '--next'], { nodes: { remote: { status: 'failed' } }, node_summaries: { remote: { summary: 'The dispatch failed.' } } });
  assert.equal(failed.code, 0, failed.stderr);
  assert.match(failed.stdout, /^next: closeout \(.*\) — its brief follows$/m);
  assert.equal(readState(run).workflow.nodes.closeout.status, 'running', 'the brief recorded the close-out\'s start');

  write(run, { nodes: { closeout: { status: 'completed' } }, node_summaries: { closeout: { summary: 'Said what the dispatch left.' } } });
  write(run, { task: { status: 'failed' } });
  const closed = verb(['run-complete', `--state=${run.state}`]);
  assert.doesNotMatch(closed.stderr, /run-complete-unfinished|owed/, closed.stderr);
  assert.equal(closed.stdout, 'RUN-FAILED: node remote failed\n', 'the run ends on its dispatch\'s failure, with no step owed');
});
