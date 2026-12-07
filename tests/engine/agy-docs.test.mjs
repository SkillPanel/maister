import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { ROOT } from '../helpers.mjs';

// The Antigravity CLI's user docs and the repository guidance around them.
// Each check reads the files of this repository as they are; nothing is built.

// A Windows checkout gives the markdown CRLF; the sections are read line by line.
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

/** The `## ` headings of a markdown text, in order. */
function headings(text) {
  return text.split('\n').filter(line => /^## /.test(line)).map(line => line.slice(3).trim());
}

/** The text under one `## ` heading, up to the next `## ` heading. */
function section(text, heading) {
  const lines = text.split('\n');
  const start = lines.findIndex(line => line === `## ${heading}`);
  if (start < 0) return '';
  const next = lines.findIndex((line, i) => i > start && /^## /.test(line));
  return lines.slice(start, next < 0 ? undefined : next).join('\n');
}

/** The text under one `### ` heading, up to the next heading of either level. */
function subsection(text, heading) {
  const lines = text.split('\n');
  const start = lines.findIndex(line => line === `### ${heading}`);
  if (start < 0) return '';
  const next = lines.findIndex((line, i) => i > start && /^##/.test(line));
  return lines.slice(start, next < 0 ? undefined : next).join('\n');
}

// The eleven sections of the spec's Docs list, in its order.
const SECTIONS = [
  'Install',
  'First run',
  'Running workflows',
  'Answering questions',
  'Permissions and the guard',
  'Models',
  'What a user loses against Claude Code',
  'For programs that start sessions',
  'Extending',
  'Troubleshooting',
  'The CLI version tried',
];

test('docs/agy.md names 1.5.25 in its requirements and in a section of its own, in the spec order', () => {
  const doc = read('docs/agy.md');
  assert.deepEqual(headings(doc), SECTIONS);
  assert.match(subsection(doc, 'Requirements'), /1\.5\.25/);
  assert.match(section(doc, 'The CLI version tried'), /1\.5\.25/);
});

test('README.md and docs/README.md link docs/agy.md, and README.md holds the install line for both channels', () => {
  assert.ok(read('README.md').includes('](docs/agy.md)'), 'README.md links docs/agy.md');
  assert.ok(read('docs/README.md').includes('](agy.md)'), 'docs/README.md links agy.md');
  const readme = read('README.md');
  for (const channel of ['stable', 'beta']) {
    assert.ok(
      readme.includes(`agy plugin install https://github.com/SkillPanel/maister/tree/dist/${channel}/agy`),
      `README.md holds the ${channel} install line`,
    );
  }
});

// What a page for users must never carry: an issue reference, a trial id, a
// time prediction, a paid-edition name, or attribution to an assistant.
const FORBIDDEN = [
  [/(?<![\w&/])#\d+/, 'an issue reference (#<number>)'],
  [/\btrial[ -]?(?:id|#|\d)/i, 'a trial id'],
  [/\b\d+\s*(?:–|-|to)\s*\d+\s*(?:seconds?|minutes?|mins?|hours?)\b|\busually (?:takes|runs)\b/i, 'a time prediction'],
  [/\bpro edition\b|\bpro plugin\b|\bcockpit\b/i, 'a paid-edition name'],
  [/co-authored-by|generated with|claude\.ai|anthropic|🤖/i, 'attribution'],
];

test('docs/agy.md and platforms/agy/README.md carry no issue reference, trial id, time prediction, paid-edition name or attribution', () => {
  for (const file of ['docs/agy.md', 'platforms/agy/README.md']) {
    const text = read(file);
    for (const [pattern, what] of FORBIDDEN) {
      const match = text.match(pattern);
      assert.equal(match, null, `${file} carries ${what}: ${match && match[0]}`);
    }
  }
});

// Each item of the spec's "What a user loses against Claude Code", as a phrase
// the section must carry.
const LOSSES = [
  ['the run status in the terminal', 'run status'],
  ['the post-compaction and resume reminders', 'compaction'],
  ['no guard exemption', 'exemption'],
  ['no page fetch inside subagents', 'page fetch'],
  ['no browser inside subagents', 'browser inside subagents'],
  ['no plan-mode tool', 'plan-mode'],
  ['internal skills listed in the menu, marked', 'internal skills'],
  ['no effort setting', 'effort setting'],
  ['nesting two levels', 'two levels'],
  ['question options without previews', 'preview'],
  ['answers on the session\'s word', 'session\'s word'],
  ['a CLI that updates itself', 'updates itself'],
  ['no 2.x build', '2.x build'],
];

test('docs/agy.md lists every item of the spec\'s "What a user loses against Claude Code"', () => {
  const body = section(read('docs/agy.md'), 'What a user loses against Claude Code').toLowerCase();
  assert.ok(body.length > 0, 'the section exists');
  for (const [item, phrase] of LOSSES) {
    assert.ok(body.includes(phrase.toLowerCase()), `the section lists ${item}`);
  }
});

test('CLAUDE.md carries the gate-rule sentence byte-identical, and the group-list lint passes over docs/', () => {
  // The sentence is the Makefile's `full` value, with its shell quoting undone.
  const makefile = read('Makefile');
  const match = makefile.match(/^\s*@?full='(.*)'; \\$/m);
  assert.ok(match, 'the Makefile holds the gate-rule sentence');
  const sentence = match[1].split('\'\\\'\'').join('\'');
  assert.ok(sentence.startsWith('when `orchestrator.driver.kind`'), 'the sentence was read whole');
  const claude = read('CLAUDE.md');
  assert.equal(claude.split(sentence).length - 1, 1, 'CLAUDE.md carries the full sentence once');

  const lint = spawnSync(process.execPath, [path.join(ROOT, 'tests/group-list-lint.mjs'), `--root=${ROOT}`], { encoding: 'utf8' });
  assert.equal(lint.status, 0, `group-list lint failed:\n${lint.stdout}${lint.stderr}`);
});
