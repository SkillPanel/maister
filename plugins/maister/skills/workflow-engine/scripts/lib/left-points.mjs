/**
 * The open points one step leaves for a later one, and what became of them.
 *
 * A `later` risk names the step that settles it. That step is told of each
 * (`leftFor`), a run it started is told too (`leftByParent`), and what a step
 * after the one that left the point says of the same matter is its newest
 * reading (`lastReading`). Nothing here decides that a point is settled: one
 * nobody speaks to stays open, and the checkpoint says so.
 *
 * A matter is known by the point's name, or by the risk's own words when a
 * step sent it without one. A choice is no point: its answer is recorded under
 * the choice's own name.
 */
import fs from 'node:fs';
import path from 'node:path';
import { causeFrom, riskOf } from './items.mjs';
import { isWaiting, saidAfter, sameMatter, splitWords } from './point-readings.mjs';
import { frozenIds } from './question-triage.mjs';
import { namesFinding, weightOf } from './risk-weight.mjs';
import { markedAtClose, marksOfPoint } from './settled-points.mjs';
import { isPlainObject, parse } from './state-read.mjs';
import { projectRootOf } from '../../../../lib/run-dirs.mjs';

const nodesOf = doc => (isPlainObject(doc?.workflow?.nodes) ? doc.workflow.nodes : {});

/** The points `node` recorded, as `{node, item, risk}`; none of a step waiting to run, whose summary is an earlier attempt's. */
function pointsOf(doc, node) {
  const entry = nodesOf(doc)[node];
  if (!isPlainObject(entry) || isWaiting(entry)) return [];
  const risks = doc.node_summaries?.[node]?.risks;
  return (Array.isArray(risks) ? risks : []).map(item => ({ node, item, risk: riskOf(item) })).filter(({ risk }) => risk !== null && !risk.ways);
}

const splitIn = doc => splitWords(Object.values(isPlainObject(doc?.node_summaries) ? doc.node_summaries : {}).map(entry => entry?.risks));

/** The newest reading of `risk` by a step after `by`, or by any step when `by` is null, in the frozen order; null when there is none. `but` leaves a step out, and `item`, the point as recorded, the steps it was said after. */
export function lastReading(doc, risk, { by = null, but = null, item = null } = {}) {
  const ids = frozenIds(nodesOf(doc));
  const split = splitIn(doc);
  return ids.slice(by === null ? 0 : ids.indexOf(by) + 1).filter(id => id !== but)
    .flatMap(id => pointsOf(doc, id)).findLast(each => sameMatter(risk, each.risk, split) && !saidAfter(item).includes(each.node)) ?? null;
}

/**
 * The points left for `node` that no later step has spoken to, each once, as
 * their risks. The step's own word counts only when `own` is set: its brief is
 * printed before it says anything, and its completion is judged after.
 */
export function leftFor(doc, node, { own = false } = {}) {
  const left = [];
  const split = splitIn(doc);
  for (const id of frozenIds(nodesOf(doc))) {
    if (id === node) continue;
    for (const { item, risk } of pointsOf(doc, id)) {
      if (risk.tag !== 'later' || risk.step !== node || left.some(each => sameMatter(each, risk, split))) continue;
      if (lastReading(doc, risk, { by: id, but: own ? null : node, item }) === null) left.push(risk);
    }
  }
  return left;
}

/** The run that started this one as `{doc, dir, node}`, `node` its step that did; null for a run no other started, or a parent that cannot be read. */
export function parentRun(doc, runDir) {
  const link = doc?.orchestrator?.parent;
  if (!isPlainObject(link) || typeof link.run !== 'string' || link.run === '' || typeof link.node !== 'string') return null;
  try {
    const dir = path.join(projectRootOf(runDir, link), ...link.run.split('/'));
    return { doc: parse(fs.readFileSync(path.join(dir, 'orchestrator-state.yml'), 'utf8')), dir, node: link.node };
  } catch {
    return null;
  }
}

/** `risk` without a name that is a finding's number: each run numbers its own check's findings, so across two runs only the words tell. */
export function withoutNumber(risk) {
  if (!namesFinding(risk.point)) return risk;
  const { point: _point, ...rest } = risk;
  return rest;
}

/** The points the parent of a run that another run started left for the step that started it; none for any other run, or a parent that cannot be read. */
export function leftByParent(doc, runDir) {
  const parent = parentRun(doc, runDir);
  if (parent === null) return [];
  try {
    return leftFor(parent.doc, parent.node).map(withoutNumber);
  } catch {
    return [];
  }
}

/**
 * What the finished sub-run `run` says of each point `left` for it, under the
 * parent's name, an open one with what it holds up, any with its marks and proof. One it never spoke to, or
 * left for a step of its own that said nothing, is not among them. The name
 * the child gave the point stays with the child, so a finding's number of its
 * check is never read as one of the parent's.
 */
export function readBySubrun(childDoc, left, run) {
  return left.flatMap(point => {
    const last = lastReading(childDoc, withoutNumber(point));
    if (last === null || last.risk.tag === 'later') return [];
    const { risk, tag, change } = last.risk;
    const held = weightOf(last.risk);
    return [{ risk, tag, ...(change === null ? {} : { change }), ...(point.point === undefined ? {} : { point: point.point }),
      ...held, ...marksOfPoint(last.risk), ...(last.risk.settled_by === undefined ? {} : { settled_by: last.risk.settled_by }), ...(held.cause === undefined ? {} : { cause: causeFrom(run, held.cause) }) }];
  });
}

/**
 * The points the finished sub-run ends with that are still to be settled and
 * say what harm they could do or why they are left (`markedAtClose`), as open
 * ones of the parent's step. Left out is one that speaks of what the parent
 * `left` for it, which `readBySubrun` tells. The parent names each by its words:
 * a name of the child's, such as a finding's number, stays with the child.
 */
export function openInSubrun(childDoc, left, run) {
  const split = splitWords([left]);
  return markedAtClose(childDoc).filter(read => !left.some(point => sameMatter(withoutNumber(point), read, split))).map(read => {
    const held = weightOf(read);
    return { risk: read.risk, tag: 'open', ...(read.change === null ? {} : { change: read.change }), ...held, ...marksOfPoint(read),
      ...(held.cause === undefined ? {} : { cause: causeFrom(run, held.cause) }) };
  });
}

/** One `point-unsaid:<node>` warning for each step this write completed that said nothing of a point left for it. */
export function pointsUnsaid(doc, before) {
  return Object.entries(nodesOf(doc)).filter(([id, entry]) => entry?.status === 'completed' && before[id] !== 'completed').flatMap(([id]) => {
    const left = leftFor(doc, id, { own: true });
    if (left.length === 0) return [];
    const them = left.map(each => `"${each.risk}"${each.point === undefined ? '' : ` (${each.point})`}`).join(', ');
    return [`point-unsaid:${id} — the step completed without a word on what was left for it: ${them}. Nothing records what became of ${left.length === 1 ? 'it' : 'them'}. `
      + `Send each in node_summaries.${id}.risks under its point name: as resolved, its change what settled it, or as open where it still stands`];
  });
}
