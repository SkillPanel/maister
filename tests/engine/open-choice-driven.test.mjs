import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

import { ENGINE, FIXTURES, freeze, freezePatch, landedRequest, maskRoot, readState, run as runScript, scratch, suspendingEngine } from '../helpers.mjs';
import { shellPath } from '../../plugins/maister/lib/shell-path.mjs';
import { refreshIndex } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-index.mjs';
import { picksAt, runChoices } from '../../plugins/maister/skills/workflow-engine/scripts/lib/open-choices.mjs';
import { CHECKPOINT_OPEN_RISK, GATE_REQUEST, REQUEST_CHOICE } from '../../plugins/maister/skills/workflow-engine/scripts/lib/interface-shapes.mjs';

// What a driver is told of an open product choice: the gate's request carries
// the choice as data beside the options, none of them recommended, and no line
// a driver reads from the checkpoint or its document itself. And what a
// driver sends back: the five folding steps of `references/gates.md`, *A
// checkpoint answered with picks*, replayed with file edits, then the write
// that turns the block into recorded answers.

const GATE = 'review-approval';
const QUESTION = 'Can a book that is lent out join the reading queue?';
const NAME = 'choice-can-a-book-that-is-lent-a9f51352';
const CHOICE = `Your choice: ${QUESTION} → Yes — it waits for its return | No`;
const WAYS = [{ id: 'way-1', way: 'Yes', brings: 'it waits for its return' }, { id: 'way-2', way: 'No' }];
/** What a driver builds for itself from the checkpoint and its document, so no request says it. */
const DRIVER_BUILT = ['opening', 'first_risk', 'left_out'];

function lands(run, patch) {
  const result = runScript(ENGINE, ['write-state', `--state=${run.state}`], patch);
  assert.equal(result.code, 0, result.stderr);
}

/**
 * The request of the review loop's first checkpoint, whose draft declares a delivery scope and a brief, on disk as
 * `text`; the definition picks the brief as the checkpoint's subject. `explanations` explain its choices.
 */
function requestWith(t, { text, draft = {}, review = {}, explanations = null }) {
  const run = scratch(t);
  const dir = path.join(run.dir, '..', '..', 'definitions');
  fs.mkdirSync(dir, { recursive: true });
  const definition = path.join(dir, 'asking.yml');
  fs.writeFileSync(definition, fs.readFileSync(path.join(FIXTURES, 'definitions/revise.yml'), 'utf8')
    .replace('{doc: outputs/draft.md}', '{delivery_scope: outputs/delivery-scope.yml, brief: outputs/draft.md}')
    .replace(/^display:\r?\n/m, head => `${head}  subjects:\n    ${GATE}: draft.brief\n`));
  fs.copyFileSync(path.join(FIXTURES, 'definitions/revise.md'), path.join(dir, 'asking.md'));
  freeze(run, { definition });
  fs.mkdirSync(path.join(run.dir, 'outputs'), { recursive: true });
  fs.copyFileSync(path.join(FIXTURES, 'runs/team-calendar-sharing/outputs/delivery-scope.yml'), path.join(run.dir, 'outputs/delivery-scope.yml'));
  fs.writeFileSync(path.join(run.dir, 'outputs/draft.md'), text);
  // Two notes to review fill the list beside the brief, so the scope is a file only the request names.
  const notes = ['outputs/loans.md', 'outputs/returns.md'];
  for (const file of notes) fs.writeFileSync(path.join(run.dir, file), '# Notes\n');
  lands(run, {
    nodes: { draft: { status: 'completed', values: { needs_figures: false } }, figures: { status: 'skipped' }, 'side-note': { status: 'completed' }, review: { status: 'completed' } },
    node_summaries: { draft: { summary: 'Drafted.', artifacts: notes.map(file => ({ path: file, role: 'review' })), ...draft }, review: { summary: 'Reviewed the guide. It reads well.', ...review } },
  });
  const patch = path.join(run.dir, '.state-patch.json');
  if (explanations !== null) fs.writeFileSync(patch, JSON.stringify({ explanations }));
  const result = runScript(ENGINE, ['gate-brief', `--state=${run.state}`, `--node=${GATE}`, '--request',
    ...(explanations === null ? [] : ['--choices=explained', `--patch-file=${patch}`])]);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('the request carries each open choice with its explanation and the files after the review list, and no line a driver builds itself', t => {
  const text = '# Guide\n\n## TL;DR\nYou get a "queue"\nfor lent books. It is short.\nLeft out: covers and ratings.\n\n## Open Questions / Risks\n- None.\n';
  const review = { risks: ['open: Two readers may want one book. Nothing orders them.'] };
  for (const file of [text, text.replace(/\n/g, '\r\n')]) {
    const request = requestWith(t, {
      text: file,
      draft: { risks: [CHOICE, { risk: 'A lent book may never return. It then waits.', tag: 'later', step: 'publish' }, 'trade-off: no covers'] },
      review,
      explanations: { [NAME]: 'Yes keeps the\nbook "waiting".' },
    });
    const { checkpoint } = request.context;
    // The document has an opening and a line on what it leaves out, and the checkpoint a risk that is no choice.
    assert.deepEqual(checkpoint.subject, { path: 'outputs/draft.md', kind: 'brief' });
    assert.ok(checkpoint.risks.open.some(risk => risk.risk.startsWith('Two readers may want one book.') && !risk.choice));
    assert.deepEqual(DRIVER_BUILT.filter(key => Object.hasOwn(request, key)), []);

    assert.deepEqual(request.choices, [{ choice: NAME, question: QUESTION, ways: WAYS, node: 'draft', explanation: 'Yes keeps the book \'waiting\'.' }]);
    assert.deepEqual(checkpoint.more_artifacts, ['outputs/delivery-scope.yml']);
    assert.deepEqual(request.context.artifacts, [...checkpoint.review.map(each => each.path), 'outputs/delivery-scope.yml']);
    assert.deepEqual(request.options.map(option => [option.id, option.effect, option.recommended]),
      [['publish-draft', 'continue', undefined], ['send-back', 'revise', undefined], ['abandon', 'stop', undefined]]);
    assert.deepEqual(Object.keys(request).filter(key => !Object.hasOwn(GATE_REQUEST, key)), []);
    assert.deepEqual(Object.keys(request.choices[0]).filter(key => !Object.hasOwn(REQUEST_CHOICE, key)), []);
    const asked = checkpoint.risks.open.find(risk => risk.choice === NAME);
    assert.deepEqual(Object.keys(asked).filter(key => !Object.hasOwn(CHECKPOINT_OPEN_RISK, key)), []);
    assert.ok(!Object.hasOwn(checkpoint, 'picks'), 'nothing was picked yet');
  }

  // With no open choice the request carries neither the choices nor any of the three.
  const plain = requestWith(t, { text, review });
  assert.deepEqual([...DRIVER_BUILT, 'choices'].filter(key => Object.hasOwn(plain, key)), []);
});

// ---------------------------------------------------------------------------
// the answer a driver sends back
// ---------------------------------------------------------------------------

const SECOND = 'Who may remove a book?';
const SECOND_CHOICE = `Your choice: ${SECOND} → Its owner | Anyone`;
const THIRD = 'How long may a book be lent?';
const THIRD_CHOICE = `Your choice: ${THIRD} → Two weeks | No limit`;
const MARKED = `# Draft\n\n## TL;DR\nYou get a queue.\n\n## Open Questions / Risks\n- ${[CHOICE, SECOND_CHOICE, THIRD_CHOICE].join('\n- ')}\n`;
const WHO = { answered_by: 'dana', at: '2026-01-05T09:05:00Z', via: 'cockpit' };

const entryAt = (run, gate = GATE) => readState(run).workflow.nodes[gate];
const countsAt = (run, gate = GATE) => [entryAt(run, gate).status, entryAt(run, gate).attempt, entryAt(run, gate).asked_again];
const namesOf = run => runChoices(readState(run)).map(each => each.choice);
const patchFile = run => path.join(run.dir, '.state-patch.json');

/** One engine call that must land, under `engine`. */
function call(engine, args, stdin) {
  const result = runScript(engine, args, stdin);
  assert.equal(result.code, 0, `${args[0]}: ${result.stderr}`);
  return result;
}

const write = (engine, run, patch) => call(engine, ['write-state', `--state=${run.state}`], patch);

/** The review loop under a driver that suspends, at its first checkpoint, three choices marked in its draft; `definition` edits the definition. */
function driven(t, engine, { text = MARKED, definition = source => source } = {}) {
  const run = scratch(t);
  const dir = path.join(run.root, 'definitions');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'driven.yml'), `${definition(fs.readFileSync(path.join(FIXTURES, 'definitions/revise.yml'), 'utf8'))}document_kinds:\n  draft: {doc: document}\n`);
  fs.copyFileSync(path.join(FIXTURES, 'definitions/revise.md'), path.join(dir, 'driven.md'));
  freeze(run, { definition: path.join(dir, 'driven.yml'), orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } });
  fs.mkdirSync(path.join(run.dir, 'outputs'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, 'outputs/draft.md'), text);
  closeDraft(engine, run);
  return run;
}

/** The steps before the first checkpoint, recorded. */
function closeDraft(engine, run) {
  write(engine, run, { nodes: { draft: { status: 'completed', values: { needs_figures: false } } }, node_summaries: { draft: { summary: 'Drafted.' } } });
  if (entryAt(run, 'figures').status !== 'skipped') write(engine, run, { nodes: { figures: { status: 'skipped' }, 'side-note': { status: 'completed' } } });
  write(engine, run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed.' } } });
}

/** Suspends the run on `gate`; returns the request as built, its file left as a driver's edition writes one. */
function suspend(engine, run, { gate = GATE, flags = [] } = {}) {
  call(engine, ['gate-request', `--state=${run.state}`, `--node=${gate}`, ...flags]);
  const request = landedRequest(run, gate);
  fs.writeFileSync(requestFile(run, gate), ['version: 1', `node: ${gate}`, 'kind: approval', `question: "${request.question}"`, 'options:',
    ...request.options.map(option => `  - {id: ${option.id}, label: "${option.label}"}`), 'asked_at: "2026-01-05T09:00:00Z"', 'answer: null', ''].join('\n'));
  refreshIndex(run.dir);
  return request;
}

const requestFile = (run, gate = GATE) => path.join(run.dir, 'gates', `${gate}.request.yml`);

/** The lines of an answer block, every text value quoted, `indent` deep. */
function blockLines(block, indent) {
  const pad = ' '.repeat(indent);
  return Object.entries(block).flatMap(([key, value]) => {
    if (Array.isArray(value)) return [`${pad}${key}: [${value.map(each => JSON.stringify(each)).join(', ')}]`];
    if (value !== null && typeof value === 'object') return [`${pad}${key}:${Object.keys(value).length ? '' : ' {}'}`, ...blockLines(value, indent + 2)];
    return [`${pad}${key}: ${JSON.stringify(value)}`];
  });
}

const edit = (file, change) => fs.writeFileSync(file, change(fs.readFileSync(file, 'utf8')));

/** Step 1 of the passage, as a session reads it: why the answer is refused, or null. */
function refusedBefore(request, { option, picks = {}, ask_first: first = [] }) {
  const asked = new Map(request.choices.map(each => [each.choice, each.ways.map(way => way.id)]));
  const names = Object.keys(picks);
  if (option !== 'choices' && first.length) return 'ask_first beside another option';
  if (option === 'choices' && !names.length && !first.length) return 'neither';
  if (![...names, ...first].every(name => asked.has(name))) return 'unknown name';
  if (names.some(name => typeof picks[name] === 'string' && !asked.get(name).includes(picks[name]))) return 'unknown way';
  return names.some(name => first.includes(name)) ? 'in both' : null;
}

/** Steps 2 to 5, in the passage's order, each written as a session writes it with editor tools. */
const STEPS = {
  2: (run, block, gate) => edit(requestFile(run, gate), text => `${text.slice(0, text.search(/^answer:/m))}answer:\n${blockLines(block, 2).join('\n')}\n`),
  3: (run, block, gate) => edit(run.state, text => {
    const at = text.indexOf('\nnode_summaries:');
    const lines = `    answer:\n${blockLines(block, 6).join('\n')}\n`;
    const summaries = text.slice(at).replace(/^ {4}answer:\n(?: {6}.*\n)*/m, '');
    const head = `\n  ${gate}:\n`;
    return text.slice(0, at) + (summaries.includes(head) ? summaries.replace(head, () => head + lines) : `${summaries}  ${gate}:\n${lines}`);
  }),
  4: (run, block, gate) => edit(run.state, text => text.replace(new RegExp(`^    ${gate}: \\{.*$`, 'm'), line => {
    if (line.includes('status: pending')) return line;
    const held = key => Number(new RegExp(`\\b${key}: (\\d+)`).exec(line)?.[1] ?? (key === 'attempt' ? 1 : 0));
    const counts = `status: pending, attempt: ${held('attempt') + 1}, asked_again: ${held('asked_again') + 1}`;
    return line.replace(/, (?:attempt|asked_again): \d+/g, '').replace(/status: \w+/, counts);
  })),
  5: run => edit(run.state, text => text.replace(/^ {2}gate_pending: .*$(?:\n {4}.*$)*/m, '  gate_pending: null')),
};

/** One pass over the folding steps, up to `last`; a pass over a run whose marker is null writes nothing. */
function fold(run, request, block, { last = 5, gate = GATE } = {}) {
  assert.equal(refusedBefore(request, block), null);
  if (readState(run).orchestrator.gate_pending === null) return 'GATE-ALREADY-ANSWERED';
  for (const step of [2, 3, 4, 5].filter(each => each <= last)) STEPS[step](run, block, gate);
  return 'folded';
}

const revalidate = (engine, run) => call(engine, ['write-state', `--state=${run.state}`, '--next'], {});
const picksBlock = (picks, more = {}) => ({ option: 'choices', ...(picks === null ? {} : { picks }), ...more, ...WHO });
const recorded = (run, gate = GATE) => picksAt(readState(run), gate).map(item => [item.choice, item.way, item.answer]);

test('several picks, one in own words, are recorded with the driver\'s name and time, and the second request asks for approval', t => {
  const engine = suspendingEngine(t);
  const run = driven(t, engine);
  const request = suspend(engine, run);
  const [one, two, three] = namesOf(run);
  assert.deepEqual(request.choices.map(each => each.choice), [one, two, three]);
  assert.ok(request.options.every(option => !option.recommended));

  const block = picksBlock({ [one]: 'way-1', [two]: { other: 'Its owner, or me: "the admin"' }, [three]: 'way-2' }, { actor: { kind: 'person', id: 'dana' }, grants: ['x'] });
  fold(run, request, block);
  const printed = revalidate(engine, run).stdout;
  assert.deepEqual(picksAt(readState(run), GATE)[0], {
    decision: `${QUESTION} Yes`, by: 'operator', choice: NAME, question: QUESTION, way: 'way-1', answer: 'Yes', node: 'draft', ...WHO, actor: { kind: 'person', id: 'dana' },
  });
  assert.deepEqual(recorded(run).slice(1), [[two, undefined, 'Its owner, or me: "the admin"'], [three, 'way-2', 'No limit']]);
  const summary = readState(run).node_summaries[GATE];
  assert.ok(!Object.hasOwn(summary, 'answer'), 'the block is gone');
  assert.ok(summary.decisions.every(item => !Object.hasOwn(item, 'option')), 'the checkpoint is not answered');
  assert.deepEqual(countsAt(run), ['pending', 2, 1]);
  assert.match(printed, new RegExp(`^chosen: ${QUESTION.replace('?', '\\?')} Yes\\ncorrect: outputs/draft\\.md — `, 'm'));
  assert.equal(printed.split('\n').filter(line => line.startsWith('then: node-brief ')).length, 1);
  assert.doesNotMatch(printed, /^explain:/m);

  const again = suspend(engine, run);
  assert.ok(!Object.hasOwn(again, 'choices'));
  assert.deepEqual(again.options.filter(option => option.recommended).map(option => option.id), ['publish-draft']);
  assert.deepEqual(again.context.checkpoint.picks.map(each => each.answer), ['Yes', 'Its owner, or me: "the admin"', 'No limit']);
});

test('each name in ask_first is explained in the next request, nothing recorded for it, and the call goes only with its file', t => {
  const engine = suspendingEngine(t);
  const run = driven(t, engine);
  const request = suspend(engine, run);
  const [one, two, three] = namesOf(run);
  fold(run, request, picksBlock({ [three]: 'way-1' }, { ask_first: [one, two] }));
  const result = revalidate(engine, run);
  const lines = result.stdout.split('\n');
  const at = lines.indexOf(`explain: ${QUESTION}`);
  assert.ok(at > lines.findIndex(line => line.startsWith('chosen: ')), 'after the pick\'s own lines');
  assert.equal(lines[at + 1], `explain: ${SECOND}`);
  const target = `gate-request --state=${shellPath(run.state)} --node=${GATE} --choices=explained --patch-file=${shellPath(patchFile(run))}`;
  assert.ok(lines[at + 2].startsWith(`then: write {"explanations": {"${one}": "<`) && lines[at + 2].includes(`"${two}": "<`) && lines[at + 2].endsWith(`, then run ${target}`), lines[at + 2]);
  assert.equal(lines.filter(line => line.startsWith('then: ')).length, 1, 'one call goes on');
  assert.doesNotMatch(result.stdout, /^## Gate/m, 'no brief prints another call');
  assert.deepEqual(recorded(run), [[three, 'way-1', 'Two weeks']]);

  const refused = (flags, file, code, pattern) => {
    if (file !== null) fs.writeFileSync(patchFile(run), file);
    const before = fs.readFileSync(run.state, 'utf8');
    const answer = runScript(engine, ['gate-request', `--state=${run.state}`, ...flags]);
    assert.equal(answer.code, code, answer.stdout + answer.stderr);
    assert.match(answer.stderr, pattern);
    assert.equal(fs.readFileSync(run.state, 'utf8'), before);
  };
  const named = [`--node=${GATE}`, '--choices=explained', `--patch-file=${patchFile(run)}`];
  refused(['--choices=ask'], '{}', 2, /--choices only with --node/);
  refused([`--node=${GATE}`, '--choices=later'], null, 2, /--choices takes ask, past or explained/);
  refused([`--node=${GATE}`, '--choices=explained'], null, 2, /needs --patch-file/);
  refused(named, '{"explanation": "Words."}', 2, /"explanations" alone/);
  refused(named, `{"explanations": {"${one}": " "}}`, 2, /"explanations" alone/);
  refused(named, '{"explanations": {"choice-nobody-asked-12345678": "Words."}}', 1, /^state-choice-unknown: .*choice-nobody-asked-12345678/);

  fs.writeFileSync(patchFile(run), JSON.stringify({ explanations: { [one]: 'Yes keeps the\nbook "waiting".', [two]: 'Its owner alone, or anyone.' } }));
  const next = suspend(engine, run, { flags: named.slice(1) });
  assert.deepEqual(next.choices.map(each => [each.choice, each.explanation]), [[one, 'Yes keeps the book \'waiting\'.'], [two, 'Its owner alone, or anyone.']]);
  assert.deepEqual(next.choices.flatMap(each => Object.keys(each)).filter(key => !Object.hasOwn(REQUEST_CHOICE, key)), []);
  assert.ok(next.options.every(option => !option.recommended));
  assert.ok(!fs.existsSync(patchFile(run)), 'the file is used up');
});

test('a session that ends after any folding step, then a second identical one, counts and records everything once', t => {
  const engine = suspendingEngine(t);
  for (const last of [1, 2, 3, 4, 5]) {
    const run = driven(t, engine);
    const request = suspend(engine, run);
    const [one, two] = namesOf(run);
    const block = picksBlock({ [one]: 'way-1', [two]: 'way-2' });
    fold(run, request, block, { last });
    if (last < 5) {
      // A write that lands before the marker is null leaves the block to the pass that clears it.
      write(engine, run, { node_summaries: { review: { summary: 'Reviewed twice.' } } });
      assert.deepEqual(recorded(run), [], `after step ${last}`);
      assert.equal(fold(run, request, block), 'folded');
    }
    assert.equal(fold(run, request, block), 'GATE-ALREADY-ANSWERED');
    // Until a write records the block, the checkpoint is not asked again: the person has answered.
    for (const args of [['gate-request', `--state=${run.state}`, `--node=${GATE}`], ['gate-brief', `--state=${run.state}`, `--node=${GATE}`, '--request']]) {
      const early = runScript(engine, args);
      assert.equal(early.code, 1);
      assert.match(early.stderr, /^gate-brief-not-askable: .*write-state --state=\S+ --next/);
    }
    // Any later write records it, and one more finds nothing to do.
    write(engine, run, { node_summaries: { review: { summary: 'Reviewed again.' } } });
    assert.deepEqual(recorded(run), [[one, 'way-1', 'Yes'], [two, 'way-2', 'Anyone']], `after step ${last}`);
    assert.deepEqual(countsAt(run), ['pending', 2, 1], `after step ${last}`);
    const held = readState(run).node_summaries[GATE];
    assert.doesNotMatch(revalidate(engine, run).stdout, /^chosen:/m);
    assert.deepEqual(readState(run).node_summaries[GATE], held);
    assert.equal(fold(run, request, block), 'GATE-ALREADY-ANSWERED');
  }
});

test('a plain continue from an older driver leaves every choice open, with who and when', t => {
  const engine = suspendingEngine(t);
  const run = driven(t, engine);
  suspend(engine, run);
  STEPS[2](run, { option: 'publish-draft', ...WHO }, GATE);
  edit(run.state, text => `${text.replace(new RegExp(`^( {4}${GATE}: \\{.*status: )\\w+`, 'm'), '$1completed')}  ${GATE}:\n    answer: "publish-draft"\n`);
  STEPS[5](run);
  revalidate(engine, run);
  const items = readState(run).node_summaries[GATE].decisions;
  assert.equal(items[0].option, 'publish-draft');
  assert.deepEqual(items.slice(1).map(item => [item.decision, item.left_open, item.answered_by, item.at]),
    [QUESTION, SECOND, THIRD].map(question => [`Left open: ${question}`, true, WHO.answered_by, WHO.at]));
  assert.deepEqual(runChoices(readState(run)).map(each => each.state), ['left-open', 'left-open', 'left-open']);
});

test('a request file a driver wrote its own lines into is answered as one without them, with no refusal and no warning', t => {
  const engine = suspendingEngine(t);
  const answered = lines => {
    const run = driven(t, engine);
    const said = [];
    const heard = result => said.push(maskRoot(result.stdout, run.root), maskRoot(result.stderr, run.root));
    const asked = () => {
      const request = suspend(engine, run);
      edit(requestFile(run), text => text.replace(/^options:$/m, () => [...lines, 'options:'].join('\n')));
      assert.equal(DRIVER_BUILT.every(key => Object.hasOwn(landedRequest(run, GATE), key)), lines.length > 0);
      heard(call(engine, ['resume-check', `--state=${run.state}`, '--no-open']));
      return request;
    };
    const request = asked();
    const [one, two, three] = namesOf(run);
    fold(run, request, picksBlock({ [one]: 'way-1', [two]: 'way-2', [three]: 'way-1' }));
    heard(revalidate(engine, run));
    assert.deepEqual(recorded(run), [[one, 'way-1', 'Yes'], [two, 'way-2', 'Anyone'], [three, 'way-1', 'Two weeks']]);

    // With every choice answered the checkpoint itself is asked, and continued.
    asked();
    STEPS[2](run, { option: 'publish-draft', ...WHO }, GATE);
    STEPS[3](run, { option: 'publish-draft', ...WHO }, GATE);
    edit(run.state, text => text.replace(new RegExp(`^( {4}${GATE}: \\{.*status: )\\w+`, 'm'), '$1completed'));
    STEPS[5](run);
    heard(revalidate(engine, run));
    assert.equal(entryAt(run).status, 'completed');
    const decision = readState(run).node_summaries[GATE].decisions.find(item => item.option === 'publish-draft');
    assert.deepEqual([decision.by, decision.answered_by, decision.at], ['operator', WHO.answered_by, WHO.at]);
    return { said, summary: readState(run).node_summaries[GATE], entry: entryAt(run) };
  };
  const plain = answered([]);
  assert.deepEqual(answered(['opening: "You get a queue."', 'first_risk: "Two readers may want one book."', 'left_out: "covers and ratings."']), plain);
  assert.doesNotMatch(plain.said.join('\n'), /opening:|first_risk|left_out/);
});

test('picks a driver passed on name the line of the change they may have finished, and the run goes on with or without a reply', t => {
  const engine = suspendingEngine(t);
  const run = driven(t, engine);
  const names = namesOf(run);
  const sent = runScript(engine, ['gate-revise', `--state=${run.state}`, `--node=${GATE}`, '--option=send-back'], { note: 'Say who looks at it' });
  assert.equal(sent.code, 0, sent.stderr);
  closeDraft(engine, run);
  write(engine, run, { node_summaries: { draft: { change_replies: [{ line: 1, result: 'partly', reason: 'It is asked here.' }] } } });
  fold(run, suspend(engine, run), picksBlock(Object.fromEntries(names.map(name => [name, 'way-1']))));
  const printed = revalidate(engine, run).stdout.split('\n').filter(line => /^(reply|then): /.test(line));
  assert.deepEqual(printed.map(line => line.slice(0, 45)), ['reply: line 1 "Say who looks at it" stands as', 'then: node-brief --state=' + run.state.replaceAll('\\', '/').slice(0, 20)]);
  const onward = call(engine, printed[1].slice('then: '.length).split(' ')).stdout;
  assert.match(onward, /^ask it: gate-request /m);
  assert.equal(suspend(engine, run).asked[0].result, 'partly', 'nothing sent: the next request says what stood');
});

test('after two picks the first revise is revision 1 with ten left, and no patch sets the count it rests on', t => {
  const engine = suspendingEngine(t);
  const run = driven(t, engine);
  for (const name of namesOf(run).slice(0, 2)) {
    fold(run, suspend(engine, run), picksBlock({ [name]: 'way-1' }));
    revalidate(engine, run);
  }
  assert.deepEqual(countsAt(run), ['pending', 3, 2]);
  // The count rides on the checkpoint's revise option; the driven summary names no revise.
  const sendBack = () => JSON.parse(call(engine, ['gate-brief', `--state=${run.state}`, `--node=${GATE}`, '--checkpoint']).stdout)
    .options.find(option => option.id === 'send-back');
  assert.deepEqual(sendBack().revision, { n: 1, max: 10 });
  assert.deepEqual(sendBack().reruns.map(each => each.node)[0], 'draft');
  assert.doesNotMatch(call(engine, ['gate-brief', `--state=${run.state}`, `--node=${GATE}`, '--oneline']).stdout, /revise: /);

  const sent = write(engine, run, { nodes: { [GATE]: { asked_again: 9 } } });
  assert.match(sent.stderr, new RegExp(`^note: ignored the supplied workflow\\.nodes\\.${GATE}\\.asked_again; `, 'm'));
  assert.deepEqual(countsAt(run), ['pending', 3, 2]);

  const revise = () => runScript(engine, ['gate-revise', `--state=${run.state}`, `--node=${GATE}`, '--option=send-back'], { note: 'Tighten the intro' });
  const first = revise();
  assert.equal(first.code, 0, first.stderr);
  const decision = readState(run).node_summaries[GATE].decisions.find(item => item.option === 'send-back');
  assert.equal(decision.attempt, 1);
  assert.deepEqual(countsAt(run), ['pending', 4, 2], 'the reset keeps the count');
  assert.deepEqual(recorded(run).map(([, way]) => way), ['way-1', 'way-1']);
  closeDraft(engine, run);
  assert.deepEqual(sendBack().revision, { n: 2, max: 10 });

  // Ten revises, whatever the picks between them: the tenth lands, the eleventh does not.
  edit(run.state, text => text.replace(new RegExp(`^( {4}${GATE}: \\{.*attempt: )4`, 'm'), '$112'));
  assert.deepEqual(sendBack().revision, { n: 10, max: 10 });
  const tenth = revise();
  assert.equal(tenth.code, 0, tenth.stderr);
  closeDraft(engine, run);
  assert.equal(sendBack(), undefined, 'no revise is left to offer');
  const eleventh = revise();
  assert.equal(eleventh.code, 1);
  assert.match(eleventh.stderr, /^revise-budget-exhausted: /);
});

const DRAWN = 'direction-approval';
const DIRECTIONS = `name: directions
version: 1
nodes:
  alternatives:
    uses: direct:alternatives
    needs: []
    outputs:
      artifacts: {alternatives: analysis/alternatives.md, decision_areas: analysis/decision-areas.json}
  sketches:
    uses: direct:sketches
    needs: [alternatives]
    outputs:
      artifacts: {mockups: analysis/mockups}
  ${DRAWN}:
    type: gate
    needs: [alternatives, sketches]
    ask: "Which direction should the brief build on?"
    options:
      choose-direction: {effect: continue, marks: direction}
      comment-on-screen: {effect: revise, reruns: sketches, turn: comment}
      stop-design: stop
`;

/** A run at a gate that chooses a direction, two of them drawn as v001, a product choice open. */
function drawn(t, engine) {
  const run = scratch(t, { type: 'product-design', name: '2026-01-05-directions' });
  const file = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(run.dir, name)), { recursive: true });
    fs.writeFileSync(path.join(run.dir, name), text);
  };
  file('defs/directions.yml', DIRECTIONS);
  file('defs/directions.md', '# Directions\n\n## `alternatives`\n\nWrite.\n\n## `sketches`\n\nDraw.\n');
  const ids = [['calm', 'Calm list'], ['bold', 'Bold board']];
  const version = (name, parent, changed) => {
    file(`analysis/mockups/versions/${name}/index.html`, '<!doctype html>\n');
    file(`analysis/mockups/versions/${name}/manifest.json`, JSON.stringify({
      version: name, screens: ids.map(([id, title]) => ({ slug: `${id}-main`, title: `${title} screen`, changed: changed.includes(`${id}-main`) })),
      areas: [{ id: 'direction', title: 'Direction', options: ids.map(([id, title]) => ({ id, title, screens: [`${id}-main`] })) }],
    }));
    return { version: name, created: '2026-01-05T08:00:00Z', note: name, parent, changed };
  };
  const index = versions => file('analysis/mockups/versions/index.json', JSON.stringify({ latest: versions.at(-1).version, versions }));
  // The definition lives beside the project, not in the run it freezes.
  fs.renameSync(path.join(run.dir, 'defs'), path.join(run.root, 'defs'));
  fs.rmSync(run.dir, { recursive: true, force: true });
  freeze(run, { definition: path.join(run.root, 'defs/directions.yml'), orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } });
  const markdown = '# Directions\n\nBoth, whole.\n';
  file('analysis/alternatives.md', markdown);
  file('analysis/decision-areas.json', JSON.stringify({
    version: 1, source: { path: 'analysis/alternatives.md', sha256: createHash('sha256').update(markdown).digest('hex') },
    areas: [{
      id: 'direction', area: 'Direction', question: 'Which whole direction should the screens take?', why: 'Every later rule follows.', directions: true,
      recommendation: { alternative: 'calm', reason: 'Fewest steps' },
      alternatives: ids.map(([id, title]) => ({ id, title, description: `${title} as the whole screen.`, pros: ['Plain'], cons: ['Less'], key_pro: 'Plain', key_con: 'Less' })),
    }],
  }));
  const first = version('v001', null, []);
  index([first]);
  write(engine, run, { nodes: { alternatives: { status: 'completed' } }, node_summaries: { alternatives: { summary: 'Written.', risks: [CHOICE] } } });
  write(engine, run, { nodes: { sketches: { status: 'completed' } }, node_summaries: { sketches: { summary: 'Drawn.' } } });
  return { run, redraw: () => index([first, version('v002', 'v001', ['calm-main'])]) };
}

test('after a drawing round and a pick, the question still names what the round drew', t => {
  const engine = suspendingEngine(t);
  const { run, redraw } = drawn(t, engine);
  call(engine, ['gate-revise', `--state=${run.state}`, `--node=${DRAWN}`, '--option=comment-on-screen'], { note: 'Bigger words.' });
  redraw();
  write(engine, run, { nodes: { sketches: { status: 'completed' } }, node_summaries: { sketches: { summary: 'Drawn again.' } } });
  const headline = 'Drawn again for your comment: Calm list screen in Calm list.';
  const request = suspend(engine, run, { gate: DRAWN });
  assert.equal(request.context.checkpoint.headline, headline);

  fold(run, request, picksBlock({ [NAME]: 'way-2' }), { gate: DRAWN });
  revalidate(engine, run);
  assert.deepEqual(countsAt(run, DRAWN), ['pending', 3, 1]);
  const again = suspend(engine, run, { gate: DRAWN });
  assert.ok(!Object.hasOwn(again, 'choices'));
  assert.equal(again.context.checkpoint.headline, headline);
});

test('the explain line of a driver\'s answer says which way the step leans, or what is missing', t => {
  for (const [part, said] of [['Leaning: No — a reader has it', 'Leaning: No, because a reader has it.'], ['No leaning: nobody says who waits', 'No leaning: nobody says who waits.']]) {
    const engine = suspendingEngine(t);
    const run = driven(t, engine, { text: `# Draft\n\n## TL;DR\nA book waits.\n\n## Open Questions / Risks\n- ${CHOICE} | ${part}\n` });
    const request = suspend(engine, run);
    fold(run, request, picksBlock(null, { ask_first: [NAME] }));
    assert.ok(revalidate(engine, run).stdout.split('\n').includes(`explain: ${QUESTION} — ${said}`), part);
  }
});

/** A dispatched run at its closing checkpoint: a held choice of `choosing`, and an open product choice on it and on `tidy`. */
function atClosing(t) {
  const engine = suspendingEngine(t, { policy: JSON.parse(fs.readFileSync(path.join(FIXTURES, 'policy/questions.json'), 'utf8')) });
  const run = scratch(t);
  const send = patch => write(engine, run, patch);
  send(freezePatch({ definition: path.join(FIXTURES, 'definitions/held-closing.yml'), orchestrator: { options: { ceiling: 'advice' }, driver: { kind: 'dispatch', cwd: '/work' } } }).patch);
  send({ nodes: { outline: { status: 'completed' } }, node_summaries: { outline: { summary: 'Outlined.' } } });
  send({ nodes: { 'outline-approval': { status: 'completed' } }, node_summaries: { 'outline-approval': { decisions: [{ option: 'continue-past-outline' }] } } });
  send({ nodes: { choosing: { status: 'running' } } });
  const options = [{ id: 'a', label: 'Choice A', recommended: true }, { id: 'b', label: 'Choice B' }];
  send({ node_summaries: { choosing: { question_set: { questions: [{ id: 'choosing-choice', question: 'Which finish?', options, triage: { version: 1, class: 'approve', family: 'area-family' } }] } } } });
  send({ nodes: { choosing: { status: 'completed', values: { wants_audit: false } }, audit: { status: 'skipped' } }, node_summaries: { choosing: { summary: 'Chose.', risks: [CHOICE] } } });
  send({ nodes: { tidy: { status: 'completed' }, closing: { status: 'running' } }, node_summaries: { tidy: { summary: 'Tidied.', risks: [SECOND_CHOICE] } } });
  return { engine, run };
}

test('the closing checkpoint folds the same way: the pick recorded, the other choice explained, then its continue approves what is held', t => {
  const held = 'held-approval';
  const { engine, run } = atClosing(t);
  const request = suspend(engine, run, { gate: held });
  const [one, two] = request.choices.map(each => each.choice);
  fold(run, request, picksBlock({ [one]: 'way-2' }, { ask_first: [two] }), { gate: held });
  const { stdout } = revalidate(engine, run);
  assert.deepEqual(recorded(run, held), [[one, 'way-2', 'No']]);
  assert.match(stdout, /^explain: Who may remove a book\?\nthen: write \{"explanations": .*--node=held-approval --choices=explained /m);
  assert.ok(!Object.hasOwn(readState(run).node_summaries[held], 'answer'));

  // Asked again for the choice that is left, its plain continue leaves that one open and approves.
  assert.deepEqual(suspend(engine, run, { gate: held }).choices.map(each => each.choice), [two]);
  STEPS[2](run, { option: 'continue', ...WHO }, held);
  edit(run.state, text => text.replace(new RegExp(`^( {4}${held}: \\{.*status: )\\w+`, 'm'), '$1completed').replace(`\n  ${held}:\n`, `\n  ${held}:\n    answer: "continue"\n`));
  STEPS[5](run);
  revalidate(engine, run);
  const items = readState(run).node_summaries[held].decisions;
  assert.ok(items.some(item => item.question_id === 'choosing-choice' && item.answered_by === WHO.answered_by), 'the held choice is approved');
  assert.deepEqual(items.filter(item => item.left_open).map(item => item.choice), [two]);
  assert.deepEqual(recorded(run, held).map(([name]) => name), [one]);
});

test('a pick beside a change at the closing checkpoint is recorded the same way', t => {
  const held = 'held-approval';
  const { engine, run } = atClosing(t);
  const request = suspend(engine, run, { gate: held });
  const [one, two] = request.choices.map(each => each.choice);
  const block = { option: 'revise-choosing', picks: { [one]: 'way-2' }, note: 'Take the other finish.', ...WHO };
  assert.equal(refusedBefore(request, block), null);
  for (const step of [2, 3]) STEPS[step](run, block, held);
  edit(run.state, text => text.replace(new RegExp(`^( {4}${held}: \\{.*status: )\\w+`, 'm'), '$1completed'));
  STEPS[5](run);
  const early = reviseWith(engine, run, { gate: held, option: 'revise-choosing', note: block.note });
  assert.equal(early.code, 1, early.stdout);
  assert.match(early.stderr, /^revise-gate-not-current: the answer at held-approval is in the state file but not recorded yet/);

  assert.match(revalidate(engine, run).stdout, /^next: gate-revise --state=\S+ --node=held-approval --option=revise-choosing with the note/m);
  const sent = reviseWith(engine, run, { gate: held, option: 'revise-choosing', note: block.note });
  assert.equal(sent.code, 0, sent.stderr);
  assert.deepEqual(recorded(run, held), [[one, 'way-2', 'No']]);
  const items = readState(run).node_summaries[held].decisions;
  assert.deepEqual(items.filter(item => Object.hasOwn(item, 'option')).map(item => [item.option, item.attempt, item.note]), [['revise-choosing', 1, block.note]]);
  assert.deepEqual(items.filter(item => item.left_open), []);
  assert.deepEqual(runChoices(readState(run)).map(each => [each.choice, each.state]), [[one, 'answered'], [two, 'unanswered']]);
  assert.equal(entryAt(run, 'choosing').status, 'pending');
  const text = priorOf(engine, run);
  assert.ok(text.includes(`${CHOICE} — answered: No\n`), text);
  assert.match(text, /^Note: Take the other finish\.$/m);
});

test('a block that breaks its shape is refused with nothing written, and a real option named choices is answered by it', t => {
  const engine = suspendingEngine(t);
  const refusals = run => {
    const [one, two] = namesOf(run);
    return [
      [picksBlock(null), 'state-gate-answer-invalid'],
      [picksBlock({}, { ask_first: [] }), 'state-gate-answer-invalid'],
      [picksBlock({ [one]: 'way-1' }, { ask_first: [one] }), 'state-gate-answer-invalid'],
      [{ ...picksBlock({ [one]: 'way-1' }, { ask_first: [two] }), option: 'publish-draft' }, 'state-gate-answer-invalid'],
      [picksBlock({ [one]: ['way-1'] }), 'state-gate-answer-invalid'],
      [picksBlock({ [one]: 'way-1', [two]: 'way-9' }), 'state-choice-unknown'],
      [picksBlock(null, { ask_first: ['choice-nobody-asked-12345678'] }), 'state-choice-unknown'],
    ];
  };
  const count = 7;
  for (let index = 0; index < count; index += 1) {
    const run = driven(t, engine);
    const request = suspend(engine, run);
    const [block, code] = refusals(run)[index];
    assert.notEqual(Array.isArray(Object.values(block.picks ?? {})[0]) ? 'a list' : refusedBefore(request, block), null, 'the session refuses it first');
    for (const step of [2, 3, 4, 5]) STEPS[step](run, block, GATE);
    const before = fs.readFileSync(run.state, 'utf8');
    const result = runScript(engine, ['write-state', `--state=${run.state}`, '--next'], {});
    assert.equal(result.code, 1, `${JSON.stringify(block)}: ${result.stdout}`);
    assert.match(result.stderr, new RegExp(`^${code}: `));
    assert.equal(fs.readFileSync(run.state, 'utf8'), before);
  }

  // The same block in a patch is refused, before the request and beside the request it answers.
  const patched = driven(t, engine);
  const [one] = namesOf(patched);
  const send = () => {
    const before = fs.readFileSync(patched.state, 'utf8');
    const result = runScript(engine, ['write-state', `--state=${patched.state}`], { node_summaries: { [GATE]: { answer: picksBlock({ [one]: 'way-1' }) } } });
    assert.equal(result.code, 1, result.stdout);
    assert.match(result.stderr, /^state-choices-answer-in-patch: .*Record the driver's answer with gate-answer instead, never by hand.*re-validation write, write-state --next with \{\}/);
    assert.equal(fs.readFileSync(patched.state, 'utf8'), before);
  };
  send();
  const request = suspend(engine, patched);
  STEPS[2](patched, picksBlock({ [one]: 'way-1' }), GATE);
  STEPS[5](patched);
  send();
  assert.deepEqual(recorded(patched), []);
  assert.ok(request.choices.length);

  // A checkpoint that really offers an option named `choices`.
  const real = { definition: source => source.replaceAll('publish-draft', 'choices') };
  const named = driven(t, engine, real);
  suspend(engine, named);
  for (const step of [2, 3]) STEPS[step](named, { option: 'choices', ...WHO }, GATE);
  edit(named.state, text => text.replace(new RegExp(`^( {4}${GATE}: \\{.*status: )\\w+`, 'm'), '$1completed'));
  STEPS[5](named);
  revalidate(engine, named);
  assert.equal(readState(named).node_summaries[GATE].decisions[0].option, 'choices');
  assert.equal(entryAt(named).status, 'completed');
  const picked = driven(t, engine, real);
  fold(picked, suspend(engine, picked), picksBlock({ [one]: 'way-1' }));
  revalidate(engine, picked);
  assert.deepEqual(recorded(picked), [[one, 'way-1', 'Yes']]);
  assert.equal(entryAt(picked).status, 'pending');
});

test('picks beside another option are taken apart: the picks recorded as picks, the option as the answer, and an unrelated write lands', t => {
  const engine = suspendingEngine(t);
  const run = driven(t, engine);
  const request = suspend(engine, run);
  const [one, two, three] = namesOf(run);
  const block = { option: 'publish-draft', picks: { [one]: 'way-1', [two]: { other: 'Its owner' } }, note: 'Ship it.', ...WHO };
  assert.equal(refusedBefore(request, block), null, 'the session takes it');
  // Folded as a plain answer is: the block whole in both places, the line ended by its option.
  for (const step of [2, 3]) STEPS[step](run, block, GATE);
  statusLine(run, 'completed');
  STEPS[5](run);

  // The first write after it is about something else: it lands, and records both.
  const landed = write(engine, run, { node_summaries: { review: { summary: 'Reviewed twice.' } } });
  assert.doesNotMatch(landed.stderr, /held-answer-unrecorded/);
  assert.equal(readState(run).node_summaries.review.summary, 'Reviewed twice.');
  assert.deepEqual(recorded(run), [[one, 'way-1', 'Yes'], [two, undefined, 'Its owner']]);
  const items = readState(run).node_summaries[GATE].decisions;
  const answer = items.find(item => Object.hasOwn(item, 'option'));
  assert.deepEqual([answer.option, answer.by, answer.note, answer.answered_by, answer.at], ['publish-draft', 'operator', 'Ship it.', WHO.answered_by, WHO.at]);
  assert.ok(!Object.hasOwn(answer, 'picks'));
  assert.deepEqual(picksAt(readState(run), GATE).map(item => [item.answered_by, item.at]), [[WHO.answered_by, WHO.at], [WHO.answered_by, WHO.at]]);
  assert.deepEqual(items.filter(item => item.left_open).map(item => item.choice), [three], 'only the choice not picked is left open');
  assert.ok(!Object.hasOwn(readState(run).node_summaries[GATE], 'answer'), 'the block is gone');
  assert.equal(entryAt(run).status, 'completed');

  // The re-validation and a later write record nothing twice.
  const held = readState(run).node_summaries[GATE];
  revalidate(engine, run);
  write(engine, run, { node_summaries: { review: { summary: 'Reviewed again.' } } });
  assert.deepEqual(readState(run).node_summaries[GATE], held);

  // The same block in a patch is no way in.
  const patched = driven(t, engine);
  suspend(engine, patched);
  const before = fs.readFileSync(patched.state, 'utf8');
  const sent = runScript(engine, ['write-state', `--state=${patched.state}`], { node_summaries: { [GATE]: { answer: block } } });
  assert.equal(sent.code, 1, sent.stdout);
  assert.match(sent.stderr, /^state-choices-answer-in-patch: /);
  assert.equal(fs.readFileSync(patched.state, 'utf8'), before);
});

test('picks beside another option folded by all five steps, the line left pending, close the checkpoint, which is not asked again', t => {
  const engine = suspendingEngine(t);
  const run = driven(t, engine);
  const request = suspend(engine, run);
  const [one, two, three] = namesOf(run);
  const before = countsAt(run);
  const block = { option: 'publish-draft', picks: { [one]: 'way-1' }, ...WHO };
  assert.equal(fold(run, request, block), 'folded');
  assert.equal(entryAt(run).status, 'pending');

  const printed = revalidate(engine, run).stdout;
  assert.deepEqual(recorded(run), [[one, 'way-1', 'Yes']]);
  const items = readState(run).node_summaries[GATE].decisions;
  assert.deepEqual(items.filter(item => Object.hasOwn(item, 'option')).map(item => [item.option, item.by]), [['publish-draft', 'operator']]);
  assert.deepEqual(items.filter(item => item.left_open).map(item => item.choice), [two, three]);
  assert.deepEqual(countsAt(run), ['completed', before[1], before[2]], 'closed as a plain answer is, its counts as before the fold raised them');
  assert.doesNotMatch(printed, new RegExp(`node-brief[^\\n]*--node=${GATE}`), 'the checkpoint is not briefed again');
  const brief = runScript(engine, ['gate-brief', `--state=${run.state}`, `--node=${GATE}`]);
  assert.equal(brief.code, 1, brief.stdout);
  assert.match(brief.stderr, /^gate-brief-already-answered: .*\(publish-draft\)/, 'the checkpoint is not a question still to ask');
});

// ---------------------------------------------------------------------------
// a careless close beside a request that holds an option and picks
// ---------------------------------------------------------------------------

/** The answer in the request alone, and the checkpoint closed with `items` instead: by a patch, or (`byHand`) edited into the state. */
function closedWith(engine, run, block, items, { byHand = false } = {}) {
  STEPS[2](run, block, GATE);
  if (!byHand) {
    return write(engine, run, { orchestrator: { gate_pending: null }, nodes: { [GATE]: { status: 'completed' } }, node_summaries: { [GATE]: { decisions: items } } });
  }
  edit(run.state, text => {
    const at = text.indexOf('\nnode_summaries:');
    return `${text.slice(0, at).replace(new RegExp(`(^    ${GATE}: \\{.*status: )\\w+`, 'm'), '$1completed')}${text.slice(at)}  ${GATE}:\n    decisions:\n${items.map(item => `      - {${Object.entries(item).map(([key, value]) => `${key}: ${value}`).join(', ')}}\n`).join('')}`;
  });
  STEPS[5](run);
  return write(engine, run, {});
}

test('an entry nobody gave, beside a request that holds an option and picks, gives way to the request\'s answer and its picks', t => {
  const engine = suspendingEngine(t);
  for (const item of [{ option: 'abandon', by: 'run' }, { option: 'abandon', by: 'default' }, { option: 'abandon' }, { option: 'abandon', by: 'operator', answered_by: 'operator' }]) {
    for (const byHand of [false, true]) {
      const run = driven(t, engine);
      suspend(engine, run);
      const [one, two, three] = namesOf(run);
      const block = { option: 'publish-draft', picks: { [one]: 'way-1', [two]: { other: 'Its owner, or me' } }, note: 'Ship it.', ...WHO };
      const at = JSON.stringify({ item, byHand });
      const landed = closedWith(engine, run, block, [item], { byHand });
      const { decisions } = readState(run).node_summaries[GATE];
      const [answer, ...others] = decisions.filter(each => Object.hasOwn(each, 'option'));
      assert.deepEqual(others, [], at);
      assert.deepEqual([answer.option, answer.by, answer.note, answer.answered_by, answer.at, answer.via], ['publish-draft', 'operator', 'Ship it.', WHO.answered_by, WHO.at, WHO.via], at);
      assert.ok(!Object.hasOwn(answer, 'picks'));
      assert.deepEqual(picksAt(readState(run), GATE).map(each => [each.choice, each.way, each.answer, each.answered_by, each.at]),
        [[one, 'way-1', 'Yes', WHO.answered_by, WHO.at], [two, undefined, 'Its owner, or me', WHO.answered_by, WHO.at]], at);
      assert.deepEqual(decisions.filter(each => each.left_open).map(each => each.choice), [three], at);
      assert.equal(entryAt(run).status, 'completed');
      assert.equal(landed.stderr.split('\n').filter(line => /^warning: answer-(kept|not-the-persons):/.test(line)).length, 1, `${at}: ${landed.stderr}`);

      const held = readState(run).node_summaries[GATE];
      write(engine, run, {});
      write(engine, run, { node_summaries: { review: { summary: 'Reviewed again.' } } });
      assert.deepEqual(readState(run).node_summaries[GATE], held, 'nothing is recorded twice');
    }
  }
});

test('the request\'s own option closed without its picks records them too, and picks that cannot be recorded never refuse the write', t => {
  const engine = suspendingEngine(t);
  const run = driven(t, engine);
  suspend(engine, run);
  const [one, two, three] = namesOf(run);
  closedWith(engine, run, { option: 'publish-draft', picks: { [one]: 'way-1' }, ...WHO }, [{ option: 'publish-draft', ...WHO }]);
  assert.deepEqual(recorded(run), [[one, 'way-1', 'Yes']]);
  assert.deepEqual(readState(run).node_summaries[GATE].decisions.filter(each => each.left_open).map(each => each.choice), [two, three]);

  const wrong = driven(t, engine);
  suspend(engine, wrong);
  const landed = closedWith(engine, wrong, { option: 'publish-draft', picks: { [one]: 'way-9' }, ...WHO }, [{ option: 'abandon', by: 'run' }]);
  assert.match(landed.stderr, new RegExp(`^warning: request-picks-unrecorded:${GATE} — the request holds answers to open choices that cannot be recorded: .*way-9.*\\. The checkpoint's own answer is recorded, and the rest of this write landed$`, 'm'));
  assert.deepEqual(recorded(wrong), []);
  assert.equal(readState(wrong).node_summaries[GATE].decisions.find(each => Object.hasOwn(each, 'option')).option, 'publish-draft');
  assert.doesNotMatch(write(engine, wrong, {}).stderr, /request-picks-unrecorded/, 'said once');
});

test('another person\'s answer recorded by name takes no pick from the request', t => {
  const engine = suspendingEngine(t);
  const run = driven(t, engine);
  suspend(engine, run);
  const [one] = namesOf(run);
  closedWith(engine, run, { option: 'publish-draft', picks: { [one]: 'way-1' }, ...WHO }, [{ option: 'publish-draft', answered_by: 'kim', at: '2026-01-05T11:00:00Z', via: 'cockpit' }]);
  assert.deepEqual(recorded(run), []);
  assert.equal(readState(run).node_summaries[GATE].decisions[0].answered_by, 'kim');
});

// ---------------------------------------------------------------------------
// answers beside a change
// ---------------------------------------------------------------------------

const priorOf = (engine, run) => call(engine, ['prior-context', `--state=${run.state}`]).stdout;
const reviseWith = (engine, run, { gate = GATE, option, note = 'Shorten the intro.' }) =>
  runScript(engine, ['gate-revise', `--state=${run.state}`, `--node=${gate}`, `--option=${option}`], { note, answered_by: WHO.answered_by, at: WHO.at });

test('a pick beside a change: the pick is an answer, the change is the revise, and the reworked step reads the pick as settled', t => {
  const engine = suspendingEngine(t);
  for (const linePending of [false, true]) {
    const run = driven(t, engine);
    const request = suspend(engine, run);
    const [one, two, three] = namesOf(run);
    const note = linePending ? 'Shorten the intro.\nName the author.' : 'Shorten the intro.';
    const block = { option: 'send-back', picks: { [one]: 'way-1' }, note, ...WHO };
    assert.equal(refusedBefore(request, block), null, 'the session takes it');
    for (const step of linePending ? [2, 3, 4] : [2, 3]) STEPS[step](run, block, GATE);
    if (!linePending) statusLine(run, 'completed');
    STEPS[5](run);

    // The write that records the answer comes first, and the refusal names it.
    const before = fs.readFileSync(run.state, 'utf8');
    const early = reviseWith(engine, run, { option: 'send-back', note });
    assert.equal(early.code, 1, early.stdout);
    assert.match(early.stderr, /^revise-gate-not-current: the answer at review-approval is in the state file but not recorded yet.*Run write-state --state=\S+ --next with \{\} first/);
    assert.equal(fs.readFileSync(run.state, 'utf8'), before);

    const { stdout } = revalidate(engine, run);
    assert.doesNotMatch(stdout, /^## /m, 'no step is briefed before the reset');
    assert.deepEqual(stdout.split('\n').filter(line => line.startsWith('next: ')),
      [`next: gate-revise --state=${shellPath(run.state)} --node=${GATE} --option=send-back with the note — before anything else runs`]);
    const sent = reviseWith(engine, run, { option: 'send-back', note });
    assert.equal(sent.code, 0, sent.stderr);

    assert.deepEqual(recorded(run), [[one, 'way-1', 'Yes']]);
    const items = readState(run).node_summaries[GATE].decisions;
    const revises = items.filter(item => Object.hasOwn(item, 'option'));
    assert.deepEqual(revises.map(item => [item.option, item.attempt, item.reruns, item.note, item.answered_by, item.at]),
      [['send-back', 1, 'draft', note, WHO.answered_by, WHO.at]]);
    assert.ok(items.every(item => item.left_open !== true), 'a change goes past no choice');
    assert.deepEqual(runChoices(readState(run)).map(each => each.state), ['answered', 'unanswered', 'unanswered']);
    assert.equal(entryAt(run, 'draft').status, 'pending');

    // The step that runs again is told the answer, and the note as the change, not as something that overrules it.
    const text = priorOf(engine, run);
    assert.ok(text.includes(`${CHOICE} — answered: Yes\n`), text);
    assert.doesNotMatch(text, /the later note stands/);
    assert.match(text, linePending ? /^1\. Shorten the intro\.\n2\. Name the author\.$/m : /^Note: Shorten the intro\.$/m);

    // The brief offers a record for the choices still open, never for the one picked beside the change.
    const briefed = call(engine, ['node-brief', `--state=${run.state}`, '--node=draft']).stdout.split('\n');
    const offered = briefed.filter(line => /^(record|or with): /.test(line)).map(line => JSON.parse(line.slice(line.indexOf('{'))).question);
    assert.deepEqual(offered, [SECOND, THIRD]);

    // The pick stands: a second record of that choice, taken from the note, is left out.
    const second = write(engine, run, { node_summaries: { draft: { decisions: [{ decision: `${QUESTION} No`, by: 'operator', question_id: one, question: QUESTION, answer: 'No', attempt: 2, answered_by: WHO.answered_by, at: WHO.at }] } } });
    assert.match(second.stderr, new RegExp(`^warning: choice-already-picked: an answer to ${one} on node_summaries\\.draft was left out`, 'm'));
    assert.deepEqual(readState(run).node_summaries.draft.decisions, []);
    assert.deepEqual(recorded(run), [[one, 'way-1', 'Yes']]);

    // Raised again in the same words it stays settled; asked differently it is a new question.
    const changed = 'Can a reserved book join the reading queue?';
    write(engine, run, {
      nodes: { draft: { status: 'completed', values: { needs_figures: false } } },
      node_summaries: { draft: { summary: 'Drafted again.', risks: [CHOICE, SECOND_CHOICE, THIRD_CHOICE, `Your choice: ${changed} → Yes | No`] } },
    });
    if (entryAt(run, 'figures').status !== 'skipped') write(engine, run, { nodes: { figures: { status: 'skipped' } } });
    if (entryAt(run, 'side-note').status !== 'completed') write(engine, run, { nodes: { 'side-note': { status: 'completed' } } });
    write(engine, run, { nodes: { review: { status: 'completed' } }, node_summaries: { review: { summary: 'Reviewed again.' } } });
    assert.deepEqual(suspend(engine, run).choices.map(each => each.question), [SECOND, THIRD, changed]);
    assert.equal(namesOf(run)[1], two);
    assert.equal(namesOf(run)[2], three);
  }
});

/** The three ways a fold goes wrong: the block it leaves, the status its line is given, what the writer calls the fault. */
const FAULTS = [
  ['a name nobody asked', ([one]) => picksBlock({ [one]: 'way-1', 'choice-nobody-asked-12345678': 'way-1' }), null, /asks no such choice/],
  ['a way the choice has not', ([one]) => picksBlock({ [one]: 'way-9' }), null, /has no way "way-9"/],
  ['the checkpoint completed', ([one]) => picksBlock({ [one]: 'way-1' }), 'completed', new RegExp(`workflow\\.nodes\\.${GATE} says status: completed.*status: pending`)],
  ['the checkpoint completed, with only a question', ([one]) => picksBlock(null, { ask_first: [one] }), 'completed', new RegExp(`workflow\\.nodes\\.${GATE} says status: completed.*status: pending`)],
];

const statusLine = (run, status) => edit(run.state, text => text.replace(new RegExp(`^( {4}${GATE}: \\{.*status: )\\w+`, 'm'), `$1${status}`));

for (const [name, blockOf, status, fault] of FAULTS) {
  test(`a wrongly folded answer stops only writes about its checkpoint: ${name}`, t => {
    const engine = suspendingEngine(t);
    const run = driven(t, engine);
    suspend(engine, run);
    const held = `node_summaries.${GATE}.answer`;
    const names = namesOf(run);
    const bad = blockOf(names);
    for (const step of [2, 3, 4]) STEPS[step](run, bad, GATE);
    if (status !== null) statusLine(run, status);
    STEPS[5](run);
    const refused = patch => {
      const before = fs.readFileSync(run.state, 'utf8');
      const result = runScript(engine, ['write-state', `--state=${run.state}`, '--next'], patch);
      assert.equal(result.code, 1, result.stdout);
      assert.match(result.stderr, /^state-choice-unknown: /);
      assert.ok(result.stderr.includes(held), result.stderr);
      assert.match(result.stderr, fault);
      assert.equal(fs.readFileSync(run.state, 'utf8'), before);
    };
    // The write that closes the fold, one about the checkpoint, one that would go past it, and the one that ends the run.
    refused({});
    refused({ node_summaries: { [GATE]: { summary: 'Asked.' } } });
    refused({ nodes: { publish: { status: 'running' } } });
    refused({ task: { status: 'completed' } });

    // A write about something else lands, says so once, and takes nothing for an answer.
    const summary = readState(run).node_summaries[GATE];
    const landed = write(engine, run, { node_summaries: { review: { summary: 'Reviewed twice.' } } });
    assert.equal(readState(run).node_summaries.review.summary, 'Reviewed twice.');
    const warned = landed.stderr.split('\n').filter(line => line.startsWith(`warning: held-answer-unrecorded:${GATE} `));
    assert.equal(warned.length, 1, landed.stderr);
    assert.ok(warned[0].includes(held));
    assert.match(warned[0], fault);
    assert.deepEqual(readState(run).node_summaries[GATE], summary);

    const { next } = JSON.parse(call(engine, ['resume-check', `--state=${run.state}`]).stdout);
    assert.ok(next.startsWith('before anything else, ') && next.includes(held), next);
    assert.match(next, fault);
    assert.ok(!next.includes('flat through write-state'), next);

    if (status === null) {
      const brief = runScript(engine, ['gate-brief', `--state=${run.state}`, `--node=${GATE}`, '--request']);
      assert.equal(brief.code, 1);
      assert.match(brief.stderr, /^gate-brief-not-askable: /);
      assert.ok(brief.stderr.includes(held) && fault.test(brief.stderr), brief.stderr);
      assert.ok(!brief.stderr.includes("as the patch file's body"), 'it does not send the session back to the write that fails');
    }

    // Put right as the message says, the same write records it and the checkpoint is asked again.
    if (status === null) {
      STEPS[2](run, picksBlock({ [names[0]]: 'way-1' }), GATE);
      STEPS[3](run, picksBlock({ [names[0]]: 'way-1' }), GATE);
    } else statusLine(run, 'pending');
    revalidate(engine, run);
    assert.deepEqual(recorded(run), bad.ask_first ? [] : [[names[0], 'way-1', 'Yes']]);
    assert.ok(!Object.hasOwn(readState(run).node_summaries[GATE], 'answer'));
    assert.equal(suspend(engine, run).choices.length, bad.ask_first ? 3 : 2);
  });
}

test('a patch with the answer its request holds is refused beside a held block that cannot be recorded, and a block taken out leaves the checkpoint asked', t => {
  const engine = suspendingEngine(t);
  const run = driven(t, engine);
  suspend(engine, run);
  const [one] = namesOf(run);
  const right = picksBlock({ [one]: 'way-1' });
  STEPS[2](run, right, GATE);
  for (const step of [3, 4, 5]) STEPS[step](run, picksBlock({ [one]: 'way-9' }), GATE);
  // The request's own answer, sent in a patch, is no way in either.
  for (const answer of [right, picksBlock({ [one]: 'way-2' })]) {
    const before = fs.readFileSync(run.state, 'utf8');
    const sent = runScript(engine, ['write-state', `--state=${run.state}`], { node_summaries: { [GATE]: { answer } } });
    assert.equal(sent.code, 1, sent.stdout);
    assert.match(sent.stderr, /^state-choices-answer-in-patch: /);
    assert.equal(fs.readFileSync(run.state, 'utf8'), before);
  }
  assert.deepEqual(recorded(run), []);
  assert.equal(readState(run).node_summaries[GATE].answer.picks[one], 'way-9');

  const out = driven(t, engine);
  suspend(engine, out);
  for (const step of [2, 3, 4, 5]) STEPS[step](out, picksBlock({ [one]: 'way-9' }), GATE);
  edit(out.state, text => text.replace(new RegExp(`(\\n {2}${GATE}:)\\n {4}answer:\\n(?: {6}.*\\n)*`), '$1 {}\n'));
  revalidate(engine, out);
  assert.equal(suspend(engine, out).choices.length, 3);
});

test('a session started again finds the correction a pick owes, and the brief says it before the next request', t => {
  const engine = suspendingEngine(t);
  const run = driven(t, engine);
  const [one] = namesOf(run);
  fold(run, suspend(engine, run), picksBlock({ [one]: 'way-1' }));
  revalidate(engine, run);
  const report = JSON.parse(call(engine, ['resume-check', `--state=${run.state}`]).stdout);
  assert.ok(!Object.hasOwn(report, 'gate') && !Object.hasOwn(report, 'unfolded_answer'));
  assert.deepEqual(report.choices_owed.map(each => [each.choice, each.answer, each.documents]), [[one, 'Yes', ['outputs/draft.md']]]);
  assert.ok(report.next.startsWith('correct: outputs/draft.md — '), report.next);
  const brief = call(engine, ['node-brief', `--state=${run.state}`, `--node=${GATE}`]).stdout;
  const [correct, ask] = ['\ncorrect: outputs/draft.md — ', '\nask it: gate-request '].map(line => brief.indexOf(line));
  assert.ok(correct >= 0 && correct < ask, brief);

  // Corrected, it is owed no longer, and the request asks the two that are left.
  edit(path.join(run.dir, 'outputs/draft.md'), text => text.replace(`- ${CHOICE}\n`, ''));
  assert.ok(!Object.hasOwn(JSON.parse(call(engine, ['resume-check', `--state=${run.state}`]).stdout), 'choices_owed'));
  assert.deepEqual(suspend(engine, run).choices.map(each => each.question), [SECOND, THIRD]);
});
