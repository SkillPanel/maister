/**
 * `ask-again`: list the run's settled choices, or take a person's answer back so
 * that the run asks it again and keeps its work. What is open, and what the run
 * may do meanwhile, is read from the record this leaves (`reopened.mjs`); the
 * state writer moves the answers (`takeBack`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { isPlainObject, parse } from './state-read.mjs';
import { answerVia, attemptOf, displayOfRun, operatorName, writeState } from './state.mjs';
import { withStateLock } from './state-lock.mjs';
import { FINDING_ASK, andList, answerText, choiceName, decisionOf, isChangeRecord, isEarlierAnswer, isHostAnswer, isPlaceholderName, oneLine, riskOf } from './items.mjs';
import { isPick, runChoices } from './open-choices.mjs';
import { saysAccept } from './open-points.mjs';
import { asShown, pointNow } from './point-record.mjs';
import { HELD_APPROVAL, startedSubrun } from './question-triage.mjs';
import { nextSendBack } from './gate-brief.mjs';
import { QUESTION_ID, requestQuestions } from './question-set.mjs';
import { REQUEST_SUFFIX, syncIndex } from './gate-index.mjs';
import { isTerminalDriver, questionSets } from './driver.mjs';
import { readRequest } from './resume-check.mjs';
import { unfoldedAnswer } from './revise.mjs';
import { downstreamOf } from './graph.mjs';
import { titleOf } from './display.mjs';
import { atNext, heldLine, list, nodesOf, openChoice, reopenedOf, runClosed } from './reopened.mjs';
import * as canonical from '../../../../lib/canonical.mjs';

const summariesOf = doc => Object.entries(doc.node_summaries ?? {});
const requestAt = (runDir, node) => path.join(runDir, 'gates', `${node}${REQUEST_SUFFIX}`);
const refuse = (code, text) => ({ ok: false, text, errors: [{ code, message: `${code}: ${text}` }] });

/**
 * With no `choices`, the run's settled choices; else those named are opened, all
 * of one step and all or none. `input` is who asked: `{words}` in a terminal,
 * `{asked_by, at, via?, actor?, shown?}` from a driver. Returns what the verb
 * prints, or a refusal that wrote nothing.
 */
export function askAgain({ state, choices = [], node = null, input = null }) {
  return withStateLock(state, () => {
    const doc = readRequest(state);
    if (doc === null) return refuse('state-unreadable', `${state} cannot be read as a state document. Nothing was written`);
    const runDir = path.dirname(path.resolve(state));
    const { titles } = displayOfRun(doc, runDir);
    const settled = settledChoices(doc);
    const next = nextSendBack(doc, runDir);
    const blocked = each => runBlocked(doc, runDir) ?? choiceBlocked(doc, each, next);
    if (!choices.length) return { ok: true, choices: settled.map(each => listed(each, titles, blocked(each))) };
    const driven = !isTerminalDriver(doc);
    const fault = personFault(doc, input, driven);
    if (fault !== null) return refuse('ask-again-needs-person', `${fault}. Nothing was written`);
    const open = openChoice(doc);
    if (open !== null) {
      const same = open.stage === 'answer' && open.choices.map(each => each.choice).sort().join() === [...new Set(choices)].sort().join();
      return same ? { opened: false, ...openedAs(doc, runDir, titles) } : refuse('ask-again-other-open', `${heldLine(doc, state)}. Nothing was written`);
    }
    const picked = new Set();
    for (const id of choices) {
      const named = settled.filter(each => each.ids.has(id) && (node === null || each.node === node));
      if (named.length > 1) return refuse('ask-again-choice-unclear', `${id} is settled at ${andList(named.map(each => each.node))}: name the step with --node. Nothing was written`);
      if (!named.length) {
        return runChoices(doc).some(each => each.names.includes(id)) ? refuse('ask-again-choice-unsettled', `no person's answer to ${id} stands, so there is none to take back: a checkpoint still asks it. Nothing was written`)
          : refuse('ask-again-choice-unknown', `the run has no settled choice ${id}: run ask-again without --choice for the list, and ask the person which one they mean. Nothing was written`);
      }
      const [each] = named;
      const why = blocked(each);
      if (why !== null) return why;
      const shown = input.shown?.[id];
      if (shown !== undefined && ['answered_by', 'at'].some(key => (shown?.[key] ?? null) !== (each.item[key] ?? null))) {
        return refuse('ask-again-record-changed', `the record of ${id} is no longer what the person was shown: show the choice as it stands now and ask again. Nothing was written`);
      }
      picked.add(each);
    }
    const [first, ...others] = picked;
    if (others.some(each => each.node !== first.node)) return refuse('ask-again-several-steps', 'the choices belong to more than one step: open those of one step in one call. Nothing was written');
    const pending = doc.orchestrator?.gate_pending?.node;
    const withdrawn = pending === undefined ? null : { node: pending, attempt: attemptOf(nodesOf(doc)[pending]), round: Number(readRequest(requestAt(runDir, pending))?.round ?? 1) };
    const { status, completed } = nodesOf(doc)[first.node];
    const entry = {
      is: 'taken_back', node: first.node,
      choices: [...picked].map(({ choice, held_at: at, question, items }) => ({ choice, held_at: at, question, items: items.map(each => (each.at === at ? each.item : { ...each.item, held_at: each.at })) })),
      ...(driven ? { asked_by: input.asked_by, via: input.via ?? answerVia(doc), at: input.at } : { asked_by: operatorName(runDir), via: 'terminal', at: canonical.stamp(), words: oneLine(input.words) }),
      was: { status: pending === first.node ? 'running' : status, ...(completed === undefined ? {} : { completed }) },
      built_on: builtOn(doc, first.held_at, titles),
      ...(withdrawn === null ? {} : { withdrawn }),
    };
    const written = writeState({ state, patch: {}, reopen: { entry, gone: new Set([...picked].flatMap(each => each.items.map(({ at, item }) => `${at} ${doc.node_summaries[at].decisions.indexOf(item)}`))) } });
    if (!written.ok) return written;
    const warnings = withdrawn === null ? [] : putAside(runDir, withdrawn);
    return { opened: true, ...openedAs(parse(fs.readFileSync(state, 'utf8')), runDir, titles), warnings };
  });
}

/**
 * Every settled choice that has a name: `{choice, ids, node, held_at, question,
 * item, items: [{at, item}], by, approval}`, `items` every answer ever given to
 * it, `item` the one that stands, last; `node` the step that asks it, which for
 * a product choice picked at a checkpoint is the one that raised it.
 */
function settledChoices(doc) {
  const product = runChoices(doc).filter(each => each.state === 'answered');
  const isGate = id => id === HELD_APPROVAL || nodesOf(doc)[id]?.kind === 'gate';
  const found = new Map();
  for (const [at, summary] of summariesOf(doc)) {
    for (const item of list(summary?.decisions).filter(isPlainObject)) {
      const approval = isGate(at) && typeof item.option === 'string';
      const id = approval ? at : isPick(item) ? item.choice : isGate(at) ? '' : item.question_id ?? '';
      if (id === '' || isChangeRecord(item) || /^changed-answer-\d+$/.test(id)) continue;
      const owner = approval ? undefined : product.find(each => each.names.includes(id) || each.names.includes(choiceName(item.question)));
      const key = owner?.choice ?? `${at} ${id}`;
      found.set(key, { approval, owner, items: [...(found.get(key)?.items ?? []), { at, id, item }] });
    }
  }
  return [...found.values()].map(({ items, approval, owner }) => {
    const all = items.map(each => each.item);
    const last = items.find(each => each.item === owner?.item) ?? items.findLast(each => !isEarlierAnswer(each.item, all));
    const by = decisionOf(last.item)?.by;
    return {
      choice: last.id, ids: new Set([...items.map(each => each.id), ...(owner?.names ?? [])]), approval, by: isHostAnswer(last.item) ? 'host' : by === 'operator' ? 'person' : by,
      node: isGate(last.at) ? owner?.node ?? last.at : last.at, held_at: last.at, question: oneLine(last.item.question) || answerText(last.item), item: last.item, items: [...items.filter(each => each !== last), last],
    };
  });
}

function listed({ choice, node, question, item, by }, titles, why) {
  return { choice, node, step: titleOf(titles, node), question, answer: answerText(item), settled_by: by, answered_by: item.answered_by ?? null, at: item.at ?? null, can_open: why === null, ...(why === null ? {} : { why_not: why.text }) };
}

/** The refusal of a choice that is not opened again, its `text` in words for the person, or null. A way to change it is named only where the next checkpoint has one. */
function choiceBlocked(doc, { choice, ids, node, held_at: at, question, item, by, approval }, next) {
  const way = next?.steps.has(node) ? `You can ask for a change ${atNext(next)}.` : "The next checkpoint can't send that step back. You can go on with it, or stop here and start a new run.";
  if (approval) return refuse('ask-again-approval', `That is recorded as your approval at a checkpoint, and the run has gone on from it. ${way}`);
  if (by !== 'person') return refuse('ask-again-run-settled', `No person is recorded as choosing that. The run settled it itself: "${oneLine(item.decision) || answerText(item)}". ${way}`);
  const point = Object.values(doc.points ?? {}).find(entries => entries.some(each => ids.has(each.question_id)));
  const accepted = summariesOf(asShown(doc)).flatMap(([, each]) => list(each.risks)).map(riskOf).find(each => ids.has(each?.accepted))?.risk;
  const risk = point !== undefined ? pointNow(point).risk.risk : question.endsWith(FINDING_ASK) ? question.slice(0, -FINDING_ASK.length) : accepted;
  if (risk !== undefined && (accepted !== undefined || saysAccept(item))) return refuse('ask-again-risk', `That is recorded as a risk you accepted. To take it back, say: I do not accept the risk that ${risk}`);
  if (risk !== undefined) return refuse('ask-again-finding', `That answer says how to settle "${risk}", and the run has gone on from it. ${way}`);
  // A question named for a value of its step, as `user-docs` is for `user_docs_enabled`, decided which steps run.
  const keys = [...ids].map(id => id.replace(/-/g, '_'));
  if (Object.keys(nodesOf(doc)[at]?.values ?? {}).some(name => keys.some(key => `${name}_`.startsWith(`${key}_`)))) {
    return refuse('ask-again-steers-run', `That answer decided which steps run, so it can't be asked again in this run. ${way}`);
  }
  // The question set takes no such id, so an opening would leave the run with a question nobody can ask.
  if (!QUESTION_ID.test(choice)) return refuse('ask-again-not-askable', `The run recorded that answer under a name it can't ask a question by. ${way}`);
  return null;
}

/** The refusal while no choice of the run can be opened, or null. */
function runBlocked(doc, runDir) {
  if (runClosed(doc)) return refuse('ask-again-run-ended', 'This run has ended, so its answers stand. Start a new run to change one.');
  const nodes = Object.entries(nodesOf(doc));
  if (nodes.some(([, each]) => startedSubrun(each) && ['running', 'waiting', 'suspended'].includes(each.status))) {
    return refuse('ask-again-subrun-running', 'Part of this run is working on its own right now. Ask again once it has finished.');
  }
  // A driver's answer no write has recorded yet would be lost with the question it answers.
  const recorded = [...summariesOf(doc).flatMap(([, each]) => list(each?.decisions)), ...reopenedOf(doc).flatMap(each => list(each.choices)).flatMap(each => each.items)].map(each => each?.at);
  const waiting = nodes.find(([id, { status }]) => ['running', 'suspended'].includes(status) && !recorded.concat(undefined).includes(readRequest(requestAt(runDir, id))?.answer?.at))?.[0] ?? unfoldedAnswer(doc)?.gate;
  return waiting === undefined ? null : refuse('ask-again-answer-waiting', `The answer given at ${waiting} is not recorded yet: record it first, then open the choice. Nothing was written`);
}

/** Why `input` names no person who asked for this, or null. */
function personFault(doc, input, driven) {
  const { by = 'person', actor, words, asked_by: name, at } = input ?? {};
  const kind = actor?.kind ?? by;
  if (![by, kind].every(each => ['person', 'operator'].includes(each))) return `only a person takes an answer back, and this was sent by ${kind}`;
  if (!driven) return oneLine(words) === '' ? 'this needs "words", the person\'s own sentence that asks for it' : null;
  if (!questionSets(doc)) return "this run's driver carries no question of a step, so nobody could be asked again";
  return isPlaceholderName(name) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(at) ? 'a driven run needs "asked_by", the person\'s name, and "at", when they asked, as YYYY-MM-DDThh:mm:ssZ' : null;
}

/** The steps that came after `from` and have started, each with the documents it recorded. */
function builtOn(doc, from, titles) {
  const nodes = nodesOf(doc);
  const after = downstreamOf(Object.entries(nodes).map(([id, { needs }]) => ({ id, needs })), from);
  return Object.keys(nodes).filter(id => after.has(id) && nodes[id].kind !== 'gate' && !['pending', 'skipped'].includes(nodes[id].status))
    .map(id => ({ node: id, step: titleOf(titles, id), documents: list(doc.node_summaries?.[id]?.artifacts).map(each => each.path) }));
}

/** Keep the withdrawn request under `gates/attempts/`, where no reader takes it for a live one. Returns a warning when it cannot be moved. */
function putAside(runDir, { node, attempt, round }) {
  const kept = path.join(runDir, 'gates/attempts', `${node}.${attempt}.${round}.withdrawn.request.txt`);
  try {
    fs.mkdirSync(path.dirname(kept), { recursive: true });
    fs.renameSync(requestAt(runDir, node), kept);
    syncIndex(runDir);
    return [];
  } catch (err) {
    return [`the withdrawn question of ${node} is still a live request (${err.message}): move it to ${kept} before anything is asked`];
  }
}

/** What an opening prints, read from the record it left, so a second call prints the same. */
function openedAs(doc, runDir, titles) {
  const { node, taken } = openChoice(doc);
  const ways = new Map(runChoices(doc).map(each => [each.choice, each.ways.map(({ id, way, brings }) => ({ id, label: way, description: brings }))]));
  const asked = new Map(list(requestQuestions(readRequest(requestAt(runDir, node)))).map(each => [each.id, each.options.map(({ id, label, description }) => ({ id, label, description }))]));
  return {
    ok: true, node, step: titleOf(titles, node),
    choices: taken.choices.map(({ choice, question, items }) => {
      const item = items.at(-1);
      return { choice, question, options: ways.get(choice) ?? asked.get(choice) ?? null,
        taken_back: { answer: answerText(item), answered_by: item.answered_by ?? null, at: item.at ?? null, ...Object.fromEntries(['on_behalf_of', 'answered_in'].filter(key => item[key] !== undefined).map(key => [key, item[key]])) } };
    }),
    asked_by: taken.asked_by, asked_at: taken.at, built_on: taken.built_on, withdrawn: taken.withdrawn ?? null,
  };
}
