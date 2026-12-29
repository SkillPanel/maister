/**
 * An answer a person gives inside a sub-run settles the same open choice in the
 * run that started it.
 *
 * The sub-run's steps that can ask are told the choices still open above them
 * (`openInParent`), each with the name to ask it under. When the parent adopts
 * the completed sub-run, the state writer records each of those a person
 * answered there under exactly that name (`handedAnswers`): an ordinary answer
 * on the step that ran the sub-run, with `answered_in` beside it, so every
 * reader of an answer given inside a step reads it. An answer to the same words
 * under another name settles nothing and is only counted.
 *
 * Nothing here writes. A run that cannot be read has no choices and no answers.
 */
import path from 'node:path';
import { isPlainObject } from './state-read.mjs';
import { projectRootOf } from '../../../../lib/run-dirs.mjs';
import { runChoices, settlements } from './open-choices.mjs';
import { parentRun } from './left-points.mjs';

/** How many runs up a choice is looked for: links that name each other in a circle must end. */
const LEVELS = 8;

/** What an answer keeps of who gave it, for whom, by which route and when. */
const GIVEN = ['answered_by', 'on_behalf_of', 'actor', 'via', 'at'];

/** Whether a person answered `choice` in the run `settle` (`settlements`) reads, asked under exactly its name. */
const answeredUnder = (settle, choice) => {
  const found = settle(choice.choice, [], choice.ways);
  return found?.state === 'answered' ? found : null;
};

/** The choices nobody answered in the run `doc`, its own and those open in the runs above it, each once. */
function stillOpen(doc, runDir, levels) {
  const own = runChoices(doc);
  const names = new Set(own.map(each => each.choice));
  const settle = settlements(doc);
  return [
    ...own.filter(each => each.state !== 'answered'),
    ...openAbove(doc, runDir, levels - 1).filter(each => !names.has(each.choice) && answeredUnder(settle, each) === null),
  ];
}

function openAbove(doc, runDir, levels) {
  const parent = levels > 0 ? parentRun(doc, runDir) : null;
  return parent === null ? [] : stillOpen(parent.doc, parent.dir, levels);
}

/**
 * The choices open in the run that started this one, as `runChoices` gives
 * them, which nobody has answered here under their name (`answered` keeps those
 * too); none for any other run.
 */
export function openInParent(doc, runDir, { answered = false } = {}) {
  try {
    const settle = settlements(doc);
    return openAbove(doc, runDir, LEVELS).filter(each => answered || answeredUnder(settle, each) === null);
  } catch {
    return [];
  }
}

/** Whether the run `childDoc` says the step `node` of the run in `runDir` started it. */
export function startedBy(childDoc, runDir, node) {
  const link = childDoc?.orchestrator?.parent;
  const spelled = value => value.replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/\/+$/, '');
  const own = path.relative(projectRootOf(runDir), runDir).split(path.sep).join('/');
  return isPlainObject(link) && spelled(String(link.run ?? '')) === spelled(own) && link.node === node;
}

/**
 * What the completed sub-run `child` (`{state, run}`, `run` its id) answers of
 * the choices open in the run `doc` and above it: `answers`, the decisions to
 * record on the step that ran it, and `unmatched`, `{choice, question,
 * question_id?}` for each it asked in the same words under another name. The
 * question is recorded in this run's words, so the record speaks to no other
 * choice. An answer the sub-run was itself handed keeps where it was given.
 */
export function handedAnswers(doc, runDir, child) {
  const settle = settlements(child.state);
  const answers = [];
  const unmatched = [];
  for (const open of stillOpen(doc, runDir, LEVELS)) {
    const named = answeredUnder(settle, open);
    const given = named ?? settle(open.choice, [open.question], open.ways, open.names);
    if (given?.state !== 'answered') continue;
    const { item } = given;
    // The one condition that decides whether an answer counts: asked under the choice's own name, never by its words alone.
    if (named === null) {
      const id = item.question_id ?? item.choice;
      unmatched.push({ choice: open.choice, question: open.question, ...(id === undefined ? {} : { question_id: id }) });
      continue;
    }
    answers.push({
      decision: given.answer, by: 'operator', question_id: open.choice, question: open.question, answer: given.answer,
      ...Object.fromEntries(GIVEN.filter(key => (item[key] ?? null) !== null).map(key => [key, item[key]])),
      answered_in: isPlainObject(item.answered_in) ? item.answered_in : { run: child.run, node: given.at },
    });
  }
  return { answers, unmatched };
}
