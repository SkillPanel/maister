# Development workflow — node prose

The node-by-node companion to `development.yml`: what the graph cannot carry —
the questions asked *inside* a node, what each node writes for its gate brief,
the self-checks that decide success, and what each node does between attempts.
The engine executes every `direct:` node from its section below.

## `intake`

**Does.** Establishes, before any analysis, the context ingests the rest of the
run reads from.

1. **Create no task directory.** The freeze made it, with the state file, and
   recorded `options.mockup_format` itself, which `ui-mockups` reads.
2. **Discover the project documentation** — read the documentation index under
   the project's docs directory if one exists and extract every path from its
   project-documentation sections, predefined and operator-added alike. Record
   them as `project_context.project_doc_paths`, a top-level block of its own.
   The recorded paths never include `INDEX.md` itself or any file under `standards/`: those reach every delegate through the index.
3. **Detect research context** — when the invocation named a completed research
   task, as the sole argument or through the research input, bring its report and
   artifacts under `analysis/research-context/` with `import` (its row: the engine's `references/verbs.md` § *The verbs some steps call* § `import`). Record
   `task_context.research_reference` as a mapping with these keys: `path`, the
   research task as it was named; `research_question`; `research_type`;
   `confidence_level`; and `local_copy`, the folder it was copied to. Research
   **informs** every later node and skips none of them, so a source the verb
   skips becomes an `open` risk naming each skipped file and the source path
   the later nodes read it at, and the node goes on.
4. **Ingest design context from four sources** and unify them under
   `analysis/design-context/`: a product-design task path, named in the
   description or supplied through the design input, whose brief is imported
   as `brief.md` and whose mockups under `mockups/` — its flat latest view
   only: the page of each screen its flat `.mockups.json` lists, with that
   `.mockups.json` and `analysis/mockups/ascii-mockups.md`; never another file
   of that folder (its `index.html` and `viewer-data.js` are the folder's
   shell, not screens) and never its `versions/` folder; a
   quick-design task path, `.maister/tasks/design/<YYYY-MM-DD-name>/`, named in
   the description or supplied through the design input, imported as the
   paragraph after this one says; inline mockup paths and design-tool links in
   the task description, the files imported under `mockups/` and the links
   recorded; and legacy locations from a resumed run, imported the same way.
   Skip silently when no source exists. Every file comes in through `import` —
   mockups are often binary, which only the verb
   carries intact. The mockups are **binding**, so a mockup the verb skips
   fails the node, its summary naming each skipped file and the verb's
   reason: a run that silently lost a screen would build the wrong one.

   **A quick-design task** keeps no state, so its `decision.md` says what
   comes in:

   - **The chosen option per area** is in its **Decision** section.
   - **Its slug** comes from the link `decision.md` gives that option's screen,
     anywhere in the file (for ASCII, the slug it names). Otherwise, in a task
     that holds `decision-areas.json`, it is `<area id>-<option id>`, the two
     ids as that file gives them; in a task without the file it is the
     option's name in kebab case, with the area added when two areas share an
     option name.
   - **There are no mockups** when the **Decision** section's mockup line,
     override included, ends with them skipped or never made: "Skip the
     mockups", or "no" without "Show me mockups first". "Skip the mockups"
     leaves files on disk, so the line decides, not the folder.

   Import `decision.md` as `analysis/design-context/decision.md`. When there
   are mockups, only the flat pages of the chosen options are imported under
   `mockups/` — `mockups/<slug>.html` for each chosen slug — never `versions/`,
   never `.mockups.json`; for ASCII, `mockups/ascii-mockups.md`. Rejected
   options' pages are never imported. In ASCII one file holds every option, so
   their screens come with it, unindexed and not binding. A chosen slug with no
   page on disk is said in one line in the node summary; a page on disk that the
   verb skips fails the node, by the same binding rule.

   **A mockup is a picture of the thing, never the thing itself.** An ingested
   mockup is a *binding* input to the implementation, so decide per matched
   path, before importing anything:

   | The matched path | Treat it as |
   |---|---|
   | outside the project working tree — a scratch directory, a downloads folder, an absolute path elsewhere | a mockup: import it |
   | inside the project, under a design location — `design/`, `designs/`, `mockups/`, a product-design task directory, a quick-design task directory, or an existing `analysis/design-context/` | a mockup: import it |
   | inside the project and tracked as source — `git ls-files --error-unmatch <path>` exits `0` and it is not under a design location | the **subject** of the work: do not import it, do not give it an index row, and do not let it set `design_reference` |

   The extension alone never decides: *"fix the column order in
   `src/board.html`"* names the file the run edits. When the table excludes a
   path, say so in one line in the node summary. Design-tool links — Figma,
   Sketch Cloud, Zeplin — are never files this run changes, and are recorded.

   **The design input** names a product-design task directory, or the brief
   inside one (`outputs/product-brief.md`), whose task directory is two levels
   up; or a quick-design task directory, or the `decision.md` inside one, whose
   task directory is one level up. It is a design source by declaration, so the
   table does not judge it. When it resolves to neither kind of task — nothing
   there, or neither a brief nor a decision — say so in one line in the node
   summary and continue without it.
5. **Ingest the architecture** when the architecture input names one: a
   high-level design document, or a research task directory whose
   `outputs/high-level-design.md` is that document. Import it into
   `analysis/architecture-context/` as `high-level-design.md`, and
   `decision-log.md` from the same directory beside it when it exists. Record
   `task_context.architecture_reference` as a mapping with these keys: `path`,
   the source as it was named; `local_copy`, the folder it was copied to; and
   `has_decision_log`, true or false. The architecture **constrains** the
   specification and the plan and skips no node. When the input resolves to no
   file, say so in one line in the node summary and continue without it; when
   the verb skips a file that exists, record an `open` risk naming it and its
   source path, which the specification and the plan then read instead.
6. **Generate the design index** when a mockup page was imported or a
   design-tool link recorded — one row per screen or component with a stable id,
   its source mockup and a one-line description. For a quick-design task the
   rows are only for the imported slugs (for ASCII, the chosen anchors). There
   is no index when no page was imported and no link recorded: a decision or a
   brief alone has no screens to index.
   Downstream nodes reference screens by those ids and by nothing else.
7. **Record `task_context.design_reference`** whenever a design ingest happened,
   as a mapping with these keys: `source`, which of the four sources supplied it
   (`product-design`, `quick-design`, `inline-prompt` or `legacy-migration`);
   `product_design_path` or `quick_design_path`, the product-design or
   quick-design task path when that was the source; `mockup_count`, how many
   pages were copied; `has_brief` and `has_decision`, whether a brief or a
   decision came with them; and `index_path`, the index path when there is an
   index. It stays unset when no source existed.
8. **Ingest a context pack** when the context input names one — a file or a
   directory handed over by whatever started the run. Import it under
   `analysis/work-context/` as it is, and record `task_context.work_reference`
   with its `path` as given. The pack has no shape the run may assume: read it
   as background that **informs** every later node, never as a specification,
   and let it skip nothing. When the path is missing or the verb skips any of
   it, record an `open` risk naming what was skipped and the source path, and
   continue without it.

**Summary.** The entry carries the research reference and the ingested
design.

**Budget.** None: a source it cannot find is an absence, not a failure.

## `codebase-analysis`

**Does.** After the skill returns, and before you ask anything, write the
analysis summary, the key files and the primary language into state, the step
still running. The write names each choice the report marks and the words to ask
it in.

**Asks.** The clarifications, as **one page of at most four tabs**, only what
the analysis could not settle, each tab's options two or three answers drawn
from what it found. Never ask here what the scope decisions in `gap-analysis`
will decide. When more than four things are open, ask the four that change the
most and name the rest in the file as unsettled, the analysis's own answer
standing.
Before treating an answer as settled, apply the fact-or-choice test (engine `references/in-node-questions.md`, *A fact is what no answer would change*).
What the test settles is recorded with what settles it, never asked.

**With question sets** (clarification, rework, `clarifications`): in this node's first request.

**Without question sets** (`clarifications`): none is asked; the analysis's
answers stand, and what it could not settle is named in the file as unsettled.

**Writes.** `analysis/clarifications.md` is this step's own: save the answers
there, then set `task_context.clarifications_resolved` to true — also when no
question was asked: the file is still written. When no question was asked, its first sentence says so in the reader's words: "You were asked nothing: the task and the code answer every question."

**Summary.** The entry carries the key files and the primary language as
`key_files` and `primary_language`. Every decision and risk of the analysis
and of the clarifications goes on this one entry.

**Budget.** Expand the search patterns on the second attempt, and prompt the
operator when the second also comes back thin.

## `gap-analysis`

**Does.** Two of its declared values guard later nodes, so record the analyzer's
assessment as returned, never adjusted by your own sense of the change's size.

**Write the structured result to state before anything else**: the five task
characteristics — a reproducible defect, whether existing code is modified,
whether new entities are created, whether data operations are involved, and
whether the task is UI-heavy — under `task_context.task_characteristics`, and
the risk level to `task_context.risk_level`. The write names each choice the
analysis marks and the words to ask it in.

> **SELF-CHECK**: re-read the state file and confirm the five characteristics
> match what the analyzer returned. A run that recorded four of five continues
> and silently skips a stretch.

The two declared guards:

- `has_reproducible_defect` is the analyzer's own field, carried straight
  through.
- `mockups_needed` is true when the task is UI-heavy **and** the design-context
  mockups directory was not already populated by the intake ingest. Say in this
  node's summary which of the two clauses settled it.

**Seed the optional-verification defaults** from the characteristics: a UI-heavy
task seeds both browser tests and user documentation on; a task that creates new
entities seeds user documentation on. Command flags override the seeds. The keys
are `orchestrator.options.e2e_enabled` and
`orchestrator.options.user_docs_enabled`, by those exact names; they only shape
the recommendations `verification-options` and `verification` make.

**Asks.** The scope decisions. When the analyzer flagged critical or important
decisions, ask each as its own question, its recommended option first: a
critical one in a call of its own, important ones up to four to a call. When
both lists are empty, say in `summary` that no scope decision was needed. Before
asking, sort the decisions in the order engine `references/in-node-questions.md`,
*A fact is what no answer would change*, gives: what the analyzer returned under
`settled`, and any decision the code, a project standard or an earlier answer
already decides, is recorded as settled and never asked. A decision the
analyzer marked `addressee: technical` keeps the mark on its question (engine
`references/in-node-questions.md` § *A technical choice*). A decision's `id` is its
question's `id`, never its `triage`: a triage is the object engine
`references/in-node-questions.md` § *When the policy classes a question*
describes, and a scope decision carries one only as that section's stricter
reading. A scope decision that
is a choice the analysis already marked is asked under that choice's name and in
its words, and once answered the gap analysis says it under Key Decisions, never
as a marked line (engine `references/in-node-questions.md` § *A product choice
left open*).

**With question sets** (rework, `scope-decisions`): in this node's first request, each
decision its own question, critical ones included.

**Without question sets** (`scope-decisions`): each decision takes the option
the analyzer recommended. A decision left without a recommendation is not
guessed at: it is written to `analysis/scope-clarifications.md` and recorded as
a marked choice (`Your choice: <question>? → <way> — <what it changes> | <way> — <what it changes> | No leaning: <what is missing to lean to one>`), so it is asked at
`gap-approval` before anything recommends approval.

**Writes.** `scope` (`analysis/scope-clarifications.md`) is written by this
step after the scope decisions, never by the analyzer: the outcome, with
`task_context.scope_expanded` recorded — true when a decision widened the work
beyond what the invocation described. When no scope question was asked, its first sentence says so in the reader's words: "You were asked nothing: the task and the code answer every question."

**Summary.** The `headline` says what the analysis found: the gap between the
code and the task, and the largest part of it ("Tags need a field on every note
and a filter on list(); nothing in the store validates input today"); which
optional work runs next is the gate's *Next* line, never the headline. In
`summary`, the gaps found and why each optional stretch is on or off ("no
reproducible defect, so no failing test first"). In `decisions`, each item the
sort settled, `by: run`, its `rationale` what settles it and its `question_id`
the item's id; a conclusion or a recommendation of the analysis stays in
`summary`. In `risks`, each gap outside this change's
scope as a `followup`. The entry carries `integration_points` and
`scope_expanded`, whether scope expanded. Every decision and risk of the gap
analysis and of the scope decisions goes on this one entry.

**Re-run.** Record the five characteristics and the risk level again too: a
revise clears them, and a changed `mockups_needed` or `has_reproducible_defect`
is how a revise switches a stretch on or off.

**Budget.** Re-analyze with the clarifications folded in on the second attempt,
and ask the operator when the second also comes back thin.

## `tdd-red`

**Does.** Write a test that reproduces the defect, run it, and **confirm that
it fails**: the failing run is the evidence the defect exists, and `tdd-green`
re-runs the same test as the evidence it is fixed. Record the test file, the
command that runs it and the failing output in `implementation/tdd-red-gate.md`.

> **SELF-CHECK**: did the test actually fail, and did it fail for the reason the
> defect describes rather than for a missing import or a typo? A test failing
> for the wrong reason passes `tdd-green` for the wrong reason too.

**Summary.** The `headline` says which test now reproduces the defect and how
it fails. In `summary`, what the test checks and how it fails, tied to the
defect, then its file and the command. In `risks`, a failure whose reason is in doubt as `open`, its `change`
the rewrite that would settle it; a stretch skipped because no failing run could
be produced as a `tradeoff`, saying the fix will land without a failing test to
prove it.

**Re-run.** Change the test as the note asks, run it again and confirm it still
fails, for the reason the defect describes: the self-check above holds for the
changed test too. Rewrite `implementation/tdd-red-gate.md` in place.

**Budget.** Rewrite the test on the second attempt; when the second also cannot
produce a failing run, skip the TDD stretch and document why in the gate
artifact rather than proceeding on a test that proves nothing.

## `ui-mockups`

**Does.** The groups are drawn by agents: a turn that sends four screens or more in two groups or
more dispatches one `maister:mockup-screen-drawer` agent per group through the Task tool, as the
skill's step 4 says; this session never draws those groups itself. Invoke the studio with this node's `with:` values for one turn: it
draws one new version of the screens under `analysis/design-context/mockups/`
and asks nothing. Pass `format` from `options.mockup_format` (default `html`),
and as `existing` the screens the gap analysis says the change alters, each by
the name the product shows and its source file, so each is drawn from the
current screen.
The turn grounds itself on the project's design-context pack before it draws.
Record `task_context.design_resources` from what it returns and the version's
manifest: the grounding digest and whether the pack was stale, and what the
turn bound to — the standards, design system and design skills its notes name.

**Summary.** Open the `headline` with the version, the screens and the gallery
file ("v001 of the mockups — four screens: the board, the card editor, the
empty state and the error state; open
analysis/design-context/mockups/versions/v001/index.html"). The gate question is
fixed by the graph hash and cannot carry the path, so the brief does. The
`summary` names the screens and components designed and what each settles. A
brief that has to trim keeps the headline whole and the summary's opening
sentences. In `risks`, each `degraded` reason the turn returned, each screen
it could not bind to the project's design resources and each "Assumed on" line
of the turn's notes (a field drawn that the design does not name) as `open`, its `change`
what a revise would draw instead: the revise of `mockup-approval` is the way to
change the screens. Record the format and fidelity actually written and the
turn's notes. The entry carries the components designed, the screen and
component counts and the index path.
When the turn published an HTML version, the step closes only after the turn's
`capture --check` has printed for that version. With every screen pictured,
`summary` says nothing of the pictures. When the check counts a screen as not
pictured, one `followup` risk says in plain words how many screens have no
picture in the gallery and the check's reason, and names
`/maister:mockup-studio --capture` as the way to take them. The count of
pictures taken and copied never goes into `summary`, and no other reason is
given for a missing picture.

**Re-run.** One more turn, with the gate's revise note as its note, against the
latest version. The earlier versions stay in the folder; the index rows come
from the latest version. Say which screens changed.

**Budget.** None: a turn that cannot draw everything records why and finishes
its version rather than failing, and the reason is a recorded note, not a
retry.

## `specification`

**Does.** Three parts: the technical questions, then the drafted stories and
assumptions, of which only the open choices are asked (Asks), then the
specification itself, written every time by
the `maister:specification-creator` agent, handed the `with:` values, Parts A
and B and the `prior-context --node=specification` output. The creator is this
node's declared delegate: its call carries the model and effort the brief's
`delegates:` line prints, and the closing write lists it under `delegated`.

An ingested architecture constrains every part: the interfaces, contracts and
decisions it names are constraints on this repository's part of the change,
never work to redo or choices to make again. A point where the codebase, the
requirements or the specification cannot follow it is raised as an `open` risk,
never resolved silently either way; a conflict the creator finds is listed in
the specification as an open risk.

**Write the chosen approach to `task_context.architecture_decision`** as one
string, a sentence or two, where later nodes read it. Its rationale goes on the
node summary as a decision, never into this key.

**Asks.** *Part A, technical and architecture clarification — conditional.*
Skip it entirely for a simple, low-risk task with one obvious approach.

- **Technical questions.** When the task admits several viable approaches, ask
  what the analysis and the scope decisions left open as **one page of at most
  four tabs**, shaped like the `codebase-analysis` clarifications. Sort them
  first by the fact-or-choice test: what the code, a project standard or an
  earlier answer decides is settled and recorded, and a question that only
  shapes how the thing is built is marked `addressee: technical` (engine
  `references/in-node-questions.md` § *A technical choice*).
- **The architecture choice.** When several architectural approaches are
  genuinely open, each open choice is a decision area by engine
  `references/in-node-questions.md` § *Decision areas from the brainstorm*, asked **one area per call**, each option an
  approach.

Under a driver that offers a change to the whole set, the ids of a request are
spelled so each maps to its declared id: a technical question as
`technical-questions-<topic>`, an architecture area as the same, an assumption
as `specification-requirements-<topic>` and a story as `user-story-<topic>`.
The whole id keeps the 41-character question id rule, so the topic has 21
characters after `technical-questions-` and 14 characters after
`specification-requirements-`. Only a driver offers a change; a person in a
terminal keeps their own words on each question.

An area the architecture input already decides is not asked. Save what was
asked to `analysis/technical-clarifications.md`, then set
`task_context.tech_clarified` to true — also when this part was skipped.

*Part B asks only real choices.* By now the person has answered the analysis's
clarifications and approved the gap analysis, and the specification approval
that follows shows every story and assumption. So each story and assumption is
written down, and one is asked only when it is a choice by the fact-or-choice
test (engine `references/in-node-questions.md`, *A fact is what no answer would
change*): two plausible behaviours, a scope fork, a rule the task does not
settle. A story or assumption drawn unchanged from what the person already
answered or approved is a fact in every run (same reference, *The sort is the
same at every ask level*): `analysis/requirements.md` names what settles it,
and it is never sent for classing. In a run whose policy classes questions,
only the open ones are sent.

*Part B, the stories.* Each behaviour a user or a calling system triggers and
then observes is one topic, drafted into one story by engine
`references/in-node-questions.md` (*One topic is one drafted story*) from the
analysis, the scope answers and the design context, under id
`user-story-<topic>`. Every story is written to `analysis/requirements.md`; only
a choice is asked. A story the design brief already carries
(`analysis/design-context/brief.md`), or a behaviour the quick-design decision
(`analysis/design-context/decision.md`) or an earlier answer already settles,
is never asked. A story not asked is marked drafted, not confirmed. A story
whose framing depends on another's answer waits for the next page. A refactor,
or a defect fix the failing test already pins, has no stories.

*Part B, the assumptions tab.* Write what the specification assumes to
`analysis/requirements.md` as stated assumptions, the count adapted to how much
the invocation already said: a brief description earns six to eight, a
standard one four to six, a detailed one two or three. Among them, as the
analysis found them: which existing components and patterns the change reuses,
and whether visual assets exist that were not ingested; and, only when the run
drafted no story, how users reach the feature and which personas it serves.
Only the assumptions that are choices make the tab, asked as engine
`references/in-node-questions.md` § *Stories and pages* asks assumptions —
reuse when two existing components could serve, visual assets when the design
source is ambiguous. With none open, the tab is not asked. When the gap
analysis recorded the task as not UI-heavy and intake found no design source,
`analysis/requirements.md` says "no visual assets: the change has no user
interface".

*Part B, the marks.* `analysis/requirements.md`, and the specification after
it, mark each story confirmed by the person or drafted, not confirmed, and each
assumption confirmed by the person or a stated assumption rather than settled
fact, so the specification approval shows what nobody confirmed.

**With question sets** (rework, `technical-questions`): in this node's first request,
each architecture area its own question beside the technical ones.

**Without question sets** (`technical-questions`): the recommended answer to
each technical question and the recommended approach for each architecture area.
A choice with no recommendation is not invented: it is written to
`analysis/technical-clarifications.md` and recorded as a marked choice
(`Your choice: <question>? → <way> — <what it changes> | <way> — <what it changes> | No leaning: <what is missing to lean to one>`), asked at the next checkpoint.

**With question sets** (rework, `user-story`): each story Part B asks is its own
question in the same request as the technical questions. Each draft, its corrections and its
alternative are in `analysis/requirements.md` before the node suspends, so the
answer is applied from the file.

**Without question sets** (`user-story`): each story is taken as drafted and
recorded `by: default` under its own id. `analysis/requirements.md` marks it
drafted, not confirmed, and the specification carries it that way.

**With question sets** (rework, `specification-requirements`): the open assumptions,
in the same request as the technical questions; going through them one by one
is not offered.

**Without question sets** (`specification-requirements`): the assumptions stand
as framed, recorded in `analysis/requirements.md` and carried into the
specification as stated assumptions rather than settled fact.

**Writes.** `analysis/requirements.md` holds the whole round — the initial
description, the user stories, the questions and answers, the similar features
found, the functional requirements, the reuse opportunities, the scope
boundaries and the technical considerations. Each story sits under **User
stories** by its id, with its five parts and how it was settled; the
specification keeps that section and the verification checks it, by id.

**Summary.** The `headline` names what the specification settles and how many
requirements it carries ("The spec adds tag filtering to list() and CSV export,
with 11 requirements and no breaking change"). In `summary`, the specification
title and the scope boundaries. In `decisions`, the architecture approach the
analysis settled without asking, `by: run`, and the decisions the architecture
input settled for this repository, named as taken from it, `by: run`. In
`risks`, each assumption nobody confirmed as `open`, its `change` what
would change if it is wrong ("CSV cells are never quoted", change: "quote cells
that hold a comma") — never a bare "Assumption: …"; each conflict with the
architecture input as `open`, its `change` what would follow either way. Each
story nobody confirmed — not asked, or taken as drafted — goes in `stories`,
one line each (`<id>: <the story in a line>`), which the checkpoint lists under
"Stories to confirm", each by the name its id spells; never in `risks` or `summary`.
Anywhere else in this entry a story is called by that name, never by its id. A story or assumption
never asked records no decision. The entry carries the chosen approach and its
rationale as a decision. Every decision and risk of Parts A and B goes on this
one entry. The audit runs next, on every run, and the specification approval
after it shows this entry beside the audit's.

**Re-run.** Record what changed in `analysis/technical-clarifications.md` or
`analysis/requirements.md`. Hand the creator the audit's findings still open —
never the ones its fix pass applied. The audit runs again after the re-run.

**Budget.** Regenerate the specification on the second attempt with the gaps
named in the context.

## `spec-audit`

**Does.** Runs on every run, between the specification and its approval, so the
person approves the specification as the audit left it. The auditor checks the spec's claims against the codebase rather than
trusting them. Hand it the user's earlier answers — `analysis/requirements.md`
and `analysis/technical-clarifications.md` when it exists — plus the
`prior-context --background --node=spec-audit` output for the decisions, so it
can tell a finding with one obvious fix from one that needs a decision. The
report is the auditor's: if it returns the report as text and the file does not
exist, write that text to the path verbatim, once; never append to, edit or
annotate it. Record the verdict in state.

**The fix pass is the specification audit's** (the engine's
`references/in-node-questions.md` § *The fix pass of the specification audit*), step by step; the amend passes go to the
`maister:specification-creator` agent through the Task tool, each with the model
and effort `node ${MAISTER_PLUGIN_ROOT}/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=maister:specification-creator
--host=copilot --state=<task path>/orchestrator-state.yml --node=spec-audit` prints.

**Asks.** Each finding that needs a decision is its own question (step 5
there): write the auditor's decision findings to
`verification/spec-audit-findings.json`, each `id` the auditor's `name`, and
build the set with
`node ${MAISTER_PLUGIN_ROOT}/skills/workflow-engine/scripts/workflow.mjs finding-brief --state=<task path>/orchestrator-state.yml --node=spec-audit --findings-file=verification/spec-audit-findings.json`, which prints the set. The file is one object, `{"findings": [{"id", "severity", "title", "evidence", "options", "recommended", "reason"}]}`, never a bare list (the engine's `references/in-node-questions.md` § *Findings that need a decision* spells each key).

**With question sets** (rework, `spec-audit-findings`): this node's first request, with
the audit report and every fix written first.

**Without question sets** (`spec-audit-findings`): nothing is asked; a finding
the policy does not class stays an `open` risk.

**Writes.** The specification explainer is this step's, never the auditor's:
once the fix pass and the amend pass for the decided findings are done, on every
attempt and every re-run, write `implementation/spec-explainer.html` as the
`writes an explainer` row says, when the brief's `explainer:` line names it, so
the person reads it at `specification-approval`: one page answering "What will
this change do, what does the audited spec commit to, and what should I check?",
`stage: specification`, `answers` as the brief prints it, its suite label "Spec explainer". Sources:
`implementation/spec.md`, `analysis/requirements.md`,
`analysis/technical-clarifications.md` when it was written, and
`verification/spec-audit.md`. It says what the audit fixed, as this step's
`fixes_applied` records it. Its checklist names each finding still open and each
story and assumption nobody confirmed, as the marks in those files record them;
where they record none, it says so and guesses nothing. The suite is the
specification's page, or its markdown when the page was not written,
`analysis/requirements.md` and `verification/spec-audit.md`.

**Summary.** A failing verdict does not end the run on its own: the
specification approval's stop option is the route out. The specification's entry
leads that approval and was written before this step: when a fix or a decision here
changed what its `headline` or `summary` says, send both corrected in this same
write, under `specification`. This entry's `headline` names what the specification
settles, then the audit's final verdict and what is left ("The spec adds tag filtering to list()
and CSV export; the audit passes it after three fixes, with one concern left,
not blocking a plan"). What is left counts the audit's findings alone. While the
specification's entry holds an `open` risk, neither the `headline` nor the reason of
`recommends` says that nothing is open or left. In
`summary`, the verdict, the issue counts by severity, how many were fixed and
the findings still open in plain words; when no re-audit ran, say that the
report still lists the findings the run fixed. In `decisions`, only a point the
spec left open that the audit resolved against the codebase, `by: audit`; a
check that merely confirmed the spec goes in the summary. In `risks`, the
findings still open as that fix pass's step 6 hands them, their `change` what a revise of
the specification would do. The entry carries the verdict as `verdict`.
A fix in `fixes_applied` that changed a requirement of the specification names it in
`requirement`: the id, or a list of ids, as the requirements table's Id cell spells it. The
specification creator's amend result gives them per fix (`requirements`); a fix that changed
none leaves the key out.

**Budget.** None: an audit that returns is an audit, whatever its verdict; a
fix pass that fails leaves its findings open for the specification approval.

## `planning`

**Does.** The planner reads the specification and the audit's findings: hand
it `verification/spec-audit.md` when it exists (a project's overlay may disable
the audit), and `implementation/tdd-red-gate.md` when it exists: the failing test
it records is the case of the group that fixes the defect. When a design index exists, it must enumerate every screen and
component in it, map each task group to the ones it implements through the
visual-reference field, and produce `implementation/visual-coverage.md` proving
every screen is covered by at least one group. When no design index exists,
that artifact is not written and the field is omitted.

When an architecture was ingested — read here as `architecture` — hand it to the
planner with the specification's rule: the groups build against the interfaces
and contracts it names and never redesign them, and a step that cannot follow it
is raised as an `open` risk in this node's summary.

**Summary.** The `headline` opens with "The plan" and says what it will build,
since it is shown after "Done:" and nothing is built yet, in the reader's words,
never how many parts it has ("The plan lets readers renew a loan once, at the
desk or on their page"). In `summary`, how many task groups, steps and waves, the groups in
a line each and the estimated complexity.
In `decisions`, the key ordering and dependency choices, `by: run`. In `risks`,
a cost accepted on purpose, such as a group that must run alone, as a
`tradeoff`. The entry carries the task-group count as `task_group_count`.

**Re-run.** Regroup, split or reorder what the note names and keep the rest,
and check coverage again, `implementation/visual-coverage.md` included when a
design index exists.

**Budget.** Regenerate the plan on the second attempt with the gaps named in
the context.

## `implementation`

**Does.** This is the only node that writes code.

The sequential input: before invoking the skill, record the input's value as
`orchestrator.options.sequential`: the executor reads that state key, not the
node input. When true it runs one task group at a time instead of parallel
waves; it defaults to parallel.

**The waves run in the executor's hand-off**: it hands them to the
implementation runner when the run records `nested` delegation, and runs them
here otherwise. Either way this node asks only the decisions the waves hand
back — a group that failed after its escalation, a planned case left untested, a
wave past the model budget — and its summary comes from the summary the hand-off
returns. A summary whose `stopped` is set is a stop: record it as one.

**After the skill returns**, run the engine's `sync-plan` verb once,
`node <plugin root>/skills/workflow-engine/scripts/workflow.mjs sync-plan --plan=<task path>/implementation/implementation-plan.md`
— idempotent: it draws the plan's page again from the plan, so the page shows
every group's checkboxes as they stand. Then record what landed:
the groups completed, the files changed and the incremental test results.

**Summary.** The `headline` gives what landed and how the tests stand ("All
four task groups landed; 40 of 40 tests pass"). In `summary`, the task groups
completed, the files changed, the incremental test results and the executor's
model tally ("light 2, standard 2, escalations 1"). The artifacts are
`implementation/work-log.md` (`role: primary`) and, when it is on disk,
`implementation/test-suite-results.md` (`role: review`): the approval after
this step names them, asked or not. When the suite results are not on disk,
`absent` names `test_results` and why. In `decisions`,
each choice the executor made where the plan left room, `by: run`. In
`risks`, each line of the closing entry's *Known open problems*, tagged
`open`, its `change` what would settle it; `none` adds none. The full suite
not run locally by the project's rule is the one exception: the project chose
to leave it to its CI, so it is a `followup`, its `change` the full run in the
project's CI on the pushed head. The approval
after this step reads them: with none open, every plan step done and nothing
else left to the operator, it is taken without asking.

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
commit: the earlier groups' work sits in that tree uncommitted, and an
implementer holding the tree to such a line would throw that work away. Never untick a finished group: the waves continue from
the plan's checkboxes, so only the new group runs, then the suite run and the
closing entry. Say in the summary what the change touched.

**Budget.** Fix a syntax error, an import or a failing test, and re-run. When
the fifth attempt has not cleared it, stop and ask the operator rather than
continuing on a red suite.

## `tdd-green`

**Does.** Re-run the test `tdd-red` wrote and **confirm that it now passes**.
Record the test file, the command and the passing output in
`implementation/tdd-green-gate.md`, beside the failing output `tdd-red`
recorded, so the two read as one piece of evidence. When `tdd-red` recorded no
failing test, run the test or the check the plan names for that fault, and
record it, why there was no failing test, and its result in the same file.

> **SELF-CHECK**: is this the same test, run the same way, as `tdd-red`
> recorded? A different test passing proves nothing about the defect.

**Summary.** The passing test has no approval of its own: its summary is part
of the stretch `verification-approval` closes. The `headline` carries the
red-to-green evidence ("The failing test for the empty-tag crash now passes:
red before the fix, green after it"), or, with no failing test recorded, what
was checked instead and its result. In `summary`, the test or the check, the
command and the outcomes. In `risks`, any other test the change turned red, or a
doubt that the passing run exercises the defect, as `open`, its `change` the
return to the implementation that would settle it.

**Budget.** When the test still fails, return to the implementation rather than
adjusting the test. A test edited until it passes is the documented failure mode
of this node.

## `verification-options`

**Does.** Writes no files, and decides whether the user guide is written. The
reviews are not chosen: verification always runs the tests and the project's
other checks and the three reviews (spec conformance, code risk, simplicity). The
browser checks are decided at `verification-approval`, not here.

**Asks.** One question, the user guide — on or off. Its text carries the
verification plan in a few lines: what always runs, and exactly when the test
suite runs: it already passed during implementation, so the first verification
pass runs only the other checks, unless a file changed after that pass, when the
suite runs again, and it runs again on every pass after a fix changes code — "Test suite: passed in implementation (40 of 40); runs again
after any fix". One line says the browser checks are decided when verification
is approved, and one line, from the implementation's headline, what landed
("All four task groups landed"): the implementation approval before this
question may have been taken without asking, so this is where the operator
first sees the result. The question's `evidence` lists
`implementation/work-log.md` and, when it is on disk,
`implementation/test-suite-results.md`, never in its text. The recommended
option is the seed `gap-analysis` wrote to
`orchestrator.options.user_docs_enabled` — on when it is true, off when it is
false or absent — and carries `recommended: true`, its description giving the
reason ("The change adds public API, so a usage guide helps"). Its answer is this node's
`user_docs_enabled` output.

Before asking, check whether the session can drive a
browser (print `node ${MAISTER_PLUGIN_ROOT}/skills/workflow-engine/scripts/workflow.mjs reference --at='skills/orchestrator-framework/references/browser-tools.md § Which tool'`). When it cannot, the question
carries that reference's no-browser warning, recommends off whatever the seed
says, and gives on its consequence: the guide is written without screenshots.
The browser-checks line says the same will be recommended at the verification
gate. A user-docs input set at the start is still taken as given, with the
warning in the node's summary.

The user-docs input (`user_docs_flag`) is tri-state. Absent means ask. `yes` or
`no` settled it when the run started: ask nothing, record the value as
`user_docs_enabled` and its state mirror and as a decision — `by: operator` when
a person gave it at the start, `by: run` when a dispatching run's arguments set
it — and say so in the node's summary ("User guide: on — asked for when the run
started"). In a terminal run the seed is a default for the recommendation, not an
answer.

**With question sets** (`user-docs`): in this node's first request.

**Without question sets** (`user-docs`): the recommendation, by
the same rule, recorded as `user_docs_enabled`.

**Writes.** As `orchestrator.options` keys, by these exact names:

- `skip_test_suite` — true here, because the implementation phase's full suite
  run stands; false when `implementation/test-suite-results.md` opens with the
  full suite not run locally by the project's rule, or with the project having
  no tests to run, neither of which is a full run. The
  fix loop clears it the moment a fix changes code.
- `user_docs_enabled` — the user-guide answer, mirrored from the declared value.

## `verification`

**Does.** Pass no style guide path: the verification report's page is drawn by
the engine from its markdown.

**The loop runs in the verifier's hand-off**: with `work_log: true`, it hands
the cycles and the fix passes (`node ${MAISTER_PLUGIN_ROOT}/skills/workflow-engine/scripts/workflow.mjs reference --at='agents/verification-runner.md § The fix pass'` prints them) to the
verification runner when the run records `nested` delegation, and runs them
here otherwise. Either way this node asks only the decisions the loop hands
back, as below. What this node adds: **each fix is also logged in the work
log.**

> **GATE CHECK**: the canonical report must carry the *final*
> post-fix verdict before this node completes. A report still showing the
> pre-fix state after fixes landed is a stale artifact. Recompile it rather than
> leaving a side file to carry the truth.

**Asks.** The findings that need the user: write the verifier's decision fields
to `verification/verification-findings.json`, each `id` the verifier's `name`,
and build the set with `finding-brief` for this node. A change the user picks
is applied here; one they ask for at the gate after this node comes back as a
re-run (*Re-run*, below).

**With question sets** (rework, `verification-findings`): this node's first request in its
attempt, with the verification report and every fix so far written first.

**Without question sets** (`verification-findings`): nothing is asked; an issue
the policy does not class stays an `open` risk.

**With question sets** (`verification-fix-loop`): the stopping question when it
recommends "One more round" (or only info is left), with the report and every
fix written first — after the finding questions, as a follow-up round; once the
attempt's rounds are spent, nothing is asked and the loop ends as the
`verification-go-on` line says.

**Without question sets** (`verification-fix-loop`): the loop runs as above,
nothing is asked and no extra round is taken: every issue that needs a decision
and every risky fix stays an `open` risk, and the loop ends as the
`verification-go-on` line says. An issue still critical is **not** proceeded
past on a default: it reaches a person at `verification-approval`.

**With question sets** (`verification-go-on`): the stopping question when its
recommended answer leaves the loop with a warning or critical issue open, asked
as the fix-loop question is — after the finding questions, as a follow-up
round. With a critical issue open it carries `triage: {version: 1, class: approve}`.

**Without question sets** (`verification-go-on`): nothing is asked. When nobody answers the stopping question — the attempt's rounds are spent, nobody can be asked, or its answer was recorded by default or by the run without the policy classing it — and a warning or critical issue is still open, the loop ends undecided: nothing is accepted on anybody's behalf, each open issue stays an `open` risk, the go-on choice is recorded as not taken, the summary recommends no way on (`recommends: {option: null, reason}`), and a critical issue left is a `stop` risk; with nothing above info open, it takes "Continue as is".

**Summary.** The `headline` gives the final verdict and what is left
("Verification passes after three fixes; two warnings remain"); when
`tdd-green` ran, it also says the failing test now passes. In `summary`, the
total issues found, how many were fixed and how many remain by severity. In
`decisions`, each review finding the verifier itself settled, `by: audit`. In
`risks`, what a verification loop hands its gate (the engine's `references/gates.md` § *Before every gate — the gate brief*), the critical ones first; each `carried_risks` entry of `verification/findings.json`, a reviewer's operational concern no issue hands the gate, is an `open` risk, its `title` the risk and its `suggestion` the `change`, unless a decision of this step settles it with a reason; when the user
chose "Stop", one `stop` risk saying why the run should not go on. An issue
still open that a fix would close names the gate's fix option and the fix:
`option: fix-findings`, and as its `note` the fix as the person would ask for
it, so the gate offers it as an answer. When the
loop ended undecided, the go-on choice is recorded as not taken (the engine's `references/in-node-questions.md` § *Findings that need a decision*).
`verification_context.last_status`, `suite_run`, `issues_found` and `reviews`,
which the verifier records every cycle, are not repeated.

**Unchecked work recommends no way on** (the engine's `references/gates.md` § *Before every gate — the gate brief*). Whether the suite ran the gate reads from `verification_context.suite_run`
itself: `not_run`, or not recorded, and it recommends neither continue;
`scoped_by_rule` recommends as usual and says the full suite is owed to the
project's CI; `no_test_command` recommends as usual and says the project has no
tests to run, so neither needs a risk of its own. Each
done-when line of the task the verification could not confirm with evidence is
an `open` risk naming the line ("Not confirmed: <the line>"); with any such
line, or when the loop ended undecided, `recommends` is
`{option: null, reason}` saying how many or that the loop ended undecided, and
the browser-checks recommendation below goes into that reason instead ("Two
done-when lines are not confirmed; the browser checks would drive the new page").

Otherwise, recommend whether the browser checks run. When the session has no browser
tool (print `node ${MAISTER_PLUGIN_ROOT}/skills/workflow-engine/scripts/workflow.mjs reference --at='skills/orchestrator-framework/references/browser-tools.md § When there is none'`), recommend `continue-past-verification`
whatever the input or seed says, its reason that reference's no-browser warning,
which the brief carries before the choice; picking the browser checks anyway
still runs them, and they report that they could not. Otherwise: a set
browser-tests input's reason is "Asked for when the run started" or "Declined
when the run started", and the gate is still asked. Unset, and the gap analysis recorded the task as not
UI-heavy: recommend `continue-past-verification`, reason "This change has no
user interface". Otherwise follow the seed `orchestrator.options.e2e_enabled`:
true recommends `continue-to-browser-checks`, false or absent
`continue-past-verification`, each with its reason in the change's own terms
("The change adds a page; driving it in a browser catches what the reviews
cannot"). The seed is never mirrored from the gate's answer. On a re-run that
`e2e-approval`'s `fix-browser-findings` started, recommend
`continue-to-browser-checks`, reason "The browser checks run again on the fixed
code", unless the session has no browser tool.

**Re-run.** A gate sent the run back to fix something first; the revision
`prior-context` prints names which. From `verification-approval`'s
`fix-findings`, the note says what to fix: hand it to the verifier word for
word, as its `note`. From `e2e-approval`'s `fix-browser-findings`, the browser
checks found what to fix: the `note` handed to the verifier is the person's
note word for word, then the browser report's path
(`verification/e2e-verification-report.md`) and each `open` risk of
`e2e-verification`, its `change` the fix. Either way the loop applies what the
note names as fixes the person chose — none is asked about, a risky one
included — then re-checks the fix alone, the tests and the reviews it concerns
over the fix diff, with a fresh attempt's budget of re-checks; a fix that is
large or reaches beyond the files it was handed is verified in full instead
(`node ${MAISTER_PLUGIN_ROOT}/skills/workflow-engine/scripts/workflow.mjs reference --at='agents/verification-runner.md § Where to start'`). An acceptance the person gave
before the step was sent back has ended with it: a finding still open is open again, and is asked about
under a new question id. Say in the summary what the note's fixes changed, and which
reviews re-ran and why.

**Budget.** Fix the failing tests and re-run, three times over, before asking
the operator how to proceed.

## `e2e-verification`

**Does.** It drives a live browser through the running application and
collects evidence; no browser test files are written. Hand it the `run-context`
output.

With the mockup directory the agent also writes the structural visual-fidelity
comparison `verification/visual-fidelity.md`, which is informational and never
decides whether this node succeeded. Decide by the design index, not the
folder: the mockup reference resolves to its declared path even when the mockup
stretch was skipped, and the folder can hold only a decision or a brief. A
mockup turn and an intake that imported a page or recorded a link both write
the index. When `analysis/design-context/INDEX.md` does not exist, pass no
mockup directory.

Pass the command it brings screenshots into the run with, as `import_command`:
the engine's `import` verb with this run's `--state` and
`--to=verification/screenshots`, written out whole with the plugin root as an
absolute path, so the delegate adds one `--from` per screenshot and never
copies through the shell. That folder is a declared output of this step: every
capture the report cites is in it when the step ends, the mockup captures in
`mockups/` inside it. Pass the browser tools reference as `browser_tools`,
its absolute path under the plugin root; the delegate picks the session's
browser tool from it.

**This node and `user-docs` share one browser**: never dispatch the two delegate
calls in one message, even when both stretches are enabled: concurrent dispatch
corrupts both sessions.

Read the verifier's structured result, never its prose: `verdict` is the
verdict the summary reports; `status: failed`, with `verdict: null`, means the
verification could not run, which is a finding (the budget below). The engine
draws its reports' pages; a `companion-missing:` line is recovered as the engine's
`references/writing-state.md` § *A missing page* says.

**Summary.** The `headline` gives the verdict and the scenario counts ("Browser
checks pass: 9 of 10 scenarios, one failing on the empty board"). In `summary`,
the verdict, the scenario counts — run, passed, failed — and, when the
visual-fidelity report was written, how closely the screens match the mockups.
In `risks`, each failed scenario as `open`, its `change` the fix it calls for,
with `option: fix-browser-findings` and as its `note` the fix as the person
would ask for it, so the gate offers it as an answer; a
scenario that could not run for a reason outside this change, such as a missing
test account, as a `followup`. A session with no browser tool is the same kind
of reason: the delegate returns `status: failed` with the no-browser warning,
and the node completes with that warning as one `followup` risk, the headline
saying the browser checks did not run and why — never a defect of the change.
Its `absent` then names `e2e` and `screenshots`, neither of which was written.
Send the result's `requirements` as `requirements_checked`, in the same write and
on a re-run too: the writer brings the verification's `requirement_results` up to
date from it, so a requirement the browser found unmet no longer reads as met
(the engine's `references/node-summaries.md` § *The requirements a step checked*).

**A fault in a file this run changed may be fixed here**, in two rounds at most, unless it is about
access, data, money or a promise. Fix it, run the project's tests for that file and have the delegate
drive the affected scenarios again, named by number. When both pass, the risk is `resolved`, its `proof`
ending "no reviewer has read this fix", and the fix goes in `fixes_applied`; the checkpoint counts it.
When the tests cannot run, or for any other fault, the risk stays `open` with its option, as above.

When the result's `must_fix` names any finding, the change is not ready:
`recommends` is `{option: fix-browser-findings, reason}`, the reason counting
them ("Two findings must be fixed before merge"), and the gate recommends
sending them into the verification fix loop rather than going on. With none,
recommend nothing: the gate leans to its continue.

**Re-run.** The engine decides which scenarios run again, never this session. Print
the list just before the hand-off, from `revise-browser-checks`, where the checks
themselves were wrong or incomplete, and from `fix-browser-findings`, where the code
changed under them:
`node ${MAISTER_PLUGIN_ROOT}/skills/workflow-engine/scripts/workflow.mjs browser-scenarios --state=<state> --node=e2e-verification`.
Hand the delegate what it printed, whole, as its `rerun_set`, and the person's note
word for word as its `note`. Beside the inputs this section names, add nothing to the
prompt: no line on which scenarios to run, no reading of what the note means. A note
that names no scenario needs no word from you; the list already answers it. The
delegate writes its reports again in place. Say in the summary which scenarios ran
again and why, what the note changed and which earlier failures now pass. Of the code
since the last checks, say only what the list says: when it ends with "Changes since
the last browser checks were not measured", the summary says so too, and it says that
nothing changed only when the list reads "Changed since the last browser checks: no file".

**Budget.** None: a browser session that cannot be established is reported as
a finding rather than retried blindly.

## `user-docs`

**Does.** The guide is written to `documentation/user-guide.md` and nowhere
else.

Reuse the browser stretch's screenshots when it ran: pass the screenshot
directory with the instruction to reuse what applies before capturing anything
new, plus the `prior-context --background --node=user-docs` output. When the
browser stretch was skipped, omit the directory entirely rather than passing an
empty path. Pass `import_command` and `browser_tools` as `e2e-verification`
does, the import with `--to=documentation/screenshots`. With no browser tool the
guide is written without fresh screenshots and says so; carry the warning into
the summary as a `followup` risk.

The prior decisions are background for this delegate, not content: the guide
must stay consistent with the run's decisions and risks, and never quote them
as a section of it.

**Asks.** Take the fixes the generator names. When every suggestion only
removes content that is not for the guide's readers — an extra helper beyond the
change, a section aimed at maintainers — apply them all without asking and
record each in this node's summary's `fixes_applied`. Ask only when a suggestion
adds or rewrites content: one single-select before closing, its question naming
each such change in a line, with **"Apply them, then continue (Recommended)"**
first, then **"Keep the guide as written"**. The `docs-approval` gate's revise
writes the guide again from a note, so a fix the generator itself names is taken
here.

**With question sets** (rework, `docs-fixes`): in this node's first request, with the
guide as written already on disk.

**Without question sets** (`docs-fixes`): apply the suggested
changes, recorded as one `by: default` decision.

**Summary.** The `headline` names the guide and the flows it covers ("The user
guide covers filtering by tag and exporting to CSV, with six screenshots"). In
`summary`, the flows it covers and whether its screenshots were reused or
captured fresh; the guide's file is in `artifacts`, never in the sentence. The
headline counts only the pictures in place; each picture the generator's
`warnings` name as not in place is one `followup` risk, with its reason. In `fixes_applied`, each fix applied without
asking, `{finding, change}`. In `risks`, each flow the generator could not
document as `open`, its `change` what a second pass would add.

**Re-run.** Hand the generator the note word for word as its `note`: it
revises the guide in place as the note asks, keeps what the note does not
reopen, and reuses the screenshots that still show what the guide says. Say in
the summary what changed.

**Budget.** None: a guide the generator could not complete is reported rather
than retried.

## `finalization`

**Does.** It always runs and ends the workflow.

1. **Inventory the outputs**: the specification, its audit, the plan and the
   verification report always (the audit unless a project's overlay disabled
   it); the TDD gate artifacts, the mockups and their index, the browser reports
   and the user guide when the stretches that produce them ran. Say plainly which stretches were skipped and why. Take the
   inventory from disk: `run-complete` names a declared artifact or page that never reached it,
   and any path a summary lists beyond the declarations is checked too (the engine's *Recording
   an outcome*).
2. **Write the change explainer, then present the executive summary.** The
   explainer is `verification/change-explainer.html`, written as the
   `writes an explainer` row says when the brief's `explainer:` line names it:
   one page answering "What was built, is it safe to merge, and what's left?",
   `stage: wrap-up`. Sources: the specification, the plan, the work log, the
   verification report, the three review reports in `verification/`
   (`spec-conformance-review.md`, `code-risk-review.md`, `simplicity-review.md`,
   each with its latest re-check when one exists), and the browser check reports
   when they are on disk. The suite is the run's pages: the specification, the
   plan, the verification report and the browser checks, by their `.html` pages
   where written. It is written here, not before the verification approval,
   because only here is every source on disk — the browser checks and the user
   guide come after that gate — and the merge decision it serves is made once
   the run ends. The executive summary: what was built, which task groups
   landed, the verification verdict with any issues left open, and the risk
   level the gap analysis recorded; the explainer, when written, is named first
   as the one page to read before merging. The `headline` says "no open issues" only
   of the check's findings, in words that say so ("the check left no issue open"),
   never of the run while a risk is still open.
3. **Tick the roadmap** when the project keeps one at
   `.maister/docs/project/roadmap.md`: mark done the items this run completed,
   matched against the specification, and say which, or that none matched. A
   tick changes no document's purpose, so its index entry stays as it is.
4. **Consolidate, then hand over the standard candidates** the work log
   records — the implementers' and the fix loop's. When there are any, first
   run `node ${MAISTER_PLUGIN_ROOT}/skills/standards-update/scripts/candidates.mjs queue --skip=<task path>`
   from the project root: the open candidates earlier runs left, one line each.
   Then invoke `docs-operator` once (agent_type `maister:docs-operator`, with the model
   and effort
   `node ${MAISTER_PLUGIN_ROOT}/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=maister:docs-operator --host=copilot --state=<task path>/orchestrator-state.yml --node=finalization`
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
   `node ${MAISTER_PLUGIN_ROOT}/skills/standards-update/scripts/candidates.mjs file --run=<task path>`
   from the project root: it files the run's candidates in the project's
   candidate store, `.maister/standard-candidates/` — its first five new ones,
   and this run as one more sighting of each candidate it attached to — and
   records their store ids in the run's file. The store is the project's,
   committed with its standards: whichever commit carries the change carries
   the files it wrote. Then, for each merge pair consolidation returned, run
   `node ${MAISTER_PLUGIN_ROOT}/skills/standards-update/scripts/candidates.mjs merge --into=<id> --id=<id>…`
   from the project root: the duplicates close as merged into the oldest, which
   counts their sightings as its own. The run applies none of them and asks nothing about
   them: a person adds the ones worth keeping afterwards, with standards-update.
5. **Name the mockup references the change left out of date, and draw none.**
   Mockups start from the project's grounding pack, which holds a page per
   existing screen and the files it was drawn from. This step only reads: the run
   never refreshes the pack, since a mockup turn draws on a stale page as it is,
   and only a person's own grounding check, which first asks of each page whether
   its change shows on it, draws one again.
   Run
   `node <plugin root>/skills/mockup-studio/scripts/turn.mjs ground-status --pack=<project root>/.maister/docs/design-context --root=<project root> --state=<task path>/orchestrator-state.yml`.
   Take the files in `touched`, the recorded ones this run changed, that are also
   in `changed` or `gone`, or in the `stale_sources` of one of the `references`; a
   touched file in none of them has had its pages drawn again since. Leave out a
   file whose change alters nothing a screen shows, its markup, copy or style: a
   change to logic alone puts no page out of date. The pages out of date are the
   `references` whose `stale` is true and whose `sources` name a file that is
   left, or "every page" when one is the app's frame or theme, which every page shows.
   - **Pages out of date**: this node's summary records one line, "Mockup
     references out of date: `<pages>` (`<changed files>`). Mockups draw on them as
     they are until the grounding pack is checked and refreshed."
   - **Otherwise** — no pack (`missing`), nothing in `touched`, no page left, or a
     refusal: nothing about the pack goes into the summary, the commit message or
     the close, and no risk is recorded.
6. **Set the task status to completed**, in this node's closing patch, which
   goes after step 7's message file is written and before any commit is made or
   offered: the run's folder goes into the change's commit, and its state has
   to read finished there. In a driven run the driver's rule on committing the
   run's files wins (`references/gates.md` § *Ending a dispatched run*).
7. **Guide the next steps**, which for this workflow are its own four: a review of
   the diff; a commit, with a message covering the change; a pull request; and
   deployment as the project's own process has it. Suggest a fresh session for
   whatever comes next. **Write the commit message to `commit-message.txt` in
   the task directory** and name the file; never print the message itself. The
   message carries no attribution trailer — no `Co-Authored-By`, no "Generated
   with" line — unless the person's task or the project's own instructions ask
   for one; a line the task gives goes in word for word. `run-complete` refuses
   a message that carries any other. The commit, made or suggested, is
   `git commit -F <that file>`, the file as it stands: add no line to it and no
   `--trailer`, even where your host's own instructions tell you to add an
   attribution line.

**Close for whoever reads the end** (the engine skill's run-end rule).
**Next** holds every one of step 7's next steps, a line each: the review of the
diff first, then the commit, the change together with the run's folder when the project commits its task folders
and the driver's rule of step 6 allows it, as
`git commit -F <the message file's path>`, then the pull request and
the deployment, then the fresh-session suggestion, none dropped or merged. When step 5 recorded its
"Mockup references out of date" line, **Done** holds that line word for word;
**Next** gets no step for it.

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

**No close-out while a choice is held**: when the freeze recorded
`orchestrator.classes_questions`, this node runs
`gate-brief --node=held-approval` before its closing patch and before any
close-out, and acts on its outcome as the engine's `references/gates.md` § *Ending a dispatched run*
says.

**Under a dispatch driver, publish the close-out through the outbox close-out
verb once the closing patch has recorded the run finished** — the grade and
the summary the seed's close-out contract asks for, drawn from the executive
summary above; a dispatched run that ends with none is
`RUN-FAILED: closeout-unpublished`. A commit the task or the seed asks for goes between the
closing patch and the close-out and never ends the turn: the close-out and
`run-complete` follow in the same turn, even when the commit's hooks or tests
take a while. The driver's rule on committing the run's files wins
(`references/gates.md` § *Ending a dispatched run*). Under a terminal
driver step 7 is what the operator gets.
