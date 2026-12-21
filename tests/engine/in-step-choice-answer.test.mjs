import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE, FIXTURES, freeze, readState, run as runScript, scratch, write } from '../helpers.mjs';

// A step that marks a product choice in its document and asks the person about
// it in its own words records the answer under the choice's name. An answer
// that names no choice the step marks leaves the choice open, as before, and
// the write warns once, naming the choice; the next checkpoint still asks it.

const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const GATE = 'review-approval';
const QUESTION = 'Can a book that is lent out join the reading queue?';
const NAME = 'choice-can-a-book-that-is-lent-a9f51352';
const FORM = `Your choice: ${QUESTION} → Yes — it waits for its return | No`;
const MARKED = `# Draft\n\n## TL;DR\nYou get a queue.\n\n## Open Questions / Risks\n- ${FORM}\n`;
const REWORDED = { question: 'Should lent books be queued?', answer: 'Let them wait in line until they come back', by: 'operator' };
const WARNING = `warning: choice-answer-unnamed:draft — draft recorded a person's answer that names no choice its documents mark, `
  + `so the choice "${QUESTION}" (choice: ${NAME}) stays open. If that answer settles it, send the answer again with question_id: ${NAME}; `
  + 'otherwise leave it open, and the next checkpoint asks it';

const warningsOf = result => `${result.stdout}\n${result.stderr}`.split('\n').filter(line => line.startsWith('warning: choice-answer-unnamed'));

/** A run of the review loop whose draft is declared a document and marks the choice. */
function marking(t) {
  const run = scratch(t);
  const dir = path.join(run.dir, '..', '..', 'definitions');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'marking.yml'), `${fs.readFileSync(REVISE, 'utf8')}document_kinds:\n  draft: {doc: document}\n`);
  fs.copyFileSync(path.join(FIXTURES, 'definitions/revise.md'), path.join(dir, 'marking.md'));
  freeze(run, { definition: path.join(dir, 'marking.yml') });
  fs.mkdirSync(path.join(run.dir, 'outputs'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, 'outputs/draft.md'), MARKED);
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

  // The answer sent again as the warning says settles the choice.
  const again = marking(t);
  complete(again, { summary: 'S.', decisions: [REWORDED] });
  const resent = write(again, { node_summaries: { draft: { decisions: [{ ...REWORDED, question_id: NAME }] } } });
  assert.match(resent.stdout, new RegExp(`^chosen: ${QUESTION.replace('?', '\\?')} ${REWORDED.answer}$`, 'm'));
  const settled = readState(again).node_summaries.draft.risks[0];
  assert.equal(settled.tag, 'resolved');
  assert.equal(settled.answer, REWORDED.answer);
});

test('a step that closes with no person\'s answer, or with one the run took, gives no warning', t => {
  for (const summary of [{ summary: 'S.' }, { summary: 'S.', decisions: [{ ...REWORDED, by: 'run', rationale: 'The brief says so.' }] }]) {
    const run = marking(t);
    const result = complete(run, summary);
    assert.deepEqual(warningsOf(result), []);
    assert.equal(readState(run).node_summaries.draft.risks[0].choice, NAME);
  }
});
