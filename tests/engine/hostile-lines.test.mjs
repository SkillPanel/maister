import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, freeze, scratch, verb } from '../helpers.mjs';
import { scalar } from '../../plugins/maister/lib/canonical.mjs';
import { parseDefinition } from '../../plugins/maister/skills/workflow-engine/scripts/lib/definition.mjs';
import { stampOf } from '../../plugins/maister/skills/workflow-engine/scripts/lib/dashboard.mjs';
import { guideRows } from '../../plugins/maister/skills/workflow-engine/scripts/lib/graph.mjs';
import { defaultContinueLine } from '../../plugins/maister/skills/workflow-engine/scripts/lib/workflow-config.mjs';

// A repository's own files can hold a line of thousands of blanks. Reading it
// takes time in line with its length: a pattern that can read one run of blanks
// in two ways takes seconds to minutes at the sizes here, and one that cannot
// takes milliseconds. The limit stands far from both, so a slow machine passes.

const LIMIT_MS = 2000;
const blanks = count => ' '.repeat(count);
/** A line separator, which `.` does not match: the text after it makes a pattern try every other reading. */
const BROKEN = '\u2028y';
const MANY = 100_000;
/** Fewer for the patterns that took cubic time, or a failure would take far longer to show. */
const SOME = 4000;

function within(read) {
  const start = performance.now();
  const result = read();
  const took = performance.now() - start;
  assert.ok(took < LIMIT_MS, `took ${Math.round(took)} ms`);
  return result;
}

const refusal = text => parseDefinition(text, 'odd.yml').errors[0]?.message ?? '';

test('a mapping entry with long runs of blanks round its colon is refused at once', () => {
  assert.match(within(() => refusal(`a${blanks(SOME)}:${blanks(SOME)}x${BROKEN}`)), /is not a "key: value" mapping entry$/);
});

test('a list item after a long run of blanks is refused at once', () => {
  assert.match(within(() => refusal(`list:\n  -${blanks(MANY)}x${BROKEN}`)), /is not a "key: value" mapping entry$/);
});

test('a list item holding a long run of blanks and no colon is read as text at once', () => {
  const item = `b${blanks(MANY)}x`;
  assert.equal(within(() => parseDefinition(`list:\n  - ${item}`, 'odd.yml')).doc.list[0], item);
});

test('a long run of digits that ends in a letter is written as text at once', () => {
  const value = `${'1'.repeat(MANY)}x`;
  assert.equal(within(() => scalar(value)), value);
});

test('a guide line of backticks broken by a line separator opens no fence, at once', () => {
  const rows = within(() => guideRows(`${'`'.repeat(MANY)}${BROKEN}\n## After`));
  assert.deepEqual(rows.map(row => [row.fenced, row.level]), [[false, null], [false, 2]]);
});

test('a checkpoint title with a long run of blanks is quoted at once', () => {
  const title = `Approve${blanks(MANY)}x${BROKEN}`;
  assert.equal(within(() => defaultContinueLine(title)), `"${title}" continued: it ended clean`);
});

test('a work-log heading with a long run of blanks and no dash has no stamp, at once', () => {
  assert.equal(within(() => stampOf(`##${blanks(SOME)}x`)), null);
});

test('a guide heading with a long run of blanks leaves a step\'s brief as it was, at once', t => {
  const run = scratch(t);
  for (const name of ['node-brief.yml', 'node-brief.md']) fs.copyFileSync(path.join(FIXTURES, 'definitions', name), path.join(run.root, name));
  freeze(run, { definition: path.join(run.root, 'node-brief.yml') });
  const brief = () => verb(['node-brief', `--state=${run.state}`, '--node=draft']);
  brief();
  const before = brief();
  assert.match(before.stdout, /^see: .+ § Embedded mode$/m);

  fs.appendFileSync(path.join(run.root, 'node-brief.md'), `\n##${blanks(SOME)}x${BROKEN}\n`);
  const after = within(brief);
  assert.equal(after.code, 0, after.stderr);
  assert.deepEqual(after.stdout.match(/^see: .+$/gm), before.stdout.match(/^see: .+$/gm));
});

test('a state file with long runs of blanks round a colon takes a write as it does with short ones', t => {
  const writeWith = count => {
    const run = scratch(t);
    freeze(run);
    fs.appendFileSync(run.state, `a${blanks(count)}:${blanks(count)}x${BROKEN}\n`);
    const result = within(() => verb(['write-state', `--state=${run.state}`], JSON.stringify({ task: { title: 'Renamed' } })));
    return { code: result.code, title: /^ {2}title: .*$/m.exec(fs.readFileSync(run.state, 'utf8'))?.[0] };
  };
  const short = writeWith(1);
  assert.match(short.title, /Renamed/);
  assert.deepEqual(writeWith(SOME), short);
});

test('ordinary lines keep their reading', () => {
  const doc = text => JSON.parse(JSON.stringify(parseDefinition(text, 'plain.yml').doc));
  assert.deepEqual(doc('"a: b": c'), { 'a: b': 'c' }, 'a colon inside a quoted key');
  assert.deepEqual(doc("'it''s': x"), { "it's": 'x' }, 'a doubled quote inside a key');
  assert.deepEqual(doc('two words  : x'), { 'two words': 'x' }, 'blanks inside a key and before its colon');
  assert.deepEqual(doc('a: x'), { a: 'x' }, 'a key of one letter');
  assert.deepEqual(doc('uses: skill:x y'), { uses: 'skill:x y' }, 'a value with a colon and a blank');
  assert.deepEqual(doc('a:'), { a: null }, 'a key with no value');
  assert.deepEqual(doc('a:\u00a0x'), { a: 'x' }, 'a no-break space after the colon');
  assert.match(refusal('a:b'), /is not a "key: value" mapping entry$/, 'no blank after the colon');
  assert.deepEqual(doc('l:\n  - "The work: add it"'), { l: ['The work: add it'] }, 'a colon inside a quoted item');
  assert.deepEqual(doc('l:\n  - k : v\n    m: n'), { l: [{ k: 'v', m: 'n' }] }, 'a mapping opened on the dash');
});
