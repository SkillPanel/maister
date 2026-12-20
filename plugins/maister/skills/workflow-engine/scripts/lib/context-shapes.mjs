/**
 * The keys a run's steps record beside their node entries, and what each holds.
 *
 * Why this module exists. A step's prose names the keys it records, and where
 * a key goes and which shape it takes stood only in the writer's code and in a
 * reference, so a session searched both before it dared to write one. The one
 * table here serves every reader of that fact: the state writer, which refuses
 * a value of another shape for the keys that are held to one; the validator,
 * which knows a shared block's keys by it; and `node-brief`, whose closing
 * patch prints each key a step declares (`brief:` `context`) with its shape.
 *
 * A key is written as a definition declares it: bare for a key of the run's own
 * context block, which a patch sends under `context`, and `<block>.<key>` for
 * one of the blocks every run shares (`SHARED_BLOCKS`), which a patch sends
 * under that block's name at its top level.
 *
 * An entry holds:
 * - `patch`: the value as the closing patch shows it, JSON with each part to
 *   fill in angle brackets and each closed choice spelled `a|b`;
 * - `holds` and `shape`, only on a key that has one shape in every state file:
 *   the test a sent value passes, and the shape a refusal names. A key without
 *   them is free-form: the placeholder shows its usual form and the writer
 *   takes any.
 *
 * Pure: no I/O. Zero dependencies, Node >= 20.
 */

import { SUITE_RUNS } from './interface-shapes.mjs';

/** The mapping blocks every run shares, whose keys a step declares as `<block>.<key>`. */
export const SHARED_BLOCKS = ['project_context', 'verification_context', 'external_research'];

/** One key as it is written in state. */
const KEY = /^[A-Za-z_][A-Za-z0-9_-]*$/;

const isMap = value => !!value && typeof value === 'object' && !Array.isArray(value);

/** Whether `value` says where a reference's source is: one path, or a list of them. */
function namesPath(value) {
  const text = item => typeof item === 'string' && item.trim() !== '';
  return text(value) || (Array.isArray(value) && value.length > 0 && value.every(text));
}

/** A reference: a mapping that names its source under `path`. */
const isReference = value => isMap(value) && namesPath(value.path);

const FLAG = 'true|false';
const PATHS = '["<path from the project root>"]';
const SYSTEM = '{"description": "<…>", "technologies": ["<…>"]}';

/**
 * Every key a built-in workflow records, by the name a definition declares it
 * under. A list the writer replaces whole says to send the entries already
 * recorded with the new one.
 */
export const CONTEXT_SHAPES = {
  research_reference: {
    holds: isReference,
    shape: 'a mapping that names the research task under `path` — {path, research_question}, with research_type, confidence_level and '
      + 'local_copy beside them where the step records those',
    patch: '{"path": "<the research task as named>", "research_question": "<…>", "research_type": "<where the step records it>", '
      + '"confidence_level": "<where the step records it>", "local_copy": "<where the step records it>"}',
  },
  work_reference: {
    holds: isReference,
    shape: 'a mapping that names the context pack under `path`, as it was given — {path}',
    patch: '{"path": "<the context pack as given>"}',
  },
  architecture_reference: {
    holds: isReference,
    shape: 'a mapping that names the architecture\'s source under `path` — {path, local_copy, has_decision_log}',
    patch: `{"path": "<the source as named>", "local_copy": "<the folder it was copied to>", "has_decision_log": ${FLAG}}`,
  },
  design_reference: {
    holds: isMap,
    shape: 'a mapping — {source, product_design_path or quick_design_path, mockup_count, has_brief, has_decision, index_path}',
    patch: '{"source": "product-design|quick-design|inline-prompt|legacy-migration", "product_design_path": "<only for product-design>", '
      + `"quick_design_path": "<only for quick-design>", "mockup_count": "<a number>", "has_brief": ${FLAG}, "has_decision": ${FLAG}, `
      + '"index_path": "<only when there is an index>"}',
  },
  architecture_decision: {
    holds: value => typeof value === 'string',
    shape: 'one string, the chosen approach in a sentence or two; its rationale goes on the step\'s summary as a decision',
    patch: '"<the chosen approach in a sentence or two>"',
  },

  // Development, some of them recorded by other workflows too.
  clarifications_resolved: { patch: 'true' },
  task_characteristics: {
    patch: `{"has_reproducible_defect": ${FLAG}, "modifies_existing_code": ${FLAG}, "creates_new_entities": ${FLAG}, `
      + `"involves_data_operations": ${FLAG}, "ui_heavy": ${FLAG}}`,
  },
  risk_level: { patch: '"low|medium|high"' },
  scope_expanded: { patch: FLAG },
  design_resources: {
    patch: '["<each entry already recorded>", {"node": "<this step>", "version": "<v001>", "grounding_digest": "<from the version\'s manifest>", '
      + `"grounding_stale": ${FLAG}, "bound_to": "<the standards, design system and design skills its notes name>"}]`,
  },
  tech_clarified: { patch: 'true' },

  // Performance.
  bottlenecks_identified: { patch: '"<a number>"' },
  user_data_available: { patch: FLAG },
  bottleneck_priorities: { patch: '{"p0": "<a number>", "p1": "<a number>", "p2": "<a number>", "p3": "<a number>"}' },

  // Migration.
  migration_type: { patch: '"code|data|architecture|general"' },
  current_system: { patch: SYSTEM },
  target_system: { patch: SYSTEM },
  migration_strategy: { patch: '{"approach": "incremental|big-bang|dual-run|phased", "phases": ["<one per phase, in order>"]}' },
  breaking_changes: { patch: '["<one found by reading the code>"]' },
  rollback_plan_created: { patch: FLAG },
  dual_run_configured: { patch: FLAG },

  // Research.
  research_type: { patch: '"<the type>"' },
  research_question: { patch: '"<the question>"' },
  scope: { patch: '{"included": ["<…>"], "excluded": ["<…>"], "constraints": ["<…>"]}' },
  project_doc_paths: { patch: PATHS },
  methodology: { patch: '["<from the plan>"]' },
  sources: { patch: '["<from the plan\'s sources>"]' },
  gathering_strategy: { patch: '{"categories": ["<each one launched>"], "count": "<a number>", "source": "planner|default"}' },

  // Product design.
  project_context_summary: { patch: '"<a few lines on what the explore found>"' },
  greenfield: { patch: FLAG },
  scope_areas: { patch: '["<one decision the scope names, in a line>"]' },
  quick_design_question: { patch: '"<the bounded question, only when the scope recommends quick-design>"' },
  midway_options: { patch: '["<each entry already recorded>", {"area": "<area id>", "slug": "<…>", "version": "<v001>"}]' },

  // The blocks every run shares.
  'project_context.project_doc_paths': { patch: PATHS },
  'verification_context.suite_run': { patch: `"${SUITE_RUNS.join('|')}"` },
  'external_research.performed': { patch: FLAG },
  'external_research.category': { patch: '"<the category, or null when none was needed>"' },
  'external_research.breaking_changes': { patch: '["<one the research found>"]' },
  'external_research.migration_guide_url': { patch: '"<…>"' },
};

/** The placeholder of a key the table does not know: a project workflow's own. */
const ANY = '"<value>"';

/**
 * A declared context key as `{block, key}`, `block` null for one of the run's
 * own context block; null when the text is not a key a step may declare — a
 * shared block named without its key, or a block that is not a shared one.
 */
export function contextKeyOf(declared) {
  if (typeof declared !== 'string') return null;
  const at = declared.indexOf('.');
  if (at === -1) return KEY.test(declared) && !SHARED_BLOCKS.includes(declared) ? { block: null, key: declared } : null;
  const [block, key] = [declared.slice(0, at), declared.slice(at + 1)];
  return SHARED_BLOCKS.includes(block) && KEY.test(key) ? { block, key } : null;
}

/** Whether the table holds the key as it is declared. */
export function knownContextKey(declared) {
  return Object.hasOwn(CONTEXT_SHAPES, declared);
}

/**
 * The top-level parts of a patch that records the `declared` keys, as JSON
 * text in patch order: `"context": {…}` first, then each shared block named.
 * Empty when nothing is declared.
 */
export function contextPatch(declared) {
  const blocks = new Map([['context', []], ...SHARED_BLOCKS.map(block => [block, []])]);
  for (const each of declared) {
    const at = contextKeyOf(each);
    if (at === null) continue;
    blocks.get(at.block ?? 'context').push(`${JSON.stringify(at.key)}: ${knownContextKey(each) ? CONTEXT_SHAPES[each].patch : ANY}`);
  }
  return [...blocks].filter(([, keys]) => keys.length).map(([block, keys]) => `${JSON.stringify(block)}: {${keys.join(', ')}}`);
}
