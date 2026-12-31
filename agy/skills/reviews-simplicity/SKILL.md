---
name: reviews-simplicity
description: Check a change for complexity the project does not need — needless abstraction, infrastructure beyond its scale, configuration sprawl and developer friction
---

**Dispatch on this host.** An agent is one `invoke_subagent` call:
- `TypeName`: the agent's name without the `maister:` prefix (`Explore` is the CLI's built-in `research`);
- `Role`: a few words naming the job;
- `Model`: the model the `dispatch-model` line printed for it, left off when printed `omit` (the call takes no effort);
- `Prompt`: its first line is `Maister plugin root: <the plugin root's absolute path>`, then the prompt.

The call returns at once; the agent's result comes back as its message. End your turn and wait for it, for every agent you started, before any step that reads what it writes. A notice that an agent went idle is not its result: ask it for its result with `send_message` and wait again.

An agent named here is always dispatched, never its work done in the session.

**ACTION REQUIRED**: This skill delegates to a subagent. Invoke the simplicity-review subagent through `invoke_subagent` NOW. Do not read files, explore code, or execute workflow steps yourself — beyond the quick target lookup below when no target is given.

You are running a simplicity review (needless abstraction, infrastructure beyond the project's scale, configuration sprawl, indirection and developer friction) using the `simplicity-review` subagent, on its own and without a review brief.

## Parse User Request

**The target**, from the user's request:
- A task directory under `.maister/tasks/`: review that task's change; its spec, plan and work log are the documents.
- A base commit or branch: review the working tree against it.
- Nothing given: ask once with generated targets — look them up first with `git status --short` and the newest folder under `.maister/tasks/`, nothing more. "What should the review cover?": "The current uncommitted changes (Recommended)" (only when `git status` shows some; otherwise the latest task is recommended), "The latest task: <task name>", "This branch against the default branch". A typed path or commit is the Other answer.

## Your Instructions

First run `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=maister:simplicity-review --host=agy` and give the call the model and effort it prints, leaving out a field printed as `omit`; a field the host refuses is dropped and the call sent again, with one line in your reply saying so.

```
Call `invoke_subagent` with the `Model` `dispatch-model --host=agy` printed (left off when printed `omit`):
  TypeName: "simplicity-review"
  Role: "simplicity-review"
  Prompt: |
    Maister plugin root: <plugin root>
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
