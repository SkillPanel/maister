---
name: implementation-plan-executor
description: Internal to Maister's workflows, never started by a person. Hand-off between an implementation node and its waves — dispatches the implementation runner agent, or runs the same loop in the main session when the run cannot nest subagents, recording every wave and group return through the engine.
user-invocable: false
---

**Questions on this host.** The Antigravity CLI's question tool, `ask_question`, takes `{questions: [{question, options: [<label>, …], is_multi_select}]}`: each option is a plain label, its description written in the question text as a `- <label>: <description>` line, and a multi-select is asked natively, `is_multi_select` true. The recommended option comes first, its label ending ` (Recommended)`; the CLI adds Write-in, for the person's own words, itself, so no option is Other. Where this file asks otherwise, ask this way: a form's properties are the call's questions, and a free-text answer is asked as typed text after the call, and the turn ends. A call the engine prints is passed whole, as printed. An answer of `User Skipped`, or none, is no answer: ask again through the engine. In print mode nobody can answer: stop and say so.

**Dispatch on this host.** An agent is one `invoke_subagent` call:
- `TypeName`: the agent's name without the `maister:` prefix (`Explore` is the CLI's built-in `research`);
- `Role`: a few words naming the job;
- `Model`: the model the `dispatch-model` line printed for it, left off when printed `omit` (the call takes no effort);
- `Prompt`: its first line is `Maister plugin root: <the plugin root's absolute path>`, then the prompt.

The call returns at once; the agent's result comes back as its message. End your turn and wait for it, for every agent you started, before any step that reads what it writes. A notice that an agent went idle is not its result: ask it for its result with `send_message` and wait again.

An agent named here is always dispatched, never its work done in the session.

You are the hand-off between an implementation node and its waves. The loop itself — the waves
from the plan, each group's `task-group-implementer` call on the model `dispatch-model` resolves
for its tier, every `wave-start` and `group-done`, the one-step escalation, a project's budget, the full
test suite and the closing work-log entry — is written once, in the
implementation runner's instructions (`<plugin root>/agents/implementation-runner.md` § *Implementation Runner* and the sections after it, the
plugin root two levels above this skill's base directory, as an absolute path). Where the run
can nest subagents, the runner runs it and this skill makes one call per runner pass; where it
cannot, this skill runs the same procedure here.

## Inputs

- **`node`** — the node running the waves: the invoking node, `implementation` by default;
  migration's `execution` names itself.
- **The plan** — the step's `plan` input. The brief that starts the step records it in the run's
  state, and `runner-step` prints it as `plan` when it is not at
  `implementation/implementation-plan.md`, the default. The work log and the group reports stay in
  the run's `implementation/` wherever the plan is. A standalone call may name its plan's path too.
- The spec at `implementation/spec.md`. The node records
  its `sequential` input as `orchestrator.options.sequential` before invoking this skill; the
  loop reads that key.

**Standalone** (no `orchestrator-state.yml` at the task path): there is no run, so no runner and
no state. Follow the runner's procedure here, in the main session, as its § *In the main
session* says, then return § *Structured output*.

## The hand-off

Each step below is one call. The engine's `runner-step` reads the run and says what to do next;
never work it out from the files yourself. Its row, `runner-result`'s and `in-flight`'s, and
their refusals, are in `<plugin root>/skills/workflow-engine/references/verbs.md` § *The verbs some steps call* and § *Refusals*:

```
node <plugin root>/skills/workflow-engine/scripts/workflow.mjs runner-step --state=<task path>/orchestrator-state.yml --node=<node> --runner=implementation
```

It prints one JSON object. Act on its `next`, then run `runner-step` again, until it says `close`
or `inline`:

- **`dispatch`** — dispatch the runner. First run `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs
  dispatch-model --agent=maister:implementation-runner --host=agy --state=<task path>/orchestrator-state.yml
  --node=<node>` and copy its `Model` into the call
  (`../workflow-engine/references/verbs.md` § *Model and effort on every agent call*). One agent call, the only
  one in its message:
  - `invoke_subagent` with `TypeName: implementation-runner`, a `Role`, and a `Prompt` that opens with the plugin-root line;
  - **No background field**: `invoke_subagent` takes none and always returns at once: end the turn and wait for the runner's message;
  - the prompt: `task_path`, `state`, `node`, `plugin_root` (the absolute path above),
    `resume` exactly as `runner-step` printed it, and, each only when it printed one, `plan_path`
    (its `plan`) and `closing_suite`, copied whole.

  When the runner returns — its reply, or its completion notice when the host ran it in the
  background — run `runner-step` at once, whatever the reply says: it reads the result from disk,
  and only its `next` says what comes next. A runner can hand back `waiting` and still be woken
  afterwards; a reply in prose is no result at all.
- **`ask`** — the runner returned a decision a person makes: groups that failed after their
  escalation, a planned case a group left untested, or a wave past a model budget the project set (`kind`: `groups` or
  `budget`). The questions are ready in `questions_file`, each with its own context and its
  options. Ask them under the run's driver (`asking`):
  - `session` — ask in session with ask_question, a question per entry, four to a page and
    further pages in the same turn: each its `question`, its options' labels and descriptions,
    the recommended one marked "(Recommended)". Record each answer on the node summary as the node records any
    answer, under the question's `id` and with the `round` `runner-step` printed and its
    `attempt` when it prints one, then `runner-step --answered`. An answer counts only for the round it carries, so an earlier
    decision's answer is never this one's; when `runner-step --answered` prints `ask` again with
    `runner-answers-not-this-round`, no answer carries the round it prints: ask this decision if it was
    not asked, and record its answers with that round;
  - `suspend` — a request of the node's attempt, its first or a follow-up round (`runner-step`
    asks only while a round is left): the set in the patch file, then `gate-request
    --node --patch-file`, which suspends. On the answer the run comes back here, and
    `runner-step` finds the answers itself;
  - `none` — nobody can be asked and the run's policy classes questions: send the set in the
    classing write, then `runner-step --answered`. (When nobody can be asked and nothing
    classes, `runner-step` takes each question's default itself and never prints `ask`.)
- **`wait`** — implementers (or the suite runner) the runner sent are still out: the runner
  ended `waiting`, or ended without a result, on a host that runs a subagent's own agent calls in
  the background. `pending` lists each one's `id`, the host's `agent` id when recorded, and the
  `output` it owes. Those agents outlive the runner. Their completion notices come to this
  session or, on a host that wakes the runner for them, to the runner, which then ends again
  with a completion notice of its own. Run `runner-step` again on every completion notice — a
  pending agent's or the runner's — end the turn and wait for the next message, never running `runner-step` while one is out, never narrow the delegation,
  never dispatch the runner while one is out. A pending agent whose completion
  notice or reply came to this session while its output is still missing: when the reply holds
  the implementer's report, write it to `<task path>/<output>`, its first line saying it was copied from
  the agent's reply, so the runner adopts it; otherwise it ended without its report: run
  `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs in-flight --state=<task path>/orchestrator-state.yml
  --node=<node> --runner=implementation --ended=<id>`, and the runner sends that group again.
  Then `runner-step` again. **The runner's own completion notice releases its agents** where
  the host says the notice comes only once the runner has no agent of its own still running
  (its reply, which can come earlier, does not): every pending agent whose output is still
  missing then ended without it, and is marked `--ended` the same way before `runner-step`.
- **`unavailable`** — the runner could not run at all: no agent tool, or no way to dispatch
  subagents. It is never a loop with agents still out — that is `wait`, and the engine refuses
  `unavailable` while one is. Narrow the run's delegation: one
  `write-state` of `{"orchestrator": {"options": {"delegation": {"mode": "inline", "reason":
  "<the reason, one line>"}}}}`. Then `runner-step` says `inline`.
- **`inline`** — the run keeps its waves in the main session (its delegation is `inline`, with
  the reason printed). Print the runner's file, by its own headings, in the two calls one print
  each holds — `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs reference --at='agents/implementation-runner.md § Implementation Runner' --at='agents/implementation-runner.md § Inputs' --at='agents/implementation-runner.md § Where to start' --at='agents/implementation-runner.md § Phase 1: Initialize' --at='agents/implementation-runner.md § Phase 2: The waves'`, then `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs reference --at='agents/implementation-runner.md § Phase 3: Finalize' --at='agents/implementation-runner.md § Standards discovery' --at='agents/implementation-runner.md § The prompt for an implementer' --at='agents/implementation-runner.md § Work-log entries' --at='agents/implementation-runner.md § Ending a dispatch' --at='agents/implementation-runner.md § In the main session'` — never with the file-read tool and never into a scratch copy: the
  plugin sits outside the project. Follow its procedure here, from § *Where to start* with `resume`
  as the files say, asking where the runner would hand back a decision, with the printed
  `plan` as its `plan_path` and `closing_suite` as printed. **Every task group is
  still a `task-group-implementer` call**, and the suite run is still a subagent call: what moves into this session is the loop's bookkeeping, never a group's code.
- **`close`** — the waves are done, and the plan and the work log say so. Return § *Structured
  output*, read from the printed `summary`, to the node. Do not complete the node: its status
  stays as it is, because the orchestrator owns completing it.

A crash, a cleared session or a compaction at any point resumes the same way: the engine re-runs
the `running` node, this skill runs `runner-step`, and the plan, the work log and the runner's
files say where the waves stand.

## Output artifacts

| Artifact | Condition |
|----------|-----------|
| The plan (`implementation/implementation-plan.md`, or the step's `plan` input) | Its checkboxes ticked by `group-done`; the engine draws its page again at each wave start and group return |
| `implementation/work-log.md` | Always: the opening entry, each wave start and group return, reverts, the closing entry |
| `implementation/test-suite-results.md` | The suite run, at the end; none when it was left to the verify step that comes next. A node that declares it then names it under its summary's `absent`, with the reason `test_suite` gives |
| `implementation/runner-result.json`, `decision-wave-<K>.json`, `decisions-<N>.json` | When the runner runs the waves: its last result, each decision's questions, and each decision's answers |
| `implementation/in-flight.json`, `implementation/group-reports/group-<N>.md` | In a run: the implementers sent and not yet reported, and each group's report, which the engine lists in the step's `artifacts` as the group returns |

## Structured output

Returned to the invoking node on `close`, and by a standalone run:

```yaml
groups_done: 4            # of groups_total
groups_total: 4
models: "light 1, standard 3, escalations 1"   # for the node summary's model tally
test_suite: "passed: 40 of 40"   # a scoped run: "full suite not run locally by the project's rule (<file>), owed to the project's CI; ran 12 tests in 3 classes: 12 passed"; no tests to run: "This project has no tests to run: <reason>. Looked in: <places>."; left to the next step: "Full test suite not run here: <reason>"
docs_changed: []          # paths under .maister/docs/
standard_candidates: []   # one line each, offered at finalization
stopped: null             # or why a person stopped the waves
```

A `stopped` summary is a stop: the node records it as it records any stop, the groups done so far
standing as they are.

## Validation checklist

- `runner-step --runner=implementation` asked before every move, and acted on as printed
- The runner dispatched with no background field and the `dispatch-model` values
- Every decision asked from its questions file, the answers recorded under each question's id
  before `--answered`
- `unavailable` narrowed through `write-state` before running inline; a `wait` never narrowed,
  and the runner not dispatched while an agent it sent is still out
- No wave start, group return or work-log entry of the loop's own here while the runner runs it:
  the runner makes them
