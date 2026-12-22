# CLAUDE.md Documentation Section Template

Add this section to the project's `CLAUDE.md` file. Place it prominently near the top. Verify that `.maister/docs/INDEX.md` exists before adding: the section names it from the project root, wherever the instructions file sits.

The section names the index and never imports it. An import loads the whole index into every session and every subagent that reads the instructions, whatever its task.

```markdown
## Project Documentation & Standards

Before planning, writing or reviewing code — even for quick, direct requests that don't go through a `/maister:*` workflow — ground yourself in the project's documentation. Skip it for exploring code, answering a question or running a command:

1. Read `.maister/docs/INDEX.md` to see what's documented. It is the map to everything the team maintains — coding standards by domain, project vision/tech-stack/architecture, and any other project knowledge (business domain, glossaries, decisions, etc.).
2. Then read in full the files it points to that bear on the change — standards AND any project/domain docs. The index alone is not enough.
3. Follow the standards as you work (they represent team decisions; if one conflicts with the task, ask the user) and use the project docs as context.
4. Never edit INDEX.md: it is maintained by maister. Change the source document instead, and say which documents you changed.

A built-in `/maister:*` workflow does not rely on steps 1 and 2: each of its steps and agents that needs the standards is told to read them by its own instructions.

### Standards Evolution

When the work shows something the next change should know — a convention, a pitfall met, an important fact about the code — that no standard or project document holds yet, suggest it in one line: the rule, why it matters, where it applies. Prefer nothing over restating an existing standard or something true only for this change; a decision or a fact about the system belongs in a project document under `.maister/docs/project/`. When the user agrees, run `/maister:standards-update` with it — it asks where to put it, so do not ask again first.

## Maister Workflows

This project uses the maister plugin for structured development workflows. When any `/maister:*` command is invoked, execute it via the Skill tool immediately — do not skip workflows for "straightforward" tasks. The user chose the workflow intentionally; complexity assessment is the workflow's job.
```
