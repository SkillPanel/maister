/**
 * What a step is to the run: the one that builds its implementation plan, the
 * one that verifies the result, or neither.
 *
 * Why this module exists. The engine keeps a run's task groups and the plan's
 * progress on the step that builds, and the requirement results on the step
 * that verifies. It used to find both by the skill they run, so a step that did
 * the same work another way recorded nothing. A step may now declare its `role`;
 * one that declares none has the role its skill implies, so a definition written
 * without the key reads as it always did. Every reader asks here.
 *
 * One reader does not: whether the closing run of the test suite may be left out
 * (`closing-suite.mjs`) turns on the verifier skill itself, because a declared
 * role says what a step is for and not that it runs the full suite.
 *
 * Zero dependencies, Node >= 20.
 */

/** The roles a step may declare, as `nodes.<id>.role`. */
export const STEP_ROLES = ['implement', 'verify'];

/** The skill the built-in workflows build their implementation plan under. */
export const EXECUTOR_USES = 'skill:implementation-plan-executor';

/** The skill the built-in workflows run their verification loop under. */
export const VERIFIER_USES = 'skill:implementation-verifier';

const ROLE_OF_SKILL = new Map([[EXECUTOR_USES, 'implement'], [VERIFIER_USES, 'verify']]);

/** The role the target a step runs implies, or null. */
export function impliedRole(node) {
  return ROLE_OF_SKILL.get(node?.uses) ?? null;
}

/** The ids of the steps of `graph` that build the change; none without a graph. */
export function buildSteps(graph) {
  return new Set((graph?.nodes ?? []).filter(node => roleOf(node) === 'implement').map(node => node.id));
}

/** A step's role: the declared one, else the one its skill implies, else null. */
export function roleOf(node) {
  return STEP_ROLES.includes(node?.role) ? node.role : impliedRole(node);
}
