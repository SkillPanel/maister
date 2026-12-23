/**
 * Whether the step that runs the implementation plan may leave out its closing
 * run of the full test suite, because a verification comes next and runs it.
 *
 * Why this module exists. The plan executor closes with a full suite run, and
 * a verify step right after it would run the same suite on the same code. The
 * run may be left out only when that later one is certain, and a session
 * cannot tell by reading: whether a step can be skipped, or was told the suite
 * already ran, is in the frozen graph and the state. So it is worked out here,
 * on every `runner-step`, and never recorded.
 *
 * The rule. The run is left out only when every one of these holds; anything
 * else, a doubt included, keeps it:
 *
 * - the definition still resolves to the graph the run froze;
 * - the node after the executor in the graph's order is a step on the
 *   verifier that needs the executor and runs on its success. A checkpoint
 *   between them keeps the run: a person may stop there, and answers it from
 *   the suite's result. So does a step that only declares `role: verify`:
 *   the role does not say it runs the full suite;
 * - that step has no `when:` and no `dir:`, and has not run yet;
 * - every other node before it has ended, so nothing runs in between;
 * - `orchestrator.options.skip_test_suite` is not true;
 * - no verification cycle of the run recorded that a project rule scoped the
 *   suite (`suite_run: scoped_by_rule`), or that the project has no tests to
 *   run (`no_test_command`): neither lets a later step promise a full run.
 *
 * A scope rule no cycle has met yet is prose in the project's own files, which
 * the engine does not judge: the runner reads it before it leaves the run out.
 *
 * Reads the state it is given and the definition; writes nothing. Zero
 * dependencies, `node:` builtins only, Node >= 20.
 */

import { isPlainObject } from './state-read.mjs';
import { reread } from './gate-brief.mjs';
import { VERIFIER_USES } from './step-role.mjs';
import { titleOf } from './display.mjs';

/** The statuses of a node nothing more runs for. */
const ENDED = new Set(['completed', 'skipped', 'failed', 'stopped']);

/**
 * `{run: false, by, reason}` when the closing suite of `node` may be left out,
 * `by` the verify step that runs it; null when the suite runs as usual.
 */
export function closingSuite({ doc, runDir, node }) {
  const workflow = isPlainObject(doc.workflow) ? doc.workflow : {};
  const recorded = isPlainObject(workflow.nodes) ? workflow.nodes : {};
  if (doc.orchestrator?.options?.skip_test_suite === true) return null;
  if (['scoped_by_rule', 'no_test_command'].includes(doc.verification_context?.suite_run)) return null;

  let current;
  try {
    current = reread(doc, workflow, runDir);
  } catch {
    return null;
  }
  if (current.drift || current.graph === null) return null;
  const { nodes } = current.graph;
  const at = nodes.findIndex(entry => entry.id === node);
  const next = at < 0 ? undefined : nodes[at + 1];
  if (next === undefined || next.type === 'gate' || next.uses !== VERIFIER_USES) return null;
  if (!Array.isArray(next.needs) || !next.needs.includes(node)) return null;
  if (isSet(next.when) || isSet(next.dir) || (isSet(next.on) && next.on !== 'success')) return null;

  const statusOf = id => (isPlainObject(recorded[id]) ? recorded[id].status : null) ?? 'pending';
  if (statusOf(next.id) !== 'pending') return null;
  if (!nodes.slice(0, at).every(entry => ENDED.has(statusOf(entry.id)))) return null;
  return { run: false, by: next.id, reason: `${titleOf(current.display.titles, next.id)} comes next and runs the full test suite` };
}

function isSet(value) {
  return value !== undefined && value !== null && value !== '';
}
