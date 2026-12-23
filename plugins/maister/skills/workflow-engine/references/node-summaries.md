# Node summaries

A node summary is the `node_summaries.<node>` entry a step writes when it closes: what it found,
settled, fixed and left open, read by every later step's `prior-context`, by the gate that
closes the stretch and by the dashboard. The engine's Step 1 reads this file whole; the writer
merges an entry field by field (`references/writing-state.md` § *Writing state*), and a gate's own fields are
`references/gates.md` § *Before every gate — the gate brief*.

## The entry shape

Every `node_summaries.<node>` entry uses this base shape (a workflow's guide may add step-specific fields):

```yaml
node_summaries:
  <node>:
    headline: null       # one sentence (≤ 220 chars) for the stretch a gate closes; on the node the gate needs; a gate shows it as Done
    summary: null        # 1-2 sentence prose summary; the top findings go here, never in risks; a gate shows it whole as Found
    decisions: []        # [{decision, by, rationale?, question_id?, chosen?}] — by: run | audit | default | operator; a by: run item always carries its rationale; chosen: the ids of the options an answer chose
    fixes_applied: []    # [{finding, change, requirement?}] — what the phase fixed without asking; requirement: the id(s) of the specification requirement the fix changed
    risks: []            # [{risk, tag, change?, step?, option?, note?}] — tag: open | tradeoff | followup | stop | resolved | later (with step); option and note on an open one
    stories: []          # one-line strings — what the node drafted for the person to confirm; a gate lists each
    change_replies: []   # [{line, result, reason?}] — only on the step a change names (§ Replies to a change)
    artifacts: []        # [{path, label, html}] — paths relative to task root; html is the page the engine
                         #   draws (references/writing-state.md § A missing page), null when absent
```

`decisions`, `risks` and `artifacts` feed the dashboard and every later step's `prior-context`.
Empty lists are fine when a step produced none.

## Who settled a decision

**Who settled a decision** is its `by`: `run` for what the phase settled without asking, `audit`
for what a spec audit or the verification reviews settled, `default` for a question a driven run
did not ask (`references/in-node-questions.md` § *When nobody can be asked*), and `operator` for
a person's answer — recorded with the question it answered, never credited to anyone else; the
writer stamps who answered, how and when (`answered_by`, `via`, `at`), and an answer sent again keeps its `at`. An answer a driver brought carries the driver's time or none, never the engine's. A folded answer also carries `chosen`, the ids of the options chosen as a list (one id for a single choice), beside its `answer`, and leaves it out when the answer was the person's own words; the key is never `option`, which on a decision means a checkpoint's answer. A phase's `decisions` hold only what that
phase settled: an earlier phase's decision or answer, whoever gave it and however reworded, is
never restated as its own. Its `risks` likewise hold only what it raised: a risk an earlier phase
recorded stays there, never restated, but for the one a later step settles (§ *What a risk is*).

**The run settles only what the sort settles** (`references/in-node-questions.md`, *A fact is
what no answer would change*): a `by: run` item is a fact or housekeeping, and its `rationale`
names what settles it — the file, the standard, the document, the earlier answer, or why the
product is the same either way — beside the `question_id` it would have been asked under, on a
step that asks. Three things are never one:

- **A recommendation, a finding, or a statement of what the phase did.** Each belongs in
  `summary`.
- **A choice of what the product does or who may do it.** It is asked.
- **A choice the phase made where it could not ask.** It is an `open` risk, its `change` the
  other way to go, so the checkpoint offers it.

**A fix is not a decision.** What a phase changed without asking — a verification fix, a
spec-audit fix, a trim to a guide — goes in `fixes_applied`, each as `{finding, change}`: what
was wrong and what changed, a few words each. It never also goes in `decisions`: the run settled
nothing by it, and the gate lists it under "Fixed by the run", apart from what was decided.
A spec-audit fix that changed a requirement of the specification also carries `requirement`: its
id, or a list of ids, each spelled as the requirements table's Id cell spells it. The specification's
page marks those requirements "changed by the audit" once the audit's step has completed; a fix that
changed none leaves the key out.

## What a risk is

**What a risk is** is its `tag`: `open` for an uncertainty the user can still change, with
`change` naming what would change (a revise at the gate offers it); `tradeoff` for a consequence
of a choice already made; `followup` for work outside this run; `stop` when the user should stop
here (it makes Stop the recommended answer at the next gate); `resolved` for one a later phase
settled; `later` for one a later step of this run settles, which asks nothing of the person now.
A finding is neither a decision nor a risk: it belongs in `summary` and `headline`.

**A `later` risk names the step that settles it**: `{risk, tag: later, step: <that step's id>}`,
its `change` saying what that step does about it. The id is one of the brief's `later steps:`
line, the task steps that run after this one. The tag takes the item out of what the person is
asked to weigh, so it holds only while the run backs it: the writer keeps an item naming no
step, a step of another run, a checkpoint or a step that does not run after this one as `open`,
with a `note:` line saying which, and a gate reads the item as `open` once its step has finished
or been skipped, since nothing settled it. Work settled after the run is a `followup`, never
`later`. The tag is written typed: no string prefix reads as it.

**A `later` risk may take the place of an earlier step's `open` one.** A step that finds a later
step settles a matter an earlier step of the same stretch left `open` repeats that item's `risk`
word for word, tagged `later` with its `step` and its own `change`. The checkpoint then shows the
matter once, as handled later. The rule runs both ways: of the same words recorded `open` by one
step and `later` by another, the later step's reading stands. Only spacing, case and closing
punctuation are ignored: a reworded item is a second one, and both are shown.

**An `open` risk may name the answer that settles it now**: `option`, the id of the option of
the gate after this step that settles it, and `note`, the note that option would send, written
as the person would send it ("Keep today's self view"). Each is optional. A revise suggests the item's own `note` in place of one built from its `change`. The option is one the gate offers: the writer drops an `option` no checkpoint
after the step offers, with a `note:` line, and the gate leaves out one it does not offer when
it asks. The item stays `open` either way, its `note` kept. The ids are on the brief's `feeds:`
line.

**A resolved risk keeps its entry**: when a later phase settles a risk recorded earlier, it sets
that entry's `tag` to `resolved` (e.g. `{risk: "transient warning — query lookup chosen", tag:
resolved}`; an older string entry is prefixed `resolved:` instead), and the dashboard strikes it. Plain strings written by older runs still read — a decision as `by: run`, a risk as
`open`.

## Replies to a change

A person asks for a change at a checkpoint, which sends a step back, or of a step's whole question
set (`references/in-node-questions.md` § *A change to the whole set*). That step's brief prints each
line of their note as `asked: <n>. <text>`, in one list when it owes both. That step alone records a
reply for **every** line on its closing write, or for a set before it asks again, `change_replies`:
`result` is `done`, `partly` or `not_done`, the last two with a `reason` of at most 300 characters,
in words the person reads at the next checkpoint or in the next request. A line another step must do is `not_done` with
that reason, never left out. Reply from what changed, not from what was intended. The writer warns
and never refuses: a line with no reply reads as not said, and a reply that names no line, repeats
one or has another `result` is left out. It adds the change
answered: `gate` and `revision`, or a set's `round` and `attempt`.

## Lifting the summary block of an artifact

A step whose delegate wrote a markdown artifact lifts the artifact's summary block into its
entry. `decisions` and `risks` entries are copied **verbatim** from the artifact's Key Decisions /
Open Questions / Risks blocks. A risk
written as `<risk> → <what would change>` keeps the part after the `→` as its `change`.

**A lifted risk is tagged by who settles it**, never `open` because it was listed. The words of
each line are copied as written; its tag is the step's to decide, by § *What a risk is*:

- the person, at the gate after this step — a choice still theirs, or something they can still
  change: `open`, with the `option` and `note` when the step knows them;
- a step of this run still to come ("→ the specification validates the limit", "→ the plan
  orders the migration"): `later`, naming that step, with what it does as the `change`;
- nobody in this run — work for after it, a check before a release: `followup`;
- nobody at all — a consequence the artifact already accepted: `tradeoff`.

A line that points at a later step the brief's `later steps:` line does not name stays `open`.

**Only a decision is lifted as one.** A Key Decisions line goes into `decisions` when it is one
by § *Who settled a decision*, the part after its dash as the item's `rationale`. A
recommendation or a conclusion written there goes in `summary` instead, and a choice nobody has
made yet becomes an `open` risk.

## Open product choices

**A choice that changes what people get or who may do something, and that the writer could not
settle, is marked** as one list item under *Open Questions / Risks*:
`- Your choice: <question>? → <way A> — <what it changes> | <way B> — <what it changes>`. The question ends at the first
arrow, the ways are separated by ` | `, and every way says after a dash what it changes; the writer warns of one that does not
(`choice-way-bare`). There are
two ways at least, none of them "Ask me first", "Go on without choosing", "More details", "None of
the above" or "Unanswered", and none called recommended by a mark. An item that breaks this stays an
ordinary open risk, with a note saying why. A choice a later step settles is no such line: it says
after the arrow which step, and is a `later` risk.

**The writer keeps one typed record.** A risk with ways carries `ways` (`{id, way, brings?}`, ids
`way-1`, `way-2`, … in written order), its name `choice`, and, once it has gone past or been
answered, `left_open` or `answer` — the writer's own, a patch's are dropped. The name is
`choice-<words>-<hash>`, derived from the question, and a document never shows it; a step may send
`choice` with the name of a choice the run already recorded so that a reworded copy is the same
choice, and `prior-context` prints the names.

**Lifting a choice.** The write that completes a step reads each document of it declared as kind
`document` and adds a well-formed marked choice to the step's `risks` unless the step holds it, or a
person's answer to the same question, already.

**Keeping a choice.** An unanswered choice stays recorded when a later write of the step's `risks`
leaves it out, also when the step runs again (a warning names it). `resolved` never closes one. When it
no longer matters, send its question tagged `followup`, or `tradeoff` where the work settled it.

**One life.** Unanswered: asked at the checkpoint that closes the step, before anything recommends
approval. Left open: the person went past it, and a later step that needs the answer asks it under
its name (`references/in-node-questions.md` § *A product choice left open*). Answered: recorded as
a pick on the checkpoint or as an answer inside a step, and the document is corrected to say it,
the marked line taken out and the answer put under Key Decisions. An answer inside a step settles the
choice when it is asked under the choice's name or in its words, or, at a step that holds or marks it,
when it names exactly one of its ways. The same question in several documents is one choice; two
questions that only offer the same ways stay two. A checkpoint leaves out a left-open one and
lists an answered one as resolved.

## The standards a step applied

A run's state says which standards its work applied, in the two spellings the candidate store's
applied record uses (`<plugin root>/skills/docs-manager/references/standard-candidates.md` § *Closing a candidate*),
so a reader can join the two: a lesson applied into file F, rule R, and the runs that applied F,
R. One standard is `{file, rule}`: `file` the standards file, relative to the root of the
repository the run runs in, with forward slashes, inside `.maister/docs/`; `rule` the `###`
heading in it, as the file writes it, or null when no one rule was named. **Only the state
writer records them, from a table, never from a list someone copied**: a `standards_applied`,
`standards_kept` or `task_groups` a patch sends is dropped with a `note:` line.

**The table.** Whoever made the change names what it applied in its report, under a
`### Standards Applied` heading, as a table whose header row opens `File | Rule`; any further
column is the author's own. A standard is applied when it shaped a change that was made — the
author can name the change that would read differently without it — and one that was only read
is not a row. One row per rule; the Rule cell is empty when the file was followed as a whole.
`None` under the heading says none was applied.

**A step that runs an implementation plan** carries `task_groups`: one item per task group the
plan marks done, in the plan's order, `{group, wave, standards_applied}`. `group-done` reads each
accepted group's report, and its state write records the item; a group that returns again
replaces its item, and one whose checkboxes were cleared leaves the list at the next
`wave-start` or `group-done`. The same write lists each done group's report that is on disk in
the step's `artifacts`, once, and drops a listed one whose file is gone, so a closing write
names only the files the step itself wrote. A planning step sends how many task groups its plan holds as
`task_group_count`. A state written before that name existed may hold the number under the
planning step's `task_groups`: a number there is that older count and never this record, so a
reader takes a list as the record and a number as the count.

**Any other step that changes code** may send `standards_from` with its closing write: the file
of the run, from the task directory, that holds its table — its report or its work log. The
writer reads the table in that write and records `standards_applied` on the step's summary;
`standards_from: null` clears it. A step that sends none records nothing.

```yaml
node_summaries:
  implementation:
    task_groups:
      - {group: 1, wave: 1, standards_applied: [{file: .maister/docs/standards/backend/api.md, rule: "Paginate list endpoints"}]}
      - {group: 2, wave: 1, standards_applied: null}
  hotfix:
    standards_from: implementation/change-report.md
    standards_applied: [{file: .maister/docs/standards/global/naming.md, rule: null}]
```

**Reading it.** `standards_applied` is a list or null. Null is *not recorded*, never "none
applied" — and so is a group with no item, a step with no `standards_applied`, and every run
written before these were recorded; only an empty list says none was applied. At most 64 rows of
a table are read: past that the rest are dropped, and `standards_kept`, beside the list, says how
many standards the list holds; it is there only then. A row that cannot be used is dropped, and
a rule its file does not hold is recorded as null, each with one `warning:` line and never a
refusal (`references/verbs.md` § *Refusals*, the table of warnings). The record covers the
implementation plan's task groups and the steps that name a file: verification's fix passes and
work done outside a run record nothing.

## The requirements a step checked

`requirement_results`, on the verification step's summary, is the one list that says where each
requirement stands now, and only the writer records it. `findings-merge` writes it from the spec
conformance review. A step after the verification that checks requirements itself, as the browser
checks do, sends what it checked on its own summary:

```yaml
node_summaries:
  e2e-verification:
    requirements_checked: [{id: R5, result: open}, {id: R6, result: met}]
```

The list stays there as that step's record, and the same write brings `requirement_results` up to
date. An `open` one turns open and names the step as `step`, beside the `finding` it may already
have. A `met` one drops that step's `step`, and is met unless a finding or another step still
leaves it open: a passing check never closes a review's finding. A requirement the step does not
name is left as it is, and a later review never closes what the step found; the step's own next
check does. Send only ids the verification recorded. A run with none recorded keeps the step's list
and warns `requirement-results-absent:<node>`.

**Reading it.** An open entry names its `finding`, its `step`, or both; a met one names neither.

## In the words of the reader

`summary`, `decisions` and `risks` are read by the operator, at a gate and on the dashboard, so
write them in the operator's words: what was found and what it means, never a state key, a value
name, an internal flag or a slug used as a label ("no UI work, so no mockups" — not "ui_heavy
false, mockups off"). List decisions and risks most important first, and lead each with a short
sentence that stands on its own: a gate question shows the first three of each by that sentence
alone, and the dashboard shows the whole item. A risk that waits on a choice speaks to whoever
reads the gate and names no role as the one who decides (engine § *Speaking to the user*).

**A thing is named by what it is, never by where it is kept.** `headline`, `summary` and the
lead sentence of a decision or a risk name a thing by what it is to the reader and what it
holds, never by its file path or file name, and never by a term the workflow uses for its own
parts or files ("The delivery scope lists the two repositories this change touches" — not "The
scope is outputs/delivery-scope.yml"; "The four planning files are ready" — not "All four
hand-over files are present"). The files a reader may open are what `artifacts` and the
checkpoint's Review list are for. A path keeps its place only as something the reader acts on,
after the thing it belongs to is named: the page a step's guide has its headline say to open,
the file a `change` says to edit, the place in the code a risk's later sentences give.

**A risk opens with what could go wrong, and for whom.** Its first sentence is the consequence in
plain words, for the people who use what is being built or for whoever reads the gate: "A
customer could be charged twice when a payment is retried." That sentence names no table, column,
function, file or id, and reads whole to someone who has never seen the code. The technical
detail comes second, in sentences of its own: where the cause sits, and what the run did or did
not change ("The retry does not check `payment_id` before it submits again."). A `followup` reads
the same way — what is left undone and what that costs, then where — and so does a `change`: what
the reader would get first, the instruction for the re-run after it. A surface short of room
shows the first sentence and folds the rest, so a first sentence that only names a place in the
code leaves the reader with nothing to weigh.
