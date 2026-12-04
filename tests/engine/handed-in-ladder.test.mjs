import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, ROOT, SAMPLE, freezePatch, readState, scratch, verb } from '../helpers.mjs';

// The handed-in ladder: whoever starts a session sets `MAISTER_SUBAGENTS` to a
// JSON object holding `tiers` and `agents`, or to the path of a file holding
// one. It outranks the project's `subagents` block, the freeze copies it into
// `orchestrator.options.subagents.handed_in` with its source and fingerprint,
// and the run reads that copy from then on. One the engine cannot apply is
// refused whole with a warning, and the project's settings apply. A session
// handed nothing freezes and prints exactly what it always did.

const VARIABLE = 'MAISTER_SUBAGENTS';

const LADDER = {
  tiers: {
    light: { claude: 'sonnet', copilot: 'gpt-6-luna' },
    deep: { claude: 'fable', copilot: 'claude-opus-5.5', premium: true, effort: 'max' },
  },
  agents: { Explore: { tier: 'standard' }, 'gap-analyzer': { tier: 'deep' } },
};

const fingerprintOf = text => `sha256:${createHash('sha256').update(text).digest('hex')}`;

function config(run, text) {
  const file = path.join(run.root, '.maister', 'config.yml');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function overlay(run, text) {
  const file = path.join(run.root, '.maister', 'workflows', 'development.overlay.yml');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `extends: development\nversion: 1\n${text}`);
  return file;
}

/** The environment of a session of the run's project, handed `value` (null for nothing). */
const session = (run, value) => ({ CLAUDE_PROJECT_DIR: run.root, ...(value === null ? {} : { [VARIABLE]: value }) });

/** Freeze the sample (workflow `development`) in a session handed `value`. */
function freezeRun(run, value = null, options = {}) {
  const result = verb(['write-state', `--state=${run.state}`], freezePatch(options).patch, session(run, value));
  assert.equal(result.code, 0, result.stderr);
  return result;
}

/** One `dispatch-model` call in a session handed `value`; `state` false runs it outside the run. */
function dispatch(run, agents, value = null, { state = true, host = 'claude' } = {}) {
  const flags = [...(state ? [`--state=${run.state}`] : []), `--host=${host}`, `--agent=${agents}`];
  const result = verb(['dispatch-model', ...flags], undefined, session(run, value));
  assert.equal(result.code, 0, result.stderr);
  return result;
}

const handedOf = run => readState(run).orchestrator.options?.subagents?.handed_in;
const warningsOf = stderr => stderr.split('\n').filter(line => line.startsWith('warning: subagents-')).map(line => line.slice('warning: '.length));

// ---------------------------------------------------------------------------
// nothing handed in
// ---------------------------------------------------------------------------

test('a session handed nothing freezes the same bytes and prints the same lines, the variable unset or blank', t => {
  const [unset, blank] = [scratch(t), scratch(t)];
  for (const run of [unset, blank]) config(run, 'subagents:\n  agents:\n    gap-analyzer: { tier: light }\n');
  assert.equal(freezeRun(unset).stderr, '');
  assert.equal(freezeRun(blank, '  ').stderr, '');
  const subagents = run => readState(run).orchestrator.options.subagents;
  assert.deepEqual(subagents(unset), { agents: { 'gap-analyzer': { tier: 'light' } } });
  assert.deepEqual(subagents(blank), subagents(unset));
  assert.doesNotMatch(fs.readFileSync(unset.state, 'utf8'), /handed_in/);

  const bare = scratch(t);
  freezeRun(bare);
  assert.doesNotMatch(fs.readFileSync(bare.state, 'utf8'), /subagents/);
  for (const state of [true, false]) {
    const result = dispatch(bare, 'Explore,gap-analyzer', null, { state });
    assert.equal(result.stdout, 'Explore: model haiku, effort high — source: shipped agents.Explore, tier light\n'
      + 'gap-analyzer: model omit, effort omit — source: shipped default\n');
    assert.equal(result.stderr, '');
  }
});

// ---------------------------------------------------------------------------
// the record the freeze keeps
// ---------------------------------------------------------------------------

test('the freeze copies an inline ladder into state, with its source and the fingerprint of the text', t => {
  const run = scratch(t);
  const text = JSON.stringify(LADDER);
  const result = freezeRun(run, text);
  assert.deepEqual(warningsOf(result.stderr), []);
  assert.deepEqual(handedOf(run), { source: 'env', fingerprint: fingerprintOf(text), applied: true, ...LADDER });
  // With no project block, the handed-in ladder is the whole of what is recorded.
  assert.deepEqual(Object.keys(readState(run).orchestrator.options.subagents), ['handed_in']);
});

test('a value that does not open with a brace is a path: absolute, or relative to the project root', t => {
  const text = `${JSON.stringify(LADDER, null, 2)}\n`;
  const absolute = scratch(t);
  const file = path.join(absolute.root, 'ladder.json');
  fs.writeFileSync(file, text);
  freezeRun(absolute, file);
  assert.deepEqual(handedOf(absolute), { source: 'file', fingerprint: fingerprintOf(text), applied: true, ...LADDER });
  assert.doesNotMatch(fs.readFileSync(absolute.state, 'utf8'), /ladder\.json/, 'the path is not recorded');

  const relative = scratch(t);
  fs.mkdirSync(path.join(relative.root, 'settings'));
  fs.writeFileSync(path.join(relative.root, 'settings', 'ladder.json'), text);
  freezeRun(relative, 'settings/ladder.json');
  assert.deepEqual(handedOf(relative), handedOf(absolute));
  assert.equal(dispatch(relative, 'Explore', 'settings/ladder.json', { state: false }).stdout,
    'Explore: model sonnet, effort omit — source: handed-in agents.Explore, tier standard\n');
});

test('the project block is recorded beside the handed-in ladder, and a patch sets neither', t => {
  const run = scratch(t);
  config(run, 'subagents:\n  default: { tier: light }\n');
  const text = JSON.stringify({ agents: { Explore: { tier: 'deep' } } });
  const sent = { options: { subagents: { handed_in: { source: 'env', applied: true, agents: { Explore: { tier: 'light' } } } } } };
  const result = freezeRun(run, text, { orchestrator: sent });
  assert.match(result.stderr, /^note: ignored the supplied orchestrator\.options\.subagents;/m);
  assert.deepEqual(readState(run).orchestrator.options.subagents, {
    default: { tier: 'light' },
    handed_in: { source: 'env', fingerprint: fingerprintOf(text), applied: true, agents: { Explore: { tier: 'deep' } } },
  });

  const later = verb(['write-state', `--state=${run.state}`], { orchestrator: sent }, session(run, '{"agents":{}}'));
  assert.equal(later.code, 0, later.stderr);
  assert.equal(handedOf(run).fingerprint, fingerprintOf(text), 'a later write neither takes a patch\'s copy nor reads the variable again');
});

// ---------------------------------------------------------------------------
// resolving against it
// ---------------------------------------------------------------------------

test('a handed-in entry wins over the project\'s, the overlay\'s and the profile\'s', t => {
  const run = scratch(t);
  config(run, 'subagents:\n  agents:\n    gap-analyzer: { tier: light }\n  workflows:\n    development:\n      nodes:\n        analysis: { agents: { gap-analyzer: { tier: light } } }\n');
  const file = overlay(run, 'subagents:\n  agents:\n    gap-analyzer: { tier: standard }\nprofiles:\n  premium:\n    subagents: { agents: { gap-analyzer: { tier: standard } } }\n');
  freezeRun(run, JSON.stringify({ agents: { 'gap-analyzer': { tier: 'deep' } } }), { overlays: [file], profile: 'premium' });
  const result = verb(['dispatch-model', `--state=${run.state}`, '--node=analysis', '--host=claude', '--agent=gap-analyzer,maister:gap-analyzer'], undefined, session(run, null));
  assert.equal(result.stdout.split('\n\n')[0], 'gap-analyzer: model opus, effort omit — source: handed-in agents.gap-analyzer, tier deep\n'
    + 'maister:gap-analyzer: model opus, effort omit — source: handed-in agents.gap-analyzer, tier deep');
});

test('a rung the ladder names is the shipped cell with its own laid over, the project\'s remap unread; a rung it leaves out stays the project\'s', t => {
  const run = scratch(t);
  config(run, [
    'subagents:',
    '  tiers:',
    '    light: { claude: opus, copilot: project-light, effort: low }',
    '    standard: { claude: fable, copilot: project-standard, effort: xhigh }',
    '  agents:',
    '    spec-auditor: { tier: standard }',
    '',
  ].join('\n'));
  freezeRun(run, JSON.stringify({ tiers: LADDER.tiers }));
  // light: the handed-in models, the shipped high effort — not the project's opus or its low effort.
  // standard: not named by the ladder, so the project's remap holds. deep: the ladder's own effort.
  assert.equal(dispatch(run, 'task-classifier,spec-auditor,code-risk-review').stdout.split('\n\n')[0],
    'task-classifier: model sonnet, effort high — source: shipped agents.task-classifier, tier light\n'
    + 'spec-auditor: model fable, effort xhigh — source: project agents.spec-auditor, tier standard\n'
    + 'code-risk-review: model fable, effort max — source: shipped agents.code-risk-review, tier deep');
  assert.equal(dispatch(run, 'task-classifier,spec-auditor,Explore', null, { host: 'copilot' }).stdout.split('\n\n')[0],
    'task-classifier: model gpt-6-luna, effort high — source: shipped agents.task-classifier, tier light\n'
    + 'spec-auditor: model project-standard, effort xhigh — source: project agents.spec-auditor, tier standard\n'
    + 'Explore: model gpt-6-luna, effort high — source: shipped agents.Explore, tier light');
});

test('the plan tier of the implementer resolves on the handed-in rungs, under the project\'s policy', t => {
  const run = scratch(t);
  config(run, 'subagents:\n  agents:\n    task-group-implementer: { choose: by-plan-tier, ceiling: deep }\n');
  freezeRun(run, JSON.stringify({ tiers: LADDER.tiers }));
  const result = verb(['dispatch-model', `--state=${run.state}`, '--host=copilot', '--agent=task-group-implementer', '--tier=deep'], undefined, session(run, null));
  assert.equal(result.stdout.split('\n')[0],
    'task-group-implementer: model claude-opus-5.5, effort max — source: plan tier deep within project agents.task-group-implementer');
});

test('a step\'s brief prints the handed-in model on its runs line', t => {
  const run = scratch(t);
  freezeRun(run, JSON.stringify(LADDER), { definition: path.join(ENGINE_DIR, 'workflows/development.yml'), inputs: { task_description: 'Add a page' } });
  const brief = verb(['node-brief', `--state=${run.state}`, '--node=gap-analysis'], undefined, session(run, null));
  assert.equal(brief.code, 0, brief.stderr);
  assert.match(brief.stdout, /^runs: agent:gap-analyzer — Task tool as maister:gap-analyzer, model fable, effort max \(source: handed-in agents\.gap-analyzer, tier deep\)$/m);
});

// ---------------------------------------------------------------------------
// a run keeps the ladder it froze
// ---------------------------------------------------------------------------

test('a run reads its own copy whatever the session holds later, with one note when the two differ', t => {
  const run = scratch(t);
  const text = JSON.stringify(LADDER);
  freezeRun(run, text);
  const line = 'Explore: model sonnet, effort omit — source: handed-in agents.Explore, tier standard\n';
  assert.equal(dispatch(run, 'Explore', text).stdout, line, 'the same ladder: no note');

  assert.equal(dispatch(run, 'Explore', null).stdout, `${line}\n`
    + 'note: this run started with a ladder handed to its session (MAISTER_SUBAGENTS), and this session holds none; this run keeps the one it froze\n');
  assert.equal(dispatch(run, 'Explore', JSON.stringify({ agents: { Explore: { tier: 'deep' } } })).stdout, `${line}\n`
    + 'note: the ladder handed to this session (MAISTER_SUBAGENTS) is not the one this run started with; this run keeps the one it froze, and the new one applies to the next run\n');
  // Outside the run the session's own ladder answers.
  assert.equal(dispatch(run, 'Explore', JSON.stringify({ agents: { Explore: { tier: 'deep' } } }), { state: false }).stdout,
    'Explore: model opus, effort omit — source: handed-in agents.Explore, tier deep\n');

  const bare = scratch(t);
  freezeRun(bare);
  assert.equal(dispatch(bare, 'Explore', text).stdout, 'Explore: model haiku, effort high — source: shipped agents.Explore, tier light\n\n'
    + 'note: a ladder is handed to this session (MAISTER_SUBAGENTS), and this run started without one; this run keeps the settings it froze, and the ladder applies to the next run\n');
});

test('a ladder file deleted or edited after the freeze does not move the run, and a file that reads the same is the same ladder', t => {
  const run = scratch(t);
  const file = path.join(run.root, 'ladder.json');
  const text = JSON.stringify(LADDER);
  fs.writeFileSync(file, text);
  freezeRun(run, file);
  const line = 'gap-analyzer: model fable, effort max — source: handed-in agents.gap-analyzer, tier deep\n';
  assert.equal(dispatch(run, 'gap-analyzer', file).stdout, line);
  // The same bytes inline are the same ladder: the fingerprint tells, not the way in.
  assert.equal(dispatch(run, 'gap-analyzer', text).stdout, line);

  fs.writeFileSync(file, JSON.stringify({ agents: { 'gap-analyzer': { tier: 'light' } } }));
  assert.match(dispatch(run, 'gap-analyzer', file).stdout, /^gap-analyzer: model fable, effort max — source: handed-in .*\n\nnote: the ladder handed to this session \(MAISTER_SUBAGENTS\) is not the one this run started with/);
  fs.rmSync(file);
  const gone = dispatch(run, 'gap-analyzer', file);
  assert.match(gone.stdout, /^gap-analyzer: model fable, effort max — source: handed-in .*\n\nnote: the ladder handed to this session/);
  assert.equal(gone.stderr, '', 'in a run the variable is compared, never judged');
});

// ---------------------------------------------------------------------------
// a ladder the engine cannot apply
// ---------------------------------------------------------------------------

/** Each error: the value handed in, the path it is reported at ('' for the whole), and its message. */
const ERRORS = [
  ['a value that is not JSON', '{"tiers": ', '', /it is not JSON \(/],
  ['a rung the ladder does not carry', JSON.stringify({ tiers: { huge: { claude: 'opus' } } }), 'tiers.huge', /"huge" is not a tier/],
  ['a full model id in a Claude Code cell', JSON.stringify({ tiers: { deep: { claude: 'claude-opus-5-5' } } }), 'tiers.deep.claude', /is not a model a Claude Code call takes/],
  ['a Claude Code alias in a Copilot cell', JSON.stringify({ tiers: { light: { copilot: 'haiku' } } }), 'tiers.light.copilot', /is a Claude Code alias/],
  ['a bad effort on a rung', JSON.stringify({ tiers: { light: { effort: 'extreme' } } }), 'tiers.light.effort', /"extreme" is not an effort/],
  ['an entry naming an unknown tier', JSON.stringify({ agents: { Explore: { tier: 'medium' } } }), 'agents.Explore.tier', /"medium" is not a tier/],
  ['an entry naming a preset, none being in scope', JSON.stringify({ agents: { Explore: { preset: 'scout' } } }), 'agents.Explore.preset', /"scout" is not a preset: no presets are defined/],
  ['tiers that is not a mapping', '{"tiers": ["light"]}', 'tiers', /tiers is a mapping of rung to its cells/],
];

for (const [label, value, at, message] of ERRORS) {
  test(`refused whole, the project's settings applying: ${label}`, t => {
    const run = scratch(t);
    config(run, 'subagents:\n  presets:\n    scout: { claude: haiku }\n  agents:\n    Explore: { tier: deep }\n');
    const result = freezeRun(run, value);
    const warnings = warningsOf(result.stderr);
    assert.equal(warnings.length, 1, result.stderr);
    assert.equal(warnings[0].split(' — ')[0], `subagents-error:MAISTER_SUBAGENTS${at === '' ? '' : `:${at}`}`);
    assert.match(warnings[0], message);
    assert.match(warnings[0], /; the handed-in ladder is refused whole and the project's settings apply$/);
    assert.deepEqual(handedOf(run), { source: 'env', fingerprint: fingerprintOf(value), applied: false });
    assert.equal(dispatch(run, 'Explore', value).stdout, 'Explore: model opus, effort omit — source: project agents.Explore, tier deep\n');

    // Outside a run the same warning, and the same answer.
    const alone = dispatch(run, 'Explore', value, { state: false });
    assert.equal(alone.stdout, 'Explore: model opus, effort omit — source: project agents.Explore, tier deep\n');
    assert.deepEqual(warningsOf(alone.stderr), warnings);
  });
}

test('a path that cannot be read, or that holds no JSON object, refuses the ladder; an unread one records no fingerprint', t => {
  const run = scratch(t);
  const result = freezeRun(run, 'no-such-ladder.json');
  assert.deepEqual(warningsOf(result.stderr), [
    "subagents-error:MAISTER_SUBAGENTS — the file it names cannot be read (ENOENT); the handed-in ladder is refused whole and the project's settings apply",
  ]);
  assert.deepEqual(handedOf(run), { source: 'file', applied: false });
  assert.equal(dispatch(run, 'Explore', 'no-such-ladder.json').stdout, 'Explore: model haiku, effort high — source: shipped agents.Explore, tier light\n');

  const list = scratch(t);
  fs.writeFileSync(path.join(list.root, 'ladder.json'), '["light"]');
  assert.deepEqual(warningsOf(freezeRun(list, 'ladder.json').stderr), [
    "subagents-error:MAISTER_SUBAGENTS — a handed-in ladder is a JSON object holding tiers and agents; the handed-in ladder is refused whole and the project's settings apply",
  ]);
  assert.deepEqual(handedOf(list), { source: 'file', fingerprint: fingerprintOf('["light"]'), applied: false });
});

test('an error in the project\'s block does not cost the handed-in ladder, nor the other way round', t => {
  const run = scratch(t);
  config(run, 'subagents:\n  tiers:\n    huge: { claude: opus }\n  agents:\n    Explore: { tier: deep }\n');
  const text = JSON.stringify({ agents: { 'gap-analyzer': { tier: 'standard' } } });
  const result = freezeRun(run, text);
  assert.deepEqual(warningsOf(result.stderr).map(each => each.split(' — ')[0]), ['subagents-error:.maister/config.yml:subagents.tiers.huge']);
  assert.deepEqual(readState(run).orchestrator.options.subagents, {
    handed_in: { source: 'env', fingerprint: fingerprintOf(text), applied: true, agents: { 'gap-analyzer': { tier: 'standard' } } },
  });
  assert.equal(dispatch(run, 'gap-analyzer,Explore', text).stdout,
    'gap-analyzer: model sonnet, effort omit — source: handed-in agents.gap-analyzer, tier standard\n'
    + 'Explore: model haiku, effort high — source: shipped agents.Explore, tier light\n');
});

test('an unknown agent, an unknown key and a premium Copilot model warn, and the rest of the ladder applies', t => {
  const run = scratch(t);
  const text = JSON.stringify({
    tiers: { deep: { copilot: 'claude-opus-5.5' } },
    agents: { scout: { tier: 'light' }, Explore: { tier: 'deep' } },
    default: { tier: 'deep' },
    workflows: { development: { agents: { Explore: { tier: 'light' } } } },
  });
  const result = freezeRun(run, text);
  assert.deepEqual(warningsOf(result.stderr).map(each => each.split(' — ')[0]), [
    'subagents-premium-model:MAISTER_SUBAGENTS:tiers.deep.copilot',
    'subagents-unknown-agent:MAISTER_SUBAGENTS:agents.scout',
    'subagents-unknown-key:MAISTER_SUBAGENTS:default',
    'subagents-unknown-key:MAISTER_SUBAGENTS:workflows',
  ]);
  assert.match(warningsOf(result.stderr)[2], /the accepted keys are tiers, agents$/);
  assert.deepEqual(handedOf(run), {
    source: 'env',
    fingerprint: fingerprintOf(text),
    applied: true,
    tiers: { deep: { copilot: 'claude-opus-5.5' } },
    agents: { scout: { tier: 'light' }, Explore: { tier: 'deep' } },
  });
  assert.equal(dispatch(run, 'Explore,gap-analyzer', text).stdout,
    'Explore: model opus, effort omit — source: handed-in agents.Explore, tier deep\n'
    + 'gap-analyzer: model omit, effort omit — source: shipped default\n');
});

// ---------------------------------------------------------------------------
// the check before a run, and the interface file
// ---------------------------------------------------------------------------

test('validate reports what a freeze in this session would warn about the handed-in ladder', t => {
  const run = scratch(t);
  const check = value => {
    const result = verb(['validate', `--definition=${SAMPLE}`], undefined, session(run, value));
    return JSON.parse(result.stdout).warnings.filter(each => each.startsWith('subagents-'));
  };
  assert.deepEqual(check(null), []);
  assert.deepEqual(check(JSON.stringify(LADDER)), []);
  assert.deepEqual(check(JSON.stringify({ tiers: { huge: {} }, extra: 1 })).map(each => each.split(' — ')[0]), [
    'subagents-error:MAISTER_SUBAGENTS:tiers.huge',
    'subagents-unknown-key:MAISTER_SUBAGENTS:extra',
  ]);
});

test('the interface file declares the variable, the keys a ladder takes and the record a real freeze writes', t => {
  const declared = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugins/maister/interface.json'), 'utf8')).subagents.handed_in;
  assert.equal(declared.variable, VARIABLE);
  assert.equal(declared.state_key, 'orchestrator.options.subagents.handed_in');
  assert.deepEqual(Object.keys(declared.keys).sort(), ['agents', 'tiers']);
  assert.deepEqual(declared.record.source, { type: 'string', required: true, values: ['env', 'file'] });

  const required = Object.keys(declared.record).filter(key => declared.record[key].required);
  const applied = scratch(t);
  freezeRun(applied, JSON.stringify(LADDER));
  const refused = scratch(t);
  freezeRun(refused, 'no-such-ladder.json');
  for (const record of [handedOf(applied), handedOf(refused)]) {
    assert.deepEqual(Object.keys(record).filter(key => !Object.hasOwn(declared.record, key)), [], 'no key the file does not declare');
    assert.deepEqual(required.filter(key => !Object.hasOwn(record, key)), [], 'every required key present');
    assert.ok(declared.record.source.values.includes(record.source));
  }
});
