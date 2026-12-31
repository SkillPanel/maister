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
    summary: null        # 1-2 sentence summary; top findings go here, never in risks; a gate shows it whole
    decisions: []        # [{decision, by, rationale?, question_id?, chosen?}] — by: run | audit | default | operator; a by: run item always carries its rationale; chosen: the ids of the options an answer chose
    fixes_applied: []    # [{finding, change, requirement?}] — fixed without asking; requirement: the id(s) of the specification requirement it changed
    risks: []            # [{risk, tag, change?, step?, option?, note?, point?, accepted?}] — tag: open | tradeoff | followup | stop | resolved | later (with step); option, note: on open; accepted: on tradeoff, the id of the question a person accepted it in
    stories: []          # a line each: what the node drafted for the person to confirm
    change_replies: []   # [{line, result, reason}] — § Replies to a change
    artifacts: []        # [{path, label, html}] — paths relative to task root; html is the page the engine
                         #   draws (references/writing-state.md § A missing page), null when absent
```

Empty lists are fine.

## Who settled a decision

**Who settled a decision** is its `by`: `run` for what the phase settled without asking, `audit`
for what a spec audit or the verification reviews settled, `default` for a question a driven run
did not ask (`references/in-node-questions.md` § *When nobody can be asked*), and `operator` for
a person's answer — recorded with the question it answered, never credited to anyone else; the
writer stamps who answered, how and when (`answered_by`, `via`, `at`), and an answer sent again keeps its `at`. An answer a driver brought carries the driver's time or none, never the engine's. A folded answer also carries `chosen`, the ids of the options chosen as a list (one id for a single choice), beside its `answer`, and leaves it out when the answer was the person's own words; the key is never `option`, which on a decision means a checkpoint's answer. A phase's `decisions` hold only what that
phase settled: an earlier phase's decision or answer, whoever gave it and however reworded, is
never restated as its own. Its `risks` likewise hold only what it raised, but for an earlier
one still open or since settled (§ *What a risk is*). **An earlier open point keeps its
name.** A step that names one still open sends the `point` name `prior-context` prints, also when it words it
anew, so a checkpoint shows it once; one whose meaning changed goes without. A document has only words: it copies `risk` and `change` word for word.

**The run settles only what the sort settles** (`references/in-node-questions.md`, *A fact is
what no answer would change*): a `by: run` item is a fact or housekeeping, and its `rationale`
names what settles it — a file, a standard, a document, an earlier answer, or why the
product is the same either way — beside the `question_id` it would have been asked under, on a
step that asks. Three things are never one:

- **A recommendation, a finding, or a statement of what the phase did.** Each belongs in
  `summary`.
- **A choice of what the product does or who may do it.** It is asked.
- **A choice the phase made where it could not ask.** It is an `open` risk, its `change` the
  other way to go, so the checkpoint offers it.

**A fix is not a decision.** What a phase changed without asking — a verification fix, a
spec-audit fix, a trim to a guide — goes in `fixes_applied`, each as `{finding, change}`: what
was wrong and what changed. It never also goes in `decisions`; the gate lists it under "Fixed by the run", apart from what was decided.
A spec-audit fix that changed a requirement of the specification also carries `requirement`: its
id, or a list of ids, each spelled as the requirements table's Id cell spells it. The specification's
page marks those requirements "changed by the audit" once the audit's step has completed; a fix that
changed none leaves the key out.

## What a risk is

**What a risk is** is its `tag`: `open` for an uncertainty the user can still change, with
`change` naming what would change (a revise at the gate offers it); `tradeoff` for a consequence
of a choice already made; `followup` for work outside this run; `stop` when the user should stop
here (it makes Stop the recommended answer at the next gate); `resolved` for one a later phase
settled; `later` for one a later step of this run settles.
A finding is no risk: it belongs in `summary`.

**A `later` risk names the step that settles it**: `{risk, tag: later, step: <that step's id>}`,
its `change` saying what that step does about it. The id is one of the brief's `later steps:`
line; an item naming no such step is kept `open`, with a `note:` line. **That step says what became of it**: its brief
lists each as `left for this step:`, or `left for this run:` in a sub-run, and it sends the item
again under its `point`, mostly `resolved`. One nobody spoke to turns `open` at the
next gate.

**A `later` risk may take the place of an earlier step's `open` one** of the same stretch. Send that item's `point` name,
tagged `later` with its `step` and its own `change`: the checkpoint shows one. The later step's reading of one `point` stands, whatever its tag.
Reworded without the name, both are shown.

**An `open` risk may name the answer that settles it now**: `option`, the id of the option of
the gate after this step that settles it, and `note`, the note that option would send, written
as the person would send it. A revise suggests the `note`, else the risk's first sentence with its `change`: keep either to 280 characters. The ids are on the brief's `feeds:` line.

**An `open` risk may say what it holds up**, each key optional: `holds`, `now` (settle it before this
answer) or `next` (before what comes after it); `why`, `not-seen`, `customer`,
`data`, `access`, `money` or `no-cause`; `settled_by`, `ai` or `person`; `cause`, a few words, the same on
every risk one fix settles. A finding of the check is named `point: finding-<number>`. A risk naming none
needs a `why` for its `holds`. What breaks this is dropped with a `note:`.

**Say too** its `harm`, what it could do to somebody (`fault`, `access`, `data`, `money`, `promise`, `none`), and
in `left` why it is open (`tried`, `permission`, `choice`, `waits`). A `resolved` risk carries `proof`, or
`answered: {step, question_id, answer}` for a person's option, its question asked under the point's name or opening with its words: one that only quotes them is about something else. Only a person settles a `choice`, or a `proof` with `no_choice` beside it, why it was none.
Leave out an item that repeats another point: it isn't settled.
One with a `harm` stays open, in every later question too, until a proof settles it or the person answers or accepts it.
They can close it at any later checkpoint: ask the question the `note:` prints, under its id, with the point named.
Typed words settle only a `choice` with `harm: none`: send `answered` once acted on, never for a question.
A risk they live with is a `tradeoff` with `accepted`, one per answer, whose question names a marked one.

**A resolved risk keeps its entry**: a later phase that settles it sets its `tag` to
`resolved` (an older string entry is prefixed `resolved:`), and the dashboard strikes it.

## Replies to a change

A person asks for a change at a checkpoint or of a step's question set. The brief of the step sent
back prints each line as `asked: <n>. <text>`. It replies to
**every** line in `change_replies`, on its closing write, or for a set before it asks again:
`result` is `done`, `partly` or `not_done`, each with a `reason` (≤ 300 characters) in words the
person reads: for `done` what is different now, in one plain sentence, else why. A line a later
step must do is `not_done` with that reason. **That later step replies again**, also once the line was
approved unfinished: its brief prints it as `unfinished:`, and once it did the rest it sends the line
with its `gate`. A later checkpoint or the wrap-up says once what became of it.

## Lifting the summary block of an artifact

A step whose delegate wrote a markdown artifact lifts that artifact's summary block into
its entry. `decisions` and `risks` entries are copied **verbatim** from its Key Decisions /
Open Questions / Risks blocks. A risk
written as `<risk> → <what would change>` keeps the part after the `→` as its `change`.

**A lifted risk is tagged by who settles it**, never `open` because it was listed. Its tag is the step's to decide, by § *What a risk is*:

- the person, at the gate after this step — a choice still theirs, or something they can still
  change: `open`, with the `option` and `note` when the step knows them;
- a step of this run still to come ("→ the specification validates the limit", "→ the plan
  orders the migration"): `later`, naming that step, with what it does as the `change`;
- nobody in this run — work for after it, a check before a release: `followup`;
- nobody at all — a consequence the artifact already accepted: `tradeoff`.

**Only a decision is lifted as one.** A Key Decisions line goes into `decisions` when it is one
by § *Who settled a decision*, the part after its dash as the item's `rationale`. A
recommendation or a conclusion written there goes in `summary` instead, and a choice nobody has
made yet becomes an `open` risk.

## Open product choices

**A choice that changes what people get or who may do something, and that the writer could not
settle, is marked** as one list item under *Open Questions / Risks*:
`- Your choice: <question>? → <way A> — <what it changes> | <way B> — <what it changes> | Leaning: <way> — <why>`.
Every way says after a dash what it changes (`choice-way-bare` warns of one that does not). There are
two at least, none "Ask me first", "Go on without choosing", "More details", "None of
the above" or "Unanswered", none marked recommended. An item that breaks this stays an
open risk, with a note; left in the document alone, the checkpoint says it was not asked and why. A choice a later step settles is a `later` risk, never such a line.

**The line ends with the leaning**: the way you lean to, in its full words as written before its dash,
and why, or `No leaning: <what is missing to lean to one>`, one sentence of at most 120 characters. It is
asked all the same.

**Every way is complete.** Picked as written, it can be carried out with no second question, its
details in it: "until 21:30, then hold it until 9:00", never "a set limit". With more than
four, write the two to four likeliest. What a person's own words leave open:
`references/in-node-questions.md` § *How a question is asked*.

**The writer keeps one typed record.** A risk with ways carries `ways` (`{id, way, brings?}`, ids
`way-1`, `way-2`, … in written order), its name `choice`, its `leaning` (`{way, reason}` or
`{missing}`; a patch names the way by its words or id, null withdraws it), and, once gone past or
answered, `left_open` or `answer` — the writer's own, a patch's are dropped. The name,
`choice-<words>-<hash>`, comes from the question, and a document never shows it; a step may send
`choice` with a name `prior-context` prints, so that a reworded copy is the same choice.

**Lifting a choice.** The write that completes a step adds each well-formed marked choice in its
documents of kind `document` to its `risks`, under any heading, unless the step holds it or a
person's answer to it. A mark counts at the start of an item or a line, never in code, a quotation or
a table.

**Keeping a choice.** An unanswered choice stays recorded when a later write of the step's `risks`
leaves it out, also when the step runs again (a warning names it). `resolved` never closes one. When it
no longer matters, send its question tagged `followup`, or `tradeoff` where the work settled it.

**One life.** Unanswered: asked at the checkpoint that closes the step, before anything recommends
approval. Left open: the person went past it, and a later step that needs the answer asks it under
its name (`references/in-node-questions.md` § *A product choice left open*). Answered: recorded on
the checkpoint or inside a step, and the document is corrected: the marked line goes, the
answer put under Key Decisions. An answer inside a step settles the
choice only when it was asked under the choice's name or in its words. The same question in several
documents is one choice; sharing ways joins none. A checkpoint leaves out a left-open one, but
the run's last approval lists each, so a `headline` never counts them; an answered one is listed as resolved.

## The standards a step applied

A run's state says which standards its work applied, in the two spellings the candidate store's
applied record uses (`<plugin root>/skills/docs-manager/references/standard-candidates.md` § *Closing a candidate*),
so a reader can join the two. One standard is `{file, rule}`: `file` the standards file, relative to the root of the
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
`wave-start` or `group-done`. The same write lists each done group's report on disk in the
step's `artifacts` and drops one whose file is gone, so a closing write names only the step's own files. A planning step sends how many task groups its plan holds as
`task_group_count`. A state written before that name existed may hold the number under the
planning step's `task_groups`: a number there is that older count and never this record, so a
reader takes a list as the record and a number as the count.

**Any other step that changes code** may send `standards_from` with its closing write: the file
of the run, from the task directory, that holds its table — its report or its work log. The
writer reads the table in that write and records `standards_applied` on the step's summary;
`standards_from: null` clears it. A step that sends none records nothing.

**Reading it.** `standards_applied` is a list or null. Null is *not recorded*, never "none
applied", and so is a group with no item, a step with no `standards_applied` and a run older than
the record; only an empty list says none was applied. At most 64 rows of a table are read; the rest
are dropped, and `standards_kept`, there only then, says how many it holds. A row that cannot be used is dropped, and
a rule its file does not hold is recorded as null, each with one `warning:` line and never a
refusal (`references/verbs.md` § *Refusals*, the table of warnings). The record covers the
implementation plan's task groups and the steps that name a file: verification's fix passes and
work done outside a run record nothing.

## The requirements a step checked

`requirement_results`, on the verification step's summary, is the one list that says where each
requirement stands now, and only the writer records it. `findings-merge` writes it from the spec
conformance review. A step after the verification that checks requirements itself, as the browser
checks do, sends what it checked on its own summary:
`requirements_checked: [{id: R5, result: open}, {id: R6, result: met}]`. The list stays there as that step's record, and the same write brings `requirement_results` up to
date. An `open` one turns open and names the step as `step`, beside the `finding` it may already
have. A `met` one drops that step's `step`, and is met unless a finding or another step still
leaves it open: a passing check never closes a review's finding. A requirement the step does not
name is left as it is, and a later review never closes what the step found; the step's own next
check does. Send only ids the verification recorded. A run with none recorded keeps the step's list
and warns `requirement-results-absent:<node>`.

**Reading it.** An open entry names its `finding`, its `step`, or both; a met one names neither.

## In the words of the reader

`summary`, `decisions` and `risks` are read by the operator, at a gate and on the dashboard, so
write them in the operator's words: what was found and what it means, no state key, value
name, flag or slug used as a label ("no UI work, so no mockups" — not "ui_heavy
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
shows only the first sentence, so one that only names a place in the
code leaves nothing to weigh.
