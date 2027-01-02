# Workflows

For people choosing and running one of Maister's seven built-in workflows: when to use each, its
steps and checkpoints, what it leaves behind, and how to resume it.

| Workflow | Use it to |
|---|---|
| [Development](#development) | Build a feature, an enhancement or a bug fix |
| [Performance](#performance) | Find and fix bottlenecks |
| [Migration](#migration) | Move to another technology, data layout or architecture, with a rollback plan |
| [Research](#research) | Answer a question from the code, the docs and the web, optionally through to a design |
| [Product design](#product-design) | Decide what to build before building it |
| [Mockup studio](#mockup-studio) | Draw one new version of a set of UI mockups |
| [Second check](#second-check) | Check a finished run's change again |

Not sure which one fits? `/maister:work "<task>"` reads the task and proposes a workflow.

**How every run works.** A run goes step by step and stops at checkpoints, where you continue,
send a step back with a note, or stop. Every workflow needs Node.js 20 or newer; without it the
command stops before it creates anything and says why. Each run gets a task directory under
`.maister/tasks/` and a dashboard. A first run, walked through checkpoint by checkpoint, is in
[Getting started](getting-started.md); every flag is in [Commands](commands.md); the task directory
layout is in [Configuration](configuration.md).

**What a step asks.** Before a step asks anything, it sorts its questions. One that the code, the
docs, a project standard or an earlier answer already settles is not asked: the step takes the
answer, and the next checkpoint lists it under "Decided by the run", with what settles it under
More details. To change one, send the step back from that checkpoint with a note naming it. A
choice that changes what the product does, or who may do it, is asked. A choice that only shapes
how it is built, and that no standard or existing code decides, is asked too, and says that it is
a technical choice. A step's own recommendation is never listed as decided: it stays a
recommendation until you choose. This holds whoever approves the run's checkpoints.

**An open risk you already saw.** A checkpoint in the terminal lists an open risk once. When
you went on past it and nothing about it changed, later checkpoints only count it ("1 risk you
already saw at an earlier checkpoint") and list it under More details. A reason to stop is always listed.

**An open choice at a checkpoint.** A step that cannot settle a choice about what the product does
or who may do it leaves it open in its document, as a line in the open questions that reads
`Your choice: <question>? → <way> — <what it changes> | <way> — <what it changes> | Leaning: <way> — <why>`,
or with `No leaning: <what is missing to lean to one>` as its last part. Before a checkpoint recommends going on, it asks each
open choice of the steps it closes. The question says which way the step leans to and why, or what is
missing to lean to one, when the step wrote it; that is never an answer, and nothing is selected for you. It offers each way, **Ask me first** and **Go on without
choosing**, and none of them is recommended. When you asked for a change, the question also shows
what became of it. Pick a way and the document says it, and the checkpoint
then asks for approval as usual. **Ask me first** explains what each way changes and for whom, then
asks again; nothing is recorded. **Go on without choosing** keeps the choice as left open: later
checkpoints do not ask it again, the dashboard and the next steps still show it, and a later step
that needs it asks you. The last approval of the run names each one still open. A choice a step
wrote with too few options cannot be asked: the checkpoint says "Not asked:" with the question and
the reason, and you can object by asking for a change. In a terminal, several open choices are asked
one at a time; under a driver they come together in one request, and your answers come back in one.
While a choice is open the checkpoint recommends nothing, and its reason is still shown. When your
answer changes work that is finished, the checkpoint recommends its revise, with your answer ready
as the note. A document that still calls the choice open after you answer it is named, and corrected
before the approval is asked.

**Changing your mind about a choice.** Say "I didn't choose that" or "ask me that one again", and the
run takes back the answer it has on record as yours and asks the same question once more. It shows that
answer and selects nothing for you. Until you answer, no other step runs. With the same answer nothing is redone.
With another one, the step's documents are corrected, and if later steps came after the recorded one you
choose whether to keep them or stop the run. What you keep is named at the next checkpoint, with the
steps you can still ask to change there. Approvals, accepted risks, choices that decided which steps
run, and choices the run settled itself are not asked again; you are told why and what you can do
instead. A run that has ended keeps its answers.

In a project's own workflow, a step may run another workflow as a sub-run. The sub-run's steps that can
ask are told which choices are still open, and an answer you give there can settle the choice in the run
that started it too: its next checkpoint does not ask it, and says it was answered in the sub-run. That
needs the sub-run to ask it in exactly the same words, and your answer to be one of the starting run's
options. An answer in your own words is asked again.

**Resuming.** Pass the run's task directory to its command, for example
`/maister:development .maister/tasks/development/2026-03-24-user-auth`, or to `/maister:work`. The
run carries on from where it stopped. There is no way to start a run part way through:
`--from=PHASE` and `--reset-attempts` are declined by name. To redo a step, send it back from its
checkpoint; to change finished work, start a new task.

A task directory started on the 2.x plugin is not resumed: the command says so and changes nothing
in it. See [Upgrading from 2.x](upgrading-from-2x.md).

In the lists below, *(when …)* marks a step that runs only in that case. A skipped step keeps its
place on the dashboard.

**The pages of a run.** With HTML pages on, Maister draws a page beside each main document of a
run, for reading in a browser: the specification, the plan, the design decisions and the reports.
Maister draws them itself from the Markdown, after every change to the run, so a page is complete
the moment it is drawn, needs no script to read, and always matches its document. No step writes
one. With scripts on, one bar leads between a run's pages: the run's title, a link back to the dashboard and a
"Pages" menu listing every page the run has. Explainer pages, each one page that answers one
question from several documents, are the only pages a model writes, and Maister fills the bar and
the styles into them. The pages the run has are listed under "Documents" on the dashboard.

---

## Development

For features, enhancements and bug fixes. The analysis decides which optional steps run: it
detects whether the task fixes a reproducible bug, and adds the failing-test-first steps when it
does; it adds UI mockups when the change is UI-heavy.

```
/maister:development "Add two-factor authentication"
/maister:development "Fix login timeout"
/maister:development
```

Without a description, the task is taken from your conversation.

### Steps

1. Intake: sets up the task directory and brings in any research, design, architecture or
   context you passed
2. Codebase analysis, with clarifying questions
3. Gap analysis: what has to change, and the decisions it needs
4. Failing test *(when the task fixes a bug)*: a test that shows the bug, written first
5. UI mockups *(when the change is UI-heavy)*
6. Specification: requirements, then `spec.md`. It asks only the real choices still open (an
   approach, a story with two plausible behaviours, an assumption the analysis could not settle);
   every other story and assumption is written into the spec as drafted or assumed, and you review
   them at the specification checkpoint after the audit, which lists the stories nobody confirmed
7. Specification audit: an independent check of every specification against the codebase, which
   fixes what has one obvious fix and asks you each finding that needs a decision
8. Implementation planning: task groups, each naming the cases it tests, or why it has none and
   what is checked instead
9. Implementation: task groups in parallel waves (one at a time with `--sequential`)
10. Passing test *(when the task fixes a bug)*: the failing test now passes
11. Choosing the checks: asks whether to write a user guide (unless `--user-docs` or
    `--no-user-docs` answered it)
12. Verification: the tests and the project's other checks, three reviews (spec conformance, code
    risk, simplicity), and the automatic fixes
13. Browser checks *(when you choose them at the verification checkpoint)*
14. User documentation *(when you asked for a user guide)*
15. Finishing up: the summary, the commit message, the standard candidates

### Checkpoints

On every run:

- **Gap analysis** — continue, revise the gap analysis, or stop.
- **Specification**, after its audit — continue to the implementation plan, revise the
  specification (the audit runs again), or stop. It shows what the audit fixed, the findings still
  open and the stories nobody confirmed.
- **Implementation plan** — continue to the implementation, revise the plan, or stop.
- **Implementation** — continue, revise the implementation (the change you name lands as one more
  task group; the finished groups do not run again), or stop. Taken without asking when the
  implementation ended clean: every plan step done, no risk left open, nothing left for you to
  decide. The next question then lists the work log and the test suite results. `ask:
  [implementation-approval]` in [the project's config](configuration.md) asks it every time.
- **Verification** — *Continue to the browser checks* or *Continue without browser checks*;
  *Fix the findings first*, which sends the run back to fix what you name and verify the change
  again; or stop. `--e2e` / `--no-e2e` set which continue is recommended.

Asked when their step ran: **Failing test** (continue, revise the failing test, or stop), **UI
mockups** (continue, revise the mockups, or stop), **Browser checks** (continue, revise the browser
checks, or stop), **User documentation** (continue, revise the documentation, or stop).

### Building on earlier work

- **Research.** `--research=<research task directory>` copies the research into
  `analysis/research-context/`, and every step reads it.
- **A design.** `--design=<product-design task directory or its brief>` copies the brief and the
  mockups into `analysis/design-context/`. The mockups become binding references for the plan, the
  implementation and the browser checks. A quick design works the same way: name its task directory
  or its `decision.md`, and the decision comes with the pages of the options you chose, never the
  rejected ones.
- **An architecture.** `--architecture=<design document, or a research task that wrote one>`
  copies it into `analysis/architecture-context/`, with the decision log beside it. Its interfaces,
  contracts and decisions are built as stated; where this repository cannot follow them, the
  specification or the plan raises it as an open risk at its checkpoint.
- **Anything else.** `--context=<file or directory>` copies a context pack into
  `analysis/work-context/` as background for every step.

Passing a research or product-design task directory as the only argument works too:
`/maister:development .maister/tasks/product-design/2026-03-10-api-dashboard`, optionally followed by
instructions such as `Implement only phase 1`.

### What it leaves behind

The specification, the plan, the work log and the verification report, plus the reports of the
optional steps that ran (layout: [Configuration](configuration.md)). With HTML pages on, each
document has its page beside it, and two explainer pages too, each one page that answers one
question from several documents, every figure one a source states and every section linked to its
evidence:

- `implementation/spec-explainer.html`, written once the audit is done, before the specification
  checkpoint: what the change will do, what the audited spec commits to, what the audit fixed, and
  which findings, stories and assumptions are still open or unconfirmed.
- `verification/change-explainer.html`, written while finishing up, when every report is in: what was
  built, whether it is safe to merge, and what is left.

The run does not commit. It
writes the commit message to `commit-message.txt` in the task directory and, once it is recorded
finished, names the next steps: commit, review the diff, open a pull request, deploy. Commit then, not
before, so no checkout carries an unfinished copy of the run. The message carries no attribution line, such
as `Co-Authored-By`, unless your project's instructions ask for one or your task gives the line
word for word. The commit uses that file as it stands, with nothing added (`git commit -F`).

`--part=NAME` names the part a run builds when it is one part of a larger delivery, and the plan checkpoint's question names it.

**Standard candidates.** While implementing, each task group notes what the next change should know
that no standard holds yet: a convention, a pitfall met, an important fact about the code. While
finishing up, the run merges duplicates, counts a lesson an earlier run already noted as one more
sighting of it instead of filing it again, matches the rest against your existing standards,
keeps at most five new ones and suggests where each belongs, with the evidence. It writes no
standard and asks nothing about them: it lists them in its closing message, files them in
`.maister/standard-candidates/` (a folder meant to be committed with your standards) with its own
record in `standard-candidates.json`, and names `/maister:standards-update` under **Next**. Run that command
with no argument and it offers the latest run's candidates, with the earlier ones that run met
again, and adds the ones you choose; one seen in two runs or more is recommended. Performance and migration do the same. See
[Standards](standards.md).

**The grounding pack.** A run never redraws the project's mockup grounding pack for its own change.
When the change leaves a reference page out of date, the closing message names it in one line;
`/maister:mockup-studio --ground` checks and refreshes it. See [Mockups](mockups.md).

---

## Performance

Static analysis finds the bottlenecks, then the usual specify, plan, implement and verify steps fix
them. It looks for N+1 queries, missing indexes, O(n^2) algorithms, blocking I/O, memory leak
patterns and caching opportunities.

```
/maister:performance "Optimize dashboard loading time"
```

**Profiling data is optional.** The run creates `analysis/user-profiling-data/` in its task
directory and asks whether you have flame graphs, APM screenshots or slow-query logs. Files you put
there inform the analysis; an empty folder means static analysis alone.

### Steps

1. Intake
2. Codebase analysis
3. Bottleneck analysis
4. Specification
5. Specification audit
6. Implementation planning
7. Implementation
8. Choosing the checks (asks nothing)
9. Verification, with the automatic fixes
10. Finishing up

### Checkpoints

All always asked: **Bottleneck analysis**, **Specification** (after its audit) and
**Implementation plan** (each: continue, revise, or stop), then **Implementation** (continue,
revise the implementation, which lands the change you name as one more task group, or stop) and
**Verification** (continue, fix the findings first, which sends the run back into the
verification's fix pass with your note, or stop).

It leaves the bottleneck analysis, the specification, the plan, the work log, the verification
report and `standard-candidates.json`. With HTML pages on, finishing up also leaves
`verification/performance-explainer.html`: one page on what was slow, what changed and how much
faster it is, every figure one the analysis or the verification measured or states.

---

## Migration

Technology, data and architecture migrations, with a rollback plan and risk assessment.

```
/maister:migration "Migrate from REST to GraphQL" --type=code
```

The migration type (`code`, `data`, `architecture` or `general`) sets the risk focus; without
`--type`, the gap analysis decides it.

### Steps

1. Intake
2. Current state analysis
3. Gap analysis: the target state, and the strategy it recommends (incremental, big-bang or dual-run)
4. Specification, with the rollback plan beside it. It asks only the assumptions that are real
   choices; the rest are written into the spec as stated assumptions, for the specification checkpoint
5. Migration planning: each task group leaves the system in a state the rollback plan can still undo
6. Migration execution
7. Verification, with compatibility tests and, for a data migration, data integrity checks
8. Issue resolution *(when verification left issues)*
9. Documentation *(with `--user-docs`)*: a migration guide
10. Finishing up

### Checkpoints

Always asked: **Gap analysis**, **Specification** and **Migration plan** (each: continue, revise,
or stop), then **Migration execution** (continue, revise the migration changes, or stop) and
**Verification** (continue, verify again, or stop). **Issue resolution** (continue, revise the
issue resolution, which applies your note as fixes and re-checks, or stop) is asked when that
step ran.

A data integrity issue is never fixed automatically: the run halts on it and asks you.

It leaves the current and target state analyses, the specification and rollback plan, the plan, the
work log, the verification and compatibility reports, the migration guide when asked for, and
`standard-candidates.json`.

---

## Research

Research from several sources (the codebase, the docs, the configuration, the web), synthesized into
a report, with optional solution brainstorming and a high-level design.

```
/maister:research "What authentication approach fits our architecture?" --type=technical
```

Research types: `technical`, `requirements`, `literature`, `mixed`.

### Steps

1. Research foundation: plan the method, gather information with parallel subagents, synthesize
   the findings, write the report and, with HTML pages on, a one-page explainer
2. Solution brainstorming *(when you choose it)*: alternatives per decision area, with the evidence
3. Solution convergence *(with brainstorming)*: you decide one area at a time
4. High-level design *(when you choose it)*: C4 diagrams and decision records
5. Finishing up

### Checkpoints

- **Research** (always) — it names the research report you approve, not the question. *Continue to brainstorming*, *Continue to the design, skip
  brainstorming*, or *Continue to finishing up*; revise the research; or stop. `--brainstorm`
  / `--no-brainstorm` and `--design` / `--no-design` set which continue is recommended.
- **Brainstorming** (when it ran) — *Continue to the design* or *Continue* without one; ask the
  decision areas again; or stop.
- **Design** (when it ran) — continue, revise the design, or stop.

With HTML pages on, each checkpoint lists the explainer first.

It leaves the research brief, plan and sources, the findings, the synthesis,
`outputs/research-explainer.html` (with HTML pages on) and `outputs/research-report.md`; with
brainstorming, the solution exploration; with a design, `outputs/high-level-design.md` and the
decision log. The closing message names the next step,
`/maister:development --research=<task directory>`, in a fresh session. When the research wrote a
design, `/maister:development --architecture=<task directory>` builds within it instead.

---

## Product design

For deciding what to build before building it. It explores the project, proposes the scope, draws the
open directions whole for you to choose from, and writes a product brief with its final screens for
development.

```
/maister:product-design "Design a dashboard for monitoring API usage"
/maister:product-design --research=.maister/tasks/research/2026-01-12-auth-research
```

It starts by exploring on its own: small read-only agents read the docs and the screens the task
touches, and only what they could not answer is asked, up to four questions with concrete answers and
a "Not sure yet" that does not block. From then on it asks at its checkpoints, and one card per rule
that no picture decides.

Directions differ in what a person sees and does, never in schema or API. The run draws them whole,
each as a group of screens with a title and one line, so you compare whole directions rather than one
option at a time. You choose one at the direction checkpoint; the rules no picture shows are then
decided on one card each, with the chosen direction named beside it. Answer a card with an option, or
choose "Investigate first": the run checks what you name, or what is least certain, from the code or
the docs and asks that card again. Name an approach that is not listed, and it becomes the choice.

For a single bounded design question, `/maister:quick-design` is lighter: it runs in the session,
asks one question set and writes a one-page `decision.md` under `.maister/tasks/design/` (see
[Commands](commands.md)).

### Steps

1. Explore and propose the scope
2. Problem and personas
3. Brainstorm directions: an agent draws up the open directions, each whole, and the rules no
   picture decides
4. Draw the directions *(when the design has something to see)*: one mockup version holding every
   direction, each a group of screens
5. Choose the direction: the direction checkpoint
6. Decide the rules no picture shows: one card each, with the chosen direction beside it
7. Feature specification *(when the scope calls for one: several interacting screens or rules, or building to follow at once)*
8. Final screens *(when the design has something to see)*: the chosen direction's screens, as one
   mockup version, with the changes you decided
9. Product brief and delivery scope
10. Finishing up: the hand-off to development

### Checkpoints

The direction and brief checkpoints are always asked. The scope checkpoint is asked too, unless it
passes by itself or the run that started this one already approved the problem.

- **Scope** — shows the scope proposal, the problem and the personas, and asks "Is this the right
  problem to design for?" **Yes, design for this problem** goes on. It also offers **Correct the
  scope**, **Revise the problem**, and **Settle one small design question instead**, which ends the
  run and names the `/maister:quick-design` command to run next. What the run ends with is not
  asked: the problem step says, in plain words, whether a feature specification will be written
  and why.

  **It passes by itself under a driver** when nothing is open: no open risk or assumption, nothing
  defaulted or held. The run goes on and says so in one line. **In a terminal** it passes only when your config lists it under
  `workflows.product-design.auto_continue` (see [Configuration](configuration.md)); otherwise it is
  asked as usual. When the scope passes by itself, the first-look width is not asked: it stays at
  "Let it decide" unless you gave `--first-look` (see [Commands](commands.md)). Under a driver the
  width is never asked. To keep the scope asked under a driver, list it under
  `workflows.product-design.ask`.
- **Direction** — the checkpoint after the directions are drawn. It asks "Which direction should the
  brief build on?" The directions come first, recommended first with its reason beside it, then the
  others, the newest first. While a point to settle first is open none is recommended, and the question
  says why. Each row does one thing:
  - **A direction's title** records it as the chosen direction. The rule cards and the final screens
    build on it.
  - **`Make <title> clickable`**, with the direction's title, draws a clickable version of that
    direction, a page you can click through. It is offered for a direction that moves, and for any
    direction on request, but not when the directions are drawn as ASCII.
  - **Show me other directions** draws two or three new directions, unlike the ones listed. They
    join the same list as a new version, and the question is asked again over the whole list.
  - **The problem is wrong · correct the scope** sends the scope back with your note; the problem
    and the directions are worked out again. The problem statement and the personas are on the
    checkpoint's review list beside the directions. When the scope checkpoint was skipped, this row
    is always listed.
  - **Stop here** ends the run.

  Typed words work too. Words that name a screen comment on it and go to the next drawing; the
  clickable version of a direction is asked for by typing its name with the word "clickable". Words
  that name no screen are kept as a remark, and the question is asked again with a line saying the
  remark was kept, quoted when short, and that it goes into the brief. A direction past the
  room on the question is named in it and chosen by typing its name.

  The checkpoint takes ten revisions at most. After the tenth, it offers the directions and
  **Stop here** only, with one line saying that no drawing rounds are left. Remarks are still taken.
- **Brief** — it names the brief you approve. Approve the brief, change the screens and the brief,
  change the brief only, or stop. Approving it does not adopt a design rule nobody asked you about:
  each proposed rule is asked as a card of its own, and the brief records the answer.
  The brief names the chosen direction and its version, never who chose it, the clickable page as the interaction
  reference when there is one, and the remarks as evidence.

With nothing drawn, the directions are written out as text, and the direction checkpoint still
marks one. The mockups follow `mockup_format` in `.maister/config.yml`: HTML by default, or ASCII.

### What it leaves behind

`outputs/product-brief.md`, which ends with a delivery scope (what changes and in what order, and
anything left out with the reason), also written as `outputs/delivery-scope.yml`. Approving the brief
approves the scope. With HTML pages on, `outputs/product-explainer.html` beside it is the page for
stakeholders: what is being built, what was decided and why, on one page linked to its evidence.

The directions and the final screens are versions under `analysis/mockups/versions/`, and every
version stays there, with its pictures in `captures/` when a browser tool took them;
`analysis/mockups/index.html` is the shell to browse them in. The chosen direction is recorded with
its version and who chose it. The dashboard names both; the decisions document names the direction, and
never the person. A clickable
version sits beside the direction it makes clickable, and its page stays with that version. The
final screens are the chosen direction's screens with the changes you decided; the other directions
are dropped from them. Pass the task directory to development:

```
/maister:development .maister/tasks/product-design/2026-03-10-api-dashboard
```

---

## Mockup studio

The mockup studio draws one new version of a set of UI mockups and stops. It asks nothing and has
no checkpoints. Every earlier version stays; run it again for the next one. Use it to sketch screens
outside a development or product-design run, or to iterate on a set you already have.

```
/maister:mockup-studio --turn "Draw the settings page"
```

Versions, the shell, the grounding pack and the HTML and ASCII formats, and the written scope the studio can write for one turn, are covered in
[Mockups](mockups.md).

---

## Second check

After a run ended you install the missing package, or fix something by hand. `/maister:second-check`
then checks that run's change once more and tells you which of its open points are gone.

```
/maister:second-check .maister/tasks/development/2026-01-12-profile-page
```

It is a short run of its own, with one step and one checkpoint, and it fixes nothing. The check is
told to change nothing in the project or in the first run's folder; that rests on its following the
instructions. The first run's points, and that each gets an answer, are kept by the engine, which
only reads that folder.

**What the checkpoint says:**

- **What was checked:** the run, the commit, and the files not committed then.
- **Whether the change moved on since.** The files the first check covered are compared by content,
  so a later commit of the same files counts as the same. It reads "it can't be told what the first
  run ended on" when git no longer has what that check saw, which is common for an older run.
- **Each open point:** gone, still there, or could not tell. A point is gone only when the check says
  what it ran or read to see that. One it did not answer counts as could not tell. Whether a point
  really is gone is the check's judgement.
- **What is new.**

**Which points.** The findings the first run's last check left open, and the risks recorded from the
building step on. Earlier open points and choices you left open are only counted.

**Which files.** Those the first check covered, those the open points name and every file you have not
committed yet, as they are now. The other files committed since the run started are left out, since on
a main branch they can be anybody's work. One line says how many, and More details names the first
twenty, those changed since the first check before the others. When your own committed fix is among
them, the check may answer "could not tell". When git cannot list the changed files, because it may
not read one for example, the checkpoint says so with git's reason and recommends no answer. A point
is then gone only after something was run.

A critical point still open stands first, and closing the check is then not recommended. To have a
point fixed, start `/maister:quick-dev` and name the point. To check once more, run the same command
again. Given an unfinished second check, the command goes on with that one.

A run whose check finished without recording its result can be checked too. The checkpoint then says
that nothing is known of what that first check said, or that it recorded only the issues it found.

It refuses a run that has not ended, one that never checked a code change, and a second check beside
one that is still open; one open in another checkout is not seen. Give a run in the checkout that
holds its folder, with the change checked out.

---

## Bringing a branch up to date

`/maister:update-branch` merges the default branch into the current branch, resolves any conflict
from the branch's intent, runs the project's checks and commits the merge. It never pushes. When a
workflow run is unfinished on the branch, the run's start commit moves to the merged commit, so the
run's next review counts only the run's own work.

```
/maister:update-branch
```

Pass `--onto <branch>` when the branch was cut from a branch other than the default one:

```
/maister:update-branch --onto feature/search
```

Each call leaves a JSON result, `update-branch.json` in the run's task directory, saying what it
did. The flags and the result are described in [Commands](commands.md).

---

## Your own workflows

A project can define workflows of its own in `.maister/workflows/`, overlay a built-in to add or
disable steps, or eject a built-in into an editable copy. They run like the built-ins, with the same
checkpoints, dashboard and resume, and start with `/maister:run <name>`. See
[Extending maister](extending.md) and the [Built-in workflow reference](workflow-reference.md).
