/**
 * What the close of a run says of its risks: the open points of a second
 * check, those of any other run that say what harm they could do or why they
 * are left, and the risks a person accepted. `run-complete` prints both as ready
 * lines, so the session's closing message copies words and composes none.
 *
 * An accepted risk is a `tradeoff` whose `accepted` names the question it was
 * accepted under; the state writer alone puts it there (`takeAccepted`). The
 * dashboard and the document pages read it here too: an earlier open point
 * under the same name is that risk, and is not shown as open beside it. The
 * link is the name alone, never similar words.
 *
 * It reads the record alone and knows neither the writer nor a file.
 */
import { itemKey, markedChoice, riskOf } from './items.mjs';
import { inOrder, leftWords, weightOpening } from './risk-weight.mjs';
import { clip, linkOf, recordOf, withFirstPoints } from './second-check-shown.mjs';
import { markedAtClose } from './settled-points.mjs';
import { isPlainObject } from './state-read.mjs';

/** The most open points the close lists one by one. */
const POINTS_SHOWN = 5;
/** The room of what a check ran or read for a point, and what it showed. */
const SHOWS_CHARS = 240;

const summariesOf = doc => (isPlainObject(doc?.node_summaries) ? doc.node_summaries : {});
const risksIn = (doc, id) => (Array.isArray(summariesOf(doc)[id]?.risks) ? summariesOf(doc)[id].risks : []);

/** The open points a second check ends with, as its checkpoint lists them; for any other run, those that carry a mark. */
function openAtClose(doc) {
  if (linkOf(doc) === null || recordOf(doc) === null) return inOrder(markedAtClose(doc));
  const id = Object.keys(summariesOf(doc)).find(each => isPlainObject(summariesOf(doc)[each]?.second_check));
  const risks = risksIn(doc, id);
  return withFirstPoints({ id, entries: [{ id, risks }], risks }, doc).entries[0].risks
    .filter(item => riskOf(item)?.tag === 'open' && markedChoice(item) === null)
    .map(item => ({ ...riskOf(item), ...(item.drawn?.shows ? { shows: clip(item.drawn.shows, SHOWS_CHARS) } : {}) }));
}

/** The lines for the wrap-up: each of those points in the words of its checkpoint, why it is left behind it, what to settle first ahead; `report` is the check's report, which holds every one. */
export function openLines(doc, report = null) {
  const say = words => `say under Needs you, in these words: ${words}`;
  const open = openAtClose(doc);
  const rest = open.slice(POINTS_SHOWN);
  const first = rest.filter(point => point.holds === 'now').length;
  return [
    ...open.slice(0, POINTS_SHOWN).map(point => say(`${weightOpening(point)}${point.risk}${point.change ? ` → ${point.change}` : ''}${point.shows ? ` — ${point.shows}` : ''}${leftWords(point) ? ` (${leftWords(point)})` : ''}`)),
    ...(rest.length ? [say(`${rest.length} more open ${rest.length === 1 ? 'point' : 'points'}${first > 0 ? `, ${first} of them to settle first` : ''}${report === null || linkOf(doc) === null ? '' : `, in ${report}`}`)] : []),
  ];
}

/** Every named risk of the run with the step that recorded it, the step read last at the end. */
function readings(doc) {
  const nodes = isPlainObject(doc?.workflow?.nodes) ? doc.workflow.nodes : {};
  const order = Object.keys(nodes);
  const ended = id => String(nodes[id]?.completed ?? '');
  // By when the steps finished: a step sent back can finish after one behind it.
  const newer = (one, other) => {
    const [a, b] = [ended(one), ended(other)];
    if (a !== '' && b !== '' && a !== b) return a < b ? -1 : 1;
    return order.indexOf(one) - order.indexOf(other);
  };
  return Object.keys(summariesOf(doc)).sort(newer)
    .flatMap(node => risksIn(doc, node).map(item => ({ node, risk: riskOf(item) })).filter(({ risk }) => risk !== null && !risk.ways));
}

/**
 * The risks of the run that stand as accepted, `[{node, risk}]`, each once. A
 * later step that says anything else of the same point has the last word.
 */
export function acceptedRisks(doc) {
  const all = readings(doc);
  const standing = all.filter(({ node, risk }, index) => risk.accepted !== undefined
    && !(risk.point !== undefined && all.slice(index + 1).some(each => each.node !== node && each.risk.point === risk.point)));
  return standing.filter(({ risk }, index) => !standing.slice(0, index).some(each => itemKey(each.risk.risk) === itemKey(risk.risk)));
}

/** The lines for the wrap-up that say which risks a person accepted. */
export const acceptedLines = doc => acceptedRisks(doc).map(({ risk }) => `say under Done, in these words: accepted and left as it is: ${risk.risk}`);

/**
 * A step's `risks` as a reader of the whole run sees them: an open point, or
 * one left for a later step, that a later step recorded as accepted is left
 * out, and one opened again since reads as a plain trade-off. The list itself
 * when the run holds no accepted risk.
 */
export function withAcceptance(doc) {
  if (!Object.keys(summariesOf(doc)).some(id => risksIn(doc, id).some(item => riskOf(item)?.accepted !== undefined))) return (_node, risks) => risks;
  const standing = acceptedRisks(doc);
  const names = new Map(standing.filter(({ risk }) => risk.point !== undefined).map(({ node, risk }) => [risk.point, node]));
  const stands = (node, read) => standing.some(each => each.node === node && each.risk.accepted === read.accepted && each.risk.risk === read.risk);
  return (node, risks) => risks.filter(item => {
    const read = riskOf(item);
    return read === null || read.ways || !['open', 'later'].includes(read.tag) || !names.has(read.point) || names.get(read.point) === node;
  }).map(item => {
    const read = riskOf(item);
    if (read?.accepted === undefined || stands(node, read)) return item;
    const { accepted: _over, ...rest } = item;
    return rest;
  });
}
