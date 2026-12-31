---
name: maister:reviews-spec
description: Check that a change obeys its spec, clarifications and recorded decisions — who may do what, what must never happen, each requirement and story, and the work log's claims
---

**ACTION REQUIRED**: This command delegates to a subagent. Invoke the spec-conformance-review subagent through the `subagent` tool NOW. Do not read files, explore code, or execute workflow steps yourself — beyond the quick target lookup below when no target is given.

You are running a spec conformance review (the rules the spec, the clarifications and the recorded decisions set, each requirement and story, the claims in the work log and the docs the change made false) using the `spec-conformance-review` subagent, on its own and without a review brief.

## Parse User Request

**The target**, from the user's request:
- A task directory under `.maister/tasks/`: review that task's change; its spec, plan and work log are the documents.
- A base commit or branch: review the working tree against it.
- Nothing given: ask once with generated targets — look them up first with `git status --short` and the newest folder under `.maister/tasks/`, nothing more. "What should the review cover?": "The current uncommitted changes (Recommended)" (only when `git status` shows some; otherwise the latest task is recommended), "The latest task: <task name>", "This branch against the default branch". A typed path or commit is the Other answer.

This review needs a spec: with no task directory, say so and stop rather than dispatching.

## Your Instructions

First run `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=maister:spec-conformance-review --host=opencode` and give the call the model and effort it prints, leaving out a field printed as `omit`; a field the host refuses is dropped and the call sent again, with one line in your reply saying so.

```
Call the `subagent` tool with agent `general` and the `model` that `dispatch-model --host=opencode` printed, left off when it prints none; then end the turn: the reply arrives as a later message:
  agent: "general"
  description: "Spec conformance review"
  prompt: |
    Read the agent definition at <plugin root>/agents/spec-conformance-review.md and act as that agent.
    Review without a brief.
    Target: [the task directory, the base commit or branch, or the uncommitted changes]
    task_path: [the task directory, when there is one]
    report_path: [the task directory's verification/spec-conformance-review.md, else .maister/reviews/spec-conformance-review.md]
    contract: [the absolute path of <plugin root>/skills/implementation-verifier/references/review-findings.md, the format of the findings file]
```

**Wait for the subagent to complete**, then relay its summary: the report path and the counts by severity.

## Notes

- Analysis only: no code is modified.
- The same reviewer runs inside verification, where the workflow hands it a review brief; this command runs it on its own.
