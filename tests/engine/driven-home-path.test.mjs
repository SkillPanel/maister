import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { FIXTURES, OPERATOR, freeze, scratch } from '../helpers.mjs';
import { answersTo, settlements } from '../../plugins/maister/skills/workflow-engine/scripts/lib/open-choices.mjs';
import { acceptance, endedAcceptance } from '../../plugins/maister/skills/workflow-engine/scripts/lib/open-points.mjs';
import { answerFound, namesPoint } from '../../plugins/maister/skills/workflow-engine/scripts/lib/settled-points.mjs';
import { parse } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state-read.mjs';
import { writeState } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state.mjs';

// A driver writes `~` for the home folder in every question it asks, and that is
// how the question comes back with the answer. Wherever the question is
// compared with a point's words, the path in them reads the same.

const SHOWN = 'The export overwrites ~/notes/plan.md without asking';
const WORDS = SHOWN.replace('~', os.homedir());
const ASK = ' — how should it be settled?';
const X = { risk: WORDS, tag: 'open', harm: 'fault', left: 'choice' };
const PERSON = { answered_by: OPERATOR, at: '2026-01-05T09:05:00Z', via: 'cockpit', actor: { kind: 'person', id: OPERATOR } };
const OPTIONS = [{ id: 'accept-risk', label: 'Accept the risk and list it' }, { id: 'fix', label: 'Fix it' }];
const answer = (question, more = {}) => ({ decision: 'Accept the risk and list it', by: 'operator', question_id: 'draft-findings-1', question, answer: 'Accept the risk and list it', chosen: ['accept-risk'], ...PERSON, ...more });

/** A run of a driver, or of the terminal, whose step `draft` holds `risks`. */
function begun(t, risks, driven = true) {
  const run = scratch(t);
  freeze(run, { definition: path.join(FIXTURES, 'definitions/revise.yml'), ...(driven ? { orchestrator: { driver: { kind: 'cockpit', cwd: '/work', features: ['question-sets'] } } } : {}) });
  const doc = () => parse(fs.readFileSync(run.state, 'utf8'));
  const patch = value => { const result = writeState({ state: run.state, patch: value }); assert.ok(result.ok, JSON.stringify(result.errors)); return result.notes.join('\n'); };
  patch({ nodes: { draft: { status: 'running' } } });
  patch({ node_summaries: { draft: { summary: 'Done.', risks } } });
  return {
    doc, patch,
    kinds: () => Object.values(doc().points).map(entries => entries.map(each => each.is).at(-1)),
    /** Records the answers of a question set as a driver's run does: from the request that asked it. */
    answers(questions, chosen) {
      const block = { answers: Object.fromEntries(questions.map(({ id }) => [id, chosen])), option: chosen, ...PERSON };
      fs.mkdirSync(path.join(run.dir, 'gates'), { recursive: true });
      fs.writeFileSync(path.join(run.dir, 'gates/draft.request.yml'), Object.entries({ version: 1, node: 'draft', kind: 'question', question: questions[0].question, options: OPTIONS, multi_select: false, questions: questions.map(each => ({ ...each, options: OPTIONS, multi_select: false })), round: 1, asked_at: '2026-01-05T09:00:00Z', answer: block }).map(([key, value]) => `${key}: ${JSON.stringify(value)}\n`).join(''));
      return patch({ node_summaries: { draft: { answer: block } } });
    },
  };
}

test('a risk with a path in the home folder is closed by the option of a driven question set, asked with ~', t => {
  for (const question of [`${SHOWN}${ASK}`, `1. ${SHOWN}; 2. The total is wrong${ASK}`]) {
    const run = begun(t, [X]);
    const note = run.answers([{ id: 'draft-findings-1', question }], 'accept-risk');
    assert.deepEqual(run.kinds(), ['accepted'], note);
    assert.equal(/stays? open/.test(note), false, note);
    // What is recorded keeps its words, on both sides.
    assert.equal(run.doc().node_summaries.draft.decisions[0].question, question);
    assert.equal(Object.values(run.doc().points)[0][0].risk, WORDS);
    // It stands when the step is written again.
    run.patch({ node_summaries: { draft: { headline: 'Done.' } } });
    assert.deepEqual(run.kinds(), ['accepted']);
  }
});

test('another answer to it settles the point too, and words that differ elsewhere close nothing', t => {
  const fixed = begun(t, [X]);
  const question = `${SHOWN}${ASK}`;
  fixed.answers([{ id: 'draft-findings-1', question }], 'fix');
  fixed.patch({ node_summaries: { draft: { risks: [{ ...X, tag: 'resolved', answered: { step: 'draft', question_id: 'draft-findings-1', answer: 'Fix it' } }] } } });
  assert.deepEqual(fixed.kinds(), ['answered']);

  const other = begun(t, [X]);
  other.answers([{ id: 'draft-findings-1', question: `${SHOWN.replace('plan', 'list')}${ASK}` }], 'accept-risk');
  assert.deepEqual(Object.values(other.doc().points)[0].some(each => each.is === 'accepted'), false);
});

test('two open points that read the same with ~ are both left open, whatever id the question has', t => {
  const twins = [{ ...X, point: 'by-path', change: 'ask first' }, { ...X, risk: SHOWN, point: 'by-sign', change: 'keep a copy' }];
  const names = Object.keys(begun(t, twins).doc().points);
  assert.equal(names.length, 2);
  for (const id of ['draft-findings-1', ...names.map(name => `draft-findings-${name}`)]) {
    const run = begun(t, twins);
    run.answers([{ id, question: `${SHOWN}${ASK}` }], 'accept-risk');
    assert.equal(run.kinds().includes('accepted'), false, id);
  }
  // In the terminal the question holds the path, and is about that one alone.
  const terminal = begun(t, twins, false);
  terminal.patch({ node_summaries: { draft: { decisions: [answer(`${WORDS}${ASK}`)] } } });
  assert.deepEqual(Object.values(terminal.doc().points).map(entries => entries.some(each => each.is === 'accepted')), [true, false]);
});

test('an issue of the check is accepted, and named after a send-back, by a question that has ~ in its title', () => {
  const findings = new Map([[1, { id: 1, description: WORDS, severity: 'critical' }], [2, { id: 2, description: 'The total is wrong', severity: 'warning' }]]);
  const summary = more => ({ decisions: [answer(`${SHOWN}${ASK}`, { question_id: 'review-findings-first', ...more })], risks: [{ risk: WORDS, tag: 'open', point: 'finding-1' }] });
  assert.equal(acceptance(findings.get(1), { summary: summary(), findings, step: {}, cited: 'review-findings-first' }).stands, true);
  assert.equal(acceptance(findings.get(1), { summary: summary(), findings, step: {} }).stands, true);
  assert.equal(acceptance(findings.get(2), { summary: summary(), findings, step: {} }).stands, false);
  // Two issues that read the same with ~: neither is the one.
  const twins = new Map([...findings, [3, { id: 3, description: SHOWN, severity: 'warning' }]]);
  for (const id of [1, 3]) assert.equal(acceptance(twins.get(id), { summary: summary(), findings: twins, step: {} }).stands, false);
  const before = { summary: summary({ attempt: 1 }), step: { attempt: 2 } };
  assert.match(endedAcceptance(before.summary, { step: before.step, findings }).text, /you accepted: The export overwrites/);
  // And a risk of the step without a number.
  assert.match(endedAcceptance({ ...before.summary, risks: [{ risk: WORDS, tag: 'open', point: 'own' }] }, { step: before.step, findings: new Map() }).text, /you accepted: The export overwrites/);
});

test('a point without a mark, and one answered in a sub-run, is named by a question that has ~', () => {
  const item = answer(`${SHOWN}${ASK}`);
  for (const loose of [true, false]) {
    assert.equal(namesPoint(item, { risk: WORDS }, [{ risk: WORDS }], { loose }), true);
    assert.equal(namesPoint(item, { risk: WORDS }, [{ risk: WORDS }, { risk: SHOWN }], { loose }), false, 'two that read the same');
    assert.equal(namesPoint(item, { risk: WORDS }, [{ risk: WORDS }, { risk: `${WORDS} or saving` }], { loose }), true);
  }
  const doc = { node_summaries: { draft: { decisions: [item] } }, workflow: { nodes: { draft: {} } } };
  assert.equal(answerFound(doc, { step: 'draft', question_id: 'draft-findings-1', answer: item.answer }, { risk: WORDS }).item, item);
});

test('an open choice is settled by its words with ~, under another id than its own, and two that read the same are not', () => {
  const [shown, words] = ['Should the export go to ~/notes/plan.md?', `Should the export go to ${os.homedir()}/notes/plan.md?`];
  const ways = [{ id: 'way-1', way: 'Yes' }, { id: 'way-2', way: 'No' }];
  const open = risk => ({ risk, tag: 'open', ways: [{ way: 'Yes' }, { way: 'No' }] });
  const docOf = risks => ({ workflow: { nodes: { draft: { kind: 'direct', status: 'completed' } } }, node_summaries: { draft: { risks, decisions: [answer(shown, { question_id: 'draft-own', answer: 'No', decision: 'No', chosen: ['no'] })] } } });
  const [one, two] = [docOf([open(words)]), docOf([open(words), open(shown)])];
  assert.equal(settlements(one)('choice-x', [words], ways)?.way, 'way-2');
  assert.equal(settlements(two)('choice-x', [words], ways), null);
  const [given] = answersTo(one, { choice: 'choice-x', names: [], question: words, ways });
  assert.deepEqual([given?.same, given?.way], [true, ways[1]]);
  assert.deepEqual(answersTo(two, { choice: 'choice-x', names: [], question: words, ways }), []);
});
