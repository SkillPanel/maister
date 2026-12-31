---
name: reviews-simplicity
description: Check a change for complexity the project does not need — needless abstraction, infrastructure beyond its scale, configuration sprawl and developer friction
---

**ACTION REQUIRED**: This skill delegates to a subagent. Invoke the simplicity-review subagent through `spawn_agent` NOW. Do not read files, explore code, or execute workflow steps yourself — beyond the quick target lookup below when no target is given.

You are running a simplicity review (needless abstraction, infrastructure beyond the project's scale, configuration sprawl, indirection and developer friction) using the `simplicity-review` subagent, on its own and without a review brief.

## Parse User Request

**The target**, from the user's request:
- A task directory under `.maister/tasks/`: review that task's change; its spec, plan and work log are the documents.
- A base commit or branch: review the working tree against it.
- Nothing given: ask once with generated targets — look them up first with `git status --short` and the newest folder under `.maister/tasks/`, nothing more. "What should the review cover?": "The current uncommitted changes (Recommended)" (only when `git status` shows some; otherwise the latest task is recommended), "The latest task: <task name>", "This branch against the default branch". A typed path or commit is the Other answer.

## Your Instructions

First run `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=maister:simplicity-review --host=codex` and give the call the model and effort it prints, leaving out a field printed as `omit`; a field the host refuses is dropped and the call sent again, with one line in your reply saying so.

```
Call `spawn_agent` with no agent type, with the `model` and `reasoning_effort` that `dispatch-model --host=codex` printed (a field printed as `omit` left off):
  task_name: "simplicity_review"
  fork_turns: "none"
  message: |
    Read the agent definition at <plugin root>/agents/simplicity-review.md and act as that agent.
    Review without a brief.
    Target: [the task directory, the base commit or branch, or the uncommitted changes]
    task_path: [the task directory, when there is one]
    report_path: [the task directory's verification/simplicity-review.md, else .maister/reviews/simplicity-review.md]
    contract: [the absolute path of <plugin root>/skills/implementation-verifier/references/review-findings.md, the format of the findings file]
```

**Wait for the subagent to complete**, then relay its summary: the report path and the counts by severity.

## Notes

- Analysis only: no code is modified.
- The same reviewer runs inside verification, where the workflow hands it a review brief; this skill runs it on its own.
