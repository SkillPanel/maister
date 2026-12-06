---
name: init
description: Initialize Maister framework with intelligent project analysis and documentation generation
argument-hint: "[--standards-from=PATH]"
---

**Questions on this host.** The Antigravity CLI's question tool, `ask_question`, takes `{questions: [{question, options: [<label>, …], is_multi_select}]}`: each option is a plain label, its description written in the question text as a `- <label>: <description>` line, and a multi-select is asked natively, `is_multi_select` true. The recommended option comes first, its label ending ` (Recommended)`; the CLI adds Write-in, for the person's own words, itself, so no option is Other. Where this file asks otherwise, ask this way: a form's properties are the call's questions, and a free-text answer is asked as typed text after the call, and the turn ends. A call the engine prints is passed whole, as printed. An answer of `User Skipped`, or none, is no answer: ask again through the engine. In print mode nobody can answer: stop and say so.

**Dispatch on this host.** An agent is one `invoke_subagent` call:
- `TypeName`: the agent's name without the `maister:` prefix (`Explore` is the CLI's built-in `research`);
- `Role`: a few words naming the job;
- `Model`: the model the `dispatch-model` line printed for it, left off when printed `omit` (the call takes no effort);
- `Prompt`: its first line is `Maister plugin root: <the plugin root's absolute path>`, then the prompt.

The call returns at once; the agent's result comes back as its message. End your turn and wait for it, for every agent you started, before any step that reads what it writes. A notice that an agent went idle is not its result: ask it for its result with `send_message` and wait again.

An agent named here is always dispatched, never its work done in the session.

# Initialize Maister Framework

Initialize `.maister/docs/` with intelligent project analysis and meaningful documentation generation based on actual codebase inspection.

**NOTE**: This skill invokes other skills and subagents at specific phases. Use `invoke_subagent` with `TypeName: docs-operator` for all docs-manager operations, and with `TypeName: project-analyzer` for project analysis. Read and follow a skill's `SKILL.md` only for standards-discover (Phase 8, the last phase) and, on the update path, standards-update's built-in mode (its last step). An agent started with `invoke_subagent` returns control to this skill after completion; a skill you read and follow does not.

## Phase Configuration

| Phase | Subject | activeForm |
|-------|---------|------------|
| 1 | Pre-flight checks | Running pre-flight checks |
| 2 | Analyze project codebase | Analyzing project codebase |
| 3 | Confirm findings & gather context | Gathering project context |
| 4 | Select standards to initialize | Selecting standards |
| 5 | Initialize documentation structure | Initializing documentation |
| 6 | Generate project documentation | Generating project documentation |
| 7 | Validate | Validating initialization |
| 8 | Discover coding standards | Discovering coding standards |

**Task Tracking**: Before Phase 1, use `TaskCreate` for all phases (pending), then set sequential dependencies with `TaskUpdate addBlockedBy`. At each phase: `TaskUpdate` to `in_progress` → execute → `TaskUpdate` to `completed`. If skipped, mark skipped phases as `completed` with `metadata: {skipped: true}`. On the update path, Phases 2–8 are skipped and its six steps are tracked the same way instead.

---

## PHASE 1: Pre-flight Checks

**If `--standards-from=PATH` is provided:**
1. Resolve the path (absolute or relative to current working directory)
2. Check if `PATH/.maister/docs/standards/` exists. If not, inform the user and stop — the specified project doesn't have maister standards initialized.
3. Store the resolved standards source path for use in Phases 4 and 5.

Check if `.maister/` directory already exists.

**If exists**, use ask_question — "Maister is already set up here. What now?":
- "Update the docs, keep my edits (Recommended)": follow the UPDATE PATH below — survey what is out of date, ask once, change only what is chosen; the standards and the team's own edits stay
- "Start over: the old docs move to `.maister.backup-<date>/`": move `.maister/` to `.maister.backup-$(date +%Y%m%d-%H%M%S)/` with the Bash tool, then continue with PHASE 2. The docs-operator is told the re-initialization is decided, so it does not ask again

Leaving without changes is the Other answer: stop.

---

## PHASE 2: Project Analysis

Invoke `project-analyzer` subagent through `invoke_subagent`, with the model and effort `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=maister:project-analyzer --host=agy` prints just before (`../workflow-engine/references/verbs.md` § *Model and effort on every agent call*; each `docs-operator` call below runs it the same way, with `--agent=maister:docs-operator`).

**The analyzer runs whatever the project's size.** The analysis is its work: never inspect the codebase in its place, and a small, simple or familiar project is no reason to. Phase 3's confirmation is built from its report, and the same holds for standards-discover's subagents in Phase 8.

Wait for completion. Store analysis results for use in Phases 3 and 6.

---

## PHASE 3: Confirm Findings & Gather Context

Every question here carries its own context — the findings go in the question, never in a message above it. Every question offers at least two real options — one option is nothing to choose, and Claude Code's question tool refuses it: a finding with nothing to choose is stated, never asked.

**Step 1 — Confirm the analysis.** One ask_question whose question lists what was detected, one line each: project type, language and framework, architecture, the main tech stack, anything the analyzer flagged as custom or low confidence, and the project profile fields (Phase 5 Step 3) the analysis could not settle, by what each asks ("Not found: where it deploys, who reaches it, who uses it"), so a correction can settle them. Options: "Looks right (Recommended)" and one to three generated corrections, drawn from what the analyzer was least sure of ("It's a monorepo, not a single app", "The backend is Fastify, not Express"). A free-text correction is the Other answer. Apply corrections before going on.

**Step 2 — Project context, one page.** One ask_question call with up to three questions:
- **Description**: drafted from the README and the analysis in one or two sentences, quoted in the question itself ("Describe the project as: '…'?"), with "Use this (Recommended)" and one generated alternative — a shorter wording, or one built on another reading of what the project is — its full text in the option's description; the user's own wording is the Other answer. When no real alternative exists, the description is not asked: Phase 7's summary states it, and the documents it lands in can be edited. The project name comes from the manifest or folder and is not asked.
- **Goals** (optional): one to three generated goals fitting a new, existing or legacy project, plus "Skip". The goal the analysis best supports comes first, marked "(Recommended)", the question saying in a few words what it rests on.
- **Team context** (optional): generated options ("Solo project", "Small team", "Several teams") plus "Skip". The option the repository's history supports — the number of distinct commit authors — is marked "(Recommended)", the question naming that count; with no history to read, "Skip" is. It says who builds the project, never who uses it, so it settles no profile field.

Each question's default is its recommended option. "Skip" is offered on an optional question, never its default, unless it is the option recommended: a user who confirms the page as it stands takes what the analysis supports.
The page is one form of up to three properties, each `"type": "string"` — the question tool refuses a property without its type — and a choice of its options: `oneOf` entries of `const` (the option's id) and `title` (its label, "(Recommended)" on the recommended one), never a bare `enum` of labels — with `default` the recommended option's id.

**Step 3 — Which project documents.** ask_question — "Which project documents should be written? The tech stack is always included.":
- "Vision, roadmap, tech stack and architecture (Recommended)" — recommended for a standard, frontend-only or backend-only project
- "Tech stack only" — recommended instead for a monorepo or umbrella
- "Choose individually" — then a multi-select of Vision, Roadmap and Architecture, none marked recommended

Store selections for Phase 6.

---

## PHASE 4: Select Standards to Initialize

The standards come in groups, one folder each. Which groups fit the project is the resolver's answer, from its group table: this phase never keeps a list of its own.

**Step 1 — Build the profile.** Build now the object Phase 5 Step 3 writes: its fields, filled by Step 3's table and evidence rules from Phase 2's analysis with Phase 3's corrections applied. A field nothing settles is left out. This is the one profile: the resolver reads it here, and Step 3 writes it as it stands.

**Step 2 — Run the resolver.** From the project root, run `node <plugin root>/skills/docs-manager/scripts/standards.mjs groups`, the plugin root two levels above this skill's base directory, written as an absolute path, with:
- each profile field the resolver takes, as its flag: `--kind`, `--ui`, `--deploy`, and `--data` as a list (`--data=""` for `[]`); a field the profile leaves out gets no flag
- `--signals` with the ids the analyzer reported found, after Phase 3's corrections; only ids of its eight signals
- `--monorepo` when the analyzer's architecture type or a correction says monorepo or umbrella
- with `--standards-from`, `--standards-dir` set to the source path Phase 1 stored

Write every list value in double quotes (`--signals="native-mobile,database"`); bash, PowerShell and cmd.exe all read that the same way. Paths follow init's convention for its other commands, which is the engine's invocation rule: a path holding a space, such as a `--standards-from` source, goes in single quotes. Read its JSON output as printed, whole — never through grep, `Select-String` or another filter, whose flags differ by shell.

- **A refusal** (exit 1): correct the input its error names and run once more.
- **An internal failure** (exit 2): ask as *Error Handling Principles* asks for a failed tool, with the cause in the question: "Retry (Recommended)" or "Continue with manual input". The latter offers the nine groups, the folders of the built-in standards (`<plugin root>/skills/docs-manager/docs/standards/`), paged as "Choose individually" pages them, with no option marked recommended.

**Step 3 — The defaults.** The defaults are the `recommended` ids. With `--standards-from`, they are the recommended ids the source holds plus its `custom` folders, as the resolver's `present` list reports them, leaving out one marked `empty`, which holds no standards to copy. A recommended group held there only through pre-change files (`via: "pre-change"`) is taken as the folder holding them.

**Step 4 — One question.** Ask once with ask_question, the groups, their reasons and their source in the question, such as: "Start with these standards? Always: global and testing. Recommended: mobile (kind: mobile; expo in package.json), data (data: sqlite; a migrations folder). They come from \<the referenced project | Maister's built-in set\> and can be edited later." Each recommended group is named with its `reasons`: a profile field as `field: value`, a signal as the evidence the analyzer gave for it. With `--standards-from`, the question also names a recommended group the source lacks, and each source folder of its own. With `--standards-from`, global and testing are stated as always given only when the source holds them; one the source lacks is named as not held there, like any recommended group, and Phase 7 names it.
- "Use them (Recommended)": takes the defaults
- "Choose individually": offers every group except global and testing, plus the source's own folders, in multi-select questions of at most four options, as one page. Split the options evenly so every question holds two to four (nine as 3, 3, 3); past four questions, a further page follows in the same turn. Each option is labelled with the group's title, and its description says why it was or was not recommended: its reasons, or, for a group in `not_recommended`, that nothing in the profile or the analysis calls for it, or the `outranked` signal precedence set aside. A source folder of its own says it comes from the referenced project. No option is marked recommended. The first question of the first page also offers "None of these", described as no group beyond global and testing, and it counts among that question's two to four. Global and testing stay in the selection as the defaults hold them.

An empty selection is an answer: every question left blank, or "None of these", means no group beyond global and testing. Take it as given and go on to Phase 5; never ask again in prose. "None of these" chosen beside a group leaves the group chosen.

A group of the project's own is the Other answer: its name joins the selection, and Phase 5 creates its folder.
A page is one form of up to four properties, one per question, each `"type": "array"` — the question tool refuses a property without its type — whose items are a choice of its options: `anyOf` entries of `const` (the folder name) and `title` (the group's title), none marked "(Recommended)", the first property's entries ending with `const` `none` and `title` "None of these" (`none` names no group); why each group was or was not recommended goes in the property's description, since the form shows titles only.

Nothing is written in this phase. Store the selection for Phase 5, and the groups the resolver recommended for Phase 7's summary.

---

## PHASE 5: Initialize Documentation Structure

This section is in its own file because this host loads at most 24,000 bytes of a skill: read `<plugin root>/skills/init/references/phase-5-initialize-documentation-structure.md` now and follow it as this section, then go on below.

## PHASE 6: Generate Project Documentation

**IMPORTANT**: Only generate docs selected in Phase 3.

Print the template of each selected doc type, all in one command from the project root: `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs reference`, the plugin root two levels above this skill's base directory, as an absolute path, with one `--at` per template below. Never open the files with the read tool: they sit outside the project, and a host may stop the run to ask before that read.
- Vision selected → `--at="skills/init/references/vision-templates.md"`, select template by project type (new/existing/legacy)
- Roadmap selected → `--at="skills/init/references/roadmap-templates.md"`, select template by project type
- Tech Stack (always) → `--at="skills/init/references/tech-stack-template.md"`
- Architecture selected → `--at="skills/init/references/architecture-template.md"`

Fill templates using:
- Analysis report data (tech stack, age, structure)
- User-provided context from Phase 3 (goals, users, requirements)
- Auto-detected project characteristics

Write each file to `.maister/docs/project/`.

---

## PHASE 7: Validate

**Step 1**: Invoke `docs-operator` subagent through `invoke_subagent` (agent `docs-operator`, model and effort from `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=maister:docs-operator --host=agy`, run just before) with prompt:

> "Refresh INDEX.md with the project documentation written in Phase 6 as changed. Check: [check path]. Then verify AGENTS.md is properly integrated with .maister/docs/ documentation."

Wait for docs-operator to complete, then immediately continue with Step 2.

**Step 2**: Display comprehensive summary. Include any failure docs-operator reported.
- Project analysis results (type, language, framework, architecture), and the project description as written when Phase 3 did not ask it
- Structure created (tree with check marks for created items)
- Documentation status (which docs generated, which standards initialized)
- Standards not copied: run the resolver again with Phase 4's flags plus `--chosen="<the selection Phase 5 copied>"` and read `not_copied` from its JSON output as printed, whole — never through grep, `Select-String` or another filter, whose flags differ by shell. It lists each group Phase 4 recommended that was not copied — deselected, or not held by the referenced project. Name exactly those, one line each with the command that adds it later, `/maister:standards-discover --scope=<group>`; a group Phase 4 never recommended is not named, nor any group the list does not hold, and the line is left out when `not_copied` is empty, as it is when every recommended group was copied
- Project config: whether `.maister/config.yml` was created, had the `subagents` block appended, or already held a `subagents` block and was left alone; the file count and the `Explore` tier it chose; and the `subagents` block written or appended, as written. Note that the block governs the agent calls maister makes; the explore agents a host's own plan mode starts are outside it
- Project profile: whether the `project:` block was written or appended, or an existing one was left alone; the block written, as written, with each field it left commented out and any `warning:` line, and a line asking the user to fill in those fields, since they decide which checks the reviewers apply; and that a run freezes the profile when it starts, so a correction reaches the next run
- Key findings (strengths, opportunities)
- Next steps:
  1. Review generated documentation
  2. Customize for your team
  3. Start development with `/maister:work`
  4. Keep the documents current; INDEX.md is refreshed for you, never edited by hand

---

## PHASE 8: Discover Coding Standards

Read `<plugin root>/skills/standards-discover/SKILL.md` and follow it (the skill `maister:standards-discover`) with `--scope=full` to automatically discover coding standards from the project's config files, source code patterns, documentation, and external sources.

> "Run standards discovery with --scope=full. This is being invoked as part of project initialization."

The standards-discover skill handles its own user interaction (presenting findings by confidence tier, asking for approval, and asking which rule holds wherever a finding contradicts a starter standard Phase 5 copied). Let it run its full workflow — this is the last phase of init, so context handoff is fine here.

After completion, display a brief summary of how many findings were discovered and applied — the counts standards discovery closed with, as it gave them, never a recount — and name every contradiction with a starter standard: the rule that now holds for each settled one, and both rules with their files for each one left unsettled.
---

## UPDATE PATH: Bring an Existing Setup Up to Date

This section is in its own file because this host loads at most 24,000 bytes of a skill: read `<plugin root>/skills/init/references/update-path-bring-an-existing-setup-up-to-date.md` now and follow it as this section, then go on below.

## Error Handling Principles

- If `.maister/docs/` creation fails: check permissions, suggest manual creation
- If project-analyzer or docs-operator fails: ask with the cause in the question — "\<What\> failed: \<cause\>. What now?" — "Retry (Recommended)" / "Continue with manual input". Two retries at most, then manual instructions
- docs-operator asks nothing: a choice it returns under `decisions_needed` is asked here, in the same form, and the operation is called again with the answer
- Never auto-rollback — always ask user before destructive actions
