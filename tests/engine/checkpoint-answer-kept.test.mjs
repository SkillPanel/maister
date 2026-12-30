import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FIXTURES, OPERATOR, freeze, readState, scratch, verb, write } from '../helpers.mjs';

// A person's answer at a checkpoint is replaced by a person's answer alone: a
// default, a decision of the run's or an audit's sent there later is left out
// with a warning, and a write that leaves the answer out keeps it. Every way
// the answer may rightly change stays open.

const DEFINITION = path.join(FIXTURES, 'definitions/optional-step.yml');
const GATE = 'specification-approval';
const AT = '2026-01-05T09:05:00Z';
const LATER = '2026-01-05T11:00:00Z';
const AUDIT = 'Continue to the specification audit';
const PLANNING = 'Continue to planning, skip the audit';
const HELD = { option: 'continue-to-audit', by: 'operator', answered_by: 'dana', at: AT, decision: AUDIT, actor: { kind: 'person', id: 'dana' } };
const MIND = {
  terminal: 'record their new answer as by: operator, with the option they chose',
  driver: 'record the answer they sent, with its name and time',
};
const ROUTES = [['the terminal', null, MIND.terminal], ['a cockpit driver', { kind: 'cockpit', cwd: '/work' }, MIND.driver], ['a dispatch driver', { kind: 'dispatch', cwd: '/work' }, MIND.driver]];

const gateOf = run => readState(run).node_summaries[GATE];
const values = run => readState(run).workflow.nodes[GATE].values;
const send = (run, summary, node = {}) => write(run, { ...(Object.keys(node).length ? { nodes: { [GATE]: node } } : {}), node_summaries: { [GATE]: summary } });
const kept = result => result.stderr.split('\n').filter(line => line.startsWith('warning: answer-kept:'));
const warning = (whose, mind, sent = PLANNING, stands = AUDIT) => `warning: answer-kept:${GATE} — ${whose} "${sent}" at this checkpoint is not recorded: a person answered it, "${stands}", `
  + `and that answer stands. The rest of the write is recorded. If the person really changed their mind, ${mind}`;

/** The run at its first checkpoint, `held` recorded there and the checkpoint completed. */
function answered(t, driver, held = [HELD]) {
  const run = scratch(t);
  freeze(run, { definition: DEFINITION, ...(driver === null ? {} : { orchestrator: { driver } }) });
  write(run, { nodes: { specification: { status: 'completed' } }, node_summaries: { specification: { summary: 'Wrote the specification.' } } });
  if (held !== null) send(run, { decisions: held }, { status: 'completed' });
  return run;
}

/** `option` of `gate` answered with a change, which sends the specification back. */
function sentBack(run, gate, option, driver) {
  const by = driver === null ? {} : { answered_by: 'dana', at: LATER, via: driver.kind };
  const result = verb(['gate-revise', `--state=${run.state}`, `--node=${gate}`, `--option=${option}`], { note: 'Name the limits.', ...by });
  assert.equal(result.code, 0, result.stderr);
  write(run, { nodes: { specification: { status: 'completed' } }, node_summaries: { specification: { summary: 'Named the limits.' } } });
}

for (const [where, driver, mind] of ROUTES) {
  for (const [by, whose] of [['default', 'the run\'s own default'], ['run', 'the run\'s own decision'], ['audit', 'an audit\'s decision']]) {
    test(`at ${where}, a later by: ${by} at a checkpoint leaves the person's answer and what it set, and the rest lands`, t => {
      const run = answered(t, driver);
      const result = send(run, { decisions: [{ option: 'continue-to-planning', by }], headline: 'The limits are named.' }, { status: 'completed' });
      assert.deepEqual(gateOf(run).decisions, [HELD]);
      assert.deepEqual(values(run), { audit_enabled: true }, 'the audit the person asked for still runs');
      assert.equal(gateOf(run).headline, 'The limits are named.');
      assert.equal(gateOf(run).status, 'completed');
      assert.deepEqual(kept(result), [warning(whose, mind)]);
    });
  }

  test(`at ${where}, the run's own flat answer is no person's either, and the same option is left out too`, t => {
    const run = answered(t, driver);
    assert.deepEqual(kept(send(run, { answer: 'continue-to-planning', by: 'default' })), [warning('the run\'s own default', mind)]);
    assert.deepEqual(gateOf(run), { decisions: [HELD], status: 'completed' });
    assert.deepEqual(kept(send(run, { decisions: [{ option: 'continue-to-audit', by: 'default' }] })), [warning('the run\'s own default', mind, AUDIT)]);
    assert.deepEqual(gateOf(run).decisions, [HELD]);
  });

  test(`at ${where}, a write of the checkpoint's decisions without the answer keeps it, and keeps what was sent`, t => {
    const note = { decision: 'The limits are in the appendix', by: 'run', rationale: 'It reads better' };
    for (const [sent, expected] of [[[], [HELD]], [null, [HELD]], [['A note'], [HELD, 'A note']], [[note], [HELD, note]]]) {
      const run = answered(t, driver);
      const result = send(run, { decisions: sent });
      assert.deepEqual(gateOf(run).decisions, expected);
      assert.deepEqual(values(run), { audit_enabled: true });
      assert.deepEqual(kept(result), []);
    }
  });

  test(`at ${where}, the answer sent again beside a default stays the answer, in either order`, t => {
    const own = { option: 'continue-to-planning', by: 'default' };
    for (const items of [[HELD, own], [own, HELD]]) {
      const run = answered(t, driver);
      assert.deepEqual(kept(send(run, { decisions: items })), [warning('the run\'s own default', mind)]);
      assert.deepEqual(gateOf(run).decisions, [HELD]);
      assert.deepEqual(values(run), { audit_enabled: true });
    }
  });

  test(`at ${where}, an answer recorded before its checkpoint is completed is kept as well`, t => {
    const run = answered(t, driver, null);
    send(run, { decisions: [HELD] });
    send(run, { decisions: [{ option: 'continue-to-planning', by: 'default' }] }, { status: 'completed' });
    assert.deepEqual(gateOf(run).decisions, [HELD]);
    assert.deepEqual(values(run), { audit_enabled: true });
  });

  // The ways an answer rightly changes, each as before.

  test(`at ${where}, a person's change of mind takes the answer's place`, t => {
    const run = answered(t, driver);
    const result = send(run, { decisions: [{ option: 'continue-to-planning', answered_by: 'dana', at: LATER }] });
    assert.deepEqual(kept(result), []);
    assert.deepEqual(gateOf(run).decisions.map(item => [item.option, item.by, item.answered_by, item.at]), [['continue-to-planning', 'operator', 'dana', LATER]]);
    assert.deepEqual(values(run), { audit_enabled: false });
  });

  test(`at ${where}, a default taken where nobody could be asked stands, and a person's answer replaces it`, t => {
    const run = answered(t, driver, [{ option: 'continue-to-planning', by: 'default' }]);
    assert.deepEqual(gateOf(run).decisions, [{ option: 'continue-to-planning', by: 'default', decision: PLANNING }]);
    assert.deepEqual(kept(send(run, { decisions: [{ option: 'continue-to-planning', by: 'run' }] })), []);
    assert.equal(gateOf(run).decisions[0].by, 'run');
    send(run, { decisions: [HELD] });
    assert.deepEqual(gateOf(run).decisions, [HELD]);
    assert.deepEqual(values(run), { audit_enabled: true });
  });

  test(`at ${where}, a checkpoint asked again after its own change takes a default, and a person's next answer stands again`, t => {
    const run = answered(t, driver, null);
    sentBack(run, GATE, 'revise-specification', driver);
    const [change] = gateOf(run).decisions;
    assert.equal(change.attempt, 1);
    const result = send(run, { decisions: [{ option: 'continue-to-planning', by: 'default' }] }, { status: 'completed' });
    assert.deepEqual(kept(result), []);
    assert.deepEqual(gateOf(run).decisions, [change, { option: 'continue-to-planning', by: 'default', decision: PLANNING }]);
    send(run, { decisions: [HELD] });
    assert.deepEqual(kept(send(run, { decisions: [{ option: 'continue-to-planning', by: 'default' }] })), [warning('the run\'s own default', mind)]);
    assert.deepEqual(gateOf(run).decisions, [change, HELD]);
  });

  test(`at ${where}, a checkpoint asked again after another one's change takes a default`, t => {
    const run = answered(t, driver);
    write(run, { nodes: { audit: { status: 'completed' } }, node_summaries: { audit: { summary: 'Audited it.' } } });
    sentBack(run, 'audit-approval', 'redo-specification', driver);
    assert.equal(readState(run).workflow.nodes[GATE].status, 'pending');
    const result = send(run, { decisions: [{ option: 'continue-to-planning', by: 'default' }] }, { status: 'completed' });
    assert.deepEqual(kept(result), []);
    assert.equal(gateOf(run).decisions.at(-1).by, 'default');
    assert.deepEqual(values(run), { audit_enabled: false });
  });

  test(`at ${where}, a change recorded as the answer first is still completed by gate-revise, as one decision`, t => {
    const run = answered(t, driver, [{ option: 'revise-specification', answered_by: 'dana', at: AT }]);
    const result = verb(['gate-revise', `--state=${run.state}`, `--node=${GATE}`, '--option=revise-specification'], { note: 'Name the limits.' });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(gateOf(run).decisions.map(item => [item.option, item.attempt, item.answered_by]), [['revise-specification', 1, 'dana']]);
  });
}

test('an answer held with no name is a person\'s, and is kept without gaining a second one', t => {
  const run = answered(t, null, [{ option: 'continue-to-audit' }]);
  const before = gateOf(run).decisions;
  assert.equal(before[0].answered_by, OPERATOR);
  send(run, { decisions: [{ option: 'continue-to-planning', by: 'run' }] });
  assert.deepEqual(gateOf(run).decisions, before);
});

// Under a driver an answer sent as a person's names who gave it: one that names
// nobody never takes the place of one that does.

const DRIVERS = ROUTES.filter(([, driver]) => driver !== null);
const unnamed = result => result.stderr.split('\n').filter(line => line.startsWith('warning: answer-not-the-persons:'));
const noName = (sent = PLANNING) => `warning: answer-not-the-persons:${GATE} — the answer "${sent}" at this checkpoint was sent as a person's with no name and is not recorded: the answer the person gave, "${AUDIT}", `
  + 'stays with its name and time. The rest of the write is recorded. If the person really changed their mind, record the answer they sent, with its name and time';
const passedOn = (who, sent) => `warning: answer-not-the-persons:${GATE} — the answer "${sent}" at this checkpoint was passed on for ${who} without the name of who passed it on and is not recorded: the answer the person gave, `
  + `"${AUDIT}", stays with its name and time. The rest of the write is recorded. If somebody did pass it on, send it again with their name in answered_by`;

/** The checkpoint's request file, answered by `who` with `option` at `at`. */
function request(run, option, who, at, note = null) {
  fs.mkdirSync(path.join(run.dir, 'gates'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, `gates/${GATE}.request.yml`), `version: 1\nnode: ${GATE}\nkind: approval\nquestion: "Continue?"\nmultiple: false\noptions:\n`
    + `  - {id: continue-to-audit, label: "${AUDIT}"}\n  - {id: continue-to-planning, label: "${PLANNING}"}\nasked_at: "2026-01-05T09:00:00Z"\n`
    + `answer:\n  option: ${option}\n  answered_by: ${who}\n  at: "${at}"\n  via: cockpit\n${note === null ? '' : `  note: "${note}"\n`}`);
}

for (const [where, driver] of DRIVERS) {
  for (const file of [false, true]) {
    const beside = file ? 'with the request still there' : 'with no request file';
    test(`at ${where}, ${beside}, another option without a name leaves the named answer, and the rest lands`, t => {
      const forms = [{ decisions: [{ option: 'continue-to-planning' }] }, { decisions: [{ option: 'continue-to-planning', by: 'operator', at: LATER }] },
        { decisions: [{ option: 'continue-to-planning', answered_by: 'operator', at: LATER }] }, { answer: 'continue-to-planning' }, { answer: 'continue-to-planning', at: LATER }];
      for (const form of forms) {
        const run = answered(t, driver);
        if (file) request(run, 'continue-to-audit', 'dana', AT);
        const result = send(run, { ...form, headline: 'The limits are named.' }, { status: 'completed' });
        assert.deepEqual(gateOf(run).decisions, [HELD], JSON.stringify(form));
        assert.deepEqual(values(run), { audit_enabled: true });
        assert.equal(gateOf(run).headline, 'The limits are named.');
        assert.deepEqual(unnamed(result), [noName()], JSON.stringify(form));
      }
    });

    test(`at ${where}, ${beside}, the same option without a name is the held answer, in silence`, t => {
      for (const form of [{ decisions: [{ option: 'continue-to-audit' }] }, { decisions: [{ option: 'continue-to-audit', at: LATER }] }, { answer: 'continue-to-audit' }]) {
        const run = answered(t, driver);
        if (file) request(run, 'continue-to-audit', 'dana', AT);
        const result = send(run, form);
        assert.deepEqual(gateOf(run).decisions, [HELD], JSON.stringify(form));
        assert.deepEqual([...unnamed(result), ...kept(result)], []);
      }
    });
  }

  test(`at ${where}, an answer passed on without the name of who did leaves the held one, and with it takes its place`, t => {
    for (const [option, words] of [['continue-to-planning', PLANNING], ['continue-to-audit', AUDIT]]) {
      const run = answered(t, driver);
      assert.deepEqual(unnamed(send(run, { decisions: [{ option, on_behalf_of: 'Ana' }] })), [passedOn('Ana', words)]);
      assert.deepEqual(gateOf(run).decisions, [HELD]);
      assert.deepEqual(unnamed(send(run, { decisions: [{ option, on_behalf_of: 'Ana', answered_by: 'kim', at: LATER }] })), []);
      assert.deepEqual(gateOf(run).decisions.map(item => [item.option, item.answered_by, item.on_behalf_of]), [[option, 'kim', 'Ana']]);
    }
  });

  test(`at ${where}, an entry with no option, only words, never takes the answer's place`, t => {
    const words = 'Skip the audit this time';
    const cases = [[{ decision: PLANNING }, [noName()]], [PLANNING, [noName()]], [{ decision: PLANNING, by: 'operator', at: LATER }, [noName()]],
      [{ question: 'Continue?', answer: PLANNING, by: 'operator' }, [noName()]], [{ decision: words, by: 'operator' }, [noName(words)]], [{ decision: AUDIT, by: 'operator' }, []]];
    for (const [item, warned] of cases) {
      const run = answered(t, driver);
      const result = send(run, { decisions: [item], headline: 'The limits are named.' });
      assert.deepEqual(gateOf(run).decisions, [HELD], JSON.stringify(item));
      assert.deepEqual(values(run), { audit_enabled: true });
      assert.equal(gateOf(run).headline, 'The limits are named.');
      assert.deepEqual(unnamed(result), warned, JSON.stringify(item));
    }
    // Other words credited to nobody are a note beside the answer, and a named person's words stay theirs.
    for (const item of [{ decision: words }, { decision: words, by: 'operator', answered_by: 'kim', at: LATER, via: 'cockpit' }]) {
      const run = answered(t, driver);
      assert.deepEqual(unnamed(send(run, { decisions: [item] })), []);
      assert.deepEqual(gateOf(run).decisions, [HELD, item]);
      assert.deepEqual(values(run), { audit_enabled: true });
    }
  });

  test(`at ${where}, a held answer passed on for somebody is a person's too`, t => {
    const run = answered(t, driver, [{ ...HELD, on_behalf_of: 'Ana' }]);
    assert.deepEqual(unnamed(send(run, { decisions: [{ option: 'continue-to-planning', on_behalf_of: 'Ana' }] })), [noName()]);
    assert.deepEqual(gateOf(run).decisions, [{ ...HELD, on_behalf_of: 'Ana' }]);
  });

  test(`at ${where}, an answer the driver's request holds since then is that answer, with its name and time`, t => {
    for (const form of [{ answer: 'continue-to-planning' }, { decisions: [{ option: 'continue-to-planning', at: LATER }] }]) {
      const run = answered(t, driver);
      request(run, 'continue-to-planning', 'kim', LATER);
      const result = send(run, form);
      assert.deepEqual(unnamed(result), []);
      assert.deepEqual(gateOf(run).decisions.map(item => [item.option, item.answered_by, item.at, item.via]), [['continue-to-planning', 'kim', LATER, 'cockpit']]);
      assert.deepEqual(values(run), { audit_enabled: false });
    }
    // One left from before the held answer brings nothing back.
    const old = answered(t, driver, [{ ...HELD, at: LATER }]);
    request(old, 'continue-to-planning', 'kim', AT);
    assert.equal(unnamed(send(old, { answer: 'continue-to-planning' })).length, 1);
    assert.equal(gateOf(old).decisions[0].answered_by, 'dana');
  });

  test(`at ${where}, a checkpoint asked again takes an answer without a name, as does one that holds none`, t => {
    const first = answered(t, driver, [{ option: 'continue-to-planning' }]);
    assert.deepEqual(gateOf(first).decisions.map(item => [item.option, item.by, item.answered_by]), [['continue-to-planning', 'operator', OPERATOR]]);

    const again = answered(t, driver);
    write(again, { nodes: { audit: { status: 'completed' } }, node_summaries: { audit: { summary: 'Audited it.' } } });
    sentBack(again, 'audit-approval', 'redo-specification', driver);
    assert.deepEqual(unnamed(send(again, { decisions: [{ option: 'continue-to-planning' }] }, { status: 'completed' })), []);
    assert.equal(gateOf(again).decisions.at(-1).option, 'continue-to-planning');
    assert.deepEqual(values(again), { audit_enabled: false });
  });
}

// A name alone does not show that a person answered again: another option sent
// under one with no time of its own leaves the answer that stands.

const nameAlone = (who, sent = PLANNING, stands = AUDIT) => `warning: answer-not-the-persons:${GATE} — the answer "${sent}" at this checkpoint was sent under the name "${who}" with no time of its own and is not recorded: the answer the person gave, "${stands}", `
  + 'stays with its name and time. The rest of the write is recorded. If the person really changed their mind, record the answer they sent, with its name and time';
const NAMED = { option: 'continue-to-planning', answered_by: 'dana' };

for (const [where, driver] of DRIVERS) {
  test(`at ${where}, another option under a name with no time of its own leaves the held answer, and the rest lands`, t => {
    const forms = [
      [{ decisions: [NAMED] }, 'dana'], [{ decisions: [{ ...NAMED, by: 'operator', via: 'cockpit' }] }, 'dana'], [{ decisions: [{ ...NAMED, at: AT }] }, 'dana'],
      [{ decisions: [{ ...NAMED, answered_by: 'kim' }] }, 'kim'], [{ answer: 'continue-to-planning', answered_by: 'dana' }, 'dana'],
      [{ answer: { option: 'continue-to-planning', answered_by: 'dana' } }, 'dana'], [{ decisions: [HELD, NAMED] }, 'dana'],
    ];
    for (const [form, who] of forms) {
      for (const file of [false, true]) {
        const run = answered(t, driver);
        if (file) request(run, 'continue-to-audit', 'dana', AT);
        const result = send(run, { ...form, headline: 'The limits are named.' }, { status: 'completed' });
        assert.deepEqual(gateOf(run).decisions, [HELD], JSON.stringify(form));
        assert.deepEqual(values(run), { audit_enabled: true });
        assert.equal(gateOf(run).headline, 'The limits are named.');
        assert.deepEqual(unnamed(result), [nameAlone(who)], JSON.stringify(form));
      }
    }
  });

  test(`at ${where}, another option under a name still takes the answer's place with its own time, or passed on for somebody`, t => {
    for (const item of [{ ...NAMED, at: LATER }, { ...NAMED, answered_by: 'kim', at: LATER }, { ...NAMED, answered_by: 'kim', on_behalf_of: 'Ana' }]) {
      const run = answered(t, driver);
      assert.deepEqual(unnamed(send(run, { decisions: [item] })), [], JSON.stringify(item));
      assert.deepEqual(gateOf(run).decisions.map(each => [each.option, each.answered_by, each.at, each.on_behalf_of]), [[item.option, item.answered_by, item.at, item.on_behalf_of]]);
      assert.deepEqual(values(run), { audit_enabled: false });
    }
  });

  test(`at ${where}, the answer the request holds takes the place of the held one under a name alone, with its time and note`, t => {
    // One given later, and one recorded wrongly before under the very same time.
    for (const at of [LATER, AT]) {
      for (const item of [NAMED, { option: 'continue-to-planning' }]) {
        const run = answered(t, driver);
        request(run, 'continue-to-planning', 'dana', at, 'Skip it this once.');
        assert.deepEqual(unnamed(send(run, { decisions: [item] })), [], JSON.stringify(item));
        assert.deepEqual(gateOf(run).decisions.map(each => [each.option, each.answered_by, each.at, each.via, each.note]), [['continue-to-planning', 'dana', at, 'cockpit', 'Skip it this once.']]);
        assert.deepEqual(values(run), { audit_enabled: false });
      }
    }
    // One left from before the held answer proves nothing.
    const old = answered(t, driver, [{ ...HELD, at: LATER }]);
    request(old, 'continue-to-planning', 'dana', AT);
    assert.deepEqual(unnamed(send(old, { decisions: [NAMED] })), [nameAlone('dana')]);
    assert.deepEqual(gateOf(old).decisions, [{ ...HELD, at: LATER }]);
  });

  test(`at ${where}, a checkpoint asked again after a change takes an answer under a name alone`, t => {
    const run = answered(t, driver, null);
    sentBack(run, GATE, 'revise-specification', driver);
    assert.deepEqual(unnamed(send(run, { decisions: [{ ...NAMED, at: LATER }] }, { status: 'completed' })), []);
    assert.equal(gateOf(run).decisions.at(-1).option, 'continue-to-planning');
    const bare = answered(t, driver, null);
    sentBack(bare, GATE, 'revise-specification', driver);
    assert.deepEqual(unnamed(send(bare, { decisions: [NAMED] }, { status: 'completed' })), []);
    assert.equal(gateOf(bare).decisions.at(-1).option, 'continue-to-planning');
  });

  test(`at ${where}, the same option under another name, and a named person's words, are taken as before`, t => {
    const run = answered(t, driver);
    assert.deepEqual(unnamed(send(run, { decisions: [{ option: 'continue-to-audit', answered_by: 'kim' }] })), []);
    assert.equal(gateOf(run).decisions[0].answered_by, 'kim');
    const words = answered(t, driver);
    const item = { decision: PLANNING, by: 'operator', answered_by: 'kim' };
    assert.deepEqual(unnamed(send(words, { decisions: [item] })), []);
    assert.deepEqual(gateOf(words).decisions, [HELD, item]);
  });
}

test('at the terminal, another option under a name with no time is a change of mind, as before', t => {
  const run = answered(t, null);
  assert.deepEqual(unnamed(send(run, { decisions: [NAMED] })), []);
  assert.deepEqual(gateOf(run).decisions.map(item => [item.option, item.answered_by]), [['continue-to-planning', 'dana']]);
});

test('at the terminal, another option without a name is the person\'s change of mind, as before', t => {
  const run = answered(t, null);
  const result = send(run, { decisions: [{ option: 'continue-to-planning' }] });
  assert.deepEqual([...unnamed(result), ...kept(result)], []);
  assert.deepEqual(gateOf(run).decisions.map(item => [item.option, item.answered_by]), [['continue-to-planning', OPERATOR]]);
});
