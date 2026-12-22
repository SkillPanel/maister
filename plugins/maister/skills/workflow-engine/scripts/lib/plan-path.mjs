/**
 * Which file is the run's implementation plan.
 *
 * Why this module exists. The plan was one fixed path, spelled out by every
 * reader, so a workflow with a plan of its own had to copy it there. A step
 * that runs the plan executor names its plan in `with.plan`; the brief that
 * starts the step records it as `orchestrator.options.plan_path`, relative to
 * the run directory, and every reader takes it from here. Nothing is recorded
 * for the fixed path, so a run without the key has its plan where it always was.
 *
 * Pure path arithmetic: no file is read here. Zero
 * dependencies, `node:` builtins only, Node >= 20.
 */

import path from 'node:path';

/** The plan of a run that records none, relative to the run directory. */
export const DEFAULT_PLAN = 'implementation/implementation-plan.md';

/** The key of `orchestrator.options` that holds a plan elsewhere. */
export const PLAN_OPTION = 'plan_path';

/** The skill a step runs its implementation plan under. */
export const EXECUTOR_USES = 'skill:implementation-plan-executor';

const isMap = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isLine = value => typeof value === 'string' && value.trim() !== '' && !/[\r\n\u2028\u2029]/.test(value);
const slashed = value => value.split(path.sep).join('/');

/** The run's plan, relative to its directory: the recorded one, else the fixed path. */
export function planPathOf(doc) {
  const options = isMap(doc) && isMap(doc.orchestrator) && isMap(doc.orchestrator.options) ? doc.orchestrator.options : {};
  return isLine(options[PLAN_OPTION]) ? options[PLAN_OPTION] : DEFAULT_PLAN;
}

/** The run's plan as an absolute path. */
export function planFileOf(doc, runDir) {
  return path.resolve(runDir, planPathOf(doc));
}

/**
 * A plan path as a step's `with.plan` gives it, read from the project root,
 * spelled relative to the run directory; null for one that is no single line
 * or lies outside the project.
 */
export function plannedPath(value, { root, runDir }) {
  if (!isLine(value)) return null;
  const file = path.resolve(root, value);
  const inside = path.relative(root, file);
  if (inside === '' || inside === '..' || inside.startsWith(`..${path.sep}`) || path.isAbsolute(inside)) return null;
  return slashed(path.relative(runDir, file));
}
