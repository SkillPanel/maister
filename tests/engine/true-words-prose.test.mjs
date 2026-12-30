import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ROOT } from '../helpers.mjs';

// What a session is told to say of its own work, where only its words say it:
// a checkpoint prints a headline after "Done:", so a plan is told as a plan,
// and nothing is called closed while a risk is still open.

const flat = file => fs.readFileSync(path.join(ROOT, 'plugins/maister', file), 'utf8').replace(/\s+/g, ' ');
const guide = name => flat(`skills/workflow-engine/workflows/${name}.md`);
const count = (text, words) => text.split(words).length - 1;

test('the specification\'s checkpoint never says nothing is open beside an open risk', () => {
  for (const name of ['development', 'performance']) {
    assert.equal(count(guide(name), "What is left counts the audit's findings alone. While the specification's entry holds an `open` risk, neither the `headline` nor the reason of `recommends` says that nothing is open or left."), 1, name);
  }
});

test('a plan\'s headline opens with "The plan", since nothing is built yet', () => {
  assert.ok(guide('development').includes('The `headline` opens with "The plan" and says what it will build, since it is shown after "Done:" and nothing is built yet'));
  assert.ok(guide('development').includes('("The plan lets readers renew a loan once, at the desk or on their page")'));
  assert.ok(guide('performance').includes('The `headline` opens with "The plan" and says what it will make faster'));
  assert.ok(guide('migration').includes('A `headline` that opens with "The plan" and says what it will move'));
  assert.ok(flat('agents/implementation-planner.md').includes('opens with "The plan" and says what it will build or change'));
});

test('the closing headline keeps "no open issues" to the check\'s findings', () => {
  for (const name of ['development', 'performance', 'migration']) {
    assert.equal(count(guide(name), 'The `headline` says "no open issues" only of the check\'s findings, in words that say so ("the check left no issue open"), never of the run while a risk is still open.'), 1, name);
  }
});

test('setup and its update both end with the sentence on a new session, with no number and no time', () => {
  const init = flat('skills/init/SKILL.md');
  const sentence = 'Start your next piece of work in a new session: it costs less than going on in this one, which sends everything init read again with every call.';
  assert.equal(count(init, sentence), 1);
  assert.doesNotMatch(sentence, /\d|minute|hour/);
  assert.equal(count(init, 'End with the closing line below'), 2, 'a first setup and an update');
});
