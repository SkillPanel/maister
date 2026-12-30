/**
 * What the close of a run says of its risks: the open points of a second
 * check. `run-complete` prints them as ready lines, so the session's closing
 * message copies words and composes none.
 *
 * It reads the record alone and knows neither the writer nor a file.
 */
import { markedChoice, riskOf } from './items.mjs';
import { weightOpening } from './risk-weight.mjs';
import { clip, linkOf, recordOf, withFirstPoints } from './second-check-shown.mjs';
import { isPlainObject } from './state-read.mjs';

/** The most open points the close lists one by one. */
const POINTS_SHOWN = 5;
/** The room of what a check ran or read for a point, and what it showed. */
const SHOWS_CHARS = 240;

const summariesOf = doc => (isPlainObject(doc?.node_summaries) ? doc.node_summaries : {});
const risksIn = (doc, id) => (Array.isArray(summariesOf(doc)[id]?.risks) ? summariesOf(doc)[id].risks : []);

/** The open points a second check ends with, as its checkpoint lists them; none for any other run. */
function openAtClose(doc) {
  if (linkOf(doc) === null || recordOf(doc) === null) return [];
  const id = Object.keys(summariesOf(doc)).find(each => isPlainObject(summariesOf(doc)[each]?.second_check));
  const risks = risksIn(doc, id);
  return withFirstPoints({ id, entries: [{ id, risks }], risks }, doc).entries[0].risks
    .filter(item => riskOf(item)?.tag === 'open' && markedChoice(item) === null)
    .map(item => ({ ...riskOf(item), ...(item.drawn?.shows ? { shows: clip(item.drawn.shows, SHOWS_CHARS) } : {}) }));
}

/** The lines for the wrap-up of a second check: each point still open in the words of its checkpoint, what to settle first ahead; `report` is the check's report, which holds every one. */
export function openLines(doc, report = null) {
  const say = words => `say under Needs you, in these words: ${words}`;
  const open = openAtClose(doc);
  const rest = open.slice(POINTS_SHOWN);
  const first = rest.filter(point => point.holds === 'now').length;
  return [
    ...open.slice(0, POINTS_SHOWN).map(point => say(`${weightOpening(point)}${point.risk}${point.change ? ` → ${point.change}` : ''}${point.shows ? ` — ${point.shows}` : ''}`)),
    ...(rest.length ? [say(`${rest.length} more open ${rest.length === 1 ? 'point' : 'points'}${first > 0 ? `, ${first} of them to settle first` : ''}${report === null ? '' : `, in ${report}`}`)] : []),
  ];
}
