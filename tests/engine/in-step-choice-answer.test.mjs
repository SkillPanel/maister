import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE, FIXTURES, freeze, readState, run as runScript, scratch, write } from '../helpers.mjs';

// A step that marks a product choice in its document and asks the person about
// it in its own words records the answer under the choice's name. An answer
// settles a choice only under its name or in its words. Any other leaves it
// open, and the write warns once, naming it; the next checkpoint asks it, and
// no answer is recorded a second time under another name.

const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const GATE = 'review-approval';
const QUESTION = 'Can a book that is lent out join the reading queue?';
const NAME = 'choice-can-a-book-that-is-lent-a9f51352';
const FORM = `Your choice: ${QUESTION} → Yes — it waits for its return | No`;
const MARKED = `# Draft\n\n## TL;DR\nYou get a queue.\n\n## Open Questions / Risks\n- ${FORM}\n`;
const REWORDED = { question: 'Should lent books be queued?', answer: 'Let them wait in line until they come back', by: 'operator' };
const WARNING = `warning: choice-answer-unnamed:draft — draft recorded a person's answer that names no choice its documents mark, `
  + `so the choice "${QUESTION}" (choice: ${NAME}) stays open. `
  + 'Write nothing for it: the next checkpoint asks it, and an answer is never recorded a second time under another name';

const warningsOf = result => `${result.stdout}\n${result.stderr}`.split('\n').filter(line => line.startsWith('warning: choice-answer-unnamed'));

/** A run of the review loop whose draft is declared a document and marks the choice. */
function marking(t, marked = MARKED) {
  const run = scratch(t);
  const dir = path.join(run.dir, '..', '..', 'definitions');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'marking.yml'), `${fs.readFileSync(REVISE, 'utf8')}document_kinds:\n  draft: {doc: document}\n`);
  const guide = fs.readFileSync(path.join(FIXTURES, 'definitions/revise.md'), 'utf8').replace(/\r\n/g, '\n');
  fs.writeFileSync(path.join(dir, 'marking.md'), guide.replace(/^## `draft`\n/m, head => `${head}\n**With question sets** (rework, \`draft-findings\`): one set.\n\n**Without question sets** (\`draft-findings\`): nothing is asked.\n`));
  freeze(run, { definition: path.join(dir, 'marking.yml') });
  fs.mkdirSync(path.join(run.dir, 'outputs'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, 'outputs/draft.md'), marked);
  return run;
}

const complete = (run, summary) => write(run, {
  nodes: { draft: { status: 'completed', values: { needs_figures: false } } },
  node_summaries: { draft: summary },
});

test('a reworded in-step answer under the choice\'s name settles it, with no warning', t => {
  const run = marking(t);
  const result = complete(run, { summary: 'S.', decisions: [{ ...REWORDED, question_id: NAME }] });
  assert.deepEqual(warningsOf(result), []);
  assert.equal(readState(run).node_summaries.draft.risks, undefined);
});

test('a reworded answer naming no choice leaves it open with one warning, and the checkpoint still asks it', t => {
  const run = marking(t);
  const result = complete(run, { summary: 'S.', decisions: [REWORDED, { ...REWORDED, question: 'How long may a book wait?', answer: 'A week' }] });
  assert.deepEqual(warningsOf(result), [WARNING]);
  const risks = readState(run).node_summaries.draft.risks;
  assert.equal(risks.length, 1);
  assert.equal(risks[0].choice, NAME);
  assert.equal(risks[0].tag, 'open');

  write(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' }, review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.' } } });
  const asked = runScript(ENGINE, ['gate-brief', `--state=${run.state}`, `--node=${GATE}`, '--ask', '--picker=rich']);
  assert.equal(asked.code, 0, asked.stderr);
  const call = JSON.parse(asked.stdout.slice(asked.stdout.indexOf('\n\n{') + 2));
  assert.equal(call.questions[0].header, 'Choice');
  assert.ok(call.questions[0].question.includes(QUESTION), call.questions[0].question);
  assert.deepEqual(call.questions[0].options.slice(0, 2).map(option => option.label), ['Yes', 'No']);

  // One answer, under the name it was asked by, and none under the choice's.
  assert.deepEqual(readState(run).node_summaries.draft.decisions.map(each => each.question_id), [undefined, undefined]);
});

test('a step that closes with no person\'s answer, or with one the run took, gives no warning', t => {
  for (const summary of [{ summary: 'S.' }, { summary: 'S.', decisions: [{ ...REWORDED, by: 'run', rationale: 'The brief says so.' }] }]) {
    const run = marking(t);
    const result = complete(run, summary);
    assert.deepEqual(warningsOf(result), []);
    assert.equal(readState(run).node_summaries.draft.risks[0].choice, NAME);
  }
});

const markedAs = line => `# Draft\n\n## TL;DR\nYou get a queue.\n\n## Open Questions / Risks\n- ${line}\n`;
const person = { by: 'operator', answered_by: 'dana', at: '2026-01-05T09:00:00Z' };

/** The review done, and the checkpoint's request as a driver reads it. */
function requested(run) {
  assert.equal(write(run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' }, review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.' } } }).code, 0);
  const result = runScript(ENGINE, ['gate-brief', `--state=${run.state}`, `--node=${GATE}`, '--request']);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('a finding asked under its title and marked by that title is one choice: the one answer settles it, whatever way it names', t => {
  // The set the engine builds, so the question carries the words the engine adds.
  for (const answer of ['Yes', 'Only for books of the club']) {
    const run = marking(t);
    assert.equal(write(run, { nodes: { draft: { status: 'running' } } }).code, 0);
    const file = path.join(run.dir, 'outputs/findings.json');
    fs.writeFileSync(file, JSON.stringify({ findings: [{ id: 'lent-books', severity: 'medium', title: QUESTION, evidence: 'The spec is silent.', options: [{ label: 'Yes', description: 'It waits' }], recommended: null }] }));
    const built = runScript(ENGINE, ['finding-brief', `--state=${run.state}`, '--node=draft', `--findings-file=${file}`]);
    assert.equal(built.code, 0, built.stderr);
    const [asked] = JSON.parse(built.stdout).questions;
    assert.notEqual(asked.question, QUESTION);
    const decision = { ...person, decision: answer, question_id: asked.id, question: asked.question, answer };
    const result = complete(run, { summary: 'S.', decisions: [decision] });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(warningsOf(result), []);
    const { risks = [], decisions } = readState(run).node_summaries.draft;
    assert.deepEqual(risks.filter(risk => risk.tag === 'open'), []);
    assert.deepEqual(decisions.map(each => each.question_id), [asked.id], 'nothing is written under a second id');
    assert.equal(Object.hasOwn(requested(run), 'choices'), false, 'the checkpoint asks nothing again');
  }
});

test('a "Yes" to one question settles no other choice the step marks, though the person and the time are the same', t => {
  const weighty = 'May staff delete customer records?';
  const run = marking(t, markedAs(`Your choice: ${weighty} → Yes — for good | No — never`));
  const result = complete(run, { summary: 'S.', decisions: [
    { ...person, decision: 'Yes', question_id: 'draft-dark-mode', question: 'Should the page have a dark mode?', answer: 'Yes' },
    { ...person, decision: 'Yes', question_id: 'draft-large-print', question: 'Should the page offer large print?', answer: 'Yes' },
  ] });
  assert.equal(warningsOf(result).length, 1);
  assert.doesNotMatch(result.stdout, /^(chosen|correct): /m);
  const { risks, decisions } = readState(run).node_summaries.draft;
  assert.deepEqual(risks.map(risk => [risk.risk, risk.tag, risk.answer]), [[weighty, 'open', undefined]]);
  assert.deepEqual(decisions.map(each => each.question_id), ['draft-dark-mode', 'draft-large-print']);
  assert.deepEqual(requested(run).choices.map(each => each.question), [weighty]);
});

test('an answer that fits no way of a choice marked in other words leaves it open, and no text asks for it again', t => {
  const run = marking(t);
  const result = complete(run, { summary: 'S.', decisions: [{ ...person, decision: 'The book waits', question_id: 'draft-findings-lent', question: 'Should lent books be queued? — how should it be settled?', answer: 'The book waits' }] });
  assert.deepEqual(warningsOf(result), [WARNING]);
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /send the answer again/);
  assert.deepEqual(requested(run).choices.map(each => each.question), [QUESTION]);
});
