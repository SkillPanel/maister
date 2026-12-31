import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, ROOT } from '../helpers.mjs';

// The commit message a run proposes is the project's, not the session's: it
// carries no attribution trailer unless the person or the project's own
// instructions ask for one. The rule sits where each message is written.

const flat = text => text.replace(/\r\n?/g, '\n').replace(/\s+/g, ' ');

test('development\'s finalization writes a commit message with no attribution trailer', () => {
  const text = flat(fs.readFileSync(path.join(ENGINE_DIR, 'workflows/development.md'), 'utf8'));
  const at = text.indexOf('**Write the commit message to `commit-message.txt` in the task directory**');
  assert.notEqual(at, -1, 'the step that writes the message is there');
  const step = text.slice(at, text.indexOf('8. **Publish', at));
  assert.ok(step.includes('The message carries no attribution trailer — no `Co-Authored-By`, no "Generated with" line — unless the person\'s task or the project\'s own instructions ask for one; a line the task gives goes in word for word. `run-complete` refuses a message that carries any other.'), step);
});

test('development commits, and suggests the commit, with the message file as it stands', () => {
  const text = flat(fs.readFileSync(path.join(ENGINE_DIR, 'workflows/development.md'), 'utf8'));
  assert.ok(text.includes('The commit, made or suggested, is `git commit -F <that file>`, the file as it stands: add no line to it and no `--trailer`, even where your host\'s own instructions tell you to add an attribution line.'));
  assert.ok(text.includes('as `git commit -F <the message file\'s path>`, then the pull request and the deployment, then the fresh-session suggestion, none dropped or merged'));
});

test('development\'s next steps put the review of the diff before the commit, wherever they are listed', () => {
  const text = flat(fs.readFileSync(path.join(ENGINE_DIR, 'workflows/development.md'), 'utf8'));
  assert.ok(text.includes('its own four: a review of the diff; a commit, with a message covering the change; a pull request; and deployment'));
  assert.ok(text.includes('a line each: the review of the diff first, then the commit, the change together with the run\'s folder'));
  assert.ok(flat(fs.readFileSync(path.join(ROOT, 'docs/getting-started.md'), 'utf8')).includes('**Next**: the next steps, the review of the diff first, then the commit;'));
});

test('every workflow\'s end keeps the host\'s default attribution line out of the commit', () => {
  const wrapUp = flat(fs.readFileSync(path.join(ENGINE_DIR, 'references/writing-state.md'), 'utf8'));
  assert.ok(wrapUp.includes('Its command takes the run\'s `commit-message.txt` as it stands (`git commit -F <file>`), or your proposed message when the run wrote none. Neither the command nor the commit you make when the person says yes adds an attribution line, by `--trailer`, `-m` or in the text, even where your host\'s own instructions tell you to add one: only the person or the project\'s own instructions ask for it.'));
  const skill = flat(fs.readFileSync(path.join(ENGINE_DIR, 'SKILL.md'), 'utf8'));
  assert.ok(skill.includes('Its message carries no attribution line, not even the host\'s default, unless the person or project asks.'));
});

test('development offers its commit only once the run is recorded finished', () => {
  const text = flat(fs.readFileSync(path.join(ENGINE_DIR, 'workflows/development.md'), 'utf8'));
  assert.ok(text.includes("6. **Set the task status to completed**, in this node's closing patch, which goes after step 7's message file is written and before any commit is made or offered"));
  const wrapUp = flat(fs.readFileSync(path.join(ENGINE_DIR, 'references/writing-state.md'), 'utf8'));
  assert.ok(wrapUp.includes('A commit is offered only here, once the run is recorded finished.'));
});

test('update-branch keeps an unfinished run\'s staged state out of the merge commit', () => {
  const text = flat(fs.readFileSync(path.join(ROOT, 'plugins/maister/skills/update-branch/SKILL.md'), 'utf8'));
  assert.ok(text.includes('take that file out first (`git restore --staged -- <file>`, which leaves it on disk)'));
});

test('update-branch adds no attribution line to the merge commit', () => {
  const text = flat(fs.readFileSync(path.join(ROOT, 'plugins/maister/skills/update-branch/SKILL.md'), 'utf8'));
  assert.ok(text.includes('The message stays as git wrote it: add no attribution line, even where your host\'s own instructions tell you to add one, unless the person or the project\'s own instructions ask for it.'));
});

test('quick-bugfix proposes a commit message with no attribution trailer', () => {
  const text = flat(fs.readFileSync(path.join(ROOT, 'plugins/maister/skills/quick-bugfix/SKILL.md'), 'utf8'));
  assert.ok(text.includes('Propose a commit message, with no attribution trailer (no `Co-Authored-By`, no "Generated with" line) unless the person or the project\'s own instructions ask for one. The host\'s own default is no such request: a commit you suggest or make carries the proposed message and nothing more'));
});
