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
import { choiceName, clipWords, decisionOf, gateAnswer, isPlaceholderName, noteInline, noteLines, oneLine, personShown } from './items.mjs';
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

/** What an answer taken from a change's note must share with the revise that carries it. */
const REVISE_KEYS = ['answered_by', 'on_behalf_of', 'at'];

/** Words as they are looked for in a note: lower case, with one space between and around them. */
const plainWords = text => ` ${oneLine(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

/**
 * Whether `note` gives `answer`: its words stand there whole and in that order,
 * so "No" is not read out of "not now", or it is one of `ways` written out with
 * what it changes and the note says that way's name.
 */
function saidIn(note, answer, ways = []) {
  const says = text => plainWords(text).trim() !== '' && plainWords(note).includes(plainWords(text));
  return says(answer) || ways.some(({ way, brings }) => brings && plainWords(answer) === plainWords(`${way} ${brings}`) && says(way));
}

/** The choice of the run that goes by `name`, as `runChoices` gives it, or undefined. */
const choiceCalled = (doc, name) => runChoices(doc).find(each => each.choice === name || each.names.includes(name));

/**
 * `item`, a decision sent on `node`, held against the change that sends `node`
 * back: null when no change does, or the item names no choice the run knows by
 * its `question_id`, its `choice` or its question's words. Else
 * `{change, revise, name, choice, missing, wrong, said}`: `name` the choice's
 * name, `choice` the choice itself while a step holds it; `missing`
 * the keys the item lacks for the revise to prove it, `wrong` those it carries
 * with another value, each `{key, sent, wanted}`; `said` whether the note gives
 * the answer (`saidIn`).
 */
function noteCheck(doc, node, item) {
  if (!isPlainObject(item) || Object.hasOwn(item, 'option')) return null;
  const change = changeAskedOf(doc, node);
  if (change === null) return null;
  const known = knownChoices(doc);
  const byId = [item.question_id ?? item.choice].find(id => typeof id === 'string' && known.has(id));
  const question = decisionOf(item)?.question;
  const name = byId === undefined ? known.get(choiceName(question)) : knownName(known, { choice: byId, question });
  if (name === undefined) return null;
  const revise = gateAnswer(doc.node_summaries[change.gate].decisions);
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
  if (picksAt(doc, check.change.gate).some(pick => pick.choice === check.name && sameAnswer(check.revise, pick))) return 'picked';
  return check.said ? 'note' : null;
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
  const read = decisionOf(item);
  const id = typeof item.question_id === 'string' && item.question_id !== '' ? item.question_id : null;
  const about = oneLine(read?.question) !== '' ? `"${clipWords(oneLine(read.question), QUOTED)}"` : id ?? 'a question it does not name';
  const head = `answer-not-the-persons:${node} — the answer "${clipWords(oneLine(item.answer) || (read?.decision ?? ''), QUOTED)}" to ${about} was sent as a person's and is recorded as ${owner}`;
  const check = noteCheck(doc, node, item);
  const choice = check?.choice;
  if (choice === undefined || choice.state === 'answered') return `${head}: ${why}`;
  const faults = [
    ...(check.missing.length ? [`it carries no ${check.missing.join(', no ')}`] : []),
    ...check.wrong.map(({ key, sent, wanted }) => `its ${key} is ${JSON.stringify(sent)}, not ${wanted === null ? 'left out, as the change has none' : JSON.stringify(wanted)}`),
    ...(check.said ? [] : ['its words do not stand in the note of the change']),
  ];
  return `${head}: ${faults.join('; ')}. The choice stays open. When the note names the answer, send it again as `
    + `${JSON.stringify(noteRecord(doc, node, choice, check.said ? oneLine(item.answer) : ANSWER_BLANK))}${check.said ? '' : `, ${ANSWER_BLANK} being the note's own words`}; otherwise leave it open`;
}

/**
 * The warning for `item`, an answer recorded on `node` as the person's, when it
 * claims to come from the note of the change that sends `node` back and the
 * note does not give it (`saidIn`); null for any other. It claims that by the
 * revise's own time, or, in a run a driver answers (`driven`), by naming a
 * person, since any other answer comes in there through a recorded request.
 * Only words are compared, so a paraphrase is warned of too: it is to check.
 */
export function unsaidAnswer(doc, node, item, { driven }) {
  if (decisionOf(item)?.by !== 'operator') return null;
  const check = noteCheck(doc, node, item);
  if (check === null || check.said) return null;
  const named = !isPlaceholderName(item.answered_by) || (item.on_behalf_of ?? null) !== null;
  if (!(driven && named) && ((item.at ?? null) === null || item.at !== check.revise.at)) return null;
  return `note-answer-unfound:${node} — the answer "${clipWords(oneLine(item.answer) || decisionOf(item).decision, QUOTED)}" to "${clipWords(oneLine(check.choice?.question ?? item.question), QUOTED)}" `
    + `is recorded as ${personShown(item.answered_by ?? item.on_behalf_of) || 'the person'}'s, and those words do not stand in the note of the change: "${clipWords(noteInline(check.change.note), 2 * QUOTED)}". `
    + 'Check it against the note: a paraphrase may stand; for another answer, send it again in the note\'s own words';
}

/** The longest question or answer a warning quotes, in characters. */
const QUOTED = 160;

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
