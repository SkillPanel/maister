/**
 * What a person read at a checkpoint a driver asked.
 *
 * At the terminal the write that records an answer compares the run with the
 * question just shown. A driver records the answer itself, later, when another
 * write may have changed the run. So it keeps the question's text in its request
 * as `context.asked_text` when it asks, and hands both back with the answer.
 */

import { oneLine } from './items.mjs';
import { byPerson } from './open-points.mjs';
import { withSeen } from './point-record.mjs';
import { wholeAt } from './gate-brief.mjs';
import { HELD_APPROVAL } from './question-triage.mjs';
import { listedWords } from './risk-weight.mjs';
import { attemptOf, withPoints } from './state.mjs';
import { parse } from './state-read.mjs';

/**
 * The question of the checkpoint `node` with every open point whole, each on a
 * line of its own, none left out and none only counted; null where it cannot be
 * drawn. Call it before the run is suspended on the checkpoint. A caller may
 * write `~` for the home folder in it and nothing else: a point whose words it
 * changes in another way counts as not read.
 */
export function askedText(given) {
  const whole = wholeAt({ state: given?.state, gate: given?.node });
  if (whole === null) return null;
  const lines = whole.risks.map(risk => `- ${oneLine(listedWords(risk))}`);
  return [whole.ask, ...(lines.length === 0 ? [] : ['', 'Open risks:', ...lines])].join('\n');
}

/**
 * The state's `text`, in which the checkpoint `node` is completed already, with
 * the points the person who gave `answer` read there marked as seen:
 * `{text, read}`, `read` their names. `request` is the request as it was sent.
 * Nothing but `points` changes, and the same call again changes nothing. It
 * never throws: in any doubt the text comes back as it was and `read` is empty,
 * so no answer is lost over it and the points are only listed once more.
 */
export function withPointsRead(given) {
  const text = given?.text;
  try {
    const { node, request, answer } = given;
    const doc = parse(text);
    const { asked_text: asked, checkpoint } = request.context;
    const entry = doc.workflow.nodes[node];
    const option = request.options.find(each => each.id === answer.option);
    if (node !== HELD_APPROVAL && request.node === node && entry.kind === 'gate' && entry.status === 'completed' && Number(request.attempt ?? 1) === attemptOf(entry)
      && byPerson(answer) && option !== undefined && option.effect !== 'revise') {
      const { points, read } = withSeen(doc, { gate: node, text: asked, asked: checkpoint.risks.open });
      const next = read.length > 0 ? withPoints(text, points) : null;
      if (next !== null) return { text: next, read };
    }
  } catch { /* what cannot be read is not read by a person either */ }
  return { text, read: [] };
}
