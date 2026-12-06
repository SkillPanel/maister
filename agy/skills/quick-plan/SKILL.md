---
name: quick-plan
description: Enter planning mode with Maister standards enforcement
argument-hint: "[task description]"
---

**Questions on this host.** The Antigravity CLI's question tool, `ask_question`, takes `{questions: [{question, options: [<label>, …], is_multi_select}]}`: each option is a plain label, its description written in the question text as a `- <label>: <description>` line, and a multi-select is asked natively, `is_multi_select` true. The recommended option comes first, its label ending ` (Recommended)`; the CLI adds Write-in, for the person's own words, itself, so no option is Other. Where this file asks otherwise, ask this way: a form's properties are the call's questions, and a free-text answer is asked as typed text after the call, and the turn ends. A call the engine prints is passed whole, as printed. An answer of `User Skipped`, or none, is no answer: ask again through the engine. In print mode nobody can answer: stop and say so.

# Quick Plan — Plan Mode with Standards Enforcement

This works exactly like Claude Code's built-in plan mode, with one addition: the resulting plan must discover and enforce the project's coding standards from `.maister/docs/`.

## Workflow

1. **Get the task** — Use the argument if provided. If none, take it from the recent conversation (what was just discussed, an error, a request left open). Only when nothing there is inferable, ask in plain text — "What would you like to plan?" — and wait for the answer: with nothing to pick from it is not a question-tool call, which takes two options or more on Claude Code.

2. **Plan without editing** — This host has no plan-mode tool for you to enter. Explore the codebase, design the approach and write the plan without creating, editing or deleting any project file and without running a command that changes one. Then present the plan and ask for approval with `ask_question`; implement only after it is approved.

3. **Discover and enforce standards (the addition)** — Before planning, take the Standards Compliance Checklist reference — print it from the project root with `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs reference` and one `--at="skills/orchestrator-framework/references/standards-compliance-checklist.md § <section>"` for each of its sections — *Where the standards come from*, *Writing the checklist*, *When there are no standards* and *Verifying the checklist* — in one call (the plugin root two levels above this skill's base directory, as an absolute path), never with the read tool, since the plugin sits outside the project and a host may stop the run to ask before that read — and follow it while planning: it says where the standards come from and which files must be read, how to fold them into the plan and write its **`## Standards Compliance Checklist`**, and the note the plan carries when the project has no standards. This checklist is verified after implementation.

Do not ask for approval until the plan reflects the applicable standards and includes the Standards Compliance Checklist (or the "no standards found" note).

4. **After approval — implement and verify (mandatory)** — Once the plan is approved and you implement it, go through the `## Standards Compliance Checklist` and verify each item as the reference's *Verifying the checklist* says — mark pass/fail and report it. Address any failure before marking the task complete.

5. **Keep the docs index whole** — While implementing, never edit `.maister/docs/INDEX.md` or anything under `.maister/docs/standards/`, and no plan lists them as files to change; name every document you changed under `.maister/docs/` in your report. A convention worth keeping is suggested in one line for `/maister:standards-update`, never written into a standards file here.
