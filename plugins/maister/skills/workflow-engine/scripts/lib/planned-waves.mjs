/**
 * The waves still to run, worked out from the plan the way the implementation
 * runner computes them (`agents/implementation-runner.md` § *Phase 2: The waves*).
 *
 * `plannedWaves({groups, ran, sequential})` takes the plan's groups in plan
 * order, each `{id, deps, files}` — `deps` the group ids it waits for, `files`
 * the entries of its "Files to Modify" line, `[]` for "None" and null when the
 * group has no such line — and `ran`, the set of group ids the work log put in
 * a wave and has not sent back since. It returns the waves still to run, in
 * order, each the list of its group ids:
 *
 * - The ready set is the groups not in `ran` whose dependencies are all in
 *   `ran` or in an earlier planned wave. A group sent back and not yet run
 *   again is not in `ran`, so it is ready again and goes into the next planned
 *   wave; the groups that depend on it wait for a wave after it.
 * - A wave is built from the ready set greedily, in plan order: a group joins
 *   when its files overlap no group already in the wave.
 * - Two entries overlap when they are the same text, or when one is a glob
 *   that matches the other (`*` inside a path segment, `**` across segments).
 *   Two globs overlap only when they are the same text.
 * - With `sequential` true, or when any group has no "Files to Modify" line,
 *   every wave is one group, in plan order.
 *
 * A dependency on an id the plan does not carry is not waited for. Should no
 * group be ready while some are left (dependencies that wait on each other),
 * the first of them in plan order runs alone, so the waves always end.
 *
 * `planGroupsOf(planText)` reads each group's dependencies and files from the
 * plan's text, for the dashboard's progress, which has no blocks to read.
 *
 * Pure: it reads no file and writes nothing. Zero dependencies.
 */

import { GROUP_HEADING, groupKey } from './group-id.mjs';

/** Whether an entry is a glob. */
const isGlob = entry => entry.includes('*');

/** A glob as a pattern over whole paths: `**` across segments, `*` inside one. */
function globPattern(glob) {
  let source = '';
  for (let i = 0; i < glob.length; i++) {
    if (glob[i] === '*' && glob[i + 1] === '*') {
      source += '.*';
      i += 1;
    } else if (glob[i] === '*') source += '[^/]*';
    else source += glob[i].replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${source}$`);
}

/** Whether two file entries overlap. */
export function entriesOverlap(a, b) {
  if (a === b) return true;
  if (isGlob(a) && isGlob(b)) return false;
  if (isGlob(a)) return globPattern(a).test(b);
  if (isGlob(b)) return globPattern(b).test(a);
  return false;
}

function filesOverlap(a, b) {
  return a.some(one => b.some(other => entriesOverlap(one, other)));
}

/** The waves still to run, each a list of group ids, in order. */
export function plannedWaves({ groups, ran = new Set(), sequential = false }) {
  const keyOf = id => groupKey(String(id));
  const known = new Set(groups.map(group => keyOf(group.id)));
  const placed = new Set([...ran].map(keyOf));
  const oneByOne = sequential || groups.some(group => !Array.isArray(group.files));
  let left = groups.filter(group => !placed.has(keyOf(group.id)));
  const waves = [];
  while (left.length) {
    const waitsFor = group => (group.deps ?? []).map(keyOf).filter(dep => known.has(dep) && dep !== keyOf(group.id));
    let wave;
    if (oneByOne) {
      const ready = left.find(group => waitsFor(group).every(dep => placed.has(dep)));
      wave = [ready ?? left[0]];
    } else {
      const ready = left.filter(group => waitsFor(group).every(dep => placed.has(dep)));
      wave = [];
      for (const group of ready.length ? ready : [left[0]]) {
        if (!wave.some(member => filesOverlap(member.files, group.files))) wave.push(group);
      }
    }
    for (const group of wave) placed.add(keyOf(group.id));
    left = left.filter(group => !wave.includes(group));
    waves.push(wave.map(group => group.id));
  }
  return waves;
}

/** A labelled line of a group's section: `**<label>:** <value>`, its value or null. */
function labelled(section, label) {
  const found = new RegExp(`^[ \\t]*\\*\\*${label}:?\\*\\*:?[ \\t]*(.*)$`, 'im').exec(section);
  return found ? found[1].trim() : null;
}

/** The entries of a comma list with its marks taken out; `[]` for "None". */
export function listOf(value) {
  const text = String(value).replace(/`/g, '').trim();
  if (text === '' || /^none\.?$/i.test(text)) return [];
  return text.split(',').map(entry => entry.trim()).filter(Boolean);
}

/**
 * Each group of the plan's text, in plan order, as `{id, deps, files}`: `deps`
 * the ids its "Dependencies" line names (a line that is not ids names every
 * earlier group, as "All previous groups" does), `files` its "Files to Modify"
 * entries or null when it has no such line.
 */
export function planGroupsOf(planText) {
  const text = String(planText ?? '');
  const headings = [...text.matchAll(GROUP_HEADING)];
  const ids = headings.map(heading => heading[1]);
  const keys = new Set(ids.map(groupKey));
  const boundaries = [...text.matchAll(/^#{1,3} /gm)].map(match => match.index);
  return headings.map((heading, at) => {
    const end = boundaries.find(index => index > heading.index) ?? text.length;
    const section = text.slice(heading.index, end);
    const depsLine = labelled(section, 'Dependencies');
    const filesLine = labelled(section, 'Files to Modify');
    let deps = depsLine === null ? [] : listOf(depsLine);
    if (deps.some(dep => !keys.has(groupKey(dep)))) deps = ids.slice(0, at);
    return { id: heading[1], deps, files: filesLine === null ? null : listOf(filesLine) };
  });
}
