/**
 * A change a person asked for, line by line: what the step it sends back is
 * asked, the reply that step records for each line, and what the next
 * checkpoint shows of both.
 *
 * The note stays as the person sent it, on the checkpoint's answer; its lines
 * are numbered whenever they are read (`noteLines` in `items.mjs`). The replies
 * stand on the summary of the one step the change re-runs, as `change_replies`.
 * The writer puts the change they answer on each (`gate`, `revision`), so a
 * reply to an earlier change is never read as one to this change, and a line
 * with no reply reads as one the step did not speak to. Nothing here refuses a
 * write, and nothing is filled in for the step.
 */

import { downstreamOf } from './graph.mjs';
import { CHANGE_REASON_MAX, CHANGE_RESULTS, NOTE_LIMITS } from './interface-shapes.mjs';
import { clipWords, gateAnswer, noteLines, oneLine } from './items.mjs';
import { knownChoices, knownName, picksAt, runChoices } from './open-choices.mjs';
import { HELD_APPROVAL } from './question-triage.mjs';
import { openRevision } from './revise.mjs';
import { isPlainObject } from './state-read.mjs';

/** The summary key the replies stand under. */
export const REPLIES = 'change_replies';

/** The change the run is working on, applied, with its `lines`; or null. */
function changeOf(doc) {
  const open = openRevision(doc);
  if (open === null || !open.applied || typeof open.note !== 'string') return null;
  const lines = noteLines(open.note);
  return lines.length ? { ...open, lines } : null;
}

/** The change `node` owes a reply to, as `changeOf` gives it, or null when it re-runs for none or for another step's. */
export function changeAskedOf(doc, node) {
  const change = changeOf(doc);
  return change !== null && change.reruns === node ? change : null;
}

function answers(change, reply) {
  return isPlainObject(reply) && reply.gate === change.gate && reply.revision === change.revision;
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

/**
 * How the writer takes `item`, a decision sent on `node`, as an answer the
 * person gave in the note of the change that sends `node` back: `'note'` when
 * it is one, `'picked'` when a pick of the same choice came beside that change,
 * so it would be a second record, or null for any other item.
 *
 * It is one only with everything the revise proves: a choice the run knows as
 * its `question_id`, no `option`, the step's current attempt, the person, the
 * relayed person and the time of that revise, and an answer whose words stand,
 * whole and in that order, in the note. The revise was held to a person's answer when it was recorded,
 * so such an item needs no proof of its own.
 */
export function noteAnswer(doc, node, item) {
  if (!isPlainObject(item) || item.by !== 'operator' || typeof item.question_id !== 'string' || Object.hasOwn(item, 'option')) return null;
  const change = changeAskedOf(doc, node);
  if (change === null || (item.attempt ?? 1) !== (doc.workflow.nodes[node].attempt ?? 1)) return null;
  const known = knownChoices(doc);
  if (!known.has(item.question_id)) return null;
  const revise = gateAnswer(doc.node_summaries[change.gate].decisions);
  if (!['answered_by', 'on_behalf_of', 'at'].every(key => (item[key] ?? null) === (revise[key] ?? null))) return null;
  const name = knownName(known, { choice: item.question_id, question: item.question });
  if (picksAt(doc, change.gate).some(pick => pick.choice === name && sameAnswer(revise, pick))) return 'picked';
  // Whole words, so an answer "No" is not read out of a note that says "not now".
  const words = text => ` ${oneLine(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
  return words(item.answer).trim() !== '' && words(change.note).includes(words(item.answer)) ? 'note' : null;
}

/**
 * `decisions` of `node` without what `noteAnswer` reads as a second record of
 * a choice picked beside the change, each left out with a warning.
 */
export function withoutPicked(doc, node, decisions, warnings) {
  return decisions.filter(item => {
    if (noteAnswer(doc, node, item) !== 'picked') return true;
    warnings.push(`choice-already-picked: an answer to ${item.question_id} on node_summaries.${node} was left out: the person picked an answer to that choice beside the change, and the pick stands`);
    return false;
  });
}

/** What stands for the person's words in a record handed over to be filled in. */
export const ANSWER_BLANK = '<answer>';

/**
 * The record of an answer the person gave to `choice` (`{choice, question}`) in
 * the note of the change that sends `node` back, with everything `noteAnswer`
 * asks of it but the words, which stand as `answer`; null when no change does.
 */
export function noteRecord(doc, node, { choice, question }, answer = ANSWER_BLANK) {
  const change = changeAskedOf(doc, node);
  if (change === null) return null;
  const revise = gateAnswer(doc.node_summaries[change.gate].decisions);
  const given = key => ((revise[key] ?? null) === null ? {} : { [key]: revise[key] });
  return {
    by: 'operator', question_id: choice, question, answer, attempt: Number(doc.workflow.nodes[node].attempt ?? 1),
    ...given('answered_by'), ...given('on_behalf_of'), ...given('at'),
  };
}

/** The choices still unanswered that the note of the change sending `node` back may settle; none when no change does. */
export function choicesToSettle(doc, node) {
  return changeAskedOf(doc, node) === null ? [] : runChoices(doc).filter(each => each.state === 'unanswered');
}

const listed = numbers => `${numbers.length === 1 ? 'line' : 'lines'} ${numbers.join(', ')}`;

/**
 * `summaries` with each `change_replies` a patch sends as the writer records
 * it: laid over the replies the step already holds to this change, in line
 * order, those to a change of another checkpoint kept. What cannot be read as a
 * reply is dropped with a warning; a reply with no reason is kept with one.
 */
export function withReplies(doc, summaries, warnings) {
  if (!isPlainObject(summaries)) return summaries;
  return Object.fromEntries(Object.entries(summaries).map(([node, value]) => {
    if (!isPlainObject(value) || !Object.hasOwn(value, REPLIES)) return [node, value];
    const { [REPLIES]: sent, ...entry } = value;
    const at = `node_summaries.${node}.${REPLIES}`;
    const change = changeAskedOf(doc, node);
    if (change === null) {
      warnings.push(`change-reply-unasked: ${at} was left out: no change a person asked for sends this step back, and only the step a change names replies to it`);
      return [node, entry];
    }
    if (!Array.isArray(sent)) {
      warnings.push(`change-reply-unread: ${at} was left out: it is not a list of {line, result, reason}`);
      return [node, entry];
    }
    const replies = new Map();
    for (const item of sent) {
      const reply = readReply(item, change, replies, at, warnings);
      if (reply !== null) replies.set(reply.line, reply);
    }
    const held = heldReplies(doc, node);
    const kept = held.filter(each => answers(change, each) && !replies.has(each.line));
    const others = held.filter(each => each.gate !== change.gate);
    entry[REPLIES] = [...others, ...[...kept, ...replies.values()].sort((a, b) => a.line - b.line)];
    return [node, entry];
  }));
}

function readReply(item, change, replies, at, warnings) {
  const line = isPlainObject(item) ? Number(item.line) : NaN;
  if (!Number.isInteger(line) || line < 1 || line > change.lines.length) {
    warnings.push(`change-reply-no-line: a reply in ${at} was left out: its line is ${JSON.stringify(isPlainObject(item) ? item.line ?? null : item)}, and the change has ${change.lines.length === 1 ? 'one line, 1' : `lines 1 to ${change.lines.length}`}`);
    return null;
  }
  if (replies.has(line)) {
    warnings.push(`change-reply-repeated: ${at} replies to line ${line} more than once; the first reply stands`);
    return null;
  }
  if (!CHANGE_RESULTS.includes(item.result)) {
    warnings.push(`change-reply-result: the reply to line ${line} in ${at} was left out: its result is ${JSON.stringify(item.result ?? null)}, not one of ${CHANGE_RESULTS.join(', ')}`);
    return null;
  }
  const said = oneLine(item.reason);
  const reason = clipWords(said, CHANGE_REASON_MAX);
  if (reason !== said) warnings.push(`change-reply-reason-long: the reason for line ${line} in ${at} was cut to ${CHANGE_REASON_MAX} characters`);
  if (said === '' && item.result !== 'done') {
    warnings.push(`change-reply-reason-missing: the reply to line ${line} in ${at} is ${item.result} with no reason; say why in a write that sends the reply again`);
  }
  return { line, result: item.result, ...(reason === '' ? {} : { reason }), gate: change.gate, revision: change.revision };
}

/** The warning a write owes when it completes the step a change re-runs with a line left without a reply, or none. */
export function repliesOwed(doc, before) {
  const change = changeOf(doc);
  if (change === null) return [];
  const status = doc.workflow?.nodes?.[change.reruns]?.status;
  if (status !== 'completed' || before[change.reruns] === 'completed') return [];
  const replied = new Set(heldReplies(doc, change.reruns).filter(each => answers(change, each)).map(each => each.line));
  const missing = change.lines.map((_, index) => index + 1).filter(line => !replied.has(line));
  if (!missing.length) return [];
  return [`change-reply-missing: ${change.reruns} completed with no reply to ${listed(missing)} of the change asked at ${change.gate}; `
    + `the next checkpoint says the step did not say. Send node_summaries.${change.reruns}.${REPLIES} for ${missing.length === 1 ? 'it' : 'them'}, as {line, result, reason}`];
}

/** What a gate revise says of a note past the published limits, which is kept whole; or none. */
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
 * What the checkpoint `gate` carries of the change being worked on:
 * `{asked, more}`, each line with the reply given to it, or null. Carried by
 * the checkpoint that sent the run back and by each one asked on the way to
 * it; when that one is skipped, by the next one after it. A checkpoint on a
 * branch beside it carries nothing.
 */
export function askedAt(doc, gate) {
  const change = changeOf(doc);
  if (change === null || !carries(doc, change, gate)) return null;
  const replies = new Map(heldReplies(doc, change.reruns).filter(each => answers(change, each)).map(each => [each.line, each]));
  const asked = change.lines.slice(0, NOTE_LIMITS.lines).map((text, index) => {
    const reply = replies.get(index + 1);
    return { line: index + 1, text: marked(text), ...(reply ? { result: reply.result, ...(reply.reason ? { reason: reply.reason } : {}) } : {}) };
  });
  return { asked, more: change.lines.length - asked.length };
}

function carries(doc, change, gate) {
  if (gate === change.gate) return true;
  const recorded = isPlainObject(doc.workflow?.nodes) ? doc.workflow.nodes : {};
  const nodes = Object.entries(recorded).filter(([, entry]) => isPlainObject(entry)).map(([id, entry]) => ({ id, needs: Array.isArray(entry.needs) ? entry.needs.map(String) : [] }));
  const after = id => downstreamOf(nodes, id);
  if (gate !== HELD_APPROVAL && after(change.reruns).has(gate) && (change.gate === HELD_APPROVAL || after(gate).has(change.gate))) return true;
  if (change.gate === HELD_APPROVAL || recorded[change.gate]?.status !== 'skipped') return false;
  const later = after(change.gate);
  return (gate === HELD_APPROVAL || later.has(gate)) && ![...later].some(id => recorded[id]?.kind === 'gate' && recorded[id]?.status === 'completed');
}

/** A line's text within the limit, saying how much of it is left out. */
function marked(text) {
  const chars = [...text];
  if (chars.length <= NOTE_LIMITS.line_chars) return text;
  const tail = left => `… (${left} more characters in the run's record)`;
  const kept = NOTE_LIMITS.line_chars - tail(chars.length).length;
  return `${chars.slice(0, kept).join('')}${tail(chars.length - kept)}`;
}
