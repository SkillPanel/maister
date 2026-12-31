/**
 * A change a person asked for, line by line: what the step it sends back is
 * asked, the reply that step records for each line, and what the next
 * checkpoint shows of both.
 *
 * A change comes from one of two places: a checkpoint's revise, which sends a
 * step back, or an answer to a step's question set that asks for a change to
 * the whole set (`isChangeRecord`), which the running step works on. A step may
 * owe both; it is then asked one list, the checkpoint's lines first.
 *
 * The note stays as the person sent it, on the answer; its lines are numbered
 * whenever they are read (`noteLines` in `items.mjs`). The replies stand on the
 * summary of the step the change names, as `change_replies`. A step after it
 * that does the rest of a line of a checkpoint's change replies to that line
 * again on its own summary (`changeLeftTo`), and the furthest reply is the one
 * shown (`latestReply`). A line approved while it was not done stays open to
 * the steps after that checkpoint, and is said once more, by one later
 * checkpoint or the run's close (`earlierAt`, `earlierAtClose`). The writer
 * puts the change they answer on each (`gate` and `revision`, or `round` and
 * `attempt` for a set's), with the line's number in that change, so a reply to
 * an earlier change is never read as one to this change, and a line with no
 * reply reads as one the step did not speak to. A reply that became another
 * result after a follow-up showed it also keeps, as `before`, the result the
 * person read there, so the next checkpoint can say it changed. Nothing here
 * refuses a write, and nothing is filled in for the step.
 */

import { downstreamOf } from './graph.mjs';
import { CHANGE_REASON_MAX, CHANGE_RESULTS, NOTE_LIMITS, NOT_SAID } from './interface-shapes.mjs';
import { CONTINUE_SOURCES, attemptNumber, choiceKey, choiceName, clipWords, compareStamps, creditOf, decisionOf, gateAnswer, isChangeRecord, isEarlierAnswer, isHostAnswer, isPlaceholderName, noteInline, noteLines, oneLine, personShown } from './items.mjs';
import { knownChoices, knownName, picksAt, runChoices, wayNamed } from './open-choices.mjs';
import { roundsAsked } from './question-set.mjs';
import { HELD_APPROVAL, frozenIds } from './question-triage.mjs';
import { openRevision, openRevisions } from './revise.mjs';
import { isPlainObject } from './state-read.mjs';

/** The summary key the replies stand under. */
export const REPLIES = 'change_replies';

/** The steps and checkpoints the run froze, by id. */
const nodesOf = doc => (isPlainObject(doc.workflow?.nodes) ? doc.workflow.nodes : {});

function decisionsOf(doc, node) {
  const summaries = isPlainObject(doc.node_summaries) ? doc.node_summaries : {};
  const held = Object.hasOwn(summaries, node) && isPlainObject(summaries[node]) ? summaries[node].decisions : null;
  return Array.isArray(held) ? held.filter(isPlainObject) : [];
}

/**
 * The changes the run is working on, each `{reruns, note, lines, stamp,
 * revise}`: `reruns` the step that owes the replies, `stamp` what the writer
 * puts on each, `revise` the recorded answer that asked for it. A checkpoint's
 * applied revise comes first and names its `gate`; then each step's change to
 * its question set, in the frozen order.
 */
function changesOf(doc) {
  const open = openRevision(doc);
  const sent = open === null || !open.applied ? []
    : [{ gate: open.gate, reruns: open.reruns, note: open.note, stamp: { gate: open.gate, revision: open.revision }, revise: gateAnswer(decisionsOf(doc, open.gate)) }];
  return withLines([...sent, ...setChangesOf(doc)]);
}

/** `changes`, each with the `lines` of its note; one whose note has none is left out. */
const withLines = changes => changes.map(change => ({ ...change, lines: noteLines(change.note) })).filter(change => change.lines.length > 0);

/**
 * Each step's change to its question set: the change record of its current
 * attempt's last answered round. One of an earlier round is history, since the
 * request asked after it showed what became of it.
 */
function setChangesOf(doc) {
  return latestSetChanges(doc).filter(change => change.stamp.round === roundsNow(doc, change));
}

/** The latest change asked of each step's question set in its current attempt, in the frozen order. */
function latestSetChanges(doc) {
  const nodes = nodesOf(doc);
  return frozenIds(nodes).filter(node => isPlainObject(nodes[node]) && nodes[node].kind !== 'gate').flatMap(node => setChangesAt(doc, node).slice(-1));
}

/** How many rounds of the step whose question set `change` is about were answered in its attempt. */
const roundsNow = (doc, { reruns, stamp }) => roundsAsked(decisionsOf(doc, reruns), stamp.attempt);

/** Whether a round was answered after the one `change`, a change to a question set, came in. */
const followedUp = (doc, change) => roundsNow(doc, change) > change.stamp.round;

/** Every change asked of `node`'s question set in its current attempt, by round, those a follow-up has answered since included. */
function setChangesAt(doc, node) {
  const attempt = Number(nodesOf(doc)[node]?.attempt ?? 1);
  return decisionsOf(doc, node).filter(item => isChangeRecord(item) && (attemptNumber(item) ?? 1) === attempt)
    .map(record => ({ reruns: node, note: record.answer, stamp: { round: Number(record.round ?? 1), attempt }, revise: record }))
    .sort((one, other) => one.stamp.round - other.stamp.round);
}

/** The changes `node` owes replies to, in the order it is asked them; none when no change names it. */
export function changesAskedOf(doc, node) {
  return changesOf(doc).filter(change => change.reruns === node);
}

/**
 * The changes whose lines a reply sent on `node` may name: those it is asked,
 * and until the step closes also its set's latest change of this attempt once
 * a follow-up was answered, so a reply can say what became of the line after
 * it. Their order is the one the lines were numbered in.
 */
function changesRepliedTo(doc, node, closed) {
  const asked = changesAskedOf(doc, node);
  return closed ? asked : [...asked.filter(change => change.gate !== undefined), ...withLines(setChangesAt(doc, node).slice(-1))];
}

/**
 * The checkpoints' changes `node` may finish though none names it: the one the
 * run is working on (`changeLeftTo`), then each approved while a line of it was
 * not done (`approvedChanges`), for a step after that checkpoint, until a
 * checkpoint after the step was answered or every such line was said.
 */
function changesLeftTo(doc, node, builds) {
  const open = changeLeftTo(doc, node);
  return [...(open === null ? [] : [open]), ...approvedLeftTo(doc, node, builds)];
}

function approvedLeftTo(doc, node, builds) {
  const recorded = nodesOf(doc);
  if (!Object.hasOwn(recorded, node) || recorded[node]?.kind === 'gate') return [];
  const later = after(doc, node);
  return approvedChanges(doc).filter(change => after(doc, change.gate).has(node) && ![...later].some(id => told(doc, id))
    && change.unfinished.some(each => !saidBefore(doc, each, builds())));
}

/**
 * The changes a person approved while a line of them was not done: at each
 * completed checkpoint the last applied revise, when only other answers came
 * after it; an answer to an open choice carries no option, so it never stands
 * between. Each is a change as `changesOf` gives one, with `unfinished`, its
 * numbered lines whose reply then was short of done, each with that reply as
 * `then`. A line with no reply is none: the checkpoint said the step did not
 * say. Nor is one of a change that a later checkpoint sent the run back past.
 */
function approvedChanges(doc) {
  const recorded = nodesOf(doc);
  return frozenIds(recorded).filter(id => recorded[id]?.kind === 'gate' && recorded[id].status === 'completed').flatMap(gate => {
    const revise = decisionsOf(doc, gate).filter(item => typeof item.option === 'string').findLast(isRevise);
    if (revise === undefined || revise === gateAnswer(decisionsOf(doc, gate)) || sentBackPast(doc, gate, revise.at)) return [];
    const [change] = withLines([{ gate, reruns: revise.reruns, note: revise.note, stamp: { gate, revision: attemptNumber(revise) ?? 1 }, revise }]);
    if (change === undefined) return [];
    const unfinished = numberedLines([change]).map(each => ({ ...each, then: latestReply(doc, each, { to: gate }) }))
      .filter(({ then }) => then !== null && then.reply.result !== 'done');
    return unfinished.length ? [{ ...change, unfinished }] : [];
  });
}

/** Whether a checkpoint's decision is a revise that was carried out. */
const isRevise = item => Object.hasOwn(item, 'attempt') && typeof item.reruns === 'string';

/** Whether a checkpoint after `gate` sent the run back past it since `at`. */
function sentBackPast(doc, gate, at) {
  return [...after(doc, gate), HELD_APPROVAL].some(id => decisionsOf(doc, id).some(item => isRevise(item) && compareStamps(item.at, at) >= 0
    && (item.reruns === gate || after(doc, item.reruns).has(gate))));
}

/** Whether a person answered the checkpoint `id`, and so read what it said: not one skipped, sent back since, or passed by itself. */
function told(doc, id) {
  const answer = gateAnswer(decisionsOf(doc, id));
  const entry = nodesOf(doc)[id];
  return entry?.kind === 'gate' && entry.status === 'completed' && !CONTINUE_SOURCES.includes(answer?.by);
}

/**
 * Whether the checkpoint `gate` is one that says what became of `each`, an
 * unfinished line: it stands after the one that approved it, and the line is
 * done by then, or no step that builds the change (`builds`) is still ahead.
 * The reserved closing checkpoint says none: it may be asked in mid-run too.
 */
function saysAt(doc, each, gate, builds) {
  if (!after(doc, each.change.gate).has(gate)) return false;
  if (latestReply(doc, each, { to: gate })?.reply.result === 'done') return true;
  const ahead = after(doc, gate);
  return ![...builds].some(id => ahead.has(id));
}

/** Whether a checkpoint other than `but` has said what became of `each` already. */
function saidBefore(doc, each, builds, but = null) {
  return [...after(doc, each.change.gate)].some(id => id !== but && told(doc, id) && saysAt(doc, each, id, builds));
}

/**
 * An unfinished line as the checkpoint `gate` says it: `before` what was
 * approved, and the reply given since, neither `result` nor `reason` when
 * nobody gave one that stands; `also` the one that does not (`otherReply`).
 */
function earlierLine(doc, each, gate) {
  const { change, line, text, then } = each;
  const now = latestReply(doc, each, { to: gate });
  const since = now !== null && now.by !== then.by && after(doc, change.gate).has(now.by) ? now.reply : null;
  return {
    gate: change.gate, line, text: marked(text), before: then.reply.result,
    ...(since === null ? {} : { result: since.result, ...(since.reason ? { reason: since.reason } : {}) }),
    ...alsoOf(otherReply(doc, each, { to: gate })),
  };
}

/**
 * The lines approved at an earlier checkpoint while not done, as the
 * checkpoint `gate` says once what became of each: `{gate, line, text, before,
 * result?, reason?, also?}`. `builds` holds the ids of the steps that build the
 * change. Read off the record, so the same checkpoint asked again says the
 * same, and no other says it once a person answered this one.
 */
export function earlierAt(doc, gate, builds) {
  return approvedChanges(doc).flatMap(change => change.unfinished).filter(each => saysAt(doc, each, gate, builds) && !saidBefore(doc, each, builds, gate))
    .map(each => earlierLine(doc, each, gate));
}

/** Those no checkpoint has said by the time the run has ended, as `earlierAt` gives them. */
export function earlierAtClose(doc, builds) {
  return approvedChanges(doc).flatMap(change => change.unfinished).filter(each => !saidBefore(doc, each, builds)).map(each => earlierLine(doc, each, null));
}

/**
 * The checkpoint's change `node` may finish though it does not name it: `node`
 * runs after the step sent back and before the checkpoint that asked, or, when
 * that one was skipped or stands after every step, simply after. Null for any
 * other step, and until the step sent back has closed with its own replies. A change to a question set is its own step's alone.
 */
function changeLeftTo(doc, node) {
  const recorded = nodesOf(doc);
  const change = changesOf(doc).find(each => each.gate !== undefined);
  if (change === undefined || recorded[change.reruns]?.status !== 'completed') return null;
  if (!Object.hasOwn(recorded, node) || recorded[node]?.kind === 'gate' || !after(doc, change.reruns).has(node)) return null;
  const open = change.gate === HELD_APPROVAL || recorded[change.gate]?.status === 'skipped' || after(doc, node).has(change.gate);
  return open ? change : null;
}

/** How far each result says a line got; one with no reply is nowhere. */
const REACHED = { not_done: 0, partly: 1, done: 2 };
const reached = reply => REACHED[reply?.result] ?? -1;

/**
 * The reply that stands for a numbered line, as `{reply, by}`, or null: the
 * one of the step its change names, or one a later step gave since that got
 * the line at least as far, the last in the frozen order. A later step's reply
 * counts only for the attempt it was given in, and not once the step is
 * skipped: what it did then is no part of the work under review. `but` leaves
 * that step's own replies out; `to` those of the steps not before that checkpoint.
 */
function latestReply(doc, each, { but = null, to = null } = {}) {
  const { change } = each;
  const own = replyTo(heldReplies(doc, change.reruns), each);
  let last = own === undefined ? null : { reply: own, by: change.reruns };
  if (change.gate === undefined) return last;
  const recorded = nodesOf(doc);
  const later = after(doc, change.reruns);
  for (const id of frozenIds(recorded)) {
    if (id === but || !later.has(id) || recorded[id]?.status === 'skipped') continue;
    if (to !== null && !after(doc, id).has(to)) continue;
    const reply = heldReplies(doc, id).find(given => given.line === each.line && answers(change, given) && given.attempt === attemptOf(doc, id));
    if (reply !== undefined && reached(reply) >= reached(last?.reply)) last = { reply, by: id };
  }
  return last;
}

/**
 * Whether `reply` may stand beside `last`, the reply that stands for its line.
 * Beside a done line only one that says less and why: with no reason a person
 * cannot tell a line that no longer holds from a wrong line number.
 */
function standsBeside(last, reply) {
  if (last?.reply.result !== 'done') return true;
  return reply.result !== 'done' && reply.reason !== undefined;
}

/**
 * The reply on record to a line that is not the one that stands, as `{reply,
 * by, again}`, or null: of a step after the one whose reply stands, and on a
 * done line only one that may stand beside it (`standsBeside`). `again`: it
 * was given before that step ran again and the step has said nothing newer;
 * else the step reported less than what stands. One of a step's current run
 * goes before one from an earlier run, and the frozen order decides between
 * equals, the last one first. A skipped step's counts nowhere, and neither does
 * one of a step sent back that has not closed again, but for `node`, the step
 * asking what it said itself, which goes before every other. A line approved
 * unfinished reads only the steps after that approval: what was said before
 * it, the person has read.
 */
function otherReply(doc, each, { to = null, node = null } = {}) {
  const { change } = each;
  const last = latestReply(doc, each, { to });
  if (change.gate === undefined) return null;
  const recorded = nodesOf(doc);
  const ids = frozenIds(recorded);
  const later = after(doc, each.then === undefined ? change.reruns : change.gate);
  const rank = ({ by, again }) => (by === node ? 2 : again ? 0 : 1);
  let other = null;
  for (const id of ids.slice(last === null ? 0 : ids.indexOf(last.by) + 1)) {
    if (!later.has(id) || recorded[id]?.status === 'skipped' || (to !== null && !after(doc, id).has(to))) continue;
    if (id !== node && recorded[id]?.status !== 'completed') continue;
    const reply = replyTo(heldReplies(doc, id), each);
    if (reply === undefined || !standsBeside(last, reply)) continue;
    const found = { reply, by: id, again: reply.attempt !== attemptOf(doc, id) };
    if (other === null || rank(found) >= rank(other)) other = found;
  }
  return other;
}

/** What `otherReply` found, as the `also` of a line a checkpoint carries; no key for none. */
function alsoOf(other) {
  if (other === null) return {};
  const { reply: { result, reason }, again } = other;
  return { also: { result, ...(reason ? { reason } : {}), ...(again ? { run_again: true } : {}) } };
}

/** Whether a step after the one whose reply stands has spoken to a line short of done as it stands now, though it reported less. */
const spokenSince = (doc, each) => latestReply(doc, each)?.reply.result !== 'done' && otherReply(doc, each)?.again === false;

/** The attempt `node` stands at. */
const attemptOf = (doc, node) => Number(nodesOf(doc)[node]?.attempt ?? 1);

/**
 * The lines of the checkpoints' changes `node` may finish that are not done
 * yet: each line, numbered in its own change, with its `last` reply
 * (`latestReply`), or null, the `other` one on record (`otherReply`), or null,
 * and the `gate` that asked; none for a step no such change is left to. `builds` gives the ids of the steps that build the change.
 */
export function unfinishedLines(doc, node, builds = () => new Set()) {
  return changesLeftTo(doc, node, builds)
    .flatMap(change => (change.unfinished === undefined ? numberedLines([change]) : change.unfinished.filter(each => !saidBefore(doc, each, builds()))))
    .map(each => ({ ...each, gate: each.change.gate, last: latestReply(doc, each), other: otherReply(doc, each, { node }) })).filter(({ last }) => last?.reply.result !== 'done');
}

/**
 * Whether the lines of the set's change in `changes` were numbered after those
 * of a checkpoint's change that is no longer the one the run works on, as when
 * a checkpoint on another branch sent the run back since: a number then names
 * one line in the list the step was given and another in this one.
 */
function numbersMoved(doc, node, changes) {
  const [first] = changes;
  if (first === undefined || first.gate !== undefined) return false;
  const then = openRevisions(doc).filter(each => each.applied && compareStamps(each.at, first.revise.at) <= 0);
  return then.length > 0 && then.reduce((a, b) => (compareStamps(b.at, a.at) > 0 ? b : a)).reruns === node;
}

/** The change a person asked for `node`'s question set in the round last answered, or null. */
export function setChangeOf(doc, node) {
  return changesAskedOf(doc, node).find(change => change.gate === undefined) ?? null;
}

/** The lines of `changes` as one list, numbered from 1: each `{number, text, change, line}`, `line` its number in its own change. */
export function numberedLines(changes) {
  return changes.flatMap(change => change.lines.map((text, index) => ({ change, line: index + 1, text }))).map((each, index) => ({ number: index + 1, ...each }));
}

function answers(change, reply) {
  return reply.gate === change.gate && Object.entries(change.stamp).every(([key, value]) => reply[key] === value);
}

function heldReplies(doc, node) {
  const summaries = isPlainObject(doc.node_summaries) ? doc.node_summaries : {};
  const held = Object.hasOwn(summaries, node) && isPlainObject(summaries[node]) ? summaries[node][REPLIES] : null;
  return Array.isArray(held) ? held.filter(isPlainObject) : [];
}

/**
 * Whether a revise and a pick came in one answer a driver sent: the same
 * stamp, person and route. Its note then stands beside the pick, not after it.
 * Two answers given in the terminal may share a stamp, so there they never do.
 */
export function sameAnswer(revise, pick) {
  return typeof revise.via === 'string' && revise.via !== 'terminal' && typeof revise.at === 'string'
    && ['at', 'via', 'answered_by'].every(key => revise[key] === pick?.[key]);
}

/** What an answer taken from a change's note must share with the revise that carries it. */
const REVISE_KEYS = ['answered_by', 'on_behalf_of', 'at'];

/** Words as they are looked for in a note: lower case, with one space between and around them. */
const plainWords = text => ` ${oneLine(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

/**
 * Whether `note` gives `answer`: its words stand there whole and in that order,
 * so "No" is not read out of "not now", or it is one of `ways` written out with
 * what it changes and the note says that way's name. A detail the document
 * added to the words is not looked for.
 */
function saidIn(note, answer, ways = []) {
  const says = text => plainWords(text).trim() !== '' && plainWords(note).includes(plainWords(text));
  return says(creditOf(answer).words) || ways.some(({ way, brings }) => brings && plainWords(answer) === plainWords(`${way} ${brings}`) && says(way));
}

/** The choice of the run that goes by `name`, as `runChoices` gives it, or undefined. */
const choiceCalled = (doc, name) => runChoices(doc).find(each => each.choice === name || each.names.includes(name));

/**
 * Whether a change's note may hold an answer to an open choice: a
 * checkpoint's may, and a set's that a driver brought, since a set is never
 * answered with a change in the terminal.
 */
export function mayAnswer({ gate, revise }) {
  return gate !== undefined || (typeof revise.via === 'string' && revise.via !== 'terminal');
}

/**
 * `item`, a decision sent on `node`, held against the checkpoint's change
 * `node` works on and every change to its question set in this attempt
 * (`mayAnswer`), since an answer from a note is recorded as the step closes,
 * after any follow-up: the one that proves it, else the one whose time it
 * carries, else the latest that gives it, else the latest. Null when there is
 * none, or the item names no choice the run knows by its `question_id`, its
 * `choice` or its question's words. Else
 * `{change, revise, name, choice, missing, wrong, said}`: `name` the choice's
 * name, `choice` the choice itself while a step holds it; `missing`
 * the keys the item lacks for the revise to prove it, `wrong` those it carries
 * with another value, each `{key, sent, wanted}`; `said` whether the note gives
 * the answer (`saidIn`).
 */
function noteCheck(doc, node, item) {
  if (!isPlainObject(item) || Object.hasOwn(item, 'option')) return null;
  const changes = answeringChanges(doc, node);
  if (changes.length === 0) return null;
  const { byId, name } = choiceOf(knownChoices(doc), item);
  if (name === undefined) return null;
  const checks = changes.map(change => checkAgainst(doc, node, item, { change, name, byId }));
  return checks.find(check => check.said && !check.missing.length && !check.wrong.length)
    ?? checks.findLast(check => (item.at ?? null) !== null && item.at === check.revise.at)
    ?? checks.findLast(check => check.said) ?? checks.at(-1);
}

/** The changes `node` works on whose note may hold an answer (`mayAnswer`): the checkpoint's, then every one to its question set in this attempt, by round. */
function answeringChanges(doc, node) {
  return [...changesAskedOf(doc, node).filter(change => change.gate !== undefined), ...setChangesAt(doc, node)].filter(mayAnswer);
}

/** Whether a change `node` works on, whose note may hold an answer, came in at the time `at`. */
export function isChangeTime(doc, node, at) {
  return answeringChanges(doc, node).some(change => change.revise?.at === at);
}

/**
 * The recorded change of the note `item`, a named answer sent on `node`, was
 * taken from, or undefined: the latest one the same person asked for whose note
 * gives the answer (`saidIn`), at the item's own time where it carries one. How
 * that change was given, and by whom, is how the answer was.
 */
export function noteSource(doc, node, item) {
  const { name } = choiceOf(knownChoices(doc), item);
  const ways = name === undefined ? undefined : choiceCalled(doc, name)?.ways;
  return answeringChanges(doc, node).findLast(({ note, revise }) => revise.answered_by === item.answered_by
    && [null, revise.at ?? null].includes(item.at ?? null) && saidIn(note, item.answer, ways))?.revise;
}

/** Whether the note of a change `node` works on gives `item`'s answer (`saidIn`), whatever else the item carries. */
export function noteGives(doc, node, item) {
  const { name } = choiceOf(knownChoices(doc), item);
  const ways = name === undefined ? undefined : choiceCalled(doc, name)?.ways;
  return answeringChanges(doc, node).some(change => saidIn(change.note, item.answer, ways));
}

/** The choice `item` answers, as `{byId, name}`: `byId` the id that names it, when one does, and `name` the one the run records it under, undefined for no choice it knows. */
function choiceOf(known, item) {
  const byId = [item.question_id ?? item.choice].find(id => typeof id === 'string' && known.has(id));
  const question = decisionOf(item)?.question;
  return { byId, name: byId === undefined ? known.get(choiceName(question)) : knownName(known, { choice: byId, question }) };
}

/** `noteCheck` of `item`, an answer to the choice `name`, against one change. */
function checkAgainst(doc, node, item, { change, name, byId }) {
  const { revise } = change;
  const missing = [];
  const wrong = [];
  const hold = (key, sent, wanted) => {
    if ((sent ?? null) === (wanted ?? null)) return;
    if ((sent ?? null) === null) missing.push(key);
    else wrong.push({ key, sent, wanted: wanted ?? null });
  };
  if (byId === undefined) hold('question_id', item.question_id, name);
  const attempt = doc.workflow.nodes[node].attempt ?? 1;
  hold('attempt', item.attempt ?? (attempt === 1 ? 1 : null), attempt);
  for (const key of REVISE_KEYS) hold(key, item[key], revise[key]);
  const choice = choiceCalled(doc, name);
  return { change, revise, name, choice, missing, wrong, said: saidIn(change.note, item.answer, choice?.ways) };
}

/**
 * How the writer takes `item`, a decision sent on `node`, as an answer the
 * person gave in the note of the change that sends `node` back: `'note'` when
 * it is one, `'picked'` when a pick of the same choice came beside that change,
 * so it would be a second record, or null for any other item.
 *
 * It is one only with everything the revise proves: a choice the run knows as
 * its `question_id`, or as its `choice` when it has none, no `option`, the
 * step's current attempt, the person, the relayed person and the time of that
 * revise, and an answer whose words stand in the note (`saidIn`). The revise
 * was held to a person's answer when it was recorded, so such an item needs no
 * proof of its own.
 */
export function noteAnswer(doc, node, item) {
  if (!isPlainObject(item) || item.by !== 'operator') return null;
  const check = noteCheck(doc, node, item);
  if (check === null || check.missing.length || check.wrong.length) return null;
  const picks = picksBeside(doc, node, check);
  // The pick itself, sent again: no second record, and nothing read from the note.
  if (check.change.gate === undefined && picks.some(pick => oneLine(pick.answer) === oneLine(item.answer))) return null;
  if (picks.length) return 'picked';
  return check.said ? 'note' : null;
}

/** The answers to the checked choice that came in one answer with its change: at the checkpoint, or on the step whose set was asked. */
function picksBeside(doc, node, { change, name, revise }) {
  if (change.gate !== undefined) return picksAt(doc, change.gate).filter(pick => pick.choice === name && sameAnswer(revise, pick));
  const known = knownChoices(doc);
  return decisionsOf(doc, node).filter(item => item.by === 'operator' && !isChangeRecord(item) && known.get(item.question_id) === name && sameAnswer(revise, item));
}

/**
 * `item`, a person's answer sent on `node` with no time, with the time of the
 * latest change whose note gives it (`saidIn`) and which that same person
 * asked for: they gave it then. Another name gets no time, since the note is
 * not that person's, and any other item is left as it is.
 *
 * An answer with a time has to say which question it answers, so one with no
 * `question_id` gets the name of the choice with the time, also where it came
 * with the note's own time. Where it names no choice the run knows it gets
 * neither: nothing tells what it answers.
 */
export function withNoteTime(doc, node, item) {
  if (!isPlainObject(item) || Object.hasOwn(item, 'option') || isPlaceholderName(item.answered_by)) return item;
  if (isChangeRecord(item) || decisionOf(item)?.by !== 'operator') return item;
  const timed = (item.at ?? '') !== '';
  const named = (item.question_id ?? '') !== '';
  if (timed && named) return item;
  const { byId, name } = choiceOf(knownChoices(doc), item);
  if (!named && name === undefined) return item;
  const ways = name === undefined ? undefined : choiceCalled(doc, name)?.ways;
  const from = answeringChanges(doc, node).findLast(({ note, revise }) => (revise.at ?? '') !== '' && (!timed || item.at === revise.at) && revise.answered_by === item.answered_by
    && [null, revise.on_behalf_of ?? null].includes(item.on_behalf_of ?? null) && saidIn(note, item.answer, ways));
  if (from === undefined) return item;
  if (named) return { ...item, at: from.revise.at };
  const { choice: _choice, question_id: _none, ...rest } = item;
  return { ...rest, question_id: byId ?? name, at: from.revise.at };
}

/** `decisions` of `node` with a choice named in `choice` alone, on an item `noteAnswer` takes, named in `question_id` as every reader looks for it. */
export function withQuestionIds(doc, node, decisions) {
  return decisions.map(item => {
    if (!isPlainObject(item) || typeof item.choice !== 'string' || (item.question_id ?? null) !== null || noteAnswer(doc, node, item) === null) return item;
    const { choice, question_id: _none, ...rest } = item;
    return { ...rest, question_id: choice };
  });
}

/**
 * The warning for `item`, sent on `node` as a person's answer and recorded as
 * `owner`'s own: which question, what kept it from counting as the person's,
 * and what to do. `why` says that where no change's note could hold the answer.
 */
export function notThePersons(doc, node, item, { owner, why }) {
  const head = `${sentAnswer(node, item)} was sent as a person's and is recorded as ${owner}`;
  const check = noteCheck(doc, node, item);
  const choice = check?.choice;
  if (choice === undefined || choice.state === 'answered') return `${head}: ${why}`;
  const faults = [
    ...(check.missing.length ? [`it carries no ${check.missing.join(', no ')}`] : []),
    ...check.wrong.map(({ key, sent, wanted }) => `its ${key} is ${JSON.stringify(sent)}, not ${wanted === null ? 'left out, as the change has none' : JSON.stringify(wanted)}`),
    ...(check.said ? [] : ['its words do not stand in the note of the change']),
  ];
  return `${head}: ${faults.join('; ')}. The choice stays open. When the note names the answer, send it again as `
    + `${JSON.stringify(noteRecord(doc, node, choice, check.change, check.said ? oneLine(item.answer) : ANSWER_BLANK))}${check.said ? '' : `, ${ANSWER_BLANK} being the note's own words`}; otherwise leave it open`;
}

/** How a warning on `node` opens on `item`, an answer: its words and its question, each cut to what a line quotes. */
function sentAnswer(node, item) {
  const read = decisionOf(item);
  const id = typeof item.question_id === 'string' && item.question_id !== '' ? item.question_id : null;
  const about = oneLine(read?.question) !== '' ? `"${clipWords(oneLine(read.question), QUOTED)}"` : id ?? 'a question it does not name';
  return `answer-not-the-persons:${node} — the answer "${clipWords(answerOf(item), QUOTED)}" to ${about}`;
}

/**
 * The warning for `item`, the answer `held` gives sent again on `node` with no
 * name and another time, and left out: the engine puts no name of its own on it.
 */
export function repeatStays(node, item, held) {
  return `${sentAnswer(node, item)} was sent again with no name and another time, and nothing shows who gave it then: `
    + `the person's answer stays with its name${(held.at ?? '') === '' ? '' : ' and first time'}. Send nothing more for it`;
}

/**
 * The warning for `item`, the answer the person gave under its `question_id`
 * sent again on `node` with no name and its question in other words, and left
 * out: it may be that answer, or the run's own to another question.
 */
export function rewordedStays(node, item) {
  return `${sentAnswer(node, item)} was sent with no name, under the question_id of a question the person answered the same way in other words: `
    + 'their answer stays as it is, and this one is not recorded. If it answers another question, send it under an id of its own, as by: run';
}

/** The words an item answers with: its `answer`, else its decision. */
const answerOf = item => oneLine(item.answer) || (decisionOf(item)?.decision ?? '');

/** What stands of `held`, a person's answer, as a warning says it. */
function staysAs(held) {
  const has = [...(isPlaceholderName(held.answered_by) ? [] : ['name']), ...((held.at ?? '') === '' ? [] : ['time'])];
  return has.length ? `stays with its ${has.join(' and ')}` : 'stays as it is';
}

/**
 * The warning for `item`, sent on `node` as passed on for somebody with no name
 * of who passed it on, and left out: `held` is the answer that stands.
 */
export function passedOnStays(node, item, held) {
  return `${sentAnswer(node, item)} was passed on for ${personShown(item.on_behalf_of) || 'somebody'} without the name of who passed it on and is not recorded: `
    + `the answer the person gave, "${clipWords(answerOf(held), QUOTED)}", ${staysAs(held)}. If somebody did pass it on, send it again with their name in answered_by`;
}

/**
 * The warning for `item`, the answer `held` gives sent again on `node` under
 * another name, or as passed on for somebody else, with no time of its own,
 * and left out: it would take the time `held` was given at.
 */
export function otherNameStays(node, item, held) {
  const other = (item.on_behalf_of ?? null) !== null && item.on_behalf_of !== held.on_behalf_of
    ? `as passed on for ${personShown(item.on_behalf_of) || 'somebody else'}` : `under another name, "${personShown(item.answered_by)}"`;
  return `${sentAnswer(node, item)} was sent again ${other}, with no time of its own and is not recorded: the answer ${(held.at ?? '') === '' ? 'stays with the name' : 'stays with the name and time'} it was first given with. `
    + 'If that person answered it too, ask the question again, so that their answer comes in with its own time';
}

/**
 * The warning for `item`, sent on `node` as a person's and left out, since
 * `held` is what the person answered to that question and nothing shows they
 * said otherwise.
 */
export function answerStays(node, item, held) {
  const stays = staysAs(held);
  const lacks = isPlaceholderName(item.answered_by) ? 'with no name' : 'with no time of its own';
  return `${sentAnswer(node, item)} was sent as a person's ${lacks} and is not recorded: the answer the person gave, "${clipWords(answerOf(held), QUOTED)}", ${stays}. `
    + 'If the person really changed their mind, ask the question again, so that the new answer comes in with its own time';
}

/** Who the record `item` of a question a person answered is by, as a warning says it. */
export const OWN_RECORD = { default: 'the step\'s own default', run: 'the step\'s own decision', audit: 'an audit\'s decision' };

/**
 * The warning for `item`, a record on `node` that no person made, left out
 * because `held` is what a person answered to that question. A person may have
 * changed that answer in the note that sent the step back since, which no
 * record of the step's own can say: it then hands over the record to send.
 */
export function answerKept(doc, node, item, held, { driven, host = false }) {
  const about = oneLine(decisionOf(held)?.question) || oneLine(item.question) || item.question_id || 'a question it does not name';
  const head = `answer-kept:${node} — ${host ? 'the host\'s own pick' : OWN_RECORD[item.by] ?? 'the step\'s own record'} "${clipWords(answerOf(item), QUOTED)}" to "${clipWords(about, QUOTED)}" `
    + `is not recorded: a person answered that question, "${clipWords(answerOf(held), QUOTED)}", and that answer stands. `;
  const changes = changesSince(doc, node, held);
  const said = changes.findLast(change => saidIn(change.note, answerOf(item)));
  const change = said ?? changes.at(-1);
  const mind = driven ? 'If the person really changed their mind, ask the question again, so that the new answer comes in with its name and time. '
    : 'If the person really changed their mind, record their new answer as by: operator, in their own words. ';
  const note = change === undefined ? '' : 'A person asked for a change since: when the note of the change gives another answer, record that as by: operator in the words of the note, as '
    + `${JSON.stringify(noteRecord(doc, node, { choice: held.question_id, question: decisionOf(held)?.question }, change, said ? answerOf(item) : ANSWER_BLANK))}${said ? '' : `, ${ANSWER_BLANK} being the note's own words`}. `;
  return `${head}${note || mind}A decision about something else goes under its own question and question_id`;
}

/**
 * The warning for `item`, a record of the run's own at the checkpoint `gate`,
 * left out because `held` is what a person answered there. Only that record is
 * left out, so the line says the rest of the write stands.
 */
export function checkpointKept(gate, item, held, { driven }) {
  const mind = driven ? 'record the answer they sent, with its name and time' : 'record their new answer as by: operator, with the option they chose';
  return `answer-kept:${gate} — ${isHostAnswer(item) ? 'the host\'s own pick' : (OWN_RECORD[item.by] ?? 'the run\'s own record').replace('step', 'run')} "${clipWords(answerOf(item), QUOTED)}" at this checkpoint `
    + `is not recorded: a person answered it, "${clipWords(answerOf(held), QUOTED)}", and that answer stands. The rest of the write is recorded. If the person really changed their mind, ${mind}`;
}

/**
 * The warning for `item`, sent at the checkpoint `gate` as a person's with no
 * name, under a name with no time of its own, or as passed on for somebody
 * (`passedOn`) with no name of who did, and left out: `held` is the answer that
 * stands there.
 */
export function checkpointStays(gate, item, held, { passedOn }) {
  const sent = passedOn ? `was passed on for ${personShown(item.on_behalf_of) || 'somebody'} without the name of who passed it on`
    : isPlaceholderName(item.answered_by) ? 'was sent as a person\'s with no name' : `was sent under the name "${personShown(item.answered_by)}" with no time of its own`;
  const mend = passedOn ? 'If somebody did pass it on, send it again with their name in answered_by'
    : 'If the person really changed their mind, record the answer they sent, with its name and time';
  return `answer-not-the-persons:${gate} — the answer "${clipWords(answerOf(item), QUOTED)}" at this checkpoint ${sent} and is not recorded: `
    + `the answer the person gave, "${clipWords(answerOf(held), QUOTED)}", ${staysAs(held)}. The rest of the write is recorded. ${mend}`;
}

/**
 * The changes asked since the answer `held` was given on `node`: those `node`
 * works on, and a checkpoint's that sent it back behind an earlier step. One
 * whose note gave that very answer came with it, not after it.
 */
function changesSince(doc, node, held) {
  const again = Number(nodesOf(doc)[node]?.attempt ?? 1) > (attemptNumber(held) ?? 1);
  const sent = changesOf(doc).filter(change => change.gate !== undefined && (again || change.reruns === node));
  return [...sent, ...setChangesAt(doc, node)].filter(change => {
    const [asked, given] = [change.revise?.at ?? '', held.at ?? ''];
    return mayAnswer(change) && (given === '' || asked > given || (asked === given && !saidIn(change.note, held.answer)));
  });
}

/**
 * Whether `item`, sent on `node` as a person's, is the other answer the note
 * of a change gave to the question they had answered with `held`: the words
 * stand in the note, and the attempt, the person and the time are the change's.
 */
export function changedInNote(doc, node, item, held) {
  return (attemptNumber(item) ?? 1) === Number(nodesOf(doc)[node]?.attempt ?? 1)
    && changesSince(doc, node, held).some(({ note, revise }) => REVISE_KEYS.every(key => (item[key] ?? null) === (revise[key] ?? null)) && saidIn(note, item.answer));
}

/**
 * The warning for `item`, an answer recorded on `node` as the person's, when it
 * claims to come from the note of the change that sends `node` back and the
 * note does not give it (`saidIn`); null for any other. It claims that by the
 * revise's own time, or, in a run a driver answers (`driven`), by naming a
 * person, since any other answer comes in there through a recorded request.
 * Only words are compared, so a paraphrase is warned of too: it is to check.
 * One the step already holds, or one given in a later round (`saidSince`), did
 * not come from the note.
 */
export function unsaidAnswer(doc, node, item, { driven }) {
  if (decisionOf(item)?.by !== 'operator') return null;
  const check = noteCheck(doc, node, item);
  if (check === null || check.said || heldAsSent(doc, node, item) || saidSince(doc, node, item, check)) return null;
  const named = !isPlaceholderName(item.answered_by) || (item.on_behalf_of ?? null) !== null;
  if (!(driven && named) && ((item.at ?? null) === null || item.at !== check.revise.at)) return null;
  return `note-answer-unfound:${node} — the answer "${clipWords(oneLine(item.answer) || decisionOf(item).decision, QUOTED)}" to "${clipWords(oneLine(check.choice?.question ?? item.question), QUOTED)}" `
    + `is recorded as ${personShown(isPlaceholderName(item.answered_by) ? item.on_behalf_of : item.answered_by) || 'the person'}'s, and those words do not stand in the note of the change: "${clipWords(noteInline(check.change.note), 2 * QUOTED)}". `
    + 'Check it against the note: a paraphrase may stand; for another answer, send it again in the note\'s own words';
}

/** Whether `node` already holds `item` as a person's, as it is sent: the same question, attempt, answer and time. */
function heldAsSent(doc, node, item) {
  return decisionsOf(doc, node).some(held => held.by === 'operator' && ['question_id', 'question', 'attempt', 'answer', 'at'].every(key => (held[key] ?? null) === (item[key] ?? null)));
}

/**
 * Whether the person gave `item`'s answer in a round after the set's change it
 * was checked against: to the same choice, or to a question under another name
 * the same person answered, whose time `item` carries when it carries one. The
 * engine cannot tell what such a question was about, so an item with the time
 * of the change is still held to the note.
 */
function saidSince(doc, node, item, { change, name, choice }) {
  if (change.gate !== undefined) return false;
  const known = knownChoices(doc);
  const at = item.at ?? null;
  return decisionsOf(doc, node).some(given => {
    if (given.by !== 'operator' || isChangeRecord(given) || (attemptNumber(given) ?? 1) !== change.stamp.attempt) return false;
    if (Number(given.round ?? 1) <= change.stamp.round || !saidIn(given.answer, item.answer, choice?.ways)) return false;
    if (known.get(given.question_id) === name || known.get(choiceName(given.question)) === name) return true;
    return (at === null || at === given.at) && ['answered_by', 'on_behalf_of'].every(key => (item[key] ?? null) === (given[key] ?? null));
  });
}

/** The longest question or answer a warning quotes, in characters. */
const QUOTED = 160;

/** The round a change came in. A checkpoint's came before any follow-up, so it counts with the first. */
const roundOf = change => change.stamp.round ?? 1;

/**
 * The answer the person gave in a later round of this attempt to the choice
 * `item`, sent on `node` as theirs, answers from the note of an earlier
 * change, as `{name, given, same}`: `same` when both give one answer. Null
 * when there is none.
 *
 * The change `item` comes from is the one whose time it carries. With no time
 * it is the latest whose note gives the answer, when `item` names that
 * change's person or a driver answers the run (`driven`); and there, where a
 * person answers only through a request, an answer no note gives comes from
 * none newer than the held one while no change is. A follow-up that asked under
 * another id and in other words is not known to be about the choice.
 */
function answeredLater(doc, node, item, driven) {
  if (!isPlainObject(item) || Object.hasOwn(item, 'option') || decisionOf(item)?.by !== 'operator' || heldAsSent(doc, node, item)) return null;
  const changes = answeringChanges(doc, node);
  if (changes.length === 0) return null;
  const attempt = Number(nodesOf(doc)[node]?.attempt ?? 1);
  if ((attemptNumber(item) ?? attempt) !== attempt) return null;
  const known = knownChoices(doc);
  const { name } = choiceOf(known, item);
  if (name === undefined) return null;
  const held = decisionsOf(doc, node);
  const given = held.filter(each => each.by === 'operator' && !isChangeRecord(each) && !isEarlierAnswer(each, held)
    && (attemptNumber(each) ?? 1) === attempt && choiceOf(known, each).name === name)
    .reduce((last, each) => (last === null || Number(each.round ?? 1) > Number(last.round ?? 1) ? each : last), null);
  const round = Number(given?.round ?? 1);
  // One that carries the round itself was given there, not taken from a note.
  if (round < 2 || Number(item.round ?? 0) >= round) return null;
  const ways = choiceCalled(doc, name)?.ways ?? [];
  const named = ({ revise }) => driven || (!isPlaceholderName(item.answered_by) && ['answered_by', 'on_behalf_of'].every(key => (item[key] ?? null) === (revise[key] ?? null)));
  const from = (item.at ?? null) !== null ? changes.findLast(change => change.revise.at === item.at)
    : changes.findLast(change => named(change) && saidIn(change.note, item.answer, ways)) ?? (driven ? changes.at(-1) : undefined);
  if (from === undefined || roundOf(from) >= round) return null;
  const way = wayNamed(item, ways);
  return { name, given, same: choiceKey(item.answer) === choiceKey(given.answer) || (way !== null && way === wayNamed(given, ways)) };
}

/**
 * `decisions` of `node` without the records, taken from a change's note, of a
 * choice the person answered themselves: beside the change (`noteAnswer`), or
 * in a later round (`answeredLater`). Each is left out with a warning, but for
 * one that gives the later round's own answer again.
 */
export function withoutPicked(doc, node, decisions, warnings, { driven = false } = {}) {
  return decisions.filter(item => {
    const later = answeredLater(doc, node, item, driven);
    if (later !== null) {
      if (!later.same) {
        warnings.push(`choice-already-picked: an answer to ${later.name} on node_summaries.${node} was left out: the person answered that choice later, `
          + `"${clipWords(oneLine(later.given.answer), QUOTED)}" in round ${later.given.round}, and the later answer stands`);
      }
      return false;
    }
    if (noteAnswer(doc, node, item) !== 'picked') return true;
    warnings.push(`choice-already-picked: an answer to ${item.question_id} on node_summaries.${node} was left out: the person picked an answer to that choice beside the change, and the pick stands`);
    return false;
  });
}

/** What stands for the person's words in a record handed over to be filled in. */
export const ANSWER_BLANK = '<answer>';

/**
 * The record of an answer the person gave to `choice` (`{choice, question}`) in
 * the note of `change`, one `node` works on, with everything `noteAnswer`
 * asks of it but the words, which stand as `answer`.
 */
export function noteRecord(doc, node, { choice, question }, { revise }, answer = ANSWER_BLANK) {
  const given = key => ((revise[key] ?? null) === null ? {} : { [key]: revise[key] });
  return {
    by: 'operator', question_id: choice, question, answer, attempt: Number(doc.workflow.nodes[node].attempt ?? 1),
    ...given('answered_by'), ...given('on_behalf_of'), ...given('at'),
  };
}

/** The choices still unanswered that the note of a change `node` works on may settle; none when there is no such change. */
export function choicesToSettle(doc, node) {
  return changesAskedOf(doc, node).some(mayAnswer) ? runChoices(doc).filter(each => each.state === 'unanswered') : [];
}

const listed = numbers => `${numbers.length === 1 ? 'line' : 'lines'} ${numbers.join(', ')}`;

/**
 * `summaries` with each `change_replies` a patch sends as the writer records
 * it: laid over the replies the step already holds to the changes it works on,
 * in line order, those to a change of another checkpoint kept. What cannot be read as a
 * reply is dropped with a warning; a reply with no reason is kept with one.
 * `before` holds each step's status ahead of the write: until a step has
 * closed, a reply also replaces the one held for a line whose follow-up was
 * answered since (`changesRepliedTo`). A reply the person has read (`wasShown`)
 * keeps, as `before`, the result they read once its own is another. A reply of
 * a step after the one a checkpoint's change names is taken for what is left
 * of that change (`laterReplies`): one that names the checkpoint as its `gate`,
 * or any at a step that owes no replies of its own and has one such change
 * left to it (`changesLeftTo`, which reads `builds`).
 */
export function withReplies(doc, summaries, warnings, before = {}, builds = () => new Set()) {
  if (!isPlainObject(summaries)) return summaries;
  return Object.fromEntries(Object.entries(summaries).map(([node, value]) => {
    if (!isPlainObject(value) || !Object.hasOwn(value, REPLIES)) return [node, value];
    const { [REPLIES]: given, ...entry } = value;
    const at = `node_summaries.${node}.${REPLIES}`;
    const changes = changesRepliedTo(doc, node, before?.[node] === 'completed');
    const lefts = Array.isArray(given) ? changesLeftTo(doc, node, builds) : [];
    const leftOf = item => lefts.find(change => isPlainObject(item) && item.gate === change.gate) ?? (changes.length === 0 && lefts.length === 1 ? lefts[0] : null);
    const sent = lefts.length === 0 ? given : given.filter(item => leftOf(item) === null);
    const finished = lefts.flatMap(change => laterReplies(doc, node, change, { sent: given.filter(item => leftOf(item) === change), at, builds }, warnings));
    if (lefts.length > 0 && changes.length === 0) {
      if (sent.length) warnings.push(`change-reply-unclear: ${sent.length === 1 ? 'a reply' : `${sent.length} replies`} in ${at} ${sent.length === 1 ? 'was' : 'were'} left out: more than one checkpoint's change is open to this step. Send each with its gate, ${lefts.map(change => change.gate).join(' or ')}`);
      entry[REPLIES] = [...heldReplies(doc, node).filter(each => !lefts.some(change => answers(change, each))), ...finished];
      return [node, entry];
    }
    if (changes.length === 0) {
      warnings.push(`change-reply-unasked: ${at} was left out: no change a person asked for sends this step back or reworks its question set, and only the step a change names, or one after it on the way back to the checkpoint, replies to it. If a line of an earlier change no longer holds, say so as an open risk`);
      return [node, entry];
    }
    if (!Array.isArray(sent)) {
      warnings.push(`change-reply-unread: ${at} was left out: it is not a list of {line, result, reason}`);
      return [node, entry];
    }
    const lines = numberedLines(changes);
    const replies = new Map();
    const moved = numbersMoved(doc, node, changes);
    for (const item of sent) {
      const read = readReply(item, { lines, replies, moved, at }, warnings);
      if (read !== null) replies.set(read.number, read.reply);
    }
    const held = heldReplies(doc, node);
    for (const each of lines) {
      const reply = replies.get(each.number);
      if (reply === undefined || !wasShown(doc, each.change, entry)) continue;
      const last = replyTo(held, each);
      const before = last?.before ?? last?.result ?? NOT_SAID;
      if (before !== reply.result) reply.before = before;
    }
    const others = held.filter(each => !changes.some(change => change.gate === each.gate) && !lefts.some(change => answers(change, each)));
    entry[REPLIES] = [...others, ...finished, ...lines.map(each => replies.get(each.number) ?? replyTo(held, each)).filter(reply => reply !== undefined)];
    return [node, entry];
  }));
}

/**
 * The replies `node` holds to `change`, a checkpoint's that names an earlier
 * step, once those `sent` are laid over its own. A line keeps the person's
 * number, and the reply of an earlier attempt until this one gives its own,
 * since a checkpoint says that it was given (`otherReply`). One that says less
 * than what stands is kept for the same reason. A line already done never goes
 * back (`besideDone`).
 */
function laterReplies(doc, node, change, { sent, at, builds }, warnings) {
  const lines = numberedLines([change]);
  const attempt = attemptOf(doc, node);
  const held = heldReplies(doc, node);
  const replies = new Map();
  for (const item of sent) {
    // A reply copied from the record carries the attempt this step gave it in.
    const { attempt: from, ...rest } = isPlainObject(item) ? item : {};
    const read = readReply(isPlainObject(item) ? { ...rest, ...((from ?? attempt) === attempt ? {} : { attempt: from }) } : item, { lines, replies, moved: false, at }, warnings);
    if (read === null) continue;
    const each = change.unfinished?.find(({ line }) => line === read.number) ?? lines[read.number - 1];
    if (besideDone(doc, node, each, { reply: read.reply, held: replyTo(held, each), at, builds }, warnings)) replies.set(read.number, { ...read.reply, attempt });
  }
  return lines.map(each => replies.get(each.number) ?? replyTo(held, each)).filter(reply => reply !== undefined);
}

/**
 * Whether `reply`, sent on `node` to the line `each`, is recorded: always while
 * the line is short of done. On a done line one that says less is kept beside
 * it when it may stand there (`standsBeside`) and a checkpoint to come, or the
 * run's close, still lists the line; a second `done` only where it answers such
 * a reply, of a step before `node` or `held`, the one `node` gave itself. Any
 * other is left out. Every reply that says less is warned of, but for one sent
 * again as recorded.
 */
function besideDone(doc, node, each, { reply, held, at, builds }, warnings) {
  const last = latestReply(doc, each, { but: node });
  if (last?.reply.result !== 'done') return true;
  const head = `change-reply-behind: the reply to line ${each.line} in ${at}`;
  const recorded = `${last.by} already recorded that line as done`;
  if (reply.result === 'done') {
    if (held !== undefined || otherReply(doc, each, { to: node }) !== null) return true;
    warnings.push(`${head} was left out: it says done, and ${recorded}`);
    return false;
  }
  // A line approved unfinished carries `then`; another of that change was read as done at its approval.
  if (each.then === undefined ? each.change.unfinished !== undefined : saidBefore(doc, each, builds())) {
    warnings.push(`${head} was left out: it says ${reply.result}, ${recorded}, and no checkpoint to come lists it. If it no longer holds, say so as an open risk`);
    return false;
  }
  if (!standsBeside(last, reply)) {
    warnings.push(`${head} was left out: it says ${reply.result} with no reason, and ${recorded}. Only a reply that says why is kept beside a done line, so send it again with its reason. If the line no longer holds, say so as an open risk`);
    return false;
  }
  if (held?.result !== reply.result || held.reason !== reply.reason || held.attempt !== attemptOf(doc, node)) {
    warnings.push(`${head} says ${reply.result}, and ${recorded}: the line stays done and this reply is kept beside it. If the line no longer holds, say so as an open risk`);
  }
  return true;
}

/**
 * Whether the person has read the replies held to `change`: a follow-up to it
 * was answered, waits for its answer now, or is answered by this very write or
 * by an answer the step holds and no write has recorded yet. `entry` is what
 * the write sends on the step. A checkpoint's change has no follow-up.
 */
function wasShown(doc, change, entry) {
  if (change.gate !== undefined) return false;
  if (followedUp(doc, change) || doc.orchestrator?.gate_pending?.node === change.reruns) return true;
  return [entry.answer, doc.node_summaries?.[change.reruns]?.answer].some(answer => isPlainObject(answer) && (answer.rework ?? null) === null);
}

/** The reply in `held` to a numbered line, or undefined. */
const replyTo = (held, { change, line }) => held.find(each => each.line === line && answers(change, each));

/** The keys the writer puts on a reply for the change it answers. */
const STAMP_KEYS = ['gate', 'revision', 'round', 'attempt'];

/**
 * The numbered line a reply sent as `line` names, or null when that is not
 * clear. A reply is numbered in the one list its step was asked, but one copied
 * from the record carries its change's stamp and its number in that change
 * alone, so a stamped one must fit exactly one line, by either number.
 */
function lineNamed(item, line, lines, moved) {
  const stamped = STAMP_KEYS.filter(key => (item[key] ?? null) !== null);
  if (stamped.length === 0) return moved ? null : lines[line - 1];
  const fits = lines.filter(each => (each.number === line || each.line === line) && stamped.every(key => String(each.change.stamp[key]) === String(item[key])));
  return fits.length === 1 ? fits[0] : null;
}

function readReply(item, { lines, replies, moved, at }, warnings) {
  const line = isPlainObject(item) ? Number(item.line) : NaN;
  if (!Number.isInteger(line) || line < 1 || line > lines.length) {
    warnings.push(`change-reply-no-line: a reply in ${at} was left out: its line is ${JSON.stringify(isPlainObject(item) ? item.line ?? null : item)}, and the change has ${lines.length === 1 ? 'one line, 1' : `lines 1 to ${lines.length}`}`);
    return null;
  }
  const named = lineNamed(item, line, lines, moved);
  if (named === null) {
    warnings.push(`change-reply-unclear: the reply to line ${line} in ${at} was left out: ${moved
      ? `another checkpoint sent the run back after the lines were numbered, so the number may name another line now. Send it again with ${JSON.stringify(lines[0].change.stamp)} beside it, its line counted in that change alone`
      : `with the ${STAMP_KEYS.filter(key => (item[key] ?? null) !== null).join(' and ')} it carries it names no line, or more than one. Send it again as {line, result, reason} alone, its line counted in the one list of ${lines.length} the step was asked`}`);
    return null;
  }
  const { number, change, line: own } = named;
  if (replies.has(number)) {
    warnings.push(`change-reply-repeated: ${at} replies to line ${number} more than once; the first reply stands`);
    return null;
  }
  if (!CHANGE_RESULTS.includes(item.result)) {
    warnings.push(`change-reply-result: the reply to line ${line} in ${at} was left out: its result is ${JSON.stringify(item.result ?? null)}, not one of ${CHANGE_RESULTS.join(', ')}`);
    return null;
  }
  const said = oneLine(item.reason);
  const reason = clipWords(said, CHANGE_REASON_MAX);
  if (reason !== said) warnings.push(`change-reply-reason-long: the reason for line ${line} in ${at} was cut to ${CHANGE_REASON_MAX} characters`);
  if (said === '') {
    warnings.push(`change-reply-reason-missing: the reply to line ${line} in ${at} is ${item.result} with no reason; say ${item.result === 'done' ? 'what is different now' : 'why'} in a write that sends the reply again`);
  }
  return { number, reply: { line: own, result: item.result, ...(reason === '' ? {} : { reason }), ...change.stamp } };
}

/** The warning a write owes when it completes a step with a line of a change left without a reply, one per change, or none. */
export function repliesOwed(doc, before) {
  return [...new Set(changesOf(doc).map(change => change.reruns))].flatMap(node => {
    if (nodesOf(doc)[node]?.status !== 'completed' || before[node] === 'completed') return [];
    const held = heldReplies(doc, node);
    const changes = changesAskedOf(doc, node);
    const lines = numberedLines(changes).filter(each => replyTo(held, each) === undefined);
    return changes.flatMap(change => {
      const missing = lines.filter(each => each.change === change).map(each => each.number);
      if (!missing.length) return [];
      return [`change-reply-missing: ${node} completed with no reply to ${listed(missing)} of the change asked ${change.gate === undefined ? 'of its question set' : `at ${change.gate}`}; `
        + `the next checkpoint says the step did not say. Send node_summaries.${node}.${REPLIES} for ${missing.length === 1 ? 'it' : 'them'}, as {line, result, reason}`];
    });
  });
}

/**
 * The warning a write owes when it completes the last step before the
 * checkpoint that asked for a change while a line still reads as an earlier
 * step left it, short of done: the work since may have finished it, and only
 * the session can say so. One per change, or none.
 */
export function repliesStale(doc, before) {
  const recorded = nodesOf(doc);
  const ended = id => ['completed', 'skipped'].includes(recorded[id]?.status);
  const closed = frozenIds(recorded).filter(id => ended(id) && before[id] !== recorded[id].status);
  if (!closed.some(id => changeLeftTo(doc, id) !== null)) return [];
  const node = frozenIds(recorded).findLast(id => recorded[id]?.status === 'completed' && changeLeftTo(doc, id) !== null);
  if (node === undefined) return [];
  const change = changeLeftTo(doc, node);
  if (frozenIds(recorded).some(id => !ended(id) && changeLeftTo(doc, id) !== null)) return [];
  const stale = unfinishedLines(doc, node).filter(each => each.gate === change.gate).filter(each => each.last !== null && each.last.by !== node && !closed.includes(each.last.by) && !spokenSince(doc, each));
  if (stale.length === 0) return [];
  return [staleLine(node, stale, `asked at ${change.gate}`)];
}

function staleLine(node, stale, where) {
  const [first] = stale;
  const says = stale.map(({ number, last }) => `line ${number} still reads ${last.reply.result}, as ${last.by} left it`).join('; ');
  return `change-reply-stale:${node} — of the change ${where}, ${says}. If a step since did the rest, send node_summaries.${node}.${REPLIES}: `
    + `${JSON.stringify([{ line: first.number, gate: first.change.gate, result: 'done', reason: '<what is different now>' }])}. If it still holds, send nothing`;
}

/**
 * The same warning for the lines approved while not done: owed once, when the
 * last step before the checkpoint that would say nobody spoke to a line closes.
 */
export function earlierStale(doc, before, builds) {
  const changes = approvedChanges(doc);
  if (changes.length === 0) return [];
  const recorded = nodesOf(doc);
  const ended = id => ['completed', 'skipped'].includes(recorded[id]?.status);
  return changes.flatMap(change => {
    const later = after(doc, change.gate);
    const silent = change.unfinished.filter(each => !saidBefore(doc, each, builds()) && latestReply(doc, each)?.by === each.then.by && !spokenSince(doc, each));
    if (silent.length === 0) return [];
    const gate = frozenIds(recorded).find(id => recorded[id]?.kind === 'gate' && !ended(id) && silent.some(each => saysAt(doc, each, id, builds())));
    if (gate === undefined) return [];
    const way = frozenIds(recorded).filter(id => later.has(id) && after(doc, id).has(gate));
    const node = way.findLast(id => recorded[id]?.kind !== 'gate' && recorded[id]?.status === 'completed');
    if (node === undefined || !way.every(ended) || !way.some(id => recorded[id]?.kind !== 'gate' && before[id] !== recorded[id]?.status)) return [];
    return [staleLine(node, silent.map(each => ({ ...each, last: each.then })), `approved unfinished at ${change.gate}`)];
  });
}

/** What the write recording a change says of a note past the published limits, which is kept whole; or none. */
export function longNote(note) {
  const lines = noteLines(note);
  const long = lines.flatMap((line, index) => ([...line].length > NOTE_LIMITS.line_chars ? [index + 1] : []));
  const over = [
    ...(lines.length > NOTE_LIMITS.lines ? [`has ${lines.length} lines, and a checkpoint lists the first ${NOTE_LIMITS.lines}`] : []),
    ...(long.length ? [`runs past ${NOTE_LIMITS.line_chars} characters in ${listed(long)}, which a checkpoint shows cut and marked`] : []),
  ];
  return over.length ? [`revise-note-long: the note ${over.join(', and ')}. All of it is recorded, and the step is asked every line whole`] : [];
}

/**
 * What the checkpoint `gate` carries of the changes being worked on:
 * `{asked, more}`, each line with the reply given to it, or null. A
 * checkpoint's change is carried by the checkpoint that sent the run back and
 * by each one asked on the way to it; when that one is skipped, by the next one
 * after it. A set's is carried by the next checkpoint after its step. A
 * checkpoint on a branch beside a change carries nothing of it. After them come
 * the lines of a set's change whose reply became another one since a follow-up
 * showed it, carried by that same next checkpoint, each with `before`.
 */
export function askedAt(doc, gate) {
  const lines = numberedLines(changesOf(doc).filter(change => (change.gate === undefined ? carriesSet : carries)(doc, change, gate)));
  return listOf(doc, [...lines, ...updatedLines(doc, gate, lines.length)], gate === HELD_APPROVAL ? null : gate);
}

/**
 * The lines whose reply changed since the person read it, for the checkpoint
 * `gate`, numbered on from `from`. Each keeps its place in its own change, so
 * the lines left out leave a gap and no number names another line.
 */
function updatedLines(doc, gate, from) {
  let count = from;
  return withLines(latestSetChanges(doc).filter(change => followedUp(doc, change) && carriesSet(doc, change, gate))).flatMap(change => {
    const held = heldReplies(doc, change.reruns);
    const updated = numberedLines([change]).map(each => ({ ...each, number: count + each.line, before: replyTo(held, each)?.before })).filter(each => each.before !== undefined);
    if (updated.length) count += change.lines.length;
    return updated;
  });
}

/** What the request `node` asks after a change to its question set carries of that change alone, as `askedAt` gives it; null when its last round was no change. */
export function askedInSet(doc, node) {
  const change = setChangeOf(doc, node);
  return change === null ? null : listOf(doc, numberedLines([change]));
}

/** Numbered `lines` as `{asked, more}`: one list within the limits, each with its reply; null with no line. */
function listOf(doc, lines, to = null) {
  if (lines.length === 0) return null;
  const asked = lines.slice(0, NOTE_LIMITS.lines).map(each => {
    const reply = latestReply(doc, each)?.reply;
    return { line: each.number, text: marked(each.text), ...(reply ? { result: reply.result, ...(reply.reason ? { reason: reply.reason } : {}) } : {}), ...(each.before === undefined ? {} : { before: each.before }), ...alsoOf(otherReply(doc, each, { to })) };
  });
  return { asked, more: lines.length - asked.length };
}

/**
 * The `reply:` lines of the checkpoint `gate`, for the write that answers its
 * last open choice. One for each line it carries that is short of done: a step
 * may have left the line for that very answer. Nothing on record ties the two,
 * so the line says how to reply again and that sending nothing leaves it as it
 * is. It names the last step that spoke to the line, whose new reply then takes
 * the place of its old one and leaves none that says less beside it. One, for
 * the same reason, for each done line with a reply that says less beside it:
 * the answers may have settled that, and only a new reply of the step that gave
 * it takes it away. And one for each other done line whose reason the answers
 * may have overtaken (`mayBeOutdated`), naming the step whose reply stands:
 * another step's `done` would not take its place.
 */
export function replyLines(doc, gate) {
  return [...new Set(changesOf(doc).map(change => change.reruns))].flatMap(node => numberedLines(changesAskedOf(doc, node))
    .filter(({ change }) => (change.gate === undefined ? carriesSet : carries)(doc, change, gate))
    .flatMap(each => {
      const last = latestReply(doc, each);
      const reply = last?.reply;
      const head = `reply: line ${each.number} "${clipWords(oneLine(each.text), QUOTED)}" `;
      const reason = reply?.reason ? ` — ${reply.reason}` : '';
      const stop = /[.!?]$/.test(reason) ? '' : '.';
      const other = otherReply(doc, each, { to: gate === HELD_APPROVAL ? null : gate });
      if (reply?.result === 'done') {
        if (other !== null && changeLeftTo(doc, other.by) !== null) {
          const { result, reason: why } = other.reply;
          return [`${head}stands as done${reason}${stop} Beside it, ${other.by} said ${result === 'partly' ? 'partly done' : 'not done'} — ${why}${/[.!?]$/.test(why) ? '' : '.'} `
            + `Only when these answers settle that, send ${sendAgain(each, other.by)}, which replaces both; otherwise send nothing and go on`];
        }
        return mayBeOutdated(doc, each, last, gate)
          ? [`${head}stands as done${reason}${stop} Only when these answers leave that reason out of date, send ${sendAgain(each, last.by)}, which replaces it; otherwise send nothing and go on`] : [];
      }
      const step = [other?.by, last?.by].find(id => id !== undefined && changeLeftTo(doc, id) !== null) ?? node;
      return [`${head}${reply === undefined ? 'has no reply' : `stands as ${reply.result === 'partly' ? 'partly done' : 'not done'}${reason}`}${stop} `
        + `Only when these answers finish it, send ${sendAgain(each, step)}; otherwise send nothing and go on`];
    }));
}

/**
 * Whether the reason of `last`, the `done` that stands for a line, may be older
 * than what a person has chosen since: its step held a choice answered at the
 * checkpoint `gate` after the change was asked, so it wrote the reason before
 * the answer. An answer that came with the change, or before it, was there to
 * read, and a choice another step raised is not one this step wrote about.
 */
function mayBeOutdated(doc, { change: { revise } }, last, gate) {
  return last.reply.reason !== undefined && runChoices(doc).some(({ state, at, item, nodes }) => state === 'answered' && at === gate && nodes.includes(last.by)
    && !sameAnswer(revise, item) && ((item.at ?? null) === null || compareStamps(item.at, revise.at) >= 0));
}

/** What `step` sends to say anew that a line is done: a step the change does not name counts the line in that change and names its checkpoint. */
function sendAgain({ change, line, number }, step) {
  const named = step === change.reruns ? { line: number } : { line, gate: change.gate };
  return `node_summaries.${step}.${REPLIES} ${JSON.stringify([{ ...named, result: 'done', reason: '<what is different now>' }])}`;
}

/** What `askedAt` or `askedInSet` gives, as the two keys a request and a checkpoint carry; none for null. */
export function askedKeys(change) {
  return change === null ? {} : { asked: change.asked, ...(change.more > 0 ? { asked_more: change.more } : {}) };
}

/** The ids downstream of `id` in the frozen graph. */
function after(doc, id) {
  const recorded = Object.entries(nodesOf(doc)).filter(([, entry]) => isPlainObject(entry));
  return downstreamOf(recorded.map(([each, entry]) => ({ id: each, needs: Array.isArray(entry.needs) ? entry.needs.map(String) : [] })), id);
}

function carries(doc, change, gate) {
  if (gate === change.gate) return true;
  const recorded = nodesOf(doc);
  if (gate !== HELD_APPROVAL && after(doc, change.reruns).has(gate) && (change.gate === HELD_APPROVAL || after(doc, gate).has(change.gate))) return true;
  if (change.gate === HELD_APPROVAL || recorded[change.gate]?.status !== 'skipped') return false;
  const later = after(doc, change.gate);
  return (gate === HELD_APPROVAL || later.has(gate)) && ![...later].some(id => recorded[id]?.kind === 'gate' && recorded[id]?.status === 'completed');
}

/**
 * Whether `gate` is the next checkpoint after a step whose set a change was
 * asked of: it stands after the step, and no checkpoint there has shown the
 * change already, by completing or by an answer given since, as one that then
 * sent a later step back.
 */
function carriesSet(doc, change, gate) {
  const recorded = nodesOf(doc);
  const later = after(doc, change.reruns);
  if (gate !== HELD_APPROVAL && !later.has(gate)) return false;
  const since = Date.parse(change.revise.at);
  const shown = id => (id !== gate && recorded[id]?.status === 'completed')
    || decisionsOf(doc, id).some(item => typeof item.option === 'string' && Date.parse(item.at) > since);
  return ![...later].filter(id => recorded[id]?.kind === 'gate').concat(HELD_APPROVAL).some(shown);
}

/** A line's text within the limit, saying how much of it is left out. */
function marked(text) {
  const chars = [...text];
  if (chars.length <= NOTE_LIMITS.line_chars) return text;
  const tail = left => `… (${left} more characters in the run's record)`;
  const kept = NOTE_LIMITS.line_chars - tail(chars.length).length;
  return `${chars.slice(0, kept).join('')}${tail(chars.length - kept)}`;
}
