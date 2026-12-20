import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, freeze, readState, scratch, verb, write } from '../helpers.mjs';

// `node_summaries.<node>.outcome_title`: the run's outcome named for a person,
// one line of 1 to 80 characters. Unlike a headline it is never fitted: a value
// out of shape is refused and nothing is written.

const INTERFACE = JSON.parse(fs.readFileSync(path.join(ENGINE_DIR, '../../interface.json'), 'utf8'));

function frozenRun(t) {
  const run = scratch(t);
  freeze(run);
  return run;
}

test('a one-line outcome title of up to 80 characters is written and read back', t => {
  const run = frozenRun(t);
  write(run, { node_summaries: { analysis: { summary: 'Read the request.', outcome_title: 'Booking reference blank after session timeout' } } });
  assert.equal(readState(run).node_summaries.analysis.outcome_title, 'Booking reference blank after session timeout');
  const longest = 'x'.repeat(80);
  write(run, { node_summaries: { analysis: { outcome_title: longest } } });
  assert.equal(readState(run).node_summaries.analysis.outcome_title, longest);
});

test('an outcome title that spans lines, is empty or runs past 80 characters is refused, nothing written', t => {
  const run = frozenRun(t);
  for (const value of ['Booking reference\nblank after timeout', '', '   ', 'x'.repeat(81), 42]) {
    const before = fs.readFileSync(run.state, 'utf8');
    const result = verb(['write-state', `--state=${run.state}`], { node_summaries: { analysis: { outcome_title: value } } });
    assert.equal(result.code, 1, `${JSON.stringify(value)}: ${result.stdout}`);
    assert.match(result.stderr, /^state-summary-item-invalid: node_summaries\.analysis\.outcome_title is .*at most 80 characters/);
    assert.equal(fs.readFileSync(run.state, 'utf8'), before, 'nothing was written');
  }
});

test('the interface file declares the outcome title and its limit', () => {
  assert.deepEqual(INTERFACE.state.summary_outcome, { keys: { outcome_title: { type: 'string', required: false } }, max: 80 });
});
