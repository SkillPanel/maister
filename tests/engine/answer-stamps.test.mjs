import { test } from 'node:test';
import assert from 'node:assert/strict';

import { compareStamps } from '../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs';
import { openRevisionAt } from '../../plugins/maister/skills/workflow-engine/scripts/lib/revise.mjs';

// The one order of answers' times: by the moment each names, never by its text.

test('two times compare by their moment, whatever offset or precision each is written with', () => {
  const [early, late] = ['2026-01-05T09:30:00Z', '2026-01-05T08:45:00-02:00'];
  assert.ok(compareStamps(early, late) < 0);
  assert.ok(compareStamps(late, early) > 0);
  for (const same of ['2026-01-05T09:30:00.000Z', '2026-01-05T11:30:00+02:00', '2026-01-05T11:30+0200', '2026-01-05 09:30:00', '2026-01-05T09:30:00z']) {
    assert.equal(compareStamps(early, same), 0, same);
  }
  assert.ok(compareStamps('2026-01-05', early) < 0, 'a day alone is its start');
});

test('a time that is missing or cannot be read is before every other and equal to another such', () => {
  const unread = [undefined, null, '', 'yesterday', '09:30', '2026-13-45T00:00:00Z', 7];
  for (const one of unread) {
    assert.ok(compareStamps(one, '1970-01-01T00:00:00Z') < 0, String(one));
    assert.ok(compareStamps('1970-01-01T00:00:00Z', one) > 0, String(one));
    for (const other of unread) assert.equal(compareStamps(one, other), 0);
  }
});

test('of two revises held at once, the run works on the one given last by the clock', () => {
  const gate = (needs, reruns) => ({ kind: 'gate', status: 'completed', needs: [needs], reruns: { 'send-back': reruns } });
  const at = (first, second) => openRevisionAt({
    workflow: { nodes: { a: { status: 'completed' }, one: gate('a', 'a'), b: { status: 'completed' }, two: gate('b', 'b') } },
    node_summaries: {
      one: { decisions: [{ option: 'send-back', note: 'x', by: 'operator', at: first, reruns: 'a' }] },
      two: { decisions: [{ option: 'send-back', note: 'y', by: 'operator', at: second, reruns: 'b' }] },
    },
  })?.gate;
  assert.equal(at('2026-01-05T08:45:00-02:00', '2026-01-05T09:30:00Z'), 'one');
  assert.equal(at('2026-01-05T11:00:00+02:00', '2026-01-05T09:30:00Z'), 'two');
});
