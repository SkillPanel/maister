import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { agyRoot } from '../helpers.mjs';

// The Antigravity CLI's question tool, `ask_question`, takes
// `{questions: [{question, options: [<label>, …], is_multi_select}]}`, its
// options plain strings, and adds its own `Write-in...`. In the terminal it
// returns one `A<n>: <label as offered>` line per question, the labels of a
// multi-select joined with `, `, a write-in's own words, `User Skipped` when
// the person pressed Esc, and an empty value headless; a `Duration:` line, and
// the notice of a hook's overwrite, may come first. The engine writes the
// label map beside the record (`.ask.labels.json`, keys `A1`, `A2`, … in call
// order), which the outcome hook reads to turn the labels a person chose back
// into option ids. Every test runs the built agy tree, whose stamp is agy's.

const at = '2026-12-05T10:00:00.000Z';

/** A module of the built agy tree, loaded by its path. */
const agyModule = relative => import(pathToFileURL(path.join(agyRoot(), relative)).href);
const outcomeHook = () => agyModule('hooks/record-question-outcome.mjs');

// ---------------------------------------------------------------------------
// agyNote: the outcome hook's reading of a result, pure
// ---------------------------------------------------------------------------

/** A gate: one single-select question, the recommended option first and marked. */
const GATE = {
  call: { questions: [{ question: 'Approve specification?', options: ['Continue to planning (Recommended)', 'Stop here', 'Rework', 'More details'], is_multi_select: false }] },
  labels: { A1: { question: 'decision', multi: false, labels: { 'Continue to planning': 'continue-to-planning', 'Stop here': 'stop-development', Rework: 'rework' } } },
};
const OVERWRITTEN = 'A pre-tool hook changed the arguments of this tool call before it ran. Changed: questions.';

test('agyNote, single answers: a label with or without (Recommended), lines before A1 ignored, User Skipped, an empty answer and an offered label the map lacks', async () => {
  const { agyNote } = await outcomeHook();
  const note = result => agyNote(result, GATE.call, GATE.labels, at);
  const person = answers => ({ outcome: 'person', at, questions: ['decision'], answers });
  const nobody = { outcome: 'none', at, questions: ['decision'] };

  assert.deepEqual(note('A1: Stop here'), person('stop-development'));
  assert.deepEqual(note('A1: Continue to planning (Recommended)'), person('continue-to-planning'));
  assert.deepEqual(note('A1: Continue to planning'), person('continue-to-planning'), 'the mark is dropped on both sides');
  assert.deepEqual(note('Duration: 11s\nA1: Rework'), person('rework'));
  assert.deepEqual(note(`${OVERWRITTEN}\nDuration: 3s\nA1: Stop here\n`), person('stop-development'));
  assert.deepEqual(note('A1: User Skipped'), nobody);
  assert.deepEqual(note('A1: '), nobody, 'headless, nobody answered');
  assert.deepEqual(note('A1:'), nobody);
  assert.deepEqual(note(''), nobody);
  assert.deepEqual(note('A1: More details'), nobody, 'an offered label the map lacks leaves the question unanswered');
  // Words that match no offered label are the person's own, kept with their line breaks.
  assert.deepEqual(note('A1: Hold it until Monday\nthen continue'), { ...person('Hold it until Monday\nthen continue'), typed: ['decision'] });
});

/** A question set: a multi-select whose labels include one holding `, `, then a single-select. */
const SET = {
  call: { questions: [
    { question: 'Which follow-ups?', options: ['Tests', 'Docs, guides', 'Docs', 'Release notes'], is_multi_select: true },
    { question: 'Which store?', options: ['Disk (Recommended)', 'Memory'], is_multi_select: false },
  ] },
  labels: {
    A1: { question: 'follow-ups', multi: true, labels: { Tests: 'tests', 'Docs, guides': 'docs-guides', Docs: 'docs' } },
    A2: { question: 'store', multi: false, labels: { Disk: 'disk', Memory: 'memory' } },
  },
};

test('agyNote, multi-select and Write-in: the answer split left to right on the longest offered label, values joined with ", ", Write-in text listed in typed', async () => {
  const { agyNote } = await outcomeHook();
  const note = result => agyNote(result, SET.call, SET.labels, at);
  const asked = ['follow-ups', 'store'];

  assert.deepEqual(note('A1: Tests, Docs\nA2: Disk (Recommended)'),
    { outcome: 'person', at, questions: asked, answers: { 'follow-ups': 'tests, docs', store: 'disk' } });
  assert.deepEqual(note('A1: Docs, guides, Tests\nA2: Memory'),
    { outcome: 'person', at, questions: asked, answers: { 'follow-ups': 'docs-guides, tests', store: 'memory' } }, 'the longest label that ends at ", " or the end wins');
  assert.deepEqual(note('A1: Docs, Docs, guides\nA2: Memory'),
    { outcome: 'person', at, questions: asked, answers: { 'follow-ups': 'docs, docs-guides', store: 'memory' } });
  // An offered part the map lacks leaves the whole question unanswered.
  assert.deepEqual(note('A1: Tests, Release notes\nA2: Memory'), { outcome: 'person', at, questions: ['store'], answers: { store: 'memory' } });
  // An answer that does not split is the person's own words.
  assert.deepEqual(note('A1: Tests and a changelog\nA2: User Skipped'),
    { outcome: 'person', at, questions: ['follow-ups'], answers: { 'follow-ups': 'Tests and a changelog' }, typed: ['follow-ups'] });
  assert.deepEqual(note('A1: \nA2: Keep it in a file'),
    { outcome: 'person', at, questions: ['store'], answers: { store: 'Keep it in a file' }, typed: ['store'] });
  assert.deepEqual(note('A1: User Skipped\nA2: '), { outcome: 'none', at, questions: asked });
});
