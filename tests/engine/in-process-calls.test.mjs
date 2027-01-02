import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ENGINE, ENGINE_DIR, FIXTURES, SAMPLE, codexEngine, freeze, gitScratch, reach, readState, run, scratch, scratchPlugin, suspendingEngine, verb, write } from '../helpers.mjs';
import { warmCalls } from '../warm-engine.mjs';

// Most calls of this suite run in a worker that keeps the engine's modules
// loaded (`../warm-engine.mjs`), so what those tests say of a verb holds for a
// person's own call only while the two ways give the same. Here every verb runs
// both ways from the same folder, once accepted and once refused: the exit
// code, stdout, stderr and every file left behind are the same but for the
// times written and a random folder name. A verb added to the engine is added to `CASES`, or the first
// test fails.

const definition = name => path.join(FIXTURES, 'definitions', name);
const OVERLAY = definition('sample.overlay.yml');
const STAMP = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g;
// `scratch-dir` ends the folder it makes on six random characters.
const RANDOM = /\bnotes-\w{6}\b/g;
const masked = text => text.replace(STAMP, '<time>').replace(RANDOM, 'notes-<random>');

/** `call()` with every engine call in a process of its own. */
function spawned(call) {
  const before = process.env.MAISTER_TEST_SPAWN;
  process.env.MAISTER_TEST_SPAWN = '1';
  try {
    return call();
  } finally {
    if (before === undefined) delete process.env.MAISTER_TEST_SPAWN;
    else process.env.MAISTER_TEST_SPAWN = before;
  }
}

/** `call()` and how many engine calls in it ran warm, whatever the suite was started with. */
function warmed(call) {
  const before = process.env.MAISTER_TEST_SPAWN;
  delete process.env.MAISTER_TEST_SPAWN;
  const count = warmCalls.count;
  try {
    const result = call();
    return { result, warm: warmCalls.count - count };
  } finally {
    if (before !== undefined) process.env.MAISTER_TEST_SPAWN = before;
  }
}

/** Every file under `root` and its text, the times and random names masked. */
function filesOf(root) {
  const files = fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
    .map(entry => path.join(entry.parentPath ?? entry.path, entry.name)).sort();
  return Object.fromEntries(files.map(file => [masked(path.relative(root, file)), masked(fs.readFileSync(file, 'latin1'))]));
}

/** Put `root` back to what `copy` holds. */
function restore(root, copy) {
  for (const name of fs.readdirSync(root)) fs.rmSync(path.join(root, name), { recursive: true, force: true });
  fs.cpSync(copy, root, { recursive: true });
}

/** One call made both ways from the same files, each with what it left behind. */
function bothWays(t, root, { engine = ENGINE, args, stdin, env, cwd = root }) {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-both-ways-'));
  t.after(() => fs.rmSync(copy, { recursive: true, force: true }));
  fs.cpSync(root, copy, { recursive: true });
  const outcome = result => ({ code: result.code, stdout: masked(result.stdout), stderr: masked(result.stderr), files: filesOf(root) });
  const process = outcome(spawned(() => run(engine, args, stdin, env, cwd)));
  restore(root, copy);
  const { result, warm } = warmed(() => run(engine, args, stdin, env, cwd));
  return { process, worker: outcome(result), warm };
}

const put = (root, file, text) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), typeof text === 'string' ? text : JSON.stringify(text));
};

const frozen = (t, options) => {
  const at = scratch(t);
  freeze(at, options);
  return at;
};

/** The sample with its verifier step running. */
const reviewing = t => {
  const at = frozen(t, { overlays: [OVERLAY] });
  reach(at, { nodes: { review: { status: 'running' } } });
  return at;
};

const planned = t => {
  const at = scratch(t, { fixture: 'plan' });
  freeze(at);
  at.plan = path.join(at.dir, 'implementation', 'implementation-plan.md');
  return at;
};

const handingOff = t => {
  const at = scratch(t, { type: 'handoff-parent', name: '2026-01-05-handoff' });
  fs.cpSync(path.join(FIXTURES, 'subrun-handoff'), path.join(at.root, '.maister', 'workflows'), { recursive: true });
  freeze(at, { definition: path.join(at.root, '.maister', 'workflows', 'handoff-parent.yml'), task: { title: 'Hand-off', description: 'Probe the store twice.' }, inputs: { topic: 'the store' } });
  write(at, { nodes: { intake: { status: 'completed' } } });
  return at;
};

const converging = t => {
  const at = scratch(t, { type: 'research', name: '2026-10-10-areas' });
  freeze(at, { definition: path.join(ENGINE_DIR, 'workflows/research.yml'), inputs: { question: 'Where do sessions live?' } });
  reach(at, { nodes: { 'solution-convergence': { status: 'running' } } });
  return at;
};

const MISSING = '--state=missing/orchestrator-state.yml';

/**
 * Each verb: the run it starts from, a call that is accepted and one that is
 * refused. `accepted: null` is a verb this edition ships no module for, or one
 * that only succeeds in a git repository, where a call never runs warm.
 */
const CASES = {
  validate: { accepted: () => ({ args: [`--definition=${SAMPLE}`] }), refused: () => ({ args: [`--definition=${definition('broken.yml')}`] }) },
  resolve: { accepted: () => ({ args: [`--definition=${SAMPLE}`, `--overlay=${OVERLAY}`, '--profile=quick'] }), refused: () => ({ args: [`--definition=${definition('broken.yml')}`] }) },
  diagram: { accepted: () => ({ args: [`--definition=${SAMPLE}`] }), refused: () => ({ args: [`--definition=${definition('broken.yml')}`] }) },
  locate: { accepted: () => ({ args: ['--name=research'] }), refused: () => ({ args: ['--name=no-such-workflow'] }) },
  'wave-start': { from: planned, accepted: at => ({ args: [`--plan=${at.plan}`, '--wave=1', '--groups=11'] }), refused: at => ({ args: [`--plan=${at.plan}`, '--wave=1', '--groups=99'] }) },
  'group-done': {
    from: at => {
      const run = planned(at);
      put(run.dir, 'implementation/.work-log-entry.md', 'Did the group.\n');
      verb(['wave-start', `--plan=${run.plan}`, '--wave=1', '--groups=11']);
      return run;
    },
    accepted: at => ({ args: [`--plan=${at.plan}`, '--groups=11', `--entry-file=${path.join(at.dir, 'implementation', '.work-log-entry.md')}`] }),
    refused: at => ({ args: [`--plan=${at.plan}`, '--groups=99', `--entry-file=${path.join(at.dir, 'implementation', '.work-log-entry.md')}`] }),
  },
  'write-state': {
    accepted: at => ({ args: [`--state=${at.state}`, '--next'], stdin: { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'Mapped the scope — done.' } } } }),
    refused: at => ({ args: [`--state=${at.state}`], stdin: { nodes: { nowhere: { status: 'completed' } } } }),
  },
  'gate-request': {
    from: t => {
      const at = frozen(t);
      write(at, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'Mapped the scope.' } } });
      return { ...at, engine: suspendingEngine(t) };
    },
    accepted: at => ({ engine: at.engine, args: [`--state=${at.state}`, '--node=approval'] }),
    refused: at => ({ engine: at.engine, args: [`--state=${at.state}`, '--node=nowhere'] }),
  },
  'gate-answer': { accepted: null, refused: at => ({ args: [`--state=${at.state}`, '--node=approval'], stdin: { option: 'continue' } }) },
  'gate-prepare': { accepted: null, refused: at => ({ args: [`--state=${at.state}`, '--node=approval'] }) },
  'gate-revise': {
    from: t => {
      const at = frozen(t, { definition: definition('revise.yml') });
      reach(at, { nodes: { review: { status: 'completed' } } });
      return at;
    },
    accepted: at => ({ args: [`--state=${at.state}`, '--node=review-approval', '--option=send-back'], stdin: { note: 'Tighten the intro' } }),
    refused: at => ({ args: [`--state=${at.state}`, '--node=review-approval', '--option=nothing'], stdin: { note: 'Tighten the intro' } }),
  },
  'ask-again': {
    from: t => {
      const at = frozen(t);
      write(at, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'Mapped the scope.', decisions: [{ question_id: 'reminder-until', question: 'Until when may a reminder be sent?', answer: '18:00', by: 'operator' }] } } });
      return at;
    },
    accepted: at => ({ args: [`--state=${at.state}`, '--choice=reminder-until'], stdin: { words: 'Ask me that one again' } }),
    refused: at => ({ args: [`--state=${at.state}`, '--choice=nothing-here'], stdin: { words: 'Ask me that one again' } }),
  },
  'move-base': { accepted: null, refused: at => ({ args: [`--state=${at.state}`] }) },
  'update-branch-result': { accepted: null, refused: at => ({ args: [`--state=${at.state}`], stdin: {} }) },
  'run-complete': {
    from: t => {
      const at = frozen(t, { definition: definition('optional-step.yml') });
      const ids = Object.keys(readState(at).workflow.nodes);
      reach(at, { nodes: Object.fromEntries(ids.slice(-1).map(id => [id, { status: 'completed' }])) });
      write(at, { task: { status: 'completed' } });
      return at;
    },
    accepted: at => ({ args: [`--state=${at.state}`] }), refused: () => ({ args: [MISSING] }),
  },
  'prior-context': { accepted: at => ({ args: [`--state=${at.state}`] }), refused: () => ({ args: [MISSING] }) },
  'run-context': { accepted: at => ({ args: [`--state=${at.state}`, '--node=analysis'] }), refused: at => ({ args: [`--state=${at.state}`, '--node=nowhere'] }) },
  'node-brief': { accepted: at => ({ args: [`--state=${at.state}`, '--node=analysis'] }), refused: at => ({ args: [`--state=${at.state}`, '--node=nowhere'] }) },
  'gate-brief': {
    from: t => {
      const at = frozen(t);
      write(at, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'Mapped the scope.' } } });
      return at;
    },
    accepted: at => ({ args: [`--state=${at.state}`, '--node=approval', '--json', '--picker=rich'] }),
    refused: at => ({ args: [`--state=${at.state}`, '--node=nowhere'] }),
  },
  'area-brief': { from: converging, accepted: at => ({ args: [`--state=${at.state}`, '--node=solution-convergence', '--area=storage'] }), refused: at => ({ args: [`--state=${at.state}`, '--node=nowhere', '--check'] }) },
  'finding-brief': {
    from: t => {
      const at = frozen(t, { definition: definition('finding-review.yml') });
      reach(at, { nodes: { review: { status: 'running' } } });
      put(at.dir, 'verification/verification-findings.json', { findings: [{ id: 'empty-upload', severity: 'critical', title: 'Server crashes on an empty upload', evidence: 'src/upload.ts:42 reads body.length of undefined', options: [{ label: 'Guard the empty body', description: 'Return 400 before reading the body' }], recommended: 0, reason: 'One guard closes the crash' }] });
      return at;
    },
    accepted: at => ({ args: [`--state=${at.state}`, '--node=review', '--findings-file=verification/verification-findings.json'] }),
    refused: at => ({ args: [`--state=${at.state}`, '--node=nowhere', '--findings-file=verification/verification-findings.json'] }),
  },
  'resume-check': { accepted: at => ({ args: [`--state=${at.state}`] }), refused: () => ({ args: [MISSING] }) },
  'subrun-path': { accepted: at => ({ args: [`--state=${at.state}`, '--node=research'] }), refused: at => ({ args: [`--state=${at.state}`, '--node=analysis'] }) },
  'subrun-handoff': { from: handingOff, accepted: at => ({ args: [`--state=${at.state}`, '--node=first'] }), refused: at => ({ args: [`--state=${at.state}`, '--node=nowhere'] }) },
  import: {
    from: t => {
      const at = frozen(t);
      put(at.root, 'sources/report.md', '# Report\n');
      return at;
    },
    accepted: at => ({ args: [`--state=${at.state}`, '--to=analysis/context', '--from=sources/report.md'] }),
    refused: at => ({ args: [`--state=${at.state}`, '--to=analysis/context', '--from=sources/nothing.md'] }),
  },
  'sync-plan': { from: planned, accepted: at => ({ args: [`--plan=${at.plan}`] }), refused: at => ({ args: [`--plan=${path.join(at.dir, 'implementation', 'nothing.md')}`] }) },
  'draw-pages': { accepted: at => ({ args: [`--state=${at.state}`] }), refused: () => ({ args: [MISSING] }) },
  'dispatch-model': { accepted: () => ({ args: ['--agent=spec-auditor', '--host=claude'] }), refused: () => ({ args: ['--agent=spec-auditor', '--host=nowhere'] }) },
  'review-brief': { from: reviewing, accepted: null, refused: () => ({ args: [MISSING] }) },
  'browser-scenarios': { accepted: null, refused: at => ({ args: [`--state=${at.state}`, '--node=nowhere'] }) },
  'findings-merge': { from: reviewing, accepted: null, refused: at => ({ args: [`--state=${at.state}`] }) },
  'project-profile': { accepted: () => ({ args: [], stdin: { type: 'library' } }), refused: () => ({ args: [], stdin: 'not json' }) },
  'runner-result': {
    from: reviewing,
    accepted: at => ({ args: [`--state=${at.state}`, '--node=review'], stdin: { result: 'verdict', verdict: 'passed', report_path: 'verification/implementation-verification.md', findings_path: 'verification/findings.json', html_path: 'verification/implementation-verification.html', counts: { critical: 0, warning: 0, info: 0, fixed: 0 } } }),
    refused: at => ({ args: [`--state=${at.state}`, '--node=nowhere'], stdin: {} }),
  },
  'runner-step': { from: reviewing, accepted: at => ({ args: [`--state=${at.state}`, '--node=review'] }), refused: at => ({ args: [`--state=${at.state}`, '--node=nowhere'] }) },
  'in-flight': { from: reviewing, accepted: at => ({ args: [`--state=${at.state}`, '--node=review', '--record=code-risk:verification/risk.json'] }), refused: at => ({ args: [`--state=${at.state}`, '--node=nowhere', '--record=code-risk:verification/risk.json'] }) },
  'state-digest': { accepted: at => ({ args: [`--state=${at.state}`] }), refused: at => ({ args: [`--state=${at.state}.none`] }) },
  'scratch-dir': { accepted: at => ({ args: ['--for=notes', `--state=${at.state}`] }), refused: () => ({ args: ['--for=Not A Label'] }) },
  reference: { accepted: () => ({ args: ['--at=skills/workflow-engine/references/gates.md § Choosing a stop option'] }), refused: () => ({ args: ['--at=skills/workflow-engine/references/nothing.md'] }) },
};

test('every verb of the engine has a call made both ways', () => {
  const verbs = [...run(ENGINE, ['--help']).stdout.matchAll(/^usage: workflow\.mjs (\S+)/gm)].map(match => match[1]);
  assert.ok(verbs.length > 30, 'the usage lines were read');
  assert.deepEqual(Object.keys(CASES).sort(), verbs.sort());
});

for (const [name, { from = frozen, accepted, refused }] of Object.entries(CASES)) {
  for (const [kind, call] of Object.entries({ accepted, refused })) {
    if (call === null) continue;
    test(`${name}, ${kind}: a worker's call gives what a process gives`, t => {
      const at = from(t);
      const { args, ...rest } = call(at);
      const { process, worker, warm } = bothWays(t, at.root, { ...rest, args: [name, ...args] });
      assert.equal(process.code === 0, kind === 'accepted', `exit ${process.code}: ${process.stdout}${process.stderr}`);
      assert.equal(warm, 1, 'the second call ran in the worker');
      assert.deepEqual(worker, process);
    });
  }
}

// ---------------------------------------------------------------------------
// one call sees nothing of the call before it
// ---------------------------------------------------------------------------

test('two warm calls in a row each have their own environment, folder, stdin and output', t => {
  const [one, two] = [frozen(t), frozen(t)];
  const shown = (at, session) => verb(['node-brief', `--state=${at.state}`, '--node=analysis'], undefined, { CLAUDE_CODE_SESSION_ID: session });
  const { warm } = warmed(() => {
    for (const [at, session] of [[one, 'first-session'], [two, 'second-session']]) assert.equal(shown(at, session).code, 0);
    // Neither the session of the call before nor its folder is there for a call that brings none.
    assert.equal(verb(['node-brief', `--state=${one.state}`, '--node=analysis']).code, 0);
    const refused = verb(['write-state', `--state=${one.state}`], 'not json');
    assert.notEqual(refused.code, 0);
    const listed = verb(['validate', `--definition=${SAMPLE}`, '--short']);
    assert.equal(listed.code, 0, 'the exit code of the call before is gone');
    assert.equal(listed.stderr, '', 'and so is its stderr');
    const empty = verb(['write-state', `--state=${one.state}`]);
    assert.notEqual(empty.code, 0, 'and its stdin');
  });
  assert.equal(warm, 6);
  const named = (at, session) => Object.entries(filesOf(at.root)).some(([file, text]) => file.includes(session) || text.includes(session));
  assert.deepEqual([named(one, 'first-session'), named(one, 'second-session'), named(two, 'first-session'), named(two, 'second-session')], [true, false, false, true]);
});

test('a warm call leaves this process where it was: its folder, environment and exit code', t => {
  const at = frozen(t);
  const before = [process.cwd(), JSON.stringify(process.env), process.exitCode];
  warmed(() => run(ENGINE, ['node-brief', `--state=${at.state}`, '--node=nowhere'], undefined, { CLAUDE_CODE_SESSION_ID: 'a-session' }, at.root));
  assert.deepEqual([process.cwd(), JSON.stringify(process.env), process.exitCode], before);
});

// ---------------------------------------------------------------------------
// the calls that get a process of their own
// ---------------------------------------------------------------------------

test('a call that brings a variable read once, or runs in a git repository, or an unknown script gets a process', t => {
  const at = frozen(t);
  const brief = state => ['node-brief', `--state=${state}`, '--node=analysis'];
  const none = call => assert.equal(warmed(call).warm, 0);
  for (const name of ['PATH', 'HOME', 'USER', 'NODE_OPTIONS', 'MAISTER_STDIN_IDLE_MS', 'MAISTER_NO_OPEN', 'A_VARIABLE_ADDED_LATER']) {
    none(() => verb(brief(at.state), undefined, { [name]: process.env[name] ?? '' }));
  }
  const repository = gitScratch(t);
  spawned(() => freeze(repository));
  none(() => verb(brief(repository.state)));
  none(() => run(path.join(ENGINE_DIR, '..', 'standards-discover', 'scripts', 'check-findings.mjs'), []));
  none(() => spawned(() => verb(brief(at.state))));
  assert.equal(warmed(() => verb(brief(at.state))).warm, 1, 'the same call with none of these is warm');
});

test('a script that does not load is reported by a process, in Node\'s own words', t => {
  const engine = scratchPlugin(t);
  fs.appendFileSync(engine, '\nthis is not a script\n');
  const { result, warm } = warmed(() => run(engine, ['--help']));
  assert.equal(warm, 0);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /SyntaxError/);
});

test('a scratch copy edited between two calls is read afresh, and a build beside it keeps its own host', t => {
  const at = frozen(t);
  const engine = scratchPlugin(t);
  const asked = script => run(script, ['dispatch-model', '--agent=spec-auditor', '--host=nowhere']).stderr;
  const { warm } = warmed(() => {
    assert.doesNotMatch(asked(engine), /edited here/);
    const module = path.join(path.dirname(engine), 'lib/dispatch-model.mjs');
    fs.writeFileSync(module, `${fs.readFileSync(module, 'utf8')}\nprocess.stderr.write('edited here');\n`);
    assert.match(run(engine, ['dispatch-model', '--agent=spec-auditor', '--host=claude']).stderr, /edited here/);
    const refusal = script => run(script, ['write-state', `--state=${at.state}`], { nodes: { nowhere: { status: 'completed' } } }).stderr;
    const source = refusal(ENGINE);
    assert.notEqual(refusal(codexEngine()), source, 'each names its own plugin folder');
    assert.equal(refusal(ENGINE), source);
  });
  assert.equal(warm, 5);
});
