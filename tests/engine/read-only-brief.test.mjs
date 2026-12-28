import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, freezePatch, readState, scratch, verb } from '../helpers.mjs';

// `node-brief` starts the step it describes and `gate-brief` writes the panel
// beside the state. With `--read-only` both print the same and leave the
// project as it was: no file changed, no file or folder made, a lock's included.

const LOOKED = 'read only: nothing was recorded and no step was started; a session that runs this step calls node-brief without the flag';
const SESSION = { CLAUDE_CODE_SESSION_ID: 'session-looking' };

const call = (args, code = 0, stdin) => {
  const result = verb(args, stdin, SESSION);
  assert.equal(result.code, code, `${result.stderr}${result.stdout}`);
  return result;
};
const lands = (run, patch) => call(['write-state', `--state=${run.state}`], 0, patch);

/** Everything under the run's project: each folder, and each file with its bytes and the time it was last written. */
function everything(run) {
  return Object.fromEntries(fs.readdirSync(run.root, { recursive: true, withFileTypes: true }).map(entry => {
    const file = path.join(entry.parentPath ?? entry.path, entry.name);
    return [path.relative(run.root, file), entry.isDirectory() ? 'folder' : `${fs.statSync(file).mtimeMs} ${fs.readFileSync(file, 'base64')}`];
  }));
}

/** What a read-only call prints; the project must be the same before and after it. */
function looked(run, args, code = 0) {
  const before = everything(run);
  const result = call([args[0], `--state=${run.state}`, ...args.slice(1), '--read-only'], code);
  assert.deepEqual(everything(run), before, args.join(' '));
  return result.stdout;
}

/** A run of the review loop, frozen, its first step not started. `config` is the project's own. */
function started(t, config = null) {
  const run = scratch(t);
  if (config !== null) {
    fs.mkdirSync(path.join(run.root, '.maister'), { recursive: true });
    fs.writeFileSync(path.join(run.root, '.maister', 'config.yml'), config);
  }
  lands(run, freezePatch({ definition: path.join(FIXTURES, 'definitions', 'revise.yml') }).patch);
  return run;
}

/** The same run with its first checkpoint due. */
function due(t, config = null) {
  const run = started(t, config);
  lands(run, { nodes: { draft: { status: 'completed' }, figures: { status: 'completed' } }, node_summaries: { draft: { summary: 'Drafted.' } } });
  lands(run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.' } } });
  return run;
}

test('a ready step read with --read-only is not started, and the next plain brief starts it and prints its conventions whole', t => {
  const run = started(t);
  const text = looked(run, ['node-brief', '--node=draft']);
  assert.equal(text.split('\n')[0], LOOKED);
  assert.doesNotMatch(text, /^started:/m);
  assert.equal(readState(run).workflow.nodes.draft.status, 'pending');
  const plain = call(['node-brief', `--state=${run.state}`, '--node=draft']).stdout;
  assert.match(plain, /^started:/m);
  assert.equal(readState(run).workflow.nodes.draft.status, 'running');
  const rest = brief => brief.split('\n').filter(line => line !== LOOKED && !line.startsWith('started:'));
  assert.deepEqual(rest(text), rest(plain), 'nothing but the start differs, the convention rows whole in both');
});

test('a due checkpoint keeps its call instead of the question, and nothing is handed over', t => {
  const run = due(t);
  const text = looked(run, ['node-brief', '--node=review-approval']);
  assert.match(text, /^ask it: /m);
  assert.doesNotMatch(text, /^question:/m);
});

test('a checkpoint that would pass by itself says so and stays open', t => {
  const run = due(t, 'workflows:\n  review-loop:\n    auto_continue: [review-approval]\n');
  const text = looked(run, ['node-brief', '--node=review-approval']);
  assert.match(text, /^would pass by itself: review-approval — publish-draft; nothing was recorded$/m);
  assert.equal(readState(run).workflow.nodes['review-approval'].status, 'pending');
  assert.match(call(['node-brief', `--state=${run.state}`, '--node=review-approval']).stdout, /^decided: review-approval — publish-draft/m);
});

test('a finished run is left as it was', t => {
  const run = due(t);
  const ended = Object.fromEntries(Object.keys(readState(run).workflow.nodes).filter(id => readState(run).workflow.nodes[id].status === 'pending').map(id => [id, { status: 'skipped' }]));
  lands(run, { task: { status: 'completed' }, nodes: ended });
  for (const node of ['draft', 'publish']) assert.equal(looked(run, ['node-brief', `--node=${node}`]).split('\n')[0], LOOKED);
});

test('every form of gate-brief that only prints prints the same with --read-only and writes nothing', t => {
  const run = due(t);
  for (const form of [[], ['--json'], ['--checkpoint'], ['--request'], ['--oneline'], ['--details']]) {
    const text = looked(run, ['gate-brief', '--node=review-approval', ...form]);
    assert.equal(text, call(['gate-brief', `--state=${run.state}`, '--node=review-approval', ...form]).stdout, form.join(' '));
  }
  assert.ok(fs.existsSync(path.join(path.dirname(run.state), 'display', 'next.json')), 'the plain call wrote the panel');
});

test('--read-only is refused beside --ask and --patch-file, which record the question or use up the file', t => {
  const run = due(t);
  looked(run, ['gate-brief', '--node=review-approval', '--ask', '--picker=rich'], 2);
  const file = path.join(path.dirname(run.state), '.patch.json');
  fs.writeFileSync(file, '{}');
  looked(run, ['gate-brief', '--node=review', '--request', `--patch-file=${file}`], 2);
});
