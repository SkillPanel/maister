/**
 * The state of each open product choice a run holds, for every reader that asks:
 * the state writer, a checkpoint's question and request, later steps, a resumed
 * session and the dashboard's data.
 *
 * A choice is raised as a marked risk of a step (`markedChoice` in `items.mjs`)
 * and known by its name across the run. Where several steps hold one, the last
 * of them in the frozen order words it. What settled it is never read off the
 * risk, which a step rewrites, but off the decisions recorded for a person, in
 * this order:
 *   1. the latest pick recorded on a checkpoint (`isPick`);
 *   2. the current answer a person gave inside a step, asked under the choice's
 *      name or in its words;
 *   3. a left-open item on a checkpoint (`isLeftOpen`), or a choice a sub-run
 *      handed over as left open on the step that ran it.
 * The writer copies that state onto every risk that holds the choice.
 *
 * Everything here is pure over the typed state. What needs the documents takes
 * `documentsOf`, a function from a step's id to its declared documents on disk,
 * `[{path, kind, text}]` (`documentsOfRun` in `state.mjs`).
 */

import { asIn } from './home-folder.mjs';
import { answeredByHost, askedKey, askedKeys, choiceKey, choiceName, compareStamps, creditOf, creditedWords, decisionOf, isChangeRecord, isEarlierAnswer, leaningSentence, notAskable, oneLine, questionShown, riskOf } from './items.mjs';
import { readDocument } from './document-opening.mjs';
import { HELD_APPROVAL, frozenIds } from './question-triage.mjs';
import { closingCandidates } from './gate-brief.mjs';
import { EXPLAINING } from './checkpoint.mjs';
import { CHOICES_OPTION } from './interface-shapes.mjs';

function isMap(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const list = value => (Array.isArray(value) ? value : []);

/**
 * Whether a checkpoint's decision item is about an open choice: a map naming
 * one in `choice`, with no `option`, so every reader of a checkpoint's answer
 * passes over it.
 */
export function isChoiceItem(item) {
  return isMap(item) && typeof item.choice === 'string' && item.choice.startsWith('choice-') && !Object.hasOwn(item, 'option');
}

/** Whether `item` records a choice gone past unanswered. */
export function isLeftOpen(item) {
  return isChoiceItem(item) && item.by === 'operator' && item.left_open === true;
}

/** Whether `item` is a person's recorded answer to a choice. */
export function isPick(item) {
  return isChoiceItem(item) && item.by === 'operator' && !Object.hasOwn(item, 'left_open') && oneLine(item.answer) !== '';
}

/**
 * Whether a checkpoint's answer block answers its open choices and not the
 * checkpoint: the option `choices` with `picks` or `ask_first` beside it. With
 * neither key it names an option, which a checkpoint may really offer.
 */
export function isChoicesAnswer(answer) {
  return isMap(answer) && typeof answer.option === 'string' && answer.option.trim() === CHOICES_OPTION
    && ['picks', 'ask_first'].some(key => Object.hasOwn(answer, key));
}

/**
 * Whether the checkpoint `gate` holds an answer to its open choices that a
 * session folded and no write has recorded yet: the block on its summary, the
 * run waiting on no request.
 */
export function holdsUnrecordedPicks(doc, gate) {
  const entry = isMap(doc?.node_summaries) && Object.hasOwn(doc.node_summaries, gate) ? doc.node_summaries[gate] : null;
  return isMap(entry) && isChoicesAnswer(entry.answer) && !isMap(doc.orchestrator?.gate_pending);
}

/** The run's frozen nodes, by id. */
function nodesOf(doc) {
  return isMap(doc?.workflow?.nodes) ? doc.workflow.nodes : {};
}

/** Every recorded summary as `{id, entry, checkpoint}`: the frozen nodes' in their order, then any other. */
function summariesOf(doc) {
  const summaries = isMap(doc?.node_summaries) ? doc.node_summaries : {};
  const nodes = nodesOf(doc);
  const frozen = frozenIds(nodes);
  return [...frozen, ...Object.keys(summaries).filter(id => !frozen.includes(id))]
    .filter(id => Object.hasOwn(summaries, id) && isMap(summaries[id]))
    .map(id => ({ id, entry: summaries[id], checkpoint: id === HELD_APPROVAL || (Object.hasOwn(nodes, id) && nodes[id]?.kind === 'gate') }));
}

/** The items recorded at a checkpoint that `wanted` takes, in the order given. */
function itemsAt(doc, gate, wanted) {
  const entry = isMap(doc?.node_summaries) && Object.hasOwn(doc.node_summaries, gate) ? doc.node_summaries[gate] : null;
  return list(isMap(entry) ? entry.decisions : null).filter(wanted);
}

/** The picks recorded at the checkpoint `gate`, each with its `redo` when it carries one. */
export function picksAt(doc, gate) {
  return itemsAt(doc, gate, isPick);
}

/** The form `choiceName` gives a choice's name. */
const CHOICE_NAME = /^choice-(?:[a-z0-9-]+-)?[0-9a-f]{8}$/;

/**
 * The answers a person approves with the checkpoint `gate`, for it to list:
 * the picks recorded there, then what was answered inside a step it closes,
 * `{choice, question, answer}`: each open choice, and each answer the document
 * added a detail to, whatever question it answers, since the person may not
 * have seen that detail. A choice answered at another checkpoint was listed
 * there. One a sub-run handed over names the step that ran it in `subrun`.
 *
 * A step that corrected its document before it recorded the answer holds the
 * choice no longer, so an answer under a choice's name counts by that name.
 *
 * Asked in two steps in other words, a choice is listed once, the later time,
 * when the name is one the engine gave (`CHOICE_NAME`) and both answers read
 * the same. Any other id may stand for two questions, and so may one name in
 * one step or with two answers: those are all listed.
 */
export function answersAt(doc, gate, byId = new Map()) {
  const picks = picksAt(doc, gate);
  const closed = new Set(closedSteps(doc, gate, byId));
  const choices = runChoices(doc);
  const known = new Set(choices.flatMap(each => each.names));
  const given = new Map(choices.filter(each => each.state === 'answered' && each.at !== gate && closed.has(each.at))
    .map(({ choice, question, answer, at, item }) => [choice, { choice, question, answer, ...(item.answered_in === undefined ? {} : { subrun: at }) }]));
  for (const { id, entry } of summariesOf(doc)) {
    if (!closed.has(id)) continue;
    for (const item of list(entry.decisions)) {
      const read = decisionOf(item);
      if (read?.by !== 'operator' || !isMap(item) || Object.hasOwn(item, 'option') || isChangeRecord(item) || isEarlierAnswer(item, entry.decisions)) continue;
      const name = oneLine(item.question_id);
      const words = oneLine(read.question);
      const answer = answerText(item);
      if (words === '' || known.has(name) || known.has(choiceName(words)) || !(CHOICE_NAME.test(name) || creditOf(answer).detail !== null)) continue;
      // Answered again in a later step, it is the later answer that stands.
      const choice = name === '' ? choiceName(words) : name;
      const key = `${choice} ${askedKey(words)}`;
      if (CHOICE_NAME.test(name)) {
        const same = [...given].filter(([held, each]) => held !== key && each.choice === choice && each.step !== id && askedKey(each.answer) === askedKey(answer));
        if (same.length === 1) given.delete(same[0][0]);
      }
      given.set(key, { choice, question: questionShown(words), answer, step: id });
    }
  }
  return [...picks, ...[...given.values()].map(({ step: _step, ...each }) => each)];
}

/** The later of two recorded items by their `at` (`compareStamps`); with equal or missing stamps, the one read last. */
const later = (held, next) => (held === undefined || compareStamps(next.item.at, held.item.at) >= 0 ? next : held);

/** What a person's words at a step read as, less the suffix a picker puts on the option it recommends. */
function answerText(item) {
  const text = (isMap(item) ? oneLine(item.answer) : '') || (decisionOf(item)?.decision ?? '');
  return text.replace(/\s*\(recommended\)$/i, '');
}

/** The words of each choice the steps and checkpoints of the run hold. */
const runChoiceWords = doc => summariesOf(doc).flatMap(({ entry }) => list(entry.risks).map(riskOf).filter(read => read?.ways).map(read => read.risk));

/** Whether the question `asked`, with `~` for the home folder as a driver sends it back, is the choice in the words `words` and no other of `all`. */
function asksInHome(asked, words, all) {
  const plain = asIn(asked);
  const key = choiceKey(plain(words));
  return String(asked ?? '').includes('~') && key !== '' && askedKey(plain(asked)) === key
    && new Set([words, ...all].filter(each => choiceKey(plain(each)) === key).map(choiceKey)).size === 1;
}

/** The answers a person gave inside the step `id` that still stand: no change record and none a later answer replaced. */
function stepAnswers(id, decisions) {
  return decisions.flatMap(item => {
    const read = decisionOf(item);
    if (read?.by !== 'operator' || isChangeRecord(item) || isEarlierAnswer(item, decisions)) return [];
    return [{ at: id, item: isMap(item) ? item : read, name: isMap(item) ? item.question_id : undefined, key: askedKey(read.question), asked: read.question }];
  });
}

/** A way with what it brings, as a marked line writes it. */
export function wayInFull({ way, brings }) {
  return oneLine(brings) === '' ? way : `${way} — ${oneLine(brings)}`;
}

/** What a choice's ways compare by: each with what it brings, in any order. */
const waysKey = ways => [...new Set(ways.map(({ way, brings }) => `${choiceKey(way)}\n${choiceKey(brings)}`))].sort().join('\n\n');

/** Whether two choices offer the same ways, each bringing the same, in any order. */
const sameWays = (one, other) => waysKey(one.ways) === waysKey(other.ways);

/**
 * What two copies of one choice share when only quotation marks or apostrophes
 * differ in the question, or null without words or ways. The ways are part of
 * it: the words alone may still be two questions. Never equal to a name.
 */
function unquotedKey(question, ways) {
  const words = choiceKey(choiceKey(question).replace(/["'“”„«»‘’‚‹›]/gu, ''));
  return words === '' || list(ways).length === 0 ? null : `${words}\n\n${waysKey(ways)}`;
}

/**
 * What a person answered in the run to `choice`, one of another run as
 * `runChoices` gives it, the last answer last: `{at, item, asked, same,
 * offered, answer, way}`. Taken is each question asked under one of its names,
 * or in words that give one. `asked` is the question, `same` whether it is word
 * for word the choice's (`askedKey`), `offered` whether this run, where it
 * marked the question itself, gave it the same ways, and `way` the one of the
 * choice's ways the whole answer is, with or without what it brings, or null
 * when it is none or says more.
 */
export function answersTo(doc, choice) {
  const names = [choice.choice, ...choice.names];
  const words = askedKey(choice.question);
  const all = runChoiceWords(doc);
  const inHome = item => asksInHome(item.question, choice.question, all);
  const offered = runChoices(doc).filter(each => askedKey(each.question) === words).every(each => sameWays(each, choice));
  const given = summariesOf(doc).flatMap(({ id, entry, checkpoint }) => {
    const decisions = list(entry.decisions);
    return checkpoint ? decisions.filter(isPick).map(item => ({ at: id, item, name: item.choice, key: askedKey(item.question) })) : stepAnswers(id, decisions);
  }).filter(({ item, name, key }) => !answeredByHost(item) && (names.includes(name) || (key !== '' && names.includes(choiceName(key))) || inHome(item)));
  return given.sort((a, b) => compareStamps(a.item.at, b.item.at)).map(({ at, item, key }) => {
    const answer = answerText(item);
    return {
      at, item, asked: oneLine(item.question), same: (key !== '' && key === words) || inHome(item), offered, answer,
      way: choice.ways.find(each => [each.way, wayInFull(each)].some(said => choiceKey(said) === choiceKey(answer))) ?? null,
    };
  });
}

/**
 * What settles each choice of the run, as a function of a choice's name and the
 * words it was asked in: `{state: 'answered', answer, way?, at, item}`,
 * `{state: 'left-open', at, item?}`, or null for one nobody settled. `at` is the
 * checkpoint or step that holds the record. `ways` turns an answer given in a
 * step into the way it names. An answer settles a choice only under its name or
 * in its words (`askedKey`): the same step, person, time or way never shows that
 * two questions are one, since a "Yes" to a small one fits every yes-or-no.
 */
export function settlements(doc) {
  const picks = new Map();
  const left = new Map();
  const answers = [];
  const worded = new Set(runChoiceWords(doc));
  const nodes = nodesOf(doc);
  for (const { id, entry, checkpoint } of summariesOf(doc)) {
    const decisions = list(entry.decisions);
    if (checkpoint) {
      for (const item of decisions) {
        if (isPick(item)) picks.set(item.choice, later(picks.get(item.choice), { at: id, item }));
        else if (isLeftOpen(item) && !left.has(item.choice)) left.set(item.choice, { at: id, item });
      }
      continue;
    }
    answers.push(...stepAnswers(id, decisions));
    // Only a sub-run's step records one as left open on the risk itself.
    if (nodes[id]?.kind !== 'workflow') continue;
    for (const risk of list(entry.risks)) {
      const read = riskOf(risk);
      if (read?.ways && read.left_open && !left.has(read.choice)) left.set(read.choice, { at: id });
    }
  }
  return (name, questions = [], ways = [], aliases = []) => {
    const names = new Set([name, ...aliases]);
    const pick = [...names].map(each => picks.get(each)).filter(Boolean).reduce(later, undefined);
    if (pick) return { state: 'answered', answer: oneLine(pick.item.answer), ...(typeof pick.item.way === 'string' ? { way: pick.item.way } : {}), ...pick };
    const keys = new Set(questions.map(choiceKey).filter(key => key !== ''));
    const given = answers.filter(each => names.has(each.name)).reduce(later, undefined)
      ?? answers.filter(each => keys.has(each.key) || questions.some(words => asksInHome(each.asked, words, worded))).reduce(later, undefined);
    if (given) {
      const text = answerText(given.item);
      const way = ways.find(each => each.way.toLowerCase() === text.toLowerCase()) ?? wayNamed(given.item, ways);
      // A way with a detail added, or with more asked beside it, is said whole, or nobody reads the rest.
      return { state: 'answered', answer: way && creditOf(text).detail === null && !saysMore(text, way) ? way.way : text, ...(way ? { way: way.id } : {}), at: given.at, item: given.item };
    }
    const open = [...names].find(each => left.has(each));
    return open === undefined ? null : { state: 'left-open', ...left.get(open) };
  };
}

/**
 * Whether an answer that opens with `way` goes on past it: with more than the
 * mark a picker puts on it and its own description. One that names the way
 * otherwise, by its id, says no more than the way.
 */
function saysMore(text, { way, brings }) {
  const [said, label] = [choiceKey(text), choiceKey(way)];
  if (!said.startsWith(label)) return false;
  const rest = choiceKey(said.slice(label.length).replace(/^\s*\(recommended\)/, '').replace(/^[\p{P}\s]+/u, ''));
  return rest !== '' && rest !== choiceKey(brings).replace(/^[\p{P}\s]+/u, '');
}

/** `words` without the mark a picker puts on the way it recommends. */
const unmarked = words => words.replace(/\s*\(recommended\)[.\s]*$/i, '');

/**
 * The words of an answered choice when they are the person's own, or a way with
 * more after it, without the detail a document added; null for a way as offered,
 * the mark a picker puts on it included.
 */
function ownWordsOf({ answer, ways = [] }) {
  const { words } = creditOf(answer);
  const said = [words, unmarked(words)].map(choiceKey);
  return words === '' || ways.some(({ way }) => said.includes(choiceKey(way))) ? null : words;
}

/**
 * The line a write prints for an answer in the person's own words, or null: the
 * engine cannot tell what else such words ask for, so whoever writes the
 * document reads them whole and does the rest or says that it does not. None for
 * an answer handed over by a sub-run, whose own session was told.
 */
export function wordsLine(choice) {
  const words = choice.item?.answered_in === undefined ? ownWordsOf(choice) : null;
  return words === null ? null : `words: the person said "${words}". If these words ask for anything beyond the choice, do it, or tell the person in one plain sentence what you are not doing; `
    + 'such a request is no part of what was chosen, so leave it out of Key Decisions';
}

/**
 * The one way of `ways` a person's answer names, or null: by an option id it
 * chose, or by its words, which are the way or open with it before a dash, a
 * colon or a comma. An answer naming two ways, or none, names no way.
 */
export function wayNamed(item, ways) {
  const said = [...(isMap(item) && Array.isArray(item.chosen) ? item.chosen.filter(each => typeof each === 'string') : []), answerText(item)]
    .map(each => choiceKey(each)).filter(each => each !== '');
  const named = ways.filter(each => {
    const label = choiceKey(each.way);
    return label !== '' && said.some(text => text === label || text.startsWith(`${label} `) || text.startsWith(`${label}:`) || text.startsWith(`${label},`));
  });
  return named.length === 1 ? named[0] : null;
}

/**
 * The names the run knows its choices by, each to the one it is recorded
 * under: a choice's own, and the one its words give in every wording a step or
 * a checkpoint recorded, so a copy of a reworded choice is still that choice.
 * The first choice recorded keeps its name: steps are read in the frozen
 * order. Read a name with `knownName`.
 */
export function knownChoices(doc) {
  const own = new Map();
  const worded = new Map();
  const add = (name, question, ways) => {
    if (!own.has(name)) own.set(name, knownName(new Map([...worded, ...own]), { choice: name, question, ways }));
    for (const key of [choiceName(question), unquotedKey(question, ways)]) if (key !== null && !worded.has(key)) worded.set(key, own.get(name));
  };
  for (const { entry, checkpoint } of summariesOf(doc)) {
    for (const read of list(entry.risks).map(riskOf)) if (read?.ways) add(read.choice, read.risk, read.ways);
    if (checkpoint) for (const item of list(entry.decisions).filter(isChoiceItem)) add(item.choice, item.question);
  }
  return new Map([...worded, ...own]);
}

/**
 * The name the run records the choice `{choice, question, ways}` under, read
 * from `known` (`knownChoices`): by its own name, then by its words, then by its
 * words without quotation marks where the ways are the same too; its own name
 * when the run knows none. Ways alone never join two choices: two questions
 * offering the same ways are still two decisions.
 */
export function knownName(known, { choice, question, ways }) {
  if (question === undefined) return known.get(choice) ?? choice;
  return known.get(choice) ?? known.get(choiceName(question)) ?? known.get(unquotedKey(question, ways)) ?? choice;
}

/**
 * The open choices the documents of `documents` (`[{path, kind, text}]`) mark
 * that nobody has settled and `questions`, the set the step is about to ask,
 * does not ask: each `{path, question, name}`, once, `name` the one the run
 * records it under. A question asks a choice by its id or in its words, as an
 * answer settles one (`settlements`).
 */
export function markedUnasked(doc, documents, questions = []) {
  const known = knownChoices(doc);
  const settle = settlements(doc);
  const asked = list(questions).filter(isMap);
  const ids = new Set(asked.map(each => each.id));
  const keys = new Set(asked.map(each => askedKey(each.question)));
  const found = new Map();
  for (const { path, kind, text } of documents) {
    if (kind !== 'document') continue;
    for (const choice of readDocument(text).choices) {
      const name = knownName(known, choice);
      if (choice.tag !== 'open' || found.has(name) || ids.has(name) || ids.has(choice.choice) || keys.has(choiceKey(choice.question))) continue;
      if (settle(name, [choice.question], choice.ways, [choice.choice]) === null) found.set(name, { path, question: questionShown(choice.question), name });
    }
  }
  return [...found.values()];
}

/**
 * The step a choice read `later` was handed to: `{waits}` while it is still to
 * settle it, `{ended}` once it has finished or been skipped, so nothing will;
 * empty for any other choice.
 */
function awaited(read, nodes) {
  if (read.tag !== 'later' || !Object.hasOwn(nodes, read.step)) return {};
  const status = nodes[read.step]?.status ?? 'pending';
  return status === 'completed' || status === 'skipped' ? { ended: read.step } : { waits: read.step };
}

/**
 * Every choice a step of the run holds, in the order raised:
 *   `choice`    its name;
 *   `question`, `ways`, `leaning`  as the last step holding it words them, `leaning` when it wrote one;
 *   `state`     `unanswered`, `left-open` or `answered`;
 *   `waits`     the step still to run that settles an unanswered one, when it names one;
 *   `ended`     the step an unanswered one was handed to, when that step ended without settling it;
 *   `answer`, `way`  what a person chose, `way` absent for their own words;
 *   `at`, `item`  the checkpoint or step that holds the answer or the left-open record, and that record;
 *   `node`      the step that raised it, and `nodes` every step holding it;
 *   `names`     the names its wordings give, which its copies in documents go by.
 */
export function runChoices(doc) {
  const nodes = nodesOf(doc);
  const found = new Map();
  // Copies of one choice under another name, in the same words (`knownName`), read as that choice.
  const seen = new Map();
  for (const { id, entry, checkpoint } of summariesOf(doc)) {
    if (checkpoint) continue;
    for (const read of list(entry.risks).map(riskOf)) {
      if (!read?.ways) continue;
      const name = knownName(seen, { choice: read.choice, question: read.risk, ways: read.ways });
      seen.set(name, name);
      for (const key of [choiceName(read.risk), unquotedKey(read.risk, read.ways)]) if (key !== null) seen.set(key, seen.get(key) ?? name);
      const held = found.get(name) ?? { node: id, nodes: [], questions: [] };
      found.set(name, { ...held, read: { ...read, choice: name }, nodes: [...held.nodes, id], questions: [...held.questions, read.risk], aliases: [...(held.aliases ?? []), read.choice] });
    }
  }
  if (found.size === 0) return [];
  const settle = settlements(doc);
  return [...found].map(([choice, { node, nodes: holders, read, questions, aliases }]) => {
    const settled = settle(choice, questions, read.ways, aliases);
    return {
      choice, question: read.risk, ways: read.ways, ...(read.leaning ? { leaning: read.leaning } : {}), state: 'unanswered', ...(settled ?? awaited(read, nodes)),
      node, nodes: [...new Set(holders)], names: [...new Set([choice, ...aliases, ...questions.map(choiceName)])],
    };
  });
}

/**
 * The choices a person still has to answer that the steps `steps` hold, or that
 * were handed to one of them and not settled there, in the order raised.
 */
export function unansweredChoices(doc, steps) {
  const ids = new Set(steps);
  return runChoices(doc).filter(each => each.state === 'unanswered' && each.waits === undefined && (ids.has(each.ended) || each.nodes.some(id => ids.has(id))));
}

/**
 * The steps the checkpoint `gate` closes: those that finished just before it and
 * everything behind them back to the checkpoint before (`closingCandidates`),
 * and for the closing checkpoint every step since the last one answered. `byId`
 * holds the resolved definition's nodes, when the caller has them. A step whose
 * decision areas a later one of these steps asked is among them: a choice that
 * step asked has its answer on record, and one it did not ask is still open.
 */
export function closedSteps(doc, gate, byId = new Map()) {
  const nodes = nodesOf(doc);
  const order = frozenIds(nodes);
  const isGate = id => nodes[id]?.kind === 'gate';
  if (gate === HELD_APPROVAL) {
    const answered = order.filter(id => isGate(id) && nodes[id].status === 'completed').at(-1);
    return order.slice(order.indexOf(answered) + 1).filter(id => !isGate(id) && (nodes[id]?.status ?? 'pending') !== 'pending');
  }
  const { direct, stretch } = closingCandidates(nodes, byId, gate);
  const closed = new Set([...direct, ...stretch]);
  return order.filter(id => closed.has(id));
}

/**
 * The checkpoints that ended before the checkpoint `gate` with no checkpoint
 * answered between them and it. A choice handed to one of them and not settled
 * there is asked at `gate`, the next checkpoint after it that runs: no
 * checkpoint closes another, so `closedSteps` never lists one.
 */
function endedCheckpointsBefore(doc, gate) {
  const nodes = nodesOf(doc);
  const order = frozenIds(nodes);
  const gates = order.filter(id => nodes[id]?.kind === 'gate');
  const before = gate === HELD_APPROVAL ? gates : gates.slice(0, Math.max(gates.indexOf(gate), 0));
  const ended = [];
  for (const id of before) {
    if (nodes[id].status === 'completed') ended.length = 0;
    if (nodes[id].status === 'completed' || nodes[id].status === 'skipped') ended.push(id);
  }
  return ended;
}

/**
 * The unanswered choices the checkpoint `gate` asks: those of the steps it
 * closes (`closedSteps`), and those handed to a checkpoint that ended before it
 * (`endedCheckpointsBefore`). One handed to `gate` itself is not: its answer
 * left the choice for the checkpoint after it, even where `gate` closes the
 * step holding it.
 */
export function choicesAt(doc, gate, byId = new Map()) {
  return unansweredChoices(doc, [...closedSteps(doc, gate, byId), ...endedCheckpointsBefore(doc, gate)])
    .filter(each => each.ended !== gate);
}

/**
 * The lines the documents of the steps the checkpoint `gate` closes mark as the
 * person's choice and that could not be asked (`notAskable`), in the order they
 * stand: `[{question, why, node}]`, each question once. Left out is one the run
 * holds as a choice, one a person settled or went past, and one a risk of these
 * steps asks in the same words, whatever its tag: the checkpoint shows that
 * already. Read when the checkpoint is drawn and recorded nowhere, so a
 * corrected line is gone.
 */
export function choicesNotAsked(doc, gate, documentsOf, byId = new Map()) {
  const nodes = nodesOf(doc);
  const steps = closedSteps(doc, gate, byId).filter(id => nodes[id]?.status === 'completed');
  const lines = steps.flatMap(node => documentsOf(node).filter(each => each.kind === 'document')
    .flatMap(each => readDocument(each.text).malformed).filter(each => each.tag === 'open')
    .map(({ text }) => ({ ...notAskable(text), node })).filter(each => each.question !== undefined));
  if (lines.length === 0) return [];
  const known = knownChoices(doc);
  const settle = settlements(doc);
  const closed = new Set(steps);
  const said = new Set(summariesOf(doc).filter(({ id }) => closed.has(id)).flatMap(({ entry }) => list(entry.risks).flatMap(askedKeys)));
  return lines.filter(({ question }) => {
    const key = choiceKey(question);
    const name = choiceName(question);
    if (said.has(key) || known.has(name) || settle(name, [question]) !== null) return false;
    said.add(key);
    return true;
  });
}

/**
 * The answered choices a finished step's document still calls open, each with
 * `documents`, `[{node, path}]`: the corrections the run owes. Read from the
 * documents alone, so a correction made is owed no longer and one a session
 * dropped is found again. A line kept under a heading of what was asked or decided
 * (`kept`) calls nothing open. `steps` narrows it to those steps' documents.
 */
export function owedCorrections(doc, documentsOf, steps = null) {
  const answered = runChoices(doc).filter(each => each.state === 'answered');
  if (answered.length === 0) return [];
  const nodes = nodesOf(doc);
  const ids = frozenIds(nodes).filter(id => nodes[id]?.status === 'completed' && (steps === null || steps.includes(id)));
  const marking = ids.flatMap(node => documentsOf(node).filter(each => each.kind === 'document').map(each => ({
    node, path: each.path, marked: readDocument(each.text).choices.filter(choice => choice.tag !== 'resolved' && !choice.kept),
  })));
  return answered.map(choice => ({
    ...choice,
    documents: marking.filter(each => each.marked.some(line => choice.names.includes(line.choice))).map(({ node, path }) => ({ node, path })),
  })).filter(each => each.documents.length > 0);
}

/**
 * The line a write prints for an answer it records:
 * `chosen: <question> <way>`, the words the checkpoint's own item holds as its `decision`.
 */
export function chosenLine(question, answer) {
  return `chosen: ${questionShown(question)} ${answer}`;
}

/**
 * The line that asks for the document to say the answer where the choice
 * stood, or null when there is no document to correct. A detail the document
 * added to the person's words is credited to the document (`creditedWords`).
 * Words of the person's own may ask for more than the choice (`wordsLine`), so
 * the line asks for the part that answers it and never quotes them as chosen.
 */
export function correctLine({ question, answer, ways }, paths) {
  if (paths.length === 0) return null;
  const { words, close } = creditedWords(answer);
  const own = ownWordsOf({ answer, ways });
  const [said, which] = own === null ? [unmarked(words), ''] : ['<their choice>', `, where <their choice> is only the part of "${words}" that answers the question, in their words`];
  return `correct: ${paths.join(', ')} — say the answer where the choice stood: take the "Your choice:" line out, `
    + `add "${questionShown(question)} ${said} ${close}" to Key Decisions${which}, and change every other line the answer changes. Never "you" for who chose, and no more than they said`;
}

/** The line that tells a session how to say an answer contradicts finished work. */
export function checkLine(gate, name) {
  return 'check: when the answer contradicts screens already drawn or work already built, record it through write-state: '
    + `{"node_summaries": {"${gate}": {"decisions": [{"choice": "${name}", "redo": {"option": "<revise id>", "because": "<what no longer matches, one line>"}}]}}}`;
}

/**
 * The lines a write prints for the choices a person asked about first:
 * `explain: <question>` for each, with its leaning when it has one, then the one call that asks again with every
 * explanation in it. `target` names the run and the checkpoint as a call's
 * flags, `patchFile` the run's patch file as a shell reads it.
 */
export function explainLines(choices, { target, patchFile }) {
  const texts = choices.map(each => `"${each.choice}": "<what each way changes and for whom, and what the document says, in a few plain sentences>"`);
  return [
    ...choices.map(each => {
      const leaning = leaningSentence(each);
      return `explain: ${questionShown(each.question)}${leaning === null ? '' : ` — ${leaning}`}`;
    }),
    `then: write {"explanations": {${texts.join(', ')}}} to ${patchFile} — ${EXPLAINING}, then run gate-request ${target} --choices=explained --patch-file=${patchFile}`,
  ];
}

/** The line that asks for an explainer to be written again from the corrected documents. */
export function rebuildLine(file) {
  return `rebuild: ${file} — built from the corrected documents: have its writer write it again, as its step says`;
}

/** The words a checkpoint that would pass by itself gives for a document that still calls an answered choice open. */
export function stillOpenWords(paths) {
  return paths.length === 1 ? `${paths[0]} still calls a choice open that you answered`
    : `${paths.join(' and ')} still call a choice open that you answered`;
}

/**
 * The documents to correct for the answered choice `choice`: the declared
 * documents of the completed steps that still mark it, else the documents
 * the step that raised it declares; `documentsOf` is a step's declared documents
 * on disk. Task-relative paths, each once, in step order.
 */
export function documentsToCorrect(doc, documentsOf, choice) {
  const owed = owedCorrections(doc, documentsOf).find(each => each.choice === choice.choice);
  const found = owed ? owed.documents.map(each => each.path)
    : list(documentsOf(choice.node)).filter(each => each.kind === 'document').map(each => each.path);
  return [...new Set(found)];
}
