# Migration workflow — node prose

The node-by-node companion to `migration.yml`. The engine executes every
`direct:` node from the section below that carries its id, and hands the
per-node context in `with:` to whatever the node names.

## `intake`

**Does.** Validates the invocation and settles the HTML output option later
nodes read.

1. **Capture the clock** through the shell, not from context. Every timestamp
   written this turn uses that one value.
2. **Validate the type.** When the `type` input is present it must be one of
   `code`, `data`, `architecture` or `general`. On any other value **record this
   node `failed`**, naming those four in the failure, and the run ends
   `RUN-FAILED` with no further node run. A valid value is written to
   `migration_context.migration_type` and carried unchanged into the gap
   analysis.
3. **Create no task directory.** The freeze made it under the `migrations/`
   type directory, with its state file inside, and recorded
   `options.html_output` itself (engine Step 4).
4. **Make sure the user has seen the start banner** (engine Step 4). If your
   messages since the freeze do not name the workflow and task, the checkpoints,
   the directory and the dashboard link the engine opened, write them now, from the freeze's
   output, the paths copied as printed.
5. **Discover the project documentation** — from the documentation index under
   the project's docs directory, if one exists, extract every path in its
   project-documentation sections, predefined and operator-added alike, into
   `project_context.project_doc_paths`: a top-level key of the patch, never
   nested inside the orchestrator or context block.
   The recorded paths never include `INDEX.md` itself or any file under `standards/`: those reach every delegate through the index.

---

## `current-state-analysis`

**Does.** The description passed to the analyzer names what is being migrated
away from: the framework, the platform, the schema or the architecture in use
today, and the seams that hold it to the rest of the codebase. A description
naming only the target sends the explorers to code that does not exist yet.

After the skill returns, write the current system's description and its
technologies into `migration_context.current_system`, the step still running.
The write names each choice the analysis marks and the words to ask it in. Then
run the clarification round below.

**Asks.** One page of at most four tabs, one for each thing about the target
system or the constraints that the analysis could not settle, each stating what
the analysis found; ask nothing when it settled everything. **Never ask
here what the specification's assumptions page frames** — the scope boundaries,
the rollback expectations and downtime tolerance, the data specifics, the
dual-run requirements and the code or configuration to preserve are confirmed
there, after the gap analysis has proposed them. Before treating an answer as settled, apply the fact-or-choice test (engine `references/in-node-questions.md`, *A fact is what no answer would change*).

**With question sets** (clarification, rework, `clarifications`): asked through a driver, in this
node's first request.

**Without question sets** (`clarifications`): none is asked, and
the analysis's own answers stand. The file is written and
`migration_context.clarifications_resolved` set as for a run with nothing to
ask; what the analysis could not settle about scope, target system or
constraints is recorded in the file as unsettled rather than guessed at.

**Writes.** Save the answers to `analysis/clarifications.md`, then set
`migration_context.clarifications_resolved` to true — also when nothing was
asked. When nothing was asked, the file's first sentence says so in the reader's words: "You were asked nothing: the task and the code answer every question."

**Summary.** The entry carries the current system and
its technologies.

**Budget.** Expand the search patterns on the second attempt, and prompt the
operator for file paths when the second also comes back thin.

---

## `gap-analysis`

**Does.** The analyzer's five tasks, in order: define the target system from
the migration description; identify the gaps — features to migrate, APIs to
adapt, data to transform; classify the migration type as `code`, `data`,
`architecture` or `general`, **keeping a type the invocation supplied rather
than reclassifying it**; recommend a strategy (incremental, big-bang, dual-run
or phased); and research the target's breaking changes on the web when a
version upgrade is in scope.

**Writes.** The analyzer writes the target-state plan to the declared
`target_state` path, handed to it as its `output_path`.

Write the structured result to state before anything else:
`migration_context.migration_type` (the declared value, also kept there),
`migration_context.target_system` (`{description, technologies}`, the shape of
the current system), `migration_context.migration_strategy` (`{approach, phases}` — `approach`
exactly one of the four strategies, `phases` one string per phase in order),
`migration_context.risk_level` and `migration_context.breaking_changes`. The web research lands in
a top-level sibling of the context block, as `external_research.performed`,
`external_research.category`, `external_research.breaking_changes` and
`external_research.migration_guide_url` — with
none needed, `performed: false`, `category` null and `breaking_changes` `[]`.
Breaking changes found by reading the code go to
`migration_context.breaking_changes`, never into `external_research`.

**Summary.** A `headline` naming the recommended strategy and the risk level; a
`summary` of one labelled line each for the current system, the target system,
the migration type, the number of gaps, the strategy and the risk level; the
type as a `by: run` decision, its `rationale` what settles it: the invocation
supplied it, or the description or the code shows it. The strategy is a
recommendation, never a `decisions` item: it stays in the headline and
`summary`, and goes in `risks` as `open`, its `change` the strongest other
strategy ("Phased is the strategy taken if you continue", change: "take
dual-run instead"). The entry carries
the gap list, the strategy and the risk level.

**Re-run.** Keep the migration type unless the note changes it, and write the
structured result to state again.

**Budget.** Re-prompt for the target details on the second attempt, and ask the
operator when the second also comes back thin.

---

## `specification`

**Does.** Turns the gap list into a migration specification the planner can
break down, with the rollback procedure beside it, in two parts: Part A frames
the migration requirements inline (Asks below), and Part B hands them to the
specification-creator agent, whatever the migration's size, with the migration
task type, on the model and effort the brief's `delegates:` line prints; the
closing write lists it under `delegated`.

Hand the creator two things beyond `with:` and `prior-context`: the
requirements Part A wrote, `analysis/requirements.md`, and the migration facts
in state — `migration_context.current_system`, `target_system`, `risk_level`
and `breaking_changes` — which the specification names, never rediscovers.

**Asks.** Frame three to five assumptions from the gap analysis —
*"I assume X"* — covering the scope and its boundaries, the rollback
expectations and downtime tolerance, and the existing code or configuration to
preserve; the data specifics only when the gap analysis classified the
migration as `data`, the dual-run requirements only when it recommended
dual-run. Write every one to `analysis/requirements.md` as a stated
assumption; ask only those that are choices by the fact-or-choice test (engine
`references/in-node-questions.md`, *A fact is what no answer would change*) —
the approved gap analysis already settles the rest. Ask them as one question
listing each open assumption on its own line with what it rests on, offering
**"Accept all N as stated (Recommended)"** first, then "Go through them one by
one", one tab each, and More details. With none open, nothing is asked. An
assumption the approved gap analysis settles is a fact in every run (same
reference, *The sort is the same at every ask level*) and is never sent for
classing: in a run whose policy classes questions, only the open ones are
sent. `analysis/requirements.md`, and the
specification after it, mark each assumption confirmed by the person or a
stated assumption rather than settled fact.

**With question sets** (rework, `specification-requirements`): the open assumptions,
asked through a driver, in this node's first request; "Go through them one by one" would need a
round per assumption, so it is not offered.

**Without question sets** (`specification-requirements`): the
assumptions stand as framed, recorded as one `by: default` decision, and carried
into `analysis/requirements.md` and the specification as stated assumptions
rather than settled fact. The rollback expectations and the downtime tolerance
are named in this node's closing summary whatever else the round covered.

**Writes.** `analysis/requirements.md` is Part A's; the creator writes the
specification and the rollback plan. **The dual-run plan is not declared** —
write `analysis/dual-run-plan.md` only for a dual-run strategy, and list it on
this node's summary. Record `migration_context.rollback_plan_created` and
`migration_context.dual_run_configured` from what actually landed.

**Summary.** A `headline` naming the scope and the rollback approach; the scope
boundaries, the rollback approach, the rollback expectations and the downtime
tolerance in `summary`, whether or not Part A was answered; what the
specification settled as `by: run` decisions — the strategy stays on
`gap-analysis`; each breaking change shipped on purpose as a `tradeoff` risk,
and each assumption that could still be wrong as an `open` risk with its
`change`.

**Re-run.** The creator revises the specification and the rollback plan
together — the rollback plan follows any change to what it undoes; record the
two `migration_context` flags again.

**Budget.** Re-gather the requirements and regenerate the specification and the
rollback plan on the second attempt, with the gaps named in the context.

---

## `planning`

**Does.** Whatever the migration's size, the planner reads the specification,
the rollback plan and the migration type, and sequences the work so that each
group leaves the system in a state the rollback plan can still undo. Rollback
steps belong in the plan itself: when the agent returns, confirm that its
groups carry them, and re-invoke with the constraint named when they do not.

**Summary.** A `headline` that opens with "The plan" and says what it will move
and how that can be undone, since it is shown after "Done:" and nothing is moved yet, in
the reader's words, never how many parts it has; a `summary` of one labelled line each for how many task
groups it carries, the total number of steps and whether rollback steps are
included; the key dependencies between groups and the execution sequence as
`by: run` decisions.

**Re-run.** Keep a rollback step on every group.

**Budget.** Regenerate the plan on the second attempt with the migration
constraints named in the context.

---

## `execution`

**Does.** The only node that changes code; this node never edits the migrated
code itself.

Before invoking the skill, record the `sequential` input as
`orchestrator.options.sequential` — the executor reads that state key, not the
node input — as `false`, never `null`, when the operator did not supply it.
True runs one task group at a time instead of parallel waves.

**The waves run in the executor's hand-off**: it hands them to the
implementation runner when the run records `nested` delegation, and runs them
here otherwise. Either way this node asks only the decisions the waves hand
back — a group that failed after its escalation, a planned case left untested, a
wave past the model budget — and its summary comes from the summary the hand-off
returns. A summary whose `stopped` is set is a stop: record it as one.

After the skill returns, run the engine's `sync-plan` verb once,
`node <plugin root>/skills/workflow-engine/scripts/workflow.mjs sync-plan --plan=<task path>/implementation/implementation-plan.md`:
idempotent, it draws the plan's page again from the plan, so the page shows
every group's checkboxes as they stand.

**Summary.** A `headline` naming the steps completed, the test result and
whether the rollback is still ready; the steps completed, the files changed,
the incremental test results, the rollback readiness and the executor's model
tally in `summary`; each line of the closing entry's *Known open problems*, and
any other known issue, as an `open` risk with its `change` (the full suite left
to the project's CI by its own rule is a `followup`), and an item deferred on purpose as a
`followup` risk.

**Re-run.** The note asks for a change to the code the groups wrote. Make it
as one more task group: before invoking the skill, append to
`implementation/implementation-plan.md` a group `### Task Group R<n>: <the
change>`, `n` counting this step's re-runs. Its first step, `R<n>.1 Tests`,
names each case as a plain bullet: the situation, the action and the expected
result. When the note reports a fault, one case fails because of that fault.
When there is nothing to test, or no test can reach the fault, the step reads
`R<n>.1 No tests: <reason>; checked by <check>` instead. The steps of the
change follow, and the last one runs those tests or that check. Its
`**Dependencies:**`, `**Files to Modify:**`, `**Tier:**`, `**Serves:**` and
`**Acceptance Criteria:**` lines take the form the planner writes them in. The criteria speak of this group's own edits ("this
group changes only `<files>`"), never of the working tree against the last
commit: the earlier groups' work sits in that tree uncommitted. Never untick a
finished group: the waves continue from the plan's checkboxes, so only the new
group runs, then the closing entry. Ask again only what the note reopened or
added. Say in the summary what the change touched.

**Budget.** Fix a syntax error, an import or a failing test, and re-run. When
the last attempt has not cleared it, stop and ask rather than continue on a red
suite.

---

## `verification`

**Does.** Pass no style guide path; the engine draws the report's page. Invoke it
with `fixes: off`: it runs one verification cycle, through the verification
runner when the run records `nested` delegation and here otherwise, and fixes
nothing — the fix loop is `issue-resolution`'s.

Before invoking it, write `skip_test_suite` false as an `orchestrator.options`
key: a migration is verified against the suite, in the scope the project's rules
set. The reviews are not chosen:
the verifier always runs the three (spec conformance, code risk, simplicity).

After the verifier returns, run the four migration-specific checks:

1. **The old system still works**, when the strategy is dual-run.
2. **The rollback procedure**, tested non-destructively against the plan
   `specification` wrote.
3. **Data integrity**, for a data migration: the checksums, the row counts and
   the constraints the specification named.
4. **Performance benchmarks**, before and after, when the specification set any.

The verifier has already recorded `verification_context.last_status`, `suite_run` and
`issues_found`. Write each issue a check raised as a finding of
`verification/migration-checks-findings.json`, in the reviewers' findings
schema (print `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs reference --at='skills/implementation-verifier/references/review-findings.md § The findings file'`) with the
cycle the verifier ran; a data integrity issue takes `category:
data-integrity` and `fixable: false`. Then run `findings-merge --state=<state>`
(its row: the engine's `references/verbs.md` § *The verbs some steps call* § `findings-merge`) again, which records `verification_context.issues_found` itself, so the
issues keep their numbers in every later cycle. Then **declare
`issues_to_resolve`**: true when the
report carries an open issue the fix loop can fix or needs a decision on,
**or** any data integrity issue — never fixed here; `issue-resolution` owns
its halt.

**Writes.** `verification/compatibility-test-results.md` is this step's own,
always written after the verifier returns: each of the four checks recorded as
ran and passed, ran and failed, or not applicable.

**Summary.** A `headline` naming the verdict, the compatibility result and the
data integrity status; the verdict, the issue counts by severity, the
compatibility and rollback test results and the data integrity status in
`summary`. **Tag each blocker by what it is**: a critical issue still open is
an `open` risk with the fix as its `change`; a breaking change the
specification chose is a `tradeoff` risk; an issue that predates the migration
is a `followup` risk; each `carried_risks` entry of `verification/findings.json`, a reviewer's operational concern no issue hands the gate, is an `open` risk, its `title` the risk and its `suggestion` the `change`, unless a decision of this step settles it with a reason. **When the verdict failed and nothing in it is fixable,
add a `stop` risk** saying why. Unchecked work recommends no way on
(the engine's `references/gates.md` § *Before every gate — the gate brief*): each done-when line of the task the
verification could not confirm with evidence is an `open` risk naming it, and
`recommends` is `{option: null, reason}` saying how many; whether the suite ran
the gate reads from `verification_context.suite_run` itself.

**Re-run.** The gate's `revise-verification` sent the run back to verify again,
and its note says what to look at more closely or add. Verify the whole change
again with the note in hand, still with `fixes: off`, and write the report and
the compatibility results afresh. Ask again only what the note reopened or
added.

**Budget.** Fix the failing tests and re-run before asking how to proceed. **A
data integrity issue is never one of those attempts**: `issue-resolution` halts
on it.

---

## `issue-resolution`

**Does.** Runs the fix loop (`node <plugin root>/skills/workflow-engine/scripts/workflow.mjs reference --at='agents/verification-runner.md § The fix pass'` prints it) on the
verifier's issues, after showing the verdict, the counts by severity and the
report's path from the project root. Once the data integrity question below is
settled, invoke the verifier's hand-off (read `<plugin root>/skills/implementation-verifier/SKILL.md` and follow it, the skill `maister:implementation-verifier`) with `node: issue-resolution`, `fixes: on`,
`findings_file: verification/issue-resolution-findings.json`, `work_log: true`
and `hold: data-integrity`: it hands the fix passes and re-checks to the
verification runner when the run records `nested` delegation, and runs them
here otherwise, and this node asks only the decisions it hands back. It adds:
each fix is also logged in the work log; a change the user picks is applied,
logged and re-checked here, and the gate after this node can send it back with
a note;
and a data integrity issue is never fixed and never a finding (Asks below).

**Asks.** Write the issues still needing a person to
`verification/issue-resolution-findings.json`, each `id` the verifier's
`name`, and build the set with `finding-brief` for this node (its row: the engine's `references/verbs.md` § *The verbs some steps call* § `finding-brief`); compose the same
questions by hand only when it cannot use the file. At the stopping
point, recommend "One more round" under `verification-fix-loop` while the last
round made progress and a fixable warning or critical issue is open. Once there
is no progress, or nothing fixable is left, with a critical issue left,
recommend **"Stop here (Recommended): roll back with the plan's rollback
steps"** under `verification-go-on`, with the approval-class triage; with no
critical issue left, recommend "Continue as is" — under `verification-go-on`
with warnings open, under `verification-fix-loop` with only info. "Stop here"
writes a `stop` risk that opens with the issue and names the rollback plan
after it, with its path, `analysis/rollback-plan.md`.

A data integrity issue is neither fixable nor a finding question: it halts the
loop before anything else is asked, and is never fixed without the user or by
default. A change a driver gives for the whole set that asks to fix such an issue is not
applied: the issue stays `hold: data-integrity`, and this node says so in its summary. Under a terminal driver, ask one question naming the table, the check
that failed and by how much, offering **"Stop and roll back (Recommended)"** —
the run stops at the next checkpoint and the plan's rollback steps undo the
migration — then **"Continue anyway: I accept the data risk"**, its option id
`accept-risk`. The question's id is `issue-resolution-findings-<the issue's number>`, so
the acceptance is recorded for that issue, and it carries
`triage: {version: 1, class: approve}`. "Stop and roll
back" writes a `stop` risk as "Stop here" does;
the run never rolls anything back on its own. "Continue anyway" records the
issue as a `tradeoff` risk with that id in `accepted`, and the loop goes on. With question sets, the same
question goes through a driver, as a follow-up round when an earlier request
of this attempt already went out. Once the attempt's follow-up rounds are spent,
and under any other driver, there is nobody to ask:
**record this node `failed`**, and the run ends `RUN-FAILED` with the state
intact — never an automated repair applied to the user's data.

**With question sets** (rework, `issue-resolution-findings`): asked through a driver
as this node's first request in its attempt, with the verification report and
every fix so far written first; a later question of the attempt goes as a
follow-up round, and once the rounds are spent the default below is taken.

**Without question sets** (`issue-resolution-findings`): nothing is asked. An
issue the policy does not class stays open as an `open` risk; a classed one
takes the outcome the classing write gives it.

**With question sets** (`verification-fix-loop`): asked through a driver when
it recommends "One more round" (or only info is left), with the verification
report and every fix so far written first — after the finding questions, as a
follow-up round; once the attempt's rounds are spent, nothing is asked and the
loop ends as the `verification-go-on` line says.

**Without question sets** (`verification-fix-loop`): the loop runs
exactly as above — fixable, non-risky issues fixed and re-checked within the same
two re-checks — nothing is asked and no extra round is taken. Every issue that
needs a decision, and every risky fix, stays open as an `open` risk in this
node's summary, and the loop ends as the `verification-go-on` line says. An
issue still critical is **not** proceeded past: it is an `open` risk and a
`stop` risk (the engine's `references/gates.md` § *Before every gate — the gate brief*), which the gate brief shows at `resolution-approval` — where a person
answers.

**With question sets** (`verification-go-on`): the stopping question when its
recommended answer leaves the loop with a warning or critical issue open, asked
as the fix-loop question is — after the finding questions, as a follow-up
round. With a critical issue open it carries `triage: {version: 1, class: approve}`.

**Without question sets** (`verification-go-on`): nothing is asked, and a critical issue left reaches a person at `resolution-approval`. When nobody answers the stopping question — the attempt's rounds are spent, nobody can be asked, or its answer was recorded by default or by the run without the policy classing it — and a warning or critical issue is still open, the loop ends undecided: nothing is accepted on anybody's behalf, each open issue stays an `open` risk, the go-on choice is recorded as not taken, the summary recommends no way on (`recommends: {option: null, reason}`), and a critical issue left is a `stop` risk; with nothing above info open, it takes "Continue as is".

**Writes.** The canonical report carries the *final* post-fix
verdict before this node completes: recompile one still showing the pre-fix
state, never leave a side file to carry the truth.

**Summary.** A `headline` naming what was fixed, what is left and whether the
run recommends stopping; the issues found, fixed and remaining by severity in
`summary`; an accepted data risk as a `tradeoff` risk, and the `stop` risk when
the user chose to stop and roll back. When the loop ended undecided, the go-on
choice is recorded as not taken (the engine's `references/in-node-questions.md` § *Findings that need a decision*) and `recommends` is
`{option: null, reason}`; with a critical issue left, the `stop` risk names the
issue and the rollback plan, as "Stop here" does. Nothing rolls back
automatically: the `stop` risk is the rollback recommendation, and
`resolution-approval`'s stop option acts on it.

**Re-run.** The gate's `revise-resolution` sent the run back, and its note says
what to change. Hand the note to the verifier word for word, as its `note`: the
loop applies what it names as fixes the person chose, none asked about, a risky
one included, then re-checks. The one exception is a data integrity issue: a
note that asks to fix one is not applied, the issue stays held under
`hold: data-integrity`, and the summary says so. Ask again only what the note
reopened or added; an acceptance the person gave before the step was sent back
has ended with it, so a finding still open is asked about again, under
a new question id. Say in the summary what the note's fixes changed.

**Budget.** None: the loop's two re-checks are its limit, and re-driving a node
that halts on data integrity would re-run the thing it refused.

---

## `documentation`

**Does.** The guide covers the migration overview and its goals, the
prerequisites and the preparation steps, the step-by-step procedure, the
rollback procedure and the troubleshooting for the problems the verification
actually found.

Fetch the prior decisions with `prior-context --background`, not the plain
form: the guide stays consistent with the run's decisions and risks but never
carries them as a section.

**Writes.** The agent writes the guide to the declared `guide` path, handed to
it as its `output_path`.

**Budget.** On a failure, generate the guide as text only, without screenshots,
rather than leaving the run without one.

---

## `finalization`

**Does.** Writes no files of its own beyond the roadmap ticks and the run's
candidates file, and **always runs**.

1. **Inventory the outputs**: the current-state analysis, the clarifications,
   the target-state plan, the requirements, the specification, the rollback
   plan, the implementation plan, the work log, the verification report and the
   compatibility results. The migration guide is there only when the run was
   asked for one, and the dual-run plan only for a dual-run strategy — name each
   absent one as skipped rather than as missing, and every other absence as a
   defect. Take the inventory from disk, not from state: `run-complete` names a
   declared artifact or page that never reached it, and any path a summary lists
   beyond the declarations is checked too (the engine's *Recording an outcome*).
2. **Present the executive summary**: what was migrated and to what, the
   strategy used, the verification verdict with any issues left open, whether
   the rollback procedure was tested and whether it is still available. The `headline` says
   "no open issues" only of the check's findings, in words that say so ("the
   check left no issue open"), never of the run while a risk is still open.
3. **Tick the roadmap** when the project keeps one at
   `.maister/docs/project/roadmap.md`: mark done the items this run completed,
   matched against the specification, and say which, or that none matched. A
   tick changes no document's purpose, so its index entry stays as it is.
4. **Consolidate, then hand over the standard candidates** the work log
   records — the implementers' and the fix loop's. When there are any, first
   run `node <plugin root>/skills/standards-update/scripts/candidates.mjs queue --skip=<task path>`
   from the project root: the open candidates earlier runs left, one line each.
   Then invoke `docs-operator` once (agent `maister:docs-operator`, with the model
   and effort
   `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=maister:docs-operator --host=codex --state=<task path>/orchestrator-state.yml --node=finalization`
   prints,
   the engine's `references/verbs.md` § *Model and effort on every agent call*): "Consolidate standard candidates.
   Candidates: [each work-log line, with the group or fix it came from]. Open
   queue: [the queue's lines as printed, or none]." It merges duplicates,
   attaches a lesson the open queue already holds to that candidate, pairs
   queued candidates that teach one lesson for merging, matches the
   rest against what the project's standards and documents already hold,
   suggests a destination, keeps at most five new lessons and returns each with
   its evidence and how many it dropped, as
   `<plugin root>/skills/docs-manager/references/standard-candidates.md` § *Consolidation* says. When the queue cannot be read, say
   so in the prompt in its place and go on. Write
   what it returns to `standard-candidates.json` in the task directory, in the
   shape that reference's *The candidates file of a run* gives. When the call
   fails, the work log's lines are written as they stand, marked not
   consolidated. Then run
   `node <plugin root>/skills/standards-update/scripts/candidates.mjs file --run=<task path>`
   from the project root: it files the run's candidates in the project's
   candidate store, `.maister/standard-candidates/` — its first five new ones,
   and this run as one more sighting of each candidate it attached to — and
   records their store ids in the run's file. The store is the project's,
   committed with its standards: whichever commit carries the change carries
   the files it wrote. Then, for each merge pair consolidation returned, run
   `node <plugin root>/skills/standards-update/scripts/candidates.mjs merge --into=<id> --id=<id>…`
   from the project root: the duplicates close as merged into the oldest, which
   counts their sightings as its own. The run applies none of them and asks nothing about
   them: a person adds the ones worth keeping afterwards, with standards-update.
5. **Set the task status to completed**.
6. **Guide the next steps**, this workflow's own four: exercise the migrated
   system by hand before trusting it; keep the rollback plan reachable until the
   new system has run in production long enough to trust; watch the data and
   the error rates after deployment, closely for a data migration; and retire
   the old system, or the dual-run configuration, only once both have been true
   for a while. Suggest a fresh session for whatever comes next.

**Close for whoever reads the end**, as `references/writing-state.md` § *Ending the run —
the wrap-up* says. **Next** holds every one of step 6's next steps, a line each — all four,
then the fresh-session suggestion, none dropped or merged.

**Standard candidates in the close**: when step 4 filed candidates,
`run-complete` prints the run's candidate lines on stderr, right below its
wrap-up pointer; relay that block under **Done**, every line as printed —
the line naming the run's task directory, each new candidate with its
destination, its evidence and whether it is recommended or how many runs have
seen it, each lesson it attached to an earlier run's candidate with how many
runs have now seen it, each merge it made, each already-held line, how many new lessons were
dropped over the cap of five and, when consolidation failed, that line too —
never retold, merged or left out; **Next** ends, after the fresh-session
suggestion, with one line more: `$maister:standards-update`, run with no
argument in this session or a fresh one, which offers this run's candidates and
asks where each goes. One line for all of them, never one per candidate; with
no candidates there is no such line.

**No close-out while a choice is held**: when the freeze recorded
`orchestrator.classes_questions`, this node runs `gate-brief --node=held-approval` before its
closing patch and before any close-out, as the engine's `references/gates.md` § *Ending a dispatched run* says, and
closes as that section's outcomes direct.

**Under a dispatch driver, publish the close-out through the outbox close-out
verb once the closing patch has recorded the run finished** — the grade and
the summary the seed's close-out contract asks for, drawn from the executive
summary above. The engine refuses a dispatched run that reaches its end with
no close-out in the outbox (`RUN-FAILED: closeout-unpublished`). A commit the
task or the seed asks for goes between the closing patch and the close-out and
never ends the turn: the close-out and `run-complete` follow in the same turn,
even when the commit's hooks or tests take a while. The driver's rule on
committing the run's files wins (`references/gates.md` § *Ending a dispatched run*).
Under a terminal driver there is no outbox, and step 6 is what the operator gets
instead.
