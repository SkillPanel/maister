import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { freeze, readState, run as runScript, scratch, suspendingEngine, write } from '../helpers.mjs';
import { Refusal, flow, quotedText, scalar } from '../../plugins/maister/lib/canonical.mjs';
import { parse } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state-read.mjs';
import { scanState, unansweredRequests } from '../../plugins/maister/lib/state-scan.mjs';

// The text of a question — the question itself, its why, an option's label and
// description — is whatever a person or a model wrote, and it lands in a file
// another program parses. So it is always quoted, by one function, and reads
// back to the same string: nothing in it is a collection, a number, a comment
// or a second key, to this plugin's reader or to a YAML parser.

const TEXTS = [
  '{name, version}',
  '{name, version} as the key',
  '{a} or {b}',
  '[UI] Rename the button',
  '[a, b]',
  'key: value',
  'tag #1 # not a comment',
  "it's the reviewer's call",
  'say "hi", then: "bye" # done',
  '- a leading dash',
  '? a leading question mark',
  'yes',
  'null',
  '007',
  '1e3',
  '0x1F',
  'C:\\work\\reports',
  'a path ending in a backslash\\',
  ' padded ',
  'two\nlines',
  'a tab\there',
  'zażółć „gęślą” jaźń',
  'next line\u0085 and separators\u2028\u2029',
  '',
];

const plain = value => JSON.parse(JSON.stringify(value));

test('quotedText: any text is one double-quoted line whose only quotes are its delimiters', () => {
  for (const text of TEXTS) {
    const spelled = quotedText(text);
    assert.match(spelled, /^"[^"\n\r\u0085\u2028\u2029]*"$/u, JSON.stringify(text));
    // A JSON string is a YAML double-quoted scalar: the strict reading.
    assert.equal(JSON.parse(spelled), text, JSON.stringify(text));
  }
});

test('quotedText: the engine reader gives the text back, as a value of its own, in a list and in a one-line map', () => {
  for (const text of TEXTS) {
    const spelled = quotedText(text);
    const doc = parse(`question: ${spelled}\nitems:\n  - ${spelled}\noptions:\n  - {id: a, label: ${spelled}, description: ${spelled}, effect: continue}\nanswer: null\n`);
    assert.equal(doc.question, text, JSON.stringify(text));
    assert.equal(doc.items[0], text, JSON.stringify(text));
    assert.deepEqual(plain(doc.options[0]), { id: 'a', label: text, description: text, effect: 'continue' }, JSON.stringify(text));
    assert.equal(doc.answer, null);
  }
});

test('the quoted mode spells every string through quotedText and leaves numbers, booleans and null bare', () => {
  for (const text of TEXTS) assert.equal(scalar(text, 'question', { quoted: true }), quotedText(text));
  assert.equal(scalar('plain', 'x', { quoted: true }), '"plain"');
  assert.equal(scalar(3, 'x', { quoted: true }), '3');
  assert.equal(scalar(false, 'x', { quoted: true }), 'false');
  assert.equal(scalar(null, 'x', { quoted: true }), 'null');
  assert.equal(flow(['a b', 2, { note: '[x]' }], 'x', { quoted: true }), '["a b", 2, {note: "[x]"}]');
});

test('textKeys: an option keeps its id and effect bare and strict, and its text quoted whatever it holds', () => {
  const keys = { textKeys: ['label', 'description', 'suggestions'] };
  assert.equal(
    flow({ id: 'pair', label: '{name, version}', effect: 'continue', description: 'Key by both', recommended: true }, 'options.pair', keys),
    '{id: pair, label: "{name, version}", effect: continue, description: "Key by both", recommended: true}',
  );
  for (const text of TEXTS) {
    const option = { id: 'a', label: text, effect: 'continue', description: text, suggestions: [{ id: 's1', label: text, note: text }], recommended: false };
    const line = flow(option, 'options.a', keys);
    assert.equal(line.includes('\n'), false, JSON.stringify(text));
    assert.deepEqual(plain(parse(`options:\n  - ${line}\n`).options[0]), option, JSON.stringify(text));
  }
  // The keys beside the text are still refused what the one-line form cannot hold.
  assert.throws(() => flow({ id: 'a "b"', label: 'x' }, 'options.a', keys), error => error instanceof Refusal && error.code === 'value-not-flow-safe');
});

test('the strict form passes one whole flow collection through and quotes text that only opens like one', () => {
  for (const collection of ['[a, b]', '{k: v}', '[]', '{}', '{a: [b, c], d: {e: f}}', "{note: 'it''s } here', next: c}", "{note: don't}"]) {
    assert.equal(scalar(collection, 'x'), collection, collection);
  }
  for (const text of ['{name, version} as the key', '{a} or {b}', '[UI] Rename the button', '[a, b] and more', '{open', '[a, b]]']) {
    const spelled = scalar(text, 'x');
    assert.equal(spelled, `"${text}"`, text);
    assert.equal(parse(`label: ${spelled}\noptions:\n  - {id: a, label: ${spelled}}\n`).label, text, text);
    assert.equal(parse(`options:\n  - ${flow({ id: 'a', label: text }, 'options.a')}\n`).options[0].label, text, text);
  }
});

// The one-line reader hands a nested collection back as its text, quotes and
// all, so a collection whose values are quoted is written again as it stood;
// a quote that delimits no value is still what the strict form refuses.
test('the strict form passes a collection of quoted values through, and refuses a quote that delimits no value', () => {
  const refused = text => assert.throws(() => scalar(text, 'x'), error => error instanceof Refusal && error.code === 'value-not-flow-safe', text);
  for (const collection of [
    '["two words", "three more words"]',
    '{why: "the reviewer asked", pages: 3}',
    '[["a b"], {k: ["c d"]}]',
    '["a \\u0022quoted\\u0022 word", bare]',
    '["ends in a backslash\\\\", "b"]',
    '["a" , "b"]',
  ]) {
    assert.equal(scalar(collection, 'x'), collection, collection);
    const entry = flow({ kind: 'task', held: collection, after: 'kept' }, 'nodes.a');
    assert.equal(scanState(`workflow:\n  nodes:\n    a: ${entry}\n`).nodes.a.held, collection, 'the one-line reader hands it back whole');
    assert.equal(scanState(`workflow:\n  nodes:\n    a: ${entry}\n`).nodes.a.after, 'kept', 'and the keys after it');
  }
  assert.deepEqual(parse('held: ["two words", "three more words"]\n').held, ['two words', 'three more words']);
  for (const text of ['[a"b, c]', '["a"b]', '["never closed, b]', '["a\\", b]', '[a "b"]', 'say "hi"', '{k: "v"} and more']) refused(text);
  // A line break is refused whatever holds it.
  refused('["two\nlines"]');
});

// ---------------------------------------------------------------------------
// a request, end to end
// ---------------------------------------------------------------------------

const COCKPIT = { kind: 'cockpit', cwd: '/work', features: ['question-sets'] };
const STAMP = '2026-01-05T09:00:00Z';
const OPTION_TEXT = ['label', 'description', 'suggestions'];

/** Option labels: each awkward on its own. */
const LABELS = ['{name, version}', '{name, version} as the key', '[UI] Rename the button', 'key: value', 'tag #1', "it's", 'say "hi"', '- a leading dash', 'yes', '007', 'C:\\work\\reports'];
const AWKWARD = '{name, version} or [name]: which key # for "it\'s" under C:\\work, - yes or 007?';

/** A set of questions whose every text holds something a plain YAML value cannot. */
function awkwardSet() {
  const option = (label, index) => ({ id: `o${index}`, label, description: `Why ${label} — ${AWKWARD}` });
  return {
    questions: [
      { id: 'cache-key', header: 'Cache key', question: `Key the cache by ${AWKWARD}`, why: `It decides: ${AWKWARD}`, options: LABELS.slice(0, 4).map(option) },
      { id: 'file-name', header: 'File name', question: `- ${AWKWARD}`, why: AWKWARD, options: LABELS.slice(4, 8).map(option) },
      { id: 'flag-word', header: 'Flag word', question: `[flag] ${AWKWARD}`, why: `{why} ${AWKWARD}`, options: LABELS.slice(8).map(option) },
    ],
  };
}

/** A request document as the file lays it out: text quoted, an option on one line, `answer: null` last. */
function laidOut(request) {
  const option = (each, at) => flow(each, at, { textKeys: OPTION_TEXT });
  const lines = [
    `version: ${request.version}`,
    `node: ${request.node}`,
    `kind: ${request.kind}`,
    `asked_at: ${quotedText(STAMP)}`,
    `question: ${quotedText(request.question)}`,
    'context:',
    `  summary: ${quotedText(request.context.summary)}`,
    `  checkpoint: ${flow(request.context.checkpoint, 'context.checkpoint', { quoted: true })}`,
    'options:',
    ...request.options.map(each => `  - ${option(each, `options.${each.id}`)}`),
    `multi_select: ${request.multi_select}`,
    'questions:',
  ];
  for (const entry of request.questions) {
    lines.push(`  - id: ${entry.id}`, `    question: ${quotedText(entry.question)}`, `    multi_select: ${entry.multi_select}`, '    options:');
    for (const each of entry.options) lines.push(`      - ${option(each, `questions.${entry.id}.options.${each.id}`)}`);
  }
  lines.push('answer: null');
  return `${lines.join('\n')}\n`;
}

test('a request whose question, why, labels and descriptions hold braces, brackets, colons, quotes and more reads back exactly, and its answer is accepted', t => {
  const engine = suspendingEngine(t);
  const run = scratch(t);
  freeze(run, { orchestrator: { driver: COCKPIT } });
  write(run, { nodes: { analysis: { status: 'running' } } });
  const set = awkwardSet();
  const patch = path.join(run.dir, '.state-patch.json');

  // The document the verb hands its writer, as `gate-brief --request` prints it.
  fs.writeFileSync(patch, JSON.stringify(set));
  const printed = runScript(engine, ['gate-brief', `--state=${run.state}`, '--node=analysis', '--request', `--patch-file=${patch}`]);
  assert.equal(printed.code, 0, printed.stderr);
  const document = JSON.parse(printed.stdout);

  fs.writeFileSync(patch, JSON.stringify(set));
  const asked = runScript(engine, ['gate-request', `--state=${run.state}`, '--node=analysis', `--patch-file=${patch}`]);
  assert.equal(asked.code, 0, asked.stderr);

  // An edition that carries the request writer has laid the file out itself;
  // the stand-in leaves the document as JSON, so it is laid out here.
  const file = path.join(run.dir, 'gates/analysis.request.yml');
  let standIn = true;
  try {
    JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    standIn = false;
  }
  if (standIn) fs.writeFileSync(file, laidOut(document));

  const text = fs.readFileSync(file, 'utf8');
  for (const line of text.split('\n')) assert.doesNotMatch(line, /^\s*(?:- )?(?:question|summary|label): [^"]/, 'a text value is never bare');
  assert.deepEqual(unansweredRequests(run.dir), ['analysis'], 'the request reads as open');
  const landed = plain(parse(text));
  assert.equal(landed.question, document.question);
  assert.equal(landed.context.summary, document.context.summary);
  assert.deepEqual(landed.options.map(({ id, label, description }) => ({ id, label, description })), document.options.map(({ id, label, description }) => ({ id, label, description })));
  assert.deepEqual(
    landed.questions.map(entry => ({ id: entry.id, question: entry.question, options: entry.options.map(({ id, label, description }) => ({ id, label, description })) })),
    document.questions.map(entry => ({ id: entry.id, question: entry.question, options: entry.options.map(({ id, label, description }) => ({ id, label, description })) })),
  );
  // Every label, description and why is the node's own text, to the character.
  const stated = landed.context.checkpoint.questions;
  assert.deepEqual(stated.map(entry => entry.why), set.questions.map(entry => entry.why));
  assert.deepEqual(stated.map(entry => entry.question), set.questions.map(entry => entry.question));
  assert.deepEqual(landed.questions.flatMap(entry => entry.options.map(each => each.label)), LABELS);
  assert.deepEqual(landed.questions.flatMap(entry => entry.options.map(each => each.description)), set.questions.flatMap(entry => entry.options.map(each => each.description)));

  // The answer, recorded as a driven answer is: the block in the request file,
  // the node running again, the marker cleared, then the writer.
  const answer = { option: 'o0', answers: { 'cache-key': 'o0', 'file-name': 'o2', 'flag-word': 'o1' }, answered_by: 'dana', at: '2026-01-05T09:12:00Z', via: 'cockpit' };
  const block = ['answer:', '  option: o0', '  answers:', '    cache-key: o0', '    file-name: o2', '    flag-word: o1', '  answered_by: dana', '  at: "2026-01-05T09:12:00Z"', '  via: cockpit', ''].join('\n');
  fs.writeFileSync(file, text.replace(/^answer: null\n/m, block));
  fs.writeFileSync(run.state, fs.readFileSync(run.state, 'utf8')
    .replace(/^( {4}analysis: \{.*?)status: suspended/m, '$1status: running')
    .replace(/^( {2}gate_pending: ).*$/m, '$1null'));
  write(run, {});
  write(run, { node_summaries: { analysis: { answer } } });

  const decisions = plain(readState(run).node_summaries.analysis.decisions);
  assert.deepEqual(decisions.map(({ question_id, decision, answer: given, by }) => ({ question_id, decision, answer: given, by })), [
    { question_id: 'cache-key', decision: LABELS[0], answer: LABELS[0], by: 'operator' },
    { question_id: 'file-name', decision: LABELS[6], answer: LABELS[6], by: 'operator' },
    { question_id: 'flag-word', decision: LABELS[9], answer: LABELS[9], by: 'operator' },
  ]);
  assert.deepEqual(decisions.map(item => item.question), set.questions.map(entry => entry.question), 'each decision holds the question as the node wrote it');
});

test('a request is open by the value of its top-level answer: a block beside a stale answer: null line reads answered', t => {
  const run = scratch(t);
  const gates = path.join(run.dir, 'gates');
  fs.mkdirSync(gates, { recursive: true });
  const head = 'version: 1\nnode: NODE\nkind: approval\nasked_at: "2026-01-05T09:00:00Z"\n';
  const block = 'answer:\n  option: continue\n  answered_by: dana\n  at: "2026-01-05T09:05:00Z"\n';
  const requests = {
    'stale-after': `${head}${block}answer: null\n`,
    'stale-before': `${head}answer: null\n${block}`,
    'flow-and-stale': `${head}answer: {option: continue, answered_by: dana}\r\nanswer: null\r\n`,
    'inner-null': `${head}answer:\n  option: continue\n  answer: null\n`,
    'no-answer-key': head,
    bare: `${head}answer: null\n`,
    tilde: `${head}answer: ~ # not yet\n`,
    empty: `${head}answer:\n\nnext: 1\n`,
  };
  for (const [node, text] of Object.entries(requests)) fs.writeFileSync(path.join(gates, `${node}.request.yml`), text.replace('NODE', node));
  assert.deepEqual(unansweredRequests(run.dir).sort(), ['bare', 'empty', 'tilde']);
});
