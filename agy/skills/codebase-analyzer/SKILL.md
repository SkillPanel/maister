---
name: codebase-analyzer
description: Internal to Maister's workflows, never started by a person. Analyzes codebase using adaptive parallel Explore subagents based on task complexity. Selects agent roles from a pool, launches Explore agents, then delegates report generation to codebase-analysis-reporter subagent.
user-invocable: false
---

**Dispatch on this host.** An agent is one `invoke_subagent` call:
- `TypeName`: the agent's name without the `maister:` prefix (`Explore` is the CLI's built-in `research`);
- `Role`: a few words naming the job;
- `Model`: the model the `dispatch-model` line printed for it, left off when printed `omit` (the call takes no effort);
- `Prompt`: its first line is `Maister plugin root: <the plugin root's absolute path>`, then the prompt.

The call returns at once; the agent's result comes back as its message. End your turn and wait for it, for every agent you started, before any step that reads what it writes. A notice that an agent went idle is not its result: ask it for its result with `send_message` and wait again.

An agent named here is always dispatched, never its work done in the session.

# Codebase Analyzer Skill

Orchestrates parallel codebase analysis using built-in Explore subagents. Adaptively selects which agent roles to activate based on task complexity, then delegates report synthesis to a specialized subagent.

## Core Principles

1. **Adaptive Agent Selection**: Select roles from a pool based on task complexity — no fixed count
2. **Task-Type Awareness**: Adapt prompts and focus based on task type
3. **Delegated Reporting**: Raw findings go to `codebase-analysis-reporter` subagent for synthesis

---

## Input Parameters

| Parameter | Required | Description |
|-----------|----------|-------------|
| `task_description` | Yes | Description of the development task |
| `description` | Yes | Task description from user |
| `task_path` | Yes | Path to task directory |
| `artifact_name` | No | Override output filename (default: `codebase-analysis.md`) |

---

## Execution Workflow

### Step 1: Parse Input and Determine Focus

Extract keywords, component names, file hints, domain, and technology hints from the description.

Determine primary focus from the task description:

| Signal in Description | Primary Focus | Key Questions |
|----------------------|---------------|---------------|
| Error/crash/broken language | Find buggy code path | Where does the issue occur? What's the execution flow? |
| Improve/enhance/existing | Find existing feature | What files implement this feature? How does it work? |
| Add/new/create | Find patterns/integration points | What similar patterns exist? Where should this integrate? |

### Step 2: Select Agent Roles

Choose which roles to activate from the pool. Each role is a distinct analysis concern.

| Role | Purpose | When Needed |
|------|---------|-------------|
| **File Discovery** | Find relevant files by patterns, keywords, naming | Almost always |
| **Code Analysis** | Analyze code structure, patterns, execution flow | When understanding existing behavior matters |
| **Context Discovery** | Find tests, consumers, dependencies | When understanding impact/coverage matters |
| **Pattern Mining** | Find similar implementations as templates | New features following existing patterns |
| **Migration Target** | Analyze target technology/compatibility | Migrations comparing current vs target |

**Decision signals:**
- **Specificity** (exact files mentioned → fewer agents)
- **Scope breadth** (multiple domains → more agents)
- **Uncertainty** (unclear location → more agents)
- **Task type** (bugs tend focused, features broad, migrations broadest)

**Examples:**

| Task Description | Roles Selected | Count |
|------------------|---------------|-------|
| "Fix null check in `utils/parser.ts`" | File Discovery + Code Analysis (combined) | 1 |
| "Add sorting to user table" | File Discovery, Code Analysis | 2 |
| "Fix login timeout" | File Discovery + Code Analysis (combined), Context Discovery | 2 |
| "Add OAuth authentication system" | File Discovery, Code Analysis, Context Discovery | 3 |
| "Add export feature similar to import" | File Discovery, Code Analysis, Pattern Mining | 3 |
| "Migrate from REST to GraphQL" | File Discovery, Code Analysis, Context Discovery, Migration Target | 4 |

When selecting fewer agents, merge related concerns into a single prompt — don't drop concerns.

State which roles you selected and why (1 sentence).

### Step 3: Read Prompt Templates and Launch Agents

Print the template for each selected role before launching — the templates hold the task-type-specific focus lists and the no-write constraint, which prompts written from memory drop.

**3a. Print templates** — Print ONLY the templates for your selected roles, all in one command from the project root: `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs reference`, the plugin root two levels above this skill's base directory, written as an absolute path, with one `--at="<file> § <section>"` per template below. The section is the task type — Bug, Enhancement or Feature — for a file that has one, and the file's title otherwise. Never open the files with the read tool: they sit outside the project, and a host may stop the run to ask before that read. Never `cd` into the skill either: the session would stay there instead of at the project root.

| Role | Template, by its `--at` |
|------|--------------|
| File Discovery | `skills/codebase-analyzer/references/file-discovery.md § <task type>` |
| Code Analysis | `skills/codebase-analyzer/references/code-analysis.md § <task type>` |
| Context Discovery | `skills/codebase-analyzer/references/context-discovery.md § <task type>` |
| Pattern Mining | `skills/codebase-analyzer/references/pattern-mining.md § Pattern Mining` |
| Migration Target | `skills/codebase-analyzer/references/migration-target.md § Migration Target` |

If combining roles into one agent, also print the merging guidance: `--at="skills/codebase-analyzer/references/combined.md § Merging Principles"` and `--at="skills/codebase-analyzer/references/combined.md § Example"`.

**3b. Adapt templates** — Put the task description in place of `[description]` word for word, every line, quote and backslash as the person typed it: the template's marker lines keep it apart from the instructions, so it is never escaped and never wrapped in quotes. The section printed is already the task type's.

**3c. Launch agents** — Use `invoke_subagent` with `TypeName: research` (the CLI's built-in read-and-search type, which stands for `Explore`), a `Role`, the printed `Model`, and the prompt, opening with the plugin-root line — one call per selected role, all in ONE message.

**Model and effort:** just before the launch, run `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=Explore --host=agy` once — inside a workflow run add `--state=<task_path>/orchestrator-state.yml --node=<the node under way>` — and give every call the model and effort it prints (`../workflow-engine/references/verbs.md` § *Model and effort on every agent call*).

**IMPORTANT**: Every Explore agent prompt MUST include this instruction:
> IMPORTANT: Do NOT create, write, or modify any files. Output all findings as text in your response only.

**Paths in every Explore prompt are absolute.** A built-in explore agent carries none of this
plugin's rules, so its prompt carries them: the project root as an absolute path; every file or
folder the prompt names — a standards file from `.maister/docs/`, a hint, a task file — as an
absolute path under that root, never relative; and the rule "Search, list and glob only under
`<project root>` — never in a parent folder, the home folder or anywhere outside it." A relative
path or a missing root lets the agent search the folder above the project, which can stop the
run for a permission prompt.

### Step 4: Delegate Report Generation

After all Explore agents complete, delegate to `codebase-analysis-reporter` subagent through `invoke_subagent`, with the model and effort a fresh `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=maister:codebase-analysis-reporter --host=agy` prints (with the same `--state` and `--node` inside a run):

```
Call `invoke_subagent` with the `Model` `dispatch-model --host=agy` printed (left off when printed `omit`):
  TypeName: "codebase-analysis-reporter"
  Role: "codebase-analysis-reporter"
  Prompt: |
    Maister plugin root: <plugin root>
    You are the codebase-analysis-reporter. Merge these raw findings into a structured analysis report.

    The task, exactly as the person wrote it, between the marker lines:
    --- task ---
    [description]
    --- end of task ---

    Agent roles used: [list of roles]
    Agent count: [N]
    Output path: [task_path]/analysis/[artifact_name]

    ## Raw Findings

    ### [Role 1 Name]
    [paste raw output from agent 1]

    ### [Role 2 Name]
    [paste raw output from agent 2]

    [... for each agent]
```

The subagent produces the final report at `{task_path}/analysis/{artifact_name}` and returns structured results.

### Step 5: Return Results to Orchestrator

Pass through the subagent's structured output, its `headline` unchanged:

```yaml
status: success|partial|failed
headline: "[...]"   # the reporter's headline, relayed: one sentence, at most 220 characters
report_path: analysis/[artifact_name]
summary: "[1-2 sentence summary]"
files_found: [count]
complexity: simple|moderate|complex
risk_level: low|low-medium|medium|medium-high|high
```

---

## Error Handling

- **No files found**: Report partial results, suggest user provide more specific hints
- **Agent timeout**: Use results from completed agents, note incomplete analysis
- **Conflicting results**: Pass all perspectives to reporter subagent, which highlights conflicts

---

## Integration

| Workflow | Node | artifact_name |
|-------------|-------|---------------|
| development | `codebase-analysis` | `codebase-analysis.md` (default) |
| migration | `current-state-analysis` | `current-state-analysis.md` |
| performance | `codebase-analysis` | `codebase-analysis.md` (default) |
