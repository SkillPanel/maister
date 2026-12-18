---
paths:
  - "plugins/maister/**"
---
# Plugin authoring conventions

Applies when editing skills, agents, commands, hooks, or references under `plugins/maister/`.

## Philosophy

**Trust Claude to reason.** Provide principles, patterns, and decision criteria — not prescriptive implementations. Explain WHAT to do, WHEN to do it, and WHY; leave HOW to the executing agent. Documentation is a map, not a manual.

## Rules

1. **No verbose pseudocode.** Show conceptual patterns and decision frameworks, never complete implementations.
2. **No prescriptive templates.** Guide thinking; don't dictate exact prompts or scripts.
3. **Single source of truth.** Orchestration logic lives in the skill's `SKILL.md`. Commands, agents, and other skills *reference* it — they never duplicate it.
4. **Commands are thin wrappers.** User-facing guidance in the command; everything else in the skill it invokes.
5. **References are conceptual.** Code examples ≤10 lines and only for: test patterns, config samples, API usage, decision pseudocode. No framework boilerplate, no production code.
6. **Prefer user-invocable skills** over non-invocable library skills for reusable components; orchestrators invoke them via the Skill tool.

## Length targets

| Artifact | Target |
|---|---|
| Skill or agent `description:` (frontmatter) | one line, routing only — what it does, when to use it, and who dispatches it. Every other sentence belongs in the body: the host puts each description into every session's context, so a session that uses none of maister pays for all of them, and the listing budget drops descriptions once they no longer fit |
| Summary prose (a guide's or definition's opening) | 5–15 lines |
| Command file | thin — invoke + usage notes |
| Agent file | 300–450 lines: mission, decision frameworks, workflow principles |
| Orchestrator phase reference | 600–800 lines (max 1,000) |
| Algorithm / pattern reference | 400–600 lines (max 800) |
| Strategy / decision reference | 300–500 lines (max 600) |
| All references in one skill | < 3,000 lines total |
| Individual standard (`###` section in a standards file) | 1–10 lines + optional snippet |

**Carve-out.** Rules 1, 2 and 5 and the length targets above describe *prose* references. They do not apply to:

- `hooks/*.mjs` — executable code, written to be read as code.
- `skills/*/scripts/*.mjs` and `skills/*/server/*.mjs` — executable code shipped with a skill, written to be read as code. A skill's script directory holds the tooling its prose invokes; its server directory holds a local companion process.
- `lib/*.mjs` — executable code shared by more than one skill, written to be read as code. It sits at the plugin root because no single skill owns it.

The compatibility contracts register is a Pro Edition feature and does not live in this
repository.

## Adding things

- **Skill**: `skills/<name>/SKILL.md` (uppercase) with `name` + `description` frontmatter — the description is what the Skill tool and users see. Optional `references/`, `assets/`. A workflow is not a skill of its own: it is a definition under `skills/workflow-engine/workflows/` with a thin hand-off skill, built to `skills/orchestrator-framework/references/orchestrator-creation-checklist.md`.
- **Command**: `commands/<name>.md`, flat (no subdirectories) and no colons in `name` — the Copilot build requires both. Invoke a skill; don't embed logic.
- **Agent**: `agents/<name>.md` with `name`, `description`, `tools` frontmatter. Read-only unless it must write. If it truly needs destructive Bash, add it to the whitelist in `hooks/block-destructive-commands.mjs` — default is *not* whitelisted.
- **Hook**: script alongside `hooks/hooks.json`, registered there with a `${CLAUDE_PLUGIN_ROOT}`-anchored path. Every hook is a zero-dependency Node `*.mjs` in the exec form — `command: node` with the script path in `args` — so nothing depends on a shebang, an executable bit, bash or jq; `make validate` refuses a shell hook. The Copilot variant ships only the hooks Copilot CLI can run, registered by `platforms/copilot-cli/hooks.json` in Copilot's exec form (`exec: node` with the same `args`); a hook it ships writes its JSON output under one `const HOOK_SHAPE = 'claude';` line, which the build switches to Copilot's top-level shape — so a new hook for both hosts follows the same switch, and one Copilot cannot run stays out of that file. A Copilot-only hook goes only in `platforms/copilot-cli/hooks.json` and still carries the `HOOK_SHAPE` line when it prints nothing, and a hook never compares the question tool's name.

## Delegation (skills that orchestrate)

Skill tool for skills, Task tool for agents — never a skill via Task (`subagent_type` will fail). On Claude Code subagents can dispatch subagents, to a depth the host limits (three levels below the main thread); on Copilot they cannot — the build grants no agent the agent tool, because Copilot runs each subagent level under a session of its own, and the freeze records every Copilot run's delegation as `inline`; on Codex the build turns each dispatch into one untyped `spawn_agent` call (Codex has no registered agent types for a plugin, so the agent is told to read its definition), Codex nests subagents to depth 2, and the freeze records a Codex run's delegation as `nested`; on the Antigravity CLI the build turns each dispatch into one `invoke_subagent` call with the bare agent name (`Explore` runs as the CLI's `research`), subagents nest two levels, and the freeze records that run's delegation as `nested` too; on opencode an agent is dispatched by path through the `subagent` tool (agent `general` or `explore`), nothing nests, and the freeze records every opencode run's delegation as `inline`; on oh-my-pi the build turns each dispatch into one `task` call with the bare agent name (`Explore` runs as omp's `scout`) and a `wait` for its reply, nothing nests at omp's default depth, and the freeze records that run's delegation as `inline` too. On every host orchestrators, not leaf agents, run workflows: skills that orchestrate — spawning subagents, writing state, asking at gates — run in the main agent. **Every source agent carries the containment sentence** on a line of its own after its title, byte-identical (`make validate` checks it; the sentence is the Makefile's `CONTAINMENT`): it never starts another workflow, a command or an orchestrator skill, and loads only a skill its own instructions name. Beside it go the scratch-file sentence (the Makefile's `SCRATCH`: throwaway files under `.maister/scratch/`, never the system temp directory) and the search-scope sentence (`SEARCH`: no search outside the project and the paths its prompt names), each checked the same way.

**Why a skill goes through the Skill tool.** Skills like `codebase-analyzer`, `implementation-plan-executor` and `implementation-verifier` spawn their own subagents (Explore agents, reporters, planners) and work inside the run — its state, its gates and the questions it asks the user. A skill runs in the context that invokes it, so these run in the main agent. Reading a `SKILL.md` and then doing its work inline is not delegation: invoke the skill, and let it spawn its own agents (an orchestrator never spawns the Explore agents `codebase-analyzer` manages).

**A runner agent** carries a whole loop for a skill that would otherwise make every call of it in the main session: `implementation-verifier` hands its verification loop to `verification-runner`, and `implementation-plan-executor` its waves to `implementation-runner`, when the run recorded `orchestrator.options.delegation.mode: nested` at the freeze; each keeps its loop in the main session when the mode is `inline`. The runner dispatches the leaf agents itself, makes the loop's records and returns one result per dispatch; every continuation is a fresh dispatch from the files it left, and the engine's `runner-step` says which. A runner is always dispatched in the foreground.

**A companion agent** (e.g. `docs-operator`) preloads a skill that spawns no subagents through the `skills` frontmatter field and is invoked through the Task tool. A skill that spawns subagents runs in the main agent instead: in a companion each of its agents would sit a level deeper, against the host's depth limit.

## Copilot build compatibility

`platforms/copilot-cli/build.sh` transforms source into `dist/copilot/` (or the folder `--out` names) and `make validate` enforces: flat commands, no colons in command names, no picker marker or rich profile left in skills, no leftover `maister-<name>` form, every `/maister:<name>` naming a command or skill, every other `maister:<name>` naming an agent, no `maister-copilot` outside the 2.x install line, no `CLAUDE.md` references in skills, no `Explore` agent type (the build lowercases a dispatch's type to Copilot's `explore`), no Claude Code `/plugin` install command, no instructions path rewritten under a directory, the variant's hooks in Copilot's output shape, no Claude Code model alias in an agent (the build maps `haiku`; any other alias stops it, and a source agent names no model otherwise — `model: inherit` is refused), and no `--host=claude` left in the variant's prose (the build turns it into `--host=copilot`, and `` `model` and `effort` `` into `` `model` and `reasoning_effort` ``, so name the two call fields in that form). The build keeps `/maister:<name>` and `maister:<agent>` as written — the plugin is `maister` on both hosts — and turns any other `maister:<skill>` into the bare skill name — so write `/maister:` only where a user types it and `maister:<skill>` only where the Skill tool takes it. The build switches `lib/host.mjs` to `copilot`; code that must know its host reads `SHIPPED_HOST`, never the plugin's name. The build also gives each agent a Copilot tool allowlist without the agent tool (Copilot runs each subagent level under a session of its own, so no agent there dispatches one; `make validate` fails one that grants it), so **source agents declare no `tools:`** — the build refuses one that does. Write source so the substitutions (`AskUserQuestion` → `ask_user`) still read correctly. One further source rule follows from those greps: **no bare `maister:` YAML key in any `*.md`** (write the plugin name in prose instead). Prose calls the gate request's multi-choice key "the multi-choice flag" rather than spelling it. **Picker passages are marked, one marker to a line**: a passage that holds only for Claude Code's picker (option previews, fields the tool takes by name) sits between `<!-- rich-picker -->` and `<!-- /rich-picker -->`, and its replacement for Copilot's message-and-form picker (no previews; a page is a form of several properties, a multi-select an array property) inside a `<!-- plain-picker` … `-->` comment; the build drops the first, uncomments the second and turns `--picker=rich` into `--picker=plain`, so name a profile in prose as "the `rich` profile", never by its flag. **Host passages are marked the same way**: a passage that holds for one host only sits between `<!-- claude-code -->` and `<!-- /claude-code -->` (Claude Code's own) or inside a `<!-- copilot`, `<!-- codex`, `<!-- agy`, `<!-- opencode` or `<!-- omp` comment closed by `-->` on a line of its own; each build keeps its own host's comment uncommented and drops the others, so write the `<!-- opencode` and `<!-- omp` passages beside the Codex one wherever a Codex passage stands. The opencode build is `platforms/opencode/build.sh`; its rewrites stop the build when their source text is missing, so reword source text its rules match only together with the rule.

## Antigravity CLI build compatibility

`platforms/agy/build.sh` transforms source into `dist/agy/` (or the folder `--out` names), and `tests/agy-variant-lint.mjs` holds what that tree must hold. Its rules that source must keep:

- **Host passages.** A passage for one host sits between `<!-- claude-code` … `-->` or `<!-- copilot` … `-->`, or `<!-- codex` … `-->`, `<!-- agy` … `-->`, `<!-- opencode` … `-->` and `<!-- omp` … `-->`, one marker to a line and never nested. **Every group that holds a `claude-code` or `copilot` passage carries an `agy` passage too, beside its `codex` one**, so the Antigravity CLI build, which keeps only its own passages, never loses a sentence the other hosts keep. `make validate`'s agy lint checks the twin.
- **Source agents declare no `tools:`.** The build writes the six granted names on each agent, `invoke_subagent` added on the two runners and `manage_task` and `schedule` on the test suite runner (it waits on a background task by ending its turn, and a timer and the task's status are how it tells a hung suite), and refuses a source agent that declares its own `tools:` line.
- **Tool names in hook code.** A hook picks its tool by the host's matcher, not by comparing names. The exception is the Antigravity CLI: its hook branches also compare the call's `toolCall.name` with their tool (`ask_question` for the two question hooks, `run_command` and `manage_task` for the guard) and let any other call through, because that CLI's tool names are fixed.

## oh-my-pi build compatibility

`platforms/omp/build.sh` transforms source into `dist/omp/` (or the folder `--out` names), and `tests/omp-variant-lint.mjs` holds what that tree must hold. The build is experimental and not published. Its rules that source must keep:

- **Host passages.** Every group that holds a `claude-code` or `copilot` passage carries an `omp` passage too, since the build keeps only its own; the omp lint checks the twin. Write it in omp's words: the `ask` tool and its `{html}` form, whose answers come back as the option ids with no label map, hook or note; a `task` call by the agent's bare name and the `wait` that collects its reply.
- **Rewritten text.** Each prose rewrite matches source text and stops the build when it finds none, so reword a passage its rules match only together with the rule.

## Review checklist

- ✓ WHAT / WHEN / WHY, not step-by-step HOW
- ✓ Code examples ≤10 lines and conceptual
- ✓ Within length targets
- ✓ Nothing duplicated from a `SKILL.md` — referenced instead
- ✓ An experienced developer could implement from it
- ✓ Tool/framework agnostic where possible
- ✓ Every option a question offers opens with what sets it apart from the others (`plugins/maister/skills/workflow-engine/references/in-node-questions.md`, *Each option opens with what sets it apart*)
- ✓ No question text, why or option label says how to answer, names a file that is not itself what is decided, or uses a workflow word (same reference, *A question says what is decided*)
- ✓ A step that asks sorts its questions first: a fact is settled and recorded with what settles it, a product choice asked, a choice only in how the thing is built, which no standard or code decides, marked `addressee: technical` (same reference, *A fact is what no answer would change*)
- ✓ No step or agent is told to record a recommendation as a decision: a `by: run` item names what settles it, and a recommendation goes in `summary` or its artifact's TL;DR (same reference, *A recommendation settles nothing*)
