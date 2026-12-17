import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, ROOT } from '../helpers.mjs';

// What a step writes for a person — its headline, its summary, the sentence
// that leads a decision or a risk — names a thing by what it is: never by its
// file, never by a term the workflow uses for its own parts. The rule is
// written once, where a step's summary is described; the delivery scope has
// its plain words where its shape is described, and no built-in guide hands a
// step a file name to put in its summary.

const PLUGIN = path.join(ROOT, 'plugins/maister');
const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n');
const flat = text => text.replace(/\s+/g, ' ');

/** One `## <title>` section of a markdown file, up to the next `## `. */
function section(text, title) {
  const at = text.indexOf(`\n## ${title}\n`);
  assert.notEqual(at, -1, `the section ${title} is there`);
  const end = text.indexOf('\n## ', at + 1);
  return text.slice(at, end === -1 ? text.length : end);
}

/** The **Summary.** paragraph of one step of a workflow guide, on one line. */
function summaryOf(guide, step) {
  const body = section(read(path.join(ENGINE_DIR, 'workflows', guide)), `\`${step}\``);
  const at = body.indexOf('\n**Summary.**');
  assert.notEqual(at, -1, `${guide} § ${step} has a Summary paragraph`);
  const end = body.indexOf('\n\n', at + 1);
  return flat(body.slice(at, end === -1 ? body.length : end)).trim();
}

function markdownUnder(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : markdownUnder(full);
    return entry.name.endsWith('.md') ? [full] : [];
  });
}

const RULE = '`headline`, `summary` and the lead sentence of a decision or a risk name a thing by what it is to the reader and what it holds, never by its file path or file name, and never by a term the workflow uses for its own parts or files';
const SUMMARIES = path.join(ENGINE_DIR, 'references/node-summaries.md');
const POINTER = "`references/node-summaries.md` § *In the words of the reader*";

test('a summary names a thing by what it is, never by its file or the workflow\'s own term', () => {
  const rule = flat(section(read(SUMMARIES), "In the words of the reader"));
  assert.ok(rule.includes('**A thing is named by what it is, never by where it is kept.**'), rule);
  assert.ok(rule.includes(RULE), rule);
  assert.ok(rule.includes('("The delivery scope lists the two repositories this change touches" — not "The scope is outputs/delivery-scope.yml"; "The four planning files are ready" — not "All four hand-over files are present")'), rule);
  assert.ok(rule.includes('The files a reader may open are what `artifacts` and the checkpoint\'s Review list are for.'), rule);
});

test('the rule keeps a path the reader acts on, after the thing is named', () => {
  const rule = flat(section(read(SUMMARIES), "In the words of the reader"));
  assert.ok(rule.includes('A path keeps its place only as something the reader acts on, after the thing it belongs to is named: the page a step\'s guide has its headline say to open, the file a `change` says to edit, the place in the code a risk\'s later sentences give.'), rule);
  // The places that ask for a path still do, and the rule above leaves them be.
  assert.match(summaryOf('development.md', 'ui-mockups'), /cannot carry the path, so the brief does/);
  assert.match(summaryOf('product-design.md', 'screens'), /since the gate question cannot carry the path/);
});

test('the mockup headlines name the version and what it holds, and the page to open comes after', () => {
  // The studio's own step: the version and what it holds, then the page, by a path that reads from the project root.
  const studio = summaryOf('mockup-studio.md', 'turn');
  assert.ok(studio.includes('The headline names the version and what it holds, then the page to open:'), studio);
  const examples = [...studio.matchAll(/"(v\d{3} [^"]*)"/g)].map(match => match[1]);
  assert.equal(examples.length, 2, 'a screens version and a written one');
  for (const example of examples) {
    const [thing, open] = example.split('; open ');
    assert.match(thing, /^v\d{3} of the mockups — /, example);
    assert.doesNotMatch(thing, /[\/]|\.html|analysis/, `no folder and no file before what to open: ${example}`);
    assert.match(open, /^\.maister\/tasks\/mockup-studio\/[a-z0-9-]+\/analysis\/mockups\/versions\/v\d{3}\/index\.html$/, example);
  }
  assert.ok(studio.includes('The page is the turn\'s `gallery` under its `task_path`, so the path reads from the project root.'), studio);
  assert.ok(studio.includes(`the engine's ${POINTER} holds the rule`), 'the guide points at the rule');

  // The skill's close, the same order.
  const skill = flat(read(path.join(PLUGIN, 'skills/mockup-studio/SKILL.md')));
  const close = skill.slice(skill.indexOf('**The closing message**'), skill.indexOf('A close names the grounding pack'));
  assert.ok(close.includes('opens with the version and what it holds: how many screens, and which changed, by their titles'), close);
  assert.ok(close.includes('Then come the notes, and only then the page to open, by its path from the project root'), close);
  assert.ok(close.includes(`The folder is never what the message opens with: the workflow engine's ${POINTER} holds the rule.`), close);

  // The steps of the other workflows that draw: each headline example names its thing before "open".
  for (const [guide, step] of [['development.md', 'ui-mockups'], ['product-design.md', 'sketches'], ['product-design.md', 'screens']]) {
    const summary = summaryOf(guide, step);
    const example = /\("(v\d{3}[^"]*)"\)/.exec(summary);
    assert.ok(example, `${guide} § ${step} gives a headline example`);
    const [thing, open] = example[1].split('; open ');
    assert.doesNotMatch(thing, /[\/]|\.html/, `${guide} § ${step}: ${example[1]}`);
    assert.match(open, /versions\/v\d{3}\/index\.html$/, `${guide} § ${step} still says what to open`);
  }
  assert.ok(summaryOf('product-design.md', 'sketches').includes('The `headline` names the version and what it holds, then the page to open, the gallery or the ASCII document'));
  const direction = summaryOf('product-design.md', 'convergence');
  assert.ok(direction.includes(`Where \`summary\` speaks of the sketches it names them by the options they draw, as engine ${POINTER} has every thing named; the page to open is in \`artifacts\`.`), direction);
});

test('the rule is written once', () => {
  const holders = markdownUnder(PLUGIN)
    .filter(file => flat(read(file)).includes('never by its file path or file name'))
    .map(file => path.relative(PLUGIN, file).split(path.sep).join('/'));
  assert.deepEqual(holders, ['skills/workflow-engine/references/node-summaries.md']);
});

test('the delivery scope reference gives the words a summary uses for the scope', () => {
  const reference = read(path.join(PLUGIN, 'skills/product-design/references/delivery-scope.md'));
  const words = flat(section(reference, 'In a summary'));
  assert.ok(words.includes('it says what the scope lists and what it was written from: "The delivery scope lists the two repositories this change touches, `api` before `web`, written from what the design agreed; `mobile` is left out."'), words);
  assert.ok(words.includes('To the reader a member is a repository, and a scope with one member is "this repository alone".'), words);
  assert.ok(words.includes('The file\'s path and the word "member" stay out of that sentence'), words);
  assert.ok(words.includes(`the workflow engine's ${POINTER}`), 'the reference points at the rule');
});

test('product design\'s brief step summarises the delivery scope in those words', () => {
  const summary = summaryOf('product-design.md', 'brief');
  assert.ok(summary.includes('it gives the delivery scope in a sentence, what it lists and what it was written from, never its file — *"The delivery scope lists the two repositories this change touches, `api` before `web`, written from what the design agreed; `mobile` is left out"*'), summary);
  assert.doesNotMatch(summary, /members in scope/);
  assert.doesNotMatch(summary, /delivery-scope\.yml/);
});

test('no built-in guide hands a step a file name to put in its summary', () => {
  const docs = summaryOf('development.md', 'user-docs');
  assert.ok(docs.includes('In `summary`, the flows it covers and whether its screenshots were reused or captured fresh; the guide\'s file is in `artifacts`, never in the sentence.'), docs);

  const failing = summaryOf('development.md', 'tdd-red');
  assert.ok(failing.includes('In `summary`, what the test checks and how it fails, tied to the defect, then its file and the command.'), failing);

  const migration = flat(read(path.join(ENGINE_DIR, 'workflows/migration.md')));
  assert.ok(migration.includes('"Stop here" writes a `stop` risk that opens with the issue and names the rollback plan after it, with its path, `analysis/rollback-plan.md`.'));
  assert.ok(migration.includes('the `stop` risk names the issue and the rollback plan, as "Stop here" does.'));
  assert.ok(migration.includes('"Stop and roll back" writes a `stop` risk as "Stop here" does;'));
  assert.equal(migration.split('`analysis/rollback-plan.md`').length - 1, 1, 'the path is given once, where the risk is written');

  for (const guide of fs.readdirSync(path.join(ENGINE_DIR, 'workflows')).filter(name => name.endsWith('.md'))) {
    const text = read(path.join(ENGINE_DIR, 'workflows', guide));
    for (const paragraph of text.split('\n\n').filter(block => block.startsWith('**Summary.**'))) {
      assert.doesNotMatch(flat(paragraph), /In `summary`, the [a-z' ]*(?:path|file)\b/, `${guide}: ${flat(paragraph).slice(0, 80)}`);
    }
  }
});
