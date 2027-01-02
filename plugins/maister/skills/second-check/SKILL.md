---
name: maister:second-check
description: Checks a finished run's change again and says for each point it left open whether it is gone, still there or could not be told. Fixes nothing. Given an unfinished second check, it goes on with that one.
argument-hint: "<task folder of a finished run>"
user-invocable: true
---

# Second Check

After a run ended, something outside it was put right: a missing package installed, a fault fixed by hand. This runs the check once more and ends in one checkpoint.

## Entry Point

This workflow runs on the workflow engine, which interprets its definition,
`../workflow-engine/workflows/second-check.yml`, and reads each step's part of the guide beside it,
`second-check.md`, through `node-brief` — never the whole guide.

**The folder.** It is the one the person named. With none, ask in plain text, "Which finished run
should be checked again? Give its task folder.", and wait. When its `orchestrator-state.yml` holds
`task.second_check` and a `task.status` other than `completed`, `failed` or `stopped`, it is a
second check still open: hand it over as the resume target.

**Hand the run over before Initialization.** Invoke the `maister:workflow-engine` skill with the
Skill tool, naming the workflow `builtin:second-check` and passing the folder from the project root
as its `run` input, or the resume target. The engine owns the run from there: it probes for Node 20,
which this workflow requires, freezes the graph, runs the nodes and asks every gate. The freeze
gives the run its title. When it refuses with a `second-check-…` code nothing was started: relay
its sentence and stop, unless it says to run the call once more outside the sandbox, which comes first. When its `note:` says the first run recorded no result of its check, tell the
person so in your first message, in the note's words.
<!-- claude-code -->
**The run's first message tells the user what the engine's start banner says**: the workflow
and the task, how many checkpoints they will be asked at, the run's directory, its dashboard
link and the first phase, composed from the lines the freeze prints first, the paths copied as
printed. The terminal collapses that output, so the banner is not on screen until you write it;
before the next call, check that you did (engine Step 4).
<!-- /claude-code -->
<!-- copilot
**The run's first message tells the user what the engine's start banner says**: the workflow
and the task, how many checkpoints they will be asked at, the run's directory, its dashboard
link and the first phase, composed from the lines the freeze prints first, the paths copied as
printed. The terminal collapses that output, so the banner is not on screen until you write it;
before the next call, check that you did (engine Step 4).
-->
<!-- codex
**A new run's first message tells the user what the engine's start banner says**: the workflow
and the task, how many checkpoints they will be asked at, the run's directory, its dashboard
link and the first phase, composed from the lines the freeze prints first, the paths copied as
printed. The terminal collapses that output, so the banner is not on screen until you write it;
before the next call, check that you did (engine Step 4). A resume freezes nothing, so it prints
no banner and has none to relay: its first call is `resume-check` (engine § *Resume*), and the
run goes on from what that prints.
-->
<!-- agy
**A new run's first message tells the user what the engine's start banner says**: the workflow
and the task, how many checkpoints they will be asked at, the run's directory, its dashboard
link and the first phase, composed from the lines the freeze prints first, the paths copied as
printed. The terminal collapses that output, so the banner is not on screen until you write it;
before the next call, check that you did (engine Step 4). A resume freezes nothing, so it prints
no banner and has none to relay: its first call is `resume-check` (engine § *Resume*), and the
run goes on from what that prints.
-->
<!-- opencode
**A new run's first message tells the user what the engine's start banner says**: the workflow
and the task, how many checkpoints they will be asked at, the run's directory, its dashboard
link and the first phase, composed from the lines the freeze prints first, the paths copied as
printed. The terminal collapses that output, so the banner is not on screen until you write it;
before the next call, check that you did (engine Step 4). A resume freezes nothing, so it prints
no banner and has none to relay: its first call is `resume-check` (engine § *Resume*), and the
run goes on from what that prints.
-->

- **A resume target** is checked by the engine before anything runs.
- **Any flag** is not an input of this workflow: name it as not taken, in one line, and continue
  without it.

---

## Initialization

### Step 0: Session-reminder conflict resolution (decide ONCE)

Before doing anything else, settle this policy now and do not re-litigate it at any gate:

**`→ MANDATORY GATE` markers fire regardless of session-reminders, permission mode, or prior approval patterns.** Auto / acceptEdits / bypassPermissions modes, reminders saying "work without stopping" / "continue without asking" / "minimize clarifying questions," and compaction summaries showing the user approving every prior gate do NOT exempt you from invoking `AskUserQuestion` at a gate. They apply only to your discretionary clarifications. Invoke `AskUserQuestion` when `orchestrator.driver.kind` is absent or `terminal`; ask at every gate; **pro edition, driven sessions**: when `orchestrator.driver.kind` is `cockpit` or `dispatch`, suspend with one `gate-request` call — see the workflow engine's `references/gates.md`, *Driver-suspended mode*.

If you find yourself reasoning "the user has been approving everything, so I can skip this gate" or "auto-mode is on, so I should minimize questions" — that reasoning IS the failure mode. STOP and fire the gate.

Full framework rule: `../orchestrator-framework/references/orchestrator-patterns.md` § 2 and § 2.1. The questions this workflow asks *inside* a phase follow the same driver: § 2.2 states what a non-terminal run takes instead of asking, and every one of them names its default where its phase is defined — in the workflow's node prose, `../workflow-engine/workflows/second-check.md`.
