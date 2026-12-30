/**
 * What the newest word on a point is, for every reader of a run.
 *
 * Several steps may speak of one point, a checkpoint's summary among them. The
 * checkpoint, More details, the dashboard, the close, a sub-run's parent, a
 * second check and the writer's own guard all ask here what was said last, so
 * they cannot disagree.
 *
 * One rule: a settlement, an acceptance or an answer counts for a point only
 * when it was given after the point was last raised, and for that point alone.
 *
 * - One point is known by its name (`point`), or by the risk's own words where
 *   a name is missing or changed with its `change`. Words one step's list holds
 *   under two names tell nothing (`splitWords`).
 * - A later reading is that of a step that finished later, or, where that is
 *   not known, of one behind it in the frozen order. Where a step spoke out of
 *   that order, its item names in `said_after` the steps whose word it came
 *   after: a step can be rewritten, or finish again without a word, long after.
 * - `raised_at` is when the point was last raised, which the answers that
 *   accept or settle it are held to (`isOlder`). The writer alone keeps both.
 * - A step sent back and not run again holds an earlier attempt's word. It
 *   speaks only of a point no other step speaks of. In a completed run none waits.
 */
import { compareStamps, itemKey, markedChoice, riskOf } from './items.mjs';
import { frozenIds } from './question-triage.mjs';
import { namesFinding } from './risk-weight.mjs';
import { isPlainObject } from './state-read.mjs';

const listOf = value => (Array.isArray(value) ? value : []);
const NONE = new Set();

/** The words, as they compare, that one of `lists` of risks holds under two names: there they tell no point from another. */
export function splitWords(lists) {
  const split = new Set();
  for (const list of lists) {
    const names = new Map();
    for (const read of listOf(list).map(pointOf)) {
      if (read?.point === undefined) continue;
      const words = itemKey(read.risk);
      if (names.has(words) && names.get(words) !== read.point) split.add(words);
      names.set(words, read.point);
    }
  }
  return split;
}

/** Whether two risks are one matter: by the name, else by words that are not `split`. Two issues of the check are two, though their titles read alike. */
export function sameMatter(one, other, split = NONE) {
  if (one.point !== undefined && one.point === other.point) return true;
  const words = itemKey(one.risk);
  if (words === '' || words !== itemKey(other.risk) || (namesFinding(one.point) && namesFinding(other.point))) return false;
  return !split.has(words) || (one.point === undefined && other.point === undefined);
}

/** Whether two risks of one list are one point: there two names are always two. */
export const sameInList = (one, other) => (one.point !== undefined && other.point !== undefined ? one.point === other.point : sameMatter(one, other));

/** Whether a risk read as `read` is still to be settled. */
export const isToSettle = read => ['open', 'later', 'stop'].includes(read.tag);

/** What a reading makes of its point: still to settle, accepted by a person, or settled. */
const kindOf = read => (isToSettle(read) ? 'open' : read.accepted === undefined ? 'settled' : 'accepted');

/** Whether `item` is a point: a risk that is no product choice, well formed or not. */
export function pointOf(item) {
  const read = riskOf(item);
  return read === null || read.ways || markedChoice(item) !== null ? null : read;
}

/** The steps whose word on the point `item` was said after. */
export const saidAfter = item => (isPlainObject(item) ? listOf(item.said_after).filter(id => typeof id === 'string') : []);

/** When the point `items` speak of was last raised; undefined where none says. */
export const lastRaised = items => items.map(item => (isPlainObject(item) ? item.raised_at : undefined)).filter(at => typeof at === 'string')
  .reduce((last, at) => (last === undefined || compareStamps(at, last) > 0 ? at : last), undefined);

/** Whether an answer given at `at` is older than the point raised at `raised`; so is one whose time nobody knows. */
export const isOlder = (at, raised) => raised !== undefined && compareStamps(at, raised) < 0;

/** Whether the step of `entry` is still to run, again or at all: what its summary holds is an earlier attempt's. One stopped before it began is too. */
export const isWaiting = entry => (entry?.status ?? 'pending') === 'pending' || (entry.status === 'stopped' && (entry.started ?? null) === null);

/** Compares two steps of `nodes` by when each last spoke: below 0 when `one` did first. */
export function stepOrder(nodes) {
  const order = Object.keys(nodes);
  const ended = id => String(nodes[id]?.completed ?? '');
  return (one, other) => {
    const [a, b] = [ended(one), ended(other)];
    if (a !== '' && b !== '' && a !== b) return a < b ? -1 : 1;
    return order.indexOf(one) - order.indexOf(other);
  };
}

/** The last of `readings`, in the frozen order, by when each was said; where two were said after each other's step, the open one. */
function newestOf(readings, order) {
  let last = readings[0];
  for (const each of readings) if (each.at === last.at || order(each.at, last.at) > 0) last = each;
  const seen = new Set();
  while (!seen.has(last.at)) {
    seen.add(last.at);
    const after = readings.filter(each => !seen.has(each.at) && saidAfter(each.item).includes(last.at));
    last = after.findLast(each => isToSettle(each.read)) ?? after.at(-1) ?? last;
  }
  return last;
}

/**
 * Every point of the run once: `{at, item, read, readings}`, the newest reading
 * with the step that gave it, and all of them in the frozen order. `summaries`
 * are the ones to read, `speaking` a step whose word counts though it waits to
 * run: the one being written. `split` are more words that tell no point.
 */
export function pointsOfRun(doc, { summaries = doc?.node_summaries, speaking = null, split = NONE } = {}) {
  const nodes = isPlainObject(doc?.workflow?.nodes) ? doc.workflow.nodes : {};
  const order = stepOrder(nodes);
  const done = doc?.task?.status === 'completed';
  const ids = frozenIds(nodes);
  const risksOf = id => listOf(isPlainObject(summaries) ? summaries[id]?.risks : []);
  const apart = new Set([...split, ...splitWords(ids.map(risksOf))]);
  const points = [];
  for (const at of ids) {
    for (const item of risksOf(at)) {
      const read = pointOf(item);
      if (read === null) continue;
      const reading = { at, item, read, waiting: !done && at !== speaking && isWaiting(nodes[at]) };
      // One reading can show that two points so far are one, by its name first; never two issues of the check.
      const issues = each => new Set(each.readings.map(one => one.read.point).filter(namesFinding));
      const near = points.filter(each => each.readings.some(one => sameMatter(one.read, read, apart)))
        .sort((one, other) => Number(other.readings.some(each => each.read.point === read.point)) - Number(one.readings.some(each => each.read.point === read.point)));
      const [first, ...others] = near.filter((each, index) => index === 0 || new Set([...issues(near[0]), ...issues(each)]).size < 2);
      if (first === undefined) points.push({ readings: [reading] });
      else {
        first.readings.push(...others.flatMap(each => each.readings), reading);
        for (const each of others) points.splice(points.indexOf(each), 1);
      }
    }
  }
  return points.map(({ readings }) => {
    // Sorted only where two points became one; the sort keeps the order within a step.
    const said = readings.sort((a, b) => ids.indexOf(a.at) - ids.indexOf(b.at));
    const standing = said.filter(each => !each.waiting);
    const { at, item, read } = newestOf(standing.length ? standing : said, order);
    return { at, item, read, readings: said };
  });
}

/**
 * The summaries this write changes so that `said_after` and `raised_at` hold
 * for what the step `id` sent: `{risks, notes}`, `risks` by step. `before`
 * holds the summaries before the write, `ended` says that the step had finished
 * before it, `isMarked` which points hold a harm or a choice, and `now` is the
 * time of the write.
 *
 * What a step sends is said now, after every other word on the point. One case
 * says nothing: a finished step that repeats an open point word for word, when
 * nobody marked it. A session that sends a whole list once more to mend one
 * line opens nothing else.
 */
export function withOrder(doc, id, { before, ended, isMarked, now }) {
  const nodes = isPlainObject(doc.workflow?.nodes) ? doc.workflow.nodes : {};
  const order = stepOrder(nodes);
  const held = listOf(before?.[id]?.risks);
  const split = splitWords([held]);
  const lists = {};
  const notes = [];
  const put = (at, item, next) => {
    lists[at] ??= [...doc.node_summaries[at].risks];
    lists[at][doc.node_summaries[at].risks.indexOf(item)] = next;
  };
  for (const { readings } of pointsOfRun(doc, { speaking: id, split })) {
    const own = readings.filter(each => each.at === id);
    if (own.length === 0) continue;
    const { item: last, read } = own.at(-1);
    const was = held.filter(item => { const each = pointOf(item); return each !== null && own.some(one => sameMatter(one.read, each, split)); });
    const others = readings.filter(each => each.at !== id && kindOf(each.read) !== kindOf(read));
    const settled = others.some(each => !isToSettle(each.read));
    const same = was.find(item => { const each = pointOf(item); return isToSettle(each) === isToSettle(read) && saysTheSame(each, read); });
    const had = same === undefined ? [] : saidAfter(same);
    const over = [...new Set(others.filter(each => order(each.at, id) > 0 || isWaiting(nodes[each.at]) || saidAfter(each.item).length > 0).map(each => each.at))];
    const says = !(ended && isToSettle(read) && same !== undefined && !readings.some(each => isMarked(each.item)) && !was.some(isMarked));
    const after = says ? over : over.filter(at => had.includes(at));
    const fresh = after.filter(at => !had.includes(at));
    const them = fresh.length === 1 ? 'that step' : 'those steps';
    if (isToSettle(read) && fresh.length) {
      notes.push(`"${read.risk}" is open again on ${id}, after ${fresh.join(' and ')} settled it, so what ${them} recorded no longer stands. `
        + `Where it was settled before and nothing changed since, send it on ${id} with that tag; else settle it again with what shows it now`);
    }
    if (!isToSettle(read) && same !== undefined && others.some(each => isToSettle(each.read) && saidAfter(each.item).includes(id))) {
      notes.push(`"${read.risk}" is settled again on ${id} in the same words as before it was raised again. Where they do not show it for the point as it is now, send it as open`);
    }
    const prior = lastRaised([...was, ...readings.map(each => each.item)]);
    let raised = prior;
    if (isToSettle(read)) {
      const known = same !== undefined || readings.some(each => each.at !== id && isToSettle(each.read) && saysTheSame(each.read, read));
      if (raised === undefined || fresh.length > 0 || !known || (same === undefined && settled)) {
        // An answer of this very second was given before: the point is raised after it.
        raised = [...was.map(pointOf), ...readings.map(each => each.read)].some(each => each.accepted !== undefined || each.answered !== undefined) ? secondAfter(now) : now;
      }
    }
    const keeps = raised !== undefined && (prior !== undefined || after.length > 0 || readings.some(each => isMarked(each.item)));
    for (const { item } of own) {
      const { said_after: _after, raised_at: _at, ...rest } = isPlainObject(item) ? item : {};
      const bare = isPlainObject(item) ? rest : { risk: read.risk, tag: read.tag, ...(read.change === null ? {} : { change: read.change }) };
      const next = { ...bare, ...(item === last && after.length ? { said_after: after } : {}), ...(keeps ? { raised_at: raised } : {}) };
      if (isPlainObject(item) ? JSON.stringify(next) !== JSON.stringify(item) : Object.hasOwn(next, 'said_after') || keeps) put(id, item, next);
    }
    if (!says) continue;
    for (const { at, item } of readings.filter(each => each.at !== id && saidAfter(each.item).includes(id))) {
      const { said_after: _after, ...rest } = item;
      const left = saidAfter(item).filter(each => each !== id);
      put(at, item, left.length ? { ...rest, said_after: left } : rest);
    }
  }
  return { risks: lists, notes };
}

const secondAfter = at => new Date(Date.parse(at) + 1000).toISOString().replace('.000Z', 'Z');

/** Whether two readings of one point say the same thing. */
const saysTheSame = (one, other) => ['tag', 'change', 'proof', 'accepted'].every(key => (one[key] ?? null) === (other[key] ?? null))
  && itemKey(one.risk) === itemKey(other.risk) && JSON.stringify(one.answered ?? null) === JSON.stringify(other.answered ?? null);
