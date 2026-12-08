This file is part of `<plugin root>/skills/init/SKILL.md`, moved whole by the build; a relative path in it such as `references/<x>.md` is relative to `<plugin root>/skills/init/`.

## PHASE 5: Initialize Documentation Structure

**Invoke `docs-operator` subagent** through `invoke_subagent` (agent `docs-operator`, model and effort from `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=maister:docs-operator --host=agy`, run just before) with prompt — here and in Phase 7, `[check path]` is `<plugin root>/skills/docs-manager/scripts/docs-check.mjs`, the plugin root two levels above this skill's base directory, written as an absolute path. `[standards path]` is `<plugin root>/skills/docs-manager/docs/standards/`, the built-in standards, written the same way as an absolute path, or with `--standards-from` the `[resolved path]/.maister/docs/standards/` Phase 1 stored:

> "Initialize documentation structure. Standards selection: [folder names from Phase 4]. Standards source path: [standards path]. Copy each selected folder by name, whole, from that path, and no other, with the copy verb of standards.mjs beside the check, never a shell copy. Do NOT copy project templates — only create the project/ directory. Project documentation will be generated in Phase 6 with real content from project analysis. Write one INDEX.md section per copied folder and none for a folder that was not copied. Check: [check path]."

Wait for docs-operator to complete, then continue with Steps 2 and 3 and go on to Phase 6.

**Step 2 — Scaffold project config** (directly — not via docs-operator). `.maister/config.yml` is where a project toggles output and chooses its subagents' models. The blocks below are the normative definition of the keys, their types and their defaults in this edition — write them verbatim, apart from the one `Explore` line the size rule picks.

- **No `.maister/config.yml`**: create it (Write tool) with the output keys and then the `subagents` block.
- **A `config.yml` with no top-level `subagents:` key** (a line beginning `subagents:`; a commented one does not count): append the `subagents` block at the end of the file, after one blank line, and change no other line of it.
- **A `config.yml` that has a `subagents:` key**: leave the file as it is.

```yaml
# Maister project configuration.
# html_output — generate the operator dashboard (dashboard.html + dashboard-data.js,
# auto-opened in your browser) and the document pages the engine draws from the
# markdown (.html twins of spec, implementation plan, verification, and
# research/design outputs). Set to false for
# markdown-only runs. Markdown artifacts, their TL;DR summary blocks, and
# orchestrator-state.yml are produced regardless. Default: true.
html_output: true

# mockup_format — how UI mockups are rendered when a workflow generates them
# (development's ui-mockups node, product-design's sketches and screens nodes, or /maister:mockup-studio).
# A mockup turn reads it when no format is passed.
#   html  (default): HTML pages and a version gallery page, written as .html files to open.
#   ascii          : terminal ASCII mockups via the ascii-mockup-generator agent (no Node/browser needed).
# Only html or ascii: a written scope is asked for per turn with `format: scope`, never set here.
# Auto-falls back to ascii when Node.js is unavailable. Default: html.
mockup_format: html
```

The `subagents` block holds maister's built-in values, written out so the team sees and edits what applies:

```yaml
# subagents — which model and effort maister's subagents run on, per host. These are
# maister's built-in values; an agent no entry names runs on your session's model.
# A run freezes this block when it starts, so an edit applies to the next run.
subagents:
  tiers:                       # the ladder; a task group's planner tier picks a rung
    light:    { claude: haiku,  copilot: claude-haiku-5.5,  codex: gpt-6-luna,    agy: flash_lite, opencode: inherit, effort: high }
    standard: { claude: sonnet, copilot: claude-sonnet-5.5, codex: gpt-6.2-sol,   agy: flash,      opencode: inherit }
    deep:     { claude: opus,   copilot: claude-opus-5.5,   codex: gpt-6.2-astra, agy: pro,        opencode: inherit, premium: true }  # Copilot bills it 15x
  agents:
    Explore: { tier: light }   # the codebase scouts maister starts
    project-analyzer: { tier: light }
    # the docs operator and the standards scans: standard on Copilot, your session's model on every other host
    docs-operator: { tier: { claude: inherit, copilot: standard, codex: inherit, agy: inherit } }
    standards-scanner: { tier: { claude: inherit, copilot: standard, codex: inherit, agy: inherit } }
    task-classifier: { tier: light }
    test-suite-runner: { tier: light }
    html-companion-writer: { tier: light }
    question-reader: { tier: light }
    # the reviewers: deep on Claude Code, Codex and agy, standard on Copilot, which bills its deep model 15x;
    # your session's model on opencode
    spec-conformance-review: { tier: { claude: deep, copilot: standard, codex: deep, agy: deep } }
    code-risk-review: { tier: { claude: deep, copilot: standard, codex: deep, agy: deep } }
    simplicity-review: { tier: { claude: deep, copilot: standard, codex: deep, agy: deep } }
    spec-auditor: { tier: { claude: deep, copilot: standard, codex: deep, agy: deep } }
    task-group-implementer:
      choose: by-plan-tier     # each task group on the cheapest model for its planner tier
      allowed: [light, standard, deep]
      unassessed: standard     # a group the plan gives no tier
      ceiling:                 # a failed group is retried once a rung up, never past this
        claude: deep
        copilot: standard      # Copilot bills its deep model 15x
        codex: deep
        agy: deep
      # budget: { deep: 3 }    # cap the groups a run sends to a rung: a fourth deep group asks first
  workflows:                   # the verification fix loops' fixes run on your session's model
    development: { nodes: { verification: { agents: { task-group-implementer: { model: inherit } } } } }
    performance: { nodes: { verification: { agents: { task-group-implementer: { model: inherit } } } } }
    migration: { nodes: { issue-resolution: { agents: { task-group-implementer: { model: inherit } } } } }
    # research:                # entries for one workflow only
    #   agents: { information-gatherer: { preset: scout } }
  # presets:                   # named model + effort pairs to pin an agent to
  #   scout: { claude: haiku, copilot: gpt-6-luna, codex: gpt-6-luna, agy: flash_lite, opencode: inherit, effort: low }
  # default: { tier: standard }  # every agent no entry names, here or in maister's own table
# Copilot cells are model ids as /model lists them; Claude cells are haiku, sonnet, opus or fable;
# Codex cells are model ids; agy cells are flash_lite, flash or pro; opencode cells are
# provider/model, with an optional #variant, and every rung is inherit there until you set one;
# inherit, in a cell or as an entry's model, is your session's model.
# effort is low, medium, high, xhigh or max; inherit sends none. An entry's own effort beats its rung's.
# agy and opencode take no effort: there a call carries the model alone.
```

**The size rule.** `LARGE_CODEBASE_FILES = 2000`. Count the project's files: in a git repository, the files `git ls-files` lists outside `.maister/`; outside one, every file under the project root, skipping `node_modules`, `vendor`, `dist`, `build` and every directory whose name starts with a dot. When the count is above `LARGE_CODEBASE_FILES`, write the `Explore` line as

```yaml
    Explore: { tier: standard, effort: high }  # over 2000 files: a codebase this size needs a stronger scout
```

with `LARGE_CODEBASE_FILES`'s value as the number in the comment. Otherwise write the block as it stands. The count and the choice go in Phase 7's summary.

**Step 3 — Write the project profile.** The `project:` key of `.maister/config.yml` says what the project is, so the reviewers check what applies to it — no health endpoint or rate limits for a CLI, no down-migrations without a data store. Fill its fields from Phase 2's analysis, with Phase 3's corrections applied (the update path fills in only the fields an existing block lacks, UPDATE PATH Step 3):

| Field | From |
|---|---|
| `kind` | the project type and entry points: `web-app`, `service`, `daemon`, `cli`, `library`, `plugin`, `desktop`, `mobile`, `data-pipeline` or `infra` |
| `runtime` | the main language and its version, as free text (`"node 20"`) |
| `deploy` | the infrastructure found: `none`, `local`, `container`, `kubernetes`, `serverless`, `package-registry` or `app-store` |
| `exposure` | who reaches its entry points: `local`, `internal` or `public` |
| `data` | the stores it writes (`[postgres, files]`); `[]` for none |
| `scale` | who uses it, from what the code shows — per-user accounts or sessions, tenant or organisation keys on its data — or the user's answer: `single-user`, `team` or `multi-tenant` |
| `ui` | `none`, `web`, `tui` or `native` |

Leave out any field the analysis or a correction does not settle; a guess is worse than a gap, because a field rules checks out. `deploy`, `exposure` and `scale` are settled only by something found — a deploy configuration, a container or infrastructure file, a bind address, a public route, accounts or tenant keys in the data model — or by the user's answer; finding nothing settles nothing, so `none`, `local` or `single-user` is never written for lack of evidence, and the team context, which says who builds the project, never settles `scale`. A field Step 1 named as not found stays out unless a correction settled it, as that question told the user. The fields are the object Phase 4 built; write it as it stands, never built again. Write the fields as one JSON object, with the file tool, to `.maister/.project-profile.json` beside `config.yml`, and hand it to the workflow engine's `project-profile` verb, from the project root: `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs project-profile --patch-file=.maister/.project-profile.json`. The file carries the JSON so no shell has to quote it — PowerShell and cmd.exe have no here-string — and the verb deletes it once the block is written; a refusal keeps it, to correct and send again. It writes the block only when `config.yml` has no top-level `project:` key — appended after one blank line, every other line unchanged — and leaves an existing key alone; a field left out, or one with a value it does not take, is written commented out with the values it takes, the latter with a `warning:` line. Its JSON reply says what it did (`action`: `created`, `appended` or `kept`) and the block it wrote; keep both for Phase 7's summary.

---
