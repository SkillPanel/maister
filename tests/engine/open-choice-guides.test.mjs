import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE, ENGINE_DIR, run } from '../helpers.mjs';
import { explainLines } from '../../plugins/maister/skills/workflow-engine/scripts/lib/open-choices.mjs';
import { PRINT_MAX } from '../../plugins/maister/skills/workflow-engine/scripts/lib/reference.mjs';

// The engine's guides say how an open product choice works: where it is
// marked, how a checkpoint asks it, how a step that needs an answer asks it,
// and how a driver's picks are folded. What the engine prints and takes is
// held by the verbs' own tests; these hold what the guides promise about it.

const GATES = path.join(ENGINE_DIR, 'references/gates.md');
const IN_NODE = path.join(ENGINE_DIR, 'references/in-node-questions.md');

/** A guide's text with Windows line ends made plain, so a checkout with CRLF reads the same. */
const readText = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

/** A text with its line breaks and runs of spaces folded to single spaces. */
const folded = text => text.replace(/\s+/g, ' ');

/** The characters a `reference` call prints for these sections, after a clean exit. */
function printed(ats) {
  const result = run(ENGINE, ['reference', ...ats.map(at => `--at=${at}`)]);
  assert.equal(result.code, 0, result.stderr);
  return result.stdout;
}

/** Every guide of the engine's skill: its SKILL.md, its references and its workflow guides. */
function guides() {
  const files = [path.join(ENGINE_DIR, 'SKILL.md')];
  for (const dir of ['references', 'workflows']) {
    for (const name of fs.readdirSync(path.join(ENGINE_DIR, dir))) if (name.endsWith('.md')) files.push(path.join(ENGINE_DIR, dir, name));
  }
  return files;
}

test('no guide tells a step to write "you have not yet chosen between"', () => {
  for (const file of guides()) {
    assert.doesNotMatch(readText(file), /you have not yet chosen between/i, path.relative(ENGINE_DIR, file));
  }
});

test('the folding passage keeps the five steps of a driver\'s picks in order, the marker last', () => {
  const text = readText(GATES);
  const start = text.indexOf('**A checkpoint answered with picks.**');
  assert.ok(start >= 0, 'the passage has its heading');
  const end = text.indexOf('\n**', start + 10);
  const passage = text.slice(start, end);
  const steps = [...passage.matchAll(/^(\d)\. (.*(?:\n {3}.*)*)/gm)].map(match => [Number(match[1]), folded(match[2])]);
  assert.deepEqual(steps.map(([n]) => n), [1, 2, 3, 4, 5]);
  const [check, block, summary, line, marker] = steps.map(([, step]) => step);
  assert.match(check, /^\*\*Check:\*\*.*GATE-INVALID/);
  assert.match(block, /in the request file.*in place of its `answer: null`/);
  assert.match(summary, /`node_summaries\.<gate>\.answer`.*quoted/);
  assert.match(line, /`status: pending`.*`attempt` one higher.*`asked_again` one higher.*already `pending`/);
  assert.match(marker, /^`gate_pending: null` last.*re-validation write.*`--next`/);
  // The write after it, and what it prints, are said once, after the five steps.
  const after = folded(passage.slice(passage.indexOf('5. ')));
  assert.match(after, /`explain: <question>`/);
  assert.match(after, /`GATE-ALREADY-ANSWERED`/);
  assert.match(after, /`choices_owed`/);
  assert.match(after, /`attempt` less `asked_again`/);
});

test('the resume section prints under 18,000 characters and the driven batch under 20,000, the other sections inside the cap', () => {
  const resume = printed(['references/gates.md § Driver-suspended mode — resume']);
  assert.ok(resume.length < 18_000, `resume section: ${resume.length}`);
  const batch = printed(['references/gates.md § Driver-suspended mode — the write order', 'references/gates.md § Driver-suspended mode — resume']);
  assert.ok(batch.length < 20_000, `driven batch: ${batch.length}`);
  for (const at of [
    'references/gates.md § Terminal mode — asked and answered in one turn',
    'references/gates.md § The gate-brief forms',
    'references/node-summaries.md § Open product choices',
    'references/in-node-questions.md § A product choice left open',
    'references/writing-state.md § Ending the run — the wrap-up',
    'references/sub-runs.md § The hand-off verb',
  ]) {
    const text = printed([at]);
    assert.ok(text.length < PRINT_MAX - 2000, `${at}: ${text.length}`);
  }
});

test('the sentence a checkpoint\'s question gains is the same in every host\'s passage', () => {
  const text = readText(GATES);
  const sentence = 'A product choice still open is asked first: the brief prints that question in place of the checkpoint\'s, and each answer line says what to record.';
  const blocks = [
    ...[...text.matchAll(/<!-- claude-code -->([\s\S]*?)<!-- \/claude-code -->/g)].map(match => ['claude-code', match[1]]),
    ...[...text.matchAll(/<!-- (copilot|codex|agy|opencode)\n([\s\S]*?)\n-->/g)].map(match => [match[1], match[2]]),
  ].filter(([, body]) => body.includes('**The brief prints the question.**'));
  assert.deepEqual(blocks.map(([host]) => host).sort(), ['agy', 'claude-code', 'codex', 'copilot', 'opencode']);
  for (const [host, body] of blocks) assert.ok(folded(body).includes(sentence), host);
  assert.equal(folded(text).split(sentence).length - 1, 5, 'once in each host\'s passage, nowhere else');
});

test('the in-step rule: a step that needs a choice left open asks it under its name and settles nothing by itself', () => {
  const text = folded(readText(IN_NODE));
  const start = text.indexOf('## A product choice left open');
  assert.ok(start >= 0, 'the rule has its section');
  const next = text.indexOf(' ## ', start + 10);
  const rule = text.slice(start, next < 0 ? undefined : next);
  assert.match(rule, /asks it under its name/);
  assert.match(rule, /`question_id` is the choice's name/);
  assert.match(rule, /the question's own text beside it/);
  assert.match(rule, /settles nothing by itself/);
  assert.match(rule, /takes the marked line out/);
  assert.match(rule, /`chosen:` and `correct:` lines/);
});

test('whoever explains a choice says where the step leans and recommends nothing: the guide and the printed line of a driver\'s request', () => {
  const rule = 'say which way the step leans to and why, or what is missing to lean to one, when the choice says so, and recommend none of your own';
  const text = folded(readText(GATES));
  const passage = text.slice(text.indexOf('**A choice asked first.**'), text.indexOf('When the question comes with no options'));
  assert.ok(passage.includes(rule), passage);
  const lines = explainLines([{ choice: 'choice-a', question: 'Keep it?' }], { target: '--state=s --node=n', patchFile: 'p' });
  assert.equal(lines.length, 2);
  assert.ok(lines[1].includes(rule), lines[1]);
});

test('every answer offered is complete: the choice rule, the question rule and the summary contract each say so', () => {
  const picked = /Picked as written, it can be carried out with no second question/;
  const example = '"until 21:30, then hold it until 9:00", never "a set limit"';
  for (const at of ['references/node-summaries.md § Open product choices', 'references/in-node-questions.md § How a question is asked']) {
    const text = folded(printed([at]));
    assert.match(text, picked, at);
    assert.ok(text.includes(example), at);
    assert.match(text, /the two to four likeliest/, at);
  }
  const contract = folded(readText(path.join(ENGINE_DIR, '..', 'orchestrator-framework', 'references', 'orchestrator-patterns.md')));
  assert.match(contract, /Every way is complete: picked as written, it needs no second question, its details in it/);
  assert.match(contract, /with too many combinations, the two to four likeliest/);
  // What the person's own words leave open is settled once, not asked by habit.
  const asked = folded(printed(['references/in-node-questions.md § How a question is asked']));
  assert.match(asked, /Use the recommended detail, and tell the person which one you used, in your reply and in the document/);
  assert.match(asked, /Ask again only when nothing was recommended, once, and then with complete answers/);
  assert.doesNotMatch(asked, /the safest|changes what people get/);
  assert.match(folded(printed(['references/in-node-questions.md § In-node questions'])), /An answer is recorded once,\*\* under the question that was asked. Never make up an id for a question nobody asked/);
  const opening = folded(printed(['references/in-node-questions.md § In-node questions']));
  assert.match(opening, /For a detail it leaves out, use the recommended one and say which you used, in your reply and in the document. Ask again only when nothing was recommended, once, with complete answers/);
});

test('an earlier open point is sent by its name, and copied word for word into a document: the summary rule, the checkpoint rule and the contract agree', () => {
  const summaries = folded(printed(['references/node-summaries.md § Who settled a decision']));
  assert.match(summaries, /A step that names one still open sends the `point` name `prior-context` prints, also when it words it anew, so a checkpoint shows it once; one whose meaning changed goes without\. A document has only words: it copies `risk` and `change` word for word/);
  assert.doesNotMatch(summaries, /never restated, but for/);
  assert.match(folded(readText(GATES)), /The one item repeated, by its `point`, is an `open` risk still open, or settled later/);
  const contract = folded(readText(path.join(ENGINE_DIR, '..', 'orchestrator-framework', 'references', 'orchestrator-patterns.md')));
  assert.match(contract, /A risk that an earlier phase or a document you were given lists, and that is still open, is copied word for word with its change/);
});

test('an answer settles a choice only under its name or in its words, and no text asks for it a second time', () => {
  const reference = name => folded(readText(path.join(ENGINE_DIR, 'references', name)));
  assert.match(reference('node-summaries.md'), /settles the choice only when it was asked under the choice's name or in its words/);
  const questions = reference('in-node-questions.md');
  assert.match(questions, /a "Yes" to one question never settles another/);
  assert.match(questions, /never record an answer a second time under another name/);
  for (const name of ['node-summaries.md', 'in-node-questions.md', 'writing-state.md']) assert.doesNotMatch(reference(name), /names exactly one of its ways|send it again with `question_id`/, name);
});

test('the rules a step needs at its first question stand in the opening it is told to print, and a step that can be asked writes first', () => {
  const opening = folded(printed(['references/in-node-questions.md § In-node questions']));
  assert.match(opening, /From the first question a step asks/);
  assert.match(opening, /ask it in the marked line's own words and no others, any context in its options, and record those words as its `question`/);
  assert.match(opening, /A document written after you asked uses your question's words/);
  for (const [name, heading] of [['development', 'codebase-analysis'], ['development', 'gap-analysis'], ['performance', 'codebase-analysis'], ['migration', 'current-state-analysis']]) {
    const guide = folded(readText(path.join(ENGINE_DIR, 'workflows', `${name}.md`)));
    const section = guide.slice(guide.indexOf(`## \`${heading}\``));
    const does = section.slice(0, section.indexOf('**Asks.**'));
    assert.match(does, /The write names each choice the (report|analysis) marks and the words to ask it in/, `${name} ${heading}`);
  }
});

test('each guide that says how an answer is written into a document uses the neutral words, with either line ending', () => {
  const root = path.dirname(ENGINE_DIR);
  const rules = [
    ['orchestrator-framework/references/orchestrator-patterns.md', /What a person chose reads "chosen by a person", never "you", "your answer" or a name/],
    ['orchestrator-framework/references/orchestrator-patterns.md', /Credit them with what they said and no more/],
    ['workflow-engine/SKILL.md', /in a document, "chosen by a person"/],
    ['workflow-engine/references/in-node-questions.md', /answer stands under Key Decisions, "— chosen by a person"/],
  ];
  for (const [file, rule] of rules) {
    const text = fs.readFileSync(path.join(root, file), 'utf8').replaceAll('\r\n', '\n');
    for (const words of [text, text.replaceAll('\n', '\r\n')]) assert.match(folded(words), rule, file);
  }
});
