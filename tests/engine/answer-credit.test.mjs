import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, OPERATOR, freeze, readState, scratch, verb, write } from '../helpers.mjs';

// Who gave an answer that comes with a name and no `via`: the person at the
// terminal where no driver answers, the giver of the note it was taken from,
// and nobody's to guess in a driven run or on a record already written.

const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const GATE = 'review-approval';
const QUESTION = 'Can a book that is lent out join the reading queue?';
const NAME = 'choice-can-a-book-that-is-lent-a9f51352';
const CHOICE = `Your choice: ${QUESTION} → Yes — it waits | No`;
const ACCEPTED = 'draft-findings-old-queue';
const RISK = { risk: 'An old queue stays', tag: 'open', harm: 'data', change: 'clear it on load' };
const PERSON = { kind: 'person', id: OPERATOR };
const HUB = { kind: 'coordinator', id: 'hub' };
const AT = '2026-01-05T09:05:00Z';

function ok(result) {
  assert.equal(result.code, 0, result.stderr);
  return result.stdout + result.stderr;
}
const decisions = (run, node = 'draft') => readState(run).node_summaries[node].decisions ?? [];
const creditOf = item => [item.answered_by, item.via, item.actor, item.on_behalf_of];
const close = (run, summary) => ok(write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Drafted.', ...summary } } }));

/** The draft closed with `RISK` and an open choice, reviewed, and sent back with `note` as `who` gave it. */
function sentBack(t, { note, who = {}, driver = null }) {
  const run = scratch(t);
  freeze(run, { definition: REVISE, orchestrator: driver === null ? {} : { driver: { kind: driver, cwd: '/work' } } });
  close(run, { risks: [CHOICE, RISK] });
  ok(write(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } }));
  ok(write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.' } } }));
  ok(verb(['gate-revise', `--state=${run.state}`, `--node=${GATE}`, '--option=send-back'], { note, ...who }));
  run.revise = decisions(run, GATE).find(item => item.option === 'send-back');
  run.from = { by: 'operator', attempt: 2, answered_by: run.revise.answered_by, at: run.revise.at };
  return run;
}
/** The answer that accepts `RISK`, as a session writes it from the note, and the risk it leaves. */
const accepting = run => ({ decision: 'Leave the old queue', question_id: ACCEPTED, question: `${RISK.risk} — how should it be settled?`, answer: 'Accept the risk', ...run.from });
const riskOf = run => { const { tag, accepted } = readState(run).node_summaries.draft.risks.find(risk => risk.risk === RISK.risk); return [tag, accepted]; };
const LEFT = { risks: [CHOICE, { risk: RISK.risk, tag: 'tradeoff', accepted: ACCEPTED }] };

test('an answer taken from a checkpoint\'s note in the terminal is the person\'s, as the change was', t => {
  const words = 'Rework it around one queue, with lent books last.';
  const run = sentBack(t, { note: words });
  close(run, { decisions: [{ decision: 'One queue.', question_id: NAME, question: QUESTION, answer: words, ...run.from }] });
  const answer = decisions(run).find(item => item.question_id === NAME);
  assert.deepEqual(creditOf(answer), [OPERATOR, 'terminal', PERSON, undefined]);
  assert.equal(answer.at, run.revise.at);
});

test('a risk accepted in a checkpoint\'s note counts in the terminal, and not when a coordinator gave the note', t => {
  const mine = sentBack(t, { note: 'Accept the risk' });
  close(mine, { ...LEFT, decisions: [accepting(mine)] });
  assert.deepEqual(riskOf(mine), ['tradeoff', ACCEPTED]);

  const theirs = sentBack(t, { note: 'Accept the risk', driver: 'cockpit', who: { answered_by: 'hub', at: AT, via: 'cockpit', actor: HUB } });
  // Not even where the session writes that a person gave it.
  close(theirs, { ...LEFT, decisions: [{ ...accepting(theirs), via: 'terminal', actor: { kind: 'person', id: 'hub' } }] });
  assert.equal(decisions(theirs).some(item => item.actor?.kind === 'person'), false, JSON.stringify(decisions(theirs)));
  assert.deepEqual(riskOf(theirs), ['open', undefined]);
});

test('an agent\'s note stays the agent\'s, and a person\'s passed on in a driver stays a person\'s', t => {
  for (const [actor, tag] of [[{ kind: 'agent', id: 'helper' }, 'open'], [{ kind: 'person', id: 'dana' }, 'tradeoff']]) {
    const run = sentBack(t, { note: 'Accept the risk', driver: 'cockpit', who: { answered_by: actor.id, at: AT, via: 'cockpit', actor } });
    close(run, { ...LEFT, decisions: [accepting(run)] });
    assert.deepEqual(creditOf(decisions(run).find(item => item.question_id === ACCEPTED)), [actor.id, 'cockpit', actor, undefined]);
    assert.equal(riskOf(run)[0], tag);
  }
});

const ANSWER = { decision: 'Lead with it', by: 'operator', question_id: 'opening', question: 'What opens it?', answer: 'The figures', answered_by: 'dana' };

test('a named answer with no `via` is the terminal\'s where no driver answers, on a step, a checkpoint and a change', t => {
  const dana = ['dana', 'terminal', { kind: 'person', id: 'dana' }, undefined];
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  close(run, { decisions: [ANSWER] });
  assert.deepEqual(creditOf(decisions(run)[0]), dana);
  // Sent again as it was first written, it keeps what the record holds.
  ok(write(run, { node_summaries: { draft: { decisions: [ANSWER] } } }));
  assert.deepEqual(decisions(run).map(creditOf), [dana]);
  ok(write(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } }));
  ok(write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.' } } }));
  ok(write(run, { nodes: { [GATE]: { status: 'completed' } }, node_summaries: { [GATE]: { decisions: [{ option: 'publish-draft', answered_by: 'dana' }] } } }));
  assert.deepEqual(creditOf(decisions(run, GATE).at(-1)), dana);

  const back = sentBack(t, { note: 'Shorten it', who: { answered_by: 'dana' } });
  assert.deepEqual(creditOf(back.revise), dana);
});

test('an answer passed on for somebody gains no person at the terminal', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  close(run, { decisions: [{ ...ANSWER, on_behalf_of: 'Ana' }, { ...ANSWER, question_id: 'ending', question: 'What ends it?', actor: HUB }] });
  assert.deepEqual(decisions(run).map(item => [item.via, item.actor]), [[undefined, undefined], [undefined, HUB]]);
});

test('in a driven run a named answer that says no actor gains none', t => {
  const run = sentBack(t, { note: 'Accept the risk', driver: 'cockpit', who: { answered_by: 'dana', at: AT } });
  assert.deepEqual(creditOf(run.revise), ['dana', undefined, undefined, undefined]);
  close(run, { ...LEFT, decisions: [accepting(run)] });
  assert.equal(decisions(run).some(item => item.actor !== undefined), false);
  assert.deepEqual(riskOf(run), ['open', undefined]);
});

test('a record already written says no more than it said, though the run is at the terminal now', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  close(run, { decisions: [{ ...ANSWER, at: AT }] });
  // As an earlier version left it: a name and a time alone.
  const stated = fs.readFileSync(run.state, 'utf8').replace(/\n +via: terminal\n +actor:\n +kind: person\n +id: dana/, '');
  fs.writeFileSync(run.state, stated);
  assert.deepEqual(creditOf(decisions(run)[0]), ['dana', undefined, undefined, undefined]);
  for (const sent of [ANSWER, { ...ANSWER, at: AT }]) {
    ok(write(run, { node_summaries: { draft: { decisions: [sent] } } }));
    assert.deepEqual(decisions(run).map(creditOf), [['dana', undefined, undefined, undefined]]);
  }

  // Nor does an answer taken from a note whose giver the record does not name.
  const moved = sentBack(t, { note: 'Accept the risk', driver: 'cockpit', who: { answered_by: 'hub', at: AT } });
  ok(write(moved, { orchestrator: { driver: { kind: 'terminal' } } }));
  for (const from of [moved.from, { ...moved.from, at: undefined }]) {
    close(moved, { ...LEFT, decisions: [{ ...accepting(moved), ...JSON.parse(JSON.stringify({ ...from, at: from.at ?? null })) }].map(({ at, ...item }) => (at === null ? item : { ...item, at })) });
    assert.equal(decisions(moved).some(item => item.actor !== undefined), false, JSON.stringify(decisions(moved)));
    assert.deepEqual(riskOf(moved), ['open', undefined]);
  }
});

test('an answer a driver\'s own file holds is not the terminal\'s, though the run is at the terminal now', t => {
  const run = scratch(t);
  freeze(run, { definition: REVISE });
  close(run, {});
  ok(write(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } }));
  ok(write(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.' } } }));
  fs.mkdirSync(path.join(run.dir, 'gates'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, `gates/${GATE}.answer.hub.yml`), `answer:\n  option: publish-draft\n  answered_by: hub\n  at: "${AT}"\n`);
  ok(write(run, { nodes: { [GATE]: { status: 'completed' } }, node_summaries: { [GATE]: { decisions: [{ option: 'publish-draft', answered_by: 'hub', at: AT }] } } }));
  assert.deepEqual(creditOf(decisions(run, GATE).at(-1)), ['hub', undefined, undefined, undefined]);
});
