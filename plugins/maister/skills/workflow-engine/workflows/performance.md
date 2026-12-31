# Performance workflow — node prose

The node-by-node companion to `performance.yml`. The engine executes every
`direct:` node from the section below that carries its id, and hands the
per-node context in `with:` to whatever the node names.

## `intake`

**Does.** Establishes, before any analysis, the profiling-data drop point the
analysis node reads from.

1. **Create no task directory.** The freeze made it, with the state file, and
   recorded `options.html_output` itself.
2. **Create `analysis/user-profiling-data/`**, empty. **An empty directory is
   the answer "no profiling data", not a missing artifact.**
3. **Discover the project documentation** — every path in the
   project-documentation sections of the documentation index under the
   project's docs directory, if one exists, predefined and operator-added
   alike, into `project_context.project_doc_paths`: a top-level key of the
   patch, never nested inside the orchestrator or context block.
   The recorded paths never include `INDEX.md` itself or any file under `standards/`: those reach every delegate through the index.

**Budget.** None — a configuration file it cannot find is an absence, not a
failure.

---

## `codebase-analysis`

**Does.** Pass a performance-focused description: it is
what steers the explorers toward database query patterns, hot code paths, I/O
operations, caching layers, connection management and schema or migration
files. A description that names only the symptom sends them nowhere in
particular. After the skill returns, and before you ask anything, write the
analysis summary and the key files into state, the step still running. The write
names each choice the report marks and the words to ask it in. Then ask the
round below inline.

**Asks.** One page of at most four tabs:

- **Clarifications** — one tab for each thing about the performance concern, the
  suspected hotspots or the optimization goals that the analysis could not
  settle, at most three: the question says what the analysis found and what it
  could not settle, with two or three generated answers. Never ask what the
  specification's priorities, constraints or targets will ask.
- **Profiling data** — one tab, asked while `analysis/user-profiling-data/` is
  empty: "Do you have profiling data — flame graphs, APM screenshots, slow-query
  logs — for the bottleneck analysis?", with **"No, analyse the code alone
  (Recommended): the code shows the hotspots"** and **"Yes, I have files to
  add"**, its description saying the analysis waits while they are added. The
  folder's path is never in the question or a label.
  When the folder already holds files, the tab is not asked: say in one line
  that they will be used.

Under a driver that offers a change to the whole set, the clarifications are
asked as `clarifications-<topic>`: the whole id keeps the 41-character question
id rule, so the topic has 26 characters after `clarifications-`. The
`profiling-data` question keeps its own id and carries no change, so the change
is offered only in a request that does not also ask `profiling-data`. Only a
driver offers a change; a person in a terminal keeps their own words.

When the answer is "Yes", say where the folder is, by its path from the project
root, and wait for the user to say
the files are there before this node completes.

Before treating an answer as settled, apply the fact-or-choice test (engine `references/in-node-questions.md`, *A fact is what no answer would change*).

**With question sets** (clarification, rework, `clarifications`): asked through a driver, in this
node's first request.

**Without question sets** (`clarifications`): none is asked, and
the analysis's own answers stand. The file is written and
`performance_context.clarifications_resolved` set as for a run with nothing to
ask; what the analysis could not settle about hotspots or goals is recorded in
the file as unsettled rather than guessed at.

**With question sets** (`profiling-data`): asked through a driver, in the
same request as the clarifications; its "Yes" option says the files must be in
the folder before answering, because the node does not wait after it resumes.

**Without question sets** (`profiling-data`): no profiling data,
and the run proceeds on static analysis alone, recorded as a `by: default`
decision. Never wait for files under a driver — nobody can drop them.

**Writes.** `clarifications` is this step's own, not the skill's: save the
clarification answers to `analysis/clarifications.md`, then set
`performance_context.clarifications_resolved` to true — also when nothing was
asked. When nothing was asked, the file's first sentence says so in the reader's words: "You were asked nothing: the task and the code answer every question."

**Summary.** The entry carries the key files and the
primary language.

**Budget.** Expand the search patterns on the second attempt, and prompt the
operator when the second also comes back thin.

---

## `bottleneck-analysis`

**Does.** Check the profiling directory before delegating. When
`analysis/user-profiling-data/` holds files, pass them: they turn a static
ranking into a measured one. When it is empty, the analysis is static-only —
this node asks nothing. Say in the summary which it was.

**Writes.** The structured result goes to state before anything else. Record
`performance_context.bottlenecks_identified` from the analyzer's count,
`performance_context.user_data_available` from whether the directory held
anything, and `performance_context.bottleneck_priorities` with its `p0`, `p1`,
`p2` and `p3` counts.

**Summary.** Read from `analysis/performance-analysis.md`. The `headline` leads
with the top finding and what fixing it changes ("Found 5 bottlenecks, 2
critical: the order report runs one database query per order, 5,001 per
report, where 2 would do"). The `summary` gives how many bottlenecks were
identified, how many are critical (P0) and high (P1), whether profiling data
was incorporated, and the top one or two findings in plain words — **findings
belong here, never in `risks`**. Spell out the analyzer's ids (B1, B2…) and
priority codes (P0 critical, P1 high, P2 medium, P3 low) at first use, and
name a bottleneck by what it is ("one database call per order"), never by its
id alone. The ranking is a finding and stays in `summary`, never in `decisions`:
which bottlenecks to fix is chosen at the specification. `risks` holds only what
the analysis could not settle, each `open` with its `change`. The
entry carries the bottleneck list and
`user_data_incorporated`.

**Re-run.** Ask nothing about profiling data: read the directory as it stands.
Write the structured result to state again.

**Budget.** Re-analyze with broader patterns on the second attempt, and ask the
operator when the second also comes back thin.

---

## `specification`

**Does.** Part A asks the optimization requirements below inline. Part B then
invokes the specification-creator agent through the Task tool, whatever the
task's size, with the performance task type, the `with:` values and the
`prior-context --node=specification` output, on the model and effort the
brief's `delegates:` line prints; the closing write lists it under `delegated`.

**Asks.** Before asking, apply the fact-or-choice test (engine
`references/in-node-questions.md`, *A fact is what no answer would change*): a
priority, a constraint or a target the analysis or an earlier answer already
settles is recorded with what settles it, never asked. Part A is **one page of
three tabs**:

- **Priorities** — the question lists every critical (P0) and high (P1)
  bottleneck in its own text, one line each, named by what it is with its
  priority beside it — never "the bottlenecks above". Options: **"Every P0 and
  P1 (Recommended)"**, its reason the impact the analysis measured, then "The
  P0s only", then "Choose individually", which opens the bottlenecks as a
  multi-choice question.
- **Constraints** — one single-select of bundles. The recommended one is what
  the analysis implies, its reason the finding that implies it: output that
  must stay identical implies backward compatibility; no dependency needed
  implies no new dependencies. Then **"No extra constraints"** — the
  recommended one when the analysis implies none — then **"Choose
  individually"**, which opens backward compatibility, memory limits and no new
  dependencies as a multi-choice question.
- **Targets** — **"No numeric target (Recommended)"**, its reason that the
  verification then reports the change against what the analysis measured,
  then one or two targets generated from the analysis ("Report under 100 ms"),
  each saying what the verification would check; a target of the user's own
  comes through Other.

<!-- rich-picker -->
The question lists each bottleneck the recommended priorities cover, a line
each with its file and the change the analysis expects; each generated
target's description says what it measures and where.
<!-- /rich-picker -->
<!-- plain-picker
The page is one call of three properties, from `gate-brief --ask --patch-file`
(`references/in-node-questions.md` § *When a question suspends*), which puts each option's reason in its
property's description, since the tool shows no option descriptions.
-->

**With question sets** (rework, `optimization-priorities`): asked through a driver,
in this node's first request; "Choose individually" would
need a round per bottleneck, so it is not offered.

**Without question sets** (`optimization-priorities`): the
analyzer's own priorities stand — every P0 and P1 bottleneck it identified, with
the constraints tab's recommended bundle and no numeric target beyond what the
invocation already supplied — recorded as one `by: default` decision. Never
invent a performance target: it becomes an acceptance criterion nobody set.

**Writes.** `requirements` is this step's own: save the round to
`analysis/requirements.md` together with the performance issue
description, the bottleneck summary, the chosen priorities, the constraints and
the targets. `spec` is the specification creator's.

**Summary.** The `headline` — how many changes the specification plans and the
impact it expects; the optimization targets, the number of changes and the
expected impact in `summary`. The approach chosen is a `by: run` decision —
neither the answers nor the analysis's ranking is restated as the
specification's; each assumption is an `open` risk whose `change` says what
would change if it is wrong.

**Re-run.** Record a reopened answer's change in `analysis/requirements.md`.
Hand the specification creator the note, the audit's findings still open —
never the ones its fix pass already applied — and the existing
`implementation/spec.md`, to revise in place.

**Budget.** Regenerate the specification on the second attempt with the gaps
named in the context.

---

## `spec-audit`

**Does.** Runs on every run, between the specification and its approval, so
the person approves the specification as the audit left it. Hand the auditor the
`prior-context --background --node=spec-audit` output for the decisions, so it
can tell a finding with one obvious fix from one that needs a decision. **The
obvious fixes are made without asking**, as the engine's `references/in-node-questions.md` § *The fix pass of the specification audit* says. A failing verdict does not end the
run: the specification approval's stop option is the route out.

**Asks.** Each finding that needs a decision after the fix pass is its own
question (the engine's `references/in-node-questions.md` § *Findings that need a decision*): write the auditor's decision findings, as its
structured result gives them, to `verification/spec-audit-findings.json`, each
finding's `id` the auditor's `name`, and build the set with
`node ${CLAUDE_PLUGIN_ROOT}/skills/workflow-engine/scripts/workflow.mjs finding-brief --state=<task path>/orchestrator-state.yml --node=spec-audit --findings-file=verification/spec-audit-findings.json`, which prints the set. The file is one object, `{"findings": [{"id", "severity", "title", "evidence", "options", "recommended", "reason"}]}`, never a bare list (the engine's `references/in-node-questions.md` § *Findings that need a decision* spells each key).

**With question sets** (rework, `spec-audit-findings`): asked through a driver as
this node's first request, with the audit report and every fix written first.

**Without question sets** (`spec-audit-findings`): nothing is asked. A finding
the policy does not class stays open as an `open` risk; a classed one takes the
outcome the classing write gives it.

**Writes.** The report is the auditor's: if it returns the report as text and
the file does not exist, write that text to the path verbatim, once; never
append to it, edit it or annotate it. Record the verdict in state.

**Summary.** The specification's entry leads the specification approval and was
written before this step: when a fix or a decision here changed what its
`headline` or `summary` says, send both corrected in this same write, under
`specification`. This entry's `headline` names what the specification plans, then the audit's final verdict, how many
findings the run fixed and what it means for planning; the verdict, the counts by severity and how
many were fixed in `summary`. What is left counts the audit's findings alone. While the
specification's entry holds an `open` risk, neither the `headline` nor the reason of
`recommends` says that nothing is open or left. Each finding the audit settled as a `by: audit`
decision. The risks follow that fix pass, step 6.

**Budget.** None — an audit that returns is an audit, whatever its verdict; a
fix pass that fails leaves its findings open for the specification approval.

---

## `planning`

**Does.** Whatever the task's size, the planner reads the specification, the
audit findings — hand it `verification/spec-audit.md` when it exists, since a
project's overlay may disable the audit — and the performance analysis, and sequences the optimizations so
that a change whose measurement depends on an earlier one lands after it.

**Summary.** The `headline` opens with "The plan" and says what it will make
faster, since it is shown after "Done:" and nothing is built yet, in the reader's words,
never how many parts it has; how many task groups, steps and waves it carries in
`summary`; the
key dependencies between groups and the optimization sequence as `by: run`
decisions.

**Re-run.** Check the revised plan against the optimization targets again.

**Budget.** Regenerate the plan on the second attempt with the gaps named in the
context.

---

## `implementation`

**Does.** Whatever the plan's size; it is the only node that changes code.

**Before invoking the skill, record the `sequential` input as
`orchestrator.options.sequential`** — the executor reads that state key, not the
node input. True runs one task group at a time instead of parallel waves. An
input the operator did not supply resolves to its declared `default: false` and
lands as `false`, never `null`.

**The waves run in the executor's hand-off**: it hands them to the
implementation runner when the run records `nested` delegation, and runs them
here otherwise. Either way this node asks only the decisions the waves hand
back — a group that failed after its escalation, a planned case left untested, a
wave past the model budget — and its summary comes from the summary the hand-off
returns. A summary whose `stopped` is set is a stop: record it as one.

**After the skill returns**, run the engine's `sync-plan` verb once,
`node <plugin root>/skills/workflow-engine/scripts/workflow.mjs sync-plan --plan=<task path>/implementation/implementation-plan.md`:
idempotent, it draws the plan's page again from the plan, so the page shows
every group's checkboxes as they stand. Then record what landed:
the groups completed, the files changed and the incremental test results.

**Summary.** The `headline` — the optimizations applied and the test result;
the optimizations applied, the files changed, the test results from the
incremental runs and the executor's model tally in `summary`; each
line of the closing entry's *Known open problems*, and any other known issue,
as an `open` risk with its `change` (the full suite left to the project's CI
by its own rule is a `followup`), and an item deferred on purpose as a `followup` risk.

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
the last attempt has not cleared it, ask the operator rather than continuing on
a red suite.

---

## `verification-options`

**Does.** Writes no files and asks nothing: verification always runs the tests
and the project's other checks and the three reviews (spec conformance, code
risk, simplicity).

**Writes.** `skip_test_suite` as an `orchestrator.options` key, true here — the
full suite already passed during implementation, so the first verification pass
runs only the other checks, unless a file changed after that pass, when the suite
runs again, and the fix loop in `verification` clears it the
moment a fix changes code. It is false when `implementation/test-suite-results.md`
opens with the full suite not run locally by the project's rule, or with the
project having no tests to run: neither is a full run that stands.

**Summary.** One line: what verification will run, and that the test suite runs
again after any fix, in `summary`.

---

## `verification`

**Does.** Pass no style guide path: the verification report's page is drawn by
the engine from its markdown.

**Show the issue breakdown** the verifier returns: the verdict, the counts by
severity, and the report's path from the project root
(`.maister/tasks/performance/<run>/verification/implementation-verification.md`).

**The fix loop runs on its own for the obvious fixes**, following
the fix pass `node ${CLAUDE_PLUGIN_ROOT}/skills/workflow-engine/scripts/workflow.mjs reference --at='agents/verification-runner.md § The fix pass'` prints: the verifier's
hand-off gives the cycles and the fix passes to the verification runner when
the run records `nested` delegation, and runs them here otherwise. This node
asks only the decisions the loop hands back.
**Never proceed past an unresolved critical issue without an explicit answer
saying so** — a gate answered from outside is such an answer; a default is not.

**Asks.** Each issue that needs the user's decision is its own question, once
the automatic fixes and re-checks are done (the engine's `references/in-node-questions.md` § *Findings that need a decision*): write the verifier's
decision fields for those issues to `verification/verification-findings.json`,
each issue's `id` the verifier's `name`, and build the set with `finding-brief`
for this node. A change the user picks is taken here, and the gate after this node can send
it back with a note through `fix-findings`.

**With question sets** (rework, `verification-findings`): asked through a driver as
this node's first request in its attempt, with the verification report and every
fix so far written first.

**Without question sets** (`verification-findings`): nothing is asked. An issue
the policy does not class stays open as an `open` risk; a classed one takes the
outcome the classing write gives it.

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
`stop` risk (the engine's `references/gates.md` § *Before every gate — the gate brief*), which the gate brief shows at `verification-approval` — where a person
answers.

**With question sets** (`verification-go-on`): the stopping question when its
recommended answer leaves the loop with a warning or critical issue open, asked
as the fix-loop question is — after the finding questions, as a follow-up
round. With a critical issue open it carries `triage: {version: 1, class: approve}`.

**Without question sets** (`verification-go-on`): nothing is asked. When nobody answers the stopping question — the attempt's rounds are spent, nobody can be asked, or its answer was recorded by default or by the run without the policy classing it — and a warning or critical issue is still open, the loop ends undecided: nothing is accepted on anybody's behalf, each open issue stays an `open` risk, the go-on choice is recorded as not taken, the summary recommends no way on (`recommends: {option: null, reason}`), and a critical issue left is a `stop` risk; with nothing above info open, it takes "Continue as is".

**Writes.** The canonical report must carry the *final*
post-fix verdict before this node completes. Recompile a report still showing
the pre-fix state rather than leaving a side file to carry the truth.

**Summary.** The `headline` — the verdict, what was fixed and what is left; the
total issues found, how many were fixed and how many remain by severity in
`summary`. The fixes follow the fix loop (`node ${CLAUDE_PLUGIN_ROOT}/skills/workflow-engine/scripts/workflow.mjs reference --at='agents/verification-runner.md § The fix pass'` prints it) and the risks what it
hands the gate (the engine's `references/gates.md` § *Before every gate — the gate brief*); each `carried_risks` entry of `verification/findings.json`, a reviewer's operational concern no issue hands the gate, is an `open` risk, its `title` the risk and its `suggestion` the `change`, unless a decision of this step settles it with a reason. When the loop ended undecided, the go-on choice is
recorded as not taken (the engine's `references/in-node-questions.md` § *Findings that need a decision*)
and `recommends` is `{option: null, reason}`.
Unchecked work recommends no way on (the engine's `references/gates.md` § *Before every gate — the gate brief*): each done-when line of the
task the verification could not confirm with evidence is an `open` risk naming
it, and `recommends` is `{option: null, reason}` saying how many; whether the
suite ran the gate reads from `verification_context.suite_run` itself.

**Re-run.** The gate's `fix-findings` sent the run back, and its note says what
to fix first. Hand the note to the verifier word for word, as its `note`: the
loop applies what it names as fixes the person chose, none asked about, a risky
one included, then re-checks the fix alone, the tests and the reviews it
concerns over the fix diff, with a fresh attempt's budget of re-checks; a fix
that is large or reaches beyond the files it was handed is verified in full
instead. Ask again only what the note reopened or added; an acceptance
the person gave before the step was sent back has ended with it, so a finding still
open is asked about again, under a new question id. Say in the summary
what the note's fixes changed.

**Budget.** Fix the failing tests and re-run before asking the operator how to
proceed.

---

## `finalization`

**Does.** Writes no files of its own beyond the explainer, the roadmap ticks and
the run's candidates file, and always runs.

1. **Inventory the outputs**: the performance analysis, the requirements, the
   specification, the audit, the plan, the work log and the verification report.
   Nothing in this workflow is conditional, so an absent one is a defect to name.
   `run-complete` checks the declared ones on disk (the engine's *Recording an
   outcome*); check by hand only a path a summary lists beyond them.
2. **Write the performance explainer, then present the executive summary.** The
   explainer is `verification/performance-explainer.html`, written as the
   `writes an explainer` row says when the brief's `explainer:` line names it:
   one page answering "What was slow, what changed, and how much faster is it?",
   `stage: wrap-up`. Sources: the performance analysis, the plan, the
   verification report with the measurements it records, and
   `analysis/user-profiling-data/` when it holds files. Every figure is one those
   sources measured or state, never a gain worked out from two of them. The suite
   is the run's pages: the specification, the plan and the verification report,
   by their `.html` pages where written. The executive summary: which
   bottlenecks were found, which optimizations landed, the verification verdict
   with any issues left open, and whether the ranking rested on profiling data
   or on static analysis alone; the explainer, when written, is named first. The `headline` says
   "no open issues" only of the check's findings, in words that say so ("the
   check left no issue open"), never of the run while a risk is still open.
3. **Tick the roadmap** when the project keeps one at
   `.maister/docs/project/roadmap.md`: mark done the items this run completed,
   matched against the specification, and say which, or that none matched. A
   tick changes no document's purpose, so its index entry stays as it is.
4. **Consolidate, then hand over the standard candidates** the work log
   records — the implementers' and the fix loop's. When there are any, first
   run `node ${CLAUDE_PLUGIN_ROOT}/skills/standards-update/scripts/candidates.mjs queue --skip=<task path>`
   from the project root: the open candidates earlier runs left, one line each.
   Then invoke `docs-operator` once (subagent_type `maister:docs-operator`, with the model
   and effort
   `node ${CLAUDE_PLUGIN_ROOT}/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=maister:docs-operator --host=claude --state=<task path>/orchestrator-state.yml --node=finalization`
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
   `node ${CLAUDE_PLUGIN_ROOT}/skills/standards-update/scripts/candidates.mjs file --run=<task path>`
   from the project root: it files the run's candidates in the project's
   candidate store, `.maister/standard-candidates/` — its first five new ones,
   and this run as one more sighting of each candidate it attached to — and
   records their store ids in the run's file. The store is the project's,
   committed with its standards: whichever commit carries the change carries
   the files it wrote. Then, for each merge pair consolidation returned, run
   `node ${CLAUDE_PLUGIN_ROOT}/skills/standards-update/scripts/candidates.mjs merge --into=<id> --id=<id>…`
   from the project root: the duplicates close as merged into the oldest, which
   counts their sightings as its own. The run applies none of them and asks nothing about
   them: a person adds the ones worth keeping afterwards, with standards-update.
5. **Set the task status to completed**.
6. **Guide the next steps**, this workflow's own four: run the application and
   confirm the improvement by hand; profile with runtime tools to measure the
   actual impact, since the ranking was static unless the user supplied data;
   watch the production metrics after deployment; and come back for the
   remaining P2 and P3 bottlenecks if they still matter. Suggest a fresh session
   for whatever comes next.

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
suggestion, with one line more: `/maister:standards-update`, run with no
argument in this session or a fresh one, which offers this run's candidates and
asks where each goes. One line for all of them, never one per candidate; with
no candidates there is no such line.

**No close-out while a choice is held**. When the freeze recorded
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
