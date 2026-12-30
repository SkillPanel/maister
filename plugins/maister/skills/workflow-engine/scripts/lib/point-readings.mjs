/**
 * What the newest word on a point is, for every reader of a run.
 *
 * Several steps may speak of one point, a checkpoint's summary among them. The
 * checkpoint, More details, the dashboard, the close, a sub-run's parent, a
 * second check and the writer's own guard all ask here what was said last, so
 * they cannot disagree.
 *
 * - One point is known by its name (`point`), or by the risk's own words.
 * - A later reading is that of a step that finished later, or, where that is
 *   not known, of one behind it in the frozen order.
 * - A step sent back and not run again holds an earlier attempt's word. It
 *   speaks only of a point no other step speaks of. In a completed run none waits.
 * - A point raised as open after another step settled it names that step in
 *   `raised_after`, which the writer alone keeps (`withRaised`): the run records
 *   no time for each risk, and a step can be rewritten, or finish again without
 *   a word, long after. So an older settlement never hides it.
 */
import { itemKey, markedChoice, riskOf } from './items.mjs';
import { frozenIds } from './question-triage.mjs';
import { namesFinding } from './risk-weight.mjs';
import { isPlainObject } from './state-read.mjs';

const listOf = value => (Array.isArray(value) ? value : []);

/** Whether two risks name two issues of the check, which are two points though their titles read alike. */
const isApart = (one, other) => one.point !== other.point && namesFinding(one.point) && namesFinding(other.point);

/** Whether two risks are one matter: by the name, else by the words. */
export const sameMatter = (one, other) => !isApart(one, other) && ((one.point !== undefined && one.point === other.point) || (itemKey(one.risk) !== '' && itemKey(one.risk) === itemKey(other.risk)));

/** Whether a risk read as `read` is still to be settled. */
export const isToSettle = read => ['open', 'later', 'stop'].includes(read.tag);

/** Whether `item` is a point: a risk that is no product choice, well formed or not. */
export function pointOf(item) {
  const read = riskOf(item);
  return read === null || read.ways || markedChoice(item) !== null ? null : read;
}

/** The steps whose settlement the point `item` was raised after. */
export const raisedAfter = item => (isPlainObject(item) ? listOf(item.raised_after).filter(id => typeof id === 'string') : []);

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

/** The last of `readings`, in the frozen order, by when each was said. */
function newestOf(readings, order) {
  let last = readings[0];
  for (const each of readings) if (each.at === last.at || order(each.at, last.at) > 0) last = each;
  if (isToSettle(last.read)) return last;
  return readings.findLast(each => isToSettle(each.read) && raisedAfter(each.item).includes(last.at)) ?? last;
}

/**
 * Every point of the run once: `{at, item, read, readings}`, the newest reading
 * with the step that gave it, and all of them in the frozen order. `summaries`
 * are the ones to read, `speaking` a step whose word counts though it waits to
 * run: the one being written.
 */
export function pointsOfRun(doc, { summaries = doc?.node_summaries, speaking = null } = {}) {
  const nodes = isPlainObject(doc?.workflow?.nodes) ? doc.workflow.nodes : {};
  const order = stepOrder(nodes);
  const done = doc?.task?.status === 'completed';
  const points = [];
  for (const at of frozenIds(nodes)) {
    for (const item of listOf(isPlainObject(summaries) ? summaries[at]?.risks : [])) {
      const read = pointOf(item);
      if (read === null) continue;
      const reading = { at, item, read, waiting: !done && at !== speaking && isWaiting(nodes[at]) };
      // One reading can show that two points so far are one.
      const near = points.filter(each => each.readings.some(one => sameMatter(one.read, read)) && !each.readings.some(one => isApart(one.read, read)));
      const same = near.filter(each => each === near[0] || !each.readings.some(one => near[0].readings.some(other => isApart(one.read, other.read))));
      if (same.length === 0) points.push({ readings: [reading] });
      else {
        same[0].readings.push(...same.slice(1).flatMap(each => each.readings), reading);
        for (const each of same.slice(1)) points.splice(points.indexOf(each), 1);
      }
    }
  }
  const ids = frozenIds(nodes);
  return points.map(({ readings }) => {
    // Sorted only where two points became one; the sort keeps the order within a step.
    const said = readings.sort((a, b) => ids.indexOf(a.at) - ids.indexOf(b.at));
    const standing = said.filter(each => !each.waiting);
    const { at, item, read } = newestOf(standing.length ? standing : said, order);
    return { at, item, read, readings: said };
  });
}

/** Whether two readings of one point say the same thing. */
const saysTheSame = (one, other) => ['tag', 'change', 'proof', 'accepted'].every(key => (one[key] ?? null) === (other[key] ?? null))
  && JSON.stringify(one.answered ?? null) === JSON.stringify(other.answered ?? null);

/**
 * The summaries this write changes so that `raised_after` holds: `{risks,
 * notes}`, `risks` by step. `before` holds the summaries before the write,
 * `sent` tells the steps whose risks it sent and `ended` those that had
 * finished before it.
 *
 * A point sent as open is raised after every settlement the run held of it that
 * would otherwise be read as newer. A settlement takes that back when it is new:
 * one repeated word for word by a step that had finished says nothing new, so
 * where the order cannot be told the point stays open. A finished step that
 * repeats an open point word for word raises it again only when somebody marked
 * the point with a harm or as a choice: a session that sends a whole list once
 * more to mend one line opens nothing else.
 */
export function withRaised(doc, { before, sent, ended }) {
  const nodes = isPlainObject(doc.workflow?.nodes) ? doc.workflow.nodes : {};
  const order = stepOrder(nodes);
  const ids = frozenIds(nodes);
  const now = id => listOf(doc.node_summaries?.[id]?.risks);
  const held = id => listOf(before?.[id]?.risks);
  const readingsIn = (items, risk) => items.map(item => ({ item, read: pointOf(item) })).filter(({ read }) => read !== null && sameMatter(read, risk));
  const settledIn = (items, risk) => { const last = readingsIn(items, risk).at(-1); return last !== undefined && !isToSettle(last.read) ? last.read : null; };
  const settledAnew = (id, risk) => {
    if (!sent(id) || settledIn(now(id), risk) === null) return false;
    const said = readingsIn(held(id), risk);
    // One of its items is enough: the writer adds an accepted risk again beside what the step says now.
    return !ended(id) || readingsIn(now(id), risk).some(({ read }) => !isToSettle(read) && !said.some(each => saysTheSame(each.read, read)));
  };
  const isMarked = risk => ids.some(id => [...readingsIn(now(id), risk), ...readingsIn(held(id), risk)].some(({ read }) => (read.harm ?? 'none') !== 'none' || read.left === 'choice'));
  const repeats = (id, read) => ended(id) && readingsIn(held(id), read).some(each => isToSettle(each.read) && saysTheSame(each.read, read)) && !isMarked(read);
  const risks = {};
  const notes = [];
  for (const id of ids) {
    const items = now(id);
    const kept = items.map((item, index) => {
      const read = pointOf(item);
      const { raised_after: _was, ...rest } = isPlainObject(item) ? item : {};
      if (read === null || !isToSettle(read)) return isPlainObject(item) && Object.hasOwn(item, 'raised_after') ? rest : item;
      const had = readingsIn(held(id), read).flatMap(each => (isToSettle(each.read) ? raisedAfter(each.item) : []));
      const over = !sent(id) || repeats(id, read) ? [] : ids.filter(other => other !== id && settledIn(held(other), read) !== null
        && (order(other, id) > 0 || isWaiting(nodes[other])));
      const after = ids.filter(other => (had.includes(other) || over.includes(other)) && !settledAnew(other, read) && settledIn(now(other), read) !== null);
      const fresh = after.filter(other => !had.includes(other));
      if (fresh.length) {
        notes.push(`"${read.risk}" is open again on ${id}, after ${fresh.join(' and ')} settled it, so what ${fresh.length === 1 ? 'that step' : 'those steps'} recorded no longer stands. `
          + `Where it was settled before and nothing changed since, send it on ${id} with that tag; else settle it again with what shows it now`);
      }
      for (const other of had.filter(each => sent(each) && after.includes(each) && settledIn(now(each), read) !== null)) {
        notes.push(`"${read.risk}" stays open: node_summaries.${other}.risks says of it word for word what it said before ${id} raised it again. Send what settled it since`);
      }
      if (JSON.stringify(raisedAfter(item)) === JSON.stringify(after) && (after.length > 0 || !Object.hasOwn(Object(item), 'raised_after'))) return item;
      return after.length === 0 ? rest : { ...(isPlainObject(item) ? rest : { risk: read.risk, tag: read.tag, ...(read.change === null ? {} : { change: read.change }) }), raised_after: after };
    });
    if (JSON.stringify(kept) !== JSON.stringify(items)) risks[id] = kept;
  }
  return { risks, notes };
}
