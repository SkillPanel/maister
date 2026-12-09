import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ROOT, run } from '../helpers.mjs';
import { RULE, compound, lintText } from '../engine-call-lint.mjs';

// The engine-call lint runs as `make validate` runs it: a child process, its
// findings on stdout. Each offence is planted in a scratch root of its own, so
// a test sees exactly the FAIL lines it provokes. The pure `compound` and
// `lintText` are exercised directly for the span-reading cases.

const LINT = path.join(ROOT, 'tests/engine-call-lint.mjs');
const COPY_REASON = 'lacks the engine-call rule word for word (`RULE` in tests/engine-call-lint.mjs), so nothing there tells a session to run an engine call alone';
const SPAN_REASON = 'shows a compound engine call; an engine call is run alone, never piped, sliced, redirected, chained or wrapped';
const CALL = 'node <plugin root>/skills/workflow-engine/scripts/workflow.mjs';
const RUNNERS = ['agents/implementation-runner.md', 'agents/verification-runner.md'];

function lint(...args) {
  return run(LINT, args, undefined, {}, ROOT);
}

/** A scratch root with clean plugin trees carrying every copy, plus `files` written into it. */
function plant(t, files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-engine-call-lint-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const skill = `# Engine\n\n\`\`\`\n${CALL} write-state --state=<run>/orchestrator-state.yml <<< '<json>'\n\`\`\`\n\n${RULE}\n`;
  const hook = `const CONTEXT = "⚠️ MAISTER ENGINE CALL RULE: ${RULE}";\n`;
  const base = {
    'plugins/maister/skills/workflow-engine/SKILL.md': skill,
    'plugins/maister/hooks/skill-invocation-reminder.mjs': hook,
    'plugins/maister/hooks/post-compact-reminder.mjs': hook,
    'dist/copilot/skills/workflow-engine/SKILL.md': skill,
    'dist/copilot/hooks/skill-invocation-reminder.mjs': hook,
  };
  const runner = `# Runner\n\n${RULE}\n`;
  for (const tree of ['plugins/maister', 'dist/copilot']) {
    for (const name of RUNNERS) base[`${tree}/${name}`] = runner;
  }
  for (const [name, text] of Object.entries({ ...base, ...files })) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  return root;
}

const failLines = result => result.stdout.split(/\r?\n/).filter(Boolean);

test('engine-call-lint: a clean scratch root passes', t => {
  const result = lint(`--root=${plant(t)}`);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.equal(result.stdout, '');
});

test('engine-call-lint: a copy missing from the source skill, either source reminder, or a build fails', t => {
  const result = lint(`--root=${plant(t, {
    'plugins/maister/skills/workflow-engine/SKILL.md': '# Engine\n',
    'plugins/maister/hooks/skill-invocation-reminder.mjs': 'const CONTEXT = "";\n',
    'plugins/maister/hooks/post-compact-reminder.mjs': `const CONTEXT = "${RULE.replace('sliced, ', '')}";\n`,
    'dist/copilot/hooks/skill-invocation-reminder.mjs': 'const CONTEXT = "";\n',
  })}`);
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.deepEqual(failLines(result), [
    `FAIL: plugins/maister/skills/workflow-engine/SKILL.md:1: ${COPY_REASON}`,
    `FAIL: plugins/maister/hooks/skill-invocation-reminder.mjs:1: ${COPY_REASON}`,
    `FAIL: plugins/maister/hooks/post-compact-reminder.mjs:1: ${COPY_REASON}`,
    `FAIL: dist/copilot/hooks/skill-invocation-reminder.mjs:1: ${COPY_REASON}`,
  ]);
});

test('engine-call-lint: a runner agent without the rule fails, in the source and in a build', t => {
  const result = lint(`--root=${plant(t, {
    'plugins/maister/agents/implementation-runner.md': '# Runner\n',
    'plugins/maister/agents/verification-runner.md': `# Runner\n\n${RULE.replace(', as printed', '')}\n`,
    'dist/copilot/agents/verification-runner.md': '# Runner\n',
  })}`);
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.deepEqual(failLines(result), [
    `FAIL: plugins/maister/agents/implementation-runner.md:1: ${COPY_REASON}`,
    `FAIL: plugins/maister/agents/verification-runner.md:1: ${COPY_REASON}`,
    `FAIL: dist/copilot/agents/verification-runner.md:1: ${COPY_REASON}`,
  ]);
});

test('engine-call-lint: a compound example fails in either tree, inline or fenced, and exits 1', t => {
  const result = lint(`--root=${plant(t, {
    'plugins/maister/agents/a.md': `# A\n\nRun \`${CALL} gate-revise --state=<state> 2>&1 | head -40\` now.\n`,
    'dist/copilot/skills/s/SKILL.md': `# S\n\n\`\`\`\n${CALL} reference --at=SKILL.md > out.txt\n\`\`\`\n`,
  })}`);
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.deepEqual(failLines(result), [
    `FAIL: plugins/maister/agents/a.md:3: ${SPAN_REASON}`,
    `FAIL: dist/copilot/skills/s/SKILL.md:4: ${SPAN_REASON}`,
  ]);
});

test('engine-call-lint: a non-markdown file is not read for examples', t => {
  const result = lint(`--root=${plant(t, { 'plugins/maister/hooks/h.mjs': `// \`${CALL} reference | tail\`\n` })}`);
  assert.equal(result.code, 0, result.stdout + result.stderr);
});

test('engine-call-lint: a named variant folder that does not exist is a usage error', t => {
  const result = lint(`--root=${plant(t)}`, '--variant=no-such-build');
  assert.equal(result.code, 2, result.stdout + result.stderr);
  assert.match(result.stderr, /^usage: .*\(the variant folder .*no-such-build does not exist; run make build\)$/m);
  assert.equal(result.stdout, '');
});

test('engine-call-lint: an unknown argument is a usage error', () => {
  const result = lint('--file=x');
  assert.equal(result.code, 2);
  assert.match(result.stderr, /usage:/);
});

test('compound: every way of joining an engine call to another command is caught', () => {
  for (const span of [
    `${CALL} gate-revise --state=<state> 2>&1 | head -40`,
    `${CALL} node-brief --state=<state> --node=<id> | tail -20`,
    `${CALL} run-context --state=<state> --node=<id> > context.txt`,
    `${CALL} run-context --state=<state> --node=<id> 2>/dev/null`,
    `${CALL} write-state --state=<state> --patch-file=<patch> && echo done`,
    `${CALL} write-state --state=<state> --patch-file=<patch>; echo done`,
    `ctx=$(${CALL} run-context --state=<state> --node=<id>)`,
    `cd <task path> && ${CALL} resume-check --state=orchestrator-state.yml`,
    `STATE=<state> ${CALL} resume-check --state=$STATE`,
    `timeout 60 ${CALL} node-brief --state=<state> --node=<id>`,
    `${CALL} draw-pages --state=<state> &`,
    `workflow.mjs reference --at=SKILL.md | head`,
    `node '/path with space/workflow.mjs' resume-check --state=<state> | head`,
  ]) assert.equal(compound(span), true, span);
});

test('compound: a lone call passes, its here-string, quoted values and placeholders read as values', () => {
  for (const span of [
    `${CALL} write-state --state=<run>/orchestrator-state.yml <<< '<json>'`,
    `${CALL} write-state --state=<run>/orchestrator-state.yml <<< '{"summary":"a > b | c; d && e"}'`,
    `${CALL} reference --at="<file> § <section>" --at="references/gates.md § Terminal mode"`,
    `node \${CLAUDE_PLUGIN_ROOT}/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=<type>[,<type>…] --host=claude`,
    `node '/path with space/workflow.mjs' resume-check --state=<that task's directory>/orchestrator-state.yml`,
    `${CALL} <verb> [flags]`,
    'workflow.mjs gate-request --state=<state>',
    RULE.match(/`([^`]+)`/)[1],
  ]) assert.equal(compound(span), false, span);
});

test('compound: a span that names the script without running it is not a call', () => {
  for (const span of ['skills/workflow-engine/scripts/workflow.mjs', 'scripts/workflow.mjs | head', 'head -40 | tail']) {
    assert.equal(compound(span), false, span);
  }
});

test('lintText: a wrapped span is read whole, a fenced block line by line, and lines are reported where they open', () => {
  const text = [
    '# T',
    '',
    `Run \`${CALL}`,
    '  node-brief --state=<state> --node=<id> | head\` once.',
    '',
    '```',
    `${CALL} resume-check --state=<state>`,
    `${CALL} reference --at=SKILL.md 2>&1`,
    '```',
    '',
    `And \`${CALL} resume-check --state=<state>\` alone passes.`,
  ].join('\n');
  assert.deepEqual(lintText(text).map(f => f.line), [3, 8]);
});
