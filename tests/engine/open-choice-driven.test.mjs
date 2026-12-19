import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE, FIXTURES, freeze, run as runScript, scratch } from '../helpers.mjs';
import { CHECKPOINT_OPEN_RISK, GATE_REQUEST, REQUEST_CHOICE } from '../../plugins/maister/skills/workflow-engine/scripts/lib/interface-shapes.mjs';

// What a driver is told of an open product choice: the gate's request carries
// the choice as data beside the options, none of them recommended, and opens
// with the first sentence of the document the checkpoint is about.

const GATE = 'review-approval';
const QUESTION = 'Can a book that is lent out join the reading queue?';
const NAME = 'choice-can-a-book-that-is-lent-a9f51352';
const CHOICE = `Your choice: ${QUESTION} → Yes — it waits for its return | No`;
const WAYS = [{ id: 'way-1', way: 'Yes', brings: 'it waits for its return' }, { id: 'way-2', way: 'No' }];
const KEYS = ['opening', 'first_risk', 'left_out', 'choices'];

function lands(run, patch) {
  const result = runScript(ENGINE, ['write-state', `--state=${run.state}`], patch);
  assert.equal(result.code, 0, result.stderr);
}

/** The request of the review loop's first checkpoint, whose draft declares a delivery scope and a brief, on disk as `text`. */
function requestWith(t, { text = null, draft = {}, review = {} } = {}) {
  const run = scratch(t);
  const dir = path.join(run.dir, '..', '..', 'definitions');
  fs.mkdirSync(dir, { recursive: true });
  const definition = path.join(dir, 'asking.yml');
  fs.writeFileSync(definition, fs.readFileSync(path.join(FIXTURES, 'definitions/revise.yml'), 'utf8')
    .replace('{doc: outputs/draft.md}', '{delivery_scope: outputs/delivery-scope.yml, brief: outputs/draft.md}'));
  fs.copyFileSync(path.join(FIXTURES, 'definitions/revise.md'), path.join(dir, 'asking.md'));
  freeze(run, { definition });
  fs.mkdirSync(path.join(run.dir, 'outputs'), { recursive: true });
  fs.copyFileSync(path.join(FIXTURES, 'runs/team-calendar-sharing/outputs/delivery-scope.yml'), path.join(run.dir, 'outputs/delivery-scope.yml'));
  if (text !== null) fs.writeFileSync(path.join(run.dir, 'outputs/draft.md'), text);
  lands(run, {
    nodes: { draft: { status: 'completed', values: { needs_figures: false } }, figures: { status: 'skipped' }, 'side-note': { status: 'completed' }, review: { status: 'completed' } },
    node_summaries: { draft: { summary: 'Drafted.', ...draft }, review: { summary: 'Reviewed the guide. It reads well.', ...review } },
  });
  const result = runScript(ENGINE, ['gate-brief', `--state=${run.state}`, `--node=${GATE}`, '--request']);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}

const said = request => Object.fromEntries(KEYS.filter(key => Object.hasOwn(request, key)).map(key => [key, request[key]]));

test('the request opens with the document, names the first risk that is no choice, what is left out and each choice, and leaves out what it cannot say', t => {
  const text = '# Guide\n\n## TL;DR\nYou get a "queue"\nfor lent books. It is short.\nLeft out: covers and ratings.\n\n## Open Questions / Risks\n- None.\n';
  const request = requestWith(t, {
    text,
    draft: { risks: [CHOICE, { risk: 'A lent book may never return. It then waits.', tag: 'later', step: 'publish' }, 'trade-off: no covers'] },
    review: { risks: ['open: Two readers may want one book. Nothing orders them.'] },
  });
  assert.equal(request.context.checkpoint.subject.kind, 'delivery-scope');
  assert.deepEqual(said(request), {
    opening: "You get a 'queue' for lent books.",
    first_risk: 'Two readers may want one book.',
    left_out: 'covers and ratings.',
    choices: [{ choice: NAME, question: QUESTION, ways: WAYS, node: 'draft' }],
  });
  assert.deepEqual(request.options.map(option => [option.id, option.effect, option.recommended]),
    [['publish-draft', 'continue', undefined], ['send-back', 'revise', undefined], ['abandon', 'stop', undefined]]);
  assert.deepEqual(Object.keys(request).filter(key => !Object.hasOwn(GATE_REQUEST, key)), []);
  assert.deepEqual(Object.keys(request.choices[0]).filter(key => !Object.hasOwn(REQUEST_CHOICE, key)), []);
  const asked = request.context.checkpoint.risks.open.find(risk => risk.choice === NAME);
  assert.deepEqual(Object.keys(asked).filter(key => !Object.hasOwn(CHECKPOINT_OPEN_RISK, key)), []);
  assert.ok(!Object.hasOwn(request.context.checkpoint, 'picks'), 'nothing was picked yet');

  // A choice alone is no risk to name; a stop comes before an open one.
  assert.deepEqual(Object.keys(said(requestWith(t, { text, draft: { risks: [CHOICE] } }))), ['opening', 'left_out', 'choices']);
  assert.equal(requestWith(t, { draft: { risks: ['open: thin corpus', 'recommend stop: no reader asked'] } }).first_risk, 'no reader asked');
  // No document, or one with no opening: the checkpoint's own headline.
  assert.deepEqual(said(requestWith(t)), { opening: 'Reviewed the guide.' });
  assert.deepEqual(said(requestWith(t, { text: '# Guide\n\nJust words.\n' })), { opening: 'Reviewed the guide.' });
});
