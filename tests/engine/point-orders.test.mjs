import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, freeze, scratch } from '../helpers.mjs';
import { shownRisks } from '../../plugins/maister/skills/workflow-engine/scripts/lib/closing-lines.mjs';
import { gateBrief } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-brief.mjs';
import { pointsOfRun } from '../../plugins/maister/skills/workflow-engine/scripts/lib/point-readings.mjs';
import { gateRevise } from '../../plugins/maister/skills/workflow-engine/scripts/lib/revise.mjs';
import { parse } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state-read.mjs';
import { writeState } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state.mjs';

// Every order in which two and three steps can speak of one point, over two
// attempts. One rule gives every row: the point stands as the last word on it
// left it, and an acceptance counts only when it was given after the last raise.
//
//   r raises it, in words of its own each time    a accepts it by a new answer
//   s settles it with a proof                     o sends the old acceptance again
//   - says nothing of it
//
// A row reads `draft review … | draft review …`, the bar being the send-back, or
// the moment the steps are written again without one.

const RISK = 'Deleting a customer drops their invoices';
const STEPS = ['draft', 'review', 'publish'];
const RealDate = Date;

/** A clock that is one minute on at every write: rows are told apart by order, never by how fast they ran. */
function ticking(t) {
  let now = RealDate.parse('2026-01-05T09:00:00Z');
  globalThis.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
  t.after(() => { globalThis.Date = RealDate; });
  return () => { now += 60_000; return new RealDate(now).toISOString().replace('.000Z', 'Z'); };
}

const ok = result => { assert.ok(result.ok, JSON.stringify(result.errors ?? result)); return result; };

/** A run that plays rows; `marked` says whether its point carries a harm. */
function player(t, tick, { marked }) {
  const run = scratch(t);
  freeze(run, { definition: path.join(FIXTURES, 'definitions/revise.yml') });
  const patch = value => { tick(); return ok(writeState({ state: run.state, patch: value })); };
  const doc = () => parse(fs.readFileSync(run.state, 'utf8'));
  let raises = 0;
  let accepts = 0;

  const says = (word, step) => {
    if (word === '-') return {};
    if (word === 'r') return { risks: [{ risk: RISK, tag: 'open', change: `way ${++raises}`, ...(marked ? { harm: 'data' } : {}) }] };
    if (word === 's') return { risks: [{ risk: RISK, tag: 'resolved', ...(marked ? { proof: 'the test passes' } : {}) }] };
    if (word === 'a') accepts += 1;
    const id = `${step}-findings-${accepts}`;
    const answer = { decision: 'Leave it', by: 'operator', question_id: id, question: `${RISK} — how should it be settled?`, answer: 'Accept the risk and list it', chosen: ['accept-risk'] };
    return { risks: [{ risk: RISK, tag: 'tradeoff', accepted: id }], decisions: [answer] };
  };
  const summary = (word, step) => ({ [step]: { summary: 'Done.', headline: 'Done.', ...says(word, step) } });
  /** The run as `step` leaves it after saying `word`; `again` writes a finished step once more. */
  const speak = (word, step, again) => {
    if (again) { if (word !== '-') patch({ node_summaries: summary(word, step) }); return; }
    if (step === 'review') patch({ nodes: { figures: { status: 'skipped' }, ...(doc().workflow.nodes['side-note'].status === 'completed' ? {} : { 'side-note': { status: 'completed' } }) } });
    if (step === 'publish') patch({ nodes: { 'review-approval': { status: 'completed' } }, node_summaries: { 'review-approval': { decisions: [{ option: 'publish-draft' }] } } });
    patch({ nodes: { [step]: { status: 'completed', ...(step === 'draft' ? { values: { needs_figures: false } } : {}) } }, node_summaries: summary(word, step) });
  };
  return {
    doc,
    speak,
    /** The run as it stands, and back to it: rows share how they begin. */
    mark: () => [fs.readFileSync(run.state, 'utf8'), raises, accepts],
    back([state, raised, accepted]) { fs.writeFileSync(run.state, state); [raises, accepts] = [raised, accepted]; },
    sendBack(steps) {
      tick();
      const [node, option] = steps === 2 ? ['review-approval', 'send-back'] : ['final-approval', 'redo-draft'];
      ok(gateRevise({ state: run.state, node, option, input: { note: 'Again' } }));
    },
    /** Where each reader puts the point: open, settled or accepted, and nothing where it shows none. */
    seen(steps) {
      const now = doc();
      const kind = read => (read === undefined ? 'nothing' : ['open', 'later', 'stop'].includes(read.tag) ? 'open' : read.accepted === undefined ? 'settled' : 'accepted');
      const points = pointsOfRun(now);
      assert.ok(points.length < 2, 'one point');
      const show = shownRisks(now);
      const page = new Set(STEPS.flatMap(id => show(id, now.node_summaries?.[id]?.risks ?? [])).map(kind));
      const { risks } = gateBrief({ state: run.state, node: steps === 2 ? 'review-approval' : 'final-approval', form: 'checkpoint' }).checkpoint;
      return { run: kind(points[0]?.read), page, open: (risks.open ?? []).length > 0, note: JSON.stringify(now.node_summaries) };
    },
  };
}

/** What the rule says of `words`, in the order they were said. */
function expected(words) {
  let state = 'nothing';
  let raisedSince = false;
  for (const word of words) {
    if (word === 'r') [state, raisedSince] = ['open', true];
    else if (word === 's') state = 'settled';
    else if (word === 'a') [state, raisedSince] = ['accepted', false];
    // An answer from before the last raise accepts nothing: the step that leans on it leaves the point open.
    else if (word === 'o') state = raisedSince ? 'open' : 'accepted';
  }
  return state;
}

// What each step may say, first attempt and second.
const TWO = [['-', 'r', 's'], ['-', 'r', 's', 'a'], ['-', 'r', 's'], ['-', 'r', 's', 'a', 'o']];
const THREE = [['-', 'r'], ['-', 's'], ['-', 'r', 's'], ['-', 'r', 's'], ['-', 'r', 's'], ['-', 'r', 's']];

for (const [steps, table] of [[2, TWO], [3, THREE]]) {
  for (const marked of [true, false]) {
    for (const sent of [true, false]) {
      // Three steps take one variant of each: what a mark changes shows in two.
      if (steps === 3 && marked !== sent) continue;
      test(`${steps} steps, ${marked ? 'a harmful point' : 'an unmarked point'}, ${sent ? 'sent back' : 'written again'}: the last word stands`, t => {
        const play = player(t, ticking(t), { marked });
        const wrong = [];
        let rows = 0;
        const check = row => {
          rows += 1;
          const want = expected(row);
          const { run, page, open } = play.seen(steps);
          // A step keeps its own older word on the page; the last one is always there, and no acceptance that is over.
          // The last checkpoint of three lists again no point the one before it showed, so there only what `publish` raised has to be.
          const listed = steps === 2 || row.at(-1) === 'r' || !(want === 'open') ? open === (want === 'open') : true;
          if (run === want && listed && (want === 'nothing' ? page.size === 0 : page.has(want)) && page.has('accepted') === (want === 'accepted')) return;
          wrong.push(`${row.slice(0, steps).join(' ')} | ${row.slice(steps).join(' ')}: ${want}, and it reads ${run}, on the page ${[...page].join(' and ') || 'nothing'}, ${open ? '' : 'not '}open at the checkpoint`);
        };
        const from = row => {
          if (row.length === table.length) { check(row); return; }
          if (row.length === steps && sent) play.sendBack(steps);
          const here = play.mark();
          for (const word of table[row.length]) {
            // Only what this step accepted before can be sent again.
            if (word === 'o' && row[row.length - steps] !== 'a') continue;
            play.back(here);
            play.speak(word, STEPS[row.length % steps], !sent && row.length >= steps);
            from([...row, word]);
          }
        };
        from([]);
        assert.deepEqual(wrong, []);
        assert.equal(rows, steps === 2 ? 153 : 324);
      });
    }
  }
}
