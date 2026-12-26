import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, freeze, readState, run as runScript, scratch, variantRoot, verb, delegating, write as writeState } from '../helpers.mjs';
import { flow } from '../../plugins/maister/lib/canonical.mjs';
import { QUESTION_LINE, REST_NOTE, askText, gateTarget, printedAsk, recordAsk } from '../../plugins/maister/skills/workflow-engine/scripts/lib/ask-record.mjs';
import { QUESTION_MAX, detailsPicker, richPicker } from '../../plugins/maister/skills/workflow-engine/scripts/lib/checkpoint.mjs';
import { foldedAsk } from '../../plugins/maister/skills/workflow-engine/scripts/lib/node-brief.mjs';

// `gate-brief --ask` hands a labels-only question tool its call and nothing
// else: a session handed the call beside the parts it is built from rebuilt it
// from the parts, and the user saw bare option ids. Each test reads the whole
// stdout as the call, so a stray key or a second copy of the options fails it.

const write = (run, patch) => writeState(run, delegating(patch));

const DEVELOPMENT = path.join(ENGINE_DIR, 'workflows/development.yml');
const CALL_KEYS = ['message', 'requestedSchema'];

/** A development run waiting at the specification gate after the audit, the audit recommending planning. */
function atSpecGate(t) {
  const run = scratch(t);
  const graph = freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Tag the notes' } });
  const nodes = {};
  for (const node of graph.nodes) {
    if (node.id === 'specification-approval') break;
    nodes[node.id] = { status: 'completed' };
  }
  write(run, {
    nodes,
    node_summaries: {
      specification: {
        summary: 'The spec is written.',
        risks: [{ risk: 'Tags are assumed lowercase', tag: 'open', change: 'Fold tag case on input' }, { risk: 'No migration is assumed', tag: 'open', change: 'Backfill old notes' }],
      },
      'spec-audit': {
        summary: 'The audit passes the spec.',
        recommends: { option: 'continue-to-planning', reason: 'The audit left nothing that blocks a plan' },
      },
    },
  });
  return run;
}

/** A development run whose verification-options node is running, so it may ask its set. */
function asking(t) {
  const run = scratch(t);
  const graph = freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Tag the notes' } });
  const nodes = {};
  for (const node of graph.nodes) {
    if (node.id === 'verification-options') break;
    nodes[node.id] = { status: 'completed' };
  }
  write(run, { nodes });
  write(run, { nodes: { 'verification-options': { status: 'running' } } });
  return run;
}

const brief = (run, node, ...flags) => verb(['gate-brief', `--state=${run.state}`, `--node=${node}`, ...flags]);

function callOf(result) {
  assert.equal(result.code, 0, result.stderr);
  const call = JSON.parse(result.stdout);
  assert.deepEqual(Object.keys(call), CALL_KEYS, 'the whole output is the call: a message and a form, nothing beside them');
  return call;
}

test('ask: a gate prints its call alone — the plain profile\'s form, every choice titled, the recommended one marked, More details last', t => {
  const run = atSpecGate(t);
  const call = callOf(brief(run, 'specification-approval', '--ask'));
  const json = JSON.parse(brief(run, 'specification-approval', '--json', '--picker=plain').stdout);
  assert.deepEqual(call, json.form, 'the same call the JSON form carries');
  // Control: the JSON form carries the parts beside the call, which --ask never prints.
  assert.ok(Object.hasOwn(json, 'options') && Object.hasOwn(json, 'question'));
  const decision = call.requestedSchema.properties.decision;
  assert.equal(decision.enum, undefined, 'never a bare list of ids');
  assert.deepEqual(decision.oneOf.map(choice => choice.const), ['continue-to-planning', 'revise-specification', 'stop-development', 'more-details']);
  assert.ok(decision.oneOf.every(choice => typeof choice.title === 'string' && choice.title !== choice.const), 'every choice has a title of its own');
  assert.match(decision.oneOf[0].title, /\(Recommended\)$/);
  assert.equal(decision.default, 'continue-to-planning');
  assert.equal(call.message.split('\n').at(-1), 'Approve specification?', 'the ask is the message\'s last line');
});

test('ask --note: a chosen revise\'s note question is a call of one property, the suggestions to pick from, none recommended', t => {
  const run = atSpecGate(t);
  const call = callOf(brief(run, 'specification-approval', '--ask', '--note=revise-specification'));
  assert.match(call.message, /^What should change\?/);
  const note = call.requestedSchema.properties.note;
  assert.equal(note.type, 'array');
  assert.deepEqual(note.items.anyOf.map(choice => choice.const), note.items.anyOf.map(choice => choice.title), 'each suggestion is its own note');
  assert.equal(note.items.anyOf.length, 2);
  assert.equal(note.default, undefined, 'no suggestion is chosen in advance');
  assert.deepEqual(call.requestedSchema.required, ['note']);
});

test('ask --note: an option that is not a revise is refused, naming the revises, exit 1', t => {
  const run = atSpecGate(t);
  const refused = brief(run, 'specification-approval', '--ask', '--note=stop-development');
  assert.equal(refused.code, 1);
  assert.equal(refused.stdout, '');
  assert.match(refused.stderr, /^gate-brief-note-not-revise: .*\(revise-specification\)/);
});

test('ask --details: the full brief as text, the same the JSON form carries as more_details', t => {
  const run = atSpecGate(t);
  const details = brief(run, 'specification-approval', '--ask', '--details');
  assert.equal(details.code, 0, details.stderr);
  const json = JSON.parse(brief(run, 'specification-approval', '--json', '--picker=plain').stdout);
  assert.equal(details.stdout.trimEnd(), json.more_details.trimEnd());
});

test('ask: --note takes --ask, and --note and --details are not taken together — exit 2', t => {
  const run = atSpecGate(t);
  for (const flags of [['--note=revise-specification'], ['--ask', '--note=revise-specification', '--details']]) {
    const result = brief(run, 'specification-approval', ...flags);
    assert.equal(result.code, 2, flags.join(' '));
    assert.match(result.stderr, /^usage:|gate-brief/m, flags.join(' '));
  }
  const alone = brief(run, 'specification-approval', '--note=revise-specification');
  assert.match(alone.stderr, /^usage: gate-brief takes --note only with --ask, and --details alone or with --ask: /m);
});

test('details alone: the full brief as plain text, recomputed from the state, no record written and no note retired', t => {
  const run = atSpecGate(t);
  const note = path.join(run.dir, '.ask.result.json');
  fs.writeFileSync(note, '{"outcome":"person"}\n');
  const alone = brief(run, 'specification-approval', '--details');
  assert.equal(alone.code, 0, alone.stderr);
  const asked = brief(run, 'specification-approval', '--ask', '--details');
  assert.equal(asked.code, 0, asked.stderr);
  assert.equal(alone.stdout, asked.stdout, '--details alone prints what --ask --details prints');
  const json = JSON.parse(brief(run, 'specification-approval', '--json', '--picker=plain').stdout);
  assert.equal(alone.stdout.trimEnd(), json.more_details.trimEnd());
  assert.equal(fs.existsSync(path.join(run.dir, '.ask.json')), false, 'no record');
  assert.equal(fs.existsSync(note), true, 'the note stays');
  assert.equal(fs.existsSync(path.join(run.dir, '.ask.result.used.json')), false);
});

test('details alone: with --json, --oneline, --checkpoint or --request it is a usage error', t => {
  const run = atSpecGate(t);
  for (const form of ['--json', '--oneline', '--checkpoint', '--request']) {
    const result = brief(run, 'specification-approval', '--details', form);
    assert.equal(result.code, 2, form);
    assert.equal(result.stdout, '', form);
    assert.match(result.stderr, /^usage: gate-brief takes --note only with --ask, and --details alone or with --ask: /m, form);
  }
});

test('ask-record: printCall records the printed bytes through the module, and retires the note on the Copilot build only', t => {
  const call = { message: 'Pick one', requestedSchema: { type: 'object', properties: {} } };
  assert.equal(askText(call), `${JSON.stringify(call, null, 2)}\n`);

  const copilotRun = atSpecGate(t);
  const claudeRun = atSpecGate(t);
  const note = dir => path.join(dir, '.ask.result.json');
  const used = dir => path.join(dir, '.ask.result.used.json');
  fs.writeFileSync(note(copilotRun.dir), '{"outcome":"person"}\n');
  fs.writeFileSync(note(claudeRun.dir), '{"outcome":"person"}\n');

  const source = brief(claudeRun, 'specification-approval', '--ask');
  assert.equal(source.code, 0, source.stderr);
  assert.equal(fs.readFileSync(recordOf(claudeRun), 'utf8'), source.stdout, 'the record is the printed block');
  assert.equal(fs.existsSync(note(claudeRun.dir)), true, 'the source build keeps the note');
  assert.equal(fs.existsSync(used(claudeRun.dir)), false);

  const variant = runScript(path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs'), ['gate-brief', `--state=${copilotRun.state}`, '--node=specification-approval', '--ask']);
  assert.equal(variant.code, 0, variant.stderr);
  const recorded = fs.readFileSync(recordOf(copilotRun), 'utf8');
  assert.equal(variant.stdout, `${QUESTION_LINE.copilot}\n\n${recorded}`, 'the Copilot build prints its question line, a blank line and the call');
  assert.equal(recorded, `${JSON.stringify(JSON.parse(recorded), null, 2)}\n`, 'the record is the two-space JSON plus one newline, without the line');
  assert.equal(recorded, source.stdout, 'the call is the one the source build prints alone');
  assert.equal(fs.existsSync(note(copilotRun.dir)), false, 'the Copilot build retires the note');
  assert.equal(fs.existsSync(used(copilotRun.dir)), true);

  // The module called in-process: the same bytes, the note retired for a named host.
  fs.writeFileSync(note(claudeRun.dir), '{"outcome":"person"}\n');
  const text = recordAsk({ runDir: claudeRun.dir, call, host: 'copilot' });
  assert.equal(text, askText(call));
  assert.equal(fs.readFileSync(recordOf(claudeRun), 'utf8'), text);
  assert.equal(fs.existsSync(note(claudeRun.dir)), false);
});

/** The user-guide question as the node writes it: a single choice, the recommended one with its reason. */
const USER_GUIDE = {
  questions: [{
    id: 'user-docs',
    header: 'User guide',
    question: 'Write an end-user guide for this change?',
    why: 'Test suite: passed in implementation; runs again after any fix.',
    options: [
      { id: 'off', label: 'No guide', description: 'Recommended: the change adds no public surface.', recommended: true },
      { id: 'on', label: 'Write a guide', description: 'A usage guide with screenshots.' },
    ],
  }, {
    id: 'follow-ups',
    header: 'Follow-ups',
    question: 'Which follow-ups should the guide mention?',
    multi_select: true,
    options: [
      { id: 'migration-note', label: 'Migration note', description: 'How existing settings carry over.' },
      { id: 'null-vs-absent', label: 'Null is not absent', description: 'Reject an explicit null; a missing key takes the default. Suggested: global/validation.md. Seen in src/validate.js.' },
    ],
  }],
};

test('ask --patch-file: a question set in a terminal run is one call, each option\'s words carried where the tool shows them, and the file is gone', t => {
  const run = asking(t);
  const file = path.join(run.dir, '.state-patch.json');
  fs.writeFileSync(file, JSON.stringify(USER_GUIDE));
  const call = callOf(brief(run, 'verification-options', '--ask', `--patch-file=${file}`));
  assert.equal(fs.existsSync(file), false, 'the set has become the call');
  const { properties, required } = call.requestedSchema;
  assert.deepEqual(required, ['user-docs', 'follow-ups']);

  const guide = properties['user-docs'];
  assert.equal(guide.title, 'User guide');
  assert.deepEqual(guide.oneOf, [NO_ANSWER, { const: 'off', title: 'No guide (Recommended)' }, { const: 'on', title: 'Write a guide' }]);
  assert.equal(guide.default, undefined, 'nothing says this is no product choice, so nothing is filled in');
  for (const line of ['Write an end-user guide for this change?', 'Test suite: passed in implementation; runs again after any fix.',
    'No guide: The change adds no public surface.', 'Write a guide: A usage guide with screenshots.', 'Recommended: No guide.']) {
    assert.ok(guide.description.split('\n').includes(line), `the description carries "${line}"`);
  }

  // A multi-select's option descriptions carry where the tool shows them:
  // the user reads them, not bare ids, and nothing is recommended.
  const candidates = properties['follow-ups'];
  assert.equal(candidates.type, 'array');
  assert.deepEqual(candidates.items.anyOf.map(choice => choice.title), ['Migration note', 'Null is not absent']);
  assert.match(candidates.description, /^Null is not absent: Reject an explicit null; a missing key takes the default\. Suggested: global\/validation\.md\. Seen in src\/validate\.js\.$/m);
  assert.doesNotMatch(candidates.description, /Recommended/);
  assert.equal(candidates.default, undefined);
});

/** The entry a question opens on when no answer is filled in, and which is none. */
const NO_ANSWER = { const: '', title: 'No answer yet' };

/** The form's property for one question, `fields` over a set question with a recommended first option. */
function propertyFor(t, fields, summary = null) {
  const run = asking(t);
  if (summary) {
    // What the state writer records when a run classes its questions, put in place as it lands on disk.
    const text = fs.readFileSync(run.state, 'utf8');
    const placed = text.replace(/^node_summaries:.*\n/m, `node_summaries:\n  verification-options: ${flow(summary)}\n`);
    assert.notEqual(placed, text, 'the summary is in place');
    fs.writeFileSync(run.state, placed);
    assert.deepEqual(Object.keys(readState(run).node_summaries['verification-options']), Object.keys(summary));
  }
  const file = path.join(run.dir, '.state-patch.json');
  fs.writeFileSync(file, JSON.stringify({ questions: [{
    id: 'late-texts', question: 'What happens to a late text?', options: [{ id: 'hold', label: 'Hold it', recommended: true }, { id: 'send', label: 'Send it' }], ...fields,
  }] }));
  return callOf(brief(run, 'verification-options', '--ask', `--patch-file=${file}`)).requestedSchema.properties['late-texts'];
}

test('ask --patch-file: the form fills an answer in only for a question known to be no product choice', t => {
  const classed = (value, id = 'late-texts') => ({ summary: 'Asking.', asked_triage: { [id]: { version: 1, class: value, family: 'any' } } });
  const cases = [
    ['nothing tells', undefined, {}],
    ['a default the step set itself', undefined, { default: 'send' }],
    ['a triage the step wrote itself', undefined, { triage: { version: 1, class: 'record', family: 'any' } }],
    ['about who may do it', undefined, { subject: { kind: 'role', about: 'who sends texts' } }],
    ['marked for the technical person', 'hold', { addressee: 'technical' }],
    ['marked for the technical person, with a default of its own', 'send', { addressee: 'technical', default: 'send' }],
    ['classed decide-alone', 'hold', {}, classed('decide-alone')],
    ['classed record', 'hold', {}, classed('record')],
    ['classed record, worded as a choice', undefined, { question: 'Who may send a late text?' }, classed('record')],
    ['classed consult', undefined, {}, classed('consult')],
    ['classed approve', undefined, {}, classed('approve')],
    ['another question classed', undefined, {}, classed('record', 'early-texts')],
  ];
  for (const [name, expected, fields, summary] of cases) {
    const property = propertyFor(t, fields, summary);
    assert.equal(property.default, expected, name);
    assert.equal(Object.hasOwn(property, 'default'), expected !== undefined, `${name}: no empty key`);
    // The marker stands on the first entry: with nothing filled in, that entry decides nothing.
    assert.deepEqual(property.oneOf.filter(choice => choice.const === ''), expected === undefined ? [NO_ANSWER] : [], name);
    assert.equal(property.oneOf[0].const === '', expected === undefined, name);
    assert.ok(property.oneOf.some(choice => choice.title === 'Hold it (Recommended)'), `${name}: the recommendation stays marked`);
    assert.match(property.description, /^Recommended: Hold it\.$/m, name);
  }
});

/** A one-question set whose options are as given, asked through the form. */
function formOf(t, options) {
  const run = asking(t);
  const file = path.join(run.dir, '.state-patch.json');
  fs.writeFileSync(file, JSON.stringify({ questions: [{ id: 'bad-filter', header: 'Invalid filter', question: 'What does an invalid ?priority= return?', options }] }));
  return callOf(brief(run, 'verification-options', '--ask', `--patch-file=${file}`)).requestedSchema.properties['bad-filter'];
}

test('ask --patch-file: a label already marked (Recommended) and flagged recommended reads the mark once', t => {
  const form = formOf(t, [
    { id: 'reject', label: 'Return 400 (Recommended)', recommended: true },
    { id: 'ignore', label: 'Ignore it' },
  ]);
  assert.deepEqual(form.oneOf, [NO_ANSWER, { const: 'reject', title: 'Return 400 (Recommended)' }, { const: 'ignore', title: 'Ignore it' }]);
  assert.ok(form.description.split('\n').includes('Recommended: Return 400.'), form.description);
  assert.doesNotMatch(form.description, /\(Recommended\)/);
  assert.equal(form.default, undefined);
});

test('ask --patch-file: a mark typed into a label alone recommends that option, and a doubled one is read once', t => {
  const form = formOf(t, [
    { id: 'ignore', label: 'Ignore it' },
    { id: 'reject', label: 'Return 400 (Recommended) (recommended)' },
  ]);
  assert.deepEqual(form.oneOf.map(choice => choice.title), [NO_ANSWER.title, 'Ignore it', 'Return 400 (Recommended)']);
  assert.equal(form.default, undefined);
});

test('ask --patch-file: a typed mark on one option gives way to the flag on another, and is dropped', t => {
  const form = formOf(t, [
    { id: 'ignore', label: 'Ignore it (Recommended)' },
    { id: 'reject', label: 'Return 400', recommended: true },
  ]);
  assert.deepEqual(form.oneOf.map(choice => choice.title), [NO_ANSWER.title, 'Ignore it', 'Return 400 (Recommended)']);
  assert.equal(form.default, undefined);
});

test('ask --patch-file: a recommendation written only as a description\'s "Recommended:" recommends that option, the reason kept', t => {
  const form = formOf(t, [
    { id: 'off', label: 'No user guide', description: 'Recommended: the change has no UI and the README documents it.' },
    { id: 'on', label: 'Write a user guide', description: 'A usage guide in the task directory.' },
  ]);
  assert.deepEqual(form.oneOf, [NO_ANSWER, { const: 'off', title: 'No user guide (Recommended)' }, { const: 'on', title: 'Write a user guide' }]);
  assert.equal(form.default, undefined);
  assert.ok(form.description.includes('The change has no UI and the README documents it.'), form.description);
  assert.doesNotMatch(form.description, /Recommended: the change/);
});

test('ask --patch-file: a description\'s "Recommended:" gives way to a flag or a typed mark, and never overrides a flag set to false', t => {
  const flagged = formOf(t, [
    { id: 'off', label: 'No user guide', description: 'Recommended: nothing to document.' },
    { id: 'on', label: 'Write a user guide', recommended: true },
  ]);
  assert.deepEqual(flagged.oneOf.map(choice => choice.title), [NO_ANSWER.title, 'No user guide', 'Write a user guide (Recommended)']);
  assert.equal(flagged.default, undefined);

  const typed = formOf(t, [
    { id: 'off', label: 'No user guide', description: 'Recommended: nothing to document.' },
    { id: 'on', label: 'Write a user guide (Recommended)' },
  ]);
  assert.deepEqual(typed.oneOf.map(choice => choice.title), [NO_ANSWER.title, 'No user guide', 'Write a user guide (Recommended)']);

  const refused = formOf(t, [
    { id: 'off', label: 'No user guide', description: 'Recommended: nothing to document.', recommended: false },
    { id: 'on', label: 'Write a user guide' },
  ]);
  assert.deepEqual(refused.oneOf.map(choice => choice.title), [NO_ANSWER.title, 'No user guide', 'Write a user guide']);
  assert.equal(refused.default, undefined);

  // A description that only mentions a recommendation further in is not read as one.
  const mention = formOf(t, [
    { id: 'off', label: 'No user guide', description: 'Skips the guide the review recommended.' },
    { id: 'on', label: 'Write a user guide' },
  ]);
  assert.deepEqual(mention.oneOf.map(choice => choice.title), [NO_ANSWER.title, 'No user guide', 'Write a user guide']);
});

test('ask --patch-file: a set that fails its check is refused and the file kept; a gate takes no set', t => {
  const run = asking(t);
  const file = path.join(run.dir, '.state-patch.json');
  fs.writeFileSync(file, JSON.stringify({ questions: [{ id: 'one', question: 'Pick?', options: [{ id: 'a', label: 'A' }] }] }));
  const refused = brief(run, 'verification-options', '--ask', `--patch-file=${file}`);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /^gate-brief-questions-invalid/);
  assert.equal(fs.existsSync(file), true, 'a refusal keeps the file for the caller to correct');
  // Control: the same set without --ask, in a terminal run, is still refused as unsupported by a driver.
  fs.writeFileSync(file, JSON.stringify(USER_GUIDE));
  const driven = brief(run, 'verification-options', '--request', `--patch-file=${file}`);
  assert.equal(driven.code, 1);
  assert.match(driven.stderr, /^gate-brief-questions-unsupported/);
});

// ---- the question line above the call, on Copilot
// A session handed the JSON alone left `type` and `required` out of its first
// call, so every call the Copilot build prints sits below the line a gate's
// brief carries. Claude Code's output is the call alone, as before.

test('ask: the Copilot build prints its question line above the gate\'s call, a note\'s and a question set\'s; --details carries none', t => {
  const engine = path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs');
  const viaVariant = (run, node, ...flags) => runScript(engine, ['gate-brief', `--state=${run.state}`, `--node=${node}`, ...flags]);
  const lined = (result, record) => {
    assert.equal(result.code, 0, result.stderr);
    const [line, blank, ...rest] = result.stdout.split('\n');
    assert.equal(line, QUESTION_LINE.copilot);
    assert.equal(blank, '');
    const call = JSON.parse(rest.join('\n'));
    assert.deepEqual(Object.keys(call), CALL_KEYS, 'below the line, the call and nothing else');
    assert.equal(call.requestedSchema.type, 'object');
    assert.ok(Array.isArray(call.requestedSchema.required));
    assert.equal(fs.readFileSync(record, 'utf8'), rest.join('\n'), 'the record holds the call alone');
  };

  const gate = atSpecGate(t);
  lined(viaVariant(gate, 'specification-approval', '--ask'), recordOf(gate));
  lined(viaVariant(gate, 'specification-approval', '--ask', '--note=revise-specification'), recordOf(gate));
  const details = viaVariant(gate, 'specification-approval', '--ask', '--details');
  assert.equal(details.code, 0, details.stderr);
  assert.ok(!details.stdout.includes(QUESTION_LINE.copilot), 'the full brief is text, with no question line');
  assert.equal(details.stdout, brief(gate, 'specification-approval', '--ask', '--details').stdout);

  const set = asking(t);
  const file = path.join(set.dir, '.state-patch.json');
  fs.writeFileSync(file, JSON.stringify(USER_GUIDE));
  lined(viaVariant(set, 'verification-options', '--ask', `--patch-file=${file}`), recordOf(set));

  // Control: the source build prints the call alone, for the same gate.
  const source = brief(gate, 'specification-approval', '--ask');
  assert.equal(source.stdout, fs.readFileSync(recordOf(gate), 'utf8'));
  assert.ok(!source.stdout.includes('question:'));
  // The function itself: the line for Copilot, the text untouched for Claude Code.
  assert.equal(printedAsk('{}\n', 'claude'), '{}\n');
  assert.equal(printedAsk('{}\n', 'copilot'), `${QUESTION_LINE.copilot}\n\n{}\n`);
});

// ---- the printed call, recorded for the host's hand-over
// Every --ask that prints a call also leaves it beside the run's state as
// .ask.json, byte for byte, for the Copilot variant's hand-over hook to put in
// place of the call the session retyped. Text forms record nothing.

const recordOf = run => path.join(run.dir, '.ask.json');

test('ask: the gate\'s call, the note\'s call and a question set\'s call are each recorded as printed, the last one kept', t => {
  const run = atSpecGate(t);
  const gate = brief(run, 'specification-approval', '--ask');
  assert.equal(gate.code, 0, gate.stderr);
  assert.equal(fs.readFileSync(recordOf(run), 'utf8'), gate.stdout, 'the record is the printed call');
  const note = brief(run, 'specification-approval', '--ask', '--note=revise-specification');
  assert.equal(fs.readFileSync(recordOf(run), 'utf8'), note.stdout, 'a later call replaces the record');

  const set = asking(t);
  const file = path.join(set.dir, '.state-patch.json');
  fs.writeFileSync(file, JSON.stringify(USER_GUIDE));
  const asked = brief(set, 'verification-options', '--ask', `--patch-file=${file}`);
  assert.equal(asked.code, 0, asked.stderr);
  assert.equal(fs.readFileSync(recordOf(set), 'utf8'), asked.stdout);
});

test('ask: --details, --json and a refusal record nothing', t => {
  const run = atSpecGate(t);
  for (const flags of [['--ask', '--details'], ['--details'], ['--json', '--picker=plain'], ['--ask', '--note=stop-development']]) {
    brief(run, 'specification-approval', ...flags);
    assert.equal(fs.existsSync(recordOf(run)), false, flags.join(' '));
  }
  // Control: the call itself is recorded.
  brief(run, 'specification-approval', '--ask');
  assert.equal(fs.existsSync(recordOf(run)), true);
});

// More details, or a typed "details", at a gate asked on the tool with
// descriptions: the engine prints the gate asked again, the full brief as its
// question. Text the session is told to write before a question is not always
// drawn before it, and a session left to ask again composed a shorter question
// of its own, so the re-ask is the engine's text, whole.

/** `gate-brief … --ask --picker=rich --details`: the lines above the call, and the call. */
function richDetails(run, node) {
  const result = brief(run, node, '--ask', '--picker=rich', '--details');
  assert.equal(result.code, 0, result.stderr);
  const at = result.stdout.lastIndexOf('\n\n');
  return { lines: result.stdout.slice(0, at).split('\n'), call: JSON.parse(result.stdout.slice(at + 2)) };
}

test('details on the rich profile: the gate asked again, the full brief as its question within the limit, its options without More details', t => {
  const run = atSpecGate(t);
  const { lines, call } = richDetails(run, 'specification-approval');
  const gate = JSON.parse(brief(run, 'specification-approval', '--json', '--picker=rich').stdout);
  const [question] = call.questions;
  assert.ok(question.question.length <= QUESTION_MAX, `${question.question.length} characters`);
  const text = question.question.split('\n');
  assert.equal(text.at(-1), 'Approve specification?', 'the ask closes it, with no typed-details line');
  assert.ok(text[0].startsWith('Done: '), question.question);
  for (const heading of ['Specification: The spec is written.', 'Open:', 'Next: ']) {
    assert.ok(text.some(line => line.startsWith(heading)), `${heading} in:\n${question.question}`);
  }
  assert.doesNotMatch(question.question, /\*\*/, 'plain text: no markdown emphasis');
  assert.doesNotMatch(question.question, /The rest of the brief is in/, 'a brief that fits is shown whole');
  assert.ok(!lines.includes(REST_NOTE), 'no left-out line when nothing was left out');
  assert.equal(question.header, gate.header);
  assert.deepEqual(question.options, gate.options.filter(option => !option.details).map(({ label, description }) => ({ label, description })));
  assert.equal(lines[0], QUESTION_LINE.claude);
  assert.ok(lines.slice(1).every(line => line.startsWith('answer ')), lines.join('\n'));
  assert.equal(lines.length, question.options.length + 1, 'one answer line an option, More details not among them');
  assert.equal(fs.existsSync(path.join(run.dir, '.ask.json')), false, 'no record');
  assert.equal(fs.existsSync(path.join(run.dir, 'briefs')), false, 'nothing written when the brief fits');
});

test('details on the rich profile: a brief past the limit names what gave way and the file holding it whole; Done, Open, Files and Next stay', t => {
  const run = atSpecGate(t);
  const followups = Array.from({ length: 24 }, (_, index) => ({ risk: `Follow-up ${index + 1} covers one more calendar view the team may want to share with outside guests later`, tag: 'followup' }));
  write(run, { node_summaries: { 'spec-audit': { summary: 'The audit passes the spec.', recommends: { option: 'continue-to-planning', reason: 'The audit left nothing that blocks a plan' }, risks: followups } } });
  const { lines, call } = richDetails(run, 'specification-approval');
  const [question] = call.questions;
  assert.ok(question.question.length <= QUESTION_MAX, `${question.question.length} characters`);
  assert.equal(lines[1], REST_NOTE, 'the left-out line stands under the question line, above the answers');
  const file = path.join(run.dir, 'briefs', 'specification-approval.md');
  const shown = path.relative(path.resolve(run.dir, '../../../..'), file).split(path.sep).join('/');
  assert.match(question.question, new RegExp(`^The rest of the brief is in ${shown.replace(/[.]/g, '\\.')}: Follow-ups\\.$`, 'm'), question.question);
  const full = JSON.parse(brief(run, 'specification-approval', '--json', '--picker=plain').stdout).more_details;
  assert.equal(fs.readFileSync(file, 'utf8').trimEnd(), full.trimEnd(), 'the file is the full brief');
  for (const heading of ['Done: ', 'Open:', 'Next: ']) assert.ok(question.question.split('\n').some(line => line.startsWith(heading)), heading);
  assert.equal(question.question.split('\n').at(-1), 'Approve specification?');
});

test('details on the rich profile: a checkpoint past every limit keeps its question within it, what gave way named, the ask last', () => {
  const words = (stem, count) => `${Array.from({ length: count }, (_, index) => `${stem}${index}`).join(' ')}.`;
  const checkpoint = {
    kind: 'gate', node: 'verification-approval', ask: 'Approve verification?', header: 'Verification',
    headline: words('done-', 200), next: { node: 'user-docs', title: 'User documentation', end: false, skipped: [] },
    review: [{ path: 'verification/verification-report.md', label: 'Report', role: 'primary' }],
    closed: [{ node: 'verification', title: 'Verification', headline: 'Verified.', summary: words('found-', 300) }],
    held: Array.from({ length: 6 }, (_, index) => ({ node: 'verification', question_id: `held-${index}`, question: words(`question${index}-`, 20), decision: words(`choice${index}-`, 10) })),
    decisions: { run: Array.from({ length: 6 }, (_, index) => ({ node: 'verification', decision: words(`decision${index}-`, 20) })), audit: [], default: [], operator: { count: 0, not_recommended: [] } },
    risks: { open: Array.from({ length: 12 }, (_, index) => ({ risk: words(`risk${index}-`, 25) })) },
    options: [
      { id: 'continue-past-verification', label: 'Continue without browser checks', effect: 'continue', recommended: true, consequence: 'Accepts these results without trying the change in a browser.' },
      { id: 'continue-to-browser-checks', label: 'Continue to the browser checks', effect: 'continue', recommended: false, consequence: 'Accepts these results and has the change tried in a browser.' },
      { id: 'fix-findings', label: 'Fix the findings first', effect: 'revise', recommended: false, consequence: 'Sends the findings back with your note to be fixed and checked again, then asks you again.', reruns: [], suggestions: [] },
      { id: 'stop-development', label: 'Stop here', effect: 'stop', recommended: false, consequence: 'Ends the run here.' },
    ],
  };
  const picker = richPicker(checkpoint);
  assert.equal(picker.details, 'typed', 'four options: no More details slot');
  const asked = detailsPicker(checkpoint, picker, '.maister/tasks/development/x/briefs/verification-approval.md');
  assert.ok(asked.question.length <= QUESTION_MAX, `${asked.question.length} characters`);
  const text = asked.question.split('\n');
  assert.equal(text.at(-1), 'Approve verification?');
  assert.ok(text.includes('Files:') && text.includes('Next: User documentation'), asked.question);
  assert.ok(text.some(line => line.startsWith('Done: ')) && text.includes('Open:'), asked.question);
  assert.ok(asked.dropped.includes('Decided by the run') && asked.dropped.includes('Verification summary'), asked.dropped.join(', '));
  assert.match(text.at(-2), /^The rest of the brief is in \.maister\/tasks\/development\/x\/briefs\/verification-approval\.md: .*\.$/);
  assert.deepEqual(asked.options.map(option => option.label), picker.options.map(option => option.label));
});

test('details: the brief\'s details line asks again with the full brief on Claude Code, and prints it as text elsewhere', () => {
  const state = '/p/.maister/tasks/development/2026-01-01-x/orchestrator-state.yml';
  const block = host => foldedAsk({ host, state, node: 'specification-approval', askIt: 'ask it: x', question: 'Q?' });
  // The state is printed resolved, as the platform resolves it: `D:\p\…` on Windows.
  const target = gateTarget(state, 'specification-approval');
  assert.match(target, /^--state=\S*orchestrator-state\.yml --node=specification-approval$/);
  assert.ok(block('claude').lines.includes(`details: gate-brief ${target} --ask --picker=rich --details`), block('claude').lines.join('\n'));
  for (const host of ['copilot', 'codex', 'agy', 'opencode']) {
    assert.ok(block(host).lines.at(-1).endsWith('--node=specification-approval --details'), host);
  }
});

test('details on the rich profile: the re-ask never shows less than the first asking — Found, the stories, the open risks and the counts stay; only what it did not show gives way', () => {
  const sentence = (stem, count) => `${Array.from({ length: count }, (_, index) => `${stem}${index}`).join(' ')}.`;
  const checkpoint = {
    kind: 'gate', node: 'problem-approval', ask: 'Which outcome should this run produce?', header: 'Scope',
    headline: 'Add star ratings for finished books and sort the list by rating.',
    next: { node: 'alternatives', title: 'Brainstorm alternatives', end: false, skipped: [] },
    review: [{ path: 'analysis/scope.md', label: 'Scope', role: 'primary' }, { path: 'analysis/problem-statement.md', label: 'Problem', role: 'primary' }],
    closed: [
      { node: 'scope', title: 'Explore and propose the scope', headline: 'Add star ratings for finished books and sort the list by rating.', summary: `Shelf has no finished status today. ${sentence('scope-', 40)}`, stories: [`Finish and rate: ${sentence('rate-', 18)}`, `Sort by rating: ${sentence('sort-', 18)}`] },
      { node: 'problem', title: 'Problem and personas', headline: 'The problem is written.', summary: sentence('problem-', 70) },
    ],
    decisions: { run: [], audit: [], default: [], operator: { count: 4, not_recommended: [] } },
    risks: {
      open: [{ risk: 'The flip of the sort order is assumed from your answer.', change: 'use one fixed order' }],
      later: [{ risk: sentence('later-', 15), step: 'sketches', step_title: 'Draw the sketches' }],
      tradeoff: [{ risk: sentence('tradeoff-', 25) }],
    },
    options: [
      { id: 'brief-with-screens', label: 'A design brief', effect: 'continue', recommended: true, consequence: 'Accepts the problem; the run ends with a design brief and its screens.' },
      { id: 'brief-with-spec', label: 'A brief with a feature specification', effect: 'continue', recommended: false, consequence: 'Accepts the problem; the run ends with a design brief, its screens and a feature description to build from.' },
      { id: 'correct-scope', label: 'Correct the scope', effect: 'revise', recommended: false, consequence: 'Sends the scope back with your note, then asks you again.', reruns: [], suggestions: [] },
    ],
  };
  const picker = richPicker(checkpoint);
  const firstLines = picker.question.split('\n');
  assert.ok(firstLines.some(line => line.startsWith('Found: Shelf has no finished status today.')), picker.question);
  const asked = detailsPicker(checkpoint, picker, '.maister/tasks/product-design/x/briefs/problem-approval.md');
  assert.ok(asked.question.length <= QUESTION_MAX, `${asked.question.length} characters`);
  const text = asked.question.split('\n');
  assert.ok(text.some(line => line.startsWith('Explore and propose the scope: Shelf has no finished status today.')), `Found stays:\n${asked.question}`);
  for (const story of checkpoint.closed[0].stories) assert.ok(text.includes(`- ${story}`), `story stays: ${story}`);
  assert.ok(text.some(line => line.startsWith('- The flip of the sort order is assumed')), 'the open risk stays');
  assert.ok(text.includes('Handled by a later step:'), 'what a later step handles stays, as the first asking counted it');
  assert.ok(text.some(line => line.startsWith('Your choices: You made 4 choices')), 'the choices stay');
  assert.deepEqual([...asked.dropped].sort(), ['Problem and personas summary', 'Trade-offs accepted'], 'only blocks the first asking did not show give way');
  for (const kept of ['Explore and propose the scope summary', 'Your choices', 'Handled by a later step', 'Stories to confirm', 'Open']) {
    assert.ok(!asked.dropped.some(name => name.startsWith(kept)), `${kept} is not named as dropped`);
  }
});

/**
 * A scope gate as a product-design run asks it: its Found, two stories, one
 * decision, the choices counted and one item a later step handles, which the
 * first asking counts. `extra` fills what the first asking does not show, so
 * the full brief overflows.
 */
function scopeGate({ headline, extra = 0, open = 0, scope = 50 }) {
  const sentence = (stem, count) => `${Array.from({ length: count }, (_, index) => `${stem}${index}`).join(' ')}.`;
  const next = { node: 'alternatives', title: 'Brainstorm alternatives', end: false, skipped: [] };
  return {
    kind: 'gate', node: 'problem-approval', header: 'Scope', headline, next,
    ask: 'The scope proposal, the problem and the personas are ready. Which outcome should this run produce?',
    review: ['analysis/scope.md', 'analysis/problem-statement.md', 'analysis/personas.md'].map(file => ({ path: file, role: 'primary' })),
    closed: [
      { node: 'scope', title: 'Explore and propose the scope', headline, summary: `The problem: Shelf records which books you have but not which you liked. ${sentence('scope-', scope)}`, stories: [`Rate: ${sentence('rate-', 18)}`, `Best first: ${sentence('sort-', 16)}`] },
      { node: 'problem', title: 'Problem and personas', headline: 'The problem is written.', summary: sentence('problem-', 40 + extra) },
    ],
    decisions: { run: [{ node: 'scope', decision: 'One rating per book', rationale: sentence('because-', 14), source: 'explore and propose the scope' }], audit: [], default: [], operator: { count: 2, not_recommended: [] } },
    risks: {
      open: Array.from({ length: open }, (_, index) => ({ risk: sentence(`open${index}-`, 20) })),
      later: [{ risk: sentence('later-', 15), change: 'the brief says what must exist first', step: 'brief', step_title: 'Product brief and delivery scope' }],
    },
    options: [
      { id: 'brief-with-screens', label: 'A design brief', effect: 'continue', recommended: true, consequence: 'Accepts the problem; the run ends with a design brief and its screens.', reason: 'A small feature on screens already mocked', next },
      { id: 'brief-with-spec', label: 'A brief with a feature specification', effect: 'continue', recommended: false, consequence: 'Accepts the problem; the run ends with a design brief, its screens and a feature description to build from.', next },
      { id: 'correct-scope', label: 'Correct the scope', effect: 'revise', recommended: false, consequence: 'Sends the scope back with your note, then asks you again.', reruns: [], suggestions: [] },
      { id: 'revise-problem', label: 'Revise the problem', effect: 'revise', recommended: false, consequence: 'Sends the problem and personas back with your note, then asks you again.', reruns: [], suggestions: [] },
    ],
  };
}

test('details on the rich profile: a re-ask whose full brief overflows keeps Done at least as the first asking drew it', () => {
  const headline = 'Recommended: a brief with screens for a 1-book-1-rating star feature on your mocked library list and book detail, not saved across reloads. The ratings live beside the books and go when the page reloads.';
  const also = 'Also offered, not listed: Use quick-design instead (use-quick-design); name one to choose it.';
  for (const [extra, closing] of [[0, ''], [60, ''], [200, ''], [200, also]]) {
    const checkpoint = scopeGate({ headline, extra });
    const picker = richPicker(checkpoint, { also: closing });
    const firstDone = picker.question.split('\n').find(line => line.startsWith('Done: '));
    assert.equal(firstDone, `Done: ${headline}`, 'the first asking shows the whole Done');
    const asked = detailsPicker(checkpoint, picker, '.maister/tasks/product-design/x/briefs/problem-approval.md');
    assert.ok(asked.question.length <= QUESTION_MAX, `${asked.question.length} characters`);
    assert.ok(asked.question.split('\n').includes(firstDone), `Done as first asked (${extra}):\n${asked.question}`);
    assert.ok(!asked.dropped.includes('the rest of Done'), asked.dropped.join(', '));
    assert.equal(asked.question.split('\n').at(-1), [checkpoint.ask, closing].filter(Boolean).join(' '));
  }
});

test('details on the rich profile: a count line the first asking pointed at More details points at the file line in the re-ask', () => {
  const checkpoint = scopeGate({ headline: 'Recommended: a brief with screens for the star rating.', extra: 200, open: 4, scope: 10 });
  const picker = richPicker(checkpoint);
  assert.match(picker.question, /^1 handled by a later step, under More details\.$/m, picker.question);
  const asked = detailsPicker(checkpoint, picker, '.maister/tasks/product-design/x/briefs/problem-approval.md');
  assert.ok(asked.question.length <= QUESTION_MAX, `${asked.question.length} characters`);
  assert.doesNotMatch(asked.question, /More details/, asked.question);
  assert.ok(asked.dropped.includes('Handled by a later step in full'), asked.dropped.join(', '));
  const lines = asked.question.split('\n');
  assert.ok(lines.includes('1 handled by a later step, in the file below.'), asked.question);
  // Every pointer the first asking carried now names the file line, which comes after it.
  const rest = lines.findIndex(line => line.startsWith('The rest of the brief is in '));
  lines.forEach((line, at) => { if (line.includes('in the file below')) assert.ok(at < rest, line); });
});
