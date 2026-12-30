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
import { markedChoice, riskOf } from './items.mjs';
import { inOrder, leftWords, weightOpening } from './risk-weight.mjs';
import { clip, linkOf, recordOf, withFirstPoints } from './second-check-shown.mjs';
import { isToSettle, pointOf, pointsOfRun, raisedAfter, sameMatter, stepOrder } from './point-readings.mjs';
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

/**
 * The risks of the run that stand as accepted, `[{node, risk}]`, each once: the
 * points whose newest reading (`pointsOfRun`) is an acceptance.
 */
export function acceptedRisks(doc) {
  const nodes = isPlainObject(doc?.workflow?.nodes) ? doc.workflow.nodes : {};
  const order = stepOrder(nodes);
  return pointsOfRun(doc).filter(({ read }) => read.accepted !== undefined).map(({ at, read }) => ({ node: at, risk: read })).sort((a, b) => order(a.node, b.node));
}

/** The lines for the wrap-up that say which risks a person accepted. */
export const acceptedLines = doc => acceptedRisks(doc).map(({ risk }) => `say under Done, in these words: accepted and left as it is: ${risk.risk}`);

/**
 * A step's `risks` as a reader of the whole run sees them, by the newest
 * reading of each point (`pointsOfRun`). An open point, or one left for a later
 * step, that was accepted since is left out, and so is what a step settled
 * before the point was raised again or before it was sent back. Any other acceptance that no longer stands reads
 * as a plain trade-off. The list itself when the run holds neither.
 */
export function shownRisks(doc) {
  const items = Object.keys(summariesOf(doc)).flatMap(id => risksIn(doc, id));
  if (!items.some(item => riskOf(item)?.accepted !== undefined || raisedAfter(item).length > 0)) return (_node, risks) => risks;
  const points = pointsOfRun(doc);
  return (node, risks) => risks.flatMap(item => {
    const read = pointOf(item);
    const point = read === null ? undefined : points.find(each => each.readings.some(one => sameMatter(one.read, read)));
    if (point === undefined) return [item];
    if (point.read.accepted !== undefined) return isToSettle(read) && point.at !== node ? [] : [item];
    const over = isToSettle(point.read) && point.readings.some(each => (isToSettle(each.read) && raisedAfter(each.item).includes(node)) || (each.at === node && each.waiting));
    if (over && !isToSettle(read)) return [];
    if (read.accepted === undefined) return [item];
    const { accepted: _over, ...rest } = item;
    return [rest];
  });
}
