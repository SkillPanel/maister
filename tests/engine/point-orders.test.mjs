import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, freeze, readDashboard, scratch } from '../helpers.mjs';
import { gateBrief } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-brief.mjs';
import { gateRevise } from '../../plugins/maister/skills/workflow-engine/scripts/lib/revise.mjs';
import { parse } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state-read.mjs';
import { writeState } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state.mjs';

// What two and three steps can say of one point, over two attempts, and what is
// then listed. A step's word:
//
//   r raises it, in words of its own each time    a accepts it by a new answer
//   s settles it with a proof                     o sends the old acceptance again
//   - says nothing of it                          e sends an empty list
//
// A line of a grid is a first attempt, `draft review`, a column the second, made
// after a send-back or by writing the finished steps again. A cell says how the
// checkpoint lists the point, O open, S settled, A accepted, `.` not at all, then
// `o` where the dashboard shows it open, and `!` where the last word on it was
// that it is open and the checkpoint does not say so. That can happen to a point
// without a mark; one marked with a harm has a record and never leaves unsaid,
// but one a person accepted stays so when it is raised again in the same words
// and with the same harm. A point settled at an earlier checkpoint is not listed
// again.
//
// A question here holds the words of the point alone, never the way to mend it,
// which is another one each time it is raised: that is nothing to read.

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
    if (word === 'e') return { risks: [] };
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
    /** How the checkpoint lists the point, and whether the dashboard shows it open. */
    seen(steps) {
      const { risks } = gateBrief({ state: run.state, node: steps === 2 ? 'review-approval' : 'final-approval', form: 'checkpoint' }).checkpoint;
      const listed = ['open', 'tradeoff', 'resolved'].filter(tag => (risks[tag] ?? []).length > 0);
      const page = readDashboard(run).phases.flatMap(phase => phase.risks ?? []).some(risk => risk.tag === 'open');
      return `${{ open: 'O', tradeoff: 'A', resolved: 'S' }[listed[0]] ?? '.'}${page ? 'o' : ' '}`;
    },
  };
}

/** Whether the last word of `words` on the point is that it is open. */
function endsOpen(words) {
  let state = 'nothing';
  let raisedSince = false;
  for (const word of words) {
    if (word === 'r') [state, raisedSince] = ['open', true];
    else if (word === 's') state = 'settled';
    else if (word === 'a') [state, raisedSince] = ['accepted', false];
    else if (word === 'o') state = raisedSince ? 'open' : 'accepted';
  }
  return state === 'open';
}

// What each step may say, first attempt and second.
const TWO = [['-', 'r', 's'], ['-', 'r', 's', 'a'], ['-', 'r', 's'], ['-', 'r', 's', 'a', 'o', 'e']];
const THREE = [['-', 'r'], ['-', 's'], ['-', 'r', 's'], ['-', 'r', 's'], ['-', 'r', 's'], ['-', 'r', 's']];

const GRIDS = {
  '2 steps, a harmful point, sent back': `
   | --  -r  -s  -a  -o  -e  r-  rr  rs  ra  ro  re  s-  sr  ss  sa  so  se
-- | .   Oo  S   A       .   Oo  Oo  S   A       Oo  S   Oo  S   A       S
-r | Oo  Oo  S   A       Oo  Oo  Oo  S   A       Oo  S   Oo  S   S       S
-s | S   Oo  S   A       .   Oo  Oo  S   A       Oo  S   Oo  S   A       S
-a | Oo  Oo  S   A   Oo  .   Oo  Oo  S   A   Oo  Oo  Oo  Oo  S   A   Oo  S
r- | Oo  Oo  S   A       Oo  Oo  Oo  S   A       Oo  S   Oo  S   S       S
rr | Oo  Oo  S   A       Oo  Oo  Oo  S   A       Oo  S   Oo  S   S       S
rs | S   Oo  S   S       S   Oo  Oo  S   A       Oo  S   Oo  S   S       S
ra | Oo  Oo  S   A   Oo  Oo  Oo  Oo  S   A   Oo  Oo  S   Oo  S   S   S   S
s- | S   Oo  S   A       S   Oo  Oo  S   A       Oo  S   Oo  S   A       S
sr | Oo  Oo  S   A       Oo  Oo  Oo  S   A       Oo  S   Oo  S   S       S
ss | S   Oo  S   A       S   Oo  Oo  S   A       Oo  S   Oo  S   A       S
sa | Oo  Oo  S   A   Oo  S   Oo  Oo  S   A   Oo  Oo  Oo  Oo  S   A   Oo  S
`,
  '2 steps, a harmful point, written again': `
   | --  -r  -s  -a  -o  -e  r-  rr  rs  ra  ro  re  s-  sr  ss  sa  so  se
-- | .   Oo  S   A       .   Oo  Oo  S   A       Oo  S   Oo  S   A       S
-r | Oo  Oo  S   A       Oo  Oo  Oo  S   A       Oo  S   Oo  S   S       S
-s | S   Oo  S   A       .   Oo  Oo  Oo  A       Oo  S   Oo  S   A       S
-a | A   Oo  S   A   A   A   Oo  Oo  S   A   Oo  Oo  A   Oo  S   A   A   A
r- | Oo  Oo  S   A       Oo  Oo  Oo  S   A       Oo  S   Oo  S   S       S
rr | Oo  Oo  S   A       Oo  Oo  Oo  S   A       Oo  S   Oo  S   S       S
rs | S   Oo  S   S       S   Oo  Oo  Oo  A       Oo  S   Oo  S   S       S
ra | A   A ! S   A   A   A   A ! A ! S   A   A ! A ! S   Oo  S   S   S   S
s- | S   Oo  S   A       S   Oo  Oo  S   A       Oo  S   Oo  S   A       S
sr | Oo  Oo  S   A       Oo  Oo  Oo  S   A       Oo  Oo  Oo  S   A       Oo
ss | S   Oo  S   A       S   Oo  Oo  Oo  A       Oo  S   Oo  S   A       S
sa | A   Oo  S   A   A   A   Oo  Oo  S   A   Oo  Oo  A   Oo  S   A   A   A
`,
  '2 steps, an unmarked point, sent back': `
   | --  -r  -s  -a  -o  -e  r-  rr  rs  ra  ro  re  s-  sr  ss  sa  so  se
-- | .   Oo  S   A       .   Oo  Oo  So  A       Oo  S   Oo  S   A       S
-r | Oo  Oo  S   A       . ! Oo  Oo  So  A       Oo  Oo  Oo  S   A       S
-s | S   Oo  S   A       .   So! Oo  So  A       Oo  S   Oo  S   A       S
-a | Oo  Oo  S   A   Oo  .   Oo  Oo  So  A   Oo  Oo  Oo  Oo  S   A   Oo  S
r- | Oo  Oo  So  A       Oo  Oo  Oo  So  A       Oo  S   Oo  S   A       S
rr | Oo  Oo  So  A       Oo  Oo  Oo  So  A       Oo  Oo  Oo  S   A       S
rs | So  Oo  So  A       Oo  So! Oo  So  A       Oo  S   Oo  S   A       S
ra | Oo  Oo  So  A   Oo  Oo  Oo  Oo  So  A   Oo  Oo  Oo  Oo  S   A   Oo  S
s- | S   Oo  S   A       S   Oo  Oo  So  A       Oo  S   Oo  S   A       S
sr | Oo  Oo  S   A       S ! Oo  Oo  So  A       Oo  Oo  Oo  S   A       S
ss | S   Oo  S   A       S   So! Oo  So  A       Oo  S   Oo  S   A       S
sa | Oo  Oo  S   A   Oo  S   Oo  Oo  So  A   Oo  Oo  Oo  Oo  S   A   Oo  S
`,
  '2 steps, an unmarked point, written again': `
   | --  -r  -s  -a  -o  -e  r-  rr  rs  ra  ro  re  s-  sr  ss  sa  so  se
-- | .   Oo  S   A       .   Oo  Oo  So  A       Oo  S   Oo  S   A       S
-r | Oo  Oo  S   A       . ! Oo  Oo  So  A       Oo  Oo  Oo  S   A       S
-s | S   Oo  S   A       .   So! Oo  So  A       Oo  S   Oo  S   A       S
-a | A   Oo  S   A   A   A   Oo  Oo  So  A   A ! Oo  A   Oo  S   A   A   A
r- | Oo  Oo  So  A       Oo  Oo  Oo  So  A       Oo  S   Oo  S   A       S
rr | Oo  Oo  So  A       Oo  Oo  Oo  So  A       Oo  Oo  Oo  S   A       S
rs | So  Oo  So  A       Oo  So! Oo  So  A       Oo  S   Oo  S   A       S
ra | A   Oo  So  A   A   A   Oo  Oo  So  A   A ! Oo  A   Oo  S   A   A   A
s- | S   Oo  S   A       S   Oo  Oo  So  A       Oo  S   Oo  S   A       S
sr | Oo  Oo  S   A       S ! Oo  Oo  So  A       Oo  Oo  Oo  S   A       S
ss | S   Oo  S   A       S   So! Oo  So  A       Oo  S   Oo  S   A       S
sa | A   Oo  S   A   A   A   Oo  Oo  So  A   A ! Oo  A   Oo  S   A   A   A
`,
  '3 steps, a harmful point, sent back': `
    | --- --r --s -r- -rr -rs -s- -sr -ss r-- r-r r-s rr- rrr rrs rs- rsr rss s-- s-r s-s sr- srr srs ss- ssr sss
--- | .   Oo  S   Oo  Oo  S   .   Oo  S   Oo  Oo  S   Oo  Oo  S   .   Oo  .   S   Oo  S   Oo  Oo  S   S   Oo  S
--r | Oo  Oo  S   Oo  Oo  S   .   Oo  .   Oo  Oo  S   Oo  Oo  S   .   Oo  .   S   Oo  S   Oo  Oo  S   S   Oo  S
--s | S   Oo  S   Oo  Oo  S   S   Oo  S   Oo  Oo  S   Oo  Oo  S   .   Oo  .   S   Oo  S   Oo  Oo  S   S   Oo  S
-s- | .   Oo  S   Oo  Oo  S   .   Oo  S   Oo  Oo  S   Oo  Oo  S   .   Oo  .   S   Oo  S   Oo  Oo  S   S   Oo  S
-sr | Oo  Oo  S   Oo  Oo  S   .   Oo  .   Oo  Oo  S   Oo  Oo  S   .   Oo  .   S   Oo  S   Oo  Oo  S   S   Oo  S
-ss | S   Oo  S   Oo  Oo  S   S   Oo  S   Oo  Oo  S   Oo  Oo  S   .   Oo  .   S   Oo  S   Oo  Oo  S   S   Oo  S
r-- | Oo  Oo  S   Oo  Oo  S   .   Oo  .   Oo  Oo  S   Oo  Oo  S   .   Oo  .   S   Oo  S   Oo  Oo  S   S   Oo  S
r-r | Oo  Oo  S   Oo  Oo  S   .   Oo  .   Oo  Oo  S   Oo  Oo  S   .   Oo  .   S   Oo  S   Oo  Oo  S   S   Oo  S
r-s | S   Oo  S   Oo  Oo  S   S   Oo  S   Oo  Oo  S   Oo  Oo  S   .   Oo  .   S   Oo  S   Oo  Oo  S   S   Oo  S
rs- | .   Oo  .   Oo  Oo  S   .   Oo  .   Oo  Oo  S   Oo  Oo  S   .   Oo  .   .   Oo  .   Oo  Oo  S   .   Oo  .
rsr | Oo  Oo  S   Oo  Oo  S   .   Oo  .   Oo  Oo  S   Oo  Oo  S   .   Oo  .   S   Oo  S   Oo  Oo  S   S   Oo  S
rss | .   Oo  .   Oo  Oo  S   .   Oo  .   Oo  Oo  S   Oo  Oo  S   .   Oo  .   .   Oo  .   Oo  Oo  S   .   Oo  .
`,
  '3 steps, an unmarked point, written again': `
    | --- --r --s -r- -rr -rs -s- -sr -ss r-- r-r r-s rr- rrr rrs rs- rsr rss s-- s-r s-s sr- srr srs ss- ssr sss
--- | .   Oo  S   .o! Oo  So  .   Oo  S   Oo  Oo  So  Oo  Oo  So  Oo  Oo  So  S   Oo  S   So! Oo  So  S   Oo  S
--r | Oo  Oo  S   Oo  Oo  So  Oo  Oo  S   Oo  Oo  So  Oo  Oo  So  Oo  Oo  So  Oo  Oo  S   Oo  Oo  So  Oo  Oo  S
--s | S   Oo  S   So! Oo  So  S   Oo  S   So! Oo  So  So! Oo  So  So  Oo  So  S   Oo  S   So! Oo  So  S   Oo  S
-s- | .   Oo  S   .o! Oo  So  .   Oo  S   Oo  Oo  So  Oo  Oo  So  Oo  Oo  So  S   Oo  S   So! Oo  So  S   Oo  S
-sr | Oo  Oo  S   Oo  Oo  So  Oo  Oo  S   Oo  Oo  So  Oo  Oo  So  Oo  Oo  So  Oo  Oo  S   Oo  Oo  So  Oo  Oo  S
-ss | S   Oo  S   So! Oo  So  S   Oo  S   So! Oo  So  So! Oo  So  So  Oo  So  S   Oo  S   So! Oo  So  S   Oo  S
r-- | Oo  Oo  So  Oo  Oo  So  Oo  Oo  So  Oo  Oo  So  Oo  Oo  So  Oo  Oo  So  S   Oo  S   So! Oo  So  S   Oo  S
r-r | Oo  Oo  So  Oo  Oo  So  Oo  Oo  So  Oo  Oo  So  Oo  Oo  So  Oo  Oo  So  Oo  Oo  S   Oo  Oo  So  Oo  Oo  S
r-s | So  Oo  So  So! Oo  So  So  Oo  So  So! Oo  So  So! Oo  So  So  Oo  So  S   Oo  S   So! Oo  So  S   Oo  S
rs- | Oo  Oo  So  Oo  Oo  So  Oo  Oo  So  Oo  Oo  So  Oo  Oo  So  Oo  Oo  So  S   Oo  S   So! Oo  So  S   Oo  S
rsr | Oo  Oo  So  Oo  Oo  So  Oo  Oo  So  Oo  Oo  So  Oo  Oo  So  Oo  Oo  So  Oo  Oo  S   Oo  Oo  So  Oo  Oo  S
rss | So  Oo  So  So! Oo  So  So  Oo  So  So! Oo  So  So! Oo  So  So  Oo  So  S   Oo  S   So! Oo  So  S   Oo  S
`,
};

for (const [name, want] of Object.entries(GRIDS)) {
  test(name, t => {
    const steps = name.startsWith('2') ? 2 : 3;
    const table = steps === 2 ? TWO : THREE;
    const sent = name.endsWith('sent back');
    const play = player(t, ticking(t), { marked: name.includes('harmful') });
    const cells = new Map();
    const from = row => {
      if (row.length === table.length) {
        const seen = play.seen(steps);
        cells.set(row.join(''), `${seen}${endsOpen(row) && seen[0] !== 'O' ? '!' : ' '}`);
        return;
      }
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
    const rowsOf = part => part.reduce((rows, words) => rows.flatMap(row => words.map(word => row + word)), ['']);
    const columns = rowsOf(table.slice(steps));
    const grid = [`${' '.repeat(steps)} | ${columns.map(each => each.padEnd(3)).join(' ')}`,
      ...rowsOf(table.slice(0, steps)).map(first => `${first} | ${columns.map(each => cells.get(first + each) ?? '   ').join(' ')}`)].map(line => line.trimEnd());
    assert.deepEqual(grid, want.replace(/\r/g, '').split('\n').slice(1, -1));
  });
}
