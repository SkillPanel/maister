import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { FIXTURES, freeze, readDashboard, readState, scratch, verb, write } from '../helpers.mjs';
import { acceptedLines, withAcceptance } from '../../plugins/maister/skills/workflow-engine/scripts/lib/closing-lines.mjs';

// A risk a person accepted is said once everywhere: as accepted at the close
// and on the dashboard, and never beside the open point it was. The engine
// writes the mark from the recorded answer, and ties it to an earlier point by
// that point's name alone.

const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const ID = 'review-findings-stale-queue';
const TITLE = 'What should lending do with a queue nobody cleared?';
const OPEN = { risk: 'A hand-edited shelf file keeps an old queue', tag: 'open', change: 'clear it on load' };
const OTHER = { risk: 'Two sessions can write at once', tag: 'open' };
const OWN = { risk: 'An old queue in a hand-edited file stays as it is', tag: 'tradeoff' };
const TAKEN = { decision: 'Leave the old queue', by: 'operator', question_id: ID, question: `${TITLE} — how should it be settled?`, answer: 'Accept the risk and list it', chosen: ['accept-risk'], recommended: 'Clear it', as_recommended: false };
const own = answer => ({ ...TAKEN, answer, chosen: undefined });

function ok(result) {
  assert.equal(result.code, 0, result.stderr);
  return result.stdout + result.stderr;
}

/** A run whose first step left two points open and whose second, `review`, is running. */
function reviewing(t, options = {}) {
  const run = scratch(t);
  freeze(run, { definition: REVISE, ...options });
  ok(write(run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Drafted.', risks: [OPEN, OTHER] } } }));
  ok(write(run, { nodes: { figures: { status: 'skipped' }, review: { status: 'running' } } }));
  return run;
}
const review = (run, { decisions = [TAKEN], ...summary }, status = 'completed') => ok(write(run, { nodes: { review: { status } }, node_summaries: { review: { summary: 'Reviewed.', decisions: JSON.parse(JSON.stringify(decisions)), ...summary } } }));
const pointOf = run => readState(run).node_summaries.draft.risks[0].point;
const risksOf = (run, id = 'review') => readState(run).node_summaries[id].risks ?? [];
const onPage = run => readDashboard(run).phases.flatMap(phase => (phase.risks ?? []).map(risk => [phase.id, risk.accepted ? 'accepted' : risk.tag, risk.risk]));

/** The run ended, and the lines `run-complete` prints for the closing message. */
function ended(run) {
  ok(write(run, { nodes: { 'review-approval': { status: 'completed' } }, node_summaries: { 'review-approval': { decisions: [{ option: 'publish-draft' }] } } }));
  ok(write(run, { nodes: { 'side-note': { status: 'completed' }, publish: { status: 'completed' } }, node_summaries: { 'side-note': { summary: 'Noted.' }, publish: { summary: 'Published.' } } }));
  ok(write(run, { nodes: { 'final-approval': { status: 'completed' } }, node_summaries: { 'final-approval': { decisions: [{ option: 'close' }] } }, task: { status: 'completed' } }));
  return saidIn(run);
}
const saidIn = run => ok(verb(['run-complete', `--state=${run.state}`])).split('\n').filter(line => line.startsWith('say under'));

test('a risk accepted under an earlier point\'s name is said once as accepted, at the close and on the dashboard, and the point beside it stays open', t => {
  const run = reviewing(t);
  review(run, { risks: [{ ...OWN, point: pointOf(run), accepted: ID }] });
  assert.deepEqual(risksOf(run).map(risk => [risk.tag, risk.accepted]), [['tradeoff', ID]]);
  assert.deepEqual(onPage(run), [['draft', 'open', OTHER.risk], ['review', 'accepted', OWN.risk]]);
  assert.deepEqual(ended(run), [`say under Done, in these words: accepted and left as it is: ${OWN.risk}`]);
  assert.equal(onPage(run).length, 2);
});

test('the close names every point that could harm somebody and counts only harmless ones', t => {
  const run = reviewing(t);
  const harmless = [1, 2, 3, 4].map(n => ({ risk: `Label ${n} is a guess`, tag: 'open', left: 'choice', harm: 'none', holds: 'next' }));
  const harmful = [1, 2, 3].map(n => ({ risk: `Store ${n} can lose a loan`, tag: 'open', left: 'waits', harm: 'data', holds: 'later' }));
  review(run, { risks: [...harmless, ...harmful], decisions: [] });
  const said = ended(run).map(line => line.replace('say under Needs you, in these words: ', ''));
  assert.deepEqual(harmful.map(({ risk }) => said.filter(line => line.includes(risk)).length), [1, 1, 1]);
  assert.equal(said.length, 6, said.join('\n'));
  assert.equal(said.at(-1), '2 more open points');
});

test('every form of the question and the driver\'s request agree with the close', t => {
  const run = reviewing(t);
  review(run, { risks: [{ ...OWN, point: pointOf(run), accepted: ID }] });
  const brief = (...flags) => ok(verb(['gate-brief', `--state=${run.state}`, '--node=review-approval', ...flags]));
  const { risks } = JSON.parse(brief('--checkpoint'));
  assert.deepEqual([risks.open.map(risk => risk.risk), risks.tradeoff.map(risk => risk.risk)], [[OTHER.risk], [OWN.risk]]);
  assert.deepEqual(JSON.parse(brief('--request')).context.checkpoint.risks, risks);
  for (const picker of ['rich', 'plain']) {
    const asked = JSON.parse(brief('--json', `--picker=${picker}`));
    assert.ok(!asked.question.includes(OPEN.risk) && asked.question.includes(OTHER.risk), asked.question);
    assert.ok(asked.question.length <= 1800);
    const full = JSON.stringify(asked);
    assert.equal(full.split(OWN.risk).length - 1 > 0, true);
    assert.match(full, /Trade-offs accepted/);
  }
});

test('an accepted answer no risk names is added in the question\'s words, and the notes say how to name the earlier point', t => {
  const run = reviewing(t);
  const said = review(run, { risks: [OWN] });
  assert.deepEqual(risksOf(run).map(risk => [risk.risk, risk.tag, risk.accepted]), [[OWN.risk, 'tradeoff', undefined], [TITLE, 'tradeoff', ID]]);
  assert.ok(said.includes(`added to review's items the risk a person accepted under ${ID}, "${TITLE}", which none of its risks names. Where one of the step's own items is that risk, send node_summaries.review.risks again with "accepted": "${ID}" on that item, or the person is shown it twice`), said);
  assert.ok(said.includes(`still open from earlier steps: "${OPEN.risk}" (${pointOf(run)}), "${OTHER.risk}" (`), said);
  assert.ok(said.includes(`Where one of them is the risk accepted under ${ID}, send node_summaries.review.risks again with that name as the accepted item's point, or it is still shown as open`), said);
  // What the notes ask for mends both.
  ok(write(run, { node_summaries: { review: { risks: [{ ...OWN, point: pointOf(run), accepted: ID }] } } }));
  assert.deepEqual(onPage(run), [['draft', 'open', OTHER.risk], ['review', 'accepted', OWN.risk]]);
});

test('a risk nobody accepted stays open on the dashboard and at the last question, and nothing is said of it as accepted', t => {
  const run = reviewing(t);
  review(run, { decisions: [], risks: [] });
  assert.deepEqual(onPage(run).map(([, tag]) => tag), ['open', 'open']);
  const claimed = reviewing(t);
  const said = review(claimed, { decisions: [], risks: [{ ...OWN, point: pointOf(claimed), accepted: ID }] });
  assert.ok(said.includes(`dropped accepted "${ID}" of node_summaries.review.risks[0]: no standing answer of a person to that question accepts it`), said);
  assert.deepEqual(risksOf(claimed).map(risk => [risk.tag, risk.accepted]), [['open', undefined]]);
  assert.deepEqual(ended(claimed), []);
});

test('a person\'s own words count only when they are nothing but the acceptance', t => {
  for (const words of ['accept', 'Accept it', 'ACCEPT THE RISK', 'accept.', 'Accept it.', 'accept the risk.']) {
    const run = reviewing(t);
    review(run, { decisions: [own(words)] });
    assert.deepEqual(risksOf(run).map(risk => risk.accepted), [ID], words);
  }
  for (const words of ['Accept the fix', 'accept, but only after the release', 'Accepted by Jonas?']) {
    const run = reviewing(t);
    const said = review(run, { decisions: [own(words)], risks: [{ ...OWN, point: pointOf(run), accepted: ID }] });
    assert.deepEqual(risksOf(run).map(risk => [risk.tag, risk.accepted]), [['open', undefined]], words);
    assert.ok(said.includes(`the answer under ${ID} on review, "${words}", says more than that the risk is accepted, so the risk stays open. Ask again with the option accept-risk where the person means to leave it`), said);
  }
});

test('an option that only begins with the word accept picks a fix, and accepts nothing', t => {
  const run = reviewing(t);
  review(run, { decisions: [{ ...TAKEN, answer: 'Accept and pin it', chosen: ['option-1'] }] });
  assert.deepEqual(risksOf(run), []);
});

test('a later answer takes the acceptance back, and a host\'s answer is none', t => {
  const run = reviewing(t);
  review(run, { decisions: [{ ...TAKEN, at: '2026-01-05T10:00:00Z' }, { ...TAKEN, at: '2026-01-05T11:00:00Z', round: 2, answer: 'Clear it', chosen: ['option-1'] }], risks: [{ ...OWN, accepted: ID }] });
  assert.deepEqual(risksOf(run).map(risk => [risk.tag, risk.accepted]), [['open', undefined]]);
  const hosted = reviewing(t);
  review(hosted, { decisions: [{ ...TAKEN, by: 'run', actor: { kind: 'host', id: 'copilot' } }], risks: [] });
  assert.deepEqual(risksOf(hosted), []);
});

// Answers as a driver writes them into a step's summary.
const DRIVEN = { ...TAKEN, answered_by: 'dana', at: '2026-01-05T10:00:00Z', via: 'cockpit' };
const driven = t => reviewing(t, { orchestrator: { driver: { kind: 'cockpit', cwd: '/tmp' } } });

test('an answer a person pressed in a driver is a person\'s, also one passed on for them', t => {
  for (const by of [{ actor: { kind: 'person', id: 'dana' } }, { actor: { kind: 'person', id: 'lee' }, on_behalf_of: 'lee' }]) {
    const run = driven(t);
    review(run, { decisions: [{ ...DRIVEN, ...by }] });
    assert.deepEqual(risksOf(run).map(risk => risk.accepted), [ID], JSON.stringify(by));
  }
});

test('an answer a driver\'s coordinator gave under delegation never accepts a risk, nor does one whose record names no actor', t => {
  for (const by of [{ actor: { kind: 'coordinator', id: 'lead-session' }, on_behalf_of: 'dana' }, { actor: { kind: 'coordinator', id: 'lead-session' }, via: 'terminal' }, { actor: { kind: 'agent', id: 'helper' } }, {}]) {
    const run = driven(t);
    review(run, { decisions: [{ ...DRIVEN, ...by }], risks: [{ ...OWN, point: pointOf(run), accepted: ID }] });
    assert.deepEqual(risksOf(run).map(risk => [risk.tag, risk.accepted]), [['open', undefined]], JSON.stringify(by));
  }
});

test('a point a later step opens again is open, and is no longer said as accepted', t => {
  const run = reviewing(t);
  const point = pointOf(run);
  review(run, { risks: [{ ...OWN, point, accepted: ID }] });
  ok(write(run, { nodes: { 'review-approval': { status: 'completed' } }, node_summaries: { 'review-approval': { decisions: [{ option: 'publish-draft' }] } } }));
  ok(write(run, { nodes: { 'side-note': { status: 'completed' }, publish: { status: 'completed' } }, node_summaries: { publish: { summary: 'Published.', risks: [{ risk: 'An old queue in the shelf file still hides a book', tag: 'open', point }] } } }));
  assert.deepEqual(onPage(run).filter(([id]) => id !== 'draft').map(([id, tag]) => [id, tag]), [['review', 'open'], ['publish', 'open']]);
  ok(write(run, { nodes: { 'final-approval': { status: 'completed' } }, node_summaries: { 'final-approval': { decisions: [{ option: 'close' }] } }, task: { status: 'completed' } }));
  assert.deepEqual(saidIn(run), []);
  assert.deepEqual([risksOf(run)[0].tag, risksOf(run)[0].accepted], ['open', undefined]);
});

const issue = (id, extra = {}) => ({ id, severity: 'warning', source: 'code_risk', description: `Finding number ${id}`, fixable: true, risky: false, fixed: false, ...extra });

test('at the check, the step\'s own item that names its question is the accepted issue, and is listed once', t => {
  const verdict = { result: 'verdict', verdict: 'passed_with_issues', report_path: 'verification/implementation-verification.md', open_points: [{ finding: 2, accepted: ID }, { finding: 3, holds: 'next' }] };
  const checked = risk => {
    const run = reviewing(t);
    ok(write(run, { verification_context: { node: 'review', cycle: 1, issues_found: [issue(2), issue(3)] } }));
    review(run, {}, 'running');
    ok(verb(['runner-result', `--state=${run.state}`, '--node=review'], verdict));
    review(run, { risks: [risk] });
    return run;
  };
  const run = checked({ ...OWN, accepted: ID });
  assert.deepEqual(risksOf(run).map(risk => [risk.point, risk.tag, risk.accepted, risk.risk]), [['finding-2', 'tradeoff', ID, OWN.risk], ['finding-3', 'open', undefined, 'Finding number 3']]);
  // Without the name the engine lists the issue itself, marked.
  assert.deepEqual(risksOf(checked(OWN)).map(risk => [risk.point, risk.accepted]), [[undefined, undefined], ['finding-2', ID], ['finding-3', undefined]]);
});

test('a critical issue the question does not name stays open, and its answer marks no other risk', t => {
  const run = reviewing(t);
  ok(write(run, { verification_context: { node: 'review', cycle: 1, issues_found: [issue(4, { severity: 'critical' })] } }));
  const said = review(run, { risks: [{ ...OWN, accepted: ID }, { risk: 'Finding number 4', tag: 'open', point: 'finding-4' }] });
  assert.deepEqual(risksOf(run).map(risk => [risk.tag, risk.accepted]), [['open', undefined], ['open', undefined]]);
  assert.match(said, /it names no open issue of the check, so none is taken for accepted/);
  // By the issue's number, as a migration asks of a data risk, it is accepted.
  const named = reviewing(t);
  const id = 'review-findings-4';
  ok(write(named, { verification_context: { node: 'review', cycle: 1, issues_found: [issue(4, { severity: 'critical', category: 'data-integrity' })] } }));
  review(named, { decisions: [{ ...TAKEN, question_id: id, answer: 'Continue anyway: I accept the data risk' }], risks: [{ risk: 'Twelve rows are missing', tag: 'tradeoff', accepted: id }] });
  assert.deepEqual(risksOf(named).map(risk => [risk.tag, risk.accepted, risk.point]), [['tradeoff', id, undefined]]);
});

test('the closing lines name each accepted risk once', () => {
  const step = (completed, risks) => [{ status: 'completed', completed }, { risks }];
  const steps = { one: step('2026-01-05T10:00:00Z', [{ risk: 'Left', tag: 'tradeoff', accepted: 'one-findings-a' }]), two: step('2026-01-05T11:00:00Z', [{ risk: 'left.', tag: 'tradeoff', accepted: 'two-findings-a' }]) };
  const doc = { workflow: { nodes: Object.fromEntries(Object.entries(steps).map(([id, [node]]) => [id, node])) }, node_summaries: Object.fromEntries(Object.entries(steps).map(([id, [, summary]]) => [id, summary])) };
  assert.deepEqual(acceptedLines(doc), ['say under Done, in these words: accepted and left as it is: Left']);
});

test('a step\'s risks leave out the point a later step recorded as accepted, and are the very list where nothing was accepted', () => {
  const point = 'point-a-1';
  const doc = { workflow: { nodes: { spec: { completed: '1' }, audit: { completed: '2' } } }, node_summaries: { spec: { risks: [{ risk: 'A', tag: 'open', point }, { risk: 'B', tag: 'open' }] }, audit: { risks: [{ risk: 'A, left', tag: 'tradeoff', point, accepted: 'audit-findings-a' }] } } };
  assert.deepEqual(withAcceptance(doc)('spec', doc.node_summaries.spec.risks).map(risk => risk.risk), ['B']);
  const plain = structuredClone(doc);
  delete plain.node_summaries.audit.risks[0].accepted;
  assert.equal(withAcceptance(plain)('spec', plain.node_summaries.spec.risks), plain.node_summaries.spec.risks);
});

// --- points that say what harm they could do -------------------------------

const HARMFUL = { ...OPEN, harm: 'data', left: 'tried' };
/** As `reviewing`, the first step's first point marked `HARMFUL`. */
function marked(t, options) {
  const run = reviewing(t, options);
  ok(write(run, { node_summaries: { draft: { summary: 'Drafted.', risks: [HARMFUL, OTHER] } } }));
  return run;
}
/** The answer to a question that names the marked point, as a harmful one must be asked. */
const NAMED = { ...TAKEN, question: `${OPEN.risk} — how should it be settled?` };
const reads = run => risksOf(run).map(({ tag, accepted, harm }) => [tag, accepted, harm]);

test('a harmful point a person accepted leaves the list as accepted, and one whose acceptance is dropped stays open', t => {
  const run = marked(t);
  review(run, { decisions: [NAMED], risks: [{ ...OWN, point: pointOf(run), accepted: ID }] });
  assert.deepEqual(reads(run), [['tradeoff', ID, 'data']]);
  const close = ended(run);
  assert.deepEqual(close, [`say under Done, in these words: accepted and left as it is: ${OPEN.risk}`]);

  const claims = [
    [{ ...TAKEN, answer: 'Clear it', chosen: ['clear'] }],
    [own('accept, but only after the release')],
    [{ ...TAKEN, by: 'default' }],
    [],
  ];
  for (const decisions of claims) {
    const each = marked(t);
    const said = review(each, { decisions, risks: [{ ...OWN, point: pointOf(each), accepted: ID }] });
    assert.ok(said.includes(`dropped accepted "${ID}"`), said);
    assert.deepEqual(reads(each), [['open', undefined, 'data']]);
    assert.ok(ended(each).some(line => line.startsWith('say under Needs you') && line.includes(OWN.risk)));
  }
  // A trade-off that names no acceptance lands as sent, and the point stays open: the session is told what to ask.
  const bare = marked(t);
  assert.ok(review(bare, { decisions: [], risks: [{ ...OWN, point: pointOf(bare) }] }).includes('is marked harm data and was sent as tradeoff without proof, so it is still listed as open'));
  assert.ok(ended(bare).some(line => line.startsWith('say under Needs you')));
  assert.deepEqual(reads(bare), [['tradeoff', undefined, 'data']]);
});

test('an answer that names nobody, or a coordinator\'s, neither accepts a harmful point nor answers it', t => {
  const question = OPEN.risk;
  for (const actor of [undefined, { kind: 'coordinator', id: 'hub' }]) {
    const answer = { ...DRIVEN, question, chosen: ['clear'], answer: 'Clear it', as_recommended: true, ...(actor === undefined ? {} : { actor }) };
    const run = marked(t, { orchestrator: { driver: { kind: 'cockpit', cwd: '/tmp' } } });
    const said = review(run, { decisions: [answer], risks: [{ risk: OPEN.risk, tag: 'resolved', point: pointOf(run), answered: { step: 'review', question_id: ID, answer: 'Clear it' } }] });
    assert.ok(said.includes(`no person gave the answer under ${ID}`), said);
    assert.deepEqual(reads(run), [['open', undefined, 'data']]);
  }
});

test('the close names each marked point still open and why it is left, and the dashboard says the same and what settled one', t => {
  const run = marked(t);
  review(run, { decisions: [], risks: [{ risk: 'The label is cut', tag: 'resolved', harm: 'fault', proof: 'label.test.js passes' }, { risk: 'Which colour', tag: 'open', left: 'choice', holds: 'now', why: 'customer' }] });
  const said = Object.fromEntries(readDashboard(run).phases.flatMap(phase => phase.risks ?? []).map(risk => [risk.risk, risk]));
  assert.deepEqual([said[OPEN.risk].said, said[OTHER.risk].said, said['The label is cut'].said, said['Which colour'].said], ['tried twice', undefined, 'settled: label.test.js passes', 'is a choice']);
  for (const risk of Object.values(said)) for (const key of ['harm', 'left', 'proof', 'answered', 'no_choice', 'settled_by']) assert.equal(Object.hasOwn(risk, key), false, key);
  assert.deepEqual(ended(run), [
    'say under Needs you, in these words: Settle first: Which colour (is a choice)',
    `say under Needs you, in these words: ${OPEN.risk} → ${OPEN.change} (tried twice)`,
  ]);
});
