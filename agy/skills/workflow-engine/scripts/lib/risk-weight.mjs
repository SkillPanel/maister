/**
 * What an open point holds up, for every place that lists open points: the
 * writer that takes the four fields, the checkpoint, the dashboard and the
 * context of later steps.
 *
 * A point says it in `holds`: `now`, settle it before this answer; `next`,
 * before what comes after it. One that says nothing is unknown and is listed
 * after those two. The fields order and join the lines a person reads. While
 * one to settle first is open no way on is recommended (`settleFirst`), and a
 * recommended way on says how many it leaves for before the next step
 * (`leavesOpen`). Nothing else rests on them, and no point is left out for what
 * it says.
 */
import { LEFT_WORDS, RISK_HOLDS, RISK_WEIGHT_KEYS, RISK_WHYS, clipWords, itemKey, markedChoice, oneLine, riskOf } from './items.mjs';
import { isPlainObject } from './state-read.mjs';

/** A point's name when it names a finding of the run's check by its number. */
const FINDING_NAME = /^finding-([1-9]\d*)$/;

/** Whether `point` names a finding of the check rather than a point of the run. */
export const namesFinding = point => typeof point === 'string' && FINDING_NAME.test(point);

/** The findings the run's check recorded, by number. */
export function findingsIn(doc) {
  const issues = isPlainObject(doc?.verification_context) ? doc.verification_context.issues_found : null;
  return new Map((Array.isArray(issues) ? issues : []).filter(issue => isPlainObject(issue) && Number.isInteger(issue.id)).map(issue => [issue.id, issue]));
}

/** The finding of `findings` that `point` names, or null. */
export function findingOf(point, findings) {
  return namesFinding(point) ? findings.get(Number(FINDING_NAME.exec(point)[1])) ?? null : null;
}

/**
 * Why the open point `risk` may not say what its `holds` says, or null when it
 * may: one that names no finding of `findings` has nothing behind it but its
 * own words, so it says the reason.
 */
export function holdsFault(risk, findings) {
  if (risk.holds === undefined || risk.why !== undefined || findingOf(risk.point, findings) !== null) return null;
  return `it names no finding of the check, so it needs a why: ${RISK_WHYS.slice(0, -1).join(', ')} or ${RISK_WHYS.at(-1)}`;
}

/** `item` as an open point that may hold fields, read, or null: no choice, malformed or not, and no other tag. */
function openPoint(item) {
  const read = riskOf(item);
  return read === null || read.tag !== 'open' || read.ways || markedChoice(item) !== null ? null : read;
}

/** The fields the read point `risk` carries. */
export const weightOf = risk => Object.fromEntries(RISK_WEIGHT_KEYS.filter(key => risk[key] !== undefined).map(key => [key, risk[key]]));

/** Where a point stands by what it holds up: a stop (`stops`) before all, an unknown one last. */
const rankOf = point => (point.stops ? -1 : point.holds === undefined ? RISK_HOLDS.length : RISK_HOLDS.indexOf(point.holds));

/** Whether `harm` says that a point could harm somebody. */
export const isHarm = harm => harm !== undefined && harm !== 'none';

/** The order of two open points: by what they hold up and, where that is the same, the one that could harm somebody first. */
const inTurn = (one, other) => rankOf(one) - rankOf(other) || isHarm(other.harm) - isHarm(one.harm);

/**
 * The stretch `closing` with every copy of an open point in the same words
 * under the strongest fields any of them says, and its pooled `risks` in the
 * order they are read. Itself when no open point says anything.
 */
export function weighed(closing) {
  if (!closing) return closing;
  const points = [...closing.entries.flatMap(entry => entry.risks), ...closing.risks].map(openPoint).filter(read => read !== null);
  if (!points.some(read => [...RISK_WEIGHT_KEYS, 'harm', 'left'].some(key => read[key] !== undefined))) return closing;
  const byText = new Map();
  for (const read of points) {
    const [key, own] = [itemKey(read.risk), weightOf(read)];
    const held = byText.get(key) ?? {};
    // The strongest word stands: any harm over none, and a choice over any other reason.
    const harm = [held.harm, read.harm].find(each => each !== undefined && each !== 'none') ?? held.harm ?? read.harm;
    const left = [held.left, read.left].includes('choice') ? 'choice' : held.left ?? read.left;
    if (harm !== undefined) own.harm = held.harm = harm;
    if (left !== undefined) own.left = held.left = left;
    byText.set(key, rankOf(own) < rankOf(held) ? { ...held, ...own } : { ...own, ...held });
  }
  const under = item => {
    const read = openPoint(item);
    if (read === null) return item;
    const fields = byText.get(itemKey(read.risk));
    if (Object.keys(fields).length === 0) return item;
    return { ...(isPlainObject(item) ? item : { risk: read.risk, tag: read.tag, ...(read.change === null ? {} : { change: read.change }) }), ...fields };
  };
  const risks = closing.risks.map(under);
  const open = inOrder(risks.filter(item => openPoint(item) !== null));
  return {
    ...closing,
    entries: closing.entries.map(entry => ({ ...entry, risks: entry.risks.map(under) })),
    // An open point takes another open one's place; a stop, a trade-off or a choice keeps its own.
    risks: risks.map(item => (openPoint(item) === null ? item : open.shift())),
  };
}

/**
 * Open points as the groups one fix settles each, the strongest first in each
 * and the group with the strongest first: `now`, `next`, unknown, and among
 * equals what could harm somebody. Points alike in both keep the order they have.
 */
export function fixGroups(points) {
  const groups = new Map();
  points.forEach((point, index) => {
    const key = point.cause ?? index;
    groups.set(key, [...(groups.get(key) ?? []), point]);
  });
  return [...groups.values()].map(group => group.sort(inTurn)).sort(([a], [b]) => inTurn(a, b));
}

/**
 * The groups of `points` a person is shown: the ones they have not seen, each
 * with those they went past at an earlier checkpoint that the same fix settles
 * behind them, and the other ones they went past, `{groups, rest}`. What is new
 * opens its group, so that it is never only counted for what was read before.
 */
export function shownGroups(points) {
  const seen = points.filter(point => point.went_past);
  const groups = fixGroups(points.filter(point => !point.went_past)).map(group => [...group, ...seen.filter(point => point.cause !== undefined && point.cause === group[0].cause)]);
  return { groups, rest: seen.filter(point => !groups.some(group => group.includes(point))) };
}

/** Open points in the order they are read. */
export const inOrder = points => fixGroups(points).flat();

/** How the line of a point opens, by what it holds up; an unknown one opens with its own words. */
const OPENINGS = { now: 'Settle first: ', next: 'Settle before the next step: ' };

/** The opening of the line of `point`, or ''. */
export const weightOpening = point => OPENINGS[point.holds] ?? '';
/** The words of a point as a question lists it. */
export const listedWords = point => `${weightOpening(point)}${point.risk}`;

/** Why an open point is left, as a reader is told it, or ''. */
export const leftWords = point => LEFT_WORDS[point.left] ?? '';

/** The opening of a point listed below another that the same fix settles. */
export const SAME_FIX = 'Same fix: ';

/** What a point holds up as a driver's one line names it beside its tag, or ''. */
export const heldWords = point => ({ now: ' (settle first)', next: ' (before the next step)' }[point.holds] ?? '');

/** How many of `points` are to be settled first, how many before the next step, how many could harm somebody (`harm`), and how many there are (`all`). */
export const marksOf = points => ({ ...Object.fromEntries(RISK_HOLDS.map(holds => [holds, points.filter(point => point?.holds === holds).length])), harm: points.filter(point => isHarm(point?.harm)).length, all: points.length });

/** How many of `all` points `count` is, as a sentence opens with it. */
const among = (count, all) => (count < all ? count : ['which', 'both'][count - 1] ?? 'all');
const harmAmong = ({ harm = 0, all }) => (harm === 0 ? [] : [`${among(harm, all)} could harm somebody`]);

/** What a count of points not listed says of the marked ones among them (`marksOf`), or ''. */
export const markedAmong = ({ now, next, ...rest }) => [...(now > 0 ? [`${now} to settle first`] : []), ...(next > 0 ? [`${next} before the next step`] : []), ...harmAmong(rest)].map(words => `, ${words}`).join('');
export const firstAmong = marks => (markedAmong(marks) === '' ? '' : `${markedAmong(marks)},`);

/** What the points a line only counts hold up where that is more than `lead` does, what they could do, and whether the person is to choose one, as its count goes on; or ''. */
function countedAmong(points, lead) {
  const { harm, all } = marksOf(points);
  const more = Object.fromEntries(RISK_HOLDS.map(holds => [holds, points.filter(point => point.holds === holds && rankOf(point) < rankOf(lead)).length]));
  if (more.now > 0 || more.next > 0) return `${markedAmong({ ...more, harm, all })}${points.some(point => point.left === 'choice') ? `, ${among(points.filter(point => point.left === 'choice').length, all)} your choice` : ''}`;
  const choices = points.filter(point => point.left === 'choice').length;
  if (all === 1 && harm === 1 && choices === 1) return ', which could harm somebody and is your choice';
  return [...harmAmong({ harm, all }), ...(choices === 0 ? [] : [`${among(choices, all)} ${choices === 1 ? 'is' : 'are'} your choice`])].map(words => `, ${words}`).join('');
}

/**
 * The lines a question lists `points` in, one for each fix that settles one not
 * seen before (`shownGroups`): `{point, text,
 * points, all}`, the point it names, its words with what the points it only
 * counts could do, how many points it stands for and those points.
 */
export function pointLines(points) {
  return shownGroups(points).groups.map(group => {
    const more = group.length - 1;
    const joined = more === 0 ? '' : ` (${more} more ${more === 1 ? 'point has' : 'points have'} the same fix${countedAmong(group.slice(1), group[0])})`;
    return { point: group[0], text: `${listedWords(group[0])}${joined}`, points: group.length, all: group };
  });
}

/** The line `text` of a question as it tells which point it opens with, whatever it counts beside it. */
export const lineKey = text => itemKey(text.replace(/ \(\d+ more points? ha(?:s|ve) the same fix[^()]*\)$/, ''));

/** The room of a point's words in the reason nothing is recommended. */
const REASON_CHARS = 120;

/** The words of a point as the reason names it, whole where they fit, else up to the last part of them that does, and cut at a word only where no part fits. */
export function pointInReason(words) {
  const whole = oneLine(words).replace(/[.\s]+$/, '');
  if (whole.length <= REASON_CHARS) return whole;
  const ends = [...whole.slice(0, REASON_CHARS).matchAll(/[.;:,](?=\s)|\s[\u2013\u2014(]/g)].map(each => each.index).filter(at => at > REASON_CHARS / 3);
  return ends.length === 0 ? `"${clipWords(whole, REASON_CHARS)}"` : whole.slice(0, ends.at(-1)).trimEnd();
}

/** Why no way on is recommended beside `risks`, `{word, reason}`: one of them is open and to be settled first; or null. */
export function settleFirst(risks) {
  const point = risks.map(openPoint).find(read => read?.holds === 'now');
  return point ? { word: 'settle-first', reason: `a point to settle first is still open: ${pointInReason(point.risk)}` } : null;
}

/** What a recommended way on says of the open `points` marked for before the next step, or ''. */
export function leavesOpen(points) {
  const { next } = marksOf(points);
  return next > 0 ? `Leaves open ${next} ${next === 1 ? 'point' : 'points'} to settle before the next step.` : '';
}
