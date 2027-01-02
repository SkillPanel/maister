/**
 * The run's record of choices a person opened again, read. `ask-again` takes an
 * answer back by moving it: every item under the choice's id leaves the
 * `decisions` it stood in, so every reader of decisions finds an unsettled
 * choice, and is kept whole in `reopened`, a top-level list the engine alone
 * writes and only adds to. Its last entry says where the run stands
 * (`openChoice`): `taken_back` waits for the answers, `answered` with a changed
 * one and steps built on the old waits for keep or stop, and after `stopped`
 * the closing patch alone may follow.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parse } from './state-read.mjs';
import { attemptNumber, andList, answerText, choiceKey, compareStamps, decisionOf, isHostAnswer, isPlaceholderName, personShown, roundNumber } from './items.mjs';
import { isTerminalDriver } from './driver.mjs';
import { REQUEST_SUFFIX } from './gate-index.mjs';
import { asksForChange, foldAnswer, requestQuestions } from './question-set.mjs';
import { shellPath } from '../../../../lib/shell-path.mjs';

export const list = value => (Array.isArray(value) ? value : []);
export const nodesOf = doc => doc.workflow?.nodes ?? {};
const ENDED = new Set(['completed', 'skipped', 'failed', 'stopped']);

/** The record itself, in order. */
export const reopenedOf = doc => list(doc.reopened);

/** Each choice of the opening `taken` its answers changed, `{choice, question, was, answer}`. */
export function changedIn(taken, answered) {
  return taken.choices.map(each => ({ ...each, was: answerText(each.items.at(-1)), ...answered.answers.find(other => other.choice === each.choice) })).filter(each => String(each.same) === 'false');
}

/**
 * The question the run waits on since a choice was opened again, or null:
 * `{stage, node, taken, choices: [{choice, question}], changed}`, `stage`
 * `answer` for the choices themselves, `keep` for the work built on the old
 * answers, `stop` while a run the person stopped is not closed yet.
 */
export function openChoice(doc) {
  const entries = reopenedOf(doc);
  const last = entries.at(-1);
  if (last === undefined || last.is === 'kept') return null;
  const taken = entries.findLast(each => each.is === 'taken_back');
  const open = { stage: 'answer', node: taken.node, taken, choices: taken.choices, changed: [] };
  if (last === taken) return open;
  if (last.is === 'stopped') return runClosed(doc) ? null : { ...open, stage: 'stop', choices: [] };
  const changed = changedIn(taken, last);
  if (!changed.length || !taken.built_on.length) return null;
  const count = entries.filter(each => each.question_id !== undefined).length + 1;
  const first = changed.length === 1 ? ['answer', 'it'] : ['answers', 'them'];
  const question = `${nowInstead(changed)}. ${andList(taken.built_on.map(each => each.step))} came after the first ${first[0]} and may rest on ${first[1]}. What should happen with ${taken.built_on.length === 1 ? 'it' : 'them'}?`;
  return { ...open, stage: 'keep', changed, choices: [{ choice: `changed-answer-${count}`, question }] };
}

/** Whether the run ended for good. A driver holds a run from outside by writing `stopped` while steps are still due; the run's own closing patch ends every step. */
export function runClosed(doc) {
  const status = doc.task?.status;
  return status === 'completed' || status === 'failed' || (status === 'stopped' && (isTerminalDriver(doc) || Object.values(nodesOf(doc)).every(each => ENDED.has(each.status))));
}

/**
 * The question sets of `node` in a run that reopened or withdrew one of them,
 * else null: `next`, one above every round the step ever used, so that no answer
 * to an older question fits, and `spent`, how many sets of this attempt count
 * against the limit, read from the highest round since a later answer to the
 * same question replaces the one before.
 */
export function roundsOf(doc, node, attempt) {
  const own = reopenedOf(doc).filter(each => each.node === node);
  const skipped = reopenedOf(doc).flatMap(each => [each.node === node ? each.round : undefined, each.withdrawn?.node === node ? each.withdrawn.round : undefined]).filter(each => each !== undefined).map(Number);
  if (!own.length && !skipped.length) return null;
  const items = [...list(doc.node_summaries?.[node]?.decisions), ...own.flatMap(each => list(each.choices)).flatMap(each => each.items)]
    .filter(item => typeof item?.question_id === 'string' && (decisionOf(item)?.by === 'operator' || isHostAnswer(item)));
  const highest = which => Math.max(0, ...items.filter(which).map(item => roundNumber(item) ?? 1));
  const top = highest(item => (attemptNumber(item) ?? 1) === attempt && !skipped.includes(roundNumber(item)));
  const before = highest(item => (attemptNumber(item) ?? 1) < attempt);
  const from = top > before ? before : 0;
  return { spent: top - from - new Set(skipped.filter(round => round > from && round < top)).size, next: Math.max(...skipped, highest(() => true)) + 1 };
}

/** What the record says now and said before, in words that are true whether or not the person ever gave the answer on record. */
export const nowInstead = changed => changed.map(each => `The answer to "${each.question}" is now "${each.answer}" instead of "${each.was}"`).join('. ');

/** What a person may do about `steps` (`[{node, step}]`): a change is promised only for those the checkpoint `next` (`nextSendBack`, or null) can send back. */
function promise(steps, next, where) {
  const back = steps.filter(each => next?.steps.has(each.node)).map(each => each.step);
  const rest = steps.filter(each => !next?.steps.has(each.node)).map(each => each.step);
  const stays = rest.length === 1 ? 'stays as it is' : 'stay as they are';
  if (!back.length) return `${rest.length === 1 ? 'It' : 'They'} ${stays}.`;
  if (!rest.length) return `You can ask for a change to ${back.length === 1 ? 'it' : back.length === 2 ? 'both' : 'any of them'} ${where}.`;
  return `You can ask for a change to ${andList(back)} ${where}. ${andList(rest)} ${stays}.`;
}

/** Where a person meets the checkpoint `next`, for a sentence. */
export const atNext = next => `at the next checkpoint, "${next?.title}"`;

/** The keep-or-stop question as a question set. Nothing in it is recommended: no step knows which the person wants. */
export function keepSet(open, next) {
  const built = open.taken.built_on;
  return { questions: [{ id: open.choices[0].choice, header: 'Later steps', question: open.choices[0].question, allow_other: false, options: [
    { id: 'keep', label: `Keep ${built.length === 1 ? 'it' : 'them'} and go on`, description: `Later steps follow ${open.changed.length === 1 ? `"${open.changed[0].answer}"` : 'the new answers'}. ${promise(built, next, atNext(next))}` },
    { id: 'stop', label: 'Stop the run here', description: 'Everything written so far stays; no further step runs.' },
  ] }] };
}

/** What the answer `item` to keep or stop picked, `keep` or `stop`, or null: an option as offered or its one word, never a word read out of a sentence, since a stop cannot be undone. */
export function keepPick(open, item) {
  const said = [answerText(item), ...list(item.chosen)].map(choiceKey);
  return keepSet(open, null).questions[0].options.find(({ id, label }) => said.every(each => [id, choiceKey(label)].includes(each)))?.id ?? null;
}

/** What the answers `open.changed` changed leave to correct in the asking step's documents, one line each. */
export function correctLines(doc, open) {
  const documents = list(doc.node_summaries?.[open.node]?.artifacts).map(each => each.path).join(', ') || `what ${open.node} wrote`;
  return open.changed.map(each => `correct: ${documents} — the answer to "${each.question}" is now "${each.answer}" instead of "${each.was}": say the new one there first`);
}

/** The answer a question asked again had, as the question carries it; null for the keep-or-stop question. */
export function earlierOf(open, id) {
  const item = open.taken.choices.find(each => each.choice === id)?.items.at(-1);
  return item === undefined ? null : { answer: answerText(item), ...Object.fromEntries(['answered_by', 'at'].filter(key => item[key] !== undefined).map(key => [key, item[key]])) };
}

/** The sentence a question asked again is shown with. It credits the answer to the person the record names, and to nobody where it names none. */
export const earlierLine = ({ answer, answered_by: by }) => `The run had "${answer}" ${isPlaceholderName(by) ? 'on record' : `recorded as ${personShown(by)}'s answer`}; that is taken back.`;

/** The work kept although an answer before it changed, `{at, changed, steps}` each, without the steps done again since. */
export function keptWork(doc) {
  const entries = reopenedOf(doc);
  return entries.flatMap((kept, index) => {
    if (kept.is !== 'kept') return [];
    const taken = entries.slice(0, index).findLast(each => each.is === 'taken_back');
    const steps = taken.built_on.filter(each => compareStamps(nodesOf(doc)[each.node]?.started, kept.at) <= 0);
    return steps.length ? [{ at: kept.at, changed: changedIn(taken, entries[index - 1]), steps }] : [];
  });
}

/** What the checkpoint `gate` says of kept work, one line each, until a person has answered a checkpoint since. */
export function keptNotes(doc, gate, next) {
  const given = Object.values(doc.node_summaries ?? {}).flatMap(each => list(each?.decisions)).filter(each => typeof each?.option === 'string' && decisionOf(each)?.by === 'operator');
  return keptWork(doc).filter(kept => !given.some(each => compareStamps(each.at, kept.at) > 0)).map(({ changed, steps }) =>
    `${nowInstead(changed)}. ${andList(steps.map(each => each.step))} ${steps.length === 1 ? 'was' : 'were'} made before that and kept. ${promise(steps, next?.node === gate ? next : null, 'here')}`);
}

/** The request a driven run asks the open questions of `open` with, `{questions, answer}`, or null: one of an earlier round, or for other questions, is not it. */
export function openRequest(doc, open, runDir) {
  const request = isTerminalDriver(doc) ? null : readYaml(path.join(runDir, 'gates', `${open.node}${REQUEST_SUFFIX}`));
  const questions = requestQuestions(request);
  const asked = (questions ?? []).map(each => each.id).sort().join() === open.choices.map(each => each.choice).sort().join();
  return questions !== null && asked && Number(request.round) === roundsOf(doc, open.node, 1).next ? { questions, answer: request.answer ?? null } : null;
}

/** Whether a person's answer to `open` stands in its request and no write has recorded it: asking again would lose it. One that cannot be recorded is none. */
function isGiven(doc, open, state) {
  const request = openRequest(doc, open, path.dirname(path.resolve(state)));
  return request !== null && !asksForChange(request.answer) && foldAnswer(request.questions, request.answer).ok;
}

/** What the run waits on and the one call that goes on, for a refusal, a write's last line and a resume; null when nothing is open. */
export function heldLine(doc, state) {
  const open = openChoice(doc);
  if (open === null) return null;
  if (open.stage === 'stop') return 'the person stopped the run here: only its closing patch may follow, with task.status stopped and every step that never ran stopped';
  if (isGiven(doc, open, state)) {
    return `the answer to ${andList(open.choices.map(each => `"${each.question}"`))} is given and not recorded yet: ask nothing, and record it with write-state --state=${shellPath(state)} and `
      + `{"node_summaries": {"${open.node}": {"answer": <the answer block of gates/${open.node}${REQUEST_SUFFIX}, whole>}}}; nothing else runs before that`;
  }
  const [verb, form] = isTerminalDriver(doc) ? ['gate-brief', ' --ask'] : ['gate-request', ''];
  const set = open.stage === 'keep' ? '' : ' --patch-file=<each question under its id, in its recorded words, with its options>';
  return `a choice is open again: ask ${andList(open.choices.map(each => `"${each.question}" (${each.choice})`))} with ${verb} --state=${shellPath(state)} --node=${open.node}${form}${set}; nothing else runs until a person answers`;
}

function readYaml(file, holds = /^/) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    return holds.test(text) ? parse(text) : null;
  } catch {
    return null;
  }
}

/** The run at `state` when it holds a record of reopened choices, else null: any other run, or one that cannot be read, is left to the verb. */
export const reopenedAt = state => readYaml(state, /^reopened:/m);

/** The refusal of a verb that would move a run waiting on an open question, or null; the calls that ask that question pass until its answer is given. */
export function verbHeld(verb, flags) {
  const state = flags.state ?? path.join(path.dirname(path.dirname(path.resolve(flags.plan ?? ''))), 'orchestrator-state.yml');
  const doc = reopenedAt(state);
  const open = doc === null ? null : openChoice(doc);
  if (open === null || (['gate-brief', 'gate-request'].includes(verb) && open.stage !== 'stop' && flags.node === open.node && !isGiven(doc, open, state))) return null;
  return `state-choice-open: ${heldLine(doc, state)}. Nothing was written`;
}
